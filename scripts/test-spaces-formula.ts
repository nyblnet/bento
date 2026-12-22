#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: formula properties, in node.
//
//   node scripts/test-spaces-formula.ts
//   TZ=Pacific/Kiritimati node scripts/test-spaces-formula.ts
//
// WHAT THIS HOLDS (the browser half is test-spaces-formula-browser.mjs):
//
//  · THE LANGUAGE. Precedence and associativity, every function, every
//    operator, type inference (number, text, date, checkbox), and an error —
//    never an exception — for every way an expression can be wrong.
//  · HOSTILE EXPRESSIONS. A megabyte of '(' is refused before a single frame
//    is spent on it; nesting, size and evaluation are each bounded; names like
//    `constructor` and `__proto__` are just names nothing declares.
//  · CYCLES. A formula reading itself, or one that reads it back, is an error
//    on every formula of the loop, and a "broken reference" on one outside it.
//  · DATES, IN EVERY TIMEZONE. The calendar arithmetic is integer arithmetic
//    on civil days, so the same expression gives the same answer in UTC,
//    Berlin (a DST night), Kiritimati (UTC+14) and Niue (UTC-11) — CI runs
//    this file under each, and it passes under Los Angeles and Lord Howe's
//    half-hour DST too.
//  · VIEWS. Rows carry computed values; sort, filter (in `computed`) and
//    grouping read a formula as what it returns.
//  · THE AGENT SURFACE AND MARKDOWN. setField refuses a formula; validate()
//    reports a bad one; issues() carries the computed values; the Markdown
//    export writes `**Days left:** 4`.
//  · WHAT AN OLDER BUILD DOES. Frozen copies of the functions a build that
//    predates formulas (origin/claude/spaces-field-types @ 72a482c) runs over
//    this document: no column, no header entry, nothing filtered by the
//    formula (and a banner saying so), page order kept, and a parse → save
//    that keeps the schema entry byte for byte.

import { register } from 'node:module'
// toMarkdown reaches store.ts, whose imports are extensionless: load the app
// through the repo's transpiling hooks, like test-spaces-field-types.ts.
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
register('data:text/javascript,' + encodeURIComponent(
  "export async function load(u, c, n) { return u.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : n(u, c) }"))
import type { SpacesDoc, Page, Block } from '../spaces/src/model.ts'
import type { FieldSpec } from '../spaces/src/fields.ts'
const F = await import('../spaces/src/formula.ts')
const { parseDoc } = await import('../spaces/src/model.ts')
const { starterDoc } = await import('../spaces/src/starter.ts')
const { sortRows, passesFilter, viewRows, valuesOf, fieldTypeLabel, FIELD_TYPES, unknownFilterKeys, filterCount } =
  await import('../spaces/src/fields.ts')
const { clausesOf, storeClauses, clausePasses, clauseSummary, opsFor } = await import('../spaces/src/query.ts')
const { validateDoc, planSetField, planNewIssue, issuesReport } = await import('../spaces/src/agent.ts')
const { toMarkdown } = await import('../spaces/src/about.ts')
const { Store } = await import('../spaces/src/store.ts')
const { observe } = await import('../spaces/src/observe.ts')
const { pageToDeck } = await import('../spaces/src/todeck.ts')

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const section = (s: string) => console.log(`\n${s}\n`)
const TZ = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone
console.log(`formula properties   (TZ=${TZ})`)

// ---------------------------------------------------------------------------
// the fixture
// ---------------------------------------------------------------------------

const FIELDS: FieldSpec[] = [
  { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
    { id: 'todo', label: 'Todo', group: 'unstarted' },
    { id: 'done', label: 'Done', group: 'done' }] },
  { key: 'estimate', label: 'Estimate', vt: 'number' },
  { key: 'due', label: 'Due', vt: 'date' },
  { key: 'start', label: 'Start', vt: 'date' },
  { key: 'reviewed', label: 'Reviewed', vt: 'checkbox' },
  { key: 'labels', label: 'Labels', vt: 'labels' },
  { key: 'owner', label: 'Owner name', vt: 'text' },
  { key: 'days-left', label: 'Days left', vt: 'formula', formula: 'dateBetween(prop("Due"), today(), "days")' },
  { key: 'urgency', label: 'Urgency', vt: 'formula', formula: 'if({Days left} < 5, "Soon", "Later")' },
  { key: 'late', label: 'Overdue', vt: 'formula', formula: '{Days left} < 0' },
  { key: 'check', label: 'Next check', vt: 'formula', formula: 'dateAdd(Due, -7, "days")' },
]

/** "Now": 21 Dec 2026, 23:30 in THIS process's timezone — late in the day, so
 *  a UTC-based today() would be tomorrow east of Greenwich and the test sees
 *  it. Built from local components, the way a reader's clock reads. */
const NOW = new Date(2026, 11, 21, 23, 30)

const ENV = (values: Record<string, unknown>, extra: Partial<Parameters<typeof F.evaluateCompiled>[0]> = {}) => ({
  fields: FIELDS, values: new Map(Object.entries(values)), now: NOW, title: 'Ship the beta', ...extra,
})
const VALUES = { status: 'todo', estimate: 3, due: '2026-12-25', start: '2026-12-01', reviewed: true, labels: ['ui', 'api'], owner: 'Ana' }

/** Evaluate an expression against the fixture's values. */
function ev(src: string, values: Record<string, unknown> = VALUES) {
  const c = F.compileFormula(FIELDS, src)
  if (!c.ok) return { ok: false as const, error: c.error!, type: undefined, value: null, note: undefined }
  const r = F.evaluateCompiled(ENV(values), c)
  return { ok: true as const, type: c.type, value: r.value, note: r.note, error: undefined }
}
const val = (src: string, values?: Record<string, unknown>) => {
  const r = ev(src, values)
  return F.isDateV(r.value) ? F.isoOf(r.value) : r.value
}
const err = (src: string) => F.compileFormula(FIELDS, src).error?.code

function prop(page: string, key: string, value: unknown): Block {
  const f = FIELDS.find((x) => x.key === key)!
  const shown = f.options?.find((o) => o.id === value)?.label ?? String(value)
  return { id: `${page}-${key}`, type: 'prop', key, value, html: `${f.label}: ${shown}` } as Block
}
function fixture(): SpacesDoc {
  const doc = starterDoc() as SpacesDoc
  ;(doc as { fields?: FieldSpec[] }).fields = JSON.parse(JSON.stringify(FIELDS))
  const issue = (id: string, title: string, st: string, due: string, est: number): Page => ({
    id, title, blocks: [prop(id, 'status', st), prop(id, 'due', due), prop(id, 'estimate', est),
      { id: `${id}-p`, type: 'p', html: 'Notes.' } as Block],
  } as Page)
  doc.pages = [
    { id: 'tracker', title: 'Tracker', blocks: [{ id: 'vt', type: 'view', layout: 'table', html: 'Table' } as Block] } as Page,
    issue('i1', 'Ship the beta', 'todo', '2026-12-31', 3),
    issue('i2', 'Fix login', 'todo', '2026-12-23', 1),
    issue('i3', 'Write docs', 'done', '2026-12-18', 5),
    { id: 'n1', title: 'A note', blocks: [{ id: 'n1-p', type: 'p', html: 'Plain prose.' } as Block] } as Page,
  ]
  return doc
}

// ---------------------------------------------------------------------------
section('precedence and associativity')
// ---------------------------------------------------------------------------

const arith: Array<[string, unknown]> = [
  ['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 4 - 3', 3], ['2 * 3 + 4 * 5', 26],
  ['2 ^ 3 ^ 2', 512], ['-2 ^ 2', -4], ['(-2) ^ 2', 4], ['2 ^ -1', 0.5], ['7 % 4', 3], ['-7 % 4', -3],
  ['12 / 4 / 3', 1], ['1 + 2 == 3', true], ['1 < 2 == true', true], ['not 1 > 2', true],
  ['true or false and false', true], ['(true or false) and false', false], ['!true || true', true],
  ['1 > 2 ? "a" : 2 > 1 ? "b" : "c"', 'b'], ['3 = 3', true], ['3 <> 4', true],
  ['.5 + 1.5', 2], ['1e3 + 1', 1001], ['0.1 + 0.2 == 0.3', true],
  ['3 \u2212 1 \u00d7 2', 1], ['6 \u00f7 3', 2], ['2 \u2264 2', true], ['2 \u2260 3', true],
]
for (const [src, want] of arith) {
  const got = val(src)
  ok(got === want, `${src} → ${JSON.stringify(want)} (got ${JSON.stringify(got)})`)
}

// ---------------------------------------------------------------------------
section('properties: prop("…"), {…}, bare names, labels before keys')
// ---------------------------------------------------------------------------

ok(val('prop("Estimate") * 2') === 6, 'prop("Estimate") reads the number')
ok(val('{Estimate} * 2') === 6 && val('Estimate * 2') === 6, '{Estimate} and a bare Estimate read the same')
ok(val('prop("estimate") + 1') === 4, 'a name is matched case-insensitively')
ok(val('{Owner name}') === 'Ana' && val('prop("Owner name")') === 'Ana', 'a name with a space, in braces or prop()')
ok(val('prop("owner")') === 'Ana', 'the KEY works where no label matches')
ok(val('Status') === 'Todo', 'a select reads as its option LABEL, the word the board shows')
ok(val('Status == "Todo"') === true, '…so prop("Status") == "Todo" says what it means')
ok(val('Labels') === 'ui, api', 'labels read as text, joined')
ok(val('Reviewed') === true && val('Reviewed', {}) === false, 'a checkbox is a boolean, and an absent box is false')
ok(val('Due') === '2026-12-25', 'a date reads as a date')
ok(val('Estimate', { estimate: 'big' }) === null, 'a number field holding a word reads as empty, not NaN')
ok(val('Due', { due: '2026-02-30' }) === null, 'a date the calendar does not have reads as empty')
ok(val('title()') === 'Ship the beta', 'title() is the page title')
ok(val('prop("Days left")') === 4, 'a formula can read another formula')
ok(val('{Urgency}') === 'Soon' && val('{Overdue}') === false, '…of any result type')

// ---------------------------------------------------------------------------
section('type inference')
// ---------------------------------------------------------------------------

const types: Array<[string, string]> = [
  ['1 + 1', 'number'], ['"a" + 1', 'text'], ['1 + "a"', 'text'], ['Due', 'date'], ['now()', 'date'],
  ['Estimate > 1', 'checkbox'], ['if(Reviewed, Due, "")', 'date'], ['if(Reviewed, "", 2)', 'number'],
  ['concat(1, 2)', 'text'], ['format(Due)', 'text'], ['toNumber("3")', 'number'], ['empty(Due)', 'checkbox'],
  ['{Days left}', 'number'], ['{Urgency}', 'text'], ['{Overdue}', 'checkbox'], ['{Next check}', 'date'],
  ['Status', 'text'], ['Labels', 'text'], ['Reviewed', 'checkbox'],
]
for (const [src, want] of types) ok(ev(src).type === want, `${src} is ${want} (got ${ev(src).type})`)
ok(F.resultType(FIELDS, 'days-left') === 'number' && F.resultType(FIELDS, 'late') === 'checkbox',
  'a field\'s result type is inferred from its expression')
const vf = F.valueField(FIELDS, FIELDS.find((f) => f.key === 'late'))
ok(vf?.vt === 'checkbox' && vf.key === 'late' && vf.label === 'Overdue', 'valueField reads a formula as its result type')
ok(F.valueField(FIELDS, FIELDS[1]) === FIELDS[1], 'and passes every other field through untouched')

// ---------------------------------------------------------------------------
section('every function')
// ---------------------------------------------------------------------------

const fns: Array<[string, unknown]> = [
  ['concat("a", "b", 3, true)', 'ab3true'], ['concat("x", Due)', 'x2026-12-25'], ['"Est: " + Estimate', 'Est: 3'],
  ['length("héllo👍")', 6], ['length("")', 0], ['length({Owner name})', 3],
  ['contains("bento/spaces", "spaces")', true], ['contains("abc", "B")', false],
  ['lower("ÀBC")', 'àbc'], ['upper("straße")', 'STRASSE'], ['"x".upper()', 'X'], ['{Owner name}.lower()', 'ana'],
  ['round(2.5)', 3], ['round(-2.5)', -3], ['round(1.005, 2)', 1.01], ['round(1234.5678, 1)', 1234.6], ['Estimate.round()', 3],
  ['floor(-1.5)', -2], ['ceil(-1.5)', -1], ['abs(-4)', 4],
  ['min(3, 1, 2)', 1], ['max(3, 1, 2)', 3], ['min(Estimate)', 3], ['max(1, toNumber("x"))', 1],
  ['today()', '2026-12-21'], ['now()', '2026-12-21T23:30'],
  ['dateAdd(Due, 1, "days")', '2026-12-26'], ['dateAdd(Due, 2, "weeks")', '2027-01-08'],
  ['dateAdd(Due, 1, "months")', '2027-01-25'], ['Due.dateAdd(3, "days")', '2026-12-28'],
  ['dateAdd(Due, -1, "years")', '2025-12-25'], ['dateAdd(Due, 1, "quarter")', '2027-03-25'],
  ['dateAdd(Due, 90, "minutes")', '2026-12-25T01:30'], ['dateAdd(now(), 1, "hours")', '2026-12-22T00:30'],
  ['dateSubtract(Due, 25, "days")', '2026-11-30'],
  ['dateBetween(Due, today(), "days")', 4], ['dateBetween(today(), Due, "days")', -4],
  ['dateBetween(Due, Start, "weeks")', 3], ['dateBetween(Due, Start, "months")', 0],
  ['dateBetween(Due, Start, "days")', 24],
  ['dateBetween(now(), today(), "hours")', 23], ['dateBetween(now(), today(), "minutes")', 1410],
  ['formatDate(Due, "YYYY-MM-DD")', '2026-12-25'], ['formatDate(Due, "D MMMM YYYY")', '25 December 2026'],
  ['formatDate(Due, "ddd, MMM D")', 'Fri, Dec 25'], ['formatDate(now(), "HH:mm h A")', '23:30 11 PM'],
  ['formatDate(Due, "[Week of] YY/M/D")', 'Week of 26/12/25'], ['formatDate(Due)', '2026-12-25'],
  ['empty("")', true], ['empty(0)', true], ['empty(false)', true], ['empty("a")', false],
  ['empty(Due)', false], ['not(true)', false], ['not Reviewed', false],
  ['toNumber("1,234.5")', 1234.5], ['toNumber("abc")', null], ['toNumber(true)', 1], ['toNumber(Estimate)', 3],
  ['format(3.10)', '3.1'], ['format(true)', 'true'], ['format(Due)', '2026-12-25'],
  ['if(Estimate > 2, "big", "small")', 'big'], ['if(false, 1, 2)', 2], ['if(Reviewed, Estimate * 2, 0)', 6],
]
for (const [src, want] of fns) {
  const r = ev(src)
  const got = F.isDateV(r.value) ? F.isoOf(r.value) : r.value
  ok(r.ok && got === want, `${src} → ${JSON.stringify(want)} (got ${r.ok ? JSON.stringify(got) : F.errorEnglish(r.error!)})`)
}
// every function the editor offers is one the language knows, and the other way round
for (const f of F.FUNCTIONS) {
  if (f.name === 'prop') continue
  ok(F.compileFormula(FIELDS, f.sig.replace(/…/g, '1').replace(/\bcondition\b/g, 'true').replace(/\b(text|part|value)\b/g, '"t"')
    .replace(/\b(number|places|n)\b/g, '1').replace(/\bdate\b/g, 'Due').replace(/\bthen\b|\belse\b/g, '1')).ok,
  `the editor's signature for ${f.name}() compiles as written`)
}

// ---------------------------------------------------------------------------
section('empty values, and nothing ever throws')
// ---------------------------------------------------------------------------

ok(val('Estimate + 1', {}) === null, 'arithmetic over an empty number is empty, not 1')
ok(val('"Est: " + Estimate', {}) === 'Est: ', 'text joins an empty value as nothing')
ok(val('dateBetween(Due, today(), "days")', {}) === null, 'a date difference with no date is empty')
ok(val('Due == ""', {}) === true && val('empty(Due)', {}) === true, 'an unset date is equal to "" and empty()')
ok(val('Estimate > 2', {}) === false, 'a comparison with nothing is false, never an error')
ok(val('if(Estimate > 2, "big", "")', {}) === null, '"" in an if() branch is empty')
const dz = ev('Estimate / 0')
ok(dz.ok && dz.value === null && dz.note === 'divZero', 'division by zero is EMPTY with a hint (divZero), never Infinity or a crash')
ok(ev('5 % 0').note === 'divZero', 'and so is a remainder by zero')
ok(ev('if(Estimate == 0, "", 10 / Estimate)', { estimate: 0 }).note === undefined, 'if() is lazy: the branch not taken never divides')
ok(ev('10 ^ 400').note === 'overflow' && ev('10 ^ 400').value === null, 'a number too large is empty with a hint')
ok(ev('1e999').note === 'overflow', '…including a literal')
ok(ev('dateAdd(Due, 100000, "years")').note === 'overflow', 'a date past year 9999 is empty with a hint')
ok(ev('dateAdd(Due, 1, lower("FORTNIGHT"))').note === 'badDate', 'a unit computed at run time that is not one is a hint')

// ---------------------------------------------------------------------------
section('errors: every one a message, none an exception')
// ---------------------------------------------------------------------------

const errs: Array<[string, string]> = [
  ['', 'empty'], ['   ', 'empty'], ['1 +', 'syntax'], ['(1 + 2', 'syntax'], ['1 2', 'syntax'], ['@', 'syntax'],
  ['"open', 'unclosed'], ['{Due', 'unclosed'], ['Nope + 1', 'unknownField'], ['{Nope}', 'unknownField'],
  ['frobnicate(1)', 'unknownFunction'], ['round()', 'args'], ['round(1, 2, 3)', 'args'], ['if(true, 1)', 'args'],
  ['concat()', 'args'], ['Due - 1', 'type'], ['Due + 1', 'type'], ['"a" * 2', 'type'], ['length(3)', 'type'],
  ['if(1, 2, 3)', 'type'], ['Due < 3', 'type'], ['not 3', 'type'], ['-"a"', 'type'], ['Estimate and true', 'type'],
  ['if(true, 1, "a")', 'branches'], ['if(Reviewed, Due, 3)', 'branches'], ['prop(Due)', 'propName'],
  ['prop("a", "b")', 'propName'], ['dateAdd(Due, 1, "fortnights")', 'unit'], ['dateBetween(Due, Due, "eons")', 'unit'],
]
for (const [src, code] of errs) {
  const c = F.compileFormula(FIELDS, src)
  ok(!c.ok && c.error?.code === code && F.errorEnglish(c.error).length > 10,
    `${JSON.stringify(src)} is a ${code} error: ${c.error ? F.errorEnglish(c.error) : 'compiled!'}`)
}
const at = F.compileFormula(FIELDS, 'Estimate + Nope').error
ok(at?.at === 11 && at.name === 'Nope', 'an error says WHERE (character 12) and WHAT (the name)')
ok(F.compileFormula(FIELDS, '1 + )').error?.name === ')', 'a syntax error names the token it did not expect')

// ---------------------------------------------------------------------------
section('cycles')
// ---------------------------------------------------------------------------
{
  const loop: FieldSpec[] = [
    ...FIELDS.slice(0, 7),
    { key: 'a', label: 'A', vt: 'formula', formula: '{B} + 1' },
    { key: 'b', label: 'B', vt: 'formula', formula: 'A * 2' },
    { key: 'c', label: 'C', vt: 'formula', formula: 'prop("A") + Estimate' },
    { key: 'self', label: 'Self', vt: 'formula', formula: 'Self + 1' },
    { key: 'x', label: 'X', vt: 'formula', formula: '{Y}' },
    { key: 'y', label: 'Y', vt: 'formula', formula: '{Z} * 2' },
    { key: 'z', label: 'Z', vt: 'formula', formula: 'if(Reviewed, X, 0)' },
  ]
  const all = F.compiledFormulas(loop)
  ok(all.get('self')?.error?.code === 'cycle', 'a formula that reads itself is a cycle')
  ok(all.get('a')?.error?.code === 'cycle' && all.get('b')?.error?.code === 'cycle', 'A ⇄ B: both are cycles')
  ok(['x', 'y', 'z'].every((k) => all.get(k)?.error?.code === 'cycle'), 'X → Y → Z → X: all three are cycles')
  ok(all.get('c')?.error?.code === 'brokenRef' && all.get('c')?.error?.name === 'A',
    'C, which only READS the loop, is a broken reference to "A" — not a cycle of its own')
  // and the editor's view of it: typing a name that would close a loop
  ok(F.compileFormula(FIELDS, '{Days left} + 1', 'days-left', 'Days left').error?.code === 'cycle',
    'editing Days left to read Days left is caught while typing')
  ok(F.compileFormula(FIELDS, 'if({Urgency} == "Soon", 1, 2)', 'days-left', 'Days left').error?.code === 'cycle',
    '…and so is reading Urgency, which reads Days left back')
  ok(F.compileFormula(FIELDS, '{My new} * 2', '\u0000new', 'My new').error?.code === 'cycle',
    'a NEW formula naming itself is a cycle, not "no such property"')
  const values = new Map<string, unknown>([['estimate', 2], ['reviewed', true]])
  const t0 = Date.now()
  const page = F.pageFormulas(loop, { title: 'x' }, values, NOW)
  ok(Date.now() - t0 < 200 && page.every((p) => p.result.value === null),
    'evaluating a page over the whole broken set returns at once, every value empty')
}

// ---------------------------------------------------------------------------
section('hostile input: bounded in length, depth, size and steps')
// ---------------------------------------------------------------------------
{
  const time = (fn: () => unknown) => { const t0 = performance.now(); fn(); return performance.now() - t0 }
  let c: ReturnType<typeof F.compileFormula> | undefined
  const ms = time(() => { c = F.compileFormula(FIELDS, '('.repeat(1e6) + '1' + ')'.repeat(1e6)) })
  ok(c?.error?.code === 'tooLong' && ms < 50, `1e6-deep parentheses are refused by length, before parsing (${ms.toFixed(1)} ms)`)
  const deep = '('.repeat(900) + '1' + ')'.repeat(900)
  ok(F.compileFormula(FIELDS, deep).error?.code === 'tooDeep', '900 nested parentheses (within the length cap) are tooDeep, not a stack overflow')
  ok(F.compileFormula(FIELDS, '-'.repeat(1500) + '1').error?.code === 'tooDeep', '1500 unary minuses are tooDeep')
  ok(F.compileFormula(FIELDS, 'not '.repeat(400) + 'true').error?.code === 'tooDeep', '400 nots are tooDeep')
  ok(F.compileFormula(FIELDS, 'if(true,'.repeat(150) + '1' + ',1)'.repeat(150)).error?.code === 'tooDeep', '150 nested if()s are tooDeep')
  ok(F.compileFormula(FIELDS, '1' + '?1:1'.repeat(300)).error?.code === 'tooDeep', 'a 300-deep ternary is tooDeep')
  ok(F.compileFormula(FIELDS, '('.repeat(30) + '1' + ')'.repeat(30)).ok, 'while 30 levels compile fine')
  ok(F.compileFormula(FIELDS, '1' + '+1'.repeat(999)).error?.code === 'tooBig', 'a 2000-node sum is tooBig')
  ok(F.compileFormula(FIELDS, 'x'.repeat(2001)).error?.code === 'tooLong', 'a 2001-character name is tooLong')
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'prototype']) {
    ok(F.compileFormula(FIELDS, name).error?.code === 'unknownField', `the bare name ${name} is an unknown property`)
    ok(F.compileFormula(FIELDS, `prop("${name}")`).error?.code === 'unknownField', `prop("${name}") is an unknown property`)
    ok(F.compileFormula(FIELDS, `{${name}}`).error?.code === 'unknownField', `{${name}} is an unknown property`)
    ok(F.compileFormula(FIELDS, `${name}(1)`).error?.code === 'unknownFunction', `${name}(1) is an unknown function`)
    ok(F.compileFormula(FIELDS, `"x".${name}()`).error?.code === 'unknownFunction', `"x".${name}() is an unknown function`)
  }
  // a schema whose labels ARE those words is just a schema
  const odd: FieldSpec[] = [{ key: '__proto__', label: 'constructor', vt: 'number' }]
  const oc = F.compileFormula(odd, 'constructor * 2')
  ok(oc.ok && F.evaluateCompiled({ fields: odd, values: new Map([['__proto__', 21]]), now: NOW }, oc).value === 42,
    'a property really CALLED constructor, keyed __proto__, is read like any other')
  ok(Object.getPrototypeOf({}) === Object.prototype && !('polluted' in {}), 'and nothing reached Object.prototype')
  // a page whose stored values are hostile shapes
  const weird = ev('Estimate + length({Owner name})', { estimate: { valueOf: 5 }, owner: ['x'] })
  ok(weird.ok && weird.value === null, 'an object where a number belongs reads as empty, and is never coerced')
  // text that grows: concat over the cap is empty with a hint, not a megabyte
  const big = 'a'.repeat(6000)
  ok(ev('{Owner name} + {Owner name}', { owner: big }).note === 'overflow', 'text past the cap is empty with a hint')
  // the step budget: a diamond of formulas reading formulas, memoised — fast
  const chain: FieldSpec[] = [{ key: 'n0', label: 'N0', vt: 'number' }]
  for (let i = 1; i <= 60; i++) chain.push({ key: `n${i}`, label: `N${i}`, vt: 'formula', formula: `N${i - 1} + N${i - 1}` })
  const v = new Map<string, unknown>([['n0', 1]])
  const t1 = performance.now()
  const r = F.evaluateField({ fields: chain, values: v, now: NOW }, 'n60')
  ok(performance.now() - t1 < 100 && r.value === 2 ** 60, `60 formulas each reading the last TWICE: memoised, 2^60, fast (${(performance.now() - t1).toFixed(1)} ms)`)
  // and a chain of the largest formulas allowed runs out of STEPS, not time:
  // 80 formulas of ~500 nodes each is 40,000 visits against a 20,000 budget
  const wide: FieldSpec[] = [{ key: 'w0', label: 'W0', vt: 'number' }]
  for (let i = 1; i <= 80; i++) wide.push({ key: `w${i}`, label: `W${i}`, vt: 'formula', formula: `W${i - 1}` + ' + 1'.repeat(250) })
  ok(F.compiledFormulas(wide).get('w80')?.ok === true, 'each formula of the chain compiles (within every per-expression bound)')
  const t2 = performance.now()
  const rw = F.evaluateField({ fields: wide, values: new Map([['w0', 1]]), now: NOW }, 'w80')
  ok(rw.value === null && rw.note === 'steps' && performance.now() - t2 < 200,
    `an evaluation past the step budget stops, empty, with a hint (${(performance.now() - t2).toFixed(1)} ms)`)
  const rw10 = F.evaluateField({ fields: wide, values: new Map([['w0', 1]]), now: NOW }, 'w10')
  ok(rw10.value === 2501, 'while a shorter stretch of the same chain computes (W10 = 1 + 10 × 250)')
}

// ---------------------------------------------------------------------------
section(`dates are calendar arithmetic (TZ=${TZ})`)
// ---------------------------------------------------------------------------
{
  // the same answers in every zone CI runs this file in
  const d = (s: string) => F.parseDate(s)!
  ok(F.isoOf(F.dateAdd(d('2024-02-29'), 1, 'years')!) === '2025-02-28', 'Feb 29 + 1 year is Feb 28')
  ok(F.isoOf(F.dateAdd(d('2024-01-31'), 1, 'months')!) === '2024-02-29', 'Jan 31 + 1 month is Feb 29 in a leap year')
  ok(F.isoOf(F.dateAdd(d('2025-01-31'), 1, 'months')!) === '2025-02-28', '…and Feb 28 otherwise')
  ok(F.isoOf(F.dateAdd(d('2026-03-29'), 1, 'days')!) === '2026-03-30', 'across the EU spring-forward night, +1 day is one calendar day')
  ok(F.isoOf(F.dateAdd(d('2026-11-01'), 1, 'days')!) === '2026-11-02', 'across the US fall-back night, too')
  ok(F.isoOf(F.dateAdd(d('2026-12-31'), 1, 'days')!) === '2027-01-01', 'across a year end')
  ok(F.dateBetween(d('2026-03-30'), d('2026-03-28'), 'days') === 2, 'two days across a DST change are 2, not 1.96')
  ok(F.dateBetween(d('2027-01-01'), d('2026-01-01'), 'years') === 1 && F.dateBetween(d('2026-12-31'), d('2026-01-01'), 'years') === 0,
    'years count whole years')
  ok(F.dateBetween(d('2026-03-15'), d('2026-01-31'), 'months') === 1, 'Jan 31 → Mar 15 is one whole month')
  ok(F.dateBetween(d('2026-01-31'), d('2026-03-15'), 'months') === -1, '…and minus one the other way')
  ok(F.dateBetween(d('2026-06-30'), d('2026-01-01'), 'quarters') === 1, 'quarters')
  ok(F.daysFromCivil(1970, 1, 1) === 0 && F.civilFromDays(0).join('-') === '1970-1-1', 'day 0 is 1970-01-01')
  let round = true
  for (let n = -800000; n <= 800000; n += 997) {
    const [y, m, dd] = F.civilFromDays(n)
    if (F.daysFromCivil(y, m, dd) !== n) { round = false; break }
  }
  ok(round, 'civil ⇄ day number round-trips over ±2,190 years')
  ok(F.parseDate('2026-12-25T08:05')?.m === 485, 'a date with a time keeps its minute')
  ok(F.parseDate('2026-13-01') === null && F.parseDate('25/12/2026') === null && F.parseDate(42) === null,
    'only the format\'s own date shape parses')
  // today() and now() read the injected clock in the READER'S zone
  const late = new Date(2026, 11, 31, 23, 59)
  ok(F.isoOf(F.todayOf(late)) === '2026-12-31', 'today() at 23:59 on New Year\'s Eve local is still Dec 31, in every zone')
  const early = new Date(2027, 0, 1, 0, 1)
  ok(F.isoOf(F.todayOf(early)) === '2027-01-01', 'and at 00:01 it is Jan 1')
  ok(F.isoOf(F.nowOf(early)) === '2027-01-01T00:01', 'now() carries the local minute')
  // formatDate names are the CALENDAR day's, in any zone
  ok(F.formatDate(d('2026-12-25'), 'dddd', 'en') === 'Friday', 'Dec 25 2026 is a Friday, in every zone')
  ok(F.formatDate(d('2026-12-25'), 'MMMM', 'de') === 'Dezember', 'month names follow the reader\'s language')
  // the whole formula, end to end
  ok(val('dateBetween(prop("Due"), today(), "days")') === 4, 'Days left on Dec 21 23:30 local for a Dec 25 due date is 4')
}

// ---------------------------------------------------------------------------
section('one clock per paint')
// ---------------------------------------------------------------------------
{
  const a = F.renderClock()
  const b = F.renderClock()
  ok(a === b, 'two reads in one task get the SAME instant, so a table cannot show two rows a minute apart')
  await new Promise((r) => setTimeout(r, 5))
  ok(F.renderClock() !== a, 'the next task gets a fresh one')
}

// ---------------------------------------------------------------------------
section('views: rows, sort, filter, grouping')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const fields = (doc as { fields: FieldSpec[] }).fields
  const rows = F.withFormulas(viewRows(doc), fields, NOW)
  const by = (id: string) => rows.find((r) => r.page.id === id)!.values
  ok(by('i1').get('days-left') === 10 && by('i2').get('days-left') === 2 && by('i3').get('days-left') === -3,
    'each row carries its computed Days left')
  ok(by('i2').get('urgency') === 'Soon' && by('i3').get('late') === true && by('i1').get('check') === '2026-12-24',
    'text, checkbox and date results ride in the shape their field types hold (ISO for a date)')
  ok(viewRows(doc)[0].values.get('days-left') === undefined, 'the page\'s own values are untouched — a NEW map per row')
  const sorted = sortRows(doc, rows, [{ key: 'days-left' }]).map((r) => r.page.id)
  ok(sorted.join() === 'i3,i2,i1', `sort by Days left is NUMERIC, negatives first (${sorted})`)
  ok(sortRows(doc, rows, [{ key: 'days-left', dir: 'desc' }]).map((r) => r.page.id).join() === 'i1,i2,i3', 'and descending')
  ok(sortRows(doc, rows, [{ key: 'check' }]).map((r) => r.page.id).join() === 'i3,i2,i1', 'a date result sorts chronologically')
  ok(sortRows(doc, rows, [{ key: 'late', dir: 'desc' }])[0].page.id === 'i3', 'a checkbox result sorts ticked last ascending, first descending')

  // the filter: a formula clause goes in `computed`, and is read as part of where
  const f: Record<string, unknown> = {}
  storeClauses(f, [{ key: 'status', op: 'eq', v: 'todo' }, { key: 'days-left', op: 'lt', v: 5 }], doc)
  ok(JSON.stringify(f) === '{"where":[{"key":"status","op":"eq","v":"todo"}],"computed":[{"key":"days-left","op":"lt","v":5}]}',
    `storeClauses puts a formula's condition in "computed" (${JSON.stringify(f)})`)
  ok(clausesOf(f).length === 2 && filterCount(f) === 2, 'clausesOf reads both lists, and the Filter chip counts both')
  ok(unknownFilterKeys(f).length === 0, 'this build knows `computed`, so no banner')
  const pass = rows.filter((r) => passesFilter(doc, r.values, f, r.page)).map((r) => r.page.id)
  ok(pass.join() === 'i2', `status is Todo AND Days left < 5 → Fix login only (${pass})`)
  const anyF = { ...f, any: true }
  ok(rows.filter((r) => passesFilter(doc, r.values, anyF, r.page)).length === 3, '`any` ORs across both lists')
  storeClauses(anyF, clausesOf(anyF), doc)
  ok(!('where' in anyF) && (anyF as { computed?: unknown[] }).computed?.length === 2
    && rows.filter((r) => passesFilter(doc, r.values, anyF, r.page)).length === 3,
  'under `any` the whole list goes in `computed`: an older build shows every row, never fewer than was asked')
  storeClauses(f, [], doc)
  ok(JSON.stringify(f) === '{}', 'an emptied list is DELETED, both keys — byte-identical to a view nobody filtered')
  const g: Record<string, unknown> = { any: true }
  storeClauses(g, [{ key: 'late', op: 'eq', v: 'true' }], doc)
  ok(!('any' in g) && !('where' in g), '`any` over one condition is dropped')
  ok(clausePasses(doc, by('i3'), { key: 'late', op: 'eq', v: 'true' }) === true
    && clausePasses(doc, by('i1'), { key: 'late', op: 'eq', v: 'true' }) === false, '"Overdue is checked" reads the boolean result')
  ok(clausePasses(doc, by('i1'), { key: 'check', op: 'in', v: 'future' }, undefined, '2026-12-21') === true,
    'a date result answers the relative windows')
  ok(clausePasses(doc, by('i2'), { key: 'urgency', op: 'contains', v: 'soo' }) === true, 'a text result answers contains')
  ok(clauseSummary(doc, { key: 'days-left', op: 'lt', v: 5 }) === 'Days left is less than 5', 'the summary uses the number words')
  ok(clauseSummary(doc, { key: 'late', op: 'eq', v: 'true' }) === 'Overdue is checked', '…and the box words')
  ok(opsFor(F.valueField(fields, fields.find((x) => x.key === 'check'))?.vt).includes('in'), 'a date result is offered the window operator')

  ok(fieldTypeLabel('formula') === 'Formula' && FIELD_TYPES.includes('formula'), '"Formula" is a type "New property" offers')
  // formatDate's names in a table are the header's: the reader's language
  const named = [...fields, { key: 'mon', label: 'Month', vt: 'formula', formula: 'formatDate(Due, "MMMM")' } as FieldSpec]
  const monthIn = (l?: string) => F.withFormulas(viewRows(doc), named, NOW, l).find((r) => r.page.id === 'i1')!.values.get('mon')
  ok(monthIn('de') === new Intl.DateTimeFormat('de', { month: 'long', timeZone: 'UTC' }).format(new Date(`${valuesOf(doc.pages[1]).get('due')}T12:00Z`)),
    `a view row's month name follows the reader's language (${monthIn('de')})`)
  // the two other readers of a view: the burndown's count, and Page to slides
  const late = { computed: [{ key: 'days-left', op: 'lt', v: 100000 }] }
  const seen = Object.values(observe(doc, { filter: late } as never)?.n ?? {}).reduce((a, n) => a + n, 0)
  ok(seen === 3, `a chart scoped by a formula counts the rows the view shows (${seen})`)
  const deckDoc = fixture()
  deckDoc.pages[0].blocks = [{ id: 'dv', type: 'view', layout: 'board', groupBy: 'urgency', filter: late, html: 'Board' } as unknown as Block]
  const deck = JSON.stringify(pageToDeck(deckDoc, 'tracker').doc)
  ok(deck.includes('Fix login') && /(Soon|Later)/.test(deck), 'Page to slides fills the board filtered and grouped by formulas')
  const boardMd = toMarkdown(new Store(deckDoc as never) as never).split('# Ship the beta')[0]
  ok(/Fix login/.test(boardMd) && /(Soon|Later)/.test(boardMd) && !/Other/.test(boardMd), 'and Markdown names its columns')
  // which pages a formula is on
  const fx = F.compiledFormulas(fields)
  ok(F.appliesTo(fx.get('days-left'), valuesOf(doc.pages[1])) && !F.appliesTo(fx.get('days-left'), valuesOf(doc.pages[4])),
    'Days left is on pages that carry a Due, and not on a plain note')
  const noRefs = F.compiledFormulas([...fields, { key: 'stamp', label: 'Stamp', vt: 'formula', formula: 'today()' }]).get('stamp')
  ok(F.appliesTo(noRefs, valuesOf(doc.pages[1])) && !F.appliesTo(noRefs, valuesOf(doc.pages[4])),
    'a formula that reads no property is on every page WITH properties, and not on a plain note')
  const broken = F.compiledFormulas([...fields,
    { key: 'b1', label: 'B1', vt: 'formula', formula: 'Nope + Due' }, { key: 'b2', label: 'B2', vt: 'formula', formula: 'newerFn(prop("Due"))' },
    { key: 'b3', label: 'B3', vt: 'formula', formula: '{Gone} * 2' }] as FieldSpec[])
  const noDue = new Map<string, unknown>([['status', 'todo']])
  ok(['b1', 'b2'].every((k) => !broken.get(k)!.ok && F.appliesTo(broken.get(k), valuesOf(doc.pages[1])) && !F.appliesTo(broken.get(k), noDue)),
    'a broken formula shows its error where the properties it does name are — a newer build\'s function included')
  ok(F.appliesTo(broken.get('b3'), noDue) && !F.appliesTo(broken.get('b3'), new Map()),
    'one that names nothing known shows its error on every page with properties, never vanishing in silence')
  // a page with NO Due that carries a stale value for Days left (an older
  // build's text picker): the table shows what the formula computes (nothing),
  // never the stored "99"
  const stale = fixture()
  stale.pages.push({ id: 'i4', title: 'No date', blocks: [prop('i4', 'status', 'todo'),
    { id: 'i4-old', type: 'prop', key: 'days-left', value: '99', html: 'Days left: 99' } as Block] } as Page)
  const srow = F.withFormulas(viewRows(stale), fields, NOW).find((r) => r.page.id === 'i4')
  ok(!!srow && srow.values.get('days-left') === '',
    `a stale stored value is replaced by the computed one (none) in a view row (${srow?.values.get('days-left')})`)
}

// ---------------------------------------------------------------------------
section('the editor\'s helpers: completions and renames')
// ---------------------------------------------------------------------------
{
  const c1 = F.completionsAt('dateBetween(prop("Du', 20, FIELDS)
  ok(c1.items[0]?.label === 'Due' && c1.items[0].insert === 'Due")', 'inside prop("Du… it offers Due, closing the call')
  const c2 = F.completionsAt('{Days', 5, FIELDS)
  ok(c2.items[0]?.insert === 'Days left}', 'inside {Days… it offers Days left, closing the brace')
  const c3 = F.completionsAt('date', 4, FIELDS)
  ok(c3.items.map((i) => i.label).join() === 'dateAdd,dateSubtract,dateBetween', 'a word offers the functions it starts')
  const c4 = F.completionsAt('own', 3, FIELDS)
  ok(c4.items[0]?.insert === 'prop("Owner name")', 'a property whose name has a space is inserted as prop("…")')
  const c5 = F.completionsAt('Esti', 4, FIELDS)
  ok(c5.items[0]?.insert === 'Estimate', '…and a one-word one bare')
  const odd = [{ key: 'q', label: 'Size "L" }', vt: 'number' }] as FieldSpec[]
  for (const src of ['prop("Si', "prop('Si", 'prop(\u201cSi', 'Si']) {
    const c = F.completionsAt(src, src.length, odd)
    const done = src.slice(0, c.from) + (c.items[0]?.insert ?? '') + src.slice(c.to)
    ok(F.compileFormula(odd, done).ok, `completing ${src} with a quoted name gives a formula that computes: ${done}`)
  }
  ok(F.completionsAt('{Si', 3, odd).items.length === 0, 'a name holding a brace is not offered inside {…}')
  ok(F.completionsAt('concat("don\'t", Du', 18, FIELDS).items[0]?.label === 'Due', 'an apostrophe inside "…" opens no string')
  ok(F.completionsAt("'say Du", 7, FIELDS).items.length === 0 && F.completionsAt('"{Du', 4, FIELDS).items.length === 0,
    'nothing is offered inside single quotes, or for a brace inside a string')
  ok(F.compileFormula(odd, F.renameRefs('{Due} * 2', 'Due', 'Size "L" }')).ok, 'a rename to a name holding a brace leaves {…} for prop()')
  ok(F.completionsAt('"Due', 4, FIELDS).items.length === 0, 'nothing is offered inside a string')
  ok(F.completionsAt('x.lo', 4, FIELDS).items.map((i) => i.label).join() === 'lower', 'after a dot, only functions')
  ok(F.completionsAt('{Days', 5, FIELDS, 'days-left').items.length === 0, 'a formula is not offered to itself')
  ok(F.renameRefs('prop("Due") + {due} + Due + "Due" + x.Due() + Due(1)', 'Due', 'Due date')
    === 'prop("Due date") + {Due date} + prop("Due date") + "Due" + x.Due() + Due(1)',
  'a rename re-spells prop(), {} and bare references — never a string, a method or a function')
  ok(F.renameRefs('Due + 1', 'Due', 'Deadline') === 'Deadline + 1', 'a one-word new name stays bare')
  ok(F.renameRefs('"unclosed', 'Due', 'X') === '"unclosed', 'an expression that does not lex is left as it was')
}

// ---------------------------------------------------------------------------
section('the agent surface')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const set = planSetField(doc, 'i1', 'days-left', 5)
  ok(!set.ok && set.err === 'computed' && /computed/.test(set.detail ?? ''), `setField refuses a value for a formula (${set.ok ? 'ok' : set.err})`)
  const clr = planSetField(doc, 'i1', 'days-left', null)
  ok(!clr.ok && clr.err === 'computed', '…and refuses to "clear" one too: there is nothing stored')
  const ni = planNewIssue(doc, { title: 'X', 'days-left': 3 })
  ok(!ni.ok && ni.err === 'computed', 'newIssue refuses a formula key')
  ok(planSetField(doc, 'i1', 'due', '2027-01-01').ok, 'the properties a formula reads are set as ever')

  const codes = (d: SpacesDoc) => validateDoc(d).findings.map((x) => `${x.code}:${x.severity}`)
  ok(!codes(doc).some((c) => /formula/.test(c)), 'a document of good formulas validates clean of formula findings')
  const bad = fixture()
  const bf = (bad as { fields: FieldSpec[] }).fields
  bf.push({ key: 'oops', label: 'Oops', vt: 'formula', formula: 'Nope * 2' })
  bf.push({ key: 'a', label: 'A', vt: 'formula', formula: '{B}' }, { key: 'b', label: 'B', vt: 'formula', formula: '{A}' })
  bf.push({ key: 'none', label: 'None', vt: 'formula' } as FieldSpec)
  bad.pages[1].blocks.splice(0, 0, { id: 'old', type: 'prop', key: 'days-left', value: '', html: 'Days left: —' } as Block)
  const found = validateDoc(bad).findings
  const msg = (code: string) => found.filter((x) => x.code === code)
  ok(msg('bad-formula').some((x) => /Oops|oops/.test(x.message) && /no property called "Nope"/.test(x.message)),
    'validate reports a bad formula with the reason, in English')
  ok(msg('formula-cycle').length === 2, 'validate reports both formulas of a cycle')
  ok(msg('bad-formula').some((x) => /no `formula` string/.test(x.message)), 'and a formula with no expression')
  ok(msg('formula-has-value').length === 1 && msg('formula-has-value')[0].severity === 'info',
    'a value an older build stored for a formula is INFO: ignored, not wrong')
  ok(!found.some((x) => x.code === 'unknown-field-type'), 'this build does not call "formula" an unknown type')

  const rep = issuesReport(doc)
  const i2 = rep.find((r) => r.id === 'i2')!
  ok(typeof i2.fields['days-left'] === 'number' && i2.fields.urgency === 'Soon',
    'issues() carries each page\'s computed formulas in `fields`')
  const later = rep.filter((r) => r.fields.urgency === 'Later').map((r) => r.id).join()
  ok(issuesReport(doc, { where: { urgency: 'Later' } }).map((r) => r.id).join() === later
    && issuesReport(doc, { where: { urgency: 'Soon' } }).length + later.split(',').filter(Boolean).length === 3,
  'and `where` can ask about one')
}

// ---------------------------------------------------------------------------
section('Markdown: the computed value as text')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const md = toMarkdown(new Store(doc as never) as never)
  const block = md.split('# Fix login')[1]?.split('\n# ')[0] ?? ''
  ok(/\*\*Days left:\*\* -?\d+/.test(block), `the page exports **Days left:** and a number (${block.match(/\*\*Days left:\*\*[^\n]*/)?.[0]})`)
  ok(/\*\*Urgency:\*\* (Soon|Later)/.test(block) && /\*\*Next check:\*\* 2026-12-16/.test(block),
    'text as itself, a date as its ISO day')
  ok(/\*\*Overdue:\*\* (true|false)/.test(block), 'a checkbox result as true/false, frontmatter\'s words')
  const order = block.indexOf('**Estimate:**') < block.indexOf('**Days left:**') && block.indexOf('**Days left:**') < block.indexOf('Notes.')
  ok(order, 'after the page\'s own fields, before its body')
  ok(!/Days left/.test(md.split('# A note')[1] ?? ''), 'a plain note gets none')

  // A STALE VALUE an older build's text picker left for a formula is never
  // exported: the block's line carries what the formula computes, once
  const stale = fixture()
  stale.pages[2].blocks.splice(1, 0, { id: 'old', type: 'prop', key: 'days-left', value: '99', html: 'Days left: 99' } as Block)
  const sb = toMarkdown(new Store(stale as never) as never).split('# Fix login')[1]?.split('\n# ')[0] ?? ''
  ok(!/99/.test(sb) && (sb.match(/\*\*Days left:\*\*/g) ?? []).length === 1 && /\*\*Days left:\*\* -?\d+/.test(sb),
    `a stale stored value for a formula exports as the computed one, once (${sb.match(/\*\*Days left:\*\*[^\n]*/g)})`)
}

// ---------------------------------------------------------------------------
section('WHAT AN OLDER BUILD DOES (frozen from origin/claude/spaces-field-types @ 72a482c)')
// ---------------------------------------------------------------------------
//
// The functions a build that predates formulas runs over this document,
// copied as they stood — not re-derived — so this keeps proving the
// degradation after the live code moves on.
{
  const doc = fixture()
  const f0 = doc as { fields: FieldSpec[] }
  // fields.ts valuesOf @ 72a482c — prop blocks only
  const oldValuesOf = (page: Page) => {
    const out = new Map<string, unknown>()
    for (const b of page.blocks) {
      if (b.type !== 'prop') continue
      const key = (b as { key?: unknown }).key
      if (typeof key === 'string' && key) out.set(key, (b as { value?: unknown }).value)
    }
    return out
  }
  // render.ts table columns @ 72a482c: the fields the rows actually carry
  const oldRows = doc.pages.filter((p) => p.blocks.some((b) => b.type === 'prop' && (b as { key?: unknown }).key === 'status'))
    .map((page) => ({ page, values: oldValuesOf(page) }))
  const oldKeys = f0.fields.map((f) => f.key).filter((k) => oldRows.some((r) => r.values.has(k)))
  ok(!oldKeys.some((k) => ['days-left', 'urgency', 'late', 'check'].includes(k)),
    `its table draws NO formula column — no page carries a value (${oldKeys.join(', ')})`)
  // render.ts header strip @ 72a482c: prop blocks only
  ok(doc.pages.every((p) => !p.blocks.some((b) => b.type === 'prop' && ['days-left', 'urgency'].includes(String((b as { key?: unknown }).key)))),
    'its header strip draws no formula — there is no block to draw')
  // fields.ts FILTER_KEYS / unknownFilterKeys @ 72a482c
  const OLD_FILTER_KEYS = new Set(['is', 'open', 'where', 'any'])
  const oldUnknown = (f: unknown) => (f && typeof f === 'object' ? Object.keys(f).filter((k) => !OLD_FILTER_KEYS.has(k)) : [])
  // query.ts clausesOf @ 72a482c: `where` only
  const oldClauses = (filter: unknown) => {
    const raw = (filter as { where?: unknown })?.where
    return Array.isArray(raw) ? raw : []
  }
  const filter: Record<string, unknown> = {}
  storeClauses(filter, [{ key: 'status', op: 'eq', v: 'todo' }, { key: 'days-left', op: 'lt', v: 5 }], doc)
  ok(oldUnknown(filter).join() === 'computed', 'a filter on a formula is a key it does not know → its banner: "A filter here is newer than this build and was not applied."')
  ok(oldClauses(filter).length === 1 && oldClauses(filter)[0].key === 'status',
    'it applies the rest (Status is Todo) and skips the formula condition: it shows MORE rows, never fewer')
  // …which is exactly what `computed` is for: in `where`, the old engine would
  // evaluate `days-left < 5` against a value no page stores and hide every row
  const oldCmpLt = (value: unknown, want: number) =>
    value === undefined || value === null || value === '' ? false : String(value) < String(want)
  ok(oldRows.every((r) => !oldCmpLt(r.values.get('days-left'), 5)),
    'had it been in `where`, an older build would have hidden EVERY row — the reason it is not')
  // fields.ts rank @ 72a482c for a vt it does not know: an absent value is empty
  const oldRank = (v: unknown) => (v === undefined || v === null || v === '' ? { empty: true } : { s: String(v) })
  ok(oldRows.every((r) => oldRank(r.values.get('days-left')).empty), 'a sort by a formula ranks every row empty there → the page order, unchanged')
  // fields.ts fieldTypeLabel @ 72a482c: an unknown vt is "Text"
  const oldTypeLabel = (vt: string) => (['select', 'number', 'date', 'person', 'labels', 'checkbox', 'url', 'email', 'phone'].includes(vt) ? vt : 'Text')
  ok(oldTypeLabel('formula') === 'Text', '"Add a property" there lists Days left as a Text property')
  // …and if somebody adds it there, the block it writes is one this build reads
  const legacy = fixture()
  legacy.pages[1].blocks.splice(0, 0, { id: 'old', type: 'prop', key: 'days-left', value: 'typed', html: 'Days left: typed' } as Block)
  const lrows = F.withFormulas(viewRows(legacy), (legacy as { fields: FieldSpec[] }).fields, NOW)
  ok(lrows.find((r) => r.page.id === 'i1')!.values.get('days-left') === 10,
    'a value an older build typed into it is IGNORED here: the formula is computed (10), the block kept')

  // parse → serialize: model.ts is not changed by this feature, so this is the
  // older build's own parser — the schema entry survives byte for byte
  const parsed = parseDoc(JSON.stringify(doc))
  ok(parsed.ok && !('frozen' in parsed && parsed.frozen), 'a document with formulas parses, editable (not frozen)')
  const again = (parsed.ok ? parsed.doc : doc) as SpacesDoc
  const twice = parseDoc(JSON.stringify(again))
  const final = (twice.ok ? twice.doc : again) as SpacesDoc
  ok(JSON.stringify((final as { fields?: unknown }).fields) === JSON.stringify(f0.fields),
    'the schema — vt "formula" and its `formula` expression — round-trips byte for byte')
  ok(JSON.stringify(final.pages) === JSON.stringify(doc.pages), 'and no page gained or lost anything')
}

section('relations and rollups (#1326): refused by name, never read as empty')
{
  const fs = [...FIELDS, { key: 'proj', label: 'Project', vt: 'relation' }, { key: 'prog', label: 'Progress', vt: 'rollup', rollup: { rel: 'proj', fn: 'count' } }] as FieldSpec[]
  for (const name of ['Project', 'Progress']) {
    const e = F.compileFormula(fs, `empty(prop("${name}"))`).error
    ok(e?.code === 'unreadable' && e.name === name && F.errorEnglish(e).includes(name), `prop("${name}") says why it cannot be read (${e ? F.errorEnglish(e) : 'compiled'})`)
  }
  ok(!JSON.stringify(F.completionsAt('Pro', 3, fs)).includes('Project'), 'and neither is offered while typing')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
