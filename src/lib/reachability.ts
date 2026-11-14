import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Bookmark } from '../types'

export type ReachabilityState = 'checking' | 'online' | 'offline'

export type ReachabilityEntry = {
  state: ReachabilityState
  latencyMs?: number
  mixedContent?: boolean
  checkedAt: number
}

const PROBE_TIMEOUT_MS = 4500
const CACHE_TTL_MS = 60_000
const MAX_CONCURRENT = 4

const GROUP_NAME_RE = /(内网|服务器|\bgpu\b|\bvpn\b|校园网|实验室|\bnas\b|homelab|局域网|自建|主机|运维)/i
const TITLE_NAME_RE = /(内网|服务器|\bgpu\b|\bvpn\b|\bnas\b|软路由|路由器|校园网)/i
const LOOPBACK_HTTP_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|$)/i

const entries = new Map<string, ReachabilityEntry>()
const listeners = new Set<() => void>()
const inFlight = new Map<string, Promise<void>>()
const queuedSet = new Set<string>()
const queue: Array<{ origin: string; force: boolean }> = []
let activeCount = 0

function notify() {
  for (const listener of listeners) {
    listener()
  }
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.ts.net')
  ) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!ipv4) return false
  const a = Number(ipv4[1])
  const b = Number(ipv4[2])
  if (a === 10 || a === 127) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

export function probeOriginKey(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.origin
  } catch {
    return null
  }
}

export function shouldProbeBookmark(bookmark: Bookmark, groupNames?: string): boolean {
  if (bookmark.checkStatus === true) return true
  if (bookmark.checkStatus === false) return false

  let parsed: URL
  try {
    parsed = new URL(bookmark.url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false

  if (groupNames && GROUP_NAME_RE.test(groupNames)) return true
  if (TITLE_NAME_RE.test(bookmark.title)) return true
  if (isPrivateOrLocalHostname(parsed.hostname)) return true
  if (parsed.port !== '') return true

  return false
}

async function runProbe(origin: string): Promise<void> {
  const mixedContent =
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    origin.startsWith('http://') &&
    !LOOPBACK_HTTP_RE.test(origin)

  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  const startedAt = performance.now()

  try {
    await fetch(origin, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
    })
    entries.set(origin, {
      state: 'online',
      latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      checkedAt: Date.now(),
    })
  } catch {
    entries.set(origin, {
      state: 'offline',
      mixedContent,
      checkedAt: Date.now(),
    })
  } finally {
    globalThis.clearTimeout(timer)
    notify()
  }
}

function drainQueue() {
  while (activeCount < MAX_CONCURRENT && queue.length > 0) {
    const item = queue.shift()!
    queuedSet.delete(item.origin)
    if (inFlight.has(item.origin)) continue

    const existing = entries.get(item.origin)
    if (!item.force && existing && existing.state !== 'checking' && Date.now() - existing.checkedAt < CACHE_TTL_MS) {
      continue
    }

    entries.set(item.origin, { state: 'checking', checkedAt: Date.now() })
    notify()

    activeCount++
    const task = runProbe(item.origin).finally(() => {
      activeCount--
      inFlight.delete(item.origin)
      drainQueue()
    })
    inFlight.set(item.origin, task)
  }
}

export function probeOrigin(origin: string, force = false): Promise<void> {
  if (!force) {
    const existing = entries.get(origin)
    if (existing && (existing.state === 'checking' || Date.now() - existing.checkedAt < CACHE_TTL_MS)) {
      return inFlight.get(origin) ?? Promise.resolve()
    }
  }
  const activeTask = inFlight.get(origin)
  if (activeTask) return activeTask

  if (!queuedSet.has(origin)) {
    queuedSet.add(origin)
    queue.push({ origin, force })
    drainQueue()
  } else if (force) {
    const queued = queue.find((item) => item.origin === origin)
    if (queued) queued.force = true
  }

  return inFlight.get(origin) ?? Promise.resolve()
}

export function probeUrls(urls: string[], force = false): void {
  const seen = new Set<string>()
  for (const url of urls) {
    const origin = probeOriginKey(url)
    if (!origin || seen.has(origin)) continue
    seen.add(origin)
    void probeOrigin(origin, force)
  }
}

export function refreshAllProbedOrigins(): void {
  for (const origin of Array.from(entries.keys())) {
    void probeOrigin(origin, true)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useOriginReachability(url: string | null): ReachabilityEntry | undefined {
  const origin = url ? probeOriginKey(url) : null
  return useSyncExternalStore(
    subscribe,
    () => (origin ? entries.get(origin) : undefined),
    () => undefined,
  )
}

export function useProbeBookmarks(urls: string[], enabled: boolean): void {
  const originsKey = useMemo(() => {
    if (!enabled || urls.length === 0) return ''
    const origins = new Set<string>()
    for (const u of urls) {
      const key = probeOriginKey(u)
      if (key) origins.add(key)
    }
    return Array.from(origins).sort().join('\n')
  }, [enabled, urls])

  useEffect(() => {
    if (!originsKey) return
    const origins = originsKey.split('\n')
    const trigger = (force = false) => {
      for (const origin of origins) {
        void probeOrigin(origin, force)
      }
    }
    trigger(false)
    const onOnline = () => trigger(true)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') trigger(false)
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [originsKey])
}

export function describeReachability(entry?: ReachabilityEntry): string {
  if (!entry || entry.state === 'checking') {
    return '正在探测连通性...'
  }
  if (entry.state === 'online') {
    return entry.latencyMs !== undefined
      ? `在线 · 响应约 ${entry.latencyMs}ms（点击重新检测）`
      : '在线可达（点击重新检测）'
  }
  if (entry.mixedContent) {
    return '当前页面为 HTTPS，浏览器可能拦截对 HTTP 内网的探测 · 点击重试'
  }
  return '暂不可达（可能未连 VPN 或服务未启动）· 点击重试'
}
