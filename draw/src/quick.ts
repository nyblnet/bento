// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Quick-connect: grow a flowchart one step at a time.
//
// A shape that is selected (or hovered) shows an arrow outside each side.
// Clicking one, or pressing Ctrl/Cmd and an arrow key, adds a copy of the
// shape in that direction, joined to it by an elbow connector, as ONE undo
// step. Alt and an arrow key walks to the neighbour joined that way.
//
// Everything here is PURE: no DOM, no clock, no random source except the ids
// the caller passes in. The canvas wires it; scripts/test-draw-quick.ts holds
// it to its rules.
//
// THE RULES.
//
// 1. WHICH SHAPES. Any shape that is not a frame and not free text, and is not
//    locked. A frame holds a diagram rather than being a step of one, and free
//    text left empty removes itself, which would leave a connector to nothing.
//    Sticky notes are included: a row of notes joined by arrows is a flow.
//
// 2. WHERE THE COPY GOES. QUICK_GAP (80 px, ten grid steps) past the source's
//    side, its middle on the source's middle line, so a source on the grid
//    gives a copy on the grid and a row stays a row. The copy is upright
//    whatever the source's turn, and has its size, kind and look, never its
//    words, its lock or its id.
//
// 3. A SPOT THAT IS TAKEN. A spot is taken when it comes within GRID * 2 of a
//    shape that is not a frame (a frame may hold the copy). When the source
//    already has a neighbour joined to it in that direction, the next copy is
//    stacked beside them, across the direction: one further across, then one
//    the other way, and so on. Otherwise, and when the whole column is taken,
//    the copy steps further along the direction. Deterministic: the same page
//    always gives the same spot, whatever order its shapes are stored in.
//
// 4. THE COPY IS SHOWN. Once it is made the camera moves the least it must,
//    zoom untouched, so the copy and its open label sit inside the view with
//    a margin (and above a phone's bottom bar): on a phone a copy to the
//    right is usually past the screen's edge.

import { isEdge, isShape, shapeBounds, type Box, type Edge, type End, type Item, type Page, type Pt, type Shape, type Side } from './model.ts'

export const QUICK_GAP = 80
/** How close another shape may come to a new copy: two grid steps. */
export const QUICK_CLEAR = 16
/** How far a search goes before it settles for the last spot it tried. */
const MAX_ALONG = 40
const MAX_ACROSS = 8

export const SIDE_LIST: readonly Side[] = ['top', 'right', 'bottom', 'left']
export const OPPOSITE: Readonly<Record<Side, Side>> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' }
/** The unit step each side points in, page coordinates (y down). */
export const STEP: Readonly<Record<Side, Pt>> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }

/** The side an arrow key points to. */
export const sideOfKey = (key: string): Side | null =>
  key === 'ArrowUp' ? 'top' : key === 'ArrowRight' ? 'right' : key === 'ArrowDown' ? 'bottom' : key === 'ArrowLeft' ? 'left' : null

/**
 * The page direction a shape's own `side` faces once the shape is turned by
 * `rot` degrees, to the nearest quarter turn (half a quarter turns forward).
 * A turned shape's right arrow sits below it at 90 degrees, so its copy goes
 * below, not to the right.
 */
export function turnSide(side: Side, rot = 0): Side {
  const k = Math.round(rot / 90)
  return SIDE_LIST[(((SIDE_LIST.indexOf(side) + k) % 4) + 4) % 4]
}

/** The shape's own side that faces page direction `dir` when it is turned by
 *  `rot`: the inverse of turnSide, so a connector to a copy that way leaves
 *  from the side that faces it. */
export function sideFacingDir(dir: Side, rot = 0): Side {
  const k = Math.round(rot / 90)
  return SIDE_LIST[(((SIDE_LIST.indexOf(dir) - k) % 4) + 4) % 4]
}

/** Rule 1: may this item grow a quick connection? */
export const quickable = (it: Item | null | undefined): it is Shape =>
  !!it && isShape(it) && it.kind !== 'frame' && it.kind !== 'text' && !it.locked

const mid = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 })
const r2 = (v: number): number => Math.round(v * 100) / 100

/** Shapes that can be in the way of a box: a superset is fine. */
export type Near = (box: Box) => Iterable<Shape>

/** A `Near` that looks at every shape on a page: for the rig, and for pages
 *  without an index. */
export const scanNear = (page: Page): Near => () => page.shapes.filter(isShape)

/** Every shape joined to `id` by a connector, either way round, once each, in
 *  page order. */
export function linkedShapes(page: Page, id: string): Shape[] {
  const ids = new Set<string>()
  for (const it of page.shapes) {
    if (!isEdge(it)) continue
    if (it.from.el === id && it.to.el && it.to.el !== id) ids.add(it.to.el)
    if (it.to.el === id && it.from.el && it.from.el !== id) ids.add(it.from.el)
  }
  return page.shapes.filter((s): s is Shape => isShape(s) && ids.has(s.id))
}

/** How far `p` lies past `src`'s middle toward `side`, and how far across. */
function along(src: Box, side: Side, p: Pt): { a: number; c: number } {
  const m = mid(src)
  const d = STEP[side]
  const dx = p.x - m.x, dy = p.y - m.y
  return { a: dx * d.x + dy * d.y, c: d.x ? dy : dx }
}

/** Is `box` clear of every shape `near` knows, frames and `skip` aside? */
export function isFree(box: Box, near: Near, skip?: ReadonlySet<string>): boolean {
  const g = grow(box, QUICK_CLEAR)
  for (const s of near(g)) {
    if (s.kind === 'frame' || skip?.has(s.id)) continue
    // touching only at the margin's very edge is still room
    if (overlaps(g, shapeBounds(s))) return false
  }
  return true
}

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Rule 2 and 3: the box a quick copy of `src` takes toward `side`.
 *
 * `linked` is what `linkedShapes` gives for the source. Only those lying
 * toward `side` count as its neighbours there.
 */
export function quickBox(src: Shape, side: Side, near: Near, linked: readonly Shape[] = [], gap = QUICK_GAP): Box {
  const sb = shapeBounds(src)
  const m = mid(sb)
  const d = STEP[side]
  const w = src.w, h = src.h
  // the size along the direction and across it, of the source's drawn box
  // and of the copy
  const srcAlong = d.x ? sb.w : sb.h
  const cpAlong = d.x ? w : h
  const cpAcross = d.x ? h : w
  const siblings = linked.some((s) => s.id !== src.id && along(sb, side, mid(shapeBounds(s))).a > srcAlong / 2)
  const skip = new Set([src.id])
  let last: Box | null = null
  for (let col = 0; col < MAX_ALONG; col++) {
    const dist = srcAlong / 2 + gap + cpAlong / 2 + col * (cpAlong + gap)
    for (let k = 0; k <= (siblings ? MAX_ACROSS * 2 : 0); k++) {
      // 0, +1, -1, +2, -2, …: right or down first
      const n = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2)
      const across = n * (cpAcross + gap / 2)
      const cx = m.x + d.x * dist + (d.x ? 0 : across)
      const cy = m.y + d.y * dist + (d.y ? 0 : across)
      const box = { x: r2(cx - w / 2), y: r2(cy - h / 2), w, h }
      if (isFree(box, near, skip)) return box
      last = box
    }
  }
  return last!
}

/** The side of `b` that faces a point travelling from `a`: the dominant axis
 *  of the move decides, so a copy dropped below and a little right is met
 *  from above. */
export function facing(a: Pt, b: Pt): Side {
  const dx = b.x - a.x, dy = b.y - a.y
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'left' : 'right'
  return dy > 0 ? 'top' : 'bottom'
}

/** The box for a copy dropped at page point `p` at the end of a drag from an
 *  arrow, centred there (`snap` rounds its corner to the grid). Null when it
 *  would land on the source: the caller then places it by the rules instead. */
export function dropBox(src: Shape, p: Pt, snap: (v: number) => number): Box | null {
  const box = { x: snap(p.x - src.w / 2), y: snap(p.y - src.h / 2), w: src.w, h: src.h }
  const sb = shapeBounds(src)
  return overlaps(grow(box, QUICK_CLEAR / 2), sb) ? null : box
}

/** Keys a copy never takes from its source (rule 2). */
const NOT_COPIED = new Set(['id', 'x', 'y', 'w', 'h', 'rot', 'text', 'locked'])

/** A copy of `src` in `box`: same kind, size and look; no words, turn or lock. */
export function cloneShape(src: Shape, box: Box, id: string): Shape {
  const out: Shape = { id, kind: src.kind, x: box.x, y: box.y, w: box.w, h: box.h }
  for (const [k, v] of Object.entries(src)) {
    if (NOT_COPIED.has(k) || v === undefined) continue
    ;(out as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(v)) as unknown
  }
  return out
}

/** Room kept between what is shown and the edge of the view, in page units. */
export interface Margins { left: number; top: number; right: number; bottom: number }

/**
 * Rule 4: the least pan (the view's new top left corner) that puts `b` inside
 * `v` less `m`. Each axis on its own: a box already inside keeps that axis
 * still; one wider or taller than the room left is lined up with its start
 * (the left or top edge), where a label is read from.
 */
export function panToShow(v: Box, b: Box, m: Margins): Pt {
  const axis = (v0: number, vw: number, lo: number, hi: number, b0: number, bw: number): number => {
    const a = v0 + lo, z = v0 + vw - hi
    if (bw > z - a || b0 < a) return v0 + (b0 - a)
    if (b0 + bw > z) return v0 + (b0 + bw - z)
    return v0
  }
  return { x: axis(v.x, v.w, m.left, m.right, b.x, b.w), y: axis(v.y, v.h, m.top, m.bottom, b.y, b.h) }
}

/** The middle of a shape's side on the page, its turn included: where a glued
 *  end falls back to if the shape is ever gone. */
export function sideMid(s: Shape, side: Side): Pt {
  const u = side === 'left' ? 0 : side === 'right' ? 1 : 0.5
  const v = side === 'top' ? 0 : side === 'bottom' ? 1 : 0.5
  const cx = s.x + s.w / 2, cy = s.y + s.h / 2
  const x = s.x + s.w * u - cx, y = s.y + s.h * v - cy
  const r = ((s.rot ?? 0) * Math.PI) / 180
  return { x: Math.round(cx + x * Math.cos(r) - y * Math.sin(r)), y: Math.round(cy + x * Math.sin(r) + y * Math.cos(r)) }
}

/** An elbow connector (the default route, so it is not written) from `src`'s
 *  `side` to `dst`'s `toSide`, glued at both ends. `rot` is the turn the
 *  source's sides are read by (0 under rule set 1). */
export function joinEdge(id: string, src: Shape, side: Side, dst: Shape, toSide: Side, rot = src.rot ?? 0): Edge {
  const end = (s: Shape, sd: Side): End => ({ el: s.id, side: sd, ...sideMid(s, sd) })
  return { id, kind: 'edge', from: end({ ...src, rot }, side), to: end(dst, toSide) }
}

/**
 * The whole quick connection as one edit of `page`: a copy of `src` toward
 * page direction `side` and a connector to it. `box` overrides where the copy goes (a drop).
 * Returns what was added; the caller wraps it in one store change.
 */
export function quickConnect(page: Page, src: Shape, side: Side, ids: { shape: string; edge: string }, near: Near, box?: Box, rot = src.rot ?? 0): { shape: Shape; edge: Edge } {
  const b = box ?? quickBox(src, side, near, linkedShapes(page, src.id))
  const shape = cloneShape(src, b, ids.shape)
  const toSide = box ? facing(mid(shapeBounds(src)), mid(b)) : OPPOSITE[side]
  // `side` is a page direction; on a turned shape the connector leaves from
  // the shape's own side that faces it (`rot` is 0 under rule set 1, which
  // meets a turned shape as if it were upright)
  const edge = joinEdge(ids.edge, src, sideFacingDir(side, rot), shape, toSide, rot)
  page.shapes.push(shape, edge)
  return { shape, edge }
}

/**
 * Alt+arrow: the shape joined to `src` that lies nearest toward `side`, or
 * null. Only shapes whose middle is past the source's middle that way count;
 * being off to the side costs twice what being further costs, so the one
 * straight ahead wins over a nearer one at an angle. Ties go to page order.
 */
export function toward(src: Shape, side: Side, linked: readonly Shape[]): Shape | null {
  const sb = shapeBounds(src)
  let best: Shape | null = null
  let bestScore = Infinity
  for (const s of linked) {
    if (s.id === src.id) continue
    const { a, c } = along(sb, side, mid(shapeBounds(s)))
    if (!(a > 0)) continue
    const score = a + Math.abs(c) * 2
    if (score < bestScore) { best = s; bestScore = score }
  }
  return best
}
