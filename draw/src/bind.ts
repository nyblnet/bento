// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Where a connector end lands on a shape, and where a label sits on its line.
//
// Pure functions over the model: canvas.ts asks them while a gesture runs, and
// scripts/test-draw-bind.ts holds them to golden answers. They WRITE only keys
// the format already has (model.ts `End.side`, `End.at`, `Edge.labelAt`); the
// router reads those keys as it always has, so no drawn line changes because
// of anything here.
//
// HOW AN END BINDS, in the order it is decided:
//
//   1. A SNAP TARGET under the pointer: a side's middle writes `side` (what the
//      connect dots write), a corner of a box-shaped kind writes `at` [0, 0],
//      [1, 0], [1, 1] or [0, 1].
//   2. PRECISE (Alt held): `at` is the exact point under the pointer, in the
//      shape's own box fractions, inside the shape as well as on its edge.
//   3. NEAR THE OUTLINE (within `band` of it): `at` is the point of the
//      outline nearest the pointer along the ray from the centre.
//   4. Otherwise the end rides the outline toward the other end (no `side`,
//      no `at`): today's default for a drop inside a shape.
//
// `at` is in the shape's OWN frame: a turned shape's point is found by turning
// the pointer back about the box centre, so the end stays on that point of the
// shape when it is moved, sized or turned. Fractions are rounded to 0.01.
//
// Rule set 1 meets a turned shape at its upright outline (router.ts), where a
// point in the turned shape's frame would be drawn somewhere else: on a turned
// shape it binds only by rule 4, as it always has.

import { boxOf } from './router.ts'
import { anchorOf, sinCos } from './router2.ts'
import { kindOf } from './kinds.ts'
import type { End, Pt, Shape, Side } from './model.ts'

const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left']
const CORNERS: ReadonlyArray<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]]

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const fin = (v: number): number => (Number.isFinite(v) ? v : 0)

/** A fraction, clamped to 0…1 and rounded to 0.01 (never -0). */
export const frac = (v: number): number => Math.round(clamp(fin(v), 0, 1) * 100) / 100 || 0

const turnOf = (s: Shape): number => (typeof s.rot === 'number' && Number.isFinite(s.rot) && s.rot % 360 !== 0 ? s.rot : 0)

/** Does this drawing's rule set read a point of this shape in its own frame? */
const ownFrame = (s: Shape, router: number): boolean => router >= 2 || !turnOf(s)

/** The page point `p` as fractions of the shape's own box, turned back about
 *  its centre when the shape is turned. Clamped to the box and rounded. */
export function atOf(s: Shape, p: Pt): [number, number] {
  const [u, v] = ownOf(s, p)
  return [frac(u), frac(v)]
}

/** The page point `p` in fractions of the shape's own box, unclamped. */
function ownOf(s: Shape, p: Pt): [number, number] {
  const b = boxOf(s)
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2
  let x = fin(p.x) - cx, y = fin(p.y) - cy
  const rot = turnOf(s)
  if (rot) {
    const { s: sn, c } = sinCos(rot)
    ;[x, y] = [x * c + y * sn, -x * sn + y * c]
  }
  return [b.w > 0 ? x / b.w + 0.5 : 0.5, b.h > 0 ? y / b.h + 0.5 : 0.5]
}

/** The outline point nearest `p`: straight across to the nearest side for a
 *  kind whose outline is its box, else along the ray from the centre (the
 *  point the router's riding end would take). */
function outlineNear(s: Shape, p: Pt, router: number): Pt {
  const k = kindOf(s.kind)
  if (k.outline !== 'box' || k.hull) return anchorOf({ el: s.id }, s, p, router)
  const [u0, v0] = ownOf(s, p)
  let u = clamp(u0, 0, 1), v = clamp(v0, 0, 1)
  if (u === u0 && v === v0) {
    // inside: out to the nearest side, measured in page units
    const w = Math.abs(s.w), h = Math.abs(s.h)
    const d = [v * h, (1 - u) * w, (1 - v) * h, u * w]
    const i = d.indexOf(Math.min(...d))
    if (i === 0) v = 0
    else if (i === 1) u = 1
    else if (i === 2) v = 1
    else u = 0
  }
  return atPoint(s, [u, v])
}

/** The page point of fractions `at` of the shape's own box, turned with it:
 *  the inverse of atOf, and where rule set 2 draws an `at` end. */
export function atPoint(s: Shape, at: readonly [number, number]): Pt {
  const b = boxOf(s)
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2
  const x = (clamp(fin(at[0]), 0, 1) - 0.5) * b.w, y = (clamp(fin(at[1]), 0, 1) - 0.5) * b.h
  const rot = turnOf(s)
  if (!rot) return { x: cx + x, y: cy + y }
  const { s: sn, c } = sinCos(rot)
  return { x: cx + x * c - y * sn, y: cy + x * sn + y * c }
}

/** One place an end may snap to on a shape. */
export interface Snap { pt: Pt; side?: Side; at?: [number, number] }

/** The snap targets of a shape: its four side middles (where the router puts
 *  a `side` end, so on a kind's own outline too) and, for a kind whose outline
 *  is its box, its four corners. None on a turned shape under rule set 1. */
export function snapsOf(s: Shape, router: number): Snap[] {
  if (!ownFrame(s, router)) return []
  const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 }
  const out: Snap[] = SIDES.map((side) => ({ pt: anchorOf({ el: s.id, side }, s, c, router), side }))
  const k = kindOf(s.kind)
  if (k.outline === 'box' && !k.hull) for (const at of CORNERS) out.push({ pt: atPoint(s, at), at: [at[0], at[1]] })
  return out
}

/** How an end binds to a shape, and what to show while it does. */
export interface Binding {
  /** what the end gets besides `el`, `x` and `y`: `side`, `at`, or neither */
  end: Pick<End, 'side' | 'at'>
  mode: 'snap' | 'precise' | 'outline' | 'auto'
  /** where the end will sit (null: the router decides, toward the other end) */
  pin: Pt | null
  /** the snap targets on offer, and which one is taken (-1: none) */
  snaps: Snap[]
  hot: number
}

/**
 * How an end dropped at page point `p` over shape `s` binds (see the header).
 * `tol` is the snap reach and `band` the outline reach, both in page units;
 * the band never reaches past a quarter of the shape's smaller side, so the
 * middle of a small shape still means "ride the outline".
 */
export function bindAt(s: Shape, p: Pt, o: { precise: boolean; tol: number; band: number; router: number }): Binding {
  const snaps = snapsOf(s, o.router)
  if (!ownFrame(s, o.router)) return { end: {}, mode: 'auto', pin: null, snaps, hot: -1 }
  let hot = -1, best = Infinity
  snaps.forEach((t, i) => {
    const d = Math.hypot(t.pt.x - p.x, t.pt.y - p.y)
    if (d <= o.tol && d < best) { best = d; hot = i }
  })
  if (hot >= 0) {
    const t = snaps[hot]
    return { end: t.side ? { side: t.side } : { at: t.at }, mode: 'snap', pin: t.pt, snaps, hot }
  }
  if (o.precise) {
    const at = atOf(s, p)
    return { end: { at }, mode: 'precise', pin: atPoint(s, at), snaps, hot }
  }
  const band = Math.min(o.band, Math.min(Math.abs(s.w), Math.abs(s.h)) / 4)
  const edge = outlineNear(s, p, o.router)
  if (band > 0 && Math.hypot(edge.x - p.x, edge.y - p.y) <= band) {
    const at = atOf(s, edge)
    return { end: { at }, mode: 'outline', pin: atPoint(s, at), snaps, hot }
  }
  return { end: {}, mode: 'auto', pin: null, snaps, hot }
}

// ───────────────────────────────────────────────────────────── labels

/** How far along the polyline (0…1, by length) the point nearest `p` is,
 *  rounded to 0.01. A route of no length answers 0.5, the default. */
export function labelAtOf(flat: readonly Pt[], p: Pt): number {
  let total = 0
  for (let i = 1; i < flat.length; i++) total += Math.hypot(flat[i].x - flat[i - 1].x, flat[i].y - flat[i - 1].y)
  if (!(total > 0)) return 0.5
  let run = 0, best = 0, bestD = Infinity
  for (let i = 1; i < flat.length; i++) {
    const a = flat[i - 1], b = flat[i]
    const dx = b.x - a.x, dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    if (len > 0) {
      const k = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (len * len), 0, 1)
      const d = Math.hypot(a.x + dx * k - p.x, a.y + dy * k - p.y)
      if (d < bestD - 1e-9) { bestD = d; best = run + len * k }
    }
    run += len
  }
  return frac(best / total)
}

// ───────────────────────────────────────────────────────────── the cue

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const num = (v: number): string => String(Math.round(fin(v) * 100) / 100)

/**
 * What the canvas overlay shows while an end is over a shape, in SCREEN
 * pixels: the snap targets (the taken one filled), a dot where the end will
 * be pinned, and `hint` beside the pointer `at` when the end is not pinned
 * exactly yet. Every number is computed and the hint is escaped.
 */
export function cueMarkup(b: Binding, toScreen: (p: Pt) => Pt, at: Pt | null, hint: string): string {
  let out = ''
  b.snaps.forEach((t, i) => {
    const q = toScreen(t.pt)
    out += `<circle class="d-snap${i === b.hot ? ' on' : ''}" cx="${num(q.x)}" cy="${num(q.y)}" r="${i === b.hot ? 5 : 3.5}"/>`
  })
  if (b.pin && b.mode !== 'snap') {
    const q = toScreen(b.pin)
    out += `<circle class="d-pin" cx="${num(q.x)}" cy="${num(q.y)}" r="4.5"/>`
  }
  if (at && hint && (b.mode === 'auto' || b.mode === 'outline') && b.snaps.length) {
    const q = toScreen(at)
    out += `<text class="d-cue-hint" x="${num(q.x + 16)}" y="${num(q.y + 30)}">${esc(hint)}</text>`
  }
  return out
}
