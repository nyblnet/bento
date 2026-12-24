#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form results rig.  node scripts/test-form-results.ts
//
// What this pins:
//
//   1. A TEST RESPONSE IS NEVER COUNTED, in the summary or in the export.
//   2. THE CSV IS EXACT. It is read by spreadsheets and by bento/dash's
//      importer, so the text is compared byte for byte: quoting, CRLF,
//      column order, unique headers.
//   3. A CELL CANNOT BECOME A FORMULA. A respondent's text opening with = + -
//      or @ is defused, while real numeric columns stay numbers.
//   4. A STORED ANSWER OF THE WRONG TYPE COUNTS AS NO ANSWER.
//   5. THE FILTER (view state) narrows the summary and both exports the same
//      way: by day on the respondent's clock, by one answer, and with test
//      responses left out unless asked for. The numbers behind the charts:
//      responses per day, histogram bins, and the NPS of a 0..10 scale.

import { FORMAT, type FormDoc, type Item, type Response } from '../form/src/model.ts'
import { counted, filterResponses, histogram, localDay, nps, perDay, summarize, summarizeVars, toCSV } from '../form/src/results.ts'
import { toDashDoc } from '../form/src/dashdoc.ts'
import { encodeFile } from '../form/src/attach.ts'
import { OTHER_ID } from '../form/src/model.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)
const J = (v: unknown) => JSON.stringify(v)

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0)
const resp = (rid: string, minutes: number, answers: Record<string, unknown>, over: Record<string, unknown> = {}): Response =>
  ({ rid, at: T0 + minutes * 60_000, rev: 'rev1', answers, ...over }) as Response
const form = (items: Item[], responses: Response[] | undefined): FormDoc => ({
  format: FORMAT, version: 1, docId: 'doc-1', title: 'T',
  pages: [{ id: 'p1', items: items.slice(0, 4) }, { id: 'p2', items: items.slice(4) }],
  ...(responses ? { responses: Object.fromEntries(responses.map((r) => [r.rid, r])) } : {}),
})

const ITEMS: Item[] = [
  { id: 'name', type: 'text', label: 'Name' },
  { id: 'pet', type: 'choice', label: 'Pet', options: [{ id: 'c', label: 'Cat' }, { id: 'd', label: 'Dog' }, { id: 'f', label: 'Fish' }] },
  { id: 'intro', type: 'note', label: 'A note takes no answer.' },
  { id: 'likes', type: 'multi', label: 'Likes', options: [{ id: 'x', label: 'Tea' }, { id: 'y', label: 'Coffee' }, { id: 'z', label: 'Water' }] },
  { id: 'age', type: 'number', label: 'Age' },
  { id: 'rate', type: 'scale', label: 'Rating' },
  { id: 'when', type: 'date', label: 'When' },
  { id: 'city', type: 'dropdown', label: 'City', options: [{ id: 'o', label: 'Oslo' }, { id: 'r', label: 'Rome' }] },
  { id: 'why', type: 'paragraph', label: 'Why' },
]
const RESPONSES = [
  resp('r3', 20, { name: 'Lin', pet: 'd', likes: ['x', 'y'], age: 30.5, rate: 5, when: '2026-12-01', city: 'r', why: 'third' }),
  resp('r1', 0, { name: 'Ada', pet: 'c', likes: ['x'], age: 20, rate: 4, when: '2026-11-30', city: 'o', why: 'first' }),
  resp('rT', 5, { name: 'TESTER', pet: 'f', likes: ['z'], age: 1000, rate: 1, when: '2000-01-01', city: 'o', why: 'test' }, { test: true }),
  resp('r2', 10, { name: 'Grace', pet: 'd', age: 40, rate: 4 }),
  resp('r4', 30, { pet: 'd', likes: ['y'], age: -3, rate: 2 }),
]
const doc = form(ITEMS, RESPONSES)
const by = (d: FormDoc) => Object.fromEntries(summarize(d).map((s) => [s.item.id, s]))
const ns = (s: { counts?: { n: number }[] }) => (s.counts ?? []).map((c) => c.n).join(',')

H('counted: the responses a summary counts')
{
  ok(J(counted(doc).map((r) => r.rid)) === J(['r1', 'r2', 'r3', 'r4']), 'test responses are left out; the rest are oldest first')
  ok(counted(form(ITEMS, undefined)).length === 0 && counted(form(ITEMS, [])).length === 0, 'no responses map, or an empty one: none')
  ok(counted(form(ITEMS, [resp('a', 0, {}, { test: false }), resp('b', 1, {}, { test: 'yes' })])).length === 2, 'only `test: true` marks a test')
}

H('summarize: one per question, by type')
{
  const all = summarize(doc)
  ok(J(all.map((s) => s.item.id)) === J(['name', 'pet', 'likes', 'age', 'rate', 'when', 'city', 'why']), 'one summary per question in form order; a note has none')
  const s = by(doc)
  ok(s.name.item === doc.pages[0].items[0], 'a summary carries its item')

  ok(s.name.answered === 3 && J(s.name.texts) === J(['Lin', 'Grace', 'Ada']), 'text: the answers, newest first')
  ok(s.why.answered === 2 && J(s.why.texts) === J(['third', 'first']), 'paragraph likewise')
  ok(s.when.answered === 2 && J(s.when.texts) === J(['2026-12-01', '2026-11-30']), 'date likewise')
  ok(s.name.counts === undefined && s.name.mean === undefined, 'text carries no counts and no statistics')

  ok(s.pet.answered === 4 && J(s.pet.counts) === J([{ id: 'c', label: 'Cat', n: 1 }, { id: 'd', label: 'Dog', n: 3 }, { id: 'f', label: 'Fish', n: 0 }]),
    'choice: a count per option in the item\'s order, zeros included (the test response\'s Fish is not counted)')
  ok(s.city.answered === 2 && ns(s.city) === '1,1', 'dropdown likewise')
  ok(s.likes.answered === 3 && ns(s.likes) === '2,2,0', 'multi: each chosen option counts; answered counts respondents, not ticks')
  ok(s.pet.texts === undefined && s.pet.mean === undefined, 'option types carry no texts and no statistics')

  ok(s.age.answered === 4 && s.age.mean === 21.875 && s.age.median === 25.25 && s.age.min === -3 && s.age.max === 40, 'number: mean, median (even count = midpoint), min, max')
  ok(s.age.counts === undefined, 'number carries no counts')
  ok(s.rate.answered === 4 && ns(s.rate) === '0,1,0,2,1' && J(s.rate.counts!.map((c) => c.id)) === J(['1', '2', '3', '4', '5']), 'scale: a count per step of the default 1..5')
  ok(s.rate.mean === 3.75 && s.rate.median === 4 && s.rate.min === 2 && s.rate.max === 5, 'scale: statistics too')

  const odd = by(form([{ id: 'n', type: 'number', label: '' }], [resp('a', 0, { n: 9 }), resp('b', 1, { n: 1 }), resp('c', 2, { n: 5 })]))
  ok(odd.n.median === 5 && odd.n.mean === 5, 'median of an odd count is the middle value, not the middle arrival')
  const wide = by(form([{ id: 's', type: 'scale', label: '', min: 0, max: 10 }], [resp('a', 0, { s: 0 }), resp('b', 1, { s: 10 }), resp('c', 2, { s: 11 })]))
  ok(wide.s.counts!.length === 11 && wide.s.counts![0].n === 1 && wide.s.counts![10].n === 1 && wide.s.answered === 2, 'scale honours its own ends, and a step off the scale is no answer')

  const empty = by(form(ITEMS, []))
  ok(empty.age.answered === 0 && empty.age.mean === undefined && empty.age.median === undefined && empty.age.min === undefined, 'no answers: no statistics rather than NaN')
  ok(J(empty.name.texts) === '[]' && ns(empty.pet) === '0,0,0' && ns(empty.rate) === '0,0,0,0,0', 'no answers: empty texts and zero counts')

  const wrong = by(form(ITEMS, [resp('a', 0, { name: 7, pet: 'zzz', likes: 'x', age: 'old', rate: 2.5, when: ['x'], city: 3, why: '   ' })]))
  ok(Object.values(wrong).every((x) => x.answered === 0), 'a stored answer of the wrong type, an unknown option or a blank counts as no answer')
  const part = by(form(ITEMS, [resp('a', 0, { likes: ['x', 'gone', 'x'] })]))
  ok(part.likes.answered === 1 && ns(part.likes) === '1,0,0', 'an option the question no longer has is not counted, and a repeat counts once')
  const proto = by(form(ITEMS, [{ rid: 'a', at: 1, rev: 'r', answers: Object.create({ name: 'inherited' }) }]))
  ok(proto.name.answered === 0, 'an inherited answer is not an answer')
}

H('CSV: the exact text of a small fixture')
{
  const csv = toCSV(doc)
  const want = [
    'response,submitted,revision,Name,Pet,Likes: Tea,Likes: Coffee,Likes: Water,Age,Rating,When,City,Why',
    'r1,2026-11-30T12:00:00Z,rev1,Ada,Cat,TRUE,FALSE,FALSE,20,4,2026-11-30,Oslo,first',
    'r2,2026-11-30T12:10:00Z,rev1,Grace,Dog,,,,40,4,,,',
    'r3,2026-11-30T12:20:00Z,rev1,Lin,Dog,TRUE,TRUE,FALSE,30.5,5,2026-12-01,Rome,third',
    'r4,2026-11-30T12:30:00Z,rev1,,Dog,FALSE,TRUE,FALSE,-3,2,,,',
    '',
  ].join('\r\n')
  ok(csv === want, 'header, one row per counted response oldest first, CRLF line ends, a final CRLF')
  if (csv !== want) console.log(J(csv), '\n', J(want))
  ok(!csv.includes('TESTER') && !csv.includes('rT'), 'the test response is not exported')
  ok(!/[^\r]\n/.test(csv), 'no bare LF ends a line')
  ok(toCSV(form(ITEMS, undefined)) === want.split('\r\n')[0] + '\r\n', 'no responses: the header row alone')
  ok(csv.split('\r\n').slice(0, -1).every((l) => l.split(',').length === 13), 'every row has as many cells as the header')
}

H('CSV: quoting, numbers, options')
{
  const items: Item[] = [
    { id: 't', type: 'text', label: 'Say, "anything"' },
    { id: 'p', type: 'paragraph', label: 'Two\nlines' },
    { id: 'n', type: 'number', label: 'N' },
    { id: 'c', type: 'choice', label: 'C', options: [{ id: 'a', label: 'Yes, please' }, { id: 'b', label: 'No' }] },
    { id: 'm', type: 'multi', label: 'M', options: [{ id: 'a', label: 'One, two' }, { id: 'b', label: 'B' }] },
  ]
  const d = form(items, [
    resp('r1', 0, { t: 'a,b', p: 'line one\r\nline "two"', n: 1234567.25, c: 'a', m: ['a'] }),
    resp('r2', 1, { t: ' padded ', p: 'plain', n: 0, c: 'gone', m: [] }),
    resp('r3', 2, { n: 1e21, m: ['zzz'] }),
  ])
  const want = [
    '"Say, ""anything""","Two\nlines",N,C,"M: One, two",M: B',
    '"a,b","line one\r\nline ""two""",1234567.25,"Yes, please",TRUE,FALSE',
    ' padded ,plain,0,,,',
    ',,1e+21,,,',
  ].map((l, i) => (i === 0 ? 'response,submitted,revision,' : `r${i},2026-11-30T12:0${i - 1}:00Z,rev1,`) + l).join('\r\n') + '\r\n'
  const csv = toCSV(d)
  ok(csv === want, 'commas, quotes and line breaks are quoted per RFC 4180; numbers are plain; an option is exported by its label')
  if (csv !== want) console.log(J(csv), '\n', J(want))
  ok(csv.includes(',1234567.25,') && !csv.includes('1,234,567'), 'a number has "." decimals and no grouping')
  ok(csv.split('\r\n').some((l) => l.startsWith('r2,') && l.endsWith(',0,,,')), 'zero is exported as 0, and an unknown option or an empty multi as empty cells, not FALSE')
}

H('CSV: a cell cannot become a formula')
{
  const items: Item[] = [
    { id: 't', type: 'text', label: '=HEADER()' },
    { id: 'p', type: 'paragraph', label: 'P' },
    { id: 'd', type: 'date', label: 'D' },
    { id: 'c', type: 'choice', label: 'C', options: [{ id: 'a', label: '+SUM(A1)' }, { id: 'b', label: 'B' }] },
    { id: 'n', type: 'number', label: 'N' },
    { id: 's', type: 'scale', label: 'S', min: -5, max: 5 },
    { id: 'm', type: 'multi', label: '@M', options: [{ id: 'a', label: 'A' }] },
  ]
  const d = form(items, [
    resp('-r1', 0, { t: '=1+1', p: '+cmd|\' /C calc\'!A0', d: '-2026', c: 'a', n: -5, s: -2, m: ['a'] }, { rev: '=rev' }),
    resp('r2', 1, { t: '@SUM(A1)', p: '\tTabbed', d: '\rCR', n: -0.5 }),
    resp('r3', 2, { t: '-12', p: 'safe =1+1', n: 3 }),
    resp('r4', 3, { t: '=A1,"x"', p: "'already" }),
  ])
  const rows = toCSV(d).split('\r\n')
  ok(rows[0] === "response,submitted,revision,'=HEADER(),P,D,C,N,S,'@M: A", 'a header that would run is defused')
  ok(rows[1] === "'-r1,2026-11-30T12:00:00Z,'=rev,'=1+1,'+cmd|' /C calc'!A0,'-2026,'+SUM(A1),-5,-2,TRUE", '= + - in text, date, option label, rid and revision cells get a leading apostrophe; numeric columns stay numbers')
  ok(rows[2] === "r2,2026-11-30T12:01:00Z,rev1,'@SUM(A1),'\tTabbed,\"'\rCR\",,-0.5,,", '@, tab and CR are defused too (and CR is then quoted)')
  ok(rows[3] === "r3,2026-11-30T12:02:00Z,rev1,'-12,safe =1+1,,,3,,", 'a text answer that looks like a negative number is still text; a formula mid-cell is left alone')
  ok(rows[4] === "r4,2026-11-30T12:03:00Z,rev1,\"'=A1,\"\"x\"\"\",'already,,,,,", 'defusing happens before quoting; an existing apostrophe is not doubled')
  ok(rows.slice(1, 5).every((r) => !/(^|,)"?[=+@]/.test(r)), 'no cell in any row begins with = + or @')
}

H('CSV: headers')
{
  const items: Item[] = [
    { id: 'q1', type: 'text', label: 'Name' },
    { id: 'q2', type: 'text', label: 'Name' },
    { id: 'q3', type: 'number', label: 'Name' },
    { id: 'q4', type: 'text', label: 'Name (2)' },
    { id: 'q5', type: 'text', label: '' },
    { id: 'q6', type: 'date', label: '   ' },
    { id: 'q7', type: 'text', label: 'response' },
    { id: 'q8', type: 'multi', label: 'Pick', options: [{ id: 'a', label: 'Same' }, { id: 'b', label: 'Same' }] },
    { id: 'q9', type: 'multi', label: '', options: [{ id: 'a', label: 'Only' }] },
    { id: 'n', type: 'note', label: 'Name' },
  ]
  const d = form(items, [resp('r1', 0, { q1: 'a', q2: 'b', q3: 3, q4: 'd', q8: ['b'] })])
  const [head, row] = toCSV(d).split('\r\n')
  ok(head === 'response,submitted,revision,Name,Name (2),Name (3),Name (2) (2),q5,q6,response (2),Pick: Same,Pick: Same (2),q9: Only',
    `duplicates get " (2)", " (3)"; an empty label falls back to the item id; a note has no column (${head})`)
  ok(new Set(head.split(',')).size === head.split(',').length, 'every header is unique')
  ok(row === 'r1,2026-11-30T12:00:00Z,rev1,a,b,3,d,,,,FALSE,TRUE,', 'and each answer lands under its own question')
}

H('CSV: odd responses do not break the export')
{
  const d = form(ITEMS.slice(0, 2), [
    resp('r1', 0, { name: 'ok' }, { at: 8.64e15 + 1 }),
    resp('r2', 0, { name: 'neg' }, { at: -1 }),
    resp('r3', 0, { name: 'frac' }, { at: T0 + 999.5 }),
  ])
  let csv = 'THREW'
  try { csv = toCSV(d) } catch { /* reported below */ }
  const rows = csv.split('\r\n')
  ok(rows.length === 5, 'a time no calendar can hold does not throw')
  ok(rows.includes('r1,,rev1,ok,') && rows.includes('r2,1969-12-31T23:59:59Z,rev1,neg,') && rows.includes('r3,2026-11-30T12:00:00Z,rev1,frac,'), 'it exports as an empty cell; other times are ISO 8601 UTC to the second')
}

// ───────────────────────────────────────────── the second batch of types

const NEW: Item[] = [
  { id: 'yn', type: 'yesno', label: 'Coming' },
  { id: 'rt', type: 'rating', label: 'Stars', max: 4 },
  { id: 'rk', type: 'ranking', label: 'Order', options: [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }, { id: 'c', label: 'Water' }] },
  { id: 'g', type: 'matrix', label: 'Grid', rows: [{ id: 'r1', label: 'Food' }, { id: 'r2', label: 'Venue' }], options: [{ id: 'c1', label: 'Bad' }, { id: 'c2', label: 'Good' }] },
  { id: 'gm', type: 'matrix', label: 'Days', multiple: true, rows: [{ id: 'r1', label: 'Week 1' }], options: [{ id: 'mo', label: 'Mon' }, { id: 'tu', label: 'Tue, late' }] },
  { id: 'tm', type: 'time', label: 'At' },
  { id: 'em', type: 'email', label: 'Email' },
  { id: 'ur', type: 'url', label: 'Site' },
  { id: 'ph', type: 'phone', label: 'Phone' },
  { id: 'ok', type: 'consent', label: 'I agree' },
  { id: 'c', type: 'choice', label: 'Pick', other: true, options: [{ id: 'o1', label: 'One' }, { id: 'o2', label: 'Two' }] },
  { id: 'm', type: 'multi', label: 'Many', other: true, options: [{ id: 'o1', label: 'One' }] },
]
const newForm = (responses: Response[]): FormDoc => ({
  format: FORMAT, version: 1, docId: 'doc-1', title: 'T', pages: [{ id: 'p1', items: NEW }],
  responses: Object.fromEntries(responses.map((r) => [r.rid, r])),
})
const NEWR = [
  resp('r1', 0, { yn: 'yes', rt: 4, rk: ['a', 'b', 'c'], g: { r1: 'c2', r2: 'c2' }, gm: { r1: ['mo', 'tu'] }, tm: '09:30', em: 'ada@example.org', ur: 'https://example.org', ph: '+44 20 7946 0958', ok: 'yes', c: OTHER_ID, 'c~other': 'A third, "odd" one', m: ['o1', OTHER_ID], 'm~other': '=SUM(A1)' }),
  resp('r2', 1, { yn: 'no', rt: 2, rk: ['b', 'a', 'c'], g: { r1: 'c1' }, gm: { r1: ['tu'] }, tm: '18:00', c: 'o1', 'c~other': 'stale text', m: ['o1'] }),
  resp('r3', 2, { yn: 'yes', rt: 3, rk: ['b', 'c', 'a'], c: OTHER_ID, 'c~other': 'Newest other', m: [OTHER_ID] }),
  resp('rT', 3, { yn: 'no', rt: 1, rk: ['c', 'b', 'a'], g: { r1: 'c1', r2: 'c1' }, ok: 'yes', c: OTHER_ID, 'c~other': 'TESTER' }, { test: true }),
]

H('summarize: the new types')
{
  const d = newForm(NEWR)
  const s = by(d)
  ok(s.yn.answered === 3 && J(s.yn.counts) === J([{ id: 'yes', label: 'Yes', n: 2 }, { id: 'no', label: 'No', n: 1 }]), 'yesno: counts of yes and no (the test response is left out)')
  ok(s.rt.answered === 3 && ns(s.rt) === '0,1,1,1' && s.rt.mean === 3 && s.rt.median === 3 && s.rt.min === 2 && s.rt.max === 4, 'rating: a count per step of 1..max, and statistics, like a scale')
  ok(s.rk.answered === 3 && J(s.rk.ranks) === J([{ id: 'b', label: 'Coffee', mean: 4 / 3 }, { id: 'a', label: 'Tea', mean: 2 }, { id: 'c', label: 'Water', mean: 8 / 3 }]),
    'ranking: average rank per option, lowest (best) first')
  ok(s.rk.counts === undefined && s.rk.texts === undefined, 'ranking carries no counts and no texts')
  ok(s.g.answered === 2 && J(s.g.rows) === J([
    { id: 'r1', label: 'Food', answered: 2, counts: [{ id: 'c1', label: 'Bad', n: 1 }, { id: 'c2', label: 'Good', n: 1 }] },
    { id: 'r2', label: 'Venue', answered: 1, counts: [{ id: 'c1', label: 'Bad', n: 0 }, { id: 'c2', label: 'Good', n: 1 }] },
  ]), 'matrix: per row, how many answered it and a count per column')
  ok(s.gm.answered === 2 && J(s.gm.rows![0].counts.map((c) => c.n)) === J([1, 2]) && s.gm.rows![0].answered === 2, 'matrix (multiple): each ticked column counts; answered counts respondents')
  ok(J(s.tm.texts) === J(['18:00', '09:30']) && J(s.em.texts) === J(['ada@example.org']) && J(s.ur.texts) === J(['https://example.org']) && J(s.ph.texts) === J(['+44 20 7946 0958']),
    'time, email, url, phone: the answers, newest first')
  ok(s.ok.answered === 1 && J(s.ok.counts) === J([{ id: 'yes', label: 'Agreed', n: 1 }]), 'consent: how many agreed')
  ok(s.c.answered === 3 && J(s.c.counts) === J([{ id: 'o1', label: 'One', n: 1 }, { id: 'o2', label: 'Two', n: 0 }, { id: OTHER_ID, label: 'Other', n: 2 }]), 'choice with "Other": Other is counted as a row of its own, last')
  ok(J(s.c.otherTexts) === J(['Newest other', 'A third, "odd" one']), 'and its texts are listed newest first: not the stale text of someone who chose a real option, not the test response')
  ok(s.m.answered === 3 && ns(s.m) === '2,2' && J(s.m.otherTexts) === J(['=SUM(A1)']), 'multi with "Other": counted beside the real options; a tick with no text lists nothing')
  ok(by(newForm([])).rk.ranks!.length === 0 && by(newForm([])).g.rows!.every((r) => r.answered === 0), 'no answers: no ranks, zeroed rows')
  const plain = by(form(ITEMS, RESPONSES))
  ok(plain.pet.counts!.length === 3 && plain.pet.otherTexts === undefined && plain.pet.ranks === undefined && plain.pet.rows === undefined, 'a question without "Other" has no Other row and none of the new fields')

  const tie = by(newForm([resp('a', 0, { rk: ['a', 'b', 'c'] }), resp('b', 1, { rk: ['b', 'a', 'c'] })]))
  ok(J(tie.rk.ranks!.map((r) => r.id)) === J(['a', 'b', 'c']), 'ranking: a tie keeps the item\'s order')
  const wrong = by(newForm([resp('a', 0, { yn: 'maybe', rt: 5, rk: ['a', 'b'], g: { r1: 'zz', gone: 'c1' }, gm: { r1: 'mo' }, tm: '  ', em: 7, ur: ['x'], ph: null, ok: 'no', c: '~Other', m: 'o1' })]))
  ok(Object.values(wrong).every((x) => x.answered === 0), 'a stored answer of the wrong shape counts as no answer for every new type (rating 5 is off a 1..4 scale; a partial order is no order)')
  const proto = by(newForm([{ rid: 'a', at: 1, rev: 'r', answers: { g: Object.create({ r1: 'c1' }), c: OTHER_ID, ...Object.create({ 'c~other': 'inherited' }) } } as unknown as Response]))
  ok(proto.g.answered === 0 && proto.c.otherTexts!.length === 0, 'an inherited matrix row or "Other" text is not an answer')
}

H('CSV: the new types, exactly')
{
  const csv = toCSV(newForm(NEWR))
  const want = [
    'response,submitted,revision,Coming,Stars,Order: Tea,Order: Coffee,Order: Water,Grid: Food,Grid: Venue,Days: Week 1,At,Email,Site,Phone,I agree,Pick,Pick: Other,Many: One,Many: Other',
    'r1,2026-11-30T12:00:00Z,rev1,TRUE,4,1,2,3,Good,Good,"Mon; Tue, late",09:30,ada@example.org,https://example.org,\'+44 20 7946 0958,TRUE,Other,"A third, ""odd"" one",TRUE,\'=SUM(A1)',
    'r2,2026-11-30T12:01:00Z,rev1,FALSE,2,2,1,3,Bad,,"Tue, late",18:00,,,,,One,,TRUE,',
    'r3,2026-11-30T12:02:00Z,rev1,TRUE,3,3,1,2,,,,,,,,,Other,Newest other,FALSE,',
    '',
  ].join('\r\n')
  ok(csv === want, 'yesno TRUE/FALSE; rating a number; ranking a rank per option; matrix a label per row ("; " joined when multiple); consent TRUE or empty; "Other" in a column of its own')
  if (csv !== want) console.log(J(csv), '\n', J(want))
  const rows = csv.split('\r\n').slice(0, -1)
  ok(rows.every((l) => l.split(',').length >= 20) && !csv.includes('TESTER') && !csv.includes('stale text'), 'the test response and a stale "Other" text are not exported')
  ok(rows[1].includes(",'+44") && rows[1].endsWith(",'=SUM(A1)"), 'a phone number opening with + and an "Other" text opening with = are defused like any text')
  ok(/,1,2,3,/.test(rows[1]) && /,2,1,3,/.test(rows[2]), 'rank columns hold bare numbers')
  const plain = toCSV(form(ITEMS, RESPONSES)).split('\r\n')[0]
  ok(plain === 'response,submitted,revision,Name,Pet,Likes: Tea,Likes: Coffee,Likes: Water,Age,Rating,When,City,Why', 'a form without "Other" gains no column')
  const odd = toCSV(newForm([resp('a', 0, { rk: ['a', 'b'], g: { r1: 'zz' }, gm: { r1: ['zz'] }, ok: 'no', yn: 'maybe', c: 'gone', m: [] })])).split('\r\n')[1]
  ok(odd === 'a,2026-11-30T12:00:00Z,rev1,,,,,,,,,,,,,,,,,', 'answers of the wrong shape export as empty cells, never as FALSE or 0')
}

H('filter: what the owner narrows Results to')
{
  // local noon, so the day is the same in every time zone the rig runs in
  const day = (d: number, h = 12) => new Date(2026, 11, d, h).getTime()
  const items: Item[] = [
    { id: 'pet', type: 'choice', label: 'Pet', options: [{ id: 'c', label: 'Cat' }, { id: 'd', label: 'Dog' }] },
    { id: 'likes', type: 'multi', label: 'Likes', options: [{ id: 'x', label: 'Tea' }, { id: 'y', label: 'Coffee' }] },
    { id: 'yn', type: 'yesno', label: 'Coming' },
    { id: 'name', type: 'text', label: 'Name' },
  ]
  const rs = [
    { rid: 'a', at: day(1), rev: 'r', answers: { pet: 'c', likes: ['x'], yn: 'yes', name: 'Ada' } },
    { rid: 'b', at: day(2, 0), rev: 'r', answers: { pet: 'd', likes: ['x', 'y'], yn: 'no', name: 'Bo' } },
    { rid: 'c', at: day(2, 23), rev: 'r', answers: { pet: 'd', likes: ['y'], yn: 'yes', name: 'Cy' } },
    { rid: 't', at: day(2), rev: 'r', answers: { pet: 'c', likes: ['x'], yn: 'yes', name: 'TESTER' }, test: true },
    { rid: 'z', at: Number.NaN, rev: 'r', answers: { pet: 'c' } },
    { rid: 'e', at: day(5), rev: 'r', answers: { pet: 'z', likes: 'x', yn: 'maybe' } },
  ] as unknown as Response[]
  const d = form(items, rs)
  const ids = (f: Parameters<typeof filterResponses>[1]) => filterResponses(d, f).map((r) => r.rid).join(',')
  ok(J(ids({}).split(',').sort()) === J(['a', 'b', 'c', 'e', 'z']), `no filter: every response but the test one (${ids({})})`)
  ok(ids(undefined) === ids({}) && counted(d).length === 5, 'no filter and an empty one are the same, and counted() is it')
  ok(ids({ tests: true }).includes('t') && filterResponses(d, { tests: true }).length === 6, 'tests: the test response comes back when asked for')
  ok(ids({ from: '2026-12-02' }) === 'b,c,e', `from: the first day kept, inclusive, from midnight (${ids({ from: '2026-12-02' })})`)
  ok(ids({ to: '2026-12-02' }) === 'a,b,c', `to: the last day kept, inclusive, to 23:00 (${ids({ to: '2026-12-02' })})`)
  ok(ids({ from: '2026-12-02', to: '2026-12-02' }) === 'b,c' && ids({ from: '2026-12-02', to: '2026-12-02', tests: true }) === 'b,t,c',
    'one day; with tests, the test response on it too')
  ok(!ids({ from: '2026-01-01' }).includes('z'), 'a response with no readable time is left out once a day is set')
  ok(ids({ from: 'yesterday' }) === ids({}) && ids({ to: '2026-12' }) === ids({}), 'a day that is not YYYY-MM-DD is ignored')
  ok(ids({ q: 'pet', v: 'd' }) === 'b,c', 'choice: is that option')
  ok(ids({ q: 'likes', v: 'x' }) === 'a,b' && ids({ q: 'likes', v: 'x', tests: true }) === 'a,b,t', 'multi: includes that option (an answer of the wrong shape never matches)')
  ok(ids({ q: 'yn', v: 'no' }) === 'b' && ids({ q: 'yn', v: 'maybe' }) === '', 'yes / no: is yes or no; a value no answer can be matches none')
  ok(ids({ q: 'name', v: 'Ada' }) === ids({}) && ids({ q: 'gone', v: 'c' }) === ids({}), 'a question a filter cannot name (text, or gone) is ignored')
  ok(ids({ q: 'pet', v: 'd', to: '2026-12-02' }) === 'b,c' && ids({ q: 'pet', v: 'c', from: '2026-12-02', tests: true }) === 't',
    'the conditions combine')
  const sum = Object.fromEntries(summarize(d, { q: 'pet', v: 'd' }).map((x) => [x.item.id, x]))
  ok(sum.pet.answered === 2 && ns(sum.pet) === '0,2' && ns(sum.yn) === '1,1', 'summarize counts only what the filter keeps')
  const csv = toCSV(d, { from: '2026-12-02', tests: true }).split('\r\n').filter(Boolean)
  ok(csv.length === 5 && csv[1].startsWith('b,') && csv[2].startsWith('t,') && csv[3].startsWith('c,') && csv[4].startsWith('e,') && csv[2].includes('TESTER'),
    `the CSV with a filter: its rows only, oldest first, the test one because asked (${csv.map((l) => l.split(',')[0]).join(' ')})`)
  ok(toCSV(d) === toCSV(d, {}) && !toCSV(d).includes('TESTER') && toCSV(d, { q: 'pet', v: 'c' }).split('\r\n')[0] === toCSV(d).split('\r\n')[0],
    'the CSV without a filter is unchanged; a filter keeps the header')
  const dash = toDashDoc(d, { q: 'likes', v: 'y' }) as { sheets: { rids: number[][]; data: Record<string, { v?: unknown[] }> }[] }
  ok(J(dash.sheets[0].rids) === J([[1, 2]]) && J(dash.sheets[0].data.c1.v) === J(['b', 'c']), 'the bento/dash hand-off takes the same filter: the same rows as the CSV')
  ok(J(d.responses!.t) === J(rs[3]) && !('filter' in d), 'filtering writes nothing into the document')
}

H('the numbers behind the charts')
{
  const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime()
  const r = (rid: string, t: number) => ({ rid, at: t, rev: 'r', answers: {} }) as Response
  ok(localDay(at(3, 0)) === '2026-12-03' && localDay(at(3, 23)) === '2026-12-03' && localDay(Number.NaN) === '', 'localDay: the viewer\'s calendar day of the respondent\'s clock')
  const line = perDay([r('a', at(1)), r('b', at(4)), r('c', at(4, 22)), r('d', Number.NaN), r('e', at(1, 1))])
  ok(line.unit === 'day' && J(line.bins) === J([{ key: '2026-12-01', n: 2 }, { key: '2026-12-02', n: 0 }, { key: '2026-12-03', n: 0 }, { key: '2026-12-04', n: 2 }]),
    `responses per day: first to last day, empty days at zero, no time no day (${J(line.bins)})`)
  const year = perDay([r('a', new Date(2026, 1, 10, 12).getTime()), r('b', new Date(2027, 2, 1, 12).getTime()), r('c', new Date(2027, 2, 9, 12).getTime())])
  ok(year.unit === 'month' && year.bins.length === 14 && year.bins[0].key === '2026-02' && year.bins[13].key === '2027-03' && year.bins[13].n === 2 && year.bins[1].n === 0,
    'over a year: by month, the same way')
  ok(perDay([]).bins.length === 0 && perDay([r('x', Number.NaN)]).bins.length === 0, 'no readable time: no timeline')
  const cross = perDay([r('a', new Date(2026, 11, 30, 12).getTime()), r('b', new Date(2027, 0, 2, 12).getTime())])
  ok(J(cross.bins.map((b) => b.key)) === J(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']), 'days run across a new year')

  ok(J(histogram([3, 1, 3, 5])) === J([{ lo: 1, hi: 1, n: 1 }, { lo: 2, hi: 2, n: 0 }, { lo: 3, hi: 3, n: 2 }, { lo: 4, hi: 4, n: 0 }, { lo: 5, hi: 5, n: 1 }]),
    'histogram: a few whole numbers get a column each, gaps at zero')
  ok(J(histogram([7, 7])) === J([{ lo: 7, hi: 7, n: 2 }]) && J(histogram([2.5, 2.5])) === J([{ lo: 2.5, hi: 2.5, n: 2 }]) && histogram([]).length === 0,
    'one value is one column; nothing is none')
  const ages = [18, 21, 22, 25, 29, 30, 34, 41, 47, 52, 60, 64]
  const bins = histogram(ages)
  const width = bins[0].hi - bins[0].lo
  ok(bins.length >= 4 && bins.length <= 10 && bins.every((b) => Math.abs(b.hi - b.lo - width) < 1e-9) && [1, 2, 5, 10, 20, 50].includes(width)
    && bins[0].lo <= 18 && bins[bins.length - 1].hi >= 64 && bins.reduce((a, b) => a + b.n, 0) === ages.length,
  `histogram: 4..10 even bins of a round width covering every answer (${J(bins)})`)
  const edge = histogram([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
  ok(edge[edge.length - 1].hi === 100 && edge[edge.length - 1].n >= 1 && edge.reduce((a, b) => a + b.n, 0) === 11, 'the top answer lands in the last column, which is closed')
  const dec = histogram([0.1, 0.2, 0.3, 0.7, 1.15])
  ok(dec.every((b) => String(b.lo).length < 8 && String(b.hi).length < 8) && dec.reduce((a, b) => a + b.n, 0) === 5, `decimals: tidy edges (${J(dec)})`)
  ok(histogram([1, Number.NaN, Infinity, 2]).reduce((a, b) => a + b.n, 0) === 2, 'what is not a finite number is not counted')

  // a stranger's number can be any finite number: never a hang, a throw or a column of no width
  const wild = [[1e20], [1e20, 1e20 + 1e5], [-1e308, 1e308], [-Number.MAX_VALUE, 0, Number.MAX_VALUE], [-5e-324, 5e-324], [0, 1e-320], [1e15, 1e15 + 3.5], [2 ** 53, 2 ** 53 + 2]]
  const wildOk = wild.map((xs) => {
    try {
      const b = histogram(xs)
      return b.length >= 1 && b.length <= 11 && b.reduce((a, x) => a + x.n, 0) === xs.length
        && b.every((x, i) => Number.isFinite(x.lo) && Number.isFinite(x.hi) && x.lo <= x.hi && (i === 0 || x.lo >= b[i - 1].hi) && (b.length === 1 || x.lo < x.hi))
    } catch { return false }
  })
  ok(wildOk.every(Boolean), `histogram: huge, tiny and far-apart answers give a few finite columns holding every answer (${J(wildOk)})`)
  const big = perDay([r('a', at(1)), r('b', 1e15), r('c', -8.64e15), r('d', 8.64e15)])
  ok(big.unit === 'day' && big.bins.length === 1 && big.bins[0].n === 1, `a clock past the year 9999 (or before 0001) is left out of the timeline, not drawn as a million columns (${big.unit} ${big.bins.length})`)
  const ages2 = perDay([r('a', at(1)), r('b', new Date(1980, 0, 1, 12).getTime())])
  ok(ages2.unit === 'year' && ages2.bins.length === 47 && ages2.bins[0].key === '1980' && ages2.bins[46].key === '2026' && ages2.bins[46].n === 1, `past twenty years: by year (${ages2.unit} ${ages2.bins.length})`)
  const y50 = new Date(2000, 0, 1, 12); y50.setFullYear(50)
  ok(J(perDay([r('a', y50.getTime())]).bins) === J([{ key: '0050-01-01', n: 1 }]), 'a year under 100 is that year, not 19xx')

  ok(J(nps([10, 9, 9, 8, 7, 6, 0, 3, 10, 5])) === J({ promoters: 4, passives: 2, detractors: 4, score: 0 }), 'NPS: 9-10 promote, 7-8 pass, 0-6 detract')
  ok(nps([10, 9, 9, 9, 9, 8, 7, 6, 0, 1]).score === 20 && nps([9]).score === 100 && nps([6]).score === -100 && nps([7]).score === 0 && nps([]).score === 0,
    'NPS = % promoters - % detractors, from -100 to 100')
  const scaled = (min: number, max: number, nums: number[]) =>
    summarize(form([{ id: 's', type: 'scale', label: 'S', min, max }], nums.map((n, i) => resp(`s${i}`, i, { s: n }))))[0]
  ok(J(scaled(0, 10, [10, 9, 6, 7]).nps) === J({ promoters: 2, passives: 1, detractors: 1, score: 25 }), 'a 0..10 scale carries its NPS')
  ok(scaled(1, 10, [10, 9]).nps === undefined && scaled(0, 5, [5]).nps === undefined && scaled(0, 10, []).nps === undefined,
    'any other scale, or none answered, carries none')
  const num = summarize(form([{ id: 'n', type: 'number', label: 'N' }], [3, 1, 3].map((n, i) => resp(`n${i}`, i, { n }))))[0]
  ok(J(num.bins) === J([{ lo: 1, hi: 1, n: 1 }, { lo: 2, hi: 2, n: 0 }, { lo: 3, hi: 3, n: 2 }]), 'a number question carries its histogram')
}

H('calculations: a computed column per variable, and a stat block')
{
  const items: Item[] = [
    { id: 'size', type: 'choice', label: 'Size', options: [{ id: 's', label: 'Small', add: { price: 10 } }, { id: 'l', label: 'Large', add: { price: 20.5 } }] },
    { id: 'extra', type: 'multi', label: 'Extras', options: [{ id: 'c', label: 'Cheese', add: { price: 1.25 } }, { id: 'h', label: 'Ham', add: { price: 2 } }] },
    { id: 'qty', type: 'number', label: 'Qty', addAnswer: { n: 1 } },
  ]
  const d: FormDoc = {
    ...form(items, [
      resp('a', 0, { size: 's', extra: ['c'], qty: 2 }),
      resp('b', 1, { size: 'l', extra: ['c', 'h'] }),
      resp('t', 2, { size: 'l', qty: 99 }, { test: true }),
      resp('c', 3, { qty: 'x', size: 'gone' }),
    ]),
    vars: [{ id: 'price', name: 'Price', start: 5 }, { id: 'n', name: '=Count' }, { id: 'u', name: '' }],
  }
  const csv = toCSV(d)
  const want = [
    'response,submitted,revision,Size,Extras: Cheese,Extras: Ham,Qty,Price,\'=Count,u',
    'a,2026-11-30T12:00:00Z,rev1,Small,TRUE,FALSE,2,16.25,2,0',
    'b,2026-11-30T12:01:00Z,rev1,Large,TRUE,TRUE,,28.75,0,0',
    'c,2026-11-30T12:03:00Z,rev1,,,,,5,0,0',
    '',
  ].join('\r\n')
  ok(csv === want, 'each variable is a numeric column after the questions, named by its name (defused; its id when unnamed); the test response is left out')
  if (csv !== want) console.log(J(csv), '\n', J(want))
  const sv = summarizeVars(d)
  ok(J(sv.map((x) => [x.v.id, x.n, x.mean, x.median, x.min, x.max])) === J([
    ['price', 3, (16.25 + 28.75 + 5) / 3, 16.25, 5, 28.75], ['n', 3, 2 / 3, 0, 0, 2], ['u', 3, 0, 0, 0, 0],
  ]), 'summarizeVars: mean, median, lowest and highest over the counted responses')
  ok(summarizeVars(form(items, [])).length === 0, 'a form without variables has no stat blocks')
  ok(!toCSV(form(items, [resp('a', 0, {})])).includes('Price'), 'and no computed column')
  // where the filter (#1182) meets the computed columns (#1251)
  const f = { q: 'size', v: 'l', tests: true }
  const fcsv = toCSV(d, f).split('\r\n').filter(Boolean)
  ok(fcsv.length === 3 && fcsv[0].endsWith(",Price,'=Count,u") && fcsv[1].startsWith('b,') && fcsv[1].endsWith(',28.75,0,0') && fcsv[2].startsWith('t,') && fcsv[2].endsWith(',25.5,99,0'),
    `the filtered CSV keeps the computed columns, for the rows it keeps (${J(fcsv)})`)
  const fsv = summarizeVars(d, { q: 'size', v: 'l' })
  ok(fsv[0].n === 1 && fsv[0].mean === 28.75, 'the calculations summary counts only what the filter keeps')
  const dash = JSON.stringify(toDashDoc(d, f))
  ok(dash.includes('"Price"') && dash.includes('25.5') && dash.includes('28.75') && !dash.includes('16.25'), 'the bento/dash hand-off carries the computed columns under the same filter')
}

H('signature and file columns')
{
  const file = (name: string) => encodeFile({ name, type: 'text/plain', size: 3, data: 'YWJj' })
  const d = form([
    { id: 's', type: 'signature', label: 'Signed' },
    { id: 'f', type: 'file', label: 'Upload' },
  ], [
    resp('r1', 0, { s: 'M1 1L5 5', f: file('=cmd|calc.txt') }),
    resp('r2', 1, { s: 'typed:Ada', f: file('notes, final.txt') }),
    resp('r3', 2, { s: 'M1 1"/><script>', f: { name: ['x'], type: 'a/b', size: '9', d0: ['YWJj'] } }),
  ])
  ok(toCSV(d) === 'response,submitted,revision,Signed,Upload\r\n'
    + 'r1,2026-11-30T12:00:00Z,rev1,signed,\'=cmd|calc.txt\r\n'
    + 'r2,2026-11-30T12:01:00Z,rev1,signed,"notes, final.txt"\r\n'
    + 'r3,2026-11-30T12:02:00Z,rev1,,\r\n',
  'CSV: "signed" or blank for a signature; the file\'s name, defused and quoted; a forged path or a broken file is blank')
  const sum = summarize(d)
  ok(sum[0].answered === 2 && sum[1].answered === 2 && !sum[0].texts && !sum[1].texts, 'the summary counts the valid ones and carries no stroke or byte as text')
}

H('hidden fields and recall tokens in the export')
{
  const d = {
    format: FORMAT, version: 1, docId: 'd-h', title: 'H',
    pages: [{ id: 'p', items: [
      { id: 'nm', type: 'text', label: 'Name' },
      { id: 'src1', type: 'hidden', label: '', param: 'src' },
      { id: 'cty', type: 'text', label: 'City, {{nm}}?' },
    ] }],
    responses: { r1: { rid: 'r1', at: 0, rev: 'x', answers: { nm: 'Ada', src1: '=HYPERLINK("x")', cty: 'Rome' } } },
  } as unknown as FormDoc
  const lines = toCSV(d).split('\r\n')
  ok(lines[0] === 'response,submitted,revision,Name,src,"City, {{nm}}?"', `a hidden field's column is headed by its name; a label keeps its raw token (${lines[0]})`)
  ok(lines[1].includes(`"'=HYPERLINK(""x"")"`), `a hidden value that looks like a formula is defused like any text (${lines[1]})`)
  const s = summarize(d).find((x) => x.item.id === 'src1')
  ok(!!s && s.answered === 1 && s.texts?.[0] === '=HYPERLINK("x")', 'the summary lists a hidden field\'s values like short answers')
}

H('a form in several languages: one summary, a language column')
{
  const multi = (rs: Response[]) => ({ ...form(ITEMS, rs), languages: ['en', 'de'] }) as FormDoc
  const rs = [resp('r1', 0, { pet: 'c', name: 'Ada' }, { lang: 'en' }), resp('r2', 1, { pet: 'c', name: 'Bea' }, { lang: 'de' }), resp('r3', 2, { pet: 'd' })]
  const s = by(multi(rs))
  ok(ns(s.pet) === '2,1,0' && s.name.answered === 2, 'answers in different languages are counted together, by id')
  const csv = toCSV(multi(rs)).split('\r\n')
  ok(csv[0].startsWith('response,submitted,revision,language,Name,'), 'the export gains a language column after the revision')
  ok(csv[1].split(',')[3] === 'en' && csv[2].split(',')[3] === 'de' && csv[3].split(',')[3] === '', 'holding each response\'s language, blank where none was recorded')
  ok(!toCSV(form(ITEMS, RESPONSES)).split('\r\n')[0].includes('language'), 'a form in one language exports exactly as before')
  ok(toCSV(form(ITEMS, [resp('r1', 0, {}, { lang: 'de' })])).startsWith('response,submitted,revision,language,'), 'a response that names a language shows the column even if the form has since dropped it')
  // an owner file edited by hand: a lang that is not a code is neither shown nor exported
  const odd = form(ITEMS, [resp('r1', 0, {}, { lang: '=HYPERLINK("http://x")' })])
  ok(!toCSV(odd).includes('HYPERLINK') && !toCSV(odd).split('\r\n')[0].includes('language'), 'a lang that is not a language code never reaches the export')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
