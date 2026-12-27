#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ONE PERSON CUTS AND PASTES CELLS WHILE OTHERS TYPE (docs/dash-collab.md §6.9c, rule 8): everybody ends with the same workbook, what was
// typed is there, and a formula about the cells that went is about their new place, whoever wrote it and when.
//
//   node scripts/test-dash-cellmove-people.ts [first seed] [how many]
//
// Real Store and SyncSession, windows of one computer; what is done before a wait nobody else has heard of.

import { Win, local, settle, sharedBook, until } from './lib/dash-live-room.ts'
const { movedCells, planMove } = await import('../dash/src/cellmove.ts')
const { cellKey, recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts')
local.tabs = true
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b), ok = x === y; if (!ok) failures++; console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${m}${ok ? '' : `: got ${x}, wanted ${y}`}`) }
const at = (k: string): [number, number] => [Number(k.slice(1)) - 1, k.charCodeAt(0) - 65], a1 = (r: number, c: number): string => `${String.fromCharCode(65 + c)}${r + 1}`
const grid = (w: Any, id = 'g'): Any => w.doc.sheets.find((s: Any) => s.id === id)
/** Cut and pasted, as grid.ts does it: two edits, one step of undo. */
function move(w: Any, box: string, cell: string, from = 'g', to = from): void {
  const [a, b = a] = box.split(':').map(at), z = at(cell), m: Any = { from, to, rows: [[a[0], b[0], z[0]]], cols: [[a[1], b[1], z[1]]] }, src = grid(w, from).cells, clip: Any = {}, none: Any = {}
  for (let r = a[0]; r <= b[0]; r++) for (let c = a[1]; c <= b[1]; c++) { const k = a1(r, c); clip[a1(r + z[0] - a[0], c + z[1] - a[1])] = src[k] ? { ...src[k] } : null; if (src[k]) none[k] = null }
  const had = w.store.lastStep()
  if (Object.keys(none).length) w.commit({ op: 'setCanvasCells', sheet: from, cells: none, soft: true })
  const step = w.store.lastStep()
  w.commit([{ op: 'setCanvasCells', sheet: to, cells: movedCells(w.doc, m, clip), moved: m }, ...planMove(w.doc, m)])
  if (step && step !== had) w.store.joined(step)
}
const put = (w: Any, k: string, v: Any, id = 'g'): void => w.commit({ op: 'setCanvasCells', sheet: id, cells: { [k]: typeof v === 'string' && v[0] === '=' ? { f: v } : { v } } })
const shows = (w: Any, k: string, id = 'g'): unknown => { const c = grid(w, id).cells[k]; return c?.f ?? c?.v ?? null }
const value = (w: Any, k: string): unknown => { const [r, c] = at(k); return recalcWorkbook(workbookSources(w.doc)).get('g')?.values.get(cellKey(r, c)) ?? grid(w).cells[k]?.v ?? null }
async function room(cells: Any, n = 2): Promise<Any[]> {
  const b = await sharedBook(); b.collab.on = false
  b.sheets[0].cells = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, typeof v === 'string' && v[0] === '=' ? { f: v } : { v }])); b.sheets.push({ id: 'o', name: 'Other', kind: 'canvas', cells: {} })
  const l = Array.from({ length: n }, () => new Win(b)); await settle(20)
  return l
}
const close = (l: Any[]): void => { for (const w of l) w.session.transports.forEach((q: Any) => q.close()) }
/** `then` with nobody hearing anything of the others; then what each has of the cells asked for, once if it is the same */
async function both(name: string, cells: Any, then: (A: Any, B: Any, C: Any) => void, ask: string[], want: unknown[], more?: (A: Any, B: Any) => Promise<void>): Promise<void> {
  const l = await room(cells, 3), [A, B, C] = l
  then(A, B, C); await until(() => A.see() === B.see() && B.see() === C.see(), 500); await settle(20)
  eq([A.see() === B.see() && B.see() === C.see(), ...ask.map((k) => shows(A, k))], [true, ...want], name)
  await more?.(A, B); close(l)
}
const F = { F1: 3, G1: '=F1+1', F2: '=F1*4', G2: '=F2+100' }

console.log('one moves cells, and others hear of it')
await both('everybody has the formulas that follow', F, (A) => move(A, 'F1', 'I5'), ['F1', 'I5', 'G1', 'F2', 'G2'], [null, 3, '=I5+1', '=I5*4', '=F2+100'], async (A, B) => {
  A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'F1'), shows(B, 'I5'), shows(B, 'G1')], [true, 3, null, '=F1+1'], 'one undo takes back all of it, for everybody')
  A.store.redo(); await settle(40); eq([A.see() === B.see(), shows(B, 'F1'), shows(B, 'I5'), shows(B, 'G1')], [true, null, 3, '=I5+1'], 'and redo')
})
await both('to another sheet', F, (A) => move(A, 'F1', 'B2', 'g', 'o'), ['F1', 'G1'], [null, '=Other!B2+1'])

console.log('\nsomebody types at the same moment')
for (const busy of [false, true]) {
  const later = (A: Any): void => { if (busy) for (let i = 0; i < 5; i++) put(A, 'Z9', i) }, s = busy ? ', by the later clock of the two' : ''
  await both(`over a formula that follows: what was typed stays${s}`, F, (A, B) => { later(A); move(A, 'F1', 'I5'); put(B, 'G1', 'typed') }, ['G1', 'F2'], ['typed', '=I5*4'])
  await both(`…a formula about the cell that went: it follows${s}`, F, (A, B) => { later(A); move(A, 'F1', 'I5'); put(B, 'G1', '=F1*7') }, ['G1', 'I5'], ['=I5*7', 3])
  await both(`…in an empty cell${s}`, F, (A, B) => { later(A); move(A, 'F1', 'I5'); put(B, 'H8', '=SUM($F$1,F2)') }, ['H8'], ['=SUM($I$5,F2)'])
  await both(`in the cell that is cut: it stays there, and what was cut is where it was pasted${s}`, F, (A, B) => { later(A); move(A, 'F1', 'I5'); put(B, 'F1', 9) }, ['F1', 'I5', 'G1'], [9, 3, '=I5+1'])
}
await both('two move two cells that one formula names', { F1: 3, E1: 5, G1: '=F1+E1' }, (A, B) => { move(A, 'F1', 'I5'); move(B, 'E1', 'J7') }, ['G1', 'I5', 'J7'], ['=I5+J7', 3, 5])
{
  const l = await room(F), [A, B] = l
  move(A, 'F1', 'I5'); move(B, 'F1', 'K7'); await settle(60)
  eq([A.see() === B.see(), value(A, 'G1'), value(A, 'F2')], [true, 4, 12], 'two move the same cell to two places: what counts with it has the value'); close(l)
}
await both('a row is put in above it', F, (A, B) => { move(A, 'F1', 'I5'); B.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 2, count: 1 }) }, ['I6', 'G1', 'F2'], [3, '=I6+1', '=I6*4'])
await both('a row is put in, and a formula typed', F, (A, B) => { move(A, 'F1', 'I5'); B.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: 1 }); put(B, 'H8', '=F2') }, ['I6', 'H8'], [3, '=I6'])
await both('two moves, one after the other, and a formula from before both', F, (A, B) => { move(A, 'F1', 'I5'); move(A, 'I5', 'K9'); put(B, 'H8', '=F1') }, ['H8', 'G1'], ['=K9', '=K9+1'])
await both('something else is moved to where it was', { ...F, E1: 7 }, (A, B) => { move(A, 'F1', 'I5'); move(A, 'E1', 'F1'); put(B, 'H8', '=F1+E1') }, ['H8', 'G1'], ['=I5+F1', '=I5+1'])

console.log('\nundo, when somebody has typed')
await both('what somebody typed over such a formula is not taken away', F, (A, B) => { move(A, 'F1', 'I5'); put(B, 'G1', 'typed') }, ['G1'], ['typed'], async (A, B) => { A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'G1'), [shows(B, 'F1'), shows(B, 'I5')]], [true, 'typed', [null, 3]], 'the undo is refused as a whole') })
{
  const l = await room({ F1: 3 }), [A, B] = l
  put(A, 'G1', '=F1+1'); await settle(20); move(A, 'F1', 'I5'); await settle(30); A.store.undo(); A.store.undo(); await settle(40)
  eq([A.see() === B.see(), shows(B, 'G1'), shows(B, 'F1')], [true, null, 3], 'the same person’s steps, one after the other'); close(l)
}
{
  const l = await room({ F1: 3 }), [A, B] = l, t = (w: Any): Any => w.doc.sheets.find((s: Any) => s.id === 't').cells?.['b:2']
  A.commit({ op: 'setOverrides', sheet: 't', keys: ['b:2'], v: [{ f: '=Grid!F1' }] }); await settle(20)
  for (let i = 0; i < 4; i++) put(A, 'Z9', i)
  move(A, 'F1', 'I5'); B.commit({ op: 'setOverrides', sheet: 't', keys: ['b:2'], v: [{ v: 77 }] }); await settle(60)
  eq([A.see() === B.see(), t(A)], [true, { v: 77 }], 'typed over a formula in a dataset at the same moment'); close(l)
}

for (const heard of [true, false]) await both(`the move is taken back${heard ? '' : ' before anybody has heard of it'}: a formula written meanwhile goes back too`, F, (A, B) => { move(A, 'F1', 'I5'); put(B, 'H8', '=F1*7'); if (!heard) A.store.undo() }, ['H8', 'F1'], heard ? ['=I5*7', null] : ['=F1*7', 3], async (A, B) => {
  if (heard) { A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'H8'), value(A, 'H8')], [true, '=F1*7', 21], '…for everybody') }
  A.store.redo(); await settle(40); eq([A.see() === B.see(), shows(B, 'H8'), value(B, 'H8')], [true, '=I5*7', 21], '…and with redo it follows again')
})
await both('one written after it was heard goes back too', F, (A) => move(A, 'F1', 'I5'), ['G1'], ['=I5+1'], async (A, B) => { put(B, 'H8', '=I5*7'); await settle(30); A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'H8')], [true, '=F1*7'], '…once it is undone') })
await both('a formula about the cell that was pasted over, by somebody who did not know: it stays when that is undone', { ...F, I5: 8 }, (A, B) => { move(A, 'F1', 'I5'); put(B, 'H8', '=I5*2') }, ['H8'], ['=I5*2'])
for (const [what, late] of [['the same moment', false], ['before', true]] as const) {
  const l = await room(F), [A, B] = l
  if (late) { put(B, 'G1', 'typed'); await settle(20); move(A, 'F1', 'I5') } else { move(A, 'F1', 'I5'); put(B, 'G1', 'typed') }
  await settle(40); B.store.undo(); await settle(40)
  eq([A.see() === B.see(), shows(A, 'G1'), value(A, 'G1')], [true, '=I5+1', 4], `who typed over such a formula, at ${what}, takes it back: it is there again, and has followed`); close(l)
}
{
  const cells: Any = {}; for (let i = 0; i < 1100; i++) cells[`A${2 * i + 1}`] = i
  const l = await room({ ...cells, G1: '=A1+5' }), [A, B] = l, rows = Array.from({ length: 1100 }, (_, i) => [2 * i, 2 * i, i]), m: Any = { from: 'g', to: 'g', rows, cols: [[0, 0, 9]] }
  A.commit({ op: 'setCanvasCells', sheet: 'g', cells: Object.fromEntries(Object.keys(cells).map((k) => [k, null])), soft: true })
  A.commit([{ op: 'setCanvasCells', sheet: 'g', cells: Object.fromEntries(rows.map(([r], i) => [`J${i + 1}`, { v: cells[`A${r + 1}`] }])), moved: m }, ...planMove(A.doc, m)]); await settle(80)
  eq([A.see() === B.see(), shows(B, 'J1100'), shows(B, 'G1')], [true, 1099, '=J1+5'], 'a cut in 1,100 pieces, as a filter leaves them'); close(l)
}
for (const [what, k, v, want] of [['over a formula that follows', 'G1', 'typed', 'typed'], ['in the cell that was cut', 'F1', 9, 9], ['a formula about it', 'H8', '=F1*7', '=I5*7']] as const) {
  // (they meet through a state, not edit by edit: one of the two was away)
  const l = await room(F), [A, B] = l
  local.tabs = false
  put(A, 'Z9', 1); move(A, 'F1', 'I5'); put(B, k, v); await settle(20)
  const snap = (w: Any): Any => JSON.parse(JSON.stringify({ d: w.doc, s: w.session.state.toJSON() })), a = snap(A), b = snap(B)
  A.session.applySnapshot(b.d, b.s); B.session.applySnapshot(a.d, a.s); await settle(30); local.tabs = true
  const a2 = snap(A), b2 = snap(B); A.session.applySnapshot(b2.d, b2.s); B.session.applySnapshot(a2.d, a2.s); await settle(30)
  eq([A.see() === B.see(), shows(A, k), shows(A, 'I5')], [true, want, 3], `who was away had typed ${what}`)
  A.store.undo(); await settle(30)
  eq([A.see() === B.see(), k === 'H8' ? value(A, 'H8') : shows(A, k)], [true, k === 'H8' ? 21 : want], '…and an undo takes nothing of it away'); close(l)
}

{
  const l = await room({ F3: 1, F4: 1, F5: 1, F6: 1, F8: 100, F9: 100, G1: '=SUM(F3:F6)', G2: '=F5' }), [A] = l
  A.commit({ op: 'setSheetProps', sheet: 'g', props: { 'chart:x': { kind: 'bar' }, 'chartAt:x': { r: 9, c: 9, dx: 0, dy: 0, w: 300, h: 200 }, 'chartData:x': { series: [{ id: 'a', values: 'F5:F6' }] }, pageSetup: { printArea: 'F5:F6' } } })
  const was = JSON.stringify(grid(A)); move(A, 'F8:F9', 'F5'); A.store.undo(); const one = JSON.stringify(grid(A)); A.store.redo(); A.store.undo()
  const sorted = (s: string): string => JSON.stringify(Object.entries(JSON.parse(s).cells).sort()) + JSON.stringify(JSON.parse(s)['chartData:x']) + JSON.stringify(JSON.parse(s).pageSetup)
  eq([sorted(one) === sorted(was), sorted(JSON.stringify(grid(A))) === sorted(was), shows(A, 'G1')], [true, true, '=SUM(F3:F6)'], 'undone, a sum, a chart and a print area that take in the place it was pasted on are as they were'); close(l)
}
await both('a range that somebody writes after the move, and the move taken back: it stays', { F1: 1, F2: 10, F3: 100, F4: 1000 }, (A) => move(A, 'F1', 'F5'), [], [], async (A, B) => { put(B, 'H8', '=SUM(F1:F5)'); await settle(30); A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'H8'), value(B, 'H8')], [true, '=SUM(F1:F5)', 1111], '…with all that is in it') })
await both('a range whose end followed, and the move taken back', { F1: 1, F5: 5, F7: 70 }, (A, B) => { move(A, 'F5', 'F9'); put(B, 'H8', '=SUM(F1:F5)') }, ['H8'], ['=SUM(F1:F9)'], async (A, B) => { A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'H8')], [true, '=SUM(F1:F5)'], '…it is as it was written') })
for (const [what, to] of [['on the sheet', 'g'], ['to another sheet', 'o']] as const) await both(`a row above is deleted at the same moment (${what})`, { C3: 9, A9: 1 }, (A, B, C) => { move(A, 'C3', 'E7', 'g', to); put(B, 'H8', '=C3+1'); C.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: -1 }) }, [], [], async (A, B) => { A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'C2'), shows(B, 'H7'), value(B, 'H7')], [true, 9, to === 'g' ? '=C2+1' : '=Grid!C2+1', 10], '…and the move taken back') })
await both('moved on by somebody else, and the first move taken back: it is not there twice', { B2: 5, D1: '=B2' }, (A) => move(A, 'B2', 'J5'), [], [], async (A, B) => { move(B, 'J5', 'K9'); await settle(30); A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'B2'), shows(B, 'J5'), shows(B, 'K9'), value(B, 'D1')], [true, null, null, 5, 5], '…the undo is refused') })
for (const box of ['B2', 'B2:C3']) await both(`…and when no formula is about it (${box})`, { B2: 5, C3: 6 }, (A) => move(A, box, 'J5'), [], [], async (A, B) => { move(B, box === 'B2' ? 'J5' : 'J5:K6', 'M9'); await settle(30); A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'B2'), shows(B, 'M9')], [true, null, 5], '…refused too') })
for (const [to, count] of [['o', -1], ['o', 1], ['g', -1], ['g', 1]] as const) await both(`moved and taken back before anybody hears, while a formula is written and a row ${count < 0 ? 'deleted' : 'put in'} (${to})`, { C3: 9, A9: 1 }, (A, B, C) => { move(A, 'C3', 'E7', 'g', to); A.store.undo(); put(B, 'H8', '=C3+1'); C.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count }) }, [], [], async (A) => { const h = `H${8 + count}`; eq([shows(A, `C${3 + count}`), value(A, h)], [9, 10], '…it is about the same cell') })
for (const heard of [true, false]) await both(`two move two cells of one formula${heard ? ', one after the other' : ''}, and the first takes it back`, { B2: 5, C2: 7, E9: '=B2+C2', E10: '=SUM(B2:C2)' }, (A, B) => { move(A, 'B2', 'J5'); if (!heard) move(B, 'C2', 'K5') }, [], [], async (A, B) => {
  if (heard) { move(B, 'C2', 'K5'); await settle(30) }
  A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'B2'), shows(B, 'E9'), value(B, 'E9')], [true, 5, '=B2+K5', 12], '…only that one goes back')
  B.store.undo(); await settle(40); eq([A.see() === B.see(), shows(A, 'E9'), value(A, 'E9')], [true, '=B2+C2', 12], '…and then the other')
})
await both('a formula that was moved, and what it names moved by somebody else', { B2: 5, C2: '=B2+1' }, (A) => move(A, 'C2', 'C9'), [], [], async (A, B) => { move(B, 'B2', 'K5'); await settle(30); A.store.undo(); await settle(40); eq([A.see() === B.see(), shows(B, 'C2'), shows(B, 'C9')], [true, '=K5+1', null], '…goes back as it is by now') })

console.log('\nwhat comes from somebody else, or in a file, is looked at first')
{
  // an honest move, and every value in what it adds to the edit replaced in turn: such an edit is dropped whole, and the next one arrives
  const b = await sharedBook(); b.collab.on = false; b.sheets[0].cells = { F1: { v: 3 }, G1: { f: '=F1+1' } }
  const { DashSync } = await import('../dash/src/sync/crdt.ts') as Any, cp = (x: Any): Any => JSON.parse(JSON.stringify(x))
  const A = new Win(b); await settle(10); move(A, 'F1', 'I5')
  const ops = cp(A.session.log), k = ops.findIndex((o: Any) => o.mv), rw = ops.findIndex((o: Any) => o.at && o.v.some((c: Any) => c?.f)), n0 = ops.length
  const see = (d: Any): string => JSON.stringify(d.sheets.map((s: Any) => s.cells ? Object.entries(s.cells).sort() : s.id))
  const hear = (list: Any[]): [Any, Any] => { const d = cp(b), st = new DashSync('me'); st.adopt(d); st.local(d, [{ op: 'setCanvasCells', sheet: 'g', cells: { H8: { f: '=F1*7' } } }]).forEach(() => {}); d.sheets[0].cells.H8 = { f: '=F1*7' }; st.apply(d, cp(list)); st.followed(d, []); return [d, st] }
  const honest = see(hear(ops)[0]), bads: Any[] = ['<img src=x onerror=alert(1)>', '__proto__', -1, 1.5, 9e15, null, {}, [], [['__proto__', 1]], { __proto__x: 1 }]
  let threw = 0, half = 0, tried = 0, stuck = 0
  const swap = (o: Any, path: Array<string | number>, v: Any): Any => { const c = cp(o); let x = c; for (const p of path.slice(0, -1)) x = x[p]; x[path.at(-1)!] = v; return c }
  const paths = (x: Any, at: Array<string | number> = []): Array<Array<string | number>> => (x && typeof x === 'object' ? [at, ...Object.keys(x).flatMap((q) => paths(x[q], [...at, Array.isArray(x) ? Number(q) : q]))] : [at])
  const place = (r: Any, c: Any, sh = 'g'): Any => ({ f: `\u0001${JSON.stringify(['=#REF!', [[0, [sh, [r, c, 0]]]]])}` })
  const more: Any[] = [{ mv: [place(0, 5)] }, { mv: [{ f: '=Secret!A1' }, { f: '=B2' }] }, { mv: [place(9e9, 5), place(4, 8)] }, { mv: [place(0, 99999), place(4, 8)] }, { mv: [place(0, 5, '__proto__'), place(4, 8)] }, { mv: Array.from({ length: 200_000 }, () => place(0, 5)) }, { mv: [{ ...place(0, 5), v: 'text of a cell' }, place(4, 8)] }, { hv: { a: 'x' } }, { hv: null }]
  const tries: Array<[number, Any]> = [...(['mv', 'hv'] as const).flatMap((f) => paths(ops[k][f], [f]).flatMap((p) => bads.map((v): [number, Any] => [k, swap(ops[k], p, v)]))), ...paths(ops[rw].at, ['at']).flatMap((p) => bads.map((v): [number, Any] => [rw, swap(ops[rw], p, v)])), ...more.map((m): [number, Any] => [k, { ...cp(ops[k]), ...m }]), [rw, { ...cp(ops[rw]), at: ops[rw].at.map(() => [ops[rw].l + 1e9, 'zz']) }], ...[`x!9999999999999999.${ops[rw].a}`, `x!${String(ops[rw].l).padStart(16, '0')}.somebody`, 'x'].map((w): [number, Any] => [rw, { ...cp(ops[rw]), at: ops[rw].at.map(() => [1, w]) }])]
  for (const [i, o] of tries) {
    if (JSON.stringify(o) === JSON.stringify(ops[i])) continue
    tried++
    try {
      const l = cp(ops); l[i] = o; l.push({ a: ops[0].a, s: ops[n0 - 1].s + 1, l: ops[n0 - 1].l + 1, op: 'cvc', sh: 'g', keys: ops[k].keys, v: [{ v: 'next' }], m: [1] })
      const [d] = hear(l), c = d.sheets[0].cells
      if (c.I5?.v !== 'next') stuck++
      // (dropped: no cell of it, or it was harmless and all of it is there)
      const l2 = cp(ops); l2[i] = o; const now = see(hear(l2)[0]), none = cp(ops); none[i] = { a: o.a, s: o.s, l: o.l, op: 'set', k: 'modified' }
      if (now !== honest && now !== see(hear(none)[0]) && !(i === k && now.replace('=I5*7', '=F1*7') === honest.replace('=I5*7', '=F1*7')) && i !== rw) half++
    } catch (e) { if (!threw++) console.log(String((e as Error).stack).slice(0, 400)) }
  }
  eq([threw, half, stuck, ({} as Any).x === undefined, tried > 100], [0, 0, 0, true, true], `${tried} edits with one bad value each: none throws, none is half done, and the next edit arrives`)
  const [d1, s1] = hear([...cp(ops).map((o: Any, i: number) => (i === rw ? { ...o, at: o.at.map((r: Any) => [o.l, `\uffff${r[1].slice(r[1].indexOf('!'))}`]) } : o)), { a: ops[0].a, s: ops[n0 - 1].s + 1, l: ops[n0 - 1].l + 1, op: 'cvc', sh: 'g', keys: ops[rw].keys, v: ops[rw].keys.map(() => ({ v: 'later' })), m: ops[rw].keys.map(() => 1) }])
  eq([shows({ doc: d1 }, 'G1'), s1.toJSON().mvs.length], ['later', 1], 'the latest stamp that one can have is older than the next edit')
  // a state: the same, by itself
  const st = cp(A.session.state.toJSON()); let off = 0
  for (const p of paths(st.mvs, ['mvs'])) for (const v of bads) { const j = swap(st, p, v); try { const x = DashSync.fromJSON('me', j), d = cp(A.doc); x.adopt(d); x.toJSON(); const y = new DashSync('you'), e = cp(b); y.adopt(e); y.mergeSnapshot(e, cp(A.doc), j); y.followed(e, []) } catch { off++ } }
  eq(off, 0, 'the moves of a state with one bad value each')
  close([A])
}
{
  const l = await room({ F1: 3, A9: 'words of a cell' }), [A, B] = l
  A.commit({ op: 'setSheetProps', sheet: 'o', props: { name: 'A private name' } }); move(A, 'F1', 'I5'); move(A, 'A9', 'B2', 'g', 'o'); await settle(30)
  const t = JSON.stringify(A.session.state.toJSON().mvs)
  eq([/words|private|Grid/.test(t), JSON.parse(t).length], [false, 2], 'what is kept of moves has addresses, and no text and no name')
  // the build before knows nothing of them and leaves them out of the file; formulas about F1 written since are about F1
  put(B, 'F1', 50); put(B, 'H8', '=F1*2'); await settle(30)
  const file = JSON.parse(JSON.stringify({ d: B.doc, s: B.session.state.toJSON() })), mvs = file.s.mvs; delete file.s.mvs
  const { DashSync } = await import('../dash/src/sync/crdt.ts') as Any, st = DashSync.fromJSON('later', file.s, file.d); st.adopt(file.d)
  const log = st.local(file.d, [{ op: 'setCanvasCells', sheet: 'g', cells: { H9: { f: '=F1*3' } } }]); file.d.sheets[0].cells.H9 = { f: '=F1*3' }
  st.mergeSnapshot(file.d, JSON.parse(JSON.stringify(A.doc)), { ...JSON.parse(JSON.stringify(A.session.state.toJSON())), mvs }); st.followed(file.d, log)
  eq([file.d.sheets[0].cells.H8.f, file.d.sheets[0].cells.H9.f], ['=F1*2', '=F1*3'], 'an old move that comes again with a state does nothing to what was written since'); close(l)
}

console.log('\nat random')
const rnd = (seed: number) => (): number => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
const first = Number(process.argv[2] ?? 1), many = Number(process.argv[3] ?? 60)
let apart = 0, lost = 0, wrong = 0, asked = 0
for (let seed = first; seed < first + many; seed++) {
  const R = rnd(seed), n = (k: number): number => Math.floor(R() * k), cells: Any = {}
  // numbers in A to C, formulas in E to G, and room from J on: what is moved is a number, so each formula can be followed by eye
  for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) cells[a1(r, c)] = 1 + r * 3 + c
  for (let r = 0; r < 6; r++) for (let c = 4; c < 7; c++) cells[a1(r, c)] = `=${a1(n(6), n(3))}+${a1(n(6), n(3))}*2`
  const l = await room(cells), typed = new Map<string, [number, string, number]>(), log: string[] = []
  const sums = new Map<string, number>()
  const know = (w: Any): string[] => Object.entries(grid(w).cells).flatMap(([k, c]: Any) => (typeof c.v === 'number' && c.v < 100 ? [k] : []))
  const say = (what: string): void => { if (apart + lost + wrong < 6) console.log(`  seed ${seed}: ${what}; ${log.join(', ')}`) }
  for (let turn = 0; turn < 4; turn++) {
    const free = new Map<string, number>()
    l.forEach((w, i) => { for (let e = n(3); e >= 0; e--) {
      if (seed % 2 && R() < 0.25) {
        // (what a person takes back of their own is not asked for any more; what somebody else typed is)
        const had = [...typed].filter(([k, t]) => String(shows(w, k)).endsWith(t[1])), again = R() < 0.3, was = Object.fromEntries(Array.from({ length: 18 }, (_, q) => a1(q / 3 | 0, 4 + q % 3)).map((k) => [k, shows(w, k)]))
        if (again) w.store.redo(); else w.store.undo()
        log.push(`${turn}${'AB'[i]} ${again ? 'redo' : 'undo'}`)
        // (a cell that an undo writes while the other types in it at the same moment: one of the two, as ever, and not asked)
        for (let r = 0; r < 6; r++) for (let c = 4; c < 7; c++) { const k = a1(r, c); if (shows(w, k) === was[k]) continue; if (free.has(k) && free.get(k) !== i) typed.delete(k); free.set(k, i) }
        for (const [k, t] of had) if (!String(shows(w, k)).endsWith(t[1])) { if (t[2] !== i) { lost++; say(`${k} of the other is gone with an undo`) } typed.delete(k) }
        continue
      }
      const own = know(w), x = R(), k = own[n(own.length)]
      if (x < 0.4 && k) { const to = a1(n(12), 9 + i * 5 + n(4)); if (grid(w).cells[to]) continue; move(w, k, to); log.push(`${turn}${'AB'[i]} ${k}>${to}`) }
      else if (x < 0.8 && k) { const spot = a1(n(6), 4 + n(3)); if (free.has(spot) && free.get(spot) !== i) continue; free.set(spot, i); const z = 100 + (++asked), v = grid(w).cells[k].v; put(w, spot, `=${k}+${z}`); typed.set(spot, [v, `+${z}`, i]); sums.set(`+${z}`, v + z); log.push(`${turn}${'AB'[i]} ${spot}==${k}+${z}`) }
      else { const spot = a1(n(6), 4 + n(3)); if (free.has(spot) && free.get(spot) !== i) continue; free.set(spot, i); const v = `t${++asked}`; put(w, spot, v); typed.set(spot, [0, v, i]); log.push(`${turn}${'AB'[i]} ${spot}=${v}`) }
    } })
    await until(() => l[0].see() === l[1].see(), 300); await settle(15)
  }
  const [A, B] = l
  if (A.see() !== B.see()) { apart++; say('the two differ') }
  for (const [k, [v, end]] of typed) {
    const is = String(shows(A, k))
    if (!is.endsWith(end)) { lost++; say(`${k} is ${is}, typed was ${end}`) } else if (v && value(A, k) !== v + Number(end.slice(1))) { wrong++; say(`${k} ${is} is ${value(A, k)}, wanted ${v} ${end}`) }
  }
  for (const [k, c] of Object.entries(grid(A).cells) as Any) { const z = /\+1\d\d+$/.exec(c.f ?? '')?.[0]; if (z && sums.has(z) && value(A, k) !== sums.get(z)) { wrong++; say(`${k} ${c.f} is ${value(A, k)}, wanted ${sums.get(z)}`) } }
  close(l)
}
eq([apart, lost, wrong], [0, 0, 0], `${many} rooms with ${asked} things typed: the same for both, nothing typed is gone, and each formula counts with what it was written about`)

console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `\n${checks} checks, all as they should be`)
process.exit(failures ? 1 : 0)
