// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read a Visio .vsdx file: bytes in, bento/draw pages out, and a list of what
// could not be carried.
//
// A .vsdx is a ZIP of XML parts (OPC). Visio writes it, and so do Lucidchart,
// draw.io and most diagram tools when asked for "Visio". This reads its
// foreground pages: each shape's box, turn, kind (from the name of the master
// it was dropped from), text and plain colours, and each connector's two ends
// with what they are glued to.
//
// THE FILE IS UNTRUSTED, AND ONLY DATA COMES OUT OF IT. The rules are the
// draw.io reader's (docs/DECISIONS.md, "how an imported drawing is read"):
//
//   - Nothing is fetched, run or extracted. Part names are looked up, never
//     written anywhere (io/zip.ts). Pictures, macros, links and data fields
//     are left behind and reported.
//   - Text is plain: a shape's own characters, with fields left out.
//   - Every item is built FROM EMPTY. A value reaches it only as a known kind,
//     a checked colour, a finite bounded number, or a label; ids are ours.
//   - Sizes are bounded: entries, each part, everything inflated, pages,
//     shapes, nesting. Past a limit the import is refused whole.
//
// Units: Visio measures in inches with y going UP from the page's bottom
// edge, and turns counter-clockwise in radians. A drawing here is pixels
// (96 to the inch) with y going down, turned clockwise in degrees.
//
// No DOM: scripts/test-draw-vsdx.ts runs this code under node.

import { EDGE, kindOf } from '../kinds.ts'
import { LIMIT, uid, type Dash, type Edge, type End, type Item, type Page, type Shape, type Side, type Tip } from '../model.ts'
import { parseXml, XmlError, XmlTooBig, type XmlNode } from './xml.ts'
import { isZip, zipEntries, zipRead, ZipBudget, ZipError, type ZipEntry } from './zip.ts'

export const MAX_FILE = 32 * 1024 * 1024
export const MAX_INFLATED = 64 * 1024 * 1024
/** Largest single part read: a page of 50,000 shapes is well under it. */
export const MAX_PART = 16 * 1024 * 1024
export const MAX_PAGES = 200
export const MAX_SHAPES = 50_000
export const MAX_MASTERS = 2000
export const MAX_LABEL = 20_000
/** How deep groups may sit inside groups. */
export const MAX_NESTING = 16
const PX = 96

/** Why a file was refused. Quotes nothing from the file. */
export class VsdxError extends Error {
  code: 'not-vsdx' | 'old-visio' | 'damaged' | 'too-big' | 'empty'
  constructor(code: VsdxError['code']) {
    super(code)
    this.code = code
  }
}

export type VsdxLostCode =
  | 'shape' | 'picture' | 'data' | 'link' | 'layer' | 'theme' | 'theme-color' | 'field' | 'group'
  | 'end' | 'background' | 'text-format' | 'label-long' | 'macro'

/** Something the drawing could not carry, how many times, and (for `shape`)
 *  the file's own names for it: text, only ever shown as text. */
export interface VsdxLost { code: VsdxLostCode; n: number; names: string[] }

export interface VsdxImported { pages: Page[]; items: number; lost: VsdxLost[] }

type Mint = (prefix: string) => string

class Losses {
  private by = new Map<VsdxLostCode, { n: number; names: Set<string> }>()
  add(code: VsdxLostCode, name?: string): void {
    let e = this.by.get(code)
    if (!e) this.by.set(code, (e = { n: 0, names: new Set() }))
    e.n++
    if (name && e.names.size < 12) e.names.add(name.slice(0, 60))
  }
  list(): VsdxLost[] { return [...this.by].map(([code, e]) => ({ code, n: e.n, names: [...e.names] })) }
}

// ──────────────────────────────────────────────────────────────── kinds

/** Master names (NameU, lower case, without Visio's ".12" suffix) and the
 *  kinds they become. Visio's own stencils and what Lucid and others write. */
const MASTERS: ReadonlyMap<string, string> = new Map([
  ['rectangle', 'rect'], ['square', 'rect'], ['box', 'rect'], ['rounded rectangle', 'round'], ['rounded square', 'round'],
  ['ellipse', 'ellipse'], ['circle', 'ellipse'], ['oval', 'ellipse'],
  ['diamond', 'diamond'], ['triangle', 'triangle'], ['hexagon', 'hexagon'], ['parallelogram', 'parallelogram'],
  ['trapezoid', 'trapezoid'], ['5-point star', 'star'], ['star', 'star'], ['cylinder', 'cylinder'], ['can', 'cylinder'],
  ['cloud', 'cloud'], ['callout', 'callout'], ['speech bubble', 'callout'], ['arrow', 'blockarrow'], ['single arrow', 'blockarrow'],
  ['process', 'process'], ['decision', 'decision'], ['start/end', 'terminator'], ['terminator', 'terminator'],
  ['data', 'data'], ['document', 'document'], ['multiple documents', 'documents'], ['subprocess', 'predefined'],
  ['predefined process', 'predefined'], ['manual input', 'manual'], ['manual operation', 'manualop'],
  ['preparation', 'preparation'], ['delay', 'delay'], ['database', 'database'], ['stored data', 'storeddata'],
  ['internal storage', 'internal'], ['display', 'display'], ['on-page reference', 'onpage'], ['off-page reference', 'offpage'],
  ['note', 'note'], ['annotation', 'note'], ['text', 'text'], ['class', 'umlclass'], ['entity', 'entity'],
  ['package', 'package'], ['component', 'component'], ['node', 'node'], ['actor', 'actor'], ['use case', 'usecase'],
  ['final state', 'endstate'], ['server', 'server'], ['pc', 'computer'], ['computer', 'computer'], ['laptop', 'computer'],
  ['phone', 'phone'], ['router', 'netrouter'], ['firewall', 'firewall'], ['load balancer', 'balancer'], ['queue', 'queue'],
  ['container', 'frame'], ['swimlane', 'frame'],
])

const TIPS: ReadonlyMap<number, Tip> = new Map<number, Tip>([
  [0, 'none'], [4, 'triangle'], [5, 'triangle'], [13, 'triangle'], [14, 'triangle'], [15, 'triangle'], [16, 'triangle'], [17, 'triangle'],
  [10, 'dot'], [20, 'dot'], [21, 'dot'], [22, 'diamond'], [23, 'diamond'], [11, 'diamond'], [12, 'diamond'],
])

// ─────────────────────────────────────────────────────────── the sheet

/** A shape's cells and sections, with its master's beneath it. */
interface Sheet {
  node: XmlNode
  cells: Map<string, XmlNode>
  sections: Map<string, XmlNode>
  base?: Sheet
}

const kidsOf = (n: XmlNode | undefined, tag: string): XmlNode[] => n?.kids.filter((k) => k.tag === tag) ?? []
const kid = (n: XmlNode | undefined, tag: string): XmlNode | undefined => n?.kids.find((k) => k.tag === tag)

function sheetOf(node: XmlNode, base?: Sheet): Sheet {
  const cells = new Map<string, XmlNode>()
  const sections = new Map<string, XmlNode>()
  for (const k of node.kids) {
    const name = k.attrs.get('N')
    if (!name) continue
    if (k.tag === 'Cell' && !cells.has(name)) cells.set(name, k)
    // a section may come in parts (Geometry has one per path); keep the first
    else if (k.tag === 'Section' && !sections.has(name)) sections.set(name, k)
  }
  return { node, cells, sections, base }
}

/** A cell's value: the shape's own, else its master's. */
function cell(s: Sheet | undefined, name: string): string | undefined {
  for (let at = s, i = 0; at && i < 4; at = at.base, i++) {
    const c = at.cells.get(name)
    if (c) return c.attrs.get('V')
  }
  return undefined
}

function section(s: Sheet | undefined, name: string): XmlNode | undefined {
  for (let at = s, i = 0; at && i < 4; at = at.base, i++) {
    const c = at.sections.get(name)
    if (c) return c
  }
  return undefined
}

/** A cell in the first row of a section (Character, Paragraph). */
function rowCell(s: Sheet | undefined, sect: string, name: string): string | undefined {
  for (let at = s, i = 0; at && i < 4; at = at.base, i++) {
    const row = kid(at.sections.get(sect), 'Row')
    const c = kidsOf(row, 'Cell').find((x) => x.attrs.get('N') === name)
    if (c) return c.attrs.get('V')
  }
  return undefined
}

/** A number from the file: finite and bounded, or undefined. */
function numOf(v: string | undefined, lo = -LIMIT, hi = LIMIT): number | undefined {
  if (v === undefined || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined
}

const r2 = (v: number): number => { const x = Math.round(Math.min(LIMIT, Math.max(-LIMIT, v)) * 100) / 100; return x === 0 ? 0 : x }

/** A plain colour, or undefined. Visio also writes palette indexes and theme
 *  formulas; those are the caller's to report. */
const HEX = /^#[0-9a-fA-F]{6}$/
const colorOf = (v: string | undefined): string | undefined => (v && HEX.test(v.trim()) ? v.trim().toUpperCase() : undefined)

// ─────────────────────────────────────────────────────────────── geometry

interface Pt { x: number; y: number }
/** Where a shape's own coordinates land on the page: Visio's, in inches. */
interface Frame { at: (p: Pt) => Pt; angle: number }
const PAGE: Frame = { at: (p) => p, angle: 0 }

const turn = (p: Pt, a: number): Pt => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) })

/** A 2-D shape's box in its parent's coordinates, and the frame its children
 *  are placed in. */
function placeOf(s: Sheet, up: Frame): { cx: number; cy: number; w: number; h: number; angle: number; inner: Frame } {
  const w = numOf(cell(s, 'Width'), 0) ?? 0
  const h = numOf(cell(s, 'Height'), 0) ?? 0
  const pin = { x: numOf(cell(s, 'PinX')) ?? 0, y: numOf(cell(s, 'PinY')) ?? 0 }
  const loc = { x: numOf(cell(s, 'LocPinX')) ?? w / 2, y: numOf(cell(s, 'LocPinY')) ?? h / 2 }
  const a = numOf(cell(s, 'Angle'), -1e4, 1e4) ?? 0
  // the local point (x, y) is at pin + R(a)(p - loc) in the parent
  const local = (p: Pt): Pt => { const q = turn({ x: p.x - loc.x, y: p.y - loc.y }, a); return { x: pin.x + q.x, y: pin.y + q.y } }
  const c = up.at(local({ x: w / 2, y: h / 2 }))
  return { cx: c.x, cy: c.y, w, h, angle: up.angle + a, inner: { at: (p) => up.at(local(p)), angle: up.angle + a } }
}

// ─────────────────────────────────────────────────────────────── the file

interface Ctx {
  bytes: Uint8Array
  entries: Map<string, ZipEntry>
  budget: ZipBudget
  lost: Losses
  mint: Mint
  masters: Map<string, { name: string; part?: string; shapes?: Map<string, Sheet>; first?: Sheet }>
  shapes: number
}

/** A part as XML, or undefined when the file has no such part. */
async function part(ctx: Ctx, name: string): Promise<XmlNode | undefined> {
  const e = ctx.entries.get(name.toLowerCase())
  if (!e) return undefined
  const bytes = await zipRead(ctx.bytes, e, ctx.budget, MAX_PART)
  return parseXml(new TextDecoder().decode(bytes))
}

/** The relationship targets of a part, by id, as part names. */
async function relsOf(ctx: Ctx, dir: string, file: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const rels = await part(ctx, `${dir}/_rels/${file}.rels`)
  for (const r of kidsOf(rels, 'Relationship')) {
    const id = r.attrs.get('Id')
    const target = r.attrs.get('Target')
    if (!id || !target || out.has(id)) continue
    out.set(id, resolve(dir, target))
  }
  return out
}

/** A relationship target as a part name. Only a lookup key: `..` is applied
 *  as text, and a target outside the archive simply names nothing. */
function resolve(dir: string, target: string): string {
  const path = target.startsWith('/') ? target.slice(1).split('/') : [...dir.split('/'), ...target.split('/')]
  const out: string[] = []
  for (const seg of path) {
    if (seg === '..') out.pop()
    else if (seg && seg !== '.') out.push(seg)
  }
  return out.join('/')
}

const relId = (n: XmlNode | undefined): string | undefined => {
  const rel = kid(n, 'Rel')
  return rel?.attrs.get('r:id') ?? [...(rel?.attrs ?? [])].find(([k]) => k.endsWith(':id'))?.[1]
}

/** The master shape a page shape stands on: by `MasterShape` inside a master
 *  (a group's parts), else the master's first shape. */
async function masterSheet(ctx: Ctx, master: string | undefined, sub: string | undefined): Promise<Sheet | undefined> {
  if (!master) return undefined
  const m = ctx.masters.get(master)
  if (!m || !m.part) return undefined
  if (!m.shapes) {
    m.shapes = new Map()
    const doc = await part(ctx, m.part)
    const walk = (list: XmlNode | undefined, depth: number): void => {
      for (const s of kidsOf(list, 'Shape')) {
        const sh = sheetOf(s)
        const id = s.attrs.get('ID')
        if (id && !m.shapes!.has(id)) m.shapes!.set(id, sh)
        m.first ??= sh
        if (depth < MAX_NESTING) walk(kid(s, 'Shapes'), depth + 1)
      }
    }
    walk(kid(doc, 'Shapes'), 0)
  }
  return sub ? m.shapes.get(sub) : m.first
}

function masterName(ctx: Ctx, master: string | undefined): string {
  return (master && ctx.masters.get(master)?.name) || ''
}

// ───────────────────────────────────────────────────────────────── a page

async function pageFrom(ctx: Ctx, doc: XmlNode, name: string, pageH: number, scale: number): Promise<Page> {
  const items: Item[] = []
  const byId = new Map<string, Shape>()
  const sheets = new Map<string, Sheet>()
  const lines = new Map<string, Edge>()
  const k = PX / scale
  const toPx = (p: Pt): Pt => ({ x: r2(p.x * k), y: r2((pageH - p.y) * k) })

  const visit = async (list: XmlNode | undefined, up: Frame, parentMaster: string | undefined, depth: number): Promise<void> => {
    for (const node of kidsOf(list, 'Shape')) {
      if (++ctx.shapes > MAX_SHAPES) throw new VsdxError('too-big')
      const id = node.attrs.get('ID') ?? ''
      const masterId = node.attrs.get('Master') ?? parentMaster
      // a shape dropped from a master stands on the master's first shape; a
      // part of such a group, on the master's part it names
      const own = node.attrs.get('Master')
      const sub = node.attrs.get('MasterShape')
      const base = own ? await masterSheet(ctx, own, undefined) : sub && parentMaster ? await masterSheet(ctx, parentMaster, sub) : undefined
      const s = sheetOf(node, base)
      const type = node.attrs.get('Type') ?? 'Shape'
      if (type === 'Guide') continue
      const named = (masterName(ctx, node.attrs.get('Master')) || node.attrs.get('NameU') || node.attrs.get('Name') || '').replace(/\.\d+$/, '').trim()
      // the shape's own data and links: a master's empty fields are not the person's
      if (kidsOf(s.sections.get('Property'), 'Row').some((r) => kidsOf(r, 'Cell').some((c) => c.attrs.get('N') === 'Value' && (c.attrs.get('V') ?? '').trim()))) ctx.lost.add('data')
      if (s.sections.has('Hyperlink')) ctx.lost.add('link')
      if (cell(s, 'LayerMember')) ctx.lost.add('layer')
      const oneD = cell(s, 'BeginX') !== undefined && cell(s, 'EndX') !== undefined
      if (oneD) {
        const e = edgeFrom(ctx, s, up, named, toPx)
        items.push(e)
        if (id) lines.set(id, e)
        continue
      }
      const place = placeOf(s, up)
      // a group dropped from a master this app has a kind for (a stencil's
      // server, class or actor is a group of parts) is that one shape, with
      // its words, and a connector glued to it stays glued
      if (type === 'Group' && own && MASTERS.has(named.toLowerCase())) {
        const sh = shapeFrom(ctx, s, kindFor(ctx, s, named), place, textOf(ctx, s) || (await wordsIn(ctx, kid(node, 'Shapes'), masterId, depth + 1)), toPx, scale)
        items.push(sh)
        if (id) { byId.set(id, sh); sheets.set(id, s) }
        continue
      }
      if (type === 'Group') {
        ctx.lost.add('group')
        const text = textOf(ctx, s)
        if (text) { const t = shapeFrom(ctx, s, 'text', place, text, toPx, scale); items.push(t); if (id) { byId.set(id, t); sheets.set(id, s) } }
        if (depth >= MAX_NESTING) throw new VsdxError('too-big')
        await visit(kid(node, 'Shapes'), place.inner, masterId, depth + 1)
        continue
      }
      let kind: string
      if (type === 'Foreign') { ctx.lost.add('picture'); kind = 'rect' }
      else kind = kindFor(ctx, s, named)
      const sh = shapeFrom(ctx, s, kind, place, textOf(ctx, s), toPx, scale)
      items.push(sh)
      if (id) { byId.set(id, sh); sheets.set(id, s) }
    }
  }
  await visit(kid(doc, 'Shapes'), PAGE, undefined, 0)

  // glue: each Connect says one end of a connector holds on to a shape
  for (const c of kidsOf(kid(doc, 'Connects'), 'Connect')) {
    const e = lines.get(c.attrs.get('FromSheet') ?? '')
    const way = c.attrs.get('FromCell')
    if (!e || (way !== 'BeginX' && way !== 'EndX')) continue
    const to = c.attrs.get('ToSheet') ?? ''
    const target = byId.get(to)
    const k2 = way === 'BeginX' ? 'from' : 'to'
    if (!target) { ctx.lost.add('end'); continue }
    const end: End = { el: target.id, x: e[k2].x, y: e[k2].y }
    const pin = pinOf(sheets.get(to)!, c.attrs.get('ToCell') ?? '')
    if (pin) {
      const side = sideOf(pin)
      if (side) end.side = side
      else end.at = pin
    }
    e[k2] = end
  }
  return { id: ctx.mint('p'), name: name.trim().slice(0, 120) || 'Visio', shapes: items }
}

/** The words of a group's parts, one line each, for a group read as one
 *  shape. Counted against the shape and nesting limits like any other. */
async function wordsIn(ctx: Ctx, list: XmlNode | undefined, master: string | undefined, depth: number): Promise<string> {
  const out: string[] = []
  for (const node of kidsOf(list, 'Shape')) {
    if (++ctx.shapes > MAX_SHAPES) throw new VsdxError('too-big')
    const sub = node.attrs.get('MasterShape')
    const own = node.attrs.get('Master')
    const base = own ? await masterSheet(ctx, own, undefined) : sub && master ? await masterSheet(ctx, master, sub) : undefined
    const text = textOf(ctx, sheetOf(node, base))
    if (text) out.push(text)
    if (kid(node, 'Shapes')) {
      if (depth >= MAX_NESTING) throw new VsdxError('too-big')
      const more = await wordsIn(ctx, kid(node, 'Shapes'), own ?? master, depth + 1)
      if (more) out.push(more)
    }
  }
  return out.join('\n').slice(0, MAX_LABEL)
}

/** Where on a shape a connector holds: a connection point, as fractions of
 *  the box from its top left; or nothing, for "anywhere on the outline". */
function pinOf(s: Sheet, toCell: string): [number, number] | undefined {
  const m = /^Connections\.(?:X(\d{1,5})|([A-Za-z0-9_]{1,40})\.X)$/.exec(toCell)
  if (!m) return undefined
  const rows = kidsOf(section(s, 'Connection'), 'Row')
  const row = m[1] ? rows.find((r) => r.attrs.get('IX') === String(Number(m[1]) - 1)) ?? rows[Number(m[1]) - 1] : rows.find((r) => r.attrs.get('N') === m[2])
  const get = (n: string): number | undefined => numOf(kidsOf(row, 'Cell').find((x) => x.attrs.get('N') === n)?.attrs.get('V'))
  const w = numOf(cell(s, 'Width'), 0) ?? 0
  const h = numOf(cell(s, 'Height'), 0) ?? 0
  const x = get('X'), y = get('Y')
  if (x === undefined || y === undefined || !w || !h) return undefined
  const f = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1e6) / 1e6
  return [f(x / w), f(1 - y / h)]
}

const sideOf = ([u, v]: [number, number]): Side | undefined =>
  u === 0.5 && v === 0 ? 'top' : u === 1 && v === 0.5 ? 'right' : u === 0.5 && v === 1 ? 'bottom' : u === 0 && v === 0.5 ? 'left' : undefined

function kindFor(ctx: Ctx, s: Sheet, named: string): string {
  const key = named.toLowerCase()
  if (key) {
    const kind = MASTERS.get(key)
    if (kind) return kind === 'rect' && roundOf(s) ? 'round' : kind
  }
  // no master, or one this app does not have: what its outline is drawn with
  const geo = section(s, 'Geometry')
  const rows = kidsOf(geo, 'Row').map((r) => r.attrs.get('T'))
  if (rows.includes('Ellipse')) return 'ellipse'
  if (key && !/^(sheet|shape)$/.test(key)) ctx.lost.add('shape', named)
  // words with no outline: no geometry, or one drawn with neither fill nor line
  const flag = (n: string): boolean => kidsOf(geo, 'Cell').some((c) => c.attrs.get('N') === n && c.attrs.get('V') === '1')
  const sheet = !key || /^(sheet|shape)$/.test(key)
  if (sheet && (!geo || (flag('NoFill') && flag('NoLine'))) && textOf(ctx, s, true)) return 'text'
  return roundOf(s) ? 'round' : 'rect'
}

const roundOf = (s: Sheet): boolean => (numOf(cell(s, 'Rounding'), 0) ?? 0) > 0

/** A shape's text: its own characters, with fields (dates, page numbers,
 *  data) left out, and Visio's line and paragraph marks as line breaks. */
function textOf(ctx: Ctx, s: Sheet, quiet = false): string {
  const t = kid(s.node, 'Text') ?? (s.base ? kid(s.base.node, 'Text') : undefined)
  if (!t) return ''
  if (!quiet && kidsOf(t, 'fld').length) ctx.lost.add('field')
  let text = t.text.replace(/\r\n?|[\u2028\u2029\u000b]/g, '\n').replace(/[\u0000-\u0008\u000c\u000e-\u001f\ufffc]/g, '').trim()
  if (text.length > MAX_LABEL) { if (!quiet) ctx.lost.add('label-long'); text = text.slice(0, MAX_LABEL) }
  return text
}

/** The look a shape or a connector takes from its sheet: only plain colours,
 *  and only where the sheet says something. */
function dress(ctx: Ctx, it: Item, s: Sheet, def: { fill?: string; stroke: string; sw: number; color: string; size: number }): void {
  const o = it as Record<string, unknown>
  let themed = false
  const colour = (name: string): string | undefined => {
    const v = cell(s, name)
    const c = colorOf(v)
    if (v !== undefined && !c) themed = true
    return c
  }
  if (def.fill !== undefined) {
    const pattern = numOf(cell(s, 'FillPattern'), 0, 64)
    const fill = pattern === 0 ? 'none' : colour('FillForegnd')
    if (fill && fill !== def.fill) o.fill = fill
  }
  const line = numOf(cell(s, 'LinePattern'), 0, 64)
  const stroke = line === 0 ? 'none' : colour('LineColor')
  if (stroke && stroke !== def.stroke) o.stroke = stroke
  const weight = numOf(cell(s, 'LineWeight'), 0, 1)
  // line weights and type sizes are on paper: a drawing's scale leaves them be
  if (weight !== undefined) { const sw = r2(Math.min(64, weight * PX)); if (sw !== def.sw) o.sw = sw }
  if (line !== undefined && line >= 2) o.dash = (line === 3 ? 'dotted' : 'dashed') satisfies Dash
  const c = rowCell(s, 'Character', 'Color')
  const color = colorOf(c)
  if (c !== undefined && !color) themed = true
  if (color && color !== def.color) o.color = color
  const size = numOf(rowCell(s, 'Character', 'Size'), 0, 10)
  if (size) { const px = r2(Math.min(400, Math.max(4, size * PX))); if (px !== def.size) o.size = px }
  const style = numOf(rowCell(s, 'Character', 'Style'), 0, 255) ?? 0
  if (style & 1) o.bold = true
  if (style & 14) ctx.lost.add('text-format')
  if (themed) ctx.lost.add('theme-color')
}

function shapeFrom(ctx: Ctx, s: Sheet, kind: string, place: ReturnType<typeof placeOf>, text: string, toPx: (p: Pt) => Pt, scale: number): Shape {
  const k = kindOf(kind)
  const w = Math.max(1, r2((place.w * PX) / scale))
  const h = Math.max(1, r2((place.h * PX) / scale))
  const c = toPx({ x: place.cx, y: place.cy })
  const it: Shape = { id: ctx.mint('s'), kind, x: r2(c.x - w / 2), y: r2(c.y - h / 2), w, h }
  if (text) it.text = text
  // counter-clockwise radians, y up, to clockwise degrees, y down
  let rot = Math.round(((-place.angle * 180) / Math.PI) * 100) / 100
  rot = ((rot % 360) + 540) % 360 - 180
  if (rot && rot !== -180) it.rot = rot
  else if (rot === -180) it.rot = 180
  dress(ctx, it, s, { fill: k.fill, stroke: k.stroke, sw: k.sw, color: k.color, size: k.size })
  const align = numOf(rowCell(s, 'Paragraph', 'HorzAlign'), 0, 9)
  const a = align === 0 ? 'left' : align === 2 ? 'right' : align === 1 ? 'center' : undefined
  if (a && a !== k.align) it.align = a
  return it
}

function edgeFrom(ctx: Ctx, s: Sheet, up: Frame, named: string, toPx: (p: Pt) => Pt): Edge {
  const at = (x: string, y: string): End => {
    const p = toPx(up.at({ x: numOf(cell(s, x)) ?? 0, y: numOf(cell(s, y)) ?? 0 }))
    return { x: p.x, y: p.y }
  }
  const e: Edge = { id: ctx.mint('e'), kind: 'edge', from: at('BeginX', 'BeginY'), to: at('EndX', 'EndY') }
  const key = named.toLowerCase()
  const ext = numOf(cell(s, 'ConLineRouteExt'), 0, 9)
  if (ext === 2 || /curve/.test(key)) e.route = 'curve'
  else if (ext === 1 || !/connector/.test(key)) e.route = 'straight' // a drawn line; elbow is the default
  const tip = (v: string | undefined, d: Tip): Tip => {
    const n = numOf(v, 0, 255)
    if (n === undefined) return d
    return TIPS.get(Math.round(n)) ?? 'arrow'
  }
  const start = tip(cell(s, 'BeginArrow'), 'none')
  const end = tip(cell(s, 'EndArrow'), 'none')
  if (start !== 'none') e.start = start
  if (end !== 'arrow') e.end = end
  const text = textOf(ctx, s)
  if (text) e.text = text
  dress(ctx, e, s, EDGE)
  return e
}

// ─────────────────────────────────────────────────────────────────── read

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

/** Read a .vsdx file. Throws VsdxError and returns nothing if it cannot. */
export async function readVsdx(bytes: Uint8Array, mint: Mint = uid): Promise<VsdxImported> {
  if (bytes.length > MAX_FILE) throw new VsdxError('too-big')
  // a .vsd from Visio 2010 and before, or a protected .vsdx: both are OLE files
  if (OLE.every((b, i) => bytes[i] === b)) throw new VsdxError('old-visio')
  if (!isZip(bytes)) throw new VsdxError('not-vsdx')
  try {
    return await read(bytes, mint)
  } catch (e) {
    if (e instanceof VsdxError) throw e
    if (e instanceof ZipError) throw new VsdxError(e.code === 'too-big' ? 'too-big' : e.code === 'not-zip' ? 'not-vsdx' : 'damaged')
    // a part with more elements than the reader takes is large, not broken
    if (e instanceof XmlTooBig) throw new VsdxError('too-big')
    if (e instanceof XmlError) throw new VsdxError('damaged')
    throw e
  }
}

async function read(bytes: Uint8Array, mint: Mint): Promise<VsdxImported> {
  const entries = zipEntries(bytes)
  if (!entries.has('visio/document.xml') && !entries.has('visio/pages/pages.xml')) throw new VsdxError('not-vsdx')
  const ctx: Ctx = { bytes, entries, budget: new ZipBudget(MAX_INFLATED), lost: new Losses(), mint, masters: new Map(), shapes: 0 }
  const names = [...entries.keys()]
  if (names.some((n) => n.startsWith('visio/theme/'))) ctx.lost.add('theme')
  if (names.some((n) => n.endsWith('vbaproject.bin'))) ctx.lost.add('macro')

  const masters = await part(ctx, 'visio/masters/masters.xml')
  const mrels = masters ? await relsOf(ctx, 'visio/masters', 'masters.xml') : new Map<string, string>()
  const mlist = kidsOf(masters, 'Master')
  if (mlist.length > MAX_MASTERS) throw new VsdxError('too-big')
  for (const m of mlist) {
    const id = m.attrs.get('ID')
    if (!id || ctx.masters.has(id)) continue
    const rid = relId(m)
    ctx.masters.set(id, { name: m.attrs.get('NameU') ?? m.attrs.get('Name') ?? '', part: rid ? mrels.get(rid) : undefined })
  }

  const list = await part(ctx, 'visio/pages/pages.xml')
  const prels = list ? await relsOf(ctx, 'visio/pages', 'pages.xml') : new Map<string, string>()
  const wanted: Array<{ name: string; part: string; sheet?: Sheet }> = []
  for (const p of kidsOf(list, 'Page')) {
    if (p.attrs.get('Background') === '1') { ctx.lost.add('background'); continue }
    const rid = relId(p)
    const target = rid ? prels.get(rid) : undefined
    if (!target) continue
    const ps = kid(p, 'PageSheet')
    wanted.push({ name: p.attrs.get('Name') ?? p.attrs.get('NameU') ?? '', part: target, sheet: ps ? sheetOf(ps) : undefined })
  }
  // no page list: the pages by their part names, in order
  if (!list) {
    const parts = names.filter((n) => /^visio\/pages\/page\d{1,6}\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a.slice(12))![0]) - Number(/\d+/.exec(b.slice(12))![0]))
    parts.forEach((n, i) => wanted.push({ name: `Page ${i + 1}`, part: n }))
  }
  if (wanted.length > MAX_PAGES) throw new VsdxError('too-big')

  const pages: Page[] = []
  let items = 0
  for (const w of wanted) {
    const doc = await part(ctx, w.part)
    if (!doc) continue
    if (w.sheet?.sections.has('Layer')) ctx.lost.add('layer')
    const ds = numOf(cell(w.sheet, 'DrawingScale'), 1e-9, 1e9)
    const ps = numOf(cell(w.sheet, 'PageScale'), 1e-9, 1e9)
    const scale = ds && ps ? ds / ps : 1
    // PageHeight is in drawing units, as the shapes' pins are (a letter page
    // at 1:100 is 1,100 in high); only a missing one is the paper's 11 in
    const pageH = numOf(cell(w.sheet, 'PageHeight'), 0) ?? 11 * scale
    const page = await pageFrom(ctx, doc, w.name, pageH, scale)
    pages.push(page)
    items += page.shapes.length
  }
  if (!items) throw new VsdxError('empty')
  return { pages, items, lost: ctx.lost.list() }
}
