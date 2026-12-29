#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Several people, and one alone, do everything the app lets them, and nothing is lost or different.
//
//   node scripts/test-dash-people.ts            (RUNS=n SEED=n; PART=a,b; MIN=<part>:<seed> takes a failing run apart)
//
// The cases came from a review that had not seen the engine before: each lost or changed something
// (formulas, tabs, datasets, comments) that the checks of cell text (test-dash-parked.ts) do not look at.
// The random part makes edits of every kind with the app's own planners (lib/dash-people.ts). One person:
// every undo gives exactly the workbook before the step, every redo the one after it. Several: at the end
// everybody has the same, by edits, by snapshots, and through real sessions with files and a relay.

import { asked, DashSync, Person, Store, afresh, anyStep, book, canon, copy, dice, diff, failed, shown, shrink, twice, undone, type Any } from './lib/dash-people.ts'
import { COLLAB, Copy, World, mode, names as NAMES, pump } from './lib/dash-bus.ts'
const { convertToRange } = await import('../dash/src/tableize.ts') as Any
const { blankSheet, renameSheetPatches } = await import('../dash/src/tabs.ts') as Any
const { deleteRowsAt, deleteColumn, setRidBlock } = await import('../dash/src/rowcol.ts') as Any
const { kindPatches } = await import('../dash/src/kinds.ts') as Any
let checks = 0, failures = 0
/** What is known not to be right yet: a row here says so when it is. */
const LATER = new Set<string>([])
const ok = (cond: boolean, msg: string, more?: unknown): void => {
  const later = LATER.has(msg)
  checks++; if (cond === later) failures++
  console.log(`  ${later ? (cond ? 'FAIL ' : 'later') : cond ? 'ok   ' : 'FAIL '} ${msg}${later && cond ? ' (it is right now: take it off the list LATER)' : ''}${cond || later || more === undefined ? '' : `\n        ${typeof more === 'string' ? more : JSON.stringify(more)}`}`)
}
const warn = console.warn; console.warn = () => {}

console.log('One person: the steps, then all of them undone')
{
const base1 = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
  { id: 's', name: 'Totals', kind: 'canvas', cells: { A1: { f: '=SUM(Data!A1:A3)' }, B2: { v: 'x' }, C3: { v: 'y' }, D1: { f: '=SUM(E1:E3)' } }, merges: [{ r0: 1, c0: 1, r1: 2, c1: 2 }], frozen: { rows: 2, cols: 1 } },
  { id: 'o', name: 'Data', kind: 'canvas', cells: { A1: { v: 1 }, A2: { v: 10 }, A3: { v: 100 }, A4: { v: 5000 }, A5: { v: 90000 } } },
  { id: 'z', name: 'Other', kind: 'canvas', cells: { A1: { v: 'z' } } } ] })
const older = (id: string): Any => { const s = copy(base1().sheets.find((x: Any) => x.id === id)); s.cells.B9 = { v: 'an older version' }; return s }
const alone: Array<[string, Any[]]> = [
  ['a tab deleted; two rows put in on another tab; the tab brought back from an older version; undo x3', [{ op: 'setSheet', id: 's' }, { op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 2 }, { op: 'setSheet', id: 's', sheet: older('s'), at: 0 }]],
  ['the same with a row deleted on the other tab', [{ op: 'setSheet', id: 's' }, { op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 2, count: -1 }, { op: 'setSheet', id: 's', sheet: older('s'), at: 0 }]],
  ['columns deleted through merged cells; an older version of the tab put in its place; undo x2', [{ op: 'shiftCanvas', sheet: 's', axis: 'col', at: 1, count: -2 }, { op: 'setSheet', id: 's', sheet: older('s') }]],
  ['frozen rows deleted; an older version put in its place; undo x2', [{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -2 }, { op: 'setSheet', id: 's', sheet: older('s') }]],
  ['rows of a total deleted (its last ones); older version of that tab; undo x2', [{ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 1, count: -2 }, { op: 'setSheet', id: 's', sheet: older('s') }]],
  ['rows and the total deleted in one step', [[{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -2 }, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -1 }]]],
  ['tab deleted, another tab moved, undo x2 (order of tabs)', [{ op: 'setSheet', id: 'o' }, { op: 'reorderSheets', order: ['z', 's'] }]],
  ['Totals renamed Report and deleted; Data renamed Report; undo x3', 'names'],
] as Any
for (const [name, steps] of alone) {
  const names = steps as Any === 'names'; const st = new Store(base1()), p = new Person('ann', base1()), b = new Person('bob', base1())
  const f = (d: Any): string => canon(d.sheets.map(({ lines: _l, ...s }: Any) => s)), want = f(base1())
  if (names) for (const x of [st, p.store]) {
    const at = (id: string): Any => x.doc.sheets.find((s: Any) => s.id === id)
    x.commit(renameSheetPatches(x.doc, at('s'), 'Report')); x.commit({ op: 'setSheet', id: 's' }); x.commit(renameSheetPatches(x.doc, at('o'), 'Report')); x.undo(); x.undo(); x.undo()
  } else for (const x of [st, p.store]) { for (const s of steps) x.commit(copy(s)); for (const _ of steps) x.undo() }
  b.hear(p.mail())
  const me = f(p.store.doc) === want, okS = f(st.doc) === want, okB = f(b.store.doc) === want
  ok(me && okB && okS, name, { store: okS, me, colleague: okB, now: p.store.doc.sheets.map((x: Any) => [x.name, x.cells?.A1, x.cells?.D1, x.merges]) })
}
}

{
  const book2 = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { D1: { f: '=SUM(B2:B5)' }, B2: { v: 1 }, B3: { v: 10 }, B4: { v: 100 }, B5: { v: 1000 } } }] })
  const a = new Person('ann', book2()), b = new Person('bob', book2()), c = new Person('cat', book2()), f = (p: Any): string => p.sh().cells.D1.f
  a.c([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 3, count: -2 }, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -1 }]); a.store.undo(); b.hear(a.mail()); c.merge(a)
  ok([a, b, c].every((p) => f(p) === '=SUM(B2:B5)'), 'the last rows of a total and the total itself deleted in one step, and undone: the total is whole', [a, b, c].map(f))
  a.store.redo(); a.store.undo(); ok(f(a) === '=SUM(B2:B5)', '…and after redo and undo', f(a))
}

console.log('\n“Start from scratch…” with a dataset on screen')
{
  const bk = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [
    { id: 't', name: 'Sales', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] } } },
    { id: 'o', name: 'Other', kind: 'canvas', cells: { A1: { v: 1 } } }] })
  const say = (c: Any): string => c.store.doc.sheets.map((s: Any) => `${s.name}(${s.kind}) ${s.kind === 'table' ? JSON.stringify([s.columns.map((x: Any) => x.id), s.rids, Object.entries(s.data).map(([k, d]: Any) => [k, d.enc === 'dict' ? d.idx.map((i: Any) => d.dict[i]) : d.v])]) : JSON.stringify(s.cells)}`).join(' | ')
  const scratch = (c: Any): void => c.store.commit([{ op: 'setSheet', id: 't', sheet: blankSheet('t', 'Sheet', '2026-01-01T00:00:00Z') }, { op: 'setSheet', id: 'o', sheet: undefined }])
  const a0 = new Copy('ann', bk())
  a0.store.commit({ op: 'setCells', sheet: 't', col: 'k', rids: [1], v: ['typed yesterday'] })
  const file = a0.save(); a0.shut()
  const a = new Copy('ann again', file), was = say(a); scratch(a); a.store.undo()
  ok(say(a) === was && !a.notes.length, 'undone by the one who typed in it before the file was opened again: all is back', [say(a), a.notes]); a.shut()
  const x = new Copy('ann', bk()), y = new Copy('bob', bk()); pump([x, y])
  y.store.commit({ op: 'setCells', sheet: 't', col: 'k', rids: [1], v: ['BOB'] }); pump([x, y]); const before = say(x)
  scratch(x); pump([x, y]); ok(say(x) === say(y) && say(x).startsWith('Sheet(table)') && !say(x).includes('Other'), 'a colleague gets the blank sheet too', [say(x), say(y)])
  x.store.undo(); pump([x, y]); ok(say(x) === say(y) && say(x) === before, 'and all of it back when it is undone', [say(x), say(y)])
  x.shut(); y.shut()
}

console.log('\nTwo or three people; at the end everybody has heard everything')
{
const base = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
  { id: 's', name: 'Totals', kind: 'canvas', cells: { A1: { f: '=SUM(Data!A1:A3)' }, A2: { f: '=T!B2' }, B2: { v: 'x' } } },
  { id: 'o', name: 'Data', kind: 'canvas', cells: { A1: { v: 1 }, A2: { v: 10 }, A3: { v: 100 }, A4: { v: 5000 } } },
  { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }], rids: [[1, 4]], nextRid: 5, steps: [], data: { k: { enc: 'raw', v: ['a', 'b', 'c', 'd'] }, m: { enc: 'raw', v: [1, 2, 3, 4] } } } ] })
const at = (p: Any, id: string): Any => p.store.doc.sheets.find((s: Any) => s.id === id)
const rename = (p: Any, id: string, n: string): void => p.c(renameSheetPatches(p.store.doc, at(p, id), n))
const convert = (p: Any): void => p.c(convertToRange(p.store.doc, 't').patches)
const comment = (p: Any, id: string, text: string): void => p.c({ op: 'setComment', sheet: 't', id, comment: { id, author: p.name, at: '2026-01-01T00:00:00Z', text } })
const show = (p: Any): string => canon(p.store.doc.sheets.map(({ lines: _l, nextRid: _n, ...s }: Any) => (s.kind === 'table' ? { ...s, data: Object.fromEntries(Object.entries(s.data).map(([k, d]: Any) => [k, d.enc === 'dict' ? d.idx.map((i: Any) => (i === null ? null : d.dict[i])) : d.v])) } : s)))
type Case = [string, (a: Any, b: Any, c: Any) => void, ((p: Any) => string)?]
const swap = (...ps: Any[]): void => { const m = ps.map((p) => p.mail()); ps.forEach((p, i) => m.forEach((x, j) => { if (i !== j) p.hear(x) })) }
const cases: Case[] = [
  ['Cat makes the dataset a spreadsheet; Ann hears it and types in it; Bob gets Ann’s text before Cat’s conversion', (a, b, c) => { convert(c); const m = c.mail(); a.hear(m); a.c({ op: 'setCanvasCells', sheet: 't', cells: { D2: { v: 'ANN' } } }); const x = a.mail(); b.hear(x); c.hear(x); b.hear(m) }, (p) => `D2 = ${JSON.stringify(at(p, 't').cells?.D2)}`],
  ['…and Ann puts in a row instead', (a, b, c) => { convert(c); const m = c.mail(); a.hear(m); a.c({ op: 'shiftCanvas', sheet: 't', axis: 'row', at: 1, count: 1 }); const x = a.mail(); b.hear(x); c.hear(x); b.hear(m) }, (p) => `Totals!A2 = ${at(p, 's').cells.A2.f}`],
  ['Ann makes the dataset a spreadsheet; Bob writes a comment on it meanwhile, and catches up by her snapshot', (a, b, c) => { convert(a); b.c({ op: 'setCanvasCells', sheet: 's', cells: { C5: { v: 1 } } }); b.c({ op: 'setCanvasCells', sheet: 's', cells: { C6: { v: 1 } } }); comment(b, 'c1', 'BOB’S COMMENT'); const x = a.mail(), y = b.mail(); b.merge(a); a.hear(y); b.hear(x); c.hear(x); c.hear(y) }, (p) => `comments ${JSON.stringify(at(p, 't').comments?.map((x: Any) => x.text))}`],
  ['Ann and Bob both make the dataset a spreadsheet, Bob undoes his and does it again; Ann has typed in hers meanwhile (the same moment as his last)', (a, b, c) => { const again = (): Any => convertToRange(b.store.doc, 't').patches.filter((q: Any) => q.op === 'setSheet'); b.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 1, count: 1 }); convert(a); b.c(again()); b.store.undo(); a.c({ op: 'setSheetProps', sheet: 'o', props: { frozen: { rows: 1 } } }); b.c(again()); a.c({ op: 'setCanvasCells', sheet: 't', cells: { F8: { f: '=SUM(A2:C6)' } } }) }, (p) => `F8 = ${JSON.stringify(at(p, 't').cells?.F8)}`],
  ['The same with the names the other way round', (b, a, c) => { const again = (): Any => convertToRange(b.store.doc, 't').patches.filter((q: Any) => q.op === 'setSheet'); b.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 1, count: 1 }); convert(a); b.c(again()); b.store.undo(); a.c({ op: 'setSheetProps', sheet: 'o', props: { frozen: { rows: 1 } } }); b.c(again()); a.c({ op: 'setCanvasCells', sheet: 't', cells: { F8: { f: '=SUM(A2:C6)' } } }) }, (p) => `F8 = ${JSON.stringify(at(p, 't').cells?.F8)}`],
  ['Ann calls the dataset "Summary" and undoes that; Bob has called the tab Totals "Summary" meanwhile', (a, b, c) => { rename(a, 't', 'Summary'); a.store.undo(); rename(b, 's', 'Summary'); swap(a, b, c) }, (p) => `A2 = ${at(p, 's').cells.A2.f}`],
  ['Ann and Bob call two tabs "Summary" at the same moment; then Ann undoes hers', (a, b, c) => { rename(a, 't', 'Summary'); rename(b, 'o', 'Summary'); swap(a, b, c); a.store.undo(); swap(a, b, c) }, (p) => `${p.store.doc.sheets.map((s: Any) => s.name)}: A1 = ${at(p, 's').cells.A1.f}, A2 = ${at(p, 's').cells.A2.f}`],
  ['…then Bob renames his to "Numbers"', (a, b, c) => { rename(a, 't', 'Summary'); rename(b, 'o', 'Summary'); swap(a, b, c); rename(b, 'o', 'Numbers'); swap(a, b, c) }, (p) => `${p.store.doc.sheets.map((s: Any) => s.name)}: A1 = ${at(p, 's').cells.A1.f}, A2 = ${at(p, 's').cells.A2.f}`],
  ['Dataset: Ann types in a row, deletes it and undoes that; Bob catches up by her snapshot', (a, b, c) => { a.c({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['ANN'] }); a.c(deleteRowsAt(at(a, 't'), 1, 1)); a.store.undo(); const x = a.mail(); b.merge(a); b.hear(x); c.hear(x) }, (p) => `K of row 2 = ${JSON.stringify(at(p, 't').data.k.v?.[1] ?? null)}`],
  ['Dataset: Ann marks a value, then deletes that column; Bob catches up by her snapshot', (a, b, c) => { a.c({ op: 'setOverrides', sheet: 't', keys: ['k:2'], v: [{ v: 'corrected', bold: true }] }); c.hear(a.mail()); b.merge(a); a.c(deleteColumn(at(a, 't'), 'k')); const x = a.mail(); b.merge(a); b.hear(x); c.hear(x) }, (p) => `corrections ${JSON.stringify(at(p, 't').cells)}`],
  ['Dataset: Ann deletes a column and undoes it; Bob typed in it before he heard, and catches up by her snapshot', (a, b, c) => { b.c({ op: 'setCells', sheet: 't', col: 'k', rids: [3], v: ['BOB'] }); a.c({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [7] }); a.c(deleteColumn(at(a, 't'), 'k')); a.store.undo(); const x = a.mail(), y = b.mail(); b.merge(a); a.hear(y); b.hear(x); c.hear(x); c.hear(y) }, (p) => `K = ${JSON.stringify(at(p, 't').data.k)}`],
  ['Totals renamed "Report" and deleted by Ann; Bob renames Data to "Report", then to "Final"; Ann undoes her delete', (a, b, c) => { rename(a, 's', 'Report'); a.c({ op: 'setSheet', id: 's' }); swap(a, b, c); rename(b, 'o', 'Report'); rename(b, 'o', 'Final'); swap(a, b, c); a.store.undo(); swap(a, b, c) }, (p) => `${p.store.doc.sheets.map((s: Any) => s.name)}: A1 = ${at(p, 's')?.cells.A1.f}`],
  ['Ann calls the dataset "Summary"; at the same moment Bob calls Totals "Summary" and undoes it: at the end no two tabs share a name', (a, b, c) => { rename(a, 't', 'Summary'); rename(b, 's', 'Summary'); b.store.undo(); swap(a, b, c) }, (p) => `${p.store.doc.sheets.map((s: Any) => s.name)}: A2 = ${at(p, 's').cells.A2.f}`],
  ['The same, and Bob gives it another name instead of undoing', (a, b, c) => { rename(a, 't', 'Summary'); rename(b, 's', 'Summary'); rename(b, 's', 'All'); swap(a, b, c) }, (p) => `${p.store.doc.sheets.map((s: Any) => s.name)}: A2 = ${at(p, 's').cells.A2.f}`],
  ['Both add a tab "Summary" (same moment) with a formula to it; then Ann renames hers "Costs"', (a, b, c) => { for (const [p, id, k] of [[a, 'x1', 'C1'], [b, 'x2', 'C2']] as Any) { p.c({ op: 'setSheet', id, sheet: { id, name: 'Summary', kind: 'canvas', cells: { A1: { v: id } } } }); p.c({ op: 'setCanvasCells', sheet: 's', cells: { [k]: { f: '=Summary!A1' } } }) } swap(a, b, c); rename(a, 'x1', 'Costs'); swap(a, b, c) }, (p) => `${p.store.doc.sheets.map((s: Any) => `${s.id}=${s.name}`)}: C1 (Ann's) = ${at(p, 's').cells.C1?.f}, C2 (Bob's) = ${at(p, 's').cells.C2?.f}`],
  ['Rows 2-3 and 1 deleted in one step by Ann, and undone; Cat catches up by her snapshot', (a, b, c) => { a.c([{ op: 'setCanvasCells', sheet: 'o', cells: { C1: { f: '=SUM(A1:A3)' } } }, { op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 1, count: -2 }, { op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: -1 }]); b.merge(a); a.store.undo(); const x = a.mail(); b.hear(x); c.hear(x) }, () => ''],
]
cases.forEach(([name, f, look]) => {
  const ps = ['ann', 'bob', 'cat'].map((n) => new Person(n, base())); let e = ''
  try { f(ps[0], ps[1], ps[2]); swap(...ps) } catch (x) { e = String((x as Error).stack).slice(0, 300) }
  ok(!e && ps.every((p) => show(p) === show(ps[0])), name, e || ps.map((p) => (look ? look(p) : show(p))))
})
}

console.log('\nOne rule each: what is known beside the text')
{
  const page = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { one: { ref: 'O!A1' } }, sheets: [
    { id: 's', name: 'S', kind: 'canvas', cells: { A1: { f: '=SUM(O!B2:B5)' }, A2: { f: '=O!B3' }, C3: { v: 'c' } } }, { id: 'o', name: 'O', kind: 'canvas', cells: { A1: { f: '=S!C3' }, B2: { v: 1 }, B3: { v: 10 }, B4: { v: 100 }, B5: { v: 1000 } } }, { id: 'x', name: 'X', kind: 'canvas', cells: {} }] })
  const people = (n = 3): Person[] => ['ann', 'bob', 'cat'].slice(0, n).map((k) => new Person(k, page()))
  const f = (p: Person, sheet: string, at: string): Any => p.sh(sheet)?.cells[at]?.f
  const all = (ps: Person[], sheet: string, at: string, want: string, name: string): void => ok(ps.every((p) => f(p, sheet, at) === want), name, ps.map((p) => `${p.name}: ${f(p, sheet, at)}`))
  const swap = (...ps: Person[]): void => { const m = ps.map((p) => p.mail()); ps.forEach((p, i) => m.forEach((x, j) => { if (i !== j) p.hear(x) })) }
  {
    const [a] = people(1); a.c({ op: 'setCanvasCells', sheet: 'o', cells: { B4: { v: 'typed' } } }); a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 3, count: -1 }); a.mail()
    const b = new Person('bob', copy(a.store.doc), { ...copy(a.sync.toJSON()), stash: {}, regs: {}, cut: 1 }) // (a file that had no room for it)
    a.store.undo(); b.hear(a.mail())
    ok(b.sh('o').cells.B4?.v === 'typed' && b.sh('o').cells.B5?.v === 1000, 'a row comes back for somebody who has never seen what was in it: the undo brings that along', b.sh('o').cells)
  }
  {
    const [a, b, c] = people(); b.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 3, count: -2 }); swap(a, b, c)
    a.c({ op: 'setSheet', id: 's', sheet: { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'another version' } } } }); swap(a, b, c)
    b.store.undo(); swap(a, b, c); a.store.undo(); swap(a, b, c)
    all([a, b, c], 's', 'A1', '=SUM(O!B2:B5)', 'a version of a tab from while rows of its total were deleted; they are back when it comes back: the total is whole')
  }
  {
    const [a, b, c] = people(); b.c({ op: 'setSheet', id: 's' }); swap(a, b, c); a.c({ op: 'setCanvasCells', sheet: 'o', cells: { A1: { v: 'over it' } } }); swap(a, b, c)
    b.store.undo(); swap(a, b, c); a.store.undo(); swap(a, b, c)
    all([a, b, c], 'o', 'A1', '=S!C3', 'a formula typed over while the tab it reads was deleted; the tab is back, and then the typing is undone')
  }
  {
    const [a, b, c] = people(); a.c({ op: 'setSheet', id: 'o' }); swap(a, b, c)
    b.c({ op: 'setSheet', id: 's', sheet: { ...copy(page().sheets[0]), cells: { A1: { f: '=SUM(O!B2:B5)' }, C3: { v: 'older' } } } }); swap(a, b, c)
    all([a, b, c], 's', 'A1', '=SUM(#REF!)', 'an older version that reads a tab which is deleted')
    a.store.undo(); swap(a, b, c); all([a, b, c], 's', 'A1', '=SUM(O!B2:B5)', '…and the tab is back')
  }
  {
    const [a, b, c] = people(); a.c(renameSheetPatches(a.store.doc, a.sh('o'), 'Numbers')); swap(a, b, c)
    b.c({ op: 'setSheet', id: 's', sheet: { ...copy(page().sheets[0]), cells: { A1: { f: '=SUM(O!B2:B5)' } } } }); swap(a, b, c)
    all([a, b, c], 's', 'A1', '=SUM(Numbers!B2:B5)', 'an older version that says what a tab was called before')
  }
  {
    const [a, b] = people(2); a.c([{ op: 'setSheetProps', sheet: 'o', props: { name: 'N' } }, { op: 'setDocProps', props: { names: { one: { ref: 'N!A1' } } } }]); a.store.undo(); a.c({ op: 'setSheet', id: 'o' })
    b.merge(a); a.mail(); a.store.undo(); b.hear(a.mail())
    ok(b.store.doc.names.one.ref === 'O!A1' && a.store.doc.names.one.ref === 'O!A1', 'a name for a cell of a deleted tab, heard of by snapshot, and the tab back', [a, b].map((p) => p.store.doc.names))
  }
  {
    const [a, b] = people(2), say = (text: string): Any => ({ id: 'c', author: 'a', at: '2026-01-01T00:00:00Z', text })
    a.c({ op: 'setSheet', id: 'x', sheet: { id: 'x', name: 'X', kind: 'canvas', cells: { A1: { v: 1 } } } }); a.c({ op: 'setComment', sheet: 'x', id: 'c', comment: say('one') }); a.store.undo(); a.store.redo()
    a.c({ op: 'setSheet', id: 'x', sheet: { id: 'x', name: 'X', kind: 'canvas', cells: { A1: { v: 2 } } } }); b.hear(a.mail())
    ok(!a.sh('x').comments?.length && !b.sh('x').comments?.length, 'a comment taken back and made again, and then another version of the tab: it is gone for the colleague too', [a, b].map((p) => p.sh('x').comments))
  }
  for (const [name, text, axis] of [['a column from its second row', '=SUM(A2:A1048576)', 'row'], ['a whole column', '=SUM(A:A)', 'row'], ['a row from its second column', '=SUM(B2:XFD2)', 'col'], ['a whole row', '=SUM(2:2)', 'col']] as const) {
    // (rev-fill) the formula filled along, and a colleague deletes a line: a number everywhere, and the same one
    const [a, b] = people(2), { translateCellFormula } = await import('../dash/src/cellformula.ts'), along = axis === 'row' ? [1, 0] : [0, 1]
    const { cellKey, recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts'), sum = (p: Person, k: string): Any => recalcWorkbook(workbookSources(p.store.doc)).get('o')!.values.get(cellKey(Number(k[1]) - 1, 5))
    a.c({ op: 'setCanvasCells', sheet: 's', cells: { A2: { v: 10 }, A3: { v: 20 }, B2: { v: 5 }, C2: { v: 6 } } })
    a.c({ op: 'setCanvasCells', sheet: 'o', cells: Object.fromEntries([0, 1, 2].map((n) => [`F${n + 1}`, { f: translateCellFormula(text.replace('(', '(S!'), n * along[0], n * along[1]) }])) }); b.hear(a.mail())
    b.c({ op: 'shiftCanvas', sheet: 's', axis, at: 6, count: -1 }); a.hear(b.mail())
    const all = [a, b].map((p) => ['F1', 'F2', 'F3'].map((k) => [f(p, 'o', k), sum(p, k)])), v = all[0].map((x) => x[1])
    ok(JSON.stringify(all[0]) === JSON.stringify(all[1]) && v.every((x) => typeof x === 'number') && all[0].every((x) => !/1048577|XFE/.test(x[0] as string)), `${name}, filled along, and somebody deletes one: every one of them has its number`, all[0])
  }
  {
    // The text wins: a file whose formula somebody changed who knows nothing of what is kept beside it.
    const [a] = people(1); a.c({ op: 'setSheet', id: 's' })
    const doc = copy(a.store.doc), state = copy(a.sync.toJSON(true)); doc.refs = a.sync.refs(a.store.doc, true); delete state.lost
    ok(!!doc.refs && doc.sheets[0].cells.A1.f === '=#REF!', 'the file says #REF!, and beside it what that was', doc.refs)
    const as = (text: string): Person => { const d = copy(doc); d.sheets[0].cells.A1 = { f: text }; const p = new Person('bob', d, copy(state)); p.hear([{ a: 'zed', s: 1, l: 90, op: 'und', n: 's\u001fs' }]); return p }
    ok(f(as('=#REF!'), 'o', 'A1') === '=S!C3', 'nobody changed it: it reads on when the tab is back')
    ok(f(as('=A5+B2'), 'o', 'A1') === '=A5+B2' && f(as('=#REF!+1'), 'o', 'A1') === '=#REF!+1', 'somebody wrote another formula there: that is what it says', [f(as('=A5+B2'), 'o', 'A1'), f(as('=#REF!+1'), 'o', 'A1')])
  }
  {
    const [a, b] = people(2); a.c({ op: 'setCanvasCells', sheet: 's', cells: { A1: { f: '=SUM(O!B2:B1048576)' } } }); a.c([{ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: -1 }, { op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 5, count: 1 }]); b.hear(a.mail())
    const there = f(b, 's', 'A1'); a.store.undo(); b.hear(a.mail()); ok(there === '=SUM(O!B1:B1048576)' && f(a, 's', 'A1') === '=SUM(O!B2:B1048576)' && f(b, 's', 'A1') === f(a, 's', 'A1'), 'all of a column but its heading; the heading’s row deleted, a row put in, and undone: all but its heading again', [there, f(a, 's', 'A1'), f(b, 's', 'A1')])
  }
  {
    // Which cells a text means that was written without knowing of a row: the ones its author saw, where that is known.
    const [a, b, c] = people(); a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 1 }); b.c({ op: 'setCanvasCells', sheet: 's', cells: { A2: { f: '=O!B4' } } }); swap(a, b, c)
    all([a, b, c], 's', 'A2', '=O!B5', 'written in a window that has not heard of a new row: the cell its author saw')
    const doc = copy(a.store.doc), state = copy(a.sync.toJSON()); delete state.lost; doc.sheets[0].cells.A2 = { f: '=O!B3' }
    const d = new Person('dan', doc, state); a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 1 }); d.hear(a.mail())
    ok(f(d, 's', 'A2') === '=O!B4', 'written into the file by a script, and a row put in since: the same', f(d, 's', 'A2'))
  }
  {
    // One puts a row in, the other writes in it, and the first takes the row back: it stays, and that is said.
    for (const [what, write] of [['typed in it', { op: 'setCanvasCells', sheet: 'o', cells: { B3: { v: 'Bob' } } }], ['put a formula in it', { op: 'setCanvasCells', sheet: 'o', cells: { C3: { f: '=B2' } } }], ['coloured a cell of it', { op: 'setCanvasCells', sheet: 'o', cells: { B3: { bg: '#ff0000' } } }]] as Array<[string, Any]>) {
      const [a, b, c] = people(), rows = (p: Person): number => p.sh('o').cells.B5?.v ?? 0; a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 2, count: 1 }); swap(a, b, c); b.c(copy(write)); swap(a, b, c)
      const was = canon(b.sh('o').cells); a.store.undo(); swap(a, b, c)
      ok([a, b, c].every((p) => canon(p.sh('o').cells) === was) && a.kept === 1 && rows(a) === 100, `a row put in; a colleague has ${what}; the row taken back: it stays for everybody, and it is said`, [a.sh('o').cells, a.kept])
      a.store.redo(); swap(a, b, c); ok(new Set([a, b, c].map((p) => canon(p.sh('o').cells))).size === 1, '…and redone: the same for everybody', [a, b].map((p) => p.sh('o').cells))
    }
  }
  {
    // What cannot be undone whole is not undone at all, and it is said: nothing somebody else wrote goes, and no step is half done.
    const { convertToRange } = await import('../dash/src/tableize.ts') as Any, { insertRowsAt } = await import('../dash/src/rowcol.ts') as Any
    const cells = (sheet: string, c: Any): Any => ({ op: 'setCanvasCells', sheet, cells: c }), old = (id: string): Any => ({ op: 'setSheet', id, sheet: { id, name: id.toUpperCase(), kind: 'canvas', cells: { A1: { v: 'another version' }, B2: { v: 2 } } } })
    const start = (): Any => { const d = book({ names: true, over: true }); d.sheets.push({ id: 'q', name: 'Costs', kind: 'table', placed: { on: 'o', r: 7, c: 1 }, rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'z', name: 'Z', type: 'number' }], data: { z: { enc: 'raw', v: [5, 6] } } }); d.sheets[0].cells.H1 = { f: '=SUM(T!B2:B3)' }; return d }
    const tab = (p: Person, id: string): Any => p.sh(id), over = (k: string, v: Any): Any => ({ op: 'setOverrides', sheet: 't', keys: [k], v: [v] })
    type Two = [string, (a: Person) => Any, (b: Person) => Any]
    const no: Two[] = [
      ['a value; typed over', () => cells('s', { B2: { v: 'Ann' } }), () => cells('s', { B2: { v: 'Bob' } })],
      ['a value; cleared', () => cells('s', { B2: { v: 'Ann' } }), () => cells('s', { B2: null })],
      ['a value; the tab deleted', () => cells('s', { B2: { v: 'Ann' } }), () => ({ op: 'setSheet', id: 's' })],
      ['a value; the tab replaced', () => cells('s', { B9: { v: 'Ann' } }), () => old('s')],
      ['a row put in; the tab replaced', () => ({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: 1 }), () => old('s')],
      ['cells on two tabs; one of them deleted', () => [cells('s', { B9: { v: 'Ann' } }), cells('o', { B9: { v: 'Ann' } })], () => ({ op: 'setSheet', id: 'o' })],
      ['a tab put in; typed in', () => ({ op: 'setSheet', id: 'n', sheet: { id: 'n', name: 'New', kind: 'canvas', cells: {} } }), () => cells('n', { A1: { v: 'Bob' } })],
      ['a tab replaced; typed in', () => old('o'), () => cells('o', { C5: { v: 'Bob' } })],
      ['a tab replaced; replaced again', () => old('o'), () => old('o')],
      ['a tab replaced; deleted', () => old('o'), () => ({ op: 'setSheet', id: 'o' })],
      ['a dataset made a spreadsheet; typed in', (a) => convertToRange(a.store.doc, 't').patches, () => cells('t', { E9: { v: 'Bob' } })],
      ['a table on a sheet made cells of it; one typed over', (a) => convertToRange(a.store.doc, 'q').patches, () => cells('o', { B9: { v: 777 } })],
      ['a tab renamed; renamed', (a) => renameSheetPatches(a.store.doc, tab(a, 'o'), 'Ann'), (b) => renameSheetPatches(b.store.doc, tab(b, 'o'), 'Bob')],
      ['cells merged; others merged', () => ({ op: 'setSheetProps', sheet: 's', props: { merges: [{ r0: 1, c0: 1, r1: 2, c1: 2 }] } }), () => ({ op: 'setSheetProps', sheet: 's', props: { merges: [{ r0: 1, c0: 1, r1: 2, c1: 2 }, { r0: 5, c0: 1, r1: 6, c1: 2 }] } })],
      ['a column made wider; made narrower', () => ({ op: 'setCanvasSizes', sheet: 's', cols: { C: 300 } }), () => ({ op: 'setCanvasSizes', sheet: 's', cols: { C: 30 } })],
      ['a name defined; defined otherwise', (a) => ({ op: 'setDocProps', props: { names: { ...a.store.doc.names, tot: { ref: 'S!A1' } } } }), (b) => ({ op: 'setDocProps', props: { names: { ...b.store.doc.names, tot: { ref: 'S!A2' } } } })],
      ['a title; another', () => ({ op: 'setTitle', title: 'Ann' }), () => ({ op: 'setTitle', title: 'Bob' })],
      ['a row made higher; made lower', () => ({ op: 'setCanvasSizes', sheet: 's', rows: { 4: 90 } }), () => ({ op: 'setCanvasSizes', sheet: 's', rows: { 4: 15 } })],
      ['a theme; another', () => ({ op: 'setDocProps', props: { theme: { accent: 'Ann' } } }), () => ({ op: 'setDocProps', props: { theme: { accent: 'Bob' } } })],
      ['a column’s format; another', () => ({ op: 'setColumn', sheet: 't', col: 'm', patch: { format: '0.0' } }), () => ({ op: 'setColumn', sheet: 't', col: 'm', patch: { format: '0.00' } })],
      ['a measure; defined otherwise', () => ({ op: 'setMeasure', name: 'sum', measure: { name: 'sum', expr: 'Ann', grain: 't', additive: true } }), () => ({ op: 'setMeasure', name: 'sum', measure: { name: 'sum', expr: 'Bob', grain: 't', additive: true } })],
      ['a dashboard; changed', () => ({ op: 'setView', id: 'v', view: { id: 'v', name: 'Ann', tiles: [] } }), () => ({ op: 'setView', id: 'v', view: { id: 'v', name: 'Bob', tiles: [] } })],
      ['a correction in a dataset; corrected', () => over('k:2', { v: 'Ann' }), () => over('k:2', { v: 'Bob' })],
      ['a row put into a dataset; filled in', (a) => insertRowsAt(tab(a, 't'), 1, 1), (b) => ({ op: 'setCells', sheet: 't', col: 'k', rids: [b.sh('t').rids.flatMap(([x, n]: Any) => Array.from({ length: n }, (_, i) => x + i))[1]], v: ['Bob'] })],
      ['a column put into a dataset; filled in', () => ({ op: 'addColumn', sheet: 't', column: { id: 'w', name: 'W', type: 'text' }, data: { enc: 'raw', v: [null, null, null, null, null] } }), () => ({ op: 'setCells', sheet: 't', col: 'w', rids: [3], v: ['Bob'] })],
      ['a comment; answered', () => ({ op: 'setComment', sheet: 's', id: 'c', comment: { id: 'c', author: 'a', at: '2026-01-01T00:00:00Z', text: 'Ann' } }), (b) => ({ op: 'setComment', sheet: 's', id: 'c', comment: { ...tab(b, 's').comments[0], replies: [{ id: 'r', author: 'b', at: '2026-01-01T00:00:00Z', text: 'Bob' }] } })],
      ['the last tab moved to the front; moved to the middle', (a) => { const l = a.store.doc.sheets.map((x: Any) => x.id); return { op: 'reorderSheets', order: [l.at(-1), ...l.slice(0, -1)] } }, (b) => { const [x, ...l] = b.store.doc.sheets.map((x: Any) => x.id); return { op: 'reorderSheets', order: [...l.slice(0, 2), x, ...l.slice(2)] } }],
    ]
    const act = (x: Two): [Person[], string, string] => {
      const ps = ['ann', 'bob', 'cat'].map((n) => new Person(n, start())), [a, b] = ps; a.c(cells('s', { K9: { v: 'before' } })); swap(...ps); const zero = shown(a)
      a.c(copy(x[1](a))); swap(...ps); b.c(copy(x[2](b))); swap(...ps); a.refusedN = 0; return [ps, shown(b), zero]
    }
    for (const x of no) {
      let why: Any = null
      try {
        const [ps, was] = act(x), [a] = ps; a.store.undo(); const sent = a.out.length; swap(...ps)
        if (ps.some((p) => shown(p) !== was)) why = ps.map((p) => shown(p) === was ? 'as it was' : diff(was, shown(p))).join(' ')
        else if (sent || a.refusedN !== 1 || a.store.canRedo) why = { sent, said: a.refusedN, redo: a.store.canRedo }
      } catch (e) { why = String((e as Error).stack).slice(0, 400) }
      ok(!why, `Ann: ${x[0].replace('; ', '; Bob: ')}. Ann undoes: all of it stays, and that is said once`, why)
    }
    {
      const [a, b] = ['ann', 'bob'].map((n) => new Person(n, start())), put = (p: Person, v: string): void => { p.c(cells('s', { K3: { v } })); swap(a, b) }; put(a, 'Ann'); put(b, 'Bob'); put(a, 'Ann again'); a.store.undo(); swap(a, b); const one = a.sh('s').cells.K3?.v; a.store.undo(); swap(a, b)
      ok(one === 'Bob' && [a, b].every((p) => p.sh('s').cells.K3?.v === 'Bob') && a.refusedN === 1, 'Ann types, Bob over it, Ann over that; she undoes twice: what Bob wrote is back, and stays', [one, a.sh('s').cells.K3, a.refusedN])
    }
    // Of plain values and looks each cell is a thing of its own: Bob's stay, the others go back, and it is said how many stayed.
    const mine: Array<[...Two, (p: Person) => unknown, string]> = [
      ['three cells pasted; one typed over', () => cells('s', { B2: { v: 'A1' }, B3: { v: 'A2' }, C9: { f: '=B2' } }), () => cells('s', { B3: { v: 'Bob' } }), (p) => ['B2','B3','C9'].map((k) => p.sh('s').cells[k] ?? null), '[{"v":11,"bold":true},{"v":"Bob"},null]'],
      ['three cells pasted; the row of one deleted', () => cells('s', { B2: { v: 'A1' }, B5: { v: 'A2' } }), () => ({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -1 }), (p) => [p.sh('s').cells.B4?.v], '[41]'],
      ['two cells made bold; one coloured', (a) => cells('s', { B2: { ...tab(a, 's').cells.B2, italic: true }, B3: { ...tab(a, 's').cells.B3, italic: true } }), (b) => cells('s', { B3: { ...tab(b, 's').cells.B3, bg: '#ff0000' } }), (p) => ['B2','B3'].map((k) => p.sh('s').cells[k] ?? null), '[{"v":11,"bold":true},{"italic":true,"bg":"#ff0000"}]'],
      ['a value in a dataset; typed over', () => ({ op: 'setCells', sheet: 't', col: 'k', rids: [2, 3], v: ['A', 'B'] }), () => ({ op: 'setCells', sheet: 't', col: 'k', rids: [3], v: ['Bob'] }), (p) => { const d = p.sh('t').data.k; return d.idx.map((i: Any) => (i === null ? null : d.dict[i])) }, '["a","b","Bob",null,"b"]'],
      ['a value in a dataset; its row deleted', () => ({ op: 'setCells', sheet: 't', col: 'k', rids: [2, 3], v: ['A', 'B'] }), (b) => deleteRowsAt(tab(b, 't'), 1, 1), (p) => { const d = p.sh('t').data.k; return d.idx.map((i: Any) => (i === null ? null : d.dict[i])) }, '["a","c",null,"b"]'],
      ['a thousand cells pasted; one typed over', () => cells('x1', Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`A${i + 1}`, { v: `new ${i}` }]))), () => cells('x1', { A500: { v: 'Bob' } }), (p) => [Object.keys(p.sh('x1').cells).length, p.sh('x1').cells.A500.v], '[1,"Bob"]'],
    ]
    for (const x of mine) {
      let why: Any = null
      try {
        const ps = ['ann', 'bob', 'cat'].map((n) => { const d = start(); d.sheets.push({ id: 'x1', name: 'X1', kind: 'canvas', cells: {} }); return new Person(n, d) }), [a, b] = ps
        a.c(cells('o', { K9: { v: 'before' } })); swap(...ps); a.c(copy(x[1](a))); swap(...ps); b.c(copy(x[2](b))); swap(...ps); a.refusedN = a.kept = 0; a.keptLog.length = 0
        a.store.undo(); swap(...ps); const got = ps.map((p) => JSON.stringify(x[3](p))), said = [a.refusedN, JSON.stringify(a.keptLog)]
        a.store.redo(); swap(...ps); const on = ps.map((p) => shown(p)); a.store.undo(); a.store.undo(); swap(...ps)
        if (got.some((g) => g !== x[4]) || String(said) !== String([0, '[{"axis":"cell","count":1}]']) || new Set(on).size > 1 || ps.some((p) => p.sh('o').cells.K9 || JSON.stringify(x[3](p)) !== x[4])) why = [got, x[4], said, a.sh('o').cells.K9]
      } catch (e) { why = String((e as Error).stack).slice(0, 400) }
      ok(!why, `Ann: ${x[0].replace('; ', '; Bob: ')}. Ann undoes: his stays, the rest goes back, it is said once; redone and undone it is so again, and the step before goes too`, why)
    }
    {
      // …but not when the step moved cells about (Remove duplicates), and a refused step is off the list.
      const ps = ['ann', 'bob'].map((n) => new Person(n, start())), [a, b] = ps; a.c(cells('s', { K1: { v: 'first' } })); a.c({ ...cells('s', { K2: { v: 'x' }, K3: { v: 'y' } }), whole: true }); swap(...ps); b.c(cells('s', { K3: { v: 'Bob' } })); swap(...ps); a.refusedN = 0
      a.store.undo(); const one = [a.refusedN, a.store.canUndo, a.store.canRedo, a.sh('s').cells.K2?.v]; a.store.undo(); const two = [a.refusedN, a.sh('s').cells.K1 ?? null, a.store.canUndo, a.store.canRedo]; a.store.redo(); swap(...ps)
      ok(JSON.stringify([one, two]) === JSON.stringify([[1, true, false, 'x'], [1, null, false, true]]) && ps.every((p) => p.sh('s').cells.K1.v === 'first' && p.sh('s').cells.K3.v === 'Bob') && !a.store.canRedo, 'a step that is refused is off the list: the next Ctrl+Z takes back the one before it, and redo makes that again', [one, two])
    }
    // …and these are nobody's way: Ann's step goes, Bob's stays.
    const yes: Array<[...Two, (p: Person) => boolean]> = [
      ['a value; the cell coloured', () => cells('s', { B4: { v: 'Ann' } }), (b) => cells('s', { B4: { ...tab(b, 's').cells.B4, bg: '#ff0000' } }), (p) => p.sh('s').cells.B4.v === 31 && p.sh('s').cells.B4.bg === '#ff0000'],
      ['a cell coloured; typed in', (a) => cells('s', { B2: { ...tab(a, 's').cells.B2, bg: '#ff0000' } }), (b) => cells('s', { B2: { ...tab(b, 's').cells.B2, v: 'Bob' } }), (p) => p.sh('s').cells.B2.v === 'Bob' && !p.sh('s').cells.B2.bg],
      ['a value; the next cell', () => cells('s', { B2: { v: 'Ann' } }), () => cells('s', { B3: { v: 'Bob' } }), (p) => p.sh('s').cells.B2.v === 11 && p.sh('s').cells.B3.v === 'Bob'],
      ['a value; a row put in above', () => cells('s', { B3: { v: 'Ann' } }), () => ({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }), (p) => p.sh('s').cells.B4?.v !== 'Ann'],
      ['a formula; the tab it reads renamed', () => cells('s', { B2: { f: '=O!B4' } }), (b) => renameSheetPatches(b.store.doc, tab(b, 'o'), 'Other'), (p) => p.sh('s').cells.B2.v === 11 && !p.sh('s').cells.B2.f],
      ['a row deleted; the next one filled', () => ({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: -1 }), () => cells('s', { B3: { v: 'Bob' } }), (p) => p.sh('s').cells.B4?.v === 'Bob' && p.sh('s').cells.B3 === undefined],
      ['a tab deleted; another typed in', () => ({ op: 'setSheet', id: 's' }), () => cells('o', { B4: { v: 'Bob' } }), (p) => p.sh('s')?.cells.B2.v === 11 && p.sh('o').cells.B4.v === 'Bob'],
      ['a tab renamed; typed in', (a) => renameSheetPatches(a.store.doc, tab(a, 'o'), 'Ann'), () => cells('o', { B4: { v: 'Bob' } }), (p) => p.sh('o').name === 'O' && p.sh('s').cells.G2.f === '=O!A1+T!B2'],
      ['a tab renamed; one that names it deleted', (a) => renameSheetPatches(a.store.doc, tab(a, 'o'), 'Ann'), () => ({ op: 'setSheet', id: 's' }), (p) => p.sh('o').name === 'O'],
      ['one name defined; another', (a) => ({ op: 'setDocProps', props: { names: { ...a.store.doc.names, ann: { ref: 'S!A1' } } } }), (b) => ({ op: 'setDocProps', props: { names: { ...b.store.doc.names, bob: { ref: 'S!A2' } } } }), (p) => !p.store.doc.names.ann && !!p.store.doc.names.bob],
      ['rows hidden; typed in', () => ({ op: 'hideLines', sheet: 's', axis: 'row', hide: [[2, 2]] }), () => cells('s', { B3: { v: 'Bob' } }), (p) => !p.sh('s').rowOutline && p.sh('s').cells.B3.v === 'Bob'],
    ]
    for (const x of yes) {
      let why: Any = null
      try { const [ps] = act(x as unknown as Two), [a] = ps; a.store.undo(); swap(...ps); if (a.refusedN || ps.some((p) => !x[3](p) || shown(p) !== shown(a))) why = [a.refusedN, ps.map((p) => x[3](p)), a.sh('s')?.cells] } catch (e) { why = String((e as Error).stack).slice(0, 400) }
      ok(!why, `Ann: ${x[0].replace('; ', '; Bob: ')}. Ann undoes: hers is gone and Bob's is there`, why)
    }
    // Redo is held to the same: a delete made again does not take what a colleague wrote after it was undone.
    for (const [what, del, write, stays] of [['a row', { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -1 }, cells('s', { B2: { v: 'Bob' } }), 'kept'], ['a tab', { op: 'setSheet', id: 's' }, cells('s', { B2: { v: 'Bob' } }), 'refused'], ['a dataset’s row', 'row', { op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['Bob'] }, 'refused'], ['a dataset’s column', 'col', { op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['Bob'] }, 'refused'], ['a dataset', { op: 'setSheet', id: 't' }, { op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['Bob'] }, 'refused']] as Array<[string, Any, Any, string]>) for (const when of ['after', 'before']) {
      const ps = ['ann', 'bob'].map((n) => new Person(n, start())), [a, b] = ps; let why: Any = null
      try {
        a.c(cells('o', { K9: { v: 'before' } })); swap(...ps); if (when === 'before') { b.c(copy(write)); swap(...ps) }
        a.c(del === 'row' ? deleteRowsAt(tab(a, 't'), 1, 1) : del === 'col' ? deleteColumn(tab(a, 't'), 'k') : copy(del)); const gone = shown(a); a.store.undo(); swap(...ps); if (when === 'after') { b.c(copy(write)); swap(...ps) }
        const was = shown(b); a.refusedN = a.kept = 0; a.store.redo(); swap(...ps)
        const want = when === 'after' ? was : gone, said = [a.refusedN, a.kept], should = when === 'before' ? [0, 0] : stays === 'kept' ? [0, 1] : [1, 0]
        if (ps.some((p) => shown(p) !== want) || String(said) !== String(should)) why = [said, diff(shown(a), want)]
      } catch (e) { why = String((e as Error).stack).slice(0, 300) }
      ok(!why, `${what} deleted, brought back, and deleted by redo; a colleague has written in it ${when === 'after' ? 'in between: it stays, and that is said' : 'long before: it is deleted again'}`, why)
    }
    // After a refusal the steps before it are undone as ever, and one that needs what was refused is refused too.
    {
      const [ps] = act(no.find((x) => x[0] === 'a tab replaced; typed in')!), [a] = ps; a.store.undo(); a.refusedN = 0; a.store.undo(); swap(...ps)
      ok(!a.refusedN && ps.every((p) => p.sh('s').cells.K9 === undefined && p.sh('o').cells.C5.v === 'Bob'), 'after a refusal, the step before it (on another tab) is undone', [a.refusedN, a.sh('s').cells.K9])
    }
    {
      const ps = ['ann', 'bob'].map((n) => new Person(n, start())), [a, b] = ps; a.c(cells('o', { B4: { v: 'Ann' } })); a.c(old('o')); swap(...ps); b.c(cells('o', { C5: { v: 'Bob' } })); swap(...ps); const was = shown(b); a.refusedN = 0; a.store.undo(); a.store.undo(); swap(...ps)
      ok(a.refusedN === 2 && ps.every((p) => shown(p) === was), 'typed in, then replaced, and that is refused: the typing is of the version before, and is refused too', a.refusedN)
    }
    {
      const [a] = [new Person('ann', start())], zero = shown(a); a.sync.apply(a.store.doc, [{ a: 'bob', s: 1, l: 1, op: 'set', k: 'title', v: 't' }]); a.c(cells('o', { B4: { v: 'Ann' } })); a.c(old('o')); a.c(cells('o', { B4: { v: 'again' } })); a.refusedN = 0; for (let i = 0; i < 3; i++) a.store.undo(); const back = shown(a); for (let i = 0; i < 3; i++) a.store.redo(); const on = a.sh('o').cells.B4.v; for (let i = 0; i < 3; i++) a.store.undo()
      ok(!a.refusedN && back === zero && shown(a) === zero && on === 'again', 'typed in, replaced, typed in, all undone, redone and undone, with a colleague there who does nothing: whole', [a.refusedN, diff(zero, shown(a))])
    }
  }
  for (const [key, v] of [['protectedRanges', [{ id: 'x', ref: 'B4:C6' }]], ['merges', [{ r0: 3, r1: 5, c0: 1, c1: 2 }]]] as Array<[string, Any]>) {
    // An older version of a tab has what it had, and nothing of the one before.
    const [a, b] = people(2), old = copy(a.sh()); a.c({ op: 'setSheetProps', sheet: 's', props: { [key]: v } }); a.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 3, count: -2 }); a.c({ op: 'setSheet', id: 's', sheet: old }); b.hear(a.mail())
    const now = [a, b].map((p) => p.sh()[key]); a.store.undo(); a.store.undo(); b.hear(a.mail())
    ok(now.every((x) => x === undefined) && [a, b].every((p) => canon(p.sh()[key]) === canon(v)), `${key} put in and rows of it deleted, then the tab as it was before: there are none; and undone, they are whole`, [now, a.sh()[key]])
  }
  {
    // One person makes a dataset a spreadsheet, and takes that back: what named it names it again, and what it said it says.
    const { convertToRange } = await import('../dash/src/tableize.ts') as Any
    const start = (t: Any): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { n: { ref: 'Costs!$B$2:$B$3' }, m: { ref: 'Q!$A$1' } }, sheets: [{ id: 'q', name: 'Q', kind: 'canvas', cells: { A1: { f: '=SUM(Costs!B2:B3)' }, A2: { f: '=SUM(Costs[M])' }, A3: { v: 7 }, A4: { v: 8 } } },
      { id: 't', name: 'Costs', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c', 'd'] }, m: { enc: 'raw', v: [1, 2, 3, 4] } }, ...t }] })
    for (const [what, t] of [['a dataset', {}], ['a table on a sheet', { placed: { on: 'q', r: 5, c: 2 } }], ['a dataset with formulas in single cells', { cells: { 'm:2': { f: '=Q!A3+1' }, 'm:3': { f: '=Costs!B1*2' }, 'k:1': { v: 'x', bold: true } } }]] as Array<[string, Any]>)
      for (const [when, pre] of [['', null], [', after a row that it names was deleted', { op: 'shiftCanvas', sheet: 'q', axis: 'row', at: 2, count: -1 }], [', after a row was put in above', { op: 'shiftCanvas', sheet: 'q', axis: 'row', at: 0, count: 1 }]] as Array<[string, Any]>) {
        const [a, b] = ['ann', 'bob'].map((n) => new Person(n, start(copy(t)))), said: string[] = [], look = (name: string, want: string): void => { b.hear(a.mail()); for (const p of [a, b]) if (shown(p) !== want) said.push(`${name}, ${p.name}: ${diff(shown(p), want)}`) }
        b.c({ op: 'setTitle', title: 'Bob' }); a.hear(b.mail()); const first = shown(a); if (pre) a.c(pre); const before = shown(a); a.c(convertToRange(a.store.doc, 't').patches); const after = shown(a)
        look('made', after); a.store.undo(); look('undone', before); a.store.redo(); look('redone', after); a.store.undo(); look('undone again', before); if (pre) { a.store.undo(); look('all undone', first) }
        ok(!said.length && !a.refusedN, `${what} made a spreadsheet${when}; undone, redone and all undone: each time what it was, for both`, said.join('\n'))
      }
  }
  {
    // What somebody types means the tab that is called that now, or none: never one that was called that once.
    const { cellKey, recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts') as Any, value = (p: Person, id: string, k: string): Any => { const v = recalcWorkbook(workbookSources(p.store.doc)).get(id)?.values.get(cellKey(Number(k[1]) - 1, k.charCodeAt(0) - 65)); return v?.code ?? v }
    const both = (ps: Person[], id: string, k: string): string => { const l = ps.map((p) => `${f(p, id, k)} ${value(p, id, k)}`); return new Set(l).size === 1 ? l[0] : l.join(' / ') }, tab = (id: string, v: number): Any => ({ op: 'setSheet', id, sheet: { id, name: 'O', kind: 'canvas', cells: { B2: { v } } } })
    const type = (k: string): Any => ({ op: 'setCanvasCells', sheet: 'x', cells: { [k]: { f: '=O!B2' } } })
    for (const [what, away] of [['has another name', (p: Person) => renameSheetPatches(p.store.doc, p.sh('o'), 'O 2025')], ['is deleted', () => ({ op: 'setSheet', id: 'o' })]] as Array<[string, (p: Person) => Any]>) {
      const [a, b] = people(2); a.c(away(a)); b.hear(a.mail()); const n: string[] = []
      a.c(type('A1')); b.hear(a.mail()); n.push(both([a, b], 'x', 'A1'))
      a.c({ op: 'setSheet', id: 'y', sheet: { id: 'y', name: 'Y', kind: 'canvas', cells: { A1: { f: '=O!B2+1' } } } }); b.hear(a.mail()); n.push(both([a, b], 'y', 'A1'))
      a.c(tab('n', 100)); a.c({ op: 'setCanvasCells', sheet: 'x', cells: { C9: { v: 1 } } }); b.hear(a.mail()); n.push(both([a, b], 'x', 'A1'), both([a, b], 'y', 'A1'))
      ok(JSON.stringify(n) === JSON.stringify(['=O!B2 #REF!', '=O!B2+1 #REF!', '=O!B2 100', '=O!B2+1 101']), `a tab ${what}; its old name typed, and in a tab brought in: #REF!, as typed; then there is a tab of that name: it is meant`, n)
      const [c, d] = people(2); c.c(type('A1')); c.c(away(c)); c.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: null } }); c.store.undo(); c.store.undo(); c.store.undo(); c.store.redo(); c.store.redo(); c.store.redo(); c.store.undo(); d.hear(c.mail())
      ok(both([c, d], 'x', 'A1') === (what === 'is deleted' ? '=#REF! #REF!' : "='O 2025'!B2 1") && !c.refusedN, '…but an undo step means the tab it was about', [both([c, d], 'x', 'A1'), c.refusedN])
      const [g, h] = people(2), was = copy(g.sh('s')); g.c(away(g)); g.c({ op: 'setSheet', id: 's', sheet: was }); h.hear(g.mail())
      ok(both([g, h], 's', 'A2') === (what === 'is deleted' ? '=#REF! #REF!' : "='O 2025'!B3 10"), '…and so does an older version of a tab that is here', both([g, h], 's', 'A2'))
    }
  }
  {
    // A rule of a cell that reads another tab goes with it like a formula, for everybody and in every way to catch up.
    const [a, b] = people(2), rule = (p: Person): Any => p.sh('s').validations?.map((v: Any) => v.rule.formula).join(' '), n: string[] = []
    const say = (): void => { swap(a, b); const c = new Person('cat', page()); c.merge(a); const l = [a, b, a.reopen('new'), c].map(rule); n.push(new Set(l).size === 1 ? l[0] : l.join(' / ')) }
    a.c({ op: 'setSheetProps', sheet: 's', props: { validations: [{ ref: 'A2:A6', rule: { kind: 'custom', formula: '=A2>O!B3' } }] } }); say()
    a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 1 }); say(); a.c(renameSheetPatches(a.store.doc, a.sh('o'), 'P')); b.c({ op: 'setSheetProps', sheet: 's', props: { validations: [...b.sh('s').validations, { ref: 'C1', rule: { kind: 'custom', formula: '=C1>1' } }] } }); say()
    b.c({ op: 'setSheet', id: 'o' }); say(); b.store.undo(); say(); a.store.undo(); say()
    ok(JSON.stringify(n) === JSON.stringify(['=A2>O!B3', '=A2>O!B4', '=A2>P!B4 =C1>1', '=A2>#REF! =C1>1', '=A2>P!B4 =C1>1', '=A2>O!B4 =C1>1']) && !a.refusedN, 'a rule that reads another tab: rows put in there, the tab renamed while a colleague adds a rule, deleted, back, and the name undone', n)
    const x = new Store(page()); x.commit({ op: 'setSheetProps', sheet: 's', props: { validations: [{ ref: 'A2', rule: { kind: 'custom', formula: '=A2>O!B3' } }] } }); x.commit(renameSheetPatches(x.doc, x.doc.sheets[1], 'P')); const f1 = x.doc.sheets[0].validations[0].rule.formula; x.undo()
    ok(f1 === '=A2>P!B3' && x.doc.sheets[0].validations[0].rule.formula === '=A2>O!B3', '…and in a workbook by itself', f1)
  }
  {
    // What a file says of its formulas may be looked through a piece at a time. Whoever changes something in between has all of it.
    const { Copy, COLLAB } = await import('./lib/dash-bus.ts') as Any, cells: Any = {}; for (let i = 1; i <= 400; i++) cells[`A${i}`] = { f: `=SUM(O!A${i}:C${i})` }
    const d = { ...page(), collab: { ...COLLAB }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }, { id: 'o', name: 'O', kind: 'canvas', cells: { A1: { v: 1 } } }] }, a = new Copy('ann', d); a.store.commit({ op: 'shiftCanvas', sheet: 'o', axis: 'col', at: 2, count: -1 })
    const file = a.save(), all = JSON.stringify(a.ses.state.lost), got: string[] = []
    for (const n of [0, 1, 3, 99]) { const p = new Copy('p', copy(file)); let more = true; for (let i = 0; i < n && more; i++) more = p.ses.state.readSome(-1); got.push(`${more} ${JSON.stringify(p.ses.state.lost) === all}`); p.shut() }
    ok(JSON.stringify(got) === JSON.stringify(['true true', 'true true', 'true true', 'false true']), 'what a file says of its formulas, read in pieces, is the same', got)
    const x = copy(file); x.sheets[0].cells.A70 = { f: '=SUM(O!A70:B70)+1' }; const p = new Copy('p', x); p.ses.state.readSome(-1); p.store.commit({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 1 })
    ok(Object.keys(p.ses.state.lost['s\u001fs']).length === 336 && p.store.doc.sheets[0].cells.A70.f === '=SUM(O!A71:B71)+1', '…and where a script has written, the text stands, with those saved beside it', Object.keys(p.ses.state.lost['s\u001fs']).length); a.shut(); p.shut()
  }
  {
    // Rules that a reviewer switched off and no test noticed (scripts/switch-dash-sync.mjs).
    const cell = (sheet: string, k: string, x: string): Any => ({ op: 'setCanvasCells', sheet, cells: { [k]: { f: x } } }), row = (sheet: string, at: number, count: number): Any => ({ op: 'shiftCanvas', sheet, axis: 'row', at, count })
    {
      const [a, b, c] = people(); b.c(cell('x', 'A1', '=Costs!B2')); a.c(renameSheetPatches(a.store.doc, a.sh('o'), 'Costs')); swap(a, b, c); a.c({ op: 'setCanvasCells', sheet: 'x', cells: { C1: { v: 1 } } }); swap(a, b, c); c.c(row('o', 0, 1)); swap(a, b, c)
      all([a, b, c], 'x', 'A1', '=Costs!B3', 'a name typed at the moment a tab gets it: the next edit of somebody ties the two, and the formula goes with its cell')
    }
    {
      const [a, b] = people(2); a.c(row('o', 3, -2)); b.hear(a.mail()); b.c(cell('s', 'A1', '=O!B2+1')); a.hear(b.mail()); a.store.undo(); b.hear(a.mail())
      all([a, b], 's', 'A1', '=O!B2+1', 'rows of a total deleted, the total written anew by a colleague, the rows brought back: what the colleague wrote stands')
    }
    {
      const [a, b] = people(2); a.c(cell('x', 'A1', '=SUM(O!B5:B2)')); a.c(row('o', 1, -1)); swap(a, b); const cut = [f(a, 'x', 'A1'), f(b, 'x', 'A1')]; a.store.undo(); swap(a, b)
      ok(cut.every((x) => x === '=SUM(O!B4:B2)') && [a, b].every((p) => f(p, 'x', 'A1') === '=SUM(O!B5:B2)'), 'a range written from its far end keeps the way it was written, cut short and whole', cut)
    }
    {
      const [a, b] = people(2); let threw = false; try { a.c([{ op: 'setCanvasCells', sheet: 'x', cells: { A1: { v: 'lost' } } }, { op: 'setCanvasCells', sheet: 'x', cells: { A3: { get v() { throw new Error('unreadable') } } } }]) } catch { threw = true }
      a.mail(); a.c({ op: 'setCanvasCells', sheet: 'x', cells: { A2: { v: 'next' } } }); b.hear(a.mail()); ok(threw && b.sh('x').cells.A2?.v === 'next' && !b.sync.gappedActors.length, 'a commit that fails uses up no number: nobody waits for an edit that was never made', [threw, b.sync.gappedActors])
    }
  }
  {
    // (found by the random runs) names, at the moment a step is taken back
    const [a, b] = people(2), col: Any = { op: 'shiftCanvas', sheet: 's', axis: 'col', at: 0, count: 1 }; a.c(renameSheetPatches(a.store.doc, a.sh('s'), 'N')); swap(a, b); b.c(col); swap(a, b); a.store.undo(); swap(a, b); const one = [a, b].map((p) => f(p, 'o', 'A1')); a.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { v: 1 } } }); swap(a, b); b.store.undo(); swap(a, b)
    ok(one.every((x) => x === '=S!D3') && [a, b].every((p) => f(p, 'o', 'A1') === '=S!C3' && !p.refusedN), 'a tab renamed, a column put in there by a colleague, the name undone: the formulas still know the tab', [one, f(b, 'o', 'A1')])
    const [c, d] = people(2); c.c({ op: 'setCanvasCells', sheet: 's', cells: { E8: { f: '=S!A3' } } }); swap(c, d); c.c({ op: 'setSheet', id: 's', sheet: { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'other' } } } }); swap(c, d); c.store.undo(); d.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { v: 1 } } }); d.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { v: 2 } } }); d.c(renameSheetPatches(d.store.doc, d.sh('s'), 'N')); swap(c, d)
    all([c, d], 's', 'E8', '=N!A3', 'a tab replaced and brought back, and renamed by a colleague at that moment: its formulas say the new name')
    const [k, l] = people(2); k.c({ op: 'setCanvasCells', sheet: 'o', cells: { C1: { f: '=S!C3&X!A1' } } }); swap(k, l); l.c(renameSheetPatches(l.store.doc, l.sh('x'), 'N')); k.c(renameSheetPatches(k.store.doc, k.sh('s'), 'N')); swap(k, l); const both2 = f(k, 'o', 'C1'); k.store.undo(); swap(k, l); const back = [k, l].map((p) => f(p, 'o', 'C1')); l.c({ op: 'shiftCanvas', sheet: 'x', axis: 'row', at: 0, count: 1 }); swap(k, l)
    ok(both2 === "=N!C3&'N (2)'!A1" && back.every((x) => x === '=S!C3&N!A1') && [k, l].every((p) => f(p, 'o', 'C1') === '=S!C3&N!A2' && !Object.keys(p.sync.lost).length), 'two tabs called the same at one moment, and one of them takes that back: the formulas know both, and none says “(2)”', [both2, back, f(k, 'o', 'C1'), k.sync.lost])
    const [g, h] = people(2); g.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { f: '=N!B3' } } }); h.c([...renameSheetPatches(h.store.doc, h.sh('o'), 'N')]); h.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 2 }); swap(g, h)
    all([g, h], 'x', 'A1', '=N!B3', 'a name typed that a tab gets at that moment, and rows put in there: the text stands for both')
  }
  {
    // Two tabs given one name at the same moment: the one that had it first has it, the other is "(2)", for everybody.
    const tabs = (ps: Person[]): string[] => ps.map((p) => p.store.doc.sheets.map((s: Any) => `${s.id}:${s.name}`).sort().join(' ')), one = (l: string[], want: string): boolean => l.every((x) => x === want)
    const [a, b, c] = people(); c.c({ op: 'setCanvasCells', sheet: 'x', cells: { B1: { f: '=O!B2' }, B2: { f: '=S!C3' } } }); swap(a, b, c)
    b.c({ op: 'setCanvasCells', sheet: 'x', cells: { Z9: { v: 1 } } }); a.c(renameSheetPatches(a.store.doc, a.sh('o'), 'Report')); b.c(renameSheetPatches(b.store.doc, b.sh('s'), 'report')); swap(a, b, c)
    ok(one(tabs([a, b, c]), 'o:Report s:report (2) x:X') && [a, b, c].every((p) => f(p, 'x', 'B1') === '=Report!B2' && f(p, 'x', 'B2') === "='report (2)'!C3"), 'two tabs renamed “Report” at once: the second is “report (2)” in its tab and in every formula', [tabs([a, b, c]), f(a, 'x', 'B2')])
    c.c({ op: 'reorderSheets', order: ['x', 's', 'o'] }); swap(a, b, c); ok(one(tabs([a, b, c]), 'o:Report s:report (2) x:X'), '…moving the tabs changes no name', tabs([a, b, c]))
    const d = new Person('dan', page()); d.merge(a); const e = c.reopen('cat2'); ok(one(tabs([d, e]), 'o:Report s:report (2) x:X') && f(d, 'x', 'B2') === "='report (2)'!C3", '…nor does joining by snapshot or opening the file', tabs([d, e]))
    a.c({ op: 'setSheet', id: 'o' }); swap(a, b, c); const alone = tabs([a, b, c]); a.store.undo(); swap(a, b, c)
    ok(one(alone, 's:report x:X') && one(tabs([a, b, c]), 'o:Report s:report (2) x:X'), '…the first one deleted, the other has the name it was given; undone, all is as before', [alone, tabs([a, b, c])])
    c.c(renameSheetPatches(c.store.doc, c.sh('o'), 'Costs')); swap(a, b, c); ok(one(tabs([a, b, c]), 'o:Costs s:report x:X') && f(b, 'x', 'B2') === '=report!C3', '…the first one renamed: the same', tabs([a, b, c]))
    const two = page(); two.sheets[1].name = 'S'; two.sheets[2].cells.A1 = { f: '=S!B2' }; const h = new Person('ann', two); ok(tabs([h])[0] === 'o:S s:S (2) x:X' && f(h, 'x', 'A1') === "='S (2)'!B2", 'a file made by hand with two tabs of one name: names of their own, and its formulas read the tab they read before', [tabs([h]), f(h, 'x', 'A1')])
  }
  {
    // Filled down, 20,000 formulas lose the same column: a few short entries in the file, and quick to read.
    const N = 20_000, big = page(); big.sheets[0].cells = Object.fromEntries(Array.from({ length: N }, (_, i) => [`A${i + 1}`, { f: `=SUM(O!A${i + 1}:C${i + 1})+O!$C$1` }]))
    const a = new Person('ann', big); a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'col', at: 2, count: -1 })
    const doc = copy(a.store.doc), state = copy(a.sync.toJSON()), refs = doc.refs = copy(a.sync.refs(a.store.doc, true)); delete state.lost
    const t = performance.now(), b = new Person('bob', doc, state); a.store.undo(); b.hear(a.mail()); const ms = performance.now() - t
    ok(b.sh('s').cells.A17777.f === '=SUM(O!A17777:C17777)+O!$C$1' && Object.keys(b.sh('s').cells).length === N && canon(b.sh('s').cells) === canon(a.sh('s').cells), 'a column that 20,000 formulas read is deleted, the file opened by somebody else, and the column is back: every formula is whole', b.sh('s').cells.A17777)
    ok(JSON.stringify(refs).length < 60_000 && ms < 8000, 'what the file says of them is short, and read in no time', [JSON.stringify(refs).length, Math.round(ms)])
    a.store.redo(); const d2 = copy(a.store.doc); d2.refs = copy(a.sync.refs(a.store.doc, true)); d2.sheets[0].cells.A5 = { f: '=1+1' };
    const s2 = copy(a.sync.toJSON()); delete s2.lost; const c = new Person('cat', d2, s2); a.mail(); a.store.undo(); c.hear(a.mail())
    ok(c.sh('s').cells.A5.f === '=1+1' && c.sh('s').cells.A9000.f === a.sh('s').cells.A9000.f, 'and one of them written over by a script: that one says what it was given, the others are whole', [c.sh('s').cells.A5, c.sh('s').cells.A9000])
  }
  {
    const [a] = people(1), take = a.sync.takeEffect; failed.length = 0
    a.sync.takeEffect = function (d: Any, o: Any, r: Any) { if (o.k === 'boom') throw new Error('a fault of ours'); return take.call(this, d, o, r) }
    a.hear([{ a: 'bob', s: 1, l: 1, op: 'set', k: 'boom', v: 1 }, { a: 'bob', s: 2, l: 2, op: 'cvc', sh: 's', keys: ['D4'], v: [{ v: 'after' }], m: [1] }])
    ok(a.sh('s').cells.D4?.v === 'after' && failed.length === 1, 'an edit that this copy fails to make takes none of the others along', failed); failed.length = 0
  }
  {
    // A formula about a tab that is not there yet.
    const [a, b, c] = people(), at = (ps: Person[]): Any[] => ps.map((p) => f(p, 'x', 'A1')), put = (p: Person): void => p.c({ op: 'setSheet', id: 'n', sheet: { id: 'n', name: 'Costs', kind: 'canvas', cells: { B2: { v: 7 }, B3: { v: 8 } } } })
    a.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { f: '=SUM(Costs!B2:B3)' } } }); swap(a, b, c)
    put(a); a.c({ op: 'shiftCanvas', sheet: 'n', axis: 'row', at: 0, count: 1 }); a.c(renameSheetPatches(a.store.doc, a.sh('n'), 'Spend')); swap(a, b, c)
    ok(at([a, b, c]).every((x) => x === '=SUM(Spend!B3:B4)'), 'typed, then the tab is made, gets a row and another name: the formula goes along', at([a, b, c]))
    a.store.undo(); a.store.undo(); swap(a, b, c); ok(at([a, b, c]).every((x) => x === '=SUM(Costs!B2:B3)'), '…and back', at([a, b, c]))
    { const [p] = people(1); p.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { f: '=Costs!B2' } } }); p.c(renameSheetPatches(p.store.doc, p.sh('o'), 'Costs')); p.c(renameSheetPatches(p.store.doc, p.sh('o'), 'Spend')); const on = f(p, 'x', 'A1'); p.store.undo(); p.store.undo()
      ok(on === '=Spend!B2' && f(p, 'x', 'A1') === '=Costs!B2', 'typed, a tab gets that name and then another, and both undone: it names no tab again', [on, f(p, 'x', 'A1')]) }
    const [d, e, g] = people(); d.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { f: '=Costs!B2' } } })
    put(e); e.c({ op: 'shiftCanvas', sheet: 'n', axis: 'row', at: 0, count: 1 }); e.c(renameSheetPatches(e.store.doc, e.sh('n'), 'Spend')); swap(d, e, g)
    ok(new Set(at([d, e, g])).size === 1, 'typed while a colleague makes that tab, puts in a row and renames it: the same for everybody', at([d, e, g]))
    g.c(renameSheetPatches(g.store.doc, g.sh('n'), 'Costs')); swap(d, e, g); e.c({ op: 'shiftCanvas', sheet: 'n', axis: 'row', at: 0, count: 2 }); swap(d, e, g)
    ok(at([d, e, g]).every((x) => x === '=Costs!B4'), '…the tab has that name again and gets two rows: it goes along for everybody', at([d, e, g]))
  }
  {
    const [a, b, c] = people(), last = 'B1048576'
    b.c({ op: 'setCanvasCells', sheet: 'o', cells: { [last]: { v: 'the last row' } } }); a.c({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 1 }); swap(a, b, c)
    const gone = [a, b, c].every((p) => !Object.values(p.sh('o').cells).some((x: Any) => x?.v === 'the last row'))
    a.store.undo(); swap(a, b, c)
    ok(gone && [a, b, c].every((p) => p.sh('o').cells[last]?.v === 'the last row'), 'text in the very last row, pushed off by a colleague’s new row, is back when that is undone', [gone, ...[a, b, c].map((p) => p.sh('o').cells[last])])
  }
  {
    const [a, b, c] = people(), ids = (p: Person): string => p.store.doc.sheets.map((x: Any) => x.id).join('')
    for (const id of ['1', '2', '3']) a.c({ op: 'setSheet', id, sheet: { id, name: `N${id}`, kind: 'canvas', cells: {} } })
    const was = ids(a)
    a.c({ op: 'setSheet', id: '1' }); a.c({ op: 'reorderSheets', order: ['3', 's', 'o', 'x', '2'] }); a.c({ op: 'reorderSheets', order: ['3', '2', 's', 'o', 'x'] })
    a.store.undo(); a.store.undo(); a.store.undo(); swap(a, b, c)
    ok([a, b, c].every((p) => ids(p) === was), 'a tab deleted, others moved, and all of it undone: the tabs are in their order for everybody', [was, ...[a, b, c].map(ids)])
  }
}

console.log('\nDeleted before the workbook is shared, and undone when a colleague is there')
{
  const { convertToRange } = await import('../dash/src/tableize.ts') as Any
  const cut: Any = { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -1 }, drop: Any = { op: 'setSheet', id: 'p' }, typed: Any = { op: 'setCanvasCells', sheet: 's', cells: { A2: { v: 'TYPED' } } }
  const start = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { n: { ref: 'S!$A$2:$A$3' } }, collab: { ...COLLAB, on: false }, sheets: [
    { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 }, A2: { v: 'text', bold: true }, A3: { v: 3 }, A4: { f: '=SUM(A1:A3)' }, B1: { f: '=P!A1' }, B2: { f: '=P!A2+A3' }, C9: { f: '=T!M2' } }, rows: { 2: 44 } },
    { id: 'p', name: 'P', kind: 'canvas', cells: { A1: { v: 'x' }, A2: { f: '=S!A2' }, A3: { f: '=SUM(S!A1:A2)' } } }, { id: 'q', name: 'Q', kind: 'canvas', cells: { A1: { v: 5 } } },
    { id: 't', name: 'T', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c', 'd'] }, m: { enc: 'raw', v: [1, 2, 3, 4] } } }] })
  const say = (w: Any): string => { const d = copy(w.store.doc); return canon([d.names, d.sheets.filter((x: Any) => x.id !== 'q').map((x: Any) => { const { lines: _l, nextRid: _n, ...r } = x; return r })]) }
  const all: Array<[string, Any[], boolean]> = [['a row', [cut], true], ['a tab', [drop], true], ['a row, then a tab that names it', [cut, drop], true], ['a tab, then a row that names it', [drop, cut], true], ['a row that was typed in', [typed, cut], true],
    ['a row, then its tab replaced', [cut, { op: 'setSheet', id: 's', sheet: { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'other' } } } }], false], ['a dataset made a spreadsheet', [convertToRange(start(), 't').patches], false]]
  for (const [name, steps, whole] of all) for (const again of [false, true]) {
    const a = new Copy('ann', start()), was = say(a); for (const x of steps) a.store.commit(copy(x)); a.store.doc.collab.on = true; a.ses.keepBack(); a.ses.enableSharing()
    const b = new Copy('bob', a.save({ edits: false })); if (again) a.ch.box.length = b.ch.box.length = 0; b.store.commit({ op: 'setCanvasCells', sheet: 'q', cells: { D4: { v: 'Bob' } } }) // (`again`: Ann's window takes over Bob's version, as after a reconnect)
    if (again) { a.ch.box.length = 0; const x = b.ses.snapshot(); a.ses.applySnapshot(copy(x.doc), copy(x.state)) } else pump([a, b])
    const before = say(a); for (const _ of steps) a.store.undo(); pump([a, b]); const x = a.ses.snapshot(); b.ses.applySnapshot(copy(x.doc), copy(x.state))
    const back = whole || !again; ok(say(a) === (back ? was : before) && say(b) === say(a) && a.notes.length === (back ? 0 : steps.length), `${name}${again ? ', and Ann’s window has joined anew' : ''}: ${back ? 'all of it is back for both' : 'it is not undone, and that is said'}`, [a.notes, diff(say(a), back ? was : before)]); a.shut(); b.shut()
  }
}

console.log('\nWhat was deleted before the workbook was shared goes out with nothing but its own undo')
{
  const start = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB, on: false }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 }, A2: { v: 'SECRET', bold: true }, B2: { f: '=LEN("SECRET")' }, A3: { v: 3 } }, rows: { 2: 77.125 } }, { id: 'q', name: 'Q', kind: 'canvas', cells: {} }] })
  const row: Any = { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -1 }, col: Any = { op: 'shiftCanvas', sheet: 's', axis: 'col', at: 0, count: -1 }, other: Any = { op: 'setSheet', id: 's', sheet: { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'other' } } } }
  for (const [name, step] of [['a column across it deleted', col], ['the tab replaced', other], ['the tab deleted', { op: 'setSheet', id: 's' }], ['a row put in beside it', { ...row, count: 1 }]] as Array<[string, Any]>) {
    const a = new Copy('ann', start()), b = new Copy('bob', start()), sent: Any[] = [], was = canon(a.store.doc.sheets); b.shut(); a.store.commit(copy(row)); a.store.doc.collab.on = true; a.ses.keepBack(); a.ses.enableSharing()
    const c = new Copy('cat', a.save({ edits: false })); a.ses.addTransport(() => ({ kind: 'online', send: (f: Any) => { sent.push(copy(f)) }, close() {} })); sent.length = 0; const n = a.ses.log.length
    const look = (): string => ['SECRET', '77.125'].filter((w) => JSON.stringify([sent, a.ses.log.slice(n), a.ses.snapshot(), a.save({ edits: false }), c.ses.snapshot()]).includes(w)).join(' ')
    a.store.commit(copy(step)); pump([a, c]); const one = look(); a.store.undo(); pump([a, c]); const two = look(); a.store.redo(); a.store.undo(); pump([a, c]); const three = look(); a.store.undo(); pump([a, c])
    const bare = (p: Any): string => canon(p.store.doc.sheets.map(({ lines: _l, ...x }: Any) => x))
    ok(!one && !two && !three && bare(a) === was && bare(c) === was, `a row deleted, shared; ${name}, undone, redone and undone: nobody is sent what was in the row, until that is undone`, [one, two, three, diff(bare(c), was)]); a.shut(); c.shut()
  }
}

console.log('\nA file whose sync state was too large to be saved')
{
const bk = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [
  { id: 't', name: 'Sales', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, m: { enc: 'raw', v: [1, 2, 3] } } }, { id: 'o', name: 'O', kind: 'canvas', cells: {} }] })
const t = (c: Any): Any => c.store.doc.sheets.find((s: Any) => s.id === 't')
const look = (c: Any): string => { const s = t(c); return JSON.stringify({ rows: s.rids, data: s.data ? Object.fromEntries(Object.entries(s.data).map(([k, d]: Any) => [k, d.enc === 'dict' ? d.idx.map((i: Any) => d.dict[i] ?? null) : d.v])) : 'spreadsheet', cells: s.kind === 'table' ? s.cells : undefined, comments: s.comments?.map((x: Any) => x.text) }) }
const go = (name: string, before: (a: Any) => void, ann: (a: Any) => void, cat: (c: Any) => void = () => {}): void => {
  const a = new Copy('ann', bk()); a.store.commit({ op: 'setCanvasCells', sheet: 'o', cells: { B1: { v: 'before the file was saved' } } }); before(a)
  const c = new Copy('cat', a.save({ budget: 0 })) // (as when the state is over 2 MB)
  c.ch.box.length = a.ch.box.length = 0; const cb = c.ch.box, on = c.ch.dead; c.ch.dead = true // Cat is away
  ann(a); cat(c)
  c.ch.dead = on; void cb
  const s = a.ses.snapshot(), mine = copy(c.ses.log)
  c.ses.applySnapshot(copy(s.doc), copy(s.state), true); c.ses.onRelayReady(new Set(), true)
  a.ses.applyRemote(mine)
  pump([a, c])
  ok(look(a) === look(c), name, [look(a), look(c)]); a.shut(); c.shut()
}
go('Ann types in a row, deletes it, undoes the delete', () => {}, (a) => { a.store.commit({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['ANN'] }); a.store.commit(deleteRowsAt(t(a), 1, 1)); a.store.undo() })
go('Ann deletes a column that has a correction in it', (a) => { a.store.commit({ op: 'setOverrides', sheet: 't', keys: ['k:2'], v: [{ v: 'corrected' }] }) }, (a) => { a.store.commit(deleteColumn(t(a), 'k')) })
go('Cat comments on the dataset; Ann makes it a spreadsheet', () => {}, (a) => { a.store.commit(convertToRange(a.store.doc, 't').patches) }, (c) => { c.store.commit({ op: 'setCanvasCells', sheet: 'o', cells: { A1: { v: 1 } } }); c.store.commit({ op: 'setComment', sheet: 't', id: 'c1', comment: { id: 'c1', author: 'cat', at: '2026-01-01T00:00:00Z', text: 'CAT’S COMMENT' } }) })
  {
    // A file with everything but its deleted sheets (as when it is too large with them) does not have what somebody
    // wrote in one before; that a colleague puts another version in under its name does not bring it back, so it asks.
    mode.actors = 2; mode.attic = true
    const w = new World({}), [ann] = w.ps, act = (i: number, k: string, more: Any = {}): void => w.act({ i, k, ...more })
    act(0, 'p', { p: [{ op: 'hideLines', sheet: 's', axis: 'row', show: [[0, 0]] }] }); act(0, 'p', { p: [{ op: 'setCanvasCells', sheet: 'o', cells: { B7: { f: '=T!F1' } } }] })
    act(0, 'p', { p: [{ op: 'setSheet', id: 'o' }] }); act(0, 'save'); act(0, 'open', { f: 1 })
    act(1, 'p', { p: [{ op: 'setSheet', id: 'o', sheet: { ...copy(book({}).sheets[1]), cells: { A1: { v: 'Bob’s version' } } } }] })
    void ann; const why = w.end(), b7 = w.ps.map((p) => p.store.doc.sheets.find((s: Any) => s.id === 'o')?.cells.B7?.f)
    ok(!why && b7.every((x) => x === '=T!F1'), 'a formula in a deleted tab, a file too full for it, and a colleague’s other version of that tab: everybody has the formula', why ?? b7)
  }
  {
    // What a deleted tab's formulas pointed to goes into the file with it.
    mode.actors = 2; mode.attic = false
    const w = new World({}), act = (i: number, k: string, more: Any = {}): void => w.act({ i, k, ...more })
    act(1, 'net'); act(0, 'p', { p: [{ op: 'setSheet', id: 'o' }] }); act(0, 'p', { p: [{ op: 'shiftCanvas', sheet: 's', axis: 'col', at: 0, count: -1 }] })
    act(1, 'hear'); act(1, 'hear'); act(1, 'save'); act(1, 'open', { f: 1 }); act(0, 'u'); act(0, 'u')
    const why = w.end(), b3 = w.ps.map((p) => p.store.doc.sheets.find((s: Any) => s.id === 'o')?.cells.B3?.f)
    ok(!why && b3.every((x) => x === '=SUM(S!A2:C4)'), 'a deleted tab whose total was cut short, saved and opened, and both undone by a colleague: the total is whole', why ?? b3)
  }
  {
    // …and into no file without that tab.
    const page = (on: boolean): Any => ({ ...book({}), collab: { ...COLLAB, on } }), gone = (c: Copy): void => { c.store.commit({ op: 'setCanvasCells', sheet: 'o', cells: { D1: { f: '=Payroll2027!A1' } } }); c.store.commit({ op: 'setSheet', id: 'o' }) }
    const a = new Copy('ann', page(false)), b = new Copy('bob', page(true)); gone(a); gone(b); b.ses.delivered(b.ses.log) // (an edit that nobody has yet is in the file whatever it says)
    const alone = JSON.stringify(a.save()), room = JSON.stringify(b.save()), full = JSON.stringify(b.save({ budget: JSON.stringify((b.save() as Any).collab.sync).length - 1 }))
    ok(!alone.includes('Payroll2027') && !room.includes('Payroll2027') && !full.includes('Payroll2027') && alone.includes('"refs"'), 'what a deleted tab named is in no file', [alone.includes('Payroll2027'), room.includes('Payroll2027'), full.includes('Payroll2027')]); a.shut(); b.shut()
  }
  {
    // What was written on a deleted sheet is in no file and no snapshot (§6.3); who shows it again gets all of it.
    const E = (p: Any): Any => p.sh()?.cols?.E, wide = { op: 'setCanvasSizes', sheet: 's', cols: { E: 95 } }, gone = { op: 'setSheet', id: 's' }
    let a = new Person('ann', book({})), b = new Person('bob', book({}))
    a.c(gone); b.c(wide); b.hear(a.mail()); a.merge(b); a.store.undo(); b.hear(a.mail()); asked([a, b])
    ok(E(a) === 95 && E(b) === 95, 'a tab deleted while a colleague wrote on it, who is known of by snapshot only: the undo brings that too', [E(a), E(b)])

    // …not from one who knows less of it than the copy that asks
    a = new Person('ann', book({})); b = new Person('bob', book({})); const c = new Person('cat', book({}))
    b.c(wide); b.c(gone); a.hear(b.mail()); a = a.reopen('ann2'); b.store.undo(); a.hear(b.mail()); a.merge(c); const half = [E(a), a.sync.lacking]; asked([a, b, c])
    ok(!half[0] && half[1].includes('s') && E(a) === 95, 'a tab that a file left out, from a colleague who has not heard all: it is asked for until it is whole', [half, E(a)])

    // (a reviewer's) A row put in with values, its column deleted by somebody who has not heard of it, a snapshot, and undone: the value is as old as the row
    for (const stays of [false, true]) {
      mode.actors = 4; mode.attic = false
      const r = new World({}), [an, bo, ca, da] = r.ps, go4 = (i: number, k: string, x?: Any): void => r.act({ i, k, p: x }); bo.join(); ca.join()
      for (const v of ['x', 'y']) go4(1, 'p', [{ op: 'setCanvasCells', sheet: 's', cells: { A1: { v } } }])
      go4(1, 'p', [{ op: 'insertRows', sheet: 't', rids: [6], at: [5], values: { k: ['BOBS'], m: [6] } }]); go4(0, 'p', [{ op: 'removeColumn', sheet: 't', col: 'k' }]); r.quiet([bo, ca]); if (!stays) go4(1, 'net')
      go4(2, 'up'); go4(0, 'u'); r.quiet([an, ca, ...(stays ? [bo] : [])]); if (!stays) go4(1, 'net'); da.join(); r.quiet(r.ps)
      const got = r.ps.map((p) => { const t = p.store.doc.sheets.find((x: Any) => x.id === 't'), d = t.data.k; return d.enc === 'dict' ? d.dict[d.idx[5]] : d.v[5] })
      ok(got.every((x) => x === 'BOBS'), `a row put in with values while its column is deleted, a snapshot, and undone${stays ? '' : ' while its author is away'}: the value is there for everybody, and for who opens the first file then`, got)
    }

    // …all three tabs deleted by two people, and none of them has all: one stays, the same for both
    mode.actors = 2; mode.attic = false
    const l = new World({}), go2 = (i: number, k: string, more: Any = {}): void => l.act({ i, k, ...more }), del = (id: string): Any => ({ p: [{ op: 'setSheet', id }] })
    go2(1, 'p', del('o')); go2(0, 'p', del('t')); go2(0, 'save'); go2(0, 'open', { f: 1 }); go2(1, 'p', del('s')); const end = l.end()
    ok(!end && l.ps[0].store.doc.sheets.length > 0, 'every tab deleted by somebody, and one of them left out of a file: the same is left for both', end)

    // …and an edit that nobody had yet when the file was saved is asked for by whoever hears that there was one
    mode.actors = 3; mode.attic = false
    const w = new World({}), act = (i: number, k: string, more: Any = {}): void => w.act({ i, k, ...more })
    act(1, 'p', { p: [wide] }); act(1, 'p', { p: [gone] }); act(1, 'save')
    for (const v of [1, 2]) act(2, 'p', { p: [{ op: 'setCanvasCells', sheet: 'o', cells: { Z9: { v } } }] }) // (the undo is the later one, whoever has which number)
    act(2, 'p', { p: [gone] }); act(0, 'open', { f: 1 }); act(2, 'u')
    const said = JSON.stringify(w.files[1].collab.sync), why = w.end()
    ok(!why && !/\b95\b/.test(said) && // (as a number: an id made at random may have the figures)
      w.ps.every((p) => p.store.doc.sheets.find((x: Any) => x.id === 's')?.cols.E === 95), 'written on a tab, the tab deleted, the file opened by one colleague and the tab brought back by another: all of it is back', [why, said])
  }
  for (const budget of [2 << 20, 0]) {
    const bb = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { D1: { f: '=SUM(B2:B5)' }, B2: { v: 1 }, B3: { v: 10 }, B4: { v: 100 }, B5: { v: 1000 } } }] })
    const b = new Copy('bob', bb()); b.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 3, count: -2 })
    const a = new Copy('ann', b.save({ budget })); pump([a, b]); b.store.undo(); pump([a, b])
    const f = (c: Any): string => c.store.doc.sheets[0].cells.D1.f; ok(f(a) === '=SUM(B2:B5)' && f(b) === f(a), `a delete undone after somebody opened the file ${budget ? 'with' : 'without'} its state: the total is whole for both`, [f(a), f(b)]); a.shut(); b.shut()
  }
}

console.log('\nColumns of a dataset, and rows put back (what a reader of the last part found, and what that led to)')
{
  const T = (p: Any): Any => p.store.doc.sheets.find((s: Any) => s.id === 't'), cv = (p: Any): void => p.c(convertToRange(p.store.doc, 't').patches), col = (c: string, patch: Any): Any => ({ op: 'setColumn', sheet: 't', col: c, patch })
  const cells = (c: string, rids: number[], v: Any[]): Any => ({ op: 'setCells', sheet: 't', col: c, rids, v }), later = (p: Person, n: number): void => { for (let i = 0; i < n; i++) p.c({ op: 'setTitle', title: `${p.name}${i}` }) }
  const go = (name: string, f: (a: Person, b: Person, say: (from: Person, to: Person) => void) => void, right?: (a: Person) => boolean): void => {
    const a = new Person('ann', book({})), b = new Person('bob', book({})), z = new Person('zed', book({})), heard: Any[] = []; let threw: Any = null
    const tell = (): void => { const m = [a.mail(), b.mail()]; heard.push(...copy(m.flat())); z.hear(m[0]); z.hear(m[1]); b.hear(m[0]); a.hear(m[1]) }
    try { f(a, b, (p, q) => { const m = p.mail(); z.hear(m); q.hear(m) }) } catch (e) { threw = String((e as Error).stack).slice(0, 300) }
    for (let i = 0; i < 4; i++) { tell(); asked([a, b, z]) }
    const x = [a, b, z].map((p) => shown(p)); ok(!threw && x.every((y) => y === x[0]) && (right?.(a) ?? true), name, threw ?? (x[1] !== x[0] ? diff(x[1], x[0]) : x[2] !== x[0] ? diff(x[2], x[0]) : JSON.stringify(T(a))))
  }
  const val = (p: Person, c: string, i: number): Any => { const d = T(p).data[c]; return d?.enc === 'dict' ? d.dict[d.idx[i]] : d?.v[i] }
  go('typed in a row that was deleted and is back, and the column given another type by somebody a moment earlier, heard of by snapshot: it stays', (a, b) => { later(a, 2); b.c(cells('m', [2], [777])); b.c(deleteRowsAt(T(b), 1, 1)); later(b, 3); for (let i = 0; i < 4; i++) b.store.undo(); a.c(col('m', { type: 'text' })); b.merge(a) }, (a) => String(val(a, 'm', 1)) === '777')
  go('a computed column made an ordinary one: what is typed in it is there for everybody', (a, b, say) => { a.c(col('m', { formula: 'K&"x"' })); a.c({ op: 'addColumn', sheet: 't', column: { id: 'f', name: 'F', type: 'number', formula: 'M*2' }, at: 2 }); say(a, b); a.c(col('f', { formula: undefined })); a.c(cells('f', [2], [7])) }, (a) => val(a, 'f', 1) === 7)
  go('…and so it is when its type changed with its formula', (a, b, say) => { a.c({ op: 'addColumn', sheet: 't', column: { id: 'f', name: 'F', type: 'number', formula: 'M*2' }, at: 2 }); say(a, b); a.c(col('f', { type: 'text', formula: 'K&"x"' })); a.c(col('f', { formula: undefined })); a.c(cells('f', [2], ['typed'])) }, (a) => val(a, 'f', 1) === 'typed')
  { const s = new Store(book({})); s.commit({ op: 'addColumn', sheet: 't', column: { id: 'f', name: 'F', type: 'number', formula: 'M*2' }, at: 2 }); s.commit(col('f', { formula: undefined })); let e = ''; try { s.commit(cells('f', [2], [7])) } catch (x) { e = String(x) } ok(!e && s.doc.sheets[2].data.f?.v[1] === 7, 'one person alone types in a column whose formula was taken away', e) }
  go('a text column of numbers made a rating, and undone: it is a text column again for everybody', (a, b, say) => { const p = [...'12345']; a.c(cells('k', [1, 2, 3, 4, 5], p)); say(a, b); a.c(kindPatches(a.store.doc, T(a), T(a).columns[0], 'rating')); say(a, b); a.store.undo() }, (a) => T(a).columns[0].kind === undefined && T(a).columns[0].type === 'text')
  go('a number column cleared in the step that gives it another type: it is empty for its author too', (a) => { a.c([col('m', { type: 'text' }), cells('m', [1, 2, 4, 5], [null, null, null, null])]) }, (a) => val(a, 'm', 0) == null)
  { // a step that the store refuses leaves nothing behind
    const a = new Person('ann', book({})), b = new Person('bob', book({})); let e = ''; b.c({ op: 'setTitle', title: 'x' }); try { b.store.commit([cells('k', [1, 2], ['p', 'q']), col('k', { type: 'number' })]) } catch (x) { e = String(x) }
    a.c(cells('k', [1], ['ann'])); b.hear(a.mail()); ok(/cannot be read as/.test(e) && val(b, 'k', 0) === 'ann', 'a change that is refused does not count as written: what a colleague writes there comes', [e, val(b, 'k', 0)])
  }
  go('a rule put on a dataset that a colleague makes a spreadsheet, undone, heard of by snapshot: it says the column', (a, b, say) => { later(b, 4); b.c({ op: 'setSheetProps', sheet: 't', props: { condfmt: { m: [{ kind: 'formula', expr: 'value > [M]', style: { bold: true } }] } } }); cv(a); say(a, b); a.store.undo(); a.merge(b) }, (a) => T(a).condfmt?.m[0].expr === 'value > M')
  go('the kind of a column set while a colleague has made a spreadsheet of the dataset, undone, and heard of by snapshot: all of it', (a, b, say) => { later(b, 2); cv(a); b.c(col('m', { kind: 'multi', options: ['one'], via: 'k' })); say(a, b); a.store.undo(); b.merge(a) }, (a) => T(a).columns[1].options?.length === 1 && T(a).columns[1].via === 'k')
  go('…and by somebody for whom it is a spreadsheet then', (a, b) => { const c = new Person('cat', book({})); later(b, 4); b.c(col('m', { kind: 'multi', options: ['one'] })); cv(a); const m = copy(a.out); a.store.undo(); c.hear(m); c.merge(b); c.hear(copy(a.out).slice(m.length)); const x = T(c).columns[1]; if (x.kind !== 'multi' || !x.options?.length) throw new Error(JSON.stringify(x)) })
  go('values cleared, the column given another type by a colleague, heard of by snapshot, and the clearing undone: text for everybody', (a, b, say) => { a.c(cells('m', [2, 5], [null, null])); say(a, b); b.c(col('m', { type: 'text' })); a.merge(b); a.store.undo() }, (a) => val(a, 'm', 1) === '2')
  // rows deleted, a colleague puts a column in anew, and the rows undone: in that column they were empty, for everybody
  for (const [what, put, m45, k5] of [
    ['a colleague gives a column another type', (b: Person) => b.c(col('m', { type: 'text' })), ['4', '5'], 'b'],
    ['a colleague deletes a column of numbers and undoes that', (b: Person) => { b.c({ op: 'removeColumn', sheet: 't', col: 'm' }); b.store.undo() }, [4, 5], 'b'],
    ['a colleague deletes a column of text and undoes that', (b: Person) => { b.c({ op: 'removeColumn', sheet: 't', col: 'k' }); b.store.undo() }, [4, 5], 'b'],
  ] as Any) for (const how of ['both hear the other’s edits', 'the rows’ author by a snapshot', 'the column’s author by a snapshot', 'the column’s author has left', 'the rows’ author has left']) {
    go(`rows deleted, ${what}, and the rows undone (${how}): all of it is back, with what was typed over it`, (a, b, say) => {
      a.c({ op: 'setOverrides', sheet: 't', keys: ['m:5'], v: [{ v: 99, was: 5, bold: true }] }); a.c(deleteRowsAt(T(a), 3, 2)); say(a, b); put(b); a.store.undo()
      if (how.startsWith('the rows’ author by')) a.merge(b); else if (how.startsWith('the column’s author by')) b.merge(a); else if (how.startsWith('the column’s author has')) { say(b, a); say(a, b); b.sync.returned = () => [] } else if (how.startsWith('the rows’ author has')) { say(a, b); a.sync.returned = () => []; say(b, a) }
    }, (a) => JSON.stringify([val(a, 'm', 3), val(a, 'm', 4)]) === JSON.stringify(m45) && val(a, 'k', 4) === k5 && T(a).cells?.['m:5']?.v === 99 && T(a).cells['m:5'].bold === true)
  }
  // a row that somebody puts in and formats or corrects, and then leaves, while a colleague puts its column in anew: one end, however it is heard of
  for (const [what, put] of [['made bold', { bold: true }], ['corrected', { v: 99, was: 7 }], ['corrected and made bold', { v: 99, was: 7, bold: true }]] as Any) for (const how of ['by the state of whoever changed the column', 'by the state of whoever has the row', 'by each other’s state']) {
    const a = new Person('ann', book({})), b = new Person('bob', book({})), z = new Person('zed', book({}))
    a.c({ op: 'insertRows', sheet: 't', rids: [2001], at: [1], values: { m: [7] } }); a.c({ op: 'setOverrides', sheet: 't', keys: ['m:2001'], v: [put] }); const m = a.mail(), c = a.reopen('cat') // (Ann has left; Cat has her file)
    later(b, 5); b.c(col('m', { type: 'text' })); const n = b.mail(); z.hear(m); z.hear(n)
    if (how.includes('changed')) c.merge(b); else if (how.includes('has the row')) b.merge(c); else { const d = b.reopen('bob'); b.merge(c); c.merge(d) }
    c.hear(n); b.hear(m)
    for (let i = 0; i < 4; i++) { const l = [b, c, z], x = l.map((p) => p.mail()); l.forEach((p, i) => x.forEach((y, j) => { if (i !== j) p.hear(y) })); asked(l) }
    ok([b, c, z].every((p) => shown(p) === shown(z) && String(val(p, 'm', 1)) === '7' && JSON.stringify(T(p).cells?.['m:2001']) === JSON.stringify(put)), `a cell of a new row ${what} by somebody who has left, its column given another type at that moment, heard of ${how}: it is there for everybody`, [b, c, z].map((p) => [T(p).data.m, T(p).cells]))
  }
  { // what stands for a value that is missing: it is read by the column's type like the others
    const a = new Person('ann', book({})), b = new Person('bob', book({})), z = new Person('zed', book({})); let c = new Person('cat', book({}))
    // (Bob has nothing but text in it: his change of type changes no value, and is sent as that word alone)
    a.c({ op: 'deleteRows', sheet: 't', rids: [5] }); const gone = a.mail(); b.hear(gone); b.c(cells('m', [1, 2, 4], ['1', '2', '4'])); b.c(col('m', { type: 'text' })); const text = b.mail(); later(c, 6); c.c(cells('m', [5], [9])); c.hear(gone); c = c.reopen('cat2') // (its file says that there is one, and not which)
    c.hear(text); a.store.undo(); const back = a.mail(); z.hear(gone); z.hear(back); z.merge(c); a.merge(c); c.hear(back)
    for (let i = 0; i < 3; i++) { const l = [a, z, c], m = l.map((p) => p.mail()); l.forEach((p, i) => m.forEach((x, j) => { if (i !== j) p.hear(x) })); asked(l) }
    ok(val(a, 'm', 4) === '5' && val(z, 'm', 4) === '5' && val(c, 'm', 4) === '5', 'a row undone over a value that no file kept, in a column that a colleague made text: everybody has the text', [a, z, c].map((p) => val(p, 'm', 4)))
  }
  { // who says that a cell is empty means that, also to a window that knows what was typed by the same edit
    const a = new Person('ann', book({})), b = new Person('bob', book({})); a.c({ op: 'insertRows', sheet: 't', rids: [2001], at: [1], values: { m: ['651'] } }); const m = a.mail(); later(b, 5); b.c(col('m', { type: 'text' })); const n = b.mail()
    const c = new Person('cat', book({})), d = new Person('dan', book({})); c.hear(m); d.hear(m); d.hear(n); c.merge(d) // (Ann and Bob have left)
    ok(val(d, 'm', 1) === null && shown(c) === shown(d), 'typed in a new row while its column was given another type, by people who have left: heard of by a state it is what it is by edits', [T(c).data.m, T(d).data.m])
  }
  { // a window that takes over the room’s state keeps what waits for a deleted column, and goes on keeping it
    const a = new Person('ann', book({})), b = new Person('bob', book({})), e = new Person('eve', book({})); later(a, 5); a.c({ op: 'insertRows', sheet: 't', rids: [2001], at: [1], values: { m: ['typed'] } }); const m = a.mail(); b.c({ op: 'removeColumn', sheet: 't', col: 'm' }); const n = b.mail()
    const c = new Person('cat', book({})); c.hear(m); c.hear(n); const room = c.reopen('cat'); room.sync.succeed(c.sync, room.store.doc)
    room.c(cells('k', [1], ['x'])); room.mail(); const was = room.reopen('dan') // (an edit of something else, and saved)
    e.c(col('m', { type: 'text' })); const u = e.mail(); room.hear(u); was.hear(u) // (Eve has not heard of the delete, and puts the column in anew)
    ok(val(room, 'm', 1) === 'typed' && was.sync.wants.length === 1, 'a new row in a column that a colleague deleted: after taking over the room’s state and an edit elsewhere its value still waits, and a file says that there is one', [T(room).data.m, was.sync.wants])
  }
  { // what waited with a deleted row can still be given once it is written over: with the type its column had
    const a = new Person('ann', book({})), b = new Person('bob', book({})), c = new Person('cat', book({})); a.c({ op: 'deleteRows', sheet: 't', rids: [5] }); c.hear(a.mail()); later(b, 3); b.c(cells('k', [5], [0.12])); const m = b.mail(), o = m[m.length - 1]; c.hear(m); a.store.undo(); c.hear(a.mail()); c.c(cells('k', [5], ['new'])); c.reopen('cat2') // (saved, which forgets the note of what is written over)
    const l = c.sync.give([['r\u001ft\u001f5', 'v\u001fk', [o.l, o.a]]]); ok(l.length === 1 && l[0][3] === 0.12 && l[0][4] === 'text', 'a number typed among text, given to somebody by a window that had its row deleted: it says that the column was text', l)
  }
  { // a value in a row that somebody else has deleted, the dataset a spreadsheet meanwhile, and both undone
    const a = new Person('p0', book({})), b = new Person('p1', book({})), c = new Person('p2', book({})); c.c({ op: 'deleteRows', sheet: 't', rids: [4, 5] }); const c1 = c.mail(); a.hear(c1); cv(a); const a1 = a.mail()
    c.c({ op: 'deleteRows', sheet: 't', rids: [1, 2] }); c.c({ op: 'addColumn', sheet: 't', column: { id: 'n', name: 'n', type: 'text' }, at: 0, data: { enc: 'raw', v: ['new'] } }); const c2 = c.mail(); b.c({ op: 'deleteRows', sheet: 't', rids: [2, 3] }); const b1 = b.mail(); a.hear(b1); a.hear(c2); b.store.undo(); const b2 = b.mail(); a.store.undo(); const a2 = a.mail()
    a.hear(b2); for (const m of [b1, b2, a1, a2]) c.hear(m); for (const m of [c1, c2, a1, a2]) b.hear(m); for (let i = 0; i < 3; i++) { const l = [a, b, c].map((p) => p.mail()); l.forEach((m, j) => [a, b, c].forEach((p, i) => { if (i !== j) p.hear(m) })); asked([a, b, c]) }
    ok([a, b, c].every((p) => shown(p) === shown(a)) && val(a, 'n', 0) === 'new', 'three people: a new column, its row deleted and back, the dataset a spreadsheet meanwhile: its value is there for everybody', [a, b, c].map((p) => T(p).data))
  }
  { // the order of the rows, for one person who opened the file again
    let a = new Person('ann', book({})); a.c({ op: 'insertRows', sheet: 't', rids: [1010], at: [5] }); a.mail(); a = a.reopen('ann2'); a.c({ op: 'deleteRows', sheet: 't', rids: [3, 4] }); cv(a); a.store.undo(); a.store.undo()
    ok(JSON.stringify(T(a).rids) === '[[1,5],[1010,1]]', 'a row put in, the file opened again, two rows deleted, the dataset made a spreadsheet, and all undone: the rows are in their order', T(a).rids)
  }
  { // cleared, and written in a new row, while the dataset is something else; the file opened again
    const a = new Person('ann', book({})), b = new Person('bob', book({})); let c = new Person('cat', book({})); cv(a); const m = a.mail(); b.hear(m); b.c({ op: 'setCanvasCells', sheet: 't', cells: { B3: null } }); const n = b.mail(); c.hear(n); c = c.reopen('cat2'); c.hear(m); a.hear(n); asked([a, b, c])
    ok(shown(c) === shown(a) && T(c).cells.B3 === undefined, 'a cell cleared on a spreadsheet that this copy still has as a dataset, and the file opened again: it is empty', T(c).cells?.B3)
  }
  { const a = new Person('ann', book({})); let b = new Person('bob', book({})); a.c({ op: 'setTitle', title: 'x' }); cv(a); const m = a.mail(); a.store.undo(); const u = a.mail(); b.c({ op: 'insertRows', sheet: 't', rids: [2050, 2051], at: [3, 4] }); later(b, 3); b.c(cells('k', [2050], ['new'])); const n = b.mail(); b.hear(m); b = b.reopen('bob2'); b.hear(u); a.hear(n); b.hear(a.mail()); asked([a, b])
    ok(shown(a) === shown(b) && val(b, 'k', 3) === 'new', 'typed in a new row, the dataset a spreadsheet for a moment, and the file opened again: it is asked for and given', val(b, 'k', 3)) }
  { // a link that is corrected by a formula which reads that very cell
    const d = book({}); d.sheets.push({ id: 'u', name: 'U', kind: 'table', columns: [{ id: 'l', name: 'L', type: 'text', kind: 'link', to: 't' }, { id: 'r', name: 'R', type: 'number', kind: 'rollup', via: 'l', field: 'm', agg: 'sum' }], rids: [[1, 2]], nextRid: 3, steps: [], data: { l: { enc: 'raw', v: [[1], [2]] } }, cells: { 'l:1': { f: '=U!A2' } } })
    let e = '', r: Any; try { r = convertToRange(d, 't') } catch (x) { e = String(x) } ok(!e && r.ok, 'a correction in a Link column that reads itself: the workbook is worked out, and not for ever', e)
  }
  { // many rows at once, by people of any name: each one's key is after that of the row above it
    const wrong: string[] = []
    for (const who of ['ann', 'zed', '0a', 'k3f9x2ab', '7xyz0012']) for (const n of [9, 10, 62, 63, 83, 105, 201, 999]) {
      const a = new Person(who, book({})), b = new Person('bob', book({})), rids = Array.from({ length: n }, (_, i) => 5000 + i); a.c({ op: 'insertRows', sheet: 't', rids, at: rids.map((_, i) => 2 + i) }); const c = new Person('cat', book({})); c.merge(a); b.hear(a.mail())
      if (shown(a) !== shown(b) || shown(c) !== shown(a) || rids.some((r, i) => i && a.sync.rowOrderKey('t', rids[i - 1]) >= a.sync.rowOrderKey('t', r))) wrong.push(`${who} ${n}`)
    }
    ok(!wrong.length, 'many rows put in at once are in the same order for everybody', wrong.join(', '))
  }
  { // the same column, deleted or given another type and undone by two people who have not heard of each other
    type Do = (p: Any) => void
    const again: Do = (p) => { p.c({ op: 'removeColumn', sheet: 't', col: 'k' }); p.store.undo() }, retype: Do = (p) => { p.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }); p.store.undo() }, typed: Do = (p) => p.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } })
    const full = (p: Any): string => { const t = p.sh('t'); return t.columns.map((c: Any) => { const d = t.data[c.id]; return (d.enc === 'dict' ? d.idx.map((x: number | null) => (x === null ? null : d.dict[x])) : d.v).map(String).join() }).join(' ') }
    for (const [what, first, second, more] of [['deleted and undone by two, and once more by one of them', again, again, again], ['deleted and undone by two', again, again, null], ['deleted and undone by two, one of whom has heard the other, and by three', again, again, null], ['given another type and undone by two', retype, retype, null], ['given another type by one, and by another who undoes it', retype, typed, null], ['the other way round', typed, retype, null]] as Array<[string, Do, Do, Do | null]>) for (const one of [false, true]) {
      const [x, y, z] = ['ann', 'cat', 'eve'].map((n) => new Person(n, book({}))), was = full(x), box = new Map<Any, Any[]>([[x, []], [y, []], [z, []]])
      const send = (p: Any): void => { const l = p.mail(); if (l.length) for (const [q, b] of box) if (q !== p) b.push(...(one ? l.map((o: Any) => [o]) : [l])) }, hear = (p: Any): void => { p.hear(box.get(p)!.shift()!); send(p) }
      if (what.endsWith('three')) { second(y); send(y); while (box.get(x)!.length) hear(x); first(z); first(x) } else { first(x); second(y) } send(x); send(y); send(z); if (more) { while (box.get(y)!.length) hear(y); more(y); send(y) }
      for (let i = 0; i < 400 && [...box.values()].some((b) => b.length); i++) for (const p of [x, y, z]) if (box.get(p)!.length) hear(p)
      ok([x, y, z].every((p) => full(p) === was) && ![...box.values()].some((b) => b.length), `a column ${what}${one ? ', heard edit by edit' : ''}: nothing in it is lost, for anybody`, [x, y, z].map(full))
    }
  }
  { // formulas and the names of tabs, in the order of things that shows one rule each (scripts/switch-dash-sync.mjs)
    const f = (p: Any, k: string, sh = 's'): unknown => p.sh(sh)?.cells[k]?.f, cells = (sh: string, c: Any): Any => ({ op: 'setCanvasCells', sheet: sh, cells: c }), name = (id: string, to: string): Any => ({ op: 'setSheetProps', sheet: id, props: { name: to } }), people = (d = book({})): Any[] => ['ann', 'bob', 'cat', 'dan'].map((n) => new Person(n, copy(d)))
    { const [x, y, z, w] = people(); w.c(cells('s', { H1: { f: '=O!A2' } })); const late = w.mail(); y.c({ op: 'setSheet', id: 'o' }); const gone = y.mail(); x.hear(gone); z.hear(gone); x.hear(late); z.merge(x); y.store.undo(); const back = y.mail(); x.hear(back); z.hear(back)
      ok(f(x, 'H1') === '=O!A2' && f(z, 'H1') === '=O!A2', 'a formula that named a deleted tab when it arrived, and is heard of by a snapshot: whole again with the tab', [f(x, 'H1'), f(z, 'H1')]) }
    for (const lines of [false, true]) { const [x, y] = people(); x.c(cells('o', { C1: { f: '=S!B2' } })); y.hear(x.mail()); x.c([name('s', 'X'), cells('o', { C1: { v: 1 } }), ...(lines ? [{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }] : [])]); y.hear(x.mail()); y.c(name('t', 'S')); x.hear(y.mail()); x.store.undo(); y.hear(x.mail())
      ok([x, y].every((p) => f(p, 'C1', 'o') === "='S (2)'!B2"), `a step with a new name and a formula undone, and the old name is taken by now${lines ? ', with a row put in' : ''}: the formula says the name the tab gets`, [f(x, 'C1', 'o'), f(y, 'C1', 'o')]) }
    { const [x, y] = people(); x.c(cells('o', { C1: { f: '=S!B2' } })); y.hear(x.mail()); x.c([name('s', 'X'), cells('o', { C1: { v: 1 } })]); y.hear(x.mail()); y.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); x.hear(y.mail()); x.store.undo(); y.hear(x.mail())
      ok([x, y].every((p) => f(p, 'C1', 'o') === '=S!B3'), '…and a colleague has put a row in there: the formula goes with its cell', [f(x, 'C1', 'o'), f(y, 'C1', 'o')]) }
    { const d = book({}); d.sheets[0].cells.H1 = { f: '=Costs!A2' }; const [x, y, z] = people(d); x.c({ op: 'setSheet', id: 'n', sheet: { id: 'n', name: 'Costs', kind: 'canvas', cells: { A2: { v: 5 } } }, at: 1 }); y.hear(x.mail()); x.c(name('n', 'Kosten')); y.hear(x.mail()); z.merge(x)
      ok([x, y, z].every((p) => f(p, 'H1') === '=Kosten!A2'), 'a file says a tab it has not got; one of that name is put in, and called otherwise: the formula follows', [x, y, z].map((p) => f(p, 'H1'))) }
  }
  { // what is typed, named or coloured in a dataset at the moment two people take something back in it (a reviewer's cases)
    const bk = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: {} }, { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }], rids: [[1, 6]], nextRid: 7, steps: [], cells: { 'm:2': { bold: true } }, data: { k: { enc: 'raw', v: ['a', 'b', 'c', 'd', 'e', 'f'] }, m: { enc: 'raw', v: [1, 2, 3, 4, 5, 6] } } }] })
    let between = (_p: Any): void => {}
    const back = (p: Any, step: Any): void => { p.c(step); between(p); p.store.undo() }, W: Record<string, (p: Any) => void> = {
      col: (p) => back(p, deleteColumn(p.sh('t'), 'm')), type: (p) => back(p, { op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }), row: (p) => back(p, { op: 'deleteRows', sheet: 't', rids: [6] }),
      sheet: (p) => { const { kind: _k, ...x } = copy(p.sh('t')); back(p, { op: 'setSheet', id: 't', sheet: { id: 't', name: x.name, kind: 'canvas', cells: {} } }) },
      other: (p) => back(p, deleteColumn(p.sh('t'), 'k')), gone: (p) => p.c(deleteColumn(p.sh('t'), 'm')),
      oops: (p) => back(p, { op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [55] }), oops2: (p) => back(p, { op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [66] }), paint: (p) => back(p, { op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [{ bold: true, bg: 'red' }] }), redo: (p) => { W.oops(p); p.store.redo() },
      empty: (p) => p.c({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [null] }), nobold: (p) => p.c({ op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [null] }), else: (p) => p.c({ op: 'setTitle', title: p.name }),
      right: (p) => p.c({ op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [{ bold: true, v: 77, was: 2 }] }), sum: (p) => p.c({ op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [{ bold: true, f: '=1+1' }] }),
      row1: (p) => back(p, { op: 'deleteRows', sheet: 't', rids: [1] }), row2: (p) => back(p, deleteRowsAt(p.sh('t'), 1, 1)),
      first: (p) => p.c({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [101] }), then: (p) => p.c({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [103] }), text: (p) => p.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }), name: (p) => p.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { name: 'New' } }), red: (p) => p.c({ op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [{ bold: true, bg: 'red' }] }), blue: (p) => p.c({ op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [{ bold: true, bg: 'blue' }] }),
    }
    const LOOK = (p: Any): string => { const t = p.sh('t'), i = t.rids.flatMap(([a, n]: number[]) => Array.from({ length: n }, (_, j) => a + j)), c = t.columns.find((x: Any) => x.id === 'm'); return [i.join(), t.data.m?.v.join(), c?.name, c?.type, t.cells?.['m:2']?.bg ?? '', t.cells?.['m:2']?.bold ?? '', t.cells?.['m:2']?.f ?? t.cells?.['m:2']?.v ?? ''].join(' ') }
    for (const [what, acts, want] of [
      ['a dataset replaced and undone; a row deleted and undone', 'b:sheet a:row', '1,2,3,4,5,6 1,2,3,4,5,6 M number  true'], ['a value typed twice; the column deleted and undone', 'a:first a:then c:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['a value typed twice; the column given another type and undone', 'a:first a:then c:type', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['a value typed twice; the dataset replaced and undone', 'a:first a:then c:sheet', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['a value typed once two have the column back', 'a:col b:col b:row a:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['two colours; the column deleted and undone', 'a:red a:blue c:col', '1,2,3,4,5,6 1,2,3,4,5,6 M number blue true'], ['two colours; the column given another type and undone', 'a:red a:blue c:type', '1,2,3,4,5,6 1,2,3,4,5,6 M number blue true'],
      ['another type, the column back and a new name; its type back', 'b:text c:type b:col b:name', '1,2,3,4,5,6 1,2,3,4,5,6 New'],
      ['a new name; its type back for two, the column for one', 'c:name b:type a:type b:col', '1,2,3,4,5,6 1,2,3,4,5,6 New number'],
      ['a new name; its type back for one, the column for another', 'c:name a:type b:col', '1,2,3,4,5,6 1,2,3,4,5,6 New number'],
      // (the one who has the dataset back makes the others' edits again: also a delete that is taken back a moment later)
      ['the dataset replaced and undone; a value typed, and the column deleted and undone', 'a:sheet b:then b:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['the dataset replaced and undone, a value typed; the column back for another', 'b:sheet c:col b:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['the dataset replaced and undone, a colour; the row back for another', 'b:sheet b:red c:row2', '1,2,3,4,5,6 1,2,3,4,5,6 M number red true'], ['the dataset replaced and undone; a row back, and the column', 'a:sheet b:row b:col', '1,2,3,4,5,6 1,2,3,4,5,6 M number  true'], ['the dataset replaced and undone; rows back, then a value', 'b:sheet a:row1 a:row a:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['the dataset replaced and undone; the column back for two', 'c:sheet a:first b:col b:col', '1,2,3,4,5,6 101,2,3,4,5,6 M number  true'],
      // (a plain edit is as new as it is, also when its author then takes something back over it)
      ['the column back for one, who then types and has it back again; and for another', 'a:col c:col a:then a:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['another type undone, a value, the column back; another type undone for another', 'a:type c:type a:then a:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['the column back for one, twice for another who then types', 'b:col a:col a:col a:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['the column back for two, for one twice, then a name', 'a:col b:col b:name b:col', '1,2,3,4,5,6 1,2,3,4,5,6 New'],
      ['the column back for one; another a dataset replaced and undone, and a value', 'b:col c:sheet c:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['another type undone, a value; a third catches up from that copy, and has the column back', 'b:type a:then c=b c:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['the column back; a copy of before it; a value, and the column back', 'b:col a=b c:then a:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['a row put in; the column back, twice for another who then types', 'b:row1 b:col a:col a:col a:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['a dataset replaced and undone, a value; its row deleted and undone for another', 'c:sheet a:row1 c:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['two columns back; a value, and its column back again', 'a:other b:col a:col a:then a:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['another column back, then the same one for two; a value, and it is back again', 'b:other a:col b:col b:then b:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ...['row2', 'col'].flatMap((x) => [[`a correction of a bold cell; ${x} deleted and undone`, `a:right c:${x}`, '1,2,3,4,5,6 1,2,3,4,5,6 M number  true 77'], [`a formula in a bold cell; ${x} deleted and undone`, `a:sum c:${x}`, '1,2,3,4,5,6 1,2,3,4,5,6 M number  true =1+1']] as Array<[string, string, string]>),
      // (all the values are there. Its bold cell is not bold any more, a known limit: the correction went with the delete that is made again, and is older than that)
      ['another type undone, and the column deleted; another type for another', 'b:type b:gone a:text', '1,2,3,4,5,6 1,2,3,4,5,6 M text '],
      // (what somebody emptied stays empty, also when its column comes back)
      ...['col', 'type'].flatMap((x) => [[`a cell emptied, ${x} undone; a value there typed and undone`, `a:else a:else a:empty a:${x} b:oops`, '1,2,3,4,5,6 ,2,3,4,5,6 M number  true'], [`a cell emptied, ${x} undone; an earlier value there`, `a:else a:else a:empty a:${x} b:first`, '1,2,3,4,5,6 ,2,3,4,5,6 M number  true'],
        [`bold taken off, ${x} undone; a colour there given and undone`, `a:else a:else a:nobold a:${x} b:paint`, '1,2,3,4,5,6 1,2,3,4,5,6 M number   ']] as Array<[string, string, string]>),
      // (what a person typed and took back, or did once more, is an edit of now)
      ...['row1', 'col', 'type', 'sheet'].flatMap((x) => [[`a value typed and undone; ${x} undone by another`, `a:oops b:${x}`, '1,2,3,4,5,6 1,2,3,4,5,6 M number  true'], [`a value typed, undone and redone; ${x} undone by another`, `a:row1 a:redo b:${x}`, '1,2,3,4,5,6 55,2,3,4,5,6 M number  true']] as Array<[string, string, string]>),
      ['a value typed and undone; another value there typed and undone', 'a:oops b:oops2', '1,2,3,4,5,6 1,2,3,4,5,6 M number  true'], ['the same by two others', 'c:oops a:oops2', '1,2,3,4,5,6 1,2,3,4,5,6 M number  true'],
      ...['row2', 'col'].flatMap((x) => [[`a colour given and undone; ${x} undone by another`, `a:paint b:${x}`, '1,2,3,4,5,6 1,2,3,4,5,6 M number  true']] as Array<[string, string, string]>),
      // (`a*`: a opens the workbook again)
      ['the column back, the file opened again, and back once more; a value meanwhile', 'c:col c* b:then c:col', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['a colour; its row deleted and undone', 'a:red c:row2', '1,2,3,4,5,6 1,2,3,4,5,6 M number red true'], ['a colour; the column deleted and undone, then the row', 'a:red c:col b:row2', '1,2,3,4,5,6 1,2,3,4,5,6 M number red true'],
      ['another type, undone, and the column back; another type undone for another', 'a:type a:col c:type', '1,2,3,4,5,6 1,2,3,4,5,6 M number  true'],
      // (`a=b`: a catches up from the copy that b has at that moment, and what b wrote comes as known)
      ...['row1', 'col', 'type'].flatMap((x) => [[`a value typed; caught up from that copy after ${x} undone`, `b:first b:then a:${x} a=b`, '1,2,3,4,5,6 103,2,3,4,5,6 M number  true']] as Array<[string, string, string]>),
      ...['row2', 'col', 'type'].flatMap((x) => [[`a colour; caught up from that copy after ${x} undone`, `b:red a:${x} a=b`, '1,2,3,4,5,6 1,2,3,4,5,6 M number red true']] as Array<[string, string, string]>),
      ['two have the column back, a value; a third catches up from a copy', 'b:col a:first c:type c=a b=c a:then', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'],
      ['a value typed; the column back twice; a row back', 'a:col b:then b:row', '1,2,3,4,5,6 103,2,3,4,5,6 M number  true'], ['a new name; the column back; its type back', 'c:col a:name a< a:type', '1,2,3,4,5,6 1,2,3,4,5,6 New number  true'],
    ] as Array<[string, string, string]>) for (const each of [false, true]) {
      const ps = ['ann', 'bob', 'cat'].map((n) => new Person(n, bk())), box: Any[][][] = [[], [], []], said: string[] = [], send = (i: number): void => { const l = ps[i].mail(); if (l.length) box.forEach((b, j) => { if (j !== i) b.push(...(each ? l.map((o: Any) => [o]) : [l])) }) }, hear = (i: number): void => { ps[i].hear(box[i].shift()!); send(i) }
      between = (p) => send(ps.indexOf(p))
      ps.forEach((p) => { p.sync.onTaken = (t: Any) => said.push(`${p.name} ${t.axis} ${t.said}`) })
      for (const w of acts.split(' ')) { const i = 'abc'.indexOf(w[0]); if (w[1] === '<') { while (box[i].length) hear(i) } else if (w[1] === '*') ps[i] = ps[i].reopen(`${ps[i].name}2`); else if (w[1] === '=') { ps[i].merge(ps['abc'.indexOf(w[2])]); send(i) } else { W[w.slice(2)](ps[i]); send(i) } }
      // (each edit is sent by itself, the undo after what it undoes)
      let n = 0
      for (; n < 600 && box.some((b) => b.length); n++) hear(box.findIndex((b, j) => b.length && j >= n % 3) < 0 ? box.findIndex((b) => b.length) : box.findIndex((b, j) => b.length && j >= n % 3))
      ok(n < 600 && new Set(ps.map(LOOK)).size === 1 && LOOK(ps[0]).startsWith(want), `${what}${each ? ', heard one by one' : ''}: all of it is there, the last word for the last word`, ps.map(LOOK))
      if (what.startsWith('a value typed once')) ok(!said.some((x) => x.includes(' type ')), '  and nobody is told of another type', said)
    }
  }
  { // choices or a link made of a column by two, and undone by one; and what is typed in it meanwhile
    const bk = (): Any => { const l = (id: string, name: string, v: string[]): Any => ({ id, name, kind: 'table', columns: [{ id: `${id}n`, name: 'N', type: 'text' }], rids: [[1, v.length]], nextRid: v.length + 1, steps: [], data: { [`${id}n`]: { enc: 'raw', v } } }); return { format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [l('t', 'T', ['a', 'b', 'a']), l('u', 'U', ['a', 'b'])] } }
    const make = (p: Any, k: string): void => { const t = p.sh('t'); p.c(kindPatches(p.store.doc, t, t.columns[0], k, k === 'link' ? { to: 'u' } : {})) }
    for (const one of ['multi', 'link']) for (const two of ['multi', 'link']) {
      const ps = ['ann', 'bob', 'cat'].map((n) => new Person(n, bk())), [a, b] = ps; make(a, one); make(b, two); b.store.undo()
      for (let i = 0; i < 6; i++) { const l = ps.map((p) => p.mail()); l.forEach((m, j) => ps.forEach((p, i) => { if (i !== j) p.hear(m) })) }
      const c = ps.map((p) => JSON.stringify([p.sh('t').columns[0].kind, p.sh('t').data.tn.v])), t = a.sh('t'); ok(new Set(c).size === 1 && t.data.tn.v.every((v: Any) => (t.columns[0].kind ? Array.isArray(v) : typeof v === 'string')), `a column made ${one} by one, and made ${two} and undone by another: no raw contents in it, and nothing is blank`, c)
    }
    for (const k of ['multi', 'link']) for (const undone of [true, false]) for (const first of [true, false]) {
      const [a, b] = ['ann', 'bob'].map((n) => new Person(n, bk())), said: string[] = []; a.sync.onTaken = (s: Any) => said.push(...s.said)
      const type = (): void => a.c({ op: 'setCells', sheet: 't', col: 'tn', rids: [2], v: ['typed'] }); if (first) type(); make(b, k); if (undone) b.store.undo(); if (!first) type()
      const m = a.mail(), l = b.mail(); for (const o of l) a.hear([o]); b.hear(m); for (let i = 0; i < 4; i++) { b.hear(a.mail()); a.hear(b.mail()) }
      const has = JSON.stringify(a.sh('t').data.tn.v).includes('typed'); ok(has ? !said.length : said.join() === 'typed', `typed in a column while another makes it ${k}${undone ? ' and undoes that' : ''}${first ? '' : ', the other way round'}: it is there, or its author is told`, [a.sh('t').data.tn.v, said])
    }
  }
  for (const [what, more, want] of [['with other values, as an older version brings them', { data: { enc: 'raw', v: ['one', 'two', 'three', null, null] } }, 'one,two,three,,'], ['of the same values', {}, '1,20,,4,5']] as Any) { // the last word, and in the column's own type
    const [x, y, z] = ['ann', 'bob', 'cat'].map((n) => new Person(n, book({}))); y.c({ op: 'setCells', sheet: 't', col: 'm', rids: [2], v: [20] }); const typed = y.mail()
    z.c(deleteRowsAt(z.sh('t'), 1, 1)); z.store.undo(); const row = z.mail(); x.hear(row); y.hear(row); x.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' }, ...more }); const type = x.mail(); z.hear(type); y.hear(type); z.hear(typed); x.hear(typed)
    for (let i = 0; i < 4; i++) for (const p of [x, y, z]) { const l = p.mail(); for (const q of [x, y, z]) if (q !== p) q.hear(l) }
    const v = [x, y, z].map((p) => p.sh('t').data.m.v); ok(v.every((l: Any[]) => l.join() === want && l.every((e) => e == null || typeof e === 'string')), `a value typed; its row deleted and undone; then the column made text ${what}: the newer stays, and all of it is text`, v)
  }
  { // a column put in and moved, and moved back, while a colleague has made something else of the dataset
    const [x, y] = ['ann', 'bob'].map((n) => new Person(n, book({}))); x.c({ op: 'addColumn', sheet: 't', column: { id: 'c1', name: 'c1', type: 'text' }, at: 0, data: { enc: 'raw', v: ['p', null, 'q', null, null] } }); x.c({ op: 'reorderColumns', sheet: 't', order: ['k', 'c1', 'm'] }); y.c({ op: 'setSheet', id: 't', sheet: { id: 't', name: 'T', kind: 'canvas', cells: {} }, at: 2 }); x.store.undo()
    y.hear(x.mail()); y.store.undo(); x.hear(y.mail()); y.hear(x.mail()); ok(shown(x) === shown(y) && x.sh('t').columns.map((c: Any) => c.id).join() === 'c1,k,m', 'a column put in, moved and moved back, on a dataset that a colleague has back only then: the same order for both', [x, y].map((p) => p.sh('t').columns.map((c: Any) => c.id).join()))
  }
  { // a dataset put in whole again: where its rows stood in the version before is no news to those who hear of it from an old state
    const [x, y, z] = ['ann', 'bob', 'cat'].map((n) => new Person(n, book({}))), put = (from: number, n: number, at: number): Any[] => { x.c({ op: 'insertRows', sheet: 't', rids: Array.from({ length: n }, (_, i) => from + i), at: Array.from({ length: n }, (_, i) => at + i) }); return x.mail() }
    const early = put(10, 2, 5); y.hear(early); z.hear(early); z.hear(put(20, 6, 7))
    x.c({ op: 'setSheet', id: 't', sheet: { id: 't', name: 'T', kind: 'canvas', cells: {} } }); x.store.undo(); z.hear(x.mail()); z.merge(y)
    ok(JSON.stringify(z.sh('t').rids) === '[[1,5],[10,2],[20,6]]', 'an old state moves no row of a dataset that was put in again since', z.sh('t').rids)
  }
  { // a row that came with a value in a column that has been put in again since: by its edit and by a state the same
    const [x, y, z, w] = ['ann', 'bob', 'cat', 'dan'].map((n) => new Person(n, book({})))
    y.c({ op: 'insertRows', sheet: 't', rids: [30], at: [2], values: { k: ['z'], m: [77] } }); const rows = y.mail()
    x.c({ op: 'removeColumn', sheet: 't', col: 'm' }); x.store.undo(); const back = x.mail(); z.hear(back); w.hear(back)
    w.hear(rows); z.merge(y); ok(shown(z) === shown(w), 'a new row and a column that is back: the same by an edit and by a state', diff(shown(z), shown(w)))
  }
  { // by a snapshot: a correction that came before its row, and one in a column that is gone here
    const a = new Person('ann', book({})), b = new Person('bob', book({})), c = new Person('cat', book({})); a.c({ op: 'insertRows', sheet: 't', rids: [2010], at: [2] }); b.hear(a.mail()); b.c({ op: 'setOverrides', sheet: 't', keys: ['m:2010'], v: [{ v: 7, was: null }] }); c.hear(b.mail()); c.merge(a)
    ok(T(c).cells?.['m:2010']?.v === 7, 'a correction heard before its row, which then comes by a snapshot: it is there', T(c).cells)
    const d = new Person('dan', book({})), e = new Person('eve', book({})); e.c({ op: 'insertRows', sheet: 't', rids: [3010], at: [1] }); e.c({ op: 'setOverrides', sheet: 't', keys: ['k:3010'], v: [{ v: 'SECRET', was: null }] }); later(d, 5); d.c({ op: 'removeColumn', sheet: 't', col: 'k' }); d.merge(e)
    ok(!JSON.stringify(d.store.doc).includes('SECRET'), 'a correction in a column that was deleted here does not come in with its row', T(d).cells)
  }
  { // room for many
    const N = 30_000, big = (): Any => { const d = book({}), t = d.sheets[2]; t.rids = [[1, N]]; t.nextRid = N + 1; t.data = { k: { enc: 'raw', v: Array.from({ length: N }, (_, i) => `t${i}`) }, m: { enc: 'raw', v: Array.from({ length: N }, (_, i) => i) } }; t.cells = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`m:${i + 1}`, { v: -i, was: i }])); return d }
    const took = (f: () => void): number => { const t = performance.now(); f(); return performance.now() - t }, a = new Person('ann', big()), b = new Person('bob', big())
    a.store.commit({ op: 'deleteRows', sheet: 't', rids: Array.from({ length: 3000 }, (_, i) => i * 9 + 1) }); a.store.undo(); const m = a.mail(), ms = took(() => b.hear(m)); ok(ms < 1500, `three thousand rows here and there, deleted and back, heard as edits: no time (${ms.toFixed()} ms)`)
    a.store.commit(col('m', { type: 'text' })); const d = copy(a.store.doc), j = copy(a.sync.toJSON()), s = took(() => b.sync.mergeSnapshot(b.store.doc, d, j)); ok(s < 2000, `a column with six thousand corrections given another type, by snapshot (${s.toFixed()} ms)`); a.mail()
    a.store.commit({ op: 'insertRows', sheet: 't', rids: Array.from({ length: 5000 }, (_, i) => 100_000 + i), at: Array.from({ length: 5000 }, (_, i) => 100 + i) }); const size = JSON.stringify(a.mail()).length; ok(size < 200_000, `five thousand rows put in at one place: a small edit (${size} characters)`)
    const keys = Array.from({ length: 5000 }, (_, i) => a.sync.rowOrderKey('t', 100_000 + i)); ok(keys.every((k, i) => !i || keys[i - 1] < k) && a.sync.rowOrderKey('t', 100) < keys[0] && keys[4999] < a.sync.rowOrderKey('t', 101), '…each in its place')
  }
}

console.log('\nA dataset, and somebody who catches up by a snapshot')
{
  const T = (p: Any): Any => p.store.doc.sheets.find((s: Any) => s.id === 't'), cells = (ks: number[], v: Any[]): Any => ({ op: 'setCells', sheet: 't', col: 'm', rids: ks, v }), cv = (d: Any): Any => convertToRange(d, 't').patches
  const go = (name: string, f: (a: Person, b: Person, c: Person) => void): void => {
    const a = new Person('ann', book({ over: true })), b = new Person('bob', book({ over: true })), c = new Person('cat', book({ over: true })); let threw: Any = null
    try { f(a, b, c) } catch (e) { threw = String((e as Error).stack).slice(0, 300) }
    for (let i = 0; i < 3; i++) for (const p of [a, b, c]) { const m = p.mail(); for (const q of [a, b, c]) if (q !== p) q.hear(m) }
    asked([a, b, c]); const x = [a, b, c].map((p) => shown(p)); ok(!threw && x.every((y) => y === x[0]), name, threw ?? (x[1] !== x[0] ? diff(x[1], x[0]) : diff(x[2], x[0])))
  }
  go('a value cleared, another written, their rows deleted and back: both have what the rows came back with', (a, b) => { a.c(cells([2, 1], [null, 41])); a.c({ op: 'deleteRows', sheet: 't', rids: [1, 2] }); a.store.undo(); b.merge(a) })
  go('a value cleared, and then the column of another type', (a, b) => { a.c(cells([4, 3], [null, 41])); a.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }); b.merge(a) })
  go('rows deleted and back after the column was given another type', (a, b) => { a.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }); a.c({ op: 'deleteRows', sheet: 't', rids: [4, 5] }); a.store.undo(); b.merge(a) })
  go('a cell made bold and a value written, the dataset made a spreadsheet, and back', (a, b) => { a.c({ op: 'setOverrides', sheet: 't', keys: ['m:2'], v: [{ bold: true }] }); a.c(cells([1, 5], [null, 9])); a.c(cv(a.store.doc)); a.store.undo(); b.merge(a) })
  go('a row deleted, and an empty one put in with its number', (a, b) => { a.c({ op: 'deleteRows', sheet: 't', rids: [5] }); a.c({ op: 'insertRows', sheet: 't', rids: [5], at: [1] }); b.merge(a) })
  go('a column put in, and a formula that names it in a column that was given another type then', (a, b) => { a.c({ op: 'addColumn', sheet: 't', column: { id: 'z1', name: 'z1', type: 'text' }, at: 1, data: { enc: 'raw', v: ['1', '2', null, null, null] } }); a.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { formula: '[z1]*2' } }); a.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }); b.merge(a) })
  go('rows put in on a dataset that was a spreadsheet meanwhile, and then the state of somebody who has heard nothing', (a, b, c) => { a.c({ op: 'deleteRows', sheet: 't', rids: [5] }); a.c(cv(a.store.doc)); a.store.undo(); a.c({ op: 'insertRows', sheet: 't', rids: [1060, 1061], at: [1, 2] }); a.merge(b); a.merge(c) })
  go('a column put in on a dataset that is a spreadsheet for somebody else, who hears of it by snapshot; then it is a dataset again', (a, b, c) => { c.c({ op: 'deleteRows', sheet: 't', rids: [2, 3] }); c.store.undo(); a.c(cv(a.store.doc)); const m = a.mail(); b.hear(m); c.c({ op: 'addColumn', sheet: 't', column: { id: 'z7', name: 'z7', type: 'text' }, at: 0, data: { enc: 'raw', v: ['7', '7', null, null, null] } }); b.merge(c); c.hear(m); a.store.undo() })
  go('a comment put on, undone, a snapshot, and redone', (a, b) => { a.c({ op: 'setComment', sheet: 't', id: 'c', comment: { id: 'c', author: 'a', at: '2026-01-01T00:00:00Z', text: 'hello' } }); a.store.undo(); b.merge(a); a.store.redo() })
  { // a column that waits for the dataset, in a file saved while that is a spreadsheet
    const a = new Person('ann', book({ over: true })); let b = new Person('bob', book({ over: true })); for (const v of ['x', 'y', 'z']) b.c({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: [v] }) // (his column is later than her undo)
    b.c({ op: 'deleteRows', sheet: 't', rids: [3] }); b.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }); a.c(cv(a.store.doc)); b.hear(a.mail()); const mine = b.mail(); b = b.reopen('bob2')
    a.store.undo(); b.hear(a.mail()); a.hear(mine); b.hear(a.mail()); asked([a, b]); a.hear(b.mail()); b.hear(a.mail()); ok(shown(a) === shown(b) && T(b)?.columns?.length === 2 && T(b).columns[1].name === 'M', 'a column of another type while the dataset is a spreadsheet elsewhere, the file saved and opened, and it is a dataset again: the column is there, with its name', diff(shown(b), shown(a)))
  }
  { // many rows at once
    const N = 20_000, big = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [{ id: 't', name: 'T', kind: 'table', columns: [{ id: 'a', name: 'a', type: 'number' }], rids: [[1, N]], nextRid: N + 1, steps: [], data: { a: { enc: 'raw', v: Array.from({ length: N }, (_, i) => i) } } }] }), a = new Person('ann', big()), b = new Person('bob', big())
    a.store.commit({ op: 'deleteRows', sheet: 't', rids: Array.from({ length: 1000 }, (_, i) => 2 * i + 1) }); a.store.undo(); const d = copy(a.store.doc), j = copy(a.sync.toJSON()), t = performance.now(); b.sync.mergeSnapshot(b.store.doc, d, j); const ms = performance.now() - t; ok(ms < 1500, `a thousand rows deleted and back, among twenty thousand: a snapshot of it takes no time (${ms.toFixed()} ms)`)
  }
}

// --- random edits -------------------------------------------------------------------------------
const RUNS = Number(process.env.RUNS ?? 120), SEED = Number(process.env.SEED ?? 1), MIN = process.env.MIN ?? ''
const NOD = 'type type formula formula shift shifts plan size hide props names rename drop move dup comment cname', MORE = `${NOD} convert`
/** what an edit may say no to */
const refused = (e: unknown): boolean => /cannot be read as/.test(String(e))
const settings = (R: () => number): Any => ({ names: R() < 0.5, props: R() < 0.5, over: R() < 0.5 })
type Part = { known?: Record<number, string>; name: string; make: (seed: number) => { o: Any; acts: Any[]; why: string | null }; play: (o: Any, acts: Any[], seed: number) => string | null; say?: (a: Any) => string }
const says = (f: () => string | null): string | null => { failed.length = 0; try { return f() ?? (failed.length ? `an edit threw: ${failed[0]}` : null) } catch (e) { return `THREW ${String((e as Error).stack).slice(0, 700)}` } }

/** one person; a colleague hears it bit by bit; at the end one joins by snapshot and one opens the file */
const alone = (name: string, kinds: string, snapshots: boolean, steps: number): Part => {
  const play = (o: Any, acts: Any[]): string | null => says(() => {
    const p = new Person('me', book(o)), b = new Person('you', book(o)), start = shown(p), past: string[] = [], future: string[] = [], sent: Any[] = []
    let now = start
    const tell = (q: Person): void => { const m = p.mail(); sent.push(...m); q.hear(m) }
    for (const a of acts) {
      if (a === 'U') { if (!past.length) continue; p.store.undo(); future.push(now); now = past.pop()!; if (shown(p) !== now) return `an undo does not give what was before${diff(shown(p), now)}` }
      else if (a === 'R') { if (!future.length) continue; p.store.redo(); past.push(now); now = future.pop()!; if (shown(p) !== now) return `a redo does not give what was after${diff(shown(p), now)}` }
      else if (a === 'T') { tell(b); if (shown(b) !== now) return `a colleague has something else${diff(shown(b), now)}` }
      else { const n = p.store.undoStack.length; try { p.c(copy(a)) } catch (e) { if (refused(e)) continue; throw e } if (p.store.undoStack.length === n) continue; past.push(now); future.length = 0; now = shown(p) }
    }
    tell(b); if (shown(b) !== now) return `a colleague has something else at the end${diff(shown(b), now)}`
    const c = new Person('cat', book(o)); if (snapshots) c.merge(p); else c.hear(sent)
    if (shown(c) !== now) return `one who joins ${snapshots ? 'by snapshot' : 'by all edits at once'} has something else${diff(shown(c), now)}`
    const r = p.reopen('me2'); if (shown(r) !== now) return `the reopened file says something else${diff(shown(r), now)}`
    while (past.length) { p.store.undo(); now = past.pop()!; if (shown(p) !== now) return `an undo at the end does not give what was before${diff(shown(p), now)}` }
    const m = p.mail(); for (const [q, w] of [[b, 'the colleague'], [c, 'the one who joined'], [r, 'the reopened file']] as const) { q.hear(m); asked([q, p]); if (shown(q) !== start) return `after undoing all, ${w} has something else${diff(shown(q), start)}` }
    return null
  })
  return { name, play, make: (seed) => {
    afresh()
    const d = dice(seed), { R } = d, o = settings(R), p = new Person('me', book(o)), acts: Any[] = [], versions: Any[] = copy(p.store.doc.sheets)
    const why = says(() => { for (let t = 0; t < steps; t++) {
      const x = R()
      if (x < 0.22) { p.store.undo(); acts.push('U') } else if (x < 0.36) { p.store.redo(); acts.push('R') }
      else { const l = anyStep(p.store.doc, d, 'v', kinds.split(' '), versions); if (!l?.length) continue; acts.push(copy(l)); try { p.c(l) } catch (e) { if (!refused(e)) throw e } if (R() < 0.3) versions.push(...copy(p.store.doc.sheets)) }
      if (R() < 0.4) acts.push('T')
    } return null })
    return { o, acts, why: why ?? play(o, acts) }
  } }
}

/** several people without a room: each hears each other's edits in any order between the others' */
const several = (name: string, kinds: string, actors: number, snap: number, open: number): Part => {
  class Room {
    n = 0; ps: Person[]; mail: Any[][][]; bad: string | null = null
    constructor(o: Any) { this.ps = Array.from({ length: actors }, (_, i) => new Person(`p${i}`, book(o))); this.mail = this.ps.map(() => this.ps.map(() => [])) }
    // (the last sheet stays, and that is said: session.ts `keepOne`)
    post(i: number): void { const p = this.ps[i], m = [...p.mail(), ...copy(p.sync.rescue(p.store.doc))]; if (m.length) this.ps.forEach((_, j) => { if (j !== i) this.mail[j][i].push(m) }) }
    act(a: Any): void {
      const i = a.i, p = this.ps[i]
      if (a.u || a.r) this.bad ??= undone(p, (a.u ? p.store.undoStack : p.store.redoStack).at(-1)?.mark, () => { if (a.u) p.store.undo(); else p.store.redo() }); else if ('m' in a) p.merge(this.ps[a.m])
      else if ('d' in a) { const m = this.mail[i][a.d].shift(); if (m) p.hear(m) }
      else if (a.o) { this.post(i); this.ps[i] = p.reopen(`p${i}x${this.n++}`) }
      else try { p.c(copy(a.p)) } catch (e) { if (!refused(e)) throw e }
      this.post(i)
    }
    end(): string | null {
      for (let k = 0; k < 4; k++) this.ps.forEach((_, i) => this.ps.forEach((_, j) => { while (this.mail[i][j].length) this.act({ i, d: j }) }))
      asked(this.ps)
      for (let k = 0; k < 3; k++) { this.ps.forEach((_, i) => this.post(i)); this.ps.forEach((_, i) => this.ps.forEach((_, j) => { while (this.mail[i][j].length) this.act({ i, d: j }) })); asked(this.ps) }
      if (this.bad) return this.bad
      const s0 = shown(this.ps[0]), q = this.ps.find((p) => shown(p) !== s0)
      if (!q && twice(this.ps[0].store.doc)) return twice(this.ps[0].store.doc)
      return q ? `copies differ (${q.name} above, p0 below)${diff(shown(q), s0)}` : null
    }
  }
  const many = (seed: number): void => { DashSync.many = seed % 3 ? 6 : 1 }
  const say = (a: Any): string => `${NAMES[a.i]} ${a.u ? 'undoes' : a.r ? 'redoes' : 'm' in a ? `catches up by ${NAMES[a.m]}'s snapshot` : 'd' in a ? `hears the next of ${NAMES[a.d]}` : a.o ? 'closes and reopens the file' : JSON.stringify(a.p)}`
  return { name, say, play: (o, acts, seed) => says(() => { many(seed); const w = new Room(o); for (const a of acts) w.act(a); return w.end() }), make: (seed) => {
    afresh()
    const d = dice(seed), { R, I } = d, o = settings(R), w = new Room(o), acts: Any[] = [], versions: Any[] = copy(w.ps[0].store.doc.sheets)
    many(seed)
    const go = (a: Any): void => { acts.push(a); w.act(a) }
    const read = (i: number): void => { for (;;) { const from = w.mail[i].flatMap((q, j) => (q.length ? [j] : [])); if (!from.length) return; go({ i, d: from[I(from.length)] }); if (R() < 0.5) return } }
    let n = 0
    return { o, acts, why: says(() => { for (let t = 0; t < 14; t++) {
      const i = I(actors), p = w.ps[i], x = R()
      if (x < 0.2) go(R() < 0.7 ? { i, u: 1 } : { i, r: 1 })
      else if (x < 0.2 + snap) go({ i, m: (i + 1 + I(actors - 1)) % actors })
      else if (x < 0.2 + snap + open) go({ i, o: 1 })
      else { setRidBlock(1000 * (i + 1) + 10 * ++n); const l = anyStep(p.store.doc, d, 'abcd'[i], kinds.split(' '), versions); if (!l?.length) continue; go({ i, p: copy(l) }); if (R() < 0.2) versions.push(...copy(p.store.doc.sheets)) }
      if (R() < 0.5) read(I(actors))
    } return w.end() }) }
  } }
}

/** real sessions and a relay: people go away and come back, save files and open them, new and old ones */
const inRoom = (name: string, kinds: string, actors: number, attic: boolean): Part => {
  // (who is who decides which of two edits of one moment is the later: the same in every run of a seed)
  const set = (seed: number): void => { mode.actors = actors; mode.attic = attic; DashSync.many = 6; Math.random = dice(seed + 7e6).R }
  const say = (a: Any): string => `${NAMES[a.i]} ${a.k === 'p' ? JSON.stringify(a.p) : ({ net: 'goes offline / comes back', up: 'uploads the snapshot', save: 'saves a file', open: `opens file ${a.f}`, u: 'undoes', r: 'redoes', hear: 'hears one message' } as Any)[a.k]}`
  return { name, say, play: (o, acts, seed) => says(() => { set(seed); const w = new World(o); for (const a of acts) w.act(a); return w.end() }), make: (seed) => {
    afresh()
    set(seed)
    const d = dice(seed), { R, I } = d, o = settings(R), w = new World(o), acts: Any[] = [], versions: Any[] = copy(w.ps[0].store.doc.sheets)
    const go = (a: Any): void => { acts.push(a); w.act(a) }
    let n = 0
    return { o, acts, why: says(() => { for (let t = 0; t < 30; t++) {
      const i = I(actors), p = w.ps[i], x = R()
      if (x < 0.12) go({ i, k: 'net' }); else if (x < 0.17) go({ i, k: 'up' }); else if (x < 0.24) go({ i, k: 'save' })
      else if (x < 0.30) { let f = I(w.files.length); if (R() >= 0.5) { go({ i, k: 'save' }); f = w.files.length - 1 } go({ i, k: 'open', f }) }
      else if (x < 0.44) go({ i, k: R() < 0.7 ? 'u' : 'r' })
      else { setRidBlock(1000 * (i + 1) + 10 * ++n); const l = anyStep(p.store.doc, d, 'abcd'[i], kinds.split(' '), versions); if (!l?.length) continue; go({ i, k: 'p', p: copy(l) }) }
      const j = I(actors); if (R() < 0.6) do { if (!w.ps[j].box.length) break; go({ i: j, k: 'hear' }) } while (R() < 0.7)
    } return w.end() }) }
  } }
}
/** Three people edit a dataset, all of them everywhere, while they take back what they do to it. Whatever a person typed, coloured, corrected, named or emptied last is there
 *  (the latest edit that is no putting back: `from`, `re` and `with` say which those are), what nobody touched is as it was, and no column is empty. */
const takenBack = (name: string): Part => {
  const KINDS = 'hear hear hear hear cell cell clear look plain sum right name rows rows col col col type retype pick else'.split(' '), CONTENT = ['v', 'f']
  const over: Any = { 'm:1': { bold: true }, 'm:2': { bold: true, bg: 'old' }, 'n:3': { bold: true }, 'n:4': { v: 99, was: 14 } }, first: Any = { m: [1, 2, 3, 4, 5, 6], n: [11, 12, 13, 14, 15, 16] }
  const bk = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: {} }, { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }, { id: 'n', name: 'N', type: 'number' }], rids: [[1, 6]], nextRid: 7, steps: [], cells: copy(over), data: { k: { enc: 'raw', v: [...'abcdef'] }, m: { enc: 'raw', v: [...first.m] }, n: { enc: 'raw', v: [...first.n] } } }] })
  const play = (acts: Any[]): string | null => says(() => {
    const ps = NAMES.slice(0, 3).map((n) => new Person(n, bk())), box: Any[][][] = [[], [], []], last = new Map<string, { l: number; a: string; v: Any }>(), retyped = new Set<string>(); let u = 100
    const all = new Map<string, Array<{ l: number; a: string; v: Any }>>()
    const say = (at: string, o: Any, v: Any): void => { (all.get(at) ?? all.set(at, []).get(at)!).push({ l: o.l, a: o.a, v }); newest(at) }
    // (what its writer has taken back does not count, and what was there before it does again)
    const unsay = (at: string, l: number, a: string): void => { const x = all.get(at), i = x?.findIndex((e) => e.l === l && e.a === a) ?? -1; if (i >= 0) x!.splice(i, 1); newest(at) }
    const newest = (at: string): void => { const x = all.get(at)!.slice().sort((p, q) => q.l - p.l || (p.a < q.a ? 1 : -1))[0]; if (x) last.set(at, x); else last.delete(at) }
    const send = (i: number, own = false): void => {
      const m = ps[i].mail()
      if (own) for (const o of m) if (o.op === 'cell' && o.back) { let j = 0; for (const [k, l, a] of o.back) for (let q = 0; q < k; q++) { const at = `${o.col}:${o.rids[j++]}`; if (all.has(at)) unsay(at, l, a) } } else if (!o.from && !o.re && !o.with) { if (o.op === 'cell') o.rids.forEach((r: number, j: number) => say(`${o.col}:${r}`, o, o.v[j])); else if (o.op === 'ovr') o.keys.forEach((k: string, j: number) => { if (o.m[j] & 1) say(`${k} content`, o, o.v[j]); if (o.m[j] & 2) say(`${k} look`, o, o.v[j]) }); else if (o.op === 'set' && o.k === 'name') say(`${o.n.slice(-1)} name`, o, o.v) }
      if (m.length) box.forEach((b, j) => { if (j !== i) b.push(m) })
    }, hear = (i: number): void => { const m = box[i].shift(); if (m) { ps[i].hear(m); send(i) } }
    for (const { k, i, x, y, z } of acts) {
      const p = ps[i], t = p.sh('t'), c = 'mn'[y], rid = 1 + (x % 4), type = t.columns.find((q: Any) => q.id === c)?.type, at = `${c}:${rid}`, there = type && rleHasRid(t.rids, rid), now = t.cells?.[at]; u++
      const go = (a: Any[], how = z): void => { if (!a.length) return; p.c(a); send(i, true); if (how) { p.store.undo(); send(i, true) } if (how === 2) { p.store.redo(); send(i, true) } }
      const put = (o: Any): void => go([{ op: 'setOverrides', sheet: 't', keys: [at], v: [Object.keys(o).length ? o : null] }])
      if (k === 'hear') hear(i)
      else if (k === 'else') go([{ op: 'setTitle', title: `t${u}` }], 0)
      else if ((k === 'cell' || k === 'clear') && there) go([{ op: 'setCells', sheet: 't', col: c, rids: [rid], v: [k === 'clear' ? null : type === 'text' ? String(u) : u] }])
      else if (k === 'look' && there) put({ ...now, bg: `c${u}` })
      else if (k === 'plain' && there && now) { const { bold: _b, bg: _g, ...rest } = now; put(rest) }
      else if (k === 'sum' && there) { const { v: _v, was: _w, ...rest } = now ?? {}; put({ ...rest, f: `=${u}` }) }
      else if (k === 'right' && there) { const { v, f, was: _w, ...rest } = now ?? {}; put(v === undefined && f === undefined ? { ...rest, v: u, was: 1 } : rest) } // (a correction or a formula taken off)
      else if (k === 'name' && type) go([{ op: 'setColumn', sheet: 't', col: c, patch: { name: x < 3 ? `N${u}` : c.toUpperCase() } }])
      else if (k === 'rows') go(deleteRowsAt(t, x, 1), 1)
      else if (k === 'col' && type) go(deleteColumn(t, c), 1)
      else if (k === 'type' && type) { go([{ op: 'setColumn', sheet: 't', col: c, patch: { type: 'text' } }], 1); if (x > 3) go(deleteColumn(p.sh('t'), c), 1) }
      else if (k === 'retype' && type && x < 2) { go([{ op: 'setColumn', sheet: 't', col: c, patch: { type: 'text' } }], 0); retyped.add(c) }
      else if (k === 'pick') { const q = t.columns.find((q: Any) => q.id === 'k'); if (q && !q.kind) go(kindPatches(p.store.doc, t, q, 'multi'), 1) }
    }
    for (let q = 0; box.some((b) => b.length); q++) { if (q > 3000) return 'they never stop answering'; hear(q % 3) }
    const s0 = shown(ps[0], false), o = ps.find((p) => shown(p, false) !== s0), t = ps[0].sh('t'); if (o) return `copies differ${diff(shown(o, false), s0)}`
    const rids = t.rids.flatMap(([a, n]: number[]) => Array.from({ length: n }, (_, j) => a + j)), k = t.columns.find((x: Any) => x.id === 'k'), kv = t.data.k.enc === 'dict' ? t.data.k.idx.map((i: Any) => (i == null ? null : t.data.k.dict[i])) : t.data.k.v
    if (k.kind || kv.join() !== 'a,b,c,d,e,f') return `the column of ${k.kind ?? 'text'} has ${JSON.stringify(kv)}`
    for (const c of ['m', 'n']) {
      // (what is typed or named while somebody gives the column another type is lost)
      const name = t.columns.find((q: Any) => q.id === c)?.name, called = last.get(`${c} name`)?.v ?? c.toUpperCase(); if (!retyped.has(c) && name !== called) return `the name of ${c} is ${name} and not ${called}`
      for (let rid = 1; rid <= 6; rid++) {
        const at = `${c}:${rid}`, v = t.data[c]?.v[rids.indexOf(rid)] ?? null, x = last.get(at), w = x ? x.v : first[c][rid - 1], cell = t.cells?.[at] ?? {}
        if (!(retyped.has(c) && x) && (v === null ? null : Number(v)) !== (w === null ? null : Number(w))) return `${at} is ${v} and not ${w}`
        if (retyped.has(c)) continue
        for (const half of ['content', 'look']) { const e = last.get(`${at} ${half}`), o = (e ? e.v : over[at]) ?? {}, f = (o: Any): string => JSON.stringify((half === 'content' ? CONTENT : ['bg', 'bold']).map((k) => o[k] ?? null)); if (f(cell) !== f(o)) return `${at} has as ${half} ${f(cell)} and not ${f(o)}` }
      }
    }
    return null
  })
  return { name, say: (a) => `${NAMES[a.i]} ${a.k} ${a.x} ${'mn'[a.y]}${['', ', undone', ', undone and redone'][a.z]}`, play: (_o, acts) => play(acts), make: (seed) => { afresh(); const { I } = dice(seed), acts = Array.from({ length: 14 }, () => ({ k: KINDS[I(KINDS.length)], i: I(3), x: I(6), y: I(2), z: [0, 0, 1, 1, 2][I(5)] })); return { o: {}, acts, why: play(acts) } } }
}
const rleHasRid = (l: number[][], rid: number): boolean => l.some(([a, n]) => rid >= a && rid < a + n)
const parts: Record<string, Part> = {
  // (about 3 in 1,000: a cell that was emptied has its value again when others have rows and columns back at that moment; older than this part)
  back: { ...takenBack('three people, and what one takes back while another edits it: nothing is lost'), known: { 119: 'n:4 is 14 and not null' } },
  alone: alone('one person, every kind of edit', `${MORE} old`, true, 14), long: alone('one person, thirty steps', `${MORE} old`, true, 30), data: alone('one person, and the dataset too', `${MORE} old tcell tcols trows tover ttype cname tform trule`, false, 12),
  dsnap: alone('one person, the dataset, and joining by snapshot', `${MORE} old tcell tcols trows tover ttype cname tform trule`, true, 12), dtwo: several('two people, datasets, snapshots and reopened files', 'type shift tcell tcell trows trows tcols tover ttype cname tform comment', 2, 0.15, 0.1),
  dthree: several('three people, datasets, snapshots and reopened files', 'type tcell tcell trows trows tcols tover convert', 3, 0.15, 0.1), droom: inRoom('two people in a room, datasets, with files', 'type tcell tcell trows trows tcols tover ttype convert', 2, false),
  dkind: several('two people, kinds of columns, formulas and totals, snapshots and reopened files', 'tkind tkind tplain ttotal tchoice tcell trows tcols ttype tover trule convert', 2, 0.15, 0.1),
  dkind3: several('three people, the same', 'tkind tkind tplain tchoice tcell trows tcols ttype convert', 3, 0.15, 0.1),
  three: several('three people, a dataset that is converted again and again', `${MORE} convert tcell trows tcols comment cname tform trule`, 3, 0, 0), snaps: several('two people, snapshots and reopened files', MORE, 2, 0.15, 0.1),
  room: inRoom('two people in a room, with files', `${MORE} old`, 2, false), room3: inRoom('three people in a room', MORE, 3, false), attic: inRoom('files too full for the deleted sheets', `${MORE} old`, 2, true),
}
{ // (found by the random runs)
  const acts = [['col', 1, 4, 0], ['col', 0, 5, 1], ['sum', 2, 2, 1], ['pick', 0, 2, 0], ['col', 2, 2, 1], ['col', 1, 3, 1], ['pick', 2, 0, 0]].map(([k, i, x, y]) => ({ k, i, x, y, z: 0 })), why = parts.back.play({}, acts, 1)
  ok(!why, 'three people have the same column back, with a formula in a bold cell of it: the answers come to an end, and nothing is lost', why)
}
if (MIN) {
  const [k, s] = MIN.split(':'), P = parts[k], seed = Number(s), m = P.make(seed)
  if (!m.why) console.log(`${MIN} passes`)
  else { const kind = m.why.slice(0, 24), f = (a: Any[]): boolean => !!P.play(m.o, a, seed)?.startsWith(kind), l = f(m.acts) ? shrink(m.acts, f) : m.acts; console.log(`${MIN} ${JSON.stringify(m.o)}\n  ${l.map((a) => (P.say ? P.say(a) : JSON.stringify(a))).join('\n  ')}\n  ${P.play(m.o, l, seed) ?? `(does not fail when it is played again) ${m.why}`}`) }
  process.exit(1)
}
{
  // (found by the random runs) A step of several patches says places as they are after each of them.
  for (const [v, said] of [[null, 0], [{ v: 'ann' }, 1]] as Any) {
    const bk = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 }, D6: { v: 'six' } } }] }), a = new Person('ann', bk()), b = new Person('bob', bk())
    a.c([{ op: 'setCanvasCells', sheet: 's', cells: { D8: v } }, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -2 }]); b.hear(a.mail()); b.c({ op: 'setCanvasCells', sheet: 's', cells: { D6: { v: 'bob' } } }); a.hear(b.mail()); a.store.undo(); b.hear(a.mail())
    ok([a, b].every((p) => p.sh().cells[said ? 'D6' : 'D8']?.v === 'bob') && a.refusedN === said, `a cell ${v ? 'written' : 'cleared'} and rows above it deleted in one step, and a colleague writes there: the undo ${v ? 'is refused' : 'leaves it'}`, [a.refusedN, a.sh().cells, b.sh().cells])
  }
}
console.log('\nRandom edits')
for (const [k, P] of Object.entries(parts)) {
  if (process.env.PART && !process.env.PART.split(',').includes(k)) continue
  const n = Math.ceil(RUNS * (k === 'long' || k.startsWith('room') || k === 'attic' ? 0.5 : 1)), bad: string[] = []
  let first = '', not = 0
  for (let seed = SEED; seed < SEED + n; seed++) { const { why } = P.make(seed); if (P.known?.[seed]) { not++; ok(!!why?.includes(P.known[seed]), `(a known limit, ${k}:${seed}: ${P.known[seed]}; when it holds, take it off the list)`, why); continue } if (why) { first ||= why; bad.push(`${k}:${seed}`) } }
  ok(!bad.length, `${P.name}: ${n - not - bad.length} of ${n - not}`, `${bad.slice(0, 12).join(' ')}\n        ${first}`)
}

console.warn = warn
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
