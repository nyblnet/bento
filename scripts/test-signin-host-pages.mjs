// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The sign-in host's OWN pages (server/signin/public: /setup, /reset, /account)
// in a real browser: a mailed setup link completed with a new passkey, sign-in
// on the host, a reset link completed, sign out everywhere, and a member's
// passkey stopping a waiting reset.
//
//   node scripts/test-signin-host-pages.mjs            # Playwright's headless shell, a CDP virtual authenticator
//   node scripts/test-signin-host-pages.mjs --chrome   # the installed Google Chrome, the same rows
//   node scripts/test-signin-host-pages.mjs --webkit   # WebKit: the rows that need no passkey
//
// https://signin.id.bento.page is the REAL worker and files; https://id.bento.page
// is the REAL directory worker and Roster object (server/directory/src) in this
// process, against an in-memory store, for every route it has (challenge,
// setup/start, setup, reset/start, reset, the roster read and reset/void), plus the contract stub
// scripts/lib/id-signin-directory-stub.mjs for signing out everywhere
// (/v1/web/signout*), which reads the real object's storage.
// Mailed links are taken from the directory's own mail. https://home.bento.page
// is an opener page. Every other request is refused and every WebSocket is
// closed; the rig fails if one was opened.
//
// The worker rows run on the real host with a probe worker script planted
// beside its files (so a refusal is the CSP's, not a 404), and their positive
// control with worker-src and Trusted Types dropped from the CSP it sends: the
// rows can see a worker start. Nothing edits server/signin.
import { fileURLToPath } from 'node:url'
import { siteHandler } from '../server/signin/local.mjs'
import { offboxGuard } from './lib/offbox-guard.mjs'
import { signinDirectory } from './lib/id-signin-directory-stub.mjs'
import { buildRos, parseRos } from '../kernel/src/roster.ts'
import { directoryLogEnv } from './lib/directory-log-env.mjs'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const CHROME = process.argv.includes('--chrome'), WEBKIT = process.argv.includes('--webkit')
const PASSKEYS = !WEBKIT
const ROOT = fileURLToPath(new URL('../server/signin/', import.meta.url))
const S = 'https://signin.id.bento.page', DIR = 'https://id.bento.page', HOME = 'https://home.bento.page', ATTACKER = 'https://attacker.example'

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const info = (m) => console.log(`  info  ${m}`)

// ---- the sign-in host, as served, and the planted inputs for the worker rows and controls -------
// The host is always the real worker and files (server/signin, unedited). A planted input
// edits what it SENDS, on the way out: a directive dropped from its CSP, a header dropped, or
// a probe worker script served beside its files. A directive a plant drops must be in the
// header, exactly once, or the rig fails: a plant that no longer applies proves nothing.
const PROBE_WORKER = "if (typeof postMessage === 'function') postMessage('up')\n"
const dropCsp = (...dirs) => (h) => {
  const csp = h['content-security-policy'] ?? ''
  const parts = csp.split(/;\s*/)
  for (const d of dirs) {
    const n = parts.filter((x) => x === d).length
    if (n !== 1) throw new Error(`plant: ${d} occurs ${n} times in the sign-in host's CSP, not once; update the plant`)
  }
  return { ...h, 'content-security-policy': parts.filter((x) => !dirs.includes(x)).join('; ') }
}
const dropHeader = (name) => (h) => {
  if (!(name in h)) throw new Error(`plant: the sign-in host sends no ${name}; update the plant`)
  const o = { ...h }; delete o[name]; return o
}
const PLANTS = {
  // a worker script served at /probe-worker.js with the host's own headers for its scripts, so
  // the worker rows test the CSP and not a 404. Every worker run is this, plus 'workers-allowed' for the control.
  'worker-file': null,
  // Trusted Types dropped: worker-src 'none' must still refuse workers alone; and the TT row's control
  'no-tt': [dropCsp("require-trusted-types-for 'script'")],
  // framing allowed: the framing row's control
  'framed': [dropCsp("frame-ancestors 'none'"), dropHeader('x-frame-options')],
  // the positive control: worker-src 'none' and Trusted Types both dropped, so a worker can start
  'workers-allowed': [dropCsp("worker-src 'none'", "require-trusted-types-for 'script'")],
}
const host = await siteHandler(ROOT)
function site(variant) {
  const names = variant ? variant.split('+') : []
  for (const m of names) if (!Object.hasOwn(PLANTS, m)) throw new Error(`no plant named ${m}`)
  const plant = { probe: names.includes('worker-file'), edits: names.flatMap((m) => PLANTS[m] ?? []) }
  return async (req) => {
    const u = new URL(req.url)
    const probe = plant.probe && u.pathname === '/probe-worker.js'
    const res = await host(probe ? new Request(new URL('/link.js', u), { method: req.method }) : req)
    let headers = Object.fromEntries(res.headers)
    for (const e of plant.edits) headers = e(headers)
    const body = probe ? new TextEncoder().encode(PROBE_WORKER) : new Uint8Array(await res.arrayBuffer())
    return new Response(req.method === 'HEAD' ? null : body, { status: res.status, headers })
  }
}

// ---- the directory: the real worker and object, and the stub beside them ---------------
// The directory's clock (Date.now, in this process) runs `skew` ahead, so a row
// can age an account past 14 days. Every row starts at 0 (reset()).
const DAY = 86_400_000
let skew = 0
const realNow = Date.now
Date.now = () => realNow() + skew
const dirMod = await import('../server/directory/src/worker.js')
function namespace(Klass, env) {
  const objs = new Map()
  return {
    objs,
    jurisdiction() { return this }, idFromName: (n) => n,
    get(id) {
      if (!objs.has(id)) {
        const store = new Map()
        const state = { id: { toString: () => id }, blockConcurrencyWhile: (f) => f(), storage: {
          async get(k) { return structuredClone(store.get(k)) },
          async put(k, v) { store.set(k, structuredClone(v)) },
          async delete(k) { for (const x of [].concat(k)) store.delete(x) },
          async list(o = {}) {
            const all = [...store].filter(([k]) => !o.prefix || k.startsWith(o.prefix)).sort(([a], [b]) => (a < b ? -1 : 1))
            return new Map(all.slice(0, o.limit ?? all.length).map(([k, v]) => [k, structuredClone(v)]))
          },
          async setAlarm() {}, async getAlarm() { return null },
        } }
        objs.set(id, { obj: new Klass(state, env), store })
      }
      const { obj } = objs.get(id)
      return { fetch: (u, init) => obj.fetch(u instanceof Request ? u : new Request(u, init)) }
    },
  }
}
const dirKp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const DIR_KEY_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', dirKp.privateKey))
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const storageName = async (address) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bento-dir/1/addr\n' + address)))

/** A fresh directory: { handler, mails, stub, store(address) }. */
function world() {
  const mails = []
  const env = { ...directoryLogEnv(dirMod.RosterLog), DIR_KID: 'dir-1', DIR_KEY_JWK, CHALLENGE_KEY: 'k'.repeat(48), MAILER: { send: (m) => { mails.push(m) } } }
  env.ROSTER = namespace(dirMod.Roster, env)
  env.LEDGER = namespace(dirMod.Ledger, env)
  env.OBINDEX = namespace(dirMod.ObIndex, env)
  const raw = (key) => env.ROSTER.objs.get(key)?.store
  const stub = signinDirectory({
    mail: (m) => mails.push(m),
    async accounts(key) {
      const st = raw(key)
      const head = st && st.get('head')
      if (!head) return null
      return {
        address: (await parseRos(head.ros)).value.address,
        members: head.members,
        credential(id) { const pub = st.get(`cid:${id}`); const rec = pub && st.get(`pk:${pub}`); return rec ? { pub, signCount: rec.signCount } : null },
        setCount(pub, n) { st.set(`pk:${pub}`, { ...st.get(`pk:${pub}`), signCount: n }) },
      }
    },
  })
  return {
    mails, stub, env,
    handler: (req) => dirMod.default.fetch(req, env),
    async store(address) { return raw(await storageName(address)) },
  }
}
const linkIn = (mails, kind, to) => {
  for (const m of [...mails].reverse()) {
    if (m.to !== to) continue
    const hit = String(m.body || m.text || '').match(new RegExp(`${S.replace(/\./g, '\\.')}/${kind}#[^\\s]+`))
    if (hit) return hit[0]
  }
  return null
}

// ---- the browser ---------------------------------------------------------------------
const type = WEBKIT ? pw.webkit : pw.chromium
const guard = await offboxGuard()
const browser = await guard.launch(type, { headless: true, ...(CHROME ? { channel: 'chrome' } : {}) })
console.log(`${WEBKIT ? 'WebKit' : CHROME ? 'Google Chrome' : 'Playwright headless shell'} ${browser.version()}${PASSKEYS ? ', CDP virtual authenticator' : ', no authenticator (passkey rows run in the Chromium engines)'}`)

let handler = null, W = null, twist = null
const sockets = [], stray = [], dirReqs = []
const ctx = await browser.newContext()
await ctx.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
await ctx.route('**/*', (route) => { stray.push(route.request().url()); return route.abort() })
await ctx.route(`${S}/**`, async (route) => {
  const res = await handler(new Request(route.request().url(), { method: route.request().method() }))
  return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
})
const OPENER = `<!doctype html><meta charset=utf-8><title>opener</title><script>
window.HM = { w: null, open(u) { this.w = window.open(u, 'acct' + Math.random(), 'popup,width=480,height=640'); return !!this.w }, send(m) { this.w.postMessage(m, '${S}') } }
</script>`
for (const o of [HOME, ATTACKER]) {
  await ctx.route(`${o}/**`, (route) => {
    const u = new URL(route.request().url())
    if (u.pathname === '/frame') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><iframe id=f src="${S}/account" width=400 height=400></iframe>` })
    return route.fulfill({ contentType: 'text/html', body: OPENER })
  })
}
await ctx.route(`${DIR}/**`, async (route) => {
  const r = route.request(), u = new URL(r.url())
  const origin = r.headers()['origin'] || ''
  dirReqs.push({ method: r.method(), path: u.pathname, origin, body: r.postData() })
  const cors = { 'access-control-allow-origin': S, vary: 'Origin', 'content-type': 'application/json' }
  if (u.pathname.startsWith('/v1/web/signin') || u.pathname.startsWith('/v1/web/signout')) {
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST' } })
    let body = null
    try { body = JSON.parse(r.postData() || 'null') } catch {}
    // signing in is the real directory's; signing out everywhere is still the stub's, whose log the rows read
    let status, out
    if (u.pathname.startsWith('/v1/web/signin')) {
      const res = await W.handler(new Request(r.url(), { method: r.method(), headers: { ...(origin ? { origin } : {}), 'content-type': 'text/plain' }, body: r.postData() || '' }))
      status = res.status; out = await res.json()
    } else [status, out] = (await W.stub.handle(u.pathname, { origin, body })) || [404, { error: 'not-found' }]
    if (twist === 'short-nonce' && u.pathname === '/v1/web/signin/challenge') out = { nonce: Buffer.alloc(32, 1).toString('base64url') }
    if (twist === 'other-address' && u.pathname === '/v1/web/signin' && status === 200) out = { address: 'mallory@example.com' }
    if (twist === 'not-yet' && u.pathname === '/v1/web/signout/challenge') { status = 501; out = { error: 'not-implemented' } }
    return route.fulfill({ status, headers: cors, body: JSON.stringify(out) })
  }
  const SIGNED = ['/v1/roster/setup', '/v1/roster/reset', '/v1/roster/request', '/v1/roster/delete', '/v1/roster/reset/void']
  if (['lost', 'garbled', 'error'].includes(twist) && SIGNED.includes(u.pathname)) { // the directory acts, and its answer does not arrive
    await W.handler(new Request(r.url(), { method: 'POST', headers: { origin, 'content-type': 'text/plain' }, body: r.postData() || '' }))
    if (twist === 'error') return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"error":"internal"}' })
    return twist === 'lost' ? route.abort() : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '<html>' })
  }
  if (twist?.startsWith('ros:') && u.pathname === '/v1/roster/setup') { // the directory acts, and its answer is not one to this setup
    const res = await W.handler(new Request(r.url(), { method: 'POST', headers: { origin, 'content-type': 'text/plain' }, body: r.postData() || '' }))
    const f = String((await res.json()).ros).split('.'), how = twist.slice(4)
    if (how === 'address') f[1] = Buffer.from('mallory@example.com').toString('base64url')
    if (how === 'nonce') f[5] = 'A'.repeat(54)
    if (how === 'seq') { f[2] = '1'; f[3] = 'A'.repeat(43) }
    if (how === 'two') f[4] += `,pk~${'B'.repeat(87)}`
    return route.fulfill({ status: res.status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(how === 'none' ? {} : { ros: f.join('.') }) })
  }
  if (twist === 'incident' && u.pathname === '/v1/roster/request') {
    return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ error: 'incident' }) })
  }
  if (twist === 'del-not-yet' && u.pathname === '/v1/roster/delete/challenge' && r.method() === 'POST') {
    return route.fulfill({ status: 501, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ error: 'not-implemented' }) })
  }
  const res = await W.handler(new Request(r.url(), { method: r.method(), headers: { ...(origin ? { origin } : {}), 'content-type': 'text/plain' }, body: ['GET', 'HEAD'].includes(r.method()) ? undefined : r.postData() || '' }))
  return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
})
// Counts WebAuthn calls and any Signal API call (CDP-injected, so the page's CSP does not apply).
await ctx.addInitScript(() => {
  window.__calls = { get: 0, create: 0, signal: 0 }
  const c = navigator.credentials
  if (c) {
    const g = c.get.bind(c), k = c.create.bind(c)
    c.get = (o) => { window.__calls.get++; return g(o) }
    c.create = (o) => { window.__calls.create++; return k(o) }
  }
  const P = window.PublicKeyCredential
  for (const m of ['signalAllAcceptedCredentials', 'signalUnknownCredential', 'signalCurrentUserDetails']) {
    if (P && typeof P[m] === 'function') { const f = P[m].bind(P); P[m] = (a) => { window.__calls.signal++; return f(a) } }
  }
})
const signals = []
const auths = new Map()
async function authenticator(p) {
  if (!PASSKEYS) return null
  if (auths.has(p)) return auths.get(p)
  const c = await ctx.newCDPSession(p)
  await c.send('WebAuthn.enable')
  const { authenticatorId } = await c.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  const a = {
    creds: async () => (await c.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
    add: (credential) => c.send('WebAuthn.addCredential', { authenticatorId, credential }),
    /** a second device beside this one: a security key. Only one of the two answers a prompt at a time (use). */
    async other() {
      const { authenticatorId: b } = await c.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'usb', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: false } })
      this.use = async (which) => {
        await c.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: which === 'this' })
        await c.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: b, enabled: which === 'other' })
      }
      this.otherCreds = async () => (await c.send('WebAuthn.getCredentials', { authenticatorId: b })).credentials
    },
  }
  auths.set(p, a)
  return a
}
// Each page starts with this host's storage empty (the context is shared across rows).
const fresh = async () => {
  const p = await ctx.newPage(); await authenticator(p)
  await p.goto(`${S}/signin.css`); await p.evaluate(() => localStorage.clear())
  return p
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 6000) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => undefined); if (v) return v; if (Date.now() - t > ms) return v; await sleep(40) } }
const state = (p) => p.evaluate(() => [document.body.dataset.state, document.body.dataset.reason || '']).catch(() => ['closed', ''])
const settled = (p, not = ['loading']) => until(async () => { const s = await state(p); return !not.includes(s[0]) && s })
const stored = (p) => p.evaluate(() => localStorage.getItem('bento-id-account'))
const plant = (p, v) => p.evaluate((x) => { if (x === null) localStorage.removeItem('bento-id-account'); else localStorage.setItem('bento-id-account', x) }, v)
const calls = async (p) => { const c = await p.evaluate(() => window.__calls).catch(() => null); if (c) signals.push(c.signal); return c }
const click = async (p, sel, not) => { await p.click(sel, { timeout: 4000 }); return settled(p, not) }
const reset = async (variant = null) => {
  handler = await site(variant); W = world(); twist = null; dirReqs.length = 0; skew = 0
  for (const x of ctx.pages()) await x.close().catch(() => {})
  auths.clear()
}
let addrN = 0
const addr = (tag) => `${tag}-${++addrN}@example.com`
/** A real mailed link: the directory's own setup or reset mail for `email`. */
async function mailedLink(kind, email) {
  const r = await W.handler(new Request(`${DIR}/v1/roster/${kind}/start`, { method: 'POST', body: JSON.stringify({ email }) }))
  if (r.status !== 202) throw new Error(`${kind}/start: ${r.status}`)
  return linkIn(W.mails, kind, email)
}
const token = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
/** Completes a setup through the page; answers { p, email }. */
async function setUp(p, email) {
  await p.goto(await mailedLink('setup', email)); await settled(p)
  await click(p, '#make', ['loading', 'ready', 'working'])
  return state(p)
}

try {
  // ---- L: what a link page does on open, and the fragment rules (every engine) ----------
  console.log('\nL   opening a mailed link')
  const openLink = async (variant, frag, path = '/setup', query = '') => {
    await reset(variant)
    const p = await fresh()
    const email = addr('open')
    await p.goto(`${S}${path}${query}#${frag ?? `v=1&e=${encodeURIComponent(email)}&t=${token()}`}`); await settled(p); await sleep(150)
    return { p, email, s: await state(p), href: await p.evaluate(() => location.href), reqs: dirReqs.length, st: await stored(p), text: await p.locator('body').innerText() }
  }
  let r = await openLink()
  ok(r.s[0] === 'ready', `a setup link opens ready (${r.s})`)
  ok(r.reqs === 0, `opening it sends nothing to the directory (${r.reqs} requests)`)
  ok(r.href === `${S}/setup`, `the token is out of the address bar and the history entry (${r.href})`)
  ok(r.text.includes(r.email) && r.st === null, 'the address is shown, and nothing is stored')
  await r.p.click('[data-for=ready] summary')
  const more = await r.p.locator('[data-for=ready] details').innerText()
  ok(/reset by email/.test(more) && !/Bento app|recovery|opened by keys/i.test(await r.p.locator('body').textContent()), 'behind "More about this": the reset, and nothing that does not exist yet')
  ok(r.text.includes(`You are making a passkey for ${r.email}. Only continue if that is your email address and you asked for this link just now.`), 'the address is the decision: continue only if it is yours (account fixation)')
  ok(!/recovery code:|write (this|it) down|\b[A-Z0-9]{4}(-[A-Z0-9]{4}){3,}\b/i.test(r.text), 'X7: the page shows no code')
  r = await openLink(null, undefined, '/reset')
  ok(r.s[0] === 'ready' && r.reqs === 0 && r.href === `${S}/reset` && r.text.includes('72 hours'), `a reset link: ready, nothing sent, token removed (${r.s}, ${r.reqs})`)

  console.log('\nL   a link that is not exactly v, e and t is refused, and nothing is sent or stored')
  const good = (e) => `v=1&e=${encodeURIComponent(e)}&t=${token()}`
  const BADLINKS = [
    ['an extra key', (e) => good(e) + '&account=mallory%40example.com'],
    ['no token', (e) => `v=1&e=${encodeURIComponent(e)}`],
    ['a repeated address', (e) => good(e) + `&e=mallory%40example.com`],
    ['version 2', (e) => good(e).replace('v=1', 'v=2')],
    ['a short token', (e) => `v=1&e=${encodeURIComponent(e)}&t=${token().slice(0, 40)}`],
    ['an address with spaces', () => `v=1&e=a%20b%40example.com&t=${token()}`],
    ['an address that is not ASCII', () => `v=1&e=${encodeURIComponent(String.fromCodePoint(0x430) + 'lice@example.com')}&t=${token()}`],
    ['empty', () => ''],
  ]
  const badRuns = async (variant) => {
    const out = []
    for (const [name, f] of BADLINKS) {
      const x = await openLink(variant, f(`bad${addrN}@example.com`))
      out.push({ name, s: x.s, reqs: x.reqs, st: x.st, href: x.href })
    }
    const q = await openLink(variant, undefined, '/setup', '?t=enrol')
    out.push({ name: 'a query string beside the fragment', s: q.s, reqs: q.reqs, st: q.st, href: q.href })
    return out
  }
  for (const x of await badRuns()) ok(x.s[0] === 'refused' && x.s[1] === 'bad-link' && x.reqs === 0 && x.st === null && x.href === `${S}/setup`, `${x.name}: refused, nothing sent or stored, the URL cleaned (${x.s}, ${x.href})`)

  console.log('\nL   an address full of markup is shown as text')
  const markupAddr = '<img/src=x/onerror=alert(1)>"@example.com'
  r = await openLink(null, `v=1&e=${encodeURIComponent(markupAddr)}&t=${token()}`)
  const asText = await r.p.evaluate(() => [...document.querySelectorAll('[data-address]')].map((e) => [e.textContent, e.children.length]))
  ok(r.s[0] === 'ready' && asText.length > 0 && asText.every(([t, n]) => t === markupAddr && n === 0), `shown exactly, as text (${JSON.stringify(asText[0])})`)

  console.log('\nL   Trusted Types and framing, on the account page')
  const tt = async (variant) => {
    await reset(variant); const p = await fresh(); await p.goto(`${S}/account`); await settled(p)
    return p.evaluate(() => { try { document.body.insertAdjacentHTML('beforeend', '<b id=tt>x</b>'); return 'assigned' } catch (e) { return e.name } })
  }
  const ttHonest = await tt()
  if (WEBKIT && ttHonest === 'assigned') info(`WebKit ${browser.version()} does not enforce Trusted Types here (the header is sent; the Chromium engines check it)`)
  else {
    ok(ttHonest === 'TypeError', `a string into an HTML sink is refused (${ttHonest})`)
    const ttOff = await tt('no-tt')
    ok(ttOff === 'assigned', `positive control: with Trusted Types dropped from the CSP, the sink takes the string, so the row above can see a refusal's absence (${ttOff})`)
  }
  const framed = async (variant) => {
    await reset(variant); const p = await fresh(); await p.goto(`${ATTACKER}/frame`); await sleep(700)
    const f = p.frames().find((x) => x !== p.mainFrame())
    return f ? await f.evaluate(() => document.body?.dataset?.state || 'no-state').catch(() => 'not rendered') : 'no frame'
  }
  let fr = await framed()
  ok(fr === 'not rendered' || fr === 'no-state', `attacker.example frames /account: not rendered (${fr})`)
  fr = await framed('framed')
  ok(['signed-out', 'signed-in', 'loading'].includes(fr), `positive control: with frame-ancestors and X-Frame-Options dropped, /account renders inside attacker.example, so the row above can see it (${fr})`)

  console.log('\nW   no worker starts on the host: worker-src \'none\', and Trusted Types (security ruling-996 n3)')
  // Each run serves a real worker script (worker-file), so a refusal is the CSP's, not a 404.
  // A dedicated worker posts 'up' once it runs; a service worker registration resolves. The
  // violations say which directive refused it. Chromium routes a service worker's first
  // script fetch, but its later update checks bypass Playwright's routing and go to the real
  // host, so where the CSP lets one register (the last run) Chromium does not register one;
  // WebKit is that run's service-worker control, and unregisters it at once so no later
  // section runs under it.
  const workers = async (variant, sw = true) => {
    await reset('worker-file' + (variant ? '+' + variant : '')); const p = await fresh(); await p.goto(`${S}/account`); await settled(p)
    return p.evaluate(async (sw) => {
      const seen = []
      addEventListener('securitypolicyviolation', (e) => seen.push(e.effectiveDirective))
      const dedicated = await new Promise((done) => {
        let w
        try { w = new Worker('/probe-worker.js') } catch (e) { return done('threw ' + e.name) }
        w.onmessage = (m) => done(m.data === 'up' ? 'started' : 'message ' + m.data)
        w.onerror = () => done('error event')
        setTimeout(() => done('nothing in 3 s'), 3000)
      })
      let service = 'no serviceWorker'
      if (!sw) service = 'not tried'
      else if (navigator.serviceWorker) {
        try { const reg = await navigator.serviceWorker.register('/probe-worker.js'); service = 'registered'; await reg.unregister() } catch (e) { service = 'threw ' + e.name + ': ' + String(e.message).slice(0, 90) }
      }
      await new Promise((r) => setTimeout(r, 200))
      const left = navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0
      return { dedicated, service, left, directives: [...new Set(seen)] }
    }, sw)
  }
  const wk = await workers()
  ok(wk.dedicated !== 'started' && wk.service !== 'registered', `the honest host: no dedicated worker starts and no service worker registers (${wk.dedicated}; ${wk.service}; violations ${wk.directives.join(',') || 'none'})`)
  const wkTt = await workers('no-tt')
  ok(wkTt.dedicated !== 'started' && wkTt.service !== 'registered' && wkTt.directives.includes('worker-src'),
    `Trusted Types off: worker-src 'none' alone still refuses both, as a worker-src violation (${wkTt.dedicated}; ${wkTt.service}; violations ${wkTt.directives.join(',') || 'none'})`)
  const wkBoth = await workers('workers-allowed', WEBKIT)
  ok(wkBoth.dedicated === 'started', `positive control: with worker-src and Trusted Types dropped, the dedicated worker starts, so the rows above can see one (${wkBoth.dedicated})`)
  if (WEBKIT) ok(wkBoth.service === 'registered' && wkBoth.left === 0, `positive control: with worker-src and Trusted Types dropped, the service worker registers, so the rows above can see one, and is unregistered (${wkBoth.service}; ${wkBoth.left} left)`)
  else info('the service worker control runs in WebKit (in Chromium a registered worker\'s update checks bypass routing)')

  console.log('\nA   the account page, no passkey needed')
  const acct = async (variant, plantAs, hash = '') => {
    await reset(variant); const p = await fresh()
    await p.goto(`${S}/account`); await settled(p); await plant(p, plantAs)
    await p.goto('about:blank'); await p.goto(`${S}/account${hash}`); await settled(p)
    return { p, s: await state(p), text: await p.locator('body').innerText(), shown: await p.locator('#account').textContent() }
  }
  let a = await acct(null, null)
  ok(a.s[0] === 'signed-out' && (await a.p.locator('#signout-ask').isVisible()) === false, `with no account here: sign-in, setup and reset; no sign-out (${a.s})`)
  const first = async () => a.p.evaluate(() => { const v = [...document.querySelectorAll('[data-for=signed-out] :is(h1, h2, summary, button)')].filter((e) => e.checkVisibility()); return v.map((e) => `${e.tagName === 'BUTTON' ? (e.classList.contains('primary') ? '[[' : '[') : ''}${e.textContent.trim()}`).join(' | ') })
  const closed = await first()
  await a.p.fill('#setup-email', addr('here')); await click(a.p, '#setup-start', ['signed-out', 'working', 'loading'])
  const mailed = await a.p.locator('[data-for=mailed]').innerText()
  await a.p.click('#mailed-back'); await a.p.click('#lost > summary')
  await a.p.fill('#reset-email', addr('here')); await click(a.p, '#reset-start', ['signed-out', 'working', 'loading'])
  ok(/already, no setup link is sent: go back and sign in/.test(mailed) && !/no setup link/.test(await a.p.locator('[data-for=mailed]').innerText()), 'a setup link asked for: what it means when none comes; not said of a reset')
  await a.p.goto(`${S}/account`); await settled(a.p); await a.p.click('#lost > summary')
  ok(closed === 'New to bento/id? | [[Email me a setup link | I have a bento/id | [Sign in with passkey | Lost every passkey?' && await first() === `${closed} | [Email me a reset link` && await a.p.locator('#reset-email').isVisible(), `new people first, the lost passkey a line that opens (${closed})`)
  a = await acct(null, 'alice@example.com', '#account=mallory%40example.com&t=signout')
  ok(a.s[0] === 'signed-in' && a.shown === 'alice@example.com', `the stored account is shown, and the URL changes nothing (${a.s}, ${a.shown})`)
  a = await acct(null, '<b>x</b>@example.com')
  ok(a.shown === '<b>x</b>@example.com' && (await a.p.locator('#account b').count()) === 0, 'a stored account with markup is shown as text')

  console.log('\nA   an opener asking the account page for a sign-out gets nothing')
  const asked = async (variant) => {
    await reset(variant)
    const home = await fresh(); await home.goto(`${S}/account`); await settled(home); await plant(home, 'alice@example.com')
    await home.goto(HOME + '/')
    const popP = ctx.waitForEvent('page')
    await home.evaluate((u) => HM.open(u), `${S}/account`)
    const pop = await popP; await authenticator(pop); await pop.waitForLoadState(); await settled(pop)
    const before = await state(pop)
    for (const m of [{ t: 'sign-out-everywhere' }, { t: 'signout', address: 'alice@example.com' }, 'sign-out-everywhere', { t: 'delete-account' }, { t: 'delete', address: 'alice@example.com' }]) await home.evaluate((x) => HM.send(x), m)
    await sleep(600)
    return { before, after: await state(pop), reqs: dirReqs.filter((d) => d.path.startsWith('/v1/web/signout') || d.path.startsWith('/v1/roster/delete') || d.path === '/v1/roster').length, c: await calls(pop) }
  }
  r = await asked()
  ok(r.before[0] === 'signed-in' && r.after[0] === 'signed-in' && r.reqs === 0 && r.c?.get === 0, `nothing happens: no request, no passkey prompt (${r.after}, ${r.reqs} requests)`)

  if (PASSKEYS) {
    // ---- 1. setup, through the real directory ----------------------------------------
    console.log('\n1   a mailed setup link completed with a new passkey, and nothing asked twice')
    await reset()
    let p = await fresh(); let auth = auths.get(p)
    const alice = addr('alice')
    await p.goto(await mailedLink('setup', alice)); await settled(p)
    let s = await click(p, '#make', ['loading', 'ready', 'working'])
    let st = await W.store(alice)
    let creds = await auth.creds()
    const head = st && st.get('head')
    ok(s[0] === 'done' && !!head && head.seq === 0 && head.members.length === 1 && creds.length === 1, `the directory set the account up with the new passkey (${s}, ${head?.members.length} member, ${creds.length} credential)`)
    ok(creds[0] && st.get(`cid:${Buffer.from(creds[0].credentialId, 'base64').toString('base64url')}`) === head.members[0].pub, 'its one member is the credential this browser just made')
    const uh = creds[0] ? Buffer.from(creds[0].userHandle, 'base64') : Buffer.alloc(0)
    ok(uh.length === 48 && hex(uh.subarray(0, 32)) === (await storageName(alice)), `the passkey's user handle is the account's storage name plus 16 random bytes (${uh.length} bytes)`)
    ok((await stored(p)) === alice && (await p.locator('#done-account').textContent()) === alice && !(await p.locator('#not-kept').isVisible()), `ready: the account the directory named is remembered (${await stored(p)})`)
    let c = await calls(p)
    const onward = p.locator('[data-for=done] a:visible')
    ok(await onward.count() === 1 && (await onward.getAttribute('href')) === 'https://home.bento.page/#id' && (await p.locator('[data-for=done] button').count()) === 0, `it leads on to bento/home, with one word and nothing of the account in the address (${await onward.getAttribute('href')})`)
    ok(c.create === 1 && c.get === 0, `one create and no second prompt (${JSON.stringify(c)})`)
    ok(W.mails.some((m) => m.to === alice && /set up/i.test(m.subject || '')), 'the directory mailed its setup notice')

    console.log('\n1   a link the directory refuses stores nothing')
    const refused = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('nolink')
      await mailedLink('setup', e) // a real link exists; the page carries a different token
      await p.goto(`${S}/setup#v=1&e=${encodeURIComponent(e)}&t=${token()}`); await settled(p)
      const s = await click(p, '#make', ['loading', 'ready', 'working'])
      return { s, st: await stored(p), head: !!(await W.store(e))?.get('head') }
    }
    r = await refused()
    ok(r.s[0] === 'failed' && r.s[1] === 'link-used' && r.st === null && !r.head, `a wrong token: not set up, nothing stored (${r.s}, ${r.st})`)

    console.log('\n1   what is remembered comes from the directory\'s answer to this setup, never from the link')
    const answered = async (how, { store = true, planted = null } = {}) => {
      await reset(); const p = await fresh(); const e = addr('carol')
      await p.goto(await mailedLink('setup', e)); await settled(p); await plant(p, planted)
      if (!store) await p.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('no', 'SecurityError') } })
      twist = how
      const s = await click(p, '#make', ['loading', 'ready', 'working']); twist = null
      const seen = { s, e, st: await stored(p), acted: !!(await W.store(e))?.get('head'), text: (await p.locator(`[data-for=${s[0]}]`).innerText()).replace(/\s+/g, ' '), kept: await p.locator('#not-kept').isVisible() }
      return seen
    }
    for (const [how, what] of [['ros:address', 'another account'], ['ros:nonce', 'another request'], ['ros:seq', 'a later head'], ['ros:two', 'two passkeys'], ['ros:none', 'no account']]) {
      r = await answered(how)
      ok(r.acted && r.s[0] === 'failed' && r.s[1] === 'no-answer' && r.st === null && /your account and sign in with the passkey you just made/.test(r.text), `an answer that names ${what}: nothing remembered, and the page says what to do (${r.s}, ${r.st})`)
    }
    r = await answered('error', { planted: 'before@example.com' })
    ok(r.acted && r.s[1] === 'no-answer' && r.st === 'before@example.com', `an answer that is lost: nothing new remembered (${r.s}, ${r.st})`)
    r = await answered(null, { planted: 'before@example.com' })
    ok(r.s[0] === 'done' && r.st === r.e, `control: an answer to this setup is remembered, in place of the account before (${r.s}, ${r.st})`)
    r = await answered(null, { store: false })
    ok(r.s[0] === 'done' && r.st === null && r.kept && /keeps nothing for this site/.test(r.text), `a browser that keeps nothing here: the account is ready, and the page says that signing in needs that (${r.s})`)
    {
      const p = await fresh(), e = addr('stop'); await p.goto(await mailedLink('setup', e)); await settled(p)
      await p.evaluate(() => { navigator.credentials.create = () => Promise.reject(new DOMException('closed', 'NotAllowedError')) })
      const s = await click(p, '#make', ['loading', 'ready', 'working'])
      ok(s[0] === 'failed' && (await stored(p)) === null && !(await W.store(e))?.get('head'), `the passkey prompt closed half way: no account, nothing remembered (${s})`)
    }

    // ---- 2. sign in on the host ---------------------------------------------------------
    console.log('\n2   sign in on this host with a discoverable passkey')
    await reset(); p = await fresh(); auth = auths.get(p)
    const dave = addr('dave')
    ok((await setUp(p, dave))[0] === 'done', 'set up (the account the rows below sign in to)')
    await plant(p, null)
    await p.goto(`${S}/account`); await settled(p)
    s = await click(p, '#signin', ['loading', 'signed-out', 'working'])
    ok(s[0] === 'signed-in' && (await stored(p)) === dave && (await p.locator('#account').textContent()) === dave, `signed in: the directory's answer is stored and shown (${s}, ${await stored(p)})`)
    // the popup shows the account this host now holds
    const home = await ctx.newPage(); await home.goto(HOME + '/') // not fresh(): this host's storage must stay
    const popP = ctx.waitForEvent('page'); await home.evaluate((u) => HM.open(u), `${S}/`)
    const pop = await popP; await pop.waitForLoadState(); await settled(pop)
    const k = async (alg, use) => Buffer.from(await crypto.subtle.exportKey('raw', (await crypto.subtle.generateKey(alg, true, use)).publicKey)).toString('base64url')
    await home.evaluate((m) => HM.send(m), { t: 'enrol', W: await k({ name: 'ECDSA', namedCurve: 'P-256' }, ['sign']), kx: await k({ name: 'ECDH', namedCurve: 'P-256' }, ['deriveBits']), label: 'Chrome on MacBook' })
    await settled(pop, ['loading', 'waiting'])
    ok((await pop.locator('#account').textContent()) === dave, `bento/home's sign-in window shows the account this host signed in to (${await pop.locator('#account').textContent()})`)
    await pop.close()

    console.log('\n2   a passkey on no account changes nothing')
    const stranger = async (p) => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
      const h = Buffer.concat([Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bento-dir/1/addr\nnobody@example.com'))), Buffer.alloc(16, 3)])
      await auths.get(p).add({ credentialId: Buffer.from('stranger-passkey-01').toString('base64'), isResidentCredential: true, rpId: 'id.bento.page', privateKey: Buffer.from(await crypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64'), userHandle: h.toString('base64'), signCount: 0 })
    }
    await reset(); p = await fresh(); await stranger(p)
    await p.goto(`${S}/account`); await settled(p); await plant(p, 'bob@example.com'); await plant(p, null)
    await p.goto(`${S}/account`); await settled(p)
    s = await click(p, '#signin', ['loading', 'signed-out', 'working'])
    ok(s[0] === 'failed' && s[1] === 'not-member' && (await stored(p)) === null, `refused not-member, nothing stored (${s}, ${await stored(p)})`)
    await plant(p, 'bob@example.com'); await p.goto(`${S}/account`); await settled(p)
    s = await click(p, '#switch', ['loading', 'signed-in', 'working'])
    ok(s[0] === 'failed' && (await stored(p)) === 'bob@example.com', `a failed "use another passkey" keeps the account already here (${s}, ${await stored(p)})`)

    console.log('\n2   a 32-byte challenge (a statement hash\'s size) is never signed raw')
    const shortNonce = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('erin')
      await setUp(p, e); await plant(p, null)
      await p.goto(`${S}/account`); await settled(p)
      twist = 'short-nonce'
      const before = (await calls(p)).get
      const s = await click(p, '#signin', ['loading', 'signed-out', 'working'])
      return { s, gets: (await calls(p)).get - before }
    }
    r = await shortNonce()
    ok(r.s[0] === 'failed' && r.gets === 0, `refused before any passkey prompt (${r.s}, ${r.gets} get)`)

    // ---- 3. reset, through the real directory ---------------------------------------
    console.log('\n3   a mailed reset link completed with a new passkey')
    const resetRun = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('frank')
      await setUp(p, e); await plant(p, null)
      const before = (await auths.get(p).creds()).length
      await p.goto(await mailedLink('reset', e)); await settled(p)
      const s = await click(p, '#make', ['loading', 'ready', 'working'])
      const st = await W.store(e)
      return { s, before, after: (await auths.get(p).creds()).length, pend: st.get('pend'), stored: await stored(p), ripens: await p.locator('#ripens').textContent(), e }
    }
    r = await resetRun()
    ok(r.s[0] === 'waiting' && r.pend?.kind === 'reset', `the reset waits at the directory (${r.s}, ${r.pend?.kind})`)
    ok(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/.test(r.ripens) && Math.abs(Date.parse(r.ripens.replace(' UTC', 'Z').replace(' ', 'T')) - r.pend.ripensAt) < 60_000, `the page says when it takes effect, the directory's time (${r.ripens})`)
    ok(r.stored === null, `a reset stores no account (${r.stored})`)
    ok(r.before === 1 && r.after === 2, `the new passkey does not overwrite the old one on this authenticator (${r.before} -> ${r.after})`)

    // ---- 4. sign out everywhere -------------------------------------------------------
    console.log('\n4   sign out everywhere, by a member\'s passkey on this host')
    await reset(); p = await fresh()
    const gina = addr('gina')
    await setUp(p, gina)
    await p.goto(`${S}/account`); await settled(p)
    s = await click(p, '#signout-ask', ['loading', 'signed-in'])
    ok(s[0] === 'confirm-signout' && (await p.locator('[data-for=confirm-signout] [data-account]').textContent()) === gina && W.stub.log.length === 0, `asked first, naming the account; nothing sent yet (${s})`)
    s = await click(p, '#signout', ['loading', 'confirm-signout', 'working'])
    const memberPub = (await W.store(gina)).get('head').members[0].pub
    ok(s[0] === 'signed-out-all' && W.stub.log.length === 1 && W.stub.log[0].address === gina && W.stub.log[0].by === memberPub && W.stub.revoked.has(gina),
      `the directory verified the member's assertion over wout. and revoked every browser key (${s}, ${JSON.stringify(W.stub.log.map((x) => [x.address, x.by.slice(0, 8)]))})`)
    ok(W.stub.log[0].os === S && W.mails.some((x) => x.to === gina && /signed out/i.test(x.subject)), 'the request came from the sign-in host, and the address is mailed')
    ok((await stored(p)) === gina, 'this host stays signed in (it holds no browser key)')

    console.log('\n4   W1: the confirm and done views say a browser\'s last signature can still be accepted for up to 24 hours')
    const W1 = 'From now on no browser can renew its sign-in. Anything a browser already signed can still be accepted for up to 24 hours.'
    const w1 = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('jo')
      await setUp(p, e)
      await p.goto(`${S}/account`); await settled(p)
      const c = await click(p, '#signout-ask', ['loading', 'signed-in'])
      const confirm = (await p.locator('[data-for=confirm-signout]').innerText()).replace(/\s+/g, ' ')
      const d = await click(p, '#signout', ['loading', 'confirm-signout', 'working'])
      const done = (await p.locator('[data-for=signed-out-all]').innerText()).replace(/\s+/g, ' ')
      return { c: c[0], d: d[0], confirm, done }
    }
    r = await w1()
    ok(r.c === 'confirm-signout' && r.confirm.includes(W1), `the confirm view says no browser can renew and a signature stays acceptable up to 24 hours (${r.c})`)
    ok(r.d === 'signed-out-all' && r.done.includes(W1) && r.done.includes('Every browser is signed out'), `the done view says it too (${r.d})`)

    console.log('\n4   while the directory cannot sign browsers out yet (501), the page says so before any passkey prompt')
    const notYet = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('ivy')
      await setUp(p, e)
      await p.goto(`${S}/account`); await settled(p)
      await click(p, '#signout-ask', ['loading', 'signed-in'])
      twist = 'not-yet'
      const before = (await calls(p)).get
      const s = await click(p, '#signout', ['loading', 'confirm-signout', 'working'])
      return { s, gets: (await calls(p)).get - before, text: await p.locator('#failed-text').textContent(), log: W.stub.log.length }
    }
    r = await notYet()
    ok(r.s[0] === 'failed' && r.s[1] === 'not-implemented' && r.gets === 0 && r.log === 0 && r.text === 'Signing every browser out is not available yet. Nothing changed.',
      `"not available yet", no passkey prompt, nothing revoked (${r.s}, ${r.gets} get, "${r.text}")`)

    console.log('\n4   a passkey that is not a member signs nobody out')
    await reset(); p = await fresh()
    const hal = addr('hal')
    await setUp(p, hal)
    const q = await fresh(); await stranger(q)
    await q.goto(`${S}/account`); await settled(q); await plant(q, hal); await q.goto(`${S}/account`); await settled(q)
    await click(q, '#signout-ask', ['loading', 'signed-in'])
    s = await click(q, '#signout', ['loading', 'confirm-signout', 'working'])
    ok(s[0] === 'failed' && s[1] === 'not-member' && W.stub.log.length === 0 && !W.stub.revoked.has(hal), `refused not-member, nothing revoked (${s})`)

    // ---- 5. a member's passkey stops a waiting reset (G5; security's C5 on #944) ----------
    console.log('\n5   a member stops a waiting reset, by a passkey on this host, through the real directory')
    const stopRun = async (variant, { old = true, noReset = false } = {}) => {
      await reset(variant); const p = await fresh(); const e = addr('kim')
      await setUp(p, e) // p's authenticator holds the member's passkey
      if (old) skew = 15 * DAY // the reset is asked for once the account is 15 days old
      let pend = null
      if (!noReset) {
        const q = await fresh() // another authenticator makes the reset's passkey (fresh() empties this host's storage)
        await q.goto(await mailedLink('reset', e)); await settled(q)
        await click(q, '#make', ['loading', 'ready', 'working'])
        await q.close()
        pend = (await W.store(e)).get('pend')
      }
      await plant(p, e)
      await p.goto(`${S}/account`); await settled(p)
      const voids = () => dirReqs.filter((d) => d.path === '/v1/roster/reset/void').length
      const before = (await calls(p)).get
      const a = await click(p, '#stop-ask', ['loading', 'signed-in'])
      const atAsk = { sent: voids(), gets: (await calls(p)).get - before }
      const confirm = a[0] === 'confirm-stop' ? (await p.locator('[data-for=confirm-stop]').innerText()).replace(/\s+/g, ' ') : ''
      const s = a[0] === 'confirm-stop' ? await click(p, '#stop', ['loading', 'confirm-stop', 'working']) : a
      const st = await W.store(e)
      const lg = [...st.entries()].filter(([k]) => k.startsWith('log:')).map(([, v]) => v).pop()
      return { a, s, confirm, atAsk, gets: (await calls(p)).get - before, sent: voids(), pend, after: st.get('pend'), member: st.get('head').members[0].pub,
        mails: W.mails.filter((m) => m.to === e), lg, text: await p.locator('#failed-text').textContent(), done: (await p.locator('[data-for=reset-stopped]').innerText()).replace(/\s+/g, ' ') }
    }
    const when = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    r = await stopRun()
    ok(r.pend?.kind === 'reset', `control: a reset of a 15-day-old account waits at the directory (${r.pend?.kind})`)
    ok(r.a[0] === 'confirm-stop' && r.atAsk.sent === 0 && r.atAsk.gets === 0 && r.confirm.includes(when(r.pend?.requestedAt ?? 0)) && r.confirm.includes(when(r.pend?.ripensAt ?? 0)) && r.confirm.includes('first 14 days'),
      `asked first: the reset's times from the directory, no passkey prompt and nothing sent yet (${r.a}, ${r.atAsk.sent} sent, ${r.atAsk.gets} get)`)
    ok(r.s[0] === 'reset-stopped' && r.gets === 1 && r.sent === 1 && r.after === undefined && r.done.includes('will not take effect'),
      `stopped: one passkey prompt, one request, and no change waits at the directory (${r.s}, ${r.gets} get, pend ${r.after?.kind})`)
    ok(r.lg?.k === 'reset-stop' && r.lg?.by === r.member && r.lg?.os === S && r.mails.some((m) => /reset .*was stopped/i.test(m.subject || '')),
      `the directory logged which member stopped it, from this host, and mailed the address (${r.lg?.k}, ${String(r.lg?.os)})`)

    console.log('\n5   a reset asked for in the account\'s first 14 days: the page says only its email\'s link can stop it')
    r = await stopRun(null, { old: false })
    ok(r.a[0] === 'confirm-stop' && r.s[0] === 'failed' && r.s[1] === 'new-account' && r.after?.kind === 'reset' &&
      r.text === 'This reset was asked for in the account’s first 14 days, so a passkey cannot stop it. The link in the email about the reset can. Nothing changed.',
      `refused new-account, the reset still waits (${r.s}, ${r.after?.kind}, "${r.text}")`)

    console.log('\n5   no reset waiting: nothing to stop, no passkey prompt')
    r = await stopRun(null, { noReset: true })
    ok(r.a[0] === 'failed' && r.a[1] === 'no-reset' && r.gets === 0 && r.sent === 0 && r.text === 'No reset is waiting on this account. Nothing changed.',
      `"No reset is waiting", no prompt, nothing sent (${r.a}, ${r.gets} get, ${r.sent} sent)`)

    // ---- 6. account deletion -------------------------------------------------------------
    console.log('\n6   account deletion, by a member\'s passkey on this host, after a confirmation that names the account')
    const delReqs = () => dirReqs.filter((d) => d.path.startsWith('/v1/roster/delete'))
    const delRun = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('dora')
      await setUp(p, e)
      await p.goto(`${S}/account`); await settled(p); await sleep(400)
      const opened = delReqs().length
      // a broken page can leave no button to press: that is a red row, never a crash
      const tryClick = async (sel, not) => { try { return await click(p, sel, not) } catch { return await state(p) } }
      let s = await tryClick('#delete-ask', ['loading', 'signed-in'])
      const confirm = s[0], before = delReqs().length
      const named = await p.locator('[data-for=confirm-delete] [data-account]').textContent().catch(() => '')
      if (s[0] === 'confirm-delete') s = await tryClick('#delete', ['loading', 'confirm-delete', 'working'])
      const st = await W.store(e)
      return { e, opened, confirm, before, named, s, pend: st?.get('pend'), at: await p.locator('#delete-at').textContent().catch(() => ''), mail: W.mails.filter((m) => m.to === e).pop(), reqs: delReqs() }
    }
    r = await delRun()
    ok(r.opened === 0 && r.confirm === 'confirm-delete' && r.before === 0 && r.named === r.e, `opening the page and pressing Delete sends nothing; the confirmation names the account (${r.opened}, ${r.confirm}, ${r.before})`)
    ok(r.s[0] === 'deletion-waiting' && r.pend?.kind === 'deletion' && r.pend?.mailed === true, `confirmed with the passkey: the real directory queued the deletion (${r.s}, ${r.pend?.kind})`)
    ok(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/.test(r.at) && Math.abs(Date.parse(r.at.replace(' UTC', 'Z').replace(' ', 'T')) - (r.pend?.ripensAt ?? 0)) < 60_000, `the page says when, the directory's time (${r.at})`)
    ok(/DELETE/.test(String(r.mail?.body ?? '')) && /\/void#/.test(String(r.mail?.body ?? '')), 'the address is mailed a notice that says DELETE, with the link that stops it')
    ok(r.reqs.length === 2 && r.reqs.every((d) => d.method === 'POST' && d.origin === S), `one challenge and one request, both from the sign-in host (${r.reqs.map((d) => d.path).join(', ')})`)

    console.log('\n6   while the deletion route is not live (501), the page says so before any passkey prompt')
    const delNotYet = async (variant) => {
      await reset(variant); const p = await fresh(); const e = addr('dov')
      await setUp(p, e)
      await p.goto(`${S}/account`); await settled(p)
      await click(p, '#delete-ask', ['loading', 'signed-in'])
      twist = 'del-not-yet'
      const before = (await calls(p))?.get ?? 0
      const s = await click(p, '#delete', ['loading', 'confirm-delete', 'working']).catch(() => state(p))
      return { s, gets: ((await calls(p))?.get ?? 0) - before, pend: (await W.store(e))?.get('pend') }
    }
    r = await delNotYet()
    ok(r.s[0] === 'failed' && r.s[1] === 'deletion-not-live' && r.gets === 0 && !r.pend, `"not available yet", no passkey prompt, nothing queued (${r.s}, ${r.gets} get)`)

    // ---- 7. your passkeys: the list, one more, one less ---------------------------------
    {
    console.log('\n7   your passkeys: the list, through the real directory')
    const HOUR = 3_600_000
    const flat = async (p, sel) => (await p.locator(sel).innerText()).replace(/\s+/g, ' ')
    const fpOf = async (pub) => hex(await crypto.subtle.digest('SHA-256', Buffer.from(pub, 'base64url'))).slice(0, 8)
    const reqs = () => dirReqs.filter((d) => d.path === '/v1/roster/request')
    const snap = async (e) => JSON.stringify([...(await W.store(e))].filter(([k]) => !/^(spent:|pk:|bkOwe$)/.test(k)))
    const mailsTo = (e) => W.mails.filter((m) => m.to === e)
    const act = async (p, sel, not) => { try { return await click(p, sel, not) } catch { return state(p) } }
    const shot = (p, name) => process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null
    /** An account whose one passkey is on `p`'s own device, a second device beside it, and the passkey page open. */
    const withList = async (tag, { open = true } = {}) => {
      await reset(); const p = await fresh(), e = addr(tag)
      await setUp(p, e); await auths.get(p).other(); await auths.get(p).use('this')
      await p.goto(`${S}/account`); await settled(p)
      if (open) await act(p, '#passkeys-ask', ['loading', 'signed-in'])
      return { p, e, a: auths.get(p) }
    }
    const prove = async (p) => { await act(p, '#pk-add', ['passkeys']); return act(p, '#prove-go', ['prove', 'working']) }
    /** Make the new passkey on the other device, up to the approval screen. */
    const makeOther = async (x) => { await x.a.use('other'); const s = await act(x.p, '#add-make', ['add-make', 'working']); await x.a.use('this'); return s }
    const addOther = async (x) => { await prove(x.p); await makeOther(x); return act(x.p, '#add-approve', ['add-approve', 'working']) }
    /** The page opened afresh, at the directory's time. */
    const reopen = async (x) => { await x.p.goto(`${S}/account`); await settled(x.p); return act(x.p, '#passkeys-ask', ['loading', 'signed-in']) }

    let x = await withList('pia', { open: false })
    let g0 = await calls(x.p), n0 = dirReqs.length
    s = await act(x.p, '#passkeys-ask', ['loading', 'signed-in'])
    const pia1 = (await W.store(x.e)).get('head').members[0].pub
    let list = await flat(x.p, '#pk-list'), g1 = await calls(x.p)
    ok(s[0] === 'passkeys' && list.includes(await fpOf(pia1)) && (await x.p.locator('#pk-list li').count()) === 1, `the list names the account's one passkey as the mails do (${list})`)
    ok(g1.get === g0.get && dirReqs.length === n0 + 1 && dirReqs[n0].method === 'GET', `looking asks for no passkey and changes nothing (${dirReqs.length - n0} read)`)
    ok(!/Added/.test(list) && await x.p.locator('#pk-dates').isVisible(), 'before a passkey is used here, when it was added is not shown, and the page says why')
    ok((await x.p.locator('#pk-list button').count()) === 0 && await x.p.locator('#pk-last').isVisible() && /can’t be removed: nobody could sign in any more/.test(await flat(x.p, '#pk-last')), 'the only passkey has no Remove, and the page says why')
    await act(x.p, '#pk-dates-go', ['passkeys'])
    s = await act(x.p, '#prove-go', ['prove', 'working'])
    list = await flat(x.p, '#pk-list')
    const recOf = async (e, pub) => (await W.store(e)).get(`pk:${pub}`)
    ok(s[0] === 'passkeys' && list.includes(`Added ${when((await recOf(x.e, pia1)).addedAt)} at setup.`) && list.includes('You used this one here.') && await x.p.locator('#pk-dates').isHidden(), `once one is used, the list says when and from where, in the mails' words (${list})`)
    await shot(x.p, '1-one-passkey')
    const kept = await x.p.evaluate(async () => [JSON.stringify(Object.entries(localStorage)), JSON.stringify(Object.entries(sessionStorage)), document.cookie, location.href, history.state === null, (await indexedDB.databases?.() ?? []).length, 'caches' in window ? (await caches.keys()).length : 0])
    ok(kept[0] === JSON.stringify([['bento-id-account', x.e]]) && kept[1] === '[]' && kept[2] === '' && kept[3] === `${S}/account` && kept[4] && kept[5] === 0 && kept[6] === 0, `nothing of it is kept in the browser or in the URL (${kept[0]}, ${kept[3]})`)
    await reopen(x)
    ok(!/Added/.test(await flat(x.p, '#pk-list')), 'and it is gone when the page is opened again')
    const bare = (await W.store(x.e)), old = bare.get(`pk:${pia1}`)
    bare.set(`pk:${pia1}`, { credId: old.credId, signCount: old.signCount })
    await act(x.p, '#pk-dates-go', ['passkeys']); await act(x.p, '#prove-go', ['prove', 'working'])
    ok((await flat(x.p, '#pk-list')).includes('When it was added is not known.'), 'a passkey the directory has no date for says so')

    await reopen(x); twist = 'other-address'
    await act(x.p, '#pk-dates-go', ['passkeys']); s = await act(x.p, '#prove-go', ['prove', 'working']); twist = null
    ok(s[0] === 'failed' && s[1] === 'other-account' && (await stored(x.p)) === x.e, `a directory answer naming another account: not taken, and the account here stays (${s}, ${await stored(x.p)})`)
    await reopen(x); await act(x.p, '#pk-dates-go', ['passkeys']); await act(x.p, '#prove-go', ['prove', 'working'])

    console.log('\n7   the last passkey cannot be removed, whatever the page is made to ask')
    const force = await x.p.evaluate(async (e) => {
      const m = await import('/account-client.js')
      await m.signInHere({ expect: e })
      const v = await m.passkeysOf(e)
      return m.removePasskey(v, v.members[0].pub).then(() => 'asked', (err) => err.reason)
    }, x.e)
    ok(force === 'last' && reqs().length === 0, `removePasskey itself refuses before any prompt or request (${force}, ${reqs().length} sent)`)

    console.log('\n7   add a passkey: the new one first, then one that is on the account approves')
    x = await withList('quinn')
    const before = await snap(x.e), q1 = (await W.store(x.e)).get('head').members[0].pub
    s = await act(x.p, '#pk-add', ['passkeys'])
    ok(s[0] === 'prove' && (await calls(x.p)).create === 0, `first the page asks for a passkey of this account, and says what to do without one (${s})`)
    s = await act(x.p, '#prove-go', ['prove', 'working'])
    ok(s[0] === 'add-make', `then it explains the two steps (${s})`)
    s = await makeOther(x)
    ok(s[0] === 'add-approve' && (await x.a.otherCreds()).length === 1 && reqs().length === 0 && (await snap(x.e)) === before, `the new passkey is on the other device, nothing is sent, the account is as it was (${s})`)
    await shot(x.p, '2-approve')
    // the second prompt closed
    await x.p.evaluate(() => { const c = navigator.credentials; window.__get = c.get; c.get = () => Promise.reject(new DOMException('closed', 'NotAllowedError')) })
    s = await act(x.p, '#add-approve', ['working'])
    ok(s[0] === 'add-approve' && await x.p.locator('#approve-again').isVisible() && reqs().length === 0 && (await snap(x.e)) === before && mailsTo(x.e).length === 2,
      `the approval closed: nothing sent, no mail, the account as it was, and the same screen offers it again (${s}, ${mailsTo(x.e).length} mails, both from the setup)`)
    await x.p.evaluate(() => { navigator.credentials.get = window.__get })
    s = await act(x.p, '#add-approve', ['add-approve', 'working'])
    let pend = (await W.store(x.e)).get('pend')
    const doneText = await flat(x.p, '[data-for=add-waiting]')
    ok(s[0] === 'add-waiting' && pend?.change?.op === 'add' && pend.mailed === true && pend.signer === q1, `approved by the passkey of the account: the change waits at the directory (${s})`)
    ok(doneText.includes(when(pend.ripensAt)) && /waiting/.test(doneText) && /Until then it can’t sign in/.test(doneText) && !/\bis added now|was added|has been added/.test(doneText), 'the page says waiting, until when, and that it cannot sign in yet')
    const note = mailsTo(x.e).pop()
    ok(mailsTo(x.e).length === 3 && /is waiting/.test(note.subject) && /\/void#/.test(note.body) && note.body.includes(await fpOf(pend.change.pub)), 'the person is mailed, with the link that stops it')
    ok(reqs().length === 1 && reqs()[0].origin === S && Object.keys(JSON.parse(reqs()[0].body)).sort().join() === 'assertion,credId,email,reg,ros', `the request holds the change and its proofs, and nothing that could speak about mail (${Object.keys(JSON.parse(reqs()[0].body))})`)

    console.log('\n7   while it waits')
    s = await act(x.p, '#add-done', ['add-waiting', 'working'])
    list = await flat(x.p, '#pk-list')
    const waitBox = await flat(x.p, '#pk-waiting')
    ok(s[0] === 'passkeys' && list.includes(`Passkey ${await fpOf(pend.change.pub)}`) && list.includes(`Waiting: not added until ${when(pend.ripensAt)}. It can’t sign in yet.`) && waitBox.includes('The link in the email about it stops it.'), `the list shows it as waiting, until when, and how to stop it (${waitBox})`)
    ok(await x.p.locator('#pk-add').isHidden() && (await x.p.locator('#pk-list button').count()) === 0 && await x.p.locator('#pk-one-at-a-time').isVisible() && await x.p.locator('#pk-last').isHidden(), 'one change at a time: neither Add nor Remove is offered, and the page says so')
    await shot(x.p, '3-waiting')
    const sneaky = await x.p.evaluate(async (e) => {
      const m = await import('/account-client.js'), v = await m.passkeysOf(e)
      return m.removePasskey({ ...v, waiting: null, live: 2 }, v.members[0].pub).then(() => 'asked', (err) => err.reason)
    }, x.e)
    ok(sneaky === 'members' && (await W.store(x.e)).get('head').members.length === 1 && (await W.store(x.e)).get('pend').ros === pend.ros, `the last passkey, forced past the page: the directory refuses an account with none (${sneaky})`)
    await x.a.use('other')
    await x.p.goto(`${S}/account`); await settled(x.p)
    s = await act(x.p, '#switch', ['signed-in', 'working'])
    ok(s[0] === 'failed' && s[1] === 'not-member', `the waiting passkey does not sign in (${s})`)
    await x.a.use('this')
    skew = 72 * HOUR + 60_000
    s = await reopen(x)
    list = await flat(x.p, '#pk-list')
    ok((await W.store(x.e)).get('head').members.length === 2 && (await x.p.locator('#pk-list li').count()) === 2 && (await x.p.locator('#pk-list button').count()) === 2 && !/Waiting/.test(list) && await x.p.locator('#pk-waiting').isHidden(), `72 hours on it is on the account, and either can be removed (${list})`)
    await x.a.use('other')
    await plant(x.p, null); await x.p.goto(`${S}/account`); await settled(x.p)
    s = await act(x.p, '#signin', ['signed-out', 'working'])
    ok(s[0] === 'signed-in' && (await stored(x.p)) === x.e, `now it signs in (${s})`)
    await x.a.use('this')

    console.log('\n7   remove a passkey')
    const twoOf = async (tag) => { const x = await withList(tag); await addOther(x); skew = 72 * HOUR + 60_000; await reopen(x); return x }
    x = await twoOf('rosa')
    let head = (await W.store(x.e)).get('head'), first = (await W.store(x.e)).get('link:00000000').ros
    const r1 = (await parseRos(first)).value.members[0].pub, r2 = head.members.find((m) => m.pub !== r1).pub
    const removeBtn = async (pub) => `#pk-list button[aria-label="Remove passkey ${await fpOf(pub)}…"]`
    s = await act(x.p, await removeBtn(r2), ['passkeys'])
    ok(s[0] === 'prove', `Remove, too, starts with a passkey of the account (${s})`)
    s = await act(x.p, '#prove-go', ['prove', 'working'])
    let ask = await flat(x.p, '[data-for=confirm-remove]')
    let sent = reqs().length
    ok(s[0] === 'confirm-remove' && ask.includes(await fpOf(r2)) && ask.includes(x.e) && ask.includes('72 hours after you confirm') && !ask.includes('at once'), `asked first: which passkey, which account, that it waits (${ask.slice(0, 120)})`)
    await shot(x.p, '4-remove')
    await act(x.p, '#remove-cancel', ['confirm-remove', 'working'])
    ok(reqs().length === sent && !(await W.store(x.e)).get('pend'), 'Cancel sends nothing')
    ok((await flat(x.p, '#pk-list')).includes(`${await fpOf(r1)} You used this one here. Added ${when((await recOf(x.e, r1)).addedAt)} at setup.`) && (await flat(x.p, '#pk-list')).includes(`${await fpOf(r2)} Added ${when((await recOf(x.e, r2)).addedAt)} from a browser.`), 'the list marks the passkey used on this visit, and says when and from where each was added')
    await act(x.p, await removeBtn(r2), ['passkeys'])
    const mails0 = mailsTo(x.e).length
    s = await act(x.p, '#remove', ['confirm-remove', 'working'])
    pend = (await W.store(x.e)).get('pend')
    ok(s[0] === 'remove-waiting' && pend?.change?.op === 'remove' && pend.change.pub === r2 && pend.signer === r1 && (await flat(x.p, '[data-for=remove-waiting]')).includes(`${when(pend.ripensAt)}. Until then it still works.`), `the removal waits, and the page says until when (${s})`)
    ok(mailsTo(x.e).length === mails0 + 1 && /\/void#/.test(mailsTo(x.e).pop().body), 'the person is mailed, with the link that stops it')
    await act(x.p, '#remove-done', ['remove-waiting', 'working'])
    ok((await flat(x.p, '#pk-list')).includes(`Waiting to be removed at ${when(pend.ripensAt)}. It still works.`) && (await x.p.locator('#pk-list button').count()) === 0, 'the list shows the one that is waiting to go, and offers no second removal')
    const second = await x.p.evaluate(async ([e, pub]) => {
      const m = await import('/account-client.js'), v = await m.passkeysOf(e)
      return m.removePasskey({ ...v, waiting: null }, pub).then(() => 'asked', (err) => err.reason)
    }, [x.e, r1])
    ok(second === 'pending' && (await W.store(x.e)).get('head').members.length === 2 && (await W.store(x.e)).get('pend').ros === pend.ros, `removing the other one meanwhile, forced past the page: the directory refuses it, so two changes together cannot leave none (${second})`)
    skew = 145 * HOUR
    await reopen(x)
    ok((await W.store(x.e)).get('head').members.map((m) => m.pub).join() === r1 && (await x.p.locator('#pk-list button').count()) === 0 && await x.p.locator('#pk-last').isVisible(), '72 hours on it is gone, and the one left cannot be removed')

    console.log('\n7   removing the passkey used here takes effect at once, and the page says so before')
    x = await twoOf('sam')
    const sam1 = (await parseRos((await W.store(x.e)).get('link:00000000').ros)).value.members[0].pub
    await act(x.p, await removeBtn(sam1), ['passkeys']); await act(x.p, '#prove-go', ['prove', 'working'])
    ask = await flat(x.p, '[data-for=confirm-remove]')
    ok(ask.includes('at once') && ask.includes('can’t be undone') && !ask.includes('72 hours'), 'the confirmation says at once, not 72 hours')
    const mails1 = mailsTo(x.e).length
    s = await act(x.p, '#remove', ['confirm-remove', 'working'])
    head = (await W.store(x.e)).get('head')
    ok(s[0] === 'removed' && head.members.length === 1 && head.members[0].pub !== sam1 && !(await W.store(x.e)).get('pend') && mailsTo(x.e).length === mails1 + 1, `removed at once, one passkey left, the person mailed (${s})`)

    console.log('\n7   the device that already has the passkey is not offered a second one')
    x = await withList('tess')
    const t0 = await snap(x.e)
    await prove(x.p)
    const had = (await x.a.creds()).length
    s = await act(x.p, '#add-make', ['add-make', 'working'])
    ok(s[0] === 'failed' && s[1] === 'already-here' && (await x.a.creds()).length === had && reqs().length === 0 && (await snap(x.e)) === t0 && await x.p.locator('#failed-unused').isHidden(), `refused on the device, in words; no second passkey made, nothing sent (${s})`)

    x = await twoOf('tia')
    await prove(x.p) // proved by the passkey on this device; the other one is on the other
    const o0 = (await x.a.otherCreds()).length
    s = await makeOther(x)
    ok(s[1] === 'already-here' && (await x.a.otherCreds()).length === o0, `nor a second one to a device whose passkey was not the one used here (${s})`)

    console.log('\n7   given up, or refused, after the new passkey was made')
    x = await withList('uma')
    const u0 = await snap(x.e)
    await prove(x.p); await makeOther(x)
    s = await act(x.p, '#approve-cancel', ['add-approve'])
    ok(s[0] === 'failed' && s[1] === 'add-cancelled' && await x.p.locator('#failed-unused').isVisible() && reqs().length === 0 && (await snap(x.e)) === u0, `cancelled: nothing sent, the account as it was, and the page says the new passkey is unused (${s})`)
    await act(x.p, '#failed-back', ['failed']); await act(x.p, '#passkeys-ask', ['signed-in'])
    await act(x.p, '#pk-add', ['passkeys'])
    ok((await state(x.p))[0] === 'add-make', 'a passkey used on this visit is not asked for again')
    await makeOther(x)
    twist = 'incident'
    s = await act(x.p, '#add-approve', ['add-approve', 'working'])
    ok(s[0] === 'failed' && s[1] === 'incident' && /security problem, so no passkey can be added right now/.test(await flat(x.p, '#failed-text')) && await x.p.locator('#failed-unused').isVisible() && (await snap(x.e)) === u0, `a directory that answers "incident" is put in plain words (${s})`)
    twist = null
    await act(x.p, '#failed-back', ['failed']); await act(x.p, '#passkeys-ask', ['signed-in']); await act(x.p, '#pk-add', ['passkeys']); await makeOther(x)
    skew = 6 * 60_000
    s = await act(x.p, '#add-approve', ['add-approve', 'working'])
    ok(s[0] === 'failed' && s[1] === 'nonce' && (await snap(x.e)) === u0, `approved after more than five minutes: refused in words, nothing changed (${s})`)
    skew = 0
    x = await withList('una') // a new one: the virtual security key holds three passkeys and no more
    await prove(x.p); await makeOther(x)
    W.env.MAILER.send = () => { throw new Error('refused') }
    s = await act(x.p, '#add-approve', ['add-approve', 'working'])
    ok(s[0] === 'failed' && s[1] === 'mail' && !(await W.store(x.e)).get('pend'), `no mail, no change: a notice that cannot be sent stops the addition (${s})`)

    console.log('\n7   the answer is lost after the directory acted: never "nothing changed"')
    for (const how of ['lost', 'garbled', 'error']) {
      x = await withList('ria')
      await prove(x.p); await makeOther(x); twist = how
      s = await act(x.p, '#add-approve', ['add-approve', 'working'])
      const said = await flat(x.p, '[data-for=failed]')
      ok(!!(await W.store(x.e)).get('pend') && s[1] === 'no-answer' && /may have gone through/.test(said) && /delete no passkey/.test(said) && !/Nothing changed/.test(said) && await x.p.locator('#failed-unused').isHidden(), `an addition that waits at the directory (${how}): the page says it does not know, and to delete no passkey (${s})`)
    }
    twist = null
    { // restored from an older copy than the log knows (server/directory/src/restore.js)
      await reset(); const q = await fresh(), qe = addr('lok'); await setUp(q, qe)
      ;(await W.store(qe)).set('locked', { from: 1, later: [], told: true })
      await plant(q, null); await q.goto(`${S}/account`); await settled(q)
      s = await act(q, '#signin', ['loading', 'signed-out', 'working'])
      ok(s[1] === 'locked' && /none works here until the account is reset: go back, and ask for a reset link/.test(await flat(q, '#failed-text')), `an account locked after a restore: sign-in says so, and what to do (${s})`)
      await q.close()
    }
    x = await withList('bak'); await prove(x.p); await makeOther(x)
    const b0 = await snap(x.e)
    W.env.BACKUPS.down = true // the directory cannot save safely (backup.js): it refuses by itself
    s = await act(x.p, '#add-approve', ['add-approve', 'working'])
    ok(s[0] === 'failed' && s[1] === 'backup' && /cannot save changes safely right now, so it refused this one. Nothing changed/.test(await flat(x.p, '#failed-text')) && await x.p.locator('#failed-unused').isVisible() && (await snap(x.e)) === b0, `the backup cannot be reached: refused in words, the new passkey is unused, nothing changed (${s})`)
    for (const [kind, page, done] of [['setup', '/setup', 'done'], ['reset', '/reset', 'waiting']]) {
      const q = await fresh(), qe = addr(`bak${kind}`)
      if (kind === 'reset') { W.env.BACKUPS.down = false; await setUp(await fresh(), qe); W.env.BACKUPS.down = true }
      await q.goto(await mailedLink(kind, qe)); await settled(q); await click(q, '#make', ['loading', 'ready', 'working'])
      const says = async () => (await q.locator('[data-for=failed]').innerText()).replace(/\s+/g, ' ')
      const f = [await state(q), await says()], none = !(await W.store(qe)).get(kind === 'setup' ? 'head' : 'pend')
      W.env.BACKUPS.down = false
      await click(q, '#retry', ['failed']); await click(q, '#make', ['ready', 'working'])
      const f2 = await state(q)
      ok(f[0][1] === 'backup' && /Your link still works: try again/.test(f[1]) && !/ask for a new one/.test(f[1]) && none && f2[0] === done, `${page} while the backup cannot be reached: says only that, nothing is made, and the same link works a little later (${f[0]}; ${f2})`)
      await q.close()
      // the directory itself: closed, and an answer that is lost after it acted
      const q2 = await fresh(), e2 = addr(`now${kind}`); if (kind === 'reset') await setUp(await fresh(), e2)
      const l2 = await mailedLink(kind, e2), say2 = async () => (await q2.locator('[data-for=failed]').innerText()).replace(/\s+/g, ' ')
      await q2.goto(l2); await settled(q2)
      W.env.CLOSED = 'pause-2027'; await click(q2, '#make', ['loading', 'ready', 'working']); W.env.CLOSED = ''
      const c = [await state(q2), await say2()]
      ok(c[0][1] === 'closed' && /your link is not the reason: try again in a few minutes/.test(c[1]) && !/ask for a new one/.test(c[1]), `${page} while the directory is closed: the link is not blamed (${c[0]})`)
      twist = 'error'; await click(q2, '#retry', ['failed']); await click(q2, '#make', ['ready', 'working']); twist = null
      const d = [await state(q2), await say2()], acted = (await W.store(e2)).get(kind === 'setup' ? 'head' : 'pend')
      ok(!!acted && d[0][1] === 'no-answer' && /^No answer bento\/id did not answer, so this may have gone through or not/.test(d[1]) && !/Nothing (was set up|changed)|ask for a new one/.test(d[1]), `${page}, the answer lost after the directory acted: it does not say that nothing happened (${d[0]})`)
      await q2.close()
      const q3 = await fresh(); await q3.goto(l2.replace(/t=[^&]+/, `t=${'A'.repeat(43)}`)); await settled(q3)
      await click(q3, '#make', ['loading', 'ready', 'working'])
      if (kind === 'setup') {
        const x2 = (await q3.locator('[data-for=failed]').innerText()).replace(/\s+/g, ' ')
        ok((await state(q3))[1] === 'exists' && /^Already set up .*sign in on your account/.test(x2) && !/Nothing was set up|ask for a new one/.test(x2), `${page} for an address that has an account: it says so, and to sign in (${await state(q3)})`)
        const link = () => q3.locator('[data-why=exists] a').evaluate((a) => {
          a.focus({ focusVisible: true })
          const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
          const s = getComputedStyle(a), card = getComputedStyle(a.closest('section')).backgroundColor, ratio = (c) => { const [x, y] = [lum(c), lum(card)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
          return { ink: s.color === getComputedStyle(a.parentElement).color, line: s.textDecorationLine, text: ratio(s.color), ring: s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2 ? ratio(s.outlineColor) : 0 }
        })
        const looks = []
        for (const m of [{ colorScheme: 'light' }, { colorScheme: 'dark' }, { colorScheme: 'light', forcedColors: 'active' }]) { await q3.emulateMedia(m); looks.push(await link()) }
        await q3.emulateMedia({ colorScheme: null, forcedColors: null })
        ok(looks.every((l) => l.line === 'underline' && l.text >= 7 && l.ring >= 3) && looks[0].ink && looks[1].ink, `a link inside a text: its ink, underlined, with the focus ring, in light, dark and forced colours (contrast ${looks.map((l) => `${l.text.toFixed(1)}, ring ${l.ring.toFixed(1)}`).join('; ')})`)
        await q3.goto('about:blank'); await q3.goto(`${S}/setup#v=1&e=${encodeURIComponent(addr('nolink'))}&t=${'A'.repeat(43)}`); await settled(q3); await click(q3, '#make', ['loading', 'ready', 'working'])
      }
      const u = [await state(q3), (await q3.locator('[data-for=failed]').innerText()).replace(/\s+/g, ' ')]
      ok(u[0][0] === 'failed' && !/try again in a few minutes/.test(u[1]) && /ask for a new one/.test(u[1]), `${page} with a link that is no good: only that a new one is needed (${u[0]})`)
      await q3.close(); W.env.BACKUPS.down = true
    }
    W.env.BACKUPS.down = false
    x = await twoOf('ros')
    const ros1 = (await parseRos((await W.store(x.e)).get('link:00000000').ros)).value.members[0].pub
    await act(x.p, await removeBtn(ros1), ['passkeys']); await act(x.p, '#prove-go', ['prove', 'working'])
    twist = 'lost'
    s = await act(x.p, '#remove', ['confirm-remove', 'working'])
    ok((await W.store(x.e)).get('head').members.length === 1 && s[1] === 'no-answer' && !/Nothing changed/.test(await flat(x.p, '[data-for=failed]')), `a removal that took effect at once: the same (${s})`)
    twist = null

    x = await withList('rue', { open: false })
    await act(x.p, '#delete-ask', ['signed-in']); twist = 'lost'
    s = await act(x.p, '#delete', ['confirm-delete', 'working'])
    ok((await W.store(x.e)).get('pend')?.kind === 'deletion' && s[1] === 'no-answer' && !/Nothing changed/.test(await flat(x.p, '[data-for=failed]')), `a deletion that waits at the directory: the same (${s})`)
    twist = null
    r = await stopRun(null, {}).catch(() => null) // control: it can be stopped
    await reset(); const sp = await fresh(), se = addr('sid')
    await setUp(sp, se); skew = 15 * DAY
    const sq = await fresh(); await sq.goto(await mailedLink('reset', se)); await settled(sq); await click(sq, '#make', ['loading', 'ready', 'working']); await sq.close()
    await plant(sp, se); await sp.goto(`${S}/account`); await settled(sp); await act(sp, '#stop-ask', ['signed-in']); twist = 'error'
    s = await act(sp, '#stop', ['confirm-stop', 'working'])
    ok(r?.s[0] === 'reset-stopped' && !(await W.store(se)).get('pend') && s[1] === 'no-answer', `a reset that was stopped: the same (${s})`)
    twist = null

    console.log('\n7   what changed meanwhile')
    x = await withList('ned')
    await addOther(x)
    skew = 72 * HOUR + 60_000 // the tab stays open until the new passkey has joined
    await act(x.p, '#add-done', ['add-waiting', 'working'])
    ok((await x.p.locator('#pk-list li').count()) === 2 && await x.p.locator('#pk-dates').isVisible(), 'a passkey that joined since the sign-in: the page offers to show the dates again')
    const o1 = (await x.a.otherCreds()).length
    s = await act(x.p, '#pk-add', ['passkeys'])
    ok(s[0] === 'prove', `and asks for a passkey again before another one is added (${s})`)
    await act(x.p, '#prove-go', ['prove', 'working']); s = await makeOther(x)
    ok(s[1] === 'already-here' && (await x.a.otherCreds()).length === o1, `so its device is not offered a second one (${s})`)
    x = await withList('tom')
    await prove(x.p)
    const link = await mailedLink('reset', x.e), tq = await ctx.newPage(); await authenticator(tq)
    await tq.goto(link); await settled(tq); await click(tq, '#make', ['loading', 'ready', 'working']); await tq.close()
    s = await makeOther(x)
    ok(s[0] === 'failed' && s[1] === 'pending' && (await x.a.otherCreds()).length === 0 && await x.p.locator('#failed-unused').isHidden(), `a change that began to wait since the list was read: no passkey is made for nothing (${s})`)
    await act(x.p, '#failed-back', ['failed']); await act(x.p, '#passkeys-ask', ['signed-in'])
    ok(await x.p.locator('#pk-reset-box').isHidden() && await x.p.locator('#pk-stop-reset').isVisible(), 'while a reset waits, no second link is offered, only the way to stop it')
    // another tab signs in as somebody else while this one stands at a button that acts
    const AT = {
      '#pk-reset': async () => {}, '#pk-add': async () => {},
      '#add-make': async (p) => { await prove(p) },
      '#delete': async (p) => { await act(p, '#pk-back', ['passkeys']); await act(p, '#delete-ask', ['signed-in']) },
      '#signout': async (p) => { await act(p, '#pk-back', ['passkeys']); await act(p, '#signout-ask', ['signed-in']) },
      '#prove-go': async (p) => { await act(p, '#pk-dates-go', ['passkeys']) },
    }
    const elsewhere = async (x, button, want) => {
      const there = addr('yol')
      await plant(x.p, there)
      const n = dirReqs.length, g = await calls(x.p), m = W.mails.length
      s = await act(x.p, button, ['working', ...(want === 'failed' ? ['add-approve'] : [])])
      await until(async () => (await state(x.p))[0] === want, 3000)
      s = await state(x.p); const g2 = await calls(x.p)
      return s[0] === want && dirReqs.length === n && g2.get === g.get && g2.create === g.create && W.mails.length === m && (want === 'failed' || (await x.p.locator('#account').textContent()) === there)
    }
    for (const [button, go] of Object.entries(AT)) {
      if (button === '#pk-add') continue // reads and asks only; the buttons behind it are here
      x = await withList('xan'); await go(x.p)
      ok(await elsewhere(x, button, 'signed-in'), `${button}, another account in another tab meanwhile: no prompt, no request, no mail; the page shows that account (${s})`)
    }
    x = await twoOf('xiu')
    const xi = (await W.store(x.e)).get('head').members[0].pub
    await act(x.p, await removeBtn(xi), ['passkeys']); await act(x.p, '#prove-go', ['prove', 'working'])
    ok(await elsewhere(x, '#remove', 'signed-in'), `#remove: the same (${s})`)
    x = await withList('xeb'); await prove(x.p); await makeOther(x)
    ok(await elsewhere(x, '#add-approve', 'failed') && s[1] === 'add-cancelled' && await x.p.locator('#failed-unused').isVisible(), `#add-approve: nothing is sent, and the page says the new passkey is unused (${s})`)
    await reset(); const kp = await fresh(), ke = addr('kit')
    await setUp(kp, ke); skew = 15 * DAY
    const kq = await fresh(); await kq.goto(await mailedLink('reset', ke)); await settled(kq); await click(kq, '#make', ['loading', 'ready', 'working']); await kq.close()
    await plant(kp, ke); await kp.goto(`${S}/account`); await settled(kp); await act(kp, '#stop-ask', ['signed-in'])
    ok(await elsewhere({ p: kp }, '#stop', 'signed-in'), `#stop: the same (${s})`)

    // what a sign-in told about one account never shows on another's page
    await reset(); const an = addr('ann'), bo = addr('bob')
    await setUp(await fresh(), bo); const ap = await fresh(); await setUp(ap, an)
    await ap.goto(`${S}/account`); await settled(ap); await act(ap, '#passkeys-ask', ['signed-in']); await act(ap, '#pk-dates-go', ['passkeys']); await act(ap, '#prove-go', ['prove', 'working'])
    const annSees = await flat(ap, '#pk-list')
    // the same key on both accounts is the hardest case: only the account tells them apart
    const bs = await W.store(bo), as = await W.store(an)
    for (const [k, v] of as) if (k === 'head' || k.startsWith('link:') || k.startsWith('pk:') || k.startsWith('cid:')) bs.set(k, structuredClone(v))
    await plant(ap, bo); await act(ap, '#pk-back', ['passkeys']); await until(async () => (await ap.locator('#account').textContent()) === bo)
    await act(ap, '#passkeys-ask', ['signed-in'])
    const bobSees = await flat(ap, '#pk-list')
    ok(/Added/.test(annSees) && !/Added|You used/.test(bobSees) && await ap.locator('#pk-dates').isVisible(), `what the sign-in told about one account is not shown on another's page (${bobSees})`)
    s = await act(ap, '#pk-add', ['passkeys'])
    ok(s[0] === 'prove', `and a change to it asks for a passkey first (${s})`)

    // the email's "Cancel, and remove the passkey that asked for it"
    x = await twoOf('sue')
    const su1 = (await parseRos((await W.store(x.e)).get('link:00000000').ros)).value.members[0].pub, su2 = (await W.store(x.e)).get('head').members.find((m) => m.pub !== su1).pub
    await act(x.p, await removeBtn(su2), ['passkeys']); await act(x.p, '#prove-go', ['prove', 'working']); await act(x.p, '#remove', ['confirm-remove', 'working'])
    const vf = new URLSearchParams(mailsTo(x.e).pop().body.match(/\/void#(\S+)/)[1])
    const vr = await W.handler(new Request(`${DIR}/v1/void`, { method: 'POST', body: JSON.stringify({ email: x.e, token: vf.get('t'), choice: 'remove' }) }))
    await reopen(x)
    pend = (await W.store(x.e)).get('pend')
    const susBox = await flat(x.p, '#pk-waiting'); list = await flat(x.p, '#pk-list')
    ok(vr.status === 200 && pend?.kind === 'removal' && susBox.includes(`Passkey ${await fpOf(su1)} is suspended. It is removed at ${when(pend.ripensAt)}.`) && /can’t sign in any more/.test(susBox) && /puts it back/.test(susBox) && list.includes(`${await fpOf(su1)} Suspended: it can’t sign in.`) && !list.includes(`${await fpOf(su2)} Suspended`) && (await x.p.locator('#pk-list button').count()) === 0,
      `a suspended passkey is shown as one, until when, and what puts it back (${susBox.slice(0, 110)})`)
    x = await withList('kay')
    const st = await W.store(x.e), hd = st.get('head'), ck = Buffer.from(await crypto.subtle.exportKey('raw', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])).publicKey)).toString('base64url')
    st.set('pend', { kind: 'member', mailed: true, ros: buildRos({ address: x.e, seq: 1, prev: hd.hash, members: [...hd.members, { kind: 'ck', pub: ck, quarantined: false }], dirNonce: 'A'.repeat(54), created: Date.now() }), change: { op: 'add', pub: ck, kind: 'ck' }, requestedAt: Date.now(), ripensAt: Date.now() + 7 * DAY })
    await reopen(x)
    list = (await flat(x.p, '#pk-waiting')) + (await flat(x.p, '#pk-list'))
    ok(list.includes(`A new app key, ${await fpOf(ck)}, is waiting. It is added at ${when(st.get('pend').ripensAt)}.`) && list.includes(`App key ${await fpOf(ck)}`), `an app key is called one, as in the mails, with its own time (${list.slice(0, 90)})`)
    x = await withList('oli')
    await prove(x.p)
    await x.p.evaluate(() => { delete AuthenticatorAttestationResponse.prototype.getPublicKey })
    s = await makeOther(x)
    ok(s[1] === 'old-browser' && (await x.a.otherCreds()).length === 0, `a browser that cannot say the new key: told before a passkey is made (${s})`)

    console.log('\n7   a passkey of another account approves nothing here')
    await reset(); const vic = addr('vic'), wes = addr('wes')
    await setUp(await fresh(), vic); const pv = await fresh(); await setUp(pv, wes) // pv's device holds wes's passkey alone
    await plant(pv, vic); await pv.goto(`${S}/account`); await settled(pv); await act(pv, '#passkeys-ask', ['signed-in'])
    await act(pv, '#pk-add', ['passkeys'])
    s = await act(pv, '#prove-go', ['prove', 'working'])
    ok(s[0] === 'failed' && s[1] === 'other-account' && (await stored(pv)) === vic && reqs().length === 0, `refused, and the account here stays (${s}, ${await stored(pv)})`)

    console.log('\n7   the only passkey lost: the way to the reset is on the same page')
    x = await withList('yan')
    s = await act(x.p, '#pk-reset', ['passkeys', 'working'])
    ok(s[0] === 'mailed' && !!linkIn(W.mails, 'reset', x.e) && (await calls(x.p)).get === 0, `one press mails the reset link, no passkey needed (${s})`)
    const yq = await ctx.newPage(); await authenticator(yq)
    await yq.goto(linkIn(W.mails, 'reset', x.e)); await settled(yq); await click(yq, '#make', ['loading', 'ready', 'working']); await yq.close()
    await reopen(x)
    pend = (await W.store(x.e)).get('pend')
    const resetBox = await flat(x.p, '#pk-waiting')
    ok(resetBox.includes(`At ${when(pend.ripensAt)} a new passkey, ${await fpOf(pend.change.pub)}, replaces every passkey below.`), `a waiting reset is shown for what it is (${resetBox.slice(0, 110)})`)
    s = await act(x.p, '#pk-stop-reset', ['passkeys', 'working'])
    ok(s[0] === 'confirm-stop', `and can be stopped from here (${s})`)
    x = await withList('zoe', { open: false })
    await act(x.p, '#delete-ask', ['signed-in']); await act(x.p, '#delete', ['confirm-delete', 'working']); await act(x.p, '#delete-back', ['deletion-waiting']); await act(x.p, '#passkeys-ask', ['signed-in'])
    ok((await flat(x.p, '#pk-waiting')).includes(`waiting to be deleted, at ${when((await W.store(x.e)).get('pend').ripensAt)}`) && await x.p.locator('#pk-add').isHidden(), 'a waiting deletion is shown too, and nothing can be added under it')

    console.log('\n7   by keyboard, for a screen reader, and on a narrow phone')
    x = await twoOf('abe')
    const focus = () => x.p.evaluate(() => { const a = document.activeElement; return [a.tagName, a.id, (a.getAttribute('aria-label') || a.textContent).trim()] })
    let f = await focus()
    ok(f[0] === 'H1' && f[2] === 'Your passkeys', `a new view is announced: the focus is on its heading (${f})`)
    const stops = []
    for (let i = 0; i < 7; i++) { await x.p.keyboard.press('Tab'); stops.push((await focus())[2]) }
    ok(stops.slice(0, 6).join('|') === [...(await x.p.locator('#pk-list button').evaluateAll((b) => b.map((y) => y.getAttribute('aria-label')))), 'Show when they were added…', 'Add a passkey…', 'Back', 'Email me a reset link'].join('|') && /^Remove passkey [0-9a-f]{8}…$/.test(stops[0]) && stops[0] !== stops[1], `Tab goes through every button in order, each Remove with its passkey's name (${stops.slice(0, 6).join(' | ')})`)
    await x.p.locator('#pk-add').focus(); await x.p.keyboard.press('Enter'); await settled(x.p, ['passkeys'])
    await x.p.keyboard.press('Tab'); await x.p.keyboard.press('Enter'); await settled(x.p, ['prove', 'working'])
    await x.p.keyboard.press('Tab'); await x.a.use('other')
    // the other device has the other passkey, so a new one is made on neither: take the excluded answer as the end of the walk
    f = await focus()
    ok((await state(x.p))[0] === 'add-make' && f[1] === 'add-make', `the whole way to "Make the new passkey" without a mouse (${await state(x.p)}, ${f[1]})`)
    await x.a.use('this')
    await x.p.setViewportSize({ width: 320, height: 640 })
    const wide = []
    for (const v of ['passkeys', 'prove', 'add-make', 'add-approve', 'add-waiting', 'confirm-remove', 'remove-waiting', 'removed', 'failed']) {
      const o = await x.p.evaluate((v) => {
        for (const el of document.querySelectorAll('[data-account]')) el.textContent = 'a.very.long.name.indeed.for.an.address@a-rather-long-company-name.example'
        for (const el of document.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== v
        return [document.documentElement.scrollWidth, [...document.querySelectorAll(`[data-for="${v}"] button`)].filter((b) => b.offsetHeight > 0 && (b.offsetHeight < 44 || b.getBoundingClientRect().right > 320)).length]
      }, v)
      if (o[0] > 320 || o[1]) wide.push(`${v} ${o}`)
      if (v === 'passkeys') await shot(x.p, '5-phone')
    }
    ok(wide.length === 0, `320 px wide, a long address: nothing runs off the side, every button is at least 44 px high (${wide})`)
    }

    const sig = signals.reduce((x, y) => x + y, 0)
    ok(sig === 0, `no page called the WebAuthn Signal API (${sig})`)
  } else {
    info('the passkey rows (setup, sign-in, reset, sign out everywhere) run with --chrome and in the headless shell')
  }

  console.log('\nisolation')
  ok(sockets.length === 0, `no WebSocket was opened (${sockets.length})`)
  const strayHere = stray.filter((x) => !x.endsWith('/favicon.ico'))
  ok(strayHere.length === 0, `nothing was fetched outside the routed origins (${JSON.stringify(strayHere.slice(0, 3))})`)
  await guard.check(browser, ok)
} finally {
  await browser.close()
  guard.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
