// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The "Sketch" look: an outline drawn as if by hand, from our own path data.
//
// THE GEOMETRY IS NEVER CHANGED. A shape's box, a connector's route, hit
// testing, snapping and the connectors that meet a shape all read the clean
// outline (kinds.ts, router.ts). This file only turns that outline's path data
// into another path that wanders a little around it, for the stroke.
//
// HOW (our own construction, not any other tool's):
//   1. the path is read (M L H V C Q A Z, absolute or relative) and flattened
//      into runs of points: a line keeps its two ends, a cubic is sampled at
//      eight even steps, an arc is halved again and again;
//   2. a long straight side gets a point every 120 px, so it can wander;
//   3. every point moves by up to `amp` px in x and in y, drawn from a small
//      integer generator seeded by a number the caller derives from the item
//      (so a shape always wobbles the same way, wherever it is in the list);
//   4. consecutive points are joined by cubics. At a smooth point the curve
//      keeps one direction through it; at a corner each piece leaves along
//      itself. Every piece also bows sideways a little, so a straight side
//      reads as one hand-drawn stroke.
//   The caller draws this twice, with two seeds, the second pass thinner.
//
// DETERMINISM (the router's rules, DECISIONS 2026-12-01): only +, -, *, / and
// Math.sqrt, which IEEE 754 rounds the same on every engine; no sine, cosine,
// atan2 or hypot, no Math.random, no time. An arc is never measured by its
// angle: it is split at the middle of its two end directions, which is a sum
// and a square root. Numbers are written to two decimals. So node, Chromium and
// WebKit write the same string, which scripts/test-draw-svg.ts pins.

import type { Pt } from './model.ts'

/** FNV-1a over the UTF-16 code units of `s`: a 32-bit seed for an item. */
export function hash32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** A small seeded generator (mulberry32): numbers in [0, 1), the same on every
 *  engine, since it is integer arithmetic until one exact division. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One run of the flattened path. `smooth[i]` is true for a point sampled
 *  inside a curve, where the outline has no corner. */
export interface Run { pts: Pt[]; smooth: boolean[]; closed: boolean }

const TOKEN = /([MmLlHhVvCcQqAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|([\s,]+)|(.)/g
const ARGS: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, q: 4, a: 7, z: 0 }
/** The most points one outline is flattened to: a hostile path cannot make a
 *  render slow. */
const MAX_POINTS = 4000
const CUBIC_STEPS = 8

const sqrt = Math.sqrt

function cubicPts(p0: Pt, p1: Pt, p2: Pt, p3: Pt, out: Run): void {
  for (let i = 1; i <= CUBIC_STEPS; i++) {
    const t = i / CUBIC_STEPS, m = 1 - t
    const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t
    out.pts.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y })
    out.smooth.push(i < CUBIC_STEPS)
  }
}

/** The direction halfway along the arc from unit vector u to unit vector v,
 *  turning the positive way (dir 1, SVG's sweep 1) or the other. */
function midDir(u: Pt, v: Pt, dir: number): Pt {
  const sx = u.x + v.x, sy = u.y + v.y
  const len = sqrt(sx * sx + sy * sy)
  if (len < 1e-9) return dir > 0 ? { x: -u.y, y: u.x } : { x: u.y, y: -u.x } // half a turn
  const m = { x: sx / len, y: sy / len }
  return (u.x * v.y - u.y * v.x) * dir >= 0 ? m : { x: -m.x, y: -m.y }
}

function arcDirs(u: Pt, v: Pt, dir: number, depth: number, out: Pt[]): void {
  if (depth === 0) { out.push(v); return }
  const m = midDir(u, v, dir)
  arcDirs(u, m, dir, depth - 1, out)
  arcDirs(m, v, dir, depth - 1, out)
}

/** An elliptical arc as points, by endpoint (SVG's rules, rotation 0). */
function arcPts(p0: Pt, rx0: number, ry0: number, rot: number, large: boolean, sweep: boolean, p1: Pt, out: Run): void {
  const rx = Math.abs(rx0), ry = Math.abs(ry0)
  if (!rx || !ry || rot !== 0) { out.pts.push(p1); out.smooth.push(false); return }
  // in a space where the ellipse is a circle of radius 1
  const x0 = p0.x / rx, y0 = p0.y / ry, x1 = p1.x / rx, y1 = p1.y / ry
  const hx = (x0 - x1) / 2, hy = (y0 - y1) / 2
  const d2 = hx * hx + hy * hy
  if (d2 === 0) return
  const s = d2 > 1 ? sqrt(d2) : 1 // radii too small: grown, as SVG does
  const k = sqrt(Math.max(0, (s * s - d2) / d2)) * (large !== sweep ? 1 : -1)
  const cx = (x0 + x1) / 2 + k * hy, cy = (y0 + y1) / 2 - k * hx
  const u = { x: (x0 - cx) / s, y: (y0 - cy) / s }
  const v = { x: (x1 - cx) / s, y: (y1 - cy) / s }
  const dirs: Pt[] = []
  arcDirs(u, v, sweep ? 1 : -1, Math.max(rx, ry) * s < 16 ? 2 : 3, dirs)
  dirs.forEach((m, i) => {
    const last = i === dirs.length - 1
    out.pts.push(last ? { x: p1.x, y: p1.y } : { x: (cx + s * m.x) * rx, y: (cy + s * m.y) * ry })
    out.smooth.push(!last)
  })
}

/**
 * Path data as runs of points, or null when it holds anything this reader
 * does not take (it then gets no wobble and is drawn clean).
 */
export function flatten(d: string): Run[] | null {
  if (typeof d !== 'string' || d.length > 200000) return null
  const toks: Array<string | number> = []
  for (const m of d.matchAll(TOKEN)) {
    if (m[4] !== undefined) return null
    if (m[1] !== undefined) toks.push(m[1])
    else if (m[2] !== undefined) { const v = Number(m[2]); if (!Number.isFinite(v)) return null; toks.push(v) }
  }
  const runs: Run[] = []
  let run: Run | null = null
  let cur: Pt = { x: 0, y: 0 }, start: Pt = { x: 0, y: 0 }
  let count = 0
  const open = (p: Pt): Run => {
    if (run && run.pts.length > 1) runs.push(run)
    run = { pts: [{ ...p }], smooth: [false], closed: false }
    return run
  }
  let i = 0
  let cmd = ''
  while (i < toks.length) {
    const tk = toks[i]
    if (typeof tk === 'string') { cmd = tk; i++ } else if (!cmd || cmd === 'z' || cmd === 'Z') return null
    const lc = cmd.toLowerCase()
    const rel = cmd !== cmd.toUpperCase()
    const nArgs = ARGS[lc]
    if (nArgs === undefined) return null
    if (lc === 'z') {
      const r = run as Run | null
      if (r) {
        r.closed = true
        const a = r.pts[0], b = r.pts[r.pts.length - 1]
        if (r.pts.length > 1 && Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9) { r.pts.pop(); r.smooth.pop() }
        if (r.pts.length > 1) runs.push(r)
        run = null
      }
      cur = { ...start }
      continue
    }
    const a: number[] = []
    for (let k = 0; k < nArgs; k++) {
      const v = toks[i + k]
      if (typeof v !== 'number') return null
      a.push(v)
    }
    i += nArgs
    const ox = rel ? cur.x : 0, oy = rel ? cur.y : 0
    const r: Run = run ?? open(cur)
    switch (lc) {
      case 'm': {
        cur = { x: a[0] + ox, y: a[1] + oy }
        start = { ...cur }
        open(cur)
        cmd = rel ? 'l' : 'L' // more pairs after a move are lines
        break
      }
      case 'l': cur = { x: a[0] + ox, y: a[1] + oy }; r.pts.push(cur); r.smooth.push(false); break
      case 'h': cur = { x: a[0] + ox, y: cur.y }; r.pts.push(cur); r.smooth.push(false); break
      case 'v': cur = { x: cur.x, y: a[0] + oy }; r.pts.push(cur); r.smooth.push(false); break
      case 'c': {
        const p3 = { x: a[4] + ox, y: a[5] + oy }
        cubicPts(cur, { x: a[0] + ox, y: a[1] + oy }, { x: a[2] + ox, y: a[3] + oy }, p3, r)
        cur = p3
        break
      }
      case 'q': {
        const q = { x: a[0] + ox, y: a[1] + oy }, p3 = { x: a[2] + ox, y: a[3] + oy }
        cubicPts(cur, { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) },
          { x: p3.x + (2 / 3) * (q.x - p3.x), y: p3.y + (2 / 3) * (q.y - p3.y) }, p3, r)
        cur = p3
        break
      }
      case 'a': {
        const p1 = { x: a[5] + ox, y: a[6] + oy }
        arcPts(cur, a[0], a[1], a[2], a[3] !== 0, a[4] !== 0, p1, r)
        cur = p1
        break
      }
    }
    count = runs.reduce((s, q) => s + q.pts.length, 0) + ((run as Run | null)?.pts.length ?? 0)
    if (count > MAX_POINTS) return null
  }
  const last = run as Run | null
  if (last && last.pts.length > 1) runs.push(last)
  return runs
}

/** A finite number to two decimals, never "-0". */
function n(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const r = Math.round(v * 100) / 100
  return String(r === 0 ? 0 : r)
}

/** A side longer than this gets points along it, so it can wander. */
const LONG = 120

function wobbleRun(run: Run, next: () => number, amp: number): string {
  // 1. points, with long straight sides split
  const P: Pt[] = [], S: boolean[] = []
  const m0 = run.pts.length
  const sides = run.closed ? m0 : m0 - 1
  for (let i = 0; i < m0; i++) {
    P.push(run.pts[i]); S.push(run.smooth[i])
    if (i >= sides) continue
    const a = run.pts[i], b = run.pts[(i + 1) % m0]
    const dx = b.x - a.x, dy = b.y - a.y
    const k = Math.min(64, Math.ceil(sqrt(dx * dx + dy * dy) / LONG))
    for (let j = 1; j < k; j++) { P.push({ x: a.x + (dx * j) / k, y: a.y + (dy * j) / k }); S.push(true) }
  }
  const m = P.length
  const at = (i: number): Pt => P[(i + m) % m]
  // 2. which points are corners: an end of an open run, or a turn of more
  //    than about 25 degrees
  const smooth = P.map((p, i) => {
    if (!run.closed && (i === 0 || i === m - 1)) return false
    if (S[i]) return true
    const a = at(i - 1), b = at(i + 1)
    const ux = p.x - a.x, uy = p.y - a.y, vx = b.x - p.x, vy = b.y - p.y
    const lu = sqrt(ux * ux + uy * uy), lv = sqrt(vx * vx + vy * vy)
    return lu > 1e-9 && lv > 1e-9 && (ux * vx + uy * vy) / (lu * lv) > 0.9
  })
  // 3. every point moved a little
  const Q = P.map((p) => ({ x: p.x + (next() * 2 - 1) * amp, y: p.y + (next() * 2 - 1) * amp }))
  const q = (i: number): Pt => Q[(i + m) % m]
  const tangent = (i: number): Pt | null => {
    if (!smooth[i]) return null
    const a = q(i - 1), b = q(i + 1)
    const dx = b.x - a.x, dy = b.y - a.y
    const len = sqrt(dx * dx + dy * dy)
    return len > 1e-9 ? { x: dx / len, y: dy / len } : null
  }
  const T = Q.map((_, i) => tangent(i))
  // 4. joined by cubics that bow a little
  let out = `M${n(Q[0].x)} ${n(Q[0].y)}`
  for (let i = 0; i < (run.closed ? m : m - 1); i++) {
    const a = Q[i], b = q(i + 1)
    const dx = b.x - a.x, dy = b.y - a.y
    const len = sqrt(dx * dx + dy * dy)
    const bow = (next() * 2 - 1) * amp * 0.7 * Math.min(1, len / 40)
    if (len < 1e-6) continue
    const ux = dx / len, uy = dy / len
    const t0 = T[i] ?? { x: ux, y: uy }, t1 = T[(i + 1) % m] ?? { x: ux, y: uy }
    const h = len / 3
    const px = -uy * bow, py = ux * bow
    out += `C${n(a.x + t0.x * h + px)} ${n(a.y + t0.y * h + py)} ${n(b.x - t1.x * h + px)} ${n(b.y - t1.y * h + py)} ${n(b.x)} ${n(b.y)}`
  }
  return run.closed ? out + 'Z' : out
}

/**
 * `d` drawn by hand: the same outline, wandering by up to `amp` px, the same
 * for the same `seed` everywhere. Null when `d` cannot be read; the caller
 * then strokes `d` itself.
 */
export function wobble(d: string, seed: number, amp: number): string | null {
  const runs = flatten(d)
  if (!runs || !runs.length) return null
  const a = Number.isFinite(amp) ? Math.min(Math.max(amp, 0), 8) : 0
  const next = rng(seed)
  return runs.map((r) => wobbleRun(r, next, a)).join('')
}

/** The second pass's seed, from the first's. */
export const seed2 = (seed: number): number => (seed ^ 0x9e3779b9) >>> 0
