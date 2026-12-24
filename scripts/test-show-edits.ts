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
import { Client, local, settle, watch, sharedDoc, textEl, until } from './lib/live-room.ts'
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
  /** every op the audience is sent */
  const sent: any[] = [], was = c.tr.sendAud.bind(c.tr)
  c.tr.sendAud = (ops: any[]) => { sent.push(...JSON.parse(JSON.stringify(ops))); return was(ops) }
  const hand = () => { const d = projectDoc(c.doc, ticket).doc; d.docId = doc.docId; return d }
  const start = () => c.session.startShow({ showKey: ticket.key, projectOp, snapshot: () => ({ doc: projectDoc(c.doc, ticket).doc }) })
  const edit = async (who: any, f: (d: any) => void) => { who.edit(f); who.session.flush(); await settle(60) }
  /** the last snapshot the audience was sent */
  const snaps: any[] = [], snap = c.tr.sendAudSnap.bind(c.tr)
  c.tr.sendAudSnap = (d: any, st: any) => { snaps.push(JSON.parse(JSON.stringify({ doc: d, state: st }))); return snap(d, st) }
  return { c, co, sent, snaps, hand, start, edit, leave: () => { c.leave(); co.leave() } }
}
const same = (a: any, r: any) => see(a.doc) === see(r.c.doc)
/** the same soon: a busy machine takes its time */
const soon = (a: any, r: any, also = () => true) => until(() => same(a, r) && also(), 500)

console.log('\nafter earlier edits')
{
  const r = await room()
  await r.edit(r.c, (d) => { d.slides[1].background = '#abc' })
  await r.start(); const a = watch(r.hand()); await settle(120)
  await r.edit(r.c, (d) => { d.slides[0].elements[1].x = 40 })
  ok(await soon(a, r), 'the presenter edited the deck before the show: an edit during it arrives')
  await r.edit(r.co, (d) => { d.slides[0].elements[1].x = 41 }); await settle(40)
  ok(await soon(a, r), 'and so does a co-editor\'s, who had edited nothing')
  a.leave(); r.leave()
}
{
  const r = await room(), a = r.hand()
  await r.edit(r.c, (d) => { d.title = 'Deck 2'; d.slides[0].elements[0].html = 'one 2 three' })
  await r.edit(r.co, (d) => { d.slides[1].elements[0].x = 7 })
  await r.edit(r.c, (d) => { d.slides.splice(2, 1); d.slides.reverse() })
  await r.start(); const old = watch(a); await settle(120)
  ok(await soon(old, r), 'a handout from before those edits: text, title, order and a deleted slide are the deck\'s')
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
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(120)
  r.sent.length = 0
  await r.edit(r.c, (d) => { d.slides[0].notes = 'SECRET notes' }); await r.edit(r.co, (d) => { d.slides[1].notes = 'SECRET too'; d.slides[1].comments = [{ id: 'c', text: 'SECRET' }] }); await settle(40)
  const hidden = r.sent.length
  await r.edit(r.c, (d) => { d.slides[0].background = '#123' })
  ok(hidden === 0 && same(a, r), `notes and comments send nothing (${hidden} ops), and the next edit still arrives`)
  await r.edit(r.co, (d) => { d.slides.push({ ...slide('s9', textEl('e9', 'n')), notes: 'SECRET nine' }) }); await settle(40)
  ok(await soon(a, r) && !JSON.stringify([r.sent, a.doc]).includes('SECRET') && !carriesHidden(a.doc).length, 'a co-editor\'s new slide arrives without its notes')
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
  ok(await soon(a, r) && a.doc.slides[1].elements.length === 1, 'undo')
  const late = watch(r.hand()); await settle(120)
  ok(await soon(late, r), 'someone who joins later')
  r.c.session.showCheckpoint(); await settle(80)
  await r.edit(r.co, (d) => { d.slides[0].elements[0].html += '!' }); await settle(40)
  await r.edit(r.c, (d) => { d.slides.splice(1, 1) })
  const last = watch(r.hand()); await settle(120)
  ok(await soon(a, r) && same(late, r) && same(last, r), 'after a checkpoint: for those who were there, and for someone who joins then')
  await r.c.session.endShow(); await r.start(); await settle(80)
  await r.edit(r.c, (d) => { d.slides[0].elements[0].html = 'a second show' }); await settle(40)
  const next = watch(r.hand()); await settle(120)
  ok(await soon(next, r), 'a second show in the same session')
  for (const x of [a, late, last, next]) x.leave()
  r.leave()
}

console.log('\npictures')
{
  const pic = (n: number, c = 'A') => `data:image/png;base64,${c.repeat(n)}`
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(120)
  await r.edit(r.c, (d) => { d.assets = { ...d.assets, big: pic(100_000) } })
  ok(await until(() => a.doc.assets?.big?.length > 100_000, 600), 'one too large to go with the edits is sent')
  await r.edit(r.c, (d) => { for (let i = 0; i < 8; i++) d.assets['p' + i] = pic(60_000, 'BCDEFGHI'[i]) })
  const late = watch(r.hand()); await r.edit(r.c, (d) => { d.title = 'after' })
  ok(await until(() => [a, late].every((x) => x.doc.assets?.p7 && x.doc.title === 'after'), 700), 'and many at once, which are more than the relay keeps: someone can still join')
  // 600 KB in small edits, for the relay to run out of room by itself
  r.c.tr.sendAud(Array.from({ length: 5 }, (_, i) => ({ a: 'show-x', s: i + 1, l: 1, op: 'set', k: 'x', v: 'z'.repeat(120_000) }))); await settle(150)
  const last = watch(r.hand()); await r.edit(r.c, (d) => { d.title = 'still' })
  ok(await until(() => last.doc.title === 'still' && a.doc.title === 'still', 700), 'the relay says it is full: it gets a new snapshot, and lets people in')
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

console.log('\nan audience copy in the presenter\'s own browser')
{
  const { SYNC_V } = await import('../kernel/src/sync/crdt.ts') as any
  local.tabs = true
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(120)
  await r.edit(r.c, (d) => { d.slides.push({ ...slide('s9', textEl('e9', 'n')), notes: 'MY NOTES' }) }); await settle(60)
  r.c.session.hello(); r.co.session.hello(); await settle(120)
  const notes = (x: any) => x.doc.slides.at(-1).notes
  ok(notes(r.c) === 'MY NOTES' && notes(r.co) === 'MY NOTES' && await soon(a, r) && !a.doc.slides.at(-1).notes, 'it follows the show, and hands nothing back: the notes stay')
  // slides up to 1.3.2 does hand on what it was sent
  r.c.session.showCheckpoint(); await settle(40)
  for (const x of [r.c, r.co]) {
    x.session.onFrame({ t: 'ops', a: 'old', ops: r.sent, pv: SYNC_V })
    x.session.onFrame({ t: 'snap', a: 'old', ...r.snaps.at(-1), pv: SYNC_V })
  }
  await settle(80)
  ok(notes(r.c) === 'MY NOTES' && notes(r.co) === 'MY NOTES', 'and what an older one hands back is not taken')
  a.leave(); r.leave(); local.tabs = false
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
