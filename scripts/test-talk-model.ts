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
//   THREADS   a thread is computed from `re`, which is a peer's text: a reply
//             to a reply, a deleted parent and a hand-made cycle all resolve,
//             and resolve the same way everywhere.
//   MENTIONS  `mentions` is an optional list of claimed author ids; a file
//             without it loads byte for byte.
//   FILES     a message names its files and the pool holds their bytes: limits,
//             names safe to show and to save under, a key that is taken by
//             other bytes, deletion, and what each copy carries.
//
// Mutant for FILES (by hand, 2026-11-30, judged by exit code): in
// talk/src/model.ts internAsset, return `key` without comparing the bytes
// already there → "a key taken by other bytes is never believed" goes red.
//
//   PINS      `pins` is an optional doc-level map, message id → who and when:
//             pin and unpin, the cap, a delete takes its pin, a pin whose
//             message is gone is not listed, a dotted key an older shape
//             wrote is folded back, and a file without the field loads byte
//             for byte.
//
//   DISAPPEARING  a channel's optional `ttl`: only the offered values are set,
//             who and when are recorded, a value below a minute is off, and
//             expire() deletes exactly the messages older than their
//             channel's ttl with their reactions, pins and unshared files —
//             judged by `at`, never by `edited`, and by first sight for a
//             message dated in the future. The fields survive load and every
//             copy. Mutant by hand (2026-12-21, judged by exit code): in
//             talk/src/model.ts bornAt, return `m.edited ?? m.at` first → "an edit
//             does not restart" goes red; drop the reacts loop in expire →
//             "its reactions go" goes red.


import {
  FORMAT, VERSION, GENERAL, parseDoc, emptyDoc, post, editMessage, deleteMessage, toggleReact,
  reactionsOf, addChannel, renameChannel, setTopic, deleteChannel, search, cleanChannelName,
  messageCount, MAX_TEXT, type TalkDoc,
  threadRoot, threadRoots, threadOf, repliesOf, people, splitMentions, mentionIds, mentionsOf,
  filesOf, fileRefusal, bytesToAsset, assetBytes, assetKey, internAsset, dropUnusedAssets, poolBytes, safeFileName,
  shownFileName, cleanMime, MAX_FILES, MAX_FILE_BYTES, MAX_POOL_BYTES, MAX_FILE_NAME, type NewFile,
  togglePin, isPinned, pinsOf, dropDanglingPins, foldDottedMapKeys, MAX_PINS,
  setTtl, ttlOf, ttlChange, expire, expiring, danglingReacts, DAY, TTL_CHOICES, MIN_TTL, FUTURE_SLACK,
} from '../talk/src/model.ts'
import { encodedSize, MAX_BLOB } from '../kernel/src/sync/blobs.ts'
import { FileKeeper, applyPlan, missingKeys } from '../talk/src/keep.ts'
import { adoptFile } from '../talk/src/tabfiles.ts'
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
  ok(DOC_MAPS.join() === 'reacts,pins' && TALK_FIELDS.reacts === 'content' && TALK_FIELDS.pins === 'content', 'reactions and pins are content, merged per key')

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

// ---- threads ------------------------------------------------------------------------------
{
  const d = emptyDoc('Threads')
  const root = post(d, GENERAL, ANA, 'root', undefined, 1)!
  const other = post(d, GENERAL, BEN, 'another root', undefined, 2)!
  const r1 = post(d, GENERAL, BEN, 'reply', root.id, 3)!
  const r2 = post(d, GENERAL, ANA, 'reply to the reply', r1.id, 4)!
  const r3 = post(d, GENERAL, BEN, 'reply to that', r2.id, 5)!
  ok(threadRoot(d, r1.id) === root.id && threadRoot(d, r3.id) === root.id, 'a reply, and a reply to a reply to a reply, belong to the root\'s thread')
  ok(threadRoot(d, root.id) === root.id && threadRoot(d, other.id) === other.id && threadRoot(d, 'm-nope') === undefined,
    'a message nobody answered is its own root; an unknown id has none')
  ok(threadOf(d, r2.id).map((m) => m.id).join() === [root.id, r1.id, r2.id, r3.id].join(), 'a thread reads root first, then its replies in the channel\'s order, from any member')
  ok(repliesOf(d, root.id).length === 3 && repliesOf(d, other.id).length === 0 && repliesOf(d, r1.id).length === 0, 'replies are counted on the root only')

  // the parent is deleted: what answered it is a root now, and keeps its own replies
  deleteMessage(d, r1.id)
  ok(threadRoot(d, r2.id) === r2.id && threadRoot(d, r3.id) === r2.id && repliesOf(d, root.id).length === 0,
    'when a parent is deleted, the message that answered it becomes the root of what follows')
  ok(threadOf(d, r3.id).map((m) => m.id).join() === [r2.id, r3.id].join(), 'and its thread is still read in order')

  // a cycle no build writes, but a file can hold: a → b → c → a, with d hanging off it
  const c = emptyDoc('Cycle')
  c.channels[0].messages = [
    { id: 'x', by: 'u', name: 'n', at: 1, text: 'outside' },
    { id: 'b', by: 'u', name: 'n', at: 2, text: 'b', re: 'c' },
    { id: 'a', by: 'u', name: 'n', at: 3, text: 'a', re: 'b' },
    { id: 'c', by: 'u', name: 'n', at: 4, text: 'c', re: 'a' },
    { id: 'd', by: 'u', name: 'n', at: 5, text: 'd', re: 'a' },
    { id: 'self', by: 'u', name: 'n', at: 6, text: 'answers itself', re: 'self' },
  ]
  const roots = threadRoots(c.channels[0])
  ok(['a', 'b', 'c', 'd'].every((id) => roots.get(id) === 'b'), `a cycle of replies ends: its root is the member first in the channel (${['a', 'b', 'c', 'd'].map((id) => roots.get(id)).join()})`)
  ok(roots.get('self') === 'self' && roots.get('x') === 'x', 'a message that answers itself is its own root, and the cycle touches nothing else')
  ok(threadOf(c, 'd').map((m) => m.id).join() === 'b,a,c,d', 'and the cycle\'s thread lists each member once')
  const again = threadRoots({ ...c.channels[0], messages: [...c.channels[0].messages] })
  ok(JSON.stringify([...roots]) === JSON.stringify([...again]), 'two readers of that file compute the same roots')
}

// ---- mentions -------------------------------------------------------------------------------
{
  const d = emptyDoc('Mentions')
  const plainMsg = post(d, GENERAL, ANA, 'no one named', undefined, 1)!
  ok(!('mentions' in plainMsg) && post(d, GENERAL, ANA, 'empty list', undefined, 2, [])!.mentions === undefined, 'a message that mentions nobody has no mentions field')
  const m = post(d, GENERAL, ANA, 'ask @Ben and @Ben again', undefined, 3, [BEN.by, BEN.by])!
  ok(JSON.stringify(m.mentions) === JSON.stringify([BEN.by]) && m.text === 'ask @Ben and @Ben again', 'a mention is stored once, by author id, and the text keeps a plain @Name')

  const picks = [BEN, { by: 'u-cy', name: 'Cy Long Name' }, { by: 'u-bo', name: 'Bo' }]
  ok(mentionIds('hi @Ben, and @Cy Long Name.', picks).join() === 'u-ben,u-cy', 'the ids stored are the picked people whose @Name is still in the text')
  ok(mentionIds('hi @Bender and me@Ben and @Bo2', picks).length === 0, 'a name counts only as a whole word after its own @')
  ok(mentionIds('@Ben', [{ by: '', name: 'Ben' }, { by: 'u-x', name: '' }]).length === 0, 'a pick with no id or no name mentions nobody')

  const runs = splitMentions('a @Ben b @Benjamin c', ['Ben', 'Benjamin'])
  ok(runs.map((r) => (r.name ?? '') + '|' + r.v).join('~') === '|a ~Ben|@Ben~| b ~Benjamin|@Benjamin~| c', 'runs: the longest name wins, and nothing of the text is lost')
  const hostile = '<img src=x onerror=alert(1)>'
  ok(splitMentions(`hey @${hostile}!`, [hostile]).map((r) => r.v).join('') === `hey @${hostile}!` && splitMentions(`hey @${hostile}!`, [hostile])[1].name === hostile,
    'a name made of markup is matched as the characters it is')
  ok(splitMentions('nobody here', ['Ben']).length === 1 && splitMentions('@Ben', []).length === 1, 'no name, or no @, leaves the text one run')

  ok(editMessage(d, m.id, 'ask someone', 9, []) && !('mentions' in m), 'an edit that takes the name out takes the mention out')
  ok(editMessage(d, m.id, 'ask @Ben', 10, [BEN.by]) && m.mentions!.join() === BEN.by, 'an edit can add one')
  ok(editMessage(d, m.id, 'ask @Ben now', 11) && m.mentions!.join() === BEN.by, 'an edit that says nothing about mentions leaves them')
  ok(!editMessage(d, m.id, 'ask @Ben now', 12, [BEN.by]), 'an edit that changes neither the text nor the mentions is refused')

  post(d, GENERAL, { by: ANA.by, name: 'Ana B' }, 'renamed', undefined, 20)
  const who = people(d)
  ok(who.get(ANA.by)!.join() === 'Ana,Ana B' && !who.has(BEN.by), 'the people of a talk are those who wrote in it, under every name they used, newest last')

  ok(mentionsOf({ ...m, mentions: 'u-ben' as never }).length === 0 && mentionsOf({ ...m, mentions: [1, 'u-a', null, ''] as never }).join() === 'u-a',
    'a mentions field that is not a list of ids is read as what it safely holds')

  // additive: a file from before the field, and one with it, both load byte for byte
  const old = '{"format":"bento/talk","version":1,"docId":"d-old","title":"Old","channels":[{"id":"c-general","name":"general","messages":[{"id":"m1","by":"u-ana","name":"Ana","at":5,"text":"hi @Ben"},{"id":"m2","by":"u-ben","name":"Ben","at":6,"text":"yes","re":"m1"}]}]}'
  const loaded = parseDoc(old)
  ok(loaded.ok && loaded.repaired.length === 0 && JSON.stringify(loaded.doc) === old, 'a file written before `mentions` existed loads byte for byte')
  ok(loaded.ok && mentionsOf(loaded.doc.channels[0].messages[0]).length === 0 && threadRoot(loaded.doc, 'm2') === 'm1', 'with no mention in it, and its replies threaded')
  const withField = JSON.stringify(d)
  const round = parseDoc(withField)
  ok(round.ok && round.repaired.length === 0 && JSON.stringify(round.doc) === withField, 'and a file that has the field loads byte for byte too')
}

// ---- files ------------------------------------------------------------------------------
{
  const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
  const file = async (name: string, text: string): Promise<NewFile> => {
    const bytes = enc(text)
    return { key: await assetKey(bytes), name, mime: 'text/plain', size: bytes.length, dataUri: bytesToAsset(bytes) }
  }
  ok(encodedSize(MAX_FILE_BYTES) <= MAX_BLOB && MAX_POOL_BYTES >= MAX_FILE_BYTES, `the largest file (${MAX_FILE_BYTES}) fits one relay blob (${MAX_BLOB} encoded), and the pool`)
  ok(fileRefusal(0) === 'empty' && fileRefusal(Number.NaN) === 'empty' && fileRefusal(MAX_FILE_BYTES) === null && fileRefusal(MAX_FILE_BYTES + 1) === 'too-large', 'an empty file and one over the limit are refused, each for its own reason')

  const d = emptyDoc('Files')
  const a = await file('notes.txt', 'the same bytes')
  const m1 = post(d, GENERAL, ANA, '', undefined, 1, undefined, [a])!
  ok(!!m1 && m1.text === '' && JSON.stringify(m1.files) === JSON.stringify([{ key: a.key, name: 'notes.txt', mime: 'text/plain', size: 14 }]), 'a message may carry only a file, and holds a pointer, never bytes')
  ok(new TextDecoder().decode(assetBytes(d, a.key)!) === 'the same bytes' && d.assets![a.key].startsWith('data:application/octet-stream;base64,'), 'the bytes are in the pool, under one fixed type')
  const m2 = post(d, GENERAL, BEN, 'again', undefined, 2, undefined, [{ ...a, name: 'copy.txt' }])!
  ok(Object.keys(d.assets!).length === 1 && poolBytes(d) >= 14, 'the same bytes sent twice are stored once')
  ok(post(d, GENERAL, ANA, '  ', undefined, 3, undefined, []) === null, 'nothing to say and nothing to carry is not a message')
  const many = post(d, GENERAL, ANA, 'many', undefined, 4, undefined, await Promise.all(Array.from({ length: MAX_FILES + 2 }, (_, i) => file(`f${i}`, `file ${i}`))))!
  ok(many.files!.length === MAX_FILES && Object.keys(d.assets!).length === 1 + MAX_FILES, `a message keeps at most ${MAX_FILES} files, and the pool holds no others`)
  ok(search(d, 'notes.txt').length === 1, 'search finds a file by name')

  deleteMessage(d, m1.id)
  ok(!!assetBytes(d, a.key), 'deleting one of two messages with the same file keeps its bytes')
  d.blobs = { [a.key]: { key: 'K'.repeat(32), mime: 'application/octet-stream', size: 14 } }
  deleteMessage(d, m2.id)
  ok(assetBytes(d, a.key) === null && !Object.hasOwn(d.blobs, a.key), 'deleting the last one drops the bytes, and the blob reference that would fetch them back')
  deleteMessage(d, many.id)
  ok(Object.keys(d.assets!).length === 0 && dropUnusedAssets(d) === 0, 'and the pool is empty')

  // a key somebody else wrote
  const t = emptyDoc('Taken')
  t.assets = { [a.key]: bytesToAsset(enc('other bytes')) }
  const kept = internAsset(t, a.key, a.dataUri)
  ok(kept === a.key + '~1' && new TextDecoder().decode(assetBytes(t, kept)!) === 'the same bytes' && internAsset(t, a.key, a.dataUri) === kept, 'a key taken by other bytes is never believed: ours get a key of their own, once')
  ok(assetBytes(t, '__proto__') === null && assetBytes(t, 'toString') === null, 'a key that is a prototype name finds nothing')
  t.assets = { x: 'https://evil.example/x.png', y: 'data:text/html,<b>', z: 'data:image/png;base64,***' }
  ok(['x', 'y', 'z'].every((k) => assetBytes(t, k) === null), 'a pool entry that is an address, or not base64 bytes, is no file')
  const weird = { id: 'w', by: 'u', name: 'n', at: 1, text: '', files: ['x', null, { key: 7 }, { key: 'k', name: 5, size: -1 }, ...Array.from({ length: 40 }, () => ({ key: 'k' }))] } as never
  ok(filesOf(weird).length === 16 && JSON.stringify(filesOf(weird)[0]) === '{"key":"k","name":"","mime":"","size":0}' && filesOf({ ...(weird as object), files: 'no' } as never).length === 0, 'whatever the field holds, it reads as a short list of plain values')

  // names
  ok(safeFileName('../../etc/passwd') === '_.._etc_passwd' && safeFileName('C:\\x\\y.txt') === 'C__x_y.txt' && !/[\\/]/.test(safeFileName('a/b\\c')), `a name cannot leave its folder (${safeFileName('../../etc/passwd')})`)
  ok(safeFileName('a\nb\u0000\u202egnp.exe') === 'a bgnp.exe' && shownFileName('a\nb\u202egnp.exe') === 'a bgnp.exe', 'nor hold a newline, a control character or one that reverses how it reads')
  ok(['', '.', '..', '   ', undefined, 7].every((n) => safeFileName(n) === 'file') && safeFileName('CON.txt') === '_CON.txt' && safeFileName('.env') === 'env', 'nor be empty, hidden, or a device')
  const long = safeFileName('x'.repeat(500) + '.bento.html')
  ok([...long].length === MAX_FILE_NAME && long.endsWith('.bento.html'), 'a long name is clipped with its extension kept')
  ok(shownFileName('<img src=x>.png') === '<img src=x>.png', 'markup in a name is left as the characters it is (the view shows text)')
  ok(cleanMime('Image/PNG') === 'image/png' && cleanMime('text/html;x="') === 'application/octet-stream', 'a media type is a plain type/subtype or the unknown one')

  // additive, and the copies
  const c = emptyDoc('Copies')
  post(c, GENERAL, ANA, 'with a file', undefined, 1, undefined, [a])
  const json = JSON.stringify(c)
  const back = parseDoc(json)
  ok(back.ok && back.repaired.length === 0 && JSON.stringify(back.doc) === json, 'a talk with files loads byte for byte')
  ok(!!assetBytes(readingCopy(c), a.key) && !!assetBytes(forClipboard(c), a.key) && !!assetBytes(duplicateAsNew(c, true), a.key), 'a copy that carries the messages carries their files')
  c.blobs = { [a.key]: { key: 'K'.repeat(32), mime: 'x/y', size: 14 } }
  const fresh = duplicateAsNew(c, false)
  ok(fresh.assets === undefined && fresh.blobs === undefined && !JSON.stringify(fresh).includes(a.key), 'a fresh talk carries neither')
}

// ---- pins -----------------------------------------------------------------------------------
{
  const d = emptyDoc('Pins')
  const side = addChannel(d, 'side')!
  const a = post(d, GENERAL, ANA, 'first', undefined, 1)!
  const b = post(d, GENERAL, BEN, 'second', undefined, 2)!
  const c = post(d, side.id, ANA, 'elsewhere', undefined, 3)!
  ok(d.pins === undefined && pinsOf(d, GENERAL).length === 0 && !isPinned(d, a.id), 'a talk nobody pinned in has no pins field')
  ok(togglePin(d, a.id, ANA.by, 100) === 'pinned' && JSON.stringify(d.pins) === JSON.stringify({ [a.id]: { by: ANA.by, at: 100 } }) && isPinned(d, a.id),
    'a pin is one entry of a doc-level map: message id → who pinned it and when')
  ok(togglePin(d, b.id, BEN.by, 200) === 'pinned' && togglePin(d, c.id, BEN.by, 300) === 'pinned'
    && pinsOf(d, GENERAL).map((p) => p.message.id).join() === [b.id, a.id].join() && pinsOf(d, side.id).map((p) => p.message.id).join() === c.id,
    'a channel lists its own pins, the newest pin first')
  ok(pinsOf(d, GENERAL)[0].by === BEN.by && pinsOf(d, GENERAL)[0].at === 200 && pinsOf(d, 'c-nope').length === 0, 'each with who pinned it and when; an unknown channel has none')
  ok(togglePin(d, a.id, BEN.by, 400) === 'unpinned' && !isPinned(d, a.id) && pinsOf(d, GENERAL).length === 1, 'anyone who can write can unpin what someone else pinned')
  ok(togglePin(d, 'm-nope', ANA.by, 1) === 'none' && Object.keys(d.pins!).length === 2, 'a message that is not there cannot be pinned')
  d.pins![a.id] = { by: ANA.by, at: 200 }
  ok(pinsOf(d, GENERAL).map((p) => p.message.id).join() === [a.id, b.id].sort().join(), 'pins made at the same instant list in one order everywhere (by message id)')
  delete d.pins![a.id]

  // deleting a message takes its pin
  ok(deleteMessage(d, b.id) && !Object.hasOwn(d.pins!, b.id) && Object.keys(d.pins!).join() === c.id, 'deleting a message removes its pin, and no other')

  // a pin whose message is gone (a pin that raced the delete, a hand-made file)
  d.pins!['m-gone'] = { by: BEN.by, at: 999 }
  ok(pinsOf(d, GENERAL).length === 0 && pinsOf(d, side.id).length === 1 && !pinsOf(d, side.id).some((p) => p.message.id === 'm-gone'), 'a pin whose message is gone is not listed')
  const extra = post(d, GENERAL, ANA, 'to delete', undefined, 9)!
  ok(togglePin(d, a.id, ANA.by, 500) === 'pinned' && deleteMessage(d, extra.id) && Object.hasOwn(d.pins!, 'm-gone') && Object.keys(d.pins!).sort().join() === [a.id, c.id, 'm-gone'].sort().join(),
    'another pin or delete leaves it alone: its message may only be late')
  ok(dropDanglingPins(d, () => false) === 0 && Object.hasOwn(d.pins!, 'm-gone'), 'nor is it dropped while its message is not known to be deleted')
  ok(dropDanglingPins(d, (id) => id === 'm-gone') === 1 && dropDanglingPins(d, () => true) === 0 && Object.keys(d.pins!).length === 2, 'once it is, it is dropped, counted, and done once; a pin whose message is here never is')
  ok(deleteChannel(d, side.id) && !Object.hasOwn(d.pins!, c.id) && Object.keys(d.pins!).join() === a.id, 'deleting a channel removes the pins of its messages')

  // the cap, per channel
  const full = emptyDoc('Cap')
  const other = addChannel(full, 'other')!
  const ids: string[] = []
  for (let i = 0; i <= MAX_PINS; i++) ids.push(post(full, GENERAL, ANA, `m${i}`, undefined, i)!.id)
  const o = post(full, other.id, ANA, 'in the other channel', undefined, 1)!
  ok(ids.slice(0, MAX_PINS).every((id, i) => togglePin(full, id, ANA.by, i) === 'pinned') && pinsOf(full, GENERAL).length === MAX_PINS, `a channel takes ${MAX_PINS} pins`)
  const beforeFull = JSON.stringify(full)
  ok(togglePin(full, ids[MAX_PINS], ANA.by, 99) === 'full' && JSON.stringify(full) === beforeFull, 'one more is refused, and the talk is unchanged')
  ok(togglePin(full, o.id, ANA.by, 99) === 'pinned', 'the cap is per channel: another channel still pins')
  ok(togglePin(full, ids[0], ANA.by, 99) === 'unpinned' && togglePin(full, ids[MAX_PINS], ANA.by, 99) === 'pinned', 'a full channel can still unpin, and then pin again')

  // whatever a peer wrote in the map
  const odd = emptyDoc('Odd')
  const m = post(odd, GENERAL, ANA, 'x', undefined, 1)!
  const m2 = post(odd, GENERAL, ANA, 'y', undefined, 2)!
  odd.pins = { [m.id]: 'yes' as never, [m2.id]: { by: 7, at: 'soon' } as never }
  ok(!isPinned(odd, m.id) && pinsOf(odd, GENERAL).length === 1 && pinsOf(odd, GENERAL)[0].by === '' && pinsOf(odd, GENERAL)[0].at === 0,
    'an entry that is not an object is not a pin; one with the wrong fields is read as what it safely holds')
  const notMap = parseDoc(JSON.stringify({ ...emptyDoc('NotMap'), pins: ['m1'] }))
  ok(notMap.ok && notMap.doc.pins === undefined && notMap.repaired.includes('pins'), 'a pins field that is not a map is dropped on load, and reported')
  const proto = emptyDoc('Proto')
  proto.channels[0].messages.push({ id: '__proto__', by: 'u', name: 'n', at: 1, text: 'odd id' })
  ok(togglePin(proto, '__proto__', ANA.by, 1) === 'none' && Object.getPrototypeOf(proto.pins ?? {}) === Object.prototype, 'a message id that is a prototype name is not pinned')

  // a fresh talk starts with no pins: they name the old talk's messages and people
  const src = emptyDoc('Source')
  const pm = post(src, GENERAL, ANA, 'pinned', undefined, 1)!
  togglePin(src, pm.id, ANA.by, 2)
  const freshPins = duplicateAsNew(src, false)
  ok(freshPins.pins === undefined && !JSON.stringify(freshPins).includes(pm.id) && !JSON.stringify(freshPins).includes(ANA.by) && isPinned(duplicateAsNew(src, true), pm.id),
    'a fresh talk carries no pin, so no message or author id of the old one; a copy that keeps the messages keeps their pins')

  // the mixed-version fold: what a copy on a shape without the map wrote
  const dotted = '{"format":"bento/talk","version":1,"docId":"d-dot","title":"Dotted","channels":[{"id":"c-general","name":"general","messages":[{"id":"m1","by":"u-ana","name":"Ana","at":5,"text":"one"},{"id":"m2","by":"u-ana","name":"Ana","at":6,"text":"two"}]}],"pins":{"m1":{"by":"u-ana","at":10}},"pins.m2":{"by":"u-ben","at":20},"pins.m1":{"by":"u-old","at":1},"other.key":7}'
  const folded = parseDoc(dotted)
  ok(folded.ok && !('pins.m2' in folded.doc) && !('pins.m1' in folded.doc) && JSON.stringify(folded.doc.pins!.m2) === '{"by":"u-ben","at":20}',
    'a pin an older shape wrote as a literal "pins.<id>" key is folded back into the map on load')
  ok(folded.ok && folded.doc.pins!.m1.by === 'u-ana' && folded.doc['other.key'] === 7, 'never over an entry the map already holds, and no other dotted key is touched')
  ok(folded.ok && folded.repaired.length === 1 && pinsOf(folded.doc, GENERAL).map((p) => p.message.id).join() === 'm2,m1', 'the fold is reported once, and the folded pin is listed')
  const again = parseDoc(JSON.stringify(folded.ok && folded.doc))
  ok(again.ok && again.repaired.length === 0 && JSON.stringify(again.doc) === JSON.stringify(folded.ok && folded.doc), 'what it wrote back loads with nothing left to repair')
  const noMap: Record<string, unknown> = { 'pins.m1': { by: 'u', at: 1 }, 'reacts.m1 👍 u': 5 }
  ok(foldDottedMapKeys(noMap) === 2 && JSON.stringify(noMap) === '{"pins":{"m1":{"by":"u","at":1}},"reacts":{"m1 👍 u":5}}', 'the fold makes the map when there is none, for every doc-level map')
  const alien: Record<string, unknown> = { pins: 'a newer shape', 'pins.m1': { by: 'u', at: 1 }, 'pins.': 1, '.pins': 2, 'pins.__proto__': { by: 'x', at: 1 } }
  const alienBefore = JSON.stringify(alien)
  ok(foldDottedMapKeys(alien) === 0 && JSON.stringify(alien) === alienBefore, 'a field that is not a map here is left alone with its dotted keys, and so is a key with no entry name')

  // additive: a file from before the field, and one with it, both load byte for byte
  const old = '{"format":"bento/talk","version":1,"docId":"d-old","title":"Old","channels":[{"id":"c-general","name":"general","messages":[{"id":"m1","by":"u-ana","name":"Ana","at":5,"text":"hi"}]}],"reacts":{"m1 👍 u-ben":7}}'
  const loaded = parseDoc(old)
  ok(loaded.ok && loaded.repaired.length === 0 && JSON.stringify(loaded.doc) === old && !('pins' in loaded.doc), 'a file written before `pins` existed loads byte for byte, with no pins field added')
  const withPins = JSON.stringify(full)
  const round = parseDoc(withPins)
  ok(round.ok && round.repaired.length === 0 && JSON.stringify(round.doc) === withPins, 'and a file that has pins loads byte for byte too')
}

// ---- files and their messages, when one arrives without the other -----------------------
{
  const mine = (m: { by: string }): boolean => m.by === ANA.by
  const uri = (s: string): string => bytesToAsset(new TextEncoder().encode(s))
  const put = (d: TalkDoc, who: typeof ANA, key: string, at: number) => post(d, GENERAL, who, '', undefined, at, undefined, [{ key, name: key, mime: '', size: 5, dataUri: uri(key) }])!
  const quiet = (p: { restore: unknown[]; drop: unknown[]; forget: unknown[] }): boolean => !p.restore.length && !p.drop.length && !p.forget.length

  const d = emptyDoc('Keep')
  const k = new FileKeeper(d, mine)
  const m1 = put(d, BEN, 'sX', 1)
  const m2 = put(d, ANA, 'sX', 2)
  ok(quiet(k.look(d, true)) && k.wouldLose(d).length === 0, 'a file that is named and held needs nothing')
  d.channels[0].messages = d.channels[0].messages.filter((m) => m.id !== m1.id)
  delete d.assets!.sX // what Ben's delete did, not knowing of the second message
  let p = k.look(d, false)
  ok(p.restore.length === 1 && p.restore[0][0] === 'sX' && p.restore[0][1] === uri('sX') && k.wouldLose(d).join() === 'sX', 'the sender of a message whose bytes were dropped puts them back; until then a save would lose them')
  applyPlan(d, p)
  ok(quiet(k.look(d, true)) && k.wouldLose(d).length === 0, 'and then it is settled')
  const other = emptyDoc('Other')
  put(other, BEN, 'sY', 1)
  const ok2 = new FileKeeper(other, mine)
  delete other.assets!.sY
  ok(quiet(ok2.look(other, false)) && ok2.wouldLose(other).join() === 'sY', 'a copy that did not send it restores nothing, and would still lose it by saving')

  d.blobs = { sX: { key: 'K'.repeat(32), mime: '', size: 5 } }
  k.look(d, true)
  d.blobs = {}
  ok(k.look(d, false).offer && !k.look(d, false).offer, 'if only its reference is dropped, the sender offers the bytes again, once')

  // a late reference: only the copy that published it drops it for everyone
  deleteMessage(d, m2.id)
  k.look(d, true)
  d.blobs = { sX: { key: 'K'.repeat(32), mime: '', size: 5 } }
  p = k.look(d, true)
  ok(p.drop.join() === 'sX', 'a reference this copy publishes after the delete is dropped')
  applyPlan(d, p)
  ok(!Object.keys(d.blobs!).length && quiet(k.look(d, true)), 'once')
  d.blobs = { sX: { key: 'K'.repeat(32), mime: '', size: 5 } }
  ok(quiet(k.look(d, false)), "somebody else's reference is left alone: their message with the same bytes may be on its way")
  d.blobs = {}
  d.assets = { sX: uri('sX'), sNEVER: uri('sNEVER') }
  p = k.look(d, false)
  ok(p.forget.join() === 'sX' && !p.drop.length, 'bytes that arrive after the delete with no reference are let go; a file no message has named yet is kept')

  // what the file lacked when it was opened is not something a save can lose
  const partial = emptyDoc('Partial')
  put(partial, BEN, 'sOLD', 1)
  delete partial.assets!.sOLD
  const pk = new FileKeeper(partial, mine)
  ok(missingKeys(partial).join() === 'sOLD' && pk.wouldLose(partial).length === 0, 'a talk opened without some bytes can still be saved')
  put(partial, BEN, 'sNEW', 2)
  delete partial.assets!.sNEW
  pk.look(partial, false)
  ok(pk.wouldLose(partial).join() === 'sNEW', 'but not over bytes that went missing since')
  partial.assets!.sOLD = uri('sOLD')
  pk.look(partial, false)
  delete partial.assets!.sOLD
  ok(pk.wouldLose(partial).sort().join() === 'sNEW,sOLD', 'nor over ones that arrived and were lost again')
  const swapped = emptyDoc('Swapped')
  put(swapped, ANA, 'sZ', 1)
  ok(quiet(pk.look(swapped, true)) && pk.wouldLose(swapped).length === 0, 'a replaced talk starts afresh')

  const refOnly = emptyDoc('RefOnly')
  const rm = put(refOnly, BEN, 'sR', 1)
  delete refOnly.assets!.sR
  refOnly.blobs = { sR: { key: 'K'.repeat(32), mime: '', size: 5 } }
  deleteMessage(refOnly, rm.id)
  ok(!Object.keys(refOnly.blobs).length, 'deleting a message in a copy that has only the reference drops the reference')
}

// ---- bytes another tab (or a recovery snapshot) hands over -------------------------------
// Any page of the same origin can post to the channel they come by. Mutant (by
// hand, 2026-11-30): in tabfiles.ts adoptFile drop the assetKey comparison →
// "other bytes under a wanted key are refused" goes red.
{
  const bytes = new Uint8Array(100 * 1024).fill(7)
  const key = await assetKey(bytes)
  const good = bytesToAsset(bytes)
  const want = (k: string): TalkDoc => {
    const d = emptyDoc('Want')
    d.channels[0].messages.push({ id: 'm', by: 'u', name: 'n', at: 1, text: '', files: [{ key: k, name: 'x', mime: '', size: bytes.length }] })
    return d
  }
  let d = want(key)
  ok(await adoptFile(() => d, key, good) && d.assets![key] === good, 'bytes a message names, with the right hash, are taken')
  ok(!(await adoptFile(() => d, key, good)), 'and only while they are missing')
  d = want(key + '~1')
  ok(await adoptFile(() => d, key + '~1', good), 'a key that had to make room is judged by the hash it was made from')
  d = want(key)
  ok(!(await adoptFile(() => d, key, bytesToAsset(new Uint8Array(100 * 1024).fill(8)))) && d.assets === undefined, 'other bytes under a wanted key are refused')
  const other = new Uint8Array(100 * 1024).fill(9)
  const otherKey = await assetKey(other)
  ok(!(await adoptFile(() => d, otherKey, bytesToAsset(other))) && d.assets === undefined, 'a file no message names is refused, whatever its hash')
  const small = new Uint8Array(100).fill(7)
  const sd = want(await assetKey(small))
  ok(!(await adoptFile(() => sd, sd.channels[0].messages[0].files![0].key, bytesToAsset(small))), 'a small one is refused: the session carries those, and would send this one on')
  let bad = 0
  for (const v of [null, 7, {}, 'https://evil.example/x', 'data:text/html,' + 'x'.repeat(90_000), 'data:image/png;base64,' + '*'.repeat(90_000)]) if (await adoptFile(() => d, key, v)) bad++
  ok(bad === 0 && d.assets === undefined, 'so is anything that is not base64 bytes')
  const late = want(key)
  const racing = adoptFile(() => late, key, good)
  late.channels[0].messages = []
  ok(!(await racing) && late.assets === undefined, 'and bytes whose message was deleted while they were being checked')
}

// ---- disappearing messages ----------------------------------------------------
{
  const NOW = 1_800_000_000_000
  const d = emptyDoc('Gone')
  const side = addChannel(d, 'side')!
  ok(JSON.stringify(TTL_CHOICES) === JSON.stringify([0, DAY, 7 * DAY, 30 * DAY, 90 * DAY]), 'the offered values are off, 1, 7, 30 and 90 days')
  ok(!setTtl(d, GENERAL, 3 * DAY, ANA.by, NOW) && d.channels[0].ttl === undefined, 'a value that is not offered is refused')
  ok(!setTtl(d, 'c-nope', DAY, ANA.by, NOW), 'and so is a channel that is not here')
  ok(setTtl(d, GENERAL, 7 * DAY, ANA.by, NOW) && d.channels[0].ttl === 7 * DAY &&
    JSON.stringify(d.channels[0].ttlSet) === JSON.stringify({ ttl: 7 * DAY, by: ANA.by, at: NOW }),
    'setting it records the value, who set it and when, as one value')
  ok(!setTtl(d, GENERAL, 7 * DAY, BEN.by, NOW + 1) && d.channels[0].ttlSet?.by === ANA.by, 'setting the same value again changes nothing')
  ok(JSON.stringify(ttlChange(d.channels[0])) === JSON.stringify({ ttl: 7 * DAY, by: ANA.by, at: NOW }), 'ttlChange() tells that change')
  {
    // a race left `ttl` from one person and `ttlSet` from the other: told as nobody's
    const c = { id: 'x', name: 'x', messages: [], ttl: 30 * DAY, ttlSet: { ttl: 0, by: BEN.by, at: NOW } }
    ok(ttlChange(c) === undefined, 'a recorded change that is not the value in force is not told (no one is named for what someone else did)')
    ok(ttlChange({ id: 'x', name: 'x', messages: [], ttlSet: { ttl: 0, by: BEN.by, at: NOW } })?.by === BEN.by, 'turning it off is told while it is off')
    ok([null, 'x', { ttl: 0, at: NOW }, { ttl: 0, by: 7, at: NOW }, { ttl: 0, by: 'u', at: 'x' }].every((v) => ttlChange({ id: 'x', name: 'x', messages: [], ttlSet: v as never }) === undefined),
      'a damaged record is not told')
  }
  ok(ttlOf(d.channels[1]) === 0, 'another channel is not affected')
  ok(ttlOf({ id: 'x', name: 'x', messages: [], ttl: 2 * 3_600_000 }) === 2 * 3_600_000, 'a newer build\'s other value is obeyed')
  ok([MIN_TTL - 1, 0, -5, NaN, Infinity, '7d', null].every((v) => ttlOf({ id: 'x', name: 'x', messages: [], ttl: v as number }) === 0),
    'a value under a minute, or not a finite number, is off: a damaged field cannot empty a channel')

  // messages: old, fresh, edited lately, from the future, in another channel
  const at = (msAgo: number): number => NOW - msAgo
  const old = post(d, GENERAL, ANA, 'old', undefined, at(8 * DAY))!
  const fresh = post(d, GENERAL, BEN, 'fresh', undefined, at(DAY))!
  const edited = post(d, GENERAL, ANA, 'old but edited', undefined, at(9 * DAY))!
  editMessage(d, edited.id, 'old but edited yesterday', at(DAY))
  const ahead = post(d, GENERAL, BEN, 'from the future', undefined, NOW + 365 * DAY)!
  const elsewhere = post(d, side.id, ANA, 'side, old', undefined, at(400 * DAY))!
  const reply = post(d, GENERAL, BEN, 'a reply to the old one', old.id, at(DAY))!
  // what belongs to the old message
  toggleReact(d, old.id, '👍', BEN.by, at(8 * DAY))
  toggleReact(d, fresh.id, '👍', ANA.by, at(DAY))
  togglePin(d, old.id, ANA.by, at(8 * DAY))
  togglePin(d, fresh.id, ANA.by, at(DAY))
  const bytes = bytesToAsset(new Uint8Array([1, 2, 3]))
  const shared = bytesToAsset(new Uint8Array([4, 5, 6]))
  const withFile = post(d, GENERAL, ANA, '', undefined, at(10 * DAY), undefined, [
    { key: 'sOnly', name: 'only.bin', mime: '', size: 3, dataUri: bytes },
    { key: 'sShared', name: 'shared.bin', mime: '', size: 3, dataUri: shared },
  ])!
  post(d, GENERAL, BEN, '', undefined, at(DAY), undefined, [{ key: 'sShared', name: 'again.bin', mime: '', size: 3, dataUri: shared }])

  const due = expiring(d, NOW)
  ok(JSON.stringify(due.get(GENERAL)?.slice().sort()) === JSON.stringify([old.id, edited.id, withFile.id].sort()) && !due.has(side.id),
    'expiring() names the messages older than the ttl, in channels that have one')
  const before = JSON.stringify(d)
  const n = expire(d, NOW)
  const ids = d.channels[0].messages.map((m) => m.id)
  ok(n === 3 && !ids.includes(old.id) && !ids.includes(withFile.id), `expire() deletes them and says how many (${n})`)
  ok(ids.includes(fresh.id) && ids.includes(reply.id), 'a message younger than the ttl stays')
  ok(!ids.includes(edited.id), 'an edit does not restart a message\'s clock: it goes by when it was written')
  ok(ids.includes(ahead.id), 'a message dated in the future stays, with nothing else to judge it by')
  ok(d.channels[1].messages.some((m) => m.id === elsewhere.id), 'a channel without a ttl keeps everything, however old')
  ok(!Object.keys(d.reacts ?? {}).some((k) => k.startsWith(old.id + ' ')) && reactionsOf(d, fresh.id).length === 1, 'its reactions go, and only its')
  ok(!isPinned(d, old.id) && isPinned(d, fresh.id), 'its pin goes, and only its')
  ok(!Object.hasOwn(d.assets ?? {}, 'sOnly') && Object.hasOwn(d.assets ?? {}, 'sShared'), 'the bytes of its file go, unless another message carries them')
  ok(threadRoot(d, reply.id) === reply.id, 'a reply to it stands alone')
  ok(!JSON.stringify(d).includes('"old"') && before.includes('"old"'), 'and none of its text is left in the document')
  ok(expire(d, NOW) === 0, 'a second run finds nothing')

  // first sight, for a message dated in the future
  const seen = (id: string): number | undefined => (id === ahead.id ? NOW - 8 * DAY : undefined)
  ok(ahead.at > NOW + FUTURE_SLACK && expire(d, NOW, seen) === 1 && !d.channels[0].messages.some((m) => m.id === ahead.id),
    'a message dated in the future goes by when this reader first saw it')
  const late = post(d, GENERAL, ANA, 'sent late', undefined, at(DAY))!
  ok(expire(d, NOW, () => NOW - 30 * DAY) === 0 && d.channels[0].messages.some((m) => m.id === late.id),
    'a first sight counts only for a message dated in the future: it never makes an ordinary one go early')

  // a time that is not a number: a peer's op can carry anything, and parseDoc
  // (which reads such a time as 0) does not see what arrives by sync
  for (const bad of ['x', null, undefined, NaN, {}]) {
    const m = post(d, GENERAL, BEN, 'no real time', undefined, NOW)!
    ;(m as { at: unknown }).at = bad
    ok(expire(d, NOW) >= 1 && !d.channels[0].messages.some((x) => x.id === m.id), `a message whose time is ${JSON.stringify(bad) ?? 'undefined'} is due, never kept forever`)
  }

  // a shorter ttl takes effect on what is already there; off keeps everything
  ok(setTtl(d, GENERAL, 0, BEN.by, NOW) && d.channels[0].ttl === undefined && JSON.stringify(d.channels[0].ttlSet) === JSON.stringify({ ttl: 0, by: BEN.by, at: NOW }),
    'turning it off removes the value and records who did')
  ok(expire(d, NOW + 1000 * DAY) === 0, 'and then nothing expires')
}
{
  // the fields are content: they load, and every copy keeps them
  const d = emptyDoc('Kept')
  setTtl(d, GENERAL, 30 * DAY, ANA.by, 77)
  const round = parseDoc(JSON.stringify(d))
  ok(round.ok && round.repaired.length === 0 && JSON.stringify(round.doc) === JSON.stringify(d), 'a talk with a ttl loads byte for byte')
  const off = emptyDoc('Plain')
  ok(JSON.stringify(parseDoc(JSON.stringify(off)).ok && (parseDoc(JSON.stringify(off)) as { doc: TalkDoc }).doc) === JSON.stringify(off) && !('ttl' in off.channels[0]),
    'and a talk without one has no such field, and loads byte for byte')
  const ttlFields = (x: TalkDoc): string => JSON.stringify([x.channels[0].ttl, x.channels[0].ttlSet])
  ok([readingCopy(d), forClipboard(d), duplicateAsNew(d, false)].every((c) => ttlFields(c) === ttlFields(d)),
    'a reading copy, the clipboard and a fresh talk keep the channel\'s ttl')
}
{
  // reactions left by a merge to a message that is gone
  const d = emptyDoc('R')
  const m = post(d, GENERAL, ANA, 'here', undefined, 1)!
  d.reacts = { [`${m.id} 👍 u-ben`]: 1, 'mGone 👍 u-ben': 2, 'mLate 👍 u-ana': 3 }
  const left = danglingReacts(d, (id) => id === 'mGone')
  ok(JSON.stringify(left) === JSON.stringify(['mGone 👍 u-ben']), 'a reaction to a message known to be deleted is found; one that may be early is not')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
