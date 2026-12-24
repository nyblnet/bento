// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The picker that opens where a quick-connect arrow is let go on empty paper
// (drop.ts has the rules; the canvas opens it and acts on the choice).
//
// Chrome, never document: every node is made with createElement and
// textContent, every icon is a kind's own path (numbers computed from code,
// never from a file) and every colour a constant. Nothing a drawing says is
// written into it, so a hostile drawing can put nothing here.
//
// Keyboard: the arrows move (wrapping), Home and End jump, Tab and Shift+Tab
// move too, a digit 1 to 8 chooses that one, Enter or Space the one focused.
// Escape (or Ctrl/Cmd+Z), or a press anywhere else, cancels; the focus is
// then the canvas's again. Every key pressed in it but Ctrl/Cmd+S (save)
// stays in it: the canvas and the window never see a key meant for it. Cut
// and paste do nothing while it is open (the drawing waits for the choice),
// and Alt/Cmd/Ctrl+Left/Right are never the browser's Back.

import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { kindOf } from './kinds.ts'
import { noteRecent, readRecent } from './drop.ts'
import type { Pt } from './model.ts'
import { t } from './i18n.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** The viewer's recent picks: in this browser, for every drawing, never in a
 *  file (rule 2 of drop.ts). */
export const RECENT_KEY = 'bento-draw-recent-kinds'

export const recentKinds = (): string[] => readRecent(lsGet(RECENT_KEY))
export const rememberKind = (kind: string): void => { lsSet(RECENT_KEY, JSON.stringify(noteRecent(recentKinds(), kind))) }

/** A kind's name as the reader reads it; a kind this build does not know is
 *  "this shape" (it is copied as it is). */
const nameOf = (kind: string, known: boolean): string => (known ? t(kindOf(kind).name) : t('Same as this shape'))

const HEX = /^#[0-9a-fA-F]{3,8}$/

function kindIcon(kind: string): SVGSVGElement {
  const k = kindOf(kind)
  const at = k.pic?.(k.w, k.h) ?? { x: 0, y: 0, w: k.w, h: k.h }
  const z = 22 / Math.max(at.w, at.h)
  const pad = 2 / z
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `${at.x - pad} ${at.y - pad} ${at.w + pad * 2} ${at.h + pad * 2}`)
  svg.setAttribute('width', String(Math.round(at.w * z) + 4))
  svg.setAttribute('height', String(Math.round(at.h * z) + 4))
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', k.path(k.w, k.h))
  // a sticky note is its colour; the rest are outlines in the chrome's ink.
  // The kind's default is a constant of kinds.ts, and is checked all the same.
  path.setAttribute('fill', kind === 'sticky' && HEX.test(k.fill) ? k.fill : 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', String(1.6 / z))
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

export interface PickerOpts {
  /** the kinds, in order (drop.ts pickerKinds); the first is the source's */
  kinds: readonly string[]
  /** whether the first kind is one this build knows */
  known: boolean
  /** where to mount it: the canvas, which it is positioned in */
  root: HTMLElement
  pick(kind: string): void
  /** `refocus`: give the canvas the focus back (false when the focus has
   *  already gone somewhere on purpose) */
  cancel(refocus: boolean): void
  /** the kind now focused or pointed at: its outline is previewed */
  focus(kind: string): void
}

export class DropPicker {
  readonly el: HTMLElement
  private readonly buttons: HTMLButtonElement[] = []
  private readonly caption: HTMLElement
  private at = 0
  private cols: number
  private closed = false
  private readonly outside = (e: Event): void => {
    if (!this.el.contains(e.target as Node)) this.done(() => this.o.cancel(true))
  }

  constructor(private readonly o: PickerOpts) {
    const el = document.createElement('div')
    el.className = 'd-pick'
    el.setAttribute('role', 'menu')
    el.setAttribute('aria-label', t('Add a connected shape'))
    this.el = el
    const grid = document.createElement('div')
    grid.className = 'd-pick-grid'
    this.cols = o.kinds.length > 4 && o.root.clientWidth < 460 ? 4 : o.kinds.length
    grid.style.gridTemplateColumns = `repeat(${this.cols}, auto)`
    o.kinds.forEach((kind, i) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'd-pick-btn'
      b.setAttribute('role', 'menuitem')
      b.tabIndex = i ? -1 : 0
      const known = i > 0 || o.known
      // a kind from the file that this build does not know stays out of the
      // DOM altogether: it is named "this shape"
      b.dataset.kind = known ? kind : ''
      const name = nameOf(kind, known)
      b.setAttribute('aria-label', name)
      b.setAttribute('aria-keyshortcuts', String(i + 1))
      b.title = `${name} (${i + 1})`
      const n = document.createElement('span')
      n.className = 'd-pick-n'
      n.textContent = String(i + 1)
      n.setAttribute('aria-hidden', 'true')
      b.append(kindIcon(kind), n)
      b.addEventListener('click', () => this.choose(i))
      b.addEventListener('pointerenter', () => this.move(i, false))
      grid.append(b)
      this.buttons.push(b)
    })
    this.caption = document.createElement('div')
    this.caption.className = 'd-pick-cap'
    this.caption.setAttribute('aria-hidden', 'true')
    el.append(grid, this.caption)

    // the canvas under it must not start a gesture, and a press on its
    // padding must not take the focus from the button that has it
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'dblclick'] as const) el.addEventListener(type, (e) => e.stopPropagation())
    el.addEventListener('mousedown', (e) => e.preventDefault())
    el.addEventListener('keydown', (e) => this.onKey(e))
    el.addEventListener('focusout', (e) => {
      // the focus went somewhere else on purpose (a click elsewhere is
      // handled by `outside`, with the canvas focused again)
      const to = e.relatedTarget as Node | null
      if (to && !el.contains(to)) this.done(() => o.cancel(false))
    })
    o.root.append(el)
    document.addEventListener('pointerdown', this.outside, true)
    this.move(0, true)
  }

  /** Put it beside `anchor` (the drop point, in the root's pixels), below
   *  the tallest shape it offers (`clear` px from the point), else above,
   *  and always inside the root, clear of a phone's bottom bar. */
  place(anchor: Pt, clear: number, small: boolean): void {
    const W = this.o.root.clientWidth, H = this.o.root.clientHeight
    const w = this.el.offsetWidth, h = this.el.offsetHeight
    const m = 8, foot = small ? 76 : m
    const x = Math.min(Math.max(m, anchor.x - w / 2), Math.max(m, W - w - m))
    const below = anchor.y + clear, above = anchor.y - clear - h
    let y = below + h <= H - foot ? below : above >= m ? above : below
    y = Math.min(Math.max(m, y), Math.max(m, H - foot - h))
    this.el.style.left = `${Math.round(x)}px`
    this.el.style.top = `${Math.round(y)}px`
  }

  /** Take it away, quietly: no callback. */
  close(): void {
    if (this.closed) return
    this.closed = true
    document.removeEventListener('pointerdown', this.outside, true)
    const had = this.el.contains(document.activeElement)
    this.el.remove()
    if (had) this.o.root.focus()
  }

  private done(then: () => void): void {
    if (this.closed) return
    this.close()
    then()
  }

  private choose(i: number): void {
    const kind = this.o.kinds[i]
    if (kind === undefined) return
    this.done(() => this.o.pick(kind))
  }

  private move(i: number, focus: boolean): void {
    const n = this.buttons.length
    this.at = ((i % n) + n) % n
    this.buttons.forEach((b, j) => { b.tabIndex = j === this.at ? 0 : -1; b.classList.toggle('on', j === this.at) })
    const kind = this.o.kinds[this.at]
    this.caption.textContent = nameOf(kind, this.at > 0 || this.o.known)
    if (focus) this.buttons[this.at].focus()
    this.o.focus(kind)
  }

  private onKey(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey
    // Save still saves; nothing else pressed here reaches the canvas or the
    // window (a digit here is a choice, never "fit the page")
    if (mod && e.key.toLowerCase() === 's') return
    e.stopPropagation()
    const k = e.key
    const n = this.buttons.length
    const go = (i: number): void => { e.preventDefault(); this.move(i, true) }
    if (k === 'Escape' || (mod && k.toLowerCase() === 'z')) { e.preventDefault(); this.done(() => this.o.cancel(true)); return }
    // the window's cut and paste would edit the drawing under the open
    // picker, and Alt/Cmd/Ctrl+Left/Right would be the browser's Back (the
    // window's guard never sees a key stopped here)
    if ((mod && /^[xv]$/i.test(k)) || ((mod || e.altKey) && (k === 'ArrowLeft' || k === 'ArrowRight'))) { e.preventDefault(); return }
    if (mod || e.altKey) return
    if (k === 'ArrowRight') go(this.at + 1)
    else if (k === 'ArrowLeft') go(this.at - 1)
    else if (k === 'ArrowDown') go(this.at + this.cols < n ? this.at + this.cols : this.at % this.cols)
    else if (k === 'ArrowUp') go(this.at - this.cols >= 0 ? this.at - this.cols : this.at + this.cols * Math.floor((n - 1 - this.at) / this.cols))
    else if (k === 'Home') go(0)
    else if (k === 'End') go(n - 1)
    else if (k === 'Tab') go(this.at + (e.shiftKey ? -1 : 1))
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); this.choose(this.at) }
    else if (/^[1-9]$/.test(k) && Number(k) <= n) { e.preventDefault(); this.choose(Number(k) - 1) }
  }
}
