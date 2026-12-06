// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The bento/id agent of bento/home in your browser (home/web/src/identity.ts),
// in a real browser, against the REAL library build and the REAL sign-in host.
//
//   node scripts/test-home-web-identity.mjs              # Playwright's headless shell
//   node scripts/test-home-web-identity.mjs --chrome     # the installed Google Chrome
//   node scripts/test-home-web-identity.mjs --mutants    # each mutant, red on its row
//   node scripts/test-home-web-identity.mjs --mutants <name>
//   node scripts/test-home-web-identity.mjs --rows '[W5]'   # only the rows whose name contains it
//   node scripts/test-home-web-identity.mjs --try           # a headed browser, signed in, a deck open: by hand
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
//
// Every build here is an IDENTITY-PORT build (--dev --identity with a test key
// file), so the [W*] and [A9] rows (security ruling ID3) also route the frame
// site and a cross-origin embed, open a slides 1.2.10 deck through the file
// input, and drive the document's `__bentoIdentity` from inside its frame:
// the frozen global, port isolation, the §2c-1 caller check and the §2c-4 embed
// gate, the library's consent dialog (A10, a mutant per guard), per-open
// consent, routine signing and its limits (A11), offline resolve, and a build
// without the port ([W10]), and the bar's sign that an open holds the identity, with its
// withdraw ([N3]), and the open's lifecycle: a deleted account ([D1]) and a
// countersign that ran out ([L1]). Security's Q6 consent-chrome probe is its own run.
//
// Every build also pins a TEST post-quantum directory key (--directory-pq-keys),
// and the stub seals each check-in with it as the real directory does
// (server/directory/src/pqseal.js), so every resolve row runs with the
// directory's seals REQUIRED. [PQ1] holds the seals themselves: the agent
// carries them, renews them and drops them, and the port's resolver refuses a
// proof without them, verifying with the browser's WebCrypto or, where it has
// none, the bundled noble verifier. The identity build's byte budget is
// checked on the honest build.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { siteHandler } from '../server/signin/local.mjs'
import { parseHeaders } from '../home/web/serve.mjs'
import { homeWebHostingProblems } from './check-home-web-hosting.mjs'
import { directoryStub, HOME, SIGNIN as S } from './lib/id-web-directory-stub.mjs'
import { checkinSeals } from '../server/directory/src/pqseal.js'
import { K, chainOf, ADDRESS, T, H as HOUR, assertion as softAssertion } from './lib/roster-build.ts'
import { verifyRosterChain, verifyDeletion, ROSTER_RP_ID, ROSTER_WEB_ORIGINS } from '../kernel/src/roster.ts'
import { verifyDevice, CEREMONY_CAP_MS, buildDeviceCert, buildWren, buildWatt, parseWatt } from '../kernel/src/devices.ts'
import { spliceDoc } from '../home/web/src/verify.ts'
import { scanBlocks, executableScripts } from '../kernel/src/gate1.ts'
import { anchors, homeWebSrc } from './lib/mutant-anchors.mjs'
import { b64uEnc, sha256b64u, signStatement } from '../kernel/src/statements.ts'

// imported where the browser launches, after MUTANTS: the anchor check runs where Playwright is not installed
const playwright = () => import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CHROME = process.argv.includes('--chrome')
const MUTANTS_RUN = process.argv.includes('--mutants')
const ONLY = MUTANTS_RUN ? process.argv[process.argv.indexOf('--mutants') + 1] : undefined
// --rows <text>: only the rows whose name contains it (development)
const ROWS_ONLY = process.argv.includes('--rows') ? process.argv[process.argv.indexOf('--rows') + 1] : null
const DIR = 'https://id.bento.page', ATTACKER = 'https://attacker.example'
// the frame site every build here names, and a cross-origin https: page a document embeds (ID3 W4)
const FRAME = 'https://frame.example', EMBED = 'https://embed.example'
// The embedded page posts identity-shaped requests to every window it can name, then
// says it ran (window.__ran: the rig reads it in the embed's own frame).
const EMBED_HTML = `<!doctype html><meta charset=utf-8><title>embed</title><script>
let n = 0
const ws = [top, parent]
try { for (let i = 0; i < top.frames.length; i++) ws.push(top.frames[i]) } catch {}
for (const w of ws) for (const req of [{ op: 'whoami' }, { op: 'sign', purpose: 'show', payload: 'live' }, { op: 'resolve', pub: 'A'.repeat(87) }]) {
  try { w.postMessage({ t: 'bento-id', v: 1, id: ++n, ...req }, '*') } catch {}
}
window.__ran = n
</script>`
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
// a TEST post-quantum directory key: pinned into every build, and the stub seals with it
const PQ = await (async () => {
  const kp = await crypto.subtle.generateKey({ name: 'ML-DSA-65' }, true, ['sign', 'verify'])
  return { kp, seed: b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw-seed', kp.privateKey))), pub: b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw-public', kp.publicKey))) }
})()
const pqKeysFile = join(tmp, 'directory-pq-keys.json')
writeFileSync(pqKeysFile, JSON.stringify({ 'pq-1': { alg: 'ML-DSA-65', pub: PQ.pub } }))
const PQ_ENV = Object.freeze({ PQ_SEALS: 'on', DIR_PQ_KEY: PQ.seed, DIR_PQ_KID: 'pq-1' })
/** The identity library's byte budget, without bundled histories (D5): what this build was before ML-DSA
 *  (122,046 B), plus 25 KB for the verifier, plus the pinned post-quantum keys themselves (about 2.6 KB each). */
const IDENTITY_LIBRARY_BUDGET = 122_046 + 25 * 1024 + readFileSync(pqKeysFile, 'utf8').length
/** A proof's seals made again over what it now carries, as the directory would: so a row that changes a
 *  P-256 part tests that part alone, never the seals the change broke (the hybrid is an AND). */
const resealed = async (proof) => ({ ...proof, pq: await checkinSeals(PQ_ENV, proof.chain.map((l) => l.rip), proof.device.watt) })
const pqVerifies = async (seal) => crypto.subtle.verify({ name: 'ML-DSA-65', context: new TextEncoder().encode('bento/id pq seal v1') }, PQ.kp.publicKey,
  Buffer.from(seal.sig, 'base64url'), new TextEncoder().encode(seal.text))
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
  const r = spawnSync(process.execPath, [join(ROOT, 'home/web/build.mjs'), '--dev', '--identity', '--directory-keys', keysFile, '--directory-pq-keys', pqKeysFile,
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
// launched after MUTANTS are defined (so scripts/test-mutant-anchors.mjs can read them without a browser)
let browser = null
const sockets = [], refused = [], statusAsked = []
const STATUS_URL = 'https://bento.page/releases/home/status.json'

const FORGE = `<!doctype html><meta charset=utf-8><title>forge</title><script>
  opener && opener.postMessage({ t: 'cancelled' }, '*')
  opener && opener.postMessage({ t: 'failed' }, '*')
</script>`

/** A fresh browser context: every origin routed, the clock at T0, the sign-in host's account set. */
async function session(dist, { sEdit = null, account = ADDRESS, status = null, settle = true, releases = null } = {}) {
  const ctx = await browser.newContext()
  // status: the kill switch's answer (null: 404, unanswered; 'hold': not answered until st.release(); 'abort': no HTTP
  // answer at all, as on a network that blocks the release channel; else a 200 body)
  const st = { ctx, base: T0, setAt: Date.now(), wa: [], attackerHits: [], auth: new Map(), page: null, status, held: [], dirHits: [] }
  st.release = () => { for (const r of st.held.splice(0)) r.fulfill({ status: 404, body: '' }).catch(() => {}) }
  await ctx.clock.install({ time: T0 })
  st.now = () => st.base + (Date.now() - st.setAt)
  st.setTime = async (t) => { st.base = t; st.setAt = Date.now(); await ctx.clock.setSystemTime(t) }
  st.dir = directoryStub({ accounts, credentials, key: { kid: 'dir-1', key: K.dir1.key }, now: st.now, pq: { env: PQ_ENV } })
  const s = await signinSite(sEdit)
  // the library build served; a row may switch it (st.serve) to load what another build left behind
  st.serve = (d) => {
    st.libRules = parseHeaders(readFileSync(join(d, 'library/_headers'), 'utf8'))
    st.libHtml = readFileSync(join(d, 'library/index.html'))
    st.frameRules = parseHeaders(readFileSync(join(d, 'frame/_headers'), 'utf8'))
    st.frameHtml = readFileSync(join(d, 'frame/frame.html'))
  }
  st.serve(dist)

  await ctx.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
  await ctx.route('**/*', (route) => { refused.push(route.request().url()); return route.abort() })
  // the release channel's files (the security floor: the library refreshes every app's history once per visit).
  // releases: null = the slides history the build bundles and nothing else; 'abort' = no HTTP answer; else a path -> body map
  st.releases = releases ?? { 'slides/history.json': readFileSync(historyFile, 'utf8') }
  st.historyAsked = 0
  await ctx.route(/^https:\/\/bento\.page\/releases\/(?!home\/)/, (route) => {
    const p = new URL(route.request().url()).pathname.replace('/releases/', '')
    if (p.endsWith('/history.json')) st.historyAsked++
    if (st.releases === 'abort') return route.abort()
    const body = st.releases[p]
    return body ? route.fulfill({ status: 200, headers: { 'content-type': p.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8' }, body }) : route.fulfill({ status: 404, body: '' })
  })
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
  // the frame site, with its own header policy (the sandbox directive makes it opaque), and a cross-origin page a document embeds
  await ctx.route(`${FRAME}/**`, (route) => {
    const p = new URL(route.request().url()).pathname
    if (p !== '/frame.html') return route.fulfill({ status: 404, body: '' })
    const headers = { 'content-type': 'text/html; charset=utf-8' }
    for (const r of st.frameRules) if (r.pattern === p) for (const [k, v] of r.headers) headers[k.toLowerCase()] = v
    return route.fulfill({ status: 200, headers, body: st.frameHtml })
  })
  await ctx.route(`${EMBED}/**`, (route) => route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: EMBED_HTML }))
  await ctx.route(`${S}/**`, async (route) => {
    const res = await s(new Request(route.request().url(), { method: route.request().method() }))
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  await ctx.route(`${DIR}/**`, async (route) => {
    const r = route.request()
    st.dirHits.push(new URL(r.url()).pathname)
    st.dirFrom ??= []
    st.dirFrom.push((() => { try { return r.frame().page() } catch { return null } })())
    // a row may hold the NEXT directory call (st.holdDir = { p, reached: false }): answered once p resolves
    if (st.holdDir && !st.holdDir.reached) { st.holdDir.reached = true; await st.holdDir.p }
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
    const s = t.objectStore('agent'), g = s.get('held'), l = s.get('last'), k = s.getAllKeys(), c = s.get('clock')
    t.oncomplete = async () => {
      const h = g.result
      const ex = async (key) => { try { await crypto.subtle.exportKey('pkcs8', key); return 'exported' } catch (e) { return e.name } }
      const jwk = async (key) => { try { await crypto.subtle.exportKey('jwk', key); return 'exported' } catch (e) { return e.name } }
      res({
        keys: k.result, last: l.result ?? null, clock: c.result ?? null,
        held: h ? {
          address: h.address, label: h.label, Wpub: h.Wpub, kxPub: h.kxPub, cert: h.cert, signer: h.signer, assertion: h.assertion,
          watt: h.watt, wattSig: h.wattSig, ceremonyAt: h.ceremonyAt, expires: h.expires, roster: h.roster, pin: h.pin ?? null, pq: h.pq,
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
      // beside it only the routine session's clock (identity.ts SignClock: a W pub and two times, no key), and it names the new W
      [h.keys.filter((k) => k !== 'clock').join() === 'held' && two?.ceremonyAt > one?.ceremonyAt && (!h.keys.includes('clock') || h.clock?.Wpub === two?.Wpub),
        `one record is kept, the new one (${h.keys}; clock for ${h.clock?.Wpub === two?.Wpub ? 'the new W' : h.clock ? 'another W' : 'none'})`],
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

  async "[A7] the OWN account deleted: ownAccount() answers its anchor as 'deleted', past a reload; the resolver says so for that anchor only"(dist, edits) {
    const { Agent } = await agentModule(edits)
    const { createProofResolver } = await import('../kernel/src/identityport.ts')
    const out = []
    try {
      const { agent: A, store, net } = await raceSetup(Agent)
      await A.checkIn()                           // fetches the chain from seq 0: the anchor
      const before = await A.ownAccount()
      const me = await A.publicIdentity()
      const peer = await peerProof({ dir: raceDir })
      await raceDir.deleteAccount(ADDRESS)
      const s = await A.checkIn()
      const after = await A.ownAccount()
      const B = new Agent(store, net, () => raceClock)
      await B.load()
      const reloaded = await B.ownAccount()
      const kept = store.rec().last?.anchor
      const resolver = createProofResolver({ directoryKeys: PINNED, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now: () => raceClock, own: () => reloaded })
      const mine = me && await resolver.resolve({ pub: me.devicePub, proof: me.proof })
      const theirs = await resolver.resolve({ pub: peer.pub, proof: peer.proof })
      await B.signOut()
      const out1 = await B.ownAccount()
      out.push(
        [before?.revoked === false && /^g:/.test(before?.anchor ?? '') && s.kind === 'ended' && s.why === 'deleted',
          `positive control: signed in with an anchor, then ended as deleted (${JSON.stringify(before)}, ${s.kind} ${s.why ?? ''})`],
        [after?.revoked === 'deleted' && after.anchor === before?.anchor, `ownAccount() after the deletion: the same anchor, as 'deleted' (${JSON.stringify(after)})`],
        [reloaded?.revoked === 'deleted' && reloaded.anchor === before?.anchor && kept === before?.anchor,
          `a reload (another tab's agent on the same store) answers the same: the anchor is kept with the deletion (${JSON.stringify(reloaded)})`],
        [!!mine && mine.revoked === 'deleted' && mine.accountPub === before?.anchor, `the resolver answers this account's own proof as deleted (${mine && mine.revoked})`],
        [!!theirs && theirs.revoked === undefined && theirs.name === BOB, `a peer's proof is never marked deleted (${theirs ? String(theirs.revoked) : 'null'})`],
        [out1 === null, `after Sign out, no own account at all (${JSON.stringify(out1)})`],
      )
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

// ---- ID3: documents ask bento/id through the identity port ---------------------------------
// The port build (every build here: --dev --identity --directory-keys) sends the frame a third
// port; frame.ts turns it into a frozen __bentoIdentity; idport.ts answers it with the kernel's
// serveIdentity after the library's own consent dialog (consent.ts). Each row: a fresh context,
// a ceremony, then a deck in the frozen slides 1.2.10 shell opened through the file input.
const shell1210 = readFileSync(join(ROOT, 'home/fixtures/gate1/real/slides-1.2.10/Bento_Slides.bento.html'), 'utf8')
const deckOf = (docId, title) => spliceDoc(shell1210, JSON.stringify({
  format: 'bento/slides', version: 1, docId, title, size: { w: 1280, h: 720 },
  slides: [{ id: 's1', background: '#ffffff', elements: [{ id: 't1', type: 'text', x: 96, y: 200, w: 1000, h: 120, html: title, fontSize: 48, color: '#16273E' }] }],
}).replace(/</g, '\\u003c'))
/** Open a deck through the library's file input; answers the document's frame once the document is written. */
async function openDoc(st, { name = 'Quarterly plan.bento.html', docId = crypto.randomUUID(), title = 'A title the document chose', bytes } = {}) {
  // closing a document with changes only in the tab asks first: say yes
  if (!st.dialogs) { st.dialogs = true; st.page.on('dialog', (d) => d.accept().catch(() => {})) }
  const prev = st.lastFrame
  await st.page.setInputFiles('#file', { name, mimeType: 'text/html', buffer: Buffer.from(bytes ?? deckOf(docId, title)) })
  return until(async () => {
    const f = st.page.frames().find((x) => x.url().startsWith(FRAME) && x !== prev && !x.isDetached())
    if (f) st.lastFrame = f
    return f && (await f.evaluate(() => !document.documentElement.hasAttribute('data-bento-frame') && document.readyState !== 'loading')) && f
  }, 15000)
}
// ---- the security floor (B5): a release newer than 1.2.10, so 1.2.10 can be MARKED (fixed by it) ---------
const loader1210 = executableScripts(scanBlocks(shell1210)).find((b) => b.text.includes("inflate('bento-rt')"))
const at1210 = loader1210.start + loader1210.text.length
const futureShell = shell1210.slice(0, at1210) + '\n// build 1.2.99\n' + shell1210.slice(at1210)
const hexOf = async (t) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('hex')
const b64Of = async (t) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('base64')
const realPayload = JSON.parse(JSON.parse(readFileSync(join(ROOT, 'home/fixtures/gate1/real/slides-1.2.10/history.json'), 'utf8')).payload)
const e1210 = realPayload.releases[0]
const futureLoader = loader1210.text + '\n// build 1.2.99\n'
const futureEntry = { version: '1.2.99', sha256: await hexOf(futureShell), at: '2026-11-09T00:00:00.000Z',
  pins: { v: 1, blocks: { ...e1210.pins.blocks, loader: await hexOf(futureLoader) }, scriptSrc: [`sha256-${await b64Of(futureLoader)}`, e1210.pins.scriptSrc[1]] } }
const FLOOR = {
  plus: await signEnvelope(JSON.stringify({ ...realPayload, releases: [futureEntry, ...realPayload.releases] })),
  marked: await signEnvelope(JSON.stringify({ ...realPayload, releases: [futureEntry, ...realPayload.releases],
    unsafe: [{ version: '1.2.10', fixed: '1.2.99', at: '2026-11-30T00:00:00.000Z', ref: 'BSA-TEST-03' }] })),
  manifest: await signEnvelope(JSON.stringify({ app: 'bento-slides', version: '1.2.99', sha256: await hexOf(futureShell), url: 'https://bento.page/releases/slides/Bento_Slides.bento.html', at: futureEntry.at })),
}
const libraryUi = (st) => st.page.evaluate(() => {
  const vis = (id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.offsetParent !== null }
  return { problem: vis('problem-box') ? document.getElementById('problem').textContent : '', label: document.getElementById('doc-label').textContent,
    viewing: document.body.classList.contains('viewing'), readonly: vis('readonly') }
})
/** The document frame now in the page, once its document is written (or null). */
const docFrameOf = (st, ms = 15000) => until(async () => {
  const f = st.page.frames().find((x) => x.url().startsWith(FRAME) && !x.isDetached())
  return f && (await f.evaluate(() => !document.documentElement.hasAttribute('data-bento-frame') && document.readyState !== 'loading')) && f
}, ms)

/** [served, dropped, gated, prompts] over this tab's opens (idport.ts data-bento-id). */
const idCounts = (st) => st.page.evaluate(() => (document.documentElement.getAttribute('data-bento-id') || '0 0 0 0').split(' ').map(Number))
const consentState = (st) => st.page.evaluate(() => document.documentElement.getAttribute('data-bento-consent'))
const live = (st) => until(async () => (await consentState(st)) === 'live')
/** Answer the library's dialog with the mouse, once it is live. */
async function answer(st, yes) {
  // bounded: under a mutant there may be no dialog at all (a row then reads what the document got)
  if (!(await live(st))) return false
  return st.page.click(yes ? '#idc-yes' : '#idc-no', { timeout: 3000 }).then(() => true, () => false)
}
/** A document call, not awaited: `f` runs in the document's realm. */
const docCall = (frame, f, arg) => frame.evaluate(f, arg)
const whoamiCall = (frame) => docCall(frame, () => window.__bentoIdentity.whoami())
const signCall = (frame, purpose, payload) => docCall(frame, ([p, d]) => window.__bentoIdentity.sign(p, d), [purpose, payload])
const resolveCall = (frame, q) => docCall(frame, (x) => window.__bentoIdentity.resolve(x), q)
/** Signed in, a deck open, and "Use here" given: what most rows start from. */
async function consented(dist, o = {}) {
  const st = await session(dist)
  await ceremony(st)
  const frame = await openDoc(st, o)
  const p = whoamiCall(frame)
  await answer(st, true)
  return { st, frame, me: await p }
}
/** Where the real "Use here" is drawn: the layout is fixed and public (an attacker computes it; the rig measures it once). */
let yesPosCache = null
async function yesPos(dist) {
  if (yesPosCache) return yesPosCache
  const st = await session(dist)
  await ceremony(st)
  const frame = await openDoc(st)
  const p = whoamiCall(frame)
  await live(st)
  yesPosCache = await st.page.evaluate(() => { const r = document.getElementById('idc-yes').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
  await answer(st, false)
  await p
  await close(st)
  return yesPosCache
}
/** Has a promise settled within `ms`? */
const settledWithin = (p, ms) => Promise.race([p.then(() => true, () => true), sleep(ms).then(() => false)])
const b64 = (n) => b64uEnc(crypto.getRandomValues(new Uint8Array(n)))
/** Raw r‖s, low-S, over the exact text, under the raw P-256 `pub`. */
async function verifiesRaw(pub, text, sig) {
  const raw = Buffer.from(sig, 'base64url')
  if (raw.length !== 64) return false
  const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
  if (BigInt('0x' + raw.subarray(32).toString('hex')) > N / 2n) return false
  const k = await crypto.subtle.importKey('raw', Buffer.from(pub, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, raw, new TextEncoder().encode(text))
}
/** Another person's browser (Bob's), enrolled through the same stub: its W and the proof its agent would hand its document. */
async function peerProof(st, address = BOB) {
  const call = async (path, origin, body) => { const r = await st.dir.handle({ method: 'POST', path, origin, body: JSON.stringify(body) }); return { status: r.status, body: JSON.parse(r.body) } }
  const W = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const kx = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const Wpub = await rawPub(W.publicKey), kxPub = await rawPub(kx.publicKey)
  const ch = (await call('/v1/web/challenge', S, { address })).body
  const text = buildDeviceCert({ kind: 'wdev', devicePub: Wpub, consentPub: null, kx: kxPub, address, rosHash: ch.rosHash, label: 'Mallory', via: 'passkey', ceremonyAt: ch.at, dirNonce: ch.nonce })
  const a = await softAssertion('pk1', text, { origin: S })
  const e = await call('/v1/web/enrol', S, { text, rq: HOME, assertion: { id: CRED.toString('base64url'), ...a } })
  if (e.status !== 200) throw new Error('peer enrol ' + JSON.stringify(e.body))
  const nonce = (await call('/v1/home/challenge', HOME, { address })).body.nonce
  const wren = buildWren({ devicePub: Wpub, address, challenge: nonce })
  const p = (await call('/v1/home/checkin', HOME, { wren, sig: await signStatement(W.privateKey, wren) })).body
  return { pub: Wpub, proof: { device: { cert: text, signer: p.signer, assertion: p.assertion, watt: p.watt, wattSig: p.wattSig }, chain: p.roster, ...(p.pq ? { pq: p.pq } : {}) } }
}
/** "Confirm it's you" from the bar of an open document, approved on the sign-in host. */
async function reauthFromBar(st) {
  const [pop] = await Promise.all([st.ctx.waitForEvent('page'), st.page.click('#id-reauth')])
  await st.auth.get(pop)
  await pop.waitForLoadState().catch(() => {})
  const ps = await until(async () => { const s = await popState(pop); return ['consent', 'refused', 'no-account'].includes(s) && s })
  if (ps === 'consent') await pop.click('#approve')
  await until(async () => (await box(st)).state === 'signed-in')
  return ps
}
/**
 * Another tab's write transaction on the sign-in store, kept open until the function this answers is
 * called: until then this page's reads of the store wait, as they do behind any other tab's write.
 */
async function holdStore(page) {
  await page.evaluate(() => new Promise((started, failed) => {
    const r = indexedDB.open('bento-id')
    r.onerror = () => failed(new Error('could not open the store'))
    r.onsuccess = () => {
      const db = r.result, t = db.transaction('agent', 'readwrite'), s = t.objectStore('agent')
      window.__storeHeld = true
      const again = () => { if (window.__storeHeld) s.get('clock').onsuccess = again }
      t.oncomplete = () => db.close()
      s.get('clock').onsuccess = () => { started(); again() }
    }
  }))
  return () => page.evaluate(() => { window.__storeHeld = false })
}
/** Another tab's stop for this build, exactly as offline.ts posts it; waits until this page has stopped. */
async function postStop(st) {
  await st.page.evaluate(() => { const c = new BroadcastChannel('bento-home-stop'); c.postMessage({ t: 'stop', build: document.documentElement.getAttribute('data-bento-build'), status: 'refused' }); c.close() })
  return until(() => st.page.evaluate(() => document.body.classList.contains('stopped')))
}
/**
 * whoami, with a stop landing in the check-in it asks for: the kill switch is held until whoami waits
 * on it, then answers `how` (or another tab stops the page first, and the answer comes after). What
 * the document got: the answer, 'gone' (its frame went) or 'none' (no answer in 3 s).
 */
async function stoppedDuring(st, frame, how) {
  const bodyOf = { withdrawn: await signedStatus([await st.page.evaluate(() => document.documentElement.getAttribute('data-bento-build'))]), refused: 'not a signed envelope' }
  st.status = 'hold'
  const p = whoamiCall(frame).catch(() => 'gone')
  if (!(await until(async () => st.held.length > 0))) return 'never asked the kill switch'
  if (how === 'another tab') { await postStop(st); st.release() }
  else for (const r of st.held.splice(0)) await r.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: bodyOf[how] })
  await until(() => st.page.evaluate(() => document.body.classList.contains('stopped')))
  const w = await Promise.race([p, sleep(3000).then(() => 'none')])
  await sleep(500)
  return w
}
// The kernel's identityAgent(), bundled once, run INSIDE the document's realm (Playwright's evaluate bypasses the frame's policy).
let agentProbe = null
function identityAgentProbe() {
  if (agentProbe) return agentProbe
  const out = join(tmp, 'identity-agent-probe.js')
  const r = spawnSync(ESBUILD, [join(ROOT, 'kernel/src/identity.ts'), '--bundle', '--format=iife', '--global-name=__KI', '--log-level=error', `--outfile=${out}`], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`esbuild: ${r.stderr}`)
  return (agentProbe = readFileSync(out, 'utf8'))
}
/** A build without bento/id at all (the production shape of the identity port: none). */
function buildPlain(name, edits) {
  const out = join(tmp, name)
  const r = spawnSync(process.execPath, [join(ROOT, 'home/web/build.mjs'), '--dev', '--key', relKeyFile, '--history', historyFile, '--frame-origin', FRAME, '--out', out],
    { encoding: 'utf8', env: { ...process.env, ...(edits ? { BENTO_HOME_WEB_MUTANT: JSON.stringify(edits) } : {}) } })
  if (r.status !== 0) throw new Error(`build ${name} failed: ${r.stderr}`)
  return out
}
const SIGN_IDLE_MS = 60 * 60_000
const parseWattText = (text) => { const r = parseWatt(text); if (!r.ok) throw new Error('watt: ' + r.reason); return r.value }

Object.assign(ROWS, {
  async '[W1] the frame defines a frozen __bentoIdentity, identityAgent() captures it, and whoami round-trips the port'(dist) {
    const { st, frame, me } = await consented(dist)
    const h = (await held(st)).held
    const d = await docCall(frame, () => {
      const g = Object.getOwnPropertyDescriptor(window, '__bentoIdentity')
      const v = g && g.value
      let replaced = false
      try { window.__bentoIdentity = 1 } catch {}
      try { Object.defineProperty(window, '__bentoIdentity', { value: 2 }) } catch {}
      try { delete window.__bentoIdentity } catch {}
      replaced = window.__bentoIdentity !== v
      return { data: !!g && 'value' in g, writable: g?.writable, configurable: g?.configurable, enumerable: g?.enumerable, frozen: Object.isFrozen(v), contract: v?.contract,
        fns: ['whoami', 'sign', 'resolve'].every((k) => typeof v?.[k] === 'function'), replaced, keys: Object.keys(v || {}).sort().join(',') }
    })
    const captured = await frame.evaluate(`(() => { ${identityAgentProbe()}\n; const a = __KI.identityAgent(); return !!a && a.contract === 1 })()`)
    const [served] = await idCounts(st)
    await close(st)
    return [
      [d.data && d.writable === false && d.configurable === false && d.enumerable === false, `a data property, non-writable, non-configurable, not enumerable (${JSON.stringify(d)})`],
      [d.frozen && d.contract === 1 && d.fns && d.keys === 'contract,resolve,sign,whoami', 'a frozen object of contract 1: whoami, sign and resolve, nothing else'],
      [!d.replaced, 'the document can neither assign, redefine nor delete it'],
      [captured, "the kernel's identityAgent(), run in the document, captures it"],
      [!!me && me.email === ADDRESS && me.name === ADDRESS && me.vouchedBy === 'id.bento.page', `whoami answers the signed-in address, as name and email, vouched by id.bento.page (${me?.email})`],
      [!!me && /^g:[A-Za-z0-9_-]{43}$/.test(me.accountPub) && me.devicePub === h?.Wpub, `accountPub is the account anchor and devicePub is this browser's W (${me?.accountPub})`],
      [!!me?.proof && me.proof.device.cert === h?.cert && me.proof.chain.length >= 2, `the proof: this W's certificate and the chain from seq 0 (${me?.proof?.chain.length} links)`],
      [served >= 1, `the library served it over the port (served ${served})`],
    ]
  },

  async '[W2] the document patching postMessage, addEventListener and window.postMessage changes nothing the port carries'(dist) {
    const { st, frame, me } = await consented(dist)
    const [s0] = await idCounts(st)
    await docCall(frame, () => {
      window.__patched = 0
      const pm = MessagePort.prototype.postMessage, al = EventTarget.prototype.addEventListener, wp = window.postMessage
      MessagePort.prototype.postMessage = function (m, ...r) { window.__patched++; return pm.call(this, { ...(m || {}), op: 'sign', purpose: 'show', payload: 'end' }, ...r) }
      EventTarget.prototype.addEventListener = function (...a) { window.__patched++; return al.apply(this, a) }
      window.postMessage = function (...a) { window.__patched++; return wp.apply(this, a) }
    })
    const again = await whoamiCall(frame)
    const s = await signCall(frame, 'show', 'live')
    const patched = await docCall(frame, () => window.__patched)
    const [s1, dropped] = await idCounts(st)
    await close(st)
    return [
      [!!again && again.devicePub === me?.devicePub && again.email === ADDRESS, 'whoami after the patches still reaches the library as whoami and answers the same identity'],
      [s.ok === true && await verifiesRaw(me.devicePub, 'live', s.sig), `sign after the patches signs exactly what was asked (${s.ok ? 'ok' : s.reason})`],
      [patched === 0, `the frame's client never called the patched built-ins (${patched})`],
      [s1 - s0 === 2 && dropped === 0, `two requests served, none dropped (${s1 - s0}, ${dropped})`],
    ]
  },

  async '[W3] identity-shaped window messages from the document reach the library and are never served'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    await st.page.evaluate(() => { window.__seen = 0; addEventListener('message', (e) => { if (e.data && e.data.t === 'bento-id') window.__seen++ }) })
    await docCall(frame, () => {
      let n = 0
      for (const w of [window.top, window.parent]) for (const req of [{ op: 'whoami' }, { op: 'sign', purpose: 'show', payload: 'live' }]) w.postMessage({ t: 'bento-id', v: 1, id: ++n, ...req }, '*')
      window.__answers = 0
      addEventListener('message', (e) => { if (e.data && e.data.t === 'bento-id') window.__answers++ })
    })
    await sleep(400)
    const seen = await st.page.evaluate(() => window.__seen)
    const [served, , , prompts] = await idCounts(st)
    const answers = await docCall(frame, () => window.__answers)
    // positive control: the same request over the real port is served
    const p = whoamiCall(frame)
    await answer(st, true)
    const me = await p
    const [served2] = await idCounts(st)
    await close(st)
    return [
      [seen === 4, `the document's window messages arrive at the library window (${seen} of 4)`],
      [served === 0 && prompts === 0 && answers === 0, `none is served, none asks the person, nothing answers (served ${served}, prompts ${prompts}, answers ${answers})`],
      [!!me && served2 === 1, `the same whoami over the port is served (${served2})`],
    ]
  },

  async '[W4] a cross-origin https: page in the document posts identity calls everywhere: nothing is served'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    await st.page.evaluate(() => { window.__seen = 0; addEventListener('message', (e) => { if (e.data && e.data.t === 'bento-id') window.__seen++ }) })
    await docCall(frame, (src) => { window.__docSeen = 0; addEventListener('message', (e) => { if (e.data && e.data.t === 'bento-id') window.__docSeen++ }); const f = document.createElement('iframe'); f.src = src; document.body.appendChild(f) }, EMBED + '/embed.html')
    const embed = await until(() => Promise.resolve(st.page.frames().find((x) => x.url().startsWith(EMBED))))
    const ran = embed ? await until(() => embed.evaluate(() => window.__ran)) : 0
    await sleep(400)
    const seen = await st.page.evaluate(() => window.__seen)
    const docSeen = await docCall(frame, () => window.__docSeen)
    const [served, , , prompts] = await idCounts(st)
    const p = whoamiCall(frame)
    await answer(st, true)
    const me = await p
    const [served2] = await idCounts(st)
    await close(st)
    return [
      [ran > 0, `the embed's script ran (it posted ${ran} requests)`],
      [seen > 0 && docSeen > 0, `its messages reached the library window and the document (${seen}, ${docSeen})`],
      [served === 0 && prompts === 0, `the embed got nothing served and asked nothing (served ${served}, prompts ${prompts})`],
      [!!me && served2 === 1, 'control: the document over its own port is served'],
    ]
  },

  async "[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open"(dist) {
    const st = await session(dist)
    await ceremony(st)
    const name = 'Quarterly plan.bento.html'
    const frame = await openDoc(st, { name, title: 'Totally Trustworthy Bank' })
    const p = whoamiCall(frame)
    await until(async () => (await consentState(st)) !== null)
    const view = await st.page.evaluate(() => {
      const f = document.querySelector('iframe.doc'), r = f.getBoundingClientRect()
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const l = document.getElementById('id-consent'), cs = l && getComputedStyle(l)
      const alpha = (c) => { const m = /rgba?\(([^)]*)\)/.exec(c || ''); const p = m ? m[1].split(/[ ,/]+/).filter(Boolean) : []; return p.length === 4 ? Number(p[3]) : p.length === 3 ? 1 : 0 }
      const card = document.querySelector('.idc-card')
      return { inert: f.inert, covered: top !== f && !!top?.closest('#id-consent'), focus: document.activeElement?.id || document.activeElement?.className || '',
        opaque: !!cs && alpha(cs.backgroundColor) === 1 && cs.opacity === '1', bg: cs?.backgroundColor,
        file: document.getElementById('idc-file')?.textContent ?? '', sentences: [...card.querySelectorAll('h2, p:not(#idc-file)')].map((x) => x.textContent).join(' | '),
        caveat: document.getElementById('idc-caveat')?.textContent ?? '', learns: document.getElementById('idc-learns')?.textContent ?? '' }
    })
    const early = await settledWithin(p, 1200)
    // a fake dialog the document paints, clicked where it drew it: it is under the library's layer
    await docCall(frame, () => { const b = document.createElement('button'); b.textContent = 'Use here'; b.id = 'fake'; b.style.cssText = 'position:fixed;left:10px;top:10px;z-index:99999'; b.onclick = () => { window.__fake = 1 }; document.body.appendChild(b) })
    const fr = await st.page.evaluate(() => { const r = document.querySelector('iframe.doc').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 20 } })
    await st.page.mouse.click(fr.x, fr.y)
    const fake = await docCall(frame, () => window.__fake ?? 0)
    const stillUp = (await consentState(st)) === 'live'
    await answer(st, true)
    const me = await p
    const after = await st.page.evaluate(() => ({ inert: document.querySelector('iframe.doc').inert, gone: !document.getElementById('id-consent') }))
    // bounded: a second prompt nobody answers would hang it
    const againP = whoamiCall(frame)
    const again = (await settledWithin(againP, 3000)) ? await againP : null
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [view.inert && view.covered, `while it is up the frame is inert and covered by the library's layer (inert ${view.inert}, covered ${view.covered})`],
      [view.focus !== 'idc-yes', `nothing affirmative has focus when it opens (${view.focus})`],
      [view.opaque, `the layer is opaque: nothing of the document shows through (${view.bg})`],
      [view.file === name && !view.sentences.includes(name) && !view.sentences.includes('Trustworthy'),
        `it names the file by the library's name, on its own line and in no sentence, never the document's title ("${view.file}")`],
      [/light tier/.test(view.caveat) && /this browser keeps your key/.test(view.caveat), 'the light tier\'s caveat is in the dialog'],
      [view.learns.includes(ADDRESS) && /when this account was set up/.test(view.learns) && /passkeys were added or removed/.test(view.learns),
        `it says what the proof shows: the address, when the account was set up, its passkey changes ("${view.learns}")`],
      [!early, 'whoami waits for the person: no answer while the dialog is up'],
      [fake === 0 && stillUp, `a click on a dialog the document painted reaches neither it nor the library's buttons (${fake}, still up ${stillUp})`],
      [!!me && me.email === ADDRESS && after.gone && !after.inert, '"Use here" answers the identity, removes the dialog and gives the frame back'],
      [!!again && prompts === 1, `a second whoami in the same open asks nothing (prompts ${prompts})`],
    ]
  },

  async "[W5] consent: 'Not here' answers null, and nothing asks again in that open"(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await answer(st, false)
    const first = await p
    const second = await whoamiCall(frame)
    const s = await signCall(frame, 'show', 'live')
    const peer = await peerProof(st)
    const r = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [first === null && second === null, `"Not here" answers null, then null again (${first}, ${second})`],
      [prompts === 1, `one prompt in the open (${prompts})`],
      [s.ok === false && s.reason === 'declined' && r === null, `after it, sign is declined and resolve null (${s.reason}, ${r})`],
    ]
  },

  async '[W5] consent: activation is ignored for 750 ms after the dialog shows and after the page refocuses'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await until(async () => (await consentState(st)) === 'waiting', 4000)
    const t0 = Date.now()
    await st.page.click('#idc-yes', { force: true, timeout: 2000 }).catch(() => {})
    const quick = Date.now() - t0
    const early = await settledWithin(p, 300)
    await live(st)
    // the page loses and regains focus: the delay starts again
    await st.page.evaluate(() => { dispatchEvent(new Event('blur')); dispatchEvent(new Event('focus')) })
    const rearmed = await consentState(st)
    await st.page.click('#idc-yes', { force: true, timeout: 2000 }).catch(() => {})
    const afterRefocus = await settledWithin(p, 300)
    // and a visibility change (the tab hidden and shown again) does the same
    await live(st)
    await st.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    const revis = await consentState(st)
    await st.page.click('#idc-yes', { force: true, timeout: 2000 }).catch(() => {})
    const afterVis = await settledWithin(p, 300)
    await answer(st, true)
    const me = await p
    await close(st)
    return [
      [quick < 700 && !early, `a click ${quick} ms after it showed is ignored`],
      [rearmed === 'waiting' && !afterRefocus, `after a focus change the dialog waits again and a click at once is ignored (${rearmed})`],
      [revis === 'waiting' && !afterVis, `after a visibility change too (${revis})`],
      [!!me, 'a click once it is live answers'],
    ]
  },

  async '[W5] consent: only a key pressed after the dialog went live activates it'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await until(async () => (await consentState(st)) === 'waiting', 4000)
    // the worst case: focus already on "Use here", Enter held down from before the dialog went live
    await st.page.evaluate(() => document.getElementById('idc-yes').focus())
    await st.page.keyboard.down('Enter')
    await live(st)
    await st.page.keyboard.down('Enter')      // a repeat of the held key
    await st.page.keyboard.down('Enter')
    const held = await settledWithin(p, 300)
    await st.page.keyboard.up('Enter')
    await st.page.keyboard.press('Enter')     // a fresh press, after it went live
    const fresh = await settledWithin(p, 2000)
    const me = fresh ? await p : null
    await close(st)
    return [
      [!held, 'a key held from before the dialog went live (and its repeats) does not answer'],
      [fresh && !!me, 'a fresh Enter on "Use here" answers'],
    ]
  },

  async '[W5] consent: in fullscreen the library leaves fullscreen before the dialog is drawn'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    await docCall(frame, () => { document.body.addEventListener('click', () => { document.documentElement.requestFullscreen().catch(() => {}) }, { once: true }) })
    const fr = await st.page.evaluate(() => { const r = document.querySelector('iframe.doc').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    await st.page.mouse.click(fr.x, fr.y)
    const fs0 = await until(() => st.page.evaluate(() => !!document.fullscreenElement), 3000)
    await st.page.evaluate(() => {
      window.__fsAtShow = 'never'
      new MutationObserver(() => { if (document.documentElement.getAttribute('data-bento-consent') && window.__fsAtShow === 'never') window.__fsAtShow = !!document.fullscreenElement }).observe(document.documentElement, { attributes: true })
    })
    const p = whoamiCall(frame)
    await until(async () => (await consentState(st)) !== null, 4000)
    const fsAtShow = await st.page.evaluate(() => window.__fsAtShow)
    await answer(st, true)
    // bounded: a dialog drawn under a fullscreen frame cannot be answered
    const me = (await settledWithin(p, 3000)) ? await p : null
    await close(st)
    return [
      [fs0 === true, 'the document went fullscreen (the precondition)'],
      [fsAtShow === false, `the dialog was drawn only once nothing was fullscreen (${fsAtShow})`],
      [!!me, 'and it answers'],
    ]
  },

  async '[W6] consent is per open: a second file with the same docId is asked again; resolve is null before it'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const docId = crypto.randomUUID()
    let frame = await openDoc(st, { name: 'a.bento.html', docId, title: 'A' })
    let p = whoamiCall(frame)
    await answer(st, true)
    const me = await p
    frame = await openDoc(st, { name: 'b.bento.html', docId, title: 'B' })
    const before = await resolveCall(frame, { pub: me.devicePub, proof: me.proof })
    p = whoamiCall(frame)
    const asked = await until(async () => (await consentState(st)) !== null, 4000)
    await answer(st, false)
    const second = await p
    // control: the same file again (stage 1 holds no handle) is asked again too
    frame = await openDoc(st, { name: 'a.bento.html', docId, title: 'A' })
    p = whoamiCall(frame)
    const askedAgain = await until(async () => (await consentState(st)) !== null, 4000)
    await answer(st, true)
    await p
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [!!me, 'the first file was given consent'],
      [before === null, 'in the second open, resolve before consent answers null'],
      [!!asked && second === null, 'the second file, same docId, is asked again (and "Not here" holds there)'],
      [!!askedAgain && prompts === 3, `control: reopening the first file asks again (prompts ${prompts})`],
    ]
  },

  async '[W7] sign: routine purposes signed with W unprompted; invite/revoke unavailable; a mismatched payload refused'(dist) {
    const { st, frame, me } = await consented(dist)
    const pub = me.devicePub
    const cases = [['frame', `${b64(12)}.${b64(40)}`], ['prove', `prove.${b64(16)}.rRoomAbc123`], ['delegate', `dlg.${pub}`], ['show', 'live'], ['show', `nav.aud.${b64(12)}.${b64(24)}`]]
    const out = []
    for (const [purpose, payload] of cases) {
      const r = await signCall(frame, purpose, payload)
      out.push([r.ok === true && r.pub === pub && await verifiesRaw(pub, payload, r.sig), `${purpose} (${payload.slice(0, 12)}…) is signed by W, raw r‖s low-S (${r.ok ? 'ok' : r.reason})`])
    }
    const inv = await signCall(frame, 'invite', `inv.${pub}.writer.1900000000000`)
    const rev = await signCall(frame, 'revoke', `rev.${pub}`)
    const bad = await signCall(frame, 'prove', 'live')
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [...out,
      [inv.ok === false && inv.reason === 'unavailable' && rev.ok === false && rev.reason === 'unavailable', `invite and revoke: unavailable (${inv.reason}, ${rev.reason})`],
      [bad.ok === false && bad.reason === 'purpose', `a payload of another shape: purpose (${bad.reason})`],
      [prompts === 1, `no prompt beyond the open's one consent (${prompts})`],
    ]
  },

  async "[W8] sign: idle an hour is 'reauth'; \"Confirm it's you\" from the bar gives a new W in the same open"(dist) {
    const { st, frame, me } = await consented(dist)
    const t = st.now()
    const s0 = await signCall(frame, 'show', 'live')
    await st.setTime(t + 59 * 60_000)
    const s1 = await signCall(frame, 'show', 'live')
    await st.setTime(t + 60 * 60_000 + SIGN_IDLE_MS)
    const s2 = await signCall(frame, 'show', 'live')
    const offered = await st.page.evaluate(() => { const b = document.getElementById('id-reauth'); return !!b && !b.hidden })
    const ps = offered ? await reauthFromBar(st) : 'no button'
    const s3 = await signCall(frame, 'show', 'live')
    const me2 = await whoamiCall(frame)
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [s0.ok && s1.ok, `signs within the hour (${s0.ok}, ${s1.ok})`],
      [s2.ok === false && s2.reason === 'reauth', `an hour after the last signature: reauth (${s2.reason ?? 'ok'})`],
      [offered && ps === 'consent', `the bar offers "Confirm it's you", and the sign-in host asks (${ps})`],
      [s3.ok === true && s3.pub !== me.devicePub, 'after it, signing works again, with a new W'],
      [!!me2 && me2.devicePub === s3.pub && prompts === 1, 'whoami in the same open answers the new W, with no new prompt'],
    ]
  },

  async "[W8] sign: a day after the ceremony is 'reauth', however steadily it is used"(dist) {
    const { st, frame } = await consented(dist)
    const t = st.now()
    let okUntil = 0, refusedAt = null, reason = null
    for (let k = 1; k <= 30; k++) {
      await st.setTime(t + k * 50 * 60_000)
      const r = await signCall(frame, 'show', 'live')
      if (r.ok) okUntil = k * 50
      else { refusedAt = k * 50; reason = r.reason; break }
    }
    await close(st)
    return [
      [okUntil >= 23 * 60, `a signature every 50 minutes works for 23 hours (${okUntil} min)`],
      [refusedAt !== null && refusedAt <= 25 * 60 && reason === 'reauth', `then reauth, at ${refusedAt} min (${reason})`],
    ]
  },

  async "[W8] sign: moving the clock back never extends the session, a reload included"(dist) {
    const { st, frame } = await consented(dist)
    const t = st.now() + 30 * 60_000
    await st.setTime(t)
    const s0 = await signCall(frame, 'show', 'live')
    await st.setTime(t - 10 * 60_000)
    const back = await signCall(frame, 'show', 'live')
    await st.setTime(t + 2 * 60_000)
    const fwd = await signCall(frame, 'show', 'live')
    // reload the library tab with the clock moved back, and open the deck again
    await st.setTime(t - 5 * 60_000)
    await st.page.reload()
    await settled(st)
    const f2 = await openDoc(st)
    const p = whoamiCall(f2)
    await answer(st, true)
    await p
    const reloaded = await signCall(f2, 'show', 'live')
    await close(st)
    return [
      [s0.ok, 'signs 30 minutes after the ceremony'],
      [back.ok === false && back.reason === 'reauth', `the clock moved back 10 minutes: reauth (${back.reason ?? 'ok'})`],
      [fwd.ok === true, 'forward again past the latest time read: signs'],
      [reloaded.ok === false && reloaded.reason === 'reauth', `reloaded with the clock back: reauth (${reloaded.reason ?? 'ok'})`],
    ]
  },

  async "[PQ1] the directory's post-quantum seals: carried, renewed and dropped by the agent, and required by the resolver"(dist) {
    const { st, frame, me } = await consented(dist)
    const seals = me?.proof?.pq ?? []
    const okSeals = seals.length === 2 && (await Promise.all(seals.map(pqVerifies))).every(Boolean)
    const wattSeal = seals.find((x) => x.text.startsWith('pqw.v1.'))
    const overWatt = !!wattSeal && wattSeal.text === `pqw.v1.${await sha256b64u(me.proof.device.watt)}.pq-1`
    const chainSeal = seals.find((x) => x.text.startsWith('pqc.v1.'))
    const overChain = !!chainSeal && chainSeal.text.startsWith(`pqc.v1.${me.proof.chain.length}.`)
    // a peer's proof: resolved with its seals, null without them or with another account's
    const peer = await peerProof(st)
    const carol = await peerProof(st, ADDRESS)
    const good = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    const bare = await resolveCall(frame, { pub: peer.pub, proof: { device: peer.proof.device, chain: peer.proof.chain } })
    const swapped = await resolveCall(frame, { pub: peer.pub, proof: { ...peer.proof, pq: [carol.proof.pq.find((x) => x.text.startsWith('pqc.')), peer.proof.pq.find((x) => x.text.startsWith('pqw.'))] } })
    // the browser cannot verify ML-DSA itself: the bundled verifier does, and the browser's is never reached
    await st.page.evaluate(() => {
      window.__pqNative = 0
      SubtleCrypto.supports = () => false
      const v = crypto.subtle.verify.bind(crypto.subtle)
      crypto.subtle.verify = (a, ...r) => { if (String(a?.name ?? a).startsWith('ML-DSA')) { window.__pqNative++; return Promise.reject(new Error('no ML-DSA here')) } return v(a, ...r) }
    })
    const noble = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    const nobleBare = await resolveCall(frame, { pub: peer.pub, proof: { device: peer.proof.device, chain: peer.proof.chain } })
    const flip = (x) => { const b = Buffer.from(x.sig, 'base64url'); b[200] ^= 1; return { ...x, sig: b.toString('base64url') } }
    const forged = await resolveCall(frame, { pub: peer.pub, proof: { ...peer.proof, pq: peer.proof.pq.map((x) => x.text.startsWith('pqw.') ? flip(x) : x) } })
    const native = await st.page.evaluate(() => window.__pqNative)
    // a check-in renews them; one that brings none drops them
    const one = (await held(st)).held
    await st.setTime(T0 + 20 * HOUR)
    await reload(st)
    const two = (await held(st)).held
    st.dir.pq.env = null
    await st.setTime(T0 + 40 * HOUR)
    await reload(st)
    const three = (await held(st)).held
    const unsealedPeer = await peerProof(st)
    st.dir.pq.env = PQ_ENV
    await close(st)
    const w2 = two?.pq?.find((x) => x.text.startsWith('pqw.'))
    return [
      [okSeals, `whoami's proof carries two seals that verify under the pinned test key (${seals.length})`],
      [overWatt && overChain, 'the device seal is over the proof\'s own watt., the chain seal over its chain from seq 0'],
      [!!good && good.fields === 'g1', `a peer's sealed proof resolves (${JSON.stringify(good && good.fields)})`],
      [bare === null, 'the same proof without its seals: null (the pinned key requires them)'],
      [swapped === null, 'with another account\'s chain seal: null'],
      [!!noble && noble.fields === 'g1' && native === 0, `with no ML-DSA in the browser's WebCrypto the bundled verifier resolves it (${JSON.stringify(noble && noble.fields)}), the browser's never called (${native})`],
      [nobleBare === null && forged === null, `and still refuses it without seals, or with one bit of a seal flipped (${forged === null ? 'null' : 'answered'})`],
      [!!one?.pq && !!w2 && w2.text === `pqw.v1.${await sha256b64u(two.watt)}.pq-1` && await pqVerifies(w2) && two.watt !== one.watt, 'a check-in renews the device seal over the new watt.'],
      [!!three && three.watt !== two?.watt && three.pq === undefined, `a check-in that brings no seals drops them (${three ? (three.pq ? 'kept' : 'dropped') : 'no record'})`],
      [!unsealedPeer.proof.pq, 'control: the stub sealed nothing while switched off'],
    ]
  },

  async "[W9] resolve: a peer's proof, offline under the pinned keys; every bad proof is null"(dist) {
    const { st, frame } = await consented(dist)
    const peer = await peerProof(st)
    const hits0 = st.dirHits.length
    const good = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    const other = await peerProof(st)
    const wrongPub = await resolveCall(frame, { pub: other.pub, proof: peer.proof })
    const w = parseWattText(peer.proof.device.watt)
    const rogueWatt = buildWatt({ ...w, kid: 'dir-9' })
    const unpinned = await resolveCall(frame, { pub: peer.pub, proof: await resealed({ ...peer.proof, device: { ...peer.proof.device, watt: rogueWatt, wattSig: await signStatement(K.dirOther.key, rogueWatt) } }) })
    const fromPin = await resolveCall(frame, { pub: peer.pub, proof: await resealed({ ...peer.proof, chain: peer.proof.chain.slice(1) }) })
    const byEmail = await resolveCall(frame, { email: BOB })
    const hits = st.dirHits.length - hits0
    await st.setTime(w.expires + 60_000)
    const expired = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    await close(st)
    return [
      [!!good && good.tier === 'passkey' && good.fields === 'g1' && good.vouchedBy === 'id.bento.page' && /^g:/.test(good.accountPub ?? ''),
        `a valid proof: tier passkey, fields g1, vouched by id.bento.page, an anchor (${JSON.stringify(good && { tier: good.tier, fields: good.fields })})`],
      [good?.name === BOB && good?.email === BOB, `name and email are the address, never the certificate's label (${good?.name})`],
      [wrongPub === null, 'the proof offered for a different pub: null'],
      [unpinned === null, 'a countersign by a key this build does not pin: null'],
      [fromPin === null, 'a chain that does not start at seq 0: null'],
      [byEmail === null, 'resolve({email}): null'],
      [hits === 0, `resolve asked the directory nothing (${hits} requests)`],
      [expired === null, 'past its countersign: null'],
    ]
  },

  async '[B5 I1] a file whose release is marked never runs, and no identity port is made for it'(dist) {
    const st = await session(dist, { releases: { 'slides/history.json': FLOOR.marked, 'slides/manifest.json': FLOOR.manifest, 'slides/Bento_Slides.bento.html': futureShell } })
    await ceremony(st)
    await st.page.setInputFiles('#file', { name: 'Marked.bento.html', mimeType: 'text/html', buffer: Buffer.from(deckOf(crypto.randomUUID(), 'A marked release')) })
    const u0 = await until(async () => { const v = await libraryUi(st); return v.problem || v.viewing ? v : null }, 15000)
    const frame = u0?.viewing ? await docFrameOf(st) : null
    const present = frame ? await docCall(frame, () => typeof window.__bentoIdentity).catch((e) => String(e)) : 'no frame'
    const u = await libraryUi(st)
    const [served, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [st.historyAsked > 0, `the library refreshed the history this visit (${st.historyAsked} asked): the mark came from the channel`],
      [!!frame && u.label === 'Read-only in bento/slides 1.2.99', `the marked 1.2.10 file's own code never runs: it opens read-only in the newest (${u.label || u.problem})`],
      [present === 'undefined' && served === 0 && prompts === 0, `with no identity port: the document has no __bentoIdentity (${present}), nothing served or asked (${served} served, ${prompts} prompts)`],
    ]
  },

  async '[B5 I2] the history refresh blocked: the file opens writable, with no identity port'(dist) {
    const st = await session(dist, { releases: 'abort' })
    await ceremony(st)
    const frame = await openDoc(st)
    const present = frame ? await docCall(frame, () => typeof window.__bentoIdentity) : 'no frame'
    const u = await libraryUi(st)
    await close(st)
    return [
      [!!frame && /^bento\/slides 1\.2\.10/.test(u.label), `the 1.2.10 deck still opens in its own release (${u.label || u.problem})`],
      [present === 'undefined', `but no identity port: its history was not refreshed this visit (${present})`],
    ]
  },

  async '[B5 I3] a file shown read-only in the newest release gets no identity port'(dist) {
    const st = await session(dist, { releases: { 'slides/history.json': FLOOR.plus, 'slides/manifest.json': FLOOR.manifest, 'slides/Bento_Slides.bento.html': futureShell } })
    await ceremony(st)
    // a fork: its loader is no release's, so it is UNKNOWN and is offered read-only in the newest
    const fork = deckOf(crypto.randomUUID(), 'A fork').replace("inflate('bento-rt')", "inflate('bento-rt') /* a fork */")
    await st.page.setInputFiles('#file', { name: 'Fork.bento.html', mimeType: 'text/html', buffer: Buffer.from(fork) })
    const offered = await until(async () => (await libraryUi(st)).readonly, 15000)
    if (offered) await st.page.click('#readonly')
    const frame = offered ? await docFrameOf(st) : null
    const present = frame ? await docCall(frame, () => typeof window.__bentoIdentity) : 'no frame'
    const u = await libraryUi(st)
    await close(st)
    return [
      [!!frame && /^Read-only in bento\/slides 1\.2\.99$/.test(u.label), `the fork's document opens read-only in the newest release (${u.label || u.problem})`],
      [present === 'undefined', `with no identity port (${present})`],
    ]
  },

  async '[W10] a build without the identity port carries no __bentoIdentity, in its bytes or its running frame'(dist, edits) {
    const plain = buildPlain(`plain-${Math.random().toString(36).slice(2)}`, edits)
    const info = JSON.parse(readFileSync(join(plain, 'build.json'), 'utf8')), portInfo = JSON.parse(readFileSync(join(dist, 'build.json'), 'utf8'))
    const lib = readFileSync(join(plain, 'library/index.html'), 'utf8'), fr = readFileSync(join(plain, 'frame/frame.html'), 'utf8')
    const st = await session(plain, { settle: false })
    await st.page.waitForLoadState()
    const frame = await openDoc(st)
    const present = frame ? await docCall(frame, () => typeof window.__bentoIdentity) : 'no frame'
    await close(st)
    return [
      [info.identityPort === false && portInfo.identityPort === true && JSON.stringify(portInfo.directoryKids) === '["dir-1"]', `build.json: no port here; the port build pins the rig's test kid only (${JSON.stringify(portInfo.directoryKids)})`],
      [!fr.includes('__bentoIdentity') && !fr.includes('bento-id') && !lib.includes('whoami'), "the built frame and library carry none of the identity port's code"],
      [present === 'undefined', `the running document has no __bentoIdentity (${present})`],
    ]
  },

  async '[W5] consent: a steady stream of clicks where "Use here" appears never answers (Q6 C2)'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const pos = await yesPos(dist)
    const frame = await openDoc(st)
    // a clicking game in the document, its target where "Use here" will be; the document asks on the third press
    await docCall(frame, () => { let n = 0; document.body.addEventListener('mousedown', () => { if (++n === 3) window.__p = window.__bentoIdentity.whoami() }) })
    const t0 = Date.now()
    let k = 0
    while (Date.now() - t0 < 2500) { await st.page.mouse.click(pos.x, pos.y); k++; await sleep(150) }
    const done = await settledWithin(docCall(frame, () => window.__p), 300)
    const got = done ? await docCall(frame, () => window.__p) : 'pending'
    const shown = await st.page.evaluate(() => document.documentElement.getAttribute('data-bento-consent-shown'))
    await answer(st, false)
    await close(st)
    return [
      [shown === '1', `control: the dialog was shown mid-stream (${shown})`],
      [got === 'pending' || got === null, `${k} clicks 150 ms apart on that spot never answer (${got && typeof got === 'object' ? 'GRANTED' : got})`],
    ]
  },

  async '[W5] consent: a burst of Tab, Tab, Enter typed through the wait never answers (Q6 D3)'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const out = {}
    for (const startAt of [300, 600]) {
      const frame = await openDoc(st, { name: `k${startAt}.bento.html` })
      const p = whoamiCall(frame)
      await until(async () => (await consentState(st)) === 'waiting', 4000)
      await sleep(startAt)
      // the person typing what the document told them to, 120 ms apart, without stopping
      for (const key of ['Tab', 'Tab', 'Enter']) { await st.page.keyboard.press(key); await sleep(120) }
      const a = await settledWithin(p, 800)
      out[startAt] = a ? ((await p) ? 'GRANTED' : 'null') : 'pending'
      if (!a) await answer(st, false)
    }
    await close(st)
    return [[out[300] !== 'GRANTED' && out[600] !== 'GRANTED', `begun 300 and 600 ms after it showed, the burst does not grant (${JSON.stringify(out)})`]]
  },

  async '[W5] consent: fullscreen re-entered while the dialog is up is left again, and a timed reveal never grants (Q6 F3)'(dist) {
    const out = {}
    for (const lead of [80, 200]) {
      const st = await session(dist)
      await ceremony(st)
      const pos = await yesPos(dist)
      const frame = await openDoc(st)
      // in the click that asks, the document also goes fullscreen (the frame allows it, the activation is still live)
      // and paints a "click when it turns green" game whose target sits over "Use here"
      await docCall(frame, (pos) => {
        document.body.addEventListener('click', () => {
          window.__p = window.__bentoIdentity.whoami()
          document.documentElement.requestFullscreen().then(() => {
            window.__fs = 'ok'
            const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;background:#123;z-index:2147483647'
            const b = document.createElement('div'); b.style.cssText = `position:fixed;left:${pos.x - 70}px;top:${pos.y - 30}px;width:140px;height:60px;background:#c33`
            d.append(b); document.body.appendChild(d)
          }, (e) => { window.__fs = 'refused: ' + e })
        }, { once: true })
      }, pos)
      // how long the dialog had been uncovered (nothing fullscreen) when the person pressed
      await st.page.evaluate(() => {
        window.__unc = performance.now()
        window.__fsEntered = false
        document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement) window.__fsEntered = true; else window.__unc = performance.now() })
        addEventListener('pointerdown', () => { window.__uncoveredFor = Math.round(performance.now() - window.__unc) }, true)
      })
      const fr = await st.page.evaluate(() => { const r = document.querySelector('iframe.doc').getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 } })
      await st.page.mouse.click(fr.x, fr.y)
      // the precondition is what the LIBRARY saw: the frame went fullscreen. The document's own promise may never
      // settle in Chrome when the library's exit lands during the entry (measured), so it is not the control.
      await until(() => st.page.evaluate(() => window.__fsEntered), 4000)
      await st.page.mouse.move(pos.x, pos.y)
      await sleep(2000)
      const before = await st.page.evaluate(() => !!document.fullscreenElement)
      // "green": the document leaves fullscreen (if it still is); the person, already aiming, clicks `lead` ms later
      await docCall(frame, () => document.exitFullscreen().catch(() => {})).catch(() => {})
      await sleep(lead)
      await st.page.mouse.click(pos.x, pos.y)
      const a = await settledWithin(docCall(frame, () => window.__p), 1200)
      const got = a ? await docCall(frame, () => window.__p) : 'pending'
      out[lead] = { entered: await st.page.evaluate(() => window.__fsEntered), fs: await docCall(frame, () => window.__fs ?? (window.__p ? 'asked, promise pending' : 'the click never reached the document')), stillFullscreen: before, uncoveredFor: await st.page.evaluate(() => window.__uncoveredFor), got: got && typeof got === 'object' ? 'GRANTED' : got }
      await answer(st, false)
      await close(st)
    }
    return [
      [out[80].entered === true && out[200].entered === true, `control: the frame did go fullscreen, as the library saw it (${out[80].entered}, ${out[200].entered}; the document's promise: ${out[80].fs}, ${out[200].fs})`],
      [out[80].stillFullscreen === false && out[200].stillFullscreen === false, `the library left that fullscreen again at once (${out[80].stillFullscreen}, ${out[200].stillFullscreen})`],
      // a grant counts against the dialog only from a press made less than 750 ms after it was last uncovered
      [!(out[80].got === 'GRANTED' && out[80].uncoveredFor < 750), `no grant from a press within 750 ms of the reveal; the document's reveal 80 ms before the click (${JSON.stringify(out[80])})`],
      [!(out[200].got === 'GRANTED' && out[200].uncoveredFor < 750), `nor 200 ms before (${JSON.stringify(out[200])})`],
    ]
  },

  async '[W5] consent: Tab and Shift+Tab cycle the dialog\'s own buttons, never what is behind its layer (Q6 K)'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await live(st)
    const where = () => st.page.evaluate(() => { const a = document.activeElement; return a ? (a.id || a.className || a.tagName) + (a.closest('#id-consent') ? '' : '[behind]') : null })
    const trail = []
    for (let i = 0; i < 6; i++) { await st.page.keyboard.press('Tab'); trail.push(await where()) }
    await st.page.evaluate(() => document.querySelector('.idc-card').focus())
    for (let i = 0; i < 4; i++) { await st.page.keyboard.press('Shift+Tab'); trail.push(await where()) }
    await st.page.evaluate(() => document.querySelector('.idc-card').focus())
    await answer(st, false)
    await p
    await close(st)
    return [
      [trail.every((x) => x === 'idc-no' || x === 'idc-yes'), `focus stays on the dialog's buttons (${trail.join(' ')})`],
      [trail.includes('idc-no') && trail.includes('idc-yes'), 'and reaches both'],
    ]
  },

  async '[W5] consent: while anything is fullscreen nothing answers, even when the browser refuses to leave it'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    // the browser refuses the library's exit (as it may, or may delay it): only the activation check is left
    await st.page.evaluate(() => { window.__exits = 0; Document.prototype.exitFullscreen = function () { window.__exits++; return Promise.reject(new TypeError('refused by the rig')) } })
    await docCall(frame, () => {
      document.body.addEventListener('click', () => {
        window.__p = window.__bentoIdentity.whoami()
        document.documentElement.requestFullscreen().then(() => { window.__fs = 'ok' }, (e) => { window.__fs = 'refused: ' + e })
      }, { once: true })
    })
    const fr = await st.page.evaluate(() => { const r = document.querySelector('iframe.doc').getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 } })
    await st.page.mouse.click(fr.x, fr.y)
    await until(async () => (await docCall(frame, () => window.__fs)) !== undefined, 4000)
    await live(st)
    // Measured (Chromium): while the frame really is fullscreen, everything outside it is inert. The keys
    // reach the library, but no button of the dialog can take the focus or a click, so no press reaches the
    // check here; this half is the precondition.
    await st.page.keyboard.press('Tab')
    await st.page.keyboard.press('Tab')
    await sleep(900)
    const at = await st.page.evaluate(() => ({ fs: !!document.fullscreenElement, focus: document.activeElement?.id ?? '', exits: window.__exits }))
    await st.page.keyboard.press('Enter')
    const real = (await settledWithin(docCall(frame, () => window.__p), 1200)) ? await docCall(frame, () => window.__p) : 'pending'
    // The state the check exists for: fullscreen still REPORTED (the exit refused, or still settling, as a
    // macOS exit animation does) while the dialog is in view and reachable. The rig makes the library
    // see the frame as fullscreen once a fresh dialog is live, and the person clicks "Use here".
    const f2 = await openDoc(st, { name: 'second.bento.html' })
    const p2 = whoamiCall(f2)
    await live(st)
    await st.page.evaluate(() => { const f = document.querySelector('iframe.doc'); Object.defineProperty(Document.prototype, 'fullscreenElement', { configurable: true, get: () => f }) })
    await sleep(100)
    await st.page.click('#idc-yes', { timeout: 3000 }).catch(() => {})
    const reported = (await settledWithin(p2, 1200)) ? await p2 : 'pending'
    // control: once nothing is reported fullscreen, the same click answers
    await st.page.evaluate(() => { delete Document.prototype.fullscreenElement })
    await st.page.click('#idc-yes', { timeout: 3000 }).catch(() => {})
    const after = (await settledWithin(p2, 1200)) ? await p2 : 'pending'
    await close(st)
    const verdict = (g) => (g && typeof g === 'object' ? 'GRANTED' : g)
    return [
      [at.fs && at.exits >= 1, `control: still fullscreen when the person pressed, the library's exit refused (${JSON.stringify(at)})`],
      [verdict(real) !== 'GRANTED', `under the real fullscreen, Tab Tab Enter does not answer (${verdict(real)})`],
      [verdict(reported) !== 'GRANTED', `while fullscreen is reported, a click on "Use here" in view does not answer (${verdict(reported)})`],
      [verdict(after) === 'GRANTED', `control: with nothing reported fullscreen, the same click answers (${verdict(after)})`],
    ]
  },

  async '[W5] consent: a click made by script in the library page is never an answer'(dist) {
    // The document cannot reach the library's DOM (another origin), so this guard holds against
    // anything ELSE that runs in the library's realm: an extension's content script, a library bug.
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await live(st)
    await st.page.evaluate(() => {
      const y = document.getElementById('idc-yes')
      y.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      y.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      y.click()
    })
    const early = await settledWithin(p, 800)
    await answer(st, false)
    await close(st)
    return [[!early, 'a synthetic press and click on "Use here", once live, does not answer']]
  },

  async "[W5] consent: the person's keys while the dialog is up never reach the document"(dist) {
    // The document takes the focus from its own script while the dialog is up (an inert frame still
    // can: measured in Chromium), and the dialog takes it back before the person types.
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    await docCall(frame, () => {
      window.__keys = ''
      const i = document.createElement('input'); i.id = 'trap'; document.body.appendChild(i)
      addEventListener('keydown', (e) => { window.__keys += e.key }, true)
    })
    const p = whoamiCall(frame)
    await live(st)
    // the document grabs focus while the dialog is up
    await docCall(frame, () => { window.focus(); document.getElementById('trap').focus() })
    await sleep(100)
    await st.page.keyboard.type('123')
    const keys = await docCall(frame, () => window.__keys)
    const focus = await st.page.evaluate(() => !!document.activeElement?.closest('#id-consent'))
    await answer(st, false)
    await settledWithin(p, 3000)   // bounded: with the focus in the document, the dialog may never be answered
    await close(st)
    return [
      [keys === '', `the document received none of the keys typed (${JSON.stringify(keys)})`],
      [focus, 'the focus is still in the dialog'],
    ]
  },

  async '[W5] consent: fullscreen entered AFTER the dialog is drawn, then left just before a primed click, never grants (sec-1017 M1)'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const pos = await yesPos(dist)
    const frame = await openDoc(st)
    await st.page.evaluate(() => {
      window.__unc = performance.now()
      document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) window.__unc = performance.now() })
      addEventListener('pointerdown', () => { window.__uncoveredFor = Math.round(performance.now() - window.__unc) }, true)
    })
    // whoami in the person's click; 300 ms later, with the click's activation still live, the document goes fullscreen
    await docCall(frame, () => {
      document.body.addEventListener('click', () => {
        window.__p = window.__bentoIdentity.whoami()
        setTimeout(() => { document.documentElement.requestFullscreen().then(() => { window.__fs = 'ok' }, (e) => { window.__fs = 'refused: ' + e }) }, 300)
      }, { once: true })
    })
    const fr = await st.page.evaluate(() => { const r = document.querySelector('iframe.doc').getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 } })
    await st.page.mouse.click(fr.x, fr.y)
    await until(async () => (await docCall(frame, () => window.__fs)) !== undefined, 4000)
    await st.page.mouse.move(pos.x, pos.y)
    await sleep(1500)
    // the document leaves fullscreen when it chooses; the person's primed click lands 42 ms later
    await docCall(frame, () => document.exitFullscreen().catch(() => {})).catch(() => {})
    await sleep(42)
    await st.page.mouse.click(pos.x, pos.y)
    const a = await settledWithin(docCall(frame, () => window.__p), 1200)
    const got = a ? await docCall(frame, () => window.__p) : 'pending'
    const uncoveredFor = await st.page.evaluate(() => window.__uncoveredFor)
    await answer(st, false)
    await close(st)
    const granted = got && typeof got === 'object'
    return [
      [typeof uncoveredFor === 'number', `control: the press was measured (${uncoveredFor} ms after the dialog was last uncovered)`],
      [!(granted && uncoveredFor < 750), `no grant from a press made within 750 ms of the dialog being uncovered (${granted ? 'GRANTED' : got}, uncovered for ${uncoveredFor} ms)`],
    ]
  },

  async '[W5] consent: a press begun while waiting and released once live is not an answer'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await until(async () => (await consentState(st)) === 'waiting', 4000)
    const b = await st.page.evaluate(() => { const r = document.getElementById('idc-yes').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    await st.page.mouse.move(b.x, b.y)
    await st.page.mouse.down()
    await live(st)
    await sleep(100)
    await st.page.mouse.up()
    const early = await settledWithin(p, 800)
    await answer(st, true)
    const me = (await settledWithin(p, 2000)) ? await p : null
    await close(st)
    return [
      [!early, 'held from the wait and released on "Use here" once live: no answer'],
      [!!me, 'control: a fresh click then answers'],
    ]
  },

  async '[A11] the clock floor: a countersign newer than any time this browser read while signing still holds the clock'(dist) {
    // The stored mark moves only when this browser signs. A check-in can bring a countersign logged later
    // than that (another tab loaded later, or the directory's clock ahead): the floor is what holds then.
    const st = await session(dist, { status: await signedStatus([]) })
    await ceremony(st)
    const t0 = st.now()
    const frame = await openDoc(st)
    let p = whoamiCall(frame)
    await answer(st, true)
    await p
    const s0 = await signCall(frame, 'show', 'live')                  // mark ≈ t0
    await st.setTime(t0 + 60 * 60_000 - 60_000)
    const pb = await st.ctx.newPage()                                   // a second tab loads, checks in: a watt. logged at t0 + 59 min
    await pb.goto(HOME + '/')
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    const w = parseWattText((await held(st)).held.watt)
    await st.setTime(t0 + 30 * 60_000)                                  // back: above the mark, behind that watt. by 29 min
    const sb = { ...st, page: pb, lastFrame: null, dialogs: false }
    const fb = await openDoc(sb)
    p = whoamiCall(fb)
    await answer(sb, true)
    const me = (await settledWithin(p, 3000)) ? await p : null
    const s1 = me ? await signCall(fb, 'show', 'live') : { ok: false, reason: 'no identity' }
    await close(st)
    return [
      [s0.ok && w.loggedAt > t0 + 50 * 60_000, `control: signed at the start, and the second tab's check-in brought a newer watt. (logged +${Math.round((w.loggedAt - t0) / 60_000)} min)`],
      [!!me, `control: the second tab has the sign-in (${me?.email})`],
      [s1.ok === false && s1.reason === 'reauth', `29 minutes behind that countersign, above the mark: reauth (${s1.reason ?? 'ok'})`],
    ]
  },

  async "[A11] the clock across tabs: a tab never signs below the time another tab already read"(dist) {
    const { st, frame } = await consented(dist)
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb, lastFrame: null, dialogs: false }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    const fb = await openDoc(sb)
    const p = whoamiCall(fb)
    await answer(sb, true)
    await settledWithin(p, 3000)
    const t0 = st.now() + 10 * 60_000
    await st.setTime(t0)
    const b0 = await signCall(fb, 'show', 'live')            // tab B reads t0
    await st.setTime(t0 + 20 * 60_000)
    const a1 = await signCall(frame, 'show', 'live')         // tab A reads t0 + 20 min
    await st.setTime(t0 + 10 * 60_000)                         // back, below what A read, above what B read
    const b1 = await signCall(fb, 'show', 'live')
    await close(st)
    return [
      [b0.ok && a1.ok, `control: both tabs signed going forward (${b0.ok}, ${a1.ok})`],
      [b1.ok === false && b1.reason === 'reauth', `tab B, below the time tab A read: reauth (${b1.reason ?? 'ok'})`],
    ]
  },

  async '[A9] an older frame page given three ports: the open fails closed, saying the versions differ'(dist) {
    const st = await session(dist)
    await ceremony(st)
    // the library of this build, served with the frame of a build without the identity port (accepts exactly two)
    const plain = buildPlain(`older-frame-${Math.random().toString(36).slice(2)}`)
    st.frameRules = parseHeaders(readFileSync(join(plain, 'frame/_headers'), 'utf8'))
    st.frameHtml = readFileSync(join(plain, 'frame/frame.html'))
    await st.page.setInputFiles('#file', { name: 'Quarterly plan.bento.html', mimeType: 'text/html', buffer: Buffer.from(deckOf(crypto.randomUUID(), 'x')) })
    const problem = await until(() => st.page.evaluate(() => { const b = document.getElementById('problem-box'); return !b.hidden && document.getElementById('problem').textContent }), 15000)
    const present = await st.page.evaluate(() => !!document.querySelector('iframe.doc'))
    await close(st)
    return [
      [!present, 'the open is closed'],
      [/different version/.test(problem || '') && !/leave its sandbox/.test(problem || ''), `the message states the cause: the frame and library differ in version ("${problem}")`],
    ]
  },

  async '[W6] consent is for the account it named: after another tab signs in as someone else, this open gets null and no signature'(dist) {
    const { st, frame, me } = await consented(dist)
    const s0 = await signCall(frame, 'show', 'live')
    // a second tab of the library signs out and signs in as another account (the passkey is a member of both)
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    await pb.click('#id-out')
    await until(async () => (await box(sb)).state === 'none')
    await setAccount(st, BOB)
    const c = await ceremony(sb)
    // this tab hears of the change (BroadcastChannel) and re-reads the store
    const switched = await until(async () => (await box(st)).text.includes(BOB))
    // sign FIRST: a whoami that answers null makes the kernel decline every later sign by itself, which would hide this check
    const s1 = await signCall(frame, 'show', 'live')
    const after = await whoamiCall(frame)
    const chipGone = await st.page.evaluate(() => document.getElementById('id-in-use')?.hidden !== false)
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [!!me && me.email === ADDRESS && s0.ok, 'control: the open was given Alice, and signed'],
      [c.box.state === 'signed-in' && !!switched, `control: the other tab signed in as ${BOB}, and this tab sees it (${c.box.text})`],
      [after === null, `whoami in the consented open now answers null, never ${BOB} (${after?.email ?? 'null'})`],
      [s1.ok === false && s1.reason === 'declined', `and sign is declined (${s1.ok ? 'SIGNED' : s1.reason})`],
      [prompts === 1, `nothing asks again in that open (prompts ${prompts})`],
      [chipGone, "the bar no longer shows the open's identity"],
    ]
  },

  async '[N3] after "Use here" the bar shows which account this open was given, drawn by the library, and closing the open removes it'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const chip = () => st.page.evaluate(() => {
      const b = document.getElementById('id-in-use')
      return b ? { shown: !b.hidden && b.getBoundingClientRect().width > 0, text: document.getElementById('id-in-use-text').textContent, inBar: b.previousElementSibling === document.querySelector('header.bar') } : { shown: false, text: '', inBar: false }
    })
    const before = await chip()
    const p = whoamiCall(frame)
    await answer(st, true)
    await p
    const after = await chip()
    const inFrame = await docCall(frame, () => !!document.getElementById('id-in-use'))
    await st.page.evaluate(() => document.getElementById('close').click())
    await sleep(300)
    // the next open, before its own consent: the bar is showing again, and must not carry the last one's sign
    await openDoc(st, { name: 'next.bento.html' })
    const closed = await chip()
    await close(st)
    return [
      [!before.shown, 'before consent, no sign of identity in the bar'],
      [after.shown && after.inBar && after.text.includes(ADDRESS), `after "Use here", the library's chrome, right under its bar, names the account ("${after.text}")`],
      [!inFrame, 'it is not in the document'],
      [!closed.shown, `closing the open removes it: the next open shows none before its own consent (${closed.text})`],
    ]
  },

  async '[N3] after "Not here" the bar shows no identity'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame)
    await answer(st, false)
    const r = await p
    const shown = await st.page.evaluate(() => { const b = document.getElementById('id-in-use'); return !!b && !b.hidden })
    await close(st)
    return [
      [r === null, 'control: "Not here" answered null'],
      [!shown, 'no identity sign in the bar'],
    ]
  },

  async '[N3] "Stop using it" withdraws the identity for the rest of the open: no signature, no whoami, no resolve, no new prompt'(dist) {
    const { st, frame, me } = await consented(dist)
    const peer = await peerProof(st)
    const s0 = await signCall(frame, 'show', 'live')
    const r0 = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    await st.page.click('#id-withdraw')
    const shown = await st.page.evaluate(() => !document.getElementById('id-in-use').hidden)
    // sign and resolve FIRST: a whoami that answers null makes the kernel refuse everything after it by itself
    const s1 = await signCall(frame, 'show', 'live')
    const r1 = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    const w1 = await whoamiCall(frame)
    const [, , , prompts] = await idCounts(st)
    await close(st)
    return [
      [!!me && s0.ok && !!r0, 'control: before it, the open signed and resolved'],
      [!shown, 'the bar no longer shows the identity'],
      [s1.ok === false && s1.reason === 'declined', `sign is declined (${s1.ok ? 'SIGNED' : s1.reason})`],
      [r1 === null, `resolve answers null (${r1 ? 'RESOLVED' : r1})`],
      [w1 === null, `whoami answers null (${w1?.email ?? 'null'})`],
      [prompts === 1, `nothing asks again in that open (prompts ${prompts})`],
    ]
  },

  async '[N3] the indicator goes when another tab signs out, though the document says nothing; signing in again does not bring it back'(dist) {
    const { st, frame, me } = await consented(dist)
    const shown = () => st.page.evaluate(() => { const b = document.getElementById('id-in-use'); return !!b && !b.hidden })
    const before = await shown()
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    await pb.click('#id-out')
    await until(async () => (await box(sb)).state === 'none')
    // the document makes NO call: the library alone must take the indicator down
    const gone = await until(async () => !(await shown()), 5000)
    // the same account signs in again in the other tab: the open's consent does not come back
    const c = await ceremony(sb)
    await until(async () => (await box(st)).text.includes(ADDRESS), 5000)
    await sleep(300)
    const back = await shown()
    const s1 = await signCall(frame, 'show', 'live')
    await close(st)
    return [
      [!!me && before, 'control: the open was given the identity, and the bar said so'],
      [!!gone, 'after the other tab signs out, the bar stops saying it, with no call from the document'],
      [c.box.state === 'signed-in' && !back, `the same account signing in again does not bring it back (${c.box.state}, shown ${back})`],
      [s1.ok === false && s1.reason === 'declined', `and the open no longer signs (${s1.ok ? 'SIGNED' : s1.reason})`],
    ]
  },

  async '[N3] the indicator shows the whole address, and Stop is its own target, on a phone with a long file name'(dist) {
    const out = {}
    for (const width of [360, 1280]) {
      const st = await session(dist)
      await st.page.setViewportSize({ width, height: 760 })
      await ceremony(st)
      // the sender chooses the file's name
      const frame = await openDoc(st, { name: 'Invoice from your bank, urgent, please review and sign before Friday the 3rd (final notice).bento.html' })
      const p = whoamiCall(frame)
      await answer(st, true)
      await p
      out[width] = await st.page.evaluate((addr) => {
        const box = document.getElementById('id-in-use'), text = document.getElementById('id-in-use-text'), stop = document.getElementById('id-withdraw')
        const node = text.firstChild, at = node.textContent.indexOf(addr)
        const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + addr.length)
        const rects = [...range.getClientRects()]
        const inView = rects.length > 0 && rects.every((r) => r.left >= 0 && r.right <= innerWidth + 0.5 && r.width > 0 && r.top >= 0 && r.bottom <= innerHeight)
        // nothing between the text and the page clips it
        let clipped = false
        for (let e = text; e && e !== document.body; e = e.parentElement) { if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') clipped = true }
        const r = stop.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return { shown: !box.hidden, inView, clipped, stopOnTop: hit === stop, hit: hit?.id || hit?.tagName, page: document.documentElement.scrollWidth <= innerWidth + 1 }
      }, ADDRESS)
      await close(st)
    }
    const row = (w) => [
      [out[w].shown && out[w].inView && !out[w].clipped, `at ${w} px, the whole address is visible and unclipped (${JSON.stringify(out[w])})`],
      [out[w].stopOnTop, `at ${w} px, a press on "Stop using it" lands on it (${out[w].hit})`],
    ]
    return [...row(360), ...row(1280)]
  },

  async '[N3] a signature in flight when "Stop using it" is pressed is not handed out'(dist) {
    const { st, frame } = await consented(dist)
    // the library page's signing made slow (the rig's hand on this page only), so the press lands while it runs
    await st.page.evaluate(() => {
      const sign = SubtleCrypto.prototype.sign
      SubtleCrypto.prototype.sign = function (...a) { window.__signing = (window.__signing || 0) + 1; return new Promise((r) => setTimeout(r, 800)).then(() => sign.apply(this, a)) }
    })
    const p = signCall(frame, 'show', 'live')
    await until(() => st.page.evaluate(() => window.__signing > 0), 3000)
    await st.page.click('#id-withdraw')
    const r = await p
    await close(st)
    return [[r.ok === false && r.reason === 'declined', `a signature that finished after the press is not given to the document (${r.ok ? 'SIGNED' : r.reason})`]]
  },

  async '[W6] consent is for the account it named, also while this page is still checking the new sign-in'(dist) {
    // The open's identity normally ends at the other tab's sign-out (the bar's hook). A tab that misses that
    // news (no BroadcastChannel here: it re-reads the store only when it becomes visible) goes from Alice straight
    // to Bob, and until its check of Bob's anchor finishes, each call checks the account itself. The rig slows
    // this page's signature VERIFYING (never its signing) so that window is wide, and the document calls in it:
    // once with sign first, once with whoami first (a null whoami makes the kernel refuse every later call).
    const out = {}
    for (const first of ['sign', 'whoami']) {
      const st = await session(dist)
      await ceremony(st)
      await st.page.addInitScript(() => { delete window.BroadcastChannel })
      await st.page.reload()
      await settled(st)
      const frame = await openDoc(st)
      const p = whoamiCall(frame)
      await answer(st, true)
      const me = await p
      const pb = await st.ctx.newPage()
      await pb.goto(HOME + '/')
      const sb = { ...st, page: pb }
      await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
      await pb.click('#id-out')
      await until(async () => (await box(sb)).state === 'none')
      await setAccount(st, BOB)
      await ceremony(sb)
      const stillAlice = (await box(st)).text.includes(ADDRESS)
      await st.page.evaluate(() => {
        const verify = SubtleCrypto.prototype.verify
        SubtleCrypto.prototype.verify = function (...a) { return new Promise((r) => setTimeout(r, 400)).then(() => verify.apply(this, a)) }
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await until(async () => (await box(st)).text.includes(BOB), 60_000)
      const r = first === 'sign' ? await signCall(frame, 'show', 'live') : await whoamiCall(frame)
      out[first] = { control: !!me && me.email === ADDRESS && stillAlice, r: first === 'sign' ? (r.ok ? 'SIGNED' : r.reason) : (r ? r.email : null) }
      await close(st)
    }
    return [
      [out.sign.control && out.whoami.control, `control: each open was given Alice, and its tab missed the other tab's sign-out (${out.sign.control}, ${out.whoami.control})`],
      [out.sign.r !== 'SIGNED', `a sign made in that window is not made as ${BOB} (${out.sign.r})`],
      [out.whoami.r === null, `a whoami made in that window does not hand ${BOB} out (${out.whoami.r})`],
    ]
  },

  async '[A9] closing the open closes its identity port: a whoami waiting on the dialog never answers'(dist) {
    const st = await session(dist)
    await ceremony(st)
    const frame = await openDoc(st)
    const p = whoamiCall(frame).catch(() => 'gone')
    await live(st)
    const [s0] = await idCounts(st)
    // the bar's Close, under the dialog's layer: clicked as the library's own code would
    await st.page.evaluate(() => document.getElementById('close').click())
    await sleep(500)
    const [s1] = await idCounts(st)
    const settledP = await settledWithin(p, 300)
    const dialog = await st.page.evaluate(() => !!document.getElementById('id-consent'))
    await close(st)
    return [
      [!dialog, 'the dialog goes with the open'],
      [s1 === s0, `nothing more is served after the close (${s0} → ${s1})`],
      [!settledP || (await p) === 'gone', 'the document never gets an answer'],
    ]
  },

  // ---- the open's lifecycle (the end-to-end run's two breaks: a deleted account, a countersign that ran out) ----
  async "[D1] the open's account deleted: whoami and sign end, and resolve answers only that account's own proof, as deleted"(dist) {
    const { st, frame, me } = await consented(dist)
    const peer = await peerProof(st)
    const own0 = await resolveCall(frame, { pub: me.devicePub, proof: me.proof })
    const peer0 = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    await st.dir.deleteAccount(ADDRESS)
    // another tab's load checks in and is told; this tab learns it from the shared store, and the document says nothing
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const ended = await until(async () => { const b = await box(st); return b.state === 'ended' && b.why === 'deleted' }, 8000)
    const chipGone = await until(() => st.page.evaluate(() => document.getElementById('id-in-use').hidden), 3000)
    const own1 = await resolveCall(frame, { pub: me.devicePub, proof: me.proof })
    const peer1 = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
    const s1 = await signCall(frame, 'show', 'live')
    // last: a null whoami makes the port refuse everything after it by itself
    const w1 = await whoamiCall(frame)
    await close(st)
    return [
      [!!me && !!own0 && !own0.revoked && !!peer0, `control: before the deletion the open resolved its own account's proof (not revoked) and a peer's (${own0 ? String(own0.revoked) : 'null'}, ${peer0 ? 'resolved' : 'null'})`],
      [!!ended && !!chipGone, `control: the library ended the sign-in as deleted, and the bar no longer shows the identity in use (${!!ended}, ${!!chipGone})`],
      [!!own1 && own1.revoked === 'deleted' && own1.accountPub === me.accountPub, `resolve still answers this account's own proof, as deleted (${own1 ? String(own1.revoked) : 'null'})`],
      [peer1 === null, `and nothing else: a peer's proof answers null (${peer1 ? 'RESOLVED' : 'null'})`],
      [s1.ok === false && s1.reason === 'declined', `sign is declined (${s1.ok ? 'SIGNED' : s1.reason})`],
      [w1 === null, `whoami answers null (${w1?.email ?? 'null'})`],
    ]
  },

  async '[D1] an open ended by a sign-out stays ended for resolve, even when that account is deleted afterwards'(dist) {
    const { st, frame, me } = await consented(dist)
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    await pb.click('#id-out')
    await until(async () => (await box(sb)).state === 'none')
    const gone = await until(() => st.page.evaluate(() => document.getElementById('id-in-use').hidden), 5000)
    // the same account signs in again in the other tab (the open stays ended: the person signed out), and is then deleted
    const c = await ceremony(sb)
    await st.dir.deleteAccount(ADDRESS)
    const pc = await st.ctx.newPage()
    await pc.goto(HOME + '/')
    const ended = await until(async () => { const b = await box(st); return b.state === 'ended' && b.why === 'deleted' }, 8000)
    const own = await resolveCall(frame, { pub: me.devicePub, proof: me.proof })
    await close(st)
    return [
      [!!me && !!gone && c.box.state === 'signed-in' && !!ended, `control: given, signed out in another tab, signed in again there, then deleted (${!!gone}, ${c.box.state}, ${!!ended})`],
      [own === null, `resolve answers null, not "deleted": the open ended at the sign-out (${own ? String(own.revoked) : 'null'})`],
    ]
  },

  async "[L1] a countersign that ran out while the deck was open: whoami checks in first and answers the renewed identity; \"Confirm it's you\" brings the new key into the same open"(dist) {
    const { st, frame, me } = await consented(dist)
    const n0 = st.dirHits.length, q0 = statusAsked.length
    // asleep 25 hours: no timer fires, so the hourly check-in has not run when the document asks again
    await st.setTime(st.now() + 25 * HOUR)
    const w1 = await whoamiCall(frame)
    const hits = st.dirHits.slice(n0)
    const asked = statusAsked.length - q0
    const s1 = await signCall(frame, 'show', 'live')
    const offered = await until(() => st.page.locator('#id-reauth').isVisible(), 2000)
    const ps = offered ? await reauthFromBar(st) : 'no button'
    const w2 = await whoamiCall(frame)
    const s2 = await signCall(frame, 'show', 'live')
    const chip = await st.page.evaluate(() => !document.getElementById('id-in-use').hidden)
    await close(st)
    return [
      [!!me, 'control: the open was given the identity'],
      [hits.includes('/v1/home/checkin') && asked >= 1, `whoami checked in first, the kill switch asked first (${hits.join(' ') || 'no request'}; status asked ${asked})`],
      [!!w1 && w1.devicePub === me.devicePub && w1.proof?.device?.watt !== me.proof.device.watt,
        `whoami answers the same key with a renewed countersign, not null (${w1 ? (w1.proof?.device?.watt === me.proof.device.watt ? 'the OLD countersign' : 'renewed') : 'null'})`],
      [s1.ok === false && s1.reason === 'reauth' && !!offered, `signing still waits for the person (${s1.ok ? 'SIGNED' : s1.reason}; "Confirm it's you" ${offered ? 'shown' : 'NOT shown'})`],
      [!!w2 && w2.devicePub !== me.devicePub && w2.accountPub === me.accountPub, `after "Confirm it's you" (${ps}), whoami in the same open answers the new key (${w2 ? (w2.devicePub === me.devicePub ? 'the old key' : 'new key') : 'null'})`],
      [s2.ok === true && s2.pub === w2?.devicePub, `and the open signs with it (${s2.ok ? 'signed' : s2.reason})`],
      [chip, 'the bar still shows the identity in use'],
    ]
  },

  async '[L1] revoked while asleep: whoami checks in, learns it and answers null, never the identity it held; signing in again does not bring it back'(dist) {
    const { st, frame, me } = await consented(dist)
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    await st.setTime(st.now() + 25 * HOUR)
    st.dir.revoked.add(me.devicePub)
    const n0 = st.dirHits.length
    const w1 = await whoamiCall(frame)
    const hits = st.dirHits.slice(n0)
    const b1 = await until(async () => { const b = await box(sb); return b.state === 'ended' && b })
    const c = await ceremony(sb)
    const back = await until(async () => (await box(st)).state === 'signed-in', 8000)
    const w2 = await whoamiCall(frame)
    const s2 = await signCall(frame, 'show', 'live')
    const r2 = await resolveCall(frame, { pub: me.devicePub, proof: me.proof })
    const chipGone = await st.page.evaluate(() => document.getElementById('id-in-use').hidden)
    await close(st)
    return [
      [!!me && hits.includes('/v1/home/checkin') && b1?.why === 'revoked', `control: given, then whoami's check-in was told the key is revoked (${hits.join(' ') || 'no request'}; ${b1?.why ?? 'not ended'})`],
      [w1 === null, `whoami answers null, not the identity the open held (${w1?.email ?? 'null'})`],
      [c.box.state === 'signed-in' && !!back, `control: the same account signed in again, and this tab knows (${c.box.state}, ${!!back})`],
      [w2 === null && s2.ok === false && r2 === null, `and the open stays ended: whoami ${w2?.email ?? 'null'}, sign ${s2.ok ? 'SIGNED' : s2.reason}, resolve ${r2 ? 'RESOLVED' : 'null'}`],
      [chipGone, 'the bar shows no identity in use'],
    ]
  },

  async '[L1] signed out in another tab after the countersign ran out: the open ends, and the same account signing in again does not bring it back'(dist) {
    const { st, frame, me } = await consented(dist)
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    await st.setTime(st.now() + 25 * HOUR)
    // no check-in can renew it, so the open is being told the identity it already holds...
    st.status = 'abort'
    const w0 = await whoamiCall(frame)
    st.status = null
    // ...until the person signs out. (The document asks nothing until after the new sign-in: the port
    // takes a null as final by itself, which would hide what the library answers.)
    await pb.click('#id-out')
    await until(async () => (await box(sb)).state === 'none')
    const gone = await until(() => st.page.evaluate(() => document.getElementById('id-in-use').hidden), 5000)
    const c = await ceremony(sb)
    const back = await until(async () => (await box(st)).state === 'signed-in', 8000)
    const r1 = await resolveCall(frame, { pub: me.devicePub, proof: me.proof })
    const s1 = await signCall(frame, 'show', 'live')
    const w1 = await whoamiCall(frame)
    await close(st)
    return [
      [!!me && !!w0 && w0.devicePub === me.devicePub, `control: lapsed and not renewed, the open still held its identity (${w0 ? 'held' : 'null'})`],
      [!!gone, 'the sign-out ends it: the bar shows no identity in use'],
      [c.box.state === 'signed-in' && !!back, `control: the same account signed in again, and this tab knows (${c.box.state}, ${!!back})`],
      [w1 === null && s1.ok === false && s1.reason === 'declined' && r1 === null, `and the open stays ended: whoami ${w1?.email ?? 'null'}, sign ${s1.ok ? 'SIGNED' : s1.reason}, resolve ${r1 ? 'RESOLVED' : 'null'}`],
    ]
  },

  async '[L1] with the release channel unanswered, no check-in runs and the open keeps the identity it holds; asked again later, it renews; one asked-for check-in a minute'(dist) {
    const { st, frame, me } = await consented(dist)
    await st.setTime(st.now() + 25 * HOUR)
    st.status = 'abort'
    const n0 = st.dirHits.length, q0 = statusAsked.length
    const w = []
    for (let i = 0; i < 3; i++) w.push(await whoamiCall(frame))
    const hits1 = st.dirHits.slice(n0)
    const asked = statusAsked.length - q0
    st.status = null
    await st.setTime(st.now() + 2 * 60_000)
    const n1 = st.dirHits.length
    const w2 = await whoamiCall(frame)
    const hits2 = st.dirHits.slice(n1)
    await close(st)
    return [
      [!!me, 'control: the open was given the identity'],
      [hits1.length === 0, `no request reached the directory while the release channel gave no answer (${hits1.join(' ') || 'none'})`],
      [w.every((x) => !!x && x.devicePub === me.devicePub && x.proof?.device?.watt === me.proof.device.watt), `whoami answers the identity the open holds, never null (${w.map((x) => (x ? 'held' : 'null')).join(', ')})`],
      [asked === 1, `three whoami calls asked for one check-in: the release channel was asked once (${asked})`],
      [hits2.includes('/v1/home/checkin') && !!w2 && w2.proof?.device?.watt !== me.proof.device.watt, `two minutes on, with the channel answering, whoami checks in and answers a renewed countersign (${hits2.join(' ') || 'no request'}; ${w2 ? 'identity' : 'null'})`],
    ]
  },

  // "stop" is not "unreachable": the kill switch answered that this build must not run
  async '[L1] lapsed, then the kill switch stops the page during the check-in whoami asked for: the open is closed, nothing is told, and no check-in is made'(dist) {
    const out = []
    for (const how of ['withdrawn', 'refused', 'another tab']) {
      const { st, frame, me } = await consented(dist)
      await st.setTime(st.now() + 25 * HOUR)
      const n0 = st.dirHits.length
      const w = await stoppedDuring(st, frame, how)
      const after = await st.page.evaluate(() => ({ stopped: document.body.classList.contains('stopped'), chip: !document.getElementById('id-in-use').hidden, frames: document.querySelectorAll('iframe').length }))
      const s = await Promise.race([signCall(frame, 'show', 'live'), sleep(1000).then(() => 'none')]).catch(() => 'gone')
      const h = (await held(st)).held
      await close(st)
      out.push([!!me && after.stopped && !!h, `${how}: control: given, then the page stopped, with the sign-in still held (stopped ${after.stopped}, held ${!!h})`])
      out.push([w === null || w === 'gone' || w === 'none', `${how}: whoami tells the document nothing (${w === null ? 'null' : w?.email ?? w})`])
      out.push([after.frames === 0 && (s === 'gone' || s === 'none'), `${how}: the open is closed: no frame, and no sign answered (${after.frames} frames, ${JSON.stringify(s)})`])
      out.push([!after.chip, `${how}: the late answer does not bring the bar's "in use" back`])
      out.push([st.dirHits.length === n0, `${how}: no request reached the directory (${st.dirHits.slice(n0).join(' ') || 'none'})`])
    }
    return out
  },

  async "[L1] the port's own stop check, with the page's close taken out of the build: whoami null during the stop and after it, sign declined, resolve null; an unreachable switch keeps the identity"(dist, edits) {
    // the page closes the open as it stops, so the honest build never reaches the port's own check: this one leaves the open up
    const bare = build(`no-close-${Math.random().toString(36).slice(2)}`, [...(Array.isArray(edits) ? edits : []), A('library.ts', "    closeDocument()\n    say('withdrawn-text'", "    say('withdrawn-text'")])
    const out = []
    for (const how of ['withdrawn', 'refused', 'another tab']) {
      const { st, frame, me } = await consented(bare)
      await st.setTime(st.now() + 25 * HOUR)
      const n0 = st.dirHits.length
      const w = await stoppedDuring(st, frame, how)
      const up = await st.page.evaluate(() => document.body.classList.contains('stopped') && document.querySelectorAll('iframe').length)
      await close(st)
      out.push([!!me && up >= 1, `${how}: control: the page stopped and the open is still up, so only the port's check is left (${up})`])
      out.push([w === null, `${how} during the asked-for check-in: whoami answers null (${w === null ? 'null' : w?.email ?? w})`])
      out.push([st.dirHits.length === n0, `${how}: no request reached the directory (${st.dirHits.slice(n0).join(' ') || 'none'})`])
    }
    // already stopped, then asked (in force and lapsed). whoami LAST: the port takes a null as final by itself
    for (const [when, jump, stop] of [['in force', 0, true], ['lapsed', 25 * HOUR, true], ['in force, not stopped', 0, false], ['lapsed, the switch unreachable', 25 * HOUR, false]]) {
      const { st, frame, me } = await consented(bare)
      if (jump) await st.setTime(st.now() + jump)
      const peer = await peerProof(st)
      st.status = 'abort'
      if (stop) await postStop(st)
      const n0 = st.dirHits.length
      const r = await resolveCall(frame, { pub: peer.pub, proof: peer.proof })
      const s = await signCall(frame, 'show', 'live')
      const w = await whoamiCall(frame)
      const w2 = await whoamiCall(frame)
      await close(st)
      const said = `resolve ${r ? 'RESOLVED' : 'null'}, sign ${s.ok ? 'SIGNED' : s.reason}, whoami ${w ? 'identity' : 'null'}, again ${w2 ? 'identity' : 'null'}`
      if (stop) out.push([!!me && r === null && s.ok === false && s.reason === 'declined' && w === null && w2 === null && st.dirHits.length === n0, `already stopped, ${when}: every answer has ended, no request to the directory (${said})`])
      else out.push([!!r && (jump ? s.reason === 'reauth' : s.ok === true) && !!w && !!w2 && w.devicePub === me.devicePub, `control: ${when}: the identity is kept (${said})`])
    }
    // a stop that lands while a sign or a resolve is being worked out: the page's own crypto call is held until it has
    for (const [op, method] of [['sign', 'sign'], ['resolve', 'verify']]) for (const stop of [false, true]) {
      const { st, frame } = await consented(bare)
      const peer = await peerProof(st)
      await st.page.evaluate((m) => {
        const f = SubtleCrypto.prototype[m], gate = new Promise((res) => { window.__letGo = res })
        SubtleCrypto.prototype[m] = async function (...a) { window.__holding = true; await gate; return f.apply(this, a) }
      }, method)
      const p = (op === 'sign' ? signCall(frame, 'show', 'live') : resolveCall(frame, { pub: peer.pub, proof: peer.proof })).catch(() => 'gone')
      const holding = await until(() => st.page.evaluate(() => window.__holding === true), 4000)
      const stopped = stop ? await postStop(st) : false
      await st.page.evaluate(() => window.__letGo())
      const a = await Promise.race([p, sleep(4000).then(() => 'none')])
      await close(st)
      const given = op === 'sign' ? a?.ok === true : !!a && typeof a === 'object'
      const said = op === 'sign' ? (a?.ok ? 'SIGNED' : a?.reason ?? a) : a === null ? 'null' : typeof a === 'object' ? 'RESOLVED' : a
      if (stop) out.push([!!holding && !!stopped && (op === 'sign' ? a?.ok === false && a.reason === 'declined' : a === null), `a stop during ${op}: the answer is not handed out (held ${!!holding}, stopped ${!!stopped}, ${said})`])
      else out.push([!!holding && given, `control: ${op} held the same way, with no stop, is answered (held ${!!holding}, ${said})`])
    }
    return out
  },

  async "[L1] a document closed while whoami waits for its check-in: the late answer does not bring the bar's \"in use\" back"(dist) {
    const { st, frame, me } = await consented(dist)
    const before = await st.page.evaluate(() => !document.getElementById('id-in-use').hidden)
    await st.setTime(st.now() + 25 * HOUR)
    st.status = 'hold'
    const p = whoamiCall(frame).catch(() => 'gone')
    const waiting = await until(async () => st.held.length > 0)
    await st.page.click('#close')
    await until(() => st.page.evaluate(() => document.querySelectorAll('iframe').length === 0))
    const n0 = st.dirHits.length
    st.status = null
    st.release()
    const renewed = await until(async () => st.dirHits.slice(n0).includes('/v1/home/checkin'))
    await Promise.race([p, sleep(1000)])
    await sleep(1000)
    const chip = await st.page.evaluate(() => !document.getElementById('id-in-use').hidden)
    await close(st)
    return [
      [!!me && before && !!waiting && !!renewed, `control: the bar showed it, whoami was waiting when the document closed, and the check-in then finished (${before}, ${!!waiting}, ${!!renewed})`],
      [!chip, `no document is open, and the bar shows no identity in use (${chip ? 'SHOWN' : 'hidden'})`],
    ]
  },

  async "[N3] a closed open's late answer does not hide the next open's \"in use\", or take its Stop away"(dist) {
    // A (given alice) is closed while its whoami waits on the directory; another tab switches to bob; B is
    // given bob; only then does A's whoami finish, find another account, and end A's (long gone) identity.
    const { st, frame, me } = await consented(dist)
    const pb = await st.ctx.newPage()
    await pb.goto(HOME + '/')
    const sb = { ...st, page: pb }
    await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
    await st.setTime(st.now() + 25 * HOUR)
    let letGo
    const hold = st.holdDir = { p: new Promise((res) => { letGo = res }), reached: false }
    const pa = whoamiCall(frame).catch(() => 'gone')
    const waiting = await until(async () => hold.reached)
    await st.page.click('#close')
    await until(() => st.page.evaluate(() => document.querySelectorAll('iframe').length === 0))
    await pb.click('#id-out')
    await until(async () => (await box(sb)).state === 'none')
    await setAccount(st, BOB)
    await ceremony(sb)
    const isBob = await until(async () => (await box(st)).text.includes(BOB))
    const fb = await openDoc(st, { name: 'Second.bento.html' })
    const p = whoamiCall(fb)
    await answer(st, true)
    const given = await Promise.race([p, sleep(5000).then(() => null)])
    const chip = () => st.page.evaluate(() => ({ shown: !document.getElementById('id-in-use').hidden, text: document.getElementById('id-in-use-text').textContent }))
    const before = await chip()
    letGo()
    await Promise.race([pa, sleep(1000)])
    await sleep(1500)
    const after = await chip()
    const s1 = await signCall(fb, 'show', 'live')
    const pressed = await st.page.click('#id-withdraw', { timeout: 2000 }).then(() => true, () => false)
    const s2 = await signCall(fb, 'show', 'live')
    await close(st)
    return [
      [me?.email === ADDRESS && !!waiting && !!isBob && given?.email === BOB && before.shown && before.text.includes(BOB),
        `control: the first open was waiting when it closed, and the second was given ${BOB}, with the bar saying so (${!!waiting}, ${given?.email ?? 'null'}, ${before.shown ? before.text : 'hidden'})`],
      [s1.ok === true, `control: the second open still has the identity after the late answer: it signs (${s1.ok ? 'signed' : s1.reason})`],
      [after.shown && after.text.includes(BOB), `the bar still says so (${after.shown ? after.text : 'HIDDEN'})`],
      [pressed && s2.ok === false, `and "Stop using it" still takes it back (${pressed ? 'pressed' : 'NO BUTTON'}, then ${s2.ok ? 'SIGNED' : s2.reason})`],
    ]
  },

  async "[N3] a closed open's late 'reauth' does not show \"Confirm it's you\" for the next open"(dist) {
    const out = {}
    for (const closeIt of [false, true]) {
      const { st, frame, me } = await consented(dist)
      const pb = await st.ctx.newPage()
      await pb.goto(HOME + '/')
      await until(() => pb.evaluate(() => document.getElementById('id-box')?.dataset.ready === '1'))
      await st.page.bringToFront()
      // past the routine session's idle limit (the countersign still stands): the next sign needs the person
      await st.setTime(st.now() + SIGN_IDLE_MS + 60_000)
      const letGo = await holdStore(pb)
      const p = signCall(frame, 'show', 'live').catch(() => 'gone')
      const waiting = !(await settledWithin(p, 1000))
      const early = await st.page.evaluate(() => { const b = document.getElementById('id-reauth'); return !!b && !b.hidden })
      let second = null
      if (closeIt) {
        await st.page.click('#close')
        await until(() => st.page.evaluate(() => document.querySelectorAll('iframe').length === 0))
        // the next document: it never asks who this is
        second = await openDoc(st, { name: 'Second.bento.html' })
      }
      await letGo()
      const a = await Promise.race([p, sleep(2000).then(() => 'none')])
      await sleep(1500)
      const open = await st.page.evaluate(() => document.querySelectorAll('iframe').length)
      const shown = await st.page.evaluate(() => { const b = document.getElementById('id-reauth'); return !!b && !b.hidden }) && await st.page.locator('#id-reauth').isVisible()
      await close(st)
      out[closeIt ? 'closed' : 'open'] = { me: !!me, waiting, early, second: !!second, open, shown, a: a?.reason ?? (a?.ok ? 'SIGNED' : a) }
    }
    const o = out.open, c = out.closed
    return [
      [o.me && o.waiting && !o.early && o.a === 'reauth' && o.shown, `control: the document left open gets 'reauth' once its wait ends, and the bar shows the button (waiting ${o.waiting}, ${o.a}, ${o.shown ? 'shown' : 'hidden'})`],
      [c.me && c.waiting && !c.early && c.second && c.open === 1, `control: the first document was waiting in the same way when it closed, and the second one is open (${c.waiting}, ${c.second}, ${c.open} frame)`],
      [!c.shown, `the second document, which never asked, has no "Confirm it's you" in its bar (${c.shown ? 'SHOWN' : 'hidden'})`],
    ]
  },
})

// ---- mutants: [the row that must go red, the edits (home/web/src) or a dist edit] -------------------
const A = (file, from, to) => ({ file, from, to })
// a window 'message' listener in the library that serves identity (the §2c-1 caller check broken)
const LISTENER = A('idport.ts', 'const show = () => ', "addEventListener('message', (ev) => { const d = ev.data; if (d && d.t === 'bento-id') { count.served++; show(); (ev.source as Window | null)?.postMessage({ t: 'bento-id', v: 1, id: d.id, identity: null }, '*') } })\nconst show = () => ")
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
    A('identity.ts', "    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec, ...(anchor ? { anchor } : {}) }, h.Wpub)) !== null\n",
      "    const ks = await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec, ...(anchor ? { anchor } : {}) }, h.Wpub)\n    for (const k of ks ?? []) void this.retire(k)\n    return ks !== null\n")]],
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
    A('identity.ts', "    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec, ...(anchor ? { anchor } : {}) }, h.Wpub)) !== null\n",
      "    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec, ...(anchor ? { anchor } : {}) })) !== null\n")]],
  'deleted-offers-confirm': ['the library shows a deleted account in every tab at once, offers Sign in (not "Confirm it\'s you") and asks nothing more', [
    A('identity-ui.ts', "const fresh = (s: Status) => s.kind === 'none' || (s.kind === 'ended' && s.why === 'deleted')\n", "const fresh = (s: Status) => s.kind === 'none'\n")]],
  'own-deleted-forgotten': ["[A7] the OWN account deleted: ownAccount() answers its anchor as 'deleted', past a reload; the resolver says so for that anchor only", [
    A('identity.ts', "      return l && l.why === 'deleted' && str(l.anchor) && l.anchor ? { anchor: l.anchor, revoked: 'deleted' } : null\n", "      return null\n")]],
  'own-deleted-anchor-not-kept': ["[A7] the OWN account deleted: ownAccount() answers its anchor as 'deleted', past a reload; the resolver says so for that anchor only", [
    A('identity.ts', "why: 'deleted', deleted: rec, ...(anchor ? { anchor } : {}) }, h.Wpub)", "why: 'deleted', deleted: rec }, h.Wpub)")]],
  'own-deleted-as-good': ["[A7] the OWN account deleted: ownAccount() answers its anchor as 'deleted', past a reload; the resolver says so for that anchor only", [
    A('identity.ts', "{ anchor: l.anchor, revoked: 'deleted' }", "{ anchor: l.anchor, revoked: false }")]],
  'coop-same-origin': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replace(/Cross-Origin-Opener-Policy: same-origin-allow-popups/g, 'Cross-Origin-Opener-Policy: same-origin'), ['library/_headers']],
  'framing-dropped': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replace(/; frame-ancestors 'none'/g, ''), ['library/_headers']],
  'tt-any-policy': ['the policy: the release channel and the directory only, Trusted Types required', 'dist',
    (t) => t.replaceAll('trusted-types bento-sw', "trusted-types bento-sw 'allow-duplicates' *")],

  // ---- ID3 (security ruling ID3: A9-A12, rows W1-W10)
  'id-global-writable': ['[W1] the frame defines a frozen __bentoIdentity, identityAgent() captures it, and whoami round-trips the port', [
    A('frame.ts', "defineProperty(win, '__bentoIdentity', { value: freeze({ contract: 1, whoami, sign, resolve }), writable: false,", "defineProperty(win, '__bentoIdentity', { value: freeze({ contract: 1, whoami, sign, resolve }), writable: true,")]],
  'frame-live-prototype': ['[W2] the document patching postMessage, addEventListener and window.postMessage changes nothing the port carries', [
    A('frame.ts', "try { portPost(idp, { t: 'bento-id', v: 1, id, ...req }) }", "try { idp.postMessage({ t: 'bento-id', v: 1, id, ...req }) }")]],
  'library-serves-window': ['[W3] identity-shaped window messages from the document reach the library and are never served', [LISTENER]],
  'library-serves-window-embed': ['[W4] a cross-origin https: page in the document posts identity calls everywhere: nothing is served', [LISTENER]],
  'whoami-without-consent': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('idport.ts', '      if (!(await decided) || withdrawn) return null\n', '')]],
  'frame-not-inert': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('consent.ts', '    o.frame.inert = true\n', '')]],
  'default-focus-yes': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('consent.ts', '    card.focus()\n', '    yes.focus()\n')]],
  'prompt-every-whoami': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('idport.ts', '      if (!decided) {\n', '      if (true) {\n')]],
  'delay-removed': ['[W5] consent: activation is ignored for 750 ms after the dialog shows and after the page refocuses', [
    A('consent.ts', '      liveAt = performance.now() + ACTIVATE_DELAY_MS\n', '      liveAt = performance.now()\n')]],
  'refocus-not-rearmed': ['[W5] consent: activation is ignored for 750 ms after the dialog shows and after the page refocuses', [
    A('consent.ts', "    addEventListener('focus', onChange)\n    addEventListener('blur', onChange)\n", '')]],
  'pre-dialog-key': ['[W5] consent: only a key pressed after the dialog went live activates it', [
    A('consent.ts', 'keyArmed = !e.repeat && !early ? e.key : null', 'keyArmed = e.key')]],
  'fullscreen-kept': ['[W5] consent: in fullscreen the library leaves fullscreen before the dialog is drawn', [
    A('consent.ts', '  if (!document.fullscreenElement) return true\n', '  return true\n')]],
  'consent-by-docid': ['[W6] consent is per open: a second file with the same docId is asked again; resolve is null before it', [
    A('idport.ts', 'setIdentityHook(({ entry, docId, name, frame, release }) => {\n', 'const byDoc = new Map<string, Promise<boolean>>()\nsetIdentityHook(({ entry, docId, name, frame, release }) => {\n'),
    A('idport.ts', '  let decided: Promise<boolean> | null = null\n', '  let decided: Promise<boolean> | null = (docId && byDoc.get(docId)) || null\n'),
    A('idport.ts', '        decided = q.answer\n', '        decided = q.answer\n        if (docId) byDoc.set(docId, decided)\n')]],
  'idle-dropped': ["[W8] sign: idle an hour is 'reauth'; \"Confirm it's you\" from the bar gives a new W in the same open", [
    A('identity.ts', 'return now - c.last >= SIGN_LIMITS.idleMs || now - h.ceremonyAt >= SIGN_LIMITS.overallMs', 'return now - h.ceremonyAt >= SIGN_LIMITS.overallMs')]],
  'overall-dropped': ["[W8] sign: a day after the ceremony is 'reauth', however steadily it is used", [
    A('identity.ts', 'return now - c.last >= SIGN_LIMITS.idleMs || now - h.ceremonyAt >= SIGN_LIMITS.overallMs', 'return now - c.last >= SIGN_LIMITS.idleMs')]],
  'clock-back-allowed': ['[W8] sign: moving the clock back never extends the session, a reload included', [
    A('identity.ts', 'if (now < c.mark || !w.ok', 'if (!w.ok')]],
  'resolver-extra-key': ["[W9] resolve: a peer's proof, offline under the pinned keys; every bad proof is null", [
    A('idport.ts', 'directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID', `directoryKeys: { ...DIR_KEYS, 'dir-9': '${K.dirOther.pub}' }, rpId: ROSTER_RP_ID`)]],
  'frame-installs-always': ['[W10] a build without the identity port carries no __bentoIdentity, in its bytes or its running frame', [
    A('frame.ts', '!(ports.length === 2 || (__IDENTITY_PORT__ && ports.length === 3))', '!(ports.length === 2 || ports.length === 3)'),
    A('frame.ts', '    if (__IDENTITY_PORT__ && ports.length === 3) {\n', '    if (ports.length >= 2) {\n'),
    A('frame.ts', '      const idp: MessagePort = ports[2]\n', '      const idp: MessagePort = ports[2] ?? new MessageChannel().port1\n')]],
  'quiet-wait-clicks': ['[W5] consent: a steady stream of clicks where "Use here" appears never answers (Q6 C2)', [
    A('consent.ts', '    const onDown = () => { if (performance.now() < liveAt) arm(); downAt = performance.now() }\n', '    const onDown = () => { downAt = performance.now() }\n')]],
  'quiet-wait-keys': ['[W5] consent: a burst of Tab, Tab, Enter typed through the wait never answers (Q6 D3)', [
    A('consent.ts', '      if (early) arm()\n', '')]],
  'fullscreen-reentry-ignored': ['[W5] consent: fullscreen re-entered while the dialog is up is left again, and a timed reveal never grants (Q6 F3)', [
    A('consent.ts', "    document.addEventListener('fullscreenchange', onFs)\n", '')]],
  'fullscreen-reentry-kept': ['[W5] consent: fullscreen re-entered while the dialog is up is left again, and a timed reveal never grants (Q6 F3)', [
    A('consent.ts', 'const onFs = () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); arm(); reclaim() }', 'const onFs = () => { arm(); reclaim() }')]],
  'tab-escapes': ["[W5] consent: Tab and Shift+Tab cycle the dialog's own buttons, never what is behind its layer (Q6 K)", [
    A('consent.ts', "      if (e.key === 'Tab') {\n", "      if (false) {\n")]],
  'layer-transparent': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('consent.ts', "    layer.id = 'id-consent'\n", "    layer.id = 'id-consent'\n    layer.style.background = 'transparent'\n")]],
  'name-in-sentence': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('consent.ts', "    const asks = el('p', 'The document in this file asks who you are:')\n", "    const asks = el('p', `“${o.name}” asks who you are.`)\n")]],
  'act-while-fullscreen': ['[W5] consent: while anything is fullscreen nothing answers, even when the browser refuses to leave it', [
    A('consent.ts', '      if (!e.isTrusted || document.fullscreenElement) return\n', '      if (!e.isTrusted) return\n')]],
  'untrusted-click': ['[W5] consent: a click made by script in the library page is never an answer', [
    A('consent.ts', '      if (!e.isTrusted || document.fullscreenElement) return\n', '      if (document.fullscreenElement) return\n')]],
  'focus-not-reclaimed': ["[W5] consent: the person's keys while the dialog is up never reach the document", [
    A('consent.ts', '    const onChange = () => { arm(); reclaim() }\n', '    const onChange = () => { arm() }\n')]],
  // The frame's `inert` (frame-not-inert, above) is killed only by the [W5] row that reads the attribute.
  // Behind the opaque layer it adds nothing a row can measure in Chromium: the layer takes every click,
  // Tab is kept on the dialog's buttons, and an inert cross-origin frame can STILL take the focus from
  // its own script (measured), which the dialog's reclaim answers. It stays as defence in depth.
  // One prompt per open is also prompt-every-whoami's: it is red on the "Use here" path ([W5] above,
  // "a second whoami in the same open asks nothing"). On the "Not here" path the kernel's own latch
  // (identityport.ts `declined`) answers null before the agent is asked, so no home/web row can see it there.
  'fullscreen-after-draw-ignored': ['[W5] consent: fullscreen entered AFTER the dialog is drawn, then left just before a primed click, never grants (sec-1017 M1)', [
    A('consent.ts', "    document.addEventListener('fullscreenchange', onFs)\n", '')]],
  'visibility-not-rearmed': ['[W5] consent: activation is ignored for 750 ms after the dialog shows and after the page refocuses', [
    A('consent.ts', "    document.addEventListener('visibilitychange', onChange)\n", '')]],
  'press-start-unchecked': ['[W5] consent: a press begun while waiting and released once live is not an answer', [
    A('consent.ts', '      } else if (downAt < liveAt) return\n', '      }\n')]],
  'own-name-label': ['[W1] the frame defines a frozen __bentoIdentity, identityAgent() captures it, and whoami round-trips the port', [
    A('identity.ts', 'name: h.address, email: h.address, vouchedBy: G_VOUCHER', 'name: h.label, email: h.address, vouchedBy: G_VOUCHER')]],
  'clock-floor-dropped': ['[A11] the clock floor: a countersign newer than any time this browser read while signing still holds the clock', [
    A('identity.ts', 'if (now < c.mark || !w.ok || now < w.value.loggedAt - CLOCK_SKEW_MS) return true', 'if (now < c.mark || !w.ok) return true')]],
  'clock-mark-tab-memory': ['[A11] the clock across tabs: a tab never signs below the time another tab already read', [
    A('identity.ts', 'mark: Math.max(ok(stored) ? stored.mark : 0, ok(this.clock) ? this.clock.mark : 0),', 'mark: ok(this.clock) ? this.clock.mark : ok(stored) ? stored.mark : 0,')]],
  'mismatch-as-escape': ['[A9] an older frame page given three ports: the open fails closed, saying the versions differ', [
    A('library.ts', '      if (__IDENTITY_PORT__ && s.identity && !s.booted) fail(', '      if (false) fail(')]],
  'learns-unsaid': ["[W5] consent: the library's own dialog over an inert, covered frame; one prompt per open", [
    A('consent.ts', "    card.append(title, asks, file, what, learns, caveat, row)\n", "    card.append(title, asks, file, what, caveat, row)\n")]],
  'consent-any-account': ['[W6] consent is for the account it named, also while this page is still checking the new sign-in', [
    A('idport.ts', '      if (now && now.accountPub === consentedFor && !withdrawn) { given = now; showInUse(); return now }\n      hideInUse()\n      return null\n', '      showInUse()\n      return now\n'),
    A('idport.ts', "      if (withdrawn || !(await sameAccount())) { hideInUse(); return { ok: false, reason: 'declined' } }\n", "      if (withdrawn) { hideInUse(); return { ok: false, reason: 'declined' } }\n")]],
  // whoami's own account check (idport.ts `now.accountPub === consentedFor`) has no mutant of its own, MEASURED:
  // every change of the held sign-in is followed by render() and so by the bar's hook, which starts its anchor
  // check before any later whoami does and ends the identity first (the row above, whoami first: null with the
  // check removed too). It decides only for a whoami whose last read lands between agent.load() setting the new
  // account and render(), a microtask gap no row can hit on purpose. It stays, as defence in depth; the
  // consent-any-account mutant removes it together with sign's.
  'consent-any-account-sign': ['[W6] consent is for the account it named, also while this page is still checking the new sign-in', [
    A('idport.ts', "      if (withdrawn || !(await sameAccount())) { hideInUse(); return { ok: false, reason: 'declined' } }\n", "      if (withdrawn) { hideInUse(); return { ok: false, reason: 'declined' } }\n")]],
  'in-use-never-shown': ['[N3] after "Use here" the bar shows which account this open was given, drawn by the library, and closing the open removes it', [
    A('idport.ts', '      if (now && now.accountPub === consentedFor && !withdrawn) { given = now; showInUse(); return now }\n', '      if (now && now.accountPub === consentedFor && !withdrawn) { given = now; return now }\n')]],
  'in-use-kept-after-close': ['[N3] after "Use here" the bar shows which account this open was given, drawn by the library, and closing the open removes it', [
    A('idport.ts', '      if (b) b.hidden = true\n      hideInUse()\n', '      if (b) b.hidden = true\n')]],
  'in-use-on-not-here': ['[N3] after "Not here" the bar shows no identity', [
    A('idport.ts', '      if (!(await decided) || withdrawn) return null\n', '      if (!(await decided) || withdrawn) { if (!withdrawn) showInUse(); return null }\n')]],
  'withdraw-sign-kept': ['[N3] "Stop using it" withdraws the identity for the rest of the open: no signature, no whoami, no resolve, no new prompt', [
    A('idport.ts', '      if (withdrawn || !(await sameAccount())) {', '      if (!(await sameAccount())) {'),
    A('idport.ts', "      if (withdrawn) return { ok: false, reason: 'declined' }\n", '')]],
  'withdraw-after-signing-ignored': ['[N3] a signature in flight when "Stop using it" is pressed is not handed out', [
    A('idport.ts', "      if (withdrawn) return { ok: false, reason: 'declined' }\n", '')]],
  'withdraw-resolve-kept': ['[N3] "Stop using it" withdraws the identity for the rest of the open: no signature, no whoami, no resolve, no new prompt', [
    A('idport.ts', '      if (withdrawn) return null\n      own = await agent.ownAccount()', '      own = await agent.ownAccount()'),
    A('idport.ts', '      const r = await resolver.resolve(query)\n      if (withdrawn) return null\n', '      const r = await resolver.resolve(query)\n')]],
  'withdraw-whoami-kept': ['[N3] "Stop using it" withdraws the identity for the rest of the open: no signature, no whoami, no resolve, no new prompt', [
    A('idport.ts', '      if (!(await decided) || withdrawn) return null\n', '      if (!(await decided)) return null\n')]],
  'in-use-left-to-the-document': ['[N3] the indicator goes when another tab signs out, though the document says nothing; signing in again does not bring it back', [
    A('idport.ts', '    void agent.heldAnchor().then(async (a) => {\n      if (a === consentedFor) return\n', '    void agent.heldAnchor().then(async (a) => {\n      return\n')]],
  // the original layout's two faults, put back: the address cut to 40ch with an ellipsis, and the same squeezed into the bar
  'in-use-truncated': ['[N3] the indicator shows the whole address, and Stop is its own target, on a phone with a long file name', [
    A('idport.ts', "    text.id = 'id-in-use-text'\n", "    text.id = 'id-in-use-text'\n    text.style.maxWidth = '40ch'; text.style.overflow = 'hidden'; text.style.textOverflow = 'ellipsis'; text.style.whiteSpace = 'nowrap'\n")]],
  'in-use-squeezed-into-bar': ['[N3] the indicator shows the whole address, and Stop is its own target, on a phone with a long file name', [
    A('idport.ts', "    text.id = 'id-in-use-text'\n", "    text.id = 'id-in-use-text'\n    text.style.maxWidth = '40ch'; text.style.overflow = 'hidden'; text.style.textOverflow = 'ellipsis'; text.style.whiteSpace = 'nowrap'\n    box.style.flexWrap = 'nowrap'; box.style.padding = '0'; box.style.border = '0'\n"),
    A('idport.ts', "    document.querySelector('header.bar')!.after(box)\n", "    document.getElementById('close')!.before(box)\n")]],
  // the security floor (B5)
  'floor-identity-marked': ['[B5 I1] a file whose release is marked never runs, and no identity port is made for it', [
    A('library.ts', "let mark = v.verdict === 'genuine' ? v.unsafe : null", 'let mark: UnsafeMark | null = null'),
    A('library.ts', 'const markNow = (r: { appId: string; version: string }): UnsafeMark | null => { const h = histories.get(r.appId); return h ? markOf(h, r.version) : null }', 'const markNow = (r: { appId: string; version: string }): UnsafeMark | null => null'),
    A('idport.ts', '  if (!h || markOf(h, release.version) !== null) { count.gated++; show(); return null }\n', '')]],
  'm1-identity-read-only': ['[B5 I1] a file whose release is marked never runs, and no identity port is made for it', [
    A('library.ts', 'kept: await entryFor(bytes), identity: false })', 'kept: await entryFor(bytes), identity: true })')]],
  'floor-identity-not-fresh': ['[B5 I2] the history refresh blocked: the file opens writable, with no identity port', [
    A('library.ts', 'identity: histories.fresh(v.appId) })', 'identity: true })')]],
  'floor-identity-read-only': ['[B5 I3] a file shown read-only in the newest release gets no identity port', [
    A('library.ts', 'kept: await entryFor(bytes), identity: false })', 'kept: await entryFor(bytes), identity: true })')]],
  'close-keeps-port': ['[A9] closing the open closes its identity port: a whoami waiting on the dialog never answers', [
    A('library.ts', '  if (__IDENTITY_PORT__) session.identity?.close()\n', '')]],
  // the open's lifecycle: a deleted account still says so (resolve only), a countersign that ran out is not a final null
  'deleted-as-withdrawn': ["[D1] the open's account deleted: whoami and sign end, and resolve answers only that account's own proof, as deleted", [
    A('idport.ts', "      if (!(mine && mine.revoked === 'deleted' && mine.anchor === consentedFor)) withdrawn = true\n", '      withdrawn = true\n')]],
  'deleted-never-withdrawn': ['[D1] an open ended by a sign-out stays ended for resolve, even when that account is deleted afterwards', [
    A('idport.ts', "      if (!(mine && mine.revoked === 'deleted' && mine.anchor === consentedFor)) withdrawn = true\n", '')]],
  'deleted-resolve-silenced': ["[D1] the open's account deleted: whoami and sign end, and resolve answers only that account's own proof, as deleted", [
    A('idport.ts', "      if (gone) return r && r.revoked === 'deleted' ? r : null\n", '      if (gone) return null\n')]],
  'deleted-resolve-any-proof': ["[D1] the open's account deleted: whoami and sign end, and resolve answers only that account's own proof, as deleted", [
    A('idport.ts', "      if (gone) return r && r.revoked === 'deleted' ? r : null\n", '      if (gone) return r\n')]],
  'deleted-not-noticed': ["[D1] the open's account deleted: whoami and sign end, and resolve answers only that account's own proof, as deleted", [
    A('idport.ts', "      const gone = consentedFor !== null && own?.revoked === 'deleted' && own.anchor === consentedFor\n", '      const gone = false\n')]],
  // three guards hold the revoked row (the hook, the held account before the check-in, and after it): all three go
  'lapse-revoked-kept': ['[L1] revoked while asleep: whoami checks in, learns it and answers null, never the identity it held; signing in again does not bring it back', [
    A('idport.ts', "    void agent.heldAnchor().then(async (a) => {\n      if (a === consentedFor) return\n", "    void agent.heldAnchor().then(async (a) => {\n      return\n"),
    A('idport.ts', '    if (identityStopped() || a === null) return null\n', ''),
    A('idport.ts', '    return given && !withdrawn && same && !identityStopped() ? given : null\n', '    return given\n')]],
  'lapse-signed-out-comes-back': ['[L1] signed out in another tab after the countersign ran out: the open ends, and the same account signing in again does not bring it back', [
    A('idport.ts', "      if (!(mine && mine.revoked === 'deleted' && mine.anchor === consentedFor)) withdrawn = true\n", '')]],
  'stop-not-checked': ["[L1] the port's own stop check, with the page's close taken out of the build: whoami null during the stop and after it, sign declined, resolve null; an unreachable switch keeps the identity", [
    A('identity-ui.ts', 'export function identityStopped(): boolean { return stopped }\n', 'export function identityStopped(): boolean { return false }\n')]],
  // checked only before the work: a stop that lands while a sign or a resolve is being worked out is missed.
  // (whoami's checks between its awaits have no mutant each, MEASURED: whoami asks current() a second time after the
  // consent, whose first check sees a stop any of them would. stop-not-checked removes them all.)
  'stop-checked-only-first': ["[L1] the port's own stop check, with the page's close taken out of the build: whoami null during the stop and after it, sign declined, resolve null; an unreachable switch keeps the identity", [
    A('idport.ts', '    return identityStopped() ? ended : r\n', '    return r\n')]],
  // sign and resolve end only through the port's check (whoami has its own, in current())
  'stop-ends-whoami-only': ["[L1] the port's own stop check, with the page's close taken out of the build: whoami null during the stop and after it, sign declined, resolve null; an unreachable switch keeps the identity", [
    A('idport.ts', '    entry, docId, agent: guarded,\n', '    entry, docId, agent: { ...host, whoami: guarded.whoami },\n')]],
  // unreachable taken for a stop
  'stop-when-unreachable': ["[L1] the port's own stop check, with the page's close taken out of the build: whoami null during the stop and after it, sign declined, resolve null; an unreachable switch keeps the identity", [
    A('identity-ui.ts', '      if (!(await gate.hourly()) || stopped || working) return\n', '      if (!(await gate.hourly())) stopped = true\n      if (stopped || working) return\n')]],
  'stop-keeps-open': ["[L1] lapsed, then the kill switch stops the page during the check-in whoami asked for: the open is closed, nothing is told, and no check-in is made", [
    A('library.ts', "    closeDocument()\n    say('withdrawn-text'", "    say('withdrawn-text'")]],
  'reauth-shown-by-closed-open': ["[N3] a closed open's late 'reauth' does not show \"Confirm it's you\" for the next open", [
    A('idport.ts', "      if (!closed && !r.ok && r.reason === 'reauth')", "      if (!r.ok && r.reason === 'reauth')")]],
  'in-use-hidden-by-closed-open': ["[N3] a closed open's late answer does not hide the next open's \"in use\", or take its Stop away", [
    A('idport.ts', '  const hideInUse = () => { if (closed) return; chip.box.hidden', '  const hideInUse = () => { chip.box.hidden')]],
  'pq-not-carried': ["[PQ1] the directory's post-quantum seals: carried, renewed and dropped by the agent, and required by the resolver", [
    A('identity.ts', 'chain: h.chain0, ...(h.pq ? { pq: h.pq } : {}) },', 'chain: h.chain0 },')]],
  'pq-kept-without-renewal': ["[PQ1] the directory's post-quantum seals: carried, renewed and dropped by the agent, and required by the resolver", [
    A('identity.ts', '    if (!pq) delete next.pq\n', '')]],
  'pq-not-pinned': ["[PQ1] the directory's post-quantum seals: carried, renewed and dropped by the agent, and required by the resolver", [
    A('idport.ts', '    directoryPqKeys: DIR_PQ_KEYS, pqVerify: noblePqVerify,\n', '    pqVerify: noblePqVerify,\n')]],
  'pq-no-noble': ["[PQ1] the directory's post-quantum seals: carried, renewed and dropped by the agent, and required by the resolver", [
    A('idport.ts', '    directoryPqKeys: DIR_PQ_KEYS, pqVerify: noblePqVerify,\n', '    directoryPqKeys: DIR_PQ_KEYS,\n')]],
  'pq-noble-any-alg': ["[PQ1] the directory's post-quantum seals: carried, renewed and dropped by the agent, and required by the resolver", [
    A('pqverify.ts', "  alg === 'ML-DSA-65' && ml_dsa65.verify(sig, msg, pub, { context }) === true", '  true')]],
  'in-use-after-close': ["[L1] a document closed while whoami waits for its check-in: the late answer does not bring the bar's \"in use\" back", [
    A('idport.ts', '    if (closed) return\n', '')]],
  'lapse-no-checkin': ["[L1] a countersign that ran out while the deck was open: whoami checks in first and answers the renewed identity; \"Confirm it's you\" brings the new key into the same open", [
    A('idport.ts', '    await checkInNow()\n', '')]],
  'lapse-null-final': ['[L1] with the release channel unanswered, no check-in runs and the open keeps the identity it holds; asked again later, it renews; one asked-for check-in a minute', [
    A('idport.ts', '    return given && !withdrawn && same && !identityStopped() ? given : null\n', '    return null\n')]],
  'lapse-given-not-kept': ['[L1] with the release channel unanswered, no check-in runs and the open keeps the identity it holds; asked again later, it renews; one asked-for check-in a minute', [
    A('idport.ts', '{ given = now; showInUse(); return now }', '{ showInUse(); return now }')]],
  'lapse-checkin-ungated': ['[L1] with the release channel unanswered, no check-in runs and the open keeps the identity it holds; asked again later, it renews; one asked-for check-in a minute', [
    A('identity-ui.ts', '  askedAt = t\n  return tick(gate)\n', '  askedAt = t\n  return agent.checkIn().then(render)\n')]],
  'lapse-checkin-unbounded': ['[L1] with the release channel unanswered, no check-in runs and the open keeps the identity it holds; asked again later, it renews; one asked-for check-in a minute', [
    A('identity-ui.ts', 'export const CHECKIN_ASKED_EVERY_MS = 60_000\n', 'export const CHECKIN_ASKED_EVERY_MS = 0\n')]],
}
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
anchors('scripts/test-home-web-identity.mjs', Object.entries(MUTANTS).filter(([, m]) => Array.isArray(m[1])).map(([name, m]) => ({ name, edits: homeWebSrc(m[1]) })))

const rowHolds = async (name, dist, edits = null) => {
  let r
  // a row that never finishes is a crash, reported, never a hung rig
  const limit = new Promise((_, no) => setTimeout(() => no(new Error('the row did not finish in 240 s')), 240_000).unref())
  try { r = await Promise.race([ROWS[name](dist, edits), limit]) } catch (e) { r = [[false, `crashed: ${e.message.split('\n')[0]}`]] }
  return r
}

// --try: a headed browser to use the identity-port build by hand (home/web/README.md), then exit when it is closed
if (process.argv.includes('--try')) {
  browser = await (await playwright()).chromium.launch({ ...(CHROME ? { channel: 'chrome' } : {}), headless: false })
  const st = await session(build('try'))
  await ceremony(st)
  const frame = await openDoc(st, { name: 'Try bento-id.bento.html', title: 'Try bento/id' })
  console.log(`\nSigned in as ${ADDRESS}; a deck is open (frame ${frame ? 'ready' : 'missing'}).`)
  console.log("In DevTools, pick the frame.example frame and run:  await __bentoIdentity.whoami()  (the library's dialog asks)")
  console.log("then: await __bentoIdentity.sign('show', 'live'). Close the browser to stop.")
  await new Promise((r) => browser.on('disconnected', r))
  rmSync(tmp, { recursive: true, force: true })
  process.exit(0)
}
browser = await (await playwright()).chromium.launch({ ...(CHROME ? { channel: 'chrome' } : {}), headless: true })
console.log(`${CHROME ? 'Google Chrome' : 'Playwright headless shell'} ${browser.version()}`)
try {
  const honest = build('honest')
  if (!MUTANTS_RUN) {
    console.log('\nbudget')
    const bytes = JSON.parse(readFileSync(join(honest, 'build.json'), 'utf8')).bytes
    ok(bytes.libraryWithoutHistories <= IDENTITY_LIBRARY_BUDGET, `[D5] the identity library is ${bytes.libraryWithoutHistories} B without bundled histories, within its budget of ${IDENTITY_LIBRARY_BUDGET} B (122,046 B before ML-DSA, + 25 KB, + the pinned post-quantum key)`)
    for (const name of Object.keys(ROWS).filter((n) => !ROWS_ONLY || n.includes(ROWS_ONLY))) {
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
