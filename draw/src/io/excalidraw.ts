// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read an Excalidraw drawing: JSON in, bento/draw items out, and a list of
// what could not be carried.
//
// Three shapes of input, all plain JSON:
//
//   - a .excalidraw file    {"type":"excalidraw", "elements":[…], "appState":{…}}
//                           becomes ONE NEW PAGE, added beside the open ones;
//   - the clipboard         {"type":"excalidraw/clipboard", "elements":[…]}
//                           (what excalidraw.com copies) becomes items on the
//                           OPEN page;
//   - a .excalidrawlib      {"type":"excalidrawlib", "libraryItems":[{elements}]}
//                           (or version 1's "library": [[…], …]) becomes one
//                           cluster of items per library item, on the open
//                           page, side by side.
//
// THE INPUT IS UNTRUSTED, AND ONLY DATA COMES OUT OF IT. The rules are the
// draw.io reader's (docs/DECISIONS.md, "how an imported drawing is read"):
//
//   - Nothing is fetched and nothing is run. Pictures, embedded pages and
//     links are left behind and reported, never followed or kept.
//   - Every item is built FROM EMPTY. A value reaches it only as a known kind,
//     a checked colour, a finite bounded number, or plain text; every id is
//     minted here. The file's own ids are only ever keys of a Map.
//   - Sizes are bounded, by count, never by time. Past a limit the import is
//     refused whole: half a drawing that looks complete is worse than none.
//   - Nothing here recurses into the input, so no nesting depth can hang it.
//
// No DOM: scripts/test-draw-excalidraw.ts runs this code under node.

import { EDGE, kindOf } from '../kinds.ts'
import { LIMIT, shapeBounds, uid, unionBox, type Box, type Edge, type End, type Item, type Page, type Shape, type Side, type Tip } from '../model.ts'
import { safeColor } from '../svg.ts'

export const MAX_FILE = 32 * 1024 * 1024
export const MAX_ELEMENTS = 50_000
export const MAX_LIBRARY = 2_000
export const MAX_POINTS = 500
export const MAX_LABEL = 20_000

/** Why an input was refused. Its message quotes nothing from the input. */
export class ExcalidrawError extends Error {
  code: 'not-excalidraw' | 'damaged' | 'too-big' | 'empty'
  constructor(code: ExcalidrawError['code']) {
    super(code)
    this.code = code
  }
}

export type LostCode =
  | 'shape' | 'picture' | 'ink' | 'embed' | 'link' | 'group' | 'font' | 'sketch' | 'hatch' | 'color'
  | 'tip' | 'tip-outline' | 'end' | 'points' | 'reroute' | 'closed' | 'label-place' | 'label-long' | 'bad'

/** Something the drawing could not carry, how many times, and (for `shape`,
 *  `tip` and `font`) the input's own names for it: text, only shown as text. */
export interface Lost { code: LostCode; n: number; names: string[] }

/** Losses a person need not stop for: the drawing is all there, drawn in this
 *  app's own font and lines. They are listed only beside something else. */
export const COSMETIC: ReadonlySet<LostCode> = new Set<LostCode>(['font', 'sketch', 'hatch'])

export interface ExcalidrawRead {
  /** what the input was */
  source: 'file' | 'clipboard' | 'library'
  /** a file: its one page, to add beside the open ones */
  pages: Page[]
  /** a clipboard or a library: clusters of items, each in its own coordinates,
   *  to be placed on the open page with placeRow */
  groups: Item[][]
  items: number
  lost: Lost[]
}

type Mint = (prefix: string) => string

class Losses {
  private by = new Map<LostCode, { n: number; names: Set<string> }>()
  add(code: LostCode, name?: string, n = 1): void {
    let e = this.by.get(code)
    if (!e) this.by.set(code, (e = { n: 0, names: new Set() }))
    e.n += n
    if (name && e.names.size < 12) e.names.add(name.slice(0, 60))
  }
  list(): Lost[] { return [...this.by].map(([code, e]) => ({ code, n: e.n, names: [...e.names] })) }
}

// ───────────────────────────────────────────────────────────────── values

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
/** A field the object itself holds: never one it inherits. */
const own = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined)
const str = (o: Obj, k: string): string | undefined => { const v = own(o, k); return typeof v === 'string' ? v : undefined }

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const r2 = (v: number): number => Math.round(v * 100) / 100
/** A coordinate: finite and bounded. Infinity (JSON's 1e999) is clamped to the
 *  limit like any huge number; anything not a number is `d`. */
const coord = (v: unknown, d = 0): number => (typeof v === 'number' && !Number.isNaN(v) ? r2(clamp(v, -LIMIT, LIMIT)) : d)
const numIn = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** A colour as `#hex` or 'none'. undefined means the default; a value that is
 *  there and is not a colour this reader takes is reported. Only hex and the
 *  'transparent' keyword pass, and then svg.ts's own check too. */
function colorOf(v: unknown, lost: Losses): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v === 'string') {
    const c = v.trim()
    if (c.toLowerCase() === 'transparent') return 'none'
    if (HEX.test(c) && safeColor(c, '') === c) return c
  }
  lost.add('color')
  return undefined
}

/** Excalidraw's arrowheads and the tips they become. */
const TIPS: ReadonlyMap<string, Tip> = new Map<string, Tip>([
  ['arrow', 'arrow'], ['triangle', 'triangle'], ['dot', 'dot'], ['circle', 'dot'], ['bar', 'bar'], ['diamond', 'diamond'],
])
const HOLLOW: ReadonlyMap<string, Tip> = new Map<string, Tip>([
  ['triangle_outline', 'triangle'], ['circle_outline', 'dot'], ['diamond_outline', 'diamond'],
])

/** Excalidraw's font numbers. Helvetica (2), Nunito (6), Liberation Sans (9)
 *  and Assistant (10) are plain sans faces, as this app's own is; the rest are
 *  reported. 4 was Assistant once, and is now a font of a host's own. */
const FONTS: ReadonlyMap<number, string> = new Map([
  [1, 'Virgil (hand-drawn)'], [3, 'Cascadia (code)'], [4, 'custom font'], [5, 'Excalifont (hand-drawn)'],
  [7, 'Lilita One'], [8, 'Comic Shanns'],
])
const PLAIN_FONTS = new Set([2, 6, 9, 10])

/** Degrees from radians, turned into [0, 360) and to two decimals; 0 if none. */
export function degrees(rad: unknown): number {
  if (typeof rad !== 'number' || !Number.isFinite(rad)) return 0
  const d = r2((((rad * 180) / Math.PI) % 360 + 360) % 360)
  return d >= 360 ? 0 : d
}

// ─────────────────────────────────────────────────────────────── elements

interface El {
  id: string
  type: string
  o: Obj
}

/** Which Excalidraw types become which kinds. */
const BOXES: ReadonlyMap<string, string> = new Map([
  ['rectangle', 'rect'], ['stickynote', 'sticky'], ['ellipse', 'ellipse'], ['diamond', 'diamond'], ['frame', 'frame'], ['magicframe', 'frame'],
])
const LINES = new Set(['arrow', 'line'])
const LEFT_OUT: ReadonlyMap<string, LostCode> = new Map<string, LostCode>([
  ['image', 'picture'], ['freedraw', 'ink'], ['embeddable', 'embed'], ['iframe', 'embed'],
])

/** The box of an element, with negative sizes made positive. */
function boxOf(o: Obj): Box {
  let x = coord(own(o, 'x')), y = coord(own(o, 'y'))
  let w = coord(own(o, 'width')), h = coord(own(o, 'height'))
  if (w < 0) { x = r2(clamp(x + w, -LIMIT, LIMIT)); w = -w }
  if (h < 0) { y = r2(clamp(y + h, -LIMIT, LIMIT)); h = -h }
  return { x, y, w: Math.max(1, Math.min(LIMIT, w)), h: Math.max(1, Math.min(LIMIT, h)) }
}

/** What every item takes from an element: line colour, width, dash,
 *  opacity, lock, and the reports of what it carries that cannot come. */
function dress(it: Item, o: Obj, base: { stroke: string; sw: number }, lost: Losses): void {
  const stroke = colorOf(own(o, 'strokeColor'), lost)
  if (stroke !== undefined && stroke !== base.stroke) it.stroke = stroke
  const sw = numIn(own(o, 'strokeWidth'), 0, 64)
  if (sw !== undefined && r2(sw) !== base.sw) it.sw = r2(sw)
  const dash = own(o, 'strokeStyle')
  if (dash === 'dashed' || dash === 'dotted') it.dash = dash
  const op = numIn(own(o, 'opacity'), 0, 100)
  if (op !== undefined && op < 100) it.opacity = r2(op / 100)
  if (own(o, 'locked') === true) it.locked = true
  if (own(o, 'link') !== undefined && own(o, 'link') !== null && own(o, 'link') !== '') lost.add('link')
  // Excalidraw's sloppiness: this app draws every line clean
  if (numIn(own(o, 'roughness'), 0, 10)) lost.add('sketch')
}

/** The words of a text element: its original text (before Excalidraw wrapped
 *  it to its box: this app wraps on its own), as plain text, bounded. */
function wordsOf(o: Obj, lost: Losses): string {
  let text = str(o, 'originalText') ?? str(o, 'text') ?? ''
  text = text.replace(/\r\n?/g, '\n')
  if (text.length > MAX_LABEL) { lost.add('label-long'); text = text.slice(0, MAX_LABEL) }
  return text
}

function fontOf(o: Obj, lost: Losses): void {
  const f = own(o, 'fontFamily')
  if (typeof f !== 'number' || PLAIN_FONTS.has(f)) return
  lost.add('font', FONTS.get(f) ?? `font ${Number.isFinite(f) ? f : '?'}`)
}

/** A label's look on the item it belongs to: size, colour and alignment. */
function labelLook(it: Item, o: Obj, base: { color: string; size: number; align?: string }, lost: Losses): void {
  const size = numIn(own(o, 'fontSize'), 4, 400)
  if (size !== undefined && r2(size) !== base.size) it.size = r2(size)
  const color = colorOf(own(o, 'strokeColor'), lost)
  if (color && color !== 'none' && color !== base.color) it.color = color
  const align = own(o, 'textAlign')
  if ((align === 'left' || align === 'center' || align === 'right') && align !== (base.align ?? 'center')) it.align = align
  fontOf(o, lost)
}

function shapeFrom(el: El, kind: string, id: string, label: El | undefined, lost: Losses): Shape {
  const { o } = el
  const b = boxOf(o)
  const k = kindOf(kind)
  const it: Shape = { id, kind, x: b.x, y: b.y, w: b.w, h: b.h }
  if (kind === 'frame') {
    const name = str(o, 'name')
    if (name) it.text = name.slice(0, 200)
  }
  dress(it, o, k, lost)
  const fill = kind === 'frame' ? undefined : colorOf(own(o, 'backgroundColor'), lost) ?? 'none'
  if (fill !== undefined && fill !== k.fill) it.fill = fill
  const style = own(o, 'fillStyle')
  if (fill && fill !== 'none' && (style === 'hachure' || style === 'cross-hatch' || style === 'zigzag')) lost.add('hatch')
  const rot = degrees(own(o, 'angle'))
  if (rot && kind !== 'frame') it.rot = rot
  if (label) {
    const text = wordsOf(label.o, lost)
    if (text) it.text = text
    labelLook(it, label.o, k, lost)
    const va = own(label.o, 'verticalAlign')
    if (va === 'top' || va === 'bottom') lost.add('label-place')
  }
  return it
}

/** Free text. The box grows by this app's text padding (4 px a side), and an
 *  unturned one by a tenth of its width on the side its lines run to, so a
 *  line measured in Excalidraw's font does not wrap in this one. */
function textFrom(el: El, id: string, lost: Losses): Shape | null {
  const { o } = el
  const text = wordsOf(o, lost)
  if (!text.trim()) return null
  const b = boxOf(o)
  const k = kindOf('text')
  const rot = degrees(own(o, 'angle'))
  const align = own(o, 'textAlign')
  const extra = rot ? 0 : Math.ceil(b.w / 10)
  const left = align === 'right' ? extra : align === 'center' ? extra / 2 : 0
  const it: Shape = {
    id, kind: 'text',
    x: r2(clamp(b.x - 4 - left, -LIMIT, LIMIT)), y: r2(clamp(b.y - 4, -LIMIT, LIMIT)),
    w: Math.min(LIMIT, r2(b.w + 8 + extra)), h: Math.min(LIMIT, r2(b.h + 8)), text,
  }
  labelLook(it, o, { color: k.color, size: k.size, align: k.align }, lost)
  const op = numIn(own(o, 'opacity'), 0, 100)
  if (op !== undefined && op < 100) it.opacity = r2(op / 100)
  if (own(o, 'locked') === true) it.locked = true
  if (own(o, 'link') !== undefined && own(o, 'link') !== null && own(o, 'link') !== '') lost.add('link')
  if (rot) it.rot = rot
  return it
}

function tipOf(v: unknown, fallback: Tip, lost: Losses): Tip {
  if (v === undefined) return fallback
  if (v === null) return 'none'
  const name = typeof v === 'string' ? v : '?'
  const tip = TIPS.get(name)
  if (tip) return tip
  const hollow = HOLLOW.get(name)
  if (hollow) { lost.add('tip-outline'); return hollow }
  lost.add('tip', name)
  return 'arrow'
}

/** The points of a line, in page coordinates, turned about the middle of
 *  their bounds as Excalidraw turns them. At most MAX_POINTS: past that, an
 *  even sample that keeps the first and the last. */
function pointsOf(o: Obj, lost: Losses): Array<[number, number]> | null {
  const raw = own(o, 'points')
  if (!Array.isArray(raw)) return null
  let list: unknown[] = raw
  if (raw.length > MAX_POINTS) {
    lost.add('points')
    list = []
    for (let i = 0; i < MAX_POINTS; i++) list.push(raw[Math.round((i * (raw.length - 1)) / (MAX_POINTS - 1))])
  }
  const x0 = coord(own(o, 'x')), y0 = coord(own(o, 'y'))
  const pts: Array<[number, number]> = []
  for (const p of list) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number' || Number.isNaN(p[0]) || Number.isNaN(p[1])) continue
    pts.push([clamp(x0 + clamp(p[0], -LIMIT, LIMIT), -LIMIT, LIMIT), clamp(y0 + clamp(p[1], -LIMIT, LIMIT), -LIMIT, LIMIT)])
  }
  if (pts.length < 2) return null
  const rad = own(o, 'angle')
  if (typeof rad === 'number' && Number.isFinite(rad) && rad % (2 * Math.PI)) {
    let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity
    for (const [x, y] of pts) { ax = Math.min(ax, x); ay = Math.min(ay, y); bx = Math.max(bx, x); by = Math.max(by, y) }
    const cx = (ax + bx) / 2, cy = (ay + by) / 2, c = Math.cos(rad), s = Math.sin(rad)
    for (const p of pts) {
      const dx = p[0] - cx, dy = p[1] - cy
      p[0] = clamp(cx + dx * c - dy * s, -LIMIT, LIMIT)
      p[1] = clamp(cy + dx * s + dy * c, -LIMIT, LIMIT)
    }
  }
  for (const p of pts) { p[0] = r2(p[0]); p[1] = r2(p[1]) }
  return pts
}

const SIDE_AT: ReadonlyArray<[number, number, Side]> = [[0.5, 0, 'top'], [1, 0.5, 'right'], [0.5, 1, 'bottom'], [0, 0.5, 'left']]

function edgeFrom(
  el: El, id: string, ids: ReadonlyMap<string, string>, label: El | undefined, lost: Losses,
): Edge | null {
  const { o } = el
  const pts = pointsOf(o, lost)
  if (!pts) { lost.add('bad'); return null }
  const elbow = own(o, 'elbowed') === true
  const end = (key: 'startBinding' | 'endBinding', at: [number, number]): End => {
    const free: End = { x: at[0], y: at[1] }
    const bind = own(o, key)
    if (!isObj(bind)) return free
    const ref = str(bind, 'elementId')
    const glue = ref ? ids.get(ref) : undefined
    if (!glue) { lost.add('end'); return free }
    const out: End = { el: glue, x: at[0], y: at[1] }
    // An elbow's end is pinned to a point of the box, and so is any end bound
    // 'inside' (it runs to that exact point). Any other end rides the outline
    // and the router finds where: Excalidraw since its 2025 binding rework
    // stores a fixedPoint on EVERY binding, and for an 'orbit' end (the
    // default) it is only the point the line aims at, often the middle of the
    // shape. Pinned there, a straight arrow would start inside its box.
    const fp = own(bind, 'fixedPoint')
    const pinned = elbow || own(bind, 'mode') === 'inside'
    if (pinned && Array.isArray(fp) && typeof fp[0] === 'number' && typeof fp[1] === 'number' && Number.isFinite(fp[0]) && Number.isFinite(fp[1])) {
      const u = Math.round(clamp(fp[0], 0, 1) * 1e4) / 1e4
      const v = Math.round(clamp(fp[1], 0, 1) * 1e4) / 1e4
      const side = SIDE_AT.find(([a, b]) => Math.abs(a - u) <= 0.02 && Math.abs(b - v) <= 0.02)
      if (side) out.side = side[2]
      else out.at = [u, v]
    }
    return out
  }
  const it: Edge = { id, kind: 'edge', from: end('startBinding', pts[0]), to: end('endBinding', pts[pts.length - 1]) }
  if (elbow) {
    // the elbow is derived here as there: the corners Excalidraw stored are
    // its own router's, so they are not kept as waypoints
    const fixed = own(o, 'fixedSegments')
    if (Array.isArray(fixed) && fixed.length) lost.add('reroute')
  } else {
    it.route = isObj(own(o, 'roundness')) ? 'curve' : 'straight'
    if (pts.length > 2) it.pts = pts.slice(1, -1).flat()
  }
  if (own(o, 'polygon') === true) lost.add('closed')
  const arrow = el.type === 'arrow'
  const start = tipOf(own(o, 'startArrowhead'), 'none', lost)
  const tip = tipOf(own(o, 'endArrowhead'), arrow ? 'arrow' : 'none', lost)
  if (start !== 'none') it.start = start
  if (tip !== 'arrow') it.end = tip
  dress(it, o, EDGE, lost)
  if (label) {
    const text = wordsOf(label.o, lost)
    if (text) it.text = text
    labelLook(it, label.o, { color: EDGE.color, size: EDGE.size }, lost)
    delete it.align
    // where along the line it sits: both apps measure it 0…1 along the path
    const along = numIn(own(label.o, 'labelPosition'), 0, 1)
    if (along !== undefined && r2(along) !== 0.5) it.labelAt = r2(along)
  }
  return it
}

/**
 * One list of elements as items. Bound text becomes its container's label,
 * arrows glue to what they were bound to, frames go to the back (a frame
 * never covers what it holds), and everything else keeps Excalidraw's order,
 * which is its z-order too.
 */
function itemsFrom(elements: unknown[], mint: Mint, lost: Losses): Item[] {
  const els: El[] = []
  const byId = new Map<string, El>()
  for (const o of elements) {
    if (!isObj(o)) { lost.add('bad'); continue }
    if (own(o, 'isDeleted') === true) continue
    const type = str(o, 'type')
    if (!type) { lost.add('bad'); continue }
    if (type === 'selection') continue
    const id = str(o, 'id') ?? ''
    const el: El = { id, type, o }
    els.push(el)
    if (id && !byId.has(id)) byId.set(id, el)
  }

  // bound text: the label of the box or line that holds it
  const labelOf = new Map<string, El>()
  const absorbed = new Set<El>()
  for (const el of els) {
    if (el.type !== 'text') continue
    const ref = str(el.o, 'containerId')
    const box = ref ? byId.get(ref) : undefined
    if (!box || (!BOXES.has(box.type) && !LINES.has(box.type)) || box.type === 'frame' || box.type === 'magicframe' || labelOf.has(box.id)) continue
    labelOf.set(box.id, el)
    absorbed.add(el)
  }

  // our ids, for what becomes a shape: the ends of lines are glued to these.
  // A text that is a label is met through its box.
  const ids = new Map<string, string>()
  const kinds = new Map<El, string>()
  for (const el of els) {
    if (absorbed.has(el) || LINES.has(el.type) || LEFT_OUT.has(el.type)) continue
    let kind = BOXES.get(el.type)
    if (el.type === 'text') kind = 'text'
    else if (kind === 'rect' && isObj(own(el.o, 'roundness'))) kind = 'round'
    else if (!kind) { lost.add('shape', el.type); kind = 'rect' }
    kinds.set(el, kind)
    if (el.id && byId.get(el.id) === el) ids.set(el.id, mint('s'))
  }
  for (const el of absorbed) {
    const box = byId.get(str(el.o, 'containerId')!)!
    const mine = ids.get(box.id)
    if (mine && el.id && byId.get(el.id) === el) ids.set(el.id, mine)
  }

  const groups = new Set<string>()
  const back: Item[] = []
  const front: Item[] = []
  for (const el of els) {
    const g = own(el.o, 'groupIds')
    if (Array.isArray(g)) for (const x of g) if (typeof x === 'string' && groups.size < 10_000) groups.add(x)
    const out = LEFT_OUT.get(el.type)
    if (out) { lost.add(out); continue }
    if (absorbed.has(el)) continue
    if (LINES.has(el.type)) {
      const e = edgeFrom(el, mint('e'), ids, labelOf.get(el.id), lost)
      if (e) front.push(e)
      continue
    }
    const kind = kinds.get(el)!
    const id = (el.id && byId.get(el.id) === el ? ids.get(el.id) : undefined) ?? mint('s')
    if (kind === 'text') {
      const t = textFrom(el, id, lost)
      if (t) front.push(t)
      continue
    }
    const s = shapeFrom(el, kind, id, labelOf.get(el.id), lost)
    if (kind === 'frame') back.push(s)
    else front.push(s)
  }
  if (groups.size) lost.add('group', undefined, groups.size)
  // an end glued to a text that came to nothing (blank) comes loose
  const made = new Set([...back, ...front].map((s) => s.id))
  for (const it of front) {
    if (it.kind !== 'edge') continue
    const e = it as Edge
    for (const k of ['from', 'to'] as const) if (e[k].el && !made.has(e[k].el!)) { e[k] = { x: e[k].x, y: e[k].y }; lost.add('end') }
  }
  return [...back, ...front]
}

// ─────────────────────────────────────────────────────────────── reading

function parse(text: string): Obj {
  if (text.length > MAX_FILE) throw new ExcalidrawError('too-big')
  const t = text.replace(/^\uFEFF/, '').trimStart()
  if (!t.startsWith('{')) throw new ExcalidrawError('not-excalidraw')
  let raw: unknown
  try { raw = JSON.parse(t) } catch { throw new ExcalidrawError(/"type"\s*:\s*"excalidraw/.test(t.slice(0, 4096)) ? 'damaged' : 'not-excalidraw') }
  if (!isObj(raw)) throw new ExcalidrawError('not-excalidraw')
  return raw
}

/** Whether a piece of text is worth handing to readExcalidrawText: a cheap
 *  look at its start, for the paste path. */
export const looksExcalidraw = (text: string): boolean =>
  /^\s*\{/.test(text) && /"type"\s*:\s*"excalidraw/.test(text.slice(0, 4096))

/** Read Excalidraw JSON. `name` names the page a file becomes. Throws
 *  ExcalidrawError and returns nothing if it cannot. */
export function readExcalidrawText(text: string, name = '', mint: Mint = uid): ExcalidrawRead {
  const raw = parse(text)
  const type = str(raw, 'type')
  const lost = new Losses()

  if (type === 'excalidrawlib') {
    const lib = own(raw, 'libraryItems') ?? own(raw, 'library')
    if (!Array.isArray(lib)) throw new ExcalidrawError('damaged')
    if (lib.length > MAX_LIBRARY) throw new ExcalidrawError('too-big')
    const lists: unknown[][] = []
    let count = 0
    for (const entry of lib) {
      // version 2: { elements: […] }; version 1: the list itself
      const els = Array.isArray(entry) ? entry : isObj(entry) ? own(entry, 'elements') : undefined
      if (!Array.isArray(els)) { lost.add('bad'); continue }
      count += els.length
      if (count > MAX_ELEMENTS) throw new ExcalidrawError('too-big')
      lists.push(els)
    }
    const groups = lists.map((els) => itemsFrom(els, mint, lost)).filter((g) => g.length)
    const items = groups.reduce((n, g) => n + g.length, 0)
    if (!items) throw new ExcalidrawError('empty')
    return { source: 'library', pages: [], groups, items, lost: lost.list() }
  }

  if (type !== 'excalidraw' && type !== 'excalidraw/clipboard') throw new ExcalidrawError('not-excalidraw')
  const els = own(raw, 'elements')
  if (!Array.isArray(els)) throw new ExcalidrawError('damaged')
  if (els.length > MAX_ELEMENTS) throw new ExcalidrawError('too-big')
  const shapes = itemsFrom(els, mint, lost)
  if (!shapes.length) throw new ExcalidrawError('empty')
  if (type === 'excalidraw/clipboard') return { source: 'clipboard', pages: [], groups: [shapes], items: shapes.length, lost: lost.list() }

  const page: Page = { id: mint('p'), name: name.replace(/\.(excalidraw|json)$/i, '').trim().slice(0, 120) || 'Excalidraw', shapes }
  const app = own(raw, 'appState')
  if (isObj(app)) {
    const bg = colorOf(own(app, 'viewBackgroundColor'), lost)
    if (bg && bg !== 'none' && !/^#f{3}(?:f{3})?(?:ff)?$/i.test(bg)) page.bg = bg
  }
  return { source: 'file', pages: [page], groups: [], items: shapes.length, lost: lost.list() }
}

/** Read an Excalidraw file's bytes (UTF-8 JSON). */
export function readExcalidraw(bytes: Uint8Array, name = '', mint: Mint = uid): ExcalidrawRead {
  if (bytes.length > MAX_FILE) throw new ExcalidrawError('too-big')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new ExcalidrawError('not-excalidraw') }
  return readExcalidrawText(text, name, mint)
}

// ─────────────────────────────────────────────────────────────── placing

/** The bounds of some items without routing them: shapes with their turn,
 *  lines by their ends and waypoints. */
export function roughBounds(items: readonly Item[]): Box | null {
  const boxes: Box[] = []
  for (const it of items) {
    if (it.kind !== 'edge') { boxes.push(shapeBounds(it as Shape)); continue }
    const e = it as Edge
    const xs = [e.from.x ?? 0, e.to.x ?? 0], ys = [e.from.y ?? 0, e.to.y ?? 0]
    for (let i = 0; i + 1 < (e.pts?.length ?? 0); i += 2) { xs.push(e.pts![i]); ys.push(e.pts![i + 1]) }
    const x = Math.min(...xs), y = Math.min(...ys)
    boxes.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y })
  }
  return unionBox(boxes)
}

/** Move items by (dx, dy): boxes, every end's point, every waypoint. */
export function shiftItems(items: readonly Item[], dx: number, dy: number): void {
  const m = (v: number, d: number): number => r2(clamp(v + d, -LIMIT, LIMIT))
  for (const it of items) {
    if (it.kind !== 'edge') { const s = it as Shape; s.x = m(s.x, dx); s.y = m(s.y, dy); continue }
    const e = it as Edge
    for (const k of ['from', 'to'] as const) e[k] = { ...e[k], x: m(e[k].x ?? 0, dx), y: m(e[k].y ?? 0, dy) }
    if (e.pts) e.pts = e.pts.map((v, i) => m(v, i % 2 ? dy : dx))
  }
}

/**
 * Clusters of items, side by side in one row centred on (cx, cy), `gap` apart,
 * each centred on the row's line. Returns them as one list, in order, and the
 * row's bounds. One cluster (a paste) is simply centred on the point.
 */
export function placeRow(groups: readonly Item[][], cx: number, cy: number, gap = 60): { items: Item[]; box: Box | null } {
  const sized = groups.map((g) => ({ g, b: roughBounds(g) ?? { x: 0, y: 0, w: 0, h: 0 } }))
  const width = sized.reduce((n, s) => n + s.b.w, 0) + gap * Math.max(0, sized.length - 1)
  let x = cx - width / 2
  const items: Item[] = []
  for (const { g, b } of sized) {
    shiftItems(g, r2(x - b.x), r2(cy - b.h / 2 - b.y))
    items.push(...g)
    x += b.w + gap
  }
  return { items, box: roughBounds(items) }
}
