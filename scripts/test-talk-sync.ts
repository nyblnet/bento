#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk on the sync engine: what a messenger needs from the merge.
//
//   node scripts/test-talk-sync.ts
//
// The engine's own convergence is scripts/test-sync.ts. This rig asks the
// questions that are a MESSENGER's: do two people posting at once both land,
// in one order everywhere; does a delete beat a concurrent edit; do two
// reactions to one message both survive; does a saved copy that was written to
// offline merge back both ways. Each is a property bento/talk promises in its
// UI, and each would be silently false under a wrong shape binding (reactions
// as a message field, for one — the mutant below proves the rig would see it).

import { SyncState, TALK_SHAPE, SyncEngine, shape } from '../talk/src/sync/crdt.ts'
import type { Op } from '../talk/src/sync/crdt.ts'
import { BLOB_INLINE_MAX } from '../talk/src/sync/crdt.ts'
import {
  emptyDoc, post, editMessage, deleteMessage, toggleReact, reactionsOf, addChannel, deleteChannel,
  renameChannel, GENERAL, bytesToAsset, assetBytes, filesOf, type TalkDoc, type NewFile,
} from '../talk/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
/** the document as a peer sees it: identity and volatile fields aside */
const view = (d: TalkDoc): string => {
  const c = clone(d) as Record<string, unknown>
  delete c.modified; delete c.collab
  // a map has no order: two replicas that hold the same reactions may list
  // their keys differently, and that is not a divergence
  const r = c.reacts as Record<string, number> | undefined
  if (r) {
    if (!Object.keys(r).length) delete c.reacts
    else c.reacts = Object.fromEntries(Object.keys(r).sort().map((k) => [k, r[k]]))
  }
  return JSON.stringify(c)
}

interface Replica { name: string; doc: TalkDoc; engine: SyncEngine }
type Engine = new (actor: string) => SyncEngine

function pair(seed: TalkDoc, E: Engine = SyncState): [Replica, Replica] {
  const mk = (name: string): Replica => {
    const doc = clone(seed)
    const engine = new E(name)
    engine.adopt(doc as never)
    return { name, doc, engine }
  }
  return [mk('ana'), mk('ben')]
}
/** a local change: mutate, diff against the before-image, return the ops */
function local(r: Replica, fn: (d: TalkDoc) => void): Op[] {
  const before = clone(r.doc)
  fn(r.doc)
  return r.engine.diff(before as never, r.doc as never, { text: true })
}
const deliver = (r: Replica, ops: Op[]): void => { r.engine.apply(r.doc as never, clone(ops)) }

const ANA = { by: 'u-ana', name: 'Ana' }
const BEN = { by: 'u-ben', name: 'Ben' }
const seed = (): TalkDoc => {
  const d = emptyDoc('Rig')
  d.docId = 'doc-rig'
  post(d, GENERAL, ANA, 'first', undefined, 1000)
  return d
}
const texts = (d: TalkDoc, ch = GENERAL): string[] => d.channels.find((c) => c.id === ch)?.messages.map((m) => m.text) ?? []

console.log('bento/talk — the messenger on the sync engine\n')

ok(TALK_SHAPE.parents === 'channels' && TALK_SHAPE.children === 'messages' && TALK_SHAPE.text === 'text',
  'the shape is channels / messages / text (frozen from the first shared file)')
ok(TALK_SHAPE.maps.has('reacts'), 'reactions are a per-key map')

// ---- two people post at once ------------------------------------------------
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { post(d, GENERAL, ANA, 'from ana', undefined, 2000) })
  const ob = local(b, (d) => { post(d, GENERAL, BEN, 'from ben', undefined, 2000) })
  ok(oa.length === 1 && oa[0].op === 'ins', 'a posted message is one insert')
  deliver(a, ob); deliver(b, oa)
  ok(texts(a.doc).length === 3 && texts(b.doc).length === 3, 'both concurrent messages land on both replicas')
  ok(view(a.doc) === view(b.doc), 'and in the same order on both')
  ok(texts(a.doc)[0] === 'first', 'after the message both had already seen')
}

// ---- order of delivery does not matter ---------------------------------------
{
  const [a, b] = pair(seed())
  const o1 = local(a, (d) => { post(d, GENERAL, ANA, 'one', undefined, 1) })
  const o2 = local(a, (d) => { post(d, GENERAL, ANA, 'two', undefined, 2) })
  const o3 = local(a, (d) => { post(d, GENERAL, ANA, 'three', undefined, 3) })
  deliver(b, o3); deliver(b, o1); deliver(b, o2)
  ok(view(a.doc) === view(b.doc), 'three messages delivered out of order converge')
  ok(texts(b.doc).join() === 'first,one,two,three', 'and read in the order they were written')
}

// ---- edit vs edit, edit vs delete ------------------------------------------------
{
  const [a, b] = pair(seed())
  const id = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { editMessage(d, id, 'first, corrected', 5000) })
  const ob = local(b, (d) => { deleteMessage(d, id) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'an edit racing a delete converges')
  ok(texts(a.doc).length === 0, 'and the delete wins: a deleted message does not come back edited')
}
{
  const [a, b] = pair(seed())
  const id = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { editMessage(d, id, 'first!', 5000) })
  deliver(b, oa)
  ok(b.doc.channels[0].messages[0].text === 'first!' && b.doc.channels[0].messages[0].edited === 5000,
    'an edit arrives with its text and its edited mark')
}

// ---- reactions: two people, one message -------------------------------------
{
  const [a, b] = pair(seed())
  const id = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { toggleReact(d, id, '👍', ANA.by, 1) })
  const ob = local(b, (d) => { toggleReact(d, id, '👍', BEN.by, 1) })
  deliver(a, ob); deliver(b, oa)
  const ra = reactionsOf(a.doc, id), rb = reactionsOf(b.doc, id)
  ok(ra.length === 1 && ra[0].by.length === 2, 'two people reacting at once: both reactions survive')
  ok(view(a.doc) === view(b.doc) && rb[0].by.length === 2, 'on both replicas')
  // one takes theirs back
  const off = local(a, (d) => { toggleReact(d, id, '👍', ANA.by, 2) })
  deliver(b, off)
  ok(reactionsOf(b.doc, id)[0]?.by.join() === BEN.by, 'removing my reaction removes only mine')
  ok(view(a.doc) === view(b.doc), 'and converges')
}

// ---- the mutant: reactions as ONE value must lose one ------------------------
// Proves the rows above can fail. Same engine, same edits, but `reacts` is not
// declared a map, so it is a single last-writer-wins register.
{
  const WRONG = shape('channels', 'messages', 'text')
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  const [a, b] = pair(seed(), Wrong)
  const id = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { toggleReact(d, id, '👍', ANA.by, 1) })
  const ob = local(b, (d) => { toggleReact(d, id, '👍', BEN.by, 1) })
  deliver(a, ob); deliver(b, oa)
  const n = reactionsOf(a.doc, id)[0]?.by.length ?? 0
  ok(n === 1, `mutant (reactions not a map) loses a reaction: ${n} of 2 survive — so the rows above are measuring the binding`)
}

// ---- channels -----------------------------------------------------------------
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { addChannel(d, 'Design Review') })
  const ob = local(b, (d) => { renameChannel(d, GENERAL, 'lobby') })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'a new channel and a rename, made concurrently, converge')
  ok(a.doc.channels.map((c) => c.name).join() === 'lobby,design-review', 'with both changes kept')
}
{
  const s = seed()
  const extra = addChannel(s, 'side')!
  const [a, b] = pair(s)
  const oa = local(a, (d) => { deleteChannel(d, extra.id) })
  const ob = local(b, (d) => { post(d, extra.id, BEN, 'into the channel being deleted', undefined, 9) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'a post into a channel deleted at the same moment converges')
  ok(!a.doc.channels.some((c) => c.id === extra.id), 'and the channel stays deleted')
}

// ---- a message with angle brackets is text all the way through ----------------
{
  const [a, b] = pair(seed())
  const nasty = 'if a < b && b > c then <img src=x onerror=alert(1)> </scr' + 'ipt>'
  const oa = local(a, (d) => { post(d, GENERAL, ANA, nasty, undefined, 3) })
  deliver(b, oa)
  ok(texts(b.doc).at(-1) === nasty, 'markup-looking text crosses the engine byte for byte')
  const id = a.doc.channels[0].messages.at(-1)!.id
  const ea = local(a, (d) => { editMessage(d, id, nasty + ' <b>more</b>', 4) })
  ok(ea.some((o) => o.op === 'txt'), 'an edit is a text delta, not a whole-value set')
  deliver(b, ea)
  ok(texts(b.doc).at(-1) === nasty + ' <b>more</b>', 'and the edited text arrives byte for byte too')
}

// ---- a saved copy written to offline merges back, both ways -------------------
{
  const [a, b] = pair(seed())
  // b goes offline holding its saved state; both keep writing
  const saved = { doc: clone(b.doc), state: clone(b.engine.toJSON()) }
  const oa = local(a, (d) => { post(d, GENERAL, ANA, 'while ben was away', undefined, 10) })
  // the fork reopens as a NEW replica restored from the file
  const fork: Replica = { name: 'ben2', doc: saved.doc, engine: SyncState.fromJSON('ben2', saved.state) }
  fork.engine.adopt(fork.doc as never)
  local(fork, (d) => { post(d, GENERAL, BEN, 'written offline', undefined, 11) })
  // rejoin: state snapshots cross, as the session's snap frame does
  const fromFork = { doc: clone(fork.doc), state: clone(fork.engine.toJSON()) }
  deliver(fork, oa)
  a.engine.mergeSnapshot(a.doc as never, fromFork.doc as never, fromFork.state)
  ok(texts(a.doc).includes('written offline'), 'the offline message reaches the room')
  ok(texts(fork.doc).includes('while ben was away'), 'and the room\'s message reaches the fork')
  ok(view(a.doc) === view(fork.doc), 'both converge')
}

// ---- identity never travels ------------------------------------------------------
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { d.docId = 'someone-else'; d.readonly = true; d.title = 'Renamed' })
  deliver(b, oa)
  ok(b.doc.docId === 'doc-rig' && b.doc.readonly === undefined, 'a peer cannot change this file\'s identity or lock it')
  ok(b.doc.title === 'Renamed', 'while the title, which is content, does travel')
}

// ---- mentions: an edit that changes the text and who it names --------------------
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { post(d, GENERAL, ANA, 'ask @Ben', undefined, 3, [BEN.by]) })
  deliver(b, oa)
  const id = a.doc.channels[0].messages.at(-1)!.id
  const got = b.doc.channels[0].messages.at(-1)!
  ok(JSON.stringify(got.mentions) === JSON.stringify([BEN.by]) && view(a.doc) === view(b.doc), 'a message arrives with the people it mentions')
  const e1 = local(a, (d) => { editMessage(d, id, 'ask @Ben and @Cy', 4, [BEN.by, 'u-cy']) })
  deliver(b, e1)
  ok(JSON.stringify(b.doc.channels[0].messages.at(-1)!.mentions) === JSON.stringify([BEN.by, 'u-cy']) && b.doc.channels[0].messages.at(-1)!.text === 'ask @Ben and @Cy',
    'an edit that changes the text and the mentions arrives with both')
  ok(view(a.doc) === view(b.doc), 'and the two replicas converge')
  // two people edit the same message at once: one list wins everywhere
  const ea = local(a, (d) => { editMessage(d, id, 'ask @Cy', 5, ['u-cy']) })
  const eb = local(b, (d) => { editMessage(d, id, 'ask @Ben and @Cy please', 5, [BEN.by, 'u-cy']) })
  deliver(a, eb); deliver(b, ea)
  ok(view(a.doc) === view(b.doc), 'concurrent edits to the text and the mentions converge')
  const e2 = local(a, (d) => { editMessage(d, id, 'ask nobody', 6, []) })
  deliver(b, e2)
  ok(!('mentions' in b.doc.channels[0].messages.at(-1)!) && view(a.doc) === view(b.doc), 'an edit that removes every mention removes the field on both')
}

// ---- files: the pool merges per key ----------------------------------------------
{
  const file = (key: string, n: number): NewFile => ({ key, name: key + '.bin', mime: 'application/octet-stream', size: n, dataUri: bytesToAsset(new Uint8Array(n).fill(key.length)) })
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { post(d, GENERAL, ANA, 'mine', undefined, 5, undefined, [file('sA', 100)]) })
  const ob = local(b, (d) => { post(d, GENERAL, BEN, 'and mine', undefined, 5, undefined, [file('sBB', 200)]) })
  deliver(a, ob); deliver(b, oa)
  const held = (d: TalkDoc): string => ['sA', 'sBB'].map((k) => assetBytes(d, k)?.length ?? 0).join()
  ok(held(a.doc) === '100,200' && held(b.doc) === '100,200' && texts(a.doc).length === 3 && texts(b.doc).join() === texts(a.doc).join(), `two people attaching at once keep both messages and both files (${held(a.doc)})`)
  const mine = a.doc.channels[0].messages.find((m) => m.text === 'mine')!
  deliver(b, local(a, (d) => { deleteMessage(d, mine.id) }))
  ok(held(b.doc) === '0,200', 'deleting the message drops its bytes from the other copy too')
  // a file over the inline limit leaves the bytes to the blob route
  const big = local(a, (d) => { post(d, GENERAL, ANA, 'big', undefined, 6, undefined, [file('sBIG', BLOB_INLINE_MAX)]) })
  deliver(b, big)
  const got = b.doc.channels[0].messages.find((m) => m.text === 'big')
  ok(JSON.stringify(big).length < 2000 && !!got && filesOf(got)[0].key === 'sBIG' && assetBytes(b.doc, 'sBIG') === null, 'a large file\'s bytes are not in the ops: the message arrives naming bytes this copy does not hold yet')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
