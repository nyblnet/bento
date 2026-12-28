#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// @-mentions of dates (with reminders) and people — spaces/src/atmention.ts.
//
//   node scripts/test-spaces-date-mentions.ts
//   TZ=Pacific/Kiritimati node scripts/test-spaces-date-mentions.ts
//
// WHAT THIS PINS, and why each part is here:
//
//  · THE TOKEN is the storage (`@2026-12-24`, `⏰@2026-12-24 09:00`, `@Ana`),
//    so what counts as one is a format question: a token this build reads and
//    the next build does not is a chip that silently turns back into text. The
//    NEGATIVES matter most — an email address, `@@`, an impossible date and a
//    number that runs on must never become a date.
//  · THE PARSER reads what a person types after `@` in their own language. A
//    wrong date is worse than none (it is a confident wrong day in somebody's
//    notes), and hostile input — a pasted novel, markup — must cost nothing.
//  · THE LABELS are relative ("Tomorrow") and computed from the READER'S day.
//    That is timezone code, so CI runs this file in several timezones,
//    including UTC+14 and UTC-11, where "which day is it" has two answers.
//  · OLDER BUILDS: a token is plain text with no character any sanitizer
//    escapes or strips, so every shipped build keeps it byte for byte.
//  · MARKDOWN: a date leaves as `[[YYYY-MM-DD]]` (the journal's own title and
//    Obsidian's daily note) and `[[YYYY-MM-DD]]` coming in stays a page link.

import {
  tokenOf, scanDates, scanPeople, scanMentions, parseWhen, relLabel, absLabel, dueAt, dayDiff, weekday,
  knownPeople, datedMentions, upcoming, dueReminders, nextDue, pagesForPerson, mentionsForMd, REMIND, type When,
  safeColor, MAX_PEOPLE, tokenGaps, parseSeen,
} from '../spaces/src/atmention.ts'
import { todayISO, stepDay } from '../spaces/src/journal.ts'
import { canonicalMarks, htmlToMd } from '../spaces/src/marks.ts'
import { inlineHtml, resolveWikilinks } from '../spaces/src/markdown.ts'
import { mentionsOf } from '../spaces/src/mentions.ts'
import { parseDoc, buildIndex, type SpacesDoc } from '../spaces/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const eq = (a: unknown, b: unknown, msg: string) => {
  const A = JSON.stringify(a), B = JSON.stringify(b)
  ok(A === B, A === B ? msg : `${msg}\n          got      ${A}\n          expected ${B}`)
}

const TZ = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone
console.log(`bento/spaces @-mentions   (TZ=${TZ})\n`)

// A fixed LOCAL clock: Monday 21 December 2026, 10:00 wherever this runs.
// Built from components, never parsed from an ISO string (that would be UTC
// midnight, the previous day west of Greenwich).
const NOW = new Date(2026, 11, 21, 10, 0)
const iso = (w: When[]): string[] => w.map((x) => x.iso)

// ---- the token -----------------------------------------------------------------
{
  eq(tokenOf({ iso: '2026-12-24' }), '@2026-12-24', 'a date is @ + ISO')
  eq(tokenOf({ iso: '2026-12-24', time: '09:00' }), '@2026-12-24 09:00', 'a time follows after one space')
  eq(tokenOf({ iso: '2026-12-24', time: '09:00', remind: true }), '⏰@2026-12-24 09:00', 'a reminder leads with ⏰')
  for (const w of [{ iso: '2026-12-24' }, { iso: '2026-12-24', time: '23:59', remind: true }]) {
    const tk = tokenOf(w)
    ok(!/[<>&"']/.test(tk), `token ${tk} holds no character an html serializer or sanitizer touches`)
    eq(scanDates(tk).map((h) => h.when), [w], `token ${tk} reads back as itself`)
  }

  const text = 'Call ⏰@2026-12-22 09:00 then @2026-12-24, (@2026-12-25) and @2026-12-26 07:05.'
  eq(scanDates(text).map((h) => text.slice(h.at, h.at + h.len)),
    ['⏰@2026-12-22 09:00', '@2026-12-24', '@2026-12-25', '@2026-12-26 07:05'], 'every token in a sentence, punctuation around it')
  eq(scanDates('x ⏰\uFE0F@2026-12-22 09:00')[0]?.when, { iso: '2026-12-22', time: '09:00', remind: true }, 'a ⏰ with its emoji selector still marks a reminder')
  eq(scanDates('@2026-12-22\u00a009:00')[0]?.when.time, '09:00', 'a no-break space between date and time (what the editor writes) is the same token')

  // the negatives — each is text somebody wrote that is NOT a date mention
  const none: Array<[string, string]> = [
    ['ana@2026-12-24.example.com', 'an @ inside a word (an address)'],
    ['@@2026-12-24', 'a doubled @'],
    ['@2026-13-01', 'month 13'],
    ['@2026-02-30', '30 February'],
    ['@2026-12-245', 'a number that runs on'],
    ['@2026-12-24-25', 'a range written with a hyphen'],
    ['@2026-12-24x', 'a date run into a word'],
    ['@26-12-24', 'a two-digit year'],
    ['@ 2026-12-24', 'a space after the @'],
  ]
  for (const [s, why] of none) eq(scanDates(s), [], `not a date: ${why} (${s})`)
  eq(scanDates('@2026-12-24 24:00').map((h) => h.when), [{ iso: '2026-12-24' }], '24:00 is not a time — the date stands alone')
  eq(scanDates('@2026-12-24 09:00:30').map((h) => h.when), [{ iso: '2026-12-24' }], '09:00:30 is not the time 09:00 followed by :30')
  ok(scanDates('@'.repeat(50000) + '2026-12-24').length === 0, 'fifty thousand @ signs are no mention, and fast')
}

// ---- people --------------------------------------------------------------------
{
  const names = ['Ana', 'Ana Lima', 'Bo', '佐藤']
  const text = 'hi @Ana Lima and @ana, mail x@Ana, @Anabel, @Bo! @佐藤さん'
  eq(scanPeople(text, names).map((h) => [h.name, text.slice(h.at, h.at + h.len)]),
    [['Ana Lima', '@Ana Lima'], ['Ana', '@ana'], ['Bo', '@Bo'], ['佐藤', '@佐藤']],
    'longest name wins, any case, never inside a word, never a longer name; a CJK name before a particle')
  eq(scanPeople('@a(b and @.* x', ['a(b', '.*']).map((h) => h.name), ['a(b', '.*'], 'a name full of regex metacharacters is a plain string, not a pattern')
  eq(scanPeople('@Ana', []), [], 'nobody known, nobody mentioned — an unknown @word stays text')
  eq(scanMentions('@2026-12-24 with @Ana', ['Ana', '2026']).map((h) => h.kind), ['date', 'person'], 'a date beats a "person" called 2026 for the same span')
  const doc = load([
    { id: 'p1', title: 'One', comments: [{ id: 'c', author: 'Ada', at: '2026-01-01', text: 'x', replies: [{ id: 'r', author: 'Bo', at: '2026-01-01', text: 'y' }] }],
      blocks: [
        { id: 'a', type: 'prop', key: 'assignee', vt: 'person', value: 'Ana Lima', html: 'Assignee: Ana Lima' },
        { id: 'b', type: 'p', html: 'ping @Bo' },
      ] },
    { id: 'p2', title: 'Two', blocks: [
      { id: 'c', type: 'prop', key: 'assignee', vt: 'person', value: '  ana lima ', html: '' },
      { id: 'd', type: 'prop', key: 'owner', vt: 'person', value: '<img src=x onerror=alert(1)>', html: '' },
      { id: 'e', type: 'prop', key: 'owner2', vt: 'person', value: '#notaname', html: '' },
      { id: 'f', type: 'p', html: '<code>@Bo</code> <a href="#p/p1">@Bo</a>' },
    ] },
  ])
  eq(knownPeople(doc, ['Me', '']), ['Me', 'Ada', 'Bo', 'Ana Lima'], 'people: the reader, comment authors, person fields — deduplicated by case, markup and # refused')
  const pb = pagesForPerson(doc, 'Bo')
  eq([pb.mentioned.map((p) => p.id), pb.assigned.map((p) => p.id)], [['p1'], []], 'Bo is mentioned on One only — never through code or a link\'s words')
  eq(pagesForPerson(doc, 'ANA LIMA').assigned.map((p) => p.id), ['p1', 'p2'], 'Ana Lima is assigned on both pages, however the value was spaced or cased')
}

// ---- parsing what is typed after @ -----------------------------------------------
{
  const P = (q: string, locale = 'en') => iso(parseWhen(q, { now: NOW, locale }))
  eq(P(''), ['2026-12-21', '2026-12-22'], 'nothing typed yet: today, tomorrow')
  eq(P('tom'), ['2026-12-22'], '"tom" completes to tomorrow')
  eq(P('to'), ['2026-12-21', '2026-12-22'], '"to" is today or tomorrow — both offered')
  eq(P('yesterday'), ['2026-12-20'], 'yesterday')
  eq(P('fri'), ['2026-12-25'], '"fri" is the coming Friday')
  eq(P('next monday'), ['2026-12-28'], 'next Monday (today is a Monday: a week on)')
  eq(P('monday'), ['2026-12-28'], 'a bare weekday is the next one, never today')
  eq(P('last friday'), ['2026-12-18'], 'last Friday')
  eq(P('dec 24'), ['2026-12-24'], 'Dec 24')
  eq(P('the 24th of december'), ['2026-12-24'], 'the 24th of December')
  eq(P('jan 5'), ['2027-01-05'], 'Jan 5 in late December is next January (the nearest)')
  eq(P('dec 18'), ['2026-12-18'], 'Dec 18 is three days ago, not next year')
  eq(P('24 dec 2027'), ['2027-12-24'], 'a written year is kept')
  eq(P('2026-12-24'), ['2026-12-24'], 'ISO')
  eq(P('2026/12/24'), ['2026-12-24'], 'y/m/d')
  eq(P('12/24'), ['2026-12-24'], 'numeric, month first in English')
  eq(P('24/12', 'de'), ['2026-12-24'], 'numeric, day first in German')
  eq(P('24.12.', 'de'), ['2026-12-24'], '24.12. in German')
  eq(P('24/12/2026', 'fr'), ['2026-12-24'], 'day first in French, with a year')
  eq(P('in 3 days'), ['2026-12-24'], 'in 3 days')
  eq(P('2 weeks'), ['2027-01-04'], '2 weeks')
  eq(P('3 days ago'), ['2026-12-18'], '3 days ago')
  eq(P('2026-02-30'), [], 'an impossible ISO date is nothing')
  eq(P('13/45'), [], 'an impossible numeric date is nothing')

  const L: Array<[string, string, string]> = [
    ['morgen', 'de', '2026-12-22'], ['übermorgen', 'de', '2026-12-23'], ['ubermorgen', 'de', '2026-12-23'],
    ['nächsten freitag', 'de', '2026-12-25'], ['24. dezember', 'de', '2026-12-24'], ['in 3 tagen', 'de', '2026-12-24'],
    ['demain', 'fr', '2026-12-22'], ['vendredi prochain', 'fr', '2026-12-25'], ['le 24 décembre', 'fr', '2026-12-24'],
    ['mañana', 'es', '2026-12-22'], ['manana', 'es', '2026-12-22'], ['24 de diciembre', 'es', '2026-12-24'], ['el viernes', 'es', '2026-12-25'],
    ['domani', 'it', '2026-12-22'], ['venerdì', 'it', '2026-12-25'], ['24 dicembre', 'it', '2026-12-24'],
    ['amanhã', 'pt', '2026-12-22'], ['sexta', 'pt', '2026-12-25'], ['24 de dezembro', 'pt', '2026-12-24'],
    ['明日', 'ja', '2026-12-22'], ['金曜日', 'ja', '2026-12-25'], ['来週の月曜日', 'ja', '2026-12-28'], ['12月24日', 'ja', '2026-12-24'],
    ['明天', 'zh-Hans', '2026-12-22'], ['下周五', 'zh-Hans', '2027-01-01'], ['周五', 'zh-Hans', '2026-12-25'], ['12月24日', 'zh-Hans', '2026-12-24'],
    ['明天', 'zh-Hant', '2026-12-22'], ['週五', 'zh-Hant', '2026-12-25'],
    // English always works, whatever the reader's language
    ['tomorrow', 'ja', '2026-12-22'], ['friday', 'de', '2026-12-25'],
  ]
  for (const [q, loc, want] of L) ok(P(q, loc)[0] === want, `${loc}: "${q}" → ${want}${P(q, loc)[0] === want ? '' : ` (got ${P(q, loc).join(',') || 'nothing'})`}`)

  const W = (q: string, locale = 'en') => parseWhen(q, { now: NOW, locale })[0]
  eq(W('tomorrow 9am remind'), { iso: '2026-12-22', time: '09:00', remind: true }, '"tomorrow 9am remind" — date, time and a reminder')
  eq(W('fri 3:30pm'), { iso: '2026-12-25', time: '15:30' }, '3:30pm')
  eq(W('fri 12am'), { iso: '2026-12-25', time: '00:00' }, '12am is midnight')
  eq(W('fri 12pm'), { iso: '2026-12-25', time: '12:00' }, '12pm is noon')
  eq(W('tomorrow 14:30'), { iso: '2026-12-22', time: '14:30' }, '24-hour time')
  eq(W('demain 14h30', 'fr'), { iso: '2026-12-22', time: '14:30' }, 'fr 14h30')
  eq(W('morgen 9 uhr erinnern', 'de'), { iso: '2026-12-22', time: '09:00', remind: true }, 'de "9 uhr" and "erinnern"')
  eq(W('明日 午後3時 リマインド', 'ja'), { iso: '2026-12-22', time: '15:00', remind: true }, 'ja 午後3時 and リマインド')
  eq(W('明天下午3点半提醒我', 'zh-Hans'), { iso: '2026-12-22', time: '15:30', remind: true }, 'zh 下午3点半 and 提醒我')
  eq(W('tomorrow remind'), { iso: '2026-12-22', remind: true, time: '09:00' }, 'a reminder with no time rings at nine')
  eq(W('9am'), { iso: '2026-12-22', time: '09:00' }, 'a time alone that has passed today is tomorrow (it is 10:00)')
  eq(W('11am'), { iso: '2026-12-21', time: '11:00' }, 'a time alone still to come is today')
  eq(W('fri 25:00'), undefined, 'hour 25 is not a time, and not a date either')

  // hostile
  for (const q of ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)', '__proto__', 'constructor', '\u0000\u0001', '9'.repeat(5000), 'a '.repeat(20000)]) {
    const t0 = performance.now()
    const r = parseWhen(q, { now: NOW, locale: 'en' })
    const ms = performance.now() - t0
    ok(Array.isArray(r) && r.every((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.iso)) && ms < 50, `hostile query ${JSON.stringify(q.slice(0, 24))} → ${r.length} candidates, ${ms.toFixed(1)}ms`)
  }
  ok(parseWhen('tomorrow', { now: NOW, locale: 'xx-INVALID-@@' }).length === 1, 'a locale Intl rejects falls back to English rather than throwing')
}

// ---- relative labels, from the READER'S day ---------------------------------------
{
  const today = todayISO(NOW)
  eq(today, '2026-12-21', `today is 2026-12-21 on a local clock, in ${TZ}`)
  const R = (d: number, now = NOW, locale = 'en', time?: string) => relLabel({ iso: stepDay(todayISO(now), d), time }, now, locale)
  eq([R(0), R(1), R(-1)], ['Today', 'Tomorrow', 'Yesterday'], 'today, tomorrow, yesterday')
  eq(R(4), 'Friday', 'within the week ahead: the weekday')
  eq(R(-3), '3 days ago', 'within the week behind: Intl\'s "3 days ago", grammatical in every language')
  eq(R(10), 'Dec 31', 'further: the short date')
  eq(R(14), 'Jan 4, 2027', 'into next year: the year too')
  eq(relLabel({ iso: '2027-03-01' }, NOW, 'en'), 'Mar 1, 2027', 'another year carries the year')
  eq(R(1, NOW, 'en', '09:00'), 'Tomorrow 9:00 AM', 'a time joins the day in the reader\'s clock')
  eq(R(1, NOW, 'de', '09:00'), 'Morgen 9:00', 'German: Morgen, 24-hour clock')
  eq(R(1, NOW, 'ja'), '明日', 'Japanese: 明日')
  eq(R(1, NOW, 'fr'), 'Demain', 'French, capitalised for a chip')
  // the hour either side of midnight, which is where a UTC "today" is wrong
  const late = new Date(2026, 11, 21, 23, 59)
  const early = new Date(2026, 11, 22, 0, 1)
  eq(relLabel({ iso: '2026-12-22' }, late, 'en'), 'Tomorrow', '23:59 local: the 22nd is tomorrow')
  eq(relLabel({ iso: '2026-12-22' }, early, 'en'), 'Today', '00:01 local: the 22nd is today')
  // DST: the day the clocks go forward (Europe 29 March 2026, Lord Howe 4 October 2026)
  for (const [y, m, d] of [[2026, 2, 29], [2026, 9, 4], [2026, 3, 5], [2026, 10, 1]] as const) {
    const at = new Date(y, m, d, 12, 0)
    ok(relLabel({ iso: stepDay(todayISO(at), 1) }, at, 'en') === 'Tomorrow' && relLabel({ iso: stepDay(todayISO(at), -1) }, at, 'en') === 'Yesterday',
      `around a DST change (${todayISO(at)}): yesterday and tomorrow are still one day away`)
  }
  eq(dayDiff('2026-12-31', '2027-01-01'), 1, 'a year boundary is one day')
  eq(dayDiff('2028-02-28', '2028-03-01'), 2, 'a leap day counts')
  eq([weekday('2026-12-21'), weekday('1969-12-29'), weekday('2000-01-01')], [1, 1, 6], 'the weekday from the ISO string alone, before 1970 too')
  eq(absLabel({ iso: '2026-12-24', time: '09:00' }, 'en'), 'Thursday, December 24, 2026, 9:00 AM', 'the absolute form, for hover and print')
  eq(relLabel({ iso: '2026-99-99' }, NOW, 'en'), '2026-99-99', 'an impossible date labels as itself, never as a confident wrong day')
}

// ---- reminders ring in floating local time ---------------------------------------
{
  const at = new Date(dueAt({ iso: '2026-12-22', time: '09:00' }))
  eq([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()], [2026, 11, 22, 9, 0], `09:00 rings at 09:00 local in ${TZ}`)
  eq(new Date(dueAt({ iso: '2026-12-22' })).getHours(), 9, 'no time: nine o\'clock')

  const doc = load([
    { id: 'p1', title: 'Plans', blocks: [
      { id: 'b1', type: 'p', html: 'Call Ana ⏰@2026-12-21 09:30&nbsp;about the deck' },
      { id: 'b2', type: 'p', html: 'Ship ⏰@2026-12-22 09:00 and review @2026-12-23' },
      { id: 'b3', type: 'code', html: '⏰@2026-12-21 08:00' },
      { id: 'b4', type: 'p', html: '<code>⏰@2026-12-21 08:00</code> <a href="#p/p1">⏰@2026-12-21 08:00</a>' },
      { id: 'b5', type: 'table', rows: [['⏰@2026-12-21 07:00 in a cell']], html: '' },
      { id: 'b6', type: 'p', html: 'Long ago ⏰@2026-11-01 09:00' },
    ] },
    { id: 'p2', title: 'Old', archived: true, blocks: [{ id: 'z', type: 'p', html: '⏰@2026-12-21 08:00' }] },
  ])
  const all = datedMentions(doc)
  eq(all.map((m) => `${m.blockId}:${m.when.iso}`), ['b1:2026-12-21', 'b2:2026-12-22', 'b2:2026-12-23', 'b5:2026-12-21', 'b6:2026-11-01'],
    'dated mentions: prose and table cells; never a code block, inline code, a link\'s words or an archived page')
  eq(all[0].text, 'Call Ana about the deck', 'what a reminder is about: its line, the token taken out')
  const two = load([{ id: 'q', title: 'Q', blocks: [{ id: 'x', type: 'p', html: 'Kickoff was @2026-12-18; retro on @2027-01-12. Notes in <a href="#p/q">Welcome</a>' }] }])
  eq(datedMentions(two).map((m) => m.text), ['Kickoff was; retro on @2027-01-12. Notes in Welcome', 'Kickoff was @2026-12-18; retro on. Notes in Welcome'],
    'each mention\'s line keeps the OTHER tokens (the UI labels them) and a link\'s words')
  const t = NOW.getTime()
  eq(dueReminders(doc, t, new Set()).map((m) => m.blockId), ['b1', 'b5'], 'at 10:00, 07:00 and 09:30 have rung')
  ok(!dueReminders(doc, t, new Set()).some((m) => m.blockId === 'b6'),
    'a reminder that came due seven weeks ago does not ring when the file is opened — a mailed or year-old file does not greet you with its whole past')
  eq(dueReminders(doc, dueAt({ iso: '2026-11-01', time: '09:00' }) + 6 * 86400000, new Set()).map((m) => m.blockId), ['b6'],
    '…while one missed by less than a week (the file was closed) still rings on the next open')
  eq(dueReminders(doc, t, new Set([all[0].key])).map((m) => m.blockId), ['b5'], 'a reminder this reader was shown does not ring again')
  eq(nextDue(doc, t), dueAt({ iso: '2026-12-22', time: '09:00' }), 'the next to ring is tomorrow at nine')
  const u = upcoming(doc, NOW, 14)
  eq(u.due.map((m) => m.blockId), ['b1', 'b5'], 'Upcoming: what rang this week, newest first; a month-old one is not news')
  eq(u.soon.map((m) => `${m.blockId}:${m.when.iso}`), ['b2:2026-12-22', 'b2:2026-12-23'], 'Upcoming: the next two weeks, soonest first')
}

// ---- storage, canonical form, older builds ------------------------------------------
{
  const html = 'Ship <strong>it</strong> @2026-12-22&nbsp;and call ⏰@2026-12-25 15:00&nbsp;with @Ada&nbsp;done.'
  eq(canonicalMarks(html), html, 'the canonicaliser that runs at every typing-run close leaves the tokens byte for byte')
  // The format adds NOTHING an older build could strip: no element, no
  // attribute, no href scheme — the stored form is the text above, and an
  // older build's sanitizer keeps text. (Checked by hand against a shell
  // built from the previous main: it shows `@2026-12-22`, `⏰@2026-12-25 15:00`
  // and `@Ada` as written and saves them back unchanged — docs/DECISIONS.md.)
  ok(!/<(?!\/?strong>)/.test(html.replace(/<\/?strong>/g, '')), 'a mention is stored as text: no markup of its own')
  const raw = parseDoc(JSON.stringify({ format: 'bento/spaces', version: 1, docId: 'd', home: 'p1', pages: [{ id: 'p1', title: 'P', blocks: [{ id: 'b1', type: 'p', html }] }] }))
  ok(raw.ok && raw.doc.pages[0].blocks[0].html === html, 'the load path keeps a block of mentions unchanged')
}

// ---- unlinked mentions never split a token ----------------------------------------------
{
  const doc = load([
    { id: 'j', title: '2026-12-21', journal: '2026-12-21', blocks: [{ id: 'jb', type: 'p', html: '' }] },
    { id: 'p', title: 'Plans', blocks: [{ id: 'pb', type: 'p', html: 'Standup ⏰@2026-12-21 09:00 — notes in 2026-12-21' }] },
  ])
  const ms = mentionsOf(doc, buildIndex(doc), 'j')
  eq(ms.map((m) => m.matched), ['2026-12-21'], 'the journal title is offered as an unlinked mention in prose, never inside a date token')
  ok(ms.every((m) => m.htmlStart > doc.pages[1].blocks[0].html!.indexOf('—')), '…and the one offered is the bare date after the dash')
}

// ---- hostile people: colours from peers, and how many names a file can hand us --------
{
  eq(['#e5484d', 'hsl(210 60% 50%)', 'rgb(1, 2, 3)', 'rgba(1,2,3,.5)'].map(safeColor), ['#e5484d', 'hsl(210 60% 50%)', 'rgb(1, 2, 3)', 'rgba(1,2,3,.5)'],
    'a plain presence colour is kept')
  eq(['url(https://x.example/t.png)', 'red;background:url(//x)', 'hsl(var(--x))', 'rgb(1,2,3) url(//x)', 'expression(alert(1))', '', 42, null].map(safeColor),
    ['', '', '', '', '', '', '', ''], 'a peer\'s colour that is not a plain colour (url(), a nested function, a second declaration) is refused')
  const authors = Array.from({ length: MAX_PEOPLE + 600 }, (_, i) => ({ id: `c${i}`, author: `Person ${i}`, text: 'x', at: 0 }))
  const many = load([{ id: 'p', title: 'P', comments: authors, blocks: [{ id: 'b', type: 'p', html: 'x' }] }])
  eq(knownPeople(many, ['Me']).length, MAX_PEOPLE, `a file with a thousand comment authors yields at most ${MAX_PEOPLE} known people`)
  eq(knownPeople(many, ['Me'])[0], 'Me', '…and the reader\'s own name, added first, is always among them')
  const t0 = performance.now()
  scanPeople('@x '.repeat(20000), knownPeople(many))
  ok(performance.now() - t0 < 2000, 'twenty thousand @ against the capped list stays bounded')
}

// ---- a chip is an atom on screen; its token must stay one in the text ----------------
{
  const g = (tok: string, b: string, a: string) => { const r = tokenGaps(tok, b, a); return (r.before ? 'B' : '') + (r.after ? 'A' : '') }
  eq([g('@2026-12-22', 'x', ''), g('@2026-12-22', '', 'x'), g('@2026-12-22', '', '-5'), g('@Ada', '', 'm'), g('@2026-12-22', '22', '@20')],
    ['B', 'A', 'A', 'A', 'B'], 'a letter or number against a token gets a space, so it stays a mention')
  eq([g('@2026-12-22', ' ', ' '), g('@2026-12-22', '(', ').'), g('@Ada', '', "'s"), g('@佐藤', '', 'さん'), g('@nope 1', '', '')],
    ['', '', '', '', ''], 'spaces, punctuation, a possessive and a CJK particle need none')
}

// ---- what is remembered about reminders shown ------------------------------------------
{
  eq([parseSeen(null), parseSeen('["a|b"]'), parseSeen('[1,"k",null]'), parseSeen('1766300000000'), parseSeen('{"x":1}'), parseSeen('not json')],
    [[], ['a|b'], ['k'], 1766300000000, [], []], 'a stored record is a list of keys, or for a sealed space one number; anything else reads as nothing')
  const doc = load([{ id: 'p', title: 'P', blocks: [{ id: 'b', type: 'p', html: '⏰@2026-12-21 09:00 then ⏰@2026-12-21 09:50' }] }])
  const at = (h: number, m: number) => new Date(2026, 11, 21, h, m).getTime()
  eq(dueReminders(doc, at(10, 0), new Set()).map((m) => m.when.time), ['09:00', '09:50'], 'both are due')
  eq(dueReminders(doc, at(10, 0), new Set(), at(9, 30)).map((m) => m.when.time), ['09:50'], 'a sealed space left at 09:30 rings only what came due after')
}

// ---- Markdown ----------------------------------------------------------------------
{
  const html = 'Due @2026-12-24, <code>@2026-12-24</code> <a href="#p/x">@2026-12-24</a> ⏰@2026-12-22&nbsp;09:00 with @Ana'
  const md = htmlToMd(mentionsForMd(html))
  eq(md, 'Due [[2026-12-24]], `@2026-12-24` [@2026-12-24](#p/x) ⏰ [[2026-12-22]] 09:00 with @Ana',
    'export: a date is [[YYYY-MM-DD]] (Obsidian\'s daily note), a time follows, a reminder keeps its ⏰; code and links untouched; @Name stays @Name')
  eq(mentionsForMd('no mentions here'), 'no mentions here', 'a block with no @ is returned as it came')
  const back = resolveWikilinks(inlineHtml('Due [[2026-12-24]]'), (t) => (t === '2026-12-24' ? 'j1' : undefined))
  eq(back.html, 'Due <a href="#p/j1">2026-12-24</a>', 'import: [[2026-12-24]] stays a PAGE LINK — to the journal entry when the import has it')
  const dangling = resolveWikilinks(inlineHtml('Due [[2026-12-24]]'), () => undefined)
  eq(dangling.html, 'Due [[2026-12-24]]', '…and the literal wikilink when it does not, never a guessed date mention')
}

// ---- with the Trash: a deleted page neither rings nor is listed
{
  const doc = load([
    { id: 'home', title: 'Home', blocks: [{ id: 'a', type: 'p', html: '⏰@2026-12-22 09:00 live' }] },
    { id: 'gone', title: 'Gone', trashed: { at: '2026-12-01T00:00:00.000Z' }, blocks: [{ id: 'b', type: 'p', html: '⏰@2026-12-22 09:00 for @Ana' }] },
    { id: 'under', title: 'Under', parent: 'gone', blocks: [{ id: 'c', type: 'p', html: '⏰@2026-12-22 09:00 deeper' }] },
  ])
  eq(dueReminders(doc, dueAt({ iso: '2026-12-22', time: '10:00' }), new Set()).map((m) => m.blockId), ['a'], 'a reminder on a deleted page, or under one, does not ring')
  eq(pagesForPerson(doc, 'Ana').mentioned.length, 0, '…and a person’s list leaves deleted pages out')
  const d2 = load([{ id: 'home', title: 'Home', blocks: [{ id: 'a', type: 'diagram', html: 'gantt<br> due @2026-12-22' }] }])
  eq(datedMentions(d2).length, 0, 'a date in a diagram’s source is source, not a mention')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)

function load(pages: unknown[]): SpacesDoc {
  const r = parseDoc(JSON.stringify({ format: 'bento/spaces', version: 1, docId: 'doc-1', home: (pages[0] as { id: string }).id, pages }))
  if (!r.ok) throw new Error('fixture did not load: ' + JSON.stringify(r))
  return r.doc
}
