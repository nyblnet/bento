// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — finding your way round a large board: the pure half of Find
// (findbar.ts) and of the minimap (minimap.ts). Nothing here touches the DOM,
// so scripts/test-draw-navigate.ts holds every rule below in node.
//
// FIND
//   - A label matches when the query is a plain substring of it, after both
//     are FOLDED: lower case, NFKD, combining marks dropped, every run of
//     white space one space. "Resume" finds "Résumé"; "ﬁle" finds "file".
//     Never a regular expression: a label is data, and so is a query.
//   - Matches come in READING ORDER: pages as the drawing lists them, and on a
//     page top to bottom in 40 px bands, then left to right (the order Tab
//     walks, Canvas.readingOrder). A connector's label sits where its two ends
//     meet halfway.
//   - One pass over the items, and a label is folded again only when its text
//     changed (a WeakMap on the item), so 7,000 items cost a few milliseconds
//     per keystroke.
//   - Searching never edits: it reads the document and nothing else.
//
// WHERE THE CAMERA GOES (findCamera)
//   - A match already wholly in view, at a readable zoom, does not move it,
//     unless something floats over it (`cover`: the minimap), when it is
//     centred like any other.
//   - Too large for the view at this zoom: zoom out until it fits.
//   - Below READ (0.8) and small: zoom in to READ, or to what fits if less.
//     Never further: Find does not zoom in past 1.5, or past READ at all.
//   - Otherwise only pan, to centre it. The zoom the person chose stays.
//
// THE MINIMAP (mapFrame)
//   - The map shows everything on the page and the part the camera sees, so
//     the viewport rectangle is always on the map. Page to map is one scale
//     and one offset, centred; its inverse is how a click becomes a camera.
//   - A colour from the drawing reaches the map only through mapFill, which
//     lets through safeColor()'s whitelist and nothing else.

import type { Box, DrawDoc, End, Item, Pt, Shape } from './model.ts'
import { isEdge, shapeBounds } from './model.ts'
import { KINDS, lookOf } from './kinds.ts'
import { safeColor } from './svg.ts'

// ───────────────────────────────────────────────────────────────── find

/** The form a label and a query are compared in. */
export function fold(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')
}

export interface Match { page: string; id: string }

const folded = new WeakMap<object, { text: string; f: string }>()
function foldedOf(it: Item): string {
  const text = it.text as string
  const c = folded.get(it)
  if (c && c.text === text) return c.f
  const f = fold(text)
  folded.set(it, { text, f })
  return f
}

/** The point an item is read at: a shape's top left corner, a connector's
 *  halfway point between its ends. */
function readAt(it: Item, shapes: () => Map<string, Shape>): Pt {
  if (!isEdge(it)) return { x: it.x, y: it.y }
  const end = (e: End | undefined): Pt => {
    const s = e && typeof e.el === 'string' ? shapes().get(e.el) : undefined
    if (s) return { x: s.x + s.w / 2, y: s.y + s.h / 2 }
    return { x: num(e?.x), y: num(e?.y) }
  }
  const a = end(it.from), b = end(it.to)
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Every item on every page whose label holds `query`, in reading order. */
export function findMatches(doc: DrawDoc, query: string): Match[] {
  const q = fold(query).trim()
  if (!q) return []
  const out: Match[] = []
  for (const page of doc.pages) {
    if (!Array.isArray(page?.shapes)) continue
    const hits: Array<{ id: string; at: Pt }> = []
    let byId: Map<string, Shape> | null = null
    const shapes = (): Map<string, Shape> => {
      if (!byId) { byId = new Map(); for (const s of page.shapes) if (s && !isEdge(s)) byId.set(s.id, s) }
      return byId
    }
    for (const it of page.shapes) {
      if (!it || typeof it !== 'object' || typeof it.text !== 'string' || !it.text) continue
      if (!foldedOf(it).includes(q)) continue
      hits.push({ id: it.id, at: readAt(it, shapes) })
    }
    const band = (p: Pt): number => Math.round(num(p.y) / 40)
    hits.sort((a, b) => (band(a.at) - band(b.at)) || num(a.at.x) - num(b.at.x) || num(a.at.y) - num(b.at.y))
    for (const h of hits) out.push({ page: page.id, id: h.id })
  }
  return out
}

/** Which match to start at: the first one on the open page or after it, in
 *  page order, so a search starts where the person is looking. */
export function firstFrom(matches: readonly Match[], doc: DrawDoc, pageId: string): number {
  if (!matches.length) return -1
  const order = new Map(doc.pages.map((p, i) => [p.id, i]))
  const here = order.get(pageId) ?? 0
  const i = matches.findIndex((m) => (order.get(m.page) ?? 0) >= here)
  return i < 0 ? 0 : i
}

// ─────────────────────────────────────────────────────── where to look

/** The least zoom Find leaves a small match at: a 14 px label is 11 px. */
export const READ = 0.8
/** Find never zooms in further than this to fit a match. */
export const FIND_MAX = 1.5

export interface Cam { x: number; y: number; z: number }
export interface Insets { top: number; right: number; bottom: number; left: number }

/**
 * Where the camera should go to show `box` in a view `w` × `h` screen px, or
 * null when it already shows it. `inset` is what covers the view's edges (the
 * find bar at the top, the zoom bar at the bottom). `cover` are boxes in view
 * px that float over a part of it (the minimap): a match under one is not in
 * view.
 */
export function findCamera(cam: Cam, w: number, h: number, box: Box, inset: Insets = { top: 0, right: 0, bottom: 0, left: 0 }, least = 0.05, cover: readonly Box[] = []): Cam | null {
  const W = Math.max(1, w - inset.left - inset.right)
  const H = Math.max(1, h - inset.top - inset.bottom)
  const margin = Math.min(48, W / 8, H / 8)
  const fits = Math.min((W - margin * 2) / Math.max(box.w, 1), (H - margin * 2) / Math.max(box.h, 1))
  let z = cam.z
  if (z > fits) z = Math.max(least, Math.min(fits, FIND_MAX))
  else if (z < READ) z = Math.min(READ, fits)
  if (z === cam.z) {
    const v = { x: cam.x + inset.left / z, y: cam.y + inset.top / z, w: W / z, h: H / z }
    const s = { x: (box.x - cam.x) * z, y: (box.y - cam.y) * z, w: box.w * z, h: box.h * z }
    const hidden = cover.some((c) => s.x < c.x + c.w && c.x < s.x + s.w && s.y < c.y + c.h && c.y < s.y + s.h)
    if (!hidden && box.x >= v.x && box.y >= v.y && box.x + box.w <= v.x + v.w && box.y + box.h <= v.y + v.h) return null
  }
  return {
    x: box.x + box.w / 2 - (inset.left + W / 2) / z,
    y: box.y + box.h / 2 - (inset.top + H / 2) / z,
    z,
  }
}

/** A step of a camera move toward a match at page point `at`, `k` from 0 to
 *  1, eased out. Zoom moves on a log scale, and the MATCH moves across the
 *  screen in a straight line: it never leaves the view on the way, as it would
 *  if the middle of the view travelled while the zoom lagged behind. */
export function between(a: Cam, b: Cam, k: number, at: Pt): Cam {
  const e = 1 - (1 - Math.min(1, Math.max(0, k))) ** 3
  if (e >= 1) return { ...b }
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * e)
  const s0 = { x: (at.x - a.x) * a.z, y: (at.y - a.y) * a.z }
  const s1 = { x: (at.x - b.x) * b.z, y: (at.y - b.y) * b.z }
  return { x: at.x - (s0.x + (s1.x - s0.x) * e) / z, y: at.y - (s0.y + (s1.y - s0.y) * e) / z, z }
}

// ──────────────────────────────────────────────────────────── the map

/** Page to map: `m = (p - origin) * s + offset`. */
export interface Frame { x: number; y: number; s: number; ox: number; oy: number }

/** Room around the content, as a share of its size. */
const ROOM = 0.06

/** The map of `content` (null on an empty page) and `view`, in a map of
 *  `w` × `h` px with `pad` px kept clear at each edge. */
export function mapFrame(content: Box | null, view: Box | null, w: number, h: number, pad = 6): Frame {
  const boxes: Box[] = []
  if (content) {
    const r = Math.max(content.w, content.h, 1) * ROOM
    boxes.push({ x: content.x - r, y: content.y - r, w: content.w + r * 2, h: content.h + r * 2 })
  }
  if (view) boxes.push(view)
  if (!boxes.length) boxes.push({ x: 0, y: 0, w: 1, h: 1 })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const b of boxes) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h) }
  const ew = Math.max(x1 - x0, 1), eh = Math.max(y1 - y0, 1)
  const s = Math.min(Math.max(w - pad * 2, 1) / ew, Math.max(h - pad * 2, 1) / eh)
  return { x: x0, y: y0, s, ox: (w - ew * s) / 2, oy: (h - eh * s) / 2 }
}

export const toMap = (f: Frame, p: Pt): Pt => ({ x: (p.x - f.x) * f.s + f.ox, y: (p.y - f.y) * f.s + f.oy })
export const fromMap = (f: Frame, m: Pt): Pt => ({ x: (m.x - f.ox) / f.s + f.x, y: (m.y - f.oy) / f.s + f.y })

/** The camera that puts page point `p` in the middle of a `w` × `h` view. */
export const centreOn = (p: Pt, z: number, w: number, h: number): Cam => ({ x: p.x - w / 2 / z, y: p.y - h / 2 / z, z })

/** What colour an item is on the map: its fill when it has a usable one, else
 *  its outline, else grey. Only safeColor()'s whitelist gets through. */
export function mapFill(it: Item): string {
  const look = lookOf(it)
  const none = (c: string): boolean => !c || c === 'none' || c === 'transparent'
  if (!none(look.fill)) { const c = safeColor(look.fill, ''); if (c) return c }
  if (!none(look.stroke)) { const c = safeColor(look.stroke, ''); if (c) return c }
  return '#9AA5B4'
}

/** How the minimap draws a shape (not a connector, not a frame). `fill`: a
 *  block of that colour, only for a kind this build knows that has a usable
 *  fill. `outline`: a faint outline of its bounds, for everything else: a
 *  kind from a newer build, a freehand stroke, a picture, a shape with no
 *  fill. The outline's colour is its own (whitelisted) one, or '' for the
 *  map's own ink. A solid block of an outline colour would turn a thin ink
 *  stroke into a black bar. */
export type MapMark = { fill: string } | { outline: string }
export function mapMark(it: Item): MapMark {
  if (it.kind === 'text') return { fill: '#8A96A8' }
  if (typeof it.kind !== 'string' || !Object.prototype.hasOwnProperty.call(KINDS, it.kind)) return { outline: '' }
  const look = lookOf(it)
  const none = (c: string): boolean => !c || c === 'none' || c === 'transparent'
  if (!none(look.fill)) { const c = safeColor(look.fill, ''); if (c) return { fill: c } }
  return { outline: none(look.stroke) ? '' : safeColor(look.stroke, '') }
}

/** A shape's box on the page, turned shapes by their upright bounds. */
export const boxOf = (s: Shape): Box => shapeBounds(s)
