// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The drawing tools' bar: pen, highlighter, eraser and lasso, and the colour
// and size the pen and the highlighter put down. It is shown while one of
// those tools is in hand, at the start edge of the canvas, where the
// selection's bar (top) and the page bar (bottom) are not.
//
// The colour and size are the READER's, like the grid switch: kept in this
// browser for every drawing, never in a file. What a stroke looks like is
// written on the stroke when it is made.
//
// Built with textContent and setAttribute. The icons are our own constants.

import type { Canvas } from './canvas.ts'
import { HIGHLIGHTER_DEFAULT, PEN_DEFAULT, isInkTool, type InkSettings, type InkStyle } from './inktools.ts'
import type { Brush } from './ink.ts'
import { msg } from './msg.ts'
import { t } from './i18n.ts'

export const PEN_COLORS: ReadonlyArray<[string, string]> = [
  ['#1E2A3A', msg('Ink')], ['#2F6FED', msg('Blue')], ['#C0392B', msg('Red')], ['#1C7A45', msg('Green')], ['#D98200', msg('Orange')], ['#7B4FD6', msg('Purple')],
]
export const HIGHLIGHTER_COLORS: ReadonlyArray<[string, string]> = [
  ['#FFD43B', msg('Yellow')], ['#8CE99A', msg('Green')], ['#74C0FC', msg('Blue')], ['#F783AC', msg('Pink')], ['#FFA94D', msg('Orange')],
]
export const PEN_SIZES: ReadonlyArray<[number, string]> = [[2, msg('Thin')], [4, msg('Medium')], [8, msg('Thick')], [16, msg('Extra thick')]]
export const HIGHLIGHTER_SIZES: ReadonlyArray<[number, string]> = [[12, msg('Thin')], [20, msg('Medium')], [32, msg('Thick')]]

const KEY = 'bento-draw-ink'

/** What a browser kept, checked: a colour from the lists, a size from the lists. */
export function readSettings(kept: unknown): InkSettings {
  const k = (kept && typeof kept === 'object' ? kept : {}) as Record<string, unknown>
  const one = (v: unknown, colors: ReadonlyArray<[string, string]>, sizes: ReadonlyArray<[number, string]>, d: InkStyle): InkStyle => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const stroke = colors.find(([c]) => c === o.stroke)?.[0] ?? d.stroke
    const sw = sizes.find(([s]) => s === o.sw)?.[0] ?? d.sw
    return { stroke, sw }
  }
  return { pen: one(k.pen, PEN_COLORS, PEN_SIZES, PEN_DEFAULT), highlighter: one(k.highlighter, HIGHLIGHTER_COLORS, HIGHLIGHTER_SIZES, HIGHLIGHTER_DEFAULT) }
}

export interface InkBarOpts {
  canvas: Canvas
  icons: { pen: string; highlighter: string; eraser: string; lasso: string }
  readOnly(): boolean
  load(key: string): unknown
  keep(key: string, v: unknown): void
}

export interface InkBar {
  root: HTMLElement
  /** show or hide it for the tool in hand, and say everything again */
  paint(): void
  /** the brush the Draw button picks: the one last used */
  brush(): Brush
}

export function createInkBar(o: InkBarOpts): InkBar {
  const { canvas } = o
  canvas.ink.settings = readSettings(o.load(KEY))
  let last: Brush = 'pen'
  const root = document.createElement('div')
  root.className = 'd-inkbar'
  root.setAttribute('role', 'toolbar')
  root.setAttribute('aria-orientation', 'vertical')
  root.hidden = true

  const btn = (ico: string, cls = 'd-btn'): HTMLButtonElement => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = cls
    b.innerHTML = ico
    return b
  }
  const named = (b: HTMLElement, text: string): void => { b.title = text; b.setAttribute('aria-label', text) }
  const sep = (): HTMLElement => { const s = document.createElement('span'); s.className = 'd-sep'; return s }

  const paint = (): void => {
    const tool = canvas.tool
    root.hidden = !isInkTool(tool) || o.readOnly()
    root.setAttribute('aria-label', t('Drawing tools'))
    // focus stays on what was pressed when the bar is built again
    const had = root.contains(document.activeElement) ? document.activeElement?.getAttribute('aria-label') : null
    root.replaceChildren()
    if (root.hidden) return
    if (tool.t === 'ink') last = tool.brush
    const tools: Array<[string, string, Parameters<Canvas['setTool']>[0]]> = [
      [o.icons.pen, t('Pen (P)'), { t: 'ink', brush: 'pen' }],
      [o.icons.highlighter, t('Highlighter (M)'), { t: 'ink', brush: 'highlighter' }],
      [o.icons.eraser, t('Eraser (X)'), { t: 'erase' }],
      [o.icons.lasso, t('Lasso select (Shift+V)'), { t: 'lasso' }],
    ]
    for (const [ico, name, tl] of tools) {
      const b = btn(ico)
      named(b, name)
      const on = tl.t === tool.t && (tl.t !== 'ink' || (tool.t === 'ink' && tool.brush === tl.brush))
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
      b.addEventListener('click', () => { canvas.setTool(tl); canvas.root.focus() })
      root.append(b)
    }
    root.append(sep())
    if (tool.t === 'ink') {
      const brush = tool.brush
      const style = canvas.ink.settings[brush]
      const set = (next: Partial<InkStyle>): void => {
        canvas.ink.settings = { ...canvas.ink.settings, [brush]: { ...style, ...next } }
        o.keep(KEY, canvas.ink.settings)
        paint()
      }
      const colours = document.createElement('div')
      colours.className = 'd-inkset'
      colours.setAttribute('role', 'group')
      colours.setAttribute('aria-label', t('Colour'))
      for (const [c, name] of brush === 'pen' ? PEN_COLORS : HIGHLIGHTER_COLORS) {
        const b = btn('', 'd-swatch' + (c === style.stroke ? ' on' : ''))
        // the NAME is the label: colour is never the only way to tell them apart
        named(b, `${t('Colour')}: ${t(name)}`)
        b.setAttribute('aria-pressed', String(c === style.stroke))
        b.style.background = c
        b.addEventListener('click', () => set({ stroke: c }))
        colours.append(b)
      }
      const sizes = document.createElement('div')
      sizes.className = 'd-inkset'
      sizes.setAttribute('role', 'group')
      sizes.setAttribute('aria-label', t('Size'))
      const list = brush === 'pen' ? PEN_SIZES : HIGHLIGHTER_SIZES
      list.forEach(([sw, name], i) => {
        // a dot as wide as the stroke will be, within reason
        const r = 2 + i * 2
        const b = btn(`<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="${r}" fill="currentColor"/></svg>`, 'd-btn d-inksize' + (sw === style.sw ? ' on' : ''))
        named(b, `${t('Size')}: ${t(name)}`)
        b.setAttribute('aria-pressed', String(sw === style.sw))
        b.addEventListener('click', () => set({ sw }))
        sizes.append(b)
      })
      root.append(colours, sep(), sizes)
    } else {
      const hint = document.createElement('p')
      hint.className = 'd-inkhint'
      hint.textContent = tool.t === 'erase' ? t('Drag across strokes to erase them.') : t('Draw around what you want to select.')
      root.append(hint)
    }
    if (had) ([...root.querySelectorAll('[aria-label]')].find((n) => n.getAttribute('aria-label') === had) as HTMLElement | undefined)?.focus()
  }
  paint()
  return { root, paint, brush: () => last }
}
