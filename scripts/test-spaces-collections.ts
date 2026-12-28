#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: page types (collections), in node.
//
//   node scripts/test-spaces-collections.ts
//
// WHAT THIS HOLDS (the browser half is test-spaces-collections-browser.mjs):
//
//  · TYPE CRUD. `doc.types` is a map by id, read tolerantly (a malformed entry,
//    an entry named `__proto__` or `toString`, a type with no name are no
//    type); written with empties ABSENT; removed with its pages made ordinary
//    and the map key gone with the last type.
//  · FIELD SUBSETS. A type is an ordered subset of `doc.fields`, never a second
//    schema: unknown keys skipped and kept; the header plan orders the strip by
//    the type, lists the type's fields the page lacks, and puts every other
//    value behind "More properties".
//  · VALUES ARE NEVER DROPPED: setting, changing, clearing a type and removing
//    the type itself all leave every prop block byte-identical.
//  · VIEWS. `source: { type }` selects a type's pages (ANDed with the other
//    selectors, archived excluded), an unknown type selects nothing; a table of
//    a type has the type's fields as columns; an older build's
//    `unknownSourceKeys` is what reports the key.
//  · RELATIONS scoped to a type: the picker's targets, out-of-scope ids.
//  · MARKDOWN: `type: Task` in a note's front matter, beside a design; read
//    back to the type of that name; kept as front matter when the space has no
//    such type; the whole-space file says it as a line.
//  · THE AGENT SURFACE: putType/setType/removeType/types, newPage/newIssue of a
//    type (template, home page, seeded fields), outline and validate.
//  · WHAT AN OLDER BUILD DOES. parse → save → parse keeps `types` and
//    `page.type` (the spread a build that predates them runs); its sync — a
//    replica bound to the shape it shipped with — stores an incoming
//    `types.<id>` as a dotted key, which this build's parser folds back.
//  · COLLABORATION: two replicas defining two types both keep theirs; one
//    setting a page's type while another sets its status keeps both; `fields`
//    and `types` are now synced, and reach a reader copy.

import { register } from 'node:module'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
register('data:text/javascript,' + encodeURIComponent(
  "export async function load(u, c, n) { return u.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : n(u, c) }"))
import type { SpacesDoc, Page, Block } from '../spaces/src/model.ts'
import type { FieldSpec } from '../spaces/src/fields.ts'
const { parseDoc, uid } = await import('../spaces/src/model.ts')
const { viewRows, unknownSourceKeys, valuesOf, headerLength, keepFields } = await import('../spaces/src/fields.ts')
const {
  typesOf, typeById, typeByName, typeOfPage, typeFields, headerPlan, freeTypeId, cleanType, putType, removeType,
  setPageType, seedTypeFields, addFieldToPageType, typeColumns, withTypeFrontMatter, takeTypeLine, typeFindings,
  typeColor, newPageOfType, pagesOfType, homeOfType, keepUnknownFields,
} = await import('../spaces/src/collections.ts')
const { scopeOf, targetsOf, outOfScope } = await import('../spaces/src/relations.ts')
const {
  validateDoc, outlineDoc, planSetType, planPutType, planRemoveType, planNewTypedPage, planNewIssue, typesReport,
} = await import('../spaces/src/agent.ts')
const { parseNote, planImport } = await import('../spaces/src/markdown.ts')
const { toMarkdown } = await import('../spaces/src/about.ts')
const { Store } = await import('../spaces/src/store.ts')
const { SyncEngine, shape, SPACES_SHAPE } = await import('../spaces/src/sync/crdt.ts')
const { SPACES_FIELDS } = await import('../spaces/src/docclass.ts')
const { DOC_MAPS, foldDottedMapKeys } = await import('../spaces/src/docmaps.ts')
const { projectForCopy } = await import('../kernel/src/docfields.ts')

let checks = 0
let failures = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const section = (s: string) => console.log(`\n${s}`)
/** A map compared as a MAP: key order is not something the CRDT promises (typesOf sorts by name). */
const mapJson = (m: unknown): string => JSON.stringify(Object.entries((m ?? {}) as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : 1)))

const FIELDS: FieldSpec[] = [
  { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
    { id: 'todo', label: 'Todo', group: 'unstarted' }, { id: 'done', label: 'Done', group: 'done' }] },
  { key: 'due', label: 'Due', vt: 'date' },
  { key: 'author', label: 'Author', vt: 'text' },
  { key: 'rating', label: 'Rating', vt: 'number' },
  { key: 'read', label: 'Read', vt: 'checkbox' },
  { key: 'project', label: 'Project', vt: 'relation', to: { type: 'ty-project' } },
  { key: 'count', label: 'Tasks', vt: 'rollup', rollup: { rel: 'project', back: true, fn: 'count' } },
]
const P = (id: string, key: string, value: unknown, html: string): Block => ({ id, type: 'prop', key, value, html } as Block)

function fixture(): SpacesDoc {
  return parseDoc(JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'd-col', title: 'Collections',
    fields: FIELDS,
    types: {
      'ty-task': { name: 'Task', icon: 'todo', color: '#5B8DEF', fields: ['status', 'due', 'project', 'ghost-field'] },
      'ty-book': { name: 'Book', icon: 'book', fields: ['author', 'rating', 'read'], parent: 'library' },
      'ty-project': { name: 'Project', fields: ['status', 'count'] },
      'ty-noname': { icon: 'star' },
      __proto__x: 'not an object',
    },
    pages: [
      { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'hi' }] },
      { id: 'library', title: 'Library', blocks: [{ id: 'l1', type: 'p', html: '' }] },
      { id: 'b1', title: 'Dune', type: 'ty-book', parent: 'library', blocks: [
        P('b1-r', 'rating', 5, 'Rating: 5'), P('b1-a', 'author', 'Herbert', 'Author: Herbert'),
        P('b1-s', 'status', 'done', 'Status: Done'), { id: 'b1-p', type: 'p', html: 'A classic.' }] },
      { id: 'b2', title: 'Old book', type: 'ty-book', archived: true, blocks: [{ id: 'b2-p', type: 'p', html: '' }] },
      { id: 'pr1', title: 'Launch', type: 'ty-project', blocks: [P('pr1-s', 'status', 'todo', 'Status: Todo'), { id: 'pr1-p', type: 'p', html: '' }] },
      { id: 't1', title: 'Write copy', type: 'ty-task', blocks: [
        P('t1-s', 'status', 'todo', 'Status: Todo'), P('t1-p', 'project', ['pr1'], 'Project: [[Launch]]'), { id: 't1-b', type: 'p', html: '' }] },
      { id: 'n1', title: 'Untyped note', blocks: [P('n1-s', 'status', 'todo', 'Status: Todo'), { id: 'n1-b', type: 'p', html: '' }] },
      { id: 'x1', title: 'From the future', type: 'ty-gone', blocks: [{ id: 'x1-b', type: 'p', html: '' }] },
    ],
  })).doc as SpacesDoc
}
const pg = (d: SpacesDoc, id: string) => d.pages.find((p) => p.id === id)!
const blocksJson = (d: SpacesDoc) => JSON.stringify(d.pages.map((p) => p.blocks.filter((b) => b.type === 'prop')
  .map((b) => [b.id, (b as { key?: unknown }).key, (b as { value?: unknown }).value, b.html]).sort()))

// ---------------------------------------------------------------------------
section('type CRUD')
{
  const d = fixture()
  const all = typesOf(d)
  ok(all.map((t) => t.name).join(',') === 'Book,Project,Task', `types are read by name, nameless and malformed entries skipped (${all.map((t) => t.name)})`)
  ok(typeById(d, 'ty-task')?.name === 'Task' && !typeById(d, 'toString') && !typeById(d, '__proto__') && !typeById(d, 'constructor'),
    'typeById is own-key only: toString / __proto__ / constructor are no type')
  ok(typeByName(d, 'task')?.id === 'ty-task' && typeByName(d, ' BOOK ')?.id === 'ty-book' && typeByName(d, 'ty-project')?.id === 'ty-project',
    'typeByName matches a name in any case, or an id')
  ok(!typeByName(d, 'Nope') && !typeByName(d, 42 as never), 'and nothing else')
  ok(typeOfPage(d, pg(d, 'b1'))?.id === 'ty-book' && !typeOfPage(d, pg(d, 'n1')) && !typeOfPage(d, pg(d, 'x1')),
    'typeOfPage: the type, undefined untyped, undefined for a type that is gone')
  ok(freeTypeId(d, 'Task') === 'ty-task-2' && freeTypeId(d, 'Meeting notes') === 'ty-meeting-notes' && freeTypeId(d, '会议') === 'ty-type',
    'freeTypeId derives from the name and suffixes until free')
  ok(typeColor({ color: '#5B8DEF' }) === '#5B8DEF' && !typeColor({ color: 'red;background:url(x)' }) && !typeColor({ color: '#fff' }),
    'typeColor admits #rrggbb only')
  const c = cleanType({ name: '  Meeting ', icon: '', color: 'nope', fields: [], template: '', parent: undefined, id: 'x' } as never)
  ok(JSON.stringify(c) === '{"name":"Meeting"}', `cleanType stores only what means something (${JSON.stringify(c)})`)
  const c2 = cleanType({ name: 'M', fields: ['a', 'a', 'b'], keep: 1 } as never)
  ok(JSON.stringify(c2.fields) === '["a","b"]' && (c2 as { keep?: unknown }).keep === 1, 'dedups fields and keeps a key a later build added')

  const before = clone(d.types)
  putType(d, 'ty-meeting', { name: 'Meeting', fields: ['due'] })
  ok(typeById(d, 'ty-meeting')?.fields?.join() === 'due' && d.types !== before, 'putType adds an entry (a fresh map object, for the per-key diff)')
  ok(JSON.stringify(d.types!['ty-task']) === JSON.stringify(before!['ty-task']), 'and leaves every other entry alone')

  const beforeVals = blocksJson(d)
  const n = removeType(d, 'ty-book')
  ok(n === 2 && !typeById(d, 'ty-book') && pg(d, 'b1').type === undefined && !('type' in pg(d, 'b2')),
    `removeType makes its pages ordinary — the key deleted, not emptied (${n})`)
  ok(blocksJson(d) === beforeVals, 'every value on them is untouched')
  ok(removeType(d, 'ty-nope') === 0, 'removing a type that is not there is a no-op')
  const e = fixture()
  for (const t of Object.keys(e.types!)) removeType(e, t)
  ok(!('types' in e), 'the map key goes with the last type')
}

// ---------------------------------------------------------------------------
section('field subsets and the header plan')
{
  const d = fixture()
  ok(typeFields(d, typeById(d, 'ty-task')).map((f) => f.key).join() === 'status,due,project',
    'typeFields: the type\'s fields in its order, an undeclared key skipped')
  ok(JSON.stringify(d.types!['ty-task'].fields) === '["status","due","project","ghost-field"]', '…and kept in the file')
  const plan = headerPlan(d, pg(d, 'b1'))!
  ok(plan.order.join() === 'b1-a,b1-r,b1-s', `the strip is in the TYPE's order, extras after (${plan.order})`)
  ok([...plan.more].join() === 'b1-s', 'a value the type does not list waits behind More properties')
  ok(plan.missing.map((f) => f.key).join() === 'read', 'a field the type lists and the page lacks is reported missing')
  ok(headerPlan(d, pg(d, 'n1')) === null && headerPlan(d, pg(d, 'x1')) === null, 'an untyped page — or one of a type that is gone — has no plan')
  const pplan = headerPlan(d, pg(d, 'pr1'))!
  ok(pplan.missing.length === 0, 'a rollup is never "missing": it stores nothing')
}

// ---------------------------------------------------------------------------
section('setting a type never drops a value')
{
  const d = fixture()
  const n1 = pg(d, 'n1')
  const before = clone(n1.blocks.filter((b) => b.type === 'prop'))
  const added = setPageType(d, n1, 'ty-book', () => uid('b'))
  ok(n1.type === 'ty-book' && added.length === 3, `the page takes the type, and a value block per field it lacked (${added.length})`)
  ok(valuesOf(n1).get('author') === '' && valuesOf(n1).get('read') === false, 'seeded with each field\'s starting value')
  ok(before.every((b) => JSON.stringify(n1.blocks.find((x) => x.id === b.id)) === JSON.stringify(b)), 'the value it had is byte-identical')
  ok(headerLength(n1) === 4 && n1.blocks[4].type === 'p', 'the seeds join the header, before the body')
  const again = setPageType(d, n1, 'ty-book', () => uid('b'))
  ok(again.length === 0, 'setting it again adds nothing')
  setPageType(d, n1, 'ty-task', () => uid('b'))
  ok(valuesOf(n1).has('author') && valuesOf(n1).has('due'), 'changing type keeps the old type\'s values and adds the new one\'s')
  const all = clone(n1.blocks)
  setPageType(d, n1, undefined, () => uid('b'))
  ok(!('type' in n1) && JSON.stringify(n1.blocks) === JSON.stringify(all), 'clearing deletes the key and touches no block')
  ok(setPageType(d, n1, 'ty-none', () => uid('b')).length === 0 && !('type' in n1), 'a type that does not exist is not set')

  const t1 = pg(d, 't1')
  ok(addFieldToPageType(d, t1, 'rating') && typeById(d, 'ty-task')!.fields!.at(-1) === 'rating',
    'a property added on a typed page joins its type, at the end')
  ok(!addFieldToPageType(d, t1, 'rating') && !addFieldToPageType(d, pg(d, 'home'), 'rating'), '…once, and never on an untyped page')
  const seeded = seedTypeFields(d, pg(d, 'home'), typeById(d, 'ty-project')!, () => uid('b'))
  ok(seeded.length === 1, 'seedTypeFields skips a rollup (nothing to store)')
}

// ---------------------------------------------------------------------------
section('views: pages of a type')
{
  const d = fixture()
  const ids = (src: unknown) => viewRows(d, src).map((r) => r.page.id).join()
  ok(ids({ type: 'ty-book' }) === 'b1', `source {type} selects the type's pages, archived ones out (${ids({ type: 'ty-book' })})`)
  ok(ids({ type: 'ty-task' }) === 't1' && ids({ type: 'ty-gone' }) === 'x1', 'compared as stored — a type that is gone still names its pages')
  ok(ids({ type: 'ty-nope' }) === '', 'a type nothing carries selects nothing, never everything')
  ok(ids({ type: 'ty-book', under: 'library' }) === 'b1' && ids({ type: 'ty-task', under: 'library' }) === '', 'ANDed with the other selectors')
  ok(ids({ type: 'ty-book', has: 'status' }) === 'b1' && ids({ type: 'ty-project', has: 'author' }) === '', '…has included')
  ok(unknownSourceKeys({ type: 'x' }).length === 0 && unknownSourceKeys({ type: 'x', future: 1 }).join() === 'future',
    'type is a known source key; a newer one still is not')
  ok(ids(undefined) === 'b1,pr1,t1,n1', 'no source still means every issue — unchanged')
  const cols = typeColumns(d, 'ty-book', ['status', 'author'])
  ok(cols.join() === 'author,rating,read,status', `a table of a type: its fields first, in its order, then what rows carry (${cols})`)
  ok(typeColumns(d, 'ty-nope', ['status']).join() === 'status', 'an unknown type leaves the carried columns')
  // what a build that predates `type` evaluated: it knew has/under/tag only, so the
  // source has none of them and it falls back to the backlog — and says so
  const oldUnknown = (src: Record<string, unknown>) => Object.keys(src).filter((k) => k !== 'has' && k !== 'under' && k !== 'tag')
  ok(oldUnknown({ type: 'ty-book' }).join() === 'type', 'an older build reports the type source as one it does not understand (its banner), not silently')
}

// ---------------------------------------------------------------------------
section('relations scoped to a type')
{
  const d = fixture()
  const rel = FIELDS.find((f) => f.key === 'project')!
  ok(JSON.stringify(scopeOf(rel)) === '{"type":"ty-project"}', 'scopeOf keeps a type selector')
  ok(targetsOf(d, rel).map((p) => p.id).join() === 'pr1', 'the picker offers only pages of the type')
  ok(outOfScope(d, rel, ['pr1', 't1', 'gone']).join() === 't1', 'a page of another type is out of scope (a gone id is dangling, not out of scope)')
  const v = validateDoc(d)
  ok(!v.findings.some((f) => f.code === 'relation-out-of-scope'), 'the fixture\'s own relation is in scope')
}

// ---------------------------------------------------------------------------
section('Markdown: type in the front matter')
{
  ok(withTypeFrontMatter([], 'Task').join('\n') === '---\ntype: Task\n---\n', 'a fence of its own')
  ok(withTypeFrontMatter(['---', 'design: ledger', '---', ''], 'Book').join('\n') === '---\ntype: Book\ndesign: ledger\n---\n', 'merged into a design\'s fence')
  ok(withTypeFrontMatter([], 'yes').join('\n').includes('type: "yes"') && withTypeFrontMatter([], 'A: b').join('\n').includes('type: "A: b"'),
    'a name YAML would misread is quoted')
  ok(withTypeFrontMatter(['---', 'x', '---', ''], undefined).length === 4, 'no type, nothing added')
  ok(takeTypeLine('tags: [a]\ntype: Task\n').name === 'Task' && takeTypeLine('tags: [a]\ntype: Task\n').rest === 'tags: [a]\n', 'takeTypeLine reads and removes the line')
  ok(takeTypeLine('type: "A: b"').name === 'A: b' && takeTypeLine("type: 'It''s'").name === "It's" && takeTypeLine('type: Book # note').name === 'Book', 'quoted names and comments')
  ok(takeTypeLine('type: [a, b]').name === undefined && takeTypeLine('type:').name === undefined, 'a list or nothing is no type name')

  const n1 = parseNote('---\ntype: Book\n---\n# Dune\n\nA classic.', 'f')
  ok(n1.type === 'Book' && n1.frontmatter === undefined, 'front matter of only a type is consumed into note.type')
  const n2 = parseNote('---\ntype: Book\ntags: [scifi]\n---\nBody', 'f')
  ok(n2.type === 'Book' && n2.frontmatter === 'type: Book\ntags: [scifi]', 'with other keys it is kept verbatim, and the type still read')
  const n3 = parseNote('---\ntype: Book\ndesign: ledger\n---\nBody', 'f')
  ok(n3.type === 'Book' && n3.design === 'ledger' && n3.frontmatter === undefined, 'type beside a design: both ours, consumed')

  const d = fixture()
  const plan = planImport([
    { path: 'v/Dune.md', text: '---\ntype: book\n---\nA classic.' },
    { path: 'v/Meet.md', text: '---\ntype: Meeting\n---\nNotes.' },
    { path: 'v/Tagged.md', text: '---\ntype: Task\ntags: [x]\n---\nBody' },
  ], { rootTitle: 'Imported', typeOf: (name) => typeByName(d, name)?.id })
  const by = (title: string) => plan.pages.find((p) => p.title === title)!
  ok(by('Dune').type === 'ty-book' && !by('Dune').blocks.some((b) => (b as { frontmatter?: unknown }).frontmatter),
    'import maps type: to the type of that name (any case), with nothing left behind')
  ok(by('Meet').type === undefined && by('Meet').blocks.some((b) => b.html === 'type: Meeting'),
    'a type this space does not have is kept as front matter, never dropped')
  ok(by('Tagged').type === 'ty-task' && by('Tagged').blocks.some((b) => String(b.html).includes('tags: [x]')),
    'kept front matter still gives the page its type')
  const quoted = planImport([{ path: 'Q.md', text: '---\ntype: "A: b" # mine\n---\nx' }], { rootTitle: 'I', typeOf: () => undefined })
  ok(quoted.pages.some((p) => p.blocks.some((b) => b.html === 'type: &quot;A: b&quot; # mine')),
    `a type this space lacks is kept as the line it came as, quotes and comment included (${JSON.stringify(quoted.pages.flatMap((p) => p.blocks.map((b) => b.html)))})`)
  const plan2 = planImport([{ path: 'D.md', text: '---\ntype: Book\n---\nx' }], { rootTitle: 'I' })
  ok(plan2.pages[0].type === undefined && plan2.pages[0].blocks.some((b) => b.html === 'type: Book'), 'with no resolver, kept as front matter')

  const s = new Store(d as never)
  const one = toMarkdown(s as never, { page: 'b1' })
  ok(one.startsWith('---\ntype: Book\n---\n'), `one page exports its type as front matter (${JSON.stringify(one.slice(0, 30))})`)
  const back = parseNote(one, 'Dune')
  ok(back.type === 'Book' && back.frontmatter === undefined, 'and it reads back as that type')
  const whole = toMarkdown(s as never)
  ok(whole.includes('# Dune\n\n**Page type:** Book') && !whole.startsWith('---\ntype'), 'the whole-space file says it as a line under each typed page')
  ok(!toMarkdown(s as never, { page: 'n1' }).startsWith('---'), 'an untyped page writes no front matter')
  // a view of a type exports the TYPE's pages — the screen's source, not the backlog
  const d2 = fixture()
  d2.pages.push({ id: 'ov', title: 'Books', blocks: [{ id: 'ovv', type: 'view', layout: 'table', html: 'Books', source: { type: 'ty-book' } } as Block] })
  const md2 = toMarkdown(new Store(d2 as never) as never, { page: 'ov' })
  ok(md2.includes('//   - Dune') && !md2.includes('Write copy'), 'a view of a type exports that type\'s pages')
}

// ---------------------------------------------------------------------------
section('the agent surface')
{
  const d = fixture()
  const r = planPutType(d, { name: 'Meeting', fields: ['due', 'status'], icon: 'calendar', color: '#2FA37C' })
  ok(r.ok && r.id === 'ty-meeting' && r.created, 'putType mints an id from the name')
  if (r.ok) r.apply()
  ok(typeById(d, 'ty-meeting')?.fields?.join() === 'due,status', 'and stores the fields in order')
  const bad = planPutType(d, { name: 'X', fields: ['nope'] })
  ok(!bad.ok && bad.err === 'no-such-field', 'an unknown field key is refused, as newIssue refuses one')
  ok(!planPutType(d, { name: '' }).ok && !planPutType(d, { name: 'X', color: 'red' }).ok && !planPutType(d, { name: 'X', parent: 'nope' }).ok,
    'no name, a non-hex colour or a parent that is no page: refused')
  ok(!planPutType(d, { id: '__proto__', name: 'X' }).ok, 'a reserved id is refused')
  const twice = planPutType(d, { name: 'BOOK', fields: ['due'] })
  ok(!twice.ok && twice.err === 'name-taken' && String(twice.detail).includes('ty-book'), 'a second type of the same name (any case) is refused, naming the first')
  ok(!planPutType(d, { id: 'ty-task', name: 'Book' }).ok && planPutType(d, { id: 'ty-book', name: 'book' }).ok,
    'renaming one type onto another is refused; a type may keep or re-case its own name')
  const re = planPutType(d, { id: 'ty-meeting', name: 'Meeting', fields: ['due'] })
  ok(re.ok && !re.created, 'redefining by id')

  const st = planSetType(d, 'n1', 'Book')
  ok(st.ok && st.type === 'ty-book' && st.added.length === 3, 'setType by name, naming the blocks it adds')
  if (st.ok) st.apply()
  ok(pg(d, 'n1').type === 'ty-book' && st.ok && st.added.every((id) => pg(d, 'n1').blocks.some((b) => b.id === id)),
    'apply adds exactly the blocks the result named')
  ok(!planSetType(d, 'n1', 'Nope').ok && !planSetType(d, 'nope', 'Book').ok, 'an unknown type or page is refused')
  const cl = planSetType(d, 'n1', null)
  if (cl.ok) cl.apply()
  ok(cl.ok && !('type' in pg(d, 'n1')), 'setType(page, null) clears it')

  const np = planNewTypedPage(d, 'Foundation', undefined, 'book')
  ok(np.ok, 'newPage of a type')
  if (np.ok) np.apply()
  const made = np.ok ? pg(d, np.id) : undefined
  ok(made?.type === 'ty-book' && made.parent === 'library' && made.icon === 'book', 'it is of the type, in the type\'s home page, wearing its icon')
  ok(made && ['author', 'rating', 'read'].every((k) => valuesOf(made).has(k)) && made.blocks.at(-1)?.type === 'p', 'with every field seeded and a paragraph to write in')
  const np2 = planNewTypedPage(d, 'Elsewhere', 'home', 'Book')
  ok(np2.ok && (np2.apply(), pg(d, np2.id).parent === 'home'), 'a named parent wins over the type\'s home')

  // an ARCHIVED home is no home: the page would arrive where nobody can see it
  pg(d, 'library').archived = true
  const np3 = planNewTypedPage(d, 'Visible', undefined, 'Book')
  ok(np3.ok && (np3.apply(), pg(d, np3.id).parent === undefined) && typeById(d, 'ty-book')?.parent === 'library',
    'with its home archived a new page goes to the top, and the type keeps naming the home')
  delete pg(d, 'library').archived
  if (np3.ok) d.pages = d.pages.filter((p) => p.id !== np3.id)
  ok(homeOfType(d, typeById(d, 'ty-book')!) === 'library', '…which is a home again once unarchived')
  ok(keepUnknownFields(d, ['status', 'ghost-field', 'due'], ['due']).join() === 'due,ghost-field',
    'the manager\'s form keeps a listed key the schema does not declare, and drops the one unticked')

  // a type with a template: the template's body, then the type's fields
  ;(d as { templates?: unknown }).templates = [{ id: 'tpl-m', name: 'Meeting', title: 'Meeting {{date:iso}}', blocks: [
    { id: 'x', type: 'h2', html: 'Agenda' }, { id: 'y', type: 'bullet', html: '' }] }]
  putType(d, 'ty-meeting', { name: 'Meeting', fields: ['due'], template: 'tpl-m' })
  const ty = typeById(d, 'ty-meeting')!
  const mp = newPageOfType(d, ty, { tokens: { date: '2026-12-21' } })
  ok(mp.title === 'Meeting 2026-12-21' && mp.blocks.some((b) => b.type === 'h2' && b.html === 'Agenda'), `the type's template gives the page its title and body (${mp.title})`)
  ok(mp.blocks[0].type === 'prop' && (mp.blocks[0] as { key?: unknown }).key === 'due', 'and the type\'s fields lead it')
  // an icon out of a file that is not a string never becomes a page icon
  ;(d.types as Record<string, unknown>)['ty-odd'] = { name: 'Odd', icon: 5 }
  ok(newPageOfType(d, typeById(d, 'ty-odd')!).icon === undefined, 'a type whose icon is not a string gives its pages none')
  removeType(d, 'ty-odd')

  const ni = planNewIssue(d, { title: 'Bug', type: 'Task', due: '2026-12-31' })
  ok(ni.ok, `newIssue with a type (${ni.ok ? '' : ni.err})`)
  if (ni.ok) ni.apply()
  const iss = ni.ok ? pg(d, ni.id) : undefined
  ok(iss?.type === 'ty-task' && valuesOf(iss!).get('due') === '2026-12-31' && valuesOf(iss!).has('status') && valuesOf(iss!).has('project'),
    'it is a Task, with the type\'s fields, the issue fields and the given value')
  ok(iss && iss.blocks.filter((b) => (b as { key?: unknown }).key === 'due').length === 1, 'one block per field — a given value replaces its seed')
  const withField = fixture()
  withField.fields = [...FIELDS, { key: 'type', label: 'Type', vt: 'text' }]
  const ni2 = planNewIssue(withField, { title: 'x', type: 'Article' })
  ok(ni2.ok && (ni2.apply(), valuesOf(pg(withField, ni2.id)).get('type') === 'Article' && !pg(withField, ni2.id).type),
    'a space with a FIELD called type keeps `type` meaning that field')
  const ni3 = planNewIssue(withField, { title: 'y', pageType: 'Task' })
  ok(ni3.ok && (ni3.apply(), pg(withField, ni3.id).type === 'ty-task'), '…and pageType always means the page type')
  ok(!planNewIssue(d, { title: 'z', type: 'Nope' }).ok, 'an unknown type is refused')

  const rep = typesReport(d)
  const book = rep.find((x) => x.id === 'ty-book')!
  ok(book.pages === 4 && book.fields.join() === 'author,rating,read' && book.parent === 'library', `types(): counts, fields, home (${JSON.stringify(book)})`)
  const o = outlineDoc(d)
  ok(o.types?.length === 4 && o.tree.find((n) => n.id === 'b1')?.type === 'ty-book' && o.tree.find((n) => n.id === 'x1')?.type === undefined,
    'outline() carries the types, and each typed page\'s type (none for a type that is gone)')

  const rm = planRemoveType(d, 'Book')
  ok(rm.ok && rm.untyped === 4, 'removeType by name, counting the pages it makes ordinary')
}

// ---------------------------------------------------------------------------
section('validate()')
{
  const d = fixture()
  ;(d.types as Record<string, unknown>)['ty-book'] = { ...d.types!['ty-book'], template: 'tpl-gone', overview: 'nope' }
  const f = validateDoc(d).findings
  const codes = (c: string) => f.filter((x) => x.code === c)
  ok(codes('type-dangling').length === 1 && codes('type-dangling')[0].page === 'x1', 'a page of a type that is gone')
  ok(codes('type-unknown-field').length === 1 && codes('type-unknown-field')[0].message.includes('ghost-field'), 'a type listing an undeclared field')
  ok(codes('type-malformed').length === 2, 'a nameless entry and a non-object entry')
  ok(codes('type-bad-template').length === 1 && codes('type-bad-parent').length === 1, 'a template and an overview that are not there')
  ok(f.filter((x) => x.code.startsWith('type-')).every((x) => x.severity !== 'error'), 'none of it is an error — no value is at stake')
  const m = clone(d)
  ;(m as { types?: unknown }).types = ['a']
  ok(typeFindings(m)[0]?.code === 'type-malformed' && typesOf(m).length === 0, 'doc.types that is not a map: reported, read as no types')
  ok(!typeFindings(parseDoc(JSON.stringify({ format: 'bento/spaces', version: 1, pages: [{ id: 'a', title: 'A', blocks: [] }] })).doc as SpacesDoc).length,
    'a space with no types has nothing to report')
}

// ---------------------------------------------------------------------------
section('an older build, and the file')
{
  const d = fixture()
  // THE OLDER BUILD'S LOAD → SAVE: parseDoc keeps doc and page keys it does
  // not know — unchanged since the format shipped — and a save writes the
  // parsed object. Run on keys NO build knows: what it does for these is what
  // an older build does for `types` and `type`.
  const odd = JSON.parse(JSON.stringify(d))
  odd.zzDoc = { a: [1, { b: 'c' }] }
  odd.pages[0].zzPage = ['x']
  const kept = parseDoc(JSON.stringify(odd)) as { doc?: { zzDoc?: unknown; pages: Array<{ zzPage?: unknown }> } }
  ok(JSON.stringify(kept.doc?.zzDoc) === JSON.stringify(odd.zzDoc) && JSON.stringify(kept.doc?.pages[0].zzPage) === '["x"]',
    'parseDoc keeps every unknown doc-level and page-level key')
  const json = JSON.stringify(d)
  const again = parseDoc(json)
  ok(again.ok && JSON.stringify((again as { doc: SpacesDoc }).doc.types) === JSON.stringify(d.types), 'parse → save → parse keeps doc.types byte-for-byte')
  ok(again.ok && (again as { doc: SpacesDoc }).doc.pages.every((p, i) => p.type === d.pages[i].type), '…and every page.type')
  // the readable fallback an older build has: every prop block's html, all of them shown
  ok(pg(d, 'b1').blocks.filter((b) => b.type === 'prop').every((b) => /^[A-Z][a-z]+: /.test(String(b.html))),
    'every value carries its readable html, which is what an older build draws — the hidden ones included')

  // copies: `types` and `fields` are content now — a reader copy carries them
  const reader = projectForCopy(clone(d), SPACES_FIELDS, 'reader') as SpacesDoc
  ok(JSON.stringify(reader.types) === JSON.stringify(d.types) && JSON.stringify(reader.fields) === JSON.stringify(d.fields),
    'a reader copy carries the types and the field schema (before, `fields` was undeclared and dropped)')
  const invite = projectForCopy(clone(d), SPACES_FIELDS, 'invite') as SpacesDoc
  ok(!!invite.types && !!invite.fields, 'so does an invite')
  ok((DOC_MAPS as readonly string[]).includes('types') && SPACES_SHAPE.maps.has('types'), 'types is a per-key map in the sync shape')
}

// ---------------------------------------------------------------------------
section('collaboration')
{
  type R = Record<string, unknown>
  class Replica {
    doc: R
    st: InstanceType<typeof SyncEngine>
    shadow: string
    constructor(actor: string, doc: R, sh = SPACES_SHAPE) {
      this.doc = doc
      this.st = new SyncEngine(actor, sh)
      this.st.adopt(this.doc as never)
      this.shadow = JSON.stringify(this.doc)
    }
    edit(fn: (d: R) => void): unknown[] {
      fn(this.doc)
      const ops = this.st.diff(JSON.parse(this.shadow), this.doc as never, { text: true }) as unknown[]
      this.shadow = JSON.stringify(this.doc)
      return ops
    }
    take(ops: unknown[]): void {
      this.st.apply(this.doc as never, ops as never)
      this.shadow = JSON.stringify(this.doc)
    }
  }
  const base = () => clone(fixture()) as unknown as R
  const a = new Replica('col-a', base())
  const b = new Replica('col-b', base())
  const oa = a.edit((d) => putType(d as never, 'ty-meeting', { name: 'Meeting', fields: ['due'] }))
  const ob = b.edit((d) => putType(d as never, 'ty-person', { name: 'Person', fields: ['author'] }))
  a.take(ob)
  b.take(oa)
  const names = (r: Replica) => typesOf(r.doc as never).map((t) => t.name).join()
  ok(names(a) === names(b) && names(a).includes('Meeting') && names(a).includes('Person'),
    `two people defining two types at once both keep theirs (${names(a)})`)
  ok(mapJson(a.doc.types) === mapJson(b.doc.types), 'the replicas converge on one map')

  const oa2 = a.edit((d) => { setPageType(d as never, pg(d as never, 'home'), 'ty-meeting', () => 'seed-a') })
  const ob2 = b.edit((d) => { (pg(d as never, 'home') as Page).title = 'Home (renamed)' })
  a.take(ob2)
  b.take(oa2)
  ok(pg(a.doc as never, 'home').type === 'ty-meeting' && pg(b.doc as never, 'home').type === 'ty-meeting'
    && pg(b.doc as never, 'home').title === 'Home (renamed)', 'setting a page\'s type and renaming it at once: both survive')

  const oa3 = a.edit((d) => { putType(d as never, 'ty-task', { ...typeById(d as never, 'ty-task')!, color: '#E5484D' }) })
  const ob3 = b.edit((d) => { putType(d as never, 'ty-book', { ...typeById(d as never, 'ty-book')!, name: 'Novel' }) })
  a.take(ob3)
  b.take(oa3)
  ok(typeById(a.doc as never, 'ty-task')?.color === '#E5484D' && typeById(b.doc as never, 'ty-book')?.name === 'Novel'
    && mapJson(a.doc.types) === mapJson(b.doc.types), 'editing two different types at once: both edits land')
  const oa4 = a.edit((d) => { putType(d as never, 'ty-task', { ...typeById(d as never, 'ty-task')!, name: 'To-do' }) })
  const ob4 = b.edit((d) => { putType(d as never, 'ty-task', { ...typeById(d as never, 'ty-task')!, icon: 'star' }) })
  a.take(ob4)
  b.take(oa4)
  ok(mapJson(a.doc.types) === mapJson(b.doc.types),
    'two edits to the SAME type converge on one whole entry (one register per type, as documented)')
  const fieldOps = a.edit((d) => { (d.fields as FieldSpec[]).push({ key: 'room', label: 'Room', vt: 'text' }) })
  b.take(fieldOps)
  ok((b.doc.fields as FieldSpec[]).some((f) => f.key === 'room'), 'a property one person adds reaches the other — `fields` is synced now')

  // THE SCHEMA IS ONE VALUE, so the last writer replaces it whole; what that
  // takes away wrongly is put back (keepFields; the session half is in
  // test-sync-spaces-session.ts)
  const F = (key: string, more = {}): FieldSpec => ({ key, label: key, vt: 'text', ...more } as FieldSpec)
  const at = (fields: unknown, values: Array<[string, unknown]> = [], types?: unknown) => ({
    fields, ...(types ? { types } : {}),
    pages: [{ id: 'p', title: 'P', blocks: values.map(([key, value], i) => ({ id: `v${i}`, type: 'prop', key, value, html: '' })) }],
  }) as unknown as SpacesDoc
  const keysOf = (f?: FieldSpec[]) => f?.map((x) => x.key).join() ?? 'nothing'
  ok(keysOf(keepFields([F('s'), F('mine')], at([F('s'), F('theirs')]))) === 's,theirs,mine', 'two people adding a property at once: both stay')
  ok(keysOf(keepFields([F('s'), F('undone')], at([F('s')]))) === 'nothing', 'a removal nothing uses (an undo) is taken')
  ok(keysOf(keepFields([F('s'), F('used')], at([F('s')], [['used', 'x']]))) === 's,used', '…but not of a property a page still has a value for')
  ok(keysOf(keepFields([F('s'), F('listed')], at([F('s')], [], { t: { name: 'T', fields: ['listed'] } }))) === 's,listed', '…nor of one a type still lists')
  const opt = (...ids: string[]) => ({ vt: 'select', options: ids.map((id) => ({ id, label: id })) })
  const mergedOpts = keepFields([F('s', opt('idea', 'old'))], at([F('s', opt('todo'))], [['s', 'idea']]))
  ok(mergedOpts?.[0].options?.map((x) => x.id).join() === 'todo,idea', `an option a page still uses stays; an unused one goes with the edit (${mergedOpts?.[0].options?.map((x) => x.id)})`)
  ok(keepFields([F('s'), F('a')], at([F('s'), F('a'), F('b')])) === undefined && keepFields(undefined, at([F('s')])) === undefined,
    'an ordinary addition needs no repair, nor does a space that had no schema')
  ok(keysOf(keepFields([null, 7, F('s'), F('a')], at([F('b')]))) === 'b,s,a', 'malformed entries are skipped')

  // AN OLDER PEER: bound to the shape it shipped with — no `types` map, no
  // `types`/`fields` in its class map. It applies an unknown key (the kernel's
  // APPLY_UNKNOWN_DOC_KEYS) and never re-emits one.
  const OLD_FIELDS = Object.fromEntries(Object.entries(SPACES_FIELDS).filter(([k]) => k !== 'types' && k !== 'fields'))
  const OLD_SHAPE = shape('pages', 'blocks', 'html', ['periods'], OLD_FIELDS as never)
  const n = new Replica('col-new', base())
  const o = new Replica('col-old', base(), OLD_SHAPE)
  o.take(n.edit((d) => putType(d as never, 'ty-meeting', { name: 'Meeting', fields: ['due'] })))
  const dotted = Object.keys(o.doc).filter((k) => k.startsWith('types.'))
  ok(dotted.length === 1 && dotted[0] === 'types.ty-meeting', `the older peer stores the new type as a dotted key (${dotted})`)
  const reopened = parseDoc(JSON.stringify(o.doc))
  ok(reopened.ok && typeById((reopened as { doc: SpacesDoc }).doc, 'ty-meeting')?.name === 'Meeting'
    && !Object.keys((reopened as { doc: SpacesDoc }).doc).some((k) => k.startsWith('types.')),
    'its saved file, opened here, folds it back into doc.types (foldDottedMapKeys)')
  ok(typesOf((reopened as { doc: SpacesDoc }).doc).length === 4, '…beside the types the file already had')
  // …and an edit to a type the older peer's file ALREADY held: that peer keeps
  // the placed entry it opened with beside the dotted one it was just sent
  o.take(n.edit((d) => putType(d as never, 'ty-book', { ...typeById(d as never, 'ty-book')!, name: 'Novel' })))
  const reopened2 = parseDoc(JSON.stringify(o.doc)) as { doc: SpacesDoc }
  ok(typeById(o.doc as never, 'ty-book')?.name === 'Book' && typeById(reopened2.doc, 'ty-book')?.name === 'Novel',
    `a type renamed while the older peer was in the room is the new name in its file, not the stale one (${typeById(reopened2.doc, 'ty-book')?.name})`)
  const proto = JSON.parse('{"types":{},"types.__proto__":{"name":"x"},"types.a":7}') as R
  foldDottedMapKeys(proto)
  ok(Object.getPrototypeOf(proto.types) === Object.prototype, 'a hostile types.__proto__ key never becomes a prototype')
  o.take(n.edit((d) => { setPageType(d as never, pg(d as never, 'home'), 'ty-meeting', () => 'seed-n') }))
  ok(pg(o.doc as never, 'home').type === 'ty-meeting', 'a page\'s type reaches the older peer as an ordinary page key')
  const back = o.edit((d) => { (pg(d as never, 'home') as Page).title = 'Old peer renamed it' })
  n.take(back)
  ok(pg(n.doc as never, 'home').type === 'ty-meeting' && pg(n.doc as never, 'home').title === 'Old peer renamed it',
    'the older peer\'s edit to that page keeps its type')
  ok(!JSON.stringify(back).includes('types.'), 'and it never echoes the type map back')
}

// the Trash (#1319): a type's home that is deleted takes no new page — it would be deleted as it was made
{
  const d = { format: 'bento/spaces', version: 1, title: 'T', pages: [
    { id: 'home', title: 'Home', blocks: [] }, { id: 'shelf', title: 'Shelf', blocks: [], trashed: { at: '2026-12-21T00:00:00Z' } },
    { id: 'b1', title: 'B1', type: 'bk', blocks: [] }, { id: 'b2', title: 'B2', type: 'bk', parent: 'shelf', blocks: [] },
  ], types: { bk: { name: 'Book', fields: [], parent: 'shelf' } } } as unknown as SpacesDoc
  ok(homeOfType(d, typeById(d, 'bk')!) === undefined, 'a home in the Trash is no home')
  ok(pagesOfType(d, 'bk').map((p) => p.id).join() === 'b1', 'and a page in the Trash is not counted among its type')
}

// a FORMULA (#1375) stores nothing: a type may list one, and no page is given a value or an empty slot for it
{
  const d = { format: 'bento/spaces', version: 1, title: 'T',
    fields: [{ key: 'due', label: 'Due', vt: 'date' }, { key: 'left', label: 'Left', vt: 'formula', formula: 'dateBetween(prop("Due"), today(), "days")' }],
    pages: [{ id: 'b1', title: 'B1', type: 'bk', blocks: [] }], types: { bk: { name: 'Book', fields: ['due', 'left'] } } } as unknown as SpacesDoc
  ok(headerPlan(d, pg(d, 'b1'))!.missing.map((f) => f.key).join() === 'due', 'the formula is not an empty slot in the header')
  let k = 0
  seedTypeFields(d, pg(d, 'b1'), typeById(d, 'bk')!, () => `s${++k}`)
  ok(pg(d, 'b1').blocks.map((b) => (b as { key?: string }).key).join() === 'due', 'and a new page of the type stores no value for it')
}

console.log(`\n${checks - failures}/${checks} assertions passed`)
if (failures) process.exit(1)
