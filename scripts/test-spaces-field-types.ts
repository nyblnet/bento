#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: the checkbox, url, email and phone field types, in node.
//
//   node scripts/test-spaces-field-types.ts
//
// WHAT THIS HOLDS (the browser half is test-spaces-field-types-browser.mjs):
//
//  · VALUES. What is checked; what is a url, an email address, a phone number;
//    what the picker and the agent verbs store for what was typed.
//  · HOSTILE ADDRESSES NEVER BECOME LINKS. `javascript:` in every spelling a
//    URL parser forgives, `data:`, `vbscript:`, `file:` — refused at entry and,
//    already in a file, rendered as text (`hrefOf` returns '').
//  · FILTERS, SORT, GROUPING. "is checked" is eq 'true' — no new operator —
//    and an absent box is unchecked everywhere: filter, `is`, sort, columns.
//  · THE READABLE FORM AND MARKDOWN. `**Reviewed:** true`, the url as text, and
//    both survive being read back by the importer as plain prose.
//  · THE AGENT SURFACE. validate() findings, setField / newIssue refusals,
//    issues() matching a box.
//  · WHAT AN OLDER BUILD DOES. Frozen copies of the functions an older build
//    runs over a field whose type it does not know — from origin/main @
//    2fffc69, the last commit before these types — held to the new code: the
//    readable form agrees (so its validate() stays quiet), its text picker
//    round-trips the value, its filter answers like this one, and a parse →
//    serialize keeps every schema entry and value byte for byte. The same was
//    measured once in a real browser on a build of 2fffc69 (the PR body).

import { register } from 'node:module'
// The Markdown exporter reaches store.ts, whose imports are extensionless, so
// this rig loads the app through the repo's transpiling hooks (the shipped
// build's own esbuild) rather than node's strip-only loader.
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
// …and a stylesheet import (about.ts pulls in the kernel dialog's CSS, which
// Vite inlines) loads as an empty module: there is nothing to style in node.
register('data:text/javascript,' + encodeURIComponent(
  "export async function load(u, c, n) { return u.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : n(u, c) }"))
import type { SpacesDoc, Page, Block } from '../spaces/src/model.ts'
import type { FieldSpec, IssueRow } from '../spaces/src/fields.ts'
const { parseDoc } = await import('../spaces/src/model.ts')
const { starterDoc } = await import('../spaces/src/starter.ts')
const {
  propHtml, sortRows, passesFilter, fieldByKey, fieldTypeLabel, FIELD_TYPES, viewRows,
} = await import('../spaces/src/fields.ts')
const {
  isChecked, checkWord, normalizeUrl, normalizeEmail, normalizePhone, coerceValue, hrefOf,
  chipText, columnsOf, columnIdOf, valueOfColumn, initialValue, inputTypeOf, isLinkType,
} = await import('../spaces/src/fieldkinds.ts')
const { opsFor, fieldOpLabel, clausePasses, clauseSummary } = await import('../spaces/src/query.ts')
const { validateDoc, planSetField, planNewIssue, issuesReport } = await import('../spaces/src/agent.ts')
const { toMarkdown } = await import('../spaces/src/about.ts')
const { workloadModel } = await import('../spaces/src/workload.ts')
const { parseNote } = await import('../spaces/src/markdown.ts')
const { pageToDeck } = await import('../spaces/src/todeck.ts')
const { Store } = await import('../spaces/src/store.ts')

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const section = (s: string) => console.log(`\n${s}\n`)

// ---------------------------------------------------------------------------
// the fixture
// ---------------------------------------------------------------------------

const FIELDS: FieldSpec[] = [
  { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
    { id: 'todo', label: 'Todo', group: 'unstarted' },
    { id: 'done', label: 'Done', group: 'done' }] },
  { key: 'reviewed', label: 'Reviewed', vt: 'checkbox' },
  { key: 'site', label: 'Website', vt: 'url' },
  { key: 'mail', label: 'Email', vt: 'email' },
  { key: 'tel', label: 'Phone', vt: 'phone' },
]
const F = (k: string) => FIELDS.find((f) => f.key === k)!

function prop(page: string, key: string, value: unknown): Block {
  return { id: `${page}-${key}`, type: 'prop', key, value, html: propHtml(F(key), value) } as Block
}
function issue(id: string, title: string, values: Record<string, unknown>): Page {
  return {
    id, title,
    blocks: [
      ...Object.entries(values).map(([k, v]) => prop(id, k, v)),
      { id: `${id}-p`, type: 'p', html: 'Notes.' } as Block,
    ],
  } as Page
}
function fixture(): SpacesDoc {
  const doc = starterDoc() as SpacesDoc
  ;(doc as { fields?: FieldSpec[] }).fields = JSON.parse(JSON.stringify(FIELDS))
  doc.pages = [
    { id: 'tracker', title: 'Tracker', blocks: [
      { id: 'vt', type: 'view', layout: 'table', html: 'Table' } as Block,
      { id: 'vb', type: 'view', groupBy: 'reviewed', html: 'Board' } as Block,
    ] } as Page,
    issue('i1', 'Ship the beta', { status: 'todo', reviewed: true, site: 'https://example.com/beta', mail: 'ana@example.com', tel: '+49 30 1234 567' }),
    issue('i2', 'Review the copy', { status: 'todo', reviewed: false, site: 'https://github.com/bento' }),
    issue('i3', 'Write the docs', { status: 'done' }),
  ]
  ;(doc as { home?: string }).home = 'tracker'
  return doc
}
const rowsOf = (doc: SpacesDoc): IssueRow[] => viewRows(doc)
const blocksOf = (doc: SpacesDoc, id: string): Block[] => doc.pages.find((p) => p.id === id)!.blocks as Block[]
const ids = (rows: IssueRow[]) => rows.map((r) => r.page.id).join(',')

// ---------------------------------------------------------------------------
section('the types themselves')
// ---------------------------------------------------------------------------
for (const vt of ['checkbox', 'url', 'email', 'phone'] as const) {
  ok(FIELD_TYPES.includes(vt), `FIELD_TYPES offers ${vt}`)
}
ok(fieldTypeLabel('checkbox') === 'Checkbox' && fieldTypeLabel('url') === 'URL'
  && fieldTypeLabel('email') === 'Email' && fieldTypeLabel('phone') === 'Phone', 'each has its own name in the picker')
ok(FIELD_TYPES.length === new Set(FIELD_TYPES).size, 'no type is offered twice')
ok(inputTypeOf('url') === 'url' && inputTypeOf('email') === 'email' && inputTypeOf('phone') === 'tel' && inputTypeOf('checkbox') === 'text',
  'the picker opens the right keyboard: url, email, tel')
ok(isLinkType('url') && isLinkType('email') && isLinkType('phone') && !isLinkType('text') && !isLinkType('checkbox'),
  'the three address types, and only those, are links')

// ---------------------------------------------------------------------------
section('a box: what is checked')
// ---------------------------------------------------------------------------
for (const v of [true, 'true', 'TRUE', ' yes ', '1', 1, 'x', 'on', 'checked']) {
  ok(isChecked(v), `${JSON.stringify(v)} is checked`)
}
for (const v of [false, undefined, null, '', 'false', 'no', '0', 0, 2, 'maybe', [], [true], {}]) {
  ok(!isChecked(v), `${JSON.stringify(v)} is not checked`)
}
ok(checkWord(true) === 'true' && checkWord(undefined) === 'false' && checkWord('false') === 'false', 'its readable word is true or false')
ok(initialValue(F('reviewed')) === false, 'a box a page has just been given starts as false, not as an empty string')
ok(initialValue({ key: 'x', label: 'X', vt: 'checkbox', def: 'true' }) === true, '…unless its field declares a ticked default')
ok(initialValue(F('site')) === '' && initialValue(F('status')) === 'todo', 'every other type starts as it always did (def, else empty)')

// ---------------------------------------------------------------------------
section('a url: accepted, and how it is stored')
// ---------------------------------------------------------------------------
const goodUrls: Array<[string, string]> = [
  ['https://example.com', 'https://example.com'],
  ['  https://example.com/a?b=1#c  ', 'https://example.com/a?b=1#c'],
  ['HTTP://EXAMPLE.COM', 'HTTP://EXAMPLE.COM'],
  ['mailto:ana@example.com', 'mailto:ana@example.com'],
  ['example.com/docs', 'https://example.com/docs'],
  ['www.example.co.uk', 'https://www.example.co.uk'],
  ['example.com:8080/x', 'https://example.com:8080/x'],
  ['localhost:3000', 'https://localhost:3000'],
  ['', ''],
]
for (const [raw, want] of goodUrls) {
  const got = normalizeUrl(raw)
  ok(got === want, `${JSON.stringify(raw)} → ${JSON.stringify(want)} (got ${JSON.stringify(got)})`)
}

section('a url: HOSTILE input is refused at entry and never becomes a link')
const hostile = [
  'javascript:alert(1)',
  ' javascript:alert(1)',
  '\tjavascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  'jav&#x09;ascript:alert(1)',
  '\u0001javascript:alert(1)',
  'javascript://example.com/%0Aalert(1)',
  'data:text/html,<script>alert(1)</script>',
  'DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  'vbscript:msgbox(1)',
  'file:///etc/passwd',
  'blob:https://example.com/x',
  'ftp://example.com',
  '//evil.example.com',
  'https://',
  'https://exa mple.com',
  'https://example.com/\u0000',
  'not a url',
  'alert(1)',
]
for (const raw of hostile) {
  ok(normalizeUrl(raw) === null, `refused at entry: ${JSON.stringify(raw)}`)
  ok(hrefOf(F('site'), raw) === '', `…and already in a file, opens nothing: ${JSON.stringify(raw)}`)
  const c = coerceValue(F('site'), raw)
  ok(!c.ok, `…and coerceValue refuses it (${JSON.stringify(raw)})`)
}
ok(hrefOf(F('site'), 'https://example.com/beta') === 'https://example.com/beta', 'a good url opens as itself')
ok(hrefOf(F('site'), 'mailto:ana@example.com') === 'mailto:ana@example.com', 'a mailto: url opens as itself')
ok(hrefOf(F('site'), 'example.com/docs') === 'https://example.com/docs',
  "a bare host an older build's text box stored still opens — as https, the same rule entry applies")
ok(hrefOf(F('site'), 42) === '' && hrefOf(F('site'), ['https://x.com']) === '' && hrefOf(undefined, 'https://x.com') === '',
  'a value that is not a string, or a value with no field, opens nothing')
ok(hrefOf(F('reviewed'), 'https://x.com') === '' && hrefOf(F('status'), 'https://x.com') === '',
  'a box or a select never becomes a link, whatever it holds')

// ---------------------------------------------------------------------------
section('an email address')
// ---------------------------------------------------------------------------
ok(normalizeEmail('ana@example.com') === 'ana@example.com', 'a plain address is kept')
ok(normalizeEmail(' mailto:Ana.B+tag@Example.co ') === 'Ana.B+tag@Example.co', 'a mailto: prefix and the spaces are dropped')
ok(normalizeEmail('') === '', 'empty clears')
for (const bad of ['ana', 'ana@', '@example.com', 'ana@example', 'a b@example.com', 'javascript:alert(1)@x.com',
  'ana@example.com?bcc=x@y.com', '"ana"@example.com', 'ana@example.com<script>', 'x@y.c']) {
  ok(normalizeEmail(bad) === null, `refused: ${JSON.stringify(bad)}`)
  ok(hrefOf(F('mail'), bad) === '', `…and opens nothing: ${JSON.stringify(bad)}`)
}
ok(hrefOf(F('mail'), 'ana@example.com') === 'mailto:ana@example.com', 'an address opens as mailto:')

// ---------------------------------------------------------------------------
section('an address that LOOKS like one place and opens another is refused')
// ---------------------------------------------------------------------------
// Invisible formatting characters: the link text is the stored value, so a
// right-to-left override (U+202E) or a zero-width space would let a value read
// as one address and open another. Refused at entry, and opens nothing from a
// file.
for (const raw of [
  'https://example.com/\u202Emoc.elgoog',
  'https://exa\u200Bmple.com',
  'https://example.com/\u2066x\u2069',
  'https://example.com/\u200Fpath',
  'https://example.com/\u00ADpay',
  'https://exam\uFEFFple.com',
  'https://example.com/\u0085x',
]) {
  ok(normalizeUrl(raw) === null, `url refused: ${JSON.stringify(raw)}`)
  ok(hrefOf(F('site'), raw) === '', `…and opens nothing from a file: ${JSON.stringify(raw)}`)
}
for (const raw of ['ana@exa\u202Emple.com', 'a\u200Bna@example.com', 'ana@example.com\u2066']) {
  ok(normalizeEmail(raw) === null, `email refused: ${JSON.stringify(raw)}`)
  ok(hrefOf(F('mail'), raw) === '', `…and opens nothing from a file: ${JSON.stringify(raw)}`)
}
ok(normalizeUrl('https://example.com/caf\u00e9') === 'https://example.com/caf\u00e9'
  && normalizeUrl('https://\u4f8b\u3048.jp/') === 'https://\u4f8b\u3048.jp/',
  'an address in another script is still an address (only INVISIBLE characters are refused)')

// ---------------------------------------------------------------------------
section('a phone number (permissive)')
// ---------------------------------------------------------------------------
for (const good of ['+49 30 1234 567', '(555) 010-2000', '555.010.2000', '+1-555-010-2000 ext 7', '030/1234567', '112', '0800 123 x 45']) {
  ok(normalizePhone(good) !== null, `accepted: ${JSON.stringify(good)}`)
}
for (const bad of ['call me', '12', 'javascript:1234567', 'data:1234567', '+49 30 <b>1</b>', '1'.repeat(41), 'tel:+4930']) {
  ok(normalizePhone(bad) === null, `refused: ${JSON.stringify(bad)}`)
  ok(hrefOf(F('tel'), bad) === '', `…and opens nothing: ${JSON.stringify(bad)}`)
}
ok(normalizePhone('  +49   30  1234 ') === '+49 30 1234', 'stored as typed, with its spaces tidied')
ok(hrefOf(F('tel'), '+49 30 1234 567') === 'tel:+49301234567', 'dialled as tel: and the digits')
ok(hrefOf(F('tel'), '(555) 010-2000') === 'tel:5550102000', 'no + where none was written')
ok(hrefOf(F('tel'), '+1-555-010-2000 ext 7') === 'tel:+15550102000;ext=7', 'an extension becomes ;ext=')

// ---------------------------------------------------------------------------
section('coerceValue: what the picker and the agent store')
// ---------------------------------------------------------------------------
const cv = (k: string, v: unknown) => coerceValue(F(k), v)
ok(JSON.stringify(cv('reviewed', true)) === '{"ok":true,"value":true}', 'a box takes true')
ok(JSON.stringify(cv('reviewed', ' False ')) === '{"ok":true,"value":false}', '…and the TEXT "false" as false')
ok(!cv('reviewed', 'yes').ok && !cv('reviewed', 1).ok && !cv('reviewed', '').ok, '…and refuses anything else (yes, 1, empty)')
ok(JSON.stringify(cv('site', 'example.com')) === '{"ok":true,"value":"https://example.com"}', 'a bare host is stored as https')
ok(JSON.stringify(cv('mail', 'mailto:a@b.co')) === '{"ok":true,"value":"a@b.co"}', 'an email is stored bare')
ok(!cv('tel', 'call me').ok, 'a phone needs digits')
ok(JSON.stringify(coerceValue(F('status'), 'whatever')) === '{"ok":true,"value":"whatever"}'
  && JSON.stringify(coerceValue({ vt: 'text' }, '  x ')) === '{"ok":true,"value":"  x "}',
  'every older type passes through untouched — this narrows nothing it does not own')

// ---------------------------------------------------------------------------
section('the readable form (html) — what Markdown, a grep and an older build see')
// ---------------------------------------------------------------------------
ok(propHtml(F('reviewed'), true) === 'Reviewed: true', 'a ticked box reads "Reviewed: true"')
ok(propHtml(F('reviewed'), false) === 'Reviewed: false', 'an unticked one "Reviewed: false"')
ok(propHtml(F('reviewed'), '') === 'Reviewed: false' && propHtml(F('reviewed'), undefined) === 'Reviewed: false',
  'an unset box reads false, never a dash: unticked is an answer')
ok(propHtml(F('site'), 'https://example.com/a?b=1&c=2') === 'Website: https://example.com/a?b=1&amp;c=2', 'a url is its own readable form, escaped')
ok(propHtml(F('site'), 'javascript:alert("<x>")') === 'Website: javascript:alert("&lt;x&gt;")', 'a hostile one is TEXT in the html — escaped, no markup')
ok(propHtml(F('mail'), '') === 'Email: —', 'an empty address is the dash every other type uses')

// ---------------------------------------------------------------------------
section('sorting')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const rows = rowsOf(doc)
  ok(ids(rows) === 'i1,i2,i3', 'the fixture: three issues in page order')
  ok(ids(sortRows(doc, rows, [{ key: 'reviewed' }])) === 'i2,i3,i1',
    'by a box, ascending: unticked first (false AND absent, in page order), then ticked')
  ok(ids(sortRows(doc, rows, [{ key: 'reviewed', dir: 'desc' }])) === 'i1,i2,i3',
    'descending: ticked first — an absent box is unticked, not a blank that sinks to the end')
  ok(ids(sortRows(doc, rows, [{ key: 'site' }])) === 'i1,i2,i3' && ids(sortRows(doc, rows, [{ key: 'site', dir: 'desc' }])) === 'i2,i1,i3',
    'by a url: as text, with the issue that has none last in both directions')
}

// ---------------------------------------------------------------------------
section('filtering')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const rows = rowsOf(doc)
  const where = (...where: unknown[]) => ids(rows.filter((r) => passesFilter(doc, r.values, { where }, r.page)))
  ok(opsFor('checkbox').join() === 'eq,ne', 'a box offers exactly two conditions')
  ok(fieldOpLabel('checkbox', 'eq') === 'is checked' && fieldOpLabel('checkbox', 'ne') === 'is not checked',
    '…called "is checked" and "is not checked"')
  for (const vt of ['url', 'email', 'phone']) {
    ok(opsFor(vt).join() === 'contains,notContains,empty,notEmpty', `${vt} offers contains / does not contain / is empty / is not empty`)
  }
  ok(fieldOpLabel('number', 'gt') === 'is more than' && fieldOpLabel('date', 'gt') === 'is after',
    'every older type keeps its words')
  ok(where({ key: 'reviewed', op: 'eq', v: 'true' }) === 'i1', '"is checked": the ticked issue')
  ok(where({ key: 'reviewed', op: 'ne', v: 'true' }) === 'i2,i3', '"is not checked": the unticked one AND the one with no box')
  ok(where({ key: 'reviewed', op: 'eq', v: 'false' }) === 'i2,i3', 'eq "false" (an agent may write it) is the same question')
  ok(where({ key: 'reviewed', op: 'empty' }) === '' && where({ key: 'reviewed', op: 'notEmpty' }) === 'i1,i2,i3',
    'a box is never empty — an absent one says false')
  ok(where({ key: 'site', op: 'contains', v: 'GITHUB' }) === 'i2', 'url contains, case-insensitive')
  ok(where({ key: 'site', op: 'notContains', v: 'github' }) === 'i1,i3', 'url does not contain')
  ok(where({ key: 'site', op: 'empty' }) === 'i3' && where({ key: 'mail', op: 'notEmpty' }) === 'i1', 'is empty / is not empty')
  ok(ids(rows.filter((r) => passesFilter(doc, r.values, { is: { reviewed: ['false'] } }, r.page))) === 'i2,i3',
    "`is: { reviewed: ['false'] }` (a board column's filter) includes the issue with no box")
  // the older build's text box can leave the STRING behind; it answers as the box it spells
  const legacy = fixture()
  ;(blocksOf(legacy, 'i2').find((b) => (b as { key?: string }).key === 'reviewed') as { value: unknown }).value = 'false'
  blocksOf(legacy, 'i3').unshift(prop('i3', 'reviewed', 'true'))
  const lrows = rowsOf(legacy)
  ok(ids(lrows.filter((r) => passesFilter(legacy, r.values, { where: [{ key: 'reviewed', op: 'eq', v: 'true' }] }, r.page))) === 'i1,i3',
    'a box holding the TEXT "true"/"false" filters as the boolean it spells')
  ok(clauseSummary(doc, { key: 'reviewed', op: 'eq', v: 'true' }) === 'Reviewed is checked', 'summary: "Reviewed is checked"')
  ok(clauseSummary(doc, { key: 'reviewed', op: 'ne', v: 'true' }) === 'Reviewed is not checked'
    && clauseSummary(doc, { key: 'reviewed', op: 'eq', v: 'false' }) === 'Reviewed is not checked', '…and "is not checked", however it is spelled')
  ok(clauseSummary(doc, { key: 'site', op: 'contains', v: 'github' }) === 'Website contains github', 'a url condition reads plainly')
  ok(clausePasses(doc, new Map(), { key: 'reviewed', op: 'eq', v: '' }) === undefined, 'a half-built box condition constrains nothing')
}

// ---------------------------------------------------------------------------
section('a board grouped by a box')
// ---------------------------------------------------------------------------
{
  const cols = columnsOf(F('reviewed'))!
  ok(cols.map((c) => `${c.id}:${c.label}`).join() === 'true:Checked,false:Unchecked', 'two columns, Checked then Unchecked, ids true/false')
  ok(columnsOf(F('status')) === F('status').options, "a select's columns are still exactly its options")
  ok(columnsOf(F('site')) === undefined, 'an address has no columns')
  ok(columnIdOf(F('reviewed'), undefined) === 'false' && columnIdOf(F('reviewed'), 'TRUE') === 'true', 'an absent box sits in Unchecked')
  ok(columnIdOf(F('status'), 'todo') === 'todo' && columnIdOf(F('status'), undefined) === '', 'a select sits where it always did')
  ok(valueOfColumn(F('reviewed'), 'true') === true && valueOfColumn(F('reviewed'), 'false') === false,
    'a card dropped in a column stores the BOOLEAN, never the string')
  ok(valueOfColumn(F('status'), 'done') === 'done', '…and a select still stores the option id')
}

// ---------------------------------------------------------------------------
section('a workload bucketed by a box')
// ---------------------------------------------------------------------------
// A workload inherits `groupBy` from the board it was cycled from, so a box it
// buckets by has the board's two columns: absent is unticked, never a third
// "Unassigned" bar, and the string an older build left reads as its boolean.
{
  const doc = fixture()
  ;(doc as { fields?: FieldSpec[] }).fields!.push({ key: 'pts', label: 'Points', vt: 'number' })
  const pts = (id: string, n: number) =>
    blocksOf(doc, id).unshift({ id: `${id}-pts`, type: 'prop', key: 'pts', value: n, html: `Points: ${n}` } as Block)
  pts('i1', 3); pts('i2', 5); pts('i3', 2)
  blocksOf(doc, 'i2').find((b) => (b as { key?: string }).key === 'reviewed')!.value = 'false'
  const m = workloadModel(doc, rowsOf(doc), 'reviewed', 'Unassigned', (n: number) => `${n} more`)
  const bars = m.bars.map((b) => `${b.id}:${b.label}:${b.total}`).sort().join(' ')
  ok(bars === 'false:Unchecked:7 true:Checked:3',
    `two bars, Checked and Unchecked, the absent box and the text "false" in Unchecked (${bars})`)
}

// ---------------------------------------------------------------------------
section('chips: a card, a gallery, an export row')
// ---------------------------------------------------------------------------
ok(chipText(F('reviewed'), true) === 'Reviewed' && chipText(F('reviewed'), false) === '' && chipText(F('reviewed'), undefined) === '',
  'a ticked box reads as its name; an unticked one adds nothing')
ok(chipText(F('site'), 'https://x.com') === 'https://x.com' && chipText(F('site'), '') === '', 'an address reads as itself')
ok(chipText(F('status'), 'todo', 'Todo') === 'Todo' && chipText({ key: 'l', label: 'L', vt: 'labels' }, ['a', 'b']) === 'a, b',
  'every older type reads exactly as it did')

// ---------------------------------------------------------------------------
section('Markdown: exported as frontmatter-style values, read back as text')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  blocksOf(doc, 'i3').unshift(prop('i3', 'site', 'javascript:alert(1)'))
  const md = toMarkdown(new Store(doc as never) as never)
  ok(md.includes('**Reviewed:** true'), 'a ticked box exports as **Reviewed:** true')
  ok(md.includes('**Reviewed:** false'), 'an unticked one as **Reviewed:** false')
  ok(md.includes('**Website:** https://example.com/beta'), 'a url exports as its plain text')
  ok(md.includes('**Email:** ana@example.com') && md.includes('**Phone:** +49 30 1234 567'), 'so do an email and a phone')
  ok(!/\]\(javascript:/i.test(md) && md.includes('**Website:** javascript:alert(1)'),
    'a hostile url exports as TEXT, never as a Markdown link')
  ok(/\/\/ {3}- Ship the beta — [^\n]*Reviewed/.test(md), "a board's export row names a ticked box")
  ok(!/\/\/ {3}- Review the copy — [^\n]*Reviewed/.test(md), '…and says nothing for an unticked one')
  const sec = md.split(/\n(?=# )/).find((s) => s.startsWith('# Ship the beta'))!
  const back = parseNote(sec.replace(/^# .+\n/, ''), 'Ship the beta')
  const text = back.blocks.map((b) => String(b.html ?? '')).join('\n')
  ok(/Reviewed:<\/strong> true/.test(text) && text.includes('https://example.com/beta'),
    'read back by the importer, the values survive as readable text')
  const hostileSec = md.split(/\n(?=# )/).find((s) => s.startsWith('# Write the docs'))!
  const hostileBack = parseNote(hostileSec.replace(/^# .+\n/, ''), 'Write the docs').blocks.map((b) => String(b.html ?? '')).join('\n')
  ok(!/href="javascript/i.test(hostileBack) && hostileBack.includes('javascript:alert(1)'),
    'and the hostile url comes back as text, not as a link')
}

// ---------------------------------------------------------------------------
section('a page sent to slides (todeck)')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const res = pageToDeck(doc, 'tracker') as unknown as { doc: { slides: Array<{ elements: Array<{ type: string; rows?: Array<{ cells: Array<{ html: string }> }> }> }> } }
  const cells = res.doc.slides.flatMap((s) => s.elements).flatMap((e) => e.rows ?? []).map((r) => r.cells.map((c) => c.html).join(' | '))
  ok(cells.some((c) => c.startsWith('Ship the beta | Checked')), `the board's slide groups the ticked issue under Checked (${cells.find((c) => c.startsWith('Ship'))})`)
  ok(cells.some((c) => c.startsWith('Write the docs | Unchecked')), '…and the issue with no box under Unchecked')
}

// ---------------------------------------------------------------------------
section('the agent surface')
// ---------------------------------------------------------------------------
{
  const clean = fixture()
  const codes = (d: SpacesDoc) => validateDoc(d).findings.map((f) => `${f.code}:${f.severity}`)
  const base = codes(clean)
  ok(!base.some((c) => /checkbox-not-boolean|field-not-a-link|unknown-field-type|prop-html-stale/.test(c)),
    `validate() is silent on a correct document with the new types (${base.join(', ') || 'no findings'})`)

  const legacy = fixture()
  blocksOf(legacy, 'i3').unshift(
    { id: 'i3-reviewed', type: 'prop', key: 'reviewed', value: 'false', html: 'Reviewed: false' } as Block)
  ok(codes(legacy).includes('checkbox-not-boolean:info'), 'a box holding the TEXT "false" (an older build\'s edit) is INFO')
  const wrong = fixture()
  blocksOf(wrong, 'i3').unshift(
    { id: 'i3-reviewed', type: 'prop', key: 'reviewed', value: 7, html: 'Reviewed: false' } as Block)
  ok(codes(wrong).includes('checkbox-not-boolean:warning'), 'a box holding a number is a WARNING')
  const hostileDoc = fixture()
  blocksOf(hostileDoc, 'i3').unshift(prop('i3', 'site', 'javascript:alert(1)'))
  const hf = validateDoc(hostileDoc).findings.find((f) => f.code === 'field-not-a-link')
  ok(hf?.severity === 'warning' && hf.block === 'i3-site' && hf.path === 'value', 'a javascript: url is a warning on its block: it opens nothing')
  const future = fixture()
  ;((future as { fields?: FieldSpec[] }).fields!).push({ key: 'stars', label: 'Stars', vt: 'rating' as never })
  ok(codes(future).includes('unknown-field-type:info'), "a NEWER build's type is info — kept, shown as text")

  const doc = fixture()
  const set = (page: string, key: string, v: unknown) => planSetField(doc, page, key, v)
  const r1 = set('i3', 'reviewed', true)
  ok(r1.ok && r1.value === true && r1.html === 'Reviewed: true' && r1.created, 'setField(box, true): written with its html, created in the header')
  ok(set('i3', 'reviewed', 'false').ok && (set('i3', 'reviewed', 'false') as { value?: unknown }).value === false, 'setField(box, "false") stores the boolean')
  const r2 = set('i3', 'reviewed', 'yes')
  ok(!r2.ok && r2.err === 'bad-value' && /true or false/.test(r2.detail ?? ''), 'setField(box, "yes") is REFUSED, saying what it takes')
  for (const raw of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x']) {
    const r = set('i3', 'site', raw)
    ok(!r.ok && r.err === 'bad-value', `setField(url, ${JSON.stringify(raw)}) is REFUSED`)
  }
  const r3 = set('i3', 'site', 'example.com/docs')
  ok(r3.ok && r3.value === 'https://example.com/docs' && r3.html === 'Website: https://example.com/docs', 'setField(url, a bare host) stores https')
  ok(!set('i3', 'mail', 'nope').ok && (set('i3', 'mail', 'mailto:a@b.co') as { value?: unknown }).value === 'a@b.co', 'setField(email) checks and strips mailto:')
  ok(!set('i3', 'tel', 'call me').ok && set('i3', 'tel', '+1 555 0100').ok, 'setField(phone) wants digits')
  ok(set('i3', 'site', null).ok, 'null still clears any field')
  // nothing was applied above (plans only) — the document is untouched
  ok(JSON.stringify(doc) === JSON.stringify(fixture()), 'planning wrote nothing')

  const ni = planNewIssue(doc, { title: 'X', reviewed: 'perhaps' })
  ok(!ni.ok && ni.err === 'bad-value', 'newIssue with a bad box value is refused')
  const ni2 = planNewIssue(doc, { title: 'X', reviewed: true, site: 'example.org' })
  ok(ni2.ok, 'newIssue with good values plans')
  if (ni2.ok) {
    ni2.apply()
    const page = doc.pages.find((p) => p.id === ni2.id)!
    const v = (k: string) => (page.blocks.find((b) => (b as { key?: string }).key === k) as { value?: unknown } | undefined)?.value
    ok(v('reviewed') === true && v('site') === 'https://example.org', '…and stores the coerced values')
  }

  const q = (where: Record<string, unknown>) => issuesReport(fixture(), { where }).map((r) => r.id).join(',')
  ok(q({ reviewed: true }) === 'i1', 'issues({ reviewed: true })')
  ok(q({ reviewed: false }) === 'i2,i3', 'issues({ reviewed: false }) includes the issue with no box')
}

// ---------------------------------------------------------------------------
section('WHAT AN OLDER BUILD DOES (frozen from origin/main @ 2fffc69)')
// ---------------------------------------------------------------------------
//
// These are the functions a build that predates the four types runs over a
// field whose `vt` it does not know, copied as they stood at 2fffc69 — not
// re-derived — so this section keeps proving the degradation after the live
// code moves on. Each is the TEXT branch, because that is where an unknown vt
// falls in every one of them.
{
  type OldF = { key: string; label: string; vt: string; options?: Array<{ id: string; label: string }> }
  // fields.ts propHtml @ 2fffc69
  const oldPropHtml = (f: OldF, value: unknown): string => {
    const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const label = typeof f?.label === 'string' && f.label ? f.label : String(f?.key ?? 'field')
    const shown =
      f.vt === 'select' ? (f.options?.find((o) => o.id === String(value))?.label ?? String(value ?? ''))
        : f.vt === 'labels' ? (Array.isArray(value) ? value.join(', ') : String(value ?? ''))
          : String(value ?? '')
    return `${esc(label)}: ${esc(shown) || '—'}`
  }
  // render.ts shownValue @ 2fffc69
  const oldShown = (f: OldF | undefined, value: unknown): string => {
    if (value === undefined || value === null || value === '') return '—'
    if (f?.vt === 'select') return f.options?.find((o) => o.id === String(value))?.label ?? String(value)
    if (f?.vt === 'labels') return Array.isArray(value) ? value.join(', ') : String(value)
    return String(value)
  }
  // editor.ts fieldPicker's text branch @ 2fffc69: input.value = String(cur ?? ''), Enter writes raw.trim()
  const oldPicker = (cur: unknown, typed?: string): { shows: string; writes: string } =>
    ({ shows: String(cur ?? ''), writes: (typed ?? String(cur ?? '')).trim() })
  // query.ts clausePasses eq/ne @ 2fffc69 (storedOf)
  const oldStored = (v: unknown): string[] =>
    Array.isArray(v) ? v.map(String) : (v === undefined || v === null || v === '') ? [] : [String(v)]
  const oldEq = (v: unknown, want: string) => oldStored(v).includes(want)

  const values: Array<[string, unknown]> = [
    ['reviewed', true], ['reviewed', false], ['site', 'https://example.com/beta'],
    ['mail', 'ana@example.com'], ['tel', '+49 30 1234 567'], ['site', 'javascript:alert("<x>")'],
  ]
  for (const [k, v] of values) {
    ok(oldPropHtml(F(k) as OldF, v) === propHtml(F(k), v),
      `readable form agrees across builds for ${k}=${JSON.stringify(v)} ("${propHtml(F(k), v)}") — so an older validate() reports no stale html`)
    ok(oldShown(F(k) as OldF, v) === (typeof v === 'boolean' ? String(v) : String(v)) && oldShown(F(k) as OldF, v) !== '—',
      `an older build SHOWS ${k}=${JSON.stringify(v)} as readable text ("${oldShown(F(k) as OldF, v)}")`)
  }
  const p1 = oldPicker(true)
  ok(p1.shows === 'true' && p1.writes === 'true' && isChecked(p1.writes),
    'its text picker opens a box at "true", and Enter writes the text "true" — which still reads as checked here')
  const p2 = oldPicker(true, 'false')
  ok(!isChecked(p2.writes) && coerceValue(F('reviewed'), p2.writes).ok,
    'typing "false" there unticks it here — the value an older build can leave is one this build reads correctly')
  const p3 = oldPicker('https://example.com/beta')
  ok(p3.writes === 'https://example.com/beta', 'an address opened and closed in its text picker comes back unchanged')
  for (const v of [true, false, undefined, 'true', 'false']) {
    const here = clausePasses(fixture(), new Map([['reviewed', v]]), { key: 'reviewed', op: 'eq', v: 'true' })
    ok(here === oldEq(v, 'true') || (v === 'true' && here === true),
      `"is checked" (eq 'true') answers the same in both builds for ${JSON.stringify(v)} (here ${here})`)
  }

  // parse → serialize: model.ts is unchanged by this feature, so this is the
  // older build's own parser — every schema entry and value survives verbatim
  const doc = fixture()
  const parsed = parseDoc(JSON.stringify(doc))
  ok(parsed.ok && !('frozen' in parsed && parsed.frozen), 'a document with the new types parses, editable (not frozen)')
  const again = (parsed.ok ? parsed.doc : doc) as SpacesDoc
  // …and survives a SAVE: serialized the way the shell writes it, parsed again
  const twice = parseDoc(JSON.stringify(again))
  const final = (twice.ok ? twice.doc : again) as SpacesDoc
  ok(JSON.stringify((final as { fields?: unknown }).fields) === JSON.stringify((doc as { fields?: unknown }).fields),
    'the schema round-trips byte for byte')
  const vals = (d: SpacesDoc) => JSON.stringify(d.pages.flatMap((pg) => pg.blocks.filter((b) => b.type === 'prop').map((b) => [b.id, (b as { value?: unknown }).value, b.html])))
  ok(vals(final) === vals(doc), 'every prop value (booleans included) and its html round-trip byte for byte')
  ok(fieldByKey(final, 'reviewed')?.vt === 'checkbox', 'the type word is kept')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
