#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PIVOT STRAIGHT FROM CELLS (dash/src/pivotcells.ts): what is read as a dataset, which column each field is when columns and rows move,
// alone and with two people at once, and that nothing of the cells is kept in the pivot.
//
//   node scripts/test-dash-pivotcells.ts      RUNS=2000 SEED=5 for more random rooms
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { cellSource, errorsIn, firstPivot, headingRow, lostName, pinned, pivotCells, pivotsMoved, pivotsToCells, pivotsToTable, repointed } = await import('../dash/src/pivotcells.ts')
const { runPivot } = await import('../dash/src/pivot.ts')
const { calculated } = await import('../dash/src/calc.ts')
const { addField } = await import('../dash/src/pivotfields.ts')
const { canvasKey } = await import('../dash/src/canvascell.ts')
const { Store } = await import('../dash/src/store.ts')
const { DashSync } = await import('../dash/src/sync/crdt.ts')
const { validateDoc } = await import('../dash/src/validate.ts') as any // eslint-disable-line @typescript-eslint/no-explicit-any
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let checks = 0, failures = 0
const flat = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([m], [n]) => (m < n ? -1 : 1))) : x)) ?? ''
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [flat(got), flat(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const cellsOf = (l: unknown[][], top = 0, left = 0): Any => Object.fromEntries(l.flatMap((row, r) => row.flatMap((v, c) => (v === null ? [] : [[canvasKey(top + r, left + c), v && typeof v === 'object' ? v : { v }]]))))
const LIST = [['Region', 'Quarter', 'Amount'], ['North', 'Q1', 10], ['South', 'Q1', 20], ['North', 'Q2', 5], ['South', 'Q2', { f: '=C2*4' }]]
const doc = (cells: Any, ...more: Any[]): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }, ...more] })
const read = (d: Any, c: Any): Any => { const s = d.sheets.find((x: Any) => x.id === 's'); return cellSource(s, c, (calculated(d).get('s') as Any)?.values) }
const fields = (d: Any, ref: string, more: Any = {}): Any => { const x = read(d, { ref, cols: {}, ...more }); return x && [x.sheet.columns.map((c: Any) => `${c.name}:${c.type}`), x.sheet.rids[0]?.[1] ?? 0, x.said] }
/** what a pivot shows, line by line */
const shown = (d: Any, spec: Any): Any => { const src = read(d, pivotCells(spec)); if (!src) return null; const r = runPivot(src.sheet, spec, { asCells: true }) as Any; return { rows: r.rows.map((x: Any) => [...x.labels ?? [], ...x.cells.map((c: Any) => c.values?.[0] ?? c[0]?.v ?? c.v ?? c)]), found: r.findings.map((f: Any) => f.kind) } }

console.log('what is read')
eq(fields(doc(cellsOf(LIST)), 'A1:C5'), [['Region:text', 'Quarter:text', 'Amount:number'], 4, []], 'headings, types, and the results of formulas')
eq(fields(doc(cellsOf(LIST)), 'A:C'), [['Region:text', 'Quarter:text', 'Amount:number'], 4, []], 'whole columns: as far as they are filled')
eq(fields(doc(cellsOf(LIST)), 'A2:C5', { head: false }), [['Column A:text', 'Column B:text', 'Column C:number'], 4, ['The first row is read as data, not as headings.']], 'no headings: the letters, and that is said')
eq(fields(doc(cellsOf([['Name', '', 'Amount', 'Amount', 'amount'], ['x', 1, 2, 3, 4], [null, null, null, null, null], ['y', 1, 2, 3, '-']])), 'A1:F4'), [['Name:text', 'Column B:number', 'Amount:number', 'Amount (2):number', 'amount (3):number', 'Column F:text'], 2, ['No heading: B. They go by their letters.', 'The same heading more than once: Amount (2), amount (3).']], 'a heading that is missing or doubled is said; an empty row is none; a dash among numbers does not make them texts')
eq(fields(doc(cellsOf([[null, null], ['a', 1]])), 'A1:B2'), [['Column A:text', 'Column B:number'], 1, ['The first row of these cells is empty, so the columns go by their letters.']], 'a row of headings that is empty')
eq([fields(doc(cellsOf([['Day', 'Yes'], ['2026-01-01', true], ['2026-02-01', false]])), 'A1:B3')[0], fields(doc({}), 'A1:B3'), read(doc({}), { ref: '#REF!', cols: {} })], [['Day:date', 'Yes:bool'], [['Column A:text', 'Column B:text'], 0, ['The first row of these cells is empty, so the columns go by their letters.']], null], 'days and yes or no; nothing at all; cells that are gone')
eq(read(doc(cellsOf([['a'], ['constructor'], [{ v: 1 }]])), { ref: 'A1:A3', cols: { __proto__x: 'nonsense', toString: 'A:A' } }).sheet.columns, [{ id: 'toString', name: 'a', type: 'number' }], 'names that every object has')
{
  const far: Any = cellsOf([['h'], [1]]); for (let i = 0; i < 1500; i++) far[canvasKey(i + 5, i * 10)] = { v: i }
  const t = performance.now(), x = read(doc(far), { ref: 'A1:XFD1048576', cols: {} }); eq([x.sheet.columns.length, x.said.length > 0, performance.now() - t < 3000], [1000, true, true], 'a whole sheet with cells far apart: said, and not for ever')
}

console.log('what it comes to')
const made = (d: Any, ref: string): Any => { const src = read(d, { ref, cols: {} }); return firstPivot(src, ref, true) }
{
  const d = doc(cellsOf(LIST)), p = made(d, 'A1:C5')
  eq(p, { from: 's', rows: ['c1'], cols: ['c2'], values: [{ col: 'c3', fn: 'sum' }], cells: { ref: 'A1:C5', cols: { c1: 'A:A', c2: 'B:B', c3: 'C:C' } } }, 'the first pivot: a field for each column that it uses, and nothing of what is in them')
  const totals = (): Any => { const src = read(d, pivotCells(p)), r = runPivot(src.sheet, p, { asCells: true }) as Any; return JSON.stringify(r.rows.map((x: Any) => x)).match(/\b75\b/) !== null }
  eq(totals(), true, 'the total of 10, 20, 5 and the result 40')
  const text = doc(cellsOf([['k', 'n'], ['a', 1], ['a', '1,000'], ['a', 2]])), q = made(text, 'A1:B4'), sum = (o: Any): Any => { const src = read(text, pivotCells(q)); return (runPivot(src.sheet, q, o) as Any) }
  const nums = (r: Any): string => JSON.stringify(r.rows)
  eq([/1003/.test(nums(sum({ asCells: true }))), /1003/.test(nums(sum({})))], [false, true], 'a text that looks like a number is not in the sum, as SUM has it in a cell')
  eq(firstPivot(read(doc(cellsOf([['k'], ['a'], ['b']])), { ref: 'A1:A3', cols: {} }), 'A1:A3', true)?.values, [{ col: 'c1', fn: 'count' }], 'only texts: how often each is there'); eq(firstPivot(read(doc({}), { ref: 'A1:A3', cols: {} }), 'A1:A3', true), null, 'nothing: no pivot')
  const more = pinned(addField(p, '+D', 'rows', {}), read(doc(cellsOf(LIST.map((r, i) => [...r, i ? 'z' : 'New']))), { ...pivotCells(p)!, ref: 'A1:D5' }).sheet); eq([more.rows, (more.cells as Any).cols], [['c1', 'c4'], { c1: 'A:A', c2: 'B:B', c3: 'C:C', c4: 'D:D' }], 'a column that is used for the first time gets an id')
}

{
  const long = [['No', 'Region', 'Quarter', 'Amount'], ...Array.from({ length: 24 }, (_, i) => [i + 1, 'NSEW'[i % 4], `Q${(i % 3) + 1}`, 10])], p = made(doc(cellsOf(long)), 'A1:D25')
  eq([p.rows, p.cols, p.values, p.cells.cols], [['c2'], ['c3'], [{ col: 'c4', fn: 'sum' }], { c2: 'B:B', c3: 'C:C', c4: 'D:D' }], 'a list of 24 lines: the sum of the amounts by what comes again, not a count, and not the sum of the line numbers')
  const codes = doc(cellsOf([['k', 'n'], ['007', 1], [7, 2], ['1.10', 3], [1.1, 4], [true, 5], [{ f: '=0.1+0.2' }, 6], [0.3, 7]])), spec = { from: 's', rows: ['a'], cols: [], values: [{ col: 'b', fn: 'sum' }], cells: { ref: 'A1:B8', cols: { a: 'A:A', b: 'B:B' } } } as Any, src = read(codes, spec.cells), r = runPivot(src.sheet, spec, { asCells: true }) as Any
  eq(r.rows.filter((x: Any) => x.kind === 'leaf').length, 6, '007 is not 7 and 1.10 not 1.1, and 0.1+0.2 is 0.3')
  const only = runPivot(src.sheet, { ...spec, filters: [{ col: 'a', pred: { op: 'isOneOf', values: ['007', 0.3] } }] }, { asCells: true }) as Any; eq([only.rows.filter((x: Any) => x.kind === 'leaf').map((x: Any) => String(x.path[0])), only.scanned], [['007', '0.30000000000000004'], 3], '…and so it is in a filter')
  const err = doc(cellsOf([['k', 'n'], ['a', 1], [{ f: '=1/0' }, 64], ['b', 2]])), fe = (values: Any[]): Any => { const x = read(err, spec.cells); return (runPivot(x.sheet, { ...spec, filters: [{ col: 'a', pred: { op: 'isOneOf', values } }] }, { asCells: true }) as Any).scanned }; eq([fe(['#DIV/0!', 'b']), fe([{ code: '#DIV/0!' }, 'b'])], [2, 2], 'an error in a filter is what it says, in a file too')
  const hours = doc(cellsOf([['Who', 'Hours'], ['Ann', { v: '07:30', format: 'hh:mm' }], ['Ann', { f: '=TIME(8,0,0)+TIME(1,0,0)', format: 'h:mm' }], ['Bo', { v: '20:00', format: 'hh:mm' }]])), ph = made(hours, 'A1:B4'), hs = read(hours, pivotCells(ph)); eq([ph.values, hs.sheet.columns[1].type, hs.formats.get('c2'), Math.round((runPivot(hs.sheet, ph, { asCells: true }) as Any).rows.at(-1).cells[0].v * 24 * 100) / 100], [[{ col: 'c2', fn: 'sum' }], 'number', 'h:mm', 36.5], 'hours that are typed and hours that are worked out are added up')
  const forms = (...v: Any[]): Any => { const x = read(doc(cellsOf([['h'], ...v.map((y) => [y])])), { ref: `A1:A${v.length + 1}`, cols: { a: 'A:A' } }); return [x.sheet.columns[0].format ?? null, x.formats.get('a') ?? null] }
  eq([forms(10, 20, { v: 30, format: 'h:mm' }), forms({ v: '07:30:15' }, { v: '07:30' }), forms('2026-01-05 08:30', '2026-01-09'), forms('2026-01-05'), forms('07:30', 'sick', '08:00'), forms('2026-01-05', 'tbd', { f: '=1/0' }), forms({ v: 1, format: '#,##0.00 USD' })], [[null, null], [null, 'h:mm:ss'], [null, 'yyyy-mm-dd hh:mm'], [null, 'yyyy-mm-dd'], [null, 'h:mm'], [null, 'yyyy-mm-dd'], ['#,##0.00 USD', '#,##0.00 USD']], 'a sum has a format where the cells have not one, and never the hours of one cell')
  const over = (l: Any[][]): number => { const c = cellsOf(l) as Any; return headingRow({ top: 0, left: 0, bottom: l.length - 1, right: Math.max(...l.map((r) => r.length)) - 1 }, (r: number, k: number) => c[canvasKey(r, k)]?.v) }
  eq([over([['Sales', null, null], ['Region', 'Q', 'Amount'], ['N', 'Q1', 1], ['S', 'Q1', 2]]), over([['Name', null], ['Ann', 'sick'], ['Bo', 5], ['Cy', 6]]), over([['Sales', null, null], ['2026', null, null], ['Region', 'Q', 'Amount'], ['N', 'Q1', 1]]), over([['Sales', null, '2026-01-05'], ['Region', 'Q', 'Amount'], ['N', 'Q1', 1]]), over([['Name', null], ['Ann', 'yes'], ['Bo', 'no']]), over([['Ann', null], ['Bo', 5], ['Cy', 6]]), over([['Name', null], ['Ann', 5], ['Bo', 6]]), over([['Region', 'Amount'], ['N', null], ['S', 2]])], [1, 0, 2, 1, 0, 0, 0, 0], 'a title above the headings, one line or two, or with a date beside it; and no line of the list is ever taken for one')
  const orders = made(doc(cellsOf([['Order', 'Item', 'Qty'], [1001, 'pen', 2], [1001, 'cap', 5], [1002, 'pen', 1]])), 'A1:C4'); eq([orders.values, (orders.cells as Any).cols], [[{ col: 'c3', fn: 'sum' }], { c2: 'B:B', c3: 'C:C' }], 'the number of an order that has several lines is not summed')
  const kinds = (head: string[], row: (i: number) => Any[]): Any => { const d = doc(cellsOf([head, ...Array.from({ length: 12 }, (_, i) => row(i))])), p = made(d, `A1:${'ABCDE'[head.length - 1]}13`), at = (id: string): string => head['ABCDE'.indexOf((p.cells as Any).cols[id][0])]; return [p.rows.map(at), p.cols.map(at), p.values.map((v: Any) => `${v.fn} ${at(v.col)}`)] }
  eq([kinds(['Year', 'Region', 'Sales'], (i) => [2020 + (i % 5), 'NS'[i % 2], i * 10]), kinds(['Region', 'Order no', 'Amount'], (i) => ['NS'[i % 2], 7000 + i * 3, i * 10]), kinds(['Code', 'Item', 'Shelf', 'Stock'], (i) => [4000 + i * 7, `item ${i}`, 'AB'[i % 2], 5]), kinds(['Kind', 'Note', 'Amount'], (i) => ['NS'[i % 2], null, i * 2]), kinds(['Region', 'Qty', 'Price'], (i) => ['NS'[i % 2], i % 5, 9.5]), kinds(['Dept', 'Salary', 'Age'], (i) => ['NS'[i % 2], 4000 + i * 10, 30 + i]), kinds(['Year', 'Region'], (i) => [2015 + i, 'NS'[i % 2]]), kinds(['Region', 'No. of items'], (i) => ['NS'[i % 2], 5 + i * 3]), kinds(['Region', '# sold'], (i) => ['NS'[i % 2], 5 + i * 3])], [[['Region'], [], ['sum Sales']], [['Region'], [], ['sum Amount']], [['Shelf'], [], ['sum Stock']], [['Kind'], [], ['sum Amount']], [['Region'], [], ['sum Qty']], [['Dept'], [], ['sum Salary']], [['Region'], [], ['count Region']], [['Region'], [], ['sum No. of items']], [['Region'], [], ['sum # sold']]], 'the first pivot sums the amounts, not years, numbers of orders or codes, and an empty column is no field')
  const shares = made(doc(cellsOf([['Who', 'Share', 'Amount'], ['a', { v: 0.5, format: '0%' }, 5], ['b', { v: 0.4, format: '0%' }, 6], ['a', { v: 0.1, format: '0%' }, 7]])), 'A1:C4'); eq((shares.cells as Any).cols[shares.values[0].col], 'C:C', 'the first sum is not one of shares')
  const bad = doc(cellsOf([['k', 'n', 'd'], ['a', 1, '2026-01-01'], ['a', { f: '=1/0' }, 'tbd'], ['a', 2, '2026-02-01']])), q = { ...spec, cells: { ref: 'A1:C4', cols: { a: 'A:A', b: 'B:B' } } }, x = read(bad, q.cells)
  eq([errorsIn(x.sheet, q, [0, 1, 2]), errorsIn(x.sheet, q, [0, 2]), errorsIn(x.sheet, { ...q, values: [{ col: 'b', fn: 'count' }] }, [0, 1, 2]), x.sheet.columns[2].type], ['Cells with an error, which are in no total: 1.', null, null, 'date'], 'an error is in no sum, and that is said; a word among days leaves them days')
}

console.log('the list moves')
{
  const spec = { from: 's', rows: ['c1'], cols: ['c2'], values: [{ col: 'c3', fn: 'sum' }], filters: [{ col: 'c2', pred: { op: 'isOneOf', values: ['Q1'] } }], fieldOpts: { c1: { sort: { dir: 'desc', by: { col: 'c3', fn: 'sum' } } } }, cells: { ref: 'A1:C5', cols: { c1: 'A:A', c2: 'B:B', c3: 'C:C' } } } as Any
  const d = doc({ ...cellsOf(LIST), ...cellsOf([['Amount', 'x', 'Region', 'Quarter'], [1, 0, 'N', 'Q1']], 7, 6), ...cellsOf([['Land', 'Teil', 'Zahl'], ['N', 'Q1', 3]], 20, 1) }), to = (ref: string): Any => (repointed(spec, 's', ref, (s: Any) => read(d, pivotCells(s))) as Any).cells
  const bare = ({ names: _, ...c }: Any): Any => c
  eq([bare(to('G8:J9')), bare(to('B21:D22')), bare(to('A1:C4')), to('A:C').cols, (repointed({ ...spec, rows: ['c3'], cols: [], filters: [], fieldOpts: {}, values: [{ col: 'c1', fn: 'sum' }] }, 's', 'I8:J9', (s: Any) => read(d, pivotCells(s))) as Any).cells.cols], [{ ref: 'G8:J9', cols: { c1: 'I:I', c2: 'J:J', c3: 'G:G' } }, { ref: 'B21:D22', cols: { c1: 'B:B', c2: 'C:C', c3: 'D:D' } }, { ref: 'A1:C4', cols: spec.cells.cols }, spec.cells.cols, { c1: 'I:I', c3: 'C:C' }], 'another range: each field goes to the column with its heading, or to the one at its place')
  { const two = doc({ ...cellsOf([['Amount', 'Region', 'Kind'], [1, 'N', 'x']]), ...cellsOf([['Region', 'Total', 'Zip'], ['N', 70, 9]], 7, 6) }), at2 = (q: Any): Any => read(two, pivotCells(q)), lost = repointed({ from: 's', rows: ['c2'], cols: [], values: [{ col: 'c1', fn: 'sum' }], cells: { ref: 'A1:C2', cols: { c1: 'A:A', c2: 'B:B' } } } as Any, 'another sheet', 'G8:I9', at2) as Any, next = pinned(addField(lost, '+I', 'values', {}), at2(lost).sheet) as Any
    eq([lostName(lost)('c1'), lost.cells.cols, next.values.map((v: Any) => next.cells.cols[v.col] ?? null)], ['Amount', { c2: 'G:G' }, [null, 'I:I']], 'a field that is lost stays lost when another one is added, and never becomes that')
    const away = repointed(spec, 's', 'K1:L2', (s: Any) => read(d, pivotCells(s))) as Any, home = repointed(away, 's', 'A1:C5', (s: Any) => read(d, pivotCells(s))) as Any; eq([lostName(away)('c3'), home.cells.cols], ['Amount', spec.cells.cols], 'a range typed by mistake, and the right one again: each field is back, and has its name meanwhile') }
  eq([lostName(spec)('c3'), lostName({ ...spec, cells: { ref: 'A1:C5', cols: { c3: '#REF!' } } })('c3')], ['Column C', 'a deleted column'], 'a field that is not there has a name that somebody knows')
  const cut = doc({}, { id: 'p', name: 'P', kind: 'pivot', pivot: spec }), move = (b: Any, t: Any): Any => pivotsMoved(cut, 's', b, t).map((x: Any) => [x.props.pivot.from, x.props.pivot.cells])
  eq([move({ top: 0, bottom: 4, left: 0, right: 2 }, { sheet: 'o', row: 7, col: 4 }), move({ top: 0, bottom: 4, left: 1, right: 2 }, { sheet: 's', row: 0, col: 8 })], [[['o', { ref: 'E8:G12', cols: { c1: 'E:E', c2: 'F:F', c3: 'G:G' } }]], []], 'cut and pasted: the pivot goes along with the whole list, and stays when a part of it goes')
  const t = { id: 't', rids: [[1, 4]], data: {}, columns: [{ id: 'x1' }, { id: 'x2' }, { id: 'x3' }] } as Any, live = doc(cellsOf(LIST), { id: 'p', name: 'P', kind: 'pivot', pivot: spec }), now = (pivotsToTable(live, 's', { top: 0, bottom: 4, left: 0, right: 2 }, t)[0] as Any)?.props.pivot
  eq(now, { from: 't', rows: ['x1'], cols: ['x2'], values: [{ col: 'x3', fn: 'sum' }], filters: [{ col: 'x2', pred: { op: 'isOneOf', values: ['Q1'] } }], fieldOpts: { x1: { sort: { dir: 'desc', by: { col: 'x3', fn: 'sum' } } } } }, 'made into a table: the same pivot, from the table'); eq(pivotsToTable(live, 's', { top: 0, bottom: 2, left: 0, right: 2 }, t), [], '…not when the table is a part of the list only')
  const seven = { id: 't', rids: [[1, 4]], columns: [{ id: 'k' }, { id: 'n' }], data: { k: { enc: 'raw', v: ['07', '7', 7, 'x'] }, n: { enc: 'raw', v: [1, 2, 3, 4] } } } as Any, f7 = (pivotsToCells(doc({}, { id: 'p', name: 'P', kind: 'pivot', pivot: { from: 't', rows: ['k'], cols: [], values: [{ col: 'n', fn: 'sum' }], filters: [{ col: 'k', pred: { op: 'isOneOf', values: ['7'] } }] } }), seven, 's', { r: 0, c: 0 }, 4)[0] as Any).props.pivot; eq(f7.filters[0].pred.values, ['7', '07', 7], 'what its filter let through is let through')
  {
    const { commitConvertToRange, commitFormatAsTable } = await import('../dash/src/tableizeui.ts'), { seenColumns } = await import('../dash/src/seencolumns.ts')
    const p = { from: 's', rows: ['a'], cols: [], values: [{ col: 'g', fn: 'count' }], filters: [{ col: 'g', pred: { op: 'isOneOf', values: [0.1 + 0.2] } }], cells: { ref: 'A1:D5', cols: { a: 'A:A', g: 'D:D' } } }
    const store = new Store(doc(cellsOf([['Who', 'Net', 'Tax', 'Gross'], ...[[0.1, 0.2], [0.15, 0.15], [1, 1], [0.2, 0.1]].map(([n, t], i) => ['abcd'[i], n, t, { f: `=B${i + 2}+C${i + 2}` }])]), { id: 'p', name: 'P', kind: 'pivot', pivot: p })) as Any, now = (): Any => store.doc.sheets.find((s: Any) => s.id === 'p').pivot
    const count = (): number => { const q = now(), t = store.doc.sheets.find((s: Any) => s.id === q.from); return t.kind === 'table' ? (runPivot(t, q, { computed: seenColumns(store.doc, t) as Any }) as Any).scanned : (runPivot(read(store.doc, pivotCells(q)).sheet, q, { asCells: true }) as Any).scanned }
    const l = [count()]; const r = commitFormatAsTable(store, 's', { top: 0, bottom: 4, left: 0, right: 3 }, true, true) as Any; l.push(count()); commitConvertToRange(store, r.id); l.push(count()); eq(l, [3, 3, 3], 'a filter on a column that is worked out lets the same rows through as a table, and as cells again')
  }
  const back = (pivotsToCells(doc(cellsOf(LIST), { id: 'p', name: 'P', kind: 'pivot', pivot: now }), t, 's', { r: 0, c: 0 }, 4)[0] as Any).props.pivot; eq([back.from, back.cells, back.rows], ['s', { ref: 'A1:C5', cols: { x1: 'A:A', x2: 'B:B', x3: 'C:C' } }, ['x1']], 'and cells again: from those')
}

console.log('rows and columns move')
const withPivot = (cells: Any): Any => { const d = doc(cells); return doc(cells, { id: 'p', name: 'P', kind: 'pivot', pivot: made(d, 'A1:C5') }) }
const at = (d: Any): Any => { const p = d.sheets.find((x: Any) => x.id === 'p').pivot; return [p.cells.ref, ...Object.values(p.cells.cols)] }
{
  const go = (...l: Any[]): Any => { const s = new Store(withPivot(cellsOf(LIST))) as Any; for (const [axis, a, count] of l) s.commit({ op: 'shiftCanvas', sheet: 's', axis, at: a, count }); return s }
  eq(at(go(['row', 2, 3]).doc), ['A1:C8', 'A:A', 'B:B', 'C:C'], 'rows put in: in it'); eq(at(go(['col', 1, 1]).doc), ['A1:D5', 'A:A', 'C:C', 'D:D'], 'a column put in between: each field stays its own column')
  eq(at(go(['col', 0, 2], ['row', 0, 1]).doc), ['C2:E6', 'C:C', 'D:D', 'E:E'], 'all of it moved'); const s = go(['col', 1, -1]); eq(at(s.doc), ['A1:B5', 'A:A', '#REF!', 'B:B'], 'a column deleted: only its field is gone')
  eq(shown(s.doc, s.doc.sheets[1].pivot)?.found, ['missing-column'], '…and that is said'); s.undo(); eq(at(s.doc), ['A1:C5', 'A:A', 'B:B', 'C:C'], 'undone')
  const g = go(['row', 0, -5]); eq([at(g.doc)[0], shown(g.doc, g.doc.sheets[1].pivot)], ['#REF!', null], 'all of it deleted'); g.undo(); eq(at(g.doc)[0], 'A1:C5', '…and undone')
  eq(validateDoc ? (validateDoc(go().doc).findings ?? validateDoc(go().doc)).filter?.((f: Any) => /pivot/.test(f.code)) ?? [] : [], [], 'and the workbook is sound')
}

console.log('two people at once')
{
  const rng = (seed: number) => { let a = seed >>> 0; return (n: number): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n } }
  const person = (name: string, d: Any): Any => {
    const sync = new DashSync(name) as Any, mine = copy(d), out: Any[] = []
    sync.adopt(mine)
    const store = new Store(mine) as Any
    store.beforePatch((l: Any[]) => { out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true })
    store.afterPatch(() => sync.settle(store.doc))
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
    return { store, sync, out, get doc() { return store.doc } }
  }
  const RUNS = Number(process.env.RUNS ?? 150), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  const swapOf = (two: Any[]) => (): void => { const [x, y] = two.map((p) => p.out.splice(0)); if (y.length) { two[0].sync.apply(two[0].doc, copy(y)); two[0].store.changedRemotely() } if (x.length) { two[1].sync.apply(two[1].doc, copy(x)); two[1].store.changedRemotely() } }
  for (let seed = SEED; seed < SEED + RUNS && bad.length < 3; seed++) {
    const n = rng(seed), d = withPivot(cellsOf(LIST)), two = [person('a', d), person('b', d)], swap = swapOf(two)
    try {
      for (let i = 0; i < 14; i++) {
        const p = two[n(2)], piv = (): Any => p.doc.sheets.find((q: Any) => q.id === 'p')
        const acts = [
          () => p.store.commit({ op: 'shiftCanvas', sheet: 's', axis: n(3) ? 'col' : 'row', at: n(5), count: n(2) ? 1 + n(2) : -1 }),
          () => p.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: n(5), count: n(2) ? 1 : -1 }),
          () => { if (piv()) p.store.commit({ op: 'setSheetProps', sheet: 'p', props: { pivot: { ...piv().pivot, subtotals: !!n(2) } } }) },
          () => { if (piv()) p.store.commit({ op: 'setSheetProps', sheet: 'p', props: { pivot: { ...piv().pivot, cells: { ...piv().pivot.cells, ref: `A1:${'CDE'[n(3)]}${4 + n(5)}` } } } }) },
          () => p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { [canvasKey(1 + n(4), 2)]: { v: n(99) } } }),
          () => p.store.undo(), () => p.store.redo(),
        ]
        acts[n(acts.length)]()
        if (!n(3)) swap()
      }
      swap(); swap()
      const [x, y] = two.map((p) => flat(p.doc.sheets))
      if (x !== y) bad.push(`seed ${seed}: ${x} and ${y}`)
    } catch (e) { bad.push(`seed ${seed}: ${String((e as Error).stack).slice(0, 400)}`) }
  }
  eq(bad, [], `${RUNS} rooms of two who move rows and columns, change the pivot, undo and redo: both end with the same`)
  const d = withPivot(cellsOf(LIST)), two = [person('a', d), person('b', d)], swap = swapOf(two), p = two[0].doc.sheets[1].pivot
  two[0].store.commit({ op: 'setSheetProps', sheet: 'p', props: { pivot: { ...p, cols: [] } } }); two[1].store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: 0, count: 1 }); swap()
  eq(two.map((q) => [at(q.doc), q.doc.sheets[1].pivot.cols]), Array(2).fill([['B1:D5', 'B:B', 'C:C', 'D:D'], []]), 'one changes the pivot while the other puts a column in: both hold')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
