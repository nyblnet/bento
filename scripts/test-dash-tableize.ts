#!/usr/bin/env node
// Format as table / Convert to range, in place.
//
//   node scripts/test-dash-tableize.ts
//
// docs/dash-unified.md. Every row APPLIES the returned patches with the store's
// own `applyPatch` and then recalculates the whole workbook, so what is checked
// is the outcome a reader sees — never the shape of the patch list. The proof
// that matters most: formulas that pointed at the range before keep giving the
// SAME answer after it becomes a table, and after it becomes a range again.

import { applyPatch } from '../dash/src/store.ts'
import { cellKey, recalcWorkbook, workbookSources } from '../dash/src/cellformula.ts'
import { parseRef } from '../dash/src/a1.ts'
import { convertToRange, formatAsTable } from '../dash/src/tableize.ts'
import { judgePlacements, isTab } from '../dash/src/placement.ts'
import type { CanvasCell, CanvasSheet, DashDoc, TableSheet } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
/** JSON with object keys sorted: a cell map's insertion order is not content. */
const canon = (x: unknown): string => JSON.stringify(x, (_k, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v)
const apply = (d: DashDoc, patches: unknown[]): DashDoc => {
  const out = clone(d)
  for (const p of patches) applyPatch(out, p as never)
  return out
}
const byId = (d: DashDoc, id: string) => d.sheets.find((s) => s.id === id) as CanvasSheet
const val = (d: DashDoc, sheet: string, a1: string) => {
  const r = parseRef(a1)!
  return recalcWorkbook(workbookSources(d)).get(sheet)?.values.get(cellKey(r.row, r.col))
}
const box = (a: string, b: string) => {
  const x = parseRef(a)!, y = parseRef(b)!
  return { top: x.row, left: x.col, bottom: y.row, right: y.col }
}

// An invoice on a grid: header in B2:C2, three lines, and formulas OUTSIDE the
// range pointing in by address — the idiom promote.ts refused to break.
function invoice(): DashDoc {
  const cells: Record<string, CanvasCell> = {
    B2: { v: 'Item' }, C2: { v: 'Price' },
    B3: { v: 'Tea' }, C3: { v: 3 },
    B4: { v: 'Cake' }, C4: { v: 5 },
    B5: { v: 'Jam' }, C5: { v: 7 },
    E2: { f: '=SUM(C3:C5)' },
    E3: { f: '=C4*10' },
    E4: { f: '=B2' },
  }
  return {
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [
      { id: 'g', name: 'Invoice', kind: 'canvas', cells } as CanvasSheet,
      { id: 'other', name: 'Other', kind: 'canvas', cells: { A1: { f: '=Invoice!C5+1' } } } as CanvasSheet,
    ],
  } as unknown as DashDoc
}

console.log('\nFormat as table: the range becomes a table where it stood')
const before = invoice()
const answers = (d: DashDoc) => [val(d, 'g', 'E2'), val(d, 'g', 'E3'), val(d, 'g', 'E4'), val(d, 'other', 'A1')]
ok(JSON.stringify(answers(before)) === '[15,50,"Item",8]', `CONTROL: before, the formulas read 15, 50, "Item", 8 (got ${JSON.stringify(answers(before))})`)
const made = formatAsTable(before, 'g', box('B2', 'C5'), { sheetId: 'inv', name: 'Lines', at: '2026-10-20' })
ok(made.ok, `formatAsTable succeeds (${made.ok ? '' : made.message})`)
const tabled = apply(before, made.ok ? made.patches : [])
const t = tabled.sheets.find((s) => s.id === 'inv') as TableSheet
ok(!!t && JSON.stringify(t.placed) === '{"on":"g","r":1,"c":1}', `the table sits on the grid with its header at B2 (got ${JSON.stringify(t?.placed)})`)
ok(t?.columns.map((c) => c.name).join() === 'Item,Price' && t.columns[1].type === 'number', 'columns are named from the header row and typed from the data')
ok(!isTab(tabled, t), 'it is not a tab of its own')
ok(['B2', 'C3', 'B5'].every((k) => !byId(tabled, 'g').cells[k]), 'the grid no longer holds the range\'s cells: the table does')
ok(JSON.stringify(answers(tabled)) === '[15,50,"Item",8]', `every formula pointing in by address gives the SAME answer (got ${JSON.stringify(answers(tabled))})`)
ok(t?.steps.length === 0, 'no "copied from" provenance: the table IS the range')

console.log('\nFormat as table refuses what it cannot do in place')
{
  // Data only in B3:C5; the row above (B2:C2) is cleared, then blocked or not.
  const headless = () => { const d = invoice(); const c = (d.sheets[0] as CanvasSheet).cells; delete c.B2; delete c.C2; return d }
  const noHeader = headless()
  ;(noHeader.sheets[0] as CanvasSheet).cells.C2 = { v: 'blocked' }
  const r = formatAsTable(noHeader, 'g', box('B3', 'C5'), { sheetId: 'x', name: 'X', header: false })
  ok(!r.ok && /row above/.test(r.message), 'no header and the row above is occupied: refused, and says why')
  const r2 = formatAsTable(headless(), 'g', box('B3', 'C5'), { sheetId: 'x', name: 'X', header: false })
  ok(r2.ok && r2.placed.r === 1, 'CONTROL: no header but the row above is free — the header goes there')
  const clash = formatAsTable(tabled, 'g', box('C4', 'E6'), { sheetId: 'y', name: 'Y' })
  ok(!clash.ok, 'a range overlapping an existing table is refused')
}

console.log('\nConvert to range: the cells come back where they were')
{
  // Give the table a calculated column, a totals row, and outside formulas in
  // every spelling that names it.
  const d = clone(tabled)
  const tt = d.sheets.find((s) => s.id === 'inv') as TableSheet
  tt.columns.push({ id: 'dbl', name: 'Double', type: 'number', formula: 'Price * 2' })
  ;(tt.data as Record<string, unknown>).dbl = { enc: 'raw', v: [null, null, null] }
  tt.totals = { price: 'sum' } as never
  const g = byId(d, 'g')
  g.cells.G1 = { f: '=SUM(Lines[Price])' }
  g.cells.G2 = { f: '=Lines[[#Totals],[Price]]' }
  g.cells.G3 = { f: '=D4' }
  byId(d, 'other').cells.A2 = { f: '=Lines!B2*100' }
  const pre = [val(d, 'g', 'E2'), val(d, 'g', 'G1'), val(d, 'g', 'G2'), val(d, 'other', 'A2'), val(d, 'g', 'G3')]
  ok(JSON.stringify(pre) === '[15,15,15,500,10]', `CONTROL: on the table, the answers are 15, 15, 15, 500, 10 (got ${JSON.stringify(pre)})`)

  const back = convertToRange(d, 'inv')
  ok(back.ok, 'convertToRange succeeds')
  const after = apply(d, back.ok ? back.patches : [])
  ok(!after.sheets.some((s) => s.id === 'inv'), 'the table is gone')
  const post = [val(after, 'g', 'E2'), val(after, 'g', 'G1'), val(after, 'g', 'G2'), val(after, 'other', 'A2'), val(after, 'g', 'G3')]
  ok(JSON.stringify(post) === JSON.stringify(pre), `every answer is unchanged after converting back (got ${JSON.stringify(post)})`)
  const gg = byId(after, 'g')
  ok(gg.cells.G1?.f === '=SUM(Invoice!C3:C5)', `a structured reference became the cells it meant (G1 is ${gg.cells.G1?.f})`)
  ok(byId(after, 'other').cells.A2?.f === '=Invoice!C4*100', `a dataset address became the grid address of the same cell (got ${byId(after, 'other').cells.A2?.f})`)
  ok(gg.cells.D4?.f === '=C4 * 2', `the calculated column became a formula in each row (D4 is ${gg.cells.D4?.f})`)
  ok(gg.cells.C6?.f === '=SUM(C3:C5)', `the totals row became a formula over the cells above (C6 is ${gg.cells.C6?.f})`)
}

console.log('\nan UNPLACED table converts on its own sheet, header in row 1')
{
  const d = {
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [
      { id: 's', name: 'Sales', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [],
        columns: [{ id: 'a', name: 'Amount', type: 'number' }], data: { a: { enc: 'raw', v: [4, 6] } } },
      { id: 'o', name: 'Out', kind: 'canvas', cells: { A1: { f: '=Sales!A2' }, A2: { f: '=SUM(Sales[Amount])' } } },
    ],
  } as unknown as DashDoc
  const pre = [val(d, 'o', 'A1'), val(d, 'o', 'A2')]
  const r = convertToRange(d, 's')
  const after = apply(d, r.ok ? r.patches : [])
  const s = after.sheets.find((x) => x.id === 's')!
  ok(s.kind === 'canvas' && after.sheets.indexOf(s) === 0, 'the sheet keeps its id and its place in the tabs, as a grid')
  ok(JSON.stringify([val(after, 'o', 'A1'), val(after, 'o', 'A2')]) === JSON.stringify(pre) && pre[0] === 6,
    `=Sales!A2 (second DATA row, 6) still reads 6 once row 1 is the header (got ${JSON.stringify([val(after, 'o', 'A1'), val(after, 'o', 'A2')])})`)
}

console.log('\nround trip: table → range → table leaves the workbook answering the same')
{
  const back = convertToRange(tabled, 'inv')
  const ranged = apply(tabled, back.ok ? back.patches : [])
  const again = formatAsTable(ranged, 'g', box('B2', 'C5'), { sheetId: 'inv2', name: 'Lines' })
  const re = apply(ranged, again.ok ? again.patches : [])
  ok(JSON.stringify(answers(re)) === '[15,50,"Item",8]', `same answers after a full round trip (got ${JSON.stringify(answers(re))})`)
  ok(judgePlacements(re).honoured.has('inv2'), 'and the new table is placed')
}

console.log('\nformulas inside the range: a column of one shape stays a formula, the rest keep their values')
{
  const d = {
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: {
      A1: { v: 'Item' }, B1: { v: 'Qty' }, C1: { v: 'Twice' }, D1: { v: 'Odd' },
      A2: { v: 'Tea' }, B2: { v: 2 }, C2: { f: '=B2*2' }, D2: { f: '=B2+1' },
      A3: { v: 'Jam' }, B3: { v: 5 }, C3: { f: '=B3*2' }, D3: { f: '=B2*B3' },
      F1: { f: '=SUM(D2:D3)' }, G1: { f: '=C3' }, G2: { f: '=D2' }, G3: { f: '=D3' },
    } } as CanvasSheet],
  } as unknown as DashDoc
  ok(val(d, 'g', 'F1') === 13, `CONTROL: before, =SUM(D2:D3) reads 3 + 10 = 13 (got ${val(d, 'g', 'F1')})`)
  const r = formatAsTable(d, 'g', box('A1', 'D3'), { sheetId: 'tt', name: 'Table1', header: true })
  ok(r.ok, `formatAsTable succeeds (${r.ok ? '' : r.message})`)
  const after = apply(d, r.ok ? r.patches : [])
  const tt = after.sheets.find((s) => s.id === 'tt') as TableSheet
  const twice = tt.columns.find((c) => c.name === 'Twice')
  ok(typeof twice?.formula === 'string' && val(after, 'g', 'G1') === 10,
    `a column whose every cell is the same formula becomes a CALCULATED column, as Excel's does, and computes placed (=C3 reads ${val(after, 'g', 'G1')})`)
  const odd = tt.columns.find((c) => c.name === 'Odd')
  ok(!odd?.formula && !Object.keys(tt.cells ?? {}).some((k) => k.startsWith(`${odd?.id}:`)),
    'formulas that differ row to row are NOT per-cell overrides (a placed table would read those in its own coordinates)')
  ok(val(after, 'g', 'G2') === 3 && val(after, 'g', 'G3') === 10 && val(after, 'g', 'F1') === 13,
    `…they keep the values they computed, so =D2, =D3 and =SUM(D2:D3) still read 3, 10, 13 (got ${val(after, 'g', 'G2')}, ${val(after, 'g', 'G3')}, ${val(after, 'g', 'F1')})`)
  ok(r.ok && r.findings.some((f) => f.code === 'formula-valued' && /2 formulas/.test(f.message)),
    'and a finding says two formulas were kept as values, and that undo brings them back')
  ok(r.ok && !r.findings.some((f) => f.code === 'copy-not-move'), 'no "the range is unchanged" reassurance: in place, it is not')
  ok(r.ok && r.id === 'tt', 'the result names the new table')
}

console.log('\nrefusals carry a code the UI words in the reader\'s language')
{
  const empty = formatAsTable(invoice(), 'g', box('H10', 'I12'), { sheetId: 'x', name: 'X' })
  ok(!empty.ok && empty.code === 'empty', `an empty range: 'empty' (got ${!empty.ok ? empty.code : 'ok'})`)
  const one = formatAsTable(invoice(), 'g', box('B2', 'C2'), { sheetId: 'x', name: 'X', header: true })
  ok(!one.ok && one.code === 'header-only', `a header and nothing under it: 'header-only' (got ${!one.ok ? one.code : 'ok'})`)
  const over = formatAsTable(tabled, 'g', box('C4', 'E6'), { sheetId: 'y', name: 'Y', header: true })
  ok(!over.ok && over.code === 'overlap', `overlapping a table: 'overlap' (got ${!over.ok ? over.code : 'ok'})`)
  const notGrid = formatAsTable(tabled, 'inv', box('A1', 'B2'), { sheetId: 'y', name: 'Y' })
  ok(!notGrid.ok && notGrid.code === 'not-grid', `on a dataset: 'not-grid' (got ${!notGrid.ok ? notGrid.code : 'ok'})`)
}

console.log('\n⌘T / ctrl+T (and ctrl+L) is Format as table, and the shortcut card says so')
{
  const { keyToAction } = await import('../dash/src/select.ts')
  const { readFileSync } = await import('node:fs')
  // help.ts imports its stylesheet, so node reads its label table as text
  const helpSrc = readFileSync(new URL('../dash/src/help.ts', import.meta.url), 'utf8')
  ok(keyToAction({ key: 't', metaKey: true })?.kind === 'formatTable' && keyToAction({ key: 't', ctrlKey: true })?.kind === 'formatTable',
    '⌘T and ctrl+T are formatTable')
  ok(keyToAction({ key: 'l', ctrlKey: true })?.kind === 'formatTable', "ctrl+L, Excel's older key, too")
  ok(keyToAction({ key: 'T', ctrlKey: true, shiftKey: true }) === null, '⇧⌘T stays the browser\'s (reopen a closed tab)')
  ok(keyToAction({ key: 't' }) === null, 'CONTROL: a bare t types a t')
  ok(/'formatTable': \['clip', 'Format the selection as a table'\]/.test(helpSrc), 'the card has a labelled row for it')
}

console.log('\na structured reference can be TYPED into a grid cell')
{
  const { cellFormulaProblem } = await import('../dash/src/cellformula.ts')
  ok(cellFormulaProblem('=SUM(Table1[Amount])') === null, 'the editor does not refuse =SUM(Table1[Amount]) as a stray bracket')
  ok(cellFormulaProblem('=Table1[[#Totals],[Amount]]') === null, '…nor =Table1[[#Totals],[Amount]]')
  ok(cellFormulaProblem('=SUM(Table1[Amount]')?.code === 'unclosed', 'CONTROL: an unclosed bracket is still refused')
  ok(cellFormulaProblem('=SUM(Table1[Amount]) +')?.code === 'incomplete', 'CONTROL: a formula that ends on an operator is still refused')
}

console.log('\none undo step each way, through the real store')
{
  const { Store } = await import('../dash/src/store.ts')
  const store = new Store(invoice())
  const fp = () => canon(store.doc.sheets)
  const start = fp()
  const r = formatAsTable(store.doc, 'g', box('B2', 'C5'), { sheetId: 'inv', name: 'Table1', header: true })
  store.commit(r.ok ? r.patches : [])
  ok(store.doc.sheets.some((s) => s.id === 'inv') && !byId(store.doc, 'g').cells.B3, 'committed: the table stands where the range was')
  store.undo()
  ok(fp() === start, 'ONE undo puts the range back exactly')
  store.redo()
  const c = convertToRange(store.doc, 'inv')
  const tabledFp = fp()
  store.commit(c.ok ? c.patches : [])
  ok(!store.doc.sheets.some((s) => s.id === 'inv') && byId(store.doc, 'g').cells.B3?.v === 'Tea', 'Convert to range: plain cells again')
  store.undo()
  ok(fp() === tabledFp, 'ONE undo brings the table back exactly')
}

console.log('\ncollab: Format as table against a concurrent edit converges')
{
  // As sync/session.ts does it: ops for what the engine can express, and a
  // whole-state snapshot (mergeSnapshot) when a patch left it `unsynced` —
  // a new sheet (`setSheet`) is one of those, for Insert ▸ Table too.
  const { DashSync, committable } = await import('../dash/src/sync/crdt.ts')
  type Patch = import('../dash/src/store.ts').Patch
  type Sent = { ops: unknown[]; snap?: { doc: DashDoc; state: unknown } }
  class Rep {
    doc: DashDoc
    state: InstanceType<typeof DashSync>
    constructor(actor: string) { this.doc = invoice(); this.state = new DashSync(actor); this.state.adopt(this.doc) }
    commit(patches: Patch[]): Sent {
      const list = patches.filter((p) => committable(this.doc, p))
      const ops = this.state.local(this.doc, list)
      for (const p of list) applyPatch(this.doc, p)
      this.state.settle(this.doc)
      if (!this.state.unsynced) return { ops }
      this.state.unsynced = false
      return { ops, snap: { doc: clone(this.doc), state: clone(this.state.toJSON()) } }
    }
    receive(m: Sent) {
      this.state.apply(this.doc, m.ops as never)
      if (m.snap) this.state.mergeSnapshot(this.doc, clone(m.snap.doc), clone(m.snap.state) as never)
      this.state.settle(this.doc)
    }
    // KNOWN, NOT THIS CHANGE'S: a sheet that arrives by snapshot has no
    // order key, so mergeSnapshot puts it first on the peer — the same for
    // Insert ▸ Table and the tab strip's + take that path too (reported). A placed
    // table has no tab, so its index is invisible; content is compared here,
    // and the ORDER of the sheets that DO have tabs separately.
    fp() {
      const d = clone(this.doc) as unknown as { sheets: Array<{ id: string }>; modified?: string }
      delete d.modified
      d.sheets.sort((a, b) => (a.id < b.id ? -1 : 1))
      return canon(d)
    }
    tabs() { return this.doc.sheets.filter((s) => isTab(this.doc, s)).map((s) => s.id).join() }
  }
  const A = new Rep('A')
  const B = new Rep('B')
  const made = formatAsTable(A.doc, 'g', box('B2', 'C5'), { sheetId: 'inv', name: 'Table1', header: true })
  const oa = A.commit(made.ok ? made.patches : [])
  const ob = B.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { H1: { v: 'peer' } } } as Patch])
  A.receive(ob); B.receive(oa)
  ok(A.fp() === B.fp(), 'a Format as table and a concurrent edit elsewhere converge')
  ok(A.tabs() === B.tabs() && A.tabs() === 'g,other', `the tabs read the same on both (${A.tabs()} / ${B.tabs()})`)
  ok(B.doc.sheets.some((s) => s.id === 'inv') && byId(B.doc, 'g').cells.H1?.v === 'peer' && !byId(B.doc, 'g').cells.B3,
    'both survive on the peer: the table (its range consumed) AND the peer\'s cell')
  const conv = convertToRange(A.doc, 'inv')
  const oc = A.commit(conv.ok ? conv.patches : [])
  B.receive(oc)
  const cellsOf = (r: Rep) => canon(byId(r.doc, 'g').cells)
  ok(cellsOf(A) === cellsOf(B) && byId(B.doc, 'g').cells.B3?.v === 'Tea' && byId(B.doc, 'g').cells.C2?.v === 'Price',
    'Convert to range: the plain cells, header row included, reach the peer exactly')
  // KNOWN, NOT THIS CHANGE'S (reported with the PR): removing a sheet is a
  // `setSheet` with no sheet, which the engine ships only as a snapshot, and a
  // snapshot carries no tombstone — so the PEER keeps the table, drawn over
  // the cells that came back (a sheet added then removed this way; the tab
  // strip's Delete takes the same path, unverified here). Printed,
  // not asserted, until the sync engine mints sheetIns/sheetDel for setSheet.
  console.log(`  note  the peer ${B.doc.sheets.some((s) => s.id === 'inv') ? 'still holds' : 'dropped'} the removed table (sheet removal by snapshot)`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
