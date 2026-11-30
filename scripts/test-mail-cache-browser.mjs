// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail keeps a sign-in on the device and never in the file, and keeps a
// cache of mail that can be listed fast and deleted completely.
//
//   npm run build:single --prefix mail && node scripts/test-mail-cache-browser.mjs
//
// The storage modules (mail/src/grants.ts, mail/src/cache.ts) are only as good
// as what a real browser's IndexedDB and WebCrypto do with them, so this loads
// the BUILT shell twice: from a tiny http server on 127.0.0.1 (a real origin,
// where IndexedDB persists) and from file:// (where a sign-in must not be
// written at all). The modules are bundled by the rig and put in the page
// beside the app: the app itself exposes neither, on `window.bento` or anywhere.
//
//   A. Sign-ins on an http origin: a grant survives a reload and decrypts; the
//      stored record holds no plaintext token (every string and byte of the
//      raw record is searched, and the search is proved on a planted decoy);
//      the key is not extractable; a ciphertext moved to another record does
//      not open; a planted extractable key is replaced, never used; forget
//      leaves no record; the token is nowhere in the page, the serialized
//      document, localStorage, the URL, the console or `bento`.
//   B. Sign-ins on file://: held for the session, gone after a reload, nothing
//      written to IndexedDB or localStorage. A token put on an account in
//      memory is not in serialize() and not in a file really saved.
//   C. The cache, the same rows against IndexedDB and against memory (a sealed
//      document): mailboxes, newest-first listings per mailbox, sources with a
//      byte budget and least-recently-read eviction, sync states, the outbox,
//      optimistic effects, counts, clear.
//   D. IndexedDB only: a mailbox listing goes through the index (the store is
//      never scanned); everything survives a reload, outbox order included;
//      garbage written straight into the stores is dropped on read; a sealed
//      document writes nothing and purges what an unsealed session left;
//      clear and dropDocument leave no record; a database deleted underneath
//      an open handle; a full device (simulated: see the row) evicts sources,
//      then reports a typed error.
//   E. 10,000 messages put and listed within a bound.
//
// Every request to anywhere but the rig's own server is aborted and recorded,
// and any is a failure. Every token is an obvious fake.
//
// Mutations (each run, judged by exit code): grants.ts storing and reading the
// grant's plaintext bytes as `ct` -> A "no string and no run of bytes" and the
// final "no database holds the token" go red. The wrap key made extractable ->
// the three key rows. chooseBackend picking IndexedDB on file: -> all of B.
// cache.ts openCache ignoring `sealed` -> every sealed row in B, C and D.
// model.ts forFile returning its input -> the serialize and saved-file rows.
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const SHELL_URL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
const SHELL_BYTES = readFileSync(fileURLToPath(SHELL_URL))
const ENGINE = process.env.BENTO_BROWSER === 'webkit' ? 'webkit' : 'chromium'

// Measured on the build machine (Chromium headless shell, a profile on disk):
// put 10,000 in about 370 ms (510 ms when all 10,000 already exist), list a
// 5,000-message mailbox in about 26 ms, its newest 50 in under 1 ms. The
// bounds are about three times that; the last is a floor of 10 ms, since
// three times one millisecond is inside the noise.
const PUT_BOUND_MS = 1100
const LIST_BOUND_MS = 80
const PAGE_BOUND_MS = 10

const TOKEN = 'test-token-1'
const TOKEN2 = 'test-token-2-on-file'
const DECOY = 'decoy-plaintext-0001'

// Helpers every page gets, before the app's own script. Test-only.
function helpers() {
  const reqp = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
  const T = {
    names: async () => (await indexedDB.databases()).map((d) => d.name),
    /** Open a database that exists (never creating one). */
    async open(name) {
      if (!(await T.names()).includes(name)) return null
      return reqp(indexedDB.open(name))
    },
    /** Every key and value of every store: [{ store, key, value }]. */
    async dump(name) {
      const db = await T.open(name)
      if (!db) return []
      const out = []
      for (const store of db.objectStoreNames) {
        const s = db.transaction(store).objectStore(store)
        const [keys, values] = await Promise.all([reqp(s.getAllKeys()), reqp(s.getAll())])
        keys.forEach((key, i) => out.push({ store, key, value: values[i] }))
      }
      db.close()
      return out
    },
    async write(name, store, value, key) {
      const db = await T.open(name)
      const t = db.transaction(store, 'readwrite')
      const done = new Promise((res, rej) => { t.oncomplete = res; t.onabort = () => rej(t.error) })
      if (key === undefined) t.objectStore(store).put(value); else t.objectStore(store).put(value, key)
      await done
      db.close()
    },
    /** Is `needle` anywhere in a value: any string, any key, any run of bytes (as bytes and as UTF-16)? */
    holds(v, needle, seen = new Set()) {
      if (typeof v === 'string') return v.includes(needle)
      if (typeof v !== 'object' || v === null || seen.has(v)) return false
      seen.add(v)
      const bytes = v instanceof ArrayBuffer ? new Uint8Array(v) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : null
      if (bytes) {
        let latin = ''
        for (let i = 0; i < bytes.length; i++) latin += String.fromCharCode(bytes[i])
        const wide = needle.split('').map((c) => c + '\0').join('')
        return latin.includes(needle) || latin.includes(wide)
      }
      if (typeof CryptoKey !== 'undefined' && v instanceof CryptoKey) return false   // opaque: see the exportKey row
      if (v instanceof Map || v instanceof Set) return [...v].some((x) => T.holds(x, needle, seen))
      return Object.entries(v).some(([k, x]) => k.includes(needle) || T.holds(x, needle, seen))
    },
    /** Does any database of this origin hold `needle`? */
    async anywhere(needle) {
      for (const name of await T.names()) if (T.holds(await T.dump(name), needle)) return name
      return null
    },
    rejects: async (p) => { try { await p; return null } catch (e) { return { name: e?.name, kind: e?.kind, message: String(e?.message) } } },
  }
  window.__t = T
}

const grantOf = (token) => ({ token, kind: 'bearer', obtained: 1_800_000_000_000, scope: 'mail' })

const MAIL = fileURLToPath(new URL('../mail/', import.meta.url))
const { build } = createRequire(new URL('../mail/package.json', import.meta.url))('esbuild')
const DEVICE = (await build({
  stdin: { contents: "export * as grants from './grants.ts'; export * as cache from './cache.ts'", resolveDir: `${MAIL}src`, loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'BentoDevice', target: 'es2022',
})).outputFiles[0].text

const server = createServer((req, res) => {
  if (req.method !== 'GET') { res.writeHead(405).end(); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(SHELL_BYTES)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`
const HTTP_URL = `${BASE}/Bento_Mail.bento.html`

// A PROFILE ON DISK, not the default throwaway context: that one keeps
// IndexedDB in memory, which is neither what a person's browser does nor how
// fast it is (bulk writes measured about three times slower there), and it
// cannot be closed and opened again.
const PROFILE = mkdtempSync(join(tmpdir(), 'bento-mail-cache-'))
const stray = []
const errors = []
const consoleText = []
const launch = async () => {
  const context = await (ENGINE === 'webkit' ? webkit : chromium).launchPersistentContext(PROFILE, { executablePath: process.env.CHROME_PATH, headless: true, viewport: { width: 1200, height: 800 } })
  await context.route(/^https?:/, (r) => {
    const url = r.request().url()
    if (url.startsWith(`${BASE}/`)) return r.continue()
    stray.push(url)
    return r.abort()
  })
  await context.addInitScript(helpers)
  await context.addInitScript({ content: `${DEVICE};window.__device=BentoDevice` })
  return context
}
let context = await launch()
try {
  const open = async (url) => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => consoleText.push(m.text()))
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.doc && window.__device && window.__t)
    return p
  }
  const reload = async (p) => { await p.reload(); await p.waitForFunction(() => window.bento?.doc && window.__device && window.__t) }

  // ════════════════════════════════════════════════════════ A. http: sign-ins
  H(`A. sign-ins on an http origin (${ENGINE})`)
  let p = await open(HTTP_URL)
  const put = await p.evaluate(async (g) => {
    const { grants: G } = window.__device
    const b = G.chooseBackend()
    const grants = new G.Grants('doc-1', b)
    await grants.put('acc-1', g)
    return { name: b.name, persistent: grants.persistent, back: await grants.get('acc-1'), dbs: await window.__t.names() }
  }, grantOf(TOKEN))
  ok(put.name === 'indexeddb' && put.persistent === true, 'on http://127.0.0.1 the chosen backend is IndexedDB, and says it is persistent')
  ok(put.back?.token === TOKEN && put.dbs.includes('bento-mail-grants'), 'a grant is put and read back, and the database exists')

  await reload(p)
  const after = await p.evaluate(async () => {
    const { grants: G } = window.__device
    const b = G.chooseBackend()
    const g = await new G.Grants('doc-1', b).get('acc-1')
    return { g, name: b.name, other: await new G.Grants('doc-2', b).get('acc-1') }
  })
  ok(after.name === 'indexeddb' && JSON.stringify(after.g) === JSON.stringify(grantOf(TOKEN)), 'after a reload the grant is still there and decrypts to the same grant')
  ok(after.other === null, 'another document with the same account id has no grant')

  const raw = await p.evaluate(async ({ token, decoy }) => {
    const T = window.__t
    const recs = await T.dump('bento-mail-grants')
    const grant = recs.find((r) => r.store === 'grants')
    const key = recs.find((r) => r.store === 'key')?.value
    const out = {
      stores: [...new Set(recs.map((r) => r.store))].sort(),
      count: recs.length,
      grantKeys: Object.keys(grant?.value ?? {}).sort().join(),
      ivBytes: grant?.value?.iv?.byteLength,
      ctBytes: grant?.value?.ct?.byteLength,
      holdsToken: T.holds(recs, token),
      holdsBearer: T.holds(recs.filter((r) => r.store === 'grants').map((r) => r.value), 'bearer'),
      isKey: key instanceof CryptoKey,
      extractable: key?.extractable,
      algorithm: key?.algorithm?.name,
      length: key?.algorithm?.length,
      exportRaw: await T.rejects(crypto.subtle.exportKey('raw', key)),
      exportJwk: await T.rejects(crypto.subtle.exportKey('jwk', key)),
    }
    // The search is only worth its "no" if it can say "yes": plant a decoy as
    // a string, as bytes and as UTF-16 bytes, and find each.
    const bytes = new TextEncoder().encode(decoy)
    const wide = new Uint16Array([...decoy].map((c) => c.charCodeAt(0)))
    out.decoys = []
    for (const [k, v] of [['d1', { deep: [{ s: `x${decoy}y` }] }], ['d2', { b: bytes.buffer }], ['d3', { w: wide }]]) {
      await T.write('bento-mail-grants', 'grants', v, k)
      out.decoys.push(T.holds(await T.dump('bento-mail-grants'), decoy))
      const db = await T.open('bento-mail-grants')
      const t = db.transaction('grants', 'readwrite'); t.objectStore('grants').delete(k)
      await new Promise((r) => { t.oncomplete = r }); db.close()
    }
    out.clean = T.holds(await T.dump('bento-mail-grants'), decoy)
    return out
  }, { token: TOKEN, decoy: DECOY })
  ok(raw.stores.join() === 'grants,key' && raw.count === 2, 'the database holds one key and one grant record')
  ok(raw.grantKeys === 'ct,iv,v' && raw.ivBytes === 12 && raw.ctBytes > 16, `the grant record is { v, iv (12 bytes), ct (${raw.ctBytes} bytes) }`)
  ok(raw.decoys.every(Boolean) && raw.clean === false, 'the record search finds a planted string, planted bytes and planted UTF-16 bytes (and nothing once they are removed)')
  ok(raw.holdsToken === false && raw.holdsBearer === false, 'no string and no run of bytes in the raw records is the token, or any of the grant in the clear')
  ok(raw.isKey && raw.extractable === false && raw.algorithm === 'AES-GCM' && raw.length === 256, 'the stored key is an AES-GCM 256 CryptoKey marked not extractable')
  ok(raw.exportRaw !== null && raw.exportJwk !== null, `exportKey is refused for raw and jwk (${raw.exportRaw?.name})`)

  const moved = await p.evaluate(async (g) => {
    const T = window.__t
    const { grants: G } = window.__device
    const b = G.indexedDbBackend()
    const grants = new G.Grants('doc-1', b)
    const k1 = JSON.stringify(['doc-1', 'acc-1']), k2 = JSON.stringify(['doc-1', 'acc-2'])
    const rec = (await T.dump('bento-mail-grants')).find((r) => r.key === k1).value
    await T.write('bento-mail-grants', 'grants', rec, k2)
    const out = { moved: await grants.get('acc-2') }
    out.movedGone = !(await T.dump('bento-mail-grants')).some((r) => r.key === k2)
    out.original = (await grants.get('acc-1'))?.token
    // a record that is not a record, and a plaintext grant someone else wrote
    await T.write('bento-mail-grants', 'grants', 'junk', JSON.stringify(['doc-1', 'acc-3']))
    await T.write('bento-mail-grants', 'grants', g, JSON.stringify(['doc-1', 'acc-4']))
    out.junk = await grants.get('acc-3')
    out.plain = await grants.get('acc-4')
    out.left = (await T.dump('bento-mail-grants')).filter((r) => r.store === 'grants').length
    // two writes of the same grant never share an IV
    const ivs = new Set()
    for (let i = 0; i < 20; i++) {
      await grants.put('acc-1', (await grants.get('acc-1')))
      ivs.add([...(await T.dump('bento-mail-grants')).find((r) => r.key === k1).value.iv].join())
    }
    out.ivs = ivs.size
    return out
  }, grantOf('test-token-4'))
  ok(moved.moved === null && moved.original === TOKEN, 'a ciphertext copied onto another account\'s record does not open there (the original still does)')
  ok(moved.movedGone, 'and the record that would not open is removed')
  ok(moved.junk === null && moved.plain === null && moved.left === 1, 'garbage and a plaintext grant written straight into the store read as no grant, and are removed')
  ok(moved.ivs === 20, '20 rewrites of the same grant in the real store: 20 different IVs')

  const leaks = async (page, token) => page.evaluate(async (token) => {
    const T = window.__t
    const ls = Object.entries({ ...localStorage }).flat().join('\n')
    const ss = Object.entries({ ...sessionStorage }).flat().join('\n')
    return {
      html: document.documentElement.outerHTML.includes(token),
      serialize: window.bento.serialize().includes(token),
      doc: JSON.stringify(window.bento.doc).includes(token),
      localStorage: ls.includes(token),
      sessionStorage: ss.includes(token),
      url: location.href.includes(token) || document.referrer.includes(token),
      cookie: document.cookie.includes(token),
      title: document.title.includes(token),
      history: JSON.stringify(history.state ?? null).includes(token),
      // anything reachable from the app's scripting surface, a few levels down
      bento: (() => {
        const seen = new Set()
        const walk = (v, depth) => {
          if (typeof v === 'string') return v.includes(token)
          if ((typeof v !== 'object' && typeof v !== 'function') || v === null || seen.has(v) || depth > 5 || v instanceof Node) return false
          seen.add(v)
          let names = []
          try { names = Object.getOwnPropertyNames(v) } catch { return false }
          return names.some((k) => { let x; try { x = v[k] } catch { return false } return walk(x, depth + 1) })
        }
        return walk(window.bento, 0)
      })(),
      windowOwn: Object.getOwnPropertyNames(window).some((k) => { try { return typeof window[k] === 'string' && window[k].includes(token) } catch { return false } }),
    }
  }, token)
  const leakRow = (l, where) => {
    for (const [k, v] of Object.entries(l)) ok(v === false, `${where}: the token is not in ${k}`)
  }
  leakRow(await leaks(p, TOKEN), 'http')

  const planted = await p.evaluate(async (g) => {
    const T = window.__t
    const { grants: G } = window.__device
    // Something else on the origin swaps the key for one it can export.
    const loose = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
    await T.write('bento-mail-grants', 'key', loose, 'wrap')
    const grants = new G.Grants('doc-1', G.indexedDbBackend())
    const old = await grants.get('acc-1')
    await grants.put('acc-1', g)
    const key = (await T.dump('bento-mail-grants')).find((r) => r.store === 'key').value
    return { old, back: (await grants.get('acc-1'))?.token, extractable: key.extractable, exported: await T.rejects(crypto.subtle.exportKey('raw', key)) }
  }, grantOf(TOKEN))
  ok(planted.extractable === false && planted.exported !== null, 'an extractable key planted in the store is replaced by a non-extractable one, never used')
  ok(planted.old === null && planted.back === TOKEN, 'the grant sealed under the lost key reads as not signed in; a new sign-in is stored and read back')

  const forgot = await p.evaluate(async () => {
    const T = window.__t
    const { grants: G } = window.__device
    const grants = new G.Grants('doc-1', G.chooseBackend())
    await grants.forget('acc-1')
    await grants.forget('acc-never')
    return { g: await grants.get('acc-1'), left: (await T.dump('bento-mail-grants')).filter((r) => r.store === 'grants').length }
  })
  ok(forgot.g === null && forgot.left === 0, 'forget: no grant, and no grant record left in the database')

  // ═══════════════════════════════════════════════════════ B. file: sign-ins
  H('B. sign-ins on file://')
  const f = await open(SHELL_URL)
  const fput = await f.evaluate(async (g) => {
    const { grants: G } = window.__device
    const b = G.chooseBackend()
    const grants = new G.Grants('doc-1', b)
    await grants.put('acc-1', g)
    return { origin: location.origin, protocol: location.protocol, name: b.name, persistent: grants.persistent, back: (await grants.get('acc-1'))?.token, dbs: await window.__t.names(), inIdb: await window.__t.anywhere(g.token) }
  }, grantOf(TOKEN2))
  ok(fput.protocol === 'file:' && fput.name === 'memory' && fput.persistent === false, `on file:// (origin ${JSON.stringify(fput.origin)}) the chosen backend is memory, and says it is not persistent`)
  ok(fput.back === TOKEN2, 'the grant is held for the session')
  ok(!fput.dbs.includes('bento-mail-grants') && fput.inIdb === null, `no sign-in database was created, and no database of the page holds the token (databases: ${fput.dbs.join(', ') || 'none'})`)
  leakRow(await leaks(f, TOKEN2), 'file')
  await reload(f)
  const fafter = await f.evaluate(async (token) => {
    const { grants: G } = window.__device
    return {
      g: await new G.Grants('doc-1', G.chooseBackend()).get('acc-1'),
      dbs: await window.__t.names(),
      inIdb: await window.__t.anywhere(token),
      ls: Object.entries({ ...localStorage }).flat().join('\n').includes(token),
    }
  }, TOKEN2)
  ok(fafter.g === null, 'after a reload the grant is gone: the account reads as not signed in')
  ok(!fafter.dbs.includes('bento-mail-grants') && fafter.inIdb === null && fafter.ls === false, 'and nothing was written to IndexedDB or localStorage')

  // ── the FILE: a credential put on an account in memory, then a real save
  for (const key of ['showSaveFilePicker', 'showOpenFilePicker']) await f.evaluate((k) => { delete window[k] }, key)
  const planted2 = await f.evaluate((token) => {
    window.bento.store.commit((d) => {
      d.accounts.push({ id: 'acc-file', kind: 'jmap', name: 'Planted account', token, nested: { refreshToken: token },
        session: `https://mail.example/jmap/session?access_token=${token}` })
    }, 'plant')
    return { inMemory: JSON.stringify(window.bento.doc).includes(token), serialized: window.bento.serialize().includes(token) }
  }, TOKEN2)
  ok(planted2.inMemory && !planted2.serialized, 'a token planted on an account is in memory (control) and not in serialize()')
  const download = f.waitForEvent('download')
  await f.evaluate(() => { void window.bento.save() })
  const saved = readFileSync(await (await download).path(), 'utf8')
  ok(saved.includes('Planted account') && saved.includes('acc-file'), `the saved file holds that account (${saved.length} characters written)`)
  ok(!saved.includes(TOKEN2), 'and the token is nowhere in it: not a key, not nested, not in the session address')

  // A sealed document's cache on a page that has never had the cache database.
  const fsealed = await f.evaluate(async () => {
    const { cache: C } = window.__device
    const before = await window.__t.names()
    const c = await C.openCache({ docId: 'doc-sealed', accountId: 'acc-1', sealed: true })
    await c.putMailboxes([{ id: 'in', name: 'Inbox', role: 'inbox', parentId: null, total: 1, unread: 0, sort: 0 }], 's1')
    await c.putSource('m1', 'Subject: sealed\r\n\r\nbody')
    await c.enqueue({ kind: 'destroy', ids: ['m1'] })
    await C.dropDocument('doc-nothing')
    return { before, after: await window.__t.names(), persistent: c.persistent, boxes: (await c.mailboxes()).length }
  })
  ok(fsealed.persistent === false && fsealed.boxes === 1, 'a sealed document\'s cache works, and says it is not persistent')
  ok(!fsealed.before.includes('bento-mail-cache') && !fsealed.after.includes('bento-mail-cache'), 'and neither it nor dropDocument created the cache database')
  await f.close()

  // ═════════════════════════════════════════ C. the cache: the same rows, twice
  // Runs in the page; returns [ok, description] rows.
  const contract = async ({ docId, sealed }) => {
    const { cache: C } = window.__device
    const T = window.__t
    const rows = []
    const ok = (c, m) => rows.push([!!c, m])
    const same = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
    const c = await C.openCache({ docId, accountId: 'acc-1', sealed, sourceBudget: 1000 })
    const other = await C.openCache({ docId, accountId: 'acc-2', sealed, sourceBudget: 1000 })
    ok(c.persistent === !sealed, `persistent is ${!sealed}`)
    const box = (id, sort, name = id) => ({ id, name, role: id === 'in' ? 'inbox' : '', parentId: null, total: 0, unread: 0, sort })
    const msg = (id, at, boxes, flags = {}) => ({
      id, blobId: `b-${id}`, threadId: `t-${id}`, mailboxIds: boxes, flags,
      sum: { from: 'a@example.com', fromName: 'A', to: ['me@example.com'], subject: `s ${id}`, date: at, snippet: '', msgid: `<${id}@x>`, refs: [], att: 0, cal: false },
      size: 100, receivedAt: at,
    })
    const ids = (l) => l.map((m) => m.id).join()

    // mailboxes and state
    same(await c.mailboxes(), [], 'no mailboxes at first')
    same(await c.state('mailbox'), '', 'no state at first: the empty string')
    await c.putMailboxes([box('zz', 2), box('in', 0), box('ar', 1, 'Archive')], 'mb-1')
    same((await c.mailboxes()).map((b) => b.id), ['in', 'ar', 'zz'], 'mailboxes come back in sort order')
    same(await c.state('mailbox'), 'mb-1', 'putMailboxes recorded the state with them')
    await c.putMailboxes([{ ...box('ar', 1, 'Archived'), total: 7, unread: 2 }], 'mb-2')
    same((await c.mailboxes()).find((b) => b.id === 'ar'), { id: 'ar', name: 'Archived', role: '', parentId: null, total: 7, unread: 2, sort: 1 }, 'a second put replaces the listed mailbox and keeps the others')
    same((await c.mailboxes()).length, 3, '(three mailboxes)')
    await c.setState('email', 'em-1')
    same([await c.state('email'), await c.state('mailbox')], ['em-1', 'mb-2'], 'the two states are separate')

    // messages
    await c.putMessages([msg('m1', 1000, ['in']), msg('m2', 3000, ['in', 'ar']), msg('m3', 2000, ['ar']), msg('m4', 4000, ['in']), msg('m5', 2000, ['in']), msg('m0', 2000, ['in'])])
    same(ids(await c.messages({ mailboxId: 'in' })), 'm4,m2,m5,m0,m1', 'a mailbox lists newest first (equal times: id descending)')
    same(ids(await c.messages({ mailboxId: 'ar' })), 'm2,m3', 'a message in two mailboxes is listed in both')
    same(ids(await c.messages({})), 'm4,m2,m5,m3,m0,m1', 'no mailbox: every message, newest first')
    same(ids(await c.messages({ mailboxId: 'in', limit: 2 })), 'm4,m2', 'limit takes the newest')
    same(ids(await c.messages({ mailboxId: 'in', before: 3000 })), 'm5,m0,m1', 'before is exclusive')
    same(ids(await c.messages({ mailboxId: 'in', before: 3000, limit: 1 })), 'm5', 'before and limit together')
    same(ids(await c.messages({ limit: 3 })), 'm4,m2,m5', 'limit with no mailbox')
    same(ids(await c.messages({ mailboxId: 'nowhere' })), '', 'an unknown mailbox is empty')
    same(ids(await c.messages({ mailboxId: 'in', limit: 0 })), '', 'limit 0')
    same(await c.message('m2'), msg('m2', 3000, ['in', 'ar']), 'one message by id, exactly as put')
    same(await c.message('nope'), null, 'an unknown id is null')
    await c.putMessages([msg('m1', 5000, ['ar'], { seen: true })])
    same([ids(await c.messages({ mailboxId: 'in' })), ids(await c.messages({ mailboxId: 'ar' }))], ['m4,m2,m5,m0', 'm1,m2,m3'], 'putting a message again replaces it: it leaves its old mailbox and its old place in time')
    same(ids(await other.messages({})), '', 'another account of the same document sees none of it')

    // sources, budget 1000 bytes
    let all = ''
    for (let i = 0; i < 256; i++) all += String.fromCharCode(i)
    await c.putSource('m1', all)
    ok((await c.source('m1')) === all, 'a source round-trips every byte value')
    same(await c.source('m9'), null, 'no source: null')
    same(await T.rejects(c.putSource('m1', 'snow ☃')), { name: 'CacheError', kind: 'invalid', message: 'bento/mail: that is not something the mail cache stores' }, 'a source that is not a binary string is refused with a typed error')
    await c.removeMessages(['m1'])
    same([await c.message('m1'), await c.source('m1'), (await c.counts()).bytes], [null, null, 0], 'removing a message removes its source')
    const body = (ch, n) => ch.repeat(n)
    await c.putSource('a', body('a', 400))
    await c.putSource('b', body('b', 400))
    same((await c.counts()).bytes, 800, 'two sources of 400 bytes: 800 held')
    await c.source('a')                         // a is now the most recently read
    await c.putSource('c', body('c', 400))      // 1200 > 1000: one must go
    same([!!(await c.source('a')), !!(await c.source('b')), !!(await c.source('c'))], [true, false, true], 'over the budget, the least recently READ source is evicted (not the oldest written)')
    same((await c.counts()).bytes, 800, 'and the bytes held are back under the budget')
    await c.source('c'); await c.source('a')    // c is now the least recently read
    await c.putSource('d', body('d', 700))      // needs both a and c gone? 800 + 700 = 1500: c, then a
    same([!!(await c.source('a')), !!(await c.source('c')), !!(await c.source('d')), (await c.counts()).bytes], [false, false, true, 700], 'eviction goes on, oldest read first, until the new source fits')
    await c.putSource('d', body('d', 300))
    same([(await c.source('d')).length, (await c.counts()).bytes], [300, 300], 'replacing a source counts its new size, not both')
    await c.putSource('huge', body('h', 1001))
    same([await c.source('huge'), !!(await c.source('d')), (await c.counts()).bytes], [null, true, 300], 'a source larger than the whole budget is not kept, and evicts nothing')
    await other.putSource('o', body('o', 900))
    same([(await c.counts()).bytes, (await other.counts()).bytes, !!(await c.source('d'))], [300, 900, true], 'the budget is per account')

    // the outbox
    same(await c.outbox(), [], 'the outbox starts empty')
    const e1 = await c.enqueue({ kind: 'flags', ids: ['m2'], flags: { seen: true } })
    const e2 = await c.enqueue({ kind: 'move', ids: ['m3'], to: 'in', from: 'ar' })
    const e3 = await c.enqueue({ kind: 'send', raw: 'Subject: x\r\n\r\nhi', identityId: 'id-1', sendAt: 9000 })
    same([e1.seq, e2.seq, e3.seq, e1.tries], [1, 2, 3, 0], 'entries are numbered in order, from 1')
    same((await c.outbox()).map((e) => [e.seq, e.op.kind]), [[1, 'flags'], [2, 'move'], [3, 'send']], 'the outbox lists them in that order')
    same((await c.outbox())[2].op, { kind: 'send', raw: 'Subject: x\r\n\r\nhi', identityId: 'id-1', sendAt: 9000 }, 'an op comes back as it went in')
    await c.failed(1, 'the server said no')
    await c.failed(1, 'x'.repeat(2000))
    const f1 = (await c.outbox())[0]
    same([f1.tries, f1.error.length], [2, 500], 'failed counts the tries and keeps a bounded error text')
    await c.done(2)
    await c.done(77)
    await c.failed(77, 'nothing there')
    same((await c.outbox()).map((e) => e.seq), [1, 3], 'done removes one entry; done or failed on an unknown number does nothing')
    await c.done(3)
    const e4 = await c.enqueue({ kind: 'destroy', ids: ['m9'] })
    same(e4.seq, 4, 'a number is never reused, even after the last entry is done')
    same((await other.enqueue({ kind: 'destroy', ids: ['x'] })).seq, 1, 'each account numbers its own outbox')
    same((await T.rejects(c.enqueue({ kind: 'explode', ids: [] })))?.kind, 'invalid', 'an op of an unknown kind is refused')
    same((await c.counts()).outbox, 2, 'counts: the outbox')

    // optimistic effects
    await c.applyLocal({ kind: 'flags', ids: ['m2', 'm4', 'gone'], flags: { seen: true, star: true } })
    same([(await c.message('m2')).flags, (await c.message('m4')).flags, (await c.message('m3')).flags], [{ seen: true, star: true }, { seen: true, star: true }, {}], 'applyLocal flags: set on the named messages only; an unknown id is skipped')
    await c.applyLocal({ kind: 'flags', ids: ['m2'], flags: { star: false } })
    same((await c.message('m2')).flags, { seen: true, star: false }, 'flags merge: one flag changes, the others stay')
    await c.applyLocal({ kind: 'move', ids: ['m2'], to: 'zz', from: 'in' })
    same([(await c.message('m2')).mailboxIds, ids(await c.messages({ mailboxId: 'zz' })), ids(await c.messages({ mailboxId: 'in' }))], [['ar', 'zz'], 'm2', 'm4,m5,m0'], 'applyLocal move with a source mailbox: leaves that one, keeps the others, and the listings follow')
    await c.applyLocal({ kind: 'move', ids: ['m2'], to: 'in' })
    same([(await c.message('m2')).mailboxIds, ids(await c.messages({ mailboxId: 'ar' })), ids(await c.messages({ mailboxId: 'zz' }))], [['in'], 'm3', ''], 'applyLocal move with no source: the message is in the target only')
    await c.putSource('m4', 'Subject: four\r\n\r\n')
    await c.applyLocal({ kind: 'destroy', ids: ['m4'] })
    same([await c.message('m4'), await c.source('m4'), ids(await c.messages({ mailboxId: 'in' }))], [null, null, 'm2,m5,m0'], 'applyLocal destroy: the message and its source are gone')
    const before = JSON.stringify(await c.messages({}))
    await c.applyLocal({ kind: 'send', raw: 'x', identityId: 'i' })
    same(JSON.stringify(await c.messages({})), before, 'applyLocal send changes no cached message')

    // removing mailboxes
    await c.putMessages([msg('k1', 100, ['zz']), msg('k2', 200, ['zz', 'in'])])
    await c.putSource('k1', 'Subject: k1\r\n\r\n')
    await c.removeMailboxes(['zz'])
    same([(await c.mailboxes()).map((b) => b.id), await c.message('k1'), await c.source('k1'), (await c.message('k2')).mailboxIds], [['in', 'ar'], null, null, ['in']], 'removing a mailbox: it is gone, a message only in it is gone with its source, a message also elsewhere stays there')

    same((await T.rejects(c.putMessages([{ id: 'bad' }])))?.kind, 'invalid', 'putting something that is not a message is refused')
    same((await T.rejects(c.putMailboxes([{ ...box('q', 1), role: 'junk' }], 's')))?.kind, 'invalid', 'putting a mailbox with an unknown role is refused')

    // counts and clear
    same(await c.counts(), { messages: 5, bytes: 300, outbox: 2 }, 'counts: messages, source bytes, outbox')
    await c.clear()
    same([await c.counts(), await c.mailboxes(), await c.messages({}), await c.outbox(), await c.state('mailbox'), await c.state('email'), await c.source('d')],
      [{ messages: 0, bytes: 0, outbox: 0 }, [], [], [], '', '', null], 'clear: nothing of the account is left')
    same([await other.counts(), !!(await other.source('o'))], [{ messages: 0, bytes: 900, outbox: 1 }, true], 'and the other account is untouched')
    if (!sealed) {
      const left = (await T.dump('bento-mail-cache')).filter((r) => Array.isArray(r.key) && r.key[0] === docId && r.key[1] === 'acc-1')
      same(left.length, 0, 'no record of the cleared account is left in any store of the database')
    }
    same((await c.enqueue({ kind: 'destroy', ids: ['z'] })).seq > 0, true, 'the cleared account still works')
    await other.clear(); await c.clear()
    return rows
  }
  for (const sealed of [false, true]) {
    H(`C. the cache contract, ${sealed ? 'in memory (a sealed document)' : 'in IndexedDB'}`)
    for (const [c, m] of await p.evaluate(contract, { docId: sealed ? 'doc-c-sealed' : 'doc-c-open', sealed })) ok(c, m)
  }
  const sealedTrace = await p.evaluate(async () => (await window.__t.dump('bento-mail-cache')).filter((r) => window.__t.holds(r, 'doc-c-sealed')).length)
  ok(sealedTrace === 0, 'after the sealed run, no record in the cache database mentions the sealed document')

  // ══════════════════════════════════════════════════════ D. IndexedDB only
  H('D. IndexedDB: the index, reloads, garbage, sealing, deletion')
  const seed = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const c = await C.openCache({ docId: 'doc-d', accountId: 'acc-1', sealed: false })
    const sum = (i) => ({ from: 'a@example.com', fromName: 'A', to: [], subject: `s${i}`, date: i, snippet: '', msgid: `<${i}@x>`, refs: [], att: 0, cal: false })
    const list = []
    for (let i = 0; i < 400; i++) list.push({ id: `big-${i}`, blobId: '', threadId: '', mailboxIds: ['big'], flags: {}, size: 1, receivedAt: 10_000 + i, sum: sum(i) })
    for (let i = 0; i < 5; i++) list.push({ id: `small-${i}`, blobId: '', threadId: '', mailboxIds: ['small'], flags: {}, size: 1, receivedAt: 500 + i, sum: sum(i) })
    await c.putMessages(list)
    await c.putMailboxes([{ id: 'big', name: 'Big', role: '', parentId: null, total: 400, unread: 0, sort: 1 }, { id: 'small', name: 'Small', role: 'inbox', parentId: null, total: 5, unread: 0, sort: 0 }], 'mb-9')
    await c.setState('email', 'em-9')
    await c.putSource('small-0', 'Subject: kept\r\n\r\nacross a reload')
    for (const id of ['x1', 'x2', 'x3', 'x4', 'x5']) await c.enqueue({ kind: 'destroy', ids: [id] })
    await c.done(2)
    await c.failed(3, 'offline')

    // Count what a listing asks the database for.
    const calls = []
    const wrap = (proto, name, what) => {
      const orig = proto[name]
      proto[name] = function (...args) {
        const r = orig.apply(this, args)
        const entry = { what: `${what}.${name}`, on: this.name, n: null }
        calls.push(entry)
        r.addEventListener('success', () => {
          if (Array.isArray(r.result)) entry.n = r.result.length
          else if (r.result) entry.n = (entry.n ?? 0) + 1      // one per cursor step
        })
        return r
      }
      return () => { proto[name] = orig }
    }
    const undo = [wrap(IDBIndex.prototype, 'getAll', 'index'), wrap(IDBIndex.prototype, 'openCursor', 'index'), wrap(IDBObjectStore.prototype, 'getAll', 'store'),
      wrap(IDBObjectStore.prototype, 'openCursor', 'store'), wrap(IDBObjectStore.prototype, 'get', 'store')]
    const small = await c.messages({ mailboxId: 'small' })
    const smallCalls = calls.splice(0)
    const top = await c.messages({ mailboxId: 'big', limit: 3 })
    const topCalls = calls.splice(0)
    const every = await c.messages({ limit: 2 })
    const everyCalls = calls.splice(0)
    undo.forEach((u) => u())
    return { small: small.map((m) => m.id), smallCalls, top: top.map((m) => m.id), topCalls, every: every.map((m) => m.id), everyCalls }
  })
  ok(seed.small.join() === 'small-4,small-3,small-2,small-1,small-0', 'a 5-message mailbox beside a 400-message one lists its own five, newest first')
  ok(seed.smallCalls.length === 1 && seed.smallCalls[0].what === 'index.getAll' && seed.smallCalls[0].on === 'box' && seed.smallCalls[0].n === 5,
    `and that was one read of the mailbox index that touched 5 records, with no read of the store (${JSON.stringify(seed.smallCalls)})`)
  ok(seed.top.join() === 'big-399,big-398,big-397' && seed.topCalls.length === 1 && seed.topCalls[0].what === 'index.openCursor' && seed.topCalls[0].on === 'box' && seed.topCalls[0].n === 3,
    `the newest 3 of 400 is a walk of the index that stops after 3 records (${JSON.stringify(seed.topCalls)})`)
  ok(seed.every.join() === 'big-399,big-398' && seed.everyCalls.length === 1 && seed.everyCalls[0].on === 'time' && seed.everyCalls[0].n === 2, 'the newest across all mailboxes walks the time index and stops too')

  await reload(p)
  const back = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const c = await C.openCache({ docId: 'doc-d', accountId: 'acc-1', sealed: false })
    const out = {
      persistent: c.persistent,
      boxes: (await c.mailboxes()).map((b) => b.id),
      states: [await c.state('mailbox'), await c.state('email')],
      small: (await c.messages({ mailboxId: 'small' })).map((m) => m.id),
      top: (await c.messages({ mailboxId: 'big', limit: 2 })).map((m) => m.id),
      source: await c.source('small-0'),
      counts: await c.counts(),
      outbox: (await c.outbox()).map((e) => [e.seq, e.op.ids[0], e.tries, e.error ?? '']),
    }
    out.next = (await c.enqueue({ kind: 'destroy', ids: ['x6'] })).seq
    await c.done(out.next); await c.done(5)
    out.afterDone = (await c.enqueue({ kind: 'destroy', ids: ['x7'] })).seq
    return out
  })
  ok(back.persistent && back.boxes.join() === 'small,big' && back.states.join() === 'mb-9,em-9', 'after a reload: the mailboxes and both sync states')
  ok(back.small.join() === 'small-4,small-3,small-2,small-1,small-0' && back.top.join() === 'big-399,big-398', 'after a reload: the listings')
  ok(back.source === 'Subject: kept\r\n\r\nacross a reload' && back.counts.messages === 405 && back.counts.bytes === 32 && back.counts.outbox === 4, `after a reload: the source, and the counts (${JSON.stringify(back.counts)})`)
  ok(JSON.stringify(back.outbox) === JSON.stringify([[1, 'x1', 0, ''], [3, 'x3', 1, 'offline'], [4, 'x4', 0, ''], [5, 'x5', 0, '']]), 'after a reload: the outbox in its order, with tries and errors')
  ok(back.next === 6 && back.afterDone === 7, 'and numbering goes on from where it was, never reusing a number that was done')

  const garbage = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const T = window.__t
    const d = 'doc-g', a = 'acc-1'
    const c = await C.openCache({ docId: d, accountId: a, sealed: false, sourceBudget: 1000 })
    const sum = { from: 'a@example.com', fromName: 'A', to: [], subject: 's', date: 1, snippet: '', msgid: '', refs: [], att: 0, cal: false }
    const good = { id: 'good', blobId: 'b', threadId: 't', mailboxIds: ['in'], flags: { seen: true }, size: 1, receivedAt: 50, sum }
    await c.putMessages([good])
    await c.putMailboxes([{ id: 'in', name: 'Inbox', role: 'inbox', parentId: null, total: 1, unread: 0, sort: 0 }], 'ok')
    await c.enqueue({ kind: 'destroy', ids: ['a'] })
    await c.putSource('good', 'Subject: good\r\n\r\n')
    const W = (store, v) => T.write('bento-mail-cache', store, v)
    const bx = (r) => [[d, a, 'in', r]]
    // messages: each sits in the account's key range AND in the inbox's index run
    await W('messages', { d, a, id: 'g1', r: 60, bx: bx(60), m: 'a string' })
    await W('messages', { d, a, id: 'g2', r: 61, bx: bx(61), m: { ...good, id: 'g2', sum: { ...sum, to: 'not a list' } } })
    await W('messages', { d, a, id: 'g3', r: 62, bx: bx(62), m: { ...good, id: 'g3', flags: { seen: 'yes' } } })
    await W('messages', { d, a, id: 'g4', r: 63, bx: bx(63), m: { ...good, id: 'someone-else' } })
    await W('messages', { d, a, id: 'g5', r: 64, bx: bx(64), m: { ...good, id: 'g5', mailboxIds: [7] } })
    await W('messages', { d, a, id: 'g6', r: 65, bx: bx(65), m: { ...good, id: 'g6', receivedAt: 'yesterday' } })
    await W('messages', { d, a, id: 'g7', r: 66, bx: bx(66) })
    // a well-formed one with an extra key: kept, without the extra
    await W('messages', { d, a, id: 'extra', r: 40, bx: bx(40), m: { ...good, id: 'extra', receivedAt: 40, token: 'test-token-7', flags: { seen: true, admin: true } } })
    await W('mailboxes', { d, a, id: 'b1', v: null })
    await W('mailboxes', { d, a, id: 'b2', v: { id: 'b2', name: 5, role: '', parentId: null, total: 0, unread: 0, sort: 0 } })
    await W('mailboxes', { d, a, id: 'b3', v: { id: 'b3', name: 'x', role: 'root', parentId: null, total: 0, unread: 0, sort: 0 } })
    await W('mailboxes', { d, a, id: 'b4', v: { id: 'b4', name: 'x', role: '', parentId: null, total: -1, unread: 0, sort: 0 } })
    await W('outbox', { d, a, seq: 50, e: 'nope' })
    await W('outbox', { d, a, seq: 51, e: { seq: 51, op: { kind: 'rm -rf', ids: [] }, added: 1, tries: 0 } })
    await W('outbox', { d, a, seq: 52, e: { seq: 99, op: { kind: 'destroy', ids: ['a'] }, added: 1, tries: 0 } })
    await W('outbox', { d, a, seq: 53, e: { seq: 53, op: { kind: 'move', ids: ['a'], to: 9 }, added: 1, tries: 0 } })
    await W('sources', { d, a, id: 'gs', b: 'a string, not bytes' })
    await W('sourceMeta', { d, a, id: 'gs', n: 'big', t: 'never' })
    await W('meta', { d, a, k: 'state:email', v: { not: 'a string' } })
    await W('meta', { d, a, k: 'srcBytes', v: 'lots' })
    const out = {}
    try {
      out.inbox = (await c.messages({ mailboxId: 'in' })).map((m) => m.id)
      out.limited = (await c.messages({ mailboxId: 'in', limit: 20 })).map((m) => m.id)
      out.all = (await c.messages({})).map((m) => m.id)
      out.extra = await c.message('extra')
      out.one = [await c.message('g1'), await c.message('g4'), await c.message('g7')]
      out.boxes = (await c.mailboxes()).map((b) => b.id)
      out.outbox = (await c.outbox()).map((e) => e.seq)
      out.state = [await c.state('email'), await c.state('mailbox')]
      out.source = [await c.source('gs'), await c.source('good')]
      // writes still work over a garbage running total, and the total heals
      await c.putSource('s2', 'x'.repeat(100))
      out.counts = await c.counts()
      out.nextSeq = (await c.enqueue({ kind: 'destroy', ids: ['b'] })).seq
      await c.applyLocal({ kind: 'flags', ids: ['g1', 'g2', 'good'], flags: { star: true } })
      out.flagged = (await c.message('good')).flags
      await c.removeMailboxes(['in'])
      out.afterRemove = (await c.messages({})).length
      out.threw = null
    } catch (e) { out.threw = String(e) }
    await c.clear()
    out.left = (await T.dump('bento-mail-cache')).filter((r) => r.key[0] === d).length
    return out
  })
  ok(garbage.threw === null, `no read or write threw over garbage (${garbage.threw})`)
  ok(garbage.inbox?.join() === 'good,extra' && garbage.limited?.join() === 'good,extra' && garbage.all?.join() === 'good,extra', `seven malformed message records in the mailbox's own index run are dropped from every listing (${garbage.inbox})`)
  ok(JSON.stringify(garbage.extra?.flags) === '{"seen":true}' && !JSON.stringify(garbage.extra).includes('test-token-7'), 'a record with extra keys comes back with only the fields a message has')
  ok(JSON.stringify(garbage.one) === '[null,null,null]', 'a malformed record, or one whose message names another id, is null by id')
  ok(garbage.boxes?.join() === 'in' && garbage.outbox?.join() === '1', 'malformed mailboxes and outbox entries are dropped; the real ones remain')
  ok(JSON.stringify(garbage.state) === '["","ok"]' && JSON.stringify(garbage.source) === '[null,"Subject: good\\r\\n\\r\\n"]', 'a state that is not text reads as none; a source that is not bytes reads as none')
  ok(garbage.counts?.bytes === 117 && garbage.nextSeq === 54, `a garbage running total is recounted (${garbage.counts?.bytes} bytes), and the next outbox number is above every key in the store (${garbage.nextSeq})`)
  ok(JSON.stringify(garbage.flagged) === '{"seen":true,"star":true}' && garbage.afterRemove === 0, 'optimistic effects and mailbox removal work over garbage')
  ok(garbage.left === 0, 'clear removes the garbage too: no record of the document left')

  const sealing = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const T = window.__t
    const mine = async (d) => (await T.dump('bento-mail-cache')).filter((r) => r.key[0] === d).length
    const sum = { from: '', fromName: '', to: [], subject: 'secret plans', date: 1, snippet: '', msgid: '', refs: [], att: 0, cal: false }
    const m = (id) => ({ id, blobId: '', threadId: '', mailboxIds: ['in'], flags: {}, size: 1, receivedAt: 1, sum })
    const fill = async (c, id) => {
      await c.putMessages([m(id)])
      await c.putMailboxes([{ id: 'in', name: 'Inbox', role: 'inbox', parentId: null, total: 1, unread: 0, sort: 0 }], 's')
      await c.putSource(id, 'Subject: secret plans\r\n\r\n')
      await c.setState('email', 'e')
      await c.enqueue({ kind: 'send', raw: 'Subject: secret plans\r\n\r\n', identityId: 'i' })
    }
    const out = {}
    // 1. sealed from the start
    const s = await C.openCache({ docId: 'doc-s1', accountId: 'acc-1', sealed: true })
    await fill(s, 'm1')
    out.sealed = { persistent: s.persistent, records: await mine('doc-s1'), works: (await s.messages({ mailboxId: 'in' })).length, again: (await (await C.openCache({ docId: 'doc-s1', accountId: 'acc-1', sealed: true })).counts()).messages }
    // 2. an unsealed session leaves a cache; the document is then opened sealed
    const u = await C.openCache({ docId: 'doc-s2', accountId: 'acc-1', sealed: false })
    await fill(u, 'm1')
    const keep = await C.openCache({ docId: 'doc-s2', accountId: 'acc-2', sealed: false })
    await fill(keep, 'k1')
    out.unsealedRecords = await mine('doc-s2')
    const later = await C.openCache({ docId: 'doc-s2', accountId: 'acc-1', sealed: true })
    out.purged = { records: (await T.dump('bento-mail-cache')).filter((r) => r.key[0] === 'doc-s2' && r.key[1] === 'acc-1').length, otherAccount: (await keep.counts()).messages, sees: (await later.messages({})).length }
    // 3. sealed part-way through a session
    let locked = false
    const flip = await C.openCache({ docId: 'doc-s3', accountId: 'acc-1', sealed: () => locked })
    await fill(flip, 'm1')
    out.flipBefore = { persistent: flip.persistent, records: await mine('doc-s3') }
    locked = true
    await fill(flip, 'm2')
    await new Promise((r) => setTimeout(r, 150))     // the purge is not awaited by the call that noticed
    out.flipAfter = { persistent: flip.persistent, records: await mine('doc-s3'), sees: (await flip.messages({})).map((x) => x.id) }
    out.anywhere = (await T.dump('bento-mail-cache')).filter((r) => ['doc-s1', 'doc-s3'].includes(r.key[0])).length
    await C.dropDocument('doc-s2')
    return out
  })
  ok(sealing.sealed.persistent === false && sealing.sealed.works === 1 && sealing.sealed.again === 1, 'a sealed document: the cache works, in memory, and a second open in the page finds the same one')
  ok(sealing.sealed.records === 0, 'a sealed document: messages, mailboxes, a source, a state and an outbox entry were put, and IndexedDB holds no record of the document')
  ok(sealing.unsealedRecords > 0 && sealing.purged.records === 0 && sealing.purged.sees === 0, `a document cached while unsealed (${sealing.unsealedRecords} records) and then opened sealed: that account's plaintext records are deleted`)
  ok(sealing.purged.otherAccount === 1, 'and only that account\'s: another account of the document, not opened sealed, still has its cache')
  ok(sealing.flipBefore.persistent === true && sealing.flipBefore.records > 0, 'a document sealed mid-session: before, it caches to IndexedDB')
  ok(sealing.flipAfter.persistent === false && sealing.flipAfter.records === 0 && sealing.flipAfter.sees.join() === 'm2', 'after, writes stay in memory and the earlier plaintext records are deleted')
  ok(sealing.anywhere === 0, 'no record of either sealed document anywhere in the database')

  const dropped = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const T = window.__t
    const sum = { from: '', fromName: '', to: [], subject: '', date: 1, snippet: '', msgid: '', refs: [], att: 0, cal: false }
    const fill = async (d, a, sealed = false) => {
      const c = await C.openCache({ docId: d, accountId: a, sealed })
      await c.putMessages([{ id: 'm', blobId: '', threadId: '', mailboxIds: ['in'], flags: {}, size: 1, receivedAt: 1, sum }])
      await c.putMailboxes([{ id: 'in', name: 'Inbox', role: 'inbox', parentId: null, total: 1, unread: 0, sort: 0 }], 's')
      await c.putSource('m', 'x'); await c.setState('email', 'e'); await c.enqueue({ kind: 'destroy', ids: ['m'] })
      return c
    }
    const x1 = await fill('doc-x', 'acc-1'), x2 = await fill('doc-x', 'acc-2'), y = await fill('doc-y', 'acc-1')
    const xm = await fill('doc-x', 'acc-mem', true)
    // a neighbour whose id sorts right after: a range that ran one key too far would take it
    const near = await fill('doc-x\u0000', 'acc-1')
    const count = async (d) => (await T.dump('bento-mail-cache')).filter((r) => r.key[0] === d).length
    const before = [await count('doc-x'), await count('doc-y')]
    await C.dropDocument('doc-x')
    return {
      before, after: [await count('doc-x'), await count('doc-y'), await count('doc-x\u0000')],
      x: [await x1.counts(), await x2.counts(), await xm.counts()], y: await y.counts(), near: await near.counts(),
      stores: [...new Set((await T.dump('bento-mail-cache')).filter((r) => r.key[0] === 'doc-y').map((r) => r.store))].sort().join(),
    }
  })
  ok(dropped.before[0] === 18 && dropped.after[0] === 0, `dropDocument: both accounts of the document, ${dropped.before[0]} records in six stores, leave none`)
  ok(JSON.stringify(dropped.x) === JSON.stringify(Array(3).fill({ messages: 0, bytes: 0, outbox: 0 })), 'its caches, the in-memory one included, read as empty afterwards')
  ok(dropped.after[1] === 9 && dropped.y.messages === 1 && dropped.after[2] === 9 && dropped.near.messages === 1 && dropped.stores === 'mailboxes,messages,meta,outbox,sourceMeta,sources',
    'another document, and one whose id sorts immediately after, are untouched')

  const deleted = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const T = window.__t
    const c = await C.openCache({ docId: 'doc-y', accountId: 'acc-1', sealed: false })
    const had = (await c.counts()).messages
    // Another context deletes the whole database while this handle is open.
    const outcome = await new Promise((res) => {
      const r = indexedDB.deleteDatabase('bento-mail-cache')
      r.onsuccess = () => res('deleted'); r.onerror = () => res('error'); r.onblocked = () => res('blocked')
    })
    const gone = !(await T.names()).includes('bento-mail-cache')
    const out = { had, outcome, gone }
    try {
      out.reads = [(await c.messages({})).length, (await c.mailboxes()).length, (await c.outbox()).length, await c.state('email'), await c.source('m')]
      await c.putMessages([{ id: 'n', blobId: '', threadId: '', mailboxIds: ['in'], flags: {}, size: 1, receivedAt: 1, sum: { from: '', fromName: '', to: [], subject: '', date: 1, snippet: '', msgid: '', refs: [], att: 0, cal: false } }])
      out.wrote = (await c.messages({ mailboxId: 'in' })).map((m) => m.id)
      out.persistent = c.persistent
      out.recreated = (await T.names()).includes('bento-mail-cache')
      out.threw = null
    } catch (e) { out.threw = String(e) }
    return out
  })
  ok(deleted.had === 1 && deleted.outcome === 'deleted' && deleted.gone, 'a delete of the whole database from elsewhere is not blocked by the open cache: the handle steps aside')
  ok(deleted.threw === null && JSON.stringify(deleted.reads) === '[0,0,0,"",null]', `the open cache then reads as empty, without throwing (${deleted.threw})`)
  ok(deleted.wrote?.join() === 'n' && deleted.recreated, 'and the next write recreates the database and is stored')

  const quota = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const T = window.__t
    // SIMULATED: a real full disk cannot be arranged here, so the store's put
    // is made to throw the browser's own QuotaExceededError for message
    // writes, `fails` times. What is under test is what the cache does next.
    let fails = 0
    const orig = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'messages' && fails > 0) { fails--; throw new DOMException('simulated', 'QuotaExceededError') }
      return orig.apply(this, args)
    }
    const sum = { from: '', fromName: '', to: [], subject: '', date: 1, snippet: '', msgid: '', refs: [], att: 0, cal: false }
    const m = (id) => ({ id, blobId: '', threadId: '', mailboxIds: ['in'], flags: {}, size: 1, receivedAt: 1, sum })
    const c = await C.openCache({ docId: 'doc-q', accountId: 'acc-1', sealed: false })
    const refill = async () => { for (const id of ['s1', 's2', 's3', 's4']) await c.putSource(id, 'x'.repeat(100)); await c.source('s1') }
    const state = async () => ({ bytes: (await c.counts()).bytes, have: (await Promise.all(['s1', 's2', 's3', 's4'].map((id) => c.source(id)))).map((s) => !!s) })
    const out = {}
    try {
      await refill()
      fails = 1
      await c.putMessages([m('q1')])
      out.once = { ...(await state()), stored: !!(await c.message('q1')) }
      await refill()
      fails = 2
      await c.putMessages([m('q2')])
      out.twice = { ...(await state()), stored: !!(await c.message('q2')) }
      await refill()
      fails = 1e9
      out.always = await T.rejects(c.putMessages([m('q3')]))
      fails = 0
      out.after = { ...(await state()), stored: !!(await c.message('q3')), still: !!(await c.message('q1')) }
    } finally {
      IDBObjectStore.prototype.put = orig
    }
    await c.clear()
    return out
  })
  ok(JSON.stringify(quota.once) === JSON.stringify({ bytes: 200, have: [true, false, false, true], stored: true }), `a write that meets a full device (simulated) evicts the least recently read half of the sources and then succeeds (${JSON.stringify(quota.once)})`)
  ok(JSON.stringify(quota.twice) === JSON.stringify({ bytes: 0, have: [false, false, false, false], stored: true }), 'still full: every source goes, and the write succeeds')
  ok(quota.always?.name === 'CacheError' && quota.always?.kind === 'quota' && quota.always?.message === 'bento/mail: this device is out of space for the mail cache', `still full with nothing left to evict: a typed error with a fixed sentence (${JSON.stringify(quota.always)})`)
  ok(quota.after.stored === false && quota.after.still === true && quota.after.bytes === 0, 'and the failed write stored nothing, while earlier messages are intact')

  // ═════════════════════════════════════════════════════ E. ten thousand
  H('E. 10,000 messages')
  const big = await p.evaluate(async () => {
    const { cache: C } = window.__device
    const c = await C.openCache({ docId: 'doc-big', accountId: 'acc-1', sealed: false })
    const list = []
    for (let i = 0; i < 10000; i++) {
      list.push({
        id: `M${String(i).padStart(6, '0')}`, blobId: `G${i}`, threadId: `T${i >> 2}`, mailboxIds: i % 2 ? ['inbox'] : ['archive'], flags: { seen: i % 3 === 0 }, size: 4000 + i, receivedAt: 1_800_000_000_000 + i * 60_000,
        sum: { from: `person${i % 200}@example.com`, fromName: `Person ${i % 200}`, to: ['me@example.com'], subject: `Re: the quarterly plan, part ${i}`, date: 1_800_000_000_000 + i * 60_000, snippet: 'Thanks for sending this over. I have read through the plan and have a few thoughts on the timeline before we meet.', msgid: `<m${i}@example.com>`, refs: [`<m${i - 1}@example.com>`], att: i % 7 === 0 ? 1 : 0, cal: false },
      })
    }
    const best = async (fn, n) => { let b = Infinity, v; for (let i = 0; i < n; i++) { const t = performance.now(); v = await fn(); b = Math.min(b, performance.now() - t) } return [b, v] }
    const t0 = performance.now()
    await c.putMessages(list)
    const put = performance.now() - t0
    const [listMs, inbox] = await best(() => c.messages({ mailboxId: 'inbox' }), 3)
    const [pageMs, page] = await best(() => c.messages({ mailboxId: 'inbox', limit: 50 }), 3)
    const [allMs, all] = await best(() => c.messages({}), 3)
    const t1 = performance.now()
    await c.putMessages(list)
    const reput = performance.now() - t1
    const counts = await c.counts()
    const sorted = inbox.every((m, i) => i === 0 || inbox[i - 1].receivedAt > m.receivedAt)
    const m = new window.__device.cache.CacheError('failed')
    const memory = await C.openCache({ docId: 'doc-big-mem', accountId: 'acc-1', sealed: true })
    const t2 = performance.now()
    await memory.putMessages(list)
    const memPut = performance.now() - t2
    const [memList, memInbox] = await best(() => memory.messages({ mailboxId: 'inbox' }), 3)
    await c.clear()
    return { put, reput, listMs, pageMs, allMs, n: inbox.length, first: inbox[0].id, last: inbox.at(-1).id, page: page.length, pageFirst: page[0].id, all: all.length, counts, sorted, typed: m instanceof Error, memPut, memList, memN: memInbox.length, memFirst: memInbox[0].id }
  })
  ok(big.counts.messages === 10000 && big.n === 5000 && big.sorted && big.first === 'M009999' && big.last === 'M000001', '10,000 put; a mailbox of 5,000 lists all of them, newest first')
  ok(big.page === 50 && big.pageFirst === 'M009999' && big.all === 10000, 'its newest 50, and all 10,000 across mailboxes')
  ok(big.put < PUT_BOUND_MS, `putMessages(10,000) in ${big.put.toFixed(0)} ms (bound ${PUT_BOUND_MS} ms; putting the same 10,000 again ${big.reput.toFixed(0)} ms)`)
  ok(big.listMs < LIST_BOUND_MS, `a 5,000-message mailbox listed in ${big.listMs.toFixed(0)} ms (bound ${LIST_BOUND_MS} ms; all 10,000 in ${big.allMs.toFixed(0)} ms)`)
  ok(big.pageMs < PAGE_BOUND_MS, `its newest 50 in ${big.pageMs.toFixed(1)} ms (bound ${PAGE_BOUND_MS} ms)`)
  ok(big.memN === 5000 && big.memFirst === 'M009999' && big.memPut < PUT_BOUND_MS && big.memList < LIST_BOUND_MS, `in memory (a sealed document): put ${big.memPut.toFixed(0)} ms, list ${big.memList.toFixed(0)} ms, within the same bounds`)

  // ═══════════════════════════════════ F. closed and opened again
  H('F. the browser is closed and opened again')
  await p.evaluate(async (g) => {
    const { grants: G, cache: C } = window.__device
    await new G.Grants('doc-r', G.chooseBackend()).put('acc-1', g)
    const c = await C.openCache({ docId: 'doc-r', accountId: 'acc-1', sealed: false })
    const sum = { from: '', fromName: '', to: [], subject: 'kept', date: 1, snippet: '', msgid: '', refs: [], att: 0, cal: false }
    await c.putMessages([1, 2, 3].map((i) => ({ id: `r${i}`, blobId: '', threadId: '', mailboxIds: ['in'], flags: {}, size: 1, receivedAt: i, sum })))
    await c.putSource('r1', 'Subject: kept\r\n\r\n')
    await c.enqueue({ kind: 'flags', ids: ['r1'], flags: { seen: true } })
    await c.enqueue({ kind: 'send', raw: 'Subject: out\r\n\r\n', identityId: 'i' })
    await c.enqueue({ kind: 'destroy', ids: ['r2'] })
    await c.done(1)
  }, grantOf(TOKEN))
  await p.close()
  await context.close()
  context = await launch()
  p = await open(HTTP_URL)
  const again = await p.evaluate(async () => {
    const { grants: G, cache: C } = window.__device
    const T = window.__t
    const grants = new G.Grants('doc-r', G.chooseBackend())
    const c = await C.openCache({ docId: 'doc-r', accountId: 'acc-1', sealed: false })
    const key = (await T.dump('bento-mail-grants')).find((r) => r.store === 'key').value
    return {
      grant: await grants.get('acc-1'), extractable: key.extractable, exported: await T.rejects(crypto.subtle.exportKey('raw', key)),
      list: (await c.messages({ mailboxId: 'in' })).map((m) => m.id), source: await c.source('r1'),
      outbox: (await c.outbox()).map((e) => [e.seq, e.op.kind]), next: (await c.enqueue({ kind: 'destroy', ids: ['r3'] })).seq,
    }
  })
  ok(JSON.stringify(again.grant) === JSON.stringify(grantOf(TOKEN)), 'the grant written before the browser closed decrypts in the new process')
  ok(again.extractable === false && again.exported !== null, 'the key read back from disk is still not extractable')
  ok(again.list.join() === 'r3,r2,r1' && again.source === 'Subject: kept\r\n\r\n', 'the cached messages and a source are there')
  ok(JSON.stringify(again.outbox) === '[[2,"send"],[3,"destroy"]]' && again.next === 4, 'the outbox is in its order, and numbering goes on')

  // ══════════════════════════════════════════════════════════ the whole run
  H('the whole run')
  leakRow(await leaks(p, TOKEN), 'http, at the end')
  const everywhere = await p.evaluate(async (token) => window.__t.anywhere(token), TOKEN)
  ok(everywhere === null, 'no database of the origin holds the token in the clear')
  const logged = consoleText.join('\n')
  ok(![TOKEN, TOKEN2, 'test-token-4'].some((t) => logged.includes(t)), `the console never showed a token (${consoleText.length} lines logged)`)
  ok(![TOKEN, TOKEN2].some((t) => errors.join('\n').includes(t)), `no page error, so none quoting a token (${errors.length}: ${errors.join(' | ')})`)
  ok(errors.length === 0, 'no page error at all')
  const removed = await p.evaluate(async () => {
    const { grants: G, cache: C } = window.__device
    const T = window.__t
    // "Remove account": the grant, then the cache and its outbox.
    await new G.Grants('doc-r', G.chooseBackend()).forget('acc-1')
    await (await C.openCache({ docId: 'doc-r', accountId: 'acc-1', sealed: false })).clear()
    return {
      grants: (await T.dump('bento-mail-grants')).filter((r) => r.store === 'grants').length,
      cache: (await T.dump('bento-mail-cache')).filter((r) => r.key[0] === 'doc-r').length,
    }
  })
  ok(removed.grants === 0 && removed.cache === 0, 'removing the account (forget, then clear) leaves no grant record and no cache or outbox record')
  ok(stray.length === 0, `no request to anywhere but the rig's own server (${stray.join(', ') || 'none'})`)
  await p.close()
} finally {
  await context.close().catch(() => {})
  await new Promise((r) => server.close(r))
  rmSync(PROFILE, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
