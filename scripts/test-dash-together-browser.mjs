// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Dash features that only meet each other, in the packaged document: what is
// drawn and what the keyboard does when two of them share a cell. The rules
// are in scripts/test-dash-together.ts.
//
//   npm run build:single --prefix dash && node scripts/test-dash-together-browser.mjs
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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']) // the headless shell grants neither by itself
const page = await ctx.newPage()
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(SHELL)
await page.waitForSelector('.dg-h[data-col]')
await page.locator('.dx-tab[data-sheet="sheet-scratch"]').click()

const load = async (sheets) => {
  await page.evaluate((sheets) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    for (const k of ['views', 'story', 'chart', 'measures', 'names']) delete doc[k]
    window.bento.loadDoc(JSON.stringify({ ...doc, sheets }))
  }, sheets)
  await page.waitForTimeout(200)
  if (!await page.$('.dg-canvas')) await page.locator('.dx-tab').first().click()
  await page.waitForTimeout(150)
}
const grid = (cells, extra = {}) => ({ id: 'sheet-scratch', name: 'Grid', kind: 'canvas', cells, ...extra })
const cellAt = (key) => page.locator(`.dg-sizer [data-key="${key}"]:not([aria-hidden])`).first()
const click = async (key, opts) => { await cellAt(key).click(opts); await page.waitForTimeout(80) }
const doc = (f, arg) => page.evaluate(f, arg)
const val = (a) => doc((a) => { const c = window.bento.doc.sheets[0].cells[a]; return c?.f ?? c?.v ?? null }, a)
const press = async (...ks) => { for (const k of ks) { await page.keyboard.press(k); await page.waitForTimeout(60) } }
const text = () => page.evaluate(() => document.body.innerText)

console.log('a merged cell draws whatever an ordinary one would')
{
  await load([grid({
    A1: { v: 1 }, A2: { v: 5 }, A3: { v: 3 },
    C1: { f: '=SPARKLINE(A1:A3)' }, C4: { f: '=HYPERLINK("https://example.com/","Site")' },
    C7: { v: true, check: true }, C10: { v: -5, format: '0;[Red]0' }, C13: { v: 'Open' },
  }, {
    merges: [0, 3, 6, 9, 12].map((r) => ({ r0: r, c0: 2, r1: r + 1, c1: 3 })),
    validations: [{ ref: 'C13:C13', rule: { kind: 'list', list: ['Open', 'Won'] } }],
  })])
  const spark = await page.evaluate(() => {
    const m = document.querySelector('.dg-merge[data-key="C1"]'); const p = m?.querySelector('svg')
    return p ? [p.getBoundingClientRect().width, m.getBoundingClientRect().width] : null
  })
  ok(spark && spark[0] > spark[1] * 0.9 && spark[1] > 150, `a sparkline fills the merged width (${spark})`)
  ok(await cellAt('C4').locator('.dg-linkgo').count() === 1, 'a link has its ↗')
  ok(await cellAt('C7').locator('[role="checkbox"][aria-checked="true"]').count() === 1, 'a checkbox is a checkbox')
  await cellAt('C7').locator('[role="checkbox"]').click(); await page.waitForTimeout(80)
  ok(await val('C7') === false, `and a click unticks it (${await val('C7')})`)
  const red = await page.evaluate(() => getComputedStyle(document.querySelector('.dg-merge[data-key="C10"]')).color)
  ok(/^rgb\((1[5-9]\d|2\d\d), ?\d{1,2},/.test(red), `a [Red] number is red (${red})`)
  ok(await cellAt('C13').locator('.dv-arrow').count() === 1, 'a dropdown has its arrow')
}

console.log('a merge and a collapsed group')
{
  await load([grid({ A1: { v: 'top' }, B3: { v: 'title' }, A6: { v: 'end' } }, {
    merges: [{ r0: 2, c0: 1, r1: 4, c1: 2 }], rowOutline: { levels: [[2, 3, 1]], hidden: [[2, 3]], collapsed: [4] },
  })])
  const h = await page.evaluate(() => document.querySelector('.dg-merge')?.getBoundingClientRect().height)
  ok(h > 15 && h < 25, `a merge over two hidden rows is one row tall (${h}px)`)
  await click('B3'); await page.keyboard.type('new'); await press('Enter')
  ok(await val('B3') === 'new', `and still takes typing (${await val('B3')})`)
  await load([grid({ B3: { v: 'title' } }, {
    merges: [{ r0: 2, c0: 1, r1: 3, c1: 2 }], rowOutline: { levels: [[2, 3, 1]], hidden: [[2, 3]], collapsed: [4] },
  })])
  ok(await page.locator('.dg-merge').count() === 0, 'a merge wholly inside the group is hidden with it')
}

console.log('a table on the grid, and the tools around it')
const table = { id: 't', name: 'Table1', kind: 'table', placed: { on: 'sheet-scratch', r: 1, c: 1 }, rids: [[1, 3]], steps: [],
  columns: [{ id: 'n', name: 'Name', type: 'text' }, { id: 'a', name: 'Amount', type: 'number' }],
  data: { n: { enc: 'raw', v: ['Ann Lee', 'Bo Kim', 'Cy Doe'] }, a: { enc: 'raw', v: [1, 2, 3] } } }
{
  await load([grid({ A1: { v: 'x' }, B3: { v: '  under  ' }, F1: { v: '  pad ' } }, { merges: [{ r0: 2, c0: 1, r1: 3, c1: 2 }] }), table])
  ok(await page.locator('.dg-merge').count() === 0 && (await cellAt('B3').innerText()).includes('Ann Lee'), 'a merge under the table is hidden, and the table shows')
  await click('B3'); await click('C4', { modifiers: ['Shift'] })
  await page.evaluate(() => document.querySelector('[data-merge="cells"]')?.click()); await page.waitForTimeout(100)
  ok(/Cells in a table can.t be merged/.test(await text()), 'cells in the table refuse to merge, and say why')
  await press('Control+a')
  await page.evaluate(() => document.querySelector('[data-act="trim"]').click()); await page.waitForTimeout(150)
  ok(await val('F1') === 'pad' && await val('B3') === '  under  ', `Trim cleans the grid and leaves cells hidden under the table (${JSON.stringify(await val('B3'))})`)
  ok(await doc(() => window.bento.doc.sheets[1].data.n.v[0]) === 'Ann Lee', 'and the table')
}
{
  await load([grid({}, { protect: { mode: 'block' } }), table])
  await click('B3'); await page.keyboard.type('hack'); await press('Enter', 'Escape')
  ok(await doc(() => JSON.stringify(window.bento.doc.sheets[1].data.n.v)) === '["Ann Lee","Bo Kim","Cy Doe"]', 'a table on a protected sheet is protected')
}

{
  await load([grid({ B3: { v: 'under' } }), table])
  const names = () => doc(() => JSON.stringify([window.bento.doc.sheets[1].data.n.v, window.bento.doc.sheets[1].data.a.v]))
  const was = await names()
  await click('A3'); await click('C5', { modifiers: ['Shift'] })
  await page.evaluate(() => document.querySelector('[data-act="checkbox"]').click()); await page.waitForTimeout(120)
  ok(await names() === was && await doc(() => window.bento.doc.sheets[0].cells.A3?.check === true), `Insert Checkbox over the table's edge makes boxes beside it and leaves its values (${await names()})`)
  await load([grid({ B3: { v: false, check: true } }), table])
  await click('B3'); await press('Space', 'Escape')
  ok(await names() === was, 'Space on the table does not tick a checkbox hidden under it')
  await load([grid({ B3: { v: 'under' } }), table])
  await click('B3'); await click('C3', { modifiers: ['Shift'] }); await press('Control+r')
  ok(!(await names()).includes('under'), `Ctrl+R in the table copies what it shows (${await names()})`)
}

{
  const t2 = JSON.parse(JSON.stringify(table)); t2.data.a.v = [null, 2, 3]
  await load([grid({}), t2])
  await click('C3'); await click('C5', { modifiers: ['Shift'] }); await press('Control+d')
  const v = await doc(() => JSON.stringify(window.bento.doc.sheets[1].data.a.v))
  ok(v === '[null,null,null]', `Ctrl+D copies a blank down a table's column (${v})`)
  await press('Control+z')
  ok(await doc(() => JSON.stringify(window.bento.doc.sheets[1].data.a.v)) === '[null,2,3]', 'and one undo brings the numbers back')
  await click('E1'); await click('E2', { modifiers: ['Shift'] }); await press('Control+c')
  await click('C4'); await press('Control+v'); await page.waitForTimeout(100)
  const w = await doc(() => JSON.stringify(window.bento.doc.sheets[1].data.a.v))
  ok(w === '[null,null,null]', `and pasting blank cells over them clears them (${w})`)
}

console.log('merges and the ways to write many cells')
{
  await load([grid({ D1: { f: '=SUM(A1:B2)' } }, { merges: [{ r0: 0, c0: 0, r1: 1, c1: 1 }] })])
  const covered = () => doc(() => JSON.stringify(['B1', 'A2', 'B2'].map((k) => window.bento.doc.sheets[0].cells[k] ?? null)))
  await click('A1'); await page.keyboard.type('5'); await press('Control+Enter')
  ok(await val('A1') === 5 && await covered() === '[null,null,null]', `Ctrl+Enter on a merge writes its one cell (${await covered()})`)
  await page.evaluate(() => document.querySelector('[data-act="checkbox"]').click()); await page.waitForTimeout(100)
  ok(await covered() === '[null,null,null]', `and so does Insert Checkbox (${await covered()})`)
  await load([grid({ A1: { v: 9 } }, { merges: [{ r0: 0, c0: 1, r1: 0, c1: 2 }] })])
  await click('A1'); await click('B1', { modifiers: ['Shift'] }); await press('Control+r')
  ok(await val('C1') === null && /merged cells need to be the same size/.test(await text()), 'Ctrl+R across a merge is refused with a reason, as Ctrl+D is')
}

console.log('a refused edit does not report success')
{
  await load([grid({ A1: { v: 'Ann Lee' }, B1: { v: 'Ann' }, A2: { v: 'Bo Kim' }, A3: { v: 'Cy Doe' } }, { protect: { mode: 'block' } })])
  await click('B1'); await press('Control+e'); await page.waitForTimeout(150)
  ok(await val('B2') === null && !/Flash Fill changed/.test(await text()), 'Flash Fill on a protected sheet')
  await page.keyboard.press('Escape')
}

console.log('the palette makes the sheet it names')
{
  await load([grid({})])
  const kinds = () => doc(() => window.bento.doc.sheets.map((s) => s.kind).join())
  for (const [q, want] of [['new dataset', 'canvas,table'], ['new spreadsheet', 'canvas,table,canvas']]) {
    await press('Control+k'); await page.keyboard.type(q); await page.waitForTimeout(120); await press('Enter'); await page.waitForTimeout(150)
    ok(await kinds() === want, `“${q}” (${await kinds()})`)
  }
  await page.locator('.dx-tab').first().click(); await page.waitForTimeout(100)
}

console.log('names, formulas and keys together')
{
  await load([grid({ A1: { v: 2 }, A2: { v: 3 }, A4: { v: 'a' } })])
  await click('B1')
  await page.keyboard.type('=SUM'); await page.waitForTimeout(120)
  ok(await page.locator('[role="listbox"] [role="option"]').count() > 0, 'typing =SUM offers functions')
  await press('Tab'); await page.keyboard.type('A1:A2)'); await press('Enter')
  ok(await val('B1') === '=SUM(A1:A2)', `Tab completes it (${await val('B1')})`)
  await press('Control+k'); await page.waitForTimeout(120)
  ok(await page.locator('[role="dialog"] input').count() === 1, '⌘K still opens the palette')
  await press('Escape')
  await click('A3'); await press('Alt+Equal'); await page.waitForTimeout(80); await press('Enter')
  ok(await val('A3') === '=SUM(A1:A2)', `Alt+= still totals the column (${await val('A3')})`)
}

console.log('the starter opens clean')
{
  await page.reload(); await page.waitForSelector('.dg-h[data-col]')
  const n = await page.locator('.dx-tab').count()
  for (let i = 0; i < n; i++) { await page.locator('.dx-tab').nth(i).click(); await page.waitForTimeout(120) }
  ok(n >= 3, `every tab opens (${n})`)
}
ok(errors.length === 0, `no page errors (${errors.slice(0, 3).join(' | ')})`)
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
