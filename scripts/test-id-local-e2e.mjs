#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/id END TO END on this machine, on TEST keys only: the real directory
// under `wrangler dev`, the real sign-in host, bento/home in the browser (an
// identity-port --live build) and a slides deck built from this tree, joined
// by the real relay Room. Two people (alice and bob) set up accounts by mailed
// link with a virtual passkey, sign in to bento/home, open one live deck, and
// see each other verified in the People panel. alice then signs in from a
// second browser; every browser sleeps past its countersign and gets its ✓
// back in the same open with "Confirm it's you"; alice deletes her account,
// the clock jumps past the 72-hour wait, and her first browser shows her
// other browser as "account deleted".
//
//   node scripts/test-id-local-e2e.mjs          # the rig (headless), tier: full
//   node scripts/test-id-local-e2e.mjs --try    # the same world, headed, to click through by hand
//
// Options: --keep (leave the scratch folder), --shell <Bento_Slides.bento.html>
// (skip the slides build: a shell built from this tree, e.g. from --keep).
//   node scripts/test-id-local-e2e.mjs --app spaces   (the same way with a bento/spaces file)
// Environment: PLAYWRIGHT_MODULE (else the check's cached Playwright, else
// `playwright`), WRANGLER (else wrangler WRANGLER_VERSION, installed once into
// ~/.cache/bento-check/), CHROME_PATH.
//
// Nothing here is a production key or account. Every key is minted for the run:
// the directory's countersign key (DIR_KEY_JWK, kid dev-1), the release key that
// signs the slides history and the kill-switch status, the passkeys (a CDP
// virtual authenticator). The directory runs with DEV=1 and MAILER=log, so mail
// is printed, never sent, and the rig reads the links from wrangler's output.
//
// Origins: https://home.bento.page (the library), https://frame.example (the
// frame site), https://signin.id.bento.page (server/signin/local.mjs's worker)
// and https://id.bento.page (proxied to wrangler dev on 127.0.0.1) are routed
// in-process by Playwright, which is what lets a passkey for rp id.bento.page
// run on this machine. wss://sync.bento.page is the real Room
// (scripts/lib/relay-route.mjs, routeWebSocket). Everything else is refused
// and counted. In --try mode https://mail.example is a mailbox page listing
// what the directory "sent", with buttons that move every clock a day (23 h 45 min) or
// 50 minutes on.
//
// THE CLOCK. A deletion waits 72 hours on the directory's clock. The rig
// restarts wrangler (its state persists) with DEV_CLOCK_SKEW_MS, which the
// directory honours only with DEV=1 and MAILER=log (src/devclock.js), and
// moves every browser's clock (Playwright's) by the same amount, a day
// (23 h 45 min) at a time so no countersign lapses, with "Confirm it's you"
// after each day because routine signing stops after an idle hour (A11).
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { addressKey } from '../server/directory/src/address.js'
import { openObject, openingKey } from '../server/directory/src/backupseal.js'
import { main as backupTool, mintBackupKeys } from '../server/directory/backup.mjs'
import { s3Mock } from './lib/s3-mock.mjs'
import { mintLogKeys } from '../server/directory/logkeys.mjs'
import { siteHandler } from '../server/signin/local.mjs'
import { parseHeaders } from '../home/web/serve.mjs'
import { derivePins } from './lib/release-pins.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TRY = process.argv.includes('--try')
const KEEP = process.argv.includes('--keep')
const argOf = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : null)
/** The app whose file is opened: slides, or spaces with `--app spaces`. Where its People panel and its rows are. */
const APP = argOf('--app') ?? 'slides'
const UI = {
  slides: { title: 'Slides', ready: '.ed-title', share: '.ed-btn-share', live: '.ed-dropdown.open button', panel: '.ed-dropdown.open .ed-share-pop', peer: '.ed-share-peers .ed-share-peer', me: '.ed-share-me', who: '.who', name: '.ed-share-name input' },
  spaces: { title: 'Spaces', ready: '.sp-live', share: '.sp-live', live: '.sp-people button', panel: '.sp-people', peer: '.sp-plist .sp-pitem', me: '.sp-pme', who: '.sp-pname', name: '.sp-share-name input' },
}[APP]
if (!UI) { console.error(`--app: slides or spaces, not ${APP}`); process.exit(2) }
const WRANGLER_VERSION = '4.166.0'
const HOME = 'https://home.bento.page', FRAME = 'https://frame.example', S = 'https://signin.id.bento.page'
const DIR = 'https://id.bento.page', RELAY = 'wss://sync.bento.page', MAIL = 'https://mail.example'
const H = 3600_000, DAY_STEP = 23 * H, JUMP = DAY_STEP
const PEOPLE = { alice: 'alice@example.com', bob: 'bob@example.com' }

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`); return c }
const note = (m) => console.log(`  note  ${m}`)
const knownBreaks = []
const known = (m) => { knownBreaks.push(m); console.log(`  KNOWN ${m}`) }
const section = (m) => console.log(`\n=== ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15000) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => undefined); if (v) return v; if (Date.now() - t > ms) return v; await sleep(100) } }
const hex = (s) => createHash('sha256').update(s).digest('hex')
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })

const work = mkdtempSync(join(tmpdir(), 'bento-id-e2e-'))
const children = new Set()
const cleanup = () => {
  for (const c of children) { try { c.kill('SIGTERM') } catch { /* gone */ } }
  if (!KEEP) rmSync(work, { recursive: true, force: true })
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130) })

// ---- tools --------------------------------------------------------------------------------
function playwrightModule() {
  if (process.env.PLAYWRIGHT_MODULE) return process.env.PLAYWRIGHT_MODULE
  const cache = join(homedir(), '.cache/bento-check/browser')
  const got = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('playwright-')).sort().pop() : null
  return got ? join(cache, got, 'node_modules/playwright/index.mjs') : 'playwright'
}
function wranglerBin() {
  if (process.env.WRANGLER) return process.env.WRANGLER
  const dir = join(homedir(), `.cache/bento-check/wrangler-${WRANGLER_VERSION}`)
  const bin = join(dir, 'node_modules/.bin/wrangler')
  if (!existsSync(bin)) {
    console.log(`installing wrangler ${WRANGLER_VERSION} into ${dir} (once)`)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), '{"private":true}\n') // npm would otherwise walk up to a parent package.json
    const r = spawnSync('npm', ['install', `wrangler@${WRANGLER_VERSION}`, '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' })
    if (r.status !== 0 || !existsSync(bin)) throw new Error('could not install wrangler (set WRANGLER to a wrangler binary)')
  }
  return bin
}
const pw = await import(playwrightModule())

// ---- test keys ------------------------------------------------------------------------------
const b64u = (b) => Buffer.from(b).toString('base64url')
const dirKp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const DIR_KEY_JWK = JSON.stringify((({ kty, crv, x, y, d }) => ({ kty, crv, x, y, d }))(await crypto.subtle.exportKey('jwk', dirKp.privateKey)))
const dirKeysFile = join(work, 'directory-keys.json')
writeFileSync(dirKeysFile, JSON.stringify({ 'dev-1': b64u(await crypto.subtle.exportKey('raw', dirKp.publicKey)) }))
// post-quantum ML-DSA-65 seal key (wrangler.toml ships PQ_SEALS = "on" from day 1; test key)
const dirPqKp = await crypto.subtle.generateKey({ name: 'ML-DSA-65' }, true, ['sign', 'verify'])
const DIR_PQ_KEY = b64u(await crypto.subtle.exportKey('raw-seed', dirPqKp.privateKey))
const dirPqKeysFile = join(work, 'directory-pq-keys.json')
writeFileSync(dirPqKeysFile, JSON.stringify({ 'pq-1': { alg: 'ML-DSA-65', pub: b64u(await crypto.subtle.exportKey('raw-public', dirPqKp.publicKey)) } }))
// the roster log: the directory signs nothing without its keys and the minimum countersign date (test values)
const rosterLog = (await mintLogKeys('id.bento.page/roster-log/v1')).secrets
const MIN_COUNTERSIGN_AT = String(Date.parse('2026-01-01T00:00:00Z'))
const CHALLENGE_KEY = b64u(crypto.getRandomValues(new Uint8Array(32)))
const relKp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const relKeyFile = join(work, 'release-pub.json')
writeFileSync(relKeyFile, JSON.stringify((({ kty, crv, x, y }) => ({ kty, crv, x, y }))(await crypto.subtle.exportKey('jwk', relKp.publicKey))))
const signEnvelope = async (payload) => JSON.stringify({ payload, sig: Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, relKp.privateKey, new TextEncoder().encode(payload))).toString('base64') })

// the directory's backup (server/directory/src/backup.js), ON, into a stand-in bucket on this machine
const backupKeys = await mintBackupKeys()
const bucket = s3Mock(), bucketHttp = await bucket.listen()
const BACKUP_VARS = { ...backupKeys.vars, ...backupKeys.online, BACKUP: 'on', BACKUP_ENDPOINT: bucketHttp.url, BACKUP_REGION: bucket.region, BACKUP_BUCKET: bucket.bucket, BACKUP_ACCESS_KEY_ID: bucket.write.keyId, BACKUP_SECRET_ACCESS_KEY: bucket.write.secret }
/** Every account in the bucket, as its newest object has it: storage state by storage key. */
async function savedAccounts() {
  const priv = await openingKey(backupKeys.offline.open), out = new Map()
  for (const [k, versions] of bucket.objects) for (const v of versions) {
    const o = await openObject(v.bytes, backupKeys.offline.signers[0].pub, k.slice(3), priv)
    if (o.value.kind === 'account' && !(out.get(o.value.key)?.n > o.n)) out.set(o.value.key, o)
  }
  return new Map([...out].map(([k, o]) => [k, o.value.state]))
}

// ---- the directory under wrangler dev ------------------------------------------------------------
const mails = []
const dir = { port: 0, child: null, skew: 0, log: [] }
async function startDirectory(skew = 0, { state = 'directory-state', vars = {} } = {}) {
  dir.port = await freePort()
  dir.skew = skew
  dir.log = []
  const args = ['dev', '--port', String(dir.port), '--ip', '127.0.0.1', '--persist-to', join(work, state),
    '--var', 'DEV:1', '--var', 'MAILER:log', '--var', 'DIR_KID:dev-1', '--var', `DIR_KEY_JWK:${DIR_KEY_JWK}`, '--var', `DIR_PQ_KEY:${DIR_PQ_KEY}`, '--var', `CHALLENGE_KEY:${CHALLENGE_KEY}`,
    '--var', `MIN_COUNTERSIGN_AT:${MIN_COUNTERSIGN_AT}`, '--var', 'LOG_WITNESSES:[]', '--var', `LOG_KEY_JWK:${rosterLog.LOG_KEY_JWK}`, '--var', `VRF_KEY:${rosterLog.VRF_KEY}`,
    ...Object.entries({ ...BACKUP_VARS, ...vars }).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
    ...(skew ? ['--var', `DEV_CLOCK_SKEW_MS:${skew}`] : [])]
  const child = spawn(wranglerBin(), args, { cwd: join(ROOT, 'server/directory'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' } })
  children.add(child)
  dir.child = child
  console.log(`  directory: wrangler dev pid ${child.pid} on 127.0.0.1:${dir.port}${skew ? ` (clock +${skew / H} h)` : ''}`)
  let ready
  const up = new Promise((r) => { ready = r })
  let buf = ''
  const onData = (d) => {
    buf += d.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1)
      dir.log.push(line)
      if (/Ready on http/.test(line)) ready(true)
      const at = line.indexOf('{"devmail"')
      if (at >= 0) { try { const m = JSON.parse(line.slice(at)).devmail; mails.push({ ...m, at: Date.now() }); if (TRY) console.log(`  mail to ${m.to}: ${m.subject}`) } catch { /* not one line */ } }
      if (/directory error/.test(line)) console.log(`  directory: ${line.trim()}`)
    }
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)
  child.on('exit', (code) => { children.delete(child); ready(false); if (dir.child === child) dir.child = null; if (code && code !== 143 && dir.port) console.log(`  directory: wrangler exited ${code}`) })
  const t = setTimeout(() => ready(false), 60_000)
  const okUp = await up
  clearTimeout(t)
  if (!okUp) throw new Error(`wrangler dev did not start:\n${dir.log.slice(-20).join('\n')}`)
}
async function stopDirectory() {
  const c = dir.child
  if (!c) return
  const gone = new Promise((r) => c.once('exit', r))
  c.kill('SIGTERM')
  await Promise.race([gone, sleep(10_000)])
}
const linkIn = (kind, to) => {
  for (const m of [...mails].reverse()) {
    if (m.to !== to) continue
    const hit = String(m.body || '').match(new RegExp(`${S.replace(/\./g, '\\.')}/${kind}#[^\\s]+`))
    if (hit) return hit[0]
  }
  return null
}

// ---- the slides shell, a saved live deck, and its signed history ----------------------------------
async function appShell() {
  const copy = join(work, 'tree')
  mkdirSync(copy)
  const skip = new Set(['node_modules', '.git', 'dist', 'dist-single', 'dist-sealtest', 'working', '.claude'])
  for (const d of new Set([APP, 'slides', 'kernel', 'scripts', 'schema'])) cpSync(join(ROOT, d), join(copy, d), { recursive: true, filter: (p) => !skip.has(p.split('/').pop()) })
  for (const a of new Set([APP, 'slides'])) symlinkSync(join(ROOT, a, 'node_modules'), join(copy, a, 'node_modules'))
  console.log(`  building ${APP} (scratch copy)…`)
  const r = spawnSync('npm', ['run', 'build:single'], { cwd: join(copy, APP), encoding: 'utf8', env: { ...process.env, ZOPFLI: '0' } })
  if (r.status !== 0) throw new Error(`${APP} build failed:\n${(r.stdout + r.stderr).slice(-3000)}`)
  return join(copy, APP, `dist-single/Bento_${UI.title}.bento.html`)
}

// ---- the browser world ------------------------------------------------------------------------
const refused = [], sockets = []
const NativeResponse = globalThis.Response
const { relayWorld } = await import(join(ROOT, 'scripts/lib/relay-route.mjs'))
// relay-harness swaps in a Response shim for the Room's 101; the sign-in host's worker needs the real one
{
  const Shim = globalThis.Response
  const Either = function (body, init = {}) { return init.status === 101 || init.webSocket ? new Shim(body, init) : new NativeResponse(body, init) }
  Object.setPrototypeOf(Either, NativeResponse)
  Either.prototype = NativeResponse.prototype
  globalThis.Response = Either
}
const relay = relayWorld({ origin: RELAY, onOther: (u) => sockets.push(u) })
/**
 * The deck, as its author hands it on: a new deck is not live until its author says so, so they
 * open the Share panel, press "Go live", and save the file (⌘S; the download fallback). The
 * author's browser reaches this run's relay and nothing else.
 */
async function savedLiveDeck(browser, shellPath) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  await relay.attach(ctx, 'author')
  await ctx.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker })
  const page = await ctx.newPage()
  try {
    await page.goto(pathToFileURL(shellPath).href)
    await page.waitForFunction((sel) => window.bento?.doc && document.querySelector(sel), UI.share, { timeout: 30000 })
    await sleep(1500)
    ok(relay.log.sockets.length === 0, `a new deck contacts no relay by itself (${relay.log.sockets.length} sockets)`)
    await page.click(UI.share)
    await page.locator(UI.live, { hasText: /^Go live/ }).click({ timeout: 8000 })
    const live = await until(async () => relay.open().some((s) => s.tag === 'author'), 15000)
    ok(!!live, 'its author presses "Go live": it joins its room on the relay')
    const download = page.waitForEvent('download', { timeout: 15000 })
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
    return readFileSync(await (await download).path(), 'utf8')
  } finally {
    await ctx.close()
  }
}
let signedHistory = '', lib = null, signin = null, deckBytes = null, deckName = 'Team plan.bento.html'
const creds = { alice: new Map(), bob: new Map() } // a person's passkeys, synced across their browsers (like a platform keychain)
const people = [] // { who, name, ctx, page, auths: Map<page, {c, id}> }

async function syncCreds(p) {
  for (const [page, a] of p.auths) {
    if (page.isClosed()) { p.auths.delete(page); continue }
    const got = await a.c.send('WebAuthn.getCredentials', { authenticatorId: a.id }).catch(() => null)
    for (const c of got?.credentials ?? []) {
      const had = creds[p.who].get(c.credentialId)
      if (!had || c.signCount > had.signCount) creds[p.who].set(c.credentialId, c)
    }
  }
}
async function pushCreds(p) {
  for (const [page, a] of p.auths) {
    if (page.isClosed()) continue
    const have = new Map(((await a.c.send('WebAuthn.getCredentials', { authenticatorId: a.id }).catch(() => null))?.credentials ?? []).map((c) => [c.credentialId, c]))
    for (const c of creds[p.who].values()) {
      const h = have.get(c.credentialId)
      if (h && h.signCount >= c.signCount) continue
      if (h) await a.c.send('WebAuthn.removeCredential', { authenticatorId: a.id, credentialId: c.credentialId }).catch(() => {})
      await a.c.send('WebAuthn.addCredential', { authenticatorId: a.id, credential: c }).catch((e) => note(`addCredential: ${e.message}`))
    }
  }
}

async function person(who, name, browser) {
  const ctx = await browser.newContext({ viewport: TRY ? null : { width: 1400, height: 900 } })
  const p = { who, name, ctx, page: null, auths: new Map() }
  await ctx.clock.install()
  await ctx.route('**/*', (route) => { refused.push(route.request().url()); return route.abort() })
  await relay.attach(ctx, name)
  await ctx.route('https://bento.page/**', (route) => route.fulfill({ status: 404, body: '' })) // the kill switch's status: unanswered
  // the release channel's signed history: the library makes an identity port only in a visit that reached it (#1116)
  await ctx.route(`https://bento.page/releases/${APP}/history.json`, (route) => route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: signedHistory }))
  // each site serves exactly the paths its _headers names, with those headers (as the host would)
  const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', webmanifest: 'application/manifest+json', png: 'image/png' }
  const serveSite = (site) => (route) => {
    const path = new URL(route.request().url()).pathname
    const rules = lib[site].rules.filter((r) => r.pattern === path)
    if (!rules.length) return route.fulfill({ status: 404, body: '' })
    const file = path === '/' ? 'index.html' : path.slice(1)
    const headers = { 'content-type': TYPES[file.split('.').pop()] ?? 'application/octet-stream' }
    for (const r of rules) for (const [k, v] of r.headers) headers[k.toLowerCase()] = v
    return route.fulfill({ status: 200, headers, body: readFileSync(join(lib[site].dir, file)) })
  }
  await ctx.route(`${HOME}/**`, serveSite('library'))
  await ctx.route(`${FRAME}/**`, serveSite('frame'))
  await ctx.route(`${S}/**`, async (route) => {
    const res = await signin(new Request(route.request().url(), { method: route.request().method() }))
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  await ctx.route(`${DIR}/**`, async (route) => {
    const r = route.request(), u = new URL(r.url()), h = {}
    for (const k of ['origin', 'content-type']) if (r.headers()[k]) h[k] = r.headers()[k]
    try {
      const res = await fetch(`http://127.0.0.1:${dir.port}${u.pathname}${u.search}`, { method: r.method(), headers: h, body: ['GET', 'HEAD'].includes(r.method()) ? undefined : r.postDataBuffer() ?? undefined })
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
    } catch { return route.abort() }
  })
  if (TRY) {
    await ctx.route(`${MAIL}/**`, (route) => route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: mailboxHtml() }))
    await ctx.exposeBinding('__skipAhead', (_src, mins) => jumpClock(Number(mins) === 50 ? 50 * 60_000 : DAY_STEP))
    // the library's Open button: Chromium's picker gives no file chooser event, the input does
    await ctx.addInitScript(() => { if (location.origin === 'https://home.bento.page') delete window.showOpenFilePicker })
  }
  {
    // the library's answers to the document, in order: read by the countersign row at the end
    await ctx.addInitScript(() => {
      if (location.origin !== 'https://home.bento.page') {
        // the frame's side: what each request asked, by its number (an answer of null does not say)
        window.__idask = {}
        const pm = MessagePort.prototype.postMessage
        MessagePort.prototype.postMessage = function (m, ...r) { try { if (m && m.t === 'bento-id' && m.op) window.__idask[m.id] = m.op } catch {} return pm.call(this, m, ...r) }
        return
      }
      window.__idlog = []
      const pm = MessagePort.prototype.postMessage
      MessagePort.prototype.postMessage = function (m, ...r) {
        try { if (m && m.t === 'bento-id') window.__idlog.push({ at: Date.now(), id: m.id, who: 'identity' in m ? (m.identity ? 'identity:' + (m.identity.devicePub || m.identity.name || '?').slice(0, 8) : 'null') : undefined, res: m.result ? (m.result.ok ? 'signed:' + String(m.result.pub).slice(0, 8) : m.result.reason) : undefined }) } catch {}
        return pm.call(this, m, ...r)
      }
    })
  }
  ctx.on('page', (page) => {
    if (TRY) page.on('filechooser', (fc) => fc.setFiles({ name: deckName, mimeType: 'text/html', buffer: deckBytes }).catch(() => {}))
    page.on('dialog', (d) => d.accept().catch(() => {}))
    if (process.env.E2E_DEBUG) page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`  [${name} console] ${m.type()}: ${m.text().slice(0, 300)}`) })
    const ready = (async () => {
      const c = await ctx.newCDPSession(page)
      await c.send('WebAuthn.enable')
      const { authenticatorId } = await c.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
      p.auths.set(page, { c, id: authenticatorId })
      await pushCreds(p)
    })().catch((e) => note(`authenticator: ${e.message}`))
    page.__auth = ready
  })
  people.push(p)
  return p
}
async function newPage(p, url) {
  const page = await p.ctx.newPage()
  await page.__auth
  if (url) await page.goto(url)
  return page
}

// ---- the steps (each the same clicks a person makes) ----------------------------------------------
const state = (page) => page.evaluate(() => document.body.dataset.state).catch(() => 'closed')
const settledState = (page, not) => until(async () => { const s = await state(page); return !not.includes(s) && s })
async function click(page, sel, not) { await page.click(sel, { timeout: 8000 }); return settledState(page, not) }

/** Ask for a setup link on the sign-in host, open the mailed link and make the passkey: nothing more is asked. */
async function setUp(p) {
  const email = PEOPLE[p.who]
  const page = await newPage(p, `${S}/account`)
  await settledState(page, ['loading', undefined])
  await page.fill('#setup-email', email)
  const before = mails.length
  const s1 = await click(page, '#setup-start', ['signed-out', 'working'])
  const link = await until(async () => mails.length > before && linkIn('setup', email), 15000)
  ok(s1 === 'mailed' && !!link, `[${p.name}] a setup link was mailed (logged by the directory) to ${email} (${s1})`)
  if (!link) return null
  await page.goto(link)
  await settledState(page, ['loading'])
  const s2 = await click(page, '#make', ['loading', 'ready', 'working'])
  await syncCreds(p)
  const stored = await page.evaluate(() => localStorage.getItem('bento-id-account'))
  ok(s2 === 'done' && stored === email, `[${p.name}] the passkey was made: the sign-in host remembers ${stored} (${s2})`)
  ok(creds[p.who].size === 1, `[${p.name}] the virtual authenticator holds one passkey for rp id.bento.page (${creds[p.who].size})`)
  await page.close()
  return true
}

/** Sign in on the sign-in host with a passkey this person already has (their second browser). */
async function signInOnHost(p) {
  const page = await newPage(p, `${S}/account`)
  await settledState(page, ['loading'])
  const s = await click(page, '#signin', ['loading', 'signed-out', 'working'])
  await syncCreds(p)
  const shown = await page.locator('#account').textContent().catch(() => '')
  ok(s === 'signed-in' && shown === PEOPLE[p.who], `[${p.name}] signed in to the sign-in host with the synced passkey (${s}, ${shown})`)
  await page.close()
}

const box = (page) => page.evaluate(() => {
  const b = document.getElementById('id-box')
  return b ? { ready: b.dataset.ready === '1', state: b.dataset.state || '', why: b.dataset.why || '', reason: b.dataset.reason || '', text: document.getElementById('id-text').textContent } : null
})
/** bento/home: Sign in -> the sign-in host's window -> Approve. */
async function homeSignIn(p) {
  p.page = await newPage(p, `${HOME}/`)
  const b0 = await until(async () => { const b = await box(p.page); return b?.ready && b })
  ok(b0?.state === 'none', `[${p.name}] bento/home loads, not signed in (${b0?.state}: ${b0?.text})`)
  const [pop] = await Promise.all([p.ctx.waitForEvent('page'), p.page.click('#id-act')])
  await pop.__auth
  const ps = await until(async () => { const s = await state(pop); return ['consent', 'refused', 'no-account'].includes(s) && s })
  const label = ps === 'consent' ? await pop.locator('#account').textContent().catch(() => '') : ''
  ok(ps === 'consent' && label === PEOPLE[p.who], `[${p.name}] the sign-in window asks to approve, naming ${label} (${ps})`)
  if (ps === 'consent') await pop.click('#approve')
  const b = await until(async () => { const x = await box(p.page); return x && x.state === 'signed-in' && x }, 20000)
  await syncCreds(p)
  ok(b?.state === 'signed-in' && b.text.includes(PEOPLE[p.who]), `[${p.name}] bento/home is signed in: "${b?.text ?? (await box(p.page))?.text}"`)
}

/** Open the deck through the library's file input; returns its frame. */
async function openDeck(p) {
  await p.page.setInputFiles('#file', { name: deckName, mimeType: 'text/html', buffer: deckBytes })
  return until(async () => {
    const f = p.page.frames().find((x) => x.url().startsWith(FRAME) && !x.isDetached())
    return f && (await f.evaluate((sel) => !!window.bento?.doc && !!document.querySelector(sel), UI.ready)) && f
  }, 30000)
}
/** Answer the library's "use your bento/id here?" dialog with Use here. */
async function useHere(p) {
  const live = await until(async () => (await p.page.evaluate(() => document.documentElement.getAttribute('data-bento-consent'))) === 'live', 20000)
  if (!live) return false
  return p.page.click('#idc-yes', { timeout: 5000 }).then(() => true, () => false)
}
/**
 * The People panel's rows, read in the document's frame (opened if closed). `actor` is which open
 * copy a row is for: alice's two browsers have the same address, and the same key (one deck file), so
 * nothing in the row's text tells them apart. The panel draws session.peers() in its order, and
 * window.bento.sync.peers() is that list. Null when the two do not line up.
 */
async function peopleRows(frame) {
  return frame.evaluate((UI) => {
    if (!document.querySelector(UI.panel)) document.querySelector(UI.share)?.click()
    const rows = [...document.querySelectorAll(UI.peer)], peers = window.bento.sync.peers()
    return rows.map((r, i) => ({ text: r.textContent.replace(/\s+/g, ' ').trim(), title: r.querySelector(UI.who)?.title || '', kind: r.querySelector('.vouch')?.dataset.vouch || 'none', actor: rows.length === peers.length ? peers[i].actor : null }))
  }, UI)
}
/** What a row says of a person: the name, and the mark with its tags. */
const vouchOf = (f, sel, email) => f.evaluate(({ sel, email, who }) => { const r = [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(email)), w = r?.querySelector(who); return w && { name: w.querySelector('.vouch-name')?.textContent, said: [...w.querySelectorAll('.vouch, .vouch-tag')].map((x) => x.textContent).join(' ') } }, { sel, email, who: UI.who })
const rowsFor = (rows, email) => rows.filter((r) => r.text.includes(email))
const verified = (r) => /✓/.test(r.text) && r.text.includes('id.bento.page')
/** The open copies whose row for `email` carries the ✓. */
const verifiedActors = (rows, email) => rowsFor(rows, email).filter(verified).map((r) => r.actor)
/** Past every way an old ✓ can still stand: an accepted possession proof (ID_RESEND_WINDOW_MS, 45 s) and then the panel's cached answer (30 s). */
const OLD_PROOF_MS = 80_000
/** How long a row may read "checking…" while an answer is asked for again: two readings, a second apart. */
const CHECKING_MS = 2_000

/** "Confirm it's you" from the bar, after routine signing lapsed: a new ceremony in the sign-in window. */
async function confirmAgain(p) {
  const btn = await until(async () => (await p.page.locator('#id-reauth').isVisible()) || (await p.page.locator('#id-act').isVisible()), 30000)
  const sel = (await p.page.locator('#id-reauth').isVisible()) ? '#id-reauth' : '#id-act'
  if (!btn) { ok(false, `[${p.name}] no "Confirm it's you" was offered`); return }
  const [pop] = await Promise.all([p.ctx.waitForEvent('page'), p.page.click(sel)])
  await pop.__auth
  const ps = await until(async () => { const s = await state(pop); return ['consent', 'refused', 'no-account'].includes(s) && s })
  if (ps === 'consent') await pop.click('#approve')
  const b = await until(async () => { const x = await box(p.page); return x?.state === 'signed-in' && !(await p.page.locator('#id-reauth').isVisible()) && x }, 20000)
  await syncCreds(p)
  ok(!!b, `[${p.name}] "Confirm it's you" (${sel}): a new ceremony in the sign-in window (${ps}); signed in again`)
}

/** Delete the account from the sign-in host's account page (the person's own button). */
async function deleteAccount(p) {
  const page = await newPage(p, `${S}/account`)
  await settledState(page, ['loading'])
  const a = await click(page, '#delete-ask', ['loading', 'signed-in'])
  const named = await page.locator('[data-for=confirm-delete] [data-account]').textContent().catch(() => '')
  ok(a === 'confirm-delete' && named === PEOPLE[p.who], `[${p.name}] Delete asks first, naming ${named} (${a})`)
  const before = mails.length
  const s = await click(page, '#delete', ['loading', 'confirm-delete', 'working'])
  await syncCreds(p)
  const at = await page.locator('#delete-at').textContent().catch(() => '')
  const mail = await until(async () => mails.slice(before).find((m) => m.to === PEOPLE[p.who]), 10000)
  ok(s === 'deletion-waiting' && !!at, `[${p.name}] the deletion waits: "${at}" (${s}${s === 'failed' ? ': ' + (await page.locator('#failed-text').textContent().catch(() => '')) : ''})`)
  ok(!!mail, `[${p.name}] the waiting notice was mailed (${mail?.subject ?? 'none'})`)
  await page.close()
  return s === 'deletion-waiting'
}

/** Move every clock JUMP on: the directory restarts with the skew, each browser's clock follows. */
let jumped = 0
// `quiet`: people whose clock moves WITHOUT firing their timers (no check-in runs), as a
// browser that was asleep through the wait and has not looked since
async function jumpClock(by = JUMP, quiet = []) {
  jumped += by
  await stopDirectory()
  await startDirectory(jumped)
  for (const p of people) {
    if (quiet.includes(p)) await p.ctx.clock.setSystemTime(Date.now() + jumped)
    else await p.ctx.clock.fastForward(by) // fires each due timer once: the hourly check-in runs
  }
  if (process.env.E2E_DEBUG) setTimeout(() => note(`directory after the jump: ${dir.log.filter((l) => /\/v1\//.test(l)).map((l) => l.replace(/.*(POST|GET) /, '$1 ')).join(' | ')}`), 8000)
  console.log(`  clocks moved ${by / H} h on (total +${jumped / H} h${quiet.length ? `; quietly for ${quiet.map((p) => p.name).join(', ')}` : ''})`)
  return jumped
}

function mailboxHtml() {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const linkify = (t) => esc(t).replace(/https:\/\/signin\.id\.bento\.page\/[^\s<]+/g, (u) => `<a href="${u}">${u.length > 70 ? u.slice(0, 70) + '…' : u}</a>`)
  const items = [...mails].reverse().map((m) => `<article><h2>${esc(m.subject)}</h2><p class=to>to ${esc(m.to)}</p><pre>${linkify(m.body)}</pre></article>`).join('') || '<p>No mail yet. Reload this page after asking for a link.</p>'
  return `<!doctype html><meta charset=utf-8><title>Test mailbox</title><style>
body{font:15px system-ui;margin:2em auto;max-width:46em;padding:0 1em;color:#1e2a3a}article{border:1px solid #ccd;border-radius:8px;padding:.5em 1em;margin:1em 0}
pre{white-space:pre-wrap;font:13px ui-monospace,monospace}.to{color:#667;margin:0}button{font:inherit;padding:.4em 1em}</style>
<h1>Test mailbox</h1><p>What the local bento/id directory would have emailed (nothing is really sent). Newest first.
<button onclick="location.reload()">Reload</button></p>
<p><button onclick="this.disabled = true; window.__skipAhead(1425).then(() => { this.disabled = false; this.textContent = 'Moved on a day. Again?' })">Skip ahead one day</button>
<button onclick="this.disabled = true; window.__skipAhead(50).then(() => { this.disabled = false; this.textContent = 'Moved on 50 minutes. Again?' })">Skip ahead 50 minutes</button><br>
A day is 23 hours 45 minutes. The local directory restarts with its clock moved on, and every window's clock moves with it.
Skipping more than a day at once lets your sign-ins run out: an open deck asks you to confirm it's you, and the ✓ comes back.</p>${items}`
}

// ---- run ----------------------------------------------------------------------------------------
const browser = await pw.chromium.launch({ headless: !TRY || process.argv.includes('--headless'), executablePath: process.env.CHROME_PATH || undefined })
console.log(`${browser.version()}; scratch folder ${work}`)
try {
  section('the directory\'s development clock (src/devclock.js) moves only a DEV, log-only directory')
  {
    const skewOf = (env) => {
      const code = `const { devClock } = await import(${JSON.stringify(join(ROOT, 'server/directory/src/devclock.js'))}); const a = Date.now(); devClock(${JSON.stringify(env)}); console.log(Math.round((Date.now() - a) / 1000))`
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' })
      return Number(r.stdout.trim())
    }
    const DAYMS = String(24 * H)
    ok(skewOf({ DEV: '1', MAILER: 'log', DEV_CLOCK_SKEW_MS: DAYMS }) === 86400, 'DEV=1, MAILER=log: the clock reads a day on')
    ok(skewOf({ MAILER: 'ses', DEV_CLOCK_SKEW_MS: DAYMS }) === 0, 'a deployed directory (MAILER=ses, no DEV): unmoved')
    ok(skewOf({ DEV: '1', MAILER: 'ses', DEV_CLOCK_SKEW_MS: DAYMS }) === 0, 'DEV=1 but a real mailer: unmoved')
    ok(skewOf({ MAILER: 'log', DEV_CLOCK_SKEW_MS: DAYMS }) === 0, 'MAILER=log without DEV: unmoved')
    ok(skewOf({ DEV: '1', MAILER: 'log', DEV_CLOCK_SKEW_MS: '-5' }) === 0 && skewOf({ DEV: '1', MAILER: 'log', DEV_CLOCK_SKEW_MS: String(31 * 24 * H) }) === 0 && skewOf({ DEV: '1', MAILER: 'log', DEV_CLOCK_SKEW_MS: '1e3x' }) === 0,
      'a negative, an over-30-day or an unreadable skew: unmoved')
  }

  section('the pieces (test keys only)')
  await startDirectory()
  const keys = await (await fetch(`http://127.0.0.1:${dir.port}/v1/keys`)).json().catch(() => null)
  ok(!!keys, `the directory answers on 127.0.0.1:${dir.port} (/v1/keys ${JSON.stringify(keys)})`)

  const shellPath = argOf('--shell') ?? await appShell()
  const shell = readFileSync(shellPath, 'utf8')
  const saved = await savedLiveDeck(browser, resolve(shellPath))
  const pins = derivePins(shell, saved)
  deckBytes = Buffer.from(saved)
  writeFileSync(join(work, deckName), deckBytes)
  const docInfo = JSON.parse(saved.match(/<script[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? 'null')
  ok(!!docInfo?.collab?.room && docInfo.collab.on === true, `the deck is a saved live deck (room ${docInfo?.collab?.room ? 'set' : 'missing'}, v${docInfo?.collab?.v})`)
  const real = JSON.parse(JSON.parse(readFileSync(join(ROOT, 'home/fixtures/gate1/real/slides-1.2.10/history.json'), 'utf8')).payload)
  const entry = { version: '1.99.0', sha256: hex(shell), at: new Date().toISOString(), pins }
  const historyFile = join(work, 'history.json')
  signedHistory = await signEnvelope(JSON.stringify(APP === 'slides' ? { ...real, releases: [entry, ...real.releases] } : { app: `bento-${APP}`, v: real.v, releases: [entry] }))
  writeFileSync(historyFile, signedHistory)

  const out = join(work, 'home-web')
  const b = spawnSync(process.execPath, [join(ROOT, 'home/web/build.mjs'), '--dev', '--identity', '--directory-keys', dirKeysFile, '--directory-pq-keys', dirPqKeysFile, '--key', relKeyFile,
    '--history', historyFile, '--live', '--frame-origin', FRAME, '--out', out], { encoding: 'utf8' })
  ok(b.status === 0, `bento/home builds (--dev --identity --live, test directory and release keys)${b.status ? ': ' + b.stderr.slice(-400) : ''}`)
  if (b.status !== 0) throw new Error('no build')
  lib = Object.fromEntries(['library', 'frame'].map((s) => [s, { dir: join(out, s), rules: parseHeaders(readFileSync(join(out, s, '_headers'), 'utf8')) }]))
  signin = await siteHandler(join(ROOT, 'server/signin'))

  if (TRY) {
    for (const [who, name] of [['alice', 'Alice'], ['bob', 'Bob'], ['alice', 'Alice, second browser']]) {
      const p = await person(who, name, browser)
      const m = await newPage(p, MAIL + '/')
      await m.evaluate((n) => { document.title = `${n}: test mailbox` }, name)
      const a = await newPage(p, `${S}/account`)
      await a.evaluate((n) => { document.title = `${n}: bento/id account` }, name)
      await newPage(p, `${HOME}/`)
    }
    // keep every browser's copy of a person's passkey in step (the virtual authenticators are per tab)
    const sync = setInterval(() => { for (const p of people) void syncCreds(p).then(() => pushCreds(p)).catch(() => {}) }, 1000)
    console.log(`
Three windows are open: Alice, Bob, and Alice's second browser. Each has three tabs:
the test mailbox, the bento/id account page, and bento/home. In bento/home,
the Open button picks the test deck for you (${deckName}).
Close every window (or press Ctrl+C here) to stop; the directory stops with it.`)
    await new Promise((r) => { browser.on('disconnected', r); createInterface({ input: process.stdin }).on('close', r) })
    clearInterval(sync)
  } else {
    const alice = await person('alice', 'alice', browser)
    const bob = await person('bob', 'bob', browser)
    section('accounts: a mailed setup link and a passkey (G13)')
    await setUp(alice)
    await setUp(bob)

    section('bento/home: sign in through the sign-in host')
    await homeSignIn(alice)
    await homeSignIn(bob)

    section('one live deck in two browsers')
    const fa = await openDeck(alice)
    ok(!!fa, '[alice] the deck verifies and opens in bento/home')
    const notice = await alice.page.evaluate(() => document.getElementById('notice')?.hidden === false ? document.getElementById('notice').textContent : '')
    if (notice) note(`[alice] the library says: "${notice.trim()}"`)
    const fb = await openDeck(bob)
    ok(!!fb, '[bob] the same deck opens in bento/home')
    const joined = await until(async () => relay.open().filter((s) => s.tag === 'alice').length > 0 && relay.open().filter((s) => s.tag === 'bob').length > 0, 20000)
    ok(!!joined, `both frames joined the room through the relay (${relay.log.sockets.map((s) => s.tag).join(', ') || 'no sockets'})`)
    ok(await useHere(alice), '[alice] the library asked to use her bento/id in this document; Use here')
    ok(await useHere(bob), '[bob] the library asked to use his bento/id in this document; Use here')
    let rowsB = [], rowsA = []
    const seenA = await until(async () => { rowsB = await peopleRows(fb); return rowsFor(rowsB, PEOPLE.alice).some(verified) }, 30000)
    ok(!!seenA, `[bob] sees alice verified: ${JSON.stringify(rowsB.map((r) => r.text))}`)
    const seenB = await until(async () => { rowsA = await peopleRows(fa); return rowsFor(rowsA, PEOPLE.bob).some(verified) }, 30000)
    ok(!!seenB, `[alice] sees bob verified: ${JSON.stringify(rowsA.map((r) => r.text))}`)
    // her own row says what bob reads of her: the real host's answer about its own certificate
    let ownA = null
    await until(async () => { await peopleRows(fa); ownA = await vouchOf(fa, UI.me, PEOPLE.alice); return /✓/.test(ownA?.said ?? '') }, 15000)
    const fromB = await vouchOf(fb, UI.peer, PEOPLE.alice)
    ok(ownA?.name === `${PEOPLE.alice} (you)` && ownA.said === fromB?.said && /✓/.test(ownA.said), `[alice] her own row says of her what bob reads: "${ownA?.name} ${ownA?.said}"`)
    // the name: in this frame nothing can be stored, so a typed name lives as long as the open
    const nameOf = (f, actorOf) => f.evaluate((m) => window.bento.sync.peers().filter((p) => p.name === m).map((p) => !!p.unnamed), actorOf)
    ok((await until(async () => (await nameOf(fa, PEOPLE.bob)).join() === 'true', 15000)) === true, '[alice] bob, who typed no name, is there by his address, marked as no typed name')
    await peopleRows(fb)
    const typeName = (v) => fb.evaluate(([v, sel]) => { const i = document.querySelector(sel); const was = [i.value, i.placeholder]; i.value = v; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); return was }, [v, UI.name])
    const was = await typeName('Bob B.')
    const typed = await until(async () => (await nameOf(fa, 'Bob B.')).join() === 'false', 15000)
    await fb.evaluate((sel) => document.querySelector(sel).click(), UI.share); await peopleRows(fb) // closed, and opened afresh
    const again = await typeName('')
    ok(was.join() === `,${PEOPLE.bob}` && typed === true && again[0] === 'Bob B.', `[bob] the field was empty and named the address; the typed name reached alice and is still there when the panel is opened again (${JSON.stringify([was, again])})`)
    note(`[bob] alice's row tooltip: ${rowsFor(rowsB, PEOPLE.alice)[0]?.title ?? '(none)'}`)

    section('alice, second browser (her passkey, synced)')
    const alice2 = await person('alice', 'alice-2', browser)
    await signInOnHost(alice2)
    await homeSignIn(alice2)
    const f2 = await openDeck(alice2)
    ok(!!f2, '[alice-2] the deck opens')
    ok(await useHere(alice2), '[alice-2] Use here')
    const two = await until(async () => { rowsA = await peopleRows(fa); return rowsFor(rowsA, PEOPLE.alice).some(verified) && rowsA }, 30000)
    ok(!!two, `[alice] sees her other browser verified: ${JSON.stringify(rowsA.map((r) => r.text))}`)

    // Every jump restarts the directory, so its log holds only the new clock's requests.
    const checkins = () => dir.log.filter((l) => /POST \/v1\/home\/checkin 200/.test(l)).length
    const proved = (frame, email, n) => until(async () => { const r = await peopleRows(frame); return rowsFor(r, email).filter(verified).length >= n && r }, 75000)

    section('the clock: a control jump of 30 minutes')
    // a positive control for the jumps below: moving every clock (and restarting the directory) is not
    // itself what takes a ✓ away, as long as no signing limit is passed
    await jumpClock(H / 2)
    const skews = await Promise.all([alice.page.evaluate(() => Date.now()), fa.evaluate(() => Date.now())])
    ok(Math.abs(skews[0] - skews[1]) < 5000 && Math.abs(skews[0] - Date.now() - jumped) < 60_000, `the library and the document's frame both moved (${Math.round((skews[0] - Date.now()) / 60000)} min ahead of this machine)`)
    rowsB = await proved(fb, PEOPLE.alice, 2) || await peopleRows(fb)
    ok(rowsFor(rowsB, PEOPLE.alice).filter(verified).length === 2, `[bob] 30 minutes on, both of alice's browsers are still verified: ${JSON.stringify(rowsB.map((r) => r.text))}`)

    section('a countersign that lapsed while the deck was open: everyone asleep 25 hours')
    {
      // Every browser sleeps past its countersign (24 h). On waking, the documents' sessions can ask
      // whoami again before the hourly check-in comes round; the library checks in first and answers the
      // renewed identity (never a final null), and "Confirm it's you" brings the ✓ back in the same open.
      const at = await bob.page.evaluate(() => Date.now()) + 25 * H
      await jumpClock(25 * H)
      await until(async () => checkins() >= 3, 20000)
      for (const p of people) await confirmAgain(p)
      rowsB = await proved(fb, PEOPLE.alice, 2) || await peopleRows(fb)
      ok(rowsFor(rowsB, PEOPLE.alice).filter(verified).length === 2, `[bob] after "Confirm it's you", both of alice's browsers are verified again in the same open: ${JSON.stringify(rowsB.map((r) => r.text))}`)
      rowsA = await proved(fa, PEOPLE.bob, 1) || await peopleRows(fa)
      ok(rowsFor(rowsA, PEOPLE.bob).some(verified), `[alice] and bob is verified again in hers: ${JSON.stringify(rowsA.map((r) => r.text))}`)
      const ownAgain = await until(async () => { await peopleRows(fa); const o = await vouchOf(fa, UI.me, PEOPLE.alice); return /✓/.test(o?.said ?? '') && o }, 40000)
      ok(!!ownAgain, `[alice] and her own row has its ✓ again, by the new key (${ownAgain?.name} ${ownAgain?.said})`)
      const asked = await fb.evaluate(() => window.__idask)
      const log = (await bob.page.evaluate(() => window.__idlog)).filter((x) => x.at >= at - 60_000 && x.who && asked[x.id] === 'whoami')
      ok(log.length > 0 && log.every((x) => x.who !== 'null'), `[bob] the document asked whoami again after the sleep, and was never told null (${log.map((x) => x.who).join(', ') || 'never asked'})`)
    }

    section('deletion: 72 hours on the directory\'s clock, then "account deleted"')
    if (await deleteAccount(alice)) {
      // Three days, 23 hours at a time: inside the 24-hour countersign, so it never lapses (the section
      // above is what happens when it does). Each day every browser checks in,
      // and because routine signing stops an hour after the last signature (security ruling ID3, A11),
      // each person confirms it's them again, as they would after a night away.
      for (let day = 1; day <= 4; day++) {
        await jumpClock(day < 4 ? DAY_STEP : 2 * H + 20 * 60_000)
        const n = await until(async () => checkins() >= 3, 20000)
        ok(!!n, `day ${day}: all three browsers checked in and were renewed (${checkins()})`)
        if (day === 1) {
          rowsB = await until(async () => { const r = await peopleRows(fb); return !rowsFor(r, PEOPLE.alice).some(verified) && r }, 20000) || await peopleRows(fb)
          ok(!rowsFor(rowsB, PEOPLE.alice).some(verified), `day 1: [bob] alice's ✓ is gone while her routine signing has lapsed (${JSON.stringify(rowsB.map((r) => r.text))})`)
        }
        for (const p of people) await confirmAgain(p)
        rowsB = await proved(fb, PEOPLE.alice, 2) || await peopleRows(fb)
        ok(rowsFor(rowsB, PEOPLE.alice).filter(verified).length === 2, `day ${day}: [bob] after "Confirm it's you", both of alice's browsers are verified again: ${JSON.stringify(rowsB.map((r) => r.text))}`)

      }
      const first = await fa.evaluate(() => window.bento.sync.actor), second = await f2.evaluate(() => window.bento.sync.actor)
      const both = verifiedActors(await peopleRows(fb), PEOPLE.alice)
      ok(first !== second && both.length === 2 && both.includes(first) && both.includes(second), `control: [bob] the two verified rows are alice's first and second browser, each by its own actor (${both.map((a) => (a === first ? 'first' : a === second ? 'second' : a)).join(', ')})`)
      // 50 minutes more: the deletion is due (72 h 40 min in). No hourly check-in comes round (the last
      // ran at the jump), and an idle hour has not passed.
      await jumpClock(50 * 60_000)
      // alice opens bento/home in another tab of her first browser: its load checks in, and the tab she
      // has the deck open in learns from the shared store
      const learns = alice
      const tab = await newPage(learns, `${HOME}/`)
      const ended = await until(async () => { const x = await box(learns.page); return x?.state === 'ended' && x }, 30000)
      ok(ended?.why === 'deleted', `[${learns.name}] bento/home ended the sign-in as deleted: "${ended?.text ?? (await box(learns.page))?.text}" (${ended?.why ?? (await box(learns.page))?.state})`)
      // (on that page's own clock, read once the end is seen: any signature it answers after this is one too many)
      const endedAt = await learns.page.evaluate(() => Date.now())
      await tab.close()
      const inUse = await alice.page.evaluate(() => { const b = document.getElementById('id-in-use'); return b ? !b.hidden : null })
      note(`[alice] the bar's "Your bento/id here" chip after the deletion: ${inUse ? 'shown' : 'hidden (the open was withdrawn)'}`)
      // The ✓ of the browser that learned goes once its last proof and the panel's answer run out. The
      // number of ✓s is no guide to when that is: right after the jump a row can be without its ✓ for a
      // moment, so "exactly one" is read BEFORE the old ✓ has gone, then both, then one again (the
      // timeline printed below). So the wait is the bound itself (OLD_PROOF_MS), and then as long again:
      // the second browser's ✓ in every reading, and after the bound no other.
      // WHAT A READING ALLOWS, and only this: "checking…". The panel keeps an answer 30 s; the redraw after
      // that asks the agent again and paints "checking…" until it answers (measured: 6 to 15 ms, five times
      // in the 160 s), and a reading can fall into it. That is no answer yet, so the row is read again until
      // it has one, at most CHECKING_MS; what it says then counts. Every other state counts as read: a proof
      // that is really away ("unproven") or a failed check stands until the next beat, 5 s, or longer.
      {
        const name = (a) => (a === first ? 'first' : a === second ? 'second' : 'other')
        const t0 = Date.now()
        const readings = [], timeline = [], waits = []
        while (Date.now() - t0 < 2 * OLD_PROOF_MS) {
          let rows = await peopleRows(fb)
          const asked = Date.now()
          const checking = () => rowsFor(rows, PEOPLE.alice).concat(rows.filter((x) => x.actor === second)).some((x) => x.kind === 'checking')
          if (checking()) {
            while (checking() && Date.now() - asked < CHECKING_MS) { await sleep(50); rows = await peopleRows(fb) }
            waits.push(Date.now() - asked)
          }
          const at = Date.now() - t0
          readings.push({ at, on: verifiedActors(rows, PEOPLE.alice) })
          const now = rows.map((x) => `${name(x.actor)} ${x.kind}`).sort().join(', ')
          if (timeline.at(-1)?.now !== now) timeline.push({ at, now })
          await sleep(1000)
        }
        rowsB = await peopleRows(fb)
        note(`[bob] the panel after the sign-out: ${timeline.map((x) => `${(x.at / 1000).toFixed(1)} s: ${x.now}`).join('; ')}`)
        // The row of the browser that learned can come back WITH its ✓ after its sign-in ended (the timeline):
        // on a signature made between the jump and the end, never on one made after it.
        const signed = (await learns.page.evaluate(() => window.__idlog)).filter((x) => x.res?.startsWith('signed:')).map((x) => x.at - endedAt)
        const afterEnd = signed.filter((ms) => ms > 0)
        ok(signed.length > afterEnd.length && afterEnd.length === 0, `[${learns.name}] the browser that learned signed nothing after its sign-in ended (${signed.length - afterEnd.length} before it, the last ${signed.length > afterEnd.length ? (-Math.max(...signed.filter((ms) => ms <= 0)) / 1000).toFixed(1) : '?'} s before; ${afterEnd.length} after)`)
        const late = readings.filter((x) => x.at >= OLD_PROOF_MS)
        const onlyLate = (a) => late.length >= 40 && late.every((x) => x.on.length === 1 && x.on[0] === a)
        const never = readings.filter((x) => !x.on.includes(second)).length
        const b2 = await box(alice2.page)
        const held = onlyLate(second) && never === 0 && b2?.state === 'signed-in'
        const said = `${readings.length} readings in ${2 * OLD_PROOF_MS / 1000} s, ${late.length} past the bound; only the second ${onlyLate(second)}, only the first ${onlyLate(first)}; ${never} without the second; ${waits.length} read again while "checking…"${waits.length ? `, at most ${Math.max(...waits)} ms` : ''}; second browser ${b2?.state}`
        ok(held, `[bob] alice's second browser, which has not checked in, is still verified (offline proof, by design), and only it, past every old proof (${said})`)
      }
      // (a deleted account's row names no address: slides draws it as a guest, "account deleted")
      const del = await until(async () => { rowsA = await peopleRows(fa); return rowsA.some((r) => /account deleted/i.test(r.text)) && rowsA }, 40000) // past the panel's 30 s answer cache
      // the open's identity ends with the account, but its resolve stays for this one answer (idport.ts)
      ok(!!del, `[alice] her other browser's row reads "account deleted": ${JSON.stringify(rowsA.map((r) => r.text))}`)

      // alice's second browser opens bento/home in another tab too, and learns
      const tab2 = await newPage(alice2, `${HOME}/`)
      const e2 = await until(async () => { const x = await box(alice2.page); return x?.state === 'ended' && x }, 30000)
      ok(e2?.why === 'deleted', `[alice-2] bento/home ended the sign-in as deleted (${e2?.why ?? (await box(alice2.page))?.state})`)
      await tab2.close()
      // a possession proof bob accepted stands up to ID_RESEND_WINDOW_MS (45 s), and the panel caches an answer 30 s
      rowsB = await until(async () => { const r = await peopleRows(fb); return !rowsFor(r, PEOPLE.alice).some(verified) && r }, 90000) || await peopleRows(fb)
      ok(!rowsFor(rowsB, PEOPLE.alice).some(verified), `[bob] no browser of alice's is verified any more: ${JSON.stringify(rowsB.map((r) => r.text))}`)
      const bb = await box(bob.page)
      ok(bb?.state === 'signed-in', `[bob] is still signed in (${bb?.state}: ${bb?.text})`)
    }

    section('the backup, written by the real runtime')
    {
      const status = async () => (await fetch(`http://127.0.0.1:${dir.port}/v1/backup/status`)).json()
      const st = await until(async () => { const x = await status(); return x.owedSince === null && x.written && x }, 150_000)
      ok(st?.backup === 'on' && st.failedAt === null, `everything is written and nothing failed (${JSON.stringify(st || await status())})`)
      const saved = await savedAccounts(), of = async (e) => saved.get(await addressKey(e))
      const al = await of(PEOPLE.alice), bo = await of(PEOPLE.bob)
      ok(saved.size === 2 && al?.rdel && !al.head && bo?.head?.members.length === 1, `it holds bob's account, and of alice's only the deletion record (${saved.size} accounts; ${Object.keys(al ?? {})})`)
      ok(bucket.requests.every((q) => q.who === 'write' && q.method === 'PUT'), `the directory only ever wrote to the bucket (${bucket.requests.length} writes)`)
    }

    section('the directory is lost, and restored from the backup into an empty one')
    {
      const before = { bob: await (await fetch(`http://127.0.0.1:${dir.port}/v1/roster?e=${encodeURIComponent(PEOPLE.bob)}`)).json(), cp: await (await fetch(`http://127.0.0.1:${dir.port}/v1/log/checkpoint`)).text() }
      const skew = dir.skew, off = join(work, 'backup-offline.json'), read = join(work, 'read-key.json'), no = 'restore-e2e-1'
      writeFileSync(off, JSON.stringify(backupKeys.offline)); writeFileSync(read, JSON.stringify(bucket.read))
      await stopDirectory()
      await startDirectory(skew, { state: 'restored-state', vars: { CLOSED: no } })
      const shut = await (await fetch(`http://127.0.0.1:${dir.port}/v1/log/info`)).json()
      ok(shut.error === 'closed', `the empty directory is closed (${JSON.stringify(shut)})`)
      const said = [], run = (...more) => backupTool(['restore', '--offline', off, '--read', read, '--number', no, '--unseen', '--to', `http://127.0.0.1:${dir.port}`, ...more], (x) => said.push(x), { vars: { ...BACKUP_VARS, DEV: '1', MAILER: 'log' } })
      const dry = await run(), gone = await run('--go')
      note(said.join(' / '))
      ok(dry === 0 && gone === 0, `the restore was tried, then written (${dry}, ${gone})`)
      await stopDirectory()
      await startDirectory(skew, { state: 'restored-state' })
      const after = { bob: await (await fetch(`http://127.0.0.1:${dir.port}/v1/roster?e=${encodeURIComponent(PEOPLE.bob)}`)).json(), alice: await fetch(`http://127.0.0.1:${dir.port}/v1/roster?e=${encodeURIComponent(PEOPLE.alice)}`), info: await (await fetch(`http://127.0.0.1:${dir.port}/v1/log/info`)).json() }
      ok(after.bob.ros === before.bob.ros && after.info.origin === 'id.bento.page/roster-log/v1', "bob's account is the one it was")
      ok(after.alice.status === 410 || after.alice.status === 404, `alice's account is still deleted (${after.alice.status})`)
      const cp = await until(async () => { const r = await fetch(`http://127.0.0.1:${dir.port}/v1/log/checkpoint`); return r.status === 200 && r.text() }, 5000)
      ok(!!cp && Number(cp.split('\n')[1]) >= Number(before.cp.split('\n')[1] || 0), `the log goes on from ${before.cp.split('\n')[1]} lines (${String(cp).split('\n')[1]})`)
      const page = await newPage(bob, `${S}/account`)
      await settledState(page, ['loading'])
      const steps = [await click(page, '#passkeys-ask', ['loading', 'signed-in']), await click(page, '#pk-dates-go', ['passkeys']), await click(page, '#prove-go', ['prove', 'working'])]
      ok(steps.join() === 'passkeys,prove,passkeys' && /Added/.test(await page.locator('#pk-list').textContent()), `[bob] his passkey works at the restored directory (${steps})`)
      await page.close()
    }

    section('isolation')
    ok(sockets.length === 0, `no socket went anywhere but the relay (${JSON.stringify(sockets.slice(0, 3))})`)
    const stray = refused.filter((u) => !u.startsWith('https://fonts.') && !u.startsWith('data:'))
    ok(stray.length === 0, `nothing was fetched outside the routed origins (${JSON.stringify(stray.slice(0, 5))})`)
  }
} catch (e) {
  ok(false, `crashed: ${e.stack || e.message}`)
} finally {
  await browser.close().catch(() => {})
  await stopDirectory()
  await bucketHttp.close()
}
if (TRY) process.exit(0)
console.log(`\n${checks - failures}/${checks} checks passed${knownBreaks.length ? `; ${knownBreaks.length} known break(s), listed as KNOWN above (not counted as passes)` : ''}`)
process.exit(failures ? 1 : 0)
