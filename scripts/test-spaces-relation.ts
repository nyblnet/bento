#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: relation and rollup properties, in node.
//
//   node scripts/test-spaces-relation.ts
//
// WHAT THIS HOLDS (the browser half is test-spaces-relation-browser.mjs):
//
//  · THE MODEL. A relation's value is an array of page ids, read leniently
//    (one id, the comma-joined text an older build's text box writes back);
//    its readable html is the pages' titles as wikilinks.
//  · THE WAY BACK IS COMPUTED. `linkedFrom` reads the one stored fact; nothing
//    is written on the target, so two peers cannot make the halves disagree.
//  · ROLLUPS. Every calculation, over a forward relation and over the way
//    back, with no related pages, with a deleted one, and with a definition
//    that cannot be worked out — none of which throws.
//  · VIEWS. Filters (contains a page / is empty, and what an older build
//    answers for the same clause), sort by a rollup and by a relation, a board
//    grouped by a relation and what a drop between its columns writes.
//  · MARKDOWN. A relation exports as [[wikilinks]] by the titles pages have
//    NOW; the way back and a rollup export as their worked-out text.
//  · THE AGENT SURFACE. setField takes page ids and refuses ids that are not
//    pages (or outside the field's scope); validate() reports dangling ids,
//    a stale readable form, an unusable rollup.
//  · A RELATION IS A REFERENCE. Deleting a page counts the relations naming
//    it; a relation's html is no "unlinked mention"; a page extracted as its
//    own space, or a space grafted into this one, carries relation ids the
//    way it carries links (renamed with the pages, dropped when not there).
//  · WHAT AN OLDER BUILD DOES. Frozen copies of the functions a build that
//    predates relations runs over a field type it does not know — taken from
//    origin/claude/spaces-field-types @ 72a482c, the commit this branch stacks
//    on — held to the new code: what it shows, what its text box writes back
//    and that this build reads that back as the same list, its filter's answer,
//    and a parse → save → parse that keeps every value and schema entry.

import { register } from 'node:module'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
register('data:text/javascript,' + encodeURIComponent(
  "export async function load(u, c, n) { return u.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : n(u, c) }"))
import type { SpacesDoc, Page, Block } from '../spaces/src/model.ts'
import type { FieldSpec, IssueRow } from '../spaces/src/fields.ts'
const { parseDoc, buildIndex } = await import('../spaces/src/model.ts')
const { starterDoc } = await import('../spaces/src/starter.ts')
const {
  propHtml, sortRows, passesFilter, fieldTypeLabel, FIELD_TYPES, viewRows,
} = await import('../spaces/src/fields.ts')
const { relIds, wikiTitle, relationText, coerceValue, chipText, initialValue, valueOfColumn } =
  await import('../spaces/src/fieldkinds.ts')
const {
  relCtx, pagesOf, danglingIds, linkedFrom, backLabel, targetsOf, outOfScope, rollupOf, rollupApplies,
  rollupSpecOf, computedOf, relationColumns, inColumn, dropRelation, relationMd, computedMd, isDone,
  rollupFnsFor, fmtNumber, exportGroups, labelFor, titleResolver, relationRefsTo,
} = await import('../spaces/src/relations.ts')
const { opsFor, fieldOpLabel, clausePasses, clauseSummary } = await import('../spaces/src/query.ts')
const { validateDoc, planSetField, planNewIssue, issuesReport, planRemovePage } = await import('../spaces/src/agent.ts')
const { mentionsOf } = await import('../spaces/src/mentions.ts')
const { planGraft, extractSpace } = await import('../spaces/src/portable.ts')
const { toMarkdown } = await import('../spaces/src/about.ts')
const { workloadModel } = await import('../spaces/src/workload.ts')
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
// the fixture: two projects under "Projects", four tasks that name them
// ---------------------------------------------------------------------------

const FIELDS: FieldSpec[] = [
  { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
    { id: 'todo', label: 'Todo', group: 'unstarted' },
    { id: 'doing', label: 'In progress', group: 'started' },
    { id: 'done', label: 'Done', group: 'done' }] },
  { key: 'done', label: 'Done', vt: 'checkbox' },
  { key: 'estimate', label: 'Estimate', vt: 'number' },
  { key: 'due', label: 'Due', vt: 'date' },
  { key: 'labels', label: 'Labels', vt: 'labels' },
  { key: 'project', label: 'Project', vt: 'relation', to: { under: 'projects' }, back: 'Tasks' },
  { key: 'see', label: 'See also', vt: 'relation' },
  { key: 'progress', label: 'Progress', vt: 'rollup', rollup: { rel: 'project', back: true, of: 'done', fn: 'percent' } },
  { key: 'points', label: 'Points', vt: 'rollup', rollup: { rel: 'project', back: true, of: 'estimate', fn: 'sum' } },
]
const F = (k: string) => FIELDS.find((f) => f.key === k)!

const TITLES: Record<string, string> = {
  home: 'Home', projects: 'Projects', web: 'Website relaunch', docs: 'Docs overhaul',
  t1: 'Design the homepage', t2: 'Write the copy', t3: 'Migrate the guides', t4: 'Unfiled idea',
}
const titleOf = (id: string) => TITLES[id]
function prop(page: string, key: string, value: unknown): Block {
  return { id: `${page}-${key}`, type: 'prop', key, value, html: propHtml(F(key), value, titleOf) } as Block
}
function task(id: string, values: Record<string, unknown>): Page {
  return {
    id, title: TITLES[id],
    blocks: [...Object.entries(values).map(([k, v]) => prop(id, k, v)), { id: `${id}-p`, type: 'p', html: 'Notes.' } as Block],
  } as Page
}
function fixture(): SpacesDoc {
  const doc = starterDoc() as SpacesDoc
  ;(doc as { fields?: FieldSpec[] }).fields = JSON.parse(JSON.stringify(FIELDS))
  doc.pages = [
    { id: 'home', title: 'Home', blocks: [
      { id: 'vt', type: 'view', layout: 'table', html: 'Tasks' } as Block,
      { id: 'vb', type: 'view', groupBy: 'project', html: 'By project' } as Block,
    ] } as Page,
    { id: 'projects', title: 'Projects', blocks: [{ id: 'pp', type: 'p', html: 'All of them' } as Block] } as Page,
    { id: 'web', title: 'Website relaunch', parent: 'projects', blocks: [{ id: 'wb', type: 'p', html: 'The site. #launch' } as Block] } as Page,
    { id: 'docs', title: 'Docs overhaul', parent: 'projects', blocks: [{ id: 'db', type: 'p', html: 'Docs.' } as Block] } as Page,
    task('t1', { status: 'done', done: true, estimate: 3, due: '2026-03-01', labels: ['ux'], project: ['web'] }),
    task('t2', { status: 'doing', done: false, estimate: 2, due: '2026-02-10', labels: ['copy', 'ux'], project: ['web', 'docs'] }),
    task('t3', { status: 'todo', estimate: 5, project: ['docs'], see: ['t1'] }),
    task('t4', { status: 'todo', estimate: 1, project: [] }),
  ]
  ;(doc as { home?: string }).home = 'home'
  return doc
}
const page = (doc: SpacesDoc, id: string) => doc.pages.find((p) => p.id === id)!
const rows = (doc: SpacesDoc): IssueRow[] => viewRows(doc)
const ids = (list: Array<{ id: string } | IssueRow>) => list.map((x) => ('page' in x ? x.page.id : x.id)).join(',')
const propOf = (doc: SpacesDoc, pg: string, key: string) =>
  page(doc, pg).blocks.find((b) => b.type === 'prop' && (b as { key?: string }).key === key) as (Block & { value?: unknown }) | undefined

// ---------------------------------------------------------------------------
section('the two types, and the shape of a relation value')
// ---------------------------------------------------------------------------
ok(FIELD_TYPES.includes('relation') && FIELD_TYPES.includes('rollup'), 'FIELD_TYPES offers relation and rollup')
ok(fieldTypeLabel('relation') === 'Relation' && fieldTypeLabel('rollup') === 'Rollup', 'each has its name in the picker')
ok(FIELD_TYPES.length === new Set(FIELD_TYPES).size, 'no type is offered twice')
ok(JSON.stringify(relIds(['a', 'b', 'a', ' c ', '', 7])) === '["a","b","c"]', 'relIds: order kept, duplicates, blanks and non-strings dropped')
ok(JSON.stringify(relIds('a,b, c')) === '["a","b","c"]', "relIds reads an older build's comma-joined text as the same list")
ok(JSON.stringify(relIds('only')) === '["only"]' && relIds(undefined).length === 0 && relIds({ x: 1 }).length === 0,
  'one id is a list of one; anything else is an empty list, never a throw')
const c1 = coerceValue(F('project'), 'web')
ok(c1.ok && JSON.stringify(c1.value) === '["web"]', 'coerceValue: one id becomes a list')
const c2 = coerceValue(F('project'), ['web', 'web', 'docs'])
ok(c2.ok && JSON.stringify(c2.value) === '["web","docs"]', 'coerceValue: a list is de-duplicated')
ok(!coerceValue(F('project'), 42).ok && !coerceValue(F('project'), [1, 2]).ok, 'coerceValue refuses a number or a list of numbers')
const c3 = coerceValue(F('progress'), 5)
ok(!c3.ok && c3.reason === 'rollup', 'coerceValue refuses ANY value for a rollup: it stores nothing')
ok(JSON.stringify(initialValue(F('project'))) === '[]', 'a relation given to a page starts as an empty list')
ok(JSON.stringify(valueOfColumn(F('project'), 'web')) === '["web"]' && JSON.stringify(valueOfColumn(F('project'), '')) === '[]',
  "valueOfColumn: a page's column is that page; the empty column clears")
ok(chipText(F('project'), ['web']) === '' && chipText(F('project'), ['web'], 'Website relaunch') === 'Website relaunch',
  "chipText never shows a relation's ids — only the titles a caller holding the document gives it")

// ---------------------------------------------------------------------------
section('the readable form (html): titles, as wikilinks')
// ---------------------------------------------------------------------------
ok(propHtml(F('project'), ['web', 'docs'], titleOf) === 'Project: [[Website relaunch]], [[Docs overhaul]]',
  `html: "${propHtml(F('project'), ['web', 'docs'], titleOf)}"`)
ok(propHtml(F('project'), ['web', 'gone'], titleOf) === 'Project: [[Website relaunch]]', 'a deleted page is left out of it')
ok(propHtml(F('project'), [], titleOf) === 'Project: —' && propHtml(F('project'), ['gone'], titleOf) === 'Project: —',
  'no pages (or only deleted ones) reads as the dash every unset value reads as')
ok(wikiTitle('Q3 [draft]') === 'Q3 [draft]' && wikiTitle('A|B') === 'A|B' && wikiTitle('Plain') === '[[Plain]]',
  'a title that cannot sit inside [[…]] is written bare — readable, not a broken link')
ok(relationText(['x'], (id) => (id === 'x' ? '' : undefined)) === '[[Untitled]]', 'an untitled page reads as Untitled')
ok(propHtml(F('project'), ['<b>x</b>'], () => '<img src=x onerror=alert(1)>') === 'Project: [[&lt;img src=x onerror=alert(1)&gt;]]',
  'a hostile TITLE is escaped in the html, like every value')
ok(propHtml(F('progress'), 'typed') === 'Progress: —', 'a rollup has no readable value of its own to store')

// ---------------------------------------------------------------------------
section('the way back is worked out, never stored')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const ctx = relCtx(doc)
  ok(ids(linkedFrom(ctx, 'web', 'project')) === 't1,t2', 'Website relaunch is linked from t1 and t2, in page order')
  ok(ids(linkedFrom(ctx, 'docs', 'project')) === 't2,t3', 'Docs overhaul from t2 and t3')
  ok(ids(linkedFrom(ctx, 't1', 'see')) === 't3', "a second relation has its own way back")
  ok(linkedFrom(ctx, 'projects', 'project').length === 0, 'a page nothing names has none')
  ok(backLabel(F('project')) === 'Tasks' && backLabel(F('see')) === 'Linked from See also',
    'the way back is called what `back` says, else "Linked from <field>"')
  const before = JSON.stringify(doc)
  const comp = computedOf(ctx, page(doc, 'web'))
  ok(comp.map((c) => `${c.kind}:${c.label}`).join(',') === 'back:Tasks,rollup:Progress,rollup:Points',
    `the project's header shows the way back first, then the rollups (${comp.map((c) => c.label).join(', ')})`)
  ok(JSON.stringify(doc) === before, 'and working all that out wrote NOTHING into the document')
  // one stored fact: unlink on the task, and the project forgets at once
  propOf(doc, 't2', 'project')!.value = ['docs']
  ok(ids(linkedFrom(relCtx(doc), 'web', 'project')) === 't1', 'unlinking on the task is the whole edit: the project no longer lists it')
  ok(computedOf(relCtx(doc), page(doc, 't4')).length === 0, 'a task naming nothing shows nothing worked out')
}

// ---------------------------------------------------------------------------
section('a deleted page is skipped everywhere, and never throws')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  propOf(doc, 't3', 'project')!.value = ['docs', 'gone', 'web']
  doc.pages = doc.pages.filter((p) => p.id !== 'docs')
  const ctx = relCtx(doc)
  ok(ids(pagesOf(ctx, propOf(doc, 't3', 'project')!.value)) === 'web', 'pagesOf walks past two missing ids')
  ok(JSON.stringify(danglingIds(ctx, propOf(doc, 't3', 'project')!.value)) === '["docs","gone"]', 'danglingIds names them')
  const pts = rollupOf(ctx, page(doc, 'web'), F('points'))
  ok(pts?.n === 3 + 2 + 5, `a rollup over the way back still adds up the pages that exist (${pts?.text})`)
  let threw = false
  try { for (const p of doc.pages) computedOf(ctx, p) } catch { threw = true }
  ok(!threw, 'working out every page of a document with dangling ids throws nothing')
}

// ---------------------------------------------------------------------------
section('rollups: every calculation, forward and back, empty and not')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const ctx = relCtx(doc)
  const roll = (pg: string, spec: object) => rollupOf(ctx, page(doc, pg), { key: 'r', label: 'R', vt: 'rollup', rollup: spec as never })
  const web = (fn: string, of?: string) => roll('web', { rel: 'project', back: true, fn, ...(of ? { of } : {}) })
  ok(web('count')?.text === '2', 'count over the way back: 2 tasks')
  ok(web('checked', 'done')?.text === '1 of 2' && web('checked', 'done')?.done === 1, 'count checked: "1 of 2"')
  const pc = web('percent', 'done')
  ok(pc?.text === '50%' && pc.n === 0.5, `percent checked: 50% (${pc?.text})`)
  ok(web('percent', 'status')?.text === '50%', "percent over a STATUS counts the done phase — progress without a box")
  ok(web('sum', 'estimate')?.text === '5' && web('avg', 'estimate')?.text === '2.5', 'sum 5, average 2.5')
  ok(web('min', 'estimate')?.text === '2' && web('max', 'estimate')?.text === '3', 'min 2, max 3')
  ok(web('earliest', 'due')?.text === '2026-02-10' && web('latest', 'due')?.text === '2026-03-01', 'earliest and latest date')
  ok(web('unique', 'labels')?.text === 'ux, copy', 'unique values, in first-seen order')
  ok(web('unique', 'status')?.text === 'Done, In progress', "unique reads a select by its labels, never its ids")
  // forward: a task rolling up over the projects it names
  const t2 = (fn: string, of?: string) => roll('t2', { rel: 'project', fn, ...(of ? { of } : {}) })
  ok(t2('count')?.text === '2', 'forward: t2 names two projects')
  ok(roll('t3', { rel: 'see', fn: 'unique', of: 'status' })?.text === 'Done', 'forward over another relation')
  // empty
  const t4 = (fn: string, of?: string) => roll('t4', { rel: 'project', fn, ...(of ? { of } : {}) })
  ok(t4('count')?.text === '0' && t4('count')?.empty === false, 'an empty relation counts 0 — an answer, not a blank')
  ok(t4('percent', 'done')?.empty === true && t4('percent', 'done')?.text === '—', 'percent of nothing is no figure (—), not 0%')
  ok(t4('sum', 'estimate')?.text === '—' && t4('avg', 'estimate')?.text === '—' && t4('earliest', 'due')?.text === '—',
    'sum, average and dates of nothing read as —')
  ok(roll('docs', { rel: 'project', back: true, fn: 'sum', of: 'due' })?.text === '0',
    'a sum over pages with no number is 0 when there ARE pages')
  // unset values are left out, not zero
  ok(roll('docs', { rel: 'project', back: true, fn: 'avg', of: 'done' })?.empty === true,
    'an average of booleans is no figure — a box is not a number')
  // unusable definitions
  ok(roll('web', { rel: 'nope', fn: 'count' }) === undefined, 'a rollup over a field that is not a relation works out to nothing')
  ok(roll('web', { rel: 'project', fn: 'median' }) === undefined, 'an unknown calculation works out to nothing (validate says why)')
  ok(rollupSpecOf({ key: 'x', label: 'X', vt: 'rollup' }) === undefined, 'no definition at all is undefined, not a throw')
  ok(roll('web', { rel: 'project', back: true, fn: 'sum', of: 'progress' })?.text === '—',
    'a rollup of a rollup is refused (no recursion through a cycle of relations)')
  // where it shows
  ok(rollupApplies(ctx, page(doc, 'web'), F('progress')) && !rollupApplies(ctx, page(doc, 'projects'), F('progress')),
    'a back rollup shows where something points, and nowhere else')
  const fwd: FieldSpec = { key: 'n', label: 'N', vt: 'rollup', rollup: { rel: 'project', fn: 'count' } }
  ok(rollupApplies(ctx, page(doc, 't4'), fwd) && !rollupApplies(ctx, page(doc, 'web'), fwd),
    'a forward rollup shows on every page carrying the relation — even an empty one — and not on others')
  ok(isDone(F('done'), 'true') && isDone(F('status'), 'done') && !isDone(F('status'), 'doing'),
    'done: a ticked box (an older build\'s "true" too), or the done phase')
  ok(rollupFnsFor(F('estimate')).includes('sum') && rollupFnsFor(F('due')).includes('earliest')
    && rollupFnsFor(F('done')).includes('percent') && rollupFnsFor(undefined).join() === 'count',
    'the calculations offered follow the property\'s type')
  ok(fmtNumber(0.1 + 0.2) === '0.3' && fmtNumber(-0.001) === '0', 'figures carry no float dust')
}

// ---------------------------------------------------------------------------
section('which pages a relation may point at (`to`, the view source model)')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  ok(ids(targetsOf(doc, F('project'))) === 'web,docs', '`to: { under }` admits the pages under Projects')
  ok(targetsOf(doc, F('see')).length === doc.pages.length, 'no `to` admits every page')
  ok(ids(targetsOf(doc, { ...F('project'), to: { tag: 'launch' } })) === 'web', '`to: { tag }` admits the pages carrying the tag')
  ok(ids(targetsOf(doc, { ...F('project'), to: { has: 'estimate' } })) === 't1,t2,t3,t4', '`to: { has }` admits the pages carrying a field')
  ok(targetsOf(doc, { ...F('project'), to: 'junk' as never }).length === doc.pages.length, 'a malformed `to` is ignored, never thrown on')
  ok(JSON.stringify(outOfScope(doc, F('project'), ['web', 't1', 'gone'])) === '["t1"]',
    'outOfScope names an existing page the scope does not admit (a missing one is dangling, not out of scope)')
}

// ---------------------------------------------------------------------------
section('filters: contains a page, is empty')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const where = (c: object) => ids(rows(doc).filter((r) => passesFilter(doc, r.values, { where: [c] }, r.page)))
  ok(opsFor('relation').join() === 'eq,ne,empty,notEmpty', 'a relation offers contains / does not contain / is empty / is not empty')
  ok(fieldOpLabel('relation', 'eq') === 'contains' && fieldOpLabel('relation', 'ne') === 'does not contain',
    '…and `eq` reads as "contains"')
  ok(opsFor('rollup').length === 0, 'a rollup offers no filter (nothing stored to compare)')
  ok(where({ key: 'project', op: 'eq', v: 'web' }) === 't1,t2', 'Project contains Website relaunch')
  ok(where({ key: 'project', op: 'ne', v: 'web' }) === 't3,t4', 'Project does not contain it')
  ok(where({ key: 'project', op: 'empty' }) === 't4', 'Project is empty')
  ok(where({ key: 'project', op: 'notEmpty' }) === 't1,t2,t3', 'Project is not empty')
  ok(where({ key: 'project', op: 'contains', v: 'DOCS' }) === 't2,t3', '`contains` text asks about the TITLES (case-insensitive)')
  ok(clauseSummary(doc, { key: 'project', op: 'eq', v: 'web' }) === 'Project contains Website relaunch',
    'the summary names the page by its title, never its id')
  ok(ids(rows(doc).filter((r) => passesFilter(doc, r.values, { is: { project: ['docs'] } }, r.page))) === 't2,t3',
    '`is: { project: [id] }` (a board column) is membership too')
  // dangling-only is empty; the older build's text reads as the list
  propOf(doc, 't4', 'project')!.value = ['gone']
  propOf(doc, 't3', 'project')!.value = 'docs,web'
  ok(where({ key: 'project', op: 'empty' }) === 't4', 'a relation naming only deleted pages IS empty')
  ok(where({ key: 'project', op: 'eq', v: 'web' }) === 't1,t2,t3', "an older build's comma-joined text filters as the list it spells")
}

// ---------------------------------------------------------------------------
section('sort by a rollup, and by a relation')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const projRows = viewRows(doc, { under: 'projects' })
  const order = (sort: object[]) => ids(sortRows(doc, projRows, sort))
  ok(order([{ key: 'points' }]) === 'web,docs', 'by Points ascending: web (5) before docs (7)')
  ok(order([{ key: 'points', dir: 'desc' }]) === 'docs,web', 'descending flips it')
  // a project with no tasks has no figure: LAST, both ways
  const empty = { id: 'zero', title: 'Empty project', parent: 'projects', blocks: [] } as unknown as Page
  doc.pages.push(empty)
  const withEmpty = viewRows(doc, { under: 'projects' })
  ok(ids(sortRows(doc, withEmpty, [{ key: 'progress' }])).endsWith('zero')
    && ids(sortRows(doc, withEmpty, [{ key: 'progress', dir: 'desc' }])).endsWith('zero'),
    'a page the rollup does not apply to sorts last in both directions')
  ok(ids(sortRows(doc, rows(doc), [{ key: 'project' }])) === 't3,t1,t2,t4',
    'by a relation: by the titles it shows (Docs… < Website…), the empty one last')
}

// ---------------------------------------------------------------------------
section('a board grouped by a relation, and what a drop writes')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  const ctx = relCtx(doc)
  const vals = rows(doc).map((r) => r.values)
  const cols = relationColumns(ctx, F('project'), vals)
  ok(cols.map((c) => c.id).join(',') === 'web,docs,' && cols[2].label === 'No Project',
    `scoped: a column per project, then "No Project" (${cols.map((c) => c.label).join(' | ')})`)
  const seeCols = relationColumns(ctx, F('see'), vals)
  ok(seeCols.map((c) => c.id).join(',') === 't1,', 'unscoped: a column per page some card names — not one per page in the space')
  const inCol = (id: string) => ids(rows(doc).filter((r) => inColumn(ctx, r.values.get('project'), id)))
  ok(inCol('web') === 't1,t2' && inCol('docs') === 't2,t3' && inCol('') === 't4',
    'a card naming two projects is in BOTH columns; one naming none is in "No Project"')
  ok(JSON.stringify(dropRelation(['web', 'docs'], 'web', 'zz')) === '["zz","docs"]', 'dragged from Website to another: replaced in place, Docs kept')
  ok(JSON.stringify(dropRelation(['web'], '', 'docs')) === '["web","docs"]', 'from "No …" or nowhere known: added')
  ok(JSON.stringify(dropRelation(['web', 'docs'], 'web', 'docs')) === '["docs"]', 'onto a column it is already in: the two merge')
  ok(dropRelation(['web'], 'web', 'web') === null, 'dropped where it was: null — no commit, no undo step')
  ok(JSON.stringify(dropRelation(['web', 'docs'], 'web', '')) === '[]' && dropRelation([], '', '') === null,
    'into "No Project": cleared; already empty: nothing')
  const g = exportGroups(ctx, F('project'), vals)
  ok(g.label(['web', 'docs']) === 'Website relaunch, Docs overhaul' && g.label([]) === 'No Project',
    'an exported board names a row\'s group by titles')
  ok(g.seat(['docs']) > g.seat(['web']) && g.seat([]) > g.seat(['docs']), '…and seats it in column order')
  ok(labelFor(ctx, F('project'), ['web']) === 'Website relaunch' && labelFor(ctx, F('status'), 'done') === 'Done',
    'labelFor: titles for a relation, the option label for a select')
  const w = workloadModel(doc, rows(doc), 'project', 'Unassigned', (n: number) => `${n} more`)
  ok(w.bars.every((b) => !/\bweb\b|\bdocs\b/.test(b.label)) && w.bars.some((b) => b.label === 'Website relaunch'),
    `a workload grouped by a relation is labelled by titles (${w.bars.map((b) => b.label).join(' | ')})`)
}

// ---------------------------------------------------------------------------
section('Markdown: wikilinks by the titles pages have NOW, and the worked-out lines')
// ---------------------------------------------------------------------------
{
  const doc = fixture()
  page(doc, 'web').title = 'Website 2.0'       // renamed AFTER the value was written
  const md = toMarkdown(new Store(doc as never) as never)
  ok(md.includes('**Project:** [[Website 2.0]], [[Docs overhaul]]'), 'a relation exports as wikilinks, by the CURRENT title')
  ok(!md.includes('[[Website relaunch]]'), '…not by the title its stale html still carries')
  ok(md.includes('**Project:** —'), 'an empty relation exports as a dash')
  const web = md.split(/\n(?=#+ )/).find((s) => /^#+ Website 2\.0/.test(s)) ?? ''
  ok(web.includes('**Tasks:** [[Design the homepage]], [[Write the copy]]'), 'the way back exports on the project, as wikilinks')
  ok(web.includes('**Progress:** 50%') && web.includes('**Points:** 5'), 'each rollup exports as its worked-out text')
  ok(web.indexOf('**Tasks:**') < web.indexOf('The site.'), '…in the header, before the body')
  ok(!/\*\*(Project|See also|Tasks|Linked from See also):\*\* [^\n]*\b(web|docs|t\d)\b/.test(md),
    'no page id leaks into the export as a value')
  const ctx = relCtx(doc)
  ok(relationMd(ctx, ['gone']) === '—' && computedMd(ctx, page(doc, 'projects')).length === 0,
    'a relation of deleted pages exports as a dash; a page nothing points at exports no extra lines')
  const deck = pageToDeck(doc, 'home') as unknown as { doc: { slides: Array<{ elements: Array<{ rows?: Array<{ cells: Array<{ html: string }> }> }> }> } }
  const cells = deck.doc.slides.flatMap((s) => s.elements).flatMap((e) => e.rows ?? []).map((r) => r.cells.map((c) => c.html).join(' | '))
  ok(cells.some((c) => c.startsWith('Design the homepage | Website 2.0')), `a deck groups by the project's title (${cells.find((c) => c.startsWith('Design'))})`)
  ok(!cells.some((c) => /\|\s*(web|docs)\b/.test(c)), 'and no cell shows an id')
}

// ---------------------------------------------------------------------------
section('the agent surface')
// ---------------------------------------------------------------------------
{
  const codes = (d: SpacesDoc) => validateDoc(d).findings.map((f) => `${f.code}:${f.severity}`)
  const base = codes(fixture())
  ok(!base.some((c) => /relation|rollup|prop-html-stale|unknown-field-type/.test(c)),
    `validate() is silent on a correct document with relations and rollups (${base.filter((c) => !/^(orphan|unused)/.test(c)).join(', ') || 'none'})`)

  const dang = fixture()
  propOf(dang, 't3', 'project')!.value = ['docs', 'gone']
  const df = validateDoc(dang).findings.find((f) => f.code === 'relation-dangling')
  ok(df?.severity === 'warning' && df.block === 't3-project' && /no longer exist/.test(df.message), 'a deleted page in a value is a WARNING on its block')
  const txt = fixture()
  propOf(txt, 't3', 'project')!.value = 'docs'
  ok(codes(txt).includes('relation-not-list:info'), "an older build's text value is INFO — it still reads as the list")
  propOf(txt, 't3', 'project')!.value = 5
  ok(codes(txt).includes('relation-not-list:warning'), 'a number is a warning')
  const scope = fixture()
  propOf(scope, 't3', 'project')!.value = ['t1']
  propOf(scope, 't3', 'project')!.html = propHtml(F('project'), ['t1'], titleOf)
  ok(codes(scope).includes('relation-out-of-scope:info'), 'a page outside `to` (linked before it narrowed) is INFO — kept')
  const renamed = fixture()
  page(renamed, 'docs').title = 'Docs 2'
  const st = validateDoc(renamed).findings.filter((f) => f.code === 'prop-html-stale')
  ok(st.length === 2 && st.every((f) => f.severity === 'info'), 'a rename leaves the readable form stale: INFO, not a warning')
  const bad = fixture()
  ;(bad as { fields?: FieldSpec[] }).fields!.push(
    { key: 'r1', label: 'R1', vt: 'rollup', rollup: { rel: 'status', fn: 'count' } },
    { key: 'r2', label: 'R2', vt: 'rollup', rollup: { rel: 'project', fn: 'sum' } },
    { key: 'r3', label: 'R3', vt: 'rollup' })
  ok(validateDoc(bad).findings.filter((f) => f.code === 'bad-rollup').length === 3, 'an unusable rollup is a warning: wrong rel, no `of`, no definition')
  const stored = fixture()
  page(stored, 't1').blocks.unshift({ id: 't1-progress', type: 'prop', key: 'progress', value: '80%', html: 'Progress: 80%' } as Block)
  ok(codes(stored).includes('rollup-has-value:info'), "a value typed into a rollup (an older build's text box) is INFO — ignored, kept")

  const doc = fixture()
  const set = (pg: string, key: string, v: unknown) => planSetField(doc, pg, key, v)
  const r1 = set('t4', 'project', ['docs'])
  ok(r1.ok && JSON.stringify(r1.value) === '["docs"]' && r1.html === 'Project: [[Docs overhaul]]', 'setField(relation, [id]) writes the ids and the titles')
  const r2 = set('t4', 'project', 'web')
  ok(r2.ok && JSON.stringify(r2.value) === '["web"]', 'setField(relation, id) takes one id as a list of one')
  const r3 = set('t4', 'project', ['web', 'nope'])
  ok(!r3.ok && r3.err === 'bad-value' && /"nope"/.test(r3.detail ?? ''), 'an id that is not a page is REFUSED, naming it')
  const r4 = set('t4', 'project', ['t1'])
  ok(!r4.ok && r4.err === 'bad-value' && /`to`/.test(r4.detail ?? ''), 'a page outside the field\'s scope is refused')
  const r5 = set('t4', 'project', [1])
  ok(!r5.ok && r5.err === 'bad-value', 'a list of numbers is refused')
  const r6 = set('t4', 'progress', 3)
  ok(!r6.ok && r6.err === 'bad-value' && /worked out/.test(r6.detail ?? ''), 'a value for a rollup is refused: set the relation instead')
  const r7 = set('t4', 'see', [])
  ok(r7.ok && r7.created && r7.html === 'See also: —', 'an empty list is a value (the field is on the page, pointing at nothing)')
  ok(set('t1', 'project', null).ok, 'null clears it, block and all')
  ok(JSON.stringify(doc) === JSON.stringify(fixture()), 'planning wrote nothing')
  if (r1.ok) {
    r1.apply()
    ok(ids(linkedFrom(relCtx(doc), 'docs', 'project')) === 't2,t3,t4', 'applied, the target lists it at once — nothing else was written')
  }
  const ni = planNewIssue(doc, { title: 'New', project: ['web', 'missing'] })
  ok(!ni.ok && ni.err === 'bad-value', 'newIssue with a missing page is refused')
  const ni2 = planNewIssue(doc, { title: 'New', project: 'web' })
  ok(ni2.ok, 'newIssue with a page id plans')
  const q = (where: Record<string, unknown>) => ids(issuesReport(fixture(), { where }))
  ok(q({ project: 'web' }) === 't1,t2', 'issues({ project: id }) is membership')
  ok(q({ project: ['docs'] }) === 't2,t3' && q({ project: null }) === 't4', 'any-of a list, and null for "names no page"')
  ok(titleResolver(doc)('web') === 'Website relaunch' && titleResolver(doc)('nope') === undefined, 'titleResolver: a title, or undefined for no page')
}

// ---------------------------------------------------------------------------
section('a relation is a reference: deleting, mentions, moving pages between spaces')
// ---------------------------------------------------------------------------
{
  // DELETING a page counts the relations that stop showing it, beside the
  // inline links: "this will break N links" is the fact the delete turns on
  const doc = fixture()
  ok(relationRefsTo(doc, new Set(['web'])) === 2, 'two relation values name Website relaunch (t1, t2)')
  ok(relationRefsTo(doc, new Set(['docs', 't2'])) === 1,
    'a page deleted WITH the one that names it is not counted (t2 goes too; t3 still names docs)')
  const rm = planRemovePage(doc, 'web')
  ok(rm.ok && rm.links === 2, `removePage reports the relations to it in \`links\` (${rm.ok ? rm.links : rm.err})`)

  // a relation's html names its pages as words — it is DERIVED from the value,
  // so it is not prose to offer for linking
  const ix = buildIndex(doc)
  const m = mentionsOf(doc, ix, 'web')
  ok(!m.some((x) => x.fromBlock.endsWith('-project')),
    `a project lists no "unlinked mention" in its tasks' relation html (${m.map((x) => x.fromBlock).join(',') || 'none'})`)
  const doc2 = fixture()
  page(doc2, 't4').blocks.push({ id: 't4-q', type: 'p', html: 'Ask about the Website relaunch.' } as Block)
  ok(mentionsOf(doc2, buildIndex(doc2), 'web').some((x) => x.fromBlock === 't4-q'),
    'while a mention in prose is still found')

  // GRAFT: a space arriving here renames the page ids that collide, and its
  // relation values follow the rename exactly as its links do — never left
  // naming a STRANGER page of this space that holds the old id
  const host = fixture()
  const incoming = fixture()
  const plan = planGraft(host, incoming)
  const g = (id: string) => plan.pages.find((p) => p.title === TITLES[id])!
  const gv = (id: string) => (g(id).blocks.find((b) => (b as { key?: string }).key === 'project') as { value?: unknown }).value
  const newWeb = g('web').id
  const newDocs = g('docs').id
  ok(newWeb !== 'web' && newDocs !== 'docs', `the colliding project ids were renamed (${newWeb}, ${newDocs})`)
  ok(JSON.stringify(gv('t2')) === JSON.stringify([newWeb, newDocs]),
    `a grafted task's relation names the grafted projects by their NEW ids (${JSON.stringify(gv('t2'))})`)
  ok(!JSON.stringify(plan.pages.map((p) => p.blocks)).includes('"web"'), 'no grafted relation still names the host\'s "web"')
  const t3see = (g('t3').blocks.find((b) => (b as { key?: string }).key === 'see') as { value?: unknown }).value
  ok(JSON.stringify(t3see) === JSON.stringify([g('t1').id]), 'a second relation field follows the rename too')
  // an id whose page did not travel is dropped; the html still names it
  const lone = fixture()
  lone.pages = lone.pages.filter((p) => p.id !== 'docs')
  const plan2 = planGraft(fixture(), lone)
  const t2b = plan2.pages.find((p) => p.title === TITLES.t2)!.blocks.find((b) => (b as { key?: string }).key === 'project') as Block & { value?: unknown }
  ok(JSON.stringify(t2b.value) === JSON.stringify([plan2.pages.find((p) => p.title === TITLES.web)!.id]),
    `an id that did not arrive is dropped, not left to land on a host page (${JSON.stringify(t2b.value)})`)
  ok(t2b.html === 'Project: [[Website relaunch]], [[Docs overhaul]]', 'and the readable html still names it by title')
  // a field the arriving space does NOT call a relation is left alone, even
  // when the host does: its values are not ids
  const textual = fixture()
  ;(textual as { fields?: FieldSpec[] }).fields = FIELDS.filter((f) => f.key !== 'project')
  page(textual, 't1').blocks.find((b) => (b as { key?: string }).key === 'project')!.value = 'Q3 plan' as never
  const plan3 = planGraft(fixture(), textual)
  const t1b = plan3.pages.find((p) => p.title === TITLES.t1)!.blocks.find((b) => (b as { key?: string }).key === 'project') as Block & { value?: unknown }
  ok(t1b.value === 'Q3 plan', `a value the arriving space does not call a relation is untouched (${JSON.stringify(t1b.value)})`)

  // EXTRACT: a page leaving as its own space keeps the relations among the
  // pages that travel and drops the ids of pages that stayed behind
  const src = fixture()
  page(src, 'web').blocks.push({ id: 'wx', type: 'prop', key: 'see', value: ['docs', 'home'], html: 'See also: [[Docs overhaul]], [[Home]]' } as Block)
  const ex = extractSpace(src, 'projects', { docId: 'x', subtree: true })
  const wx = ex.doc.pages.find((p) => p.id === 'web')!.blocks.find((b) => b.id === 'wx') as Block & { value?: unknown }
  ok(JSON.stringify(wx.value) === '["docs"]', `an extract keeps the relation to a page that travelled and drops the rest (${JSON.stringify(wx.value)})`)
  ok(wx.html === 'See also: [[Docs overhaul]], [[Home]]', 'with the readable html untouched')
  ok(danglingIds(relCtx(ex.doc), wx.value).length === 0, 'so the extract has no dangling relation ids')
}

// ---------------------------------------------------------------------------
section('WHAT AN OLDER BUILD DOES (frozen from origin/claude/spaces-field-types @ 72a482c)')
// ---------------------------------------------------------------------------
//
// The functions a build that predates relations runs over a field whose `vt`
// it does not know — copied as they stand at 72a482c, not re-derived, so this
// keeps proving the degradation after the live code moves on. An unknown vt
// falls into the TEXT branch of each.
{
  type OldF = { key: string; label: string; vt: string; options?: Array<{ id: string; label: string }> }
  // render.ts shownValue @ 72a482c
  const oldShown = (f: OldF | undefined, value: unknown): string => {
    if (value === undefined || value === null || value === '') return '—'
    if (f?.vt === 'select') return f.options?.find((o) => o.id === String(value))?.label ?? String(value)
    if (f?.vt === 'labels') return Array.isArray(value) ? value.join(', ') : String(value)
    if (f?.vt === 'checkbox') return value === true ? 'true' : 'false'
    return String(value)
  }
  // fieldui.ts valueInput @ 72a482c for an unknown vt: input.value = String(cur ?? ''),
  // Enter → coerceValue's default branch → the trimmed text
  const oldPicker = (cur: unknown, typed?: string): { shows: string; writes: string } =>
    ({ shows: String(cur ?? ''), writes: (typed ?? String(cur ?? '')).trim() })
  // query.ts clausePasses eq / empty @ 72a482c (storedOf, isEmptyValue)
  const oldStored = (v: unknown): string[] =>
    Array.isArray(v) ? v.map(String) : (v === undefined || v === null || v === '') ? [] : [String(v)]
  const oldEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)
  // fields.ts viewRows/table columns @ 72a482c: a column for a key some row CARRIES
  const oldColumns = (doc: SpacesDoc) => (doc as { fields: FieldSpec[] }).fields.map((f) => f.key)
    .filter((k) => rows(doc).some((r) => r.values.has(k)))

  const doc = fixture()
  const v = propOf(doc, 't2', 'project')!.value
  ok(oldShown(F('project') as OldF, v) === 'web,docs', 'it SHOWS the ids as text ("web,docs") — the data is visible, not lost')
  ok(propOf(doc, 't2', 'project')!.html === 'Project: [[Website relaunch]], [[Docs overhaul]]',
    'while the html it ships to thumbnails, grep and its own Markdown export names the pages')
  const p1 = oldPicker(v)
  ok(JSON.stringify(relIds(p1.writes)) === JSON.stringify(v),
    'its text box opened and closed writes "web,docs" — which reads back here as the SAME list')
  const p2 = oldPicker(v, 'web')
  ok(JSON.stringify(relIds(p2.writes)) === '["web"]', 'typing one id there leaves a value this build reads as that page')
  for (const want of ['web', 'docs', 'nope']) {
    const old = oldStored(v).includes(want)
    const here = clausePasses(doc, new Map([['project', v]]), { key: 'project', op: 'eq', v: want })
    ok(old === here, `"Project contains ${want}" (eq) answers the same in both builds (${here})`)
  }
  ok(oldEmpty([]) === clausePasses(doc, new Map([['project', []]]), { key: 'project', op: 'empty' }),
    '"is empty" agrees for an empty list')
  ok(!oldColumns(doc).includes('progress') && !oldColumns(doc).includes('points'),
    'a rollup has no column there (no page stores it): it is simply absent, never a wrong figure')
  ok(sortRows(doc, rows(doc), [{ key: 'unknown-newer' }]).map((r) => r.page.id).join() === rows(doc).map((r) => r.page.id).join(),
    'a sort key it cannot evaluate keeps the page order (the rule a sort by rollup falls into there)')

  // parse → save → parse: model.ts keeps unknown field keys (`to`, `back`,
  // `rollup`) and array values as they are — the older build's own parser
  const parsed = parseDoc(JSON.stringify(doc))
  ok(parsed.ok && !('frozen' in parsed && parsed.frozen), 'a document with relations and rollups parses, editable')
  const again = (parsed.ok ? parsed.doc : doc) as SpacesDoc
  const twice = parseDoc(JSON.stringify(again))
  const final = (twice.ok ? twice.doc : again) as SpacesDoc
  ok(JSON.stringify((final as { fields?: unknown }).fields) === JSON.stringify((doc as { fields?: unknown }).fields),
    'the schema — `to`, `back`, `rollup` included — round-trips byte for byte')
  const vals = (d: SpacesDoc) => JSON.stringify(d.pages.flatMap((pg) => pg.blocks.filter((b) => b.type === 'prop').map((b) => [b.id, (b as { value?: unknown }).value, b.html])))
  ok(vals(final) === vals(doc), 'every relation value (arrays of ids) and its html round-trip byte for byte')
}

// ---------------------------------------------------------------------------
section('a page in the Trash (#1319) is skipped as a gone one is, and its id is kept')
// ---------------------------------------------------------------------------
{
  const d = fixture()
  ;(page(d, 'docs') as { trashed?: unknown }).trashed = { at: '2026-12-21T00:00:00Z' }
  ;(page(d, 't1') as { trashed?: unknown }).trashed = { at: '2026-12-21T00:00:00Z' }
  const c = relCtx(d)
  ok(ids(pagesOf(c, ['web', 'docs'])) === 'web', 'forward: only the page still in the space')
  ok(ids(linkedFrom(c, 'web', 'project')) === 't2', 'the way back: not from a task in the Trash')
  ok(ids(viewRows(d).filter((r) => passesFilter(d, r.values, { where: [{ key: 'project', op: 'empty' }] }, r.page)))  === 't3,t4', 'a relation naming only a page in the Trash IS empty')
  ok(JSON.stringify(propOf(d, 't2', 'project')!.value) === '["web","docs"]', 'the stored value is untouched')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
