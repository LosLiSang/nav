import assert from 'node:assert/strict'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  DAY_MS,
  OAUTH_CODE_PREFIX,
  SESSION_TTL_MS,
  accountOnLogin,
  canSync,
  checkUserUpdate,
  decodeOAuthState,
  encodeOAuthState,
  isAllowedOrigin,
  isValidClientNonce,
  normalizeReturnTo,
  parseList,
  planWrite,
  renewedExpiry,
  withFragment,
} from '../worker/src/policy.ts'
import {
  PayloadTooLargeError,
  publicTransport,
  readBoundedText,
} from '../worker/src/safe-metadata-fetch.ts'

// Node's built-in TS loader requires explicit extensions on relative imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z\d]+$/i.test(specifier) &&
      context.parentURL?.includes('/worker/src/')
    ) {
      return nextResolve(`${specifier}.ts`, context)
    }
    return nextResolve(specifier, context)
  },
})

const {
  MetadataCache,
  READ_LIMITS,
  decodeStoredValue,
  detectIconContentType,
  encodeStoredValue,
  metadataResponse,
} = await import('../worker/src/metadata-cache.ts')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS_DIR = path.join(ROOT, 'worker', 'migrations')

function createMigratedSqlite() {
  const sqlite = new DatabaseSync(':memory:')
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.includes('0005_cleanup_indexes.sql'))
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'))
  }
  return sqlite
}

function wrapD1(sqlite) {
  function bindStatement(sql, params) {
    return {
      bind(...next) {
        return bindStatement(sql, next)
      },
      async first() {
        const row = sqlite.prepare(sql).get(...params)
        return row === undefined ? null : row
      },
      async run() {
        return sqlite.prepare(sql).run(...params)
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) }
      },
      _execSync() {
        sqlite.prepare(sql).run(...params)
      },
    }
  }
  return {
    prepare(sql) {
      return bindStatement(sql, [])
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        for (const stmt of statements) stmt._execSync()
        sqlite.exec('COMMIT')
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
      return statements.map(() => ({ success: true }))
    },
  }
}

const PAGES = 'https://loslisang.github.io'

test('parseList splits, trims and dedupes', () => {
  for (const [input, expected] of [
    [undefined, []],
    ['', []],
    ['a, b ,a', ['a', 'b']],
    ['https://x.io  http://localhost:5173', ['https://x.io', 'http://localhost:5173']],
  ]) assert.deepEqual(parseList(input), expected)
})

test('isAllowedOrigin compares normalized origins only', () => {
  for (const [origin, expected] of [
    [PAGES, true],
    ['https://LosLiSang.github.io', true],
    ['https://loslisang.github.io.evil.com', false],
    ['http://loslisang.github.io', false],
    ['null', false],
    [undefined, false],
  ]) assert.equal(isAllowedOrigin(origin, [PAGES]), expected, String(origin))
})

test('normalizeReturnTo blocks open redirects and strips hash', () => {
  for (const [input, allowed, expected] of [
    [`${PAGES}/nav/`, [PAGES], `${PAGES}/nav/`],
    [`${PAGES}/nav/dev/#old`, [PAGES], `${PAGES}/nav/dev/`],
    ['https://evil.com/nav/', [PAGES], null],
    [`https://user:pw@loslisang.github.io/nav/`, [PAGES], null],
    ['javascript:alert(1)', [PAGES], null],
    ['/nav/', [PAGES], null],
    [`${PAGES}/nav/`, [], null],
    ['http://localhost:5173/', [PAGES, 'http://localhost:5173'], 'http://localhost:5173/'],
  ]) assert.equal(normalizeReturnTo(input, allowed), expected, input)
})

test('withFragment puts params in the hash', () => {
  assert.equal(withFragment(`${PAGES}/nav/`, { login_code: 'a b' }), `${PAGES}/nav/#login_code=a+b`)
})

test('accountOnLogin: admin list wins, existing kept, new pending', () => {
  const admins = ['LosLiSang']
  for (const [login, existing, expected] of [
    ['loslisang', null, { role: 'admin', status: 'active' }],
    ['LosLiSang', { role: 'user', status: 'disabled' }, { role: 'admin', status: 'active' }],
    ['alice', null, { role: 'user', status: 'pending' }],
    ['alice', { role: 'user', status: 'active' }, { role: 'user', status: 'active' }],
    ['bob', { role: 'admin', status: 'active' }, { role: 'admin', status: 'active' }],
    ['carol', { role: 'user', status: 'disabled' }, { role: 'user', status: 'disabled' }],
  ]) assert.deepEqual(accountOnLogin(login, admins, existing), expected, login)
})

test('only active accounts may sync', () => {
  for (const [status, expected] of [['active', true], ['pending', false], ['disabled', false]]) {
    assert.equal(canSync({ role: 'user', status }), expected)
  }
})

test('checkUserUpdate validates and protects the last admin', () => {
  const admin = { role: 'admin', status: 'active' }
  const pending = { role: 'user', status: 'pending' }
  for (const [target, patch, admins, expected] of [
    [pending, { status: 'active' }, 1, { ok: true, next: { role: 'user', status: 'active' } }],
    [pending, { role: 'root' }, 1, { ok: false, error: 'invalid_role' }],
    [pending, { status: 'gone' }, 1, { ok: false, error: 'invalid_status' }],
    [pending, {}, 1, { ok: false, error: 'empty_patch' }],
    [admin, { status: 'disabled' }, 1, { ok: false, error: 'last_admin' }],
    [admin, { role: 'user' }, 1, { ok: false, error: 'last_admin' }],
    [admin, { status: 'disabled' }, 2, { ok: true, next: { role: 'admin', status: 'disabled' } }],
    [admin, { role: 'admin' }, 1, { ok: true, next: admin }],
  ]) assert.deepEqual(checkUserUpdate(target, patch, admins), expected, JSON.stringify(patch))
})

test('renewedExpiry slides only in the second half of the session', () => {
  const now = 1_000_000
  for (const [expiresAt, expected] of [
    [now - 1, null],
    [now, null],
    [now + SESSION_TTL_MS - DAY_MS, null],
    [now + DAY_MS, now + SESSION_TTL_MS],
  ]) assert.equal(renewedExpiry(expiresAt, now), expected)
})

test('planWrite keeps optimistic concurrency', () => {
  const now = 500
  for (const [input, expected] of [
    [{ currentUpdatedAt: null, expected: null, incoming: 100, force: false }, { conflict: false, nextUpdatedAt: 100 }],
    [{ currentUpdatedAt: null, expected: 7, incoming: null, force: false }, { conflict: false, nextUpdatedAt: now }],
    [{ currentUpdatedAt: 200, expected: 100, incoming: 300, force: false }, { conflict: true }],
    [{ currentUpdatedAt: 200, expected: 100, incoming: 300, force: true }, { conflict: false, nextUpdatedAt: 300 }],
    [{ currentUpdatedAt: 200, expected: 200, incoming: 150, force: false }, { conflict: false, nextUpdatedAt: 201 }],
    [{ currentUpdatedAt: 200, expected: null, incoming: 300, force: false }, { conflict: true }],
    [{ currentUpdatedAt: 200, expected: null, incoming: 300, force: true }, { conflict: false, nextUpdatedAt: 300 }],
  ]) assert.deepEqual(planWrite({ ...input, now }), expected, JSON.stringify(input))
})

test('OAuth client_nonce validation and state encoding preserve backward compatibility', () => {
  assert.equal(OAUTH_CODE_PREFIX, 'nb1_')
  assert.equal(isValidClientNonce('abcDEF_0123-4567'), true)
  assert.equal(isValidClientNonce('short_15_chars_'), false)
  assert.equal(isValidClientNonce('a'.repeat(129)), false)
  assert.equal(isValidClientNonce('invalid!chars+here1234'), false)
  assert.equal(isValidClientNonce(null), false)

  const legacy = encodeOAuthState(`${PAGES}/nav/`)
  assert.equal(legacy, `${PAGES}/nav/`)
  assert.deepEqual(decodeOAuthState(legacy), { returnTo: `${PAGES}/nav/`, nonceHash: null })

  const bound = encodeOAuthState(`${PAGES}/nav/`, 'deadbeef')
  assert.equal(bound, `${PAGES}/nav/\ndeadbeef`)
  assert.deepEqual(decodeOAuthState(bound), { returnTo: `${PAGES}/nav/`, nonceHash: 'deadbeef' })
  assert.deepEqual(decodeOAuthState(`${PAGES}/nav/\n`), { returnTo: `${PAGES}/nav/`, nonceHash: null })
})

test('readBoundedText enforces UTF-8 byteLength limits', async () => {
  const cjk = '你好你好' // 4 UTF-16 chars, 12 UTF-8 bytes
  assert.equal(await readBoundedText(new Request('https://example.com', { method: 'PUT', body: cjk }), 12), cjk)
  await assert.rejects(
    readBoundedText(new Request('https://example.com', { method: 'PUT', body: cjk }), 11),
    PayloadTooLargeError,
  )
  await assert.rejects(
    readBoundedText(
      new Request('https://example.com', { method: 'PUT', headers: { 'Content-Length': '100' }, body: 'ok' }),
      10,
    ),
    PayloadTooLargeError,
  )
})

test('requestPublic cancels 3xx redirect body instead of reading maxBytes', async () => {
  let canceled = false
  let pulled = 0
  const body = new ReadableStream({
    pull(controller) {
      pulled++
      controller.enqueue(new Uint8Array(64).fill(65))
    },
    cancel() {
      canceled = true
    },
  })
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(body, { status: 302, headers: { Location: 'https://example.com/next' } })
  try {
    const res = await publicTransport.request(new URL('https://example.com/start'), '93.184.216.34', AbortSignal.timeout(5000), 16)
    assert.equal(res.status, 302)
    assert.equal(res.headers.get('location'), 'https://example.com/next')
    assert.equal(canceled, true)
    assert.ok(pulled <= 1)
  } finally {
    globalThis.fetch = prevFetch
  }
})

function makeIconPayload(headerBytes, totalLength = 64) {
  const out = new Uint8Array(totalLength)
  out.set(headerBytes, 0)
  return out
}

test('decodeStoredValue and detectIconContentType support Base64, legacy byte[], WebP, and GIF', () => {
  const png = makeIconPayload([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const encoded = encodeStoredValue(png)
  assert.match(encoded, /"bytesBase64"/)
  assert.doesNotMatch(encoded, /"bytes":/)
  assert.deepEqual(decodeStoredValue(encoded), png)
  assert.deepEqual(decodeStoredValue(JSON.stringify({ bytes: Array.from(png) })), png)
  assert.deepEqual(decodeStoredValue(Array.from(png)), png)
  assert.equal(decodeStoredValue('not valid base64!'), undefined)
  assert.equal(decodeStoredValue(JSON.stringify({ bytes: [256] })), undefined)

  const webp = makeIconPayload([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
  const gif87 = makeIconPayload([0x47, 0x49, 0x46, 0x38, 0x37, 0x61])
  const gif89 = makeIconPayload([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  assert.equal(detectIconContentType(png), 'image/png')
  assert.equal(detectIconContentType(makeIconPayload([0xff, 0xd8, 0xff])), 'image/jpeg')
  assert.equal(detectIconContentType(makeIconPayload([0x00, 0x00, 0x01, 0x00])), 'image/x-icon')
  assert.equal(detectIconContentType(webp), 'image/webp')
  assert.equal(detectIconContentType(gif87), 'image/gif')
  assert.equal(detectIconContentType(gif89), 'image/gif')
  assert.equal(detectIconContentType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null)
  assert.equal(detectIconContentType(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null)
})

test('D1 migrations 0001-0005 apply cleanly and create expected indexes', () => {
  const sqlite = createMigratedSqlite()
  const indexes = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name)
  for (const name of [
    'idx_oauth_states_expires',
    'idx_login_codes_expires',
    'idx_user_memos_delta',
    'idx_metadata_cache_stale_touched',
    'idx_metadata_cache_touched',
    'idx_metadata_limits_reset',
    'idx_metadata_operations_expires',
  ]) {
    assert.ok(indexes.includes(name), `missing index ${name}`)
  }
})

test('MetadataCache: 7d/30d TTLs, throttled touched_at, STALE preservation, per-source timeout fallback', async () => {
  const sqlite = createMigratedSqlite()
  const webp = makeIconPayload([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
  const signals = []
  let failUpstream = false
  const transport = {
    async resolve() {
      return ['93.184.216.34']
    },
    async request(url, _addr, signal) {
      signals.push(signal)
      if (failUpstream) throw new Error('upstream_down')
      if (url.hostname === 'example.com') {
        throw new DOMException('timed out', 'TimeoutError')
      }
      if (url.hostname === 'icons.duckduckgo.com') {
        return new Response(webp, { status: 200 })
      }
      return new Response(null, { status: 404 })
    },
  }
  const cache = new MetadataCache(wrapD1(sqlite), transport)
  const miss = await cache.read('icon', 'https://example.com', 'user-1', 'u:user-1')
  assert.equal(miss.cache, 'MISS')
  assert.equal(miss.contentType, 'image/webp')
  assert.deepEqual(miss.bytes, webp)
  assert.equal(signals.length, 2)
  assert.notEqual(signals[0], signals[1])

  const rowAfterMiss = sqlite.prepare('SELECT value, fresh_until, stale_until, touched_at FROM metadata_cache').get()
  assert.match(rowAfterMiss.value, /"bytesBase64"/)
  const spanFresh = rowAfterMiss.fresh_until - rowAfterMiss.touched_at
  const spanStale = rowAfterMiss.stale_until - rowAfterMiss.touched_at
  assert.ok(spanFresh >= 7 * DAY_MS - 5000 && spanFresh <= 7 * DAY_MS + 5000)
  assert.ok(spanStale >= 30 * DAY_MS - 5000 && spanStale <= 30 * DAY_MS + 5000)

  // HIT within 1 day does not rewrite touched_at.
  const hit1 = await cache.read('icon', 'https://example.com', 'user-1', 'u:user-1')
  assert.equal(hit1.cache, 'HIT')
  const touchedAfterHit1 = sqlite.prepare('SELECT touched_at FROM metadata_cache').get().touched_at
  assert.equal(touchedAfterHit1, rowAfterMiss.touched_at)

  // HIT older than 1 day throttle-updates touched_at.
  const oldTouch = Date.now() - DAY_MS - 5000
  sqlite.prepare('UPDATE metadata_cache SET touched_at = ?').run(oldTouch)
  const hit2 = await cache.read('icon', 'https://example.com', 'user-1', 'u:user-1')
  assert.equal(hit2.cache, 'HIT')
  const touchedAfterHit2 = sqlite.prepare('SELECT touched_at FROM metadata_cache').get().touched_at
  assert.ok(touchedAfterHit2 > oldTouch + DAY_MS)

  // Expired fresh_until + stale_until with failing upstream still serves STALE with preserved bytes and <=60s retry.
  failUpstream = true
  const past = Date.now() - 10_000
  sqlite.prepare('UPDATE metadata_cache SET fresh_until = ?, stale_until = ?, retry_at = 0').run(past, past)
  const stale = await cache.read('icon', 'https://example.com', 'user-1', 'u:user-1')
  assert.equal(stale.cache, 'STALE')
  assert.equal(stale.error, 'fetch_failed')
  assert.deepEqual(stale.bytes, webp)
  assert.ok((stale.retryAfter ?? 0) > 0 && (stale.retryAfter ?? 0) <= 60)
  const staleRes = metadataResponse(stale, 'icon')
  assert.equal(staleRes.status, 200)
  assert.equal(staleRes.headers.get('X-Metadata-Cache'), 'STALE')
  assert.deepEqual(new Uint8Array(await staleRes.arrayBuffer()), webp)
})

test('MetadataCache: stricter anonymous cold-miss quota and LRU eviction near limits', async () => {
  assert.equal(READ_LIMITS.anonymous, 15)
  assert.equal(READ_LIMITS.user, 60)

  const sqlite = createMigratedSqlite()
  const png = makeIconPayload([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const transport = {
    async resolve() {
      return ['93.184.216.34']
    },
    async request() {
      return new Response(png, { status: 200 })
    },
  }
  const cache = new MetadataCache(wrapD1(sqlite), transport)

  for (let i = 0; i < READ_LIMITS.anonymous; i++) {
    const res = await cache.read('icon', `https://anon-${i}.example`, undefined, 'ip:anon1')
    assert.equal(res.cache, 'MISS')
  }
  const blocked = await cache.read('icon', 'https://anon-over.example', undefined, 'ip:anon1')
  assert.equal(blocked.cache, 'PENDING')
  assert.equal(blocked.error, 'rate_limited')

  for (let i = 0; i < READ_LIMITS.anonymous + 2; i++) {
    const res = await cache.read('icon', `https://user-${i}.example`, 'user-1', 'u:user-1')
    assert.equal(res.cache, 'MISS')
  }

  // Seed 9505 non-expired rows so LRU threshold (9500) fires and evicts oldest touched_at rows.
  const future = Date.now() + 10 * DAY_MS
  const insert = sqlite.prepare(
    'INSERT OR IGNORE INTO metadata_cache (key, kind, scope, epoch, stale_until, touched_at, lease_until) VALUES (?, ?, ?, 1, ?, ?, 0)',
  )
  sqlite.exec('BEGIN')
  for (let i = 0; i < 9505; i++) {
    insert.run(`seed-${i}`, 'icon', 'public', future, i + 1)
  }
  sqlite.exec('COMMIT')
  const countBefore = sqlite.prepare('SELECT COUNT(*) AS c FROM metadata_cache').get().c
  assert.ok(countBefore >= 9500)

  const afterEvict = await cache.read('icon', 'https://fresh-after-lru.example', 'user-1', 'u:user-1')
  assert.equal(afterEvict.cache, 'MISS')
  assert.equal(sqlite.prepare("SELECT key FROM metadata_cache WHERE key='seed-0'").get(), undefined)
  assert.ok(sqlite.prepare("SELECT key FROM metadata_cache WHERE key='seed-9504'").get())

  // Seed 955 non-expired titles for user-2 on a fresh DB so per-user title LRU (950) evicts oldest touched_at titles.
  const titleSqlite = createMigratedSqlite()
  const titleInsert = titleSqlite.prepare(
    "INSERT OR IGNORE INTO metadata_cache (key, kind, scope, epoch, title, stale_until, touched_at, lease_until) VALUES (?, 'title', 'user-2', 1, 'old', ?, ?, 0)",
  )
  titleSqlite.exec('BEGIN')
  for (let i = 0; i < 955; i++) {
    titleInsert.run(`title-seed-${i}`, future, i + 1)
  }
  titleSqlite.exec('COMMIT')

  const htmlCache = new MetadataCache(wrapD1(titleSqlite), {
    async resolve() { return ['93.184.216.34'] },
    async request() {
      return new Response('<html><head><title>New Title</title></head></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
    },
  })
  const titleAfterEvict = await htmlCache.read('title', 'https://fresh-title-lru.example', 'user-2', 'u:user-2')
  assert.equal(titleAfterEvict.cache, 'MISS')
  assert.equal(titleAfterEvict.title, 'New Title')
  assert.equal(titleSqlite.prepare("SELECT key FROM metadata_cache WHERE key='title-seed-0'").get(), undefined)
  assert.ok(titleSqlite.prepare("SELECT key FROM metadata_cache WHERE key='title-seed-954'").get())
})
