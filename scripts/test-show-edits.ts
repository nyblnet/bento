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
import { Client, settle, sharedDoc, textEl, until } from './lib/live-room.ts'
const { OnlineTransport, mintInvite, mintRoomKey } = await import('../kernel/src/sync/online.ts') as any
const { Store } = await import('../slides/src/store.ts') as any
const { SyncSession } = await import('../slides/src/sync/session.ts') as any
const { projectDoc, projectOp, carriesHidden } = await import('../slides/src/audience.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const slide = (id: string, ...elements: any[]) => ({ id, background: '#fff', transition: 'fade', notes: '', elements })
const see = (d: any) => JSON.stringify({ t: d.title, s: d.slides.map((s: any) => [s.id, s.background, s.elements.map((e: any) => [e.id, e.x, e.html])]) })

/** An audience copy, from the handout `file`, as online.ts joinFromDoc wires it. */
function watch(file: any) {
  const store = new Store(JSON.parse(JSON.stringify(file))), s = new SyncSession(store), c = file.collab
  const tr = s.addTransport((docId: string, onFrame: any) => new OnlineTransport(c.room, c.key, docId, onFrame, {
    onSnap() {}, getSnapshot: () => s.snapshot(), onOpen() {}, onReady: () => false,
    onShowOps: (o: any) => s.applyShowOps(o), onShowSnap: (d: any, st: any) => s.applyShowSnap(d, st),
  }, { kind: 'chain', owner: c.owner, invite: c.invite, docId }))
  return { get doc() { return store.doc }, leave: () => s.removeTransport(tr) }
}
async function room() {
  const doc = await sharedDoc()
  doc.title = 'Deck'; doc.slides = [slide('s1', textEl('e1', 'one two three'), textEl('e2', 'x')), slide('s2', textEl('e3', 'y')), slide('s3')]
  const ticket = { invite: { ...await mintInvite(doc.collab.ownerPriv, 'audience'), role: 'audience' }, key: mintRoomKey() }
  const c = new Client(doc) as any, co = new Client(doc) as any
  c.join(); co.join(); await until(() => c.tr.writeTicket && co.tr.writeTicket, 3000); await settle(60)
  /** every op the audience is sent */
  const sent: any[] = [], was = c.tr.sendAud.bind(c.tr)
  c.tr.sendAud = (ops: any[]) => { sent.push(...JSON.parse(JSON.stringify(ops))); return was(ops) }
  const hand = () => { const d = projectDoc(c.doc, ticket).doc; d.docId = doc.docId; return d }
  const start = () => c.session.startShow({ showKey: ticket.key, projectOp, snapshot: () => ({ doc: projectDoc(c.doc, ticket).doc }) })
  const edit = async (who: any, f: (d: any) => void) => { who.edit(f); who.session.flush(); await settle(60) }
  return { c, co, sent, hand, start, edit, leave: () => { c.leave(); co.leave() } }
}
const same = (a: any, r: any) => see(a.doc) === see(r.c.doc)

console.log('\nafter earlier edits')
{
  const r = await room()
  await r.edit(r.c, (d) => { d.slides[1].background = '#abc' })
  await r.start(); const a = watch(r.hand()); await settle(120)
  await r.edit(r.c, (d) => { d.slides[0].elements[1].x = 40 })
  ok(same(a, r), 'the presenter edited the deck before the show: an edit during it arrives')
  await r.edit(r.co, (d) => { d.slides[0].elements[1].x = 41 }); await settle(40)
  ok(same(a, r), 'and so does a co-editor\'s, who had edited nothing')
  a.leave(); r.leave()
}
{
  const r = await room(), a = r.hand()
  await r.edit(r.c, (d) => { d.title = 'Deck 2'; d.slides[0].elements[0].html = 'one 2 three' })
  await r.edit(r.co, (d) => { d.slides[1].elements[0].x = 7 })
  await r.edit(r.c, (d) => { d.slides.splice(2, 1); d.slides.reverse() })
  await r.start(); const old = watch(a); await settle(120)
  ok(same(old, r), 'a handout from before those edits: text, title, order and a deleted slide are the deck\'s')
  await r.edit(r.c, (d) => { d.slides[1].elements[0].html = 'one 2 three four' })
  ok(same(old, r), 'a text already edited before the show is edited again')
  await r.edit(r.co, (d) => { d.slides[1].elements[0].html = 'zero ' + d.slides[1].elements[0].html }); await settle(40)
  ok(same(old, r), 'and by the co-editor')
  // both at once, in one text
  r.c.edit((d: any) => { d.slides[1].elements[0].html += ' end' }); r.co.edit((d: any) => { d.slides[1].elements[0].html = 'start ' + d.slides[1].elements[0].html })
  r.c.session.flush(); r.co.session.flush(); await settle(160)
  ok(same(old, r) && r.c.doc.slides[1].elements[0].html === 'start zero one 2 three four end', 'both type in one text at once: the audience has both')
  old.leave(); r.leave()
}

console.log('\nwhat is kept back')
{
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(120)
  r.sent.length = 0
  await r.edit(r.c, (d) => { d.slides[0].notes = 'SECRET notes' }); await r.edit(r.co, (d) => { d.slides[1].notes = 'SECRET too'; d.slides[1].comments = [{ id: 'c', text: 'SECRET' }] }); await settle(40)
  const hidden = r.sent.length
  await r.edit(r.c, (d) => { d.slides[0].background = '#123' })
  ok(hidden === 0 && same(a, r), `notes and comments send nothing (${hidden} ops), and the next edit still arrives`)
  await r.edit(r.co, (d) => { d.slides.push({ ...slide('s9', textEl('e9', 'n')), notes: 'SECRET nine' }) }); await settle(40)
  ok(same(a, r) && !JSON.stringify([r.sent, a.doc]).includes('SECRET') && !carriesHidden(a.doc).length, 'a co-editor\'s new slide arrives without its notes')
  const n = r.sent.map((o) => o.s), who = new Set(r.sent.map((o) => o.a))
  ok(n.every((s, i) => s === i + 1) && who.size === 1 && !who.has(r.c.session.actor) && !who.has(r.co.session.actor), `the edits are numbered 1 to ${n.length} by the show alone: not who made them, nor that any were left out`)
  a.leave(); r.leave()
}

console.log('\nduring the show')
{
  const r = await room(); await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'one' })
  await r.start(); const a = watch(r.hand()); await settle(120)
  await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'one more'; d.slides[1].elements = [] })
  r.c.store.undo(); r.c.session.flush(); await settle(60)
  ok(same(a, r) && a.doc.slides[1].elements.length === 1, 'undo')
  const late = watch(r.hand()); await settle(120)
  ok(same(late, r), 'someone who joins later')
  r.c.session.showCheckpoint(); await settle(80)
  await r.edit(r.co, (d) => { d.slides[0].elements[0].html += '!' }); await settle(40)
  await r.edit(r.c, (d) => { d.slides.splice(1, 1) })
  const last = watch(r.hand()); await settle(120)
  ok(same(a, r) && same(late, r) && same(last, r), 'after a checkpoint: for those who were there, and for someone who joins then')
  await r.c.session.endShow(); await r.start(); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'a second show' }); await settle(40)
  const next = watch(r.hand()); await settle(120)
  ok(same(next, r), 'a second show in the same session')
  for (const x of [a, late, last, next]) x.leave()
  r.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
