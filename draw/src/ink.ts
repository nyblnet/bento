// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Freehand ink: how a stroke is stored, simplified and drawn. NO DOM.
//
// THE FORMAT (docs/DECISIONS.md, "bento/draw: freehand ink"). A stroke is one
// item of kind 'ink' with an ordinary box (x, y, w, h, rot) and ONE flat key:
//
//   ink: [x0, y0, p0, x1, y1, p1, ...]
//
// whole numbers, three per point. x and y are in units of any size: only their
// proportions matter, because the points are fitted to the box when drawn. p
// is the pressure, 0…255. So moving the box moves the stroke and resizing it
// scales the stroke, with no second copy of anything to keep in step. The
// stroke's own width does not scale: it is `sw` (the look), and the box holds
// the stroke's centre line inset by `padOf(sw)` on every side, so the box is
// the bounds of what is drawn. `brush: 'highlighter'` draws it wide, flat
// ended and see-through; absent, it is a pen.
//
// One key, written whole: a stroke is never edited point by point, so the
// sync engine's last-writer-wins on (item, key) is exactly right for it.
//
// DETERMINISM. The outline is part of what a file looks like, so it follows
// the router's rules (DECISIONS, "connector rule set 2"): + − × ÷ and sqrt
// only, no sin, cos or atan2 (engines may round those differently), fixed
// constants for the round caps, and every coordinate written rounded to
// hundredths. The same file draws the same bytes in Chromium, WebKit and node.

import type { Box, Pt, Shape } from './model.ts'
import { lookOf } from './kinds.ts'

/** The most points one stroke keeps. A longer list in a file is cut here when
 *  it is read (model.ts parseDoc), so a hostile file cannot make a render
 *  hang. A drawn stroke is simplified far below this. */
export const MAX_INK_POINTS = 10_000
/** Pressure is stored as a whole number 0…255. */
export const PRESSURE_MAX = 255
/** How far (in stored units) simplification may move the line. */
export const EPSILON = 1

export type Brush = 'pen' | 'highlighter'
export const brushOf = (s: { brush?: unknown }): Brush => (s.brush === 'highlighter' ? 'highlighter' : 'pen')

/** One point of a stroke: x, y, and the pressure 0…1. */
export interface Sample { x: number; y: number; p: number }

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const r2 = (v: number): number => { const r = Math.round(v * 100) / 100; return r === 0 ? 0 : r }

/** The width a look's `sw` means for a stroke: never thinner than half a px. */
const widthOf = (sw: number): number => Math.max(0.5, fin(sw) ? sw : 1)

/** The stroke's half width at pressure `p`. A pen at pressure ½ is `sw` wide,
 *  from 0.4 of that with no pressure to 1.6 times it at full pressure. A
 *  highlighter is always `sw` wide. */
export function radiusAt(sw: number, brush: Brush, p: number): number {
  const w = widthOf(sw)
  if (brush === 'highlighter') return w / 2
  return (w / 2) * (0.4 + 1.2 * clamp(fin(p) ? p : 0.5, 0, 1))
}

/** How far the box reaches past the centre line: the widest the stroke can be. */
export function padOf(sw: number, brush: Brush): number {
  const w = widthOf(sw)
  return brush === 'highlighter' ? w / 2 : w * 0.8
}

// ─────────────────────────────────────────────────────────── the stored list

/**
 * A stored point list made safe to use: whole numbers, three to a point,
 * finite, pressure 0…255, at most MAX_INK_POINTS points. Returns the list
 * itself when it was already all of that (so a load changes nothing), a
 * cleaned copy when it was not, and undefined when it is not a list at all.
 */
export function cleanInk(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined
  let good = v.length % 3 === 0 && v.length <= MAX_INK_POINTS * 3
  if (good) {
    for (let i = 0; i < v.length; i++) {
      const n = v[i]
      if (!fin(n) || !Number.isInteger(n) || Math.abs(n) > 1e9 || (i % 3 === 2 && (n < 0 || n > PRESSURE_MAX))) { good = false; break }
    }
  }
  if (good) return v as number[]
  const out: number[] = []
  for (let i = 0; i + 2 < v.length && out.length < MAX_INK_POINTS * 3; i += 3) {
    const x = v[i], y = v[i + 1], p = v[i + 2]
    if (!fin(x) || !fin(y)) continue
    out.push(Math.round(clamp(x, -1e9, 1e9)), Math.round(clamp(y, -1e9, 1e9)), fin(p) ? Math.round(clamp(p, 0, PRESSURE_MAX)) : 128)
  }
  return out
}

interface Decoded { pts: Sample[]; ex: number; ey: number }
const decodedOf = new WeakMap<object, Decoded>()

/** The stored list as points from (0, 0), with its extent. Anything unusable
 *  in it is skipped, never trusted: an item from a peer or a paste has not
 *  been through parseDoc. */
function decode(v: unknown): Decoded {
  if (Array.isArray(v)) { const got = decodedOf.get(v); if (got) return got }
  const raw: Sample[] = []
  if (Array.isArray(v)) {
    for (let i = 0; i + 2 < v.length && raw.length < MAX_INK_POINTS; i += 3) {
      const x = v[i], y = v[i + 1], p = v[i + 2]
      if (!fin(x) || !fin(y) || Math.abs(x) > 1e9 || Math.abs(y) > 1e9) continue
      raw.push({ x, y, p: fin(p) ? clamp(p, 0, PRESSURE_MAX) / PRESSURE_MAX : 0.5 })
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const q of raw) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y) }
  const out: Decoded = raw.length
    ? { pts: raw.map((q) => ({ x: q.x - x0, y: q.y - y0, p: q.p })), ex: x1 - x0, ey: y1 - y0 }
    : { pts: [], ex: 0, ey: 0 }
  if (Array.isArray(v)) decodedOf.set(v, out)
  return out
}

/** A stroke's points in its OWN coordinates (0…w, 0…h, before any turn),
 *  fitted to its box. A dimension with no extent sits in the middle. */
export function localPoints(s: Shape): Sample[] {
  const d = decode(s.ink)
  const look = lookOf(s)
  const brush = brushOf(s)
  const pad = padOf(look.sw, brush)
  const w = fin(s.w) && s.w > 0 ? s.w : 1
  const h = fin(s.h) && s.h > 0 ? s.h : 1
  const iw = Math.max(0, w - pad * 2), ih = Math.max(0, h - pad * 2)
  const sx = d.ex > 0 ? iw / d.ex : 0, sy = d.ey > 0 ? ih / d.ey : 0
  const ox = d.ex > 0 ? Math.min(pad, w / 2) : w / 2, oy = d.ey > 0 ? Math.min(pad, h / 2) : h / 2
  if (!d.pts.length) return [{ x: w / 2, y: h / 2, p: 0.5 }]
  return d.pts.map((q) => ({ x: ox + q.x * sx, y: oy + q.y * sy, p: q.p }))
}

// ────────────────────────────────────────────────────────────── simplifying

/**
 * Ramer–Douglas–Peucker over whole numbers, without recursion (a long stroke
 * must not run out of stack). A point is kept when dropping it would move the
 * line by more than `eps`, or change the width there by more than `eps`
 * (`kr` turns a pressure step into a width in the same units). Ties go to the
 * first point, so the result depends on nothing but the input.
 */
export function simplify(q: number[][], eps: number, kr: number): number[][] {
  const n = q.length
  if (n <= 2) return q.slice()
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack: Array<[number, number]> = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    if (b - a < 2) continue
    const A = q[a], B = q[b]
    const dx = B[0] - A[0], dy = B[1] - A[1]
    const len2 = dx * dx + dy * dy
    let worst = -1, at = -1
    for (let i = a + 1; i < b; i++) {
      const P = q[i]
      let t = len2 > 0 ? ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / len2 : 0
      t = clamp(t, 0, 1)
      const ex = A[0] + dx * t - P[0], ey = A[1] + dy * t - P[1]
      const off = Math.sqrt(ex * ex + ey * ey)
      const dp = Math.abs(A[2] + (B[2] - A[2]) * t - P[2]) * kr
      const err = Math.max(off, dp)
      if (err > worst) { worst = err; at = i }
    }
    if (worst > eps) {
      keep[at] = 1
      stack.push([at, b], [a, at])
    }
  }
  const out: number[][] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(q[i])
  return out
}

export interface Encoded { x: number; y: number; w: number; h: number; ink: number[] }

/**
 * Samples in PAGE px (pressure 0…1) as an item's box and point list. `unit`
 * is the size of one stored step in page px: half a screen pixel where the
 * stroke was drawn, so a stroke drawn zoomed in keeps its detail. Only the
 * proportions are stored; the box carries the size.
 */
export function encodeStroke(samples: Sample[], sw: number, brush: Brush, unit: number): Encoded | null {
  const u = fin(unit) && unit > 0 ? unit : 0.5
  const q: number[][] = []
  for (const s of samples) {
    if (!fin(s.x) || !fin(s.y)) continue
    const x = Math.round(s.x / u), y = Math.round(s.y / u)
    const p = Math.round(clamp(fin(s.p) ? s.p : 0.5, 0, 1) * PRESSURE_MAX)
    const last = q[q.length - 1]
    if (last && last[0] === x && last[1] === y) { last[2] = Math.max(last[2], p); continue }
    q.push([x, y, p])
  }
  if (!q.length) return null
  // a pressure step, as the change of width it makes, in stored units
  const kr = brush === 'highlighter' ? 0 : (widthOf(sw) * 0.6) / u / PRESSURE_MAX
  const kept = simplify(q, EPSILON, kr).slice(0, MAX_INK_POINTS)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of kept) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  const ink: number[] = []
  for (const [x, y, p] of kept) ink.push(x - x0, y - y0, p)
  const pad = padOf(sw, brush)
  return { x: r2(x0 * u - pad), y: r2(y0 * u - pad), w: Math.max(1, r2((x1 - x0) * u + pad * 2)), h: Math.max(1, r2((y1 - y0) * u + pad * 2)), ink }
}

// ───────────────────────────────────────────────────────────── the outline

// cos and sin of k·π/8, k = 0…8, written out: Math.cos may round differently
// from one engine to the next, these cannot.
const COS8 = [1, 0.9238795325112867, 0.7071067811865476, 0.3826834323650898, 0, -0.3826834323650898, -0.7071067811865476, -0.9238795325112867, -1]
const SIN8 = [0, 0.3826834323650898, 0.7071067811865476, 0.9238795325112867, 1, 0.9238795325112867, 0.7071067811865476, 0.3826834323650898, 0]

const f2 = (v: number): string => String(r2(v))
const xy = (x: number, y: number): string => `${f2(x)} ${f2(y)}`

/** A turn sharper than this (the cosine of the angle between two steps)
 *  starts a new piece, each with round ends: one outline folding back on
 *  itself would leave holes where it crosses. */
const SHARP = -0.3

/**
 * The filled outline of a stroke through `pts` (own coordinates), as path
 * data: variable width from pressure, tapered pen ends, round joins at sharp
 * turns, round caps for a pen and flat ones for a highlighter. A single point
 * is a dot.
 */
export function inkPath(pts0: Sample[], sw: number, brush: Brush): string {
  const pts: Sample[] = []
  for (const q of pts0) {
    if (!fin(q.x) || !fin(q.y)) continue
    const last = pts[pts.length - 1]
    if (last && Math.abs(last.x - q.x) < 1e-6 && Math.abs(last.y - q.y) < 1e-6) { last.p = Math.max(last.p, q.p); continue }
    pts.push({ x: q.x, y: q.y, p: fin(q.p) ? q.p : 0.5 })
  }
  if (!pts.length) return ''
  const hl = brush === 'highlighter'
  if (pts.length === 1) {
    const c = pts[0], r = radiusAt(sw, brush, c.p)
    let d = ''
    for (let k = 0; k < 16; k++) {
      const i = k % 8, s = k < 8 ? 1 : -1
      d += `${k ? 'L' : 'M'}${xy(c.x + r * COS8[i] * s, c.y + r * SIN8[i] * s)}`
    }
    return d + 'Z'
  }
  // how far along the line each point is
  const lengthOf = (): number[] => {
    const run = [0]
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y
      run.push(run[i - 1] + Math.sqrt(dx * dx + dy * dy))
    }
    return run
  }
  let run = lengthOf()
  const total = run[run.length - 1]
  const w = widthOf(sw)
  const taper = hl ? 0 : Math.min(w * 3, total * 0.3)
  if (taper > 0) {
    // A simplified stroke can be two points for a long straight line. The
    // taper is a width along the line, so the stretches it falls in get
    // points of their own (straight, so the line does not move); else the
    // whole stroke would be as thin as its ends.
    const marks = [taper / 3, (taper * 2) / 3, taper, total - taper, total - (taper * 2) / 3, total - taper / 3].sort((m, n) => m - n)
    const out: Sample[] = [pts[0]]
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], r0 = run[i - 1], len = run[i] - r0
      let lastF = 0
      for (const m of marks) {
        const f = (m - r0) / len
        if (f > lastF + 1e-6 && f < 1 - 1e-6) { out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, p: a.p + (b.p - a.p) * f }); lastF = f }
      }
      out.push(b)
    }
    // copied back one by one: spreading a long list into a call overflows the stack
    pts.length = 0
    for (const q of out) pts.push(q)
    run = lengthOf()
  }
  const ease = (d: number): number => { if (!(taper > 0)) return 1; const f = Math.min(1, d / taper); return 0.3 + 0.7 * f * (2 - f) }
  const rad = pts.map((q, i) => radiusAt(sw, brush, q.p) * ease(run[i]) * ease(total - run[i]))
  // unit steps between points
  const dir: Pt[] = []
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y
    const len = Math.sqrt(dx * dx + dy * dy)
    dir.push({ x: dx / len, y: dy / len })
  }
  // pieces between sharp turns
  const cuts = [0]
  for (let i = 1; i < pts.length - 1; i++) if (dir[i - 1].x * dir[i].x + dir[i - 1].y * dir[i].y < SHARP) cuts.push(i)
  cuts.push(pts.length - 1)
  let d = ''
  for (let c = 0; c + 1 < cuts.length; c++) {
    const a = cuts[c], b = cuts[c + 1]
    const L: Pt[] = [], R: Pt[] = [], T: Pt[] = []
    for (let i = a; i <= b; i++) {
      // the tangent: across the point, from the neighbours inside this piece
      const p0 = pts[Math.max(a, i - 1)], p1 = pts[Math.min(b, i + 1)]
      let tx = p1.x - p0.x, ty = p1.y - p0.y
      let len = Math.sqrt(tx * tx + ty * ty)
      if (!(len > 1e-9)) { const s = dir[Math.min(dir.length - 1, Math.max(0, i - 1))]; tx = s.x; ty = s.y; len = 1 }
      tx /= len; ty /= len
      T.push({ x: tx, y: ty })
      const r = rad[i]
      L.push({ x: pts[i].x - ty * r, y: pts[i].y + tx * r })
      R.push({ x: pts[i].x + ty * r, y: pts[i].y - tx * r })
    }
    const side = (S: Pt[]): string => {
      // through the midpoints, with each point as the control: smooth, and
      // still within the width of the stroke
      let out = ''
      for (let i = 1; i < S.length - 1; i++) out += `Q${xy(S[i].x, S[i].y)} ${xy((S[i].x + S[i + 1].x) / 2, (S[i].y + S[i + 1].y) / 2)}`
      return out + `L${xy(S[S.length - 1].x, S[S.length - 1].y)}`
    }
    const cap = (i: number, k: number, back: boolean): string => {
      // half a circle about point i, from one side round the front (or the back) to the other
      const ctr = pts[i], t = T[k], r = rad[i]
      const nx = -t.y, ny = t.x, s = back ? -1 : 1
      let out = ''
      for (let j = 1; j < 8; j++) out += `L${xy(ctr.x + s * r * (nx * COS8[j] + t.x * SIN8[j]), ctr.y + s * r * (ny * COS8[j] + t.y * SIN8[j]))}`
      return out
    }
    const n = b - a
    d += `M${xy(L[0].x, L[0].y)}` + side(L)
    if (!(hl && b === pts.length - 1)) d += cap(b, n, false)
    d += `L${xy(R[n].x, R[n].y)}` + side(R.slice().reverse())
    if (!(hl && a === 0)) d += cap(a, 0, true)
    d += 'Z'
  }
  return d
}

/** The outline of an ink item in its own coordinates. */
export function inkShapePath(s: Shape): string {
  return inkPath(localPoints(s), lookOf(s).sw, brushOf(s))
}

// ───────────────────────────────────────────────────── hit testing, lasso

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  const t = l2 > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0
  const ex = a.x + dx * t - p.x, ey = a.y + dy * t - p.y
  return Math.sqrt(ex * ex + ey * ey)
}

const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

/** The distance between two segments: 0 when they cross. */
export function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b))
}

/**
 * Does the segment a–b (own coordinates; a point when a = b) come within
 * `tol` of what is drawn of stroke `s`? What a click on a stroke and the
 * eraser both ask: near the line, never anywhere in its box.
 */
export function inkTouches(s: Shape, a: Pt, b: Pt, tol: number): boolean {
  const pts = localPoints(s)
  const look = lookOf(s), brush = brushOf(s)
  if (pts.length === 1) return segDist(pts[0], a, b) <= tol + radiusAt(look.sw, brush, pts[0].p)
  for (let i = 1; i < pts.length; i++) {
    const r = Math.max(radiusAt(look.sw, brush, pts[i - 1].p), radiusAt(look.sw, brush, pts[i].p))
    if (segSegDist(a, b, pts[i - 1], pts[i]) <= tol + r) return true
  }
  return false
}

/** Is `p` inside the polygon (even-odd)? The lasso's question. */
export function insidePolygon(poly: readonly Pt[], p: Pt): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** The bounds of a polygon. */
export function polyBox(poly: readonly Pt[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  return poly.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 }
}

/** A page point in a shape's own coordinates (its turn undone), and back.
 *  For interaction only: drawing never needs them. */
export function toLocal(s: Shape, p: Pt): Pt {
  const cx = s.x + s.w / 2, cy = s.y + s.h / 2
  let x = p.x - cx, y = p.y - cy
  if (s.rot) {
    const r = (-s.rot * Math.PI) / 180
    const c = Math.cos(r), n = Math.sin(r)
    ;[x, y] = [x * c - y * n, x * n + y * c]
  }
  return { x: x + s.w / 2, y: y + s.h / 2 }
}

export function toPageFrom(s: Shape, p: Pt): Pt {
  let x = p.x - s.w / 2, y = p.y - s.h / 2
  if (s.rot) {
    const r = (s.rot * Math.PI) / 180
    const c = Math.cos(r), n = Math.sin(r)
    ;[x, y] = [x * c - y * n, x * n + y * c]
  }
  return { x: x + s.x + s.w / 2, y: y + s.y + s.h / 2 }
}

/** A stroke's points on the page. */
export const inkPagePoints = (s: Shape): Pt[] => localPoints(s).map((q) => toPageFrom(s, q))
