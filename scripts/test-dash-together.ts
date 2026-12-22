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
const { convertToRange } = await import('../dash/src/tableize.ts')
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
