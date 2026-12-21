// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The pen, the highlighter, the eraser and the lasso: the gestures, for the
// canvas. canvas.ts hands a pointer to `down`, `move` and `up` while one of
// these tools is in hand, and calls `cancel` where it cancels its own drags.
//
// THE SAME RULE AS EVERY OTHER GESTURE (canvas.ts, decision 3): while it runs
// nothing is committed. A stroke is drawn in a layer of its own over the
// canvas from the very function that draws it once it is made; the eraser
// only fades what it would take. Release commits ONE change, so a stroke, or
// everything one drag of the eraser took, is one undo step. Escape, a second
// finger or a cancelled pointer leaves the drawing as it was.
//
// INPUT. A pen's pressure is used as it comes. A mouse or a finger has none,
// so one is made up from speed, the way a nib behaves: slower is wider. The
// stroke is made from every sample the browser coalesced, not only the one
// per frame it sends. While a pen is in use a finger never draws: it pans
// (palm rejection). The pen's own eraser end erases whatever tool is in hand.

import type { Store } from './store.ts'
import { isEdge, isShape, removeItems, shapeBounds, uid, type Box, type Edge, type Item, type Pt, type Routed, type Shape } from './model.ts'
import {
  encodeStroke, inkPagePoints, inkPath, inkTouches, insidePolygon, polyBox, toLocal,
  type Brush, type Sample,
} from './ink.ts'
import { kindOf } from './kinds.ts'

export type InkTool = { t: 'ink'; brush: Brush } | { t: 'erase' } | { t: 'lasso' }

/** What the pen and the highlighter put down: the reader's choice, kept in
 *  the browser (main.ts), never in the file. */
export interface InkStyle { stroke: string; sw: number }
export interface InkSettings { pen: InkStyle; highlighter: InkStyle }

export const PEN_DEFAULT: InkStyle = { stroke: kindOf('ink').stroke, sw: kindOf('ink').sw }
export const HIGHLIGHTER_DEFAULT: InkStyle = { stroke: '#FFD43B', sw: 20 }

/** What the canvas lends the tools. */
export interface InkHost {
  root: HTMLElement
  store: Store
  zoom(): number
  toPage(clientX: number, clientY: number): Pt
  toScreen(p: Pt): Pt
  /** ids whose bounds may touch `box` (the spatial index) */
  query(box: Box): string[]
  item(id: string): Item | undefined
  routeOf(e: Edge): Routed
  node(id: string): Element | undefined
  /** the tool to go back to when a lasso has picked something */
  select(): void
}

type Gesture =
  | { k: 'stroke'; id: number; brush: Brush; style: InkStyle; pts: Sample[]; last: Pt; p: number; pen: boolean; unit: number }
  | { k: 'erase'; id: number; last: Pt; took: Set<string> }
  | { k: 'lasso'; id: number; poly: Pt[]; add: boolean }

const SVG_NS = 'http://www.w3.org/2000/svg'
/** Screen px the eraser reaches, either side of the pointer. */
const ERASER = 8

const isInk = (it: Item | undefined): it is Shape => !!it && isShape(it) && it.kind === 'ink'

export class InkTools {
  settings: InkSettings = { pen: { ...PEN_DEFAULT }, highlighter: { ...HIGHLIGHTER_DEFAULT } }
  /** a pen has touched the canvas in this tab: from now on fingers pan */
  penSeen = false
  private g: Gesture | null = null
  private body: SVGGElement
  private live: SVGPathElement
  private loop: SVGPolygonElement
  private ring: SVGCircleElement
  private hoverAt: Pt | null = null
  private queued = false

  constructor(private host: InkHost) {
    const layer = document.createElementNS(SVG_NS, 'svg')
    layer.classList.add('d-inklayer')
    layer.setAttribute('aria-hidden', 'true')
    this.body = document.createElementNS(SVG_NS, 'g')
    this.live = document.createElementNS(SVG_NS, 'path')
    this.live.classList.add('d-inklive')
    this.body.append(this.live)
    this.loop = document.createElementNS(SVG_NS, 'polygon')
    this.loop.classList.add('d-lasso')
    this.ring = document.createElementNS(SVG_NS, 'circle')
    this.ring.classList.add('d-eraser')
    this.ring.setAttribute('r', String(ERASER))
    layer.append(this.body, this.loop, this.ring)
    host.root.append(layer)
    this.paint()
  }

  get busy(): boolean { return !!this.g }

  /**
   * A press while `tool` is in hand. 'took': the gesture is ours. 'pan': a
   * finger while a pen is in use, which the canvas turns into a pan. null:
   * not ours.
   */
  down(e: PointerEvent, tool: { t: string }, p: Pt): 'took' | 'pan' | null {
    if (e.pointerType === 'pen') this.penSeen = true
    // the pen's eraser end (button 5) erases with any tool
    const eraserEnd = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0)
    const t = eraserEnd ? 'erase' : tool.t
    if (t !== 'ink' && t !== 'erase' && t !== 'lasso') return null
    if (e.pointerType === 'touch' && this.penSeen) return 'pan'
    if (!eraserEnd && e.button !== 0) return null
    const ro = this.host.store.readOnly
    if (t === 'lasso') {
      this.g = { k: 'lasso', id: e.pointerId, poly: [p], add: e.shiftKey }
    } else if (ro) {
      return null
    } else if (t === 'erase') {
      this.g = { k: 'erase', id: e.pointerId, last: p, took: new Set() }
      this.erase(p, p)
    } else {
      const brush = (tool as InkTool & { t: 'ink' }).brush === 'highlighter' ? 'highlighter' : 'pen'
      const pen = e.pointerType === 'pen'
      const pr = pen ? this.pressure(e) : 0.6
      // half a screen pixel, as a page distance: a stroke drawn zoomed in keeps its detail
      const unit = Math.min(0.5, 0.5 / Math.max(this.host.zoom(), 1e-3))
      this.g = { k: 'stroke', id: e.pointerId, brush, style: { ...this.settings[brush] }, pts: [{ x: p.x, y: p.y, p: pr }], last: { x: e.clientX, y: e.clientY }, p: pr, pen, unit }
    }
    this.hoverAt = null
    this.queue()
    return 'took'
  }

  /** A move. True when it belonged to a gesture of ours. */
  move(e: PointerEvent, tool: { t: string }): boolean {
    const g = this.g
    if (!g) {
      // the eraser shows how far it reaches
      const at = tool.t === 'erase' && e.pointerType !== 'touch' ? this.host.toPage(e.clientX, e.clientY) : null
      if (at || this.hoverAt) { this.hoverAt = at; this.queue() }
      return false
    }
    if (e.pointerId !== g.id) return true
    const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const evs = all.length ? all : [e]
    for (const ev of evs) {
      const p = this.host.toPage(ev.clientX, ev.clientY)
      if (g.k === 'stroke') {
        const dx = ev.clientX - g.last.x, dy = ev.clientY - g.last.y
        const d = Math.sqrt(dx * dx + dy * dy)
        if (d < 0.5) continue
        g.last = { x: ev.clientX, y: ev.clientY }
        if (g.pen) g.p = this.pressure(ev)
        else {
          // a made-up pressure: slow is wide, fast is thin, eased so a
          // jittery hand does not make a jittery line
          const want = 0.9 - Math.min(1, d / 28) * 0.55
          g.p += (want - g.p) * 0.3
        }
        g.pts.push({ x: p.x, y: p.y, p: g.p })
      } else if (g.k === 'erase') {
        this.erase(g.last, p)
        g.last = p
      } else {
        const q = g.poly[g.poly.length - 1]
        const z = this.host.zoom()
        if (Math.abs(q.x - p.x) * z + Math.abs(q.y - p.y) * z >= 2) g.poly.push(p)
      }
    }
    this.queue()
    return true
  }

  /** A release. True when it ended a gesture of ours. */
  up(e: PointerEvent): boolean {
    const g = this.g
    if (!g || e.pointerId !== g.id) return false
    this.g = null
    if (g.k === 'stroke') this.commitStroke(g)
    else if (g.k === 'erase') this.commitErase(g.took)
    else this.commitLasso(g.poly, g.add)
    this.paint()
    return true
  }

  /** Put back whatever a gesture had started. */
  cancel(): void {
    const g = this.g
    this.g = null
    if (g?.k === 'erase') for (const id of g.took) this.host.node(id)?.classList.remove('d-erasing')
    this.paint()
  }

  /** The tool changed, or the camera moved: draw the layer again. */
  toolChanged(tool: { t: string }): void {
    if (tool.t !== 'erase') this.hoverAt = null
    // picking up a pen or the eraser puts the selection down, so its handles
    // are not in the way of what is drawn next (the lasso adds to it, so not there)
    if ((tool.t === 'ink' || tool.t === 'erase') && this.host.store.selection.size) this.host.store.select([])
    this.paint()
  }

  private pressure(e: PointerEvent): number {
    // some pens report 0 for the first sample of a press; that is not "no pressure"
    return e.pressure > 0 ? Math.min(1, e.pressure) : 0.5
  }

  // ───────────────────────────────────────────────────────────── committing

  private commitStroke(g: Gesture & { k: 'stroke' }): void {
    const store = this.host.store
    const enc = encodeStroke(g.pts, g.style.sw, g.brush, g.unit)
    if (!enc) return
    const def = g.brush === 'highlighter' ? null : PEN_DEFAULT
    const it: Shape = { id: uid('s'), kind: 'ink', x: enc.x, y: enc.y, w: enc.w, h: enc.h, ink: enc.ink }
    // what a pen's defaults already say is not written
    if (!def || g.style.stroke.toLowerCase() !== def.stroke.toLowerCase()) it.stroke = g.style.stroke
    if (!def || g.style.sw !== def.sw) it.sw = g.style.sw
    if (g.brush === 'highlighter') it.brush = 'highlighter'
    store.change(() => { store.page.shapes.push(it) })
  }

  private commitErase(took: Set<string>): void {
    for (const id of took) this.host.node(id)?.classList.remove('d-erasing')
    if (!took.size) return
    const store = this.host.store
    store.change(() => removeItems(store.page, took))
    if ([...took].some((id) => store.selection.has(id))) store.select([...store.selection].filter((id) => !took.has(id)))
  }

  /** What the eraser touches between two page points: ink only, never
   *  something locked. Each item is asked once per drag. */
  private erase(a: Pt, b: Pt): void {
    const g = this.g
    if (g?.k !== 'erase') return
    const tol = ERASER / this.host.zoom()
    const box: Box = { x: Math.min(a.x, b.x) - tol, y: Math.min(a.y, b.y) - tol, w: Math.abs(a.x - b.x) + tol * 2, h: Math.abs(a.y - b.y) + tol * 2 }
    for (const id of this.host.query(box)) {
      if (g.took.has(id)) continue
      const it = this.host.item(id)
      if (!isInk(it) || it.locked) continue
      if (!inkTouches(it, toLocal(it, a), toLocal(it, b), tol)) continue
      g.took.add(id)
      this.host.node(id)?.classList.add('d-erasing')
    }
  }

  /**
   * What a lasso takes: an item that is inside it. A stroke or a connector
   * when every point of its line is; a frame when its whole box is (it is not
   * taken for what it holds); any other shape when the middle of its box is.
   * Candidates come from the spatial index, then each is tested exactly.
   */
  private commitLasso(poly: Pt[], add: boolean): void {
    const store = this.host.store
    const z = this.host.zoom()
    const box = polyBox(poly)
    if (poly.length < 3 || (box.w * z < 4 && box.h * z < 4)) {
      if (!add) store.select([])
      return
    }
    const picks = new Set<string>(add ? store.selection : [])
    const all = (pts: Pt[]): boolean => pts.length > 0 && pts.every((q) => insidePolygon(poly, q))
    for (const id of this.host.query(box)) {
      const it = this.host.item(id)
      if (!it || it.locked || picks.has(id)) continue
      let inside: boolean
      if (isEdge(it)) inside = all(this.host.routeOf(it).flat)
      else if (it.kind === 'ink') inside = all(inkPagePoints(it))
      else {
        const b = shapeBounds(it)
        inside = it.kind === 'frame'
          ? all([{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }])
          : insidePolygon(poly, { x: b.x + b.w / 2, y: b.y + b.h / 2 })
      }
      if (inside) picks.add(id)
    }
    store.select([...picks])
    // what was lassoed is usually moved next: the select tool does that
    if (picks.size) this.host.select()
  }

  // ───────────────────────────────────────────────────────────── the layer

  private queue(): void {
    if (this.queued) return
    this.queued = true
    requestAnimationFrame(() => { this.queued = false; this.paint() })
  }

  /** Draw the stroke in progress (in page coordinates, under the camera),
   *  the lasso and the eraser's reach (in screen pixels). Built with
   *  setAttribute from numbers only. */
  paint(): void {
    const g = this.g
    const z = this.host.zoom()
    const o = this.host.toScreen({ x: 0, y: 0 })
    if (g?.k === 'stroke') {
      this.body.setAttribute('transform', `translate(${o.x} ${o.y}) scale(${z})`)
      this.live.setAttribute('d', inkPath(g.pts, g.style.sw, g.brush))
      this.live.setAttribute('fill', /^#[0-9a-fA-F]{3,8}$/.test(g.style.stroke) ? g.style.stroke : PEN_DEFAULT.stroke)
      this.live.setAttribute('opacity', g.brush === 'highlighter' ? '0.4' : '1')
    } else this.live.setAttribute('d', '')
    if (g?.k === 'lasso') {
      this.loop.setAttribute('points', g.poly.map((q) => { const s = this.host.toScreen(q); return `${s.x},${s.y}` }).join(' '))
      this.loop.style.display = ''
    } else this.loop.style.display = 'none'
    const at = g?.k === 'erase' ? g.last : this.hoverAt
    if (at) {
      const s = this.host.toScreen(at)
      this.ring.setAttribute('cx', String(s.x))
      this.ring.setAttribute('cy', String(s.y))
      this.ring.style.display = ''
    } else this.ring.style.display = 'none'
  }
}

/** For the rigs and the chrome: is this tool one of ours? */
export const isInkTool = (tool: { t: string }): boolean => tool.t === 'ink' || tool.t === 'erase' || tool.t === 'lasso'
