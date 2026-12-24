// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Other people in a live drawing: their pointers, what they have selected, and
// following one of them.
//
// WHAT RIDES ON PRESENCE. The kernel's presence frame carries a place (`at`,
// the page) and a list of ids (`sel`); there is no field for a pointer or a
// view. So a drawing puts two more entries in `sel`, each starting with a NUL
// character, which no id a person can select starts with in practice:
//
//   "\u0000c:x,y"        the pointer, in page coordinates
//   "\u0000v:x,y,w,h"    the part of the page on screen, in page coordinates
//
// Everything in a peer's presence is ATTACKER-CONTROLLED (a name, the
// numbers, the ids). Names reach the page only through textContent; numbers are
// parsed strictly, must be finite and are clamped; a colour is never taken from
// a peer, it is made here from their actor id. A frame that says nothing usable
// simply draws nothing.
//
// The rate is bounded twice: a pointer is sent at most every POINTER_MS, and
// only while somebody else is here to see it (the relay counts frames per
// socket, and edits share that budget).

import { LIMIT, isEdge, isShape, itemOf, shapeBounds, type Box, type Pt } from './model.ts'
import type { Canvas } from './canvas.ts'
import type { Store } from './store.ts'

const MARK = '\u0000'
export const POINTER_MS = 150
/** rings drawn per person: a select-all of a large drawing is a frame, not a fog */
const RINGS_MAX = 120

const clampN = (v: number): number => Math.min(LIMIT, Math.max(-LIMIT, v))
const r1 = (v: number): number => Math.round(v * 10) / 10

/** The presence entries for a pointer and a view (either may be absent). */
export function encodeWhere(pointer: Pt | null, view: Box | null): string[] {
  const out: string[] = []
  if (pointer) out.push(`${MARK}c:${r1(pointer.x)},${r1(pointer.y)}`)
  if (view) out.push(`${MARK}v:${r1(view.x)},${r1(view.y)},${r1(view.w)},${r1(view.h)}`)
  return out
}

export interface Where { sel: string[]; pointer?: Pt; view?: Box }

/** Split a peer's `sel` into the ids they selected and where they are. Strict:
 *  anything malformed is dropped, never guessed at. */
export function decodeWhere(sel: unknown): Where {
  const out: Where = { sel: [] }
  if (!Array.isArray(sel)) return out
  const nums = (s: string, n: number): number[] | null => {
    const parts = s.split(',')
    if (parts.length !== n || parts.some((p) => !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(p))) return null
    const v = parts.map(Number)
    return v.every(Number.isFinite) ? v.map(clampN) : null
  }
  for (const s of sel.slice(0, 5000)) {
    if (typeof s !== 'string') continue
    if (!s.startsWith(MARK)) { out.sel.push(s); continue }
    if (s.startsWith(`${MARK}c:`)) {
      const v = nums(s.slice(3), 2)
      if (v) out.pointer = { x: v[0], y: v[1] }
    } else if (s.startsWith(`${MARK}v:`)) {
      const v = nums(s.slice(3), 4)
      if (v && v[2] > 0 && v[3] > 0) out.view = { x: v[0], y: v[1], w: v[2], h: v[3] }
    }
  }
  return out
}

/** A colour for a person, the same on every screen, from their actor id. Never
 *  the colour their own frame claims. */
export function peerColor(actor: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < actor.length; i++) { h ^= actor.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  const hue = (h >>> 0) % 360
  return `hsl(${hue} 70% 42%)`
}

/** One person as the drawing needs them. `self` is this same browser, in
 *  another tab (tabs.ts): you, not a colleague. */
export interface Person { actor: string; name: string; page: string; away: boolean; where: Where; self: boolean }

/** What the kernel's peer list looks like here (structurally). */
export interface PeerLike { actor: string; name?: unknown; slide?: unknown; sel?: unknown; away?: unknown }

export function people(peers: readonly PeerLike[], mine: (actor: string) => boolean = () => false): Person[] {
  return peers.map((p) => ({
    actor: String(p.actor),
    name: typeof p.name === 'string' ? p.name.slice(0, 60) : '',
    page: typeof p.slide === 'string' ? p.slide : '',
    away: p.away === true,
    where: decodeWhere(p.sel),
    self: mine(String(p.actor)),
  }))
}

/** First letter of a name, for an avatar. */
export const initial = (name: string): string => [...(name || '?').trim()][0] ?? '?'

/** The camera that shows `view` in a `w` × `h` stage: all of it, centred. */
export function cameraFor(view: Box, w: number, h: number, zMin = 0.02, zMax = 4): { x: number; y: number; z: number } {
  const z = Math.min(zMax, Math.max(zMin, Math.min(w / view.w, h / view.h)))
  return { x: view.x + view.w / 2 - w / 2 / z, y: view.y + view.h / 2 - h / 2 / z, z }
}

// ─────────────────────────────────────────────────────────────── the layer

export interface PresenceHost {
  store: Store
  canvas: Canvas
  /** everybody else, now */
  peers(): readonly PeerLike[]
  /** is this actor one of this browser's own other tabs (tabs.ts)? */
  mine?(actor: string): boolean
  /** ask the session to send this tab's presence (throttled here) */
  push(): void
  /** a name for "you" when following stops, and the following pill's words */
  say: { following(name: string): string; stop: string }
}

/**
 * Draws other people's pointers and selections over the canvas, in page
 * coordinates, inside the canvas's transformed world, so they move with the
 * camera for free. Only people on the page shown, and only what the camera
 * can see.
 */
export class Presence {
  readonly layer: HTMLDivElement
  private pointer: Pt | null = null
  private lastPush = 0
  private pushTimer: ReturnType<typeof setTimeout> | undefined
  private cursors = new Map<string, HTMLDivElement>()
  private followed: string | null = null
  private pill: HTMLDivElement
  private host: PresenceHost
  private steering = false
  /** listeners for "who is followed changed" */
  onFollow: (actor: string | null) => void = () => {}

  constructor(host: PresenceHost) {
    this.host = host
    const { canvas } = host
    this.layer = document.createElement('div')
    this.layer.className = 'd-peers'
    this.layer.setAttribute('aria-hidden', 'true')
    canvas.root.querySelector('.d-world')?.append(this.layer)
    this.pill = document.createElement('div')
    this.pill.className = 'd-follow'
    this.pill.hidden = true
    this.pill.setAttribute('role', 'status')
    canvas.root.parentElement?.append(this.pill)

    // this tab's pointer, in page coordinates
    canvas.root.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return
      this.pointer = canvas.toPage(e.clientX, e.clientY)
      this.schedule()
    })
    canvas.root.addEventListener('pointerleave', () => { this.pointer = null; this.schedule() })
    // the person taking the camera back stops following
    const mine = (): void => { if (this.followed && !this.steering) this.follow(null) }
    canvas.root.addEventListener('pointerdown', mine)
    canvas.root.addEventListener('wheel', mine, { passive: true })
    canvas.root.addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key.startsWith('Arrow')) mine() })
    // the camera moves: a style write on the world. Rings and cursors ride the
    // transform; only their constant screen size and the cull need it.
    const world = canvas.root.querySelector('.d-world')
    if (world) new MutationObserver(() => { this.paint(); this.schedule() }).observe(world, { attributes: true, attributeFilter: ['style'] })
    host.store.on('view', () => this.paint())
    host.store.on('doc', () => this.paint())
    host.store.on('remote', () => this.paint())
  }

  /** This tab's presence entries: its pointer and its view. */
  where(): string[] {
    return encodeWhere(this.pointer, this.host.canvas.viewBox())
  }

  /** Send presence soon, at most every POINTER_MS, and only with somebody here. */
  private schedule(): void {
    if (!this.host.peers().length || this.pushTimer) return
    const wait = Math.max(0, POINTER_MS - (Date.now() - this.lastPush))
    this.pushTimer = setTimeout(() => {
      this.pushTimer = undefined
      this.lastPush = Date.now()
      this.host.push()
    }, wait)
  }

  /** Follow a person's view (null stops). */
  follow(actor: string | null): void {
    this.followed = actor
    this.onFollow(actor)
    this.track()
    this.paint()
  }

  get following(): string | null { return this.followed }

  /** Keep the camera on the followed person. */
  private track(): void {
    const actor = this.followed
    const p = actor ? people(this.host.peers()).find((x) => x.actor === actor) : undefined
    if (actor && !p) { this.followed = null; this.onFollow(null) }
    this.pill.hidden = !p
    if (!p) return
    this.pill.replaceChildren()
    const dot = document.createElement('span')
    dot.className = 'd-follow-dot'
    dot.style.background = peerColor(p.actor)
    const words = document.createElement('span')
    words.textContent = this.host.say.following(p.name || '?')
    const stop = document.createElement('button')
    stop.type = 'button'
    stop.className = 'd-btn'
    stop.textContent = this.host.say.stop
    stop.addEventListener('click', () => this.follow(null))
    this.pill.append(dot, words, stop)
    const { store, canvas } = this.host
    this.steering = true
    try {
      if (p.page && p.page !== store.pageId && store.doc.pages.some((x) => x.id === p.page)) store.openPage(p.page)
      if (p.where.view) {
        const cam = cameraFor(p.where.view, canvas.root.clientWidth || 1, canvas.root.clientHeight || 1)
        const c = canvas.cam
        if (Math.abs(c.x - cam.x) > 0.5 || Math.abs(c.y - cam.y) > 0.5 || Math.abs(c.z - cam.z) > 1e-3) canvas.setCamera(cam)
      }
    } finally { this.steering = false }
  }

  /** The people changed (arrived, left, moved, selected). */
  peersChanged(): void {
    if (this.followed) this.track()
    this.paint()
  }

  /** Draw everybody on this page that the camera can see. */
  paint(): void {
    const { store, canvas } = this.host
    const z = canvas.cam.z || 1
    this.layer.style.setProperty('--iz', String(1 / z))
    const view = canvas.viewBox()
    const pad = 40 / z
    const seen = { x: view.x - pad, y: view.y - pad, w: view.w + pad * 2, h: view.h + pad * 2 }
    const inView = (b: Box): boolean => b.x <= seen.x + seen.w && seen.x <= b.x + b.w && b.y <= seen.y + seen.h && seen.y <= b.y + b.h
    // your own other tab is not somebody else: no ring, no pointer
    const here = people(this.host.peers(), this.host.mine).filter((p) => p.page === store.pageId && !p.self)
    const rings = document.createDocumentFragment()
    for (const p of here) {
      const color = peerColor(p.actor)
      let n = 0
      for (const id of p.where.sel) {
        if (n >= RINGS_MAX) break
        const it = itemOf(store.page, id)
        if (!it) continue
        let b: Box | null = null
        if (isShape(it)) b = shapeBounds(it)
        else if (isEdge(it)) b = canvas.routeOf(it).box
        if (!b || !inView(b)) continue
        n++
        const ring = document.createElement('div')
        ring.className = 'd-peer-ring'
        ring.style.left = `${b.x}px`
        ring.style.top = `${b.y}px`
        ring.style.width = `${Math.max(1, b.w)}px`
        ring.style.height = `${Math.max(1, b.h)}px`
        ring.style.setProperty('--peer', color)
        ring.dataset.actor = p.actor
        rings.append(ring)
      }
    }
    for (const old of [...this.layer.querySelectorAll('.d-peer-ring')]) old.remove()
    this.layer.prepend(rings)
    // pointers: kept per person, so a move glides instead of jumping
    const live = new Set<string>()
    for (const p of here) {
      const pt = p.where.pointer
      if (!pt || p.away || !inView({ x: pt.x, y: pt.y, w: 0, h: 0 })) continue
      live.add(p.actor)
      let c = this.cursors.get(p.actor)
      if (!c) {
        c = document.createElement('div')
        c.className = 'd-peer'
        c.dataset.actor = p.actor
        const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        arrow.setAttribute('viewBox', '0 0 16 20')
        arrow.setAttribute('width', '16')
        arrow.setAttribute('height', '20')
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('d', 'M1 1l13 10-6 1-3 6z')
        arrow.append(path)
        const tag = document.createElement('span')
        tag.className = 'd-peer-name'
        c.append(arrow, tag)
        this.layer.append(c)
        this.cursors.set(p.actor, c)
      }
      c.style.setProperty('--peer', peerColor(p.actor))
      c.style.left = `${pt.x}px`
      c.style.top = `${pt.y}px`
      const tag = c.querySelector('.d-peer-name')!
      if (tag.textContent !== (p.name || '?')) tag.textContent = p.name || '?'
    }
    for (const [actor, c] of this.cursors) if (!live.has(actor)) { c.remove(); this.cursors.delete(actor) }
  }
}
