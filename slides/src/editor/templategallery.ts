// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * "New from template…" — the gallery of complete starter decks
 * (../decktemplates.ts builds them; this file shows and applies them).
 *
 * Six cards, each the template's cover slide; the chosen one's every slide
 * in a strip below. Two actions, each ONE undo step, neither changing the
 * deck's identity:
 *
 *   Use template   replaces the deck — slides, theme, layouts, fonts — the
 *                  same contract as Start from scratch and Replace from
 *                  JSON: the template goes through the document gate
 *                  (parseDocInputReport with `live`), so docId, the live
 *                  session and the file mode stay this deck's, and
 *                  store.replaceDoc makes it one ⌘Z. The deck keeps its
 *                  name, document properties and show settings.
 *   Add its slides inserts them after the current slide's unit (a parent
 *                  and its states are never split; from the layout picker,
 *                  at the gap that was clicked) through the slide-paste path
 *                  (clipboard.ts insertSlides: fresh ids, fonts merged), and
 *                  re-derives only the NEW slides' bound colours against
 *                  this deck's palette — PowerPoint's "use destination
 *                  theme" — so they arrive in this deck's colours. Their
 *                  charts take this deck's series colours too.
 *
 * PREVIEW FONTS. The shell injects @font-face rules for the OPEN deck's
 * fonts only, so a template face the open deck does not declare previews in
 * its fallback (Georgia, the system sans). Applying the template brings the
 * declaration with it, and the deck then renders in the real face.
 *
 * Read-only decks (a live viewer, an audience copy) never offer this: the
 * entry points are hidden, opening is refused, and both actions check again
 * when clicked, because a live role can change while the dialog is open and
 * store.replaceDoc does not check readOnly itself.
 */

import { createDialog } from '../../../kernel/src/ui/dialog.ts'
import '../../../kernel/src/ui/dialog.css'
import './templategallery.css'
import { t } from '../i18n'
import { renderThumbnail } from '../render'
import type { BentoDoc } from '../model'
import { resolveThemeRefs } from '../palette'
import { redressSlide } from '../themes'
import { parseDocInputReport } from '../compactload'
import { insertSlides } from './clipboard'
import { parentOf, unitOf } from './slidesel'
import { TEMPLATE_IDS, buildTemplate, inkForDeck, templateSlideCount, type TemplateId } from '../decktemplates'
import type { Store } from '../store'

/** A template's name in the reader's language. Literal t() calls, so the
 *  i18n rigs see every one. */
export function templateName(id: TemplateId): string {
  switch (id) {
    case 'pitch': return t('Pitch deck')
    case 'status': return t('Project status')
    case 'lesson': return t('Lesson')
    case 'launch': return t('Product launch')
    case 'research': return t('Research talk')
    case 'retro': return t('Retrospective')
  }
}

export interface TemplateGalleryOpts {
  toast: (msg: string) => void
  /** commit a live text edit — it would otherwise land on the new deck */
  beforeApply: () => void
  /** insert position for "Add its slides" (the layout picker's gap) */
  at?: number
  /** that gap is the one under a section's header: the slides start the section */
  intoSection?: boolean
}

/** A slide drawn at whatever width its box has: the surface is laid out at
 *  `nominal` px and scaled to the box, so a two-column phone grid and the
 *  desktop grid share one render. */
function cover(doc: BentoDoc, index: number, nominal: number): HTMLElement {
  const box = document.createElement('div')
  box.className = 'ed-tplgal-cover'
  box.style.aspectRatio = `${doc.size.width} / ${doc.size.height}`
  const thumb = renderThumbnail(doc.slides[index], doc, nominal)
  thumb.setAttribute('aria-hidden', 'true')
  box.appendChild(thumb)
  const fit = () => {
    const w = box.clientWidth
    if (w > 0) thumb.style.transform = `scale(${w / nominal})`
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(box)
  requestAnimationFrame(fit)
  return box
}

export function openTemplateGallery(store: Store, opts: TemplateGalleryOpts): void {
  if (store.readOnly) return
  const size = { ...store.doc.size }
  // built once per open, at the deck's own size, as each is first shown
  const built = new Map<TemplateId, BentoDoc>()
  const doc = (id: TemplateId): BentoDoc => {
    let d = built.get(id)
    if (!d) { d = buildTemplate(id, size); built.set(id, d) }
    return d
  }

  const body = document.createElement('div')
  body.className = 'ed-tplgal-body'
  const grid = document.createElement('div')
  grid.className = 'ed-tplgal-grid'
  grid.setAttribute('role', 'listbox')
  grid.setAttribute('aria-label', t('New from template'))
  const strip = document.createElement('div')
  strip.className = 'ed-tplgal-strip'
  strip.setAttribute('role', 'group')
  strip.tabIndex = 0 // scrollable by keyboard
  const hint = document.createElement('p')
  hint.className = 'ed-hint'
  hint.textContent = t('Use template replaces every slide and the theme; the deck keeps its name and live session. Add its slides puts them after this slide. ⌘Z undoes either.')

  let chosen: TemplateId = TEMPLATE_IDS[0]
  const cards = TEMPLATE_IDS.map((id) => {
    const card = document.createElement('button')
    card.type = 'button'
    card.className = 'ed-tplgal-card'
    card.dataset.template = id
    card.setAttribute('role', 'option')
    const name = document.createElement('span')
    name.className = 'ed-tplgal-name'
    name.textContent = templateName(id)
    const meta = document.createElement('span')
    meta.className = 'ed-tplgal-meta'
    meta.textContent = t('{n} slides', { n: templateSlideCount(id) })
    card.append(cover(doc(id), 0, 240), name, meta)
    card.addEventListener('click', () => choose(id))
    card.addEventListener('dblclick', () => use())
    grid.appendChild(card)
    return card
  })

  function choose(id: TemplateId, focus = false) {
    chosen = id
    cards.forEach((c) => {
      const on = c.dataset.template === id
      c.setAttribute('aria-selected', String(on))
      c.tabIndex = on ? 0 : -1
      if (on && focus) c.focus()
    })
    const d = doc(id)
    strip.textContent = ''
    strip.setAttribute('aria-label', templateName(id))
    d.slides.forEach((_, i) => {
      const it = document.createElement('div')
      it.className = 'ed-tplgal-slide'
      it.appendChild(cover(d, i, 240))
      strip.appendChild(it)
    })
    strip.scrollLeft = 0
  }

  grid.addEventListener('keydown', (ev) => {
    const i = TEMPLATE_IDS.indexOf(chosen)
    const rtl = getComputedStyle(grid).direction === 'rtl'
    const cols = Math.max(1, Math.round(grid.clientWidth / (cards[0].offsetWidth || 1)))
    let next = -1
    if (ev.key === 'ArrowRight') next = i + (rtl ? -1 : 1)
    else if (ev.key === 'ArrowLeft') next = i + (rtl ? 1 : -1)
    else if (ev.key === 'ArrowDown') next = i + cols
    else if (ev.key === 'ArrowUp') next = i - cols
    else if (ev.key === 'Home') next = 0
    else if (ev.key === 'End') next = TEMPLATE_IDS.length - 1
    else if (ev.key === 'Enter') { ev.preventDefault(); use(); return }
    else return
    ev.preventDefault()
    if (next >= 0 && next < TEMPLATE_IDS.length) choose(TEMPLATE_IDS[next], true)
  })

  body.append(grid, strip, hint)

  const cancel = document.createElement('button')
  cancel.className = 'ed-btn'
  cancel.textContent = t('Cancel')
  const add = document.createElement('button')
  add.className = 'ed-btn'
  add.dataset.action = 'add'
  add.textContent = t('Add its slides')
  const go = document.createElement('button')
  go.className = 'ed-btn ed-btn-primary'
  go.dataset.action = 'use'
  go.textContent = t('Use template')
  const dlg = createDialog({ title: t('New from template'), content: body, actions: [cancel, add, go] })
  dlg.card.classList.add('ed-tplgal')
  cancel.addEventListener('click', () => dlg.close())
  add.addEventListener('click', () => addSlides())
  go.addEventListener('click', () => use())

  /** Replace the deck with the template, keeping its identity. */
  function use() {
    if (store.readOnly) { dlg.close(); return }
    opts.beforeApply()
    const live = store.doc
    const next = structuredClone(doc(chosen))
    // the deck keeps its name, its document properties and its show settings
    next.title = live.title
    if (live.meta) next.meta = structuredClone(live.meta)
    if (live.present) next.present = structuredClone(live.present)
    // our own content still goes through the gate; `live` keeps docId, the
    // live session and the file mode this deck's (restoregate FROM_LIVE)
    const parsed = parseDocInputReport(JSON.stringify(next), { live, fit: false })
    if (!parsed) return
    store.replaceDoc(parsed.doc)
    dlg.close()
    opts.toast(t('Document replaced — ⌘Z undoes'))
  }

  /** Insert the template's slides into this deck, in this deck's colours. */
  function addSlides() {
    if (store.readOnly) { dlg.close(); return }
    opts.beforeApply()
    const d = store.doc
    const made = doc(chosen)
    const slides = d.slides
    const at = Math.min(slides.length, opts.at ?? Math.max(...unitOf(slides, parentOf(slides, store.currentIndex))) + 1)
    let n = 0
    const head = slides[at]
    store.commit(() => {
      const inserted = insertSlides({ __bento: 'clip', kind: 'slides', slides: made.slides, fonts: made.fonts }, d, at)
      // the new slides' bound colours follow THIS deck's palette; nothing
      // else in the deck is touched
      resolveThemeRefs({ ...d, slides: inserted, layouts: [] } as BentoDoc)
      inkForDeck(inserted, d)
      for (const s of inserted) redressSlide(d, s)
      n = inserted.length
      if (n && opts.intoSection && head && !head.stateOf && head.section) { inserted[0].section = head.section; delete head.section }
    }, 'slides')
    if (!n) return
    // land on the LAST inserted slide, so a second Add goes after this whole
    // block rather than splitting it after its cover (PowerPoint's Reuse
    // Slides does the same)
    store.goTo(at + n - 1)
    dlg.close()
    opts.toast(t('Added {n} slides — ⌘Z undoes', { n }))
  }

  dlg.open()
  choose(chosen, true)
}
