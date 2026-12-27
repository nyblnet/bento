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

console.log('\nwhat a reference points to: every way to write one, and every place it can stand (REFERENCES)')
{
  const { REFERENCES } = await import('../dash/src/addresses.ts'), { Person } = await import('./lib/dash-people.ts')
  const people = (): Any[] => ['ann', 'bob'].map((n) => new Person(n, { format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { TaxRate: { ref: 'O!B5' } }, sheets: [
    { id: 's', name: 'S', kind: 'canvas', cells: {} }, { id: 'o', name: 'O', kind: 'canvas', cells: { B5: { v: 5 } } },
    { id: 't', name: 'T', kind: 'table', rids: [[1, 6]], nextRid: 7, columns: [{ id: 'x', name: 'Amount', type: 'number' }], data: { x: { enc: 'raw', v: [1, 2, 3, 4, 5, 6] } }, steps: [] },
    { id: 'u', name: 'Sales', kind: 'table', rids: [[1, 1]], nextRid: 2, columns: [{ id: 'x', name: 'Amount', type: 'number' }], data: { x: { enc: 'raw', v: [1] } }, steps: [] }] }))
  // Ann writes it; at the same moment Bob puts in a row above and a column before, and gives a dataset and its column other names. (`O!` before those of a cell's own sheet.)
  const to: Record<string, string> = { B5: 'O!C6', $B$5: 'O!$C$6', 'B5:B7': 'O!C6:C8', 'B:B': 'O!C:C', '5:5': 'O!6:6', 'B5:B1048576': 'O!C6:C1048576', 'O!B5': 'O!C6', 'O!B5:O!B7': 'O!C6:O!C8', 'B5#': 'O!C6#', 'Sales[Amount]': 'Deals[Value]' }
  const wrote: string[] = []
  for (const [k, { by }] of Object.entries(REFERENCES)) {
    if (/^[A-Za-z]+\.\S+$/.test(k)) continue
    wrote.push(k)
    if (k === '#REF!') continue // (below)
    const [a, b] = people(), own = /^[$\dB]/.test(k), f = `=SUM(${own ? `O!${k}` : k})`
    a.c({ op: 'setCanvasCells', sheet: 's', cells: { A1: { f } } }); b.c([{ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 1 }, { op: 'shiftCanvas', sheet: 'o', axis: 'col', at: 0, count: 1 }]); b.c({ op: 'setSheetProps', sheet: 'u', props: { name: 'Deals' } }); b.c({ op: 'setColumn', sheet: 'u', col: 'x', patch: { name: 'Value' } })
    const m = a.mail(), n = b.mail(); a.hear(n); b.hear(m)
    eq([a, b].map((p) => p.sh('s').cells.A1.f), Array(2).fill(`=SUM(${by === 'identity' ? to[k] : k})`), `${k}: by ${by}`)
  }
  {
    const [a, b] = people(); a.c({ op: 'setCanvasCells', sheet: 's', cells: { A1: { f: '=O!B5' } } }); b.hear(a.mail()); b.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 4, count: -1 }); a.hear(b.mail())
    const gone = a.sh('s').cells.A1.f; b.store.undo(); a.hear(b.mail()); eq([gone, a.sh('s').cells.A1.f], ['=#REF!', '=O!B5'], '#REF!: by identity')
  }
  eq(wrote.length, 15, 'CONTROL: that many ways')
  // Copying takes the text as it stands where it is put: nothing of what the formula has lost goes along.
  {
    const { duplicateSheetPatches } = await import('../dash/src/tabs.ts')
    const [a, b] = people(); a.c({ op: 'setCanvasCells', sheet: 's', cells: { A1: { f: '=SUM(O!B2:B5)' } } }); b.hear(a.mail()); b.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 3, count: -2 }); a.hear(b.mail())
    const text = a.sh('s').cells.A1.f; a.c({ op: 'setCanvasCells', sheet: 's', cells: { C7: { ...a.sh('s').cells.A1 } } }) // (paste and fill write cells, as here)
    a.c(duplicateSheetPatches(a.store.doc, 's')!.patches as Any); b.hear(a.mail()); b.store.undo(); a.hear(b.mail())
    const two = [a, b].map((p) => { const d = p.store.doc.sheets.find((x: Any) => x.kind === 'canvas' && !['s', 'o'].includes(x.id)); return [p.sh('s').cells.A1.f, p.sh('s').cells.C7.f, d?.cells.A1.f, d?.cells.C7.f] })
    eq([text, ...two], ['=SUM(O!B2:B3)', ...Array(2).fill(['=SUM(O!B2:B5)', '=SUM(O!B2:B3)', '=SUM(O!B2:B3)', '=SUM(O!B2:B3)'])], 'a copy of a formula that was cut short, and a duplicate of its tab, are what they said: the rows come back to the first one only')
  }
  // the places
  const model = readFileSync(new URL('../dash/src/model.ts', import.meta.url), 'utf8')
  /** text that is no reference: names, labels, looks, dates and ids of the thing itself */
  const PLAIN = 'id name type unit role kind excelState link note color bg align border borderColor borderStyle font valign format froze againstHash by at why why was v xlsxV hereV title text author desc owner since caption notes transition fallback compare chart agg x y w h message on list min max mode tabColor background accent fontFamily headingFamily dir company subject event keywords rids tableName comments columns data cells cols rows lines view tableViews filter sort group hidden options inverseOf policy docId modified meta sheets measures story names views theme assets collab blobs refs replies viz camera highlight filters sorts option tiles resolved mentions edited rule blank noDropdown pageSetup additive resolvedBy resolvedAt'.split(' ')
  const known = (type: string, field: string): boolean => `${type}.${field}` in REFERENCES || (field in SHEET_FIELDS && `sheet.${field}` in REFERENCES) || (['CanvasCell', 'CellOverride'].includes(type) && (`cell.${field}` in REFERENCES)) || PLAIN.includes(field)
  const missing = (src: string): string[] => ['DashDoc', 'CanvasSheet', 'TableSheet', 'Column', 'CanvasCell', 'CellOverride', 'DefinedName', 'Measure', 'Tile', 'View', 'TableView', 'OpenChart', 'StoryStep', 'Comment', 'DataRule', 'RangeValidation'].flatMap((type) => {
    const body = new RegExp(`export interface ${type} \\{([\\s\\S]*?)\\n\\}`).exec(src)?.[1] ?? '', out: string[] = []
    for (const m of body.matchAll(/^  ([A-Za-z]+)\??: ?(.*)/gm)) if (!/^(number|boolean|true|false)\s*(\/\/.*)?$/.test(m[2].trim()) && !known(type, m[1])) out.push(`${type}.${m[1]}`)
    return out
  })
  eq(missing(model), [], 'every field that could hold one says whether it does')
  eq(missing('export interface Tile {\n  source?: string\n  zoom?: number\n}'), ['Tile.source'], 'CONTROL: a new one is noticed')
  eq(Object.keys(SHEET_FIELDS).filter((k) => SHEET_FIELDS[k] === 'address' && (REFERENCES[`sheet.${k}`] ?? REFERENCES[`TableSheet.${k}`] ?? REFERENCES[k === 'formula:' ? 'Column.formula' : ''])?.by !== 'identity'), [], 'every field of a sheet that is read by addresses.ts is by identity')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
