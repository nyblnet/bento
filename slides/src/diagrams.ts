// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Insert diagram: SmartArt-style generators that emit ORDINARY elements.
//
// A diagram is a group, not a type. Each generator returns plain shapes, text
// and connectors that share one `groupId`, so the format gains nothing: an
// older shell draws a diagram exactly, the editor selects and moves it as one
// group (⇧⌘G takes it apart), and every member is edited like any other.
//
// IDS ARE THE DESIGN. The group's base is `dg-…` (model.uid) and each member
// is `${base}-{n|t|c|p}{i}` (node, label, connector, extra per-item panel or
// dot) or `${base}-axis`. The same base with one more item keeps every id it
// had, and node i / label i keep theirs across a change of kind, so a slide
// duplicated and then given another count morphs (model.morphKey pairs by id).
//
// COLOURS ARE PALETTE REFERENCES. Every colour is the exact literal its
// `themeRefs` token resolves to (palette.ts), so derive() is a fixed point the
// moment the diagram lands, and a palette or theme change restyles it like any
// other linked colour. No colour carries an alpha of its own (a Venn's
// translucency is element opacity): an alpha literal would gain the ` /a`
// suffix on the next derive pass and the insert would not be a fixed point.
//
// Pure and DOM-free: the node rig runs every kind and count through it.

import type { BentoDoc, ShapeElement, Slide, SlideElement, TextElement } from './model.ts'
import { uid } from './model.ts'
import { paletteOf, resolveRef, slotIsSet, formatThemeRef, type Palette, type PaletteSlot } from './palette.ts'
import { routeConnectors } from './connectors.ts'
import { anchorsToPath, borderPoint, boxCenter, setLineEndpoints, type Pt } from '../../kernel/src/geom.ts'

export type DiagramKind = 'process' | 'cycle' | 'timeline' | 'pyramid' | 'matrix' | 'columns' | 'funnel' | 'org' | 'venn'

/** Every kind, in picker order, with its item range and default. */
export const DIAGRAM_KINDS: ReadonlyArray<{ kind: DiagramKind; min: number; max: number; def: number }> = [
  { kind: 'process', min: 2, max: 8, def: 4 },
  { kind: 'cycle', min: 3, max: 8, def: 4 },
  { kind: 'timeline', min: 2, max: 8, def: 5 },
  { kind: 'pyramid', min: 2, max: 6, def: 4 },
  { kind: 'matrix', min: 4, max: 4, def: 4 },
  { kind: 'columns', min: 2, max: 5, def: 3 },
  { kind: 'funnel', min: 2, max: 6, def: 4 },
  { kind: 'org', min: 3, max: 8, def: 4 },
  { kind: 'venn', min: 2, max: 3, def: 3 },
]

/** The count a kind can draw: `n` clamped into its range (its default for junk). */
export function clampCount(kind: DiagramKind, n: number): number {
  const k = DIAGRAM_KINDS.find((d) => d.kind === kind)!
  if (!Number.isFinite(n)) return k.def
  return Math.max(k.min, Math.min(k.max, Math.round(n)))
}

export interface Box { x: number; y: number; w: number; h: number }

/** Where a fresh diagram goes: below a title, with generous side margins
 *  (≥ 96px at 1280 wide), scaled from the slide size. */
export function diagramBox(size: { width: number; height: number }): Box {
  const x = Math.max(48, Math.round(size.width * 0.075))
  const y = Math.round(size.height * 0.26)
  return { x, y, w: size.width - 2 * x, h: Math.round(size.height * 0.88) - y }
}

export interface DiagramOpts {
  kind: DiagramKind
  count: number
  /** the group id, and the prefix of every member id */
  base: string
  box: Box
  /** palette, font and accents come from here */
  doc: BentoDoc
  /** the slide's background — ink on it (timeline labels, connectors) is chosen against it */
  background: string
  /** plain text, one per item (escaped here); missing ones are numbered */
  labels?: string[]
  /** right-to-left: item 0 on the right (text itself is never mirrored) */
  mirror?: boolean
  /** the group's name in Layers */
  name?: string
  /** thicker strokes and dots, for a picker preview that is drawn ~10× down
   *  (never set on an inserted diagram) */
  bold?: number
}

// --- colour ------------------------------------------------------------------

function luminance(c: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(c.trim()) ?? /#([0-9a-f]{6})/i.exec(c)
  if (!m) return null
  let s = m[1]
  if (s.length === 3) s = s.split('').map((x) => x + x).join('')
  const lin = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const n = parseInt(s, 16)
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
}

/** `fg` at opacity `a` painted over `bg`, as one opaque hex colour (`fg` when
 *  either is not a hex colour): what a label on a translucent shape sits on. */
export function over(fg: string, bg: string, a: number): string {
  const hex = (c: string) => {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(c.trim()) ?? /#([0-9a-f]{6})/i.exec(c)
    if (!m) return null
    const s = m[1].length === 3 ? m[1].split('').map((x) => x + x).join('') : m[1]
    const n = parseInt(s, 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const f = hex(fg), b = hex(bg)
  if (!f || !b) return fg
  return '#' + f.map((v, i) => Math.round(v * a + b[i] * (1 - a)).toString(16).padStart(2, '0')).join('')
}

/** WCAG contrast ratio of two colours (1 when either is not a hex colour). */
export function contrast(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b)
  if (la === null || lb === null) return 1
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

interface Paint { token: string; literal: string }

const paintOf = (token: string, pal: Palette): Paint => ({ token, literal: resolveRef(token, pal) ?? pal.tx1 })

/** Text 1 or Background 1, whichever reads better on `under`. */
function inkOn(under: string, pal: Palette): Paint {
  const tx = contrast(pal.tx1, under), bg = contrast(pal.bg1, under)
  return paintOf(bg > tx ? 'bg1' : 'tx1', pal)
}

/** The fill of item i of n: the deck's own accents in turn when it sets more
 *  than one, else a lightness ramp on accent 1 (darker → lighter, so ordered
 *  kinds read as a progression). */
function itemPaint(doc: BentoDoc, pal: Palette, i: number, n: number): Paint {
  const accents = (['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const).filter((s) => slotIsSet(doc, s))
  let slot: PaletteSlot = 'accent1'
  let shift = 0
  if (accents.length > 1) slot = accents[i % accents.length]
  else shift = n > 1 ? Math.round(-20 + (60 * i) / (n - 1)) : 0
  return paintOf(formatThemeRef({ slot, shift }), pal)
}

// --- element builders --------------------------------------------------------

const r2 = (v: number) => Math.round(v * 100) / 100

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

interface Ctx {
  o: DiagramOpts
  pal: Palette
  n: number
  /** the slide-size scale: 1 at 1280 wide */
  k: number
  font: number
  /** stroke and dot multiplier (DiagramOpts.bold) */
  bold: number
  common: { rotation: number; opacity: number; groupId: string; groupName: string }
}

function shapeEl(c: Ctx, id: string, shape: ShapeElement['shape'], b: Box, paint: Paint, extra: Partial<ShapeElement> = {}): ShapeElement {
  return {
    id: `${c.o.base}-${id}`, type: 'shape', shape,
    x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h),
    ...c.common,
    fill: paint.literal, stroke: 'transparent', strokeWidth: 0,
    radius: 0,
    ...extra,
    themeRefs: { fill: paint.token },
  }
}

function pathEl(c: Ctx, id: string, b: Box, d: string, paint: Paint, extra: Partial<ShapeElement> = {}): ShapeElement {
  return shapeEl(c, id, 'path', b, paint, { d, pathBox: [0, 0, r2(b.w), r2(b.h)], ...extra })
}

function label(c: Ctx, i: number, b: Box, ink: Paint, extra: Partial<TextElement> = {}): TextElement {
  const raw = c.o.labels?.[i]
  const text = typeof raw === 'string' && raw.trim() ? raw : String(i + 1)
  return {
    id: `${c.o.base}-t${i}`, type: 'text',
    x: r2(b.x), y: r2(b.y), w: r2(Math.max(b.w, 1)), h: r2(Math.max(b.h, 1)),
    ...c.common,
    html: escapeHtml(text),
    fontSize: c.font,
    fontFamily: c.o.doc.theme.fontFamily,
    fontWeight: 600,
    color: ink.literal,
    align: 'center', valign: 'middle', lineHeight: 1.2,
    ...extra,
    themeRefs: { color: ink.token },
  }
}

const fontFor = (c: Pick<Ctx, 'k'>, nodeW: number, nodeH: number) =>
  Math.round(Math.max(14 * c.k, Math.min(28 * c.k, Math.min(nodeH * 0.28, nodeW * 0.13))))

const fmt = (pts: Array<[number, number]>) => 'M' + pts.map(([x, y]) => `${r2(x)} ${r2(y)}`).join(' L') + ' Z'

/** An open curve from a through `mid` to b, as the curve connector draws it
 *  (Catmull-Rom handles, so routing the ends keeps the bow): box over the
 *  on-curve points, pathBox in the same units. */
function curveEl(c: Ctx, id: string, a: Pt, mid: Pt, b: Pt, ink: Paint, from: string, to: string): ShapeElement {
  const pts = [a, mid, b]
  const x = Math.min(...pts.map((p) => p.x)), y = Math.min(...pts.map((p) => p.y))
  const w = Math.max(Math.max(...pts.map((p) => p.x)) - x, 1), h = Math.max(Math.max(...pts.map((p) => p.y)) - y, 1)
  return {
    id: `${c.o.base}-${id}`, type: 'shape', shape: 'path',
    x: r2(x), y: r2(y), w: r2(w), h: r2(h),
    ...c.common,
    fill: 'transparent', stroke: ink.literal, strokeWidth: r2(3 * c.k * c.bold), radius: 0,
    d: anchorsToPath(pts.map((p) => ({ x: p.x - x, y: p.y - y }))), pathBox: [0, 0, r2(w), r2(h)],
    lineEnd: 'arrow',
    from: { el: `${c.o.base}-${from}`, side: 'auto' }, to: { el: `${c.o.base}-${to}`, side: 'auto' },
    themeRefs: { stroke: ink.token },
  }
}

/** A straight line shape; a line's colour is its `fill`. */
function lineEl(c: Ctx, id: string, a: Pt, b: Pt, ink: Paint, extra: Partial<ShapeElement> = {}): ShapeElement {
  const el = shapeEl(c, id, 'line', { x: 0, y: 0, w: 1, h: 4 * c.k }, ink, { strokeWidth: r2(3 * c.k * c.bold), ...extra })
  setLineEndpoints(el, a, b)
  el.x = r2(el.x); el.y = r2(el.y); el.w = r2(el.w); el.h = r2(el.h); el.rotation = r2(el.rotation)
  return el
}

// --- the kinds ---------------------------------------------------------------

type Gen = (c: Ctx) => { back: SlideElement[]; links: SlideElement[]; labels: SlideElement[] }

/** x of a span of width w starting `off` into the box, mirrored when asked. */
const mx = (c: Ctx, off: number, w: number) => (c.o.mirror ? c.o.box.x + c.o.box.w - off - w : c.o.box.x + off)

const process: Gen = (c) => {
  const { box } = c.o, n = c.n
  const h = Math.min(box.h * 0.42, 160 * c.k)
  const t = h * 0.28, g = 8 * c.k
  const w = (box.w + (n - 1) * (t - g)) / n
  const y = box.y + (box.h - h) / 2
  c.font = fontFor(c, w, h)
  const back: SlideElement[] = [], labels: SlideElement[] = []
  for (let i = 0; i < n; i++) {
    const x = mx(c, i * (w - t + g), w)
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    const pts: Array<[number, number]> = [[0, 0], [w - t, 0], [w, h / 2], [w - t, h], [0, h]]
    if (i > 0) pts.push([t, h / 2])
    back.push(pathEl(c, `n${i}`, { x, y, w, h }, fmt(pts), paint, c.o.mirror ? { flipX: true } : {}))
    const inL = i > 0 ? t : 10 * c.k, inR = t
    const lx = c.o.mirror ? x + inR : x + inL
    labels.push(label(c, i, { x: lx, y, w: w - inL - inR, h }, inkOn(paint.literal, c.pal)))
  }
  return { back, links: [], labels }
}

const cycle: Gen = (c) => {
  const { box } = c.o, n = c.n
  const q = 0.62 * Math.sin(Math.PI / n)
  // the node height starts from the box height (and its width from the box
  // width, which binds on a portrait slide) ...
  let s = Math.min(box.h * 0.3, (q * box.h) / (1 + q), (box.w * 0.32) / 1.45)
  let nw = 0, rx = 0, ry = 0
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2
  const dir = c.o.mirror ? -1 : 1
  const at = (i: number) => {
    const th = -Math.PI / 2 + dir * (2 * Math.PI * i) / n
    return { x: cx + Math.cos(th) * rx, y: cy + Math.sin(th) * ry }
  }
  // ... then shrinks until no two nodes touch: a narrow ring (9:16, A4
  // portrait) packs its nodes closer than the height alone allows for
  const clear = 12 * c.k
  for (let tries = 0; tries < 60; tries++) {
    nw = s * 1.45
    ry = box.h / 2 - s / 2
    rx = Math.min(box.w / 2 - nw / 2, ry * 1.5)
    let hit = false
    for (let i = 0; i < n && !hit; i++) for (let j = i + 1; j < n && !hit; j++) {
      const a = at(i), b = at(j)
      hit = Math.abs(a.x - b.x) < nw + clear && Math.abs(a.y - b.y) < s + clear
    }
    if (!hit) break
    s *= 0.94
  }
  c.font = fontFor(c, nw, s)
  const back: SlideElement[] = [], links: SlideElement[] = [], labels: SlideElement[] = []
  const ink = inkOn(c.o.background, c.pal)
  for (let i = 0; i < n; i++) {
    const p = at(i)
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    const b = { x: p.x - nw / 2, y: p.y - s / 2, w: nw, h: s }
    back.push(shapeEl(c, `n${i}`, 'rect', b, paint, { radius: r2(s * 0.24) }))
    labels.push(label(c, i, { x: b.x + 8 * c.k, y: b.y, w: nw - 16 * c.k, h: s }, inkOn(paint.literal, c.pal)))
  }
  // each arrow bows gently outward between the borders of its two nodes;
  // routing keeps the bow (the middle anchor stays put)
  for (let i = 0; i < n; i++) {
    const A = back[i], B = back[(i + 1) % n]
    const a = borderPoint(A, boxCenter(B)), b = borderPoint(B, boxCenter(A))
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const ox = m.x - cx, oy = m.y - cy, ol = Math.hypot(ox, oy) || 1
    const bow = Math.hypot(b.x - a.x, b.y - a.y) * 0.14
    links.push(curveEl(c, `c${i}`, a, { x: m.x + (ox / ol) * bow, y: m.y + (oy / ol) * bow }, b, ink, `n${i}`, `n${(i + 1) % n}`))
  }
  return { back, links, labels }
}

const timeline: Gen = (c) => {
  const { box } = c.o, n = c.n
  const ink = inkOn(c.o.background, c.pal)
  const ay = box.y + box.h / 2
  const dot = 28 * c.k * Math.min(c.bold, 2.5)
  const slot = box.w / n
  const lw = Math.min(slot * 1.8, box.w), lh = Math.min(box.h / 2 - dot - 12 * c.k, 110 * c.k)
  c.font = fontFor(c, slot * 1.6, lh)
  const back: SlideElement[] = [lineEl(c, 'axis', { x: box.x, y: ay }, { x: box.x + box.w, y: ay }, ink)]
  const labels: SlideElement[] = []
  for (let i = 0; i < n; i++) {
    const x = mx(c, slot * i, slot) + slot / 2
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    back.push(shapeEl(c, `n${i}`, 'ellipse', { x: x - dot / 2, y: ay - dot / 2, w: dot, h: dot }, paint))
    const above = i % 2 === 0
    const lx = Math.max(box.x, Math.min(box.x + box.w - lw, x - lw / 2))
    labels.push(label(c, i, { x: lx, y: above ? ay - dot / 2 - 12 * c.k - lh : ay + dot / 2 + 12 * c.k, w: lw, h: lh }, ink,
      { valign: above ? 'bottom' : 'top' }))
  }
  return { back, links: [], labels }
}

/** Pyramid (apex up) and funnel (wide side up): stacked layers whose sides
 *  run straight, so together they read as one shape. */
const stack = (funnel: boolean): Gen => (c) => {
  const { box } = c.o, n = c.n
  const gap = 6 * c.k
  const H = box.h
  const W = Math.min(box.w, H * (funnel ? 1.5 : 1.6))
  const lh = (H - (n - 1) * gap) / n
  // width of the silhouette at height y (0 = top)
  const width = (y: number) => (funnel ? W * (1 - 0.72 * (y / H)) : W * (y / H))
  c.font = fontFor(c, W / 2, lh)
  const back: SlideElement[] = [], labels: SlideElement[] = []
  const cx = box.x + box.w / 2
  for (let i = 0; i < n; i++) {
    const y0 = i * (lh + gap), y1 = y0 + lh
    const tw = width(y0), bw = width(y1), w = Math.max(tw, bw)
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    const pts: Array<[number, number]> = tw < 0.5
      ? [[w / 2, 0], [w, lh], [0, lh]]
      : [[(w - tw) / 2, 0], [(w + tw) / 2, 0], [(w + bw) / 2, lh], [(w - bw) / 2, lh]]
    back.push(pathEl(c, `n${i}`, { x: cx - w / 2, y: box.y + y0, w, h: lh }, fmt(pts), paint))
    // the label sits where the layer is wide enough: the lower part of the apex
    const top = !funnel && i === 0 ? lh * 0.38 : 0
    const lw = width(y0 + (top + lh) / 2) * 0.84
    labels.push(label(c, i, { x: cx - lw / 2, y: box.y + y0 + top, w: lw, h: lh - top }, inkOn(paint.literal, c.pal)))
  }
  return { back, links: [], labels }
}

const matrix: Gen = (c) => {
  const { box } = c.o
  const gap = 12 * c.k
  const W = Math.min(box.w, box.h * 1.8)
  const cw = (W - gap) / 2, ch = (box.h - gap) / 2
  const x0 = box.x + (box.w - W) / 2
  c.font = fontFor(c, cw, ch)
  const back: SlideElement[] = [], labels: SlideElement[] = []
  for (let i = 0; i < 4; i++) {
    const col = c.o.mirror ? 1 - (i % 2) : i % 2
    const b = { x: x0 + col * (cw + gap), y: box.y + Math.floor(i / 2) * (ch + gap), w: cw, h: ch }
    const paint = itemPaint(c.o.doc, c.pal, i, 4)
    back.push(shapeEl(c, `n${i}`, 'rect', b, paint, { radius: r2(12 * c.k) }))
    labels.push(label(c, i, { x: b.x + 16 * c.k, y: b.y, w: cw - 32 * c.k, h: ch }, inkOn(paint.literal, c.pal)))
  }
  return { back, links: [], labels }
}

const columns: Gen = (c) => {
  const { box } = c.o, n = c.n
  const gap = 16 * c.k
  const cw = (box.w - (n - 1) * gap) / n
  const hh = Math.min(76 * c.k, box.h * 0.22)
  const rad = r2(12 * c.k)
  // the panels are a quiet wash of their column's own colour over the slide:
  // element opacity, not a lightness shift, so on a dark slide they stay a
  // dim tint of the accent instead of turning into a deep saturated block
  const wash = (luminance(c.o.background) ?? 1) < 0.18 ? 0.16 : 0.14
  c.font = fontFor(c, cw, hh * 1.25)
  const back: SlideElement[] = [], labels: SlideElement[] = []
  for (let i = 0; i < n; i++) {
    const x = mx(c, i * (cw + gap), cw)
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    back.push(shapeEl(c, `p${i}`, 'rect', { x, y: box.y, w: cw, h: box.h }, paint, { radius: rad, opacity: wash }))
    back.push(shapeEl(c, `n${i}`, 'rect', { x, y: box.y, w: cw, h: hh }, paint, { radius: rad, radii: [rad, rad, 0, 0] }))
    labels.push(label(c, i, { x: x + 12 * c.k, y: box.y, w: cw - 24 * c.k, h: hh }, inkOn(paint.literal, c.pal)))
  }
  return { back, links: [], labels }
}

const org: Gen = (c) => {
  const { box } = c.o, n = c.n
  const kids = n - 1
  const gap = 20 * c.k
  const nw = Math.min(240 * c.k, (box.w - (kids - 1) * gap) / kids)
  const nh = Math.min(100 * c.k, box.h * 0.3)
  const vgap = Math.min(box.h - 2 * nh, 150 * c.k)
  const y0 = box.y + (box.h - 2 * nh - vgap) / 2
  const row = kids * nw + (kids - 1) * gap
  const rad = r2(12 * c.k)
  c.font = fontFor(c, nw, nh)
  const ink = inkOn(c.o.background, c.pal)
  const back: SlideElement[] = [], links: SlideElement[] = [], labels: SlideElement[] = []
  const rootW = Math.min(nw * 1.25, box.w)
  const root = { x: box.x + (box.w - rootW) / 2, y: y0, w: rootW, h: nh }
  const p0 = itemPaint(c.o.doc, c.pal, 0, n)
  back.push(shapeEl(c, 'n0', 'rect', root, p0, { radius: rad }))
  labels.push(label(c, 0, { x: root.x + 10 * c.k, y: root.y, w: root.w - 20 * c.k, h: nh }, inkOn(p0.literal, c.pal)))
  for (let i = 1; i < n; i++) {
    const b = { x: mx(c, (box.w - row) / 2 + (i - 1) * (nw + gap), nw), y: y0 + nh + vgap, w: nw, h: nh }
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    back.push(shapeEl(c, `n${i}`, 'rect', b, paint, { radius: rad }))
    labels.push(label(c, i, { x: b.x + 10 * c.k, y: b.y, w: nw - 20 * c.k, h: nh }, inkOn(paint.literal, c.pal)))
    links.push(lineEl(c, `c${i}`, { x: root.x + root.w / 2, y: root.y + nh }, { x: b.x + nw / 2, y: b.y }, ink, {
      lineEnd: 'none',
      from: { el: `${c.o.base}-n0`, side: 'bottom' }, to: { el: `${c.o.base}-n${i}`, side: 'top' },
    }))
  }
  return { back, links, labels }
}

/** A Venn circle's element opacity, so the overlaps show. */
export const VENN_OPACITY = 0.72

const venn: Gen = (c) => {
  const { box } = c.o, n = c.n
  const step = 0.7 // centre distance, in diameters: circles overlap by 30%
  const d = n === 2 ? Math.min(box.h, box.w / (1 + step)) : Math.min(box.h / (1 + step * Math.sin(Math.PI / 3)), box.w / (1 + step))
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2
  const centres = n === 2
    ? [{ x: cx - (step * d) / 2, y: cy }, { x: cx + (step * d) / 2, y: cy }]
    : (() => {
        const hgt = step * d * Math.sin(Math.PI / 3)
        const top = cy - hgt / 2
        return [{ x: cx, y: top }, { x: cx - (step * d) / 2, y: top + hgt }, { x: cx + (step * d) / 2, y: top + hgt }]
      })()
  if (c.o.mirror) for (const p of centres) p.x = 2 * cx - p.x
  const gx = centres.reduce((s, p) => s + p.x, 0) / n, gy = centres.reduce((s, p) => s + p.y, 0) / n
  const lw = d * 0.46, lh = d * 0.3
  c.font = fontFor(c, d * 0.9, d * 0.4)
  const back: SlideElement[] = [], labels: SlideElement[] = []
  for (let i = 0; i < n; i++) {
    const p = centres[i]
    const paint = itemPaint(c.o.doc, c.pal, i, n)
    back.push(shapeEl(c, `n${i}`, 'ellipse', { x: p.x - d / 2, y: p.y - d / 2, w: d, h: d }, paint, { opacity: VENN_OPACITY }))
    // in the part of the circle no other circle covers: away from the centroid
    const vx = p.x - gx, vy = p.y - gy, len = Math.hypot(vx, vy) || 1
    const q = { x: p.x + (vx / len) * d * 0.2, y: p.y + (vy / len) * d * 0.2 }
    // the ink is judged against what the label actually sits on: the
    // translucent circle composited over the slide, not the opaque accent
    labels.push(label(c, i, { x: q.x - lw / 2, y: q.y - lh / 2, w: lw, h: lh }, inkOn(over(paint.literal, c.o.background, VENN_OPACITY), c.pal)))
  }
  return { back, links: [], labels }
}

const GENERATORS: Record<DiagramKind, Gen> = {
  process, cycle, timeline, pyramid: stack(false), matrix, columns, funnel: stack(true), org, venn,
}

/**
 * Labels in the order the eye reads them, which is the order a screen reader
 * reads layers in: a cycle (item 1 at the right, the last at the left) or a
 * timeline (labels alternating above and below the axis) emitted by index
 * would read in a different order than shown. Recursive XY-cut, as layout is
 * read: split at the widest band of empty space running right across the
 * labels — a horizontal band first (top before bottom), else a column gutter
 * (start side first: left, or right when mirrored) — and recurse; labels no
 * band separates read top to bottom, then from the start side. Only the order
 * changes: ids stay t{i}, so morph pairing and "item i" are untouched.
 */
function readingOrder(labels: SlideElement[], mirror: boolean): SlideElement[] {
  const out: SlideElement[] = []
  const widest = (set: SlideElement[], axis: 'x' | 'y'): number | null => {
    const lo = (e: SlideElement) => (axis === 'y' ? e.y : e.x)
    const hi = (e: SlideElement) => (axis === 'y' ? e.y + e.h : e.x + e.w)
    const sorted = [...set].sort((a, b) => lo(a) - lo(b))
    let reach = hi(sorted[0]), size = -Infinity, at: number | null = null
    for (let i = 1; i < sorted.length; i++) {
      const gap = lo(sorted[i]) - reach
      if (gap > 0 && gap > size) { size = gap; at = (reach + lo(sorted[i])) / 2 }
      reach = Math.max(reach, hi(sorted[i]))
    }
    return at
  }
  const visit = (set: SlideElement[]) => {
    if (set.length > 1) {
      for (const axis of ['y', 'x'] as const) {
        const at = widest(set, axis)
        if (at === null) continue
        const mid = (e: SlideElement) => (axis === 'y' ? e.y + e.h / 2 : e.x + e.w / 2)
        const before = set.filter((e) => mid(e) < at), after = set.filter((e) => mid(e) >= at)
        const [first, second] = axis === 'x' && mirror ? [after, before] : [before, after]
        visit(first)
        visit(second)
        return
      }
    }
    const start = (e: SlideElement) => (mirror ? -(e.x + e.w) : e.x)
    out.push(...[...set].sort((a, b) => a.y - b.y || start(a) - start(b)))
  }
  if (labels.length) visit(labels)
  return out
}

/**
 * The elements of one diagram, in paint order: shapes, then connectors, then
 * labels. Deterministic for given options; connectors arrive already routed.
 */
export function generateDiagram(o: DiagramOpts): SlideElement[] {
  const n = clampCount(o.kind, o.count)
  // the scale goes by area, not width: a 720×1280 portrait slide is as big
  // as a 1280×720 one, and its text should be too
  const k = Math.sqrt(((o.doc.size?.width || 1280) * (o.doc.size?.height || 720)) / (1280 * 720))
  const c: Ctx = {
    o, n, k, pal: paletteOf(o.doc), font: 20, bold: o.bold && o.bold > 0 ? o.bold : 1,
    common: { rotation: 0, opacity: 1, groupId: o.base, groupName: o.name || o.kind },
  }
  const { back, links, labels } = GENERATORS[o.kind](c)
  for (const l of labels) (l as TextElement).fontSize = c.font
  const els = [...back, ...links, ...readingOrder(labels, !!o.mirror)]
  routeConnectors({ elements: els } as Slide)
  return els
}

type DiagramStore = {
  readOnly: boolean
  doc: BentoDoc
  slide: Slide
  hoverPreview: string | null
  commit(mutate: () => void): void
  select(ids: string[]): void
}

/**
 * Add a diagram to the current slide as ONE undo step and select it. Null
 * (and nothing changes) on a read-only store.
 */
export function insertDiagram(
  store: DiagramStore,
  o: Omit<DiagramOpts, 'base' | 'doc' | 'background' | 'box'>,
): SlideElement[] | null {
  if (store.readOnly) return null
  const slide = store.slide
  const els = generateDiagram({
    ...o, base: uid('dg'), box: diagramBox(store.doc.size), doc: store.doc, background: slide.background,
  })
  // inserting while previewing a non-default hover set joins that set, as
  // canvas.insert does
  const preview = store.hoverPreview
  if (preview && slide.hover?.type === 'reveal' && preview !== slide.hover.default) {
    for (const el of els) el.showOnHover = preview
  }
  store.commit(() => { store.slide.elements.push(...els) })
  store.select(els.map((e) => e.id))
  return els
}
