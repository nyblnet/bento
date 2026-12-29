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
//   6. the cursor is never on a collapsed cell: a collapse (or its undo) moves
//      it to a visible one, typing lands there, and Enter, Tab, arrows, ⌘↓ and
//      a range's own cycle step over the group;
//   7. Delete, Cut, Paste, Fill and Paste Special over a range that spans a
//      group change the hidden cells too (Excel's rule for grouped rows) and
//      SAY how many; a write that changes none says nothing;
//   8. a column picked by its letter is still that column after scrolling;
//   9. a crafted outline of 8,000 runs scrolls without freezing the page.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
import { NO_NET } from './lib/dash-no-net.mjs'
import { watchScreen } from './lib/dash-exact.mjs'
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

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: NO_NET })
await watchScreen(browser)
const errors = []
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const page = await ctx.newPage()
page.setDefaultTimeout(5000)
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

// A fresh sheet: A1:E9 hold their own addresses, rows 3-5 are one group.
const fresh = async (extra = {}) => {
  await page.evaluate((extra) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    const s = doc.sheets.find((x) => x.id === 'sheet-scratch')
    for (const k of ['rowOutline', 'colOutline', 'rows', 'cols']) delete s[k]
    s.cells = {}
    for (let r = 1; r <= 9; r++) for (const c of 'ABCDE') s.cells[c + r] = { v: c + r }
    Object.assign(s, { rowOutline: { levels: [[2, 4, 1]] } }, extra)
    window.bento.loadDoc(JSON.stringify(doc))
  }, extra)
  await page.waitForTimeout(150)
  if (!await page.$('.dg-canvas')) await click('.dx-tab[data-sheet="sheet-scratch"]')
  await page.evaluate(() => { const g = document.querySelector('.dg-scroll'); if (g) { g.scrollTop = 0; g.scrollLeft = 0 } })
  await page.waitForTimeout(100)
}
const val = (a) => page.evaluate((a) => {
  const c = window.bento.doc.sheets.find((x) => x.id === 'sheet-scratch').cells[a]
  return c?.f ?? c?.v ?? null
}, a)
/** the active cell as the reader sees it: a drawn, focusable cell with a real box */
const at = () => page.evaluate(() => {
  const el = document.querySelector('.dg-sizer .dg-cursor')
  return el && el.getBoundingClientRect().height > 0 ? el.dataset.key : null
})
const keys = async (...ks) => { for (const k of ks) { await page.keyboard.press(k); await page.waitForTimeout(40) } }
const type = async (text, k) => { await page.keyboard.type(text); if (k) await keys(k) }
const said = () => page.evaluate(() => /collapsed (rows or columns|group)/.exec(document.body.innerText)?.input
  .split('\n').find((l) => /collapsed (rows or columns|group)/.test(l)) ?? null)
const toggle = () => click('.ol-rows .ol-toggle')

console.log('the cursor is always on a cell you can see')
{
  await fresh()
  await click(cell(3, 1)) // B4
  await toggle()
  ok(await at() === 'B6', `collapsing around B4 moves the cursor to the row after the group (${await at()})`)
  await type('ZZ', 'Enter')
  ok(await val('B6') === 'ZZ' && await val('B4') === 'B4', `typing lands there, not nowhere (B6 ${await val('B6')}, B4 ${await val('B4')})`)
  await fresh()
  await click(cell(3, 0))
  await toggle()
  await keys('Delete')
  ok(await val('A4') === 'A4' && await val('A6') === null, `Delete after the collapse clears the visible cell only (A4 ${await val('A4')}, A6 ${await val('A6')})`)
  // an undo can collapse too: expand, go inside, take the expand back
  await fresh({ rowOutline: { levels: [[2, 4, 1]], hidden: [[2, 4]], collapsed: [5] } })
  await toggle()
  await click(cell(3, 2))
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(100)
  ok(await at() === 'C6', `an undo that collapses the group moves it as well (${await at()})`)
  // typing with the cursor scrolled out of the window
  await fresh()
  await click(cell(0, 0))
  await page.mouse.wheel(0, 3000)
  await page.waitForTimeout(150)
  await type('far', 'Enter')
  ok(await val('A1') === 'far', `typing with the cursor scrolled away goes to it (A1 ${await val('A1')})`)
}

console.log('text in the formula bar stays with its own cell')
{
  await fresh()
  await click(cell(3, 1)) // B4
  await click('.dx-fx-input')
  await page.keyboard.press('End')
  await page.keyboard.type('Q')
  await toggle()
  await keys('Enter')
  ok(await val('B4') === 'B4Q' && await val('B6') === 'B6', `an edit open in the bar when the group closes goes to B4 (B4 ${await val('B4')}, B6 ${await val('B6')})`)
  ok(await at() === 'B6', `and then the cursor moves to a cell you can see (${await at()})`)
}

console.log('entry running past the bottom of the window (no group)')
{
  await fresh({ rowOutline: undefined })
  await click(cell(26, 0))
  const bad = []
  for (let r = 27; r <= 50; r++) { await page.keyboard.type(`x${r}`, { delay: 15 }); await keys('Enter') }
  for (let r = 27; r <= 50; r++) if (await val(`A${r}`) !== `x${r}`) bad.push(`A${r}=${await val(`A${r}`)}`)
  ok(!bad.length, `x27⏎ … x50⏎ lands whole in A27:A50 (${bad.length} wrong: ${bad.slice(0, 4)})`)
  // an edit scrolled in one jump back to where a typed-into cell once took it
  await page.mouse.wheel(0, 3000); await page.waitForTimeout(120)
  await page.evaluate(() => { document.querySelector('.dg-scroll').scrollTop = 0 }); await page.waitForTimeout(80)
  await click(cell(1, 0)); await page.mouse.wheel(0, 3000); await page.waitForTimeout(120)
  await type('a', 'Enter')
  await page.mouse.wheel(0, 3000); await page.waitForTimeout(150)
  const seen = await page.evaluate(() => Number([...document.querySelectorAll('.dg-sizer .dg-row')].at(-5).dataset.row))
  await click(cell(seen - 8, 0)); await page.keyboard.type('hey')
  await page.evaluate(() => { document.querySelector('.dg-scroll').scrollTop = 0 }); await page.waitForTimeout(200)
  ok(await rowTop(0) !== null, 'a jump to the top during an edit still draws row 1')
  await keys('Escape')
}

console.log('Enter, Tab, arrows and jumps step over a group')
const SHUT = { rowOutline: { levels: [[2, 4, 1]], hidden: [[2, 4]], collapsed: [5] }, colOutline: { levels: [[1, 2, 1]], hidden: [[1, 2]], collapsed: [3] } }
{
  await fresh(SHUT)
  await click(cell(1, 0)) // A2, with rows 3-5 and columns B:C shut
  await type('x', 'Enter'); await type('y', 'Enter')
  ok(await val('A2') === 'x' && await val('A6') === 'y' && await val('A3') === 'A3', `x⏎ y⏎ from A2 fills A2 and A6 (${await val('A2')}, ${await val('A3')}, ${await val('A6')})`)
  await click(cell(6, 0))
  await type('p', 'Tab'); await type('q', 'Enter')
  ok(await val('A7') === 'p' && await val('D7') === 'q' && await val('B7') === 'B7', `p⇥ q⏎ from A7 fills A7 and D7 (${await val('B7')}, ${await val('D7')})`)
  ok(await at() === 'A8', `and Enter still comes home to column A (${await at()})`)
  await click(cell(5, 3)) // D6
  await keys('Shift+Enter'); const up = await at()
  await keys('Shift+Tab'); const left = await at()
  ok(up === 'D2' && left === 'A2', `⇧Enter and ⇧Tab step back over it (${up}, ${left})`)
  await keys('ArrowRight'); const right = await at()
  await keys('ArrowDown'); const down = await at()
  ok(right === 'D2' && down === 'D6', `arrows cross both ways (${right}, ${down})`)
  await fresh({ rowOutline: { levels: [[6, 8, 1]], hidden: [[6, 8]], collapsed: [9] } })
  await click(cell(0, 0))
  await keys('Control+ArrowDown')
  ok(await at() === 'A6', `ctrl+↓ stops on the last row SHOWING when the rest are collapsed (${await at()})`)
  await fresh(SHUT)
  await click(cell(1, 0)); await click(cell(5, 3), { shift: true }) // A2:D6
  const walk = []
  for (let i = 0; i < 4; i++) { await keys('Enter'); walk.push(await at()) }
  ok(walk.join() === 'A6,D2,D6,A2', `Enter inside A2:D6 cycles its four visible cells (${walk})`)
}

{
  await fresh({ colOutline: { levels: [[0, 0, 1]], hidden: [[0, 0]], collapsed: [1] } })
  await click(cell(1, 1)) // B2, with column A shut
  await keys('Shift+Tab')
  ok(await page.evaluate(() => !document.activeElement?.closest('.dg-sizer')), 'Shift+Tab with only collapsed columns to the left leaves the grid')
  const cells = { A1: { v: 1 } }
  for (let r = 10; r <= 20; r++) cells[`A${r}`] = { v: r }
  await fresh({ cells, rowOutline: { levels: [[9, 13, 1]], hidden: [[9, 13]], collapsed: [14] } })
  await click(cell(0, 0)); await keys('Control+ArrowDown')
  ok(await at() === 'A15', `ctrl+↓ over blanks into a block whose top is collapsed stops on its first visible cell (${await at()})`)
  await fresh({ rowOutline: undefined })
  await click('.dg-ch[data-ci="2"] .dg-letter'); await keys('Shift+ArrowRight', 'Alt+Shift+ArrowRight')
  ok(JSON.stringify(await outline('cols')) === '{"levels":[[2,3,1]]}', `a letter then Shift+→ groups both columns (${JSON.stringify(await outline('cols'))})`)
}

console.log('hidden cells are changed as in Excel, and said')
{
  const range = async () => { await fresh({ rowOutline: SHUT.rowOutline }); await click(cell(1, 0)); await click(cell(5, 0), { shift: true }) }
  await range()
  await keys('Delete')
  ok(await val('A4') === null && /\b3\b/.test(await said() ?? ''), `Delete over A2:A6 clears the 3 hidden cells and says so (${await said()})`)
  await page.evaluate(() => window.bento.undo()); await page.waitForTimeout(60)
  ok(await val('A4') === 'A4', 'and one undo puts them back')
  await range()
  await keys('Control+d')
  ok(await val('A4') === 'A2' && /\b3\b/.test(await said() ?? ''), `Fill down does the same (A4 ${await val('A4')}; ${await said()})`)
  await range()
  await page.evaluate(() => document.querySelector('.dg-sizer .dg-cursor').dispatchEvent(new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, bubbles: true })))
  await page.waitForTimeout(80)
  ok(await val('A4') === null && /\b3\b/.test(await said() ?? ''), `Cut does the same (${await said()})`)
  const paste = (text) => page.evaluate((text) => {
    const dt = new DataTransfer(); dt.setData('text/plain', text)
    document.querySelector('.dg-sizer .dg-cursor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, text)
  await fresh({ rowOutline: SHUT.rowOutline })
  await click(cell(1, 0))
  await paste('1\n2\n3\n4\n5'); await page.waitForTimeout(80)
  ok(await val('A4') === 3 && await val('A6') === 5 && /\b3\b/.test(await said() ?? ''), `Paste runs through the group and says so (A4 ${await val('A4')}; ${await said()})`)
  await fresh({ rowOutline: SHUT.rowOutline })
  await click(cell(6, 0))
  await paste('9'); await page.waitForTimeout(80)
  ok(await val('A7') === 9 && await said() === null, `a paste that touches nothing hidden says nothing (${await said()})`)
}

console.log('a column picked by its letter, then scrolled')
{
  await fresh({ rowOutline: undefined })
  await click('.dg-ch[data-ci="2"] .dg-letter')
  await page.mouse.move(500, 500)
  await page.mouse.wheel(0, 3000)
  await page.waitForTimeout(150)
  await keys('Alt+Shift+ArrowRight')
  await page.waitForTimeout(80)
  ok(JSON.stringify(await outline('cols')) === '{"levels":[[2,2,1]]}' && !(await outline('rows'))?.levels,
    `groups column C, not the rows (cols ${JSON.stringify(await outline('cols'))}, rows ${JSON.stringify(await outline('rows'))})`)
}

console.log('a crafted outline does not freeze the page')
{
  const runs = Array.from({ length: 8000 }, (_, i) => [i * 2, i * 2, 1])
  const time = () => page.evaluate(() => {
    const sc = document.querySelector('.dg-scroll')
    const t0 = performance.now()
    for (let i = 1; i <= 3; i++) { sc.scrollTop = i * 40; sc.dispatchEvent(new Event('scroll')); sc.getBoundingClientRect() }
    return new Promise((done) => requestAnimationFrame(() => setTimeout(() => done((performance.now() - t0) / 3), 0)))
  })
  const cells = { XFD1: { v: 'far' }, A900000: { v: 'deep' } }
  await fresh({ rowOutline: undefined, cells })
  const plain = await time()
  await fresh({ cells, colOutline: { levels: runs, hidden: runs.map(([a, b]) => [a, b]) }, rowOutline: { levels: [[5, 900000, 1]], hidden: [[5, 900000]] } })
  const crafted = await time()
  // measured here: about 18,000 ms a scroll before, tens now; the bound is wide for a slow runner
  ok(crafted < 1000, `8,000 column runs and 900,000 hidden rows: ${Math.round(crafted)} ms a scroll (${Math.round(plain)} ms with no outline)`)
}

ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
await browser.close()
console.log(`\n${failures ? `${failures} FAILURES` : 'ALL PASS'} (${checks} checks)`)
if (failures) process.exit(1)
