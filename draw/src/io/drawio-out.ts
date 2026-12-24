// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Write a drawing as a draw.io file: pages in, one .drawio document out.
//
// The file is plain (uncompressed) mxGraph XML, one <diagram> per page, which
// draw.io, diagrams.net and the editors built on them open as they are. It is
// the inverse of io/drawio.ts, and scripts/test-draw-drawio-out.ts holds the
// two together: what this writes, the reader brings back as the same drawing.
//
// WHAT GOES OUT IS DATA, WRITTEN SAFELY:
//
//   - Every label is a plain-text value with `html=0`, so draw.io never reads
//     it as markup, whatever the label says.
//   - Every attribute is escaped totally (& < > " ' and the three whitespace
//     characters an attribute would otherwise flatten), and what XML 1.0 does
//     not allow at all is left out, so a strict parser always reads the file.
//   - Style strings are built only from numbers, checked colours and fixed
//     words. A colour that is not a plain hex value or `none` is written as
//     the kind's own colour: a file's `url(…)` never reaches draw.io.
//   - Cell ids are the drawing's own ids where they are plain words, and a
//     fresh one otherwise.
//
// A kind draw.io has no shape for is written as the nearest shape it has, and
// the kind's name rides along in the style (`bentoKind=…`), which draw.io
// keeps through its own saves. The reader takes that name back only when the
// shape is still the one written here, so a shape changed in draw.io is read
// as what it became.
//
// Pure: no DOM, so scripts/test-draw-drawio-out.ts runs it under node.

import { EDGE, kindOf, lookOf } from '../kinds.ts'
import { isEdge, type DrawDoc, type Edge, type End, type Item, type Page, type Shape, type Side, type Tip } from '../model.ts'

/**
 * Each built-in kind as draw.io draws it: the style it is written with, and
 * the kind io/drawio.ts reads that style back as when the `bentoKind` hint is
 * gone or no longer matches. When `back` is the kind itself the hint is not
 * needed and is not written.
 */
export const DRAWIO_KINDS: Readonly<Record<string, { style: string; back: string }>> = {
  rect: { style: 'rounded=0;', back: 'rect' },
  round: { style: 'rounded=1;', back: 'round' },
  ellipse: { style: 'ellipse;', back: 'ellipse' },
  diamond: { style: 'rhombus;', back: 'diamond' },
  triangle: { style: 'triangle;direction=north;', back: 'triangle' },
  hexagon: { style: 'shape=hexagon;perimeter=hexagonPerimeter2;size=0.2;', back: 'hexagon' },
  parallelogram: { style: 'shape=parallelogram;perimeter=parallelogramPerimeter;size=0.2;', back: 'parallelogram' },
  cylinder: { style: 'shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=12;', back: 'cylinder' },
  trapezoid: { style: 'shape=trapezoid;perimeter=trapezoidPerimeter;size=0.2;', back: 'trapezoid' },
  star: { style: 'shape=mxgraph.basic.star;', back: 'star' },
  callout: { style: 'shape=callout;perimeter=calloutPerimeter;', back: 'callout' },
  blockarrow: { style: 'shape=singleArrow;arrowWidth=0.5;arrowSize=0.3;', back: 'blockarrow' },
  process: { style: 'shape=mxgraph.flowchart.process;', back: 'process' },
  decision: { style: 'shape=mxgraph.flowchart.decision;', back: 'decision' },
  terminator: { style: 'shape=mxgraph.flowchart.terminator;', back: 'terminator' },
  data: { style: 'shape=mxgraph.flowchart.data;', back: 'data' },
  document: { style: 'shape=mxgraph.flowchart.document;', back: 'document' },
  predefined: { style: 'shape=process;backgroundOutline=1;', back: 'predefined' },
  manual: { style: 'shape=manualInput;size=20;', back: 'manual' },
  delay: { style: 'shape=delay;', back: 'delay' },
  database: { style: 'shape=mxgraph.flowchart.database;', back: 'database' },
  onpage: { style: 'shape=mxgraph.flowchart.on-page_reference;', back: 'onpage' },
  documents: { style: 'shape=mxgraph.flowchart.multi-document;', back: 'documents' },
  offpage: { style: 'shape=offPageConnector;', back: 'offpage' },
  preparation: { style: 'shape=mxgraph.flowchart.preparation;', back: 'preparation' },
  manualop: { style: 'shape=mxgraph.flowchart.manual_operation;', back: 'manualop' },
  display: { style: 'shape=display;', back: 'display' },
  storeddata: { style: 'shape=dataStorage;', back: 'storeddata' },
  internal: { style: 'shape=internalStorage;backgroundOutline=1;', back: 'internal' },
  umlclass: { style: 'rounded=0;', back: 'rect' },
  entity: { style: 'rounded=0;', back: 'rect' },
  package: { style: 'shape=folder;tabWidth=50;tabHeight=16;tabPosition=left;', back: 'package' },
  component: { style: 'shape=component;', back: 'component' },
  node: { style: 'shape=cube;size=12;', back: 'node' },
  actor: { style: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;', back: 'actor' },
  usecase: { style: 'ellipse;', back: 'ellipse' },
  note: { style: 'shape=note;size=18;', back: 'note' },
  endstate: { style: 'ellipse;shape=endState;', back: 'endstate' },
  cloud: { style: 'ellipse;shape=cloud;', back: 'cloud' },
  internet: { style: 'rounded=0;', back: 'rect' },
  server: { style: 'rounded=0;', back: 'rect' },
  computer: { style: 'rounded=0;', back: 'rect' },
  phone: { style: 'rounded=0;', back: 'rect' },
  netrouter: { style: 'rounded=0;', back: 'rect' },
  firewall: { style: 'rounded=0;', back: 'rect' },
  balancer: { style: 'rounded=0;', back: 'rect' },
  queue: { style: 'rounded=0;', back: 'rect' },
  bucket: { style: 'rounded=0;', back: 'rect' },
  sticky: { style: 'rounded=0;shadow=1;', back: 'rect' },
  text: { style: 'text;', back: 'text' },
  // the title above the box, at its left, as the canvas draws it
  frame: { style: 'rounded=1;arcSize=6;absoluteArcSize=1;labelPosition=center;verticalLabelPosition=top;verticalAlign=bottom;', back: 'round' },
  // (integration) kinds from draw-ink and draw-images: draw.io gets their box,
  // named so this reader takes the kind back
  ink: { style: 'rounded=0;fillColor=none;', back: 'rect' },
  image: { style: 'rounded=0;', back: 'rect' },
}

/** How each tip is written, and what an end with none is called. */
const TIP_OUT: Readonly<Record<Tip, string>> = { none: 'none', arrow: 'classic', triangle: 'block', dot: 'oval', diamond: 'diamond', bar: 'dash' }

const SIDE_OUT: Readonly<Record<Side, [number, number]>> = { top: [0.5, 0], right: [1, 0.5], bottom: [0.5, 1], left: [0, 0.5] }

// ─────────────────────────────────────────────────────────────── escaping

// What XML 1.0 does not allow in a document at all, escaped or not: the C0
// controls other than tab, newline and return, U+FFFE, U+FFFF, and half of a
// surrogate pair. Left out, so the file always parses. No `u` flag: the
// surrogates are matched as code units on purpose.
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

const ATTR: Readonly<Record<string, string>> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\n': '&#xa;', '\r': '&#xd;', '\t': '&#x9;',
}

/** Text made safe inside a double-quoted attribute, line breaks and tabs
 *  included (an attribute would otherwise turn them into spaces). */
export function xmlAttr(s: string): string {
  return String(s).replace(FORBIDDEN, '').replace(/[&<>"'\n\r\t]/g, (c) => ATTR[c])
}

/** A number as written: finite, rounded to 2 decimals, never "-0". */
function num(v: unknown, d = 0): string {
  const x = typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1e7, Math.max(-1e7, v)) * 100) / 100 : d
  return String(x === 0 ? 0 : x)
}

/** A box's side: a number of at least 1. */
const side = (v: unknown): string => num(typeof v === 'number' && v >= 1 ? v : 1)

/** A colour draw.io and the reader both take: #rgb or #rrggbb (an alpha part
 *  is dropped), or 'none'. Anything else is undefined. */
export function drawioColor(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const c = v.trim()
  if (c === 'none') return 'none'
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?:[0-9a-fA-F]{1,2})?$/.exec(c)
  // #rgba is four digits and #rrggbbaa eight: the leading three or six are the colour
  if (!m || ![4, 7, 5, 9].includes(c.length)) return undefined
  return `#${m[1]}`
}

/** An id draw.io may hold: the item's own when it is a plain word, else none. */
const plainId = (id: unknown): string | undefined =>
  typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(id) ? id : undefined

/** A kind's name for the style hint: letters, digits, `-` and `_` only, so it
 *  can neither end the value nor start another key. */
const plainKind = (k: unknown): string | undefined => (typeof k === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(k) ? k : undefined)

// ─────────────────────────────────────────────────────────────────── cells

class Ids {
  private taken = new Set<string>(['0', '1'])
  private n = 0
  /** The cell id for an item: its own when that is plain and free. */
  give(own: unknown): string {
    let id = plainId(own)
    if (!id || this.taken.has(id)) do id = `b${++this.n}`; while (this.taken.has(id))
    this.taken.add(id)
    return id
  }
}

/** The look every cell carries: resolved over the kind's defaults, so draw.io
 *  shows the colours this app shows. */
function lookStyle(it: Item, def: { fill: string; stroke: string; color: string }): string {
  const look = lookOf(it)
  const fill = drawioColor(look.fill) ?? drawioColor(def.fill) ?? 'none'
  const stroke = drawioColor(look.stroke) ?? drawioColor(def.stroke) ?? 'none'
  const color = drawioColor(look.color) ?? drawioColor(def.color) ?? '#000000'
  let s = isEdge(it) ? '' : `fillColor=${fill};`
  s += `strokeColor=${stroke};strokeWidth=${num(look.sw, 1)};fontColor=${color};fontSize=${num(look.size, 12)};`
  if (look.bold) s += 'fontStyle=1;'
  if (look.dash === 'dashed') s += 'dashed=1;dashPattern=8 4;'
  else if (look.dash === 'dotted') s += 'dashed=1;dashPattern=1 4;'
  if (look.opacity < 1) s += `opacity=${num(look.opacity * 100, 100)};`
  return s
}

function shapeCell(s: Shape, id: string): string {
  const k = kindOf(s.kind)
  const known = Object.hasOwn(DRAWIO_KINDS, s.kind) ? DRAWIO_KINDS[s.kind] : undefined
  const look = lookOf(s)
  let style = (known?.style ?? 'rounded=0;') + 'whiteSpace=wrap;html=0;'
  // the reader needs the name only where the shape alone would not say it;
  // a kind this build does not know keeps its name too, for a newer reader
  const hint = known ? (known.back !== s.kind ? s.kind : undefined) : plainKind(s.kind)
  if (hint) style += `bentoKind=${hint};`
  style += lookStyle(s, k)
  style += `align=${look.align};`
  if (s.kind === 'text') style += 'verticalAlign=top;'
  const rot = typeof s.rot === 'number' && Number.isFinite(s.rot) ? s.rot % 360 : 0
  if (rot) style += `rotation=${num(rot)};`
  return `<mxCell id="${xmlAttr(id)}" value="${xmlAttr(s.text ?? '')}" style="${xmlAttr(style)}" vertex="1" parent="1">`
    + `<mxGeometry x="${num(s.x)}" y="${num(s.y)}" width="${side(s.w)}" height="${side(s.h)}" as="geometry"/></mxCell>`
}

const tipOf = (v: unknown, d: Tip): Tip => (typeof v === 'string' && Object.hasOwn(TIP_OUT, v) ? (v as Tip) : d)

function edgeCell(e: Edge, id: string, cellOf: ReadonlyMap<string, string>): string {
  let style = 'html=0;'
  if (e.route === 'straight') style += 'edgeStyle=none;'
  else if (e.route === 'curve') style += 'edgeStyle=orthogonalEdgeStyle;curved=1;'
  else style += 'edgeStyle=orthogonalEdgeStyle;rounded=0;'
  style += `startArrow=${TIP_OUT[tipOf(e.start, 'none')]};endArrow=${TIP_OUT[tipOf(e.end, 'arrow')]};`
  style += lookStyle(e, { fill: 'none', ...EDGE })
  style += 'labelBackgroundColor=#FFFFFF;'
  let attrs = ''
  const pin = (end: End, way: 'exit' | 'entry'): string => {
    const at: unknown = end.side && Object.hasOwn(SIDE_OUT, end.side) ? SIDE_OUT[end.side] : end.at
    if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => typeof v === 'number' && Number.isFinite(v))) return ''
    const f = (v: number): string => String(Math.round(Math.min(1, Math.max(0, v)) * 1e6) / 1e6)
    return `${way}X=${f(at[0])};${way}Y=${f(at[1])};${way}Dx=0;${way}Dy=0;`
  }
  const from = e.from?.el ? cellOf.get(e.from.el) : undefined
  const to = e.to?.el ? cellOf.get(e.to.el) : undefined
  if (from) { attrs += ` source="${xmlAttr(from)}"`; style += pin(e.from, 'exit') }
  if (to) { attrs += ` target="${xmlAttr(to)}"`; style += pin(e.to, 'entry') }
  // draw.io places an edge's own label along it with the geometry's x, -1 at
  // the start to 1 at the end
  const at = typeof e.labelAt === 'number' && Number.isFinite(e.labelAt) ? Math.min(1, Math.max(0, e.labelAt)) : 0.5
  const gx = at === 0.5 ? '' : ` x="${num(at * 2 - 1)}"`
  let geo = `<mxGeometry${gx} relative="1" as="geometry">`
  // the stored points: where a loose end is, and where a glued one falls back to
  geo += `<mxPoint x="${num(e.from?.x)}" y="${num(e.from?.y)}" as="sourcePoint"/>`
  geo += `<mxPoint x="${num(e.to?.x)}" y="${num(e.to?.y)}" as="targetPoint"/>`
  const pts = Array.isArray(e.pts) ? e.pts : []
  if (pts.length >= 2) {
    geo += '<Array as="points">'
    for (let i = 0; i + 1 < pts.length; i += 2) geo += `<mxPoint x="${num(pts[i])}" y="${num(pts[i + 1])}"/>`
    geo += '</Array>'
  }
  geo += '</mxGeometry>'
  return `<mxCell id="${xmlAttr(id)}" value="${xmlAttr(e.text ?? '')}" style="${xmlAttr(style)}" edge="1" parent="1"${attrs}>${geo}</mxCell>`
}

function modelOf(page: Page): string {
  const ids = new Ids()
  const cellOf = new Map<string, string>()
  // shapes first: an edge's ends name cells that must already have ids. Two
  // items with one id (a drawing the loader has not repaired) are both written;
  // an end names the first.
  const shapeIds = page.shapes.map((it) => {
    if (isEdge(it)) return ''
    const id = ids.give(it.id)
    if (typeof it.id === 'string' && !cellOf.has(it.id)) cellOf.set(it.id, id)
    return id
  })
  let cells = ''
  page.shapes.forEach((it, i) => {
    cells += isEdge(it) ? edgeCell(it, ids.give(it.id), cellOf) : shapeCell(it, shapeIds[i])
  })
  const bg = drawioColor(page.bg)
  return `<mxGraphModel grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0"${bg && bg !== 'none' ? ` background="${bg}"` : ''}>`
    + `<root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`
}

/**
 * The drawing as one .drawio document: every page, in order, as a tab. What
 * draw.io cannot hold is not written: keys this app does not know, and which
 * routing rules drew the lines (draw.io routes them itself).
 */
export function writeDrawio(doc: Pick<DrawDoc, 'pages'>): string {
  const ids = new Ids()
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="bento" agent="bento/draw" type="device">'
  for (const page of doc.pages) {
    out += `<diagram id="${xmlAttr(ids.give(page.id))}" name="${xmlAttr(typeof page.name === 'string' ? page.name : '')}">${modelOf(page)}</diagram>`
  }
  return `${out}</mxfile>\n`
}
