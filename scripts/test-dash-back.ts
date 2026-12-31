#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT AN UNDO BRINGS BACK GOES BACK TO ITS PLACE, whoever has worked beside it since: a row of a dataset between
// the rows it stood between, a column with each value in its own row, a tab among the tabs that are there. What
// cannot be done whole is refused, says so, and does not stand in the way of the step before it.
//
//   node scripts/test-dash-back.ts
import { Person, copy, type Any } from './lib/dash-people.ts'
const { deleteRowsAt, insertRowsAt, deleteColumn, moveColumn, setRidBlock } = await import('../dash/src/rowcol.ts') as Any
const { convertToRange } = await import('../dash/src/tableize.ts') as Any
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${JSON.stringify(more).slice(0, 700)}`}`) }
const book = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
  { id: 't', name: 'T', kind: 'table', rids: [[1, 6]], nextRid: 7, steps: [], columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }, { id: 'z', name: 'Z', type: 'text' }], data: { k: { enc: 'raw', v: [...'abcdef'] }, m: { enc: 'raw', v: [1, 2, 3, 4, 5, 6] }, z: { enc: 'dict', dict: ['x', 'y'], idx: [0, 1, 0, 1, 0, 1] } }, cells: { 'm:3': { v: 33, was: 3 } } },
  { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, A4: { v: 4 }, C2: { f: '=SUM(A1:A4)' } } }, { id: 'x', name: 'X', kind: 'canvas', cells: {} }, { id: 'y', name: 'Y', kind: 'canvas', cells: {} } ] })
const people = (n = 2): Any[] => ['ann', 'bob', 'cat'].slice(0, n).map((k) => new Person(k, book()))
const swap = (...ps: Any[]): void => { const m = ps.map((p) => p.mail()); ps.forEach((p, i) => m.forEach((x, j) => { if (i !== j) p.hear(x) })) }
const vals = (p: Any, c: string): Any[] => { const d = p.sh('t').data[c]; return !d ? [] : d.enc === 'dict' ? d.idx.map((i: Any) => (i === null ? null : d.dict[i])) : d.v }
const rows = (p: Any): string => vals(p, 'k').map((v) => v ?? '_').join('')
const all = (ps: Any[], get: (p: Any) => string, want: string, msg: string, refused = 0): void => ok(ps.every((p) => get(p) === want) && ps[0].refusedN === refused, msg, [ps.map(get), want, ps[0].refusedN])
const del = (p: Any, v: string, n = 1): void => p.c(deleteRowsAt(p.sh('t'), rows(p).indexOf(v), n)), add = (p: Any, before: string, v: string): void => { setRidBlock(1000 * (p.name.charCodeAt(0) - 96)); const at = rows(p).indexOf(before), l = insertRowsAt(p.sh('t'), at, 1); p.c([{ ...l[0], values: { k: [v] } }]) }
const undo = (p: Any): void => { p.store.undo() }
const start = (name: string): void => console.log(name)

start('A row of a dataset')
for (const [what, bob, want] of [
  ['one above it deleted', (b: Any) => del(b, 'a'), 'bcdef'], ['one put in above', (b: Any) => add(b, 'a', 'X'), 'Xabcdef'], ['the one before it deleted', (b: Any) => del(b, 'b'), 'acdef'], ['the one after it deleted', (b: Any) => del(b, 'd'), 'abcef'],
  ['both beside it deleted', (b: Any) => { del(b, 'b'); del(b, 'd') }, 'acef'], ['all the others deleted', (b: Any) => { del(b, 'a', 2); del(b, 'd', 3) }, 'c'], ['three put in above, two deleted', (b: Any) => { add(b, 'b', 'X'); add(b, 'b', 'Y'); add(b, 'b', 'Z'); del(b, 'a'); del(b, 'e') }, 'XYZbcdf'],
] as Any) {
  const [a, b, c] = people(3); del(a, 'c'); swap(a, b, c); bob(b); swap(a, b, c); undo(a); swap(a, b, c); all([a, b, c], rows, want, `deleted, then ${what} by a colleague, and undone`)
  a.store.redo(); swap(a, b, c); all([a, b, c], rows, want.replace('c', ''), '…done again'); undo(a); swap(a, b, c); all([a, b, c], rows, want, '…and undone again'); ok(vals(a, 'm')[rows(a).indexOf('c')] === 3 && a.sh('t').cells['m:3']?.v === 33, '…with its values', [vals(a, 'm'), a.sh('t').cells])
}
{
  const [a, b] = people(); del(a, 'b'); del(a, 'd'); del(a, 'e'); swap(a, b); del(b, 'a'); add(b, 'f', 'X'); swap(a, b); undo(a); swap(a, b); all([a, b], rows, 'cXef', 'three deleted one after another, a row deleted and one put in by a colleague: the last one back'); undo(a); swap(a, b); all([a, b], rows, 'cdXef', '…the one before'); undo(a); swap(a, b); all([a, b], rows, 'bcdXef', '…and the first')
  const [c, d] = people(); del(c, 'b', 3); swap(c, d); del(d, 'a'); swap(c, d); undo(c); swap(c, d); all([c, d], rows, 'bcdef', 'three deleted at once'); 
  const [e, f] = people(); add(e, 'd', 'N'); swap(e, f); del(f, 'a'); swap(e, f); undo(e); swap(e, f); e.store.redo(); swap(e, f); all([e, f], rows, 'bcNdef', 'a new row undone and done again')
  const [g, h] = people(); del(g, 'c'); swap(g, h); del(h, 'a'); undo(g); swap(g, h); all([g, h], rows, 'bcdef', 'undone at the moment the colleague deletes one')
}
for (const [x, y] of ['cd', 'dc']) { const [a, b] = people(); del(a, x); del(b, y); swap(a, b); undo(a); undo(b); swap(a, b); all([a, b], rows, 'abcdef', `two people each delete one, and both undo at the same moment (${x}, ${y})`) }
start('A column of a dataset')
{
  const cols = (p: Any): string => p.sh('t').columns.map((c: Any) => c.id).join(''), m = (p: Any): string => `${cols(p)} ${rows(p)} ${vals(p, 'm').map((v) => v ?? '_').join('')}`
  for (const [what, bob, want] of [['a row above deleted', (b: Any) => del(b, 'b'), 'kmz acdef 13456'], ['a row put in', (b: Any) => add(b, 'b', 'X'), 'kmz aXbcdef 1_23456'], ['the column before it deleted', (b: Any) => b.c(deleteColumn(b.sh('t'), 'z')), 'km abcdef 123456'], ['the column after it moved to the front', (b: Any) => b.c(moveColumn(b.sh('t'), 'z', 0)), 'zkm abcdef 123456'], ['a column put in at the front', (b: Any) => b.c({ op: 'addColumn', sheet: 't', column: { id: 'n', name: 'N', type: 'text' }, at: 0 }), 'nkmz abcdef 123456']] as Any) {
    const [a, b, c] = people(3); a.c(deleteColumn(a.sh('t'), 'm')); swap(a, b, c); bob(b); swap(a, b, c); undo(a); swap(a, b, c); all([a, b, c], m, want, `deleted, then ${what} by a colleague, and undone`)
    if (what.startsWith('a row above')) { undo(b); swap(b, a, c); all([a, b, c], m, 'kmz abcdef 123456', '…and the row back too, with its value in that column') }
  }
  const [a, b] = people(); a.c(moveColumn(a.sh('t'), 'z', 0)); swap(a, b); b.c({ op: 'addColumn', sheet: 't', column: { id: 'n', name: 'N', type: 'text' }, at: 2 }); swap(a, b); undo(a); swap(a, b); all([a, b], cols, 'knmz', 'moved, a column put in by a colleague, and undone')
  const [c, d] = people(); c.c(moveColumn(c.sh('t'), 'z', 0)); swap(c, d); d.c(moveColumn(d.sh('t'), 'z', 2)); swap(c, d); undo(c); swap(c, d); all([c, d], cols, 'kmz', 'moved, and moved elsewhere by a colleague: it stays, and says so', 1)
}
{
  const [a, b, c] = people(3); b.c(deleteColumn(b.sh('t'), 'm')); c.c(convertToRange(c.store.doc, 't').patches); const m1 = c.mail(); a.hear(m1); c.store.undo(); const m2 = c.mail(); a.hear(m2); a.c({ op: 'setCells', sheet: 't', col: 'm', rids: [2], v: [101] }); a.c({ op: 'setOverrides', sheet: 't', keys: ['m:4'], v: [{ v: 44, was: 4 }] }); const v = a.mail(); b.hear(v); b.hear(m1); b.hear(m2); const d = b.mail(); a.hear(d); c.hear(d); c.hear(v)
  const told: string[] = []; a.sync.onTaken = (x: Any) => told.push(...x.said); swap(a, b, c); swap(a, b, c)
  ok([a, b, c].every((p) => !p.sh('t').columns.some((x: Any) => x.id === 'm')) && told.join() === '101,44', 'a column that Bob deleted while Cat made a spreadsheet of the dataset and back stays deleted, and Ann, who typed in it, is told', [a, b, c].map((p) => p.sh('t').columns.map((x: Any) => x.id).join()).concat(told))
}
start('A tab')
{
  const tabs = (p: Any): string => p.store.doc.sheets.map((s: Any) => s.id).join(''), move = (p: Any, order: string): void => p.c({ op: 'reorderSheets', order: [...order] }), put = (p: Any, id: string, at: number): void => p.c({ op: 'setSheet', id, sheet: { id, name: id.toUpperCase(), kind: 'canvas', cells: {} }, at })
  for (const [what, bob, want] of [['a tab put in', (b: Any) => put(b, 'n', 1), 'ntsxy'], ['a tab deleted', (b: Any) => b.c({ op: 'setSheet', id: 's' }), 'txy'], ['the one before its place deleted', (b: Any) => b.c({ op: 'setSheet', id: 'x' }), 'tsy'], ['another one moved', (b: Any) => move(b, 'ysxt'), 'sxyt'], ['a tab renamed', (b: Any) => b.c({ op: 'setSheetProps', sheet: 's', props: { name: 'New' } }), 'tsxy']] as Any) {
    const [a, b, c] = people(3); move(a, 'ytsx'); swap(a, b, c); bob(b); swap(a, b, c); undo(a); swap(a, b, c); all([a, b, c], tabs, want, `moved to the front, then ${what} by a colleague, and undone`)
  }
  const [a, b] = people(); a.c({ op: 'setCanvasCells', sheet: 's', cells: { B1: { v: 'x' } } }); move(a, 'ytsx'); swap(a, b); move(b, 'tsyx'); swap(a, b); undo(a); swap(a, b); all([a, b], tabs, 'tsyx', 'moved, and moved elsewhere by a colleague: it stays, and says so', 1)
  undo(a); swap(a, b); all([a, b], (p) => String(p.sh('s').cells.B1?.v), 'undefined', '…and the step before it can still be undone', 1)
  const [c, d] = people(); move(c, 'ytsx'); swap(c, d); d.c({ op: 'setSheet', id: 'y' }); swap(c, d); undo(c); swap(c, d); all([c, d], tabs, 'tsx', 'moved, and deleted by a colleague: nothing to move back, and says so', 1)
}
start('A new row or column that a colleague has given a size')
for (const [axis, z] of [['row', { rows: { 3: 40 } }], ['col', { cols: { C: 140 } }]] as Any) {
  const [a, b] = people(); a.c({ op: 'shiftCanvas', sheet: 's', axis, at: 1, count: 2 }); swap(a, b); b.c({ op: 'setCanvasSizes', sheet: 's', ...z }); swap(a, b); undo(a); swap(a, b)
  ok([a, b].every((p) => JSON.stringify([p.sh('s').rows ?? null, p.sh('s').cols ?? null]) === (axis === 'row' ? '[{"2":40},null]' : '[null,{"B":140}]')) && a.kept === 1 && !a.refusedN, `${axis}: that one stays, the other goes, and it is said`, [a.sh('s'), a.kept, a.refusedN])
}
{
  const [a, b] = people(), put = (p: Any, v: string): void => { p.c({ op: 'setCanvasCells', sheet: 's', cells: { B3: { v } } }); swap(a, b) }; a.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: 1 }); swap(a, b); put(b, 'Bob'); put(a, 'Ann'); undo(a); swap(a, b); undo(a); swap(a, b)
  ok([a, b].every((p) => p.sh('s').cells.B3?.v === 'Bob') && a.kept === 1, 'a new row, a colleague types in it, she types over that and undoes both: the row stays with what the colleague wrote', [a.sh('s').cells, a.kept])
}
start('A row under a table that somebody has made since')
{
  const table = (r: number, c = 0): Any => ({ op: 'setSheet', id: 'p', sheet: { id: 'p', name: 'P', kind: 'table', placed: { on: 's', r, c }, rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'k', name: 'K', type: 'text' }], data: { k: { enc: 'raw', v: ['p', 'q', 'r'] } } } }), S = (p: Any): string => JSON.stringify([p.sh('p')?.placed, Object.keys(p.sh('s').cells).sort()])
  const row = { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 5, count: 2 }
  { const [a, b] = people(); a.c({ op: 'setCanvasCells', sheet: 's', cells: { H1: { v: 'x' } } }); a.c(copy(row)); swap(a, b); b.c(table(5)); swap(a, b); const was = S(a); undo(a); swap(a, b); all([a, b], S, was, 'rows put in, a table made on them by a colleague: the rows stay, and it says so', 1); undo(a); swap(a, b); ok(!a.sh('s').cells.H1 && !b.sh('s').cells.H1 && a.refusedN === 1, '…and the step before can still be undone', a.sh('s').cells) }
  { const [a, b] = people(); a.c({ op: 'setCanvasCells', sheet: 's', cells: { H9: { v: 'x' } } }); a.c(copy(row)); swap(a, b); b.c(table(5)); swap(a, b); undo(a); undo(a); swap(a, b); ok([a, b].every((p) => !p.sh('s').cells.H11 && !p.sh('s').cells.H9) && a.refusedN === 1, '…also when it was about a cell below them, which is two rows further down', a.sh('s').cells) }
  { const [a, b] = people(); a.c(copy(row)); swap(a, b); b.c(table(8)); swap(a, b); undo(a); swap(a, b); ok(!a.refusedN && [a, b].every((p) => p.sh('p').placed.r === 6), 'a table made below them goes up with the rest', [a.refusedN, a.sh('p').placed]) }
  { const [a, b] = people(); a.c({ ...row, axis: 'col', at: 1 }); swap(a, b); b.c(table(8, 1)); swap(a, b); undo(a); swap(a, b); ok(a.refusedN === 1 && b.sh('p').placed.c === 1, 'the same for columns', [a.refusedN, a.sh('p').placed]) }
}
start('Names defined at the same moment')
for (const flip of [false, true]) {
  const ps = people(3), [a, b, c] = flip ? [ps[1], ps[0], ps[2]] : ps, def = (p: Any, k: string, ref: string): void => p.c({ op: 'setDocProps', props: { names: { ...p.store.doc.names, [k]: { ref } } } }), N = (p: Any): string => Object.entries(p.store.doc.names ?? {}).map(([k, d]: Any) => `${k}=${d.ref}`).sort().join(' ')
  def(a, 'mine', 'S!A1'); def(b, 'yours', 'S!A2'); swap(...ps); undo(a); swap(...ps); all([a, b, c], N, 'yours=S!A2', `${a.name} takes hers back: ${b.name}'s stays`)
  a.store.redo(); swap(...ps); all([a, b, c], N, 'mine=S!A1 yours=S!A2', '…and done again both are there')
}
start('What is typed in a dataset at the moment it goes')
{
  const told = (p: Any): Any[] => { const l: Any[] = []; p.sync.onTaken = (s: Any) => l.push([s.axis, ...s.said]); return l }, type = (p: Any, rid: number, v: string): void => p.c({ op: 'setCells', sheet: 't', col: 'k', rids: [rid], v: [v] })
  { const [a, b] = people(), l = told(b), m = told(a); a.c(convertToRange(a.store.doc, 't').patches); type(b, 2, 'BOB'); b.c({ op: 'setOverrides', sheet: 't', keys: ['m:4'], v: [{ v: 777 }] }); swap(a, b); ok(JSON.stringify(l) === '[["range","BOB","777"]]' && !m.length, 'made a spreadsheet: Bob is told what is not in it', [l, m]); undo(a); swap(a, b); ok([a, b].every((p) => vals(p, 'k')[1] === 'BOB' && p.sh('t').cells['m:4']?.v === 777), '…and it is there when Ann undoes that', [vals(b, 'k'), b.sh('t').cells]) }
  { const [a, b] = people(), l = told(b); type(b, 2, 'BOB'); swap(a, b); a.c(convertToRange(a.store.doc, 't').patches); swap(a, b); ok(!l.length && b.sh('t').cells.A3?.v === 'BOB', 'typed before, and in it: nothing is said', [l, b.sh('t').cells]) }
  { const [a, b] = people(), l = told(b); del(a, 'b'); type(b, 2, 'BOB'); swap(a, b); ok(JSON.stringify(l) === '[["row","BOB"]]', 'its row deleted: he is told', l); undo(a); swap(a, b); all([a, b], (p) => vals(p, 'k').join(''), 'aBOBcdef', '…and it comes back') }
  { const [a, b] = people(); a.c({ op: 'setOverrides', sheet: 't', keys: ['m:3'], v: [{ v: 33, was: 3, bold: true }] }); swap(a, b); del(a, 'c'); b.c({ op: 'setOverrides', sheet: 't', keys: ['m:3'], v: [{ f: '=K+1', bold: true }] }); swap(a, b); undo(a); swap(a, b); all([a, b], (p) => JSON.stringify(Object.entries(p.sh('t').cells?.['m:3'] ?? {}).sort()), '[["bold",true],["f","=K+1"]]', 'a correction written at that moment in a row that comes back') }
  { const [a, b] = people(), l = told(b); a.c(deleteColumn(a.sh('t'), 'k')); type(b, 2, 'BOB'); swap(a, b); ok(JSON.stringify(l) === '[["col","BOB"]]', 'its column deleted: he is told', l); undo(a); swap(a, b); all([a, b], (p) => vals(p, 'k').join(''), 'aBOBcdef', '…and it comes back') }
  { const [a, b] = people(), l = told(b); a.c({ op: 'setSheet', id: 't' }); type(b, 2, 'BOB'); swap(a, b); ok(JSON.stringify(l) === '[["sheet","BOB"]]', 'its tab deleted: he is told', l); undo(a); swap(a, b); all([a, b], (p) => vals(p, 'k').join(''), 'aBOBcdef', '…and it comes back') }
}
start('What a colleague does to a dataset, or a column, at the moment it goes')
{
  const view = (p: Any): string => { const t = p.sh('t'); return t?.kind === 'table' ? t.columns.map((c: Any) => `${c.name}:${c.type}${c.formula ? `=${c.formula}` : `[${vals(p, c.id).map((v) => v ?? '_').join('')}]`}`).join(' ') : 'no dataset' }
  const conv = (p: Any): void => p.c(convertToRange(p.store.doc, 't').patches), gone = (p: Any): void => p.c({ op: 'setSheet', id: 't' }), noC = (p: Any): void => p.c(deleteColumn(p.sh('t'), 'c'))
  const set = (col: string, patch: Any) => (p: Any): void => p.c({ op: 'setColumn', sheet: 't', col, patch })
  const doc = (p: Any): void => p.c({ op: 'addColumn', sheet: 't', column: { id: 'c', name: 'Calc', type: 'number', formula: 'M*2' }, at: 2 })
  const base = 'K:text[abcdef] M:number[123456] Calc:number=M*2 Z:number['
  for (const [what, bob, how, want] of [
    ['a formula changed', set('c', { formula: 'M*3' }), [conv, gone, noC], ['K:text[abcdef] M:number[123456] Calc:number=M*3']],
    ['a column renamed', set('c', { name: 'Mine' }), [conv, gone, noC], ['K:text[abcdef] M:number[123456] Mine:number=M*2']],
    ['the column that a formula reads renamed, and that formula changed', (p: Any) => { set('m', { name: 'Much' })(p); set('c', { formula: 'Much*3' })(p) }, [conv, gone, noC], ['K:text[abcdef] Much:number[123456] Calc:number=Much*3']],
    ['a column made another type', (p: Any) => set('z', { type: 'text' })(p), [conv, gone], ['K:text[abcdef] M:number[123456] Calc:number=M*2 Z:text[']],
    ['a row put in with values', (p: Any) => { p.c({ op: 'insertRows', sheet: 't', rids: [77], at: [2], values: { k: ['X'], m: [9] } }); p.c({ op: 'setCells', sheet: 't', col: 'm', rids: [77], v: [8] }) }, [conv, gone], ['K:text[abXcdef] M:number[1283456] Calc:number=M*2']],
    ['a row deleted', (p: Any) => del(p, 'b'), [conv, gone], ['K:text[acdef] M:number[13456] Calc:number=M*2']],
    ['a column put in with values', (p: Any) => p.c({ op: 'addColumn', sheet: 't', column: { id: 'n', name: 'New', type: 'text' }, at: 1, data: { enc: 'raw', v: ['p', 'q', 'r', 's', 't', 'u'] } }), [conv, gone], ['K:text[abcdef] New:text[pqrstu] M:number[123456] Calc:number=M*2']],
    ['a column put in and typed in', (p: Any) => { p.c({ op: 'addColumn', sheet: 't', column: { id: 'n', name: 'New', type: 'text' }, at: 1, data: { enc: 'raw', v: Array(6).fill(null) } }); p.c({ op: 'setCells', sheet: 't', col: 'n', rids: [2], v: ['q'] }) }, [conv, gone], ['K:text[abcdef] New:text[_q____] M:number[123456] Calc:number=M*2']],
    ['a column deleted', (p: Any) => p.c(deleteColumn(p.sh('t'), 'z')), [conv, gone], ['K:text[abcdef] M:number[123456] Calc:number=M*2$']],
  ] as Any) for (const act of how) for (const first of [0, 1]) {
    const [x, y, c] = people(3), [a, b] = first ? [y, x] : [x, y]; doc(a); swap(a, b, c); act(a); bob(b); const m = [a.mail(), b.mail()]; b.hear(m[0]); a.hear(m[1]); c.hear(m[first]); c.hear(m[1 - first]); undo(a); swap(a, b, c)
    const v = view(a), w = want[0]; ok([b, c].every((p) => view(p) === v) && (w.endsWith('$') ? v === w.slice(0, -1) : v.startsWith(w)) && !a.refusedN, `${act === conv ? 'made a spreadsheet' : act === gone ? 'the tab deleted' : 'the column deleted'} and undone, ${what} meanwhile${first ? ' (by the other one)' : ''}`, [a, b, c].map(view).concat(a.refusedN))
  }
  for (const act of [conv, gone]) { const [a, b, c] = people(3); doc(a); a.c({ op: 'setCanvasCells', sheet: 's', cells: { E1: { f: '=SUM(T[M])+SUM(T[Calc])' } } }); swap(a, b, c); act(a); set('m', { name: 'Calc' })(b); set('c', { name: 'M' })(b); swap(a, b, c); undo(a); swap(a, b, c); ok([a, b, c].every((p) => view(p).startsWith('K:text[abcdef] Calc2:number[123456] M:number=Calc2*2') && p.sh('s').cells.E1.f === '=SUM(T[Calc2])+SUM(T[M])'), 'two columns have changed names: a formula on another sheet reads what it read', [a, b, c].map((p) => [view(p), p.sh('s').cells.E1.f])) }
  { const [a, b] = people(); conv(a); b.c({ op: 'insertRows', sheet: 't', rids: [77], at: [2], values: { k: ['X'] } }); swap(a, b); undo(a); swap(a, b); a.store.redo(); swap(a, b); ok([a, b].every((p) => view(p).startsWith('K:text[abXcdef]')) && a.refusedN === 1, '…and to do it again would drop that row: it is refused, and says so', [view(a), view(b), a.refusedN]) }
  { const [a, b] = people(); conv(a); swap(a, b); undo(a); swap(a, b); a.store.redo(); swap(a, b); ok([a, b].every((p) => view(p) === 'no dataset') && !a.refusedN, '…with nothing of anybody else’s in it, it is done again', [view(a), view(b), a.refusedN]) }
}
{
  const [a, b, c] = people(3), l = (p: Any): string => JSON.stringify(p.sh('t').rids); b.c({ op: 'insertRows', sheet: 't', rids: [2010, 2011], at: [1, 2] }); c.c({ op: 'insertRows', sheet: 't', rids: [3060, 3061], at: [0, 1] }); const m = b.mail(), n = c.mail(); a.hear(n); a.hear(m); b.hear(n); a.c(convertToRange(a.store.doc, 't').patches); undo(a); const u = a.mail(); c.hear(u); c.hear(m); b.hear(u)
  ok(l(a) === l(b) && l(a) === l(c), 'two people put rows in, a third makes a spreadsheet of it and back: one hears of the rows after that, and has them in the same places', [l(a), l(b), l(c)])
}
{
  const [a, b] = people(), l = (p: Any): string => JSON.stringify(p.sh('t').rids); a.c({ op: 'deleteRows', sheet: 't', rids: [6] }); a.c(convertToRange(a.store.doc, 't').patches); undo(a); a.c({ op: 'insertRows', sheet: 't', rids: [6, 7], at: [5, 6] }); swap(a, b); ok(l(a) === '[[1,7]]' && l(b) === l(a), 'a row deleted, a spreadsheet made of it and back, two rows put at its end: at the end for a colleague too', [l(a), l(b)])
}
start('…or is changed')
{
  const told = (p: Any): Any[] => { const l: Any[] = []; p.sync.onTaken = (s: Any) => l.push([s.axis, ...s.said]); return l }, S = (l: Any): string => JSON.stringify(l), conv = (p: Any): void => p.c(convertToRange(p.store.doc, 't').patches)
  const text = (p: Any): void => p.c({ op: 'setColumn', sheet: 't', col: 'm', patch: { type: 'text' } }), put = (p: Any, v: Any, rid = 2): void => p.c({ op: 'setCells', sheet: 't', col: 'm', rids: [rid], v: [v] }), set = (p: Any, col: string, patch: Any): void => p.c({ op: 'setColumn', sheet: 't', col, patch })
  for (const first of [0, 1]) { const ps = people(), [a, b] = first ? [ps[1], ps[0]] : ps, l = told(b), m = told(a); text(a); put(b, 300); swap(a, b); ok(!l.length && !m.length && vals(b, 'm')[1] === '300' && S(vals(a, 'm')) === S(vals(b, 'm')), 'a value typed in a column that a colleague makes text: it stays, for both, so nobody is told anything', [l, m, vals(b, 'm')]) }
  { const [a, b] = people(), l = told(b); put(b, 300); swap(a, b); text(a); swap(a, b); ok(!l.length && String(vals(b, 'm')[1]) === '300', '…typed before, and in it: nothing is said', [l, vals(b, 'm')]) }
  { const [a, b] = people(), l = told(b); a.c({ op: 'addColumn', sheet: 't', column: { id: 'c', name: 'Calc', type: 'number', formula: 'M*2' }, at: 2 }); swap(a, b); conv(a); set(b, 'c', { formula: 'M*3' }); set(b, 'k', { name: 'Word' }); swap(a, b); ok(S(l) === '[["range","M*3","Word"]]', 'a formula and a name given to columns of a dataset that a colleague makes a spreadsheet: he is told', l) }
  { const [a, b] = people(), l = told(b); set(b, 'k', { name: 'Word' }); swap(a, b); conv(a); swap(a, b); ok(!l.length, '…given before: nothing is said', l) }
  { const [a, b] = people(), l = told(b); a.c(deleteColumn(a.sh('t'), 'z')); set(b, 'z', { name: 'Word' }); swap(a, b); ok(S(l) === '[["col","Word"]]', 'a name given to a column that a colleague deletes: he is told', l) }
  // (a type is a word about a column, and no reason to bring it back)
  for (const typed of [false, true]) { const [a, b] = people(), l = told(b), T = (p: Any): string => S([p.sh('t').columns.find((c: Any) => c.id === 'm')?.type, vals(p, 'm')?.slice(0, 3)]); a.c(deleteColumn(a.sh('t'), 'm')); text(b); if (typed) put(b, 'two'); swap(a, b); const gone = [a, b].every((p) => !p.sh('t').columns.some((c: Any) => c.id === 'm')); undo(a); swap(a, b)
    ok(gone && S(l) === (typed ? '[["col","two"]]' : '[["col","M"]]') && T(a) === S(['text', ['1', typed ? 'two' : '2', '3']]) && T(b) === T(a), `a type given to a column that a colleague deletes${typed ? ', and a value typed in it' : ''}: it is deleted, he is told, and undoing the delete brings it back with that type${typed ? ' and the value' : ''}`, [gone, l, T(a), T(b)]) }
  // (it is told until it has been, not for two minutes)
  { const real = Date.now; try { for (const [what, act, axis] of [['the row', (p: Any) => p.c({ op: 'deleteRows', sheet: 't', rids: [2] }), 'row'], ['the column', (p: Any) => p.c(deleteColumn(p.sh('t'), 'm')), 'col'], ['the dataset', (p: Any) => p.c({ op: 'setSheet', id: 't' }), 'sheet']] as Any) for (const heard of [false, true]) {
    Date.now = real; const [a, b] = people(), l = told(b); put(b, 300); if (heard) swap(a, b); Date.now = () => real() + 3_600_000; act(a); swap(a, b)
    ok(S(l) === (heard ? '[]' : `[["${axis}","300"]]`), `a value typed an hour ago, and ${what} deleted by a colleague who ${heard ? 'had heard of it: nothing is said' : 'had not heard of it: he is told'}`, l) } } finally { Date.now = real } }
}
start('An undo made before the colleague’s edit is heard, or after it')
{
  const doc = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
    { id: 't', name: 'Sales', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'a', name: 'Item', type: 'text' }, { id: 'b', name: 'Price', type: 'number' }, { id: 'c', name: 'Qty', type: 'number' }, { id: 'd', name: 'Total', type: 'number', formula: 'Price*Qty' }], data: { a: { enc: 'raw', v: [...'pqrs'] }, b: { enc: 'raw', v: [2, 3, 5, 7] }, c: { enc: 'raw', v: [10, 20, 30, 40] } } }, { id: 'x', name: 'X', kind: 'canvas', cells: { A1: { f: '=SUM(Sales[Price])' } } }] })
  const three = (): Any[] => ['ann', 'bob', 'cat'].map((k) => new Person(k, doc())), set = (col: string, patch: Any): Any => ({ op: 'setColumn', sheet: 't', col, patch }), over = (k: string, v: Any): Any => ({ op: 'setOverrides', sheet: 't', keys: [k], v: [v] })
  const T = (p: Any): string => { const t = p.sh('t'); return t?.kind !== 'table' ? 'none' : JSON.stringify([t.columns.map((c: Any) => [c.name, c.type, c.formula]), rows1(p), vals(p, 'b'), t.cells ?? {}, p.sh('x').cells.A1.f]) }, rows1 = (p: Any): string => vals(p, 'a').join('')
  const acts: Any = { 'made a spreadsheet': (p: Any) => p.c(convertToRange(p.store.doc, 't').patches), 'the tab deleted': (p: Any) => p.c({ op: 'setSheet', id: 't' }), 'the column deleted': (p: Any) => p.c(deleteColumn(p.sh('t'), 'b')) }
  const edits: Any = { 'a value': { op: 'setCells', sheet: 't', col: 'b', rids: [3], v: [1001] }, 'a correction': over('b:3', { v: 1001 }), 'a formula in a cell': over('b:3', { f: '=Qty+1' }), 'a new name': set('b', { name: 'New' }), 'the formula of a column': set('d', { formula: 'Price+5' }) }
  for (const [what, act] of Object.entries(acts) as Any) for (const [edit, e] of Object.entries(edits) as Any) for (const early of [true, false]) {
    const [a, b, c] = three(), only = new Person('one', doc()); only.c(copy(e)); const want = T(only)
    act(a); b.c(copy(e)); if (early) undo(a); else { swap(a, b, c); undo(a) } for (let i = 0; i < 3; i++) swap(a, b, c)
    const ok1 = [a, b, c].every((p) => T(p) === want); a.refusedN = 0; a.store.redo(); swap(a, b, c)
    ok(ok1 && (act === acts['the tab deleted'] || edit === 'the formula of a column' && act === acts['the column deleted'] || (a.refusedN === 1 && [a, b, c].every((p) => T(p) === want))), `${what} and undone ${early ? 'before' : 'after'} ${edit} by a colleague is heard: it is there for everybody, and no redo takes it away`, [want, ...[a, b, c].map(T), a.refusedN])
  }
  for (const n of [0, 1, 3, 7]) for (const early of [true, false]) {
    const [a, b, c] = three(); for (let i = 0; i < 4; i++) a.c({ op: 'insertRows', sheet: 't', rids: [50 + i], at: [4 + i], values: { a: [String(i)] } }); swap(a, b, c)
    acts['made a spreadsheet'](a); b.c({ op: 'insertRows', sheet: 't', rids: [90], at: [n], values: { a: ['X'] } }); const want = rows1(b); if (early) undo(a); else { swap(a, b, c); undo(a) } for (let i = 0; i < 3; i++) swap(a, b, c)
    ok([a, b, c].every((p) => rows1(p) === want), `a row put in at ${n + 1} meanwhile, after others had been put in (${early ? 'heard after the undo' : 'heard before'}): in its place`, [want, ...[a, b, c].map(rows1)])
  }
  for (const [what, act] of [...Object.entries(acts), ['another type', (p: Any) => p.c(set('b', { type: 'text' }))]] as Any) for (const [edit, e] of Object.entries(edits).slice(0, 3) as Any) for (const how of [0, 1, 2]) {
    const [a, b] = three(); b.c(copy(e)); act(a); undo(a); const m = [a.mail(), b.mail()]; if (how === 0) { a.merge(b); b.hear(m[0]) } else if (how === 1) { b.merge(a); a.hear(m[1]) } else { const d = new Person('old', copy(b.store.doc), copy(b.sync.toJSON())); b.merge(a); a.merge(d) }
    for (let i = 0; i < 3; i++) swap(a, b); ok(T(a) === T(b), `${what} and undone, ${edit} by a colleague, and one catches up by a snapshot (${how}): both have the same`, [T(a), T(b)])
  }
  { const [a, b] = three(); a.c({ op: 'setCanvasCells', sheet: 'x', cells: { A2: { f: '=SUM(Sales[Total])' } } }); swap(a, b); acts['made a spreadsheet'](a); b.c(deleteColumn(b.sh('t'), 'd')); swap(a, b); undo(a); swap(a, b); ok([a, b].every((p) => p.sh('x').cells.A2.f === '=SUM(#REF!)'), 'a column deleted meanwhile: what named it says so', [a, b].map((p) => p.sh('x').cells.A2)) }
}
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
