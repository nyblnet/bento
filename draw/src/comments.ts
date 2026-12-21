// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Review comments: the FORMAT and the pure actions over it. No DOM here (the
// pins, the thread and the panel are commentsui.ts), so the node rig
// (scripts/test-draw-comments.ts) runs every rule below.
//
// THE SHAPE, and why each part of it is what it is.
//
// 1. ONE DOC-LEVEL MAP, `doc.comments`, KEYED BY ID. Not a field on an item
//    and not an array on a page. bento/type keeps its threads the same way, for
//    the reason that matters here too: a thread must outlive what it points at.
//    The conversation about a box somebody deleted is the one you still need.
//    Keyed by id, the sync engine can later merge it per key (each entry its
//    own value), so two people commenting at once both land; one array would
//    be one register, and one of them would be lost.
//
// 2. A REPLY IS ITS OWN ENTRY, naming its thread in `parent`. Not an array on
//    the thread: two replies written at the same moment are two new keys and
//    never contend, and resolving a thread while somebody answers it touches
//    two different entries. The thread's own entry is the one without
//    `parent`, and only it has an anchor and `resolved`.
//
// 3. THE ANCHOR IS A PAGE AND A POINT, AND OPTIONALLY AN ITEM. `page` and
//    `x`, `y` (page coordinates) always; `el` when the thread is about an item.
//    While the item exists the pin rides on it (a shape's top right corner, a
//    connector's label point); when it is gone the pin stays at `x`, `y`,
//    which the store moves to where the item last was as it is removed
//    (`settleRemoved`). `el` is kept, so undoing the delete puts the pin back
//    on the item.
//
// 4. TEXT AND AUTHOR ARE PLAIN TEXT FROM A STRANGER. A comment arrives in a
//    file somebody mailed you. It is stored as a string, bounded here, and
//    reaches the screen only through textContent (commentsui.ts). Links are
//    not made clickable. The author is a name the commenter typed, kept by
//    their browser; it is a claim, never an identity, and nothing here or in
//    the UI takes it from the network.
//
// 5. COMMENTS ARE NOT THE DRAWING. svg.ts never reads this map, so a comment
//    cannot reach the canvas markup, an SVG export or the still in a saved
//    file. Nothing has to remember to leave them out.
//
// Field names follow the suite's comment model (slides' Comment, spaces'
// CommentEntry): `author`, `at` (ISO time), `text`, `resolved`.

import type { DrawDoc, Edge, Item, Page, Pt } from './model.ts'
import { LIMIT, isEdge, shapeBounds } from './model.ts'

export interface DrawComment {
  id: string
  /** a reply: the id of the thread it answers. A thread has none. */
  parent?: string
  /** a thread: the page it is on */
  page?: string
  /** a thread about an item: that item's id */
  el?: string
  /** a thread: where its pin is when it has no item, in page coordinates */
  x?: number
  y?: number
  /** the name the commenter gave; a claim, plain text */
  author: string
  /** ISO time it was written */
  at: string
  /** plain text, never markup */
  text: string
  /** a thread that is done */
  resolved?: boolean
  [extra: string]: unknown
}

export type CommentMap = Record<string, DrawComment>

export interface Thread {
  root: DrawComment
  replies: DrawComment[]
}

/** Entries a drawing may hold. Far beyond any review, and a file past it is
 *  bounded rather than refused: the drawing is still the person's work. */
export const MAX_COMMENTS = 2000
/** Characters kept of one comment. */
export const TEXT_MAX = 4000
/** Characters kept of a name. */
export const AUTHOR_MAX = 80
const AT_MAX = 40
/** Starts with a letter: `__proto__` and its kind can never be a key. */
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clampN = (v: number): number => Math.min(LIMIT, Math.max(-LIMIT, v))

/** A name on one line: no control characters, no line breaks, bounded. */
export function cleanAuthor(v: string): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, AUTHOR_MAX)
}

/** Comment text: line breaks kept, other control characters dropped, bounded. */
export function cleanText(v: string): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, TEXT_MAX)
}

/**
 * Read `doc.comments` as a file gave it. Total: anything at all comes in, and
 * what goes out is a map this app can draw, or undefined (no comments).
 *
 * Deterministic, like parseDoc's other repairs: two readers of one damaged
 * file keep the same entries. What is dropped or cut is said in `repaired`.
 * Keys this build does not know are kept on every entry it keeps. A reply
 * whose thread is missing is KEPT (a newer build may nest them) and simply
 * not listed.
 */
export function cleanComments(raw: unknown, repaired: string[]): CommentMap | undefined {
  if (raw === undefined) return undefined
  if (!isObj(raw)) { repaired.push('comments were not a map and were dropped'); return undefined }
  const out: CommentMap = {}
  let n = 0, dropped = 0, cut = 0
  for (const [key, v] of Object.entries(raw)) {
    if (n >= MAX_COMMENTS) { dropped++; continue }
    if (!ID.test(key) || !isObj(v) || typeof v.text !== 'string') { dropped++; continue }
    const c = v as DrawComment
    if (c.id !== key) c.id = key
    const text = cleanText(c.text)
    if (text.length !== c.text.length) cut++
    c.text = text
    const author = typeof c.author === 'string' ? cleanAuthor(c.author) : ''
    if (author !== c.author) cut++
    c.author = author
    if (typeof c.at !== 'string' || c.at.length > AT_MAX) { c.at = ''; cut++ }
    if (c.resolved !== undefined && typeof c.resolved !== 'boolean') delete c.resolved
    if (c.parent !== undefined) {
      if (typeof c.parent !== 'string' || !ID.test(c.parent) || c.parent === key) { dropped++; continue }
    } else {
      if (c.page !== undefined && typeof c.page !== 'string') delete c.page
      if (c.el !== undefined && (typeof c.el !== 'string' || !c.el)) delete c.el
      c.x = num(c.x) ? clampN(c.x) : 0
      c.y = num(c.y) ? clampN(c.y) : 0
    }
    out[key] = c
    n++
  }
  if (dropped) repaired.push(`${dropped} comment(s) could not be read and were dropped`)
  if (cut) repaired.push(`${cut} comment field(s) were cut to size`)
  return n ? out : undefined
}

// ───────────────────────────────────────────────────────────── reading

/** String order, the same in every locale (never localeCompare). */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const byTime = (a: DrawComment, b: DrawComment): number => cmp(a.at, b.at) || cmp(a.id, b.id)

/**
 * Every thread, in ONE order: by page in the drawing's page order (threads on
 * a page that is gone come last), then by time written, then by id. The pin
 * numbers, the panel and the rig all read this, so two readers number a
 * drawing's threads the same way whatever order the file stored them in.
 */
export function threadsOf(doc: Pick<DrawDoc, 'pages' | 'comments'>): Thread[] {
  const map = (doc.comments ?? {}) as CommentMap
  const pageAt = new Map(doc.pages.map((p, i) => [p.id, i]))
  const roots: DrawComment[] = []
  const replies = new Map<string, DrawComment[]>()
  for (const c of Object.values(map)) {
    if (typeof c.parent === 'string') {
      const list = replies.get(c.parent) ?? []
      list.push(c)
      replies.set(c.parent, list)
    } else roots.push(c)
  }
  const pageIx = (c: DrawComment): number => pageAt.get(c.page ?? '') ?? doc.pages.length
  roots.sort((a, b) => pageIx(a) - pageIx(b) || byTime(a, b))
  return roots.map((root) => ({ root, replies: (replies.get(root.id) ?? []).sort(byTime) }))
}

/** The threads on one page, numbered 1… in `threadsOf` order: resolved ones
 *  keep their number, so resolving a thread never renumbers the others. */
export function pageThreads(doc: Pick<DrawDoc, 'pages' | 'comments'>, pageId: string): Array<Thread & { n: number }> {
  return threadsOf(doc).filter((t) => t.root.page === pageId).map((t, i) => ({ ...t, n: i + 1 }))
}

/** Where a comment on `it` sits: a shape's top right corner (turned shapes
 *  included, by their bounds), a connector's middle between its ends. The
 *  canvas puts a connector's pin on its label point instead; this is the
 *  point kept for when the connector is gone.
 *
 *  A connector's end glued to a shape stores no point of its own (`{ el }`),
 *  so `find` names the items around it: a glued end is the middle of its
 *  shape. Null when neither end can be placed (then the stored point is the
 *  best there is); without this a deleted connector threw its pin to 0,0. */
export function itemPoint(it: Item, find?: (id: string) => Item | undefined): Pt | null {
  if (isEdge(it)) {
    const a = endPoint(it.from, find), b = endPoint(it.to, find)
    if (!a && !b) return null
    const p = a ?? b!, q = b ?? a!
    return { x: round((p.x + q.x) / 2), y: round((p.y + q.y) / 2) }
  }
  const b = shapeBounds(it)
  return { x: round(b.x + b.w), y: round(b.y) }
}

function endPoint(end: Edge['from'], find?: (id: string) => Item | undefined): Pt | null {
  const on = end.el ? find?.(end.el) : undefined
  if (on && !isEdge(on)) {
    const b = shapeBounds(on)
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  }
  return num(end.x) && num(end.y) ? { x: end.x, y: end.y } : null
}

const round = (v: number): number => Math.round(v * 100) / 100

/** Where a thread's pin is on `page`: on its item while that exists, else at
 *  its own point. `pointOf` lets the canvas say where an item is drawn. */
export function anchorOf(root: DrawComment, page: Page, pointOf?: (it: Item) => Pt | null): Pt {
  if (root.el) {
    const it = page.shapes.find((s) => s.id === root.el)
    const p = it && (pointOf ? pointOf(it) : itemPoint(it, (id) => page.shapes.find((s) => s.id === id)))
    if (p) return p
  }
  return { x: root.x ?? 0, y: root.y ?? 0 }
}

// ───────────────────────────────────────────────────────────── actions
//
// Pure edits of the map. The UI runs them inside `store.changeComments`, which
// records one undo step per call.

const mapOf = (doc: DrawDoc): CommentMap => ((doc.comments ??= {}) as CommentMap)

export interface NewComment { id: string; author: string; at: string; text: string }

/** Start a thread on `page`, at `pt`, about `el` if given. False if the
 *  drawing is full or the text is empty. */
export function addThread(doc: DrawDoc, c: NewComment & { page: string; el?: string; x: number; y: number }): boolean {
  const text = cleanText(c.text).trim()
  if (!text || !ID.test(c.id) || count(doc) >= MAX_COMMENTS) return false
  const entry: DrawComment = { id: c.id, page: c.page, x: round(clampN(c.x)), y: round(clampN(c.y)), author: cleanAuthor(c.author), at: c.at, text }
  if (c.el) entry.el = c.el
  mapOf(doc)[c.id] = entry
  return true
}

/** Answer a thread. False if there is no such thread. */
export function addReply(doc: DrawDoc, parent: string, c: NewComment): boolean {
  const map = (doc.comments ?? {}) as CommentMap
  const root = map[parent]
  const text = cleanText(c.text).trim()
  if (!root || root.parent !== undefined || !text || !ID.test(c.id) || count(doc) >= MAX_COMMENTS) return false
  mapOf(doc)[c.id] = { id: c.id, parent, author: cleanAuthor(c.author), at: c.at, text }
  return true
}

export function setResolved(doc: DrawDoc, id: string, resolved: boolean): boolean {
  const root = (doc.comments as CommentMap | undefined)?.[id]
  if (!root || root.parent !== undefined) return false
  if (resolved) root.resolved = true
  else delete root.resolved
  return true
}

/** Remove a thread and every reply to it. An emptied map leaves the drawing,
 *  so a drawing that never had comments and one whose comments were all
 *  removed save the same. */
export function removeThread(doc: DrawDoc, id: string): boolean {
  const map = doc.comments as CommentMap | undefined
  if (!map?.[id]) return false
  for (const [k, c] of Object.entries(map)) if (k === id || c.parent === id) delete map[k]
  if (!Object.keys(map).length) delete doc.comments
  return true
}

/** Remove one reply (never a thread: that is removeThread). */
export function removeReply(doc: DrawDoc, id: string): boolean {
  const map = doc.comments as CommentMap | undefined
  const c = map?.[id]
  if (!map || !c || c.parent === undefined) return false
  delete map[id]
  if (!Object.keys(map).length) delete doc.comments
  return true
}

/**
 * Items on `pageId` are leaving: every thread about one of them keeps the
 * point where that item last was, so its pin stays where the reader saw it.
 * `el` is left as it is, so an undo that brings the item back brings the pin
 * back onto it. Returns how many threads moved.
 */
export function settleRemoved(doc: Pick<DrawDoc, 'comments'>, pageId: string, gone: ReadonlyMap<string, Item>, live?: Page): number {
  const map = doc.comments as CommentMap | undefined
  if (!map || !gone.size) return 0
  // a removed connector's glued ends: the shapes as they were, gone or still here
  const find = (id: string): Item | undefined => gone.get(id) ?? live?.shapes.find((s) => s.id === id)
  let n = 0
  for (const c of Object.values(map)) {
    if (c.parent !== undefined || c.page !== pageId || !c.el) continue
    const it = gone.get(c.el)
    if (!it) continue
    const p = itemPoint(it, find)
    if (!p) continue
    c.x = p.x
    c.y = p.y
    n++
  }
  return n
}

export const count = (doc: Pick<DrawDoc, 'comments'>): number => Object.keys(doc.comments ?? {}).length
