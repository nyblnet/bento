#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type on a long document.  node scripts/test-type-perf-browser.mjs
//
// Word types into a 300-page contract without lag; this holds type to the same
// on a generated ~150-page contract (headings, lists, tables, footnotes,
// comments, tracked changes), in headless Chromium against the built file.
//
// Two kinds of row, on purpose:
//
//   COUNTERS — what the fixes removed, observed directly, so the row is red on
//   a build without them and cannot flake with the machine's speed:
//     1. an Enter re-renders the whole flow, and optical margin alignment
//        (micro.ts) REPLAYS its verified outcome for every block whose layout
//        inputs are unchanged instead of measuring it again — and the replayed
//        markup is byte-identical to a pass that measured every block;
//     2. painting the block grips (blockgrip.ts) asks no per-block
//        `[data-id=…]` selector — that made the pass quadratic;
//     3. the tracked-changes list (review.ts) is not rebuilt while the Review
//        tab is shut, and is current the moment it is opened.
//
//   BUDGETS — keystroke and Enter latency, a full repagination. Set at about
//   three times what this machine measured after the fixes, so they catch a
//   return to quadratic behaviour, not a slow runner.
//
// Measured here (1440×900, 4 cores), before → after, 150 pages:
//   keystroke p95 129 → 35 ms · Enter p50 269 → 153 ms · repaginate 315 → 123 ms
// and 300 pages: keystroke p50 72 → 51 ms · Enter p50 444 → 337 ms.
//
// The page must be VISIBLE: a hidden tab throttles requestAnimationFrame and
// every latency below would read as zero or as forever (CLAUDE.md).

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.TYPE_SHELL || new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const PAGES = 150

const WORDS = ('the supplier shall deliver services in accordance with this agreement and any statement of work agreed ' +
  'between the parties from time to time subject to the terms below including payment within thirty days of receipt ' +
  'of a valid invoice').split(' ')
function contract(pages) {
  let seed = 7
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  // commas and quotation marks are what optical alignment hangs into the margin,
  // so the prose needs them for row 1 to have anything to compare
  const words = (n) => Array.from({ length: n }, () => {
    const w = WORDS[Math.floor(rnd() * WORDS.length)], x = rnd()
    return x < 0.15 ? `${w},` : x < 0.2 ? `“${w}”` : w
  }).join(' ')
  const body = [], footnotes = {}, comments = {}
  let id = 0
  const nid = () => `b${id++}`
  for (let i = 0; i < pages * 7; i++) {
    const r = i % 40
    if (r === 0) body.push({ id: nid(), kind: 'h1', text: `Article ${i / 40 + 1}. ${words(4)}` })
    else if (r === 10 || r === 25) body.push({ id: nid(), kind: 'h2', text: words(5) })
    else if (r >= 30 && r < 34) body.push({ id: nid(), kind: r % 2 ? 'ul' : 'ol', text: words(20), level: r === 32 ? 1 : 0 })
    else if (r === 35) {
      const t = nid()
      for (let c = 0; c < 9; c++) body.push({ id: nid(), kind: 'cell', text: c < 3 ? `Head ${c}` : String(Math.floor(rnd() * 1000)), cell: { table: t, cols: 3, ...(c < 3 ? { head: true } : {}) } })
    } else {
      const text = words(70) + '.'
      const b = { id: nid(), kind: 'para', text }
      if (r === 5) { const n = `n${i}`; footnotes[n] = words(15); b.notes = [{ id: n, at: 20 }] }
      if (r === 7) b.marks = [{ t: 'b', from: 0, to: 12 }, { t: 'ins', from: 30, to: 50, by: 'Ann', at: '2026-12-01T00:00:00Z' }, { t: 'del', from: 60, to: 80, by: 'Bob', at: '2026-12-01T00:00:00Z' }]
      if (r === 8) { const c = `c${i}`; comments[c] = { id: c, block: b.id, from: 4, to: 20, quote: text.slice(4, 20), messages: [{ id: `m${i}`, author: 'Ann', at: '2026-12-01T00:00:00Z', text: words(10) }] } }
      body.push(b)
    }
  }
  return { body, footnotes, comments }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible, so animation frames run')

  const g = contract(PAGES)
  const pages = await p.evaluate((g) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.body = g.body; d.footnotes = g.footnotes; d.comments = g.comments
    window.bento.loadDoc(JSON.stringify(d))
    return window.bento.paginate().pages.length
  }, g)
  ok(pages >= PAGES * 0.8, `a long contract loads and paginates (${pages} pages, ${g.body.length} blocks)`)
  await p.waitForTimeout(800)

  // caret into the middle of the document, with latency + long-task probes
  await p.evaluate(() => {
    const d = window.bento.doc
    let k = Math.floor(d.body.length / 2)
    while (d.body[k].kind !== 'para') k++
    const el = document.querySelector(`#paper [data-id="${d.body[k].id}"]`)
    el.scrollIntoView({ block: 'center' })
    const host = el.closest('[contenteditable]')
    host.focus()
    const tn = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    const r = document.createRange(); r.setStart(tn, 10); r.collapse(true)
    getSelection().removeAllRanges(); getSelection().addRange(r)
    window.__lat = []
    host.addEventListener('keydown', () => {
      const s = performance.now()
      requestAnimationFrame(() => setTimeout(() => window.__lat.push(performance.now() - s), 0))
    }, true)
  })

  // ── 3. the hidden tracked-changes list is left alone while typing
  const reviewHidden = await p.evaluate(() => {
    const rp = document.getElementById('reviewPanel')
    window.__reviewMut = 0
    if (rp) new MutationObserver((l) => { window.__reviewMut += l.length }).observe(rp, { childList: true, subtree: true, characterData: true })
    return !!rp && rp.getClientRects().length === 0
  })

  for (let i = 0; i < 40; i++) { await p.keyboard.type('x'); await p.waitForTimeout(30) }
  await p.waitForTimeout(700)
  const key = await p.evaluate(() => { const a = [...window.__lat].sort((x, y) => x - y); window.__lat = []; return { p50: a[Math.floor(a.length / 2)], p95: a[Math.floor(a.length * 0.95)], n: a.length } })
  ok(key.n >= 30 && key.p95 < 110, `typing in the middle stays fast: keystroke→paint p50 ${key.p50?.toFixed(0)} ms, p95 ${key.p95?.toFixed(0)} ms (budget 110)`)

  if (reviewHidden) {
    const mut = await p.evaluate(() => window.__reviewMut)
    ok(mut === 0, `the shut Review tab's tracked-changes list was not rebuilt by 40 keystrokes (${mut} mutations)`)
    // …and is current the moment it is shown
    const shown = await p.evaluate(async () => {
      const rp = document.getElementById('reviewPanel')
      let el = rp; const hidden = []
      while (el && el !== document.body) { if (getComputedStyle(el).display === 'none') { hidden.push([el, el.style.display]); el.style.display = 'block' } el = el.parentElement }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const n = rp.querySelectorAll('.t-card').length
      for (const [e, d] of hidden) e.style.display = d
      return n
    })
    const expected = await p.evaluate(() => window.bento.doc.body.reduce((n, b) => n + (b.marks || []).filter((m) => m.t === 'ins' || m.t === 'del').length, 0))
    ok(shown > 0 && shown === expected, `opened, the list is painted from the current document before it is drawn (${shown} cards, ${expected} changes)`)
  } else ok(false, 'the Review tab is shut at boot, as this row assumes')

  // ── 2. grips: no per-block selector on a repagination
  const sel = await p.evaluate(() => {
    let n = 0
    const orig = Element.prototype.querySelector
    Element.prototype.querySelector = function (s) { if (typeof s === 'string' && s.startsWith('[data-id=')) n++; return orig.call(this, s) }
    try { window.bento.paginate() } finally { Element.prototype.querySelector = orig }
    return { n, blocks: window.bento.doc.body.length }
  })
  // what remains is per NOTE and per COMMENT (sidenotes, comment cards), not per block
  ok(sel.n < sel.blocks / 3, `a repagination asks ${sel.n} single-block selectors for ${sel.blocks} blocks — the grips walk the flow once instead of querying per block`)

  const pag = await p.evaluate(() => { const t = performance.now(); window.bento.paginate(); return performance.now() - t })
  ok(pag < 600, `a full repagination takes ${pag.toFixed(0)} ms (budget 600)`)

  // ── 1. Enter: the whole flow is re-rendered; micro replays, and equals a measured pass
  for (let i = 0; i < 6; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(400) }
  await p.waitForTimeout(600)
  const enter = await p.evaluate(() => { const a = [...window.__lat].sort((x, y) => x - y); window.__lat = []; return { p50: a[Math.floor(a.length / 2)], n: a.length } })
  ok(enter.n >= 5 && enter.p50 < 460, `Enter (a block split) stays usable: p50 ${enter.p50?.toFixed(0)} ms (budget 460)`)

  const micro = await p.evaluate(() => window.bentoMicro?.stats?.())
  ok(micro && micro.replayed > micro.blocks * 0.8,
    `after an Enter re-rendered the flow, optical alignment replayed ${micro?.replayed} of ${micro?.blocks} blocks rather than measuring them`)

  const same = await p.evaluate(() => {
    const paper = document.querySelector('.t-paper')
    const hangs = () => Array.from(paper.querySelectorAll('[data-id]')).map((el) => el.querySelectorAll('span.t-hang').length + ':' + el.innerHTML).join('\n')
    const replayed = hangs()
    const m = window.bentoMicro
    m.apply(paper, false)              // unhang everything and forget the signatures
    const stats = m.apply(paper, true, true)   // …and measure every block, replaying nothing
    const measured = hangs()
    return { equal: replayed === measured, measured: stats.blocks, replayed: stats.replayed, hung: (replayed.match(/t-hang/g) || []).length }
  })
  ok(same.equal && same.measured > 0 && same.replayed === 0 && same.hung > 0,
    `the replayed markup equals a pass that measured all ${same.measured} blocks again, byte for byte (${same.hung} hanging characters)`)

  ok(errors.length === 0, `no page errors (${JSON.stringify(errors.slice(0, 3))})`)
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
