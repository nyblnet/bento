#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk read receipts: the format and the logic (talk/src/receipts.ts,
// model.ts rule 5). The merge of two readers is in scripts/test-talk-sync.ts;
// the screen, with two live people, in section 18 of test-talk-browser.mjs.
//
//   node scripts/test-talk-receipts.ts
//
//   FORMAT    `seen` is an optional doc-level map, "<channelId> <authorId>" →
//             { m, at, name? }. A talk nobody opted into has no field, and a
//             file without it loads byte for byte; one with it too. A value
//             that is not a map is dropped on load and reported, and a dotted
//             key an older build wrote is folded back.
//   WRITING   one key per reader per channel, only for a message in that
//             channel, only when it moves; a reader's opt-out removes every
//             key of theirs and no one else's; a channel's delete takes its
//             keys; a receipt racing that delete is dropped once the channel
//             is known deleted, and not before.
//   READING   whatever a peer wrote is read defensively: a key naming a
//             message that is not here says nothing, a malformed value is no
//             receipt, a name is one line of text, and "seen by" is a
//             receipt AT or AFTER the message, never the reader's own.
//   COPIES    every copy of the file keeps receipts (they are content, and the
//             UI says so); a fresh talk drops them with the messages.
//   THROTTLE  at most one write per channel every SEEN_EVERY ms.
//
// Mutants applied by hand (2026-12-21), each alone, judged by exit code:
//   receipts.ts clearSeen deletes nothing → the four opt-out rows go red
//   (and the channel rows that start from what it left);
//   model.ts deleteChannel without the `seen` line → "deleting a channel
//   removes its receipts" goes red (and the two after it);
//   receipts.ts seenBy with `r.index > at` → "seen by: at or after" goes red.

import {
  GENERAL, emptyDoc, post, deleteChannel, addChannel, parseDoc, deleteMessage,
} from '../talk/src/model.ts'
import {
  SEEN_EVERY, seenKey, writeSeen, clearSeen, readersOf, seenBy, seenWait, dropDanglingSeen, mySeen, readSeen, seenName,
} from '../talk/src/receipts.ts'
import { TALK_FIELDS, DOC_MAPS } from '../talk/src/docclass.ts'
import { readingCopy, duplicateAsNew, forClipboard } from '../talk/src/share.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const ANA = { by: 'u-ana', name: 'Ana' }
const BEN = { by: 'u-ben', name: 'Ben' }
const CY = { by: 'u-cy', name: '' }

console.log('bento/talk — read receipts\n')

// ---- format ----------------------------------------------------------------------
{
  ok(DOC_MAPS.includes('seen') && TALK_FIELDS.seen === 'content', '`seen` is a doc-level map merged per key, classed content')
  const d = emptyDoc('Seen')
  const a = post(d, GENERAL, ANA, 'one', undefined, 1)!
  ok(d.seen === undefined && readersOf(d, GENERAL).length === 0, 'a talk nobody opted into has no seen field')
  ok(writeSeen(d, GENERAL, BEN, a.id, 10) && JSON.stringify(d.seen) === JSON.stringify({ [`${GENERAL} ${BEN.by}`]: { m: a.id, at: 10, name: 'Ben' } }),
    'a receipt is one key "<channel> <reader>" → { m, at, name }')

  const old = '{"format":"bento/talk","version":1,"docId":"d-old","title":"Old","channels":[{"id":"c-general","name":"general","messages":[{"id":"m1","by":"u-ana","name":"Ana","at":5,"text":"hi"}]}],"pins":{"m1":{"by":"u-ana","at":6}}}'
  const loaded = parseDoc(old)
  ok(loaded.ok && loaded.repaired.length === 0 && JSON.stringify(loaded.doc) === old && !('seen' in loaded.doc), 'a file written before `seen` existed loads byte for byte, with no seen field added')
  const withSeen = JSON.stringify(d)
  const round = parseDoc(withSeen)
  ok(round.ok && round.repaired.length === 0 && JSON.stringify(round.doc) === withSeen, 'and a file that has receipts loads byte for byte too')
  const future = '{"format":"bento/talk","version":1,"docId":"d-f","title":"F","channels":[{"id":"c-general","name":"general","messages":[{"id":"m1","by":"u-ana","name":"Ana","at":5,"text":"hi"}]}],"seen":{"c-general u-ben":{"m":"m1","at":7,"device":"phone","more":[1,2]}}}'
  const fut = parseDoc(future)
  ok(fut.ok && JSON.stringify(fut.doc) === future && readersOf(fut.doc, GENERAL).length === 1, 'a receipt with fields a newer build added keeps them, and still reads')
  const notMap = parseDoc(JSON.stringify({ ...emptyDoc('NotMap'), seen: ['x'] }))
  ok(notMap.ok && notMap.doc.seen === undefined && notMap.repaired.includes('read receipts'), 'a seen field that is not a map is dropped on load, and reported')
  const dotted = parseDoc('{"format":"bento/talk","version":1,"docId":"d-dot","title":"Dotted","channels":[{"id":"c-general","name":"general","messages":[{"id":"m1","by":"u-ana","name":"Ana","at":5,"text":"one"}]}],"seen.c-general u-ben":{"m":"m1","at":9}}')
  ok(dotted.ok && !('seen.c-general u-ben' in dotted.doc) && dotted.doc.seen?.['c-general u-ben']?.m === 'm1' && dotted.repaired.length === 1,
    'a receipt an older build wrote as a literal "seen.<key>" is folded back into the map on load')
}

// ---- writing ---------------------------------------------------------------------
{
  const d = emptyDoc('Write')
  const side = addChannel(d, 'side')!
  const [m1, m2, m3] = ['one', 'two', 'three'].map((x, i) => post(d, GENERAL, ANA, x, undefined, i + 1)!)
  const s1 = post(d, side.id, BEN, 'side one', undefined, 9)!
  ok(writeSeen(d, GENERAL, BEN, m1.id, 100) && mySeen(d, GENERAL, BEN.by)?.m === m1.id, 'a reader\'s receipt is written')
  ok(!writeSeen(d, GENERAL, BEN, m1.id, 200) && mySeen(d, GENERAL, BEN.by)?.at === 100, 'writing the same message again changes nothing (only a move is written)')
  ok(writeSeen(d, GENERAL, BEN, m3.id, 300) && Object.keys(d.seen!).length === 1 && mySeen(d, GENERAL, BEN.by)?.m === m3.id, 'a move replaces the reader\'s one key in that channel')
  ok(!writeSeen(d, GENERAL, BEN, s1.id, 301) && !writeSeen(d, GENERAL, BEN, 'm-nope', 302) && !writeSeen(d, 'c-nope', BEN, m1.id, 303),
    'a message that is not in that channel, or a channel that is not here, is never written')
  ok(!writeSeen(d, GENERAL, { by: 'u x', name: 'x' }, m1.id, 304) && !writeSeen(d, GENERAL, { by: '', name: 'x' }, m1.id, 305), 'nor is an author id that cannot be a key')
  ok(writeSeen(d, side.id, BEN, s1.id, 310) && writeSeen(d, GENERAL, ANA, m2.id, 320) && writeSeen(d, GENERAL, CY, m2.id, 330) && Object.keys(d.seen!).length === 4,
    'one key per reader per channel: Ben in two channels, Ana and Cy in one')
  ok(!('name' in d.seen![seenKey(GENERAL, CY.by)]), 'a reader with no name writes none')

  ok(clearSeen(d, BEN.by) === 2 && mySeen(d, GENERAL, BEN.by) === undefined && mySeen(d, side.id, BEN.by) === undefined, 'turning receipts off removes every key of that reader, in every channel')
  ok(Object.keys(d.seen!).sort().join() === [seenKey(GENERAL, ANA.by), seenKey(GENERAL, CY.by)].sort().join(), 'and nobody else\'s')
  d.seen!['c-general x u-ben'] = { m: m1.id, at: 1 }
  ok(clearSeen(d, BEN.by) === 0 && Object.hasOwn(d.seen!, 'c-general x u-ben'), 'a key that only ends in the reader\'s id is not theirs')
  delete d.seen!['c-general x u-ben']
  ok(clearSeen(d, ANA.by) === 1 && clearSeen(d, CY.by) === 1 && d.seen === undefined, 'when the last receipt goes, so does the field')

  writeSeen(d, side.id, BEN, s1.id, 400)
  writeSeen(d, GENERAL, BEN, m1.id, 401)
  ok(deleteChannel(d, side.id) && Object.keys(d.seen!).join() === seenKey(GENERAL, BEN.by), 'deleting a channel removes its receipts, and no other')

  // a receipt that raced its channel's delete
  d.seen![seenKey('c-gone', ANA.by)] = { m: 'm-x', at: 1 }
  d.seen![seenKey('c-late', ANA.by)] = { m: 'm-y', at: 1 }
  ok(dropDanglingSeen(d, () => false) === 0 && Object.keys(d.seen!).length === 3, 'a receipt for a channel that is not here is kept while the channel is not known deleted (it may be on its way)')
  ok(dropDanglingSeen(d, (id) => id === 'c-gone') === 1 && !Object.hasOwn(d.seen!, seenKey('c-gone', ANA.by)) && dropDanglingSeen(d, () => true) === 1,
    'once it is known deleted, its receipts go; a receipt whose channel is here never does')
  ok(Object.keys(d.seen!).join() === seenKey(GENERAL, BEN.by), 'what is left is the one for a channel that is here')
}

// ---- reading -----------------------------------------------------------------------
{
  const d = emptyDoc('Read')
  const [m1, m2, m3] = ['one', 'two', 'three'].map((x, i) => post(d, GENERAL, i === 1 ? BEN : ANA, x, undefined, i + 1)!)
  writeSeen(d, GENERAL, BEN, m2.id, 50)
  writeSeen(d, GENERAL, { by: 'u-dee', name: '' }, m3.id, 60)
  writeSeen(d, GENERAL, ANA, m3.id, 70)
  ok(seenBy(d, GENERAL, m1.id, ANA.by).map((r) => r.by).join() === 'u-dee,u-ben' && seenBy(d, GENERAL, m2.id, ANA.by).map((r) => r.by).join() === 'u-dee,u-ben' && seenBy(d, GENERAL, m3.id, ANA.by).map((r) => r.by).join() === 'u-dee',
    'seen by: at or after — a receipt at a later message counts for every one before it, newest receipt first')
  ok(!seenBy(d, GENERAL, m1.id, ANA.by).some((r) => r.by === ANA.by) && seenBy(d, GENERAL, m1.id).some((r) => r.by === ANA.by), 'the reader\'s own receipt is left out of what they are shown')
  ok(readersOf(d, GENERAL).find((r) => r.by === BEN.by)?.name === 'Ben' && readersOf(d, GENERAL).find((r) => r.by === 'u-dee')?.name === '', 'a reader is named by their receipt, and a reader with no name is named by nobody')
  delete d.seen![seenKey(GENERAL, BEN.by)].name
  ok(readersOf(d, GENERAL).find((r) => r.by === BEN.by)?.name === 'Ben', 'a receipt with no name takes the name its author last wrote under')

  // whatever a peer wrote
  const peer = d.seen as Record<string, unknown>
  peer[seenKey(GENERAL, 'u-gone')] = { m: 'm-deleted', at: 80 }
  peer[seenKey(GENERAL, 'u-bad1')] = 'yes'
  peer[seenKey(GENERAL, 'u-bad2')] = { m: 7, at: 'soon' }
  peer[seenKey(GENERAL, 'u-bad3')] = { m: m1.id, at: 'soon', name: 42 }
  peer['c-general'] = { m: m1.id, at: 1 }
  peer['c-general u x'] = { m: m1.id, at: 1 }
  const rs = readersOf(d, GENERAL)
  ok(!rs.some((r) => ['u-gone', 'u-bad1', 'u-bad2'].includes(r.by)) && rs.some((r) => r.by === 'u-bad3' && r.at === 0 && r.name === ''),
    'a receipt for a message that is not here, or that is not a receipt, says nothing; bad fields read as empty')
  ok(!rs.some((r) => r.by.includes(' ') || r.by === ''), 'a key that is not "<channel> <reader>" is nobody\'s')
  ok(readSeen(null) === undefined && readSeen({ m: '' }) === undefined && readSeen({ m: 'x', at: 1 })?.m === 'x', 'readSeen takes only an object with a message id')
  ok(readSeen({ m: 'x', at: 1e300 })?.at === 0 && readSeen({ m: 'x', at: -1e300 })?.at === 0 && readSeen({ m: 'x', at: 8.64e15 })?.at === 8.64e15, 'a time a Date cannot hold is unknown')
  const hostile = seenName('<img src=x onerror=alert(1)>\n\u202eevil\u0000' + 'x'.repeat(200))
  ok(hostile.startsWith('<img src=x onerror=alert(1)> evil') && [...hostile].length === 60 && !/[\n\u202e\u0000]/.test(hostile),
    'a name is one line of text: no line break, no bidi override or control, at most 60 characters (markup stays characters; the view sets textContent)')
  ok(deleteMessage(d, m3.id) && seenBy(d, GENERAL, m1.id, ANA.by).every((r) => r.by !== 'u-dee'), 'a receipt whose message was deleted says nothing until its reader reads again')
}

// ---- copies ---------------------------------------------------------------------------
{
  const d = emptyDoc('Copies')
  const m = post(d, GENERAL, ANA, 'hello', undefined, 1)!
  writeSeen(d, GENERAL, BEN, m.id, 5)
  const k = seenKey(GENERAL, BEN.by)
  ok(Object.hasOwn(readingCopy(d).seen ?? {}, k) && Object.hasOwn(forClipboard(d).seen ?? {}, k) && Object.hasOwn(duplicateAsNew(d, true).seen ?? {}, k),
    'every copy of the file keeps the receipts (they are the talk\'s, as the opt-in says)')
  const fresh = duplicateAsNew(d, false)
  ok(fresh.seen === undefined && !JSON.stringify(fresh).includes(BEN.by), 'a fresh talk drops them with the messages: no author id of the old talk is left')
}

// ---- throttle ---------------------------------------------------------------------------
{
  ok(SEEN_EVERY === 10_000, 'receipts are written at most once every 10 s per channel')
  ok(seenWait(undefined, 5) === 0 && seenWait(1000, 1000 + SEEN_EVERY) === 0 && seenWait(1000, 4000) === SEEN_EVERY - 3000,
    'the first write is at once, the next waits out the rest of the 10 s')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
