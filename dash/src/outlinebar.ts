// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The OUTLINE BAR — Excel's strip of brackets, +/− buttons and level buttons
// beside the row numbers and above the column letters, for a spreadsheet with
// grouped rows or columns (outline.ts holds the model).
//
// OUTSIDE THE SCROLLER, as Excel draws it. The bar takes room from the grid —
// the scroller is inset by the bar's width (rows) and height (columns) — and is
// repainted from the grid's own geometry on every paint, scroll included, so a
// bracket is always beside the rows it groups. It holds no state of its own.
//
// BUILT WITH createElement AND textContent ONLY: nothing here interpolates
// document content, and the only numbers that reach a style are the grid's own
// pixel geometry.

import type { CanvasSheet } from './model.ts'
import { outlineOf, groupsOf, isCollapsed, maxLevel, type Axis, type Group } from './outline.ts'
import { t } from './i18n.ts'
import './outline.css'

/** One lane per level, plus the level buttons' lane. */
const LANE = 16
const BTN = 13

export interface BarGeom {
  /** sizer coordinates, as the grid's `rowSizes` gives them */
  rowTop: (i: number) => number
  rowH: (i: number) => number
  /** left edge of every column, gutter included (`colLefts`) */
  lefts: number[]
  headH: number
  gutterW: number
  r0: number; r1: number; c0: number; c1: number
  /** rows and columns that stay while the rest scrolls */
  fr?: number; fc?: number
}

export type BarAct =
  | { axis: Axis; kind: 'toggle'; group: Group }
  | { axis: Axis; kind: 'level'; level: number }

export class OutlineBar {
  private rowsEl: HTMLElement
  private colsEl: HTMLElement
  /** the insets the last `inset` call applied — the scroller's `left`/`top` */
  private w = 0
  private h = 0

  private scroller: HTMLElement
  private onAct: (a: BarAct) => void

  // no parameter properties: node's type stripping (the rigs import grid.ts) refuses them
  constructor(host: HTMLElement, scroller: HTMLElement, onAct: (a: BarAct) => void) {
    this.scroller = scroller
    this.onAct = onAct
    this.rowsEl = document.createElement('div')
    this.rowsEl.className = 'ol-bar ol-rows'
    this.colsEl = document.createElement('div')
    this.colsEl.className = 'ol-bar ol-cols'
    for (const el of [this.rowsEl, this.colsEl]) {
      el.hidden = true
      el.setAttribute('role', 'toolbar')
      // a click here must not take focus from the grid (its keyboard stays live)
      el.addEventListener('mousedown', (e) => e.preventDefault())
      host.appendChild(el)
    }
    this.rowsEl.setAttribute('aria-label', t('Row outline'))
    this.colsEl.setAttribute('aria-label', t('Column outline'))
  }

  /**
   * Size the bars for this sheet and inset the scroller to make room — BEFORE
   * the grid measures its window, so the first paint after a group is already
   * the right size. `null` (a dataset, or no outline) removes both.
   */
  inset(s: CanvasSheet | null): void {
    const mr = s ? maxLevel(outlineOf(s, 'rows').levels) : 0
    const mc = s ? maxLevel(outlineOf(s, 'cols').levels) : 0
    const w = mr ? LANE * (mr + 1) + 4 : 0
    const h = mc ? LANE * (mc + 1) + 4 : 0
    if (w === this.w && h === this.h) return
    this.w = w
    this.h = h
    this.scroller.style.left = w ? `${w}px` : ''
    this.scroller.style.top = h ? `${h}px` : ''
    this.rowsEl.hidden = !w
    this.colsEl.hidden = !h
    if (w) Object.assign(this.rowsEl.style, { left: '0px', top: `${h}px`, width: `${w}px`, bottom: '0px' })
    if (h) Object.assign(this.colsEl.style, { left: `${w}px`, top: '0px', height: `${h}px`, right: '0px' })
    if (!w) this.rowsEl.replaceChildren()
    if (!h) this.colsEl.replaceChildren()
  }

  /** Redraw both bars from the grid's geometry. */
  paint(s: CanvasSheet, g: BarGeom, readOnly: boolean): void {
    if (this.w) this.paintAxis('rows', s, g, readOnly)
    if (this.h) this.paintAxis('cols', s, g, readOnly)
  }

  private paintAxis(axis: Axis, s: CanvasSheet, g: BarGeom, readOnly: boolean): void {
    const el = axis === 'rows' ? this.rowsEl : this.colsEl
    const st = outlineOf(s, axis)
    const top = maxLevel(st.levels)
    const sc = this.scroller
    const kids: HTMLElement[] = []
    // position along the axis, in bar coordinates, and the extent of one index
    const still = (axis === 'rows' ? g.fr : g.fc) ?? 0
    const place0 = axis === 'rows' ? (i: number): number => g.headH + g.rowTop(i) : (i: number): number => g.lefts[i] ?? g.lefts[g.lefts.length - 1]
    const edge = still ? place0(still) : -Infinity, by = axis === 'rows' ? sc.scrollTop : sc.scrollLeft
    // (frozen lines keep their place, and the others go under them)
    const at = (i: number): number => (i < still ? place0(i) : still ? Math.max(edge, place0(i) - by) : place0(i) - by)
    const under = (i: number): boolean => i >= still && still > 0 && place0(i) - by < edge
    const size = axis === 'rows'
      ? (i: number): number => g.rowH(i)
      : (i: number): number => i + 1 < g.lefts.length ? g.lefts[i + 1] - g.lefts[i] : 0
    const lo = axis === 'rows' ? g.r0 : g.c0
    const hi = axis === 'rows' ? g.r1 : g.c1
    const place = (node: HTMLElement, lane: number, pos: number, len: number, cross: number): void => {
      // `lane`/`cross` run ACROSS the bar, `pos`/`len` ALONG it
      const st2 = node.style
      if (axis === 'rows') { st2.left = `${lane}px`; st2.width = `${cross}px`; st2.top = `${pos}px`; st2.height = `${len}px` } else { st2.top = `${lane}px`; st2.height = `${cross}px`; st2.left = `${pos}px`; st2.width = `${len}px` }
    }

    // the level buttons: 1 … max+1, in the corner beside the header
    for (let L = 1; L <= top + 1; L++) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'ol-btn ol-level'
      b.textContent = String(L)
      b.dataset.olLevel = String(L)
      b.title = t('Show outline level {n}', { n: L })
      b.disabled = readOnly
      b.addEventListener('click', () => this.onAct({ axis, kind: 'level', level: L }))
      const cornerLen = axis === 'rows' ? g.headH : g.gutterW
      place(b, (L - 1) * LANE + 1, Math.max(0, (cornerLen - BTN) / 2), BTN, BTN)
      kids.push(b)
    }

    for (const grp of groupsOf(st.levels)) {
      if ((grp.last + 1 < lo - 1 && grp.first >= still) || grp.first > hi) continue
      const lane = (grp.level - 1) * LANE
      const closed = isCollapsed(st.hidden, grp)
      if (!closed) {
        // the bracket: a rule beside the group, with a tick at its end
        const a = at(grp.first)
        const z = Math.max(at(grp.last) + size(grp.last) - (under(grp.last) ? edge - (place0(grp.last) - by) : 0), under(grp.last) && grp.last >= still ? edge : -Infinity)
        if (z > a) {
          const br = document.createElement('div')
          br.className = 'ol-bracket'
          place(br, lane + LANE / 2, a + 2, Math.max(0, z - a - 2), LANE / 2 - 2)
          kids.push(br)
        }
      }
      const sum = grp.last + 1
      const len = size(sum)
      // a summary hidden by an OUTER collapse has no button: Excel shows one
      // only for groups whose summary is on screen
      if (len <= 0 && sum < (axis === 'rows' ? g.r1 : g.c1)) continue
      if (under(sum)) continue
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `ol-btn ol-toggle${closed ? ' ol-closed' : ''}`
      b.textContent = closed ? '+' : '−'
      b.dataset.olFirst = String(grp.first)
      b.dataset.olLast = String(grp.last)
      b.dataset.olLevelOf = String(grp.level)
      b.title = closed ? t('Expand group') : t('Collapse group')
      b.setAttribute('aria-expanded', String(!closed))
      b.disabled = readOnly
      b.addEventListener('click', () => this.onAct({ axis, kind: 'toggle', group: grp }))
      const p = at(sum) + Math.max(0, ((len || 20) - BTN) / 2)
      place(b, lane + (LANE - BTN) / 2, p, BTN, BTN)
      kids.push(b)
    }
    el.replaceChildren(...kids)
  }
}
