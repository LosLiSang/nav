/** 同步服务（Worker）地址。非机密，可以写进构建产物。 */
export const DEFAULT_SYNC_URL: string =
  (import.meta.env?.VITE_SYNC_URL as string | undefined)?.trim() || 'https://nav.lisang.workers.dev'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** 允许用户只填 `xxx.workers.dev`，自动补全并校验协议（非本机必须使用 https://）；旧地址 nav-sync 自动迁移 */
export function normalizeSyncUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return ''
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return ''
  }
  if (parsed.username || parsed.password) return ''
  if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return ''
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return ''
  }
  const normalized = parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, ''))
  return normalized.replace(/^https:\/\/nav-sync\.lisang\.workers\.dev$/i, 'https://nav.lisang.workers.dev')
}
