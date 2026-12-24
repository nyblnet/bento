#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// EVERYTHING THAT HOLDS AN ADDRESS MOVES WITH ITS CELLS, and one undo puts it all back.
//
//   node scripts/test-dash-addresses.ts
//
// dash/src/addresses.ts is the one list of those places. Here: each field of it under an
// insert, a delete beside it, a delete that cuts it and a delete that takes it all, on rows
// and on columns; and no field that the source writes is missing from the list.

import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { applyPatch } = await import('../dash/src/store.ts')
const { SHEET_FIELDS, fieldOf } = await import('../dash/src/addresses.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = canon(a), y = canon(b); if (x !== y) failures++; console.log(`  ${x === y ? 'ok   ' : 'FAIL '} ${m}${x === y ? '' : `: got ${x}, wanted ${y}`}`) }
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'undefined'
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const doc = (props: Any = {}, cells: Any = {}, more: Any[] = [], names: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'a', title: '', names, sheets: [{ id: 's', name: 'My sheet', kind: 'canvas', cells, ...props }, { id: 'o', name: 'Other', kind: 'canvas', cells: {} }, ...more] })
/** the field after a shift, having checked that undo gives everything back */
const after = (d0: Any, axis: string, at: number, count: number, read: (d: Any) => unknown): unknown => {
  const d = copy(d0), back = applyPatch(d, { op: 'shiftCanvas', sheet: 's', axis, at, count } as never).inverse, got = copy(read(d) ?? null)
  applyPatch(d, back)
  if (canon(d) !== canon(d0)) { checks++; failures++; console.log(`  FAIL  undo of ${axis} ${at} ${count}: ${canon(d).slice(0, 300)}`) }
  return got
}
/** row insert above, row insert inside, delete above, delete that cuts its first row, delete of all; then a column insert before it */
const all = (d: Any, read: (d: Any) => unknown): unknown[] => [after(d, 'row', 0, 2, read), after(d, 'row', 4, 1, read), after(d, 'row', 0, -1, read), after(d, 'row', 2, -2, read), after(d, 'row', 0, -20, read), after(d, 'col', 0, 1, read)]

console.log('\neach field: rows put in above and inside, taken out above, through and all; a column put in before')
const p = (k: string) => (d: Any): unknown => d.sheets[0][k]
eq(all(doc({ merges: [{ r0: 3, c0: 1, r1: 6, c1: 2 }] }), (d) => (p('merges')(d) as Any[])?.map((m) => [m.r0, m.r1, m.c0, m.c1]).flat()), [[5, 8, 1, 2], [3, 7, 1, 2], [2, 5, 1, 2], [2, 4, 1, 2], null, [3, 6, 2, 3]], 'merged cells')
eq(after(doc({ merges: [{ r0: 3, c0: 1, r1: 4, c1: 1 }] }), 'row', 4, -1, p('merges')), null, 'a merge that is down to one cell is none')
const refs = ['B6:C9', 'B4:C8', 'B3:C6', 'B3:C5', null, 'C4:D7']
eq(all(doc({ validations: [{ ref: 'B4:C7', rule: { kind: 'number', min: 1 } }] }), (d) => (p('validations')(d) as Any[])?.[0].ref ?? null), refs, 'validation')
eq(after(doc({ validations: [{ ref: 'B4:C7', rule: { kind: 'formula', formula: '=B4>A1' } }] }), 'row', 1, 1, (d) => d.sheets[0].validations[0].rule.formula), '=B5>A1', 'a validation’s formula')
eq(all(doc({ protectedRanges: [{ id: 'x', ref: 'B4:C7', mode: 'warn' }] }), (d) => (p('protectedRanges')(d) as Any[])?.[0].ref ?? null), refs, 'protected ranges')
eq(all(doc({ pageSetup: { printArea: 'B4:C7', scale: 80 } }), (d) => d.sheets[0].pageSetup.printArea ?? null), refs, 'the print area')
eq(all(doc({ pageSetup: { titleRows: '4:7' } }), (d) => d.sheets[0].pageSetup?.titleRows ?? null), ['6:9', '4:8', '3:6', '3:5', null, '4:7'], 'rows repeated on every page')
eq(all(doc({ rowOutline: { levels: [[3, 6, 1]], hidden: [[3, 6]], collapsed: [7] } }), (d) => p('rowOutline')(d) ? [d.sheets[0].rowOutline.levels[0], d.sheets[0].rowOutline.hidden, d.sheets[0].rowOutline.collapsed] : null),
  // (a row put in among hidden ones is seen, and in the group)
  [[[5, 8, 1], [[5, 8]], [9]], [[3, 7, 1], [[3, 3], [5, 7]], [8]], [[2, 5, 1], [[2, 5]], [6]], [[2, 4, 1], [[2, 4]], [5]], null, [[3, 6, 1], [[3, 6]], [7]]], 'groups, and rows that are hidden')
eq(after(doc({ colOutline: { levels: [[1, 2, 1]] } }), 'col', 0, 1, (d) => d.sheets[0].colOutline.levels[0]), [2, 3, 1], 'groups of columns')
eq([after(doc({ frozen: { rows: 2, cols: 1 } }), 'row', 1, 1, p('frozen')), after(doc({ frozen: { rows: 2, cols: 1 } }), 'row', 2, 1, p('frozen')), after(doc({ frozen: { rows: 2, cols: 1 } }), 'row', 0, -1, p('frozen')), after(doc({ frozen: { rows: 2, cols: 0 } }), 'row', 0, -5, p('frozen'))],
  [{ rows: 3, cols: 1 }, { rows: 2, cols: 1 }, { rows: 1, cols: 1 }, null], 'the freeze line: with a row above it, not one below')
const chart = { 'chart:x': { kind: 'bar' }, 'chartAt:x': { r: 3, c: 1, dx: 4, dy: 5, w: 300, h: 200 }, 'chartData:x': { cats: 'A4:A7', series: [{ id: 'a', values: 'B4:B7', name: 'B3' }] } }
eq(all(doc(chart), (d) => { const c = d.sheets[0]['chartAt:x']; return [c.r, c.dy, c.c] }), [[5, 5, 1], [3, 5, 1], [2, 5, 1], [2, 0, 1], [0, 0, 1], [3, 5, 2]], 'where a chart sits')
eq(all(doc(chart), (d) => { const c = d.sheets[0]['chartData:x']; return [c.cats, c.series[0].values, c.series[0].name] }), [['A6:A9', 'B6:B9', 'B5'], ['A4:A8', 'B4:B8', 'B3'], ['A3:A6', 'B3:B6', 'B2'], ['A3:A5', 'B3:B5', '#REF!'], ['#REF!', '#REF!', '#REF!'], ['B4:B7', 'C4:C7', 'C3']], 'what a chart is drawn from')
{
  const d = doc()
  d.sheets[1]['chartData:y'] = { on: 's', series: [{ id: 'a', values: 'B4:B7,D4:D7' }] }
  eq([after(d, 'row', 0, 2, (x) => x.sheets[1]['chartData:y'].series[0].values), after(d, 'col', 3, -1, (x) => x.sheets[1]['chartData:y'].series[0].values)], ['B6:B9,D6:D9', 'B4:B7'], '…on another sheet, and of two areas the one that is left')
}
eq(all(doc({}, {}, [{ id: 't', name: 'T', kind: 'table', rids: [[1, 1]], nextRid: 2, columns: [{ id: 'x', name: 'X', type: 'number' }], data: { x: { enc: 'raw', v: [1] } }, steps: [], placed: { on: 's', r: 3, c: 1 } }]), (d) => [d.sheets[2].placed.r, d.sheets[2].placed.c]), [[5, 1], [3, 1], [2, 1], [2, 1], [0, 1], [3, 2]], 'where a table sits')
eq(all(doc({}, {}, [], { Costs: { ref: "'My sheet'!$B$4:$C$7" }, Far: { ref: 'Other!B4' }, Rate: { v: 2 } }), (d) => [d.names.Costs.ref.replace("'My sheet'!", ''), d.names.Far.ref]), [['$B$6:$C$9', 'Other!B4'], ['$B$4:$C$8', 'Other!B4'], ['$B$3:$C$6', 'Other!B4'], ['$B$3:$C$5', 'Other!B4'], ['#REF!', 'Other!B4'], ['$C$4:$D$7', 'Other!B4']], 'names, and not those of another sheet')
eq(after(doc({ rows: { 4: 50 }, cols: { B: 90 } }), 'row', 0, 1, (d) => [d.sheets[0].rows, d.sheets[0].cols]), [{ 5: 50 }, { B: 90 }], 'heights and widths')

console.log('\nthe formulas of a cell')
const mark = { E9: { v: 3, f: '=SUM(B4:B7)', xlsxF: '=SUM(B4:B7)', xlsxV: 4 } }
eq(after(doc({}, mark), 'row', 1, 1, (d) => d.sheets[0].cells.E10), { v: 3, f: '=SUM(B5:B8)', xlsxF: '=SUM(B5:B8)', xlsxV: 4 }, 'the “Excel had” mark goes along: the two texts are still the same')
eq(after(doc({}, { E9: { v: 3, xlsxF: '=INDIRECT("B"&B4)', xlsxV: 3, xlsxArray: 'E9:E11' } }), 'row', 1, 1, (d) => d.sheets[0].cells.E10), { v: 3, xlsxF: '=INDIRECT("B"&B5)', xlsxV: 3, xlsxArray: 'E10:E12' }, 'a formula kept from Excel, and the block it filled')
eq(after(doc({}, { E9: { f: "=B4+Other!B4+'My sheet'!B4+SUM(A:A)+SUM(4:4)&\"B4\"" } }), 'row', 1, 1, (d) => d.sheets[0].cells.E10.f), "=B5+Other!B4+'My sheet'!B5+SUM(A:A)+SUM(5:5)&\"B4\"", 'only references, and only this sheet’s')
{
  const d = doc()
  d.sheets[1].cells.A1 = { f: "='My sheet'!B4*2" }
  d.sheets.push({ id: 't', name: 'T', kind: 'table', rids: [[1, 1]], nextRid: 2, columns: [{ id: 'x', name: 'X', type: 'number' }], data: { x: { enc: 'raw', v: [1] } }, steps: [], cells: { 'x:1': { f: "='My sheet'!B4" } } })
  eq(after(d, 'row', 3, -1, (x) => [x.sheets[1].cells.A1.f, x.sheets[2].cells['x:1'].f]), ['=#REF!*2', '=#REF!'], 'on another sheet and in a dataset, and #REF! where the cell is gone')
}
eq(after(doc({}, { E9: { f: '=SUM(A1:A1048576)' } }), 'row', 2, 3, (d) => d.sheets[0].cells.E12.f), '=SUM(A1:A1048576)', 'a range over the whole height stays that')

console.log('\nno field is missing from the list')
{
  const src = readdirSync(new URL('../dash/src/', import.meta.url), { recursive: true }).map(String).filter((f) => f.endsWith('.ts') && !f.startsWith('i18n'))
  const text = src.map((f) => readFileSync(new URL(`../dash/src/${f}`, import.meta.url), 'utf8')).join('\n')
  const model = readFileSync(new URL('../dash/src/model.ts', import.meta.url), 'utf8')
  const missing = (code: string, types: string): string[] => {
    const seen = new Set<string>()
    for (const m of code.matchAll(/op: 'setSheetProps'[^\n]{0,80}?props: \{ ?(?:'([A-Za-z]+:?)|([A-Za-z]+))/g)) seen.add(m[1] ?? m[2])
    for (const kind of ['CanvasSheet', 'TableSheet']) {
      const body = new RegExp(`export interface ${kind} \\{([\\s\\S]*?)\\n\\}`).exec(types)?.[1] ?? ''
      for (const m of body.matchAll(/^  ([A-Za-z]+)\??:/gm)) seen.add(m[1])
    }
    return [...seen].filter((k) => !(fieldOf(k) in SHEET_FIELDS)).sort()
  }
  eq(missing(text, model), [], 'every field of a sheet that the source declares or writes says what it holds')
  eq(missing("{ op: 'setSheetProps', sheet: s.id, props: { highlights: v } }", 'export interface CanvasSheet {\n  regions?: string[]\n}'), ['highlights', 'regions'], 'CONTROL: a new one is noticed')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
