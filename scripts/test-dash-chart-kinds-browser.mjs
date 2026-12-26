// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Area, donut, combo and a secondary axis — made from a selection in the
// packaged document and MEASURED in the SVG the kernel draws, not read back
// from the option dash handed it.
//
//   npm run build:single --prefix dash && node scripts/test-dash-chart-kinds-browser.mjs
//   (PLAYWRIGHT_MODULE / CHROME_PATH as the other dash browser rigs take them;
//    DASH_SHELL=<path> points it at another build, how the red-on-base run was taken)
//
// Rows, on the starter workbook (Value and Probability selected, by Region):
//   1. Area: a filled path with real height under the line (after "Draw a line
//      anyway" — an area over Region is a line's claim and is refused alike).
//   2. Donut: the centre of the ring is in NO slice, and the inner radius,
//      walked out from the centre until a slice contains the point, is > 0;
//      the Pie measured the same way has its centre inside a slice.
//   3. Combo: Value as columns (rects in its colour) and Probability as a line
//      (a stroked path in its colour), the per-series pickers in the editor.
//   4. Secondary axis: ticking it for Probability draws a right-hand axis of %
//      labels beyond the plot's right edge; ⌘Z takes it back.
//   5. The chart type survives a save and reopen of the file.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = process.env.DASH_SHELL
  ? pathToFileURL(process.env.DASH_SHELL).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const tmp = mkdtempSync(join(tmpdir(), 'dash-chartkinds-'))

async function section(name, fn) {
  try { await fn() } catch (e) { ok(false, `${name}: the section could not run — ${String(e.message).split('\n')[0]}`) }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []

async function open(url = SHELL) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  p.setDefaultTimeout(5000)
  p.on('dialog', (d) => d.dismiss())
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await p.waitForTimeout(250)
  return p
}

const VALUE = '#f7a600'   // dash's palette, first series
const PROB = '#5b8def'    // second series

/** What the kernel painted, by series colour. Transparent hit bands are rects
 *  too, so a bar is a rect IN a series colour. */
const shapes = (p) => p.evaluate(({ VALUE, PROB }) => {
  const svg = document.querySelector('.dx-chart-body svg')
  if (!svg) return null
  const lc = (e, a) => (e.getAttribute(a) || '').toLowerCase()
  // a bar carries its category (`__cat`, the tooltip's hook); the legend's
  // swatch is a rect in the same colour and does not
  const rects = [...svg.querySelectorAll('rect')].filter((r) => r.__cat !== undefined)
  const paths = [...svg.querySelectorAll('path')]
  const box = (e) => e.getBoundingClientRect()
  return {
    valueBars: rects.filter((r) => lc(r, 'fill') === VALUE && box(r).height > 0).length,
    probBars: rects.filter((r) => lc(r, 'fill') === PROB && box(r).height > 0).length,
    valueLines: paths.filter((x) => lc(x, 'fill') === 'none' && lc(x, 'stroke') === VALUE).length,
    probLines: paths.filter((x) => lc(x, 'fill') === 'none' && lc(x, 'stroke') === PROB).length,
    // a filled area: a path with a series fill and real height on screen
    // (Probability shares Value's £ axis here, so its area is a thin sliver:
    // counted by width, measured by height only for Value.)
    areas: paths.filter((x) => [VALUE, PROB].includes(lc(x, 'fill')) && box(x).width > 100)
      .map((x) => ({ c: lc(x, 'fill'), h: Math.round(box(x).height) })),
    note: [...document.querySelectorAll('.dx-chart-note')].map((n) => n.textContent).join(' '),
  }
}, { VALUE, PROB })

/** The pie's geometry, measured: the centre of the slices' union box, whether
 *  that centre is inside any slice, and the first radius (walking out along
 *  four rays) at which a slice contains the point. */
const ring = (p) => p.evaluate(() => {
  const svg = document.querySelector('.dx-chart-body svg')
  const slices = [...svg.querySelectorAll('path')].filter((x) => {
    const f = (x.getAttribute('fill') || '').toLowerCase()
    return f && f !== 'none' && f !== 'transparent' && /A /.test(x.getAttribute('d') || '')
  })
  if (!slices.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const s of slices) {
    const b = s.getBBox()
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height)
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.min(x1 - x0, y1 - y0) / 2
  const pt = svg.createSVGPoint()
  const hit = (x, y) => { pt.x = x; pt.y = y; return slices.some((s) => s.isPointInFill(pt)) }
  const inner = []
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    let r = 0
    while (r < R && !hit(cx + dx * r, cy + dy * r)) r += 0.5
    inner.push(r)
  }
  return { slices: slices.length, R: Math.round(R), centreFilled: hit(cx, cy), inner: Math.min(...inner) }
})

/** Labels to the RIGHT of the plot: the kernel puts the second axis' labels at
 *  the grid's right edge + 8, anchored start. The plot's right edge is the end
 *  of the longest gridline. */
const rightAxis = (p) => p.evaluate(() => {
  const svg = document.querySelector('.dx-chart-body svg')
  const lines = [...svg.querySelectorAll('line')]
  const right = Math.max(...lines.map((l) => l.getBoundingClientRect().right))
  return [...svg.querySelectorAll('text')]
    .filter((t) => t.getAttribute('text-anchor') === 'start' && t.getBoundingClientRect().left > right)
    .map((t) => t.textContent)
})

try {
  let saved = null
  await section('make', async () => {
    console.log('\nchart from a selection: Value and Probability, by Region')
    const c = await open()
    await c.locator('.dg-cell', { hasText: /^£12,400$/ }).first().click()
    const prob = c.locator('.dg-cell', { hasText: /^\d+%$/ }).first()
    await prob.click({ modifiers: ['Shift'] })
    await c.waitForTimeout(100)
    await c.locator('[data-act="chart"]').click()
    await c.waitForTimeout(400)
    let chart = await c.evaluate(() => window.bento.doc.chart)
    ok(JSON.stringify(chart?.binding?.series) === '["value","prob"]' && chart.binding.x === 'region',
      `the chart is of the selection (${JSON.stringify(chart?.binding)})`)
    const opts = await c.locator('.dce-type option').evaluateAll((os) => os.map((o) => o.value))
    ok(['area', 'donut', 'combo'].every((k) => opts.includes(k)), `the Type picker offers Area, Donut and Combo (${opts.join(', ')})`)

    console.log('\narea')
    await c.locator('.dce-type').selectOption('area')
    await c.waitForTimeout(300)
    let sh = await shapes(c)
    chart = await c.evaluate(() => window.bento.doc.chart)
    ok(chart.binding.kind === 'line' && chart.binding.variant === 'area',
      `stored as kind "line" + variant "area", which an older build draws as a line (${chart.binding.kind}/${chart.binding.variant})`)
    ok(sh.areas.length === 0 && sh.valueBars === 3 && /Draw a line anyway/.test(sh.note),
      `over Region the area is refused like a line: columns and the offer (${sh.valueBars} bars, ${sh.areas.length} areas)`)
    await c.locator('.dx-chart-note button', { hasText: 'Draw a line anyway' }).click()
    await c.waitForTimeout(300)
    sh = await shapes(c)
    const valueArea = sh.areas.find((a) => a.c === VALUE)
    ok(sh.areas.length === 2 && valueArea && valueArea.h > 50 && sh.valueLines === 1 && sh.probLines === 1 && sh.valueBars === 0,
      `asked, each series is a line with a FILLED path under it (areas ${JSON.stringify(sh.areas)})`)

    console.log('\npie and donut, measured from the SVG')
    await c.locator('.dce-type').selectOption('pie')
    await c.waitForTimeout(300)
    const pie = await ring(c)
    ok(pie && pie.centreFilled && pie.inner === 0, `pie: the centre is inside a slice (${JSON.stringify(pie)})`)
    await c.locator('.dce-type').selectOption('donut')
    await c.waitForTimeout(300)
    const donut = await ring(c)
    chart = await c.evaluate(() => window.bento.doc.chart)
    ok(chart.binding.kind === 'pie' && chart.binding.variant === 'donut', 'donut is stored as kind "pie" + variant "donut"')
    ok(donut && !donut.centreFilled && donut.inner > 0.5 * donut.R,
      `donut: a hole — the centre is in no slice and the inner radius is ${donut?.inner}px of ${donut?.R}px`)

    console.log('\ncombo')
    await c.locator('.dce-type').selectOption('combo')
    await c.waitForTimeout(300)
    ok(await c.locator('.dce-combo').count() === 2, 'the editor offers a type and a secondary-axis box per series')
    const picks = await c.locator('.dce-combo .dce-plot').evaluateAll((s) => s.map((x) => x.value))
    ok(JSON.stringify(picks) === '["bar","line"]', `Excel's default: first series columns, the rest lines (${picks.join(', ')})`)
    sh = await shapes(c)
    if (/Draw a line anyway/.test(sh.note)) {
      await c.locator('.dx-chart-note button', { hasText: 'Draw a line anyway' }).click()
      await c.waitForTimeout(300)
      sh = await shapes(c)
    }
    ok(sh.valueBars === 3 && sh.probLines === 1 && sh.probBars === 0,
      `combo draws Value as 3 columns and Probability as a line (${sh.valueBars} rects, ${sh.probLines} line)`)
    ok((await rightAxis(c)).length === 0, 'secondary axis is off by default: nothing right of the plot')

    console.log('\nsecondary axis')
    await c.locator('.dce-combo[data-col="prob"] input[type="checkbox"]').check()
    await c.waitForTimeout(300)
    chart = await c.evaluate(() => window.bento.doc.chart)
    const labels = await rightAxis(c)
    ok(JSON.stringify(chart.binding.secondary) === '["prob"]', 'ticked: Probability is on the secondary axis in the file')
    ok(labels.length >= 3 && labels.every((s) => /%$/.test(s)),
      `a right-hand axis is drawn, in % (${labels.join(', ')})`)
    const left = await c.evaluate(() => [...document.querySelectorAll('.dx-chart-body svg text')]
      .filter((t) => t.getAttribute('text-anchor') === 'end').map((t) => t.textContent))
    ok(left.some((s) => /^£/.test(s)), `the left axis keeps Value's £ (${left.slice(0, 3).join(', ')})`)
    await c.locator('.dx-chart-body').click({ position: { x: 20, y: 20 } })
    await c.keyboard.press(`${MOD}+z`)
    await c.waitForTimeout(300)
    chart = await c.evaluate(() => window.bento.doc.chart)
    ok(!chart.binding.secondary && (await rightAxis(c)).length === 0, '⌘Z takes the secondary axis back, on screen and in the file')
    await c.keyboard.press(`${MOD}+Shift+z`)
    await c.waitForTimeout(300)
    ok((await rightAxis(c)).length >= 3, 'and redo puts it back')

    await c.locator('.dce-combo[data-col="value"] .dce-plot').selectOption('line')
    await c.waitForTimeout(300)
    sh = await shapes(c)
    ok(sh.valueBars === 0 && sh.valueLines === 1, 'a series switched to Line in the combo is drawn as a line')
    await c.locator('.dce-combo[data-col="value"] .dce-plot').selectOption('bar')
    await c.waitForTimeout(300)

    saved = await c.evaluate(() => window.bento.serialize ? window.bento.serialize() : null)
    if (!saved) {
      const [dl] = await Promise.all([c.waitForEvent('download'), c.keyboard.press(`${MOD}+s`)])
      const path = join(tmp, 'saved.bento.html')
      await dl.saveAs(path)
      saved = path
    } else {
      const path = join(tmp, 'saved.bento.html')
      writeFileSync(path, saved)
      saved = path
    }
    await c.context().close()
  })

  await section('reopen', async () => {
    console.log('\nsave and reopen')
    if (!saved) throw new Error('nothing was saved')
    const r = await open(pathToFileURL(saved).href)
    await r.waitForTimeout(400)
    const chart = await r.evaluate(() => window.bento.doc.chart)
    ok(chart?.binding?.variant === 'combo' && JSON.stringify(chart.binding.secondary) === '["prob"]',
      `the combo and its secondary axis survive the file (${JSON.stringify(chart?.binding)})`)
    ok((await rightAxis(r)).length >= 3, 'and draw their right-hand axis on reopening')
    await r.context().close()
  })

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
