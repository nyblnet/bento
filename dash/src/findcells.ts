// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and Replace on a SPREADSHEET: its own cells, what a formula fills, and the tables that lie
// on it. (find.ts has the bar, and what is the same for a dataset.) Pure, and in pieces: whoever
// walks a large sheet can stop between two of them. scripts/test-dash-findcells.ts.
//
//  - "Values" looks at what a cell shows and at what stands in the formula bar for it (`50%`,
//    not 0.5). "Formulas" looks at the formula, or else at what stands in the bar.
//  - What nobody can see is not a match: hidden rows and columns, filtered rows, cells under a
//    merge or under a table. It is counted, and the bar says so.
//  - Replace writes what somebody would have typed: a number stays a number and a day a day. A
//    text that only looks like a number (`'007`) stays a text. It never writes a result, a
//    protected cell, or what a rule of the cell refuses.

import { parseRef } from './a1.ts'
import { canvasPos, canvasShown } from './canvascell.ts'
import { cellKey, type CellRecalc } from './cellformula.ts'
import { enteredForm } from './cellprops.ts'
import { isCheckCell } from './checkcell.ts'
import { canvasRuleAt, canvasRules, violationOf } from './datavalid.ts'
import { averaged, formatValue } from './format.ts'
import { isErr, type Vec } from './formula.ts'
import { matchText, replaceIn, walkTarget, buildTarget, type FindQuery, type Hit, type Walk } from './find.ts'
import { mergeAt, mergesOf } from './merge.ts'
import type { CanvasCell, CanvasSheet, DashDoc, TableSheet } from './model.ts'
import { outlineOf, runAt } from './outline.ts'
import { placedHit, placedList, placedReader } from './placedgrid.ts'
import { hiddenRows } from './sheetfilter.ts'

/** a piece: so many cells between two moments at which the walk can stop */
export const PIECE = 500

/** What stands in the formula bar, without the apostrophe that says "a text": and was there one? */
export function inBar(cell: CanvasCell | undefined): { text: string; kept: boolean } {
  const text = enteredForm(cell)
  return typeof cell?.v === 'string' && text !== cell.v && text === `'${cell.v}` ? { text: cell.v, kept: true } : { text, kept: false }
}

/** An Excel formula that dash keeps with Excel's value: that value is a result, and no text of anybody's. */
const excels = (cell: CanvasCell | undefined): boolean => (cell as { xlsxF?: unknown } | undefined)?.xlsxF !== undefined

/** Every match on a spreadsheet, row by row, into `w`. `columnsOf`: the columns of a table as the page shows them. */
export function* walkCells(
  doc: DashDoc, sheet: CanvasSheet, q: FindQuery, calc: CellRecalc | undefined, columnsOf: (t: TableSheet) => Map<string, Vec>, w: Walk,
): Generator<void, void> {
  if (q.query === '') return
  const formulas = q.look === 'formulas'
  const placed = placedList(doc, sheet.id), merges = mergesOf(sheet), rows = hiddenRows(sheet), cols = outlineOf(sheet, 'cols').hidden
  const at = { sheetId: sheet.id, sheetName: sheet.name }
  const hits: Hit[] = []
  const seen = (row: number, col: number, table = false): boolean => {
    if (runAt(rows, row) || runAt(cols, col) || (!table && placed.length && placedHit(placed, row, col))) return false
    const m = merges.length ? mergeAt(merges, row, col) : null
    return !m || (m.r0 === row && m.c0 === col)
  }
  const put = (h: Hit, table = false): void => { if (seen(h.row, h.col, table)) hits.push(h); else w.hidden++ }
  let n = 0
  // --- its own cells
  for (const key in sheet.cells) {
    if (++n % PIECE === 0) yield
    const cell = sheet.cells[key], f = typeof cell?.f === 'string' ? cell.f : undefined
    if (!cell || (f === undefined && (cell.v === undefined || cell.v === null || cell.v === ''))) continue
    let pos: { row: number; col: number } | null = null
    let v: unknown = cell.v
    if (f !== undefined) { pos = canvasPos(key); if (!pos) continue; v = calc?.values.get(cellKey(pos.row, pos.col)) ?? null }
    let text: string, locked: Hit['locked']
    if (formulas) {
      text = f ?? inBar(cell).text
      if (!matchText(text, q)) continue
      if (excels(cell)) locked = 'formula'
    } else {
      // (most cells are a text without a format, which shows as it is)
      text = typeof v === 'string' && cell.format === undefined ? v : canvasShown(cell, v)
      const shown = matchText(text, q), plain = f === undefined && (text === cell.v || (cell.format === undefined && Number.isSafeInteger(v)))
      const bar = f !== undefined ? false : plain ? shown : matchText(inBar(cell).text, q)
      if (!shown && !bar) continue
      if (f !== undefined || excels(cell)) locked = 'formula'
      else if (!bar) locked = 'display-only'
    }
    pos ??= canvasPos(key)
    if (pos) put({ ...at, row: pos.row, col: pos.col, colId: '', canonRow: pos.row, rid: -1, text, cell: key, ...(locked ? { locked } : {}) })
  }
  // --- what a formula fills beside its own cell
  if (!formulas && calc) for (const k of calc.spills.keys()) {
    if (++n % PIECE === 0) yield
    const [col, row] = k.split(',').map(Number), claim = calc.spills.get(k)!
    if (claim.anchor === k) continue
    const v = calc.values.get(k), text = canvasShown(undefined, v)
    if (matchText(text, q)) put({ ...at, row, col, colId: '', canonRow: row, rid: -1, text, cell: k, locked: 'formula' })
  }
  // --- the tables on it: their headings, their rows, their totals
  const read = placed.length ? placedReader(placed, doc.modified, columnsOf) : null
  for (const j of placed) {
    const { r0, c0, r1 } = j.rect
    j.table.columns.forEach((c, i) => {
      if (matchText(c.name, q)) put({ ...at, row: r0, col: c0 + i, colId: c.id, canonRow: -1, rid: -1, text: c.name, table: j.table.id, part: 'header' }, true)
    })
    const own: Walk = { hits: [], hidden: 0 }
    for (const _ of walkTarget(buildTarget(doc, j.table, null, columnsOf(j.table), true), q, own)) yield
    for (const h of own.hits) put({ ...h, ...at, row: r0 + 1 + h.canonRow, col: c0 + h.col, table: j.table.id }, true)
    const last = r1 - r0 > j.table.rids.reduce((a, [, c]) => a + c, 0)
    if (last && !formulas && read) j.table.columns.forEach((c, i) => {
      const v = read(r1, c0 + i)
      if (v === null || v === undefined || v === '') return
      const text = isErr(v) ? String(v) : formatValue(v, averaged(c, j.table.totals?.[c.id]))
      if (matchText(text, q)) put({ ...at, row: r1, col: c0 + i, colId: c.id, canonRow: -1, rid: -1, text, table: j.table.id, locked: 'formula' }, true)
    })
  }
  yield
  hits.sort((a, b) => a.row - b.row || a.col - b.col)
  for (const h of hits) w.hits.push(h)
}

/** Read a text as if it were typed into this cell. */
export type ReadCell = (sheet: CanvasSheet, had: CanvasCell | undefined, text: string) => CanvasCell | null

/** What a cell of a spreadsheet is after the replacement; `same`: the text is as before; `shown`: only what is shown would be another;
 *  `refused`: it would not be taken there. */
export function replacedCell(
  sheet: CanvasSheet, h: Hit, q: FindQuery, repl: string, read: ReadCell, wrong: (formula: string) => boolean,
): { cell: CanvasCell | null } | 'same' | 'shown' | 'refused' {
  const had = sheet.cells[h.cell!], bar = typeof had?.f === 'string' ? { text: had.f, kept: false } : inBar(had)
  const next = replaceIn(bar.text, q.query, repl, q.caseSensitive === true, q.wholeCell === true)
  if (!had || next === bar.text) return 'same'
  const cell = read(sheet, had, bar.kept && next.trim() !== '' ? `'${next}` : next)
  if (cell && cell.f === had.f && cell.v === had.v && cell.format === had.format) return 'shown'
  if (typeof cell?.f === 'string') return wrong(cell.f) ? 'refused' : { cell }
  if (isCheckCell(had) && typeof cell?.v !== 'boolean') return 'refused'
  const at = parseRef(h.cell!), rule = at ? canvasRuleAt(canvasRules(sheet), at.row, at.col) : null
  if (rule?.on === 'reject' && violationOf(rule, cell?.v ?? '') !== null) return 'refused'
  return { cell }
}
