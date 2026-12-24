// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — where something added without a place lands: a pasted
// picture, pasted text (sticky notes) or pasted items, a picture chosen from
// a file.
//
// RULES
//   - Under the pointer, when the pointer is over the canvas and moved there
//     lately: the reader pointed at the spot (Canvas.placeFor).
//   - Otherwise near the middle of the view, but never ON the drawing: the
//     free spot nearest the middle, found here. Pasting a screenshot must not
//     bury the diagram under it. The canvas counts a spot outside the view as
//     taken (an addition nobody sees arrive is lost), so with no room in view
//     it lands in the middle, as before.
//   - DETERMINISTIC. The same drawing and view give the same spot: the
//     candidates are a fixed grid around the middle, tried nearest first, ties
//     broken by a fixed turn order, never by chance or timing.
//   - What counts as taken is the caller's (`taken`, which asks the canvas's
//     spatial index), so this file is pure and its rig is a node one.

import type { Box, Pt } from './model.ts'

/** How lately the pointer must have moved over the canvas for an addition to
 *  land under it. */
export const POINTER_FRESH_MS = 60_000

/** The grid offsets tried around the middle, nearest first, and for the same
 *  distance in a fixed turn (from straight right, clockwise on screen). Made
 *  once per ring count. */
const orders = new Map<number, Array<[number, number]>>()
function order(rings: number): Array<[number, number]> {
  let o = orders.get(rings)
  if (o) return o
  o = []
  for (let j = -rings; j <= rings; j++) for (let i = -rings; i <= rings; i++) o.push([i, j])
  const turn = ([i, j]: [number, number]): number => { const a = Math.atan2(j, i); return a < 0 ? a + Math.PI * 2 : a }
  o.sort((a, b) => (a[0] ** 2 + a[1] ** 2) - (b[0] ** 2 + b[1] ** 2) || turn(a) - turn(b))
  orders.set(rings, o)
  return o
}

/**
 * The centre for a `w` × `h` group near `centre` whose box (with `margin`
 * round it) `taken` says is clear: `centre` itself when it is, else the
 * nearest clear spot on a grid around it. The grid's step follows the size,
 * so a large picture searches as far, in its own terms, as a small note.
 * When nothing within reach is clear, `centre`.
 */
export function freeSpot(centre: Pt, w: number, h: number, taken: (b: Box) => boolean, opts: { rings?: number; margin?: number } = {}): Pt {
  const rings = opts.rings ?? 24
  const margin = opts.margin ?? 16
  const sw = Number.isFinite(w) && w > 0 ? w : 1, sh = Number.isFinite(h) && h > 0 ? h : 1
  // a quarter of the larger side: fine enough to find the gap beside a
  // diagram in a bounded view (half the size stepped over it)
  const step = Math.max(20, Math.ceil(Math.max(sw, sh) / 4 / 20) * 20)
  for (const [i, j] of order(rings)) {
    const c = { x: centre.x + i * step, y: centre.y + j * step }
    const box = { x: c.x - sw / 2 - margin, y: c.y - sh / 2 - margin, w: sw + margin * 2, h: sh + margin * 2 }
    if (!taken(box)) return c
  }
  return centre
}

/** Do two boxes overlap (touching edges do not)? */
export const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
