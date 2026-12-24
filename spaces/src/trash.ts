// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Trash: a deleted page leaves the space and stays in the file until
// somebody empties it.
//
// PURE and DOM-FREE, so every rule below is asserted in node
// (scripts/test-spaces-trash.ts). The panel, the sidebar row and the banner on a
// trashed page are trashui.ts.
//
// THE FORMAT IS ONE FIELD ON THE PAGE, and the alternative was measured against
// it. `Page.trashed = { at, by? }` on the page that was deleted; its subpages
// carry nothing and are in the Trash because an ancestor is. Nothing moves:
// `parent` is untouched, the page keeps its place in `doc.pages`, and Restore is
// deleting the key. Recorded in docs/DECISIONS.md (2026-12-21).
//
// Why not a doc-level `trash` collection that pages move INTO — the shape
// templates.ts chose, for its own good reason (a surface that does not know the
// collection exists cannot leak it):
//
//   · COLLABORATION. A page is a CRDT node and its fields are per-key
//     last-writer-wins registers (kernel/src/sync/crdt.ts). Trashing as a field
//     is one register write: it converges, and a colleague typing in that page
//     at the same moment keeps every keystroke, because their ops land on
//     blocks that never moved. Moving the page between two arrays is a delete
//     and an insert, and the concurrent typing lands on a deleted node.
//   · OLDER BUILDS. A build that predates this shows a trashed page as an
//     ordinary page in its old place in the tree — readable, editable, and
//     round-tripped with the field intact (parseDoc keeps unknown page keys;
//     PLATFORM §3). A doc-level key is worse on both counts: the field map
//     syncs doc-level keys by ALLOWLIST (sync/crdt.ts SPACES_SHAPE), so an
//     older peer would never sync it, and its pages would be invisible there.
//
// The price is the one templates.ts names: every surface that walks
// `doc.pages` has to ask. That is paid ONCE here — `trashedIds` is the only
// answer to "is this page in the Trash", `buildIndex` takes trashed pages out of
// the tree and the backlinks, and the derived walks (search, views, tags, the
// graph, journal, mentions, exports, the agent outline) ask `livePages`.
// scripts/test-spaces-trash.ts plants one trashed page and checks every one.
//
// NOTHING IS PURGED ON ITS OWN. The file is the user's and there is no server
// with a thirty-day policy behind it; a page leaves the file only when somebody
// presses Delete forever or Empty trash, and the panel says what that frees.

import type { Block, Page, SpacesDoc } from './model.ts'
// Both pure leaves (type-only imports of model.ts), so this file stays one too.
import { designAssetKeys } from './designs.ts'
import { referencedLabels } from './footnotes.ts'
import { relIds, relationText } from './fieldkinds.ts'
import { refTarget } from './model.ts'

/** What the deleted page carries. `by` only when a live session knows a name. */
export interface TrashMark {
  /** ISO datetime the page went to the Trash ('' when a file says only `true`) */
  at: string
  /** who, when collaboration knows — never asked for */
  by?: string
}

/**
 * The mark on a page, or null when it is not a deleted page itself.
 *
 * TOLERANT, because the file may have been written by hand or by an agent: the
 * canonical `{ at, by? }`, a bare ISO string, or `true` all mean "deleted".
 * `false`, null, '' and 0 mean not. A page under a deleted page is in the Trash
 * without a mark of its own — `trashedIds` is the question for that.
 */
export function trashMark(page: Page | undefined | null): TrashMark | null {
  const v = (page as { trashed?: unknown } | undefined | null)?.trashed
  if (v === undefined || v === null || v === false || v === '' || v === 0) return null
  if (typeof v === 'string') return { at: v }
  if (typeof v === 'object' && !Array.isArray(v)) {
    const o = v as { at?: unknown; by?: unknown }
    const at = typeof o.at === 'string' ? o.at : ''
    const by = typeof o.by === 'string' && o.by.trim() ? o.by.trim().slice(0, 80) : undefined
    return by ? { at, by } : { at }
  }
  return { at: '' }
}

/** Was this page itself deleted (rather than being under one that was)? */
export const isTrashRoot = (page: Page | undefined | null): boolean => trashMark(page) !== null

const pagesOf = (doc: SpacesDoc): Page[] => (Array.isArray(doc.pages) ? doc.pages : [])

/**
 * THE ONE ANSWER to "is this page in the Trash": every deleted page and every
 * page under one, by `parent`.
 *
 * Cycle-safe — two people dragging pages onto each other can converge on
 * A.parent=B, B.parent=A (store.ts tree() records it), and the walk up must end
 * there rather than loop. A parent naming no page ends the walk too.
 */
export function trashedIds(doc: SpacesDoc): Set<string> {
  const pages = pagesOf(doc)
  const byId = new Map<string, Page>()
  for (const p of pages) if (p && typeof p.id === 'string' && !byId.has(p.id)) byId.set(p.id, p)
  const memo = new Map<string, boolean>()
  const inTrash = (id: string): boolean => {
    const known = memo.get(id)
    if (known !== undefined) return known
    const chain: string[] = []
    const seen = new Set<string>()
    let answer = false
    for (let at: string | undefined = id; at && byId.has(at) && !seen.has(at); at = byId.get(at)?.parent) {
      const m = memo.get(at)
      if (m !== undefined) { answer = m; break }
      seen.add(at)
      chain.push(at)
      if (isTrashRoot(byId.get(at))) { answer = true; break }
    }
    for (const c of chain) memo.set(c, answer)
    return answer
  }
  const out = new Set<string>()
  for (const id of byId.keys()) if (inTrash(id)) out.add(id)
  return out
}

/** Is this one page in the Trash? The same rule as `trashedIds`, for a caller with one page to ask about. */
export function inTrash(doc: SpacesDoc, page: Page): boolean {
  const seen = new Set<string>()
  for (let at: Page | undefined = page; at && !seen.has(at.id); at = at.parent ? doc.pages.find((p) => p.id === at!.parent) : undefined) {
    if (isTrashRoot(at)) return true
    seen.add(at.id)
  }
  return false
}

/** The pages a reader of the space sees: everything not in the Trash, in order. */
export function livePages(doc: SpacesDoc, trash: ReadonlySet<string> = trashedIds(doc)): Page[] {
  return trash.size ? pagesOf(doc).filter((p) => !trash.has(p.id)) : pagesOf(doc)
}

/**
 * `rootId` and every page under it that belongs to the same Trash entry: a
 * subpage that was deleted on its own is its own entry and is not counted
 * here (deleting the parent forever must not take a page the person can still
 * see listed separately). Cycle-safe; document order.
 */
export function entryPages(doc: SpacesDoc, rootId: string): string[] {
  const pages = pagesOf(doc)
  const out = [rootId]
  const seen = new Set(out)
  for (let i = 0; i < out.length; i++) {
    for (const p of pages) {
      if (p.parent === out[i] && !seen.has(p.id) && !isTrashRoot(p)) { seen.add(p.id); out.push(p.id) }
    }
  }
  const order = new Map(pages.map((p, i) => [p.id, i]))
  return out.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
}

/** One row of the Trash panel. */
export interface TrashEntry {
  page: Page
  /** ISO, '' when the file does not say */
  at: string
  by?: string
  /** pages that go and come back with it */
  subpages: number
  /** where Restore puts it: the old parent's id when that page is still in the
   *  space, '' when it would land at the top level */
  restoresUnder: string
  /** roughly what Delete forever frees, in bytes: the pages' JSON and the
   *  pictures nothing outside the Trash uses */
  bytes: number
}

/** Every Trash entry, most recently deleted first. */
export function trashEntries(doc: SpacesDoc): TrashEntry[] {
  const trash = trashedIds(doc)
  const pages = pagesOf(doc)
  const byId = new Map(pages.map((p) => [p.id, p]))
  const liveRefs = assetRefs(livePages(doc, trash))
  const out: TrashEntry[] = []
  for (const page of pages) {
    const mark = trashMark(page)
    if (!mark) continue
    const ids = entryPages(doc, page.id)
    const own = ids.map((id) => byId.get(id)).filter((p): p is Page => !!p)
    let bytes = 0
    for (const p of own) bytes += utf8(JSON.stringify(p))
    for (const k of assetRefs(own)) {
      if (liveRefs.has(k)) continue
      const v = doc.assets && Object.hasOwn(doc.assets, k) ? doc.assets[k] : undefined
      if (typeof v === 'string') bytes += v.length
    }
    out.push({
      page, at: mark.at, ...(mark.by ? { by: mark.by } : {}),
      subpages: ids.length - 1,
      restoresUnder: restoreParent(doc, page, trash),
      bytes,
    })
  }
  // newest first; an undated entry (a hand-written `true`) sorts last, and ties
  // keep document order so two readers list the same thing
  return out.map((e, i) => ({ e, i }))
    .sort((a, b) => (b.e.at > a.e.at ? 1 : b.e.at < a.e.at ? -1 : a.i - b.i))
    .map((x) => x.e)
}

/** Where a restored page goes: its old parent if that is still in the space. */
function restoreParent(doc: SpacesDoc, page: Page, trash: ReadonlySet<string>): string {
  const parent = typeof page.parent === 'string' ? page.parent : ''
  if (!parent) return ''
  if (!pagesOf(doc).some((p) => p.id === parent)) return ''
  return trash.has(parent) ? '' : parent
}

// ---- the verbs -------------------------------------------------------------
// Each one mutates `doc` and is called INSIDE one store.commit (or an agent
// Plan's apply), so each is exactly one ⌘Z. They refuse rather than half-do,
// and `dry` answers the same question without touching anything — the agent's
// plan asks first and applies later (agent.ts).

export type TrashResult<T> = ({ ok: true } & T) | { ok: false; err: string; detail?: string }

/**
 * Send a page, with everything under it, to the Trash.
 *
 * Refused when nothing would be left: a space with every page in the Trash is a
 * space that opens on a deleted page.
 */
export function trashPage(
  doc: SpacesDoc, id: string, mark: TrashMark, dry = false,
): TrashResult<{ id: string; pages: number }> {
  const pages = pagesOf(doc)
  const page = pages.find((p) => p.id === id)
  if (!page) return { ok: false, err: 'no-such-page', detail: id }
  const trash = trashedIds(doc)
  if (trash.has(id)) return { ok: false, err: 'in-trash', detail: `"${id}" is already in the Trash` }
  const going = new Set(subtreeOf(doc, id))
  if (!pages.some((p) => !trash.has(p.id) && !going.has(p.id))) {
    return { ok: false, err: 'last-page', detail: 'a space needs at least one page outside the Trash' }
  }
  const at = typeof mark.at === 'string' ? mark.at : ''
  const by = typeof mark.by === 'string' && mark.by.trim() ? mark.by.trim().slice(0, 80) : ''
  if (!dry) page.trashed = by ? { at, by } : { at }
  return { ok: true, id, pages: [...going].filter((g) => !trash.has(g)).length }
}

/**
 * Bring a Trash entry back, with its subpages.
 *
 * Back under its old parent when that page is still in the space; at the top
 * level when it is gone or is itself in the Trash (restoring into a deleted
 * page would be restoring into the Trash).
 */
export function restorePage(
  doc: SpacesDoc, id: string, dry = false,
): TrashResult<{ id: string; parent: string; pages: number }> {
  const page = pagesOf(doc).find((p) => p.id === id)
  if (!page) return { ok: false, err: 'no-such-page', detail: id }
  if (!isTrashRoot(page)) {
    return { ok: false, err: 'not-in-trash', detail: trashedIds(doc).has(id)
      ? `"${id}" is in the Trash because a page above it is — restore that one`
      : `"${id}" is not in the Trash` }
  }
  const parent = restoreParent(doc, page, trashedIds(doc))
  const pages = entryPages(doc, id).length
  if (dry) return { ok: true, id, parent, pages }
  delete page.trashed
  if (parent) page.parent = parent
  else delete page.parent
  return { ok: true, id, parent, pages }
}

/**
 * Delete a Trash entry forever: the page and the subpages that went with it.
 *
 * A subpage that was deleted on its OWN stays in the Trash as its own entry, at
 * the top level now that its parent is gone. Links to what went become plain
 * dead links, exactly as a page deleted before the Trash existed left them.
 */
export function purgePage(doc: SpacesDoc, id: string, dry = false): TrashResult<{ removed: string[] }> {
  const page = pagesOf(doc).find((p) => p.id === id)
  if (!page) return { ok: false, err: 'no-such-page', detail: id }
  if (!isTrashRoot(page)) return { ok: false, err: 'not-in-trash', detail: `"${id}" is not a Trash entry` }
  const doomed = new Set(entryPages(doc, id))
  return { ok: true, removed: dry ? [...doomed] : removePages(doc, doomed) }
}

/** Empty the Trash: every entry, forever, in one step. */
export function emptyTrash(doc: SpacesDoc, dry = false): TrashResult<{ removed: string[] }> {
  const trash = trashedIds(doc)
  if (!trash.size) return { ok: true, removed: [] }
  return { ok: true, removed: dry ? pagesOf(doc).filter((p) => trash.has(p.id)).map((p) => p.id) : removePages(doc, trash) }
}

function removePages(doc: SpacesDoc, doomed: Set<string>): string[] {
  const removed = pagesOf(doc).filter((p) => doomed.has(p.id)).map((p) => p.id)
  doc.pages = pagesOf(doc).filter((p) => !doomed.has(p.id))
  for (const p of doc.pages) if (p.parent && doomed.has(p.parent)) delete p.parent
  if (doc.home && doomed.has(doc.home)) delete doc.home
  return removed
}

/** A page and everything under it, by `parent`, cycle-safe. */
export function subtreeOf(doc: SpacesDoc, id: string): string[] {
  const pages = pagesOf(doc)
  const out = [id]
  const seen = new Set(out)
  for (let i = 0; i < out.length; i++) {
    for (const p of pages) if (p.parent === out[i] && !seen.has(p.id)) { seen.add(p.id); out.push(p.id) }
  }
  return out
}

// ---- copies for somebody else ----------------------------------------------

/** Every `asset:` key a set of pages names: covers and any block field. */
function assetRefs(pages: Page[]): Set<string> {
  const out = new Set<string>()
  const take = (v: unknown) => { if (typeof v === 'string' && v.startsWith('asset:')) out.add(v.slice(6)) }
  for (const p of pages) {
    take((p as { cover?: unknown }).cover)
    for (const b of Array.isArray(p.blocks) ? p.blocks : []) {
      for (const v of Object.values(b)) take(v)
    }
  }
  return out
}

/** Every footnote label a set of pages references — footnotes.ts's own reader,
 *  over a document holding only those pages. */
const noteRefs = (doc: SpacesDoc, pages: Page[]): Set<string> => referencedLabels({ ...doc, pages })

/** `<a href="#p/ID">label</a>` and `#p/ID/block`, however an author's tool spelled the tag. */
const PAGE_LINK = /<a\s[^>]*?href\s*=\s*(["'])#p\/(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi

/**
 * Take the Trash out of a copy that is handed to somebody else — IN PLACE, on a
 * document that is already a copy.
 *
 * A sealed reading copy and a page exported as its own space must not carry a
 * deleted page in any form: not the pages, not a picture or a footnote only
 * they used, not a card or an embed pointing at them, and not a link whose
 * target would be a page id the recipient can never open. A link becomes its
 * own words; a card or an embed of a deleted page is dropped; a relation, a
 * filter, a page type or a template that names one no longer does. A picture or a
 * note that a live page ALSO uses stays, because that page is still in the copy.
 *
 * DELETED FOREVER IS NO LESS DELETED. A relation or a card can outlive the page
 * it named (Delete forever takes the page, and the title is stored beside the
 * relation), so a name whose page is not in the file at all goes the same way.
 * `dead: false` leaves those alone, for an import, which reports them itself.
 *
 * Returns what it took, for a rig to assert on.
 */
export function dropTrash(doc: SpacesDoc, o: { dead?: boolean } = {}): { pages: number; assets: number; notes: number; refs: number } {
  if (!Array.isArray(doc.pages)) return { pages: 0, assets: 0, notes: 0, refs: 0 }
  const trash = trashedIds(doc)
  const known = new Set(pagesOf(doc).map((p) => p.id))
  const unnamed = (id: string): boolean => trash.has(id) || (o.dead !== false && !known.has(id))
  // names no page: "under" it there is nothing, as under a page in the Trash
  let nowhere = 'gone'
  while (known.has(nowhere)) nowhere += '-'
  const all = pagesOf(doc)
  const gone = all.filter((p) => trash.has(p.id))
  const kept = all.filter((p) => !trash.has(p.id))

  let refs = 0
  const unlink = (html: string): string => html.replace(PAGE_LINK, (whole, _q: string, target: string, label: string) => {
    if (!unnamed(refTarget(target, (id) => known.has(id)).page)) return whole
    refs++
    return label
  })
  const titles = new Map(kept.map((p) => [p.id, p.title]))
  const fields = (Array.isArray(doc.fields) ? doc.fields : []).filter((f) => f && typeof f === 'object')
  const relations = new Map(fields.filter((f) => f.vt === 'relation').map((f) => [f.key, f]))
  // "pages under X" keeps meaning "no pages", as it does with X in the Trash:
  // dropping the scope would show every page instead
  const scope = (o: unknown): void => {
    const v = o as { under?: unknown } | undefined
    if (v && typeof v === 'object' && typeof v.under === 'string' && v.under && unnamed(v.under)) { v.under = nowhere; refs++ }
  }
  /** a filter's or a clause's value, wherever it names a page */
  const names = (v: unknown): unknown => {
    if (typeof v === 'string') { if (!v || !unnamed(v)) return v; refs++; return nowhere }
    return Array.isArray(v) ? v.map(names) : v
  }
  const selectors = (source: unknown, filter: unknown): void => {
    scope(source)
    if (!filter || typeof filter !== 'object') return
    const flt = filter as Record<string, unknown>
    for (const c of [flt.where, flt.computed].flat()) {
      if (c && typeof c === 'object' && relations.has(String((c as { key?: unknown }).key))) (c as { v?: unknown }).v = names((c as { v?: unknown }).v)
    }
    const is = flt.is as Record<string, unknown> | undefined
    if (is && typeof is === 'object') for (const k of relations.keys()) if (Object.hasOwn(is, k)) is[k] = names(is[k])
  }
  const clean = (blocks: Block[]): Block[] => blocks.filter((b) => {
    if (!b || typeof b !== 'object') return true
    if ((b.type === 'pagelink' || b.type === 'embed') && typeof b.page === 'string' && unnamed(b.page)) { refs++; return false }
    if (typeof b.html === 'string') b.html = unlink(b.html)
    if (typeof b.caption === 'string') b.caption = unlink(b.caption)
    if (Array.isArray(b.rows)) b.rows = b.rows.map((r) => Array.isArray(r) ? r.map((c) => typeof c === 'string' ? unlink(c) : c) : r)
    // A RELATION names its pages twice: by id, and by title in the readable
    // form an older build draws. Both go.
    if (b.type === 'prop') {
      const f = relations.get(String(b.key ?? ''))
      // a field the space no longer declares still holds what it held
      const ids = f || (Array.isArray(b.value) && b.value.some((v) => typeof v === 'string' && trash.has(v))) ? relIds(b.value) : []
      const left = ids.filter((id) => !unnamed(id))
      if (left.length !== ids.length) {
        refs += ids.length - left.length
        b.value = left
        const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        const label = f ? esc(String(f.label || f.key)) : String(b.html ?? '').split(':')[0]
        b.html = `${label}: ${esc(relationText(left, (id) => titles.get(id))) || '—'}`
      }
    }
    if (b.type === 'view') selectors(b.source, b.filter)
    return true
  })
  for (const p of kept) if (Array.isArray(p.blocks)) p.blocks = clean(p.blocks)
  for (const x of Array.isArray(doc.templates) ? doc.templates : []) if (x && Array.isArray(x.blocks)) x.blocks = clean(x.blocks as Block[])
  for (const f of fields) scope((f as { to?: unknown }).to)
  for (const ty of Object.values(doc.types && typeof doc.types === 'object' ? doc.types : {})) {
    if (!ty || typeof ty !== 'object') continue
    for (const k of ['parent', 'overview'] as const) if (typeof ty[k] === 'string' && unnamed(ty[k])) { delete ty[k]; refs++ }
  }

  const periods = (doc as { periods?: unknown }).periods
  if (periods && typeof periods === 'object') {
    for (const p of Object.values(periods) as Array<{ source?: unknown; filter?: unknown } | null>) if (p && typeof p === 'object') selectors(p.source, p.filter)
  }

  // a template is still in the copy, with its cover, pictures and notes
  const stays = [...kept, ...(Array.isArray(doc.templates) ? doc.templates : []).filter((x) => x && Array.isArray(x.blocks))
    .map((x) => ({ ...x, blocks: x.blocks.filter((b) => b && typeof b === 'object') }) as unknown as Page)]
  let assets = 0
  if (doc.assets) {
    const keep = assetRefs(stays)
    // the theme's faces and a design's faces are the space's, not the Trash's
    for (const f of Array.isArray(doc.fonts) ? doc.fonts : []) if (f && typeof f.asset === 'string') keep.add(f.asset)
    for (const k of designAssetKeys(doc)) keep.add(k)
    for (const k of assetRefs(gone)) {
      if (keep.has(k)) continue
      if (Object.hasOwn(doc.assets, k)) { delete doc.assets[k]; assets++ }
    }
  }

  let notes = 0
  if (doc.footnotes && typeof doc.footnotes === 'object') {
    const keep = noteRefs(doc, stays)
    for (const k of noteRefs(doc, gone)) {
      if (keep.has(k) || !Object.hasOwn(doc.footnotes, k)) continue
      delete doc.footnotes[k]; notes++
    }
  }

  if (doc.footnotes && typeof doc.footnotes === 'object') {
    for (const [k, v] of Object.entries(doc.footnotes)) if (typeof v === 'string') doc.footnotes[k] = unlink(v)
  }

  doc.pages = kept
  for (const p of kept) if (p.parent && trash.has(p.parent)) delete p.parent
  if (doc.home && trash.has(doc.home)) delete doc.home
  return { pages: gone.length, assets, notes, refs }
}

/**
 * The document as somebody outside the Trash would see it — a COPY, leaving
 * `doc` untouched: the pages, templates, fields and types cloned, the asset and footnote tables copied one
 * level (dropTrash deletes keys from them, never edits a value).
 */
export function withoutTrash(doc: SpacesDoc, o: { dead?: boolean } = {}): SpacesDoc {
  if (o.dead === false && !trashedIds(doc).size) return doc
  const out: SpacesDoc = {
    ...doc,
    pages: JSON.parse(JSON.stringify(pagesOf(doc))) as Page[],
    ...(doc.assets ? { assets: { ...doc.assets } } : {}),
    // the places outside the pages that name one: copied whole, being edited
    ...JSON.parse(JSON.stringify({ templates: doc.templates, fields: doc.fields, types: doc.types, periods: doc.periods })) as Partial<SpacesDoc>,
    ...(doc.footnotes && typeof doc.footnotes === 'object' ? { footnotes: { ...doc.footnotes } } : {}),
  }
  dropTrash(out, o)
  return out
}

/** Bytes of a string as UTF-8, without TextEncoder for every page. */
function utf8(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3
  }
  return n
}
