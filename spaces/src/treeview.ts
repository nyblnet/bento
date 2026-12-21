// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE PAGE LIST, DRAWN ONLY WHERE IT CAN BE SEEN.
//
// The sidebar used to build one row per page — an <li>, a link, an icon, a
// label and a ⋯ button, with five listeners — and it is rebuilt on every page
// switch (twice: the page event and the tree event both repaint it). That is
// invisible at the starter's dozen pages. Measured in the built shell at 5,000
// pages it was ~200 ms per paint, so ~400 ms of every page switch, and the
// rows then sat in the document making every later layout pay for them (the
// topbar's fit forces one on each status change).
//
// Past VIRTUAL_MIN rows the list keeps its full height and draws only the
// rows inside the sidebar's scrollport, plus a margin: the <ul> carries the
// height of the rows above and below the window as padding, so the scrollbar,
// the archived section underneath and every drop target keep their places.
// Below that size nothing changes at all — every row is in the DOM, exactly
// as before — because a small space has nothing to gain and every rig that
// counts rows was written against one.
//
// WHAT A WINDOW MUST NOT LOSE:
//
//  · The list's size, for assistive tech. A screen reader counts the items it
//    can see; with forty of ten thousand in the DOM it would announce "list,
//    40 items". Every drawn row carries aria-setsize (the whole list) and
//    aria-posinset (its place in it), which is what ARIA defines them for.
//  · Focus. A row that has focus — Tab walking the list, the ⋯ menu's button —
//    is never torn out by a scroll. The window moves by trimming and adding
//    rows at its two ends; the rows in the overlap are the same nodes and never
//    leave the document, so the focused one keeps focus and the browser keeps
//    scrolling it into view as Tab moves on (the next row is always drawn:
//    the margin is OVERSCAN rows each side).
//  · Order. Rows are in document order, so reading order and tab order are the
//    visual order, as they were.
//
// Every row in one list has the same height (one nowrap line in a fixed-size
// flex row; 44px under a coarse pointer — styles.css), so the window is
// arithmetic. The height is MEASURED from the rows actually drawn rather than
// assumed, so a design's font, the phone target size and a zoom level are all
// whatever the browser says they are.

/** Below this many rows the list is drawn whole, as it always was. */
export const VIRTUAL_MIN = 400
/** Rows drawn beyond each edge of the scrollport. */
const OVERSCAN = 24
/**
 * What was last measured about a scroller: its scroll position, where the
 * list starts in it, how tall its viewport is, and how tall a row is.
 *
 * The list is rebuilt on every paint of the sidebar, and a page switch paints
 * it twice. Reading any of these off the live DOM forces a layout — of the
 * page that was just drawn as well, at a 2,000-block page the most expensive
 * thing in the switch — and then the frame lays it out again. So a new list
 * is placed from what was measured last time, with NO layout read, and checked
 * against the real geometry when the browser next lays out anyway (a
 * ResizeObserver delivery: after layout, before paint, in the same frame — so
 * a correction never shows as a flash).
 */
interface Geom { scrollTop: number; top: number; view: number; row: number }
const geoms = new WeakMap<HTMLElement, Geom>()
/** a first guess for a scroller never measured: the default row, the top */
const GUESS: Geom = { scrollTop: 0, top: 40, view: 900, row: 28 }

export interface TreeWindow {
  /** re-derive the window from the scroller (after a resize, or a reflow) */
  update(): void
  /** stop listening; the list itself is the caller's to remove */
  destroy(): void
}

/**
 * Draw `count` rows into `list`, `row(i)` each, windowed against `scroller`.
 *
 * `row` is called only for rows that come into view, and may be called again
 * for the same index after the row has scrolled away and back.
 */
export function windowRows(
  list: HTMLElement, scroller: HTMLElement, count: number, row: (i: number) => HTMLElement,
): TreeWindow {
  const g: Geom = { ...(geoms.get(scroller) ?? GUESS) }
  let h = g.row
  // the drawn range, [a, b), and its nodes in order
  let a = 0
  let b = 0
  const drawn: HTMLElement[] = []

  const make = (i: number): HTMLElement => {
    const el = row(i)
    el.setAttribute('aria-setsize', String(count))
    el.setAttribute('aria-posinset', String(i + 1))
    return el
  }

  const place = (from: number, to: number): void => {
    // trim what left the window, from both ends (the overlap never moves)
    if (to <= a || from >= b) {
      for (const el of drawn) el.remove()
      drawn.length = 0
      a = b = from
    } else {
      while (a < from) { drawn.shift()!.remove(); a++ }
      while (b > to) { drawn.pop()!.remove(); b-- }
    }
    // grow at the top…
    if (from < a) {
      const frag = document.createDocumentFragment()
      const head: HTMLElement[] = []
      for (let i = from; i < a; i++) { const el = make(i); head.push(el); frag.append(el) }
      list.insertBefore(frag, drawn[0] ?? null)
      drawn.unshift(...head)
      a = from
    }
    // …and at the bottom
    if (to > b) {
      const frag = document.createDocumentFragment()
      for (let i = b; i < to; i++) { const el = make(i); drawn.push(el); frag.append(el) }
      list.append(frag)
      b = to
    }
    const pa = `${a * h}px`
    const pb = `${(count - b) * h}px`
    if (list.style.paddingBlockStart !== pa) list.style.paddingBlockStart = pa
    if (list.style.paddingBlockEnd !== pb) list.style.paddingBlockEnd = pb
  }

  /** the window for a geometry: row i sits at the list's top + i·h */
  const target = (geo: Geom): [number, number] => {
    const first = Math.floor((geo.scrollTop - geo.top) / h) - OVERSCAN
    const last = Math.ceil((geo.scrollTop - geo.top + geo.view) / h) + OVERSCAN
    return [Math.max(0, Math.min(count, first)), Math.max(0, Math.min(count, last))]
  }

  /** Read the real geometry (only where layout is already clean) and re-place. */
  const measure = (): void => {
    if (!list.isConnected) return
    g.scrollTop = scroller.scrollTop
    // the padding IS the rows above the window, so the list's own top is row 0
    g.top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + g.scrollTop
    g.view = scroller.clientHeight || window.innerHeight
    if (drawn.length) {
      const span = drawn[drawn.length - 1].getBoundingClientRect().bottom - drawn[0].getBoundingClientRect().top
      const measured = span / drawn.length
      if (measured > 0) h = g.row = measured
    }
    geoms.set(scroller, { ...g })
    place(...target(g))
  }

  // First placement from what is remembered — no layout read. The list's full
  // height goes on with it, so the scroll position holds through the rebuild.
  place(...target(g))

  // Scroll events arrive at most once a frame, after the browser has laid out;
  // drawing in the handler itself, not a frame later, is what keeps a fast
  // scroll from showing an empty list.
  const onScroll = (): void => measure()
  scroller.addEventListener('scroll', onScroll, { passive: true })
  // The check against the real geometry. Once on the next frame — reading
  // layout there costs nothing extra, because the frame is about to lay out
  // the very same DOM — and whenever the scroller's viewport changes size.
  // NOT a ResizeObserver on the list itself: a correction changes the list's
  // height, which would re-notify inside the same delivery and raise the
  // browser's "ResizeObserver loop" error.
  let raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => { raf = 0; measure() }) : 0
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null
  ro?.observe(scroller)

  return {
    update: measure,
    destroy() {
      scroller.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
      ro?.disconnect()
    },
  }
}
