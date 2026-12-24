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

// through a link
const cust = { id: 'cu', name: 'Customers', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'n', name: 'Name', type: 'text' }, { id: 'l', name: 'Limit', type: 'number' }, { id: 'l2', name: 'More', type: 'number', formula: 'Limit+1' }], data: { n: { enc: 'raw', v: ['Ada', 'Bo'] }, l: { enc: 'raw', v: [2, 3] } }, cells: { 'l:1': { v: 500 }, 'n:1': { v: 'ADA!' }, 'l:2': { f: '=10*7' } } }
const ord = { id: 't', name: 'Orders', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'w', name: 'Who', type: 'text', kind: 'link', to: 'cu' }, { id: 'lk', name: 'Limit', type: 'text', kind: 'lookup', via: 'w', field: 'l' }, { id: 'r', name: 'Sum', type: 'number', kind: 'rollup', via: 'w', field: 'l2', agg: 'sum' }], data: { w: { enc: 'raw', v: [[1], [2]] } } }
const ld = docOf(ord, cust)
eq([col(ld, 'w'), col(ld, 'lk'), col(ld, 'r')], [['ADA!', 'Bo'], ['500', '70'], [501, 71]], 'a linked table’s corrected name, looked-up number and rollup')
const xl = await (await import('../dash/src/xlsx.ts')).exportXlsx(d, {} as never), files = await (await import('../dash/src/zip.ts') as any).readZip(xl.bytes), sheet1 = new TextDecoder().decode(files.get('xl/worksheets/sheet1.xml'))
eq(/<f>B2\*50<\/f><v>50<\/v>/.test(sheet1), true, 'an Excel file is given the number the cell shows')

const big = table({ 'p:1': { f: '=B2*2' } }, { rids: [[1, 100_000]], data: { k: { enc: 'raw', v: Array(100_000).fill('a') }, p: { enc: 'raw', v: Array.from({ length: 100_000 }, (_, i) => i) }, q: { enc: 'raw', v: Array(100_000).fill(2) } } })
const t0 = performance.now(); eq(col(docOf(big), 'z').slice(0, 2), [4, 2], 'in 100,000 rows'); const ms = Math.round(performance.now() - t0)
checks++; if (ms > 3000) { failures++; console.log(`  FAIL  …in ${ms} ms`) } else console.log(`  ok    …in ${ms} ms`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
