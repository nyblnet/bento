// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Drag out to create: what an arrow pulled onto empty paper offers, and what
// choosing one adds.
//
// Pull a quick-connect arrow (quick.ts) onto empty paper and let go: a small
// picker opens there (droppicker.ts) listing a few kinds. Choosing one adds a
// shape of that kind centred where the arrow was let go, joined to the source
// by a connector, as ONE undo step. Nothing is added while the picker is open.
//
// Everything here is PURE: no DOM, no clock, no storage. The picker reads and
// writes the viewer's recent kinds itself and hands the list in;
// scripts/test-draw-drop.ts holds this file to its rules.
//
// THE RULES.
//
// 1. WHAT IS OFFERED, in this order, each kind once, at most PICK_MAX: the
//    source's own kind (always first, even a kind this build does not know:
//    it is then copied as it is, the way quick-connect copies it); then the
//    viewer's most recent choices, newest first; then DEFAULT_PICKS. Never a
//    frame (it holds a diagram, it is not a step of one) and never free text
//    (a connector is never glued to free text, and free text left empty
//    removes itself, which would leave a connector to nothing).
//
// 2. RECENT KINDS are the viewer's, never the document's: a list of kind names
//    this build knows and offers, newest first, at most RECENT_MAX. Whatever
//    storage hands back is read as untrusted: anything that is not such a list
//    is dropped item by item, never thrown on.
//
// 3. THE BOX. The source's own kind keeps the source's size (as a quick copy
//    does); another kind takes its default size. Centred on the drop point,
//    its corner snapped. A box that would come within QUICK_CLEAR / 2 of the
//    source is pushed straight out along the line from the source's middle,
//    on the axis that line mostly runs along, until it is clear.
//
// 4. THE SHAPE. The source's kind is a quick copy (cloneShape: kind, size and
//    look; never words, turn, lock or id). Another kind carries nothing from
//    the source: a decision drawn in a process's colours would be a guess at
//    what the author meant, and its kind's defaults are what the shapes menu
//    gives. Upright either way.
//
// 5. THE CONNECTOR leaves from the source's side the arrow was on and meets
//    the new shape's side that faces the source (quick.ts facing), glued at
//    both ends, elbow (no route stored). The shape and the connector go into
//    the page together; the caller wraps that in one store change.

import { KINDS, kindOf } from './kinds.ts'
import { isShape, shapeBounds, type Box, type Edge, type Page, type Pt, type Shape, type Side } from './model.ts'
import { QUICK_CLEAR, cloneShape, facing, joinEdge, sideFacingDir, sideMid } from './quick.ts'

/** How many kinds the picker shows: one row of eight, or two of four. */
export const PICK_MAX = 8
/** How many of the viewer's own choices are remembered. */
export const RECENT_MAX = 4
/** What fills the rest of the picker: the steps of a flowchart first. */
export const DEFAULT_PICKS: readonly string[] = ['rect', 'decision', 'terminator', 'ellipse', 'sticky', 'data', 'document', 'round']

/** Rule 1: may a kind be offered (and remembered)? Only kinds this build
 *  knows, never a frame or free text. */
export const pickable = (kind: unknown): kind is string =>
  typeof kind === 'string' && Object.hasOwn(KINDS, kind) && kind !== 'frame' && kind !== 'text'

/** Rule 1: the kinds the picker offers for a source of kind `src`. */
export function pickerKinds(src: string, recent: readonly string[]): string[] {
  const out: string[] = [src]
  for (const k of [...recent, ...DEFAULT_PICKS]) {
    if (out.length >= PICK_MAX) break
    if (pickable(k) && !out.includes(k)) out.push(k)
  }
  return out
}

/** Rule 2: the recent kinds in whatever storage gave back (a JSON string, or
 *  null), kept only as far as it is a list of kinds this build offers. */
export function readRecent(raw: string | null): string[] {
  let v: unknown
  try { v = raw ? JSON.parse(raw) : [] } catch { return [] }
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const k of v) {
    if (out.length >= RECENT_MAX) break
    if (pickable(k) && !out.includes(k)) out.push(k)
  }
  return out
}

/** Rule 2: the recent kinds after `kind` was chosen: it first, each once. */
export function noteRecent(recent: readonly string[], kind: string): string[] {
  const out: string[] = pickable(kind) ? [kind] : []
  for (const k of recent) if (out.length < RECENT_MAX && pickable(k) && !out.includes(k)) out.push(k)
  return out
}

/** The size a new shape of `kind` takes when dropped from `src` (rule 3). */
export function dropSize(src: Shape, kind: string): { w: number; h: number } {
  if (kind === src.kind) return { w: src.w, h: src.h }
  const k = kindOf(kind)
  return { w: k.w, h: k.h }
}

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Rule 3: the box a shape of `kind` takes when an arrow of `src` is let go at
 * page point `p`. `grid` is the snapping step, 0 when the grid is off (the
 * corner is then kept to two decimals, as an unsnapped drag keeps it).
 */
export function kindDropBox(src: Shape, kind: string, p: Pt, grid: number): Box {
  const { w, h } = dropSize(src, kind)
  const near = (v: number): number => (grid ? Math.round(v / grid) * grid : Math.round(v * 100) / 100)
  const up = (v: number): number => (grid ? Math.ceil(v / grid - 1e-9) * grid : Math.ceil(v * 100) / 100)
  const down = (v: number): number => (grid ? Math.floor(v / grid + 1e-9) * grid : Math.floor(v * 100) / 100)
  const box: Box = { x: near(p.x - w / 2), y: near(p.y - h / 2), w, h }
  const sb = shapeBounds(src)
  const m = QUICK_CLEAR / 2
  const room: Box = { x: sb.x - m, y: sb.y - m, w: sb.w + m * 2, h: sb.h + m * 2 }
  if (!overlaps(box, room)) return box
  const dx = p.x - (sb.x + sb.w / 2), dy = p.y - (sb.y + sb.h / 2)
  // pushed out on the axis the drop mostly lies along; a drop on the very
  // middle goes right, the way a reader's eye goes on
  if (Math.abs(dx) >= Math.abs(dy)) return { ...box, x: dx >= 0 ? up(room.x + room.w) : down(room.x - w) }
  return { ...box, y: dy >= 0 ? up(room.y + room.h) : down(room.y - h) }
}

/** Rule 4: the new shape in `box`. */
export function kindShape(src: Shape, kind: string, box: Box, id: string): Shape {
  if (kind === src.kind) return cloneShape(src, box, id)
  return { id, kind, x: box.x, y: box.y, w: box.w, h: box.h }
}

/** Rule 5: where the connector to a shape in `box` ends, as a free point:
 *  the middle of the box's side that faces the source. The picker draws its
 *  pending connector to it. */
export function dropEnd(src: Shape, box: Box): Pt {
  const sb = shapeBounds(src)
  const side = facing({ x: sb.x + sb.w / 2, y: sb.y + sb.h / 2 }, { x: box.x + box.w / 2, y: box.y + box.h / 2 })
  return sideMid({ id: '', kind: 'rect', ...box }, side)
}

/**
 * Rules 4 and 5, as one edit of `page`: a shape of `kind` in `box`, joined
 * from `src`'s arrow toward page direction `side` (read by turn `rot`, as
 * quick.ts reads it). Returns what was added.
 */
export function dropConnect(page: Page, src: Shape, side: Side, kind: string, box: Box, ids: { shape: string; edge: string }, rot = src.rot ?? 0): { shape: Shape; edge: Edge } {
  const shape = kindShape(src, kind, box, ids.shape)
  const sb = shapeBounds(src)
  const toSide = facing({ x: sb.x + sb.w / 2, y: sb.y + sb.h / 2 }, { x: box.x + box.w / 2, y: box.y + box.h / 2 })
  const edge = joinEdge(ids.edge, src, sideFacingDir(side, rot), shape, toSide, rot)
  page.shapes.push(shape, edge)
  return { shape, edge }
}

/** Is `id` still a shape on `page` that an arrow may grow from? (The picker
 *  can outlive its source: an undo, a peer, a page switch.) */
export const stillThere = (page: Page, id: string): Shape | null => {
  const s = page.shapes.find((x) => x.id === id)
  return s && isShape(s) && s.kind !== 'frame' && s.kind !== 'text' && !s.locked ? s : null
}
