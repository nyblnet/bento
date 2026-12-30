#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// COPIES OF A SHARED WORKBOOK EDITED APART COME TOGETHER WHEN THEY ARE NEXT LIVE.
//
//   node scripts/test-dash-sync-apart.ts
//   SEEDS=3000 STEPS=120 node scripts/test-dash-sync-apart.ts
//   SEED_ONLY=17 node scripts/test-dash-sync-apart.ts
//   SEED_FROM=4001 SEEDS=20000 node scripts/test-dash-sync-apart.ts --lives
//   SEED_ONLY=17 STEPS=70 node scripts/test-dash-sync-apart.ts --lives --shrink   the few steps that a life which ends apart needs
//   CONVERT=1 …   datasets are turned into spreadsheets too (known to leave copies that know different things)
//
// dash never put its sync state into the file it saved. Two people who edited
// saved copies, closed them and went live each kept their own version for good.
//   1. whole windows against the real relay code, in memory
//   2. what a file carries, and what it must not
//   3. random lives: edited, saved, closed, copied, opened, live and not
// Every save goes through saving.ts, as the app's do.

import { DashSync, RoomSocket, SYNC_V, Store, SyncSession, Win, parseDoc, content, copy, online, relayOf, settle, sharedBook, until, words } from './lib/dash-live-room.ts'
import { Ages } from './lib/dash-ages.ts'
import { Typed } from './lib/dash-typed.ts'
import { ordinary } from './lib/dash-ordinary.ts'
const saving = await import('../dash/src/saving.ts') as any
const ages = new Ages(), typed = new Typed()
const { setEncryptionPassword, encodeDocBody, parseEnvelope, decryptEnvelope } = await import('../kernel/src/save.ts') as any
/** `--lives`: the random part alone, which waits for nothing */
const LIVES = process.argv.includes('--lives')

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const table = (w: any) => w.doc.sheets.find((s: any) => s.id === 't')
const rids = (w: any): number[] => table(w).rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, i) => a + i))
const cols = (w: any): string => table(w).columns.map((c: any) => c.id).join()
/** both have both, and are the same */
const together = (a: any, b: any, ms = 6000) => until(() => a.see() === b.see(), ms)
/** no edits, no positions, no text: how far the clock had got (or, before that was kept, nothing) */
const clockOnly = (f: any) => { const { v: _v, lamport: _l, o: _o, h: _h, ...rest } = f.collab.sync ?? {}; return Object.values(rest).every((x: any) => !Object.keys(x).length) }
const reopen = (w: any) => { const f = copy(w.file()); w.close(); return new Win(f) }

if (!LIVES) {
console.log('two copies edited apart, saved, closed, reopened and taken live')
{
  const F = await sharedBook()
  let A: any = new Win(F), B: any = new Win(F)
  A.set('B1', 'from A'); A.set('A1', 'A says')
  A.commit({ op: 'insertRows', sheet: 't', rids: [1001], at: [1], values: { a: ['new A'], b: [10] } })
  A.commit({ op: 'addColumn', sheet: 't', at: 1, column: { id: 'ca', name: 'CA', type: 'text' }, data: { enc: 'raw', v: ['1', '2', '3', '4', '5'] } })
  B.set('C1', 'from B'); B.set('A1', 'B says')
  B.commit({ op: 'insertRows', sheet: 't', rids: [2001], at: [3], values: { a: ['new B'], b: [20] } })
  B.commit({ op: 'deleteRows', sheet: 't', rids: [2] })
  B.commit({ op: 'reorderColumns', sheet: 't', order: ['c', 'a', 'b'] })
  A = reopen(A); B = reopen(B)
  A.join(); await settle(250); B.join()
  ok(await together(A, B), 'both end with the same workbook')
  ok(A.cell('B1') === 'from A' && A.cell('C1') === 'from B' && B.cell('B1') === 'from A', 'holding the edits of both')
  ok(rids(A).join() === '1,1001,3,2001,4', `rows added, and one deleted, are where they were put (${rids(A).join()})`)
  ok(cols(A) === cols(B) && cols(A).split(',').length === 4, `and the columns agree (${cols(A)})`)
  A.commit({ op: 'insertRows', sheet: 't', rids: [1002], at: [2], values: { a: ['later'] } })
  ok(await together(A, B) && rids(B).join() === '1,1001,1002,3,2001,4', `a row added afterwards lands in one place (${rids(B).join()})`)
  A.store.undo()
  ok(await together(A, B) && !rids(B).includes(1002), 'and undoing it reaches the other')
  const C = new Win(F).join()
  ok(await until(() => C.see() === A.see(), 5000), 'the file they both began from joins them, whole')
  // round again, one of them away
  let D: any = reopen(B)
  A.set('E1', 'while D is away'); D.set('E2', 'typed away'); D.set('B1', 'corrected away')
  D = reopen(D); D.join()
  ok(await together(A, D) && A.cell('E2') === 'typed away' && D.cell('E1') === 'while D is away' && A.cell('B1') === 'corrected away', 'and again, away from a session that went on without it')
}
{
  const F = await sharedBook(); let A: any = new Win(F), B: any = new Win(F)
  A.set('B1', 1); B.set('C1', 2); A = reopen(A); B = reopen(B)
  A.join(); B.join() // at the same moment
  ok(await together(A, B) && A.cell('C1') === 2 && B.cell('B1') === 1, 'both joining at the same moment')
  A.close(); B.close()
}
{
  const F = await sharedBook(); let A: any = new Win(F), B: any = new Win(F)
  A.set('B1', 1); A = reopen(A); A.set('B2', 2); A = reopen(A); A.set('B3', 3)
  B.set('C1', 9)
  A = reopen(A); A.join(); await settle(300); A.close(); await settle(50) // A is gone before B comes
  B = reopen(B); B.join()
  ok(await until(() => B.cell('B1') === 1 && B.cell('B2') === 2 && B.cell('B3') === 3, 5000), 'edits from three openings of one file, delivered by the last, wait in the room for the other')
}
{
  const F = await sharedBook(); const A: any = new Win(F).join(); await settle(250)
  A.set('B1', 'live'); await settle(300)
  let B: any = new Win(copy(A.file())); B.set('B2', 'away'); B = reopen(B)
  A.set('B3', 'on'); await settle(200)
  relayOf(F).expire(); A.close()
  B.join(); await settle(300)
  const C = new Win(F).join()
  ok(await until(() => C.see() === B.see() && C.cell('B1') === 'live' && C.cell('B2') === 'away', 5000), 'a room that expired gets it all back from the copy that comes first')
}
{
  // …also when an earlier version of the file gets there before it. The relay keeps
  // the snapshot it has when another claims no more, so the room itself stayed poor.
  const F = await sharedBook(); const A: any = new Win(F).join(); await settle(250)
  A.set('B1', 'one'); A.set('B2', 'two'); await settle(400)
  const f = copy(A.file()); A.close(); await settle(50); relayOf(F).expire()
  const X: any = new Win(F).join(); await settle(300); const Y: any = new Win(f).join(); await settle(600)
  const Z: any = new Win(F).join()
  ok(await until(() => Z.cell('B1') === 'one' && Z.see() === Y.see() && X.see() === Y.see(), 5000), 'and somebody who comes third has it too, when an earlier version of the file was first')
  const stored = () => relayOf(F).frames.filter((x) => x.kind === 'ops').length, n = stored()
  const again: any = new Win(copy(Y.file())).join(); await settle(500)
  ok(stored() === n, 'and it is not sent again by every copy that opens')
  for (const w of [X, Y, Z, again]) w.close()
}
{
  // an invite written while the inviter is offline, who never comes back
  const { inviteCopy } = await import('../dash/src/share.ts')
  const F = await sharedBook(); const A: any = new Win(F).join(); await settle(300); A.leave()
  A.set('B1', 'typed offline')
  const inv: any = await inviteCopy(A.doc); A.session.stampInto(inv, { edits: false }); A.close()
  const I: any = new Win(inv).join(); await settle(500); I.close()
  const Z: any = new Win(F).join()
  ok(await until(() => Z.cell('B1') === 'typed offline', 5000), 'what an invite alone holds reaches those who join after the person invited has left')
  Z.close()
}
{
  // a saved copy dropped onto the window that has gone on since
  const F = await sharedBook(); const A: any = new Win(F).join(), B: any = new Win(F).join(); await settle(300)
  A.set('B1', 'saved'); await settle(200); const f = copy(A.file())
  for (let i = 1; i <= 3; i++) A.set(`E${i}`, `since ${i}`)
  await until(() => B.cell('E3') === 'since 3', 4000)
  const name = A.session.actor; let told = ''
  A.session.onActor = (x: string) => { told = x }
  A.store.replaceDoc((parseDoc(JSON.stringify(f)) as any).doc); await settle(500)
  for (let i = 1; i <= 4; i++) A.set(`G${i}`, i)
  ok(await until(() => B.cell('G4') === 4 && A.cell('E3') === 'since 3' && A.see() === B.see(), 6000), 'a saved copy dropped onto its own live window: nothing typed before or after is lost')
  ok(A.session.actor !== name && told === A.session.actor, 'because the window goes by a new name from there')
  A.close(); B.close()
}
{
  // a deleted sheet goes on receiving edits, in the file too; and a file that had no room for it asks for it
  const F = await sharedBook(); const A: any = new Win(F).join(), B: any = new Win(F).join(); await settle(300)
  const grid = (w: any): any => w.doc.sheets.find((s: any) => s.id === 'g')
  B.leave(); B.set('B1', 'typed meanwhile'); A.commit({ op: 'setSheet', id: 'g' }); await settle(200)
  B.join()
  ok(await until(() => !grid(B) && !grid(A), 5000), 'a sheet that somebody deletes goes for the one who was typing in it')
  const f = copy(B.file()), small = copy(B.doc), none = copy(B.doc), warn = console.warn; console.warn = () => {}
  B.session.stampInto(small, { edits: false }); B.session.stampInto(none, { budget: 10 }); console.warn = warn
  ok([f, small].every((x) => !x.collab.sync.attic && !JSON.stringify({ ...x.collab.sync, log: 0 }).includes('typed meanwhile') && JSON.stringify(x.collab.sync.tombs).includes('g')) && !JSON.stringify(small).includes('typed meanwhile'), 'its file and an invite say that there was such a sheet, and nothing that was in it')
  await until(() => JSON.stringify(A.session.state.toJSON(true)).includes('typed meanwhile'), 5000) // (what was never sent is in no file)
  B.close(); await settle(100)
  const C: any = new Win(f).join(), D: any = new Win(small).join(), E: any = new Win(none).join(); await settle(400)
  A.store.undo()
  ok(await until(() => [A, C, D, E].every((w) => grid(w)?.cells.B1?.v === 'typed meanwhile'), 15000), `the delete undone, everybody has it with what was typed meanwhile (${[A, C, D, E].map((w) => grid(w)?.cells.B1?.v)})`)
  for (const [i, w] of [A, C, D, E].entries()) w.set(`H${i + 1}`, i)
  ok(await until(() => A.see() === C.see() && A.see() === D.see() && A.see() === E.see() && A.cell('H4') === 3 && D.cell('H1') === 0, 6000), 'and they go on together')
  for (const w of [A, C, D, E]) w.close()
}
{
  // deleted before the workbook is shared: nobody is told what was in it, and an undo brings it to everybody
  const F: any = await sharedBook(); F.sheets.push({ id: 'u', name: 'Pay', kind: 'canvas', cells: { A1: { v: 'PRIVATE' }, A2: { v: 'and PRIVATE too' } } }); const A: any = new Win(F)
  A.commit({ op: 'shiftCanvas', sheet: 'u', axis: 'row', at: 1, count: -1 }); A.commit({ op: 'setSheet', id: 'u' })
  A.session.keepBack()
  const got = JSON.stringify([A.session.snapshot(), A.file()])
  ok(!got.includes('PRIVATE') && !got.includes('Pay'), 'a tab deleted before sharing is in no file and no message, nor what was in its deleted rows')
  A.join(); await settle(300); const B: any = new Win(copy({ ...A.doc })).join(); await settle(400) // (invited after that)
  A.store.undo(); A.store.undo()
  const pay = (w: any): any => w.doc.sheets.find((s: any) => s.id === 'u')?.cells
  ok(await until(() => pay(B)?.A1?.v === 'PRIVATE' && pay(B)?.A2?.v === 'and PRIVATE too' && A.see() === B.see(), 6000), `undone, everybody has it, with those rows (${JSON.stringify(pay(B))})`)
  A.close(); B.close()
}
{
  // deleted in a shared workbook: gone from every file and copy at once, and from the room, so whoever joins is not sent it
  const F: any = await sharedBook(), S = 'SECRET', pay = { op: 'setSheet', id: 'u', at: 1, sheet: { id: 'u', name: 'SECRETpay', kind: 'canvas', cells: { A1: { v: S } }, comments: [{ id: 'q', text: S, author: 'a', at: '2026-01-01T00:00:00Z' }] } }
  const { inviteCopy, readerCopy, readingCopy } = await import('../dash/src/share.ts')
  const parts = async (w: any): Promise<string[]> => { const inv: any = await inviteCopy(w.doc); w.session.stampInto(inv, { edits: false }); const eye: any = readerCopy(w.doc), paper: any = readingCopy(w.doc); for (const d of [eye, paper]) w.session.stampInto(d); return Object.entries({ 'the file': w.file(), 'an invite': inv, 'a view-only copy': eye, 'a reading copy': paper, 'the snapshot': w.session.snapshot() }).filter(([, d]) => JSON.stringify(d).includes(S)).map(([k]) => k) }
  const work = (w: any): void => { w.commit(pay); w.commit({ op: 'setCanvasCells', sheet: 'u', cells: { A2: { v: S } } }); w.commit({ op: 'shiftCanvas', sheet: 'u', axis: 'row', at: 0, count: -1 }); w.commit({ op: 'setSheetProps', sheet: 'u', props: { name: 'SECRETtoo' } }); w.set('D1', 'kept') }
  let A: any = new Win(F); work(A); A.commit({ op: 'setCanvasCells', sheet: 'g', cells: { E1: { f: '=SECRETtoo!A1' } } }); const before = await parts(A); A.commit({ op: 'setSheet', id: 'u' })
  ok(before.length === 5 && !(await parts(A)).length, `a tab deleted while away: it was in ${before.length} of five, and is in none (${(await parts(A)).join(', ')})`)
  const f = A.file(), n = (f.collab.sync.log ?? []).length; A.close(); A = new Win(copy(f)); const B: any = new Win(F).join(); await settle(200); A.join()
  ok(n > 5 && await until(() => B.cell('D1') === 'kept' && A.see() === B.see(), 6000), 'its file, opened again: what else was done there reaches the others'); A.close(); await settle(100)
  const C: any = new Win(F).join(); await settle(200); work(C); await until(() => B.doc.sheets.some((s: any) => s.id === 'u' && s.name === 'SECRETtoo'), 5000); C.commit({ op: 'setSheet', id: 'u' })
  ok(await until(() => !B.doc.sheets.some((s: any) => s.id === 'u'), 5000) && !(await parts(B)).length && !(await parts(C)).length, 'deleted while live: in nothing that the one or the other hands out')
  const real = (online as any).OnlineTransport.prototype, sent: string[] = [], was = SyncSession.prototype.applySnapshot, ops = SyncSession.prototype.applyRemote; void real
  await settle(600); SyncSession.prototype.applySnapshot = function (...a: any[]) { sent.push(JSON.stringify(a)); return (was as any).apply(this, a) }; SyncSession.prototype.applyRemote = function (...a: any[]) { sent.push(JSON.stringify(a)); return (ops as any).apply(this, a) }
  const D: any = new Win(F).join(); ok(await until(() => D.see() === B.see(), 6000) && sent.length > 0 && !sent.join().includes(S), 'whoever joins after that is not sent it'); SyncSession.prototype.applySnapshot = was; SyncSession.prototype.applyRemote = ops
  C.store.undo(); const has = (w: any): boolean => w.doc.sheets.find((s: any) => s.id === 'u')?.cells.A1?.v === S
  ok(await until(() => [B, C, D].every(has) && B.see() === C.see() && D.see() === C.see(), 9000), 'and undone, everybody has it, who never had it too ' + JSON.stringify([B, C, D].map((w) => [has(w), w.session.state.lacking, w.session.state.gappedActors, w.see() === C.see()])))
  for (const w of [B, C, D]) w.close()
}
{
  // …with a snapshot in between, that has not got the sheet either; and only who has all of it answers
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F)
  A.commit({ op: 'setSheet', id: 'u', at: 1, sheet: { id: 'u', name: 'U', kind: 'canvas', cells: { A1: { v: 'mine' } } } }); B.session.applyRemote(copy(A.session.log)); const n = A.session.log.length
  B.commit({ op: 'setCanvasCells', sheet: 'u', cells: { A2: { v: 'theirs, late' } } }); A.commit({ op: 'setSheet', id: 'u' }); A.session.applyRemote(copy(B.session.log)); B.session.applyRemote(copy(A.session.log.slice(n))); B.set('B1', 'later')
  const z = copy(B.session.snapshot()); ok(!JSON.stringify(z).includes('mine'), 'a deleted tab is not in a snapshot')
  A.session.delivered(copy(A.session.log)); A.session.applySnapshot(z.doc, z.state); A.store.undo(); const u = A.doc.sheets.find((s: any) => s.id === 'u')?.cells
  ok(A.cell('B1') === 'later' && u?.A1?.v === 'mine' && u.A2?.v === 'theirs, late', 'a tab deleted, a snapshot taken over, and undone: it is back with what was in it, a colleague’s late edit too')
  const C: any = new Win(F); C.session.applySnapshot(z.doc, z.state); C.session.applyRemote(copy(A.session.log)); C.session.state.thin.add('g')
  const sent = (w: any, lack: string[]): number => { let k = 0; const real = w.session.shipSnapshot; w.session.shipSnapshot = () => { k++ }; w.session.onFrame({ t: 'need', a: 'dan', vv: w.session.state.vv, lack, pv: SYNC_V }); w.session.shipSnapshot = real; return k }
  const has = (w: any): boolean => w.doc.sheets.some((s: any) => s.id === 'g')
  const later = async (w: any): Promise<boolean> => { let k = 0; w.session.shipSnapshot = () => { k++ }; return await until(() => k === 1, 3000) }
  ok(has(C) && sent(C, ['g']) === 0 && sent(B, ['g']) === 1 && await later(C), 'who may not have all of a tab lets others answer first')
  for (const w of [A, B, C]) w.close()
}
{
  // a snapshot that breaks a merge halfway leaves everything as it was
  const F = await sharedBook(); const A: any = new Win(F); A.set('B1', 'mine'); A.set('B2', 'and this')
  const G: any = new Win(F); G.set('C1', 'theirs')
  const was = A.see(), s = copy(G.session.snapshot()), real = A.session.state.mergeCells
  A.session.state.constructor.prototype.mergeCells = function (...x: any[]) { real.apply(this, x); throw new Error('halfway') }
  const warn = console.warn; console.warn = () => {}
  A.session.applySnapshot(s.doc, { ...s.state, o: 'another' })
  console.warn = warn; A.session.state.constructor.prototype.mergeCells = real
  ok(A.see() === was && A.cell('C1') === undefined, 'a snapshot that fails halfway changes nothing')
  A.store.undo(); A.set('B3', 'later')
  A.session.applySnapshot(s.doc, { ...s.state, o: 'another' })
  ok(A.cell('C1') === 'theirs' && A.cell('B1') === 'mine' && A.cell('B2') === undefined && A.cell('B3') === 'later', 'and the next good one is taken, with the undo steps as they were')
  A.close(); G.close()
}
{
  // two that have different parts of a tab
  const F: any = await sharedBook(), P: any = new Win(F), Q: any = new Win(F), one = (w: any, k: string): void => w.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: { v: k } } }), know = (w: any, vv: any): any => { const x = copy(w.session.snapshot()); x.state.vv = { ...x.state.vv, ...vv }; x.state.thin = ['g']; return x }
  one(P, 'B1'); one(Q, 'C1'); P.session.delivered(copy(P.session.log)); Q.session.delivered(copy(Q.session.log))
  const vv = { ...P.session.state.vv, ...Q.session.state.vv, x: 1 }, p = know(P, vv), q = know(Q, vv); P.session.applySnapshot(q.doc, q.state); Q.session.applySnapshot(p.doc, p.state)
  ok(P.cell('B1') === 'B1' && P.cell('C1') === 'C1' && P.see() === Q.see(), 'two who each have a part of a tab, and take each other’s: both have both')
  const again = know(Q, P.session.state.vv); P.session.applySnapshot(again.doc, again.state)
  ok(P.session.state.lacking.join() === 'g' && Q.session.state.lacking.join() === 'g', 'and neither takes it for the whole tab')
  P.session.applyRemote([{ a: 'w', s: 1, l: 1, op: 'cvc', sh: 'nowhere', keys: ['A1'], v: [{ v: 1 }], m: [1] }]); for (let i = 0; i < 4; i++) { const x = know(P, { x: i + 2 }); Q.session.applySnapshot(x.doc, x.state); const y = know(Q, { x: i + 2, y: i + 1 }); P.session.applySnapshot(y.doc, y.state) }
  ok(Object.values(P.session.state.pending).flat().length === 1, 'an edit that waits for a tab waits once, however often they take each other’s')
  P.close(); Q.close()
  // one who waits for a tab: no state of theirs takes the place of the edits that hold it, and one that goes out says so
  const G: any = await sharedBook(), A: any = new Win(G).join(); await until(() => A.tr.status === 'open', 4000); A.commit({ op: 'setSheet', id: 'g' }); const B: any = new Win(A.file()); B.join(); await until(() => B.tr.status === 'open', 4000); await settle(300)
  B.session.applyRemote([{ a: 'w', s: 1, l: 99, op: 'und', n: 's\u001fg' }]); const n = relayOf(G).frames.filter((x) => x.kind === 'snap').length; await B.tr.uploadSnapshot(B.tr.seq)
  ok(B.session.snapshot().state.thin?.includes('g') && relayOf(G).frames.filter((x) => x.kind === 'snap').length === n, 'a window that waits for a tab says so in its state, and does not make that the room’s')
  A.close(); B.close()
}
{
  // a tab that comes back while a file of the time without it is opened; one that nobody has all of; and what leaves the room
  const F: any = await sharedBook(), gone = { op: 'setSheet', id: 'g' }, type = (w: any, k: string, v: string): void => w.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: { v } } }), on = (w: any): Promise<boolean> => until(() => w.tr.status === 'open', 4000)
  const room = async (f: any): Promise<string> => { const m: any = relayOf(f).state.store, key = await crypto.subtle.importKey('raw', b64(f.collab.key) as any, 'AES-GCM', false, ['decrypt']); let out = ''; for (const x of [...m.values()].flat()) { try { const e = typeof x === 'string' ? JSON.parse(x) : x; if (e?.i && e.d) out += new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(e.i) as any }, key, b64(e.d) as any)) } catch { /* no frame */ } } return out }
  const b64 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'base64url'))
  let A: any = new Win(F).join(), B: any = new Win(F).join(); await on(A); await on(B); await settle(200)
  type(A, 'B1', 'SECRETwork'); A.commit({ op: 'setSheet', id: 'pay', at: 1, sheet: { id: 'pay', name: 'Pay', kind: 'table', columns: [{ id: 'severance-offer', name: 'Severance offer', type: 'text' }], data: { 'severance-offer': { enc: 'raw', v: ['x'] } }, rids: [[1, 1]], nextRid: 2 } }); await settle(300)
  const held = (await room(F)).includes('severance'); A.commit([{ op: 'setSheet', id: 'pay' }, gone]); await settle(700); const f = B.file(); B.close()
  ok(held && !JSON.stringify(f).includes('everance') && !(await room(F)).match(/everance|SECRETwork/), 'what a deleted dataset’s columns were called is in no file and not in the room')
  const ship = A.tr.uploadSnapshot; A.tr.uploadSnapshot = async () => {} // (as in a workbook too large for one)
  A.store.undo(); await settle(400); B = new Win(f).join()
  ok(await until(() => B.cell('B1') === 'SECRETwork' && A.see() === B.see(), 900), 'opened when the tab is back again: it is asked for at once')
  A.tr.uploadSnapshot = ship
  await settle(5500); A.commit(gone); type(B, 'D1', 'SECRETlate'); await until(() => !B.doc.sheets.some((s: any) => s.id === 'g') && B.tr.status === 'open', 5000)
  let left = true; for (let i = 0; left && i < 18; i++) { await settle(500); left = (await room(F)).includes('SECRET') }
  ok(!left, 'what somebody was typing on a tab when it was deleted leaves the room too')
  B.session.stored.clear(); B.session.roomHas = {}; const late = B.file(); ok(late.collab.sync.log?.length > 0 && !JSON.stringify(late).includes('SECRET'), 'and is not in their file while it waits to be sent')
  A.close(); B.close()

  const G: any = await sharedBook(); let C: any = new Win(G); type(C, 'B1', 'typed offline'); C.commit(gone); const c = C.file(); C.close()
  A = new Win(G).join(); B = new Win(G).join(); await on(A); await on(B); await settle(200); for (let i = 0; i < 5; i++) A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: [`n${i}`] }); A.commit(gone); A.store.undo(); await settle(300)
  C = new Win(c).join(); await on(C); const n0 = relayOf(G).frames.length
  const told = await until(() => C.notices.some((x: any) => x.code === 'left-out' && x.sheet), 45_000); for (let i = 0; i < 6; i++) { A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: [`m${i}`] }); await settle(2000) }
  const snaps = relayOf(G).frames.slice(n0).filter((x) => x.kind === 'snap').length
  ok(told && !A.notices.length && !B.notices.length, 'typed on a tab, the tab deleted and left out of the file, and the tab is there after all: who opens it is told that some is lost')
  ok(snaps <= 6 && A.see() === B.see() && A.see() === C.see() && [A, B, C].every((w) => !w.session.asks || w.session.asks <= 2), `and nobody goes on asking for what nobody has (${snaps} snapshots)`)
  A.session.applyRemote(Array.from({ length: 3000 }, (_, i) => ({ a: 'zz', s: i + 1, l: 1, op: 'set', k: 'modified', of: `none${i}` })))
  ok(A.session.state.lacking.every((id: string) => id === 'g'), 'tabs that there never were are not asked for')
  A.close(); B.close(); C.close()
}
{
  // shown again by somebody who closes at once: the room has it
  const F: any = await sharedBook(), n = (w: any): any => w.doc.sheets.find((s: any) => s.id === 'n')?.cells.A1?.v, on = (w: any): Promise<boolean> => until(() => w.tr.status === 'open' && !w.tr.inReplay, 4000), snaps = (): number => relayOf(F).frames.filter((x) => x.kind === 'snap').length
  const A: any = new Win(F).join(), B: any = new Win(F).join(); await on(A); await on(B)
  A.commit({ op: 'setSheet', id: 'n', at: 1, sheet: { id: 'n', name: 'N', kind: 'canvas', cells: { A1: { v: 'n1' } } } }); await until(() => n(B) === 'n1', 3000)
  B.leave(); A.commit({ op: 'setSheet', id: 'n' }); await settle(500); A.set('B1', 'x'); A.store.undo(); B.join(); await on(B); const gone = n(B) === undefined; const seen = snaps(); A.store.undo(); await until(() => snaps() > seen, 3000); A.close()
  const C: any = new Win(F).join(); await on(C)
  ok(gone && await until(() => n(C) === 'n1' && n(B) === 'n1', 3000), 'a tab brought back by somebody who then closes: it is there for who joins, and for who was away when it was deleted')
  // …and who was away has it still when nobody sends it
  const D: any = new Win(F), E: any = new Win(F); for (const w of [D, E]) w.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C1: { v: 'both' } } }); D.session.applyRemote(copy(E.session.log)); E.session.applyRemote(copy(D.session.log)); for (const w of [D, E]) w.session.delivered(copy(w.session.log))
  E.commit({ op: 'setSheet', id: 'g' }); const z = copy(E.session.snapshot()); D.session.applySnapshot(z.doc, z.state); const m = E.session.log.length; E.store.undo(); D.session.applyRemote(copy(E.session.log.slice(m)))
  ok(D.cell('C1') === 'both' && !D.session.state.missing.length, 'a tab that a snapshot has not got stays with who had it, until it is shown again')
  // …its formulas in the places of now
  { const D: any = new Win(F), E: any = new Win(F); D.commit({ op: 'setSheet', id: 'm', at: 1, sheet: { id: 'm', name: 'M', kind: 'canvas', cells: { A1: { f: '=Grid!C1' } } } }); E.session.applyRemote(copy(D.session.log)); for (const w of [D, E]) w.session.delivered(copy(w.session.log))
    E.commit({ op: 'setSheet', id: 'm' }); E.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'col', at: 0, count: 1 }); const x = copy(E.session.snapshot()); D.session.applySnapshot(x.doc, x.state); D.session.applyRemote([{ a: 'w', s: 1, l: 99, op: 'und', n: 's\u001fm' }])
    ok(D.doc.sheets.find((s: any) => s.id === 'm')?.cells.A1.f === '=Grid!D1', 'and its formulas point to where things are by then'); D.close(); E.close() }
  // …and alone in the room
  { const G: any = await sharedBook(), P: any = new Win(G).join(); await on(P); P.commit({ op: 'setSheet', id: 'n', at: 1, sheet: { id: 'n', name: 'N', kind: 'canvas', cells: { A1: { v: 'n1' } } } }); await settle(200); P.commit({ op: 'setSheet', id: 'n' }); await settle(700); P.store.undo(); await settle(700); P.close()
    const Q: any = new Win(G).join(); ok(await until(() => n(Q) === 'n1', 2500), 'a tab brought back by somebody who closes a moment later, alone in the room: who comes next has it'); Q.close() }
  // nobody has all of it, all have the same: nothing is sent; and one that there never was
  for (const w of [B, C]) w.session.state.thin.add('n'); await settle(300); const k = snaps(), shipped: number[] = []; for (const w of [B, C]) { const real = w.session.shipSnapshot; w.session.shipSnapshot = (...a: any[]) => { shipped.push(1); real.apply(w.session, a) } }
  B.session.ask(true); C.session.askedAt = 0; C.session.ask(true); await settle(2600)
  ok(shipped.length === 0 && snaps() === k, 'who has the same of a tab as the one who asks sends nothing')
  B.session.applyRemote([{ a: 'w', s: 1, l: 99, op: 'und', n: 's\u001fnever' }]); ok(!B.session.state.lacking.includes('never'), 'a tab that there never was is not waited for')
  B.session.state.thin.add('n'); B.session.state.tombs['s\u001fq'] = [1, 'w']; B.session.applyRemote([{ a: 'w', s: 2, l: 100, op: 'und', n: 's\u001fq' }]); const holds = B.session.waitsForSheet
  ok(holds && await until(() => !B.session.waitsForSheet, 24_000), 'a window that waits for a tab holds back the room’s snapshot, and not for good')
  for (const w of [B, C, D, E]) w.close()
}
{
  // WHAT NOBODY HAS IS NOT ASKED FOR WITHOUT END: a value, a dataset and an edit that no copy holds. Three windows, their own timers, half an hour of the clock, and every kind of message is counted
  const { mock } = await import('node:test'), F: any = await sharedBook(), D: any = new Win(F); D.commit({ op: 'setSheet', id: 't' }); const gone = copy(D.file()), said: Record<string, string> = {}, bad: string[] = []; D.close()
  for (const [what, file, act] of [
    ['a value', F, (w: any): void => { w.session.state.gaps['r\u001ft\u001f2'] = { 'v\u001fb': [1, 'x'] }; w.session.state.gapsDue = true; w.session.applyRemote([{ a: 'w', s: 1, l: 50, op: 'set', k: 'title', v: 'now' }]) }],
    ['a dataset', gone, (w: any): void => w.session.applyRemote([{ a: 'w', s: 1, l: 50, op: 'und', n: 's\u001ft' }])],
    ['an edit', F, (w: any): void => w.session.applyRemote([{ a: 'w', s: 3, l: 50, op: 'set', k: 'title', v: 'later' }])]] as Array<[string, any, (w: any) => void]>) {
    const wins: any[] = [new Win(copy(file)), new Win(copy(file)), new Win(copy(file))], frames: Array<[number, string]> = [], box: Array<[any, any]> = []; mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() }); const from = Date.now()
    try {
      for (const w of wins) w.session.addTransport((_d: string, onFrame: any) => { w.on = onFrame; return { kind: 'local', send: (f: any) => { frames.push([Date.now() - from, f.t]); for (const o of wins) if (o !== w) box.push([o, copy(f)]) }, close() {} } })
      const deliver = (): void => { for (let k = 0; box.length && k < 5000; k++) { const [w, f] = box.shift()!; w.on(f) } if (box.length) { bad.push(`${what}: they answer each other without end`); box.length = 0 } }
      for (const w of wins) { w.session.hello(); deliver() } for (const w of wins) { act(w); deliver() }
      for (let t = 0; t < 1800; t++) { mock.timers.tick(1000); deliver() }
    } finally { mock.timers.reset() }
    const n = (a: number, b: number): Record<string, number> => frames.reduce<Record<string, number>>((o, [t, k]) => (t >= a * 60_000 && t < b * 60_000 && /^(need|want|give|snap|ops)$/.test(k) ? { ...o, [k]: (o[k] ?? 0) + 1 } : o), {})
    said[what] = `${JSON.stringify(n(0, 2))} in two minutes, ${JSON.stringify(n(2, 30))} after`; if (Object.values(n(0, 2)).some((x) => x > 40) || Object.keys(n(2, 30)).length) bad.push(what); for (const w of wins) w.close()
  }
  ok(!bad.length, `what nobody has is asked for a few times, and then no more (${Object.entries(said).map(([k, v]) => `${k}: ${v}`).join('; ')})${bad.length ? `: ${bad.join()}` : ''}`)
}
{
  // a column that is deleted, then the room's state taken over with what a colleague has typed in it, and the delete undone: that goes back with it
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F); B.commit({ op: 'removeColumn', sheet: 't', col: 'b' }); A.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [4], v: ['theirs'] }); const z = copy(A.session.snapshot()); A.session.delivered(copy(A.session.log)); B.session.applySnapshot(z.doc, z.state)
  const n = B.session.log.length, gone = !table(B).columns.some((c: any) => c.id === 'b'); B.store.undo(); A.session.applyRemote(copy(B.session.log.filter((o: any) => o.a === B.session.actor))); void n; const has = [A, B].map((w) => { const d = table(w).data.b; return d.enc === 'dict' ? d.dict[d.idx[3]] : d.v[3] })
  ok(gone && has.join() === 'theirs,theirs', `a column deleted, a state taken over, and the delete undone: what a colleague typed there meanwhile is in it (${has})`); A.close(); B.close()
  // …and a cell that they have emptied there is empty
  { const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F); B.commit({ op: 'removeColumn', sheet: 't', col: 'b' }); A.set('C9', 1); A.set('C9', 2); A.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [4], v: [null] }); const z = copy(A.session.snapshot()); A.session.delivered(copy(A.session.log)); B.session.applySnapshot(z.doc, z.state); B.store.undo(); A.session.applyRemote(copy(B.session.log.filter((o: any) => o.a === B.session.actor))); const has = [A, B].map((w) => { const d = table(w).data.b; return (d.enc === 'dict' ? d.dict[d.idx[3]] : d.v[3]) ?? 'empty' }); ok(has.join() === 'empty,empty', `…and a cell that they emptied meanwhile is empty (${has})`); A.close(); B.close() }
  // typed, taken back and the dataset deleted, all away from the room: the edits in the file say no text, and that it was taken back
  { const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['SECRET'] }); B.session.applyRemote(copy(A.session.log)); const w = copy(B.session.state.regs['r\u001ft\u001f2']['v\u001fa']); A.store.undo(); A.commit({ op: 'setSheet', id: 't' }); const l = copy(A.file().collab.sync.log); B.session.applyRemote(copy(l)); ok(B.session.state.withdrawn.has('t', 'a', 2, w) && !/SECRET|"col"/.test(JSON.stringify(l)), 'typed, taken back and the dataset deleted, away from the room: whoever hears it from the file knows that it was taken back, and reads no text'); A.close(); B.close() }
  // …and each value is in its own row, also when a colleague has put in as many rows as they deleted
  { const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), all = (w: any): any[] => { const d = table(w).data.b; return rids(w).map((_: number, i: number) => (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v[i]) ?? null) }, had = new Map(rids(A).map((r, i) => [r, all(A)[i]])); B.commit({ op: 'removeColumn', sheet: 't', col: 'b' }); A.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [77] }); A.commit({ op: 'deleteRows', sheet: 't', rids: [3] }); A.commit({ op: 'insertRows', sheet: 't', rids: [900], at: [0], values: { a: ['new'] } }); const z = copy(A.session.snapshot()); A.session.delivered(copy(A.session.log)); B.session.applySnapshot(z.doc, z.state); B.store.undo(); A.session.applyRemote(copy(B.session.log.filter((o: any) => o.a === B.session.actor)))
    const want = rids(A).map((r) => (r === 2 ? 77 : r === 900 ? null : had.get(r))); ok(JSON.stringify([all(A), all(B)]) === JSON.stringify([want, want]), `…as many rows put in as were deleted meanwhile: each value is in its own row (${JSON.stringify(all(B))}, and it should be ${JSON.stringify(want)})`); A.close(); B.close() }
  // a dataset that was deleted and shown again, of which the room's state has nothing: the copy that takes that state over may be the only one that has it
  { const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['only here'] }); A.session.delivered(copy(A.session.log)); B.commit({ op: 'setSheet', id: 't' }); const G = copy(B.file()); B.close(); const C: any = new Win(G); C.session.applyRemote(copy(A.session.log)); const z = copy(C.session.snapshot()); A.session.announce(); A.session.applySnapshot(z.doc, z.state, true); A.session.applyRemote([{ a: 'w', s: 1, l: 99, op: 'und', n: 's\u001ft' }]); A.session.onRelayReady(new Set(), true); const lacks = !z.doc.sheets.some((s: any) => s.id === 't')
    const t = table(A), d = t?.data.a, is = d && (d.enc === 'dict' ? d.dict[d.idx[1]] : d.v[1]); ok(lacks && is === 'only here', `a dataset that was deleted and shown again, and that the room has nothing of: who has it keeps it (${lacks}; ${is})`); A.close(); C.close() }
}
{
  // …and its formulas name their columns still, in every copy (they said `#REF!` in the one that had heard of the delete by a state)
  const F: any = await sharedBook(); F.sheets.find((s: any) => s.id === 't').columns.push({ id: 'f', name: 'F', type: 'number', formula: 'B * 2' })
  const said = (w: any): string => w.doc.sheets.find((s: any) => s.id === 't')?.columns.find((c: any) => c.id === 'f')?.formula ?? 'gone', kept = (w: any): string => (w.session.state.attic.t as any)?.columns.find((c: any) => c.id === 'f')?.formula ?? 'gone'
  const A: any = new Win(F), B: any = new Win(F); A.commit({ op: 'setSheet', id: 't' }); const z = copy(A.session.snapshot()); for (const w of [A, B]) w.session.delivered(copy(w.session.log)); B.session.applySnapshot(z.doc, z.state); const away = [said(A), said(B), kept(A), kept(B)]
  const m = A.session.log.length; A.store.undo(); B.session.applyRemote(copy(A.session.log.slice(m)))
  ok(away.join() === 'gone,gone,B * 2,B * 2' && said(A) === 'B * 2' && said(B) === 'B * 2', `a dataset deleted, heard of by a state, and shown again: its formula is what it was, for both (${away}; ${said(A)}; ${said(B)})`); A.close(); B.close()
}
{
  // a dataset that is deleted, heard of by the room's state alone, and shown again: a copy that had it has all it knew of it
  const F: any = await sharedBook(), told = (...l: any[]): void => { for (const w of l) w.session.delivered(copy(w.session.log)) }, last = (w: any): any => { const m = w.session.log.length; w.store.undo(); return copy(w.session.log.slice(m)) }
  const over = (from: any, to: any): void => { const z = copy(from.session.snapshot()); told(from, to); to.session.applySnapshot(z.doc, z.state) }
  const A: any = new Win(F), B: any = new Win(F); A.commit({ op: 'reorderColumns', sheet: 't', order: ['c', 'b', 'a'] }); B.session.applyRemote(copy(A.session.log)); told(A, B)
  A.commit({ op: 'setSheet', id: 't' }); over(A, B); const away = !table(B); B.session.applyRemote(last(A))
  ok(away && cols(A) === 'c,b,a' && cols(B) === cols(A), `its columns stand where they stood (${cols(A)}; ${cols(B)})`)
  const n = B.session.log.length; B.commit({ op: 'reorderColumns', sheet: 't', order: ['b', 'a', 'c'] }); A.session.applyRemote(copy(B.session.log.slice(n)))
  ok(cols(B) === 'b,a,c' && cols(A) === cols(B), `and one that is moved then lands in one place (${cols(A)}; ${cols(B)})`)
  A.close(); B.close()
  // …what is deleted in it, and what a file left out
  const C: any = new Win(F); C.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['typed'] }); C.commit({ op: 'deleteRows', sheet: 't', rids: [1] }); const D: any = new Win(copy(C.file())), row = 'r\u001ft\u001f1', knows = (): string => JSON.stringify([D.session.state.tombs[row], D.session.state.gaps[row]]), was = knows()
  C.commit({ op: 'setSheet', id: 't' }); over(C, D); D.session.applyRemote(last(C))
  ok(was.includes('typed') === false && /^\[\[.*\{/.test(was) && knows() === was, `which rows are deleted in it, and that one of them had a value that is still to be asked for, is known as before (${knows().replace(/\\u001f/g, '~')})`)
  C.close(); D.close()
  // …and an edit that waits for a column
  const Q: any = new Win(F), P: any = new Win(F), G: any = new Win(F); Q.commit({ op: 'addColumn', sheet: 't', at: 0, column: { id: 'q', name: 'Q', type: 'text' }, data: { enc: 'raw', v: ['', '', '', ''] } }); P.session.applyRemote(copy(Q.session.log)); P.commit({ op: 'setCells', sheet: 't', col: 'q', rids: [2], v: ['early'] })
  G.session.applyRemote(copy(P.session.log.filter((o: any) => o.a === P.session.actor))); G.commit({ op: 'setSheet', id: 't' }); const E: any = new Win(copy(G.file())); E.set('C3', 'x'); over(E, G); last(G); G.session.applyRemote(copy(Q.session.log)); const at = (w: any): any => { const s = table(w), d = s?.data.q, i = rids(w).indexOf(2); return d?.enc === 'dict' ? d.dict[d.idx[i]] : d?.v[i] }
  ok(at(P) === 'early' && at(G) === 'early', `an edit that came before the column it is in is there when the column comes (${at(P)}; ${at(G)})`)
  for (const w of [Q, P, G, E]) w.close()
}
{
  // …and every kind of state there is of it, whatever is added later: the same before and after
  const F: any = await sharedBook(), H: any = new Win(F), B: any = new Win(F), A: any = new Win(F), hear = (to: any, from: any): void => to.session.applyRemote(copy(from.session.log))
  H.commit({ op: 'addColumn', sheet: 't', at: 0, column: { id: 'h', name: 'H', type: 'text' }, data: { enc: 'raw', v: ['', '', '', ''] } }); const P: any = new Win(F); hear(P, H); P.commit({ op: 'setCells', sheet: 't', col: 'h', rids: [2], v: ['waits'] })
  B.commit({ op: 'addColumn', sheet: 't', at: 1, column: { id: 'mine', name: 'Mine', type: 'text' }, data: { enc: 'raw', v: ['worth', '', '', ''] } }); B.commit({ op: 'insertRows', sheet: 't', rids: [901], at: [1], values: { a: ['put in'] } }); B.commit({ op: 'deleteRows', sheet: 't', rids: [3] }); B.commit({ op: 'removeColumn', sheet: 't', col: 'c' }); B.commit({ op: 'setComment', sheet: 't', id: 'cm', comment: { id: 'cm', by: 'x', at: '2026-01-01T00:00:00.000Z', text: 'said' } })
  B.session.applyRemote(copy(P.session.log.filter((o: any) => o.a === P.session.actor))); B.session.state.gaps['r\u001ft\u001f3'] = { 'v\u001fb': [1, 'w'] }
  const of = (w: any): Record<string, string[]> => { const j = copy(w.session.state.toJSON(true)), out: Record<string, string[]> = {}; for (const k in j) if (j[k] && typeof j[k] === 'object' && !Array.isArray(j[k]) && !['vv', 'attic', 'want', 'backs'].includes(k)) { const l = Object.entries(j[k]).filter(([n]) => n === 't' || (n[0] !== 's' && n.split('\u001f')[1] === 't')).map((x) => JSON.stringify(x)).sort(); if (l.length) out[k] = l }; return out }
  const was = of(B), text = JSON.stringify(table(B)); hear(A, B); A.commit({ op: 'setSheet', id: 't' }); A.set('B1', 'news'); const z = copy(A.session.snapshot()), st = B.session.state; B.session.applySnapshot(z.doc, z.state)
  const now = of(B), other = Object.keys({ ...was, ...now }).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]))
  ok(B.session.state !== st && !table(B) && Object.keys(was).length >= 10 && !other.length, `all that is known of a deleted dataset is as it was, kind by kind (${Object.keys(was).join(', ')}${other.length ? `; NOT ${other.join()}: ${JSON.stringify(other.map((k) => [was[k], now[k]])).slice(0, 400)}` : ''})`)
  B.session.applyRemote([{ a: 'w', s: 1, l: 99, op: 'und', n: 's\u001ft' }]); const C: any = new Win(F), y = copy(B.session.snapshot()); C.session.applySnapshot(y.doc, y.state)
  ok(JSON.stringify(table(B)) === text && JSON.stringify(table(C)) === text && !Object.keys(y.state.gaps ?? {}).some((n: string) => n.includes('901') || n.endsWith('\u001f1')), 'and shown again it goes on with everything written in it, and nobody asks for what is there')
  for (const w of [H, P, B, A, C]) w.close()
}
{
  // …a formula follows a cut and paste that was made on it, also in an undo after that
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), cell = (w: any, id: string, k: string): any => w.doc.sheets.find((s: any) => s.id === id)?.cells[k], told = (...l: any[]): void => { for (const w of l) w.session.delivered(copy(w.session.log)) }
  for (const w of [A]) w.commit({ op: 'setSheet', id: 'o', at: 1, sheet: { id: 'o', name: 'Other', kind: 'canvas', cells: {} } }); A.commit({ op: 'setCanvasCells', sheet: 'g', cells: { F1: { v: 4 } } }); B.session.applyRemote(copy(A.session.log))
  B.commit({ op: 'setCanvasCells', sheet: 'o', cells: { A1: { f: '=Grid!F1*2' } } }); B.commit({ op: 'setCanvasCells', sheet: 'o', cells: { A1: { v: 5 } } }); A.session.applyRemote(copy(B.session.log)); const n = A.session.log.length
  const { planMove, movedCells } = await import('../dash/src/cellmove.ts') as any
  const m = { from: 'g', to: 'g', rows: [[0, 0, 4]], cols: [[5, 5, 5]] }, src = copy(cell(A, 'g', 'F1')); A.commit({ op: 'setCanvasCells', sheet: 'g', cells: { F1: null }, soft: true }); A.commit([{ op: 'setCanvasCells', sheet: 'g', cells: movedCells(A.doc, m, { F5: src }), moved: m }, ...planMove(A.doc, m)])
  B.session.applyRemote(copy(A.session.log.slice(n))); told(A, B); A.commit({ op: 'setSheet', id: 'g' }); const z = copy(A.session.snapshot()), st = B.session.state; told(A); B.session.applySnapshot(z.doc, z.state); const k = A.session.log.length; A.store.undo(); B.session.applyRemote(copy(A.session.log.slice(k))); B.store.undo()
  ok(st !== B.session.state && cell(B, 'g', 'F5')?.v === 4 && cell(B, 'o', 'A1')?.f === '=Grid!F5*2', `an undo after that writes the formula with the place of now (${cell(B, 'o', 'A1')?.f})`)
  for (const w of [A, B]) w.close()
}
{
  // an edit that waits for a row, on a spreadsheet that is deleted then: its text is in nothing that leaves the window
  const F: any = await sharedBook(), Q: any = new Win(F), P: any = new Win(F), G: any = new Win(F), at = (w: any): any => w.doc.sheets.find((s: any) => s.id === 'g')?.cells.B2?.v
  Q.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: 3 }); P.session.applyRemote(copy(Q.session.log)); P.commit({ op: 'setCanvasCells', sheet: 'g', cells: { B2: { v: 'SECRET' } } })
  G.session.applyRemote(copy(P.session.log.filter((o: any) => o.a === P.session.actor))); const waits = JSON.stringify(G.file()).includes('SECRET'); G.commit({ op: 'setSheet', id: 'g' }); const out = JSON.stringify([G.file(), G.session.snapshot()])
  ok(waits && !out.includes('SECRET'), 'an edit that waits for a row: gone from the file and the room’s state when its sheet is deleted')
  const E: any = new Win(F); E.set('C3', 'x'); E.session.applyRemote(copy(G.session.log)); E.session.applyRemote(copy(P.session.log.filter((o: any) => o.a === P.session.actor))); const z = copy(E.session.snapshot()); G.session.delivered(copy(G.session.log)); G.session.applySnapshot(z.doc, z.state); G.store.undo(); G.session.applyRemote(copy(Q.session.log))
  ok(at(G) === 'SECRET', `and there when the sheet is back and the row has come (${at(G)})`)
  for (const w of [Q, P, G, E]) w.close()
  // …at once, when the room's state knows the row
  const K: any = new Win(F), M: any = new Win(F), mine = copy(P.session.log.filter((o: any) => o.a === P.session.actor)); K.session.applyRemote(mine); K.commit({ op: 'setSheet', id: 'g' }); M.set('C3', 'x'); for (const l of [Q.session.log, K.session.log, mine]) M.session.applyRemote(copy(l)); const y = copy(M.session.snapshot()); K.session.delivered(copy(K.session.log)); K.session.applySnapshot(y.doc, y.state)
  K.session.applyRemote([{ a: 'w', s: 1, l: 99, op: 'und', n: 's\u001fg' }]); ok(at(K) === 'SECRET', `…at once, when the room’s state knows the row (${at(K)})`); K.close(); M.close()
}
{
  // …each edit by itself, when those of two sheets wait for one row
  for (const first of ['g', 'o']) {
    const F: any = await sharedBook(); F.sheets.push({ id: 'o', name: 'Other', kind: 'canvas', cells: {} }); const Q: any = new Win(F), P: any = new Win(F), G: any = new Win(F), own = (w: any): any => copy(w.session.log.filter((o: any) => o.a === w.session.actor)), at = (w: any): any => w.doc.sheets.find((s: any) => s.id === 'o')?.cells.A1?.f
    Q.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: 3 }); P.session.applyRemote(copy(Q.session.log)); const type: any = { g: () => P.commit({ op: 'setCanvasCells', sheet: 'g', cells: { B2: { v: 'SECRET' } } }), o: () => P.commit({ op: 'setCanvasCells', sheet: 'o', cells: { A1: { f: '=Grid!B2&"KEEP"' } } }) }
    type[first](); type[first === 'g' ? 'o' : 'g'](); G.session.applyRemote(own(P)); G.commit({ op: 'setSheet', id: 'g' }); const f = copy(G.file()), z = copy(G.session.snapshot()), n = G.session.log.length, H: any = new Win(f); void n; H.session.applyRemote(own(Q))
    const E: any = new Win(F); E.set('C3', 'x'); E.session.applyRemote(copy(G.session.log)); E.session.applyRemote(own(P)); const y = copy(E.session.snapshot()); G.session.delivered(copy(G.session.log)); G.session.applySnapshot(y.doc, y.state); G.session.applyRemote(own(Q))
    ok(!JSON.stringify([f, z]).includes('SECRET') && [H, G].every((w) => at(w)?.includes('KEEP')), `an edit on a sheet that stays is kept, the deleted one’s goes (${first} typed first: ${at(H)}; ${at(G)})`)
    for (const w of [Q, P, G, H, E]) w.close()
  }
}
{
  // …and how old a dataset's values are says which columns it had, whose ids may be made from their names
  const A: any = new Win(await sharedBook()), c = 'SECRETcol', set = (v: string): void => A.commit({ op: 'setCells', sheet: 'n', col: c, rids: [1], v: [v] }), knows = (): boolean => JSON.stringify([A.session.state.toJSON().ages ?? 0]).includes(c)
  A.commit({ op: 'setSheet', id: 'n', at: 1, sheet: { id: 'n', name: 'N', kind: 'table', columns: [{ id: c, name: c, type: 'text' }], data: { [c]: { enc: 'raw', v: ['1', '2'] } }, rids: [[1, 2]], nextRid: 3 } }); set('3'); set('4'); A.store.undo(); A.commit({ op: 'setColumn', sheet: 'n', col: c, patch: { type: 'number' } })
  const had = knows(); A.commit({ op: 'setSheet', id: 'n' }); A.session.delivered(copy(A.session.log)); ok(had && !JSON.stringify([A.session.state.toJSON(), A.file(), A.session.snapshot()]).includes('SECRET'), 'what the columns of a deleted dataset were called is in no state, however old its values are')
  A.close()
}
{
  // …and its place among the tabs, when the state that takes over does not know it
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), ids = (w: any): string => w.doc.sheets.map((s: any) => s.id).join()
  A.commit({ op: 'setSheet', id: 'zz9', at: 0, sheet: { id: 'zz9', name: 'Z', kind: 'canvas', cells: {} } }); A.commit({ op: 'setSheet', id: 'zz9' }); A.session.delivered(copy(A.session.log)); B.set('B1', 1); B.session.applyRemote(copy(A.session.log)); const z = copy(B.session.snapshot()), st = A.session.state; delete z.state.pos['s\u001fzz9']
  A.session.applySnapshot(z.doc, z.state); A.store.undo(); const C: any = new Win(F), y = copy(A.session.snapshot()); C.session.applySnapshot(y.doc, y.state)
  ok(st !== A.session.state && ids(A) === 'zz9,g,t' && ids(C) === ids(A) && !!A.session.state.pos['s\u001fzz9'], `a tab that is brought back stands where it stood (${ids(A)}; ${ids(C)})`)
  for (const w of [A, B, C]) w.close()
}
{
  // the last two sheets, each deleted by somebody else: the one that was deleted last stays, for who has only the other one too
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), ids = (w: any): string => w.doc.sheets.map((s: any) => s.id).join()
  A.commit({ op: 'setSheet', id: 'g' }); B.set('B1', 1); B.commit({ op: 'setSheet', id: 't' }); const f = copy(B.file()); A.session.applyRemote(copy(B.session.log)); const C: any = new Win(f); C.session.applyRemote(copy(A.session.log)); const asks = C.session.state.lacking.join(), z = copy(A.session.snapshot()); C.session.applySnapshot(z.doc, z.state)
  ok(ids(A) === 't' && asks === 't' && ids(C) === 't', `both show the same one (${ids(A)}; ${ids(C)}, which asked for ${asks || 'nothing'})`)
  // …also when the very last one is a sheet that nobody has any more
  const D: any = new Win(F), E: any = new Win(F); D.commit({ op: 'setSheet', id: 'g' }); D.commit({ op: 'setSheet', id: 'q', at: 1, sheet: { id: 'q', name: 'Q', kind: 'canvas', cells: {} } }); D.store.undo(); D.session.delivered(copy(D.session.log)); const y = copy(D.session.snapshot())
  E.set('B2', 1); E.commit({ op: 'setSheet', id: 't' }); const G: any = new Win(copy(E.file())); y.state.tombs['s\u001ft'] = [2, 'w']; y.state.less = ['g', 'q', 't']; y.doc.sheets = []; G.session.applySnapshot(y.doc, y.state)
  ok(ids(G) === 'g' && ['q', 't'].every((x) => G.session.state.lacking.includes(x)), `and who has none of the later ones asks for each (shows ${ids(G)}, asks for ${G.session.state.lacking.join()})`)
  for (const w of [D, E, G]) w.close()
  for (const w of [A, B, C]) w.close()
}
{
  // …and when it was asked for in vain, and then somebody comes who has it
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), ids = (w: any): string => w.doc.sheets.map((s: any) => s.id).join(), on = (w: any): Promise<boolean> => until(() => w.tr.status === 'open' && !w.tr.inReplay, 4000)
  A.commit({ op: 'setSheet', id: 'g' }); B.set('B1', 1); B.commit({ op: 'setSheet', id: 't' }); const f = copy(B.file()), gone = copy(A.session.log); A.close(); B.close()
  const C: any = new Win(f), D: any = new Win(f); for (const w of [C, D]) { w.session.applyRemote(copy(gone)); w.join() } await on(C); await on(D); const before = [ids(C), ids(D)].join(' '), vain = await until(() => !C.session.askTimer && !D.session.askTimer && C.session.asks >= 2 && D.session.asks >= 2, 40_000)
  await settle(3000); const N: any = new Win(F).join(); await on(N)
  ok(before === 'g g' && vain && await until(() => [C, D, N].every((w) => ids(w) === 't'), 25_000), `it is asked for again, and all show the same (${before}; ${[C, D, N].map(ids).join(' ')})`)
  for (const w of [C, D, N]) w.close()
  // …and a peer that says to have one, and never gives it, is asked once
  const V: any = new Win(f); let n = 0; V.session.applyRemote(copy(gone)); V.session.ask = () => { n++ }; for (let i = 0; i < 5; i++) V.session.onFrame({ t: 'need', a: 'liar', vv: V.session.state.vv, lack: ['t'], has: { t: 'x' }, pv: SYNC_V })
  ok(V.session.state.lacking.includes('t') && n === 1, `who says to have it and does not give it is asked once (${n})`); V.close()
}
{
  // a row put in where one was deleted, and that one brought back: no two have one place
  for (const many of [1, 20]) {
    const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), put = (from: number, at: number, k = many): void => A.commit({ op: 'insertRows', sheet: 't', rids: Array.from({ length: k }, (_, i) => from + i), at: Array.from({ length: k }, (_, i) => at + i), values: {} }), hear = (to: any, from: any): void => to.session.applyRemote(copy(from.session.log))
    put(500, 2); hear(B, A); B.commit({ op: 'deleteRows', sheet: 't', rids: Array.from({ length: many }, (_, i) => 500 + i) }); A.commit({ op: 'deleteRows', sheet: 't', rids: Array.from({ length: many }, (_, i) => 500 + i) }); put(600, 2); B.store.undo(); hear(A, B); hear(B, A)
    const first = rids(A).indexOf(500) >= 0 && rids(A).join() === rids(B).join(), l = rids(A); put(700, l.indexOf(500) + 1, 1); hear(B, A)
    ok(first && rids(A).join() === rids(B).join() && new Set(Object.values(A.session.state.rpos)).size === Object.keys(A.session.state.rpos).length, `${many === 1 ? 'a row' : `${many} rows`} put in between them ${many === 1 ? 'is' : 'are'} there for both (${rids(A).slice(0, 6).join()}; ${rids(B).slice(0, 6).join()})`)
    A.close(); B.close()
  }
}
{
  // a column is taken out, a row too, and both are put back before their authors have heard of it: who opened a file gets the value where they cross
  const F: any = await sharedBook(), R: any = new Win(F), C: any = new Win(F), own = (w: any): any => copy(w.session.log.filter((o: any) => o.a === w.session.actor)), at = (w: any): any => { const d = table(w).data.b, i = rids(w).indexOf(3); return d.enc === 'dict' ? d.dict[d.idx[i]] : d.v[i] }
  R.commit({ op: 'deleteRows', sheet: 't', rids: [3] }); C.commit({ op: 'removeColumn', sheet: 't', col: 'b' }); R.session.applyRemote(own(C)); C.store.undo(); R.set('B1', 1); R.set('B2', 1); R.store.undo(); R.store.undo(); R.store.undo(); R.session.delivered(copy(R.session.log)); const O: any = new Win(copy(R.file())), H: any = new Win(F)
  for (const w of [O, H]) w.session.applyRemote(own(C)); H.session.applyRemote(own(R)); const l = O.session.state.wants; O.session.receive(H.session.state.give(l))
  ok(at(H) === 3 && l.length === 1 && at(O) === 3 && !O.session.state.wants.length, `what a row brought is given to who asks, also when something older is known of it (${at(H)}; ${at(O)})`)
  for (const w of [R, C, O, H]) w.close()
}
{
  // two delete a row, one of them has a column that the other has not heard of; the other undoes it. Who has the file only takes the value from a state
  const F: any = await sharedBook(), A: any = new Win(F), B: any = new Win(F), at = (w: any): any => { const d = table(w).data.k, i = rids(w).indexOf(2); return d.enc === 'dict' ? d.dict[d.idx[i]] : d.v[i] }, hear = (to: any, from: any): void => to.session.applyRemote(copy(from.session.log))
  A.commit({ op: 'addColumn', sheet: 't', at: 0, column: { id: 'k', name: 'K', type: 'text' }, data: { enc: 'raw', v: ['k1', 'k2', 'k3', 'k4'] } }); A.commit({ op: 'deleteRows', sheet: 't', rids: [2] }); B.set('B1', 1); B.set('B2', 1); B.commit({ op: 'deleteRows', sheet: 't', rids: [2] }); const C: any = new Win(copy(A.file())); B.store.undo(); hear(A, B); hear(C, B)
  const missing = at(C), z = copy(A.session.snapshot()); C.session.state.mergeSnapshot(C.doc, z.doc, z.state)
  ok(at(A) === 'k2' && !missing && at(C) === 'k2' && !C.session.state.wants.length, `a value in a column that a row put back did not know of comes with a state too (${at(A)}; ${at(C)})`)
  for (const w of [A, B, C]) w.close()
}
{
  // an older edit that comes late to a deleted row, where the row's text was left out of the file: known are both, and the newer counts
  const F: any = await sharedBook(), A: any = new Win(F), L: any = new Win(F), at = (w: any): any => table(w).data.a.v?.[rids(w).indexOf(3)] ?? table(w).data.a.dict?.[table(w).data.a.idx[rids(w).indexOf(3)]]
  L.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['older'] }); for (const k of ['B1', 'B2']) A.set(k, 1); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['newer'] }); A.commit({ op: 'deleteRows', sheet: 't', rids: [3] })
  const B: any = new Win(copy(A.file())), n = A.session.log.length; for (const w of [A, B]) w.session.applyRemote(copy(L.session.log)); const gone = !rids(B).includes(3); A.store.undo(); B.session.applyRemote(copy(A.session.log.slice(n)))
  ok(gone && at(A) === 'newer' && at(B) === 'newer' && A.see() === B.see(), `the row is put back: both show what was written last (${at(A)}; ${at(B)})`)
  for (const w of [A, B, L]) w.close()
}
{
  // many tabs deleted one after the other
  const F: any = await sharedBook(); for (let i = 0; i < 10; i++) F.sheets.push({ id: `s${i}`, name: `S${i}`, kind: 'canvas', cells: { A1: { v: 'x' } } })
  const A: any = new Win(F).join(); await until(() => A.tr.status === 'open', 4000); await settle(300); const n = relayOf(F).frames.length
  for (let i = 0; i < 10; i++) { A.commit({ op: 'setSheet', id: `s${i}` }); await settle(150) }
  const snaps = (): number => relayOf(F).frames.slice(n).filter((x) => x.kind === 'snap').length
  ok(await until(() => snaps() === 2, 7000) && (await settle(600), snaps() === 2), `ten tabs deleted: one snapshot at once and one for the rest (${snaps()})`)
  A.close()
}
{
  // a room that refuses to store what only a file's state still knows (it was emptied since)
  const T = online.OnlineTransport as any, [first, most] = [T.REFUSED_MS, T.REFUSED_MAX_MS]; T.REFUSED_MS = 100; T.REFUSED_MAX_MS = 400
  const only = async (): Promise<any> => { const F: any = await sharedBook(), A: any = new Win(F).join(); await until(() => A.tr.status === 'open' && !A.tr.inReplay, 4000); A.set('B1', 'kept'); await settle(300); const f = A.file(); A.close(); await settle(50); relayOf(F).expire(); return [F, f] }
  const [F, f] = await only(); for (let i = 0; i < 3; i++) relayOf(F).refuse.push({ code: 'storage-failed' }); const warn = console.warn; console.warn = () => {}
  const B: any = new Win(f).join(); await until(() => relayOf(F).refusals.length === 3 && !B.tr.inFlight && !B.tr.job, 6000); await settle(300); B.close(); const C: any = new Win(F).join()
  ok(relayOf(F).refusals.length === 3 && await until(() => C.cell('B1') === 'kept', 3000), 'edits that the room refused are offered again in the same window, and who joins later has them'); C.close()
  const [G, g] = await only(); for (let i = 0; i < 200; i++) relayOf(G).refuse.push({ code: 'room-full' }); const D: any = new Win(g).join(); await settle(3000); const n = relayOf(G).refusals.length; D.close(); console.warn = warn
  ok(n >= 5 && n <= 11 && first === 10_000 && most === 60_000, `a room that refuses for good is asked less and less often (${n} times in 30 of the shortest waits)`)
  T.REFUSED_MS = first; T.REFUSED_MAX_MS = most
}
{
  // the offline switch, turned here or in another tab: hangs up at once, stays away, and comes back by itself
  const { setOffline } = await import('../kernel/src/net.ts'), F: any = await sharedBook(), A: any = new Win(F).join(), B: any = new Win(F).join(), C: any = new Win(F).join()
  await until(() => [A, B, C].every((w) => w.tr.status === 'open'), 4000)
  const said: string[] = [], was = A.tr.onStatus; A.tr.onStatus = (s: string) => { was?.(s); said.push(s) }
  setOffline(true); const at = A.tr.status, gone = C.tr; C.close()
  A.set('B1', 'typed offline'); await settle(2500); const n = relayOf(F).frames.length; await settle(300)
  ok(at === 'closed' && !A.tr.ws && !said.includes('connecting') && relayOf(F).frames.length === n && B.cell('B1') === undefined, `offline mode hangs up at once and nothing tries again (${said.join(', ')})`)
  setOffline(false)
  ok(await until(() => A.tr.status === 'open' && B.tr.status === 'open' && B.cell('B1') === 'typed offline', 5000), 'and when it is off again the window is live, and what was typed meanwhile is sent')
  ok(!gone.ws && gone.status === 'closed', 'a window that was closed stays closed')
  A.close(); B.close()
}
{
  // one op at the end of the clock, from somebody who may write
  const F = await sharedBook(); const A: any = new Win(F).join(), B: any = new Win(F).join(); await settle(300)
  for (const l of [Number.MAX_SAFE_INTEGER, 2 ** 50, 'x', null]) A.session.send({ t: 'ops', a: A.session.actor, ops: [{ a: `bad${typeof l}${String(l).length}`, s: 1, l, op: 'set', k: 'title', v: 'mine now' }] })
  await settle(300)
  A.set('B1', 'from A'); B.set('C1', 'from B')
  const Z: any = new Win(F).join()
  ok(await until(() => A.cell('C1') === 'from B' && B.cell('B1') === 'from A' && Z.see() === A.see() && A.see() === B.see(), 6000), 'an op with an impossible clock stops nobody’s next edit')
  const f = copy(A.file()); f.collab.sync.lamport = Number.MAX_SAFE_INTEGER
  const H: any = new Win(f); H.set('D1', 'typed'); H.join()
  ok(await until(() => A.cell('D1') === 'typed' && H.cell('D1') === 'typed' && H.see() === A.see(), 6000), 'nor does a file that claims one')
  for (const w of [A, B, Z, H]) w.close()
}
{
  // too large for a snapshot: the room holds only edits
  const F = await sharedBook(); F.sheets[0].cells.Z1 = { v: words(2_000_000) }
  let A: any = new Win(F), B: any = new Win(F)
  A.set('B1', 'A'); B.set('C1', 'B'); A = reopen(A); B = reopen(B)
  const sent = (w: any) => until(() => w.session.log.length > 0 && w.session.log.every((o: any) => w.session.isStored(o)), 8000) // (a busy machine takes longer than a fixed wait)
  A.join(); await sent(A); A.close(); B.join(); await sent(B)
  const C = new Win(F).join()
  ok(await until(() => C.cell('B1') === 'A' && C.cell('C1') === 'B' && C.see() === B.see(), 8000), 'a workbook too large for a snapshot comes together the same way')
}
{
  // as a file with a password holds it: sealed, opened again with the password
  const F = await sharedBook(); let A: any = new Win(F), B: any = new Win(F)
  A.set('B1', 'from A'); B.set('C1', 'from B')
  const through = async (w: any) => {
    const body = await encodeDocBody(w.file())
    const env = parseEnvelope(body)
    ok(!!env && !body.includes('from'), '  (a file with a password: nothing of it is readable)')
    w.close()
    return new Win(JSON.parse(await decryptEnvelope(env, 'correct horse')))
  }
  setEncryptionPassword('correct horse')
  A = await through(A); B = await through(B)
  setEncryptionPassword(null)
  A.join(); await settle(250); B.join()
  ok(await together(A, B) && A.cell('C1') === 'from B' && B.cell('B1') === 'from A', 'the same with a password')
  A.close(); B.close()
}

console.log('\nfiles without a state, and files changed by something else')
{
  const F = await sharedBook(); const A: any = new Win(F).join(); await settle(250); A.set('B1', 'live')
  const plain = copy(F); plain.sheets[0].cells.C1 = { v: 'edited by an old build' }
  const B: any = new Win(plain).join()
  ok(await until(() => B.cell('B1') === 'live', 5000) && B.cell('C1') === 'edited by an old build', 'one with no state joins as it did: it gets the room’s edits and keeps its own on screen')
  B.set('C2', 'later'); A.set('D1', 'later too')
  ok(await until(() => A.cell('C2') === 'later' && B.cell('D1') === 'later too', 5000), 'and edits go both ways from then on')
  A.close(); B.close()
}
{
  const F = await sharedBook(); const A: any = new Win(F).join(); await settle(250); A.set('B1', 'live'); await settle(250)
  const f = copy(A.file())
  ok(!!f.collab.sync, 'control: the file has a state')
  f.sheets[0].cells.B1 = { v: 'an old build changed this, and kept the state as it found it' }
  const B: any = new Win(f)
  ok(Object.keys(B.session.state.vv).length === 0, 'a state beside content it does not describe is not believed')
  B.join()
  ok(await until(() => B.cell('B1') === 'live', 5000), 'and that copy joins as one with no state does')
  A.close(); B.close()
}
{
  const F = await sharedBook(); const A: any = new Win(F); A.set('B1', 1)
  const good = copy(A.file()).collab.sync
  const bad: Array<[string, (s: any) => void]> = [
    ['a version vector of text', (s) => { s.vv = 'x' }], ['a register that is a number', (s) => { s.regs = { 's\u001fg': { k: 7 } } }],
    ['no lamport', (s) => { delete s.lamport }], ['a baseline of text', (s) => { s.base = { t: 'abc' } }], ['an endless baseline', (s) => { s.base = { t: [[1, 9e15]] } }],
    ['edits that are not edits', (s) => { s.log = [null, 5, { op: 'cell' }] }], ['edits with parts missing', (s) => { s.log = [{ a: 'zz', s: 1, l: 1, op: 'cell', rids: 'x' }] }],
    ['a key named __proto__', (s) => { s.births = JSON.parse('{"__proto__":[1,"a"]}') }], ['nothing in it', (s) => { for (const k of Object.keys(s)) delete s[k] }],
    ['a list', (_s) => {}],
    ['a million million rows', (s) => { s.base = { t: Array.from({ length: 40 }, (_, i) => [i * 5e7 + 1, 5e7]) } }],
    ['a parked edit with its lists missing', (s) => { s.pending = { 'r\u001ft\u001f9': [{ a: 'zz', s: 1, l: 1, op: 'rins', sh: 't', rids: [9] }] } }],
    ['a parked edit of no kind', (s) => { s.pending = { x: [{ a: 'zz', s: 1, l: 1, op: 'nothing' }] } }],
  ]
  for (const [name, damage] of bad) {
    const f = copy(A.file()), s = copy(good); damage(s); f.collab.sync = name === 'a list' ? [1] : s
    if (f.collab.sync.h === undefined && good.h) f.collab.sync.h = good.h // so that it is the shape that is refused
    let w: any = null, why = ''
    try { w = new Win(f); w.set('C1', 'edits'); w.close() } catch (e) { why = String((e as Error).message) }
    ok(!!w && w.cell('C1') === 'edits' && w.cell('B1') === 1, `a damaged state (${name}): the workbook opens and edits ${why}`)
  }
}
{
  // as text, as it would arrive: a rig that copies it runs out of stack itself
  const F = await sharedBook(); const A: any = new Win(F); A.set('B1', 1); const f = A.file(); A.close()
  for (const n of [3000, 20_000]) {
    f.collab.sync.stash = '@@'
    const text = JSON.stringify(f).replace('"@@"', '{"x":'.repeat(n) + '1' + '}'.repeat(n))
    let why = '', st: any = null
    try {
      st = new Store((parseDoc(text) as any).doc); const q: any = new SyncSession(st)
      st.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C1: { v: 'edits' } } }); clearInterval(q.heartbeat); q.transports.forEach((x: any) => x.close())
    } catch (e) { why = String((e as Error).message) }
    ok(!why && st.doc.sheets[0].cells.C1.v === 'edits', `a damaged state (nested ${n} deep): the workbook opens and edits ${why}`)
  }
}

console.log('\nwhat a file carries')
{
  const F = await sharedBook(); const A: any = new Win(F)
  A.set('B1', 'SECRET deleted cell'); A.set('B1', null)
  A.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [2], v: ['SECRET deleted row'] }); A.commit({ op: 'deleteRows', sheet: 't', rids: [2] })
  A.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: ['typed here'] })
  const own = A.file(), says = (d: any): boolean => /"mine"/.test(JSON.stringify(d))
  ok(own.collab.sync?.v === SYNC_V && typeof own.collab.sync.h === 'string', 'a shared workbook: its sync state')
  ok(A.doc.collab.sync === undefined, 'which is in the file only, not in the open workbook')
  // every write of the open file is one function
  const wrote: any[] = []
  await saving.saveRevision(A.store, async (d: any) => { wrote.push(copy(d)); return 'x' }, () => 'nowhere', { adopt() {}, clean() {} })
  ok(content(wrote[0]) === content(own) && JSON.stringify(wrote[0].collab) === JSON.stringify(own.collab), '⌘S, the automatic save, Save a copy and an in-place update write the same document')
  // an invite
  const { inviteCopy, readerCopy, readingCopy } = await import('../dash/src/share.ts')
  const inv: any = await inviteCopy(A.doc); A.session.stampInto(inv, { edits: false })
  ok(!!inv.collab.sync && inv.collab.sync.log === undefined, 'an invite: the state, without the edits this window is about to deliver')
  ok(!JSON.stringify(inv).includes('SECRET deleted cell'), 'so nothing typed over or cleared in a spreadsheet')
  let I: any = new Win(inv); I.set('D1', 'invited, away'); I = reopen(I); A.join(); await settle(300); I.join()
  ok(await together(A, I) && A.cell('D1') === 'invited, away', 'and the person invited can work away first, and come together')
  for (const [name, d] of [['a view-only copy', readerCopy(A.doc)], ['a reading copy', readingCopy(A.doc)]] as any) {
    A.session.stampInto(d)
    ok(!JSON.stringify(d).includes('"sync"') && !JSON.stringify(d).includes('SECRET'), `${name} carries none, as in slides`)
  }
  // which cells the person of a file has typed in is for that person's own file, and in no other copy, no state that is sent and no edit
  { const l = own.collab.sync.mine; ok(JSON.stringify(l?.map((e: any) => [e[0], e[1], e[5]])) === '[["t","c",[[1,1]]]]' && !JSON.stringify(l).includes('typed'), 'a person’s own file says which cells they typed in, and not what', l) }
  { const { duplicateWorkbook: dup } = await import('../dash/src/about.ts') as any, un = (d: any): any => { A.session.stampInto(d, { edits: false }); return d }, no: Array<[string, any]> = [['an invite', un(await inviteCopy(A.doc))], ['a view-only copy', (() => { const d = readerCopy(A.doc); A.session.stampInto(d); return d })()], ['a reading copy', (() => { const d = readingCopy(A.doc); A.session.stampInto(d); return d })()], ['a new workbook made of it', dup(A.doc)], ['the open workbook, which a template and every export are made of', A.doc], ['the state that is sent', A.session.snapshot()], ['the edits that are sent', A.session.log]]
    for (const [name, d] of no) ok(!says(d), `${name} does not say it`) }
  const { duplicateWorkbook } = await import('../dash/src/about.ts') as any
  const { copyDocJson } = await import('../dash/src/about.ts') as any
  void copyDocJson
  ok(!JSON.stringify(duplicateWorkbook(A.doc)).includes('SECRET') && !duplicateWorkbook(A.doc).collab, '“Save as new workbook…” starts with none')
  A.doc.collab.on = false
  { const l = A.file(); ok(l.collab.sync?.v && l.collab.sync.log === undefined && !JSON.stringify(l).includes('SECRET'), 'a workbook whose sharing was stopped carries the state, with nothing that was deleted, and no edits') }
  const stopped = copy(own); stopped.collab.on = false
  const S: any = new Win(stopped)
  ok(S.file().collab.sync?.v && S.file().collab.sync.log === undefined, 'also when it is opened again')
  A.close(); I.close(); S.close()
}
{
  const never = await sharedBook(); never.collab.on = false
  const N: any = new Win(never); N.set('B1', 'SECRET'); N.set('B1', null)
  ok(N.file().collab.sync === undefined && !JSON.stringify(N.file()).includes('SECRET'), 'a workbook nobody shared carries none')
}
{
  // the budget
  const F = await sharedBook(); let A: any = new Win(F)
  A.commit({ op: 'setCanvasCells', sheet: 'g', cells: Object.fromEntries(Array.from({ length: 30_000 }, (_, i) => [`B${i + 1}`, { v: words(60, i) }])) })
  const told: string[] = []; A.session.onNotice((n: any) => told.push(n.code)); A.file(); await settle(20); const before = told.join(); A.noRoom = true; const f = copy(A.file()); A.file(); A.noRoom = false; await settle(20)
  ok(before === '' && told.join() === 'file-full', `a file saved without the state: the person is told so, once, and not before (${told})`)
  const { log: unsent, ...left } = f.collab.sync; ok(clockOnly({ collab: { sync: left } }) && unsent?.length > 0, 'past the budget the state is left out: only the clock is in the file, and the edits that nobody else has')
  // …which reach the others when it is live again: this person saw what they had typed, and nobody else ever did
  { const G = await sharedBook(), P: any = new Win(G).join(), Q: any = new Win(G).join(); await until(() => P.tr.status === 'open' && Q.tr.status === 'open' && !P.tr.inReplay && !Q.tr.inReplay, 4000); await settle(200); P.leave(); P.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['typed away'] }); P.noRoom = true; const g = copy(P.file()); P.close(); const O: any = new Win(g).join(), at = (w: any): any => { const d = table(w).data.a; return d.enc === 'dict' ? d.dict[d.idx[1]] : d.v[1] }; ok(await until(() => at(O) === 'typed away' && at(Q) === 'typed away', 5000), `typed away from the room, and saved without the state: the others get it (${at(O)}; ${at(Q)})`); O.close(); Q.close() }
  // …also after an earlier version was put back here
  { const G = await sharedBook(), P: any = new Win(G).join(), Q: any = new Win(G).join(); await until(() => P.tr.status === 'open' && Q.tr.status === 'open' && !P.tr.inReplay && !Q.tr.inReplay, 4000); await settle(200); P.leave(); const v = copy(P.doc); v.title = 'an earlier version'; P.set('C6', 'put away'); P.store.replaceDoc(v); P.set('C5', 'typed after'); const g = copy(P.file()); P.close(); const O: any = new Win(g).join(); ok(await until(() => Q.cell('C5') === 'typed after', 5000) && O.cell('C5') === 'typed after' && !JSON.stringify(g).includes('put away') && Q.cell('C6') === undefined, `typed away from the room after an earlier version was put back, and saved: the others get it, and what was put away is not in the file (${Q.cell('C5')}; ${Q.cell('C6')})`); O.close(); Q.close() }
  // what thousands of rows have in common is said once: the state of 10,000 rows that were brought back is in the file, and comes out of it as it was
  { const G = await sharedBook(), t = G.sheets.find((s: any) => s.id === 't'), N = 10_000; t.rids = [[1, N]]; t.nextRid = N + 1; for (const c of ['a', 'b', 'c']) t.data[c] = { enc: 'raw', v: Array.from({ length: N }, (_, i) => (c === 'b' ? i : `${c}${i % 50}`)) }; const P: any = new Win(G); P.commit({ op: 'deleteRows', sheet: 't', rids: Array.from({ length: N - 1 }, (_, i) => i + 1) }); P.store.undo(); P.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [5], v: ['one'] }); const f = copy(P.file()), size = JSON.stringify({ ...f.collab.sync, log: 0 }).length, O: any = new Win(copy(f)), all = (w: any): string => { const j = w.session.state.toJSON(); return JSON.stringify(['regs', 'births', 'tombs', 'ages'].map((k) => Object.entries(j[k] ?? {}).sort(([x], [y]) => (x < y ? -1 : 1)))) }
    ok(f.collab.sync.rows?.length > 0 && size < 700_000 && all(O) === all(P), `10,000 rows brought back: the state is ${Math.round(size / 1000)} kB of the file, and opened it is what it was`)
    const slow: string[] = []; for (const [what, rows] of [['a run of a billion rows', [['t', 'v\u001fa', 5, 'x', [[1, 1e9]]]]], ['a thousand runs of a million', Array.from({ length: 1000 }, (_, i) => ['t', 'v\u001fa', i + 1, 'x', [[1, 1e6]]])], ['no runs', 'x'], ['a run that is none', [['t', '__proto__', 5, 'x', [[1, 2]]]]]] as any) { const g = copy(f); g.collab.sync.rows = rows; const from = performance.now(), W: any = new Win(g), ms = performance.now() - from; if (ms > 4000 || rids(W).length !== N) slow.push(`${what}: ${Math.round(ms)} ms`); W.close() } ok(!slow.length, `runs made up by somebody: the file opens, without the state (${slow.join() || 'at once'})`); { const z = copy(P.session.snapshot()), from = performance.now(), regs = Object.keys(O.session.state.regs).length; O.session.applySnapshot(z.doc, { ...z.state, vv: { ...z.state.vv, mal: 9 }, rows: [['t', 'v\u001fa', 5, 'mal', [[1, 1_000_000]]]] }); ok(performance.now() - from < 1500 && Object.keys(O.session.state.regs).length === regs, 'and in what somebody sends there are none: it is not taken'); } P.close(); O.close() }
  A.close(); A = new Win(f).join(); A.set('A1', 'fine')
  ok(await until(() => A.tr.status === 'open', 4000) && A.cell('B30000') !== undefined && A.file().collab.sync !== undefined, 'and the file opens, edits, joins and saves')
}
{
  const F = await sharedBook(); const A: any = new Win(F).join(); await settle(300)
  for (let i = 1; i <= 300; i++) A.set(`C${i}`, i)
  await until(() => !A.file().collab.sync.log, 5000)
  ok(A.file().collab.sync.log === undefined, 'edits the relay has are not kept in the file a second time')
  A.close()
}
{
  const F = await sharedBook(); let A: any = new Win(F); A.set('B1', 'before')
  const old = copy(A.doc); old.sheets[0].cells.B1.v = 'an earlier version'; delete old.collab.sync
  A.store.replaceDoc(old)
  { const f = A.file(); ok(clockOnly(f) && !JSON.stringify(f).includes('before'), 'a version put back in place of the content is not described by the state, so the file carries none, only the clock') }
  A.close()
}
}

console.log('\nrandom lives')
{
  const SEEDS = Number(process.env.SEEDS ?? 200), STEPS = Number(process.env.STEPS ?? 70), ONLY = Number(process.env.SEED_ONLY ?? 0), FROM = ONLY || Number(process.env.SEED_FROM ?? 1)
  const prng = (seed: number) => { let t = seed >>> 0; return () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296 } }
  const F0 = await sharedBook(), CONVERT = !!process.env.CONVERT, planToRange = CONVERT ? (await import('../dash/src/tableize.ts') as any).convertToRange : null
  /** Lives from this seed on also have columns of every type and kind, and values as people write them; the ones before it stay the lives they were. */
  const RICH = 10_000_000, GUESSED = 180_000_000, ORDINARY = 300_000_000, { setColumnType } = await import('../dash/src/store.ts') as any, { readAs } = await import('../dash/src/cellprops.ts') as any, { readBack: reads } = await import('../dash/src/import.ts') as any, { kindPatches, gateKindWrites } = await import('../dash/src/kinds.ts') as any
  const F1 = copy(F0); F1.sheets.push({ id: 'z', name: 'People', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'n', name: 'N', type: 'text' }, { id: 'l', name: 'L', type: 'text', kind: 'link', to: 't' }, { id: 'k', name: 'K', type: 'bool' }], data: { n: { enc: 'raw', v: ['Kim', 'Bo', 'Al', 'Bo'] }, l: { enc: 'raw', v: [[1], null, [2, 3], null] }, k: { enc: 'raw', v: [true, false, null, true] } } })
  const TYPED = ['Kim', 'Al, Kim', 'Bo', 'Zed', 'x, y', '2', '001', '1,200.5', '1,234', '$7.50', '12.5%', 'yes', 'no', '2024-05-06', '1/2/2024', '2024-03-01 14:00', 5, 0.12, 1200.5, true, false]
  /** NO WINDOW SENDS WHAT ITS OWN CHECK WOULD REFUSE: every edit, every state and every file is looked at as it leaves. */
  const { validOp } = await import('../dash/src/sync/crdt.ts') as any, origin = await import('../dash/src/sync/origin.ts') as any
  let unsound = ''
  const sound = (who: any, ops: any[] | undefined, state?: any, file = false): void => {
    if (unsound) return
    const bad = (ops ?? []).find((o) => !validOp(o)); if (bad) unsound = `${who.session.actor} sends an edit that is not valid: ${JSON.stringify(bad).slice(0, 300)}`
    if (!state) return
    const n = origin.leftOut?.count ?? 0, read = origin.readState(copy(state), file)
    if (!read || (origin.leftOut?.count ?? 0) > n) unsound = `${who.session.actor} sends a state ${read ? 'with something in it that is' : 'that is'} not valid`
  }
  /** The relay's rules without its encryption and its pace: frames in order, one snapshot, replay. */
  class Room {
    seq = 0; snap: any = null; ops: Array<{ q: number; f: any }> = []; here = new Set<any>()
    connect(w: any) {
      const room = this
      const tr: any = {
        kind: 'online', open: false, first: true, onFrame: null,
        send(f: any) {
          if (!tr.open) return
          const g = copy(f); sound(w, f.ops, f.t === 'snap' ? f.state : undefined)
          if (f.t === 'ops') { room.seq++; room.ops.push({ q: room.seq, f: g }); w.session.delivered?.(f.ops) }
          else if (!['snap', 'need', 'hello', 'want', 'give'].includes(f.t)) return
          for (const o of room.here) if (o !== tr) o.box.push(copy(g))
        },
        close() { room.here.delete(tr); tr.open = false }, box: [] as any[],
      }
      w.session.addTransport((_d: string, onFrame: any) => { tr.onFrame = onFrame; return tr })
      room.here.add(tr); tr.open = true
      const seen = new Set<string>()
      if (room.snap) w.session.applySnapshot(copy(room.snap.doc), copy(room.snap.state), true)
      for (const { q, f } of room.ops) if (!room.snap || q > room.snap.q) { for (const o of f.ops) seen.add(`${o.a}:${o.s}`); tr.onFrame(copy(f)) }
      if (w.session.onRelayReady(seen, true) || room.seq === 0) room.upload(w)
      w.tr = tr
    }
    upload(w: any) { if (w.tr?.box.length) return; this.snap = { q: this.seq, ...copy(w.session.snapshot()) }; sound(w, undefined, this.snap.state); this.ops = this.ops.filter((o) => o.q > this.seq) }
  }
  const shown: string[] = []
  let unput = 0
  let bad = 0, rebuilt = 0, merged = 0
  const realRandom = Math.random, realWarn = console.warn
  const was = (DashSync as any).replay
  if (was) (DashSync as any).replay = function (...a: any[]) { rebuilt++; return was.apply(DashSync, a) }
  const mergeWas = DashSync.prototype.mergeSnapshot
  DashSync.prototype.mergeSnapshot = function (...a: any[]) { merged++; return (mergeWas as any).apply(this, a) }
  /** `tape`: what was drawn at each step, so that a life can be lived again without some of them. */
  type Tape = Record<'a' | 'b', Record<number, number[]>>
  const LAST = 1e6
  const typedLost: string[] = []; let typedLater = 0
  const unheld: string[] = [] // lives with a cell whose newest value nobody holds, which was not the same for all
  const life = (seed: number, steps: number, opts: any = {}): string | null => {
    const rnd = Math.random
    try { return life_(seed, steps, opts) } catch (e) { // (an act that throws is a fault as any other, and the next life is lived all the same)
      Math.random = rnd; const at = String((e as Error)?.stack ?? e).split('\n'); if (opts.tell || opts.say) console.log(`    seed ${seed} (STEPS=${steps}): ${at.slice(0, 4).join(' ').slice(0, 400)}`)
      return `an error: ${at[0].replace(/[“‘].*?[”’]|\d+/g, '_').slice(0, 80)}`
    }
  }
  const life_ = (seed: number, steps: number, opts: { tape?: Tape; replay?: boolean; skip?: Set<number>; say?: boolean; tell?: boolean } = {}): string | null => {
    const { tape, skip } = opts, say = opts.say ? (what: string, x: unknown, w: any): void => console.log(`  ${String(step).padStart(4)} ${w.session.actor} ${what} ${x}`) : null
    const drawn = (k: 'a' | 'b', r: () => number) => { const at: Record<number, number> = {}; return () => { const l = tape ? tape[k][step] ??= [] : null, i = at[step] = (at[step] ?? -1) + 1; return !l ? r() : i < l.length ? l[i] : opts.replay ? prng(step * 77 + i)() : (l.push(r()), l[i]) } }
    let step = -1; const rnd = drawn('a', prng(seed * 7919)), pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]
    Math.random = drawn('b', prng(seed * 104729)) // the sessions' own names, so that a seed is one life
    const merges = merged
    const room = new Room(); let block = 1
    const start = copy(seed >= RICH ? F1 : F0); start.docId = `r${seed}`
    // (from here on dash has guessed some of the types, and they are changed as the menu does it)
    if (seed >= GUESSED) for (const t of start.sheets) if (t.kind === 'table') for (const c of t.columns) if (!c.kind && (seed + c.id.charCodeAt(0)) % 3) c.seen = c.type
    // (and from here on every workbook has some of what an ordinary one has)
    if (seed >= ORDINARY) { const has = ordinary(start, prng(seed * 31)); if (say || opts.tell) console.log(`    starts with ${has.join(', ')}`) }
    const files: any[] = [start], wins: any[] = []
    // (whose file it is: everybody who has written in it, one after the other)
    const whose = new WeakMap<object, Array<[string, number, Set<unknown>]>>(), CUT = Number(process.env.CUT ?? 0), keep = (w: any): any => { if (CUT) w.noRoom = rnd() < CUT; const f = w.file(); whose.set(f, [[w.session.actor, w.session.state.vv[w.session.actor] ?? 0, typed.deletedNow(w)], ...w.whose]); return f }
    const open = (f: any) => { const w: any = new Win(copy(f)); w.whose = whose.get(f) ?? []; w.was = w.whose.map(([a]: any) => a); if (f.collab?.sync) sound(w, f.collab.sync.log, f.collab.sync, true); typed.watch(w); w.rid = 1000 * ++block; w.n = 0; wins.push(w); if (say) { say('open', files.indexOf(f), w); for (const [o, n] of [[w, 'commit'], [w.store, 'undo'], [w.store, 'redo'], [w, 'file'], [w, 'leave']] as any) { const was = o[n].bind(o); o[n] = (...x: any[]) => { say(n, n === 'file' ? files.length : JSON.stringify(x[0] ?? '').slice(0, 300), w); return was(...x) } } } return w }
    const pump = (w: any, n = 1e9) => { if (w.tr?.box.length) say?.('reads', w.tr.box.slice(0, n).map((f: any) => f.t + (f.ops ? `(${f.ops.map((o: any) => `${o.op} ${o.a}:${o.s}`).join(', ')})` : '')).join(' '), w); while (w.tr?.box.length && n--) w.tr.onFrame(w.tr.box.shift()) }
    // (VERS, or 0.05 in the seeds from 300,000,000 on: an earlier version is put back now and then, for everybody, and undone: about.ts, recovery.ts `versionForAll`)
    const VERS = Number(process.env.VERS ?? ((seed >= 300e6 && seed < 400e6) || (seed >= 95e9 && seed < 99e9) ? 0.05 : 0)), version = (w: any): boolean => { const x = rnd(); w.kept ??= []; if (x < VERS) { w.kept.push(copy(w.doc)); return false } if (x < 1.4 * VERS && w.unput) { const f = w.unput; w.unput = null; typed.putBack(w, () => f(), true); return true }
      if (x < 2.2 * VERS && w.kept.length) { const v = pick(w.kept as any[]), ops = w.session.planVersion({ ...copy(v), collab: copy(w.doc.collab), docId: w.doc.docId }); if (say) say('puts back a version', ops ? ops.map((o: any) => o.op).join() : 'none', w); if (ops?.length) typed.putBack(w, () => { w.unput = w.session.restore(copy(ops), { at: 1 }) }); else if (!ops) unput++; return true } return false }
    const edit = (w: any) => {
      if (VERS && version(w)) return
      const d = w.doc, t = pick(d.sheets.filter((s: any) => s.kind === 'table') as any[]), g = pick(d.sheets.filter((s: any) => s.kind === 'canvas') as any[])
      const flat = t ? t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, i) => a + i)) : []
      if (seed >= RICH && t && t.columns.length && rnd() < 0.35) {
        const c = pick(t.columns as any[]), j = rnd(), others = d.sheets.filter((s: any) => s.kind === 'table' && s.id !== t.id)
        // (what cannot be read as the new type is refused, as in the app)
        const made = (l: any): void => { try { if (l.length) w.store.commit(l) } catch { /* refused */ } }
        if (j < 0.25 && seed >= GUESSED) return c.kind || c.formula ? undefined : void setColumnType(w.store, t.id, c.id, pick(['text', 'number', 'money', 'percent', 'date', 'bool', 'enum']), () => {}, readAs)
        if (j < 0.25) return c.kind || c.formula ? undefined : made([{ op: 'setColumn', sheet: t.id, col: c.id, patch: { type: pick(['text', 'number', 'money', 'percent', 'date', 'bool', 'enum']) } }])
        if (j < 0.5) { const kind = c.kind ? null : pick(['link', 'link', 'multi']); return c.inverseOf || c.formula || (kind === 'link' && !others.length) ? undefined : made(kindPatches(d, t, c, kind, { to: kind === 'link' ? (pick(others) as any).id : undefined })) }
        if (flat.length) return made(gateKindWrites(d, [{ op: 'setCells', sheet: t.id, col: c.id, rids: [pick(flat)], v: [pick(TYPED)] }]))
      }
      const k = rnd(), v = `${w.session.actor.slice(0, 2)}${++w.n}`, live = t ? t.columns.filter((c: any) => t.data[c.id]) : []
      if (k < 0.1) return w.store.undo()
      if (k < 0.13) return w.store.redo()
      if (k < 0.4 && g) return w.commit({ op: 'setCanvasCells', sheet: g.id, cells: { [`${pick(['A', 'B', 'C'])}${1 + Math.floor(rnd() * 3)}`]: rnd() < 0.2 ? null : rnd() < 0.3 ? { v, bold: true } : { v } } })
      if (k < 0.44) return w.commit({ op: 'setTitle', title: v })
      if (!d.sheets.length) return w.commit({ op: 'setSheet', id: `s${v}`, sheet: { id: `s${v}`, name: v, kind: 'canvas', cells: {} } })
      if (k < 0.455) { const s = pick(d.sheets as any[]), c = pick(s.comments ?? []) as any, id = c && rnd() < 0.6 ? c.id : `n${v}`; return w.commit({ op: 'setComment', sheet: s.id, id, comment: rnd() < 0.2 ? undefined : { ...(c?.id === id ? copy(c) : { id, by: 'x', at: '2026-01-01T00:00:00.000Z' }), text: v } }) }
      if (k < 0.47) { const id = `s${v}`; return w.commit({ op: 'setSheet', id, at: Math.floor(rnd() * (d.sheets.length + 1)), sheet: { id, name: id, kind: 'canvas', cells: { A1: { v } } } }) }
      if (k < 0.49 && d.sheets.length > 1) return w.commit({ op: 'setSheet', id: pick(d.sheets as any[]).id })
      if (CONVERT && t && k < 0.505) { const m = planToRange?.(d, t.id); return m?.ok && w.commit(m.patches) }
      if (k < 0.52) { const o = d.sheets.map((s: any) => s.id); o.unshift(o.pop()); return w.commit({ op: 'reorderSheets', order: o }) }
      if (!t) return
      if (k < 0.66 && live.length && flat.length) return w.commit({ op: 'setCells', sheet: t.id, col: pick(live as any[]).id, rids: [pick(flat)], v: [rnd() < 0.15 ? null : v] })
      if (k < 0.76) { const at = Math.floor(rnd() * (flat.length + 1)); return w.commit({ op: 'insertRows', sheet: t.id, rids: [++w.rid], at: [at], values: live.length ? { [(pick(live as any[]) as any).id]: [v] } : {} }) }
      if (k < 0.83 && flat.length) return w.commit({ op: 'deleteRows', sheet: t.id, rids: [pick(flat)] })
      if (k < 0.89) { const id = `c${v}`; return w.commit({ op: 'addColumn', sheet: t.id, at: Math.floor(rnd() * (t.columns.length + 1)), column: { id, name: id, type: 'text' }, data: { enc: 'raw', v: flat.map(() => (rnd() < 0.5 ? v : null)) } }) }
      if (k < 0.92 && t.columns.length > 1) return w.commit({ op: 'removeColumn', sheet: t.id, col: pick(t.columns as any[]).id })
      if (k < 0.96 && t.columns.length > 1) { const o = t.columns.map((c: any) => c.id); const x = o.splice(Math.floor(rnd() * o.length), 1)[0]; o.splice(Math.floor(rnd() * (o.length + 1)), 0, x); return w.commit({ op: 'reorderColumns', sheet: t.id, order: o }) }
      if (k < 0.97 && live.length) return w.commit({ op: 'setColumn', sheet: t.id, col: (pick(live as any[]) as any).id, patch: rnd() < 0.5 ? { type: 'text' } : { name: v } })
      if (live.length && flat.length) return w.commit({ op: 'setOverrides', sheet: t.id, keys: [`${pick(live as any[]).id}:${pick(flat)}`], v: [rnd() < 0.5 ? { bold: true } : { v, why: 'w' }] })
    }
    open(start)
    ages.forget(); typed.forget(); typed.begins(start); unsound = ''
    let broke = ''
    /** a number that stands as a text among numbers, in the spelling that a change of type writes: in no sum (test-dash-number-texts.ts) */
    const asText = (w: any): string | null => { for (const t of w.doc.sheets) if (t.kind === 'table') for (const c of t.columns) if (['number', 'money', 'percent', 'bool'].includes(c.type) && c.kind !== 'link' && c.kind !== 'multi') { const d = t.data[c.id], v = (d?.enc === 'dict' ? d.dict : d?.v ?? []).find((v: any) => { if (typeof v !== 'string') return false; const x = reads(v, c.type); return typeof x === (c.type === 'bool' ? 'boolean' : 'number') && String(x) === v }); if (v !== undefined) return `${t.id} ${c.id}: ${JSON.stringify(v)} is a text in a column of the type ${c.type}` } return null }
    const look = (when: unknown, l: any[]): void => { if (!broke) for (const w of l) { const x = ages.wrong(w) ?? asText(w); if (x) { broke = x; if (opts.tell || say) console.log(`    seed ${seed} (STEPS=${steps}): at step ${when}, ${w.session.actor}, ${x}`); return } } }
    for (let i = 0; i < steps; i++) {
      step = i; if (skip?.has(i)) continue
      look(i, wins)
      const w = pick(wins), k = rnd()
      if (!w || k < 0.06) { if (wins.length < 4) open(pick(files)); continue }
      if (k < 0.62) edit(w)
      else if (k < 0.8) pump(w, 1 + Math.floor(rnd() * 3))
      else if (k < 0.86) files.push(keep(w))
      else if (k < 0.92) { if (w.tr) { pump(w); w.leave() } else { say?.('connect', '', w); room.connect(w) } }
      else if (k < 0.96) { files.push(keep(w)); typed.closes(w); w.close(); wins.splice(wins.indexOf(w), 1) } // saved, and closed
      else if (w.tr && !w.tr.box.length) { say?.('upload', '', w); room.upload(w) }
    }
    step = steps
    // everybody saves; every file there ever was is opened, and is live
    for (const w of wins) { files.push(keep(w)); typed.closes(w); w.close() }
    step++; const all = files.slice(-6).filter((_, i) => !skip?.has(LAST + i)).map((f) => open(f)); step++
    for (const w of all) room.connect(w)
    for (let i = 0; i < 6; i++) for (const w of all) pump(w)
    const late = open(start); room.connect(late); pump(late)
    for (const w of all) pump(w)
    // (a sheet that somebody has shown again and a file left out: who lacks it asks, and is sent it)
    look('end', [...all, late])
    const settleAll = (): void => { for (let i = 0; i < 6; i++) for (const w of [...all, late]) { /* (no time passes here: who misses a value asks again as it would after a while, and who gave it just now gives it again) */ if (w.session.state.wants.length) { for (const x of [...all, late]) x.session.gaveAt = 0; w.session.want(true) } if (w.session.state.lacking.length || w.session.state.gappedActors.length) { for (const x of [...all, late]) x.session.lentAt = 0; w.session.askedAt = 0; w.session.ask(true) } for (const x of [...all, late]) pump(x); for (const x of [...all, late]) (x.session as any).lendRest() } }
    settleAll()
    const see = all[0].see(), st = (w: any) => { const j = copy(w.session.state.toJSON());
      /* (Of a sheet that a window may not have all of, and says so and asks (`lacking`), only what it shows is compared: files leave out what is known of a deleted sheet, and when nobody has the whole of it any more some know more than others) */
      const part = new Set([...all, late].flatMap((x) => x.session.state.lacking)); for (const f of ['regs', 'births', 'tombs', 'gaps']) for (const n in j[f] ?? {}) if (part.has(n.split('\u001f')[1])) delete j[f][n]
      for (const [n, m] of Object.entries(j.gaps ?? {}) as any) for (const k in m) if (m[k][0] > 0) { const r = (j.regs[n] ??= {})[k]; /* (an older edit that came late: both are known, and the newer counts) */ if (!r || m[k][0] > r[0] || (m[k][0] === r[0] && m[k][1] > r[1])) j.regs[n][k] = m[k] } /* (one no newer than the insert of its row or column says nothing) */ for (const n in j.regs) { for (const k in j.regs[n]) if (j.births[n] && !(j.regs[n][k][0] > j.births[n][0] || (j.regs[n][k][0] === j.births[n][0] && j.regs[n][k][1] > j.births[n][1]))) delete j.regs[n][k]; if (!Object.keys(j.regs[n]).length) delete j.regs[n] } return JSON.stringify([Object.entries(j.vv).sort(), Object.keys(j.regs).sort(), Object.keys(j.births).sort(), Object.keys(j.tombs).sort(), w.doc.sheets.flatMap((s: any) => (s.kind === 'table' && !part.has(s.id) ? s.columns.map((c: any) => [s.id, c.id, w.session.state.pos[`c\u001f${s.id}\u001f${c.id}`]]) : []))]) }
    look('end, settled', [...all, late])
    let apart = [...all, late].findIndex((w) => w.see() !== see || st(w) !== st(all[0]))
    // (What was typed is looked at before that: nobody but this rig shows a dataset again whose deleter has saved and closed, and a file leaves out what was in it)
    // (each window looks after what its own person typed, and a file says who that was. Whose file nobody has opened again has left for good: counted apart)
    for (const w of [...all, late]) w.session.clashNow?.()
    typed.returned = (actor, n, x) => [...all, late].some((w) => w.session.actor === actor || w.whose.some(([a, upTo, not]: any) => a === actor && upTo >= n && !not.has(x)))
    const lost_ = [...new Set([...all, late].flatMap((w) => typed.lost(w)))]
    // …and then all that was deleted is shown again: whoever has it, has all of it, and the others ask
    if (apart < 0) {
      const gone = [...new Set([...all, late].flatMap((w) => Object.keys(w.session.state.tombs).filter((n) => n[0] === 's' && w.session.state.hidden(n.split('\u001f')[1]))))].sort()
      if (gone.length) {
        const l = Math.max(...[...all, late].map((w) => w.session.state.lamport)) + 1, ops = gone.map((n, i) => ({ a: 'zz', s: i + 1, l: l + i, op: 'und', n }))
        for (const w of [...all, late]) w.session.applyRemote(copy(ops))
        settleAll()
        const again = all[0].see(); apart = [...all, late].findIndex((w) => w.see() !== again || st(w) !== st(all[0]))
      }
    }
    ages.renamed.clear() // (by what is so in the end)
    look('end, all shown', [...all, late]); for (const w of [...all, late]) ages.wrong(w)
    // A cell whose newest value nobody holds any more (docs/dash-release.md): everybody knows of the same value that it is missing,
    // and nobody can give it. What stands in its place is not the same for all. Such cells are set aside, and everything else has to be the same.
    if (apart >= 0) {
      const l = [...all, late], docs = l.map((w) => JSON.parse(w.see())), aside = new Set<string>(); let fault = false
      const lost = (n: string, k: string): boolean => { const g = l.map((w) => w.session.state.gaps[n]?.[k]); return g.every((r) => r && r[0] > 0 && r[0] === g[0][0] && r[1] === g[0][1]) && l.every((w) => !w.session.state.give([[n, k, g[0]]]).length) }
      for (const n of Object.keys(l[0].session.state.gaps)) for (const k of Object.keys(l[0].session.state.gaps[n])) if (n[0] === 'r' && k.startsWith('v\u001f') && lost(n, k)) {
        const [, sh, rid] = n.split('\u001f'), c = k.slice(2), was = docs.map((d) => { const t = d.sheets.find((x: any) => x.id === sh), i = t?.rids?.indexOf(Number(rid)) ?? -1; if (i < 0 || !t.data?.[c]) return undefined; const v = JSON.stringify(t.data[c][i]); t.data[c][i] = null; return v })
        // (one value that is a number for one and its text for another is not this: somebody has not read it by the column's type)
        const kinds = new Set(was).size; if (kinds > 1 && new Set(was.map((v) => (v === undefined || v === 'null' ? '' : String(JSON.parse(v))))).size === kinds) aside.add(`${sh} ${c}:${rid}`); else if (kinds > 1) fault = true
      }
      for (const at of ages.renamed) { const [sh, k] = at.split(' '), [c, rid] = k.split(':'), was = docs.map((d) => { const t = d.sheets.find((x: any) => x.id === sh), i = t?.rids?.indexOf(Number(rid)) ?? -1; if (i < 0 || !t.data?.[c]) return undefined; const v = JSON.stringify(t.data[c][i]); t.data[c][i] = null; return v }); if (new Set(was).size > 1) aside.add(`${at} (a name)`) }
      if (!fault && aside.size && docs.every((d) => JSON.stringify(d) === JSON.stringify(docs[0])) && l.every((w) => st(w) === st(l[0]))) { apart = -1; unheld.push(`${seed}: ${[...aside].join()}`) }
    }
    let how: string | null = unsound ? 'something that is not valid was sent' : broke ? 'an age without its value' : null
    if (unsound && (opts.tell || say)) console.log(`    seed ${seed} (STEPS=${steps}): ${unsound}`)
    if (apart >= 0) {
      const l = [...all, late], see = l[0].see(), o = l[apart].see(); let d = 0
      while (d < see.length && see[d] === o[d]) d++
      // (what differs, so that a life that is cut down stays the same fault)
      const parts = (w: any): any => { const { sheets, ...rest } = JSON.parse(w.see()); return { rest, tabs: sheets.map((s: any) => s.id), ...Object.fromEntries(sheets.flatMap((s: any) => Object.entries(s).map(([k, v]) => [`${s.kind}${s.kind === 'table' && s.id !== 't' ? ` ${s.id}` : ''}.${k}`, v]))) } }, [p, r] = [parts(l[0]), parts(l[apart])]
      how = how ? how : see === o ? 'only what is known' : [...new Set([...Object.keys(p), ...Object.keys(r)])].filter((k) => JSON.stringify(p[k]) !== JSON.stringify(r[k])).join() || 'something'
      if (opts.tell || say) console.log(`    seed ${seed} (STEPS=${steps}, ${merged - merges} merges): window ${apart} of ${l.length} differs in ${how} @${d}\n      ${see.slice(Math.max(0, d - 80), d + 120)}\n      ${o.slice(Math.max(0, d - 80), d + 120)}`)
      if (say) for (const w of l) console.log('   ', w.session.actor, st(w).replace(/\\u001f/g, '~').slice(0, 900))
    }
    { const shownAgain = [...all, late].some((w) => typed.lost(w).some((x) => !lost_.includes(x))); if (shownAgain) typedLater++; if (lost_.length) { typedLost.push(`${seed} (${steps}): ${lost_.join('; ')}`); if (process.env.TYPED && lost_.some((x) => !/^\[(?:who typed it has left|it stood in something deleted|a version was put back|its writer was told)/.test(x))) how ??= 'typed lost' } } // (TYPED=1: a life that loses something typed counts as one that ends apart, for `--shrink`)
    for (const w of [...all, late]) w.close()
  
    return how
  }
  // Lives that ended apart once (2026-12-28), each for a reason of its own: the rows above have those by themselves.
  const ONCE: Array<[number, number]> = [[96020784594, 140], [98000613904, 140], [97794711602, 140], [96028703967, 70], /* (…with versions put back) */ [1465, 70], [3902, 70], [7687, 70], [7702, 70], [12979, 70], [15463, 70], [205343, 70], [100516, 140], [105417, 140], [108760, 140], [112261, 140], [301132, 140], [301374, 140], [310266, 140], [1016077, 70], [1115502, 70], [1203225, 140], [1320058, 140], [1324644, 140], [2006213, 70], [2104852, 70], [2208313, 140], [9104097, 140], [9104215, 140],
    [10000068, 70], [10001009, 70], [10001094, 70], [10002025, 70], [10010129, 70], [10012046, 140], [10022091, 140], [10042189, 140], [10044087, 140], [10063143, 140],
    [20130003, 140], [20230548, 140], [20040071, 140], [20490242, 140], [20050378, 140], [20050576, 140], [20521155, 140], [20580048, 140], [20581138, 140], [20150290, 70], [20511214, 140], [20141212, 140],
    [30331724, 70], [30152451, 70], [30361321, 70],
    [40371086, 140], [40410695, 140], [40460918, 140], [40510986, 70], [40581201, 140], [40090198, 70], [40400006, 140],
    [60011027, 140], [60011295, 140], [60030009, 140], [60030462, 140], [60031099, 140], [60031339, 140], [64020636, 70], [64040259, 70], [64031777, 140], [80060182, 70], [90070735, 140], [110171157, 140], [140091471, 70]]
  if (process.argv.includes('--shrink')) {
    const tape: Tape = { a: {}, b: {} }, how = life(ONLY, STEPS, { tape, tell: true })
    const still = (skip: Set<number>): boolean => { try { return life(ONLY, STEPS, { tape, replay: true, skip }) === how } catch { return false } }
    if (!how || !still(new Set())) { console.log(how ? 'lived again it ends otherwise' : 'it does not end apart'); process.exit(1) }
    let skip = new Set<number>()
    const units = [...Array(STEPS).keys(), ...[0, 1, 2, 3, 4, 5].map((i) => LAST + i)]
    for (let n = 32; n; n >>= 1) for (let go = true; go;) {
      go = false
      const left = units.filter((u) => !skip.has(u))
      for (let i = left.length - n; i > -n; i -= n) { const t = new Set([...skip, ...left.slice(Math.max(0, i), i + n)]); if (t.size > skip.size && still(t)) { skip = t; go = n === 1 } }
    }
    console.log(`\n${units.length - skip.size} of ${units.length} steps are needed:`)
    life(ONLY, STEPS, { tape, replay: true, skip, say: true })
    process.exit(0)
  }
  if (!ONLY) { const again = ONCE.filter(([seed, steps]) => life(seed, steps, { tell: true })); ok(!again.length, `${ONCE.length} lives that ended apart once end the same${again.length ? ` (NOT ${again.join(' ')})` : ''}`); rebuilt = merged = 0; typedLost.length = typedLater = 0 }
  // (…and a fifth as many with versions put back among the acts)
  const seeds = Array.from({ length: ONLY ? 1 : SEEDS }, (_, i) => FROM + i); if (FROM === 1 && !ONLY) seeds.push(...Array.from({ length: Math.ceil(SEEDS / 5) }, (_, i) => 300_000_001 + i))
  for (const seed of seeds) { const how = life(seed, STEPS, { tell: bad < 20 }); if (how) { bad++; if (how !== 'only what is known') shown.push(`${seed}: ${how}`) } }
  Math.random = realRandom; console.warn = realWarn
  console.log(`TYPED LOST in ${typedLost.length} of ${seeds.length}; and in ${typedLater} once this rig had shown every deleted dataset again`); for (const x of typedLost) console.log('   ', x.slice(0, 900))
  // (Two limits are left, docs/dash-release.md: nobody has opened its writer's file again; or it stood in something that was deleted when its writer closed. Nothing else may be lost without a word, not once.)
  { const of = (what: string): string[] => typedLost.filter((x) => (x.match(/\[[^\]]*\] \S+ \S+: /g) ?? []).some((y) => y.startsWith(what))), other = typedLost.filter((x) => (x.match(/\[[^\]]*\] \S+ \S+: /g) ?? []).some((y) => !/^\[(?:who typed it has left for good|it stood in something deleted when its writer closed|a version was put back, and its writer heard of that by a state alone|its writer was told that somebody else wrote there too)\]/.test(y)))
    const shut = of('[it stood in something deleted'); ok(ONLY > 0 || !other.length, `what was typed last stands: ${other.length} of ${seeds.length} lives lose something in another way than the two that are known${other.length ? ` (${other.slice(0, 5).map((x) => x.slice(0, 200)).join(' | ')})` : ''}`); console.log(`        (${of('[its writer was told').length} of which its writer was told that somebody else wrote there too)`); console.log(`        (${of('[a version was put back').length} because a version was put back, and its writer heard of that by a state alone: known, docs/dash-collab.md)`); console.log(`        (${shut.length} because it stood in something deleted when its writer closed: the limit that is known)`) }
  ok(bad === 0, `${seeds.length} random lives: every copy that was ever saved ends the same (${bad} did not${bad ? `, ${shown.length} of them in what is shown: ${shown.slice(0, 20).join('; ')}` : ''}; ${merged} state merges)`)
  console.log(`        ${unheld.length} of them with a cell whose newest value nobody has any more, or with the old and the new name of a record that was deleted for a while${unheld.length ? ` (${unheld.join('; ')})` : ''}: known, and counted apart (docs/dash-release.md)`)
  ok(ONLY > 0 || rebuilt > SEEDS, `control: copies did come back to rooms that had moved on (${rebuilt} times)`)
}
void RoomSocket; void online
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
