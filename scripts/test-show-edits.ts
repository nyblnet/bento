#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What an audience copy holds during a live show: the presenter's deck, less what is kept back.
//
//   node --no-warnings scripts/test-show-edits.ts
//
// The audience used to be sent the room's own ops. Those are numbered per person, so
// after one earlier edit, or one the projection hides, it waited for a number that was
// never sent and took nothing more. A text edited before could not be edited for it
// again, and a handout saved before a change never got that change from the snapshot.
// Here a presenter and a co-editor in one room, and audience copies, each the real
// session and transport against the real relay code (lib/live-room.ts). After each kind
// of edit the audience's deck must be the presenter's, and what was sent is read.
import { Client, settle, watch, sharedDoc, textEl, until } from './lib/live-room.ts'
const { mintInvite, mintRoomKey } = await import('../kernel/src/sync/online.ts') as any
const { projectDoc, projectOp, carriesHidden } = await import('../slides/src/audience.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const slide = (id: string, ...elements: any[]) => ({ id, background: '#fff', transition: 'fade', notes: '', elements })
const see = (d: any) => JSON.stringify({ t: d.title, s: d.slides.map((s: any) => [s.id, s.background, s.elements.map((e: any) => [e.id, e.x, e.html])]) })

async function room() {
  const doc = await sharedDoc()
  doc.title = 'Deck'; doc.slides = [slide('s1', textEl('e1', 'one two three'), textEl('e2', 'x')), slide('s2', textEl('e3', 'y')), slide('s3')]
  const ticket = { invite: { ...await mintInvite(doc.collab.ownerPriv, 'audience'), role: 'audience' }, key: mintRoomKey() }
  const c = new Client(doc) as any, co = new Client(doc) as any
  c.join(); co.join(); await until(() => c.tr.writeTicket && co.tr.writeTicket, 3000); await settle(60)
  /** what the audience is sent: `sent` for this build, `old` for slides up to 1.3.2 */
  const sent: any[] = [], old: any[] = [], was = c.tr.sendAud.bind(c.tr)
  c.tr.sendAud = (ops: any[], view: any) => { old.push(...JSON.parse(JSON.stringify(ops))); sent.push(...JSON.parse(JSON.stringify(view ?? []))); return was(ops, view) }
  const hand = () => { const d = projectDoc(c.doc, ticket).doc; d.docId = doc.docId; return d }
  const start = () => c.session.startShow({ showKey: ticket.key, projectOp, snapshot: () => ({ doc: projectDoc(c.doc, ticket).doc }) })
  const edit = async (who: any, f: (d: any) => void) => { who.edit(f); who.session.flush(); await settle(60) }
  /** the last snapshot the audience was sent */
  const snaps: any[] = [], snap = c.tr.sendAudSnap.bind(c.tr)
  c.tr.sendAudSnap = (d: any, st: any) => { snaps.push(JSON.parse(JSON.stringify({ doc: d, state: st }))); return snap(d, st) }
  return { c, co, sent, old, snaps, hand, start, edit, leave: () => { c.leave(); co.leave() } }
}
const same = (a: any, r: any) => see(a.doc) === see(r.c.doc)
/** the same soon: a busy machine takes its time */
const soon = (a: any, r: any, also = () => true) => until(() => same(a, r) && also(), 500)

console.log('\nafter earlier edits')
{
  const r = await room()
  await r.edit(r.c, (d) => { d.slides[1].background = '#abc' })
  await r.start(); const a = watch(r.hand()); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[1].x = 40 })
  ok(await soon(a, r), 'the presenter edited the deck before the show: an edit during it arrives')
  await r.edit(r.co, (d) => { d.slides[0].elements[1].x = 41 }); await settle(40)
  ok(await soon(a, r), 'and so does a co-editor\'s, who had edited nothing')
  a.leave(); r.leave()
}
{
  const r = await room(); await r.edit(r.c, (d) => { d.layouts = [slide('L1')] })
  const a = r.hand()
  await r.edit(r.c, (d) => { d.title = 'Deck 2'; d.slides[0].elements[0].html = 'one 2 three' })
  await r.edit(r.co, (d) => { d.slides[1].elements[0].x = 7 })
  await r.edit(r.c, (d) => { d.slides.splice(2, 1); d.slides.reverse(); delete d.layouts })
  await r.start(); const old = watch(a); await settle(80)
  ok(await soon(old, r) && !old.doc.layouts, 'a handout from before those edits: text, title, order and what was deleted are the deck\'s')
  await r.edit(r.c, (d) => { d.slides[1].elements[0].html = 'one 2 three four' })
  ok(await soon(old, r), 'a text already edited before the show is edited again')
  await r.edit(r.co, (d) => { d.slides[1].elements[0].html = 'zero ' + d.slides[1].elements[0].html }); await settle(40)
  ok(await soon(old, r), 'and by the co-editor')
  // both at once, in one text
  r.c.edit((d: any) => { d.slides[1].elements[0].html += ' end' }); r.co.edit((d: any) => { d.slides[1].elements[0].html = 'start ' + d.slides[1].elements[0].html })
  r.c.session.flush(); r.co.session.flush(); await settle(160)
  ok(await soon(old, r) && r.c.doc.slides[1].elements[0].html === 'start zero one 2 three four end', 'both type in one text at once: the audience has both')
  old.leave(); r.leave()
}

console.log('\nwhat is kept back')
{
  // edits that wait for something the presenter's copy does not have are sent to the room again, never to the show
  const r = await room(), l = 50, none = 's9\u001fnever'
  r.c.session.applyRemote([{ a: 'far', s: 1, l, op: 'set', sl: 's9', k: 'notes', v: 'WAITnotes' }, { a: 'far', s: 2, l: l + 1, op: 'set', sl: 's9', el: none, k: 'alt', v: 'WAITalt' }, { a: 'far', s: 3, l: l + 2, op: 'txt', el: none, sd: [1, 'hztntfp'], base: '', ins: [{ at: '^', toks: [...'WAITtext'] }] }, { a: 'gap', s: 5, l, op: 'set', sl: 's1', k: 'notes', v: 'WAITgap' }])
  await r.start(); const a = watch(r.hand()); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[1].x = 44 }); await r.c.session.showSnapshot(); await settle(120)
  const has = (v: any) => /WAIT|"W","A","I","T"/.test(JSON.stringify(v))
  ok(has(r.c.session.unplaced()) && r.snaps.length > 0 && !has(r.snaps) && !has(r.sent) && !has(r.old) && !has(a.doc) && !has(r.hand()), `edits that wait in the presenter's copy are in nothing the audience gets (${r.snaps.length} snapshots)`)
  a.leave(); r.leave()
}
{
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(80)
  r.sent.length = 0
  await r.edit(r.c, (d) => { d.slides[0].notes = 'SECRET notes' }); await r.edit(r.co, (d) => { d.slides[1].notes = 'SECRET too'; d.slides[1].comments = [{ id: 'c', text: 'SECRET' }] }); await settle(40)
  const hidden = r.sent.length
  await r.edit(r.c, (d) => { d.slides[0].background = '#123' })
  ok(hidden === 0 && same(a, r), `notes and comments send nothing (${hidden} ops), and the next edit still arrives`)
  await r.edit(r.co, (d) => { d.slides.push({ ...slide('s9', textEl('e9', 'n')), notes: 'SECRET nine' }) }); await settle(40)
  ok(await soon(a, r) && !JSON.stringify([r.sent, r.old, r.snaps, a.doc]).includes('SECRET') && !carriesHidden(a.doc).length, 'a co-editor\'s new slide arrives without its notes')
  a.leave(); r.leave()
}

console.log('\ntwo presenters')
{
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(80)
  for (let i = 0; i < 4; i++) await r.edit(r.c, (d) => { d.title = `first ${i}` })
  // another page presents now, and a last frame of the first one is late
  const from = (ops: any[], view?: any[]) => a.session.applyShowOps(ops, view)
  const title = (v: string, s = 1) => [{ a: 'view', s, l: 0, op: 'set', k: 'title', v }]
  r.c.session.showCheckpoint(); await settle(60); from([], title('late')); from([], title('second')); const one = a.doc.title
  r.c.session.showCheckpoint(); await settle(60); from([], title('late')); from([{ a: 'old1', s: 9, l: 50, op: 'set', k: 'title', v: 'by ops' }]); const two = a.doc.title
  ok(one === 'second' && two === 'by ops', `the one who presents now is followed, and one on an older version too (${one}; ${two})`)
  a.leave(); r.leave()
}

console.log('\nduring the show')
{
  const r = await room(); await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'one' })
  await r.start(); const a = watch(r.hand()); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'one more'; d.slides[1].elements = [] })
  r.c.store.undo(); r.c.session.flush(); await settle(60)
  ok(await soon(a, r) && a.doc.slides[1].elements.length === 1, 'undo')
  const late = watch(r.hand()); await settle(80)
  ok(await soon(late, r), 'someone who joins later')
  r.c.session.showCheckpoint(); await settle(80)
  await r.edit(r.co, (d) => { d.slides[0].elements[0].html += '!' }); await settle(40)
  await r.edit(r.c, (d) => { d.slides.splice(1, 1) })
  const last = watch(r.hand()); await settle(80)
  ok(await soon(a, r) && same(late, r) && same(last, r), 'after a checkpoint: for those who were there, and for someone who joins then')
  await r.c.session.endShow(); await r.start(); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'a second show' }); await settle(40)
  const next = watch(r.hand()); await settle(80)
  ok(await soon(next, r), 'a second show in the same session')
  for (const x of [a, late, last, next]) x.leave()
  r.leave()
}

{
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'long '.repeat(15_000) })
  const slow = () => until(() => same(a, r), 4000) // a busy machine takes long over so much text
  const one = await slow(); await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'longer '.repeat(30_000) })
  ok(one && await slow(), 'a text of 75 KB, and one of 210 KB')
  a.leave(); r.leave()
}

console.log('\npictures')
{
  const pic = (n: number, c = 'A') => `data:image/png;base64,${c.repeat(n)}`
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(80)
  await r.edit(r.c, (d) => { d.assets = { ...d.assets, big: pic(100_000) } })
  ok(await until(() => a.doc.assets?.big?.length > 100_000, 600), 'one too large to go with the edits is sent')
  await r.edit(r.c, (d) => { for (let i = 0; i < 8; i++) d.assets['p' + i] = pic(60_000, 'BCDEFGHI'[i]) })
  const late = watch(r.hand()); await r.edit(r.c, (d) => { d.title = 'after' })
  ok(await until(() => [a, late].every((x) => x.doc.assets?.p7 && x.doc.title === 'after'), 700), 'and many at once, which are more than the relay keeps: someone can still join')
  // 600 KB in small edits, for the relay to run out of room by itself
  r.c.tr.sendAud(Array.from({ length: 5 }, (_, i) => ({ a: 'show-x', s: i + 1, l: 1, op: 'set', k: 'x', v: 'z'.repeat(120_000) }))); await settle(150)
  const last = watch(r.hand()); await r.edit(r.c, (d) => { d.title = 'still' })
  ok(await until(() => last.doc.title === 'still' && a.doc.title === 'still', 1500), 'the relay says it is full: it gets a new snapshot, and lets people in')
  for (const x of [a, late, last]) x.leave()
  r.leave()
}
{
  const r = await room(); await r.edit(r.c, (d) => { d.assets = { one: `data:image/png;base64,${'A'.repeat(900_000)}`, two: `data:image/png;base64,${'B'.repeat(900_000)}` } })
  const file = r.hand(); await r.edit(r.c, (d) => { d.title = 'newer than the handout' })
  await r.start(); const a = watch(file)
  ok(await soon(a, r) && a.doc.assets.one && a.doc.assets.two, 'a deck with more pictures than one frame holds: the audience still gets the deck, and keeps the pictures it has')
  a.leave(); r.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
