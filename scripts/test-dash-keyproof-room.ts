#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Dash's key proof over the real relay, in one process (lib/dash-live-room.ts):
//
//   node scripts/test-dash-keyproof-room.ts
//
// A device is removed: the relay says so, and only then is its key gone here.
// A removal lost on the way changes nothing, so it can be made again. After
// "Reset access" a device that got a new copy can prove its key anew. A leave
// that comes right behind a beat still being checked is the last word, and
// another workbook in the same window begins with nothing proven.
// (One session's rules: test-dash-presence.ts. The panel: test-dash-people-browser.mjs.)
import { Win, Relay, SYNC_V, online, sharedBook, settle, until, copy } from './lib/dash-live-room.ts'

let checks = 0
let failures = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
Relay.unlimited = true
const member = async (ownerDoc: any) => { const d = copy(ownerDoc); d.collab = await online.inviteCopy(ownerDoc.collab); d.collab.on = true; return d }
const book = await sharedBook()
const O = new Win(book).join(); await until(() => O.tr.status === 'open', 3000); await settle(200)
const M = new Win(await member(book)).join()
const pub = (w: any): string => w.session.presence().pub
// (a build without it answers "no", and the first row says so)
const asks = (w: any, actor: string, key: string): boolean => w.session.keyProven?.(actor, key) === true
const proven = (w: any = M) => asks(O, w.session.actor, pub(w))
ok(await until(() => !!pub(M) && proven(), 4000) && await until(() => asks(M, O.session.actor, book.collab.owner), 3000), 'over the relay an owner and an invited device prove their keys to each other')

if (failures) { console.log('  nothing below can be asked without that'); process.exit(1) }

// a removal the relay never got
const ws = O.tr.ws, send = ws.send.bind(ws); let lost = 0
ws.send = (t: string) => { if (/"ctl":"revoke"/.test(t)) { lost++; return } send(t) }
await O.tr.revokeKey(pub(M), book.collab.owner, book.collab.ownerPriv)
ws.send = send
await settle(300); M.session.hello(); await settle(300)
ok(lost === 1 && await until(() => proven(), 3000), 'a removal lost on the way leaves the key proven, so it can be made again')

// the leave comes while the beat before it is still being checked
const note = O.session.notePresence; let both = 0
O.session.notePresence = function (a: string, p: unknown, kp: unknown) { note.call(this, a, p, kp); if (kp && !both++) this.onFrame({ t: 'bye', a, pv: SYNC_V }) }
M.session.pushPresence(); await until(() => both > 0, 3000); await settle(100)
ok(both === 1 && O.session.peers().length === 0, 'a leave right behind a beat is the last word')
O.session.notePresence = note; M.session.pushPresence()
ok(await until(() => proven(), 3000), 'control: a beat after that is somebody who is here again')

// the real thing: the relay tells everybody, the one who asked for it too
await O.tr.revokeKey(pub(M), book.collab.owner, book.collab.ownerPriv)
ok(await until(() => !proven(), 2000), 'a removal that arrived ends it')
M.session.hello(); await settle(400)
ok(!proven(), 'and no later beat proves that key again')

// new keys, a new room, and a new copy for the same device (its own key is the same)
const was = pub(M); M.close(); O.leave()
await online.rotateKeys(O.session, O.store)
O.doc.collab.on = true; O.doc.collab.room = O.doc.collab.room.replace(/^wss?:\/\/[^/]+/, 'wss://relay.test')
O.join(); await until(() => O.tr.status === 'open', 3000); await settle(200)
const N = new Win(await member(O.doc)).join()
ok(await until(() => !!pub(N) && proven(N), 5000) && pub(N) === was, 'after "Reset access" the same device, sent a new copy, proves its key again and can be removed again')

// another workbook takes its place in this window
const next = O.doc.collab, first = O.session.proofs
O.store.replaceDoc(await sharedBook()); await settle(50)
ok(O.doc.collab.room !== next.room && O.session.proofs !== first && O.session.peers().length === 0, 'another workbook in the same window begins with nobody, and nothing proven')
N.close(); O.close()

console.log(`\ndash key proof over the relay: ${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
