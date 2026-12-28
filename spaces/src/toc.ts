// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE `toc` BLOCK — a table of contents drawn inside the page, live.
//
//   { id, type: 'toc', html: 'Table of contents' }
//
// The block stores NOTHING but its type and a readable fallback. The list it
// shows is `outlineOf(page)` (nav.ts), derived on every paint from the page's
// own headings, so it cannot go stale and there is nothing to keep in step.
//
// ADDITIVITY, measured rather than assumed (scripts/test-spaces-nav-browser.mjs
// boots the build from before this type and opens a page carrying one): a
// build that has never heard of `toc` takes render.ts's default case and
// shows the block's `html` as a line of text, and the type and the block's id
// survive its save untouched. Why the fallback is a sentence and not a copy of
// the links is argued at TOC_FALLBACK.
//
// THE RENDER IS THE ONE RENDERER's, so the editor, the reading view, a sealed
// reading copy and print all draw the same list. Every string from the file
// reaches the DOM as textContent, never markup.

import type { Block, SpacesDoc } from './model.ts'
import { outlineOf } from './nav.ts'
import { t } from './i18n.ts'
import { prefersReducedMotion } from './graph.ts'

/** The page a block is on. Block ids are unique across the whole document. */
function pageOf(doc: SpacesDoc, blockId: string) {
  return doc.pages.find((p) => p.blocks.some((x) => x.id === blockId))
}

/**
 * Bring a heading to the top of whatever scrolls it, smoothly unless the reader
 * asked for less motion. `scroll-margin-top` (styles.css) keeps it clear of the
 * edge. Returns false when the heading is not on the screen at all — on another
 * page, or inside something folded — and the caller follows its link instead,
 * which opens what hides it.
 */
export function scrollToHeading(root: ParentNode, id: string): boolean {
  const target = root.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`)
  if (!target?.getClientRects().length) return false
  target.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  return true
}

/** Draw a `toc` block into `el` (render.ts's case for the type). */
export function renderToc(el: HTMLElement, b: Block, doc: SpacesDoc, opts: { editable?: boolean }): void {
  el.append(tocNav(el, b, doc, !!opts.editable))
}

/**
 * Redraw every `toc` block under `root` from the document as it is NOW.
 *
 * Typing in a heading commits without repainting the page (the caret lives in
 * that DOM), so a list drawn only at paint went stale until the next repaint:
 * measured, a heading renamed in place left the block showing its old words
 * while the margin outline already had the new ones. navui.ts calls this
 * whenever the page's outline changes. Each list is swapped in place, so the
 * block's gutter and everything else the editor hung on it stay put.
 */
export function refreshTocs(root: ParentNode, doc: SpacesDoc): void {
  for (const nav of root.querySelectorAll<HTMLElement>('nav.sp-tocb-nav[data-toc-of]')) {
    const id = nav.dataset.tocOf!
    const el = nav.parentElement
    const b = doc.pages.flatMap((p) => p.blocks).find((x) => x.id === id)
    if (!el || !b || b.type !== 'toc') continue
    nav.replaceWith(tocNav(el, b, doc, nav.dataset.editable === '1'))
  }
}

function tocNav(el: HTMLElement, b: Block, doc: SpacesDoc, editable: boolean): HTMLElement {
  const page = pageOf(doc, b.id)
  const heads = outlineOf(page)
  const nav = document.createElement('nav')
  nav.className = 'sp-tocb-nav'
  nav.setAttribute('aria-label', t('Table of contents'))
  // what refreshTocs needs to redraw it: an embed strips `data-block-id` from
  // the blocks it shows (render.ts), so the id rides on the list itself
  nav.dataset.tocOf = b.id
  if (editable) nav.dataset.editable = '1'
  if (!heads.length || !page) {
    // An editor needs to know the block is there and why it is blank; a reader
    // does not need an instruction they cannot act on.
    if (editable) {
      const empty = document.createElement('p')
      empty.className = 'sp-tocb-empty'
      empty.textContent = t('Add headings to this page and they will be listed here')
      nav.append(empty)
    }
    return nav
  }
  const top = Math.min(...heads.map((h) => h.level))
  const list = document.createElement('ul')
  list.className = 'sp-tocb-list'
  for (const h of heads) {
    const li = document.createElement('li')
    li.className = `sp-tocb-l${h.level - top + 1}`
    const a = document.createElement('a')
    // A block anchor — the address form links already use, so a copied link,
    // print and a build without this click handler all still reach the page.
    a.href = `#p/${page.id}/${h.id}`
    a.dataset.toc = h.id
    a.dir = 'auto'
    a.textContent = h.text
    li.append(a)
    list.append(li)
  }
  nav.append(list)
  // A HEADING ON SCREEN IS SCROLLED TO, here, before the page's own link
  // handler sees the click: that handler resolves `#p/page/block` to the PAGE,
  // which is the page already open, and would do nothing. A heading that is
  // not on screen (a toc inside an embed of another page) falls through to it
  // and navigates there.
  nav.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[data-toc]')
    if (!a) return
    const scope = el.closest('.sp-main') ?? el.ownerDocument
    if (scrollToHeading(scope, a.dataset.toc!)) { e.preventDefault(); e.stopPropagation() }
  })
  return nav
}
