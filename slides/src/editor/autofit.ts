// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// "Shrink text on overflow" in the editor: the refit loop measured through the
// renderer (measure.ts), a DOM-only preview while typing or resizing, and the
// ⌘K command. The rules — who writes, when, and what — are in ../autofit.ts.

import type { Store } from '../store'
import type { BentoDoc, SlideElement, TextElement } from '../model'
import { measureElements } from '../measure'
import { AUTOFIT_TOLERANCE, autofitActive, autofitBlank, autofitEligible, autofitFloor, autofitGrid, disableAutofit, enableAutofit, wireAutofit } from '../autofit'
import type { Command } from './commands'

/** Install the actor-only refit loop. Call AFTER the derive listener, so frame
 *  layout has settled every box's w/h before it is measured. */
export function installAutofit(store: Store, ui: { changed: () => void }): () => void {
  return wireAutofit(store, (els) => measureElements(els, store.doc).map((m) => m.height), {
    changed: () => ui.changed(),
    ready: (el) => {
      if (typeof document === 'undefined' || !document.fonts?.check) return true
      try {
        return document.fonts.check(`${el.fontWeight || 400} ${el.fontSize}px ${el.fontFamily || store.doc.theme.fontFamily}`)
      } catch { return true } // a stack check() cannot parse: measure what the browser has
    },
    settleLater: (retry) => { void document.fonts?.ready.then(retry) },
  })
}

/**
 * Live feedback, DOM only — never a commit. Sizes the rendered text inside
 * `node` to the size the refit will choose, so text being typed (or a box
 * being resized) never spills while the gesture lasts. The commit that ends
 * the gesture refits in the model and re-renders.
 */
export function previewAutofit(node: HTMLElement, inner: HTMLElement, el: TextElement, doc: BentoDoc): void {
  if (!autofitActive(el)) return
  const base = el.autofit.base
  inner.dataset.autofitPreview = '1'
  const cs = getComputedStyle(node)
  const avail = node.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0)
  const fits = (size: number) => {
    inner.style.fontSize = `${size}px`
    // scrollHeight too: while editing, the inner box has min-height 1em, so as
    // a flex item it shrinks to the box and only its scroll height says how
    // tall the text really is
    return Math.max(inner.offsetHeight, inner.scrollHeight) <= avail + AUTOFIT_TOLERANCE
  }
  if (autofitBlank(inner.innerHTML) || fits(base)) { inner.style.fontSize = `${base}px`; return }
  const sizes = autofitGrid(autofitFloor(base, el.role, doc.size?.width ?? 1280), base)
  let lo = -1, hi = sizes.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (fits(sizes[mid])) lo = mid
    else hi = mid
  }
  inner.style.fontSize = `${sizes[Math.max(0, lo)]}px`
}

/** ⌘K "Shrink text on overflow": on for every eligible selected text box, or
 *  — when they all have it already — off for all of them. One undo step. */
export function autofitCommand(store: Store, sel: () => SlideElement[], writable: () => boolean): Command {
  const boxes = () => sel().filter((e): e is TextElement => e.type === 'text' && autofitEligible(e))
  return {
    id: 'autofit-toggle',
    label: 'Shrink text on overflow',
    scope: 'canvas',
    when: () => writable() && boxes().length > 0,
    run: () => {
      const ids = boxes().map((e) => e.id)
      if (!ids.length) return
      store.commit(() => {
        const live = ids.map((id) => store.element(id)).filter((e): e is TextElement => e?.type === 'text')
        const allOn = live.every((e) => !!e.autofit)
        for (const e of live) { if (allOn) disableAutofit(e); else enableAutofit(e) }
      })
    },
  }
}
