// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The shape library's actions, with no DOM (the rig runs all of it):
// taking a selection as an entry, putting an entry on a page, finding it a
// free spot, drawing its thumbnail, and the reader's own library in this
// browser's storage. The format is libformat.ts; the panel libpanel.ts.
//
// INSERTING IS A DUPLICATE. An entry's items are landed on a scratch page and
// copied off it by model.ts duplicateItems, the very path Duplicate and Paste
// take: fresh ids, and a connector between two of the copies joins the copies.
// The caller runs it inside ONE store.change, so it is one undo step.

import {
  duplicateItems, frameMembers, isEdge, isShape, itemOf, moveItems, shapeBounds, boxesTouch, cleanItemList, NEW_ROUTER,
  type Box, type Item, type Page, type Pt,
} from './model.ts'
import { routerFor } from './scene.ts'
import { itemsBounds, pageSvg, type Measure } from './svg.ts'
import { LIB_ITEMS, cleanLibrary, cleanName, unglueOutside, type LibEntry, type Library } from './libformat.ts'
import { kindOf } from './kinds.ts'

export { cleanName }
export type { LibEntry, Library }

const round = (v: number): number => Math.round(v * 100) / 100
const GRID = 8

const scratch = (items: Item[]): Page => ({ id: 'lib', name: '', shapes: items })

/** What a selection is as an entry: the selected items, a selected frame's
 *  members, and every connector between two of them. In z-order. */
export function pickIds(page: Page, selection: ReadonlySet<string>): Set<string> {
  const ids = new Set<string>()
  for (const id of selection) {
    const it = itemOf(page, id)
    if (!it) continue
    ids.add(id)
    if (isShape(it) && it.kind === 'frame') for (const m of frameMembers(page, it)) ids.add(m.id)
  }
  for (const it of page.shapes) {
    if (isEdge(it) && it.from.el && it.to.el && ids.has(it.from.el) && ids.has(it.to.el)) ids.add(it.id)
  }
  return ids
}

/**
 * A selection as a library entry, or why not. The items are copies, moved so
 * the top left of what they draw is (0, 0); a selected connector glued to
 * something left behind keeps that end where it is drawn, as a free point.
 */
export function entryFrom(page: Page, selection: ReadonlySet<string>, router: number, name: string, now = new Date().toISOString()): LibEntry | 'empty' | 'too-big' {
  const ids = pickIds(page, selection)
  const src = page.shapes.filter((s) => ids.has(s.id))
  if (!src.length) return 'empty'
  if (src.length > LIB_ITEMS) return 'too-big'
  const route = routerFor(page.shapes, router)
  const items = JSON.parse(JSON.stringify(src)) as Item[]
  items.forEach((c, i) => {
    if (!isEdge(c)) return
    const orig = src[i]
    for (const k of ['from', 'to'] as const) {
      const e = c[k]
      if (!e.el || ids.has(e.el)) continue
      const r = route(orig as typeof c)
      const p = k === 'from' ? r.a : r.b
      c[k] = { x: round(p.x), y: round(p.y) }
    }
  })
  unglueOutside(items)
  const b = itemsBounds(scratch(items), routerFor(items, router))
  if (b) moveItems(scratch(items), new Set(items.map((s) => s.id)), -b.x, -b.y)
  return { name: cleanName(name), items, created: now }
}

/** A name to offer for an entry: its first words, else what its one shape is. */
export function suggestName(entry: LibEntry, kindName: (en: string) => string = (s) => s): string {
  const shapes = entry.items.filter(isShape)
  const words = [...shapes].sort((a, b) => a.y - b.y || a.x - b.x).map((s) => s.text?.trim()).find((x) => !!x)
  if (words) {
    const one = cleanName(words)
    return Array.from(one).length > 40 ? Array.from(one).slice(0, 39).join('').trim() + '…' : one
  }
  if (shapes.length === 1) return kindName(kindOf(shapes[0].kind).name)
  return ''
}

/** Where `box` (page px) of an entry would sit, centred on `at`, on the grid
 *  when `snap`: the offset to give its items. */
function offsetTo(box: Box, at: Pt, snap: boolean): Pt {
  const x = at.x - box.w / 2
  const y = at.y - box.h / 2
  const s = (v: number): number => (snap ? Math.round(v / GRID) * GRID : round(v))
  return { x: round(s(x) - box.x), y: round(s(y) - box.y) }
}

/** The size of what an entry draws. */
export function entrySize(entry: LibEntry, router: number): Box {
  return itemsBounds(scratch(JSON.parse(JSON.stringify(entry.items)) as Item[]), routerFor(entry.items, router)) ?? { x: 0, y: 0, w: 0, h: 0 }
}

/**
 * Put copies of an entry on `page`, centred on `at`. Fresh ids; connectors
 * among them stay glued to each other. Frames go in behind everything that is
 * not a frame, the way bringing one to the front leaves it, so a frame never
 * covers what it lands on. Returns the new ids. Run it in ONE store.change.
 */
export function insertEntry(page: Page, entry: LibEntry, at: Pt, router: number, snap = true): string[] {
  const s = scratch(JSON.parse(JSON.stringify(entry.items)) as Item[])
  unglueOutside(s.shapes)
  const box = itemsBounds(s, routerFor(s.shapes, router))
  const d = box ? offsetTo(box, at, snap) : { x: 0, y: 0 }
  const made = duplicateItems(s, new Set(s.shapes.map((x) => x.id)), d.x, d.y)
  const want = new Set(made)
  const fresh = s.shapes.filter((x) => want.has(x.id))
  const frames = fresh.filter((x) => x.kind === 'frame')
  const others = fresh.filter((x) => x.kind !== 'frame')
  const first = page.shapes.findIndex((x) => x.kind !== 'frame')
  const cut = first < 0 ? page.shapes.length : first
  page.shapes.splice(cut, 0, ...frames)
  page.shapes.push(...others)
  return made
}

/**
 * A centre for something `size` big, as near the middle of `view` as there is
 * room: the middle itself if it covers no shape, else the nearest free place
 * on rings around it, in view if there is one there, else just outside it,
 * and when the rings find nothing (a dense drawing), just past its right edge.
 * A frame is not in the way: landing in one is how a frame is filled.
 * Deterministic.
 */
export function freeSpot(page: Page, size: { w: number; h: number }, view: Box): Pt {
  const c0 = { x: view.x + view.w / 2, y: view.y + view.h / 2 }
  const margin = 16
  const RINGS = 16
  const step = Math.max(GRID * 4, Math.min(size.w, size.h) / 2 + margin)
  const reach = step * RINGS + Math.max(size.w, size.h)
  const near: Box = { x: c0.x - reach, y: c0.y - reach, w: reach * 2, h: reach * 2 }
  const boxes: Box[] = []
  for (const it of page.shapes) {
    if (!isShape(it) || it.kind === 'frame') continue
    const b = shapeBounds(it)
    if (boxesTouch(b, near)) boxes.push(b)
  }
  const at = (c: Pt): Box => ({ x: c.x - size.w / 2 - margin, y: c.y - size.h / 2 - margin, w: size.w + margin * 2, h: size.h + margin * 2 })
  const free = (c: Pt): boolean => { const r = at(c); return !boxes.some((b) => boxesTouch(b, r)) }
  if (free(c0)) return c0
  const inView = (c: Pt): boolean => c.x - size.w / 2 >= view.x && c.y - size.h / 2 >= view.y && c.x + size.w / 2 <= view.x + view.w && c.y + size.h / 2 <= view.y + view.h
  for (const inside of [true, false]) {
    for (let ring = 1; ring <= RINGS; ring++) {
      const cands: Pt[] = []
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue
        cands.push({ x: c0.x + i * step, y: c0.y + j * step })
      }
      cands.sort((a, b) => Math.hypot(a.x - c0.x, a.y - c0.y) - Math.hypot(b.x - c0.x, b.y - c0.y) || a.y - b.y || a.x - b.x)
      for (const c of cands) if ((!inside || inView(c)) && free(c)) return c
    }
  }
  // nothing free within reach (a dense drawing, zoomed out): just past the
  // right of everything, level with the middle, which covers no shape by
  // construction (the caller pans to it)
  let right = -Infinity
  for (const it of page.shapes) {
    if (!isShape(it) || it.kind === 'frame') continue
    const b = shapeBounds(it)
    right = Math.max(right, b.x + b.w)
  }
  return { x: round(right + margin * 2 + size.w / 2), y: c0.y }
}

/** An entry's thumbnail: a standalone SVG by svg.ts, the one renderer, so
 *  every word in it is escaped and every colour checked. */
export function thumbSvg(entry: LibEntry, router: number, measure: Measure): string {
  const s = scratch(entry.items)
  return pageSvg(s, routerFor(s.shapes, router), measure, { pad: 8 }).svg
}

/** The entries in the order the panel shows them: newest first. */
export function entriesOf(lib: Library | undefined): Array<[string, LibEntry]> {
  if (!lib) return []
  return Object.entries(lib).sort(([a, x], [b, y]) => (y.created ?? '').localeCompare(x.created ?? '') || (a < b ? -1 : a > b ? 1 : 0))
}

const plain = (v: string): string => v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** Does an entry answer a search? By its name or by any word on it. */
export function entryMatches(entry: LibEntry, query: string): boolean {
  const want = plain(query).split(/\s+/).filter(Boolean)
  if (!want.length) return true
  const words = plain([entry.name, ...entry.items.map((i) => (typeof i.text === 'string' ? i.text : ''))].join(' '))
  return want.every((w) => words.includes(w))
}

// ──────────────────────────────────────────────── the reader's own library

/** Where "My library" is kept: this browser's storage, for every drawing
 *  opened here. Never written into a file. */
export const MY_KEY = 'bento-draw-library'

export interface KeyStore { get(key: string): string | null; set(key: string, value: string): boolean }

/** My library as this browser has it, cleaned: anything on this origin may
 *  have written there. */
export function readMine(st: KeyStore): Library {
  const raw = st.get(MY_KEY)
  if (!raw) return {}
  let v: unknown
  try { v = JSON.parse(raw) } catch { return {} }
  const entries = v && typeof v === 'object' ? (v as { entries?: unknown }).entries : undefined
  return cleanLibrary(entries ?? {}, [], cleanItemList) ?? {}
}

/** Keep My library. False when the browser would not (storage full or off). */
export function writeMine(st: KeyStore, lib: Library): boolean {
  return st.set(MY_KEY, JSON.stringify({ v: 1, entries: lib }))
}

/** The rule set an entry of My library is drawn by when it is in no drawing. */
export const MINE_ROUTER = NEW_ROUTER

/** A key for a new entry, free in `lib`. */
export function newKey(lib: Library | undefined, mint: () => string): string {
  let k = mint()
  while (lib && Object.hasOwn(lib, k)) k = mint()
  return k
}
