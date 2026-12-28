// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Suggest layouts — a rule-based, offline "designer" for ONE slide.
//
// It reads what is on the slide (a title, a body, a picture, a big number, a
// quote …), proposes up to six arrangements of THAT content, and applies one
// as a single undo step. Everything here is pure and deterministic: no DOM, no
// network, no randomness. Text measurement is injected (`Measure`), so the
// editor passes the real renderer-backed measure and the node rig a stub.
//
// THE RULE THAT SHAPES EVERYTHING. Unlike model.ts applyLayout — which copies
// the layout's slot elements and pours the donor's content into them, so the
// title becomes `ltc-title` and leftovers are dropped — a suggestion MOVES THE
// SLIDE'S OWN ELEMENTS. builtinLayouts() is read only as a source of frames and
// slot typography. So:
//   - no element is added or removed, none changes id, order or content
//     (html, src, option, rows, link, fx, morphId, groupId …);
//   - slide.background never changes;
//   - only PATCH_KEYS are written (geometry and slot typography; colour and
//     shadow on the full-bleed arrangement only), and a theme or token link
//     (`themeRefs`) on a path that is written is cut with it.
// Ids staying put is what lets a duplicated slide MORPH into its new
// arrangement, and what keeps the selection alive across the change.
//
// No format change: a suggestion is ordinary property writes on existing keys.

import { builtinLayouts, layoutElementIds } from './model.ts'
import type { BentoDoc, ShadowSpec, Slide, SlideElement, TextElement } from './model.ts'

export type Kind =
  | 'title' | 'subtitle' | 'kicker' | 'body' | 'bullets' | 'stat' | 'quote'
  | 'attribution' | 'caption' | 'picture' | 'figure' | 'block'

export interface Rect { x: number; y: number; w: number; h: number }

export interface Item {
  kind: Kind
  /** the element ids this item moves (a block: every member, frame children included) */
  ids: string[]
  box: Rect
  /** free: placed into a frame; translate: moved as one, size kept; pinned: never moved */
  move: 'free' | 'translate' | 'pinned'
  /** visible characters (text), or the sum over a block's texts */
  chars: number
  /** top-level list items (or lines of a typed list) */
  items: number
  /** w/h of a picture; 0 = fill its frame (an empty picture placeholder) */
  aspect: number
}

export interface Census {
  /** what may move, in document order */
  items: Item[]
  /** what never moves: a hard obstacle */
  pinned: Item[]
  /** known-layout accent shapes (a rule, a bar) that an arrangement may re-place */
  chrome: string[]
}

/** The height each text needs at its own w / fontSize, in slide px. */
export type Measure = (els: TextElement[]) => number[]

export interface Arrangement {
  id: string
  /** English key; the UI translates it with t() at render time */
  name: string
  score: number
  patch: Record<string, Partial<SlideElement>>
}

/** The only keys a suggestion ever writes. */
export const PATCH_KEYS: readonly string[] = ['x', 'y', 'w', 'h', 'fontSize', 'align', 'valign', 'fit', 'color', 'shadow']

// The names, as literals so the i18n gates see them as live keys.
const NAMES = {
  'title-text': 'Title and text',
  columns: 'Columns',
  'image-left': 'Image left',
  'image-right': 'Image right',
  'full-bleed': 'Full-bleed image',
  'figure-caption': 'Figure and caption',
  'big-number': 'Big number',
  'centred-title': 'Centred title',
  quote: 'Quote',
} as const
type GenId = keyof typeof NAMES

// ---------------------------------------------------------------------------
// Reading text

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

/** The visible text of a text element's html: tags gone, lines kept. */
function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, e: string) => ENTITIES[e])
    .replace(/[\u200B\u00a0]/g, (c) => (c === '\u00a0' ? ' ' : ''))
}

// model.ts keeps its own copy private; this is the same test.
const textHasContent = (e: SlideElement): boolean =>
  e.type !== 'text' || !!e.html.replace(/<br\s*\/?>/gi, '').replace(/\u200B/g, '').trim()

/** Top-level list items: <li> at list depth one, else typed lines. */
function listItems(html: string): number {
  let depth = 0, n = 0
  for (const m of html.matchAll(/<(\/?)(ul|ol|li)\b/gi)) {
    const close = m[1] === '/', tag = m[2].toLowerCase()
    if (tag === 'li') { if (!close && depth <= 1) n++ }
    else depth = Math.max(0, depth + (close ? -1 : 1))
  }
  return n
}

/**
 * Does this text read right to left? Its first letter decides, as dir="auto"
 * (which the renderer sets on every text) does. An arrangement mirrors its slot
 * alignment for such text: a slot's 'left' is the START of the line, and an
 * explicit text-align would override dir="auto", leaving Arabic or Hebrew
 * ragged on the wrong side.
 */
function isRtl(html: string): boolean {
  const first = plainText(html).match(/\p{L}/u)?.[0]
  return !!first && /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(first)
}

const STAT = /^\s*[+\-−~≈]?[$€£¥]?\d[\d.,]*\s?(%|x|×|k|m|bn|K|M|B)?\s*$/
const QUOTE_OPEN = /^[“"«„‘]/
const DASH_OPEN = /^[—–]/

// ---------------------------------------------------------------------------
// Census

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h)
const boxOf = (e: SlideElement): Rect => ({ x: e.x, y: e.y, w: e.w, h: e.h })
function union(rs: Rect[]): Rect {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y))
  const r = Math.max(...rs.map((q) => q.x + q.w)), b = Math.max(...rs.map((q) => q.y + q.h))
  return { x, y, w: r - x, h: b - y }
}
function overlap(a: Rect, b: Rect): { w: number; h: number } {
  return {
    w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
    h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y),
  }
}

const isConnector = (e: SlideElement) =>
  e.type === 'shape' && (e.shape === 'line' || e.shape === 'path') && !!(e.from || e.to)

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

const ROLE_KIND: Record<string, Kind> = {
  title: 'title', subtitle: 'subtitle', kicker: 'kicker', body: 'body', quote: 'quote',
  attribution: 'attribution', caption: 'caption', card1: 'body', card2: 'body', card3: 'body',
}

/** What is on the slide: what may move, what may not, and the accent chrome. */
export function census(slide: Slide, doc: BentoDoc): Census {
  const W = doc.size.width, H = doc.size.height
  const els = slide.elements
  const byId = new Map(els.map((e) => [e.id, e]))
  const index = new Map(els.map((e, i) => [e.id, i]))
  const known = layoutElementIds(doc)

  // ignored entirely: hidden, connectors (derive re-routes them), backdrops
  const ignored = (e: SlideElement) => {
    if (e.hidden || isConnector(e)) return true
    const o = overlap(boxOf(e), { x: 0, y: 0, w: W, h: H })
    return o.w > 0 && o.h > 0 && o.w * o.h >= 0.9 * W * H
  }

  // units: a frame with everything inside it, and a groupId set, are one
  const parent = new Map<string, string>()
  const find = (id: string): string => {
    let r = id
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  const join = (a: string, b: string) => {
    const ra = find(a), rb = find(b)
    if (ra === rb) return
    // the earlier element is the root, so a unit is named the same every run
    if (index.get(ra)! < index.get(rb)!) parent.set(rb, ra)
    else parent.set(ra, rb)
  }
  for (const e of els) parent.set(e.id, e.id)
  const firstOfGroup = new Map<string, string>()
  for (const e of els) {
    if (e.parentId && byId.has(e.parentId) && e.parentId !== e.id) join(e.id, e.parentId)
    if (e.groupId) {
      const f = firstOfGroup.get(e.groupId)
      if (f) join(e.id, f)
      else firstOfGroup.set(e.groupId, e.id)
    }
  }
  const units = new Map<string, SlideElement[]>()
  for (const e of els) {
    const r = find(e.id)
    if (!units.has(r)) units.set(r, [])
    units.get(r)!.push(e)
  }

  const pinnedEl = (e: SlideElement) =>
    !!e.locked || !!e.component || Math.abs(e.rotation || 0) > 0.5 || !!e.showOnHover

  const items: Item[] = []
  const pinned: Item[] = []
  const chrome: string[] = []
  const texts: Array<{ item: Item; el: TextElement; plain: string }> = []
  const slideArea = W * H

  for (const [, members] of units) {
    const live = members.filter((e) => !ignored(e))
    if (!live.length) continue
    const ids = members.filter((e) => !isConnector(e)).map((e) => e.id)
    const box = union(live.map(boxOf))
    const lockedUnit = live.some(pinnedEl) || members.some((e) => e.locked)
    if (members.length > 1) {
      const chars = live.reduce((n, e) => n + (e.type === 'text' ? plainText(e.html).trim().length : 0), 0)
      const it: Item = { kind: 'block', ids, box, move: lockedUnit ? 'pinned' : 'translate', chars, items: 0, aspect: box.w / Math.max(1, box.h) }
      ;(lockedUnit ? pinned : items).push(it)
      continue
    }
    const e = live[0]
    const base = { ids: [e.id], box, chars: 0, items: 0, aspect: e.w / Math.max(1, e.h) }
    if (lockedUnit) {
      pinned.push({ ...base, kind: e.type === 'text' ? 'body' : 'block', move: 'pinned' })
      continue
    }
    switch (e.type) {
      case 'text': {
        const has = textHasContent(e)
        const role = e.role ?? ''
        if (!has && !e.placeholder) continue // an empty, unnamed box: nothing to arrange
        if (role === 'image' && !has) { items.push({ ...base, kind: 'picture', move: 'free', aspect: 0 }); break }
        const plain = has ? plainText(e.html).trim() : ''
        const named = Object.hasOwn(ROLE_KIND, role)
        const it: Item = { ...base, kind: named ? ROLE_KIND[role] : 'body', move: 'free', chars: plain.replace(/\s+/g, ' ').length, items: listItems(e.html) }
        if (!named) (it as Item & { guess?: true }).guess = true
        items.push(it)
        texts.push({ item: it, el: e, plain })
        break
      }
      case 'image':
      case 'embed':
        items.push({ ...base, kind: 'picture', move: 'free' })
        break
      case 'media':
        if (e.kind === 'audio') pinned.push({ ...base, kind: 'block', move: 'pinned' })
        else items.push({ ...base, kind: 'picture', move: 'free' })
        break
      case 'svg':
        if (area(box) >= 0.08 * slideArea) items.push({ ...base, kind: 'picture', move: 'free' })
        else pinned.push({ ...base, kind: 'block', move: 'pinned' })
        break
      case 'chart':
      case 'table':
      case 'code':
        items.push({ ...base, kind: 'figure', move: 'free' })
        break
      case 'shape':
        if (known.has(e.id) && !e.layout) chrome.push(e.id)
        else pinned.push({ ...base, kind: 'block', move: 'pinned' })
        break
    }
  }

  // ---- text heuristics, for texts without a role that names them
  const guessed = texts.filter((t) => (t.item as Item & { guess?: true }).guess)
  for (const t of texts) delete (t.item as Item & { guess?: true }).guess
  const lines = (t: { plain: string }) => t.plain.split('\n').map((l) => l.trim()).filter(Boolean).length
  for (const t of guessed) {
    const { plain, item, el } = t
    const flat = plain.replace(/\s+/g, ' ')
    if (flat.length <= 10 && STAT.test(flat)) item.kind = 'stat'
    else if (QUOTE_OPEN.test(flat) && flat.length > 20) item.kind = 'quote'
    else if (DASH_OPEN.test(flat) && flat.length <= 60) item.kind = 'attribution'
    else if (/<li\b/i.test(el.html)) item.kind = 'bullets'
    else if (lines(t) >= 3) { item.kind = 'bullets'; item.items = lines(t) }
  }
  const hasRoleTitle = texts.some((t) => t.item.kind === 'title')
  if (!hasRoleTitle) {
    const open = guessed.filter((t) => t.item.kind === 'body' && t.item.chars > 0 && t.item.chars <= 120 && !/<li\b/i.test(t.el.html))
    const top = open.filter((t) => t.el.y < 0.4 * H)
    // the SINGLE largest: a tie at the top is a row of equals, not a title
    const pickLargest = (ts: typeof open) => {
      const max = Math.max(...ts.map((t) => t.el.fontSize))
      const at = ts.filter((t) => t.el.fontSize === max)
      return at.length === 1 ? at[0] : undefined
    }
    let title = pickLargest(top)
    // no text up top: a lone, clearly larger line is still the title
    if (!title) {
      const big = pickLargest(open.filter((t) => t.item.chars <= 80))
      const others = texts.filter((t) => t !== big)
      if (big && big.el.fontSize >= 40 * Math.min(W / 1600, H / 900) && others.every((t) => t.el.fontSize < big.el.fontSize)) title = big
    }
    if (title) title.item.kind = 'title'
  }
  const anchors = items.filter((i) => i.kind === 'picture' || i.kind === 'figure')
  const med = median(texts.map((t) => t.el.fontSize))
  const titleItem = items.find((i) => i.kind === 'title')
  for (const t of guessed) {
    if (t.item.kind !== 'body') continue
    const b = t.item.box
    const under = anchors.some((a) => {
      const gap = b.y - (a.box.y + a.box.h)
      const o = overlap(a.box, b)
      return gap >= -4 && gap <= 40 && o.w > 0
    })
    if (t.item.chars <= 80 && under && t.el.fontSize <= med) { t.item.kind = 'caption'; continue }
    const letters = t.plain.replace(/[^\p{L}]/gu, '')
    if (titleItem && t.item.chars <= 30 && letters.length > 0 && letters === letters.toUpperCase() && letters !== letters.toLowerCase() &&
      b.y + b.h <= titleItem.box.y + titleItem.box.h / 2) t.item.kind = 'kicker'
  }
  // an attribution needs a quote to attribute; alone it is ordinary text
  if (!items.some((i) => i.kind === 'quote')) for (const i of items) if (i.kind === 'attribution') i.kind = 'body'

  return { items, pinned, chrome }
}

/** Is there anything a suggestion could arrange? Cheap: no measuring. */
export function canSuggest(slide: Slide, doc: BentoDoc): boolean {
  if (!slide || slide.hover?.type === 'reveal') return false
  const c = census(slide, doc)
  if (!c.items.length) return false
  return GENERATORS.some(([, g]) => g(new Planner(slide, doc, c, null)) !== null)
}

// ---------------------------------------------------------------------------
// Planning

type Patch = Record<string, Partial<SlideElement>>

/** Thrown by fit steps that cannot place everything: the generator yields nothing. */
class NoFit extends Error {}

/** Content bucketed by kind, in reading order (top to bottom, then left to right). */
interface Buckets {
  title: Item[]; subtitle: Item[]; kicker: Item[]; body: Item[]; bullets: Item[]; stat: Item[]; quote: Item[]
  attribution: Item[]; caption: Item[]; picture: Item[]; figure: Item[]; block: Item[]
}

const readingOrder = (a: Item, b: Item) => a.box.y - b.box.y || a.box.x - b.box.x
const leftToRight = (a: Item, b: Item) => a.box.x - b.box.x || a.box.y - b.box.y

/**
 * One arrangement in the making. A generator first checks the census's SHAPE
 * (which kinds, how many) and returns null when it does not apply; with
 * `measure` null that is all it does — canSuggest's cheap pass. Otherwise it
 * places every item; a placement that cannot fit throws NoFit.
 */
class Planner {
  readonly W: number
  readonly H: number
  /** typography scale against the 1600×900 the built-in layouts are drawn for */
  readonly s: number
  readonly b: Buckets
  readonly byId: Map<string, SlideElement>
  readonly patch: Patch = {}
  /** placed boxes, checked against each other; `free` skips the check (a full-bleed photo) */
  readonly placed: Array<{ r: Rect; free?: boolean }> = []
  minScale = 1
  narrowColumns = 0
  private frames: Map<string, SlideElement>
  private chromeUsed = false

  readonly slide: Slide
  readonly doc: BentoDoc
  readonly c: Census
  readonly measure: Measure | null

  constructor(slide: Slide, doc: BentoDoc, c: Census, measure: Measure | null) {
    this.slide = slide
    this.doc = doc
    this.c = c
    this.measure = measure
    this.W = doc.size.width
    this.H = doc.size.height
    this.s = Math.min(this.W / 1600, this.H / 900)
    this.byId = new Map(slide.elements.map((e) => [e.id, e]))
    const b: Buckets = { title: [], subtitle: [], kicker: [], body: [], bullets: [], stat: [], quote: [], attribution: [], caption: [], picture: [], figure: [], block: [] }
    for (const it of c.items) b[it.kind].push(it)
    for (const k of Object.keys(b) as Kind[]) b[k].sort(readingOrder)
    this.b = b
    this.frames = new Map()
    for (const ly of builtinLayouts(doc.size)) for (const e of ly.elements) this.frames.set(e.id, e)
  }

  get dry() { return this.measure === null }

  /** How many items of these kinds there are. */
  count(...kinds: Kind[]) { return kinds.reduce((n, k) => n + this.b[k].length, 0) }
  /** True when nothing outside these kinds is on the slide. */
  only(...kinds: Kind[]) { return this.c.items.every((i) => kinds.includes(i.kind)) }

  /** A built-in layout slot, scaled to this deck. */
  frame(id: string): Rect & { fontSize: number; align: TextElement['align']; valign: TextElement['valign'] } {
    const e = this.frames.get(id)
    if (!e) throw new NoFit(`no slot ${id}`)
    const t = e as TextElement
    return { x: e.x, y: e.y, w: e.w, h: e.h, fontSize: t.fontSize ?? 24, align: t.align ?? 'left', valign: t.valign ?? 'top' }
  }

  rect(fx: number, fy: number, fw: number, fh: number): Rect {
    return { x: fx * this.W, y: fy * this.H, w: fw * this.W, h: fh * this.H }
  }

  private set(id: string, p: Partial<SlideElement>) {
    this.patch[id] = { ...(this.patch[id] ?? {}), ...p } as Partial<SlideElement>
  }

  private obstacles(): Rect[] {
    const rs = this.c.pinned.map((p) => p.box)
    const moved = this.chromeUsed ? this.c.chrome[0] : undefined
    for (const id of this.c.chrome) if (id !== moved) rs.push(boxOf(this.byId.get(id)!))
    return rs
  }

  /** The lowest a box may grow to below `r`: the bottom margin, or the first obstacle under it. */
  growLimit(r: Rect): number {
    let limit = 0.95 * this.H
    for (const o of this.obstacles()) {
      const ov = overlap(o, { ...r, h: this.H })
      if (ov.w > 2 && o.y >= r.y + r.h - 2) limit = Math.min(limit, o.y)
    }
    for (const p of this.placed) {
      if (p.free) continue
      const ov = overlap(p.r, { ...r, h: this.H })
      if (ov.w > 2 && p.r.y >= r.y + r.h - 2) limit = Math.min(limit, p.r.y - 8 * this.s)
    }
    return Math.max(limit, r.y + r.h)
  }

  /**
   * Stack texts in a region, top to bottom, each at the region's width. The
   * region grows into free space below before any type shrinks; then all the
   * fonts step down together (×0.92) to the floor. Returns the boxes.
   */
  stack(
    items: Item[],
    region: Rect,
    o: {
      fonts: number[]; gap: number; align?: TextElement['align']; valign?: TextElement['valign']
      anchor?: 'top' | 'middle' | 'bottom'; fill?: boolean; floor?: number; grow?: boolean
      extra?: Partial<TextElement>
    },
  ): Rect[] {
    if (!items.length) return []
    if (this.dry) return items.map(() => region)
    const els = items.map((i) => this.byId.get(i.ids[0]) as TextElement)
    const bottom = o.grow === false ? region.y + region.h : this.growLimit(region)
    const floorK = o.floor ?? 0.75
    for (let k = 1; k >= floorK - 1e-9; k *= 0.92) {
      const fs = o.fonts.map((f) => Math.max(Math.min(f, 14), Math.round(f * k)))
      const hs = this.measure!(els.map((e, i) => ({ ...e, w: Math.round(region.w), fontSize: fs[i] })))
      const gaps = o.gap * (items.length - 1)
      const total = hs.reduce((a, b) => a + b, 0) + gaps
      if (total > bottom - region.y + 0.5) continue
      const room = Math.max(region.h, total)
      let y = o.anchor === 'bottom' ? region.y + room - total
        : o.anchor === 'middle' ? region.y + (room - total) / 2
        : region.y
      const out: Rect[] = []
      items.forEach((it, i) => {
        let h = hs[i]
        if (o.fill && i === items.length - 1) h = Math.max(h, region.y + room - y)
        const r = { x: region.x, y, w: region.w, h }
        this.placeText(it, r, fs[i], o.align ?? 'left', o.valign ?? 'top', o.extra)
        out.push(r)
        y += h + o.gap
      })
      this.minScale = Math.min(this.minScale, ...fs.map((f, i) => f / o.fonts[i]))
      return out
    }
    throw new NoFit('text does not fit')
  }

  private placeText(it: Item, r: Rect, fontSize: number, align: TextElement['align'], valign: TextElement['valign'], extra?: Partial<TextElement>) {
    const rr = roundRect(r)
    const el = this.byId.get(it.ids[0])
    if (el?.type === 'text' && isRtl(el.html)) align = align === 'left' ? 'right' : align === 'right' ? 'left' : align
    // white text belongs on the photo, not on a background of the text's own
    if (extra?.color && el?.type === 'text' && el.boxFill && el.boxFill !== 'transparent' && el.boxFill !== 'none') {
      const { color: _color, shadow: _shadow, ...rest } = extra
      extra = rest
    }
    this.set(it.ids[0], { ...rr, fontSize, align, valign, ...(extra ?? {}) } as Partial<SlideElement>)
    this.placed.push({ r: rr })
  }

  /**
   * A picture contained in a frame (its own proportions, centred); a chart
   * fills it. A table or code block is never NARROWED: neither is measured
   * here, and narrowing is exactly what makes a table's rows wrap taller than
   * its box or cuts a code line off. Each keeps its height (and code its
   * width), and must already fit the slot or the arrangement is not offered.
   */
  picture(it: Item, f: Rect, o: { fill?: boolean; fit?: 'cover'; free?: boolean } = {}): Rect {
    const el = this.byId.get(it.ids[0])!
    let r: Rect = { ...f }
    if (el.type === 'table' || el.type === 'code') {
      if (el.w > f.w + 0.5 || el.h > f.h + 0.5) throw new NoFit(`${el.type} does not fit its slot unchanged`)
      r = { x: f.x, y: f.y, w: el.type === 'table' ? f.w : el.w, h: el.h }
    } else if (!o.fill && it.kind === 'picture' && it.aspect > 0) {
      const a = it.aspect
      const w = Math.min(f.w, f.h * a), h = w / a
      r = { x: f.x + (f.w - w) / 2, y: f.y + (f.h - h) / 2, w, h }
    }
    const rr = roundRect(r)
    this.set(it.ids[0], { ...rr, ...(o.fit ? { fit: o.fit } : {}) } as Partial<SlideElement>)
    this.placed.push({ r: rr, free: o.free })
    return rr
  }

  /** Move a block as one (frame children with their frame), size kept. */
  translate(it: Item, x: number, y: number): Rect {
    const dx = Math.round(x - it.box.x), dy = Math.round(y - it.box.y)
    for (const id of it.ids) {
      const e = this.byId.get(id)!
      this.set(id, { x: e.x + dx, y: e.y + dy })
    }
    const r = { ...it.box, x: it.box.x + dx, y: it.box.y + dy }
    this.placed.push({ r })
    return r
  }

  /** The first accent shape moves into this slot (other chrome stays put, as an obstacle). */
  accent(r: Rect | null) {
    if (!r || !this.c.chrome.length || this.dry) return
    this.chromeUsed = true
    const rr = roundRect(r)
    this.set(this.c.chrome[0], rr)
    this.placed.push({ r: rr })
  }

  /** A rule under a title box, as thick as the accent shape is thin. */
  ruleUnder(title: Rect | undefined, gapAbove: number): Rect | null {
    if (!title || !this.c.chrome.length) return null
    const e = this.byId.get(this.c.chrome[0])!
    const thick = Math.max(2, Math.min(e.w, e.h, 8 * this.s))
    return { x: title.x, y: title.y + title.h + gapAbove, w: title.w, h: thick }
  }

  /** Everything in the box, nothing overlapping, nothing on what stays put. */
  check() {
    const W = this.W, H = this.H
    for (const p of this.placed) {
      const r = p.r
      if (r.x < -0.5 || r.y < -0.5 || r.x + r.w > W + 0.5 || r.y + r.h > H + 0.5) throw new NoFit('off the slide')
    }
    const solid = this.placed.filter((p) => !p.free)
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const o = overlap(solid[i].r, solid[j].r)
        if (o.w > 2 && o.h > 2) throw new NoFit('placed boxes overlap')
      }
    }
    for (const ob of this.obstacles()) {
      for (const p of solid) {
        const o = overlap(ob, p.r)
        if (o.w > 0 && o.h > 0 && o.w * o.h > 0.1 * Math.min(area(ob), area(p.r))) throw new NoFit('on a pinned element')
      }
    }
    // every free and translate item has a place
    for (const it of this.c.items) if (!this.patch[it.ids[0]] && it.ids.every((id) => !this.patch[id])) throw new NoFit('an item was left out')
  }
}

const roundRect = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })

/** Picture-ish: one picture or figure. */
const visual = (p: Planner) => [...p.b.picture, ...p.b.figure]

// ---- the generators. Each returns its base score, or null when it does not apply.

type Generator = (p: Planner) => number | null

/** Title and up to three texts stacked under it (Title + content). */
const titleText: Generator = (p) => {
  const stackable = [...p.b.subtitle, ...p.b.body, ...p.b.bullets, ...p.b.caption].sort(readingOrder)
  if (p.b.title.length !== 1 || stackable.length < 1 || stackable.length > 3) return null
  if (!p.only('title', 'subtitle', 'body', 'bullets', 'caption')) return null
  if (p.b.subtitle.length > 1) return null
  const parallelCols = columnsShape(p) !== null
  if (p.dry) return 0
  const t = p.frame('ltc-title'), body = p.frame('ltc-body')
  p.stack(p.b.title, t, { fonts: [t.fontSize], gap: 0, valign: t.valign, fill: true, grow: false })
  p.accent(p.c.chrome.length ? p.frame('ltc-rule') : null)
  p.stack(stackable, body, { fonts: stackable.map(() => body.fontSize), gap: 24 * p.s, valign: 'top', fill: true })
  return parallelCols ? 60 : 88
}

/** 2–3 parallel items side by side; the kinds that may be columns. */
function columnsShape(p: Planner): { cols: Item[]; mode: 'text' | 'stat' | 'block' } | null {
  if (p.b.title.length > 1) return null
  if (!p.only('title', 'body', 'bullets', 'stat', 'block')) return null
  const texts = [...p.b.body, ...p.b.bullets]
  const groups: Array<[Item[], 'text' | 'stat' | 'block']> = [[texts, 'text'], [p.b.stat, 'stat'], [p.b.block, 'block']]
  const used = groups.filter(([g]) => g.length)
  if (used.length !== 1) return null
  const [cols, mode] = used[0]
  if (cols.length < 2 || cols.length > 3) return null
  if (mode !== 'block') {
    const cs = cols.map((c) => c.chars + 10)
    if (Math.max(...cs) / Math.min(...cs) > 3) return null
  }
  return { cols: [...cols].sort(leftToRight), mode }
}

const columns: Generator = (p) => {
  const shape = columnsShape(p)
  if (!shape) return null
  if (p.dry) return 0
  const { cols, mode } = shape
  const n = cols.length
  const three = n === 3
  const t = p.frame(three ? 'l3c-title' : 'l2c-title')
  if (p.b.title.length) p.stack(p.b.title, t, { fonts: [t.fontSize], gap: 0, valign: t.valign, fill: true, grow: false })
  p.accent(p.c.chrome.length ? p.frame('l2c-rule') : null)
  // outer column regions (a card's backdrop), and the text frames inside them
  const outer = three ? ['l3c-bg1', 'l3c-bg2', 'l3c-bg3'].map((id) => p.frame(id)) : ['l2c-left', 'l2c-right'].map((id) => p.frame(id))
  const inner = three ? ['l3c-card1', 'l3c-card2', 'l3c-card3'].map((id) => p.frame(id)) : outer
  // no title: the columns rise to where the title was
  const lift = p.b.title.length ? 0 : outer[0].y - t.y
  const up = (r: Rect): Rect => ({ ...r, y: r.y - lift, h: r.h + lift })
  if (mode === 'block') {
    cols.forEach((it, i) => {
      const o = up(outer[i])
      if (it.box.w > o.w + 0.5 || it.box.h > p.growLimit(o) - o.y + 0.5) throw new NoFit('block wider than its column')
      p.translate(it, o.x + (o.w - it.box.w) / 2, o.y)
    })
  } else {
    const slot = inner[0]
    const font = mode === 'stat' ? Math.round(88 * p.s) : slot.fontSize
    const align = mode === 'stat' ? 'center' : slot.align
    // fit all columns at ONE size, so parallel content reads as parallel
    const k = fitTogether(p, cols, inner.map(up), font, mode === 'stat' ? 0.5 : 0.75)
    cols.forEach((it, i) => {
      p.stack([it], up(inner[i]), { fonts: [k], gap: 0, align, valign: mode === 'stat' ? 'middle' : 'top', fill: true, floor: k / font - 1e-6 })
    })
    p.minScale = Math.min(p.minScale, k / font)
    for (const r of inner) if (r.w / k < 9) p.narrowColumns++
  }
  return 90
}

/** The largest font, stepping ×0.92 from `font`, at which every text fits its own region. */
function fitTogether(p: Planner, items: Item[], regions: Rect[], font: number, floorK: number): number {
  const els = items.map((i) => p.byId.get(i.ids[0]) as TextElement)
  const limits = regions.map((r) => p.growLimit(r) - r.y + 0.5)
  for (let k = 1; k >= floorK - 1e-9; k *= 0.92) {
    const f = Math.max(Math.min(font, 14), Math.round(font * k))
    const hs = p.measure!(els.map((e, i) => ({ ...e, w: Math.round(regions[i].w), fontSize: f })))
    if (hs.every((h, i) => h <= limits[i])) return f
  }
  throw new NoFit('columns do not fit')
}

/** One picture or figure beside a title and a text (Image left / Image right). */
const imageSide = (side: 'left' | 'right'): Generator => (p) => {
  const vis = visual(p)
  const texts = [...p.b.subtitle, ...p.b.body, ...p.b.bullets, ...p.b.caption]
  if (vis.length !== 1 || p.b.title.length > 1 || texts.length > 1) return null
  if (!p.only('title', 'subtitle', 'body', 'bullets', 'caption', 'picture', 'figure')) return null
  if (!p.b.title.length && !texts.length) return null
  if (p.dry) return 0
  const pre = side === 'left' ? 'lil' : 'lir'
  const img = p.frame(`${pre}-image`), t = p.frame(`${pre}-title`), body = p.frame(`${pre}-body`)
  p.picture(vis[0], img)
  let tr: Rect | undefined
  if (p.b.title.length) [tr] = p.stack(p.b.title, t, { fonts: [t.fontSize], gap: 0, valign: t.valign, fill: true, grow: false })
  const rule = p.ruleUnder(tr, Math.round((body.y - t.y - t.h) / 2 - 2 * p.s))
  p.accent(rule)
  const region = p.b.title.length ? body : { ...body, y: t.y, h: body.y + body.h - t.y }
  p.stack(texts, region, { fonts: [body.fontSize], gap: 0, valign: 'top', fill: true })
  const fig = p.b.figure.length > 0
  return side === 'left' ? (fig ? 80 : 85) : (fig ? 79 : 84)
}

/** A photo filling the slide, short white text over its lower left. */
const fullBleed: Generator = (p) => {
  const pic = p.b.picture
  const texts = [...p.b.title, ...p.b.subtitle, ...p.b.kicker, ...p.b.body, ...p.b.caption].sort(readingOrder)
  if (pic.length !== 1 || p.b.figure.length || texts.length < 1 || texts.length > 2) return null
  if (!p.only('title', 'subtitle', 'kicker', 'body', 'caption', 'picture')) return null
  if (p.b.title.length > 1 || texts.length - p.b.title.length > 1) return null
  const img = p.byId.get(pic[0].ids[0])!
  if (img.type !== 'image' || img.crop) return null
  if (texts.reduce((n, t) => n + t.chars, 0) > 160) return null
  // the photo must already sit BELOW the text: order is never changed
  const order = new Map(p.slide.elements.map((e, i) => [e.id, i]))
  const at = order.get(img.id)!
  if (texts.some((t) => order.get(t.ids[0])! < at)) return null
  if (p.c.chrome.length && order.get(p.c.chrome[0])! < at) return null
  if (p.dry) return 0
  p.picture(pic[0], { x: 0, y: 0, w: p.W, h: p.H }, { fill: true, fit: 'cover', free: true })
  const titleFont = Math.round(p.frame('ltc-title').fontSize * 1.3)
  const bodyFont = p.frame('ltc-body').fontSize
  const region = p.rect(0.075, 0.58, 0.85, 0.34)
  const shadow: ShadowSpec = { x: 0, y: 2, blur: 12, color: 'rgba(0,0,0,0.55)' }
  const boxes = p.stack(texts, region, {
    fonts: texts.map((t) => (t.kind === 'title' ? titleFont : bodyFont)), gap: 12 * p.s,
    valign: 'bottom', anchor: 'bottom', grow: false, extra: { color: '#FFFFFF', shadow },
  })
  if (boxes.length) p.accent({ x: region.x, y: boxes[0].y - 28 * p.s, w: 72 * p.s, h: 8 * p.s })
  return 75
}

/** A chart, table or code (or a picture) large, a caption under it — or a long text beside it. */
const figureCaption: Generator = (p) => {
  const vis = visual(p)
  const texts = [...p.b.caption, ...p.b.body, ...p.b.subtitle]
  if (vis.length !== 1 || p.b.title.length > 1 || texts.length > 1) return null
  if (!p.only('title', 'caption', 'body', 'subtitle', 'picture', 'figure')) return null
  if (p.dry) return 0
  const t = p.frame('ltc-title')
  if (p.b.title.length) p.stack(p.b.title, t, { fonts: [t.fontSize], gap: 0, valign: t.valign, fill: true, grow: false })
  p.accent(p.b.title.length ? p.frame('ltc-rule') : null)
  const top = p.b.title.length ? 0.23 : 0.075
  const h = p.b.title.length ? 0.58 : 0.73
  const text = texts[0]
  // a long text, or a list, goes beside: a caption is one short centred line,
  // and centring bullets under a picture makes them ragged on both sides
  if (text && (text.chars > 140 || text.items > 0)) {
    const f = p.rect(0.075, top, 0.505, h)
    p.picture(vis[0], f)
    p.stack([text], p.rect(0.61, top, 0.315, h), { fonts: [p.frame('ltc-body').fontSize], gap: 0, valign: 'top', fill: true, grow: false })
  } else {
    const f = p.picture(vis[0], p.rect(0.075, top, 0.85, h))
    const y = f.y + f.h + 16 * p.s
    if (text) p.stack([text], { x: 0.075 * p.W, y, w: 0.85 * p.W, h: 0.95 * p.H - y }, { fonts: [Math.round(0.024 * p.H)], gap: 0, align: 'center', valign: 'top', grow: false })
  }
  return p.b.figure.length ? 92 : 70
}

/** One number, huge, with its label under it. */
const bigNumber: Generator = (p) => {
  const labels = [...p.b.body, ...p.b.caption, ...p.b.subtitle, ...p.b.kicker]
  if (p.b.stat.length !== 1 || labels.length > 1 || p.b.title.length > 1) return null
  if (!p.only('stat', 'title', 'body', 'caption', 'subtitle', 'kicker')) return null
  if (p.dry) return 0
  if (p.b.title.length) {
    const t = p.frame('ltc-title')
    p.stack(p.b.title, t, { fonts: [t.fontSize], gap: 0, valign: t.valign, fill: true, grow: false })
    p.accent(p.frame('ltc-rule'))
  }
  const stat = p.rect(0.075, 0.24, 0.85, 0.34)
  p.stack(p.b.stat, stat, { fonts: [Math.round(0.24 * p.H)], gap: 0, align: 'center', valign: 'middle', fill: true, floor: 0.5, grow: false })
  if (labels.length) p.stack(labels, p.rect(0.075, 0.6, 0.85, 0.1), { fonts: [Math.round(0.032 * p.H)], gap: 0, align: 'center', valign: 'top', fill: true })
  return 95
}

/** A title (with its subtitle or kicker) centred on the slide. */
const centredTitle: Generator = (p) => {
  if (p.b.title.length !== 1 || !p.only('title', 'subtitle', 'kicker', 'body')) return null
  if (p.b.subtitle.length + p.b.body.length > 1 || p.b.kicker.length > 1) return null
  const sub = [...p.b.subtitle, ...p.b.body]
  if (p.b.body.length && p.b.body[0].chars > 100) return null
  if (p.dry) return 0
  const t = p.frame('lt-title'), st = p.frame('lt-sub'), k = p.frame('lsec-kicker')
  const w = t.w
  const x = (p.W - w) / 2
  const order = [...p.b.kicker, ...p.b.title, ...sub]
  const fonts = order.map((i) => (i.kind === 'kicker' ? k.fontSize : i.kind === 'title' ? t.fontSize : st.fontSize))
  const bar = p.c.chrome.length ? { w: 72 * p.s, h: 8 * p.s, gap: 20 * p.s } : null
  const region = { x, y: 0.08 * p.H + (bar ? bar.h + bar.gap : 0), w, h: 0.84 * p.H - (bar ? bar.h + bar.gap : 0) }
  const boxes = p.stack(order, region, { fonts, gap: 16 * p.s, align: 'center', valign: 'middle', anchor: 'middle', grow: false })
  if (bar && boxes.length) p.accent({ x: (p.W - bar.w) / 2, y: boxes[0].y - bar.gap - bar.h, w: bar.w, h: bar.h })
  return p.b.body.length ? 78 : 92
}

/** A quote with its attribution, a bar beside them. */
const quote: Generator = (p) => {
  if (p.b.quote.length !== 1 || !p.only('quote', 'attribution', 'title')) return null
  if (p.b.attribution.length + p.b.title.length > 1) return null
  if (p.dry) return 0
  const q = p.frame('lq-quote'), a = p.frame('lq-attr')
  const [qr] = p.stack(p.b.quote, q, { fonts: [q.fontSize], gap: 0, valign: q.valign, fill: true, grow: false })
  const attr = [...p.b.attribution, ...p.b.title]
  if (attr.length) p.stack(attr, a, { fonts: [a.fontSize], gap: 0, valign: a.valign, fill: true })
  const bar = p.frame('lq-bar')
  p.accent({ ...bar, y: qr.y, h: qr.h })
  return 95
}

const GENERATORS: Array<[GenId, Generator]> = [
  ['title-text', titleText],
  ['columns', columns],
  ['image-left', imageSide('left')],
  ['image-right', imageSide('right')],
  ['full-bleed', fullBleed],
  ['figure-caption', figureCaption],
  ['big-number', bigNumber],
  ['centred-title', centredTitle],
  ['quote', quote],
]

// ---------------------------------------------------------------------------
// The API

/** Drop what would not change, so a patch writes only real changes. */
function prune(slide: Slide, patch: Patch): { patch: Patch; moved: boolean } {
  const byId = new Map(slide.elements.map((e) => [e.id, e]))
  const out: Patch = {}
  let moved = false
  for (const id of Object.keys(patch)) {
    const el = byId.get(id) as unknown as Record<string, unknown> | undefined
    if (!el) continue
    const p = patch[id] as Record<string, unknown>
    const keep: Record<string, unknown> = {}
    for (const k of PATCH_KEYS) {
      if (!(k in p)) continue
      const v = p[k], cur = el[k]
      if (JSON.stringify(v) === JSON.stringify(cur)) continue
      keep[k] = v
      // "the same arrangement" tolerates 4px of geometry, not a different size of type
      if (['x', 'y', 'w', 'h'].includes(k) && typeof cur === 'number' && Math.abs((v as number) - cur) <= 4) continue
      moved = true
    }
    if (Object.keys(keep).length) out[id] = keep as Partial<SlideElement>
  }
  return { patch: out, moved }
}

/**
 * Up to `limit` arrangements of this slide's own content, best first. Every
 * one places EVERY movable item, fits every text without overflow (measured),
 * keeps everything on the slide and off what stays put, and changes something.
 */
export function suggestArrangements(slide: Slide, doc: BentoDoc, measure: Measure, limit = 6): Arrangement[] {
  if (!slide || slide.hover?.type === 'reveal') return []
  const c = census(slide, doc)
  if (!c.items.length) return []
  const out: Array<Arrangement & { rank: number }> = []
  GENERATORS.forEach(([id, gen], rank) => {
    const p = new Planner(slide, doc, c, measure)
    let base: number | null
    try {
      base = gen(p)
      if (base === null) return
      p.check()
    } catch (e) {
      if (e instanceof NoFit) return
      throw e
    }
    const { patch, moved } = prune(slide, p.patch)
    if (!moved) return
    const score = Math.round((base - 100 * (1 - p.minScale) - 20 * p.narrowColumns) * 10) / 10
    out.push({ id, name: NAMES[id], score, patch, rank })
  })
  out.sort((a, b) => b.score - a.score || a.rank - b.rank)
  return out.slice(0, limit).map(({ rank: _r, ...a }) => a)
}

/**
 * Write an arrangement into a slide, in place: whitelisted keys, existing
 * elements only. A written value is the arrangement's own, so any theme or
 * token link on that path (`themeRefs`, palette.ts) is cut in the same step —
 * otherwise the next palette or token edit would put the old value back (the
 * white text over a full-bleed photo turning dark again).
 */
export function applyArrangement(slide: Slide, a: Arrangement): void {
  for (const el of slide.elements) {
    const p = a.patch[el.id] as Record<string, unknown> | undefined
    if (!p) continue
    const rec = el as unknown as Record<string, unknown>
    for (const k of PATCH_KEYS) {
      if (!(k in p)) continue
      if ((k === 'fontSize' || k === 'align' || k === 'valign') && el.type !== 'text') continue
      if (k === 'fit' && el.type !== 'image') continue
      const v = p[k]
      if (JSON.stringify(rec[k]) === JSON.stringify(v)) continue
      rec[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v
      const refs = el.themeRefs
      if (refs && Object.keys(refs).some((path) => path === k || path.startsWith(`${k}.`))) {
        const kept = Object.fromEntries(Object.entries(refs).filter(([path]) => path !== k && !path.startsWith(`${k}.`)))
        if (Object.keys(kept).length) el.themeRefs = kept
        else delete el.themeRefs
      }
    }
  }
}

/** A copy of the slide with the arrangement applied — what the thumbnail draws. */
export function previewSlide(slide: Slide, a: Arrangement): Slide {
  const copy = JSON.parse(JSON.stringify(slide)) as Slide
  applyArrangement(copy, a)
  return copy
}
