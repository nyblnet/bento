#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A live deck inside an embedded view: it joins its session only when the host
// declared a relay (kernel/src/net.ts hostRelay), and stays off the network
// exactly as before when nothing is declared.
//
//   npm run build:single --prefix slides && node scripts/test-slides-host-relay.mjs
//   … --mutants        each mutant of slides' opt-in must turn its row red
//
// The owner shares a deck from a top-level page; the REAL relay Room
// (scripts/lib/relay-route.mjs) serves wss://sync.bento.page. The saved live
// deck then opens in a sandboxed frame (opaque origin, storage refused: what
// sandboxed() calls an embedded view) four ways:
//   [declared]  the host declared the deck's relay: the deck opens one socket
//               to its room, the transport is open, and the owner sees it as
//               a peer (positive control for every 0-socket row below);
//   [none]      nothing declared (a Teams pane): no socket anywhere, and the
//               editor never starts a relay transport (tryJoin's early return);
//   [null]      a declaration whose relay is null (a plain bento/home frame):
//               the same as none;
//   [other]     a declaration naming another relay: the kernel refuses the
//               deck's socket, so nothing reaches either relay.
// Every socket off the relay origin is closed and counted; every request off
// the test origin is refused.

import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// ---- mutants: slides' opt-in, each must turn its own row red ----------------------------
// (each keeps every import read: an unread one fails tsc and the build, which is no kill)
const MUTANTS = [
  { name: 'slides never opts in', row: '[declared] the deck joins its room',
    file: 'slides/src/main.ts', from: '\nallowHostRelay()\n', to: '\nvoid allowHostRelay\n' },
  { name: 'tryJoin keeps every embedded view off the relay', row: '[declared] the deck joins its room',
    file: 'slides/src/editor/editor.ts', from: '    if (sandboxed() && hostRelay() === null) return\n', to: '    if (sandboxed() && (hostRelay() === null || true)) return\n' },
  { name: 'tryJoin joins with nothing declared', row: '[none] the editor starts no relay transport',
    file: 'slides/src/editor/editor.ts', from: '    if (sandboxed() && hostRelay() === null) return\n', to: '    if (sandboxed() && hostRelay() === null && false) return\n' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-slides-host-relay.mjs', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: m.file, from: m.from, to: m.to }] })))
if (process.argv.includes('--mutants')) {
  // Each mutant edits the source, rebuilds the shell, runs this rig, and puts
  // the file back (also on a crash). Never run two of these at once.
  let killed = 0
  for (const m of MUTANTS) {
    const p = join(ROOT, m.file), orig = readFileSync(p, 'utf8')
    if (orig.split(m.from).length !== 2) { console.log(`SURVIVED  ${m.name}: its edit does not apply once`); continue }
    let out = ''
    try {
      ;(await import('node:fs')).writeFileSync(p, orig.replace(m.from, () => m.to))
      const b = spawnSync('npm', ['run', 'build:single'], { cwd: join(ROOT, 'slides'), encoding: 'utf8', env: { ...process.env, ZOPFLI: '0' } })
      if (b.status !== 0) { console.log(`SURVIVED  ${m.name}: the build failed\n${(b.stdout + b.stderr).slice(-800)}`); continue }
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { encoding: 'utf8', timeout: 300_000 })
      out = (r.stdout || '') + (r.stderr || '')
      const red = out.split('\n').filter((l) => l.includes('FAIL') && l.includes(m.row))
      const dead = r.status !== 0 && red.length > 0
      if (dead) killed++
      console.log(`${dead ? 'killed  ' : 'SURVIVED'}  ${m.name}: ${red[0]?.trim() ?? `(exit ${r.status}, no FAIL on "${m.row}")`}`)
      if (!dead) console.log(out.split('\n').filter((l) => /FAIL|Error/.test(l)).slice(0, 8).join('\n'))
    } finally {
      ;(await import('node:fs')).writeFileSync(p, orig)
    }
  }
  const b = spawnSync('npm', ['run', 'build:single'], { cwd: join(ROOT, 'slides'), encoding: 'utf8', env: { ...process.env, ZOPFLI: '0' } })
  console.log(`\n${killed}/${MUTANTS.length} mutants killed${b.status === 0 ? '' : ' (and the unmutated rebuild FAILED)'}`)
  process.exit(killed === MUTANTS.length && b.status === 0 ? 0 : 1)
}

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { relayWorld } = await import(join(ROOT, 'scripts/lib/relay-route.mjs'))

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn().catch(() => null); if (v) return v; await sleep(150) } return null }

const SHELL = readFileSync(join(ROOT, 'slides/dist-single/Bento_Slides.bento.html'), 'utf8')
const ORIGIN = 'https://host-relay.test'
const RELAY = 'wss://sync.bento.page'
// the host's declaration, the shape a host frame installs before any document runs
const declare = (relay) => `<script>Object.defineProperty(window, '__bentoHostNet', { value: Object.freeze({ v: 1, relay: ${JSON.stringify(relay)} }), writable: false, configurable: false, enumerable: false })</script>`
const CASES = { declared: declare(RELAY), none: '', null: declare(null), other: declare('wss://relay.other.example') }

const relay = relayWorld({ origin: RELAY })
const browser = await pw.chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH })
const offsite = []
let liveHtml = null
try {
  const ctx = await browser.newContext()
  // the owner's launch-time update check would leave the test origin
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* an embedded view has none */ } })
  await relay.attach(ctx, 'ctx')
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin !== ORIGIN) { offsite.push(u.href); return r.abort() }
    const html = (body) => r.fulfill({ contentType: 'text/html', body })
    if (u.pathname === '/owner.bento.html') return html(SHELL)
    let m = u.pathname.match(/^\/host-(\w+)\.html$/)
    if (m) return html(`<!doctype html><title>host</title><iframe sandbox="allow-scripts" src="/deck-${m[1]}.html" style="width:1000px;height:700px"></iframe>`)
    m = u.pathname.match(/^\/deck-(\w+)\.html$/)
    if (m && liveHtml && m[1] in CASES) {
      // first thing in the head, before any of the shell's own scripts
      const mc = liveHtml.match(/<meta charset="UTF-8"\s*\/?>/i), at = mc.index + mc[0].length
      return html(liveHtml.slice(0, at) + CASES[m[1]] + liveHtml.slice(at))
    }
    return r.fulfill({ status: 404, body: '' })
  })

  // the owner shares from a top-level page and saves the live deck
  const owner = await ctx.newPage()
  await owner.goto(`${ORIGIN}/owner.bento.html`)
  await owner.waitForFunction(() => window.bento?.doc && window.bento.sync)
  await owner.evaluate(() => window.bento.sync.share())
  const joined = await until(async () => relay.log.sockets.find((s) => s.open && s.url.startsWith(`${RELAY}/d/w`)))
  ok(!!joined, `control: the owner's deck joins its room on the relay (${joined?.url.slice(0, 48)}…)`)
  liveHtml = await owner.evaluate(() => window.bento.serialize())
  const saved = await owner.evaluate(() => { const c = window.bento.doc.collab; return { room: c?.room ?? null, on: c?.on } })
  ok(/<meta charset="UTF-8"\s*\/?>/i.test(liveHtml) && !!saved.room && saved.on !== false,
    `the saved deck carries its live session (${saved.room?.slice(0, 40)}…, on ${saved.on})`)

  const open = async (k) => {
    const page = await ctx.newPage()
    const mark = relay.log.sockets.length, other0 = relay.log.other.length
    await page.goto(`${ORIGIN}/host-${k}.html`)
    const fr = await until(async () => {
      const f = page.frames().find((x) => x.parentFrame() === page.mainFrame())
      return f && (await f.evaluate(() => !!(window.bento && window.bento.doc))) ? f : null
    }, 20000)
    return { page, fr, mark, other0 }
  }
  const stateOf = (fr) => fr.evaluate(() => ({
    sandboxed: window.bento.sandboxed, collab: !!window.bento.doc.collab?.room, transports: window.bento.sync.transports(),
  }))

  {
    const { page, fr, mark } = await open('declared')
    ok(!!fr, 'the live deck boots in the sandboxed frame with the relay declared')
    const s = fr ? await until(async () => relay.log.sockets.slice(mark).find((x) => x.name === joined?.name && x.open)) : null
    const st = fr ? await stateOf(fr) : null
    ok(!!s && st?.sandboxed === true && st.transports.includes('online'),
      `[declared] the deck joins its room: one socket on the relay, while it is still an embedded view (sandboxed ${st?.sandboxed}, transports ${st?.transports})`)
    const peer = await until(() => owner.evaluate(() => window.bento.sync.peers().length > 0))
    ok(!!peer, '[declared] the owner sees the framed deck as a peer')
    await page.close()
    await until(async () => owner.evaluate(() => window.bento.sync.peers().length === 0), 8000)
  }
  for (const [k, what] of [['none', 'nothing declared'], ['null', 'a declaration whose relay is null'], ['other', 'a declaration naming another relay']]) {
    const { page, fr, mark, other0 } = await open(k)
    ok(!!fr, `the live deck boots in the sandboxed frame (${what})`)
    await sleep(3000)
    const st = fr ? await stateOf(fr) : null
    const sockets = relay.log.sockets.length - mark, others = relay.log.other.length - other0
    ok(!!fr && st?.sandboxed === true && st.collab && sockets === 0 && others === 0,
      `[${k}] ${what}: the deck opens no socket (relay ${sockets}, elsewhere ${others}; sandboxed ${st?.sandboxed})`)
    if (k !== 'other') {
      ok(!!st && !st.transports.includes('online'), `[${k}] the editor starts no relay transport, as before (transports ${st?.transports})`)
    }
    await page.close()
  }
  await ctx.close()
} finally {
  await browser.close()
}
ok(offsite.length === 0, `nothing was requested off the test origin (${offsite.slice(0, 3).join(' ')})`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
