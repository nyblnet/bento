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
//
// PINS are the second per-key map. Their rows: two concurrent pins both
// survive, a pin racing an unpin converges, a pin racing its message's delete
// converges and leaves no pin. Mutants, both IN the rig and both asserted:
//   · the shape with `pins` classed content but NOT listed as a map → one of
//     two concurrent pins is lost (so the rows measure the binding);
//   · a replica on the shape as it was BEFORE pins (maps = reacts only)
//     receives a pin as a literal top-level "pins.<id>" key, which parseDoc
//     folds back (the mixed-version hazard, measured rather than asserted).
// Mutant applied by hand (2026-11-30), judged by exit code: in
// talk/src/docclass.ts make DOC_MAPS `['reacts']` again → 4 rows go red here
// ("pins are a per-key map", "two people pinning different messages at once:
// both pins survive", "on both replicas, in one order", "a pin racing an unpin
// of another message keeps both changes"), and the model rig's "reactions and
// pins are content, merged per key" with them.
//
// VOTES are the third (poll votes, model.ts rule 5). Rows: a poll reaches the
// other copy whole; two people voting in one poll at once both count; one
// person switching their single choice leaves one vote everywhere; a vote
// racing the poll's delete leaves nothing counted; a copy on the shape from
// before votes writes a literal "votes.<key>" that parseDoc folds back. The
// mutant (votes classed content, not a map) loses one of two concurrent
// votes, so the rows measure the binding.
//
// DISAPPEARING MESSAGES. A channel's `ttl` reaches the other copy; an expired
// message is a delete like any other, so it wins over a concurrent edit; a
// copy that was offline and still holds an expired message, merged back,
// leaves it gone on both; a message posted offline with an old time, merged
// in, is expired by the copy that receives it; a reaction made to a message
// while it expired elsewhere is dropped by the rule re-run after the merge.
// Mutant IN the rig: the same merge with the sweep NOT re-run after it keeps
// that reaction (and the late message) — so the rows measure the re-run.
// Two people changing the setting at once leave both copies agreeing, and the
// change told (`ttlSet`) names the person whose value is in force or nobody;
// a second mutant, who and when as separate fields, names the wrong person.
//
// ARCHIVE is a field of the channel, which the engine keeps one register per
// (channel, key): an archive racing a post into that channel, a rename, and
// another archive or an unarchive all converge, and the post is kept. The
// first row also pins the op itself (one `set` of `archived` on the channel),
// so a change that moved the field elsewhere is seen here first.

import { messageGone, SyncState, TALK_SHAPE, SyncEngine, shape } from '../talk/src/sync/crdt.ts'
import type { Op } from '../talk/src/sync/crdt.ts'
import { BLOB_INLINE_MAX } from '../talk/src/sync/crdt.ts'
import {
  emptyDoc, post, editMessage, deleteMessage, toggleReact, reactionsOf, addChannel, deleteChannel,
  renameChannel, GENERAL, bytesToAsset, assetBytes, filesOf, type TalkDoc, type NewFile,
  togglePin, pinsOf, isPinned, dropDanglingPins, parseDoc,
  createPoll, vote, tally, pollOf,
  setTtl, ttlChange, ttlOf, expire, danglingReacts, adoptTtl, dropParked, DAY,
  archiveChannel, unarchiveChannel, isArchived, channelOf,
} from '../talk/src/model.ts'
import { TALK_FIELDS, DOC_MAPS } from '../talk/src/docclass.ts'
import { readHistory, applyImport } from '../talk/src/import.ts'
import { writeSeen, clearSeen, readersOf, seenBy, dropDanglingSeen, seenKey } from '../talk/src/receipts.ts'
import { setPreviewText } from '../talk/src/preview.ts'
import { forwardMessage, forwardOf, fwdOf } from '../talk/src/forward.ts'
import { FileKeeper, applyPlan } from '../talk/src/keep.ts'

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
  for (const f of ['pins', 'votes']) {
    const p = c[f] as Record<string, unknown> | undefined
    if (!p) continue
    if (!Object.keys(p).length) delete c[f]
    else c[f] = Object.fromEntries(Object.keys(p).sort().map((k) => [k, p[k]]))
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
/** a local change: mutate, tidy as the store does, diff against the
 *  before-image, return the ops */
function local(r: Replica, fn: (d: TalkDoc) => void): Op[] {
  const before = clone(r.doc)
  fn(r.doc)
  dropDanglingPins(r.doc, (id) => messageGone(r.engine, id))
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

// ---- pins: two people, two messages --------------------------------------------
const pinSeed = (): TalkDoc => {
  const d = seed()
  post(d, GENERAL, BEN, 'second', undefined, 1001)
  return d
}
const pinned = (d: TalkDoc): string => pinsOf(d, GENERAL).map((p) => `${p.message.text}:${p.by}`).join()
ok(TALK_SHAPE.maps.has('pins'), 'pins are a per-key map')
{
  const [a, b] = pair(pinSeed())
  const [m1, m2] = a.doc.channels[0].messages.map((m) => m.id)
  const oa = local(a, (d) => { togglePin(d, m1, ANA.by, 10) })
  const ob = local(b, (d) => { togglePin(d, m2, BEN.by, 11) })
  ok(oa.length === 1 && oa[0].op === 'set' && (oa[0] as { k: string }).k === `pins.${m1}`, 'a pin is one set on its own key of the map')
  deliver(a, ob); deliver(b, oa)
  ok(pinsOf(a.doc, GENERAL).length === 2, `two people pinning different messages at once: both pins survive (${pinned(a.doc)})`)
  ok(view(a.doc) === view(b.doc) && pinned(a.doc) === pinned(b.doc) && pinned(b.doc) === `second:${BEN.by},first:${ANA.by}`, 'on both replicas, in one order')

  // a pin racing an unpin of ANOTHER message: neither undoes the other
  const ua = local(a, (d) => { togglePin(d, m2, ANA.by, 20) })   // Ana unpins Ben's
  const ub = local(b, (d) => { togglePin(d, m1, BEN.by, 21) })   // Ben unpins Ana's
  deliver(a, ub); deliver(b, ua)
  ok(pinsOf(a.doc, GENERAL).length === 0 && view(a.doc) === view(b.doc), 'two unpins of different messages at once both land')
  const pa = local(a, (d) => { togglePin(d, m1, ANA.by, 30) })
  deliver(b, pa)
  const pb = local(b, (d) => { togglePin(d, m2, BEN.by, 31) })   // Ben pins the other
  const ra = local(a, (d) => { togglePin(d, m1, ANA.by, 32) })   // while Ana takes hers back
  deliver(a, pb); deliver(b, ra)
  ok(pinned(a.doc) === `second:${BEN.by}` && view(a.doc) === view(b.doc), 'a pin racing an unpin of another message keeps both changes')
}

// ---- pins: a pin racing an unpin of the SAME message ------------------------------
{
  const [a, b] = pair(pinSeed())
  const m1 = a.doc.channels[0].messages[0].id
  const first = local(a, (d) => { togglePin(d, m1, ANA.by, 10) })
  deliver(b, first)
  // Ana unpins it; Ben, not having seen that, unpins and pins it again (his own pin)
  const ua = local(a, (d) => { togglePin(d, m1, ANA.by, 20) })
  const ub1 = local(b, (d) => { togglePin(d, m1, BEN.by, 21) })
  const ub2 = local(b, (d) => { togglePin(d, m1, BEN.by, 22) })
  deliver(a, ub1); deliver(a, ub2); deliver(b, ua)
  ok(view(a.doc) === view(b.doc), 'a pin racing an unpin of the same message converges')
  ok(isPinned(a.doc, m1) === isPinned(b.doc, m1) && (!isPinned(a.doc, m1) || pinned(a.doc) === `first:${BEN.by}`),
    `to one answer on both: ${isPinned(a.doc, m1) ? 'pinned, by the later writer' : 'unpinned'}`)
  // the plain case: both press Pin on an unpinned message at once
  const [c, e] = pair(pinSeed())
  const same = c.doc.channels[0].messages[0].id
  const oc = local(c, (d) => { togglePin(d, same, ANA.by, 10) })
  const oe = local(e, (d) => { togglePin(d, same, BEN.by, 10) })
  deliver(c, oe); deliver(e, oc)
  ok(view(c.doc) === view(e.doc) && pinsOf(c.doc, GENERAL).length === 1, 'two people pinning the same message at once leave one pin, the same on both')
}

// ---- pins: a pin racing its message's delete ---------------------------------------
{
  const [a, b] = pair(pinSeed())
  const [m1, m2] = a.doc.channels[0].messages.map((m) => m.id)
  const oa = local(a, (d) => { togglePin(d, m1, ANA.by, 10) })
  const ob = local(b, (d) => { deleteMessage(d, m1) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'a pin racing its message\'s delete converges')
  ok(pinsOf(a.doc, GENERAL).length === 0 && pinsOf(b.doc, GENERAL).length === 0 && texts(a.doc).join() === 'second', 'the message stays deleted and nothing is listed as pinned')
  ok(Object.hasOwn(a.doc.pins ?? {}, m1) && Object.hasOwn(b.doc.pins ?? {}, m1), 'the merge itself leaves the pin\'s entry behind on both (the next row removes it)')
  // the next pin, unpin or delete by anyone drops it, and that travels
  const next = local(b, (d) => { togglePin(d, m2, BEN.by, 20) })
  deliver(a, next)
  ok(!Object.hasOwn(a.doc.pins ?? {}, m1) && !Object.hasOwn(b.doc.pins ?? {}, m1) && view(a.doc) === view(b.doc) && pinned(a.doc) === `second:${BEN.by}`,
    'and the next pin by anyone drops it for everyone: no pin is left for the deleted message')
  // a delete of an already pinned message takes the pin with it, in the same change
  const [c, e] = pair(pinSeed())
  const gone = c.doc.channels[0].messages[0].id
  deliver(e, local(c, (d) => { togglePin(d, gone, ANA.by, 10) }))
  ok(isPinned(e.doc, gone), 'a pin arrives')
  const del = local(e, (d) => { deleteMessage(d, gone) })
  deliver(c, del)
  ok(view(c.doc) === view(e.doc) && Object.keys(c.doc.pins ?? {}).length === 0, 'deleting a pinned message removes its pin on every replica')
}

// ---- pins: a pin that arrives before its message ------------------------------------
// Delivery is ordered per author only. Cy has Ana's pin and not yet the
// message of Ben's it pins, and changes something else meanwhile. Mutant (by
// hand, 2026-11-30): in sync/crdt.ts make messageGone answer true → red.
{
  const s = pinSeed()
  const [ana, ben] = pair(s)
  const [cy] = pair(s)
  ;(cy.engine as unknown as { actor: string }).actor = 'cy'
  let id = ''
  const msg = local(ben, (d) => { id = post(d, GENERAL, BEN, 'new from ben', undefined, 5000)!.id })
  deliver(ana, msg)
  const pin = local(ana, (d) => { togglePin(d, id, ANA.by, 5001) })
  deliver(cy, pin); deliver(ben, pin)
  const early = isPinned(cy.doc, id) && !cy.doc.channels[0].messages.some((m) => m.id === id)
  const first = cy.doc.channels[0].messages[0].id
  const busy = local(cy, (d) => { togglePin(d, first, 'u-cy', 5002) })
  const more = local(cy, (d) => { const x = post(d, GENERAL, ANA, 'temp', undefined, 5003)!; deleteMessage(d, x.id) })
  for (const r of [ana, ben]) { deliver(r, busy); deliver(r, more) }
  deliver(cy, msg)
  ok(early, 'a pin can arrive before its message')
  ok([ana, ben, cy].every((r) => isPinned(r.doc, id) && isPinned(r.doc, first) && pinsOf(r.doc, GENERAL).length === 2) && view(ana.doc) === view(ben.doc) && view(ben.doc) === view(cy.doc),
    'and a change made meanwhile does not unpin it: all three copies keep both pins')
  // and the map still does not grow: deleted, its leftover goes, on every copy
  const del = local(ben, (d) => { deleteMessage(d, id) })
  deliver(cy, del)
  // (Ana's clock runs ahead first, so her pin outranks the delete's unpin)
  const ahead = local(ana, (d) => { for (let i = 0; i < 5; i++) post(d, GENERAL, ANA, 'ahead', undefined, 5010 + i) })
  const raced = [...ahead, ...local(ana, (d) => { togglePin(d, id, ANA.by, 5004); togglePin(d, id, ANA.by, 5005) })]
  deliver(ana, del); deliver(ben, raced); deliver(cy, raced)
  const left = Object.hasOwn(ben.doc.pins ?? {}, id)
  const tidy = local(cy, (d) => { d.title = 'anything' })
  deliver(ana, tidy); deliver(ben, tidy)
  ok(left && [ana, ben, cy].every((r) => !Object.hasOwn(r.doc.pins ?? {}, id)), 'once its message is known deleted, the next change by anyone drops a leftover pin everywhere')
  // a channel's delete counts for a message posted into it that nobody had seen
  const [x, y] = pair(pinSeed())
  let room = ''
  deliver(y, local(x, (d) => { room = addChannel(d, 'room')!.id }))
  let late = ''
  const posted = local(x, (d) => { late = post(d, room, ANA, 'late', undefined, 1)!.id; togglePin(d, late, ANA.by, 2) })
  const gone = local(y, (d) => { deleteChannel(d, room) })
  deliver(y, posted); deliver(x, gone)
  deliver(x, local(y, (d) => { d.title = 'after' }))
  ok(!Object.hasOwn(y.doc.pins ?? {}, late) && !Object.hasOwn(x.doc.pins ?? {}, late), 'so is the pin of a message whose channel was deleted as it was posted')
}

// ---- the mutant: pins as ONE value must lose one ------------------------------------
// Same engine, same class map, same edits as the first pins block, but `pins`
// is not listed as a map: it is content, so it syncs, as a single
// last-writer-wins register.
{
  const WRONG = shape('channels', 'messages', 'text', ['reacts'], TALK_FIELDS)
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  const [a, b] = pair(pinSeed(), Wrong)
  const [m1, m2] = a.doc.channels[0].messages.map((m) => m.id)
  const oa = local(a, (d) => { togglePin(d, m1, ANA.by, 10) })
  const ob = local(b, (d) => { togglePin(d, m2, BEN.by, 11) })
  deliver(a, ob); deliver(b, oa)
  const n = pinsOf(a.doc, GENERAL).length
  ok(n === 1 && view(a.doc) === view(b.doc), `mutant (pins not a map) loses a pin: ${n} of 2 survive — so the rows above are measuring the binding`)
}

// ---- mixed versions: a copy on the shape from before pins ----------------------------
// What a build that predates the map does with a pin it is sent, and what
// opening its saved file with this build does about it.
{
  const { pins: _pins, ...BEFORE_PINS } = TALK_FIELDS
  void _pins
  const OLD = shape('channels', 'messages', 'text', ['reacts'], BEFORE_PINS)
  class Old extends SyncEngine { constructor(actor: string) { super(actor, OLD) } }
  const s = pinSeed()
  const [a] = pair(s)
  const [, old] = pair(s, Old)
  const m1 = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { togglePin(d, m1, ANA.by, 10) })
  deliver(old, oa)
  const literal = `pins.${m1}`
  ok(Object.hasOwn(old.doc, literal) && old.doc.pins === undefined,
    `a copy on the older shape writes the pin as a literal top-level key (${JSON.stringify(Object.keys(old.doc).filter((k) => k.startsWith('pins')))})`)
  ok(pinsOf(old.doc, GENERAL).length === 0, 'where nothing reads it as a pin')
  const quiet = local(old, (d) => { post(d, GENERAL, BEN, 'from the older copy', undefined, 12) })
  ok(!quiet.some((o) => o.op === 'set' && String((o as { k?: string }).k).startsWith('pins')), 'and that copy never sends the key back')
  const reopened = parseDoc(JSON.stringify(old.doc))
  ok(reopened.ok && !Object.hasOwn(reopened.doc, literal) && pinned(reopened.doc) === `first:${ANA.by}` && reopened.repaired.length === 1,
    'opening its saved file with this build folds the key back into the map: the pin is listed again')
}

// ---- any emoji as a reaction: two people, new emoji, at once ------------------
// A reaction key now carries any emoji: ZWJ sequences, flags, tag sequences.
// Each key must still merge on its own. Mutant (by hand, 2026-12-21): DOC_MAPS
// without 'reacts' → both rows go red (one writer's emoji is lost).
{
  const [a, b] = pair(seed())
  const id = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { toggleReact(d, id, '🦊', ANA.by, 1); toggleReact(d, id, '🏴󠁧󠁢󠁳󠁣󠁴󠁿', ANA.by, 2) })
  const ob = local(b, (d) => { toggleReact(d, id, '👩‍💻', BEN.by, 1); toggleReact(d, id, '🦊', BEN.by, 3) })
  deliver(a, ob); deliver(b, oa)
  const got = (d: TalkDoc): string => reactionsOf(d, id).map((r) => `${r.emoji}:${r.by.length}`).sort().join(' ')
  ok(got(a.doc) === ['🦊:2', '🏴󠁧󠁢󠁳󠁣󠁴󠁿:1', '👩‍💻:1'].sort().join(' '), `two people adding new emoji at once: every one survives (${got(a.doc)})`)
  const order = (d: TalkDoc): string => reactionsOf(d, id).map((r) => r.emoji).join()
  ok(view(a.doc) === view(b.doc) && got(b.doc) === got(a.doc) && order(a.doc) === order(b.doc), `on both replicas, drawn in one order (${order(a.doc)})`)
}

// ---- votes: polls on the merge --------------------------------------------------------
const pollSeed = (): { d: TalkDoc; id: string; multi: string } => {
  const d = seed()
  const id = createPoll(d, GENERAL, ANA, 'Lunch?', ['Pizza', 'Sushi'], false, undefined, 1001)!.id
  const multi = createPoll(d, GENERAL, BEN, 'Days?', ['Mon', 'Tue', 'Wed'], true, undefined, 1002)!.id
  return { d, id, multi }
}
const counts = (d: TalkDoc, id: string): string => tally(d, id)?.options.map((o) => o.by.join('+') || '-').join('|') ?? 'none'
ok(TALK_SHAPE.maps.has('votes'), 'poll votes are a per-key map')
{
  const [a, b] = pair(seed())
  const op = local(a, (d) => { createPoll(d, GENERAL, ANA, 'Lunch?', ['Pizza', 'Sushi'], true, undefined, 2000) })
  deliver(b, op)
  const got = b.doc.channels[0].messages.find((m) => m.text === 'Lunch?')
  ok(!!got && JSON.stringify(pollOf(got)) === '{"q":"Lunch?","options":["Pizza","Sushi"],"multi":true}' && view(a.doc) === view(b.doc), 'a poll reaches the other copy whole: its question, its options, multiple choice')
}
{
  const { d, id, multi } = pollSeed()
  const [a, b] = pair(d)
  const oa = local(a, (x) => { vote(x, id, 0, ANA.by, 10) })
  const ob = local(b, (x) => { vote(x, id, 1, BEN.by, 11) })
  ok(oa.length === 1 && oa[0].op === 'set' && (oa[0] as { k: string }).k === `votes.${id} 0 ${ANA.by}`, 'a vote is one set on its own key of the map')
  deliver(a, ob); deliver(b, oa)
  ok(counts(a.doc, id) === `${ANA.by}|${BEN.by}` && view(a.doc) === view(b.doc), `two people voting in one poll at once: both votes count, on both copies (${counts(a.doc, id)})`)
  // and in a multiple-choice poll, the same option at once
  const ma = local(a, (x) => { vote(x, multi, 2, ANA.by, 20); vote(x, multi, 0, ANA.by, 21) })
  const mb = local(b, (x) => { vote(x, multi, 2, BEN.by, 22) })
  deliver(a, mb); deliver(b, ma)
  ok(counts(a.doc, multi) === `${ANA.by}|-|${ANA.by}+${BEN.by}` && counts(b.doc, multi) === counts(a.doc, multi) && view(a.doc) === view(b.doc),
    `two people picking the same option of a multiple-choice poll at once both count (${counts(b.doc, multi)})`)
  // single choice: one person switches; the other copy sees one vote, the new one
  const sw = local(a, (x) => { vote(x, id, 1, ANA.by, 30) })
  ok(sw.length === 2, 'switching a single choice is two changes: the old key removed, the new one set')
  const ob2 = local(b, (x) => { vote(x, id, 0, BEN.by, 31) })
  deliver(b, sw); deliver(a, ob2)
  ok(counts(a.doc, id) === `${BEN.by}|${ANA.by}` && counts(b.doc, id) === counts(a.doc, id) && view(a.doc) === view(b.doc) && Object.keys(a.doc.votes!).filter((k) => k.startsWith(id + ' ')).length === 2,
    `one person switching while another switches too: each counts once, for their new choice, everywhere (${counts(a.doc, id)})`)
}
{
  // one person on two copies voting differently at once: two keys, one count
  const { d, id } = pollSeed()
  const [a, b] = pair(d)
  const oa = local(a, (x) => { vote(x, id, 0, ANA.by, 40) })
  const ob = local(b, (x) => { vote(x, id, 1, ANA.by, 41) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc) && tally(a.doc, id)!.voters === 1 && counts(a.doc, id) === `-|${ANA.by}` && counts(b.doc, id) === counts(a.doc, id),
    'one person voting differently on two copies at once counts once, the same on both (the latest)')
}
{
  // a vote racing the poll's delete
  const { d, id } = pollSeed()
  const [a, b] = pair(d)
  const oa = local(a, (x) => { deleteMessage(x, id) })
  const ob = local(b, (x) => { vote(x, id, 0, BEN.by, 50) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc) && tally(a.doc, id) === undefined && !texts(a.doc).includes('Lunch?'), 'a vote racing its poll\'s delete: the poll stays deleted on both, and nothing is counted')
  const oc = local(a, (x) => { deleteMessage(x, a.doc.channels[0].messages.find((m) => m.text === 'Days?')!.id) })
  deliver(b, oc)
  ok(view(a.doc) === view(b.doc) && !Object.keys(b.doc.votes ?? {}).some((k) => !k.startsWith(id + ' ')), 'deleting a poll with no race removes its votes on every copy')
}
{
  // the mutant: votes as ONE value must lose one
  const WRONG = shape('channels', 'messages', 'text', ['reacts', 'pins'], TALK_FIELDS)
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  const { d, id } = pollSeed()
  const [a, b] = pair(d, Wrong)
  const oa = local(a, (x) => { vote(x, id, 0, ANA.by, 10) })
  const ob = local(b, (x) => { vote(x, id, 1, BEN.by, 11) })
  deliver(a, ob); deliver(b, oa)
  const n = tally(a.doc, id)!.voters
  ok(n === 1 && view(a.doc) === view(b.doc), `mutant (votes not a map) loses a vote: ${n} of 2 survive — so the rows above are measuring the binding`)
}
{
  // a copy on the shape from before votes
  const { votes: _votes, ...BEFORE_VOTES } = TALK_FIELDS
  void _votes
  const OLD = shape('channels', 'messages', 'text', ['reacts', 'pins'], BEFORE_VOTES)
  class Old extends SyncEngine { constructor(actor: string) { super(actor, OLD) } }
  const { d, id } = pollSeed()
  const [a] = pair(d)
  const [, old] = pair(d, Old)
  deliver(old, local(a, (x) => { vote(x, id, 1, ANA.by, 10) }))
  const literal = `votes.${id} 1 ${ANA.by}`
  ok(Object.hasOwn(old.doc, literal) && old.doc.votes === undefined && old.doc.channels[0].messages.some((m) => m.text === 'Lunch?'),
    'a copy on the older shape shows the poll as its question and writes the vote as a literal top-level key')
  const quiet = local(old, (x) => { post(x, GENERAL, BEN, 'from the older copy', undefined, 12) })
  ok(!quiet.some((o) => o.op === 'set' && String((o as { k?: string }).k).startsWith('votes')), 'and never sends the key back')
  const reopened = parseDoc(JSON.stringify(old.doc))
  ok(reopened.ok && !Object.hasOwn(reopened.doc, literal) && counts(reopened.doc, id) === `-|${ANA.by}`, 'opening its saved file with this build folds the vote back into the map: it counts again')
}

// ---- disappearing messages ------------------------------------------------------
{
  const NOW = 1000 + 10 * DAY
  /** what main.ts runs on every copy: the rule, then reactions left to a message the engine knows is deleted */
  const sweep = (r: Replica, now = NOW): Op[] => local(r, (d) => {
    expire(d, now)
    for (const k of danglingReacts(d, (id) => messageGone(r.engine, id))) delete d.reacts![k]
  })
  const ttlSeed = (): TalkDoc => {
    const d = seed() // 'first', at 1000
    post(d, GENERAL, ANA, 'recent', undefined, NOW - 1000)
    return d
  }
  const has = (d: TalkDoc, text: string): boolean => texts(d).includes(text)

  // the setting reaches the other copy
  {
    const [a, b] = pair(ttlSeed())
    const oa = local(a, (d) => { setTtl(d, GENERAL, 7 * DAY, ANA.by, NOW) })
    deliver(b, oa)
    const cb = b.doc.channels[0]
    ok(cb.ttl === 7 * DAY && JSON.stringify(ttlChange(cb)) === JSON.stringify({ ttl: 7 * DAY, by: ANA.by, at: NOW }) && view(a.doc) === view(b.doc),
      'a channel\'s ttl, who set it and when reach the other copy')
  }

  // two people change it at once: Ana turns it off, Ben sets 30 days. Each
  // actor order and each head start, so every way the registers can resolve
  // is met. Whatever wins, both copies agree, and the change told names the
  // person whose value is in force, or nobody.
  {
    let told = 0
    for (const [an, bn] of [['ana', 'zed'], ['zed', 'ana']]) {
      for (const lead of [0, 1, 2]) {
        const s = ttlSeed()
        setTtl(s, GENERAL, 7 * DAY, ANA.by, 1)
        const mk = (name: string): Replica => { const doc = clone(s); const engine = new SyncState(name); engine.adopt(doc as never); return { name, doc, engine } }
        const a = mk(an), b = mk(bn), c = mk('cat')
        // a head start on Ana's clock: a third copy's changes, which Ben has not seen yet
        for (let i = 0; i < lead; i++) deliver(a, local(c, (d) => { d.channels[0].topic = `t${i}` }))
        const oa = local(a, (d) => { setTtl(d, GENERAL, 0, ANA.by, NOW + 1) })
        const ob = local(b, (d) => { setTtl(d, GENERAL, 30 * DAY, BEN.by, NOW) })
        deliver(a, ob); deliver(b, oa)
        const ca = a.doc.channels[0], cb = b.doc.channels[0]
        const ch = ttlChange(ca)
        const right = !ch || (ch.ttl === 0 ? ch.by === ANA.by : ch.by === BEN.by)
        if (ch) told++
        ok(ttlOf(ca) === ttlOf(cb) && JSON.stringify(ttlChange(ca)) === JSON.stringify(ttlChange(cb)) && right,
          `a race between turning it off and setting 30 days (${an}/${bn}, head start ${lead}): the copies agree, and no one is named for the other's change (${ttlOf(ca) ? '30 days' : 'off'}, told: ${ch ? ch.by : 'nobody'})`)
      }
    }
    ok(told > 0, `and the change is still told whenever the record matches (${told} of 6)`)

    // Mutant IN the rig: the first shape of this feature, who and when as two
    // more fields of their own (\`ttlBy\`, \`ttlAt\`), each its own register.
    // Ana turning it off does not rewrite \`ttlBy\` (still hers), so her change
    // is one op shorter than Ben's, and the registers split: Ben is named for
    // turning it off. So the rows above would see that shape.
    let wrong = 0
    for (const [an, bn] of [['ana', 'zed'], ['zed', 'ana']]) {
      const old = (d: TalkDoc, ttl: number, by: string, at: number): void => {
        const c = d.channels[0] as Record<string, unknown>
        if (ttl) c.ttl = ttl
        else delete c.ttl
        c.ttlBy = by; c.ttlAt = at
      }
      const s = ttlSeed()
      old(s, 7 * DAY, ANA.by, 1)
      const mk = (name: string): Replica => { const doc = clone(s); const engine = new SyncState(name); engine.adopt(doc as never); return { name, doc, engine } }
      const a = mk(an), b = mk(bn)
      const oa = local(a, (d) => { old(d, 0, ANA.by, NOW + 1) })
      const ob = local(b, (d) => { old(d, 30 * DAY, BEN.by, NOW) })
      deliver(a, ob); deliver(b, oa)
      const c = a.doc.channels[0]
      if ((c.ttl === undefined) !== (c.ttlBy === ANA.by)) wrong++
    }
    ok(wrong > 0, `mutant (who and when as separate fields): a race names the wrong person (${wrong} of 2) — so the rows above measure the single record`)
  }

  // an offline copy that still holds an expired message, merged back
  {
    const s = ttlSeed()
    setTtl(s, GENERAL, 7 * DAY, ANA.by, 1)
    const [a, b] = pair(s)
    const ea = sweep(a)                                                   // Ana's copy expires 'first'
    const ob = local(b, (d) => { post(d, GENERAL, BEN, 'written offline', undefined, NOW) }) // Ben, offline, never swept
    ok(!has(a.doc, 'first') && has(b.doc, 'first'), 'one copy has expired a message the offline one still holds')
    deliver(a, ob); deliver(b, ea)
    ok(!has(a.doc, 'first') && !has(b.doc, 'first'), 'merged back both ways, it is gone on both')
    ok(has(a.doc, 'written offline') && has(b.doc, 'written offline') && view(a.doc) === view(b.doc), 'what the offline copy wrote is kept, and the copies agree')
  }

  // the offline copy EDITED the message as it expired elsewhere
  {
    const s = ttlSeed()
    setTtl(s, GENERAL, 7 * DAY, ANA.by, 1)
    const [a, b] = pair(s)
    const id = a.doc.channels[0].messages[0].id
    const ea = sweep(a)
    const ob = local(b, (d) => { editMessage(d, id, 'first, edited while it expired', NOW) })
    deliver(a, ob); deliver(b, ea)
    ok(!JSON.stringify(a.doc).includes('edited while it expired') && view(a.doc) === view(b.doc), 'an edit racing its expiry does not bring it back')
  }

  // a SAVED FILE that still holds it, reopened and merged as the session's
  // snapshot exchange does — its snapshot goes out at hello, before its sweep
  {
    const s = ttlSeed()
    setTtl(s, GENERAL, 7 * DAY, ANA.by, 1)
    const [a, b] = pair(s)
    const saved = { doc: clone(b.doc), state: clone(b.engine.toJSON()) }
    const ea = sweep(a)
    const fork: Replica = { name: 'ben2', doc: saved.doc, engine: SyncState.fromJSON('ben2', saved.state) }
    fork.engine.adopt(fork.doc as never)
    const snap = { doc: clone(fork.doc), state: clone(fork.engine.toJSON()) }
    a.engine.mergeSnapshot(a.doc as never, snap.doc as never, snap.state)
    const afterSnap = has(a.doc, 'first')
    const fa = sweep(a)                 // the rule, re-run after the merge
    const ef = sweep(fork)              // and the reopened file's own, on load
    deliver(fork, ea); deliver(fork, fa); deliver(a, ef)
    ok(!has(a.doc, 'first') && !has(fork.doc, 'first') && view(a.doc) === view(fork.doc),
      `a saved file that still held it, reopened and merged back, leaves it gone on both (after the snapshot alone: ${afterSnap ? 'back, until the rule re-ran' : 'already gone'})`)
  }

  // a message posted OFFLINE with an old time, which the other copy never saw
  {
    const s = ttlSeed()
    setTtl(s, GENERAL, DAY, ANA.by, 1)
    const [a, b] = pair(s)
    const e0 = sweep(a); const eb = sweep(b) // both copies are clean
    deliver(a, eb); deliver(b, e0)
    const ob = local(b, (d) => { post(d, GENERAL, BEN, 'old news', undefined, NOW - 2 * DAY) })
    deliver(a, ob)
    ok(has(a.doc, 'old news'), 'a message that was already older than the ttl arrives (the merge itself keeps what it is sent)')
    const ea = sweep(a) // the rule, re-run after the merge
    deliver(b, ea)
    ok(!has(a.doc, 'old news') && !has(b.doc, 'old news') && view(a.doc) === view(b.doc), 're-run after the merge, the rule removes it, on both copies')
  }

  // a reaction made to a message while it expired elsewhere
  const raced = (rerun: boolean): { a: TalkDoc; b: TalkDoc } => {
    const s = ttlSeed()
    setTtl(s, GENERAL, 7 * DAY, ANA.by, 1)
    const [a, b] = pair(s)
    const id = a.doc.channels[0].messages[0].id
    const ea = sweep(a)
    const rb = local(b, (d) => { toggleReact(d, id, '👍', BEN.by, NOW) })
    deliver(a, rb); deliver(b, ea)
    if (rerun) { const fa = sweep(a); deliver(b, fa); const fb = sweep(b); deliver(a, fb) }
    return { a: a.doc, b: b.doc }
  }
  {
    const { a, b } = raced(true)
    ok(!has(a, 'first') && !has(b, 'first'), 'a reaction made while its message expired does not bring the message back')
    ok(!Object.keys(a.reacts ?? {}).length && !Object.keys(b.reacts ?? {}).length && view(a) === view(b),
      'and the reaction itself is dropped on both copies once the rule runs after the merge')
    const m = raced(false)
    ok(Object.keys(m.a.reacts ?? {}).length === 1, 'mutant (no re-run after the merge): the reaction is left behind — so the row above measures the re-run')
  }

  // an older build: no ttl knowledge, keeps the field, expires nothing
  {
    const s = ttlSeed()
    const [a, old] = pair(s)
    const oa = local(a, (d) => { setTtl(d, GENERAL, DAY, ANA.by, NOW) })
    deliver(old, oa)
    ok(old.doc.channels[0].ttl === DAY && has(old.doc, 'first'),
      'a copy that never runs the rule keeps the field and the message (an older build: the documented limit)')
    const back = parseDoc(JSON.stringify(old.doc))
    ok(back.ok && back.doc.channels[0].ttl === DAY, 'and its saved file still says the channel\'s messages disappear')
  }
}

// ---- an imported history racing a post ------------------------------------------------
// Import history… is one local change that adds channels. It must reach the
// other copy whole (channels, messages, the additive `imported` mark, `re`)
// while that copy posts into a channel both have, and both must survive.
{
  const [a, b] = pair(seed())
  const dce = { channel: { name: 'from-discord' }, messages: [
    { id: '1', timestamp: '2024-03-01T10:00:00Z', content: 'old <b>one</b>', author: { id: '7', name: 'cat' } },
    { id: '2', timestamp: '2024-03-01T10:01:00Z', content: 'old reply', author: { id: '8', name: 'dog' }, reference: { messageId: '1' } },
  ] }
  const read = await readHistory(new TextEncoder().encode(JSON.stringify(dce)), 'x.json')
  if (!read.ok) throw new Error('fixture did not read: ' + JSON.stringify(read.error))
  const oa = local(a, (d) => { applyImport(d, read.plan) })
  const ob = local(b, (d) => { post(d, GENERAL, BEN, 'posted while ana imported', undefined, 3000) })
  deliver(a, ob); deliver(b, oa)
  const imp = b.doc.channels.find((c) => c.name === 'from-discord')
  ok(view(a.doc) === view(b.doc), 'an import racing a post converges')
  ok(!!imp && imp.messages.length === 2 && imp.messages.every((m) => (m.imported as { from?: string } | undefined)?.from === 'discord')
    && imp.messages[1].re === imp.messages[0].id && texts(b.doc).includes('posted while ana imported'),
  'both survive: the imported channel arrives whole, `imported` and `re` included, and the concurrent post stays')
}

// ---- the file-preview choice: a doc-level value that syncs ------------------------
// `previewText` (talk/src/preview.ts) is classed content, so it is a whole-value
// register on the doc node: a change reaches every copy, a message posted at
// the same moment survives beside it, and a copy on a build from before the
// field applies it and keeps it through its save without ever sending it.
{
  ok(TALK_SHAPE.classes?.previewText === 'content', 'the file-preview choice is content on the shape (it syncs)')
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { setPreviewText(d, true) })
  const ob = local(b, (d) => { post(d, GENERAL, BEN, 'posted while ana changed the preview', undefined, 3000) })
  ok(oa.length === 1 && oa[0].op === 'set', 'opting in is one doc-level set')
  deliver(a, ob); deliver(b, oa)
  ok(a.doc.previewText === true && b.doc.previewText === true, 'two writers at once: the choice reaches the other copy')
  ok(texts(a.doc).includes('posted while ana changed the preview') && texts(b.doc).length === 2, 'and the message written at the same moment survives on both')
  ok(view(a.doc) === view(b.doc), 'on both replicas, alike')
}
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { setPreviewText(d, true) })
  const ob = local(b, (d) => { setPreviewText(d, false) })
  deliver(a, ob); deliver(b, oa)
  ok(typeof a.doc.previewText === 'boolean' && view(a.doc) === view(b.doc), `two people setting it opposite ways at once converge on one value (${a.doc.previewText})`)
}
{
  const { previewText: _pt, ...BEFORE } = TALK_FIELDS
  void _pt
  const OLD = shape('channels', 'messages', 'text', DOC_MAPS, BEFORE as typeof TALK_FIELDS)
  class Old extends SyncEngine { constructor(actor: string) { super(actor, OLD) } }
  const s = seed()
  const [a] = pair(s)
  const [, old] = pair(s, Old)
  deliver(old, local(a, (d) => { setPreviewText(d, true) }))
  const quiet = local(old, (d) => { post(d, GENERAL, BEN, 'from the older copy', undefined, 12) })
  ok(!quiet.some((o) => o.op === 'set' && String((o as { k?: string }).k) === 'previewText'), 'a copy from before the field never sends it')
  const back = parseDoc(JSON.stringify(old.doc))
  ok(old.doc.previewText === true && back.ok && back.doc.previewText === true, `it applies the choice from the wire, and its saved file keeps it (${JSON.stringify(old.doc.previewText)})`)
}

// ---- archive: a field of the channel, racing a post, a rename, an unarchive ------------
{
  const s = seed()
  const side = addChannel(s, 'project')!
  post(s, side.id, BEN, 'before', undefined, 1100)
  const [a, b] = pair(s)
  const oa = local(a, (d) => { archiveChannel(d, side.id, ANA.by, 2000) })
  const ob = local(b, (d) => { post(d, side.id, BEN, 'crossed the archive', undefined, 2000) })
  ok(oa.length === 1 && oa[0].op === 'set' && (oa[0] as { k: string }).k === 'archived', 'an archive is one set of the channel\'s `archived`')
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'Ana archiving a channel while Ben posts into it converges')
  ok([a, b].every((r) => isArchived(channelOf(r.doc, side.id)!) && texts(r.doc, side.id).join() === 'before,crossed the archive'),
    'with both kept on both: the channel archived, and Ben\'s message in it')
}
{
  const s = seed()
  const side = addChannel(s, 'project')!
  const [a, b] = pair(s)
  const oa = local(a, (d) => { archiveChannel(d, side.id, ANA.by, 2000) })
  const ob = local(b, (d) => { renameChannel(d, side.id, 'project-2024') })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc) && isArchived(channelOf(a.doc, side.id)!) && channelOf(a.doc, side.id)!.name === 'project-2024',
    'an archive and a rename of the same channel at once both land')
}
{
  const s = seed()
  const side = addChannel(s, 'project')!
  archiveChannel(s, side.id, ANA.by, 1500)
  const [a, b] = pair(s)
  const oa = local(a, (d) => { unarchiveChannel(d, side.id) })
  const ob = local(b, (d) => { post(d, side.id, BEN, 'still here', undefined, 2000) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc) && !isArchived(channelOf(b.doc, side.id)!) && texts(b.doc, side.id).join() === 'still here',
    'an unarchive racing a post converges, unarchived, with the post')
  const [c, e] = pair(s)
  const oc = local(c, (d) => { unarchiveChannel(d, side.id) })
  const oe = local(e, (d) => { unarchiveChannel(d, side.id); archiveChannel(d, side.id, BEN.by, 2100) })
  deliver(c, oe); deliver(e, oc)
  ok(view(c.doc) === view(e.doc), 'an unarchive racing a re-archive converges to one answer on both')
}

// ---- read receipts: two readers at once ----------------------------------------------
// `seen` is "<channelId> <authorId>" → { m, at }: two people reading the same
// channel at the same moment write two keys. A local change here tidies as
// main.ts does: a receipt whose channel is known deleted goes.
{
  const sorted = (d: TalkDoc): string => {
    const c = JSON.parse(view(d)) as Record<string, unknown>
    const m = c.seen as Record<string, unknown> | undefined
    if (m) { if (!Object.keys(m).length) delete c.seen; else c.seen = Object.fromEntries(Object.keys(m).sort().map((k) => [k, m[k]])) }
    return JSON.stringify(c)
  }
  const localS = (r: Replica, fn: (d: TalkDoc) => void): Op[] => local(r, (d) => { fn(d); dropDanglingSeen(d, (id) => r.engine.dead(id)) })
  const readers = (d: TalkDoc, ch = GENERAL): string => readersOf(d, ch).map((x) => `${x.by}@${x.m}`).sort().join()
  ok(TALK_SHAPE.maps.has('seen'), 'read receipts are a per-key map')

  const [a, b] = pair(pinSeed())
  const [m1, m2] = a.doc.channels[0].messages.map((m) => m.id)
  const oa = localS(a, (d) => { writeSeen(d, GENERAL, ANA, m2, 10) })
  const ob = localS(b, (d) => { writeSeen(d, GENERAL, BEN, m1, 11) })
  ok(oa.length === 1 && oa[0].op === 'set' && (oa[0] as { k: string }).k === `seen.${seenKey(GENERAL, ANA.by)}`, 'a receipt is one set on its own key of the map')
  deliver(a, ob); deliver(b, oa)
  ok(readers(a.doc) === `${ANA.by}@${m2},${BEN.by}@${m1}` && sorted(a.doc) === sorted(b.doc),
    `two readers writing receipts at once: both survive, the same on both replicas (${readers(a.doc)})`)
  ok(seenBy(a.doc, GENERAL, m1, ANA.by).map((r) => r.by).join() === BEN.by && seenBy(b.doc, GENERAL, m1, BEN.by).map((r) => r.by).join() === ANA.by,
    'and each sees the other\'s')

  // Ben moves on while Ana's next receipt is in flight: still two keys, each the newest
  const na = localS(a, (d) => { writeSeen(d, GENERAL, ANA, m1, 20) })
  const nb = localS(b, (d) => { writeSeen(d, GENERAL, BEN, m2, 21) })
  deliver(a, nb); deliver(b, na)
  ok(readers(a.doc) === `${ANA.by}@${m1},${BEN.by}@${m2}` && sorted(a.doc) === sorted(b.doc), 'a reader\'s next receipt replaces only their own key')

  // Ben opts out while Ana writes again: his keys go everywhere, hers stays
  const off = localS(b, (d) => { clearSeen(d, BEN.by) })
  const again = localS(a, (d) => { writeSeen(d, GENERAL, ANA, m2, 30) })
  deliver(a, off); deliver(b, again)
  ok(readers(a.doc) === `${ANA.by}@${m2}` && sorted(a.doc) === sorted(b.doc), `an opt-out deletes that reader's receipts on every copy, and a receipt written meanwhile by someone else survives (${readers(b.doc)})`)

  // a receipt racing its channel's delete
  const [x, y] = pair(pinSeed())
  let room = ''
  deliver(y, localS(x, (d) => { room = addChannel(d, 'room')!.id; post(d, room, ANA, 'in the room', undefined, 1) }))
  const rm = x.doc.channels.find((c) => c.id === room)!.messages[0].id
  const late = localS(x, (d) => { writeSeen(d, room, ANA, rm, 2) })
  const gone = localS(y, (d) => { deleteChannel(d, room) })
  deliver(y, late); deliver(x, gone)
  const left = Object.hasOwn(x.doc.seen ?? {}, seenKey(room, ANA.by)) || Object.hasOwn(y.doc.seen ?? {}, seenKey(room, ANA.by))
  deliver(x, localS(y, (d) => { d.title = 'after' }))
  ok(left && !Object.hasOwn(x.doc.seen ?? {}, seenKey(room, ANA.by)) && !Object.hasOwn(y.doc.seen ?? {}, seenKey(room, ANA.by)) && sorted(x.doc) === sorted(y.doc),
    'dropping a channel drops its receipts: one that raced the delete is gone on every copy after the next change')
  const [p1, p2] = pair(pinSeed())
  deliver(p2, localS(p1, (d) => { writeSeen(d, GENERAL, ANA, d.channels[0].messages[0].id, 3) }))
  let side = ''
  deliver(p2, localS(p1, (d) => { side = addChannel(d, 'side')!.id; writeSeen(d, side, ANA, post(d, side, ANA, 's', undefined, 4)!.id, 5) }))
  deliver(p1, localS(p2, (d) => { deleteChannel(d, side) }))
  ok(readersOf(p1.doc, GENERAL).length === 1 && Object.keys(p1.doc.seen ?? {}).join() === seenKey(GENERAL, ANA.by) && sorted(p1.doc) === sorted(p2.doc),
    'deleting a channel takes its receipts on every copy and leaves the other channels\'')
}

// ---- the mutant: receipts as ONE value must lose one ----------------------------------
{
  const WRONG = shape('channels', 'messages', 'text', ['reacts', 'pins'], TALK_FIELDS)
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  const [a, b] = pair(pinSeed(), Wrong)
  const [m1, m2] = a.doc.channels[0].messages.map((m) => m.id)
  const oa = local(a, (d) => { writeSeen(d, GENERAL, ANA, m2, 10) })
  const ob = local(b, (d) => { writeSeen(d, GENERAL, BEN, m1, 11) })
  deliver(a, ob); deliver(b, oa)
  const n = readersOf(a.doc, GENERAL).length
  ok(n === 1, `mutant (seen not a map) loses a receipt: ${n} of 2 survive — so the rows above are measuring the binding`)
}

// ---- mixed versions: a copy on the shape from before receipts --------------------------
{
  const { seen: _seen, ...BEFORE } = TALK_FIELDS
  void _seen
  const OLD = shape('channels', 'messages', 'text', ['reacts', 'pins'], BEFORE)
  class Old extends SyncEngine { constructor(actor: string) { super(actor, OLD) } }
  const s = pinSeed()
  const [a] = pair(s)
  const [, old] = pair(s, Old)
  const m1 = a.doc.channels[0].messages[0].id
  deliver(old, local(a, (d) => { writeSeen(d, GENERAL, ANA, m1, 10) }))
  const literal = `seen.${seenKey(GENERAL, ANA.by)}`
  ok(Object.hasOwn(old.doc, literal) && old.doc.seen === undefined, 'a copy on the shape before receipts keeps one as a literal top-level key (nothing is lost)')
  const quiet = local(old, (d) => { post(d, GENERAL, BEN, 'from the older copy', undefined, 12) })
  ok(!quiet.some((o) => o.op === 'set' && String((o as { k?: string }).k).startsWith('seen')), 'and never sends it back')
  const reopened = parseDoc(JSON.stringify(old.doc))
  ok(reopened.ok && !Object.hasOwn(reopened.doc, literal) && readersOf(reopened.doc, GENERAL).map((r) => r.by).join() === ANA.by,
    'opening its saved file with this build folds the key back: the receipt reads again')
}

// ---- forwards: the field crosses, and a forward outlives its original's delete -----------
{
  const s = seed()
  const room = addChannel(s, 'design')!
  post(s, room.id, BEN, 'the plan', undefined, 3, undefined, [{ key: 'sP', name: 'p.bin', mime: '', size: 50, dataUri: bytesToAsset(new Uint8Array(50).fill(3)) }])
  const [a, b] = pair(s)
  const orig = a.doc.channels[1].messages[0]
  const keeper = new FileKeeper(a.doc, (m) => m.by === ANA.by)
  let fid = ''
  // at the same moment: Ana forwards it, Ben deletes it
  const oa = local(a, (d) => { fid = forwardMessage(d, orig.id, GENERAL, ANA, 'fyi', 4)!.id })
  keeper.look(a.doc, true)
  const ob = local(b, (d) => { deleteMessage(d, orig.id) })
  deliver(a, ob); deliver(b, oa)
  const fa = a.doc.channels[0].messages.find((m) => m.id === fid)
  const fb = b.doc.channels[0].messages.find((m) => m.id === fid)
  ok(!!fa && !!fb && JSON.stringify(fwdOf(fb)) === JSON.stringify(fwdOf(fa)) && fwdOf(fb)?.id === orig.id && filesOf(fb)[0]?.key === 'sP',
    'a forward reaches the other copy with its fwd and its file refs whole')
  // Ben's delete dropped the bytes everywhere it could see; Ana's copy forwarded them, so it puts them back
  const plan = keeper.look(a.doc, false)
  deliver(b, local(a, (d) => { applyPlan(d, plan) }))
  ok(assetBytes(a.doc, 'sP')?.length === 50 && assetBytes(b.doc, 'sP')?.length === 50 && view(a.doc) === view(b.doc),
    `a forward racing its original's delete keeps the bytes on both replicas (restored ${plan.restore.length})`)
}

// ---- the saved sync state keeps no words of an expired message ------------------
// A change that reaches a copy after it deleted the message is parked by the
// engine (`stash`) and the state is saved in the file. Without dropParked()
// the name and the text below are in the file's bytes.
{
  const s = seed()
  addChannel(s, 'keeps')
  const kept = post(s, s.channels[1].id, ANA, 'gone by hand', undefined, 1000)!
  const [a, b] = pair(s)
  const id = a.doc.channels[0].messages[0].id
  const oa = local(a, (d) => { setTtl(d, GENERAL, DAY, ANA.by, Date.now()); expire(d); deleteMessage(d, kept.id) })
  const late = (d: TalkDoc, mid: string, w: string): void => { const m = d.channels.flatMap((c) => c.messages).find((x) => x.id === mid)!; m.name = `${w}-NAME`; m.text = `${w}-TEXT` }
  // edits the delete had not seen and that are newer by the clock: the engine keeps those (older ones it drops itself)
  const obs: Op[] = []
  for (let i = 0; i < 9; i++) { const was = clone(b.doc); b.doc.title = `t${i}`; obs.push(...(b.engine.diff(was as never, b.doc as never) as Op[])) }
  const before = clone(b.doc)
  late(b.doc, id, 'EXPIRED'); late(b.doc, kept.id, 'DELETED')
  const ob = [...obs, ...(b.engine.diff(before as never, b.doc as never) as Op[])] // whole values, as for a large edit
  deliver(a, ob); deliver(b, oa)
  for (const r of [a, b]) {
    const saved = clone(r.doc)
    saved.collab = { v: 2, room: 'w', key: 'k', on: true, sync: clone(r.engine.toJSON()) } as never
    const had = JSON.stringify(saved).includes('EXPIRED-TEXT') && JSON.stringify(saved).includes('EXPIRED-NAME')
    const tombs = Object.keys((saved.collab!.sync as { tombs: object }).tombs).length
    const n = dropParked(saved)
    const json = JSON.stringify(saved)
    ok(had && n === 2 && !json.includes('EXPIRED') && !json.includes('DELETED'), `${r.name}: an edit racing the expiry is in the engine's saved state, and dropParked() takes its words out`)
    ok(Object.keys((saved.collab!.sync as { tombs: object }).tombs).length === tombs, `${r.name}: every delete is still recorded`)
    const plain = clone(r.doc)
    for (const c of plain.channels) { delete c.ttl; delete c.ttlSet }
    plain.collab = { v: 2, room: 'w', key: 'k', on: true, sync: clone(r.engine.toJSON()) } as never
    ok(dropParked(plain) === 0 && JSON.stringify(plain).includes('DELETED-TEXT'), `${r.name}: a talk with no timer is left as the engine wrote it`)
  }
  for (const [name, change] of [['the timer turned off since', (d: TalkDoc) => { setTtl(d, GENERAL, 0, ANA.by, Date.now()) }], ['the timed channel deleted since', (d: TalkDoc) => { d.channels = d.channels.filter((c) => c.id !== GENERAL) }]] as const) {
    const off = clone(a.doc)
    change(off)
    off.collab = { v: 2, room: 'w', key: 'k', on: true, sync: clone(a.engine.toJSON()) } as never
    dropParked(off)
    ok(!JSON.stringify(off).includes('EXPIRED'), `with ${name}, the words of what had expired stay out`)
  }
  {
    // edits that wait for a message which never came here: it may have expired where it was written
    const w = clone(a.doc), engine = SyncState.fromJSON('ana3', clone(a.engine.toJSON()) as never)
    const gone = `${GENERAL}\u001fnever`
    engine.apply(w as never, [{ a: 'far', s: 1, l: 900, op: 'set', sl: GENERAL, el: gone, k: 'text', v: 'WAIT-TEXT' }, { a: 'far', s: 2, l: 901, op: 'set', sl: GENERAL, el: gone, k: 'name', v: 'WAIT-NAME' }] as never)
    const save = (timer: boolean): { had: boolean; json: string; sync: { vv: Record<string, number> } } => {
      const d = clone(w); if (!timer) for (const c of d.channels) { delete c.ttl; delete c.ttlSet }
      d.collab = { v: 2, room: 'w', key: 'k', on: true, sync: clone(engine.toJSON()) } as never
      const had = JSON.stringify(d).includes('WAIT-TEXT'); dropParked(d); return { had, json: JSON.stringify(d), sync: d.collab!.sync as never }
    }
    const timed = save(true)
    ok(timed.had && !timed.json.includes('WAIT-') && timed.sync.vv.far === 2, 'in a talk with a timer the words of edits that wait for a message are not saved, either')
    ok(save(false).json.includes('WAIT-TEXT'), 'without a timer they are, and nothing is lost')
  }
  // reopened from that file, the copy still refuses the message
  const saved = clone(a.doc)
  const again = SyncState.fromJSON('ana2', (() => { saved.collab = { v: 2, room: 'w', key: 'k', on: true, sync: clone(a.engine.toJSON()) } as never; dropParked(saved); return saved.collab!.sync as never })())
  again.apply(saved as never, clone(ob))
  ok(texts(saved).length === 0, 'and the file reopened still knows the message is gone, when the late edit arrives again')
}

// ---- a recovery snapshot older than the timer --------------------------------------
{
  const NOW = 1764500000000
  const open = seed(); setTtl(open, GENERAL, DAY, ANA.by, NOW)
  const snap = seed(); setTtl(snap, GENERAL, 7 * DAY, BEN.by, NOW - 5)
  adoptTtl(snap, open)
  ok(ttlOf(snap.channels[0]) === DAY && ttlChange(snap.channels[0])?.by === ANA.by, 'a snapshot takes the open talk\'s later timer, and who set it')
  const off = seed(); setTtl(off, GENERAL, DAY, ANA.by, NOW - 9); setTtl(off, GENERAL, 0, ANA.by, NOW + 9)
  adoptTtl(snap, off)
  ok(ttlOf(snap.channels[0]) === 0, 'also when that later change turned it off')
  const newer = seed(); setTtl(newer, GENERAL, 30 * DAY, BEN.by, NOW + 99)
  adoptTtl(newer, open)
  ok(ttlOf(newer.channels[0]) === 30 * DAY, 'a change only the snapshot has is kept')
}

// ---- a forward does not outlive a disappearing original ----------------------------
{
  const T0 = 1764500000000
  const s = seed()
  const other = addChannel(s, 'keeps')!
  const third = addChannel(s, 'third')!
  setTtl(s, GENERAL, DAY, ANA.by, T0)
  const src = post(s, GENERAL, ANA, 'FLEETING words', undefined, T0)!
  const [a, b] = pair(s)
  const oa = local(a, (d) => {
    const one = forwardMessage(d, src.id, other.id, BEN, 'look', T0 + 1000)!
    forwardMessage(d, one.id, third.id, BEN, '', T0 + 2000) // its words were typed in #keeps: it stays
    forwardMessage(d, src.id, third.id, BEN, '', T0 + 3000)
    const bare = forwardMessage(d, src.id, other.id, BEN, '', T0 + 4000)!
    forwardMessage(d, bare.id, third.id, BEN, '', T0 + 5000) // a forward of a forward: the original's words
  })
  deliver(b, oa)
  const holds = (d: TalkDoc): number => d.channels.flatMap((c) => c.messages).filter((m) => JSON.stringify(m).includes('FLEETING')).length
  ok(holds(a.doc) === 5 && a.doc.channels.find((c) => c.id === other.id)!.messages.every((m) => fwdOf(m)?.ttl === DAY), `a forward out of a disappearing channel says how long it may live (${holds(a.doc)} messages hold the words)`)
  // seed()'s own first message is far older: it goes at once, the rest do not
  const early = clone(b.doc); expire(early, T0 + DAY - 1)
  ok(holds(early) === 5, 'until the original\'s time is up, all of them stay')
  const ob = local(b, (d) => { expire(d, T0 + DAY) })
  deliver(a, ob)
  ok(holds(a.doc) === 0 && holds(b.doc) === 0 && view(a.doc) === view(b.doc), 'then the original and every forward of it go, on both copies, in channels that keep their messages')
  ok(a.doc.channels.find((c) => c.id === third.id)!.messages.length === 1, 'and a comment someone wrote, forwarded on its own, stays')

  const g = clone(s); forwardMessage(g, src.id, other.id, BEN, '', T0 + 1)
  g.channels = g.channels.filter((c) => c.id !== GENERAL) // its channel is deleted
  ok(holds(g) === 1 && expire(g, T0 + DAY) === 1 && holds(g) === 0, 'with its channel deleted, a forward still keeps to the time it was forwarded with')
  const later = seed(); const kept = addChannel(later, 'keeps')!
  const old = post(later, GENERAL, ANA, 'FLEETING too', undefined, T0)!
  forwardMessage(later, old.id, kept.id, BEN, '', T0 + 1)
  setTtl(later, GENERAL, DAY, ANA.by, T0 + 5)
  expire(later, T0 + DAY)
  ok(holds(later) === 0, 'a timer set after the forward was made reaches it too')
  const odd = seed(); setTtl(odd, GENERAL, DAY, ANA.by, T0)
  odd.channels.push({ id: 'c-odd', name: 'odd', messages: [1e300, 'x', null, -5].map((at, i) => ({ id: `mo${i}`, by: 'u', name: 'E', at: T0, text: 'FLEETING', fwd: { from: GENERAL, id: 'gone', at } as never })) })
  expire(odd, T0 + 2 * DAY)
  ok(holds(odd) === 0, 'and no time a peer writes into a forward keeps it')

  const p = seed(); setTtl(p, GENERAL, DAY, ANA.by, T0)
  const poll = createPoll(p, GENERAL, ANA, 'Q', ['A', 'B'], false, undefined, T0)!
  vote(p, poll.id, 0, BEN.by, T0)
  p.votes!['m-other 0 u-x'] = 1
  expire(p, T0 + DAY)
  ok(Object.keys(p.votes ?? {}).join() === 'm-other 0 u-x', 'an expired poll takes its votes, and no others')
}

// ---- ways a forward could still outlive, or underlive, its original --------------------
{
  const T0 = 1764500000000
  const words = (d: TalkDoc): number => d.channels.flatMap((c) => c.messages).filter((m) => JSON.stringify(m).includes('SECRET')).length
  const mk = (): { d: TalkDoc; src: string; b: string; c: string } => {
    const d = emptyDoc('F'); const b = addChannel(d, 'b')!.id, c = addChannel(d, 'c')!.id
    setTtl(d, GENERAL, DAY, ANA.by, T0)
    const m = post(d, GENERAL, ANA, 'SECRET words', undefined, T0)!
    m.files = [{ key: 'sSECRET', name: 'SECRET.pdf', mime: 'application/pdf', size: 3 }]
    d.assets = { sSECRET: 'data:application/octet-stream;base64,AAAA' }
    return { d, src: m.id, b, c }
  }
  {
    const { d, src, b, c } = mk()
    const one = forwardMessage(d, src, b, BEN, 'look at this', T0 + 1)!
    const two = forwardMessage(d, one.id, c, BEN, '', T0 + 2)!
    ok(!two.files && fwdOf(two)?.text === 'look at this', 'forwarding a commented forward takes the comment, not the original\'s files')
    expire(d, T0 + DAY)
    ok(words(d) === 0 && !d.assets?.sSECRET && d.channels.find((x) => x.id === c)!.messages.length === 1, 'so the file goes with the original, and the comment stays')
  }
  {
    const { d, src, b, c } = mk()
    const one = forwardMessage(d, src, b, BEN, 'note', T0 + 1)!
    one.text = 'edited elsewhere\n' + one.text + '!' // by a build that does not know \`fwd\`
    forwardMessage(d, one.id, c, BEN, '', T0 + 2)
    ok(words(d) === 3 && forwardOf(d, one.id)?.fwd.ttl === DAY, 'a forward an older build edited still says how long it may live')
    expire(d, T0 + DAY)
    ok(words(d) === 0, 'and goes with the original, forwarded again or not')
  }
  {
    const { d, src, b } = mk()
    forwardMessage(d, src, b, BEN, 'mine', T0 + 1)
    setTtl(d, GENERAL, 0, ANA.by, T0 + 5)
    deleteChannel(d, GENERAL)
    expire(d, T0 + 9 * DAY)
    ok(words(d) === 1, 'the timer turned off and then the channel deleted: its old forwards stay')
    const e = mk(); setTtl(e.d, GENERAL, 7 * DAY, ANA.by, T0 + 1)
    forwardMessage(e.d, e.src, e.b, BEN, '', T0 + 2)
    setTtl(e.d, GENERAL, DAY, ANA.by, T0 + 3)
    deleteChannel(e.d, GENERAL)
    expire(e.d, T0 + DAY)
    ok(words(e.d) === 0, 'and shortened before it was deleted: they go at the shorter time')
  }
  {
    // an original in a channel that keeps its messages, forwarded into one that does not
    const d = emptyDoc('F'); const b = addChannel(d, 'b')!.id
    const m = post(d, GENERAL, ANA, 'plain', undefined, T0)!
    setTtl(d, b, DAY, ANA.by, T0)
    const one = forwardMessage(d, m.id, b, BEN, '', T0 + 1)!
    ok(forwardOf(d, one.id)?.fwd.ttl === undefined, 'words from a channel that keeps them are not called disappearing')
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
