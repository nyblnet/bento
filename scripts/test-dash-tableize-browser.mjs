// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Format as table (⌘T / ctrl+T) and Convert to range, in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-tableize-browser.mjs
//
// A 3-column, 4-row block is TYPED on a blank grid with the real keyboard,
// with formulas beside it pointing in by address. One cell is clicked and
// ctrl+T pressed: the block (Excel's current region) is offered with "My table
// has headers" ticked, and creating it makes a table PLACED where the block
// was. Every geometric claim is measured with getBoundingClientRect against
// the grid's own column letters and row numbers. Then: Table1[Amount] works
// in a formula, the A1 formulas keep their answers, ctrl+T inside the table
// is refused with Excel's sentence, ONE ctrl+Z puts the plain cells back and
// ONE redo the table, Convert to range from the name tab's right-click writes
// plain cells (header row included) and removes the table, and ONE ctrl+Z
// brings the table back.
import { NO_NET } from './lib/dash-no-net.mjs'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol
/** JSON with keys sorted: a cell map's insertion order is not content. */
const canon = (x) => JSON.stringify(x, (_k, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v)

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
await watchScreen(browser)
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))

  // A blank grid (the sheet on screen keeps its id), nothing else.
  ok(await page.evaluate(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    const keep = doc.sheets[0].id
    window.__gridId = keep
    doc.sheets = [{ id: keep, name: 'Grid', kind: 'canvas', cells: {} }]
    delete doc.views
    return window.bento.loadDoc(JSON.stringify(doc))
  }), 'a blank grid loads')
  await page.locator('.dx-tab', { hasText: 'Grid' }).first().click()
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF is not throttled)')

  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const pick = async (a) => { await page.locator(`.dg-cell[data-key="${a}"]`).click(); await page.waitForTimeout(60) }
  const text = (k) => page.evaluate((key) => document.querySelector(`.dg-cell[data-key="${key}"]`)?.textContent.trim(), k)
  const cls = (k) => page.evaluate((key) => document.querySelector(`.dg-cell[data-key="${key}"]`)?.className ?? '', k)
  const cells = () => page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === window.__gridId).cells)
  const tables = () => page.evaluate(() => window.bento.doc.sheets.filter((s) => s.kind === 'table').map((s) => ({ id: s.id, name: s.name, placed: s.placed, cols: s.columns.map((c) => `${c.name}:${c.type}`) })))
  const box = (sel) => page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height, text: el.textContent.trim() }
  }, sel)

  // ---- type the block with the real keyboard: Tab across, Enter down
  const rows = [['Item', 'Amount', 'Qty'], ['Tea', '10', '1'], ['Cake', '20', '2'], ['Jam', '30', '3']]
  await pick('A1')
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      await page.keyboard.type(row[i])
      await page.keyboard.press(i < row.length - 1 ? 'Tab' : 'Enter')
    }
  }
  await pick('F1'); await page.keyboard.type('=SUM(B2:B4)'); await page.keyboard.press('Enter')
  await pick('F2'); await page.keyboard.type('=C3*100'); await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  const typed = await cells()
  ok(typed.A1?.v === 'Item' && typed.B3?.v === 20 && typed.C4?.v === 3, `the block is typed into A1:C4 (${JSON.stringify([typed.A1, typed.B3, typed.C4])})`)
  ok(await text('F1') === '60' && await text('F2') === '200', `CONTROL: =SUM(B2:B4) shows 60 and =C3*100 shows 200 (${await text('F1')}, ${await text('F2')})`)
  ok(!/dg-pt/.test(await cls('A1')), 'CONTROL: before, A1 is a plain grid cell')
  const plain = canon(typed)

  // ---- one cell, ctrl+T: the dialog offers the block with headers ticked
  await pick('B3')
  await page.keyboard.press(`${mod}+t`)
  await page.waitForSelector('.dx-about', { timeout: 2000 }).catch(() => {})
  const dlg = await page.evaluate(() => {
    const d = document.querySelector('.dx-about')
    if (!d) return null
    return { text: d.textContent, checked: d.querySelector('input[type=checkbox]')?.checked }
  })
  ok(!!dlg && /Create table/.test(dlg.text), `ctrl+T opens the Create table dialog (${dlg?.text?.slice(0, 80)})`)
  ok(!!dlg && /A1:C4/.test(dlg.text), 'it names the block the cursor stands in, A1:C4 (Excel\'s current region)')
  ok(dlg?.checked === true, '"My table has headers" is ticked: the first row is words over numbers')
  await page.locator('.dx-about button', { hasText: 'Create table' }).click()
  await page.waitForTimeout(200)

  const made = await tables()
  ok(made.length === 1 && made[0].name === 'Table1' && JSON.stringify(made[0].placed) === JSON.stringify({ on: await page.evaluate(() => window.__gridId), r: 0, c: 0 }),
    `the block became Table1, placed with its header at A1 (${JSON.stringify(made)})`)
  ok(made[0]?.cols.join() === 'Item:text,Amount:number,Qty:number', `columns named from the header and typed from the data (${made[0]?.cols})`)
  const after = await cells()
  ok(!['A1', 'B2', 'C4'].some((k) => after[k]), 'the grid no longer holds the block: the table does')

  // ---- measured: the header renders over the block
  const colA = await box('.dg-head-row .dg-h[data-ci="0"]')
  const colC = await box('.dg-head-row .dg-h[data-ci="2"]')
  const row1 = await box('[data-rowhead="0"]')
  const row4 = await box('[data-rowhead="3"]')
  const a1 = await box('.dg-cell[data-key="A1"]')
  ok(/dg-pt-h/.test(await cls('A1')) && /^Item/.test(a1?.text ?? ''), `A1 draws the table's header cell "Item" (${a1?.text})`)
  ok(!!a1 && near(a1.x, colA.x) && near(a1.w, colA.w) && near(a1.y, row1.y),
    `the header sits over A1: x ${a1?.x} vs column A ${colA?.x}, y ${a1?.y} vs row 1 ${row1?.y}`)
  const b3 = await box('.dg-cell[data-key="B3"]')
  ok(b3?.text === '20' && /dg-pt-band/.test(await cls('B3')), `B3 shows the table's 20 on a banded row (${b3?.text})`)
  const frame = await box('.dg-pt-frame')
  ok(!!frame && near(frame.x, colA.x) && near(frame.y, row1.y) && near(frame.x + frame.w, colC.x + colC.w) && near(frame.y + frame.h, row4.y + row4.h),
    `one outline wraps A1:C4 (${JSON.stringify(frame && { x: frame.x, y: frame.y, w: frame.w, h: frame.h })})`)
  ok((await box('.dg-pt-name'))?.text === 'Table1', 'the name tab reads Table1')
  ok(await text('F1') === '60' && await text('F2') === '200', `the A1 formulas keep their answers over the table (${await text('F1')}, ${await text('F2')})`)

  // ---- a structured reference into it
  await pick('F3'); await page.keyboard.type('=SUM(Table1[Amount])'); await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  ok(await text('F3') === '60', `=SUM(Table1[Amount]) shows 60 (${await text('F3')})`)

  // ---- ctrl+T inside the table: Excel's refusal
  await pick('B2')
  await page.keyboard.press(`${mod}+t`)
  await page.waitForTimeout(100)
  const toast = await page.evaluate(() => document.querySelector('.dxs-toast')?.textContent ?? '')
  ok(/can’t overlap another table/.test(toast), `ctrl+T inside a table is refused with Excel's sentence ("${toast}")`)
  ok(!(await page.$('.dx-about')), '…and opens no dialog')
  ok((await tables()).length === 1, '…and makes no second table')

  // ---- ONE ctrl+Z per step: F3 first, then the whole conversion
  await page.keyboard.press(`${mod}+z`)
  await page.waitForTimeout(80)
  await page.keyboard.press(`${mod}+z`)
  await page.waitForTimeout(150)
  ok((await tables()).length === 0, 'two ctrl+Z (the formula, then the conversion): no table')
  const undone = await cells()
  ok(canon(undone) === plain, `the grid holds exactly the typed cells again (${canon(undone)})`)
  ok(!/dg-pt/.test(await cls('A1')) && await text('A1') === 'Item' && await text('F1') === '60', 'A1 is a plain cell again, and =SUM(B2:B4) still 60')
  await page.keyboard.press(`${mod}+Shift+z`)
  await page.waitForTimeout(150)
  ok((await tables()).length === 1 && /dg-pt-h/.test(await cls('A1')), 'ONE redo: the table is back')

  // ---- Convert to range, from the name tab
  await page.locator('.dg-pt-name').click({ button: 'right' })
  await page.waitForTimeout(100)
  const cdlg = await page.evaluate(() => document.querySelector('.dx-about')?.textContent ?? '')
  ok(/convert the table to a normal range/.test(cdlg), `right-click on the name tab asks Excel's question (${cdlg.slice(0, 80)})`)
  await page.locator('.dx-about button', { hasText: 'Convert to range' }).click()
  await page.waitForTimeout(200)
  ok((await tables()).length === 0, 'Convert to range: the table is gone')
  const back = await cells()
  ok(back.A1?.v === 'Item' && back.C1?.v === 'Qty' && back.B2?.v === 10 && back.C4?.v === 3,
    `its values are plain cells where they stood, header row included (${JSON.stringify([back.A1, back.C1, back.B2, back.C4])})`)
  ok(!/dg-pt/.test(await cls('A1')) && await text('B3') === '20', 'A1 draws as a plain cell; B3 shows 20')
  ok(await text('F1') === '60' && await text('F2') === '200', `the A1 formulas still answer 60 and 200 (${await text('F1')}, ${await text('F2')})`)
  await pick('H1')
  await page.keyboard.press(`${mod}+z`)
  await page.waitForTimeout(150)
  ok((await tables()).length === 1 && /dg-pt-h/.test(await cls('A1')), 'ONE ctrl+Z brings the table back')

  // ---- Insert ▸ Table over data is the same Format as table
  await page.keyboard.press(`${mod}+z`)
  await page.waitForTimeout(150)
  ok((await tables()).length === 0, 'CONTROL: undone back to plain cells')
  await pick('C2')
  await page.locator('[data-act="table"]').click()
  await page.waitForTimeout(100)
  ok(/A1:C4/.test(await page.evaluate(() => document.querySelector('.dx-about')?.textContent ?? '')), 'Insert ▸ Table over the block offers the same A1:C4')
  await page.locator('.dx-about button', { hasText: 'Cancel' }).click()
  await page.waitForTimeout(80)
  ok((await tables()).length === 0, 'Cancel makes nothing')

  // ---- formulas a table cannot keep live are never frozen without asking
  await page.evaluate(() => window.bento.loadDoc(JSON.stringify({ ...window.bento.doc, sheets: [{ id: window.__gridId, name: 'Grid', kind: 'canvas', cells: {
    A1: { v: 'Item' }, B1: { v: 'Qty' }, C1: { v: 'Cost' },
    A2: { v: 'Tea' }, B2: { v: 10 }, C2: { f: '=B2*$F$1' },
    A3: { v: 'Jam' }, B3: { v: 20 }, C3: { f: '=B3*$F$1' },
    F1: { v: 0.5 }, H1: { f: '=C2+C3' },
  } }] })))
  await page.locator('.dx-tab', { hasText: 'Grid' }).first().click()
  await page.waitForTimeout(150)
  const rated = await cells()
  await pick('B2')
  await page.keyboard.press(`${mod}+t`)
  await page.waitForSelector('.dx-about', { timeout: 2000 }).catch(() => {})
  await page.locator('.dx-about button', { hasText: 'Create table' }).click()
  await page.waitForTimeout(150)
  const ask = await page.evaluate(() => document.querySelector('.dx-about')?.textContent ?? '')
  ok(/can’t stay formulas in a table: C2, C3/.test(ask) && /Keep values/.test(ask),
    `a $F$1 rate formula: a second question names C2, C3 and offers Keep values (${ask.slice(0, 120)})`)
  await page.locator('.dx-about button', { hasText: 'Cancel' }).click()
  await page.waitForTimeout(100)
  ok((await tables()).length === 0 && canon(await cells()) === canon(rated), 'Cancel: no table, every cell and formula as it was')
  await page.keyboard.press(`${mod}+t`)
  await page.waitForSelector('.dx-about', { timeout: 2000 }).catch(() => {})
  await page.locator('.dx-about button', { hasText: 'Create table' }).click()
  await page.waitForTimeout(150)
  await page.locator('.dx-about button', { hasText: 'Keep values' }).click()
  await page.waitForTimeout(200)
  ok((await tables()).length === 1 && await text('H1') === '15', `Keep values: the table is made, and =C2+C3 still reads 15 (${await text('H1')})`)
  await page.keyboard.press(`${mod}+z`)
  await page.waitForTimeout(150)
  ok((await tables()).length === 0 && canon(await cells()) === canon(rated), 'ONE ctrl+Z: the formulas are back')

  // ---- a mixed number/text column keeps every value, so =SUM over it holds
  await page.evaluate(() => window.bento.loadDoc(JSON.stringify({ ...window.bento.doc, sheets: [{ id: window.__gridId, name: 'Grid', kind: 'canvas', cells: {
    A1: { v: 'V' }, A2: { v: 5 }, A3: { v: 'n/a' }, A4: { v: 7 }, F1: { f: '=SUM(A2:A4)' },
  } }] })))
  await page.locator('.dx-tab', { hasText: 'Grid' }).first().click()
  await page.waitForTimeout(150)
  const mixed = await page.evaluate(() => window.bento.formatAsTable({ range: 'A1:A4', header: true }))
  await page.waitForTimeout(150)
  ok(mixed.ok && await text('F1') === '12' && await text('A3') === 'n/a', `5, "n/a", 7 as a table: =SUM still 12, A3 still n/a (${await text('F1')}, ${await text('A3')})`)

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} format-as-table checks passed`)
if (failures) process.exit(1)
