import type { NavData, Settings } from '../types.ts'
import { ApiError, apiRequest, currentAccountId, describeApiError } from './auth.ts'

/**
 * 与 Cloudflare Worker（worker/ 目录）通信的同步层。
 *
 * 分工：
 * - 浏览器 IndexedDB 仍然是「读取最快的那一层」，离线可用、不做改动。
 * - Worker + D1 是「不会因为清 cookie / 换设备而丢」的那一层。
 *
 * 鉴权使用 GitHub 登录换来的会话令牌（见 auth.ts），服务端按账号隔离数据。
 */

/** 一次同步请求需要的服务地址与会话令牌 */
export type SyncConfig = {
  url: string
  token: string
}

export type SyncDoc = Omit<NavData, 'memos'> & { memos?: NavData['memos'] }
export type RemoteSnapshot = {
  doc: SyncDoc | null
  updatedAt: number
  rev: number
}

export type PushResult =
  | { status: 'ok'; updatedAt: number; rev: number }
  | { status: 'conflict'; doc: SyncDoc | null; updatedAt: number; rev: number }

const AUTO_KEY = 'nav_sync_auto'
const LOCAL_TS_KEY = 'nav_sync_local_ts'
const LOCAL_DIRTY_KEY = 'nav_sync_local_dirty'
const SYNC_SENSITIVE_KEY = 'nav_sync_sensitive'
const BASE_DB_NAME = 'nav-workspace-v2'
const DEV_DB_NAME = 'nav-workspace-dev'

/**
 * 这些设置项是「这台设备当前看到哪一屏」的 UI 状态，属于本机偏好，
 * 同步过去只会让两台设备互相抢状态，所以推送时剔除。
 */
export const DEVICE_LOCAL_SETTINGS: (keyof Settings)[] = [
  'activeCategoryId',
  'activeSubSectionId',
  'activeSubCategoryId',
  'activeWidgetTab',
  'isSortMode',
  'showNotice',
  'rightSidebarCollapsed',
  'leftSidebarCollapsed',
  'zenMode',
]

export { DEFAULT_SYNC_URL, normalizeSyncUrl } from './sync-url.ts'

function isDevPath(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.location?.pathname?.includes('/dev'))
}

/** 与 db.ts 的 databaseNameFor 保持一致，使本地同步时间戳与脏标记按数据库隔离 */
export function syncStorageScope(accountId = currentAccountId()): string {
  const base = isDevPath() ? DEV_DB_NAME : BASE_DB_NAME
  return accountId ? `${base}-u-${accountId}` : base
}

export function loadAutoSync(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveAutoSync(enabled: boolean): void {
  localStorage.setItem(AUTO_KEY, enabled ? '1' : '0')
}

export function loadSyncSensitive(): boolean {
  try {
    return localStorage.getItem(SYNC_SENSITIVE_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveSyncSensitive(enabled: boolean): void {
  localStorage.setItem(SYNC_SENSITIVE_KEY, enabled ? '1' : '0')
}

/** 本机数据对应的云端版本号按数据库作用域分开记录，账号和环境之间互不影响 */
function localTimestampKey(): string {
  return `${LOCAL_TS_KEY}:${syncStorageScope()}`
}

function legacyLocalTimestampKey(): string {
  const account = currentAccountId()
  return account ? `${LOCAL_TS_KEY}:${account}` : LOCAL_TS_KEY
}

export function loadLocalTimestamp(): number {
  try {
    let rawValue = localStorage.getItem(localTimestampKey())
    if (rawValue === null && !isDevPath()) {
      rawValue = localStorage.getItem(legacyLocalTimestampKey())
    }
    const raw = Number(rawValue || 0)
    return Number.isFinite(raw) ? raw : 0
  } catch {
    return 0
  }
}

export function saveLocalTimestamp(ts: number): void {
  localStorage.setItem(localTimestampKey(), String(ts))
}

function localDirtyKey(): string {
  return `${LOCAL_DIRTY_KEY}:${syncStorageScope()}`
}

export function loadLocalDirty(): boolean {
  try {
    return localStorage.getItem(localDirtyKey()) === '1'
  } catch {
    return false
  }
}

export function saveLocalDirty(dirty: boolean): void {
  try {
    if (dirty) localStorage.setItem(localDirtyKey(), '1')
    else localStorage.removeItem(localDirtyKey())
  } catch {}
}

/** 剔除本机 UI 状态，得到真正需要跨设备一致的那份数据 */
export function stripDeviceLocalSettings(settings: Settings): Settings {
  const next: Settings = { ...settings }
  for (const key of DEVICE_LOCAL_SETTINGS) {
    delete next[key]
  }
  return next
}

/**
 * 生成规范的同步快照：数组顺序固定，保证同一份数据在不同设备上序列化结果一致，
 * 这样「内容到底有没有变过」的判断才成立（否则每次刷新都会被误判成有改动）。
 */
export function buildSyncDoc(
  data: {
    categories: NavData['categories']
    subSections: NavData['subSections']
    subCategories: NavData['subCategories']
    bookmarks: NavData['bookmarks']
    memos?: NavData['memos']
    totpAccounts: NavData['totpAccounts']
    settings: Settings
  },
  syncSensitive = loadSyncSensitive(),
): SyncDoc {
  const settings = stripDeviceLocalSettings(data.settings)
  if (!syncSensitive) {
    delete settings.weatherApiKey
  }
  return {
    categories: [...data.categories].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    subSections: [...data.subSections].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    subCategories: [...data.subCategories].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    bookmarks: [...data.bookmarks].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    totpAccounts: syncSensitive
      ? [...data.totpAccounts].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      : [],
    settings,
  }
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeValue(item)))
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      const entry = record[key]
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry)
      }
    }
    return sorted
  }
  return value
}

export function syncDocSignature(doc: SyncDoc): string {
  return JSON.stringify(canonicalizeValue(doc))
}

export function describeSyncError(error: unknown): string {
  return describeApiError(error)
}

export async function remoteGet(config: SyncConfig): Promise<RemoteSnapshot> {
  const body = await apiRequest<Partial<RemoteSnapshot>>(config.url, '/api/data', { token: config.token })
  return {
    doc: (body.doc as SyncDoc | null) ?? null,
    updatedAt: Number(body.updatedAt) || 0,
    rev: Number(body.rev) || 0,
  }
}

export async function remotePut(
  config: SyncConfig,
  doc: SyncDoc,
  options: { updatedAt: number; expectedUpdatedAt: number; force?: boolean },
): Promise<PushResult> {
  try {
    const body = await apiRequest<{ updatedAt?: number; rev?: number }>(config.url, '/api/data', {
      method: 'PUT',
      token: config.token,
      body: {
        doc,
        updatedAt: options.updatedAt,
        expectedUpdatedAt: options.expectedUpdatedAt,
        force: options.force === true,
      },
    })
    return { status: 'ok', updatedAt: Number(body.updatedAt) || options.updatedAt, rev: Number(body.rev) || 0 }
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const body = error.body as { doc?: SyncDoc; updatedAt?: number; rev?: number }
      return {
        status: 'conflict',
        doc: body.doc ?? null,
        updatedAt: Number(body.updatedAt) || 0,
        rev: Number(body.rev) || 0,
      }
    }
    throw error
  }
}
