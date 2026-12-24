// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// COLUMNS — the editor's half. The model (and every rule about what a gesture
// does to the blocks) is columns.ts; this file turns pointer and key events
// into those operations, ONE store commit per gesture, and draws the three
// pieces of chrome a layout has: the side-drop bar, the gap handle and the
// prompt in an empty column.
//
// It is wired by editor.ts with a handful of lines (wireColumns per paint,
// columnsKey from the keymap, insertColumns from the bar and the / menu) and
// owns everything else, so the many branches that edit editor.ts never meet
// this feature there.
//
// THE DRAG IS THE EDITOR'S OWN. The block grip is an HTML5 draggable that
// says `text/bento-block`; this file listens on the page in the CAPTURE phase,
// so it sees a drop before the blocks' own handlers do and takes over exactly
// the drops that concern a layout:
//
//   · on the left or right EDGE of a block → the two become columns (or the
//     dragged block a new column of the layout the target is in);
//   · above or below a block when either end of the move is in a column → an
//     ordinary move, except that the block's `parent` follows it and the
//     column it leaves is tidied away (columns.ts moveNear).
//
// Every other drop is left alone and the editor handles it as it always has.

import type { Block, Page } from './model'
import { t } from './i18n'
import { ICONS } from './icons'
import { row, type Menu } from './menus.ts'
import {
  isLayout, isColumn, columnsOf, shares, writeShares, dragGap, sideAim, canSideDrop, sideDrop,
  canMoveNear, moveNear, inColumns, columnHolding, dissolve, addColumn, evenOut, removeLayout,
  fillColumn, lineAfter, backspaceAt, removeColumn, childrenOf, columnsFromBlock, layoutSpot, insertLayout,
  afterLayout, spanEnd, MAX_COLUMNS,
} from './columns.ts'

export interface ColumnsHost {
  page: () => Page | undefined
  commit: (fn: () => void, opts?: { structure?: boolean }) => void
  repaint: () => void
  focus: (id: string, atEnd?: boolean) => void
  status: (msg: string) => void
  menu: (anchor: HTMLElement, label: string, fill: (m: Menu) => void) => void
}

/** The block being dragged by its grip, from dragstart to dragend. Module
 *  state because the page view it started in is replaced by the repaint the
 *  drop causes, and `dataTransfer` cannot be read during dragover. */
let dragging: string | null = null
let globalWired = false

const SEL = (id: string) => `[data-block-id="${CSS.escape(id)}"]`

/** The blocks this file marked, so it clears its own marks and nobody else's. */
let marked: HTMLElement[] = []

function clearMarks(view: HTMLElement): void {
  view.querySelectorAll('.sp-coldrop').forEach((n) => n.remove())
  for (const n of marked) n.classList.remove('sp-droptop', 'sp-dropline')
  marked = []
}

function mark(n: HTMLElement, cls: 'sp-droptop' | 'sp-dropline'): void {
  n.classList.add(cls)
  marked.push(n)
}

/** The vertical bar: `x` is the edge in viewport px, `r` the box it runs along. */
function sideBar(view: HTMLElement, x: number, r: DOMRect): void {
  let bar = view.querySelector<HTMLElement>('.sp-coldrop')
  if (!bar) {
    bar = document.createElement('div')
    bar.className = 'sp-coldrop'
    bar.setAttribute('aria-hidden', 'true')
    view.append(bar)
  }
  bar.style.left = `${Math.round(x - 1.5)}px`
  bar.style.top = `${Math.round(r.top)}px`
  bar.style.height = `${Math.round(r.height)}px`
}

type Plan =
  | { kind: 'side'; target: string; side: 'left' | 'right' }
  | { kind: 'move'; target: string; where: 'before' | 'after' | 'into' }
  | { kind: 'refuse' }

/**
 * What a drop at this point WOULD do — asked on every dragover to draw the
 * mark, and again on the drop to do it, so the two cannot disagree.
 * `null` means "not this file's drop": the editor's own handlers take it.
 */
function planAt(view: HTMLElement, blocks: Block[], e: DragEvent): Plan | null {
  if (!dragging) return null
  const has = (id: string | undefined) => !!id && blocks.some((b) => b.id === id)
  if (!has(dragging)) return null
  const node = (e.target as Element | null)?.closest?.<HTMLElement>('[data-block-id]')
  const tid = node?.dataset.blockId
  if (!node || !view.contains(node) || !has(tid)) return null

  // THE EDGE ZONES. Measured against the box the result would sit beside —
  // the whole top-level block for a new layout, the column for a new column —
  // and INSIDE that box: the grip you drag by lives left of the text, so a
  // pointer in the gutter is a reorder, never a column.
  const aim = sideAim(blocks, tid!)
  if (aim) {
    const zoneId = aim.kind === 'wrap' ? aim.anchor : aim.column ?? aim.layout
    const zone = view.querySelector<HTMLElement>(SEL(zoneId))
    if (zone) {
      const r = zone.getBoundingClientRect()
      const z = Math.max(24, Math.min(64, r.width * 0.12))
      const rtl = getComputedStyle(zone).direction === 'rtl'
      const at = e.clientX >= r.left && e.clientX < r.left + z ? 'L' : e.clientX > r.right - z && e.clientX <= r.right + 40 ? 'R' : null
      if (at && e.clientY >= r.top && e.clientY <= r.bottom) {
        // logical sides: in a right-to-left page the row runs the other way
        const side = (at === 'L') !== rtl ? 'left' : 'right'
        if (!canSideDrop(blocks, dragging, tid!)) return { kind: 'side', target: tid!, side }
      }
    }
  }

  // AN ORDINARY DROP, taken only when a layout is involved at either end.
  const involved = inColumns(blocks, dragging) || inColumns(blocks, tid!)
    || isLayout(blocks.find((b) => b.id === tid)) || isColumn(blocks.find((b) => b.id === tid))
  if (!involved) return null
  if (canMoveNear(blocks, dragging, tid!)) return { kind: 'refuse' }
  const t0 = blocks.find((b) => b.id === tid)!
  if (isColumn(t0)) return { kind: 'move', target: tid!, where: 'into' }
  const r = node.getBoundingClientRect()
  return { kind: 'move', target: tid!, where: e.clientY < r.top + r.height / 2 ? 'before' : 'after' }
}

function drawPlan(view: HTMLElement, blocks: Block[], plan: Plan): void {
  clearMarks(view)
  if (plan.kind === 'refuse') return
  const node = view.querySelector<HTMLElement>(SEL(plan.target))
  if (!node) return
  if (plan.kind === 'side') {
    // along the box the dragged block will sit BESIDE, on that side
    const aim = sideAim(blocks, plan.target)
    const zoneId = aim ? (aim.kind === 'wrap' ? aim.anchor : aim.column ?? aim.layout) : plan.target
    const zone = view.querySelector<HTMLElement>(SEL(zoneId)) ?? node
    const r = zone.getBoundingClientRect()
    const rtl = getComputedStyle(zone).direction === 'rtl'
    const onLeft = (plan.side === 'left') !== rtl
    sideBar(view, onLeft ? r.left - 4 : r.right + 4, r)
    return
  }
  if (plan.where === 'into') {
    // below the column's last block, or along an empty column's top
    const kids = node.querySelectorAll<HTMLElement>(':scope > .sp-column-body > [data-block-id], :scope > .sp-column-body > .sp-list > [data-block-id]')
    const last = kids[kids.length - 1]
    mark(last ?? node, last ? 'sp-dropline' : 'sp-droptop')
    return
  }
  mark(node, plan.where === 'before' ? 'sp-droptop' : 'sp-dropline')
}

/**
 * Wire one painted page. Called by the editor after every paint, like
 * wireCanvas, and only when the page is editable.
 */
export function wireColumns(view: HTMLElement, host: ColumnsHost): void {
  const blocks = (): Block[] => host.page()?.blocks ?? []
  if (!globalWired) {
    globalWired = true
    // dragend lands on the grip that started it, which the drop's repaint has
    // usually taken out of the page — so the reset listens on the document
    document.addEventListener('dragend', () => { dragging = null; document.querySelectorAll('.sp-coldrop').forEach((n) => n.remove()) })
  }

  // A LAYOUT AND A COLUMN HAVE NO GUTTER (DECISIONS 2026-08-03 §2: a container
  // gets none). Their grip would sit exactly where the first block's grip
  // does, two handles in one spot, and "turn into" on a layout has no sensible
  // answer. The layout's own options are on its gap handle.
  for (const g of view.querySelectorAll<HTMLElement>('.sp-b-columns > .sp-gutter, .sp-b-column > .sp-gutter')) g.remove()

  // AN EMPTY COLUMN IS STILL A PLACE TO WRITE. A peer, an import or an undo can
  // leave one with nothing in it, and a column with no line has no caret seat.
  for (const body of view.querySelectorAll<HTMLElement>('.sp-b-column > .sp-column-body')) {
    if (body.querySelector('[data-block-id]')) continue
    const col = (body.parentElement as HTMLElement).dataset.blockId!
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'sp-col-empty'
    b.textContent = t('Empty column — click to write')
    b.addEventListener('click', () => {
      const page = host.page()
      if (!page) return
      let id: string | null = null
      host.commit(() => { id = fillColumn(page.blocks, col) })
      host.repaint()
      if (id) host.focus(id)
    })
    body.append(b)
  }

  for (const lay of view.querySelectorAll<HTMLElement>('.sp-b-columns')) gapHandles(lay, host)

  // ---- the drag --------------------------------------------------------------
  view.addEventListener('dragstart', (e) => {
    const grip = (e.target as Element | null)?.closest?.('.sp-ghost[draggable="true"]')
    const node = grip?.closest<HTMLElement>('[data-block-id]')
    dragging = node && view.contains(node) ? node.dataset.blockId ?? null : null
  }, true)

  view.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('text/bento-block')) return
    const plan = planAt(view, blocks(), e)
    if (!plan) { clearMarks(view); return }
    // this file's drop: the blocks' own handlers must not also mark it
    e.stopPropagation()
    if (plan.kind !== 'refuse') e.preventDefault()
    view.querySelectorAll('.sp-dropline').forEach((n) => { if (!marked.includes(n as HTMLElement)) n.classList.remove('sp-dropline') })
    drawPlan(view, blocks(), plan)
  }, true)

  view.addEventListener('dragleave', (e) => {
    // only when the pointer leaves the page altogether — dragleave fires for
    // every child crossed, and clearing on each would flicker the mark
    if (!e.relatedTarget || !view.contains(e.relatedTarget as Node)) clearMarks(view)
  }, true)

  view.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes('text/bento-block')) return
    const page = host.page()
    if (!page) return
    const plan = planAt(view, page.blocks, e)
    if (!plan) return
    e.preventDefault()
    e.stopPropagation()
    clearMarks(view)
    const moved = dragging
    dragging = null
    if (!moved || plan.kind === 'refuse') return
    // ONE GESTURE, ONE COMMIT: the move, the column it left and the layout
    // that dissolved are a single undo step (columns.ts)
    host.commit(() => {
      if (plan.kind === 'side') sideDrop(page.blocks, moved, plan.target, plan.side)
      else moveNear(page.blocks, moved, plan.target, plan.where)
    })
    host.repaint()
  }, true)
}

/**
 * The handles in the gaps. Drag to trade width between the two neighbours —
 * live on screen, committed ONCE on release, as a table's column grip is —
 * and click (or ⏎) for the layout's options. ← and → nudge by 2%, one commit
 * a press.
 */
function gapHandles(lay: HTMLElement, host: ColumnsHost): void {
  const id = lay.dataset.blockId!
  const cols = (): HTMLElement[] =>
    [...lay.querySelectorAll<HTMLElement>(':scope > .sp-columns-body > .sp-b-column')]
  const nodes = cols()
  if (nodes.length < 2) {
    // one column (a peer's half-finished move, a hand-written file): still a
    // way to its options
    if (nodes.length === 1) lay.append(handle(lay, host, id, -1))
    return
  }
  const handles = nodes.slice(0, -1).map((_, k) => handle(lay, host, id, k))
  lay.append(...handles)
  const place = () => {
    const box = lay.getBoundingClientRect()
    const now = cols()
    handles.forEach((h, k) => {
      const a = now[k]?.getBoundingClientRect(), b = now[k + 1]?.getBoundingClientRect()
      if (!a || !b) return
      const mid = a.left < b.left ? (a.right + b.left) / 2 : (b.right + a.left) / 2
      h.style.left = `${Math.round(mid - box.left - 6)}px`
    })
  }
  place()
  new ResizeObserver(place).observe(lay)
}

function handle(lay: HTMLElement, host: ColumnsHost, layoutId: string, k: number): HTMLButtonElement {
  const h = document.createElement('button')
  h.type = 'button'
  h.className = 'sp-colgap'
  h.dataset.gap = String(k)
  h.title = t('Drag to resize the columns · click for options')
  h.setAttribute('aria-label', t('Resize the columns'))
  if (k < 0) h.style.left = '-6px'
  let dragged = false

  const nodes = (): HTMLElement[] => [...lay.querySelectorAll<HTMLElement>(':scope > .sp-columns-body > .sp-b-column')]
  const model = (): Block[] => {
    const page = host.page()
    return page ? columnsOf(page.blocks, layoutId) : []
  }

  h.addEventListener('mousedown', (down) => {
    if (k < 0 || down.button !== 0) return
    down.preventDefault()
    dragged = false
    const cols = model()
    const els = nodes()
    if (cols.length !== els.length || cols.length < 2) return
    const start = shares(cols)
    const a = els[k].getBoundingClientRect(), b = els[k + 1].getBoundingClientRect()
    // the width the shares divide: the row minus its gaps
    const avail = els.reduce((s, n) => s + n.getBoundingClientRect().width, 0) || 1
    const flip = b.left < a.left ? -1 : 1
    const x0 = down.clientX
    let f = start
    document.body.classList.add('sp-cols-resizing')
    h.classList.add('sp-on')
    const move = (m: MouseEvent) => {
      const d = ((m.clientX - x0) / avail) * flip
      if (Math.abs(m.clientX - x0) > 2) dragged = true
      f = dragGap(start, k, d)
      els.forEach((n, i) => n.style.setProperty('--sp-share', f[i].toFixed(4)))
      const box = lay.getBoundingClientRect()
      const ra = els[k].getBoundingClientRect(), rb = els[k + 1].getBoundingClientRect()
      const mid = ra.left < rb.left ? (ra.right + rb.left) / 2 : (rb.right + ra.left) / 2
      h.style.left = `${Math.round(mid - box.left - 6)}px`
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('sp-cols-resizing')
      h.classList.remove('sp-on')
      if (!dragged) return
      // widths are not structure: no re-index, the same as a table's grip
      host.commit(() => writeShares(model(), f), { structure: false })
      host.repaint()
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  })

  h.addEventListener('click', (e) => {
    // a drag ends in a click on the same button; that click is not a request
    if (dragged) { dragged = false; e.preventDefault(); return }
    openLayoutMenu(h, host, layoutId)
  })

  h.addEventListener('keydown', (e) => {
    if (k < 0 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    e.preventDefault()
    e.stopPropagation()
    const cols = model()
    if (cols.length < 2) return
    const rtl = getComputedStyle(lay).direction === 'rtl'
    const sign = (e.key === 'ArrowRight') !== rtl ? 1 : -1
    const f = dragGap(shares(cols), k, sign * 0.02)
    host.commit(() => writeShares(model(), f), { structure: false })
    host.repaint()
    // the repaint replaced this handle; put the focus on its successor
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`${SEL(layoutId)} > .sp-colgap[data-gap="${k}"]`)?.focus()
    })
  })
  return h
}

function openLayoutMenu(anchor: HTMLElement, host: ColumnsHost, layoutId: string): void {
  const page = host.page()
  if (!page) return
  const n = columnsOf(page.blocks, layoutId).length
  host.menu(anchor, t('Columns'), (m) => {
    row(m, {
      icon: ICONS.plus, label: t('Add a column'), off: n >= MAX_COLUMNS,
      run: () => {
        let id: string | null = null
        host.commit(() => { id = addColumn(page.blocks, layoutId) })
        host.repaint()
        if (id) host.focus(id)
      },
    })
    // the way to write BELOW a layout that ends the page: every line inside
    // it belongs to a column
    row(m, {
      icon: ICONS.plus, label: t('Add a block below'),
      run: () => {
        let id: string | null = null
        host.commit(() => { id = lineAfter(page.blocks, layoutId) })
        host.repaint()
        if (id) host.focus(id)
      },
    })
    row(m, {
      icon: ICONS.columns, label: t('Make the columns even'),
      off: !columnsOf(page.blocks, layoutId).some((c) => c.weight !== undefined),
      run: () => { host.commit(() => evenOut(page.blocks, layoutId), { structure: false }); host.repaint() },
    })
    m.separator()
    row(m, {
      icon: ICONS.outdent, label: t('Unwrap the columns'),
      desc: t('Their blocks stay, one after another'),
      run: () => {
        let first: string | undefined
        host.commit(() => { first = dissolve(page.blocks, layoutId) })
        host.repaint()
        if (first) host.focus(first)
      },
    })
    row(m, {
      icon: ICONS.trash, label: t('Delete the columns'),
      desc: t('With everything in them'),
      run: () => { host.commit(() => removeLayout(page.blocks, layoutId)); host.repaint() },
    })
  })
}

/**
 * The keys that mean something different inside a column. Called by the
 * editor's keymap before its own ⌫ and ⇧⇥; true = handled.
 *
 *  - ⇧⇥ on a block that sits directly in a column would make it a child of the
 *    LAYOUT — outside every column, drawn nowhere sensible. Refused, and said.
 *  - ⌫ at the start of a column's first block (columns.ts backspaceAt).
 *  - ⌫ on any other EMPTY line in a column: the editor's container rule would
 *    take it OUT of its container (right for a callout, wrong here), so it is
 *    deleted into the line above instead — the editor's own merge.
 */
export function columnsKey(
  e: KeyboardEvent, id: string, atStart: boolean, empty: boolean, host: ColumnsHost & { merge: (id: string) => void },
): boolean {
  const page = host.page()
  if (!page) return false
  const col = columnHolding(page.blocks, id)
  if (!col) return belowLayout(e, id, atStart, empty, host)
  if (e.key === 'Tab' && e.shiftKey) {
    e.preventDefault()
    host.status(t('A block in a column stays in it — drag it out to move it'))
    return true
  }
  if (e.key !== 'Backspace' || !atStart) return false
  const b = page.blocks.find((x) => x.id === id)
  // an empty list item or heading turns into a plain line first — the
  // editor's own rule, and harmless here
  if (!b || (empty && b.type !== 'p')) return false
  const what = backspaceAt(page.blocks, id, empty)
  if (what === null) {
    // not the column's first line: a line with words merges into the one above
    // as anywhere else. An EMPTY one would, by the editor's container rule,
    // step OUT of its container — right for a callout, out of every column
    // here — so it is merged away instead.
    if (!empty) return false
    e.preventDefault()
    host.merge(id)
    return true
  }
  e.preventDefault()
  if (what === 'stay') return true
  if (what === 'drop') {
    const next = childrenOf(page.blocks, col.id)[1]?.id
    host.commit(() => {
      const i = page.blocks.findIndex((b) => b.id === id)
      if (i >= 0) page.blocks.splice(i, 1)
    })
    host.repaint()
    if (next) host.focus(next, false)
    return true
  }
  // the only line of a column, empty: the column goes, and the caret lands at
  // the end of the neighbouring column — whose blocks keep their ids even when
  // the layout dissolves around them
  const cols = col.parent ? columnsOf(page.blocks, col.parent) : []
  const k = cols.findIndex((c) => c.id === col.id)
  const neighbour = cols[k - 1] ?? cols[k + 1]
  const land = neighbour ? childrenOf(page.blocks, neighbour.id) : []
  host.commit(() => { removeColumn(page.blocks, col.id) })
  host.repaint()
  const target = land[land.length - 1]?.id
  if (target) host.focus(target)
  return true
}

/**
 * ⌫ at the start of the first line below a layout (columns.ts afterLayout):
 * never a merge up into the last column. An empty line goes; a line with words
 * (or with lines nested under it) stays, and the caret steps up to the end of
 * the layout's last line.
 */
function belowLayout(e: KeyboardEvent, id: string, atStart: boolean, empty: boolean, host: ColumnsHost): boolean {
  if (e.key !== 'Backspace' || !atStart) return false
  const page = host.page()
  if (!page) return false
  const after = afterLayout(page.blocks, id)
  if (!after) return false
  const i = page.blocks.findIndex((b) => b.id === id)
  const b = page.blocks[i]
  // an empty heading or list item turns into a plain line first, as anywhere
  if (!b || (empty && b.type !== 'p')) return false
  e.preventDefault()
  if (empty && spanEnd(page.blocks, i) === i + 1) {
    host.commit(() => {
      const j = page.blocks.findIndex((x) => x.id === id)
      if (j >= 0) page.blocks.splice(j, 1)
    })
    host.repaint()
  }
  if (after.prev) host.focus(after.prev, true)
  return true
}

/**
 * Make a layout of `n` columns — from the bar (after the block the caret is
 * in) or from the / menu (the block the menu was opened on becomes the first
 * thing in column one). One commit; the caret lands in column one.
 */
export function insertColumns(host: ColumnsHost, n: number, from: { slash?: string; after?: string }): void {
  const page = host.page()
  if (!page) return
  let focus: string | undefined
  host.commit(() => {
    if (from.slash) {
      const built = columnsFromBlock(page.blocks, from.slash, n)
      focus = built?.firsts[0]
      return
    }
    const spot = layoutSpot(page.blocks, from.after)
    focus = insertLayout(page.blocks, n, spot.at, spot.parent).firsts[0]
  })
  host.repaint()
  if (focus) host.focus(focus)
}
