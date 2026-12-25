#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What was written in deleted rows, columns and comments leaves no window (docs/dash-collab.md §6.5): a file, an invite and
// what a joiner is sent say that there was something, and the lines come back whole all the same.
//
//   node --no-warnings scripts/test-dash-deleted-lines.ts
import { Win, SYNC_V, copy, relayOf, settle, sharedBook, until } from './lib/dash-live-room.ts'
type Any = any
const { withUsedWords } = await import('../dash/src/words.ts') as Any
const { inviteCopy } = await import('../dash/src/share.ts') as Any
let checks = 0, failures = 0
const ok = (c: unknown, m: string, more?: unknown): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok   ' : 'FAIL '} ${m}${c || more === undefined ? '' : `\n        ${JSON.stringify(more)}`}`) }
const up = (w: Any): Promise<boolean> => until(() => w.tr.status === 'open' && !w.tr.inReplay, 4000), quiet = (w: Any): Promise<boolean> => until(() => !w.tr.edits.size && !w.tr.inFlight, 4000)
const T = (w: Any): Any => w.doc.sheets.find((s: Any) => s.id === 't'), G = (w: Any): Any => w.doc.sheets.find((s: Any) => s.id === 'g')
const row = (at: number, n: number): Any => ({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at, count: n }), col = (at: number, n: number): Any => ({ ...row(at, n), axis: 'col' })
const val = (w: Any, c: string, rid: number): Any => { const t = T(w), i = t.rids.flatMap(([a, n]: Any) => Array.from({ length: n }, (_, k) => a + k)).indexOf(rid), d = t.data[c]; return i < 0 || !d ? undefined : d.enc === 'dict' ? d.dict[d.idx[i]] : d.v[i] }
/** Ann and Bob, live, and what is left of a word in all that Ann's window hands out */
const { convertToRange } = await import('../dash/src/tableize.ts') as Any
const two = async (): Promise<Any> => { const F: Any = await sharedBook(), A: Any = new Win(F).join(), B: Any = new Win(F).join(); await up(A); await up(B); await settle(150); return { F, A, B } }
const out = async (w: Any, word: string): Promise<string[]> => {
  await quiet(w); await settle(50)
  const inv = await inviteCopy(withUsedWords(w.doc)); // (as it is written: saveui.ts)
  w.session.stampInto(inv, { edits: false })
  return Object.entries({ file: w.file(), invite: inv, snapshot: w.session.snapshot() }).filter(([, x]) => JSON.stringify(x).includes(word)).map(([k]) => k)
}
/** Ann deletes; Bob types there before he hears it; Ann is cut off before she hears that; and the room makes a snapshot */
const missed = async (del: Any, type: Any): Promise<Any> => {
  const r = await two(), { A, B } = r, real = B.tr.ws.onmessage
  B.tr.ws.onmessage = (e: Any) => setTimeout(() => real(e), 250)
  A.tr.ws.onmessage = () => {}
  A.commit(del); await settle(60); B.commit(type); await settle(60); A.leave(); await settle(800); await B.tr.uploadSnapshot(B.tr.seq); await settle(200)
  return r
}
const jobs: Array<() => Promise<void>> = []
const part = (f: () => Promise<void>): void => { jobs.push(f) }

part(async () => {
  const { A, B, F } = await two()
  A.commit({ op: 'setCanvasCells', sheet: 'g', cells: { B5: { v: 'SECRET1' }, C5: { f: '="SECRET2"' }, D3: { v: 'SECRET3' }, A1: { f: '=B5' } } }); A.commit({ op: 'setComment', sheet: 'g', id: 'c', comment: { id: 'c', author: 'a', at: '2026-01-01T00:00:00Z', text: 'SECRET4' } })
  A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['SECRET5'] }); A.commit({ op: 'setOverrides', sheet: 't', keys: ['a:2'], v: [{ v: 'SECRET6' }] }); A.commit({ op: 'addColumn', sheet: 't', column: { id: 'x', name: 'SECRET7', type: 'text' }, at: 1, data: { enc: 'raw', v: Array.from({ length: 4 }, () => null) } })
  await quiet(A); const before = await out(A, 'SECRET'); await until(() => A.see() === B.see(), 3000)
  A.commit(row(4, -1)); A.commit(col(3, -1)); A.commit({ op: 'setComment', sheet: 'g', id: 'c' }); A.commit({ op: 'deleteRows', sheet: 't', rids: [2] }); A.commit({ op: 'removeColumn', sheet: 't', col: 'x' }); await settle(500)
  const [a, b] = [await out(A, 'SECRET'), await out(B, 'SECRET')]
  ok(before.length === 3 && !a.length && !b.length, 'deleted rows, columns and comments, on a spreadsheet and in a dataset: in no file, no invite and no snapshot, of who deleted them and of the other', [before, a, b])
  await A.tr.uploadSnapshot(A.tr.seq); await settle(200); const J: Any = new Win(F).join(); await up(J); await settle(200)
  ok(J.see() === A.see() && !JSON.stringify(J.session.state.toJSON(true)).includes('SECRET'), 'who joins is not sent it')
  for (let i = 0; i < 5; i++) A.store.undo()
  ok(await until(() => [A, B, J].every((w) => G(w).cells.B5?.v === 'SECRET1' && G(w).cells.D3?.v === 'SECRET3' && G(w).comments?.[0]?.text === 'SECRET4' && T(w).columns[1]?.name === 'SECRET7' && T(w).cells?.['a:2']?.v === 'SECRET6') && A.see() === B.see() && A.see() === J.see(), 4000), 'and all of it is back for everybody when that is undone', [A, B, J].map((w) => w.see()))
  for (const w of [A, B, J]) w.close()
})
for (const [what, del, type, cell, got] of [
  ['a row of a spreadsheet', row(4, -1), { op: 'setCanvasCells', sheet: 'g', cells: { B5: { v: 'late' } } }, 'B5', (w: Any): Any => G(w).cells.B5?.v],
  ['a column of a spreadsheet', col(1, -1), { op: 'setCanvasCells', sheet: 'g', cells: { B5: { v: 'late' } } }, 'B5', (w: Any): Any => G(w).cells.B5?.v],
  ['a row of a dataset', { op: 'deleteRows', sheet: 't', rids: [3] }, { op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['late'] }, 'A 3', (w: Any): Any => val(w, 'a', 3)],
  ['a corrected cell of a dataset', { op: 'deleteRows', sheet: 't', rids: [3] }, { op: 'setOverrides', sheet: 't', keys: ['a:3'], v: [{ v: 'late' }] }, 'A 3', (w: Any): Any => T(w).cells?.['a:3']?.v],
  ['a column of a dataset', { op: 'removeColumn', sheet: 't', col: 'a' }, { op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['late'] }, 'A 3', (w: Any): Any => val(w, 'a', 3)],
] as Any) {
  part(async () => {
    const { A, B } = await missed(del, type)
    A.join(); await up(A); await settle(100); A.store.undo()
    ok(await until(() => got(A) === 'late' && got(B) === 'late' && A.see() === B.see(), 4000), `${what}: somebody typed there when it was deleted, and it was not heard: undone, it is asked for and there for both`, [got(A), got(B), A.session.state.wants])
    A.close(); B.close()
  })
  part(async () => {
    const { A, B, F } = await missed(del, type), had = JSON.stringify(A.session.state.toJSON(true)).includes('late')
    B.close(); A.join(); await up(A); await settle(100); A.store.undo(); ok(!had && got(A) !== 'late', `CONTROL: ${what}: it was not heard`)
    ok(await until(() => A.notices.some((n: Any) => n.code === 'not-back'), 9000) && A.notices.filter((n: Any) => n.code === 'not-back').length === 1 && A.notices.find((n: Any) => n.code === 'not-back').cells.includes(cell), `…and nobody has it any more: who undoes is told which cell, once (${what})`, A.notices)
    const n = relayOf(F).frames.length; await settle(3500); ok(relayOf(F).frames.length - n <= 3, '…and it is not asked for without end', relayOf(F).frames.length - n)
    A.close()
  })
}
part(async () => {
  // Ann closes and opens her own file; Bob, who deleted it, undoes
  const { A, B } = await two(); A.set('B5', 'mine'); await until(() => B.cell('B5') === 'mine', 3000); B.commit(row(4, -1)); await until(() => A.cell('B5') === undefined, 3000); await quiet(B)
  const f = A.file(); A.close(); const C: Any = new Win(f).join(); await up(C); C.store.undo(); const still = C.cell('B5') === undefined; B.store.undo()
  ok(still && await until(() => C.cell('B5') === 'mine' && C.see() === B.see(), 3000), 'a row deleted, the file saved, closed and opened, and the delete undone by who made it: it is back in the opened one'); B.close(); C.close()
})
part(async () => {
  // overlapping rows, each undoes
  const { A, B } = await two(); A.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A3: { v: '3' }, A4: { v: '4' }, A5: { v: '5' }, A6: { v: '6' } } }); await until(() => A.see() === B.see(), 3000); const start = A.see(); await quiet(A)
  A.commit(row(2, -3)); B.commit(row(3, -3)); await until(() => A.see() === B.see() && A.cell('A6') === undefined, 3000); await settle(200)
  A.store.undo(); await settle(300); B.store.undo()
  ok(await until(() => ['A3', 'A4', 'A5', 'A6'].every((k) => A.cell(k) === k[1] && B.cell(k) === k[1]) && A.see() === B.see(), 4000), 'two people delete rows that overlap, and each undoes: all of them are back', [G(A).cells, G(B).cells]); A.close(); B.close()
})
part(async () => {
  // cut and pasted elsewhere, sorted, a row put in above; then undone
  const { A, B } = await two(); A.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A5: { v: 'cut' }, B5: { v: 'too' }, D1: { f: '=A5' }, D2: { f: '=SUM(A4:A6)' } } }); await until(() => A.see() === B.see(), 3000)
  A.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { A9: { v: 'cut' }, B9: { v: 'too' } } }]); A.commit(row(4, -1)); await quiet(A); const f = A.file(), C: Any = new Win(f).join(); await up(C)
  ok(C.cell('A8') === 'cut' && C.cell('B8') === 'too' && G(C).cells.D1.f === '=#REF!', 'a row pasted elsewhere and then deleted: the pasted cells keep their text in the file', G(C).cells)
  B.commit(row(1, 1)); await until(() => A.cell('A9') === 'cut', 3000); A.store.undo()
  ok(await until(() => [A, B, C].every((w) => w.cell('A6') === 'cut' && w.cell('A10') === 'cut' && G(w).cells.D1.f === '=A6' && (G(w).cells.D3?.f ?? G(w).cells.D2?.f) === '=SUM(A5:A7)') && A.see() === B.see() && A.see() === C.see(), 4000), 'a row put in between the delete and its undo: the row is back in its place, and the formulas that name it', [A, B, C].map((w) => G(w).cells))
  for (const w of [A, B, C]) w.close()
})
part(async () => {
  const { A, B } = await two(); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['zz'] }); await until(() => val(B, 'a', 2) === 'zz', 3000); A.commit({ op: 'deleteRows', sheet: 't', rids: [2] }); await quiet(A); await until(() => A.see() === B.see(), 3000)
  const f = A.file(), C: Any = new Win(f).join(); await up(C); const rids = T(B).rids.flatMap(([a, n]: Any) => Array.from({ length: n }, (_, k) => a + k)).reverse(); B.commit([{ op: 'deleteRows', sheet: 't', rids }, { op: 'insertRows', sheet: 't', rids, at: rids.map((_: Any, i: number) => i), values: Object.fromEntries(T(B).columns.map((c: Any) => [c.id, rids.map((x: number) => val(B, c.id, x) ?? null)])) }]); await until(() => A.see() === B.see(), 3000); A.store.undo()
  ok(await until(() => [A, B, C].every((w) => val(w, 'a', 2) === 'zz') && A.see() === B.see() && A.see() === C.see(), 4000), 'a dataset sorted between the delete of a row and its undo: the row is back with what was in it, for who opened the file too', [A, B, C].map((w) => val(w, 'a', 2)))
  for (const w of [A, B, C]) w.close()
})
part(async () => {
  // a chart over the row
  const { A, B } = await two(); A.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { A3: { v: 1 }, A4: { v: 2 }, A5: { v: 3 } } }, { op: 'setSheetProps', sheet: 'g', props: { charts: [{ id: 'ch', type: 'bar', title: 'C', x: 0, y: 0, w: 5, h: 5, cells: { sheet: 'g', ref: 'A3:A5' } }] } }]); await until(() => A.see() === B.see(), 3000); const start = JSON.stringify(G(A).charts), f0 = G(A).charts !== undefined
  A.commit(row(4, -1)); await quiet(A); const C: Any = new Win(A.file()).join(); await up(C); A.store.undo()
  ok(f0 && await until(() => [A, B, C].every((w) => JSON.stringify(G(w).charts) === start && w.cell('A5') === 3), 4000), 'a chart over a deleted row reads it again when it is back, for everybody', [A, B, C].map((w) => G(w).charts)); for (const w of [A, B, C]) w.close()
})
part(async () => {
  // of a cell that is only marked, an undo step's own idea is not sent over what somebody else wrote there
  const { A, B } = await two(); A.set('B5', 'old'); await until(() => B.cell('B5') === 'old', 3000); A.commit(row(4, -1)); await quiet(A); const s = A.session.state, n = 's\u001fg', k = 'g\u001fB5'
  delete s.stash[n][k]; delete s.regs[n][k]; s.gaps = { [n]: { [k]: [50, 'x'] } }; const at = A.session.log.length; A.store.undo()
  ok(!JSON.stringify(A.session.log.slice(at)).includes('old'), 'an undo does not send its own idea of a cell in which somebody else wrote later', A.session.log.slice(at)); A.close(); B.close()
})
part(async () => {
  // the row put in anew reaches who has the late text before the question does
  const { A, B } = await two(), n = 'r\u001ft\u001f3', k = 'v\u001fa'; B.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['late'] }); const r = copy(B.session.state.regs[n][k]); A.commit({ op: 'deleteRows', sheet: 't', rids: [3] })
  await until(() => A.see() === B.see() && val(B, 'a', 3) === undefined, 3000); ok(!B.session.state.give([[n, k, r]]).length, 'what is in a row that is still deleted is given to nobody'); await quiet(A); A.commit({ op: 'insertRows', sheet: 't', rids: [3], at: [2], values: { a: ['other'] } }); await until(() => val(B, 'a', 3) === 'other', 3000)
  const got = B.session.state.give([[n, k, r]]); ok(got.length === 1 && got[0][3] === 'late', 'who has it gives what was typed, also when the row has been put in anew since, and not what is there now', got); A.close(); B.close()
})
part(async () => {
  // a row put in with values while the column was being deleted: the value is as old as the row
  for (const heard of [false, true]) {
    const { A, B, F } = await two(), C: Any = new Win(F).join(); await up(C); B.set('A1', 'x'); B.set('A1', 'y'); await quiet(B); await until(() => A.cell('A1') === 'y', 3000)
    if (!heard) A.leave()
    B.commit({ op: 'insertRows', sheet: 't', rids: [9001], at: [4], values: { a: ['BOBS'], b: [9] } }); A.commit({ op: 'removeColumn', sheet: 't', col: 'a' }); if (!heard) { A.join(); await up(A) }
    await until(() => A.see() === B.see() && A.see() === C.see(), 3000); await quiet(A); await C.tr.uploadSnapshot(C.tr.seq); await settle(200); A.store.undo(); await settle(300); const D: Any = new Win(F).join(); await up(D)
    ok(await until(() => [A, B, C, D].every((w) => val(w, 'a', 9001) === 'BOBS') && [B, C, D].every((w) => w.see() === A.see()), 4000), `a row put in with values while its column was being deleted${heard ? ', heard before the undo' : ''}: undone, the values are there for everybody, who comes later too`, [A, B, C, D].map((w) => val(w, 'a', 9001))); for (const w of [A, B, C, D]) w.close()
  }
})
part(async () => {
  // much, and much asked for
  const { A, B } = await two(), cells: Any = {}; for (let r = 0; r < 1000; r++) for (let c = 0; c < 10; c++) cells[`${'ABCDEFGHIJ'[c]}${r + 2}`] = { v: r }
  A.leave(); A.commit({ op: 'setCanvasCells', sheet: 'g', cells }); A.commit(row(1, -1000)); let t = performance.now(); A.session.snapshot(); t = performance.now() - t; ok(t < 1000, `10,000 written cells deleted: a snapshot takes no time (${t.toFixed()} ms)`)
  const big = 'x'.repeat(200_000); B.set('Z1', big); const n = 's\u001fg', k = 'g\u001fZ1', r = B.session.state.regs[n][k], given = B.session.state.give(Array.from({ length: 20_000 }, () => [n, k, r])); ok(given.length === 1, 'the same asked for twenty thousand times is given once', given.length); A.close(); B.close()
})
part(async () => {
  // a comment deleted before the workbook was shared is nobody else's business
  const F: Any = await sharedBook(); F.collab.on = false; const A: Any = new Win(F); A.commit({ op: 'setComment', sheet: 'g', id: 'c', comment: { id: 'c', author: 'a', at: '2026-01-01T00:00:00Z', text: 'SECRET' } }); A.commit({ op: 'setComment', sheet: 'g', id: 'c' })
  A.doc.collab.on = true; A.session.keepBack(); const s = JSON.stringify(A.session.snapshot()); ok(!s.includes('SECRET') && !s.includes('"gaps"'), 'a comment deleted before sharing: not even that there was a text'); A.store.undo(); ok(G(A).comments?.[0]?.text === 'SECRET', 'and its undo brings it back'); A.close()
})
part(async () => {
  // peers: nothing that was not asked for, and no other version of the format
  const { A, B, F } = await two(); A.set('B5', 'mine'); await until(() => B.cell('B5') === 'mine', 3000); const was = A.see()
  B.session.send({ t: 'give', a: B.session.actor, list: [['s\u001fg', 'g\u001fB5', [99, 'x'], { v: 'forged' }], ['__proto__', 'x', [1, 'x'], 1], null, ['r\u001ft\u001f2', 'v\u001fa', [99, 'x'], 'forged']] }); B.session.send({ t: 'want', a: B.session.actor, list: [['__proto__', 'constructor', [1, 'x']], 7, ['s\u001fg', 'g\u001fZ99', [1, 'x']]] }); await settle(300)
  ok(A.see() === was && ({} as Any).x === undefined, 'what nobody asked for is not taken')
  const f = A.file(); f.collab.sync.gaps = { 's\u001fg': { 'g\u001fB5': 'x' } }; const C: Any = new Win(f); ok(C.cell('B5') === 'mine', 'a file with marks that are none opens'); C.close()
  A.session.onFrame({ t: 'ops', a: 'old', pv: 2, ops: [{ a: 'old', s: 1, l: 500, op: 'cvc', sh: 'g', keys: ['B5'], v: [{ v: 'old build' }], m: [1] }] }); A.session.onFrame({ t: 'want', a: 'old', pv: 2, list: [] }); const n = relayOf(F).frames.length; await settle(300)
  ok(SYNC_V === 3 && A.see() === was && relayOf(F).frames.length === n, 'a build of the format before this one (main’s, version 2) in the same room: neither hears the other, nothing is lost and nobody asks')
  A.close(); B.close()
})
part(async () => {
  // what is in the open window stays there: a snapshot in between takes nothing from an undo
  const { A, B, F } = await two(); A.set('B5', 'mine'); await until(() => B.cell('B5') === 'mine', 3000); A.commit(row(4, -1)); await until(() => B.cell('B5') === undefined, 3000); await quiet(A)
  A.leave(); B.set('A1', 'x'); await settle(300); await B.tr.uploadSnapshot(B.tr.seq); await settle(200); B.close(); A.join(); await up(A); const x = A.cell('A1'); A.store.undo(); await settle(300)
  const C: Any = new Win(F).join(); await up(C)
  ok(x === 'x' && A.cell('B5') === 'mine' && !A.notices.length && await until(() => C.cell('B5') === 'mine', 3000), 'a row deleted, a snapshot of the room taken over, the other one gone, and undone: all of it is back, and whoever comes has it', [x, A.cell('B5'), A.notices]); A.close(); C.close()
})
part(async () => {
  // what somebody set on a column while a colleague made a spreadsheet of the dataset waits, and is not for a file
  const { A, B, F } = await two(), C: Any = new Win(F).join(); await up(C); A.leave(); B.set('A1', 'x'); B.set('A1', 'y'); B.commit([{ op: 'setColumn', sheet: 't', col: 'b', patch: { options: ['SECRETOPT'] } }, { op: 'setColumn', sheet: 't', col: 'b', patch: { formula: '1234567*2' } }]); await until(() => JSON.stringify(C.doc).includes('SECRETOPT'), 3000)
  A.commit(convertToRange(A.doc, 't').patches); A.join(); await up(A); await until(() => A.cell('A1') === 'y', 3000); await quiet(A); const T = (w: Any): Any => w.doc.sheets.find((s: Any) => s.id === 't')
  const j = JSON.stringify([A.file(), A.session.snapshot()]); ok(T(A).kind === 'canvas' && !/SECRETOPT|1234567/.test(j), 'a list of choices and a formula set on a dataset that is a spreadsheet here: in no file and no snapshot', j.match(/.{60}(SECRETOPT|1234567).{20}/g)); for (const w of [A, B, C]) w.close()
})
await Promise.all(jobs.map(async (f, i) => { try { await f() } catch (e) { ok(false, `part ${i} threw ${String((e as Error).stack).slice(0, 300)}`) } }))
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
