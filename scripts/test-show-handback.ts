#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// An audience copy open in the same browser as an editor of the deck.
//
//   node --no-warnings scripts/test-show-handback.ts
//
// The two share a BroadcastChannel, and an audience copy up to slides 1.3.2 hands on
// what the show sent it. So it may be sent the room's own edits and a plain snapshot,
// and nothing else: whatever is not a person's edit can blank an editor's notes, make
// later edits pass it by, or spoil its file.
// An older copy is played here by today's session with 1.3.2's way of taking a show; what
// is sent is read too. Whole sessions against the real relay code (lib/live-room.ts).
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

console.log('\nan audience copy in the presenter\'s own browser')
{
  local.tabs = true
  const r = await room(); await r.start(); const a = watch(r.hand()); await settle(120)
  await r.edit(r.c, (d) => { d.slides.push({ ...slide('s9', textEl('e9', 'n')), notes: 'MY NOTES' }) }); await settle(60)
  r.c.session.hello(); r.co.session.hello(); await settle(120)
  const notes = (x: any) => x.doc.slides.at(-1).notes
  ok(notes(r.c) === 'MY NOTES' && notes(r.co) === 'MY NOTES' && await soon(a, r) && !a.doc.slides.at(-1).notes, 'it follows the show, and hands nothing back: the notes stay')
  ok(!a.session.transportKinds.includes('local'), 'it has no channel to hand anything on')
  a.leave(); r.leave(); local.tabs = false
}
for (const first of ['the editor', 'the audience copy']) {
  // Slides up to 1.3.2 on one computer: an audience copy takes the show as a room's
  // snapshot and edits, and hands both on to an editor in the same browser. Nothing in
  // it may outrank an edit, or blank what is kept back.
  const r = await room(); await r.edit(r.c, (d) => { d.slides[0].notes = 'NOTES 1'; d.slides[1].comments = [{ id: 'c', text: 'said' }] })
  await r.start()
  const old = watch(r.hand()), o = old.session; o.applyShowSnap = (d: any, st: any) => o.applySnapshot(d, st); o.applyShowOps = (ops: any) => o.applyRemote(ops)
  await settle(120)
  let e: any = null
  const editor = async () => { e = new Client(r.c.file()); e.join(); await until(() => e.tr.writeTicket, 3000); await settle(60) }
  const hand = () => { const s = o.snapshot(); e.session.applySnapshot(s.doc, s.state); e.session.applyRemote(JSON.parse(JSON.stringify(o.log))) }
  if (first === 'the editor') await editor()
  await r.edit(r.co, (d) => { d.slides[0].background = '#111'; d.slides[0].elements[0].html = 'one two'; d.slides.reverse() })
  await r.edit(r.c, (d) => { d.slides.push({ ...slide('s9', textEl('e9', 'n')), notes: 'NOTES 9' }) }); await settle(40)
  if (first !== 'the editor') await editor()
  hand(); await settle(40)
  await r.edit(r.co, (d) => { d.slides[0].background = '#222'; const s = d.slides.find((x: any) => x.id === 's1'); s.background = '#333'; s.notes = 'NOTES 2'; s.elements[0].html = 'one two three' }); await settle(60)
  hand(); await r.edit(r.c, (d) => { d.slides.at(-1).elements[0].html = 'nn' }); await settle(60)
  ok(await until(() => e.body() === r.c.body() && r.co.body() === r.c.body(), 700), `an older audience copy beside an older editor, ${first} opened first: the editor has the deck, notes and comments included`)
  const again = new Client(e.file()) as any; again.join(); await until(() => again.tr.writeTicket, 3000); await settle(80)
  ok(again.body() === r.c.body() && r.c.body() === r.co.body(), 'and so does its file, opened here')
  if (first === 'the editor') {
    const st = r.snaps[0].state, real = new Set([...r.c.session.log, ...r.co.session.log].map((o: any) => `${o.a} ${o.s} ${o.l}`))
    ok(r.old.length && r.old.every((o) => real.has(`${o.a} ${o.s} ${o.l}`)) && [st.regs, st.births, st.tombs, st.txt, st.stash, st.vv].every((m) => !Object.keys(m).length), 'all it is sent are edits that people made, and a snapshot without stamps')
    const known = new Set([r.c, r.co, e, again].map((x) => x.session.actor).concat(Object.keys(r.c.session.state.vv)))
    ok([e, r.c, r.co].every((x) => Object.keys(x.file().collab.sync.vv).every((a) => known.has(a)) && !x.session.log.some((o: any) => r.sent.some((v) => v.a === o.a))), 'nothing of the show gets into the room, or a file')
  }
  for (const x of [e, again, old]) x.leave()
  r.leave()
}

{
  // a slide the room has no stamp for: added to the file by hand, or by an assistant
  const r = await room(); await r.start()
  const old = watch(r.hand()), o = old.session; o.applyShowSnap = (d: any, st: any) => o.applySnapshot(d, st); o.applyShowOps = (ops: any) => o.applyRemote(ops)
  await settle(100)
  const f = r.c.file(); f.slides.push({ ...slide('byhand', textEl('h', 'x')), notes: 'KEEP ME' })
  const e = new Client(f) as any; e.join(); await until(() => r.c.doc.slides.some((s: any) => s.id === 'byhand'), 2000); await settle(60)
  r.c.session.showCheckpoint(); await settle(40) // it is sent the whole deck again, too
  const s1 = o.snapshot(); e.session.applySnapshot(s1.doc, s1.state); e.session.applyRemote(JSON.parse(JSON.stringify(o.log))); await settle(60)
  const notes = [e, r.c, r.co].map((x) => x.doc.slides.find((s: any) => s.id === 'byhand')?.notes)
  ok(notes.every((n) => n === 'KEEP ME'), `a slide added to the file by hand, and handed on: its notes stay (${notes.join(', ')})`)
  // that editor works offline later: its work must reach everyone
  const off = e.file(); e.leave(); await r.c.session.endShow()
  const later = new Client(off) as any; later.edit((d: any) => { d.slides[0].elements[0].html = 'offline work' }); later.session.flush()
  const back = new Client(later.file()) as any; back.join()
  ok(await until(() => [r.c, r.co].every((x) => x.doc.slides[0].elements[0].html === 'offline work'), 2000), 'and what it does offline afterwards reaches everyone')
  for (const x of [old, back]) x.leave()
  r.leave()
}

{
  // the editor has a text from the audience copy first, and types in it before it is online
  const r = await room(); await r.start()
  const old = watch(r.hand()), o = old.session; o.applyShowSnap = (d: any, st: any) => o.applySnapshot(d, st); o.applyShowOps = (ops: any) => o.applyRemote(ops)
  await settle(100)
  const e = new Client(r.c.file()) as any
  await r.edit(r.co, (d) => { d.slides[0].elements[0].html = 'one two three four' }); await settle(40)
  const s1 = o.snapshot(); e.session.applySnapshot(s1.doc, s1.state); e.session.applyRemote(JSON.parse(JSON.stringify(o.log))); await settle(40)
  e.edit((d: any) => { d.slides[0].elements[0].html = 'zero ' + d.slides[0].elements[0].html }); e.session.flush()
  e.join()
  ok(await until(() => [e, r.c, r.co].every((x) => x.doc.slides[0].elements[0].html === 'zero one two three four'), 1500), 'typing in a text it has from the audience copy first: nobody\'s typing is lost')
  for (const x of [old, e]) x.leave()
  r.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
