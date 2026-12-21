// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The "Suggested for this slide" strip at the head of the Apply-layout picker.
//
// Each suggestion is drawn live — the current slide with that arrangement
// applied (suggest.ts previewSlide) — so the thumbnail IS the preview. A click
// (or Enter) re-suggests against the slide as it is NOW, so a collaborator's
// edit since the picker opened is never overwritten by a stale plan, then
// applies it as ONE store.commit: one undo step, ordinary per-property writes.
// Element ids do not change, so the selection survives and a duplicated slide
// morphs into the new arrangement.

import type { Store } from '../store'
import { t } from '../i18n'
import { measureElements } from '../measure'
import { renderThumbnail } from '../render'
import { applyArrangement, canSuggest, previewSlide, suggestArrangements, type Arrangement } from '../suggest'

const NAV = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

/**
 * Put the suggestions into an open layout picker, before its first section
 * heading. Returns false (and adds nothing) when the slide cannot be edited or
 * offers nothing to arrange.
 */
export function mountSuggestions(
  pick: HTMLElement,
  o: { store: Store; beforeApply: () => void; close: () => void; focus?: boolean },
): boolean {
  const { store } = o
  if (store.readOnly || !canSuggest(store.slide, store.doc)) return false
  const compute = (): Arrangement[] =>
    suggestArrangements(store.slide, store.doc, (els) => measureElements(els, store.doc).map((m) => m.height))
  const list = compute()
  if (!list.length) return false

  const head = document.createElement('div')
  head.className = 'ed-layoutpick-h ed-suggest-h'
  head.textContent = t('Suggested for this slide')
  const grid = document.createElement('div')
  grid.className = 'ed-layoutpick-grid ed-suggest'
  grid.setAttribute('role', 'group')
  grid.setAttribute('aria-label', t('Suggested for this slide'))

  const fill = (arrs: Arrangement[]) => {
    grid.replaceChildren()
    const slide = store.slide
    for (const a of arrs) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'ed-layoutpick-item ed-suggest-item'
      b.dataset.arr = a.id
      const name = t(a.name)
      // no title: the visible label already names it, and the hint tooltip covered the next row
      b.setAttribute('aria-label', name)
      b.appendChild(renderThumbnail(previewSlide(slide, a), store.doc, 104))
      const label = document.createElement('div')
      label.className = 'ed-layoutpick-name'
      label.textContent = name
      b.appendChild(label)
      b.addEventListener('click', () => apply(a.id))
      grid.appendChild(b)
    }
  }

  const apply = (id: string) => {
    if (store.readOnly) return
    o.beforeApply()
    // the slide as it is now: a remote edit may have moved, added or removed things
    const fresh = canSuggest(store.slide, store.doc) ? compute().find((a) => a.id === id) : undefined
    if (!fresh) {
      const again = canSuggest(store.slide, store.doc) ? compute() : []
      if (!again.length) { head.remove(); grid.remove(); return }
      fill(again)
      return
    }
    const slide = store.slide
    store.commit(() => applyArrangement(slide, fresh))
    o.close()
  }

  fill(list)
  const first = pick.querySelector('.ed-layoutpick-h')
  pick.insertBefore(head, first)
  pick.insertBefore(grid, first)

  // Keys inside the picker stay inside it: arrows walk the suggestions, Enter
  // and Space choose, Esc closes. stopPropagation keeps the editor's document
  // keys (a bare letter arms a tool, typing goes into a selected text box) away.
  // Esc closes wherever focus is (the picker may have opened from a mouse
  // click, focus still on the page); the listener leaves with the picker.
  const onEsc = (ev: KeyboardEvent) => {
    if (!pick.isConnected) { document.removeEventListener('keydown', onEsc, true); return }
    if (ev.key !== 'Escape') return
    ev.preventDefault(); ev.stopPropagation()
    document.removeEventListener('keydown', onEsc, true)
    o.close()
  }
  document.addEventListener('keydown', onEsc, true)
  pick.addEventListener('keydown', (ev) => {
    const items = [...grid.querySelectorAll<HTMLButtonElement>('.ed-suggest-item')]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    // a bare key here is the picker's: never a tool letter or typing into the slide
    if (!ev.metaKey && !ev.ctrlKey && ev.key !== 'Tab') ev.stopPropagation()
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault(); ev.stopPropagation()
      items[at].click()
      return
    }
    if (!NAV.has(ev.key) || ev.metaKey || ev.ctrlKey || ev.altKey) return
    ev.preventDefault(); ev.stopPropagation()
    const rtl = getComputedStyle(pick).direction === 'rtl'
    const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length)
    let next = at
    if (ev.key === 'Home') next = 0
    else if (ev.key === 'End') next = items.length - 1
    else if (ev.key === 'ArrowUp') next = at - cols
    else if (ev.key === 'ArrowDown') next = at + cols
    else next = at + ((ev.key === 'ArrowRight') !== rtl ? 1 : -1)
    items[Math.max(0, Math.min(items.length - 1, next))].focus()
  })
  if (o.focus) requestAnimationFrame(() => grid.querySelector<HTMLButtonElement>('.ed-suggest-item')?.focus())
  return true
}
