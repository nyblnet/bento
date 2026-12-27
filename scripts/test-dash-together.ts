#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Dash features that only meet each other — the rows no single feature's rig
// can hold, because each needs two of them.
//
//   node scripts/test-dash-together.ts
//
// What is DRAWN when they meet is scripts/test-dash-together-browser.mjs.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})
const { installDom } = await import('./lib/dash-dom.ts')
installDom()
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
const { parseRef } = await import('../dash/src/a1.ts')
const { computedColumns } = await import('../dash/src/links.ts')
const { placedReader, placedList } = await import('../dash/src/placedgrid.ts')
const { protectionHits } = await import('../dash/src/protect.ts')
const { datasetWrite } = await import('../dash/src/grid.ts')
const { runSql, sqlRows } = await import('../dash/src/sql.ts')
const { goalSeek } = await import('../dash/src/goalseek.ts')
const { flattenToSpreadsheet } = await import('../dash/src/promote.ts')
const { convertToRange, flattenPlaced } = await import('../dash/src/tableize.ts')
const { exportXlsx } = await import('../dash/src/xlsx.ts')
const { readZip } = await import('../kernel/src/convert/zip.ts')
const { buildPrintable, collectViews, DEFAULT_OPTIONS } = await import('../dash/src/print.ts')
const { Store } = await import('../dash/src/store.ts')
const { planCanvasDedupe } = await import('../dash/src/dedupe.ts')
const { planCanvasFlashFill } = await import('../dash/src/flashfill.ts')
const { createTablePatch, liveSheet } = await import('../dash/src/derived.ts')
const { fieldEditor } = await import('../dash/src/recordcard.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc
type TableSheet = import('../dash/src/model.ts').TableSheet
type Column = import('../dash/src/model.ts').Column

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

/** A one-spreadsheet workbook; answers what each cell computes to. */
function calc(cells: Record<string, unknown>): (a: string) => string {
  const doc = {
    format: 'bento/dash', version: 1, docId: 'd', title: 'T',
    sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: Object.fromEntries(Object.entries(cells).map(([k, v]) =>
      [k, typeof v === 'string' && v.startsWith('=') ? { f: v } : { v }])) }],
  } as unknown as DashDoc
  const r = recalcWorkbook(workbookSources(doc)).get('s')!
  return (a) => { const p = parseRef(a)!; return String(r.values.get(cellKey(p.row, p.col)) ?? '') }
}

console.log('ranges of one written height pair, whatever each column holds')
{
  // A holds 3 cells, B holds 5. Excel pairs the missing A cells as blanks.
  const data = { A1: 1, A2: 2, A3: 3, B1: 10, B2: 5, B3: 10, B4: 7, B5: 9 }
  const at = calc({
    ...data,
    D1: '=SUMPRODUCT(A:A,B:B)', D2: '=SUMPRODUCT(A1:A9,B1:B9)', D3: '=SUMPRODUCT(B:B,A:A)',
    F1: '=FILTER(A:A,B:B>9)', H1: '=SUM(A:A)', H2: '=SUMPRODUCT(A:A,Z:Z)', H3: '=SUMPRODUCT(1:1,2:2)',
  })
  ok(at('D1') === '50', `=SUMPRODUCT(A:A,B:B) over 3 and 5 cells is 50 (${at('D1')})`)
  ok(at('D2') === '50' && at('D3') === '50', `so are A1:A9 with B1:B9, and the two swapped (${at('D2')}, ${at('D3')})`)
  ok(at('F1') === '1' && at('F2') === '3' && at('F3') === '', `=FILTER(A:A,B:B>9) is 1, 3 (${at('F1')}, ${at('F2')}, ${at('F3')})`)
  ok(at('H1') === '6' && at('H2') === '0', `a range alone is as before, and an empty column counts as zeros (${at('H1')}, ${at('H2')})`)
}
{
  const at = calc({ A1: 1, A2: '=1/0', A3: 3, B1: 1, B2: 0, B3: 1, D1: '=FILTER(A1:A3,B1:B3)', F1: '=FILTER(A1:A3,{1;1;0})', H1: '=FILTER(A1:A3,A1:A3>0)' })
  ok(at('D1') === '1' && at('D2') === '3', `FILTER forgets an error in a row it drops (${at('D1')}, ${at('D2')})`)
  ok(at('F1') === '1' && at('F2') === '#DIV/0!', `returns it where the row is kept (${at('F1')}, ${at('F2')})`)
  ok(at('H1') === '#DIV/0!', `and still fails on an error in include (${at('H1')})`)
}
{
  const at = calc({ A1: 1, A2: 2, A3: 3, B1: 4, D1: '=LET(x,A1:A3,SUM(x*{2;3;4}))', D2: '=SPARKLINE(A1:A3)', D3: '=SUM(D2,1)', D4: '=TEXT(LET(p,0.256,p),"0.0%")' })
  ok(at('D1') === '20', `an array constant inside LET (${at('D1')})`)
  ok(at('D2') === '' && at('D3') === '1', 'a sparkline is blank to a formula that reads it')
  ok(at('D4') === '25.6%', `LET through a format code (${at('D4')})`)
}

console.log('\na table placed on a grid, with the Airtable column kinds')
const linked = (): DashDoc => ({
  format: 'bento/dash', version: 1, docId: 'd', title: 'T',
  sheets: [
    { id: 'g', name: 'Grid', kind: 'canvas', cells: { A1: { f: '=SUM(Orders[Spend])' } } },
    {
      id: 'o', name: 'Orders', kind: 'table', placed: { on: 'g', r: 2, c: 1 }, rids: [[1, 2]], steps: [],
      columns: [{ id: 'n', name: 'Order', type: 'text' }, { id: 'l', name: 'Items', type: 'text', kind: 'link', to: 'i' },
        { id: 'r', name: 'Spend', type: 'number', kind: 'rollup', via: 'l', field: 'p', agg: 'sum' }],
      data: { n: { enc: 'raw', v: ['O1', 'O2'] }, l: { enc: 'raw', v: [[1, 2], [2]] }, r: { enc: 'raw', v: [null, null] } },
    },
    {
      id: 'i', name: 'Items', kind: 'table', rids: [[1, 2]], steps: [],
      columns: [{ id: 'q', name: 'Item', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }],
      data: { q: { enc: 'raw', v: ['Tea', 'Cup'] }, p: { enc: 'raw', v: [3, 7] } },
    },
  ],
} as unknown as DashDoc)
{
  const doc = linked()
  const read = placedReader(placedList(doc, 'g'), undefined, (t) => computedColumns(doc, t))
  ok(read(3, 2) === 'Tea, Cup' && read(3, 3) === 10 && read(4, 3) === 7, `it shows linked names and rollups in the grid (${read(3, 2)}; ${read(3, 3)}; ${read(4, 3)})`)
  const r = recalcWorkbook(workbookSources(doc, (t) => (t.columns.some((c) => c.kind) ? computedColumns(doc, t) as never : undefined))).get('g')!
  ok(r.values.get(cellKey(0, 0)) === 17, `and =SUM(Orders[Spend]) adds the rollup (${String(r.values.get(cellKey(0, 0)))})`)
  const locked = linked()
  ;(locked.sheets[0] as unknown as Record<string, unknown>).protect = { mode: 'block' }
  ok(protectionHits(locked, [{ op: 'setCells', sheet: 'o', col: 'n', rids: [1], v: ['x'] }]).length === 1, 'protecting the grid protects the table on it')
}

{
  const doc = linked()
  const r = runSql('SELECT Items, Spend FROM Orders WHERE Spend > 8', { doc })
  const [rows] = r.ok ? [sqlRows(r.frame)] : [[]]
  ok(JSON.stringify(rows).includes('Tea, Cup') && rows.length === 1, `SQL reads linked names and rollups, as the grid shows them (${JSON.stringify(rows)})`)
  const f = convertToRange(doc, 'o')
  const cells = f.ok ? Object.assign({}, ...f.patches.filter((p) => p.op === 'setCanvasCells').map((p) => (p as { cells: object }).cells)) as Record<string, { v?: unknown }> : {}
  ok(cells.C4?.v === 'Tea, Cup' && cells.D4?.v === 10, `converting the table to cells keeps them (${JSON.stringify([cells.C4, cells.D4])})`)
  ;(doc.sheets[0] as unknown as { cells: object }).cells = { A1: { f: '=SUM(Orders[Spend])+F1' }, F1: { v: 1 }, C4: { v: 5 } }
  const g = goalSeek(doc, { sheetId: 'g', setCell: 'A1', toValue: 20, changingCell: 'F1' })
  ok('outcome' in g && Math.abs(g.outcome.x - 3) < 1e-6, `Goal Seek sees the rollup: 17 + F1 = 20 at 3 (${JSON.stringify('outcome' in g ? g.outcome.x : g)})`)
  const h = goalSeek(doc, { sheetId: 'g', setCell: 'A1', toValue: 20, changingCell: 'C4' })
  ok('problem' in h && h.problem === 'change-table', 'and refuses to write the hidden cell under a table')
  const many = { id: 'm', name: 'M', kind: 'table', rids: [[1, 1]], steps: [], columns: [{ id: 't', name: 'Tags', type: 'text', kind: 'multi' }], data: { t: { enc: 'raw', v: [['a', 'b']] } } }
  ok(flattenToSpreadsheet(many as never, { sheetId: 'x', name: 'X' }).sheet.cells.A2?.v === 'a, b', 'a spreadsheet copy writes a multiple choice as its words')
}

console.log('\na table placed on a grid, for a reader that knows only cells')
const placedDoc = (host: object = {}): DashDoc => ({
  format: 'bento/dash', version: 1, docId: 'd', title: 'T',
  sheets: [
    { id: 'g', name: 'Grid', kind: 'canvas', cells: { A1: { f: '=SUM(Table1[Amount])' }, A2: { f: '=SUM(C3:C5)' }, B3: { v: 'HIDDEN' }, C4: { v: 'HIDDEN2' }, E1: { v: 'side' } }, ...host },
    { id: 't', name: 'Table1', kind: 'table', placed: { on: 'g', r: 1, c: 1 }, rids: [[1, 3]], steps: [],
      columns: [{ id: 'n', name: 'Name', type: 'text' }, { id: 'a', name: 'Amount', type: 'number' }],
      data: { n: { enc: 'raw', v: ['Ann', 'Bo', 'Cy'] }, a: { enc: 'raw', v: [1, null, 3] } } },
  ],
} as unknown as DashDoc)
{
  const doc = placedDoc({ merges: [{ r0: 2, c0: 1, r1: 2, c1: 2 }] })
  const was = JSON.stringify(doc)
  const flat = flattenPlaced(doc).doc
  const v = recalcWorkbook(workbookSources(flat)).get('g')!.values
  ok(flat.sheets.length === 1 && v.get(cellKey(0, 0)) === 4 && v.get(cellKey(1, 0)) === 4, `converted to cells, both sums keep their answer, though a merge had been covered there (${String(v.get(cellKey(0, 0)))}, ${String(v.get(cellKey(1, 0)))})`)
  ok(!JSON.stringify(flat).includes('HIDDEN'), 'and nothing the table hid surfaces, even where the table is blank')
  ok(JSON.stringify(doc) === was && flattenPlaced(linked()).names.join() === 'Orders', 'the workbook itself is untouched')
  const files = await readZip((await exportXlsx(doc, { store: true })).bytes)
  const xml = [...files].filter(([k]) => /worksheets|sharedStrings/.test(k)).map(([, b]) => new TextDecoder().decode(b)).join('')
  ok([...files.keys()].filter((k) => /worksheets\/sheet/.test(k)).length === 1 && xml.includes('Ann') && xml.includes('Amount') && !xml.includes('Table1[') && !xml.includes('HIDDEN'), '.xlsx writes the table where it sits, and no formula names a table the file lacks')
  ok(/ref="B2:C5"/.test(new TextDecoder().decode(files.get('xl/tables/table2.xml')!)) && !(await exportXlsx(doc, {})).findings.some((f) => f.code === 'table-flattened'), 'and it is a table there, so there is nothing to say')
  const lossy = placedDoc({ rowOutline: { levels: [[6, 7, 1]], hidden: [[6, 7]], collapsed: [8] }, protect: { mode: 'block' } })
  const warned = await exportXlsx({ ...lossy, sheets: lossy.sheets.map((s) => ((s as { protect?: unknown }).protect ? { ...s, protect: { mode: 'warn' } } : s)) } as never, {}), shut = await exportXlsx(lossy, { store: true })
  ok([...await readZip(shut.bytes)].some(([k, b]) => /worksheets\/sheet1\.xml$/.test(k) && new TextDecoder().decode(b).includes('<sheetProtection sheet="1"')) && !shut.findings.some((f) => /^protection/.test(f.code)), 'a protected sheet is protected in the file, with the table on it')
  const said = warned.findings.map((f) => `${f.code}:${f.sheet}`)
  ok(!said.some((x) => x.startsWith('groups-dropped')) && said.includes('protection-dropped:Grid') && !(await exportXlsx(doc, {})).findings.some((f) => /dropped/.test(f.code)), `it also says when protection stays behind (a sheet that only warns), and only then; groups go along (${said.join(', ')})`)
  ok(/<row r="7"[^>]*outlineLevel="1"[^>]*hidden="1"|<row r="7"[^>]*hidden="1"[^>]*outlineLevel="1"/.test(new TextDecoder().decode((await readZip((await exportXlsx(lossy, { store: true })).bytes)).get('xl/worksheets/sheet1.xml')!)), '…and are in the file, collapsed')
  const st = new Store(placedDoc())
  const views = collectViews(st, 'workbook', null)
  const html = buildPrintable(st.doc, views, DEFAULT_OPTIONS).html
  ok(views.length === 1 && html.includes('Ann') && html.includes('Amount') && html.includes('side') && !html.includes('HIDDEN'), 'print draws it on the grid, on one sheet, without what it hides')
}
{
  // Both ends of a link placed, a share of a whole column, a hand-typed formula,
  // a name into the table: paper and .xlsx must say what the grid says.
  const doc = linked()
  const [g, orders, items] = doc.sheets as unknown as [{ cells: Record<string, unknown> }, TableSheet, TableSheet]
  ;(items as unknown as { placed: object }).placed = { on: 'g', r: 10, c: 1 }
  doc.sheets.splice(1, 2, items, orders) // the linked-to table is converted first
  doc.sheets.push({ id: 'x', name: 'Loose', kind: 'table', rids: [[1, 1]], steps: [], columns: [{ id: 'k', name: 'K', type: 'text', kind: 'link', to: 'i' }], data: { k: { enc: 'raw', v: [[2]] } } } as never)
  items.columns.push({ id: 'sh', name: 'Share', type: 'number', formula: 'Price / SUM(Price)' } as never)
  orders.cells = { 'n:2': { f: '=1+1', v: 'typed' } } as never
  ;(doc as unknown as { names: object }).names = { Prices: { ref: 'Items!B1:B2' } }
  Object.assign(g.cells, { A2: { f: '=SUM(Items[Share])' }, A3: { f: '=SUM(Prices)' } })
  const live = recalcWorkbook(workbookSources(doc, (t) => computedColumns(doc, t) as never)).get('g')!.values
  const want = [0, 1, 2].map((r) => live.get(cellKey(r, 0)))
  const flat = flattenPlaced(doc).doc
  const got = recalcWorkbook(workbookSources(flat)).get('g')!.values
  ok(JSON.stringify(want) === '[17,1,10]' && JSON.stringify([0, 1, 2].map((r) => got.get(cellKey(r, 0)))) === '[17,1,10]', `sums over them on paper are the grid's (${want}; ${[0, 1, 2].map((r) => String(got.get(cellKey(r, 0))))})`)
  const cells = (flat.sheets[0] as unknown as { cells: Record<string, { v?: unknown }> }).cells
  ok(cells.C4?.v === 'Tea, Cup' && cells.D4?.v === 10 && cells.D12?.v === 0.3 && cells.B5?.v === 2, `and so are linked names, rollups, shares and a cell with a formula of its own, as the grid shows it (${JSON.stringify([cells.C4, cells.D4, cells.D12, cells.B5])})`)
  const loose = collectViews(new Store(doc), 'workbook', null).find((v) => v.sheet.id === 'x')
  ok(JSON.stringify(loose?.computed?.get('k')) === '["Cup"]', 'a table elsewhere that links to a placed one still prints its names')
  const conv = convertToRange(doc, 'i')
  const made = conv.ok ? Object.assign({}, ...conv.patches.filter((p) => p.op === 'setCanvasCells').map((p) => (p as { cells: object }).cells)) as Record<string, { f?: string; v?: unknown }> : {}
  ok(made.D12?.f === undefined && made.D12?.v === 0.3 && conv.ok && conv.findings.some((f) => f.code === 'column-formula-flattened'), `Convert to range keeps a share of a whole column as its values, and says so (${JSON.stringify(made.D12)})`)
}
{
  const hits = (ref: string, p: object): number => protectionHits(placedDoc({ protectedRanges: [{ id: 'p', ref }] }), [p as never]).length
  const write = (rid: number, col: string): object => ({ op: 'setCells', sheet: 't', col, rids: [rid], v: ['x'] })
  ok(hits('A1:E10', write(1, 'n')) === 1, 'a protected range covers the table inside it')
  ok(hits('C4:C4', write(2, 'a')) === 1 && hits('C4:C4', write(2, 'n')) === 0 && hits('C4:C4', write(1, 'a')) === 0, 'cell by cell: C4 is the second row\'s Amount and nothing else')
  const over = (key: string): object => ({ op: 'setOverrides', sheet: 't', keys: [key], v: [{ v: 1 }] })
  ok(hits('C4:C4', over('a:2')) === 1 && hits('C4:C4', over('n:2')) === 0, 'an override is asked cell by cell too')
  ok(hits('C4:C4', { op: 'setSheetProps', sheet: 't', props: { placed: { on: 'g', r: 20, c: 1 } } }) === 1, 'and the table cannot be moved out from under the range')
}
{
  const cv = { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'x' }, B1: { v: 1 }, A2: { v: 'x' }, B2: { v: 1 }, A3: { v: 'y' }, A4: { v: 'z' }, B4: { v: 3 } }, merges: [{ r0: 2, c0: 0, r1: 2, c1: 1 }] }
  const d = planCanvasDedupe(null, cv as never, { top: 0, left: 0, bottom: 3, right: 1 }, { header: false, cols: [0, 1] })
  ok(d.refusal === 'merged' && !d.patches.length, 'Remove duplicates refuses a range with a merge in it, as Excel does')
  const ff = { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'Ann Lee' }, B1: { v: 'Ann' }, A2: { v: 'Bo Kim' }, A3: { v: 'Cy Doe' }, A4: { v: 'Di Fox' } }, merges: [{ r0: 2, c0: 1, r1: 3, c1: 1 }] }
  const plan = planCanvasFlashFill(ff as never, { row: 0, col: 1 }, (r, c) => (ff.cells as Record<string, { v: unknown }>)['AB'[c] + (r + 1)]?.v, (r, c) => 'AB'[c] + (r + 1), { rows: 100, cols: 2 })
  ok(JSON.stringify(Object.keys((plan.patches[0] as { cells: object }).cells)) === '["B2","B3"]' && plan.filled === 2, `Flash Fill writes no cell a merge covers (${JSON.stringify(plan.patches)})`)
}
{
  const doc = linked()
  const made = createTablePatch(doc, 'SELECT * FROM Orders', { id: 'q', name: 'Q' })
  ok(made.ok, 'control: a query result over a linked table is made')
  if (made.ok) {
    doc.sheets.push(made.sheet)
    const live = liveSheet(new Store(doc), made.sheet)
    const shown = computedColumns(doc, live)
    ok(!live.columns.some((c) => c.kind) && !shown.has('l') && JSON.stringify(live.data.l).includes('Tea, Cup') && JSON.stringify(live.data.r).includes('10'), 'and its links and rollups are the source\'s, not recomputed to blanks and zeros')
  }
}

console.log('\nthe record card and the column kinds')
{
  const cols = Object.fromEntries((linked().sheets[1] as TableSheet).columns.map((c) => [c.id, c]))
  ok(fieldEditor(cols.l) === 'picker' && fieldEditor(cols.r) === 'computed', 'a link opens its picker and a rollup is read-only: neither takes text')
  ok(fieldEditor({ id: 'm', name: 'M', type: 'text', kind: 'multi' } as Column) === 'picker', 'so does a multiple choice')
  const w = datasetWrite(linked().sheets[1] as TableSheet, { id: 'd', name: 'D', type: 'number', kind: 'duration' } as Column, 1, '1:30:00')
  ok('patches' in w && JSON.stringify(w.patches[0]).includes('"v":[5400]'), '1:30:00 typed into a duration is 5400 seconds, card or cell')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
