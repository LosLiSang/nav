import type { Settings } from '../types.ts'
import { hostnameOf, normalizeUrl } from './url.ts'
export { hostnameOf, normalizeUrl } from './url.ts'
import { loadServerUrl, loadSession } from './auth.ts'
import { randomUuid } from './uuid.ts'

/**
 * 根据 themeMode 解析当前实际是否处于深色外观。
 * 当 themeMode === 'system' 时读取操作系统 prefers-color-scheme。
 */
export function isEffectiveDark(themeMode?: Settings['themeMode']): boolean {
  if (themeMode === 'dark') return true
  if (themeMode === 'system') {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  }
  return false
}

/**
 * 书签文字在暗色模式下的实际渲染颜色。
 *
 * 用户存的是一个"浅色模式用"的文字色（默认 #1f2937 深灰）。暗色下照用会变成
 * 深灰压深底、几乎看不见，所以默认深色要翻成浅色；用户显式选过的其他颜色则尊重原值。
 *
 * 抽成共用函数的原因：书签卡片（MainCategoryCard）和样式面板里的实时预览
 * 必须用同一套判断，否则预览会显示成卡片实际渲染不出来的颜色，等于骗人。
 */
export function resolveTextColor(settings: Settings): string {
  if (isEffectiveDark(settings.themeMode)) {
    const color = settings.textColor
    if (!color || color === '#1f2937' || color === '#000000') return '#f3f4f6'
    return color
  }
  return settings.textColor || '#1f2937'
}

export function createId(prefix: string): string {
  const random = randomUuid().slice(0, 8)
  return `${prefix}-${random}`
}


export function formatDomainTitle(hostname: string): string {
  if (!hostname) return ''
  const clean = hostname.replace(/^www\./i, '').toLowerCase()
  const map: Record<string, string> = {
    'linux.do': 'LINUX DO',
    'github.com': 'GitHub',
    'gitlab.com': 'GitLab',
    'v2ex.com': 'V2EX',
    'zhihu.com': '知乎',
    'bilibili.com': '哔哩哔哩',
    'youtube.com': 'YouTube',
    'google.com': 'Google',
    'baidu.com': '百度',
    'juejin.cn': '稀土掘金',
    'csdn.net': 'CSDN',
    'weibo.com': '微博',
    'x.com': 'X (Twitter)',
    'twitter.com': 'Twitter',
  }
  if (map[clean]) return map[clean]
  const parts = clean.split('.')
  if (parts.length >= 2) {
    const main = parts[0]
    return main.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  }
  return clean
}

/**
 * 修复旧版「分类图标」选择器的双重编码。
 *
 * 那版先把颜色里的 # 预转义成 %23，再对整个 SVG 做 encodeURIComponent，
 * % 于是变成 %25，存下来的 fill="%2523fff" 是非法颜色 —— SVG 规范里非法 fill
 * 回退成黑色，而模板里的 <rect> 铺满整个图标，书签上就是一整块纯黑。
 * 这里把 %2523 还原成单次编码的 %23，已存的书签刷新后即可正常显示，无需手动重选。
 */
export function normalizeIconUrl(url: string | undefined): string | undefined {
  if (!url || typeof url !== 'string') return url
  if (!url.startsWith('data:image/svg+xml')) return url

  try {
    const commaIndex = url.indexOf(',')
    if (commaIndex === -1) return url
    const prefix = url.slice(0, commaIndex + 1)
    let body = url.slice(commaIndex + 1)

    // 反复完全解码直到还原为纯净的 SVG XML 文本
    let decoded = body
    for (let i = 0; i < 5; i++) {
      try {
        const next = decodeURIComponent(decoded)
        if (next === decoded) break
        decoded = next
      } catch {
        break
      }
    }

    // 1. 将在 SVG 属性里错误写成 %23 或 %2523 的颜色代码恢复为真实 # 符号
    decoded = decoded
      .replace(/fill=["']%2523([0-9a-fA-F]+)["']/g, 'fill="#$1"')
      .replace(/fill=["']%23([0-9a-fA-F]+)["']/g, 'fill="#$1"')
      .replace(/stroke=["']%2523([0-9a-fA-F]+)["']/g, 'stroke="#$1"')
      .replace(/stroke=["']%23([0-9a-fA-F]+)["']/g, 'stroke="#$1"')
      .replace(/%2523/g, '#')
      .replace(/%23/g, '#')

    // 2. 将脱离页面的 currentColor 替换为明确的主题橙色
    decoded = decoded.replace(/currentColor/g, '#ea580c')

    // 3. 补全缺失的 xmlns 命名空间
    if (!decoded.includes('xmlns=')) {
      decoded = decoded.replace(/<svg(\s)/i, '<svg xmlns="http://www.w3.org/2000/svg" ')
    }

    // 4. 修复旧版纯黑背景由于 emoji 无法在 img 中渲染而导致整块纯黑的问题
    if (
      decoded.includes('fill="#000000"') ||
      decoded.includes('fill="#171717"') ||
      decoded.includes('fill="#24292e"') ||
      decoded.includes('fill="#333333"')
    ) {
      decoded = decoded
        .replace(/fill="#000000"/g, 'fill="#2563eb"')
        .replace(/fill="#171717"/g, 'fill="#2563eb"')
        .replace(/fill="#24292e"/g, 'fill="#2563eb"')
        .replace(/fill="#333333"/g, 'fill="#2563eb"')
    }

    return `${prefix}${encodeURIComponent(decoded)}`
  } catch {
    return url
  }
}

export function isUrlLike(value: string): boolean {
  const trimmed = value.trim()
  if (/\s/.test(trimmed)) return false
  try {
    new URL(normalizeUrl(trimmed))
    return true
  } catch {
    return false
  }
}


export function getWorkerUrl(): string {
  const explicit = typeof window !== 'undefined' ? loadServerUrl() : ''
  if (explicit) return explicit

  // 本地开发环境若未配置线上 Worker，默认走本地 Wrangler Worker (8787)
  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]')
  if (isLocal) {
    return 'http://127.0.0.1:8787'
  }
  return ''
}

export function getFaviconCandidates(url: string, customIconUrl?: string, _force = false): string[] {
  if (customIconUrl) return [customIconUrl]
  const host = hostnameOf(url)
  if (!host) return []

  const candidates: string[] = []
  const workerUrl = getWorkerUrl()

  // 1. 优先 Worker 的公共图标应用缓存；外层响应 no-store，避免旧版本回填。
  if (workerUrl) {
    candidates.push(`${workerUrl}/api/icon?domain=${host}`)
  }

  // 2. 公用 CDN 候选源兜底（不再直接请求源站 /favicon.ico，避免 CORS 报错刷屏）
  candidates.push(`https://icons.duckduckgo.com/ip3/${host}.ico`)
  candidates.push(`https://www.google.com/s2/favicons?domain=${host}&sz=64`)

  return candidates
}

export function faviconFor(url: string, customIconUrl?: string): string {
  if (customIconUrl) return normalizeIconUrl(customIconUrl) || customIconUrl
  const candidates = getFaviconCandidates(url)
  return candidates[0] || ''
}

/**
 * 抓取页面标题；Worker 按账号隔离缓存，失败不把猜测的域名当抓取成功。
 */
export async function fetchWebsiteTitle(rawUrl: string, force = false): Promise<string> {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  const normalized = normalizeUrl(trimmed)
  const encodedUrl = encodeURIComponent(normalized)
  const forceParam = force ? '&force=1' : ''

  const workerUrl = getWorkerUrl()
  const candidates: string[] = []

  // 请求只带所属 Worker 的会话，不把凭证发送给目标网站。
  if (workerUrl) {
    candidates.push(`${workerUrl}/api/title?url=${encodedUrl}${forceParam}`)
    candidates.push(`${workerUrl}/api/fetch-title?url=${encodedUrl}${forceParam}`)
  }

  for (const endpoint of candidates) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 9000)
      const res = await fetch(endpoint, {
        signal: controller.signal,
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          ...(loadSession()?.url === workerUrl ? { Authorization: `Bearer ${loadSession()!.token}` } : {}),
        },
      })
      clearTimeout(timer)
      if (res.ok) {
        const data = await res.json()
        if (data && typeof data.title === 'string' && data.title.trim()) {
          return data.title.trim()
        }
      }
    } catch {
      // 继续尝试下一个候选端点
    }
  }

  // 仅未配置 Worker 时允许本地推导名称。
  // A configured server failure must remain a failure, not a guessed title reported as success.
  if (workerUrl) return ''
  const host = hostnameOf(rawUrl)
  if (host) {
    return formatDomainTitle(host)
  }

  return ''
}

// ---------------------------------------------------------------------------
// 全局图标拉取并发队列与平滑节流调度（彻底防止 429 Too Many Requests）
// ---------------------------------------------------------------------------

type QueueTask = () => Promise<void>
const fetchQueue: QueueTask[] = []
let activeFetchCount = 0
const MAX_CONCURRENCY = 3
const DELAY_BETWEEN_TASKS_MS = 60

function processFetchQueue() {
  if (activeFetchCount >= MAX_CONCURRENCY || fetchQueue.length === 0) return

  activeFetchCount++
  const task = fetchQueue.shift()!

  task().finally(() => {
    activeFetchCount--
    setTimeout(processFetchQueue, DELAY_BETWEEN_TASKS_MS)
  })
}

function enqueueFetchTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    fetchQueue.push(async () => {
      try {
        const result = await fn()
        resolve(result)
      } catch (err) {
        reject(err)
      }
    })
    processFetchQueue()
  })
}

const MIN_ICON_RETRY_DELAY_MS = 1000
const MAX_ICON_RETRY_DELAY_MS = 3000
const MAX_ICON_RETRIES = 2

function shouldAttachWorkerAuth(url: string): boolean {
  const session = loadSession()
  if (!session?.token || session.user?.status !== 'active') return false
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://placeholder.invalid'
    const target = new URL(url, base)
    const server = new URL(session.url, base)
    return target.origin === server.origin && target.pathname === '/api/icon'
  } catch {
    return false
  }
}

function clampRetryDelayMs(seconds: number): number {
  if (!Number.isFinite(seconds)) return MIN_ICON_RETRY_DELAY_MS
  return Math.min(MAX_ICON_RETRY_DELAY_MS, Math.max(MIN_ICON_RETRY_DELAY_MS, Math.round(seconds * 1000)))
}

async function resolveRetryDelayMs(res: Response): Promise<number> {
  const header = res.headers?.get?.('Retry-After')?.trim()
  if (header) {
    const numeric = Number(header)
    if (Number.isFinite(numeric)) {
      return clampRetryDelayMs(numeric)
    }
    const parsedDate = Date.parse(header)
    if (Number.isFinite(parsedDate)) {
      return clampRetryDelayMs((parsedDate - Date.now()) / 1000)
    }
  }
  const contentType = res.headers?.get?.('Content-Type')?.toLowerCase() || ''
  if (res.status === 202 || contentType.includes('application/json')) {
    try {
      const body = (await res.json()) as { retryAfter?: unknown; retry_after?: unknown }
      const raw = Number(body?.retryAfter ?? body?.retry_after)
      if (Number.isFinite(raw)) {
        return clampRetryDelayMs(raw)
      }
    } catch {}
  }
  return MIN_ICON_RETRY_DELAY_MS
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function isNonImageContentType(contentType: string): boolean {
  const normalized = contentType.toLowerCase()
  return (
    normalized.includes('application/json') ||
    normalized.includes('text/html') ||
    normalized.includes('text/plain')
  )
}

/**
 * 方案 A：异步拉取候选源二进制 Blob，带全局并发队列控制（最多同时 3 个连接）
 * 平滑排队调度，彻底消除 50+ 个书签同时发起导致的 429 Too Many Requests 限流
 */
export function fetchFaviconBlob(
  candidates: string[],
  force = false,
  signal?: AbortSignal,
): Promise<{ blob: Blob; objectUrl: string } | null> {
  return enqueueFetchTask(async () => {
    for (const url of candidates) {
      if (signal?.aborted) return null
      if (!url) continue
      let retriesRemaining = MAX_ICON_RETRIES
      let allowAuth = true
      while (!signal?.aborted) {
        const controller = new AbortController()
        const abort = () => controller.abort()
        signal?.addEventListener('abort', abort, { once: true })
        const timer = setTimeout(abort, 6000)
        let objectUrl: string | undefined
        try {
          const useAuth = allowAuth && shouldAttachWorkerAuth(url)
          const session = useAuth ? loadSession() : null
          const headers = session?.token ? { Authorization: `Bearer ${session.token}` } : undefined
          const res = await fetch(url, {
            signal: controller.signal,
            ...(headers ? { headers } : {}),
            cache: url.includes('/api/icon?') ? 'no-store' : force ? 'reload' : 'default',
          })
          if (res.status === 401 && useAuth) {
            allowAuth = false
            continue
          }
          if (res.status === 202 || res.status === 429) {
            if (retriesRemaining > 0) {
              retriesRemaining -= 1
              const delayMs = await resolveRetryDelayMs(res)
              clearTimeout(timer)
              if (await sleepWithSignal(delayMs, signal)) {
                continue
              }
              return null
            }
            break
          }
          if (!res.ok) break
          const contentType = res.headers?.get?.('Content-Type') || ''
          if (isNonImageContentType(contentType)) break
          const blob = await res.blob()
          if (signal?.aborted || blob.size < 40) break
          if (isNonImageContentType(blob.type || '')) break
          objectUrl = URL.createObjectURL(blob)
          // Do not cache HTML/error bodies or images the renderer cannot decode.
          if (!(await canRenderIcon(objectUrl, controller.signal))) break
          const result = { blob, objectUrl }
          objectUrl = undefined // ownership passes to the cache
          return result
        } catch {
          // Try the next ordinary source; cancellation exits on the next iteration.
          break
        } finally {
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
          if (objectUrl) URL.revokeObjectURL(objectUrl)
        }
      }
    }
    return null
  })
}

export async function canRenderBlob(blob: Blob, signal?: AbortSignal): Promise<boolean> {
  if (blob.size < 40 || isNonImageContentType(blob.type || '')) return false
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 6000)
  const objectUrl = URL.createObjectURL(blob)
  try {
    return await canRenderIcon(objectUrl, controller.signal)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    URL.revokeObjectURL(objectUrl)
  }
}

function canRenderIcon(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image()
    const finish = (valid: boolean) => {
      img.onload = null
      img.onerror = null
      signal.removeEventListener('abort', abort)
      img.src = ''
      resolve(valid)
    }
    const abort = () => finish(false)
    img.onload = () => finish(img.naturalWidth > 0)
    img.onerror = () => finish(false)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) finish(false)
    else img.src = url
  })
}

/** Scroll `[data-active="true"]` inside its immediate scroll container without shifting the page viewport. */
export function scrollActiveChild(container: HTMLElement | null): void {
  if (!container) return
  const active = container.querySelector<HTMLElement>('[data-active="true"]')
  if (!active) return

  const cRect = container.getBoundingClientRect()
  const aRect = active.getBoundingClientRect()

  if (container.scrollWidth > container.clientWidth) {
    if (aRect.left < cRect.left) {
      container.scrollLeft += aRect.left - cRect.left - 8
    } else if (aRect.right > cRect.right) {
      container.scrollLeft += aRect.right - cRect.right + 8
    }
  }

  if (container.scrollHeight > container.clientHeight) {
    if (aRect.top < cRect.top) {
      container.scrollTop += aRect.top - cRect.top - 8
    } else if (aRect.bottom > cRect.bottom) {
      container.scrollTop += aRect.bottom - cRect.bottom + 8
    }
  }
}
