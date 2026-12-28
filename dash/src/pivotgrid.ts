// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PIVOT'S PRESENT VALUES AS THE CELLS OF A SPREADSHEET, for a file that cannot carry the pivot itself (xlsx.ts).
//
// The cells say what the page shows, in the same rows and columns: the headings, the labels where they are not a repetition, "(blank)",
// the totals. What is a number, a day or a time there is one here, with a format that shows it alike. Anything whose format cannot say
// it the same way is the text that the page shows, and no other number.

import { colToLetters, SHEET_COLS, SHEET_ROWS } from './a1.ts'
import { canvasShown } from './canvascell.ts'
import { isTemporalPattern } from './datetime.ts'
import { isBlank } from './filter.ts'
import { isGeneral, readPattern } from './format.ts'
import type { CanvasCell, CanvasSheet, Column, DashDoc, TableSheet } from './model.ts'
import { dayLike, formatAgg, label, pivotWords, readPivotSpec, runPivot, showAsMode, timeLike, totalCaption, type PivotCell, type PivotResult, type PivotValue, type PivotViewOpts } from './pivot.ts'
import { cellSource, lostName, pivotCells } from './pivotcells.ts'
import { t } from './i18n.ts'

export interface PivotAsCells { cells: Record<string, CanvasCell>; head: number; side: number; widths: Record<string, number>; rows: number; cols: number }

const isPlain = (f: string): boolean => /^general$/i.test(f.trim())
/** (without a format Excel says 4.00638E+12 of a number with more than 11 figures) */
const whole = (v: number, said: string): CanvasCell => (Number.isInteger(v) && Math.abs(v) >= 1e11 && said.replace(/\D/g, '') === String(Math.abs(v)) ? { v, format: '0' } : { v })
const DAY = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/, TIME = /^\d{2}:\d{2}(:\d{2})?$/
/** `raw`, shown as `said`: itself where it can be, with the format that shows it so */
function labelCell(raw: unknown, said: string, c: Column | undefined, asCells: boolean, grouped: boolean): CanvasCell {
  const text: CanvasCell = { v: said }
  if (isBlank(raw) || grouped) return typeof raw === 'number' && String(raw) === said ? { v: raw } : text
  if (typeof raw === 'boolean') return { v: raw }
  const fits = (x: CanvasCell): CanvasCell => (canvasShown(x, x.v) === said ? x : text)
  if (typeof raw === 'number') return !Number.isFinite(raw) ? text : asCells && c?.format && !isPlain(c.format) ? (raw < 0 && isTemporalPattern(c.format) ? text : fits({ v: raw, format: c.format })) : whole(raw, said)
  if (typeof raw !== 'string') return text
  // (before 1900: Excel has no number for it)
  if (asCells) return isTemporalPattern(c?.format) && !/^(0|1[0-8])\d\d/.test(raw.replace(/^\d{1,2}:.*/, '')) ? fits({ v: raw, format: c!.format }) : text
  if (c?.type !== 'date') return text
  const d = DAY.exec(raw), h = TIME.exec(raw)
  return d ? { v: raw, format: `yyyy-mm-dd${d[1] ? ' hh:mm' : ''}${d[2] ? ':ss' : ''}` } : h ? { v: raw, format: `hh:mm${h[1] ? ':ss' : ''}` } : text
}

/** A number of the pivot, with a format that shows it as the page does (`formatAgg`). */
function valueCell(cell: PivotCell, value: PivotValue, c: Column | undefined, asCells: boolean): CanvasCell | null {
  if (cell.err) return { v: cell.err }
  if (cell.v === null) return null
  const v = cell.v, mode = showAsMode(value), page = (): string => formatAgg(v, value.fn, c, cell, value.showAs, asCells), said = (): CanvasCell => ({ v: page() }), bare = (): CanvasCell => whole(v, page())
  if (mode === 'pctGrand' || mode === 'pctCol' || mode === 'pctRow' || mode === 'pctParentRow' || mode === 'pctDiffPrev') return { v, format: '#,##0.00%' }
  if (mode === 'rankDesc' || value.fn === 'count' || value.fn === 'countDistinct') return { v, format: '#,##0' }
  if (asCells && c?.format) {
    const hours = timeLike(v, value.fn, c.format)
    // (Excel shows no time before 0)
    if (hours) return v < 0 ? said() : { v, format: hours }
    if (dayLike(c.format)) return value.fn === 'sum' || mode ? bare() : v < 0 ? said() : { v, format: c.format }
  }
  if (c?.kind === 'duration') return v < 0 ? said() : { v: Math.round(v) / 86_400, format: '[h]:mm:ss' }
  if (!c || !['number', 'money', 'percent'].includes(c.type)) return value.fn === 'avg' && (!c || c.type === 'bool') ? { v, format: '0.00' } : bare()
  if (c.type === 'percent' && !c.format?.includes('%')) { const p = readPattern(c.format); return { v, format: `${p.group ? '#,##0' : '0'}${p.dp ? `.${'0'.repeat(Math.min(30, p.dp))}` : ''}%` } }
  if (isGeneral(c)) return value.fn === 'avg' ? { v, format: '0.00' } : bare()
  // (a format of days on a column of numbers, which the page does not follow; and hours before 0, which Excel does not show)
  if (isTemporalPattern(c.format)) { const x = { v, format: c.format }; return canvasShown(x, v) !== page() ? bare() : v < 0 ? said() : x }
  return { v, format: c.format ?? (c.type === 'money' ? '#,##0.00' : undefined) }
}

/** The table that `mountPivot` draws, all of its rows. */
export function pivotAsCells(res: PivotResult, opts: Pick<PivotViewOpts, 'sheet' | 'asCells' | 'formats'>): PivotAsCells {
  const w = pivotWords(res, opts.sheet, !!opts.asCells), asCells = !!opts.asCells, side = Math.max(1, res.rowFields.length), head = Math.max(1, res.header.length)
  const cells: Record<string, CanvasCell> = {}, widths: number[] = []
  const put = (r: number, c: number, x: CanvasCell | null, strong = false): void => {
    if (!x || r >= SHEET_ROWS || c >= SHEET_COLS) return
    cells[`${colToLetters(c)}${r + 1}`] = strong ? { ...x, bold: true } : x
    widths[c] = Math.max(widths[c] ?? 0, canvasShown(x, x.v).length)
  }
  // Each field of the rows has its own column here, and so its own heading above it.
  w.captions.forEach((x, i) => put(head - 1, i, { v: x }, true))
  res.header.forEach((line, i) => {
    let at = 0
    for (const h of line) {
      const c = res.columns[at], id = w.colLevels[i]
      const plain = h.total || i >= w.colLevels.length || !c || i >= c.path.length
      put(i, side + at, plain ? { v: h.total ? String(h.label) : label(h.label) } : labelCell(c.path[i], label(h.label), w.colOf(id), asCells, w.grouped(id)), true)
      at += h.span
    }
  })
  res.rows.forEach((row, ri) => {
    const r = head + ri, strong = row.kind !== 'leaf', prev = ri ? res.rows[ri - 1] : null
    if (row.kind === 'grand') put(r, 0, { v: t('Grand total') }, true)
    else if (strong) put(r, 0, { v: totalCaption(row.path, w.sayRow) }, true)
    else for (let l = 0; l < side; l++) if (!w.repeats(prev, row, l)) put(r, l, labelCell(row.path[l], w.sayRow(row.path[l], l), w.colOf(w.rowLevels[l] ?? ''), asCells, w.grouped(w.rowLevels[l] ?? '')))
    row.cells.forEach((cell, ci) => {
      const v = res.columns[ci].value, c = w.colOf(v.col)
      put(r, side + ci, valueCell(cell, v, c && opts.formats?.has(v.col) ? { ...c, format: opts.formats.get(v.col) } : c, asCells), strong || res.columns[ci].kind !== 'leaf')
    })
  })
  return { cells, head, side, rows: head + res.rows.length, cols: side + res.columns.length, widths: Object.fromEntries(widths.flatMap((n, c) => (n ? [[colToLetters(c), Math.min(360, Math.max(64, 14 + n * 8))]] : []))) }
}

/** What is said of the pivots of a workbook that goes into another kind of file. */
export interface PivotsOut { doc: DashDoc; plain: string[]; none: string[]; large: Array<{ name: string; rows: number; cols: number }> }
/**
 * The workbook with a spreadsheet in place of each pivot. `none`: those of which there is nothing to show, as the page says too; they stay
 * what they are. `results`: what the formulas of a spreadsheet come to; `computed`: the calculated columns of a dataset.
 */
export function pivotsAsSheets(doc: DashDoc, results: (sheet: string) => ReadonlyMap<string, unknown> | undefined, computed: (s: TableSheet) => Map<string, unknown[]> | undefined, lying: (sheet: string) => Parameters<typeof cellSource>[3]): PivotsOut {
  const out: PivotsOut = { doc, plain: [], none: [], large: [] }
  if (!doc.sheets.some((s) => s.kind === 'pivot')) return out
  const sheets = doc.sheets.map((s) => {
    if (s.kind !== 'pivot') return s
    const spec = readPivotSpec(s), of = spec && doc.sheets.find((x) => x.id === spec.from), cells = spec && pivotCells(spec)
    const read = cells && of?.kind === 'canvas' ? cellSource(of as CanvasSheet, cells, results(of.id) as never, lying(of.id)) : null
    const src = cells ? read?.sheet : of?.kind === 'table' ? of as TableSheet : undefined
    const res = spec && src ? runPivot(src, spec, { computed: cells ? undefined : computed(src), asCells: !!cells, ...(cells ? { nameOf: lostName(spec) } : {}) }) : null
    if (!res?.values.length) { out.none.push(s.name); return s }
    const p = pivotAsCells(res, { sheet: src!, ...(read ? { asCells: true, formats: read.formats } : {}) })
    if (p.rows > SHEET_ROWS || p.cols > SHEET_COLS) out.large.push({ name: s.name, rows: Math.max(0, p.rows - SHEET_ROWS), cols: Math.max(0, p.cols - SHEET_COLS) })
    out.plain.push(s.name)
    const { excelState, tabColor, hidden } = s as { excelState?: unknown; tabColor?: unknown; hidden?: unknown }
    return { id: s.id, name: s.name, kind: 'canvas', cells: p.cells, cols: p.widths, frozen: { rows: p.head, cols: p.side }, ...(excelState ? { excelState } : {}), ...(tabColor ? { tabColor } : {}), ...(hidden ? { hidden } : {}) } as unknown as CanvasSheet
  })
  out.doc = { ...doc, sheets } as DashDoc
  return out
}
