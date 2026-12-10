// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — smart guides: while shapes are dragged, their box snaps to the
// edges and middles of the shapes around it, and to the spacing between them.
//
// Pure arithmetic over boxes in page coordinates, so it reads the MODEL, never
// the DOM, and a node rig pins it (scripts/test-draw-guides.ts). The canvas
// hands in the dragged selection's box where the pointer would put it and the
// boxes of the shapes on screen; this says how far to nudge it on each axis,
// and what to draw while it holds.
//
// Two kinds of match, each within `tol` page units (the canvas passes six
// screen pixels at the current zoom):
//   ALIGN    the box's left, middle or right meets another's left, middle or
//            right (and the same top to bottom);
//   SPACE    the box sits in a row (or column) of shapes with the same gap on
//            both sides, or carries on the gap the two shapes beside it
//            already have.
// The nearest match on each axis wins. Guides never change the model: they
// only move where the drag puts the shapes, and the drag is still one undo.

import type { Box } from './model.ts'

/** A guide line: `x = at` from `from` to `to` (axis 'x'), or `y = at`. */
export interface Line { axis: 'x' | 'y'; at: number; from: number; to: number }
/** An equal gap: on axis 'x' a span from `a` to `b` at height `at`. */
export interface Gap { axis: 'x' | 'y'; a: number; b: number; at: number }
export interface Snap { dx: number; dy: number; lines: Line[]; gaps: Gap[] }

interface Span { lo: number; hi: number }
const span = (b: Box, axis: 'x' | 'y'): Span => (axis === 'x' ? { lo: b.x, hi: b.x + b.w } : { lo: b.y, hi: b.y + b.h })
const anchors = (s: Span): number[] => [s.lo, (s.lo + s.hi) / 2, s.hi]
const overlaps = (a: Span, b: Span): boolean => a.lo < b.hi && b.lo < a.hi
const other = (axis: 'x' | 'y'): 'x' | 'y' => (axis === 'x' ? 'y' : 'x')

/** The best nudge along one axis, or null when nothing is within `tol`. */
function bestOn(box: Box, others: Box[], axis: 'x' | 'y', tol: number): { d: number; space: Gap[] | null } | null {
  const me = span(box, axis)
  const across = span(box, other(axis))
  let best: { d: number; space: Gap[] | null } | null = null
  const offer = (d: number, space: Gap[] | null): void => {
    if (Math.abs(d) > tol) return
    if (!best || Math.abs(d) < Math.abs(best.d) - 1e-9) best = { d, space }
  }
  // ALIGN: three anchors against three
  const mine = anchors(me)
  for (const o of others) {
    const theirs = anchors(span(o, axis))
    for (const a of mine) for (const b of theirs) offer(b - a, null)
  }
  // SPACE: the shapes in the same row (or column) as the box
  const row = others.filter((o) => overlaps(span(o, other(axis)), across))
  const mid = (me.lo + me.hi) / 2
  const before = row.filter((o) => span(o, axis).hi <= mid).sort((p, q) => span(q, axis).hi - span(p, axis).hi)
  const after = row.filter((o) => span(o, axis).lo >= mid).sort((p, q) => span(p, axis).lo - span(q, axis).lo)
  const size = me.hi - me.lo
  const at = (across.lo + across.hi) / 2
  const L = before[0], R = after[0]
  if (L && R) {
    const l = span(L, axis), r = span(R, axis)
    const lo = (l.hi + r.lo - size) / 2
    if (lo >= l.hi) offer(lo - me.lo, [{ axis, a: l.hi, b: lo, at }, { axis, a: lo + size, b: r.lo, at }])
  }
  if (L) {
    const l = span(L, axis)
    const LL = before.find((o) => span(o, axis).hi <= l.lo)
    if (LL) {
      const ll = span(LL, axis)
      const g = l.lo - ll.hi
      offer(l.hi + g - me.lo, [{ axis, a: ll.hi, b: l.lo, at }, { axis, a: l.hi, b: l.hi + g, at }])
    }
  }
  if (R) {
    const r = span(R, axis)
    const RR = after.find((o) => span(o, axis).lo >= r.hi)
    if (RR) {
      const rr = span(RR, axis)
      const g = rr.lo - r.hi
      offer(r.lo - g - size - me.lo, [{ axis, a: r.lo - g, b: r.lo, at }, { axis, a: r.hi, b: rr.lo, at }])
    }
  }
  return best
}

/** The lines to draw for `box` where it now is: every anchor it shares with
 *  another box, spanning both. */
function linesFor(box: Box, others: Box[], axis: 'x' | 'y'): Line[] {
  const out: Line[] = []
  const seen = new Set<number>()
  const me = span(box, axis)
  const across = span(box, other(axis))
  for (const a of anchors(me)) {
    let from = across.lo, to = across.hi, hit = false
    for (const o of others) {
      if (!anchors(span(o, axis)).some((b) => Math.abs(b - a) < 0.01)) continue
      const s = span(o, other(axis))
      from = Math.min(from, s.lo)
      to = Math.max(to, s.hi)
      hit = true
    }
    const key = Math.round(a * 100)
    if (hit && !seen.has(key)) { seen.add(key); out.push({ axis, at: a, from, to }) }
  }
  return out
}

/** How far to nudge `box` so it meets the shapes around it, and what to draw.
 *  `lockX` / `lockY` keep an axis where it is (Shift holds a drag to one). */
export function snapToGuides(box: Box, others: Box[], tol: number, lockX = false, lockY = false): Snap {
  const bx = lockX ? null : bestOn(box, others, 'x', tol)
  const by = lockY ? null : bestOn(box, others, 'y', tol)
  const dx = bx?.d ?? 0, dy = by?.d ?? 0
  const at: Box = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h }
  const lines: Line[] = []
  const gaps: Gap[] = []
  if (bx) { if (bx.space) gaps.push(...bx.space.map((g) => shiftGap(g, dy))); else lines.push(...linesFor(at, others, 'x')) }
  if (by) { if (by.space) gaps.push(...by.space.map((g) => shiftGap(g, dx))); else lines.push(...linesFor(at, others, 'y')) }
  return { dx, dy, lines, gaps }
}

/** A gap's marker rides across with the box's move on the other axis. */
const shiftGap = (g: Gap, by: number): Gap => ({ ...g, at: g.at + by })
