// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The canvas: an unbounded page seen through a camera, and every gesture on it.
//
// THREE DECISIONS THIS FILE IS BUILT ON.
//
// 1. ONLY WHAT IS ON SCREEN IS IN THE DOM. Each item is one positioned <svg>
//    inside a "world" element whose single CSS transform is the camera, so a
//    pan moves one layer and lays nothing out. Items are mounted when the
//    camera reaches them and unmounted when it leaves (cull). A drawing of
//    thousands of shapes costs what the visible part costs.
//
// 2. SO NOTHING HERE ASKS THE DOM WHERE ANYTHING IS. Hit testing, the marquee,
//    snapping and the handles all read the MODEL through a spatial index
//    (spatial.ts), in page coordinates. That is why this app does not use the
//    DOM-measuring selection libraries the slides editor uses: a marquee must
//    select shapes that have no node. It also means the scaled-canvas
//    coordinate problems those libraries have cannot arise: there is exactly
//    one conversion, `toPage`, and one back, `toScreen`.
//
// 3. A GESTURE DRAWS, AND ONLY ITS END COMMITS. While a drag runs, the model
//    is edited in place and the touched nodes are redrawn; the store hears
//    nothing. On release one `store.change` finds what moved and records one
//    undo step. Escape puts the originals back. So a drag is never forty undo
//    steps, and never forty autosaves.
//
// Items are drawn by svg.ts, the one renderer: what is on screen is the same
// markup the SVG export writes.

import type { Store } from './store.ts'
import {
  duplicateItems, edgesOf, frameMembers, isEdge, isShape, itemOf, moveItems, removeItems, restack, shapeBounds,
  shapeOf, uid, unionBox,
  type Box, type Edge, type End, type Item, type Page, type Pt, type Routed, type Shape, type Side,
} from './model.ts'
import { kindOf, lookOf, newShape, textBoxOf } from './kinds.ts'
import { distToRoute, pointAlong, routeEdge } from './router.ts'
import { anchorOf, sinCos } from './router2.ts'
import { routerFor } from './scene.ts'
import { Grid } from './spatial.ts'
import { FONT, LINE_HEIGHT, edgeMarkup, itemsBounds, labelLayout, pageSvg, shapeMarkup, type Measure } from './svg.ts'
import { t } from './i18n.ts'
import { describeEdge, describeLinks, joinedTo, linkable, linkTargets, nameAndKind, nameOf, stepTarget, wayOfKey } from './keylink.ts'

export type Tool = { t: 'select' } | { t: 'pan' } | { t: 'place'; kind: string } | { t: 'edge' }

export interface Camera { x: number; y: number; z: number }

export interface CanvasHooks {
  /** the tool changed (a placed shape returns to Select) */
  onTool(tool: Tool): void
  /** the camera moved or zoomed */
  onCamera(cam: Camera): void
}

const SVG_NS = 'http://www.w3.org/2000/svg'
export const GRID = 8
export const Z_MIN = 0.05
export const Z_MAX = 8
/** The least zoom a drawing opens at on a phone: a 14 px label is 11 px. */
export const Z_READ = 0.8
/** Paper colour when a page names none. */
export const PAPER = '#F7F8FA'
const SIDES: Side[] = ['top', 'right', 'bottom', 'left']
type Dir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

type Handle =
  | { k: 'resize'; dir: Dir; x: number; y: number }
  | { k: 'connect'; side: Side; x: number; y: number }
  | { k: 'end'; which: 'from' | 'to'; x: number; y: number }
  | { k: 'rotate'; x: number; y: number }
  /** waypoint `i` of the selected connector; `add` puts a new one there */
  | { k: 'way'; i: number; add: boolean; x: number; y: number }

type Drag =
  | { k: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { k: 'marquee'; a: Pt; b: Pt; add: boolean }
  | { k: 'move'; start: Pt; ids: Set<string>; lead: Shape | null; orig: Map<string, string>; moved: boolean; picked: string | null; toggle: boolean }
  | { k: 'resize'; id: string; dir: Dir; orig: Shape; start: Pt }
  | { k: 'connect'; edge: Edge; fresh: boolean; which: 'from' | 'to'; orig: string | null }
  | { k: 'rotate'; id: string; orig: string; rot: number; a0: number }
  | { k: 'way'; id: string; i: number; add: boolean; orig: string; start: Pt; moved: boolean }
  | { k: 'place'; kind: string; p: Pt; snap: boolean }
  /** two fingers on the canvas: the camera only, never the drawing */
  | { k: 'pinch'; ids: [number, number]; gap: number; at: Pt; z: number }

const snapV = (v: number, on: boolean): number => (on ? Math.round(v / GRID) * GRID : Math.round(v * 100) / 100)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
/** `p` turned by `deg` about `c`. */
const turn = (p: Pt, c: Pt, deg: number): Pt => {
  const r = (deg * Math.PI) / 180
  const x = p.x - c.x, y = p.y - c.y
  return { x: c.x + x * Math.cos(r) - y * Math.sin(r), y: c.y + x * Math.sin(r) + y * Math.cos(r) }
}
const centerOf = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
/** A whole number of degrees in 0…359. */
const wholeTurn = (deg: number): number => ((Math.round(deg) % 360) + 360) % 360

/** How far along `flat` (in px) the closest point to `p` is, at `from` or later. */
function alongRoute(flat: Pt[], p: Pt, from: number): number {
  let run = 0, best = from, bestD = Infinity
  for (let i = 1; i < flat.length; i++) {
    const a = flat[i - 1], b = flat[i]
    const dx = b.x - a.x, dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    if (len > 0 && run + len >= from) {
      const k = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (len * len), Math.max(0, (from - run) / len), 1)
      const d = Math.hypot(a.x + dx * k - p.x, a.y + dy * k - p.y)
      if (d < bestD - 1e-6) { bestD = d; best = run + len * k }
    }
    run += len
  }
  return best
}

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 })

/** The canvas text measurer: real glyph widths, cached at one size and scaled
 *  (width is linear in size for the system fonts in FONT). */
function makeMeasure(): Measure {
  const ctx = document.createElement('canvas').getContext('2d')
  const cache = new Map<string, number>()
  return (text, size, bold) => {
    if (!ctx) return text.length * size * 0.55
    const key = (bold ? 'b' : 'n') + text
    let w = cache.get(key)
    if (w === undefined) {
      ctx.font = `${bold ? 600 : 400} 100px ${FONT}`
      w = ctx.measureText(text).width
      if (cache.size > 50_000) cache.clear()
      cache.set(key, w)
    }
    return (w * size) / 100
  }
}

export class Canvas {
  readonly root: HTMLElement
  readonly measure: Measure = makeMeasure()
  cam: Camera = { x: -80, y: -80, z: 1 }
  tool: Tool = { t: 'select' }
  /** the app is at phone width (main.ts): the bars cover more of the canvas */
  small = false
  /** snap moves, sizes and new shapes to the grid (Alt suspends it) */
  snap = true

  private world: HTMLElement
  private overlay: SVGSVGElement
  private live: HTMLElement
  private nodes = new Map<string, SVGSVGElement>()
  private grid = new Grid()
  private routes = new Map<string, Routed>()
  /** the area each connector's route depends on, when shapes it is not glued
   *  to can change it */
  private reaches = new Grid()
  private z = new Map<string, number>()
  private handles: Handle[] = []
  private drag: Drag | null = null
  private ghost: { edge: Edge; routed: Routed } | null = null
  private hover: string | null = null
  private target: string | null = null
  /** the waypoint the keyboard acts on; only meaningful through `activeWay()` */
  private way: { id: string; i: number } | null = null
  /** fingers on the canvas now, by pointer id */
  private touches = new Map<number, Pt>()
  private editing: { id: string; ta: HTMLTextAreaElement } | null = null
  private spaceDown = false
  private cullQueued = false
  private pageShown = ''
  private clip = ''
  /** id → item for the page shown; dropped whenever the model may have moved */
  private lookup: Map<string, Item> | null = null
  /** connecting by keyboard (Shift+C): from the selected shape to the cursor's */
  private link: { from: string; to: string } | null = null
  private linkChip: HTMLElement | null = null
  /** a selection made by an action that says its own words: not announced */
  private hush = false
  /** the Enter or Escape that ended connecting: its auto-repeat is not a new
   *  press, so holding it never opens the label editor or drops the selection */
  private linkHeld = ''

  constructor(private store: Store, host: HTMLElement, private hooks: CanvasHooks) {
    const root = (this.root = document.createElement('div'))
    root.className = 'd-canvas'
    root.tabIndex = 0
    root.setAttribute('role', 'application')
    // A document must look the same to every reader: the surface that draws it
    // is pinned left-to-right whatever the chrome's direction (PLATFORM §8).
    root.dir = 'ltr'
    this.world = document.createElement('div')
    this.world.className = 'd-world'
    this.overlay = document.createElementNS(SVG_NS, 'svg')
    this.overlay.classList.add('d-overlay')
    this.overlay.setAttribute('aria-hidden', 'true')
    this.live = document.createElement('div')
    this.live.className = 'd-sr'
    this.live.setAttribute('aria-live', 'polite')
    root.append(this.world, this.overlay, this.live)
    host.append(root)

    root.addEventListener('pointerdown', (e) => this.onDown(e))
    root.addEventListener('pointermove', (e) => this.onMove(e))
    root.addEventListener('pointerup', (e) => this.onUp(e))
    root.addEventListener('pointercancel', (e) => { this.touches.delete(e.pointerId); this.cancelDrag() })
    root.addEventListener('dblclick', (e) => this.onDouble(e))
    root.addEventListener('wheel', (e) => this.onWheel(e), { passive: false })
    root.addEventListener('keydown', (e) => this.onKey(e))
    root.addEventListener('keyup', (e) => { if (e.key === ' ') { this.spaceDown = false; this.setCursor() } })
    root.addEventListener('contextmenu', (e) => e.preventDefault())
    // a pointer, or focus going elsewhere, ends connecting by keyboard
    root.addEventListener('pointerdown', () => this.endLink(false), true)
    root.addEventListener('focusout', () => this.endLink(false))
    new ResizeObserver(() => { this.applyCamera() }).observe(root)

    store.on('doc', () => this.onDoc())
    store.on('view', () => this.onView())
    this.rebuild()
    this.relabel()
  }

  // ─────────────────────────────────────────────────────────── coordinates

  get page(): Page { return this.store.page }

  toPage(clientX: number, clientY: number): Pt {
    const r = this.root.getBoundingClientRect()
    return { x: this.cam.x + (clientX - r.left) / this.cam.z, y: this.cam.y + (clientY - r.top) / this.cam.z }
  }

  toScreen(p: Pt): Pt {
    return { x: (p.x - this.cam.x) * this.cam.z, y: (p.y - this.cam.y) * this.cam.z }
  }

  /** The part of the page the camera shows. */
  viewBox(): Box {
    return { x: this.cam.x, y: this.cam.y, w: this.root.clientWidth / this.cam.z, h: this.root.clientHeight / this.cam.z }
  }

  /** "Fit the page" on a phone may need to go further out than zooming does. */
  private least(): number { return this.small ? 0.001 : Z_MIN }

  setCamera(cam: Camera): void {
    this.cam = { x: cam.x, y: cam.y, z: clamp(cam.z, this.least(), Z_MAX) }
    this.applyCamera()
  }

  /** Zoom to `z`, keeping the page point under (cx, cy) screen px where it is. */
  zoomAt(z: number, cx = this.root.clientWidth / 2, cy = this.root.clientHeight / 2): void {
    // from a page fitted below the least zoom, zooming out stays where it is
    const nz = clamp(z, Math.min(Z_MIN, this.cam.z), Z_MAX)
    const px = this.cam.x + cx / this.cam.z
    const py = this.cam.y + cy / this.cam.z
    this.setCamera({ x: px - cx / nz, y: py - cy / nz, z: nz })
  }

  /** Show `box` (default: everything on the page) with a margin. */
  fit(box: Box | null = this.contentBounds(), maxZ = 1.5): void {
    const W = this.root.clientWidth || 800
    const H = this.root.clientHeight || 600
    if (!box || !(box.w > 0 || box.h > 0)) { this.setCamera({ x: -W / 2, y: -H / 2, z: 1 }); return }
    // on a phone the page must clear the bar at the bottom, and a page too
    // wide for the least zoom is still shown whole
    const side = this.small ? 16 : 56
    const foot = this.small ? 76 : 56
    const z = clamp(Math.min((W - side * 2) / Math.max(box.w, 1), (H - side - foot) / Math.max(box.h, 1)), this.least(), maxZ)
    this.setCamera({ x: box.x + box.w / 2 - W / 2 / z, y: box.y + box.h / 2 - (side + (H - side - foot) / 2) / z, z })
  }

  /**
   * How a drawing opens on a phone: as wide as the screen if its words can be
   * read at that size, else at the least readable zoom, from its top left
   * corner. A drawing that is readable when shown whole is shown whole.
   */
  start(): void {
    const box = this.contentBounds()
    const W = this.root.clientWidth || 800
    const H = this.root.clientHeight || 600
    const side = 16
    if (!box || !(box.w > 0 || box.h > 0)) { this.fit(box); return }
    const z = clamp((W - side * 2) / Math.max(box.w, 1), Z_READ, 1)
    if (box.w * z <= W - side * 2 && box.h * z <= H - side - 76) { this.fit(box, 1); return }
    const at = (p: Pt): Camera => ({ x: p.x - side / z, y: p.y - side / z, z })
    // a drawing that starts somewhere else has nothing in that corner: begin
    // at the first shape a reader would come to
    const corner = at(box)
    const v: Box = { x: corner.x, y: corner.y, w: W / z, h: H / z }
    const seen = (s: Shape): boolean => { const b = shapeBounds(s); return b.x < v.x + v.w && b.x + b.w > v.x && b.y < v.y + v.h && b.y + b.h > v.y }
    const order = this.readingOrder()
    const first = order.length && !order.some(seen) ? shapeBounds(order[0]) : null
    this.setCamera(first ? at(first) : corner)
  }

  contentBounds(ids?: ReadonlySet<string>): Box | null {
    return itemsBounds(this.page, (e) => this.routeOf(e), ids)
  }

  private applyCamera(): void {
    const { x, y, z } = this.cam
    this.world.style.transform = `translate(${-x * z}px, ${-y * z}px) scale(${z})`
    // the dot grid follows the camera; too fine to see, it is dropped
    const step = GRID * 2 * z
    this.root.style.backgroundSize = step >= 7 ? `${step}px ${step}px` : '0 0'
    this.root.style.backgroundPosition = `${-x * z}px ${-y * z}px`
    this.world.classList.toggle('d-far', z < 0.2)
    this.queueCull()
    this.paintOverlay()
    this.placeEditor()
    this.hooks.onCamera(this.cam)
  }

  // ───────────────────────────────────────────────────────────── drawing

  private shapeGet = (id: string): Shape | undefined => { const it = this.byId().get(id); return it && isShape(it) ? it : undefined }

  /** The shapes that may touch a box, from the index (a superset is fine). */
  private shapesNear = (box: Box): Shape[] => {
    const byId = this.byId()
    const out: Shape[] = []
    for (const id of this.grid.query(box)) { const it = byId.get(id); if (it && isShape(it)) out.push(it) }
    return out
  }

  /** Every connector on the canvas is routed HERE, by the drawing's rules. */
  private route(e: Edge): Routed {
    return routeEdge(e, this.shapeGet, this.store.doc.router, this.shapesNear)
  }

  routeOf(e: Edge): Routed {
    let r = this.routes.get(e.id)
    if (!r) {
      r = this.route(e)
      this.routes.set(e.id, r)
      if (r.reach) this.reaches.set(e.id, r.reach)
      else this.reaches.delete(e.id)
    }
    return r
  }

  /** What the index holds for an item: everything it may paint on. */
  private boundsOf(it: Item): Box {
    if (isEdge(it)) {
      const r = this.routeOf(it)
      const b = grow(r.box, Math.max(14, lookOf(it).sw * 5))
      if (!it.text) return b
      return unionBox([b, { x: r.label.x - 96, y: r.label.y - 60, w: 192, h: 120 }])!
    }
    const b = grow(shapeBounds(it), 4 + lookOf(it).sw)
    if (it.kind === 'frame') return { x: b.x, y: b.y - 26, w: b.w, h: b.h + 26 }
    return b
  }

  /** Start again from the model: a page switch, an undo of the page list, a
   *  replaced document. */
  rebuild(): void {
    this.closeEditor(false)
    for (const n of this.nodes.values()) n.remove()
    this.lookup = null
    this.nodes.clear()
    this.routes.clear()
    this.reaches.clear()
    this.grid.clear()
    this.z.clear()
    this.drag = null
    this.ghost = null
    this.hover = null
    this.way = null
    this.endLink(false)
    const page = this.page
    this.pageShown = page.id
    this.root.style.backgroundColor = page.bg && /^#[0-9a-fA-F]{3,8}$/.test(page.bg) ? page.bg : PAPER
    page.shapes.forEach((it, i) => this.z.set(it.id, i))
    // shapes first: an edge's bounds need its route, and a route needs shapes
    for (const it of page.shapes) if (isShape(it)) this.grid.set(it.id, this.boundsOf(it))
    for (const it of page.shapes) if (isEdge(it)) this.grid.set(it.id, this.boundsOf(it))
    this.cull()
    this.paintOverlay()
  }

  /** Say everything again in the reader's new language: what the canvas and
   *  each mounted item are called. */
  relabel(): void {
    this.root.setAttribute('aria-label', t('Drawing canvas'))
    const byId = this.byId()
    for (const [id, node] of this.nodes) { const it = byId.get(id); if (it) this.draw(it, node) }
    this.announceSelection()
  }

  private onDoc(): void {
    const c = this.store.lastChange
    if (c.full || c.pageId !== this.pageShown || this.store.pageId !== this.pageShown) { this.rebuild(); return }
    this.refresh(c.ids)
    if (c.order) {
      this.z.clear()
      this.page.shapes.forEach((it, i) => this.z.set(it.id, i))
      for (const [id, n] of this.nodes) n.style.zIndex = String(this.z.get(id) ?? 0)
    }
    this.paintOverlay()
  }

  private onView(): void {
    if (this.store.pageId !== this.pageShown) { this.rebuild(); return }
    if (this.editing && !this.store.selection.has(this.editing.id)) this.closeEditor(true)
    if (this.way && !this.store.selection.has(this.way.id)) this.way = null
    if (this.link && !(this.store.selection.size === 1 && this.store.selection.has(this.link.from))) this.endLink(false)
    this.paintOverlay()
    this.announceSelection()
  }

  /**
   * Redraw `ids` from the model, and every edge glued to one of them. Items
   * that no longer exist are dropped. Called for a commit and, during a drag,
   * for each frame.
   */
  private refresh(ids: ReadonlySet<string>): void {
    this.lookup = null
    const page = this.page
    const touched = new Set(ids)
    for (const e of edgesOf(page, ids)) touched.add(e.id)
    const byId = this.byId()
    /** every connector whose way may lead past `box` */
    const wake = (box: Box | undefined): void => {
      if (box) for (const id of this.reaches.query(box)) { this.routes.delete(id); touched.add(id) }
    }
    // Shapes first, every one of them, then edges: a route needs the shapes it
    // is glued to and, under rule set 2, the ones it goes around. So a shape
    // also wakes the lines near where it WAS and near where it is now.
    for (const id of [...touched]) {
      const it = byId.get(id)
      if (it && isEdge(it)) continue
      if (!this.reaches.has(id)) wake(this.grid.get(id))
      if (!it) {
        this.grid.delete(id)
        this.reaches.delete(id)
        this.routes.delete(id)
        this.z.delete(id)
        this.nodes.get(id)?.remove()
        this.nodes.delete(id)
        touched.delete(id)
        continue
      }
      const b = this.boundsOf(it)
      this.grid.set(id, b)
      wake(b)
    }
    const items: Item[] = []
    for (const id of touched) { const it = byId.get(id); if (it) items.push(it) }
    items.sort((a, b) => Number(isEdge(a)) - Number(isEdge(b)))
    const view = grow(this.viewBox(), 200 / this.cam.z)
    for (const it of items) if (isEdge(it)) this.routes.delete(it.id)
    for (const it of items) {
      if (!this.z.has(it.id)) this.z.set(it.id, page.shapes.indexOf(it))
      const b = this.boundsOf(it)
      this.grid.set(it.id, b)
      const node = this.nodes.get(it.id)
      if (node) this.draw(it, node)
      else if (b.x <= view.x + view.w && view.x <= b.x + b.w && b.y <= view.y + view.h && view.y <= b.y + b.h) this.mount(it)
    }
  }

  private mount(it: Item): void {
    const node = document.createElementNS(SVG_NS, 'svg')
    node.classList.add('d-item')
    node.dataset.id = it.id
    node.setAttribute('role', 'img')
    this.draw(it, node)
    this.world.append(node)
    this.nodes.set(it.id, node)
  }

  private draw(it: Item, node: SVGSVGElement): void {
    node.style.zIndex = String(this.z.get(it.id) ?? 0)
    if (isEdge(it)) {
      const r = this.routeOf(it)
      const b = this.boundsOf(it)
      node.setAttribute('width', String(b.w))
      node.setAttribute('height', String(b.h))
      node.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`)
      node.style.left = `${b.x}px`
      node.style.top = `${b.y}px`
      node.style.transform = ''
      // svg.ts escapes every character that comes from the drawing
      node.innerHTML = edgeMarkup(it, r, this.measure, this.paper())
      node.setAttribute('aria-label', it.text?.trim() || t('Connector'))
      return
    }
    node.setAttribute('width', String(it.w))
    node.setAttribute('height', String(it.h))
    node.removeAttribute('viewBox')
    node.style.left = `${it.x}px`
    node.style.top = `${it.y}px`
    node.style.transform = it.rot ? `rotate(${it.rot}deg)` : ''
    node.innerHTML = shapeMarkup(it, this.measure)
    node.setAttribute('aria-label', `${it.text?.trim() || t('(no text)')}, ${t(kindOf(it.kind).name)}`)
  }

  private paper(): string {
    const bg = this.page.bg
    return bg && /^#[0-9a-fA-F]{3,8}$/.test(bg) ? bg : PAPER
  }

  private queueCull(): void {
    if (this.cullQueued) return
    this.cullQueued = true
    requestAnimationFrame(() => { this.cullQueued = false; this.cull() })
  }

  /** Mount what the camera can see (and a margin, so a small pan needs
   *  nothing), unmount the rest. */
  cull(): void {
    const v = this.viewBox()
    const want = new Set(this.grid.query(grow(v, Math.max(v.w, v.h) * 0.25)))
    if (this.editing) want.add(this.editing.id)
    for (const [id, node] of this.nodes) {
      if (want.has(id)) continue
      node.remove()
      this.nodes.delete(id)
    }
    for (const id of want) {
      if (this.nodes.has(id)) continue
      const it = this.byId().get(id)
      if (it) this.mount(it)
    }
  }

  // ─────────────────────────────────────────────────────────── hit testing

  private byId(): Map<string, Item> {
    return (this.lookup ??= new Map(this.page.shapes.map((s) => [s.id, s])))
  }

  /** Is the page point `p` on shape `s`? An unfilled shape (a frame, an
   *  outline) is hit on its edge and its label, never through its middle, so
   *  what sits inside a frame can still be reached. */
  private hitShape(s: Shape, p: Pt, tol: number): boolean {
    let x = p.x - (s.x + s.w / 2)
    let y = p.y - (s.y + s.h / 2)
    if (s.rot) {
      const r = (-s.rot * Math.PI) / 180
      const c = Math.cos(r), n = Math.sin(r)
      ;[x, y] = [x * c - y * n, x * n + y * c]
    }
    x += s.w / 2
    y += s.h / 2
    if (s.kind === 'frame') {
      if (x >= 0 && x <= s.w && y >= -24 && y <= 0) return true // its title
      const inside = x >= -tol && x <= s.w + tol && y >= -tol && y <= s.h + tol
      const deep = x >= tol && x <= s.w - tol && y >= tol && y <= s.h - tol
      return inside && !deep
    }
    if (x < -tol || x > s.w + tol || y < -tol || y > s.h + tol) return false
    const look = lookOf(s)
    if (look.fill !== 'none' && look.fill !== 'transparent') return true
    if (s.kind === 'text' || s.text) return true
    return !(x >= tol * 1.5 && x <= s.w - tol * 1.5 && y >= tol * 1.5 && y <= s.h - tol * 1.5)
  }

  /** The topmost item under a page point, or null. */
  hit(p: Pt, opts: { shapesOnly?: boolean; skip?: ReadonlySet<string> } = {}): Item | null {
    const tol = 6 / this.cam.z
    const ids = this.grid.query({ x: p.x - tol, y: p.y - tol, w: tol * 2, h: tol * 2 })
    let best: Item | null = null
    let bestZ = -1
    const byId = this.byId()
    for (const id of ids) {
      if (opts.skip?.has(id)) continue
      const it = byId.get(id)
      if (!it) continue
      const z = this.z.get(id) ?? 0
      if (z < bestZ) continue
      if (isEdge(it)) {
        if (opts.shapesOnly) continue
        if (distToRoute(this.routeOf(it), p) > tol + lookOf(it).sw / 2) continue
      } else if (!this.hitShape(it, p, tol)) continue
      best = it
      bestZ = z
    }
    return best
  }

  /** The nearest handle within reach. A finger reaches further than a mouse. */
  private handleAt(sx: number, sy: number, touch = false): Handle | null {
    let best: Handle | null = null
    let bestD = Infinity
    for (const h of this.handles) {
      const d = Math.hypot(h.x - sx, h.y - sy)
      if (d <= (touch ? 16 : h.k === 'connect' ? 9 : 8) && d < bestD) { best = h; bestD = d }
    }
    return best
  }

  // ───────────────────────────────────────────────────────────── overlay

  private single(): Item | null {
    if (this.store.selection.size !== 1) return null
    return itemOf(this.page, [...this.store.selection][0]) ?? null
  }

  /** Selection outlines, handles, the marquee and the edge being drawn, in
   *  SCREEN pixels: a handle is the same size at every zoom. */
  private paintOverlay(): void {
    const z = this.cam.z
    const page = this.page
    let out = ''
    this.handles = []
    const sel = this.store.selection
    const one = this.single()
    const outline = (s: Shape, cls: string): string => {
      const p = this.toScreen({ x: s.x, y: s.y })
      const rot = s.rot ? ` transform="rotate(${s.rot} ${p.x + (s.w * z) / 2} ${p.y + (s.h * z) / 2})"` : ''
      return `<rect class="${cls}" x="${p.x}" y="${p.y}" width="${s.w * z}" height="${s.h * z}"${rot}/>`
    }
    if (this.target) { const s = shapeOf(page, this.target); if (s) out += outline(s, 'd-target') }
    for (const id of sel) {
      const it = itemOf(page, id)
      if (!it) continue
      if (isEdge(it)) {
        const r = this.routeOf(it)
        const pts = r.flat.map((p) => { const q = this.toScreen(p); return `${q.x},${q.y}` }).join(' ')
        out += `<polyline class="d-sel-edge" points="${pts}"/>`
      } else out += outline(it, 'd-sel')
    }
    const editable = !this.store.readOnly && this.tool.t === 'select' && !this.editing
    if (one && editable && !this.drag && !this.link) {
      if (isEdge(one)) {
        const r = this.routeOf(one)
        if (!one.locked) out += this.wayHandles(one, r)
        if (!one.locked) for (const which of ['from', 'to'] as const) {
          const p = this.toScreen(which === 'from' ? r.a : r.b)
          this.handles.push({ k: 'end', which, x: p.x, y: p.y })
          out += `<circle class="d-h d-h-end" cx="${p.x}" cy="${p.y}" r="5.5"/>`
        }
      } else if (!one.locked) {
        const a = this.toScreen({ x: one.x, y: one.y })
        const w = one.w * z, h = one.h * z
        const c = { x: a.x + w / 2, y: a.y + h / 2 }
        const rot = one.rot ?? 0
        const dirs: Array<[Dir, number, number]> = [
          ['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5],
        ]
        for (const [dir, u, v] of dirs) {
          // on a small shape only the corners are offered: eight handles on
          // twenty pixels cannot be told apart, or grabbed
          if ((u === 0.5 && w < 40) || (v === 0.5 && h < 40)) continue
          const { x, y } = turn({ x: a.x + w * u, y: a.y + h * v }, c, rot)
          this.handles.push({ k: 'resize', dir, x, y })
          out += `<rect class="d-h" x="${x - 4.5}" y="${y - 4.5}" width="9" height="9" rx="2"${rot ? ` transform="rotate(${rot} ${x} ${y})"` : ''}/>`
        }
        // a frame's members are found by its upright box, so it is not turned
        if (one.kind !== 'frame') {
          // past the connect dot; on the other side when it would be off screen
          const arm = h / 2 + 34
          let grip = turn({ x: c.x, y: c.y - arm }, c, rot)
          let edge = turn({ x: c.x, y: c.y - h / 2 }, c, rot)
          if (grip.y < 10) { grip = turn({ x: c.x, y: c.y + arm }, c, rot); edge = turn({ x: c.x, y: c.y + h / 2 }, c, rot) }
          this.handles.push({ k: 'rotate', x: grip.x, y: grip.y })
          out += `<line class="d-h-arm" x1="${edge.x}" y1="${edge.y}" x2="${grip.x}" y2="${grip.y}"/><circle class="d-h d-h-rotate" cx="${grip.x}" cy="${grip.y}" r="5.5"/>`
        }
        if (one.kind !== 'text') out += this.connectHandles(one)
      }
    } else if (!sel.size && this.hover && editable && !this.drag) {
      const s = shapeOf(page, this.hover)
      if (s && !s.locked && s.kind !== 'frame' && s.kind !== 'text') out += this.connectHandles(s)
    }
    if (this.drag?.k === 'marquee') {
      const a = this.toScreen(this.drag.a), b = this.toScreen(this.drag.b)
      out += `<rect class="d-marquee" x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(a.x - b.x)}" height="${Math.abs(a.y - b.y)}"/>`
    }
    if (this.ghost) {
      const pts = this.ghost.routed.flat.map((p) => { const q = this.toScreen(p); return `${q.x},${q.y}` }).join(' ')
      out += `<polyline class="d-ghost" points="${pts}"/>`
    }
    out += this.linkMarks()
    // every number above is computed here; no text from the drawing is in it
    this.overlay.innerHTML = out
  }

  /** The four dots a connector can be pulled from, just outside each side. */
  private connectHandles(s: Shape): string {
    const z = this.cam.z
    const off = 16
    let out = ''
    const mid: Record<Side, [number, number, number, number]> = {
      top: [0.5, 0, 0, -off], right: [1, 0.5, off, 0], bottom: [0.5, 1, 0, off], left: [0, 0.5, -off, 0],
    }
    // rule set 1 meets a turned shape where it would be upright: no dot there
    if (s.rot && this.store.doc.router < 2) return ''
    const turned = sinCos(s.rot ?? 0)
    const mid2 = this.toScreen(centerOf(s))
    for (const side of SIDES) {
      const [u, v, dx, dy] = mid[side]
      const p = this.toScreen({ x: s.x + s.w * u, y: s.y + s.h * v })
      const ox = p.x + dx - mid2.x, oy = p.y + dy - mid2.y
      const x = mid2.x + ox * turned.c - oy * turned.s, y = mid2.y + ox * turned.s + oy * turned.c
      if (s.w * z < 24 && s.h * z < 24) continue
      this.handles.push({ k: 'connect', side, x, y })
      out += `<circle class="d-h d-h-connect" cx="${x}" cy="${y}" r="5"/>`
    }
    return out
  }

  /** A handle on each waypoint, and between each two (or an end and one) a
   *  smaller one that adds a waypoint there when dragged. */
  private wayHandles(e: Edge, r: Routed): string {
    const z = this.cam.z
    const pts = e.pts ?? []
    const total = alongRoute(r.flat, r.b, 0)
    let out = ''
    if (!(total > 0)) return out
    const stops = [0]
    for (let i = 0; i + 1 < pts.length; i += 2) stops.push(alongRoute(r.flat, { x: pts[i], y: pts[i + 1] }, stops[stops.length - 1]))
    stops.push(total)
    const active = this.activeWay()?.i
    for (let i = 0; i < stops.length - 1; i++) {
      const len = stops[i + 1] - stops[i]
      if (len * z < 36) continue
      // not on top of the connector's own words
      const mid = (stops[i] + len / 2) / total
      const at = e.text && Math.abs(mid - (e.labelAt ?? 0.5)) < 0.1 ? stops[i] + len / 4 : stops[i] + len / 2
      const p = this.toScreen(pointAlong(r.flat, at / total))
      this.handles.push({ k: 'way', i, add: true, x: p.x, y: p.y })
      out += `<circle class="d-h d-h-add" cx="${p.x}" cy="${p.y}" r="3.5"/>`
    }
    for (let i = 0; i * 2 + 1 < pts.length; i++) {
      const p = this.toScreen({ x: pts[i * 2], y: pts[i * 2 + 1] })
      this.handles.push({ k: 'way', i, add: false, x: p.x, y: p.y })
      out += `<rect class="d-h d-h-way${i === active ? ' on' : ''}" x="${p.x - 4.5}" y="${p.y - 4.5}" width="9" height="9"/>`
    }
    return out
  }

  private announceSelection(): void {
    if (this.hush) return
    const sel = this.store.selection
    if (!sel.size) { this.live.textContent = ''; return }
    if (sel.size > 1) { this.live.textContent = t('{n} items selected', { n: String(sel.size) }); return }
    const it = this.single()
    if (!it) return
    if (isEdge(it)) {
      this.live.textContent = describeEdge(this.page, it)
      return
    }
    const outs = this.page.shapes.filter((e): e is Edge => isEdge(e) && e.from.el === it.id)
      .map((e) => { const s = shapeOf(this.page, e.to.el); return s ? (s.text?.trim() || t(kindOf(s.kind).name)) : '' }).filter(Boolean)
    const base = `${it.text?.trim() || t('(no text)')}, ${t(kindOf(it.kind).name)}`
    this.live.textContent = outs.length ? `${base}, ${t('connects to {list}', { list: outs.join(', ') })}` : base
  }

  // ───────────────────────────────────────────────────────────── pointer

  setTool(tool: Tool): void {
    this.tool = tool
    this.setCursor()
    this.paintOverlay()
    this.hooks.onTool(tool)
  }

  private setCursor(): void {
    const c = this.drag?.k === 'pan' ? 'grabbing'
      : this.spaceDown || this.tool.t === 'pan' ? 'grab'
        : this.tool.t === 'place' || this.tool.t === 'edge' ? 'crosshair' : ''
    this.root.style.cursor = c
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault()
    const r = this.root.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) {
      // a pinch arrives as ctrl+wheel with small deltas; a mouse wheel as large ones
      const f = Math.exp(-clamp(e.deltaY, -60, 60) * 0.01)
      this.zoomAt(this.cam.z * f, e.clientX - r.left, e.clientY - r.top)
      return
    }
    const k = e.deltaMode === 1 ? 16 : 1
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX
    const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY
    this.setCamera({ x: this.cam.x + (dx * k) / this.cam.z, y: this.cam.y + (dy * k) / this.cam.z, z: this.cam.z })
  }

  private onDown(e: PointerEvent): void {
    if (e.target === this.editing?.ta) return
    this.closeEditor(true)
    this.root.focus({ preventScroll: true })
    const r = this.root.getBoundingClientRect()
    const sx = e.clientX - r.left, sy = e.clientY - r.top
    const p = this.toPage(e.clientX, e.clientY)
    try { this.root.setPointerCapture(e.pointerId) } catch { /* a synthetic event has no pointer to capture */ }

    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: sx, y: sy })
      if (this.touches.size > 1) {
        // A second finger means the first was not drawing: put back whatever
        // it had started. A third changes nothing.
        if (this.drag?.k !== 'pinch') { this.cancelDrag(); this.startPinch() }
        return
      }
    }

    if (e.button === 1 || e.button === 2 || this.spaceDown || this.tool.t === 'pan') {
      this.drag = { k: 'pan', sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y }
      this.setCursor()
      return
    }
    if (e.button !== 0) return
    const ro = this.store.readOnly

    if (this.tool.t === 'place' && !ro) {
      // placed on release, so a second finger (a pinch) can still call it off
      this.drag = { k: 'place', kind: this.tool.kind, p, snap: this.snap && !e.altKey }
      return
    }

    if (this.tool.t === 'edge' && !ro) {
      const from = this.endAt(p, null)
      this.startConnect(from, p)
      return
    }

    const h = ro ? null : this.handleAt(sx, sy, e.pointerType === 'touch')
    const one = this.single()
    if (h && one) {
      if (h.k === 'resize' && isShape(one)) {
        this.drag = { k: 'resize', id: one.id, dir: h.dir, orig: { ...one }, start: p }
        return
      }
      if (h.k === 'end' && isEdge(one)) {
        this.drag = { k: 'connect', edge: one, fresh: false, which: h.which, orig: JSON.stringify(one) }
        return
      }
      if (h.k === 'rotate' && isShape(one)) {
        const c = centerOf(one)
        this.drag = { k: 'rotate', id: one.id, orig: JSON.stringify(one), rot: one.rot ?? 0, a0: Math.atan2(p.y - c.y, p.x - c.x) }
        return
      }
      if (h.k === 'way' && isEdge(one)) {
        this.drag = { k: 'way', id: one.id, i: h.i, add: h.add, orig: JSON.stringify(one), start: p, moved: false }
        return
      }
    }
    if (h?.k === 'connect') {
      const src = one && isShape(one) ? one : shapeOf(this.page, this.hover ?? undefined)
      if (src) { this.startConnect({ el: src.id, side: h.side, x: p.x, y: p.y }, p); return }
    }

    const it = this.hit(p)
    if (!it) {
      if (!e.shiftKey) this.store.select([])
      this.drag = { k: 'marquee', a: p, b: p, add: e.shiftKey }
      return
    }
    const sel = this.store.selection
    const toggle = e.shiftKey
    if (!sel.has(it.id)) this.store.select(toggle ? [...sel, it.id] : [it.id])
    if (ro) return
    const ids = this.withMembers(this.store.selection)
    const orig = new Map<string, string>()
    for (const s of this.page.shapes) {
      if (ids.has(s.id) || (isEdge(s) && ((s.from.el && ids.has(s.from.el)) || (s.to.el && ids.has(s.to.el))))) orig.set(s.id, JSON.stringify(s))
    }
    this.drag = {
      k: 'move', start: p, ids, orig, moved: false, picked: sel.has(it.id) ? it.id : null, toggle,
      lead: isShape(it) ? { ...it } : null,
    }
  }

  private startPinch(): void {
    const ids = [...this.touches.keys()].slice(0, 2) as [number, number]
    const a = this.touches.get(ids[0])!, b = this.touches.get(ids[1])!
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    this.drag = {
      k: 'pinch', ids, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z: this.cam.z,
      at: { x: this.cam.x + mid.x / this.cam.z, y: this.cam.y + mid.y / this.cam.z },
    }
  }

  /** Put one new shape at a page point, and select it. */
  private place(kind: string, p: Pt, snap: boolean): void {
    const s = newShape(uid('s'), kind, snapV(p.x, snap), snapV(p.y, snap))
    if (snap) { s.x = snapV(s.x, true); s.y = snapV(s.y, true) }
    this.store.change(() => {
      this.page.shapes.push(s)
      // a frame goes behind what it will hold
      if (kind === 'frame') restack(this.page, new Set([s.id]), 'back')
    })
    this.store.select([s.id])
    this.setTool({ t: 'select' })
    if (kind === 'text' || kind === 'sticky') this.editText(s.id)
  }

  /** A selection, plus everything inside any frame in it: a frame carries what
   *  it holds. Locked items never move. */
  private withMembers(sel: ReadonlySet<string>): Set<string> {
    const out = new Set<string>()
    for (const id of sel) {
      const it = itemOf(this.page, id)
      if (!it || it.locked) continue
      out.add(id)
      if (isShape(it) && it.kind === 'frame') for (const m of frameMembers(this.page, it)) if (!m.locked) out.add(m.id)
    }
    return out
  }

  private startConnect(from: End, p: Pt): void {
    const edge: Edge = { id: uid('e'), kind: 'edge', from, to: { x: p.x, y: p.y } }
    this.drag = { k: 'connect', edge, fresh: true, which: 'to', orig: null }
    this.ghost = { edge, routed: this.route(edge) }
  }

  /** The connector end a page point means: glued to the shape under it (to a
   *  side, when the point is near that side's middle), else a free point. */
  private endAt(p: Pt, skipEl: string | null): End {
    const it = this.hit(p, { shapesOnly: true })
    const s = it && isShape(it) && it.kind !== 'text' && it.id !== skipEl ? it : null
    const free: End = { x: snapV(p.x, this.snap), y: snapV(p.y, this.snap) }
    if (!s) { this.target = null; return free }
    this.target = s.id
    const tol = 14 / this.cam.z
    for (const side of SIDES) {
      const m = anchorOf({ el: s.id, side }, s, p, this.store.doc.router)
      if ((!s.rot || this.store.doc.router >= 2) && Math.hypot(m.x - p.x, m.y - p.y) <= tol) return { el: s.id, side, x: free.x, y: free.y }
    }
    return { el: s.id, x: free.x, y: free.y }
  }

  private onMove(e: PointerEvent): void {
    const d = this.drag
    const p = this.toPage(e.clientX, e.clientY)
    if (this.touches.has(e.pointerId)) {
      const r = this.root.getBoundingClientRect()
      this.touches.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top })
    }
    if (d?.k === 'pinch') {
      // the page point that was between the fingers stays between them
      const a = this.touches.get(d.ids[0]), b = this.touches.get(d.ids[1])
      if (!a || !b) return
      const z = clamp((d.z * Math.hypot(a.x - b.x, a.y - b.y)) / d.gap, Math.min(Z_MIN, d.z), Z_MAX)
      this.setCamera({ x: d.at.x - (a.x + b.x) / 2 / z, y: d.at.y - (a.y + b.y) / 2 / z, z })
      return
    }
    if (!d) {
      if (e.pointerType === 'touch') return
      // hovering a shape offers its connect dots
      if (this.tool.t !== 'select' || this.store.readOnly) return
      const r = this.root.getBoundingClientRect()
      if (this.handleAt(e.clientX - r.left, e.clientY - r.top)) { this.root.style.cursor = 'crosshair'; return }
      this.setCursor()
      const it = this.hit(p, { shapesOnly: true })
      let id = it?.id ?? null
      // stay on the hovered shape while the pointer crosses the gap to its dots
      if (!id && this.hover) { const s = shapeOf(this.page, this.hover); if (s && this.hitShape(s, p, 26 / this.cam.z)) id = s.id }
      if (id !== this.hover) { this.hover = id; this.paintOverlay() }
      return
    }
    const snap = this.snap && !e.altKey
    if (d.k === 'pan') {
      this.setCamera({ x: d.cx - (e.clientX - d.sx) / this.cam.z, y: d.cy - (e.clientY - d.sy) / this.cam.z, z: this.cam.z })
      return
    }
    if (d.k === 'marquee') { d.b = p; this.paintOverlay(); return }
    if (d.k === 'move') {
      let dx = p.x - d.start.x, dy = p.y - d.start.y
      if (!d.moved && Math.hypot(dx, dy) * this.cam.z < 3) return
      d.moved = true
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0 }
      if (snap && d.lead) { dx = snapV(d.lead.x + dx, true) - d.lead.x; dy = snapV(d.lead.y + dy, true) - d.lead.y }
      this.restore(d.orig)
      moveItems(this.page, d.ids, dx, dy)
      this.refresh(new Set(d.orig.keys()))
      this.paintOverlay()
      return
    }
    if (d.k === 'resize') {
      const s = shapeOf(this.page, d.id)
      if (!s) return
      const o = d.orig
      let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h
      // a turned shape is sized along its own sides, where the grid means
      // nothing, and keeps the opposite side where it is on the page
      const rot = o.rot ?? 0
      const mid = centerOf(o)
      const q = rot ? turn(p, mid, -rot) : p
      const px = snapV(q.x, snap && !rot), py = snapV(q.y, snap && !rot)
      if (d.dir.includes('w')) x0 = Math.min(px, x1 - GRID)
      if (d.dir.includes('e')) x1 = Math.max(px, x0 + GRID)
      if (d.dir.includes('n')) y0 = Math.min(py, y1 - GRID)
      if (d.dir.includes('s')) y1 = Math.max(py, y0 + GRID)
      s.w = x1 - x0; s.h = y1 - y0
      if (rot) {
        const c = turn({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, mid, rot)
        x0 = snapV(c.x - s.w / 2, false); y0 = snapV(c.y - s.h / 2, false)
      }
      s.x = x0; s.y = y0
      this.refresh(new Set([s.id]))
      this.paintOverlay()
      return
    }
    if (d.k === 'rotate') {
      const s = shapeOf(this.page, d.id)
      if (!s) return
      const c = centerOf(s)
      const deg = d.rot + ((Math.atan2(p.y - c.y, p.x - c.x) - d.a0) * 180) / Math.PI
      this.setRot(s, e.shiftKey ? Math.round(deg / 15) * 15 : deg)
      this.refresh(new Set([s.id]))
      this.paintOverlay()
      return
    }
    if (d.k === 'way') {
      const it = itemOf(this.page, d.id)
      if (!it || !isEdge(it)) return
      if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) * this.cam.z < 3) return
      const pts = [...(it.pts ?? [])]
      if (!d.moved && d.add) pts.splice(d.i * 2, 0, 0, 0)
      d.moved = true
      pts[d.i * 2] = snapV(p.x, snap)
      pts[d.i * 2 + 1] = snapV(p.y, snap)
      it.pts = pts
      this.refresh(new Set([it.id]))
      this.paintOverlay()
      return
    }
    if (d.k === 'connect') {
      const other = d.which === 'to' ? d.edge.from : d.edge.to
      d.edge[d.which] = this.endAt(p, null)
      // a connector from a shape to itself is drawn only on purpose: by ending
      // well inside it, not by a short drag off its own dot
      if (d.fresh && d.edge.to.el && d.edge.to.el === other.el && Math.hypot(p.x - (other.x ?? 0), p.y - (other.y ?? 0)) * this.cam.z < 40) {
        d.edge.to = { x: snapV(p.x, snap), y: snapV(p.y, snap) }
        this.target = null
      }
      if (d.fresh) this.ghost = { edge: d.edge, routed: this.route(d.edge) }
      else this.refresh(new Set([d.edge.id]))
      this.paintOverlay()
    }
  }

  /** Upright is the default, so it is not written. */
  private setRot(s: Shape, deg: number): void {
    const rot = wholeTurn(deg)
    if (rot) s.rot = rot
    else delete s.rot
  }

  private restore(orig: Map<string, string>): void {
    const page = this.page
    this.lookup = null
    page.shapes = page.shapes.map((s) => { const j = orig.get(s.id); return j ? (JSON.parse(j) as Item) : s })
  }

  private onUp(e: PointerEvent): void {
    const d = this.drag
    this.touches.delete(e.pointerId)
    // a pinch ends with its first finger; the other one starts nothing
    if (d && d.k !== 'pinch' && e.pointerType === 'touch' && this.touches.size) return
    this.drag = null
    this.target = null
    try { this.root.releasePointerCapture(e.pointerId) } catch { /* not captured */ }
    this.setCursor()
    if (!d) return
    if (d.k === 'marquee') {
      const box: Box = { x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), w: Math.abs(d.a.x - d.b.x), h: Math.abs(d.a.y - d.b.y) }
      if (box.w * this.cam.z > 3 || box.h * this.cam.z > 3) {
        // an item is taken when it lies wholly inside the rectangle, the way a
        // lasso works everywhere else; a frame is not taken just for being crossed
        const byId = this.byId()
        const ids = d.add ? [...this.store.selection] : []
        for (const id of this.grid.query(box)) {
          const it = byId.get(id)
          if (!it || it.locked) continue
          const b = isEdge(it) ? this.routeOf(it).box : shapeBounds(it)
          if (b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h) ids.push(id)
        }
        this.store.select(ids)
      }
      this.paintOverlay()
      return
    }
    if (d.k === 'move') {
      if (d.moved) this.store.change(() => {})
      else if (d.toggle && d.picked) this.store.select([...this.store.selection].filter((id) => id !== d.picked))
      this.paintOverlay()
      return
    }
    if (d.k === 'place') { this.place(d.kind, d.p, d.snap); return }
    if (d.k === 'resize' || d.k === 'rotate') { this.store.change(() => {}); this.paintOverlay(); return }
    if (d.k === 'way') {
      if (d.moved) this.store.change(() => {})
      if (d.moved || !d.add) this.setWay({ id: d.id, i: d.i })
      this.paintOverlay()
      return
    }
    if (d.k === 'connect') {
      this.ghost = null
      if (!d.fresh) { this.store.change(() => {}); this.paintOverlay(); return }
      const r = this.route(d.edge)
      const long = Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y) * this.cam.z >= 12 || (d.edge.from.el && d.edge.from.el === d.edge.to.el)
      if (long) {
        // a glued end keeps where it was drawn, for the day its shape is gone
        const keep = (end: End, at: Pt): End => (end.el ? { ...end, x: Math.round(at.x), y: Math.round(at.y) } : end)
        d.edge.from = keep(d.edge.from, r.a)
        d.edge.to = keep(d.edge.to, r.b)
        this.store.change(() => { this.page.shapes.push(d.edge) })
        this.store.select([d.edge.id])
      }
      if (this.tool.t === 'edge') this.setTool({ t: 'select' })
      this.paintOverlay()
    }
  }

  cancelDrag(): void {
    const d = this.drag
    this.drag = null
    this.ghost = null
    this.target = null
    if (d?.k === 'move') { this.restore(d.orig); this.refresh(new Set(d.orig.keys())) }
    if (d?.k === 'resize') { const s = shapeOf(this.page, d.id); if (s) { Object.assign(s, d.orig); this.refresh(new Set([s.id])) } }
    if (d?.k === 'rotate' || d?.k === 'way') { this.restore(new Map([[d.id, d.orig]])); this.refresh(new Set([d.id])) }
    if (d?.k === 'connect' && !d.fresh && d.orig) { this.restore(new Map([[d.edge.id, d.orig]])); this.refresh(new Set([d.edge.id])) }
    this.setCursor()
    this.paintOverlay()
  }

  private onDouble(e: MouseEvent): void {
    if (this.store.readOnly || this.tool.t !== 'select' || e.target === this.editing?.ta) return
    const p = this.toPage(e.clientX, e.clientY)
    const r = this.root.getBoundingClientRect()
    const h = this.handleAt(e.clientX - r.left, e.clientY - r.top)
    if (h?.k === 'way' && !h.add) { this.setWay({ id: this.single()!.id, i: h.i }); this.removeWay(); return }
    const it = this.hit(p)
    if (it) { this.store.select([it.id]); this.editText(it.id); return }
    // a double click on empty paper is the fastest way to a note
    const s = newShape(uid('s'), 'sticky', snapV(p.x, this.snap), snapV(p.y, this.snap))
    this.store.change(() => { this.page.shapes.push(s) })
    this.store.select([s.id])
    this.editText(s.id)
  }

  // ────────────────────────────────────────────────────────── text editing

  /** Edit an item's label in a text box laid exactly over it. */
  editText(id: string): void {
    this.closeEditor(true)
    const it = itemOf(this.page, id)
    if (!it || this.store.readOnly || it.locked) return
    const ta = document.createElement('textarea')
    ta.className = 'd-edit'
    ta.value = it.text ?? ''
    ta.spellcheck = false
    ta.setAttribute('aria-label', t('Text'))
    ta.dir = 'auto'
    this.editing = { id, ta }
    this.root.append(ta)
    this.nodes.get(id)?.classList.add('d-editing')
    this.placeEditor()
    ta.addEventListener('input', () => this.placeEditor())
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); this.closeEditor(true); this.root.focus() }
    })
    ta.addEventListener('blur', () => this.closeEditor(true))
    ta.focus()
    ta.select()
    this.paintOverlay()
  }

  private placeEditor(): void {
    const ed = this.editing
    if (!ed) return
    const it = itemOf(this.page, ed.id)
    if (!it) return
    const z = this.cam.z
    const ta = ed.ta
    const look = lookOf(it)
    let box: Box
    let size = look.size
    let middle = true
    if (isEdge(it)) {
      const r = this.routeOf(it)
      box = { x: r.label.x - 80, y: r.label.y - look.size, w: 160, h: look.size * 2 }
      ta.style.textAlign = 'center'
    } else {
      const tb = textBoxOf(it)
      box = { x: it.x + tb.x, y: it.y + tb.y, w: tb.w, h: tb.h }
      // a sticky note's words shrink to fit: edit at the size they are drawn
      size = labelLayout({ ...it, text: ta.value || ' ' }, this.measure).size
      middle = look.valign === 'middle'
      ta.style.textAlign = look.align
    }
    const p = this.toScreen({ x: box.x, y: box.y })
    ta.style.width = `${Math.max(40, box.w * z)}px`
    ta.style.font = `${look.bold ? 600 : 400} ${size * z}px/${LINE_HEIGHT} ${FONT}`
    ta.style.color = /^#[0-9a-fA-F]{3,8}$/.test(look.color) ? look.color : ''
    ta.style.height = '0'
    const h = Math.max(ta.scrollHeight, size * z * LINE_HEIGHT)
    ta.style.height = `${h}px`
    ta.style.left = `${p.x - (Math.max(40, box.w * z) - box.w * z) / 2}px`
    ta.style.top = `${middle ? p.y + (box.h * z - h) / 2 : p.y}px`
  }

  private closeEditor(commit: boolean): void {
    const ed = this.editing
    if (!ed) return
    this.editing = null
    const value = ed.ta.value.replace(/\r\n?/g, '\n').replace(/\s+$/, '')
    ed.ta.remove()
    this.nodes.get(ed.id)?.classList.remove('d-editing')
    const it = itemOf(this.page, ed.id)
    if (commit && it && (it.text ?? '') !== value) {
      this.store.change(() => {
        if (value) it.text = value
        else delete it.text
        // free text grows to hold what was typed; it is never clipped by its own box
        if (isShape(it) && it.kind === 'text') {
          const l = labelLayout(it, this.measure)
          it.h = Math.max(it.h, Math.ceil(l.lines.length * l.lineHeight + 8))
        }
      })
    }
    // free text nobody typed into is not left behind as an invisible box
    if (it && isShape(it) && it.kind === 'text' && !it.text) {
      this.store.change(() => removeItems(this.page, new Set([it.id])))
    }
    this.paintOverlay()
  }

  // ───────────────────────────────────────────────────────────── commands

  deleteSelection(): void {
    const ids = new Set([...this.store.selection].filter((id) => !itemOf(this.page, id)?.locked))
    if (!ids.size) return
    this.store.change(() => removeItems(this.page, ids, (edge, end) => { const r = this.routeOf(edge); return end === 'from' ? r.a : r.b }))
    this.store.select([])
  }

  duplicateSelection(): void {
    const ids = this.withMembers(this.store.selection)
    if (!ids.size) return
    let made: string[] = []
    this.store.change(() => { made = duplicateItems(this.page, ids, GRID * 3, GRID * 3) })
    this.store.select(made)
  }

  restackSelection(to: 'front' | 'back'): void {
    const ids = this.store.selection
    if (ids.size) this.store.change(() => { restack(this.page, ids, to) })
  }

  nudge(dx: number, dy: number): void {
    const ids = this.withMembers(this.store.selection)
    if (ids.size) this.store.change(() => moveItems(this.page, ids, dx, dy), 'nudge')
  }

  /** Turn each selected shape about its own middle. */
  rotate(by: number): void {
    const ids = this.store.selection
    this.store.change(() => {
      for (const s of this.page.shapes) {
        if (isShape(s) && ids.has(s.id) && !s.locked && s.kind !== 'frame') this.setRot(s, (s.rot ?? 0) + by)
      }
    }, 'rotate')
  }

  /** Select the next (or previous) connector: first one on the selected shape,
   *  then through the page. Tab walks only shapes. */
  walkConnectors(back: boolean): void {
    const edges = this.page.shapes.filter(isEdge)
    if (!edges.length) return
    const one = this.single()
    let at = one ? edges.findIndex((e) => e.id === one.id) : -1
    if (at >= 0) at = (at + (back ? -1 : 1) + edges.length) % edges.length
    else at = Math.max(0, one ? edges.findIndex((e) => e.from.el === one.id || e.to.el === one.id) : 0)
    this.store.select([edges[at].id])
    this.reveal(edges[at].id)
  }

  /** The waypoint the keyboard acts on, if it still exists. */
  private activeWay(): { edge: Edge; i: number } | null {
    const one = this.single()
    if (!this.way || !one || !isEdge(one) || one.id !== this.way.id || one.locked) return null
    return this.way.i * 2 + 1 < (one.pts?.length ?? 0) ? { edge: one, i: this.way.i } : null
  }

  private setWay(to: { id: string; i: number } | null): void {
    this.way = to
    const on = this.activeWay()
    if (on) this.live.textContent = t('Waypoint {n} of {total}', { n: String(on.i + 1), total: String((on.edge.pts?.length ?? 0) / 2) })
    else this.announceSelection()
    this.paintOverlay()
  }

  /** The selected connector's next waypoint; after the last, none. */
  walkWaypoints(): void {
    const one = this.single()
    if (!one || !isEdge(one) || !one.pts?.length) return
    const i = (this.activeWay()?.i ?? -1) + 1
    this.setWay(i * 2 < one.pts.length ? { id: one.id, i } : null)
  }

  /** A new waypoint halfway along the selected connector's longest run. */
  addWaypoint(): void {
    const one = this.single()
    if (!one || !isEdge(one) || one.locked || this.store.readOnly) return
    const { flat, b } = this.routeOf(one)
    const total = alongRoute(flat, b, 0)
    if (!(total > 0)) return
    const pts = one.pts ?? []
    const stops = [0]
    for (let i = 0; i + 1 < pts.length; i += 2) stops.push(alongRoute(flat, { x: pts[i], y: pts[i + 1] }, stops[stops.length - 1]))
    stops.push(total)
    let i = 0
    for (let k = 1; k < stops.length - 1; k++) if (stops[k + 1] - stops[k] > stops[i + 1] - stops[i]) i = k
    const p = pointAlong(flat, (stops[i] + stops[i + 1]) / 2 / total)
    this.store.change(() => { one.pts = [...pts.slice(0, i * 2), snapV(p.x, false), snapV(p.y, false), ...pts.slice(i * 2)] })
    this.setWay({ id: one.id, i })
  }

  private removeWay(): void {
    const on = this.activeWay()
    if (!on) return
    this.store.change(() => {
      const pts = [...on.edge.pts!]
      pts.splice(on.i * 2, 2)
      if (pts.length) on.edge.pts = pts
      else delete on.edge.pts
    })
    this.setWay(null)
  }

  private nudgeWay(dx: number, dy: number): void {
    const on = this.activeWay()
    if (!on) return
    this.store.change(() => {
      const pts = [...on.edge.pts!]
      pts[on.i * 2] += dx
      pts[on.i * 2 + 1] += dy
      on.edge.pts = pts
    }, `waypoint ${on.edge.id} ${on.i}`)
  }

  /** Set (or with `undefined`, clear) properties on every selected item that
   *  the property applies to. */
  setProps(props: Record<string, unknown>, only?: (it: Item) => boolean): void {
    const sel = this.store.selection
    this.store.change(() => {
      for (const it of this.page.shapes) {
        if (!sel.has(it.id) || (only && !only(it))) continue
        for (const [k, v] of Object.entries(props)) {
          if (v === undefined) delete (it as Record<string, unknown>)[k]
          else (it as Record<string, unknown>)[k] = v
        }
      }
    })
  }

  selectAll(): void {
    this.store.select(this.page.shapes.filter((s) => !s.locked).map((s) => s.id))
  }

  /** Shapes in reading order: top to bottom, then left to right. What Tab walks. */
  readingOrder(): Shape[] {
    return this.page.shapes.filter(isShape).sort((a, b) => (Math.round(a.y / 40) - Math.round(b.y / 40)) || a.x - b.x || a.y - b.y)
  }

  /** Bring an item into view if it is not already wholly on screen. */
  reveal(id: string): void {
    const it = itemOf(this.page, id)
    if (!it) return
    const b = this.boundsOf(it)
    const v = this.viewBox()
    if (b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h) return
    if (b.w > v.w || b.h > v.h) { this.fit(b); return }
    this.setCamera({ x: b.x + b.w / 2 - v.w / 2, y: b.y + b.h / 2 - v.h / 2, z: this.cam.z })
  }

  /** The selection as clipboard text: our own JSON, tagged so a paste can tell
   *  it from ordinary text. */
  copyText(): string {
    const ids = this.withMembers(this.store.selection)
    for (const e of this.page.shapes) if (isEdge(e) && this.store.selection.has(e.id)) ids.add(e.id)
    const items = this.page.shapes.filter((s) => ids.has(s.id))
    if (!items.length) return ''
    this.clip = JSON.stringify({ __bento: 'draw-clip', v: 1, items })
    return this.clip
  }

  /** Paste clipboard text: our own items, or plain text as sticky notes, one
   *  per line, the way a list becomes a wall of notes. */
  pasteText(text: string): void {
    if (this.store.readOnly || !text.trim()) return
    const v = this.viewBox()
    const cx = v.x + v.w / 2, cy = v.y + v.h / 2
    let clipItems: Item[] | null = null
    if (text.startsWith('{"__bento":"draw-clip"')) {
      try {
        const c = JSON.parse(text) as { items?: unknown }
        if (Array.isArray(c.items)) clipItems = c.items.filter((x): x is Item => !!x && typeof x === 'object' && typeof (x as Item).id === 'string' && typeof (x as Item).kind === 'string')
      } catch { /* not ours after all: falls through to plain text */ }
    }
    let made: string[] = []
    if (clipItems) {
      const items = clipItems
      const page = this.page
      // land them in a scratch page first, so duplicateItems can re-id and
      // re-glue them exactly as a duplicate does
      const scratch: Page = { id: 'clip', name: '', shapes: JSON.parse(JSON.stringify(items)) as Item[] }
      const clean = scratch.shapes.filter((s) => isEdge(s)
        ? !!s.from && !!s.to && typeof s.from === 'object' && typeof s.to === 'object'
        : [s.x, s.y, s.w, s.h].every((n) => typeof n === 'number' && Number.isFinite(n)) && s.w > 0 && s.h > 0)
      scratch.shapes = clean
      const b = itemsBounds(scratch, routerFor(scratch.shapes, this.store.doc.router))
      const dx = b ? snapV(cx - (b.x + b.w / 2), this.snap) : 0
      const dy = b ? snapV(cy - (b.y + b.h / 2), this.snap) : 0
      const ids = new Set(clean.map((s) => s.id))
      this.store.change(() => {
        const copies = duplicateItems(scratch, ids, dx, dy)
        const fresh = scratch.shapes.filter((s) => copies.includes(s.id))
        // an end glued to something that was not copied becomes a free point
        const have = new Set(fresh.map((s) => s.id))
        for (const s of fresh) if (isEdge(s)) for (const k of ['from', 'to'] as const) if (s[k].el && !have.has(s[k].el!)) s[k] = { x: s[k].x ?? 0, y: s[k].y ?? 0 }
        page.shapes.push(...fresh)
        made = copies
      })
    } else {
      const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 200)
      const cols = Math.ceil(Math.sqrt(lines.length))
      const k = kindOf('sticky')
      const gap = GRID * 2
      const x0 = snapV(cx - (cols * (k.w + gap) - gap) / 2, true)
      const y0 = snapV(cy - (Math.ceil(lines.length / cols) * (k.h + gap) - gap) / 2, true)
      this.store.change(() => {
        lines.forEach((line, i) => {
          const s: Shape = { id: uid('s'), kind: 'sticky', x: x0 + (i % cols) * (k.w + gap), y: y0 + Math.floor(i / cols) * (k.h + gap), w: k.w, h: k.h, text: line.slice(0, 2000) }
          this.page.shapes.push(s)
          made.push(s.id)
        })
      })
    }
    this.store.select(made)
  }

  /** The page (or the selection) as a standalone SVG document. */
  exportSvg(selectionOnly = false): string {
    const ids = selectionOnly && this.store.selection.size ? this.withMembers(this.store.selection) : undefined
    if (ids) for (const id of this.store.selection) ids.add(id)
    return pageSvg(this.page, (e) => this.routeOf(e), this.measure, {
      ids, bg: this.page.bg ?? null, title: `${this.store.doc.title} · ${this.page.name}`,
    }).svg
  }

  stats(): { items: number; mounted: number; zoom: number } {
    return { items: this.page.shapes.length, mounted: this.nodes.size, zoom: this.cam.z }
  }

  // ─────────────────────────────────────────── connecting by keyboard
  // Shift+C on a selected shape: a connect cursor walks the shapes it could go
  // to (Tab in keylink.ts's order, arrows by direction), Enter makes a glued
  // elbow connector in one undo step and selects where it went, so the next
  // Shift+C carries on from there; Shift+Enter makes it the other way round;
  // Escape gives up. Each key says one thing in the live region.

  private say(text: string): void { this.live.textContent = text }

  /** "Connect to Charge card, Process", and whether it is already joined. */
  private linkPhrase(to: Shape): string {
    const base = t('Connect to {name}', { name: nameAndKind(to) })
    return this.link && joinedTo(this.page, this.link.from).has(to.id) ? `${base}, ${t('already connected')}` : base
  }

  /** Start connecting from the one selected shape. */
  startLink(): void {
    if (this.store.readOnly) { this.say(t('This drawing is read-only')); return }
    const one = this.single()
    if (!one || !isShape(one) || !linkable(one)) { this.say(t('Select one shape to connect from')); return }
    const first = linkTargets(this.page, one.id)[0]
    if (!first) { this.say(t('Nothing to connect {name} to', { name: nameOf(one) })); return }
    if (this.drag) this.cancelDrag()
    if (this.tool.t !== 'select') this.setTool({ t: 'select' })
    this.way = null
    this.link = { from: one.id, to: first.id }
    this.reveal(first.id)
    this.paintOverlay()
    this.say(`${t('Connecting from {name}.', { name: nameOf(one) })} ${t('Tab or the arrow keys choose a shape, Enter connects, Escape cancels.')} ${this.linkPhrase(first)}`)
  }

  /** Leave the mode; `aloud` says so (Escape), a pointer or a blur does not. */
  endLink(aloud: boolean): void {
    if (!this.link) return
    this.link = null
    this.paintOverlay()
    if (aloud) this.say(t('Connecting cancelled'))
  }

  /** A key while connecting. False lets the canvas have it (a command with
   *  Ctrl, Cmd or Alt ends the mode first, so undo or save still work). */
  private linkKey(e: KeyboardEvent): boolean {
    const l = this.link!
    const key = e.key
    if (e.metaKey || e.ctrlKey || e.altKey) { this.endLink(false); return false }
    if (key === 'Escape') { this.linkHeld = key; this.endLink(true); return true }
    if (key === 'Enter') { this.linkHeld = key; this.commitLink(e.shiftKey); return true }
    const cands = linkTargets(this.page, l.from)
    const at = cands.findIndex((s) => s.id === l.to)
    let next: Shape | null | undefined
    if (key === 'Tab') next = cands[(at + (e.shiftKey ? -1 : 1) + cands.length) % cands.length]
    else if (wayOfKey(key)) {
      const from = shapeOf(this.page, l.to) ?? shapeOf(this.page, l.from)
      next = from ? stepTarget(cands, from, wayOfKey(key)!) : null
      if (!next) { this.say(t('No shape that way')); return true }
    } else {
      // a bare modifier is part of a chord to come; anything else is not a
      // key of this mode, and must not act on the shape behind it (Delete)
      if (!['Shift', 'Control', 'Meta', 'Alt', 'CapsLock'].includes(key)) this.say(t('Tab or the arrow keys choose a shape, Enter connects, Escape cancels.'))
      return true
    }
    if (!next) return true
    l.to = next.id
    this.reveal(next.id)
    this.paintOverlay()
    this.say(this.linkPhrase(next))
    return true
  }

  /** Make the connector, glued at both ends as a pointer makes it. */
  private commitLink(reverse: boolean): void {
    const l = this.link
    const a = l && shapeOf(this.page, l.from), b = l && shapeOf(this.page, l.to)
    this.link = null
    if (!a || !b || this.store.readOnly) { this.paintOverlay(); return }
    const [src, dst] = reverse ? [b, a] : [a, b]
    const edge: Edge = { id: uid('e'), kind: 'edge', from: { el: src.id }, to: { el: dst.id } }
    // a glued end keeps where it was drawn, for the day its shape is gone
    const r = this.route(edge)
    edge.from = { el: src.id, x: Math.round(r.a.x), y: Math.round(r.a.y) }
    edge.to = { el: dst.id, x: Math.round(r.b.x), y: Math.round(r.b.y) }
    this.store.change(() => { this.page.shapes.push(edge) })
    this.hush = true
    try { this.store.select([b.id]) } finally { this.hush = false }
    this.paintOverlay()
    this.say(t('Connected {a} to {b}', { a: nameOf(src), b: nameOf(dst) }))
  }

  /** `I`: what the selection is connected to, said once. */
  sayLinks(): void {
    const sel = this.store.selection
    const one = this.single()
    if (!one) { this.say(sel.size > 1 ? t('{n} items selected', { n: String(sel.size) }) : t('Select a shape or a connector to hear its connections')); return }
    this.say(isEdge(one) ? describeEdge(this.page, one) : describeLinks(this.page, one))
  }

  /** The connect cursor, in screen pixels: dashed outlines on the shapes in
   *  view it could go to, the one it is on, the line it would draw, and a
   *  chip naming it. Numbers only; the chip's words go in as text. */
  private linkMarks(): string {
    const l = this.link
    const from = l && shapeOf(this.page, l.from)
    let to = l && shapeOf(this.page, l.to)
    // the cursor's shape went (a peer, a script): the next one, said aloud, so
    // Enter never connects to a shape other than the one last named; or none
    if (l && from && !to) { to = linkTargets(this.page, from.id)[0] ?? null; if (to) { l.to = to.id; this.say(this.linkPhrase(to)) } }
    if (!l || !from || !to) {
      if (l) this.say(t('Connecting cancelled'))
      this.link = null
      this.linkChip?.remove()
      this.linkChip = null
      return ''
    }
    const z = this.cam.z
    const mark = (s: Shape, cls: string): string => {
      const p = this.toScreen({ x: s.x, y: s.y })
      const rot = s.rot ? ` transform="rotate(${s.rot} ${p.x + (s.w * z) / 2} ${p.y + (s.h * z) / 2})"` : ''
      return `<rect class="${cls}" x="${p.x - 4}" y="${p.y - 4}" width="${s.w * z + 8}" height="${s.h * z + 8}" rx="6"${rot}/>`
    }
    let out = ''
    const byId = this.byId()
    let n = 0
    for (const id of this.grid.query(this.viewBox())) {
      const s = byId.get(id)
      if (!s || !isShape(s) || s.id === from.id || s.id === to.id || !linkable(s)) continue
      if (++n > 400) break // a crowded view: the cursor is what matters
      out += mark(s, 'd-cand')
    }
    const routed = this.route({ id: '', kind: 'edge', from: { el: from.id }, to: { el: to.id } })
    out += `<polyline class="d-ghost" points="${routed.flat.map((p) => { const q = this.toScreen(p); return `${q.x},${q.y}` }).join(' ')}"/>`
    out += mark(to, 'd-link-to')
    if (!this.linkChip) {
      this.linkChip = document.createElement('div')
      this.linkChip.className = 'd-link-chip'
      this.linkChip.setAttribute('aria-hidden', 'true')
      this.root.append(this.linkChip)
    }
    const name = document.createElement('b')
    name.textContent = nameOf(to)
    const keys = document.createElement('span')
    keys.textContent = t('Enter connects · Esc cancels')
    this.linkChip.replaceChildren(name, keys)
    const a = this.toScreen({ x: to.x, y: to.y })
    const below = a.y - 34 < 4
    this.linkChip.style.left = `${clamp(a.x - 4, 4, Math.max(4, this.root.clientWidth - this.linkChip.offsetWidth - 4))}px`
    this.linkChip.style.top = `${below ? a.y + to.h * z + 10 : a.y - 34}px`
    return out
  }

  // ───────────────────────────────────────────────────────────── keyboard

  private onKey(e: KeyboardEvent): void {
    if (e.target === this.editing?.ta) return
    if (this.linkHeld) { if (e.repeat && e.key === this.linkHeld) { e.preventDefault(); e.stopPropagation(); return } this.linkHeld = '' }
    if (this.link && this.linkKey(e)) { e.preventDefault(); e.stopPropagation(); return }
    const mod = e.metaKey || e.ctrlKey
    const key = e.key
    const done = (): void => { e.preventDefault(); e.stopPropagation() }
    if (key === ' ') { this.spaceDown = true; this.setCursor(); done(); return }
    if (key === 'Escape') {
      if (this.drag) this.cancelDrag()
      else if (this.tool.t !== 'select') this.setTool({ t: 'select' })
      else if (this.activeWay()) this.setWay(null)
      else this.store.select([])
      done(); return
    }
    if (mod && key.toLowerCase() === 'a') { this.selectAll(); done(); return }
    if (mod && key.toLowerCase() === 'd') { this.duplicateSelection(); done(); return }
    if (mod && (key === '=' || key === '+')) { this.zoomAt(this.cam.z * 1.25); done(); return }
    if (mod && key === '-') { this.zoomAt(this.cam.z / 1.25); done(); return }
    if (mod && key === '0') { this.zoomAt(1); done(); return }
    if (mod || e.altKey) return
    if ((key === 'Delete' || key === 'Backspace') && this.activeWay()) { this.removeWay(); done(); return }
    if (key === ',' || key === '.') { this.rotate(key === ',' ? -15 : 15); done(); return }
    if (key === '<' || key === '>') { this.rotate(key === '<' ? -1 : 1); done(); return }
    if (key.toLowerCase() === 'e') { this.walkConnectors(e.shiftKey); done(); return }
    if (key.toLowerCase() === 'w') { if (e.shiftKey) this.addWaypoint(); else this.walkWaypoints(); done(); return }
    if (key === 'Delete' || key === 'Backspace') { this.deleteSelection(); done(); return }
    if (key === 'Enter' && this.tool.t === 'place' && !this.store.readOnly) {
      // a shape chosen by keyboard has no pointer to say where
      const v = this.viewBox()
      this.place(this.tool.kind, { x: v.x + v.w / 2, y: v.y + v.h / 2 }, this.snap)
      done(); return
    }
    if (key === 'Enter' || key === 'F2') {
      const one = this.single()
      if (one) { this.editText(one.id); done() }
      return
    }
    if (key === 'Tab') {
      const order = this.readingOrder()
      if (!order.length) return
      const cur = this.single()
      const at = cur ? order.findIndex((s) => s.id === cur.id) : -1
      const next = at + (e.shiftKey ? -1 : 1)
      // off either end, Tab leaves the canvas, so the page stays walkable
      if (next < 0 || next >= order.length) { this.store.select([]); return }
      this.store.select([order[next].id])
      this.reveal(order[next].id)
      done(); return
    }
    if (key.startsWith('Arrow')) {
      const step = e.shiftKey ? 1 : GRID
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
      if (this.activeWay()) this.nudgeWay(dx, dy)
      else if (this.store.selection.size) this.nudge(dx, dy)
      else this.setCamera({ x: this.cam.x + dx * 6, y: this.cam.y + dy * 6, z: this.cam.z })
      done(); return
    }
    if (key === ']') { this.restackSelection('front'); done(); return }
    if (key === '[') { this.restackSelection('back'); done(); return }
    if (key.toLowerCase() === 'c' && e.shiftKey) { this.startLink(); done(); return }
    if (key.toLowerCase() === 'i' && !e.shiftKey) { this.sayLinks(); done(); return }
    if (key === '1') { this.fit(); done(); return }
    if (key === '2') { if (this.store.selection.size) this.fit(this.contentBounds(this.store.selection)); done(); return }
    const tools: Record<string, Tool> = {
      v: { t: 'select' }, h: { t: 'pan' }, r: { t: 'place', kind: 'rect' }, o: { t: 'place', kind: 'ellipse' },
      d: { t: 'place', kind: 'diamond' }, n: { t: 'place', kind: 'sticky' }, t: { t: 'place', kind: 'text' },
      f: { t: 'place', kind: 'frame' }, c: { t: 'edge' }, l: { t: 'edge' },
    }
    const tool = tools[key.toLowerCase()]
    if (tool && !this.store.readOnly) { this.setTool(tool); done() }
  }
}
