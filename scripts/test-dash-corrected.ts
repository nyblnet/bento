#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A DATASET CELL CORRECTED BY HAND, OR WITH A FORMULA OF ITS OWN, is the number everything
// else uses. Such a cell is kept beside its column; the calculated columns, the footer,
// sorting and filtering, pivots, stories, charts, CSV, print and SQL all read the column, so
// they went on using the number that was replaced, and nothing on screen said so.
//
//   node scripts/test-dash-corrected.ts
//
// No DOM. The gestures (typing one, the footer, a pivot) are test-dash-excelresults-browser.mjs.

import { registerHooks } from 'node:module'
registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
const { isErr } = await import('../dash/src/formula.ts')
const { seenColumns } = await import('../dash/src/seencolumns.ts').catch(async () => ({ seenColumns: (await import('../dash/src/links.ts')).computedColumns })) as { seenColumns: (d: never, t: never) => Map<string, unknown[]> }
const { linkedColumns } = await import('../dash/src/seencolumns.ts').catch(() => ({ linkedColumns: undefined })) as { linkedColumns?: (d: never) => never }
const { runPivot } = await import('../dash/src/pivot.ts')
const { stepOption } = await import('../dash/src/story.ts')
const { csvOf } = await import('../dash/src/csvout.ts')
const { deriveTile } = await import('../dash/src/dashboard.ts')
const { sourceOf } = await import('../dash/src/steps.ts') as unknown as Record<string, (...a: unknown[]) => unknown>

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) { failures++; console.log(`  FAIL  ${m}: got ${x?.slice(0, 200)}, wanted ${y}`) } else console.log(`  ok    ${m}`) }

const table = (cells: object, x: object = {}): any => ({
  id: 't', name: 'Data', kind: 'table', rids: [[5, 2], [1, 1]], nextRid: 9, steps: [],
  columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'q', name: 'Qty', type: 'number' }, { id: 'z', name: 'Total', type: 'number', formula: 'Price * Qty' }],
  data: { k: { enc: 'raw', v: ['a', 'b', 'a'] }, p: { enc: 'raw', v: [1, 2, 3] }, q: { enc: 'raw', v: [10, 10, 10] } }, cells, ...x,
})
const docOf = (...sheets: any[]): any => ({ format: 'bento/dash', version: 1, docId: 'c', title: 'T', sheets, modified: '2026-03-04T12:00:00Z' })
const grid = (cells: object): any => ({ id: 'g', name: 'Sheet1', kind: 'canvas', cells })
const col = (d: any, id: string): unknown[] => [...(seenColumns(d, d.sheets[0] as never).get(id) ?? [])].map((v) => (isErr(v) ? v.code : v))
const at = (d: any, sheet: string, r: number, c: number): unknown => { const v = recalcWorkbook(workbookSources(d)).get(sheet)?.values.get(cellKey(r, c)); return isErr(v) ? v.code : v }

// row 1 (rid 5) priced 1; row 2 (rid 6) corrected to 99; row 3 (rid 1) is a formula, 50 times the first
const fix = { 'p:6': { v: 99 }, 'p:1': { f: '=B1*50', v: 3 } }
const d = docOf(table(fix), grid({ A1: { f: '=SUM(Data!B1:B3)' }, A2: { f: '=SUM(Data!D1:D3)' }, A3: { f: '=Data!D3' } }))
eq(col(d, 'p'), [1, 99, 50], 'the column is what the grid shows')
eq(col(d, 'z'), [10, 990, 500], 'a calculated column is worked out from it')
eq([at(d, 'g', 0, 0), at(d, 'g', 1, 0), at(d, 'g', 2, 0)], [150, 1500, 500], 'and so are formulas on another sheet, over both')
eq(at(docOf(table({ 'p:1': { f: '=D1*2' } })), 't', 2, 1), 20, 'a cell may read a calculated column of its own table')
eq(at(docOf(table({ 'k:1': { f: '=SUM(Price)' }, 'p:5': { f: '=100' } })), 't', 2, 0), 105, 'SUM(Price) in a cell counts a corrected one')
eq(at(docOf(table({ 'p:5': { f: '=SUM(Price)' } })), 't', 0, 1), '#CYCLE!', 'a cell that adds up its own column is a circle, and does not count the number it hides')
eq(at(docOf(table({ 'p:5': { f: '=D1+1' } })), 't', 0, 1), '#CYCLE!', 'one that depends on itself through a column says so')
eq(col(docOf(table({ 'z:6': { v: 7 } })), 'z'), [10, 7, 30], 'a calculated column with one value typed over it')
eq(col(docOf(table({ 'p:6': { note: 'hm' } })), 'z'), [10, 20, 30], 'a note on a cell corrects nothing')

const t = d.sheets[0], seen = seenColumns(d, t as never)
const pv = runPivot(t, { from: 't', rows: ['k'], cols: [], values: [{ col: 'p', fn: 'sum' }, { col: 'z', fn: 'sum' }] } as never, { computed: seen })
const flat = JSON.stringify(pv)
eq([/"v":51\b/.test(flat), /"v":99\b/.test(flat), /"v":1500\b/.test(flat)], [true, true, true], 'a pivot adds up the corrected numbers')
const st = stepOption(t, { id: 's', sheet: 't', chart: { x: 'k', series: ['p'], kind: 'bar', aggregate: 'sum' }, filters: [{ col: 'p', pred: { op: 'greater', v: 10 } }] } as never, seen) as any
eq([st.xAxis.data, st.series[0].data], [['b', 'a'], [99, 50]], 'a story shows them, and filters by them')
eq(csvOf(d, t).split('\r\n').slice(1), ['a,1,10,10', 'b,99,10,990', 'a,50,10,500'], 'CSV writes them')
const tile = deriveTile(d, { id: 'x', kind: 'kpi', title: '', x: 0, y: 0, w: 1, h: 1, bind: { sheet: 't', col: 'p', agg: 'sum', y: ['p'] } } as never, [0, 1, 2], seen) as any
eq(tile.value, 150, 'a dashboard’s number counts them')
{ const s = sourceOf(t, d) as { vec(c: string): unknown[] }; eq([[...s.vec('p')], [...s.vec('z')]], [[1, 99, 50], [10, 990, 500]], 'a query reads them') }

// a copy of a column is not the column
const cp = docOf(table({ 'c:6': { v: 99 } }, { columns: [{ id: 'p', name: 'Price', type: 'number' }, { id: 'c', name: 'Copy', type: 'number', formula: 'Price' }, { id: 'd', name: 'Double', type: 'number', formula: 'Price*2' }, { id: 's', name: 'All', type: 'number', formula: 'SUM(Price)' }] }))
eq([col(cp, 'c'), col(cp, 'd'), col(cp, 's')], [[1, 99, 3], [2, 4, 6], [6, 6, 6]], 'a correction in one column stays out of the column it copies')

// a running balance: each opening is the closing one above
const ledger = (n: number, more: object = {}): any => table({ ...Object.fromEntries(Array.from({ length: n - 1 }, (_, i) => [`o:${i + 2}`, { f: `=C${i + 1}` }])), ...more }, {
  rids: [[1, n]], columns: [{ id: 'o', name: 'Open', type: 'number' }, { id: 'm', name: 'Amount', type: 'number' }, { id: 'e', name: 'Close', type: 'number', formula: 'Open + Amount' }],
  data: { o: { enc: 'raw', v: Array(n).fill(0) }, m: { enc: 'raw', v: Array(n).fill(10) } } })
eq(col(docOf(ledger(8)), 'e'), [10, 20, 30, 40, 50, 60, 70, 80], 'a running balance of eight rows')
const t1 = performance.now(), long = col(docOf(ledger(5000)), 'e')
eq([long[4999], performance.now() - t1 < 3000], [50_000, true], `of 5,000, in ${Math.round(performance.now() - t1)} ms`)
eq(col(docOf(ledger(4, { 'o:1': { f: '=C4' } })), 'o'), Array(4).fill('#CYCLE!'), 'one that goes round is a circle')
const two = docOf(ledger(3, { 'o:1': { f: '=C3' }, 'm:2': { f: '=40+2' } }), { ...table({ 'p:5': { f: '=6*7' } }), id: 'u', name: 'Good' })
eq([at(two, 't', 1, 1), at(two, 'u', 0, 1)], [42, 42], '…and says so only of the cells in it')
eq(at(docOf(table({ 'p:5': { f: '=1.2.3' }, 'p:6': { f: '=6*7' } })), 't', 1, 1), 42, 'a cell that is no number leaves its neighbour alone')
eq(col(docOf(table({ 'p:5': { f: '=10' } }, { columns: [...table({}).columns.slice(0, 3), { id: 'z', name: 'Share', type: 'number', formula: 'Price / SUM(Price)' }] })), 'z').map((x) => Number((x as number).toFixed(3))), [0.667, 0.133, 0.2], 'a share of the whole column')

// every cell of a dataset is the same number in the grid and to a formula that reads it
const letter = (c: number): string => String.fromCharCode(65 + c)
function agrees(d: any, m: string, want?: object): void {
  const probe = { id: 'probe', name: 'Probe', kind: 'canvas', cells: Object.fromEntries(d.sheets.flatMap((s: any, k: number) => s.columns.flatMap((_: unknown, c: number) => Array.from({ length: s.rids[0][1] }, (_, r) => [`${letter(c)}${k * 50 + r + 1}`, { f: `=${s.name}!${letter(c)}${r + 1}` }])))) }
  const all = docOf(...d.sheets, probe), code = (v: unknown): unknown => (isErr(v) ? v.code : v ?? null), got = recalcWorkbook(workbookSources(all, linkedColumns ? linkedColumns(all as never) : undefined)).get('probe')!.values
  const shown: unknown[] = [], read: unknown[] = []
  d.sheets.forEach((s: any, k: number) => { const seen = seenColumns(d, s as never); s.columns.forEach((c: any, ci: number) => { for (let r = 0; r < s.rids[0][1]; r++) { shown.push(code(seen.has(c.id) ? seen.get(c.id)![r] : s.data[c.id]?.v[r])); read.push(code(got.get(cellKey(k * 50 + r, ci)))) } }) })
  eq(read, shown, m)
  if (want) for (const [id, w] of Object.entries(want)) eq([...(seenColumns(d, d.sheets[0] as never).get(id) ?? [])].map(code), w, `  …and column ${id} is right`)
}
const num = (id: string, formula?: string, name = id): object => ({ id, name, type: 'number', ...(formula ? { formula } : {}) })
const plain = (columns: object[], data: Record<string, unknown[]>, cells: object, n = 3): any => table(cells, { rids: [[1, n]], columns, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, { enc: 'raw', v }])) })
agrees(docOf(plain([num('amt'), num('share', 'amt/SUM(amt)'), num('pct', 'share*100')], { amt: [1, 1, 2] }, { 'amt:2': { f: '=6-4' } })), 'a column of a column that reads a whole one', { pct: [20, 40, 40] })
agrees(docOf(plain([num('a'), num('m', 'MAX(a)'), num('r', 'm-a'), num('s', 'r*2'), num('z')], { a: [1, 2, 3], z: [0, 0, 0] }, { 'a:3': { f: '=90+9' }, 'z:1': { f: '=SUM(s)' }, 'z:2': { f: '=D2' } })), 'two steps from it, and read back in its own table', { s: [196, 194, 0], z: [390, 194, 0] })
const steps = (f: string, name = 'amt'): any => plain([num('open'), num('amt', undefined, name), num('close', f), { id: 'd', name: 'd', type: 'date' }], { open: Array(12).fill(0), amt: Array(12).fill(10), d: Array(12).fill('2026-01-01') }, Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`open:${i + 2}`, { f: `=C${i + 1}` }])), 12)
for (const [f, name] of [['open+[Amount (USD)]', 'Amount (USD)'], ['IF(d<TODAY(),open+amt,open)'], ['LET(x,open+amt,x)'], ['open+amt*NETWORKDAYS(d,d)'], ['open+VLOOKUP(amt,amt,1,FALSE)'], ['open+amt*SUM(amt)/SUM(amt)']]) agrees(docOf(steps(f, name)), `a running balance of ${f}`, { close: Array.from({ length: 12 }, (_, i) => (i + 1) * 10) })
{
  const cu = (cells: object): any => ({ ...plain([{ id: 'n', name: 'Name', type: 'text' }, num('lim'), num('l2', 'lim+1')], { n: ['Ada', 'Bo', 'Cy'], lim: [1, 2, 3] }, cells), id: 'cu', name: 'Cust' })
  const or = (cells: object = {}): any => ({ ...plain([{ id: 'w', name: 'Who', type: 'text', kind: 'link', to: 'cu' }, { id: 'r', name: 'Roll', type: 'number', kind: 'rollup', via: 'w', field: 'l2', agg: 'sum' }, num('x', 'Roll*2'), num('q')], { w: [[1], [2], [2]], r: [null, null, null], q: [1, 2, 3] }, cells), id: 'o', name: 'Orders' })
  agrees(docOf(or({ 'q:1': { f: '=C2+1' } }), cu({ 'lim:2': { f: '=250*2' } })), 'a column made from a rollup of a corrected cell', { x: [4, 1002, 1002], q: [1003, 2, 3] })
  eq(at(docOf(or({ 'q:1': { f: '=C2+1' } }), cu({ 'lim:2': { f: '=Orders!D1' } })), 'o', 0, 3), '#CYCLE!', 'a circle through a link is one')
  eq(col(docOf(or(), cu({ 'lim:2': { f: '=1/0' } })), 'r'), [2, '#DIV/0!', '#DIV/0!'], 'a rollup of an error is the error, and not the total without it')
  eq(col(docOf(or(), cu({ 'lim:2': { f: '=1/0' } })), 'x'), [4, '#DIV/0!', '#DIV/0!'], '…and so is what is worked out from it')
}

// through a link
const cust = { id: 'cu', name: 'Customers', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'n', name: 'Name', type: 'text' }, { id: 'l', name: 'Limit', type: 'number' }, { id: 'l2', name: 'More', type: 'number', formula: 'Limit+1' }], data: { n: { enc: 'raw', v: ['Ada', 'Bo'] }, l: { enc: 'raw', v: [2, 3] } }, cells: { 'l:1': { v: 500 }, 'n:1': { v: 'ADA!' }, 'l:2': { f: '=10*7' } } }
const ord = { id: 't', name: 'Orders', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'w', name: 'Who', type: 'text', kind: 'link', to: 'cu' }, { id: 'lk', name: 'Limit', type: 'text', kind: 'lookup', via: 'w', field: 'l' }, { id: 'r', name: 'Sum', type: 'number', kind: 'rollup', via: 'w', field: 'l2', agg: 'sum' }], data: { w: { enc: 'raw', v: [[1], [2]] } } }
const ld = docOf(ord, cust)
eq([col(ld, 'w'), col(ld, 'lk'), col(ld, 'r')], [['ADA!', 'Bo'], ['500', '70'], [501, 71]], 'a linked table’s corrected name, looked-up number and rollup')
const xl = await (await import('../dash/src/xlsx.ts')).exportXlsx(d, {} as never), files = await (await import('../dash/src/zip.ts') as any).readZip(xl.bytes), sheet1 = new TextDecoder().decode(files.get('xl/worksheets/sheet1.xml'))
eq(/<f>B2\*50<\/f><v>50<\/v>/.test(sheet1), true, 'an Excel file is given the number the cell shows')

{
  const { datasetWrite } = await import('../dash/src/grid.ts'), t = table({ 'p:6': { xlsxF: '=Other!B2', v: 2, note: 'n' }, 'z:5': { v: 7, bold: true } }), put = (c: number, rid: number, x: string): unknown => { const w = datasetWrite(t, t.columns[c], rid, x) as any; return w.patches.map((p: any) => p.op === 'setCells' ? p.v[0] : p.v[0]) }
  eq(put(1, 6, '8'), [8, { note: 'n' }], 'typing over an imported Excel formula lets go of it, and of the old value')
  eq([put(3, 6, '9'), put(3, 5, ''), put(3, 6, '')], [[{ v: 9 }], [{ bold: true }], []], 'a value over a calculated cell is that cell’s; emptied, it is calculated again')
}

const big = table({ 'p:1': { f: '=B2*2' } }, { rids: [[1, 100_000]], data: { k: { enc: 'raw', v: Array(100_000).fill('a') }, p: { enc: 'raw', v: Array.from({ length: 100_000 }, (_, i) => i) }, q: { enc: 'raw', v: Array(100_000).fill(2) } } })
const t0 = performance.now(); eq(col(docOf(big), 'z').slice(0, 2), [4, 2], 'in 100,000 rows'); const ms = Math.round(performance.now() - t0)
checks++; if (ms > 3000) { failures++; console.log(`  FAIL  …in ${ms} ms`) } else console.log(`  ok    …in ${ms} ms`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
