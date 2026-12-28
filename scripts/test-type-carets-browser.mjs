#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type remote carets in Chromium.  node scripts/test-type-carets-browser.mjs
//
// Two tabs of ONE saved document, served from one origin so they share the
// same-machine sync channel (BroadcastChannel, keyed by docId — no relay, no
// network). Tab A places its caret; tab B must draw A's caret WHERE B'S OWN
// TEXT IS — measured against a collapsed range B computes itself, not by
// reading back a style the caret code wrote (CLAUDE.md, "reading back a style
// property you just wrote is not a measurement").
//
// Then the hostile half: frames forged onto the channel with bogus `sel`
// entries, a markup name and a url() colour must draw nothing, run nothing,
// fetch nothing and throw nothing.

import { createServer } from 'node:http'
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.TYPE_SHELL || new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'bento-type-carets-'))
const server = createServer((req, res) => {
  try {
    const body = readFileSync(join(dir, 'doc.html'))
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(body)
  } catch { res.writeHead(404); res.end() }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const URL_ = `http://127.0.0.1:${server.address().port}/doc.html`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const TEXT = 'Payment is due in thirty days from the date of the invoice, without deduction.'

// In-page: the client rect of a collapsed range `at` characters into block
// `id`, walked by the editor's own rule (text nodes counted, atoms skipped).
const rangeRect = ({ id, at, to }) => {
  const el = document.querySelector(`#paper [data-id="${CSS.escape(id)}"]`)
  const point = (n0, want) => {
    let count = 0, last = null
    const walk = (n) => {
      if (n.nodeType === 3) {
        const len = n.nodeValue.length
        if (count + len >= want) return { node: n, offset: want - count }
        count += len; last = { node: n, offset: len }; return null
      }
      for (const c of n.childNodes) { const r = walk(c); if (r) return r }
      return null
    }
    for (const c of n0.childNodes) { const r = walk(c); if (r) return r }
    return last
  }
  const r = document.createRange()
  const a = point(el, at); r.setStart(a.node, a.offset)
  if (to !== undefined) { const b = point(el, to); r.setEnd(b.node, b.offset) } else r.collapse(true)
  const rects = [...r.getClientRects()].filter((x) => x.width || x.height).map((x) => ({ l: x.left, t: x.top, r: x.right, b: x.bottom }))
  return rects.length ? rects : [{ l: r.getBoundingClientRect().left, t: r.getBoundingClientRect().top, r: 0, b: 0 }]
}

try {
  // 0. Make ONE saved document, so both tabs share its docId.
  const ctx0 = await browser.newContext({ acceptDownloads: true })
  await ctx0.route(/^https?:/, (r) => r.abort())
  const p0 = await ctx0.newPage()
  await p0.goto(SHELL)
  await p0.waitForFunction(() => window.bento?.doc)
  await p0.evaluate((text) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.title = 'Carets'
    d.body = [
      { id: 'p1', kind: 'para', text },
      { id: 'p2', kind: 'para', text: 'A second paragraph.' },
      { id: 'p3', kind: 'para', text: '' },
    ]
    window.bento.loadDoc(JSON.stringify(d))
  }, TEXT)
  await p0.evaluate(() => { delete window.showSaveFilePicker })
  const [dl] = await Promise.all([p0.waitForEvent('download'), p0.evaluate(() => window.bento.save(false))])
  writeFileSync(join(dir, 'doc.html'), readFileSync(await dl.path()))
  await ctx0.close()

  // 1. Two tabs of it, one origin.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const fetched = []
  await ctx.route(/^https?:/, (r) => {
    if (r.request().url().startsWith(URL_)) return r.continue()
    fetched.push(r.request().url()); return r.abort()
  })
  const errors = []
  const open = async () => {
    const p = await ctx.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (d) => { errors.push('dialog: ' + d.message()); void d.dismiss() })
    await p.goto(URL_)
    await p.waitForFunction(() => window.bento?.sync && window.bento?.editor)
    return p
  }
  const A = await open()
  const B = await open()
  ok(await B.evaluate(() => document.visibilityState) === 'visible', 'tab B is visible (rAF and timers are not throttled to nothing)')
  await B.waitForFunction(() => window.bento.sync.peers().length > 0, null, { timeout: 10000 })
  await A.waitForFunction(() => window.bento.sync.peers().length > 0, null, { timeout: 10000 })
  ok(true, 'the two tabs see each other over the same-machine channel')

  // 2. A collapsed caret.
  const place = (p, c) => p.evaluate((c) => { document.getElementById('paper').focus(); window.bento.editor.setCaret(c) }, c)
  await place(A, { id: 'p1', at: 18 })
  await B.waitForFunction(() => document.querySelector('.t-carets .t-rc-caret'), null, { timeout: 5000 })
  await B.waitForTimeout(250)
  const measure = async (c) => B.evaluate(({ c, rangeRect }) => {
    const want = (0, eval)(`(${rangeRect})`)(c)[0]
    const bar = document.querySelector('.t-carets .t-rc-caret').getBoundingClientRect()
    return { want, bar: { l: bar.left, t: bar.top, w: bar.width, h: bar.height } }
  }, { c, rangeRect: rangeRect.toString() })
  {
    const { want, bar } = await measure({ id: 'p1', at: 18 })
    const cx = bar.l + bar.w / 2
    ok(Math.abs(cx - want.l) <= 3 && Math.abs(bar.t - want.t) <= 3,
      `B draws A's caret at B's own range rect for p1:18 (bar centre ${cx.toFixed(1)},${bar.t.toFixed(1)} vs range ${want.l.toFixed(1)},${want.t.toFixed(1)})`)
    ok(bar.h >= 10 && bar.w >= 1 && bar.w <= 4, `the caret is a thin bar a line tall (${bar.w}×${bar.h})`)
  }
  const flag = await B.evaluate(() => {
    const f = document.querySelector('.t-carets .t-rc-flag')
    return { text: f?.textContent, op: f ? +getComputedStyle(f).opacity : -1, color: getComputedStyle(document.querySelector('.t-rc-caret')).backgroundColor }
  })
  ok(!!flag.text && flag.op > 0.5, `a name flag shows while the caret is moving (${JSON.stringify(flag)})`)
  ok(/^rgb/.test(flag.color) && flag.color !== 'rgba(0, 0, 0, 0)', `the caret is painted in the peer's colour (${flag.color})`)

  // 3. The caret follows; the flag fades when it stops.
  await place(A, { id: 'p2', at: 5 })
  await B.waitForTimeout(400)
  {
    const { want, bar } = await measure({ id: 'p2', at: 5 })
    ok(Math.abs(bar.l + bar.w / 2 - want.l) <= 3 && Math.abs(bar.t - want.t) <= 3, `the caret follows into p2:5 (${bar.l.toFixed(1)},${bar.t.toFixed(1)} vs ${want.l.toFixed(1)},${want.t.toFixed(1)})`)
  }
  await B.waitForTimeout(2600)
  const faded = await B.evaluate(() => +getComputedStyle(document.querySelector('.t-carets .t-rc-flag')).opacity)
  ok(faded < 0.1, `the flag fades after the caret is still for 2 s (opacity ${faded})`)

  // 4. A selection.
  await place(A, { id: 'p1', at: 4, to: 40 })
  await B.waitForFunction(() => document.querySelectorAll('.t-carets .t-rc-sel').length > 0, null, { timeout: 5000 })
  await B.waitForTimeout(250)
  const cover = await B.evaluate(({ rangeRect }) => {
    const want = (0, eval)(`(${rangeRect})`)({ id: 'p1', at: 4, to: 40 })
    const got = [...document.querySelectorAll('.t-carets .t-rc-sel')].map((e) => e.getBoundingClientRect())
    const covered = want.every((w) => got.some((g) => Math.abs(g.left - w.l) <= 2 && Math.abs(g.right - w.r) <= 2 && Math.abs(g.top - w.t) <= 2 && Math.abs(g.bottom - w.b) <= 2))
    const area = got.reduce((s, g) => s + g.width * g.height, 0)
    return { covered, n: got.length, want: want.length, area, op: got[0] ? +getComputedStyle(document.querySelector('.t-rc-sel')).opacity : 0 }
  }, { rangeRect: rangeRect.toString() })
  ok(cover.covered && cover.area > 100, `B's selection rects cover A's range p1:4–40 (${JSON.stringify(cover)})`)
  ok(cover.op > 0 && cover.op < 0.5, `a selection is translucent (opacity ${cover.op})`)
  if (process.env.CARETS_SHOT) { await place(A, { id: 'p1', at: 4, to: 41 }); await B.waitForTimeout(300); await B.screenshot({ path: process.env.CARETS_SHOT, clip: { x: 300, y: 100, width: 900, height: 260 } }) }

  // 5. An empty paragraph still shows where the peer is.
  await place(A, { id: 'p3', at: 0 })
  await B.waitForTimeout(400)
  const empty = await B.evaluate(() => {
    const bar = document.querySelector('.t-carets .t-rc-caret').getBoundingClientRect()
    const p3 = document.querySelector('#paper [data-id="p3"]').getBoundingClientRect()
    return { inside: bar.top >= p3.top - 2 && bar.top <= p3.bottom + 2 && bar.height > 5, bar: [bar.left, bar.top, bar.height], p3: [p3.left, p3.top, p3.bottom] }
  })
  ok(empty.inside, `a caret in an empty paragraph is drawn on that paragraph (${JSON.stringify(empty)})`)

  // 6. Remote carets never reach the document, a save or print.
  const leak = await B.evaluate(() => ({
    model: JSON.stringify(window.bento.doc).includes('t-rc'),
    paper: !!document.querySelector('#paper .t-carets, #paper .t-rc'),
    print: window.bento.printHtml().includes('t-rc'),
    transient: document.querySelector('.t-carets').hasAttribute('data-bento-transient'),
  }))
  ok(!leak.model && !leak.paper && !leak.print && leak.transient, `nothing of the carets is in the model, the editable host or the print (${JSON.stringify(leak)})`)

  // 6b. A burst of caret moves is throttled, and the place it ENDS is sent.
  {
    const actorA = await A.evaluate(() => window.bento.sync.actor)
    await B.evaluate((actorA) => {
      window.__frames = 0
      window.__tap = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`)
      window.__tap.onmessage = (e) => { if (e.data?.t === 'p' && e.data.a === actorA) window.__frames++ }
    }, actorA)
    const ms = await A.evaluate(async () => {
      const t0 = performance.now()
      document.getElementById('paper').focus()
      for (let i = 0; i < 100; i++) {
        window.bento.editor.setCaret({ id: 'p1', at: i % 70 })
        await new Promise((r) => setTimeout(r, 10))
      }
      window.bento.editor.setCaret({ id: 'p1', at: 71 })
      return performance.now() - t0
    })
    await B.waitForTimeout(600)
    const frames = await B.evaluate(() => { window.__tap.close(); return window.__frames })
    // ≤ one per 150 ms from the caret, plus other presence (hello replies,
    // the 5 s heartbeat) — the cap is loose on purpose: unthrottled is 101
    const cap = Math.ceil((ms + 600) / 100) + 2  // unthrottled would be 101
    ok(frames >= 2 && frames <= cap, `100 caret moves over ${Math.round(ms)} ms send ${frames} presence frames (cap ${cap}; the relay allows 20/s for ops and presence together)`)
    const { want, bar } = await measure({ id: 'p1', at: 71 })
    ok(Math.abs(bar.l + bar.w / 2 - want.l) <= 3 && Math.abs(bar.t - want.t) <= 3, 'the burst\'s final position is the one drawn (trailing edge)')
  }

  // 7. Hostile presence, forged straight onto the channel.
  const hostile = await B.evaluate(async () => {
    const name = `bento-sync-${window.bento.doc.docId}`
    const tap = new BroadcastChannel(name)
    const pv = await new Promise((res) => {
      tap.onmessage = (e) => { if (e.data && 'pv' in e.data) res(e.data.pv) }
      setTimeout(() => res(null), 7000)
    })
    const before = document.querySelectorAll('.t-carets .t-rc').length
    const send = (a, p) => tap.postMessage({ pv, t: 'p', a, p })
    const base = { slide: 'p1', color: '#ff0000' }
    send('evil-1', { ...base, name: 'x', sel: ['@nope:1:1'] })
    send('evil-2', { ...base, name: 'x', sel: ['@p1:-1:2', '@p1:1e3:1', '@p1:1:2:3', ' @p1:1:1'] })
    send('evil-3', { ...base, name: 'x', sel: 'not an array' })
    send('evil-4', { ...base, name: 'x', sel: [{ s: '@p1:1:1' }, ['@p1:1:1'], 7] })
    send('evil-5', { ...base, name: 'x', sel: Array(100000).fill('@nope:1:1') })
    // a valid caret, but a markup name and a colour that would phone home
    send('evil-6', { slide: 'p1', name: '<img src=x onerror="window.__pwned=1">', color: 'url(http://127.0.0.2/beacon.png)', sel: ['@p1:999999:999999'] })
    await new Promise((r) => setTimeout(r, 800))
    const groups = [...document.querySelectorAll('.t-carets .t-rc')]
    const six = groups.find((g) => g.dataset.actor === 'evil-6')
    tap.close()
    return {
      pv: pv !== null,
      before, after: groups.length,
      bogus: groups.filter((g) => /^evil-[1-5]$/.test(g.dataset.actor)).length,
      sixName: six?.querySelector('.t-rc-flag')?.textContent ?? null,
      sixImg: !!document.querySelector('.t-carets img'),
      sixBg: six ? getComputedStyle(six.querySelector('.t-rc-caret')).backgroundImage : null,
      pwned: !!window.__pwned,
    }
  })
  ok(hostile.pv, 'the rig tapped the channel and learned its protocol version')
  ok(hostile.bogus === 0, `malformed, unknown-block and non-string sel entries draw nothing (${JSON.stringify(hostile)})`)
  ok(hostile.sixName === '<img src=x onerror="window.__pwned=1">' && !hostile.sixImg && !hostile.pwned, 'a markup name is drawn as text, never parsed')
  ok(hostile.sixBg === 'none', `a url() colour is refused (background-image ${hostile.sixBg})`)
  await B.waitForTimeout(300)
  ok(!fetched.some((u) => u.includes('127.0.0.2')), `no request left for the beacon (${JSON.stringify(fetched)})`)
  ok(errors.length === 0, `no page errors (${JSON.stringify(errors)})`)

  // 8. A tab that leaves takes its caret with it.
  await A.close({ runBeforeUnload: true })  // the tab's 'bye' frame is sent from beforeunload
  // STAYS gone: a frame sent as the tab hid used to bring it back 2 ms later,
  // so looking once could pass on the moment in between.
  await B.waitForTimeout(600)
  const left = await B.evaluate(() => [...document.querySelectorAll('.t-carets .t-rc')].filter((g) => !g.dataset.actor.startsWith('evil')).length)
  ok(left === 0, `a departed peer's caret is removed, and stays removed (${left} left)`)
  await ctx.close()
} catch (e) {
  failures++
  console.log('  FAIL  rig crashed:', e?.stack || e)
} finally {
  await browser.close()
  server.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
