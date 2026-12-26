#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A FILTER ON A SPREADSHEET, WHICH IS FOR EVERYBODY: what is stored, which rows it hides, what SUBTOTAL makes of
// it, several people at the same moment, values that make no sense, and how large it gets.
//
//   node scripts/test-dash-sheetfilter.ts        (RUNS=n SEED=n for the random part)

;(globalThis as { bentoCalcCheck?: boolean }).bentoCalcCheck = true // (what is worked out in part is held against all of it)
const { Person, shown, copy, asked, diff } = await import('./lib/dash-people.ts') as Any
const { filterOf, filteredOut, hiddenRows, planFilterOn, planFilterOff, planCondition, planReapply, stampFits, planUnfit, planSort, unfiltered, countShown } = await import('../dash/src/sheetfilter.ts')
const { calculated } = await import('../dash/src/calc.ts')
const { cellKey } = await import('../dash/src/cellformula.ts')
const { planHide } = await import('../dash/src/outline.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const ok = (c: unknown, m: string, why?: unknown): void => { checks++; if (c) console.log(`  ok    ${m}`); else { failures++; console.log(`  FAIL  ${m}${why === undefined ? '' : `\n        ${(JSON.stringify(why) ?? '').slice(0, 900)}`}`) } }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), m, { got: a, wanted: b })

const NAMES = ['Kim', 'Bo', 'Kim', 'Al', 'Bo', 'Kim', 'Al', 'Kim'], SUMS = [10, 20, 30, 40, 50, 60, 70, 80]
/** a list in A1:C9 (name, sum, half of it by a formula) and totals beside it */
const book = (more: Any = {}): Any => {
  const cells: Any = { A1: { v: 'Name' }, B1: { v: 'Sum' }, C1: { v: 'Half' }, F1: { f: '=SUBTOTAL(9,B2:B40)' }, F2: { f: '=SUBTOTAL(109,B2:B40)' }, F3: { f: '=AGGREGATE(9,5,B2:B40)' }, F4: { f: '=SUM(B2:B40)' }, F5: { f: '=F1*2' } }
  NAMES.forEach((n, i) => { cells[`A${i + 2}`] = { v: n }; cells[`B${i + 2}`] = { v: SUMS[i] }; cells[`C${i + 2}`] = { f: `=B${i + 2}/2` } })
  return { format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells, ...more }] }
}
const BOX = { r0: 0, c0: 0, r1: 8, c1: 2 }
const s = (p: Any): Any => p.sh('s'), values = (p: Any) => (r: number, c: number): unknown => { const cell = s(p).cells[`${'ABCDEFGH'[c]}${r + 1}`]; return cell?.f ? calculated(p.store.doc).get('s')!.values.get(cellKey(r, c)) : cell?.v }
const on = (p: Any): void => p.c(planFilterOn(s(p), BOX)), off = (p: Any): void => { const x = planFilterOff(s(p)); if (x) p.c(x) }
const by = (p: Any, c: number, pred: Any): void => { const x = planCondition(s(p), c, pred, values(p)); if (x) p.c(x) }
const again = (p: Any): void => { const x = planReapply(s(p), values(p)); if (x) p.c(x) }
const name = (...l: string[]): Any => ({ op: 'isOneOf', set: new Set(l) }), over = (v: number): Any => ({ op: 'greater', v })
/** the rows that do not show, as numbers on the screen; by the filter only */
const flat = (runs: Any[]): number[] => runs.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i + 1))
const gone = (p: Any): number[] => flat(hiddenRows(s(p))), out = (p: Any): number[] => flat(filteredOut(s(p)))
const totals = (p: Any): unknown[] => [0, 1, 2, 3].map((r) => calculated(p.store.doc).get('s')!.values.get(cellKey(r, 5)))
const one = (more?: Any): Any => new Person('ann', book(more))

console.log('one person')
{
  const p = one(), was = JSON.stringify(p.store.doc.sheets); on(p)
  eq([filterOf(s(p)), gone(p)], [{ ...BOX, r0: 0, c0: 0, r1: 8, c1: 2, n: 1, by: [] }, []], 'a filter that is on hides nothing yet')
  by(p, 0, name('Kim')); eq([gone(p), totals(p)], [[3, 5, 6, 8], [180, 180, 180, 360]], 'a condition hides the other rows, and SUBTOTAL and AGGREGATE leave them out; SUM does not')
  by(p, 1, over(50)); eq([gone(p), totals(p)[0]], [[2, 3, 4, 5, 6, 8], 140], 'one on another column: both hold')
  by(p, 2, { op: 'topN', n: 3 }); eq(gone(p), [2, 3, 4, 5, 6, 8], 'the three largest of a column of formulas, by what they show')
  by(p, 1, null); by(p, 2, null); eq(gone(p), [3, 5, 6, 8], 'and taken away again'); by(p, 0, name('Al')); eq([gone(p), Object.keys(s(p)).filter((k) => k.startsWith('filterBy:')).length], [[2, 3, 4, 6, 7, 9], 1], 'another condition on a column takes the place of the first')
  const st = s(p).cells.A3; ok(st.v === 'Bo' && s(p).cells.B4.v === 30, 'no cell has moved or changed')
  off(p); eq([gone(p), filterOf(s(p)), totals(p)[0]], [[], null, 360], 'off: every row shows')
  while (p.store.undoStack.length) p.store.undo(); ok(JSON.stringify(p.store.doc.sheets) === was, 'and all undone, the sheet is what it was')
}
{
  const p = one(); on(p); by(p, 0, name('Kim')); p.store.undo(); eq(gone(p), [], 'one undo for a condition'); p.store.redo(); eq(gone(p), [3, 5, 6, 8], '…and one redo')
}
{
  const p = one(); p.c(planHide(s(p), 'rows', [[1, 2]])); on(p); by(p, 0, name('Kim'))
  eq([gone(p), out(p), totals(p)], [[2, 3, 5, 6, 8], [3, 5, 6, 8], [180, 170, 170, 360]], 'rows hidden by hand stay hidden, SUBTOTAL(9) counts them and 109 does not')
  off(p); eq([gone(p), totals(p).slice(0, 2)], [[2, 3], [360, 330]], '…and are hidden still when the filter is off')
}
{
  const p = one(); on(p); by(p, 0, name('Kim')); p.c({ op: 'setCanvasCells', sheet: 's', cells: { A2: { v: 'Bo' }, A3: { v: 'Kim' } } })
  eq(gone(p), [3, 5, 6, 8], 'a cell typed over: no row comes or goes by itself'); again(p); eq(gone(p), [2, 5, 6, 8], '…until the filter is applied again'); const n = p.store.undoStack.length; again(p); eq(p.store.undoStack.length, n, 'applied to what has not changed, it is no edit')
  p.store.undo(); eq(gone(p), [3, 5, 6, 8], 'applying again is one undo')
}
{
  const p = one(); on(p); by(p, 0, name('Kim')); p.c({ op: 'setCanvasCells', sheet: 's', cells: { A10: { v: 'Bo' }, B10: { v: 5 }, A11: { v: 'Kim' }, A13: { v: 'Bo' } } })
  eq(gone(p), [3, 5, 6, 8], 'rows written right below show'); again(p); eq([gone(p), filterOf(s(p))!.r1], [[3, 5, 6, 8, 10], 10], '…and are in it when it is applied again, up to the first empty one')
}
{
  const p = one(); on(p); by(p, 0, name('Kim')); by(p, 1, over(20))
  p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 4, count: 1 }); eq([gone(p), filterOf(s(p))!.r1], [[2, 3, 6, 7, 9], 9], 'a row put in among hidden ones shows')
  p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 5, count: -1 }); eq(gone(p), [2, 3, 6, 8], 'a hidden row deleted: the others stay hidden'); p.store.undo(); eq(gone(p), [2, 3, 6, 7, 9], '…and undone it is hidden again')
  p.c({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: 1, count: 1 }); eq(filterOf(s(p))!.by.map((b: Any) => b.c), [0, 2], 'a column put in: the conditions stay on theirs')
  p.c({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: 0, count: -1 }); eq([filterOf(s(p))!.by.map((b: Any) => b.c), gone(p)], [[1], [2, 3]], 'a filtered column deleted: its condition goes with it'); p.store.undo(); eq(gone(p), [2, 3, 6, 7, 9], '…and comes back with it')
  p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -10 }); eq([filterOf(s(p)), gone(p)], [null, []], 'all of it deleted: no filter'); p.store.undo(); eq(gone(p), [2, 3, 6, 7, 9], '…and undone, it is there')
}
{
  const p = one({ filter: { ref: 'A1:C9', n: 4, more: 1 }, 'filterBy:zz': { n: 4, c: 1, where: { op: 'fromTheFuture', x: 1 }, hidden: [[2, 3]], more: 2 } })
  eq(gone(p), [3, 4], 'a condition that this dash does not know hides what it hid'); by(p, 0, name('Kim', 'Al')); again(p); eq([gone(p), s(p)['filterBy:zz'].more, s(p).filter.more], [[3, 4, 6], 2, 1], '…stays as it is beside another, and so does what a newer dash wrote')
}

{
  const p = one(); p.c(planFilterOn(s(p), { r0: 0, c0: 0, r1: 1_048_575, c1: 2 })); by(p, 0, name('Kim')); eq(hiddenRows(s(p)).map(([a, b]) => [a, b]), [[2, 2], [4, 5], [7, 7], [9, 1_048_575]], 'whole columns: the empty rows below go too, as one piece'); by(p, 0, { op: 'notEquals', v: 'Kim' }); eq(hiddenRows(s(p)).map(([a, b]) => [a, b]), [[1, 1], [3, 3], [6, 6], [8, 8]], '…or stay')
}

console.log('\nsorting, and which rows an edit touches')
{
  const sort = (p: Any, c: number, dir: Any): Any => { const r = planSort(s(p), c, dir, values(p)); if (r.patch) p.c(r.patch); return r.refusal }, col = (p: Any, k: string): unknown[] => [2, 3, 4, 5, 6, 7, 8, 9].map((r) => s(p).cells[`${k}${r}`]?.v ?? null)
  const p = one(), was = JSON.stringify(s(p).cells); p.c({ op: 'setCanvasCells', sheet: 's', cells: { A4: { v: 'Kim', bold: true }, B7: { v: 5 }, D2: { v: 'beside' } } }); on(p); sort(p, 1, 'desc')
  eq([col(p, 'B'), s(p).cells.A5.bold, s(p).cells.D2.v], [[80, 70, 50, 40, 30, 20, 10, 5], undefined, 'beside'], 'all rows sorted by a number, looks and names with them; what is beside the range stays'); eq([s(p).cells.A6.bold, values(p)(5, 2), s(p).cells.C6.f], [true, 15, '=B6/2'], '…and a formula reads the cells of its own row still')
  p.store.undo(); by(p, 0, name('Kim')); eq([unfiltered(s(p), 1, 8), countShown(s(p))], [[[1, 1], [3, 3], [6, 6], [8, 8]], { shown: 4, all: 8 }], 'the rows that show, and how many')
  const hid = (): unknown[] => [3, 5, 6, 8].map((r) => [s(p).cells[`A${r}`].v, s(p).cells[`B${r}`].v]), h = JSON.stringify(hid()); sort(p, 1, 'asc'); eq([[2, 4, 7, 9].map((r) => s(p).cells[`B${r}`].v), JSON.stringify(hid()) === h, gone(p)], [[5, 10, 30, 80], true, [3, 5, 6, 8]], 'filtered: only what shows is sorted, hidden rows stay where they are')
  const n = p.store.undoStack.length; sort(p, 1, 'asc'); eq(p.store.undoStack.length, n, 'sorted already: no edit'); p.store.undo(); p.store.undo(); p.store.undo(); p.store.undo(); ok(JSON.stringify(s(p).cells) === was, 'each is one undo')
  const m = one({ merges: [{ r0: 2, c0: 0, r1: 3, c1: 0 }] }); on(m); eq([sort(m, 0, 'asc'), m.store.undoStack.length], ['merged', 1], 'merged cells in the range: refused, nothing is done'); eq(planSort(s(p), 0, 'asc', values(p)).patch, null, 'no filter, no range to sort')
  const ps = ['ann', 'bob'].map((n) => new Person(n, book())), [a, b] = ps; on(a); b.hear(a.mail()); sort(a, 1, 'desc'); b.c({ op: 'setCanvasCells', sheet: 's', cells: { E3: { v: 'note' } } }); const x = a.mail(), y = b.mail(); a.hear(y); b.hear(x); ok(shown(a) === shown(b) && s(a).cells.E3.v === 'note' && s(a).cells.B2.v === 80, 'one sorts while another writes beside the range: both have both')
}

console.log('\na file that another dash has changed')
{
  const p = one(); on(p); by(p, 0, name('Kim')); const file = copy(p.store.doc); stampFits(file); eq(planUnfit(copy(file)), [], 'a file as it was saved: nothing is done to it')
  const moved = copy(file), c = moved.sheets[0].cells; for (let r = 9; r > 2; r--) for (const x of 'ABC') { c[`${x}${r + 1}`] = c[`${x}${r}`]; delete c[`${x}${r}`] } // (a row put in above row 3 by a dash that leaves the filter as it is)
  c.A3 = { v: 'Zoe' }; for (const x of 'ABC') delete c[`${x}10`]; moved.modified = '2026-01-02T00:00:00Z' // (…and the last one taken away: as many cells as before, in the same places)
  const st = new Person('eve', copy(moved)), fix = planUnfit(moved); st.c(fix); eq([fix.length, gone(st), filterOf(s(st))!.by.length], [1, [], 1], 'changed by a dash that knows no filter: every row shows, and the condition is still there'); again(st); eq(gone(st), [3, 4, 6, 7, 9], '…to be applied again')
  const none = copy(file); delete none.fits; eq(planUnfit(none).length, 1, 'and so it is where the file does not say who wrote it'); off(p); const plain = copy(p.store.doc); stampFits(plain); ok(!('fits' in plain), 'no filter: nothing about it in the file')
  const re = planReapply(s(st), values(st)); eq([re, s(st)[Object.keys(s(st)).find((k) => k.startsWith('filterBy:'))!].old], [null, undefined], '…and that it had been shown for that reason is over')
  const { backupCopy, restoredWorkbook, contentKey } = await import('../dash/src/recovery.ts') as Any, q = one(); on(q); by(q, 0, name('Kim')); q.store.doc.modified = '2026-03-03T00:00:00Z'
  const kept = restoredWorkbook(JSON.stringify(backupCopy(q.store.doc, [])), q.store.doc); eq([flat(filteredOut(kept.sheets[0])), 'fits' in kept, 'fits' in q.store.doc, contentKey(kept) === contentKey(q.store.doc)], [[3, 5, 6, 8], false, false, true], 'a backup put back: the filter is as it was, and it is the same workbook')
  const theirs = backupCopy(q.store.doc, []); theirs.modified = '2026-04-04T00:00:00Z'; const shownAll = restoredWorkbook(JSON.stringify(theirs), q.store.doc); eq([flat(filteredOut(shownAll.sheets[0])), filterOf(shownAll.sheets[0])!.by[0].old], [[], true], 'one that a dash without filters has made: every row shows')
  for (const bad of [5, [], { s: 7 }, null, JSON.parse('{"__proto__":"x"}')]) { const d = copy(moved); d.fits = bad; if (planUnfit(d).length !== 1) ok(false, 'nonsense there says nothing', bad) }
}
{
  const p = one({ filter: { ref: 'A1:B5', n: 2 }, 'filterBy:a': { n: 2, c: 0, where: { op: 'isBlank' }, hidden: [[0, 0], [2, 2], [7, 8]] }, 'filterBy:b': { n: 1, c: 1, where: { op: 'isBlank' }, hidden: [[1, 1]] }, 'filterBy:c': { n: 2, c: 7, where: { op: 'isBlank' }, hidden: [[3, 3]] } })
  eq(gone(p), [3], 'of what is stored only this counts: rows of the range below the headers, columns in it, conditions of this filter')
}

console.log('\nseveral people at the same moment')
const three = (): Any[] => ['ann', 'bob', 'cat'].map((n) => new Person(n, book()))
const settle = (ps: Any[]): void => { for (let i = 0; i < 6; i++) { const l = ps.map((p) => p.mail()); l.forEach((m, j) => ps.forEach((p, k) => { if (k !== j) p.hear(copy(m)) })) } asked(ps) }
const same = (ps: Any[], want: number[], m: string, more = true): void => ok(more && new Set(ps.map((p) => shown(p))).size === 1 && ps.every((p) => JSON.stringify(gone(p)) === JSON.stringify(want)), m, [ps.map(gone), shown(ps[0]) === shown(ps[1]) ? '' : diff(shown(ps[1]), shown(ps[0]))])
{
  const ps = three(), [a, b] = ps; on(a); settle(ps); by(a, 0, name('Kim')); by(b, 1, over(50)); settle(ps); same(ps, [2, 3, 4, 5, 6, 8], 'conditions on two columns: both hold, for everybody')
  a.store.undo(); settle(ps); same(ps, [2, 3, 4, 5, 6], 'one undoes: only that person’s own goes'); b.store.undo(); settle(ps); same(ps, [], '…and the other’s with the other')
}
{
  const ps = three(), [a, b] = ps; on(a); on(b); by(a, 0, name('Kim')); by(b, 1, over(50)); settle(ps); same(ps, [2, 3, 4, 5, 6, 8], 'both put the filter on at the same moment too: both conditions hold')
}
{
  const ps = three(), [a, b] = ps; on(a); settle(ps); by(a, 0, name('Kim')); by(b, 0, name('Al')); settle(ps); const kim = JSON.stringify(gone(a)) === '[3,5,6,8]'; same(ps, kim ? [3, 5, 6, 8] : [2, 3, 4, 6, 7, 9], 'two conditions on one column at once: one of them holds, the same for everybody')
  ;(kim ? a : b).store.undo(); settle(ps); same(ps, kim ? [2, 3, 4, 6, 7, 9] : [3, 5, 6, 8], '…undone, the other’s'); by(a, 0, null); settle(ps); same(ps, [], '…and that taken away, none')
}
{
  const real = Date.now, ps = three(), [a, b] = ps; on(a); Date.now = () => real() + 864e5; by(a, 0, name('Kim')); Date.now = real; settle(ps); by(b, 0, name('Al')); settle(ps); same(ps, [2, 3, 4, 6, 7, 9], 'set after one from a computer whose clock is a day ahead: the later one holds')
}
{
  const ps = three(), [a, b] = ps; on(a); settle(ps); off(a); by(b, 0, name('Kim')); settle(ps); same(ps, [], 'one takes it off while another sets a condition: it is off', ps.every((p) => filterOf(s(p)) === null))
  on(a); settle(ps); same(ps, [], '…and put on again, nothing is hidden by that')
}
{
  const ps = three(), [a, b] = ps; on(a); settle(ps); off(a); on(a); by(b, 0, name('Kim')); settle(ps); same(ps, [], 'taken off and put on again while another sets a condition: that was for the filter before')
}
{
  const ps = three(), [a, b, c] = ps; on(a); settle(ps); by(a, 0, name('Kim')); by(b, 0, name('Al')); settle(ps); by(c, 0, null); settle(ps); same(ps, [], 'two conditions on one column, taken away once: both are', ps.every((p) => !Object.keys(s(p)).some((k) => k.startsWith('filterBy:'))))
}
{
  const ps = three(), [a, b] = ps; on(a); settle(ps); by(a, 0, name('Kim')); b.c({ op: 'setCanvasCells', sheet: 's', cells: { B3: { v: 21 } } }); settle(ps); same(ps, [3, 5, 6, 8], 'typed in a row that is filtered out at that moment: it is there', ps.every((p) => s(p).cells.B3.v === 21))
}
{
  const ps = three(), [a, b, c] = ps; on(a); settle(ps); by(a, 0, name('Kim')); b.c([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: 2 }, { op: 'setCanvasCells', sheet: 's', cells: { A3: { v: 'Zoe' } } }]); c.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 7, count: -1 }); settle(ps)
  same(ps, [5, 7, 8], 'rows put in and one deleted by others at that moment: the same rows are hidden, and new ones show', ps.every((p) => s(p).cells.A3.v === 'Zoe')); c.store.undo(); settle(ps); same(ps, [5, 7, 8, 10], '…and the deleted one is hidden again when it is back')
}
{
  { const ps = three(), [a, b] = ps; on(a); settle(ps); by(a, 0, name('Kim')); a.c({ op: 'setCanvasCells', sheet: 's', cells: { A2: { v: 'Al' } } }); settle(ps); again(a); by(b, 0, name('Bo')); settle(ps); same(ps, [2, 4, 5, 7, 8, 9], '“Apply again” while another sets a new condition there: the new one holds', true)
    by(a, 1, over(20)); settle(ps); b.c({ op: 'setCanvasCells', sheet: 's', cells: { B3: { v: 5 }, B6: { v: 6 } } }); settle(ps); again(b); by(a, 1, null); settle(ps); ok(ps.every((p) => JSON.stringify(gone(p)) === JSON.stringify(gone(ps[0]))), '…and while another takes one away: the same rows for everybody') }
  { const ps = three(), [a, b] = ps; on(a); settle(ps); a.c({ op: 'setSheetProps', sheet: 's', props: { 'filterBy:0001-zz': { n: 1, c: 0, where: { op: 'fromTheFuture', x: 1 }, hidden: [[2, 3]] } } }); settle(ps); again(b); by(a, 1, over(20)); settle(ps); again(b); settle(ps); same(ps, [2, 3, 4], '“Apply again” by who does not know one of the conditions: it hides what it hid, and the other one holds', true) }
  const ps = three(), [a, b, c] = ps; on(a); settle(ps); by(a, 0, name('Kim')); b.c({ op: 'setCanvasCells', sheet: 's', cells: { A2: { v: 'Al' } } }); settle(ps); again(c); settle(ps); same(ps, [2, 3, 5, 6, 8], 'stored rows count until somebody applies it again; then those count')
}
{
  const ps = three(), [a, b, c] = ps; on(a); by(a, 0, name('Kim')); b.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: 1 }); b.merge(a); c.merge(b); ps.slice(1).forEach((p) => p.mail()); a.merge(b); same(ps, [4, 6, 7, 9], 'heard of by a copy, with a row put in here')
}

{
  // the same in any order: everybody filters, types, puts rows in and out, and undoes
  const RUNS = Number(process.env.RUNS ?? 150), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  const KINDS = ['on', 'off', 'by', 'by', 'by', 'none', 'again', 'type', 'type', 'in', 'del', 'col', 'undo', 'undo', 'redo', 'hear', 'hear', 'hear', 'hear', 'merge']
  const play = (acts: Any[]): string | null => {
    const ps = three(), box: Any[][][] = [[], [], []]
    const send = (i: number): void => { const m = ps[i].mail(); if (m.length) box.forEach((b, j) => { if (j !== i) b.push(m) }) }
    try {
      on(ps[0]); by(ps[0], 0, name('Kim')); send(0)
      for (const { k, i, x, y } of acts) {
        const p = ps[i]
        if (k === 'on') on(p); else if (k === 'off') off(p); else if (k === 'by') by(p, y, y ? over(10 * x) : name(['Kim', 'Bo', 'Al'][x % 3])); else if (k === 'none') by(p, y, null); else if (k === 'again') again(p)
        else if (k === 'type') p.c({ op: 'setCanvasCells', sheet: 's', cells: { [`${'AB'[y % 2]}${x + 2}`]: { v: y % 2 ? x * 7 : 'Al' } } })
        else if (k === 'in') p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: x + 1, count: 1 + (y % 2) }); else if (k === 'del') p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: x + 1, count: -1 - (y % 2) }); else if (k === 'col') p.c({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: y, count: x % 2 ? 1 : -1 })
        else if (k === 'undo') p.store.undo(); else if (k === 'redo') p.store.redo(); else if (k === 'merge') p.merge(ps[(i + 1 + (x % 2)) % 3]); else if (k === 'hear') { const m = box[i].shift(); if (m) p.hear(copy(m)) }
        send(i); calculated(p.store.doc)
      }
      for (let q = 0; box.some((b) => b.length); q++) { if (q > 3000) return 'they never stop'; const m = box[q % 3].shift(); if (m) { ps[q % 3].hear(copy(m)); send(q % 3) } }
      asked(ps); for (let i = 0; i < 3; i++) send(i); for (let q = 0; box.some((b) => b.length) && q < 3000; q++) { const m = box[q % 3].shift(); if (m) { ps[q % 3].hear(copy(m)); send(q % 3) } }
      const l = ps.map((p) => shown(p)), j = l.findIndex((x) => x !== l[0]); if (j > 0) return `copies differ${diff(l[j], l[0])}`
      const g = ps.map((p) => JSON.stringify([gone(p), totals(p)])); return new Set(g).size > 1 ? `other rows: ${g}` : null
    } catch (e) { return `THREW ${String((e as Error).stack).slice(0, 400)}` }
  }
  const steps = (t: string): Any[] => t.split(' ').map((w) => { const m = /^(.):([a-z]+)(\d)(\d)$/.exec(w)!; return { i: 'abc'.indexOf(m[1]), k: m[2], x: +m[3], y: +m[4] } })
  for (const t of ['c:in10 b:in70 a:hear72 a:hear02 a:by01', 'a:in70 c:del41 a:in40 a:hear70 a:by61']) eq(play(steps(t)), null, `rows that others have put in, hidden by a condition (${t}): the same for everybody`)
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    let a = seed * 7919; const n = (k: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >> 8) % k }
    let acts: Any[] = Array.from({ length: 14 }, () => ({ k: KINDS[n(KINDS.length)], i: n(3), x: n(8), y: n(3) })), why = play(acts)
    if (!why) continue
    if (bad.length < 3) for (let more = true; more;) { more = false; for (let i = 0; i < acts.length; i++) { const l = acts.filter((_, j) => j !== i), w = play(l); if (w && w.slice(0, 12) === why!.slice(0, 12)) { acts = l; why = w; more = true; break } } }
    bad.push(`${seed}: ${acts.map((x) => `${'abc'[x.i]}:${x.k}${x.x}${x.y}`).join(' ')} ${why.slice(0, 500)}`)
  }
  ok(!bad.length, `three people in any order: ${RUNS - bad.length} of ${RUNS} end the same, with the same rows and totals`, bad.slice(0, 3))
}

console.log('\nvalues that make no sense')
{
  const runs = Array.from({ length: 1e5 }, (_, i) => [i * 2, i * 2]), junk: Any[] = [null, 5, 'x', [], {}, { n: 1 }, { n: 1, ref: 'A1:C9' }, { n: 1, ref: 'x'.repeat(1e5) }, { n: '1', ref: 'A1:C9' }, { n: 1e300, ref: 'A1:C9' }, { n: 1, ref: 'C9:A1' }, { n: 1, ref: 'A1:XFD1048576' }, { n: 1, ref: {} }, { n: 1, ref: '#REF!' }, JSON.parse('{"__proto__":{"n":1,"ref":"A1:B2"}}')]
  const entries: Any[] = [null, 5, [], {}, { n: 1, c: 0 }, { n: 1, c: 0, where: 5, hidden: [[1, 2]] }, { n: 1, c: 0, where: { op: 'isOneOf', values: 7 }, hidden: 'x' }, { n: 1, c: 0, where: { op: 'contains', v: {} }, hidden: [[1, 1e15], [-5, 3], ['1', '2'], null, [3], [5, 2]] }, { n: 1, c: 1e9, where: { op: 'isBlank' }, hidden: [[1, 2]] }, { n: 1, c: '0', where: { op: 'isBlank' }, hidden: [[1, 2]] },
    { n: 1, c: 0, where: { op: 'topN', n: 1e300 }, hidden: runs }, { n: 1, c: 0, where: { op: '__proto__' }, hidden: [[0, 1048575]] }, { n: 1, c: 0, where: { op: 'fromTheFuture' }, hidden: Array(1e5).fill([1, 1048575]) }, { n: 1, c: 0, where: { op: 'between', lo: [], hi: { a: 1 } }, hidden: Array(1e5).fill([1, 1048575]) }, JSON.parse('{"__proto__":{"n":1,"c":0},"n":1,"c":1,"where":{"op":"equals"},"hidden":[[2,3]]}')]
  const bad: Any[] = [], use = (p: Any): void => { hiddenRows(s(p)); filterOf(s(p)); calculated(p.store.doc); again(p); by(p, 1, over(20)); p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: 1 }); p.store.undo(); off(p); if (gone(p).length) throw new Error('rows are hidden after off'); p.c({ op: 'setCanvasCells', sheet: 's', cells: { A2: { v: 'fine' } } }); if (s(p).cells.A2.v !== 'fine') throw new Error('no edit') }
  const trial = (what: string, f: () => void): void => { const t = performance.now(); try { f() } catch (e) { bad.push([what, String((e as Error).stack).slice(0, 240)]) } const ms = performance.now() - t; if (ms > (what.endsWith('many') ? 6000 : 1500)) bad.push([what, Math.round(ms)]) } // (20,000 fields are 20,000 edits)
  const all = [...junk.map((f, i) => [`filter ${i}`, { filter: f, 'filterBy:a': { n: 1, c: 0, where: { op: 'isBlank' }, hidden: [[2, 3]] } }]), ...entries.map((e, i) => [`condition ${i}`, { filter: { n: 1, ref: 'A1:C9' }, 'filterBy:a': e }]), ['many', { filter: { n: 1, ref: 'A1:C9' }, ...Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`filterBy:${i}`, { n: 1, c: i % 5, where: { op: 'isBlank' }, hidden: [[1, 3]] }])) }]] as Array<[string, Any]>
  for (const [what, more] of all) {
    trial(`file, ${what}`, () => use(new Person('eve', book(copy(more)))))
    trial(`copy, ${what}`, () => { const a = new Person('ann', book()), e = new Person('eve', book(copy(more))); a.merge(e); use(a) })
    trial(`edit, ${what}`, () => { const a = new Person('ann', book()), b = new Person('bob', book()), ops = Object.entries(more).map(([k, v], i) => ({ a: 'eve', s: i + 1, l: i + 1, op: 'set', n: 's\u001fs', k, v: copy(v) })); a.hear(copy(ops)); b.hear(ops); if (shown(a) !== shown(b)) throw new Error('copies differ'); use(a) })
  }
  ok(!bad.length, `${all.length} kinds of nonsense, from a file, from a copy and as an edit: dash opens it, goes on working, and at once`, bad.slice(0, 6))
}

console.log('\nhow large it gets')
{
  const N = 100_000, cells: Any = { A1: { v: 'Name' }, B1: { v: 'Sum' }, D1: { f: `=SUBTOTAL(109,B2:B${N + 1})` } }
  for (let i = 0; i < N; i++) { cells[`A${i + 2}`] = { v: i % 2 ? 'Kim' : 'Bo' }; cells[`B${i + 2}`] = { v: i < N / 2 ? 1 : 2 } }
  const doc = { format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: 'x', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] }, a = new Person('ann', copy(doc)), b = new Person('bob', copy(doc))
  a.c(planFilterOn(s(a), { r0: 0, c0: 0, r1: N, c1: 1 })); b.hear(a.mail())
  for (const [what, c, pred, most] of [['every other row of 100,000', 0, name('Kim'), 900_000], ['the last 50,000 in one piece', 1, { op: 'less', v: 2 }, 400]] as Any) {
    const t = performance.now(); by(a, c, pred); const ms = performance.now() - t, m = a.mail(), sent = JSON.stringify(m).length, key = Object.keys(s(a)).filter((k) => k.startsWith('filterBy:')).at(-1)!, t1 = performance.now(); b.hear(m); const heard = performance.now() - t1
    ok(sent < most && ms < 4000 && heard < 4000, `${what}: ${sent} characters sent, ${JSON.stringify(s(a)[key]).length} in the file; ${Math.round(ms)} ms to apply, ${Math.round(heard)} ms to hear`)
  }
  eq(calculated(b.store.doc).get('s')!.values.get(cellKey(0, 3)), 25_000, 'and the other person has the total')
}

console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
