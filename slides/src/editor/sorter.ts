// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The slide sorter: the whole deck as a grid of slides, grouped under named
// sections, to reorder, select, duplicate, hide and delete many at once
// (PowerPoint's Slide Sorter, Keynote's light table). G opens and closes it.
//
// THE TILES ARE PARENTS. A slide's interactive states are not tiles: a parent
// with states shows a stacked card and a count, and every operation here goes
// through slidesel.ts / sections.ts, which treat a parent and its states as one
// unit — so a state can never be dragged away from its parent.
//
// It covers the canvas and the notes (inside .ed-centre) and shares the
// editor's slide selection (the sidebar's thumbSel) and current slide, so the
// sidebar, ⌘C/⌘V and the canvas agree with it. Every change is one call on
// the host, which is one store.commit, which is one undo step. Undo, save,
// the palette, Present and the panel keys pass through to the editor: the
// sorter is NOT one of the editor's MODAL surfaces; its own keys are taken in
// the capture phase, before the editor's listener sees them.

import type { Slide } from '../model'
import { renderThumbnail } from '../render'
import { t, isRtl } from '../i18n'
import { ICONS } from '../icons'
import { lsGet, lsSet } from '../../../kernel/src/storage.ts'
import { expand, parentOf, parents as selParents, range as selRange, toggle as selToggle } from './slidesel'
import { labelOf, planMove, sectionsOf, type Section } from '../sections'
import { promptNewSection, renameSection, sectionHeader, sectionMenuItems, type SectionHost } from './sectionsui'
import type { CtxItem } from './ctxmenu'
import { MOD } from './commands'
import { modalOpen } from './keyowner'
import './sorter.css'

/** The find chords: ⌘F and ⌥⌘F on a Mac; Ctrl+F and Ctrl+H elsewhere.
 *  Matches findbar.ts's isFindChord / isReplaceChord. */
const isFindChord = (ev: KeyboardEvent) => {
  if (ev.shiftKey) return false
  const k = ev.key.toLowerCase()
  if (MOD === '⌘') return ev.metaKey && (ev.altKey ? ev.code === 'KeyF' : k === 'f')
  return ev.ctrlKey && !ev.altKey && (k === 'f' || (k === 'h' && !ev.metaKey))
}

export interface SorterHost extends SectionHost {
  /** the editor's slide selection (parent indices); empty = the current slide */
  getSel(): number[]
  setSel(parents: number[]): void
  goTo(i: number): void
  moveSlides(from: number[], to: number, join: 'next' | 'prev', asSections?: boolean): void
  removeSlides(idx: number[]): void
  duplicateSlides(idx: number[]): void
  hideSlides(idx: number[]): void
  addSection(at: number, name: string): void
  /** the number the sidebar shows on slide i ('—' for a hidden one) */
  slideNumber(i: number): string
  /** the sorter closed; give the canvas its keyboard back */
  closed(): void
}

const ZOOM_KEY = 'bento-sorter-zoom'
const ZOOM = { min: 120, max: 420, step: 20, def: 220 }
/** surfaces built per frame: a 200-slide deck opens without a long freeze */
const CHUNK = 12
/** what a typing key must not reach while the sorter shows: the canvas tools */
const PASS_KEYS = new Set(['?', '[', ']', '/'])

export class SlideSorter {
  readonly el: HTMLElement
  private grid: HTMLElement
  private bar: HTMLElement
  private zoomInput: HTMLInputElement
  private buttons: Record<'add' | 'dup' | 'hide' | 'del', HTMLButtonElement>
  private zoom: number
  private offs: Array<() => void> = []
  private cache = new Map<string, { sig: string; box: HTMLElement }>()
  private ctxSig = ''
  private gen = 0
  private refreshTimer = 0
  /** the far end of a Shift+arrow range (the current slide is its anchor) */
  private focusIdx = -1
  private drag: { from: number[]; asSections: boolean } | null = null
  open = false

  constructor(private host: SorterHost, private mount: HTMLElement) {
    this.el = document.createElement('div')
    this.el.className = 'ed-sorter'
    this.el.setAttribute('role', 'region')
    this.bar = document.createElement('div')
    this.bar.className = 'ed-sorter-bar'
    this.bar.setAttribute('role', 'toolbar')
    this.grid = document.createElement('div')
    this.grid.className = 'ed-sorter-grid'
    this.grid.tabIndex = 0
    this.grid.setAttribute('role', 'listbox')
    this.grid.setAttribute('aria-multiselectable', 'true')
    const z = Number(lsGet(ZOOM_KEY))
    this.zoom = Number.isFinite(z) && z >= ZOOM.min && z <= ZOOM.max ? z : ZOOM.def
    this.zoomInput = document.createElement('input')
    this.buttons = {
      add: this.button(ICONS.plus, () => this.promptAddSection(this.targets()[0] ?? this.host.store.currentIndex)),
      dup: this.button(ICONS.copy, () => this.host.duplicateSlides(this.targets())),
      hide: this.button(ICONS.eyeOff, () => this.host.hideSlides(this.targets())),
      del: this.button(ICONS.trash, () => this.host.removeSlides(this.targets())),
    }
    this.buttons.del.classList.add('ed-sorter-danger')
    this.el.append(this.bar, this.grid)
    this.wireGrid()
  }

  private button(icon: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ed-btn ed-sorter-btn'
    b.innerHTML = icon // trusted markup from icons.ts; the label is set as text
    b.appendChild(document.createElement('span'))
    b.addEventListener('click', () => { if (!this.host.readOnly()) run() })
    return b
  }

  private label(b: HTMLButtonElement, text: string, keys?: string) {
    b.querySelector('span')!.textContent = text
    b.title = keys ? `${text} (${keys})` : text
  }

  /** Build the bar's words now: the language may have changed since. */
  private buildBar() {
    this.bar.replaceChildren()
    const title = document.createElement('h2')
    title.className = 'ed-sorter-title'
    title.textContent = t('Slide sorter')
    this.el.setAttribute('aria-label', t('Slide sorter'))
    this.grid.setAttribute('aria-label', t('Slides'))
    this.label(this.buttons.add, t('Add section'))
    this.label(this.buttons.dup, t('Duplicate'), `${MOD}D`)
    this.label(this.buttons.del, t('Delete'), '⌫')
    const tools = document.createElement('div')
    tools.className = 'ed-sorter-tools'
    tools.append(this.buttons.add, this.buttons.dup, this.buttons.hide, this.buttons.del)
    const zoom = this.zoomInput
    zoom.type = 'range'
    zoom.className = 'ed-sorter-zoom'
    zoom.min = String(ZOOM.min); zoom.max = String(ZOOM.max); zoom.step = String(ZOOM.step)
    zoom.value = String(this.zoom)
    zoom.setAttribute('aria-label', t('Zoom'))
    zoom.title = t('Zoom')
    zoom.oninput = () => this.setZoom(Number(zoom.value))
    const done = document.createElement('button')
    done.type = 'button'
    done.className = 'ed-btn ed-sorter-done'
    done.textContent = t('Done')
    done.title = `${t('Done')} (Esc)`
    done.addEventListener('click', () => this.close())
    const spacer = document.createElement('div')
    spacer.className = 'ed-sorter-spacer'
    this.bar.append(title, tools, spacer, zoom, done)
  }

  // --- open / close ----------------------------------------------------------

  show() {
    if (this.open) return
    this.open = true
    this.host.store.select([]) // nothing on the hidden canvas may answer Delete
    this.buildBar()
    this.mount.classList.add('ed-sorting')
    this.mount.appendChild(this.el)
    const s = this.host.store
    this.offs.push(
      s.on('slides', () => this.rebuild()),
      s.on('current', () => { this.focusIdx = -1; this.paint(true) }),
      s.on('doc', () => this.scheduleRefresh()),
      // something on the slide was selected (an insert from ⌘K or the topbar
      // selects what it made): that is on the canvas this view covers
      s.on('selection', () => { if (s.selection.length) this.close() }),
    )
    document.addEventListener('keydown', this.onKey, true)
    this.offs.push(() => document.removeEventListener('keydown', this.onKey, true))
    this.focusIdx = -1
    this.rebuild()
    this.grid.focus({ preventScroll: true })
    this.paint(true)
  }

  close() {
    if (!this.open) return
    this.open = false
    this.offs.splice(0).forEach((off) => off())
    clearTimeout(this.refreshTimer)
    this.gen++
    this.cache.clear() // pictures are only kept while the sorter is open
    this.ctxSig = ''
    this.el.remove()
    this.mount.classList.remove('ed-sorting')
    this.host.closed()
  }

  toggle() { if (this.open) this.close(); else this.show() }

  // --- grid ------------------------------------------------------------------

  private get doc() { return this.host.store.doc }

  /** What the toolbar and the keys act on: the selection, else the current slide. */
  targets(): number[] {
    const sel = this.host.getSel()
    return sel.length ? sel : selParents(this.doc.slides, [this.host.store.currentIndex])
  }

  private contextSig(): string {
    const d = this.doc
    // what a slide's picture depends on besides the slide and its page
    // number (in the per-slide sig): the theme, size, title and properties
    // ({{title}}, {{pages}}), fonts and pictures — by key AND length, so
    // "Compress pictures" (same keys, new bytes) re-renders
    const assets = Object.entries(d.assets ?? {}).map(([k, v]) => `${k}:${v.length}`)
    return JSON.stringify([d.title, d.meta, d.size, d.theme, d.present, d.layouts?.length, d.fonts ?? [], assets,
      d.slides.filter((s) => !s.stateOf).length])
  }

  private tileWidth() { return this.zoom }

  /** Size a rendered surface to `w` without rendering it again. */
  private fit(box: HTMLElement, w: number) {
    const { width, height } = this.doc.size
    box.style.width = `${w}px`
    box.style.height = `${Math.round((height * w) / width)}px`
    const inner = box.firstElementChild as HTMLElement | null
    if (inner) inner.style.transform = `scale(${w / width})`
  }

  /** Rebuild now (a section folded or unfolded); the pictures are cached. */
  refresh() { if (this.open) this.rebuild() }

  /** Rebuild the grid: headers and tiles, reusing pictures that did not change. */
  private rebuild() {
    if (!this.open) return
    // a rename in progress keeps its field; the refresh after it catches up
    if (this.el.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement !== this.zoomInput) {
      this.scheduleRefresh()
      return
    }
    const gen = ++this.gen
    const ctx = this.contextSig()
    if (ctx !== this.ctxSig) { this.cache.clear(); this.ctxSig = ctx }
    const slides = this.doc.slides
    const secs = sectionsOf(slides)
    const scroll = this.grid.scrollTop
    this.grid.replaceChildren()
    this.grid.style.setProperty('--tile', `${this.tileWidth()}px`)
    const aspect = this.doc.size.height / this.doc.size.width
    this.grid.style.setProperty('--tile-h', `${Math.round(this.tileWidth() * aspect)}px`)
    const pending: Array<[HTMLElement, Slide, string]> = []
    const seen = new Set<string>()
    let sec = -1, page = 0
    slides.forEach((slide, i) => {
      if (!slide.stateOf) page++
      if (parentOf(slides, i) !== i) return // states ride inside their parent's tile
      const at = secs.findIndex((s) => s.start === i || (s.key === '' && i === s.parents[0]))
      if (at >= 0 && at !== sec) { sec = at; this.grid.appendChild(this.header(secs[at])) }
      const tile = this.tile(slide, i)
      if (sec >= 0 && this.host.isCollapsed(secs[sec].key)) tile.classList.add('ed-sec-collapsed')
      this.grid.appendChild(tile)
      seen.add(slide.id)
      // {{page}} reads the position, so a moved slide re-renders; the rest of
      // a reordered deck keeps its pictures
      const sig = `${page}|${JSON.stringify(slide)}`
      const hit = this.cache.get(slide.id)
      const frame = tile.querySelector<HTMLElement>('.ed-sorter-frame')!
      if (hit && hit.sig === sig) { this.fit(hit.box, this.tileWidth()); frame.appendChild(hit.box) } else pending.push([frame, slide, sig])
    })
    for (const id of [...this.cache.keys()]) if (!seen.has(id)) this.cache.delete(id)
    this.grid.scrollTop = scroll
    this.paint(false)
    this.renderChunks(pending, gen)
  }

  /** Build missing pictures a few per frame, newest rebuild only. */
  private renderChunks(queue: Array<[HTMLElement, Slide, string]>, gen: number) {
    const step = () => {
      if (gen !== this.gen || !this.open) return
      for (const [frame, slide, sig] of queue.splice(0, CHUNK)) {
        const box = renderThumbnail(slide, this.doc, this.tileWidth())
        this.cache.set(slide.id, { sig, box })
        frame.querySelector('.bento-thumb-surface')?.remove()
        frame.appendChild(box)
      }
      if (queue.length) next()
    }
    // a frame, or a short timer when frames are throttled (a hidden tab)
    const next = () => {
      let done = false
      const go = () => { if (!done) { done = true; step() } }
      requestAnimationFrame(go)
      setTimeout(go, 50)
    }
    step()
  }

  private scheduleRefresh() {
    clearTimeout(this.refreshTimer)
    this.refreshTimer = window.setTimeout(() => this.rebuild(), 150)
  }

  private header(sec: Section): HTMLElement {
    const head = sectionHeader(sec, this.host, 'ed-sorter-sec')
    if (sec.key && !this.host.readOnly()) {
      // drag a section by its header: it moves whole, onto a section boundary
      head.draggable = true
      head.addEventListener('dragstart', (ev) => {
        this.host.setSel(sec.parents)
        this.startDrag(ev, sec.parents, true)
      })
      head.addEventListener('dragend', () => this.endDrag())
    }
    return head
  }

  private tile(slide: Slide, i: number): HTMLElement {
    const slides = this.doc.slides
    const tile = document.createElement('div')
    tile.className = 'ed-sorter-tile'
    tile.id = `ed-sorter-t-${i}`
    tile.dataset.index = String(i)
    tile.setAttribute('role', 'option')
    const states = expand(slides, [i]).length - 1
    const frame = document.createElement('div')
    frame.className = 'ed-sorter-frame'
    if (states) frame.classList.add('ed-sorter-stack')
    frame.style.height = 'var(--tile-h)'
    const cap = document.createElement('div')
    cap.className = 'ed-sorter-cap'
    const num = document.createElement('span')
    num.className = 'ed-sorter-num'
    num.textContent = this.host.slideNumber(i)
    cap.appendChild(num)
    if (slide.hidden) {
      tile.classList.add('ed-sorter-hidden')
      const h = document.createElement('span')
      h.className = 'ed-sorter-mark'
      h.innerHTML = ICONS.eyeOff
      h.title = t('Hidden — skipped while presenting and left out of PDF export')
      cap.appendChild(h)
    }
    if (states) {
      const chip = document.createElement('span')
      chip.className = 'ed-sorter-states'
      chip.textContent = `⤷ ${states}`
      cap.appendChild(chip)
    }
    if (slide.name) {
      const n = document.createElement('span')
      n.className = 'ed-sorter-name'
      n.textContent = slide.name
      cap.appendChild(n)
    }
    tile.setAttribute('aria-label', num.textContent + (slide.name ? ` ${slide.name}` : ''))
    tile.append(frame, cap)
    tile.draggable = !this.host.readOnly()
    return tile
  }

  /** Selection, current slide and toolbar state, without rebuilding. */
  paint(reveal: boolean) {
    if (!this.open) return
    const slides = this.doc.slides
    const sel = new Set(this.targets())
    const cur = parentOf(slides, this.host.store.currentIndex)
    let active: HTMLElement | null = null
    for (const tile of this.grid.querySelectorAll<HTMLElement>('.ed-sorter-tile')) {
      const i = Number(tile.dataset.index)
      const on = sel.has(i)
      tile.classList.toggle('selected', on)
      tile.setAttribute('aria-selected', String(on))
      tile.classList.toggle('active', i === cur)
      if (i === (this.focusIdx >= 0 ? this.focusIdx : cur)) active = tile
    }
    if (active) {
      this.grid.setAttribute('aria-activedescendant', active.id)
      if (reveal) active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    const ro = this.host.readOnly()
    const targets = [...sel]
    const allHidden = targets.length > 0 && targets.every((i) => slides[i]?.hidden)
    const hide = this.buttons.hide
    hide.innerHTML = allHidden ? ICONS.eye : ICONS.eyeOff
    hide.appendChild(document.createElement('span'))
    this.label(hide, allHidden ? t('Show') : t('Hide'), 'H')
    for (const b of Object.values(this.buttons)) b.disabled = ro
  }

  private setZoom(w: number) {
    w = Math.max(ZOOM.min, Math.min(ZOOM.max, Math.round(w / ZOOM.step) * ZOOM.step))
    if (w === this.zoom) return
    this.zoom = w
    this.zoomInput.value = String(w)
    lsSet(ZOOM_KEY, String(w))
    this.grid.style.setProperty('--tile', `${w}px`)
    this.grid.style.setProperty('--tile-h', `${Math.round((w * this.doc.size.height) / this.doc.size.width)}px`)
    // zooming re-scales the pictures; it never renders them again
    for (const box of this.grid.querySelectorAll<HTMLElement>('.bento-thumb-surface')) this.fit(box, w)
    this.paint(true)
  }

  // --- pointer ---------------------------------------------------------------

  private tileOf(target: EventTarget | null): HTMLElement | null {
    return target instanceof Element ? target.closest<HTMLElement>('.ed-sorter-tile') : null
  }

  private wireGrid() {
    const g = this.grid
    g.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return
      const tile = this.tileOf(ev.target)
      if (!tile) return
      const i = Number(tile.dataset.index)
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) return // a selection gesture, on click
      // a press on a tile already selected keeps the selection, to drag it whole
      if (!this.targets().includes(i)) { this.host.setSel([]); this.host.goTo(i) }
    })
    g.addEventListener('click', (ev) => {
      const tile = this.tileOf(ev.target)
      const slides = this.doc.slides
      if (!tile) {
        // empty grid: back to just the current slide
        if (ev.target === g) this.host.setSel([])
        return
      }
      const i = Number(tile.dataset.index)
      this.focusIdx = -1
      if (ev.shiftKey) { this.host.setSel(selRange(slides, this.host.store.currentIndex, i)); return }
      if (ev.metaKey || ev.ctrlKey) {
        const sel = this.host.getSel()
        this.host.setSel(selToggle(slides, sel.length ? sel : [this.host.store.currentIndex], i))
        return
      }
      this.host.setSel([])
      this.host.goTo(i)
      this.paint(false)
    })
    g.addEventListener('dblclick', (ev) => {
      const tile = this.tileOf(ev.target)
      if (!tile) return
      this.host.goTo(Number(tile.dataset.index))
      this.close()
    })
    g.addEventListener('dragstart', (ev) => {
      const tile = this.tileOf(ev.target)
      if (!tile || this.host.readOnly()) return
      const i = Number(tile.dataset.index)
      const sel = this.targets()
      this.startDrag(ev, sel.includes(i) ? sel : [i], false)
    })
    g.addEventListener('dragend', () => this.endDrag())
    g.addEventListener('dragover', (ev) => {
      const at = this.dropAt(ev)
      this.mark(null)
      if (!at) return
      ev.preventDefault()
      ev.dataTransfer!.dropEffect = 'move'
      const plan = planMove(this.doc.slides, this.drag!.from, at.to, at.join, { asSections: this.drag!.asSections })
      if (plan) this.mark(at.mark, at.cls)
    })
    g.addEventListener('dragleave', (ev) => { if (!g.contains(ev.relatedTarget as Node | null)) this.mark(null) })
    g.addEventListener('drop', (ev) => {
      const at = this.dropAt(ev)
      const drag = this.drag
      this.mark(null)
      if (!at || !drag) return
      ev.preventDefault()
      this.host.moveSlides(drag.from, at.to, at.join, drag.asSections)
      this.endDrag()
    })
  }

  private startDrag(ev: DragEvent, from: number[], asSections: boolean) {
    this.drag = { from, asSections }
    ev.dataTransfer?.setData('text/bento-slide', JSON.stringify(from))
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'
    const moving = new Set(from)
    for (const tile of this.grid.querySelectorAll<HTMLElement>('.ed-sorter-tile')) tile.classList.toggle('dragging', moving.has(Number(tile.dataset.index)))
  }

  private endDrag() {
    this.drag = null
    this.mark(null)
    this.grid.querySelectorAll('.dragging').forEach((n) => n.classList.remove('dragging'))
  }

  private mark(el: HTMLElement | null, cls?: string) {
    this.grid.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-into'))
    if (el && cls) el.classList.add(cls)
  }

  /**
   * Where a drag would land. On a tile: its inline-start half means before
   * its unit (and joins that tile's section), the other half after it (and
   * stays in that tile's section). On a header: the start of its section.
   * Anywhere else: the nearest tile.
   */
  private dropAt(ev: DragEvent): { to: number; join: 'next' | 'prev'; mark: HTMLElement; cls: string } | null {
    if (!this.drag || this.host.readOnly()) return null
    const slides = this.doc.slides
    const head = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.ed-sec-head') : null
    if (head && this.grid.contains(head)) return { to: Number(head.dataset.start), join: 'next', mark: head, cls: 'drop-into' }
    let tile = this.tileOf(ev.target)
    if (!tile) {
      let best = Infinity
      for (const t of this.grid.querySelectorAll<HTMLElement>('.ed-sorter-tile:not(.ed-sec-collapsed)')) {
        const r = t.getBoundingClientRect()
        const dx = Math.max(r.left - ev.clientX, 0, ev.clientX - r.right), dy = Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom)
        const d = dy * 4 + dx // the row first, then along it
        if (d < best) { best = d; tile = t }
      }
    }
    if (!tile) return { to: slides.length, join: 'prev', mark: this.grid, cls: 'drop-after' }
    // a tile that is itself moving is no drop target (a twitch on the press
    // must not re-home a slide on a section boundary)
    if (expand(slides, this.drag.from).includes(Number(tile.dataset.index))) return null
    const r = tile.getBoundingClientRect()
    const rtl = getComputedStyle(this.grid).direction === 'rtl'
    const mid = r.left + r.width / 2
    const before = rtl ? ev.clientX > mid : ev.clientX < mid
    const unit = expand(slides, [Number(tile.dataset.index)])
    return before
      ? { to: unit[0], join: 'next', mark: tile, cls: 'drop-before' }
      : { to: unit[unit.length - 1] + 1, join: 'prev', mark: tile, cls: 'drop-after' }
  }

  // --- keyboard --------------------------------------------------------------

  private onKey = (ev: KeyboardEvent) => {
    if (!this.open || ev.defaultPrevented) return
    // a menu, a dialog or the palette owns its keys; a field types
    if (modalOpen() || document.querySelector('.ed-cmdk')) return
    // find (⌘F, ⌥⌘F, Ctrl+H) searches the slides, so its bar lives on the
    // slide view: step back to the selected slide and let the chord through
    if (isFindChord(ev)) { this.host.goTo(this.host.store.currentIndex); this.close(); return }
    const tgt = ev.target
    if (tgt instanceof Element && tgt.closest('input, textarea, select, [contenteditable="true"]')) return
    const mod = ev.metaKey || ev.ctrlKey
    const k = ev.key
    // focus on a button elsewhere (the sidebar, the top bar) keeps its own
    // keys — Enter, Space, arrows; only a typing key is kept off the canvas
    const inside = !(tgt instanceof Element) || tgt === document.body || tgt === document.documentElement || this.el.contains(tgt)
    if (!inside) {
      if (!mod && !ev.altKey && k.length === 1 && k !== ' ' && !PASS_KEYS.has(k)) { ev.preventDefault(); ev.stopPropagation() }
      return
    }
    // the sorter's own buttons (toolbar, Done, a header's caret and ⋯) are
    // activated by Enter and Space like any button: never the grid's Enter,
    // and never the hidden canvas's Space-to-pan (which swallows the keydown,
    // so the button would never click). Stopping the event, not preventing
    // it, keeps the browser's own activation.
    if ((k === 'Enter' || k === ' ') && !mod && !ev.altKey && tgt instanceof Element && tgt.closest('button, a[href], [role="button"], [role="menuitem"]')) { ev.stopPropagation(); return }
    const slides = this.doc.slides
    const take = () => { ev.preventDefault(); ev.stopPropagation() }
    const ro = this.host.readOnly()
    if (k === 'Escape') { take(); if (this.drag) this.endDrag(); else this.close(); return }
    if (k === 'Enter' && !mod) { take(); this.host.goTo(this.host.store.currentIndex); this.close(); return }
    if (!mod && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'g') { take(); this.close(); return }
    if (k.startsWith('Arrow') || k === 'Home' || k === 'End') {
      if (mod || ev.altKey) return
      take()
      const from = this.focusIdx >= 0 ? this.focusIdx : parentOf(slides, this.host.store.currentIndex)
      const to = this.neighbour(from, k)
      if (to < 0 || to === from) return
      if (ev.shiftKey) {
        this.focusIdx = to
        this.host.setSel(selRange(slides, this.host.store.currentIndex, to))
        this.paint(true)
      } else {
        this.host.setSel([])
        this.host.goTo(to)
      }
      return
    }
    if ((k === 'Delete' || k === 'Backspace') && !mod) { take(); if (!ro) this.host.removeSlides(this.targets()); return }
    if (mod && !ev.shiftKey && !ev.altKey && k.toLowerCase() === 'd') { take(); if (!ro) this.host.duplicateSlides(this.targets()); return }
    if (mod && !ev.shiftKey && !ev.altKey && k.toLowerCase() === 'a') {
      take()
      this.host.setSel(slides.map((_, i) => (parentOf(slides, i) === i ? i : -1)).filter((i) => i >= 0))
      return
    }
    if (mod && (k === '=' || k === '+')) { take(); this.setZoom(this.zoom + ZOOM.step); return }
    if (mod && k === '-') { take(); this.setZoom(this.zoom - ZOOM.step); return }
    if (mod && k === '0') { take(); this.setZoom(ZOOM.def); return }
    if (!mod && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'h') { take(); if (!ro) this.host.hideSlides(this.targets()); return }
    // every other typing key would reach the hidden canvas (its tools, or
    // typing into a text box); ⌘Z, ⌘S, ⌘K, F5, ?, [ and ] pass through
    if (!mod && !ev.altKey && k.length === 1 && !PASS_KEYS.has(k)) take()
  }

  /** The tile an arrow (or Home/End) moves to from parent `from`, by geometry
   *  (rows break at section headers); -1 for none. */
  private neighbour(from: number, key: string): number {
    const tiles = [...this.grid.querySelectorAll<HTMLElement>('.ed-sorter-tile:not(.ed-sec-collapsed)')]
    if (!tiles.length) return -1
    const idx = tiles.findIndex((t) => Number(t.dataset.index) === from)
    const at = (n: HTMLElement) => Number(n.dataset.index)
    if (key === 'Home') return at(tiles[0])
    if (key === 'End') return at(tiles[tiles.length - 1])
    if (idx < 0) return at(tiles[0])
    const back = isRtl() ? key === 'ArrowRight' : key === 'ArrowLeft'
    if (key === 'ArrowLeft' || key === 'ArrowRight') return at(tiles[Math.max(0, Math.min(tiles.length - 1, idx + (back ? -1 : 1)))])
    const r = tiles[idx].getBoundingClientRect()
    const cx = r.left + r.width / 2
    const down = key === 'ArrowDown'
    let best: HTMLElement | null = null, bestRow = Infinity, bestDx = Infinity
    for (const t of tiles) {
      const q = t.getBoundingClientRect()
      const dy = down ? q.top - r.bottom : r.top - q.bottom
      if (dy < -1) continue
      const row = Math.round(dy), dx = Math.abs(q.left + q.width / 2 - cx)
      if (row < bestRow - 1 || (Math.abs(row - bestRow) <= 1 && dx < bestDx)) { best = t; bestRow = row; bestDx = dx }
    }
    return best ? at(best) : from
  }

  // --- sections and menus ----------------------------------------------------

  /** A name field above the tile of `at`; one commit on Enter. */
  promptAddSection(at: number) {
    if (this.host.readOnly()) return
    const p = parentOf(this.doc.slides, at)
    // the slide already starts a section: name that one instead
    const sec = labelOf(this.doc.slides, p) ? sectionsOf(this.doc.slides).find((x) => x.start === p) : undefined
    const own = sec && this.grid.querySelector<HTMLElement>(`.ed-sec-head[data-key="${CSS.escape(sec.key)}"]`)
    if (sec && own) return renameSection(own, sec, this.host)
    const tile = this.grid.querySelector(`.ed-sorter-tile[data-index="${p}"]`)
    // a header already there (the start of a section, or the untitled one) is
    // where the new one goes in front of: the tile then starts a new section
    let before: Element | null = tile
    const prev = tile?.previousElementSibling
    if (prev?.classList.contains('ed-sec-head')) before = prev
    promptNewSection(this.grid, before, 'ed-sorter-sec', (name) => this.host.addSection(p, name))
  }

  /** The context menu for whatever in the sorter is at `target`, or null. */
  menuAt(target: HTMLElement): CtxItem[] | null {
    if (!this.open || !this.el.contains(target)) return null
    const head = target.closest<HTMLElement>('.ed-sec-head')
    if (head) {
      const sec = sectionsOf(this.doc.slides).find((s) => s.key === head.dataset.key)
      return sec ? sectionMenuItems(sec, this.host, head) : null
    }
    const tile = this.tileOf(target)
    if (!tile) return null
    const i = Number(tile.dataset.index)
    if (!this.targets().includes(i)) { this.host.setSel([]); this.host.goTo(i) }
    const targets = this.targets()
    const slides = this.doc.slides
    const allHidden = targets.every((x) => slides[x]?.hidden)
    return [
      { label: t('Add section'), run: () => this.promptAddSection(targets[0]) },
      { label: t('Duplicate'), run: () => this.host.duplicateSlides(targets) },
      { label: allHidden ? t('Show') : t('Hide'), run: () => this.host.hideSlides(targets) },
      'sep',
      { label: t('Delete'), danger: true, run: () => this.host.removeSlides(targets) },
    ]
  }
}
