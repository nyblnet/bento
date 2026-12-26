// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Data ▸ Remove duplicates… and Data ▸ Trim whitespace — the GESTURE.
//
// Excel's dialog, in dash's modal (dialog.ts): "My data has headers", a
// checkbox per column, Select all / Unselect all, OK. Every decision is in
// dedupe.ts; this reads the selection, asks, commits ONE patch list (one ⌘Z),
// and says what happened in Excel's sentence.
//
// Document content reaches this file as column names and header cells, and it
// reaches the DOM through `textContent` only (dialog.ts's `check` builds a text
// node) — never markup.

import type { CanvasSheet, TableSheet } from './model.ts'
import type { Patch, Store } from './store.ts'
import type { Grid } from './grid.ts'
import { openDialog } from './dialog.ts'
import { currentRegion, detectHeader, describeBox, type CanvasView, type CellBox } from './promote.ts'
import { normalize } from './select.ts'
import { colToLetters } from './a1.ts'
import { cellKey } from './cellformula.ts'
import { hiddenSet } from './rowcol.ts'
import { overrideKeys, type CellRange } from './cellfmt.ts'
import { rangeKeys } from './cellprops.ts'
import {
  clipToUsed, dedupeMessage, planCanvasDedupe, planCanvasTrim, planTableDedupe, planTableTrim, trimMessage,
} from './dedupe.ts'
import { t } from './i18n.ts'
import './dedupe.css'

export interface DedupeHost {
  store: Store
  grid: Grid
  /** the canvas with its formulas computed (main.ts's cached `canvasView`) */
  canvasView: (cv: CanvasSheet) => CanvasView
  /** show sentences in the findings banner */
  say: (messages: string[]) => void
}

const headText = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v)

/** Open Excel's Remove Duplicates dialog for the sheet on screen. */
export function openRemoveDuplicates(host: DedupeHost): void {
  const { store, grid } = host
  if (store.readOnly) return
  const cv = grid.canvas
  if (cv) { canvasDialog(host, cv); return }
  let sheet: TableSheet
  try { sheet = grid.sheet } catch { return }
  tableDialog(host, sheet)
}

/** The column list with Select all / Unselect all, Excel's layout. */
function columnPicker(
  d: ReturnType<typeof openDialog>, items: Array<{ id: string; label: () => string }>,
  on: Set<string>,
): { relabel: () => void } {
  const list = document.createElement('div')
  list.className = 'dx-dedupe-cols'
  const boxes: Array<{ id: string; label: () => string; node: HTMLElement }> = []
  const draw = (): void => {
    list.replaceChildren()
    boxes.length = 0
    for (const it of items) {
      const node = d.check(it.label(), on.has(it.id), (v) => { if (v) on.add(it.id); else on.delete(it.id) })
      node.dataset.col = it.id
      boxes.push({ ...it, node })
      list.append(node)
    }
  }
  draw()
  const all = d.button(t('Select all'), () => { for (const it of items) on.add(it.id); draw() })
  const none = d.button(t('Unselect all'), () => { on.clear(); draw() })
  all.classList.add('dx-dedupe-all'); none.classList.add('dx-dedupe-none')
  d.card.append(d.actions(all, none), list)
  return { relabel: draw }
}

function finish(
  d: ReturnType<typeof openDialog>, onOk: () => string | null,
): void {
  const err = document.createElement('p')
  err.className = 'dx-about-note dx-dedupe-err'
  err.hidden = true
  const ok = d.button(t('OK'), () => {
    const why = onOk()
    if (why) { err.textContent = why; err.hidden = false; return }
    d.close()
  })
  ok.classList.add('dx-dedupe-ok')
  const cancel = d.button(t('Cancel'), () => d.close())
  d.card.append(err, d.actions(cancel, ok))
  d.mount()
  ok.focus()
}

function canvasDialog(host: DedupeHost, cv: CanvasSheet): void {
  const { store, grid } = host
  const view = host.canvasView(cv)
  // A drawn range is obeyed up to the sheet's used range (a column-header
  // click or ⌘A hands over a frontier of empty rows, and Excel clips those);
  // one cell asks for the block it stands in — Excel's current region, the
  // same rule the dataset bridge follows.
  const sel = normalize(grid.sel.active)
  const box: CellBox | null = sel.top === sel.bottom && sel.left === sel.right
    ? currentRegion(view, { row: sel.top, col: sel.left })
    : clipToUsed(cv, sel, view.computed)
  if (!box) { host.say([dedupeMessage(0, 0)]); return }
  let header = detectHeader(view, box).header
  const on = new Set<string>()
  const items: Array<{ id: string; label: () => string }> = []
  for (let c = box.left; c <= box.right; c++) {
    const id = String(c)
    on.add(id)
    items.push({
      id,
      label: () => {
        const name = t('Column {col}', { col: colToLetters(c) })
        if (!header) return name
        const cell = cv.cells[`${colToLetters(c)}${box.top + 1}`]
        const h = headText(cell?.f !== undefined ? view.computed?.get(cellKey(box.top, c)) : cell?.v)
        return h || name
      },
    })
  }
  const d = openDialog(t('Remove duplicates'))
  d.card.classList.add('dx-dedupe')
  d.card.append(d.h(t('Remove duplicates')),
    d.note(t('Select one or more columns that contain duplicates in {range}.', { range: describeBox(box) })))
  let picker: { relabel: () => void } | null = null
  const head = d.check(t('My data has headers'), header, (v) => { header = v; picker?.relabel() })
  head.classList.add('dx-dedupe-head')
  d.card.append(head)
  picker = columnPicker(d, items, on)
  finish(d, () => {
    if (!on.size) return t('Select at least one column.')
    const out = planCanvasDedupe(store.doc, cv, box, {
      header, cols: [...on].map(Number), computed: view.computed, spills: view.spills,
    })
    if (out.refusal === 'spill') return t('This range holds part of a spilled array, and part of an array cannot be moved. Copy it and paste values first.')
    if (out.refusal === 'merged') return t('To do this, all the merged cells need to be the same size.')
    if (out.refusal === 'placed-table') return t('A table sits on this range. Remove duplicates from the table itself.')
    if (out.refusal === 'no-rows') return t('There are no rows under the header to compare.')
    if (out.refusal) return t('Select at least one column.')
    const hidden = grid.hiddenNote(out.patches)
    if (!wrote(store, out.patches)) return null
    host.say([dedupeMessage(out.removed, out.unique), ...(hidden ? [hidden] : [])])
    return null
  })
}

/** Commit, and say whether it took: a protected sheet refuses with its own
 *  message, and a result line beside it would be untrue. */
function wrote(store: Store, patches: Patch[]): boolean {
  if (!patches.length) return true
  const was = store.revision
  store.commit(patches)
  return store.revision !== was
}

function tableDialog(host: DedupeHost, sheet: TableSheet): void {
  const { store, grid } = host
  const hidden = hiddenSet(sheet)
  const cols = sheet.columns.filter((c) => !hidden.has(c.id))
  const on = new Set(cols.map((c) => c.id))
  const d = openDialog(t('Remove duplicates'))
  d.card.classList.add('dx-dedupe')
  d.card.append(d.h(t('Remove duplicates')),
    d.note(t('Rows whose values match in every selected column are duplicates. The first one is kept.')))
  columnPicker(d, cols.map((c) => ({ id: c.id, label: () => c.name })), on)
  finish(d, () => {
    if (!on.size) return t('Select at least one column.')
    const out = planTableDedupe(sheet, [...on], (colId, row, rid) => grid.dataValue(row, colId, rid))
    if (out.refusal === 'packed') return t('This dataset is stored packed; its rows cannot be deleted in this build.')
    if (out.refusal) return t('Select at least one column.')
    if (!wrote(store, out.patches)) return null
    host.say([dedupeMessage(out.removed, out.unique)])
    return null
  })
}

/** Data ▸ Trim whitespace, on the selection. */
export function trimSelection(host: DedupeHost): void {
  const { store, grid } = host
  if (store.readOnly) return
  const ranges = grid.sel.ranges() as CellRange[]
  const cv = grid.canvas
  if (cv) {
    const out = planCanvasTrim(cv, rangeKeys(ranges))
    // The cells hidden under a placed table are not on screen to be trimmed.
    const patches = out.patch ? grid.routeCanvasPatches(out.patch, 'look') : []
    const n = patches.reduce((k, p) => k + (p.op === 'setCanvasCells' ? Object.keys(p.cells).length : 0), 0)
    const hidden = grid.hiddenNote(patches)
    if (!wrote(store, patches)) return
    host.say([trimMessage(n), ...(hidden ? [hidden] : [])])
    return
  }
  let sheet: TableSheet
  try { sheet = grid.sheet } catch { return }
  const hidden = hiddenSet(sheet)
  const visible = sheet.columns.filter((c) => !hidden.has(c.id))
  const out = planTableTrim(sheet, overrideKeys(sheet, store.order[sheet.id], visible, ranges))
  if (!wrote(store, out.patches)) return
  host.say([trimMessage(out.changed)])
}
