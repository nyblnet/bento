// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Relations and rollups: a property that points at other pages, and a figure
// worked out over the pages it points at.
//
// WHAT IS IN THE FILE (docs/DECISIONS.md, 2026-12-21, "relation and rollup
// properties"). Two more `vt` words in `doc.fields`:
//
//   relation  its value, in a `prop` block, is a JSON ARRAY OF PAGE IDS, in the
//             order they were added. The field entry may carry `to` (which
//             pages it may point at: the `has` / `under` / `tag` / `type` selectors a
//             view's `source` already has) and `back` (what the target pages
//             call the way back). The readable `html` is
//             `<Label>: [[Title]], [[Title]]` — wikilinks, so a Markdown export,
//             a grep and Obsidian all read pages, not ids.
//   rollup    NOTHING is stored on any page. The field entry carries
//             `rollup: { rel, back?, of?, fn }`: over the pages relation `rel`
//             points at (or, with `back`, the pages that point HERE through
//             it), work out `fn` of their property `of`.
//
// THE WAY BACK IS COMPUTED, NEVER STORED. A two-way relation that kept a
// second copy on the target pages would be two registers under collaboration:
// one peer links A→B while another unlinks B←A, both win, and the two halves
// disagree forever. Here there is one fact — A's value names B — and B's
// "Linked from" is read off it at every render, so it cannot disagree with
// anything. gantt.ts asked for exactly this ("the edges will live on the
// PAGES, wherever the relation type puts them"): a dependency arrow is a
// relation value, and the bar it points at needs no field of its own.
//
// A MISSING PAGE IS SKIPPED, NEVER THROWN ON. A related page can be deleted, by
// you or by a peer; its id stays in the value (deleting a page must not edit
// every page that once linked to it) and every reader here walks past it.
// validate() reports it (`relation-dangling`) so an agent can tidy up.
//
// PURE and DOM-FREE: scripts/test-spaces-relation.ts loads it in node.

import { livePages, trashedIds } from './trash.ts'
import type { SpacesDoc, Page } from './model.ts'
import {
  fieldsOf, fieldByKey, optionOf, valuesOf, viewRows,
  type FieldSpec, type FieldOption, type ViewSource,
} from './fields.ts'
import { isChecked, checkWord, relIds, wikiTitle, columnsOf, columnIdOf } from './fieldkinds.ts'
import { isISO } from './journal.ts'
import { t } from './i18n.ts'

/**
 * What a rollup works out. PERMANENT words — each ships into files.
 *
 *   count      how many related pages
 *   checked    how many of them are DONE (see `isDone`)
 *   percent    the same, as a share of all of them — drawn as a progress bar
 *   sum avg min max      over a number property
 *   earliest latest      over a date property
 *   unique     every distinct value of a property, as text
 */
export const ROLLUP_FNS = [
  'count', 'checked', 'percent', 'sum', 'avg', 'min', 'max', 'earliest', 'latest', 'unique',
] as const
export type RollupFn = (typeof ROLLUP_FNS)[number]

export interface RollupSpec {
  /** the relation field it rolls up over */
  rel: string
  /** over the pages that point HERE through `rel`, rather than the ones it points at */
  back?: boolean
  /** the property of each related page it reads; not needed for `count` */
  of?: string
  fn: RollupFn
}

/** What each calculation is called. Literal t() at call time — never a map. */
export function rollupFnLabel(fn: string): string {
  switch (fn) {
    case 'count': return t('Count')
    case 'checked': return t('Count checked')
    case 'percent': return t('Percent checked')
    case 'sum': return t('Sum')
    case 'avg': return t('Average')
    case 'min': return t('Minimum')
    case 'max': return t('Maximum')
    case 'earliest': return t('Earliest date')
    case 'latest': return t('Latest date')
    case 'unique': return t('Unique values')
    default: return fn
  }
}

/** The calculations worth offering over a property of this type. */
export function rollupFnsFor(of: FieldSpec | undefined): RollupFn[] {
  if (!of) return ['count']
  const phases = !!of.options?.some((o) => o.group)
  switch (of.vt) {
    case 'checkbox': return ['count', 'checked', 'percent']
    case 'number': return ['count', 'sum', 'avg', 'min', 'max', 'unique']
    case 'date': return ['count', 'earliest', 'latest', 'unique']
    case 'select': return phases ? ['count', 'checked', 'percent', 'unique'] : ['count', 'unique']
    case 'rollup': return ['count']
    default: return ['count', 'unique']
  }
}

// ---------------------------------------------------------------------------
// the context: one walk over the document, shared by everything below
// ---------------------------------------------------------------------------

/**
 * What every question here needs, built ONCE per render (or per sort, or per
 * export): the pages by id, and — on first use per relation — who points at
 * whom. A board of 500 cards with a rollup over a back-relation would
 * otherwise walk every page for every card.
 */
export interface RelCtx {
  doc: SpacesDoc
  /** every page, the ones in the Trash included: a value keeps naming them */
  byId: Map<string, Page>
  /** the pages in the Trash, which a relation skips as it skips a gone one */
  trash: ReadonlySet<string>
  /** relation key → target page id → the pages whose value names it */
  inv: Map<string, Map<string, Page[]>>
}

export function relCtx(doc: SpacesDoc): RelCtx {
  const byId = new Map<string, Page>()
  for (const p of doc.pages) if (p && typeof p.id === 'string') byId.set(p.id, p)
  return { doc, byId, trash: trashedIds(doc), inv: new Map() }
}

/** A relation field, or undefined — by key. */
export function relationField(doc: SpacesDoc, key: string): FieldSpec | undefined {
  const f = fieldByKey(doc, key)
  return f?.vt === 'relation' ? f : undefined
}

/** Every relation field the schema declares, in its order. */
export const relationFields = (doc: SpacesDoc): FieldSpec[] => fieldsOf(doc).filter((f) => f?.vt === 'relation')

/**
 * The pages a relation value names that still EXIST, in its order. One in the
 * Trash is skipped the same way; its id stays, so Restore brings the link back.
 */
export function pagesOf(ctx: RelCtx, v: unknown): Page[] {
  const out: Page[] = []
  for (const id of relIds(v)) {
    const p = ctx.byId.get(id)
    if (p && !ctx.trash.has(id)) out.push(p)
  }
  return out
}

/** The ids a value names that are NOT pages any more. */
export function danglingIds(ctx: RelCtx, v: unknown): string[] {
  return relIds(v).filter((id) => !ctx.byId.has(id))
}

/** One page's related pages through `rel` — forward. */
export function relatedPages(ctx: RelCtx, page: Page, rel: string): Page[] {
  return pagesOf(ctx, valuesOf(page).get(rel))
}

function inverseIndex(ctx: RelCtx, rel: string): Map<string, Page[]> {
  let ix = ctx.inv.get(rel)
  if (ix) return ix
  ix = new Map()
  for (const p of ctx.doc.pages) {
    if (ctx.trash.has(p.id)) continue
    // valuesOf: a page carrying two blocks for one key is read as the LAST,
    // the rule every other reader follows
    const v = valuesOf(p).get(rel)
    if (v === undefined) continue
    for (const id of relIds(v)) {
      const list = ix.get(id)
      if (list) list.push(p)
      else ix.set(id, [p])
    }
  }
  ctx.inv.set(rel, ix)
  return ix
}

/**
 * THE WAY BACK: the pages whose `rel` names this one, in page order. Worked out
 * here, every time, from the one stored fact — see the header.
 */
export function linkedFrom(ctx: RelCtx, pageId: string, rel: string): Page[] {
  return inverseIndex(ctx, rel).get(pageId) ?? []
}

/**
 * How many relation values, on pages that are NOT in `gone`, name a page that
 * is — what deleting those pages does to relations. A delete keeps the ids
 * (see the header), but they stop showing, so the confirmation and
 * `removePage`'s `links` count them with the inline links that go dead.
 */
export function relationRefsTo(doc: SpacesDoc, gone: ReadonlySet<string>): number {
  const rels = relationFields(doc)
  if (!rels.length || !gone.size) return 0
  let n = 0
  for (const p of livePages(doc)) {
    if (!p || gone.has(p.id)) continue
    const values = valuesOf(p)
    for (const f of rels) {
      for (const id of relIds(values.get(f.key))) if (gone.has(id)) n++
    }
  }
  return n
}

/** What the target pages call the way back. */
export function backLabel(f: FieldSpec): string {
  const own = typeof f.back === 'string' ? f.back.trim() : ''
  return own || t('Linked from {field}', { field: typeof f.label === 'string' && f.label ? f.label : String(f.key) })
}

// ---------------------------------------------------------------------------
// which pages a relation may point at
// ---------------------------------------------------------------------------

/** A relation's `to`, shape-checked: only the four string selectors, or undefined.
 *  `type` (collections.ts) is a view source's fourth, so "a Project" means the
 *  same pages on a relation as on a board. */
export function scopeOf(f: FieldSpec | undefined): ViewSource | undefined {
  const to = f?.to as unknown
  if (!to || typeof to !== 'object') return undefined
  const out: ViewSource = {}
  for (const k of ['has', 'under', 'tag', 'type'] as const) {
    const v = (to as Record<string, unknown>)[k]
    if (typeof v === 'string' && v) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * The pages a relation may point at, in page order, archived ones left out.
 *
 * THE VIEW SOURCE MODEL, not a second selector language: `to` is read by
 * `viewRows` exactly as a view's `source` is, so "pages under Projects" means
 * the same thing on a relation as on a board. Absent means every page — which
 * is where the two differ, because a view with no source has always meant the
 * backlog and a relation with no scope means anything you can link to.
 */
export function targetsOf(doc: SpacesDoc, f: FieldSpec | undefined): Page[] {
  const scope = scopeOf(f)
  if (!scope) return livePages(doc).filter((p) => !p.archived)
  return viewRows(doc, scope).map((r) => r.page)
}

/** Ids a value names that its field's scope does not admit (existing pages only). */
export function outOfScope(doc: SpacesDoc, f: FieldSpec, v: unknown): string[] {
  if (!scopeOf(f)) return []
  const ok = new Set(targetsOf(doc, f).map((p) => p.id))
  const exists = new Set(doc.pages.map((p) => p.id))
  return relIds(v).filter((id) => exists.has(id) && !ok.has(id) && !doc.pages.find((p) => p.id === id)?.archived)
}

// ---------------------------------------------------------------------------
// what a value READS as
// ---------------------------------------------------------------------------

/** A title lookup over a context already built — what propHtml takes. */
export const titleIn = (ctx: RelCtx) => (id: string): string | undefined => {
  const p = ctx.byId.get(id)
  return p ? (p.title ?? '') : undefined
}

/** The titles a relation shows, joined — for a chip, a card, a deck row. */
export function relationLabel(ctx: RelCtx, v: unknown): string {
  return pagesOf(ctx, v).map((p) => p.title || t('Untitled')).join(', ')
}

/** What a relation sorts by: its titles, as one string. '' sorts last. */
export function relationSortText(ctx: RelCtx, v: unknown): string {
  return relationLabel(ctx, v)
}

/**
 * The words a value of ANY field shows on a chip, a deck row or an exported
 * card, given the document. A select's option label, a relation's titles —
 * never an id — and `undefined` for everything else, which then reads as
 * itself (fieldkinds.ts chipText).
 */
export function labelFor(ctx: RelCtx, f: FieldSpec | undefined, v: unknown): string | undefined {
  if (f?.vt === 'relation') return relationLabel(ctx, v)
  return optionOf(f, v)?.label
}

/** The title resolver propHtml takes, for this document. */
export function titleResolver(doc: SpacesDoc): (id: string) => string | undefined {
  return titleIn(relCtx(doc))
}

// ---------------------------------------------------------------------------
// rollups
// ---------------------------------------------------------------------------

/** A rollup field's definition, shape-checked — undefined when it is unusable. */
export function rollupSpecOf(f: FieldSpec | undefined): RollupSpec | undefined {
  if (f?.vt !== 'rollup') return undefined
  const r = f.rollup as unknown
  if (!r || typeof r !== 'object') return undefined
  const rel = (r as { rel?: unknown }).rel
  const fn = (r as { fn?: unknown }).fn
  const of = (r as { of?: unknown }).of
  if (typeof rel !== 'string' || !rel) return undefined
  if (typeof fn !== 'string' || !(ROLLUP_FNS as readonly string[]).includes(fn)) return undefined
  return {
    rel, fn: fn as RollupFn,
    ...((r as { back?: unknown }).back === true ? { back: true } : {}),
    ...(typeof of === 'string' && of ? { of } : {}),
  }
}

/** The pages a rollup on this page is worked out over. */
export function rollupPages(ctx: RelCtx, page: Page, spec: RollupSpec): Page[] {
  return spec.back ? linkedFrom(ctx, page.id, spec.rel) : relatedPages(ctx, page, spec.rel)
}

/**
 * Does this rollup SHOW on this page?
 *
 * A rollup is stored nowhere, so it has no prop block to say "this page has
 * one". It shows where its relation does: on a page that carries the
 * relation (even empty — "0 tasks" is an answer), or, over the way back, on a
 * page something points at.
 */
export function rollupApplies(ctx: RelCtx, page: Page, f: FieldSpec): boolean {
  const spec = rollupSpecOf(f)
  if (!spec || !relationField(ctx.doc, spec.rel)) return false
  return spec.back
    ? linkedFrom(ctx, page.id, spec.rel).length > 0
    : valuesOf(page).has(spec.rel)
}

/**
 * Is this related page DONE, for `checked` and `percent`?
 *
 * A box: ticked. A select whose options declare phases (a status): its phase
 * is `done` — so a project's progress can be its tasks' status without anyone
 * adding a box. Anything else: a value that spells yes (fieldkinds isChecked).
 */
export function isDone(f: FieldSpec | undefined, v: unknown): boolean {
  if (f?.vt === 'checkbox') return isChecked(v)
  if (f?.options?.some((o) => o.group)) return optionOf(f, v)?.group === 'done'
  return isChecked(v)
}

export interface RollupValue {
  fn: RollupFn
  /** the figure, for a count, a sum and the like; for percent, 0..1 */
  n?: number
  /** a date, for earliest / latest */
  date?: string
  /** for checked / percent: how many are done, out of how many */
  done?: number
  total?: number
  /** for unique: the distinct values, in first-seen order */
  list?: string[]
  /** nothing to show: no related pages, or none with a value */
  empty: boolean
  /** what it reads as — the header strip, a cell, the Markdown export */
  text: string
}

/** A number as people write it: no float dust, at most two decimals. */
export function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return ''
  const r = Math.round(n * 100) / 100
  return Object.is(r, -0) ? '0' : String(r)
}

/** The words one value of a property reads as, for `unique`. */
function readOne(ctx: RelCtx, f: FieldSpec | undefined, v: unknown): string[] {
  if (v === undefined || v === null || v === '') return []
  if (f?.vt === 'relation') return pagesOf(ctx, v).map((p) => p.title || t('Untitled'))
  if (f?.vt === 'checkbox') return [checkWord(v)]
  if (Array.isArray(v)) return v.map((x) => optionOf(f, x)?.label ?? String(x)).filter(Boolean)
  return [optionOf(f, v)?.label ?? String(v)]
}

/**
 * Work a rollup out on one page. Undefined when its definition is unusable
 * (no relation by that name, an unknown calculation): that is validate()'s to
 * report, and the reader's to see as nothing rather than as a wrong figure.
 */
export function rollupOf(ctx: RelCtx, page: Page, f: FieldSpec): RollupValue | undefined {
  const spec = rollupSpecOf(f)
  if (!spec || !relationField(ctx.doc, spec.rel)) return undefined
  const pages = rollupPages(ctx, page, spec)
  const of = spec.of ? fieldByKey(ctx.doc, spec.of) : undefined
  // a rollup OF a rollup would recurse without end through a cycle of
  // relations — and nobody needs it badly enough to pay for the guard
  const values = of && of.vt !== 'rollup' ? pages.map((p) => valuesOf(p).get(of.key)) : []
  const none = (fn: RollupFn): RollupValue => ({ fn, empty: true, text: '—' })
  // a calculation OF a property needs one this build can read: a missing
  // field (validate says so) or another rollup is no figure, never a 0
  if (spec.fn !== 'count' && (!of || of.vt === 'rollup')) return none(spec.fn)
  switch (spec.fn) {
    case 'count': return { fn: 'count', n: pages.length, empty: false, text: String(pages.length) }
    case 'checked':
    case 'percent': {
      const total = pages.length
      const done = values.filter((v) => isDone(of, v)).length
      if (!total) return { ...none(spec.fn), done: 0, total: 0 }
      if (spec.fn === 'checked') {
        return { fn: 'checked', n: done, done, total, empty: false,
          text: t('{n} of {total}', { n: String(done), total: String(total) }) }
      }
      const share = done / total
      return { fn: 'percent', n: share, done, total, empty: false, text: `${Math.round(share * 100)}%` }
    }
    case 'sum': case 'avg': case 'min': case 'max': {
      // an unset value is NOT zero: it is left out, so the average of 3 and
      // "not estimated" is 3, not 1.5
      const nums: number[] = []
      for (const v of values) {
        if (v === undefined || v === null || v === '' || Array.isArray(v) || typeof v === 'boolean') continue
        const n = Number(v)
        if (Number.isFinite(n)) nums.push(n)
      }
      if (!nums.length) {
        // the sum of nothing is 0 when there ARE pages, as a column total is;
        // an average, a least and a most of nothing are no figure at all
        return spec.fn === 'sum' && pages.length ? { fn: 'sum', n: 0, empty: false, text: '0' } : none(spec.fn)
      }
      const n = spec.fn === 'sum' ? nums.reduce((a, b) => a + b, 0)
        : spec.fn === 'avg' ? nums.reduce((a, b) => a + b, 0) / nums.length
          : spec.fn === 'min' ? Math.min(...nums) : Math.max(...nums)
      return { fn: spec.fn, n, empty: false, text: fmtNumber(n) }
    }
    case 'earliest': case 'latest': {
      // ISO day strings order as text, in every timezone — no Date in sight
      const days = values.filter((v): v is string => typeof v === 'string' && isISO(v)).sort()
      if (!days.length) return none(spec.fn)
      const date = spec.fn === 'earliest' ? days[0] : days[days.length - 1]
      return { fn: spec.fn, date, empty: false, text: date }
    }
    case 'unique': {
      const seen = new Set<string>()
      const list: string[] = []
      for (const v of values) {
        for (const w of readOne(ctx, of, v)) if (!seen.has(w)) { seen.add(w); list.push(w) }
      }
      return list.length ? { fn: 'unique', list, empty: false, text: list.join(', ') } : none('unique')
    }
  }
}

/** What a rollup sorts by: a figure, a date, its words — or undefined, which sorts last. */
export function rollupSortValue(ctx: RelCtx, page: Page, f: FieldSpec): number | string | undefined {
  if (!rollupApplies(ctx, page, f)) return undefined
  const r = rollupOf(ctx, page, f)
  if (!r || r.empty) return undefined
  if (r.n !== undefined) return r.n
  return r.date ?? r.text
}

// ---------------------------------------------------------------------------
// what a page shows that it does not store
// ---------------------------------------------------------------------------

/**
 * One line of a page's header strip that is WORKED OUT rather than stored:
 * the way back of a relation, or a rollup. In schema order, the way-backs
 * first — they are links, the rollups are figures about links.
 */
export type Computed =
  | { kind: 'back'; field: FieldSpec; label: string; pages: Page[] }
  | { kind: 'rollup'; field: FieldSpec; label: string; value: RollupValue }

export function computedOf(ctx: RelCtx, page: Page): Computed[] {
  const out: Computed[] = []
  const all = fieldsOf(ctx.doc)
  for (const f of all) {
    if (f?.vt !== 'relation' || typeof f.key !== 'string') continue
    const pages = linkedFrom(ctx, page.id, f.key)
    if (pages.length) out.push({ kind: 'back', field: f, label: backLabel(f), pages })
  }
  for (const f of all) {
    if (f?.vt !== 'rollup' || !rollupApplies(ctx, page, f)) continue
    const value = rollupOf(ctx, page, f)
    if (value) out.push({ kind: 'rollup', field: f, label: String(f.label ?? f.key), value })
  }
  return out
}

// ---------------------------------------------------------------------------
// boards
// ---------------------------------------------------------------------------

/**
 * A board's columns, grouped by a relation: one per page it can point at.
 *
 * With a scope, EVERY page in it, empty or not — the board of projects shows
 * the project nobody has started, because that is a place to drop a card.
 * Without one, every page some card points at (a column per page in the
 * space would be a board nobody could read). Page order, then a last column
 * for the cards that point at nothing, whose id is '' — dropping a card there
 * clears its relation.
 */
export function relationColumns(ctx: RelCtx, f: FieldSpec, values: Array<Map<string, unknown>>): FieldOption[] {
  const want = new Set<string>()
  if (scopeOf(f)) for (const p of targetsOf(ctx.doc, f)) want.add(p.id)
  for (const v of values) for (const p of pagesOf(ctx, v.get(f.key))) want.add(p.id)
  const cols: FieldOption[] = ctx.doc.pages
    .filter((p) => want.has(p.id))
    .map((p) => ({ id: p.id, label: p.title || t('Untitled') }))
  cols.push({ id: '', label: t('No {field}', { field: String(f.label ?? f.key) }) })
  return cols
}

/** Does a card belong in this column? A card names several pages, so it can be in several. */
export function inColumn(ctx: RelCtx, v: unknown, colId: string): boolean {
  const pages = pagesOf(ctx, v)
  return colId === '' ? pages.length === 0 : pages.some((p) => p.id === colId)
}

/**
 * A card dragged from column `from` to column `to`: the value it takes, or
 * null when nothing changes.
 *
 * MOVED, not copied: `from` is replaced by `to` in place, so a task in
 * "Website" and "Launch" dragged from Website to Docs is in Docs and Launch.
 * The "no page" column clears the relation, because a card there is a card
 * that points at nothing.
 */
export function dropRelation(cur: unknown, from: string | undefined, to: string): string[] | null {
  const ids = relIds(cur)
  if (to === '') return ids.length ? [] : null
  if (from === to) return null
  const at = from ? ids.indexOf(from) : -1
  let next: string[]
  if (at >= 0) {
    next = ids.slice()
    next.splice(at, 1, to)
    next = next.filter((id, i) => next.indexOf(id) === i)
  } else {
    next = ids.includes(to) ? ids : [...ids, to]
  }
  return next.join('\u001f') === ids.join('\u001f') ? null : next
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/** A relation's Markdown: its pages as wikilinks, as they are called NOW. */
export function relationMd(ctx: RelCtx, v: unknown): string {
  const titles = pagesOf(ctx, v).map((p) => wikiTitle(p.title || t('Untitled')))
  return titles.length ? titles.join(', ') : '—'
}

/**
 * The lines a page's worked-out properties export as, after its header:
 * `**Linked from Project:** [[Task]]`, `**Progress:** 50%`. Readable in any
 * Markdown viewer and Obsidian-native, and read back as prose.
 */
export function computedMd(ctx: RelCtx, page: Page): string[] {
  return computedOf(ctx, page).map((c) =>
    `**${c.label}:** ${c.kind === 'back' ? c.pages.map((p) => wikiTitle(p.title || t('Untitled'))).join(', ') : c.value.text}`)
}

// ---------------------------------------------------------------------------
// exports: a board read top to bottom (Markdown, a deck)
// ---------------------------------------------------------------------------

/**
 * How an EXPORTED board seats a row and names its group — in the board's own
 * column order. One answer for every field type, so the Markdown export and
 * the deck cannot disagree with the screen: a select's options, a box's two
 * columns, a relation's pages (a card that names two is seated by the first
 * and named by both — an export lists each row once).
 */
export function exportGroups(
  ctx: RelCtx, field: FieldSpec | undefined, values: Array<Map<string, unknown>>,
  /** the columns of a field that declares none: a text formula's (formula.ts formulaColumns) */
  worked?: FieldOption[],
): { seat: (v: unknown) => number; label: (v: unknown) => string | undefined } {
  if (field?.vt === 'relation') {
    const cols = relationColumns(ctx, field, values)
    const at = new Map(cols.map((c, i) => [c.id, i]))
    return {
      seat: (v) => at.get(pagesOf(ctx, v)[0]?.id ?? '') ?? Number.MAX_SAFE_INTEGER,
      label: (v) => relationLabel(ctx, v) || cols[cols.length - 1].label,
    }
  }
  const cols = columnsOf(field) ?? worked ?? []
  const at = new Map(cols.map((c, i) => [c.id, i]))
  return {
    seat: (v) => at.get(columnIdOf(field, v)) ?? Number.MAX_SAFE_INTEGER,
    label: (v) => cols.find((c) => c.id === columnIdOf(field, v))?.label,
  }
}
