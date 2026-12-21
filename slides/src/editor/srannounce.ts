// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * What a screen reader hears while editing: the slide you are on (number and
 * title) when it changes, and what is selected (its Layers names) when that
 * changes. One polite live region, debounced, so a run of events — a slide
 * change also clears the selection — is said once.
 */
import type { Store } from '../store'
import { slideNumber, titleOf } from '../a11y'
import { fieldContext, resolveFields } from '../render'
import { labelIn } from './layerrows'
import { t } from '../i18n'

export function wireAnnouncer(store: Store, root: HTMLElement): void {
  const live = document.createElement('div')
  live.className = 'ed-sr-only ed-sr-live'
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  let slideMoved = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const say = () => {
    // the editor rebuilds its chrome (a language switch empties the root): come back
    if (!live.isConnected) root.appendChild(live)
    const slide = store.slide
    if (!slide) return
    const sel = store.selectedElements
    const parts: string[] = []
    if (slideMoved) {
      const title = titleOf(slide, (html, s) => resolveFields(html, fieldContext(store.doc, s)))
      const num = slideNumber(store.doc, store.currentIndex)
      parts.push((slide.stateOf ? num : t('Slide {n}', { n: num })) + (title ? ` — ${title}` : ''))
    }
    if (sel.length) parts.push(sel.length > 3 ? t('{n} elements', { n: sel.length }) : sel.map((e) => labelIn(slide, e, t)).join(', '))
    slideMoved = false
    if (parts.length) live.textContent = parts.join('. ')
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(say, 150) }
  root.appendChild(live)
  store.on('current', () => { slideMoved = true; soon() })
  store.on('selection', soon)
}
