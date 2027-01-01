#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and Replace on spreadsheets: what is found, what is only counted, and what Replace writes.
//
//   node --no-warnings scripts/test-dash-findcells.ts
//
// Everything goes through the real document, the real calculation and a real Store with its
// protection, because a replacement that a guard refuses as a whole is a replacement that did not
// happen. What the bar does with it is test-dash-find-browser.mjs.
import { registerHooks } from 'node:module'
registerHooks({ load: (url, c, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, c)) })
const { matchText, replaceIn, planReplace } = await import('../dash/src/find.ts')
const { walkCells } = await import('../dash/src/findcells.ts')
const { calculated } = await import('../dash/src/calc.ts')
const { seenColumns } = await import('../dash/src/seencolumns.ts')
const { coerceForColumn, formulaRefusal } = await import('../dash/src/grid.ts')
const { coerceInput } = await import('../dash/src/cellprops.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { Store } = await import('../dash/src/store.ts')
const { installGuard } = await import('../dash/src/protect.ts')
const { parseDuration } = await import('../dash/src/kinds.ts')
const { setViewerLocale } = await import('../dash/src/format.ts')
type Any = any

let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b; if (!ok) failures++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${m}${ok ? '' : `\n          got ${a}\n         want ${b}`}`) }

const open = (sheets: Any[], more: Any = {}): Any => {
  const r = parseDoc(JSON.stringify({ format: 'bento/dash', version: 1, docId: 'd', title: 'T', sheets, ...more })) as Any
  if (!r.ok) throw new Error(JSON.stringify(r))
  return new Store(r.doc)
}
const grid = (cells: Any, more: Any = {}): Any => ({ id: 'g', name: 'G', kind: 'canvas', cells, ...more })
const look = (store: Any, q: Any, id = 'g'): { hits: Any[]; hidden: number } => {
  const w = { hits: [] as Any[], hidden: 0 }, doc = store.doc
  for (const _ of walkCells(doc, doc.sheets.find((s: Any) => s.id === id), q, calculated(doc).get(id), (t: Any) => seenColumns(doc, t), w)) { /* on */ }
  return w
}
const at = (h: Any): string => `${String.fromCharCode(65 + h.col)}${h.row + 1}`
const found = (store: Any, q: Any): string => { const w = look(store, q); return w.hits.map((h) => at(h) + (h.locked ? `(${h.locked})` : '')).join(' ') + (w.hidden ? ` +${w.hidden}` : '') }
const how = (doc: Any): Any => ({ doc, value: (x: string, c: Any) => (c.kind === 'duration' ? parseDuration(x) : null) ?? coerceForColumn(x, c.type), read: (_s: Any, had: Any, x: string) => coerceInput(had, x), wrong: (f: string) => formulaRefusal(f) !== null })
const replace = (store: Any, q: Any, repl: string): Any => {
  const doc = store.doc, tables = new Map(doc.sheets.filter((s: Any) => s.kind === 'table').map((s: Any) => [s.id, s])) as Any
  const plan = planReplace(look(store, q).hits, tables, q, repl, coerceForColumn as Any, how(doc))
  if (plan.patches.length) store.commit(plan.patches)
  return { done: plan.done, ...Object.fromEntries(Object.entries(plan.skipped).filter(([, n]) => n)) }
}
const cell = (store: Any, k: string): Any => store.doc.sheets.find((s: Any) => s.id === 'g').cells[k]

console.log('\n-- what is found --')
{
  const s = open([grid({
    A1: { v: 'Lamp' }, B2: { v: 1200, format: '#,##0' }, A2: { v: 'a lamp' }, C1: { v: 0.5, format: '0%' }, C2: { f: '=B2/100' }, C3: { f: '="lamp "&A1' },
    A3: { v: '2026-03-04', format: 'dd mmm yyyy' }, D1: { f: '=SEQUENCE(3)' }, E1: { v: true }, B4: { v: 300.5, format: '$#,##0' }, F1: { f: '=1/0' }, A10: { v: 'LAMP' },
  })])
  eq(found(s, { query: 'lamp' }), 'A1 A2 C3(formula) A10', 'words, in reading order, in the answer of a formula too')
  eq(found(s, { query: 'Lamp', caseSensitive: true }), 'A1 C3(formula)', 'small and capital letters')
  eq(found(s, { query: 'lamp', wholeCell: true }), 'A1 A10', 'the whole cell')
  eq([found(s, { query: '1,200' }), found(s, { query: '1200' })], ['B2(display-only)', 'B2'], 'a number as it shows, and as it was typed')
  eq([found(s, { query: '50%' }), found(s, { query: '300.5' }), found(s, { query: '$30', wholeCell: false })], ['C1', 'B4', 'B4'], 'a percentage and money, by what stands in the bar')
  eq([found(s, { query: '04 Mar' }), found(s, { query: '2026-03' })], ['A3(display-only)', 'A3'], 'a day as it shows, and as it was typed')
  eq([found(s, { query: '12', wholeCell: true }), found(s, { query: '#DIV' }), found(s, { query: 'true' })], ['C2(formula)', 'F1(formula)', 'E1'], 'an answer, an error and a yes')
  eq(found(s, { query: '3', wholeCell: true }), 'D3(formula)', 'a cell that a formula fills from another one')
  eq([found(s, { query: 'b2', look: 'formulas' }), found(s, { query: 'lamp', look: 'formulas' })], ['C2', 'A1 A2 C3 A10'], 'in formulas: the formula, or what was typed')
  eq(found(s, { query: '12', look: 'formulas' }), 'B2', '…and never an answer')
}
{
  const s = open([grid({ A1: { v: 'x' }, A2: { v: 'x' }, A3: { v: 'x' }, B1: { v: 'x' }, C5: { v: 'x' }, D5: { v: 'x' }, A7: { v: 'x' } }, { rowOutline: { hidden: [[1, 1]] }, colOutline: { hidden: [[1, 1]] }, merges: [{ r0: 4, c0: 2, r1: 4, c1: 3 }] })])
  eq(found(s, { query: 'x' }), 'A1 A3 C5 A7 +3', 'a hidden row, a hidden column and a cell under a merge are counted, and not matches')
}
const table = (more: Any = {}): Any => ({
  id: 't', name: 'Tab', kind: 'table', rids: [[1, 3]], nextRid: 4, placed: { on: 'g', r: 1, c: 1 }, totals: { b: 'sum' }, cells: {},
  columns: [{ id: 'a', name: 'Lamp kind', type: 'text' }, { id: 'b', name: 'Price', type: 'money', format: '$#,##0.00' }, { id: 'c', name: 'Twice', type: 'number', formula: 'Price*2' }, { id: 'p', name: 'Part', type: 'percent' }],
  data: { a: { enc: 'raw', v: ['red lamp', 'blue', 'lamp'] }, b: { enc: 'raw', v: [10, 20, 30] }, p: { enc: 'raw', v: [0.5, 0.25, 0.5] } }, ...more,
})
{
  const s = open([grid({ A1: { v: 'lamp' }, B3: { v: 'lamp under it' } }), table()])
  eq(found(s, { query: 'lamp' }), 'A1 B2 B3 B5 +1', 'a table on the sheet, with its headings; what lies under it is hidden')
  eq([found(s, { query: '60', wholeCell: false }), found(s, { query: '$20' })], ['D5(computed) C6(formula)', 'C4'], 'its calculated column, its totals, its money')
}

console.log('\n-- what is written --')
{
  const s = open([grid({
    A1: { v: 'Lamp 12' }, A2: { v: 1200, format: '#,##0' }, A3: { v: '2026-03-04', format: 'yyyy-mm-dd' }, A4: { v: 0.5, format: '0%' }, A5: { v: '007' }, A6: { v: '12 pcs' }, A7: { v: '1-2', format: '@' }, A8: { f: '=A2+12' }, A9: { v: 'x', bold: true, note: 'n' },
  })])
  eq(replace(s, { query: '12' }, '34'), { done: 3, formula: 1 }, 'three cells; the answer of a formula is left alone')
  eq([cell(s, 'A1').v, cell(s, 'A2').v, cell(s, 'A6').v, cell(s, 'A8').f], ['Lamp 34', 3400, '34 pcs', '=A2+12'], 'a number stays a number')
  replace(s, { query: '03-04' }, '05-04'); replace(s, { query: '50' }, '60'); replace(s, { query: '7' }, '8'); replace(s, { query: ' pcs' }, ''); replace(s, { query: '1-2' }, '1-3')
  eq([cell(s, 'A3').v, cell(s, 'A3').format, cell(s, 'A4').v, cell(s, 'A5').v, cell(s, 'A6').v, cell(s, 'A7').v], ['2026-05-04', 'yyyy-mm-dd', 0.6, '008', 34, '1-3'], 'a day stays a day, 50% is 60%, 007 stays a text, "34 pcs" without its word is a number, a text cell stays one')
  replace(s, { query: 'x', wholeCell: true }, '')
  eq(cell(s, 'A9'), { bold: true, note: 'n' }, 'emptied, the cell keeps its look and its note')
  const n = s.revision
  eq([replace(s, { query: '3,4' }, '9'), s.revision === n], [{ done: 0, 'display-only': 1 }, true], 'a comma that is only shown is not a text to replace')
  eq(replace(s, { query: 'A2', look: 'formulas' }, 'A6'), { done: 1 }, 'in formulas, a formula')
  eq([cell(s, 'A8').f, replace(s, { query: '+', look: 'formulas' }, '+*'), cell(s, 'A8').f], ['=A6+12', { done: 0, refused: 1 }, '=A6+12'], '…but none that cannot be read')
}
{
  const s = open([grid({ A1: { v: "'15" }, A2: { v: '15%' }, A3: { v: 'İ x İ' }, A4: { v: '3.5', xlsxF: '=FOO()' } })])
  replace(s, { query: '5' }, '6'); replace(s, { query: 'X' }, 'y')
  eq([cell(s, 'A1').v, cell(s, 'A2').v, cell(s, 'A3').v, cell(s, 'A4')], ["'16", '16%', 'İ y İ', { v: '3.5', xlsxF: '=FOO()' }], 'texts that look like something else stay texts; a letter that is two when small; a value that Excel worked out')
}
{
  const s = open([grid({ A1: { v: 5 }, A2: { v: 5 }, B1: { v: true, check: true }, C1: { v: 5 } }, { validations: [{ ref: 'A2:A2', rule: { kind: 'number', min: 1, max: 9, on: 'reject' } }], protectedRanges: [{ id: 'r', ref: 'C1:C1' }] })])
  let refused = 0
  installGuard(s, () => { refused++ })
  eq([replace(s, { query: '5' }, '50'), refused, cell(s, 'A1').v, cell(s, 'A2').v, cell(s, 'C1').v], [{ done: 1, protected: 1, refused: 1 }, 0, 50, 5, 5], 'a rule and a protection are kept, and the rest is written')
}
{
  const s = open([grid({ A1: { v: 'lamp' }, B3: { v: 'lamp under it' } }), table()]), doc = (): Any => s.doc.sheets.find((x: Any) => x.id === 't')
  eq(replace(s, { query: 'lamp' }, 'chair'), { done: 4 }, 'in a table on the sheet, its heading with it')
  eq([doc().columns[0].name, doc().data.a.v, cell(s, 'A1').v, cell(s, 'B3').v], ['chair kind', ['red chair', 'blue', 'chair'], 'chair', 'lamp under it'], '…and what lies hidden under it is not touched')
  eq([replace(s, { query: '50%' }, '75%'), doc().data.p.v], [{ done: 2 }, [0.75, 0.25, 0.75]], 'a percentage in a column')
  s.undo(); s.undo()
  eq([doc().columns[0].name, doc().data.a.v, doc().data.p.v, cell(s, 'A1').v], ['Lamp kind', ['red lamp', 'blue', 'lamp'], [0.5, 0.25, 0.5], 'lamp'], 'each of them is one step to undo')
}
{
  const s = open([grid({ A1: { v: 'lamp' } }, { protect: { mode: 'block' } }), table()])
  let refused = 0
  installGuard(s, () => { refused++ })
  eq([replace(s, { query: 'lamp' }, 'x'), refused], [{ done: 0, protected: 4 }, 0], 'a protected sheet: nothing, the table on it included')
}
{
  const s = open([grid({ A1: { v: 'a' }, A2: { v: 'ab' }, A3: { v: 'A' } })])
  const q = { query: 'a' }, plan = planReplace(look(s, q).hits, new Map(), q, 'a', coerceForColumn as Any, how(s.doc)) as Any
  eq(plan.patches.flatMap((p: Any) => Object.keys(p.cells)), ['A3'], 'only the cells that change are written, so that a colleague\'s others stay')
}
{ // what stands in the bar is what is changed, and never the number under it, which nobody sees
  const set = (): Any => open([grid({ F9: { v: 3 } }), { id: 'c', name: 'Folk', kind: 'table', rids: [[1, 2]], nextRid: 3, columns: [{ id: 'n', name: 'Name', type: 'text' }], data: { n: { enc: 'raw', v: ['Rob', 'Ann'] } } }, table({
    totals: {}, columns: [{ id: 'd', name: 'Time', type: 'number', kind: 'duration' }, { id: 'l', name: 'Who', type: 'text', kind: 'link', to: 'c' }, { id: 'y', name: 'Done', type: 'bool' }, { id: 'm', name: 'Marks', type: 'text', kind: 'multi' }, { id: 'e', name: 'Sum', type: 'number', format: '0.00' }],
    data: { d: { enc: 'raw', v: [5400, 60, null] }, l: { enc: 'raw', v: [[1], [2], null] }, y: { enc: 'raw', v: [false, true, null] }, m: { enc: 'raw', v: [['red', 'blue'], ['red'], null] }, e: { enc: 'raw', v: [12.5, 1.085, 3] } },
  })])
  const s = set(), data = (k: string): Any => s.doc.sheets.find((x: Any) => x.id === 't').data[k].v
  eq([found(s, { query: '54' }), found(s, { query: '1:30:' }), replace(s, { query: '1:30' }, '2:30'), data('d')[0]], ['', 'B3', { done: 1 }, 9000], 'a duration as it shows')
  eq([found(s, { query: 'Rob' }), replace(s, { query: 'Rob' }, 'Bob'), replace(s, { query: '1', wholeCell: true }, '2'), data('l')[0]], ['C3(refused)', { done: 0, refused: 1 }, { done: 0 }, [1]], 'a link is its name, and stays')
  eq([replace(s, { query: 'als' }, 'aals'), data('y')[0], replace(s, { query: 'false' }, 'true'), data('y')[0]], [{ done: 0, refused: 1 }, false, { done: 1 }, true], 'a yes or no stays one')
  eq([replace(s, { query: 'red' }, 'blue'), data('m')[0], data('m')[1]], [{ done: 2 }, ['blue'], ['blue']], 'choices, each by itself')
  eq([replace(s, { query: '3', look: 'formulas', wholeCell: true }, '9'), data('e')[2], cell(s, 'F9').v], [{ done: 2 }, 9, 9], 'in "Formulas" what somebody typed is replaced too')
  eq(replace(s, { query: 'blue' }, 'blue'), { done: 0 }, 'the same text for itself is nothing')
  eq([replace(s, { query: 'blue' }, 'x, y'), data('m')[0], replace(s, { query: 'x, y' }, 'z'), data('m')[0]], [{ done: 2 }, ['x', 'y'], { done: 0, 'display-only': 2 }, ['x', 'y']], 'a comma makes two choices, and two together are only shown so')
  const j = open([grid({}), table({ totals: {}, columns: [{ id: 'm', name: 'Marks', type: 'text', kind: 'multi' }], data: { m: { enc: 'raw', v: [['Smith, J.', 'red'], ['red'], null] } } })])
  eq([replace(j, { query: 'Smith' }, 'Jones'), j.doc.sheets.find((x: Any) => x.id === 't').data.m.v[0]], [{ done: 1 }, ['Jones, J.', 'red']], '…and a comma that a choice has stays in it')
  const r = open([grid({}), table({ totals: {}, columns: [{ id: 's', name: 'Stars', type: 'number', kind: 'rating', max: 5 }], data: { s: { enc: 'raw', v: [3, 5, 1] } } })]), stars = (): Any => r.doc.sheets.find((x: Any) => x.id === 't').data.s.v.slice()
  eq([replace(r, { query: '3' }, 'x'), replace(r, { query: '3' }, '9'), stars(), replace(r, { query: '3' }, '4'), stars()], [{ done: 0, refused: 1 }, { done: 0, refused: 1 }, [3, 5, 1], { done: 1 }, [4, 5, 1]], 'a rating stays one')
  setViewerLocale('de-DE')
  const g = set(), nums = (): Any => g.doc.sheets.find((x: Any) => x.id === 't').data.e.v.slice()
  eq([replace(g, { query: '.' }, ''), nums(), replace(g, { query: '1,0' }, '1,1'), nums()[1]], [{ done: 0 }, [12.5, 1.085, 3], { done: 1 }, 1.185], 'a German reader\'s comma')
  setViewerLocale('en-US')
}
{
  eq([matchText('İstanbul', { query: 'stan' }), replaceIn('İİ stan', 'STAN', 'x')], [true, 'İİ x'], 'letters that grow when they are made small move nothing')
}
{
  const cells: Any = {}
  for (let r = 1; r <= 100_000; r++) { cells[`A${r}`] = { v: `row ${r}` }; cells[`B${r}`] = { v: r * 1.5, format: '#,##0.00' }; cells[`C${r}`] = { v: r } }
  const s = open([grid(cells)]), w = { hits: [] as Any[], hidden: 0 }
  calculated(s.doc)
  let longest = 0, pieces = 0, t = performance.now()
  const from = t
  for (const _ of walkCells(s.doc, s.doc.sheets[0], { query: 'ROW 99999' }, undefined, () => new Map(), w)) { const n = performance.now(); longest = Math.max(longest, n - t); t = n; pieces++ }
  console.log(`        (300,000 cells: ${Math.round(performance.now() - from)} ms in ${pieces} pieces, the longest ${Math.round(longest)} ms)`)
  eq([w.hits.map(at), pieces > 500], [['A99999'], true], 'a large sheet is looked through in pieces, so that the page goes on')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
