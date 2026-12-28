// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Format as table (⌘T, Insert ▸ Table over data) and Convert to range, as
// gestures.
//
// Every decision is in tableize.ts and rigged with no DOM
// (scripts/test-dash-tableize.ts): which cells become the table, how each
// column is typed, what happens to formulas, where a Convert puts the cells
// back. What lives here is what a pure function must not do — ASK (Excel's
// "My table has headers", and "convert the table to a normal range?"),
// COMMIT (the returned patches as ONE `store.commit`, so one ⌘Z undoes the
// whole conversion in either direction), and SAY (why it was refused, in the
// reader's language).

import { seenColumns } from './seencolumns.ts'
import { pivotsToCells, pivotsToTable } from './pivotcells.ts'
import { placedOn, tableRows } from './placement.ts'
import { filterOf, planFilterOff } from './sheetfilter.ts'
import type { CanvasSheet, DashDoc, TableSheet } from './model.ts'
import type { Store } from './store.ts'
import type { Grid } from './grid.ts'
import { t } from './i18n.ts'
import { openDialog } from './dialog.ts'
import { parseRange, parseRef } from './a1.ts'
import { mintSheetId } from './tabs.ts'
import { calculated } from './calc.ts'
import { currentRegion, describeBox, detectHeader, trimBox, type CanvasView, type CellBox, type PromoteFinding } from './promote.ts'
import { newTableName, placedHit, placedList } from './placedgrid.ts'
import { convertToRange, formatAsTable, type TableizeRefusal } from './tableize.ts'
import { insertTableFromSelection, problemText } from './placedui.ts'

export interface TableizeHost {
  store: Store
  grid: Grid
  /** one sentence: a refusal */
  say: (msg: string) => void
  /** what the conversion noticed (types guessed, formulas kept as values…) */
  report: (findings: PromoteFinding[]) => void
}

/** Why Format as table was refused, in words. */
export function refusalText(code: TableizeRefusal, cells: string[] = []): string {
  switch (code) {
    // Excel's own sentence, cut to the one case a dash grid can hold.
    case 'overlap': return t('A table can’t overlap another table.')
    case 'no-room': return t('This range has no header row, and the row above it is not empty. Add a row of column names, or make room above the range.')
    case 'header-only': return t('A table needs a row of data under its header. Untick “My table has headers” to use this row as data.')
    case 'formulas': return t('These formulas can’t stay formulas in a table: {cells}. A table’s formula belongs to its whole column and reads only its own row.', { cells: cells.join(', ') || '…' })
    case 'not-grid': return problemText('no-host')
    default: return problemText('bad-anchor')
  }
}

/** The grid's cells with what its formulas compute, as promote.ts reads them. */
function viewOf(doc: DashDoc, cv: CanvasSheet): CanvasView {
  const live = Object.values(cv.cells).some((c) => typeof c?.f === 'string')
  return { cells: cv.cells, computed: live ? calculated(doc).get(cv.id)?.values : new Map() }
}

/**
 * The range Format as table takes: a dragged range as dragged; a single cell
 * asks for the block it stands in (Excel's current region), as Excel does.
 */
export function tableBox(doc: DashDoc, cv: CanvasSheet, b: CellBox): CellBox | null {
  const v = viewOf(doc, cv)
  const box = b.top === b.bottom && b.left === b.right ? currentRegion(v, { row: b.top, col: b.left }) : b
  return trimBox(v, box) ? box : null
}

/**
 * Commit Format as table over `box`. Never asks: formulas that would become
 * values refuse with code 'formulas' (and the cells) unless `freeze` says the
 * reader already agreed.
 */
export function commitFormatAsTable(store: Store, gridId: string, box: CellBox, header: boolean | 'auto', freeze = false):
  { ok: true; id: string; name: string; findings: PromoteFinding[] } | { ok: false; code: TableizeRefusal | 'read-only'; message: string; cells?: string[] } {
  if (store.readOnly) return { ok: false, code: 'read-only', message: t('This workbook is open read-only.') }
  const doc = store.doc
  const name = newTableName(doc)
  const r = formatAsTable(doc, gridId, box, { sheetId: mintSheetId(doc), name, header, freeze })
  if (!r.ok) return { ok: false, code: r.code, message: r.message, ...(r.cells ? { cells: r.cells } : {}) }
  // ONE commit: the new table and the cells it consumed are one undo step.
  // (a filter on those cells has nothing left to filter: the table has its own)
  const cv = doc.sheets.find((s): s is CanvasSheet => s.id === gridId && s.kind === 'canvas'), f = cv && filterOf(cv), off = f && f.r0 <= box.bottom && f.r1 >= box.top && f.c0 <= box.right && f.c1 >= box.left ? planFilterOff(cv) : null
  // …and a pivot that was made from these cells is made from the table
  const made = r.patches.find((p) => p.op === 'setSheet' && p.id === r.id), at = r.placed, table = made && 'sheet' in made ? made.sheet as TableSheet : undefined
  const pivots = table ? pivotsToTable(doc, gridId, { top: at.r, left: at.c, right: at.c + table.columns.length - 1, bottom: box.bottom }, table, doc.sheets.some((s) => s.kind === 'pivot') ? calculated(doc).get(gridId)?.values : undefined) : []
  store.commit([...r.patches, ...(off ? [off] : []), ...pivots])
  const names = pivots.map((p) => doc.sheets.find((x) => x.id === (p as { sheet: string }).sheet)?.name ?? '').join(', ')
  return { ok: true, id: r.id, name, findings: pivots.length ? [...r.findings, { severity: 'note', code: 'pivot-from-table', message: t('Made from the whole table now, where a text that reads as a number counts as one, and times and days are in no total: {names}.', { names }) }] : r.findings }
}

/**
 * Insert ▸ Table and ⌘T. Over a block of two or more rows: Format as table,
 * with Excel's header question. Over empty cells or a single row: a new empty
 * table (placedui.ts), as Excel makes one from an empty range.
 */
export function formatOrInsertTable(host: TableizeHost): void {
  const { store, grid, say } = host
  if (store.readOnly) return
  const cv = grid.canvas
  if (!cv) { say(problemText('no-host')); return }
  const b = grid.sel.bounds()
  const doc = store.doc
  // Inside a table already: Excel refuses with the overlap sentence.
  if (placedHit(placedList(doc, cv.id), b.top, b.left)) { say(refusalText('overlap')); return }
  const box = tableBox(doc, cv, b)
  const v = viewOf(doc, cv)
  const used = box && trimBox(v, box)
  // Nothing to make a table OF — empty cells, or one row, which has no data
  // under a header — places a new empty table instead (placedui.ts), which
  // asks before hiding a filled cell, as it always has.
  if (!box || !used || used.bottom === used.top) { insertTableFromSelection(store, grid, say); return }
  let header = detectHeader(v, used).header
  const d = openDialog(t('Create table'))
  const go = (freeze = false) => {
    d.close()
    const r = commitFormatAsTable(store, cv.id, box, header, freeze)
    if (!r.ok && r.code === 'formulas' && r.cells) { askFreeze(r.cells); return }
    if (!r.ok) { if (r.code !== 'read-only') say(refusalText(r.code)); return }
    if (r.findings.length) host.report(r.findings)
    grid.focusGrid()
  }
  // Formulas a table cannot keep live: never frozen without asking.
  const askFreeze = (cells: string[]) => {
    const q = openDialog(t('Create table'))
    const keep = q.button(t('Keep values'), () => { q.close(); go(true) })
    const list = cells.slice(0, 6).join(', ') + (cells.length > 6 ? ', …' : '')
    q.card.append(
      q.h(t('Create table')),
      q.note(t('These formulas can’t stay formulas in a table: {cells}. A table’s formula belongs to its whole column and reads only its own row.', { cells: list })),
      q.note(t('Keep the values they compute now instead? Undo brings the formulas back; Convert to range does not.')),
      q.actions(q.button(t('Cancel'), () => { q.close(); grid.focusGrid() }), keep),
    )
    q.mount()
    keep.focus()
  }
  const ok = d.button(t('Create table'), () => go())
  d.card.append(
    d.h(t('Create table')),
    d.row(t('Where is the data for your table?'), d.value(describeBox(used))),
    d.check(t('My table has headers'), header, (on) => { header = on }),
    d.actions(d.button(t('Cancel'), () => d.close()), ok),
  )
  d.mount()
  ok.focus()
}

/** Commit Convert to range for table `ref` (its id or name). Never asks. */
export function commitConvertToRange(store: Store, ref: string):
  { ok: true; findings: PromoteFinding[] } | { ok: false; message: string } {
  if (store.readOnly) return { ok: false, message: t('This workbook is open read-only.') }
  const doc = store.doc
  const lower = ref.toLowerCase()
  const s = doc.sheets.find((x) => x.id === ref) ?? doc.sheets.find((x) => x.name.toLowerCase() === lower)
  if (!s) return { ok: false, message: t('That is not a table.') }
  const r = convertToRange(doc, s.id)
  if (!r.ok) return r
  const own = s.kind === 'table' ? s as TableSheet : null, on = own && doc.sheets.flatMap((h) => (h.kind === 'canvas' ? placedOn(doc, h.id).filter((j) => j.table.id === own.id).map((j) => ({ id: h.id, r: j.rect.r0, c: j.rect.c0 })) : []))[0]
  const pivots = own ? pivotsToCells(doc, own, on?.id ?? own.id, on ?? { r: 0, c: 0 }, tableRows(own), doc.sheets.some((x) => x.kind === 'pivot') ? seenColumns(doc, own) : undefined) : [], names = pivots.map((p) => doc.sheets.find((x) => x.id === (p as { sheet: string }).sheet)?.name ?? '').join(', ')
  store.commit([...r.patches, ...pivots])
  return { ok: true, findings: pivots.length ? [...r.findings, { severity: 'note', code: 'pivot-from-table', message: t('Made from the cells now, where times and days count in a total, and texts and yes or no do not: {names}.', { names }) }] : r.findings }
}

/** Convert to range, from a placed table's name tab: Excel asks first. */
export function askConvertToRange(host: TableizeHost, tableId: string): void {
  const { store } = host
  if (store.readOnly) return
  const table = store.doc.sheets.find((s) => s.id === tableId)
  if (!table || table.kind !== 'table') return
  const d = openDialog(t('Convert to range'))
  const go = () => {
    d.close()
    const r = commitConvertToRange(store, tableId)
    if (r.ok && r.findings.length) host.report(r.findings)
    host.grid.focusGrid()
  }
  const yes = d.button(t('Convert to range'), go)
  d.card.append(
    d.h(table.name),
    d.note(t('Do you want to convert the table to a normal range?')),
    d.actions(d.button(t('Cancel'), () => d.close()), yes),
  )
  d.mount()
  yes.focus()
}

/** `formatAsTable({ range: 'A1:C4', header: true, freeze? })` for the scripting surface. */
export function scriptFormatAsTable(store: Store, grid: Grid, args: { range?: string; header?: boolean; freeze?: boolean } = {}):
  ReturnType<typeof commitFormatAsTable> {
  const cv = grid.canvas
  if (!cv) return { ok: false, code: 'not-grid', message: t('Only a range on a sheet can become a table.') }
  let b: CellBox = grid.sel.bounds()
  if (args.range !== undefined) {
    const one = parseRef(args.range)
    const p = parseRange(args.range) ?? (one ? { from: one, to: one } : null)
    if (!p) return { ok: false, code: 'empty', message: t('Not a range.') }
    b = { top: Math.min(p.from.row, p.to.row), bottom: Math.max(p.from.row, p.to.row), left: Math.min(p.from.col, p.to.col), right: Math.max(p.from.col, p.to.col) }
  }
  const box = tableBox(store.doc, cv, b)
  if (!box) return { ok: false, code: 'empty', message: t('There is nothing there to make a table of.') }
  return commitFormatAsTable(store, cv.id, box, args.header ?? 'auto', args.freeze === true)
}
