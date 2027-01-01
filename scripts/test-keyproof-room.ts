#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHOSE KEY IT IS, ROOM BY ROOM, over the real relay in one process (lib/live-room.ts), with slides' session and with spaces':
//
//   node scripts/test-keyproof-room.ts
//
// A device is removed: its key is not verified any more, whatever it sends. After "Reset access" there is a new room. A device that is
// let in there reads as verified, without opening the file again; one that is not, does not; and what is still said of the old room
// counts for the old room only. (One session's rules: test-sync-proofs.ts. Dash: test-dash-keyproof-room.ts. The panel:
// test-slides-people-keyproof-browser.mjs.)
import { Relay, OnlineTransport, mintCollab, settle, until, copy } from './lib/live-room.ts'
const online = await import('../kernel/src/sync/online.ts') as any, { roomIdOf, signProof } = await import('../kernel/src/sync/keyproof.ts'), { SYNC_V } = await import('../kernel/src/sync/crdt.ts')
const APPS: Array<[string, any, any, () => any]> = [
  ['slides', (await import('../slides/src/store.ts')).Store, (await import('../slides/src/sync/session.ts')).SyncSession, () => ({ format: 'bento/slides', version: 1, title: 'Deck', size: { width: 1280, height: 720 }, theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'x' }, slides: [{ id: 's1', background: '#fff', transition: 'fade', notes: '', elements: [] }] })],
  ['spaces', (await import('../spaces/src/store.ts')).Store, (await import('../spaces/src/sync/session.ts')).SyncSession, () => ({ format: 'bento/spaces', version: 1, title: 'Space', home: 'p0', theme: {}, footnotes: {}, templates: [], pages: [{ id: 'p0', title: 'Page', blocks: [{ id: 'b1', type: 'p', html: 'line' }] }] })],
]
Relay.unlimited = true
/** a device's own key: the same in every room */
const DEVICES: Record<string, { pub: string; key: CryptoKey }> = {}
const keys = async (): Promise<{ pub: string; key: CryptoKey }> => {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  return { key: k.privateKey, pub: Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64url') }
}
let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const here = (c: any): void => { c.room = c.room.replace(/^wss?:\/\/[^/]+/, 'wss://relay.test'); new Relay(new URL(c.room).pathname.replace(/^\/d\//, '')) }

for (const [app, Store, Session, make] of APPS) {
  console.log(`\n${app}\n`)
  const doc = make(); doc.docId = `kr-${app}-${Math.random().toString(36).slice(2)}`; doc.collab = { ...await mintCollab(), on: true, shared: true }; here(doc.collab)
  const store = new Store(doc), O = new Session(store)
  /** the owner, as the app wires it */
  const join = async (): Promise<any> => { const tr = online.joinFromDoc(O, store); await until(() => tr?.status === 'open', 3000); await settle(150); return tr }
  /** somebody who is sent a copy of the document as it is now. `device`: whose browser it is */
  const invited = async (device: string): Promise<any> => {
    const c = store.doc.collab, d = { ...copy(store.doc), docId: store.doc.docId, collab: { room: c.room, key: c.key, v: 2, on: true, owner: c.owner, invite: await online.mintInvite(c.ownerPriv, 'writer') } }
    const s = new Session(new Store(d)), id = DEVICES[device] ??= await keys()
    const tr = s.addTransport((docId: string, onFrame: any) => new OnlineTransport(c.room, c.key, docId, onFrame, { onSnap() {}, onSnapStored() {}, getSnapshot: () => s.snapshot(), getWaiting: () => s.unplaced?.() ?? [], onOpen() {}, onReady: () => false, onRefused() {} }, { kind: 'chain', owner: c.owner, invite: d.collab.invite, docId }))
    await until(() => tr.status === 'open', 3000)
    const beat = async (t = Date.now(), room = roomIdOf(c.room)!): Promise<any> => ({ t: 'p', a: s.actor, pv: SYNC_V, p: { name: device, color: '#888', sel: [], pub: id.pub, role: 'editor' }, kp: await signProof(id.key, room, s.actor, id.pub, t) })
    let last = 0
    return { s, tr, pub: id.pub, beat, say: async () => { last = Math.max(last + 1, Date.now()); tr.send(await beat(last)); await settle(120) }, leave: () => s.removeTransport(tr) }
  }
  const verified = (m: any): boolean => O.keyProven(m.s.actor, m.pub)
  const reset = async (): Promise<any> => { await online.rotateKeys(O, store); here(store.doc.collab); return join() }

  const tr1 = await join(), room1 = roomIdOf(store.doc.collab.room)!
  const ann = await invited('ann'), bob = await invited('bob'); await ann.say(); await bob.say()
  ok(verified(ann) && verified(bob), 'two invited devices are verified')
  await tr1.revokeKey(ann.pub, store.doc.collab.owner, store.doc.collab.ownerPriv); await settle(150)
  const gone = !verified(ann); O.onFrame(await ann.beat(Date.now() + 5)); await settle(60)
  ok(gone && !verified(ann) && verified(bob), 'one is removed: not verified, and not by a later beat in that room either; the other still is')
  const late = [await ann.beat(Date.now() + 9), await bob.beat(Date.now() + 9)]
  ann.leave(); bob.leave()

  const tr2 = await reset(), room2 = roomIdOf(store.doc.collab.room)!
  for (const f of late) O.onFrame(f); await settle(60)
  ok(room2 !== room1 && !O.keyProven(ann.s.actor, ann.pub) && !O.keyProven(bob.s.actor, bob.pub), 'after Reset access, a beat made for the old room verifies nobody in the new one')
  const ann2 = await invited('ann'); await ann2.say()
  ok(verified(ann2) && ann2.pub === ann.pub, 'the removed device, let in again, is verified in the new room, with the file still open')
  ok(!O.keyProven(ann.s.actor, ann.pub), 'and what it was in the old room is not')
  O.noteRevoked(ann.pub, room1); await settle(20)
  const still = verified(ann2); await ann2.say()
  ok(still && verified(ann2), 'the note that it was removed, come late and for the old room, changes nothing here')
  const bob2 = await invited('bob'); await bob2.say()
  await tr2.revokeKey(bob2.pub, store.doc.collab.owner, store.doc.collab.ownerPriv); await settle(150); O.onFrame(await bob2.beat(Date.now() + 5)); await settle(60)
  ok(!verified(bob2) && verified(ann2), 'another one is removed in the new room: that counts there')
  ann2.leave(); bob2.leave()

  await reset()
  const ann3 = await invited('ann'), bob3 = await invited('bob'); await ann3.say(); await bob3.say()
  ok(verified(ann3) && verified(bob3), 'a second Reset access: whoever is let in is verified')
  O.noteRevoked(ann3.pub); await ann3.say()
  ok(!verified(ann3) && verified(bob3), 'and a removal after it counts again')
  ann3.leave(); bob3.leave(); online.disconnectOnline(O); O.stop?.()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
