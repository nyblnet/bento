#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Vector point-to-point morph engine for Pen / path shapes (#1113).
//
//   node scripts/test-slides-path-morph.ts
//
// WHAT THIS PROVES (DOM-free, against slides/src/pathmorph.ts):
//   1. SVG path parsing covers every command (M/m, L/l, H/h, V/v, C/c, S/s,
//      Q/q, T/t, A/a, Z/z), relative coordinates, implicit repeats, omitted
//      spaces before signs/decimals, scientific notation, and compact arc flags
//      with no separator ("a5 5 0 0110 0", "01.5.5", "10-10").
//   2. Curve conversions are geometrically exact: quadratic Q/T elevation to
//      cubic, smooth S/T control reflection, elliptical arc A/a (F.6.5/F.6.6,
//      rotated ellipses, radii auto-scaling, degenerate rx=0 line fallback),
//      and de Casteljau subdivision preserving the original curve.
//   3. Morph preparation handles mismatched vertex counts (triangle <->
//      pentagon / star), aligns closed winding and cyclic start rotation to
//      minimize twist, grows/collapses mismatched subpath counts cleanly from
//      their centroids, normalizes across differing pathBox viewBoxes, and
//      keeps open paths open without reversing direction.
//   4. Malformed, empty, degenerate-boxed, and oversized (> MAX_MORPH_SEGMENTS)
//      paths return null to fall back cleanly to box morphing.
import { readFileSync } from 'node:fs'
import {
  MAX_MORPH_SEGMENTS,
  arcToCubics,
  cubicAt,
  formatCubics,
  parsePathToCubics,
  preparePathMorph,
  splitCubic,
  type CubicSeg,
  type CubicSubpath,
  type Pt,
} from '../slides/src/pathmorph.ts'

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol
const nearPt = (a: Pt, b: Pt, tol = 1e-2) => Math.hypot(a.x - b.x, a.y - b.y) <= tol

function quadAt(p0: Pt, q1: Pt, p2: Pt, t: number): Pt {
  const u = 1 - t
  return {
    x: u * u * p0.x + 2 * u * t * q1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * q1.y + t * t * p2.y,
  }
}

function subpathArea(sub: CubicSubpath): number {
  const pts: Pt[] = []
  for (const s of sub.segs) pts.push(s.p0, cubicAt(s, 0.25), cubicAt(s, 0.5), cubicAt(s, 0.75))
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

function sampleSubpath(sub: CubicSubpath, samplesPerSeg = 8): Pt[] {
  const pts: Pt[] = []
  for (const s of sub.segs) {
    for (let k = 0; k < samplesPerSeg; k++) pts.push(cubicAt(s, k / samplesPerSeg))
  }
  if (!sub.closed && sub.segs.length) pts.push(sub.segs[sub.segs.length - 1].p3)
  return pts
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function hausdorffApprox(a: CubicSubpath, b: CubicSubpath): number {
  const pa = sampleSubpath(a, 16)
  const pb = sampleSubpath(b, 16)
  const directed = (from: Pt[], to: Pt[], closed: boolean) => {
    const n = to.length
    const edges = closed ? n : n - 1
    let worst = 0
    for (const p of from) {
      let best = Infinity
      for (let i = 0; i < edges; i++) {
        const d = distToSeg(p, to[i], to[(i + 1) % n])
        if (d < best) best = d
      }
      if (best > worst) worst = best
    }
    return worst
  }
  return Math.max(directed(pa, pb, b.closed), directed(pb, pa, a.closed))
}

console.log('\nSVG path parser: commands, compact grammar, scientific notation\n')
{
  // M/L/H/V/Z absolute and relative
  const rectAbs = parsePathToCubics('M 10 20 H 110 V 70 H 10 Z')!
  ok(rectAbs?.length === 1 && rectAbs[0].closed && rectAbs[0].segs.length === 4, 'M/H/V/Z parses into 4 closed cubic segments')
  ok(nearPt(rectAbs[0].segs[0].p0, { x: 10, y: 20 }) && nearPt(rectAbs[0].segs[1].p3, { x: 110, y: 70 }), 'H/V endpoints match')
  ok(near(Math.abs(subpathArea(rectAbs[0])), 5000, 1e-2), `M/H/V/Z rect area is 5000 (${subpathArea(rectAbs[0]).toFixed(2)})`)

  // Relative m (initial treated as absolute), implicit repeated l, relative h/v/z
  const rectRel = parsePathToCubics('m10 20 100 0v50h-100z')!
  ok(rectRel?.length === 1 && rectRel[0].closed && rectRel[0].segs.length === 4, 'relative m/implicit l/v/h/z parses cleanly')
  ok(hausdorffApprox(rectAbs[0], rectRel[0]) < 1e-6, 'relative and absolute rectangles are geometrically identical')

  // Omitted spaces before negative signs and decimals, plus scientific notation
  const compact = parsePathToCubics('M-10.5-20.5L1e2-5e-1.5.25-2.5E+1+10')!
  ok(compact?.length === 1 && !compact[0].closed && compact[0].segs.length === 3, 'compact signs, adjacent decimals (.5.25), and scientific notation parse')
  ok(
    nearPt(compact[0].segs[0].p0, { x: -10.5, y: -20.5 }) &&
    nearPt(compact[0].segs[0].p3, { x: 100, y: -0.5 }) &&
    nearPt(compact[0].segs[1].p3, { x: 0.5, y: 0.25 }) &&
    nearPt(compact[0].segs[2].p3, { x: -25, y: 10 }),
    'all compact/scientific endpoints land on exact coordinates',
  )

  // Compact SVG arc flags with NO separator between flags or trailing numbers
  const arcPacked = parsePathToCubics('M 0 0 a5 5 0 0110 0')!
  const arcSpaced = parsePathToCubics('M 0 0 a 5 5 0 0 1 10 0')!
  ok(!!arcPacked && !!arcSpaced && arcPacked[0].segs.length === arcSpaced[0].segs.length, 'compact arc flags "0110" match spaced "0 1 10"')
  ok(hausdorffApprox(arcPacked[0], arcSpaced[0]) < 1e-6, 'compact and spaced arcs produce identical curves')

  const arcPackedNeg = parsePathToCubics('M 20 10 a5 5 0 10-10 0 a5 5 0 01.5.5')!
  ok(
    !!arcPackedNeg &&
    nearPt(arcPackedNeg[0].segs[arcPackedNeg[0].segs.length - 1].p3, { x: 10.5, y: 10.5 }),
    'compact arc flags "10-10" and "01.5.5" parse with exact endpoints',
  )

  // Repeated implicit commands (H, V, C, A) and Z without redundant zero-length closing seg
  const explicitClose = parsePathToCubics('M 0 0 C 33 0 67 0 100 0 C 100 33 100 67 100 100 C 67 67 33 33 0 0 Z')!
  ok(explicitClose?.length === 1 && explicitClose[0].closed && explicitClose[0].segs.length === 3,
    'Z after an explicit return to start does not append a redundant zero-length segment')

  // Multiple subpaths, including relative m after Z (relative to closed subpath's start!)
  const multi = parsePathToCubics('M 10 10 L 30 10 L 30 30 Z m 50 0 l 20 0 l 0 20 z')!
  ok(multi?.length === 2 && multi[0].closed && multi[1].closed, 'two closed subpaths parsed')
  ok(nearPt(multi[1].segs[0].p0, { x: 60, y: 10 }), 'relative m after Z is relative to the closed subpath start (10,10)+50=(60,10)')
}

console.log('\ncurve conversions: Q/T exactness, S reflection, A/a arcs, de Casteljau\n')
{
  // Q -> cubic exactness + T reflection
  const p0 = { x: 0, y: 0 }, q1 = { x: 50, y: 100 }, p2 = { x: 100, y: 0 }
  const q2 = { x: 2 * p2.x - q1.x, y: 2 * p2.y - q1.y } // (150, -100)
  const p4 = { x: 200, y: 0 }
  const qt = parsePathToCubics('M 0 0 Q 50 100 100 0 T 200 0')!
  ok(qt?.length === 1 && qt[0].segs.length === 2, 'Q followed by T parses into 2 cubics')
  let maxErr = 0
  for (const t of [0, 0.2, 0.5, 0.8, 1]) {
    const e1 = Math.hypot(cubicAt(qt[0].segs[0], t).x - quadAt(p0, q1, p2, t).x, cubicAt(qt[0].segs[0], t).y - quadAt(p0, q1, p2, t).y)
    const e2 = Math.hypot(cubicAt(qt[0].segs[1], t).x - quadAt(p2, q2, p4, t).x, cubicAt(qt[0].segs[1], t).y - quadAt(p2, q2, p4, t).y)
    maxErr = Math.max(maxErr, e1, e2)
  }
  ok(maxErr < 1e-6, `Q and reflected T elevate to exact cubics (max err ${maxErr.toExponential(2)})`)

  // T after L (no prior Q/T): control point equals current point
  const lt = parsePathToCubics('M 0 0 L 50 0 T 100 50')!
  ok(!!lt && nearPt(cubicAt(lt[0].segs[1], 0.5), quadAt({ x: 50, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 50 }, 0.5), 1e-6),
    'T after non-quadratic uses current point as control')

  // S smooth cubic reflection + S after L
  const cs = parsePathToCubics('M 0 0 C 10 40 30 40 50 0 S 90 -40 100 0')!
  ok(!!cs && cs[0].segs.length === 2 && nearPt(cs[0].segs[1].c1, { x: 70, y: -40 }),
    'S reflects previous cubic c2 (30,40) about (50,0) -> (70,-40)')
  const ls = parsePathToCubics('M 0 0 L 50 0 S 90 40 100 0')!
  ok(!!ls && nearPt(ls[0].segs[1].c1, { x: 50, y: 0 }), 'S after L uses current point as c1')

  // Elliptical arc: full circle via two 180-deg arcs, check radial accuracy
  const circle = parsePathToCubics('M 100 50 A 50 50 0 1 0 0 50 A 50 50 0 1 0 100 50 Z')!
  ok(circle?.length === 1 && circle[0].closed && circle[0].segs.length === 4, 'two 180° arcs split into 4 quarter-circle cubics')
  let maxRadialErr = 0
  for (const s of circle[0].segs) {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const pt = cubicAt(s, t)
      maxRadialErr = Math.max(maxRadialErr, Math.abs(Math.hypot(pt.x - 50, pt.y - 50) - 50))
    }
  }
  ok(maxRadialErr < 0.02, `circle arc cubics stay within 0.02px of r=50 (max err ${maxRadialErr.toFixed(5)}px)`)

  // Rotated ellipse arc (rx=60, ry=30, rot=30deg): endpoints and implicit ellipse equation
  const phi = (30 * Math.PI) / 180
  const rx = 60, ry = 30, cx = 100, cy = 80
  const ellPt = (a: number): Pt => ({
    x: cx + Math.cos(phi) * rx * Math.cos(a) - Math.sin(phi) * ry * Math.sin(a),
    y: cy + Math.sin(phi) * rx * Math.cos(a) + Math.cos(phi) * ry * Math.sin(a),
  })
  const eStart = ellPt(0.2), eEnd = ellPt(2.4)
  const ellArc = arcToCubics(eStart.x, eStart.y, rx, ry, 30, 0, 1, eEnd.x, eEnd.y)
  ok(ellArc.length === 2 && nearPt(ellArc[0].p0, eStart, 1e-6) && nearPt(ellArc[ellArc.length - 1].p3, eEnd, 1e-6),
    'rotated ellipse arc hits exact endpoints')
  let maxEllErr = 0
  for (const s of ellArc) {
    for (const t of [0.25, 0.5, 0.75]) {
      const pt = cubicAt(s, t)
      const dx = pt.x - cx, dy = pt.y - cy
      const lx = Math.cos(phi) * dx + Math.sin(phi) * dy
      const ly = -Math.sin(phi) * dx + Math.cos(phi) * dy
      const norm = Math.hypot(lx / rx, ly / ry)
      maxEllErr = Math.max(maxEllErr, Math.abs(norm - 1))
    }
  }
  ok(maxEllErr < 0.001, `rotated ellipse arc cubics satisfy ellipse equation (err ${maxEllErr.toFixed(6)})`)

  // Arc radii too small -> auto-scaled per W3C F.6.6; rx=0 -> straight line; zero-length -> empty
  const smallR = arcToCubics(0, 0, 10, 10, 0, 0, 1, 100, 0)
  ok(smallR.length === 2 && nearPt(cubicAt(smallR[0], 1), { x: 50, y: -50 }, 0.05), 'undersized arc radii scale up to bridge endpoints')
  const zeroR = arcToCubics(0, 0, 0, 20, 0, 0, 1, 80, 40)
  ok(zeroR.length === 1 && nearPt(cubicAt(zeroR[0], 0.5), { x: 40, y: 20 }, 1e-6), 'rx=0 arc degrades to straight line')
  ok(arcToCubics(10, 20, 5, 5, 0, 0, 1, 10, 20).length === 0, 'zero-length arc emits no segments')

  // de Casteljau split preserves exact curve
  const seg: CubicSeg = { p0: { x: 0, y: 0 }, c1: { x: 20, y: 90 }, c2: { x: 80, y: -30 }, p3: { x: 100, y: 50 } }
  const [left, right] = splitCubic(seg, 0.5)
  let splitErr = 0
  for (let k = 0; k <= 10; k++) {
    const t = k / 10
    const orig = cubicAt(seg, t)
    const piece = t <= 0.5 ? cubicAt(left, t * 2) : cubicAt(right, (t - 0.5) * 2)
    splitErr = Math.max(splitErr, Math.hypot(orig.x - piece.x, orig.y - piece.y))
  }
  ok(splitErr < 1e-9, `de Casteljau split preserves cubic geometry exactly (err ${splitErr.toExponential(2)})`)
}

console.log('\nmorph preparation: point counts, winding, cyclic rotation, subpaths, pathBox, open paths\n')
{
  const tri = 'M 50 0 L 100 100 L 0 100 Z'
  const pent = 'M 50 0 L 98 35 L 79 90 L 21 90 L 2 35 Z'
  const plan = preparePathMorph({ d: tri, w: 100, h: 100 }, { d: pent, w: 100, h: 100 })!
  ok(!!plan, 'triangle <-> pentagon prepares a morph plan')
  const d0 = plan.eval(0), dMid = plan.eval(0.5), d1 = plan.eval(1)
  const p0 = parsePathToCubics(d0)!, pMid = parsePathToCubics(dMid)!, p1 = parsePathToCubics(d1)!
  ok(p0[0].segs.length === 5 && pMid[0].segs.length === 5 && p1[0].segs.length === 5, 'both sides equalized to 5 segments')
  ok(p0[0].closed && pMid[0].closed && p1[0].closed, 'closed shapes remain closed throughout morph')
  ok(hausdorffApprox(p0[0], parsePathToCubics(tri)![0]) < 0.05, 'eval(0) matches source triangle geometry')
  ok(hausdorffApprox(p1[0], parsePathToCubics(pent)![0]) < 0.05, 'eval(1) matches destination pentagon geometry')
  ok(dMid !== d0 && dMid !== d1, 'eval(0.5) is strictly intermediate')
  ok(!/-0(?:\b|\s)/.test(d0 + ' ' + dMid + ' ' + d1), 'formatted output never contains -0')

  // 3-seg triangle <-> 8-seg star
  const starPts: string[] = []
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2
    const r = i % 2 === 0 ? 50 : 20
    starPts.push(`${i === 0 ? 'M' : 'L'} ${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`)
  }
  const star = starPts.join(' ') + ' Z'
  const starPlan = preparePathMorph({ d: tri, w: 100, h: 100 }, { d: star, w: 100, h: 100 })!
  const sMid = parsePathToCubics(starPlan.eval(0.5))!
  ok(sMid?.length === 1 && sMid[0].segs.length === 8 && Math.abs(subpathArea(sMid[0])) > 1000,
    'triangle <-> 8-point star equalizes to 8 segments and keeps non-degenerate area mid-morph')

  // Winding alignment + cyclic rotation: CW square vs CCW square starting at opposite corner!
  const sqCW = 'M 0 0 L 100 0 L 100 100 L 0 100 Z'
  const sqCCW = 'M 100 100 L 100 0 L 0 0 L 0 100 Z'
  const windPlan = preparePathMorph({ d: sqCW, w: 100, h: 100 }, { d: sqCCW, w: 100, h: 100 })!
  const windMid = parsePathToCubics(windPlan.eval(0.5))!
  ok(near(Math.abs(subpathArea(windMid[0])), 10000, 1),
    `CW <-> CCW opposite-corner squares morph with zero twist (mid area ${Math.abs(subpathArea(windMid[0])).toFixed(1)}, want 10000)`)
  ok(hausdorffApprox(windMid[0], parsePathToCubics(sqCCW)![0]) < 0.05,
    'cyclic rotation pins coinciding square vertices with zero drift')

  // Cyclic rotation on two triangles with different starting vertices
  const triA = 'M 100 100 L 0 100 L 50 0 Z' // rotated start by 1 vertex from tri
  const rotPlan = preparePathMorph({ d: triA, w: 100, h: 100 }, { d: tri, w: 100, h: 100 })!
  ok(hausdorffApprox(parsePathToCubics(rotPlan.eval(0.5))![0], parsePathToCubics(tri)![0]) < 0.05,
    'cyclic rotation aligns same triangle started at a different vertex with zero twist')

  // Mismatched subpath counts: 1 subpath -> 2 subpaths and 2 subpaths -> 1 subpath
  const oneSub = 'M 0 0 L 40 0 L 40 40 L 0 40 Z'
  const twoSubs = 'M 0 0 L 40 0 L 40 40 L 0 40 Z M 60 60 L 100 60 L 100 100 L 60 100 Z'
  const growPlan = preparePathMorph({ d: oneSub, w: 100, h: 100 }, { d: twoSubs, w: 100, h: 100 })!
  const g0 = parsePathToCubics(growPlan.eval(0))!
  const gMid = parsePathToCubics(growPlan.eval(0.5))!
  const g1 = parsePathToCubics(growPlan.eval(1))!
  ok(g0.length === 2 && gMid.length === 2 && g1.length === 2, '1 -> 2 subpaths synthesizes matching second subpath')
  ok(near(Math.abs(subpathArea(g0[1])), 0, 1e-2), 'synthesized extra subpath has zero area at t=0')
  ok(nearPt(g0[1].segs[0].p0, { x: 80, y: 80 }, 0.1), 'synthesized extra subpath starts at partner centroid (80,80)')
  // 40x40 square scaled 0.5 linearly from centroid has area 20x20 = 400
  ok(near(Math.abs(subpathArea(gMid[1])), 400, 1), `extra subpath blooms smoothly from centroid (t=0.5 area ${Math.abs(subpathArea(gMid[1])).toFixed(1)}, want 400)`)
  ok(near(Math.abs(subpathArea(g1[1])), 1600, 1), 'extra subpath reaches full area 1600 at t=1')

  const shrinkPlan = preparePathMorph({ d: twoSubs, w: 100, h: 100 }, { d: oneSub, w: 100, h: 100 })!
  const shMid = parsePathToCubics(shrinkPlan.eval(0.5))!
  const sh1 = parsePathToCubics(shrinkPlan.eval(1))!
  ok(near(Math.abs(subpathArea(shMid[1])), 400, 1) && near(Math.abs(subpathArea(sh1[1])), 0, 1e-2) && nearPt(sh1[1].segs[0].p0, { x: 80, y: 80 }, 0.1),
    '2 -> 1 subpaths collapses extra subpath smoothly into its centroid')

  // Cross-pathBox normalization: a in [0,0,100,100], b in [50,20,200,400]
  const boxPlan = preparePathMorph(
    { d: 'M 0 0 L 100 0 L 100 100 L 0 100 Z', pathBox: [0, 0, 100, 100], w: 100, h: 100 },
    { d: 'M 150 20 L 250 420 L 50 420 Z', pathBox: [50, 20, 200, 400], w: 200, h: 400 },
  )!
  const b0 = parsePathToCubics(boxPlan.eval(0))![0]
  const b1 = parsePathToCubics(boxPlan.eval(1))![0]
  const b0xs = b0.segs.map((s) => s.p0.x), b0ys = b0.segs.map((s) => s.p0.y)
  ok(
    near(Math.min(...b0xs), 50, 0.05) && near(Math.max(...b0xs), 250, 0.05) &&
    near(Math.min(...b0ys), 20, 0.05) && near(Math.max(...b0ys), 420, 0.05),
    'pathBox normalization maps a [0..100, 0..100] exactly into b viewBox [50..250, 20..420] at t=0',
  )
  ok(hausdorffApprox(b1, parsePathToCubics('M 150 20 L 250 420 L 50 420 Z')![0]) < 0.05,
    'eval(1) lands exactly on b in bBox')

  // Open paths: stay open (no Z), preserve start->end direction (no reversal or cyclic shift)
  const openA = 'M 0 0 Q 50 80 100 0'
  const openB = 'M 100 50 C 70 10 30 90 0 50 L 0 100'
  const openPlan = preparePathMorph({ d: openA, w: 100, h: 100 }, { d: openB, w: 100, h: 100 })!
  const o0 = openPlan.eval(0), oMid = openPlan.eval(0.5), o1 = openPlan.eval(1)
  ok(!/z/i.test(o0) && !/z/i.test(oMid) && !/z/i.test(o1), 'open paths never gain a Z command')
  const opMid = parsePathToCubics(oMid)![0]
  ok(opMid.segs.length === 2, 'open paths equalize segment counts')
  // Start point goes (0,0) -> (100,50), so midpoint start is (50, 25) — NOT reversed!
  ok(nearPt(opMid.segs[0].p0, { x: 50, y: 25 }, 0.05), 'open path preserves start->end direction (start at (50,25))')
  // End point goes (100,0) -> (0,100), so midpoint end is (50, 50)
  ok(nearPt(opMid.segs[opMid.segs.length - 1].p3, { x: 50, y: 50 }, 0.05), 'open path preserves end point ((100,0)->(0,100) mid (50,50))')

  // formatCubics round-trip
  const parsed = parsePathToCubics(tri)!
  const formatted = formatCubics(parsed)
  ok(hausdorffApprox(parsePathToCubics(formatted)![0], parsed[0]) < 0.05, 'formatCubics round-trips cleanly')
}

console.log('\ndefensive fallbacks: empty, malformed, degenerate box, oversized\n')
{
  const badPaths = [
    '',
    '   ',
    'M 10 10',
    'M 10 10 Z',
    'L 10 10',
    'M 0 0 L 10',
    'M 0 0 X 10 10',
    'M 0 0 L 10 10,',
    'M 0 0 L 10,,10',
    'M 0 0 A 5 5 0 21 10 0',
    'M 0 0 A 5 5 0 01 10',
    'not a path at all',
  ]
  for (const bad of badPaths) {
    ok(parsePathToCubics(bad) === null, `malformed/empty path "${bad}" returns null`)
  }
  ok(preparePathMorph({ d: 'M 0 0 L 10 10', w: 10, h: 10 }, { d: 'bad', w: 10, h: 10 }) === null, 'preparePathMorph returns null if b is malformed')
  ok(preparePathMorph({ d: 'M 0 0 L 10 10', pathBox: [0, 0, 0, 10], w: 10, h: 10 }, { d: 'M 0 0 L 10 10', w: 10, h: 10 }) === null,
    'zero-width pathBox returns null')

  // Oversized path > MAX_MORPH_SEGMENTS
  const huge = 'M 0 0 ' + Array.from({ length: MAX_MORPH_SEGMENTS + 10 }, (_, i) => `L ${i + 1} 0`).join(' ')
  ok(parsePathToCubics(huge) === null, `path with ${MAX_MORPH_SEGMENTS + 10} segments exceeds cap and returns null`)
  ok(preparePathMorph({ d: huge, w: 100, h: 100 }, { d: 'M 0 0 L 100 0', w: 100, h: 100 }) === null,
    'preparePathMorph falls back to null on oversized path')
}

console.log('\nsmall viewBoxes: a step of rounding is never visible\n')
{
  // the same shape in a 0..1 box, a 24 box and a 1000 box, drawn 1000 px wide
  const star = (k: number) => 'M ' + Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? 0.21 : 0.47, a = (i / 10) * 2 * Math.PI
    return `${(0.5 + r * Math.cos(a)) * k} ${(0.5 + r * Math.sin(a)) * k}`
  }).join(' L ') + ' Z'
  const tri = (k: number) => `M ${0.5 * k} ${0.03 * k} L ${0.97 * k} ${0.91 * k} L ${0.03 * k} ${0.91 * k} Z`
  const at = (k: number, t: number) => {
    const box: [number, number, number, number] = [0, 0, k, k]
    const d = preparePathMorph({ d: tri(k), pathBox: box, w: 1000, h: 1000 }, { d: star(k), pathBox: box, w: 1000, h: 1000 })!.eval(t)
    return d.match(/-?[\d.]+/g)!.map((n) => (Number(n) / k) * 1000)
  }
  for (const k of [1, 24, 0.001]) {
    let worst = 0
    for (const t of [0, 0.137, 0.5, 0.861]) {
      const want = at(1000, t), got = at(k, t)
      ok(want.length === got.length, `box ${k}: same commands at t=${t}`)
      want.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - got[i])) })
    }
    ok(worst < 0.1, `box ${k}: within a tenth of a pixel on a 1000 px shape (${worst.toFixed(3)} px)`)
  }
  const tiny = preparePathMorph({ d: 'M 0 0 L 1e-9 0 L 1 1 Z', pathBox: [0, 0, 1, 1], w: 10, h: 10 },
    { d: 'M 0 0 L 1 0 L 1 1 Z', pathBox: [0, 0, 0.0001, 0.0001], w: 10, h: 10 })!.eval(0.0001)
  ok(!/e/i.test(tiny), 'a very small coordinate is never written with an exponent')
}

console.log('\nholes stay holes\n')
{
  const sq = (x: number, y: number, s: number, back = false) => back
    ? `M ${x} ${y} L ${x} ${y + s} L ${x + s} ${y + s} L ${x + s} ${y} Z` : `M ${x} ${y} L ${x + s} ${y} L ${x + s} ${y + s} L ${x} ${y + s} Z`
  const box: [number, number, number, number] = [0, 0, 100, 100]
  const signs = (d: string) => parsePathToCubics(d)!.map((x) => Math.sign(Math.round(subpathArea(x))))
  const ring = `${sq(10, 10, 80)} ${sq(30, 30, 40, true)}`
  for (const [name, to] of [['two bars', `${sq(0, 0, 40)} ${sq(60, 0, 40)}`], ['a ring wound the other way', `${sq(10, 10, 80, true)} ${sq(30, 30, 40)}`]]) {
    const plan = preparePathMorph({ d: ring, pathBox: box, w: 100, h: 100 }, { d: to, pathBox: box, w: 100, h: 100 })!
    const s0 = signs(plan.eval(0)), s1 = signs(plan.eval(1))
    ok(s0[0] === -s0[1], `a ring to ${name}: the hole is open in the first frame (${s0})`)
    ok(s1.join() === signs(to).join(), `and it ends as ${name} is drawn (${s1})`)
  }
}

console.log('\nlong paths: the start point is still found, without comparing everything\n')
{
  // an off-centre wobble, so exactly one start is right
  const ring = (n: number, off: number) => 'M ' + Array.from({ length: n }, (_, i) => {
    const a = ((i + off) / n) * 2 * Math.PI, r = 300 + 60 * Math.sin(a * 3) + 40 * Math.cos(a)
    return `${(500 + r * Math.cos(a)).toFixed(5)} ${(500 + r * Math.sin(a)).toFixed(5)}`
  }).join(' L ') + ' Z'
  const box: [number, number, number, number] = [0, 0, 1000, 1000]
  for (const [n, off] of [[200, 71], [300, 111], [2000, 743], [2000, 1999]]) {
    const plan = preparePathMorph({ d: ring(n, off), pathBox: box, w: 1000, h: 1000 }, { d: ring(n, 0), pathBox: box, w: 1000, h: 1000 })!
    const pts = (d: string) => d.match(/-?[\d.]+/g)!.map(Number)
    const a = pts(plan.eval(0)), b = pts(plan.eval(1))
    ok(a.every((v, i) => Math.abs(v - b[i]) < 0.011), `${n} points, started ${off} later: the same outline does not turn while it morphs`)
  }
}

console.log('\nwiring check: present.ts and editor/morph.ts\n')
{
  const presentSrc = readFileSync(new URL('../slides/src/present.ts', import.meta.url), 'utf8')
  const morphSrc = readFileSync(new URL('../slides/src/editor/morph.ts', import.meta.url), 'utf8')
  ok(/export function shapePathSteps\(/.test(presentSrc) && /shapePathSteps\(svg, a, b\)/.test(presentSrc),
    'present.ts exports shapePathSteps and drives it inside playElement')
  ok(/shapePathSteps/.test(morphSrc), 'editor/morph.ts drives shapePathSteps in applyMorphPreview')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
