#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The bento/talk format: the load contract, the actions, and the copies.
//
//   node scripts/test-talk-model.ts
//
// Three things a messenger-in-a-file must never get wrong, each checked here
// against the same functions the app runs:
//
//   LOADING   only an empty block becomes a new talk. Anything else that fails
//             to read is someone's conversation and is refused, never replaced.
//             Repairs are deterministic and unknown fields survive.
//   ACTIONS   post / edit / delete / react / channels do what the UI says.
//   COPIES    what an invite, a view-only copy, a reading copy and the
//             clipboard carry — above all, which of them carry a key.

import {
  FORMAT, VERSION, GENERAL, parseDoc, emptyDoc, post, editMessage, deleteMessage, toggleReact,
  reactionsOf, addChannel, renameChannel, setTopic, deleteChannel, search, cleanChannelName,
  messageCount, toPlainText, MAX_TEXT, type TalkDoc,
} from '../talk/src/model.ts'
import { starterDoc } from '../talk/src/starter.ts'
import { TALK_FIELDS, DOC_MAPS } from '../talk/src/docclass.ts'
import { readerCopy, readingCopy, duplicateAsNew, forClipboard, copyCanWrite, isReaderCopy, isOwner, inviteCopy } from '../talk/src/share.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const ANA = { by: 'u-ana', name: 'Ana' }
const BEN = { by: 'u-ben', name: 'Ben' }

console.log('bento/talk — the format\n')

// ---- loading -------------------------------------------------------------------
{
  ok(parseDoc('').ok === false && (parseDoc('') as { err: string }).err === 'empty', 'an empty block is "empty": the only route to a new talk')
  ok((parseDoc('   \n ') as { err: string }).err === 'empty', 'whitespace is empty too')
  const bad = parseDoc('{"format":"bento/talk","channels":[')
  ok(!bad.ok && bad.err === 'json', 'damaged JSON is refused, not replaced')
  const other = parseDoc(JSON.stringify({ format: 'bento/slides', version: 1, slides: [] }))
  ok(!other.ok && other.err === 'format' && other.detail.includes('bento/slides'), 'another app\'s document is refused, and the refusal names it')
  ok(!parseDoc('[1,2]').ok && !parseDoc('"x"').ok && !parseDoc('null').ok, 'a block that is not an object is refused')
  const noCh = parseDoc(JSON.stringify({ format: FORMAT, version: 1, docId: 'd', title: 't' }))
  ok(!noCh.ok && noCh.err === 'shape', 'a talk with no channel list is refused rather than opened empty')

  const d = emptyDoc('T')
  post(d, GENERAL, ANA, 'hi', undefined, 5)
  const round = parseDoc(JSON.stringify(d))
  ok(round.ok && round.repaired.length === 0 && JSON.stringify(round.doc) === JSON.stringify(d), 'a talk this build wrote loads byte for byte, with nothing repaired')

  const future = { ...d, futureTop: { a: 1 }, channels: [{ ...d.channels[0], futureCh: true, messages: [{ ...d.channels[0].messages[0], futureMsg: [1, 2] }] }] }
  const kept = parseDoc(JSON.stringify(future))
  ok(kept.ok && JSON.stringify(kept.doc) === JSON.stringify(future), 'fields this build does not know survive, at every level')

  const newer = parseDoc(JSON.stringify({ ...d, version: VERSION + 1 }))
  ok(newer.ok && newer.frozen === 'version', 'a newer version opens, frozen')

  const damaged = {
    format: FORMAT, version: 1, docId: 'd', title: 't',
    channels: [
      { id: 'c1', name: 'one', messages: [{ id: 'm1', by: 'u', name: 'n', at: 1, text: 'a' }, { id: 'm1', by: 'u', name: 'n', at: 2, text: 'dup id' }, { text: 7 }, 'junk'] },
      { id: 'c1', name: '', messages: 'nope' },
      null,
    ],
    reacts: [],
  }
  const r1 = parseDoc(JSON.stringify(damaged))
  const r2 = parseDoc(JSON.stringify(damaged))
  ok(r1.ok && r2.ok && JSON.stringify(r1.doc) === JSON.stringify(r2.doc), 'repair is deterministic: two readers of one damaged file agree')
  if (r1.ok) {
    const ids = r1.doc.channels.flatMap((c) => [c.id, ...c.messages.map((m) => c.id + '/' + m.id)])
    ok(new Set(ids).size === ids.length && r1.doc.channels.length === 2, `every channel and message ends up with a unique id (${ids.join(' ')})`)
    ok(r1.doc.channels[0].messages.length === 3 && r1.doc.channels[0].messages[2].text === '7', 'a damaged message is kept and coerced, a non-object is dropped')
    ok(Array.isArray(r1.doc.channels[1].messages) && r1.doc.channels[1].name !== '', 'a channel missing its list or its name gets one')
    ok(r1.repaired.length >= 5 && r1.doc.reacts === undefined, `and every repair is reported (${r1.repaired.length})`)
  }
}

// ---- the starter -----------------------------------------------------------------
{
  const s = starterDoc(1000)
  const again = parseDoc(JSON.stringify(s))
  ok(again.ok && again.repaired.length === 0, 'the starter talk is a valid talk')
  ok(s.channels.length === 1 && s.channels[0].id === GENERAL && s.channels[0].messages.length >= 3, 'with one channel, under the fixed general id, that explains itself in messages')
  ok(s.collab === undefined, 'and no credentials of its own: those are minted per file')
  ok(starterDoc().docId !== starterDoc().docId, 'every fresh talk gets its own docId')
}

// ---- actions -----------------------------------------------------------------------
{
  const d = emptyDoc('T')
  const m1 = post(d, GENERAL, ANA, '  hello\r\nthere  ', undefined, 10)!
  ok(m1.text === '  hello\nthere  ' && m1.by === ANA.by && m1.name === 'Ana' && m1.at === 10, 'post keeps the text as typed, with one kind of line break')
  ok(post(d, GENERAL, ANA, '   \n ') === null && post(d, 'nope', ANA, 'x') === null, 'an empty message or an unknown channel posts nothing')
  ok(post(d, GENERAL, ANA, 'x'.repeat(MAX_TEXT + 50))!.text.length === MAX_TEXT, 'a message is capped in length')
  const m2 = post(d, GENERAL, BEN, 'a reply', m1.id, 20)!
  ok(m2.re === m1.id, 'a reply names its parent')
  ok(post(d, GENERAL, BEN, 'orphan', 'm-nope')!.re === undefined, 'a reply to a message that is not there is a plain message')
  ok(editMessage(d, m1.id, 'hello', 30) && m1.text === 'hello' && m1.edited === 30, 'edit replaces the text and marks it')
  ok(!editMessage(d, m1.id, 'hello') && !editMessage(d, m1.id, '  ') && !editMessage(d, 'm-nope', 'x'), 'an edit that changes nothing, empties it, or misses is refused')

  ok(toggleReact(d, m1.id, '👍', ANA.by, 1) && toggleReact(d, m1.id, '👍', BEN.by, 1) && toggleReact(d, m1.id, '🎉', BEN.by, 1), 'reactions are added')
  const rs = reactionsOf(d, m1.id)
  ok(rs.length === 2 && rs[0].emoji === '👍' && rs[0].by.length === 2 && rs[1].emoji === '🎉', 'and read back grouped, in the picker\'s order')
  ok(!toggleReact(d, m1.id, '<script>', ANA.by) && !toggleReact(d, 'm-nope', '👍', ANA.by), 'only an offered reaction on a real message is accepted')
  toggleReact(d, m1.id, '👍', ANA.by, 2)
  ok(reactionsOf(d, m1.id)[0].by.join() === BEN.by, 'toggling again removes only mine')
  ok(deleteMessage(d, m1.id) && !d.channels[0].messages.some((m) => m.id === m1.id), 'delete removes the message')
  ok(Object.keys(d.reacts ?? {}).length === 0, 'and its reactions with it, so the map cannot only grow')
  ok(!deleteMessage(d, m1.id), 'deleting it twice is a no-op')

  ok(cleanChannelName('  #Design Review!! ') === 'design-review' && cleanChannelName('日本語 チーム') === '日本語-チーム' && cleanChannelName('###') === '', 'channel names are tidied, in any script')
  const c = addChannel(d, 'Design Review')!
  ok(c.name === 'design-review' && addChannel(d, 'design review') === c && d.channels.length === 2, 'adding a channel that exists returns it')
  ok(addChannel(d, '!!!') === null, 'a name with nothing in it makes no channel')
  ok(renameChannel(d, c.id, 'Reviews') && c.name === 'reviews' && !renameChannel(d, c.id, 'general'), 'rename, and never onto a name in use')
  ok(setTopic(d, c.id, ' weekly ') && c.topic === 'weekly' && setTopic(d, c.id, '') && !('topic' in c), 'a topic is set and cleared')
  post(d, c.id, ANA, 'in reviews', undefined, 40)
  const inC = d.channels[1].messages[0]
  toggleReact(d, inC.id, '✅', ANA.by)
  ok(deleteChannel(d, c.id) && d.channels.length === 1 && Object.keys(d.reacts ?? {}).length === 0, 'deleting a channel takes its messages and their reactions')
  ok(!deleteChannel(d, GENERAL), 'the last channel cannot be deleted')
}

// ---- reading -------------------------------------------------------------------------
{
  const d = emptyDoc('Search')
  post(d, GENERAL, ANA, 'The quarterly numbers are in', undefined, 1)
  post(d, GENERAL, BEN, 'numbers look fine', undefined, 2)
  const c = addChannel(d, 'other')!
  post(d, c.id, ANA, 'nothing about figures', undefined, 3)
  ok(search(d, 'NUMBERS').length === 2 && search(d, 'numbers quarterly').length === 1, 'search matches every word, in any case')
  ok(search(d, 'ben fine').length === 1 && search(d, 'ana').length === 2, 'and the author\'s name')
  ok(search(d, '   ').length === 0 && search(d, 'zzz').length === 0, 'an empty query or a miss finds nothing')
  ok(search(d, 'numbers')[0].message.at === 2, 'newest first')
  ok(messageCount(d) === 3, 'messageCount counts across channels')
  const txt = toPlainText(d)
  ok(txt.includes('# Search') && txt.includes('## #other') && txt.includes('**Ben**') && txt.includes('numbers look fine'), 'the text export reads as a transcript')
}

// ---- field classes and copies ------------------------------------------------------------
{
  const d = emptyDoc('Copies')
  post(d, GENERAL, ANA, 'hello', undefined, 1)
  // the shape the kernel mints (sync/online.ts mintCollab): a v2 room whose id
  // commits to the owner's public key. Stand-in bytes: nothing here signs.
  d.collab = { v: 2, room: 'wROOM', key: 'READKEY-0123456789', owner: 'OWNERPUB', ownerPriv: 'OWNERPRIV', on: true, sync: { v: 2 } as never }
  const invite = { pub: 'INVPUB', priv: 'INVPRIV', role: 'writer' as const, sig: 'OWNERSIG' }
  const extra = d as TalkDoc & { mystery?: string }
  extra.mystery = 'from a newer build'

  for (const k of Object.keys(emptyDoc())) ok(k in TALK_FIELDS, `"${k}" has a field class`)
  ok(DOC_MAPS.join() === 'reacts' && TALK_FIELDS.reacts === 'content', 'reactions are content, merged per key')

  ok(isOwner(d) && copyCanWrite(d.collab) && !isReaderCopy(d), 'the copy that made the talk is its owner and can write')

  const inv = inviteCopy(d, invite)
  ok(!!inv && !!inv.collab?.invite?.priv && !inv.collab.ownerPriv && inv.collab.room === d.collab.room && inv.collab.key === d.collab.key,
    'an invite copy: same room and read key, an invite of its own, no owner private key')
  ok(!!inv && inv.docId === d.docId && inv.channels[0].messages.length === 1 && copyCanWrite(inv.collab) && !isOwner(inv), 'it is the same talk, can write, and is not the owner')
  ok(!!inv && !('mystery' in inv), 'and carries no field this build cannot classify')
  ok(inv !== null && inviteCopy(inv, invite) === null && inv.collab?.sync !== undefined, 'an invite copy cannot make invites; it carries the sync state so it joins as a fork')

  const ro = readerCopy(d)
  ok(!!ro && ro.collab?.role === 'reader' && !ro.collab.ownerPriv && !ro.collab.invite && !ro.collab.writerPriv && !ro.collab.sync && ro.readonly === true,
    'a view-only copy: the read key, role reader, nothing that can sign, opens locked')
  ok(!!ro && isReaderCopy(ro) && !copyCanWrite(ro.collab), 'and this build reads it as unable to write')
  ok(copyCanWrite({ ...d.collab, role: 'audience' }) === false && copyCanWrite({ ...d.collab, role: 'something-new' as never }) === false,
    'a role this build does not know cannot write (the list of writers is an allowlist)')

  const rd = readingCopy(d)
  ok(rd.collab === undefined && rd.readonly === true && rd.channels[0].messages.length === 1, 'a reading copy: the conversation, locked, with no room at all')

  const clip = forClipboard(d)
  ok(clip.collab === undefined && !/READKEY|OWNERPRIV|INVPRIV/.test(JSON.stringify(clip)), 'Copy talk JSON carries no key')

  const dup = duplicateAsNew(d, false)
  ok(dup.docId !== d.docId && dup.collab === undefined && dup.channels.length === 1 && dup.channels[0].messages.length === 0 && dup.reacts === undefined,
    'a fresh talk: a new identity, no credentials, the channels, no messages')
  ok(d.channels[0].messages.length === 1 && d.collab.ownerPriv === 'OWNERPRIV' && d.collab.invite === undefined, 'and no copy changed the talk it was made from')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
