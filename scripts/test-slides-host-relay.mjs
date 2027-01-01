#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A live deck inside an embedded view: it joins its session only when the host
// declared a relay (kernel/src/net.ts hostRelay), and stays off the network
// exactly as before when nothing is declared.
//
//   npm run build:single --prefix slides && node scripts/test-slides-host-relay.mjs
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
//   [other]     a declaration naming another relay: no socket reaches either
//               relay, and the editor starts no relay transport.
// Three more decks open in the same frame:
//   [starter]   a deck nobody has shared or saved, relay declared: no socket,
//               no relay transport, also after an edit (which tries to join);
//   [off]       the live deck with its session off (collab.on false), relay
//               declared: the same, also after an edit;
//   [audience]  an audience copy, which joins by its own path (main.ts
//               audienceMode): nothing declared or a null relay, no socket;
//               declared, one socket to its room, as an audience member.
// Every socket off the relay origin is closed and counted; every request off
// the test origin is refused.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')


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
const decks = {} // name → html; a frame page is /host-<case>-<deck>.html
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
    let m = u.pathname.match(/^\/host-(\w+-\w+)\.html$/)
    if (m) return html(`<!doctype html><title>host</title><iframe sandbox="allow-scripts" src="/deck-${m[1]}.html" style="width:1000px;height:700px"></iframe>`)
    m = u.pathname.match(/^\/deck-(\w+)-(\w+)\.html$/)
    if (m && decks[m[2]] && m[1] in CASES) {
      const deck = decks[m[2]]
      // first thing in the head, before any of the shell's own scripts
      const mc = deck.match(/<meta charset="UTF-8"\s*\/?>/i), at = mc.index + mc[0].length
      return html(deck.slice(0, at) + CASES[m[1]] + deck.slice(at))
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

  // the other decks: never shared, session off, and an audience copy (an invite the
  // owner signs, in the kernel's mintInvite format: a raw P-256 key, a pkcs8 key, a raw signature)
  const collab = await owner.evaluate(() => window.bento.doc.collab)
  const DOC = /(<script[^>]*\bid="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/
  const withCollab = (c) => liveHtml.replace(DOC, (_, a, body, z) => a + JSON.stringify({ ...JSON.parse(body), collab: c }).replace(/</g, '\\u003c') + z)
  const EC = { name: 'ECDSA', namedCurve: 'P-256' }, b64u = (b) => Buffer.from(b).toString('base64url')
  const kp = await crypto.subtle.generateKey(EC, true, ['sign', 'verify'])
  const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), priv = b64u(await crypto.subtle.exportKey('pkcs8', kp.privateKey))
  const ownerKey = await crypto.subtle.importKey('pkcs8', Buffer.from(collab.ownerPriv, 'base64url'), EC, false, ['sign'])
  const sig = b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ownerKey, new TextEncoder().encode(`inv.${pub}.audience.0`)))
  decks.live = liveHtml
  decks.starter = SHELL
  decks.off = withCollab({ ...collab, on: false })
  decks.audience = withCollab({ room: collab.room, key: b64u(crypto.getRandomValues(new Uint8Array(32))), on: true, v: 2, owner: collab.owner, role: 'audience', invite: { pub, priv, role: 'audience', sig } })

  const open = async (k, deck = 'live') => {
    const page = await ctx.newPage()
    const mark = relay.log.sockets.length, other0 = relay.log.other.length
    await page.goto(`${ORIGIN}/host-${k}-${deck}.html`)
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
    ok(!!st && !st.transports.includes('online'), `[${k}] the editor starts no relay transport (transports ${st?.transports})`)
    await fr.evaluate(() => document.querySelector('.ed-btn-share').click()); await sleep(300)
    const says = await fr.evaluate(() => document.querySelector('.ed-share-pop').innerText)
    ok(/This view can\u2019t connect to anyone/.test(says) && !/Go live|Connecting|Invite to edit|View-only copy|Audience copy|Reset access/.test(says) && /Present-only file/.test(says) && /Template/.test(says),
      `[${k}] the Share panel says so, and offers only what needs no session (${says.replace(/\s+/g, ' ').slice(0, 220)})`)
    await page.close()
  }
  {
    // a deck nobody has shared, where nothing can connect: one thing said, and nothing starts
    const { page, fr } = await open('none', 'starter')
    await fr.evaluate(() => document.querySelector('.ed-btn-share').click()); await sleep(300)
    const says = await fr.evaluate(() => document.querySelector('.ed-share-pop').innerText)
    ok(/This view can\u2019t connect to anyone/.test(says) && !/Invite to edit|Nothing leaves this file|Go live/.test(says), `[none] a deck nobody has shared: the panel names no button that is not there (${says.replace(/\s+/g, ' ').slice(0, 200)})`)
    const s = await fr.evaluate(async () => { const c = JSON.stringify(window.bento.doc.collab ?? null), r = window.bento.sync.share(); await new Promise((d) => setTimeout(d, 800)); return { started: r.started, same: c === JSON.stringify(window.bento.doc.collab ?? null), t: window.bento.sync.transports() } })
    ok(s.started === false && s.same && !s.t.includes('online'), `[none] and sync.share() starts nothing and leaves the deck as it is (${JSON.stringify(s)})`)
    await page.close()
  }
  for (const [deck, what] of [['starter', 'a deck nobody has shared or saved'], ['off', 'a deck with its session off']]) {
    const { page, fr, mark, other0 } = await open('declared', deck)
    // an edit fires the 'doc' event, which tries to join again
    const edited = !!fr && await fr.evaluate(() => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      d.title = 'edited'
      return !!window.bento.loadDoc(JSON.stringify(d)) && window.bento.doc.title === 'edited'
    })
    await sleep(3000)
    const st = fr ? await stateOf(fr) : null
    const sockets = relay.log.sockets.length - mark, others = relay.log.other.length - other0
    ok(edited && st?.sandboxed === true && sockets === 0 && others === 0 && !st.transports.includes('online'),
      `[${deck}] ${what}, relay declared and edited (${edited}): no socket and no relay transport (relay ${sockets}, elsewhere ${others}; transports ${st?.transports})`)
    await page.close()
  }
  for (const [k, want] of [['none', 0], ['null', 0], ['declared', 1]]) {
    const { page, fr, mark, other0 } = await open(k, 'audience')
    if (want) await until(async () => relay.log.sockets.length > mark)
    else await sleep(3000)
    const got = relay.log.sockets.slice(mark), others = relay.log.other.length - other0
    const role = fr ? await fr.evaluate(() => window.bento.doc.collab?.role) : null
    const right = got.every((s) => s.name === joined?.name && new URL(s.url).searchParams.get('ivr') === 'audience')
    ok(role === 'audience' && others === 0 && right && (want ? got.length >= 1 : got.length === 0),
      want ? `[audience] declared: an audience copy opens its socket to its own room, as an audience member (${got.length}, all ivr=audience: ${right})`
        : `[audience] ${k}: an audience copy opens no socket (role ${role}, relay ${got.length}, elsewhere ${others})`)
    await page.close()
  }
  await ctx.close()
} finally {
  await browser.close()
}
ok(offsite.length === 0, `nothing was requested off the test origin (${offsite.slice(0, 3).join(' ')})`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
