// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A table placed on a grid, drawn and edited in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-placedgrid-browser.mjs
//
// docs/dash-unified.md build order 2, "rendering placed tables inside a grid".
// The fixture is a grid with a table `Sales` placed at C3 over a grid cell that
// holds "HIDDEN", and grid formulas =SUM(Sales[Amount]) and =C5 (an A1 ref into
// the rectangle). Every geometric claim is MEASURED with getBoundingClientRect
// against the grid's own column letters and row numbers — never read back from
// a style this code wrote. Then: typing into a placed cell writes the TABLE
// (and both formulas recompute), undo takes it back, Delete clears the table
// cell and not the hidden grid cell, the header refuses typing with a reason,
// a 100k-row placed table scrolls to its last row, Insert ▸ Table places a new
// one (asking first over a filled cell), and a file with no `placed` opens
// with every sheet a tab, unchanged.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))

  // The sheet on screen keeps its id across the swap: `loadDoc` repaints the
  // sheet the grid points at, and a workbook without it is not this rig's
  // subject. Every 'grid' id below is rewritten to it.
  const load = (sheets) => page.evaluate((sh) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    const keep = doc.sheets[0].id
    doc.sheets = JSON.parse(JSON.stringify(sh).replaceAll('"grid"', JSON.stringify(keep)))
    window.__gridId = keep
    delete doc.views
    return window.bento.loadDoc(JSON.stringify(doc))
  }, sheets)
  const grid = {
    id: 'grid', name: 'Grid', kind: 'canvas',
    cells: {
      A1: { v: 'Label' }, C3: { v: 'HIDDEN' },
      H1: { f: '=SUM(Sales[Amount])' }, H2: { f: '=C5' },
    },
  }
  const sales = {
    id: 'sales', name: 'Sales', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [],
    columns: [{ id: 'amount', name: 'Amount', type: 'number', w: 100 }, { id: 'qty', name: 'Qty', type: 'number', w: 100 }],
    data: { amount: { enc: 'raw', v: [10, 20, 30, 40] }, qty: { enc: 'raw', v: [1, 2, 3, 4] } },
    totals: { amount: 'sum' },
    placed: { on: 'grid', r: 2, c: 2 },
  }
  ok(await load([grid, sales]), 'the fixture loads')
  await page.locator('.dx-tab', { hasText: 'Grid' }).first().click()
  await page.waitForTimeout(150)

  // ---- tabs: a placed table is not its own tab
  const tabs = await page.$$eval('.dx-tab', (els) => els.map((e) => e.textContent.trim()))
  ok(tabs.length === 1 && /Grid/.test(tabs[0]), `the strip shows the grid alone, not the placed table (got ${JSON.stringify(tabs)})`)

  // ---- geometry, measured against the grid's own letters and row numbers
  const box = (sel) => page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height, text: el.textContent.trim(), cls: el.className }
  }, sel)
  const colC = await box('.dg-head-row .dg-h[data-ci="2"]')
  const colD = await box('.dg-head-row .dg-h[data-ci="3"]')
  const row3 = await box('[data-rowhead="2"]')
  const head = await box('.dg-cell[data-key="C3"]')
  ok(!!head && /dg-pt-h/.test(head.cls), `C3 draws the table's header cell (${head?.cls})`)
  ok(!!head && near(head.x, colC.x) && near(head.w, colC.w) && near(head.y, row3.y),
    `the header sits over C3: x ${head?.x} vs column C ${colC.x}, y ${head?.y} vs row 3 ${row3.y}`)
  ok(/^Amount/.test(head?.text ?? '') && /number/i.test(head?.text ?? ''), `the header shows the column name and a type chip ("${head?.text}")`)
  const d3 = await box('.dg-cell[data-key="D3"]')
  ok(/^Qty/.test(d3?.text ?? '') && near(d3.x, colD.x), `D3 is the second column's header ("${d3?.text}")`)
  const c4 = await box('.dg-cell[data-key="C4"]')
  const c5 = await box('.dg-cell[data-key="C5"]')
  const row4 = await box('[data-rowhead="3"]')
  ok(c4?.text === '10' && near(c4.y, row4.y) && near(c4.x, colC.x), `C4 shows the first row's Amount, 10, on row 4 (${c4?.text})`)
  ok(c5?.text === '20' && /dg-pt-band/.test(c5.cls) && !/dg-pt-band/.test(c4.cls), 'rows are banded: row 2 of the table banded, row 1 not')
  const bg = (k) => page.evaluate((key) => getComputedStyle(document.querySelector(`.dg-cell[data-key="${key}"]`)).backgroundColor, k)
  ok(await bg('C5') !== await bg('C4'), `the banded row paints a different fill (${await bg('C4')} vs ${await bg('C5')})`)
  const c8 = await box('.dg-cell[data-key="C8"]')
  ok(c8?.text === '100' && /dg-pt-t/.test(c8.cls), `C8 is the totals row: SUM of Amount = 100 (${c8?.text})`)
  const frame = await box('.dg-pt-frame')
  const row8 = await box('[data-rowhead="7"]')
  ok(!!frame && near(frame.x, colC.x) && near(frame.y, row3.y) && near(frame.w, colC.w + colD.w) &&
    near(frame.y + frame.h, row8.y + row8.h), `one outline wraps C3:D8 (${JSON.stringify(frame && { x: frame.x, y: frame.y, w: frame.w, h: frame.h })})`)
  const name = await box('.dg-pt-name')
  ok(name?.text === 'Sales' && near(name.y + name.h, frame.y, 3), `the name tab reads "Sales" and sits on the outline's top edge (${name?.text})`)
  const allText = await page.$$eval('.dg-sizer .dg-cell', (els) => els.map((e) => e.textContent))
  ok(!allText.some((t) => t.includes('HIDDEN')), 'the grid cell under the table is not shown')
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === window.__gridId).cells.C3?.v) === 'HIDDEN', '…and it is kept in the document')

  // ---- formulas over the table
  const text = (k) => page.evaluate((key) => document.querySelector(`.dg-cell[data-key="${key}"]`)?.textContent.trim(), k)
  ok(await text('H1') === '100', `=SUM(Sales[Amount]) on the grid shows 100 (${await text('H1')})`)
  ok(await text('H2') === '20', `=C5, an A1 ref into the rectangle, shows 20 (${await text('H2')})`)

  // ---- typing into a placed cell writes the TABLE
  await page.locator('.dg-cell[data-key="C5"]').click()
  await page.keyboard.type('25')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  const amount = () => page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 'sales').data.amount)
  const a1 = await amount()
  const stored = a1.enc === 'raw' ? a1.v[1] : null
  ok(stored === 25, `typing 25 at C5 wrote the table's Amount row 2 as the NUMBER 25 (${JSON.stringify(a1)})`)
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === window.__gridId).cells.C5) === undefined, '…and wrote no grid cell at C5')
  ok(await text('C5') === '25' && await text('C8') === '105', `C5 shows 25 and the totals row 105 (${await text('C5')}, ${await text('C8')})`)
  ok(await text('H1') === '105', `=SUM(Sales[Amount]) recomputed to 105 (${await text('H1')})`)
  ok(await text('H2') === '25', `=C5 recomputed to 25 (${await text('H2')})`)
  ok(await page.locator('.dx-fx-input').inputValue() === '30', `the cursor moved down to C6 and the formula bar reads its value (${await page.locator('.dx-fx-input').inputValue()})`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(100)
  ok(await text('C5') === '20' && await text('H1') === '100', `one undo puts back 20 and 100 (${await text('C5')}, ${await text('H1')})`)

  // the column's type coerces, as a dataset cell's does
  await page.locator('.dg-cell[data-key="C6"]').click()
  await page.keyboard.type('1,200')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  ok((await amount()).v[2] === 1200, `"1,200" into a Number column is stored as 1200 (${JSON.stringify((await amount()).v)})`)

  // Delete clears the table's cell — not the hidden grid cell under it
  await page.locator('.dg-cell[data-key="C4"]').click()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(100)
  ok((await amount()).v[0] === null, `Delete on C4 blanked the table cell (${JSON.stringify((await amount()).v)})`)
  await page.locator('.dg-cell[data-key="C3"] .dg-v').click({ position: { x: 4, y: 8 } })
  await page.keyboard.press('Delete')
  await page.waitForTimeout(100)
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === window.__gridId).cells.C3?.v) === 'HIDDEN', 'Delete on the header leaves the hidden grid cell alone')
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 'sales').columns[0].name) === 'Amount', '…and the column name')

  // the header refuses typing, and says why
  await page.locator('.dg-cell[data-key="C3"] .dg-v').click({ position: { x: 4, y: 8 } })
  await page.keyboard.type('x')
  await page.waitForTimeout(150)
  const tip = await page.evaluate(() => document.querySelector('.dg-refuse-tip')?.textContent ?? '')
  ok(/header/i.test(tip), `typing on the header is refused with a reason ("${tip.slice(0, 70)}")`)
  await page.keyboard.press('Escape')

  // the type chip opens the retype menu for the TABLE's column
  await page.locator('.dg-cell[data-key="D3"] .dg-pt-chip').click()
  await page.waitForTimeout(150)
  const menu = await page.$$eval('.dx-pop button', (els) => els.map((e) => e.textContent.trim()))
  ok(menu.some((m) => /Text/.test(m)), `the type chip opens the column type menu (${JSON.stringify(menu)})`)
  await page.locator('.dx-pop button', { hasText: 'Text' }).first().click()
  await page.waitForTimeout(100)
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 'sales').columns[1].type) === 'text', 'choosing Text retypes the placed table\'s column')

  // ---- 100k rows placed on a grid still scroll to the end
  const big = await page.evaluate(() => window.bento.placeTable({
    at: 'K1', name: 'Big', columns: [{ name: 'N', type: 'number' }], rows: 100000,
    data: { N: Array.from({ length: 100000 }, (_, i) => i + 1) },
  }))
  ok(big.ok === true, `bento.placeTable places a 100k-row table at K1 (${JSON.stringify(big)})`)
  await page.waitForTimeout(150)
  const t0 = Date.now()
  await page.evaluate(() => { const sc = document.querySelector('.dg-scroll'); sc.scrollTop = sc.scrollHeight })
  await page.waitForFunction(() => !!document.querySelector('.dg-cell[data-key="K100001"]'), null, { timeout: 5000 }).catch(() => {})
  const ms = Date.now() - t0
  ok(await text('K100001') === '100000', `scrolled to the bottom, K100001 shows the last row 100000 in ${ms}ms (${await text('K100001')})`)
  ok(ms < 2000, `the scroll to row 100,001 paints within 2s (${ms}ms)`)
  const nodes = await page.$$eval('.dg-sizer .dg-cell', (els) => els.length)
  ok(nodes < 3000, `the window is virtualised: ${nodes} cells in the DOM`)
  await page.evaluate(() => { document.querySelector('.dg-scroll').scrollTop = 0 })
  await page.waitForTimeout(100)

  // ---- Insert ▸ Table
  await page.locator('.dg-cell[data-key="A12"]').click()
  await page.waitForTimeout(100)
  await page.locator('[data-act="table"]').click()
  await page.waitForTimeout(150)
  const t1 = await page.evaluate(() => window.bento.doc.sheets.find((s) => s.name === 'Table1'))
  ok(!!t1 && t1.placed.r === 11 && t1.placed.c === 0, `Insert ▸ Table placed Table1 with its header at A12 (${JSON.stringify(t1?.placed)})`)
  ok(await text('A12') !== undefined && /^Column1/.test(await text('A12')), `A12 shows the new table's header "Column1" (${await text('A12')})`)
  // over a filled cell it ASKS first, and keeps the cell
  await page.locator('.dg-cell[data-key="A1"]').click()
  await page.waitForTimeout(100)
  await page.locator('[data-act="table"]').click()
  await page.waitForTimeout(100)
  const asked = await page.evaluate(() => document.querySelector('.dx-about')?.textContent ?? '')
  ok(/1 cells? under the new table/.test(asked), `placing over A1 ("Label") asks first ("${asked.slice(0, 80)}")`)
  await page.locator('.dx-about button', { hasText: 'Insert table' }).click()
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => window.bento.doc.sheets.some((s) => s.name === 'Table2' && s.placed?.r === 0)), 'confirming places Table2 at A1')
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === window.__gridId).cells.A1?.v) === 'Label', '…and A1\'s own value is kept, hidden')
  const tabs2 = await page.$$eval('.dx-tab', (els) => els.length)
  ok(tabs2 === 1, `still one tab after placing three tables (${tabs2})`)
  ok(await page.evaluate(() => { const d = window.bento.placeTable({ at: 'A13' }); return d.ok === false && d.problem === 'overlap' }),
    'a placement that would overlap a table is refused')

  // ---- an old-format file: no `placed`, every table its own tab, unchanged
  const plainTable = { ...sales, id: 'plain', name: 'Plain' }
  delete plainTable.placed
  ok(await load([{ id: 'grid', name: 'Sheet1', kind: 'canvas', cells: { A1: { v: 1 } } }, plainTable]), 'a file with no placed table loads')
  await page.waitForTimeout(150)
  const tabs3 = await page.$$eval('.dx-tab', (els) => els.map((e) => e.textContent.trim()))
  ok(tabs3.length === 2 && tabs3.some((t) => /Plain/.test(t)), `both of its sheets are tabs (${JSON.stringify(tabs3)})`)
  const same = await page.evaluate((want) => {
    const got = window.bento.doc.sheets.find((s) => s.id === 'plain')
    return JSON.stringify({ ...got, steps: [] }) === JSON.stringify({ ...want, steps: [] }) && !('placed' in got)
  }, plainTable)
  ok(same, 'the table reads back exactly as written, with no placement added')
  await page.locator('.dx-tab', { hasText: 'Plain' }).click()
  await page.waitForTimeout(100)
  ok(await page.$$eval('.dg-cell[data-col]', (els) => els.length) > 0 && await page.$$eval('.dg-pt', (els) => els.length) === 0,
    'it opens as a dataset, drawn as before (no placed-table cells)')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} placed-table checks passed`)
if (failures) process.exit(1)
