// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Large sheets stay usable — timed in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-perf-browser.mjs
//   PERF_REPORT=1 …   prints the timing table only, never fails on a budget
//
// The columnar engine is the reason dash can hold what Airtable caps and what
// Sheets recalculates slowly, so the paths a big workbook walks are timed in a
// real browser against the single-file build:
//   (a) a 200k-row dataset: boot to first painted cell;
//   (b) a grid of 50k filled rows x 10 columns, 10k of them formulas: boot;
//   (c) typing into the one cell those 10k formulas read: Enter to repaint;
//   (d) sort and filter of the 200k-row dataset from the column menu;
//   (e) scrolling the 200k-row dataset: frames per second;
//   (f) the reviewer's case — 20k rows in A beside a column that LOOKS blank
//       (formatted, no values), with the cursor in A1. `currentRegion` used to
//       rescan that whole column on every row it grew by: about 30 s to open.
//
// BUDGETS ARE GENEROUS ON PURPOSE. They are ten or more times what this
// machine measures, so a busy runner does not fail them, and they still catch
// the quadratic (f was ~30 s) and anything like it. The step runs alone
// (scripts/lib/test-tiers.mjs) because it times things a busy machine slows.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = process.env.DASH_SHELL || fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
const REPORT = !!process.env.PERF_REPORT
/** How long a boot may take before it counts as never (PERF_BOOT_LIMIT, ms). */
const BOOT_LIMIT = Number(process.env.PERF_BOOT_LIMIT ?? 120_000)

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const rows = []
const timed = (what, ms, budget) => {
  rows.push([what, ms])
  if (REPORT) { console.log(`  time  ${what}: ${ms.toFixed(0)} ms`); return }
  ok(ms <= budget, `${what}: ${ms.toFixed(0)} ms (budget ${budget} ms)`)
}

const colLetter = (c) => { let s = ''; c++; while (c) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = (c - 1 - m) / 26 | 0 } return s }

// A seeded generator, so every run times the same workbook.
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }

const shell = readFileSync(SHELL, 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'dash-perf-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

// the starter workbook's envelope (format, meta, theme), with its sheets replaced
const base = await (async () => {
  const ctx = await browser.newContext()
  await ctx.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const p = await ctx.newPage()
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  const d = await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await ctx.close()
  return d
})()

const build = (name, sheets) => {
  const d = structuredClone(base)
  // Its own docId and NO collab block: a rig must not reach the network, and
  // files sharing the starter's credentials would be one room on the relay.
  delete d.collab
  d.docId = `zq-perf-${name}`
  d.sheets = sheets
  for (const k of ['dashboards', 'stories', 'views', 'names', 'charts']) if (Array.isArray(d[k])) d[k] = []
  const json = JSON.stringify(d).replace(/</g, '\\u003c')
  const out = shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + json + '\n</scr' + 'ipt>')
  if (out === shell) throw new Error('splice failed')
  const f = join(dir, `${name}.bento.html`)
  writeFileSync(f, out)
  return f
}

/** Open a built file; the time is from navigation to the first painted cell. */
const open = async (file, ready = () => !!(window.bento?.doc && document.querySelector('.dg-cell'))) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const t0 = Date.now()
  try {
    await page.goto('file://' + file, { timeout: BOOT_LIMIT })
    await page.waitForFunction(ready, null, { timeout: BOOT_LIMIT, polling: 20 })
  } catch (e) {
    // a boot that never finishes is a measurement too: it is reported as the
    // limit and fails its budget, and the rows that needed the page are skipped
    console.log(`  info  ${file.split('/').pop()} did not boot within ${BOOT_LIMIT} ms (${String(e.message).split('\n')[0]})`)
    await ctx.close()
    return { ctx: null, page: null, errors: [], ms: BOOT_LIMIT, dead: true }
  }
  // a frame after the cell exists, so the time includes painting it
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const ms = Date.now() - t0
  return { ctx, page, errors, ms }
}

// ---- the 200k-row dataset
const N = 200_000
const big = (() => {
  const r = rng(7)
  const regions = ['North', 'South', 'East', 'West', 'Central']
  const id = [], amount = [], qty = [], idx = []
  for (let i = 0; i < N; i++) {
    id.push(i + 1)
    amount.push(Math.round(r() * 1e6) / 100)
    qty.push(Math.floor(r() * 500))
    idx.push(Math.floor(r() * regions.length))
  }
  return {
    id: 'sheet-big', name: 'Big', kind: 'table',
    rids: [[1, N]], nextRid: N + 1, steps: [],
    columns: [
      { id: 'c-id', name: 'Id', type: 'number' },
      { id: 'c-region', name: 'Region', type: 'text' },
      { id: 'c-amount', name: 'Amount', type: 'number' },
      { id: 'c-qty', name: 'Qty', type: 'number' },
    ],
    data: {
      'c-id': { enc: 'raw', v: id },
      'c-region': { enc: 'dict', dict: regions, idx },
      'c-amount': { enc: 'raw', v: amount },
      'c-qty': { enc: 'raw', v: qty },
    },
  }
})()

// ---- the formula grid: 50k rows x 10 columns; J1:J10000 read L1
const formulaGrid = (() => {
  const r = rng(11)
  const cells = {}
  const ROWS = 50_000
  for (let row = 1; row <= ROWS; row++) {
    for (let c = 0; c < 10; c++) {
      const k = colLetter(c) + row
      if (c === 9 && row <= 10_000) cells[k] = { f: `=$L$1+A${row}` }
      else cells[k] = { v: c === 1 ? `item ${row}` : Math.floor(r() * 1000) }
    }
  }
  cells.L1 = { v: 1 }
  return { id: 'sheet-grid', name: 'Grid', kind: 'canvas', cells }
})()

// ---- the reviewer's case: A1:A20000 beside a formatted, valueless column B
const blankBeside = (() => {
  const cells = {}
  for (let row = 1; row <= 20_000; row++) {
    cells['A' + row] = { v: row }
    cells['B' + row] = { bold: true }
  }
  return { id: 'sheet-beside', name: 'Beside', kind: 'canvas', cells }
})()

/**
 * Frames drawn in one second while the grid's scroller moves 400px a frame.
 * The grid paints on its scroll event, so each frame pays a real paint; a tab
 * that is hidden throttles rAF to nothing, so the state is reported with it.
 */
const scrollFps = (page) => page.evaluate(async () => {
  const cand = [...document.querySelectorAll('.dx-grid *')].filter((e) => e.scrollHeight > e.clientHeight + 1000)
  const sc = cand.sort((a, b) => b.scrollHeight - a.scrollHeight)[0]
  if (!sc) return { fps: 0, moved: 0, hidden: document.visibilityState }
  const start = sc.scrollTop
  let frames = 0
  const t0 = performance.now()
  await new Promise((done) => {
    const step = () => {
      frames++
      sc.scrollTop += 400
      sc.dispatchEvent(new Event('scroll'))
      if (performance.now() - t0 < 1000) requestAnimationFrame(step); else done()
    }
    requestAnimationFrame(step)
  })
  const fps = frames * 1000 / (performance.now() - t0)
  sc.scrollTop = start
  sc.dispatchEvent(new Event('scroll'))
  return { fps, moved: frames * 400, hidden: document.visibilityState }
})

const visible = (page) => page.evaluate(() =>
  [...document.querySelectorAll('.dg-row[data-rid] .dg-cell')].filter((e) => e.getBoundingClientRect().height > 0).length)

try {
  // (a) boot + first paint, 200k rows
  {
    const f = build('big', [big])
    const { ctx, page, errors, ms, dead } = await open(f)
    timed('(a) 200k-row dataset: boot to first painted cell', ms, 30_000)
    if (!dead) {
    ok(errors.length === 0, `(a) no page errors (${errors.join('; ')})`)
    ok(await visible(page) > 10, '(a) rows are on screen')

    // (d) sort from the column menu, then filter
    const sortMs = await (async () => {
      await page.locator('.dg-filter[data-filter="c-amount"]').first().click()
      await page.locator('.dfx button[data-a="desc"]').waitFor()
      const t0 = Date.now()
      await page.locator('.dfx button[data-a="desc"]').click()
      await page.waitForFunction(() => document.querySelector('[aria-sort="descending"]'), null, { timeout: 120_000 })
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      return Date.now() - t0
    })()
    timed('(d) sort 200k rows (column menu, Z → A)', sortMs, 20_000)
    const firstAmounts = await page.evaluate(() => [...document.querySelectorAll('.dg-row[data-rid] .dg-cell[data-col="c-amount"]')]
      .slice(0, 5).map((e) => Number(e.textContent.replace(/[^0-9.\-]/g, ''))))
    ok(firstAmounts.length >= 3 && firstAmounts.every((v, i) => i === 0 || v <= firstAmounts[i - 1]),
      `(d) the sorted column descends (${firstAmounts.join(', ')})`)

    const filterMs = await (async () => {
      await page.keyboard.press('Escape')
      await page.locator('.dg-filter[data-filter="c-qty"]').first().click()
      await page.locator('.dfx .dfx-op').waitFor()
      await page.locator('.dfx .dfx-op').selectOption('>')
      await page.locator('.dfx .dfx-a').fill('250')
      const t0 = Date.now()
      await page.locator('.dfx button[data-a="apply"]').click()
      await page.waitForFunction(() => [...document.querySelectorAll('.dg-row[data-rid] .dg-cell[data-col="c-qty"]')].slice(0, 5).every((e) => Number(e.textContent.replace(/[^0-9.-]/g, '')) > 250), null, { timeout: 120_000, polling: 10 })
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      return Date.now() - t0
    })()
    timed('(d) filter 200k rows (column menu, Qty > 250)', filterMs, 20_000)
    const qtys = await page.evaluate(() => [...document.querySelectorAll('.dg-row[data-rid] .dg-cell[data-col="c-qty"]')]
      .slice(0, 10).map((e) => Number(e.textContent.replace(/[^0-9.\-]/g, ''))))
    ok(qtys.length >= 3 && qtys.every((v) => v > 250), `(d) every row left has Qty > 250 (${qtys.join(', ')})`)

    // (e) scroll: frames drawn while the grid's scroller moves for one second
    const fps = await scrollFps(page)
    rows.push(['(e) scroll 200k rows: frames per second', fps.fps])
    console.log(`  info  (e) scrolling: ${fps.fps.toFixed(1)} fps, ${fps.moved}px travelled (tab ${fps.hidden})`)
    if (!REPORT) ok(fps.moved > 0 && fps.fps >= 10, `(e) scrolling 200k rows keeps at least 10 fps (${fps.fps.toFixed(1)})`)
    await ctx.close()
    }
  }

  // (b) + (c) the formula grid
  {
    const f = build('grid', [formulaGrid])
    const { ctx, page, errors, ms, dead } = await open(f)
    timed('(b) 50k x 10 grid, 10k formulas: boot to first painted cell', ms, 40_000)
    if (!dead) {
    ok(errors.length === 0, `(b) no page errors (${errors.join('; ')})`)
    // also the block-detection label: the whole 50k x 10 block, from A1
    ok(/A1:J50000/.test(await page.evaluate(() => document.querySelector('.dx-bridge')?.textContent ?? '')),
      '(b) the label offers the whole block, A1:J50000')
    // (g) scroll the spreadsheet: every scroll event paints, and the paint
    // asked "is this sheet empty?" by listing all 500k keys
    const gfps = await scrollFps(page)
    rows.push(['(g) scroll the 50k x 10 grid: frames per second', gfps.fps])
    console.log(`  info  (g) scrolling: ${gfps.fps.toFixed(1)} fps (tab ${gfps.hidden})`)
    if (!REPORT) ok(gfps.fps >= 5, `(g) scrolling a 500k-cell spreadsheet keeps at least 5 fps (${gfps.fps.toFixed(1)})`)
    await page.waitForTimeout(200)
    // type into L1, which every one of the 10k formulas reads
    const onScreen = await page.locator('.dg-cell[data-key="L1"]').count() === 1
    ok(onScreen, '(c) L1 is on screen')
    if (onScreen) {
      await page.locator('.dg-cell[data-key="L1"]').click()
      await page.keyboard.type('5')
      const t0 = Date.now()
      await page.keyboard.press('Enter')
      // J1 = $L$1 + A1 repainted with the new L1, and the bar's label settled
      await page.waitForFunction(() => {
        const j = document.querySelector('.dg-cell[data-key="J1"]')?.textContent?.trim().replace(/,/g, '')
        const s = window.bento.doc.sheets[0].cells
        return Number(s.L1?.v) === 5 && j !== undefined && j !== '' && Number(j) === 5 + Number(s.A1.v)
      }, null, { timeout: 120_000, polling: 10 })
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      timed('(c) type into the cell 10k formulas read: Enter to repaint', Date.now() - t0, 20_000)
    }
    await ctx.close()
    }
  }

  // (f) the reviewer's case
  {
    const f = build('beside', [blankBeside])
    const { ctx, errors, ms } = await open(f, () => !!(window.bento?.doc && document.querySelector('.dg-cell') &&
      /A1:A20000/.test(document.querySelector('.dx-bridge')?.textContent ?? '')))
    timed('(f) 20k rows beside a formatted blank column: boot to "Make A1:A20000 a dataset"', ms, 20_000)
    ok(errors.length === 0, `(f) no page errors (${errors.join('; ')})`)
    await ctx?.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log('\n| path | ms (fps for e) |\n|---|---|')
for (const [w, v] of rows) console.log(`| ${w} | ${v.toFixed(0)} |`)
console.log(`\n${checks - failures}/${checks} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
