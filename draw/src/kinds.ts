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

import type { Box, ItemBase, Shape } from './model.ts'
import { msg } from './msg.ts'

/** How a connector end that rides the outline finds it. */
export type Outline = 'box' | 'ellipse' | 'diamond'

export interface Kind {
  /** the palette set it is listed under; absent = not in the palette */
  set?: 'basic' | 'flow' | 'board'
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
  /** the outline, and any inner strokes, as path data */
  path(w: number, h: number): string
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
}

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
  }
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
