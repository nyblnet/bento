// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Present: a drawing becomes a talk without leaving the file. The steps are
// the frames, in reading order, page by page (presentplan.ts says which and
// where the camera stands). What the audience sees IS the canvas, through the
// camera, with the chrome hidden: nothing is drawn twice, so a step looks
// exactly as the board does.
//
// RULES THIS FILE KEEPS
// - Presenting never edits the drawing. A layer over the canvas takes every
//   pointer, wheel, key, clipboard and drop event while it is up, so no
//   gesture reaches the editor; the steps, the camera and the laser are the
//   reader's, never the file's.
// - Leaving puts back the page, the camera and the selection there were,
//   exactly.
// - The camera always arrives. A move is a requestAnimationFrame tween, and a
//   hidden tab runs no frames, so the end is also set by a timer, on
//   visibilitychange, on any next move, and on leaving. Reduced motion cuts.
// - Colours from the drawing reach a style only through a strict hex check.
// - Every word goes through t(), and text from the drawing through
//   textContent.

import './present.css'
import { t } from './i18n.ts'
import { isShape, type Box } from './model.ts'
import type { Store } from './store.ts'
import { PAPER, Z_MAX, Z_MIN, type Canvas } from './canvas.ts'
import { TITLE_ROOM, camAt, camFor, ease, presentSteps, stepBox, stepHere, stepOfPage, travelMs, type Cam, type Step } from './presentplan.ts'

const svgIcon = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

/** The bar's Present button. */
export const PRESENT_ICON = svgIcon('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M10.5 8.2v4.6l4-2.3z" fill="currentColor"/><path d="M12 17v3M8.5 20h7"/>')
const PREV = svgIcon('<path d="M15 6l-6 6 6 6"/>')
const NEXT = svgIcon('<path d="M9 6l6 6-6 6"/>')
const LASER = svgIcon('<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>')
const EXIT = svgIcon('<path d="M6 6l12 12M18 6L6 18"/>')

const HEX = /^#[0-9a-fA-F]{3,8}$/
const IDLE_MS = 2600
const TRAIL_MS = 520
const SWIPE = 40

export interface PresentState {
  /** 0-based */
  step: number
  steps: number
  pageId: string
  frameId: string | null
  /** a camera move is under way */
  moving: boolean
  laser: boolean
}

interface Travel { from: Cam; to: Cam; start: number; ms: number; raf: number; timer: ReturnType<typeof setTimeout>; hole0: Box | null; hole1: Box | null }

export class Presenter {
  active = false
  private steps: Step[] = []
  private at = 0
  private saved: { pageId: string; cam: Cam; selection: string[] } | null = null
  private travel: Travel | null = null
  private hole: Box | null = null
  private digits = ''
  private digitTimer: ReturnType<typeof setTimeout> | undefined
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private laser = false
  private trail: Array<{ x: number; y: number; t: number }> = []
  private trailRaf = 0
  private press: { id: number; x: number; y: number; type: string; onControls: boolean } | null = null
  private wheelAt = 0
  private fullscreen = false
  private off: Array<() => void> = []
  private resize: ResizeObserver | null = null

  // the layer, built on entering and dropped on leaving
  private layer: HTMLElement | null = null
  private veil: SVGPathElement | null = null
  private curtain: HTMLElement | null = null
  private ink: HTMLCanvasElement | null = null
  private dot: HTMLElement | null = null
  private bar: HTMLElement | null = null
  private count: HTMLElement | null = null
  private name: HTMLElement | null = null
  private live: HTMLElement | null = null
  private controls: HTMLElement | null = null
  private laserBtn: HTMLButtonElement | null = null

  constructor(private store: Store, private canvas: Canvas, private onChange: () => void = () => {}) {}

  /** The steps the drawing would present now. */
  plan(): Step[] {
    return presentSteps(this.store.doc, (p) => p.shapes.length > 0)
  }

  state(): PresentState | null {
    if (!this.active) return null
    const s = this.steps[this.at]
    return { step: this.at, steps: this.steps.length, pageId: s?.pageId ?? '', frameId: s?.frameId ?? null, moving: !!this.travel, laser: this.laser }
  }

  /**
   * Present from step `at` (0-based), from the frame in the middle of the
   * view ('here'), or from the open page's first step ('page', what F5 does).
   * Already presenting, it goes to that step. False when there is nothing to
   * present.
   */
  start(at: number | 'here' | 'page' = 0): boolean {
    if (this.active) { this.go(typeof at === 'number' ? at : this.at); return true }
    const steps = this.plan()
    if (!steps.length) return false
    const v = this.canvas.viewBox()
    const first = at === 'here'
      ? stepHere(steps, this.store.doc, this.store.pageId, { x: v.x + v.w / 2, y: v.y + v.h / 2 })
      : at === 'page' ? stepOfPage(steps, this.store.doc, this.store.pageId)
      : Math.min(Math.max(0, Math.floor(Number.isFinite(at) ? at : 0)), steps.length - 1)
    // A gesture under way (F5 pressed mid-drag) keeps its pointer captured by
    // the canvas, so it would go on moving shapes under the talk: put back
    // whatever it had started, before the camera is taken.
    this.canvas.cancelDrag()
    this.saved = { pageId: this.store.pageId, cam: { ...this.canvas.cam }, selection: [...this.store.selection] }
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused !== document.body) focused.blur()
    this.steps = steps
    this.at = -1
    this.active = true
    this.store.select([])
    this.build()
    document.body.classList.add('dp-on')
    this.listen()
    this.enterFullscreen()
    this.wake()
    this.go(first)
    this.layer!.focus({ preventScroll: true })
    // a menu that started this hands focus back to its button when it closes
    requestAnimationFrame(() => { if (this.active && !this.layer!.contains(document.activeElement)) this.layer!.focus({ preventScroll: true }) })
    this.onChange()
    return true
  }

  next(): void { if (this.active) this.go(this.at + 1) }
  prev(): void { if (this.active) this.go(this.at - 1) }

  /** Go to step `i` (0-based); past either end stays at that end. */
  go(i: number): void {
    if (!this.active || !this.steps.length) return
    const to = Math.min(Math.max(0, Math.floor(i)), this.steps.length - 1)
    if (to === this.at && this.at >= 0) { this.settle(); return }
    const fromStep = this.steps[this.at]
    const step = this.steps[to]
    this.at = to
    const turnPage = step.pageId !== this.store.pageId
    const hole0 = this.hole
    this.settle()
    if (turnPage) {
      this.store.openPage(step.pageId)
      this.store.select([])
    }
    const target = this.target()
    const hole1 = this.holeOf(step)
    if (!target) { this.hole = hole1; this.paintVeil(); this.paint(); return }
    const firstStep = !fromStep
    if (turnPage && !firstStep) {
      // pages are not side by side: the board fades through to the next one
      this.canvas.setCamera(target)
      this.hole = hole1
      this.paintVeil()
      this.fade()
    } else if (firstStep && turnPage) {
      this.canvas.setCamera(target)
      this.hole = hole1
      this.paintVeil()
    } else {
      this.move(target, hole0 ?? hole1, hole1)
    }
    this.paint()
  }

  /** Leave: the page, camera and selection there were before, exactly. */
  exit(): void {
    if (!this.active) return
    this.settle()
    this.active = false
    for (const f of this.off) f()
    this.off = []
    this.resize?.disconnect()
    this.resize = null
    clearTimeout(this.idleTimer)
    clearTimeout(this.digitTimer)
    cancelAnimationFrame(this.trailRaf)
    this.trail = []
    this.digits = ''
    this.laser = false
    this.layer?.remove()
    this.layer = this.veil = this.curtain = this.ink = this.dot = this.bar = this.count = this.name = this.live = this.controls = this.laserBtn = null
    this.hole = null
    document.body.classList.remove('dp-on')
    if (this.fullscreen) {
      this.fullscreen = false
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { /* already out */ })
    }
    const saved = this.saved
    this.saved = null
    if (saved) {
      if (this.store.doc.pages.some((p) => p.id === saved.pageId)) this.store.openPage(saved.pageId)
      this.canvas.setCamera(saved.cam)
      const there = new Set(this.store.page.shapes.map((s) => s.id))
      this.store.select(saved.selection.filter((id) => there.has(id)))
    }
    this.canvas.root.focus({ preventScroll: true })
    this.onChange()
  }

  setLaser(on: boolean): void {
    if (!this.active) return
    this.laser = on
    this.layer?.classList.toggle('dp-laser', on)
    this.laserBtn?.setAttribute('aria-pressed', String(on))
    this.laserBtn?.classList.toggle('on', on)
    if (!on) { this.dot?.classList.remove('on'); this.trail = []; this.drawTrail() }
  }

  // ───────────────────────────────────────────────────────────── the camera

  private screen(): { W: number; H: number } {
    return { W: this.canvas.root.clientWidth || innerWidth, H: this.canvas.root.clientHeight || innerHeight }
  }

  /** Where the camera stands for the current step, in the screen as it is now. */
  private target(): Cam | null {
    const step = this.steps[this.at]
    if (!step) return null
    const box = stepBox(this.store.page, step, () => this.canvas.contentBounds())
    if (!box) return null
    const { W, H } = this.screen()
    const least = this.canvas.small ? 0.001 : Z_MIN
    return camFor(box, W, H, !!step.frameId, least, Z_MAX)
  }

  /** The part of the board left clear of the veil: a frame and its title. */
  private holeOf(step: Step | undefined): Box | null {
    if (!step?.frameId) return null
    const f = this.store.page.shapes.find((s) => s.id === step.frameId)
    if (!f || !isShape(f)) return null
    const room = f.text?.trim() ? TITLE_ROOM : 0
    return { x: f.x, y: f.y - room, w: f.w, h: f.h + room }
  }

  private reduced(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  private move(to: Cam, hole0: Box | null, hole1: Box | null): void {
    const from = { ...this.canvas.cam }
    const { W, H } = this.screen()
    if (this.reduced() || document.visibilityState === 'hidden' || (from.x === to.x && from.y === to.y && from.z === to.z)) {
      this.canvas.setCamera(to)
      this.hole = hole1
      this.paintVeil()
      return
    }
    const ms = travelMs(from, to, W, H)
    const tw: Travel = { from, to, start: performance.now(), ms, raf: 0, timer: setTimeout(() => this.settle(), ms + 250), hole0: hole0 ?? hole1, hole1 }
    this.travel = tw
    const frame = (now: number): void => {
      if (this.travel !== tw) return
      const k = (now - tw.start) / tw.ms
      if (k >= 1) { this.settle(); return }
      const e = ease(k)
      const { W, H } = this.screen()
      this.canvas.setCamera(camAt(tw.from, tw.to, e, W, H))
      this.hole = mix(tw.hole0, tw.hole1, e)
      this.paintVeil()
      tw.raf = requestAnimationFrame(frame)
    }
    tw.raf = requestAnimationFrame(frame)
    this.layer?.classList.add('dp-moving')
  }

  /** Finish any move now, at its end. */
  private settle(): void {
    const tw = this.travel
    if (!tw) return
    this.travel = null
    cancelAnimationFrame(tw.raf)
    clearTimeout(tw.timer)
    this.canvas.setCamera(tw.to)
    this.hole = tw.hole1
    this.paintVeil()
    this.layer?.classList.remove('dp-moving')
  }

  /** The screen changed size (fullscreen, a turned phone): stand where the
   *  step wants to be in the new one. */
  private refit(): void {
    if (!this.active) return
    const target = this.target()
    if (!target) return
    if (this.travel) { this.travel.to = target; return }
    this.canvas.setCamera(target)
    this.paintVeil()
  }

  /** The drawing changed under the talk (an undo elsewhere, a restore): the
   *  steps are worked out again, and the one on screen is kept if it is still
   *  there. */
  private replan(): void {
    if (!this.active) return
    const cur = this.steps[this.at]
    const steps = this.plan()
    if (!steps.length) { this.exit(); return }
    this.steps = steps
    const same = steps.findIndex((s) => s.pageId === cur?.pageId && s.frameId === cur?.frameId)
    this.at = same >= 0 ? same : Math.min(this.at, steps.length - 1)
    this.settle()
    const step = this.steps[this.at]
    if (step.pageId !== this.store.pageId) this.store.openPage(step.pageId)
    this.hole = this.holeOf(step)
    const target = this.target()
    if (target) this.canvas.setCamera(target)
    this.paintVeil()
    this.paint()
  }

  private fade(): void {
    const c = this.curtain
    if (!c || this.reduced()) return
    c.classList.remove('go')
    void c.offsetWidth
    c.classList.add('go')
  }

  // ─────────────────────────────────────────────────────────────── the layer

  private build(): void {
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] => {
      const n = document.createElement(tag)
      n.className = cls
      return n
    }
    const layer = (this.layer = el('div', 'dp-layer'))
    layer.tabIndex = -1
    layer.setAttribute('role', 'application')
    layer.setAttribute('aria-roledescription', t('Presentation'))
    layer.setAttribute('aria-label', this.store.doc.title || t('Presentation'))
    const NS = 'http://www.w3.org/2000/svg'
    const veilSvg = document.createElementNS(NS, 'svg')
    veilSvg.classList.add('dp-veil')
    veilSvg.setAttribute('aria-hidden', 'true')
    const veil = (this.veil = document.createElementNS(NS, 'path'))
    veil.setAttribute('fill-rule', 'evenodd')
    veilSvg.append(veil)
    const curtain = (this.curtain = el('div', 'dp-curtain'))
    curtain.setAttribute('aria-hidden', 'true')
    const ink = (this.ink = el('canvas', 'dp-ink'))
    ink.setAttribute('aria-hidden', 'true')
    const dot = (this.dot = el('div', 'dp-dot'))
    dot.setAttribute('aria-hidden', 'true')
    const progress = el('div', 'dp-progress')
    progress.setAttribute('aria-hidden', 'true')
    this.bar = el('div', 'dp-bar')
    progress.append(this.bar)
    const controls = (this.controls = el('div', 'dp-controls'))
    controls.setAttribute('role', 'toolbar')
    controls.setAttribute('aria-label', t('Presentation'))
    const btn = (ico: string, tip: string, run: () => void): HTMLButtonElement => {
      const b = el('button', 'dp-btn')
      b.type = 'button'
      b.innerHTML = ico // our own constant markup, never the drawing's
      b.title = tip
      b.setAttribute('aria-label', tip)
      b.addEventListener('click', (e) => { e.stopPropagation(); run(); this.wake() })
      return b
    }
    const where = el('div', 'dp-where')
    this.count = el('span', 'dp-count')
    this.name = el('span', 'dp-name')
    where.append(this.count, this.name)
    this.laserBtn = btn(LASER, t('Laser pointer (L)'), () => this.setLaser(!this.laser))
    this.laserBtn.setAttribute('aria-pressed', 'false')
    controls.append(
      btn(PREV, t('Previous (←)'), () => this.prev()),
      where,
      btn(NEXT, t('Next (→)'), () => this.next()),
      el('span', 'dp-sep'),
      this.laserBtn,
      btn(EXIT, t('Exit (Esc)'), () => this.exit()),
    )
    const live = (this.live = el('div', 'dp-sr'))
    live.setAttribute('aria-live', 'polite')
    layer.append(veilSvg, curtain, ink, progress, controls, dot, live)
    document.body.append(layer)
    this.sizeInk()
  }

  /** The counter, the name of the step, the progress line, the announcement. */
  private paint(): void {
    if (!this.layer) return
    const n = this.steps.length
    const words = t('{n} of {total}', { n: String(this.at + 1), total: String(n) })
    this.count!.textContent = this.digits ? t('Go to {n}', { n: this.digits }) : words
    const step = this.steps[this.at]
    let label = ''
    if (step?.frameId) {
      const f = this.store.page.shapes.find((s) => s.id === step.frameId)
      label = (f?.text ?? '').split('\n')[0].trim()
    } else label = this.store.page.name
    this.name!.textContent = label.slice(0, 120)
    this.name!.hidden = !label
    this.bar!.style.width = `${n ? ((this.at + 1) / n) * 100 : 0}%`
    this.live!.textContent = label ? `${words}: ${label.slice(0, 120)}` : words
    const bg = this.store.page.bg
    const paper = typeof bg === 'string' && HEX.test(bg) ? bg : PAPER
    this.veil?.setAttribute('fill', paper)
    if (this.curtain) this.curtain.style.backgroundColor = paper
  }

  /** The board outside the frame shown is veiled in its own colour (checked
   *  as the canvas checks it, in paint()). */
  private paintVeil(): void {
    const v = this.veil
    if (!v) return
    const h = this.hole
    if (!h) { v.setAttribute('d', ''); return }
    const { W, H } = this.screen()
    const a = this.canvas.toScreen({ x: h.x, y: h.y })
    const b = this.canvas.toScreen({ x: h.x + h.w, y: h.y + h.h })
    const g = 10
    const r = (n: number): string => String(Math.round(n * 10) / 10)
    const out = `M-10 -10H${r(W + 10)}V${r(H + 10)}H-10Z`
    const hole = `M${r(a.x - g)} ${r(a.y - g)}H${r(b.x + g)}V${r(b.y + g)}H${r(a.x - g)}Z`
    v.setAttribute('d', `${out}${hole}`)
  }

  /** Controls show on a move of the mouse and hide again when it rests. */
  private wake(): void {
    const l = this.layer
    if (!l) return
    l.classList.remove('dp-idle')
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (!this.layer || this.controls?.matches(':hover') || this.controls?.contains(document.activeElement)) { this.wake(); return }
      this.layer.classList.add('dp-idle')
    }, IDLE_MS)
  }

  private async enterFullscreen(): Promise<void> {
    const root = document.documentElement
    if (document.fullscreenElement || typeof root.requestFullscreen !== 'function') return
    try {
      await root.requestFullscreen({ navigationUI: 'hide' })
      // the talk may have ended while the browser was asked
      if (!this.active) { if (document.fullscreenElement) await document.exitFullscreen(); return }
      this.fullscreen = true
    } catch { /* no gesture, or not allowed here: the window is filled instead */ }
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) { this.fullscreen = false; document.exitFullscreen?.().catch(() => {}) }
    else void this.enterFullscreen()
  }

  // ───────────────────────────────────────────────────────────── the input

  private listen(): void {
    const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opts: AddEventListenerOptions = {}): void => {
      const h = fn as EventListener
      target.addEventListener(type, h, opts)
      this.off.push(() => target.removeEventListener(type, h, opts))
    }
    const layer = this.layer!
    const capture = { capture: true }
    on<KeyboardEvent>(window, 'keydown', (e) => this.onKey(e), capture)
    on<KeyboardEvent>(window, 'keyup', (e) => e.stopImmediatePropagation(), capture)
    // nothing may be pasted, cut, copied out of the editor's state or dropped
    for (const type of ['paste', 'cut', 'copy', 'dragover', 'drop']) {
      on(window, type, (e) => { e.stopImmediatePropagation(); e.preventDefault() }, capture)
    }
    on<PointerEvent>(layer, 'pointerdown', (e) => this.onDown(e))
    on<PointerEvent>(layer, 'pointermove', (e) => this.onMove(e))
    on<PointerEvent>(layer, 'pointerup', (e) => this.onUp(e))
    on<PointerEvent>(layer, 'pointercancel', () => { this.press = null })
    on<PointerEvent>(layer, 'pointerleave', () => this.dot?.classList.remove('on'))
    on<MouseEvent>(layer, 'contextmenu', (e) => e.preventDefault())
    on<MouseEvent>(layer, 'dblclick', (e) => e.preventDefault())
    on<WheelEvent>(layer, 'wheel', (e) => this.onWheel(e), { passive: false })
    on(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') this.settle() })
    on(document, 'fullscreenchange', () => {
      // Escape in fullscreen is the browser's: it ends the show as well
      if (this.fullscreen && !document.fullscreenElement) { this.fullscreen = false; this.exit() }
    })
    on(window, 'resize', () => this.sizeInk())
    this.resize = new ResizeObserver(() => { this.refit(); this.sizeInk() })
    this.resize.observe(this.canvas.root)
    this.off.push(this.store.on('doc', () => this.replan()))
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.active) return
    // nothing typed while presenting reaches the editor or the app's keys
    e.stopImmediatePropagation()
    const mod = e.metaKey || e.ctrlKey
    const key = e.key
    const done = (): void => e.preventDefault()
    const onButton = e.target instanceof HTMLButtonElement && this.controls?.contains(e.target)
    if (onButton && (key === 'Enter' || key === ' ')) return // the button's own click
    if (mod || e.altKey) {
      // the editor's chords (save, undo, select all, zoom) do nothing here
      if (mod && /^[asdzyx=+\-0]$/i.test(key)) done()
      if (mod && key === 'Enter') { done(); this.exit() }
      return
    }
    if (/^[0-9]$/.test(key)) {
      this.digits = (this.digits + key).slice(-4)
      clearTimeout(this.digitTimer)
      this.digitTimer = setTimeout(() => { this.digits = ''; this.paint() }, 2500)
      this.paint()
      done(); return
    }
    switch (key) {
      case 'ArrowRight': case 'ArrowDown': case ' ': case 'PageDown': case 'n': case 'N':
        this.digits = ''; this.next(); done(); return
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': case 'p': case 'P':
        this.digits = ''; this.prev(); done(); return
      case 'Home': this.digits = ''; this.go(0); done(); return
      case 'End': this.digits = ''; this.go(this.steps.length - 1); done(); return
      case 'Enter': {
        const n = this.digits ? parseInt(this.digits, 10) : 0
        this.digits = ''
        clearTimeout(this.digitTimer)
        if (n) this.go(n - 1)
        else this.next()
        this.paint()
        done(); return
      }
      case 'Escape':
        if (this.digits) { this.digits = ''; this.paint() } else this.exit()
        done(); return
      case 'l': case 'L': this.setLaser(!this.laser); this.wake(); done(); return
      case 'f': case 'F': this.toggleFullscreen(); done(); return
      case 'F5': done(); return
      case 'Tab': this.wake(); return // through the controls
    }
  }

  private onDown(e: PointerEvent): void {
    const onControls = !!this.controls?.contains(e.target as Node)
    if (e.pointerType === 'mouse') this.wake()
    if (onControls) return
    this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, type: e.pointerType, onControls }
    try { this.layer?.setPointerCapture(e.pointerId) } catch { /* a synthetic event has nothing to capture */ }
    if (this.laser) this.point(e.clientX, e.clientY)
    e.preventDefault()
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerType === 'mouse') this.wake()
    if (!this.laser) return
    // a finger points only while it is down; a mouse whenever it moves
    if (e.pointerType !== 'mouse' && this.press?.id !== e.pointerId) return
    if (this.controls?.contains(e.target as Node)) { this.dot?.classList.remove('on'); return }
    this.point(e.clientX, e.clientY)
  }

  private onUp(e: PointerEvent): void {
    const p = this.press
    this.press = null
    if (!p || p.id !== e.pointerId || p.onControls) return
    if (p.type !== 'mouse' && this.laser) this.dot?.classList.remove('on')
    const dx = e.clientX - p.x, dy = e.clientY - p.y
    if (p.type !== 'mouse' && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.2) {
      // a swipe: the next step comes in from the right
      if (dx < 0) this.next(); else this.prev()
      return
    }
    if (this.laser || Math.hypot(dx, dy) > 8) return
    if (p.type === 'mouse') { if (e.button === 0) this.next(); return }
    // a tap: the left third goes back, the rest goes on; either shows the controls
    this.wake()
    if (e.clientX < (this.layer?.clientWidth ?? innerWidth) / 3) this.prev(); else this.next()
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) < 24) return
    const now = performance.now()
    // a trackpad's one swipe is many events: one step per gesture
    if (now - this.wheelAt < 600) { this.wheelAt = now; return }
    this.wheelAt = now
    if (e.deltaY > 0) this.next(); else this.prev()
  }

  // ───────────────────────────────────────────────────────────── the laser

  private sizeInk(): void {
    const c = this.ink
    if (!c) return
    const dpr = Math.min(3, devicePixelRatio || 1)
    const w = Math.max(1, Math.round(innerWidth * dpr)), h = Math.max(1, Math.round(innerHeight * dpr))
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.drawTrail() }
  }

  /** The dot is drawn in screen space, over the board, never in it. */
  private point(x: number, y: number): void {
    const d = this.dot
    if (!d) return
    d.style.left = `${x}px`
    d.style.top = `${y}px`
    d.classList.add('on')
    if (this.reduced()) return
    this.trail.push({ x, y, t: performance.now() })
    if (this.trail.length > 64) this.trail.shift()
    if (!this.trailRaf) this.trailRaf = requestAnimationFrame(() => this.drawTrail())
  }

  private drawTrail(): void {
    this.trailRaf = 0
    const c = this.ink
    const g = c?.getContext('2d')
    if (!c || !g) return
    const now = performance.now()
    while (this.trail.length && now - this.trail[0].t > TRAIL_MS) this.trail.shift()
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, c.width, c.height)
    const pts = this.trail
    if (pts.length < 2) return
    const dpr = c.width / Math.max(1, innerWidth)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    for (let i = 1; i < pts.length; i++) {
      const life = 1 - (now - pts[i].t) / TRAIL_MS
      if (life <= 0) continue
      g.strokeStyle = `rgba(239, 37, 47, ${(life * 0.85).toFixed(3)})`
      g.lineWidth = 1.5 + life * 4.5
      g.beginPath()
      g.moveTo(pts[i - 1].x, pts[i - 1].y)
      g.lineTo(pts[i].x, pts[i].y)
      g.stroke()
    }
    this.trailRaf = requestAnimationFrame(() => this.drawTrail())
  }
}

const mix = (a: Box | null, b: Box | null, k: number): Box | null => {
  if (!a || !b) return b
  const l = (p: number, q: number): number => p + (q - p) * k
  return { x: l(a.x, b.x), y: l(a.y, b.y), w: l(a.w, b.w), h: l(a.h, b.h) }
}
