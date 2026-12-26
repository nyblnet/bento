// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A spreadsheet cell's address, type and text. grid.ts's, on their own so that what
// reads cells without drawing them (charts, the Excel files) does not load the grid.

import { formatRef, parseRef } from './a1.ts'
import { isGeneral, formatTemporalValue, formatValue, shownCode } from './format.ts'
import { isErr } from './formula.ts'
import type { CanvasCell, CanvasSheet, CellOverride, ColumnType } from './model.ts'

/**
 * A cell's address. `A1`, `Z10000` — the key the document is written with.
 *
 * Through `formatRef`, which is the ONLY place an address is minted: it answers
 * `#REF!` for a position that cannot exist rather than spelling something
 * plausible, and a key this file assembled by hand would be a second spelling
 * to keep in step with a1.ts's.
 */
export const canvasKey = (row: number, col: number): string =>
  formatRef({ row, col, absRow: false, absCol: false })

/** The inverse, tolerant of the `$A$1` a hand-edited file may hold. */
export function canvasPos(key: string): { row: number; col: number } | null {
  const r = parseRef(key)
  return r ? { row: r.row, col: r.col } : null
}

/**
 * One past the last row and column any cell occupies — the USED range.
 *
 * From the keys themselves, because a canvas sheet has no row count to read.
 * Keys that are not addresses are skipped rather than guessed at; validate.ts
 * reports them, and a sheet is not made shorter by junk somebody hand-edited in.
 */
export function canvasUsed(sheet: CanvasSheet): { rows: number; cols: number } {
  let rows = 0
  let cols = 0
  for (const k in sheet.cells) {
    const p = canvasPos(k)
    if (!p) continue
    if (p.row + 1 > rows) rows = p.row + 1
    if (p.col + 1 > cols) cols = p.col + 1
  }
  return { rows, cols }
}

/** A cell's type, read from the VALUE. There is no column to ask. */
export const canvasType = (v: unknown): ColumnType =>
  typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : 'text'

/** A cell's displayed text — the cell's own `format`, over the value's type. */
export function canvasShown(cell: CanvasCell | undefined, v: unknown): string {
  if (isErr(v)) return String(v)
  if (v === undefined || v === null || v === '') return ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  // a full Excel code (numfmt.ts): sections, scaling, fractions, [h]:mm, @
  const coded = typeof v === 'number' && isGeneral({ type: 'number', format: cell?.format }) ? null : shownCode(v, cell?.format)
  if (coded) return coded.text
  // a date or time under a date/time pattern (`dd mmm yyyy`, `h:mm AM/PM`)
  const moment = formatTemporalValue(v, cell?.format)
  if (moment !== null) return moment
  return formatValue(v, { type: canvasType(v), format: cell?.format })
}

/** What is left of a cell's own record once its value or formula is replaced: the note, the
 *  look. Never the formula an .xlsx came with, which would go back out over the new value. */
export function withoutContent<T extends object = CellOverride>(had: T | undefined): T | null {
  const { v: _v, f: _f, xlsxF: _x, xlsxArray: _a, xlsxV: _w, hereV: _h, hereF: _g, ...rest } = (had ?? {}) as Record<string, unknown>
  return Object.keys(rest).length ? rest as T : null
}
/** Does a cell's own record say what it holds? */
export const holdsContent = (had: CellOverride | undefined): had is CellOverride =>
  !!had && ('v' in had || had.f !== undefined || had.xlsxF !== undefined)
