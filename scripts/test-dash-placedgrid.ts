#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A table placed on a grid: what each grid cell SHOWS, and where a WRITE goes.
//
//   node scripts/test-dash-placedgrid.ts
//
// docs/dash-unified.md build order 2, "rendering placed tables inside a grid".
// dash/src/placedgrid.ts holds every decision the grid draws and edits from;
// this rig holds each of them, with no DOM:
//
//   - which part of which table a grid cell is, banding, the rid of a row;
//   - what the cell shows — the SAME overlay formulas read, so `=E5` and the
//     cell at E5 cannot disagree (header names, values, calculated columns,
//     totals);
//   - a typed value becomes `setCells` on the TABLE, coerced by the column
//     type; a header, totals or calculated cell, or a formula, is refused;
//   - a canvas write (paste, fill, Delete) that straddles a table is SPLIT: the
//     table's part to the table, the rest to the grid, and the grid cells
//     hidden under the table never touched — then, through the real store and
//     the real workbook recalculation, `=SUM(Sales[Amount])` and an A1 ref
//     into the rectangle recompute;
//   - Insert ▸ Table's new table: names, refusals, and a parse round trip
//     that keeps it placed (format additivity);
//   - the toolbar's action table knows the new action;
//   - `placed` converges under collab as one last-writer-wins register, and a
//     move concurrent with a cell edit keeps both;
//   - a 100k-row placed table answers a painted window quickly.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const {
  placedHit, banded, ridOf, placedTextPatch, routeCanvasWrite, placedReader, placedExtent,
  newPlacedTable, newTableName, tableNameProblem, coveredCells, placedList, routeCanvasPatches,
} = await import('../dash/src/placedgrid.ts')
const { coerceForColumn } = await import('../dash/src/grid.ts')
const { applyPatch } = await import('../dash/src/store.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
const { parseRef } = await import('../dash/src/a1.ts')
const { ACTIONS, actionApplies, stripIds, stripMovePatches } = await import('../dash/src/tabs.ts')
const { isTab } = await import('../dash/src/placement.ts')
const { DashSync, committable } = await import('../dash/src/sync/crdt.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc
type TableSheet = import('../dash/src/model.ts').TableSheet
type CanvasSheet = import('../dash/src/model.ts').CanvasSheet
type Patch = import('../dash/src/store.ts').Patch

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

// Grid "Grid" with a hidden cell under the table, and Sales placed at C3:
// Amount 10/20/30, Qty 1/2/3, Total = Amount * Qty (calculated), totals row
// sums Amount. Rectangle C3:E7 — header row 3, data rows 4..6, totals row 7.
function fixture(): DashDoc {
  return {
    format: 'bento/dash', version: 1, docId: 'placed-grid-rig', title: 't', modified: '2026-12-01T00:00:00.000Z',
    sheets: [
      {
        id: 'g', name: 'Grid', kind: 'canvas',
        cells: {
          A1: { v: 'outside' }, C3: { v: 'HIDDEN' }, D5: { v: 'ALSO HIDDEN' },
          H1: { f: '=SUM(Sales[Amount])' }, H2: { f: '=C5' }, H3: { f: '=E6' }, H4: { f: '=C7' },
        },
      },
      {
        id: 'sales', name: 'Sales', kind: 'table', rids: [[1, 2], [10, 1]], nextRid: 11, steps: [],
        columns: [
          { id: 'amount', name: 'Amount', type: 'number' },
          { id: 'qty', name: 'Qty', type: 'number' },
          { id: 'total', name: 'Total', type: 'number', formula: 'Amount * Qty' },
        ],
        data: { amount: { enc: 'raw', v: [10, 20, 30] }, qty: { enc: 'raw', v: [1, 2, 3] }, total: { enc: 'raw', v: [null, null, null] } },
        totals: { amount: 'sum' },
        placed: { on: 'g', r: 2, c: 2 },
      },
    ],
  } as unknown as DashDoc
}
const at = (a1: string) => parseRef(a1)!
const hitAt = (doc: DashDoc, a1: string) => placedHit(placedList(doc, 'g'), at(a1).row, at(a1).col)
const table = (doc: DashDoc) => doc.sheets.find((s) => s.id === 'sales') as TableSheet
const grid = (doc: DashDoc) => doc.sheets.find((s) => s.id === 'g') as CanvasSheet
const computed = (doc: DashDoc, a1: string) =>
  recalcWorkbook(workbookSources(doc), doc.modified).get('g')?.values.get(cellKey(at(a1).row, at(a1).col))

console.log('\nwhich part of which table a grid cell is')
{
  const doc = fixture()
  ok(hitAt(doc, 'C3')?.part === 'header' && hitAt(doc, 'C3')?.col?.name === 'Amount', 'C3 is the header over Amount')
  ok(hitAt(doc, 'D4')?.part === 'row' && hitAt(doc, 'D4')?.ri === 0 && hitAt(doc, 'D4')?.col?.name === 'Qty', 'D4 is row 0 of Qty')
  ok(hitAt(doc, 'E6')?.part === 'row' && hitAt(doc, 'E6')?.ri === 2, 'E6 is row 2 of Total')
  ok(hitAt(doc, 'C7')?.part === 'totals', 'C7 is the totals row')
  ok(hitAt(doc, 'B3') === null && hitAt(doc, 'F4') === null && hitAt(doc, 'C8') === null && hitAt(doc, 'C2') === null, 'CONTROL: B3, F4, C8, C2 are the grid\'s own')
  ok(!banded(0) && banded(1) && !banded(2), 'banding: every second stored row')
  ok(ridOf(table(doc), 0) === 1 && ridOf(table(doc), 1) === 2 && ridOf(table(doc), 2) === 10 && ridOf(table(doc), 3) === -1, 'rid of a stored row walks the runs (1, 2, 10)')
  ok(JSON.stringify(placedExtent(placedList(doc, 'g'))) === '{"rows":7,"cols":5}', 'the placed extent reaches row 7, column E')
}

console.log('\nwhat the cell shows — the same read formulas take')
{
  const doc = fixture()
  const read = placedReader(placedList(doc, 'g'), doc.modified)
  const v = (a1: string) => read(at(a1).row, at(a1).col)
  ok(v('C3') === 'Amount' && v('E3') === 'Total', 'the header row shows the column names')
  ok(v('C4') === 10 && v('D6') === 3, 'data rows show the stored values in stored order')
  ok(v('E5') === 40, `a calculated column shows its computed value, 20 × 2 = 40 (got ${v('E5')})`)
  ok(v('C7') === 60 && v('D7') === null, `the totals row shows SUM(Amount) = 60 and blank where no total (got ${v('C7')}, ${v('D7')})`)
  ok(v('C3') !== 'HIDDEN' && v('D5') === 2, 'the grid\'s hidden cells never show through')
  ok(computed(doc, 'H1') === 60 && computed(doc, 'H2') === 20 && computed(doc, 'H3') === 90 && computed(doc, 'H4') === 60,
    'CONTROL: the workbook recalc reads the same numbers (60, 20, 90, 60)')
}

console.log('\ntyping into a placed cell writes the TABLE')
{
  const doc = fixture()
  const r = placedTextPatch(hitAt(doc, 'C5')!, '1,200', coerceForColumn)
  ok('patches' in r && JSON.stringify(r.patches) === JSON.stringify([{ op: 'setCells', sheet: 'sales', col: 'amount', rids: [2], v: [1200] }]),
    `"1,200" at C5 → setCells on the table, rid 2, the number 1200 (${JSON.stringify(r)})`)
  ok(JSON.stringify(placedTextPatch(hitAt(doc, 'C3')!, 'x', coerceForColumn)) === `{"patches":[{"op":"setColumn","sheet":"sales","col":"amount","patch":{"name":"x"}}]}` && ['', '=1'].every((x) => JSON.stringify(placedTextPatch(hitAt(doc, 'C3')!, x, coerceForColumn)) === '{"refused":"header"}'), 'typing over a heading names its column; nothing, or a formula, is refused there')
  ok(JSON.stringify(placedTextPatch(hitAt(doc, 'C7')!, '5', coerceForColumn)) === '{"refused":"totals"}', 'the totals row is refused')
  ok(JSON.stringify(placedTextPatch(hitAt(doc, 'E4')!, '5', coerceForColumn)) === '{"patches":[{"op":"setOverrides","sheet":"sales","keys":["total:1"],"v":[{"v":5}],"dropEmpty":true}]}', 'a value in a calculated column is for that cell alone')
  ok(JSON.stringify(placedTextPatch(hitAt(doc, 'E4')!, '=A1', coerceForColumn)) === '{"refused":"computed"}', 'a formula there is the column’s')
  ok(JSON.stringify(placedTextPatch(hitAt(doc, 'C4')!, '=A1', coerceForColumn)) === '{"refused":"formula"}', 'a formula is refused (it would be read in the table\'s own coordinates)')
  ok('patches' in placedTextPatch(hitAt(doc, 'C4')!, '=', coerceForColumn), 'CONTROL: a lone "=" is text, not a formula')
  // typing over a per-cell formula override removes it
  table(doc).cells = { 'qty:1': { f: '=1+1', bold: true } as never }
  const r2 = placedTextPatch(hitAt(doc, 'D4')!, '7', coerceForColumn)
  ok('patches' in r2 && r2.patches.length === 2 && JSON.stringify(r2.patches[1]) === JSON.stringify({ op: 'setOverrides', sheet: 'sales', keys: ['qty:1'], v: [{ bold: true }], dropEmpty: true }),
    'typing over a cell formula drops the formula and keeps the formatting')
  // through the store and the recalc
  const doc2 = fixture()
  const r3 = placedTextPatch(hitAt(doc2, 'C5')!, '25', coerceForColumn)
  const inv: Patch[] = []
  if ('patches' in r3) for (const p of r3.patches) inv.unshift(applyPatch(doc2, p).inverse)
  ok(computed(doc2, 'H1') === 65 && computed(doc2, 'H2') === 25, `after the edit =SUM(Sales[Amount]) is 65 and =C5 is 25 (${computed(doc2, 'H1')}, ${computed(doc2, 'H2')})`)
  ok(grid(doc2).cells.C5 === undefined && grid(doc2).cells.D5?.v === 'ALSO HIDDEN', 'no grid cell was written')
  for (const p of inv) applyPatch(doc2, p)
  ok(computed(doc2, 'H1') === 60, 'its inverse puts 60 back (one undo step)')
}

console.log('\na canvas write that straddles a table is split')
{
  const doc = fixture()
  const write = { B4: { v: 'left' }, C4: { v: '7' }, D4: { v: 8 }, E4: { v: 9 }, C3: { v: 'hdr' }, C7: { v: 1 }, C5: { f: '=1' }, F4: null, D5: null }
  const r = routeCanvasWrite(placedList(doc, 'g'), write as never, coerceForColumn)
  ok(JSON.stringify(Object.keys(r.canvas).sort()) === '["B4","F4"]', `only B4 and F4 stay on the grid (${Object.keys(r.canvas)})`)
  ok(r.dropped === 4, `header, totals, calculated and formula cells are dropped (${r.dropped})`)
  const byCol = Object.fromEntries(r.patches.map((p) => [(p as { col: string }).col, p]))
  ok(JSON.stringify((byCol.amount as { v: unknown[] }).v) === '[7]', 'the text "7" into Number Amount is the number 7')
  ok(JSON.stringify((byCol.qty as { rids: number[]; v: unknown[] })) === JSON.stringify({ op: 'setCells', sheet: 'sales', col: 'qty', rids: [1, 2], v: [8, null] }),
    'Qty takes 8 at row 1 and blank at row 2 (Delete) in ONE patch')
  ok(!('total' in byCol), 'the calculated column is never written')
  const untouched = routeCanvasWrite(placedList(doc, 'g'), { A9: { v: 1 } }, coerceForColumn)
  ok(untouched.patches.length === 0 && JSON.stringify(untouched.canvas) === '{"A9":{"v":1}}', 'CONTROL: a write outside every table is passed through as it was')
  for (const p of [{ op: 'setCanvasCells', sheet: 'g', cells: r.canvas } as Patch, ...r.patches]) applyPatch(doc, p)
  ok(grid(doc).cells.C3?.v === 'HIDDEN' && grid(doc).cells.D5?.v === 'ALSO HIDDEN' && grid(doc).cells.C4 === undefined, 'the hidden grid cells are kept, untouched')
  ok(computed(doc, 'H1') === 57 && computed(doc, 'H3') === 90, `=SUM(Sales[Amount]) is 7+20+30 = 57; =E6 still 90 (${computed(doc, 'H1')}, ${computed(doc, 'H3')})`)
  ok(grid(doc).cells.B4?.v === 'left', 'the grid part of the write landed')
}

console.log('\nInsert ▸ Table: a new empty table placed on the grid')
{
  const doc = fixture()
  ok(newTableName(doc) === 'Table1', 'the first new table is Table1')
  const made = newPlacedTable(doc, 'n1', 'g', 10, 0, { cols: 3, rows: 2 })
  ok('table' in made && made.table.name === 'Table1' && made.table.columns.map((c) => c.name).join() === 'Column1,Column2,Column3' &&
    JSON.stringify(made.table.placed) === '{"on":"g","r":10,"c":0}' && made.table.rids[0][1] === 2, 'three columns Column1..3, two rows, placed at A11')
  ok(JSON.stringify((newPlacedTable(doc, 'n2', 'g', 3, 3) as { problem?: string })) === '{"problem":"overlap"}', 'a table over Sales is refused (overlap)')
  ok((newPlacedTable(doc, 'n2', 'sales', 0, 0) as { problem?: string }).problem === 'no-host', 'a table on a dataset is refused (no-host)')
  ok((newPlacedTable(doc, 'n2', 'g', -1, 0) as { problem?: string }).problem === 'bad-anchor', 'a negative anchor is refused')
  ok((newPlacedTable(doc, 'n2', 'g', 20, 0, { name: 'Sales' }) as { problem?: string }).problem === 'name-taken', 'a taken name is refused')
  ok(tableNameProblem(doc, 'AB12') === 'invalid' && tableNameProblem(doc, 'my table') === 'invalid' && tableNameProblem(doc, 'C') === 'invalid' && tableNameProblem(doc, 'Q4_sales') === null,
    'a name that is a cell address, has a space or is R/C is invalid; Q4_sales is fine')
  const withData = newPlacedTable(doc, 'n3', 'g', 20, 0, { columns: [{ name: 'N', type: 'number' }], rows: 3, data: { N: [1, 'x', { evil: 1 }] }, totals: { N: 'sum' } })
  ok('table' in withData && JSON.stringify((withData.table.data['n3-c1'] as { v: unknown[] }).v) === '[1,"x",null]' && withData.table.totals?.['n3-c1'] === 'sum',
    'scripted data keeps values and blanks an object; totals are keyed by column id')
  ok(coveredCells(grid(doc), { r0: 0, c0: 0, r1: 2, c1: 2 }) === 2 && coveredCells(grid(doc), { r0: 9, c0: 0, r1: 12, c1: 2 }) === 0,
    'coveredCells counts the filled grid cells a table would hide (A1, C3) and none on empty ground')
  // additive: the new table survives a parse round trip, placed, with no repair
  if ('table' in made) {
    const d2 = clone(doc)
    d2.sheets.push(made.table)
    const r = parseDoc(JSON.stringify(d2))
    ok(r.ok && JSON.stringify((r.doc.sheets.find((s) => s.id === 'n1') as TableSheet).placed) === '{"on":"g","r":10,"c":0}' &&
      !r.repairs?.some((x) => x.id === 'n1'), 'the new table parses back placed, with no repair')
    ok(r.ok && !isTab(r.doc, r.doc.sheets.find((s) => s.id === 'n1')!) && isTab(r.doc, r.doc.sheets[0]), 'it is not a tab; its grid is')
    ok(newTableName(d2) === 'Table2', 'the next new table is Table2')
  }
}

console.log('\nthe toolbar knows Insert ▸ Table')
{
  ok(!!ACTIONS.table && actionApplies('table', 'canvas') && !actionApplies('table', 'table') && !actionApplies('table', 'pivot'),
    'Table runs on a spreadsheet only, and says why elsewhere')
}

console.log('\ncollab: `placed` is one last-writer-wins register')
{
  class Rep {
    doc: DashDoc
    state: InstanceType<typeof DashSync>
    constructor(actor: string) { this.doc = fixture(); this.state = new DashSync(actor); this.state.adopt(this.doc) }
    commit(patches: Patch[]) {
      const list = patches.filter((p) => committable(this.doc, p))
      const ops = this.state.local(this.doc, list)
      for (const p of list) applyPatch(this.doc, p)
      this.state.settle(this.doc)
      return ops
    }
    receive(ops: ReturnType<Rep['commit']>) { this.state.apply(this.doc, ops) }
    fp() { const d = clone(this.doc) as unknown as Record<string, unknown>; delete d.modified; return JSON.stringify(d) }
  }
  const move = (r: number, c: number): Patch => ({ op: 'setSheetProps', sheet: 'sales', props: { placed: { on: 'g', r, c } } })
  const A = new Rep('A')
  const B = new Rep('B')
  const oa = A.commit([move(10, 0)])
  const ob = B.commit([move(20, 5)])
  ok(oa.length === 1 && ob.length === 1, 'a move is one op')
  A.receive(ob); B.receive(oa)
  ok(A.fp() === B.fp(), 'two concurrent moves converge')
  const p = JSON.stringify(table(A.doc).placed)
  ok(p === '{"on":"g","r":10,"c":0}' || p === '{"on":"g","r":20,"c":5}', `…on ONE of the two placements, never a blend (${p})`)
  // a move concurrent with a cell edit keeps both
  const C = new Rep('C')
  const D = new Rep('D')
  const oc = C.commit([move(30, 1)])
  const od = D.commit(placedTextPatchOr(D.doc, 'C4', '99'))
  C.receive(od); D.receive(oc)
  ok(C.fp() === D.fp(), 'a move and a concurrent cell edit converge')
  ok(JSON.stringify(table(C.doc).placed) === '{"on":"g","r":30,"c":1}' && (table(C.doc).data.amount as { v: unknown[] }).v[0] === 99,
    'both survive: the table moved AND holds 99')
  ok(grid(C.doc).cells.C3?.v === 'HIDDEN', 'the cell that was hidden under the table is still there, now uncovered')
}
function placedTextPatchOr(doc: DashDoc, a1: string, text: string): Patch[] {
  const r = placedTextPatch(hitAt(doc, a1)!, text, coerceForColumn)
  return 'patches' in r ? r.patches : []
}

console.log('\nwrites built outside the grid (Paste Special, Text to Columns, the Cell panel) are routed too')
{
  const doc = fixture()
  const list = placedList(doc, 'g')
  const other: Patch = { op: 'setSheet', sheet: 'x', props: { name: 'X' } } as never
  // Paste Special ▸ Values at C5 and A1, as canvasPastePatches builds it (the
  // hidden cell's look rides along — the value is what is routed)
  const paste: Patch = { op: 'setCanvasCells', sheet: 'g', cells: { C5: { v: 99, bold: true } as never, A1: { v: 'pasted' } } }
  const r = routeCanvasPatches(list, 'g', [paste, other], 'content', coerceForColumn)
  ok(JSON.stringify(r.patches) === JSON.stringify([
    { op: 'setCanvasCells', sheet: 'g', cells: { A1: { v: 'pasted' } } },
    { op: 'setCells', sheet: 'sales', col: 'amount', rids: [2], v: [99] },
    other,
  ]), `a paste at C5 goes to the TABLE, A1 stays on the grid, others pass through (${JSON.stringify(r.patches)})`)
  const d = clone(doc)
  for (const p of r.patches.slice(0, 2)) applyPatch(d, p)
  ok((table(d).data.amount as { v: unknown[] }).v[1] === 99 && !('C5' in grid(d).cells), 'applied: the table holds 99, no hidden grid cell C5 was written')
  ok(computed(d, 'H1') === 139 && computed(d, 'H2') === 99, `…and =SUM(Sales[Amount]) and =C5 recompute (${computed(d, 'H1')}, ${computed(d, 'H2')})`)
  // a formula pasted into the table is not taken (placedTextPatch's rule)
  const f = routeCanvasPatches(list, 'g', [{ op: 'setCanvasCells', sheet: 'g', cells: { C4: { f: '=1+1' } } }], 'content', coerceForColumn)
  ok(f.patches.length === 0 && f.dropped === 1, 'a formula pasted into a placed cell is dropped, not written under the table')
  // a look (⌘B, a number format) is the table's own: dropped inside, kept outside
  const look = routeCanvasPatches(list, 'g', [{ op: 'setCanvasCells', sheet: 'g', cells: { C3: { v: 'HIDDEN', bold: true } as never, D5: { v: 'ALSO HIDDEN', format: '0.00' } as never, A1: { v: 'outside', bold: true } as never } }], 'look', coerceForColumn)
  ok(JSON.stringify(look.patches) === JSON.stringify([{ op: 'setCanvasCells', sheet: 'g', cells: { A1: { v: 'outside', bold: true } } }]) && look.dropped === 2,
    `a look inside a table is dropped — the hidden cell's value is never re-written into the table (${JSON.stringify(look.patches)})`)
  // another grid's cells are not this grid's tables'
  const elsewhere: Patch = { op: 'setCanvasCells', sheet: 'other', cells: { C5: { v: 1 } } }
  ok(JSON.stringify(routeCanvasPatches(list, 'g', [elsewhere], 'content', coerceForColumn).patches) === JSON.stringify([elsewhere]), 'CONTROL: a write to another grid is untouched')
}

console.log('\nthe tab strip: a move counted in tabs on screen, not in doc.sheets')
{
  const doc = fixture()
  doc.sheets.push({ id: 's2', name: 'Sheet2', kind: 'canvas', cells: {} } as never)
  // doc [Grid, Sales (placed on Grid), Sheet2]; the strip shows [Grid, Sheet2]
  ok(JSON.stringify(stripIds(doc, 'g')) === '["g","s2"]', 'the strip leaves the placed table out')
  ok(JSON.stringify(stripIds(doc, 'sales')) === '["g","sales","s2"]', '…except while it is the sheet on screen')
  const after = (ps: Patch[]) => { const d = clone(doc); for (const p of ps) applyPatch(d, p); return d }
  const drag = stripMovePatches(doc, 'g', stripIds(doc, 'g'), 2)
  const d1 = after(drag)
  ok(JSON.stringify(stripIds(d1, 'g')) === '["s2","g"]', `dragging Grid past Sheet2 shows Sheet2, Grid (${JSON.stringify(d1.sheets.map((s) => s.id))})`)
  ok(stripMovePatches(doc, 'g', stripIds(doc, 'g'), 1).length === 0 && stripMovePatches(doc, 'g', stripIds(doc, 'g'), 0).length === 0,
    'a drop back in its own gap writes nothing (no invisible swap with the placed table)')
  const back = after(stripMovePatches(doc, 's2', stripIds(doc, 'g'), 0))
  ok(JSON.stringify(stripIds(back, 'g')) === '["s2","g"]', 'dragging Sheet2 to the front shows Sheet2, Grid')
  // Move right (the menu) is a drop two gaps on: never a swap with the hidden table
  const nudge = after(stripMovePatches(doc, 'g', stripIds(doc, 'g'), 0 + 2))
  ok(JSON.stringify(stripIds(nudge, 'g')) === '["s2","g"]', 'Move right on Grid moves it past Sheet2, the next tab on screen')
}

console.log('\n100k rows: a painted window stays cheap')
{
  const doc = fixture()
  const made = newPlacedTable(doc, 'big', 'g', 0, 10, {
    columns: [{ name: 'N', type: 'number' }, { name: 'Twice', type: 'number' }], rows: 100_000,
    data: { N: Array.from({ length: 100_000 }, (_, i) => i + 1) },
  })
  ok('table' in made, 'a 100k-row table can be placed')
  if ('table' in made) {
    made.table.columns[1].formula = 'N * 2'
    doc.sheets.push(made.table)
    const list = placedList(doc, 'g')
    const t0 = performance.now()
    const read = placedReader(list, doc.modified)
    let last: unknown = null
    // one painted window at the bottom: 60 rows × 20 columns, as paint asks
    for (let r = 99_960; r < 100_020; r++) {
      for (let c = 0; c < 20; c++) {
        const h = placedHit(list, r, c)
        if (h) last = read(r, c)
      }
    }
    const ms = performance.now() - t0
    ok(read(100_000, 10) === 100_000 && read(100_000, 11) === 200_000, `the last row reads 100000 and its calculated 200000 (${read(100_000, 10)}, ${read(100_000, 11)})`)
    ok(ms < 1500, `the first window, calculated column included, costs ${ms.toFixed(0)}ms (< 1500)`)
    const t1 = performance.now()
    for (let r = 50_000; r < 50_060; r++) for (let c = 0; c < 20; c++) if (placedHit(list, r, c)) last = read(r, c)
    const ms2 = performance.now() - t1
    ok(ms2 < 50, `a scrolled window after that costs ${ms2.toFixed(1)}ms (< 50)`)
    ok(JSON.stringify(placedExtent(list)) === '{"rows":100001,"cols":12}', 'the grid is ruled to the table\'s last row')
    void last
  }
}

console.log(`\n${checks - failures}/${checks} placed-grid checks passed`)
if (failures) process.exit(1)
