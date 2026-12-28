// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pure DOM-free SVG vector morph engine for Pen / path shapes (#1113).
//
// Parses any SVG `d` string (all commands M/L/H/V/C/S/Q/T/A/Z, relative or
// absolute, implicit repeats, scientific notation, compact arc flags) into
// normalized absolute cubic Bézier subpaths, maps source coordinates across
// differing `pathBox` viewBoxes, matches subpath counts, equalizes segment
// counts with exact de Casteljau subdivision, aligns closed-subpath winding
// and cyclic start rotation to minimize twist, and evaluates compact
// interpolated SVG path strings at any `t ∈ [0, 1]`.

export interface Pt {
  x: number
  y: number
}

export interface CubicSeg {
  p0: Pt
  c1: Pt
  c2: Pt
  p3: Pt
}

export interface CubicSubpath {
  segs: CubicSeg[]
  closed: boolean
}

export interface PathMorphInput {
  d: string
  pathBox?: [number, number, number, number]
  w: number
  h: number
}

export interface PathMorphPlan {
  eval(t: number): string
}

/** Upper bound on total cubic segments across a path so a huge vector never
 *  stalls a transition frame (falls back gracefully to box morph). */
export const MAX_MORPH_SEGMENTS = 2048

const EPS = 1e-6

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) })
const dist = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y)

function lineToCubic(p0: Pt, p3: Pt): CubicSeg {
  return {
    p0,
    c1: { x: p0.x + (p3.x - p0.x) / 3, y: p0.y + (p3.y - p0.y) / 3 },
    c2: { x: p0.x + (2 * (p3.x - p0.x)) / 3, y: p0.y + (2 * (p3.y - p0.y)) / 3 },
    p3,
  }
}

function quadToCubic(p0: Pt, q1: Pt, p2: Pt): CubicSeg {
  return {
    p0,
    c1: { x: p0.x + (2 / 3) * (q1.x - p0.x), y: p0.y + (2 / 3) * (q1.y - p0.y) },
    c2: { x: p2.x + (2 / 3) * (q1.x - p2.x), y: p2.y + (2 / 3) * (q1.y - p2.y) },
    p3: p2,
  }
}

function vecAngle(ux: number, uy: number, vx: number, vy: number): number {
  const dot = ux * vx + uy * vy
  const len = Math.hypot(ux, uy) * Math.hypot(vx, vy)
  const cos = len > 0 ? Math.max(-1, Math.min(1, dot / len)) : 1
  const ang = Math.acos(cos)
  return ux * vy - uy * vx < 0 ? -ang : ang
}

/**
 * Convert an SVG elliptical arc `(x1,y1) → (x2,y2)` into piecewise cubic
 * Bézier segments (at most π/2 per piece) using W3C SVG 1.1 Appendix F.6.5 /
 * F.6.6 endpoint-to-center parameterization.
 */
export function arcToCubics(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  angleDeg: number,
  largeArc: number,
  sweep: number,
  x2: number,
  y2: number,
): CubicSeg[] {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-9) return []
  let rx = Math.abs(rxIn)
  let ry = Math.abs(ryIn)
  if (rx < 1e-9 || ry < 1e-9) {
    return [lineToCubic({ x: x1, y: y1 }, { x: x2, y: y2 })]
  }

  const phi = (angleDeg * Math.PI) / 180
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)

  // F.6.5.1: transformed midpoint
  const dx2 = (x1 - x2) / 2
  const dy2 = (y1 - y2) / 2
  const x1p = cosPhi * dx2 + sinPhi * dy2
  const y1p = -sinPhi * dx2 + cosPhi * dy2

  // F.6.6.2 / F.6.6.3: scale radii up if too small to bridge endpoints
  let rxSq = rx * rx
  let rySq = ry * ry
  const x1pSq = x1p * x1p
  const y1pSq = y1p * y1p
  const lambda = x1pSq / rxSq + y1pSq / rySq
  if (lambda > 1) {
    const s = Math.sqrt(lambda)
    rx *= s
    ry *= s
    rxSq = rx * rx
    rySq = ry * ry
  }

  // F.6.5.2: center in primed frame
  const num = Math.max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq)
  const den = rxSq * y1pSq + rySq * x1pSq
  const sign = (largeArc ? 1 : 0) === (sweep ? 1 : 0) ? -1 : 1
  const coef = sign * Math.sqrt(den > 0 ? num / den : 0)
  const cxp = coef * ((rx * y1p) / ry)
  const cyp = coef * (-(ry * x1p) / rx)

  // F.6.5.3: center in original frame
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2

  // F.6.5.5 / F.6.5.6: start angle and sweep delta
  const ux = (x1p - cxp) / rx
  const uy = (y1p - cyp) / ry
  const vx = (-x1p - cxp) / rx
  const vy = (-y1p - cyp) / ry
  const theta1 = vecAngle(1, 0, ux, uy)
  let dTheta = vecAngle(ux, uy, vx, vy)
  if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI
  if (sweep && dTheta < 0) dTheta += 2 * Math.PI

  const pieces = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)))
  const delta = dTheta / pieces
  const alpha = (4 / 3) * Math.tan(delta / 4)

  const mapPt = (x: number, y: number): Pt => ({
    x: cx + cosPhi * (rx * x) - sinPhi * (ry * y),
    y: cy + sinPhi * (rx * x) + cosPhi * (ry * y),
  })

  const out: CubicSeg[] = []
  let prevEnd: Pt = { x: x1, y: y1 }
  for (let i = 0; i < pieces; i++) {
    const a1 = theta1 + i * delta
    const a2 = a1 + delta
    const cos1 = Math.cos(a1)
    const sin1 = Math.sin(a1)
    const cos2 = Math.cos(a2)
    const sin2 = Math.sin(a2)
    const c1 = mapPt(cos1 - alpha * sin1, sin1 + alpha * cos1)
    const c2 = mapPt(cos2 + alpha * sin2, sin2 - alpha * cos2)
    const p3 = i === pieces - 1 ? { x: x2, y: y2 } : mapPt(cos2, sin2)
    out.push({ p0: prevEnd, c1, c2, p3 })
    prevEnd = p3
  }
  return out
}

const NUM_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
const CMD_RE = /^[MmLlHhVvCcSsQqTtAaZz]$/

/**
 * Parse an SVG path `d` string into absolute cubic Bézier subpaths.
 * Returns `null` on empty, malformed, non-finite, or oversized paths.
 */
export function parsePathToCubics(d: string, maxSegments = MAX_MORPH_SEGMENTS): CubicSubpath[] | null {
  if (typeof d !== 'string' || !d.trim()) return null

  const len = d.length
  let pos = 0

  const isWs = (ch: string) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
  const skipWs = () => {
    while (pos < len && isWs(d[pos])) pos++
  }
  const skipCommaWs = () => {
    skipWs()
    if (pos < len && d[pos] === ',') {
      pos++
      skipWs()
    }
  }
  const readNum = (allowComma: boolean): number => {
    if (allowComma) skipCommaWs()
    else skipWs()
    if (pos >= len) return NaN
    NUM_RE.lastIndex = pos
    const m = NUM_RE.exec(d)
    if (!m) return NaN
    pos = NUM_RE.lastIndex
    const v = Number(m[0])
    return Number.isFinite(v) ? v : NaN
  }
  // SVG arc grammar: large-arc-flag and sweep-flag are single 0/1 digits that
  // may have no separator between them or the following coordinate (e.g. "0110").
  const readFlag = (): number => {
    skipCommaWs()
    if (pos >= len) return NaN
    const ch = d[pos]
    if (ch !== '0' && ch !== '1') return NaN
    pos++
    return ch === '1' ? 1 : 0
  }

  const subpaths: CubicSubpath[] = []
  let curSegs: CubicSeg[] | null = null
  let cur: Pt = { x: 0, y: 0 }
  let start: Pt = { x: 0, y: 0 }
  let lastC: Pt | null = null
  let lastQ: Pt | null = null
  let hasStarted = false
  let totalSegs = 0

  const pushSeg = (seg: CubicSeg): boolean => {
    if (++totalSegs > maxSegments) return false
    if (!curSegs) {
      curSegs = []
      start = { ...cur }
    }
    curSegs.push(seg)
    return true
  }

  const flushOpen = () => {
    if (curSegs && curSegs.length > 0) {
      subpaths.push({ segs: curSegs, closed: false })
    }
    curSegs = null
  }

  const closeCurrent = (): boolean => {
    if (curSegs) {
      if (dist(cur, start) > EPS) {
        if (!pushSeg(lineToCubic(cur, start))) return false
      }
      if (curSegs.length > 0) {
        subpaths.push({ segs: curSegs, closed: true })
      }
      curSegs = null
    }
    cur = { ...start }
    lastC = null
    lastQ = null
    return true
  }

  const readTuple = (cmd: string): boolean => {
    const rel = cmd === cmd.toLowerCase()
    const C = cmd.toUpperCase()

    if (C === 'M') {
      const x = readNum(false)
      const y = readNum(true)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false
      flushOpen()
      // Per SVG spec, an initial relative `m` is treated as absolute (cur is 0,0).
      cur = rel && hasStarted ? { x: cur.x + x, y: cur.y + y } : { x, y }
      start = { ...cur }
      curSegs = []
      hasStarted = true
      lastC = null
      lastQ = null
      return true
    }

    if (C === 'L') {
      const x = readNum(false)
      const y = readNum(true)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false
      const p3 = rel ? { x: cur.x + x, y: cur.y + y } : { x, y }
      if (!pushSeg(lineToCubic(cur, p3))) return false
      cur = p3
      lastC = null
      lastQ = null
      return true
    }

    if (C === 'H') {
      const x = readNum(false)
      if (!Number.isFinite(x)) return false
      const p3 = { x: rel ? cur.x + x : x, y: cur.y }
      if (!pushSeg(lineToCubic(cur, p3))) return false
      cur = p3
      lastC = null
      lastQ = null
      return true
    }

    if (C === 'V') {
      const y = readNum(false)
      if (!Number.isFinite(y)) return false
      const p3 = { x: cur.x, y: rel ? cur.y + y : y }
      if (!pushSeg(lineToCubic(cur, p3))) return false
      cur = p3
      lastC = null
      lastQ = null
      return true
    }

    if (C === 'C') {
      const x1 = readNum(false)
      const y1 = readNum(true)
      const x2 = readNum(true)
      const y2 = readNum(true)
      const x = readNum(true)
      const y = readNum(true)
      if (
        !Number.isFinite(x1) || !Number.isFinite(y1) ||
        !Number.isFinite(x2) || !Number.isFinite(y2) ||
        !Number.isFinite(x) || !Number.isFinite(y)
      ) return false
      const c1 = rel ? { x: cur.x + x1, y: cur.y + y1 } : { x: x1, y: y1 }
      const c2 = rel ? { x: cur.x + x2, y: cur.y + y2 } : { x: x2, y: y2 }
      const p3 = rel ? { x: cur.x + x, y: cur.y + y } : { x, y }
      if (!pushSeg({ p0: cur, c1, c2, p3 })) return false
      lastC = c2
      lastQ = null
      cur = p3
      return true
    }

    if (C === 'S') {
      const x2 = readNum(false)
      const y2 = readNum(true)
      const x = readNum(true)
      const y = readNum(true)
      if (!Number.isFinite(x2) || !Number.isFinite(y2) || !Number.isFinite(x) || !Number.isFinite(y)) return false
      const c1 = lastC ? { x: 2 * cur.x - lastC.x, y: 2 * cur.y - lastC.y } : { ...cur }
      const c2 = rel ? { x: cur.x + x2, y: cur.y + y2 } : { x: x2, y: y2 }
      const p3 = rel ? { x: cur.x + x, y: cur.y + y } : { x, y }
      if (!pushSeg({ p0: cur, c1, c2, p3 })) return false
      lastC = c2
      lastQ = null
      cur = p3
      return true
    }

    if (C === 'Q') {
      const x1 = readNum(false)
      const y1 = readNum(true)
      const x = readNum(true)
      const y = readNum(true)
      if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x) || !Number.isFinite(y)) return false
      const q1 = rel ? { x: cur.x + x1, y: cur.y + y1 } : { x: x1, y: y1 }
      const p2 = rel ? { x: cur.x + x, y: cur.y + y } : { x, y }
      if (!pushSeg(quadToCubic(cur, q1, p2))) return false
      lastQ = q1
      lastC = null
      cur = p2
      return true
    }

    if (C === 'T') {
      const x = readNum(false)
      const y = readNum(true)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false
      const q1 = lastQ ? { x: 2 * cur.x - lastQ.x, y: 2 * cur.y - lastQ.y } : { ...cur }
      const p2 = rel ? { x: cur.x + x, y: cur.y + y } : { x, y }
      if (!pushSeg(quadToCubic(cur, q1, p2))) return false
      lastQ = q1
      lastC = null
      cur = p2
      return true
    }

    if (C === 'A') {
      const rx = readNum(false)
      const ry = readNum(true)
      const rot = readNum(true)
      const fA = readFlag()
      const fS = readFlag()
      const x = readNum(true)
      const y = readNum(true)
      if (
        !Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rot) ||
        !Number.isFinite(fA) || !Number.isFinite(fS) ||
        !Number.isFinite(x) || !Number.isFinite(y)
      ) return false
      const p3 = rel ? { x: cur.x + x, y: cur.y + y } : { x, y }
      const segs = arcToCubics(cur.x, cur.y, rx, ry, rot, fA, fS, p3.x, p3.y)
      for (const s of segs) {
        if (!pushSeg(s)) return false
      }
      cur = p3
      lastC = null
      lastQ = null
      return true
    }

    return false
  }

  let cmd = ''
  skipWs()
  while (pos < len) {
    const ch = d[pos]
    if (CMD_RE.test(ch)) {
      cmd = ch
      pos++
      if (!hasStarted && cmd !== 'M' && cmd !== 'm') return null
      if (cmd === 'Z' || cmd === 'z') {
        if (!closeCurrent()) return null
        cmd = ''
        skipWs()
        continue
      }
      if (!readTuple(cmd)) return null
      if (cmd === 'M') cmd = 'L'
      else if (cmd === 'm') cmd = 'l'
    } else if (cmd) {
      skipCommaWs()
      if (pos >= len || CMD_RE.test(d[pos])) return null
      if (!readTuple(cmd)) return null
    } else {
      return null
    }
    skipWs()
  }

  flushOpen()
  return subpaths.length > 0 ? subpaths : null
}

/** Evaluate a cubic Bézier at parameter `t`. */
export function cubicAt(seg: CubicSeg, t: number): Pt {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * seg.p0.x + b * seg.c1.x + c * seg.c2.x + d * seg.p3.x,
    y: a * seg.p0.y + b * seg.c1.y + c * seg.c2.y + d * seg.p3.y,
  }
}

/** Exact de Casteljau subdivision of a cubic Bézier at `t` (default 0.5). */
export function splitCubic(seg: CubicSeg, t = 0.5): [CubicSeg, CubicSeg] {
  const { p0, c1, c2, p3 } = seg
  const q0 = lerpPt(p0, c1, t)
  const q1 = lerpPt(c1, c2, t)
  const q2 = lerpPt(c2, p3, t)
  const r0 = lerpPt(q0, q1, t)
  const r1 = lerpPt(q1, q2, t)
  const mid = lerpPt(r0, r1, t)
  return [
    { p0, c1: q0, c2: r0, p3: mid },
    { p0: mid, c1: r1, c2: q2, p3 },
  ]
}

/** Approximate arc length: average of chord and control-polygon lengths.
 *  Exact for straight segments and strictly positive even for closed loops. */
function segLength(seg: CubicSeg): number {
  const chord = dist(seg.p0, seg.p3)
  const poly = dist(seg.p0, seg.c1) + dist(seg.c1, seg.c2) + dist(seg.c2, seg.p3)
  return (chord + poly) / 2
}

/** Subdivide the longest segments in `segs` until its length reaches `target`. */
function subdivideToCount(segs: CubicSeg[], target: number): CubicSeg[] {
  if (segs.length >= target) return segs.slice()
  const out = segs.slice()
  const lens = out.map(segLength)
  while (out.length < target) {
    let best = 0
    let bestLen = -1
    for (let i = 0; i < lens.length; i++) {
      if (lens[i] > bestLen) {
        bestLen = lens[i]
        best = i
      }
    }
    const [left, right] = splitCubic(out[best], 0.5)
    out.splice(best, 1, left, right)
    lens.splice(best, 1, segLength(left), segLength(right))
  }
  return out
}

function reverseSegs(segs: ReadonlyArray<CubicSeg>): CubicSeg[] {
  const out: CubicSeg[] = new Array(segs.length)
  for (let i = 0; i < segs.length; i++) {
    const s = segs[segs.length - 1 - i]
    out[i] = { p0: s.p3, c1: s.c2, c2: s.c1, p3: s.p0 }
  }
  return out
}

/** Signed shoelace area of a closed cubic subpath (4 samples per segment so
 *  even 1-segment loops and 2-segment circles get their true winding sign). */
function signedArea(segs: ReadonlyArray<CubicSeg>): number {
  const pts: Pt[] = []
  for (const s of segs) {
    pts.push(s.p0, cubicAt(s, 0.25), cubicAt(s, 0.5), cubicAt(s, 0.75))
  }
  let area = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    area += a.x * b.y - b.x * a.y
  }
  return area / 2
}

/** Above this many segments the start point is searched on a sample first:
 *  comparing every start with every anchor is n², 33 ms at 2,000 segments, and
 *  it runs in the frame a transition starts in. */
const EXACT_SHIFT_MAX = 256
const SHIFT_SAMPLES = 64
const SHIFT_FINALISTS = 16

/** The starts worth a full comparison: all of them for an ordinary path, the
 *  best few on a sample of the anchors for a very long one. */
function shiftCandidates(aSegs: ReadonlyArray<CubicSeg>, bSegs: ReadonlyArray<CubicSeg>): number[] {
  const n = aSegs.length
  const all = Array.from({ length: n }, (_, i) => i)
  if (n <= EXACT_SHIFT_MAX) return all
  const costs = new Float64Array(n)
  for (let k = 0; k < SHIFT_SAMPLES; k++) {
    const i = Math.floor((k * n) / SHIFT_SAMPLES)
    const bp = bSegs[i].p0
    for (let shift = 0; shift < n; shift++) {
      const ap = aSegs[(i + shift) % n].p0
      costs[shift] += (ap.x - bp.x) ** 2 + (ap.y - bp.y) ** 2
    }
  }
  return all.sort((x, y) => costs[x] - costs[y]).slice(0, SHIFT_FINALISTS)
}

/** Find the cyclic rotation of `aSegs` minimizing total squared anchor distance to `bSegs`. */
function bestCyclicShift(aSegs: ReadonlyArray<CubicSeg>, bSegs: ReadonlyArray<CubicSeg>): { shift: number; cost: number } {
  const n = aSegs.length
  let bestShift = 0
  let bestCost = Infinity
  for (const shift of shiftCandidates(aSegs, bSegs)) {
    let cost = 0
    for (let i = 0; i < n; i++) {
      const ap = aSegs[(i + shift) % n].p0
      const bp = bSegs[i].p0
      const dx = ap.x - bp.x
      const dy = ap.y - bp.y
      cost += dx * dx + dy * dy
      if (cost >= bestCost) break
    }
    if (cost < bestCost) {
      bestCost = cost
      bestShift = shift
    }
  }
  return { shift: bestShift, cost: bestCost }
}

function rotateSegs(segs: ReadonlyArray<CubicSeg>, shift: number): CubicSeg[] {
  if (shift === 0 || segs.length <= 1) return segs.slice()
  return segs.slice(shift).concat(segs.slice(0, shift))
}

function subpathCentroid(sub: CubicSubpath): Pt {
  let sx = 0
  let sy = 0
  let count = 0
  for (const s of sub.segs) {
    const m = cubicAt(s, 0.5)
    sx += s.p0.x + m.x
    sy += s.p0.y + m.y
    count += 2
  }
  if (!sub.closed && sub.segs.length > 0) {
    const last = sub.segs[sub.segs.length - 1].p3
    sx += last.x
    sy += last.y
    count += 1
  }
  return count > 0 ? { x: sx / count, y: sy / count } : { x: 0, y: 0 }
}

function degenerateSubpath(pt: Pt, segCount: number, closed: boolean): CubicSubpath {
  const segs: CubicSeg[] = new Array(segCount)
  for (let i = 0; i < segCount; i++) {
    segs[i] = { p0: pt, c1: pt, c2: pt, p3: pt }
  }
  return { segs, closed }
}

function mapBoxPt(p: Pt, ax: number, ay: number, sx: number, sy: number, bx: number, by: number): Pt {
  return {
    x: bx + (p.x - ax) * sx,
    y: by + (p.y - ay) * sy,
  }
}

function remapSubpaths(
  subs: ReadonlyArray<CubicSubpath>,
  aBox: [number, number, number, number],
  bBox: [number, number, number, number],
): CubicSubpath[] | null {
  const [ax, ay, aw, ah] = aBox
  const [bx, by, bw, bh] = bBox
  if (
    !Number.isFinite(ax) || !Number.isFinite(ay) || !(aw > 0) || !(ah > 0) ||
    !Number.isFinite(bx) || !Number.isFinite(by) || !(bw > 0) || !(bh > 0)
  ) return null
  if (ax === bx && ay === by && aw === bw && ah === bh) {
    return subs.map((sub) => ({ segs: sub.segs.slice(), closed: sub.closed }))
  }
  const sx = bw / aw
  const sy = bh / ah
  return subs.map((sub) => ({
    closed: sub.closed,
    segs: sub.segs.map((s) => ({
      p0: mapBoxPt(s.p0, ax, ay, sx, sy, bx, by),
      c1: mapBoxPt(s.c1, ax, ay, sx, sy, bx, by),
      c2: mapBoxPt(s.c2, ax, ay, sx, sy, bx, by),
      p3: mapBoxPt(s.p3, ax, ay, sx, sy, bx, by),
    })),
  }))
}

function fmt(v: number, scale = 100): string {
  const n = Math.round(v * scale) / scale
  if (n === 0) return '0'
  const s = String(n)
  return s.includes('e') ? n.toFixed(Math.round(Math.log10(scale))) : s
}

/** Rounding for coordinates in this viewBox, as a power of ten: two decimals
 *  for an ordinary box, more for a small one (a 0..1 or 0..24 box stretched
 *  over a whole slide would otherwise move in visible steps). One step is at
 *  most 1/10,000 of the box, so never as much as a pixel of the drawn shape. */
function roundingFor(box: readonly [number, number, number, number]): number {
  const digits = Math.ceil(Math.log10(10000 / Math.min(box[2], box[3])) - 1e-9)
  return 10 ** Math.min(Math.max(digits, 2), 9)
}

/** Serialize cubic subpaths to a compact SVG path string (2 decimal places, no `-0`). */
export function formatCubics(subpaths: ReadonlyArray<CubicSubpath>): string {
  const parts: string[] = []
  for (const sub of subpaths) {
    if (!sub.segs.length) continue
    const p0 = sub.segs[0].p0
    let s = `M ${fmt(p0.x)} ${fmt(p0.y)}`
    for (const seg of sub.segs) {
      s += ` C ${fmt(seg.c1.x)} ${fmt(seg.c1.y)} ${fmt(seg.c2.x)} ${fmt(seg.c2.y)} ${fmt(seg.p3.x)} ${fmt(seg.p3.y)}`
    }
    if (sub.closed) s += ' Z'
    parts.push(s)
  }
  return parts.join(' ')
}

function resolveBox(input: PathMorphInput): [number, number, number, number] {
  return input.pathBox ?? [0, 0, Math.max(input.w, 1), Math.max(input.h, 1)]
}

/**
 * Prepare a smooth point-to-point vector morph plan from path `a` to path `b`.
 * Coordinates of `a` are normalized from `a`'s viewBox (`pathBox` or `[0,0,w,h]`)
 * into `b`'s viewBox so `eval(0)` matches `a` pixel-for-pixel inside `a`'s frame
 * and `eval(1)` matches `b` pixel-for-pixel inside `b`'s frame.
 * Returns `null` if either path is empty, unparseable, degenerate-boxed, or
 * exceeds `MAX_MORPH_SEGMENTS`.
 */
export function preparePathMorph(a: PathMorphInput, b: PathMorphInput): PathMorphPlan | null {
  const parsedA = parsePathToCubics(a.d)
  const parsedB = parsePathToCubics(b.d)
  if (!parsedA || !parsedB) return null

  const aBox = resolveBox(a)
  const bBox = resolveBox(b)
  const mappedA = remapSubpaths(parsedA, aBox, bBox)
  if (!mappedA) return null

  // Match subpath counts: pair existing subpaths in order, and synthesize
  // zero-size degenerate partners at each extra subpath's centroid.
  const pairCount = Math.max(mappedA.length, parsedB.length)
  const pairs: Array<{ a: CubicSeg[]; b: CubicSeg[]; closed: boolean }> = []
  let totalSegs = 0

  // One turn for the whole outline, taken from its largest contour: a hole is
  // a hole only while it winds against the contour around it (fill-rule
  // nonzero), so turning one contour alone fills it in from the first frame.
  const flat = EPS * bBox[2] * bBox[3]
  let turn = false
  let largest = 0
  for (let i = 0; i < Math.min(mappedA.length, parsedB.length); i++) {
    if (!mappedA[i].closed || !parsedB[i].closed) continue
    const areaA = signedArea(mappedA[i].segs), areaB = signedArea(parsedB[i].segs)
    if (Math.abs(areaA) <= flat || Math.abs(areaB) <= flat || Math.abs(areaA) <= largest) continue
    largest = Math.abs(areaA)
    turn = areaA * areaB < 0
  }

  for (let i = 0; i < pairCount; i++) {
    let subA = mappedA[i]
    let subB = parsedB[i]
    let degenerate = false
    if (!subA) {
      subA = degenerateSubpath(subpathCentroid(subB), subB.segs.length, subB.closed)
      degenerate = true
    } else if (!subB) {
      subB = degenerateSubpath(subpathCentroid(subA), subA.segs.length, subA.closed)
      degenerate = true
    }

    const segCount = Math.max(subA.segs.length, subB.segs.length)
    totalSegs += segCount
    if (totalSegs > MAX_MORPH_SEGMENTS) return null

    let aSegs = subdivideToCount(subA.segs, segCount)
    if (turn && subA.closed) aSegs = reverseSegs(aSegs)
    const bSegs = subdivideToCount(subB.segs, segCount)

    const bothClosed = subA.closed && subB.closed
    if (bothClosed && !degenerate && segCount > 1) {
      const areaA = signedArea(aSegs)
      if (Math.abs(areaA) > flat) {
        const { shift } = bestCyclicShift(aSegs, bSegs)
        aSegs = rotateSegs(aSegs, shift)
      } else {
        // Zero area (e.g. a collapsed line) paints the same either way: pick orientation + shift with least travel.
        const fwd = bestCyclicShift(aSegs, bSegs)
        const revSegs = reverseSegs(aSegs)
        const rev = bestCyclicShift(revSegs, bSegs)
        aSegs = rev.cost < fwd.cost ? rotateSegs(revSegs, rev.shift) : rotateSegs(aSegs, fwd.shift)
      }
    }

    pairs.push({ a: aSegs, b: bSegs, closed: bothClosed })
  }

  const k = roundingFor(bBox)
  return {
    eval(t: number): string {
      const u = t <= 0 ? 0 : t >= 1 ? 1 : t
      const parts: string[] = new Array(pairs.length)
      for (let p = 0; p < pairs.length; p++) {
        const { a: aSegs, b: bSegs, closed } = pairs[p]
        const a0 = aSegs[0].p0
        const b0 = bSegs[0].p0
        let s = `M ${fmt(lerp(a0.x, b0.x, u), k)} ${fmt(lerp(a0.y, b0.y, u), k)}`
        for (let i = 0; i < aSegs.length; i++) {
          const sa = aSegs[i]
          const sb = bSegs[i]
          s +=
            ` C ${fmt(lerp(sa.c1.x, sb.c1.x, u), k)} ${fmt(lerp(sa.c1.y, sb.c1.y, u), k)}` +
            ` ${fmt(lerp(sa.c2.x, sb.c2.x, u), k)} ${fmt(lerp(sa.c2.y, sb.c2.y, u), k)}` +
            ` ${fmt(lerp(sa.p3.x, sb.p3.x, u), k)} ${fmt(lerp(sa.p3.y, sb.p3.y, u), k)}`
        }
        if (closed) s += ' Z'
        parts[p] = s
      }
      return parts.join(' ')
    },
  }
}
