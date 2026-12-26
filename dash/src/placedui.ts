// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Insert ▸ Table, and the scripting surface's `placeTable`.
//
// docs/dash-unified.md: "Insert ▸ Table makes the selection a table, or makes
// a new empty one." This is the second half — a NEW, EMPTY table placed with
// its header at the selection's top-left, one column per selected column and
// one row per selected row below the header (Excel's empty-range table). Making
// cells that already hold data into a table is Format as table, which is its
// own change (it converts values; this only places).
//
// Every decision is in placedgrid.ts and rigged without a DOM; what lives here
// is the three things a pure function must not do — ASK (cells the table would
// hide, as Excel asks), COMMIT (one `setSheet`, so ⌘Z takes the table back),
// and SAY (why a placement was refused).

import type { CanvasSheet, ColumnType, DashDoc } from './model.ts'
import type { Store } from './store.ts'
import type { Grid } from './grid.ts'
import { t } from './i18n.ts'
import { openDialog } from './dialog.ts'
import { formatRef, parseRef } from './a1.ts'
import { mintSheetId } from './tabs.ts'
import { tableRect } from './placement.ts'
import { coveredCells, coveredKeys, newPlacedTable, placedHit, placedList, type NewTableProblem, type NewTableSpec } from './placedgrid.ts'

/** Why a placement was refused, in words. */
export function problemText(p: NewTableProblem): string {
  switch (p) {
    case 'overlap': return t('Tables cannot overlap — there is already a table there.')
    case 'no-host': return t('A table is placed on a spreadsheet’s grid, and this sheet is not one.')
    case 'name-taken': return t('That name is already used by a sheet or table in this workbook.')
    case 'name-invalid': return t('A table name starts with a letter and holds only letters, digits, _ and . — no spaces.')
    default: return t('A table needs at least one column and one row, at a cell on the sheet.')
  }
}

export interface PlaceTableArgs extends NewTableSpec {
  /** the grid's id or name; default the sheet on screen */
  on?: string
  /** the header's top-left cell, A1; default the selection's */
  at?: string
}

/** Commit one new placed table. Returns its id, or why not. Never asks. */
export function placeTable(store: Store, grid: Grid, args: PlaceTableArgs = {}):
  { ok: true; id: string; name: string } | { ok: false; problem: NewTableProblem | 'read-only' } {
  if (store.readOnly) return { ok: false, problem: 'read-only' }
  const doc = store.doc
  const host = args.on === undefined
    ? doc.sheets.find((s) => s.id === grid.showingId())
    : doc.sheets.find((s) => s.id === args.on) ?? doc.sheets.find((s) => s.name === args.on)
  if (!host || host.kind !== 'canvas') return { ok: false, problem: 'no-host' }
  let r: number
  let c: number
  if (args.at !== undefined) {
    const p = parseRef(args.at)
    if (!p) return { ok: false, problem: 'bad-anchor' }
    r = p.row; c = p.col
  } else {
    const b = grid.sel.bounds()
    r = b.top; c = b.left
  }
  const id = mintSheetId(doc)
  const made = newPlacedTable(doc, id, host.id, r, c, args)
  if ('problem' in made) return { ok: false, problem: made.problem }
  // (cells it lies over, which whoever places it was asked about: growthui.ts does not tell of them)
  const under = coveredKeys(host as CanvasSheet, tableRect(made.table, { r, c })).slice(0, 2_000).map((k) => grid.nameCell(host.id, k))
  if (under.length) made.table.placed = { ...made.table.placed!, under }
  store.commit({ op: 'setSheet', id, sheet: made.table })
  return { ok: true, id, name: made.table.name }
}

/** The Insert ▸ Table button: a new empty table the size of the selection. */
export function insertTableFromSelection(store: Store, grid: Grid, say: (msg: string) => void): void {
  if (store.readOnly || !grid.isCanvas) return
  const doc: DashDoc = store.doc
  const host = grid.canvas as CanvasSheet
  const b = grid.sel.bounds()
  if (placedHit(placedList(doc, host.id), b.top, b.left)) { say(problemText('overlap')); return }
  const cols = Math.min(50, b.right - b.left + 1)
  // The selection's first row is the header; the rest are its rows (at least one).
  const rows = Math.max(1, Math.min(10_000, b.bottom - b.top))
  const spec: NewTableSpec = { cols, rows, columns: Array.from({ length: cols }, (_, i) => ({ name: `Column${i + 1}`, type: 'text' as ColumnType })) }
  const probe = newPlacedTable(doc, '__probe__', host.id, b.top, b.left, spec)
  if ('problem' in probe) { say(problemText(probe.problem)); return }
  const hidden = coveredCells(host, tableRect(probe.table, { r: b.top, c: b.left }))
  const go = () => {
    const r = placeTable(store, grid, { ...spec, on: host.id, at: formatRef({ row: b.top, col: b.left, absRow: false, absCol: false }) })
    if (!r.ok) { say(problemText(r.problem === 'read-only' ? 'no-host' : r.problem)); return }
    grid.revealCell(b.top + 1, b.left, { focus: true })
  }
  if (!hidden) { go(); return }
  // Excel asks before a table covers cells that hold something. The cells are
  // KEPT — hidden under the table, and back if it moves — and the question
  // says so, because "replace the contents?" is not what happens here.
  const d = openDialog(t('Insert table'))
  d.card.append(
    d.h(t('Insert table')),
    d.note(t('{n} cells under the new table will be hidden. They are kept, and show again if the table is moved.').replace('{n}', String(hidden))),
    d.actions(d.button(t('Cancel'), () => d.close()), d.button(t('Insert table'), () => { d.close(); go() })),
  )
  d.mount()
}
