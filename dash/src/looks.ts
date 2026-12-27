// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What goes along when a cell is copied, cut or filled: its number format, and how it looks. Excel's rule: the target takes both from
// the source, also when the source is plain. A note is no look: it goes along with a copy and a cut (grid.ts
// `noteMoves`), not with a fill or with a look alone, and one that is there stays where the copied cell has none.

import { APPEARANCE_FIELDS, type CanvasCell, type CellOverride, type Column } from './model.ts'
import { withoutContent } from './canvascell.ts'
import { isGeneral, readPattern } from './format.ts'
import { readTemporal } from './datetime.ts'

/** Appearance, `format` (of a spreadsheet: there it says what the value is), and that a cell is a checkbox. */
export type Dress = Readonly<Record<string, unknown>>
const KEYS = [...APPEARANCE_FIELDS, 'format'] as const

/** How this cell looks; `{}` for a plain one, which is a look too. By name: nothing else of a cell from a file goes along. */
export function dressOf(cell: CanvasCell | CellOverride | undefined | null, format = true): Dress {
  const from = (cell ?? {}) as Record<string, unknown>, out: Record<string, unknown> = {}
  for (const k of KEYS) if (from[k] !== undefined && (format || k !== 'format')) out[k] = from[k]
  if (from.check === true && format) out.check = true
  if (typeof from.link === 'string' && format) out.link = from.link // (Excel copies where it leads, too)
  return out
}

/** The format that shows a value of a dataset's column in a cell of a spreadsheet as the column shows it. */
export function dressOfColumn(col: Pick<Column, 'type' | 'format'> & { kind?: Column['kind'] }, v: unknown, over?: CellOverride): Dress {
  const look = dressOf(over, false)
  const format = ((): string | undefined => {
    if (col.kind === 'rating' || col.kind === 'duration') return undefined
    if (col.type === 'date') { const at = typeof v === 'string' ? readTemporal(v) : null; const time = /:\d\d:(?!00(?![\d.]))\d\d/.test(String(v)) ? 'hh:mm:ss' : 'hh:mm'; return !at ? undefined : at.kind === 'time' ? time : at.kind === 'date' ? 'yyyy-mm-dd' : `yyyy-mm-dd ${time}` }
    if (col.type === 'percent' && !col.format?.includes('%')) { const dp = Math.min(10, (col.format && readPattern(col.format).dp) || 0); return `0${dp ? `.${'0'.repeat(dp)}` : ''}%` }
    if (col.type === 'money' && !col.format) return '#,##0.00'
    return (col.type === 'number' || col.type === 'money' || col.type === 'percent') && !isGeneral(col) ? col.format : undefined
  })()
  return format ? { ...look, format } : look
}

/** The note that goes along with a copied cell, as in Excel. */
export const noteOf = (cell: CanvasCell | CellOverride | undefined | null): { note?: string } => (typeof cell?.note === 'string' && cell.note ? { note: cell.note } : {})

/** What a cell keeps of itself when another's value and look are put in it (its note); `dress` undefined: its look too. */
export function redressed(had: CanvasCell | CellOverride | undefined, dress: Dress | undefined): Record<string, unknown> {
  const rest = { ...withoutContent(had as CellOverride | undefined) } as Record<string, unknown>
  if (!dress) return rest
  for (const k of KEYS) delete rest[k]
  delete rest.link
  return Object.assign(rest, dress)
}

/** Are these two the same, in whatever order they were written? */
export const alike = (a: object | null | undefined, b: object | null | undefined): boolean => { const x = Object.entries(a ?? {}), y = (b ?? {}) as Record<string, unknown>; return x.length === Object.keys(y).length && x.every(([k, v]) => JSON.stringify(v) === JSON.stringify(y[k])) }

/** An emptied cell without its look, after a cut; undefined when there is nothing to take away. */
export function undressed(had: CanvasCell | CellOverride | undefined): Record<string, unknown> | null | undefined {
  if (!had || 'v' in had || had.f !== undefined || had.xlsxF !== undefined) return undefined
  const rest = redressed(had, {})
  delete rest.check
  return Object.keys(rest).length === Object.keys(had).length ? undefined : Object.keys(rest).length ? rest : null
}
