// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// =SPARKLINE(...) draws in the cell — in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-sparkline-browser.mjs
//
// node scripts/test-dash-sparkline.ts holds the option parsing, the maths and
// the colour allowlist. This proves the real grid DRAWS it, measured rather
// than read back (CLAUDE.md: a style you wrote is not a measurement):
//   1. typed into the starter's spreadsheet, =SPARKLINE(A1:A10) is an <svg>
//      whose line, by getBoundingClientRect, spans the cell's width and stays
//      inside its height, and the cell prints no text;
//   2. {"charttype","column";"color","red"} draws ten <rect>s, painted red;
//   3. a file whose sparkline colours are hostile (a quote that would end an
//      attribute, a url() that would fetch, a var()) still draws, in the
//      theme's colour: no handler attribute anywhere, nothing runs on hover,
//      nothing is fetched;
//   4. a sheet of 1000 sparklines scrolls with each repaint costing a few ms
//      more than the same sheet with a SUM in each of those cells.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = process.env.DASH_SHELL || fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'dash-spark-'))
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})

/** A context that may not reach the network, recording what tried. */
async function offline() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const fetched = []
  await ctx.routeWebSocket(/.*/, (ws) => { fetched.push('WS ' + ws.url()); ws.close() })
  await ctx.route('**/*', (route) => {
    const u = route.request().url()
    if (/^(file|data|blob):/.test(u)) return route.continue()
    fetched.push(u); return route.abort()
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  return { ctx, page, fetched, errors }
}

const cellSel = (r, c) => `.dg-sizer .dg-row[data-row="${r}"] .dg-cell[data-ci="${c}"]`

/** What a sparkline cell drew, measured. */
const measure = (page, r, c) => page.$eval(cellSel(r, c), (cell) => {
  const cb = cell.getBoundingClientRect()
  const svg = cell.querySelector('svg')
  const path = svg?.querySelector('path')
  const pb = path?.getBoundingClientRect()
  const rects = svg ? [...svg.querySelectorAll('rect')] : []
  return {
    cell: { x: cb.x, y: cb.y, w: cb.width, h: cb.height },
    text: cell.querySelector('.dg-v')?.textContent ?? null,
    svg: !!svg,
    ns: svg?.namespaceURI ?? null,
    path: pb ? { x: pb.x, y: pb.y, w: pb.width, h: pb.height } : null,
    stroke: path ? getComputedStyle(path).stroke : null,
    rects: rects.map((e) => { const b = e.getBoundingClientRect(); return { w: b.width, h: b.height, fill: getComputedStyle(e).fill } }),
  }
})

let starter
try {
  // ---- 1 & 2: typed into the starter's spreadsheet ---------------------------
  {
    const { ctx, page, errors } = await offline()
    await page.goto('file://' + SHELL)
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
    starter = await page.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
    await page.click('.dx-tab[data-sheet="sheet-scratch"]')
    await page.waitForSelector('.dg-canvas .dg-sizer .dg-row')
    await page.click(cellSel(0, 0))
    for (const n of [3, 7, 1, 9, 4, 6, 2, 8, 5, 10]) { await page.keyboard.type(String(n)); await page.keyboard.press('Enter') }
    await page.click(cellSel(0, 1))
    await page.keyboard.type('=SPARKLINE(A1:A10)')
    await page.keyboard.press('Enter')
    await page.click(cellSel(0, 2))
    await page.keyboard.type('=SPARKLINE(A1:A10,{"charttype","column";"color","red"})')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    const stored = await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 'sheet-scratch').cells)
    ok(stored.B1?.f === '=SPARKLINE(A1:A10)', `the formula is stored as typed (${JSON.stringify(stored.B1)})`)
    ok(stored.C1?.f === '=SPARKLINE(A1:A10,{"charttype","column";"color","red"})', 'and so is the array-constant form (entry accepted it)')

    const line = await measure(page, 0, 1)
    ok(line.svg && line.ns === 'http://www.w3.org/2000/svg', 'B1 holds an <svg> in the SVG namespace')
    ok(line.text === '', `and prints no text (${JSON.stringify(line.text)})`)
    ok(!!line.path && line.path.w >= line.cell.w - 12 && line.path.w <= line.cell.w,
      `the line spans the cell's width: ${line.path?.w.toFixed(1)}px of a ${line.cell.w.toFixed(1)}px cell`)
    ok(!!line.path && line.path.x >= line.cell.x && line.path.x + line.path.w <= line.cell.x + line.cell.w + 0.5,
      'and starts and ends inside it')
    ok(!!line.path && line.path.h > line.cell.h / 2 && line.path.y >= line.cell.y && line.path.y + line.path.h <= line.cell.y + line.cell.h + 0.5,
      `it uses the cell's height without leaving it (${line.path?.h.toFixed(1)}px of ${line.cell.h.toFixed(1)}px)`)
    ok(!!line.stroke && line.stroke !== 'none' && line.stroke !== 'rgba(0, 0, 0, 0)', `the line is stroked in the theme colour (${line.stroke})`)

    const col = await measure(page, 0, 2)
    ok(col.rects.length === 10, `the column type draws ten <rect>s (${col.rects.length})`)
    ok(col.rects.length > 0 && col.rects.every((r) => r.fill === 'rgb(255, 0, 0)'), `painted red (${[...new Set(col.rects.map((r) => r.fill))].join(' | ')})`)
    ok(col.rects.length > 0 && col.rects.every((r) => r.w > 2 && r.h > 0), 'every column has width and height on screen')
    const tallest = col.rects.reduce((a, r) => Math.max(a, r.h), 0)
    ok(col.rects.length === 10 && Math.abs(col.rects[9].h - tallest) < 0.5 && col.rects[2].h < tallest / 5,
      `heights follow the values: 10 is the tallest, 1 is a tenth of it (${col.rects[2]?.h.toFixed(1)} / ${tallest.toFixed(1)})`)

    // a value change redraws
    await page.click(cellSel(2, 0))
    await page.keyboard.type('100'); await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    const after = await measure(page, 0, 2)
    const tall2 = after.rects.reduce((a, r) => Math.max(a, r.h), 0)
    ok(after.rects.length === 10 && Math.abs(after.rects[2].h - tall2) < 0.5, 'changing A3 to 100 redraws: its column is now the tallest')
    // a reader of the cell sees a blank
    await page.click(cellSel(0, 3))
    await page.keyboard.type('=B1+1'); await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    const d1 = await page.$eval(cellSel(0, 3), (e) => e.textContent.trim())
    ok(d1 === '1', `=B1+1 beside a sparkline reads it as blank: ${d1}`)
    ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
    await ctx.close()
  }

  // ---- 3 & 4: files spliced with hostile colours and a thousand sparklines ----
  const shell = readFileSync(SHELL, 'utf8')
  const write = (name, cells) => {
    const d = structuredClone(starter)
    delete d.collab
    d.docId = `zq-spark-${name}`
    const sc = d.sheets.find((s) => s.id === 'sheet-scratch')
    sc.cells = cells
    const json = JSON.stringify(d).replace(/</g, '\\u003c')
    const out = shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + json + '\n</scr' + 'ipt>')
    if (out === shell) throw new Error('splice failed')
    const f = join(dir, `${name}.bento.html`)
    writeFileSync(f, out)
    return f
  }
  const MARK = 'window.__zqRan=(window.__zqRan||0)+1'
  const q = (s) => s.replace(/"/g, '""')
  const hostile = {
    quote: `red" onload="${MARK}`,
    single: `red' onmouseover='${MARK}`,
    fetch: 'url(http://127.0.0.1:9/zq-spark)',
    decl: 'red;background:url(http://127.0.0.1:9/zq-decl)',
    tag: `red"><img src=x onerror="${MARK}">`,
    var: 'var(--accent)',
  }
  {
    const cells = {}
    for (let r = 1; r <= 5; r++) cells[`A${r}`] = { v: r * 3 % 7 }
    let row = 1
    for (const colour of Object.values(hostile)) {
      cells[`B${row}`] = { f: `=SPARKLINE(A1:A5,{"color","${q(colour)}"})` }
      cells[`C${row}`] = { f: `=SPARKLINE(A1:A5,{"charttype","column";"color","${q(colour)}";"negcolor","${q(colour)}";"highcolor","${q(colour)}"})` }
      row++
    }
    const { ctx, page, fetched, errors } = await offline()
    await page.goto('file://' + write('hostile', cells))
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
    await page.click('.dx-tab[data-sheet="sheet-scratch"]')
    await page.waitForSelector('.dg-canvas .dg-sizer .dg-row')
    await page.waitForTimeout(200)
    const n = Object.keys(hostile).length
    const drawn = []
    for (let r = 0; r < n; r++) drawn.push(await measure(page, r, 1), await measure(page, r, 2))
    ok(drawn.every((d) => d.svg), `every hostile-colour sparkline still draws (${drawn.filter((d) => d.svg).length}/${drawn.length})`)
    ok(drawn.filter((d, i) => i % 2 === 0).every((d) => d.path && d.path.w > 20), 'the lines are there, full width')
    ok(drawn.filter((d, i) => i % 2 === 1).every((d) => d.rects.length === 5), 'and the columns, five each')
    const themeStroke = drawn[0].stroke
    ok(drawn.filter((d, i) => i % 2 === 0).every((d) => d.stroke === themeStroke && d.stroke !== 'rgb(255, 0, 0)'),
      `in the theme's colour, not the "red" smuggled in front (${themeStroke})`)
    const handlers = await page.evaluate(() => [...document.querySelectorAll('*')]
      .filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length)
    ok(handlers === 0, `no element anywhere has a handler attribute (${handlers})`)
    const leaked = await page.evaluate(() => [...document.querySelectorAll('.dg-spark, .dg-spark *')]
      .some((e) => [...e.attributes].some((a) => /url\(|var\(|onload|onerror|onmouseover/i.test(a.value)) ||
        /url\(|var\(/i.test(e.getAttribute('style') || '')))
    ok(!leaked, 'no part of a hostile value reached an attribute or a style of the drawing')
    for (const d of drawn) { await page.mouse.move(d.cell.x + d.cell.w / 2, d.cell.y + d.cell.h / 2); await page.waitForTimeout(15) }
    await page.waitForTimeout(150)
    const ran = await page.evaluate(() => window.__zqRan ?? 0)
    ok(ran === 0, `nothing ran on hover (${ran})`)
    ok(!fetched.some((u) => /zq-/.test(u)), `nothing was fetched (${fetched.filter((u) => /zq-/.test(u)).join(', ')})`)
    ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
    await ctx.close()
  }

  // The same sheet twice: once with a SUM where each sparkline is, once with
  // the sparkline. What the sparklines COST is the difference, and the grid's
  // own repaint (which they do not change) is the baseline it is measured on.
  const thousand = async (name, fn) => {
    const cells = {}
    for (let r = 1; r <= 1000; r++) {
      for (let c = 0; c < 6; c++) cells[`${String.fromCharCode(65 + c)}${r}`] = { v: (r * 7 + c * 13) % 23 - 5 }
      cells[`G${r}`] = { f: fn(r) }
    }
    const { ctx, page, errors } = await offline()
    await page.goto('file://' + write(name, cells))
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
    const visible = await page.evaluate(() => document.visibilityState)
    await page.click('.dx-tab[data-sheet="sheet-scratch"]')
    await page.waitForSelector('.dg-canvas .dg-sizer .dg-row')
    await page.waitForTimeout(300)
    const shown = await page.$$eval('.dg-cell[data-spark] svg', (e) => e.length)
    // Each repaint is synchronous on the scroll event, so time the handler.
    // Warm once (first paints build the cache), then 60 steps.
    const times = await page.evaluate(() => {
      const sc = document.querySelector('.dg-scroll')
      const out = []
      for (let i = 0; i < 80; i++) {
        sc.scrollTop = (i % 40) * 280 + 140
        const t0 = performance.now()
        sc.dispatchEvent(new Event('scroll'))
        if (i >= 20) out.push(performance.now() - t0)
      }
      return out.sort((a, b) => a - b)
    })
    const deep = await page.$$eval('.dg-cell[data-spark] svg', (e) => e.length)
    const rowAt = await page.$eval('.dg-sizer .dg-row[data-row]', (e) => Number(e.dataset.row))
    await ctx.close()
    return { shown, deep, rowAt, median: times[30], p90: times[54], visible, errors }
  }
  {
    const kind = (r) => (r % 3 === 0 ? ',{"charttype","column"}' : r % 3 === 1 ? '' : ',{"charttype","winloss"}')
    const base = await thousand('sums', (r) => `=SUM(A${r}:F${r})`)
    const spark = await thousand('sparks', (r) => `=SPARKLINE(A${r}:F${r}${kind(r)})`)
    ok(base.shown === 0 && spark.shown > 10, `a screenful of the 1000 sparklines is drawn (${spark.shown})`)
    ok(spark.deep > 10 && spark.rowAt > 200, `and still drawn ${spark.rowAt} rows down (${spark.deep} on screen)`)
    ok(spark.median - base.median < 8,
      `scrolling: a repaint costs ${spark.median.toFixed(1)} ms with sparklines against ${base.median.toFixed(1)} ms with SUMs ` +
      `(median; p90 ${spark.p90.toFixed(1)} / ${base.p90.toFixed(1)}; page ${spark.visible}) — under 8 ms more`)
    ok(spark.median < 50, `and under 50 ms outright (${spark.median.toFixed(1)} ms)`)
    ok(spark.errors.length === 0 && base.errors.length === 0, `no page errors (${[...spark.errors, ...base.errors].join('; ')})`)
  }

  // ---- 5: a very long series (review finding) ---------------------------------
  // `Math.min(...values)` overflowed the stack past ~125k values and threw out
  // of the grid's paint. Measured: the line still spans the cell, and the cell
  // beside it (painted after it) still prints. A1 is left EMPTY: the sheet
  // opens with A1 selected, and the "Make … a dataset" button's
  // currentRegion() is quadratic over a long block beside a blank-looking
  // column (pre-existing, promote.ts; it is the same with `=""` in B1), which
  // would time this row out for a reason that is not the sparkline's.
  {
    const N = 200_000
    const cells = {}
    for (let r = 2; r <= N + 1; r++) cells[`A${r}`] = { v: (r * 37) % 101 }
    cells.B1 = { f: `=SPARKLINE(A2:A${N + 1})` }
    cells.C1 = { f: '=1+1' }
    const { ctx, page, errors } = await offline()
    await page.goto('file://' + write('long', cells))
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'), null, { timeout: 60_000 })
    await page.click('.dx-tab[data-sheet="sheet-scratch"]', { timeout: 60_000 })
    await page.waitForSelector('.dg-canvas .dg-sizer .dg-row', { timeout: 60_000 })
    await page.waitForTimeout(300)
    const long = await measure(page, 0, 1)
    ok(!!long.path && long.path.w >= long.cell.w - 12 && long.path.w <= long.cell.w,
      `=SPARKLINE(A2:A${N + 1}) draws a line across its cell: ${long.path?.w.toFixed(1)}px of ${long.cell.w.toFixed(1)}px`)
    const d = await page.$eval(cellSel(0, 1), (c) => c.querySelector('path')?.getAttribute('d')?.length ?? 0)
    ok(d > 0 && d < 20_000, `and its path is sized by the cell, not the series (${d} characters)`)
    const c1 = await page.$eval(cellSel(0, 2), (e) => e.textContent.trim())
    ok(c1 === '2', `the paint finished: C1 beside it prints ${JSON.stringify(c1)}`)
    ok(errors.length === 0, `no page errors (${errors.join('; ').slice(0, 200)})`)
    await ctx.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILURE(S)`); process.exit(1) }
console.log('dash sparkline (browser): all checks passed')
