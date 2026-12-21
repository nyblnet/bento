// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Data ▸ Group on a spreadsheet, driven with a real mouse and keyboard in the
// packaged document (dash/src/outline.ts, dash/src/outlinebar.ts).
//
//   npm run build:single --prefix dash && node scripts/test-dash-outline-browser.mjs
//
// WHAT THIS PROVES, measured with getBoundingClientRect, never by reading back
// a style:
//   1. selecting A2:A5 and pressing Alt+Shift+→ groups them, and the outline
//      bar appears beside the row numbers;
//   2. clicking − takes rows 2-5 OUT of the grid and row 6 moves up into row
//      2's place; + puts them back and row 6 returns to where it was;
//   3. a nested group adds a level button; level 1 collapses everything, the
//      deepest level shows everything, and one undo reverses a level click;
//   4. Data ▸ Ungroup removes the outline (and the bar with it);
//   5. columns: C:D selected by their letters group as COLUMNS, and collapsing
//      them moves column E left into C's place.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = process.env.DASH_SHELL
  ? new URL(`file://${process.env.DASH_SHELL}`).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const errors = []
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(SHELL)
await page.waitForSelector('.dg-h[data-col]')
await page.waitForTimeout(300)
ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')

async function click(sel, opts = {}) {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) throw new Error(`no box for ${sel}`)
  if (opts.shift) await page.keyboard.down('Shift')
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  if (opts.shift) await page.keyboard.up('Shift')
  await page.waitForTimeout(80)
}
const cell = (r, c) => `.dg-sizer .dg-row[data-row="${r}"] .dg-cell[data-ci="${c}"]`
const rowTop = (r) => page.evaluate((r) => {
  const el = document.querySelector(`.dg-sizer .dg-row[data-row="${r}"]`)
  return el ? el.getBoundingClientRect().top : null
}, r)
const rowsPresent = (list) => page.evaluate((list) =>
  list.filter((r) => document.querySelector(`.dg-sizer .dg-row[data-row="${r}"]`)), list)
const colLeft = (c) => page.evaluate((c) => {
  const el = document.querySelector(`.dg-head-row .dg-ch[data-ci="${c}"]`)
  return el ? el.getBoundingClientRect().left : null
}, c)
const outline = (axis) => page.evaluate((f) => {
  const s = window.bento.doc.sheets.find((x) => x.id === 'sheet-scratch')
  return s[f] === undefined ? null : JSON.parse(JSON.stringify(s[f]))
}, axis === 'rows' ? 'rowOutline' : 'colOutline')
const levelBtns = (bar) => page.$$eval(`.ol-${bar} .ol-level`, (els) => els.map((e) => e.textContent))

await click('.dx-tab[data-sheet="sheet-scratch"]')
await page.waitForSelector('.dg-canvas .dg-sizer .dg-row')

console.log('group rows 2-5 with Alt+Shift+→')
{
  const top5 = await rowTop(5)
  const top1 = await rowTop(1)
  await click(cell(1, 0))
  await click(cell(4, 0), { shift: true })
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await page.waitForTimeout(120)
  ok(JSON.stringify(await outline('rows')) === '{"levels":[[1,4,1]]}', `stored: ${JSON.stringify(await outline('rows'))}`)
  const bar = await page.evaluate(() => {
    const b = document.querySelector('.ol-rows')
    return b && !b.hidden ? b.getBoundingClientRect().width : 0
  })
  ok(bar > 0, `the row outline bar is shown (${bar}px wide)`)
  ok(JSON.stringify(await levelBtns('rows')) === '["1","2"]', `level buttons 1 2 (${await levelBtns('rows')})`)
  const gutterL = await page.evaluate(() => document.querySelector('.dg-gutter[data-rowhead="5"]').getBoundingClientRect().left)
  const barR = await page.evaluate(() => document.querySelector('.ol-rows').getBoundingClientRect().right)
  ok(gutterL >= barR - 1, `the row numbers moved right of the bar, not under it (${gutterL} ≥ ${barR})`)

  // − : rows 2-5 leave, row 6 takes row 2's place
  const shiftedTop5 = await rowTop(5)
  const shiftedTop1 = await rowTop(1)
  await click('.ol-rows .ol-toggle')
  ok(JSON.stringify(await rowsPresent([1, 2, 3, 4])) === '[]', 'clicking − removes rows 2-5 from the grid')
  const up = await rowTop(5)
  ok(Math.abs(up - shiftedTop1) < 1 && shiftedTop5 - up > 70,
    `row 6 moved up into row 2's place (${shiftedTop5} → ${up}, row 2 was at ${shiftedTop1})`)
  ok(await page.$eval('.ol-rows .ol-toggle', (b) => b.textContent) === '+', 'the button now reads +')
  ok(JSON.stringify((await outline('rows')).hidden) === '[[1,4]]', 'and the hidden rows are in the document')
  // ↓ from A1 skips the collapsed rows, as Excel's arrows do
  await click(cell(0, 0))
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(80)
  const cur = await page.evaluate(() => document.querySelector('.dg-sizer .dg-cursor')?.closest('.dg-row')?.dataset.row ?? null)
  ok(cur === '5', `↓ from A1 lands on A6, past the collapsed rows (row index ${cur})`)
  // + : back
  await click('.ol-rows .ol-toggle')
  ok(JSON.stringify(await rowsPresent([1, 2, 3, 4])) === '[1,2,3,4]', 'clicking + restores rows 2-5')
  ok(Math.abs((await rowTop(5)) - shiftedTop5) < 1, 'and row 6 is back where it was')
  ok(top1 !== null && top5 !== null, 'controls: rows measured before grouping')
}

console.log('nested group, level buttons, undo')
{
  await click(cell(2, 0))
  await click(cell(3, 0), { shift: true })
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await page.waitForTimeout(120)
  ok(JSON.stringify((await outline('rows')).levels) === '[[1,1,1],[2,3,2],[4,4,1]]', `nested: ${JSON.stringify((await outline('rows')).levels)}`)
  ok(JSON.stringify(await levelBtns('rows')) === '["1","2","3"]', 'a third level button')
  const before5 = await rowTop(5)
  await click('.ol-rows .ol-level[data-ol-level="1"]')
  ok(JSON.stringify(await rowsPresent([1, 2, 3, 4])) === '[]', 'level 1 collapses everything')
  ok(before5 - (await rowTop(5)) > 70, 'row 6 moved up')
  await click('.ol-rows .ol-level[data-ol-level="2"]')
  ok(JSON.stringify(await rowsPresent([1, 2, 3, 4])) === '[1,4]', `level 2 shows the outer group, inner stays shut (${await rowsPresent([1, 2, 3, 4])})`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(100)
  ok(JSON.stringify(await rowsPresent([1, 2, 3, 4])) === '[]', 'one undo goes back to level 1')
  await click('.ol-rows .ol-level[data-ol-level="3"]')
  ok(JSON.stringify(await rowsPresent([1, 2, 3, 4])) === '[1,2,3,4]', 'level 3 shows everything')
  ok(Math.abs((await rowTop(5)) - before5) < 1, 'row 6 back in place')
}

console.log('Data ▸ Ungroup, twice')
{
  await click(cell(1, 0))
  await click(cell(4, 0), { shift: true })
  await page.evaluate(() => document.querySelector('[data-act="ungroup"]').click())
  await page.waitForTimeout(80)
  await page.evaluate(() => document.querySelector('[data-act="ungroup"]').click())
  await page.waitForTimeout(120)
  ok(await outline('rows') === null, 'the outline is gone from the document')
  ok(await page.evaluate(() => document.querySelector('.ol-rows').hidden), 'and the bar with it')
}

console.log('columns C:D')
{
  await click('.dg-ch[data-ci="2"] .dg-letter')
  await click('.dg-ch[data-ci="3"] .dg-letter', { shift: true })
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await page.waitForTimeout(120)
  ok(JSON.stringify(await outline('cols')) === '{"levels":[[2,3,1]]}', `columns grouped: ${JSON.stringify(await outline('cols'))}`)
  ok(await outline('rows') === null, 'and NOT rows')
  const cL = await colLeft(2)
  const eL = await colLeft(4)
  await click('.ol-cols .ol-toggle')
  ok(await colLeft(2) === null && await colLeft(3) === null, 'collapsing removes C and D')
  const eNow = await colLeft(4)
  ok(Math.abs(eNow - cL) < 1 && eL - eNow > 150, `column E moved left into C's place (${eL} → ${eNow})`)
  await click('.ol-cols .ol-toggle')
  ok(Math.abs((await colLeft(4)) - eL) < 1, 'expanding puts E back')
}

ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
await browser.close()
console.log(`\n${failures ? `${failures} FAILURES` : 'ALL PASS'} (${checks} checks)`)
if (failures) process.exit(1)
