// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Slides from outline…": the dialog, and the insert both it and a paste
// into the slide list share. The grammar, the build and the fit are
// outline.ts (pure); this is the DOM half — fonts, measuring, one commit.
//
// ORDER MATTERS. Everything is measured BEFORE the commit, on the deck's
// real fonts, so the one undo step holds only final sizes: undo never sees a
// provisional box, and a collaborator never receives one.

import { createDialog } from '../../../kernel/src/ui/dialog.ts'
import '../../../kernel/src/ui/dialog.css'
import { t } from '../i18n'
import { uid, type Slide } from '../model'
import { measureBoxOverflow, measureElements, measureTables } from '../measure'
import { fitRich, fitSlides, internOutlineImages, outlineToSlides, parseOutline } from '../outline'
import { parentOf, unitOf } from './slidesel'
import { redressSlide } from '../themes'
import type { Store } from '../store'

/** Wait for webfonts, but never for long: fitting on fallback metrics is a
 *  worse fit, not a broken one, and the dialog must not hang. */
async function fontsSettled(ms = 1500): Promise<void> {
  const ready = typeof document !== 'undefined' ? document.fonts?.ready : undefined
  if (!ready) return
  await Promise.race([ready.then(() => undefined), new Promise<void>((r) => setTimeout(r, ms))])
}

/**
 * Build, fit and insert the outline's slides after the current slide (after
 * its states, so a parent is never parted from them). One commit = one undo
 * step. Null when there is nothing to add or the deck is read-only.
 */
export async function addOutlineSlides(store: Store, text: string): Promise<{ at: number; n: number; overflowing: number; linked: number; dropped: number } | null> {
  if (store.readOnly) return null
  const outline = parseOutline(text)
  if (!outline.length) return null
  const doc = store.doc
  const built = outlineToSlides(outline, doc, () => uid('slide'))
  if (!built.length) return null
  await fontsSettled()
  if (store.readOnly) return null // the deck went read-only while fonts loaded
  // the blocks first (code, maths, tables), so a body continuation clones a
  // block that is already its final size
  const rich = fitRich(built, {
    box: (els) => measureBoxOverflow(els, store.doc),
    tableHeight: (els) => measureTables(els.map((e) => ({ ...e, h: 1 })), store.doc).map((m) => m.height),
  })
  const { slides, overflowing } = fitSlides(
    rich.slides,
    (els) => measureElements(els, store.doc).map((m) => m.overflow ?? 0),
    () => uid('slide'),
  )
  const all = store.doc.slides
  const unit = unitOf(all, parentOf(all, store.currentIndex))
  const at = (unit.length ? Math.max(...unit) : store.currentIndex) + 1
  // embedded pictures move into doc.assets in the SAME commit (internAsset's
  // contract): one undo step, one sync batch. Undo takes the slides back and,
  // as for every picture, leaves the bytes parked (undodelta never drops them)
  store.commit(() => {
    internOutlineImages(store.doc, slides as Slide[])
    // the backdrop the deck's gallery theme lays on every other slide
    for (const s of slides as Slide[]) redressSlide(store.doc, s)
    store.doc.slides.splice(at, 0, ...(slides as Slide[]))
  }, 'slides')
  const linked = outline.reduce((n, o) => n + (o.linkedImages ?? 0), 0)
  const dropped = outline.reduce((n, o) => n + (o.droppedImages ?? 0), 0)
  return { at, n: slides.length, overflowing: overflowing + rich.overflowing, linked, dropped }
}

/**
 * The dialog: a textarea, Cancel and Apply. `apply` resolves true when it
 * made slides (the dialog closes) and false when the text held none (the
 * button says so and the dialog stays, text intact).
 */
export function openOutlineDialog(apply: (text: string) => Promise<boolean>): void {
  const body = document.createElement('div')
  body.className = 'ed-outline'
  const hint = document.createElement('p')
  hint.className = 'ed-hint'
  hint.id = 'ed-outline-hint'
  hint.textContent = t('Paste an outline or Markdown: # title, ## slide, - bullets. Each heading becomes a slide that fits its text. ⌘Z undoes.')
  const ta = document.createElement('textarea')
  ta.className = 'ed-outline-text'
  ta.rows = 12
  ta.dir = 'auto'
  ta.spellcheck = true
  ta.placeholder = t('Paste an outline or Markdown here…')
  ta.setAttribute('aria-describedby', hint.id)
  body.append(ta, hint)

  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'ed-btn'
  cancel.textContent = t('Cancel')
  const go = document.createElement('button')
  go.type = 'button'
  go.className = 'ed-btn ed-btn-primary'
  go.textContent = t('Apply')
  go.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter')

  const title = t('Slides from outline…').replace(/…$/, '')
  ta.setAttribute('aria-label', title)
  const dlg = createDialog({ title, content: body, actions: [cancel, go], dismissOnBackdrop: false })
  let busy = false
  let reset: ReturnType<typeof setTimeout> | undefined
  const run = async () => {
    if (busy) return
    busy = true
    go.disabled = true
    try {
      if (await apply(ta.value)) { dlg.close(); return }
      clearTimeout(reset)
      go.textContent = t('No slides found in that text')
      reset = setTimeout(() => { go.textContent = t('Apply') }, 1800)
      ta.focus()
    } finally {
      busy = false
      go.disabled = false
    }
  }
  cancel.addEventListener('click', () => dlg.close())
  go.addEventListener('click', () => void run())
  ta.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); void run() }
  })
  dlg.open()
  ta.focus()
}
