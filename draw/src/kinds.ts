// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The built-in kinds: how each named shape is drawn.
//
// A kind is geometry as a PURE FUNCTION of the box, plus the defaults an item
// leaves unsaid (rule: an item stores only what differs, model.ts). Geometry
// is SVG path data in the item's own coordinates, 0…w across and 0…h down.
// Nothing here touches the DOM, so the router, the SVG writer and the rigs all
// read the same outlines.
//
// A kind this build does not know is drawn as a rectangle and kept as it is:
// a newer build's shapes open here, look plain, and save back unharmed.

import type { Box, ItemBase, Pt, Shape } from './model.ts'
import { cubicAt } from '../../kernel/src/geom.ts'
import { msg } from './msg.ts'

/** How a connector end that rides the outline finds it. */
export type Outline = 'box' | 'ellipse' | 'diamond'

export interface Kind {
  /** the palette set it is listed under; absent = not in the palette */
  set?: 'basic' | 'flow' | 'uml' | 'net' | 'board'
  /** English name; passed through t() where shown */
  name: string
  w: number
  h: number
  fill: string
  stroke: string
  sw: number
  /** label defaults */
  color: string
  size: number
  align: 'left' | 'center' | 'right'
  /** where a label sits: 'middle' of the text box, or 'top' (frames, free text) */
  valign: 'middle' | 'top'
  outline: Outline
  /** The true outline as a polygon, for a kind whose sides are not its box's.
   *  A connector's end then meets this and not `outline`, at a side's middle
   *  too. Only kinds added after the first set have one: giving one to an
   *  older kind would move the connectors of drawings that exist. */
  hull?(w: number, h: number): Pt[]
  /** the outline, and any inner strokes, as path data */
  path(w: number, h: number): string
  /** the part a menu shows, when the whole would be too small to read */
  pic?(w: number, h: number): Box
  /** where the label may sit, in the item's coordinates; absent = the box inset by 8 */
  textBox?(w: number, h: number): Box
}

export const INK = '#1E2A3A'
const FILL = '#EEF2F8'
const STROKE = '#5B6B82'

const n = (v: number): string => String(Math.round(v * 100) / 100)

const rect = (w: number, h: number): string => `M0 0H${n(w)}V${n(h)}H0Z`

function roundRect(w: number, h: number, r: number): string {
  const q = Math.max(0, Math.min(r, w / 2, h / 2))
  if (!q) return rect(w, h)
  return `M${n(q)} 0H${n(w - q)}A${n(q)} ${n(q)} 0 0 1 ${n(w)} ${n(q)}V${n(h - q)}A${n(q)} ${n(q)} 0 0 1 ${n(w - q)} ${n(h)}H${n(q)}A${n(q)} ${n(q)} 0 0 1 0 ${n(h - q)}V${n(q)}A${n(q)} ${n(q)} 0 0 1 ${n(q)} 0Z`
}

const ellipse = (w: number, h: number): string =>
  `M0 ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 1 1 ${n(w)} ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 1 1 0 ${n(h / 2)}Z`

const poly = (pts: Array<[number, number]>): string =>
  pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('') + 'Z'

const base = {
  fill: FILL, stroke: STROKE, sw: 1.5, color: INK, size: 14,
  align: 'center', valign: 'middle', outline: 'box',
} as const

const K = (k: Partial<Kind> & Pick<Kind, 'name' | 'w' | 'h' | 'path'>): Kind => ({ ...base, ...k })

/** One step of an outline: a line to (x, y), or a cubic. */
type Step = [number, number] | [number, number, number, number, number, number]

/** Straight pieces each cubic of an outline is measured as. */
const CUBIC_STEPS = 8

/** A kind drawn from its edge. The path and the polygon connectors meet come
 *  from the SAME steps, so a line can never stop short of what is drawn. */
function E(
  k: Pick<Kind, 'set' | 'name' | 'w' | 'h' | 'textBox'> & Partial<Kind>,
  edge: (w: number, h: number) => Step[],
  inner: (w: number, h: number) => string = () => '',
): Kind {
  return K({
    ...k,
    path: (w, h) => edge(w, h).map((s, i) => (i ? (s.length === 2 ? 'L' : 'C') : 'M') + s.map(n).join(' ')).join('') + 'Z' + inner(w, h),
    hull: (w, h) => {
      const out: Pt[] = []
      for (const s of edge(w, h)) {
        if (s.length === 2) { out.push({ x: s[0], y: s[1] }); continue }
        const a = out[out.length - 1]
        for (let i = 1; i <= CUBIC_STEPS; i++) out.push(cubicAt(a, { x: s[0], y: s[1] }, { x: s[2], y: s[3] }, { x: s[4], y: s[5] }, i / CUBIC_STEPS))
      }
      return out
    },
  })
}

/** A line through points, in the box's own coordinates. */
const line = (...v: number[]): string => {
  let out = ''
  for (let i = 0; i + 1 < v.length; i += 2) out += `${i ? 'L' : 'M'}${n(v[i])} ${n(v[i + 1])}`
  return out
}
const boxAt = (x: number, y: number, w: number, h: number): string => `${line(x, y, x + w, y, x + w, y + h, x, y + h)}Z`
const ringAt = (cx: number, cy: number, rx: number, ry: number): string =>
  `M${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx - rx)} ${n(cy)}Z`

/** A network kind: a card with a small picture over its words, so the box is
 *  the outline and the label has room. `draw` works in a square, 0…1. */
function card(name: string, draw: (b: (x: number, y: number, w: number, h: number) => string, l: (...v: number[]) => string, o: (cx: number, cy: number, rx: number, ry: number) => string) => string): Kind {
  return K({
    set: 'net', name, w: 112, h: 96,
    path: (w, h) => {
      const g = Math.min(w * 0.5, h * 0.4), x = (w - g) / 2, y = h * 0.14
      return roundRect(w, h, 10) + draw(
        (a, b, c, d) => boxAt(x + a * g, y + b * g, c * g, d * g),
        (...v) => line(...v.map((q, i) => (i % 2 ? y : x) + q * g)),
        (a, b, c, d) => ringAt(x + a * g, y + b * g, c * g, d * g),
      )
    },
    pic: (w, h) => { const g = Math.min(w * 0.5, h * 0.4); return { x: (w - g) / 2, y: h * 0.14, w: g, h: g } },
    textBox: (w, h) => ({ x: 6, y: h * 0.58, w: w - 12, h: h * 0.36 }),
  })
}

/** The slant of a parallelogram, and the inset of a hexagon's points. */
const lean = (w: number, h: number): number => Math.min(w * 0.25, h * 0.4)

export const KINDS: Readonly<Record<string, Kind>> = {
  // ── basic
  rect: K({ set: 'basic', name: msg('Rectangle'), w: 140, h: 80, path: rect }),
  round: K({ set: 'basic', name: msg('Rounded rectangle'), w: 140, h: 80, path: (w, h) => roundRect(w, h, 12) }),
  ellipse: K({
    set: 'basic', name: msg('Ellipse'), w: 140, h: 90, outline: 'ellipse', path: ellipse,
    textBox: (w, h) => ({ x: w * 0.15, y: h * 0.15, w: w * 0.7, h: h * 0.7 }),
  }),
  diamond: K({
    set: 'basic', name: msg('Diamond'), w: 140, h: 100, outline: 'diamond',
    path: (w, h) => poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]),
    textBox: (w, h) => ({ x: w * 0.25, y: h * 0.25, w: w * 0.5, h: h * 0.5 }),
  }),
  triangle: K({
    set: 'basic', name: msg('Triangle'), w: 120, h: 100,
    path: (w, h) => poly([[w / 2, 0], [w, h], [0, h]]),
    textBox: (w, h) => ({ x: w * 0.25, y: h * 0.45, w: w * 0.5, h: h * 0.5 }),
  }),
  hexagon: K({
    set: 'basic', name: msg('Hexagon'), w: 150, h: 90,
    path: (w, h) => { const a = lean(w, h); return poly([[a, 0], [w - a, 0], [w, h / 2], [w - a, h], [a, h], [0, h / 2]]) },
    textBox: (w, h) => { const a = lean(w, h); return { x: a, y: 8, w: w - a * 2, h: h - 16 } },
  }),
  parallelogram: K({
    set: 'basic', name: msg('Parallelogram'), w: 150, h: 80,
    path: (w, h) => { const a = lean(w, h); return poly([[a, 0], [w, 0], [w - a, h], [0, h]]) },
    textBox: (w, h) => { const a = lean(w, h); return { x: a, y: 8, w: w - a * 2, h: h - 16 } },
  }),
  cylinder: K({
    set: 'basic', name: msg('Cylinder'), w: 110, h: 120,
    path: (w, h) => {
      const r = Math.min(h * 0.14, w * 0.3)
      return `M0 ${n(r)}A${n(w / 2)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}V${n(h - r)}A${n(w / 2)} ${n(r)} 0 0 1 0 ${n(h - r)}Z`
        + `M0 ${n(r)}A${n(w / 2)} ${n(r)} 0 0 0 ${n(w)} ${n(r)}`
    },
    textBox: (w, h) => { const r = Math.min(h * 0.14, w * 0.3); return { x: 8, y: r * 2, w: w - 16, h: h - r * 3 } },
  }),
  trapezoid: E({ set: 'basic', name: msg('Trapezoid'), w: 150, h: 80, textBox: (w, h) => { const a = lean(w, h); return { x: a, y: 8, w: w - a * 2, h: h - 16 } } },
    (w, h) => { const a = lean(w, h); return [[a, 0], [w - a, 0], [w, h], [0, h]] }),
  star: E({ set: 'basic', name: msg('Star'), w: 130, h: 124, textBox: (w, h) => ({ x: w * 0.3, y: h * 0.36, w: w * 0.4, h: h * 0.32 }) },
    (w, h) => [[0.5, 0], [0.618, 0.382], [1, 0.382], [0.691, 0.618], [0.809, 1], [0.5, 0.764], [0.191, 1], [0.309, 0.618], [0, 0.382], [0.382, 0.382]].map(([x, y]) => [x * w, y * h])),
  callout: E({ set: 'basic', name: msg('Speech bubble'), w: 160, h: 110, textBox: (w, h) => ({ x: 8, y: 8, w: w - 16, h: h * 0.78 - 16 }) },
    (w, h) => { const b = h * 0.78; return [[0, 0], [w, 0], [w, b], [w * 0.42, b], [w * 0.2, h], [w * 0.24, b], [0, b]] }),
  blockarrow: E({ set: 'basic', name: msg('Block arrow'), w: 150, h: 80, textBox: (w, h) => ({ x: 8, y: h * 0.25, w: w - 16 - Math.min(w * 0.4, h * 0.6) * 0.5, h: h * 0.5 }) },
    (w, h) => { const a = Math.min(w * 0.4, h * 0.6); return [[0, h * 0.25], [w - a, h * 0.25], [w - a, 0], [w, h / 2], [w - a, h], [w - a, h * 0.75], [0, h * 0.75]] }),
  // ── flowchart
  process: K({ set: 'flow', name: msg('Process'), w: 150, h: 72, path: rect }),
  decision: K({
    set: 'flow', name: msg('Decision'), w: 150, h: 100, outline: 'diamond',
    path: (w, h) => poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]),
    textBox: (w, h) => ({ x: w * 0.25, y: h * 0.25, w: w * 0.5, h: h * 0.5 }),
  }),
  terminator: K({ set: 'flow', name: msg('Start or end'), w: 150, h: 60, path: (w, h) => roundRect(w, h, h / 2) }),
  data: K({
    set: 'flow', name: msg('Data'), w: 150, h: 72,
    path: (w, h) => { const a = lean(w, h); return poly([[a, 0], [w, 0], [w - a, h], [0, h]]) },
    textBox: (w, h) => { const a = lean(w, h); return { x: a, y: 8, w: w - a * 2, h: h - 16 } },
  }),
  document: K({
    set: 'flow', name: msg('Document'), w: 150, h: 90,
    path: (w, h) => {
      const d = h * 0.14
      return `M0 0H${n(w)}V${n(h - d)}C${n(w * 0.75)} ${n(h - d * 2.4)} ${n(w * 0.75)} ${n(h - d * 2.4)} ${n(w / 2)} ${n(h - d)}C${n(w * 0.25)} ${n(h + d * 0.4)} ${n(w * 0.25)} ${n(h + d * 0.4)} 0 ${n(h - d)}Z`
    },
    textBox: (w, h) => ({ x: 8, y: 8, w: w - 16, h: h * 0.72 - 8 }),
  }),
  predefined: K({
    set: 'flow', name: msg('Predefined process'), w: 150, h: 72,
    path: (w, h) => { const a = Math.min(14, w * 0.12); return `${rect(w, h)}M${n(a)} 0V${n(h)}M${n(w - a)} 0V${n(h)}` },
    textBox: (w, h) => { const a = Math.min(14, w * 0.12); return { x: a + 4, y: 8, w: w - a * 2 - 8, h: h - 16 } },
  }),
  manual: K({
    set: 'flow', name: msg('Manual input'), w: 150, h: 72,
    path: (w, h) => poly([[0, h * 0.3], [w, 0], [w, h], [0, h]]),
    textBox: (w, h) => ({ x: 8, y: h * 0.3, w: w - 16, h: h * 0.7 - 8 }),
  }),
  delay: K({
    set: 'flow', name: msg('Delay'), w: 140, h: 72,
    path: (w, h) => { const r = Math.min(h / 2, w / 2); return `M0 0H${n(w - r)}A${n(r)} ${n(h / 2)} 0 0 1 ${n(w - r)} ${n(h)}H0Z` },
    textBox: (w, h) => ({ x: 8, y: 8, w: w - 16 - Math.min(h / 2, w / 2) * 0.4, h: h - 16 }),
  }),
  database: K({
    set: 'flow', name: msg('Database'), w: 110, h: 120,
    path: (w, h) => {
      const r = Math.min(h * 0.14, w * 0.3)
      return `M0 ${n(r)}A${n(w / 2)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}V${n(h - r)}A${n(w / 2)} ${n(r)} 0 0 1 0 ${n(h - r)}Z`
        + `M0 ${n(r)}A${n(w / 2)} ${n(r)} 0 0 0 ${n(w)} ${n(r)}`
    },
    textBox: (w, h) => { const r = Math.min(h * 0.14, w * 0.3); return { x: 8, y: r * 2, w: w - 16, h: h - r * 3 } },
  }),
  onpage: K({
    set: 'flow', name: msg('Connector'), w: 56, h: 56, outline: 'ellipse', path: ellipse,
    textBox: (w, h) => ({ x: w * 0.15, y: h * 0.15, w: w * 0.7, h: h * 0.7 }),
  }),
  documents: E({ set: 'flow', name: msg('Documents'), w: 150, h: 100, textBox: (w, h) => ({ x: 6, y: 22, w: w - 28, h: Math.max(1, h * 0.8 - 26) }) },
    (w, h) => {
      const o = Math.min(8, w * 0.1, h * 0.1), d = h * 0.12, b = h - d, q = w - o * 2
      return [[0, o * 2], [o, o * 2], [o, o], [o * 2, o], [o * 2, 0], [w, 0], [w, b - o * 2], [w - o, b - o * 2], [w - o, b - o], [q, b - o], [q, b],
        [q * 0.75, b - d * 1.3, q * 0.75, b - d * 1.3, q / 2, b], [q * 0.25, b + d * 1.3, q * 0.25, b + d * 1.3, 0, b]]
    },
    (w, h) => { const o = Math.min(8, w * 0.1, h * 0.1), b = h * 0.88; return line(o, o * 2, w - o * 2, o * 2, w - o * 2, b - o) + line(o * 2, o, w - o, o, w - o, b - o * 2) }),
  offpage: E({ set: 'flow', name: msg('Off-page connector'), w: 80, h: 80, textBox: (w, h) => ({ x: 6, y: 4, w: w - 12, h: h * 0.66 }) },
    (w, h) => [[0, 0], [w, 0], [w, h * 0.6], [w / 2, h], [0, h * 0.6]]),
  preparation: E({ set: 'flow', name: msg('Preparation'), w: 160, h: 72, textBox: (w, h) => { const a = Math.min(w * 0.2, h / 2); return { x: a, y: 8, w: w - a * 2, h: h - 16 } } },
    (w, h) => { const a = Math.min(w * 0.2, h / 2); return [[a, 0], [w - a, 0], [w, h / 2], [w - a, h], [a, h], [0, h / 2]] }),
  manualop: E({ set: 'flow', name: msg('Manual operation'), w: 150, h: 72, textBox: (w, h) => { const a = lean(w, h); return { x: a, y: 8, w: w - a * 2, h: h - 16 } } },
    (w, h) => { const a = lean(w, h); return [[0, 0], [w, 0], [w - a, h], [a, h]] }),
  display: E({ set: 'flow', name: msg('Display'), w: 150, h: 72, textBox: (w, h) => { const a = Math.min(w * 0.16, h * 0.4); return { x: a, y: 8, w: w - a * 2, h: h - 16 } } },
    (w, h) => { const a = Math.min(w * 0.16, h * 0.4); return [[0, h / 2], [a, 0], [w - a, 0], [w + a / 3, h * 0.25, w + a / 3, h * 0.75, w - a, h], [a, h]] }),
  storeddata: E({ set: 'flow', name: msg('Stored data'), w: 150, h: 72, textBox: (w, h) => { const a = Math.min(w * 0.12, h * 0.3); return { x: a, y: 8, w: w - a * 2, h: h - 16 } } },
    (w, h) => {
      const a = Math.min(w * 0.12, h * 0.3)
      return [[a, 0], [w, 0], [w - a * 4 / 3, h * 0.25, w - a * 4 / 3, h * 0.75, w, h], [a, h], [-a / 3, h * 0.75, -a / 3, h * 0.25, a, 0]]
    }),
  internal: K({
    set: 'flow', name: msg('Internal storage'), w: 140, h: 90,
    path: (w, h) => { const a = Math.min(14, w * 0.15, h * 0.2); return rect(w, h) + line(a, 0, a, h) + line(0, a, w, a) },
    textBox: (w, h) => { const a = Math.min(14, w * 0.15, h * 0.2); return { x: a + 4, y: a + 4, w: w - a - 8, h: h - a - 8 } },
  }),
  // ── UML. A class and an entity name themselves in their top part; what goes
  // in the parts below is text placed on them.
  umlclass: K({
    set: 'uml', name: msg('Class'), w: 160, h: 140,
    path: (w, h) => { const a = Math.min(36, h / 3), b = a + (h - a) / 2; return rect(w, h) + line(0, a, w, a) + line(0, b, w, b) },
    textBox: (w, h) => ({ x: 8, y: 2, w: w - 16, h: Math.min(36, h / 3) - 4 }),
  }),
  entity: K({
    set: 'uml', name: msg('Entity'), w: 160, h: 120,
    path: (w, h) => { const a = Math.min(36, h / 3), k = Math.min(32, w / 4); return rect(w, h) + line(0, a, w, a) + line(k, a, k, h) },
    textBox: (w, h) => ({ x: 8, y: 2, w: w - 16, h: Math.min(36, h / 3) - 4 }),
  }),
  package: E({ set: 'uml', name: msg('Package'), w: 160, h: 110, textBox: (w, h) => { const a = Math.min(20, h * 0.2); return { x: 8, y: a + 4, w: w - 16, h: h - a - 8 } } },
    (w, h) => { const a = Math.min(20, h * 0.2); return [[0, 0], [w * 0.42, 0], [w * 0.42, a], [w, a], [w, h], [0, h]] },
    (w, h) => { const a = Math.min(20, h * 0.2); return line(0, a, w * 0.42, a) }),
  component: E({ set: 'uml', name: msg('Component'), w: 160, h: 90, textBox: (w, h) => { const a = Math.min(12, w * 0.1); return { x: a * 2 + 4, y: 8, w: w - a * 2 - 12, h: h - 16 } } },
    (w, h) => {
      const a = Math.min(12, w * 0.1)
      return [[a, 0], [w, 0], [w, h], [a, h], [a, h * 0.8], [0, h * 0.8], [0, h * 0.6], [a, h * 0.6], [a, h * 0.4], [0, h * 0.4], [0, h * 0.2], [a, h * 0.2]]
    },
    (w, h) => { const a = Math.min(12, w * 0.1); return line(a, h * 0.2, a * 2, h * 0.2, a * 2, h * 0.4, a, h * 0.4) + line(a, h * 0.6, a * 2, h * 0.6, a * 2, h * 0.8, a, h * 0.8) }),
  node: E({ set: 'uml', name: msg('Node'), w: 160, h: 100, textBox: (w, h) => { const a = Math.min(16, w * 0.15, h * 0.2); return { x: 6, y: a + 4, w: w - a - 12, h: h - a - 8 } } },
    (w, h) => { const a = Math.min(16, w * 0.15, h * 0.2); return [[0, a], [a, 0], [w, 0], [w, h - a], [w - a, h], [0, h]] },
    (w, h) => { const a = Math.min(16, w * 0.15, h * 0.2); return line(0, a, w - a, a, w - a, h) + line(w - a, a, w, 0) }),
  actor: K({
    set: 'uml', name: msg('Actor'), w: 90, h: 140, valign: 'top',
    // the hands are at the middles of the two sides, where connectors meet them
    path: (w, h) => {
      const q = Math.min(w * 0.22, h * 0.13), m = w / 2
      return ringAt(m, q, q, q) + line(m, q * 2, m, h * 0.58) + line(m, h * 0.34, 0, h / 2) + line(m, h * 0.34, w, h / 2)
        + line(m, h * 0.58, w * 0.18, h * 0.8) + line(m, h * 0.58, w * 0.82, h * 0.8)
    },
    hull: (w, h) => { const q = Math.min(w * 0.22, h * 0.13), m = w / 2; return [{ x: m - q * 0.4, y: 0 }, { x: m + q * 0.4, y: 0 }, { x: m + q, y: q }, { x: w, y: h / 2 }, { x: w, y: h }, { x: 0, y: h }, { x: 0, y: h / 2 }, { x: m - q, y: q }] },
    textBox: (w, h) => ({ x: 0, y: h * 0.82, w, h: h * 0.18 }),
  }),
  usecase: K({
    set: 'uml', name: msg('Use case'), w: 160, h: 80, outline: 'ellipse', path: ellipse,
    textBox: (w, h) => ({ x: w * 0.15, y: h * 0.15, w: w * 0.7, h: h * 0.7 }),
  }),
  note: E({ set: 'uml', name: msg('Note'), w: 150, h: 90, textBox: (w, h) => ({ x: 8, y: 8, w: w - 16 - Math.min(18, w * 0.2, h * 0.3) / 2, h: h - 16 }) },
    (w, h) => { const c = Math.min(18, w * 0.2, h * 0.3); return [[0, 0], [w - c, 0], [w, c], [w, h], [0, h]] },
    (w, h) => { const c = Math.min(18, w * 0.2, h * 0.3); return line(w - c, 0, w - c, c, w, c) }),
  endstate: K({
    set: 'uml', name: msg('End state'), w: 48, h: 48, outline: 'ellipse',
    path: (w, h) => ellipse(w, h) + ringAt(w / 2, h / 2, w * 0.32, h * 0.32),
    textBox: (w, h) => ({ x: 0, y: 0, w, h }),
  }),
  // ── network and cloud: pictures of our own, and nobody's marks
  cloud: E({ set: 'net', name: msg('Cloud'), w: 170, h: 110, textBox: (w, h) => ({ x: w * 0.14, y: h * 0.36, w: w * 0.72, h: h * 0.56 }) },
    (w, h) => {
      const at = (...v: number[]): Step => v.map((q, i) => q * (i % 2 ? h : w)) as Step
      return [at(0.22, 1), at(0.08, 1, 0, 0.86, 0, 0.68), at(0, 0.52, 0.08, 0.4, 0.2, 0.38), at(0.22, 0.16, 0.36, 0, 0.53, 0),
        at(0.68, 0, 0.8, 0.13, 0.83, 0.31), at(0.94, 0.36, 1, 0.48, 1, 0.66), at(1, 0.86, 0.92, 1, 0.78, 1)]
    }),
  internet: card(msg('Internet'), (_b, l, o) => o(0.5, 0.5, 0.5, 0.5) + o(0.5, 0.5, 0.2, 0.5) + l(0, 0.5, 1, 0.5)),
  server: card(msg('Server'), (b, l) => b(0, 0.04, 1, 0.42) + b(0, 0.54, 1, 0.42) + l(0.14, 0.25, 0.4, 0.25) + l(0.14, 0.75, 0.4, 0.75) + l(0.8, 0.25, 0.88, 0.25) + l(0.8, 0.75, 0.88, 0.75)),
  computer: card(msg('Computer'), (b, l) => b(0, 0.05, 1, 0.66) + l(0.5, 0.71, 0.5, 0.94) + l(0.24, 0.94, 0.76, 0.94)),
  phone: card(msg('Phone'), (b, l) => b(0.24, 0, 0.52, 1) + l(0.42, 0.86, 0.58, 0.86)),
  netrouter: card(msg('Router'), (b, l) => b(0, 0.54, 1, 0.4) + l(0.2, 0.54, 0.1, 0.06) + l(0.8, 0.54, 0.9, 0.06) + l(0.16, 0.74, 0.24, 0.74) + l(0.38, 0.74, 0.46, 0.74)),
  firewall: card(msg('Firewall'), (b, l) => b(0, 0.05, 1, 0.9) + l(0, 0.35, 1, 0.35) + l(0, 0.65, 1, 0.65) + l(0.5, 0.05, 0.5, 0.35) + l(0.25, 0.35, 0.25, 0.65) + l(0.75, 0.35, 0.75, 0.65) + l(0.5, 0.65, 0.5, 0.95)),
  balancer: card(msg('Load balancer'), (b, l, o) => o(0.16, 0.5, 0.14, 0.14) + l(0.3, 0.5, 0.76, 0.5) + l(0.28, 0.42, 0.76, 0.14) + l(0.28, 0.58, 0.76, 0.86) + b(0.76, 0.02, 0.24, 0.24) + b(0.76, 0.38, 0.24, 0.24) + b(0.76, 0.74, 0.24, 0.24)),
  queue: card(msg('Queue'), (b, l) => b(0, 0.28, 1, 0.44) + l(0.25, 0.28, 0.25, 0.72) + l(0.5, 0.28, 0.5, 0.72) + l(0.75, 0.28, 0.75, 0.72)),
  bucket: card(msg('Storage bucket'), (_b, l, o) => l(0.04, 0.16, 0.2, 0.96, 0.8, 0.96, 0.96, 0.16) + o(0.5, 0.16, 0.46, 0.12)),
  // ── whiteboard
  sticky: K({
    set: 'board', name: msg('Sticky note'), w: 160, h: 160, fill: '#FFE08A', stroke: 'none', sw: 0, size: 16,
    path: rect,
    textBox: (w, h) => ({ x: 12, y: 12, w: w - 24, h: h - 24 }),
  }),
  text: K({
    set: 'board', name: msg('Text'), w: 200, h: 40, fill: 'none', stroke: 'none', sw: 0, size: 16, align: 'left', valign: 'top',
    path: rect,
    textBox: (w, h) => ({ x: 4, y: 4, w: w - 8, h: h - 8 }),
  }),
  frame: K({
    set: 'board', name: msg('Frame'), w: 640, h: 400, fill: 'none', stroke: '#AEB8C6', sw: 1.5, size: 13, color: '#5B6B82',
    align: 'left', valign: 'top',
    path: (w, h) => roundRect(w, h, 6),
    // the title sits ABOVE the frame, the way a section heading does
    textBox: (w) => ({ x: 2, y: -22, w: Math.max(40, w - 4), h: 20 }),
  }),
  // ── freehand ink: drawn from its own points (ink.ts), never from `path`,
  // which is only what an older build would draw it as. Not in the palette:
  // the pen makes it. No hull, and no connector meets it on purpose.
  ink: K({ name: msg('Freehand stroke'), w: 120, h: 60, fill: 'none', stroke: INK, sw: 4, path: rect }),
  // ── a picture (images.ts): not in the palette, it is added from a file. Its
  // label is a caption under it. An older build draws a rectangle and keeps it.
  image: K({
    name: msg('Image'), w: 320, h: 240, fill: 'none', stroke: 'none', sw: 0, size: 13, color: '#5B6B82', valign: 'top',
    path: rect,
    textBox: (w, h) => ({ x: 0, y: h + 6, w, h: 22 }),
  }),
}

/** What an unknown kind is drawn as. */
const FALLBACK: Kind = KINDS.rect

export const kindOf = (kind: string): Kind => (Object.hasOwn(KINDS, kind) ? KINDS[kind] : FALLBACK)

/** The connector's own defaults (an edge has no box, so it is not in KINDS). */
export const EDGE = { stroke: STROKE, sw: 1.5, color: INK, size: 13 } as const

/** The six sticky colours. The NAME is what is announced and listed: colour is
 *  never the only way a note is told apart. */
export const STICKY_COLORS: ReadonlyArray<{ name: string; fill: string }> = [
  { name: msg('Yellow'), fill: '#FFE08A' },
  { name: msg('Green'), fill: '#BFE8B2' },
  { name: msg('Blue'), fill: '#B5D8FF' },
  { name: msg('Pink'), fill: '#FFC2D9' },
  { name: msg('Orange'), fill: '#FFCF9E' },
  { name: msg('Purple'), fill: '#D9C7FF' },
]

/** The resolved look of an item: its own values over its kind's defaults. */
export interface Look {
  fill: string
  stroke: string
  sw: number
  color: string
  size: number
  align: 'left' | 'center' | 'right'
  valign: 'middle' | 'top'
  bold: boolean
  dash: 'solid' | 'dashed' | 'dotted'
  opacity: number
  /** how the inside is painted (item key `fillStyle`); absent = as the fill says */
  fillStyle?: FillStyle
  /** drawn by hand (item key `look: 'sketch'`); the geometry is the same */
  sketch: boolean
}

/** The fill styles a shape may name. Anything else is read as absent. */
export type FillStyle = 'none' | 'semi' | 'solid' | 'hatch'
export const FILL_STYLES: readonly FillStyle[] = ['none', 'semi', 'solid', 'hatch']

/** What a fill style puts back when it is chosen for a shape whose fill
 *  colour is none and whose kind has none of its own either (presets.ts). */
export const STYLE_FILL = FILL

export function lookOf(it: ItemBase): Look {
  const k = it.kind === 'edge' ? { ...base, ...EDGE, fill: 'none' } : kindOf(it.kind)
  const pos = (v: unknown, d: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : d)
  return {
    fill: typeof it.fill === 'string' ? it.fill : k.fill,
    stroke: typeof it.stroke === 'string' ? it.stroke : k.stroke,
    sw: pos(it.sw, k.sw, 64),
    color: typeof it.color === 'string' ? it.color : k.color,
    size: Math.max(4, pos(it.size, k.size, 400)),
    align: it.align === 'left' || it.align === 'right' || it.align === 'center' ? it.align : k.align,
    valign: k.valign,
    bold: it.bold === true,
    dash: it.dash === 'dashed' || it.dash === 'dotted' ? it.dash : 'solid',
    opacity: Math.min(1, pos(it.opacity, 1, 1)),
    fillStyle: it.kind !== 'edge' && (FILL_STYLES as readonly unknown[]).includes(it.fillStyle) ? it.fillStyle as FillStyle : undefined,
    sketch: it.look === 'sketch',
  }
}

const bare = (c: string): boolean => /^(none|transparent)$/i.test(c.trim())

/** Is the inside of a shape painted? An unpainted one is hit on its edge and
 *  its label only (canvas.ts). The fill COLOUR wins over a solid or half fill
 *  style: "No fill" chosen from the swatches empties the shape, whatever
 *  style it had (svg.ts paints the same way). Hatch lines are painted even
 *  with no colour behind them. */
export function filled(look: Look): boolean {
  if (look.fillStyle === 'none') return false
  if (look.fillStyle === 'hatch') return true
  return !bare(look.fill)
}

/** Where a shape's label may sit, in the shape's own coordinates. */
export function textBoxOf(s: Shape): Box {
  const k = kindOf(s.kind)
  if (k.textBox) return k.textBox(s.w, s.h)
  return { x: 8, y: 8, w: Math.max(1, s.w - 16), h: Math.max(1, s.h - 16) }
}

/** A new shape of `kind` centred on (cx, cy), carrying only what a kind's
 *  defaults do not already say. */
export function newShape(id: string, kind: string, cx: number, cy: number): Shape {
  const k = kindOf(kind)
  return { id, kind, x: Math.round(cx - k.w / 2), y: Math.round(cy - k.h / 2), w: k.w, h: k.h }
}
