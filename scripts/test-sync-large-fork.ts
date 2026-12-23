#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A large document edited while it was closed reaches everyone, and does not
// fill the room.
//
//   node scripts/test-sync-large-fork.ts
//
// What was done to a file while it was away travels as a snapshot. One past the
// relay's 1,900,000-character frame was refused: nobody got it. It now goes in
// parts (kernel/src/sync/parts.ts), which the relay stores for good, so a copy
// must send only what the room lacks: every opened file counts as one that was away.
//
// Whole sessions (scripts/lib/live-room.ts), with the client's pacing and the
// relay's rate limit lifted except in the row about them. Held:
//   - it is delivered, also to someone who joins when nobody else is there, across
//     dropped connections, and while others edit;
//   - opening a file again stores nothing again; a full room is told, once;
//   - what no frame can hold is told, and arrives once it fits; nothing is told
//     when nothing is lost;
//   - a snapshot in parts merges to what the whole one does: in any order, any
//     part twice or last of all, in each shape of document.

import { Client, Relay, RoomSocket, OnlineTransport, sharedDoc, relayOf, textEl, settle, until, copy } from './lib/live-room.ts'
import { mulberry32, stable, baseDoc, randomMutation } from './lib/sync-fixtures.ts'
const lib = await import('../kernel/src/sync/parts.ts').catch(() => null) as any
const { SyncState } = await import('../slides/src/sync/crdt.ts')
const { TALK_SHAPE, SyncState: TalkState } = await import('../talk/src/sync/crdt.ts') as any
const { SyncEngine, shape, elKey, DOC_NODE } = await import('../kernel/src/sync/crdt.ts') as any

let failures = 0, checks = 0
const ok = (cond: unknown, msg: string) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
// the transport and session explain each refusal; the rows say what matters
console.warn = () => {}; console.info = () => {}

const pace = { gap: OnlineTransport.EDIT_GAP_MS, rate: OnlineTransport.EDIT_BYTES_PER_MS }
const BYTES = 'bytes'
const lift = (on: boolean) => {
  OnlineTransport.EDIT_GAP_MS = on ? 1 : pace.gap
  OnlineTransport.EDIT_BYTES_PER_MS = on ? 1e9 : pace.rate
  Relay.unlimited = on
}
lift(true)
const WAIT = 8000
const text = (n: number, s = 1) => { let x = s, o = ''; while (o.length < n) { x = (x * 48271) % 2147483647; o += x.toString(36) + ' ' } return o.slice(0, n) }
const els = (d: any) => d.slides[0].elements
const many = (n: number, each: number, tag = 'e') => Array.from({ length: n }, (_, i) => textEl(tag + i, text(each, i + 1)))
const slide = (id: string, elements: any[]) => ({ id, background: '#fff', transition: 'fade', notes: '', elements })
const same = (a: Client, b: Client, ms = WAIT) => until(() => a.body() === b.body(), ms)
const stored = (doc: any) => relayOf(doc).frames.filter((f) => f.kind === 'ops')
const told = (c: Client) => c.notices.map((n) => n.code + (n.snapshot ? '/snapshot' : '')).join() || 'nothing'
/** two live people, one element between them */
async function pair(old = false) {
  const base = await sharedDoc(old)
  const A = new Client(base).join(), B = new Client(base).join()
  await until(() => A.session.peers().length === 1 && B.session.peers().length === 1, 2000)
  A.edit((d) => { els(d).push(textEl('first', 'hello')) })
  await same(A, B)
  return { base, A, B }
}
/** the file after someone edited it with no connection */
const away = (file: any, f: (d: any) => void) => { const c = new Client(file); c.edit(f); c.session.flush(); return c.file() }
const joinedLater = async (base: any, like: Client) => { const C = new Client(base).join(); return await same(C, like) }

console.log('\na copy reopened with a lot added while it was closed')
{
  const { base, A, B } = await pair()
  const file = A.file(); A.leave()
  els(file).push(...many(200, 10_000)); file.slides.push(slide('extra', [textEl('x', 'on a new slide')]))
  B.edit((d) => { els(d)[0].html = 'hello from B' })
  await settle(200)
  const A2 = new Client(file).join(), sent: any[] = [], give = A2.tr.sendParts?.bind(A2.tr)
  if (give) A2.tr.sendParts = (make: () => any[], done: () => void) => give(() => { const p = make(); sent.push(...p.map((x: any) => x.frame)); return p }, done)
  ok(await same(A2, B) && els(B.doc).length === 201 && els(A2.doc)[0].html === 'hello from B', `2 MB of it reaches a peer, and keeps what they did meanwhile (told: ${told(A2)})`)
  ok(sent.length > 1 && !JSON.stringify(sent).includes(file.collab.ownerPriv) && sent.every((f) => !('collab' in f.doc) && !Object.keys(f.state.vv).length), `no part carries the document's keys, or claims edits it does not hold (${sent.length} parts)`)
  B.edit((d) => { if (els(d)[9]) els(d)[9].x = 9 }); A2.edit((d) => { els(d)[8].x = 8 })
  ok(await until(() => els(A2.doc)[9].x === 9 && els(B.doc)[8]?.x === 8, WAIT) && await same(A2, B), 'and both go on editing it')
  A2.leave(); B.leave(); await settle(100)
  ok(await joinedLater(base, B), 'someone who joins when nobody is there has all of it')
}
{
  // 700,000 characters, three bytes each
  const { A, B } = await pair()
  const file = A.file(); A.leave()
  els(file).push(...Array.from({ length: 70 }, (_, i) => textEl('k' + i, '漢字かな混じり文。'.repeat(1112).slice(0, 10_000))))
  const A2 = new Client(file).join()
  ok(await same(A2, B) && els(B.doc).length === 71, `size is counted in bytes, so Japanese text is not misjudged (told: ${told(A2)})`)
}
{
  // two copies of one file, both edited while closed
  const { A, B } = await pair()
  const f1 = A.file(), f2 = A.file(); A.leave()
  els(f1).push(...many(160, 10_000, 'one')); els(f2).push(...many(160, 10_000, 'two')); f2.slides[0].elements.splice(0, 1)
  const X = new Client(f1).join(), Y = new Client(f2).join()
  ok(await until(() => els(B.doc).filter((e: any) => /^(one|two)/.test(e.id)).length === 320, 15_000) && await same(X, Y, 15_000) && await same(X, B), 'two such copies at once: everyone ends with both')
}
{
  // a view-only copy has nothing the relay would store
  const { base, A } = await pair()
  const file = A.file()
  els(file).push(...many(200, 10_000)); delete file.collab.ownerPriv; file.collab.role = 'reader'
  const n0 = relayOf(base).frames.length, R = new Client(file).join()
  await until(() => R.tr.ws?.readyState === 1, 2000); await settle(500)
  const large = relayOf(base).frames.slice(n0).filter((f) => f.len > 100_000).length
  ok(!large && !R.session.forkPending, `a view-only copy sends none of it, and waits for nothing (${large} large frames)`)
}
const large = (doc: any, from = 0) => relayOf(doc).frames.slice(from).filter((f) => f.kind === 'ops' && f.len > 20_000).length
const owes = (c: Client) => c.session.forkPending
{
  // dropped again and again, while someone else edits at the front of the document
  const { base, A, B } = await pair()
  const file = A.file(); A.leave()
  els(file).push(...many(300, 10_000))
  const A2 = new Client(file).join()
  let cuts = 0
  for (const at of [3, 6, 9]) if (await until(() => large(base) >= at, WAIT)) {
    A2.cut(); cuts++
    B.edit((d) => { els(d).unshift(textEl('b' + at, text(1200, at))) }); await settle(50)
  }
  ok(await same(A2, B, 15_000) && els(B.doc).length === 304, `dropped connections on the way (${cuts}) and edits meanwhile: it still all arrives`)
  await until(() => !owes(A2), WAIT)
  ok(large(base) <= 11 + 2 * cuts, `and what the relay already has is not sent again (${large(base)} large frames for 11 parts)`)
}
{
  // gone half way: the file it saved finishes the job
  const { base, A, B } = await pair()
  const file = A.file(); A.leave(); els(file).push(...many(300, 10_000))
  const A2 = new Client(file).join()
  await until(() => large(base) >= 3, WAIT)
  const again = A2.file(), had = large(base); A2.leave(); await settle(200)
  const part = els(B.doc).length
  const A3 = new Client(again).join()
  ok(await same(A3, B, 15_000) && els(B.doc).length === 301 && part < 301, `its author leaves half way (${had} of 11 parts): opened again, the file brings the rest (${part - 1}, then 300 elements)`)
}

console.log('\na large file opened again and again')
{
  const { base, A, B } = await pair()
  const big = A.file(); A.leave(); els(big).push(...many(250, 10_000))
  let file = big, at: number[] = []
  for (let i = 0; i < 5; i++) {
    const n = stored(base).reduce((s, f) => s + f.len, 0), C = new Client(file).join()
    await until(() => C.tr.ws?.readyState === 1, 2000)
    await same(C, B); await until(() => !owes(C), WAIT); await settle(150)
    at.push(stored(base).reduce((s, f) => s + f.len, 0) - n)
    file = C.file(); C.leave(); await settle(50)
  }
  ok(at[0] > 3_000_000 && at.slice(1).every((n) => n < 5000), `the room takes it once, then nothing (${at.join(', ')} characters)`)
  file = away(file, (d) => { els(d)[4].x = 44; els(d)[0].html = 'changed while away' })
  const n = stored(base).reduce((s, f) => s + f.len, 0), D = new Client(file).join()
  ok(await same(D, B) && els(B.doc)[4].x === 44 && els(B.doc)[0].html === 'changed while away', 'two elements changed while away arrive')
  const more = stored(base).reduce((s, f) => s + f.len, 0) - n
  ok(more < 40_000, `and only they are stored (${more} characters)`)
  B.leave(); D.leave(); await settle(100)
  ok(await joinedLater(base, B), 'someone who joins when nobody is there has it all')
}
{
  // others' ordinary edits are not a reason to store it all again either
  const { base, A, B } = await pair()
  A.edit((d) => { d.slides.push(slide('big', many(200, 10_000))) }); await same(A, B)
  let file = A.file(); A.leave()
  const sizes: number[] = []
  for (let i = 0; i < 3; i++) {
    B.edit((d) => { d.slides[1].elements[i].x = 5 }); await settle(100)
    const n = stored(base).reduce((s, f) => s + f.len, 0), C = new Client(file).join()
    await same(C, B); await until(() => !owes(C), WAIT); await settle(100)
    sizes.push(stored(base).reduce((s, f) => s + f.len, 0) - n); file = C.file(); C.leave()
  }
  ok(sizes.slice(1).every((n) => n < 40_000), `with someone else editing, each opening stores what changed (${sizes.join(', ')} characters)`)
}
{
  // a room with no space left
  const { base, A, B } = await pair()
  const file = A.file(); A.leave(); els(file).push(...many(250, 10_000))
  await relayOf(base).turn(async () => { await relayOf(base).state.storage.put(BYTES, 95 * 1024 * 1024) })
  const n0 = large(base), A2 = new Client(file).join()
  await until(() => A2.notices.length > 0, WAIT); await settle(1500)
  const sent = large(base) - n0
  ok(A2.notices.length === 1 && A2.notices[0].code === 'room-full' && !A2.notices[0].permanent && sent <= 6 && owes(A2), `a full room: told once, and it stops there (${told(A2)}; ${sent} parts tried)`)
  A2.edit((d) => { d.title = 'still here' }); B.edit((d) => { d.title = 'and here' }); await settle(300)
  ok(A2.tr.ws?.readyState === 1 && els(A2.doc).length === 251, 'the session goes on, and the copy keeps everything')
  await relayOf(base).turn(async () => { await relayOf(base).state.storage.put(BYTES, 1000) })
  A2.cut()
  ok(await until(() => els(B.doc).length === 251, 15_000), 'once there is room, the next connection sends the rest')
}

{
  // a fork that fitted is refused, and by the time it is tried again it no longer fits
  const { base, A, B } = await pair(), relay = relayOf(base), wait = OnlineTransport.FORK_RETRY_MS
  const file = away(A.file(), (d) => { els(d).push(textEl('mine', 'added while away')) }); A.leave()
  let refused = 0
  relay.deny = (f) => (f.kind === 'fork' && !refused++ ? 'room-full' : null)
  OnlineTransport.FORK_RETRY_MS = 1500
  const A2 = new Client(file).join()
  await until(() => refused > 0, 2000)
  A2.edit((d) => { d.slides.push(slide('big', many(200, 10_000))) })
  await until(() => B.doc.slides[1]?.elements.length === 200, WAIT)
  const before = els(B.doc).length
  ok(await same(A2, B) && before === 1 && els(B.doc).length === 2, `refused once, and grown past a frame before its next try: it goes in parts then (${before}, then ${els(B.doc).length} elements)`)
  OnlineTransport.FORK_RETRY_MS = wait
}
{
  // one part refused for the rate again and again, on a connection that is not started over any more
  const { base, A, B } = await pair(), relay = relayOf(base), most = OnlineTransport.MAX_STALLS
  const file = A.file(); A.leave(); els(file).push(...many(100, 10_000), textEl('ja', '漢'.repeat(200_000)))
  let first = 0, refused = 0
  relay.deny = (f) => (f.kind === 'ops' && f.len > 20_000 && (first ||= f.len) === f.len && refused < 5 ? (refused++, 'rate-limited') : null)
  OnlineTransport.MAX_STALLS = 0
  const A2 = new Client(file).join()
  await until(() => refused === 5 && !A2.tr.parts.length && !A2.tr.awaitingAck.length, 15_000); await settle(200)
  const missing = 102 - els(B.doc).length
  ok(refused === 5 && missing > 0 && missing < 101 && owes(A2), `a part given up after ${refused} refusals: the others go, and it is still owed (${missing} elements missing)`)
  OnlineTransport.MAX_STALLS = most
  A2.cut()
  ok(await same(A2, B) && await until(() => !owes(A2), WAIT), 'and the next connection brings it')
}

console.log('\ntold when something is not delivered, and only then')
{
  const { base, A, B } = await pair()
  const file = away(A.file(), (d) => { els(d).push(textEl('huge', text(2_000_000)), textEl('ok', 'fits')); d.title = 'away' }); A.leave()
  const A2 = new Client(file).join()
  ok(await until(() => B.doc.title === 'away' && els(B.doc).some((e: any) => e.id === 'ok'), WAIT) && els(B.doc).length === 2, 'one element no frame can hold: the others arrive')
  A2.cut(); await until(() => A2.tr.ws?.readyState === 1, 4000); await settle(500)
  ok(A2.notices.length === 1 && A2.notices[0].permanent && A2.notices[0].snapshot && !owes(A2), `its author is told once, also after a reconnect (${told(A2)})`)
  A2.edit((d) => { els(d)[1].html = 'short' })
  ok(await same(A2, B) && els(B.doc).length === 3 && await joinedLater(base, B), 'made smaller, it arrives, also for someone who joins later')
}
{
  // a long text typed together: its history is past a frame, the text is not
  const { base, A, B } = await pair()
  A.edit((d) => { els(d)[0].html = 'he' + text(60_000) + 'llo' }); await same(A, B)
  B.edit((d) => { els(d)[0].html = els(d)[0].html.slice(0, 50_000) + 'llo' }); await same(A, B)
  const file = A.file(), hist = JSON.stringify(A.session.state.toJSON().txt).length; A.leave()
  const A2 = new Client(file).join(); await until(() => A2.tr.ws?.readyState === 1, 2000); await same(A2, B); await until(() => !owes(A2), WAIT)
  ok(hist > 1_425_000 && !A2.notices.length, `opening a file with such a text tells its author nothing (${hist} characters of history; told: ${told(A2)})`)
  A2.edit((d) => { els(d)[0].html = 'A' + els(d)[0].html }); B.edit((d) => { els(d)[0].html = els(d)[0].html + 'B' })
  ok(await until(() => /^A.*B$/s.test(els(A2.doc)[0].html), WAIT) && await same(A2, B), 'and typing in it goes on')
  const off = away(A2.file(), (d) => { els(d)[0].html = els(d)[0].html.slice(0, 40_000) }); A2.leave()
  B.edit((d) => { els(d)[0].html = 'B first, ' + els(d)[0].html }); await settle(200)
  const back = new Client(off).join()
  ok(await same(back, B) && els(B.doc)[0].html.startsWith('B first, ') && els(B.doc)[0].html.length < 40_100 && !back.notices.length, `shortened while away: it arrives, with what others typed meanwhile (told: ${told(back)})`)
  B.edit((d) => { els(d)[0].html += ' then B' }); back.edit((d) => { els(d)[0].html = 'then A ' + els(d)[0].html })
  ok(await until(() => /^then A .* then B$/s.test(els(back.doc)[0].html), WAIT) && await same(back, B) && await joinedLater(base, B), 'and both type in it again, also for someone who joins later')
}
{
  // a text that fits a frame, and its history too, but not both together
  const { A, B } = await pair()
  const img = (n: number) => `<img src="data:,${'x'.repeat(n)}">`
  const file = away(away(A.file(), (d) => { els(d).push(textEl('pic', img(728_000))) }), (d) => { els(d)[1].html += ' away' }); A.leave()
  const A2 = new Client(file).join()
  ok(await same(A2, B) && els(B.doc)[1].html.endsWith(' away') && !A2.notices.length, `a text with a picture in it, edited while away: it arrives (told: ${told(A2)})`)
  A2.edit((d) => { els(d)[0].html += img(728_000) }); await same(A2, B)
  A2.edit((d) => { els(d)[0].html += ' live' }); await same(A2, B)
  const again = new Client(A2.file()); A2.leave(); again.join(); await until(() => again.tr.ws?.readyState === 1, 2000); await until(() => !owes(again), WAIT); await settle(200)
  again.edit((d) => { els(d)[0].html = 'A' + els(d)[0].html }); B.edit((d) => { els(d)[0].html += 'B' })
  ok(!again.notices.length && await until(() => /^A.*B$/s.test(els(B.doc)[0].html), WAIT) && await same(again, B), `one typed live: opened again, nothing is told and nobody's typing is lost (told: ${told(again)})`)
}
{
  // a new long text made and edited while away, then typed in by someone else
  let kept = 0, notices = 0
  for (let i = 0; i < 4; i++) {
    const { A, B } = await pair()
    const file = away(away(A.file(), (d) => { els(d).push(textEl('long' + i, text(45_000, i + 3))) }), (d) => { els(d)[1].html += ' away' }); A.leave()
    const A2 = new Client(file).join(); await same(A2, B)
    B.edit((d) => { els(d)[1].html = 'B ' + els(d)[1].html }); await until(() => els(A2.doc)[1].html.startsWith('B '), 2000)
    A2.edit((d) => { els(d)[1].html += ' A' })
    if (await same(A2, B) && /^B .* away A$/s.test(els(B.doc)[1].html)) kept++
    notices += A2.notices.length
  }
  ok(kept === 4 && !notices, `a long text made while away: what others type in it reaches its author (${kept} of 4, ${notices} notices)`)
}
{
  // history that went in a part, and grew live past a frame
  const { A, B } = await pair()
  const file = away(away(A.file(), (d) => { els(d).push(textEl('grows', text(20_000, 5)), ...many(150, 10_000)) }), (d) => { els(d)[1].html += ' away' }); A.leave()
  const A2 = new Client(file).join(); await same(A2, B)
  A2.edit((d) => { els(d)[1].html += text(40_000, 9) }); await same(A2, B)
  const again = new Client(A2.file()); A2.leave(); again.join(); await until(() => again.tr.ws?.readyState === 1, 2000); await until(() => !owes(again), WAIT); await settle(200)
  again.edit((d) => { els(d)[1].html = 'A' + els(d)[1].html }); B.edit((d) => { els(d)[1].html += 'B' })
  ok(!again.notices.length && await until(() => /^A.*B$/s.test(els(B.doc)[1].html), WAIT) && await same(again, B), `history from a part counts as the room's: nothing told, nobody's typing lost (told: ${told(again)})`)
}
{
  // dropped mid-way on a device slow to read what the room replays
  const { base, A, B } = await pair()
  const file = A.file(); A.leave(); els(file).push(...many(300, 10_000))
  const A2 = new Client(file).join()
  await until(() => large(base) >= 3, WAIT)
  const subtle = crypto.subtle as any, real = subtle.decrypt
  Object.defineProperty(subtle, 'decrypt', { configurable: true, value: async (...x: any[]) => { const r = await real.apply(subtle, x); if (r.byteLength > 100_000) await settle(700); return r } })
  relayOf(base).deny = (f) => (f.kind === 'ops' && f.len > 100_000 ? 'storage-failed' : null)
  A2.cut(); A2.edit((d) => { d.title = 'an edit of its own' })
  await until(() => A2.tr.ws?.readyState === 1, 4000); await settle(1500)
  const owed = owes(A2)
  delete subtle.decrypt; relayOf(base).deny = null
  A2.cut()
  ok(owed && await same(A2, B, 15_000) && els(B.doc).length === 301, 'dropped half way, and an edit stored before the replay is read: the rest is still owed, and arrives')
}
{
  // built live past the point where a room is given a fresh snapshot
  const { A, B } = await pair()
  A.edit((d) => { d.slides.push(slide('big', many(240, 10_000))) }); await same(A, B)
  for (let i = 0; stored(A.doc).length < 205 && i < 1000; i++) { A.edit((d) => { els(d)[0].x = i }); A.session.flush(); await settle(10) }
  ok(await same(A, B) && stored(A.doc).length > 200 && !A.notices.length && !B.notices.length, `a large deck built live tells nobody it is too large (told: ${told(A)}, ${told(B)})`)
  A.leave(); A.join()
  ok(await until(() => A.tr.ws?.readyState === 1, 2000) && await same(A, B) && !A.notices.length, `nor does leaving and joining again (told: ${told(A)})`)
}
{
  // too large as opened, and no longer once the room has been read
  const { base, A, B } = await pair()
  A.edit((d) => { d.slides.push(slide('big', many(200, 10_000))) }); await same(A, B)
  const file = A.file(); A.leave(); els(file).push(textEl('mine', 'added while away'))
  B.edit((d) => { d.slides.splice(1, 1) }); await settle(200)
  const A2 = new Client(file).join()
  ok(await until(() => els(B.doc).some((e: any) => e.id === 'mine'), WAIT) && await same(A2, B) && await joinedLater(base, B), `someone deleted the large part meanwhile: the rest still reaches them (told: ${told(A2)})`)
}
{
  const { base, A, B } = await pair()
  relayOf(base).max = 700_000
  const file = A.file(); A.leave(); els(file).push(...many(200, 10_000))
  const A2 = new Client(file).join()
  ok(await same(A2, B) && !A2.notices.length, `a relay with a smaller limit gets the parts through too (told: ${told(A2)})`)
}

console.log('\nordinary files, and the pace')
{
  const { base, A, B } = await pair()
  const file = away(A.file(), (d) => { els(d)[0].x = 50 }); A.leave()
  const f1 = relayOf(base).frames.length, A2 = new Client(file).join()
  const good = await same(A2, B) && els(B.doc)[0].x === 50; await settle(200)
  const k = relayOf(base).frames.slice(f1).map((f) => f.kind)
  ok(good && !k.includes('ops') && k.includes('fork') && k.includes('snap'), `a small copy rejoins with one snapshot, not parts (${k.join(' ')})`)
}
{
  const { base, A, B } = await pair()
  lift(false)
  const file = A.file(); A.leave(); els(file).push(...many(160, 10_000))
  const A2 = new Client(file).join(), t = Date.now()
  let beats = 0
  const beat = setInterval(() => { A2.session.pushPresence(); beats++ }, 200)
  await same(A2, B, 15_000)
  clearInterval(beat)
  const ms = Date.now() - t, large = stored(base).filter((f) => f.len > 100_000), bytes = large.reduce((s, f) => s + f.len, 0)
  ok(els(B.doc).length === 161 && ms > bytes / pace.rate * 0.7 && !relayOf(base).refusals.length, `parts keep to the edits' pace: ${(bytes / 1e6).toFixed(1)}M in ${ms} ms, nothing refused`)
  ok(relayOf(base).frames.filter((f) => f.kind === 'other').length >= beats, `and presence goes on meanwhile (${beats} beats)`)
  lift(true)
}

console.log('\na snapshot in parts is the snapshot')
if (!lib) ok(false, 'the snapshot splitter is not here')
else {
  const plain = (e: any, doc: any) => { const j = copy(e.toJSON()); delete j.vv; delete j.lamport; const d = copy(doc); delete d.modified; return stable([j, d]) }
  const merge = (make: (a: string) => any, live: { doc: any; state: any }, list: Array<{ doc: any; state: any }>) => {
    const doc = copy(live.doc), e = make('here').constructor.fromJSON('here', copy(live.state))
    e.adopt(doc)
    for (const p of list) e.mergeSnapshot(doc, copy(p.doc), copy(p.state))
    return plain(e, doc)
  }
  /** has this document a value for that key of that node? */
  const has = (r: any, node: string, key: string) => {
    if (node === DOC_NODE) { const [m, k] = [key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)]; return r.S?.maps.has(m) || (m && typeof r.doc[m] === 'object') ? r.doc[m]?.[k] !== undefined : r.doc[key] !== undefined }
    const S = r.S ?? cutShape, find = () => { for (const p of r.doc[S.parents]) { if (p.id === node) return p; for (const c of S.children ? p[S.children] ?? [] : []) if (elKey(p.id, c.id) === node) return c } return r.state.limbo?.[node] }
    return (find() ?? r.state.stash?.[node])?.[key] !== undefined
  }
  let cutShape: any
  const shuffled = <T>(xs: T[], rnd: () => number) => { const o = [...xs, ...xs.filter(() => rnd() < 0.3)]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [o[i], o[j]] = [o[j], o[i]] } return o }
  const flat = shape('blocks', null, 'text')
  class Flat extends SyncEngine { constructor(a: string) { super(a, flat) } }
  const word = (rnd: () => number) => text(3 + Math.floor(rnd() * 30), 1 + Math.floor(rnd() * 1e6))
  const treeEdit = (P: string, C: string | null, T: string, map?: string) => (rnd: () => number, n: { i: number }, who: string) => (d: any) => {
    const ps = d[P], p = ps[Math.floor(rnd() * ps.length)], what = Math.floor(rnd() * 8), kids = C && p ? p[C] : null
    if (what === 0 || !p) ps.splice(Math.floor(rnd() * (ps.length + 1)), 0, { id: `${who}p${n.i++}`, ...(C ? { [C]: [] } : { [T]: word(rnd) }) })
    else if (what === 1 && ps.length > 2) ps.splice(ps.indexOf(p), 1)
    else if (what === 2) d.title = word(rnd)
    else if (what === 3 && map) { const k = `k${Math.floor(rnd() * 5)}`; if (d[map][k] && rnd() < 0.5) delete d[map][k]; else d[map][k] = word(rnd) }
    else if (what === 4) p.name = word(rnd)
    else { const at = kids ?? ps, x = at[Math.floor(rnd() * at.length)]; if (!x || (kids && rnd() < 0.5)) at.push({ id: `${who}c${n.i++}`, [T]: word(rnd) }); else if (rnd() < 0.2) at.splice(at.indexOf(x), 1); else x[T] = (x[T] ?? '').slice(0, 5) + word(rnd) + (x[T] ?? '').slice(5) }
  }
  const map = [...TALK_SHAPE.maps][0] as string
  const shapes: Array<[string, (a: string) => any, () => any, (rnd: () => number, n: { i: number }, who: string, r: any) => (d: any) => void]> = [
    ['slides', (a) => new SyncState(a), baseDoc, (rnd, _n, _w, r) => randomMutation(r, rnd)],
    ['talk', (a) => new TalkState(a), () => ({ docId: 'd', title: 't', channels: [{ id: 'general', name: 'g', messages: [{ id: 'm1', text: 'hi' }, { id: 'm2', text: 'yo' }] }, { id: 'c2', name: 'h', messages: [] }], [map]: {} }), treeEdit('channels', 'messages', 'text', map)],
    ['a flat document', (a) => new Flat(a), () => ({ docId: 'd', title: 't', blocks: [{ id: 'b1', text: 'one' }, { id: 'b2', text: 'two' }, { id: 'b3', text: 'three' }] }), treeEdit('blocks', null, 'text')],
  ]
  for (const [name, make, start, change] of shapes) {
    let bad = 0, runs = 0, pieces = 0, lost = 0, silent = 0
    for (let seed = 1; seed <= 60; seed++) {
      const rnd = mulberry32(seed * 7919), n = { i: 0 }
      const side = (who: string, steps: number) => {
        const doc = start(), e = make(who); e.adopt(doc); let shadow = JSON.stringify(doc); const r = { doc, state: e, actor: who, counter: 0 }
        for (let i = 0; i < steps; i++) { change(rnd, n, who, r)(doc); e.diff(JSON.parse(shadow), doc, { text: true }); shadow = JSON.stringify(doc) }
        return { doc, state: copy(e.toJSON()), S: e.S }
      }
      const X = side('away', 25), Y = side('live', 12)
      const cut = lib.splitSnapshot(X.S, copy(X.doc), copy(X.state), 400 + Math.floor(rnd() * 3000)).parts
      pieces += cut.length; runs++; cutShape = X.S
      if (merge(make, Y, [X]) !== merge(make, Y, shuffled(cut, rnd))) bad++
      // one part lost, the live copy going on meanwhile, then the lost one after all
      const gone = Math.floor(rnd() * cut.length), some = cut.filter((_: any, i: number) => i !== gone)
      if (merge(make, Y, [X, X]) !== merge(make, Y, [...shuffled(some, rnd), cut[gone]])) lost++
      // a register whose value is not in its part would read as a removal
      for (const p of cut) for (const rk of Object.keys(p.state.regs)) {
        const at = rk.indexOf(' '), node = rk.slice(0, at), key = rk.slice(at + 1)
        if (has(X, node, key) !== has(p, node, key)) silent++
      }
      if (cut.some((p: any) => Object.keys(p.state.vv).length)) silent++
    }
    ok(bad === 0, `${name}: ${runs} random copies in ${pieces} parts, shuffled and with repeats, merge as the whole does (${bad} differ)`)
    ok(lost === 0 && silent === 0, `${name}: a part that comes last of all changes nothing, and no part claims or removes what it does not hold (${lost}, ${silent})`)
  }
}

{
  let over = 0
  for (const r of Relay.rooms.values()) over += r.frames.filter((f) => f.len > 1_900_000).length
  ok(over === 0, `no frame past the relay's limit was sent in any room above (${over})`)
}
console.log(`\n${checks - failures}/${checks} checks passed`)
for (const s of [...RoomSocket.all]) s.cut()
process.exit(failures ? 1 : 0)
