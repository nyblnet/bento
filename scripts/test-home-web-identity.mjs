// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The bento/id agent of bento/home in your browser (home/web/src/identity.ts),
// in a real browser, against the REAL library build and the REAL sign-in host.
//
//   node scripts/test-home-web-identity.mjs              # Playwright's headless shell
//   node scripts/test-home-web-identity.mjs --chrome     # the installed Google Chrome
//   node scripts/test-home-web-identity.mjs --mutants    # each mutant, red on its row
//   node scripts/test-home-web-identity.mjs --mutants <name>
//
// Every origin is routed in-process. https://home.bento.page is the library
// built with --identity (home/web/build.mjs) and served with its own _headers;
// https://signin.id.bento.page is the real worker and files
// (server/signin/local.mjs) with a CDP virtual authenticator holding the
// person's passkey; https://id.bento.page is scripts/lib/id-web-directory-stub.mjs,
// the contract the directory's routes must match, built on the kernel. Every
// other request is refused and every WebSocket closed; the rig fails if any
// was attempted. Time is the browser's clock (Playwright's) and the stub's,
// moved together.
//
// Each row is a fresh browser context (an empty IndexedDB). Each rule has a
// MUTANT: a library built with one edit that breaks it (or the built page with
// its policy loosened), under which its row must go red. A mutant whose edit
// no longer applies fails the build, so the rig.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { siteHandler } from '../server/signin/local.mjs'
import { parseHeaders } from '../home/web/serve.mjs'
import { homeWebHostingProblems } from './check-home-web-hosting.mjs'
import { directoryStub, HOME, SIGNIN as S } from './lib/id-web-directory-stub.mjs'
import { K, chainOf, ADDRESS, T, H as HOUR, assertion as softAssertion } from './lib/roster-build.ts'
import { verifyRosterChain, verifyDeletion, ROSTER_RP_ID, ROSTER_WEB_ORIGINS } from '../kernel/src/roster.ts'
import { verifyDevice, CEREMONY_CAP_MS, buildDeviceCert, buildWren } from '../kernel/src/devices.ts'
import { b64uEnc, sha256b64u, signStatement } from '../kernel/src/statements.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CHROME = process.argv.includes('--chrome')
const MUTANTS_RUN = process.argv.includes('--mutants')
const ONLY = MUTANTS_RUN ? process.argv[process.argv.indexOf('--mutants') + 1] : undefined
const DIR = 'https://id.bento.page', ATTACKER = 'https://attacker.example'
const DAY = 24 * HOUR
const T0 = T + 40 * DAY

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

// ---- the people and the directory ---------------------------------------------------
// The passkey is roster-build's pk1, so the chains are the kernel fixtures' chains.
const BOB = 'bob@example.com'
const specs = (address, extra = {}) => [
  { address, members: [['pk', 'pk1']], req: T0 - 30 * DAY, rip: T0 - 30 * DAY, ...extra },
  { address, members: [['pk', 'pk1'], ['pk', 'pk2']], req: T0 - 23 * DAY, rip: T0 - 20 * DAY, signer: 'pk1', ...extra },
]
const accounts = new Map([[ADDRESS, await chainOf(specs(ADDRESS))], [BOB, await chainOf(specs(BOB))]])
// the same chain, countersigned by a key the build does not pin
const ROGUE = { kid: 'dir-9', key: K.dirOther.key, pub: K.dirOther.pub, links: await chainOf(specs(ADDRESS, { kid: 'dir-9', ripBy: 'dirOther' })) }
const PINNED = { 'dir-1': K.dir1.pub }
const CRED = Buffer.from('alice-passkey-01')
const credentials = new Map([[CRED.toString('base64url'), K.pk1.pub]])
// pk1's private key for the virtual authenticator (roster-build derives it the same way)
const pk1Pkcs8 = await (async () => {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bento/id/roster/v1/test/pk1')))
  const raw = Buffer.from(K.pk1.pub, 'base64url')
  const jwk = { kty: 'EC', crv: 'P-256', d: b64uEnc(d), x: b64uEnc(raw.subarray(1, 33)), y: b64uEnc(raw.subarray(33)), ext: true }
  const k = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
  return Buffer.from(await crypto.subtle.exportKey('pkcs8', k)).toString('base64')
})()
const EVIL_KX = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).publicKey)))

// ---- builds ---------------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), 'home-web-identity-'))
const keysFile = join(tmp, 'directory-keys.json')
writeFileSync(keysFile, JSON.stringify(PINNED))
// A throwaway release key (--dev --key), so the rig can sign the kill switch's status and withdraw a
// build for real; the frozen history is re-signed with it, as test-home-web-offline.mjs does.
const relKp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const relPub = (({ kty, crv, x, y }) => ({ kty, crv, x, y }))(await crypto.subtle.exportKey('jwk', relKp.publicKey))
const relKeyFile = join(tmp, 'release-pub.json')
writeFileSync(relKeyFile, JSON.stringify(relPub))
const signEnvelope = async (payload) => JSON.stringify({ payload, sig: Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, relKp.privateKey, new TextEncoder().encode(payload))).toString('base64') })
const historyFile = join(tmp, 'history.json')
writeFileSync(historyFile, await signEnvelope(JSON.parse(readFileSync(join(ROOT, 'home/fixtures/gate1/real/slides-1.2.10/history.json'), 'utf8')).payload))
let statusSeq = 0
/** A status signed with the rig's release key: `withdrawn` lists build ids (offline.ts). */
const signedStatus = (withdrawn) => signEnvelope(JSON.stringify({ app: 'bento-home-status', seq: ++statusSeq, at: new Date(T0).toISOString(), withdrawn }))
function build(name, edits) {
  const out = join(tmp, name)
  const r = spawnSync(process.execPath, [join(ROOT, 'home/web/build.mjs'), '--dev', '--identity', '--directory-keys', keysFile,
    '--key', relKeyFile, '--history', historyFile, '--frame-origin', 'https://frame.example', '--out', out], { encoding: 'utf8', env: { ...process.env, ...(edits ? { BENTO_HOME_WEB_MUTANT: JSON.stringify(edits) } : {}) } })
  if (r.status !== 0) throw new Error(`build ${name} failed: ${r.stderr}`)
  return out
}
/** The built page with its policy edited (the meta CSP and the header alike). */
function distMutant(from, name, edit, files = ['library/index.html', 'library/_headers']) {
  const out = join(tmp, name)
  cpSync(from, out, { recursive: true })
  for (const f of files) {
    const p = join(out, f), t = readFileSync(p, 'utf8'), e = edit(t)
    if (e === t) throw new Error(`dist mutant ${name}: the edit does not apply to ${f}`)
    writeFileSync(p, e)
  }
  return out
}

// ---- the sign-in host, honest or with one edit ------------------------------------------
const SIGNIN_ROOT = join(ROOT, 'server/signin')
let sTag = 0
async function signinSite(edit) {
  if (!edit) return siteHandler(SIGNIN_ROOT)
  const dir = join(tmp, `signin-${++sTag}`)
  cpSync(SIGNIN_ROOT, dir, { recursive: true })
  const f = join(dir, edit[0]), t = readFileSync(f, 'utf8')
  if (t.split(edit[1]).length !== 2) throw new Error(`sign-in host edit does not apply once: ${edit[1]}`)
  writeFileSync(f, t.replace(edit[1], () => edit[2]))
  return siteHandler(dir, 's' + sTag)
}
// the sign-in host writes another key-agreement key into the certificate than the one bento/home sent
const S_SWAP_KX = ['public/signin.js', 'wdevText({ W: request.W, kx: request.kx,', `wdevText({ W: request.W, kx: '${EVIL_KX}',`]

// ---- the browser ------------------------------------------------------------------------
const browser = await chromium.launch({ ...(CHROME ? { channel: 'chrome' } : {}), headless: true })
console.log(`${CHROME ? 'Google Chrome' : 'Playwright headless shell'} ${browser.version()}`)
const sockets = [], refused = [], statusAsked = []
const STATUS_URL = 'https://bento.page/releases/home/status.json'

const FORGE = `<!doctype html><meta charset=utf-8><title>forge</title><script>
  opener && opener.postMessage({ t: 'cancelled' }, '*')
  opener && opener.postMessage({ t: 'failed' }, '*')
</script>`

/** A fresh browser context: every origin routed, the clock at T0, the sign-in host's account set. */
async function session(dist, { sEdit = null, account = ADDRESS, status = null, settle = true } = {}) {
  const ctx = await browser.newContext()
  // status: the kill switch's answer (null: 404, unanswered; 'hold': not answered until st.release(); 'abort': no HTTP
  // answer at all, as on a network that blocks the release channel; else a 200 body)
  const st = { ctx, base: T0, setAt: Date.now(), wa: [], attackerHits: [], auth: new Map(), page: null, status, held: [], dirHits: [] }
  st.release = () => { for (const r of st.held.splice(0)) r.fulfill({ status: 404, body: '' }).catch(() => {}) }
  await ctx.clock.install({ time: T0 })
  st.now = () => st.base + (Date.now() - st.setAt)
  st.setTime = async (t) => { st.base = t; st.setAt = Date.now(); await ctx.clock.setSystemTime(t) }
  st.dir = directoryStub({ accounts, credentials, key: { kid: 'dir-1', key: K.dir1.key }, now: st.now })
  const s = await signinSite(sEdit)
  // the library build served; a row may switch it (st.serve) to load what another build left behind
  st.serve = (d) => {
    st.libRules = parseHeaders(readFileSync(join(d, 'library/_headers'), 'utf8'))
    st.libHtml = readFileSync(join(d, 'library/index.html'))
  }
  st.serve(dist)

  await ctx.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
  await ctx.route('**/*', (route) => { refused.push(route.request().url()); return route.abort() })
  // the kill switch's one question per load (home/web/src/offline.ts): unanswered, so the library carries on
  await ctx.route(STATUS_URL, (route) => {
    statusAsked.push(route.request().url())
    if (st.status === 'hold') { st.held.push(route); return }
    if (st.status === 'abort') return route.abort()
    return st.status === null ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: st.status })
  })
  await ctx.route(`${HOME}/**`, (route) => {
    const p = new URL(route.request().url()).pathname
    if (p !== '/' && p !== '/index.html') return route.fulfill({ status: 404, body: '' })
    const headers = { 'content-type': 'text/html; charset=utf-8' }
    for (const r of st.libRules) if (r.pattern === p) for (const [k, v] of r.headers) headers[k.toLowerCase()] = v
    return route.fulfill({ status: 200, headers, body: st.libHtml })
  })
  await ctx.route(`${S}/**`, async (route) => {
    const res = await s(new Request(route.request().url(), { method: route.request().method() }))
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  await ctx.route(`${DIR}/**`, async (route) => {
    const r = route.request()
    st.dirHits.push(new URL(r.url()).pathname)
    st.dirFrom ??= []
    st.dirFrom.push((() => { try { return r.frame().page() } catch { return null } })())
    const a = await st.dir.handle({ method: r.method(), path: new URL(r.url()).pathname, origin: r.headers().origin, body: r.postData() })
    return route.fulfill({ status: a.status, headers: a.headers, body: a.body })
  })
  await ctx.route(`${ATTACKER}/**`, (route) => {
    st.attackerHits.push(route.request().url())
    return route.fulfill({ contentType: 'text/html', body: FORGE })
  })
  // every WebAuthn and Signal API call, from any page, recorded by origin (CDP-injected: no page policy applies)
  await ctx.exposeBinding('__waLog', ({ frame }, name) => { st.wa.push({ origin: new URL(frame.url()).origin, name }) })
  await ctx.addInitScript(() => {
    const log = (n) => { try { window.__waLog(n) } catch {} }
    const C = navigator.credentials
    if (C) for (const m of ['get', 'create', 'store']) { const f = C[m] && C[m].bind(C); if (f) C[m] = (...a) => { log('credentials.' + m); return f(...a) } }
    const P = window.PublicKeyCredential
    if (P) for (const m of ['signalAllAcceptedCredentials', 'signalUnknownCredential', 'signalCurrentUserDetails']) {
      const f = typeof P[m] === 'function' ? P[m].bind(P) : null
      P[m] = (a) => { log(m); return f ? f(a) : Promise.reject(new TypeError('absent')) }
    }
  })
  ctx.on('page', (p) => {
    st.auth.set(p, (async () => {
      const c = await ctx.newCDPSession(p)
      await c.send('WebAuthn.enable')
      const { authenticatorId } = await c.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
      await c.send('WebAuthn.addCredential', { authenticatorId, credential: { credentialId: CRED.toString('base64'), isResidentCredential: true, rpId: 'id.bento.page', privateKey: pk1Pkcs8, userHandle: Buffer.from('acct-alice').toString('base64'), signCount: 0 } })
    })().catch((e) => console.log('  cdp', e.message)))
  })
  await setAccount(st, account)
  st.page = await ctx.newPage()
  await st.page.goto(HOME + '/', settle ? {} : { waitUntil: 'domcontentloaded' })
  if (settle) await settled(st)
  return st
}
const close = (st) => st.ctx.close()

/** The sign-in host's own storage, as its pages leave it (page.evaluate is not bound by the page's policy). */
async function setAccount(st, a) {
  const p = await st.ctx.newPage()
  await p.goto(S + '/')
  await p.evaluate((x) => { if (x) localStorage.setItem('bento-id-account', x); else localStorage.removeItem('bento-id-account') }, a)
  await p.close()
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => undefined); if (v) return v; if (Date.now() - t > ms) return v; await sleep(50) } }
const box = (st) => st.page.evaluate(() => {
  const b = document.getElementById('id-box'), a = document.getElementById('id-act')
  return { ready: b.dataset.ready === '1', state: b.dataset.state || '', why: b.dataset.why || '', reason: b.dataset.reason || '', hidden: b.hidden,
    text: document.getElementById('id-text').textContent, act: a.hidden ? null : a.textContent, out: !document.getElementById('id-out').hidden }
})
const settled = (st, not = ['', 'working']) => until(async () => { const b = await box(st); return b.ready && !b.hidden && !not.includes(b.state) && b })
const reload = async (st) => { await st.page.reload(); return settled(st) }
const popState = (p) => p.evaluate(() => document.body.dataset.state).catch(() => 'closed')

/** Click the identity button; the popup reaches consent (or a refusal); approve unless told not to. */
async function ceremony(st, { approve = true, during } = {}) {
  const now = await box(st)
  if (now.act === null) return { pop: null, ps: 'no-button', label: null, box: now }
  const [pop] = await Promise.all([st.ctx.waitForEvent('page'), st.page.click('#id-act')])
  await st.auth.get(pop)
  await pop.waitForLoadState().catch(() => {})
  const ps = await until(async () => { const s = await popState(pop); return ['consent', 'refused', 'no-account'].includes(s) && s })
  let label = null
  if (ps === 'consent') label = await pop.locator('#label').innerText()
  if (during) await during(pop)
  else if (approve && ps === 'consent') await pop.click('#approve')
  const b = await settled(st)
  return { pop, ps, label, box: b }
}

/** What the library holds in IndexedDB, read in the page. */
const held = (st) => st.page.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('bento-id')
  r.onsuccess = () => {
    const db = r.result
    if (!db.objectStoreNames.contains('agent')) return res({ held: null, last: null, keys: [] })
    const t = db.transaction('agent')
    const s = t.objectStore('agent'), g = s.get('held'), l = s.get('last'), k = s.getAllKeys()
    t.oncomplete = async () => {
      const h = g.result
      const ex = async (key) => { try { await crypto.subtle.exportKey('pkcs8', key); return 'exported' } catch (e) { return e.name } }
      const jwk = async (key) => { try { await crypto.subtle.exportKey('jwk', key); return 'exported' } catch (e) { return e.name } }
      res({
        keys: k.result, last: l.result ?? null,
        held: h ? {
          address: h.address, label: h.label, Wpub: h.Wpub, kxPub: h.kxPub, cert: h.cert, signer: h.signer, assertion: h.assertion,
          watt: h.watt, wattSig: h.wattSig, ceremonyAt: h.ceremonyAt, expires: h.expires, roster: h.roster, pin: h.pin ?? null,
          W: { ext: h.W.privateKey.extractable, alg: h.W.privateKey.algorithm.name, curve: h.W.privateKey.algorithm.namedCurve, usages: h.W.privateKey.usages, pkcs8: await ex(h.W.privateKey), jwk: await jwk(h.W.privateKey) },
          kx: { ext: h.kx.privateKey.extractable, alg: h.kx.privateKey.algorithm.name, curve: h.kx.privateKey.algorithm.namedCurve, usages: h.kx.privateKey.usages, pkcs8: await ex(h.kx.privateKey), jwk: await jwk(h.kx.privateKey) },
        } : null,
      })
    }
  }
  r.onerror = () => res({ held: null, last: null, keys: [] })
}))

const homeWa = (st) => st.wa.filter((x) => x.origin === HOME)

// ---- the build that plants exportable keys, and the agent in node ----------------------------
let planting = null
const plantingBuild = () => (planting ??= build('planting', MUTANTS['keys-extractable'][1]))

const ESBUILD = process.env.ESBUILD || join(ROOT, 'slides/node_modules/.bin/esbuild')
let agentN = 0
/**
 * home/web/src/identity.ts, with `edits` applied in a copy beside the real src
 * (so its kernel imports resolve), bundled: for node (esm), or for a page
 * (an iife exposing the agent, the real IndexedDB store, and the kernel
 * builders a page needs to make a held record, as `window.B`).
 */
function bundleAgent(edits, page) {
  const copy = join(ROOT, `home/web/.identity-node-${process.pid}-${++agentN}`)
  cpSync(join(ROOT, 'home/web/src'), copy, { recursive: true })
  try {
    for (const e of edits ?? []) {
      const f = join(copy, e.file), t = readFileSync(f, 'utf8')
      if (t.split(e.from).length !== 2) throw new Error(`edit does not apply once in ${e.file}: ${e.from}`)
      writeFileSync(f, t.replace(e.from, () => e.to))
    }
    let entry = join(copy, 'identity.ts')
    if (page) {
      entry = join(copy, 'rig-page-entry.ts')
      writeFileSync(entry, `export { Agent, indexedStore } from './identity.ts'
export { buildDeviceCert, buildWren } from '../../../kernel/src/devices.ts'
export { b64uEnc, signStatement, sha256b64u } from '../../../kernel/src/statements.ts'\n`)
    }
    const out = join(tmp, `agent-${agentN}.${page ? 'js' : 'mjs'}`)
    const r = spawnSync(ESBUILD, [entry, '--bundle', `--format=${page ? 'iife' : 'esm'}`, ...(page ? ['--global-name=B'] : ['--platform=neutral']),
      '--log-level=error', `--define:__DIRECTORY_KEYS__=${JSON.stringify(PINNED)}`, `--outfile=${out}`], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`esbuild: ${r.stderr}`)
    return out
  } finally { rmSync(copy, { recursive: true, force: true }) }
}
const agentModule = async (edits) => import(bundleAgent(edits, false))

// ---- the real store: two pages of one browser context share its IndexedDB ------------------
// In each page: the agent, the real indexedStore, and helpers that make a held
// record through the stub (window.seed) and read the store back.
const PAGE_HELPERS = `
window.CLOCK = 0
window.net = async (url, init) => { const r = await window.__dir(new URL(url).pathname, ${JSON.stringify(HOME)}, init.body); return new Response(r.body, { status: r.status }) }
const raw = async (k) => B.b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k)))
window.seed = async () => {
  const W = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const kx = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const Wpub = await raw(W.publicKey), kxPub = await raw(kx.publicKey)
  const ch = JSON.parse((await window.__dir('/v1/web/challenge', ${JSON.stringify(S)}, JSON.stringify({ address: ${JSON.stringify(ADDRESS)} }))).body)
  const text = B.buildDeviceCert({ kind: 'wdev', devicePub: Wpub, consentPub: null, kx: kxPub, address: ${JSON.stringify(ADDRESS)}, rosHash: ch.rosHash, label: 'Chrome on macOS', via: 'passkey', ceremonyAt: ch.at, dirNonce: ch.nonce })
  const a = await window.__assert(text)
  const e = await window.__dir('/v1/web/enrol', ${JSON.stringify(S)}, JSON.stringify({ text, rq: ${JSON.stringify(HOME)}, assertion: { id: ${JSON.stringify(CRED.toString('base64url'))}, ...a } }))
  if (e.status !== 200) throw new Error('enrol ' + e.body)
  const nonce = JSON.parse((await window.__dir('/v1/home/challenge', ${JSON.stringify(HOME)}, JSON.stringify({ address: ${JSON.stringify(ADDRESS)} }))).body).nonce
  const wren = B.buildWren({ devicePub: Wpub, address: ${JSON.stringify(ADDRESS)}, challenge: nonce })
  const p = JSON.parse((await window.__dir('/v1/home/checkin', ${JSON.stringify(HOME)}, JSON.stringify({ wren, sig: await B.signStatement(W.privateKey, wren) }))).body)
  let from = 0
  for (let i = 0; i < p.roster.length; i++) if ((await B.sha256b64u(p.roster[i].ros)) === ch.rosHash) from = i
  // what a ceremony writes: unconditionally
  await B.indexedStore.put({ v: 1, address: ${JSON.stringify(ADDRESS)}, label: 'Chrome on macOS', W, kx, Wpub, kxPub, cert: text, signer: p.signer,
    assertion: p.assertion, watt: p.watt, wattSig: p.wattSig, ceremonyAt: ch.at, expires: window.CLOCK + 24 * 3600e3, roster: p.roster.slice(from), pin: ch.rosHash })
  return Wpub
}
window.stored = async () => { const r = await B.indexedStore.get(); return { W: r.held ? r.held.Wpub : null, last: r.last ? r.last.why : null } }
window.newAgent = async (store) => { window.agent = new B.Agent(store || B.indexedStore, window.net, () => window.CLOCK); return (await window.agent.load()).kind }
window.mem = () => window.agent.held ? window.agent.held.Wpub : null
`
/** One browser context, two pages (two tabs of the library), the agent bundled with `edits`. */
async function twoTabs(edits) {
  const src = readFileSync(bundleAgent(edits, true), 'utf8')
  const ctx = await browser.newContext()
  await ctx.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
  await ctx.route('**/*', (route) => { refused.push(route.request().url()); return route.abort() })
  await ctx.route(HOME + '/', (route) => route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>tab</title>' }))
  await ctx.exposeFunction('__dir', async (path, origin, body) => { const r = await raceDir.handle({ method: 'POST', path, origin, body }); return { status: r.status, body: r.body } })
  await ctx.exposeFunction('__assert', (text) => softAssertion('pk1', text, { origin: S }))
  const tab = async () => {
    const p = await ctx.newPage()
    await p.goto(HOME + '/')
    await p.addScriptTag({ content: src })
    await p.addScriptTag({ content: PAGE_HELPERS })
    await p.evaluate((c) => { window.CLOCK = c }, raceClock)
    return p
  }
  return { ctx, a: await tab(), b: await tab() }
}


// a directory and a clock of its own, for the node rows
let raceClock = T0 + HOUR
const raceDir = directoryStub({ accounts, credentials, key: { kid: 'dir-1', key: K.dir1.key }, now: () => raceClock })
const call = async (path, origin, body) => { const r = await raceDir.handle({ method: 'POST', path, origin, body: JSON.stringify(body) }); return { status: r.status, body: JSON.parse(r.body) } }
const rawPub = async (k) => b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k)))
/** A held record as a finished ceremony leaves it: enrolled through the stub's sign-in routes, its proof fetched by a check-in. */
async function heldRecord({ extractable = false } = {}) {
  const W = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, extractable, ['sign'])
  const kx = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const Wpub = await rawPub(W.publicKey), kxPub = await rawPub(kx.publicKey)
  const ch = (await call('/v1/web/challenge', S, { address: ADDRESS })).body
  const text = buildDeviceCert({ kind: 'wdev', devicePub: Wpub, consentPub: null, kx: kxPub, address: ADDRESS, rosHash: ch.rosHash, label: 'Chrome on macOS', via: 'passkey', ceremonyAt: ch.at, dirNonce: ch.nonce })
  const a = await softAssertion('pk1', text, { origin: S })
  const e = await call('/v1/web/enrol', S, { text, rq: HOME, assertion: { id: CRED.toString('base64url'), ...a } })
  if (e.status !== 200) throw new Error('enrol ' + JSON.stringify(e.body))
  const nonce = (await call('/v1/home/challenge', HOME, { address: ADDRESS })).body.nonce
  const wren = buildWren({ devicePub: Wpub, address: ADDRESS, challenge: nonce })
  const p = (await call('/v1/home/checkin', HOME, { wren, sig: await signStatement(W.privateKey, wren) })).body
  let from = 0
  for (let i = 0; i < p.roster.length; i++) if ((await sha256b64u(p.roster[i].ros)) === ch.rosHash) from = i
  return { v: 1, address: ADDRESS, label: 'Chrome on macOS', W, kx, Wpub, kxPub, cert: text, signer: p.signer, assertion: p.assertion,
    watt: p.watt, wattSig: p.wattSig, ceremonyAt: ch.at, expires: raceClock + 24 * HOUR, roster: p.roster.slice(from), pin: ch.rosHash }
}
/** A check-in by a held record's W straight to the stub, as a copy of the key would make it. */
async function checkinBy(h) {
  const nonce = (await call('/v1/home/challenge', HOME, { address: h.address })).body.nonce
  const wren = buildWren({ devicePub: h.Wpub, address: h.address, challenge: nonce ?? '' })
  return call('/v1/home/checkin', HOME, { wren, sig: await signStatement(h.W.privateKey, wren) })
}
/**
 * The sign-in host's window, for the agent in node: it says ready, takes the
 * one request, and answers as the host would (`enrolled`: enrolled through the
 * stub's web routes with the person's passkey), or `cancelled` / `failed`.
 * The agent listens on the global scope, as the page does on window.
 */
const messageBus = new EventTarget()
globalThis.addEventListener ??= messageBus.addEventListener.bind(messageBus)
globalThis.removeEventListener ??= messageBus.removeEventListener.bind(messageBus)
function fakeHost(answer) {
  const posted = []
  const emit = (win, data) => setImmediate(() => { const e = new Event('message'); Object.assign(e, { source: win, origin: S, data }); messageBus.dispatchEvent(e) })
  const win = {
    closed: false,
    postMessage: async (m, origin) => {
      posted.push({ m, origin })
      if (answer !== 'enrolled') return emit(win, { t: answer })
      const ch = (await call('/v1/web/challenge', S, { address: ADDRESS })).body
      const text = buildDeviceCert({ kind: 'wdev', devicePub: m.W, consentPub: null, kx: m.kx, address: ADDRESS, rosHash: ch.rosHash, label: m.label, via: 'passkey', ceremonyAt: ch.at, dirNonce: ch.nonce })
      const a = await softAssertion('pk1', text, { origin: S })
      const e = await call('/v1/web/enrol', S, { text, rq: HOME, assertion: { id: CRED.toString('base64url'), ...a } })
      emit(win, { t: 'enrolled', wdev: e.body.wdev, watt: e.body.watt })
    },
  }
  return { win, posted, ready: () => emit(win, { t: 'ready' }) }
}
/** An agent holding a fresh record, an in-memory store, and a network that fires `fire.hook` as the check-in answer is handed back. */
async function raceSetup(Agent) {
  raceClock = T0 + HOUR
  const fire = { hook: null, onPut: null, failPut: false }
  const store = memoryStore(fire)
  const h0 = await heldRecord()
  await store.put(h0)
  raceClock += HOUR   // so the check-in's countersign differs from the held one
  const net = async (url, init) => {
    const u = new URL(url), r = await raceDir.handle({ method: 'POST', path: u.pathname, origin: HOME, body: init.body })
    if (u.pathname === '/v1/home/checkin' && fire.hook) { const f = fire.hook; fire.hook = null; setImmediate(f) }
    return new Response(r.body, { status: r.status })
  }
  const agent = new Agent(store, net, () => raceClock)
  if ((await agent.load()).kind !== 'signed-in') throw new Error('the seeded record does not load')
  return { agent, store, h0, fire, net }
}
/**
 * The library's store as IndexedDB behaves: a write lands when it is asked
 * for (its transaction is queued first) but is reported a moment later, so
 * whatever runs in between sees the write done and the writer still waiting.
 * A write that names `expect` happens only over the record with that Wpub.
 */
function memoryStore(fire) {
  let rec = { held: null, last: null }
  const later = (v) => new Promise((r) => setTimeout(() => r(v), 5))
  const mine = (expect) => expect === undefined || rec.held?.Wpub === expect
  return {
    rec: () => rec,
    get: async () => rec,
    put: (h, expect) => {
      if (fire.failPut) return Promise.reject(new DOMException('quota', 'QuotaExceededError'))
      const ok = mine(expect)
      if (ok) rec = { held: h, last: null }
      const f = fire.onPut; fire.onPut = null
      if (f) f()
      return later(ok)
    },
    end: (l, expect) => { const ok = mine(expect); if (ok) rec = { held: null, last: l }; return later(ok) },
  }
}

// ---- the rows -------------------------------------------------------------------------------
// Each returns [[condition, message], ...]; a row holds when all of them do.
const ROWS = {
  async 'round trip: the sign-in host certifies a browser key, and the library verifies it with the kernel'(dist) {
    const st = await session(dist)
    const before = await box(st)
    const c = await ceremony(st)
    const h = await held(st)
    const enrol = st.dir.log.filter((x) => x.k === 'enrol'), checkins = st.dir.log.filter((x) => x.k === 'checkin')
    const out = [
      [before.state === 'none' && before.act === 'Sign in', `signed out at first, offering Sign in (${before.state}, ${before.act})`],
      [c.ps === 'consent', `the sign-in host shows its consent screen (${c.ps})`],
      [c.box.state === 'signed-in' && c.box.text.includes(`Signed in as ${ADDRESS} (passkey sign-in).`), `the library says who is signed in: "${c.box.text}"`],
      [!!h.held && h.held.address === ADDRESS && c.label === h.held.label && enrol[0]?.label === h.held.label, `the label the host showed and the directory logged is the one the library chose (${c.label})`],
      [enrol.length === 1 && enrol[0].os === S && enrol[0].rq === HOME && enrol[0].W === h.held?.Wpub && enrol[0].kx === h.held?.kxPub,
        `the directory enrolled exactly the library's W and kx, asked from ${HOME} through ${S}`],
      [checkins.length === 1 && checkins[0].W === h.held?.Wpub && checkins[0].pin === null, 'the library fetched its proof with a check-in signed by the new W, from setup (no pin yet)'],
    ]
    if (h.held) {
      // the same verdict outside the page: the kernel's verifiers over what the library keeps
      const now = st.now()
      const opts = { directoryKeys: PINNED, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now }
      const chain = await verifyRosterChain(h.held.roster, { ...opts, pinned: h.held.pin })
      const dv = chain.ok ? await verifyDevice({ cert: h.held.cert, signer: h.held.signer, assertion: h.held.assertion, watt: h.held.watt, wattSig: h.held.wattSig }, { ...opts, roster: chain.value }) : chain
      out.push([dv.ok && dv.value.tier === 'passkey' && dv.value.cert.devicePub === h.held.Wpub && h.held.pin === dv.value.cert.rosHash,
        `what the library keeps verifies under the kernel (roster from its pin, certificate, countersign), tier passkey (${dv.ok ? dv.value.tier : dv.reason})`])
      out.push([h.held.expires === dv.value?.watt.expires && h.held.expires - st.now() <= 24 * HOUR, 'its countersign lasts at most 24 hours'])
    }
    await close(st)
    return out
  },

  async 'W and kx are non-extractable'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const h = (await held(st)).held
    await close(st)
    if (!h) return [[false, 'nothing was held']]
    return [
      [h.W.ext === false && h.W.alg === 'ECDSA' && h.W.curve === 'P-256' && h.W.usages.join() === 'sign', `W: ECDSA P-256, sign only, extractable ${h.W.ext}`],
      [h.kx.ext === false && h.kx.alg === 'ECDH' && h.kx.curve === 'P-256' && h.kx.usages.join() === 'deriveBits', `kx: ECDH P-256, deriveBits only, extractable ${h.kx.ext}`],
      [h.W.pkcs8 === 'InvalidAccessError' && h.W.jwk === 'InvalidAccessError' && h.kx.pkcs8 === 'InvalidAccessError' && h.kx.jwk === 'InvalidAccessError',
        `exporting either private key fails (${h.W.pkcs8}, ${h.W.jwk}, ${h.kx.pkcs8}, ${h.kx.jwk})`],
    ]
  },

  async 'the library runs no WebAuthn and never calls the Signal API'(dist) {
    const st = await session(dist)
    await ceremony(st)
    await st.page.click('#id-out')
    const after = await settled(st, ['', 'working', 'signed-in'])
    const h = await held(st)
    const lib = readFileSync(join(dist, 'library/index.html'), 'utf8')
    const named = ['navigator.credentials', 'credentials.get', 'credentials.create', 'PublicKeyCredential', 'signalAllAcceptedCredentials', 'signalUnknownCredential', 'signalCurrentUserDetails'].filter((n) => lib.includes(n))
    const sCalls = st.wa.filter((x) => x.origin === S).map((x) => x.name)
    await close(st)
    return [
      [sCalls.includes('credentials.get'), `positive control: the sign-in host's own passkey call is seen (${sCalls})`],
      [homeWa(st).length === 0, `the library made no WebAuthn or Signal API call through sign-in and sign-out (${JSON.stringify(homeWa(st))})`],
      [named.length === 0, `the built library names no WebAuthn or Signal API (${named})`],
      [after.state === 'none' && !h.held && !h.last, `sign out forgets this browser's sign-in, and only that (${after.state})`],
    ]
  },

  async 'every ceremony makes fresh keys, and the old ones are gone'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const one = (await held(st)).held
    await st.setTime(T0 + 6 * DAY + HOUR)
    const b = await reload(st)
    const c = await ceremony(st)
    const h = await held(st)
    const two = h.held
    const enrol = st.dir.log.filter((x) => x.k === 'enrol')
    await close(st)
    return [
      [b.state === 'confirm' && c.box.state === 'signed-in' && !!one && !!two, `"Confirm it's you" ran a second ceremony (${b.state} → ${c.box.state})`],
      [!!two && two.Wpub !== one?.Wpub && two.kxPub !== one?.kxPub, 'the second certificate is for a new W and a new kx'],
      [enrol.length === 2 && enrol[0].W !== enrol[1].W && enrol[0].kx !== enrol[1].kx, 'the directory enrolled two different keys'],
      [h.keys.length === 1 && h.keys[0] === 'held' && two?.ceremonyAt > one?.ceremonyAt, `one record is kept, the new one (${h.keys})`],
    ]
  },

  async 'the countersign is renewed by a check-in signed by W'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const one = (await held(st)).held
    await st.setTime(T0 + 20 * HOUR)
    const b = await reload(st)
    const two = (await held(st)).held
    const last = st.dir.log.filter((x) => x.k === 'checkin').at(-1)
    await close(st)
    return [
      [b.state === 'signed-in', `still signed in after 20 hours (${b.state})`],
      [!!two && two.expires >= T0 + 43 * HOUR && two.expires > (one?.expires ?? Infinity), `a fresh countersign: expires +${two ? ((two.expires - T0) / HOUR).toFixed(1) : '?'} h from the ceremony`],
      [!!last && last.W === one?.Wpub && last.pin === one?.pin && last.at >= T0 + 20 * HOUR, 'the check-in was signed by W and read the roster from the pinned head'],
    ]
  },

  async "a day before the 7-day cap the library asks \"Confirm it's you\""(dist) {
    const st = await session(dist)
    await ceremony(st)
    const cer = (await held(st)).held?.ceremonyAt ?? T0
    await st.setTime(cer + 5 * DAY + 22 * HOUR)
    const early = await reload(st)
    await st.setTime(cer + 6 * DAY + HOUR)
    const late = await reload(st)
    await close(st)
    return [
      [early.state === 'signed-in' && early.act === null, `more than a day before the cap: signed in, nothing asked (${early.state})`],
      [late.state === 'confirm' && late.act === 'Confirm it’s you' && /This sign-in ends .*: confirm it’s you to keep it\./.test(late.text), `inside the last day: "${late.text}" [${late.act}]`],
    ]
  },

  async 'past the 7-day cap the sign-in ends'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const cer = (await held(st)).held?.ceremonyAt ?? T0
    await st.setTime(cer + CEREMONY_CAP_MS + HOUR)
    const b = await reload(st)
    const refusedCap = st.dir.log.filter((x) => x.k === 'checkin').length >= 2
    await close(st)
    return [
      [b.state === 'ended' && b.why === 'expired' && b.act === 'Confirm it’s you', `ended, offering "Confirm it's you": "${b.text}"`],
      [refusedCap, 'the check-in was tried and the directory refused it past the cap'],
    ]
  },

  async 'an incident record covering the ceremony ends the sign-in; an earlier one does not'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const cer = (await held(st)).held?.ceremonyAt ?? T0
    st.dir.incidents.push({ id: 'old', from: cer - 10 * DAY, to: cer - HOUR })
    const kept = await reload(st)
    const keptHeld = !!(await held(st)).held
    st.dir.incidents.push({ id: 'now', from: cer - HOUR, to: cer + HOUR })
    const ended = await reload(st)
    const h = await held(st)
    // a new ceremony inside the window is refused too; after it, allowed
    st.dir.incidents.length = 0
    st.dir.incidents.push({ id: 'now', from: cer - HOUR, to: st.now() + HOUR })
    const inside = await ceremony(st)
    await st.setTime(st.now() + 2 * HOUR)
    const after = await ceremony(st)
    await close(st)
    return [
      [kept.state === 'signed-in' && keptHeld, `an incident that closed before this ceremony changes nothing (${kept.state})`],
      [ended.state === 'ended' && ended.why === 'incident' && !h.held && h.last?.why === 'incident', `one that covers it deletes the keys: "${ended.text}"`],
      [inside.box.state !== 'signed-in' && inside.box.reason === 'incident', `no sign-in while an incident covers it (${inside.box.reason})`],
      [after.box.state === 'signed-in', `after the window a new ceremony signs in (${after.box.state})`],
    ]
  },

  async 'a key the directory revoked ends the sign-in'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const W = (await held(st)).held?.Wpub
    st.dir.revoked.add(W)
    const b = await reload(st)
    const h = await held(st)
    await close(st)
    return [[b.state === 'ended' && b.why === 'revoked' && !h.held, `ended and the keys deleted: "${b.text}"`]]
  },

  async 'only the sign-in host, in the window the library opened, is heard'(dist) {
    const st = await session(dist)
    const r = await ceremony(st, {
      during: async (pop) => {
        // the sign-in window goes to another site, which posts "cancelled" and "failed" to the library
        await pop.evaluate((u) => { location.href = u }, ATTACKER + '/forge').catch(() => {})
        await until(async () => st.attackerHits.length > 0, 4000)
        await sleep(1200)
        st.mid = await box(st)
        await pop.close()
      },
    })
    await close(st)
    return [
      [st.attackerHits.length > 0, 'positive control: the forged page loaded in the sign-in window'],
      [st.mid?.state === 'working' && st.mid?.reason === '', `the forged messages changed nothing (${st.mid?.state}, ${st.mid?.reason || 'no reason'})`],
      [r.box.state === 'none' && r.box.reason === 'closed', `closing the window ends the attempt (${r.box.reason})`],
    ]
  },

  async "\"Confirm it's you\" never switches accounts"(dist) {
    const st = await session(dist)
    await ceremony(st)
    const one = (await held(st)).held
    await st.setTime(T0 + 6 * DAY + HOUR)
    await reload(st)
    await setAccount(st, BOB)
    const c = await ceremony(st)
    const two = (await held(st)).held
    await close(st)
    return [
      [st.dir.log.some((x) => x.k === 'enrol' && x.address === BOB), "positive control: the sign-in host certified a key for bob's account"],
      [c.box.reason === 'account' && c.box.text.includes(`Signed in as ${ADDRESS}`) && two?.Wpub === one?.Wpub, `refused, still ${ADDRESS} with the same keys: "${c.box.text}"`],
    ]
  },

  async 'a certificate is accepted only for the keys the library sent'(dist) {
    const st = await session(dist, { sEdit: S_SWAP_KX })
    const c = await ceremony(st)
    const h = await held(st)
    const e = st.dir.log.find((x) => x.k === 'enrol')
    await close(st)
    return [
      [e?.kx === EVIL_KX, 'positive control: the directory certified the substituted key-agreement key'],
      [c.box.state === 'none' && c.box.reason === 'not-ours' && !h.held, `refused, nothing kept (${c.box.reason})`],
    ]
  },

  async 'a countersign longer than 24 hours is refused (kernel verifyDevice)'(dist) {
    const st = await session(dist)
    st.dir.hostile.watt48h = true
    const c = await ceremony(st)
    const h = await held(st)
    await close(st)
    return [[c.box.state === 'none' && c.box.reason === 'device-watt-lifetime' && !h.held, `refused, nothing kept (${c.box.reason})`]]
  },

  async 'a roster countersigned by a key the build does not pin is refused, whatever the answer offers'(dist) {
    const st = await session(dist)
    st.dir.hostile.rogue = ROGUE
    const c = await ceremony(st)
    const h = await held(st)
    await close(st)
    return [[c.box.state === 'none' && /^roster-/.test(c.box.reason) && !h.held, `refused, nothing kept (${c.box.reason})`]]
  },

  async 'a key a build left exportable is dropped on load'(dist) {
    // another build of the library (a hostile deploy, or a bug) made the keys exportable and signed in;
    // the build under test then loads what it left in IndexedDB
    const st = await session(plantingBuild())
    const c = await ceremony(st)
    const planted = (await held(st)).held
    st.serve(dist)
    const b = await reload(st)
    const h = await held(st)
    await close(st)
    return [
      [c.box.state === 'signed-in' && planted?.W.ext === true && planted?.W.pkcs8 === 'exported',
        `positive control: the other build signed in with a key that exports (${c.box.state}, ${planted?.W.pkcs8})`],
      [b.state === 'ended' && b.why === 'invalid' && !h.held && h.last?.why === 'invalid', `dropped on load: "${b.text}"`],
    ]
  },

  async 'a check-in in flight never writes back a sign-in that was signed out or replaced'(dist, edits) {
    // node: the agent from home/web/src (with the mutant's edits, if any) against the stub; the event lands
    // while checkIn awaits its verify, after the network answered
    const { Agent } = await agentModule(edits)
    const out = []
    for (const variant of ['control', 'sign-out', 'newer record', 'sign-out in the write']) {
      const n = { right: 0, wrong: 0 }
      for (let i = 0; i < 5; i++) {
        const { agent, store, h0, fire } = await raceSetup(Agent)
        const h1 = variant === 'newer record' ? await heldRecord(raceDir) : null
        if (variant === 'sign-out') fire.hook = () => { void agent.signOut() }
        // what signIn's last step does
        if (variant === 'newer record') fire.hook = () => { void store.put(h1).then(() => { agent['held'] = h1 }) }
        // lands after the renewal is written and before the write is reported
        if (variant === 'sign-out in the write') fire.onPut = () => { void agent.signOut() }
        await agent.checkIn()
        await sleep(30)
        const rec = store.rec().held, mem = agent['held']
        const right = variant === 'control' ? rec?.Wpub === h0.Wpub && mem?.Wpub === h0.Wpub && rec.watt !== h0.watt
          : variant === 'sign-out' || variant === 'sign-out in the write' ? !rec && !mem
          : rec?.Wpub === h1.Wpub && mem === h1
        right ? n.right++ : n.wrong++
      }
      out.push([n.wrong === 0, `${variant}${variant === 'control' ? ' (nothing lands: the check-in writes its renewal)' : (variant === 'sign-out in the write' ? ' (the renewal written, not yet reported): ' : ' lands mid check-in: ') + (variant === 'newer record' ? 'the newer record stays' : 'nothing comes back')} (${n.right}/5)`])
    }
    return out
  },

  async 'two tabs: a check-in writes only over the record it renewed'(dist, edits) {
    // node: two agents on one store, as two tabs of the library share IndexedDB
    const { Agent } = await agentModule(edits)
    const out = []
    for (const variant of ['B signs out', 'B signs in anew', 'B signs in anew, A\'s old key is revoked']) {
      const n = { right: 0, wrong: 0 }
      for (let i = 0; i < 3; i++) {
        const { agent: A, store, h0, net } = await raceSetup(Agent)
        const B = new Agent(store, net, () => raceClock)
        await B.load()
        let h1 = null
        if (variant === 'B signs out') await B.signOut()
        else {
          h1 = await heldRecord()
          await store.put(h1)                     // what a ceremony in tab B writes
          await B.load()
          if (variant.endsWith('revoked')) raceDir.revoked.add(h0.Wpub)
        }
        const s = await A.checkIn()
        const rec = store.rec().held
        const right = variant === 'B signs out' ? !rec && s.kind === 'none' && !A['held']
          : rec?.Wpub === h1.Wpub && A['held']?.Wpub === h1.Wpub
        right ? n.right++ : n.wrong++
      }
      out.push([n.wrong === 0, `${variant}, then A checks in: ${variant === 'B signs out' ? 'nothing comes back, A shows signed out' : "B's sign-in stays, and A takes it"} (${n.right}/3)`])
    }
    return out
  },

  async 'a store that fails never stops the check-in'(dist, edits) {
    const { Agent } = await agentModule(edits)
    const { agent, fire } = await raceSetup(Agent)
    fire.failPut = true
    let s, err = null
    try { s = await agent.checkIn() } catch (e) { err = e.name }
    return [[err === null && s?.kind === 'signed-in', `checkIn resolves, still signed in (${err ?? s?.kind})`]]
  },

  async "two tabs on the browser's real IndexedDB: only the record a write was made from is replaced"(dist, edits) {
    // the shipped store (indexedStore: the read and the write in one transaction), not a model of it
    const out = []
    const at = async (tabs, t) => { raceClock = t; for (const p of [tabs.a, tabs.b]) await p.evaluate((c) => { window.CLOCK = c }, t) }
    for (const variant of ['B signs out', 'B signs in anew', "A's load ends a bad record as B signs in"]) {
      const n = { right: 0, wrong: 0 }
      let seen = ''
      for (let i = 0; i < 2; i++) {
        const tabs = await twoTabs(edits)
        const { a, b } = tabs
        await at(tabs, T0 + HOUR)
        let wB = null, r
        if (variant === "A's load ends a bad record as B signs in") {
          // A reads a record that fails its check; B's new sign-in lands between A's read and A's end
          await a.evaluate(async () => { await window.seed(); const S = B.indexedStore, g = await S.get(); await S.put({ ...g.held, cert: g.held.cert + 'x' }) })
          await at(tabs, T0 + 2 * HOUR)
          await a.exposeFunction('__bSeed', () => b.evaluate(() => window.seed()))
          r = await a.evaluate(async () => {
            const S = B.indexedStore
            let first = true
            const store = { put: S.put, end: S.end, get: async () => { const g = await S.get(); if (first) { first = false; window.wB = await window.__bSeed() } return g } }
            const k = await window.newAgent(store)
            const st = await window.stored()
            return { status: k, mem: window.mem(), W: st.W, last: st.last, wB: window.wB }
          })
          wB = r.wB
        } else {
          await a.evaluate(() => window.seed())
          await at(tabs, T0 + 2 * HOUR)
          await a.evaluate(() => window.newAgent()); await b.evaluate(() => window.newAgent())
          if (variant === 'B signs out') await b.evaluate(() => window.agent.signOut())
          else wB = await b.evaluate(async () => { const w = await window.seed(); await window.newAgent(); return w })
          r = await a.evaluate(async () => {
            const s = await window.agent.checkIn()
            const st = await window.stored()
            return { status: s.kind, mem: window.mem(), W: st.W, last: st.last }
          })
        }
        const right = variant === 'B signs out' ? r.W === null && r.mem === null && r.status === 'none'
          : r.W === wB && r.mem === wB && r.status === 'signed-in' && r.last === null
        right ? n.right++ : n.wrong++
        seen = `A ${r.status}, store ${r.W === null ? 'empty' : r.W === wB ? "B's" : 'another key'}`
        await tabs.ctx.close()
      }
      out.push([n.wrong === 0, `${variant}: ${variant === 'B signs out' ? 'the store stays empty and A shows signed out' : "B's sign-in stays and A takes it"} (${n.right}/2; last: ${seen})`])
    }
    return out
  },

  // ---- the kill switch gates bento/id (security ruling 954, C6) ----------------------------------
  async 'a build the kill switch stops shows no sign-in line and checks in with no one'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const checkins = () => st.dirHits.filter((p) => p === '/v1/home/checkin').length
    // positive control: under an unanswered status (404) a reload checks in
    let n = checkins()
    const live = await reload(st)
    const control = checkins() - n
    const build = await st.page.evaluate(() => document.documentElement.getAttribute('data-bento-build'))
    // while the status has not answered: nothing of bento/id runs
    st.status = 'hold'
    n = st.dirHits.length
    await st.page.reload({ waitUntil: 'domcontentloaded' })
    await sleep(1500)
    const pending = await st.page.evaluate(() => ({ status: document.documentElement.getAttribute('data-bento-status'), hidden: document.getElementById('id-box').hidden }))
    pending.hits = st.dirHits.length - n
    st.status = null
    st.release()
    const resumed = await settled(st)
    // a status the library cannot trust (a 200 that is not a signed envelope): it stops, fail closed
    st.status = 'not a signed envelope'
    n = st.dirHits.length
    await st.page.reload()
    const refused = await until(() => st.page.evaluate(() => document.documentElement.getAttribute('data-bento-status') === 'refused' && document.body.classList.contains('stopped')))
    await sleep(1500)
    const r1 = { box: await box(st), hits: st.dirHits.length - n }
    // a build this browser saw withdrawn, served again while the status cannot be fetched: stops without asking
    st.status = null
    await st.page.evaluate((b) => localStorage.setItem('bento-home-withdrawn', JSON.stringify([b])), build)
    n = st.dirHits.length
    await st.page.reload()
    const withdrawn = await until(() => st.page.evaluate(() => document.documentElement.getAttribute('data-bento-status') === 'withdrawn'))
    await sleep(1500)
    const r2 = { box: await box(st), hits: st.dirHits.length - n }
    const h = await held(st)
    await close(st)
    return [
      [live.state === 'signed-in' && control === 1, `positive control: with the status unanswered the library runs bento/id and checks in on load (${live.state}, ${control} check-in)`],
      [pending.status === 'checking' && pending.hidden && pending.hits === 0 && resumed?.state === 'signed-in',
        `while the status is unanswered, no sign-in line and 0 requests to the directory; once it answers, bento/id runs (${pending.status}, hidden ${pending.hidden}, ${pending.hits} requests, then ${resumed?.state})`],
      [refused && r1.box.hidden && r1.hits === 0, `an untrusted status: the page stops, the sign-in line stays hidden, 0 requests to the directory (${refused ? 'stopped' : 'NOT stopped'}, hidden ${r1.box.hidden}, ${r1.hits} requests)`],
      [withdrawn && r2.box.hidden && r2.hits === 0, `a build seen withdrawn: stopped, hidden, 0 requests to the directory (${withdrawn ? 'stopped' : 'NOT stopped'}, hidden ${r2.box.hidden}, ${r2.hits} requests)`],
      [!!h.held && h.held.address === ADDRESS, "the keys survive a withdrawal (withdrawal is about code; deleting them would be data loss)"],
    ]
  },

  async 'a stop in one tab stops bento/id in every other tab of the same build'(dist) {
    const out = []
    for (const stop of [false, 'refused', 'withdrawn']) {
      const st = await session(dist)
      await ceremony(st)
      const checkins = () => st.dirHits.filter((p) => p === '/v1/home/checkin').length
      const build = await st.page.evaluate(() => document.documentElement.getAttribute('data-bento-build'))
      // tab 2 opens the same build and (or not) finds it untrusted, or withdrawn by a signed status
      if (stop === 'refused') st.status = 'not a signed envelope'
      if (stop === 'withdrawn') st.status = await signedStatus([build])
      const two = await st.ctx.newPage()
      await two.goto(HOME + '/')
      const t0 = Date.now()
      const seen2 = []
      const twoStopped = await until(() => two.evaluate(() => document.documentElement.getAttribute('data-bento-status')).then((v) => { seen2.push(v); return v === (stop || 'unreachable') }))
      if (!twoStopped) console.log('  note  tab 2 status seen:', seen2.slice(0, 3), seen2.length, seen2.at(-1))
      const oneHidden = await until(() => st.page.evaluate(() => document.getElementById('id-box').hidden), 1000)
      const ms = Date.now() - t0
      const oneStatus = await st.page.evaluate(() => [document.documentElement.getAttribute('data-bento-status'), document.body.classList.contains('stopped')])
      await sleep(300)
      const n = checkins()
      await st.ctx.clock.fastForward(HOUR + 60_000)
      await sleep(1500)
      const hourly = checkins() - n
      const twoStatus = await two.evaluate(() => document.documentElement.getAttribute('data-bento-status')).catch((e) => e.message.slice(0, 60))
      await close(st)
      if (stop) {
        out.push([twoStopped && !!oneHidden && oneStatus[0] === stop && oneStatus[1], `tab 2 stops (${stop === 'refused' ? 'untrusted status' : 'its build withdrawn by a signed status'}), and tab 1 stops too, its sign-in line hidden within 1 s (${twoStopped}, tab 1 ${oneStatus.join('/')}, ${oneHidden ? ms + ' ms' : 'still shown'})`])
        out.push([hourly === 0, `${stop}: tab 1 makes no hourly check-in after the stop (${hourly})`])
      } else {
        out.push([twoStopped && !oneHidden && oneStatus[0] !== 'refused' && hourly >= 1, `positive control: when tab 2 does not stop, tab 1 runs on and the tabs check in on the hour (tab 2 ${twoStatus}, tab 1 ${oneStatus.join('/')} hidden ${oneHidden}, ${hourly} check-ins)`])
      }
    }
    return out
  },

  async 'a stop names its build: another build\'s stop is ignored, and a stop during the check holds'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const checkins = () => st.dirHits.filter((p) => p === '/v1/home/checkin').length
    const build = await st.page.evaluate(() => document.documentElement.getAttribute('data-bento-build'))
    const other = build.replace(/^./, (c) => (c === '0' ? '1' : '0'))
    // the stop message exactly as offline.ts posts it, from another page of this origin
    const post = (msg) => st.page.evaluate((m) => { const c = new BroadcastChannel('bento-home-stop'); c.postMessage(m); c.close() }, msg)
    // a stop for ANOTHER build: ignored, and this build is not recorded as withdrawn
    await post({ t: 'stop', build: other, status: 'withdrawn' })
    await sleep(500)
    const after = await st.page.evaluate(() => ({ status: document.documentElement.getAttribute('data-bento-status'), stopped: document.body.classList.contains('stopped'), hidden: document.getElementById('id-box').hidden, gone: localStorage.getItem('bento-home-withdrawn') }))
    const n = checkins()
    await st.ctx.clock.fastForward(HOUR + 60_000)
    const hourly = await until(async () => checkins() - n >= 1 && checkins() - n, 3000)
    // positive control: the same message naming THIS build stops it, and records it withdrawn
    await post({ t: 'stop', build, status: 'withdrawn' })
    const own = await until(() => st.page.evaluate(() => document.documentElement.getAttribute('data-bento-status') === 'withdrawn' && document.getElementById('id-box').hidden && localStorage.getItem('bento-home-withdrawn')), 2000)
    await close(st)
    // a stop that arrives while a tab is still checking its status: the tab stays stopped when the status then answers
    const s2 = await session(dist)
    const b2 = await s2.page.evaluate(() => document.documentElement.getAttribute('data-bento-build'))
    s2.status = 'hold'
    const two = await s2.ctx.newPage()
    await two.goto(HOME + '/', { waitUntil: 'domcontentloaded' })
    const checking = await until(() => two.evaluate(() => document.documentElement.getAttribute('data-bento-status') === 'checking'), 3000)
    await s2.page.evaluate((m) => { const c = new BroadcastChannel('bento-home-stop'); c.postMessage(m); c.close() }, { t: 'stop', build: b2, status: 'refused' })
    await until(() => two.evaluate(() => document.body.classList.contains('stopped')), 2000)
    const hits = s2.dirHits.length
    s2.status = null
    s2.release()
    await sleep(1500)
    const late = await two.evaluate(() => ({ status: document.documentElement.getAttribute('data-bento-status'), sw: document.documentElement.getAttribute('data-bento-sw'), stopped: document.body.classList.contains('stopped'), hidden: document.getElementById('id-box').hidden }))
    const lateHits = s2.dirHits.length - hits
    await close(s2)
    return [
      [after.status === 'unreachable' && !after.stopped && !after.hidden && after.gone === null, `a stop naming another build is ignored: still running, line shown, nothing recorded withdrawn (${after.status}, stopped ${after.stopped}, hidden ${after.hidden}, recorded ${after.gone})`],
      [hourly === 1, `and the tab still checks in on the hour (${hourly || 0})`],
      [!!own && JSON.parse(own).includes(build), `positive control: the same stop naming this build stops it and records it withdrawn (${own ? 'stopped' : 'NOT stopped'})`],
      [!!checking && late.stopped && late.status === 'refused' && late.sw === null && late.hidden && lateHits === 0,
        `a stop that arrives while the tab is checking holds once the status answers: no worker registered, no bento/id (${checking ? 'was checking' : 'never checking'}, ${late.status}, worker ${late.sw}, stopped ${late.stopped}, ${lateHits} requests)`],
    ]
  },

  async 'an open tab asks the status again before every hourly check-in'(dist) {
    const out = []
    for (const turn of ['withdrawn', 'refused', 'blocked']) {
      const st = await session(dist)
      await ceremony(st)
      const checkins = () => st.dirHits.filter((p) => p === '/v1/home/checkin').length
      const asked = () => statusAsked.length
      const build = await st.page.evaluate(() => document.documentElement.getAttribute('data-bento-build'))
      const two = await st.ctx.newPage()
      await two.goto(HOME + '/')
      await until(() => two.evaluate(() => document.getElementById('id-box').dataset.ready === '1'))
      await sleep(300)
      // positive control: an hour with the status answering as at load, both tabs check in, each asking the status first
      let n = checkins(), a = asked()
      await st.ctx.clock.fastForward(HOUR + 60_000)
      const control = await until(async () => checkins() - n >= 2 && checkins() - n, 3000)
      const controlAsked = asked() - a
      // the status turns while both tabs stay open (no reload, no new tab)
      st.status = turn === 'withdrawn' ? await signedStatus([build]) : turn === 'refused' ? 'not a signed envelope' : 'abort'
      await sleep(300)
      n = checkins(); a = asked()
      await st.ctx.clock.fastForward(HOUR)
      await sleep(1500)
      const hourly = checkins() - n
      const turnAsked = asked() - a
      const tabs = await Promise.all([st.page, two].map((p) => p.evaluate(() => [document.documentElement.getAttribute('data-bento-status'), document.getElementById('id-box').hidden]).catch((e) => [e.message.slice(0, 40), null])))
      if (turn === 'blocked') {
        // the release channel answers again: the next hour checks in again (the block skips, it never ends the sign-in)
        st.status = null
        n = checkins()
        await st.ctx.clock.fastForward(HOUR)
        const back = await until(async () => checkins() - n >= 1 && checkins() - n, 3000)
        // a load while the release channel gives no answer: bento/id shows what it holds but checks in with no one
        st.status = 'abort'
        n = checkins()
        await st.page.reload()
        const shown = await settled(st)
        await sleep(500)
        const onLoad = checkins() - n
        await close(st)
        out.push([control === 2 && controlAsked >= 2, `blocked: positive control, an hour with the status answering: both tabs ask it and check in (${control || 0} check-ins, ${controlAsked} status requests)`])
        out.push([hourly === 0 && turnAsked >= 1 && tabs.every(([s, h]) => s === 'unreachable' && h === false), `blocked: the release channel gives no answer, so that hour neither tab checks in; both stay signed in (${hourly} check-ins, ${turnAsked} status requests, ${tabs.map((x) => x.join('/')).join(', ')})`])
        out.push([back >= 1, `blocked: once it answers again, the next hour checks in (${back || 0})`])
        out.push([shown?.state === 'signed-in' && onLoad === 0, `blocked: a load with no answer from the release channel shows the sign-in and makes no check-in (${shown?.state}, ${onLoad})`])
      } else {
        await close(st)
        out.push([control === 2 && controlAsked >= 2, `${turn}: positive control, an hour before the status turns: both tabs ask it and check in (${control || 0} check-ins, ${controlAsked} status requests)`])
        out.push([hourly === 0 && turnAsked >= 1 && tabs.every(([s, h]) => s === turn && h === true),
          `${turn} while both tabs are open: the next hour asks the status, both tabs stop, 0 check-ins (${hourly} check-ins, ${turnAsked} status requests, ${tabs.map((x) => x.join('/')).join(', ')})`])
      }
    }
    return out
  },

  async 'a new sign-in in another tab shows here at once'(dist) {
    const st = await session(dist)
    const before = await box(st)
    const b = await st.ctx.newPage()
    await b.goto(HOME + '/')
    await until(() => b.evaluate(() => document.getElementById('id-box').dataset.ready === '1'))
    const got = await ceremony({ ...st, page: b })
    const t0 = Date.now()
    const aIn = await until(async () => { const x = await box(st); return x.state === 'signed-in' && x }, 1000)
    const ms = Date.now() - t0
    await close(st)
    return [
      [before.state === 'none' && got.box?.state === 'signed-in', `positive control: tab A starts signed out and tab B signs in (${before.state}, B ${got.box?.state})`],
      [!!aIn && aIn.text.includes(ADDRESS), `tab A shows the new sign-in within 1 s, without a reload or a check-in of its own (${aIn ? ms + ' ms' : 'still ' + (await Promise.resolve('signed out'))})`],
    ]
  },

  async "the worker's Trusted Types policy is made at startup, before the status answers"(dist) {
    const st = await session(dist, { status: 'hold', settle: false })
    await until(() => st.page.evaluate(() => document.documentElement.getAttribute('data-bento-status') === 'checking'))
    const r = await st.page.evaluate(() => {
      const status = document.documentElement.getAttribute('data-bento-status')
      try { trustedTypes.createPolicy('bento-sw', { createScriptURL: (u) => u }); return { status, take: 'created' } } catch (e) { return { status, take: e.name } }
    })
    const boxWhileChecking = await st.page.evaluate(() => document.getElementById('id-box').hidden)
    st.release()
    const after = await until(() => st.page.evaluate(() => { const v = document.documentElement.getAttribute('data-bento-status'); return v !== 'checking' && v }), 3000)
    const shown = await settled(st)
    await close(st)
    return [
      [r.status === 'checking', `positive control: the status had not answered yet (${r.status})`],
      [r.take === 'TypeError', `code that runs while the status is pending cannot take the name bento-sw (${r.take})`],
      [boxWhileChecking, 'bento/id shows nothing while the kill switch has not answered'],
      [after === 'unreachable', `the held status then answers (404: unreachable) (${after})`],
      [!!shown && shown.state === 'none', `and only then does bento/id start (${shown?.state})`],
    ]
  },

  async 'another tab signing out shows here at once, with no check-in'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const b = await st.ctx.newPage()
    await b.goto(HOME + '/')
    const bIn = await until(async () => { const x = await b.evaluate(() => [document.getElementById('id-box').dataset.ready, document.getElementById('id-box').dataset.state]); return x[0] === '1' && x[1] })
    await sleep(300)
    const W0 = (await held(st)).held?.Wpub
    const n = st.dirHits.length, n0 = st.dir.log.length
    await b.click('#id-out')
    const t0 = Date.now()
    const aNone = await until(async () => (await box(st)).state === 'none', 1000)
    const ms = Date.now() - t0
    // since #978 a sign-out retires the old key at the directory (/v1/home/retire and its
    // challenge): that is the sign-out's own request, not a check-in; anything else is a FAIL
    await sleep(200)   // the retirement is not waited for: let it land before counting
    const between = st.dirHits.slice(n)
    const hits = between.filter((p) => !p.startsWith('/v1/home/retire')).length
    const fromA = st.dirFrom.slice(n).filter((pg) => pg !== b).length
    const rets = st.dir.log.slice(n0).filter((x) => x.k === 'retire')
    const h = await held(st)
    await close(st)
    return [
      [bIn === 'signed-in', `positive control: tab B opens signed in (${bIn})`],
      [!!aNone, `tab B signs out, and tab A shows signed out within 1 s (${aNone ? ms + ' ms' : 'still ' + (await Promise.resolve('signed in'))})`],
      [hits === 0, `no request to the directory in between but the sign-out's retirement (${hits}: ${between.join(' ') || 'none'})`],
      [fromA === 0, `every one of them came from tab B, the tab that signed out: tab A sent nothing (${fromA})`],
      // exactly ONE: B holds the key in memory and reads a second copy back from IndexedDB (a structured clone,
      // another object); counted by object, that was two wret. for one key (board, 2026-11-28)
      [rets.length === 1 && rets.every((x) => x.ok && x.W === W0 && x.successor === null),
        `exactly one retirement, a verified wret. for the key B held, without a successor (${JSON.stringify(rets.map((x) => [x.ok, x.W === W0, x.successor]))})`],
      [!h.held, 'the store is empty'],
    ]
  },

  async 'an open page checks in every hour'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const checkins = () => st.dirHits.filter((p) => p === '/v1/home/checkin').length
    await sleep(300)
    const n = checkins()
    await st.ctx.clock.fastForward(HOUR + 60_000)
    const one = await until(async () => checkins() - n >= 1 && checkins() - n, 3000)
    await sleep(300)
    await st.ctx.clock.fastForward(HOUR)
    const two = await until(async () => checkins() - n >= 2 && checkins() - n, 3000)
    const s = await box(st)
    await close(st)
    return [
      [one === 1, `an hour later, one check-in (${one || 0})`],
      [two === 2 && s.state === 'signed-in', `two hours later, two, still signed in (${two || 0}, ${s.state})`],
    ]
  },

  async 'sign-out retires the key at the directory, after the store forgets it'(dist, edits) {
    // node: the agent from home/web/src against the stub (the directory's contract)
    const { Agent } = await agentModule(edits)
    const out = []
    {
      const { agent, store, h0 } = await raceSetup(Agent)
      const pre = await checkinBy(h0)
      const n0 = raceDir.log.filter((x) => x.k === 'retire').length
      await agent.signOut()
      const forgot = !store.rec().held && agent.status().kind === 'none'
      await sleep(50)
      const rs = raceDir.log.filter((x) => x.k === 'retire').slice(n0)
      const post = await checkinBy(h0)
      out.push([pre.status === 200, `positive control: the key renews before the sign-out (${pre.status})`],
        [forgot, 'the store is empty and the agent shows signed out when signOut returns'],
        [rs.length === 1 && rs[0].ok && rs[0].W === h0.Wpub && rs[0].successor === null && raceDir.retired.has(h0.Wpub),
          `exactly one wret., without a successor, signed by the held W, verified by the kernel (${JSON.stringify(rs.map((x) => [x.ok, x.W === h0.Wpub, x.successor]))})`],
        [post.status === 403 && post.body.error === 'retired', `a copy of W then renews → 403 retired (${post.status} ${post.body.error})`])
    }
    {
      // the directory never answers: the forget does not wait for it
      const { agent, store, h0 } = await raceSetup(Agent)
      const hang = async (url, init) => {
        if (new URL(url).pathname.startsWith('/v1/home/retire')) return new Promise(() => {})
        const r = await raceDir.handle({ method: 'POST', path: new URL(url).pathname, origin: HOME, body: init.body })
        return new Response(r.body, { status: r.status })
      }
      agent['net'] = hang
      const done = await Promise.race([agent.signOut().then(() => true), sleep(1000).then(() => false)])
      out.push([done && !store.rec().held && agent.status().kind === 'none' && !raceDir.retired.has(h0.Wpub),
        `a directory that never answers: signOut returns at once, the store is empty, the state is none (${done}, ${agent.status().kind})`])
    }
    return out
  },

  async 'a held key dropped on load is retired'(dist, edits) {
    const { Agent } = await agentModule(edits)
    raceClock = T0 + HOUR
    const store = memoryStore({})
    const h0 = await heldRecord({ extractable: true })
    await store.put(h0)
    const pre = await checkinBy(h0)
    const net = async (url, init) => { const r = await raceDir.handle({ method: 'POST', path: new URL(url).pathname, origin: HOME, body: init.body }); return new Response(r.body, { status: r.status }) }
    const agent = new Agent(store, net, () => raceClock)
    const s = await agent.load()
    await sleep(50)
    const post = await checkinBy(h0)
    return [
      [pre.status === 200, `positive control: the exportable key was enrolled and renews (${pre.status})`],
      [s.kind === 'ended' && s.why === 'invalid' && !store.rec().held, `load drops it (${s.kind} ${s.why})`],
      [raceDir.retired.has(h0.Wpub) && post.status === 403 && post.body.error === 'retired', `and retires it: a copy then renews → ${post.status} ${post.body.error}`],
    ]
  },

  async 'a new ceremony retires the old key; a failed one retires nothing'(dist, edits) {
    const { Agent } = await agentModule(edits)
    const out = []
    for (const variant of ['enrolled', 'cancelled', 'failed']) {
      const { agent, store, h0 } = await raceSetup(Agent)
      const host = fakeHost(variant)
      const p = agent.signIn(host.win, false)
      host.ready()
      const r = await p
      await sleep(50)
      const post = await checkinBy(h0)
      const h1 = store.rec().held
      if (variant === 'enrolled') {
        const mine = h1 && h1.Wpub !== h0.Wpub ? await checkinBy(h1) : { status: 0, body: {} }
        out.push([r.ok === true && h1 && h1.Wpub !== h0.Wpub, `positive control: the ceremony signs in a fresh key (${JSON.stringify(r)})`],
          [raceDir.retired.has(h0.Wpub) && post.status === 403 && post.body.error === 'retired', `the old key is retired: a copy of it renews → ${post.status} ${post.body.error}`],
          [mine.status === 200 && !raceDir.retired.has(h1?.Wpub), `the new key renews (${mine.status})`],
          [host.posted.length === 1 && Object.keys(host.posted[0].m).sort().join() === 'W,kx,label,t' && host.posted[0].m.t === 'enrol' && host.posted[0].origin === S,
            `the sign-in host's window got exactly one message, { t: 'enrol', W, kx, label }: the retirement never goes through it (${JSON.stringify(host.posted.map((x) => x.m.t))})`])
      } else {
        out.push([r.ok === false && store.rec().held?.Wpub === h0.Wpub && !raceDir.retired.has(h0.Wpub) && post.status === 200,
          `a ${variant} ceremony: the old key is kept and still renews (${JSON.stringify(r)}, ${post.status})`])
      }
    }
    return out
  },

  async 'a key the directory says is retired ends the sign-in; another tab\'s newer record stays'(dist, edits) {
    const { Agent } = await agentModule(edits)
    const out = []
    {
      const { agent, store, h0 } = await raceSetup(Agent)
      raceDir.retired.set(h0.Wpub, raceClock)
      const s = await agent.checkIn()
      out.push([s.kind === 'ended' && s.why === 'revoked' && !store.rec().held, `this tab's key retired: the sign-in ends and the keys are deleted (${s.kind} ${s.why})`])
    }
    {
      const { agent: A, store, h0, net } = await raceSetup(Agent)
      const B = new Agent(store, net, () => raceClock)
      await B.load()
      const h1 = await heldRecord()
      await store.put(h1)                     // what a ceremony in tab B writes
      await B.load()
      raceDir.retired.set(h0.Wpub, raceClock) // and B's library retired A's old key
      const s = await A.checkIn()
      const rec = store.rec().held
      out.push([rec?.Wpub === h1.Wpub && A['held']?.Wpub === h1.Wpub && s.kind === 'signed-in', `B signed in anew and retired the old key: B's record stays and A takes it (${s.kind})`])
    }
    return out
  },

  // ---- account deletion (D-A4: 410 / deleted / 403, never 404 or unknown; A7: the agent's OWN account) ----
  async 'a deleted account ends the sign-in as deleted, at whichever call says so, and nothing is asked again'(dist, edits) {
    const { Agent } = await agentModule(edits)
    const out = []
    // at the check-in's challenge (410), at the check-in itself (403: a challenge issued before the deletion),
    // and at the check-in a NEW ceremony makes (the account deleted while the sign-in window was open)
    for (const at of ['challenge', 'checkin', 'ceremony']) {
      const { agent, store, h0, net } = await raceSetup(Agent)
      const calls = []
      let rec = null
      agent['net'] = async (url, init) => {
        const p = new URL(url).pathname
        calls.push(p)
        if (!rec && ((at === 'challenge' && p === '/v1/home/challenge') || (at === 'checkin' && p === '/v1/home/checkin') || (at === 'ceremony' && p === '/v1/home/challenge')))
          rec = await raceDir.deleteAccount(ADDRESS)
        return net(url, init)
      }
      try {
        let s, reason = null
        if (at === 'ceremony') {
          const host = fakeHost('enrolled')
          const p = agent.signIn(host.win, true)
          host.ready()
          const r = await p
          reason = r.ok ? 'ok' : r.reason
          s = agent.status()
        } else s = await agent.checkIn()
        const kept = store.rec()
        const first = calls.length
        await sleep(50)
        const s2 = await agent.checkIn()
        const s3 = await agent.load()
        await agent.signOut()
        await sleep(50)
        const retires = raceDir.log.filter((x) => x.k === 'retire' && x.W === h0.Wpub).length
        const v = rec && kept.last?.deleted ? await verifyDeletion(kept.last.deleted.text, kept.last.deleted.sig, { directoryKeys: PINNED, address: ADDRESS, pinnedLink: h0.roster[0], now: raceClock }) : { ok: false }
        const want = at === 'checkin' ? ['/v1/home/challenge', '/v1/home/checkin'] : ['/v1/home/challenge']
        out.push(
          [!!rec, `positive control (${at}): the directory deleted the account during the call (${!!rec})`],
          [s.kind === 'ended' && s.why === 'deleted' && (at !== 'ceremony' || reason === 'deleted'), `${at}: the sign-in ends as deleted (${s.kind} ${s.why ?? ''}${reason ? ', signIn ' + reason : ''})`],
          [!kept.held && kept.last?.why === 'deleted' && kept.last?.address === ADDRESS && v.ok, `${at}: the store holds no keys, and remembers the deletion with the record it was judged on, which the kernel verifies (${kept.last?.why}, ${v.ok})`],
          [JSON.stringify(calls.slice(0, first)) === JSON.stringify(want), `${at}: one answer is enough, nothing is retried (${calls.slice(0, first).join(' ')})`],
          [calls.length === first && s2.why === 'deleted' && s3.kind === 'ended' && s3.why === 'deleted' && retires === 0,
            `${at}: after it no request at all: no check-in, no retirement, no ceremony, even past a reload and a Sign out (${calls.slice(first).join(' ') || 'none'}; ${retires} wret.)`],
        )
      } finally { raceDir.restoreAccount(ADDRESS) }
    }
    return out
  },

  async 'only a 410 or 403 that says deleted, with a record that verifies, is read as deleted'(dist, edits) {
    const { Agent } = await agentModule(edits)
    const out = []
    // records to hand back: the honest one, one under a key the build does not pin, one of an EARLIER account at
    // the address (asked for before this browser's pin ripened), one for another address
    const good = await raceDir.deleteAccount(ADDRESS); raceDir.restoreAccount(ADDRESS)
    const rogue = await raceDir.deleteAccount(ADDRESS, { signer: { kid: 'dir-1', key: K.dirOther.key } }); raceDir.restoreAccount(ADDRESS)
    const early = await raceDir.deleteAccount(ADDRESS, { requestedAt: T0 - 26 * DAY, deletedAt: T0 - 22 * DAY }); raceDir.restoreAccount(ADDRESS)
    const bob = await raceDir.deleteAccount(BOB); raceDir.restoreAccount(BOB)
    // [label, the route answered, status, body, what the sign-in must then be]
    const cases = [
      ['honest 410 at the challenge (positive control)', 'challenge', 410, { error: 'deleted', deleted: good }, 'deleted'],
      ['honest 403 at the check-in (positive control)', 'checkin', 403, { error: 'deleted', deleted: good }, 'deleted'],
      ["a retired route's 410 { error: 'gone' }", 'challenge', 410, { error: 'gone' }, 'signed-in'],
      ['404 not-found (an address with no account)', 'challenge', 404, { error: 'not-found' }, 'signed-in'],
      ["403 'revoked' is the key's, not the account's", 'checkin', 403, { error: 'revoked', incidents: [] }, 'revoked'],
      ["403 'unknown' is the key's, not the account's", 'checkin', 403, { error: 'unknown', incidents: [] }, 'revoked'],
      ["[absent] 403 'deleted' without a record", 'checkin', 403, { error: 'deleted' }, 'signed-in'],
      ["[absent] 410 'deleted' without a record", 'challenge', 410, { error: 'deleted' }, 'signed-in'],
      ['[absent] 410 with a good record but no error field', 'challenge', 410, { deleted: good }, 'signed-in'],
      ["[absent] 410 'deleted' with a record missing its sig", 'challenge', 410, { error: 'deleted', deleted: { text: good.text } }, 'signed-in'],
      ["404 that says 'deleted', with a good record", 'challenge', 404, { error: 'deleted', deleted: good }, 'signed-in'],
      ["200 that says 'deleted', with a good record", 'checkin', 200, { error: 'deleted', deleted: good }, 'signed-in'],
      ['410 deleted, record under a key the build does not pin', 'challenge', 410, { error: 'deleted', deleted: rogue }, 'signed-in'],
      ["410 deleted, an earlier account's record (before this browser's pin)", 'challenge', 410, { error: 'deleted', deleted: early }, 'signed-in'],
      ["410 deleted, another address's record", 'challenge', 410, { error: 'deleted', deleted: bob }, 'signed-in'],
    ]
    for (const [label, route, status, body, want] of cases) {
      const { agent, store, net } = await raceSetup(Agent)
      agent['net'] = async (url, init) => {
        if (new URL(url).pathname === `/v1/home/${route}`) {
          if (route === 'checkin') await net(url, init)   // spend the challenge, as the directory would
          return new Response(JSON.stringify(body), { status })
        }
        return net(url, init)
      }
      const s = await agent.checkIn()
      const got = s.kind === 'ended' ? s.why : s.kind
      const last = store.rec().last
      out.push([got === want && (want === 'deleted') === (last?.why === 'deleted') && (want === 'signed-in') === !!store.rec().held,
        `${label}: ${got} (want ${want}; stored ${last?.why ?? (store.rec().held ? 'held' : 'nothing')})`])
    }
    return out
  },

  async 'two tabs: a deletion one tab saw shows in the other, and never ends the other tab\'s newer sign-in'(dist, edits) {
    const { Agent } = await agentModule(edits)
    const out = []
    try {
      const { agent: A, store, net } = await raceSetup(Agent)
      const B = new Agent(store, net, () => raceClock)
      const bIn = (await B.load()).kind
      await raceDir.deleteAccount(ADDRESS)
      const a = await A.checkIn()
      let bCalls = 0
      B['net'] = async (url, init) => { bCalls++; return net(url, init) }
      const b = await B.load()
      const b2 = await B.checkIn()
      out.push([bIn === 'signed-in' && a.why === 'deleted', `positive control: B was signed in, A saw the deletion (${bIn}, ${a.why})`],
        [b.kind === 'ended' && b.why === 'deleted' && b2.why === 'deleted' && bCalls === 0, `B re-reads the store: deleted, with no request of its own (${b.kind} ${b.why}, ${bCalls} requests)`])
    } finally { raceDir.restoreAccount(ADDRESS) }
    try {
      // A's check-in is answered "deleted" while B, in another tab, has signed in anew (a new account at the address,
      // or simply a later sign-in): A's late answer must not end what B now holds
      const { agent: A, store, net } = await raceSetup(Agent)
      const h1 = await heldRecord()
      const rec = await raceDir.deleteAccount(ADDRESS)
      A['net'] = async (url, init) => {
        const r = await net(url, init)
        if (new URL(url).pathname === '/v1/home/challenge') await store.put(h1)   // B's ceremony lands while A's answer is on its way
        return r
      }
      const s = await A.checkIn()
      out.push([!!rec && store.rec().held?.Wpub === h1.Wpub && store.rec().last === null && A['held']?.Wpub === h1.Wpub && s.kind === 'signed-in',
        `B's newer record stays, and A takes it (${s.kind}; stored ${store.rec().held?.Wpub === h1.Wpub ? "B's record" : store.rec().last?.why ?? 'nothing'})`])
    } finally { raceDir.restoreAccount(ADDRESS) }
    return out
  },

  async 'the library shows a deleted account in every tab at once, offers Sign in (not "Confirm it\'s you") and asks nothing more'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const b = await st.ctx.newPage()
    await b.goto(HOME + '/')
    const bIn = await until(async () => { const x = await b.evaluate(() => [document.getElementById('id-box').dataset.ready, document.getElementById('id-box').dataset.state]); return x[0] === '1' && x[1] })
    await sleep(300)
    await st.dir.deleteAccount(ADDRESS)
    const n = st.dirHits.length
    await st.page.reload()
    const a = await settled(st, ['', 'working', 'signed-in'])
    const bShown = await until(async () => { const x = await b.evaluate(() => [document.getElementById('id-box').dataset.why, document.getElementById('id-act').textContent]); return x[0] === 'deleted' && x }, 1500)
    const fromB = st.dirFrom.slice(n).filter((pg) => pg === b).length
    const h = await held(st)
    const n2 = st.dirHits.length
    await st.ctx.clock.fastForward(2 * HOUR + 60_000)
    await sleep(500)
    const later = st.dirHits.slice(n2)
    const hits = st.dirHits.slice(n, n2)
    await close(st)
    return [
      [bIn === 'signed-in', `positive control: both tabs signed in (${bIn})`],
      [a?.state === 'ended' && a.why === 'deleted' && a.text.includes('account was deleted') && a.act === 'Sign in',
        `the reloaded tab says the account was deleted and offers Sign in: "${a?.text}" [${a?.act}]`],
      [!!bShown && bShown[1] === 'Sign in' && fromB === 0, `the other tab shows it too, with no request of its own (${bShown ? bShown.join(' ') : 'not shown'}, ${fromB} from it)`],
      [JSON.stringify(hits) === '["/v1/home/challenge"]', `one request saw it, the check-in's challenge (${hits.join(' ')})`],
      [later.length === 0, `two hours on, no tab asks the directory anything: no check-in, no retirement (${later.join(' ') || 'none'})`],
      [!h.held && h.last?.why === 'deleted' && typeof h.last?.deleted?.text === 'string' && h.last.deleted.text.startsWith('rdel.'),
        `IndexedDB holds no keys and remembers the deletion with its rdel. record (${h.last?.why})`],
    ]
  },

  async 'the policy: the release channel and the directory only, Trusted Types required'(dist) {
    const info = JSON.parse(readFileSync(join(dist, 'build.json'), 'utf8'))
    const hdr = readFileSync(join(dist, 'library/_headers'), 'utf8')
    const st = await session(dist)
    const sent = await st.page.evaluate((u) => fetch(u, { method: 'POST', body: 'x' }).then(() => 'sent', (e) => e.name), ATTACKER + '/exfil')
    await sleep(200)
    const tt = await st.page.evaluate(() => { try { document.getElementById('id-text').innerHTML = '<b>x</b>'; return 'assigned' } catch (e) { return e.name } })
    const otherPolicy = await st.page.evaluate(() => { try { trustedTypes.createPolicy('not-the-worker', {}); return 'created' } catch (e) { return e.name } })
    // an injected inline script never runs; the page's own one did (it set the kill switch's status)
    const inj = await st.page.evaluate(async () => {
      const own = document.documentElement.getAttribute('data-bento-status')
      let how = 'appended'
      try { const sc = document.createElement('script'); sc.textContent = 'window.__injected = 1'; document.body.append(sc) } catch (e) { how = e.name }
      await new Promise((r) => setTimeout(r, 100))
      return { own, how, ran: window.__injected === 1 }
    })
    const hosting = homeWebHostingProblems(dist)
    await close(st)
    return [
      [/connect-src https:\/\/bento\.page\/releases\/ https:\/\/id\.bento\.page;/.test(info.libraryPolicy) && hdr.includes('connect-src https://bento.page/releases/ https://id.bento.page;'),
        'connect-src is exactly the release channel and the directory, in the meta policy and the header'],
      // one Trusted Types policy since stage 3: bento-sw, which passes only the worker's URL to register()
      [/require-trusted-types-for 'script'; trusted-types bento-sw(;|$)/m.test(info.libraryPolicy) && (hdr.match(/trusted-types [^;\n]*/g) ?? []).every((d) => d === 'trusted-types bento-sw') && /trusted-types bento-sw;/.test(hdr) && /frame-ancestors 'none'/.test(hdr) && /Cross-Origin-Opener-Policy: same-origin-allow-popups/.test(hdr),
        "Trusted Types required with one policy (bento-sw, the worker URL only); frame-ancestors 'none'; COOP same-origin-allow-popups (never same-origin: it would cut the sign-in window off)"],
      [sent === 'TypeError' && st.attackerHits.length === 0, `a request to another site is blocked before it leaves (${sent}, ${st.attackerHits.length} seen)`],
      [tt === 'TypeError', `a markup sink throws (${tt})`],
      [otherPolicy === 'TypeError', `no other Trusted Types policy can be made (${otherPolicy})`],
      [!!inj.own && !inj.ran, `an injected inline script does not run (${inj.how}, ran ${inj.ran}); positive control: the page's own script ran (status ${inj.own})`],
      [!!hosting && hosting.problems.length === 0 && hosting.paths.includes('/'), `check-home-web-hosting over the build: frame-ancestors 'none', COOP at most same-origin-allow-popups, one CSP, no webauthn file (${hosting ? hosting.problems.join('; ') || 'ok' : 'not a build'})`],
    ]
  },
}

// ---- mutants: [the row that must go red, the edits (home/web/src) or a dist edit] -------------------
const A = (file, from, to) => ({ file, from, to })
const MUTANTS = {
  'keys-extractable': ['W and kx are non-extractable', [
    A('identity.ts', "{ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']", "{ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']"),
    A('identity.ts', "{ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']", "{ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']")]],
  'keys-reused': ['every ceremony makes fresh keys, and the old ones are gone', [
    A('identity.ts', '      const k = await freshKeys()\n', '      const k = this.held ? { W: this.held.W, kx: this.held.kx, Wpub: this.held.Wpub, kxPub: this.held.kxPub } : await freshKeys()\n')]],
  'webauthn-in-home': ['the library runs no WebAuthn and never calls the Signal API', [
    A('identity.ts', '      const label = browserLabel()\n', "      const label = browserLabel()\n      await navigator.credentials.get({ publicKey: { rpId: 'id.bento.page', challenge: new Uint8Array(32), allowCredentials: [] } }).catch(() => null)\n")]],
  'signal-on-sign-out': ['the library runs no WebAuthn and never calls the Signal API', [
    A('identity.ts', '    for (const k of (await this.leave(null)) ?? []) void this.retire(k)\n',
      "    await (PublicKeyCredential as any).signalAllAcceptedCredentials({ rpId: 'id.bento.page', userId: 'AA', allAcceptedCredentialIds: [] }).catch(() => null)\n    for (const k of (await this.leave(null)) ?? []) void this.retire(k)\n")]],
  'keys-from-answer': ['a roster countersigned by a key the build does not pin is refused, whatever the answer offers', [
    A('identity.ts', '  return { watt: b.watt, wattSig: b.wattSig,', '  return { ...(b as any), watt: b.watt, wattSig: b.wattSig,'),
    A('identity.ts', '    const opts = { directoryKeys: DIR_KEYS,', '    const opts = { directoryKeys: { ...DIR_KEYS, ...((a as any).keys ?? {}) },')]],
  'device-unverified': ['a countersign longer than 24 hours is refused (kernel verifyDevice)', [
    A('identity.ts', "    if (!dv.ok) return no(`device-${dv.reason}`)\n    return { ok: true as const, value: dv.value }",
      '    if (!dv.ok) return { ok: true as const, value: { watt: parseWatt(a.watt).value as any, cert: ((await parseDeviceCert(cert)) as any).value } }\n    return { ok: true as const, value: dv.value }')]],
  'no-confirm-ahead': ["a day before the 7-day cap the library asks \"Confirm it's you\"", [
    A('identity.ts', 'export const CONFIRM_BEFORE_MS = 24 * HOUR', 'export const CONFIRM_BEFORE_MS = 0')]],
  'no-check-in-on-load': ['the countersign is renewed by a check-in signed by W', [
    A('identity-ui.ts', '    if (gate.onLoad()) render(await agent.checkIn())\n', '')]],
  'incident-ignored': ['an incident record covering the ceremony ends the sign-in; an earlier one does not', [
    A('identity.ts', "    if (r.incidents.some((i) => covers(i, h.ceremonyAt))) return (await this.end(h.address, 'incident', h.Wpub)) ? this.status() : this.load()\n", '')]],
  'revoked-ignored': ['a key the directory revoked ends the sign-in', [
    A('identity.ts', "      if (r.refused === 'revoked' || r.refused === 'retired' || r.refused === 'unknown') return (await this.end(h.address, 'revoked', h.Wpub)) ? this.status() : this.load()\n", '')]],
  'reply-any-origin': ['only the sign-in host, in the window the library opened, is heard', [
    A('identity.ts', '      if (e.source !== win || e.origin !== SIGNIN_ORIGIN) return', '      if (e.source !== win) return')]],
  'account-switch': ["\"Confirm it's you\" never switches accounts", [
    A('identity.ts', "      if (expect !== null && cert.address !== expect) return no('account')\n", '')]],
  'not-ours': ['a certificate is accepted only for the keys the library sent', [
    A('identity.ts', "      if (cert.devicePub !== k.Wpub || cert.kx !== k.kxPub || cert.label !== label) return no('not-ours')\n", '')]],
  'keys-unchecked': ['a key a build left exportable is dropped on load', [
    A('identity.ts', "    if (!ok(h.W, 'ECDSA', 'sign') || !ok(h.kx, 'ECDH', 'deriveBits')) return false\n", '')]],
  // The re-check after the verify and the conditional write each close this window alone (the second also covers
  // other tabs), so the mutant removes both: the row must see the race itself.
  'write-back-after-verify': ['a check-in in flight never writes back a sign-in that was signed out or replaced', [
    A('identity.ts', '    if (this.held !== h) return this.status()\n    if (!v.ok)', '    if (!v.ok)'),
    A('identity.ts', 'await this.store.put(next, h.Wpub)', 'await this.store.put(next)')]],
  'held-after-put': ['a check-in in flight never writes back a sign-in that was signed out or replaced', [
    A('identity.ts', '    this.held = next\n    // only over the record this check-in renewed: another tab\'s sign-out or new sign-in stands\n    if (!(await this.store.put(next, h.Wpub)) && this.held === next) return this.load()\n',
      '    if (!(await this.store.put(next, h.Wpub))) return this.load()\n    this.held = next\n')]],
  'put-unconditional': ['two tabs: a check-in writes only over the record it renewed', [
    A('identity.ts', 'await this.store.put(next, h.Wpub)', 'await this.store.put(next)')]],
  'end-unconditional': ['two tabs: a check-in writes only over the record it renewed', [
    A('identity.ts', '    if (!(await this.store.end(last, expect))) {', '    if (!(await this.store.end(last))) {')]],
  'store-errors-escape': ['a store that fails never stops the check-in', [
    A('identity.ts', '    try { return await this.checkInOnce() } catch { return this.status() }', '    return this.checkInOnce()')]],
  // the shipped store's one-transaction write (C5): each mutant is red only on real IndexedDB
  'swap-ignores-expect': ["two tabs on the browser's real IndexedDB: only the record a write was made from is replaced", [
    A('identity.ts', '        g.onsuccess = () => { if ((g.result as Held | undefined)?.Wpub === expect) write(s); else done = false }\n', '        g.onsuccess = () => { write(s) }\n')]],
  'swap-says-ok': ["two tabs on the browser's real IndexedDB: only the record a write was made from is replaced", [
    A('identity.ts', '        g.onsuccess = () => { if ((g.result as Held | undefined)?.Wpub === expect) write(s); else done = false }\n', '        g.onsuccess = () => { if ((g.result as Held | undefined)?.Wpub === expect) write(s) }\n')]],
  'load-end-no-expect': ["two tabs on the browser's real IndexedDB: only the record a write was made from is replaced", [
    A('identity.ts', "else if (!(await this.end(held.address, 'invalid', held.Wpub))) return this.load()", "else if (!(await this.end(held.address, 'invalid', undefined as any))) return this.load()")]],
  // the kill switch gates bento/id (954 C6) and the cross-tab notice (948 C5 residual)
  'identity-before-status': ['a build the kill switch stops shows no sign-in line and checks in with no one', [
    A('main-identity.ts', "void ready.then((go) => { if (go) startIdentity({ onLoad: statusAnswered, hourly: async () => (await recheckStatus()) === 'run' }) })", 'startIdentity({ onLoad: () => true, hourly: async () => true })')]],
  'identity-ignores-stop': ['a stop in one tab stops bento/id in every other tab of the same build', [
    A('main-identity.ts', 'onStopped(stopIdentity)\n', 'void onStopped\n')]],
  'no-stop-broadcast': ['a stop in one tab stops bento/id in every other tab of the same build', [
    A('offline.ts', "      try { channel?.postMessage({ t: 'stop', build, status } satisfies Stop) } catch { /* no other tab to tell */ }\n", '')]],
  'tt-policy-late': ["the worker's Trusted Types policy is made at startup, before the status answers", [
    A('offline.ts', "const SW_POLICY: SwPolicy | null | 'failed' = (() => {", "let SW_POLICY: SwPolicy | null | 'failed' = null\nconst makePolicy = (): SwPolicy | null | 'failed' => {"),
    A('offline.ts', "return u } }) } catch { return 'failed' }\n})()", "return u } }) } catch { return 'failed' }\n}"),
    A('offline.ts', "  let url: unknown = SW_PATH\n", '  let url: unknown = SW_PATH\n  SW_POLICY = makePolicy()\n')]],
  'no-cross-tab-notice': ['another tab signing out shows here at once, with no check-in', [
    A('identity.ts', "const changed = () => { try { changes?.postMessage({ t: 'changed' }) } catch { /* no other tab to tell */ } }", 'const changed = () => {}')]],
  'no-hourly-check-in': ['an open page checks in every hour', [
    A('identity-ui.ts', '    timer = setInterval(() => void tick(gate), CHECKIN_EVERY_MS)\n', '')]],
  // security ruling 985: M1 (a withdrawn stop), M2 (the hourly re-check), M3 (build filter, put notice), N1 (stop during the check)
  'withdrawn-stop-ignored': ['a stop in one tab stops bento/id in every other tab of the same build', [
    A('offline.ts', "(d.status !== 'withdrawn' && d.status !== 'refused')", "(d.status !== 'refused')")]],
  'stop-any-build': ["a stop names its build: another build's stop is ignored, and a stop during the check holds", [
    A('offline.ts', "d.t !== 'stop' || d.build !== build ||", "d.t !== 'stop' ||")]],
  'stop-during-check-lost': ["a stop names its build: another build's stop is ignored, and a stop during the check holds", [
    A('offline.ts', '    if (stopped) return false\n', '')]],
  'no-hourly-recheck': ['an open tab asks the status again before every hourly check-in', [
    A('main-identity.ts', "hourly: async () => (await recheckStatus()) === 'run'", 'hourly: async () => true')]],
  'recheck-unanswered-runs': ['an open tab asks the status again before every hourly check-in', [
    A('offline.ts', "  return answered ? 'run' : 'skip'\n", "  return 'run'\n")]],
  'check-in-unanswered-load': ['an open tab asks the status again before every hourly check-in', [
    A('main-identity.ts', 'startIdentity({ onLoad: statusAnswered,', 'startIdentity({ onLoad: () => true,')]],
  'no-put-notice': ['a new sign-in in another tab shows here at once', [
    A('identity.ts', "    const wrote = await swap(expect, (s) => { s.put(held, 'held'); s.delete('last') })\n    if (wrote) changed()\n", "    const wrote = await swap(expect, (s) => { s.put(held, 'held'); s.delete('last') })\n")]],
  'connect-any': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replace('connect-src https://bento.page/releases/ https://id.bento.page', 'connect-src *')],
  // old-key retirement (security's R2 on #949, gap 1 on #948, D2 on #957)
  'no-retire-on-signout': ['sign-out retires the key at the directory, after the store forgets it', [
    A('identity.ts', '    for (const k of (await this.leave(null)) ?? []) void this.retire(k)\n', '    await this.leave(null)\n')]],
  'retire-before-forget': ['sign-out retires the key at the directory, after the store forgets it', [
    A('identity.ts', '    for (const k of (await this.leave(null)) ?? []) void this.retire(k)\n', '    for (const k of [this.held, (await this.store.get()).held]) if (k) await this.retire(k)\n    await this.leave(null)\n')]],
  'no-retire-on-extractable': ['a held key dropped on load is retired', [
    A('identity.ts', '      else void this.retire(held)   // a key we no longer trust: a copy of it dies within a day\n', '')]],
  'no-retire-after-ceremony': ['a new ceremony retires the old key; a failed one retires nothing', [
    A('identity.ts', '      if (prev && prev.Wpub !== held.Wpub) void this.retire(prev)\n', '')]],
  'retire-before-verify': ['a new ceremony retires the old key; a failed one retires nothing', [
    A('identity.ts', "      const reply = await talk({ t: 'enrol', W: k.Wpub, kx: k.kxPub, label })\n",
      "      const old = (await this.store.get()).held\n      if (old) void this.retire(old)\n      const reply = await talk({ t: 'enrol', W: k.Wpub, kx: k.kxPub, label })\n")]],
  'retire-through-host': ['a new ceremony retires the old key; a failed one retires nothing', [
    A('identity.ts', '      if (prev && prev.Wpub !== held.Wpub) void this.retire(prev)\n',
      "      if (prev && prev.Wpub !== held.Wpub) win.postMessage({ t: 'retire', W: prev.Wpub }, SIGNIN_ORIGIN)\n")]],
  'retire-from-other-tab': ["another tab signing out shows here at once, with no check-in", [A('identity.ts', '    const { held, last } = await this.store.get()\n    this.last = last\n    this.held = null\n', '    const { held, last } = await this.store.get()\n    this.last = last\n    const prev = this.held\n    this.held = null\n    if (!held && prev) void this.retire(prev)\n')]],
  'retired-soft': ['a key the directory says is retired ends the sign-in; another tab\'s newer record stays', [
    A('identity.ts', "r.refused === 'revoked' || r.refused === 'retired' || r.refused === 'unknown'", "r.refused === 'revoked' || r.refused === 'unknown'")]],
  // account deletion (D-A4, A7) and the one exit path
  'signout-dedupe-by-object': ['another tab signing out shows here at once, with no check-in', [
    A('identity.ts', '    for (const k of [h, stored]) if (k && (expect === undefined || k.Wpub === expect)) keys.set(k.Wpub, k)\n',
      '    for (const k of [h, stored]) if (k && (expect === undefined || k.Wpub === expect)) keys.set(k as unknown as string, k)\n')]],
  'deleted-ignored': ['a deleted account ends the sign-in as deleted, at whichever call says so, and nothing is asked again', [
    A('identity.ts', "      if (!rec || this.held !== h) return this.status()\n      return (await this.deleted(h, rec)) ? this.status() : this.load()\n", '      return this.status()\n')]],
  'deleted-retried': ['a deleted account ends the sign-in as deleted, at whichever call says so, and nothing is asked again', [
    A('identity.ts', "      return (await this.deleted(h, rec)) ? this.status() : this.load()\n",
      "      if (!(this as any).again) { (this as any).again = true; return this.checkInOnce() }\n      return (await this.deleted(h, rec)) ? this.status() : this.load()\n")]],
  'deleted-retires-key': ['a deleted account ends the sign-in as deleted, at whichever call says so, and nothing is asked again', [
    A('identity.ts', "    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec }, h.Wpub)) !== null\n",
      "    const ks = await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec }, h.Wpub)\n    for (const k of ks ?? []) void this.retire(k)\n    return ks !== null\n")]],
  'deleted-in-ceremony-kept': ['a deleted account ends the sign-in as deleted, at whichever call says so, and nothing is asked again', [
    A('identity.ts', "        if (rec && h && this.held === h && (await this.deleted(h, rec))) return no('deleted')\n", '')]],
  'deleted-unverified': ['only a 410 or 403 that says deleted, with a record that verifies, is read as deleted', [
    A('identity.ts', '    return v.ok ? { text: d.text, sig: d.sig } : null\n', '    return { text: d.text, sig: d.sig }\n')]],
  'deleted-record-optional': ['only a 410 or 403 that says deleted, with a record that verifies, is read as deleted', [
    A('identity.ts', '    const d = r.body.deleted\n', "    const d = r.body.deleted\n    if (!isObj(d) || !str(d.sig)) return { text: '', sig: '' }\n")]],
  'deleted-any-status': ['only a 410 or 403 that says deleted, with a record that verifies, is read as deleted', [
    A('identity.ts', "  return (r.status === 410 || r.status === 403) && isObj(r.body) && r.body.error === 'deleted'\n", "  return isObj(r.body) && r.body.error === 'deleted'\n")]],
  'deleted-any-410': ['only a 410 or 403 that says deleted, with a record that verifies, is read as deleted', [
    A('identity.ts', "  return (r.status === 410 || r.status === 403) && isObj(r.body) && r.body.error === 'deleted'\n", "  return r.status === 410 || (r.status === 403 && isObj(r.body) && r.body.error === 'deleted')\n")]],
  'deleted-any-403': ['only a 410 or 403 that says deleted, with a record that verifies, is read as deleted', [
    A('identity.ts', "  return (r.status === 410 || r.status === 403) && isObj(r.body) && r.body.error === 'deleted'\n", "  return r.status === 403 || (r.status === 410 && isObj(r.body) && r.body.error === 'deleted')\n")]],
  'deleted-unconditional': ["two tabs: a deletion one tab saw shows in the other, and never ends the other tab's newer sign-in", [
    A('identity.ts', "    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec }, h.Wpub)) !== null\n",
      "    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec })) !== null\n")]],
  'deleted-offers-confirm': ['the library shows a deleted account in every tab at once, offers Sign in (not "Confirm it\'s you") and asks nothing more', [
    A('identity-ui.ts', "const fresh = (s: Status) => s.kind === 'none' || (s.kind === 'ended' && s.why === 'deleted')\n", "const fresh = (s: Status) => s.kind === 'none'\n")]],
  'coop-same-origin': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replace(/Cross-Origin-Opener-Policy: same-origin-allow-popups/g, 'Cross-Origin-Opener-Policy: same-origin'), ['library/_headers']],
  'framing-dropped': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replace(/; frame-ancestors 'none'/g, ''), ['library/_headers']],
  'tt-any-policy': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replaceAll('trusted-types bento-sw', "trusted-types bento-sw 'allow-duplicates' *")],
}

const rowHolds = async (name, dist, edits = null) => {
  let r
  try { r = await ROWS[name](dist, edits) } catch (e) { r = [[false, `crashed: ${e.message.split('\n')[0]}`]] }
  return r
}

try {
  const honest = build('honest')
  if (!MUTANTS_RUN) {
    for (const name of Object.keys(ROWS)) {
      console.log(`\n${name}`)
      for (const [c, m] of await rowHolds(name, honest)) ok(c, m)
    }
    console.log('\nisolation')
    ok(sockets.length === 0, `no WebSocket was opened (${sockets.length})`)
    ok(refused.length === 0, `nothing was fetched outside the routed origins (${JSON.stringify(refused.slice(0, 5))})`)
    ok(statusAsked.length > 0, `the library asked the release channel for its kill-switch status, on load and before each hourly check-in (${statusAsked.length} times)`)
  } else {
    const names = ONLY && !ONLY.startsWith('--') ? [ONLY] : Object.keys(MUTANTS)
    for (const m of names) {
      const [row, edits, edit, files] = MUTANTS[m]
      if (!ROWS[row]) { ok(false, `MUTANT ${m}: names no row (${row})`); continue }
      const dist = edits === 'dist' ? distMutant(honest, `m-${m}`, edit, files) : build(`m-${m}`, edits)
      const r = await rowHolds(row, dist, edits === 'dist' ? null : edits)
      const red = r.filter(([c]) => !c).map(([, msg]) => msg)
      ok(red.length > 0, `MUTANT ${m}: red on "${row}"${red.length ? ` (${red.length} red; first: ${red[0]})` : ''}`)
      for (const r of red.slice(1)) console.log(`          also red: ${r}`)
    }
  }
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
