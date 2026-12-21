// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A DIAGRAM BLOCK'S PICTURE — Mermaid source → one inline <svg>.
//
// The geometry is mermaid.ts's: the very shape, text and connector elements a
// page exports to a bento/slides deck (todeck.ts), laid out once, so what the
// page shows and what the deck carries cannot disagree. This file only turns
// those elements into SVG nodes.
//
// NOTHING IS BUILT AS A STRING OF MARKUP. Every node comes from
// `createElementNS`, every label from `textContent` on a <tspan>, every colour
// through the CSSOM (`style.setProperty`), and every attribute value is a
// number this file computed or a path mermaid.ts computed from numbers. A
// label is text someone mailed you: `<script>` in one is drawn as the eight
// characters it is. Colours are either this file's own palette (CSS custom
// properties, so the drawing follows the reader's light/dark theme and the
// page's design) or a colour mermaid.ts's `validColor` already accepted — hex,
// rgb()/hsl() or a bare colour name, which can carry no `url(` and no `;`.
//
// The builder takes its document as a parameter so a node rig can hand it a
// small fake one and read back exactly which nodes, attributes and text were
// made (scripts/test-spaces-diagram.ts).

import { mermaidToDiagram, estimateWidth, LIMITS, FONT, type DElement, type DShape, type DText, type Palette } from './mermaid.ts'
import { lineEndpoints, type Pt } from '../../../kernel/src/geom.ts'
import { movePathEnds, pathEnds, shortenPathEnds, tipInsetPx, tipSpec } from '../../../kernel/src/tips.ts'
import { diagramKind, diagramIssues, type DiagramIssue, type DiagramKind } from './source.ts'

const NS = 'http://www.w3.org/2000/svg'

/**
 * The page's palette: custom properties set on `.sp-b-diagram` (styles.css)
 * from the reading surface's own tokens, so they resolve against a design's
 * re-pointed --ink/--bg as well as the reader's theme. Each carries mermaid.ts's
 * light value as its fallback, which is what the file-manager still (no
 * stylesheet; preview.ts) and any other context without the rules draws.
 */
export const THEMED: Palette = {
  fill: 'var(--sp-dg-fill, #EEF2F8)',
  stroke: 'var(--sp-dg-stroke, #5B6B82)',
  ink: 'var(--sp-dg-ink, #1E2A3A)',
  edge: 'var(--sp-dg-edge, #5B6B82)',
  groupFill: 'var(--sp-dg-group, rgba(91,107,130,0.06))',
  groupStroke: 'var(--sp-dg-group-line, #AEB8C6)',
}

export type Measure = (text: string, fontSize: number) => number

export interface DiagramModel {
  kind: DiagramKind
  /** the first word, for `other`: what the source says it is */
  word: string
  elements: DElement[]
  issues: DiagramIssue[]
  /** node labels in source order — the picture's accessible summary */
  labels: string[]
  /** the drawing's bounds, padded: the svg's viewBox */
  box: { x: number; y: number; w: number; h: number }
}

/** Room around the drawing: an arrowhead or a self-loop pokes past its box. */
const PAD = 10
/** Big enough that mermaidToDiagram never scales down: the svg scales instead. */
const ROOM = 100000

/** Source → elements and their bounds. Pure: no DOM, so a node rig can call it. */
export function diagramModel(src: string, measure: Measure = estimateWidth, palette: Palette = THEMED): DiagramModel {
  const { kind, word } = diagramKind(src)
  if (kind !== 'flowchart') {
    return { kind, word, elements: [], issues: kind === 'empty' ? [] : diagramIssues([`line 0: diagram "${word}" (only flowchart/graph) unsupported`]), labels: [], box: { x: 0, y: 0, w: 0, h: 0 } }
  }
  const { elements, warnings, ast } = mermaidToDiagram(src, { w: ROOM, h: ROOM, measure, palette, fontFamily: FONT })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const take = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  for (const e of elements) {
    if (e.type === 'shape' && e.shape === 'line') for (const p of lineEndpoints(e)) take(p.x, p.y)
    else { take(e.x, e.y); take(e.x + e.w, e.y + e.h) }
  }
  const box = elements.length
    ? { x: x0 - PAD, y: y0 - PAD, w: x1 - x0 + 2 * PAD, h: y1 - y0 + 2 * PAD }
    : { x: 0, y: 0, w: 0, h: 0 }
  return { kind, word, elements, issues: diagramIssues(warnings), labels: ast.nodes.map((n) => n.label), box }
}

/** An element's label html (mermaid.ts escHtml) → its text. `<br>` is the one tag. */
export function labelText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
}

/**
 * A label's lines, broken exactly where mermaidToDiagram's sizing broke them:
 * the same 200px-at-16px wrap, the same word split, the same hard break for a
 * word longer than the line, the same cap. The node was sized for THESE lines,
 * so drawing any others would overflow it or leave it half empty.
 */
export function wrapLabel(label: string, fs: number, measure: Measure): string[] {
  const W = (200 * fs) / 16
  const lines: string[] = []
  for (const para of label.split('\n')) {
    let cur = '', cw = 0
    for (const word of para.split(/(?<=\s)/)) {
      const ww = measure(word, fs)
      if (cur && cw + ww > W) { lines.push(cur); cur = ''; cw = 0 }
      if (ww > W) {
        for (const ch of word) {
          const c = measure(ch, fs)
          if (cw + c > W && cur) { lines.push(cur); cur = ''; cw = 0 }
          cur += ch; cw += c
        }
      } else { cur += word; cw += ww }
      if (lines.length > LIMITS.labelLines) break
    }
    lines.push(cur)
    if (lines.length > LIMITS.labelLines) break
  }
  return lines.slice(0, LIMITS.labelLines).map((l) => l.trimEnd())
}

/** Readable ink on a fill an author chose (`style A fill:#…`), or null when
 *  the fill is ours or not a colour this can read — then the palette's ink. */
export function inkOn(fill: string): string | null {
  let r: number, g: number, b: number
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(fill.trim())
  const fn = /^rgba?\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)/i.exec(fill.trim())
  if (hex) {
    const h = hex[1].length <= 4 ? hex[1].slice(0, 3).replace(/./g, '$&$&') : hex[1].slice(0, 6)
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16)
  } else if (fn) {
    r = +fn[1]; g = +fn[2]; b = +fn[3]
  } else return null
  const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  // the ink that contrasts more: the suite's ink or white
  return (L + 0.05) / (0.0166 + 0.05) > (1.05) / (L + 0.05) ? '#1E2A3A' : '#FFFFFF'
}

/**
 * Where a connector end meets its node's OUTLINE, not its bounding box.
 *
 * mermaid.ts puts every end where slides' syncConnectors does: on the node's
 * bounding box, toward the other end (the kernel's `connectorEndpoint`, which
 * is not shape-aware yet — DECISIONS 2026-10-09). On a rectangle that is the
 * outline. On a diamond, a circle or a hexagon it leaves the arrow stopping in
 * mid-air beside the shape. A slide recomputes its connectors on every edit;
 * this drawing never does, so the page pulls each end in along the same ray
 * (from the node's centre through the box point) to where the real outline
 * is. The deck keeps mermaid.ts's ends, which slides re-routes itself.
 */
export function outlinePoint(node: DShape, p: Pt): Pt {
  const c = { x: node.x + node.w / 2, y: node.y + node.h / 2 }
  const dx = p.x - c.x, dy = p.y - c.y
  if (!dx && !dy) return p
  let t = 1
  const poly = (pts: Array<[number, number]>) => {
    // smallest t > 0 where c + t·(p − c) crosses an edge of the outline
    let best = Infinity
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length]
      const ex = bx - ax, ey = by - ay
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-9) continue
      const u = ((ax - c.x) * ey - (ay - c.y) * ex) / den
      const v = ((ax - c.x) * dy - (ay - c.y) * dx) / den
      if (u > 1e-6 && v >= -1e-6 && v <= 1 + 1e-6) best = Math.min(best, u)
    }
    if (best < Infinity) t = best
  }
  if (node.shape === 'ellipse' || (node.shape === 'path' && /^M50 0C/.test(node.d ?? ''))) {
    const rx = node.w / 2, ry = node.h / 2
    t = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry))
  } else if (node.shape === 'triangle') {
    poly([[node.x + node.w / 2, node.y], [node.x + node.w, node.y + node.h], [node.x, node.y + node.h]])
  } else if (node.shape === 'path' && node.d && /^M[\d.\sL-]+Z$/.test(node.d) && node.pathBox) {
    // a straight-sided template (diamond, hexagon, the leaning and trapezoid
    // boxes, the flag): its corners, from its 100×100 box into the node's
    const [px, py, pw, ph] = node.pathBox
    const nums = (node.d.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    const pts: Array<[number, number]> = []
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([node.x + ((nums[i] - px) / pw) * node.w, node.y + ((nums[i + 1] - py) / ph) * node.h])
    if (pts.length >= 3) poly(pts)
  }
  // only ever INWARD: a box point is already on or outside every outline
  return t > 0 && t < 1 ? { x: c.x + dx * t, y: c.y + dy * t } : p
}

/** The slice of Document the builder uses — a node rig supplies a fake one. */
export interface SvgHost {
  createElementNS(ns: string, tag: string): Element
}

let seq = 0

const n2 = (v: number): string => String(Math.round(v * 100) / 100)

/**
 * The model → an <svg>. Sized to its drawing (width in px, height from the
 * viewBox) so it is crisp at 1:1 and scales DOWN with the column; never up.
 */
export function diagramSvg(model: DiagramModel, measure: Measure = estimateWidth, host: SvgHost = document): SVGSVGElement {
  const id = `sp-dg${++seq}`
  const make = <T extends Element = SVGElement>(tag: string, attrs: Record<string, string | number> = {}): T => {
    const node = host.createElementNS(NS, tag) as T
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, typeof v === 'number' ? n2(v) : v)
    return node
  }
  const paint = (node: Element, prop: 'fill' | 'stroke', color: string) => {
    (node as SVGElement).style.setProperty(prop, color)
  }
  const { box } = model
  const svg = make<SVGSVGElement>('svg', {
    viewBox: `${n2(box.x)} ${n2(box.y)} ${n2(box.w)} ${n2(box.h)}`,
    width: box.w, height: box.h,
    class: 'sp-dg-svg',
    'font-family': FONT,
  })
  const defs = make('defs')
  svg.appendChild(defs)

  // one marker per (tip, colour, end) — the line's colour, as the kernel's are
  const marks = new Map<string, string>()
  const marker = (kind: string, color: string, start: boolean): string | null => {
    const spec = tipSpec(kind)
    if (!spec) return null
    const key = `${kind}|${color}|${start}`
    const have = marks.get(key)
    if (have) return have
    const mid = `${id}-m${marks.size}`
    const m = make('marker', {
      id: mid, viewBox: '0 0 8 8', refX: spec.refX, refY: 4,
      orient: start ? 'auto-start-reverse' : 'auto', markerWidth: spec.size, markerHeight: spec.size,
    })
    const g = spec.geom
    const tip = g.tag === 'path' ? make('path', { d: g.d })
      : g.tag === 'circle' ? make('circle', { cx: g.cx, cy: g.cy, r: g.r })
        : make('rect', { x: g.x, y: g.y, width: g.w, height: g.h })
    if (spec.hollow) { tip.setAttribute('fill', 'none'); paint(tip, 'stroke', color); tip.setAttribute('stroke-width', '1.1'); tip.setAttribute('stroke-linejoin', 'round') }
    else paint(tip, 'fill', color)
    m.appendChild(tip)
    defs.appendChild(m)
    const ref = `url(#${mid})`
    marks.set(key, ref)
    return ref
  }

  const dash = (s: DShape): string | null =>
    s.strokeStyle === 'dashed' ? `${n2(Math.max(s.strokeWidth * 2.4, 7))} ${n2(Math.max(s.strokeWidth * 1.8, 5))}`
      : s.strokeStyle === 'dotted' ? `0.1 ${n2(Math.max(s.strokeWidth * 2.2, 5))}` : null

  /** a connector: an open path or a line, tipped at either end */
  const connector = (s: DShape, d: string, color: string): SVGElement => {
    const sw = s.strokeWidth
    const path = make('path', { d: shortenPathEnds(d, tipInsetPx(s.lineStart, sw), tipInsetPx(s.lineEnd, sw)), fill: 'none', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'sp-dg-edge' })
    paint(path, 'stroke', color)
    const a = s.lineStart ? marker(s.lineStart, color, true) : null
    const b = s.lineEnd ? marker(s.lineEnd, color, false) : null
    if (a) path.setAttribute('marker-start', a)
    if (b) path.setAttribute('marker-end', b)
    const da = dash(s)
    if (da) path.setAttribute('stroke-dasharray', da)
    return path
  }

  const nodes = new Map<string, DShape>()
  for (const e of model.elements) if (e.type === 'shape' && !e.from && e.shape !== 'line' && e.role !== 'subgraph') nodes.set(e.id, e)
  const onto = (end: { el: string } | undefined, p: Pt): Pt => {
    const n = end ? nodes.get(end.el) : undefined
    return n ? outlinePoint(n, p) : p
  }
  const moved = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) > 0.5

  const shape = (s: DShape): SVGElement | null => {
    if (s.shape === 'line') {
      const [a0, b0] = lineEndpoints(s)
      const a = onto(s.from, a0), b = onto(s.to, b0)
      return connector(s, `M ${n2(a.x)} ${n2(a.y)} L ${n2(b.x)} ${n2(b.y)}`, s.fill)
    }
    if (s.shape === 'path' && s.from) {
      // a bent connector: its d is in its own box, which pathBox says is 1:1
      let d = s.d ?? ''
      const ends = pathEnds(d)
      if (ends) {
        const g0 = { x: ends[0].x + s.x, y: ends[0].y + s.y }, g1 = { x: ends[1].x + s.x, y: ends[1].y + s.y }
        const a = onto(s.from, g0), b = onto(s.to, g1)
        if (moved(a, g0) || moved(b, g1)) {
          d = movePathEnds(d, moved(a, g0) ? { x: a.x - s.x, y: a.y - s.y } : null, moved(b, g1) ? { x: b.x - s.x, y: b.y - s.y } : null)
        }
      }
      const g = make('g', { transform: `translate(${n2(s.x)} ${n2(s.y)})` })
      g.appendChild(connector(s, d, s.stroke))
      return g
    }
    let node: SVGElement
    if (s.shape === 'rect') {
      node = make('rect', { x: s.x, y: s.y, width: s.w, height: s.h, ...(s.radius ? { rx: Math.min(s.radius, s.w / 2, s.h / 2) } : {}) })
    } else if (s.shape === 'ellipse') {
      node = make('ellipse', { cx: s.x + s.w / 2, cy: s.y + s.h / 2, rx: s.w / 2, ry: s.h / 2 })
    } else if (s.shape === 'triangle') {
      node = make('path', { d: `M ${n2(s.x + s.w / 2)} ${n2(s.y)} L ${n2(s.x + s.w)} ${n2(s.y + s.h)} L ${n2(s.x)} ${n2(s.y + s.h)} Z` })
    } else if (s.shape === 'path') {
      // a node outline from mermaid.ts's 100×100 templates, stretched into its box
      const [, , pw, ph] = s.pathBox ?? [0, 0, s.w, s.h]
      node = make('path', { d: s.d ?? '', transform: `translate(${n2(s.x)} ${n2(s.y)}) scale(${n2(s.w / (pw || 1))} ${n2(s.h / (ph || 1))})`, 'vector-effect': 'non-scaling-stroke' })
    } else return null
    paint(node, 'fill', s.fill)
    if (s.strokeWidth > 0) { paint(node, 'stroke', s.stroke); node.setAttribute('stroke-width', n2(s.strokeWidth)) }
    node.setAttribute('class', s.role === 'subgraph' ? 'sp-dg-group' : 'sp-dg-node')
    return node
  }

  const text = (t: DText, ink: string): SVGElement => {
    const lines = wrapLabel(labelText(t.html), t.fontSize, measure)
    const lh = t.fontSize * t.lineHeight
    const total = lines.length * lh
    const top = t.valign === 'top' ? t.y : t.valign === 'bottom' ? t.y + t.h - total : t.y + (t.h - total) / 2
    const x = t.align === 'center' ? t.x + t.w / 2 : t.align === 'right' ? t.x + t.w : t.x
    const node = make('text', {
      'font-size': t.fontSize, 'text-anchor': t.align === 'center' ? 'middle' : t.align === 'right' ? 'end' : 'start',
      class: 'sp-dg-label',
      ...(t.fontWeight !== 400 ? { 'font-weight': t.fontWeight } : {}),
    })
    paint(node, 'fill', ink)
    lines.forEach((line, i) => {
      // the baseline a third of the way under the line's middle: a cap-height
      // centred in its line box, in every font this stack resolves to
      const span = make('tspan', { x, y: top + lh * i + lh / 2 + t.fontSize * 0.34 })
      span.textContent = line
      node.appendChild(span)
    })
    return node
  }

  let lastFill: string | null = null
  for (const e of model.elements) {
    if (e.type === 'shape') {
      const node = shape(e)
      lastFill = e.from || e.shape === 'line' ? null : e.fill
      if (node) svg.appendChild(node)
    } else {
      // a node's label follows its shape (mermaid.ts writes them in that
      // order): on a fill the AUTHOR chose, with no ink of their own, pick the
      // ink that reads on it — the palette's ink is tuned for the palette's fill
      const own = e.color !== THEMED.ink
      const ink = !own && lastFill && !lastFill.startsWith('var(') ? inkOn(lastFill) ?? e.color : e.color
      svg.appendChild(text(e, ink))
      lastFill = null
    }
  }
  return svg
}
