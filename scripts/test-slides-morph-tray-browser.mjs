// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A code morph with its paths shown, measured in the packaged document: the
// orange "removed" tray stays on the slide and off every other element, and
// with no duration named the morph takes the longer paths default.
//
//   npm run build:single --prefix slides && node scripts/test-slides-morph-tray-browser.mjs
//
// The deck is the starter deck the shell boots with, with `morph.animatePath`
// switched on for its code block (sd-code) on slide 6, the slide 5 → 6 code
// morph. That slide has a decorative tile at the bottom right and a caption
// under the code: the tray used to be placed under the element with nothing
// stopping it, and ran across the tile and up against the caption.
//
// WHAT THIS PROVES, on the manual animation clock, by getBoundingClientRect:
//   1. mid-morph the tray is on screen (removed-token chips exist and have
//      glided away from where they started);
//   2. every chip and every tray frame lies inside the slide and overlaps no
//      other element's box (the element's own backdrop, the full-slide art,
//      counts as a surface, not a neighbour);
//   3. a positive control: the old placement (under the element, left-aligned)
//      for the same chips WOULD overlap a neighbour on this slide;
//   4. the morph with no duration named runs about 1.6 s, not the deck's
//      0.65 s: a travelling token is still away from its rest at 1.0 s and has
//      landed by 2.2 s.
import { readFileSync, writeFileSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const shellPath = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)
const shell = readFileSync(shellPath, 'utf8')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bento-morph-tray-')))
const open = '<script type="application/bento+json" id="bento-doc">', close = '</' + 'script>'
const FROM = 4, TO = 5 // slides 5 and 6

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.addInitScript(() => {
    try { localStorage.setItem('bento-slideshow-started', '1'); localStorage.setItem('bento-reduce-motion', 'off') } catch {}
  })

  // the starter deck, as the shell boots it
  const boot = await ctx.newPage()
  await boot.goto(shellPath.href)
  await boot.waitForFunction(() => window.bento?.doc?.slides?.length, null, { timeout: 20000 })
  const doc = await boot.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await boot.close()
  const code = (i) => doc.slides[i]?.elements.find((e) => e.id === 'sd-code')
  ok(!!code(FROM) && !!code(TO) && doc.slides[TO].transition === 'morph', 'the starter deck morphs its code block from slide 5 to slide 6')
  if (!code(TO)) throw new Error('starter deck changed: no sd-code on slide 6')
  code(TO).morph = { animatePath: true } // paths on, no duration named
  ok(doc.present?.morphSeconds === undefined, 'the deck names no morph duration')

  async function scenario(tag, doc, control, fits) {
    console.log(`\n${tag}\n`)
    const at = shell.indexOf(open) + open.length
    const file = join(dir, `tray-${tag.replace(/[^a-z0-9]+/gi, "-")}.bento.html`)
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(close, at)))

    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto('file://' + file)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'), null, { timeout: 20000 })
    await p.waitForTimeout(600)
    ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF is not throttled away)')
    await p.evaluate(() => { document.querySelectorAll('.ed-sidebar .ed-thumb')[0].click(); window.bento.anim.setManual(true) })
    await p.waitForTimeout(200)
    await p.keyboard.press('F5')
    await p.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section.present'), null, { timeout: 10000 })
    await p.waitForTimeout(400)
    const tick = (secs) => p.evaluate((s) => {
      let left = s
      while (left > 1e-9) { const d = Math.min(0.05, left); window.bento.anim.tick(d); left -= d }
    }, secs)
    // walk to slide 5 (each arrival settles; slide 5 at rest caches its token geometry)
    for (let i = 0; i < FROM; i++) { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(120); await tick(3) }
    const where = () => p.evaluate(() => [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')].findIndex((s) => s.classList.contains('present')))
    ok(await where() === FROM, 'presenting slide 5')

    // Everything in slide px, from rendered boxes.
    const measure = () => p.evaluate(() => {
      const section = document.querySelector('.bento-present-overlay .reveal .slides > section.present')
      const stage = section?.querySelector('.bento-slide') ?? section
      const host = section?.querySelector('[data-el-id="sd-code"]')
      if (!stage || !host) return null
      const s = stage.getBoundingClientRect()
      const k = s.width / window.bento.doc.size.width
      const rel = (r) => ({ x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k })
      const box = (n) => rel(n.getBoundingClientRect())
      const self = box(host)
      const others = [...section.querySelectorAll('[data-el-id]')]
        .filter((n) => n !== host && !n.contains(host) && n.closest('[data-el-id]') === n)
        .filter((n) => getComputedStyle(n).visibility !== 'hidden' && Number(getComputedStyle(n).opacity) > 0)
        .map((n) => ({ id: n.dataset.elId, ...box(n) }))
        .filter((r) => r.w > 0 && r.h > 0)
      const chips = [...section.querySelectorAll('.bento-morph-ghost-exit')].map((n) => ({ ...box(n), o: Number(getComputedStyle(n).opacity) }))
      const frames = [...section.querySelectorAll('.bento-morph-box-exit')].map(box)
      const sym = host.querySelector('[data-sym]')
      const syms = Object.fromEntries([...host.querySelectorAll('[data-sym]')].map((n) => [n.dataset.sym, box(n)]))
      return { size: window.bento.doc.size, self, others, chips, frames, syms, hasSym: !!sym }
    })
    const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5
    const covers = (o, i) => o.x <= i.x + 0.5 && o.y <= i.y + 0.5 && o.x + o.w >= i.x + i.w - 0.5 && o.y + o.h >= i.y + i.h - 0.5

    await p.keyboard.press('ArrowRight')
    await p.waitForTimeout(150)
    ok(await where() === TO, 'presenting slide 6')
    await tick(0.02)
    const start = await measure()
    await tick(0.78) // about mid-morph of 1.6 s
    const mid = await measure()
    ok(!!mid && mid.hasSym, 'slide 6 shows the code block as tokens')
    if (!mid) throw new Error('nothing measured')
    ok(mid.chips.length > 0 && mid.frames.length > 0, `mid-morph, the removed tray is on screen (${mid.chips.length} chips, ${mid.frames.length} frames)`)
    const moved = mid.chips.some((c, i) => start.chips[i] && Math.hypot(c.x - start.chips[i].x, c.y - start.chips[i].y) > 20)
    if (fits) ok(moved, 'the chips have glided away from where the removed tokens stood')

    const neighbours = mid.others.filter((o) => !covers(o, mid.self))
    ok(neighbours.some((o) => o.id === 'sd-tile-c') && neighbours.some((o) => o.id === captionId), `the tile and the caption are measured as neighbours (${neighbours.map((o) => o.id).join(' ')})`)
    const W = mid.size.width, H = mid.size.height
    const inside = (r) => r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= W + 0.5 && r.y + r.h <= H + 0.5
    if (fits) {
      for (const [name, list] of [['chip', mid.chips], ['frame', mid.frames]]) {
        list.forEach((r, i) => {
          const hits = neighbours.filter((o) => overlap(r, o)).map((o) => o.id)
          ok(inside(r) && !hits.length && !overlap(r, mid.self), `tray ${name} ${i} at ${r.x.toFixed(0)},${r.y.toFixed(0)} ${r.w.toFixed(0)}x${r.h.toFixed(0)}: inside the slide, off the code and every neighbour${hits.length ? ` (hits ${hits.join(' ')})` : ''}`)
        })
      }
    } else {
      // no room anywhere: no tray. The removed tokens stay where they stood,
      // inside the code's own box, and fade out instead of landing on anyone.
      const stayed = mid.chips.every((c, i) => start.chips[i] && Math.hypot(c.x - start.chips[i].x, c.y - start.chips[i].y) < 1)
      // a frame is the run's box plus its 8 x 5 px padding, so it may stand that far out
      const framed = { x: mid.self.x - 9, y: mid.self.y - 6, w: mid.self.w + 18, h: mid.self.h + 12 }
      const within = mid.chips.every((r) => covers(mid.self, r)) &&
        mid.frames.every((r) => covers(framed, r)) &&
        [...mid.chips, ...mid.frames].every((r) => !neighbours.some((o) => overlap(r, o)))
      ok(!moved && stayed, 'no room for a tray: the removed tokens do not travel')
      ok(within, 'they and their frames stay inside the code\'s box, off every neighbour')
      ok(mid.chips.every((c, i) => c.o < start.chips[i].o - 0.3), `they fade where they stand (opacity ${start.chips[0]?.o.toFixed(2)} → ${mid.chips[0]?.o.toFixed(2)})`)
    }

    // positive control: the old rule (under the element, from its left edge)
    // with these same frames lands on a neighbour here
    let cx = mid.self.x
    const oldY = mid.self.y + mid.self.h + 8
    // (at the old tray's scale, 0.82, whatever size the frames are drawn at now)
    const k82 = fits ? 1 : 0.82
    const old = mid.frames.map((c) => { const r = { x: cx, y: oldY, w: c.w * k82, h: c.h * k82 }; cx += c.w * k82 + 6; return r })
    const oldHits = neighbours.filter((o) => old.some((r) => overlap(r, o))).map((o) => o.id)
    if (control) ok(oldHits.length > 0, `positive control: the old under-the-element tray would land on ${oldHits.join(' ') || 'nothing'}`)

    // 4b: the paths default. A token that travels is still away from rest at 1.0 s.
    await tick(1.0 - 0.8)
    const at1 = await measure()
    await tick(2.2)
    const rest = await measure()
    const far = Object.keys(rest.syms).filter((k) => at1.syms[k] && start.syms[k] &&
      Math.hypot(start.syms[k].x - rest.syms[k].x, start.syms[k].y - rest.syms[k].y) > 20)
    const still = far.filter((k) => Math.hypot(at1.syms[k].x - rest.syms[k].x, at1.syms[k].y - rest.syms[k].y) > 3)
    ok(far.length > 0, `tokens travel on this morph (${far.length})`)
    ok(still.length > 0, `at 1.0 s some travelling tokens are still on their way (${still.length}/${far.length}): longer than the deck's 0.65 s`)
    ok(rest.chips.length === 0 && rest.frames.length === 0, `by 3.2 s the tray is gone (${rest.chips.length} chips, ${rest.frames.length} frames)`)
    ok(!errors.length, `no page errors (${errors.join(' | ')})`)
    await p.close()
  }

  const caption = doc.slides[TO].elements.find((e) => e.type === 'text' && e.y > 540 && e.w > 600)
  ok(!!caption, 'slide 6 has its caption under the code')
  const captionId = caption?.id

  // 1. the starter deck as it ships, paths on
  await scenario('the starter deck, slide 5 to 6', structuredClone(doc), false, true)

  // 2. the same slide with its caption pulled up right under the code: the old
  //    under-the-element tray lands on it and on the tile (the positive
  //    control); above is the column label, beside is the formula and the
  //    slide edge, so there is room nowhere and the new rule draws no tray
  const tight = structuredClone(doc)
  const cap = tight.slides[TO].elements.find((e) => e.id === captionId)
  cap.y = 512
  await scenario('the caption right under the code', tight, true, false)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
