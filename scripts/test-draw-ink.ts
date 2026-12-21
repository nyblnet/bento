#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw freehand ink rig.  node scripts/test-draw-ink.ts
//
// A stroke is an item of kind 'ink' whose points are ONE flat list of whole
// numbers, fitted to its box when drawn (draw/src/ink.ts). Its outline is
// part of what a file looks like, so it is held still here like a route:
//
//   1. THE FORMAT. Samples become a box and points that give the samples back
//      within the simplification's reach; simplifying is deterministic and
//      never moves the line further than it may; pressure survives it; a
//      resized box scales the points; a stroke drawn zoomed in keeps detail.
//   2. THE OUTLINE. Pinned against exact path data and a hash, made only of
//      finite numbers in hundredths, the same twice, with the width following
//      the pressure, tapered pen ends, flat highlighter ends, and no sine,
//      cosine or arctangent anywhere it is computed.
//   3. HOSTILE INPUT. NaN, strings, floats, out-of-range pressure and a list
//      of a million numbers are cleaned and bounded by parseDoc, and drawn
//      bounded and well-formed even when they never went through it.
//   4. OLDER BUILDS. An unknown kind with its own fields is kept whole and
//      drawn as a rectangle, and 'ink' and 'brush' on another kind are left
//      alone: that is what lets a build before ink keep a stroke.
//   5. NOT IN THE WAY. A connector's rule set 2 route is the same with a
//      stroke on it as without; hit testing is near the line, not the box.
//
// Mutations, each turns this rig red: make radiusAt ignore pressure; drop the
// taper's extra points in inkPath; use Math.cos for the caps; let cleanInk
// keep a non-integer; skip the cut to MAX_INK_POINTS in decode; fit points to
// the box with a scale of 1 in localPoints; drop `s.kind === 'ink'` from
// router2's blocksIn; return true from inkTouches whenever the point is in
// the box.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  EPSILON, MAX_INK_POINTS, cleanInk, encodeStroke, inkPath, inkShapePath, inkTouches, insidePolygon, localPoints, padOf,
  radiusAt, segSegDist, simplify, type Sample,
} from '../draw/src/ink.ts'
import { parseDoc, type Edge, type Shape } from '../draw/src/model.ts'
import { kindOf } from '../draw/src/kinds.ts'
import { estimate, shapeMarkup } from '../draw/src/svg.ts'
import { routerFor } from '../draw/src/scene.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const J = JSON.stringify
const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16)

/** seeded, so a failure replays */
function mulberry32(a: number): () => number {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

const dist = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y)
}
const toLine = (p: { x: number; y: number }, line: Array<{ x: number; y: number }>): number =>
  line.length === 1 ? Math.hypot(p.x - line[0].x, p.y - line[0].y) : Math.min(...line.slice(1).map((b, i) => dist(p, line[i], b)))

/** an item from encoded samples, the way the pen makes one */
const stroke = (samples: Sample[], sw = 4, brush: 'pen' | 'highlighter' = 'pen', unit = 0.5): Shape => {
  const e = encodeStroke(samples, sw, brush, unit)!
  return { id: 'k', kind: 'ink', x: e.x, y: e.y, w: e.w, h: e.h, ink: e.ink, ...(sw !== 4 ? { sw } : {}), ...(brush === 'highlighter' ? { brush } : {}) }
}
const onPage = (s: Shape): Array<{ x: number; y: number }> => localPoints(s).map((q) => ({ x: q.x + s.x, y: q.y + s.y }))

H('the format: samples in, a box and whole numbers out')
{
  const rnd = mulberry32(7)
  const samples: Sample[] = []
  let x = 103.3, y = 57.9
  for (let i = 0; i < 400; i++) { x += rnd() * 6 - 2; y += Math.sin(i / 17) * 3; samples.push({ x, y, p: 0.3 + 0.4 * rnd() }) }
  const s = stroke(samples)
  const pad = padOf(4, 'pen')
  const xs = samples.map((q) => q.x), ys = samples.map((q) => q.y)
  ok(Number.isInteger(s.ink!.length / 3) && s.ink!.every(Number.isInteger) && s.ink!.every((v, i) => i % 3 !== 2 || (v >= 0 && v <= 255)), 'points are whole numbers, three to a point, pressure 0…255')
  ok(Math.abs(s.x - (Math.min(...xs) - pad)) <= 0.5 && Math.abs(s.y - (Math.min(...ys) - pad)) <= 0.5 && Math.abs(s.x + s.w - (Math.max(...xs) + pad)) <= 0.5 && Math.abs(s.y + s.h - (Math.max(...ys) + pad)) <= 0.5,
    `the box is the samples' bounds plus the widest half-width (${J({ x: s.x, y: s.y, w: s.w, h: s.h })})`)
  const line = onPage(s)
  const worst = Math.max(...samples.map((q) => toLine(q, line)))
  ok(worst <= EPSILON * 0.5 + 0.5 + 0.01, `every sample is within the simplification's reach of what is kept (${worst.toFixed(3)} px)`)
  const smooth = stroke(Array.from({ length: 400 }, (_, i) => ({ x: i * 1.5, y: 40 * Math.sin(i / 40), p: 0.5 })))
  ok(smooth.ink!.length / 3 < 40, `a smooth curve of 400 samples keeps a tenth of them or fewer (${smooth.ink!.length / 3})`)
  ok(J(stroke(samples)) === J(s), 'the same samples give the same bytes')
  const line1000 = Array.from({ length: 1000 }, (_, i) => ({ x: i * 0.7, y: i * 0.35, p: 0.5 }))
  ok(stroke(line1000).ink!.length === 6, 'a straight line of a thousand samples keeps its two ends')
  const ramp = Array.from({ length: 100 }, (_, i) => ({ x: i * 3, y: 0, p: 1 - Math.abs(i - 50) / 50 }))
  const kept = stroke(ramp).ink!.filter((_, i) => i % 3 === 2)
  ok(kept.length > 2 && kept[0] === 0 && kept.includes(255) && kept[kept.length - 1] < 10, `a straight line pressed harder in its middle keeps the points that say so (${J(kept)})`)
  ok(stroke(ramp, 20, 'highlighter').ink!.length === 6, 'a highlighter ignores pressure, so its straight line is two points')
  // a stroke drawn zoomed in (a smaller unit) keeps its small wiggles
  const fine = Array.from({ length: 60 }, (_, i) => ({ x: i * 0.2, y: (i % 2) * 0.3, p: 0.5 }))
  ok(stroke(fine, 4, 'pen', 0.0625).ink!.length / 3 > 20 && stroke(fine, 4, 'pen', 0.5).ink!.length / 3 < 10, 'a stroke drawn zoomed in keeps the detail it was drawn with')
  // a dot
  const dot = stroke([{ x: 10, y: 10, p: 0.5 }])
  ok(J(dot.ink) === '[0,0,128]' && dot.w === pad * 2 && dot.h === pad * 2, `one sample is a dot as wide as the pen (${J(dot)})`)
  ok(encodeStroke([], 4, 'pen', 0.5) === null && encodeStroke([{ x: NaN, y: 1, p: 1 }], 4, 'pen', 0.5) === null, 'no usable samples make no stroke')

  // simplify on its own: deterministic, ties to the first, no recursion
  const q = Array.from({ length: 50_000 }, (_, i) => [i, Math.round(Math.sin(i / 300) * 400), 128])
  const t0 = performance.now()
  const a = simplify(q, 1, 0), b = simplify(q, 1, 0)
  ok(J(a) === J(b) && a.length < 2000 && performance.now() - t0 < 4000, `50,000 points simplify the same twice, without recursion (${a.length} kept)`)
  ok(J(simplify([[0, 0, 0], [5, 1, 0], [10, 0, 0], [5, -1, 0], [0, 0, 0]], 0.5, 0)) === '[[0,0,0],[5,1,0],[10,0,0],[5,-1,0],[0,0,0]]', 'a loop back to its start is not collapsed')

  // the box carries the size: resizing scales the points, moving moves them
  const big: Shape = { ...s, w: s.w * 2 - pad * 2, h: s.h * 3 - pad * 4 }
  const p0 = localPoints(s), p1 = localPoints(big)
  const scaled = p0.every((v, i) => Math.abs((p1[i].x - pad) - (v.x - pad) * 2) < 1e-6 && Math.abs((p1[i].y - pad) - (v.y - pad) * 3) < 1e-6)
  ok(scaled, 'a box twice as wide and three times as tall draws the same points twice as wide and three times as tall')
  ok(J(localPoints({ ...s, x: s.x + 500, y: s.y - 70 })) === J(p0), 'moving the box does not touch the points in it')
}

H('the outline: deterministic, pinned, and only arithmetic')
{
  const fixed: Sample[] = [{ x: 4, y: 4, p: 0.5 }, { x: 40, y: 10, p: 0.8 }, { x: 60, y: 40, p: 0.3 }]
  const d = inkPath(fixed, 4, 'pen')
  console.log(`    ${d.slice(0, 160)}…`)
  ok(sha(d) === 'f3c0541885eb0c53', `a fixed pen stroke draws exactly the pinned outline (${sha(d)})`)
  const dh = inkPath(fixed, 20, 'highlighter')
  ok(sha(dh) === 'a3d1312954a539eb', `and a fixed highlighter stroke too (${sha(dh)})`)
  // the same two items section Y of test-draw-editor-browser.mjs pins in a browser
  const golden = { id: 'g', kind: 'ink', x: 40, y: 900, w: 173.3, h: 97.1, ink: [0, 30, 90, 37, 0, 160, 95, 41, 255, 150, 22, 60, 210, 80, 128], rot: 20 } as Shape
  ok(sha(inkShapePath(golden)) === 'db62c8baf42dacb4' && sha(inkShapePath({ ...golden, brush: 'highlighter', sw: 20 })) === '034e83ab7260fc50',
    'a stored pen stroke and highlighter stroke fitted to their boxes draw the pinned outlines (the browser rig pins the same)')
  const dot = inkPath([{ x: 10, y: 10, p: 0.5 }], 4, 'pen')
  ok(dot === 'M12 10L11.85 10.77L11.41 11.41L10.77 11.85L10 12L9.23 11.85L8.59 11.41L8.15 10.77L8 10L8.15 9.23L8.59 8.59L9.23 8.15L10 8L10.77 8.15L11.41 8.59L11.85 9.23Z', `a dot is a sixteen-sided circle of the pen's width (${dot})`)
  const rnd = mulberry32(99)
  let bad = 0
  for (let n = 0; n < 300; n++) {
    const pts = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => ({ x: rnd() * 500 - 100, y: rnd() * 500 - 100, p: rnd() }))
    for (const brush of ['pen', 'highlighter'] as const) {
      const a = inkPath(pts, 0.5 + rnd() * 40, brush)
      // only commands and numbers of at most two decimals, nothing else
      if (!/^[MLQZ]/.test(a) || a.replace(/[MLQZ ]|-?\d+(?:\.\d{1,2})?/g, '') !== '' || /NaN|Infinity|e/.test(a) || !a.endsWith('Z')) bad++
    }
  }
  ok(bad === 0, `600 random strokes draw only M, L, Q and Z with finite numbers in hundredths (${bad} bad)`)
  const rnd2 = mulberry32(5)
  const pts = Array.from({ length: 200 }, () => ({ x: rnd2() * 300, y: rnd2() * 300, p: rnd2() }))
  ok(inkPath(pts, 6, 'pen') === inkPath(pts.map((q) => ({ ...q })), 6, 'pen'), 'the same points draw the same bytes')

  // width follows pressure: a level line's outline is as tall as the pen is wide there
  const level = (p: number): number => {
    const d = inkPath(Array.from({ length: 11 }, (_, i) => ({ x: i * 20, y: 0, p })), 4, 'pen')
    const ys = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((_, i) => i % 2 === 1)
    return Math.max(...ys) - Math.min(...ys)
  }
  ok(Math.abs(level(1) - radiusAt(4, 'pen', 1) * 2) < 0.02 && Math.abs(level(0.1) - radiusAt(4, 'pen', 0.1) * 2) < 0.02 && level(1) > level(0.1) * 2.5,
    `a pen pressed hard is wider than one pressed lightly (${level(1)} and ${level(0.1)} px)`)
  // a two-point line (what simplifying a straight stroke leaves) is full width in its middle
  const two = inkPath([{ x: 0, y: 0, p: 0.5 }, { x: 200, y: 0, p: 0.5 }], 4, 'pen')
  const twoYs = [...two.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((_, i) => i % 2 === 1)
  ok(Math.max(...twoYs) - Math.min(...twoYs) >= 3.99, `a straight stroke of two points is still the pen's width between its tapered ends (${Math.max(...twoYs) - Math.min(...twoYs)})`)
  // the ends: a pen tapers, a highlighter is cut square
  const first = (d: string): number[] => d.slice(1).split(/[LQ]/)[0].split(' ').map(Number)
  const pen = inkPath([{ x: 0, y: 0, p: 0.5 }, { x: 100, y: 0, p: 0.5 }], 10, 'pen')
  const hl = inkPath([{ x: 0, y: 0, p: 0.5 }, { x: 100, y: 0, p: 0.5 }], 10, 'highlighter')
  ok(Math.abs(first(pen)[1]) < 5 * 0.5 && J(first(hl)) === '[0,5]' && !hl.includes('L-'), `a pen's end is narrower than its middle; a highlighter's is square, nothing behind its first point (${J([first(pen), first(hl)])})`)

  // nothing engines may round differently is anywhere the outline comes from
  const src = readFileSync(new URL('../draw/src/ink.ts', import.meta.url), 'utf8')
  const drawn = src.slice(src.indexOf('export function radiusAt'), src.indexOf('// ───────────────────────────────────────────────────── hit testing'))
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  ok(drawn.length > 2000 && !/Math\.(?:sin|cos|tan|asin|acos|atan2?|exp|log|pow|hypot|cbrt)\b|\*\*/.test(drawn), 'the stored-points and outline code uses + − × ÷ and sqrt only')
}

H('hostile values are bounded and cleaned')
{
  ok(cleanInk('x') === undefined && cleanInk({ length: 3 }) === undefined && cleanInk(null) === undefined, 'not a list: no points')
  const good = [0, 0, 1, 5, 5, 255]
  ok(cleanInk(good) === good, 'a clean list is kept as the same list (a load changes nothing)')
  ok(J(cleanInk([0, 0, 1, NaN, 2, 3, 4.6, 'x', 9, 1e300, 5, -4, 7, 8, 900, Infinity, 1, 1, 2])) === '[0,0,1,1000000000,5,0,7,8,255]',
    'NaN, strings and infinities drop their point; floats round; pressure is held to 0…255; a stray number is dropped')
  ok(J(cleanInk([0, 0, 1, 4.6, 2, 3])) === '[0,0,1,5,2,3]' && J(cleanInk([0, 0, 1, 2, 2, 256])) === '[0,0,1,2,2,255]', 'a list of numbers that are not whole, or a pressure past 255, is cleaned')
  // a million numbers, every point a different one, as a hostile file would hold
  const huge = Array.from({ length: 1_000_000 }, (_, i) => (i % 3 === 2 ? 128 : Math.floor(i / 3) * (i % 3 ? 7 : 13) % 100_000))
  const t0 = performance.now()
  const cut = cleanInk(huge)!
  ok(cut.length === MAX_INK_POINTS * 3 && performance.now() - t0 < 2000, `a million numbers are cut to ${MAX_INK_POINTS} points`)

  const doc = {
    format: 'bento/draw', version: 1, docId: 'd', title: 't', router: 2,
    pages: [{ id: 'p', name: 'P', shapes: [
      { id: 'a', kind: 'ink', x: 0, y: 0, w: 50, h: 50, ink: huge },
      { id: 'b', kind: 'ink', x: 0, y: 0, w: 50, h: 50, ink: [0, 0, 'q', NaN, 3, 3, 10, 10, 300] },
      { id: 'c', kind: 'ink', x: 0, y: 0, w: 50, h: 50, ink: '<script>' },
      { id: 'd', kind: 'ink', x: 0, y: 0, w: 50, h: 50, ink: [0, 0, 9, 40, 40, 200] },
    ] }],
  }
  const r = parseDoc(J(doc))
  if (!r.ok) throw new Error('did not parse')
  const [a, b, c, d] = r.doc.pages[0].shapes as Shape[]
  ok(a.ink!.length === MAX_INK_POINTS * 3 && J(b.ink) === '[0,0,128,10,10,255]' && c.ink === undefined && J(d.ink) === '[0,0,9,40,40,200]',
    `parseDoc cleans each stroke's points (an unreadable pressure is a middling one) and leaves a clean one alone (${J([b.ink, c.ink, d.ink])})`)
  ok(['a', 'b', 'c'].every((_, i) => r.repaired.includes(`item 0/${i} ink`)) && !r.repaired.includes('item 0/3 ink'), `and says which it repaired (${J(r.repaired)})`)

  // never through parseDoc (a peer, a paste): still drawn bounded and well-formed
  let worst = 0
  for (const ink of [huge, [NaN, NaN, NaN], ['1', '2', '3'], [1e308, -1e308, 5], [], 7, { 0: 1 }, [0, 0, -5, 3, 3, 1e9]]) {
    const t1 = performance.now()
    const xml = shapeMarkup({ id: 'z', kind: 'ink', x: 0, y: 0, w: 80, h: 40, ink } as Shape, estimate)
    worst = Math.max(worst, performance.now() - t1)
    if (/NaN|Infinity|undefined/.test(xml) || (xml.match(/<path /g) ?? []).length !== 1 || xml.length > 2_000_000) { ok(false, `hostile ${J(ink).slice(0, 40)} drew ${xml.slice(0, 80)}`) }
  }
  ok(worst < 3000, `hostile point lists never parsed are drawn as one finite path, quickly (${worst.toFixed(0)} ms at worst)`)
  const hostile = shapeMarkup({ id: '"><script>', kind: 'ink', x: 0, y: 0, w: 80, h: 40, ink: [0, 0, 1, 9, 9, 9], stroke: 'url(#x)', brush: '"><b>' } as unknown as Shape, estimate)
  ok(!/script|url\(|<b>/.test(hostile) && /fill="#1E2A3A"/.test(hostile) && !/opacity/.test(hostile), 'a hostile id, colour or brush reaches no markup: the default ink, a pen')
  const none = shapeMarkup({ id: 'n', kind: 'ink', x: 0, y: 0, w: 80, h: 40, ink: [0, 0, 1, 9, 9, 9], stroke: 'none' } as Shape, estimate)
  ok(/fill="#1E2A3A"/.test(none), 'a stroke coloured "none" is still drawn, in the default ink, so it can be found')
}

H('older builds keep it; other kinds keep their own ink')
{
  const doc = {
    format: 'bento/draw', version: 1, docId: 'd', title: 't', router: 2, futureDocKey: { a: 1 },
    pages: [{ id: 'p', name: 'P', shapes: [
      { id: 'x', kind: 'ink2', x: 1, y: 2, w: 3, h: 4, ink: [1.5, 'q'], tilt: [1, 2], brush: 'airbrush' },
      { id: 'y', kind: 'rect', x: 0, y: 0, w: 10, h: 10, ink: ['not', 'ours'], brush: 7 },
      { id: 'z', kind: 'ink', x: 0, y: 0, w: 10, h: 10, ink: [0, 0, 1], brush: 'highlighter', stroke: '#FFD43B', sw: 20, pencilTilt: 3 },
    ] }],
  }
  const r = parseDoc(J(doc))
  ok(r.ok && J(r.doc) === J(doc) && r.repaired.length === 0, 'an unknown kind with its own fields, ink keys on another kind, and a stroke\'s unknown keys all round-trip byte for byte')
  ok(kindOf('ink2') === kindOf('rect') && kindOf('ink') !== kindOf('rect'), 'an unknown kind is drawn as a rectangle (what a build before ink does with a stroke)')
  const xml = shapeMarkup({ id: 'x', kind: 'ink2', x: 0, y: 0, w: 140, h: 80 } as Shape, estimate)
  ok(xml.includes('d="M0 0H140V80H0Z"'), 'and its path is the box')
}

H('not in the way, and hit on its line')
{
  const shapes = [
    { id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 60 },
    { id: 'b', kind: 'rect', x: 600, y: 0, w: 100, h: 60 },
  ] as Shape[]
  const scribble: Shape = { id: 'k', kind: 'ink', x: 250, y: -100, w: 120, h: 260, ink: [0, 0, 128, 240, 520, 128] }
  const e: Edge = { id: 'e', kind: 'edge', from: { el: 'a', side: 'right' }, to: { el: 'b', side: 'left' } }
  const plain = routerFor([...shapes, e], 2)(e)
  const inked = routerFor([...shapes, scribble, e], 2)(e)
  const boxed = routerFor([...shapes, { ...scribble, kind: 'rect' }, e], 2)(e)
  ok(plain.d === inked.d && boxed.d !== plain.d, `a stroke across a connector's way does not move it; a box there does (${plain.d} / ${boxed.d})`)
  const diag: Shape = { id: 'k', kind: 'ink', x: 0, y: 0, w: 106.4, h: 106.4, ink: [0, 0, 128, 200, 200, 128] }
  ok(inkTouches(diag, { x: 53, y: 53 }, { x: 53, y: 53 }, 2) && !inkTouches(diag, { x: 90, y: 15 }, { x: 90, y: 15 }, 2), 'a point on the line hits the stroke, a corner of its box does not')
  ok(inkTouches(diag, { x: 90, y: 10 }, { x: 10, y: 90 }, 0) && !inkTouches(diag, { x: 90, y: 10 }, { x: 99, y: 1 }, 0), 'a segment across the line touches it; one beside it does not')
  ok(segSegDist({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }) === 0 && segSegDist({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 3 }, { x: 10, y: 3 }) === 3, 'segments: crossing is 0, parallel is their gap')
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  const notch = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 2 }, { x: 0, y: 10 }]
  ok(insidePolygon(sq, { x: 5, y: 5 }) && !insidePolygon(sq, { x: 15, y: 5 }) && !insidePolygon(notch, { x: 5, y: 6 }) && insidePolygon(notch, { x: 8, y: 3 }), 'the lasso test follows the polygon, notches included')
  ok(inkShapePath({ id: 'k', kind: 'ink', x: 0, y: 0, w: 1, h: 1 } as Shape).startsWith('M') && localPoints({ id: 'k', kind: 'ink', x: 0, y: 0, w: 30, h: 20 } as Shape).length === 1,
    'a stroke with no points is a dot in the middle of its box')
}

console.log(`\ntest-draw-ink: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
