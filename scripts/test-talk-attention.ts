#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's attention signals, decided without a browser
// (talk/src/attention.ts, and the reader's switches in talk/src/viewer.ts).
//
//   node scripts/test-talk-attention.ts
//
//   COUNTS     unread across channels, a muted channel counting nothing but
//              its mentions, the channel being read counting nothing.
//   TITLE      Slack's convention: "(N) " for mentions, "* " for other unread,
//              nothing when all is read, and the neutral "bento/talk" while the
//              talk is sealed, whatever is unread. The app badge likewise.
//   WHO FOR    a mention of me, a reply to my message; never my own message,
//              never a reply to someone else's.
//   ARRIVALS   opening a talk is not news; only what came after is, once.
//   WORDS      a notification is plain text: markdown marks dropped, control
//              characters and newlines flattened, a peer's direction controls
//              (RLO, isolates) dropped, cut short by code points (no lone
//              surrogate); a sealed talk's says only "New mention" / "New reply".
//   READER     the notification switch and "mark all read" live in this
//              browser's storage by docId, never in the talk.
//
// MUTANTS (applied by hand, 2026-12-21, judged by exit code), each alone:
// attention.ts countAttention, count unread in muted channels too → the
// muted row goes red; tabTitle, drop the `if (sealed)` line → both sealed
// rows go red; noticeOf, use `n.text` instead of `plain(n.text, 160)` → the
// plain-text row and the one after it go red; Arrivals.take, drop
// `this.primed = true` → "a message that came after is news" goes red;
// oneLine, drop the direction-control or the lone-surrogate replace → the
// matching row goes red (red on the branch's first version, 2026-12-21).

// a localStorage for viewer.ts, before it is imported
const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  removeItem: (k: string) => { mem.delete(k) },
  clear: () => mem.clear(),
  key: (i: number) => [...mem.keys()][i] ?? null,
  get length() { return mem.size },
}

const { countAttention, titlePrefix, tabTitle, badgeOf, whyFor, Arrivals, noticeOf, noticeTag } = await import('../talk/src/attention.ts')
const { emptyDoc, post, addChannel } = await import('../talk/src/model.ts')
const viewer = await import('../talk/src/viewer.ts')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

console.log('bento/talk — attention signals\n')

// ---- COUNTS ------------------------------------------------------------------
{
  const chans = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const u: Record<string, number> = { a: 3, b: 5, c: 2 }
  const m: Record<string, number> = { a: 1, b: 0, c: 1 }
  const marks = (muted: string[]) => ({ unread: (id: string) => u[id], mentions: (id: string) => m[id], muted: (id: string) => muted.includes(id) })
  const all = countAttention(chans, marks([]))
  ok(all.unread === 10 && all.mentions === 2, `unread and mentions are summed over every channel (${JSON.stringify(all)})`)
  const muted = countAttention(chans, marks(['b', 'c']))
  ok(muted.unread === 3 && muted.mentions === 2, `a muted channel adds no unread, and its mention still counts (${JSON.stringify(muted)})`)
  const reading = countAttention(chans, marks([]), 'a')
  ok(reading.unread === 7 && reading.mentions === 1, `the channel being read counts nothing (${JSON.stringify(reading)})`)
}

// ---- TITLE and BADGE -------------------------------------------------------------
{
  ok(titlePrefix({ unread: 0, mentions: 0 }) === '', 'nothing unread: no prefix')
  ok(titlePrefix({ unread: 4, mentions: 0 }) === '* ', 'unread without a mention: "* "')
  ok(titlePrefix({ unread: 4, mentions: 2 }) === '(2) ', 'a mention: "(N) " with N the mentions, not every unread')
  ok(titlePrefix({ unread: 0, mentions: 140 }) === '(99+) ', 'and a large count is capped')
  ok(tabTitle('Design', { unread: 1, mentions: 1 }, false) === '(1) Design — bento/talk', 'the title is the prefix, the talk and the app')
  ok(tabTitle('Design', { unread: 9, mentions: 3 }, true) === 'bento/talk', 'a sealed talk keeps the neutral title, whatever is unread')
  ok(tabTitle('Design', { unread: 0, mentions: 0 }, true) === 'bento/talk' && tabTitle('Design', { unread: 0, mentions: 0 }, false) === 'Design — bento/talk',
    'and with nothing unread the titles are the ones before this change')
  ok(badgeOf({ unread: 4, mentions: 2 }, false) === 2 && badgeOf({ unread: 4, mentions: 0 }, false) === 'mark' && badgeOf({ unread: 0, mentions: 0 }, false) === null,
    'the app badge: the mentions as a number, other unread as a mark, else none')
  ok(badgeOf({ unread: 4, mentions: 2 }, true) === null, 'and none while sealed')
}

// ---- WHO FOR -----------------------------------------------------------------
{
  const doc = emptyDoc('t')
  const ch = doc.channels[0]
  const me = { by: 'u-me', name: 'Me' }, ana = { by: 'u-ana', name: 'Ana' }, ben = { by: 'u-ben', name: 'Ben' }
  const mine = post(doc, ch.id, me, 'my question')!
  const bens = post(doc, ch.id, ben, 'ben says')!
  const reply = post(doc, ch.id, ana, 'an answer', mine.id)!
  const otherReply = post(doc, ch.id, ana, 'to ben', bens.id)!
  const mention = post(doc, ch.id, ana, 'hey @Me', undefined, undefined, ['u-me'])!
  const plainMsg = post(doc, ch.id, ana, 'just talk')!
  const ownMention = post(doc, ch.id, me, 'note to @Me', undefined, undefined, ['u-me'])!
  ok(whyFor(ch, mention, 'u-me') === 'mention', 'a message that mentions me is for me')
  ok(whyFor(ch, reply, 'u-me') === 'reply', 'so is a reply to my message')
  ok(whyFor(ch, otherReply, 'u-me') === null && whyFor(ch, plainMsg, 'u-me') === null, 'a reply to someone else, or plain talk, is not')
  ok(whyFor(ch, ownMention, 'u-me') === null, 'nor is my own message, even one naming me')
  ok(whyFor(ch, mention, '') === null, 'and with no author id nothing is')
}

// ---- ARRIVALS ----------------------------------------------------------------------
{
  const doc = emptyDoc('t')
  post(doc, doc.channels[0].id, { by: 'u-a', name: 'A' }, 'old one')
  const arr = new Arrivals()
  ok(arr.take(doc).length === 0, 'the first look at a talk finds no news: opening it is not an arrival')
  const side = addChannel(doc, 'side')!
  const m = post(doc, side.id, { by: 'u-a', name: 'A' }, 'new one')!
  const got = arr.take(doc)
  ok(got.length === 1 && got[0].message.id === m.id && got[0].channel.id === side.id, 'a message that came after is news, with its channel')
  ok(arr.take(doc).length === 0, 'and only once')
}

// ---- WORDS ------------------------------------------------------------------------------
{
  const w = { mention: 'New mention', reply: 'New reply', files: (n: number) => `${n} file(s)` }
  const hostile = '**bold** <img src=x onerror=alert(1)> ~~gone~~ _it_\n> quoted\n`code`' + ' tail'.repeat(80)
  const n = noticeOf({ why: 'mention', sealed: false, name: 'Ana\n<b>Evil</b>', text: hostile, files: 0, channelName: 'general', talkTitle: 'Team' }, w)
  ok(!n.body.includes('**') && !n.body.includes('`') && !n.body.includes('~~') && !n.body.includes('> quoted') && !/[\n\r]/.test(n.body + n.title),
    `the body is the plain text, marks dropped and on one line (${JSON.stringify(n.body.slice(0, 70))})`)
  ok(n.body.startsWith('Ana <b>Evil</b>: bold <img src=x') && n.body.length <= 60 + 2 + 160,
    'the sender\'s name and the text are kept as the characters typed, and cut short')
  ok(n.title === '#general — Team', `the title names the channel and the talk (${n.title})`)
  const files = noticeOf({ why: 'reply', sealed: false, name: 'Ben', text: '', files: 2, channelName: 'c', talkTitle: '' }, w)
  ok(files.body === 'Ben: 2 file(s)' && files.title === '#c', `a message of files alone says so (${JSON.stringify(files)})`)
  const sealed = noticeOf({ why: 'mention', sealed: true, name: 'Ana', text: 'the secret plan', files: 0, channelName: 'secret-room', talkTitle: 'Private' }, w)
  ok(sealed.title === 'bento/talk' && sealed.body === 'New mention', `a sealed talk's notification names nobody and says nothing of the text (${JSON.stringify(sealed)})`)
  ok(noticeOf({ why: 'reply', sealed: true, name: 'A', text: 'x', files: 0, channelName: 'c', talkTitle: 't' }, w).body === 'New reply', 'and a reply says "New reply"')
  // a name that turns the line around, a channel with an unclosed isolate
  const spoof = noticeOf({ why: 'mention', sealed: false, name: 'Ana\u202Eevil\u2067', text: 'pay \u202Dme\u200F', files: 0, channelName: 'gen\u2066x', talkTitle: 'T\u061C' }, w)
  ok(!/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(spoof.title + spoof.body) && spoof.body === 'Anaevil: pay me' && spoof.title === '#genx — T',
    `direction controls from a peer cannot turn a notification's line around (${JSON.stringify(spoof)})`)
  // an emoji at the cut, both md.ts plain's and this file's own
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  const emo = noticeOf({ why: 'mention', sealed: false, name: '😀'.repeat(70), text: 'x'.repeat(158) + '😀😀😀', files: 0, channelName: 'c', talkTitle: '' }, w)
  ok(!lone.test(emo.body) && emo.body.endsWith('…') && Array.from(emo.body.split(': ')[0]).length === 60,
    `a cut never halves an emoji into a lone surrogate (${JSON.stringify(emo.body.slice(-6))})`)
  ok(noticeTag('d1', 'c1') !== noticeTag('d1', 'c2') && noticeTag('d1', 'c1') === noticeTag('d1', 'c1'), 'one notification tag per channel, so a newer one replaces the last')
}

// ---- READER ------------------------------------------------------------------------------
{
  const doc = emptyDoc('t')
  const side = addChannel(doc, 'side')!
  post(doc, doc.channels[0].id, { by: 'u-x', name: 'X' }, 'one')
  post(doc, side.id, { by: 'u-x', name: 'X' }, 'two')
  ok(!viewer.notifyOn(doc.docId), 'notifications are off until the reader turns them on')
  viewer.setNotify(doc.docId, true)
  ok(viewer.notifyOn(doc.docId) && !viewer.notifyOn('d-other'), 'turned on, for this talk only')
  ok(!JSON.stringify(doc).includes('notify'), 'and the talk itself never learns it')
  viewer.setNotify(doc.docId, false)
  ok(!viewer.notifyOn(doc.docId), 'and off again')
  const before = doc.channels.map((c) => viewer.unreadCount(doc, c.id, 'u-me'))
  viewer.markAllRead(doc)
  const after = doc.channels.map((c) => viewer.unreadCount(doc, c.id, 'u-me'))
  ok(before.join() === '1,1' && after.join() === '0,0', `mark all read clears every channel (${before} → ${after})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
