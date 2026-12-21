// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read a draw.io file: bytes in, bento/draw pages out, and a list of what
// could not be carried.
//
// Accepts .drawio and .xml (plain or compressed), and the .drawio.svg and
// .drawio.png exports, which carry the same XML inside them.
//
// THE FILE IS UNTRUSTED, AND ONLY DATA COMES OUT OF IT:
//
//   - Nothing is fetched and nothing is run. Pictures and links are left
//     behind and reported, never followed.
//   - An HTML label is flattened to plain text by a scanner (plainText). It
//     never meets an HTML parser.
//   - Every item is built FROM EMPTY. A value reaches it only as a known kind,
//     a checked colour, a finite bounded number, or a label; ids are ours.
//   - Sizes are bounded, with ONE budget for everything the file inflates to.
//     Past a limit the import is refused whole: half a drawing that looks
//     complete is worse than none.
//
// No DOM: scripts/test-draw-drawio.ts runs this code under node.

import { KINDS, EDGE, kindOf } from '../kinds.ts'
import { LIMIT, uid, type Dash, type Edge, type End, type Item, type Page, type Shape, type Side, type Tip } from '../model.ts'
import { parseXml, rootTag, unescapeXml, XmlError, type XmlNode } from './xml.ts'
import { DRAWIO_KINDS } from './drawio-out.ts'

export const MAX_FILE = 32 * 1024 * 1024
export const MAX_INFLATED = 64 * 1024 * 1024
export const MAX_PAGES = 200
export const MAX_CELLS = 50_000
export const MAX_LABEL = 20_000
const MAX_POINTS = 500

/** Why a file was refused. `detail` can quote nothing from the file. */
export class ImportError extends Error {
  code: 'not-drawio' | 'damaged' | 'too-big' | 'empty'
  constructor(code: ImportError['code'], detail = '') {
    super(detail || code)
    this.code = code
  }
}

export type LostCode =
  | 'shape' | 'picture' | 'link' | 'data' | 'hidden' | 'label-format' | 'label-place' | 'label-long'
  | 'gradient' | 'direction' | 'tip' | 'end' | 'points' | 'unreachable' | 'swimlane'

/** Something the drawing could not carry, how many times, and (for `shape` and
 *  `tip`) the file's own names for it: text, only ever shown as text. */
export interface Lost { code: LostCode; n: number; names: string[] }

export interface Imported { pages: Page[]; items: number; lost: Lost[] }

type Mint = (prefix: string) => string

class Losses {
  private by = new Map<LostCode, { n: number; names: Set<string> }>()
  add(code: LostCode, name?: string): void {
    let e = this.by.get(code)
    if (!e) this.by.set(code, (e = { n: 0, names: new Set() }))
    e.n++
    if (name && e.names.size < 12) e.names.add(name.slice(0, 60))
  }
  list(): Lost[] { return [...this.by].map(([code, e]) => ({ code, n: e.n, names: [...e.names] })) }
}

// ────────────────────────────────────────────────────────────── the bytes

class Budget {
  left = MAX_INFLATED
  take(n: number): void {
    this.left -= n
    if (this.left < 0) throw new ImportError('too-big')
  }
}

/** How much compressed data the decompressor is handed at a time. Deflate
 *  grows its input at most 1,032 times, and a browser may inflate all of one
 *  chunk before handing any of it back. So 4 KB bounds what can be built past
 *  the budget to about 4 MB a chunk; a file in one piece would have no bound. */
export const INFLATE_STEP = 4096

/** Inflate, counting every piece as it comes out and stopping the moment the
 *  budget runs out: a few kilobytes can inflate to gigabytes, so the size is
 *  never checked afterwards. Input is handed over only as output is read. */
async function inflate(bytes: Uint8Array, how: 'deflate' | 'deflate-raw', budget: Budget): Promise<string> {
  let at = 0
  const source = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= bytes.length) { c.close(); return }
      c.enqueue(bytes.slice(at, at + INFLATE_STEP))
      at += INFLATE_STEP
    },
  }, { highWaterMark: 0 })
  const reader = source.pipeThrough(new DecompressionStream(how) as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const dec = new TextDecoder()
  let out = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return out + dec.decode()
      budget.take(value.length)
      out += dec.decode(value, { stream: true })
    }
  } catch (e) {
    void reader.cancel().catch(() => {})
    throw e instanceof ImportError ? e : new ImportError('damaged')
  }
}

const unpercent = (s: string): string => {
  try { return decodeURIComponent(s) } catch { throw new ImportError('damaged') }
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** The drawing inside a .drawio.png, from its text chunks. */
async function xmlInPng(b: Uint8Array, budget: Budget): Promise<string> {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const latin = (from: number, to: number): string => new TextDecoder('latin1').decode(b.subarray(from, to))
  for (let at = 8; at + 12 <= b.length;) {
    const size = view.getUint32(at)
    const type = latin(at + 4, at + 8)
    const from = at + 8
    const to = from + size
    if (to + 4 > b.length) break
    if (type === 'tEXt' || type === 'zTXt') {
      const nul = b.indexOf(0, from)
      const key = nul > from && nul < to ? latin(from, nul) : ''
      if (key === 'mxfile' || key === 'mxGraphModel') {
        // zTXt: the byte after the name is the compression method (0, zlib)
        const body = type === 'tEXt' ? latin(nul + 1, to) : await inflate(b.subarray(nul + 2, to), 'deflate', budget)
        return body.trimStart().startsWith('<') ? body : unpercent(body)
      }
    }
    at = to + 4
  }
  throw new ImportError('not-drawio')
}

/** A <diagram>'s body when it is not plain XML: base64 of raw deflate of
 *  percent-encoded XML. */
async function unpack(body: string, budget: Budget): Promise<string> {
  let bin: string
  try { bin = atob(body.replace(/\s+/g, '')) } catch { throw new ImportError('damaged') }
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return unpercent(await inflate(bytes, 'deflate-raw', budget))
}

// ───────────────────────────────────────────────────────────────── values

const HTML_NAMES: ReadonlyMap<string, string> = new Map([
  ['nbsp', ' '], ['ndash', '–'], ['mdash', '—'], ['hellip', '…'], ['bull', '•'], ['middot', '·'],
  ['rarr', '→'], ['larr', '←'], ['times', '×'], ['copy', '©'], ['reg', '®'], ['deg', '°'],
])
const BREAKS = new Set(['br', 'div', 'p', 'li', 'tr', 'hr', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote'])
const DROPPED = new Set(['script', 'style'])

/**
 * An HTML label as plain text. Tags are removed, block tags become line
 * breaks, and what is inside <script> or <style> goes. The result is TEXT: if
 * it still looks like markup after decoding (`&lt;img&gt;`), that is what the
 * label says, and svg.ts escapes it like any other label.
 */
export function plainText(html: string): string {
  // ASCII only, so every index still lines up with `html`. Made ONCE: per tag,
  // a label full of <script> tags would cost its length squared.
  const lower = html.replace(/[A-Z]/g, (c) => c.toLowerCase())
  let out = ''
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    out += html.slice(i, lt < 0 ? html.length : lt)
    if (lt < 0) break
    // a '<' that opens no tag is a character
    if (!/[a-zA-Z/!]/.test(html[lt + 1] ?? '')) { out += '<'; i = lt + 1; continue }
    const gt = html.indexOf('>', lt)
    if (gt < 0) break
    const tag = /^\/?([a-zA-Z0-9]*)/.exec(html.slice(lt + 1, Math.min(gt, lt + 24)))?.[1].toLowerCase() ?? ''
    i = gt + 1
    if (DROPPED.has(tag) && html[lt + 1] !== '/') {
      const end = lower.indexOf(`</${tag}`, i)
      if (end < 0) break
      i = end
      continue
    }
    if (BREAKS.has(tag) && out && !out.endsWith('\n')) out += '\n'
    else if (tag === 'br') out += '\n'
  }
  return unescapeXml(out, HTML_NAMES).replace(/ /g, ' ').trim()
}

type Style = Map<string, string>

function styleOf(s: string): Style {
  const out: Style = new Map()
  s.slice(0, 20_000).split(';').forEach((part, i) => {
    const eq = part.indexOf('=')
    if (eq > 0) out.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim())
    // a bare first word names a base style: "ellipse;whiteSpace=wrap;…"
    else if (part.trim() && i === 0) out.set('', part.trim())
  })
  return out
}

/** A number from the file: finite and bounded, or undefined. */
function numOf(v: string | undefined, lo = -LIMIT, hi = LIMIT): number | undefined {
  if (v === undefined || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n)) * 100) / 100 : undefined
}

/** A fraction of a box. Finer than a coordinate: 0.01 of a wide shape is
 *  several pixels. */
function fracOf(v: string | undefined, lo: number, hi: number): number | undefined {
  if (v === undefined || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n)) * 1e6) / 1e6 : undefined
}

/** A colour as `#hex` or 'none'; undefined means the file's default. */
function colorOf(v: string | undefined): string | undefined {
  if (!v) return undefined
  // newer files write light-dark(#light,#dark); the canvas is light
  const c = (/^light-dark\(\s*([^,()]{1,20})\s*,/.exec(v)?.[1] ?? v).trim()
  if (c === 'none') return 'none'
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c) ? c : undefined
}

/** draw.io shape names and the kinds they become. The bare base styles
 *  ("ellipse;…") use the same names. */
const SHAPES: ReadonlyMap<string, string> = new Map([
  ['rectangle', 'rect'], ['label', 'rect'], ['ellipse', 'ellipse'], ['doubleEllipse', 'ellipse'],
  ['rhombus', 'diamond'], ['triangle', 'triangle'], ['hexagon', 'hexagon'], ['parallelogram', 'parallelogram'],
  ['cylinder', 'cylinder'], ['cylinder2', 'cylinder'], ['cylinder3', 'cylinder'], ['datastore', 'database'],
  ['trapezoid', 'trapezoid'], ['callout', 'callout'], ['singleArrow', 'blockarrow'], ['mxgraph.basic.star', 'star'],
  ['cloud', 'cloud'], ['note', 'note'], ['note2', 'note'], ['folder', 'package'], ['module', 'component'], ['component', 'component'],
  ['cube', 'node'], ['umlActor', 'actor'], ['endState', 'endstate'], ['display', 'display'], ['dataStorage', 'storeddata'],
  ['internalStorage', 'internal'], ['offPageConnector', 'offpage'],
  ['mxgraph.flowchart.multi-document', 'documents'], ['mxgraph.flowchart.off-page_reference', 'offpage'],
  ['mxgraph.flowchart.preparation', 'preparation'], ['mxgraph.flowchart.manual_operation', 'manualop'],
  ['mxgraph.flowchart.display', 'display'], ['mxgraph.flowchart.stored_data', 'storeddata'],
  ['mxgraph.flowchart.internal_storage', 'internal'],
  ['process', 'predefined'], ['process2', 'predefined'], ['document', 'document'], ['manualInput', 'manual'],
  ['delay', 'delay'], ['text', 'text'], ['swimlane', 'frame'], ['group', 'group'],
  ['mxgraph.flowchart.process', 'process'], ['mxgraph.flowchart.decision', 'decision'],
  ['mxgraph.flowchart.terminator', 'terminator'], ['mxgraph.flowchart.data', 'data'],
  ['mxgraph.flowchart.document', 'document'], ['mxgraph.flowchart.document2', 'document'],
  ['mxgraph.flowchart.predefined_process', 'predefined'], ['mxgraph.flowchart.manual_input', 'manual'],
  ['mxgraph.flowchart.delay', 'delay'], ['mxgraph.flowchart.database', 'database'],
  ['mxgraph.flowchart.on-page_reference', 'onpage'], ['mxgraph.flowchart.start_1', 'ellipse'],
  ['mxgraph.flowchart.start_2', 'ellipse'],
])

const TIPS: ReadonlyMap<string, Tip> = new Map<string, Tip>([
  ['none', 'none'], ['classic', 'arrow'], ['classicThin', 'arrow'], ['open', 'arrow'], ['openThin', 'arrow'],
  ['block', 'triangle'], ['blockThin', 'triangle'], ['oval', 'dot'], ['diamond', 'diamond'], ['diamondThin', 'diamond'],
  ['dash', 'bar'], ['ERone', 'bar'],
])

const SIDE_AT: ReadonlyMap<string, Side> = new Map<string, Side>([['0.5,0', 'top'], ['1,0.5', 'right'], ['0.5,1', 'bottom'], ['0,0.5', 'left']])

// ────────────────────────────────────────────────────────────────── cells

interface Cell {
  id: string
  parent: string
  type: 'vertex' | 'edge' | 'none'
  value: string
  style: Style
  source?: string
  target?: string
  visible: boolean
  geo?: XmlNode
}

const child = (n: XmlNode | undefined, tag: string, as?: string): XmlNode | undefined =>
  n?.kids.find((k) => k.tag === tag && (as === undefined || k.attrs.get('as') === as))

function cellsOf(root: XmlNode, lost: Losses): Cell[] {
  const out: Cell[] = []
  for (const n of root.kids) {
    // <object label id …custom…><mxCell/></object>: the wrapper holds the
    // label, the id and the shape's own data fields
    const wrapped = n.tag === 'object' || n.tag === 'UserObject'
    const c = wrapped ? child(n, 'mxCell') : n.tag === 'mxCell' ? n : undefined
    if (!c) continue
    const a = (k: string): string | undefined => c.attrs.get(k)
    if (wrapped) {
      if (n.attrs.has('link')) lost.add('link')
      if ([...n.attrs.keys()].some((k) => !['id', 'label', 'link', 'placeholders', 'tooltip'].includes(k))) lost.add('data')
    }
    out.push({
      id: (wrapped ? n.attrs.get('id') : undefined) ?? a('id') ?? '',
      parent: a('parent') ?? '',
      type: a('vertex') === '1' ? 'vertex' : a('edge') === '1' ? 'edge' : 'none',
      value: (wrapped ? n.attrs.get('label') : undefined) ?? a('value') ?? '',
      style: styleOf(a('style') ?? ''),
      source: a('source'), target: a('target'),
      visible: a('visible') !== '0',
      geo: child(c, 'mxGeometry'),
    })
  }
  return out
}

interface Placed { cell: Cell; ox: number; oy: number }
interface Pt { x: number; y: number }
interface Box extends Pt { w: number; h: number }

const bound = (v: number): number => Math.round(Math.min(LIMIT, Math.max(-LIMIT, v)) * 100) / 100
const pointOf = (n: XmlNode | undefined, ox: number, oy: number): Pt | undefined =>
  n ? { x: bound((numOf(n.attrs.get('x')) ?? 0) + ox), y: bound((numOf(n.attrs.get('y')) ?? 0) + oy) } : undefined

function pageFrom(model: XmlNode, name: string, mint: Mint, lost: Losses, room: { left: number }): { page: Page; items: number } {
  const root = child(model, 'root')
  if (!root) throw new ImportError('damaged')
  const cells = cellsOf(root, lost)
  room.left -= cells.length
  if (room.left < 0) throw new ImportError('too-big')

  const known = new Map<string, Cell>()
  for (const c of cells) if (c.id && !known.has(c.id)) known.set(c.id, c)
  const kids = new Map<string, Cell[]>()
  const tops: Cell[] = []
  for (const c of cells) {
    if (known.get(c.id) !== c || c.parent === c.id) { if (c.type !== 'none') lost.add('unreachable'); continue }
    if (!c.parent) { tops.push(c); continue }
    const list = kids.get(c.parent)
    if (list) list.push(c)
    else kids.set(c.parent, [c])
  }

  // draw.io paints depth first, a parent under its children, and a child's
  // place is measured from its parent. The walk gives both, and a loop of
  // parents is never reached by it.
  const order: Placed[] = []
  const boxes = new Map<string, Box>()
  const labels = new Map<string, Cell[]>()
  const seen = new Set<string>()
  const todo: Array<Placed & { hidden: boolean }> = [...tops].reverse().map((cell) => ({ cell, ox: 0, oy: 0, hidden: false }))
  while (todo.length) {
    const at = todo.pop()!
    const { cell } = at
    seen.add(cell.id)
    const hidden = at.hidden || !cell.visible
    const up = known.get(cell.parent)
    let { ox, oy } = at
    if (cell.type === 'vertex' && up?.type === 'edge') {
      // a label that rides a connector, not a shape
      if (!hidden) { const l = labels.get(up.id); if (l) l.push(cell); else labels.set(up.id, [cell]) }
    } else if (cell.type !== 'none') {
      if (hidden) lost.add('hidden')
      else order.push({ cell, ox: at.ox, oy: at.oy })
    }
    if (cell.type === 'vertex') {
      const g = cell.geo?.attrs
      let x = numOf(g?.get('x')) ?? 0
      let y = numOf(g?.get('y')) ?? 0
      const outer = boxes.get(cell.parent)
      if (g?.get('relative') === '1' && outer) {
        const off = pointOf(child(cell.geo, 'mxPoint', 'offset'), 0, 0)
        x = (fracOf(g.get('x'), -100, 100) ?? 0) * outer.w + (off?.x ?? 0)
        y = (fracOf(g.get('y'), -100, 100) ?? 0) * outer.h + (off?.y ?? 0)
      }
      ox = bound(ox + x)
      oy = bound(oy + y)
      boxes.set(cell.id, { x: ox, y: oy, w: Math.max(1, numOf(g?.get('width'), 0) ?? 1), h: Math.max(1, numOf(g?.get('height'), 0) ?? 1) })
    }
    const below = kids.get(cell.id) ?? []
    for (let i = below.length - 1; i >= 0; i--) todo.push({ cell: below[i], ox, oy, hidden })
  }
  for (const c of cells) if (known.get(c.id) === c && c.type !== 'none' && !seen.has(c.id)) lost.add('unreachable')

  const glued = new Set<string>()
  for (const { cell } of order) if (cell.type === 'edge') { if (cell.source) glued.add(cell.source); if (cell.target) glued.add(cell.target) }
  // a group draws nothing, so it becomes a shape only to hold a connector's end
  const kinds = new Map<string, string>()
  for (const { cell } of order) {
    if (cell.type !== 'vertex') continue
    const kind = hinted(kindFor(cell.style, lost), cell.style)
    if (kind !== 'group' || glued.has(cell.id)) kinds.set(cell.id, kind)
  }
  const ids = new Map<string, string>()
  for (const id of kinds.keys()) ids.set(id, mint('s'))

  const items: Item[] = []
  for (const { cell, ox, oy } of order) {
    if (cell.type === 'edge') items.push(edgeFrom(cell, ox, oy, mint('e'), ids, boxes, labels.get(cell.id) ?? [], lost))
    else if (kinds.has(cell.id)) items.push(shapeFrom(cell, kinds.get(cell.id)!, ids.get(cell.id)!, boxes.get(cell.id)!, lost))
  }
  const page: Page = { id: mint('p'), name: name.trim().slice(0, 120) || 'draw.io', shapes: items }
  const bg = colorOf(model.attrs.get('background'))
  if (bg && bg !== 'none') page.bg = bg
  return { page, items: items.length }
}

function kindFor(st: Style, lost: Losses): string {
  const named = st.get('shape') ?? st.get('') ?? ''
  if (st.has('image') || named === 'image' || named === 'icon') { lost.add('picture'); return 'rect' }
  const rounded = st.get('rounded') === '1'
  if (!named) return rounded ? 'round' : 'rect'
  const kind = SHAPES.get(named)
  if (!kind) { lost.add('shape', named); return 'rect' }
  if (kind === 'frame') lost.add('swimlane')
  if (kind === 'triangle' && st.get('direction') !== 'north') lost.add('direction')
  return kind === 'rect' && rounded ? 'round' : kind
}

/** The kind a file names in `bentoKind` (written by io/drawio-out.ts) when the
 *  shape is still the one that kind is written as; else the shape's own. A
 *  shape changed in draw.io is read as what it became. */
function hinted(kind: string, st: Style): string {
  const hint = st.get('bentoKind')
  return hint && Object.hasOwn(KINDS, hint) && Object.hasOwn(DRAWIO_KINDS, hint) && DRAWIO_KINDS[hint].back === kind ? hint : kind
}

function labelOf(cell: Cell, lost: Losses): string {
  let text = cell.value
  // before the scanner, with room for the markup that will come off
  if (text.length > MAX_LABEL * 10) { lost.add('label-long'); text = text.slice(0, MAX_LABEL * 10) }
  if (cell.style.get('html') === '1') {
    if (/<(?:b|i|u|s|font|span|strong|em|a|img|table|sub|sup|ul|ol)\b/i.test(text)) lost.add('label-format')
    if (/<img\b/i.test(text)) lost.add('picture')
    if (/<a\b/i.test(text)) lost.add('link')
    text = plainText(text)
  }
  if (text.length > MAX_LABEL) { lost.add('label-long'); text = text.slice(0, MAX_LABEL) }
  return text
}

/** The look both a shape and a connector take from a style. Writes a value
 *  only where it differs from what the kind already says. */
function dress(it: Item, st: Style, base: { stroke: string; sw: number; color: string; size: number }, lost: Losses): void {
  const put = (k: 'stroke' | 'color' | 'sw' | 'size', v: string | number, d: string | number): void => {
    if (v !== d) (it as Record<string, unknown>)[k] = v
  }
  const bare = it.kind === 'text' || it.kind === 'group'
  put('stroke', colorOf(st.get('strokeColor')) ?? (bare ? 'none' : '#000000'), base.stroke)
  put('sw', numOf(st.get('strokeWidth'), 0, 64) ?? (bare ? base.sw : 1), base.sw)
  put('color', colorOf(st.get('fontColor')) ?? '#000000', base.color)
  put('size', numOf(st.get('fontSize'), 4, 400) ?? 12, base.size)
  const face = numOf(st.get('fontStyle'), 0, 15) ?? 0
  if (face & 1) it.bold = true
  if (face & 14) lost.add('label-format')
  if (st.get('dashed') === '1') it.dash = (/^1 /.test(st.get('dashPattern') ?? '') ? 'dotted' : 'dashed') satisfies Dash
  const op = numOf(st.get('opacity'), 0, 100)
  if (op !== undefined && op < 100) it.opacity = op / 100
  if (st.has('link')) lost.add('link')
}

function shapeFrom(cell: Cell, kind: string, id: string, box: Box, lost: Losses): Shape {
  const st = cell.style
  const ghost = kind === 'group'
  const it: Shape = { id, kind: ghost ? 'group' : kind, x: box.x, y: box.y, w: box.w, h: box.h }
  const k = ghost ? KINDS.rect : kindOf(kind)
  const text = labelOf(cell, lost)
  if (text) it.text = text
  dress(it, st, k, lost)
  if (ghost) it.kind = 'rect' // an unpainted box
  const fill = colorOf(st.get('fillColor')) ?? (kind === 'text' || ghost || kind === 'frame' ? 'none' : '#FFFFFF')
  if (fill !== k.fill) it.fill = fill
  const align = st.get('align')
  if ((align === 'left' || align === 'center' || align === 'right') && align !== k.align) it.align = align
  const rot = numOf(st.get('rotation'), -3600, 3600)
  if (rot && rot % 360) it.rot = rot % 360
  const gradient = colorOf(st.get('gradientColor'))
  if (gradient && gradient !== 'none') lost.add('gradient')
  if (kind !== 'triangle' && st.has('direction') && st.get('direction') !== 'east') lost.add('direction')
  else if (st.get('flipH') === '1' || st.get('flipV') === '1') lost.add('direction')
  const va = st.get('verticalAlign')
  const placed = st.get('labelPosition') ?? 'center'
  const above = st.get('verticalLabelPosition') ?? 'middle'
  // an actor's words are under the figure, in draw.io as here
  const under = kind === 'actor' && placed === 'center' && above === 'bottom'
  if (text && kind !== 'frame' && kind !== 'text' && !under && ((va && va !== 'middle') || placed !== 'center' || above !== 'middle')) lost.add('label-place')
  return it
}

function tipOf(name: string, lost: Losses): Tip {
  const tip = TIPS.get(name)
  if (tip === undefined) { lost.add('tip', name); return 'arrow' }
  return tip
}

function edgeFrom(
  cell: Cell, ox: number, oy: number, id: string,
  ids: ReadonlyMap<string, string>, boxes: ReadonlyMap<string, Box>, labels: Cell[], lost: Losses,
): Edge {
  const st = cell.style
  const end = (ref: string | undefined, way: 'exit' | 'entry', as: string): End => {
    const free = pointOf(child(cell.geo, 'mxPoint', as), ox, oy)
    const box = ref ? boxes.get(ref) : undefined
    const el = ref ? ids.get(ref) : undefined
    if (!el || !box) {
      // it pointed at something that was not brought in (hidden, missing, or
      // another connector): the line keeps a loose end where that was
      if (ref) lost.add('end')
      return free ?? (box ? { x: bound(box.x + box.w / 2), y: bound(box.y + box.h / 2) } : { x: ox, y: oy })
    }
    const out: End = { el, x: bound(box.x + box.w / 2), y: bound(box.y + box.h / 2) }
    const u = fracOf(st.get(`${way}X`), 0, 1)
    const v = fracOf(st.get(`${way}Y`), 0, 1)
    if (u !== undefined && v !== undefined) {
      const side = SIDE_AT.get(`${u},${v}`)
      if (side) out.side = side
      else out.at = [u, v]
    }
    return out
  }
  const it: Edge = {
    id, kind: 'edge',
    from: end(cell.source, 'exit', 'sourcePoint'),
    to: end(cell.target, 'entry', 'targetPoint'),
  }
  const style = st.get('edgeStyle') ?? ''
  if (st.get('curved') === '1') it.route = 'curve'
  else if (!style || style === 'none') it.route = 'straight' // elbow is the default

  const pts: number[] = []
  for (const p of child(cell.geo, 'Array', 'points')?.kids ?? []) {
    if (p.tag !== 'mxPoint') continue
    if (pts.length >= MAX_POINTS * 2) { lost.add('points'); break }
    const q = pointOf(p, ox, oy)!
    pts.push(q.x, q.y)
  }
  if (pts.length) it.pts = pts

  const start = tipOf(st.get('startArrow') ?? 'none', lost)
  const tip = tipOf(st.get('endArrow') ?? 'classic', lost)
  if (start !== 'none') it.start = start
  if (tip !== 'arrow') it.end = tip
  dress(it, st, EDGE, lost)

  // A connector's words are its own value and any labels riding on it. They
  // are ONE label here, so nothing written on it is lost; only places are.
  const words: string[] = []
  const own = labelOf(cell, lost)
  if (own) {
    words.push(own)
    // an edge's own label is placed along it by the geometry's x, -1 to 1
    const at = cell.geo?.attrs.get('relative') === '1' ? fracOf(cell.geo.attrs.get('x'), -1, 1) ?? 0 : 0
    if (at) it.labelAt = Math.round(((at + 1) / 2) * 1000) / 1000
  }
  for (const l of labels) {
    const text = labelOf(l, lost)
    if (!text) continue
    if (words.length) lost.add('label-place')
    else {
      const at = fracOf(l.geo?.attrs.get('x'), -1, 1) ?? 0
      if (at) it.labelAt = Math.round(((at + 1) / 2) * 1000) / 1000
    }
    words.push(text)
  }
  if (words.length) it.text = words.join('\n').slice(0, MAX_LABEL)
  return it
}

// ─────────────────────────────────────────────────────────────────── read

/** Read a draw.io file. Throws ImportError and returns nothing if it cannot. */
export async function readDrawio(bytes: Uint8Array, mint: Mint = uid): Promise<Imported> {
  if (bytes.length > MAX_FILE) throw new ImportError('too-big')
  try {
    return await read(bytes, mint)
  } catch (e) {
    if (e instanceof XmlError) throw new ImportError('damaged', e.message)
    throw e
  }
}

async function read(bytes: Uint8Array, mint: Mint): Promise<Imported> {
  const budget = new Budget()
  let src = PNG.every((b, i) => bytes[i] === b) ? await xmlInPng(bytes, budget) : new TextDecoder().decode(bytes)
  if (!src.trimStart().startsWith('<')) throw new ImportError('not-drawio')
  // an .drawio.svg carries the whole file in its root's `content`; the rest of
  // the picture is never read
  let first = rootTag(src)
  if (first.tag === 'svg' || first.tag === 'svg:svg') {
    src = first.attrs.get('content') ?? ''
    if (!src.trimStart().startsWith('<')) throw new ImportError('not-drawio')
    first = rootTag(src)
  }
  if (first.tag !== 'mxfile' && first.tag !== 'mxGraphModel') throw new ImportError('not-drawio')

  const root = parseXml(src)
  const lost = new Losses()
  const room = { left: MAX_CELLS }
  const pages: Page[] = []
  let items = 0
  const take = (model: XmlNode, name: string): void => {
    const got = pageFrom(model, name, mint, lost, room)
    pages.push(got.page)
    items += got.items
  }
  if (root.tag === 'mxGraphModel') take(root, '')
  else {
    const diagrams = root.kids.filter((k) => k.tag === 'diagram')
    if (diagrams.length > MAX_PAGES) throw new ImportError('too-big')
    for (const d of diagrams) {
      const name = d.attrs.get('name') ?? ''
      const plain = child(d, 'mxGraphModel')
      if (plain) { take(plain, name); continue }
      if (!d.text.trim()) continue // an empty page
      const model = parseXml(await unpack(d.text, budget))
      if (model.tag !== 'mxGraphModel') throw new ImportError('damaged')
      take(model, name)
    }
  }
  if (!items) throw new ImportError('empty')
  return { pages, items, lost: lost.list() }
}
