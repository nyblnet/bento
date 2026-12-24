// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// DATA ▸ REMOVE DUPLICATES and DATA ▸ TRIM WHITESPACE — every DECISION, no DOM.
//
// dedupeui.ts asks the questions (Excel's dialog: "My data has headers" and a
// checkbox per column); this file decides which rows go, builds ONE undoable
// patch list, and says what happened in Excel's own sentence. A node rig
// (scripts/test-dash-dedupe.ts) pins the comparison and the patches.
//
// ═══ WHAT COUNTS AS THE SAME VALUE ════════════════════════════════════════
//
// Excel's Remove Duplicates, which is what a reader's fingers expect:
//
//   * TEXT IS COMPARED CASE-INSENSITIVELY. "apple", "Apple" and "APPLE" are
//     one value; the first one met is the one kept, spelt as it was.
//   * NOTHING IS TRIMMED. "a" and "a " are two values — that is why Sheets has
//     a separate Trim whitespace, and why it is beside this in the Data menu.
//   * NUMBERS BY VALUE. 1 and 1.0 are one value, whatever either is formatted
//     as: the UNDERLYING value is compared, not the displayed one, so 1.004
//     shown as "1.00" is not a duplicate of 1. (Microsoft's help page words
//     this as "displayed value"; the behaviour people meet is the stored value
//     — values that look identical and are not removed is the famous
//     complaint. docs/DECISIONS.md, 2026-12-21.)
//   * A NUMBER IS NOT TEXT. 1 and the text "1" are two values, as they are
//     to Excel, whose comparison is typed. TRUE and the text "TRUE" likewise.
//   * DATES ARE NUMBERS TO EXCEL. dash stores a date as its ISO text
//     (datetime.ts), so a date is read through `readTemporal` and compared as
//     the serial Excel would hold: 2024-01-01 equals the number 45292, and
//     equals another 2024-01-01 however each is formatted. A cell formatted
//     as TEXT (`@`) holding "2024-01-01" is text, as it is in Excel.
//   * BLANKS ARE A VALUE. Two rows blank in every compared column are
//     duplicates; an empty string (a formula returning "") is blank too.
//   * ERRORS compare by their code: two #N/A are the same value.
//
// FIRST OCCURRENCE WINS, top to bottom — on a spreadsheet the rows in the
// range; on a dataset its STORED order (a view sort is view state and must not
// decide which row survives).

import type { CanvasCell, CanvasSheet, CellOverride, Column, DashDoc, TableSheet } from './model.ts'
import type { Patch } from './store.ts'
import { readCell } from './store.ts'
import { readTemporal } from './datetime.ts'
import { isErr } from './formula.ts'
import { formatRef, parseRef } from './a1.ts'
import { cellKey, translateCellFormula } from './cellformula.ts'
import { placedOn } from './placement.ts'
import { mergesOf, touchesMerge } from './merge.ts'
import { t } from './i18n.ts'

// --- the comparison -----------------------------------------------------------

/** 1970-01-01 as an Excel serial (the 1900 system). */
const EPOCH_SERIAL = 25569

const isTextFmt = (fmt: unknown): boolean => typeof fmt === 'string' && fmt.trim() === '@'

/**
 * The identity Remove Duplicates compares, as a string key. Two values are
 * duplicates exactly when their keys are equal. The one-letter prefix is the
 * TYPE, which is what keeps the number 1 apart from the text "1".
 *
 * `asText` — the cell is formatted as text (`@`), so a date-looking string is
 * a string, as it is in Excel.
 */
export function dupKey(v: unknown, asText = false): string {
  if (v === null || v === undefined || v === '') return 'b'
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'nNaN'
    return 'n' + String(v === 0 ? 0 : v)          // -0 is 0
  }
  if (typeof v === 'boolean') return v ? 'l1' : 'l0'
  if (typeof v === 'string') {
    if (!asText) {
      const tm = readTemporal(v)
      if (tm) {
        const serial = tm.kind === 'time' ? tm.days : tm.days + EPOCH_SERIAL
        return 'n' + String(serial === 0 ? 0 : serial)
      }
    }
    return 's' + v.toLowerCase()
  }
  if (isErr(v)) return 'e' + v.code
  if (Array.isArray(v)) return 'a' + JSON.stringify(v.map((x) => dupKey(x)))
  try { return 'o' + JSON.stringify(v) } catch { return 'o?' }
}

export interface DupScan {
  /** one per row, in order: true = keep */
  keep: boolean[]
  removed: number
  /** rows that remain — Excel's "M unique values remain" */
  unique: number
}

/**
 * Mark duplicates among `rows` (already without any header), comparing the
 * columns at `cols` (indices into each row). First occurrence kept.
 * `asText[r]?.[c]` marks cells formatted as text.
 */
export function scanDuplicates(
  rows: readonly (readonly unknown[])[], cols: readonly number[],
  asText?: readonly (readonly boolean[] | undefined)[],
): DupScan {
  const seen = new Set<string>()
  const keep: boolean[] = []
  let removed = 0
  for (let r = 0; r < rows.length; r++) {
    // JSON of the per-column keys: a separator no key can contain
    const k = JSON.stringify(cols.map((c) => dupKey(rows[r][c], asText?.[r]?.[c] === true)))
    if (seen.has(k)) { keep.push(false); removed++ } else { seen.add(k); keep.push(true) }
  }
  return { keep, removed, unique: rows.length - removed }
}

/** Excel's message, word for word. */
export function dedupeMessage(removed: number, unique: number): string {
  if (!removed) return t('No duplicate values found.')
  return t('{n} duplicate values found and removed; {m} unique values remain.')
    .replace('{n}', String(removed)).replace('{m}', String(unique))
}

// --- on a spreadsheet ------------------------------------------------------------

export interface Box { top: number; left: number; bottom: number; right: number }

const a1 = (row: number, col: number): string => formatRef({ row, col, absRow: false, absCol: false })

/**
 * What the cell SHOWS: a formula's computed value, else the stored value — and
 * for a position with NO stored cell, whatever the computed map holds there,
 * which is a dynamic array's spilled output. Reading that as blank is how a
 * column of 5, 5, 7 spilled from `=D2:D4*1` once compared as three blanks.
 */
function shown(cv: CanvasSheet, computed: ReadonlyMap<string, unknown> | undefined,
  row: number, col: number): unknown {
  const cell = cv.cells[a1(row, col)]
  if (!cell || cell.f !== undefined) {
    const got = computed?.get(cellKey(row, col))
    return got === undefined ? null : got
  }
  return 'v' in cell ? cell.v : null
}

/**
 * Does `box` touch a spilled array — its anchor or any cell of its output?
 *
 * Excel refuses to change part of an array, and Remove duplicates is a change:
 * a spill's output is not stored anywhere, so a row "moved up" would leave its
 * spilled cells exactly where they were (the reader sees the wrong values kept
 * beside the right ones), and moving the anchor drags its whole rectangle,
 * columns outside the range included. So a range that touches one is refused.
 *
 * `spills` is `CellRecalc.spills` (every covered position, anchor included).
 * Without it, a position that has a computed value and no stored cell is spill
 * output — the only way such a value can exist.
 */
export function touchesSpill(cv: CanvasSheet, box: Box,
  computed?: ReadonlyMap<string, unknown>, spills?: ReadonlyMap<string, unknown>): boolean {
  const inBox = (key: string): boolean => {
    const i = key.indexOf(',')
    if (i <= 0) return false
    const col = Number(key.slice(0, i))
    const row = Number(key.slice(i + 1))
    return row >= box.top && row <= box.bottom && col >= box.left && col <= box.right
  }
  if (spills) for (const k of spills.keys()) if (inBox(k)) return true
  if (computed) {
    for (const k of computed.keys()) {
      if (!inBox(k)) continue
      const i = k.indexOf(',')
      if (!cv.cells[a1(Number(k.slice(i + 1)), Number(k.slice(0, i)))]) return true
    }
  }
  return false
}

/**
 * Clip a selection to the sheet's USED range, as Excel does for a whole-column
 * or whole-sheet selection: clicking a column header or pressing ⌘A hands dash
 * the used rows plus a frontier of empty ones, and those blank rows are not
 * forty duplicates of each other. Only the bottom and right edges are clipped
 * — a blank row INSIDE the used range is a row, and two of them are duplicates,
 * as they are in Excel. Null when the selection lies wholly past the data.
 */
export function clipToUsed(cv: CanvasSheet, box: Box,
  computed?: ReadonlyMap<string, unknown>): Box | null {
  let maxRow = -1
  let maxCol = -1
  const see = (row: number, col: number): void => {
    if (row > maxRow) maxRow = row
    if (col > maxCol) maxCol = col
  }
  for (const k in cv.cells) { const p = parseRef(k); if (p) see(p.row, p.col) }
  if (computed) {
    for (const [k, v] of computed) {
      if (v === null || v === undefined || v === '') continue
      const i = k.indexOf(',')
      if (i > 0) see(Number(k.slice(i + 1)), Number(k.slice(0, i)))
    }
  }
  const bottom = Math.min(box.bottom, maxRow)
  const right = Math.min(box.right, maxCol)
  if (bottom < box.top || right < box.left) return null
  return { top: box.top, left: box.left, bottom, right }
}

export interface CanvasDedupeOpts {
  /** the first row is a header: never compared, never moved */
  header: boolean
  /** ABSOLUTE column indices to compare (Excel's checkboxes) */
  cols: number[]
  /** computed values of formula cells, keyed by cellformula's `cellKey(row, col)` */
  computed?: ReadonlyMap<string, unknown>
  /** `CellRecalc.spills`: every position a dynamic array covers */
  spills?: ReadonlyMap<string, unknown>
}

export type CanvasDedupe =
  | { refusal: 'no-columns' | 'no-rows' | 'placed-table' | 'spill' | 'merged'; removed: 0; unique: 0; patches: [] }
  | { refusal?: undefined; removed: number; unique: number; patches: Patch[] }

/**
 * Remove duplicate rows from `box` on a spreadsheet.
 *
 * WITHIN THE RANGE ONLY, as Excel does: the kept rows close up to the top of
 * the range and the vacated rows at its foot are cleared; a cell one column
 * outside the range does not move. Every cell of a kept row moves WHOLE —
 * value, format, note — and a formula moves the way a fill would move it
 * (relative references travel with the row, so `=B5*C5` moved up to row 3
 * reads `=B3*C3`).
 *
 * ONE `setCanvasCells` patch, so one ⌘Z puts every row back.
 */
export function planCanvasDedupe(doc: DashDoc | null, cv: CanvasSheet, box: Box, opts: CanvasDedupeOpts): CanvasDedupe {
  const cols = [...new Set(opts.cols)].filter((c) => c >= box.left && c <= box.right)
  if (!cols.length) return { refusal: 'no-columns', removed: 0, unique: 0, patches: [] }
  const first = box.top + (opts.header ? 1 : 0)
  if (first > box.bottom) return { refusal: 'no-rows', removed: 0, unique: 0, patches: [] }
  // A table placed on this grid owns its rectangle; the cells under it are
  // hidden, and shuffling them would be editing what nobody can see.
  if (doc) {
    for (const j of placedOn(doc, cv.id)) {
      const r = j.rect
      if (r.r0 <= box.bottom && box.top <= r.r1 && r.c0 <= box.right && box.left <= r.c1) {
        return { refusal: 'placed-table', removed: 0, unique: 0, patches: [] }
      }
    }
  }
  // Rows close up under a merge that stays put: values would land in cells it
  // covers, and the merge on another row. Excel refuses too.
  if (touchesMerge(mergesOf(cv), box)) {
    return { refusal: 'merged', removed: 0, unique: 0, patches: [] }
  }
  if (touchesSpill(cv, box, opts.computed, opts.spills)) {
    return { refusal: 'spill', removed: 0, unique: 0, patches: [] }
  }
  const rows: unknown[][] = []
  const asText: boolean[][] = []
  for (let r = first; r <= box.bottom; r++) {
    const line: unknown[] = []
    const tx: boolean[] = []
    for (let c = box.left; c <= box.right; c++) {
      line.push(shown(cv, opts.computed, r, c))
      tx.push(isTextFmt(cv.cells[a1(r, c)]?.format))
    }
    rows.push(line)
    asText.push(tx)
  }
  const scan = scanDuplicates(rows, cols.map((c) => c - box.left), asText)
  if (!scan.removed) return { removed: 0, unique: scan.unique, patches: [] }

  const next: Record<string, CanvasCell | null> = {}
  let to = first
  for (let i = 0; i < rows.length; i++) {
    if (!scan.keep[i]) continue
    const from = first + i
    if (from !== to) {
      for (let c = box.left; c <= box.right; c++) {
        const cell = cv.cells[a1(from, c)]
        if (!cell) { next[a1(to, c)] = null; continue }
        const moved: CanvasCell = { ...cell }
        if (typeof moved.f === 'string') moved.f = translateCellFormula(moved.f, to - from, 0)
        next[a1(to, c)] = moved
      }
    }
    to++
  }
  for (let r = to; r <= box.bottom; r++) {
    for (let c = box.left; c <= box.right; c++) next[a1(r, c)] = null
  }
  // drop no-op writes: a null over an absent cell
  for (const k of Object.keys(next)) if (next[k] === null && !cv.cells[k]) delete next[k]
  return {
    removed: scan.removed, unique: scan.unique,
    // Duplicates that were all blank at the foot move nothing: no empty patch,
    // so no undo step that undoes nothing.
    patches: Object.keys(next).length ? [{ op: 'setCanvasCells', sheet: cv.id, cells: next, whole: true }] : [],
  }
}

// --- on a dataset ------------------------------------------------------------------
//
// A DIRECT EDIT, NOT A STEP. A dataset's rows on screen are its stored bytes;
// `steps` after the provenance record are run only to MATERIALISE a new sheet
// (sql.ts → steps.ts → materialize), never to redraw this one, and the one
// dedupe the engine has is `union` with `all: false`, which needs a second
// sheet. A `dedupe` step appended here would be lineage nothing replays — and
// a build that does not know the op marks every descendant `unresolved`. So
// the rows are deleted, as rowcol.deleteRowsAt deletes them (overrides first,
// then `deleteRows`, whose inverse restores values, positions and overrides),
// and the whole thing is one undo step. docs/DECISIONS.md, 2026-12-21.

export type TableDedupe =
  | { refusal: 'no-columns' | 'packed'; removed: 0; unique: 0; patches: [] }
  | { refusal?: undefined; removed: number; unique: number; patches: Patch[] }

/**
 * `valueOf(colId, row)` answers what a cell SHOWS at canonical row `row` —
 * the grid knows formula columns and per-cell formulas; the default reads the
 * stored value through any hand correction.
 */
export function planTableDedupe(
  sheet: TableSheet, colIds: readonly string[],
  valueOf?: (colId: string, row: number, rid: number) => unknown,
): TableDedupe {
  const cols = sheet.columns.filter((c) => colIds.includes(c.id))
  if (!cols.length) return { refusal: 'no-columns', removed: 0, unique: 0, patches: [] }
  if (Object.values(sheet.data).some((d) => d.enc === 'pack')) {
    return { refusal: 'packed', removed: 0, unique: 0, patches: [] }
  }
  const rids: number[] = []
  for (const [start, count] of sheet.rids) for (let i = 0; i < count; i++) rids.push(start + i)
  const read = valueOf ?? ((colId: string, row: number, rid: number): unknown => {
    const over = sheet.cells?.[`${colId}:${rid}`]
    if (over && 'v' in over) return over.v
    return readCell(sheet.data[colId], row)
  })
  const rows = rids.map((rid, row) => cols.map((c) => read(c.id, row, rid)))
  const scan = scanDuplicates(rows, cols.map((_, i) => i))
  if (!scan.removed) return { removed: 0, unique: scan.unique, patches: [] }
  const doomed = rids.filter((_, i) => !scan.keep[i])
  const dead = new Set(doomed)
  const keys = Object.keys(sheet.cells ?? {}).filter((k) => dead.has(Number(k.slice(k.indexOf(':') + 1))))
  const patches: Patch[] = []
  if (keys.length) {
    patches.push({ op: 'setOverrides', sheet: sheet.id, keys, v: keys.map(() => undefined), dropEmpty: true })
  }
  patches.push({ op: 'deleteRows', sheet: sheet.id, rids: doomed })
  return { removed: scan.removed, unique: scan.unique, patches }
}

// --- trim whitespace ------------------------------------------------------------------
//
// Sheets' Data cleanup ▸ Trim whitespace: leading and trailing whitespace goes,
// and a run of spaces inside the text becomes one (Excel's TRIM, which is what
// people reach for when they do this by hand). A line break inside a cell is
// content and stays. Only TEXT is touched — a number, a date, a boolean and a
// formula are left exactly as they are, and a text cell stays text ("  12 "
// becomes the text "12", as it does in Sheets).

export function trimText(s: string): string {
  return s.replace(/^\s+|\s+$/g, '').replace(/ {2,}/g, ' ')
}

/** Trim the canvas cells at `keys`. Null when nothing changes. */
export function planCanvasTrim(cv: CanvasSheet, keys: readonly string[]): { patch: Patch | null; changed: number } {
  const next: Record<string, CanvasCell | null> = {}
  let changed = 0
  for (const k of keys) {
    if (!parseRef(k)) continue
    const cell = cv.cells[k]
    if (!cell || cell.f !== undefined || typeof cell.v !== 'string') continue
    const v = trimText(cell.v)
    if (v === cell.v) continue
    changed++
    // An all-blank cell trims to "", and an empty cell is an ABSENT one unless
    // it carries a format or a note worth keeping.
    if (v === '') {
      const { v: _drop, ...rest } = cell
      next[k] = Object.keys(rest).length ? rest : null
    } else next[k] = { ...cell, v }
  }
  return changed ? { patch: { op: 'setCanvasCells', sheet: cv.id, cells: next }, changed } : { patch: null, changed: 0 }
}

/**
 * Trim the dataset cells at `keys` (`<colId>:<rid>`). Formula columns and
 * cells with a per-cell formula are skipped; a hand correction is trimmed in
 * place, the stored value otherwise. Patches, one undo step.
 */
export function planTableTrim(sheet: TableSheet, keys: readonly string[]): { patches: Patch[]; changed: number } {
  const byId = new Map<string, Column>(sheet.columns.map((c) => [c.id, c]))
  const rowOf = new Map<number, number>()
  let i = 0
  for (const [start, count] of sheet.rids) for (let j = 0; j < count; j++) rowOf.set(start + j, i++)
  const overKeys: string[] = []
  const overV: CellOverride[] = []
  const setBy = new Map<string, { rids: number[]; v: unknown[] }>()
  let changed = 0
  for (const k of keys) {
    const at = k.indexOf(':')
    const colId = k.slice(0, at)
    const rid = Number(k.slice(at + 1))
    const col = byId.get(colId)
    const row = rowOf.get(rid)
    if (!col || col.formula || row === undefined) continue
    const over = sheet.cells?.[k]
    if (over?.f !== undefined) continue
    if (over && 'v' in over) {
      if (typeof over.v !== 'string') continue
      const v = trimText(over.v)
      if (v === over.v) continue
      overKeys.push(k); overV.push({ ...over, v }); changed++
      continue
    }
    const d = sheet.data[colId]
    if (d?.enc === 'pack') continue
    const cur = readCell(d, row)
    if (typeof cur !== 'string') continue
    const v = trimText(cur)
    if (v === cur) continue
    const e = setBy.get(colId) ?? { rids: [], v: [] }
    e.rids.push(rid); e.v.push(v === '' ? null : v)
    setBy.set(colId, e)
    changed++
  }
  const patches: Patch[] = []
  for (const [col, e] of setBy) patches.push({ op: 'setCells', sheet: sheet.id, col, rids: e.rids, v: e.v })
  if (overKeys.length) patches.push({ op: 'setOverrides', sheet: sheet.id, keys: overKeys, v: overV })
  return { patches, changed }
}

/** "{n} cell(s) trimmed." / "No whitespace to trim." */
export function trimMessage(changed: number): string {
  return changed
    ? t('{n} cell(s) trimmed.').replace('{n}', String(changed))
    : t('No whitespace to trim.')
}

/** Header-row default for the dialog lives in promote.ts (`detectHeader`). */
export const _internals = { EPOCH_SERIAL, shown }
