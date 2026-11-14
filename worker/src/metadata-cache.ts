import { sha256Hex } from './crypto'
import { extractTitleFromHtml } from './fetchers'
import { normalizeTarget, safeMetadataFetch, type MetadataTransport, TargetError } from './safe-metadata-fetch'

export type MetadataKind = 'icon' | 'title'
type CacheRow = {
  key: string; kind: MetadataKind; scope: string; epoch: number; generation: number
  value: unknown; title: string | null; content_type: string | null
  fresh_until: number; stale_until: number; retry_at: number; touched_at: number; error: string | null
}
export type MetadataValue = {
  bytes?: Uint8Array; title?: string; contentType: string; version: string
  cache: 'HIT' | 'MISS' | 'STALE' | 'NEGATIVE' | 'PENDING' | 'NONE'
  error?: string; retryAfter?: number; refreshed?: boolean
}
const DAY = 86400000
const ICON_FRESH_MS = 7 * DAY
const ICON_STALE_MS = 30 * DAY
const TITLE_FRESH_MS = DAY
const TITLE_STALE_MS = 7 * DAY
const ICON_SOURCE_TIMEOUT_MS = 5000
const MAX_CACHE_ROWS = 10000
const LRU_ROW_THRESHOLD = 9500
const MAX_USER_TITLES = 1000
const LRU_USER_TITLE_THRESHOLD = 950
const MAX_CACHE_BYTES = 104857600
const LRU_BYTE_THRESHOLD = 95 * 1024 * 1024
const LRU_MIN_AGE_MS = 60000
export const READ_LIMITS = { user: 60, anonymous: 15 } as const
// Logical UI batches contain <=20 resources; each HTTP invocation does one resource.
// This keeps D1/subrequest work bounded even on a Free Worker. Three requests may run concurrently.
export const CACHE_LIMITS = { batch: 20, requestBatch: 1, concurrent: 3, refreshPerMinute: 20, cooldownSeconds: 60 }

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array | undefined {
  if (!b64) return undefined
  try {
    const binary = atob(b64)
    if (!binary.length) return undefined
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return undefined
  }
}

function decodeByteArray(arr: unknown[]): Uint8Array | undefined {
  if (!arr.length) return undefined
  const out = new Uint8Array(arr.length)
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 255) return undefined
    out[i] = v
  }
  return out
}

export function encodeStoredValue(bytes: Uint8Array): string {
  return JSON.stringify({ bytesBase64: bytesToBase64(bytes) })
}

export function decodeStoredValue(raw: unknown): Uint8Array | undefined {
  if (raw == null) return undefined
  if (raw instanceof Uint8Array) return raw.length ? raw : undefined
  if (raw instanceof ArrayBuffer) return raw.byteLength ? new Uint8Array(raw) : undefined
  if (Array.isArray(raw)) return decodeByteArray(raw)
  if (typeof raw === 'object') {
    const record = raw as { bytesBase64?: unknown; bytes?: unknown }
    if (typeof record.bytesBase64 === 'string') return base64ToBytes(record.bytesBase64)
    if (Array.isArray(record.bytes)) return decodeByteArray(record.bytes)
    return undefined
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (typeof parsed === 'string') return undefined
        return decodeStoredValue(parsed)
      } catch {
        return undefined
      }
    }
    return base64ToBytes(trimmed)
  }
  return undefined
}

export function detectIconContentType(bytes: Uint8Array): string | null {
  if (bytes.length < 40) return null
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return 'image/x-icon'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  return null
}

export class MetadataCache {
  readonly db: D1Database
  readonly transport: MetadataTransport

  constructor(db: D1Database, transport: MetadataTransport) {
    this.db = db
    this.transport = transport
  }

  async epoch(): Promise<number> {
    const row = await this.db.prepare("SELECT epoch FROM metadata_state WHERE id='public-icons'").first<{ epoch: number }>()
    if (!row) throw new Error('metadata_upgrade_required')
    return row.epoch
  }

  async quota(id: string, amount: number, limit: number, windowMs = 60000): Promise<boolean> {
    const now = Date.now()
    const row = await this.db.prepare(`INSERT INTO metadata_limits (id, used, reset_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        used = CASE WHEN reset_at <= ? THEN excluded.used ELSE used + excluded.used END,
        reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END
      WHERE reset_at <= ? OR used + excluded.used <= ?
      RETURNING id`).bind(id, amount, now + windowMs, now, now, now, limit).first()
    return Boolean(row)
  }

  target(kind: MetadataKind, raw: string): string {
    const url = normalizeTarget(raw)
    return kind === 'icon' ? `https://${url.hostname}` : url.href
  }

  async identity(kind: MetadataKind, raw: string, uid?: string) {
    const target = this.target(kind, raw)
    const scope = kind === 'icon' ? 'public' : uid
    return { target, scope, key: await sha256Hex(`v1:${kind}:${scope ?? 'anonymous'}:${target}`) }
  }

  private fromRow(row: CacheRow, cache: MetadataValue['cache']): MetadataValue {
    return {
      bytes: cache !== 'NEGATIVE' ? decodeStoredValue(row.value) : undefined,
      title: cache !== 'NEGATIVE' ? row.title ?? undefined : undefined,
      contentType: row.content_type || 'application/octet-stream',
      version: `${row.epoch}.${row.generation}`, cache,
      error: cache === 'STALE' || cache === 'NEGATIVE' ? row.error ?? 'fetch_failed' : undefined,
      retryAfter: Math.max(0, Math.ceil((row.retry_at - Date.now()) / 1000)),
    }
  }

  private async touchIfStale(row: CacheRow, now: number): Promise<void> {
    if (now - row.touched_at > DAY) {
      await this.db.prepare('UPDATE metadata_cache SET touched_at = ? WHERE key = ? AND touched_at < ?')
        .bind(now, row.key, now - DAY).run()
    }
  }

  private async fetchValue(kind: MetadataKind, target: string) {
    if (kind === 'title') {
      const signal = AbortSignal.timeout(12000)
      const { response, bytes } = await safeMetadataFetch(target, this.transport, signal, 256 * 1024)
      if (!response.ok) throw new Error('upstream_failed')
      const type = response.headers.get('content-type')?.toLowerCase() || ''
      if (!type.includes('text/html') && !type.includes('application/xhtml+xml')) throw new Error('not_html')
      const preview = new TextDecoder('ascii').decode(bytes.slice(0, 4096))
      let charset = type.match(/charset=["']?([\w-]+)/)?.[1] ||
        preview.match(/<meta[^>]*charset=["']?([\w-]+)/i)?.[1] || 'utf-8'
      if (charset === 'gb2312') charset = 'gbk'
      let html: string
      try { html = new TextDecoder(charset).decode(bytes) }
      catch { html = new TextDecoder().decode(bytes) }
      const title = extractTitleFromHtml(html)
      if (!title || new TextEncoder().encode(title).length > 2048) throw new Error('no_valid_title')
      return { title, bytes: new Uint8Array(), contentType: 'application/json', size: new TextEncoder().encode(title).length }
    }
    const host = new URL(target).hostname
    const candidates = [`${target}/favicon.ico`, `https://icons.duckduckgo.com/ip3/${host}.ico`,
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`]
    for (const candidate of candidates) {
      try {
        const signal = AbortSignal.timeout(ICON_SOURCE_TIMEOUT_MS)
        const { response, bytes } = await safeMetadataFetch(candidate, this.transport, signal, 256 * 1024)
        if (!response.ok) continue
        // Do not store SVG, HTML, unknown executables or source-controlled Content-Type.
        const contentType = detectIconContentType(bytes)
        if (!contentType) continue
        return { bytes, contentType, size: bytes.length }
      } catch (error) {
        if (error instanceof TargetError) throw error
      }
    }
    throw new Error('no_valid_icon')
  }

  async read(kind: MetadataKind, raw: string, uid: string | undefined, client: string, refresh = false): Promise<MetadataValue> {
    const { key, target, scope } = await this.identity(kind, raw, uid)
    const coldLimit = uid ? READ_LIMITS.user : READ_LIMITS.anonymous
    if (!scope) {
      if (!await this.quota(`read:${client}`, 1, coldLimit)) return { cache: 'NONE', contentType: '', version: '0', error: 'rate_limited', retryAfter: 60 }
      try { return { ...await this.fetchValue(kind, target), cache: 'NONE', version: '0' } }
      catch (error) {
        if (error instanceof TargetError) throw error
        return { cache: 'NONE', contentType: '', version: '0', error: 'fetch_failed' }
      }
    }
    const epoch = kind === 'icon' ? await this.epoch() : 1
    const now = Date.now()
    const row = await this.db.prepare('SELECT * FROM metadata_cache WHERE key=?').bind(key).first<CacheRow>()
    const valid = row?.epoch === epoch ? row : null
    const existingBytes = valid && kind === 'icon' ? decodeStoredValue(valid.value) : undefined
    const hasIconBytes = kind === 'icon' && Boolean(existingBytes && existingBytes.length > 0)
    const hasValue = kind === 'icon' ? hasIconBytes : Boolean(valid && valid.title !== null)
    const canServeStale = hasIconBytes || (hasValue && Boolean(valid && valid.stale_until > now))
    if (!refresh && valid) {
      if (hasValue && valid.fresh_until > now) {
        await this.touchIfStale(valid, now)
        return this.fromRow(valid, 'HIT')
      }
      if (valid.retry_at > now) {
        if (canServeStale) await this.touchIfStale(valid, now)
        return this.fromRow(valid, canServeStale ? 'STALE' : 'NEGATIVE')
      }
    }
    if (!await this.quota(`read:${client}`, 1, coldLimit)) {
      if (!refresh && valid && canServeStale) {
        await this.touchIfStale(valid, now)
        return this.fromRow(valid, 'STALE')
      }
      return { cache: 'PENDING', contentType: '', version: '0', error: 'rate_limited', retryAfter: 60 }
    }
    // Expired values, LRU pressure near CACHE_LIMITS, quotas and journals are reclaimed in bounded batches only.
    await this.db.batch([
      this.db.prepare(`DELETE FROM metadata_cache WHERE key IN
        (SELECT key FROM metadata_cache WHERE stale_until < ? AND retry_at < ? AND lease_until < ?
          AND touched_at < ? AND key != ? ORDER BY touched_at LIMIT 100)`).bind(now, now, now, now - 7 * DAY, key),
      this.db.prepare(`DELETE FROM metadata_cache WHERE key IN
        (SELECT key FROM metadata_cache WHERE (SELECT COUNT(*) FROM metadata_cache) >= ?
          AND lease_until <= ? AND key != ? ORDER BY touched_at ASC LIMIT 200)`).bind(LRU_ROW_THRESHOLD, now, key),
      this.db.prepare(`DELETE FROM metadata_cache WHERE key IN
        (SELECT key FROM metadata_cache WHERE ? = 'title'
          AND (SELECT COUNT(*) FROM metadata_cache WHERE scope = ? AND kind = 'title') >= ?
          AND scope = ? AND kind = 'title' AND lease_until <= ? AND key != ?
          ORDER BY touched_at ASC LIMIT 50)`).bind(kind, scope, LRU_USER_TITLE_THRESHOLD, scope, now, key),
      this.db.prepare(`DELETE FROM metadata_cache WHERE key IN
        (SELECT key FROM metadata_cache WHERE (SELECT COALESCE(SUM(byte_size), 0) FROM metadata_cache) >= ?
          AND touched_at < ? AND lease_until <= ? AND key != ?
          ORDER BY touched_at ASC LIMIT 100)`).bind(LRU_BYTE_THRESHOLD, now - LRU_MIN_AGE_MS, now, key),
      this.db.prepare('DELETE FROM metadata_limits WHERE id IN (SELECT id FROM metadata_limits WHERE reset_at < ? LIMIT 100)').bind(now - DAY),
      this.db.prepare('DELETE FROM metadata_operations WHERE rowid IN (SELECT rowid FROM metadata_operations WHERE expires_at < ? LIMIT 100)').bind(now),
      this.db.prepare('DELETE FROM metadata_audit WHERE id IN (SELECT id FROM metadata_audit WHERE created_at < ? LIMIT 100)').bind(now - 7 * DAY),
    ])
    await this.db.prepare(`INSERT OR IGNORE INTO metadata_cache (key, kind, scope, epoch, touched_at)
      SELECT ?, ?, ?, ?, ? WHERE
        (SELECT COUNT(*) FROM metadata_cache) < ? AND
        (?='icon' OR (SELECT COUNT(*) FROM metadata_cache WHERE scope=? AND kind='title') < ?)`)
      .bind(key, kind, scope, epoch, now, MAX_CACHE_ROWS, kind, scope, MAX_USER_TITLES).run()
    const owner = crypto.randomUUID()
    const lease = await this.db.prepare(`UPDATE metadata_cache SET lease_owner=?, lease_until=?, touched_at=?,
        epoch=?, value=CASE WHEN epoch=? THEN value ELSE NULL END,
        title=CASE WHEN epoch=? THEN title ELSE NULL END, byte_size=CASE WHEN epoch=? THEN byte_size ELSE 0 END
      WHERE key=? AND lease_until <= ? AND
        (SELECT COUNT(*) FROM metadata_cache WHERE lease_until > ?) < ?
      RETURNING key`).bind(owner, now + 30000, now, epoch, epoch, epoch, epoch, key, now, now, CACHE_LIMITS.concurrent).first()
    if (!lease) {
      if (valid && canServeStale) {
        await this.touchIfStale(valid, now)
        return this.fromRow(valid, 'STALE')
      }
      const exists = await this.db.prepare('SELECT key FROM metadata_cache WHERE key=?').bind(key).first()
      return { cache: 'PENDING', contentType: '', version: '0', error: exists ? 'pending' : 'capacity_limit', retryAfter: 2 }
    }
    try {
      const value = await this.fetchValue(kind, target)
      const finished = Date.now()
      const saved = await this.db.prepare(`UPDATE metadata_cache SET value=?, title=?, content_type=?, byte_size=?,
          generation=generation+1, fresh_until=?, stale_until=?, retry_at=0, error=NULL, lease_owner=NULL, lease_until=0
        WHERE key=? AND lease_owner=? AND lease_until > ? AND epoch=?
          AND (?='title' OR epoch=(SELECT epoch FROM metadata_state WHERE id='public-icons'))
          AND (SELECT COALESCE(SUM(byte_size),0) FROM metadata_cache) - byte_size + ? <= ?
        RETURNING *`).bind(
          kind === 'icon' ? encodeStoredValue(value.bytes) : null,
          'title' in value ? value.title : null,
          value.contentType,
          value.size,
          finished + (kind === 'icon' ? ICON_FRESH_MS : TITLE_FRESH_MS),
          finished + (kind === 'icon' ? ICON_STALE_MS : TITLE_STALE_MS),
          key, owner, finished, epoch, kind, value.size, MAX_CACHE_BYTES,
        ).first<CacheRow>()
      if (!saved) {
        await this.db.prepare('UPDATE metadata_cache SET lease_owner=NULL, lease_until=0 WHERE key=? AND lease_owner=?').bind(key, owner).run()
        return { cache: 'PENDING', contentType: '', version: '0', error: 'superseded_or_capacity', retryAfter: 2 }
      }
      return { ...this.fromRow(saved, 'MISS'), refreshed: true }
    } catch (error) {
      const code = error instanceof TargetError ? error.message : 'fetch_failed'
      const retryMs = hasIconBytes ? 60000 : 300000
      const failed = await this.db.prepare(`UPDATE metadata_cache SET error=?, retry_at=?, lease_owner=NULL, lease_until=0
        WHERE key=? AND lease_owner=? AND epoch=?
          AND (?='title' OR epoch=(SELECT epoch FROM metadata_state WHERE id='public-icons'))
        RETURNING *`).bind(code, Date.now() + retryMs, key, owner, epoch, kind).first<CacheRow>()
      if (error instanceof TargetError) throw error
      if (failed) {
        const failedBytes = kind === 'icon' ? decodeStoredValue(failed.value) : undefined
        const canServeFailedStale = kind === 'icon'
          ? Boolean(failedBytes && failedBytes.length > 0)
          : Boolean(failed.title !== null && failed.stale_until > Date.now())
        return this.fromRow(failed, canServeFailedStale ? 'STALE' : 'NEGATIVE')
      }
      return { cache: 'PENDING', contentType: '', version: '0', error: 'superseded', retryAfter: 2 }
    }
  }
}

export function metadataResponse(value: MetadataValue, kind: MetadataKind): Response {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Metadata-Cache': value.cache,
    'X-Metadata-Version': value.version,
    ...(value.retryAfter ? { 'Retry-After': String(value.retryAfter) } : {}),
  }
  const exists = kind === 'title' ? Boolean(value.title) : Boolean(value.bytes?.length)
  if (!exists) {
    return Response.json({ ok: false, error: value.error || 'fetch_failed', retryAfter: value.retryAfter },
      { status: value.error === 'rate_limited' ? 429 : value.cache === 'PENDING' ? 202 : 502, headers })
  }
  if (kind === 'title') return Response.json({ ok: true, title: value.title, source: 'page',
    stale: value.cache === 'STALE', error: value.error, version: value.version }, { headers })
  return new Response(value.bytes, { headers: { ...headers, 'Content-Type': value.contentType, 'X-Content-Type-Options': 'nosniff' } })
}
