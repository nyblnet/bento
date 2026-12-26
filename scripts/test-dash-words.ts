#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A WRITTEN COPY HOLDS ONLY THE WORDS STILL IN IT.
//
//   node scripts/test-dash-words.ts
//
// A text column keeps each word once and a number per row. A deleted row's word,
// or a typed-over cell's, stayed in that list, in every file and every copy of it.
// Read here as raw text, the way somebody curious would. The built app's own
// buttons are scripts/test-dash-words-browser.mjs.

const RealResponse = globalThis.Response // the relay harness puts its own in place; zip needs the real one
const { Win, content, copy, settle, sharedBook, until, words } = await import('./lib/dash-live-room.ts')
const saving = await import('../dash/src/saving.ts') as any
const { withUsedWords } = await import('../dash/src/words.ts').catch(() => ({ withUsedWords: (d: any) => d })) as any
const { inviteCopy, readerCopy, readingCopy } = await import('../dash/src/share.ts')
const { exportXlsx } = await import('../dash/src/xlsx.ts') as any
const { readZip } = await import('../kernel/src/convert/zip.ts')

export {}
let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const has = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x)).match(/SECRET[a-z-]*/g)?.join(', ')
const bare = (d: any) => { const x = copy(d); if (x.collab) delete x.collab.sync; return x }
/** a workbook where something was deleted in every way there is */
async function book(on: boolean) {
  const b = await sharedBook(); b.collab.on = on
  const w: any = new Win(b), T = 't'
  w.commit({ op: 'setCells', sheet: T, col: 'a', rids: [1, 2], v: ['SECRET-typed-over', 'SECRET-row'] })
  w.commit({ op: 'setCells', sheet: T, col: 'a', rids: [1], v: ['kept'] })
  w.commit({ op: 'deleteRows', sheet: T, rids: [2] })
  w.commit({ op: 'addColumn', sheet: T, column: { id: 'z', name: 'Z', type: 'text' }, data: { enc: 'dict', dict: ['SECRET-column'], idx: [0, 0, 0] } })
  w.commit({ op: 'removeColumn', sheet: T, col: 'z' })
  const tab = { id: 'x', name: 'X', kind: 'table', rids: [[1, 1]], nextRid: 2, steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }], data: { a: { enc: 'dict', dict: ['SECRET-tab'], idx: [0] } } }
  w.commit({ op: 'setSheet', id: 'x', sheet: tab }); w.commit({ op: 'setSheet', id: 'x' })
  w.set('D1', 'SECRET-grid'); w.set('D1', null)
  return w
}

console.log('every kind of copy, as text')
for (const on of [false, true]) {
  const w = await book(on), kind = on ? 'shared' : 'never shared'
  ok(!!has(w.doc), `control: the open workbook (${kind}) still has them, for undo (${has(w.doc)})`)
  const wrote: any[] = []
  await saving.saveRevision(w.store, async (d: any) => { wrote.push(copy(d)); return 'x' }, () => 'nowhere', { adopt() {}, clean() {} })
  ok(!has(bare(wrote[0])), `${kind}: ⌘S, the automatic save, Save a copy and an in-place update (${has(bare(wrote[0])) ?? 'none'})`)
  ok(!has(bare(w.file())), `${kind}: a file written another way (${has(bare(w.file())) ?? 'none'})`)
  ok(content(wrote[0]) === w.see(), '  and it says what the screen says')
  if (!on) ok(!has(wrote[0]), '  with nothing left anywhere in it')
  else ok(wrote[0].collab.sync !== undefined, '  (the sync state of a shared file does hold deleted text: docs/dash-collab.md §6.5)')
  const relayResponse = globalThis.Response
  globalThis.Response = RealResponse
  const x = await exportXlsx(copy(w.doc), {})
  const parts = await readZip(x.bytes ?? x)
  globalThis.Response = relayResponse
  ok(parts.size > 3 && ![...parts.values()].some((p) => has(new TextDecoder().decode(p))), `${kind}: an Excel export`)
  if (on) {
    for (const [name, d] of [['a view-only copy', readerCopy(withUsedWords(w.doc))], ['a reading copy', readingCopy(withUsedWords(w.doc))]] as const) ok(!has(d), `${name}: none anywhere, sync state included (${has(d) ?? 'none'})`)
    const inv = await inviteCopy(withUsedWords(w.doc))
    ok(!has(inv), 'an invite, beside its sync state')
    const snap = w.session.snapshot()
    ok(!has(snap.doc), 'the workbook a session uploads for those who join')
  }
  // undo, after all of that
  for (let i = 0; i < 9; i++) w.store.undo()
  const row = w.doc.sheets.find((s: any) => s.id === 't')
  ok(row.data.a.idx.map((k: any) => row.data.a.dict[k]).includes('y') && w.see() !== '', 'undo after a save goes back through all of it')
  w.close()
}
{
  const w = await book(false)
  const before = JSON.stringify(w.doc); w.file(); withUsedWords(w.doc)
  ok(JSON.stringify(w.doc) === before, 'writing does not touch the open workbook')
  w.store.undo(); w.store.undo(); w.store.undo(); w.store.undo(); w.store.undo(); w.store.undo(); w.store.undo(); w.store.undo() // …the column, and the row
  const t = w.doc.sheets.find((s: any) => s.id === 't')
  ok(t.data.a.idx.map((k: any) => t.data.a.dict[k]).includes('SECRET-row'), 'and undo still brings the deleted row back with its text')
  w.close()
}

console.log('\ncopies with different word lists')
{
  const F = await sharedBook(); let A: any = new Win(F), B: any = new Win(F)
  A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1, 3], v: ['alpha', 'gone'] }); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['beta'] })
  B.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [4], v: ['gamma'] }); B.commit({ op: 'deleteRows', sheet: 't', rids: [2] })
  const again = (w: any) => { const f = copy(w.file()); w.close(); return new Win(f) }
  A = again(A); B = again(B)
  const list = (w: any) => w.doc.sheets.find((s: any) => s.id === 't').data.a.dict.join()
  ok(list(A) !== list(B) && !list(A).includes('gone'), `control: two saved copies list different words (${list(A)} | ${list(B)})`)
  A.join(); await settle(250); B.join()
  ok(await until(() => A.see() === B.see(), 6000) && /alpha/.test(A.see()) && /gamma/.test(A.see()) && /beta/.test(B.see()), 'and come together with the edits of both')
  A.close(); B.close()
}

console.log('\nodd lists')
{
  const t = (d: any) => ({ sheets: [{ id: 's', kind: 'table', rids: [[1, d.idx?.length ?? 0]], columns: [], data: { a: d } }] })
  const out = (d: any) => (withUsedWords(t(d)) as any).sheets[0].data.a
  const full = { enc: 'dict', dict: ['a', 'b'], idx: [1, 0, null] }
  ok(out(full) === full, 'a list with every word in use is not made again')
  ok(JSON.stringify(out({ enc: 'dict', dict: ['x', 'a', 'y', 'b'], idx: [3, null, 1, 3] })) === '{"enc":"dict","dict":["a","b"],"idx":[1,null,0,1]}', 'words keep their order, blanks stay blank')
  const bad = out({ enc: 'dict', dict: ['x', 'a', 'y'], idx: [1, 7, -1, 1.5] })
  ok(bad.dict.join() === 'a' && bad.idx.every((k: any, i: number) => i === 0 ? k === 0 : bad.dict[k] === undefined), 'a number that points at no word (a damaged file) still points at none')
  for (const d of [{ enc: 'raw', v: [1] }, { enc: 'pack', z: 'x' }, { enc: 'dict' }]) ok(out(d) === d, `left alone: ${JSON.stringify(d)}`)
}

console.log('\ntime')
{
  const n = 300_000, dict = Array.from({ length: 50_000 }, (_, i) => `${i} ${words(12, i + 1)}`)
  const doc: any = { sheets: [{ id: 's', kind: 'table', rids: [[1, n]], columns: [], data: Object.fromEntries(['a', 'b', 'c'].map((c, j) => [c, { enc: 'dict', dict, idx: Array.from({ length: n }, (_, i) => (i * 7 + j) % 49_990) }])) }] }
  const t0 = performance.now(); const text = JSON.stringify(doc); const t1 = performance.now(); withUsedWords(doc); const t2 = performance.now()
  ok(t2 - t1 < 1500, `three columns of 300,000 rows and 50,000 words, ${(text.length / 1e6).toFixed(0)} MB: ${Math.round(t2 - t1)} ms, beside ${Math.round(t1 - t0)} ms to write it out as text once`)
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
