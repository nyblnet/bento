#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's search: the query language and what it finds.
//
//   node scripts/test-talk-search.ts
//
//   PARSER     parseQuery() on every modifier (from: in: has: is: mentions:
//              @me before: after: on: during:), quoted names and phrases,
//              smart quotes, repeats, unknown keys kept as words, and values
//              it cannot use reported in `invalid`.
//   HOSTILE    regex-ish, unbalanced, control-character, huge and odd-Unicode
//              queries never throw and match literally (nothing builds a
//              RegExp from what was typed).
//   FOLDING    case and accents ignored both ways; match ranges map back to
//              the ORIGINAL string, across decomposed letters and astral
//              characters; snippet() windows around the first match.
//   SEARCH     searchTalk()/search() over a fixed talk: each modifier, combos,
//              the reader's day under two injected zones (a message that is
//              the 29th in UTC and the 30th in Tokyo), from:me / mentions:me /
//              @me against the reader's id, is:thread for roots and replies,
//              context neighbours, `total` before the limit, newest first, and
//              the old call shape search(doc, q) still answering.
//
// MUTANTS (applied by hand, 2026-12-21, judged by exit code), each alone:
//   query.ts dayPasses(): drop `&& !day.startsWith(q.after)` → "after:2026-11
//     is after November" goes red.
//   query.ts folded(): drop `.normalize('NFD').replace(/\p{M}/gu, '')` → the five
//     accent rows go red.
//   model.ts searchTalk(): ignore opts.tz (dayOf(message.at)) → the Tokyo row
//     goes red under TZ=UTC (this rig sets TZ=UTC for itself).
//   model.ts searchTalk(): `w === 'me' ? … : nameMatches` back to `(me && by) ||
//     nameMatches` → the two from:me rows go red (it found "Melissa").
//   model.ts hasLink(): trust the cache without `hit.src === src` → "a link
//     added by an edit is found by has:link" goes red.
//   query.ts folded(): drop `.replace(/ς/g, 'σ')` → the final sigma row goes red.

process.env.TZ = 'UTC'

import { parseQuery, fold, matchRanges, snippet, dayOf, dayPasses, isEmpty } from '../talk/src/query.ts'
import { emptyDoc, addChannel, search, searchTalk, type TalkDoc, type Message } from '../talk/src/model.ts'

let checks = 0, failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

console.log('bento/talk — search\n')

// ---- PARSER ---------------------------------------------------------------------
{
  const q = parseQuery('hello World')
  ok(same(q.terms, ['hello', 'world']) && !q.from.length && !q.invalid.length, `plain words are folded terms (${JSON.stringify(q.terms)})`)
  ok(same(parseQuery('from:Ana').from, ['ana']) && same(parseQuery('from:@Ana').from, ['ana']), 'from:name and from:@name')
  ok(same(parseQuery('from:"Ana Lopez" x').from, ['ana lopez']) && same(parseQuery('from:"Ana Lopez" x').terms, ['x']), 'from:"a quoted name" keeps its space')
  ok(same(parseQuery('from:“Ana Lopez”').from, ['ana lopez']), 'and smart quotes count as quotes')
  ok(same(parseQuery('from:ana from:ben from:ana').from, ['ana', 'ben']), 'a repeated from: widens, once each')
  ok(same(parseQuery('in:#Design in:general').in, ['design', 'general']), 'in:#channel and in:channel')
  ok(same(parseQuery('has:file has:link has:pin has:reaction').has, ['file', 'link', 'pin', 'reaction']), 'has:file/link/pin/reaction')
  ok(same(parseQuery('has:files has:pinned is:pinned').has, ['file', 'pin']), 'their plural and is:pinned spellings')
  ok(parseQuery('is:thread').thread && !parseQuery('is:open').thread && same(parseQuery('is:open').invalid, ['is:open']), 'is:thread, and an unknown is: is reported')
  ok(same(parseQuery('mentions:me').mentions, ['me']) && same(parseQuery('@me').mentions, ['me']) && same(parseQuery('mentions:@Ben').mentions, ['ben']), 'mentions:me, @me, mentions:@name')
  ok(same(parseQuery('"@me"').terms, ['@me']), 'a quoted "@me" is the words, not the filter')
  const d = parseQuery('before:2026-11-30 after:2026-11-01 on:2026-11-15')
  ok(d.before === '2026-11-30' && d.after === '2026-11-01' && d.on === '2026-11-15', 'before:, after:, on: take a date')
  ok(parseQuery('during:2026-11').on === '2026-11' && parseQuery('before:2026').before === '2026', 'during: is on:, and a month or a year is a date')
  ok(parseQuery('before:2026-12-01 before:2026-11-01').before === '2026-11-01' && parseQuery('after:2026-10-01 after:2026-11-01').after === '2026-11-01', 'two before: keep the earlier, two after: the later')
  const bad = parseQuery('before:soon after:2026-13-01 on:2026-02-30 has:car')
  ok(same(bad.invalid, ['before:soon', 'after:2026-13-01', 'on:2026-02-30', 'has:car']) && bad.before === undefined && !bad.has.length && isEmpty(bad),
    `values it cannot use filter nothing and are reported (${JSON.stringify(bad.invalid)})`)
  ok(isEmpty(parseQuery('from: in: has: in:# from:@ mentions:@')) && !parseQuery('from: in: has: in:# from:@ mentions:@').invalid.length, 'a modifier with no value yet (still typing) is quietly nothing')
  const kept = parseQuery('https://example.com note:x 10:30')
  ok(same(kept.terms, ['https://example.com', 'note:x', '10:30']), `an unknown key: is an ordinary word (${JSON.stringify(kept.terms)})`)
  ok(same(parseQuery('"Quarterly   numbers" ok').terms, ['quarterly numbers', 'ok']), 'a "quoted phrase" is one term')
  ok(same(parseQuery('"never closed').terms, ['never closed']), 'an unclosed quote runs to the end')
  ok(same(parseQuery('FROM:Ana IN:General').from, ['ana']) && same(parseQuery('FROM:Ana IN:General').in, ['general']), 'keys in any case')
  ok(isEmpty(parseQuery('')) && isEmpty(parseQuery('   \t\n ')), 'an empty query is empty')
}

// ---- HOSTILE -----------------------------------------------------------------------
{
  const nasty = ['(', ')', '[a-', '.*', '\\', '\\u{', '?<=', '(?:', '^$', '|', '+', '{1,}', 'a**', '"', '“', 'from:"', 'from:(', 'in:[', 'before:\\d', '\u0000', '\u202e', '\ud800', '🙂'.repeat(500), 'x'.repeat(20000)]
  let threw = ''
  for (const s of nasty) {
    try { parseQuery(s); matchRanges(s + ' ' + s, parseQuery(s).terms); snippet(s, parseQuery(s).terms, 40) } catch (e) { threw = s + ': ' + (e as Error).message; break }
  }
  ok(!threw, `no hostile query throws (${threw.slice(0, 80) || 'none'})`)
  ok(same(parseQuery('.*').terms, ['.*']) && same(matchRanges('a.*b and anything', ['.*']), [[1, 3]]), '`.*` is the two characters, not a pattern')
  ok(same(matchRanges('x(y', ['(']), [[1, 2]]) && !matchRanges('anything', ['[a-']).length, 'an unbalanced bracket is a character too')
  const d = emptyDoc('t')
  d.channels[0].messages = [{ id: 'm1', by: 'u', name: 'A', at: 1, text: 'cost is $5 (approx.)' }, { id: 'm2', by: 'u', name: 'A', at: 2, text: 'something else' }]
  ok(search(d, '$5 (approx.)').length === 1 && search(d, '.*').length === 0, 'and search finds it literally and nothing else')
}

// ---- FOLDING -----------------------------------------------------------------------
{
  ok(fold('Élan VITAL') === 'elan vital', 'fold drops case and accents')
  ok(fold('e\u0301') === 'e' && fold('Ångström') === 'angstrom', 'composed and decomposed letters fold the same')
  ok(same(matchRanges('Café crème', [fold('creme')]), [[5, 10]]), 'an unaccented word finds the accented one, at its place in the original')
  ok(same(matchRanges('Cafe\u0301 ok', ['cafe']), [[0, 5]]), 'a decomposed accent is inside the range it belongs to')
  ok(same(matchRanges('🙂 Ana 🙂 ana', ['ana']), [[3, 6], [10, 13]]), 'ranges count UTF-16 units across astral characters')
  ok(same(matchRanges('aaaa', ['aa', 'a']), [[0, 4]]), 'overlapping matches merge')
  // a capital sigma lowers to σ wherever it stands, so a typed word ending in
  // ς must fold to σ too, or "σας" never finds "ΣΑΣ" (nor "Σας" in "ΣΑΣ")
  ok(fold('σας') === fold('ΣΑΣ') && same(matchRanges('Είπε ΣΑΣ', [fold('σας')]), [[5, 8]]), `a final sigma folds as sigma (${fold('σας')} / ${fold('ΣΑΣ')})`)
  ok(same(matchRanges('abc', ['', 'zz']), []), 'an empty term or a miss marks nothing')
  const long = 'x '.repeat(300) + 'needle' + ' y'.repeat(300)
  const sn = snippet(long, ['needle'], 80)
  ok(sn.text.length <= 82 && sn.text.startsWith('…') && sn.text.endsWith('…') && sn.ranges.length === 1 && sn.text.slice(sn.ranges[0][0], sn.ranges[0][1]) === 'needle',
    `a long text is windowed around its first match, the range still on it (${JSON.stringify(sn.ranges)})`)
  ok(same(snippet('short Needle', ['needle']), { text: 'short Needle', ranges: [[6, 12]] }), 'a short one is whole')
}

// ---- DAYS ----------------------------------------------------------------------------
{
  const t = Date.UTC(2026, 10, 29, 20, 0) // 29 Nov 20:00 UTC = 30 Nov 05:00 in Tokyo
  ok(dayOf(t, 0) === '2026-11-29' && dayOf(t, 540) === '2026-11-30' && dayOf(t, -300) === '2026-11-29', 'a day is the reader\'s: the zone offset moves it')
  ok(dayOf(t) === '2026-11-29', 'with no offset, the runtime\'s zone (UTC here)')
  ok(dayOf(0) === '' && dayOf(NaN) === '' && dayOf(Number.MAX_VALUE) === '', 'a time that is not one has no day')
  const q = (s: string) => parseQuery(s)
  ok(dayPasses(q('before:2026-11-30'), '2026-11-29') && !dayPasses(q('before:2026-11-30'), '2026-11-30'), 'before: excludes its own day')
  ok(dayPasses(q('after:2026-11-29'), '2026-11-30') && !dayPasses(q('after:2026-11-29'), '2026-11-29'), 'after: excludes its own day')
  ok(!dayPasses(q('after:2026-11'), '2026-11-30') && dayPasses(q('after:2026-11'), '2026-12-01'), 'after:2026-11 is after November')
  ok(dayPasses(q('before:2026-11'), '2026-10-31') && !dayPasses(q('before:2026-11'), '2026-11-01'), 'before:2026-11 is before November')
  ok(dayPasses(q('on:2026-11'), '2026-11-30') && !dayPasses(q('on:2026-11'), '2026-12-01') && dayPasses(q('on:2026-11-30'), '2026-11-30'), 'on: a month or a day')
  ok(!dayPasses(q('on:2026'), '') && dayPasses(q('hello'), ''), 'an undated message fails a date filter and passes none asked')
}

// ---- SEARCH ------------------------------------------------------------------------------
function fixed(): TalkDoc {
  const d = emptyDoc('Search')
  const at = (day: number, h: number): number => Date.UTC(2026, 10, day, h, 0)
  const m = (id: string, by: string, name: string, when: number, text: string, more: Partial<Message> = {}): Message => ({ id, by, name, at: when, text, ...more })
  const g = d.channels[0]
  g.messages = [
    m('g1', 'u-ana', 'Ana Lopez', at(10, 9), 'Quarterly numbers are in'),
    m('g2', 'u-ben', 'Ben', at(10, 10), 'see https://example.com/report for the numbers', { re: 'g1' }),
    m('g3', 'u-cy', 'Cy', at(20, 9), 'Lunch? @Ana Lopez', { mentions: ['u-ana'] }),
    m('g4', 'u-ana', 'Ana Lopez', at(29, 20), 'late night café notes', { files: [{ key: 'k1', name: 'plan.pdf', mime: 'application/pdf', size: 3 }] }),
    m('g5', 'u-ben', 'Ben', at(30, 12), 'numbers look fine'),
  ]
  const r = addChannel(d, 'design')!
  r.messages = [
    m('d1', 'u-ben', 'Ben', at(12, 9), 'mockups: the numbers page'),
    m('d2', 'u-banana', 'Banana Bot', at(13, 9), 'numbers bot'),
  ]
  const r2 = addChannel(d, 'design-review')!
  r2.messages = [m('r1', 'u-ana', 'Ana Lopez', at(14, 9), 'review numbers')]
  d.pins = { g5: { by: 'u-cy', at: 1 } }
  d.reacts = { 'g1 👍 u-ben': 1 }
  return d
}
{
  const d = fixed()
  const ids = (q: string, opts = {}) => searchTalk(d, q, 200, opts).hits.map((h) => h.message.id).sort().join()
  ok(ids('numbers') === 'd1,d2,g1,g2,g5,r1', `free words over every channel (${ids('numbers')})`)
  ok(search(d, 'numbers').map((h) => h.message.id).join() === 'g5,r1,d2,d1,g2,g1', 'newest first, and the old call shape search(doc, q) still answers')
  ok(ids('from:ana') === 'g1,g4,r1' && ids('from:lopez') === 'g1,g4,r1', `from: matches a name or a word of it (${ids('from:ana')})`)
  ok(ids('from:"Ana Lopez" numbers') === 'g1,r1', 'from:"quoted name" with a word')
  ok(!ids('from:ana').includes('d2'), 'from:ana is not Banana')
  ok(ids('from:ana from:ben') === 'd1,g1,g2,g4,g5,r1', 'two from: are either')
  ok(ids('in:design') === 'd1,d2', `in: an exact channel name is that channel only (${ids('in:design')})`)
  ok(ids('in:#desi') === 'd1,d2,r1', 'with no exact name, every channel it begins')
  ok(ids('in:general from:ben') === 'g2,g5', 'in: with from:')
  ok(ids('in:nowhere') === '', 'a channel that is not there finds nothing')
  ok(ids('has:file') === 'g4' && ids('has:link') === 'g2' && ids('has:pin') === 'g5' && ids('has:reaction') === 'g1', 'has:file, has:link, has:pin, has:reaction')
  ok(ids('has:file has:pin') === '', 'two has: both must hold')
  ok(ids('plan.pdf') === 'g4', 'a word finds a file by its name')
  ok(ids('is:thread') === 'g1,g2', 'is:thread: the root with replies and its reply')
  ok(ids('mentions:me', { me: 'u-ana' }) === 'g3' && ids('@me', { me: 'u-ana' }) === 'g3' && ids('mentions:me', { me: 'u-ben' }) === '', 'mentions:me and @me are the reader\'s')
  ok(ids('mentions:me') === '', 'and with no reader id, mention nobody')
  ok(ids('mentions:ana') === 'g3', 'mentions:name finds the people of that name')
  ok(ids('from:me', { me: 'u-ben' }) === 'd1,g2,g5', 'from:me is the reader\'s own')
  ok(ids('cafe') === 'g4' && ids('CAFÉ') === 'g4' && ids('Cafe\u0301') === 'g4', 'accents and case ignored both ways')
  ok(ids('"numbers are"') === 'g1' && ids('numbers are') === 'g1', 'a phrase')
  ok(ids('"are numbers"') === '', 'a phrase in the wrong order is not there')
  ok(ids('before:2026-11-13 numbers') === 'd1,g1,g2', 'before: with a word')
  ok(ids('after:2026-11-20') === 'g4,g5', 'after: excludes its day')
  ok(ids('on:2026-11-10') === 'g1,g2', 'on: one day')
  ok(ids('on:2026-11-29', { tz: 0 }) === 'g4' && ids('on:2026-11-30', { tz: 540 }) === 'g4,g5', 'the reader\'s zone decides the day (29th in UTC, 30th in Tokyo)')
  ok(ids('before:soon numbers') === ids('numbers'), 'an unusable modifier filters nothing')
  ok(ids('before:soon') === '' && searchTalk(d, 'before:soon').query.invalid[0] === 'before:soon', 'and alone lists nothing, but says what it did not understand')

  const h = searchTalk(d, 'numbers', 200).hits.find((x) => x.message.id === 'g2')!
  ok(h.prev?.id === 'g1' && h.next?.id === 'g3', 'a hit carries the messages either side of it')
  ok(same(h.ranges, [[39, 46]]) && h.message.text.slice(39, 46) === 'numbers', `and where the words are in its text (${JSON.stringify(h.ranges)})`)
  const first = searchTalk(d, 'Quarterly', 200).hits[0]
  ok(first.prev === undefined && first.next?.id === 'g2', 'the first of a channel has no message before it')
  const nameOnly = searchTalk(d, 'banana', 200).hits[0]
  ok(nameOnly?.message.id === 'd2' && nameOnly.ranges.length === 0, 'a hit on the name alone marks nothing in the text')
  const lim = searchTalk(d, 'numbers', 2)
  ok(lim.hits.length === 2 && lim.total === 6, 'total counts every match; the limit cuts the list')

  // an edit in place is seen (the folded text is cached per message)
  searchTalk(d, 'lunch')
  d.channels[0].messages[2].text = 'Dinner instead'
  ok(ids('lunch') === '' && ids('dinner') === 'g3', 'an edited message is searched as it reads now')
  // and so is has:link, whose answer is cached per message too
  ids('has:link')
  d.channels[0].messages[2].text = 'Dinner at https://example.org/menu'
  ok(ids('has:link') === 'g2,g3', `a link added by an edit is found by has:link (${ids('has:link')})`)
  d.channels[0].messages[2].text = 'Dinner instead'
  ok(ids('has:link') === 'g2', 'and a link edited away is not')

  // a document a peer wrote: fields of the wrong type are not a crash
  const odd = emptyDoc('odd')
  odd.channels[0].messages = [{ id: 'x', by: 'u', name: 7 as unknown as string, at: 'soon' as unknown as number, text: null as unknown as string, files: 'no' as unknown as [] }]
  let crashed = ''
  try { searchTalk(odd, 'from:x has:file before:2026 is:thread 7') } catch (e) { crashed = (e as Error).message }
  ok(!crashed, `odd field types in a message do not throw (${crashed || 'none'})`)

  // `me` is the reader, never the start of a name: from:me must not find a
  // "Melissa" or a "Mei" (a name prefix match would)
  const mine = emptyDoc('me')
  const stamp = Date.UTC(2026, 10, 1, 12)
  mine.channels[0].messages = [
    { id: 'm1', by: 'u-me', name: 'Ben', at: stamp, text: 'mine' },
    { id: 'm2', by: 'u-mel', name: 'Melissa', at: stamp + 1, text: 'hers' },
  ]
  const who = (q: string, opts = {}) => searchTalk(mine, q, 200, opts).hits.map((x) => x.message.id).sort().join()
  ok(who('from:me', { me: 'u-me' }) === 'm1', `from:me is the reader only, not a name that starts "me" (${who('from:me', { me: 'u-me' })})`)
  ok(who('from:me') === '', `and with no reader id, from:me finds nobody (${who('from:me')})`)
  ok(who('from:mel') === 'm2', 'a name that starts "me" is still found by more of it')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
