#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: Undo of a deleted message (talk/src/undo.ts), alone and on the
// sync engine.
//
//   node scripts/test-talk-undo.ts
//
// WHAT IT HOLDS. A delete is real at once and Undo is a NEW change that puts
// the same message back under its own id (the engine's insert-after-tombstone
// resurrection). So:
//   · alone: the message comes back where it was, byte for byte, with its
//     files' bytes, its pin and everyone's reactions; a reply to it resolves
//     again; the deleted talk holds none of it until then; a file key that
//     names other bytes by now is not overwritten; with the message before
//     it gone, it goes back before the one it preceded, not at its old index;
//     a copy that held only a file's reference gets the reference back; a
//     channel deleted meanwhile, another talk, or the id already present
//     change nothing;
//   · synced: the other copy, which saw it go, sees it come back under the
//     same id with its pin and reactions; a pin and a reaction made by someone
//     else at the same moment both survive the restore; a message before it
//     deleted by someone else meanwhile does not move it; out-of-order
//     delivery converges; and a restore racing a channel delete converges too.
// Mutations applied by hand and judged by exit code (2026-12-21): in undo.ts
// restoreHeld, drop the pin block → 7 rows go red ("its pin is back", the
// before-the-delete rows alone and synced, "its pin survives the next tidy",
// "both pins…"); give the message a fresh id (`m.id = 'm-new'`, a re-post) →
// 11 go red, "the other copy brings it back under the same id" and "its reply
// target and its mentions are back" among them. Placing it by its old index
// alone (the first version) → the 3 "before the one it preceded" / "nearest
// earlier one" rows go red (2026-12-21).

import { messageGone, SyncState, SyncEngine } from '../talk/src/sync/crdt.ts'
import type { Op } from '../talk/src/sync/crdt.ts'
import {
  emptyDoc, post, toggleReact, togglePin, deleteChannel, addChannel, GENERAL, bytesToAsset, assetBytes,
  createPoll, vote, tally,
  findMessage, isPinned, reactionsOf, dropDanglingPins, type TalkDoc, type NewFile,
} from '../talk/src/model.ts'
import { deleteHeld, restoreHeld } from '../talk/src/undo.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
/** the document as a peer sees it: map keys sorted, volatile fields aside */
const view = (d: TalkDoc): string => {
  const c = clone(d) as Record<string, unknown>
  delete c.modified; delete c.collab
  for (const k of ['reacts', 'pins', 'assets', 'blobs']) {
    const r = c[k] as Record<string, unknown> | undefined
    if (!r) continue
    if (!Object.keys(r).length) delete c[k]
    else c[k] = Object.fromEntries(Object.keys(r).sort().map((x) => [x, r[x]]))
  }
  return JSON.stringify(c)
}

const ANA = { by: 'u-ana', name: 'Ana' }
const BEN = { by: 'u-ben', name: 'Ben' }
const file = (key: string, n: number): NewFile => ({ key, name: key + '.bin', mime: 'application/octet-stream', size: n, dataUri: bytesToAsset(new Uint8Array(n).fill(key.length)) })

/** three messages; the middle one is Ana's reply to the first, mentions Ben,
 *  carries a file, is pinned, has two people's reactions, and has a reply */
function seed(): { d: TalkDoc; id: string; replyId: string } {
  const d = emptyDoc('Undo rig')
  d.docId = 'doc-undo'
  const first = post(d, GENERAL, BEN, 'first', undefined, 1)!
  const m = post(d, GENERAL, ANA, 'the one to delete @Ben', first.id, 2, [BEN.by], [file('sAAAA', 40)])!
  post(d, GENERAL, BEN, 'after it', undefined, 3)
  const reply = post(d, GENERAL, BEN, 'answering it', m.id, 4)!
  togglePin(d, m.id, BEN.by, 5)
  toggleReact(d, m.id, '👍', ANA.by, 6)
  toggleReact(d, m.id, '🎉', BEN.by, 7)
  return { d, id: m.id, replyId: reply.id }
}

console.log('bento/talk — undo of a deleted message\n')

// ---- alone ------------------------------------------------------------------------
{
  const { d, id, replyId } = seed()
  const before = view(d)
  const held = deleteHeld(d, id)!
  const text = JSON.stringify(d)
  ok(!!held && !findMessage(d, id), 'deleteHeld deletes the message')
  ok(!text.includes('the one to delete') && !text.includes(id + ' ') && !Object.hasOwn(d.pins ?? {}, id) && !Object.keys(d.assets ?? {}).length,
    'and the talk then holds none of it: no text, no pin, no reaction, no file bytes (what a save writes)')
  ok(restoreHeld(d, held) === 'restored', 'restoreHeld puts it back')
  ok(view(d) === before, 'the talk is exactly as before the delete: same id, same place, text, re, mentions, files, pin, reactions')
  ok(d.channels[0].messages.map((m) => m.text).join('|') === 'first|the one to delete @Ben|after it|answering it', 'in its place between the messages around it')
  const back = findMessage(d, id)?.message
  ok(back?.re === d.channels[0].messages[0].id && back?.mentions?.join() === BEN.by, 'its reply target and its mentions are back')
  ok(assetBytes(d, 'sAAAA')?.length === 40, 'its file\'s bytes are back in the pool')
  ok(isPinned(d, id), 'its pin is back')
  ok(reactionsOf(d, id).map((r) => r.emoji + r.by.join()).join() === `👍${ANA.by},🎉${BEN.by}`, 'and everyone\'s reactions, not only mine')
  ok(findMessage(d, replyId)!.message.re === id, 'a reply to it points at it again (the id is kept)')
  ok(restoreHeld(d, held) === 'here', 'restoring twice changes nothing the second time')
  ok(view(d) === before, 'the second restore really changed nothing')
}
{
  // the message it followed was deleted meanwhile: it goes back before the
  // one it preceded, not at its old index (which is now after that one)
  const { d, id } = seed()
  const held = deleteHeld(d, id)!
  deleteHeld(d, d.channels[0].messages[0].id)
  restoreHeld(d, held)
  ok(d.channels[0].messages.map((m) => m.text).join('|') === 'the one to delete @Ben|after it|answering it',
    `with the message before it gone too, it goes back before the one it preceded (${d.channels[0].messages.map((m) => m.text).join('|')})`)
}
{
  // the nearest message before it is gone, an earlier one is not: it follows that one
  const { d, id } = seed()
  const zero = post(d, GENERAL, BEN, 'zero', undefined, 0)!
  d.channels[0].messages.unshift(d.channels[0].messages.pop()!)   // 'zero' first
  const held = deleteHeld(d, id)!
  deleteHeld(d, d.channels[0].messages[1].id)                     // 'first'
  post(d, GENERAL, BEN, 'newer', undefined, 9)
  restoreHeld(d, held)
  ok(d.channels[0].messages.map((m) => m.text).join('|') === 'zero|the one to delete @Ben|after it|answering it|newer' && d.channels[0].messages[0].id === zero.id,
    `with the message just before it gone, it follows the nearest earlier one still there (${d.channels[0].messages.map((m) => m.text).join('|')})`)
}
{
  // everything around it is gone: it goes back at its old index, within bounds
  const { d, id } = seed()
  const held = deleteHeld(d, id)!
  for (const m of [...d.channels[0].messages]) deleteHeld(d, m.id)
  restoreHeld(d, held)
  ok(d.channels[0].messages.length === 1 && d.channels[0].messages[0].id === id, 'with every message around it gone, it comes back alone in its channel')
}
{
  // another message carries the same bytes: they never left, and stay one entry
  const { d, id } = seed()
  post(d, GENERAL, BEN, 'same file', undefined, 8, undefined, [file('sAAAA', 40)])
  const held = deleteHeld(d, id)!
  ok(assetBytes(d, 'sAAAA')?.length === 40, 'bytes another message carries stay in the pool on delete')
  restoreHeld(d, held)
  ok(Object.keys(d.assets ?? {}).join() === 'sAAAA', 'and coming back adds no second copy of them')
}
{
  // the key names other bytes by now: they are not overwritten
  const { d, id } = seed()
  const held = deleteHeld(d, id)!
  ;(d.assets ??= {}).sAAAA = bytesToAsset(new Uint8Array(3))
  restoreHeld(d, held)
  const key = String((findMessage(d, id)?.message.files as Array<{ key: string }> | undefined)?.[0]?.key)
  ok(key !== 'sAAAA' && assetBytes(d, 'sAAAA')?.length === 3 && assetBytes(d, key)?.length === 40,
    `a key that names other bytes by now keeps them; the message comes back naming its own (${key})`)
}
{
  // a copy that held only the reference (the bytes were still on their way)
  const { d, id } = seed()
  const ref = { key: 'blob-1', mime: 'application/octet-stream', size: 40 }
  delete d.assets!.sAAAA
  d.blobs = { sAAAA: ref as never }
  const held = deleteHeld(d, id)!
  ok(!Object.hasOwn(d.blobs ?? {}, 'sAAAA'), 'a file held only as a reference loses its reference on delete')
  restoreHeld(d, held)
  ok(JSON.stringify(d.blobs?.sAAAA) === JSON.stringify(ref) && !Object.hasOwn(d.assets ?? {}, 'sAAAA'), 'and gets that reference back, and no bytes it never had')
}
{
  const { d, id } = seed()
  const room = addChannel(d, 'room')!
  const m = post(d, room.id, ANA, 'in a room', undefined, 9)!
  const held = deleteHeld(d, m.id)!
  deleteChannel(d, room.id)
  const was = view(d)
  ok(restoreHeld(d, held) === 'gone' && view(d) === was, 'its channel deleted meanwhile: it does not come back, and nothing changes')
  const held2 = deleteHeld(d, id)!
  const other = clone(d)
  other.docId = 'another-talk'
  const was2 = view(other)
  ok(restoreHeld(other, held2) === 'gone' && view(other) === was2, 'nor into another talk opened in its place')
  ok(deleteHeld(d, 'm-nothing') === null, 'deleting what is not there holds nothing')
}

// ---- on the sync engine ---------------------------------------------------------------
interface Replica { name: string; doc: TalkDoc; engine: SyncEngine }
function pair(s: TalkDoc): [Replica, Replica] {
  const mk = (name: string): Replica => {
    const doc = clone(s)
    const engine = new SyncState(name)
    engine.adopt(doc as never)
    return { name, doc, engine }
  }
  return [mk('ana'), mk('ben')]
}
/** a local change, tidied as the store does (main.ts store.tidy) */
function local(r: Replica, fn: (d: TalkDoc) => void): Op[] {
  const before = clone(r.doc)
  fn(r.doc)
  dropDanglingPins(r.doc, (id) => messageGone(r.engine, id))
  return r.engine.diff(before as never, r.doc as never, { text: true })
}
const deliver = (r: Replica, ops: Op[]): void => { r.engine.apply(r.doc as never, clone(ops)) }

{
  const { d, id, replyId } = seed()
  const [a, b] = pair(d)
  const before = view(b.doc)
  let held = null as ReturnType<typeof deleteHeld>
  const del = local(a, (x) => { held = deleteHeld(x, id) })
  deliver(b, del)
  ok(!findMessage(b.doc, id) && !isPinned(b.doc, id) && !reactionsOf(b.doc, id).length && messageGone(b.engine, id), 'the other copy sees the delete: message, pin and reactions gone')
  const back = local(a, (x) => { restoreHeld(x, held!) })
  ok(back.some((o) => o.op === 'ins'), 'undo is sent as a new insert of the message')
  deliver(b, back)
  ok(!!findMessage(b.doc, id) && !messageGone(b.engine, id), 'and the other copy brings it back under the same id (the tombstone is out-stamped)')
  ok(view(b.doc) === before && view(a.doc) === view(b.doc), 'with its place, files, pin and reactions: both copies are the talk from before the delete')
  ok(findMessage(b.doc, replyId)!.message.re === id, 'a reply on the other copy points at it again')
  // a later, unrelated change by anyone does not tidy the pin away
  const later = local(b, (x) => { x.title = 'later' })
  deliver(a, later)
  ok(isPinned(a.doc, id) && isPinned(b.doc, id), 'and its pin survives the next tidy on both copies (it is not "gone" any more)')
  // deleting it again works as any delete does
  const again = local(a, (x) => { deleteHeld(x, id) })
  deliver(b, again)
  ok(!findMessage(a.doc, id) && !findMessage(b.doc, id) && view(a.doc) === view(b.doc), 'deleted a second time, it is gone from both')
}
{
  // someone else pins and reacts on another message at the moment of the restore
  const { d, id } = seed()
  const [a, b] = pair(d)
  let held = null as ReturnType<typeof deleteHeld>
  deliver(b, local(a, (x) => { held = deleteHeld(x, id) }))
  const first = d.channels[0].messages[0].id
  const back = local(a, (x) => { restoreHeld(x, held!) })
  const theirs = local(b, (x) => { togglePin(x, first, BEN.by, 20); toggleReact(x, first, '❤️', BEN.by, 21) })
  deliver(a, theirs); deliver(b, back)
  ok(view(a.doc) === view(b.doc), 'a restore and a concurrent pin and reaction by someone else converge')
  ok(isPinned(a.doc, id) && isPinned(a.doc, first) && reactionsOf(a.doc, first).length === 1 && reactionsOf(a.doc, id).length === 2,
    'and all of them survive: both pins, the new reaction and the restored ones')
}
{
  // someone else deletes the message before it while the delete and the
  // restore are on their way: every copy puts it back between the same two
  const { d, id } = seed()
  const [a, b] = pair(d)
  const first = d.channels[0].messages[0].id
  let held = null as ReturnType<typeof deleteHeld>
  const del = local(a, (x) => { held = deleteHeld(x, id) })
  const theirs = local(b, (x) => { deleteHeld(x, first) })
  deliver(a, theirs)
  const back = local(a, (x) => { restoreHeld(x, held!) })
  deliver(b, del); deliver(b, back)
  const order = (r: Replica): string => r.doc.channels[0].messages.map((m) => m.text).join('|')
  ok(view(a.doc) === view(b.doc) && order(a) === 'the one to delete @Ben|after it|answering it',
    `with the message before it deleted by someone else meanwhile, both copies put it back before the one it preceded (${order(a)} / ${order(b)})`)
}
{
  // the restore arrives BEFORE the delete it undoes
  const { d, id } = seed()
  const [a, b] = pair(d)
  let held = null as ReturnType<typeof deleteHeld>
  const del = local(a, (x) => { held = deleteHeld(x, id) })
  const back = local(a, (x) => { restoreHeld(x, held!) })
  deliver(b, back); deliver(b, del)
  ok(view(a.doc) === view(b.doc) && !!findMessage(b.doc, id) && isPinned(b.doc, id), 'delivered out of order, the copies still converge on the message restored')
}
{
  // its channel is deleted by someone else while the restore is on its way
  const { d } = seed()
  const room = addChannel(d, 'room')!
  const m = post(d, room.id, ANA, 'in a room', undefined, 9)!
  const [a, b] = pair(d)
  let held = null as ReturnType<typeof deleteHeld>
  deliver(b, local(a, (x) => { held = deleteHeld(x, m.id) }))
  const back = local(a, (x) => { restoreHeld(x, held!) })
  const gone = local(b, (x) => { deleteChannel(x, room.id) })
  deliver(a, gone); deliver(b, back)
  deliver(b, local(a, (x) => { x.title = 'after' }))
  ok(view(a.doc) === view(b.doc) && !a.doc.channels.some((c) => c.id === room.id), 'a restore racing its channel\'s delete converges, and the channel stays deleted')
}

// ---- a poll comes back with everyone's votes ---------------------------------------------
{
  const s = seed()
  const poll = createPoll(s.d, s.d.channels[0].id, ANA, 'Lunch?', ['A', 'B'])!
  vote(s.d, poll.id, 0, BEN.by, 1); vote(s.d, poll.id, 1, 'u-cy', 2)
  const was = JSON.stringify(s.d.votes)
  const one = clone(s.d)
  const h1 = deleteHeld(one, poll.id)!
  ok(!Object.keys(one.votes ?? {}).length && restoreHeld(one, h1) === 'restored' && JSON.stringify(one.votes) === was, 'Undo of a deleted poll brings back its votes')
  const [a, b] = pair(s.d)
  let held: ReturnType<typeof deleteHeld> = null
  deliver(b, local(a, (d) => { held = deleteHeld(d, poll.id) }))
  ok(!Object.keys(b.doc.votes ?? {}).length, 'the delete takes them on the other copy too')
  deliver(b, local(a, (d) => { restoreHeld(d, held!) }))
  const count = (d: TalkDoc): string => tally(d, poll.id)!.options.map((o) => o.by.join('+')).join('|')
  ok(count(a.doc) === 'u-ben|u-cy' && count(b.doc) === 'u-ben|u-cy', `and Undo brings them back on both (${count(b.doc)})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
