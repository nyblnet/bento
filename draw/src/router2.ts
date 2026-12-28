// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Router 2: connectors that meet a turned shape, and go around the shapes in
// their way. Provisional until bento/draw's first release, FROZEN from then
// on, like rule set 1 (router.ts), whose rules about purity hold here too.
//
// WHAT IT ADDS TO RULE SET 1.
//
//   TURNED SHAPES. An end is found in the shape's own frame and turned with
//   it: its outline, its sides and its `at` points. An elbow leaves along the
//   axis nearest the turned side, and goes around the turned shape's bounds.
//
//   SHAPES IN THE WAY. The line rule set 1 would draw is kept whenever it runs
//   through nothing. Only when it does is another looked for, on the lines
//   MARGIN outside every shape nearby, by length plus a price for each bend.
//   Elbows only: a straight line was asked to be straight, and a curve curved.
//   Waypoints stay exactly where they were put; each stretch between two
//   stops is cleared by itself.
//
// WHAT IS NOT IN THE WAY: a frame (it holds things), free text (people put
// it on lines) and freehand ink (it is written over a diagram), and any shape that a stretch starts or ends inside, because
// nothing could go around that.
//
// THE ANSWER IS THE SAME EVERYWHERE, so:
//
//   - The search is on WHOLE NUMBERS, hundredths of a px. Costs are exact, and
//     equal ones are decided by position. Shapes are only ever a set of
//     boxes, so the order they are stored in cannot matter.
//   - IT IS LIMITED BY COUNTS AND DISTANCE, NEVER BY TIME: MAX_NEAR shapes,
//     MAX_STEPS steps, and no further out than FAR. Past any of them, and where there is no way through, the stretch is
//     rule set 1's line. A slow machine gives up exactly where a fast one does.
//   - No sine or cosine from the engine, which may differ in its last bit: see
//     sinCos. Square roots are exact by IEEE, as in rule set 1.

import type { Box, Edge, End, Pt, Routed, Shape, Side } from './model.ts'
import { boxCenter } from '../../kernel/src/geom.ts'
import {
  NORMAL, P, SIDES, boxOf, curveRoute, elbowRaw, endAnchor, finish, firstDir, lastDir, lines, modeOf, pointRoute, r2, r6, resolve,
  same, stubBase, tidy, dedupe, waypoints, type Res,
} from './router.ts'

/** How far outside a shape a line goes around it. */
export const MARGIN = 10
/** How far beyond its two ends a stretch looks for a way round. */
export const REACH = 160
/** The furthest beyond its two ends a stretch may go, whatever it meets. A
 *  longer way round than this is worse than no way round. */
export const FAR = 600
/** More shapes than this near one stretch: no search. */
export const MAX_NEAR = 40
/** The steps one connector may take, all its stretches together. */
export const MAX_STEPS = 4000
/** What one bend costs, in hundredths of a px of length. */
const BEND = 4000
/** What running inside a shape's margin costs, as a multiple of its length,
 *  where an end is so near that the line has to start in there. */
const TIGHT = 3

/** The shapes whose bounds may touch a box. More than that is fine: what
 *  counts is decided here. */
export type Near = (box: Box) => Iterable<Shape>

// ─────────────────────────────────────────────────────────────── turning

/**
 * The sine and cosine of an angle in degrees, the same on every machine. The
 * angle is brought to 0…45° by exact steps and symmetry, and a fixed
 * polynomial does the rest: only adds, multiplies and divides, in this order.
 */
export function sinCos(deg: number): { s: number; c: number } {
  let d = deg % 360
  if (d < 0) d += 360
  if (!(d < 360)) d = 0
  const quarter = Math.floor(d / 90)
  let r = d - quarter * 90
  const flip = r > 45
  if (flip) r = 90 - r
  const x = r * 0.017453292519943295
  const q = x * x
  const sin = x * (1 + q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880 + q * (-1 / 39916800))))))
  const cos = 1 + q * (-1 / 2 + q * (1 / 24 + q * (-1 / 720 + q * (1 / 40320 + q * (-1 / 3628800 + q * (1 / 479001600))))))
  const s = flip ? cos : sin
  const c = flip ? sin : cos
  if (quarter === 1) return { s: c, c: -s }
  if (quarter === 2) return { s: -s, c: -c }
  if (quarter === 3) return { s: -c, c: s }
  return { s, c }
}

const turnOf = (s: Shape): number =>
  typeof s.rot === 'number' && Number.isFinite(s.rot) && s.rot % 360 !== 0 ? s.rot : 0

/** The upright bounds of a shape as it is drawn. */
export function boundsOf(s: Shape): Box {
  const b = boxOf(s)
  const rot = turnOf(s)
  if (!rot) return b
  const t = sinCos(rot)
  const c = Math.abs(t.c)
  const n = Math.abs(t.s)
  const w = r2(b.w * c + b.h * n)
  const h = r2(b.w * n + b.h * c)
  const m = boxCenter(b)
  return { x: r2(m.x - w / 2), y: r2(m.y - h / 2), w, h }
}

/** A resolved end. `side` is the axis it leaves along on the page, `own` the
 *  shape's own side, and `out` the true direction away from it. */
interface Res2 extends Res { out: Pt | null; own: Side | null }

function resolve2(end: End, shape: Shape | undefined, toward: Pt): Res2 {
  const rot = shape ? turnOf(shape) : 0
  if (!shape || !rot || modeOf(end, shape) === 'free') {
    const e = resolve(end, shape, toward)
    return { ...e, out: e.side ? NORMAL[e.side] : null, own: e.side }
  }
  const { s, c } = sinCos(rot)
  const m = boxCenter(boxOf(shape))
  const x = toward.x - m.x
  const y = toward.y - m.y
  const a = endAnchor(end, shape, { x: m.x + x * c + y * s, y: m.y - x * s + y * c })
  const own = a.side ?? 'right'
  const u = NORMAL[own]
  const out = { x: r6(u.x * c - u.y * s), y: r6(u.x * s + u.y * c) }
  let side: Side = SIDES[0]
  let most = -2
  for (const k of SIDES) {
    const dot = NORMAL[k].x * out.x + NORMAL[k].y * out.y
    if (dot > most) { most = dot; side = k }
  }
  const px = a.pt.x - m.x
  const py = a.pt.y - m.y
  return { pt: P(m.x + px * c - py * s, m.y + px * s + py * c), side, box: boundsOf(shape), out, own }
}

/** Where an end would sit, by the drawing's rules (for snapping to a side). */
export const anchorOf = (end: End, shape: Shape, toward: Pt, router: number): Pt =>
  router >= 2 ? resolve2(end, shape, toward).pt : endAnchor(end, shape, toward).pt

// ──────────────────────────────────────────────────────── what is in the way

/** A box as two corners, in hundredths of a px. */
interface Rect { x0: number; y0: number; x1: number; y1: number }

const whole = (v: number): number => Math.round(v * 100)
const rectOf = (b: Box): Rect => ({ x0: whole(b.x), y0: whole(b.y), x1: whole(b.x + b.w), y1: whole(b.y + b.h) })
const boxFrom = (r: Rect): Box => ({ x: r.x0 / 100, y: r.y0 / 100, w: (r.x1 - r.x0) / 100, h: (r.y1 - r.y0) / 100 })
const grown = (r: Rect, by: number): Rect => ({ x0: r.x0 - by, y0: r.y0 - by, x1: r.x1 + by, y1: r.y1 + by })
const join = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })
const meet = (a: Rect, b: Rect): Rect => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) })
const touches = (a: Rect, b: Rect): boolean => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1
const holds = (r: Rect, x: number, y: number): boolean => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1
const spanOf = (pts: readonly Pt[]): Rect => {
  const out = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const p of pts) {
    out.x0 = Math.min(out.x0, whole(p.x)); out.x1 = Math.max(out.x1, whole(p.x))
    out.y0 = Math.min(out.y0, whole(p.y)); out.y1 = Math.max(out.y1, whole(p.y))
  }
  return out
}

/** Does an upright or level run pass through the inside of a box? */
const through = (ax: number, ay: number, bx: number, by: number, r: Rect): boolean =>
  Math.max(ax, bx) > r.x0 && Math.min(ax, bx) < r.x1 && Math.max(ay, by) > r.y0 && Math.min(ay, by) < r.y1

/** The boxes that can be in the way and touch `area`, each shape once. */
function blocksIn(area: Rect, near: Near): Rect[] {
  const seen = new Set<string>()
  const out: Rect[] = []
  for (const s of near(boxFrom(area))) {
    if (s.kind === 'frame' || s.kind === 'text' || s.kind === 'ink' || seen.has(s.id)) continue
    seen.add(s.id)
    const r = rectOf(boundsOf(s))
    if (r.x1 > r.x0 && r.y1 > r.y0 && touches(r, area)) out.push(r)
  }
  return out
}

/** Does this stretch run through anything it does not start or end inside? */
function clear(pts: readonly Pt[], near: Near): boolean {
  const s = pts[0]
  const t = pts[pts.length - 1]
  for (const r of blocksIn(spanOf(pts), near)) {
    if (holds(r, whole(s.x), whole(s.y)) || holds(r, whole(t.x), whole(t.y))) continue
    for (let i = 1; i < pts.length; i++) {
      if (through(whole(pts[i - 1].x), whole(pts[i - 1].y), whole(pts[i].x), whole(pts[i].y), r)) return false
    }
  }
  return true
}

// ────────────────────────────────────────────────────────────── the search

/** right, down, left, up; the opposite of k is (k + 2) % 4 */
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]
const dirOf = (p: Pt): number => (p.x > 0 ? 0 : p.y > 0 ? 1 : p.x < 0 ? 2 : p.y < 0 ? 3 : -1)

/** What is left of the steps, and everything the answer has depended on. */
export interface Work { left: number; reach: Rect }

const sorted = (v: Set<number>): number[] => [...v].sort((a, b) => a - b)

/**
 * A way from `s` to `t` that runs through nothing, or null.
 *
 * `sd` is the direction the line is already travelling at `s`, and `td` the
 * one it must travel on in at `t` (-1: any). Turning from either is a bend,
 * and turning straight back is not allowed.
 */
function find(s: Pt, sd: number, t: Pt, td: number, near: Near, work: Work): Pt[] | null {
  const sx = whole(s.x), sy = whole(s.y), tx = whole(t.x), ty = whole(t.y)
  const gap = MARGIN * 100
  // The shapes near the two ends, and then every shape that touches the area
  // a line around those could use. The line may not leave that area, so
  // nothing unseen can be in its way.
  let area = grown(spanOf([s, t]), REACH * 100)
  work.reach = join(work.reach, area)
  const first = blocksIn(area, near)
  if (first.length > MAX_NEAR) return null
  for (const r of first) area = join(area, grown(r, gap))
  area = meet(area, grown(spanOf([s, t]), FAR * 100))
  work.reach = join(work.reach, area)
  const all = blocksIn(area, near)
  if (all.length > MAX_NEAR) return null

  const blocks: Rect[] = []
  const tight: Rect[] = []
  const xs = new Set([sx, tx, Math.round((sx + tx) / 2)])
  const ys = new Set([sy, ty, Math.round((sy + ty) / 2)])
  for (const r of all) {
    if (holds(r, sx, sy) || holds(r, tx, ty)) continue
    const wide = grown(r, gap)
    // an end closer to a shape than the margin has to be let out of it, and
    // leaves it as soon as it can: staying there is dear
    const close = holds(wide, sx, sy) || holds(wide, tx, ty)
    blocks.push(close ? r : wide)
    if (close) tight.push(wide)
    for (const b of close ? [r, wide] : [wide]) {
      for (const x of [b.x0, b.x1]) if (x >= area.x0 && x <= area.x1) xs.add(x)
      for (const y of [b.y0, b.y1]) if (y >= area.y0 && y <= area.y1) ys.add(y)
    }
  }
  const X = sorted(xs)
  const Y = sorted(ys)
  const nx = X.length
  const at = (i: number, j: number, k: number): number => (j * nx + i) * 4 + k
  const ny = Y.length
  const size = nx * ny * 4
  // what each piece of the grid runs through, worked out once: level pieces
  // (to the next x), then upright ones (to the next y)
  const SHUT = 1, NEARBY = 2
  const level = new Uint8Array(nx * ny)
  const upright = new Uint8Array(nx * ny)
  const mark = (b: Rect, as: number): void => {
    for (let j = 0; j < ny && Y[j] < b.y1; j++) {
      if (j + 1 < ny && Y[j + 1] > b.y0) for (let i = 0; i < nx && X[i] < b.x1; i++) if (X[i] > b.x0) upright[j * nx + i] |= as
      if (Y[j] > b.y0) for (let i = 0; i + 1 < nx && X[i] < b.x1; i++) if (X[i + 1] > b.x0) level[j * nx + i] |= as
    }
  }
  for (const b of blocks) mark(b, SHUT)
  for (const b of tight) mark(b, NEARBY)
  const cost = new Float64Array(size).fill(Infinity)
  const from = new Int32Array(size).fill(-1)
  const done = new Uint8Array(size)
  const gi = X.indexOf(tx)
  const gj = Y.indexOf(ty)

  // a heap of states, the least first: by cost so far plus the distance left,
  // and then by position, so equal ones always come out the same way
  const heap: number[] = []
  const rank = new Float64Array(size)
  const place = new Int32Array(size).fill(-1)
  const less = (a: number, b: number): boolean => rank[a] < rank[b] || (rank[a] === rank[b] && a < b)
  const up = (at0: number): void => {
    let i = at0
    const v = heap[i]
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!less(v, heap[p])) break
      heap[i] = heap[p]
      place[heap[i]] = i
      i = p
    }
    heap[i] = v
    place[v] = i
  }
  const pop = (): number => {
    const top = heap[0]
    const v = heap.pop()!
    if (heap.length) {
      let i = 0
      for (;;) {
        let k = i * 2 + 1
        if (k >= heap.length) break
        if (k + 1 < heap.length && less(heap[k + 1], heap[k])) k++
        if (!less(heap[k], v)) break
        heap[i] = heap[k]
        place[heap[i]] = i
        i = k
      }
      heap[i] = v
      place[v] = i
    }
    return top
  }

  /** Try the next line in direction `k`, from (i, j) reached by `was`. */
  const step = (i: number, j: number, k: number, was: number, base: number, dir: number): void => {
    if (dir >= 0 && k === (dir + 2) % 4) return
    const ni = i + DX[k]
    const nj = j + DY[k]
    if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) return
    const goal = ni === gi && nj === gj
    if (goal && td >= 0 && k === (td + 2) % 4) return
    const id = at(ni, nj, k)
    if (done[id]) return
    const piece = k % 2 === 0 ? level[j * nx + Math.min(i, ni)] : upright[Math.min(j, nj) * nx + i]
    if (piece & SHUT) return
    const len = Math.abs(X[ni] - X[i]) + Math.abs(Y[nj] - Y[j])
    const c = base + (piece & NEARBY ? len * TIGHT : len)
      + (dir >= 0 && k !== dir ? BEND : 0) + (goal && td >= 0 && k !== td ? BEND : 0)
    if (c > cost[id] || (c === cost[id] && was >= from[id])) return
    const better = c < cost[id]
    cost[id] = c
    from[id] = was
    if (!better) return
    rank[id] = c + Math.abs(tx - X[ni]) + Math.abs(ty - Y[nj])
    if (place[id] >= 0) up(place[id])
    else { heap.push(id); up(heap.length - 1) }
  }

  const i0 = X.indexOf(sx)
  const j0 = Y.indexOf(sy)
  for (let k = 0; k < 4; k++) step(i0, j0, k, -1, 0, sd)
  while (heap.length) {
    if (work.left-- <= 0) { work.left = 0; return null }
    const id = pop()
    done[id] = 1
    const cell = id >> 2
    const i = cell % nx
    const j = (cell - i) / nx
    if (i === gi && j === gj) {
      const out: Pt[] = []
      for (let v = id; v >= 0; v = from[v]) {
        const c = v >> 2
        out.push({ x: X[c % nx] / 100, y: Y[Math.floor(c / nx)] / 100 })
      }
      out.push(s)
      return out.reverse()
    }
    for (let k = 0; k < 4; k++) step(i, j, k, id, cost[id], id & 3)
  }
  return null
}

/**
 * Where the run out of a shape may end: at `tip`, or halfway to the first
 * shape in its way. Two shapes are often nearer than a whole stub, and a run
 * that ended inside the next one would count as starting there.
 */
function runTo(base: Pt, tip: Pt, near: Near): Pt {
  const x = whole(base.x), y = whole(base.y)
  const k = dirOf({ x: tip.x - base.x, y: tip.y - base.y })
  if (k < 0) return tip
  const full = Math.abs(whole(tip.x) - x) + Math.abs(whole(tip.y) - y)
  let gap = full
  let met = false
  for (const r of blocksIn(spanOf([base, tip]), near)) {
    if (holds(r, x, y)) continue
    // in front of this point, and across its line
    const across = k % 2 === 0 ? y > r.y0 && y < r.y1 : x > r.x0 && x < r.x1
    const d = k === 0 ? r.x0 - x : k === 1 ? r.y0 - y : k === 2 ? x - r.x1 : y - r.y1
    if (across && d >= 0 && d <= gap) { gap = d; met = true }
  }
  if (!met) return tip
  const len = Math.floor(gap / 2)
  return { x: (x + DX[k] * len) / 100, y: (y + DY[k] * len) / 100 }
}

/** The elbow between two ends with no waypoints. */
function elbow(a: Res2, b: Res2, near: Near, work: Work): Pt[] {
  const raw = elbowRaw(a, b)
  // what matters is the line from where it leaves one shape to where it
  // enters the other; the rest of it is inside those two
  const tipA = raw[1]
  const tipB = raw[raw.length - 2]
  const outA = a.box ? stubBase(a) : a.pt
  const outB = b.box ? stubBase(b) : b.pt
  const open = [outA, ...raw.slice(1, -1), outB]
  work.reach = spanOf(open)
  if (clear(open, near)) return tidy(raw)
  const s = runTo(outA, tipA, near)
  const t = runTo(outB, tipB, near)
  const way = find(s, dirOf({ x: tipA.x - outA.x, y: tipA.y - outA.y }), t, dirOf({ x: outB.x - tipB.x, y: outB.y - tipB.y }), near, work)
  return tidy(way ? [a.pt, outA, ...way, outB, b.pt] : raw)
}

/** The elbow through waypoints, each stretch by itself. */
function elbowStops(stops: Pt[], near: Near, work: Work): Pt[] {
  const out: Pt[] = [stops[0]]
  let dir = -1
  work.reach = spanOf(stops)
  for (let i = 1; i < stops.length; i++) {
    const s = stops[i - 1]
    const t = stops[i]
    if (same(s, t)) continue
    let leg = [s, { x: t.x, y: s.y }, t]
    if (!clear(leg, near)) leg = find(s, dir, t, -1, near, work) ?? leg
    out.push(...leg.slice(1))
    const d = lastDir(leg)
    dir = dirOf(d)
  }
  return tidy(out)
}

// ───────────────────────────────────────────────────────────────── routing

/** Route one connector by rule set 2. `reach` in the answer is the area it
 *  depends on: a shape that moves outside it cannot change this line. `work`
 *  is for the rig, which shows that the step limit is what stops a search;
 *  the app never gives it. */
export function routeEdge2(
  edge: Edge, shape: (id: string) => Shape | undefined, near: Near,
  work: Work = { left: MAX_STEPS, reach: { x0: 0, y0: 0, x1: 0, y1: 0 } },
): Routed {
  const kind = edge.route === 'straight' || edge.route === 'curve' ? edge.route : 'elbow'
  const from: End = edge.from && typeof edge.from === 'object' ? edge.from : {}
  const to: End = edge.to && typeof edge.to === 'object' ? edge.to : {}
  const way = waypoints(edge.pts)
  const sa = from.el ? shape(from.el) : undefined
  const sb = to.el ? shape(to.el) : undefined
  const ma = modeOf(from, sa)
  const mb = modeOf(to, sb)
  const zero: Pt = { x: 0, y: 0 }

  // as in rule set 1, with ends that turn
  let a: Res2
  let b: Res2
  const self = !!sa && !!sb && from.el === to.el && !way.length
  if (self) {
    const toSide = mb === 'auto' ? null : resolve2(to, sb, zero).own
    a = ma === 'auto' ? resolve2({ el: from.el, side: toSide === 'right' ? 'bottom' : 'right' }, sa, zero) : resolve2(from, sa, zero)
    b = mb === 'auto' ? resolve2({ el: to.el, side: a.own === 'bottom' ? 'right' : 'bottom' }, sb, zero) : resolve2(to, sb, zero)
  } else {
    const face = (other: End, os: Shape | undefined, auto: boolean, wp: Pt | undefined): Pt =>
      wp ?? (auto && os ? boxCenter(boxOf(os)) : resolve2(other, os, zero).pt)
    a = resolve2(from, sa, ma === 'auto' ? face(to, sb, mb === 'auto', way[0]) : zero)
    b = resolve2(to, sb, mb === 'auto' ? face(from, sa, ma === 'auto', way[way.length - 1]) : zero)
  }

  if (!way.length && same(a.pt, b.pt)) return pointRoute(a.pt, kind, edge.labelAt)
  if (kind === 'curve') return curveRoute(a.pt, b.pt, way, a.out, b.out, edge.labelAt)

  let flat: Pt[]
  if (kind === 'straight' && !self) flat = dedupe([a.pt, ...way, b.pt])
  else flat = way.length ? elbowStops([a.pt, ...way, b.pt], near, work) : elbow(a, b, near, work)
  const out = finish(lines(flat), flat, firstDir(flat), lastDir(flat), edge.labelAt)
  if (kind !== 'straight' || self) out.reach = boxFrom(work.reach)
  return out
}

