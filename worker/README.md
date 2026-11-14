# nav-sync —— 导航页的云端数据服务

一个跑在 Cloudflare 上的 Worker（Hono）+ D1（托管 SQLite）服务，用于多账号数据隔离同步、独立工作台（便签/草稿）增量同步，以及公共图标与私有标题元数据代理缓存。

前端仍然是纯静态站点，浏览器 IndexedDB 继续作为本地优先读取与离线兜底存储。

## 一次性部署

### 1. 创建 GitHub OAuth App

在 GitHub **Settings → Developer settings → OAuth Apps** 新建应用：

- **Homepage URL**：前端站点地址（如 `https://loslisang.github.io`）
- **Authorization callback URL**：`https://<你的 Worker 地址>/auth/github/callback`

### 2. 初始化与部署 Worker

在 `worker/` 目录下按顺序执行：

```bash
cd worker
npm install                              # 安装依赖（Hono、Wrangler）
npx wrangler login                       # 登录 Cloudflare 账号
npx wrangler d1 create nav-sync          # 建库，把返回的 database_id 填入 wrangler.toml
npm run db:migrate:remote                # 执行 D1 迁移（migrations/0001~0005）
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npm run deploy                           # 部署，输出形如 https://nav.<你的账号>.workers.dev
```

部署前务必把 `worker/wrangler.toml` 里的 `database_id` 换成 `d1 create` 返回的真实 ID，并按需调整 `[vars]`：

| 变量 | 说明 |
| :--- | :--- |
| `ALLOWED_ORIGIN` | 前端站点 origin 白名单（逗号/空格分隔，如 `https://loslisang.github.io,http://127.0.0.1:5173`）；用于账号/数据/工作台接口的 CORS 校验与 `/auth/github/start` 的 `return_to` 白名单 |
| `ADMIN_GITHUB_LOGINS` | 登录后自动成为管理员的 GitHub 用户名（逗号分隔） |
| `LEGACY_SYNC` | 旧单用户 `SYNC_TOKEN` 兼容模式：`off`（默认，完全停用）或 `read`（仅允许只读拉取迁移） |

> 升级已有部署时，请先执行 `npm run db:migrate:remote` 再运行 `npm run deploy`。

## 本地开发

```bash
cd worker
npm run db:migrate:local   # 在 .wrangler/state 下建本地 SQLite 并执行全部迁移（0001~0005）
npm run dev                # 默认监听 http://127.0.0.1:8787
```

本地密钥与开发变量写在 `worker/.dev.vars`（已 gitignore，同名键会覆盖 `wrangler.toml` 的 `[vars]`）：

```ini
ALLOWED_ORIGIN=http://127.0.0.1:5173,http://localhost:5173
ADMIN_GITHUB_LOGINS=你的GitHub用户名
GITHUB_CLIENT_ID=local-dev-client-id
GITHUB_CLIENT_SECRET=local-dev-client-secret
```

## 数据模型与并发策略

- **多账号体系（`0002_users.sql`）**：`users`、`sessions`、`oauth_states`、`login_codes`、`user_docs`、`legacy_claims`。所有会话令牌、OAuth `state` 与一次性登录码在 D1 中均只存 SHA-256 哈希；可选 `client_nonce` 通过 `nb1_` 前缀登录码完成前后端登录 CSRF 绑定并兼容旧客户端。
- **整页快照（`user_docs`）**：每个用户一行 JSON 快照（分类、书签、设置等；TOTP 密钥与天气 API Key 默认随快照同步，也可在前端关闭敏感数据云同步开关仅保留本机）。写入带 `expectedUpdatedAt` 乐观锁并在 SQL 层执行原子 CAS（`WHERE user_id = ? AND updated_at = ?`），非强制写入缺少基线版本或版本落后时返回 `409`。
- **独立工作台（`0003_workbench.sql`）**：便签存于 `user_memos`（增量查询 `LIMIT 2000`，支持墓碑软删除与 `force: true` 保留本机复活）、共享草稿存于 `user_clipboard`，与整页快照解耦。
- **元数据缓存（`0004_metadata_cache.sql`）**：公共 Favicon（7 天新鲜期 / 30 天宽限期，Base64 JSON 存储，刷新失败保留旧图返回 `STALE`，容量逼近上限时按 `touched_at` LRU 淘汰）与按账号隔离的网页标题缓存；配合 `0005_cleanup_indexes.sql` 的过期/LRU 索引控制 D1 扫描开销。

## 安全边界

- **鉴权与权限**：请求携带 `Authorization: Bearer <session token>`；`pending` / `disabled` 账号无法读取或写入同步数据与工作台；管理员接口在 SQL 原子更新内阻止降级或禁用最后一个活跃管理员。
- **请求体与速率限制**：`/api/data`（4 MiB）、`/api/memos/:id`（24 KB）、`/api/clipboard`（1 MiB）、`/auth/exchange`（16 KB）、`/api/admin/*`（16 KB）均按 UTF-8 字节长度校验上限；`/auth/github/start`、`/api/icon`、`/api/title` 对未登录调用执行更严格的 IP 限流。
- **SSRF 防护**：`wrangler.toml` 与诊断配置均启用 `global_fetch_strictly_public`；出站元数据抓取经由 DNS 预检、3xx 重定向即刻取消响应体并重新校验目标地址。

## 接口一览

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/` | 否 | 健康检查与登录配置状态 |
| `GET` | `/auth/github/start` | 否 | 发起 GitHub OAuth（`return_to`、可选 `client_nonce`） |
| `GET` | `/auth/github/callback` | 否 | OAuth 回调，通过 URL fragment 返回一次性 `login_code` |
| `POST` | `/auth/exchange` | 否 | 用 `login_code`（及可选 `clientNonce`）换取会话令牌 |
| `POST` | `/auth/logout` | 可选 | 注销当前 Bearer 会话 |
| `GET` | `/api/me` | 是 | 当前用户信息与旧数据认领状态 |
| `GET / PUT` | `/api/data` | 是 | 读写用户整页快照（原子 CAS + 409 冲突返回） |
| `GET` | `/api/memos?since=` | 是 | 增量读取便签（单次最多 2000 条） |
| `PUT / DELETE` | `/api/memos/:id` | 是 | 写入/软删单条便签（支持 `force: true` 复活） |
| `GET / PUT` | `/api/clipboard` | 是 | 读取/写入共享草稿 |
| `GET` | `/api/icon?domain=` | 可选 | 公共 Favicon 缓存代理 |
| `GET` | `/api/title` / `/api/fetch-title` | 可选 | 网页标题抓取代理（登录后按账号缓存） |
| `GET` | `/api/cache/capabilities` | 是 | 查询服务端元数据缓存协议与限额 |
| `POST` | `/api/cache/refresh` | 是 | 授权刷新指定书签缓存 |
| `GET` | `/api/admin/users` | 管理员 | 用户列表 |
| `PATCH` | `/api/admin/users/:id` | 管理员 | 审批/禁用/调整角色（禁止移除最后一名管理员） |
| `POST` | `/api/admin/claim-legacy` | 管理员 | 一次性认领旧版 `nav_docs` 快照 |
| `POST` | `/api/admin/cache/invalidate-public` | 管理员 | 使公共图标缓存代次失效 |

## 常用运维命令

```bash
npm run tail
npx wrangler d1 execute nav-sync --remote --command "SELECT user_id, updated_at, rev, length(doc) AS doc_len FROM user_docs"
```
