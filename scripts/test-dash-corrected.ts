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
eq(at(docOf(table({ 'p:5': { f: '=Price*2' } })), 't', 0, 1), 2, 'a cell that names its own column finds the number it was typed over')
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

const big = table({ 'p:1': { f: '=B2*2' } }, { rids: [[1, 100_000]], data: { k: { enc: 'raw', v: Array(100_000).fill('a') }, p: { enc: 'raw', v: Array.from({ length: 100_000 }, (_, i) => i) }, q: { enc: 'raw', v: Array(100_000).fill(2) } } })
const t0 = performance.now(); eq(col(docOf(big), 'z').slice(0, 2), [4, 2], 'in 100,000 rows'); const ms = Math.round(performance.now() - t0)
checks++; if (ms > 3000) { failures++; console.log(`  FAIL  …in ${ms} ms`) } else console.log(`  ok    …in ${ms} ms`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
