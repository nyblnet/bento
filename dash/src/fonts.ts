// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The face, the size and the height of a cell's text.
//
// THE NAME OF A FONT IS SOMEBODY ELSE'S TEXT. It reaches the page only when it is made of letters, digits, spaces, dots and dashes,
// and then in quotes; any other name is kept for Excel and not drawn. Nothing is fetched for it: a font that this computer lacks is
// shown as the nearest one that it has, and the name stays what it is.
//
// SIZES are Excel's points. 11 is its usual one and is this grid's usual size, so everything else is drawn in proportion to that.

import { canvasPos } from './canvascell.ts'
import type { Appearance } from './cellfmt.ts'
import { mergeAt, mergesOf } from './merge.ts'
import type { CanvasSheet } from './model.ts'

export const USUAL = 11
export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72] as const
export const FONTS = ['Arial', 'Calibri', 'Cambria', 'Consolas', 'Courier New', 'Georgia', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'] as const
export const VALIGNS = ['top', 'middle', 'bottom'] as const

/** The name as it may be kept; null for what is none. */
export const fontName = (v: unknown): string | null => { const s = typeof v === 'string' ? v.trim() : ''; return s && s.length <= 64 && !/[\u0000-\u001f\u007f]/.test(s) ? s : null }
/** …and as it may be drawn. */
const drawable = (v: unknown): string | null => { const s = fontName(v); return s && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u.test(s) ? s : null }
/** 1 to 409 points, in halves, as in Excel; null for anything else. */
export const fontSize = (v: unknown): number | null => (typeof v === 'number' && v >= 1 && v <= 409 ? Math.round(v * 2) / 2 : null)

/** Made to the same widths, for a computer that has one and not the other. */
const TWINS = new Map([['calibri', 'Carlito'], ['cambria', 'Caladea'], ['arial', 'Liberation Sans'], ['times new roman', 'Liberation Serif'], ['courier new', 'Liberation Mono']])
const kindOf = (s: string): string => (/mono|consolas|courier|console|menlo|typewriter/i.test(s) ? 'monospace' : /times|georgia|cambria|garamond|palatino|bookman|book antiqua|century|constantia|baskerville|didot|(?<!sans )serif/i.test(s) ? 'serif' : 'sans-serif')

/** What the font, the size and the weight are, as a style: also what a text is measured by. `most`: no larger than this many points. */
export function faceCss(cell: Pick<Appearance, 'font' | 'size' | 'bold'> | undefined | null, most = 409): string {
  if (!cell) return ''
  const name = drawable(cell.font), size = fontSize(cell.size), twin = name && TWINS.get(name.toLowerCase())
  return (name ? `;font-family:'${name}'${twin ? `,'${twin}'` : ''},${kindOf(name)}` : '') + (size !== null && size !== USUAL ? `;font-size:${Math.round((Math.min(size, most) / USUAL) * 1000) / 1000}em` : '') + (cell.bold ? ';font-weight:600' : '')
}
export const sizeRatio = (cell: Pick<Appearance, 'size'> | undefined | null): number => (fontSize(cell?.size) ?? USUAL) / USUAL

/**
 * Where the text stands in a cell `h` high, whose row is usually `usual`. One line is in the middle of a taller row and several lines
 * begin at its top, unless the cell says otherwise. (`align-content`: a browser that does not know it shows them at the top.)
 */
export function lineCss(cell: Appearance | undefined | null, h: number, usual: number): string {
  const at = (VALIGNS as readonly unknown[]).includes(cell?.valign) ? cell!.valign : undefined
  if (cell?.wrap) return `;line-height:1.35;align-self:start;padding-top:3px${at === 'middle' ? ';align-content:center;padding-bottom:3px' : at === 'bottom' ? ';align-content:end;padding-bottom:3px' : ''}`
  // (in a row with no room to spare it is in the middle anyway)
  if (at && at !== 'middle' && h > usual * sizeRatio(cell) + 1) return `;line-height:1.35;align-content:${at === 'top' ? 'start' : 'end'};padding-top:2px;padding-bottom:2px`
  return h === usual ? '' : `;line-height:${h - 1}px`
}

/** How high a row has to be for `lines` lines of it; 0 when as high as any is enough. */
export const heightFor = (cell: Pick<Appearance, 'size'> | undefined | null, lines: number): number => { const z = sizeRatio(cell); return Math.min(800, lines > 1 ? Math.ceil(lines * LINE_PX * z) + 9 : z > 1 ? Math.ceil(ROW_PX * z) : 0) }
/** a row of the grid as high as it usually is, and a line of a text of several */
export const ROW_PX = 20, LINE_PX = 18

/**
 * The rows that are higher than usual because of what is in them: larger letters, or a text of several lines. NOT STORED, as Excel's own
 * `ht` without `customHeight` is not a decision of anybody: it follows from the cells, so it is right after a sort, a row put in above,
 * somebody else's edit and the next opening. A height in `rows` was set by hand, and stays what it is. By 0-based row.
 */
export function fitted(sheet: Pick<CanvasSheet, 'cells' | 'rows'>): Map<number, number> {
  const out = new Map<number, number>(), ms = mergesOf(sheet as CanvasSheet)
  for (const k in sheet.cells) {
    const c = sheet.cells[k]
    if (!c || (c.size === undefined && c.wrap !== true)) continue
    const h = heightFor(c, c.wrap === true && typeof c.v === 'string' ? c.v.split('\n').length : 1), at = h ? canvasPos(k) : null
    if (!at || h <= (out.get(at.row) ?? ROW_PX) || sheet.rows?.[String(at.row + 1)]) continue
    // (no height of one row is a cell's that is merged over several; one merged over columns has more room for its lines than it is
    // known here, as in Excel, so only its letters count)
    const m = ms.length ? mergeAt(ms, at.row, at.col) : null, own = !m ? h : m.r0 === m.r1 && m.c0 === at.col ? heightFor(c, 1) : 0
    if (own > (out.get(at.row) ?? ROW_PX)) out.set(at.row, own)
  }
  return out
}
/** The heights of a sheet, those that follow from its cells too, as `rows` has them. */
export const heightsOf = (sheet: Pick<CanvasSheet, 'cells' | 'rows'>): { rows: Record<string, number> } => ({ rows: { ...Object.fromEntries([...fitted(sheet)].map(([r, h]) => [String(r + 1), h])), ...sheet.rows } })

/** The fonts that the cells of this workbook name, beside the usual ones. */
export function fontsIn(sheets: ReadonlyArray<{ cells?: Record<string, { font?: unknown } | null> }>): string[] {
  const seen = new Map<string, string>(FONTS.map((f) => [f.toLowerCase(), f]))
  let left = 200_000
  for (const s of sheets) for (const k in s.cells ?? {}) { if (!left--) break; const f = fontName(s.cells![k]?.font); if (f && !seen.has(f.toLowerCase()) && seen.size < 60) seen.set(f.toLowerCase(), f) }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}
