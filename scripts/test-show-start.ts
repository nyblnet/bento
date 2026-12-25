#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Starting a live show, and stopping it before it has started.
//
//   node scripts/test-show-start.ts
//
// startShow waited for the relay without a limit, and endShow did not cancel it: a
// presenter who gave up on a relay that could not be reached had the deck sent to the
// audience when it could, with nobody presenting. Whole sessions here, against the
// real relay code in this process (lib/live-room.ts), over a network this rig turns
// off, slows down and holds; every show frame that leaves is recorded.
//   - a start with no connection fails in time, says so, and can be tried again;
//   - a stop, a second start, another transport or another document cancels it, at
//     each await and while a frame is being signed or sealed: no `live`, snapshot or
//     edit after that, no key kept, and a show the relay was told of is ended;
//   - nothing goes to the audience before `live`;
//   - a slow start succeeds, and a normal one sends the frames it always did.
import { Client, RoomSocket, relayOf, settle, sharedDoc, textEl, until } from './lib/live-room.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

// --- the network ------------------------------------------------------------
const net = { down: false, slow: 0 }
let log: string[] = []
const showFrame = (t: string) => { const f = JSON.parse(t); return ['live', 'end', 'nav', 'black', 'laser', 'audsnap'].includes(f.ctl) ? f.ctl : f.s === 'aud' ? 'edit' : null }
;(globalThis as any).WebSocket = class {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
  constructor(url: string) {
    if (net.down) { // no answer at all, then an error
      const dead: any = { readyState: 0, addEventListener() {}, send() { throw new Error('not open') }, close() { dead.readyState = 3 } }
      setTimeout(() => { dead.readyState = 3; dead.onerror?.() }, 30)
      return dead
    }
    const s = new RoomSocket(url) as any, send = s.send.bind(s), down = s.down.bind(s)
    s.send = (t: string) => { if (s.readyState > 1) return; if (t !== 'ping') { const k = showFrame(t); send(t); if (k) log.push(k) } }
    s.down = (t: string) => { if (net.slow) setTimeout(() => down(t), net.slow); else down(t) }
    return s
  }
}

// --- one presenter ----------------------------------------------------------
const relayLive = async (doc: any) => !!(await relayOf(doc).state.storage.get('show:live'))
const showKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
async function presenter() {
  const doc = await sharedDoc(), c = new Client(doc) as any
  c.edit((d: any) => { d.slides[0].elements.push(textEl('e1', 'one')) }); c.session.flush()
  c.session.showReadyWaitMs = 150
  const join = c.join.bind(c)
  c.join = () => { join(); c.tr.backoff = 40; return c } // reconnect soon, not after 0.8 s
  log = []
  return c
}
const cfg = (c: any) => ({ showKey, projectOp: (o: any) => o, snapshot: () => ({ doc: JSON.parse(JSON.stringify({ ...c.doc, collab: undefined })) }) })
/** start, and how it ended: 'started', its error code or message, or 'pending' */
const start = (c: any) => { const s = { how: 'pending' }; c.session.startShow(cfg(c)).then(() => { s.how = 'started' }, (e: any) => { s.how = e.code ?? e.message }); return s }
const idle = (c: any) => c.session.show === null && c.session.showCfg === null && c.tr.showKey === null
const edit = (c: any, t: string) => { c.edit((d: any) => { d.slides[0].elements[0].html = t }); c.session.flush() }
const reset = () => { net.down = false; net.slow = 0 }
const said = () => log.join(' ') || 'nothing'

console.log('\na normal start')
{
  const c = await presenter(); c.join(); await until(() => c.tr.writeTicket, 3000)
  const s = start(c); await until(() => s.how !== 'pending', 3000)
  c.session.show?.nav({ id: 's1' }); await settle(50)
  edit(c, 'two'); await settle(50)
  c.session.show?.black({ on: true }); await settle(60)
  c.session.show?.laser('0.1,0.2'); await settle(60)
  const on = await relayLive(c.doc)
  await c.session.endShow(); await settle(50)
  ok(s.how === 'started' && said() === 'live audsnap nav edit black laser end' && on && !await relayLive(c.doc) && idle(c), `the frames it always sent: ${said()}`)
  c.leave()
}

{
  // Esc with the laser down, and an edit from the same moment
  const c = await presenter(); c.join(); await until(() => c.tr.writeTicket, 3000)
  const s = start(c); await until(() => s.how !== 'pending', 3000); await settle(50); log = []
  edit(c, 'the last word'); c.session.show?.laser(null); c.session.show?.black({ on: false })
  await c.session.endShow(); await settle(50)
  ok(said() === 'edit laser black end' && !await relayLive(c.doc) && idle(c), `stopped at once after: they still go, before the end (${said()})`)
  c.leave()
}

console.log('\nno connection')
{
  net.down = true
  const c = await presenter(); c.join(); await settle(40)
  const s = start(c); await settle(40)
  await c.session.endShow(); await settle(20)
  ok(s.how === 'cancelled', `stopped while it waits: the start is over at once (${s.how})`)
  reset(); await until(() => c.tr.writeTicket, 6000); await settle(50)
  ok(said() === 'nothing' && !await relayLive(c.doc) && idle(c), `and when the relay can be reached, nobody is presenting (sent: ${said()})`)
  c.leave()
}
{
  net.down = true
  const c = await presenter(); c.join()
  const s = start(c); await until(() => s.how !== 'pending', 1500); await settle(30)
  ok(s.how === 'no-connection' && idle(c), `no answer in time: it fails, and says why (${s.how})`)
  reset(); await until(() => c.tr.writeTicket, 6000); await settle(50)
  ok(said() === 'nothing' && !await relayLive(c.doc), `nothing is sent later (${said()})`)
  const again = start(c); await until(() => again.how !== 'pending', 3000); await settle(50)
  ok(again.how === 'started' && said().endsWith('live audsnap') && await relayLive(c.doc), `and trying again works (${again.how}: ${said()})`)
  c.leave()
}
{
  // proven once, then lost: "ready" was remembered, and the start said it was live
  const c = await presenter(); c.join(); await until(() => c.tr.writeTicket, 3000)
  net.down = true; c.tr.backoff = 40; c.cut(); await settle(50)
  const s = start(c); await until(() => s.how !== 'pending', 1500); await settle(30)
  ok(s.how === 'no-connection' && said() === 'nothing', `a connection lost before the start: not “live” with nothing sent (${s.how})`)
  c.session.showReadyWaitMs = 8000
  const t = start(c); await settle(100); reset()
  await until(() => t.how !== 'pending', 8000); await settle(50)
  ok(t.how === 'started' && said() === 'live audsnap' && await relayLive(c.doc), `one that comes back in time: it starts then (${t.how}: ${said()})`)
  c.leave()
}
{
  // closed, but its close event is still to come
  const c = await presenter(); c.session.showReadyWaitMs = 4000; c.join(); await until(() => c.tr.writeTicket, 3000)
  c.tr.backoff = 40; c.cut(); const s = start(c)
  await until(() => s.how !== 'pending', 4000); await settle(50)
  ok(s.how === 'started' && said() === 'live audsnap', `a connection that is just closing: it starts on the next one (${s.how}: ${said()})`)
  c.leave()
}
{
  net.slow = 70 // each frame from the relay: `ready`, then the proof
  const c = await presenter(); c.session.showReadyWaitMs = 4000; c.join()
  const s = start(c); await settle(60); const before = s.how
  await until(() => s.how !== 'pending', 4000); await settle(50)
  ok(before === 'pending' && s.how === 'started' && said() === 'live audsnap', `a slow connection: it starts (${s.how})`)
  reset(); c.leave()
}

console.log('\nbefore it is live')
{
  net.slow = 70
  const c = await presenter(); c.session.showReadyWaitMs = 4000; c.join(); await until(() => c.tr.status === 'open', 3000)
  const s = start(c); await settle(30)
  const early = c.session.showCfg
  edit(c, 'typed while connecting'); c.session.showCheckpoint(); await settle(40)
  const sent = said()
  await until(() => s.how !== 'pending', 4000); await settle(100)
  const snap = await relayOf(c.doc).state.storage.get('show:snap')
  ok(early === null && sent === 'nothing' && said() === 'live audsnap' && snap, `an edit and a checkpoint while it waits send nothing (${sent}; then ${said()})`)
  reset(); c.leave()
}

console.log('\nstopped at each step')
/** Let `name` do its work, but keep its answer back until released. */
function hold(o: any, name: string) {
  let release = () => {}, reached = () => {}
  const at = new Promise<void>((r) => { reached = r }), gate = new Promise<void>((r) => { release = r }), was = o[name]
  o[name] = async function (...a: any[]) { if (a[0] === null || a[0] === 'end') return was.apply(this, a); const v = await was.apply(this, a); reached(); await gate; return v }
  return { at, release: () => { o[name] = was; release() } }
}
/** Which call is the show's: the room's own frames (what this copy has, an empty edit frame,
 *  presence) can still be under way when it starts, however long that is after `ready`. */
const OF_SHOW: Record<string, (a: any[], c: any) => boolean> = {
  importKey: (a) => a[0] === 'raw' && (a[2]?.name ?? a[2]) === 'AES-GCM', // (format, bytes, algorithm)
  sign: (a) => new TextDecoder().decode(a[2]) === 'live',
  encrypt: (a, c) => a[1] === c.tr.showKey, // sealed under the show's key, not the room's
}
/** Keep the show's next call of a crypto function waiting: a frame half made. */
function holdCrypto(name: 'sign' | 'encrypt' | 'importKey', c: any) {
  const s = crypto.subtle as any, was = s[name].bind(s)
  let release = () => {}, reached = () => {}
  const at = new Promise<void>((r) => { reached = r }), gate = new Promise<void>((r) => { release = r })
  s[name] = async (...a: any[]) => { if (!OF_SHOW[name](a, c)) return was(...a); delete s[name]; reached(); await gate; return was(...a) }
  return { at, release: () => { delete s[name]; release() } }
}
const STEPS: Array<[string, (c: any) => ReturnType<typeof hold>]> = [
  ['the key is in', (c) => hold(c.tr, 'setShowKey')],
  ['the key is being made', (c) => holdCrypto('importKey', c)],
  ['the connection is ready', (c) => hold(c.tr, c.tr.showReady ? 'showReady' : 'writeReady')],
  ['`live` is being signed', (c) => holdCrypto('sign', c)],
  ['`live` is out', (c) => hold(c.tr, 'sendVerb')],
  ['the snapshot is being sealed', (c) => holdCrypto('encrypt', c)],
  ['the snapshot is out', (c) => hold(c.tr, 'sendAudSnap')],
]
for (const [what, held] of STEPS) {
  const c = await presenter(); c.join(); await until(() => c.tr.writeTicket, 3000)
  await settle(40); log = [] // presence and the first snapshot are out
  const h = held(c), s = start(c)
  const there = await Promise.race([h.at.then(() => true), settle(1500).then(() => false)])
  const before = log.length, stop = c.session.endShow()
  await settle(15); h.release(); await stop; await settle(30)
  edit(c, 'after the stop'); await settle(30)
  const after = log.slice(before).join(' ')
  ok(there && s.how === 'cancelled' && (after === '' || after === 'end') && !await relayLive(c.doc) && idle(c), `${what}: ${s.how}; after the stop it sends ${after || 'nothing'}`)
  c.leave()
}

console.log('\nstart again')
{
  net.slow = 60
  const c = await presenter(); c.session.showReadyWaitMs = 4000; c.join()
  const one = start(c), stop = c.session.endShow(), two = start(c)
  await stop; await until(() => two.how !== 'pending', 4000); await settle(50)
  ok(one.how === 'cancelled' && two.how === 'started' && said() === 'live audsnap' && await relayLive(c.doc) && c.tr.showKey, `start, stop, start while connecting: one show (${one.how}, ${two.how}: ${said()})`)
  reset()
  // on a ready connection, no pause between them: the first may be out already
  log = []
  await c.session.endShow()
  const a = start(c); await settle(1)
  const end = c.session.endShow(), b = start(c); await end
  await until(() => b.how !== 'pending', 4000); await settle(50)
  ok(a.how !== 'pending' && b.how === 'started' && log.lastIndexOf('end') < log.lastIndexOf('live') && log.at(-1) === 'audsnap' && await relayLive(c.doc), `on a ready connection: the stop ends the first, never the second (${said()})`)
  c.leave()
}
{
  net.slow = 60
  const c = await presenter(); c.session.showReadyWaitMs = 4000; c.join()
  const one = start(c), two = start(c)
  await until(() => two.how !== 'pending', 4000); await settle(100)
  ok(one.how === 'cancelled' && two.how === 'started' && said() === 'live audsnap' && c.session.show, `a second start takes over from the first (${one.how}, ${two.how}: ${said()})`)
  reset(); c.leave()
}

console.log('\nits connection is taken away')
for (const [what, swap] of [
  ['closed', (c: any) => c.leave()],
  ['replaced', (c: any) => { c.leave(); c.join() }],
  ['another document opened', (c: any) => { const d = JSON.parse(JSON.stringify(c.doc)); d.docId += '-b'; c.store.replaceDoc(d); c.session.flush() }],
] as Array<[string, (c: any) => void]>) {
  net.slow = 50
  const c = await presenter(); c.session.showReadyWaitMs = 4000; c.join()
  const s = start(c); await settle(50)
  swap(c); await settle(30); const how = s.how
  reset(); await settle(110)
  ok(how === 'cancelled' && said() === 'nothing' && !await relayLive(c.doc) && c.session.show === null && c.session.showCfg === null, `${what}: cancelled at once, and nothing is sent (${how}; ${said()})`)
  c.leave()
}

console.log('\nin order')
{
  // an edit is sealed faster than a whole deck: it must not overtake the snapshot,
  // which replaces what the relay holds
  const c = await presenter(); c.join(); await until(() => c.tr.writeTicket, 3000); await settle(60); log = []
  const h = holdCrypto('encrypt', c), s = start(c)
  const sealing = await Promise.race([h.at.then(() => true), settle(1500).then(() => false)])
  edit(c, 'typed while the snapshot is sealed'); await settle(50); h.release()
  await until(() => s.how !== 'pending', 3000); await settle(100)
  const held = [...(await relayOf(c.doc).state.storage.list({ prefix: 'show:op:' })).keys()].length
  ok(sealing && said() === 'live audsnap edit' && held === 1, `an edit made while the first snapshot is sealed follows it (${said()}; the relay holds ${held})`)
  c.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
