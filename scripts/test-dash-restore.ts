#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WORK RESTORED AFTER A CRASH REACHES THE OTHERS, AND TAKES NOTHING OF THEIRS BACK.
//
//   node scripts/test-dash-restore.ts [--lives=300] [--seed=1]
//
// Real windows and the real relay in one process (lib/dash-live-room.ts); no
// network. A window crashes, its file is opened again and its backup restored, as
// recovery.ts does. The buttons are in test-dash-restore-browser.mjs. On a build
// from before it, the restore is the swap that build made.

import { SYNC_V, DashSync, SyncSession, Win, copy, relayOf, settle, sharedBook, until } from './lib/dash-live-room.ts'
const { keepLiveIdentity, ...recovery } = await import('../dash/src/recovery.ts') as any
const { contentHash, sameContent = () => false } = await import('../dash/src/sync/origin.ts') as any
const { withUsedWords } = await import('../dash/src/words.ts').catch(() => ({ withUsedWords: (d: any) => d })) as any
const { diffDocs } = await import('../dash/src/docdiff.ts').catch(() => ({ diffDocs: () => null })) as any
const { overlaps } = await import('../dash/src/sync/restore.ts').catch(() => ({ overlaps: () => [] })) as any
const { applyPatch } = await import('../dash/src/store.ts')
const { parseDoc } = await import('../dash/src/model.ts') as any
const arg = (k: string, d: number) => Number(process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d)

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const eq = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)?.slice(0, 200)}, wanted ${JSON.stringify(b)?.slice(0, 200)}`}`)
const same = (a: any, b: any, m: string) => ok(a.see() === b.see(), m)

/** what the backup store holds after an edit (kernel putRecovery: no `collab`) */
const backupOf = (w: any) => { const { collab: _c, ...d } = recovery.backupCopy ? recovery.backupCopy(w.doc, w.session.versions) : withUsedWords(w.doc); return copy(d) }
const crash = (w: any) => { const b = backupOf(w); w.close(); return b }
/** as Restore does: `file` is the file as it was opened */
function restore(w: any, file: any, backup: any): { how: string; undo?: (() => boolean) | null; kept: any[] } {
  const f = parseDoc(JSON.stringify(file)).doc
  const { backupOf: made, ...plain } = backup
  const doc = keepLiveIdentity(parseDoc(JSON.stringify(plain)).doc, f)
  if (w.session.planRestore) {
    if (!made?.includes(contentHash(f))) return { how: 'apart', kept: [] }
    const ops = w.session.planRestore(f, doc)
    if (!ops) return { how: 'apart', kept: [] }
    return { how: 'edits', undo: w.session.restore(ops), get kept() { return overlaps(f, doc, w.doc) } } as any
  }
  w.store.replaceDoc(keepLiveIdentity(doc, w.doc))
  return { how: 'swap', kept: [] }
}
const live = (w: any) => until(() => w.session.held === null && w.tr?.ready !== false, 400).then(() => settle(60))

console.log('restored, then joined')
{
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80)
  a.leave() // the connection went before the crash, so nobody has any of this
  a.set('A2', 'mine'); a.set('A3', 'mine too')
  a.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [22] })
  a.commit({ op: 'insertRows', sheet: 't', rids: [900], at: [1], values: { a: ['new row'], b: [9], c: ['z'] } })
  const backup = crash(a)
  b.set('B1', 'theirs'); b.set('A3', 'theirs, later')
  b.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [3], v: [33] }); await settle(80)
  const a2 = new Win(file), r = restore(a2, file, backup)
  eq([a2.cell('A2'), a2.cell('A3')], ['mine', 'mine too'], 'before it is connected, the window shows the restored work')
  a2.join(); await live(a2); await settle(120)
  eq([b.cell('A2'), a2.cell('B1')], ['mine', 'theirs'], 'the restored cell reaches the other person, and theirs is here')
  same(a2, b, 'both windows show the same')
  eq([a2.cell('A3'), b.cell('A3')], ['theirs, later', 'theirs, later'], 'the same cell, changed later by the other person: theirs stays for both')
  eq(r.kept, [{ where: 'Grid!A3', yours: 'mine too' }], '…and the window can say which cell, and what the restored value was')
  const t = b.doc.sheets.find((s: any) => s.id === 't')
  ok(/"new row"/.test(b.see()) && t.rids.flat().includes(900), 'the restored row reaches them')
  // it stays in the file
  const saved = a2.file(); a2.close()
  const a3 = new Win(saved).join(); await live(a3); await settle(100)
  same(a3, b, 'saved, closed and opened again: still the same as everybody')
  eq(a3.cell('A2'), 'mine', '…with the restored work in it')
  a3.close(); b.close()
}
console.log('joined first, then restored')
{
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80)
  a.set('A2', 'delivered'); await settle(60)
  a.leave(); a.set('A4', 'not delivered')
  const backup = crash(a)
  b.set('A2', 'theirs, later'); b.set('B1', 'theirs'); await settle(60)
  const a2 = new Win(file).join(); await live(a2); await settle(80)
  const r = restore(a2, file, backup); await settle(100)
  eq([b.cell('A2'), b.cell('A4'), b.cell('B1')], ['theirs, later', 'not delivered', 'theirs'], 'only what was missing is added')
  same(a2, b, 'both windows show the same')
  eq(r.kept.map((k) => k.where), ['Grid!A2'], 'the cell somebody changed later is named')
  ok(r.undo?.(), 'Undo restore'); await settle(80)
  eq([b.cell('A2'), b.cell('A4'), b.cell('B1')], ['theirs, later', undefined, 'theirs'], '…takes back what the restore did, for both, and nothing else')
  same(a2, b, '…and both windows show the same')
  a2.close(); b.close()
}
console.log('undo, after others went on')
{
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80)
  a.leave(); a.set('A2', 'r1'); a.set('A3', 'r2')
  const backup = crash(a), a2 = new Win(file).join(); await live(a2)
  const r = restore(a2, file, backup); await settle(80)
  b.set('A2', 'theirs since'); await settle(80)
  r.undo?.(); await settle(80)
  eq([a2.cell('A2'), a2.cell('A3')], ['theirs since', undefined], 'an edit made after the restore is not undone with it')
  same(a2, b, 'both windows show the same'); a2.close()
  b.set('Z1', 1); await settle(40)
  const a3 = new Win(file), r3 = restore(a3, file, backup); a3.join(); await live(a3); await settle(80)
  ok(r3.undo?.(), 'restored before the room was heard, undone after'); await settle(80)
  eq([a3.cell('A2'), a3.cell('A3'), a3.cell('Z1')], ['theirs since', undefined, 1], '…only what the restore did is taken back')
  same(a3, b, '…for both'); a3.close(); b.close()
}
console.log('restored and undone with no connection, then joined')
{
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80)
  a.commit({ op: 'insertRows', sheet: 't', rids: [900], at: [1], values: { a: ['delivered'] } }); await settle(60)
  a.leave(); a.set('A1', 'mine'); a.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['mine'] })
  const backup = crash(a)
  b.set('A1', 'THEIRS'); b.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['THEIRS'] }); await settle(60)
  const a2 = new Win(file), r = restore(a2, file, backup); r.undo?.(); a2.join(); await live(a2); await settle(80)
  ok(b.cell('A1') === 'THEIRS' && /"THEIRS"/.test(JSON.stringify(b.doc.sheets[1])), 'what the other person typed meanwhile is not put back')
  ok(/"delivered"/.test(JSON.stringify(b.doc.sheets[1])), '…nor is a row taken away that the room had before the restore')
  same(a2, b, 'both windows show the same'); a2.close(); b.close()
}
console.log('a change of type, a measure and a width')
for (const early of [true, false]) {
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80); a.leave()
  a.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { type: 'text' }, data: { enc: 'dict', dict: ['1', '2', '3', '4'], idx: [0, 1, 2, 3] } })
  a.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: ['mine'] })
  a.commit({ op: 'setMeasure', name: 'm', measure: { name: 'm', formula: 'SUM(b)' } }); a.commit({ op: 'setCanvasSizes', sheet: 'g', cols: { B: 200 } })
  const backup = crash(a)
  b.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [777] })
  b.commit({ op: 'setColumn', sheet: 't', col: 'c', patch: { type: 'number' }, data: { enc: 'raw', v: [1, 2, 3, 4] } })
  b.commit({ op: 'setMeasure', name: 'm', measure: { name: 'm', formula: 'MAX(b)' } }); b.commit({ op: 'setCanvasSizes', sheet: 'g', cols: { B: 90 } }); await settle(60)
  const a2 = new Win(file); let r: any
  if (early) r = restore(a2, file, backup)
  a2.join(); await live(a2); if (!early) r = restore(a2, file, backup); await settle(80)
  const t = b.doc.sheets[1].data.b
  ok(`${t.enc === 'dict' ? t.dict[t.idx[1]] : t.v[1]}` === '777', `their first edit in a column whose type was changed stays (${early ? 'restored' : 'joined'} first)`)
  const w = r.kept.map((k: any) => k.where)
  ok(['Table!B 2', 'Table!C 1', 'm', 'Grid!B'].every((x) => w.includes(x)), `…and everything of A’s that did not go in is named (${w.join(', ')})`)
  same(a2, b, 'both windows show the same'); a2.close(); b.close()
}
console.log('a file too large for its sync state')
{
  const file = await sharedBook(), a = new Win(file).join(), b = new Win(file).join(); await settle(80)
  a.set('A2', 'old'); a.commit({ op: 'deleteRows', sheet: 't', rids: [2] }); await settle(60)
  const saved = copy(a.doc); a.session.stampInto(saved, { budget: 10 }); a.session.wrote?.(saved)
  ok(!saved.collab.sync || !/"y"|A2/.test(JSON.stringify(saved.collab.sync)), 'it holds no edits and no text')
  a.leave(); a.set('A2', 'NEW WORK'); const backup = crash(a)
  const a2 = new Win(saved).join(); await live(a2); restore(a2, saved, backup); await settle(100)
  eq([a2.cell('A2'), b.cell('A2')], ['NEW WORK', 'NEW WORK'], 'restored work is later than what was in the file, for both')
  same(a2, b, 'both windows show the same'); a2.close(); b.close()
}
console.log('every pause, with no file to write to')
{
  const file = await sharedBook(), a = new Win(file), saving = await import('../dash/src/saving.ts') as any
  for (let i = 0; i < 6; i++) { a.set('A2', i); await saving.saveRevision(a.store, async () => 'nothing', () => 'nowhere', { adopt() {}, clean() {} }) }
  for (let i = 0; i < 6; i++) { a.set('A3', i); a.file() }
  a.set('A4', 1); const backup = crash(a), a2 = new Win(file)
  eq(restore(a2, file, backup).how, 'edits', 'the file that was opened is still the one the backup was made on'); a2.close()
}
console.log('what says the same as nothing')
{
  const file = await sharedBook({ names: { rate: { sheet: 'g', cell: 'A1' } }, measures: { m: { name: 'm', formula: 'SUM(b)' } } })
  for (const [what, edit] of [['the last name taken away', { op: 'setDocProps', props: { names: {} } }], ['a name spelled another way', { op: 'setDocProps', props: { names: { Rate: { sheet: 'g', cell: 'A1' } } } }], ['the last measure taken away', { op: 'setMeasure', name: 'm' }]] as const) {
    const a = new Win(file); a.commit(edit); a.set('A2', 'x'); const backup = crash(a), a2 = new Win(file)
    const r = restore(a2, file, backup); eq([r.how, a2.cell('A2')], ['edits', 'x'], what); a2.close()
  }
}
console.log('a made-up clock')
{
  /** as soon as it is so; false when it is not after a while (a busy machine takes longer than a fixed wait) */
  const within = async (f: () => boolean): Promise<boolean> => { for (const end = Date.now() + 8000; ;) { if (f()) return true; if (Date.now() > end) return false; await settle(20) } }
  // (one further ahead than anybody follows keeps the one cell it wrote, and nothing else: dash-collab.md §6.5a)
  for (const [l, far] of [[2 ** 49], [2 ** 50 - 1000], [2 ** 50], [2 ** 50 + 1], [2 ** 52], [2 ** 52 + 2 ** 24], [2 ** 52 + 2 ** 24 + 1, true], [2 ** 53 - 2, true], [2 ** 53 - 1, true]] as Array<[number, true?]>) {
    const file = await sharedBook(), a = new Win(file).join(), b = new Win(file).join(); await settle(80)
    const op = { a: 'evil', s: 1, l, op: 'cvc', sh: 'g', keys: ['Z9'], v: [{ v: 'EVIL' }], m: [3] }
    a.session.applyRemote([copy(op)]); b.session.applyRemote([copy(op)])
    a.set('Z8', 'a'); await within(() => b.cell('Z8') === 'a'); const saved = a.file()
    const c = new Win(saved).join(), n = new Win(file).join(); await within(() => c.cell('Z8') === 'a' && n.cell('Z8') === 'a') // one from a file saved since, one new
    const all = [a, b, c, n]
    for (const [i, w] of all.entries()) { w.set('Z8', `z${i}`); w.set(`Y${i + 1}`, i); await within(() => all.every((x) => x.cell(`Y${i + 1}`) === i)) }
    if (!far) c.set('Z9', 'repaired')
    ok(await within(() => all.every((w) => (far || w.cell('Z9') === 'repaired') && w.see() === a.see())) && b.cell('Z8') === 'z3' && a.cell('Y4') === 3, `after an edit with clock ${l}, everybody’s next edits still count, in a file saved since and for a newcomer`)
    for (const w of all) w.close()
  }
}
console.log('a crash before the first save since sharing')
{
  const file = await sharedBook(); file.collab.on = false
  const a = new Win(file); a.doc.collab.on = true; a.join()
  const b = new Win({ ...copy(file), collab: { ...copy(file.collab), on: true } }).join(); await settle(80)
  a.set('A2', 'delivered'); await settle(60); a.leave(); a.set('A3', 'not delivered')
  const backup = crash(a); b.set('B1', 'theirs'); await settle(40)
  const frames = relayOf(file).frames.length, a2 = new Win(file)
  restore(a2, file, backup); await settle(120)
  eq([relayOf(file).frames.length - frames, a2.tr], [0, null], 'the file opens as not shared, and the restore sends nothing')
  eq(a2.doc.collab.on, false, '…and it stays not shared')
  a2.doc.collab.on = true; a2.join(); await live(a2); await settle(120)
  eq([b.cell('A3'), a2.cell('B1')], ['not delivered', 'theirs'], 'shared again, both have both people’s work')
  same(a2, b, 'both windows show the same'); a2.close(); b.close()
}
console.log('saved in between')
{
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80)
  a.set('A2', 'in the file'); b.set('B1', 'theirs'); await settle(80)
  const file2 = a.file(); a.leave(); a.set('A3', 'after the save')
  const backup = crash(a)
  const late = JSON.stringify(backup)
  ok(!/lamport|"sync"|writerPriv|ownerPriv|"key"|"log"/.test(late), 'the backup holds no sync state, edits or keys')
  const a2 = new Win(file2), r = restore(a2, file2, backup); a2.join(); await live(a2); await settle(80)
  eq([r.how, b.cell('A3')], ['edits', 'after the save'], 'the backup is put back into the version it was made on')
  same(a2, b, 'both windows show the same')
  const o = new Win(file2); o.set('A3', 'somebody else saved this'); const file3 = o.file(); o.close()
  a2.close()
  const before = b.see(), a3 = new Win(file3).join(); await live(a3); await settle(80)
  const mid = b.see(), r3 = restore(a3, file3, backup); await settle(80)
  eq(r3.how, 'apart', 'a file somebody else has saved since is not the one it was made on: nothing is put in')
  eq(b.see() === mid, true, '…and nobody’s workbook changes'); void before
  a3.close(); b.close()
}
console.log('deleted meanwhile, and structure')
{
  const file = await sharedBook()
  const a = new Win(file).join(), b = new Win(file).join(); await settle(80); a.leave()
  a.commit({ op: 'deleteRows', sheet: 't', rids: [4] })
  a.commit({ op: 'addColumn', sheet: 't', column: { id: 'n', name: 'New', type: 'number' }, data: { enc: 'raw', v: [1, 2, 3] } })
  a.commit({ op: 'setSheet', id: 's9', sheet: { id: 's9', name: 'Added', kind: 'canvas', cells: { A1: { v: 'tab' } } }, at: 1 })
  a.commit({ op: 'setTitle', title: 'Renamed' })
  a.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: ['kept?'] })
  const backup = crash(a)
  b.commit({ op: 'deleteRows', sheet: 't', rids: [1] }); await settle(60)
  const a2 = new Win(file).join(); await live(a2)
  const r = restore(a2, file, backup); await settle(100)
  same(a2, b, 'both windows show the same')
  eq([b.doc.title, b.doc.sheets.map((s: any) => s.name), b.doc.sheets[2]?.columns?.length ?? 0], ['Renamed', ['Grid', 'Added', 'Table'], 4], 'the name, the new tab and the new column are there for both')
  eq(b.doc.sheets.find((s: any) => s.id === 't').rids, [[2, 2]], 'a row either of them deleted is gone')
  void r; a2.close(); b.close()
}
console.log('two inserts of one row')
{
  const base = await sharedBook(), T = base.sheets[1]
  const ops = [
    { a: 'aa', s: 1, l: 1, op: 'rins', sh: 't', rids: [900], ord: ['Zaa'], vals: {} },
    { a: 'aa', s: 2, l: 2, op: 'cell', sh: 't', col: 'a', rids: [900], v: ['older'] },
    { a: 'bb', s: 1, l: 5, op: 'rins', sh: 't', rids: [900], ord: ['Zbb'], vals: { a: ['newer'], b: [7] } },
  ]
  const end = (order: number[]) => { const d = { sheets: [copy(T)] } as any, s = new DashSync('me'); s.adopt(d); for (const i of order) s.apply(d, [copy(ops[i])] as any); s.settle(d); return see(d.sheets[0]) }
  const see = (t: any) => { const i = t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, k) => a + k)).indexOf(900); return [t.data.a.dict[t.data.a.idx[i]], t.data.b.v[i]] }
  eq([end([0, 1, 2]), end([2, 0, 1])], [['newer', 7], ['newer', 7]], 'the newer one’s values count, whichever comes first')
}
console.log('a hostile backup')
if (recovery.backupCopy) {
  const file = await sharedBook(), w = new Win(file), was = w.see()
  let threw = ''
  for (const x of [{ ...copy(file), sheets: [] }, { ...copy(file), sheets: [{ id: 'g', kind: 'table', name: 'x', rids: [[1, 1]], columns: [], data: {} }] }, { ...copy(file), sheets: [{ ...copy(file.sheets[1]), rids: [[4, 1], [1, 3]] }] }]) {
    delete (x as any).collab
    try { const p = parseDoc(JSON.stringify(x)); if (p.ok) w.session.planRestore(parseDoc(JSON.stringify(file)).doc, p.doc) } catch (e) { threw = String(e) }
  }
  eq([threw, w.see() === was], ['', true], 'a backup no edit can say is refused, not thrown on, and nothing changes'); w.close()
} else ok(false, 'a backup no edit can say is refused')

// --- random lives ------------------------------------------------------------
const lives = arg('lives', 300), first = arg('seed', 1)
console.log(`${lives} random lives, from seed ${first}`)
let apart = 0, differ = 0, lost = 0, wrongDiff = 0, undone = 0
for (let seed = first; seed < first + lives; seed++) {
  let x = seed * 7919 + 13
  const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % n }
  let rid = 1000 + seed
  const edit = (w: any) => {
    const t = w.doc.sheets.find((s: any) => s.id === 't'), v = `v${rnd(1000)}`
    const rids: number[] = t ? t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, i) => a + i)) : []
    const r = rids[rnd(rids.length || 1)], c = t?.columns[rnd(t.columns.length || 1)], k = `ABC`[rnd(3)] + (1 + rnd(3))
    switch (rnd(17)) {
      case 0: case 1: w.set(k, v); break
      case 2: w.set(k, null); break
      case 3: w.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: { ...(w.doc.sheets[0].cells?.[k] ?? {}), s: { bold: true } } } }); break
      case 4: case 5: if (r && t.data[c?.id]) w.commit({ op: 'setCells', sheet: 't', col: c.id, rids: [r], v: [c.type === 'number' ? rnd(99) : v] }); break
      case 6: if (t) w.commit({ op: 'insertRows', sheet: 't', rids: [++rid * 10 + rnd(9)], at: [rnd(rids.length + 1)], values: Object.fromEntries(t.columns.filter((q: any) => t.data[q.id]).map((q: any) => [q.id, [q.type === 'number' ? 5 : v]])) }); break
      case 7: if (r && rids.length > 1) w.commit({ op: 'deleteRows', sheet: 't', rids: [r] }); break
      case 8: if (t) w.commit({ op: 'addColumn', sheet: 't', column: { id: `c${rnd(1e6)}`, name: v, type: 'text' }, data: { enc: 'raw', v: rids.map((_, i) => `d${i}`) }, at: rnd(t.columns.length + 1) }); break
      case 9: if (t && t.columns.length > 1) w.commit({ op: 'removeColumn', sheet: 't', col: c.id }); break
      case 10: if (r && c) w.commit({ op: 'setOverrides', sheet: 't', keys: [`${c.id}:${r}`], v: [{ v, bold: true }], dropEmpty: true }); break
      case 11: if (t) w.commit({ op: 'reorderColumns', sheet: 't', order: t.columns.map((q: any) => q.id).reverse() }); break
      case 12: w.commit({ op: 'setSheet', id: `s${++rid}`, sheet: { id: `s${rid}`, name: v, kind: 'canvas', cells: { A1: { v } } }, at: rnd(w.doc.sheets.length + 1) }); break
      case 13: w.commit({ op: 'setSheet', id: `s${++rid}`, sheet: { id: `s${rid}`, name: v, kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'q', name: 'Q', type: 'text' }], data: { q: { enc: 'raw', v: [v, null] } } } }); break
      case 14: { const s = w.doc.sheets.find((q: any) => /^s/.test(q.id)); if (s) w.commit(s.kind === 'canvas' ? { op: 'setCanvasCells', sheet: s.id, cells: { [k]: { v } } } : { op: 'setCells', sheet: s.id, col: 'q', rids: [1], v: [v] }); break }
      case 15: { const s = w.doc.sheets.find((q: any) => /^s/.test(q.id)); if (s && !rnd(3)) w.commit({ op: 'setSheet', id: s.id }); else w.commit({ op: 'reorderSheets', order: w.doc.sheets.map((q: any) => q.id).reverse() }); break }
      default: w.commit({ op: 'setColumn', sheet: 't', col: c?.id, patch: { name: v } })
    }
  }
  const book = await sharedBook(), a0 = new Win(book).join(), b = new Win(book).join(); await settle(15)
  for (let i = rnd(4); i--;) { edit(rnd(2) ? a0 : b); if (!rnd(3)) await settle(4) }
  await settle(25)
  const file = rnd(3) ? a0.file() : book
  for (let i = rnd(5); i--;) { edit(rnd(2) ? a0 : b); if (!rnd(3)) await settle(4) }
  if (rnd(2)) a0.leave()
  for (let i = 1 + rnd(6); i--;) edit(a0)
  const mark = `mark${seed}`; a0.set('D9', mark)
  if (diffDocs(book, book)) {
    const f = parseDoc(JSON.stringify(file)).doc, target = parseDoc(JSON.stringify(withUsedWords(a0.doc))).doc
    const d = diffDocs(f, target); for (const p of d ?? []) applyPatch(f, copy(p))
    if (!d || !sameContent(f, target)) { wrongDiff++; if (wrongDiff < 4) console.log(`    seed ${seed}: the difference does not make the backup`) }
  }
  const backup = crash(a0)
  for (let i = rnd(5); i--;) edit(b)
  await settle(10)
  const a = new Win(file); let r: any
  const early = rnd(2) === 1
  if (early) r = restore(a, file, backup)
  a.join(); await settle(30)
  for (let i = rnd(3); i--;) edit(b)
  if (!early) r = restore(a, file, backup)
  await settle(40)
  if (r.how === 'apart') apart++
  if (a.see() !== b.see()) { await settle(150); if (a.see() !== b.see()) { differ++; if (differ < 6) console.log(`    seed ${seed}: they differ (${early ? 'restored first' : 'joined first'})`) } }
  if (r.how !== 'apart' && b.cell('D9') !== mark) lost++
  if (r.undo && !rnd(3) && r.undo()) { undone++; await settle(40); if (a.see() !== b.see()) await settle(300); if (a.see() !== b.see()) { differ++; console.log(`    seed ${seed}: they differ after the undo`) } }
  a.close(); b.close()
}
eq([differ, lost, wrongDiff], [0, 0, 0], `everybody ends the same, with the restored work (${lives} lives, ${undone} undone)`)
eq(apart, 0, 'none was refused')
void SYNC_V; void SyncSession
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
