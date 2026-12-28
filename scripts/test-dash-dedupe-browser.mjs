// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Data ▸ Remove duplicates… and Data ▸ Trim whitespace, driven in the BUILT shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-dedupe-browser.mjs
//
// scripts/test-dash-dedupe.ts pins every decision with no DOM. This proves the
// gesture end to end with trusted input: click one cell of a block on a
// spreadsheet, open the Data menu, the dialog finds the block (Excel's current
// region), guesses "My data has headers", labels the columns with the header
// text, untick a column, OK — and the rows close up, the banner says Excel's
// sentence, and ⌘Z puts every row back. Then the same on a dataset, then Trim.
// Header text is hostile (markup) and must arrive as text.
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (got, want, m) => {
  const same = JSON.stringify(got) === JSON.stringify(want)
  ok(same, same ? m : `${m} — got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
}

const EVIL = '<img src=x onerror="window.__zqRan=1">Name'
const GRID = {
  id: 'zq-grid', name: 'Dupes', kind: 'canvas',
  cells: {
    A1: { v: EVIL }, B1: { v: 'Qty' }, C1: { v: 'Note' },
    A2: { v: 'apple' }, B2: { v: 1 }, C2: { v: 'one' },
    A3: { v: 'APPLE' }, B3: { v: 1 }, C3: { v: 'two' },
    A4: { v: 'pear' }, B4: { v: 2 }, C4: { v: 'three' },
    A5: { v: 'apple' }, B5: { v: 1 }, C5: { v: 'four' },
    A6: { v: 'pear' }, B6: { v: 5 }, C6: { v: 'five' },
    E2: { v: 'beside' },
    A9: { v: '  padded   text  ' }, B9: { v: 7 },
  },
}
// A2 spills 5, 5, 7 down A2:A4 — only the anchor is a stored cell.
const SPILL = {
  id: 'zq-spill', name: 'Spill', kind: 'canvas',
  cells: {
    A1: { v: 'N' }, B1: { v: 'K' },
    A2: { f: '=D2:D4*1' }, B2: { v: 'x' }, B3: { v: 'x' }, B4: { v: 'y' },
    D2: { v: 5 }, D3: { v: 5 }, D4: { v: 7 },
  },
}
// No duplicates; a column-header click hands over the frontier rows too.
const COLUMN = {
  id: 'zq-col', name: 'Column', kind: 'canvas',
  cells: { A1: { v: 'Qty' }, A2: { v: 1 }, A3: { v: 2 }, A4: { v: 3 }, A5: { v: 4 } },
}
const TABLE = {
  id: 'zq-table', name: 'Rows', kind: 'table', steps: [],
  rids: [[1, 5]], nextRid: 6,
  columns: [{ id: 'who', name: 'Who', type: 'text' }, { id: 'n', name: 'N', type: 'number' }],
  data: { who: { enc: 'raw', v: ['Ada', 'ada', 'Bo', 'Bo', 'Cy'] }, n: { enc: 'raw', v: [1, 1, 2, 3, 4] } },
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('file://' + SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  ok(await page.evaluate(() => document.visibilityState === 'visible'), 'the tab is visible (rAF is not throttled)')
  await page.evaluate((sheets) => {
    for (const sh of sheets) window.bento.commit({ op: 'setSheet', id: sh.id, sheet: sh })
  }, [GRID, TABLE, SPILL, COLUMN])

  const cellsOf = (id = 'zq-grid') => page.evaluate((id) => {
    const s = window.bento.doc.sheets.find((x) => x.id === id)
    const o = {}
    for (const k of Object.keys(s.cells).sort()) o[k] = s.cells[k].v
    return o
  }, id)
  const clickCell = async (key) => {
    const box = await page.locator(`.dg-cell[data-key="${key}"]`).first().boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(60)
  }
  const openData = async (act) => {
    if (!(await page.locator(`[data-act="${act}"]`).count())) throw new Error(`no Data ▸ ${act} control in this build`)
    await page.locator('[data-dd="data"]').click()
    await page.locator(`[data-act="${act}"]`).click()
    await page.waitForTimeout(80)
  }
  const banner = () => page.evaluate(() => document.querySelector('.dx-findings')?.textContent ?? '')

  ok(await page.locator('[data-act="dedupe"]').count() === 1 && await page.locator('[data-act="trim"]').count() === 1,
    'the Data menu has Remove duplicates… and Trim whitespace')
  try {
  // ------------------------------------------------ spreadsheet
  console.log('\n-- on a spreadsheet')
  await page.locator('.dx-tab', { hasText: 'Dupes' }).first().click()
  await page.waitForTimeout(200)
  const before = await cellsOf()
  await clickCell('B3')
  await openData('dedupe')
  const dlg = page.locator('.dx-dedupe')
  ok(await dlg.isVisible(), 'Data ▸ Remove duplicates… opens the dialog')
  const head = await page.locator('.dx-dedupe-head input').isChecked()
  ok(head, '"My data has headers" is ticked: text over a column of numbers')
  const labels = await page.locator('.dx-dedupe-cols label').allTextContents()
  eq(labels.map((s) => s.trim()), [EVIL, 'Qty', 'Note'],
    'one box per column of the CURRENT REGION (A1:C6, not E or row 9), labelled with the header text')
  ok(await page.evaluate(() => !document.querySelector('.dx-dedupe img') && !window.__zqRan),
    'hostile header text arrives as text: no element, nothing ran')
  // untick Note: compare Name + Qty
  await page.locator('.dx-dedupe-cols label', { hasText: 'Note' }).click()
  // headers off relabels as Column A…
  await page.locator('.dx-dedupe-head').click()
  eq((await page.locator('.dx-dedupe-cols label').allTextContents()).map((s) => s.trim()),
    ['Column A', 'Column B', 'Column C'], 'unticking the header box relabels the columns by letter')
  await page.locator('.dx-dedupe-head').click()
  ok(!(await page.locator('.dx-dedupe-cols label', { hasText: 'Note' }).locator('input').isChecked()),
    'and the unticked column stays unticked through the relabel')
  await page.locator('.dx-dedupe-ok').click()
  await page.waitForTimeout(150)
  ok(!(await dlg.count()), 'OK closes the dialog')
  eq((await banner()).trim().replace(/^●/, ''), '2 duplicate values found and removed; 3 unique values remain.',
    'the banner says Excel’s sentence')
  const after = await cellsOf()
  eq([after.A2, after.A3, after.A4, after.A5, after.A6], ['apple', 'pear', 'pear', undefined, undefined],
    'apple/1, pear/2, pear/5 remain, closed up to the top (APPLE/1 and apple/1 were duplicates)')
  eq([after.C2, after.C3, after.C4], ['one', 'three', 'five'], 'the unticked column moved with its rows')
  eq([after.E2, after.A9], ['beside', '  padded   text  '], 'cells outside the range did not move')
  const shown = await page.locator('.dg-cell[data-key="A3"]').first().textContent()
  eq(shown.trim(), 'pear', 'and the grid shows it')
  // ONE undo, from the toolbar
  await page.locator('[data-act="undo"]').click()
  await page.waitForTimeout(100)
  eq(await cellsOf(), before, 'one Undo puts every row back')
  await page.locator('[data-act="redo"]').click()
  await page.waitForTimeout(100)
  eq((await cellsOf()).A3, 'pear', 'and Redo removes them again')

  console.log('\n-- trim whitespace')
  await clickCell('A9')
  await openData('trim')
  eq((await cellsOf()).A9, 'padded text', 'Data ▸ Trim whitespace trims the selected cell (TRIM: edges and runs)')
  eq((await banner()).trim().replace(/^●/, ''), '1 cell(s) trimmed.', 'and says how many')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await page.waitForTimeout(100)
  eq((await cellsOf()).A9, '  padded   text  ', '⌘Z / ctrl+Z undoes it')

  // ------------------------------------------------ a spilled array
  console.log('\n-- a range holding part of a spilled array')
  await page.locator('.dx-tab', { hasText: 'Spill' }).first().click()
  await page.waitForTimeout(200)
  eq((await page.locator('.dg-cell[data-key="A4"]').first().textContent()).trim(), '7', '(A2 spills 5, 5, 7 down column A)')
  const spillBefore = await cellsOf('zq-spill')
  await clickCell('A1')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowRight')
  await openData('dedupe')
  eq((await page.locator('.dx-dedupe-cols label').allTextContents()).map((x) => x.trim()), ['N', 'K'],
    'the dialog covers the drawn A1:B4')
  await page.locator('.dx-dedupe-cols label', { hasText: 'K' }).click()
  await page.locator('.dx-dedupe-ok').click()
  await page.waitForTimeout(150)
  ok(await page.locator('.dx-dedupe-err').isVisible()
    && /spilled array/.test(await page.locator('.dx-dedupe-err').textContent()),
    'OK is refused by name: part of a spilled array cannot be moved (Excel refuses changing part of an array)')
  await page.keyboard.press('Escape')
  eq(await cellsOf('zq-spill'), spillBefore, 'and no cell changed — B4 "y" still sits beside the 7')

  // ------------------------------------------------ whole column
  console.log('\n-- a column-header click is clipped to the used range')
  await page.locator('.dx-tab', { hasText: 'Column' }).first().click()
  await page.waitForTimeout(200)
  const colBefore = await cellsOf('zq-col')
  const hb = await page.locator('.dg-h[data-ci="0"]').first().boundingBox()
  await page.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2)
  await page.waitForTimeout(80)
  await openData('dedupe')
  ok(/A1:A5\b/.test(await page.locator('.dx-dedupe').textContent()), 'the dialog names A1:A5, not the frontier rows below')
  ok(await page.locator('.dx-dedupe-head input').isChecked(), 'and the header is detected on the clipped range (text over numbers)')
  // a sentinel edit on ANOTHER sheet is the newest undo step before OK
  await page.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'zq-spill', cells: { Z1: { v: 'sentinel' } } }))
  await page.locator('.dx-dedupe-ok').click()
  await page.waitForTimeout(150)
  eq((await banner()).trim().replace(/^●/, ''), 'No duplicate values found.', 'Excel’s sentence: no blank rows counted as duplicates')
  eq(await cellsOf('zq-col'), colBefore, 'nothing changed')
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(80)
  eq(await page.evaluate(() => window.bento.doc.sheets.find((x) => x.id === 'zq-spill').cells.Z1 ?? null), null,
    'and no do-nothing undo step was committed: the first undo takes back the edit made BEFORE OK')

  // ------------------------------------------------ dataset
  console.log('\n-- on a dataset')
  await page.locator('.dx-tab', { hasText: 'Rows' }).first().click()
  await page.waitForTimeout(200)
  await openData('dedupe')
  eq((await page.locator('.dx-dedupe-cols label').allTextContents()).map((s) => s.trim()), ['Who', 'N'],
    'the dialog lists the dataset’s columns')
  await page.locator('.dx-dedupe-cols label', { hasText: 'N' }).click()
  await page.locator('.dx-dedupe-ok').click()
  await page.waitForTimeout(150)
  eq((await banner()).trim().replace(/^●/, ''), '2 duplicate values found and removed; 3 unique values remain.',
    'Who alone: ada and the second Bo go')
  const rows = await page.evaluate(() => {
    const s = window.bento.doc.sheets.find((x) => x.id === 'zq-table')
    return { who: s.data.who.v, rids: s.rids }
  })
  eq(rows.who, ['Ada', 'Bo', 'Cy'], 'first occurrences kept, in stored order')
  eq(rows.rids, [[1, 1], [3, 1], [5, 1]], 'the surviving rows keep their row ids')
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(100)
  eq(await page.evaluate(() => window.bento.doc.sheets.find((x) => x.id === 'zq-table').data.who.v),
    ['Ada', 'ada', 'Bo', 'Bo', 'Cy'], 'one undo restores every row')

  console.log('\n-- refusals')
  await openData('dedupe')
  await page.locator('.dx-dedupe-none').click()
  await page.locator('.dx-dedupe-ok').click()
  ok(await page.locator('.dx-dedupe-err').isVisible(), 'OK with no column ticked says so and stays open')
  await page.keyboard.press('Escape')
  ok(!(await page.locator('.dx-dedupe').count()), 'Escape closes it')

  } catch (e) {
    ok(false, `the gesture runs to the end — ${e.message.split('\n')[0]}`)
  }
  eq(errors, [], 'no page errors')
  await ctx.close()
} finally {
  await browser.close()
}
console.log(`\ndash dedupe browser: ${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
