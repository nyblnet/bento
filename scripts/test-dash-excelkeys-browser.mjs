// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Excel's keyboard and fill muscle memory, pressed with a real keyboard and
// dragged with a real mouse, in the packaged single-file build.
//
//   npm run build:single --prefix dash && node scripts/test-dash-excelkeys-browser.mjs
//
// WHAT THIS PROVES — the first ten minutes of an Excel user, on a SPREADSHEET
// sheet and on a DATASET:
//   ⌘/ctrl+Arrow (Excel's edge rule, a blank start cell included), ⌘⇧Arrow,
//   ⌘Home / ⌘End (the last USED cell, not the frontier), ⇧Space / ⌘Space,
//   ⌘D and ⌘R (a single cell copies from above / from the left), ⌘Enter while
//   typing (the entry fills the whole selection), ⌘; and ⌘⇧; (today / now, as
//   static values), Alt+= (AutoSum over the numbers above, else to the left),
//   ⌘` (show formulas, view only), F2 (caret at the END), ⇧F2 (a comment, on a
//   dataset), ⌘1 (the format panel), the fill handle's series (Mon → Tue,
//   January → February, Q4 → Q1, Item 1 → Item 2, dates, 1,2 → 3,4; a single
//   number copies and ctrl-drag counts), and a double-click on the fill handle
//   (down to the neighbouring column's extent).
//
// Every assertion reads the DOCUMENT (window.bento.doc) or rendered DOM after a
// trusted key or mouse event — never a style it wrote itself.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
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
  : sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)
const MOD = 'Control'

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: NO_NET })
await watchScreen(browser)
const errors = []
const SCRATCH = 'sheet-scratch'

async function fresh(canvas = true) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForSelector('.dg-h[data-col]')
  await page.waitForTimeout(250)
  if (canvas) {
    await page.click(`.dx-tab[data-sheet="${SCRATCH}"]`)
    await page.waitForSelector('.dg-canvas .dg-h.dg-ch')
    await page.waitForTimeout(100)
  }
  return { ctx, page }
}

/** Replace every cell of the scratch spreadsheet with `cells`. */
async function setCells(page, cells) {
  await page.evaluate(({ id, cells }) => {
    const s = window.bento.doc.sheets.find((x) => x.id === id)
    const all = {}
    for (const k of Object.keys(s.cells)) all[k] = null
    Object.assign(all, cells)
    window.bento.commit({ op: 'setCanvasCells', sheet: id, cells: all })
  }, { id: SCRATCH, cells })
  await page.waitForTimeout(80)
}
const cv = (page, key) => page.evaluate(({ id, key }) =>
  window.bento.doc.sheets.find((x) => x.id === id).cells[key] ?? null, { id: SCRATCH, key })
const val = async (page, key) => { const c = await cv(page, key); return c ? (c.f ?? c.v ?? null) : null }
const cellSel = (r, c) => `.dg-sizer .dg-row[data-row="${r}"] .dg-cell[data-ci="${c}"]`
async function clickCell(page, r, c, modifiers = []) {
  if (!(await page.$(cellSel(r, c)))) {
    await page.evaluate(() => document.querySelector('.dg-scroll')?.scrollTo(0, 0))
    await page.waitForTimeout(80)
  }
  for (const m of modifiers) await page.keyboard.down(m)
  const b = await page.locator(cellSel(r, c)).first().boundingBox()
  await page.mouse.click(b.x + Math.min(20, b.width / 2), b.y + b.height / 2)
  for (const m of modifiers) await page.keyboard.up(m)
  await page.waitForTimeout(50)
}
const press = async (page, k) => { await page.keyboard.press(k); await page.waitForTimeout(60) }
// the name box is an input now (namebox.ts); older builds drew a label
const ref = (page) => page.$eval('.dx-ref', (e) => (e.value ?? e.textContent).trim())
const selCount = (page) => page.$$eval('.dg-sizer .dg-cell[aria-selected="true"]', (els) => els.length)
const editorText = (page) => page.evaluate(() => document.querySelector('.dg-editing')?.textContent ?? null)
const caretAtEnd = (page) => page.evaluate(() => {
  const ed = document.querySelector('.dg-editing')
  const s = getSelection()
  if (!ed || !s || !s.rangeCount) return null
  const r = s.getRangeAt(0)
  const probe = document.createRange()
  probe.selectNodeContents(ed)
  probe.setStart(r.endContainer, r.endOffset)
  return r.collapsed && probe.toString() === ''
})
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Drag the fill handle from the current selection down to row `r2` (0-based). */
async function dragHandle(page, r2, c, { ctrl = false } = {}) {
  const h = await page.locator('.dg-handle').first().boundingBox()
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  const t = await page.locator(cellSel(r2, c)).first().boundingBox()
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 4 })
  if (ctrl) await page.keyboard.down(MOD)
  await page.mouse.up()
  if (ctrl) await page.keyboard.up(MOD)
  await page.waitForTimeout(80)
}

/** One section; a throw is a failure, and the next section still runs. */
async function section(fn) {
  try { await fn() } catch (e) { ok(false, `section threw: ${String(e?.message ?? e).split('\n')[0]}`) }
}

// ── 1. moving and selecting on a spreadsheet ─────────────────────────────────
console.log('spreadsheet: ⌘arrow, ⌘⇧arrow, ⌘Home/End, ⇧Space, ⌘Space')
await section(async () => {
  const { ctx, page } = await fresh()
  // A1:A5 = 1..5, A6 blank, A7:A8 = 7,8; C10 is the last used cell
  await setCells(page, { A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, A4: { v: 4 }, A5: { v: 5 },
    A7: { v: 7 }, A8: { v: 8 }, B1: { v: 'b' }, B2: { v: 'b2' }, C10: { v: 'last' } })
  await clickCell(page, 0, 0)
  ok(await ref(page) === 'A1', 'control: the click put the cursor on A1')
  await press(page, `${MOD}+ArrowDown`)
  ok(await ref(page) === 'A5', `⌘↓ from inside a block lands on its last cell (${await ref(page)})`)
  await press(page, `${MOD}+ArrowDown`)
  ok(await ref(page) === 'A7', `⌘↓ from the end of a block crosses the blank to the next block (${await ref(page)})`)
  await clickCell(page, 5, 0)
  await press(page, `${MOD}+ArrowDown`)
  ok(await ref(page) === 'A7', `⌘↓ from a BLANK cell stops at the FIRST cell of the next block, as Excel does (${await ref(page)})`)
  await clickCell(page, 6, 0)
  await press(page, `${MOD}+ArrowUp`)
  ok(await ref(page) === 'A5', `⌘↑ from the top of a block crosses back to the previous block (${await ref(page)})`)
  await press(page, `${MOD}+ArrowUp`)
  ok(await ref(page) === 'A1', `⌘↑ runs to the top of the block (${await ref(page)})`)
  await clickCell(page, 0, 0)
  await press(page, `${MOD}+ArrowRight`)
  ok(await ref(page) === 'B1', `⌘→ runs to the end of the row's block (${await ref(page)})`)
  await clickCell(page, 0, 0)
  await press(page, `${MOD}+Shift+ArrowDown`)
  ok(await selCount(page) === 5 && await ref(page) === 'A1', `⌘⇧↓ selects A1:A5 and leaves the cursor on A1 (${await selCount(page)} cells, ${await ref(page)})`)
  await press(page, `${MOD}+End`)
  ok(await ref(page) === 'C10', `⌘End goes to the last USED cell, not the frontier (${await ref(page)})`)
  await press(page, `${MOD}+Home`)
  ok(await ref(page) === 'A1', `⌘Home goes to A1 (${await ref(page)})`)
  // ⇧Space selects the ROW: Delete then empties A2 and B2 and nothing else
  await clickCell(page, 1, 0)
  await press(page, 'Shift+Space')
  ok(await editorText(page) === null, '⇧Space does not open an editor')
  await press(page, 'Delete')
  ok(await val(page, 'A2') === null && await val(page, 'B2') === null && await val(page, 'A3') === 3,
    '⇧Space then Delete clears row 2 only')
  await page.evaluate(() => window.bento.undo())
  await clickCell(page, 2, 1)
  await press(page, `${MOD}+Space`)
  await press(page, 'Delete')
  ok(await val(page, 'B1') === null && await val(page, 'A1') === 1, '⌘Space then Delete clears column B only')
  await ctx.close()
})

// ── 2. fills from the keyboard on a spreadsheet ──────────────────────────────
console.log('spreadsheet: ⌘D, ⌘R, ⌘Enter')
await section(async () => {
  const { ctx, page } = await fresh()
  await setCells(page, { A1: { v: 10 }, A2: { v: 20 }, B1: { f: '=A1*2' }, D1: { v: 'r' } })
  // ⌘D over a block copies its top row
  await clickCell(page, 0, 0)
  await press(page, 'Shift+ArrowDown'); await press(page, 'Shift+ArrowDown')
  await press(page, `${MOD}+d`)
  ok(await val(page, 'A2') === 10 && await val(page, 'A3') === 10, '⌘D over A1:A3 copies A1 down')
  // ⌘D on ONE cell copies the cell above, as Excel does
  await clickCell(page, 1, 1)
  await press(page, `${MOD}+d`)
  ok(await val(page, 'B2') === '=A2*2', `⌘D on a single cell copies the cell ABOVE, references moved (${await val(page, 'B2')})`)
  // ⌘R over a block copies its left column, formulas moved by columns
  await clickCell(page, 0, 1)
  await press(page, 'Shift+ArrowRight')
  await press(page, `${MOD}+r`)
  ok(await val(page, 'C1') === '=B1*2', `⌘R over B1:C1 copies B1 right, references moved one column (${await val(page, 'C1')})`)
  // ⌘R on ONE cell copies the cell to the left
  await clickCell(page, 0, 4)
  await press(page, `${MOD}+r`)
  ok(await val(page, 'E1') === 'r', `⌘R on a single cell copies the cell to its LEFT (${await val(page, 'E1')})`)
  ok(await val(page, 'D1') === 'r', 'and leaves the source alone')
  // ⌘Enter while typing: the entry fills every selected cell, the selection stays
  await clickCell(page, 4, 5)
  await press(page, 'Shift+ArrowDown'); await press(page, 'Shift+ArrowDown')
  await page.keyboard.type('hi')
  await press(page, `${MOD}+Enter`)
  ok(await val(page, 'F5') === 'hi' && await val(page, 'F6') === 'hi' && await val(page, 'F7') === 'hi',
    `⌘Enter fills F5:F7 with the typed entry (${await val(page, 'F5')}, ${await val(page, 'F6')}, ${await val(page, 'F7')})`)
  ok(await selCount(page) === 3 && await ref(page) === 'F5', `and the selection stays on F5:F7 (${await selCount(page)} cells, ${await ref(page)})`)
  await page.keyboard.type('=A1')
  await press(page, `${MOD}+Enter`)
  ok(await val(page, 'F5') === '=A1' && await val(page, 'F7') === '=A3',
    `a formula entered with ⌘Enter is relative in every cell (${await val(page, 'F5')} … ${await val(page, 'F7')})`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(60)
  ok(await val(page, 'F7') === 'hi', '⌘Enter is ONE undo step')
  await ctx.close()
})

// ── 3. stamps, AutoSum, show formulas, F2 ────────────────────────────────────
console.log('spreadsheet: ⌘; ⌘⇧; Alt+= ⌘` F2')
await section(async () => {
  const { ctx, page } = await fresh()
  await setCells(page, { A1: { v: 'Amount' }, A2: { v: 1 }, A3: { v: 2 }, A4: { v: 3 },
    B6: { v: 4 }, C6: { v: 5 }, E1: { f: '=1+1' }, E2: { v: 'abc' } })
  await clickCell(page, 0, 6)
  await press(page, `${MOD}+;`)
  const today = iso(new Date())
  ok(await editorText(page) === today, `⌘; opens the editor holding today's date (${await editorText(page)})`)
  await press(page, 'Enter')
  const g1 = await cv(page, 'G1')
  ok(g1?.v === today && typeof g1?.format === 'string' && !g1?.f, `Enter stores it as a STATIC date with a date format (${JSON.stringify(g1)})`)
  await clickCell(page, 1, 6)
  await press(page, `${MOD}+Shift+;`)
  const typedTime = await editorText(page)
  ok(/^\d{2}:\d{2}$/.test(typedTime ?? ''), `⌘⇧; opens the editor holding the time now (${typedTime})`)
  await press(page, 'Enter')
  const g2 = await cv(page, 'G2')
  ok(g2?.v === typedTime && !g2?.f, `Enter stores it as a static time (${JSON.stringify(g2)})`)
  // AutoSum above: the contiguous numbers up to the header
  await clickCell(page, 4, 0)
  await press(page, 'Alt+=')
  ok(await editorText(page) === '=SUM(A2:A4)', `Alt+= below a column of numbers proposes =SUM(A2:A4) (${await editorText(page)})`)
  await press(page, 'Enter')
  ok(await val(page, 'A5') === '=SUM(A2:A4)', 'Enter commits the AutoSum')
  ok((await page.locator(cellSel(4, 0)).textContent()).trim() === '6', 'and it computes 6')
  // AutoSum to the left when nothing numeric is above
  await clickCell(page, 5, 3)
  await press(page, 'Alt+=')
  ok(await editorText(page) === '=SUM(B6:C6)', `Alt+= right of a row of numbers sums to the left (${await editorText(page)})`)
  await press(page, 'Escape')
  // show formulas
  ok((await page.locator(cellSel(0, 4)).textContent()).trim() === '2', 'control: E1 shows its value')
  await press(page, `${MOD}+\``)
  ok((await page.locator(cellSel(0, 4)).textContent()).trim() === '=1+1', `⌘\` shows the formula in the cell (${(await page.locator(cellSel(0, 4)).textContent()).trim()})`)
  ok((await page.locator(cellSel(1, 4)).textContent()).trim() === 'abc', 'a plain value still shows itself')
  ok(await val(page, 'E1') === '=1+1', 'the document is untouched — it is a view')
  await press(page, `${MOD}+\``)
  ok((await page.locator(cellSel(0, 4)).textContent()).trim() === '2', '⌘` again shows values')
  // F2: caret at the end, so typing appends
  await clickCell(page, 1, 4)
  await press(page, 'F2')
  ok(await editorText(page) === 'abc', 'F2 opens the editor with the cell\'s content')
  ok(await caretAtEnd(page) === true, 'with the caret at the END, not the content selected')
  await page.keyboard.type('d')
  await press(page, 'Enter')
  ok(await val(page, 'E2') === 'abcd', `typing after F2 appends (${await val(page, 'E2')})`)
  // ⌘1: the format panel
  await clickCell(page, 0, 0)
  const shut = () => page.evaluate(() => document.querySelector('.dp-right')?.classList.contains('dp-shut'))
  if (!(await shut())) await press(page, ']')
  ok(await shut() === true, 'control: the properties panel is shut')
  await press(page, `${MOD}+1`)
  ok(await shut() === false, '⌘1 opens the properties panel')
  const cellSection = await page.evaluate(() => {
    const h = [...document.querySelectorAll('.dp-section')].find((e) => e.textContent === 'Cell')
    if (!h) return false
    const r = h.getBoundingClientRect()
    // on screen, not merely laid out inside a shut panel
    return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth &&
      !h.closest('.dp-shut') && getComputedStyle(h).visibility !== 'hidden'
  })
  ok(cellSection, '⌘1 opens the panel on its Cell section')
  await ctx.close()
})

// ── 4. the fill handle ───────────────────────────────────────────────────────
console.log('spreadsheet: the fill handle')
await section(async () => {
  const { ctx, page } = await fresh()
  const cases = [
    ['Mon', ['Tue', 'Wed']], ['January', ['February', 'March']], ['Jan', ['Feb', 'Mar']],
    ['Q3', ['Q4', 'Q1']], ['Item 1', ['Item 2', 'Item 3']], ['2026-01-31', ['2026-02-01', '2026-02-02']],
  ]
  const cells = {}
  cases.forEach(([seed], i) => { cells[`${String.fromCharCode(65 + i)}1`] = { v: seed } })
  await setCells(page, cells)
  for (let i = 0; i < cases.length; i++) {
    const [seed, want] = cases[i]
    const L = String.fromCharCode(65 + i)
    await clickCell(page, 0, i)
    await dragHandle(page, 2, i)
    const got = [await val(page, `${L}2`), await val(page, `${L}3`)]
    ok(JSON.stringify(got) === JSON.stringify(want), `fill handle: ${seed} → ${want.join(', ')} (${JSON.stringify(got)})`)
  }
  // numbers and month steps, in columns that are on screen beside the panel
  await setCells(page, { A1: { v: 1 }, A2: { v: 2 }, B1: { v: 5 }, C1: { v: 5 },
    D1: { v: '2026-01-15' }, D2: { v: '2026-02-15' } })
  await clickCell(page, 0, 0); await press(page, 'Shift+ArrowDown')
  await dragHandle(page, 3, 0)
  ok(await val(page, 'A3') === 3 && await val(page, 'A4') === 4, `fill handle: 1, 2 → 3, 4 (${await val(page, 'A3')}, ${await val(page, 'A4')})`)
  await clickCell(page, 0, 1)
  await dragHandle(page, 2, 1)
  ok(await val(page, 'B2') === 5 && await val(page, 'B3') === 5, `fill handle: a single number COPIES (${await val(page, 'B2')}, ${await val(page, 'B3')})`)
  await clickCell(page, 0, 2)
  await dragHandle(page, 2, 2, { ctrl: true })
  ok(await val(page, 'C2') === 6 && await val(page, 'C3') === 7, `ctrl-drag on a single number COUNTS (${await val(page, 'C2')}, ${await val(page, 'C3')})`)
  await clickCell(page, 0, 3); await press(page, 'Shift+ArrowDown')
  await dragHandle(page, 3, 3)
  ok(await val(page, 'D3') === '2026-03-15' && await val(page, 'D4') === '2026-04-15',
    `fill handle: two dates a month apart step by month (${await val(page, 'D3')}, ${await val(page, 'D4')})`)
  // double-click: down to the neighbouring column's extent
  await setCells(page, { A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, A4: { v: 4 }, A5: { v: 5 }, B1: { f: '=A1*2' } })
  await clickCell(page, 0, 1)
  const h = await page.locator('.dg-handle').first().boundingBox()
  await page.mouse.dblclick(h.x + h.width / 2, h.y + h.height / 2)
  await page.waitForTimeout(100)
  ok(await val(page, 'B5') === '=A5*2' && await val(page, 'B6') === null,
    `double-clicking the handle fills B down to A's last row and no further (${await val(page, 'B5')}, ${await val(page, 'B6')})`)
  await ctx.close()
})

// ── 5. the same keys on a DATASET ────────────────────────────────────────────
console.log('dataset')
await section(async () => {
  const { ctx, page } = await fresh(false)
  const ds = () => page.evaluate(() => window.bento.doc.sheets[0])
  const col = async (id, row) => { const s = await ds(); const c = s.data[id]; return c.enc === 'dict' ? c.dict[c.idx[row]] : c.v[row] }
  await clickCell(page, 0, 0)
  await press(page, `${MOD}+ArrowDown`)
  ok(await ref(page) === 'A8', `⌘↓ on a dataset runs to the last record (${await ref(page)})`)
  await press(page, `${MOD}+End`)
  ok(await ref(page) === 'G8', `⌘End goes to the last cell of the data (${await ref(page)})`)
  await press(page, `${MOD}+Home`)
  ok(await ref(page) === 'A1', '⌘Home goes to A1')
  // ⌘D on one cell copies the record above
  await clickCell(page, 1, 3)
  await press(page, `${MOD}+d`)
  ok(await col('value', 1) === 12400, `⌘D on a single dataset cell copies the one above (${await col('value', 1)})`)
  // ⌘R copies across
  await clickCell(page, 2, 0)
  await press(page, 'Shift+ArrowRight')
  await press(page, `${MOD}+r`)
  ok(await col('owner', 2) === 'North', `⌘R copies Region into Owner (${await col('owner', 2)})`)
  // ⌘Enter fills the selection with the typed entry
  await clickCell(page, 3, 1)
  await press(page, 'Shift+ArrowDown')
  await page.keyboard.type('Kim')
  await press(page, `${MOD}+Enter`)
  ok(await col('owner', 3) === 'Kim' && await col('owner', 4) === 'Kim', '⌘Enter fills both selected Owner cells')
  // F2 caret at the end
  await clickCell(page, 5, 0)
  await press(page, 'F2')
  ok(await caretAtEnd(page) === true, 'F2 on a dataset cell puts the caret at the end')
  await press(page, 'Escape')
  // ⌘; into a date column
  await clickCell(page, 0, 4)
  await press(page, `${MOD}+;`)
  await press(page, 'Enter')
  ok(await col('closed', 0) === iso(new Date()), `⌘; then Enter stamps today into the Closed column (${await col('closed', 0)})`)
  // ⇧F2 opens the comment composer on the cell
  await clickCell(page, 1, 1)
  await press(page, 'Shift+F2')
  ok(await page.evaluate(() => !!document.querySelector('textarea.dxc-text')),
    '⇧F2 opens a comment on the cell')
  await press(page, 'Escape')
  // fill handle series on a dataset
  await clickCell(page, 0, 2)
  await page.keyboard.type('Mon'); await press(page, 'Enter')
  await clickCell(page, 0, 2)
  await dragHandle(page, 2, 2)
  ok(await col('stage', 1) === 'Tue' && await col('stage', 2) === 'Wed', `fill handle on a dataset: Mon → Tue, Wed (${await col('stage', 1)}, ${await col('stage', 2)})`)
  await ctx.close()
})

// ── 6. a dataset's formulas address the FILE, not the view ───────────────────
// Hidden columns count and a sorted view's row 1 is not the file's row 1
// (cellformula.ts `tableCellSource`), so ⌘R, ⌘Enter and Alt+= must translate
// through the file's positions the way paste and pointing do.
console.log('dataset: hidden column and sorted view')
await section(async () => {
  const { ctx, page } = await fresh(false)
  const over = (key) => page.evaluate((k) => window.bento.doc.sheets[0].cells?.[k]?.f ?? null, key)
  // File order: region(A) owner(B) stage(C) value(D) closed(E). Hide stage, so
  // Owner and Value are visible neighbours two FILE columns apart.
  await page.evaluate(() => { const s = window.bento.doc.sheets[0]; window.bento.commit({ op: 'setColumn', sheet: s.id, col: 'stage', patch: { hidden: true } }) })
  await page.waitForTimeout(150)
  await clickCell(page, 0, 1)
  await page.keyboard.type('=D1'); await press(page, 'Enter')
  await clickCell(page, 0, 1); await press(page, 'Shift+ArrowRight')
  await press(page, `${MOD}+r`)
  ok(await over('value:1') === '=F1', `⌘R across a hidden column moves references by FILE columns (${await over('value:1')})`)
  await clickCell(page, 2, 1); await press(page, 'Shift+ArrowRight')
  await page.keyboard.type('=D3'); await press(page, `${MOD}+Enter`)
  ok(await over('value:3') === '=F3', `⌘Enter across a hidden column moves references by FILE columns (${await over('value:3')})`)
  await ctx.close()
})
await section(async () => {
  const { ctx, page } = await fresh(false)
  // Hide Region: Value is visible column C but file column D.
  await page.evaluate(() => { const s = window.bento.doc.sheets[0]; window.bento.commit({ op: 'setColumn', sheet: s.id, col: 'region', patch: { hidden: true } }) })
  await page.waitForTimeout(150)
  await clickCell(page, 8, 2)                      // the appender row, under Value
  await press(page, 'Alt+=')
  ok(await editorText(page) === '=SUM(D1:D8)', `Alt+= with a hidden column names the FILE's column (${await editorText(page)})`)
  await press(page, 'Escape')
  // Sort Value Z → A: the numbers above view row 4 are file rows 6, 8, 3 — no
  // one A1 range names them, so AutoSum proposes nothing rather than a range
  // over other cells (before the fix: =SUM(D1:D3), which held the cell itself).
  await page.click('.dg-h[data-ci="2"] .dg-name', { button: 'right' }); await page.waitForTimeout(150)
  await page.locator('.dx-pop :is(button,[role=menuitem])', { hasText: 'Sort and filter' }).first().click(); await page.waitForTimeout(200)
  await page.locator('button', { hasText: 'Sort Z → A' }).first().click(); await page.waitForTimeout(200)
  await press(page, 'Escape')
  const shown = (await page.locator(cellSel(0, 2)).first().textContent()).trim()
  ok(shown === '£22,750', `control: the view is sorted, largest first (${shown})`)
  await clickCell(page, 3, 2)
  await press(page, 'Alt+=')
  ok(await editorText(page) === '=SUM()', `Alt+= on a sorted view proposes no range (${await editorText(page)})`)
  await press(page, 'Escape')
  await ctx.close()
})

ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
