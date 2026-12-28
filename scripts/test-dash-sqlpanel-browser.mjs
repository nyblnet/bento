// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The SQL query panel, driven through the packaged document with real input.
//
//   npm run build:single --prefix dash && node scripts/test-dash-sqlpanel-browser.mjs
//   (PLAYWRIGHT_MODULE / CHROME_PATH as the other dash browser rigs take them;
//    DASH_SHELL=<other build> runs it against that build instead)
//
// sql.ts compiled SQL to live step pipelines and was reachable only from the
// console. These rows hold the surface to what it promises:
//    1. Data ▸ SQL query… opens a dialog with a MONOSPACE editor, focused.
//    2. Completion: typing `FROM Pip` offers the sheet Pipeline; Tab takes it.
//       After GROUP BY, `Reg` offers the column Region; Enter takes it.
//    3. ⌘/Ctrl+Enter runs: the preview shows one row per region, the summed
//       Value per region, and each column's TYPE under its name.
//    4. A compile error is shown IN PLACE with its position — "Line 1, column
//       8" and the line with a caret under it — and clicking the position puts
//       the cursor there.
//    5. Create table makes ONE new sheet (from + steps + the query text) right
//       after Pipeline, shows it, and the grid draws the grouped rows.
//    6. ⌘Z removes it in one step; ⇧⌘Z brings it back.
//    7. LIVE: a Value typed into Pipeline (real keystrokes) changes the derived
//       sheet's total — while it is on screen (a commit) and after switching
//       to it. A stale copy would still show the old number.
//    8. Typing into the derived sheet is refused (the value does not change).
//    9. The query text is document content: a sheet name carrying markup
//       arrives in the completion list and the preview as TEXT, nothing runs.
//   10. Reopening the panel on the derived sheet loads its query and offers
//       Update table, which replaces the pipeline in place (same sheet id) —
//       and the sheet afterwards recomputes live under the NEW query.
//   11. EVERY READER SEES THE LIVE RESULT, not the values stored when it was
//       made: after a source edit, SQL over the result (window.bento.sql and
//       the panel's own preview) and the CSV export of it agree with the grid.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { pathToFileURL } from 'node:url'

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
async function section(name, fn) {
  try { await fn() } catch (e) { ok(false, `${name}: the section could not run — ${String(e.message).split('\n')[0]}`) }
}

const SHELL = process.env.DASH_SHELL
  ? pathToFileURL(process.env.DASH_SHELL).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const QUERY = 'SELECT Region, SUM(Value) AS Total FROM Pipeline GROUP BY Region'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []

async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  p.setDefaultTimeout(5000)
  p.on('dialog', (d) => d.dismiss())
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await p.waitForTimeout(250)
  return p
}

const cellSel = (r, c) => `.dg-sizer .dg-row[data-row="${r}"] .dg-cell[data-ci="${c}"]`
async function click(page, sel) {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) throw new Error(`no box for ${sel}`)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(60)
}
async function openPanel(p) {
  await click(p, '.dx-data-dd .dx-dd-trig')
  await click(p, '[data-act="sql"]')
  await p.waitForSelector('.dx-sql-input')
}
/** Rows of the grid on screen, as the reader sees them: text per cell. */
const gridRows = (p) => p.$$eval('.dg-sizer .dg-row[data-row]', (rows) =>
  rows.map((r) => [...r.querySelectorAll('.dg-cell[data-ci]')].map((c) => c.textContent.trim())))
const derived = (p) => p.evaluate(() => {
  const s = window.bento.doc.sheets.find((x) => typeof x.from === 'string' && x.sql)
  return s ? { id: s.id, from: s.from, sql: s.sql, steps: s.steps, cols: s.columns.map((c) => c.name), at: window.bento.doc.sheets.indexOf(s) } : null
})
/** The North total by summing the SOURCE the way the query does. */
const northTruth = (p) => p.evaluate(() => {
  const r = window.bento.sql("SELECT SUM(Value) AS t FROM Pipeline WHERE Region = 'North'")
  return r.rows[0]?.t
})
const fmt = (n) => n.toLocaleString('en-GB')

const page = await open()
// A build without the panel has nothing for the rows below to drive, and each
// would wait out its own timeout — say so once and stop.
if (!(await page.$('[data-act="sql"]'))) {
  ok(false, 'Data ▸ SQL query… exists in this build')
  await browser.close()
  console.log(`\ndash sql panel: ${checks - failures}/${checks} checks passed`)
  process.exit(1)
}

await section('open', async () => {
  await openPanel(page)
  const st = await page.evaluate(() => {
    const ta = document.querySelector('.dx-sql-input')
    return { focused: document.activeElement === ta, font: getComputedStyle(ta).fontFamily, dialog: !!ta.closest('[role="dialog"]') }
  })
  ok(st.dialog && st.focused, '1. Data ▸ SQL query… opens a dialog with the editor focused')
  ok(/mono|Menlo|Consolas|SFMono/i.test(st.font), `1. the editor is monospace (${st.font})`)
})

await section('completion', async () => {
  await page.fill('.dx-sql-input', '')
  await page.keyboard.type('SELECT Region, SUM(Value) AS Total FROM Pip')
  await page.waitForTimeout(80)
  const opts = await page.$$eval('.dx-sql-complete:not([hidden]) .dx-sql-opt-name', (els) => els.map((e) => e.textContent))
  ok(opts[0] === 'Pipeline', `2. FROM Pip offers the sheet Pipeline (${JSON.stringify(opts)})`)
  await page.keyboard.press('Tab')
  ok((await page.inputValue('.dx-sql-input')).endsWith('FROM Pipeline'), '2. Tab takes it')
  await page.keyboard.type(' GROUP BY Reg')
  await page.waitForTimeout(80)
  const cols = await page.$$eval('.dx-sql-complete:not([hidden]) .dx-sql-opt-name', (els) => els.map((e) => e.textContent))
  ok(cols[0] === 'Region', `2. GROUP BY Reg offers the column Region (${JSON.stringify(cols)})`)
  await page.keyboard.press('Enter')
  ok(await page.inputValue('.dx-sql-input') === QUERY, '2. Enter takes it, and the query reads as typed')
})

await section('run', async () => {
  await page.keyboard.press(`${MOD}+Enter`)
  await page.waitForTimeout(80)
  const head = await page.$$eval('.dx-sql-preview th', (ths) => ths.map((th) => [th.querySelector('.dx-sql-col')?.textContent, th.querySelector('.dx-sql-type')?.textContent]))
  const body = await page.$$eval('.dx-sql-preview tbody tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)))
  const north = await northTruth(page)
  ok(JSON.stringify(head) === JSON.stringify([['Region', 'Text'], ['Total', 'Number']]), `3. the preview heads each column with its type (${JSON.stringify(head)})`)
  ok(body.length === 3 && body.some((r) => r[0] === 'North' && r[1].replace(/[^\d]/g, '') === String(north)),
    `3. one row per region, North = ${north} (${JSON.stringify(body)})`)
  ok(/3 rows/.test(await page.textContent('.dx-sql-status')), '3. the status counts the rows')
})

await section('errors', async () => {
  await page.fill('.dx-sql-input', 'SELECT Regon FROM Pipeline')
  await page.keyboard.press(`${MOD}+Enter`)
  await page.waitForTimeout(80)
  const where = await page.textContent('.dx-sql-where')
  const caret = await page.textContent('.dx-sql-caret')
  ok(where === 'Line 1, column 8', `4. the error names its position (${where})`)
  ok(caret === 'SELECT Regon FROM Pipeline\n       ^', '4. the line is shown with a caret under the position')
  ok(await page.$eval('.dx-sql-create', (b) => b.disabled), '4. Create table is unavailable while the query fails')
  await click(page, '.dx-sql-where')
  ok(await page.$eval('.dx-sql-input', (t) => t.selectionStart) === 7, '4. clicking the position puts the cursor there')
  await page.fill('.dx-sql-input', QUERY)
  await page.keyboard.press(`${MOD}+Enter`)
  await page.waitForTimeout(80)
})

let made = null
await section('create', async () => {
  const before = await page.evaluate(() => window.bento.doc.sheets.length)
  await click(page, '.dx-sql-create')
  await page.waitForTimeout(150)
  made = await derived(page)
  ok(!(await page.$('.dx-sql-input')), '5. the dialog closes')
  ok(await page.evaluate(() => window.bento.doc.sheets.length) === before + 1 && made, '5. one new sheet')
  ok(made && made.from === 'sheet-pipeline' && made.steps.some((s) => s.op === 'group') && made.sql === QUERY,
    '5. it is DERIVED: from Pipeline, the group step, and the query text')
  ok(made && made.at === 1, '5. it sits right after Pipeline')
  ok(await page.evaluate(() => document.querySelector('.dx-tab.active')?.dataset.sheet) === made?.id, '5. it is on screen')
  const rows = await gridRows(page)
  const north = await northTruth(page)
  ok(rows.some((r) => r[0] === 'North' && r[1].replace(/[^\d]/g, '') === String(north)), `5. the grid draws North = ${north}`)
})

await section('undo', async () => {
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(80)
  ok(!(await derived(page)), '6. one undo removes the table')
  await page.evaluate(() => window.bento.redo())
  await page.waitForTimeout(80)
  ok(!!(await derived(page)), '6. redo brings it back')
})

await section('live', async () => {
  // a source edit by REAL KEYSTROKES on Pipeline
  await click(page, '.dx-tab[data-sheet="sheet-pipeline"]')
  const regionOf0 = (await gridRows(page))[0][0]
  const before = await northTruth(page)
  await click(page, cellSel(0, 3))
  await page.keyboard.type('99999')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  const after = await northTruth(page)
  ok(regionOf0 === 'North' && after !== before, `7. a Value typed into Pipeline row 1 (${regionOf0}) changed the source (${before} → ${after})`)
  await click(page, `.dx-tab[data-sheet="${made.id}"]`)
  await page.waitForTimeout(100)
  let rows = await gridRows(page)
  ok(rows.some((r) => r[0] === 'North' && r[1].replace(/[^\d]/g, '') === String(after)),
    `7. the derived sheet shows the new North total ${after} (${JSON.stringify(rows)})`)
  // while it is ON SCREEN: a commit to the source repaints it
  await page.evaluate(() => {
    const s = window.bento.doc.sheets[0]
    window.bento.commit({ op: 'setCells', sheet: s.id, col: 'value', rids: [1], v: [1] })
  })
  await page.waitForTimeout(100)
  const now = await northTruth(page)
  rows = await gridRows(page)
  ok(rows.some((r) => r[0] === 'North' && r[1].replace(/[^\d]/g, '') === String(now)),
    `7. and recomputes while on screen: North = ${now}`)
})

await section('read-only', async () => {
  const north = await northTruth(page)
  const rows = await gridRows(page)
  const ri = rows.findIndex((r) => r[0] === 'North')
  await click(page, cellSel(ri, 1))
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  const after = await gridRows(page)
  ok(after[ri][1].replace(/[^\d]/g, '') === String(north), `8. typing into the result does not change it (${after[ri][1]})`)
  const toastText = await page.evaluate(() => document.querySelector('.dxs-toast')?.textContent ?? '')
  ok(/query result/.test(toastText), '8. and says why')
})

await section('readers', async () => {
  // the source has been edited twice since the result was created (section 7)
  const north = await northTruth(page)
  const stored = await page.evaluate((id) => {
    const s = window.bento.doc.sheets.find((x) => x.id === id)
    const i = s.data.region.v.indexOf('North')
    return s.data.Total.v[i]
  }, made.id)
  ok(stored !== north, `(the stored last known value ${stored} differs from the live ${north} — so these rows can tell them apart)`)
  const viaApi = await page.evaluate(() => {
    const name = window.bento.doc.sheets.find((x) => typeof x.from === 'string' && x.sql).name
    return window.bento.sql(`SELECT Total FROM [${name}] WHERE Region = 'North'`).rows[0]?.Total
  })
  ok(viaApi === north, `11. window.bento.sql over the result reads the live North ${north} (${viaApi})`)
  const name = await page.evaluate(() => window.bento.doc.sheets.find((x) => typeof x.from === 'string' && x.sql).name)
  await openPanel(page)
  await page.fill('.dx-sql-input', `SELECT Region, Total FROM [${name}]`)
  await page.keyboard.press(`${MOD}+Enter`)
  await page.waitForTimeout(80)
  const body = await page.$$eval('.dx-sql-preview tbody tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)))
  ok(body.some((r) => r[0] === 'North' && r[1].replace(/[^\d]/g, '') === String(north)), `11. the panel's preview over the result reads it live (${JSON.stringify(body)})`)
  await click(page, '.dx-sql button:has-text("Close")')
  await page.waitForTimeout(80)
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => document.querySelector('[data-act="export"]').click()),
  ])
  const fs = await import('node:fs')
  const csv = fs.readFileSync(await dl.path(), 'utf8')
  const line = csv.split(/\r?\n/).find((l) => l.startsWith('North,'))
  ok(line === `North,${north}`, `11. the CSV export of the result is the live table (${JSON.stringify(line)})`)
})

await section('update', async () => {
  await openPanel(page)
  ok(await page.inputValue('.dx-sql-input') === QUERY, '10. reopened on the derived sheet, the panel loads its query')
  ok((await page.textContent('.dx-sql-create')) === 'Update table', '10. and offers Update table')
  await page.fill('.dx-sql-input', 'SELECT Region, COUNT(*) AS Deals FROM Pipeline GROUP BY Region ORDER BY Deals DESC')
  await page.keyboard.press(`${MOD}+Enter`)
  await page.waitForTimeout(80)
  await click(page, '.dx-sql-create')
  await page.waitForTimeout(120)
  const d = await derived(page)
  ok(d && d.id === made.id && JSON.stringify(d.cols) === '["Region","Deals"]', `10. the same sheet now holds the new pipeline (${JSON.stringify(d?.cols)})`)
  let rows = await gridRows(page)
  const deals = () => page.evaluate(() => window.bento.sql("SELECT COUNT(*) AS n FROM Pipeline WHERE Region = 'North'").rows[0]?.n)
  const n0 = await deals()
  ok(rows.some((r) => r[0] === 'North' && r[1] === String(n0)), `10. the grid draws the new query's answer, North = ${n0} deals (${JSON.stringify(rows)})`)
  // live under the NEW pipeline: move a South deal to North in the source
  await page.evaluate(() => {
    const s = window.bento.doc.sheets[0]
    const i = s.data.region.enc === 'dict'
      ? s.data.region.idx.findIndex((x) => s.data.region.dict[x] === 'South')
      : s.data.region.v.indexOf('South')
    let rid = 0, k = i
    for (const [start, count] of s.rids) { if (k < count) { rid = start + k; break } k -= count }
    window.bento.commit({ op: 'setCells', sheet: s.id, col: 'region', rids: [rid], v: ['North'] })
  })
  await page.waitForTimeout(100)
  const n1 = await deals()
  rows = await gridRows(page)
  ok(n1 === n0 + 1 && rows.some((r) => r[0] === 'North' && r[1] === String(n1)), `10. and recomputes live under it: North = ${n1} after a source edit`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(80)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(80)
  const back = await derived(page)
  ok(back && back.id === made.id && back.sql === QUERY && JSON.stringify(back.cols) === '["Region","Total"]', `10. one undo (after the source edit's) restores the previous query and columns (${JSON.stringify(back?.cols)})`)
})

await section('retype', async () => {
  const p = await open()
  await openPanel(p)
  await p.fill('.dx-sql-input', 'SELECT Region, Value FROM Pipeline')
  await p.waitForFunction(() => !document.querySelector('.dx-sql-create').disabled)
  await click(p, '.dx-sql-create')
  await p.waitForFunction(() => document.querySelector('.dx-tab.active')?.textContent.includes('Query'))
  const types = () => p.evaluate(() => window.bento.doc.sheets.filter((s) => s.kind === 'table').map((s) => s.columns.find((c) => c.id === 'region')?.type))
  const was = await types()
  await p.click('[data-retype="region"]')
  await p.click('.dx-pop [data-t="bool"]')
  await p.waitForTimeout(100)
  ok(was.length === 2 && (await types())[0] === 'text', `11. a type picked on a query result never retypes the sheet it reads (${JSON.stringify(was)} → ${JSON.stringify(await types())})`)
})

await section('untrusted', async () => {
  const p = await open()
  await p.evaluate(() => {
    window.__ran = 0
    const s = window.bento.doc.sheets[0]
    const evil = JSON.parse(JSON.stringify(s))
    evil.id = 'sheet-evil'
    evil.name = '<img src=x onerror="window.__ran++">'
    evil.columns = evil.columns.map((c) => c.id === 'region' ? { ...c, name: '<b onmouseover="window.__ran++">R</b>' } : c)
    window.bento.commit({ op: 'setSheet', id: evil.id, sheet: evil })
  })
  await openPanel(p)
  await p.fill('.dx-sql-input', '')
  await p.keyboard.type('SELECT * FROM ')
  await p.keyboard.press('Control+Space')
  await p.waitForTimeout(80)
  const names = await p.$$eval('.dx-sql-opt-name', (els) => els.map((e) => e.textContent))
  ok(names.includes('<img src=x onerror="window.__ran++">'), '9. a sheet name with markup is offered as text')
  await p.fill('.dx-sql-input', 'SELECT * FROM [<img src=x onerror="window.__ran++">]')
  await p.keyboard.press(`${MOD}+Enter`)
  await p.waitForTimeout(150)
  const th = await p.$$eval('.dx-sql-preview th .dx-sql-col', (els) => els.map((e) => e.textContent))
  ok(th.includes('<b onmouseover="window.__ran++">R</b>'), '9. a column name with markup heads the preview as text')
  for (const el of await p.$$('.dx-sql-preview th, .dx-sql-opt')) await el.hover().catch(() => {})
  const st = await p.evaluate(() => ({ ran: window.__ran, img: document.querySelectorAll('.dx-about img, .dx-about b').length }))
  ok(st.ran === 0 && st.img === 0, `9. nothing ran and no element was made from it (${JSON.stringify(st)})`)
})

ok(errors.length === 0, `no page errors (${errors.slice(0, 3).join(' | ')})`)
await browser.close()
console.log(`\ndash sql panel: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
