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
import { filled, kindOf, lookOf, newShape, textBoxOf } from './kinds.ts'
import { distToRoute, pointAlong, routeEdge } from './router.ts'
import { anchorOf, sinCos } from './router2.ts'
import { routerFor } from './scene.ts'
import { expandGroups, groupMembers, wholeGroup } from './arrange.ts'
import { Grid } from './spatial.ts'
import { snapToGuides, type Snap } from './guides.ts'
import { FONT, LINE_HEIGHT, edgeMarkup, itemsBounds, labelLayout, pageSvg, shapeMarkup, type Measure } from './svg.ts'
import { t } from './i18n.ts'
import { dropBox, linkedShapes, panToShow, quickBox, quickConnect, quickable, sideOfKey, toward, turnSide } from './quick.ts'
import { inkTouches } from './ink.ts'
import { InkTools, isInkTool, type InkTool } from './inktools.ts'
import { AssetUrls } from './imagein.ts'
import { assetRefs, captionBounds, lockAspect } from './images.ts'
import { POINTER_FRESH_MS, freeSpot, overlaps } from './place.ts'
import { editAt, inToken, lettersOf, placeByText, placeEdit, rebaseText } from './textmerge.ts'
import type { Letter } from './textmerge.ts'
import { tokenize } from './sync/crdt.ts'
import { describeEdge, describeLinks, joinedTo, linkable, linkTargets, nameAndKind, nameOf, stepTarget, wayOfKey } from './keylink.ts'
import { DropPicker, recentKinds, rememberKind } from './droppicker.ts'
import { dropConnect, dropEnd, kindDropBox, pickable, pickerKinds, stillThere } from './drop.ts'

import { voterId, voteTotal } from './workshop.ts'

export type Tool = { t: 'select' } | { t: 'pan' } | { t: 'place'; kind: string } | { t: 'edge' } | InkTool
  /** dot voting (workshopui.ts takes the clicks on shapes; empty paper pans) */
  | { t: 'vote' }

export interface Camera { x: number; y: number; z: number }

/** The label being typed into, and the text box over it. */
interface Editing {
  id: string
  ta: HTMLTextAreaElement
  /** what the label said when it was opened */
  base: string
  /** what the text box and the model last agreed on */
  seen: string
  /** this person changed it */
  typed: boolean
  /** they did since the engine last looked */
  unsent: boolean
  composing: boolean
  /** typed inside a "<…>" and not taken yet (takeLabel) */
  held: boolean
  /** the caret after the last letter typed */
  at: number
  /** the letters of `seen`, from just before somebody else's change or the
   *  start of a composition */
  letters?: Letter[]
  /** where the label is on the page */
  box?: Box
}

/** What the canvas asks the sync session about a label (main.ts). */
export interface Labels {
  /** send what was changed since it last looked, now */
  flush(): void
  /** the letters of an item's label, by id; undefined when none is known yet */
  toks(pageId: string, id: string): readonly Letter[] | undefined
}

/** A label as a text box holds it. */
const lines = (s: string | undefined): string => (typeof s === 'string' ? s : '').replace(/\r\n?/g, '\n')

export interface CanvasHooks {
  /** the tool changed (a placed shape returns to Select) */
  onTool(tool: Tool): void
  /** the camera moved or zoomed */
  onCamera(cam: Camera): void
  /** a key the canvas's own state does not decide: the commands' (commands.ts).
   *  True when it was taken. */
  onKey?(e: KeyboardEvent): boolean
  /** a label was committed: called inside that change, so what it does to
   *  the page (a mind-map topic fitting its words) is the same undo step */
  onLabel?(id: string): void
  /** something happened to what this person is doing that they must be told */
  onSay?(text: string): void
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
  /** `quick`: an arrow that also adds a connected copy (quick.ts) */
  | { k: 'connect'; side: Side; x: number; y: number; quick?: string }
  | { k: 'end'; which: 'from' | 'to'; x: number; y: number }
  | { k: 'rotate'; x: number; y: number }
  /** waypoint `i` of the selected connector; `add` puts a new one there */
  | { k: 'way'; i: number; add: boolean; x: number; y: number }

type Drag =
  | { k: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { k: 'marquee'; a: Pt; b: Pt; add: boolean }
  | { k: 'move'; start: Pt; ids: Set<string>; lead: Shape | null; orig: Map<string, string>; moved: boolean; picked: string | null; toggle: boolean
      /** for smart guides, taken when the drag starts moving: the selection's
       *  box, and the boxes of the shapes on screen that are not moving */
      guide?: { box: Box; others: Box[] } | null }
  | { k: 'resize'; id: string; dir: Dir; orig: Shape; start: Pt }
  | { k: 'connect'; edge: Edge; fresh: boolean; which: 'from' | 'to'; orig: string | null; quick?: { src: string; side: Side; p: Pt } }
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
  /** the pen, the highlighter, the eraser and the lasso (inktools.ts) */
  readonly ink: InkTools
  /** gives a new shape or connector the viewer's style (stylebar.ts) */
  decorate: ((it: Item) => void) | null = null
  /** an SVG export carries the dot votes (workshop.ts); the reader's choice */
  exportVotes = false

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
  /** what the smart guides show while a move holds to them */
  private snapped: Snap | null = null
  /** smart guides while dragging (Alt suspends them, as it does the grid) */
  guides = true
  private hover: string | null = null
  /** the quick-connect arrow under the pointer: its copy is previewed */
  private quickHover: { src: string; side: Side } | null = null
  /** an arrow let go on empty paper: the kind picker is open (drop.ts) */
  private drop: { src: string; side: Side; p: Pt; edge: Edge; kind: string; clear: number; picker: DropPicker | null } | null = null
  /** a finger is the pointer: the arrows are drawn larger */
  private coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  private target: string | null = null
  /** the waypoint the keyboard acts on; only meaningful through `activeWay()` */
  private way: { id: string; i: number } | null = null
  /** fingers on the canvas now, by pointer id */
  private touches = new Map<number, Pt>()
  /** `base`: the label as it was when the box opened (textmerge.ts) */
  private editing: Editing | null = null
  /** the sync session's side of a label being typed (main.ts); null in a copy
   *  that sends nothing */
  labels: Labels | null = null
  private docShown: unknown = null
  private spaceDown = false
  private cullQueued = false
  private pageShown = ''
  private clip = ''
  /** id → item for the page shown; dropped whenever the model may have moved */
  private lookup: Map<string, Item> | null = null
  /** the pictures, as blob: URLs (imagein.ts) */
  private urls = new AssetUrls(() => this.store.doc.assets)
  /** the markup each shape's node holds, so a move does not set it again */
  private drawn = new WeakMap<SVGSVGElement, string>()
  /** what Find matched on this page: each gets a ring (findbar.ts) */
  private found: ReadonlySet<string> = new Set()
  /** connecting by keyboard (Shift+C): from the selected shape to the cursor's */
  private link: { from: string; to: string } | null = null
  private linkChip: HTMLElement | null = null
  /** a selection made by an action that says its own words: not announced */
  private hush = false
  /** the Enter or Escape that ended connecting: its auto-repeat is not a new
   *  press, so holding it never opens the label editor or drops the selection */
  private linkHeld = ''

  constructor(private store: Store, host: HTMLElement, private hooks: CanvasHooks) {
    store.dropGesture = () => { if (!this.busy && !this.ink.busy) { this.closeEditor(true); return false } this.cancelDrag(); return true }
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
    this.ink = new InkTools({
      root, store,
      zoom: () => this.cam.z,
      toPage: (x, y) => this.toPage(x, y),
      toScreen: (p) => this.toScreen(p),
      query: (b) => this.grid.query(b),
      item: (id) => this.byId().get(id),
      routeOf: (e) => this.routeOf(e),
      node: (id) => this.nodes.get(id),
      select: () => this.setTool({ t: 'select' }),
    })

    root.addEventListener('pointerdown', (e) => this.onDown(e))
    root.addEventListener('pointermove', (e) => this.onMove(e))
    root.addEventListener('pointerup', (e) => this.onUp(e))
    root.addEventListener('pointercancel', (e) => { this.touches.delete(e.pointerId); this.cancelDrag() })
    root.addEventListener('dblclick', (e) => this.onDouble(e))
    root.addEventListener('wheel', (e) => this.onWheel(e), { passive: false })
    root.addEventListener('keydown', (e) => this.onKey(e))
    root.addEventListener('keyup', (e) => { if (e.key === ' ') { this.spaceDown = false; this.setCursor() } })
    root.addEventListener('contextmenu', (e) => e.preventDefault())
    root.addEventListener('pointerleave', () => { if (this.setQuickHover(null)) this.paintOverlay() })
    // where the pointer last was over the canvas: what is pasted lands there (placeFor)
    const point = (e: PointerEvent): void => { this.pointer = { x: e.clientX, y: e.clientY, t: performance.now() } }
    root.addEventListener('pointermove', point)
    root.addEventListener('pointerdown', point)
    root.addEventListener('pointerleave', () => { this.pointer = null })
    // a pointer, or focus going elsewhere, ends connecting by keyboard
    root.addEventListener('pointerdown', () => this.endLink(false), true)
    root.addEventListener('focusout', () => this.endLink(false))
    new ResizeObserver(() => { this.applyCamera() }).observe(root)

    store.on('doc', () => this.onDoc())
    store.on('view', () => this.onView())
    store.on('remote', () => this.onRemote())
    store.on('marking', () => { const ed = this.editing; if (ed && !ed.composing && !ed.held) ed.letters = this.lettersNow(ed) })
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

  /** The pointer over the canvas, in client px, and when it was there. */
  private pointer: { x: number; y: number; t: number } | null = null

  /** Where a `w` × `h` group that is added without a place lands (its
   *  centre, on the page): under the pointer when it moved over the canvas
   *  lately, else the free spot nearest the middle of the view and wholly
   *  in it, else the middle (place.ts). */
  placeFor(w: number, h: number): Pt {
    const p = this.pointer
    const r = this.root.getBoundingClientRect()
    if (p && performance.now() - p.t < POINTER_FRESH_MS && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom) return this.toPage(p.x, p.y)
    const v = this.viewBox()
    // a spot off screen is no spot: the reader would see nothing arrive, so
    // only spots wholly in view count, and with none the middle is used
    const out = (b: Box): boolean => b.x < v.x || b.y < v.y || b.x + b.w > v.x + v.w || b.y + b.h > v.y + v.h
    return freeSpot({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, w, h, (b) => out(b) || this.shapesNear(b).some((s) => overlaps(shapeBounds(s), b)))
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
    this.ink.paint()
    this.placeEditor()
    this.placeDrop()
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
    // a picture's caption hangs below it, and turns with it
    if (it.kind === 'image' && it.text) return unionBox([b, grow(captionBounds(it, this.captionDepth(it)), 4)])!
    return b
  }

  /** How far under a picture its caption reaches: every line, wrapped ones too. */
  private captionDepth(s: Shape): number {
    const l = labelLayout(s, this.measure)
    return Math.max(0, l.y0 - s.h) + l.lines.length * l.lineHeight
  }

  /** Start again from the model: a page switch, an undo of the page list, a
   *  replaced document. */
  rebuild(): void {
    // a label being typed in the same drawing, on a page still shown, goes on
    if (!(this.editing && this.docShown === this.store.doc && this.store.pageId === this.pageShown && itemOf(this.page, this.editing.id))) this.closeEditor(false)
    this.closeDrop(false)
    this.drag = null
    // a stroke, an eraser drag or a lasso belongs to the page it began on
    this.ink.cancel()
    this.ghost = null
    this.hover = null
    this.way = null
    this.endLink(false)
    this.remount()
  }

  /** The page's colour, which is not one of its items. */
  private paintPaper(): void {
    const bg = this.page.bg
    this.root.style.backgroundColor = bg && /^#[0-9a-fA-F]{3,8}$/.test(bg) ? bg : PAPER
  }

  /** Every item of the page drawn again from the model. What this person is in
   *  the middle of (a label, a stroke, a drag, an open picker) is no item, and
   *  carries on. */
  private remount(): void {
    for (const n of this.nodes.values()) n.remove()
    this.lookup = null
    this.nodes.clear()
    this.routes.clear()
    this.reaches.clear()
    this.grid.clear()
    this.z.clear()
    const page = this.page
    this.pageShown = page.id
    this.docShown = this.store.doc
    this.paintPaper()
    page.shapes.forEach((it, i) => this.z.set(it.id, i))
    // shapes first: an edge's bounds need its route, and a route needs shapes
    for (const it of page.shapes) if (isShape(it)) this.grid.set(it.id, this.boundsOf(it))
    for (const it of page.shapes) if (isEdge(it)) this.grid.set(it.id, this.boundsOf(it))
    this.cull()
    if (this.editing) {
      this.nodes.get(this.editing.id)?.classList.add('d-editing')
      this.placeEditor()
    }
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
    this.followDrop()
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

  /** Somebody else changed the drawing (store.ts 'remote'): redraw what moved,
   *  and let go of a gesture whose item they deleted. A gesture on what still
   *  exists runs on; it commits as this person's change on release. */
  private onRemote(): void {
    this.keepWords()
    const c = this.store.lastChange
    const d = this.drag
    const on = (id: string): boolean => !!itemOf(this.page, id)
    if (d && ((d.k === 'resize' || d.k === 'rotate' || d.k === 'way') && !on(d.id) || (d.k === 'connect' && !d.fresh && !on(d.edge.id)))) {
      this.drag = null
      this.ghost = null
      this.target = null
      this.setCursor()
    }
    // A move puts its items back where they started on every frame and moves
    // them from there: what somebody else changed on them meanwhile goes into
    // that starting point, or the next frame would undo it.
    if (d?.k === 'move' && c.keys) {
      for (const [id, json] of [...d.orig]) {
        const it = itemOf(this.page, id)
        if (!it) { d.orig.delete(id); continue }
        const ks = c.keys.get(id)
        if (!ks?.size) continue
        const o = JSON.parse(json) as Record<string, unknown>
        const now = it as Record<string, unknown>
        for (const k of ks) { if (k in now) o[k] = now[k]; else delete o[k] }
        d.orig.set(id, JSON.stringify(o))
      }
    }
    // Only the page this tab is on being deleted ends what this person is in
    // the middle of. Its colour or its name changing, or other pages coming,
    // going and moving, end nothing.
    if (this.store.pageId !== this.pageShown) { this.rebuild(); return }
    this.followLabel()
    if (c.look) this.paintPaper()
    if (c.full) { this.remount(); return } // this page went and came back in one change
    // a picture that has come changes no item, and has to be drawn in those that name it
    const came = [...this.nodes.keys()].filter((id) => this.noPicture.has(id) && this.pictureHere(itemOf(this.page, id)))
    if (came.length) this.refresh(new Set(came))
    if (c.ids.size || c.order) { this.onDoc(); return }
    this.paintOverlay()
  }

  /** items drawn without the picture they name */
  private noPicture = new Set<string>()
  private pictureHere(it: Item | undefined): boolean {
    const a = this.store.doc.assets
    return it?.kind === 'image' && typeof it.src === 'string' && !!a && Object.hasOwn(a, it.src)
  }

  private onView(): void {
    this.keepWords()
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
    // svg.ts escapes every character that comes from the drawing
    const markup = shapeMarkup(it, this.measure, this.urls.href, { votes: true, me: voterId(), missing: t('This picture is not in this copy. It appears when somebody who has it opens the document too.') })
    if (it.kind === 'image' && !this.pictureHere(it)) this.noPicture.add(it.id)
    else this.noPicture.delete(it.id)
    if (this.drawn.get(node) !== markup) { node.innerHTML = markup; this.drawn.set(node, markup) }
    const dots = voteTotal(it)
    node.setAttribute('aria-label', `${it.text?.trim() || t('(no text)')}, ${t(kindOf(it.kind).name)}${dots ? `, ${t('Dots: {n}', { n: String(dots) })}` : ''}`)
  }

  /** The colour the page is drawn on. */
  paper(): string {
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
    // a picture is hit anywhere on it, and on its caption
    if (s.kind === 'image' && s.text && x >= 0 && x <= s.w && y > s.h && y <= s.h + this.captionDepth(s)) return true
    if (x < -tol || x > s.w + tol || y < -tol || y > s.h + tol) return false
    // a stroke is hit on its line, never anywhere in its box
    if (s.kind === 'ink') return inkTouches(s, { x, y }, { x, y }, tol)
    if (s.kind === 'image') return true
    const look = lookOf(s)
    if (filled(look)) return true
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
      const quick = h.k === 'connect' && !!h.quick
      if (d <= (touch ? (quick ? 20 : 16) : quick ? 11 : h.k === 'connect' ? 9 : 8) && d < bestD) { best = h; bestD = d }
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
    if (this.found.size) out += this.foundRings()
    for (const id of sel) {
      const it = itemOf(page, id)
      if (!it) continue
      if (isEdge(it)) {
        const r = this.routeOf(it)
        const pts = r.flat.map((p) => { const q = this.toScreen(p); return `${q.x},${q.y}` }).join(' ')
        out += `<polyline class="d-sel-edge" points="${pts}"/>`
      } else out += outline(it, 'd-sel')
      // a locked item says so where it is selected: it will not move, size or turn
      if (it.locked) {
        const b = isEdge(it) ? this.routeOf(it).box : shapeBounds(it)
        const q = this.toScreen({ x: b.x + b.w, y: b.y })
        out += `<g class="d-lock" transform="translate(${q.x - 8} ${q.y - 8})"><rect width="16" height="16" rx="4"/><path d="M5.6 7.4V6a2.4 2.4 0 0 1 4.8 0v1.4M4.6 7.4h6.8v4.8H4.6z"/></g>`
      }
    }
    // a whole group is drawn as one: a dashed box around all of it
    if (wholeGroup(page, sel)) {
      const b = this.contentBounds(sel)
      if (b) {
        const a = this.toScreen({ x: b.x, y: b.y })
        out += `<rect class="d-group-box" x="${a.x - 6}" y="${a.y - 6}" width="${b.w * z + 12}" height="${b.h * z + 12}" rx="4"/>`
      }
    }
    // an open kind picker (drop.ts) is the only thing to act on
    const editable = !this.store.readOnly && this.tool.t === 'select' && !this.editing && !this.drop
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
        if (one.kind !== 'text' && one.kind !== 'ink') out += this.connectHandles(one)
      }
    } else if (!sel.size && this.hover && editable && !this.drag) {
      const s = shapeOf(page, this.hover)
      if (s && !s.locked && s.kind !== 'frame' && s.kind !== 'text' && s.kind !== 'ink') out += this.connectHandles(s)
    }
    if (this.drag?.k === 'marquee') {
      const a = this.toScreen(this.drag.a), b = this.toScreen(this.drag.b)
      out += `<rect class="d-marquee" x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(a.x - b.x)}" height="${Math.abs(a.y - b.y)}"/>`
    }
    if (this.snapped && this.drag?.k === 'move') {
      for (const l of this.snapped.lines) {
        const a = this.toScreen(l.axis === 'x' ? { x: l.at, y: l.from } : { x: l.from, y: l.at })
        const b = this.toScreen(l.axis === 'x' ? { x: l.at, y: l.to } : { x: l.to, y: l.at })
        out += `<line class="d-guide" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`
      }
      for (const g of this.snapped.gaps) {
        const a = this.toScreen(g.axis === 'x' ? { x: g.a, y: g.at } : { x: g.at, y: g.a })
        const b = this.toScreen(g.axis === 'x' ? { x: g.b, y: g.at } : { x: g.at, y: g.b })
        const t = 4
        const cap = g.axis === 'x'
          ? `M${a.x} ${a.y - t}v${t * 2}M${b.x} ${b.y - t}v${t * 2}`
          : `M${a.x - t} ${a.y}h${t * 2}M${b.x - t} ${b.y}h${t * 2}`
        out += `<path class="d-gap" d="M${a.x} ${a.y}L${b.x} ${b.y}${cap}"/>`
      }
    }
    if (this.ghost) {
      const pts = this.ghost.routed.flat.map((p) => { const q = this.toScreen(p); return `${q.x},${q.y}` }).join(' ')
      out += `<polyline class="d-ghost" points="${pts}"/>`
    }
    out += this.quickPreview()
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
      if (quickable(s) && !this.store.readOnly) {
        // an arrow: pulled, it connects; pressed, it adds a connected copy
        const on = this.quickHover?.src === s.id && this.quickHover.side === side
        const r = this.coarse ? 10 : 7
        const k = r / 7
        const deg = ({ top: -90, right: 0, bottom: 90, left: 180 } as const)[side] + (s.rot ?? 0)
        this.handles.push({ k: 'connect', side, x, y, quick: s.id })
        out += `<circle class="d-h d-h-connect d-h-quick${on ? ' on' : ''}" cx="${x}" cy="${y}" r="${r}"/>`
          + `<path class="d-h-glyph" d="M${-2.5 * k} ${-3.5 * k}L${3 * k} 0L${-2.5 * k} ${3.5 * k}Z" transform="translate(${x} ${y}) rotate(${deg})"/>`
        continue
      }
      this.handles.push({ k: 'connect', side, x, y })
      out += `<circle class="d-h d-h-connect" cx="${x}" cy="${y}" r="5"/>`
    }
    return out
  }

  /** Hover a quick arrow, or none; true when that changed. */
  private setQuickHover(to: { src: string; side: Side } | null): boolean {
    const was = this.quickHover
    if (was?.src === to?.src && was?.side === to?.side) return false
    this.quickHover = to
    return true
  }

  /** Where a quick copy would go: under the hovered arrow, or at the pointer
   *  while one is pulled over empty paper. A dashed outline, in screen px. */
  private quickPreview(): string {
    let box: Box | null = null
    const d = this.drag
    const pend = this.drop && shapeOf(this.page, this.drop.src)
    if (this.drop && pend) {
      box = kindDropBox(pend, this.drop.kind, this.drop.p, this.snap ? GRID : 0)
    } else if (d?.k === 'connect' && d.quick) {
      const src = shapeOf(this.page, d.quick.src)
      const a = this.ghost?.routed.a
      const far = a && Math.hypot(d.quick.p.x - a.x, d.quick.p.y - a.y) * this.cam.z >= 40
      if (src && far && !this.target) box = dropBox(src, d.quick.p, (v) => snapV(v, this.snap))
    } else if (!d && this.quickHover) {
      const q = this.quickHover
      const src = shapeOf(this.page, q.src)
      if (src && this.handles.some((h) => h.k === 'connect' && h.quick === q.src && h.side === q.side)) {
        box = quickBox(src, turnSide(q.side, this.quickRot(src)), this.shapesNear, linkedShapes(this.page, src.id))
      }
    }
    if (!box) return ''
    const a = this.toScreen(box)
    return `<rect class="d-quick-ghost" x="${a.x}" y="${a.y}" width="${box.w * this.cam.z}" height="${box.h * this.cam.z}" rx="3"/>`
  }

  /**
   * Quick-connect (quick.ts): a copy of `src` (default: the one selected
   * shape) toward `side`, joined to it, as one undo step; then its label is
   * edited. `box` puts the copy there instead (a drop). False when the shape
   * cannot grow one.
   */
  quickAdd(side: Side, src: Item | null = this.single(), box: Box | null = null, kind?: string): boolean {
    // not while a gesture is under way: its half-moved shapes would be
    // recorded in this step
    if (this.store.readOnly || this.drag || !quickable(src)) return false
    let made: string | null = null
    this.store.change(() => {
      const ids = { shape: uid('s'), edge: uid('e') }
      made = (box && kind ? dropConnect(this.page, src, side, kind, box, ids, this.quickRot(src)) : quickConnect(this.page, src, side, ids, this.shapesNear, box ?? undefined, this.quickRot(src))).shape.id
    })
    if (!made) return false
    this.store.select([made])
    this.editText(made)
    // the label is already open: an Enter out of habit ("Enter edits") would
    // start it with an empty line, which sinks the words half a line
    const ta = this.editing?.ta
    ta?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !ta.value) e.preventDefault() })
    this.showQuick(made)
    return true
  }

  /** Rule 4 of quick.ts: the least pan, zoom kept, that shows the new copy
   *  and its open label with a margin, above a phone's bottom bar. */
  private showQuick(id: string): void {
    const it = itemOf(this.page, id)
    if (!it) return
    const z = this.cam.z
    let b = this.boundsOf(it)
    const ta = this.editing?.id === id ? this.editing.ta.getBoundingClientRect() : null
    if (ta && ta.width) {
      const r = this.root.getBoundingClientRect()
      const x = this.cam.x + (ta.left - r.left) / z, y = this.cam.y + (ta.top - r.top) / z
      b = unionBox([b, { x, y, w: ta.width / z, h: ta.height / z }]) ?? b
    }
    const m = (this.small ? 16 : 24) / z
    const at = panToShow(this.viewBox(), b, { left: m, top: m, right: m, bottom: (this.small ? 76 : 24) / z })
    if (at.x !== this.cam.x || at.y !== this.cam.y) this.setCamera({ ...at, z })
  }

  /** The turn quick-connect reads a shape's sides by: none under rule set 1,
   *  which meets a turned shape where it would be upright. */
  private quickRot(s: Shape): number {
    return this.store.doc.router < 2 ? 0 : (s.rot ?? 0)
  }

  /**
   * Drag out to create (drop.ts): the kind picker at page point `p`, for the
   * arrow on `src`'s own side `side`; the connector to `p` stays drawn until
   * a kind is chosen or the picker is cancelled. Nothing is recorded until
   * then. False when the shape cannot grow one.
   */
  private openDrop(src: Shape, side: Side, p: Pt, edge: Edge): boolean {
    if (this.store.readOnly || !quickable(src)) return false
    this.closeDrop(false)
    this.setQuickHover(null)
    const kinds = pickerKinds(src.kind, recentKinds())
    // clear of the outline it opens with; a taller kind's may pass under it
    const st: NonNullable<Canvas['drop']> = { src: src.id, side, p, edge, kind: kinds[0], clear: kindDropBox(src, kinds[0], p, 0).h / 2, picker: null }
    this.drop = st
    st.picker = new DropPicker({
      kinds, known: pickable(src.kind), root: this.root,
      pick: (kind) => this.pickDrop(kind),
      cancel: (refocus) => this.closeDrop(refocus),
      focus: (kind) => { st.kind = kind; if (this.drop === st) { this.dropGhost(); this.paintOverlay() } },
    })
    this.placeDrop()
    return true
  }

  /** The pending connector, to the side of the outline that faces the
   *  source: where the chosen shape's connector will end. */
  private dropGhost(): void {
    const d = this.drop
    const src = d && shapeOf(this.page, d.src)
    if (!d || !src || this.drag) return
    const edge: Edge = { ...d.edge, to: dropEnd(src, kindDropBox(src, d.kind, d.p, this.snap ? GRID : 0)) }
    this.ghost = { edge, routed: this.route(edge) }
  }

  /** The picker follows its point when the view moves. */
  private placeDrop(): void {
    const d = this.drop
    if (d?.picker) d.picker.place(this.toScreen(d.p), d.clear * this.cam.z + 10, this.small)
  }

  /** Cancel the picker: nothing is added, nothing recorded. */
  private closeDrop(refocus: boolean): void {
    const d = this.drop
    if (!d) return
    this.drop = null
    if (!this.drag) this.ghost = null
    this.setQuickHover(null)
    d.picker?.close()
    if (refocus) this.root.focus()
    this.paintOverlay()
  }

  /** The drawing changed under an open picker (an undo elsewhere, a peer):
   *  its connector follows the source, and goes with it. */
  private followDrop(): void {
    const d = this.drop
    if (!d) return
    if (!stillThere(this.page, d.src)) { this.closeDrop(true); return }
    this.dropGhost()
  }

  /** A kind was chosen: that shape where the arrow was let go, joined, as one
   *  step (quickAdd), and the kind remembered for this viewer. */
  private pickDrop(kind: string): void {
    const d = this.drop
    if (!d) return
    this.drop = null
    if (!this.drag) this.ghost = null
    const src = stillThere(this.page, d.src)
    if (src) rememberKind(kind)
    if (!src || !this.quickAdd(turnSide(d.side, this.quickRot(src)), src, kindDropBox(src, kind, d.p, this.snap ? GRID : 0), kind)) {
      this.root.focus()
      this.paintOverlay()
    }
  }

  /** Alt+arrow: select the shape joined to the selected one that lies nearest
   *  that way, or say there is none. */
  walkToward(side: Side): boolean {
    const one = this.single()
    if (!one || !isShape(one)) return false
    const to = toward(one, side, linkedShapes(this.page, one.id))
    if (!to) { this.live.textContent = t('Nothing is connected that way'); return true }
    this.store.select([to.id])
    this.reveal(to.id)
    return true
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
    this.ink.toolChanged(tool)
    this.setCursor()
    this.paintOverlay()
    this.hooks.onTool(tool)
  }

  private setCursor(): void {
    const c = this.drag?.k === 'pan' ? 'grabbing'
      : this.spaceDown || this.tool.t === 'pan' ? 'grab'
        : this.tool.t === 'place' || this.tool.t === 'edge' || isInkTool(this.tool) ? 'crosshair' : ''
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

    if (e.button === 1 || e.button === 2 || this.spaceDown || this.tool.t === 'pan' || this.tool.t === 'vote') {
      this.drag = { k: 'pan', sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y }
      this.setCursor()
      return
    }
    const inked = this.ink.down(e, this.tool, p)
    if (inked === 'pan') { this.drag = { k: 'pan', sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y }; this.setCursor(); return }
    if (inked) return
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
      if (src) {
        this.startConnect({ el: src.id, side: h.side, x: p.x, y: p.y }, p)
        if (h.quick === src.id && this.drag?.k === 'connect') this.drag.quick = { src: src.id, side: h.side, p }
        return
      }
    }

    const it = this.hit(p)
    if (!it) {
      if (!e.shiftKey) this.store.select([])
      this.drag = { k: 'marquee', a: p, b: p, add: e.shiftKey }
      return
    }
    const sel = this.store.selection
    const toggle = e.shiftKey
    // a click takes the whole group; ⌘/Ctrl-click one member (arrange.ts)
    const pick = e.metaKey || e.ctrlKey ? [it.id] : groupMembers(this.page, it.id)
    if (!sel.has(it.id)) this.store.select(toggle ? [...sel, ...pick] : pick)
    // and inside a group already selected, it picks that member out of it
    else if (pick.length === 1 && !toggle && sel.size > 1 && groupMembers(this.page, it.id).length > 1) this.store.select(pick)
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
    this.decorate?.(s)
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
    this.decorate?.(edge)
    this.drag = { k: 'connect', edge, fresh: true, which: 'to', orig: null }
    this.ghost = { edge, routed: this.route(edge) }
  }

  /** The connector end a page point means: glued to the shape under it (to a
   *  side, when the point is near that side's middle), else a free point. */
  private endAt(p: Pt, skipEl: string | null): End {
    const it = this.hit(p, { shapesOnly: true })
    const s = it && isShape(it) && it.kind !== 'text' && it.kind !== 'ink' && it.id !== skipEl ? it : null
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
    if (this.ink.move(e, this.tool)) return
    if (!d) {
      if (e.pointerType === 'touch') return
      // hovering a shape offers its connect dots
      if (this.tool.t !== 'select' || this.store.readOnly) return
      const r = this.root.getBoundingClientRect()
      const h = this.handleAt(e.clientX - r.left, e.clientY - r.top)
      if (this.setQuickHover(h?.k === 'connect' && h.quick ? { src: h.quick, side: h.side } : null)) this.paintOverlay()
      if (h) { this.root.style.cursor = h.k === 'connect' && h.quick ? 'pointer' : 'crosshair'; return }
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
      let lockX = false, lockY = false
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) { dy = 0; lockY = true } else { dx = 0; lockX = true } }
      const rawX = dx, rawY = dy
      if (snap && d.lead) {
        // an axis Shift holds stays where it was, on the grid or off it
        if (!lockX) dx = snapV(d.lead.x + dx, true) - d.lead.x
        if (!lockY) dy = snapV(d.lead.y + dy, true) - d.lead.y
      }
      this.snapped = null
      if (this.guides && !e.altKey) {
        // a guide outranks the grid on its own axis: it is what the eye lines up
        d.guide ??= this.guideFrame(d.ids, d.orig)
        if (d.guide) {
          const b = d.guide.box
          const g = snapToGuides({ x: b.x + rawX, y: b.y + rawY, w: b.w, h: b.h }, d.guide.others, 6 / this.cam.z, lockX, lockY)
          if (g.dx || g.lines.some((l) => l.axis === 'x') || g.gaps.some((q) => q.axis === 'x')) dx = rawX + g.dx
          if (g.dy || g.lines.some((l) => l.axis === 'y') || g.gaps.some((q) => q.axis === 'y')) dy = rawY + g.dy
          // what is drawn follows the shapes to where they land on the grid axis
          const sx = dx - rawX - g.dx, sy = dy - rawY - g.dy
          if (g.lines.length || g.gaps.length) {
            this.snapped = {
              dx, dy,
              lines: g.lines.map((l) => ({ ...l, from: l.from + (l.axis === 'x' ? sy : sx), to: l.to + (l.axis === 'x' ? sy : sx) })),
              gaps: g.gaps.map((q) => ({ ...q, at: q.at + (q.axis === 'x' ? sy : sx) })),
            }
          }
        }
      }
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
      // a picture keeps its proportions; Shift frees them (and crops)
      if (o.kind === 'image' && !e.shiftKey) ({ x0, y0, x1, y1 } = lockAspect(o, d.dir, x0, y0, x1, y1, GRID))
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
      if (d.quick) d.quick.p = p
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
    if (this.ink.up(e)) { try { this.root.releasePointerCapture(e.pointerId) } catch { /* not captured */ } return }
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
        this.store.select(expandGroups(this.page, ids, true))
      }
      this.paintOverlay()
      return
    }
    if (d.k === 'move') {
      this.snapped = null
      if (d.moved) this.store.change(() => {})
      else if (d.toggle && d.picked) {
        const out = new Set(groupMembers(this.page, d.picked))
        this.store.select([...this.store.selection].filter((id) => !out.has(id)))
      }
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
      if (d.quick && !d.edge.to.el) {
        // pressed: a copy where the rules put it; pulled onto empty paper: a
        // copy there (quick.ts)
        const src = shapeOf(this.page, d.quick.src)
        const moved = Math.hypot(d.quick.p.x - r.a.x, d.quick.p.y - r.a.y) * this.cam.z >= 40
        // pulled onto empty paper: ask what to add there (drop.ts), the
        // connector drawn to the point until then
        if (src && moved && dropBox(src, d.quick.p, (v) => snapV(v, this.snap)) && this.openDrop(src, d.quick.side, d.quick.p, d.edge)) {
          this.paintOverlay()
          return
        }
        // the arrow is on the shape's own side: on a turned shape it points
        // that side's way on the page
        const added = !!src && this.quickAdd(turnSide(d.quick.side, this.quickRot(src)), src, moved ? dropBox(src, d.quick.p, (v) => snapV(v, this.snap)) : null)
        if (added && e.pointerType === 'touch') {
          // the mousedown a browser sends after a tap would take the focus
          // back from the copy's open label, closing it
          const keep = (m: MouseEvent): void => m.preventDefault()
          this.root.addEventListener('mousedown', keep, { capture: true, once: true })
          setTimeout(() => this.root.removeEventListener('mousedown', keep, { capture: true }), 1000)
        }
        this.paintOverlay()
        return
      }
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

  /** a drag of any kind is under way */
  get busy(): boolean { return !!this.drag }

  cancelDrag(): void {
    const d = this.drag
    this.drag = null
    this.ghost = null
    this.target = null
    this.snapped = null
    this.ink.cancel()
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
    // inside a selected group, the first double-click picks the member; the
    // next one edits it
    if (it && this.store.selection.size > 1 && groupMembers(this.page, it.id).length > 1) { this.store.select([it.id]); return }
    if (it) { this.store.select([it.id]); this.editText(it.id); return }
    // a double click on empty paper is the fastest way to a note
    const s = newShape(uid('s'), 'sticky', snapV(p.x, this.snap), snapV(p.y, this.snap))
    this.decorate?.(s)
    this.store.change(() => { this.page.shapes.push(s) })
    this.store.select([s.id])
    this.editText(s.id)
  }

  // ────────────────────────────────────────────────────────── text editing

  /** Edit an item's label in a text box laid exactly over it. */
  editText(id: string): void {
    this.closeEditor(true)
    const it = itemOf(this.page, id)
    // a stroke has no words to edit
    if (!it || this.store.readOnly || it.locked || it.kind === 'ink') return
    const ta = document.createElement('textarea')
    ta.className = 'd-edit'
    ta.value = it.text ?? ''
    ta.spellcheck = false
    ta.setAttribute('aria-label', t('Text'))
    ta.dir = 'auto'
    // a text box has its own line ends; from here on, what it says is `seen`
    this.editing = { id, ta, base: ta.value, seen: ta.value, typed: false, unsent: false, composing: false, held: false, at: -1 }
    this.root.append(ta)
    this.nodes.get(id)?.classList.add('d-editing')
    this.placeEditor()
    const ed = this.editing
    ta.addEventListener('beforeinput', () => {
      // Letters typed in two places are sent apart: the engine finds what was
      // typed since it last looked as ONE run, and two of them with somebody
      // else's letters between would take those along.
      if (!ed.composing && (ta.selectionStart !== ed.at || ta.selectionEnd !== ed.at)) { if (ed.held) this.takeLabel(true); this.sendLabel(ed) }
    })
    ta.addEventListener('input', () => { if (!ed.composing) this.takeLabel(); this.placeEditor() })
    // A word being composed is the input method's until it is finished: it is
    // neither sent nor touched, and then goes where it was begun.
    ta.addEventListener('compositionstart', () => { this.takeLabel(true); this.sendLabel(ed); ed.letters = this.lettersNow(ed); ed.composing = true })
    ta.addEventListener('compositionend', () => { ed.composing = false; this.takeLabel(); this.placeEditor() })
    ta.addEventListener('keydown', (e) => {
      // Save and Present are the app's here too, and take the label as typed.
      // Stopped with the rest, they were the browser's Save Page and Reload.
      if (e.key === 'F5' || ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's')) { this.closeEditor(true); this.root.focus(); return }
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
    ed.box = box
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

  // The label being typed into is the drawing's all along: each letter goes
  // into the model as it is typed (takeLabel), the session sends it, and the
  // engine knows it by its id (textmerge.ts). Somebody else's letters come into
  // the text box the same way (followLabel). Closing it records one undo step.

  private lettersNow(ed: Editing): Letter[] {
    return lettersOf(this.labels?.toks(this.pageShown, ed.id), ed.seen, tokenize)
  }

  private sendLabel(ed: Editing): void {
    if (ed.unsent) this.labels?.flush()
    ed.unsent = false
  }

  /**
   * What is in the text box into the model.
   *
   * The engine takes a "<…>" or a "&…;" in the words as ONE letter, so every
   * key typed in one replaces all of it, and two people typing in one at the
   * same moment would leave a copy per key. What is typed there waits in the
   * text box, until typing goes on somewhere else or the label is closed
   * (`all`), and goes as one change.
   */
  private takeLabel(all = false): void {
    const ed = this.editing
    const it = ed && itemOf(this.page, ed.id)
    if (!ed || !it) return
    const { ta } = ed
    const value = ta.value
    const now = lines(it.text)
    let next = now
    let at = ed.held ? ed.at : ta.selectionEnd
    if (value !== ed.seen) {
      if (!all && !ed.held && now === ed.seen) {
        const cut = editAt(ed.seen, value, at)
        if (inToken(value, cut.start, cut.start + cut.ins.length, tokenize) || inToken(ed.seen, cut.start, cut.end, tokenize)) {
          this.sendLabel(ed)
          ed.letters = this.lettersNow(ed)
          ed.held = true
        }
      }
      if (!all && ed.held) { ed.at = ta.selectionEnd; return }
      if (now === ed.seen) next = value
      else {
        // they changed it while this word was composed: it goes after the
        // letter it was begun after, and takes only the letters it replaced
        const cut = editAt(ed.seen, value, at)
        const put = placeEdit(ed.letters ?? [], this.labels?.toks(this.pageShown, ed.id) ?? [], cut.start, cut.end, cut.ins)
        next = put?.text ?? rebaseText(ed.seen, value, now)
        at = put?.at ?? placeByText(value, next, at)
      }
      if (next) it.text = next
      else delete it.text
      ed.typed = ed.unsent = true
    } else if (now !== value) at = this.placeNow(ed, at, now)
    ed.seen = next
    if (value !== next) {
      // typing went on somewhere else: the caret is there, not after this edit
      const [a, b] = ed.held ? [ta.selectionStart, ta.selectionEnd].map((x) => placeByText(value, next, x)) : [at, at]
      ta.value = next
      ta.setSelectionRange(a, b)
    }
    ed.held = false
    ed.at = at
    if (ed.unsent && next !== now) this.store.typing(ed.id)
  }

  /** Where the place `at` in the text box is, now that the label says `now`. */
  private placeNow(ed: Editing, at: number, now: string): number {
    const put = placeEdit(ed.letters ?? [], this.labels?.toks(this.pageShown, ed.id) ?? [], at, at, '')
    return put && put.text === now ? put.at : placeByText(ed.seen, now, at)
  }

  /** Somebody else changed the drawing: their letters into the text box, the
   *  caret and the selection still at the letters they were at. */
  private followLabel(): void {
    const ed = this.editing
    const it = ed && itemOf(this.page, ed.id)
    if (!ed || !it || ed.composing || ed.held) return
    const now = lines(it.text)
    if (now !== ed.seen) {
      const { ta } = ed
      const [a, b, way] = [ta.selectionStart, ta.selectionEnd, ta.selectionDirection]
      const na = this.placeNow(ed, a, now)
      const nb = a === b ? na : this.placeNow(ed, b, now)
      ta.value = ed.seen = now
      ta.setSelectionRange(na, nb, way)
      if (ed.at === b) ed.at = nb
    }
    this.placeEditor()
  }

  /**
   * Somebody else deleted what this person is typing in: the shape, or the page
   * it is on. What was typed is not lost with it. It goes on as free text, where
   * the shape was, or in the middle of the page now open; the text box is the
   * same one, so the caret, a word being composed and the next key are where
   * they were (put away, that key would be a shortcut). One undo step, when it
   * is closed. Opened and not typed in, it is only said.
   */
  private keepWords(): void {
    const ed = this.editing
    if (!ed || itemOf(this.page, ed.id)) return
    const { ta, box } = ed
    const typed = (ed.typed || ta.value !== ed.seen) && !!ta.value.trim()
    const moved = this.store.pageId !== this.pageShown
    this.editing = null
    if (!typed) { ta.remove(); this.root.focus({ preventScroll: true }) }
    // after this change is in and drawn: what is made here is this person's
    queueMicrotask(() => {
      if (!typed) { if (!moved) this.hooks.onSay?.(t('The shape you were typing in was deleted.')); return }
      const v = this.viewBox()
      const s = newShape(uid('s'), 'text', v.x + v.w / 2, v.y + v.h / 2)
      if (box) {
        s.w = Math.max(s.w, Math.round(box.w))
        if (moved) s.x = Math.round(v.x + (v.w - s.w) / 2)
        else { s.x = Math.round(box.x); s.y = Math.round(box.y) }
      }
      s.text = ta.value
      this.page.shapes.push(s)
      Object.assign(ed, { id: s.id, base: '', seen: ta.value, typed: true, unsent: true, held: false, letters: undefined })
      this.editing = ed
      this.store.typing(s.id, true)
      this.store.select([s.id])
      this.nodes.get(s.id)?.classList.add('d-editing')
      this.placeEditor()
      this.hooks.onSay?.(moved ? t('The page you were on was deleted. What you were writing goes on here.') : t('The shape you were typing in was deleted. Your words go on here as text.'))
    })
  }

  private closeEditor(commit: boolean): void {
    const ed = this.editing
    if (!ed) return
    ed.composing = false
    if (commit) this.takeLabel(true)
    this.editing = null
    ed.ta.remove()
    this.nodes.get(ed.id)?.classList.remove('d-editing')
    const it = itemOf(this.page, ed.id)
    if (commit && it && ed.typed) {
      const text = ed.seen.replace(/\s+$/, '')
      const step = this.store.change(() => {
        if (text) it.text = text
        else delete it.text
        if (text === ed.base) return
        // free text grows to hold what was typed; it is never clipped by its own box
        if (isShape(it) && it.kind === 'text') {
          const l = labelLayout(it, this.measure)
          it.h = Math.max(it.h, Math.ceil(l.lines.length * l.lineHeight + 8))
        }
        this.hooks.onLabel?.(it.id)
      })
      // it says what it said before: no step, but what was sent is not that
      if (!step) this.store.typing(it.id)
    }
    // free text nobody typed into is not left behind as an invisible box
    if (it && isShape(it) && it.kind === 'text' && !it.text) {
      this.store.change(() => removeItems(this.page, new Set([it.id])))
    }
    this.paintOverlay()
  }

  /** The selection's box as the drag starts, and the boxes it may line up
   *  with: shapes on screen (and a little past it) that are not moving. Read
   *  from the model through the index, once per drag. */
  private guideFrame(ids: ReadonlySet<string>, orig: Map<string, string>): { box: Box; others: Box[] } | null {
    const moving: Box[] = []
    for (const id of ids) {
      const j = orig.get(id)
      if (!j) continue
      const it = JSON.parse(j) as Item
      // the shape's own outline, not the index's padded box: two shapes with
      // different line weights must meet where they are drawn
      if (isShape(it)) moving.push(shapeBounds(it))
    }
    const box = unionBox(moving)
    if (!box) return null
    const v = this.viewBox()
    const pad = Math.max(v.w, v.h) * 0.25
    const byId = this.byId()
    const others: Box[] = []
    for (const id of this.grid.query({ x: v.x - pad, y: v.y - pad, w: v.w + pad * 2, h: v.h + pad * 2 })) {
      if (ids.has(id)) continue
      const it = byId.get(id)
      if (it && isShape(it)) others.push(shapeBounds(it))
      if (others.length >= 2000) break // a dense board: what is near enough to see is plenty
    }
    return { box, others }
  }

  // ───────────────────────────────────────────────────────────── commands

  /** Put one new shape of `kind` at a page point (a menu's "Add here"). */
  placeAt(kind: string, p: Pt): void {
    if (!this.store.readOnly) this.place(kind, p, this.snap)
  }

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
  rotate(by: number, key = 'rotate'): void {
    const ids = this.store.selection
    this.store.change(() => {
      for (const s of this.page.shapes) {
        if (isShape(s) && ids.has(s.id) && !s.locked && s.kind !== 'frame') this.setRot(s, (s.rot ?? 0) + by)
      }
    }, key)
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
   *  the property applies to. A look property set to what the item's kind
   *  already says is cleared instead: defaults are omitted from the file.
   *  `key` joins a run of changes (a colour dragged in a picker) into one undo. */
  setProps(props: Record<string, unknown>, only?: (it: Item) => boolean, key?: string): void {
    const sel = this.store.selection
    const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase())
    this.store.change(() => {
      for (const it of this.page.shapes) {
        if (!sel.has(it.id) || (only && !only(it))) continue
        const plain = lookOf({ id: '', kind: it.kind }) as unknown as Record<string, unknown>
        for (const [k, v] of Object.entries(props)) {
          if (v === undefined || (k in plain && same(plain[k], v))) delete (it as Record<string, unknown>)[k]
          else (it as Record<string, unknown>)[k] = v
        }
      }
    }, key)
  }

  /** Step a number of each selected item from ITS OWN value: what an arrow key
   *  does in a Format panel field that reads "Mixed". One change for all. */
  nudgeProp(k: 'sw' | 'size', by: number, min: number, max: number, key?: string): void {
    const sel = this.store.selection
    this.store.change(() => {
      for (const it of this.page.shapes) {
        if (!sel.has(it.id)) continue
        const v = Math.min(max, Math.max(min, Math.round((lookOf(it)[k] + by) * 100) / 100))
        if (v === lookOf({ id: '', kind: it.kind } as Item)[k]) delete it[k]
        else it[k] = v
      }
    }, key)
  }

  /** Place the one selected shape exactly: what the Format panel's X, Y, W
   *  and H fields do. A frame carries its members when it moves. `key` joins
   *  the steps of one scrub into one undo. */
  setBox(box: Partial<Box>, key?: string): void {
    const one = this.single()
    if (!one || !isShape(one) || one.locked) return
    const num = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
    this.store.change(() => {
      const dx = num(box.x) ? Math.round(box.x * 100) / 100 - one.x : 0
      const dy = num(box.y) ? Math.round(box.y * 100) / 100 - one.y : 0
      if (dx || dy) moveItems(this.page, this.withMembers(new Set([one.id])), dx, dy)
      if (num(box.w)) one.w = Math.max(GRID, Math.round(box.w * 100) / 100)
      if (num(box.h)) one.h = Math.max(GRID, Math.round(box.h * 100) / 100)
    }, key)
  }

  /** Turn each selected shape to exactly `deg` (frames are never turned). */
  setRotation(deg: number, key?: string): void {
    const ids = this.store.selection
    this.store.change(() => {
      for (const s of this.page.shapes) {
        if (isShape(s) && ids.has(s.id) && !s.locked && s.kind !== 'frame') this.setRot(s, deg)
      }
    }, key)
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

  /** What this tab copied last, for a paste the clipboard will not give. */
  lastCopied(): string { return this.clip }

  /** The selection as clipboard text: our own JSON, tagged so a paste can tell
   *  it from ordinary text. */
  copyText(): string {
    const ids = this.withMembers(this.store.selection)
    for (const e of this.page.shapes) if (isEdge(e) && this.store.selection.has(e.id)) ids.add(e.id)
    const items = this.page.shapes.filter((s) => ids.has(s.id))
    if (!items.length) return ''
    // the pictures travel with their items, so they paste into another drawing
    const all = this.store.doc.assets
    const assets: Record<string, string> = {}
    if (all) for (const k of assetRefs(items)) if (Object.hasOwn(all, k)) assets[k] = all[k]
    this.clip = JSON.stringify({ __bento: 'draw-clip', v: 1, items, ...(Object.keys(assets).length ? { assets } : {}) })
    return this.clip
  }

  /** Paste clipboard text: our own items, or plain text as sticky notes, one
   *  per line, the way a list becomes a wall of notes. */
  pasteText(text: string, at?: Pt): void {
    if (this.store.readOnly || !text.trim()) return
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
      const c = b ? (at ?? this.placeFor(b.w, b.h)) : null
      const dx = b && c ? snapV(c.x - (b.x + b.w / 2), this.snap) : 0
      const dy = b && c ? snapV(c.y - (b.y + b.h / 2), this.snap) : 0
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
      const gw = cols * (k.w + gap) - gap, gh = Math.ceil(lines.length / cols) * (k.h + gap) - gap
      const c = (at ?? this.placeFor(gw, gh))
      const x0 = snapV(c.x - gw / 2, true)
      const y0 = snapV(c.y - gh / 2, true)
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

  /** What an export of the selection draws (a frame with what is in it), or
   *  undefined for the whole page. */
  exportIds(selectionOnly = false): Set<string> | undefined {
    const ids = selectionOnly && this.store.selection.size ? this.withMembers(this.store.selection) : undefined
    if (ids) for (const id of this.store.selection) ids.add(id)
    return ids
  }

  /** The page (or the selection) as a standalone SVG document. `bg` is what
   *  is behind it: the page's own colour unless asked for another, or null
   *  for nothing. */
  exportSvg(selectionOnly = false, bg: string | null = this.page.bg ?? null): string {
    return pageSvg(this.page, (e) => this.routeOf(e), this.measure, {
      ids: this.exportIds(selectionOnly), bg, title: `${this.store.doc.title} · ${this.page.name}`, votes: this.exportVotes,
      // the pictures go in whole: an exported SVG refers to nothing outside it
      assets: (k) => { const a = this.store.doc.assets; return a && Object.hasOwn(a, k) ? a[k] : undefined },
    }).svg
  }

  /** Ring these items (Find's matches on this page); an empty set clears. */
  markFound(ids: ReadonlySet<string>): void {
    this.found = ids
    this.paintOverlay()
  }

  /** The rings, in screen pixels, for the matches the camera can see: a
   *  search that matches thousands draws only what is on screen, and at most
   *  400 of those. Numbers only; no text from the drawing is in it. */
  private foundRings(): string {
    const z = this.cam.z
    const v = this.viewBox()
    const by = this.byId()
    const seen = (b: Box): boolean => b.x <= v.x + v.w && v.x <= b.x + b.w && b.y <= v.y + v.h && v.y <= b.y + b.h
    let out = '', n = 0
    for (const id of this.found) {
      const it = by.get(id)
      if (!it) continue
      if (isEdge(it)) {
        const r = this.routeOf(it)
        if (!seen(r.box)) continue
        out += `<polyline class="d-found-edge" points="${r.flat.map((p) => { const q = this.toScreen(p); return `${q.x},${q.y}` }).join(' ')}"/>`
      } else {
        if (!seen(shapeBounds(it))) continue
        const p = this.toScreen({ x: it.x, y: it.y })
        const w = it.w * z, h = it.h * z
        const rot = it.rot ? ` transform="rotate(${it.rot} ${p.x + w / 2} ${p.y + h / 2})"` : ''
        out += `<rect class="d-found" x="${p.x - 4}" y="${p.y - 4}" width="${w + 8}" height="${h + 8}" rx="6"${rot}/>`
      }
      if (++n >= 400) break
    }
    return out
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
    // These keys depend on what the canvas is doing, so they stay here. Every
    // other key is a command, declared once in commands.ts with its words, so
    // that the menus, the palette and the ? sheet say what it does.
    if (key === ' ') { this.spaceDown = true; this.setCursor(); done(); return }
    if (key === 'Escape') {
      if (this.drag || this.ink.busy) this.cancelDrag()
      else if (this.tool.t !== 'select') this.setTool({ t: 'select' })
      else if (this.activeWay()) this.setWay(null)
      else this.store.select([])
      done(); return
    }
    // Ctrl/Cmd+arrow adds a connected copy that way; Alt+arrow walks the
    // connections (quick.ts). Like the plain arrows they depend on the
    // canvas's state, so they stay here rather than in commands.ts; the sheet
    // lists them in GESTURES. Both are the canvas's whether they act or not:
    // Alt+Left and Cmd+Left are the browser's Back, which would leave the drawing.
    const toSide = sideOfKey(key)
    if (toSide && mod && !e.altKey && !e.shiftKey) { e.preventDefault(); if (this.quickAdd(toSide)) done(); return }
    if (toSide && e.altKey && !mod && !e.shiftKey) { e.preventDefault(); if (this.walkToward(toSide)) done(); return }
    if (!mod && !e.altKey) {
      if ((key === 'Delete' || key === 'Backspace') && this.activeWay()) { this.removeWay(); done(); return }
      if (key === 'Enter' && this.tool.t === 'place' && !this.store.readOnly) {
        // a shape chosen by keyboard has no pointer to say where
        const v = this.viewBox()
        this.place(this.tool.kind, { x: v.x + v.w / 2, y: v.y + v.h / 2 }, this.snap)
        done(); return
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
    }
    if (this.hooks.onKey?.(e)) e.stopPropagation()
  }
}
