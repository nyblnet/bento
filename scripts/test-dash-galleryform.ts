#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Gallery and form views — their saved settings and a form's Submit.
//
//   node scripts/test-dash-galleryform.ts
//
// docs/dash-unified.md "Views per table". WHAT THIS PROVES:
//   1. a gallery's settings (cover, card size, shown fields) and a form's
//      (title, description, fields in order, required, help) are ADDITIVE
//      fields on the view: they survive JSON and `writeViews`, unknown fields
//      ride along, and a malformed value in a file reads as the default;
//   2. a gallery or form view hides nothing in the grid (its fields are its own);
//   3. a cover is only an image the document carries, never a URL;
//   4. Submit is ONE `insertRows` patch carrying every value, coerced by the
//      GRID's own `coerceForColumn` (imported, not re-implemented here), and
//      its inverse (the undo) removes the row again;
//   5. a required field, and a column rule set to reject, refuse with the
//      grid editor's own words — every field at once — and a warn rule does
//      not refuse.

import { registerHooks } from 'node:module'

// grid.ts pulls its stylesheet in; a rig has no use for it
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { applyPatch, readCell } = await import('../dash/src/store.ts')
const { readViews, writeViews, galleryCards } = await import('../dash/src/views.ts')
const { applySheetProps, hiddenSet } = await import('../dash/src/rowcol.ts')
const { setActiveView } = await import('../dash/src/activeview.ts')
const { violationOf, columnRule } = await import('../dash/src/datavalid.ts')
const { coerceForColumn } = await import('../dash/src/grid.ts')
const GF = await import('../dash/src/galleryform.ts')
type TableSheet = import('../dash/src/model.ts').TableSheet
type TableView = import('../dash/src/model.ts').TableView
type Patch = import('../dash/src/store.ts').Patch

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const J = JSON.stringify

function people(): TableSheet {
  return {
    id: 'ppl', name: 'People', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [],
    columns: [
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'team', name: 'Team', type: 'text', validate: { kind: 'list', list: ['Red', 'Blue'], on: 'warn' } },
      { id: 'pay', name: 'Pay', type: 'money', unit: 'GBP' },
      { id: 'rate', name: 'Rate', type: 'percent' },
      { id: 'start', name: 'Start', type: 'date' },
      { id: 'ok', name: 'Active', type: 'bool' },
      { id: 'age', name: 'Age', type: 'number', validate: { kind: 'number', min: 18, max: 99, on: 'reject' } },
      { id: 'pic', name: 'Photo', type: 'text', kind: 'attachment' },
      { id: 'double', name: 'Double', type: 'money', formula: '[pay]*2' },
    ],
    data: {
      name: { enc: 'raw', v: ['Ada', 'Bo', 'Cy'] },
      team: { enc: 'dict', dict: ['Red', 'Blue'], idx: [0, 1, 0] },
      pay: { enc: 'raw', v: [100, 200, 300] },
      rate: { enc: 'raw', v: [0.1, 0.2, 0.3] },
      start: { enc: 'raw', v: ['2026-01-02', null, '2026-03-04'] },
      ok: { enc: 'raw', v: [true, false, true] },
      age: { enc: 'raw', v: [30, 40, 50] },
      pic: { enc: 'raw', v: [['img-ada'], null, null] },
      double: { enc: 'raw', v: [null, null, null] },
    },
  } as unknown as TableSheet
}
const rowsOf = (t: TableSheet) => t.rids.reduce((n, [, k]) => n + k, 0)

console.log('\ngallery settings are additive view fields')
{
  const t = people()
  ok(GF.defaultCover(t) === 'pic', 'a new gallery takes its cover from the first attachment column')
  const v: TableView = { id: 'g', name: 'Faces', kind: 'gallery', cover: 'pic', cardSize: 'large', hidden: ['rate'], future: { keep: 1 } }
  const p = writeViews(t, [v])
  applySheetProps(t, p as never)
  const back = readViews(JSON.parse(J(t)) as TableSheet)[0]
  ok(back.cover === 'pic' && back.cardSize === 'large' && J(back.hidden) === '["rate"]', 'cover, card size and shown fields survive a save')
  ok(J(back.future) === '{"keep":1}', 'an unknown field on the view rides along untouched')
  ok(GF.cardSize(back) === 'large' && GF.cardSize({ ...back, cardSize: 'huge' }) === 'medium' && GF.cardSize({ ...back, cardSize: 7 }) === 'medium',
    'card size reads large; a size this build does not know reads as medium')
  const cards = galleryCards(t, back, (c, r) => readCell(t.data[c], r))
  ok(cards.length === 3 && cards[0].title === 'Ada' && cards[0].cover === 'img-ada', `one card per row, titled by the primary field, cover key from the photo (${cards[0].title}, ${cards[0].cover})`)
  ok(!cards[0].fields.some((f) => f.name === 'Rate'), 'a field the gallery hides is not on its cards')
  setActiveView(t.id, 'g')
  ok(!hiddenSet(t).has('rate'), 'and a gallery hides nothing in the GRID (its fields are its own)')
  const f: TableView = { id: 'f', name: 'Join', kind: 'form', hidden: ['pay'] }
  applySheetProps(t, writeViews(t, [back, f]) as never)
  setActiveView(t.id, 'f')
  ok(!hiddenSet(t).has('pay'), 'nor does a form view')
  setActiveView(t.id, '')
}

console.log('\na cover is only an image the document carries')
{
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const assets = { a: png, svg: 'data:image/svg+xml;base64,PHN2Zz4=', web: 'https://example.com/x.png', js: 'javascript:alert(1)' }
  ok(GF.coverSrc(assets, 'a') === png, 'a base64 PNG in doc.assets is drawn')
  ok(GF.coverSrc(assets, 'svg') === null, 'an SVG is not (a document, not a picture)')
  ok(GF.coverSrc(assets, 'web') === null && GF.coverSrc(assets, 'js') === null, 'a URL is never fetched or followed')
  ok(GF.coverSrc(assets, 'gone') === null && GF.coverSrc(assets, '__proto__') === null && GF.coverSrc(assets, 'toString') === null,
    'a missing key, or one only the prototype has, is no cover')
  ok(GF.coverSrc(undefined, 'a') === null && GF.coverSrc(assets, undefined) === null, 'nor is anything without assets or a key')
}

console.log('\nform settings: fields, order, required, help, title')
{
  const t = people()
  let v: TableView = { id: 'f', name: 'Join us', kind: 'form' }
  let spec = GF.readForm(t, v)
  ok(spec.title === 'Join us' && spec.note === '', 'a new form is titled by its view and has no description')
  ok(J(spec.fields.map((f) => f.col.id)) === '["name","team","pay","rate","start","ok","age","pic"]',
    'it asks for every stored field, in table order — never a calculated one')
  v = GF.formEdit.move(t, v, 'age', -1)
  v = GF.formEdit.hide(t, v, 'pic')
  v = GF.formEdit.hide(t, v, 'rate')
  v = GF.formEdit.required(t, v, 'name', true)
  v = GF.formEdit.help(t, v, 'pay', '  Yearly, in pounds ')
  v = GF.formEdit.text(v, 'formTitle', 'Sign up')
  v = GF.formEdit.text(v, 'formNote', 'One per person.')
  v = GF.formEdit.show(t, v, 'rate')
  // through a save, as a file holds it
  applySheetProps(t, writeViews(t, [v]) as never)
  const back = readViews(JSON.parse(J(t)) as TableSheet)[0]
  spec = GF.readForm(t, back)
  ok(J(spec.fields.map((f) => f.col.id)) === '["name","team","pay","start","age","ok","rate"]',
    `reorder, remove and add back land in order (${spec.fields.map((f) => f.col.id).join(',')})`)
  ok(spec.fields[0].required && !spec.fields[1].required, 'Name is required, Team is not')
  ok(spec.fields[2].help === 'Yearly, in pounds', 'help text is kept, trimmed')
  ok(spec.title === 'Sign up' && spec.note === 'One per person.', 'title and description are kept')
  ok(J(spec.unused.map((c) => c.id)) === '["pic"]', 'the field left out is offered to add back')
  ok(J(back.formFields) === J([{ col: 'name', required: true }, { col: 'team' }, { col: 'pay', help: 'Yearly, in pounds' }, { col: 'start' }, { col: 'age' }, { col: 'ok' }, { col: 'rate' }]),
    `stored minimal and flat (${J(back.formFields)})`)
  ok(!('formTitle' in GF.formEdit.text(back, 'formTitle', '  ')), 'clearing the title drops the field, so the view name shows again')
  // a hostile or older file
  const junk = GF.readForm(t, { ...back, formFields: [null, 7, { col: 'nope' }, { col: 'double' }, { col: 'name', required: 'yes', help: 5 }, { col: 'name' }], formTitle: 9 } as TableView)
  ok(J(junk.fields.map((f) => [f.col.id, f.required, f.help])) === '[["name",false,""]]',
    'a malformed entry, an unknown or calculated column and a duplicate are skipped; a non-boolean required is not required')
  ok(junk.title === 'Join us', 'a title that is not text reads as the view name')
  ok(GF.formEdit.move(t, back, 'name', -1) === back && GF.formEdit.show(t, back, 'double') === back, 'moving past the top, or adding a calculated field, changes nothing')
}

console.log('\nSubmit appends ONE row, typed as the grid types it')
{
  const t = people()
  const v: TableView = { id: 'f', name: 'F', kind: 'form', formFields: [
    { col: 'name', required: true }, { col: 'team' }, { col: 'pay' }, { col: 'rate' }, { col: 'start' }, { col: 'ok' }, { col: 'age' },
  ] }
  const entries = { name: '  Dee ', team: 'Green', pay: '£1,234.50', rate: '15%', start: '2026-12-21', ok: 'true', age: '' }
  const r = GF.submitForm(t, v, entries, coerceForColumn)
  ok(r.ok, 'a valid form submits')
  if (r.ok) {
    const p = r.patch as Extract<Patch, { op: 'insertRows' }>
    ok(p.op === 'insertRows' && p.rids.length === 1 && J(p.at) === '[3]', 'one insertRows patch, at the end of the table')
    for (const [k, typed] of Object.entries(entries)) {
      const col = t.columns.find((c) => c.id === k)!
      const want = coerceForColumn(typed, col.type)
      const got = p.values?.[k]?.[0]
      ok(want === null ? got === undefined : got === want, `${k}: "${typed}" → ${J(got)} (the grid's coerceForColumn gives ${J(want)})`)
    }
    ok(p.values?.pay?.[0] === 1234.5 && p.values?.rate?.[0] === 0.15 && p.values?.ok?.[0] === true && p.values?.name?.[0] === 'Dee',
      'money, percent, a checkbox and trimmed text land as values')
    ok(p.values?.team?.[0] === 'Green', 'a warn-only list rule does not refuse (as in the grid)')
    const doc = { sheets: [t] } as never
    const inv = applyPatch(doc, p as never).inverse
    ok(rowsOf(t) === 4 && readCell(t.data.name, 3) === 'Dee' && readCell(t.data.pay, 3) === 1234.5 && readCell(t.data.start, 3) === '2026-12-21',
      'applied, the table has the row with its values')
    ok(readCell(t.data.age, 3) === null, 'a field left empty is empty')
    applyPatch(doc, inv)
    ok(rowsOf(t) === 3, 'its inverse (one ⌘Z) takes the row away again')
  }
}

console.log('\nrefusals: required, and a rule set to reject — every field at once')
{
  const t = people()
  const v: TableView = { id: 'f', name: 'F', kind: 'form', formFields: [{ col: 'name', required: true }, { col: 'ok', required: true }, { col: 'age' }, { col: 'pay' }] }
  const r = GF.submitForm(t, v, { name: '   ', ok: '', age: '12', pay: '5' }, coerceForColumn)
  ok(!r.ok, 'refused')
  if (!r.ok) {
    ok(r.errors.name === 'This field is required.', `an empty required field says so (${r.errors.name})`)
    ok(r.errors.ok === 'This field is required.', 'a required checkbox left clear is refused')
    const grid = violationOf(columnRule(t.columns.find((c) => c.id === 'age'))!, coerceForColumn('12', 'number'))
    ok(r.errors.age === grid && !!grid, `the reject rule refuses with the grid editor's words (${r.errors.age})`)
    ok(!('pay' in r.errors), 'a valid field is not marked')
  }
  ok(rowsOf(t) === 3, 'and nothing was written')
  const ok2 = GF.submitForm(t, v, { name: 'Eve', ok: 'true', age: '18' }, coerceForColumn)
  ok(ok2.ok, 'filled in properly, it submits')
  const packed = people()
  ;(packed.data as Record<string, unknown>).pay = { enc: 'pack', b64: '', n: 3 }
  const r3 = GF.submitForm(packed, v, { name: 'Eve', ok: 'true' }, coerceForColumn)
  ok(!r3.ok && !!r3.errors[''], 'a table with an archived (packed) column refuses with a message instead of throwing')
}

console.log('\nhow each field is asked for')
{
  const t = people()
  const k = (id: string) => GF.inputFor(t.columns.find((c) => c.id === id)!)
  ok(k('ok').kind === 'check' && k('start').kind === 'date', 'a checkbox for yes/no, a date picker for a date')
  const team = k('team')
  ok(team.kind === 'choice' && J(team.options) === '["Red","Blue"]', 'a list column is a choice of its list')
  const pay = k('pay')
  ok(pay.kind === 'text' && pay.numeric, 'a money column is a numeric text field (so £1,234 still reads)')
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
