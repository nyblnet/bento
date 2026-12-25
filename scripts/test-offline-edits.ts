#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Edits made offline reach everybody.
//
//   node --no-warnings scripts/test-offline-edits.ts          the ways they were lost, about 5 s
//   node --no-warnings scripts/test-offline-edits.ts --all    and refusals, dropped lines, offline mode
//
// Edits made before a file is opened are not in the session's log: they travel as a snapshot
// of the whole document. That was sent once and taken for delivered. The relay drops one
// without a word when no edit was made since the last, and a connection can be lost under it;
// then the others never got those edits, nor anything typed beside them afterwards.
// Real sessions, real transport and real relay code (lib/live-room.ts), 60 ms each way.
import { Client, OnlineTransport, RoomSocket, relayOf, settle, sharedDoc, textEl, until } from './lib/live-room.ts'
const { setEncryptionPassword, encodeDocBody, decryptEnvelope } = await import('../kernel/src/save.ts') as any
const { setOffline } = await import('../kernel/src/net.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const { down, send } = RoomSocket.prototype as any
/** rooms that lose the next snapshot sent to those who are there */
const losing = new Set<any>()
/** and those that lose every one, for now */
const mute = new Set<any>()
/** rooms whose pings are answered at once */
const early = new Set<any>()
Object.assign(RoomSocket.prototype, {
  down(this: any, t: string) { setTimeout(() => down.call(this, t), 60) },
  /** `up`: kilobytes a second; frames go one after the other */
  wait(this: any, t: string) { const now = Date.now(); this.free = Math.max(now, this.free ?? 0) + (this.up ? t.length / this.up : 0); return 60 + this.free - now },
  send(this: any, t: string) { if (t === 'ping' && early.has(this.relay)) { setTimeout(() => this.onmessage?.({ data: 'pong' }), 0); return } if (losing.has(this.relay) && /^\{"k"/.test(t) && /"g":/.test(t.slice(-120)) && !/"p":1|"snap":1/.test(t.slice(0, 80))) { if (!mute.has(this.relay)) losing.delete(this.relay); return } if (this.readyState === 0) throw new Error('connecting'); if (this.readyState === 1) setTimeout(() => { if (this.readyState === 1) send.call(this, t) }, this.wait(t)) }, // a closed socket drops it
})
const T = OnlineTransport as any
T.FORK_RETRY_MS = 300
console.warn = () => {} // refusals, on purpose

const read = (c: any) => c.doc.slides[0].elements.map((e: any) => e.html).join(' | ')
const write = (c: any, i: number, more: string) => c.edit((d: any) => { d.slides[0].elements[i].html += more })
/** a shared deck that Ann and Ben both had open, and their files */
async function files() {
  const doc = await sharedDoc()
  doc.collab.on = true; delete doc.collab.shared
  doc.slides[0].elements = [textEl('a', 'ann:'), textEl('b', 'ben:')]
  const a = new Client(doc).join(), b = new Client(doc).join()
  await settle(500)
  write(a, 0, ' 1'); await until(() => read(b) === read(a), 3000); await settle(200)
  const out = { doc, ann: a.file(), ben: b.file() }
  a.leave(); b.leave(); await settle(300)
  return out
}
/** the file after an edit made without a connection */
function edited(file: any, i: number, more: string) { const c = new Client(file); write(c, i, more); const f = c.file(); c.session.stop?.(); return f }
/** open a file while nobody else is there, and close it again */
async function visit(file: any, ms = 0) { const c = new Client(file).join(); await settle(ms || 300); if (!ms) { await until(() => !c.session.forkPending, 4000); await settle(300) } const f = c.file(); c.leave(); return f }
const same = (cs: any[], text: string, ms = 9000) => until(() => cs.every((c) => read(c) === text), ms)
const frames = (doc: any) => relayOf(doc).frames.filter((f) => f.kind !== 'other').length

const all = process.argv.includes('--all')
/** the same deck with `kb` of other slides */
const heavy = (file: any, kb: number) => ({ ...file, slides: [...file.slides, ...Array.from({ length: kb / 10 }, (_, i) => ({ ...file.slides[0], id: `z${i}`, elements: [textEl(`t${i}`, 'x'.repeat(10000))] }))] })
/** a connection that carries so many bytes a second */
const slow = (c: any, up: number) => { const { connect } = c.tr; c.tr.connect = function () { connect.call(this); if (this.ws) this.ws.up = up }; if (c.tr.ws) c.tr.ws.up = up; return c }
/** Ann adds a box without a connection, opens the file again and types in it: the file with the empty
 *  box, and what she typed, as edits. Without the box they have no place: they wait. */
async function placeless(ann: any, was = 'box', now = 'box TYPED') {
  const c = new Client(ann); c.edit((d: any) => { d.slides[0].elements.push(textEl('n', was)) }); const box = c.file(); c.session.stop?.()
  const l = new Client(box), ops: any[] = []; l.session.addTransport(() => ({ send: (f: any) => { if (f.t === 'ops') ops.push(...f.ops) }, close() {} }))
  l.edit((d: any) => { d.slides[0].elements[2].html = now; d.slides[0].elements[2].x = 77 }); l.session.flush(); l.session.stop?.()
  return { box, ops: JSON.parse(JSON.stringify(ops)) }
}
/** all of it is there: the text, which any state holds, and a value, which only the edit does */
const placed = async (c: any, text: string) => await same([c], text, 4000) && until(() => c.doc.slides[0].elements[2].x === 77, 1000)
/** they come from somebody who is gone by the time anybody stores */
const tell = (c: any, ops: any[]) => c.session.send({ t: 'ops', a: c.session.actor, ops })
const held = (doc: any) => (relayOf(doc).state as any).storage
const rows: Array<() => Promise<void>> = [
  async () => {
    const { doc, ann, ben } = await files(), { box, ops } = await placeless(ann), z = new Client(ann).join(); await settle(400); tell(z, ops); await settle(300); z.leave()
    const files2: string[] = []
    for (const [f, i, w] of [[ann, 0, ' A'], [ben, 1, ' B']] as const) files2.push(JSON.stringify(await visit(edited(f, i, w)))) // two store, one after the other
    const q = (await held(doc).get('snap')).q, a = new Client(box).join()
    ok(await placed(a, 'ann: 1 A | ben: B | box TYPED') && q > 3 && files2.every((x) => !x.includes('TYPED') && !x.includes('T","Y')), `an edit that waits stays in the room while others store, and is in nobody's file (“${read(a)}”)`)
    a.leave()
  },
  async () => {
    const { ann } = await files(), c = new Client(edited(heavy(ann, 600), 0, ' OFFLINE')).join()
    await settle(1100); write(c, 0, ' LAST'); await settle(300); c.leave(); await settle(100)
    const b = new Client(ann).join()
    ok(await same([b], 'ann: 1 OFFLINE LAST | ben:', 3000), `a big deck: the last words typed there are not overtaken by it (“${read(b)}”)`)
    b.leave()
  },
  async () => {
    const { ann, ben } = await files(), looked = await visit(ben)
    await visit(edited(ann, 0, ' OFFLINE'))
    const b = new Client(looked).join()
    ok(await same([b], 'ann: 1 OFFLINE | ben:'), `opened alone, after the other had only looked at the file: they get it (“${read(b)}”)`)
    b.leave()
  },
  async () => {
    const { ann, ben } = await files()
    await visit(edited(ann, 0, ' A')); const back = await visit(edited(ben, 1, ' B')), a = new Client(ann).join()
    ok(await same([a], 'ann: 1 A | ben: B'), `both offline at once, never there together: both edits (“${read(a)}”)`)
    a.leave(); void back
  },
  async () => {
    const { ann, ben } = await files(), looked = await visit(ben)
    let f = edited(ann, 0, ' X'); f = edited(f, 0, ' Y'); f = edited(f, 0, ' Z')
    await visit(f)
    const b = new Client(looked).join()
    ok(await same([b], 'ann: 1 X Y Z | ben:'), `saved and opened three times in between: all of it (“${read(b)}”)`)
    b.leave()
  },
  async () => {
    // both are there, but what Ann's copy sends to Ben's is lost on the way
    const { doc, ann, ben } = await files(), b = new Client(ben).join(); await settle(500)
    losing.add(relayOf(doc))
    const a = new Client(edited(ann, 0, ' OFFLINE')).join()
    const got = await same([b], 'ann: 1 OFFLINE | ben:', 5000), lost = !losing.size || !losing.has(relayOf(doc))
    write(a, 0, ' MORE')
    ok(got && lost && await same([b], 'ann: 1 OFFLINE MORE | ben:', 3000), `the snapshot to those who are there is lost: Ann's copy hears what Ben's has, and sends it again (“${read(b)}”)`)
    a.leave(); b.leave()
  },
  async () => {
    const { ann, ben } = await files(), looked = await visit(ben)
    const c = new Client(ann); write(c, 0, ' SECRET'); await settle(150)
    const f1 = c.file(), d = new Client(f1); d.edit((x: any) => { x.slides[0].elements[0].html = 'ann: 1 kept' })
    await visit(d.file())
    const b = new Client(looked).join(); await same([b], 'ann: 1 kept | ben:')
    const s = b.file(), all = JSON.stringify(s) + Object.values(s.collab.sync.txt).map((t: any) => t.toks.map((x: any) => x.t).join('')).join()
    ok(read(b) === 'ann: 1 kept | ben:' && !all.includes('SECRET'), 'what was deleted offline does not come along')
    b.leave()
  },
  async () => {
    const { doc, ann } = await files(), n = frames(doc)
    const f = edited(ann, 0, ' OFFLINE'), reader = { ...f, collab: { ...f.collab } }
    delete reader.collab.ownerPriv; delete reader.collab.writerPriv
    const r = new Client(reader).join(); await settle(700); r.cut(); await settle(1200)
    ok(frames(doc) === n, `a view-only copy sends no edit and no snapshot (${frames(doc) - n})`)
    r.leave()
    const stopped = new Client(f).join(); await settle(30); stopped.leave(); await settle(200)
    const m = frames(doc); write(stopped, 0, ' after'); await settle(1000)
    ok(frames(doc) === m, 'nor does one whose sharing was stopped')
  },
]
const more: typeof rows = [
  async () => {
    // Ann's new box never reached the room, what she typed in it did, and she is gone
    const { doc, ann, ben } = await files(), store = (relayOf(doc).state as any).storage, put = store.put
    let shut = true
    store.put = async function (k: any, ...v: any[]) { if (k === 'snap' && shut) throw new Error('no'); return put.call(this, k, ...v) }
    const c0 = new Client(ann); c0.edit((d: any) => { d.slides[0].elements.push(textEl('n', 'box')) }); const hers = c0.file()
    const a = new Client(hers).join(); await settle(700); write(a, 2, ' WORDS'); await settle(500); a.leave(); shut = false
    const carl = new Client(edited(ben, 1, ' CARL')).join(); await settle(2500)
    for (let i = 0; i < 230; i++) { carl.edit((d: any) => { d.title = `t${i}` }); carl.session.flush() }
    await settle(4000)
    const kept = (await store.list({ prefix: 'op:' })).size
    const dora = new Client(ann).join(), got = await same([dora], 'ann: 1 | ben: CARL', 3000); carl.leave(); dora.leave(); await settle(200)
    const back = new Client(hers).join()
    ok(got && kept < 60 && await same([back], 'ann: 1 | ben: CARL | box WORDS', 4000), `an edit that waits for a box nobody has: everything else is stored, the room is tidied (${kept} edits kept), and it is there when she is back (“${read(back)}”)`)
    back.leave()
  },
  async () => {
    const { ann, ben } = await files(), a = new Client(ann).join(); await settle(500)
    a.edit((d: any) => { d.slides[0].elements.push(textEl('big', 'x'.repeat(2_000_000))) }); await settle(1500)
    a.edit((d: any) => { d.slides[0].elements[2].x = 77 }); await settle(700); a.leave()
    const carl = new Client(edited(ben, 1, ' CARL')).join(); await settle(2500); carl.leave()
    const dora = new Client(ann).join()
    ok(await same([dora], 'ann: 1 | ben: CARL', 3000), `a box too large for the relay, moved afterwards: other people's edits are stored (“${read(dora)}”)`)
    dora.leave()
  },
  async () => {
    const { doc, ann, ben } = await files(), store = (relayOf(doc).state as any).storage, b = new Client(ben).join(); await settle(500)
    for (let i = 0; i < 40; i++) { b.edit((d: any) => { d.title = `t${i}` }); b.session.flush(); await settle(130) }
    await visit(edited(ann, 0, ' ONE')); await settle(1500)
    for (const k of [...(await store.list({ prefix: 'op:' })).keys(), 'snap', 'seq', 'bytes']) await store.delete(k) // idle for a month
    b.cut(); await settle(2500)
    await visit(edited(ann, 1, ' TWO')); await settle(6000)
    const n = relayOf(doc).frames.filter((f) => f.kind === 'snap').length; await settle(14000)
    const later = relayOf(doc).frames.filter((f) => f.kind === 'snap').length - n
    b.leave(); await settle(200); const c = new Client(ben).join()
    ok(later === 0 && await same([c], 'ann: 1 ONE | ben: TWO', 3000), `the relay forgot the room: it is filled again, once (${later} uploads in 14 s of nothing, “${read(c)}”)`)
    c.leave()
  },
  async () => {
    // the platform answers a ping by itself, before the snapshot sent ahead of it is dealt with
    const { doc, ann, ben } = await files(), looked = await visit(ben), store = (relayOf(doc).state as any).storage, put = store.put
    let refused = 0
    store.put = async function (k: any, ...v: any[]) { if (k === 'snap' && !refused++) throw new Error('no'); return put.call(this, k, ...v) }
    early.add(relayOf(doc))
    const b = new Client(looked).join(); await settle(500)
    const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await until(() => refused > 0, 3000); await settle(90); a.leave()
    await settle(14000); b.leave(); await settle(200)
    const d = new Client(ann).join()
    ok(refused > 0 && await same([d], 'ann: 1 OFFLINE | ben:', 3000), `a ping answered too early proves nothing: somebody else stores what was refused (“${read(d)}”)`)
    d.leave()
  },
  async () => {
    const { doc, ann } = await files(), a = new Client(edited(ann, 0, ' OFFLINE')).join(), sent: string[] = []
    // more than 200 frames in 10 s: the relay drops what follows, without a word
    const { webSocketMessage } = relayOf(doc).room as any
    ;(relayOf(doc).room as any).webSocketMessage = async function (ws: any, t: string) { if (/"snap":1/.test(t.slice(0, 80)) && sent.push('x') < 2) return; return webSocketMessage.call(this, ws, t) }
    let drop = true; const orig = (relayOf(doc).room as any).webSocketMessage
    ;(relayOf(doc).room as any).webSocketMessage = async function (ws: any, t: string) { if (drop && sent.length && /"p":1/.test(t.slice(0, 80))) return; return orig.call(this, ws, t) }
    await settle(1500); const owed = a.session.forkPending; drop = false
    a.cut(); await settle(3000); a.leave()
    const d = new Client(ann).join()
    ok(owed && await same([d], 'ann: 1 OFFLINE | ben:', 3000), `dropped by the relay without a word: still owed, and sent again (“${read(d)}”)`)
    d.leave()
  },
  async () => {
    // a file with a password, opened with it
    const { ann, ben } = await files(), looked = await visit(ben)
    setEncryptionPassword('open sesame'); const body = await encodeDocBody(edited(ann, 0, ' OFFLINE')); setEncryptionPassword(null)
    await visit(JSON.parse(await decryptEnvelope(JSON.parse(body), 'open sesame')))
    const b = new Client(looked).join()
    ok(!body.includes('OFFLINE') && await same([b], 'ann: 1 OFFLINE | ben:'), `a file with a password: the same (“${read(b)}”)`)
    b.leave()
  },
  async () => {
    const { doc, ann, ben } = await files(), b = new Client(ben).join(); await settle(800)
    const f = await visit(edited(ann, 0, ' OFFLINE'), 3000); await settle(9000)
    const n = frames(doc)
    for (let i = 0; i < 4; i++) await visit(f, 500)
    const got = relayOf(doc).frames.filter((f) => f.kind !== 'other').slice(n)
    ok(got.length <= 12 && got.every((f) => f.kind === 'fork'), `four openings with nothing new, somebody else there: they greet each other with the file, as before, and nothing is stored (${got.length} frames)`)
    b.leave()
  },
  async () => {
    const { doc, ann, ben } = await files()
    const cs = [new Client(edited(ann, 0, ' A')), new Client(edited(ben, 1, ' B')), new Client(edited(ann, 0, ' C')), new Client(ben)]
    const stuck = new Client(ann); stuck.session.applySnapshot = () => {} // takes no snapshot, so it never has what they have
    for (const c of [...cs, stuck]) { c.join(); await settle(250) }
    const agree = await until(() => cs.every((c) => read(c) === read(cs[0]) && / A/.test(read(c)) && / B/.test(read(c)) && / C/.test(read(c))), 14000)
    await settle(14000)
    const n = frames(doc); await settle(6000)
    ok(agree && frames(doc) === n && n < 60, `five there, one of whom can never agree: the others do, and then it is quiet (${n} frames, ${frames(doc) - n} later)`)
    for (const c of [...cs, stuck]) c.leave()
  },
  async () => {
    const { doc, ann } = await files(), { storage } = relayOf(doc).state as any, put = storage.put
    storage.put = async function (k: any, ...v: any[]) { if (k === 'snap') throw new Error('never'); return put.call(this, k, ...v) }
    const c = new Client(edited(ann, 0, ' OFFLINE')).join(), n = frames(doc); await settle(12000)
    ok(frames(doc) - n < 20, `a relay that can never store it: asked again less and less often (${frames(doc) - n} frames in 40 times the first wait)`)
    c.leave()
  },
  async () => {
    const { doc, ann, ben } = await files(), looked = await visit(ben), { storage } = relayOf(doc).state as any, put = storage.put
    relayOf(doc).old = true
    let refused = 0
    storage.put = async function (k: any, ...v: any[]) { if (k === 'snap' && !refused++) throw new Error('full'); return put.call(this, k, ...v) }
    const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await settle(2500); a.leave()
    const b = new Client(looked).join()
    ok(await same([b], 'ann: 1 OFFLINE | ben:'), `a relay that does not say which frame it refused: sent again as well (“${read(b)}”)`)
    b.leave()
  },
  async () => {
    const bad: string[] = [], at = [0, 60, 120, 160, 200, 240, 280, 320, 360, 400, 460, 520, 600, 700]
    await Promise.all(at.map(async (ms) => {
      const { ann, ben } = await files(), b = new Client(ben).join(); await settle(500)
      const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await settle(ms); a.cut(); await settle(1500)
      write(a, 0, ' MORE'); write(b, 1, ' too')
      if (!await same([a, b], 'ann: 1 OFFLINE MORE | ben: too', 14000)) bad.push(`${ms} ms: “${read(b)}”`)
      a.leave(); b.leave()
    }))
    ok(!bad.length, `connection lost 0 to 700 ms after going online: the edits and what is typed afterwards (${bad.join('; ') || `${at.length} of ${at.length}`})`)
  },
  async () => {
    const bad: string[] = [], at = [0, 80, 160, 240, 320, 400, 500]
    await Promise.all(at.map(async (ms) => {
      const { ann, ben } = await files(), looked = await visit(ben), mine = edited(ann, 0, ' OFFLINE')
      await visit(mine, ms) // closed without saving: the file is what it was
      await visit(mine)
      const b = new Client(looked).join()
      if (!await same([b], 'ann: 1 OFFLINE | ben:') || (read(b).match(/OFFLINE/g) ?? []).length !== 1) bad.push(`${ms} ms: “${read(b)}”`)
      b.leave()
    }))
    ok(!bad.length, `tab closed before it was confirmed, opened again: there, and once (${bad.join('; ') || `${at.length} of ${at.length}`})`)
  },
  async () => {
    const { doc, ann, ben } = await files(), looked = await visit(ben), { storage } = relayOf(doc).state as any, put = storage.put
    let refused = 0
    storage.put = async function (k: any, ...v: any[]) { if (k === 'snap' && refused < 2) { refused++; throw new Error('full') } return put.call(this, k, ...v) }
    const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await settle(2500); a.leave()
    const b = new Client(looked).join()
    ok(await same([b], 'ann: 1 OFFLINE | ben:') && refused === 2, `the relay could not store it, twice: it is sent again (“${read(b)}”)`)
    b.leave()
  },
  async () => {
    const { doc, ann, ben } = await files()
    await (relayOf(doc).state as any).storage.put('bytes', 96 * 1024 * 1024)
    const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await settle(2000)
    const n = relayOf(doc).refusals.length; await settle(1000)
    a.leave()
    const b = new Client(ben).join()
    ok(await same([b], 'ann: 1 OFFLINE | ben:') && n <= 3 && relayOf(doc).refusals.length === n, `a full room: it is there, and nothing is tried without end (${n} refusals)`)
    b.leave()
  },
  async () => {
    const { doc, ann } = await files(), f = await visit(edited(ann, 0, ' OFFLINE')), { storage } = relayOf(doc).state as any
    const seq = await storage.get('seq')
    for (let i = 0; i < 3; i++) await visit(f, 700)
    ok(await storage.get('seq') === seq, 'opened again with nothing new: not one more edit frame in the room')
  },
]
/** big documents: by themselves, or they hold up the others */
const big: typeof rows = [
  async () => {
    const bad: string[] = []
    for (const who of ['view-only', 'editor'] as const) {
      const { doc, ann, ben } = await files(), { storage } = relayOf(doc).state as any, put = storage.put
      let shut = true
      storage.put = async function (k: any, ...v: any[]) { if (k === 'snap' && shut) throw new Error('no'); return put.call(this, k, ...v) }
      const b = new Client(ben).join(), file = { ...ben, collab: { ...ben.collab } }
      if (who === 'view-only') { delete file.collab.ownerPriv; delete file.collab.writerPriv }
      const liar = new Client(file).join(); await settle(600)
      const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await until(() => read(b).includes('OFFLINE'), 3000); a.leave(); shut = false
      liar.session.storeSoon = () => {} // does nothing itself, and says that everything is there
      liar.session.send({ t: 'need', a: liar.session.actor, vv: Object.fromEntries(Object.keys(b.session.state.vv).map((k) => [k, 1e9])), stored: 1e9 })
      await settle(14000); b.leave(); liar.leave(); await settle(200)
      const c = new Client(ann).join()
      if (!await same([c], 'ann: 1 OFFLINE | ben:', 3000)) bad.push(`${who}: “${read(c)}”`)
      c.leave()
    }
    ok(!bad.length, `somebody claims that the room holds everything: not believed (${bad.join('; ') || 'view-only copy, editor'})`)
  },
  async () => {
    const bad: string[] = [], at = [0, 200, 400, 700]
    await Promise.all(at.map(async (ms) => {
      const { ann, ben } = await files(), mine = heavy(ann, 200), b = new Client(heavy(ben, 200)).join(); await settle(800)
      const a = slow(new Client(edited(mine, 0, ' OFFLINE')).join(), 500)
      if (!await until(() => read(b).includes('OFFLINE'), 8000)) bad.push(`${ms} ms: never came`)
      await settle(ms); a.tr.ws?.cut?.(); a.leave() // before hers is in the room
      write(b, 0, ' BEN'); await settle(14000); b.leave(); await settle(200)
      const c = new Client(ann).join()
      if (!await same([c], 'ann: 1 OFFLINE BEN | ben:', 3000)) bad.push(`${ms} ms: “${read(c)}”`)
      c.leave()
    }))
    ok(!bad.length, `closed before it was in the room, but somebody there had it: that copy stores it (${bad.join('; ') || `${at.length} of ${at.length}`})`)
  },
  async () => {
    // Ben types beside Ann's offline words, and the room has only his: what Carl stores must hold it, though he cannot show it
    const { doc, ann, ben } = await files(), { storage } = relayOf(doc).state as any, put = storage.put
    let shut = true
    storage.put = async function (k: any, ...v: any[]) { if (k === 'snap' && shut) throw new Error('no'); return put.call(this, k, ...v) }
    const b = new Client(ben).join(); await settle(500)
    const hers = edited(ann, 0, ' OFFLINE'), a = new Client(hers).join(); await until(() => read(b).includes('OFFLINE'), 3000); a.leave()
    write(b, 0, ' BEN'); await settle(700); b.leave(); shut = false
    const c = new Client(edited(ben, 1, ' CARL')).join(); await settle(3000); c.leave(); await settle(200)
    const a2 = new Client(hers).join()
    ok(await same([a2], 'ann: 1 OFFLINE BEN | ben: CARL', 4000), `edits that wait for others are not stored away: they are there when those come (“${read(a2)}”)`)
    a2.leave()
  },
  async () => {
    const bad: string[] = [], at = [[300, 600, 500], [300, 600, 1500], [300, 300, 1500], [600, 1200, 500], [600, 1200, 1500], [100, 600, 500]]
    await Promise.all(at.map(async ([kb, up, gap]) => {
      const { ann, ben } = await files(), mine = heavy(ann, kb), his = heavy(ben, kb)
      const a = slow(new Client(edited(mine, 0, ' A')).join(), up); await settle(gap)
      const b = slow(new Client(edited(his, 1, ' B')).join(), up * 10); await settle(8000)
      write(a, 0, ' LIVE'); await settle(1500); a.leave(); b.leave(); await settle(200)
      const c = new Client(ann).join()
      if (!await same([c], 'ann: 1 A LIVE | ben: B', 3000)) bad.push(`${kb} KB, ${up} KB/s, ${gap} ms apart: “${read(c)}”`)
      c.leave()
    }))
    ok(!bad.length, `two come back almost at once, one on a slow line: the room ends with the edits of both (${bad.join('; ') || `${at.length} of ${at.length}`})`)
  },
  async () => {
    // two store at once
    const { ann, ben } = await files(), { box, ops } = await placeless(ann), z = new Client(ann).join(); await settle(400); tell(z, ops); await settle(300); z.leave()
    const [a, b] = [edited(ann, 0, ' A'), edited(ben, 1, ' B')].map((f) => new Client(f).join()); await settle(5000); a.leave(); b.leave(); await settle(200)
    const c = new Client(box).join()
    ok(await placed(c, 'ann: 1 A | ben: B | box TYPED'), `also when two store at the same time (“${read(c)}”)`); c.leave()
  },
  async () => {
    // five are there. One of them stores: only that one sends the waiting edit again
    const { doc, ann, ben } = await files(), { ops } = await placeless(ann), cs = Array.from({ length: 5 }, (_, i) => new Client(i ? ben : ann).join()); await settle(3000)
    const z = new Client(ann).join(); await settle(400); tell(z, ops); await settle(500); z.leave(); await settle(500)
    const who = new Set<number>(); cs.forEach((c, i) => { const { write } = c.tr as any; (c.tr as any).write = function (o: any) { if (o.ops?.some((x: any) => x.a === ops[0].a)) who.add(i); return write.call(this, o) } })
    write(cs[2], 1, ' B'); await settle(500); const was = (await held(doc).get('snap')).q; (cs[2].tr as any).maybeSnapshot(200); await settle(5000)
    ok((await held(doc).get('snap')).q > was && [...who].join() === '2', `only the copy that stores sends what waits again, not everybody who is there (${[...who].join() || 'nobody'} of 5)`); for (const c of cs) c.leave()
  },
  async () => {
    // the snapshot after every 200 edits
    const { doc, ann } = await files(), { box, ops } = await placeless(ann), a = new Client(ann).join(); await settle(500); tell(a, ops); a.session.applyRemote(ops); await settle(400)
    const was = (await held(doc).get('snap')).q; (a.tr as any).maybeSnapshot(200); await settle(1500); const now = (await held(doc).get('snap')).q; a.leave(); await settle(200)
    const c = new Client(box).join()
    ok(now > was && await placed(c, 'ann: 1 | ben: | box TYPED'), `and when somebody stores because of many edits (“${read(c)}”, ${was} → ${now})`); c.leave()
  },
  async () => {
    // a full room takes a snapshot, which makes room, and no edits before that
    const { doc, ann } = await files(), { box, ops } = await placeless(ann), st = held(doc), z = new Client(ann).join(); await settle(400); tell(z, ops); await settle(300); z.leave(); await settle(100)
    const { put } = st; let full = false
    st.put = async function (k: any, ...v: any[]) { if (full && String(k).startsWith('op:')) throw new Error('full'); return put.call(this, k, ...v) }
    const a = new Client(edited(ann, 0, ' A')); full = true; a.join(); await settle(2500); full = false; write(a, 0, ' MORE'); await settle(9000); a.leave(); await settle(200)
    const c = new Client(box).join()
    ok(await placed(c, 'ann: 1 A MORE | ben: | box TYPED'), `a relay that takes no edits for a time: the edit that waits is sent again (“${read(c)}”)`); c.leave()
  },
  async () => {
    // nobody has the box, and nobody ever will
    const { doc, ann, ben } = await files(), { ops } = await placeless(ann), a = new Client(edited(ann, 0, ' A')).join(); await settle(400); tell(a, ops); a.session.applyRemote(ops); await settle(4000)
    const his = a.file(), b = new Client(his).join(); await settle(1500); const asked = !b.session.state.lack() && !!his.collab.sync.lack; a.leave()
    const d = new Client(JSON.parse(JSON.stringify(ben))).join(); await settle(13000); const n = frames(doc), size = relayOf(doc).frames.length; await settle(12000)
    ok(asked, 'a file that lacks an edit gets it from whoever has it')
    ok(frames(doc) - n < 2, `an edit that nobody can place does not keep the room busy (${frames(doc) - n} more in 12 s, ${relayOf(doc).frames.length - size} of all kinds)`)
    b.leave(); d.leave(); await settle(200)
    const [e, f] = [his, his].map((x) => { const y = JSON.parse(JSON.stringify(x)); y.collab.sync.lack.gone = [1]; y.collab.sync.vv.gone = 3; return new Client(y).join() }); await settle(8000); const m = relayOf(doc).frames.length; await settle(8000)
    ok(relayOf(doc).frames.length - m < 12, `nor one that nobody has at all (${relayOf(doc).frames.length - m} frames in 8 s)`); e.leave(); f.leave()
  },
  async () => {
    // Ann's box has a word in it that she takes out after opening the file again. That edit names the old text
    const { ann, ben } = await files(), word = /SECRET|S","E","C/, { ops } = await placeless(ann, 'plan SECRET 1', 'plan 1')
    const b = new Client(ben).join(), a = new Client(ann).join(); await settle(600); tell(a, ops); await settle(500); a.leave()
    const had = word.test(JSON.stringify(ops)) && b.session.unplaced().length > 0, first = JSON.stringify(b.file()); await b.tr.uploadSnapshot(b.tr.seq); write(b, 1, ' more'); await settle(2000)
    ok(had && !word.test(first) && !word.test(JSON.stringify(b.file())) && !word.test(JSON.stringify(b.session.snapshot())), 'what somebody deleted is in no other file, however early the edit that says so came'); b.leave()
  },
  async () => {
    const { ann, ben } = await files(), ops = [{ a: 'gone', s: 1, l: 50, op: 'set', sl: 's1', el: 's1\u001fnever', k: 'alt', v: 'x'.repeat(380_000) }], a = new Client(heavy(ann, 1150)).join(), b = new Client(heavy(ben, 1150)).join(); await settle(5000)
    tell(a, ops); await settle(1500); a.leave(); await settle(300)
    const c = new Client(edited(heavy(ben, 1150), 1, ' CARL')).join(); await settle(16000); b.leave(); c.leave(); await settle(300)
    const d = new Client(heavy(ben, 1150)).join()
    ok(await until(() => read(d).includes('CARL'), 6000) && !c.notices.length, `a document near the limit is stored however much waits (“${read(d).slice(0, 60)}”)`); d.leave()
  },
  async () => {
    const { ann } = await files(), c = new Client(edited(heavy(ann, 1800), 0, ' OFFLINE')).join()
    await settle(2500)
    c.edit((d: any) => { d.slides.length = 1 }); await settle(600); write(c, 0, ' LESS'); await settle(3500); c.leave()
    const b = new Client(ann).join()
    ok(await same([b], 'ann: 1 OFFLINE LESS | ben:', 3000) && c.notices.length > 0, `too large for the relay, said so, and made smaller: it is offered again (“${read(b)}”)`)
    b.leave()
  },
]
await Promise.all([...rows, ...(all ? more : [])].map((r) => r()))
if (all) {
  {
    // Two tabs of Ann's; only the first is connected. Ben lacks her edits. The second tab greets
    // the first with the whole file: that did not reach Ben.
    const { doc, ann, ben } = await files(), b = new Client(ben).join(); await settle(500)
    losing.add(relayOf(doc)); mute.add(relayOf(doc))
    const mine = edited(ann, 0, ' OFFLINE'), a = new Client(mine).join()
    await until(() => a.session.owed.size > 0, 3000) // it has heard what Ben's copy lacks
    losing.delete(relayOf(doc))
    const beside = [new Client(mine)], file = beside[0].session.snapshot()
    a.session.onTabFrame({ t: 'snap', a: beside[0].session.actor, pv: file.state.v, doc: file.doc, state: file.state })
    const still = [...a.session.owed.values()].some((o: any) => a.session.lacks(o.vv ?? o))
    ok(still && await same([b], 'ann: 1 OFFLINE | ben:', 5000), `what a tab beside it says is not taken for heard by the others (“${read(b)}”)`)
    for (const c of [a, b]) c.leave(); for (const c of beside) c.session.stop?.()
  }
  for (const r of big) await r()
  const { doc, ann, ben } = await files(), looked = await visit(ben), n = relayOf(doc).frames.length
  setOffline(true)
  const a = new Client(edited(ann, 0, ' OFFLINE')).join(); await settle(1200)
  const quiet = relayOf(doc).frames.length === n
  setOffline(false); await settle(2500); a.leave()
  const b = new Client(looked).join()
  ok(await same([b], 'ann: 1 OFFLINE | ben:') && quiet, `offline mode: nothing at all is sent, and when it is off, the edits (“${read(b)}”)`)
  b.leave()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
