// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Insert ▸ Icon: the picker. A centred modal on the kernel's shared dialog
// (focus trap, Esc, backdrop, a scrim above the topbar's ceiling, focus handed
// back on close) holding a search field, category chips and a grid of tiles.
//
// Lazy: nothing is built at boot, and the icon data is first parsed on the
// first open (iconlib.libIcons). The ~300 tiles are rebuilt per open — cheap —
// and a filter only toggles `hidden`.
//
// KEYS NEVER REACH THE EDITOR. The editor listens for keydown on the document
// (bubble) and the canvas on window: arrows would nudge the selection, a letter
// would type into a selected text box and Space would arm the pan. So the card
// stops every keydown it sees, after handling its own. The dialog's
// capture-phase Esc/Tab runs first, untouched.

import { createDialog } from '../../../kernel/src/ui/dialog.ts'
import '../../../kernel/src/ui/dialog.css'
import './iconpicker.css'
import { t, isRtl } from '../i18n'
import { CAT_LABEL, humanName, libIcons, searchIcons, type IconCat, type LibIcon } from '../iconlib'
import { ICON_CATS } from '../iconlib.generated'

const SVG_NS = 'http://www.w3.org/2000/svg'

function tileSvg(d: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'],
    ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false']]) svg.setAttribute(k, v)
  const p = document.createElementNS(SVG_NS, 'path')
  p.setAttribute('d', d)
  svg.appendChild(p)
  return svg
}

/**
 * A held Enter keeps repeating after the pick: focus is back on the Icon
 * button, whose native Enter activation would reopen the picker, and the next
 * repeat would pick again — one press, several icons. Swallow Enter repeats
 * until the key comes up.
 */
function swallowHeldEnter(): void {
  const down = (e: KeyboardEvent) => { if (e.key === 'Enter' && e.repeat) { e.preventDefault(); e.stopImmediatePropagation() } }
  const up = (e: KeyboardEvent) => { if (e.key === 'Enter') done() }
  const done = () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', done) }
  window.addEventListener('keydown', down, true)
  window.addEventListener('keyup', up, true)
  window.addEventListener('blur', done)
}

export interface IconPickerOpts { onPick: (icon: LibIcon) => void }

export function openIconPicker(opts: IconPickerOpts): void {
  const icons = libIcons()
  const body = document.createElement('div')

  const q = document.createElement('input')
  q.type = 'search'
  q.className = 'ed-iconpick-q'
  q.placeholder = t('Search icons')
  q.setAttribute('aria-label', t('Search icons'))
  q.autocomplete = 'off'
  q.spellcheck = false

  const cats = document.createElement('div')
  cats.className = 'ed-iconpick-cats'
  cats.setAttribute('role', 'toolbar')
  cats.setAttribute('aria-label', t('Categories'))
  let cat: IconCat | null = null
  const chips: HTMLButtonElement[] = []
  const chip = (c: IconCat | null, label: string) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ed-iconpick-cat'
    b.textContent = label
    b.dataset.cat = c ?? ''
    b.setAttribute('aria-pressed', String(c === cat))
    b.addEventListener('click', () => { cat = c; for (const x of chips) x.setAttribute('aria-pressed', String(x === b)); filter() })
    chips.push(b)
    return b
  }
  cats.append(chip(null, t('All')), ...ICON_CATS.map((c) => chip(c, CAT_LABEL[c]())))

  const grid = document.createElement('div')
  grid.className = 'ed-iconpick-grid'
  grid.setAttribute('role', 'group')
  grid.setAttribute('aria-label', t('Icons'))
  const tiles = new Map<string, HTMLButtonElement>()
  for (const icon of icons) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ed-iconpick-tile'
    b.dataset.icon = icon.name
    const label = humanName(icon.name)
    b.title = label
    b.setAttribute('aria-label', label)
    b.tabIndex = -1
    b.appendChild(tileSvg(icon.d))
    b.addEventListener('click', () => pick(icon))
    tiles.set(icon.name, b)
    grid.appendChild(b)
  }

  const status = document.createElement('p')
  status.className = 'ed-iconpick-status'
  status.setAttribute('aria-live', 'polite')

  body.append(q, cats, grid, status)
  const dlg = createDialog({ title: t('Icons'), content: body })
  dlg.card.classList.add('ed-iconpick')

  let results: LibIcon[] = icons
  let active: HTMLButtonElement | null = null
  const setActive = (b: HTMLButtonElement | null, focus = false) => {
    if (active && active !== b) active.tabIndex = -1
    active = b
    if (b) { b.tabIndex = 0; if (focus) b.focus() }
  }
  const visible = () => results.map((i) => tiles.get(i.name)!)

  function filter() {
    results = searchIcons(q.value, cat)
    const shown = new Set(results.map((i) => i.name))
    for (const [name, b] of tiles) b.hidden = !shown.has(name)
    // best match first: the grid follows the result order
    for (const i of results) grid.appendChild(tiles.get(i.name)!)
    grid.scrollTop = 0
    setActive(results.length ? tiles.get(results[0].name)! : null)
    status.textContent = results.length === 1 ? t('1 icon') : results.length ? t('{n} icons', { n: String(results.length) }) : t('No icons match')
  }

  function pick(icon: LibIcon) {
    dlg.close()
    swallowHeldEnter()
    opts.onPick(icon)
  }

  q.addEventListener('input', filter)
  grid.addEventListener('focusin', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('.ed-iconpick-tile')
    if (b) setActive(b)
  })

  const cols = (vis: HTMLButtonElement[]) => {
    if (!vis.length) return 1
    const top = vis[0].offsetTop
    let n = 0
    while (n < vis.length && vis[n].offsetTop === top) n++
    return Math.max(1, n)
  }

  dlg.card.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target as Element
    if (target === q) {
      if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); setActive(visible()[0], true) }
      // a held Enter repeats: one press, one icon (the repeat would reopen and pick again)
      else if (e.key === 'Enter') { e.preventDefault(); if (results.length && !e.repeat) pick(results[0]) }
      return
    }
    const tile = target.closest?.('.ed-iconpick-tile') as HTMLButtonElement | null
    if (!tile) return
    const vis = visible()
    const at = vis.indexOf(tile)
    if (at < 0) return
    const n = cols(vis)
    const dir = isRtl() ? -1 : 1
    let to: number | null = null
    switch (e.key) {
      case 'ArrowRight': to = at + dir; break
      case 'ArrowLeft': to = at - dir; break
      case 'ArrowDown': to = at + n < vis.length ? at + n : at; break
      case 'ArrowUp':
        if (at < n) { e.preventDefault(); q.focus(); return }
        to = at - n; break
      case 'Home': to = 0; break
      case 'End': to = vis.length - 1; break
      case 'Tab':
        // forward off the grid wraps to the search field (the dialog's trap
        // only wraps from the LAST tile; roving tiles are not in tab order)
        if (!e.shiftKey) { e.preventDefault(); q.focus() }
        return
      default:
        if (e.key.length === 1 && e.key !== ' ') {
          e.preventDefault()
          q.focus()
          q.value += e.key
          filter()
        }
        return
    }
    e.preventDefault()
    if (to !== null && to >= 0 && to < vis.length) {
      setActive(vis[to], true)
      vis[to].scrollIntoView({ block: 'nearest' })
    }
  })

  filter()
  dlg.open()
  q.focus()
}
