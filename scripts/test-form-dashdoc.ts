#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form → bento/dash hand-off rig.  node scripts/test-form-dashdoc.ts
//
// form/ never imports dash/, so form/src/dashdoc.ts writes a bento/dash
// document by hand. THIS RIG IS WHERE THE TWO MEET: it hands that document to
// dash's own reader and dash's own validator.
//
// What this pins:
//
//   1. DASH ACCEPTS IT AS WRITTEN. parseDoc is ok with ZERO repairs and
//      validateDoc has ZERO findings, for every fixture below.
//   2. THE COLUMNS ARE TYPED, and the cells read back through dash's own
//      column reader are the answers.
//   3. A CELL A RESPONDENT TYPED IS NEVER A FORMULA in dash.
//   4. A TEST RESPONSE IS NOT EXPORTED; an item type this build does not know
//      is a text column, never a failure.
//   5. THE HEADERS ARE THE CSV'S.

import { FORMAT, type FormDoc, type Item, type Response } from '../form/src/model.ts'
import { toCSV } from '../form/src/results.ts'
import { toDashDoc } from '../form/src/dashdoc.ts'
import { encodeFile } from '../form/src/attach.ts'
import {
  FORMAT as DASH_FORMAT, FORMAT_VERSION as DASH_VERSION, parseDoc, rowCount,
  type DashDoc, type TableSheet,
} from '../dash/src/model.ts'
import { validateDoc } from '../dash/src/validate.ts'
import { readCell } from '../dash/src/store.ts'
import { tableCellSource } from '../dash/src/cellformula.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)
const J = (v: unknown) => JSON.stringify(v)

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0)
const resp = (rid: string, minutes: number, answers: Record<string, unknown>, over: Record<string, unknown> = {}): Response =>
  ({ rid, at: T0 + minutes * 60_000, rev: 'rev1', answers, ...over }) as Response
const form = (items: Item[], responses: Response[] | undefined, title = 'Pets'): FormDoc => ({
  format: FORMAT, version: 1, docId: 'form-doc-1', title,
  pages: [{ id: 'p1', items: items.slice(0, 4) }, { id: 'p2', items: items.slice(4) }],
  ...(responses ? { responses: Object.fromEntries(responses.map((r) => [r.rid, r])) } : {}),
})

/** Through dash's reader, exactly as "Replace from JSON…" and loadDoc do. */
function land(d: FormDoc): { json: string; repairs: number; findings: string[]; doc: DashDoc; sheet: TableSheet } {
  const json = JSON.stringify(toDashDoc(d))
  const res = parseDoc(json)
  if (!res.ok) throw new Error(`dash refused the document: ${J(res)}`)
  const v = validateDoc(res.doc)
  return {
    json, repairs: res.repairs.length, doc: res.doc, sheet: res.doc.sheets[0] as TableSheet,
    findings: [...res.repairs.map((r) => `repair ${r.what}`), ...v.findings.map((f) => `${f.severity} ${f.code}`), ...(res.frozen ? [`frozen ${res.frozen}`] : [])],
  }
}
const clean = (l: { repairs: number; findings: string[] }, what: string) =>
  ok(l.repairs === 0 && l.findings.length === 0, `${what}: parseDoc ok with zero repairs, validateDoc with zero findings ${J(l.findings)}`)
const names = (s: TableSheet) => s.columns.map((c) => c.name)
const types = (s: TableSheet) => s.columns.map((c) => c.type)
/** A column's values by header, read with dash's own column reader. */
const col = (s: TableSheet, name: string): unknown[] => {
  const c = s.columns.find((x) => x.name === name)
  if (!c) return ['NO SUCH COLUMN']
  return Array.from({ length: rowCount({ sheets: [s] } as DashDoc) }, (_, i) => readCell(s.data[c.id], i))
}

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
  // r2 and r4 leave questions out
  resp('r2', 10, { name: 'Grace', pet: 'd', age: 40, rate: 4 }),
  resp('r4', 30, { pet: 'd', likes: ['y'], age: -3, rate: 2 }),
]

H('every current item type: the document dash reads')
{
  const d = form(ITEMS, RESPONSES)
  const l = land(d)
  clean(l, 'the full fixture')
  ok(l.doc.format === DASH_FORMAT && l.doc.version === DASH_VERSION && DASH_FORMAT === 'bento/dash' && DASH_VERSION === 1,
    'it declares the format and version dashdoc.ts was written against (bento/dash, 1)')
  ok(l.doc.policy === 'bento-dash-1', 'and the policy this dash build knows, so it does not open frozen')
  ok(l.doc.title === 'Pets responses', 'the title is the form title + " responses"')
  ok(typeof l.doc.docId === 'string' && l.doc.docId.length > 8 && l.doc.docId !== d.docId, 'a docId of its own, not the form\'s')
  ok((toDashDoc(d) as DashDoc).docId !== l.doc.docId, 'fresh on every export')
  ok(l.doc.sheets.length === 1 && l.sheet.kind === 'table', 'one sheet, a dataset')
  ok(J(l.sheet.rids) === J([[1, 4]]) && rowCount(l.doc) === 4, 'four rows, ids 1 to 4')

  ok(J(names(l.sheet)) === J(['response', 'submitted', 'submitted (UTC)', 'revision', 'Name', 'Pet', 'Likes: Tea', 'Likes: Coffee', 'Likes: Water', 'Age', 'Rating', 'When', 'City', 'Why']),
    `the columns, in form order; a note has none ${J(names(l.sheet))}`)
  ok(J(types(l.sheet)) === J(['text', 'date', 'text', 'text', 'text', 'enum', 'bool', 'bool', 'bool', 'number', 'number', 'date', 'enum', 'text']),
    `each typed ${J(types(l.sheet))}`)
  ok(l.sheet.columns.every((c) => typeof c.id === 'string' && /^c\d+$/.test(c.id)) && new Set(l.sheet.columns.map((c) => c.id)).size === 14,
    'column ids are positional and unique: nothing a person typed is a key')
  ok(J(Object.keys(l.sheet.data).sort()) === J(l.sheet.columns.map((c) => c.id).sort()), 'one data entry per column and no other')

  ok(J(col(l.sheet, 'response')) === J(['r1', 'r2', 'r3', 'r4']), 'the test response is excluded; the rest are oldest first')
  ok(!l.json.includes('TESTER'), 'nothing of the test response is in the document at all')
  ok(J(col(l.sheet, 'submitted')) === J(['2026-11-30', '2026-11-30', '2026-11-30', '2026-11-30']), 'submitted: the date as dash writes one, YYYY-MM-DD')
  ok(J(col(l.sheet, 'submitted (UTC)')) === J(['2026-11-30T12:00:00Z', '2026-11-30T12:10:00Z', '2026-11-30T12:20:00Z', '2026-11-30T12:30:00Z']), 'submitted (UTC): the full time, as text')
  ok(J(col(l.sheet, 'revision')) === J(['rev1', 'rev1', 'rev1', 'rev1']), 'revision')
  ok(J(col(l.sheet, 'Name')) === J(['Ada', 'Grace', 'Lin', null]), 'text; a missing answer is a blank cell')
  ok(J(col(l.sheet, 'Why')) === J(['first', null, 'third', null]), 'paragraph')
  ok(J(col(l.sheet, 'Age')) === J([20, 40, 30.5, -3]) && J(col(l.sheet, 'Rating')) === J([4, 4, 5, 2]), 'number and scale are real numbers')
  ok(J(col(l.sheet, 'When')) === J(['2026-11-30', null, '2026-12-01', null]), 'date')
  ok(J(col(l.sheet, 'Pet')) === J(['Cat', 'Dog', 'Dog', 'Dog']) && J(col(l.sheet, 'City')) === J(['Oslo', null, 'Rome', null]), 'choice and dropdown read as the option LABEL')
  ok(J(col(l.sheet, 'Likes: Tea')) === J([true, null, true, false]) && J(col(l.sheet, 'Likes: Coffee')) === J([false, null, true, true]) && J(col(l.sheet, 'Likes: Water')) === J([false, null, false, false]),
    'multi: one yes/no column per option, blank when the question was not answered')

  const pet = l.sheet.columns.find((c) => c.name === 'Pet')!
  const petData = l.sheet.data[pet.id]
  ok(petData.enc === 'dict' && J(petData.dict) === J(['Cat', 'Dog', 'Fish']), 'a category\'s values are the option labels in the question\'s order, an unchosen one included')
  ok(J(pet.validate) === J({ kind: 'list', list: ['Cat', 'Dog', 'Fish'], on: 'warn' }), 'and the same list is the column\'s permitted values')
  const step = l.sheet.steps[0] as { op: string; from: string; rows: number }
  ok(l.sheet.steps.length === 1 && step.op === 'import' && step.from === 'bento/form: Pets' && step.rows === 4, 'steps[0] says where the rows came from')

  // rule 5: the same headers the CSV has, plus the one extra time column
  const csvHeads = toCSV(d).split('\r\n')[0].split(',')
  ok(J(names(l.sheet).filter((n) => n !== 'submitted (UTC)')) === J(csvHeads), 'the headers are the CSV\'s')
}

H('an empty form, and a form with no responses')
{
  for (const [what, d] of [
    ['no responses map', form(ITEMS, undefined)],
    ['an empty responses map', form(ITEMS, [])],
    ['only a test response', form(ITEMS, [resp('t', 0, { name: 'x' }, { test: true })])],
  ] as const) {
    const l = land(d)
    clean(l, what)
    ok(J(l.sheet.rids) === J([]) && rowCount(l.doc) === 0 && l.sheet.columns.length === 14 && col(l.sheet, 'Name').length === 0, `${what}: the columns, and no rows`)
  }
  const none = land({ format: FORMAT, version: 1, docId: 'e', title: '', pages: [{ id: 'p1', items: [] }] })
  clean(none, 'a form with no questions and no title')
  ok(J(names(none.sheet)) === J(['response', 'submitted', 'submitted (UTC)', 'revision']) && none.doc.title === 'responses', 'it is the four leading columns')
}

H('headers: unique exactly as the CSV makes them')
{
  const items: Item[] = [
    { id: 'a', type: 'text', label: 'Same' },
    { id: 'b', type: 'number', label: 'Same' },
    { id: 'c', type: 'text', label: 'response' },
    { id: 'd', type: 'text', label: '   ' },
    { id: 'e', type: 'text', label: 'Same' },
    { id: 'f', type: 'text', label: 'submitted (UTC)' },
  ]
  const d = form(items, [resp('r1', 0, { a: 'x', b: 2, c: 'y', d: 'z', e: 'w', f: 'v' })])
  const l = land(d)
  clean(l, 'repeated labels')
  ok(J(names(l.sheet)) === J(['response', 'submitted', 'submitted (UTC)', 'revision', 'Same', 'Same (2)', 'response (2)', 'd', 'Same (3)', 'submitted (UTC) (2)']),
    `a repeat gains (2), (3); a blank label is the item id ${J(names(l.sheet))}`)
  ok(J(col(l.sheet, 'Same (2)')) === J([2]) && J(col(l.sheet, 'submitted (UTC) (2)')) === J(['v']), 'and each keeps its own answers')
  ok(toCSV(d).split('\r\n')[0] === 'response,submitted,revision,Same,Same (2),response (2),d,Same (3),submitted (UTC)', 'the CSV header row is unchanged')
}

H('hostile text is data: nothing becomes a formula')
{
  const LONG = '=' + 'A'.repeat(19_999)
  const items: Item[] = [
    { id: 'q', type: 'text', label: '=SUM(1,2)' },
    { id: 'p', type: 'paragraph', label: 'Long' },
    { id: 'c', type: 'choice', label: 'Pick', options: [{ id: 'o1', label: '=1+1' }, { id: 'o2', label: '__proto__' }, { id: 'o3', label: '' }, { id: 'o4', label: '=1+1' }] },
    { id: 'm', type: 'multi', label: '@m', options: [{ id: 'm1', label: '=cmd|\'/c calc\'!A1' }, { id: 'm2', label: '__proto__' }] },
  ]
  const d = form(items, [
    resp('r1', 0, { q: '=1+1', p: LONG, c: 'o1', m: ['m1'] }),
    resp('r2', 1, { q: '__proto__', p: '+1', c: 'o2', m: ['m2'] }),
    resp('r3', 2, { q: '@SUM(A1)', p: '-2\t=3', c: 'o3' }),
    resp('r4', 3, { q: '</script><script>alert(1)</script>', p: '=HYPERLINK("http://x","y")', c: 'o4' }),
    resp('=rid', 4, { q: 'constructor' }, { rev: '=rev' }),
  ], '=TITLE()')
  const l = land(d)
  clean(l, 'hostile answers, labels, option labels, rid, rev and title')
  ok(J(col(l.sheet, '=SUM(1,2)')) === J(['=1+1', '__proto__', '@SUM(A1)', '</script><script>alert(1)</script>', 'constructor']), 'a text answer opening with = is stored as that text, unchanged')
  ok(J(col(l.sheet, 'Long')) === J([LONG, '+1', '-2\t=3', '=HYPERLINK("http://x","y")', null]), 'a 20,000-character answer arrives whole')
  ok(J(col(l.sheet, 'Pick')) === J(['=1+1', '__proto__', 'o3', '=1+1', null]), 'option labels are values; an empty label falls back to the option id; a repeated label is one category')
  ok(J(col(l.sheet, 'response')) === J(['r1', 'r2', 'r3', 'r4', '=rid']) && col(l.sheet, 'revision')[4] === '=rev', 'rid and rev too')
  ok(J(col(l.sheet, '@m: __proto__')) === J([false, true, null, null, null]), 'a column headed __proto__ is an ordinary column')

  // How dash tells text from a formula on a dataset: a column `formula`, or a
  // `cells` override carrying `f`. A stored value is neither.
  ok(l.sheet.columns.every((c) => !('formula' in c)), 'no column carries a formula')
  ok(l.sheet.cells === undefined && (l.sheet as Record<string, unknown>).totals === undefined, 'the sheet has no cell overrides and no totals')
  const src = tableCellSource(l.sheet)
  let formulas = 0
  for (let r = 0; r < src.rows; r++) for (let c = 0; c < src.cols; c++) if (src.formulaAt(r, c) !== undefined) formulas++
  ok(src.rows === 5 && src.cols === l.sheet.columns.length && formulas === 0 && src.formulaCells().length === 0, 'dash\'s own cell source finds no formula in any cell')
  ok(src.valueAt(0, 4) === '=1+1' && src.valueAt(0, 5) === LONG, 'and reads "=1+1" as the value "=1+1", not 2')

  // __proto__ never becomes a key, and no prototype is touched
  ok(!Object.keys(l.sheet.data).some((k) => !/^c\d+$/.test(k)) && Object.getPrototypeOf(l.sheet.data) === Object.prototype && ({} as Record<string, unknown>).polluted === undefined,
    'no key of the data map came from a label or an answer')
}

H('answers of the wrong type, dates that are not dates, times that are not times')
{
  const d = form(ITEMS, [
    resp('r1', 0, { name: 7, pet: 'nope', likes: 'x', age: 'old', rate: 99, when: 'next week', city: ['o'], why: '   ' }),
    resp('r2', 1, { name: 'ok', when: '2026-02-30', age: 1 }),
    resp('r3', 2, { name: 'never' }, { at: 8.64e15 + 1 }),
    resp('r4', 3, { name: 'far' }, { at: Date.UTC(12026, 0, 1) }),
    resp('r5', 4, null as unknown as Record<string, unknown>),
  ])
  const l = land(d)
  clean(l, 'wrong-typed answers')
  const at = (rid: string) => col(l.sheet, 'response').indexOf(rid)
  ok(J(l.sheet.columns.slice(4).map((c) => col(l.sheet, c.name)[at('r1')])) === J([null, null, null, null, null, null, null, null, null, null]), 'an answer of the wrong type is a blank cell in every column')
  ok(col(l.sheet, 'When')[at('r2')] === null && l.sheet.columns.find((c) => c.name === 'When')!.failed === 2, 'a date that is not a calendar date is left blank and counted in the column\'s `failed`')
  ok(col(l.sheet, 'submitted')[at('r3')] === null && col(l.sheet, 'submitted (UTC)')[at('r3')] === null, 'a time no calendar can hold is blank in both columns')
  ok(col(l.sheet, 'submitted')[at('r4')] === null && col(l.sheet, 'submitted (UTC)')[at('r4')] === '+012026-01-01T00:00:00Z', 'a year past 9999 is not written as a date, and keeps its text')
  ok(at('r5') >= 0 && col(l.sheet, 'Name')[at('r5')] === null, 'a response with no answers object is a row of blanks')
  ok(l.sheet.columns.every((c) => {
    const v = col(l.sheet, c.name)
    return c.type === 'number' ? v.every((x) => x === null || typeof x === 'number')
      : c.type === 'bool' ? v.every((x) => x === null || typeof x === 'boolean')
        : c.type === 'date' ? v.every((x) => x === null || /^\d{4}-\d{2}-\d{2}$/.test(String(x)))
          : v.every((x) => x === null || typeof x === 'string')
  }), 'every stored value has the type its column declares')
}

H('an item type this build does not know degrades to text')
{
  const items = [
    { id: 'name', type: 'text', label: 'Name' },
    { id: 'rank', type: 'ranking', label: 'Rank these', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] },
    { id: 'grid', type: 'matrix', label: 'Grid', options: 'not an array' },
    { id: 'sig', type: 'hologram', label: '' },
    { id: 'pet', type: 'choice', label: 'Pet', options: 'gone' },
    { id: 'likes', type: 'multi', label: 'Likes' },
  ] as unknown as Item[]
  const d = form(items, [
    resp('r1', 0, { name: 'Ada', rank: ['b', 'a'], grid: 'row1=3', sig: 12 }),
    resp('r2', 1, { name: 'Lin', rank: '=1+1', grid: { nested: [1, '=2'] } }),
    resp('r3', 2, { name: 'Bo', sig: null }),
  ])
  let l: ReturnType<typeof land> | null = null
  try { l = land(d) } catch (e) { console.log(String(e)) }
  ok(l !== null, 'an unknown type does not throw')
  if (l) {
    clean(l, 'unknown types')
    ok(J(names(l.sheet)) === J(['response', 'submitted', 'submitted (UTC)', 'revision', 'Name', 'Rank these', 'Grid', 'sig', 'Pet']) && J(types(l.sheet).slice(4)) === J(['text', 'text', 'text', 'text', 'enum']),
      `one text column each; a choice with no options keeps its column, a multi with none has no columns ${J(names(l.sheet))}`)
    ok(J(col(l.sheet, 'Rank these')) === J(['["b","a"]', '"=1+1"', null]), 'the cell is JSON.stringify(answer), or blank')
    ok(J(col(l.sheet, 'Grid')) === J(['"row1=3"', '{"nested":[1,"=2"]}', null]) && J(col(l.sheet, 'sig')) === J(['12', null, null]), 'whatever shape the answer has')
    ok(J(col(l.sheet, 'Name')) === J(['Ada', 'Lin', 'Bo']), 'and the known columns beside it are untouched')
  }
}

H('2,000 responses')
{
  const big: Response[] = []
  for (let i = 0; i < 2000; i++) {
    big.push(resp(`r${String(i).padStart(4, '0')}`, i, {
      name: `Person ${i}`, pet: ['c', 'd', 'f'][i % 3], likes: i % 2 ? ['x', 'z'] : ['y'], age: 18 + (i % 60),
      rate: 1 + (i % 5), when: `2026-${String(1 + (i % 12)).padStart(2, '0')}-15`, city: i % 2 ? 'o' : 'r', why: 'because '.repeat(20),
    }, i % 100 === 0 ? { test: true } : {}))
  }
  const d = form(ITEMS, big)
  const t0 = performance.now()
  const out = toDashDoc(d)
  const ms = performance.now() - t0
  ok(ms < 1000, `built in ${ms.toFixed(0)} ms (under 1 s)`)
  const l = land(d)
  clean(l, '2,000 responses')
  ok(rowCount(l.doc) === 1980 && J(l.sheet.rids) === J([[1, 1980]]), '1,980 rows: the 20 test responses are left out')
  ok(Object.values(l.sheet.data).every((x) => (x.enc === 'dict' ? x.idx.length : x.enc === 'raw' ? x.v.length : -1) === 1980), 'every column is exactly as long as the sheet')
  ok(col(l.sheet, 'response')[0] === 'r0001' && col(l.sheet, 'Pet')[0] === 'Dog' && col(l.sheet, 'Age')[1979] === 18 + (1999 % 60), 'first and last rows read back')
  ok(JSON.stringify(out).length < 2_000_000, `the document is ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`)
}

H('the form is not changed by exporting it')
{
  const d = form(ITEMS, RESPONSES)
  const before = J(d)
  toDashDoc(d)
  ok(J(d) === before, 'toDashDoc leaves the form document as it was')
  ok(!J(toDashDoc(d)).includes('priv') && !J(toDashDoc({ ...d, collect: { v: 1, pub: 'PUBKEY', priv: 'SECRETKEY' } })).includes('SECRETKEY'), 'and the collection key is not in what it hands over')
}

H('the later question types: typed where dash has a type, text otherwise')
{
  const items = [
    { id: 'yn', type: 'yesno', label: 'Coming' },
    { id: 'rt', type: 'rating', label: 'Stars', max: 5 },
    { id: 'tm', type: 'time', label: 'Arrive' },
    { id: 'em', type: 'email', label: 'Email' },
    { id: 'ok', type: 'consent', label: 'Agree' },
    { id: 'rk', type: 'ranking', label: 'Rank', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] },
    { id: 'mx', type: 'matrix', label: 'Grid', rows: [{ id: 'r1', label: 'Row' }], options: [{ id: 'g', label: 'Good' }] },
  ] as unknown as Item[]
  const l = land(form(items, [
    resp('a1', 0, { yn: 'yes', rt: 4, tm: '09:30', em: '=x@example.com', ok: 'yes', rk: ['b', 'a'], mx: { r1: 'g' } }),
    resp('a2', 1, { yn: 'no' }),
  ]))
  clean(l, 'the later types')
  const t = Object.fromEntries(names(l.sheet).map((n, i) => [n, types(l.sheet)[i]]))
  ok(t.Coming === 'bool' && t.Stars === 'number' && t.Arrive === 'text' && t.Email === 'text' && t.Agree === 'bool' && t.Rank === 'text' && t.Grid === 'text',
    `yes/no and consent are bool, rating a number, the rest text ${J(t)}`)
  ok(J(col(l.sheet, 'Coming')) === '[true,false]' && J(col(l.sheet, 'Stars')) === '[4,null]' && J(col(l.sheet, 'Agree')) === '[true,null]',
    `their values ${J([col(l.sheet, 'Coming'), col(l.sheet, 'Stars'), col(l.sheet, 'Agree')])}`)
  ok(col(l.sheet, 'Email')[0] === '=x@example.com' && col(l.sheet, 'Rank')[0] === '["b","a"]' && col(l.sheet, 'Grid')[0] === '{"r1":"g"}',
    'a ranking and a grid arrive as the stored answer in text; an address starting with = stays text')
}

H('calculations: a number column per variable, as in the CSV')
{
  const items: Item[] = [
    { id: 'size', type: 'choice', label: 'Size', options: [{ id: 's', label: 'Small', add: { price: 10 } }, { id: 'l', label: 'Large', add: { price: 20.5 } }] },
    { id: 'qty', type: 'number', label: 'Qty', addAnswer: { price: 0.5 } },
  ]
  const d: FormDoc = { ...form(items, [resp('a', 0, { size: 's', qty: 2 }), resp('b', 1, { size: 'l' })]), vars: [{ id: 'price', name: 'Total' }] }
  const l = land(d)
  clean(l, 'a form with a calculation')
  ok(names(l.sheet).at(-1) === 'Total' && types(l.sheet).at(-1) === 'number', 'the variable is the last column, a number, named by its name')
  ok(J(col(l.sheet, 'Total')) === J([11, 20.5]), 'its values are the computed totals')
  ok(J(names(l.sheet).slice(4)) === J(toCSV(d).split('\r\n')[0].split(',').slice(3)), 'the same headers as the CSV')
}

H('a signature and a file: what the dataset gets')
{
  const file = encodeFile({ name: '=evil().txt', type: 'text/plain', size: 3, data: 'YWJj' })
  const d = form([{ id: 's', type: 'signature', label: 'Sig' }, { id: 'f', type: 'file', label: 'Doc' }], [
    resp('r1', 0, { s: 'M1 1L2 2', f: file }),
    resp('r2', 1, { s: 'typed:Ada' }),
    resp('r3', 2, { s: '<svg onload=x>', f: { name: 'x' } }),
  ])
  const l = land(d)
  clean(l, 'signature and file')
  ok(J(types(l.sheet).slice(4)) === J(['text', 'text']) && J(col(l.sheet, 'Sig')) === J(['signed', 'signed', null]) && J(col(l.sheet, 'Doc')) === J(['=evil().txt', null, null])
    && !l.json.includes('YWJj') && !l.json.includes('M1 1'),
  'a signature is "signed" or blank, a file its name as text; no stroke and no byte reaches the dataset')
}

H('a form in several languages: the language column is the CSV\'s')
{
  const items: Item[] = [{ id: 'pet', type: 'choice', label: 'Pet', options: [{ id: 'c', label: 'Cat' }] }]
  const d = { ...form(items, [resp('r1', 0, { pet: 'c' }, { lang: 'de' }), resp('r2', 1, { pet: 'c' })]), languages: ['en', 'de'] } as FormDoc
  const l = land(d)
  clean(l, 'a multilingual form')
  ok(names(l.sheet).includes('language') && names(l.sheet).indexOf('language') === names(l.sheet).indexOf('revision') + 1, 'a language column after the revision')
  const at = names(l.sheet).indexOf('language')
  ok(J((l.sheet.data[l.sheet.columns[at].id] as { v: unknown[] }).v) === J(['de', null]), 'holding the language, blank where none was recorded')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
