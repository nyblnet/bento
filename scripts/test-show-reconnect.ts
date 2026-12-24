#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A live show whose presenter loses the connection, and comes back.
//
//   node --no-warnings scripts/test-show-reconnect.ts
//
// The relay keeps a show for 60 s after its presenter's connection is gone, and only a
// new `live` keeps it longer. The presenter reconnected and never said it, so a short
// drop ended the show for the audience while the presenter still read "live". Whole
// sessions here, against the real relay code (lib/live-room.ts), over a network this rig
// cuts: the audience gets the deck, the slide and the black screen as they are now; the
// presenter is told; a show ended meanwhile stays ended, and says so on coming back.
import { Client, RoomSocket, relayOf, settle, sharedDoc, textEl, until, watch } from './lib/live-room.ts'
const { mintInvite, mintRoomKey } = await import('../kernel/src/sync/online.ts') as any
const { SYNC_V } = await import('../kernel/src/sync/crdt.ts') as any
const { projectDoc, projectOp } = await import('../slides/src/audience.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

let down = false, log: string[] = []
;(globalThis as any).WebSocket = class {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
  constructor(url: string) {
    const mine = !url.includes('ivr=audience')
    if (down && mine) {
      const dead: any = { readyState: 0, addEventListener() {}, send() {}, close() { dead.readyState = 3 } }
      setTimeout(() => { dead.readyState = 3; dead.onerror?.() }, 15)
      return dead
    }
    const s = new RoomSocket(url) as any, send = s.send.bind(s)
    s.send = (t: string) => {
      if (s.readyState > 1) return // as a browser does
      if (mine && t !== 'ping') { const f = JSON.parse(t); if (['live', 'end', 'nav', 'black', 'audsnap'].includes(f.ctl) || f.s === 'aud') log.push(f.ctl ?? 'edit') }
      send(t)
    }
    return s
  }
}
const said = () => log.join(' ') || 'nothing'
const see = (d: any) => JSON.stringify([d.title, d.slides.map((s: any) => [s.id, s.elements.map((e: any) => [e.id, e.x, e.html])])])

async function show() {
  const doc = await sharedDoc()
  doc.slides = ['s1', 's2'].map((id) => ({ id, background: '#fff', transition: 'fade', notes: '', elements: [textEl('e', id)] }))
  const ticket = { invite: { ...await mintInvite(doc.collab.ownerPriv, 'audience'), role: 'audience' }, key: mintRoomKey() }
  const c = new Client(doc) as any, events: any[] = []
  c.session.onShow((e: any) => { if (e.t === 'link' || e.t === 'over') events.push(e.t === 'over' ? 'over' : e.on ? 'back' : 'lost') })
  c.join(); await until(() => c.tr.writeTicket, 3000)
  const cfg = { showKey: ticket.key, projectOp, snapshot: () => ({ doc: projectDoc(c.doc, ticket).doc }) }
  await c.session.startShow(cfg)
  c.session.show.nav({ id: 's1', i: 1 }); await settle(40)
  const hand = projectDoc(c.doc, ticket).doc; hand.docId = doc.docId
  const a = watch(hand); await settle(100)
  const { room, state } = relayOf(doc), get = (k: string) => state.storage.get(k)
  log = []
  const r = {
    c, a, events, cfg, hand,
    live: async () => !!await get('show:live') && await get('al:grace') === undefined,
    held: async () => !!await get('show:live'),
    /** the relay was last heard this long ago */
    quiet: (ms: number) => { c.tr.heard -= ms },
    cut: async () => { down = true; c.tr.backoff = 40; c.cut(); await settle(50) },
    back: async (ms = 120) => { down = false; await until(() => c.tr.canShow ?? c.tr.status === 'open', 3000); await settle(ms) },
    /** the relay's 60 s are over */
    grace: async () => { await state.storage.put('al:grace', 1); await room.alarm(); await settle(40) },
    edit: (t: string) => { c.edit((d: any) => { d.slides[1].elements[0].html = t }); c.session.flush() },
    verb: (k: string) => a.events.filter((e: any) => e.kind === k).at(-1)?.payload,
    closed: () => a.events.filter((e: any) => e.t === 'closed').map((e: any) => e.code).join(' '),
    leave: () => { a.leave(); c.leave(); down = false },
  }
  return r
}

console.log('\nlost and back')
{
  const r = await show(); r.c.edit((d: any) => { d.assets = { pic: 'data:,x' } }); r.c.session.flush(); await until(() => r.a.doc.assets?.pic, 1000); await r.cut()
  r.c.edit((d: any) => { delete d.assets.pic })
  const told = r.events.join(' '); log = []
  r.edit('typed while away'); r.c.session.show?.nav({ id: 's2', i: 2 }); r.c.session.show?.black({ on: true }); r.c.session.showCheckpoint(); await settle(40)
  const away = said()
  await r.back()
  ok(told === 'lost' && r.events.join(' ') === 'lost back', `the presenter is told, both times (${r.events.join(', ') || 'nothing'})`)
  ok(away === 'nothing' && said() === 'live audsnap edit nav black' && await r.live(), `the show goes on: ${said()}`)
  ok(see(r.a.doc) === see(r.c.doc) && !r.a.doc.assets?.pic && r.verb('nav')?.id === 's2' && r.verb('black')?.on === true, 'the audience has the deck, the slide and the black screen as they are now')
  r.edit('and after'); await settle(80)
  ok(see(r.a.doc) === see(r.c.doc), 'and the edits that follow')
  r.leave()
}
{
  const r = await show(); await r.cut(); await r.grace()
  const over = r.closed(), held = await r.held()
  r.c.session.show?.nav({ id: 's2', i: 2 }); r.edit('later'); r.a.tr.backoff = 60
  await r.back(); await until(() => see(r.a.doc) === see(r.c.doc) && r.verb('nav')?.id === 's2', 3000)
  ok(!held && over.startsWith('4002') && await r.live() && see(r.a.doc) === see(r.c.doc) && r.verb('nav')?.id === 's2', `away so long that the relay ended the show: the audience waits (${over}), and is back with the presenter`)
  r.leave()
}
{
  const r = await show(); r.c.session.showAwayMaxMs = 30; await r.cut(); await settle(40); await r.back()
  ok(r.events.join(' ') === 'lost over' && said() === 'nothing' && r.c.session.show === null && r.c.tr.showKey === null, `away for longer than that: not live again unasked, and it says so (${r.events.join(', ')}; ${said()})`)
  r.leave()
}
{
  // the computer slept: it notices on waking, and what was on its way arrives first
  const r = await show(); r.quiet(2 * 3600_000); r.c.tr.ws.onmessage({ data: 'pong' }); await r.cut(); await r.back()
  ok(r.events.join(' ') === 'lost over' && said() === 'nothing', `a computer that slept through the talk does not go live on waking (${r.events.join(', ')}; ${said()})`)
  r.leave()
}

console.log('\nended while away')
{
  const r = await show(); await r.cut(); await r.c.session.endShow(); await r.back()
  ok(said() === 'end' && !await r.held() && r.closed() === '4001' && r.c.session.show === null, `it does not come back, and the audience is told as soon as it can be (${said()}; ${r.closed()})`)
  r.leave()
}
{
  const r = await show(), s = r.c.session, { collab } = r.c.doc; collab.on = true; delete collab.shared
  await r.cut(); const stopped = new Promise((done) => s.onShow((e: any) => { if (e.t === 'stopped') done(true) }))
  s.onTabFrame({ t: 'sharing', pv: SYNC_V, a: 'tab2', room: collab.room, on: false, at: Date.now() })
  const told = await Promise.race([stopped, settle(500)]); await r.back()
  ok(told && s.show === null && collab.on === false && !said().includes('live') && !await r.held(), `nor when sharing was stopped in another tab meanwhile (${said()})`)
  r.leave()
}
{
  // the relay has ended it; someone else presents by now; End is pressed only then
  const r = await show(); r.quiet(61_000); await r.cut(); await r.c.session.endShow(); await r.back()
  ok(said() === 'nothing' && r.c.session.show === null, `not after the 60 s in which the relay ends it by itself: someone else may present by then (${said()})`)
  r.leave()
}
{
  const r = await show(); r.quiet(61_000); await r.cut(); await r.c.session.endShow()
  const s = r.c.session.startShow(r.cfg).catch(() => {}); await settle(10); await r.c.session.endShow(); await s; await r.back()
  ok(said() === 'nothing', `nor when a new start is cancelled by then (${said()})`)
  r.leave()
}
{
  const r = await show(); await r.cut(); await r.c.session.endShow()
  const again = r.c.session.startShow(r.cfg).then(() => true, () => false); await r.back(150)
  ok(await Promise.race([again, settle(1000)]) && said() === 'live audsnap' && await r.live() && !r.closed(), `ended and started again while away: one show, and nobody is sent off (${said()})`)
  r.leave()
}

console.log('\ninterrupted on the way back')
/** Let `name` do its work, but keep its answer back until released. */
function hold(o: any, name: string) {
  let release = () => {}, reached = () => {}
  const at = new Promise<void>((r) => { reached = r }), gate = new Promise<void>((r) => { release = r }), was = o[name]
  o[name] = async function (...a: any[]) { if (a[0] === 'end') return was.apply(this, a); const v = await was.apply(this, a); reached(); await gate; return v }
  return { at, release: () => { o[name] = was; release() } }
}
for (const [what, name] of [['`live` is out', 'sendVerb'], ['the snapshot is out', 'sendAudSnap']]) {
  const r = await show(); await r.cut()
  const h = hold(r.c.tr, name); down = false
  await Promise.race([h.at, settle(1500)])
  const n = log.length, stop = r.c.session.endShow(); h.release(); await stop; await settle(80)
  r.edit('after the stop'); await settle(50)
  ok(log.slice(n).join(' ') === 'end' && !await r.held() && r.c.session.show === null && r.events.join(' ') === 'lost', `stopped when ${what}: ${log.slice(n).join(' ') || 'nothing'}, and no more`)
  r.leave()
}
for (const [what, name] of [['`live` is out', 'sendVerb'], ['the snapshot is out', 'sendAudSnap']]) {
  const r = await show(); await r.cut()
  const h = hold(r.c.tr, name); down = false
  await Promise.race([h.at, settle(1500)])
  r.c.tr.backoff = 40; r.c.cut(); await settle(20); h.release()
  r.edit('twice lost'); await until(() => r.events.at(-1) === 'back', 3000); await settle(80)
  ok(r.events.join(' ') === 'lost back' && await r.live() && see(r.a.doc) === see(r.c.doc), `lost again when ${what}: back once, with the deck (${r.events.join(', ')})`)
  r.leave()
}
{
  const r = await show(); await r.cut(); r.c.leave(); await settle(10); r.c.join(); await r.back(150)
  ok(said() === 'nothing' && r.c.session.show === null, `its connection was replaced while it was away: no show on the new one (${said()})`)
  r.leave()
}
{
  // the connection goes while a start's last frame leaves
  const r = await show(); await r.c.session.endShow(); await settle(40); log = []
  const h = hold(r.c.tr, 'sendAudSnap'), s = r.c.session.startShow(r.cfg).catch(() => {})
  await Promise.race([h.at, settle(1500)]); await r.cut(); h.release(); await s; await r.back(150)
  ok(r.events.join(' ') === 'lost back' && await r.live() && r.c.session.show, `lost as the show starts: it goes on too (${r.events.join(', ')}; ${said()})`)
  r.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
