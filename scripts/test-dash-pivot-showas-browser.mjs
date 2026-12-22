// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Pivot Show Values As and date grouping, driven through the field editor of
// the packaged document.
//
//   npm run build:single --prefix dash && node scripts/test-dash-pivot-showas-browser.mjs
//   (PLAYWRIGHT_MODULE / CHROME_PATH as the other dash browser rigs take them)
//
// The numbers themselves are held to hand-computed Excel answers in
// test-dash-pivot-showas.ts; this rig proves the EDITOR reaches them:
//   1. "Show values as" → % of grand total, picked in the Values chip, makes
//      every region a percentage, and the shown cells add up to 100.00%, with
//      the grand total printed as 100.00%.
//   2. ⌘Z takes it back to the plain sums in ONE step; ⇧⌘Z puts it back.
//   3. A date field in Rows, grouped by ticking Years and Quarters, lists
//      Qtr1..Qtr4 under each of 2025 and 2026 — chronologically, although the
//      rows are not in date order — captioned "Years · Date".
//   4. Sort largest first and Top 2 on a row field, from the chip.
//   5. ⧉ shows the value again beside itself (plain next to %); changing the
//      aggregate the sort and Top N rank by carries them, a "by" menu picks the
//      value, and removing it clears them — undoably.
//   6. Everything survives a save and a reopen of the file.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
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
const tmp = mkdtempSync(join(tmpdir(), 'dash-pivot-showas-'))

async function section(name, fn) {
  try { await fn() } catch (e) { ok(false, `${name}: the section could not run — ${String(e.message).split('\n')[0]}`) }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []

async function open(url = SHELL) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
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

// Region totals North 50 · South 30 · East 20 = 100, so the shares are round.
// Dates span every quarter of 2025 and 2026, and are NOT in date order.
const ROWS = [
  ['North', '2025-02-10', 10], ['South', '2025-05-03', 10], ['East', '2025-08-20', 10],
  ['North', '2025-11-30', 10], ['South', '2026-01-15', 10], ['North', '2026-04-01', 20],
  ['East', '2026-07-07', 10], ['South', '2026-12-31', 10], ['North', '2025-01-05', 10],
]

const pivotSpec = (p) => p.evaluate(() => {
  const s = window.bento.doc.sheets.find((x) => x.pivot)
  return s ? JSON.parse(JSON.stringify(s.pivot)) : null
})
/** leaf rows as [labels…, first value cell text] */
const leafRows = (p) => p.evaluate(() => [...document.querySelectorAll('.dx-pivotview .dxp-r.dxp-leaf')].map((tr) => [
  ...[...tr.querySelectorAll('th')].map((th) => th.textContent),
  tr.querySelector('td')?.textContent ?? null,
]))
const grandText = (p) => p.evaluate(() => {
  const tr = document.querySelector('.dx-pivotview .dxp-r.dxp-grand')
  return tr ? tr.querySelector('td')?.textContent ?? null : null
})
const pct = (s) => Number(String(s).replace(/[%\s,]/g, ''))

try {
  let saved = null
  let specAtSave = null
  await section('show values as', async () => {
    console.log('\nshow values as: % of grand total from the field editor')
    const p = await open()
    const loaded = await p.evaluate((rows) => {
      const doc = JSON.parse(JSON.stringify(window.bento.doc))
      // The grid's current sheet keeps its id, so it has somewhere to stand.
      doc.sheets = [{
        id: doc.sheets[0].id, name: 'Sales', kind: 'table',
        rids: [[1, rows.length]],
        columns: [
          { id: 'region', name: 'Region', type: 'text' },
          { id: 'date', name: 'Date', type: 'date', parsed: 'iso' },
          { id: 'value', name: 'Value', type: 'number' },
        ],
        data: {
          // dictionary-encoded, as an imported text column is — and how
          // defaultPivot measures that Region is a grouping, not an id
          region: { enc: 'dict', dict: ['North', 'South', 'East'], idx: rows.map((r) => ['North', 'South', 'East'].indexOf(r[0])) },
          date: { enc: 'raw', v: rows.map((r) => r[1]) },
          value: { enc: 'raw', v: rows.map((r) => r[2]) },
        },
        steps: [],
      }]
      return window.bento.loadDoc(JSON.stringify(doc))
    }, ROWS)
    ok(loaded, 'a workbook of nine dated sales loads')
    await p.waitForTimeout(250)
    await p.locator('[data-act="pivot"]').click()
    await p.waitForTimeout(300)
    let spec = await pivotSpec(p)
    ok(spec && JSON.stringify(spec.rows) === '["region"]' && spec.values[0]?.fn === 'sum',
      `＋ Pivot makes Region × Sum of Value (${JSON.stringify(spec)})`)

    const sel = p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-showas').first()
    ok(await sel.count() === 1, 'the Values chip has a "Show values as" menu')
    await sel.selectOption('pctGrand')
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(spec.values[0].showAs?.mode === 'pctGrand', `the spec says so: showAs ${JSON.stringify(spec.values[0].showAs)}`)
    const leaves = await leafRows(p)
    const texts = leaves.map((r) => r[r.length - 1])
    ok(texts.every((x) => /^\d+\.\d\d%$/.test(x)), `every region is a percentage to two places (${texts})`)
    const total = texts.reduce((a, x) => a + pct(x), 0)
    ok(Math.abs(total - 100) < 1e-9, `and the shown cells sum to 100.00% (${total.toFixed(2)}%)`)
    ok(JSON.stringify(texts) === '["50.00%","30.00%","20.00%"]', `North 50.00%, South 30.00%, East 20.00% (${texts})`)
    ok(await grandText(p) === '100.00%', `the grand total reads 100.00% (${await grandText(p)})`)

    console.log('\nundo and redo')
    await p.locator('.dx-pivotview').click({ position: { x: 5, y: 5 } })
    await p.keyboard.press(`${MOD}+z`)
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(!spec.values[0].showAs && (await leafRows(p))[0].pop() === '50',
      `⌘Z: back to the plain sum in one step (${JSON.stringify(spec.values[0])})`)
    await p.keyboard.press(`${MOD}+Shift+z`)
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(spec.values[0].showAs?.mode === 'pctGrand' && await grandText(p) === '100.00%', '⇧⌘Z puts % of grand total back')

    console.log('\ndate grouping: Years and Quarters')
    await p.locator('.dp-panel .dpf-well[data-area="rows"] .dpf-add').selectOption('date')
    await p.waitForTimeout(250)
    await p.locator('.dp-panel .dpf-well[data-area="rows"] .dpf-chip[data-col="region"] .dpf-x').click()
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(JSON.stringify(spec.rows) === '["date"]', `Rows is now Date alone (${JSON.stringify(spec.rows)})`)
    const box = (lv) => p.locator(`.dp-panel .dpf-chip[data-col="date"] input[data-level="${lv}"]`)
    ok(await box('years').count() === 1 && await box('quarters').count() === 1,
      'a date field in Rows offers Years · Quarters · Months · Days')
    await box('years').check()
    await p.waitForTimeout(250)
    await box('quarters').check()
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(JSON.stringify(spec.fieldOpts?.date?.group) === '["years","quarters"]',
      `stored as fieldOpts.date.group (${JSON.stringify(spec.fieldOpts)})`)
    const rows = await leafRows(p)
    let year = ''
    const seen = rows.map((r) => { if (r[0]) year = r[0]; return `${year}/${r[1]}` })
    ok(JSON.stringify(seen) === JSON.stringify([
      '2025/Qtr1', '2025/Qtr2', '2025/Qtr3', '2025/Qtr4', '2026/Qtr1', '2026/Qtr2', '2026/Qtr3', '2026/Qtr4',
    ]), `Qtr1..Qtr4 under each of 2025 and 2026, in time order (${seen})`)
    const corner = await p.locator('.dx-pivotview .dxp-corner').textContent()
    ok(corner === 'Years · Date', `the corner names the levels "Years · Date" (${corner})`)
    const shares = rows.map((r) => pct(r[r.length - 1]))
    ok(Math.abs(shares.reduce((a, x) => a + x, 0) - 100) < 1e-9 && rows[0][2] === '20.00%',
      `the shares still sum to 100.00%; 2025 Qtr1 is 20.00% (${rows.map((r) => r[2])})`)
    const subs = await p.evaluate(() => [...document.querySelectorAll('.dx-pivotview .dxp-r.dxp-subtotal th')].map((th) => th.textContent))
    ok(JSON.stringify(subs) === '["2025 total","2026 total"]', `with a total under each year (${subs})`)

    console.log('\nshow as along a base field, and its menu')
    await p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-showas').first().selectOption('runningTotal')
    await p.waitForTimeout(250)
    const base = p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-base').first()
    ok(await base.count() === 1, 'Running total in asks for a base field')
    const optsText = await base.locator('option').allTextContents()
    ok(JSON.stringify(optsText) === '["Date (Years)","Date (Quarters)"]', `offering each date level (${optsText})`)
    spec = await pivotSpec(p)
    ok(spec.values[0].showAs?.base === 'date' && spec.values[0].showAs?.baseLevel === 'quarters',
      `defaulting to the innermost, Quarters (${JSON.stringify(spec.values[0].showAs)})`)
    const run = (await leafRows(p)).map((r) => r[2])
    ok(JSON.stringify(run) === '["20","30","40","50","10","30","40","50"]',
      `running total restarts each year: 20, 30, 40, 50 | 10, 30, 40, 50 (${run})`)
    await p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-showas').first().selectOption('pctGrand')
    await p.waitForTimeout(250)

    console.log('\nsort by value and Top N on a row field')
    await p.locator('.dp-panel .dpf-well[data-area="rows"] .dpf-add').selectOption('region')
    await p.waitForTimeout(250)
    await p.locator('.dp-panel .dpf-chip[data-col="date"] input[data-level="years"]').uncheck()
    await p.waitForTimeout(250)
    await p.locator('.dp-panel .dpf-chip[data-col="date"] input[data-level="quarters"]').uncheck()
    await p.waitForTimeout(250)
    await p.locator('.dp-panel .dpf-well[data-area="rows"] .dpf-chip[data-col="date"] .dpf-x').click()
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(JSON.stringify(spec.rows) === '["region"]' && !spec.fieldOpts, `ungrouping leaves no fieldOpts behind (${JSON.stringify(spec)})`)
    await p.locator('.dp-panel .dpf-chip[data-col="region"] .dpf-sort').selectOption('asc')
    await p.waitForTimeout(250)
    let labs = (await leafRows(p)).map((r) => r[0])
    ok(JSON.stringify(labs) === '["East","South","North"]', `Smallest first: East, South, North (${labs})`)
    const top = p.locator('.dp-panel .dpf-chip[data-col="region"] .dpf-top')
    await top.fill('2')
    await top.dispatchEvent('change')
    // Leave the field, as a reader does: panels.ts defers the panel's rebuild
    // while a text input has focus, and a click that lands mid-rebuild is lost.
    await top.evaluate((e) => e.blur())
    await p.waitForTimeout(250)
    labs = (await leafRows(p)).map((r) => r[0])
    ok(JSON.stringify(labs) === '["South","North"]', `Top 2 keeps the two largest, still smallest first (${labs})`)
    ok(await grandText(p) === '100.00%' && (await leafRows(p))[0][1] === '37.50%',
      `and the shares are of what is shown: South 30/80 = 37.50% (${(await leafRows(p))[0][1]})`)

    console.log('\none value shown twice; the sort follows its value')
    const leafCells = () => p.evaluate(() => [...document.querySelectorAll('.dx-pivotview .dxp-r.dxp-leaf')].map((tr) =>
      [tr.querySelector('th')?.textContent, ...[...tr.querySelectorAll('td')].map((td) => td.textContent)].join(' ')))
    await p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-chip').first().locator('.dpf-dup').click()
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(spec.values.length === 2 && spec.values[0].showAs?.mode === 'pctGrand' && !spec.values[1].showAs,
      `⧉ on the % value adds the plain Sum of Value beside it (${JSON.stringify(spec.values)})`)
    let cells = await leafCells()
    ok(JSON.stringify(cells) === '["South 37.50% 30","North 62.50% 50"]', `each region reads % and sum side by side (${cells})`)
    const heads = await p.evaluate(() => [...document.querySelectorAll('.dx-pivotview thead tr:last-child th')].map((th) => th.textContent).filter(Boolean))
    ok(heads.includes('Sum of Value (% of grand total)') && heads.includes('Sum of Value'), `and the headers tell them apart (${heads})`)

    // Sum → Max on the value the sort and Top 2 rank by. Max per region:
    // North 20, South 10, East 10 — Top 2 keeps the tie at the cut, so three
    // items, smallest first. Before the fix the stale reference left all three
    // in DATA order (North first) while the chip still said "Smallest first".
    await p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-chip').first().locator('.dpf-agg').selectOption('max')
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    ok(spec.fieldOpts?.region?.sort?.by?.fn === 'max' && spec.fieldOpts?.region?.top?.by?.fn === 'max',
      `Sum → Max carries the sort and the Top N (${JSON.stringify(spec.fieldOpts)})`)
    labs = (await leafRows(p)).map((r) => r[0])
    ok(JSON.stringify(labs) === '["South","East","North"]', `still applied, by Max: South 10, East 10, North 20 (${labs})`)
    ok(await p.locator('.dx-pivotview .dxp-finding').count() === 0, 'with nothing to report')
    ok(await p.locator('.dp-panel .dpf-chip[data-col="region"] .dpf-sort').inputValue() === 'asc' &&
      await p.locator('.dp-panel .dpf-chip[data-col="region"] .dpf-top').inputValue() === '2',
    'and the chip says what is applied: Smallest first, Top 2')
    const bySel = p.locator('.dp-panel .dpf-chip[data-col="region"] .dpf-by')
    ok(await bySel.count() === 1, 'with two values, the row field asks which one it ranks by')
    await bySel.selectOption('1')
    await p.waitForTimeout(250)
    labs = (await leafRows(p)).map((r) => r[0])
    ok(JSON.stringify(labs) === '["South","North"]', `by the plain Sum again: Top 2 is South 30, North 50 (${labs})`)
    await p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-chip').first().locator('.dpf-agg').selectOption('sum')
    await p.waitForTimeout(250)

    // Removing the value they rank by clears them — one undoable step.
    await p.locator('.dp-panel .dpf-well[data-area="values"] .dpf-chip').nth(1).locator('.dpf-x').click()
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    labs = (await leafRows(p)).map((r) => r[0])
    ok(!spec.fieldOpts && JSON.stringify(labs) === '["North","South","East"]' &&
      await p.locator('.dp-panel .dpf-chip[data-col="region"] .dpf-sort').inputValue() === '',
    `removing the value they rank by clears the sort and Top N, and the chip says Data order (${labs}; ${JSON.stringify(spec.fieldOpts)})`)
    await p.locator('.dx-pivotview').click({ position: { x: 5, y: 5 } })
    await p.keyboard.press(`${MOD}+z`)
    await p.waitForTimeout(250)
    spec = await pivotSpec(p)
    cells = await leafCells()
    ok(spec.values.length === 2 && spec.fieldOpts?.region?.top?.n === 2 && JSON.stringify(cells) === '["South 37.50% 30","North 62.50% 50"]',
      `⌘Z brings the value, the sort and the Top 2 back in one step (${cells})`)
    specAtSave = await pivotSpec(p)
    saved = join(tmp, 'saved.bento.html')
    writeFileSync(saved, await p.evaluate(() => window.bento.serialize()))
    await p.context().close()
  })

  await section('reopen', async () => {
    console.log('\nsave and reopen')
    if (!saved) throw new Error('nothing was saved')
    const q = await open(pathToFileURL(saved).href)
    await q.locator('.dx-tab', { hasText: /pivot/i }).click()
    await q.waitForTimeout(300)
    ok(JSON.stringify(await pivotSpec(q)) === JSON.stringify(specAtSave),
      `the reopened pivot has the same spec (${JSON.stringify(await pivotSpec(q))})`)
    const labs = (await leafRows(q)).map((r) => `${r[0]} ${r[1]}`)
    ok(JSON.stringify(labs) === '["South 37.50%","North 62.50%"]', `and draws the same table (${labs})`)
    await q.context().close()
  })
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
