// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * The theme gallery: every built-in theme as a tile showing THIS deck's
 * current slide restyled in it, and one click restyles the whole deck
 * (themes.ts applyTheme) as one undo step. The dialog stays open so themes
 * can be tried in turn; each click is its own step, ⌘Z walks back through
 * them. Everything here is DOM built with textContent: a tile's preview is the
 * shared renderer's output, never interpolated markup.
 *
 * LIVE PREVIEW: hovering a tile (or arrowing to it) shows the current slide
 * in that theme ON THE CANVAS (opts.preview → canvas.showThemePreview), with
 * the card docked aside and the scrim clear. It is render-only: the preview
 * document is a copy (previewDoc), and nothing on this path commits, touches
 * or marks the store — Store.foldLocal folds any unannounced in-place change
 * to store.doc into the previous undo step, so one stray write would leak.
 */

import { createDialog } from '../../../kernel/src/ui/dialog.ts'
import '../../../kernel/src/ui/dialog.css'
import { t } from '../i18n'
import { fieldContext, renderSlide } from '../render'
import { injectFonts } from '../fonts'
import type { Store } from '../store'
import type { BentoDoc, TextElement } from '../model'
import { measureElements } from '../measure'
import { autofitActive, fitSignature, fitSizes } from '../autofit'
import { ALL_THEME_FACES, BUILTIN_THEMES, applyTheme, deckText, themeMatches, tryTheme, type DeckTheme } from '../themes'

export interface ThemeGalleryOpts {
  /** commit a live text edit first, so it is not restyled under the caret */
  beforeApply?: () => void
  toast?: (message: string) => void
  /** show the current slide as this one-slide document draws it over the
   *  canvas (null: take it away). Render-only: never a store change. */
  preview?: (doc: BentoDoc | null, fields?: ReturnType<typeof fieldContext>) => void
}

/** Would applying `th` change the deck? A dry run on a copy (the assets,
 *  which applyTheme never reads, stay out of it). False = it wears it already. */
export function wouldChange(doc: BentoDoc, th: DeckTheme): boolean {
  const dry = structuredClone({ ...doc, assets: undefined }) as BentoDoc
  const was = deckText(dry)
  applyTheme(dry, th)
  return deckText(dry) !== was
}

/** thumbnail width in CSS px; the grid's column minimum leaves room for its frame */
const TILE_W = 144

/** Fonts for the previews: the deck's own plus every theme's faces. */
function injectPreviewFonts(store: Store) {
  const own = store.doc.fonts ?? []
  const extra = ALL_THEME_FACES().filter((f) => !own.some((x) => x.family.toLowerCase() === f.family.toLowerCase()))
  injectFonts({ ...store.doc, fonts: [...own, ...extra] })
}

/** the deck's text with content (what validate() measures for overflow) */
function textsOf(doc: BentoDoc): TextElement[] {
  const out: TextElement[] = []
  for (const s of doc.slides) for (const el of s.elements) if (el.type === 'text' && el.html?.trim()) out.push(el)
  return out
}
const fits = (m: { fits?: boolean; overflow?: number }) => m.fits !== false || (m.overflow ?? 0) <= 1

/** Ids of the text boxes whose content fits them now, measured as rendered. */
export function fittingTexts(doc: BentoDoc): Set<string> {
  const els = textsOf(doc)
  const ok = new Set<string>()
  measureElements(els, doc).forEach((m, i) => { if (fits(m)) ok.add(els[i].id) })
  return ok
}

/** a restyle shrinks a line by at most this much; past it the text is the author's to fix */
const MIN_FIT = 0.7

/**
 * After a restyle, text that fitted its box and no longer does — a wider
 * heading face wraps a 130px "100%" onto a second line — gets a smaller size,
 * the largest (in 2% steps, to 70%) that fits again, measured through the
 * renderer (measure.ts, as validate() does). Called inside the theme's
 * commit, so the theme and the fit are one undo step. Text that overflowed
 * already, or would need more than that shrink, is left as it is.
 *
 * A "Shrink text on overflow" box is not touched: its own pass (autofit.ts)
 * refits it from the author's size inside the same commit, and would take a
 * size written here for the author's choice, losing the one they made. A
 * preview has no such pass, so with `live` (the deck it previews) those boxes
 * are sized here as the pass would: the ones whose fit the theme changes, and
 * a component's copies after their main.
 */
export function fitAfterRestyle(doc: BentoDoc, fittedBefore: Set<string>, live?: BentoDoc): number {
  if (live) {
    const was = new Map(textsOf(live).filter(autofitActive).map((el) => [el.id, fitSignature(el, live)]))
    const own = textsOf(doc).filter(autofitActive).filter((el) => was.get(el.id) !== fitSignature(el, doc))
    if (own.length) fitSizes(own, doc, (els) => measureElements(els, doc).map((m) => m.height)).forEach((f, i) => { own[i].fontSize = f.size })
    for (const el of textsOf(doc)) {
      const c = el.component
      if (!c || c.main || c.over?.includes('fontSize')) continue
      const main = own.find((m) => m.component?.main && m.component.id === c.id && m.component.key === c.key)
      if (main) el.fontSize = main.fontSize
    }
  }
  const els = textsOf(doc).filter((el) => fittedBefore.has(el.id) && !autofitActive(el))
  const now = measureElements(els, doc)
  let fixed = 0
  els.forEach((el, i) => {
    if (fits(now[i]) || typeof el.fontSize !== 'number') return
    const size = el.fontSize
    for (let k = 0.98; k >= MIN_FIT - 1e-9; k -= 0.02) {
      const trial = Math.floor(size * k)
      if (fits(measureElements([{ ...el, fontSize: trial }], doc)[0])) { el.fontSize = trial; fixed++; return }
    }
  })
  return fixed
}

let opener: ((store: Store) => void) | null = null
/** The editor registers how it opens the gallery (with its toast and text-edit
 *  hook), so the slide panel's button opens the same one. */
export function setThemeGalleryOpener(fn: (store: Store) => void) { opener = fn }
export function requestThemeGallery(store: Store, fallback?: ThemeGalleryOpts) {
  if (opener) opener(store)
  else openThemeGallery(store, fallback)
}

export function openThemeGallery(store: Store, opts: ThemeGalleryOpts = {}) {
  if (store.readOnly) return
  if (document.querySelector('.ed-themes')) return // already open
  injectPreviewFonts(store)

  const body = document.createElement('div')
  body.className = 'ed-themes'
  const intro = document.createElement('p')
  intro.className = 'ed-themes-intro'
  intro.textContent = t('Restyle every slide in one step: colors, fonts and charts. Colors you picked yourself stay as they are. ⌘Z undoes.')
  const grid = document.createElement('div')
  grid.className = 'ed-themes-grid'
  grid.setAttribute('role', 'list')
  body.append(intro, grid)

  const tiles: HTMLButtonElement[] = []
  // --- the live preview on the canvas -----------------------------------------
  let opening = true
  let hovered: DeckTheme | null = null
  let focused: DeckTheme | null = null
  /** the last move was a key: a tile that only slid under a resting pointer
   *  (focus scrolled the grid) is not a choice */
  let keyed = false
  let px = NaN, py = NaN
  /** per theme and slide: would it change the deck, and the slide as it would
   *  draw it. Off one restyled copy each, computed when the tiles are drawn;
   *  any change to the deck clears it (a big deck takes a while per theme) */
  const cache = new Map<string, { changed: boolean; preview: BentoDoc | null }>()
  let was: string | null = null
  let fitted: { slide: string; ids: Set<string> } | null = null
  const keyOf = (th: DeckTheme) => `${th.id}\u0000${store.slide.id}`
  const tried = (th: DeckTheme) => {
    let v = cache.get(keyOf(th))
    if (!v) {
      const slide = store.slide
      v = tryTheme(store.doc, slide, th, was ??= deckText(store.doc))
      // only this slide is drawn, so only its texts are measured
      if (fitted?.slide !== slide.id) fitted = { slide: slide.id, ids: fittingTexts({ ...store.doc, slides: [slide] }) }
      fitAfterRestyle(v.preview!, fitted.ids, { ...store.doc, slides: [slide] }) // the same fit as the click
      cache.set(keyOf(th), v)
    }
    return v
  }
  const forget = () => { cache.clear(); was = null; fitted = null }
  let shown: BentoDoc | null = null
  const show = (th: DeckTheme | null) => {
    if (!opts.preview) return
    // the slide as it is NOW (a peer may have deleted the one the dialog
    // opened on); nothing for the theme the deck wears (or none hovered)
    const v = !th || store.readOnly || !store.slide ? null : tried(th)
    const next = v?.changed ? v.preview : null
    if (next === shown) return
    shown = next
    if (next) opts.preview(next, fieldContext(store.doc, store.slide))
    else opts.preview(null)
  }
  // What the canvas should show, now when that is known already; else after a
  // short rest, so a sweep across the tiles or a peer typing does not restyle
  // the deck over and over. A timer, never a frame: a hidden tab draws none.
  let timer = 0
  const repaint = (rest = 60) => {
    clearTimeout(timer)
    const th = hovered ?? focused
    if (!th || !store.slide || cache.has(keyOf(th))) show(th)
    else timer = window.setTimeout(() => show(hovered ?? focused), rest)
  }
  const slide = store.slide
  const fields = fieldContext(store.doc, slide)
  for (const th of BUILTIN_THEMES) {
    const item = document.createElement('div')
    item.setAttribute('role', 'listitem')
    const tile = document.createElement('button')
    tile.type = 'button'
    tile.className = 'ed-theme-tile'
    tile.dataset.theme = th.id
    // the preview: the current slide in this theme, drawn by the real renderer
    const preview = tried(th).preview!
    const scale = TILE_W / preview.size.width
    const box = document.createElement('div')
    box.className = 'ed-theme-thumb'
    box.style.width = `${TILE_W}px`
    box.style.height = `${Math.round(preview.size.height * scale)}px`
    const inner = renderSlide(preview.slides[0], preview, { svgAsImage: true, hidePlaceholders: false, fields })
    inner.style.transformOrigin = '0 0'
    inner.style.transform = `scale(${scale})`
    inner.setAttribute('aria-hidden', 'true')
    box.appendChild(inner)
    const sw = document.createElement('span')
    sw.className = 'ed-theme-swatches'
    sw.setAttribute('aria-hidden', 'true')
    const p = th.palette
    for (const c of [p.bg1, p.tx1, p.bg2, p.accent1, p.accent2, p.accent3]) {
      const dot = document.createElement('span')
      dot.style.backgroundColor = c
      sw.appendChild(dot)
    }
    const name = document.createElement('span')
    name.className = 'ed-theme-name'
    name.dir = 'auto'
    name.textContent = th.name
    const foot = document.createElement('span')
    foot.className = 'ed-theme-foot'
    foot.append(name, sw)
    tile.append(box, foot)
    tile.addEventListener('click', (e) => {
      if (store.readOnly) return
      // Enter or Space on a tile: the pointer resting on another one has no say
      if (e.detail === 0) { keyed = true; hovered = null; repaint() }
      opts.beforeApply?.()
      // the deck already wears it: a second click is no edit and no undo
      // step (applyTheme is idempotent)
      if (!wouldChange(store.doc, th)) { refresh(); return }
      const fit = fittingTexts(store.doc)
      store.commit(() => { applyTheme(store.doc, th); fitAfterRestyle(store.doc, fit) })
      injectPreviewFonts(store)
      // the deck wears it now: the canvas is the slide itself, at once
      forget()
      cache.set(keyOf(th), { changed: false, preview: null })
      repaint()
      opts.toast?.(t('Theme “{name}” applied — ⌘Z undoes', { name: th.name }))
      refresh()
    })
    // the live preview follows the pointer or the keyboard's focus,
    // whichever moved last
    const aim = (e: MouseEvent) => {
      const moved = e.clientX !== px || e.clientY !== py
      px = e.clientX; py = e.clientY
      if (keyed && !moved) return
      keyed = false
      if (hovered !== th) { hovered = th; repaint() }
    }
    tile.addEventListener('mouseenter', aim)
    tile.addEventListener('mousemove', aim)
    tile.addEventListener('focus', () => {
      // the dialog's own first focus is no choice: only a move previews
      if (opening || !tile.matches(':focus-visible')) return
      keyed = true
      hovered = null
      focused = th
      repaint()
    })
    tile.addEventListener('blur', (e) => {
      if ((e.relatedTarget as HTMLElement | null)?.classList?.contains('ed-theme-tile')) return
      focused = null
      repaint()
    })
    item.appendChild(tile)
    grid.appendChild(item)
    tiles.push(tile)
  }
  grid.addEventListener('mouseleave', () => { hovered = null; repaint() })
  // which theme the deck is in now (none, after a hand edit)
  const refresh = () => {
    for (const tile of tiles) {
      const th = BUILTIN_THEMES.find((x) => x.id === tile.dataset.theme)!
      tile.setAttribute('aria-pressed', String(themeMatches(store.doc, th)))
    }
  }
  refresh()
  // arrows move between tiles, as in any grid of choices
  grid.addEventListener('keydown', (e) => {
    const i = tiles.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    const cols = Math.max(1, Math.round(grid.clientWidth / (tiles[0].getBoundingClientRect().width || 1)))
    const rtl = getComputedStyle(grid).direction === 'rtl'
    const step: Record<string, number> = {
      ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: cols, ArrowUp: -cols, Home: -i, End: tiles.length - 1 - i,
    }
    if (!(e.key in step)) return
    e.preventDefault()
    tiles[Math.max(0, Math.min(tiles.length - 1, i + step[e.key]))].focus()
  })

  const done = document.createElement('button')
  done.type = 'button'
  done.className = 'ed-btn ed-primary'
  done.textContent = t('Done')
  // a peer's edit or an undo behind the dialog moves which tile is the deck's,
  // and what the hovered theme would make of the deck
  const offDoc = store.on('doc', () => { forget(); refresh(); repaint(150) })
  const offCur = store.on('current', () => repaint())
  const dlg = createDialog({
    title: t('Themes'), content: body, actions: [done],
    // the deck's own fonts again: the other themes' faces were for the
    // previews; and the canvas shows the deck again
    onClose: () => { offDoc(); offCur(); clearTimeout(timer); opts.preview?.(null); injectFonts(store.doc) },
  })
  dlg.card.classList.add('ed-themes-card')
  // docked aside over a clear scrim, so the canvas behind shows the preview
  if (opts.preview) dlg.root.classList.add('ed-themes-live')
  done.addEventListener('click', () => dlg.close())
  // where the pointer rests, wherever it is over the dialog (after the tiles' own handler)
  dlg.root.addEventListener('mousemove', (e) => { px = e.clientX; py = e.clientY })
  // A key pressed in the dialog is the dialog's: the editor's document-level
  // handler would otherwise type a letter into a selected text box behind it,
  // or nudge the selection with an arrow. ⌘Z / ⇧⌘Z / ⌘Y are handled HERE,
  // on the store itself — undoing the theme just tried is the point, and the
  // editor's own undo command waits while any dialog is up (its MODAL set),
  // so passing the key through would do nothing once that includes this one,
  // and twice if both ran.
  dlg.root.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return
    const k = e.key.toLowerCase()
    const redo = (e.shiftKey && k === 'z') || (!e.shiftKey && k === 'y')
    if (!redo && !(k === 'z' && !e.shiftKey)) return
    e.preventDefault()
    if (store.readOnly) return
    if (redo) store.redo(); else store.undo()
    // the doc listener repaints which tile is the deck's; the faces the
    // restored theme names are loaded again for the canvas behind
    injectPreviewFonts(store)
    refresh()
  })
  dlg.open()
  ;(tiles.find((x) => x.getAttribute('aria-pressed') === 'true') ?? tiles[0]).focus()
  opening = false
}
