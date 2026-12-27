// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A number or a day in the room that its cell has. One that is cut off reads as another one ("12000.00 …"), so it never is: a number
// without a format is rounded to what fits (format.ts `generalText`), and everything else that does not fit is `####`, as in Excel,
// with the whole of it on hover. Only text is cut. Measured with the cell's own font, digits of one width; once for plain, once for bold.

import { readTemporal } from './datetime.ts'
import { formatTemporalValue, generalText, isGeneral } from './format.ts'
import type { Column } from './model.ts'

let widths: { fonts: string; of: Map<string, Map<string, number>>; n: number } | null = null
/** `bold`, or the face of the cell as a style (fonts.ts `faceCss`) */
export type Face = boolean | string
/** where nothing is laid out yet: a page to be printed, whose letters are this large */
export interface OnPaper { font: string; px: number }
/** How wide it is, character by character: each is measured once, in a cell of the grid (`host`: what the cells hang in, whose size they have). */
export function widthOf(host: HTMLElement | OnPaper, text: string, bold: Face): number {
  const paper = 'px' in host ? `;font-family:${host.font};font-size:${host.px}px;font-variant-numeric:tabular-nums` : ''
  if (paper && (typeof document === 'undefined' || !document.body)) return 0
  const fonts = `${document.fonts?.status ?? ''} ${typeof devicePixelRatio === 'number' ? devicePixelRatio : 1}`
  if (widths?.fonts !== fonts || widths.n > 8_000) widths = { fonts, of: new Map(), n: 0 }
  const face = bold === true ? ';font-weight:600' : bold || '', key = `${paper}${face}`
  let of = widths.of.get(key)
  if (!of) widths.of.set(key, of = new Map())
  let n = 0, all = true
  for (const c of text) { const w = of.get(c); if (w === undefined) { all = false; break } n += w }
  if (all) return n
  const probe = document.createElement('div')
  if (!paper) probe.className = 'dg-cell'
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = `position:absolute;visibility:hidden;width:auto;padding:0;border:0;overflow:visible;white-space:pre;font-kerning:none${face}`
  // (the size of a cell on paper is a part of the size that the paper has)
  const on = paper ? document.createElement('div') : host as HTMLElement
  if (paper) { on.style.cssText = `position:absolute;visibility:hidden${paper}`; document.body.appendChild(on) }
  on.appendChild(probe)
  for (const c of new Set(text)) if (!of.has(c)) { probe.textContent = c.repeat(20); of.set(c, probe.getBoundingClientRect().width / 20); widths.n++ }
  if (paper) on.remove(); else probe.remove()
  n = 0
  for (const c of text) n += of.get(c) ?? 0
  // (nothing is laid out: a hidden page)
  if (!(n > 0)) widths = null
  return n
}

/**
 * What a cell of `px` shows for `v`, whose text is `text`; `whole` when that is not all of it. `px`: its borders and padding (17)
 * included. A number that only just does not fit has the padding too (`css`): a column that Excel has fitted is narrow, and the font
 * here can be a wider one. When in doubt the number is shown.
 */
export function inRoom(host: HTMLElement | OnPaper, v: unknown, col: Pick<Column, 'type' | 'format'> & { kind?: Column['kind'] }, text: string, px: number, bold: Face, mayTighten = true): { text: string; whole?: string; css?: string } {
  const room = px - 17
  // (short enough whatever the font: most of them, and nothing to measure)
  const z = typeof bold === 'string' ? Number(/font-size:([\d.]+)em/.exec(bold)?.[1] ?? 1) : 1
  if (!text || text.length * (typeof v === 'number' ? 10 : 14) * z <= room) return { text }
  const day = typeof v === 'string' && (col.type === 'date' ? readTemporal(v) !== null : formatTemporalValue(v, col.format) !== null)
  if (!day && (typeof v !== 'number' || !Number.isFinite(v) || col.kind === 'rating')) return { text }
  const most = mayTighten ? px - 3 : room, w = widthOf(host, text, bold)
  // (what fits by a hair may be a hair wider when it is drawn, and an ellipsis would take a digit for that. No kerning, as it was measured: Arial sets two ones closer together)
  const css = (x: number): { css?: string } => (x > room ? { css: ';padding:0 1px;text-overflow:clip;font-kerning:none' } : x > room - 2 ? { css: ';text-overflow:clip;font-kerning:none' } : {})
  if (w <= most) return { text, ...css(w) }
  if (typeof v === 'number' && isGeneral(col) && !(Number.isInteger(v) && Math.abs(v) < 1e15)) {
    // (so many digits less, and it fits: the first try, unless it becomes a power)
    for (let n = Math.min(11, text.length - Math.ceil((w - most) / widthOf(host, '0', bold))); n > 0; n--) { const s = generalText(v, n); if (s === '####') continue; const is = widthOf(host, s, bold); if (is <= most) return { text: s, whole: text, ...css(is) } }
  }
  return { text: '#'.repeat(Math.max(1, Math.min(4, Math.floor(most / (widthOf(host, '#', bold) || 1))))), whole: text, ...(mayTighten ? css(room + 1) : {}) }
}
/** the whole of it, for whoever points at the cell or has it read out; `why`: what the cell says already */
export const wholeAttr = (esc: (s: string) => string, whole: string | undefined, why?: string): string => (whole === undefined ? (why ? ` title="${esc(why)}"` : '') : ` title="${esc(why ? `${whole}\n${why}` : whole)}" aria-label="${esc(whole)}"`)
