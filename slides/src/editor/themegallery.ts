// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * The theme gallery: every built-in theme as a tile showing THIS deck's
 * current slide restyled in it, and one click restyles the whole deck
 * (themes.ts applyTheme) as one undo step. The dialog stays open so themes
 * can be tried in turn; each click is its own step, ⌘Z walks back through
 * them. Everything here is DOM built with textContent: a tile's preview is the
 * shared renderer's output, never interpolated markup.
 */

import { createDialog } from '../../../kernel/src/ui/dialog.ts'
import '../../../kernel/src/ui/dialog.css'
import { t } from '../i18n'
import { fieldContext, renderSlide } from '../render'
import { injectFonts } from '../fonts'
import type { Store } from '../store'
import { ALL_THEME_FACES, BUILTIN_THEMES, applyTheme, previewDoc, themeMatches } from '../themes'

export interface ThemeGalleryOpts {
  /** commit a live text edit first, so it is not restyled under the caret */
  beforeApply?: () => void
  toast?: (message: string) => void
}

/** thumbnail width in CSS px; the grid's column minimum leaves room for its frame */
const TILE_W = 144

/** Fonts for the previews: the deck's own plus every theme's faces. */
function injectPreviewFonts(store: Store) {
  const own = store.doc.fonts ?? []
  const extra = ALL_THEME_FACES().filter((f) => !own.some((x) => x.family.toLowerCase() === f.family.toLowerCase()))
  injectFonts({ ...store.doc, fonts: [...own, ...extra] })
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
    const preview = previewDoc(store.doc, slide, th)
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
    tile.addEventListener('click', () => {
      if (store.readOnly) return
      opts.beforeApply?.()
      // the deck already wears it: a second click is no edit and no undo
      // step (applyTheme is idempotent; the assets it never reads stay out
      // of the dry run)
      const dry = structuredClone({ ...store.doc, assets: undefined })
      const was = JSON.stringify(dry)
      applyTheme(dry, th)
      if (JSON.stringify(dry) === was) { refresh(); return }
      store.commit(() => { applyTheme(store.doc, th) })
      injectPreviewFonts(store)
      opts.toast?.(t('Theme “{name}” applied — ⌘Z undoes', { name: th.name }))
      refresh()
    })
    item.appendChild(tile)
    grid.appendChild(item)
    tiles.push(tile)
  }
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
  // a peer's edit or an undo behind the dialog moves which tile is the deck's
  const off = store.on('doc', refresh)
  const dlg = createDialog({
    title: t('Themes'), content: body, actions: [done],
    // the deck's own fonts again: the other themes' faces were for the previews
    onClose: () => { off(); injectFonts(store.doc) },
  })
  dlg.card.classList.add('ed-themes-card')
  done.addEventListener('click', () => dlg.close())
  // A key pressed in the dialog is the dialog's: the editor's document-level
  // handler would otherwise type a letter into a selected text box behind it,
  // or nudge the selection with an arrow. ⌘Z / ⇧⌘Z still reach it — undoing
  // the theme just tried is the point.
  dlg.root.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && /^[zy]$/i.test(e.key)) return
    e.stopPropagation()
  })
  dlg.open()
  ;(tiles.find((x) => x.getAttribute('aria-pressed') === 'true') ?? tiles[0]).focus()
}
