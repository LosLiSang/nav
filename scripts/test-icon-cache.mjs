import assert from 'node:assert/strict'
import { test } from 'node:test'
import { iconStatus, planIconCleanup, toggleSelection } from '../src/lib/iconCache.ts'
import { IconRequestPool } from '../src/lib/iconRequestPool.ts'
import { fetchFaviconBlob, getFaviconCandidates } from '../src/lib/utils.ts'
import { normalizeSyncUrl } from '../src/lib/sync-url.ts'
import {
  DEVICE_LOCAL_SETTINGS,
  buildSyncDoc,
  loadLocalDirty,
  loadLocalTimestamp,
  loadSyncSensitive,
  saveLocalDirty,
  saveLocalTimestamp,
  saveSyncSensitive,
  syncDocSignature,
} from '../src/lib/sync.ts'
import { completeLoginFromLocation, loadSession, saveSession, startLogin } from '../src/lib/auth.ts'
import { generateTotp } from '../src/lib/totp.ts'
import { getCalendarDayInfo, getMonthCalendarGrid } from '../src/lib/calendar.ts'

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    removeItem: (key) => {
      map.delete(key)
    },
    clear: () => {
      map.clear()
    },
  }
}

async function withMockBrowser(overrides, fn) {
  const prevWindow = globalThis.window
  const prevLocalStorage = globalThis.localStorage
  const prevSessionStorage = globalThis.sessionStorage
  const prevFetch = globalThis.fetch
  const prevImage = globalThis.Image
  const prevCreateObjectURL = URL.createObjectURL
  const prevRevokeObjectURL = URL.revokeObjectURL

  const localStorage = overrides.localStorage ?? createMemoryStorage()
  const sessionStorage = overrides.sessionStorage ?? createMemoryStorage()
  globalThis.localStorage = localStorage
  globalThis.sessionStorage = sessionStorage
  globalThis.window = {
    location: {
      origin: 'https://nav.example.com',
      pathname: '/',
      search: '',
      hash: '',
      hostname: 'nav.example.com',
      assign: () => {},
      ...(overrides.location ?? {}),
    },
    history: {
      replaceState: () => {},
      ...(overrides.history ?? {}),
    },
    ...(overrides.window ?? {}),
  }
  if (overrides.fetch) globalThis.fetch = overrides.fetch
  if (overrides.Image) globalThis.Image = overrides.Image
  if (overrides.createObjectURL) URL.createObjectURL = overrides.createObjectURL
  if (overrides.revokeObjectURL) URL.revokeObjectURL = overrides.revokeObjectURL

  try {
    return await fn({ localStorage, sessionStorage })
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
    if (prevLocalStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevLocalStorage
    if (prevSessionStorage === undefined) delete globalThis.sessionStorage
    else globalThis.sessionStorage = prevSessionStorage
    globalThis.fetch = prevFetch
    if (prevImage === undefined) delete globalThis.Image
    else globalThis.Image = prevImage
    URL.createObjectURL = prevCreateObjectURL
    URL.revokeObjectURL = prevRevokeObjectURL
  }
}

const bookmark = (id, url, extra = {}) => ({ id, url, title: id, order: 0, createdAt: 1, updatedAt: 1, ...extra })
const rows = [
  bookmark('empty', 'https://empty.test/a', { categoryId: 'main' }),
  bookmark('shared', 'https://empty.test/b', { subCategoryId: 'sub' }),
  bookmark('good', 'https://good.test', { categoryId: 'main' }),
  bookmark('manual', 'https://empty.test/c', { iconUrl: 'data:image/svg+xml,manual' }),
  bookmark('invalid', 'http://[broken'),
]

test('empty means neither a valid remote result nor a manual icon', () => {
  for (const [row, cached, failed, expected] of [
    [rows[0], {}, {}, 'empty'],
    [rows[0], { 'empty.test': 'blob:valid' }, {}, 'remote'],
    [rows[0], { 'empty.test': 'blob:broken' }, { 'empty.test': true }, 'empty'],
    [rows[3], {}, { 'empty.test': true }, 'manual'],
    [bookmark('spaces', 'https://empty.test', { iconUrl: '  ' }), {}, {}, 'empty'],
  ]) assert.equal(iconStatus(row, cached, failed), expected)
})

test('default empty selection protects valid remote and manual icons', () => {
  const plan = planIconCleanup(rows, ['empty', 'good', 'manual'], 'empty', { 'good.test': 'blob:valid' }, {})
  assert.deepEqual(plan.bookmarks.map(b => b.id), ['empty'])
  assert.deepEqual(plan.targets, [{ domain: 'empty.test', url: 'https://empty.test/a' }])
  assert.deepEqual(plan.relatedBookmarks.map(b => b.id), ['shared'])
})

test('all mode deduplicates domains and excludes manual overrides', () => {
  const plan = planIconCleanup(rows, ['empty', 'shared', 'manual', 'empty', 'invalid'], 'all', {}, {})
  assert.equal(plan.targets.length, 1)
  assert.deepEqual(plan.invalidBookmarks.map(b => b.id), ['invalid'])
  assert.deepEqual(plan.relatedBookmarks, [])
  assert.deepEqual(planIconCleanup(rows, [], 'all', {}, {}).targets, [])
})

test('hierarchical selection toggles only the requested group', () => {
  assert.deepEqual(toggleSelection(['good'], ['empty', 'shared'], true), ['good', 'empty', 'shared'])
  assert.deepEqual(toggleSelection(['good', 'empty', 'shared'], ['empty', 'shared'], false), ['good'])
})

test('requests deduplicate and invalidation only supersedes the target domain', async () => {
  const pool = new IconRequestPool()
  let release
  let calls = 0
  let oldCurrent
  const old = pool.run('a', async (current, signal) => {
    calls++
    oldCurrent = current
    await new Promise(resolve => { release = resolve })
    return signal.aborted ? 'cancelled' : 'old'
  })
  assert.equal(pool.run('a', () => { throw new Error('duplicate') }), old)
  const other = pool.run('b', async current => current())
  await Promise.resolve()
  pool.invalidate(['a'])
  assert.equal(oldCurrent(), false)
  const fresh = pool.run('a', async current => current() ? 'fresh' : 'stale')
  release()
  assert.equal(await old, 'cancelled')
  assert.equal(await fresh, 'fresh')
  assert.equal(await other, true)
  assert.equal(calls, 1)
})

test('IconRequestPool.invalidateAll cancels every in-flight request', async () => {
  const pool = new IconRequestPool()
  let releaseA
  let releaseB
  let currentA
  let currentB
  const taskA = pool.run('a', async (isCurrent, signal) => {
    currentA = isCurrent
    await new Promise((resolve) => { releaseA = resolve })
    return signal.aborted
  })
  const taskB = pool.run('b', async (isCurrent, signal) => {
    currentB = isCurrent
    await new Promise((resolve) => { releaseB = resolve })
    return signal.aborted
  })
  await Promise.resolve()
  pool.invalidateAll()
  assert.equal(currentA(), false)
  assert.equal(currentB(), false)
  releaseA()
  releaseB()
  assert.equal(await taskA, true)
  assert.equal(await taskB, true)
})

test('getFaviconCandidates omits force=1 and direct site /favicon.ico', async () => {
  await withMockBrowser({}, async ({ localStorage }) => {
    localStorage.setItem('nav_server_url', 'https://sync.example.com')
    const candidates = getFaviconCandidates('https://docs.github.com/en', undefined, true)
    assert.equal(candidates[0], 'https://sync.example.com/api/icon?domain=docs.github.com')
    assert.ok(candidates.every((item) => !item.includes('force=')))
    assert.ok(candidates.every((item) => !item.endsWith('/favicon.ico')))
    assert.deepEqual(candidates.slice(1), [
      'https://icons.duckduckgo.com/ip3/docs.github.com.ico',
      'https://www.google.com/s2/favicons?domain=docs.github.com&sz=64',
    ])
  })
})

test('fetchFaviconBlob attaches Bearer only on active configured sync /api/icon and retries 202/429', async () => {
  const seenRequests = []
  let decodeAttempts = 0

  class MockImage {
    set src(value) {
      if (!value) return
      decodeAttempts += 1
      queueMicrotask(() => {
        this.naturalWidth = 32
        this.onload?.()
      })
    }
  }

  let workerCall = 0
  await withMockBrowser(
    {
      Image: MockImage,
      createObjectURL: () => 'blob:mock-icon',
      revokeObjectURL: () => {},
      fetch: async (url, init = {}) => {
        const headers = init.headers ?? {}
        seenRequests.push({ url, auth: headers.Authorization ?? null })
        if (url.startsWith('https://sync.example.com/api/icon')) {
          workerCall += 1
          if (workerCall === 1) {
            return new Response(JSON.stringify({ ok: false, error: 'pending', retryAfter: 1 }), {
              status: 202,
              headers: { 'Content-Type': 'application/json' },
            })
          }
          if (workerCall === 2) {
            return new Response('', {
              status: 429,
              headers: { 'Retry-After': '1' },
            })
          }
          return new Response(new Uint8Array(64).fill(1), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          })
        }
        return new Response('', { status: 404 })
      },
    },
    async () => {
      saveSession({
        url: 'https://sync.example.com',
        token: 'secret-token',
        expiresAt: Date.now() + 60_000,
        user: {
          id: 'u-1',
          login: 'alice',
          name: null,
          avatarUrl: null,
          role: 'user',
          status: 'active',
          createdAt: 1,
          lastLoginAt: 1,
        },
      })

      const ok = await fetchFaviconBlob(['https://sync.example.com/api/icon?domain=example.com'])
      assert.equal(ok?.objectUrl, 'blob:mock-icon')
      assert.equal(workerCall, 3)
      // 202 JSON body must never be passed to Image decoder
      assert.equal(decodeAttempts, 1)
      assert.equal(seenRequests[0].auth, 'Bearer secret-token')

      // Never send Bearer token to fallback CDNs or other origins
      const external = await fetchFaviconBlob(['https://icons.duckduckgo.com/ip3/example.com.ico'])
      assert.equal(external, null)
      assert.equal(seenRequests.at(-1).auth, null)
    },
  )
})

test('normalizeSyncUrl enforces HTTPS on non-loopback hosts and strips credentials', () => {
  assert.equal(normalizeSyncUrl('https://sync.example.com/'), 'https://sync.example.com')
  assert.equal(normalizeSyncUrl('http://sync.example.com'), '')
  assert.equal(normalizeSyncUrl('http://localhost:8787/'), 'http://localhost:8787')
  assert.equal(normalizeSyncUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787')
  assert.equal(normalizeSyncUrl('http://[::1]:8787/'), 'http://[::1]:8787')
  assert.equal(normalizeSyncUrl('https://user:pass@sync.example.com'), '')
  assert.equal(normalizeSyncUrl('ftp://sync.example.com'), '')
})

test('sync.ts scopes storage keys, strips sidebars, canonicalizes signatures, and supports sensitive toggle', async () => {
  assert.ok(DEVICE_LOCAL_SETTINGS.includes('rightSidebarCollapsed'))
  assert.ok(DEVICE_LOCAL_SETTINGS.includes('leftSidebarCollapsed'))

  await withMockBrowser({ location: { pathname: '/dev/' } }, async ({ localStorage }) => {
    saveLocalTimestamp(1234)
    saveLocalDirty(true)
    assert.equal(loadLocalTimestamp(), 1234)
    assert.equal(loadLocalDirty(), true)
    assert.equal(localStorage.getItem('nav_sync_local_ts:nav-workspace-dev'), '1234')
    assert.equal(localStorage.getItem('nav_sync_local_dirty:nav-workspace-dev'), '1')
    saveLocalDirty(false)
    assert.equal(loadLocalDirty(), false)

    assert.equal(loadSyncSensitive(), true)
    saveSyncSensitive(false)
    assert.equal(loadSyncSensitive(), false)

    const sampleInput = {
      categories: [{ id: 'c1', name: 'A', color: '#000', order: 0 }],
      subSections: [],
      subCategories: [],
      bookmarks: [],
      totpAccounts: [{ id: 't1', name: 'GH', secret: 'JBSWY3DPEHPK3PXP', createdAt: 1 }],
      settings: {
        activeCategoryId: 'c1',
        rightSidebarCollapsed: false,
        leftSidebarCollapsed: false,
        weatherApiKey: 'secret-weather-key',
      },
    }
    const stripped = buildSyncDoc(sampleInput)
    assert.deepEqual(stripped.totpAccounts, [])
    assert.equal('weatherApiKey' in stripped.settings, false)
    assert.equal('rightSidebarCollapsed' in stripped.settings, false)
    assert.equal('leftSidebarCollapsed' in stripped.settings, false)

    const docA = {
      categories: [{ order: 0, name: 'A', id: 'c1', color: '#000' }],
      subSections: [],
      subCategories: [],
      bookmarks: [],
      totpAccounts: [],
      settings: { b: 2, a: 1, opt: undefined },
    }
    const docB = {
      settings: { a: 1, b: 2 },
      totpAccounts: [],
      bookmarks: [],
      subCategories: [],
      subSections: [],
      categories: [{ id: 'c1', color: '#000', name: 'A', order: 0 }],
    }
    assert.equal(syncDocSignature(docA), syncDocSignature(docB))
  })
})

test('auth.ts binds OAuth nonce in sessionStorage and revokes previous account token on switch', async () => {
  let assignedUrl = ''
  const authCalls = []

  await withMockBrowser(
    {
      location: {
        origin: 'https://nav.example.com',
        pathname: '/',
        search: '',
        hash: '',
        assign: (url) => {
          assignedUrl = url
        },
      },
      fetch: async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null
        authCalls.push({ url, method: init.method, headers: init.headers ?? {}, body })
        if (url.endsWith('/auth/exchange')) {
          return new Response(
            JSON.stringify({
              token: 'new-token',
              expiresAt: Date.now() + 60_000,
              user: {
                id: 'u-new',
                login: 'bob',
                name: null,
                avatarUrl: null,
                role: 'user',
                status: 'active',
                createdAt: 1,
                lastLoginAt: 1,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      },
    },
    async ({ localStorage, sessionStorage }) => {
      localStorage.setItem('nav_server_url', 'https://sync.example.com')
      saveSession({
        url: 'https://sync.example.com',
        token: 'old-token',
        expiresAt: Date.now() + 60_000,
        user: {
          id: 'u-old',
          login: 'alice',
          name: null,
          avatarUrl: null,
          role: 'user',
          status: 'active',
          createdAt: 1,
          lastLoginAt: 1,
        },
      })

      startLogin('https://sync.example.com')
      const startParams = new URL(assignedUrl).searchParams
      const nonce = startParams.get('client_nonce')
      assert.ok(nonce && nonce.length >= 16)
      assert.ok(sessionStorage.getItem('nav_oauth_intent'))

      // Missing intent must reject nb1_ login codes
      const savedIntent = sessionStorage.getItem('nav_oauth_intent')
      sessionStorage.removeItem('nav_oauth_intent')
      globalThis.window.location.hash = '#login_code=nb1_testcode'
      const rejected = await completeLoginFromLocation()
      assert.equal(rejected.status, 'error')
      assert.equal(authCalls.length, 0)

      // Valid intent completes exchange, passes clientNonce, and logs out old session
      sessionStorage.setItem('nav_oauth_intent', savedIntent)
      globalThis.window.location.hash = '#login_code=nb1_testcode'
      const accepted = await completeLoginFromLocation()
      assert.equal(accepted.status, 'ok')
      assert.equal(accepted.previousAccountId, 'u-old')
      assert.equal(loadSession()?.user.id, 'u-new')
      assert.equal(authCalls[0].body.clientNonce, nonce)
      assert.equal(authCalls[1].url, 'https://sync.example.com/auth/logout')
      assert.equal(authCalls[1].headers.Authorization, 'Bearer old-token')
    },
  )
})

test('totp.ts validates Base32 strictly and calendar.ts works with hoisted formatters', async () => {
  assert.equal((await generateTotp('')).code, '------')
  assert.equal((await generateTotp('invalid!base32')).code, '------')
  assert.equal((await generateTotp('JBSW=3DP')).code, '------')
  const totp = await generateTotp('JBSWY3DPEHPK3PXP')
  assert.match(totp.code, /^\d{6}$/)

  const info = getCalendarDayInfo(new Date(2026, 0, 1), 2026, 0)
  assert.equal(info.holiday, '元旦')
  assert.ok(info.lunarMonthName.length > 0 && info.lunarDayName.length > 0)
  const grid = getMonthCalendarGrid(2026, 0)
  assert.ok(grid.length === 35 || grid.length === 42)
})
