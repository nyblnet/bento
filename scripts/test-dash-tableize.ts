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

{
  const o = { id: 'o', name: 'Out', kind: 'canvas', cells: { A3: { f: '=SUM(Sales!A:A)' }, A4: { f: '=SUM(Sales!A1:Sales!A2)' } } }
  const d = { format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [{ id: 's', name: 'Sales', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'a', name: 'Amount', type: 'number' }], data: { a: { enc: 'raw', v: [4, 6] } } }, o] } as unknown as DashDoc
  const r = convertToRange(d, 's'), after = apply(d, r.ok ? r.patches : []), c = (after.sheets.find((x) => x.id === 'o') as unknown as typeof o).cells
  ok(c.A3.f === '=SUM(Sales!A2:A1048576)' && val(after, 'o', 'A3') === 10, `a whole column of it ends where the grid does (got ${c.A3.f})`)
  ok(c.A4.f === '=SUM(Sales!A2:Sales!A3)' && val(after, 'o', 'A4') === 10, `a range that names it at both ends (got ${c.A4.f})`)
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
  // Formulas that cannot stay formulas are never frozen without being asked.
  const asked = formatAsTable(d, 'g', box('A1', 'D3'), { sheetId: 'tt', name: 'Table1', header: true })
  ok(!asked.ok && asked.code === 'formulas' && asked.cells?.join() === 'D2,D3',
    `without consent, formulas that would become values REFUSE, naming the cells (got ${asked.ok ? 'ok' : `${asked.code} ${asked.cells}`})`)
  const r = formatAsTable(d, 'g', box('A1', 'D3'), { sheetId: 'tt', name: 'Table1', header: true, freeze: true })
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
  ok(r.ok && r.findings.some((f) => f.code === 'formula-valued' && /2 formulas \(D2, D3\)/.test(f.message) && /Undo brings them back/.test(f.message)),
    'and a finding names the two formulas kept as values, and says undo brings them back')
  ok(r.ok && !r.findings.some((f) => /still on the spreadsheet|still on the sheet/.test(f.message)),
    'no finding claims an original is "still on the spreadsheet": in place, the range was consumed')
  ok(r.ok && !r.findings.some((f) => f.code === 'copy-not-move'), 'no "the range is unchanged" reassurance: in place, it is not')
  ok(r.ok && r.id === 'tt', 'the result names the new table')
}

console.log('\nvalues are kept EXACTLY: the table is what every formula reads now')
{
  const grid = (cells: Record<string, CanvasCell>) => ({
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells } as CanvasSheet],
  } as unknown as DashDoc)
  // A mixed number/text column: as a COPY, promote types it number and blanks
  // "n/a"; in place that would leave =SUM reading strings, or nothing.
  const mixed = grid({ A1: { v: 'V' }, A2: { v: 5 }, A3: { v: 'n/a' }, A4: { v: 7 }, F1: { f: '=SUM(A2:A4)' }, F2: { f: '=A3' } })
  ok(val(mixed, 'g', 'F1') === 12, `CONTROL: =SUM(A2:A4) over 5, "n/a", 7 is 12 (got ${val(mixed, 'g', 'F1')})`)
  const m = formatAsTable(mixed, 'g', box('A1', 'A4'), { sheetId: 'm', name: 'Table1', header: true })
  const ma = apply(mixed, m.ok ? m.patches : [])
  ok(val(ma, 'g', 'F1') === 12 && val(ma, 'g', 'F2') === 'n/a',
    `a mixed column keeps every value: =SUM still 12, =A3 still "n/a" (got ${val(ma, 'g', 'F1')}, ${JSON.stringify(val(ma, 'g', 'F2'))})`)
  ok(m.ok && m.findings.some((f) => f.code === 'values-kept' && f.column === 'V'), 'and a finding says the column holds its values as they were')
  // Leading zeros: '02134' is text a person typed, not the number 2134.
  const zips = grid({ A1: { v: 'Zip' }, A2: { v: '02134' }, A3: { v: '00501' }, B1: { v: 'Code' }, B2: { v: '007' }, B3: { v: '010' },
    F1: { f: '=A2' }, F2: { f: '=LEN(A2)' }, F3: { f: '=B2' } })
  const z = formatAsTable(zips, 'g', box('A1', 'B3'), { sheetId: 'z', name: 'Table1', header: true })
  const za = apply(zips, z.ok ? z.patches : [])
  ok(val(za, 'g', 'F1') === '02134' && val(za, 'g', 'F2') === 5 && val(za, 'g', 'F3') === '007',
    `leading zeros survive: =A2 "02134", =LEN(A2) 5, =B2 "007" (got ${JSON.stringify([val(za, 'g', 'F1'), val(za, 'g', 'F2'), val(za, 'g', 'F3')])})`)
  // …and Convert to range writes back exactly what was there.
  const mb = convertToRange(ma, 'm')
  const mback = byId(apply(ma, mb.ok ? mb.patches : []), 'g')
  ok(mback.cells.A2?.v === 5 && mback.cells.A3?.v === 'n/a' && mback.cells.A4?.v === 7,
    `round trip: 5, "n/a", 7 come back as 5, "n/a", 7 (got ${JSON.stringify([mback.cells.A2?.v, mback.cells.A3?.v, mback.cells.A4?.v])})`)
  const zb = convertToRange(za, 'z')
  const zback = byId(apply(za, zb.ok ? zb.patches : []), 'g')
  ok(zback.cells.A2?.v === '02134' && zback.cells.B2?.v === '007', `round trip: "02134" and "007" stay text (got ${JSON.stringify([zback.cells.A2?.v, zback.cells.B2?.v])})`)
  // CONTROL: a clean numeric column is still typed number.
  const clean = formatAsTable(grid({ A1: { v: 'N' }, A2: { v: 1 }, A3: { v: 2 } }), 'g', box('A1', 'A3'), { sheetId: 'n', name: 'T', header: true })
  const cs = clean.ok ? (clean.patches[0] as { sheet: TableSheet }).sheet : null
  ok(cs?.columns[0].type === 'number', `CONTROL: a column of numbers is still a number column (got ${cs?.columns[0].type})`)
}

console.log('\nformulas that read OUTSIDE the range are not frozen silently')
{
  const d = {
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: {
      A1: { v: 'Item' }, B1: { v: 'Qty' }, C1: { v: 'Cost' },
      A2: { v: 'Tea' }, B2: { v: 10 }, C2: { f: '=B2*$F$1' },
      A3: { v: 'Jam' }, B3: { v: 20 }, C3: { f: '=B3*$F$1' },
      F1: { v: 0.5 }, Z1: { f: '=C2+C3' },
    } } as CanvasSheet],
  } as unknown as DashDoc
  const r = formatAsTable(d, 'g', box('A1', 'C3'), { sheetId: 't', name: 'Table1', header: true })
  ok(!r.ok && r.code === 'formulas' && r.cells?.join() === 'C2,C3' && /Nothing was changed/.test(r.message),
    `a $F$1 rate formula: refused, naming C2 and C3 (got ${r.ok ? 'ok' : `${r.code} ${r.cells}`})`)
  const f = formatAsTable(d, 'g', box('A1', 'C3'), { sheetId: 't', name: 'Table1', header: true, freeze: true })
  ok(f.ok && f.findings.some((x) => x.code === 'formula-valued' && /C2, C3/.test(x.message) && /Convert to range does not/.test(x.message))
    && !f.findings.some((x) => /still on the spreadsheet/.test(x.message)),
    'with consent they become values, and the finding names them and says what undo does — no "the original is still there"')
  // A running total differs by row: the same refusal.
  const run = {
    ...d, sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: {
      A1: { v: 'N' }, B1: { v: 'Run' }, A2: { v: 1 }, B2: { f: '=A2' }, A3: { v: 2 }, B3: { f: '=B2+A3' }, A4: { v: 3 }, B4: { f: '=B3+A4' },
    } } as CanvasSheet],
  } as unknown as DashDoc
  const rr = formatAsTable(run, 'g', box('A1', 'B4'), { sheetId: 't', name: 'Table1', header: true })
  ok(!rr.ok && rr.code === 'formulas', `a running total: refused, not frozen (got ${rr.ok ? 'ok' : rr.code})`)
}

console.log('\nConvert to range: a calculated column over columns NAMED like addresses (Q1, FY2024)')
{
  const d = {
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: {
      H1: { v: 'FY2024' }, I1: { v: 'FY2025' }, J1: { v: 'Growth' },
      H2: { v: 100 }, I2: { v: 130 }, J2: { f: '=I2-H2' },
      H3: { v: 200 }, I3: { v: 240 }, J3: { f: '=I3-H3' },
      F2: { f: '=SUM(J2:J3)' },
      FY2024: { v: 999 },
    } } as CanvasSheet],
  } as unknown as DashDoc
  ok(val(d, 'g', 'F2') === 70, `CONTROL: =SUM(J2:J3) is 70 (got ${val(d, 'g', 'F2')})`)
  const r = formatAsTable(d, 'g', box('H1', 'J3'), { sheetId: 't', name: 'Table1', header: true })
  const on = apply(d, r.ok ? r.patches : [])
  const growth = (on.sheets.find((s) => s.id === 't') as TableSheet | undefined)?.columns.find((c) => c.name === 'Growth')
  ok(typeof growth?.formula === 'string' && val(on, 'g', 'F2') === 70, `CONTROL: it lifts to a calculated column and still reads 70 (${growth?.formula})`)
  const c = convertToRange(on, 't')
  const after = apply(on, c.ok ? c.patches : [])
  const g = byId(after, 'g')
  ok(g.cells.J2?.f === '=I2-H2' && g.cells.J3?.f === '=I3-H3', `FY2025-FY2024 becomes =I2-H2, not =FY2025-FY2024 (got ${g.cells.J2?.f}, ${g.cells.J3?.f})`)
  ok(val(after, 'g', 'F2') === 70, `=SUM(J2:J3) still reads 70 (got ${val(after, 'g', 'F2')})`)
  // Q1/Q2/Total, the reviewer's other spelling, with the header row at the top.
  const q = {
    ...d, sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: {
      A1: { v: 'Q1' }, B1: { v: 'Q2' }, C1: { v: 'Total' },
      A2: { v: 1 }, B2: { v: 2 }, C2: { f: '=A2+B2' }, A3: { v: 3 }, B3: { v: 4 }, C3: { f: '=A3+B3' },
      E1: { f: '=C2+C3' },
    } } as CanvasSheet],
  } as unknown as DashDoc
  const qr = formatAsTable(q, 'g', box('A1', 'C3'), { sheetId: 't', name: 'Table1', header: true })
  const qon = apply(q, qr.ok ? qr.patches : [])
  const qc = convertToRange(qon, 't')
  const qafter = apply(qon, qc.ok ? qc.patches : [])
  ok(byId(qafter, 'g').cells.C2?.f === '=A2+B2' && val(qafter, 'g', 'E1') === 10,
    `Total = Q1+Q2 comes back as =A2+B2 and =C2+C3 is still 10 (got ${byId(qafter, 'g').cells.C2?.f}, ${val(qafter, 'g', 'E1')})`)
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
  // Removing a sheet is a TOMBSTONE now (crdt.ts `setSheet`): a snapshot
  // carried none, so the peer kept the table drawn over the cells that came
  // back, and its next snapshot resurrected it on the converting replica.
  ok(!B.doc.sheets.some((s) => s.id === 'inv'), 'Convert to range: the PEER drops the table too')
  // B's next sheet insert travels as an op; a whole-state snapshot from B (a
  // reconnect sends one) must not bring the converted table back on A either.
  A.receive(B.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { I1: { v: 'n' }, H2: { v: 'x' }, I2: { v: 1 } } } as Patch]))
  const made2 = formatAsTable(B.doc, 'g', box('H1', 'I2'), { sheetId: 't2', name: 'Table2', header: true })
  ok(made2.ok, `CONTROL: the peer can format another block (${made2.ok ? '' : made2.message})`)
  const ob2 = B.commit(made2.ok ? made2.patches : [])
  ok(!ob2.snap, 'a new sheet travels as an op, not a whole-state snapshot')
  A.receive(ob2)
  A.receive({ ops: [], snap: { doc: clone(B.doc), state: clone(B.state.toJSON()) } })
  ok(!A.doc.sheets.some((s) => s.id === 'inv') && A.doc.sheets.some((s) => s.id === 't2'),
    `the peer's snapshot does NOT resurrect the converted table on A (inv ${A.doc.sheets.some((s) => s.id === 'inv')}, t2 ${A.doc.sheets.some((s) => s.id === 't2')})`)
  ok(A.fp() === B.fp(), 'and the two workbooks are identical')
}

console.log('\ncollab: undo of Format as table, and undo of Convert to range, converge')
{
  const { DashSync, committable } = await import('../dash/src/sync/crdt.ts')
  const { Store } = await import('../dash/src/store.ts')
  type Patch = import('../dash/src/store.ts').Patch
  type Msg = { ops: unknown[]; snap?: { doc: DashDoc; state: unknown } }
  // As sync/session.ts wires it: the store's beforePatch/afterPatch hooks, so
  // undo and redo go through the same op minting as a commit.
  const rep = (actor: string) => {
    const store = new Store(invoice())
    const state = new DashSync(actor)
    state.adopt(store.doc)
    const out: Msg[] = []
    let ops: unknown[] = []
    const s = store as unknown as { beforePatch(fn: (p: Patch[]) => Patch[]): void; afterPatch(fn: () => void): void }
    s.beforePatch((patches) => { const list = patches.filter((p) => committable(store.doc, p)); ops = state.local(store.doc, list); return list })
    s.afterPatch(() => {
      state.settle(store.doc)
      const m: Msg = { ops }
      if (state.unsynced) { state.unsynced = false; m.snap = { doc: clone(store.doc), state: clone(state.toJSON()) } }
      out.push(m)
    })
    const receive = (m: Msg) => {
      state.apply(store.doc, m.ops as never)
      if (m.snap) state.mergeSnapshot(store.doc, clone(m.snap.doc), clone(m.snap.state) as never)
      state.settle(store.doc)
    }
    const fp = () => {
      const d = clone(store.doc) as unknown as { sheets: Array<{ id: string }>; modified?: string }
      delete d.modified
      d.sheets.sort((a, b) => (a.id < b.id ? -1 : 1))
      return canon(d)
    }
    return { store, out, receive, fp, has: (id: string) => store.doc.sheets.some((x) => x.id === id) }
  }
  const A = rep('A'), B = rep('B')
  const flush = () => { for (const m of A.out.splice(0)) B.receive(m); for (const m of B.out.splice(0)) A.receive(m) }
  const made = formatAsTable(A.store.doc, 'g', box('B2', 'C5'), { sheetId: 'inv', name: 'Table1', header: true })
  A.store.commit(made.ok ? made.patches : []); flush()
  ok(B.has('inv') && A.fp() === B.fp(), 'Format as table reaches the peer')
  A.store.undo(); flush()
  ok(!A.has('inv') && !B.has('inv') && byId(B.store.doc, 'g').cells.B3?.v === 'Tea' && A.fp() === B.fp(),
    `⌘Z of Format as table: the table is gone on BOTH, the cells are back (A ${A.has('inv')}, B ${B.has('inv')})`)
  A.store.redo(); flush()
  ok(A.has('inv') && B.has('inv') && A.fp() === B.fp(), `redo brings it back on both (A ${A.has('inv')}, B ${B.has('inv')})`)
  const conv = convertToRange(A.store.doc, 'inv')
  A.store.commit(conv.ok ? conv.patches : []); flush()
  ok(!A.has('inv') && !B.has('inv') && A.fp() === B.fp(), 'Convert to range converges')
  A.store.undo(); flush()
  ok(A.has('inv') && B.has('inv') && A.fp() === B.fp(),
    `⌘Z of Convert to range: a sheet buried by a tombstone comes back on both (A ${A.has('inv')}, B ${B.has('inv')})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
