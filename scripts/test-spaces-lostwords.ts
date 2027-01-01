#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which of my words somebody may not have seen (spaces/src/lostwords.ts), in node: what is remembered in the file, how much and
// for how long, and from which clock on it counts. The browser half is test-spaces-lost-words-browser.mjs.
//
//   node scripts/test-spaces.mjs lostwords
import { Unseen, putAway, sayOf, takeAway, times, wordsOf } from '../spaces/src/lostwords.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const S = (x: unknown): string => JSON.stringify(x)
const DAY = 86_400_000, NOW = 1_800_000_000_000
const read = (away: unknown): unknown => { const d = { collab: { room: 'r', away } }; const r = takeAway(d, NOW); return 'away' in d.collab ? 'left in the document' : r }

ok(S(read([{ a: 'me', c: 3, t: NOW - DAY }])) === S([{ a: 'me', c: 3, t: NOW - DAY }]), 'what the app wrote is read, and taken out of the open document')
for (const [name, v] of [
  ['no list', { a: 'x', c: 1 }], ['a text', 'x'.repeat(1e6)], ['nothing', null], ['no writer', [{ c: 1 }, null, 5, [], 'x']], ['a name of a million letters', [{ a: 'x'.repeat(1e6), c: 1, t: NOW }]],
  ['markup for a name', [{ a: '<img src=x>', c: 1, t: NOW }]], ['no clock', [{ a: 'x', t: NOW }, { a: 'x', c: '1', t: NOW }, { a: 'x', c: -1, t: NOW }, { a: 'x', c: 1.5, t: NOW }, { a: 'x', c: 1e300, t: NOW }]], ['older than two weeks', [{ a: 'x', c: 1, t: NOW - 15 * DAY }]],
] as Array<[string, unknown]>) ok(S(read(v)) === '[]', `dropped: ${name}`)
ok(takeAway({}, NOW).length === 0, 'a space without keys has none')
{
  const huge = Array.from({ length: 200_000 }, (_, i) => ({ a: `w${i}`, c: i, t: NOW, more: 'x'.repeat(20) })), t0 = performance.now(), r = read(huge) as Array<{ a: string }>, ms = performance.now() - t0
  ok(r.length === 20 && r[19].a === 'w199999' && !S(r).includes('more') && ms < 50, `of 200,000 entries the last twenty stay, with nothing else in them (${ms.toFixed(1)} ms)`)
  const f = read([{ a: 'x', c: 1, t: NOW + 1000 * DAY }, { a: 'y', c: 1 }]) as Array<{ t: number }>
  ok(f.every((x) => x.t === NOW), 'a day to come, or none, counts as today: it ends, too')
}
{
  // a file written in, saved and opened again for a year
  let file: { collab: { away?: unknown } } = { collab: {} }, most = 0, oldest = 0
  for (let day = 0; day < 365; day++) for (let i = 0; i < 3; i++) {
    const t = NOW + day * DAY + i, u = new Unseen(`d${day}-${i}`, 10, takeAway(file, t))
    putAway(file, u.keep(20, t + 1)); file = JSON.parse(S(file))
    const l = file.collab.away as Array<{ t: number }>
    most = Math.max(most, l.length); oldest = Math.max(oldest, ...l.map((x) => t - x.t))
  }
  ok(most === 20 && oldest < 14 * DAY && S(file).length < 1200, `a year of three windows a day: at most ${most} writers, ${(oldest / DAY).toFixed(0)} days, ${S(file).length} bytes`)
  const quiet = { collab: { away: [{ a: 'x', c: 1, t: NOW }] } }
  putAway(quiet, new Unseen('me', 10, []).keep(10, NOW)); ok(!('away' in quiet.collab), 'a window in which nobody wrote leaves no mark')
}
{
  const u = new Unseen('me', 5, [{ a: 'before', c: 2, t: NOW }])
  u.link(true, 5, NOW); u.peers([{ actor: 'ann', at: NOW }], 5, NOW)
  const at = (s: number): number => NOW + s * 1000
  for (let s = 3; s <= 60; s += 3) u.peers([{ actor: 'ann', at: at(s) }], 5 + s, at(s))
  {
    // a sign of life comes every five seconds, a word at any moment between two
    const missed: string[] = [], needless: string[] = []
    for (let phase = 0; phase < 5; phase += 0.5) for (const age of [1, 4, 5.5, 7, 9.9, 10.6, 12, 14]) {
      const v = new Unseen('me', 0), end = 60 + phase, wrote = end - age
      v.link(true, 0, NOW)
      for (let s = 0, told = false; s <= end; s += 5) { if (!told && s > wrote) { v.tick(5, at(wrote)); told = true } v.peers([{ actor: 'ann', at: at(s) }], s > wrote ? 6 : 5, at(s)); if (!told && s + 5 > end) v.tick(5, at(wrote)) }
      const c = v.since('ann', 6, at(end))[0].c
      if (age < 10 && c >= 6) missed.push(`${age} s`); if (age > 10 && c < 6) needless.push(`${age} s`)
    }
    ok(!missed.length && !needless.length, `a word of the last ten seconds counts as not seen, an older one does not, whenever it was written (missed: ${missed.length}, needless: ${needless.length})`)
  }
  ok(S(u.since('ann', 65, at(60))) === S([{ a: 'me', c: 56 }]), 'here all along: only the last seconds count')
  ok(u.since('bob', 65, at(60)).length === 2 && u.since('bob', 65, at(60))[0].c === 5 && u.since(undefined, 65, at(60))[0].c === 5, 'somebody unknown, or a whole copy: all this window wrote, and the one before')
  for (let s = 63; s <= 120; s += 3) u.peers([], 5 + s, at(s))
  u.peers([{ actor: 'ann', at: at(123) }], 128, at(123))
  const c = u.since('ann', 128, at(124))[0].c
  ok(c > 50 && c <= 65, `back again: from where she left (${c})`)
}
{
  // I write with each second: the clock is the second. Ann is here for a minute and has seen all of it
  const start = (): { u: Unseen; at: (s: number) => number; beat: (from: number, to: number, who?: string) => void } => {
    const u = new Unseen('me', 0, []), at = (s: number): number => NOW + s * 1000
    const beat = (from: number, to: number, who = 'ann'): void => { for (let s = from; s <= to; s++) u.peers([{ actor: who, at: at(s - (s % 5)) }], s, at(s)) }
    u.link(true, 0, NOW); beat(0, 60); return { u, at, beat }
  }
  const HOUR = 3600
  for (const looked of [false, true]) {
    // the line goes at 60, I write until 66, and then the computer sleeps
    const { u, at } = start()
    u.link(false, 60, at(60)); u.peers([{ actor: 'ann', at: at(60) }], 64, at(64))
    if (looked) u.peers([{ actor: 'ann', at: at(60) }], 66, at(HOUR))
    u.link(true, 66, at(HOUR)); u.peers([{ actor: 'ann', at: at(HOUR) }], 66, at(HOUR))
    const [c, late] = [1, 15].map((s) => u.since('ann', 66, at(HOUR + s))[0].c)
    ok(c <= 60 && c > 50 && late <= 60, `the computer slept while the line was gone${looked ? ', and looked before she was back' : ''}: what I wrote until then counts (from ${c}; ${late})`)
  }
  {
    const { u, at } = start()
    u.link(false, 60, at(60)); u.peers([{ actor: 'ann', at: at(60) }], 64, at(64)); u.link(true, 66, at(HOUR))
    ok(u.since('ann', 66, at(HOUR + 1))[0].c <= 60, 'her change comes before any word of her being here: the same')
  }
  for (const gone of [3, 6]) {
    const { u, at, beat } = start()
    u.link(false, 60, at(60)); u.link(true, 60, at(60 + gone)); beat(60 + gone, 90)
    const c = [1, 5, 15, 25].map((s) => u.since('ann', 60, at(60 + gone + s))[0].c)
    ok(c.every((x) => x >= 45), `a break of ${gone} seconds: what she had seen before it does not count as not seen (from ${c})`)
  }
  {
    // both windows in the background: a beat a minute, and a look a minute; then she comes to the front and deletes a line of yesterday
    let told = 0
    for (let phase = 0; phase < 60; phase++) {
      const u = new Unseen('me', 0, [{ a: 'yesterday', c: 0, t: NOW }]), at = (s: number): number => NOW + s * 1000
      u.link(true, 0, NOW)
      for (let m = 1; m < 10; m++) { u.peers([{ actor: 'ann', at: at(m * 60) }], 0, at(m * 60)); u.peers([{ actor: 'ann', at: at(m * 60) }], 0, at(m * 60 + phase)) }
      u.peers([{ actor: 'ann', at: at(600 + phase) }], 0, at(600 + phase))
      if (u.since('ann', 0, at(603 + phase)).length > 1) told++
    }
    ok(!told, `both in the background for ten minutes: she knows what was written yesterday (${told} of 60 times not)`)
    const u = new Unseen('me', 0, [{ a: 'yesterday', c: 0, t: NOW }])
    u.link(true, 0, NOW); u.peers([{ actor: 'ann', at: NOW }], 0, NOW); u.peers([], 0, NOW + 20_000); u.peers([{ actor: 'ann', at: NOW + 3.6e6 }], 0, NOW + 3.6e6)
    ok(u.since('ann', 0, NOW + 3.6e6 + 1000).length === 2, 'here for a moment only, and back an hour later: she may not know it')
  }
  {
    // the same space in two windows here: the other hears me all the time, line or no line
    const { u, at, beat } = start()
    u.link(false, 60, at(60)); beat(61, 600); u.link(true, 600, at(600)); beat(601, 602)
    ok(u.since('ann', 602, at(602))[0].c >= 590, 'another window of this browser, while the line was gone for minutes: it has seen all')
  }
}
ok(sayOf(S({ html: 'a <b>b</b> &lt; c', caption: 'cap', comments: [{ text: 'x < y' }] })) === 'a b < c cap x < y' && times('yes', ['yes yesterday', 'yes', 'eyes', 'yes, yes']) === 4, 'what a line says, with its caption and remarks; words count as whole words')
{
  // capitals: mine; the letters of somebody else are small. A tag is one token, as in the engine.
  const w = (s: string): string[] => wordsOf((s.match(/<[^>]*>|&nbsp;|./gu) ?? []).map((t) => ({ t, mine: t === '。' || t === '字' || t === '!' || (!/^[<&]/.test(t) && t !== t.toLowerCase()) })))
  ok(S(w('ONE between TWO')) === S(['ONE', 'TWO']), 'two places of one line are two')
  ok(S(w('a wOrd put right, SAID')) === S(['wOrd', 'SAID']), 'a letter put right is the word it is in')
  ok(S(w('MY OWN&nbsp;<b>LINE</b> it')) === S(['MY OWN&nbsp;<b>LINE']), 'what stands together stays together, over a space and a tag')
  ok(S(w('ONE<br>two')) === S(['ONE']) && S(w('two<br>ONE')) === S(['ONE']), 'a word ends where the line does')
  ok(S(w('一二字三')) === S(['字']), 'a script without spaces: the letter alone')
  ok(!w('nothing here').length, 'nothing of mine: nothing')
  ok(times('ok', ['a book, okay']) === 0 && times('ok', ['ok', 'it is ok.']) === 2 && times('字', ['一字三']) === 1 && times('é', ['cafés', 'é']) === 1, 'an "ok" is in no "book"')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
