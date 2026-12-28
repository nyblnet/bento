#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A large edit reaches everyone in a live session, or stops at itself.
//
//   node scripts/test-sync-large.ts
//
// The relay takes 1,900,000 characters in one frame. An edit past that in ONE
// piece was refused and left a hole in its author's sequence, and peers hold
// back everything after a hole: nothing that person did next reached anyone.
//
// Whole sessions here (scripts/lib/live-room.ts): real stores, transports,
// encryption and signatures against the real relay code. The client's pacing and
// the relay's rate limit are lifted. Held:
//   - a new slide with too much on it, a long paste, a long deletion: delivered,
//     and the same as if it had gone in one piece;
//   - one value that no frame can hold: its author is told, later edits go on,
//     and it arrives once it fits;
//   - a good edit is never given up on a guess;
//   - ordinary edits send what they always sent.

import { Client, Relay, RoomSocket, OnlineTransport, local, sharedDoc, relayOf, textEl, settle, until, copy } from './lib/live-room.ts'
import { mulberry32 } from './lib/sync-fixtures.ts'
const { SyncState } = await import('../slides/src/sync/crdt.ts') as any
const { elKey } = await import('../kernel/src/sync/crdt.ts') as any

let failures = 0, checks = 0
const ok = (cond: unknown, msg: string) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
// the transport and session explain each refusal; the rows say what matters
console.warn = () => {}; console.info = () => {}

OnlineTransport.EDIT_GAP_MS = 1
OnlineTransport.EDIT_BYTES_PER_MS = 1e9
Relay.unlimited = true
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
const joinedLater = async (base: any, like: Client) => { const C = new Client(base).join(); return await same(C, like) }

console.log('\na change too large for one frame')
{
  const { base, A, B } = await pair()
  A.edit((d) => { d.slides.push(slide('big', many(200, 10_000))) })
  ok(await same(A, B), `a new slide holding 2 MB reaches a peer (told: ${told(A)})`)
  A.edit((d) => { d.title = 'next' })
  ok(await until(() => B.doc.title === 'next', WAIT), 'and so does the next edit')
  ok(await joinedLater(base, A), 'and someone who joins later has both')
  A.store.undo(); A.store.undo()
  ok(await until(() => B.doc.slides.length === 1, WAIT) && await same(A, B), 'undo takes the whole slide back, everywhere')
  A.store.redo()
  ok(await until(() => B.doc.slides[1]?.elements.length === 200, WAIT) && await same(A, B), 'and redo returns it, in order')
}
{
  const { base, A, B } = await pair()
  const long = 'he' + text(450_000) + 'llo'
  A.edit((d) => { els(d)[0].html = long })
  ok(await same(A, B), `a paste of 450,000 characters into a text reaches a peer (told: ${told(A)})`)
  B.edit((d) => { els(d)[0].html = 'B: ' + els(d)[0].html })
  A.edit((d) => { els(d)[0].html = els(d)[0].html + ' :A' })
  ok(await until(() => els(A.doc)[0].html === 'B: ' + long + ' :A', WAIT) && await same(A, B), 'and both can go on typing in it')
  A.edit((d) => { els(d)[0].html = 'B:  :A' })
  ok(await same(A, B) && els(B.doc)[0].html === 'B:  :A', 'deleting it again reaches the peer too')
  ok(await joinedLater(base, A), 'and someone who joins later has the result')
}
{
  // someone else types at the same place, and their connection drops half way
  const { base, A, B } = await pair()
  const long = text(900_000, 7)
  const n0 = stored(base).length
  A.edit((d) => { els(d)[0].html = 'he' + long + 'llo' })
  B.edit((d) => { els(d)[0].html = 'heBBBllo' })
  await until(() => stored(base).length >= n0 + 3, WAIT)
  B.cut(); B.edit((d) => { d.title = 'while away' })
  ok(await until(() => B.doc.title === A.doc.title && els(B.doc)[0].html.length === long.length + 8, WAIT) && await same(A, B), 'dropped half way through a paste, a peer still ends the same')
  ok(els(A.doc)[0].html.includes(long) && els(A.doc)[0].html.includes('BBB'), 'and the paste is in one piece, beside what they typed there')
}
{
  const { base, A, B } = await pair()
  relayOf(base).max = 1_000_000
  A.edit((d) => { d.slides.push(slide('big', many(200, 10_000))); els(d)[0].html = 'he' + text(450_000) + 'llo' })
  ok(await same(A, B) && !A.notices.length, `a relay with a smaller limit gets them through too (told: ${told(A)})`)
}
{
  // each side of the limit: nothing may fall between "fits" and "split"
  const { base, A, B } = await pair()
  let bad = 0, single = 0, split = 0
  for (let n = 1_422_000; n <= 1_425_600; n += 300) {
    const at = A.session.log.length
    A.edit((d) => { d.slides[1] = slide('edge' + n, [textEl('a', text(700_000)), textEl('b', text(n - 700_000))]) })
    A.session.flush()
    const ops = A.session.log.slice(at).filter((o: any) => o.op === 'ins').length
    if (ops === 1) single++; else split++
    if (!await same(A, B)) bad++
  }
  ok(!bad && single > 2 && split > 2 && !A.notices.length && !relayOf(base).refusals.length, `at the limit: ${single} sent whole, ${split} split, ${bad} lost, ${relayOf(base).refusals.length} refused`)
}

console.log('\na split slide is the slide')
{
  const start = () => ({ docId: 'd', title: 't', slides: [slide('s1', [textEl('x', 'one')]), slide('s2', [])] }) as any
  const plain = (d: any) => { const c = copy(d); delete c.modified; return JSON.stringify(c.slides) }
  const engine = (who: string) => { const doc = start(), e = new SyncState(who); e.adopt(doc); return { who, doc, e, was: copy(doc), ops: [] as any[], do(f: (d: any) => void) { f(doc); const ops = copy(e.diff(this.was, doc, { text: true })); this.was = copy(doc); this.ops.push(...ops); return ops } } }
  const take = (r: any, ops: any[]) => { r.e.apply(r.doc, copy(ops)); r.was = copy(r.doc) }
  const A = engine('a'), ops = A.do((d) => { d.slides.splice(1, 0, slide('big', many(200, 10_000))) })
  const inOne = engine('b'), inMany = engine('c')
  take(inMany, ops); take(inOne, [{ ...ops[0], node: copy(A.doc.slides[1]) }])
  ok(ops.length === 201 && plain(inOne.doc) === plain(inMany.doc) && plain(inMany.doc) === plain(A.doc), `a peer has the same slide as from one op (${ops.length} ops)`)
  ok(many(200, 1).every((el) => { const k = elKey('big', el.id); return inOne.e.pos[k].o === inMany.e.pos[k].o }), 'and the same order keys')

  // what others do to it while its elements are still arriving
  const acts: Array<[string, (d: any) => void, ((d: any) => void)?]> = [
    ['deletes it', (d) => { d.slides = d.slides.filter((s: any) => s.id !== 'big') }],
    ['moves it', (d) => { const i = d.slides.findIndex((s: any) => s.id === 'big'); d.slides.push(d.slides.splice(i, 1)[0]) }],
    ['reorders and edits what is there', (d) => { const e = d.slides.find((s: any) => s.id === 'big').elements; e.reverse(); if (e[0]) e[0].x = 7; e.push(textEl('new', 'n')) }],
    ['deletes it, then takes that back', (d) => { d.gone = d.slides.find((s: any) => s.id === 'big'); d.slides = d.slides.filter((s: any) => s.id !== 'big') }, (d) => { d.slides.splice(1, 0, d.gone); delete d.gone }],
  ]
  for (const [what, act, then] of acts) {
    let bad = 0, left = 0
    for (const at of [1, 2, 90, 200]) {
      const P = engine('p'), Q = engine('q'), A2 = engine('a')
      const big = A2.do((d) => { d.slides.splice(1, 0, slide('big', many(200, 10_000))) })
      take(P, big.slice(0, at))
      const strip = (f: (d: any) => void) => (d: any) => { if (keep) d.gone = keep; f(d); keep = d.gone ?? null; delete d.gone }
      let keep: any = null
      const theirs = [...P.do(strip(act)), ...(then ? P.do(strip(then)) : [])]
      take(P, big.slice(at)); take(A2, theirs)
      take(Q, big.slice(0, 50)); take(Q, theirs); take(Q, big.slice(50)); take(Q, big)
      if (plain(P.doc) !== plain(A2.doc) || plain(Q.doc) !== plain(A2.doc)) bad++
      left = A2.doc.slides.find((s: any) => s.id === 'big')?.elements.length ?? 0
    }
    ok(!bad, `a peer ${what} while it is arriving: all three agree (${left} elements at the end; ${bad} of 4 differ)`)
  }
}

console.log('\none value that no frame can hold')
const over = (c: Client) => c.session.log.filter((o: any) => JSON.stringify(o).length > 1_500_000).length
for (const how of ['', ' (refused by a relay with a smaller limit)', ' (and one that does not name the frame)']) {
  const { base, A, B } = await pair(how.includes('name'))
  const size = how ? 900_000 : 2_000_000, sizes = () => relayOf(base).frames.filter((f) => f.len > 1_000_000).length
  if (how) relayOf(base).max = 800_000
  A.edit((d) => { d.slides[0].notes = text(size) })
  ok(await until(() => A.notices.length > 0, WAIT) && A.notices[0].code === 'too-large' && A.notices[0].permanent, `its author is told${how} (${told(A)})`)
  A.edit((d) => { d.title = 'later'; els(d)[0].html = 'hello there' })
  ok(await until(() => B.doc.title === 'later' && els(B.doc)[0].html === 'hello there', WAIT), `their later edits still reach a peer${how}`)
  ok(B.doc.slides[0].notes === '' && A.doc.slides[0].notes.length === size, `only that value differs${how}`)
  const C = new Client(base).join()
  ok(await same(C, B), `someone who joins later has everything else${how}`)
  const before = sizes()
  A.cut(); await until(() => A.tr.ws?.readyState === 1, 4000); await settle(300)
  ok(before === (how ? 1 : 0) && sizes() === before && !over(A) && A.notices.length === 1, `it is not sent again after a reconnect${how} (${before}, then ${sizes()})`)
  if (how.includes('smaller')) { A.edit((d) => { d.slides[0].notes = 'short' }); ok(await same(A, B) && await same(A, C), 'shortened, it reaches everyone') }
  else { B.edit((d) => { d.slides[0].notes = 'from a peer' }); ok(await same(A, B) && A.doc.slides[0].notes === 'from a peer', `a peer's next edit of it wins everywhere${how}`) }
}
{
  const { base, A, B } = await pair()
  A.edit((d) => { els(d).push(textEl('huge', '')); els(d)[1].html = `<img src="data:,${'x'.repeat(1_600_000)}">` })
  await until(() => A.notices.length > 0, WAIT)
  A.edit((d) => { els(d)[1].x = 40 }); A.edit((d) => { d.title = 'after' })
  ok(await until(() => B.doc.title === 'after', WAIT) && els(B.doc).length === 1, 'a new element no frame can hold: peers do not have it, and have what came after')
  A.edit((d) => { els(d)[1].html = 'small now' })
  ok(await same(A, B) && els(B.doc)[1]?.html === 'small now' && await joinedLater(base, A), 'made smaller, it arrives whole, also for someone who joins later')
  B.edit((d) => { els(d)[1].html = 'small now, and edited' }); A.edit((d) => { els(d)[1].x = 41 })
  ok(await until(() => els(A.doc)[1].html === 'small now, and edited' && els(B.doc)[1].x === 41, WAIT) && await same(A, B), 'and both go on editing it')
}
{
  // an inline picture pasted into a text both have, and typing beside it
  const { A, B } = await pair()
  const img = `<img src="data:,${'x'.repeat(1_600_000)}">`
  A.edit((d) => { els(d)[0].html = 'hello' + img }); await until(() => A.notices.length > 0, WAIT)
  for (const t of [' a', ' ab', ' abc']) { A.edit((d) => { els(d)[0].html = 'hello' + img + t }); await settle(150) }
  A.edit((d) => { d.title = 'after' }); await until(() => B.doc.title === 'after', WAIT)
  ok(els(B.doc)[0].html === 'hello' && A.notices.length === 1 && !over(A) && !Object.keys(B.session.state.pending).length, `typing beside something too large: told once, and nothing half applied or left waiting at a peer (${A.notices.length} notices)`)
  A.edit((d) => { els(d)[0].html = 'hello abc' })
  ok(await same(A, B), 'taken out again, the text arrives')
}
{
  // a large text nobody has edited together yet: its first op also carries the text as it was
  const { A, B } = await pair(), was = '漢字かな混じり文。'.repeat(44_000)
  A.edit((d) => { els(d).push({ ...textEl('ja', ''), html: was }) }); await same(A, B)
  A.edit((d) => { els(d)[1].html = was + '追記'.repeat(50_000) })
  ok(await same(A, B) && !A.notices.length && !Object.keys(B.session.state.pending).length, `a paste into a text of 1.2 MB: all of it arrives (told: ${told(A)})`)
}

{
  // changed again before the refusal came
  const { base, A, B } = await pair()
  const offline = async (...steps: Array<(d: any) => void>) => { A.leave(); for (const f of steps) { A.edit(f); A.session.flush() } A.join(); await until(() => A.tr.ws?.readyState === 1, 2000) }
  await offline((d) => { els(d).push(textEl('p', text(2_000_000))) }, (d) => { els(d)[1].html = 'short' })
  ok(await same(A, B) && els(B.doc)[1]?.html === 'short' && !A.notices.length, `pasted with no connection, then made small: it arrives, and nothing is told (${told(A)})`)
  await offline((d) => { els(d).push(textEl('q', text(2_000_000))) }, (d) => { els(d).pop() })
  A.edit((d) => { d.title = 'then this' })
  ok(await until(() => B.doc.title === 'then this', WAIT) && await same(A, B) && !A.notices.length, `pasted, then deleted: nothing to tell (${told(A)})`)
  await offline((d) => { d.slides[0].notes = text(2_000_000) }, (d) => { d.slides[0].notes = 'brief' })
  ok(await same(A, B) && B.doc.slides[0].notes === 'brief' && !A.notices.length && await joinedLater(base, A), `one value, then a small one: the same (${told(A)})`)
}
{
  // its slide is deleted by someone else, and put back
  const { A, B } = await pair()
  A.edit((d) => { d.slides.push(slide('s2', [textEl('there', 'x')])) }); await same(A, B)
  A.edit((d) => { d.slides[1].elements.push(textEl('huge', text(2_000_000))) }); await until(() => A.notices.length > 0, WAIT)
  B.edit((d) => { d.slides.splice(1, 1) }); await until(() => A.doc.slides.length === 1, WAIT)
  A.edit((d) => { d.title = 'meanwhile' }); await until(() => B.doc.title === 'meanwhile', WAIT)
  B.store.undo(); await until(() => A.doc.slides.length === 2, WAIT)
  const back = A.doc.slides[1]?.elements.some((e: any) => e.id === 'huge')
  A.edit((d) => { const e = d.slides[1].elements.find((x: any) => x.id === 'huge'); if (e) e.html = 'small' })
  ok(back && await same(A, B) && B.doc.slides[1].elements.length === 2, 'its slide deleted by someone else and put back: made smaller, it still arrives')
}

console.log('\na good edit is never given up on a guess')
{
  // a refusal that names nothing, while an edit is on its way
  const { base, A, B } = await pair(true)
  OnlineTransport.ACK_WAIT_MS = 1000
  const relay = relayOf(base), n0 = relay.frames.length
  relay.swallow = 1
  A.edit((d) => { d.title = 'good' })
  await until(() => relay.frames.length > n0 && relay.swallow === 0, 2000)
  A.tr.ws.down(JSON.stringify({ ctl: 'refused', code: 'too-large' }))
  await settle(100)
  ok(A.session.log.some((o: any) => o.v === 'good'), 'an unnamed refusal of no stated size takes nothing out of the log')
  ok(await until(() => B.doc.title === 'good', WAIT), 'and the edit arrives')
}
{
  // two tabs of one browser, and someone elsewhere
  local.tabs = true
  const { base, A, B: far } = await pair(), tab = new Client(base).join()
  await until(() => tab.session.peers().length === 2, 2000); local.tabs = false
  A.edit((d) => { d.slides[0].notes = 'nothing yet' }); await same(far, A)
  // the tab gets the edit itself, as over the browser's own channel
  A.store.commit(() => { A.doc.slides[0].notes = text(2_000_000) }); A.session.flush()
  const op = copy(A.session.log.at(-1))
  if (op.op === 'set') tab.session.onFrame({ t: 'ops', a: A.session.actor, pv: 2, ops: [op] })
  ok(tab.doc.slides[0].notes.length === 2_000_000, 'a tab of the same browser has the value itself')
  await until(() => A.notices.length > 0, WAIT)
  A.edit((d) => { d.title = 'later' }); tab.edit((d) => { els(d)[0].x = 3 })
  ok(await until(() => [A, tab, far].every((c) => c.doc.title === 'later' && els(c.doc)[0].x === 3), WAIT), 'the tab, its neighbour and someone elsewhere agree on what follows')
  A.leave(); tab.cut(); await settle(1500)
  tab.edit((d) => { d.title = 'last' })
  const late = new Client(base).join()
  ok(await until(() => far.doc.title === 'last' && late.doc.title === 'last', WAIT) && await same(far, late) && far.doc.slides[0].notes === 'nothing yet', 'and the tab does not pass the value on')
  tab.edit((d) => { d.slides[0].notes = 'short' })
  ok(await same(tab, far) && await same(tab, late), 'until it is short enough, for everyone')
}

console.log('\nordinary changes send what they always sent')
{
  const { base, A, B } = await pair()
  const n0 = A.session.log.length, came: string[] = [], take = B.session.applyRemote.bind(B.session)
  B.session.applyRemote = (o: any[]) => { came.push(o.map((x) => x.s).join()); take(o) }
  A.edit((d) => { d.slides.push(slide('s2', many(20, 1000))) })
  await same(A, B)
  const ops = A.session.log.slice(n0)
  ok(ops.length === 1 && ops[0].op === 'ins' && ops[0].node.elements.length === 20, `a new slide with 20 elements is one op, children inside (${ops.length})`)
  A.edit((d) => { els(d)[0].html = 'hello, world' })
  await same(A, B)
  ok(A.session.log.length === n0 + 2 && A.session.log.at(-1).op === 'txt', 'typing is one text op')
  ok([ops[0].s, A.session.log.at(-1).s].every((n) => came.includes(`${n}`)), `and each went in one frame (${came})`)
}

console.log('\nlarge changes, small ones and dropped connections, at random')
for (const seed of [1, 2, 3]) {
  const rnd = mulberry32(seed), R = (n: number) => Math.floor(rnd() * n)
  const { base, A, B } = await pair()
  const all = [A, B, new Client(base).join()]
  for (let i = 0; i < 14; i++) {
    const c = all[R(3)], what = R(7)
    if (what === 0) c.edit((d) => { d.slides.push(slide(`n${seed}-${i}`, many(150, 10_000, `n${i}-`))) })
    else if (what === 1) c.edit((d) => { const e = els(d)[0]; if (e) e.html = e.html.slice(0, 2) + text(120_000, i + 1) + e.html.slice(2, 40) })
    else if (what === 2) c.cut()
    else if (what === 3) c.edit((d) => { if (d.slides.length > 1) d.slides.splice(1 + R(d.slides.length - 1), 1) })
    else c.edit((d) => { const s = d.slides[R(d.slides.length)]; if (s.elements.length && R(2)) s.elements[R(s.elements.length)].x = R(900); else s.elements.push(textEl(`t${seed}-${i}`, 'small')) })
    await settle(R(140))
  }
  const good = await until(() => all.every((c) => c.body() === all[0].body()), 15_000)
  ok(good, `seed ${seed}: three people end the same (${all[0].doc.slides.length} slides; ${relayOf(base).refusals.map((r) => r.code).filter((c) => c !== 'too-large').join() || 'no refusals but size'})`)
  ok(good && await joinedLater(base, all[0]), `seed ${seed}: and so does a fourth, later`)
  for (const c of all) c.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
for (const s of [...RoomSocket.all]) s.cut()
process.exit(failures ? 1 : 0)
