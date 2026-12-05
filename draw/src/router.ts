// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Router 1: the rules that turn a stored connector into a drawn path. (Rule
// set 2 is router2.ts, and `routeEdge` below chooses between them.)
//
// A file does not keep a connector's geometry (model.ts rule 4). It keeps the
// two ends, a routing style and optional waypoints, and THIS module derives
// the path. So these rules are part of the format: two machines that open one
// file must draw the same line, and a file saved today must draw the same line
// in a build five years from now. That is why everything here is
//
//   PURE          no DOM, no clock, no randomness, no module state.
//   DETERMINISTIC every emitted coordinate is rounded to 2 decimals, ties are
//                 broken by a fixed order, and nothing depends on Map
//                 iteration order or on the locale. Square roots are the only
//                 irrational step (IEEE defines them exactly); no trig.
//   TOTAL         any input returns a finite route. A zero-size shape, a NaN
//                 coordinate, a missing shape or two ends on one spot is
//                 somebody's file, and it must still open and draw.
//   FROZEN        once released, rule set 1 is never changed. A better router
//                 is rule set 2 beside it, chosen by the drawing's `router`.
//
// ROTATION IS IGNORED in router 1: a rotated shape's ends attach to its
// UNROTATED box (x, y, w, h). Rule set 2 honours it. What router2.ts takes from
// here is as frozen as the rest: a change would move both rule sets.

import type { Box, Edge, End, Pt, Routed, RouteKind, Shape, Side } from './model.ts'
import { kindOf } from './kinds.ts'
import type { Outline } from './kinds.ts'
import { routeEdge2, type Near } from './router2.ts'
import { anchorsToPath, borderPoint, boxCenter, cubicAt, parseBezier, sideMidpoint } from '../../kernel/src/geom.ts'

/** How far a glued elbow end travels straight out of its shape before it may
 *  turn, and the clearance kept when a route has to go around a shape. */
export const STUB = 20

/** Cubic flattening: segments per cubic in `flat`. */
const STEPS = 16

/** Inputs are clamped to this magnitude so no sum can overflow to Infinity.
 *  The model keeps coordinates within 1e7; this is only the last guard for a
 *  caller that hands over something the loader never saw. */
const BIG = 1e9

/** The fixed order every side tie is broken in. */
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left']

export const NORMAL: Readonly<Record<Side, Pt>> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
}

// `|| 0` turns -0 into 0, so a route never differs by the sign of a zero.
export const r2 = (v: number): number => Math.round(v * 100) / 100 || 0
export const r6 = (v: number): number => Math.round(v * 1e6) / 1e6 || 0
const fin = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(-BIG, Math.min(BIG, v)) : 0
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
export const P = (x: number, y: number): Pt => ({ x: r2(x), y: r2(y) })
export const same = (p: Pt, q: Pt): boolean => p.x === q.x && p.y === q.y
const isSide = (v: unknown): v is Side => v === 'top' || v === 'right' || v === 'bottom' || v === 'left'
const fmt = (p: Pt): string => `${r2(p.x)} ${r2(p.y)}`

/** The unrotated box of a shape, made safe: finite, and never negative. */
export function boxOf(s: Shape): Box {
  return { x: fin(s.x), y: fin(s.y), w: Math.max(0, fin(s.w)), h: Math.max(0, fin(s.h)) }
}

/** The unit vector from p to q, or null when they are the same spot. */
function unit(p: Pt, q: Pt): Pt | null {
  const dx = q.x - p.x
  const dy = q.y - p.y
  const len = Math.sqrt(dx * dx + dy * dy)
  if (!(len > 1e-9)) return null
  return { x: r6(dx / len), y: r6(dy / len) }
}

/** The axis direction that points most from p toward q. A tie goes
 *  horizontal, and the same spot goes right, so there is always an answer. */
function axisToward(p: Pt, q: Pt): Pt {
  const dx = q.x - p.x
  const dy = q.y - p.y
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? NORMAL.left : NORMAL.right
  return dy < 0 ? NORMAL.top : NORMAL.bottom
}

// ─────────────────────────────────────────────────────────────── the ends

type Mode = 'free' | 'at' | 'side' | 'auto'

/** How an end is attached. `at` wins over `side` when a file carries both: it
 *  is the more exact of the two statements. */
export function modeOf(end: End, shape: Shape | undefined): Mode {
  if (!end.el || !shape) return 'free'
  if (Array.isArray(end.at) && end.at.length >= 2) return 'at'
  if (isSide(end.side)) return 'side'
  return 'auto'
}

/** The box side nearest to the point at fractions (u, v) of the box. */
function nearestSide(u: number, v: number, b: Box): Side {
  const d = [v * b.h, (1 - u) * b.w, (1 - v) * b.h, u * b.w]
  let best = 0
  for (let i = 1; i < 4; i++) if (d[i] < d[best]) best = i
  return SIDES[best]
}

/** The box side a ray from the centre leaves through, judged against the
 *  box's diagonals. Cross-multiplied so there is no division and no angle. */
function sideOfRay(b: Box, dx: number, dy: number): Side {
  // A box with no area has no diagonals: judge it as a square.
  const w = b.w > 0 && b.h > 0 ? b.w : 1
  const h = b.w > 0 && b.h > 0 ? b.h : 1
  const score = [-dy * w, dx * h, dy * w, -dx * h]
  let best = 0
  for (let i = 1; i < 4; i++) if (score[i] > score[best]) best = i
  return SIDES[best]
}

/** Where the ray from the centre along (dx, dy) meets the outline. (dx, dy)
 *  is already scaled so its larger component is 1. */
function outlinePoint(outline: Outline, b: Box, dx: number, dy: number): Pt {
  const c = boxCenter(b)
  const rx = b.w / 2
  const ry = b.h / 2
  if (rx > 0 && ry > 0) {
    if (outline === 'ellipse') {
      const t = 1 / Math.sqrt((dx / rx) * (dx / rx) + (dy / ry) * (dy / ry))
      return { x: c.x + dx * t, y: c.y + dy * t }
    }
    if (outline === 'diamond') {
      const t = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry)
      return { x: c.x + dx * t, y: c.y + dy * t }
    }
  }
  // The target is placed a bounded distance away so the kernel's division by
  // the offset can never meet a denormal and overflow.
  const k = b.w + b.h + 1
  return borderPoint(b, { x: c.x + dx * k, y: c.y + dy * k })
}

/** Where the ray from `c` along (dx, dy) last leaves the polygon, or null when
 *  it never meets it. Only adds, multiplies and divides, so every machine
 *  gets the same point. */
function leaves(hull: readonly Pt[], c: Pt, dx: number, dy: number): Pt | null {
  let far = -1
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i]
    const q = hull[(i + 1) % hull.length]
    const ex = q.x - p.x
    const ey = q.y - p.y
    const den = dx * ey - dy * ex
    if (den === 0) continue
    const t = ((p.x - c.x) * ey - (p.y - c.y) * ex) / den
    const u = ((p.x - c.x) * dy - (p.y - c.y) * dx) / den
    if (u >= 0 && u <= 1 && t >= 0 && t > far) far = t
  }
  return far >= 0 && Number.isFinite(far) ? { x: c.x + dx * far, y: c.y + dy * far } : null
}

/** A kind's own outline (kinds.ts `hull`) in page coordinates. No kind from
 *  the first set has one, so nothing about how those are met depends on it. */
function hullOf(s: Shape, b: Box): Pt[] | null {
  const hull = kindOf(s.kind).hull
  return hull && b.w > 0 && b.h > 0 ? hull(b.w, b.h).map((p) => ({ x: b.x + p.x, y: b.y + p.y })) : null
}

/**
 * Where one end of a connector sits, and which side of its shape it leaves by
 * (null for a free point).
 *
 * `toward` is only read by an end that rides the outline ("auto"): it is the
 * point that end faces.
 */
export function endAnchor(end: End, shape: Shape | undefined, toward: Pt): { pt: Pt; side: Side | null } {
  const mode = modeOf(end, shape)
  if (mode === 'free' || !shape) return { pt: P(fin(end.x), fin(end.y)), side: null }
  const b = boxOf(shape)
  if (mode === 'at') {
    const u = clamp(fin(end.at![0]), 0, 1)
    const v = clamp(fin(end.at![1]), 0, 1)
    return { pt: P(b.x + u * b.w, b.y + v * b.h), side: nearestSide(u, v, b) }
  }
  if (mode === 'side') {
    const hull = hullOf(shape, b)
    const m = (hull && leaves(hull, boxCenter(b), NORMAL[end.side!].x, NORMAL[end.side!].y)) ?? sideMidpoint(b, end.side!)
    return { pt: P(m.x, m.y), side: end.side! }
  }
  const c = boxCenter(b)
  let dx = fin(toward.x) - c.x
  let dy = fin(toward.y) - c.y
  const m = Math.max(Math.abs(dx), Math.abs(dy))
  // Facing its own centre there is no ray to follow: leave by the right.
  if (!(m > 0)) { dx = 1; dy = 0 } else { dx /= m; dy /= m }
  const hull = hullOf(shape, b)
  const p = (hull && leaves(hull, c, dx, dy)) ?? outlinePoint(kindOf(shape.kind).outline, b, dx, dy)
  return { pt: P(p.x, p.y), side: sideOfRay(b, dx, dy) }
}

/** A resolved end: its point, its side, and the box it must not cut through.
 *  `side` and `box` are both set for a glued end and both null for a free one. */
export interface Res { pt: Pt; side: Side | null; box: Box | null }

export const resolve = (end: End, shape: Shape | undefined, toward: Pt): Res => {
  const a = endAnchor(end, shape, toward)
  return { pt: a.pt, side: a.side, box: a.side && shape ? boxOf(shape) : null }
}

/** The waypoint list as points. A pair that is not two numbers is skipped, and
 *  an odd trailing number is ignored. */
export function waypoints(pts: unknown): Pt[] {
  const out: Pt[] = []
  if (!Array.isArray(pts)) return out
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i]
    const y = pts[i + 1]
    if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) out.push(P(fin(x), fin(y)))
  }
  return out
}

// ─────────────────────────────────────────────────────────── polylines

/** Drop repeated points. Always leaves two, so a route is always drawable. */
export function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of pts) if (!out.length || !same(out[out.length - 1], p)) out.push(p)
  if (out.length < 2) out.push({ ...out[0] })
  return out
}

/** Is q on the axis-aligned run from p to r, travelling the same way? A point
 *  where the route doubles back is NOT collinear here: dropping it would stop
 *  the route reaching a waypoint somebody placed. */
function runsThrough(p: Pt, q: Pt, r: Pt): boolean {
  if (p.x === q.x && q.x === r.x) return (q.y - p.y) * (r.y - q.y) > 0
  if (p.y === q.y && q.y === r.y) return (q.x - p.x) * (r.x - q.x) > 0
  return false
}

/** An orthogonal polyline with repeated and collinear points removed. */
export function tidy(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of pts) {
    if (out.length && same(out[out.length - 1], p)) continue
    while (out.length >= 2 && runsThrough(out[out.length - 2], out[out.length - 1], p)) out.pop()
    out.push(p)
  }
  if (out.length < 2) out.push({ ...out[0] })
  return out
}

function lengthOf(pts: Pt[]): number {
  let n = 0
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x
    const dy = pts[i].y - pts[i - 1].y
    n += Math.sqrt(dx * dx + dy * dy)
  }
  return n
}

/** The direction a polyline sets off in, skipping any repeated first points. */
export function firstDir(pts: Pt[]): Pt {
  for (let i = 1; i < pts.length; i++) {
    const u = unit(pts[0], pts[i])
    if (u) return u
  }
  return { x: 1, y: 0 }
}

/** The direction a polyline is travelling as it reaches its last point. */
export function lastDir(pts: Pt[]): Pt {
  const end = pts[pts.length - 1]
  for (let i = pts.length - 2; i >= 0; i--) {
    const u = unit(pts[i], end)
    if (u) return u
  }
  return { x: 1, y: 0 }
}

/** The point at `t` (0…1) of the way along a polyline, by arc length. */
export function pointAlong(flat: Pt[], t: number): Pt {
  if (!flat.length) return { x: 0, y: 0 }
  const total = lengthOf(flat)
  const want = (Number.isFinite(t) ? clamp(t, 0, 1) : 0) * total
  if (!(total > 0)) return P(flat[0].x, flat[0].y)
  let run = 0
  for (let i = 1; i < flat.length; i++) {
    const p = flat[i - 1]
    const q = flat[i]
    const dx = q.x - p.x
    const dy = q.y - p.y
    const len = Math.sqrt(dx * dx + dy * dy)
    if (len > 0 && run + len >= want) {
      const k = clamp((want - run) / len, 0, 1)
      return P(p.x + dx * k, p.y + dy * k)
    }
    run += len
  }
  const last = flat[flat.length - 1]
  return P(last.x, last.y)
}

/** The distance from `p` to the nearest point of the route's polyline. */
export function distToRoute(r: Routed, p: Pt): number {
  const f = r.flat
  if (!f.length) return Infinity
  let best = Infinity
  for (let i = 0; i < f.length; i++) {
    const a = f[i === 0 ? 0 : i - 1]
    const b = f[i]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const k = len2 > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0
    const ex = p.x - (a.x + dx * k)
    const ey = p.y - (a.y + dy * k)
    const d = Math.sqrt(ex * ex + ey * ey)
    if (d < best) best = d
  }
  return best
}

// ───────────────────────────────────────────────────────────── elbow

/** Where an end's stub starts: the end's point pushed out to the line of its
 *  side. An end pinned inside its box (an `at` point, or a point on an ellipse
 *  or a diamond) still clears the whole box before it may turn. */
export function stubBase(e: Res): Pt {
  if (!e.side || !e.box) return e.pt
  const b = e.box
  if (e.side === 'top') return { x: e.pt.x, y: b.y }
  if (e.side === 'bottom') return { x: e.pt.x, y: b.y + b.h }
  if (e.side === 'left') return { x: b.x, y: e.pt.y }
  return { x: b.x + b.w, y: e.pt.y }
}

/** Does an axis-aligned segment pass through the inside of a box? Running
 *  along the border does not count (the margin also absorbs the rounding). */
function cuts(p: Pt, q: Pt, b: Box): boolean {
  const e = 0.02
  return Math.max(p.x, q.x) > b.x + e && Math.min(p.x, q.x) < b.x + b.w - e
    && Math.max(p.y, q.y) > b.y + e && Math.min(p.y, q.y) < b.y + b.h - e
}

/**
 * The orthogonal route between two resolved ends with no waypoints.
 *
 * Each glued end first travels straight out of its side (the stub). The two
 * stub tips are then joined by trying a FIXED list of shapes, in a fixed
 * order: a straight run, a Z through the middle, the two L shapes, and a
 * three-segment detour around the outside of both boxes. The winner is the one with,
 * in this order: the fewest faults (a segment through a glued box, or a
 * doubling back), the fewest bends, the fewest free ends leaving against
 * their natural direction, the shortest length, the earliest place in the
 * list. Because the list and the order are fixed, so is the answer.
 *
 * Returned as it was tried, before `tidy`: the first and last runs are the
 * two ends' own.
 */
export function elbowRaw(a: Res, b: Res): Pt[] {
  const na = a.side ? NORMAL[a.side] : axisToward(a.pt, b.pt)
  const nb = b.side ? NORMAL[b.side] : axisToward(b.pt, a.pt)
  const baseA = stubBase(a)
  const baseB = stubBase(b)
  let la = a.box ? STUB : 0
  let lb = b.box ? STUB : 0
  if (a.box && b.box) {
    // Two ends facing each other across a gap narrower than two stubs meet in
    // the middle of it instead of overshooting into the other shape.
    if (na.x === -nb.x && na.y === -nb.y) {
      const g = (baseB.x - baseA.x) * na.x + (baseB.y - baseA.y) * na.y
      if (g > 0) la = lb = Math.min(STUB, g / 2)
    }
  } else if (a.box) {
    // A free point just in front of a shape: stop the stub level with it, so
    // the route does not run past the point and hook back.
    const g = (b.pt.x - baseA.x) * na.x + (b.pt.y - baseA.y) * na.y
    if (g > 0 && g < STUB) la = g
  } else if (b.box) {
    const g = (a.pt.x - baseB.x) * nb.x + (a.pt.y - baseB.y) * nb.y
    if (g > 0 && g < STUB) lb = g
  }
  const A = P(baseA.x + na.x * la, baseA.y + na.y * la)
  const B = P(baseB.x + nb.x * lb, baseB.y + nb.y * lb)

  // The channels a route may take around the outside: clear of both boxes and
  // both stub tips by STUB.
  let x0 = Math.min(A.x, B.x)
  let x1 = Math.max(A.x, B.x)
  let y0 = Math.min(A.y, B.y)
  let y1 = Math.max(A.y, B.y)
  for (const bx of [a.box, b.box]) {
    if (!bx) continue
    x0 = Math.min(x0, bx.x); x1 = Math.max(x1, bx.x + bx.w)
    y0 = Math.min(y0, bx.y); y1 = Math.max(y1, bx.y + bx.h)
  }
  const xs = [r2((A.x + B.x) / 2), r2(x0 - STUB), r2(x1 + STUB)]
  const ys = [r2((A.y + B.y) / 2), r2(y0 - STUB), r2(y1 + STUB)]

  const mids: Pt[][] = []
  if (A.x === B.x || A.y === B.y) mids.push([])
  // The middle channels come before the L shapes: when an L is no shorter and
  // bends no less (two ends facing each other, off line), the turn belongs
  // halfway between the shapes, not hard against one of them.
  mids.push([{ x: xs[0], y: A.y }, { x: xs[0], y: B.y }])
  mids.push([{ x: A.x, y: ys[0] }, { x: B.x, y: ys[0] }])
  mids.push([{ x: B.x, y: A.y }])
  mids.push([{ x: A.x, y: B.y }])
  for (const x of xs.slice(1)) mids.push([{ x, y: A.y }, { x, y: B.y }])
  for (const y of ys.slice(1)) mids.push([{ x: A.x, y }, { x: B.x, y }])

  let best: Pt[] | null = null
  let bestCost: number[] = []
  for (const mid of mids) {
    const raw = [a.pt, A, ...mid, B, b.pt]
    const path = tidy(raw)
    let faults = 0
    const last = raw.length - 2
    for (let i = 0; i <= last; i++) {
      // An end's own first segment starts inside or on its box by definition.
      if (a.box && i !== 0 && cuts(raw[i], raw[i + 1], a.box)) faults++
      if (b.box && i !== last && cuts(raw[i], raw[i + 1], b.box)) faults++
    }
    for (let i = 2; i < path.length; i++) {
      const p = path[i - 2], q = path[i - 1], r = path[i]
      if ((p.x === q.x && q.x === r.x) || (p.y === q.y && q.y === r.y)) faults++
    }
    let against = 0
    // Two free ends each want the axis that points at the other, so on an L
    // one of them must give way. The start counts double: the route leaves
    // `a` its natural way and `b` takes what arrives.
    if (!a.box && !same(firstDir(path), na)) against += 2
    if (!b.box && !same(lastDir(path), { x: -nb.x || 0, y: -nb.y || 0 })) against++
    const cost = [faults, path.length - 2, against, r2(lengthOf(path))]
    let better = best === null
    for (let i = 0; !better && i < cost.length; i++) {
      if (cost[i] < bestCost[i]) better = true
      else if (cost[i] > bestCost[i]) break
    }
    if (better) { best = raw; bestCost = cost }
  }
  return best ?? [a.pt, b.pt]
}

/** The orthogonal route through waypoints: horizontal first, then vertical,
 *  between each point and the next. */
function elbowThrough(stops: Pt[]): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i + 1 < stops.length; i++) {
    out.push(stops[i], { x: stops[i + 1].x, y: stops[i].y })
  }
  out.push(stops[stops.length - 1])
  return tidy(out)
}

// ───────────────────────────────────────────────────────────── curve

/** `d` and the flattening for a chain of cubics given as on-curve points with
 *  the two control points between each pair: p0 c1 c2 p1 c1 c2 p2 … */
function flatten(chain: Pt[]): Pt[] {
  const flat: Pt[] = [chain[0]]
  for (let i = 0; i + 3 < chain.length; i += 3) {
    const p0 = chain[i], c1 = chain[i + 1], c2 = chain[i + 2], p3 = chain[i + 3]
    for (let s = 1; s < STEPS; s++) {
      const q = cubicAt(p0, c1, c2, p3, s / STEPS)
      flat.push(P(q.x, q.y))
    }
    flat.push(p3)
  }
  return flat
}

// ───────────────────────────────────────────────────────────── routing

export function finish(d: string, flat: Pt[], da: Pt, db: Pt, labelAt: unknown): Routed {
  let x0 = flat[0].x, y0 = flat[0].y, x1 = x0, y1 = y0
  for (const p of flat) {
    if (p.x < x0) x0 = p.x
    if (p.x > x1) x1 = p.x
    if (p.y < y0) y0 = p.y
    if (p.y > y1) y1 = p.y
  }
  const t = typeof labelAt === 'number' && Number.isFinite(labelAt) ? clamp(labelAt, 0, 1) : 0.5
  return {
    a: { ...flat[0] },
    b: { ...flat[flat.length - 1] },
    d, flat, da, db,
    label: pointAlong(flat, t),
    box: { x: x0, y: y0, w: r2(x1 - x0), h: r2(y1 - y0) },
  }
}

export const lines = (pts: Pt[]): string => pts.map((p, i) => `${i ? 'L' : 'M'} ${fmt(p)}`).join(' ')

/** The curve between two points, leaving along `outA` and `outB` (null: a free
 *  end), and through any waypoints. */
export function curveRoute(pa: Pt, pb: Pt, way: Pt[], outA: Pt | null, outB: Pt | null, labelAt: unknown): Routed {
  let chain: Pt[]
  let d: string
  if (!way.length) {
    const dx = pb.x - pa.x
    const dy = pb.y - pa.y
    const len = clamp(Math.sqrt(dx * dx + dy * dy) / 2, 30, 200)
    // A free end has no side to leave by: it heads straight for the other end.
    const oa = outA ?? unit(pa, pb) ?? { x: 1, y: 0 }
    const ob = outB ?? unit(pb, pa) ?? { x: -1, y: 0 }
    const c1 = P(pa.x + oa.x * len, pa.y + oa.y * len)
    const c2 = P(pb.x + ob.x * len, pb.y + ob.y * len)
    chain = [pa, c1, c2, pb]
    d = `M ${fmt(pa)} C ${fmt(c1)} ${fmt(c2)} ${fmt(pb)}`
  } else {
    // The kernel writes the path; reading its own output back for the
    // flattening guarantees `flat` follows exactly the curve `d` draws.
    d = anchorsToPath([pa, ...way, pb])
    const nodes = parseBezier(d).nodes
    chain = [pa]
    for (let i = 1; i < nodes.length; i++) {
      const p = nodes[i - 1]
      const q = nodes[i]
      chain.push(P(fin((p.out ?? p.p).x), fin((p.out ?? p.p).y)), P(fin((q.in ?? q.p).x), fin((q.in ?? q.p).y)), P(fin(q.p.x), fin(q.p.y)))
    }
    chain[chain.length - 1] = pb
  }
  // The tips follow the control points, which are the true tangents; the
  // flattening is only close.
  return finish(d, flatten(chain), firstDir(chain), lastDir(chain), labelAt)
}

/** Two ends on one spot: a route of no length, pointing right so a tip drawn
 *  against it has a direction. */
export function pointRoute(p: Pt, kind: RouteKind, labelAt: unknown): Routed {
  const d = kind === 'curve' ? `M ${fmt(p)} C ${fmt(p)} ${fmt(p)} ${fmt(p)}` : `M ${fmt(p)} L ${fmt(p)}`
  return finish(d, [{ ...p }, { ...p }], { x: 1, y: 0 }, { x: 1, y: 0 }, labelAt)
}

/**
 * Route one connector.
 *
 * `shape` looks a shape up by id (undefined when it no longer exists, and the
 * end then falls back to its stored free point). `router` names the rule set
 * the DRAWING asks for, and both it and `near` (the shapes that may touch a
 * box, which rule set 2 goes around) must be given: a caller that left them
 * out would draw another line than the rest of the app. A number newer than
 * this build knows is drawn with its newest rules, because the caller has
 * already locked that file and a locked file must still show its connectors.
 */
export function routeEdge(edge: Edge, shape: (id: string) => Shape | undefined, router: number, near: Near): Routed {
  return router >= 2 ? routeEdge2(edge, shape, near) : routeEdge1(edge, shape)
}

function routeEdge1(edge: Edge, shape: (id: string) => Shape | undefined): Routed {
  const kind: RouteKind = edge.route === 'straight' || edge.route === 'curve' ? edge.route : 'elbow'
  const from: End = edge.from && typeof edge.from === 'object' ? edge.from : {}
  const to: End = edge.to && typeof edge.to === 'object' ? edge.to : {}
  const way = waypoints(edge.pts)
  const sa = from.el ? shape(from.el) : undefined
  const sb = to.el ? shape(to.el) : undefined
  const ma = modeOf(from, sa)
  const mb = modeOf(to, sb)
  const zero: Pt = { x: 0, y: 0 }

  let a: Res
  let b: Res
  // A self-edge: both ends on one shape and nothing to steer by. Two ends
  // riding the outline toward each other would land on one spot, so they are
  // given sides instead: out of the right, back into the bottom.
  const self = !!sa && !!sb && from.el === to.el && !way.length
  if (self) {
    const toSide = mb === 'auto' ? null : endAnchor(to, sb, zero).side
    a = ma === 'auto'
      ? resolve({ el: from.el, side: toSide === 'right' ? 'bottom' : 'right' }, sa, zero)
      : resolve(from, sa, zero)
    b = mb === 'auto'
      ? resolve({ el: to.el, side: a.side === 'bottom' ? 'right' : 'bottom' }, sb, zero)
      : resolve(to, sb, zero)
  } else {
    // What an outline-riding end faces: its nearest waypoint if there are
    // any, else the other end's point when that point does not itself depend
    // on this one, else the other shape's centre.
    const face = (other: End, os: Shape | undefined, om: Mode, wp: Pt | undefined): Pt =>
      wp ?? (om === 'auto' && os ? boxCenter(boxOf(os)) : endAnchor(other, os, zero).pt)
    a = resolve(from, sa, ma === 'auto' ? face(to, sb, mb, way[0]) : zero)
    b = resolve(to, sb, mb === 'auto' ? face(from, sa, ma, way[way.length - 1]) : zero)
  }

  if (!way.length && same(a.pt, b.pt)) return pointRoute(a.pt, kind, edge.labelAt)

  if (kind === 'curve') return curveRoute(a.pt, b.pt, way, a.side && NORMAL[a.side], b.side && NORMAL[b.side], edge.labelAt)

  let flat: Pt[]
  if (kind === 'straight' && !self) flat = dedupe([a.pt, ...way, b.pt])
  // A straight self-edge would be a chord through its own shape, so it takes
  // the elbow loop: the only route out of a shape and back that can be seen.
  else flat = way.length ? elbowThrough([a.pt, ...way, b.pt]) : tidy(elbowRaw(a, b))
  return finish(lines(flat), flat, firstDir(flat), lastDir(flat), edge.labelAt)
}
