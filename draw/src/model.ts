// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The bento/draw document model. THIS IS THE FORMAT.
//
// One file is one drawing: a list of pages, each an unbounded canvas holding
// one array of items. The JSON below is what sits in `#bento-doc` and what a
// saved file keeps.
//
// FIVE RULES THE SHAPE FOLLOWS.
//
// 1. EVERYTHING ON A PAGE IS ONE ARRAY. Shapes, sticky notes, frames, free
//    text and connectors are all entries of `page.shapes`, and array order is
//    z-order. One array is one child list for the sync engine
//    (`shape('pages', 'shapes', 'text')`), so order, liveness and position
//    merge the way slide elements do.
//
// 2. PROPERTIES ARE FLAT. Each (item, key) is one last-writer-wins register,
//    so `x`, `y`, `w`, `h`, `fill` are separate keys: two people moving and
//    recolouring one shape both land. A value that must change as a unit (a
//    connector end, the waypoint list) is one key on purpose.
//
// 3. A LABEL IS PLAIN TEXT. `text` is never HTML and is never parsed as HTML:
//    it is drawn as SVG text built from escaped characters. Formatting is per
//    item (size, weight, alignment, colour). Nothing an importer or a peer
//    supplies can become markup.
//
// 4. A CONNECTOR'S DRAWN PATH IS NOT STORED. An edge holds its two ends, a
//    routing style and optional waypoints; router.ts derives the geometry, the
//    same on every machine. Moving a shape with fifty edges is one edit. The
//    price is that the routing rules are part of the format: the drawing
//    records which rules draw it (`router`), and a released rule set is never
//    changed, only added to.
//
// 5. NOTHING ABOUT THE VIEWER IS HERE. Pan, zoom, the open page, the selected
//    tool and the grid toggle are the reader's (viewer.ts), exactly as locale
//    and theme are. Coordinates are page pixels, y down, with no page size: a
//    drawing renders identically for everyone who opens it.
//
// Formats are additive (docs/PLATFORM.md §3): every key this build does not
// know is kept through load and save, on the document, a page and an item.

import { cleanInk } from './ink.ts'
import { cleanAssets, cleanImageItem } from './images.ts'
import type { BlobRef, CollabCreds } from '../../kernel/src/sync/crdt.ts'
import { cleanComments, type CommentMap } from './comments.ts'
import { cleanLibrary, type Library } from './libformat.ts'

export const FORMAT = 'bento/draw'
export const VERSION = 1
/** The newest routing rules this build can draw (router.ts, router2.ts). */
export const ROUTER = 2
/** The rules a new drawing is given. Not a synonym: a later build may know
 *  rules it does not hand out yet. A file that names none gets 1, always. */
export const NEW_ROUTER = 2

export type Side = 'top' | 'right' | 'bottom' | 'left'
export type RouteKind = 'straight' | 'elbow' | 'curve'
export type Tip = 'none' | 'arrow' | 'triangle' | 'dot' | 'diamond' | 'bar'
export type Dash = 'solid' | 'dashed' | 'dotted'
export type Align = 'left' | 'center' | 'right'

/** What every item may carry. Absent = the kind's default (kinds.ts). */
export interface ItemBase {
  id: string
  /** Names how the item is drawn: a built-in kind (kinds.ts) or 'edge'. An
   *  unknown kind is kept and drawn as a rectangle. */
  kind: string
  text?: string
  fill?: string
  stroke?: string
  /** stroke width, px */
  sw?: number
  dash?: Dash
  /** label colour */
  color?: string
  /** label size, px */
  size?: number
  bold?: boolean
  align?: Align
  opacity?: number
  /** how a shape's inside is painted: 'none' | 'semi' | 'solid' | 'hatch';
   *  absent, or a word this build does not know = as `fill` says */
  fillStyle?: string
  /** 'sketch' = drawn by hand; absent, or another word = clean */
  look?: string
  locked?: boolean
  /** The group it belongs to: every item with the same string is one group.
   *  Members are computed, never listed (arrange.ts). Added after the first
   *  slice: an older build keeps it and ignores it. */
  group?: string
  [extra: string]: unknown
}

/** A shape, sticky note, frame or free text: something with a box. */
export interface Shape extends ItemBase {
  x: number
  y: number
  w: number
  h: number
  /** degrees, clockwise, about the box centre */
  rot?: number
  /** kind 'ink' only: the stroke's points, x, y, pressure, fitted to the box
   *  when drawn (ink.ts) */
  ink?: number[]
  /** kind 'ink' only: 'highlighter', or absent for a pen */
  brush?: string
}

/**
 * One end of a connector.
 *
 * `el` glues it to a shape. With `el` alone the end rides the shape's outline
 * toward the other end; `side` pins the middle of a side; `at` pins a point in
 * fractions of the box ([0.5, 0] is the top middle). Without `el` it is the
 * free point (`x`, `y`). When the glued shape no longer exists the end falls
 * back to (`x`, `y`), which is why a glued end keeps them too.
 */
export interface End {
  el?: string
  side?: Side
  at?: [number, number]
  x?: number
  y?: number
}

export interface Edge extends ItemBase {
  kind: 'edge'
  from: End
  to: End
  /** absent = 'elbow' */
  route?: RouteKind
  /** waypoints the route passes through: x0, y0, x1, y1, … */
  pts?: number[]
  /** tips; absent = none at the start, 'arrow' at the end */
  start?: Tip
  end?: Tip
  /** where the label sits along the route, 0…1; absent = 0.5 */
  labelAt?: number
}

export type Item = Shape | Edge

export const isEdge = (i: Item): i is Edge => i.kind === 'edge'
export const isShape = (i: Item): i is Shape => i.kind !== 'edge'

export interface Page {
  id: string
  name: string
  /** canvas colour; absent = the app's paper colour */
  bg?: string
  shapes: Item[]
  [extra: string]: unknown
}

export interface DrawDoc {
  format: typeof FORMAT
  version: number
  /** Stable identity, minted once. Never regenerated. */
  docId: string
  title: string
  created?: string
  modified?: string
  /** Which routing rules draw this file (rule 4). */
  router: number
  pages: Page[]
  /** Pictures, by the SHA-256 of their bytes: data: URLs (images.ts). */
  assets?: Record<string, string>
  /** assets too large to ride in a sync message, by reference (kernel blobs) */
  blobs?: Record<string, BlobRef>
  /** Live collaboration: the room, its key and this copy's capability. The
   *  file IS the capability; it is the open file's own and never content
   *  (docclass.ts). Dormant until the person starts sharing. */
  collab?: CollabCreds
  /** A reading copy: opens locked. */
  readonly?: boolean
  template?: boolean
  /** Review comments, keyed by id (comments.ts). Not part of the drawing:
   *  never drawn, exported or in the still. */
  comments?: CommentMap
  /** The shape library kept in this drawing (libformat.ts). Added after the
   *  first slice: an older build keeps it and ignores it. */
  library?: Library
  [extra: string]: unknown
}

// ───────────────────────────────────────────────────────────────────── ids

const rand = (): string => {
  const b = new Uint8Array(8)
  crypto.getRandomValues(b)
  let s = ''
  for (const x of b) s += x.toString(36).padStart(2, '0')
  return s.slice(0, 10)
}

export const uid = (prefix = 's'): string => `${prefix}${rand()}`

export function newDocId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `doc-${rand()}${rand()}`
}

/** The first page of every drawing, and the one a repair restores. A FIXED id:
 *  two replicas that repair an emptied drawing at the same moment must make
 *  the same page. */
export const FIRST_PAGE = 'p-1'

export function emptyDoc(title = 'Untitled drawing'): DrawDoc {
  const now = new Date().toISOString()
  return {
    format: FORMAT, version: VERSION, docId: newDocId(), title,
    created: now, modified: now, router: NEW_ROUTER,
    pages: [{ id: FIRST_PAGE, name: 'Page 1', shapes: [] }],
  }
}

// ───────────────────────────────────────────────────────────────── loading

/**
 * What in a drawing is newer than this build, if anything. THE ONE CHECK: a
 * drawing it answers for may be looked at and never edited, by whatever way it
 * arrived. Store (store.ts) asks it for the drawing a file opens with and for
 * every drawing that would replace one.
 */
export const frozenBy = (doc: { version: number; router: number }): 'version' | 'router' | undefined =>
  doc.version > VERSION ? 'version' : doc.router > ROUTER ? 'router' : undefined

export type ParseResult =
  | { ok: true; doc: DrawDoc; repaired: string[]; frozen?: 'version' | 'router' }
  | { ok: false; err: 'empty' | 'json' | 'format' | 'shape'; detail: string }

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Largest coordinate or size kept: far beyond any drawing, well inside what
 *  CSS and SVG place exactly. */
export const LIMIT = 1e7
const clampN = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

function cleanEnd(v: unknown): End {
  if (!isObj(v)) return { x: 0, y: 0 }
  const e = v as End
  if (e.el !== undefined && (typeof e.el !== 'string' || !e.el)) delete e.el
  if (e.side !== undefined && !['top', 'right', 'bottom', 'left'].includes(e.side)) delete e.side
  if (e.at !== undefined && !(Array.isArray(e.at) && e.at.length === 2 && num(e.at[0]) && num(e.at[1]))) delete e.at
  if (e.at) e.at = [clampN(e.at[0], 0, 1), clampN(e.at[1], 0, 1)]
  e.x = num(e.x) ? clampN(e.x, -LIMIT, LIMIT) : 0
  e.y = num(e.y) ? clampN(e.y, -LIMIT, LIMIT) : 0
  return e
}

/** A position-derived id that nothing earlier in the list holds. The file may
 *  already use the derived name (a drawing repaired once, then damaged again),
 *  and a repair that hands out a taken id has made the duplicate it was fixing.
 *  Still deterministic: the suffix depends only on what came before. */
function freeId(base: string, taken: ReadonlySet<string>): string {
  let id = base
  while (taken.has(id)) id += 'x'
  return id
}

/**
 * Read a drawing out of the embedded block.
 *
 * THE LOAD CONTRACT: only a block that is truly EMPTY may become a new
 * drawing. Anything else that fails to read is somebody's work, and replacing
 * it with a fresh one would be a loss the first save makes permanent, so every
 * other failure is reported and the caller refuses to open.
 *
 * Repairs are the ones a drawing cannot work without (an id every item needs,
 * a finite box, two ends on an edge), are DETERMINISTIC (position-derived, so
 * two readers of one damaged file repair it the same way), and are reported.
 * Nothing else is touched: unknown keys stay where they are.
 */
export function parseDoc(text: string): ParseResult {
  if (!text.trim()) return { ok: false, err: 'empty', detail: '' }
  let raw: unknown
  try { raw = JSON.parse(text) } catch (e) {
    return { ok: false, err: 'json', detail: `The drawing inside this file is not readable JSON (${(e as Error).message}).` }
  }
  if (!isObj(raw)) return { ok: false, err: 'shape', detail: 'The drawing inside this file is not an object.' }
  if (raw.format !== FORMAT) {
    const f = typeof raw.format === 'string' ? raw.format : 'unknown'
    return { ok: false, err: 'format', detail: `This file holds a "${f}" document, which bento/draw does not open.` }
  }
  if (!Array.isArray(raw.pages)) {
    return { ok: false, err: 'shape', detail: 'This drawing has no page list, so there is nothing to show.' }
  }
  const repaired: string[] = []
  const doc = raw as unknown as DrawDoc
  if (!num(doc.version)) { doc.version = VERSION; repaired.push('version') }
  if (!num(doc.router)) { doc.router = 1; repaired.push('router') }
  if (typeof doc.title !== 'string') { doc.title = 'Untitled drawing'; repaired.push('title') }
  if (typeof doc.docId !== 'string' || !doc.docId) { doc.docId = newDocId(); repaired.push('docId') }

  const pageIds = new Set<string>()
  const pages: Page[] = []
  doc.pages.forEach((p, pi) => {
    if (!isObj(p)) { repaired.push(`page ${pi} was not an object and was dropped`); return }
    const page = p as Page
    if (typeof page.id !== 'string' || !page.id || pageIds.has(page.id)) { page.id = freeId(`p-r${pi}`, pageIds); repaired.push(`page ${pi} id`) }
    pageIds.add(page.id)
    if (typeof page.name !== 'string' || !page.name) { page.name = `Page ${pi + 1}`; repaired.push(`page ${pi} name`) }
    if (!Array.isArray(page.shapes)) { page.shapes = []; repaired.push(`page ${pi} shapes`) }
    const ids = new Set<string>()
    const items: Item[] = []
    page.shapes.forEach((s, si) => {
      if (!isObj(s)) { repaired.push(`item ${pi}/${si} was not an object and was dropped`); return }
      const it = s as Item
      if (typeof it.id !== 'string' || !it.id || ids.has(it.id)) { it.id = freeId(`s-r${pi}-${si}`, ids); repaired.push(`item ${pi}/${si} id`) }
      ids.add(it.id)
      if (typeof it.kind !== 'string' || !it.kind) { it.kind = 'rect'; repaired.push(`item ${pi}/${si} kind`) }
      if (it.text !== undefined && typeof it.text !== 'string') { it.text = String(it.text); repaired.push(`item ${pi}/${si} text`) }
      cleanImageItem(it, `${pi}/${si}`, repaired)
      if (isEdge(it)) {
        for (const k of ['from', 'to'] as const) {
          // an end that is not an object is replaced by a free point, which is
          // a repair like any other: the person is told the line came loose
          if (!isObj(it[k])) repaired.push(`edge ${pi}/${si} ${k}`)
          it[k] = cleanEnd(it[k])
        }
        if (it.pts !== undefined && !(Array.isArray(it.pts) && it.pts.length % 2 === 0 && it.pts.every(num))) {
          delete it.pts
          repaired.push(`edge ${pi}/${si} waypoints`)
        }
      } else {
        const sh = it as Shape
        for (const k of ['x', 'y'] as const) {
          if (!num(sh[k])) { sh[k] = 0; repaired.push(`item ${pi}/${si} ${k}`) }
          sh[k] = clampN(sh[k], -LIMIT, LIMIT)
        }
        for (const k of ['w', 'h'] as const) {
          if (!num(sh[k]) || sh[k] <= 0) { sh[k] = 120; repaired.push(`item ${pi}/${si} ${k}`) }
          sh[k] = clampN(sh[k], 1, LIMIT)
        }
        if (sh.rot !== undefined && !num(sh.rot)) delete sh.rot
        if (sh.kind === 'ink' && sh.ink !== undefined) {
          // a stroke's points are bounded and whole, so drawing one cannot hang
          const ink = cleanInk(sh.ink)
          if (ink !== sh.ink) {
            if (ink) sh.ink = ink
            else delete sh.ink
            repaired.push(`item ${pi}/${si} ink`)
          }
        }
      }
      items.push(it)
    })
    page.shapes = items
    pages.push(page)
  })
  doc.pages = pages
  cleanAssets(doc, repaired)
  if (doc.library !== undefined) {
    const lib = cleanLibrary(doc.library, repaired, cleanItemList)
    if (lib) doc.library = lib
    else delete doc.library
  }
  if (!doc.pages.length) {
    doc.pages.push({ id: FIRST_PAGE, name: 'Page 1', shapes: [] })
    repaired.push('the drawing had no page; an empty one was added')
  }
  if ('comments' in doc) {
    const comments = cleanComments(doc.comments, repaired)
    if (comments) doc.comments = comments
    else delete doc.comments
  }
  // A newer build's file opens, locked: this build may not understand what it
  // would be rewriting, or cannot draw its connectors the way it was drawn.
  const frozen = frozenBy(doc)
  return frozen ? { ok: true, doc, repaired, frozen } : { ok: true, doc, repaired }
}

/**
 * Items that are not on a page (the shape library's) cleaned by THE loop a
 * page's items are, so they obey every rule a page item does, including any a
 * later build adds there. Deterministic, like every repair.
 */
export function cleanItemList(items: unknown[]): { items: Item[]; repaired: string[] } {
  const got = parseDoc(JSON.stringify({
    format: FORMAT, version: VERSION, router: ROUTER, title: '', docId: 'items',
    pages: [{ id: FIRST_PAGE, name: 'Items', shapes: items }],
  }))
  return got.ok ? { items: got.doc.pages[0].shapes, repaired: got.repaired } : { items: [], repaired: ['the items could not be read'] }
}

// ───────────────────────────────────────────────────────────────── reading

export interface Box { x: number; y: number; w: number; h: number }

export const pageOf = (doc: DrawDoc, id: string): Page | undefined => doc.pages.find((p) => p.id === id)

export const itemOf = (page: Page, id: string): Item | undefined => page.shapes.find((s) => s.id === id)

export function shapeOf(page: Page, id: string | undefined): Shape | undefined {
  if (!id) return undefined
  const it = itemOf(page, id)
  return it && isShape(it) ? it : undefined
}

/** The axis-aligned bounds of a shape, its rotation included. */
export function shapeBounds(s: Shape): Box {
  const r = ((s.rot ?? 0) * Math.PI) / 180
  if (!r) return { x: s.x, y: s.y, w: s.w, h: s.h }
  const c = Math.abs(Math.cos(r))
  const n = Math.abs(Math.sin(r))
  const w = s.w * c + s.h * n
  const h = s.w * n + s.h * c
  return { x: s.x + s.w / 2 - w / 2, y: s.y + s.h / 2 - h / 2, w, h }
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const b of boxes) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export const boxesTouch = (a: Box, b: Box): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h

export const boxInside = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h

/**
 * The shapes a frame holds: every shape whose centre is inside it, other
 * frames included when they are wholly inside.
 *
 * COMPUTED, never stored. A stored parent would make "drag a shape out of a
 * frame" a move between two lists, which a merge expresses as delete plus
 * insert and which loses a concurrent edit to the moved shape.
 */
export function frameMembers(page: Page, frame: Shape): Shape[] {
  const out: Shape[] = []
  for (const it of page.shapes) {
    if (!isShape(it) || it.id === frame.id) continue
    if (it.kind === 'frame') { if (boxInside(it, frame)) out.push(it); continue }
    const cx = it.x + it.w / 2
    const cy = it.y + it.h / 2
    if (cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h) out.push(it)
  }
  return out
}

/** Every edge with an end glued to one of `ids`. */
export function edgesOf(page: Page, ids: ReadonlySet<string>): Edge[] {
  const out: Edge[] = []
  for (const it of page.shapes) {
    if (isEdge(it) && ((it.from.el && ids.has(it.from.el)) || (it.to.el && ids.has(it.to.el)))) out.push(it)
  }
  return out
}

// ───────────────────────────────────────────────────────────────── actions
//
// Pure functions over a page. The store runs them inside a change, the rigs
// run them directly, and `window.bento` exposes the same ones.

const round = (v: number): number => Math.round(v * 100) / 100

export function addItem<T extends Item>(page: Page, item: T): T {
  page.shapes.push(item)
  return item
}

/** Move shapes by (dx, dy). Free edge ends and waypoints move when BOTH the
 *  edge's ends travel (glued to a moved shape, or the edge itself is listed),
 *  so a selection keeps its shape; an edge with one end elsewhere re-routes. */
export function moveItems(page: Page, ids: ReadonlySet<string>, dx: number, dy: number): void {
  if (!dx && !dy) return
  for (const it of page.shapes) {
    if (isShape(it)) {
      if (ids.has(it.id)) { it.x = round(it.x + dx); it.y = round(it.y + dy) }
      continue
    }
    const rides = (e: End): boolean => (e.el ? ids.has(e.el) : ids.has(it.id))
    const a = rides(it.from)
    const b = rides(it.to)
    if (a) { it.from = { ...it.from, x: round((it.from.x ?? 0) + dx), y: round((it.from.y ?? 0) + dy) } }
    if (b) { it.to = { ...it.to, x: round((it.to.x ?? 0) + dx), y: round((it.to.y ?? 0) + dy) } }
    if (a && b && it.pts?.length) it.pts = it.pts.map((v, i) => round(v + (i % 2 ? dy : dx)))
  }
}

/**
 * Remove items. An edge glued to a removed shape is NOT removed: its end
 * becomes a free point where `where` says it was drawn, so deleting a box
 * never silently deletes somebody's arrows.
 */
export function removeItems(page: Page, ids: ReadonlySet<string>, where?: (edge: Edge, end: 'from' | 'to') => { x: number; y: number } | null): void {
  for (const it of page.shapes) {
    if (!isEdge(it) || ids.has(it.id)) continue
    for (const k of ['from', 'to'] as const) {
      const e = it[k]
      if (!e.el || !ids.has(e.el)) continue
      const p = where?.(it, k)
      it[k] = { x: round(p?.x ?? e.x ?? 0), y: round(p?.y ?? e.y ?? 0) }
    }
  }
  page.shapes = page.shapes.filter((s) => !ids.has(s.id))
}

/** Copies of `ids` offset by (dx, dy), with fresh ids. An edge between two
 *  copied shapes joins the copies; an edge to a shape left behind keeps
 *  pointing at the original. A copy carries no dot votes. Returns the new
 *  ids, in z-order. */
export function duplicateItems(page: Page, ids: ReadonlySet<string>, dx: number, dy: number): string[] {
  const map = new Map<string, string>()
  const src = page.shapes.filter((s) => ids.has(s.id))
  for (const s of src) map.set(s.id, uid(isEdge(s) ? 'e' : 's'))
  // copies of a group are a new group of their own, never more of the old one;
  // one member copied alone is a group of one, which is no group: it has none
  const count = new Map<string, number>()
  for (const s of src) if (typeof s.group === 'string') count.set(s.group, (count.get(s.group) ?? 0) + 1)
  const groups = new Map<string, string>()
  for (const [g, n] of count) if (n > 1) groups.set(g, uid('g'))
  const made: string[] = []
  for (const s of src) {
    const c = JSON.parse(JSON.stringify(s)) as Item
    c.id = map.get(s.id)!
    if (typeof c.group === 'string') { const g = groups.get(c.group); if (g) c.group = g; else delete c.group }
    // a copy is a new card: the dots were given to the original (workshop.ts)
    delete c.votes
    if (isEdge(c)) {
      for (const k of ['from', 'to'] as const) {
        const e = c[k]
        if (e.el && map.has(e.el)) e.el = map.get(e.el)
        e.x = round((e.x ?? 0) + dx)
        e.y = round((e.y ?? 0) + dy)
      }
      if (c.pts) c.pts = c.pts.map((v, i) => round(v + (i % 2 ? dy : dx)))
    } else {
      c.x = round(c.x + dx)
      c.y = round(c.y + dy)
    }
    page.shapes.push(c)
    made.push(c.id)
  }
  return made
}

/** Re-stack `ids` to the front or the back, keeping their order among
 *  themselves. Frames stay behind everything that is not a frame when sent to
 *  the front, so a frame never covers what it holds. */
export function restack(page: Page, ids: ReadonlySet<string>, to: 'front' | 'back'): boolean {
  const moved = page.shapes.filter((s) => ids.has(s.id))
  if (!moved.length) return false
  const rest = page.shapes.filter((s) => !ids.has(s.id))
  const frames = moved.filter((s) => s.kind === 'frame')
  const others = moved.filter((s) => s.kind !== 'frame')
  let next: Item[]
  if (to === 'back') next = [...moved, ...rest]
  else {
    const firstNonFrame = rest.findIndex((s) => s.kind !== 'frame')
    const cut = firstNonFrame < 0 ? rest.length : firstNonFrame
    next = [...rest.slice(0, cut), ...frames, ...rest.slice(cut), ...others]
  }
  const same = next.every((s, i) => s === page.shapes[i])
  page.shapes = next
  return !same
}

export function addPage(doc: DrawDoc, name?: string): Page {
  const page: Page = { id: uid('p'), name: name?.trim() || `Page ${doc.pages.length + 1}`, shapes: [] }
  doc.pages.push(page)
  return page
}

/** Remove a page. The last one cannot be removed: a drawing with nowhere to
 *  draw is not one. */
export function removePage(doc: DrawDoc, id: string): boolean {
  if (doc.pages.length <= 1 || !doc.pages.some((p) => p.id === id)) return false
  doc.pages = doc.pages.filter((p) => p.id !== id)
  return true
}

export const itemCount = (doc: DrawDoc): number => doc.pages.reduce((n, p) => n + p.shapes.length, 0)

/**
 * The drawing as text: per page, each shape with what it connects to. The
 * text alternative for a reader who cannot see the canvas, and what the
 * outline reads from.
 */
export function describe(doc: DrawDoc): string {
  const out: string[] = [`# ${doc.title}`]
  for (const page of doc.pages) {
    out.push('', `## ${page.name}`)
    const name = (id: string | undefined): string => {
      const s = shapeOf(page, id)
      return s ? (s.text?.trim().replace(/\s+/g, ' ') || s.kind) : 'a free point'
    }
    for (const it of page.shapes) {
      if (isEdge(it)) continue
      const label = it.text?.trim().replace(/\s+/g, ' ') || '(no text)'
      const outs = page.shapes.filter((e): e is Edge => isEdge(e) && e.from.el === it.id)
      const to = outs.map((e) => name(e.to.el) + (e.text?.trim() ? ` (${e.text.trim()})` : ''))
      out.push(`- ${label} [${it.kind}]${to.length ? `: connects to ${to.join(', ')}` : ''}`)
    }
  }
  return out.join('\n')
}

/**
 * Make `next` carry the open file's identity and mode. Used wherever content
 * arrives that is not a file being opened: Replace from JSON, a snapshot this
 * browser kept. Content may change; who the file is, whether it is a reading
 * copy and any capability it carries may not.
 */
export function keepIdentity(next: DrawDoc, live: DrawDoc): DrawDoc {
  const n = next as Record<string, unknown>
  const l = live as Record<string, unknown>
  n.docId = live.docId
  for (const k of ['readonly', 'template', 'collab']) {
    if (l[k] === undefined) delete n[k]
    else n[k] = l[k]
  }
  return next
}

// ───────────────────────────────────────────────────── derived geometry
//
// What router.ts hands back for one edge. NEVER stored (rule 4): it is here
// only so the modules that read a route share one description of it.

export interface Pt { x: number; y: number }

export interface Routed {
  /** the two end points, in page coordinates */
  a: Pt
  b: Pt
  /** the route as path data, in page coordinates */
  d: string
  /** the route as a polyline: exact for straight and elbow routes, a close
   *  flattening for a curve. Hit testing and the label position read this. */
  flat: Pt[]
  /** unit vectors: the direction the route LEAVES `a`, and the direction it is
   *  travelling as it ARRIVES at `b`. A tip is drawn against these. */
  da: Pt
  db: Pt
  /** the point at `labelAt` along the route */
  label: Pt
  /** the bounds of the route */
  box: Box
  /** the area the route depends on, when shapes it is not glued to can change
   *  it (rule set 2's elbows): nothing that moves outside it can */
  reach?: Box
}
