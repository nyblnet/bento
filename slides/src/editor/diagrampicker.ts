// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Insert ▸ Diagram: a small popover of live previews, one per kind, drawn by
// the same generator the click then runs (diagrams.ts) in the deck's own
// palette and font. A click inserts the diagram as one undo step.
//
// Body-mounted and position:fixed, like the layout picker: inside the topbar
// it would be capped by the bar's z-index ceiling and clipped by the phone ＋
// menu (slides/CLAUDE.md, hard-won #9 and #10). Keyboard-first: focus lands
// on a tile, arrows move through the grid (mirrored right-to-left), Enter
// inserts, + and − change the item count, Esc closes.

import type { Store } from '../store'
import { emptySlide } from '../model'
import { renderThumbnail } from '../render'
import { t, isRtl } from '../i18n'
import { DIAGRAM_KINDS, clampCount, generateDiagram, insertDiagram, type DiagramKind } from '../diagrams'
import { numeric } from './inspector/controls'

/** The translated name of a kind — literal t() calls, at render time only. */
export function kindName(kind: DiagramKind): string {
  switch (kind) {
    case 'process': return t('Process')
    case 'cycle': return t('Cycle')
    case 'timeline': return t('Timeline')
    case 'pyramid': return t('Pyramid')
    case 'matrix': return t('2×2 matrix')
    case 'columns': return t('Comparison columns')
    case 'funnel': return t('Funnel')
    case 'org': return t('Org chart')
    case 'venn': return t('Venn diagram')
  }
}

// what the picker opens on next time, for this page's life
let lastKind: DiagramKind = 'process'
let lastCount = 4
// a press on the opener that closed the picker must not reopen it on its click
let closedByOpener = 0

const COLS = 3
const MIN = 2, MAX = 8

export function openDiagramPicker(o: { store: Store; anchor: HTMLElement | null; beforeInsert: () => void; signal?: AbortSignal }): void {
  const { store, anchor } = o
  if (store.readOnly) return
  if (performance.now() - closedByOpener < 400) return
  document.querySelector('.ed-diagrampick')?.remove()

  const pick = document.createElement('div')
  pick.className = 'ed-diagrampick'
  pick.setAttribute('role', 'dialog')
  pick.setAttribute('aria-label', t('Diagram'))

  const head = document.createElement('div')
  head.className = 'ed-diagrampick-head'
  const title = document.createElement('div')
  title.className = 'ed-diagrampick-title'
  title.textContent = t('Diagram')
  const countL = document.createElement('label')
  countL.className = 'ed-diagrampick-count'
  const countS = document.createElement('span')
  countS.textContent = t('Items')
  const count = document.createElement('input')
  count.min = String(MIN)
  count.max = String(MAX)
  count.step = '1'
  count.value = String(lastCount)
  numeric(count)
  countL.append(countS, count)
  head.append(title, countL)

  const grid = document.createElement('div')
  grid.className = 'ed-diagrampick-grid'
  grid.setAttribute('role', 'group')
  const tiles = DIAGRAM_KINDS.map(({ kind }) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ed-diagrampick-item'
    b.dataset.kind = kind
    const thumb = document.createElement('div')
    thumb.className = 'ed-diagrampick-thumb'
    const name = document.createElement('span')
    name.className = 'ed-diagrampick-name'
    name.textContent = kindName(kind)
    // how many items this kind will draw: the field asks, each kind clamps
    // to its own range (a Venn stops at 3, a matrix is always 4)
    const many = document.createElement('span')
    many.className = 'ed-diagrampick-n'
    b.title = kindName(kind)
    b.append(thumb, name, many)
    b.addEventListener('click', () => insert(kind))
    grid.appendChild(b)
    return b
  })

  /** Each tile is the diagram the click inserts, in the deck's palette, drawn
   *  larger than it lands so the shape reads at thumbnail size. Preview ids
   *  start `dgprev-`, so they never match an element on the canvas. */
  const drawPreviews = () => {
    const doc = store.doc
    const { width: w, height: h } = doc.size
    const box = { x: w * 0.07, y: h * 0.1, w: w * 0.86, h: h * 0.8 }
    const n = Number(count.value) || lastCount
    // as wide as a tile's content box allows (a 320px phone has less than 112)
    const cs = getComputedStyle(tiles[0])
    const inner = tiles[0].clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    const tw = Math.max(48, Math.min(112, Math.floor(inner) || 112))
    for (const tile of tiles) {
      const kind = tile.dataset.kind as DiagramKind
      const items = clampCount(kind, n)
      const elements = generateDiagram({
        kind, count: items, base: 'dgprev-' + kind, box, doc,
        background: store.slide.background, mirror: isRtl(), labels: [],
        // drawn ~10× down: hairline arrows, axes and dots need the weight
        bold: (w / tw) * 0.4,
      })
      // labels are too small to read here: the shapes are the preview
      const slide = emptySlide({ id: 'dgprev', background: store.slide.background, elements: elements.filter((e) => e.type !== 'text') })
      tile.querySelector('.ed-diagrampick-thumb')!.replaceChildren(renderThumbnail(slide, doc, tw))
      tile.querySelector('.ed-diagrampick-n')!.textContent = String(items)
    }
  }

  const setCount = (n: number) => {
    const v = Math.max(MIN, Math.min(MAX, Math.round(n)))
    if (!Number.isFinite(v)) return
    count.value = String(v)
    count.setAttribute('aria-valuenow', count.value)
    if (v === lastCount) return
    lastCount = v
    drawPreviews()
  }
  count.addEventListener('change', () => setCount(Number(count.value)))

  pick.append(head, grid)
  const focusTile = () => (tiles.find((b) => b.dataset.kind === lastKind) ?? tiles[0]).focus()

  const close = (refocus: boolean) => {
    pick.remove()
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', strayEsc)
    window.removeEventListener('resize', place)
    if (refocus && anchor?.isConnected && anchor.getClientRects().length) anchor.focus()
  }
  const insert = (kind: DiagramKind) => {
    lastKind = kind
    o.beforeInsert()
    close(false)
    const n = clampCount(kind, lastCount)
    insertDiagram(store, {
      kind, count: n,
      labels: Array.from({ length: n }, (_, i) => t('Item {n}', { n: i + 1 })),
      mirror: isRtl(),
      name: kindName(kind),
    })
  }
  const outside = (ev: PointerEvent) => {
    if (pick.contains(ev.target as Node)) return
    if (anchor && anchor.contains(ev.target as Node)) closedByOpener = performance.now()
    close(false)
  }

  // a press on the picker's own title or padding leaves focus on the page, and
  // the picker owns the keys while it is up: Esc must still close it
  const strayEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.isComposing && !pick.contains(e.target as Node)) { e.preventDefault(); close(true) }
  }

  // Enter or Esc in the count field: the field settles (numeric) and hands
  // the keyboard back to the tiles, not to the canvas behind the picker
  count.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') setTimeout(() => { if (pick.isConnected) focusTile() })
  }, true)

  pick.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return }
    const inField = e.target === count
    if (!inField && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '−')) {
      e.preventDefault(); e.stopPropagation()
      setCount(lastCount + (e.key === '-' || e.key === '−' ? -1 : 1))
      return
    }
    const i = tiles.indexOf(e.target as HTMLButtonElement)
    if (i < 0) return
    const rtl = getComputedStyle(pick).direction === 'rtl'
    const step: Record<string, number> = {
      ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: COLS, ArrowUp: -COLS, Home: -i, End: tiles.length - 1 - i,
    }
    if (e.key in step) {
      e.preventDefault(); e.stopPropagation()
      tiles[Math.max(0, Math.min(tiles.length - 1, i + step[e.key]))].focus()
      return
    }
    // Enter and Space click the focused tile (native); keep them from the canvas
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
  })

  // Under the opener, at its inline-start edge; centred under the bar when
  // there is none on screen (⌘K, or the phone ＋ menu that has closed).
  // Placed again whenever the window resizes, so it never strands off-screen.
  document.body.appendChild(pick)
  drawPreviews()
  function place() {
    const barBottom = document.querySelector('.ed-topbar')?.getBoundingClientRect().bottom ?? 56
    pick.style.maxHeight = `${Math.max(160, window.innerHeight - barBottom - 16)}px`
    const pw = pick.offsetWidth
    const r = anchor?.getBoundingClientRect()
    const shown = !!r && (r.width > 0 || r.height > 0)
    let left: number, top: number
    if (shown) {
      left = isRtl() ? r!.right - pw : r!.left
      top = r!.bottom + 6
    } else {
      left = (window.innerWidth - pw) / 2
      top = barBottom + 6
    }
    pick.style.left = `${Math.max(8, Math.min(left, window.innerWidth - pw - 8))}px`
    pick.style.top = `${Math.max(8, Math.min(top, window.innerHeight - pick.offsetHeight - 8))}px`
  }
  place()
  window.addEventListener('resize', place)

  setTimeout(() => document.addEventListener('pointerdown', outside, true))
  document.addEventListener('keydown', strayEsc)
  o.signal?.addEventListener('abort', () => close(false), { once: true })
  focusTile()
}
