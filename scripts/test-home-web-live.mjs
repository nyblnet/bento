#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * bento/home in your browser: the --live build (home/web/build.mjs), which lets
 * the frame reach exactly one relay, in a real browser against the REAL relay.
 *
 *   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-home-web-live.mjs
 *   … --chrome                       the installed Google Chrome
 *   BENTO_BROWSER=webkit|firefox …   another engine (default chromium)
 *
 * Two builds against local origins, the same as test-home-web.mjs: LIVE
 * (--live, the default relay wss://sync.bento.page) and PLAIN (no --live).
 * Every WebSocket in every context goes through Playwright's routeWebSocket:
 * the relay origin is served by the REAL Room (server/sync-worker, through
 * scripts/lib/relay-route.mjs), every other socket is closed and counted.
 *
 * Rows:
 *   [L3]  the frame's connect-src is EXACTLY the release channel plus the relay
 *         (wss: and https:); the library page and its headers are byte-identical
 *         to the plain build's; production --live pins wss://sync.bento.page;
 *         the build refuses --sync-origin in a production build, a
 *         --sync-origin without --live, and anything but a ws(s) origin whose
 *         host is a plain DNS name or an IP literal (no '*', ';', ',' and no
 *         userinfo: the host lands in a CSP source verbatim).
 *   [L1]  the policy, with REAL sockets: a third build (LOCAL) names a local
 *         relay, ws://127.0.0.1:<port>, served by a raw WebSocket server here.
 *         A socket from the frame reaches it; the PLAIN build refuses the same
 *         socket (securitypolicyviolation, 0 handshakes at the server); a blob
 *         fetch to the relay's http(s) origin leaves the frame. These rows use
 *         NO routeWebSocket: Playwright's routing replaces WebSocket inside the
 *         page, so a routed socket never meets the page's CSP (measured: with
 *         routing on, the plain build's frame "reached" the relay).
 *   [L4]  steering: a socket or fetch from the frame to any other host or port
 *         is refused by the browser (a violation, 0 handshakes there).
 *   [L1r] routing positive control: routeWebSocket SEES a socket opened in the
 *         sandboxed (out-of-process) frame and the real Room answers it. If it
 *         did not, every "0 sockets" row below would be vacuous.
 *   [Lk]  a released shell (slides 1.2.10) with a live session opens in the
 *         LIVE build and opens NO socket: the kernel's sandboxed() rule keeps it
 *         off the network in an opaque, storage-less frame. Control: the same
 *         file opened directly (file://) joins the room. The library says the
 *         document is not live here, which is the truth.
 *   [Lj]  a release that joins: the slides shell built from this tree (it opts
 *         in to the frame's relay), signed in as 1.99.0. A saved live deck opens
 *         in the LIVE build and joins its room on the real Room (the owner sees
 *         it), and the library does not say it is not live here; in the PLAIN
 *         build the same file opens no socket and the library says so. Needs
 *         slides/dist-single (npm run build:single --prefix slides) or
 *         BENTO_SLIDES_SHELL.
 *   [L2]  that release's deck with its session off (collab.on false), or with
 *         none: no socket in the LIVE build, and no notice.
 *   [Ln]  the live notice follows the connection, both ways: a relay that has
 *         not answered keeps it, an open connection hides it, a drop, Stop
 *         sharing and Offline mode bring it back. Only the boolean true, for
 *         the newest question of THIS open, hides it: a malformed, stale or
 *         unasked report, one on an earlier open's port, or silence keeps it.
 *         A socket the relay closes (a revoked key) brings it back, and one that
 *         keeps dropping never hides it, while down, for longer than one poll.
 *         An audience copy (by its role or its invite's), a plain build and a read-only open are never asked,
 *         and the asking stops when the open closes.
 *   [L6]  the kill switch and a joining document: withdrawn while it is open,
 *         the page stops and the socket closes with the frame; withdrawn
 *         before, nothing opens; no status to be had, it opens and joins (the
 *         switch fails open). An unreachable relay: the document's retries back
 *         off, each wait longer than the last (kernel online.ts), not a storm.
 *   [L5]  read-only in the newest release: the document is given NO session
 *         (its collab is removed before it is spliced), so no shell can join
 *         with credentials the file never chose that code for. An ENCRYPTED
 *         fork (a bento/enc envelope over a live document) is never offered
 *         read-only at all, which is why the removal need not look inside one.
 *   [L7]  teardown: closing the document closes a socket its frame holds.
 *   [L8]  two documents in two frames share no BroadcastChannel (opaque origins);
 *         control: two file:// pages do.
 *   [L9]  every socket not bound for the relay was closed and counted: 0 from
 *         the library's pages, beyond the planted ones.
 *   [Ld]  the frame's network declaration (window.__bentoHostNet, kernel/src/net.ts
 *         hostRelay): a document whose FIRST script records what it finds (a
 *         probe release, 1.2.98, signed like 1.2.99) sees it already installed,
 *         own, frozen, non-writable, non-configurable, naming the build's relay
 *         (null in the plain build), and cannot replace it; the kernel in that
 *         document, opted in, opens a REAL socket and blob fetch to the relay,
 *         and refuses itself a socket that does not ask, an update check (to the
 *         release channel the CSP allows), and another port (no violation: the
 *         kernel never asked). A plain frame's kernel refuses the relay outright.
 *   [Lt]  a NON-host sandboxed frame (the Teams-pane case): markup that clobbers
 *         the name, and a script's loose declaration, are no declaration; the
 *         kernel stays sandboxed and opens nothing.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, webcrypto } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENGINE = process.env.BENTO_BROWSER || 'chromium'
const CHROME = process.argv.includes('--chrome')
const RELAY = 'wss://sync.bento.page'
const RELAY_HTTP = 'https://sync.bento.page'

const { startServers, freePorts } = await import(path.join(ROOT, 'home/web/serve.mjs'))
const { spliceDoc, extractDoc } = await import(path.join(ROOT, 'home/web/src/verify.ts'))
const { scanBlocks, executableScripts } = await import(path.join(ROOT, 'kernel/src/gate1.ts'))
const { relayWorld } = await import(path.join(ROOT, 'scripts/lib/relay-route.mjs'))
const { derivePins } = await import(path.join(ROOT, 'scripts/lib/release-pins.mjs'))
const { guardBrowser, apiLogger } = await import(path.join(ROOT, 'scripts/lib/browser-guard.mjs'))
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
let guard = null
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`); guard?.progress(m) }
const note = (m) => { console.log(`  note  ${m}`); guard?.progress(m) }
const section = (m) => { console.log(`\n=== ${m}`); guard?.section(m) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 20000) {
  const end = Date.now() + ms
  const limit = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('check timed out')), 10000))])
  while (Date.now() < end) { try { const v = await limit(fn()); if (v) return v } catch {} await sleep(150) }
  return null
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-home-web-live-'))
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }))

// ---- fixtures ---------------------------------------------------------------------------
const REAL = path.join(ROOT, 'home/fixtures/gate1/real/slides-1.2.10')
const shell1210 = fs.readFileSync(path.join(REAL, 'Bento_Slides.bento.html'), 'utf8')
const realHistory = JSON.parse(fs.readFileSync(path.join(REAL, 'history.json'), 'utf8'))
const realPayload = JSON.parse(realHistory.payload)
const CANARY = 'BENTO-LIVE-CANARY-' + webcrypto.getRandomValues(new Uint32Array(2)).join('')
const docJson = JSON.stringify({
  format: 'bento/slides', version: 1, docId: webcrypto.randomUUID(), title: CANARY, size: { w: 1280, h: 720 },
  slides: [{ id: 's1', background: '#ffffff', elements: [{ id: 't1', type: 'text', x: 96, y: 200, w: 1000, h: 120, html: 'Hello ' + CANARY, fontSize: 48, color: '#16273E' }] }],
}).replace(/</g, '\\u003c')
const F = (k) => path.join(work, `${k}.bento.html`)
fs.writeFileSync(F('plain'), spliceDoc(shell1210, docJson))

const hex = (s) => createHash('sha256').update(s).digest('hex')
const b64 = (s) => createHash('sha256').update(s).digest('base64')
const loaderOf = (html) => executableScripts(scanBlocks(html)).find((b) => b.text.includes("inflate('bento-rt')"))
const withLoaderNote = (html, n) => { const b = loaderOf(html); const at = b.start + b.text.length; return html.slice(0, at) + `\n// ${n}\n` + html.slice(at) }
// a newer release (1.2.99) for the read-only row, signed with a throwaway key the LIVE build carries
const futureShell = withLoaderNote(shell1210, 'build 1.2.99')
const futureLoader = loaderOf(shell1210).text + '\n// build 1.2.99\n'
const e0 = realPayload.releases[0]
const futureEntry = {
  version: '1.2.99', sha256: hex(futureShell), at: '2026-11-09T00:00:00.000Z',
  pins: { v: 1, blocks: { ...e0.pins.blocks, loader: hex(futureLoader) }, scriptSrc: [`sha256-${b64(futureLoader)}`, e0.pins.scriptSrc[1]] },
}
const historyPlus = JSON.stringify({ ...realPayload, releases: [futureEntry, ...realPayload.releases] })
const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', kp.publicKey)
const sign = async (payload) => JSON.stringify({ payload, sig: Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(payload))).toString('base64') })
fs.writeFileSync(path.join(work, 'test-key.json'), JSON.stringify({ kty, crv, x, y }))
fs.writeFileSync(path.join(work, 'history-test.json'), await sign(realHistory.payload))
const SHELL_URL = 'https://bento.page/releases/slides/Bento_Slides.bento.html'
const manifestFuture = await sign(JSON.stringify({ app: 'bento-slides', version: '1.2.99', sha256: hex(futureShell), url: SHELL_URL, at: futureEntry.at }))

// a probe release (1.2.98) for [Ld]: 1.2.10 whose loader ALSO carries this branch's
// kernel/src/net.ts and records what the document's first script finds
const ESBUILD = process.env.ESBUILD || path.join(ROOT, 'slides/node_modules/.bin/esbuild')
const netJs = execFileSync(ESBUILD, [path.join(ROOT, 'kernel/src/net.ts'), '--bundle', '--format=iife', '--global-name=__bentoProbeNet', '--target=es2022', '--log-level=error'], { encoding: 'utf8' })
const PROBE = `;(function () {
  var d = Object.getOwnPropertyDescriptor(window, '__bentoHostNet'), v = d && d.value
  var r = { has: !!d, writable: d ? !!d.writable : null, configurable: d ? !!d.configurable : null, enumerable: d ? !!d.enumerable : null,
    frozen: !!v && Object.isFrozen(v), keys: v ? Object.keys(v).sort().join(',') : '', ver: v ? v.v : null, relay: v ? v.relay : 'none',
    kernel: __bentoProbeNet.hostRelay(), appBooted: !!window.bento }
  try { Object.defineProperty(window, '__bentoHostNet', { value: Object.freeze({ v: 1, relay: 'wss://evil.example' }) }); r.redefine = 'replaced' } catch (e) { r.redefine = 'threw ' + e.name }
  try { window.__bentoHostNet = { v: 1, relay: 'wss://evil.example' } } catch (e) {}
  try { delete window.__bentoHostNet } catch (e) {}
  var a = Object.getOwnPropertyDescriptor(window, '__bentoHostNet')
  r.after = a && a.value ? a.value.relay : 'gone'
  window.__probeHost = r
})();`
// inline script text: no close tag, no "<!--" or "<script" (the same rule as build.mjs bundle())
const probeJs = (netJs + PROBE).replace(/<\/(script)/gi, '<\\/$1').replace(/<(!--|script)/gi, '\\x3C$1')
const withProbe = (html) => { const b = loaderOf(html); const at = b.start + b.text.length; return html.slice(0, at) + `\n${probeJs}\n` + html.slice(at) }
const probeShell = withProbe(shell1210)
const probeLoader = loaderOf(shell1210).text + `\n${probeJs}\n`
const probeEntry = {
  version: '1.2.98', sha256: hex(probeShell), at: '2026-11-08T00:00:00.000Z',
  pins: { v: 1, blocks: { ...e0.pins.blocks, loader: hex(probeLoader) }, scriptSrc: [`sha256-${b64(probeLoader)}`, e0.pins.scriptSrc[1]] },
}
const historyProbe = JSON.stringify({ ...realPayload, releases: [probeEntry, ...realPayload.releases] })
fs.writeFileSync(F('probe'), spliceDoc(probeShell, docJson))

// ---- builds -----------------------------------------------------------------------------
const BUILD = path.join(ROOT, 'home/web/build.mjs')
async function build(name, extra) {
  const [pl, pf, pr] = await freePorts(3)
  const out = path.join(work, name)
  const o = { library: `http://127.0.0.1:${pl}`, frame: `http://localhost:${pf}`, releaseBase: `http://127.0.0.1:${pr}/releases/` }
  const env = { ...process.env }
  execFileSync(process.execPath, [BUILD, '--out', out, '--library-origin', o.library, '--frame-origin', o.frame, '--release-base', o.releaseBase,
    '--dev', '--key', path.join(work, 'test-key.json'), '--history', path.join(work, 'history-test.json'), ...extra], { stdio: ['ignore', 'ignore', 'inherit'], env })
  const info = JSON.parse(fs.readFileSync(path.join(out, 'build.json'), 'utf8'))
  const seen = []
  const s = await startServers({ dist: out, ports: { library: pl, frame: pf, release: pr }, onRequest: (r) => seen.push(`http://${r.headers.host}${r.url}`) })
  return { ...o, info, s, seen, out }
}

section(`[L3] the builds (${ENGINE}${CHROME ? ', Google Chrome' : ''})`)
// the raw WebSocket servers: the LOCAL build's relay, and another port (the steering target)
const http = await import('node:http')
function wsServer() {
  const hits = []
  const srv = http.createServer((q, s) => {
    hits.push({ http: q.url })
    // [Lt]'s top page: a real 200 page (Google Chrome turns an empty 404 into an error page and goto throws)
    if (q.url === '/teams-pane') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<!doctype html><title>pane</title>') }
    s.writeHead(404, { 'access-control-allow-origin': '*' }); s.end()
  })
  srv.on('upgrade', (q, sock) => {
    hits.push({ ws: q.url })
    const acc = createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`)
    sock.write(Buffer.from([0x81, 2, 0x68, 0x69])) // "hi"
    sock.on('error', () => {})
  })
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, hits, port: srv.address().port })))
}
const relaySrv = await wsServer(), otherSrv = await wsServer()
const LOCAL_WS = `ws://127.0.0.1:${relaySrv.port}`, LOCAL_HTTP = `http://127.0.0.1:${relaySrv.port}`
const LIVE = await build('live', ['--live'])
const LOCAL = await build('local', ['--live', '--sync-origin', LOCAL_WS])
const PLAIN = await build('plain', [])
// the two builds must differ ONLY in the frame's connect-src: rebuild PLAIN on LIVE's ports for a byte comparison
const twin = path.join(work, 'twin')
execFileSync(process.execPath, [BUILD, '--out', twin, '--library-origin', LIVE.library, '--frame-origin', LIVE.frame, '--release-base', LIVE.releaseBase,
  '--dev', '--key', path.join(work, 'test-key.json'), '--history', path.join(work, 'history-test.json')], { stdio: ['ignore', 'ignore', 'inherit'], env: process.env })
{
  const directive = (policy, name) => policy.split(';').map((d) => d.trim()).find((d) => d.startsWith(name + ' '))
  const fp = fs.readFileSync(path.join(LIVE.out, 'frame/_headers'), 'utf8')
  const served = [...fp.matchAll(/Content-Security-Policy: (.*)/g)].map((m) => m[1])
  ok(served.length === 2 && served.every((p) => directive(p, 'connect-src') === `connect-src ${LIVE.releaseBase} ${RELAY} ${RELAY_HTTP}`),
    `[L3] the frame's served connect-src is exactly the release channel + ${RELAY} + ${RELAY_HTTP} (${served.map((p) => directive(p, 'connect-src')).join(' | ')})`)
  ok(directive(PLAIN.info.framePolicy, 'connect-src') === `connect-src ${PLAIN.releaseBase}`, '[L3] the plain build\'s frame connect-src is the release channel alone')
  const same = (f) => fs.readFileSync(path.join(LIVE.out, f), 'utf8') === fs.readFileSync(path.join(twin, f), 'utf8')
  ok(same('library/_headers') && same('library/index.html'), '[L3] the library\'s headers are byte-identical and its page too, live or not')
  // The frame page differs in ONE literal: the relay its script declares to the
  // kernel ([Ld]), null in the plain build. So its script hash differs too.
  const lf = fs.readFileSync(path.join(LIVE.out, 'frame/frame.html'), 'utf8'), pf = fs.readFileSync(path.join(twin, 'frame/frame.html'), 'utf8')
  const declLive = `relay:${JSON.stringify(RELAY)}`
  ok(lf.split(declLive).length === 2 && pf.split('relay:null').length === 2 && lf.replace(declLive, 'relay:null') === pf,
    '[L3] the frame page\'s bytes differ live or not in the declared relay alone (null in the plain build)')
  const hashOf = (t) => [...t.matchAll(/'sha256-[A-Za-z0-9+/=]+'/g)].map((m) => m[0])
  const tf = fs.readFileSync(path.join(twin, 'frame/_headers'), 'utf8')
  const lh = hashOf(fp), th = hashOf(tf)
  // the hash each header carries IS the sha256 of its own page's one script (not merely equal across entries)
  const scriptHash = (page) => { const m = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)]; return m.length === 1 ? `'sha256-${b64(m[0][1])}'` : `(${m.length} scripts)` }
  const policies = (t) => [...t.matchAll(/Content-Security-Policy: (.*)/g)].map((m) => directive(m[1], 'script-src'))
  ok(policies(fp).length === 2 && policies(fp).every((d) => d === `script-src ${scriptHash(lf)} blob:`) && policies(tf).every((d) => d === `script-src ${scriptHash(pf)} blob:`),
    `[L3] each frame header's script-src is the sha256 of its own page's script, live and plain (${policies(fp)[0]?.slice(0, 40)}…)`)
  ok(lh.length === th.length && lh.length > 0 && fp.replaceAll(` ${RELAY} ${RELAY_HTTP}`, '').replaceAll(lh[0], th[0]) === tf,
    '[L3] the frame header differs from the plain build\'s in connect-src and that script\'s hash alone')
  ok(LIVE.info.live === true && LIVE.info.syncOrigin === RELAY && PLAIN.info.live === false && PLAIN.info.syncOrigin === null, '[L3] build.json records live and the relay')
  for (const d of ['sandbox allow-scripts allow-popups allow-modals', "worker-src 'none'", `frame-ancestors ${LIVE.library}`, "default-src 'none'"])
    ok(served.every((p) => p.includes(d)), `[L3] the frame policy still carries ${d}`)
  const refused = (args, env = {}) => {
    const r = spawnSync(process.execPath, [BUILD, '--out', path.join(work, 'x'), '--frame-origin', 'http://localhost:1', '--library-origin', 'http://127.0.0.1:2', ...args],
      { encoding: 'utf8', env: { ...process.env, ...env } })
    return r.status !== 0 ? (r.stderr.trim().split('\n').pop() ?? '') : ''
  }
  const dev = ['--dev']
  ok(spawnSync(process.execPath, [BUILD, '--out', path.join(work, 'p'), '--frame-origin', 'http://localhost:1', '--library-origin', 'http://127.0.0.1:2', '--live', '--history', path.join(REAL, 'history.json'), '--check'], { encoding: 'utf8', env: process.env }).status === 0,
    '[L3] production --live passes the checks (pins wss://sync.bento.page)')
  for (const [args, what, why] of [
    [['--live', '--sync-origin', 'wss://relay.example', '--history', path.join(REAL, 'history.json'), '--check'], '--sync-origin in a production build', /--sync-origin[^\n]*refused in a production build/],
    [[...dev, '--sync-origin', 'wss://relay.example', '--check'], '--sync-origin without --live', /needs --live/],
    [[...dev, '--live', '--sync-origin', 'https://relay.example', '--check'], 'an https:// sync origin', /must be wss/],
    [[...dev, '--live', '--sync-origin', 'wss://relay.example/d', '--check'], 'a sync origin with a path', /must be an origin/],
    [[...dev, '--live', '--sync-origin', 'wss:', '--check'], 'a scheme-only sync origin', /not a URL|must be an origin/],
    // the host lands in a CSP source verbatim: a wildcard, or a ';' / ',' that starts a new directive or policy
    [[...dev, '--live', '--sync-origin', 'wss://*.example.com', '--check'], 'a wildcard sync host', /host must be a plain DNS name/],
    [[...dev, '--live', '--sync-origin', 'wss://x.example;script-src', '--check'], 'a sync host carrying ";" (a new CSP directive)', /host must be a plain DNS name/],
    [[...dev, '--live', '--sync-origin', 'wss://x,y', '--check'], 'a sync host carrying "," (a second CSP policy)', /host must be a plain DNS name/],
    [[...dev, '--live', '--sync-origin', 'wss://user@x.example', '--check'], 'a sync origin with userinfo', /must not carry userinfo/],
  ]) { const e = refused(args); ok(why.test(e), `[L3] the build refuses ${what} (${e.slice(0, 90)})`) }
  const passes = (u) => spawnSync(process.execPath, [BUILD, '--out', path.join(work, 'y'), '--frame-origin', 'http://localhost:1', '--library-origin', 'http://127.0.0.1:2', '--dev', '--live', '--sync-origin', u, '--check'], { encoding: 'utf8', env: process.env }).status
  for (const u of ['ws://127.0.0.1:8787', 'ws://[::1]:8787', 'wss://relay-2.example.com'])
    ok(passes(u) === 0, `[L3] control: --live with ${u} passes the checks`)
}

// ---- browser ----------------------------------------------------------------------------
const launch = CHROME ? { channel: 'chrome' } : {}
const browser = await pw[ENGINE].launch({ ...launch, logger: apiLogger })
guard = guardBrowser(browser, { rig: `home/web live (${ENGINE}${CHROME ? ' chrome' : ''})`, stallMs: 120000 })
console.log(`  ${ENGINE} ${browser.version()}`)
const relay = relayWorld({ origin: RELAY })
const consoleLines = []
async function context(tag, { routeSockets = true } = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true })
  if (routeSockets) await relay.attach(ctx, tag)
  // the relay's https origin (blobs) and anything else off the local servers: refused and counted
  const offsite = []
  await ctx.route((u) => !/^(http:\/\/(127\.0\.0\.1|localhost):\d+\/|file:|data:|blob:|about:)/.test(u.href), (r) => { offsite.push(r.request().url()); return r.fulfill({ status: 404, body: '' }) })
  ctx.on('console', (m) => consoleLines.push(`${tag}: ${m.text()}`))
  // the library's own ports (never a frame's): each open's `live?` questions, counted, so
  // a row can answer one itself; __mute drops the frame's real answers
  await ctx.addInitScript(() => {
    if (window !== window.top) return
    const Real = window.MessageChannel
    window.__livePorts = []
    window.MessageChannel = function () {
      const ch = new Real(), p = ch.port1, post = p.postMessage.bind(p), rec = { port: p, asked: 0, n: 0 }
      p.postMessage = (m, x) => {
        if (m && m.kind === 'live?') { if (!rec.asked++) window.__livePorts.push(rec); rec.n = m.n }
        return x === undefined ? post(m) : post(m, x)
      }
      p.addEventListener('message', (e) => { if (window.__mute && e.data && e.data.kind === 'live') e.stopImmediatePropagation() })
      ;(window.__allPorts = window.__allPorts || []).push(rec)
      return ch
    }
  })
  return Object.assign(ctx, { offsite })
}
const docFrame = (page) => page.frames().find((f) => f.parentFrame() === page.mainFrame())
const booted = (page) => until(async () => { const f = docFrame(page); return f && (await f.evaluate(() => !!(window.bento && window.bento.doc))) ? f : null })
const ui = (page) => page.evaluate(() => {
  const vis = (id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.offsetParent !== null }
  return {
    viewing: document.body.classList.contains('viewing'), frames: document.querySelectorAll('iframe').length,
    label: document.getElementById('doc-label').textContent,
    notice: vis('notice') ? document.getElementById('notice').textContent : '',
    live: vis('live-notice') ? document.getElementById('live-notice').textContent : '', asked: (window.__livePorts || []).reduce((a, p) => a + p.asked, 0),
    problem: vis('problem-box') ? document.getElementById('problem').textContent : '',
  }
})
async function open(page, file) {
  await page.setInputFiles('#file', file)
  return until(async () => { const u = await ui(page); return u.viewing || u.problem ? u : null }, 20000)
}
/** Open a socket from inside a frame; resolve with what happened to it. */
const plantSocket = (fr, url) => fr.evaluate((u) => new Promise((res) => {
  const got = []
  let ws
  try { ws = new WebSocket(u) } catch (e) { return res({ threw: String(e && e.name), got, violated: true }) }
  window.__planted = ws
  ws.onmessage = (e) => { got.push(String(e.data)); res({ open: true, got }) }
  ws.onerror = () => res({ error: true, got })
  setTimeout(() => res({ timeout: true, state: ws.readyState, got }), 5000)
}), url)
const plantFetch = (fr, url) => fr.evaluate((u) => fetch(u).then((r) => `status ${r.status}`, (e) => `refused ${e && e.name}`), url)
/** Violations the frame's policy reported for a URL prefix (listener installed by watchViolations). */
const watchViolations = (fr) => fr.evaluate(() => { window.__violations = []; document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(e.blockedURI + ' ' + e.effectiveDirective)) })
const violations = (fr) => fr.evaluate(() => window.__violations.slice())
const routedTo = (pred, from = 0) => relay.log.sockets.slice(from).filter((s) => pred(s.url))

// ===== [L1] [L4] the frame's policy, measured with REAL sockets ================================
section('[L1] [L4] a socket from the frame: the relay only, and only in a live build (no routing: real sockets)')
{
  const ctx = await context('local-frame', { routeSockets: false })
  const page = await ctx.newPage()
  await page.goto(LOCAL.library + '/')
  await open(page, F('plain'))
  const fr = await booted(page)
  ok(!!fr, 'the 1.2.10 deck boots in the LOCAL live build\'s frame')
  if (fr) await watchViolations(fr)
  const h0 = relaySrv.hits.length, o0 = otherSrv.hits.length
  const r = fr ? await plantSocket(fr, `${LOCAL_WS}/d/wLOCAL?tok=x`) : {}
  ok(r.open && r.got?.[0] === 'hi' && relaySrv.hits.slice(h0).some((h) => h.ws === '/d/wLOCAL?tok=x'),
    `[L1] a socket from the frame reaches the relay: the server saw its handshake and its frame came back (${JSON.stringify(r).slice(0, 60)})`)
  const blob = fr ? await plantFetch(fr, `${LOCAL_HTTP}/b/wLOCAL/AAAAAAAAAAAAAAAAAAAAAA`) : ''
  ok(blob === 'status 404' && relaySrv.hits.some((h) => h.http === '/b/wLOCAL/AAAAAAAAAAAAAAAAAAAAAA'), `[L1] a blob fetch to the relay's http(s) origin leaves the frame (${blob})`)
  const evil = fr ? await plantSocket(fr, `ws://127.0.0.1:${otherSrv.port}/d/wLOCAL`) : {}
  await sleep(300)
  const v = fr ? await violations(fr) : []
  ok(!evil.open && otherSrv.hits.length === o0 && v.some((x) => x.includes(String(otherSrv.port)) && /connect-src/.test(x)),
    `[L4] a socket from the frame to another port is refused: a connect-src violation, 0 handshakes there (${JSON.stringify(evil).slice(0, 50)}; ${v.join(', ').slice(0, 80)})`)
  const evilFetch = fr ? await plantFetch(fr, `http://localhost:${otherSrv.port}/b/x/AAAAAAAAAAAAAAAAAAAAAA`) : ''
  ok(/^refused/.test(evilFetch) && otherSrv.hits.length === o0, `[L4] a fetch from the frame to another origin is refused (${evilFetch}; reached ${otherSrv.hits.length - o0})`)
  const evilWss = fr ? await plantSocket(fr, 'wss://relay.attacker.example/d/wLOCAL') : {}
  ok(!evilWss.open, '[L4] a wss:// socket to another host is refused too')
  await ctx.close()
}
{
  const ctx = await context('plain-frame', { routeSockets: false })
  const page = await ctx.newPage()
  await page.goto(PLAIN.library + '/')
  await open(page, F('plain'))
  const fr = await booted(page)
  if (fr) await watchViolations(fr)
  const h0 = relaySrv.hits.length
  const r = fr ? await plantSocket(fr, `${LOCAL_WS}/d/wPLAIN?tok=x`) : {}
  await sleep(300)
  const v = fr ? await violations(fr) : []
  ok(!!fr && !r.open && relaySrv.hits.length === h0 && v.some((x) => /connect-src/.test(x)),
    `[L1] the plain build refuses the same socket: a violation, 0 handshakes (${JSON.stringify(r).slice(0, 50)}; ${v.join(', ').slice(0, 70)})`)
  await ctx.close()
}
// [L1r] the routing control: a routed socket from the sandboxed frame meets the real Room
{
  const ctx = await context('route-control')
  const page = await ctx.newPage()
  await page.goto(LIVE.library + '/')
  await open(page, F('plain'))
  const fr = await booted(page)
  const room = 'wROUTE' + 'A'.repeat(20)
  const mark = relay.log.sockets.length
  const r = fr ? await plantSocket(fr, `${RELAY}/d/${room}?tok=tok0123456789abcd`) : {}
  const reached = routedTo((u) => u.startsWith(`${RELAY}/d/${room}`), mark)
  const seen = r.open && reached.length === 1 && /"ctl":"ready"/.test(r.got?.[0] ?? '')
  ok(seen, `[L1r] routeWebSocket SEES a socket from the sandboxed frame and the real Room answers (${(r.got?.[0] ?? JSON.stringify(r)).slice(0, 50)})`)
  if (!seen) { console.log('  FAIL  without it every routed 0-socket row below is vacuous'); failures++ }
  await ctx.close()
}

// ===== [Lk] a released shell with a live session ==============================================
section('[Lk] slides 1.2.10 with a live session: the file:// control joins, the frame does not')
let liveFile = null, liveRoom = null
{
  // the owner shares from a file:// copy: the real shell mints the session and joins the real Room
  const ctx = await context('owner')
  const owner = await ctx.newPage()
  await owner.goto('file://' + F('plain'))
  await until(() => owner.evaluate(() => !!(window.bento && window.bento.doc)))
  await owner.evaluate(() => window.bento.sync.share())
  const joined = await until(async () => routedTo((u) => u.startsWith(RELAY + '/d/w')).find((s) => s.tag === 'owner' && s.open))
  ok(!!joined, `control: the file:// copy of 1.2.10 joins its room on the routed relay (${joined?.url.slice(0, 50)}…)`)
  liveRoom = joined?.name
  fs.writeFileSync((liveFile = F('live')), await owner.evaluate(() => window.bento.serialize()))
  const d = extractDoc(fs.readFileSync(liveFile, 'utf8'))
  const collab = 'text' in d ? JSON.parse(d.text).collab : null
  ok(collab?.on === true && collab.room.startsWith(RELAY + '/d/'), 'the saved file carries its live session, on, on the shipped relay')
  const ins = (await until(async () => { const x = relay.log.frames.filter((f) => f.dir === 'in' && f.name === liveRoom); return x.length ? x : null }, 10000)) ?? []
  ok(ins.length > 0 && ins.every((f) => !f.text.includes(CANARY)) && ins.some((f) => /"(d|iv|ct)":/.test(f.text)),
    `positive control: the relay recorded ${ins.length} frames from the owner, ciphertext only (no canary)`)

  LIVE.s.files.set('/releases/slides/history.json', fs.readFileSync(path.join(work, 'history-test.json'), 'utf8'))
  const lctx = await context('library')
  const page = await lctx.newPage()
  await page.goto(LIVE.library + '/')
  const mark = relay.log.sockets.length
  const u = await open(page, liveFile)
  const fr = await booted(page)
  await sleep(4000)
  const state = fr ? await fr.evaluate(() => ({ sandboxed: window.bento.sandboxed, collab: !!window.bento.doc.collab, transports: window.bento.sync.transports() })) : null
  ok(!!fr && state?.collab && routedTo(() => true, mark).length === 0,
    `[Lk] the live document opens in the live build and opens NO socket (sandboxed ${state?.sandboxed}, transports ${state?.transports}): released shells stay off the network in the frame`)
  if (state?.sandboxed !== true) note(`the shell does not report sandboxed (${state?.sandboxed}): if a socket opened above, the kernel rule has changed and this row must be rewritten`)
  // after the library has asked, and 1.2.10 has answered that it is not connected
  await until(async () => (await ui(page)).asked >= 2)
  const uk = await ui(page)
  ok(uk.asked >= 2 && /it is not live here/.test(uk.live), `[Lk] the library says it is not live here (asked ${uk.asked} times: "${uk.live}")`)
  ok(await owner.evaluate(() => window.bento.sync.peers().length) === 0, '[Lk] the owner sees no peer from the library')

  // [L7] teardown: a socket the frame holds closes with the document
  if (fr) {
    const m2 = relay.log.sockets.length
    const r = await plantSocket(fr, `${RELAY}/d/wTEARDOWN${'C'.repeat(20)}?tok=tok0123456789abcd`)
    const s = relay.log.sockets[m2]
    ok(r.open && !!s?.open, `[L7] control: a socket planted in the frame is open on the relay (${!!s?.open})`)
    const t0 = Date.now()
    await page.click('#close')
    const closed = await until(async () => (s && !s.open) || null, 5000)
    ok(!!closed, `[L7] closing the document closes the socket its frame held (${closed ? Date.now() - t0 + ' ms' : 'still open'}, closed by ${s?.closedBy})`)
    ok((await ui(page)).frames === 0, '[L7] and the frame is gone')
  }
  ok(lctx.offsite.length === 0, `[L9] the library context reached nothing off its own servers (${lctx.offsite.join(' ')})`)
  await lctx.close()
  await ctx.close()
}

// ===== [Lj] [L2] [L6] a release that joins: slides built from this tree ========================
section('[Lj] [L2] [L6] a slides release that opts in to the frame\'s relay (this tree\'s shell, signed as 1.99.0)')
{
  // The shell built from this tree (npm run build:single --prefix slides), signed into
  // the release channel under a made-up version: the library never compares it.
  const joinShellPath = process.env.BENTO_SLIDES_SHELL || path.join(ROOT, 'slides/dist-single/Bento_Slides.bento.html')
  const joinShell = fs.existsSync(joinShellPath) ? fs.readFileSync(joinShellPath, 'utf8') : null
  ok(!!joinShell, `the slides shell built from this tree is there (${path.relative(ROOT, joinShellPath)}; build it with npm run build:single --prefix slides)`)
  // the owner shares from a file:// copy of it, exactly as in [Lk]
  const octx = await context('owner-join')
  const owner = await octx.newPage()
  fs.writeFileSync(F('joinShell'), joinShell ?? '')
  await owner.goto('file://' + F('joinShell'))
  await until(() => owner.evaluate(() => !!(window.bento && window.bento.doc)))
  await owner.evaluate(() => window.bento.sync.share())
  const oj = await until(async () => relay.log.sockets.find((s) => s.tag === 'owner-join' && s.open && s.url.startsWith(RELAY + '/d/w')))
  const room = oj?.name ?? null
  const saved = await owner.evaluate(() => window.bento.serialize())
  fs.writeFileSync(F('joinLive'), saved)
  const jd = extractDoc(saved)
  const jdoc = 'text' in jd ? JSON.parse(jd.text) : null
  ok(!!room && jdoc?.collab?.on === true, `control: the owner's copy of this tree's shell joins its room, and its saved file carries the session, on (${room?.slice(0, 20)}…)`)
  // L2's decks: the same file with its session switched off, and with none at all
  const variant = (f) => { const d = JSON.parse(jd.text); f(d); return spliceDoc(joinShell, JSON.stringify(d).replace(/</g, '\\u003c')) }
  fs.writeFileSync(F('joinDormant'), variant((d) => { d.collab.on = false }))
  fs.writeFileSync(F('joinNone'), variant((d) => { delete d.collab }))
  const joinEntry = { version: '1.99.0', sha256: hex(joinShell), at: '2026-11-30T00:00:00.000Z', pins: derivePins(joinShell, saved) }
  const historyJoin = await sign(JSON.stringify({ ...realPayload, releases: [joinEntry, ...realPayload.releases] }))
  for (const b of [LIVE, PLAIN]) b.s.files.set('/releases/slides/history.json', historyJoin)

  const openIn = async (b, tag, file) => {
    const ctx = await context(tag)
    const page = await ctx.newPage()
    await page.goto(b.library + '/')
    const mark = relay.log.sockets.length
    const u = await open(page, file)
    const fr = await booted(page)
    return { ctx, page, u, fr, mark }
  }
  const peers = () => owner.evaluate(() => window.bento.sync.peers().length)
  const inRoom = (mark) => relay.log.sockets.slice(mark).filter((s) => s.name === room)

  {
    // the live build: it joins, and the library does not say otherwise
    const j = await openIn(LIVE, 'join-live', F('joinLive'))
    ok(/^bento\/slides 1\.99\.0/.test(j.u?.label ?? '') && !!j.fr, `control: the file verifies as bento/slides 1.99.0 and boots in the live build's frame (${j.u?.label ?? j.u?.problem})`)
    const s = await until(async () => inRoom(j.mark).find((x) => x.open && x.tag === 'join-live'))
    const st = j.fr ? await j.fr.evaluate(() => ({ sandboxed: window.bento.sandboxed, transports: window.bento.sync.transports() })) : null
    ok(!!s && st?.sandboxed === true && st.transports.includes('online'),
      `[Lj] a release that opts in joins its room from the live build's frame (sandboxed ${st?.sandboxed}, transports ${st?.transports})`)
    ok(!!(await until(async () => (await peers()) > 0)), '[Lj] and the owner sees it as a peer')
    const gone = await until(async () => { const v = await ui(j.page); return v.viewing && v.live === '' && v.notice === '' && v }, 8000)
    ok(!!gone, `[Lj] the notice goes once the document is connected ("${(await ui(j.page)).live}")`)
    // [L6] withdrawn while it is open: another tab of this build learns it, every tab stops,
    // and the document's socket closes with its frame
    {
      const statusAt = '/releases/home/status.json'
      LIVE.s.files.set(statusAt, await sign(JSON.stringify({ app: 'bento-home-status', seq: 7, at: '2026-11-30T00:00:00.000Z', withdrawn: [LIVE.info.offline.build] })))
      const other = await j.ctx.newPage()
      await other.goto(LIVE.library + '/')
      const stopped = await until(() => j.page.evaluate(() => document.body.classList.contains('stopped')), 15000)
      const closed = await until(async () => (s && !s.open) || null, 8000)
      ok(!!stopped && !!closed && (await ui(j.page)).frames === 0,
        `[L6] withdrawn while the live document is open: the page stops, the frame goes and its socket closes (stopped ${!!stopped}, socket ${s?.open ? 'open' : 'closed'})`)
      await j.ctx.close()
      // [L6] withdrawn before the open: nothing opens, no socket
      const w = await context('join-withdrawn')
      const wp = await w.newPage()
      await wp.goto(LIVE.library + '/')
      const m0 = relay.log.sockets.length
      await until(() => wp.evaluate(() => document.body.classList.contains('stopped')), 15000)
      await wp.setInputFiles('#file', F('joinLive')).catch(() => {})
      await sleep(2500)
      const wu = await ui(wp)
      ok(!wu.viewing && wu.frames === 0 && relay.log.sockets.length === m0,
        `[L6] a withdrawn build opens nothing: no frame, no socket (frames ${wu.frames}, sockets ${relay.log.sockets.length - m0})`)
      await w.close()
      LIVE.s.files.delete(statusAt)
      // [L6] the status cannot be had (no answer): the open goes ahead (the kill switch fails
      // open, offline.ts) and the document joins, as above
      const n = await openIn(LIVE, 'join-unreachable', F('joinLive'))
      const ns = await until(async () => inRoom(n.mark).find((x) => x.open && x.tag === 'join-unreachable'))
      const nst = await n.page.evaluate(() => document.documentElement.getAttribute('data-bento-status'))
      ok(nst === 'unreachable' && !!ns, `[L6] with no status to be had (${nst}), the live document opens and joins`)
      await n.ctx.close()
    }
    // [B5 L] live-open security floor: wait for a fresh history, fail closed if unavailable, close when marked mid-session
    {
      const lastExec = executableScripts(scanBlocks(joinShell)).at(-1)
      const newerLoader = lastExec.text + '\n// build 1.99.1\n'
      const newerShell = joinShell.slice(0, lastExec.start + lastExec.text.length) + '\n// build 1.99.1\n' + joinShell.slice(lastExec.start + lastExec.text.length)
      const newerEntry = { version: '1.99.1', sha256: hex(newerShell), at: '2026-12-01T00:00:00.000Z', pins: derivePins(newerShell, saved.replace(lastExec.text, () => newerLoader)) }
      const historyMarked = await sign(JSON.stringify({
        ...realPayload,
        releases: [newerEntry, joinEntry, ...realPayload.releases],
        unsafe: [{ version: '1.99.0', fixed: '1.99.1', at: '2026-12-01T00:00:00.000Z', ref: 'BSA-LIVE-01' }],
      }))
      const manifestNewer = await sign(JSON.stringify({ app: 'bento-slides', version: '1.99.1', sha256: hex(newerShell), url: SHELL_URL, at: newerEntry.at }))

      // [B5 L1] delayed fresh history (> 4 s FLOOR_WAIT_MS) marking a BUNDLED release (1.2.10) unsafe:
      // openFile's 4 s floor race finishes while 1.2.10 still looks unmarked in the bundle, so serve's
      // live-frame guard MUST wait for the fresh history before booting 1.2.10
      const historyMarked1210 = await sign(JSON.stringify({
        ...realPayload,
        releases: [newerEntry, joinEntry, ...realPayload.releases],
        unsafe: [{ version: '1.2.10', fixed: '1.99.1', at: '2026-12-01T00:00:00.000Z', ref: 'BSA-LIVE-01' }],
      }))
      LIVE.s.files.set('/releases/slides/manifest.json', manifestNewer)
      LIVE.s.files.set('/releases/slides/Bento_Slides.bento.html', newerShell)
      const dctx = await context('floor-delay')
      await dctx.route(LIVE.releaseBase + 'slides/history.json', async (route) => {
        await sleep(4800)
        return route.fulfill({ status: 200, contentType: 'application/json', body: historyMarked1210 }).catch(() => {})
      })
      const dpage = await dctx.newPage()
      await dpage.goto(LIVE.library + '/')
      const dmark = relay.log.sockets.length
      const dt0 = Date.now()
      await dpage.setInputFiles('#file', F('live'))
      const du = await until(async () => {
        const v = await ui(dpage)
        if (v.viewing && /^Read-only in bento\/slides 1\.99\.1$/.test(v.label)) return v
        // fail fast on a build that did not wait past 4 s and booted 1.2.10 instead
        if (v.viewing && Date.now() - dt0 > 7500) return v
        return null
      }, 15000)
      await sleep(500)
      ok(!!du && /^Read-only in bento\/slides 1\.99\.1$/.test(du.label) && /BSA-LIVE-01/.test(du.notice) && relay.log.sockets.length === dmark,
        `[B5 L1] delayed history (> 4 s) marking bundled 1.2.10 unsafe: live open waited, never started 1.2.10, 0 sockets, opened read-only in 1.99.1 (${du?.label || (await ui(dpage)).problem}; sockets ${relay.log.sockets.length - dmark})`)
      await dctx.close()

      // [B5 L2] unreachable release history: live & encrypted opens fail closed (0 frames, 0 sockets); non-live plaintext opens offline
      const encOf = async (html) => {
        const d = extractDoc(html), salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12))
        const pk = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 },
          await webcrypto.subtle.importKey('raw', new TextEncoder().encode('rig-pw'), 'PBKDF2', false, ['deriveKey']),
          { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
        const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, pk, new TextEncoder().encode(d.text)))
        const b = (u) => Buffer.from(u).toString('base64')
        const env = JSON.stringify({ format: 'bento/enc', v: 1, it: 1000, salt: b(salt), iv: b(iv), data: b(ct) })
        return html.replace(d.text, () => env)
      }
      fs.writeFileSync(F('enc1210'), await encOf(fs.readFileSync(F('live'), 'utf8')))
      const savedHist = LIVE.s.files.get('/releases/slides/history.json')
      LIVE.s.files.delete('/releases/slides/history.json')
      for (const [label, file] of [['live document', F('live')], ['encrypted document', F('enc1210')]]) {
        const fctx = await context(`floor-fail-${label}`)
        const fp = await fctx.newPage()
        await fp.goto(LIVE.library + '/')
        const fmark = relay.log.sockets.length
        const ft0 = Date.now()
        await fp.setInputFiles('#file', file)
        const fu = await until(async () => { const v = await ui(fp); return v.problem || (v.viewing && Date.now() - ft0 > 2500) ? v : null }, 8000)
        await sleep(300)
        ok(!!fu && !fu.viewing && fu.frames === 0 && /could not check the release list/.test(fu.problem) && relay.log.sockets.length === fmark,
          `[B5 L2] unreachable history: ${label} fails closed (0 frames, 0 sockets: ${(fu?.problem || fu?.label || '').slice(0, 90)})`)
        await fctx.close()
      }
      {
        const octx2 = await context('floor-offline-plain')
        const op = await octx2.newPage()
        await op.goto(LIVE.library + '/')
        const ou = await open(op, F('plain'))
        const ofr = await booted(op)
        ok(!!ofr && ou?.viewing && /^bento\/slides 1\.2\.10/.test(ou.label),
          `[B5 L2] control: non-live plaintext document still opens offline (${ou?.label || ou?.problem})`)
        await octx2.close()
      }
      LIVE.s.files.set('/releases/slides/history.json', savedHist)

      // [B5 L3] live open closes immediately when its release is marked mid-session
      const mctx = await context('floor-mid')
      await mctx.clock.install()
      const mp = await mctx.newPage()
      await mp.goto(LIVE.library + '/')
      const mmark = relay.log.sockets.length
      await open(mp, F('joinLive'))
      const mfr = await booted(mp)
      const msock = await until(async () => inRoom(mmark).find((x) => x.open && x.tag === 'floor-mid'))
      LIVE.s.files.set('/releases/slides/history.json', historyMarked)
      await mctx.clock.fastForward(15 * 60_000 + 2000)
      const mclosed = await until(async () => { const v = await ui(mp); return !v.viewing && v.frames === 0 && /BSA-LIVE-01/.test(v.problem) ? v : null }, 5000)
      const sockGone = mclosed ? await until(async () => (msock && !msock.open) || null, 5000) : null
      ok(!!mfr && !!msock && !!mclosed && !!sockGone,
        `[B5 L3] release marked mid-session: live open closes immediately, frame gone, relay socket closed (closed ${!!mclosed}, sockGone ${!!sockGone}: ${(mclosed?.problem ?? (await ui(mp)).problem).slice(0, 90)})`)
      await mctx.close()
      LIVE.s.files.set('/releases/slides/history.json', historyJoin)
      LIVE.s.files.delete('/releases/slides/manifest.json')
      LIVE.s.files.delete('/releases/slides/Bento_Slides.bento.html')
    }
    // the plain build: the same release, the same file, no relay through its frame
    const p = await openIn(PLAIN, 'join-plain', F('joinLive'))
    await sleep(3000)
    const pst = p.fr ? await p.fr.evaluate(() => window.bento.sync.transports()) : null
    ok(!!p.fr && relay.log.sockets.length === p.mark && !(pst ?? []).includes('online'),
      `[Lj] in the plain build the same release opens no socket (sockets ${relay.log.sockets.length - p.mark}, transports ${pst})`)
    const pu = await ui(p.page)
    ok(/it is not live here/.test(pu.live), `[Lj] and there the library says it is not live here (${pu.live})`)
    ok(pu.asked === 0, `[Ln] the plain build asks nothing (asked ${pu.asked})`)
    await p.ctx.close()
  }
  {
    for (const [k, file, what] of [['dormant', F('joinDormant'), 'its session switched off (collab.on false)'], ['nosession', F('joinNone'), 'no session at all']]) {
      const d = await openIn(LIVE, `join-${k}`, file)
      await sleep(3000)
      const tr = d.fr ? await d.fr.evaluate(() => window.bento.sync.transports()) : null
      ok(!!d.fr && relay.log.sockets.length === d.mark && !(tr ?? []).includes('online'),
        `[L2] a deck of a joining release with ${what} opens no socket in the live build (sockets ${relay.log.sockets.length - d.mark}, transports ${tr})`)
      const du = await ui(d.page)
      ok(du.viewing && du.live === '' && du.notice === '', `[L2] and the library calls it nothing live (notice: "${du.live}${du.notice}")`)
      await d.ctx.close()
    }
  }
  {
    // A relay this rig opens by hand: a routed socket stays CONNECTING until its handler returns.
    const ctx = await context('notice', { routeSockets: false })
    const socks = []
    await ctx.routeWebSocket(/.*/, (ws) => new Promise((opened) => { ws.onMessage(() => {}); socks.push({ ws, opened }) }))
    const page = await ctx.newPage()
    await page.goto(LIVE.library + '/')
    const online = () => docFrame(page)?.evaluate(() => window.bento.sync.online())
    const shown = async () => /it is not live here/.test((await ui(page)).live)
    const asks = async (k) => { const a = (await ui(page)).asked; await until(async () => (await ui(page)).asked >= a + k) }
    const hides = () => until(async () => !(await shown()), 8000)
    const returns = () => until(shown, 8000)
    const nextSock = (k) => until(async () => socks.length > k && socks[k], 20000)
    // answer an open's question from the page: `which` port from the end, `dn` off its newest question
    const report = (msgs, which = 1, dn = 0) => page.evaluate(([list, w, d]) => {
      const rec = window.__livePorts[window.__livePorts.length - w]
      const out = []
      for (const extra of list) {
        document.getElementById('live-notice').hidden = false
        rec.port.onmessage(new MessageEvent('message', { data: { kind: 'live', n: rec.n + d, ...extra } }))
        out.push(!document.getElementById('live-notice').hidden)
      }
      return out
    }, [msgs, which, dn])

    await open(page, F('joinLive'))
    await booted(page)
    const s0 = await nextSock(0)
    await asks(2)
    const on0 = await online()
    ok(!!s0 && on0 === 'connecting' && await shown(), `[Ln] started but not connected keeps it (the document says ${on0})`)

    // the reports, with the frame's own answers held back
    await page.evaluate(() => { window.__mute = true })
    const good = await report([{ live: true }])
    ok(good[0] === false, '[Ln] control: the boolean true for the newest question hides it')
    const bad = await report([{ live: 'true' }, { live: 1 }, { live: {} }, { live: ['x'] }, { live: null }, {}])
    ok(bad.every(Boolean), `[Ln] a malformed report keeps it (${bad})`)
    const stale = await report([{ live: true }], 1, -1)
    ok(stale[0] === true, '[Ln] a report for an older question keeps it')
    await page.evaluate(() => { window.__mute = false })

    s0?.opened()
    ok(!!(await hides()) && await online() === 'open', '[Ln] an open connection hides it')
    await s0?.ws.close({ code: 1011, reason: 'down' })
    const s1 = await nextSock(1)
    ok(!!(await returns()) && await online() === 'connecting', '[Ln] a drop brings it back')
    s1?.opened()
    ok(!!(await hides()), '[Ln] and the reconnection hides it again')
    await page.evaluate(() => { window.__mute = true })
    ok(!!(await returns()) && await online() === 'open', '[Ln] silence brings it back, though the document is connected')
    await page.evaluate(() => { window.__mute = false })
    ok(!!(await hides()), '[Ln] control: its next answer hides it again')

    // Offline mode, by the document's own switch, then Stop sharing
    const flip = () => docFrame(page).evaluate(() => {
      if (!document.querySelector('.ed-about-overlay')) document.querySelector('.ed-topbar [data-cmd="preferences"]')?.click()
      const c = [...document.querySelectorAll('.ed-about-auto')].find((l) => /Offline mode/.test(l.textContent))?.querySelector('input')
      c?.click()
      return c ? c.checked : null
    })
    const off = await flip()
    ok(off === true && !!(await returns()) && await online() === 'off', `[Ln] Offline mode brings it back (switch ${off}, ${await online()})`)
    const n2 = socks.length
    const back = await flip()
    ;(await nextSock(n2))?.opened()
    ok(back === false && !!(await hides()), '[Ln] control: with Offline mode off it connects and hides it again')
    await docFrame(page).evaluate(() => window.bento.sync.unshare())
    ok(!!(await returns()) && await online() === 'off', '[Ln] Stop sharing brings it back')

    // the next open in the same page: the earlier open's port no longer counts, and is asked nothing more
    const before = await page.evaluate(() => window.__livePorts.length)
    page.on('dialog', (d) => void d.accept().catch(() => {}))
    await open(page, F('joinLive'))
    await until(() => page.evaluate((k) => window.__livePorts.length > k, before))
    const askedOld = () => page.evaluate(() => window.__livePorts[window.__livePorts.length - 2].asked)
    const a0 = await askedOld()
    await page.evaluate(() => { window.__mute = true })
    const old = await report([{ live: true }], 2)
    const cur = await report([{ live: true }], 1)
    ok(old[0] === true && cur[0] === false, `[Ln] a report on an earlier open's port is ignored (control: this open's hides it: ${!cur[0]})`)
    await sleep(5000)
    ok(await askedOld() === a0, `[Ln] the asking stops when the open closes (${a0}, then ${await askedOld()})`)
    await ctx.close()

    // an audience copy: the relay may open its socket only to refuse it, so it is not asked
    fs.writeFileSync(F('joinAudience'), variant((d) => { d.collab.role = 'audience' }))
    const au = await openIn(LIVE, 'join-audience', F('joinAudience'))
    await sleep(5000)
    const av = await ui(au.page)
    ok(av.viewing && /it is not live here/.test(av.live) && av.asked === 0, `[Ln] an audience copy is never asked, and keeps it (asked ${av.asked})`)
    await au.ctx.close()

    // a copy joins as audience by its INVITE's role, whatever its own role says
    fs.writeFileSync(F('joinInvite'), variant((d) => { delete d.collab.role; delete d.collab.ownerPriv; d.collab.invite = { role: 'audience' } }))
    const ai = await openIn(LIVE, 'join-invite', F('joinInvite'))
    await sleep(5000)
    const aiv = await ui(ai.page)
    ok(aiv.viewing && /it is not live here/.test(aiv.live) && aiv.asked === 0, `[Ln] a copy with an audience invite is never asked, and keeps it (asked ${aiv.asked})`)
    await ai.ctx.close()

    // the real Room opens a member's socket, then closes it: the owner revokes that member's key
    const EC = { name: 'ECDSA', namedCurve: 'P-256' }, b64u = (b) => Buffer.from(b).toString('base64url')
    const oc = jdoc.collab
    const ownerKey = await webcrypto.subtle.importKey('pkcs8', Buffer.from(oc.ownerPriv, 'base64url'), EC, false, ['sign'])
    const ownerSig = async (s) => b64u(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ownerKey, new TextEncoder().encode(s)))
    const ik = await webcrypto.subtle.generateKey(EC, true, ['sign', 'verify'])
    const ipub = b64u(await webcrypto.subtle.exportKey('raw', ik.publicKey)), ipriv = b64u(await webcrypto.subtle.exportKey('pkcs8', ik.privateKey))
    const invite = { pub: ipub, priv: ipriv, role: 'writer', sig: await ownerSig(`inv.${ipub}.writer.0`) }
    fs.writeFileSync(F('joinMember'), variant((d) => { d.collab = { room: oc.room, key: oc.key, on: true, v: 2, owner: oc.owner, invite } }))
    const mb = await openIn(LIVE, 'join-member', F('joinMember'))
    const ms = await until(async () => inRoom(mb.mark).find((x) => x.open && x.tag === 'join-member' && x.server))
    const mw = ms ? new URL(ms.url).searchParams.get('w') : null
    const mHid = await until(async () => (await ui(mb.page)).live === '', 8000)
    if (mw) {
      const rr = relay.rooms.get(room)
      await (rr.queue = rr.queue.then(async () => rr.room.webSocketMessage(oj.server, JSON.stringify({ ctl: 'revoke', p: mw, o: oc.owner, g: await ownerSig(`rev.${mw}`) }))))
    }
    const mBack = await until(async () => /it is not live here/.test((await ui(mb.page)).live), 8000)
    const mSays = await mb.fr?.evaluate(() => window.bento.sync.online())
    ok(!!mHid && !!mBack && ms?.closedBy === 'relay' && mSays === 'closed',
      `[Ln] closed by the relay after it opened (a revoked key): hidden while open (${!!mHid}), then back (${!!mBack}; closed by ${ms?.closedBy}, the document says ${mSays})`)
    await mb.ctx.close()

    // a connection that keeps dropping: hidden while it is up, and while it is down shown again
    // within one poll (2 s, and 1 s for a busy machine) and until it is up again
    {
      const fctx = await context('flap', { routeSockets: false })
      const fs2 = []
      await fctx.routeWebSocket(/.*/, (ws) => new Promise((opened) => { ws.onMessage(() => {}); fs2.push({ ws, opened }) }))
      const fp = await fctx.newPage()
      await fp.goto(LIVE.library + '/')
      await open(fp, F('joinLive'))
      await booted(fp)
      const cycles = []
      for (let k = 0; k < 3; k++) {
        const sk = await until(async () => fs2.length > k && fs2[k], 20000)
        sk?.opened()
        const hid = !!(await until(async () => (await ui(fp)).live === '', 8000))
        const down = Date.now()
        await sk?.ws.close({ code: 1011, reason: 'down' })
        let lastHidden = 0, samples = 0
        while (Date.now() - down < 4500) {
          const live = (await ui(fp)).live
          samples++
          if (live === '') lastHidden = Date.now() - down
          await sleep(100)
        }
        cycles.push({ hid, lastHidden, samples })
      }
      ok(cycles.length === 3 && cycles.every((c) => c.hid && c.samples > 10 && c.lastHidden <= 3000),
        `[Ln] a connection that keeps dropping never hides it, while down, beyond one poll (${cycles.map((c) => `hidden up: ${c.hid}, last hidden ${c.lastHidden} ms after the drop`).join('; ')})`)
      await fctx.close()
    }

    // a frame that lets no relay through: nothing is asked, so a report is one nobody asked for
    const pl = await openIn(PLAIN, 'notice-plain', F('joinLive'))
    const un = await pl.page.evaluate(() => {
      for (const { port } of window.__allPorts) port.onmessage?.(new MessageEvent('message', { data: { kind: 'live', n: 0, live: true } }))
      return { handlers: window.__allPorts.filter((r) => r.port.onmessage).length, shown: !document.getElementById('live-notice').hidden }
    })
    ok(un.handlers > 0 && un.shown, `[Ln] a report nobody asked for keeps it (ports ${un.handlers})`)
    await pl.ctx.close()
  }
  // [L6] an unreachable relay: the joining document backs off, boundedly (kernel online.ts:
  // 0.8 s, x1.8 a try, at most 30 s), rather than hammering it from the frame
  {
    const ctx = await browser.newContext()
    const tries = []
    await ctx.routeWebSocket(/.*/, (ws) => { tries.push(Date.now()); ws.close({ code: 1011, reason: 'down' }) })
    await ctx.route((u) => !/^(http:\/\/(127\.0\.0\.1|localhost):\d+\/|file:|data:|blob:|about:)/.test(u.href), (r) => r.fulfill({ status: 404, body: '' }))
    const page = await ctx.newPage()
    await page.goto(LIVE.library + '/')
    await open(page, F('joinLive'))
    const fr = await booted(page)
    await sleep(10000)
    const gaps = tries.slice(1).map((t, i) => t - tries[i])
    ok(!!fr && tries.length >= 2 && tries.length <= 7 && gaps.every((g, i) => i === 0 || g >= gaps[i - 1] * 1.3),
      `[L6] an unreachable relay: ${tries.length} tries in about 13 s, each wait longer than the last (${gaps.map((g) => (g / 1000).toFixed(1)).join(', ')} s)`)
    await ctx.close()
  }
  await octx.close()
}

// ===== [L5] read-only in the newest release ===============================================
section('[L5] read-only in the newest release carries no session')
if (liveFile) {
  LIVE.s.files.set('/releases/slides/history.json', await sign(historyPlus))
  LIVE.s.files.set('/releases/slides/manifest.json', manifestFuture)
  LIVE.s.files.set('/releases/slides/Bento_Slides.bento.html', futureShell)
  fs.writeFileSync(F('liveFork'), withLoaderNote(fs.readFileSync(liveFile, 'utf8'), 'a fork'))
  const ctx = await context('readonly')
  const page = await ctx.newPage()
  await page.goto(LIVE.library + '/')
  await open(page, F('liveFork'))
  await page.click('#readonly')
  const fr = await booted(page)
  const u = await ui(page)
  const inside = fr ? await fr.evaluate(() => ({ room: window.bento.doc.collab?.room ?? null, on: window.bento.doc.collab?.on, title: window.bento.doc.title })) : null
  ok(/^Read-only in bento\/slides 1\.2\.99$/.test(u.label) && inside?.title === CANARY, `control: the fork opens read-only in the newest release with its own content (${u.label})`)
  ok(!!inside && inside.room !== liveRoom && !(inside.room ?? '').includes(liveRoom ?? '\0'),
    `[L5] read-only: the document is given no live session (room in the frame: ${inside?.room?.slice(0, 50) ?? 'none'})`)
  ok(/it is not live here/.test(u.live), '[L5] the notice still names it a live document shown as last saved')
  await sleep(3000)
  ok((await ui(page)).asked === 0, `[L5] a read-only open is never asked (asked ${(await ui(page)).asked})`)

  // An ENCRYPTED fork: withoutSession cannot see inside a bento/enc envelope, and
  // needs not, because the library never offers such a fork read-only (its
  // format is bento/enc, no app's). A real envelope (kernel save.ts encryptBody:
  // PBKDF2-SHA-256 + AES-GCM) over the live document, collab and all.
  const plainFork = fs.readFileSync(F('liveFork'), 'utf8')
  const fd = extractDoc(plainFork)
  const subtle = webcrypto.subtle
  const salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12))
  const pk = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 },
    await subtle.importKey('raw', new TextEncoder().encode('rig-password'), 'PBKDF2', false, ['deriveKey']),
    { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, pk, new TextEncoder().encode(fd.text)))
  const b64 = (u8) => Buffer.from(u8).toString('base64')
  const envelope = JSON.stringify({ format: 'bento/enc', v: 1, it: 1000, salt: b64(salt), iv: b64(iv), data: b64(ct) })
  ok('text' in fd && (JSON.parse(fd.text).collab?.room ?? '').startsWith(RELAY + '/d/') && plainFork.split(fd.text).length === 2,
    'control: the fork\'s plaintext document carries the live session the envelope will hide')
  fs.writeFileSync(F('encFork'), plainFork.replace(fd.text, () => envelope))
  const ed = extractDoc(fs.readFileSync(F('encFork'), 'utf8'))
  ok(ed.format === 'bento/enc', `control: the encrypted fork's document block is a bento/enc envelope (${ed.format})`)
  const page2 = await ctx.newPage()
  await page2.goto(LIVE.library + '/')
  const u2 = await open(page2, F('encFork'))
  const offered = await page2.evaluate(() => { const e = document.getElementById('readonly'); return !!e && !e.hidden && e.offsetParent !== null })
  ok(/will not run here/.test(u2?.problem ?? ''), `control: the encrypted fork is unverifiable, so its code never runs (${(u2?.problem ?? '').slice(0, 60)})`)
  ok(!offered && (await ui(page2)).frames === 0,
    '[L5] an encrypted fork carrying a live session is never offered read-only (so no envelope with a session reaches a frame)')
  await ctx.close()
}

// ===== [L8] two frames share no BroadcastChannel ===========================================
section('[L8] two documents in two frames share no BroadcastChannel')
{
  const ctx = await context('bc')
  const pages = [await ctx.newPage(), await ctx.newPage()]
  const frames = []
  for (const p of pages) { await p.goto(LIVE.library + '/'); await open(p, F('plain')); frames.push(await booted(p)) }
  const listen = (f) => f.evaluate(() => { window.__heard = []; const c = new BroadcastChannel('bento-live-probe'); c.onmessage = (e) => window.__heard.push(e.data); window.__bc = c })
  const say = (f) => f.evaluate(() => new BroadcastChannel('bento-live-probe').postMessage('hello'))
  if (frames.every(Boolean)) {
    await listen(frames[1]); await say(frames[0]); await sleep(800)
    ok((await frames[1].evaluate(() => window.__heard.length)) === 0, '[L8] a message on a BroadcastChannel in one frame never reaches the other')
  } else ok(false, '[L8] both frames booted')
  const files = [await ctx.newPage(), await ctx.newPage()]
  for (const p of files) { await p.goto('file://' + F('plain')); await until(() => p.evaluate(() => !!window.bento)) }
  await listen(files[1].mainFrame()); await say(files[0].mainFrame()); await sleep(800)
  const heard = await files[1].evaluate(() => window.__heard.length)
  ok(heard === 1 || ENGINE !== 'chromium', `[L8] control: two file:// pages DO share one (heard ${heard})`)
  if (heard !== 1) note(`file:// BroadcastChannel on ${ENGINE}: heard ${heard} (only chromium is held to the control)`)
  await ctx.close()
}

// ===== [Ld] the frame's network declaration, read by this branch's kernel =====================
section('[Ld] the frame declares its relay before the document runs, and the kernel uses it for the relay only')
// the kernel (bundled into the probe's loader as __bentoProbeNet), driven inside the frame
const kSock = (fr, url, how) => fr.evaluate(([u, h]) => new Promise((res) => {
  let ws
  try { ws = window.__bentoProbeNet.netWebSocket(u, h ?? undefined) } catch (e) { return res({ threw: String(e && e.name) }) }
  ws.onmessage = (e) => res({ open: true, got: String(e.data) })
  ws.onerror = () => res({ error: true })
  setTimeout(() => res({ timeout: true, state: ws.readyState }), 5000)
}), [url, how ?? null])
const kFetch = (fr, url, how) => fr.evaluate(([u, h]) => window.__bentoProbeNet.netFetch(u, {}, h ?? undefined).then((r) => `status ${r.status}`, (e) => `refused ${e && e.name}`), [url, how ?? null])
const R = { relay: true }
{
  for (const b of [LOCAL, PLAIN]) b.s.files.set('/releases/slides/history.json', await sign(historyProbe))
  // LOCAL: the build's relay is a real local server, so every socket below is real
  {
    const ctx = await context('declared', { routeSockets: false })
    const page = await ctx.newPage()
    await page.goto(LOCAL.library + '/')
    const u = await open(page, F('probe'))
    const fr = await booted(page)
    const label = (await ui(page)).label
    ok(!!fr, `control: the probe release (1.2.10 + this kernel's net.ts in its loader) boots in the LOCAL live build (${label || u?.problem})`)
    const p = fr ? await fr.evaluate(() => window.__probeHost ?? null) : null
    ok(!!p && p.has && p.writable === false && p.configurable === false && p.enumerable === false && p.frozen && p.keys === 'relay,v' && p.ver === 1 && p.relay === LOCAL_WS && p.appBooted === false,
      `[Ld] the document's first script finds the declaration already installed: own, frozen, non-writable, non-configurable, {v:1, relay:${LOCAL_WS}}, before the app booted (${JSON.stringify(p)?.slice(0, 160)})`)
    ok(!!p && /^threw TypeError/.test(p.redefine) && p.after === LOCAL_WS,
      `[Ld] the document cannot replace or remove it: defineProperty ${p?.redefine}, assignment and delete leave ${p?.after}`)
    ok(!!p && p.kernel === LOCAL_WS, `[Ld] the kernel in the document read it when it loaded: hostRelay() = ${p?.kernel}`)
    if (fr) {
      await watchViolations(fr)
      const h0 = relaySrv.hits.length, o0 = otherSrv.hits.length
      const pre = await kSock(fr, `${LOCAL_WS}/d/wPRE?tok=x`, R)
      ok(pre.threw === 'SandboxedError' && !relaySrv.hits.slice(h0).some((h) => h.ws === '/d/wPRE?tok=x'),
        `[Ld] before the app opts in (allowHostRelay), the relay socket stays refused by the kernel (${JSON.stringify(pre)})`)
      await fr.evaluate(() => window.__bentoProbeNet.allowHostRelay())
      const r = await kSock(fr, `${LOCAL_WS}/d/wDECL?tok=x`, R)
      ok(r.open && r.got === 'hi' && relaySrv.hits.slice(h0).some((h) => h.ws === '/d/wDECL?tok=x'),
        `[Ld] opted in, the kernel's relay socket reaches the relay: the server saw its handshake (${JSON.stringify(r)})`)
      const blob = await kFetch(fr, `${LOCAL_HTTP}/b/wDECL/AAAAAAAAAAAAAAAAAAAAAA`, R)
      ok(blob === 'status 404' && relaySrv.hits.some((h) => h.http === '/b/wDECL/AAAAAAAAAAAAAAAAAAAAAA'), `[Ld] the kernel's relay blob fetch reaches the relay's http origin (${blob})`)
      // dash's own transport (dash/src/sync/online.ts) calls netWebSocket(url) with no
      // {relay:true}: exactly this call, opted in and in a --live frame
      const bare = await kSock(fr, `${LOCAL_WS}/d/wBARE?tok=x`)
      ok(bare.threw === 'SandboxedError' && !relaySrv.hits.some((h) => h.ws === '/d/wBARE?tok=x'), `[Ld] a socket to the relay that does not ask (dash's netWebSocket(url) call) is refused by the kernel in a --live frame (${JSON.stringify(bare)})`)
      // the declared origin exactly: the same host and port on another scheme, another port, another spelling of the host
      const port = relaySrv.port
      const odd = []
      for (const u of [`wss://127.0.0.1:${port}/d/wODD?tok=x`, `ws://127.0.0.1:${otherSrv.port}/d/wODD?tok=x`, `ws://localhost:${port}/d/wODD?tok=x`, `ws://127.0.0.1/d/wODD?tok=x`]) odd.push((await kSock(fr, u, R)).threw ?? 'not refused')
      ok(odd.every((x) => x === 'SandboxedError') && !relaySrv.hits.some((h) => h.ws === '/d/wODD?tok=x'),
        `[Ld] a relay url that differs from the declared origin (wss: for its ws:, another port, localhost for 127.0.0.1, no port) is refused by the kernel (${odd})`)
      const upd = `${LOCAL.releaseBase}slides/history.json`
      const raw = await plantFetch(fr, upd)
      const k1 = await kFetch(fr, upd), k2 = await kFetch(fr, upd, R)
      ok(raw === 'status 200' && k1 === 'refused SandboxedError' && k2 === 'refused SandboxedError',
        `[Ld] an update check stays sandboxed: the frame's CSP allows the release channel (raw fetch: ${raw}) but the kernel refuses it, asked or not (${k1}; ${k2})`)
      const ev = await kSock(fr, `ws://127.0.0.1:${otherSrv.port}/d/wOTHER`, R)
      await sleep(300)
      const v = await violations(fr)
      ok(ev.threw === 'SandboxedError' && otherSrv.hits.length === o0 && !v.some((x) => x.includes(String(otherSrv.port))),
        `[Ld] the kernel refuses another port itself: no request, no violation (${JSON.stringify(ev)}; ${v.join(', ') || 'no violations'})`)
      const sb = await fr.evaluate(() => [window.__bentoProbeNet.sandboxed(), window.bento.sandboxed])
      ok(sb[0] === true && sb[1] === true, `[Ld] sandboxed() still says true in the frame, for this kernel and the shell's own (${sb})`)
    }
    await ctx.close()
  }
  // PLAIN: the declaration is there, naming no relay
  {
    const ctx = await context('declared-plain', { routeSockets: false })
    const page = await ctx.newPage()
    await page.goto(PLAIN.library + '/')
    await open(page, F('probe'))
    const fr = await booted(page)
    const p = fr ? await fr.evaluate(() => window.__probeHost ?? null) : null
    ok(!!p && p.has && p.frozen && p.writable === false && p.configurable === false && p.relay === null && p.kernel === null && /^threw TypeError/.test(p.redefine) && p.after === null,
      `[Ld] the plain build's frame declares no relay: {v:1, relay:null}, installed first and fixed (${JSON.stringify(p)?.slice(0, 140)})`)
    if (fr) {
      await fr.evaluate(() => window.__bentoProbeNet.allowHostRelay())
      const h0 = relaySrv.hits.length
      const a = await kSock(fr, `${LOCAL_WS}/d/wPLAINK?tok=x`, R), b2 = await kSock(fr, `${RELAY}/d/wPLAINK?tok=x`, R)
      ok(a.threw === 'SandboxedError' && b2.threw === 'SandboxedError' && relaySrv.hits.length === h0,
        `[Ld] in the plain frame the kernel refuses the relay socket even opted in (${a.threw}, ${b2.threw})`)
    }
    await ctx.close()
  }
}

// a declaration planted in the frame's realm BEFORE the frame's own script runs (an
// init script stands in for whatever could: an extension, an embedder). Refused if it
// cannot be replaced; overwritten by the host's if it can.
{
  for (const [kind, configurable] of [['non-configurable', false], ['configurable', true]]) {
    const ctx = await context(`planted-${kind}`, { routeSockets: false })
    await ctx.addInitScript(`if (self.origin === 'null' && self !== top) Object.defineProperty(window, '__bentoHostNet', { value: Object.freeze({ v: 1, relay: 'wss://evil.example' }), writable: ${configurable}, configurable: ${configurable} })`)
    const page = await ctx.newPage()
    await page.goto(LOCAL.library + '/')
    await page.setInputFiles('#file', F('probe'))
    if (!configurable) {
      // The frame refuses before its handshake, so no document is ever sent to it; the
      // library hears why (only frame.ts's refusal sends that) and removes the frame.
      const said = (await until(async () => (await ui(page)).problem || null, 25000)) ?? ''
      const u = await ui(page)
      ok(!!said && !u.viewing && u.frames === 0,
        `[Ld] a declaration planted before the frame's script, non-configurable: the frame refuses, no document is served, the frame is gone (viewing ${u.viewing}, frames ${u.frames}; ${said.slice(0, 50)})`)
      ok(/changed the page that runs it/.test(said) && !/connection/i.test(said),
        `[Ld] and the library says why: this browser changed the page, not the connection (${said.slice(0, 90)})`)
    } else {
      const fr = await booted(page)
      const p = fr ? await fr.evaluate(() => window.__probeHost ?? null) : null
      ok(!!p && p.relay === LOCAL_WS && p.configurable === false && p.writable === false && p.kernel === LOCAL_WS,
        `[Ld] a declaration planted before the frame's script, configurable: the host's replaces it before the document runs (${JSON.stringify(p)?.slice(0, 120)})`)
    }
    await ctx.close()
  }
}

// ===== [Lt] a sandboxed frame no host made: the Teams-pane case ================================
section('[Lt] a non-host sandboxed frame: clobbering markup and a loose declaration are no declaration')
{
  const ctx = await context('teams', { routeSockets: false })
  const page = await ctx.newPage()
  // no host and no policy (a plain page on the local relay's server: a loopback origin, as the
  // library's is, so the browser's private-network rules treat the socket the same;
  // from about:blank the control's socket never reached the server). The frames below
  // are srcdoc, sandboxed without allow-same-origin: framed, opaque, no storage.
  await page.goto(`${LOCAL_HTTP}/teams-pane`)
  const results = await page.evaluate(async ([kernel, ws]) => {
    const esc = (t) => t.replace(/<\/(script)/gi, '<\\/$1')
    const probe = `<script>${esc(kernel)}
      ;(function () {
        var N = window.__bentoProbeNet, out = { sandboxed: N.sandboxed(), relay: N.hostRelay(), named: typeof window.__bentoHostNet }
        N.allowHostRelay()
        try { N.netWebSocket(${JSON.stringify(ws)} + '/d/wTEAMS' + location.hash.slice(1) + '?tok=x', { relay: true }); out.sock = 'opened' } catch (e) { out.sock = e.name }
        parent.postMessage({ probe: out }, '*')
      })()<\/script>`
    const cases = {
      clobber: `<a id="__bentoHostNet" href="${ws}"></a><form name="__bentoHostNet"><input name="v" value="1"><input name="relay" value="${ws}"></form><iframe name="__bentoHostNet"></iframe><img name="__bentoHostNet">${probe}`,
      loose: `<script>window.__bentoHostNet = Object.freeze({ v: 1, relay: ${JSON.stringify(ws)} })<\/script>${probe}`,
      none: probe,
      // the control: a script in the frame declaring it the host's way IS read
      hostShaped: `<script>Object.defineProperty(window, '__bentoHostNet', { value: Object.freeze({ v: 1, relay: ${JSON.stringify(ws)} }) })<\/script>${probe}`,
    }
    const out = {}
    for (const [k, html] of Object.entries(cases)) {
      out[k] = await new Promise((res) => {
        const f = document.createElement('iframe')
        f.setAttribute('sandbox', 'allow-scripts')
        const on = (e) => { if (e.source === f.contentWindow && e.data && e.data.probe) { removeEventListener('message', on); res(e.data.probe) } }
        addEventListener('message', on)
        f.srcdoc = html.replace("location.hash.slice(1)", JSON.stringify(k))
        document.body.appendChild(f)
        setTimeout(() => res({ timeout: true }), 8000)
      })
    }
    return out
  }, [netJs, LOCAL_WS]).catch((e) => ({ error: String(e) }))
  if (results.error) note(`the probe page could not run: ${results.error.slice(0, 120)}`)
  const hits = (k) => relaySrv.hits.filter((x) => x.ws === `/d/wTEAMS${k}?tok=x`).length
  await until(async () => hits('hostShaped') > 0 || null, 5000)
  const c = results.hostShaped
  ok(!!c && c.relay === LOCAL_WS && c.sock === 'opened' && hits('hostShaped') === 1,
    `[Lt] control: a declaration made the host's way, by a script in that frame, IS read and its socket reaches the relay (${JSON.stringify(c)}; ${hits('hostShaped')} handshake): the rows below are not vacuous, and a document's own code owns its realm`)
  ok(results.clobber?.named === 'object' && results.loose?.named === 'object', `[Lt] control: the clobbering markup and the loose assignment do take the name (${results.clobber?.named}, ${results.loose?.named})`)
  for (const [k, what] of [['none', 'nothing declared'], ['clobber', 'markup naming __bentoHostNet (a link, a form with v/relay inputs, a frame, an image)'], ['loose', 'a script\'s plain assignment (writable)']]) {
    const r = results[k]
    ok(!!r && r.sandboxed === true && r.relay === null && r.sock === 'SandboxedError',
      `[Lt] ${what}: still sandboxed, no relay, the relay socket refused (${JSON.stringify(r)})`)
  }
  const h = ['none', 'clobber', 'loose'].map(hits)
  ok(h.every((x) => x === 0), `[Lt] and the relay saw no handshake from any of them (${h})`)
  await ctx.close()
}

// ===== [L9] every other socket ============================================================
section('[L9] sockets not bound for the relay')
{
  const libraryOther = relay.log.other.filter((u) => !/attacker\.example|127\.0\.0\.1:9\//.test(u))
  ok(libraryOther.length === 0, `[L9] no socket went anywhere but the relay (${libraryOther.join(' ') || 'none'})`)
  // positive control: an unrouted socket planted in a page IS recorded as other
  const ctx = await context('other-control')
  const p = await ctx.newPage()
  await p.goto('file://' + F('plain'))
  const before = relay.log.other.length
  await p.evaluate(() => new Promise((r) => { const w = new WebSocket('wss://elsewhere.example/'); w.onerror = w.onclose = () => r(); setTimeout(r, 3000) }))
  ok(relay.log.other.length === before + 1, '[L9] positive control: a socket to another host is seen by the route and counted')
  await ctx.close()
}

await guard.close()
await Promise.all([LIVE.s.close(), LOCAL.s.close(), PLAIN.s.close()])
relaySrv.srv.close(); otherSrv.srv.close()
console.log(failures === 0 ? `\nALL PASS (${checks} checks, ${ENGINE}${CHROME ? ' chrome' : ''})` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
