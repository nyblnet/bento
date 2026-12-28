// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The style presets' controls: size S/M/L/XL, four fill styles and the
// Sketch toggle. One group, built here so that whichever bar or panel holds
// the selection's style can append it (main.ts's floating bar today).
//
// With a selection a choice restyles it as ONE undo step, and also becomes
// the style of the next shapes this viewer draws. With nothing selected (a
// tool in hand) it sets only that, and says so.
//
// Words go through t() when the group is built, never at module scope; the
// icons are our own constant markup, and nothing from a drawing is written
// into this DOM except through textContent.

import type { Item } from './model.ts'
import type { FillStyle } from './kinds.ts'
import { t } from './i18n.ts'
import { msg } from './msg.ts'
import {
  SIZES, applyFillStyle, applySize, applySketch, fillStyleOf, sizeOf, takesFill, takesSketch,
  type NewStyle, type SizePreset,
} from './presets.ts'

const svg = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

const SQUARE = '<rect x="4.5" y="4.5" width="15" height="15" rx="2.5"/>'
const FILL_ICONS: Readonly<Record<FillStyle, string>> = {
  none: svg(SQUARE),
  semi: svg('<rect x="4.5" y="4.5" width="15" height="15" rx="2.5" fill="currentColor" fill-opacity="0.35"/>'),
  solid: svg('<rect x="4.5" y="4.5" width="15" height="15" rx="2.5" fill="currentColor"/>'),
  hatch: svg(`${SQUARE}<path d="M8 19.5L19.5 8M4.5 15L15 4.5M4.5 9.5L9.5 4.5M13.5 19.5l6-6" stroke-width="1.5"/>`),
}
const SKETCH_ICON = svg('<path d="M4.6 5.2c4.8-.9 9.9-.4 14.6.1M19.1 4.6c.5 4.9.3 9.8-.2 14.7M19.4 19c-4.9.6-9.8.4-14.7-.3M4.4 19.3c-.4-4.7-.2-9.5.3-14.3"/>')

const SIZE_NAMES: Readonly<Record<SizePreset, [string, string]>> = {
  // the letters are words too: a language may say its sizes another way
  s: [msg('S'), msg('Small')], m: [msg('M'), msg('Medium')], l: [msg('L'), msg('Large')], xl: [msg('XL'), msg('Extra large')],
}
const FILL_NAMES: Readonly<Record<FillStyle, string>> = {
  none: msg('No fill'), semi: msg('Semi-transparent'), solid: msg('Solid fill'), hatch: msg('Hatched'),
}

export interface StyleChoice {
  /** restyle each selected item this applies to; one undo step */
  restyle(fn: (it: Item) => void, only: (it: Item) => boolean): void
  /** remember a change to the viewer's style for new shapes */
  remember(change: Partial<NewStyle>): void
}

/**
 * The group for `items` (the selection; empty when a tool is in hand), showing
 * what they have, or `mine` (the viewer's new-shape style) when empty.
 */
export function presetControls(items: readonly Item[], mine: NewStyle, act: StyleChoice): HTMLElement {
  const g = document.createElement('span')
  g.className = 'd-group d-presets'
  g.setAttribute('role', 'group')
  g.setAttribute('aria-label', items.length ? t('Size and fill style') : t('Style for new shapes'))
  if (!items.length) {
    const c = document.createElement('span')
    c.className = 'd-caption'
    c.textContent = t('For new shapes')
    g.append(c)
  }

  const btn = (cls: string, name: string, on: boolean, body: string | null, text: string, click: () => void): HTMLButtonElement => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `d-btn ${cls}${on ? ' on' : ''}`
    b.title = name
    b.setAttribute('aria-label', name)
    b.setAttribute('aria-pressed', String(on))
    if (body) b.innerHTML = body // our own constant icon
    if (text) { const s = document.createElement('span'); s.className = 'd-label'; s.textContent = text; b.append(s) }
    b.addEventListener('click', click)
    return b
  }

  // ── size
  const sizes = new Set(items.map(sizeOf))
  const size: SizePreset | null = items.length ? (sizes.size === 1 ? [...sizes][0] : null) : mine.size
  const caption = t('Size')
  const pickSize = (p: SizePreset): void => {
    act.restyle((it) => { applySize(it, p) }, () => true)
    act.remember({ size: p })
  }
  for (const p of SIZES) {
    const [letter, name] = SIZE_NAMES[p]
    g.append(btn('d-size', `${caption}: ${t(name)}`, size === p, null, t(letter), () => pickSize(p)))
  }
  // at phone width the four are one dropdown, so the style sheet keeps to its rows (styles.css)
  const pick = document.createElement('select')
  pick.className = 'd-select d-size-pick'
  pick.title = caption
  pick.setAttribute('aria-label', caption)
  if (size === null) {
    const o = document.createElement('option')
    o.textContent = t('Size')
    o.value = ''
    o.selected = true
    o.disabled = true
    pick.append(o)
  }
  for (const p of SIZES) {
    const o = document.createElement('option')
    o.value = p
    o.textContent = t(SIZE_NAMES[p][1])
    o.selected = size === p
    pick.append(o)
  }
  pick.addEventListener('change', () => { if ((SIZES as readonly string[]).includes(pick.value)) pickSize(pick.value as SizePreset) })
  g.append(pick)

  // ── fill style, when something chosen has an inside (or nothing is chosen)
  const fillable = items.filter(takesFill)
  if (!items.length || fillable.length) {
    const styles = new Set(fillable.map(fillStyleOf))
    const fill: FillStyle | null = items.length ? (styles.size === 1 ? [...styles][0] : null) : mine.fill
    g.append(sep())
    const cap = t('Fill style')
    for (const f of ['none', 'semi', 'solid', 'hatch'] as const) {
      g.append(btn('d-fillstyle', `${cap}: ${t(FILL_NAMES[f])}`, fill === f, FILL_ICONS[f], '', () => {
        act.restyle((it) => applyFillStyle(it, f), takesFill)
        act.remember({ fill: f })
      }))
    }
  }

  // ── sketch
  const sketchable = items.filter(takesSketch)
  if (!items.length || sketchable.length) {
    const on = items.length ? sketchable.every((it) => it.look === 'sketch') : mine.sketch
    g.append(sep())
    const name = t('Sketch: lines drawn by hand')
    const b = btn('d-sketch', name, on, SKETCH_ICON, t('Sketch'), () => {
      act.restyle((it) => applySketch(it, !on), takesSketch)
      act.remember({ sketch: !on })
    })
    g.append(b)
  }
  return g
}

function sep(): HTMLElement {
  const s = document.createElement('span')
  s.className = 'd-sep'
  return s
}
