// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The grid.
//
// WINDOWED, not because 100k rows is slow to compute — a full scan is 5.9 ms —
// but because 100k × 6 is 600,000 DOM nodes, and that is what actually stops
// the browser. Only the visible slice exists; two spacer rows hold the
// scrollbar honest. This is the whole reason the grid can claim the row target
// the format was sized for.
//
// IT READS THROUGH AN ORDER VECTOR. Sorting sorts the vector, not the data:
// `store.view()` mutates it, emits an invalidation, and takes no checkpoint —
// so a sort does not dirty the file and does not produce an op. Writing the
// first sort as a `commit` is the easy mistake, and nobody notices until a
// workbook saves itself every time somebody clicks a column header.
//
// THE TYPE ROW IS THE DEMO. Import guesses, and where it cannot decide — a date
// column that fits both DD/MM and MM/DD — it refuses and says so. That refusal
// is only honest if changing the type is one click away, so the header carries
// the type as a control, not a label.

import { pivotsMoved } from './pivotcells.ts'
import { chartsOn } from './sheetchart.ts'
import { isSystemDate, readHours, averaged, formatValue, generalText, Total, totalOfAll, codeColor, alignFor, typeLabel, AGG_SHORT } from './format.ts'
import { liveSheet, isDerived } from './derived.ts'
import { computedColumns } from './links.ts'
import { needsWorkbook, seenColumns } from './seencolumns.ts'
import { workbookReader } from './sheetchartread.ts'
import { isTemporal, readTemporal } from './datetime.ts'
import type { CanvasCell, CanvasSheet, CellOverride, Column, ColumnType, Sheet, TableSheet } from './model.ts'
import { ALIGNS, appearanceCss } from './cellfmt.ts'
import { faceCss, fitted, lineCss, ROW_PX } from './fonts.ts'
import { CellStyles, rulesAlong, rulesOf, type CellRule, type Copied } from './cellrules.ts'
import { colW } from './model.ts'
import { protectionHits } from './protect.ts'
import { alike, dressOf, dressOfColumn, redressed, undressed, type Dress } from './looks.ts'
import { readCell, type Patch, type Store } from './store.ts'
import { recalc, isErr, type Vec } from './formula.ts'
import {
  Selection, keyToAction, applyMotion, contains, normalize, tsvFromRange, parseTsv,
  fillCells, type Action, type Box, type FillCell, type FillMode, type Range,
} from './select.ts'
import { buildOrder, type ColumnFilter } from './filter.ts'
import { evaluateRules, condCellCss, dataBarHtml, cfIconSlot, cfIconOnly, cfNamedCols, type CellStyle } from './condfmt.ts'
import { hydrateCfIcons } from './cficons.ts'
import { colToLetters, parseRef, renameSheetRefs } from './a1.ts'
import { sheetNames, shiftReader } from './addresses.ts'
import { shiftTableRefs } from './gridshift.ts'
import { fromExcel } from './keptcells.ts'
import type { PresenceSel } from './sync/presence.ts'
import { acceptsRef, refText, type Pos } from './pointref.ts'
import { attachFormulaAssist } from './fnassist.ts'
import { t } from './i18n.ts'
import { resizeColumn, autoFitWidth, hiddenSet, readFrozen, insertRowsAt } from './rowcol.ts'
import { cutElsewhere, movedText, noteCut, planMove, pointedAt, shiftRuns, type Move, type Run } from './cellmove.ts'
import { countShown, filteredOut, filterOf, followRow, hiddenRows, ownFilter, unfiltered } from './sheetfilter.ts'
import { outlineOf, runAt, visibleFrom, spanShowing, planGroup, planUngroup, planToggle, planShowLevel, type Axis } from './outline.ts'
import { OutlineBar, type BarAct } from './outlinebar.ts'
import {
  cellKey, isFormula, spillExtent, translateCellFormula,
} from './cellformula.ts'
import { mountFind, type FindUI, type Hit } from './find.ts'
import { classifyFormat, coerceInput, datasetEntered, enteredForm, isTextFormat, tooLong, DATE_PATTERN } from './cellprops.ts'
export { datasetEntered } from './cellprops.ts'
import { slashDay, typedDay, type DayOrder } from './typeddays.ts'
import { autoSumRange, dateStamp, fillHandleReach, timeStamp } from './excelkeys.ts'
import { readEntryNumber } from './import.ts'
import { derivedFor, withDerived, decorateKinds, kindEdit, kindName, parseDuration, formatDuration } from './fieldkinds.ts'
import { inRoom, wholeAttr, widthOf, type Face } from './roomfor.ts'
import { spacedNumber, viewerDecimal } from './format.ts'
import { calculated, docChanged } from './calc.ts'
import { cellFormulaProblem, formulaGivesTime } from './cellformula.ts'
import { openLink, safeLink } from './hyperlink.ts'
import { drawSparkline, sparkKey, type SparkSpec } from './sparkline.ts'
import {
  cutsMerge, expandBox, isHiddenByMerge, mergeAt, mergesOf, planMerge, planUnmerge, touchesMerge,
  type Merge, type MergeMode,
} from './merge.ts'
import { firstDrawable, tableRows, type Judged } from './placement.ts'
import { grow, rowAtEnd, type GrownPart, type GrowRules } from './growth.ts'
import {
  banded, placedExtent, placedHit, placedList, placedReader, placedTextPatch, plainNumber, holdsContent, valuePatches, withoutContent, routeCanvasPatches, routeCanvasWrite,
  type PlacedHit, type PlacedRefusal,
} from './placedgrid.ts'
// The data-validation stylesheet is imported HERE rather than in datavalid.ts,
// because this is the file that emits the markup it styles and because
// datavalid.ts is also read by xlsx.ts, whose rig runs in node with no css
// loader at all.
import './datavalid.css'
import {
  DROPDOWN_HTML, INVALID_CLASS, canvasRuleAt, canvasRules, closeListMenu, columnRule,
  hasDropdown, listOptions, openListMenu, violationOf, type DataRule,
} from './datavalid.ts'
import { checkHtml, checkState, chipHtml, chipIndex, isCheckCell, toggleCells, checkboxCells, settleCheck, CHECK_CAP } from './checkcell.ts'

/**
 * Row height, in px — SPREADSHEET density, not web-table density.
 *
 * Excel's default row is exactly this at 96dpi; Google Sheets' is 21px. dash
 * sat at 30, which is why the grid read as a table on a web page: a third fewer
 * rows on screen, and the eye has to travel further for every comparison a
 * spreadsheet exists to make. 22 was an intermediate step; 20 is the target,
 * chosen with the 'dense pro' direction.
 *
 * THIS CONSTANT AND THE `--row-h` CUSTOM PROPERTY MUST AGREE. They are two
 * declarations of one number — the rows are absolutely positioned at
 * `top: i * ROW_H` from here while their height comes from the stylesheet — so
 * a change to one alone perforates the grid: the cells shrink and the row
 * boxes do not. That drift is not hypothetical; it is what stopped the density
 * fix the first time it was tried. So the grid WRITES the property from this
 * constant at build time, and the value in styles.css is only a fallback for
 * anything that renders before the grid mounts.
 */
const ROW_H = ROW_PX
/** a line of a text of several: 1.35 of its letters */
/** the rows of a dataset are all alike: larger letters are drawn no larger than they hold */
const IN_ROW = 14

/** A rectangle on the sizer, in px — what an overlay positions by. */
export interface PeerRect { left: number; top: number; width: number; height: number }
const GUTTER_W = 52
const OVERSCAN = 8
/**
 * Cells the status bar will read before it stops adding up.
 *
 * A dataset's ⌘A is bounded by the file. A SPREADSHEET's is not — the sheet is
 * ruled past its data by design — so selecting a column means selecting a
 * million cells, and summing them on every arrow key is a frozen tab.
 */
const SUMMARY_MAX = 200_000
/** The most cells one ⌘R or ⌘Enter writes — a whole-column selection on a big sheet is a mistake, not a fill. */
const FILL_MAX = 200_000

export interface GridHost {
  el: HTMLElement
  store: Store
  sheetId: string
}

const cols = (s: TableSheet) => {
  const hidden = hiddenSet(s)
  return s.columns.filter((c) => !hidden.has(c.id))
}
const rowCount = (s: TableSheet) => s.rids.reduce((n, [, c]) => n + c, 0)

/** Shared empty map, so "no cell formulas" costs no allocation on every paint. */
const EMPTY_CELLS: ReadonlyMap<string, unknown> = new Map()
const EMPTY_LINKS: ReadonlyMap<string, string> = new Map()

/** Canonical row index → rid. The inverse of `dataRow`, ignoring the view. */
function ridForDataRow(sheet: TableSheet, r: number): number {
  let i = 0
  for (const [start, count] of sheet.rids) {
    if (r < i + count) return start + (r - i)
    i += count
  }
  return -1
}

/** Row index → rid, honouring the view's order vector when one exists. */
function ridAt(store: Store, sheet: TableSheet, i: number): number {
  const order = store.order[sheet.id]
  const idx = order ? order[i] : i
  let seen = 0
  for (const [start, count] of sheet.rids) {
    if (idx < seen + count) return start + (idx - seen)
    seen += count
  }
  return -1
}

const dataRow = (sheet: TableSheet, rid: number): number => {
  let i = 0
  for (const [start, count] of sheet.rids) {
    if (rid >= start && rid < start + count) return i + (rid - start)
    i += count
  }
  return -1
}

/**
 * One footer aggregate, over the rows a `rows` vector selects.
 *
 * Pulled out of the grid's private `totalsRow` for one reason: this is the
 * arithmetic that was wrong, and while it lived inside a DOM method the only
 * way to check it was to open a browser and read a number off the screen. Now
 * `scripts/test-dash-filter.ts` can assert it directly.
 *
 * `rows` is `store.order` — the view vector — or null for "every row". A SORT
 * writes a permutation, and summing a permutation gives the same answer, so the
 * one case this changes is the one that was broken: a FILTER, where the vector
 * is shorter than the sheet.
 *
 * Non-numbers are skipped rather than counted as zero; `avg` divides by what it
 * actually saw. An average over a column of five numbers and three blanks is an
 * average of five things, and dividing by eight answers a question nobody
 * asked.
 *
 * A `{ f }` custom-formula total is summed, which is what the DOM method did
 * before this was lifted out — preserved deliberately rather than corrected,
 * because changing it here would be a silent change of meaning in an unrelated
 * fix. It is a separate question, and it is written down in the audit.
 */
export type TotalSpec = 'sum' | 'avg' | 'count' | 'min' | 'max' | { f: string }

/**
 * Can a total be OFFERED on this column?
 *
 * `aggregate` skips every non-number, so a sum over a text column is not wrong
 * so much as vacuous: it paints `SUM 0` under a column of names, and a control
 * that offers it teaches the reader something false about their data. Dates are
 * out for the same reason — they are stored as strings here and aggregate to
 * nothing. A column that ALREADY carries a total still shows it whatever its
 * type: the file is allowed to say things this menu would not have suggested.
 */
export const canTotal = (type: ColumnType): boolean =>
  type === 'number' || type === 'money' || type === 'percent'

/**
 * What the status bar says about the current view — the whole of it, so that
 * every caller says the same thing.
 *
 * It was one closure inside the filter menu, which is why it was right exactly
 * once: sort from a column header, switch sheets, or clear from the properties
 * panel and the label kept describing a view that had gone. "4 of 8 rows" was
 * observed sitting under a DIFFERENT SHEET. A readout that is right only when
 * you reached it through one particular door is worse than no readout, because
 * it is trusted.
 *
 * ROWS ARE ONLY COUNTED WHEN SOME ARE MISSING. An unfiltered sheet said "8 of 8
 * rows", which is true, uninformative, and trains people to stop reading the
 * line — so the count is reserved for the case it exists to report. A sort
 * hides nothing, so it says what it did instead, and a sheet that is both
 * filtered and sorted says both.
 *
 * `n` is the length of the view vector, or null when there is none.
 */
export function viewStatusText(
  n: number | null, all: number, sorts: Array<{ name: string; dir: 'asc' | 'desc' }>,
): string {
  const parts: string[] = []
  if (n !== null && n < all) {
    parts.push(t('{n} of {all} rows').replace('{n}', String(n)).replace('{all}', String(all)))
  }
  if (sorts.length) {
    parts.push(t('Sorted by {cols}', { cols: sorts.map((k) => `${k.name} ${k.dir === 'asc' ? '▲' : '▼'}`).join(', ') }))
  }
  return parts.join('  ·  ')
}

// --- the dataset's frontier --------------------------------------------------
//
// WHAT IS BELOW THE LAST ROW OF A DATASET? Exactly one row, and it is a control.
//
// The complaint this answers: an 8-row sheet had no row 9, ArrowDown from the
// last row did nothing, and the ruled lines under the total — which look
// exactly like empty spreadsheet rows — were BACKGROUND PAINT on `.dg-table`
// that selected nothing when clicked. So the grid looked like Excel's infinite
// canvas and behaved like a table, with nothing on screen saying which.
//
// REJECTED — real appendable empty rows past the data (Sheets' answer). It was
// the right answer when it was written down, and the spreadsheet kind
// (`kind: 'canvas'`) has since been built and IS that answer: unbounded, sparse,
// typed per cell, `=SUM(` anywhere. Giving the dataset a second unbounded
// frontier would leave two half-spreadsheets and would cost the dataset the one
// thing it is for. Every derived surface here is defined over "the rows there
// are": the order vector is a permutation of them, the footer is `SUBTOTAL` over
// them, `rid` identity anchors comments and per-cell formulas to them, the CRDT
// keys nodes by them, and export writes them as an xlsx ListObject. Twenty
// phantom rows would have to be excluded from every one of those, one by one,
// forever — and the first one missed is a wrong number that looks right.
//
// REJECTED — leaving the lattice and calling it decoration. That is the present
// state and it is the actual defect: a lie told in paint.
//
// CHOSEN — the frontier is honest in BOTH directions at once:
//   • the ruled lattice now STOPS at the last row (`paintEmptyGrid` clips both
//     background layers to the content height). Below it is plain background,
//     which is the truthful picture of "there is nothing there";
//   • and one real row sits at the bottom, a DOM row you can click, arrow onto
//     and type into. Typing appends a real row (`insertRowsAt`) and continues
//     the edit into it, so the universal gesture — click below the numbers,
//     type — now lands where the reader aimed instead of overwriting the last
//     data cell. `=SUM(D1:D8)` typed there becomes a per-cell formula on a real
//     row, which is what the reader meant.
//
// Excel agrees, and this is the same agreement that already governs the totals
// row: dash's dataset maps to an xlsx ListObject, and a ListObject does not
// have an infinite frontier either — it has ONE insert row that extends the
// table when you type in it.
//
// SUPPRESSED WHILE FILTERED. A blank row appended into a filtered view fails
// the filter and vanishes on the spot, which is a control that appears to do
// nothing. A SORT is fine and is allowed: `buildOrder` sinks blanks in both
// directions, so the new row lands at the bottom, where it was typed.

/**
 * Which VIEW ROW is the appender, or -1 when there is none.
 *
 * Pure, and exported, because this one number decides the selection's height,
 * the sizer's height, where the lattice stops and whether a keystroke appends —
 * five call sites that must not each re-derive it slightly differently.
 */
export function frontierRow(opts: {
  rows: number          // rowCount(sheet) — the rows the file has
  viewRows: number      // the order vector's length, or `rows` when there is none
  cols: number          // visible columns; a sheet with none has nothing to type into
  readOnly: boolean
}): number {
  if (opts.readOnly || opts.cols < 1) return -1
  if (opts.viewRows < opts.rows) return -1      // filtered: see above
  return opts.viewRows
}

// --- ARIA coordinates ---------------------------------------------------------
//
// THE GRID IS VIRTUALISED, so a painted row's position in the DOM is not its
// position in the sheet: about forty rows of a 5,000-row view exist at any
// moment. `aria-rowindex` must describe the FULL VIEW — that is the entire
// reason the attribute exists — and getting it wrong tells a screen-reader user
// that a 5,000-row sheet has 40 rows, which is worse than saying nothing at
// all, because it is a confident wrong answer.
//
// Both indices are 1-BASED and both count the furniture: row 1 is the column
// header, column 1 is the row-number gutter. So a body row at view index 0 is
// aria-rowindex 2, and the first data column is aria-colindex 2.

/** View row index (0-based) → `aria-rowindex`. Row 1 is the header. */
export const ariaRowIndex = (viewRow: number): number => viewRow + 2
/** Visible column index (0-based) → `aria-colindex`. Column 1 is the gutter. */
export const ariaColIndex = (visCol: number): number => visCol + 2

/**
 * `aria-rowcount` for a dataset — every row a reader can land on, header and
 * furniture included, whether or not it is in the DOM.
 *
 * The appender and the totals row are rows: they carry an `aria-rowindex`, so a
 * count that left them out would be smaller than the largest index in the grid,
 * which is the one arithmetic error a screen reader cannot recover from.
 */
export function ariaRowCount(
  viewRows: number, hasAppender: boolean, hasTotals: boolean,
): number {
  return 1 + viewRows + (hasAppender ? 1 : 0) + (hasTotals ? 1 : 0)
}

/** `aria-colcount`: the gutter, then the visible columns. */
export const ariaColCount = (visCols: number): number => 1 + visCols

/**
 * A SPREADSHEET REPORTS ITS SIZE AS UNKNOWN, which is what -1 means in ARIA.
 *
 * The canvas kind's extent is a frontier, not a fact: it grows with the cursor
 * and with the window, so `aria-rowcount="40"` would be announced as the size
 * of a sheet that is unbounded by definition, and would go stale on the next
 * scroll. -1 is the value ARIA defines for "the total is not known", and it is
 * the honest one here — the indices are still exact.
 */
export const ARIA_UNKNOWN = -1

/**
 * `null` MEANS THERE IS NO ANSWER, and that is the whole point of the type.
 *
 * This returned a plain number, so a total over nothing returned 0 — and 0 is a
 * value, drawn in the column's own format, indistinguishable from a real
 * result. Filter the starter sheet to a stage that matches no deal and the
 * footer said `sum £0` and `avg 0%` under an empty grid: a confident answer to
 * a question with no answer, which is the same failure as the footer that
 * ignored the filter (see `totalsRow`) wearing different clothes. Someone
 * filters to a rep with no closed deals and reads off a £0 pipeline.
 *
 * COUNT IS THE EXCEPTION and keeps returning a number: "how many did I see" has
 * the answer 0, truthfully, and an empty view honestly counts zero rows.
 *
 * NOT A CHANGE TO `SUM()`. Excel's SUM over an empty range is 0 and dash's
 * formula function agrees — that lives in `formula.ts` and is untouched. This
 * is the footer READOUT, where the reader cannot see the range and 0 is
 * therefore unreadable as "nothing to add up".
 */
export function aggregate(
  spec: TotalSpec,
  read: (i: number) => unknown,
  n: number,
  rows: number[] | null,
): number | null {
  let acc = 0
  const total = new Total()
  let seen = 0
  for (let j = 0; j < n; j++) {
    const v = read(rows ? rows[j] : j)
    if (typeof v !== 'number') continue
    seen++
    if (spec === 'min') acc = seen === 1 ? v : Math.min(acc, v)
    else if (spec === 'max') acc = seen === 1 ? v : Math.max(acc, v)
    else if (spec !== 'count') total.add(v)
  }
  if (spec === 'count') return seen
  if (!seen) return null
  return spec === 'min' || spec === 'max' ? acc : spec === 'avg' ? total.avg : total.sum
}

/** What a total with nothing to total looks like. One spelling, two readouts. */
export const NO_TOTAL = '—'

const isNumericType = (ty: string): boolean => ty === 'number' || ty === 'money' || ty === 'percent'

/**
 * Why a stored value does not belong in its numeric column, or null.
 * A string that is not blank is the case: it will be skipped by every
 * aggregate, and one that is no number turns any formula that reads it into
 * #VALUE!. Until this was marked, nothing on screen said so. (`2` as text too:
 * it looks like a number, and the sum below it is without it.)
 */
export function mistypedWhy(c: Column, v: unknown): string | null {
  if (!isNumericType(c.type) || c.formula) return null
  if (typeof v !== 'string' || v.trim() === '' || c.kind === 'link' || c.kind === 'multi') return null
  if (Number.isFinite(Number(v)) && !tooLong(v)) return t('Text here, so a sum leaves it out. Type it again to make it a number.')
  return t('Not a number — left out of totals, and a formula that reads it gives #VALUE!')
}

/** …and text in a column that dash called text by its first value (growth.ts), where it reads as a number: a sum leaves it out. */
export function uncountedWhy(c: Column, v: unknown): string | null {
  if (c.type !== 'text' || typeof c.seen !== 'string' || c.formula || typeof v !== 'string' || typeof coerceInput(undefined, v.trim())?.v !== 'number') return null
  return t('Text here, so a sum leaves it out. If it is a number, change the type of the column on its heading.')
}

// --- the spreadsheet kind (`kind: 'canvas'`) ---------------------------------
//
// A CANVAS SHEET IS UNBOUNDED, and that is the whole difference. A dataset ends
// where its data ends — `rowCount` is a fact about the file — so `=SUM(` below a
// column had nowhere to go, and the ruled lines the table path paints under the
// last row are BACKGROUND (`paintEmptyGrid`), a picture of rows that do not
// exist. Here the rows past the data are real: you can select them, type in
// them, and typing is what brings them into being.
//
// TYPED BY CELL, NOT BY COLUMN. There is no `Column`, so there is no column
// type to format against and no column formula to defer to. A cell's type is
// its value's (`canvasType`) plus its own optional `format`, which is exactly
// what `CanvasCell` has carried since commit one.
//
// SPARSE. `cells` holds only what somebody touched. A sheet with A1 and Z10000
// is two entries, and the frontier below is arithmetic, not storage — the whole
// claim of the kind (docs/dash-sheet-kinds.md, "Consequences worth stating").
//
// THE KEY IS AN A1 ADDRESS, not `cellformula.ts`'s `cellKey`. Those are two
// different keys for two different maps and both are already in this codebase:
//   • the DOCUMENT keys `cells` by A1 — `validate.ts` raises `bad-canvas-key`
//     for anything `parseRef` refuses, and `preview.ts` reads
//     `sheet.cells[`${colToLetters(c)}${r + 1}`]` to draw a thumbnail. Writing
//     `"3,7"` would fail dash's own validator on every sheet dash created and
//     thumbnail every spreadsheet blank.
//   • the COMPUTED-VALUE map is keyed by `cellKey(row, col)` — that is what
//     `recalcCells` returns, and `cellFormulaValue` already reads it that way.
// So both are used, unchanged, at the layer each belongs to.

/** Excel's bounds, and a1.ts cannot address past them (3 letters, 7 digits). */
export const CANVAS_MAX_ROWS = 1_048_576
export const CANVAS_MAX_COLS = 16_384
/** How far past the used range (and past the cursor) the sheet is ruled. */
const FRONTIER_ROWS = 20
const FRONTIER_COLS = 4
/** A column with no stored width. Sheets' default; Excel's is 64px. */
const CANVAS_COL_W = 100
/** No column is made wider than this for what is typed in it. */
const WIDEN_MAX = 300
const MIN_COL_W = 32
const MIN_ROW_H = 14

import { canvasKey, canvasPos, canvasShown, canvasType, canvasUsed } from './canvascell.ts'
export { canvasKey, canvasPos, canvasShown, canvasType, canvasUsed }

/** Two grids on one page must not share a `aria-describedby` target. */
let DESC_SEQ = 0


/**
 * What the user typed, as a stored value — `canvasCellEdit`'s value, alone.
 *
 * This used to be its own, DELIBERATELY NARROW reader: a number only when the
 * whole field was bare digits, so `15%`, `$5` and `2026-03-04` were all stored
 * as text, on the argument that turning `50%` into 0.5 "invents a format".
 * Review finding 3.1 measured what that cost: the formula engine then read the
 * TEXT "15%" as 15, so `=SUM` over 10, $5 and 15% said 30 where every other
 * spreadsheet says 15.15. Typing now goes through cellprops.ts `coerceInput`,
 * whose header states the rules (a MARK makes a format; an unambiguous date is
 * read; `3/4/2026` is still refused).
 */
export function canvasValue(text: string): unknown {
  const s = text.trim()
  if (s === '') return ''
  return coerceInput(undefined, s)?.v ?? s
}

/**
 * Writing `text` into a cell: the cell to store, or `null` to REMOVE the key.
 *
 * Null rather than `{}`, and this is the sparseness promise kept at the one
 * place it can be broken. Clearing forty cells that were never written must
 * leave the file exactly as it found it, or a Delete over an empty selection
 * grows the document — silently, and forever, since nothing later would ever
 * remove them.
 *
 * A cell's STYLE outlives its contents: clearing a bolded red cell leaves the
 * bold and the red, exactly as `clearSelection` on the table side keeps
 * everything but `f`. And a value and a formula are alternatives — writing one
 * drops the other, because a file that carries a number beside the formula that
 * produced it can carry a number that disagrees with it.
 *
 * The rules for what a typed field IS — percent, currency, accounting
 * negatives, dates, the apostrophe, the Text format — are cellprops.ts's
 * `coerceInput`, which this is now a name for.
 */
export function canvasCellEdit(prev: CanvasCell | undefined, text: string): CanvasCell | null {
  return coerceInput(prev, text)
}

/**
 * Writing an already-TYPED value (a paste from this grid, a fill): a number or
 * a boolean is stored as it is, never printed and re-read — printing 1.234 and
 * reading it back as a German typist would is 1234. Strings go through typing.
 */
export function canvasCellPut(prev: CanvasCell | undefined, val: unknown): CanvasCell | null {
  if (typeof val === 'number' || typeof val === 'boolean') {
    const rest = { ...withoutContent(prev) } as CanvasCell
    return { ...rest, v: val }
  }
  return coerceInput(prev, val == null ? '' : String(val))
}

/**
 * Why a typed spreadsheet formula is REFUSED, in the reader's language — or
 * null when it parses. Exported for the rig; the two editors are its callers.
 */
export function formulaRefusal(src: string): string | null {
  const p = cellFormulaProblem(src)
  if (!p) return null
  if (p.code === 'unclosed') return t('There’s a problem with this formula: a bracket is opened and never closed.')
  if (p.code === 'incomplete') {
    return t('There’s a problem with this formula: it ends after “{near}”, where a value is missing.', { near: p.near })
  }
  return t('There’s a problem with this formula: “{near}” cannot go there.', { near: p.near })
}

/** Is `3 Mar 26` a day in this cell? Where nothing says what it holds, and where it shows days. */
const typedAsDay = (had: CanvasCell | undefined): boolean => { const kind = had?.format ? classifyFormat(had.format).kind : null; return kind === null || ((kind === 'date' || kind === 'datetime') && !isSystemDate(had!.format)) }

/** Clearing a cell — the same rule, with no text to store. */
/** Does a dataset per-cell override own the value drawn — a formula or a
 *  stored value — so the data column underneath is not what is shown? */
const goneText = (): string => t('This cell was deleted while you were typing. Copy your text if you need it.')
const loneText = (): string => t('Typed over this column’s formula. Delete it to calculate this cell again.')
/** Text for a line that does not wrap: a line break is a space, and spaces are all kept. */
const oneLine = (s: string): string => s.replace(/\r\n|[\r\n]/g, ' ')
const overOwnsValue = (over: CellOverride | undefined): boolean =>
  !!over && (over.f !== undefined || 'v' in over)

export const canvasCellClear = (prev: CanvasCell | undefined): CanvasCell | null =>
  canvasCellEdit(prev, '')

/** Does this sheet hold any formula at all? Skips the recalculation if not. */
export function canvasHasFormulas(sheet: CanvasSheet): boolean {
  for (const k in sheet.cells) {
    const f = sheet.cells[k]?.f
    if (typeof f === 'string' && f !== '') return true
  }
  return false
}


export const canvasAlign = (cell: CanvasCell | undefined, v: unknown): string =>
  (ALIGNS as readonly unknown[]).includes(cell?.align) ? cell!.align! : ((cell?.format === DATE_PATTERN && typeof v === 'string') || isTemporal(v)
    ? 'right'                  // a date is a quantity of days: it sits with the numbers
    : alignFor(canvasType(v)))

interface RowSizes { top: (i: number) => number; height: (i: number) => number; total: number; first: (y: number) => number }
const NO_PIN = { cls: '', st: '' }

/** the tables that a free cell is below, and beside */
interface NextTo { below: string[]; right: string[] }
export class Grid {
  private host: HTMLElement
  private store: Store
  /** Data ▸ Group's bar beside the row numbers / above the letters (outlinebar.ts) */
  private olBar!: OutlineBar
  private sheetId: string
  private scroller!: HTMLElement
  private table!: HTMLElement
  private get editing(): { rid: number; col: string } | null { return this.editing_ }
  private set editing(e) { this.editing_ = e; this.typing() }
  private editing_: { rid: number; col: string } | null = null
  /** Somebody begins to type here, or has done (said when what they typed is written). */
  onTyping?: (on: boolean) => void
  get busyTyping(): boolean { return !!(this.editing_ || this.cvEditing_) }
  private typing(): void {
    if (this.editing_ || this.cvEditing_) this.onTyping?.(true)
    else queueMicrotask(() => { if (!this.editing_ && !this.cvEditing_) this.onTyping?.(false) })
  }
  /**
   * The canvas cell being edited. A separate field because the table path keys
   * an edit by (rid, colId) and a canvas sheet has neither — and because both
   * guards have to be checked before a keystroke is treated as navigation.
   */
  /** `pt`: the record and column of a placed table, which may move while it is typed in */
  private get cvEditing(): { row: number; col: number; near?: NextTo; pt?: { table: string; rid: number; col: string } } | null { return this.cvEditing_ }
  private set cvEditing(e) { this.cvEditing_ = e; this.typing() }
  private cvEditing_: { row: number; col: number; near?: NextTo; pt?: { table: string; rid: number; col: string } } | null = null
  /** The canvas sheet's used range, recomputed on `doc` and not on every scroll. */
  private cvUsed = { rows: 0, cols: 0 }
  /** rows that are higher for what is in them */
  private fits: ReadonlyMap<number, number> = new Map()
  /** Does the spreadsheet hold any cell at all? Cached with `cvUsed`. */
  private cvAny = false
  private cvDirty = true
  /** Tables placed on the grid on screen (placedgrid.ts), and what their cells
   *  show — recomputed with the used range, never per scroll. */
  private placed: Judged[] = []
  private placedVal: ((r: number, c: number) => unknown) | null = null
  private sort: { col: string; dir: 'asc' | 'desc' } | null = null
  /** formula columns, recomputed on every document change. Never stored: the
   *  document holds the EXPRESSION, and the values are derived from it, so a
   *  file cannot carry a number that disagrees with its own formula. */
  computed = new Map<string, Vec>()
  cycles: string[] = []
  /** per-cell formula results, keyed by CANONICAL position (see cellformula.ts) */
  private cellValues: ReadonlyMap<string, unknown> = EMPTY_CELLS
  /** Where each HYPERLINK cell points, unvalidated — see `cvLinkAt`. */
  private cellLinks: ReadonlyMap<string, string> = EMPTY_LINKS
  /** `=SPARKLINE(...)` cells → what they draw (sparkline.ts); undefined = none */
  private cellSparks: ReadonlyMap<string, SparkSpec> | undefined
  /** drawn sparklines by size and spec, cloned on paint — see `drawSparks` */
  private sparkCache = new Map<string, SVGSVGElement>()
  private sparkKeys = new WeakMap<SparkSpec, string>()
  /** the selection model — visible positions, never rids (see select.ts) */
  sel!: Selection
  filters: ColumnFilter[] = []
  sorts: Array<{ col: string; dir: 'asc' | 'desc' }> = []
  /** conditional-format styles for the painted window, keyed colId */
  private styles = new Map<string, Array<CellStyle | null>>()
  /** the find bar — see the constructor for why the grid owns it */
  finder!: FindUI
  /**
   * Find's matches on THIS sheet, as `row:col` in VISIBLE coordinates.
   *
   * Visible, not rid, because that is what a paint indexes by — and because
   * the marks have to move with the view: filter the sheet and the same cell is
   * on a different row, so a rid-keyed mark would light the wrong row.
   */
  private findHits = new Set<string>()
  private findCur = ''
  /** "Show changes" (cellhistoryui.ts): A1 keys per spreadsheet id that differ
   *  from a kept version. View state, never the document's. */
  private changeMarks: ReadonlyMap<string, ReadonlySet<string>> | null = null
  onSelectionChange?: (summary: string, ref: string, value: string) => void
  onContextMenu?: (row: number, col: number, x: number, y: number) => void
  onFilterMenu?: (colId: string, x: number, y: number) => void
  /**
   * THE TWO GUTTERS, right-clicked. Separate hooks from `onContextMenu`, and
   * deliberately so: the cell menu is a menu about a CELL and these are menus
   * about a whole row and a whole column, which is the distinction Excel makes
   * and the reason a hand goes to the gutter in the first place. One shared
   * hook would have meant one menu, and a menu offering "Fill down" for a row
   * or "Insert row above" for a column is the same silence in a longer form.
   *
   * The column hook carries the column ID, not the visible index: `ci` counts
   * SHOWN columns and every structural op counts all of them, so a sheet with
   * one hidden column would insert against the wrong one.
   */
  onRowMenu?: (row: number, x: number, y: number) => void
  onColMenu?: (colId: string, x: number, y: number) => void
  /**
   * A SPREADSHEET's right-click — cell, row gutter or column letter. One hook
   * with a `where`, not the three above: those carry dataset coordinates (a
   * canonical row, a column ID) that a grid does not have. By the time it
   * fires, the selection already covers what was clicked, so the menu reads
   * its rows and columns straight off `sel.bounds()`.
   */
  onCanvasMenu?: (where: 'cell' | 'row' | 'col', x: number, y: number) => void
  /**
   * The `+` at the right end of the header strip — the column counterpart of
   * the appender row. Routed out rather than handled here because a new column
   * needs a NAME, and asking for one is the app's dialog, not the grid's.
   */
  onAddColumn?: () => void
  /**
   * Something the grid did that the reader has to be told about, in the words
   * the grid chose. Appending a row is the whole of it today: what happened to
   * the formulas in that row is a fact only `appendRows` knows.
   */
  onNotice?: (messages: string[]) => void
  /**
   * A footer cell was clicked — the totals row is the CONTROL now.
   *
   * The rect, not a point: this menu opens from the bottom of the window, so
   * the thing placing it has to know the whole cell in order to flip the menu
   * above it. panels.ts answers this, because panels.ts is where a total is
   * written (`totalsPatch`), and a second writer of one model field is how the
   * two ways of setting it start to disagree.
   */
  onTotalsMenu?: (colId: string, rect: DOMRect) => void
  /** The status bar's description of the view — see `viewStatusText`. */
  onViewChange?: (text: string) => void
  /** set by the app so a type change can be routed through one place. The
   *  table is the one the chip sits on: the sheet shown, or one placed on it. */
  onRetype?: (table: TableSheet, col: Column, x: number, y: number) => void
  /** right-click (or the menu key) on a placed table's name tab: Convert to range lives there */
  onPlacedMenu?: (tableId: string) => void
  /** double-clicking a computed cell edits the FORMULA, not the value */
  onEditFormula?: (col: Column, table: TableSheet, typed?: string) => void

  constructor(opts: GridHost) {
    this.host = opts.el
    this.store = opts.store
    this.sheetId = opts.sheetId
    this.sel = this.freshSelection()
    this.build()
    // FIND IS THE GRID'S, and it is mounted here rather than from main.ts for
    // one reason: the reason find exists is that this grid is WINDOWED. The
    // browser's ⌘F searches the ~55 rows that happen to be in the DOM and
    // reports "not found" for values that are in the file, so a windowed grid
    // that does not claim ⌘F is a grid that lies. Owning it here means no
    // build of dash can ship the window without the search that makes it
    // honest. (find.ts claims the keystroke in the CAPTURE phase, exactly as
    // help.ts claims '?'; select.ts is still the one place that says what the
    // key MEANS.)
    this.finder = mountFind({
      store: this.store, grid: this, el: this.host, coerce: coerceForColumn,
      how: {
        value: (text, col) => typedValue(this.asDay(text, col), col),
        read: (sheet, had, text) => this.keyedCell(had, text, sheet.id === this.sheetId),
        wrong: (f) => formulaRefusal(f) !== null,
      },
    })
    this.store.on('doc', () => {
      // The next edit ends the copy marks, as in every spreadsheet: what the
      // ants outline is "what a paste would bring", and an edit (a paste
      // included) is the moment that stops being a promise worth drawing.
      // (a row somebody else puts in is not one: `linesMoved` moves them)
      if (!this.keepMark) this.copyMark = null
      this.keepMark = false
      // The workbook was swapped (loadDoc, a restored version, a peer's
      // snapshot) and the sheet on screen is not in the new one: every read
      // below would throw, and take the load down with it.
      const now = this.store.doc.sheets.find((s) => s.id === this.sheetId)
      if (now?.kind !== 'table' && now?.kind !== 'canvas') {
        const next = firstDrawable(this.store.doc)
        const open = this.editing || this.cvEditing ? this.table.querySelector<HTMLElement>('.dg-editing') : null, text = open?.textContent ?? ''
        if (open) open.onblur = null
        this.onSheetGone?.()
        if (next) { this.setSheet(next.id); if (open) this.onEditLost?.('sheet', text); return }
      }
      // A canvas sheet has no order vector and no columns to count — its extent
      // comes out of its own keys, and `paintCanvas` sizes the selection from
      // it. All this listener owes it is "the cells changed, look again".
      // …and ANNOUNCE. The formula bar is written only from a selection change,
      // so a document swapped underneath the grid (an agent's `loadDoc`, a
      // recovery, an undo of the edit the bar is describing) left the bar
      // holding the OLD sheet's cell — observed reading "North" over an empty
      // spreadsheet. The value under the cursor is a fact about the document,
      // so it is re-read whenever the document changes.
      if (this.canvas) { this.followRecord(); this.cvDirty = true; this.paint(); this.announce(); return }
      // A structural edit invalidates the order VECTOR: it holds row indices,
      // and insert/delete renumber the rows underneath them. Leaving it alone
      // left the grid drawing blanks and rows in an order matching nothing.
      // …and a derived sheet's rows change whenever its SOURCE does.
      // THE LINE FOR A NEW ROW STAYS THAT LINE. A colleague adds a row, and its number is that of their row now: what was typed
      // here next was written over theirs. (asked first: `applyView` draws)
      const onNew = this.store.fromOthers && this.newRowAt >= 0 && this.sel.cursor.row === this.newRowAt && !this.sel.isRange()
      if (this.store.lastTouched.structural || this.store.lastTouched.all || isDerived(this.store.doc.sheets.find((x) => x.id === this.sheetId))) this.applyView()
      const front = this.frontier(), follow = onNew && front >= 0 && front !== this.sel.cursor.row
      this.sel.resize(this.selRows(), cols(this.sheet).length)
      if (follow) this.sel.moveTo(front, this.sel.cursor.col)
      this.mistyped.clear()   // counts are a fact about the document; re-derive after any change
      this.paint()
      // …AND ANNOUNCE HERE TOO. The paragraph above says why the formula bar is
      // re-read on every document change — and then applied it to the canvas
      // branch only. On a dataset, paste six cells over D1:E3 and the cell
      // read £9,100, the model held 9100, and the formula bar still said 12400
      // until the cursor moved. Two readouts on one screen disagreeing, and
      // the wrong one was the editable one.
      this.announce()
    })
    this.store.on('view', () => this.paint())
    this.store.widening = (patches) => this.widening(patches)
    this.store.stillNeeds = (p, step) => this.stillNeeds(p, step)
    this.pressed()
  }

  /** The widths that this window gave by itself. One of them may grow again; any other that is stored was chosen by somebody. */
  private readonly widened = new Map<string, number>()
  /**
   * NO COLUMN MOVES UNDER A FINGER. A press closes the editor, and a column that got wider by that was gone from under the pointer: the
   * right-click, the drag or the second press of a double-click then found the neighbour. What is entered during a press waits until half a second after it.
   */
  private pressed(): void {
    if (typeof window === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const down = (): void => { clearTimeout(timer); this.store.held = true }
    const up = (): void => { clearTimeout(timer); this.store.held = false; timer = setTimeout(() => this.store.release(), 500) }
    for (const k of ['pointerdown', 'mousedown', 'touchstart']) window.addEventListener(k, down, { capture: true, passive: true })
    window.addEventListener('mouseup', up, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', (e) => { if (e.pointerType === 'mouse') up() }, true)
    for (const k of ['touchend', 'touchcancel'] as const) window.addEventListener(k, (e) => { if (!e.touches.length) up() }, { capture: true, passive: true })
    // (released where no event came from: another window, a menu of the system)
    window.addEventListener('pointermove', (e) => { if (this.store.held && e.pointerType === 'mouse' && e.buttons === 0) up() }, { capture: true, passive: true })
    window.addEventListener('keydown', () => { if (!this.editing && !this.cvEditing) this.store.release() }, true)
  }
  /** Does anything else in that column need the width that an undo would take away? (`gone`: what the undo itself takes back) */
  private stillNeeds(p: Patch, step: readonly Patch[]): boolean {
    const cv = this.canvas, all: Patch[] = [], skip = new Set<string>()
    for (const q of step) {
      if (q.op === 'setCanvasCells') for (const k in q.cells) skip.add(`${q.sheet} ${k}`)
      else if (q.op === 'setCells') for (const r of q.rids) skip.add(`${q.sheet} ${q.col}:${r}`)
      else if (q.op === 'setOverrides') for (const k of q.keys) skip.add(`${q.sheet} ${k}`)
      else if (q.op === 'deleteRows') for (const r of q.rids) skip.add(`${q.sheet} :${r}`)
      else if (q.op === 'removeColumn') skip.add(`${q.sheet} ${q.col}:`)
      else if (q.op === 'setColumn' && !q.fits && ['format', 'type', 'kind', 'formula'].some((k) => k in q.patch)) return false
    }
    if (p.op === 'setCanvasSizes' && cv && p.sheet === cv.id) {
      const letters = Object.keys(p.cols ?? {}).filter((k) => (p.cols?.[k] ?? CANVAS_COL_W) < (cv.cols?.[k] ?? CANVAS_COL_W)) // (one that a redo makes wider is no question)
      if (!letters.length) return false
      all.push({ op: 'setCanvasCells', sheet: cv.id, cells: Object.fromEntries(Object.entries(cv.cells).filter(([k]) => letters.includes(k.replace(/\d+$/, '')) && !skip.has(`${cv.id} ${k}`))) })
      for (const j of this.placed) for (const c of j.table.columns) all.push({ op: 'setColumn', sheet: j.table.id, col: c.id, patch: { format: c.format } })
      return letters.some((k) => [...this.narrow(all, (x) => x === k, p.cols?.[k] ?? CANVAS_COL_W, skip).keys()].length > 0)
    }
    if (p.op !== 'setColumn' || p.sheet !== this.sheetId) return false
    const w = colW({ w: p.patch.w })
    return w < colW(this.sheet.columns.find((c) => c.id === p.col)) && this.narrow([{ op: 'setColumn', sheet: p.sheet, col: p.col, patch: { format: '' } }], (k) => k === p.col, w, skip).size > 0
  }
  /**
   * The columns that are too narrow for a number or a day that was just typed, pasted or given a format here, as wide as it needs
   * (store.ts `widening`): `####` is no answer to somebody who types a date. Only what the edit names is looked at, so a result that
   * grows later is `####`, as in Excel; so is what needs more than WIDEN_MAX.
   */
  private widening(patches: readonly Patch[]): Patch[] {
    if (!this.host.isConnected || this.showFormulas) return []
    const id = this.sheetId, need = this.narrow(patches, (key, w) => w === undefined || w === null || this.widened.get(`${id}!${key}`) === w)
    if (!need.size) return []
    const s = this.canvas ? null : cols(this.sheet)
    const out: Patch[] = s ? [...need].map(([ci, w]) => ({ ...resizeColumn(this.sheet, s[ci].id, w), fits: true }) as Patch)
      : [{ op: 'setCanvasSizes', sheet: id, cols: Object.fromEntries([...need].map(([c, w]) => [colToLetters(c), w])), fits: true } as Patch]
    if (protectionHits(this.store.doc, out).length) return []
    for (const [c, w] of need) this.widened.set(`${id}!${s ? s[c].id : colToLetters(c)}`, w)
    return out
  }
  /** The columns too narrow for what the patches wrote, and the width each needs. `at`: were they that wide. `skip`: not these cells. */
  private narrow(patches: readonly Patch[], free: (key: string, w: unknown) => boolean, at?: number, skip?: ReadonlySet<string>): Map<number, number> {
    const need = new Map<number, number>(), cv = this.canvas, id = this.sheetId
    const left = (t: TableSheet, col: string, r: number): boolean => !skip?.size || ![`${col}:${ridForDataRow(t, r)}`, `:${ridForDataRow(t, r)}`, `${col}:`].some((k) => skip.has(`${t.id} ${k}`))
    /** (`px`: what the cell has now; `more`: what of it is not for the text) */
    const look = (c: number, v: unknown, col: Pick<Column, 'type' | 'format'> & { kind?: Column['kind'] }, text: () => string, bold: Face, px: number, more: number, tight: boolean): void => {
      if (v === null || v === undefined || v === '' || typeof v === 'boolean' || isErr(v)) return
      const all = text(), fit = inRoom(this.table, v, col, all, Math.max(px, need.get(c) ?? 0) - more, bold, tight)
      if (fit.whole === undefined || !/^#+$/.test(fit.text)) return
      const w = Math.ceil(widthOf(this.table, all, bold)) + 18 + more
      if (w <= WIDEN_MAX) need.set(c, w)
    }
    /** the rows of a dataset that an edit says something about; of a whole long column some, and its largest and smallest number */
    const rowsIn = (p: Patch, t: TableSheet, c: Column, at: (r: number) => unknown): number[] => {
      if (p.op === 'setCells' && p.col === c.id || p.op === 'insertRows' && p.values?.[c.id]) return p.rids.map((r) => dataRow(t, r)).filter((r) => r >= 0)
      if (p.op === 'setOverrides') return p.keys.filter((k) => k.slice(0, k.lastIndexOf(':')) === c.id).map((k) => dataRow(t, Number(k.slice(k.lastIndexOf(':') + 1)))).filter((r) => r >= 0)
      if (!(p.op === 'setColumn' && p.col === c.id && ['type', 'kind', 'format', 'formula'].some((k) => k in p.patch) || p.op === 'addColumn' && p.column.id === c.id)) return []
      const n = rowCount(t), by = Math.max(1, Math.ceil(n / 2_000)), out: number[] = []
      let lo = -1, hi = -1, least = Infinity, most = -Infinity
      for (let r = 0; r < n; r++) { if (r % by === 0) out.push(r); if (by === 1) continue; const v = at(r); if (typeof v === 'number') { if (v < least) { least = v; lo = r } if (v > most) { most = v; hi = r } } }
      return [...out, lo, hi].filter((r) => r >= 0)
    }
    if (cv) {
      const ms = this.cvMerges(cv), list = filterOf(cv), rules = canvasRules(cv)
      const open = (c: number): boolean => this.canvasColW(cv, c) > 0 && free(colToLetters(c), cv.cols?.[colToLetters(c)])
      for (const p of patches) {
        if (p.op === 'setCanvasCells' && p.sheet === id) for (const k in p.cells) {
          const pos = p.cells[k] ? canvasPos(k) : null, cell = pos ? cv.cells[k] : undefined
          if (!pos || !cell || !open(pos.col) || isCheckCell(cell) || (this.placed.length && placedHit(this.placed, pos.row, pos.col)) || (ms.length && mergeAt(ms, pos.row, pos.col))) continue
          const v = this.cvValueAt(pos.row, pos.col), rule = rules.length ? canvasRuleAt(rules, pos.row, pos.col) : null, chip = !!rule && hasDropdown(rule)
          const head = !!list && pos.row === list.r0 && pos.col >= list.c0 && pos.col <= list.c1
          look(pos.col, v, { type: 'number', format: cell.format }, () => oneLine(canvasShown(cell, v)), faceCss(cell), at ?? this.canvasColW(cv, pos.col), (chip ? CHIP : 0) + (head ? 16 : 0) + edgeRoom(cell.border) + 1, !chip && !head)
        }
        for (const j of this.placed) if ('sheet' in p && p.sheet === j.table.id) for (let c = j.rect.c0; c <= j.rect.c1; c++) {
          const col = placedHit(this.placed, j.rect.r0, c)?.col
          if (!col || !open(c)) continue
          const read = (r: number): unknown => this.cvValueAt(j.rect.r0 + 1 + r, c)
          for (const r of rowsIn(p, j.table, col, read)) if (left(j.table, col.id, r)) { const v = read(r); look(c, v, col, () => formatValue(v, col), false, at ?? this.canvasColW(cv, c), 0, false) }
        }
      }
      return need
    }
    const s = this.store.doc.sheets.find((x): x is TableSheet => x.id === id && x.kind === 'table')
    if (!s) return need
    cols(s).forEach((c, ci) => {
      if (!free(c.id, c.w)) return
      const comp = this.computed.get(c.id), own = (r: number): CellOverride | undefined => s.cells?.[`${c.id}:${ridForDataRow(s, r)}`], chip = columnRule(c)?.kind === 'list'
      const read = (r: number): unknown => { const fv = this.cellFormulaValue(r, c.id), o = own(r); return fv !== undefined ? fv : o && 'v' in o ? o.v : comp ? comp[r] : readCell(s.data[c.id], r) }
      for (const p of patches) if ('sheet' in p && p.sheet === id) for (const r of rowsIn(p, s, c, read)) if (left(s, c.id, r)) {
        const v = read(r), icon = !!this.styles.get(c.id)?.[r]?.icon
        look(ci, v, c, () => formatValue(v, c), faceCss(own(r), IN_ROW), at ?? colW(c), (chip ? CHIP : 0) + (icon ? 14 : 0) + 1, !chip && !icon)
      }
    })
    return need
  }

  /** `store.redraw`, and the cells of a spreadsheet are read again. */
  recalculated(): void { this.cvDirty = true; this.store.redraw(); this.announce() }

  /**
   * The patch that keeps every cell formula pointing at the right cells after
   * `count` rows or columns are inserted at canonical index `at` (removed, if
   * negative). Returns nothing when no formula moved.
   *
   * This must be committed IN THE SAME step as the structural patch. Two steps
   * would put a document on screen — and on the undo stack, and over collab —
   * in which the rows have moved and the formulas have not, which is a workbook
   * of wrong numbers that each look perfectly reasonable.
   */
  shiftFormulas(axis: 'row' | 'col', at: number, count: number): Patch[] {
    // EVERY SHEET, not just this one: `=SUM(Pipeline!D1:D8)` on Scratch names rows on
    // Pipeline, so a row inserted there moves it as it moves Pipeline's own formulas.
    return shiftTableRefs(this.store.doc, this.sheet, axis, at, count)
  }

  /**
   * A VISIBLE row index → the sheet's own row index.
   *
   * These are the same number until somebody sorts or filters, and then they
   * are not. Every structural op in rowcol.ts takes a CANONICAL index — it has
   * to, because a document edit cannot be expressed in one reader's view — so
   * anything acting on "the row the user clicked" has to convert here first.
   * It did not, and right-clicking the top row of a Value-sorted grid and
   * choosing Delete row deleted a DIFFERENT row: measured, £22,750 selected and
   * £12,400 destroyed, with the re-sorted view hiding the evidence.
   */
  canonicalRow(visible: number): number {
    const rid = ridAt(this.store, this.sheet, visible)
    return rid < 0 ? -1 : dataRow(this.sheet, rid)
  }

  /** …and back: where a row is on screen, -1 when it is filtered out. */
  visibleRow(rid: number): number {
    const s = this.sheet, d = dataRow(s, rid), order = this.store.order[s.id]
    return d < 0 ? -1 : order ? order.indexOf(d) : d
  }

  /** Fires whenever the grid points at a different sheet — the sheet list follows it. */
  onSheetChange?: (id: string) => void

  /** Point the grid at a different sheet — an import adds one and shows it. */
  /** The id of the sheet on screen, whatever its kind — `sheet` narrows to a
   *  table and throws on a spreadsheet, which is not what a caller asking
   *  "which tab am I on" wants. */
  showingId(): string { return this.sheetId }

  setSheet(id: string): void {
    // ANY OPEN MENU BELONGS TO THE SHEET YOU WERE ON. A column menu is about a
    // column, and after this line that column may not exist — switching from a
    // dataset to a spreadsheet left "Sort A → Z / Hide this column / Freeze up
    // to this column" hanging over a sheet that has no columns at all, still
    // wired to the sheet behind it. Measured in a browser after both menus
    // landed; neither rig could see it, because each mounts one sheet.
    document.querySelector('.dx-pop')?.remove()
    // A sheet this grid cannot draw (a pivot, a kind of a later version) is not gone to: a comment on one led here, and nothing was drawn any more.
    const to = this.store.doc.sheets.find((s) => s.id === id)
    if (to && to.kind !== 'table' && (to.kind as string) !== 'canvas') return
    // What is being typed belongs to the sheet that is left.
    if (id !== this.sheetId) { if (!this.store.doc.sheets.some((s) => s.id === this.sheetId)) this.onSheetGone?.(); else if (this.leaveBar?.() === false) return }
    if ((this.editing || this.cvEditing) && this.store.doc.sheets.some((s) => s.id === this.sheetId)) {
      this.table.querySelector<HTMLElement>('.dg-editing')?.onblur?.(new FocusEvent('blur'))
      // Refused (`=A11+`): it says why, and the sheet stays until it is put right, as in Excel.
      if ((this.editing || this.cvEditing) && id !== this.sheetId && this.table.querySelector('.dg-editing.dv-refused')) return
    }
    this.dropRefusalTip()
    this.sheetId = id
    this.sort = null
    this.filters = []
    this.sorts = []
    this.scroller.scrollTop = 0
    this.scroller.scrollLeft = 0
    this.cvDirty = true
    this.cvEditing = null
    this.editing = null
    this.composing = false
    this.sel = this.freshSelection()
    this.findHits.clear()
    this.findCur = ''
    // THE ORDER VECTOR IS PART OF THE VIEW, and clearing `filters`/`sorts`
    // without it left the other half behind: come back to a sheet you had
    // filtered and `store.order[id]` still hid the rows, under a filter menu
    // that said nothing was set. Everything downstream reads that vector — the
    // footer totals, the chart, Find — so they all agreed with each other and
    // all were wrong together. `applyView` derives it from the (now empty)
    // filters and sorts, which is the one place that decides what it should be.
    this.applyView()
    this.paint()
    this.onSheetChange?.(id)
    // NOT through `onSheetChange`: panels.ts and comments.ts both CHAIN that
    // callback, and a third subscriber assigned from here would either be
    // overwritten by them or overwrite one of them depending on mount order.
    // Find is the grid's own, so the grid calls it directly.
    this.finder?.sheetChanged()
  }

  /**
   * The DATASET on screen.
   *
   * It still throws for anything else, and that is not an oversight now that a
   * second kind renders. Half the app is written against `TableSheet` — column
   * types, the filter menu, the totals row, the chart binding — and every one of
   * those callers already guards this in a `try`, reading the throw as "not a
   * sheet I can describe" (panels.ts `currentSheet`, comments.ts `sheet`,
   * tabs.ts `showing`). Widening it to return a `Sheet` would turn each of those
   * guards into a silent wrong answer about a sheet with no columns.
   */
  get sheet(): TableSheet {
    const s = this.store.doc.sheets.find((x) => x.id === this.sheetId)
    if (!s || s.kind !== 'table') throw new Error('grid needs a table sheet')
    // A DERIVED sheet (a query result) is drawn as its pipeline computes it
    // NOW, not as its stored last-known values — derived.ts. Identity otherwise.
    return liveSheet(this.store, s)
  }

  /** The sheet on screen WHATEVER its kind. Throws only if it has gone. */
  get anySheet(): Sheet {
    const s = this.store.doc.sheets.find((x) => x.id === this.sheetId)
    if (!s) throw new Error(`grid points at no sheet ${this.sheetId}`)
    return s
  }

  /** The SPREADSHEET on screen, or null when a dataset is showing. */
  get canvas(): CanvasSheet | null {
    const s = this.store.doc.sheets.find((x) => x.id === this.sheetId)
    return s && s.kind === 'canvas' ? s : null
  }

  /** Is this grid showing a spreadsheet? The branch every shared verb takes. */
  get isCanvas(): boolean { return this.canvas !== null }

  /**
   * The columns a reader can SEE, in the order the header draws them.
   *
   * Every `ci` in this file counts these and not `sheet.columns`, and the two
   * differ the moment a column is hidden. Exported as a method so the menus
   * (gridmenu.ts) index the same list the header does rather than keeping a
   * second copy of the hidden-column rule.
   */
  visibleColumns(): Column[] { return cols(this.sheet) }

  /** A selection sized to whichever kind is on screen. */
  private freshSelection(): Selection {
    const cv = this.canvas
    if (cv) {
      const e = this.canvasExtent(cv, { row: 0, col: 0 })
      return new Selection(e.rows, e.cols)
    }
    return new Selection(rowCount(this.sheet), cols(this.sheet).length)
  }

  private head!: HTMLElement
  private foot!: HTMLElement
  /** `.dg-table` — the element carrying `role="grid"` and the aria counts. */
  private gridEl!: HTMLElement
  /** `.dg-note` — the empty state, a sibling of the grid. See `paintNote`. */
  private noteEl!: HTMLElement
  /** the visually-hidden span the grid is `aria-describedby` */
  private descEl!: HTMLElement

  /**
   * Header and totals are in normal FLOW and stick to the scroller; only the
   * body rows are absolutely positioned, inside a sizer between them.
   *
   * Mixing the two in one stacking context was the first attempt and it hid
   * the first two rows behind the header — `position: sticky` resolves against
   * the scroll container, and an absolutely-positioned sibling at `top: 0`
   * lands underneath it.
   */
  private build(): void {
    // ARIA STRUCTURE, declared once here rather than re-stamped by every paint:
    // `grid` → `row` (the header) / `rowgroup` (the windowed body) / `row` (the
    // totals). The sizer has to carry `rowgroup` because it sits BETWEEN the
    // grid and its rows, and a `grid` whose children are plain divs is a grid
    // with no rows in it as far as assistive technology is concerned.
    //
    // `.dg-desc` is the view status — "4 of 8 rows · Sorted by Value ▼" — in a
    // visually-hidden span the grid POINTS AT with `aria-describedby`. It is
    // deliberately NOT a live region: the line changes on every sort, filter,
    // sheet switch and structural edit, and a polite live region would read the
    // row count over the top of whatever the reader was actually doing. Pointed
    // at, it is read when the grid is entered and whenever the reader asks —
    // which is when a description is wanted and not before.
    const descId = `dg-desc-${++DESC_SEQ}`
    this.host.innerHTML =
      '<div class="dg-scroll" tabindex="-1">' +
      `<div class="dg-table" role="grid" aria-describedby="${descId}">` +
      '<div class="dg-head-row" role="row" aria-rowindex="1"></div>' +
      '<div class="dg-sizer" role="rowgroup"></div>' +
      '<div class="dg-foot-row" role="row"></div>' +
      '</div>' +
      // THE EMPTY STATE lives OUTSIDE `.dg-table`, and that placement is the
      // whole of its correctness. `.dg-table` carries `role="grid"` and the
      // aria row/column counts; a paragraph inside it is a child of a grid
      // that is neither a row nor a rowgroup, which is exactly the shape
      // assistive technology drops on the floor. Out here it is ordinary prose
      // in the scroller, beside the object rather than inside it — which is
      // also where it belongs visually, because on the dataset kind it sits on
      // the DESK below the table's bottom edge.
      //
      // ONE node, created once, updated in place. It must never be built per
      // row: the grid windows ~46 rows of a 5,000-row sheet and anything that
      // scales with the sheet rather than with the window is the virtualiser
      // undone. `paintNote` is O(1) and writes nothing when the state has not
      // changed.
      '<div class="dg-note" hidden></div>' +
      '</div>' +
      `<span class="dg-a11y" id="${descId}"></span>`
    // One number, written where the stylesheet can see it. See ROW_H.
    this.host.style.setProperty('--row-h', `${ROW_H}px`)
    this.scroller = this.host.querySelector('.dg-scroll')!
    this.table = this.host.querySelector('.dg-sizer')!
    this.head = this.host.querySelector('.dg-head-row')!
    this.foot = this.host.querySelector('.dg-foot-row')!
    this.gridEl = this.host.querySelector('.dg-table')!
    this.noteEl = this.host.querySelector('.dg-note')!
    this.descEl = this.host.querySelector('.dg-a11y')!
    this.olBar = new OutlineBar(this.host, this.scroller, (a) => this.outlineAct(a))
    this.scroller.addEventListener('scroll', () => {
      // The event for a scroll WE made (`cursorCell`) arrives a frame after it
      // was painted. Repainting then would tear down the editor that opened on
      // it, and the first character typed with it.
      const at = this.scrolledTo
      this.scrolledTo = null
      if (this.cvEditing && at && at[0] === this.scroller.scrollTop && at[1] === this.scroller.scrollLeft) return
      this.paint()
    }, { passive: true })
    this.scroller.addEventListener('compositionstart', () => { this.composing = true })
    this.scroller.addEventListener('compositionend', () => {
      this.composing = false
      // (after the browser has put the word in)
      if (this.paintDue) setTimeout(() => { if (this.paintDue) this.paint() })
    })
    // Point mode claims a click on a cell BEFORE the cell's own mousedown sees
    // it (capture), because that handler moves the selection and the blur it
    // causes commits the formula half-typed.
    this.scroller.addEventListener('mousedown', (e) => this.pointMouse(e), true)
    // (the buttons of a filter lie over the cells, and a press on one is not one on the cell)
    this.scroller.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest?.('.dg-fbtn')) { e.preventDefault(); e.stopPropagation() } }, true)
    this.scroller.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest?.('.dg-fbtn') as HTMLElement | null; if (b) { e.stopPropagation(); this.onSheetFilter?.(Number(b.dataset.fcol)) } })
    // In-cell formula help (fnassist.ts): the function list, the argument
    // tooltip and F4, on whichever cell editor is open. Its own rewrite of the
    // text ends any pointing, as a typed key does.
    this.scroller.addEventListener('input', (e) => { const c = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('.dg-editing') : null; if (c) lined(c) }, true)
    attachFormulaAssist(this.scroller, (x) => (x as HTMLElement | null)?.closest?.('.dg-editing') ?? null, () => this.endPoint())
    // A CLIPPED CELL HAD NO WAY TO BE READ. `.dg-cell` is
    // `overflow:hidden; text-overflow:ellipsis`, so a value wider than its
    // column ends in an ellipsis and the rest is simply gone. Measured on the
    // starter workbook: a 36-character name in a 110px column overflows by
    // 127px and carries no `title`, so the only way to recover it is to click
    // the cell and read the formula bar — one click per cell, down a column you
    // are trying to scan.
    //
    // ON HOVER, AND MEASURED, which is the whole reason this is a listener
    // rather than an attribute in the paint. Whether a cell clips is a LAYOUT
    // fact — it depends on the rendered glyphs, the column width and the font
    // the reader actually got — and the paint builds an HTML string before any
    // of that exists. Guessing from character count would be wrong in both
    // directions: a tooltip on a value that fits is noise on every cell in the
    // sheet, and none on a value that does not fit is the bug still there.
    // `scrollWidth > clientWidth` is the browser answering the question after
    // layout, and it costs nothing until a pointer is actually over a cell.
    //
    // THE TITLE IS REMOVED AGAIN when the cell stops clipping, and the reason
    // is narrower than it first looks. Every paint rebuilds `.dg-sizer`'s
    // innerHTML (see `paint`), so a repaint cannot leave a stale title — the
    // node is gone. The live case is the COLUMN DRAG: `move` sets
    // `style.width` on the existing cells on every mousemove and commits only
    // on release, precisely so there is not one undo entry per pixel. So a cell
    // hovered while narrow, then dragged wider, keeps a node that no longer
    // clips — and without this branch it would keep offering a tooltip for text
    // that is now fully visible.
    this.gridEl.addEventListener('mouseover', (e) => {
      const cell = (e.target as HTMLElement)?.closest?.('.dg-cell') as HTMLElement | null
      if (!cell || !this.gridEl.contains(cell)) return
      // Leave every deliberate tooltip alone — the header's column name, the
      // `fx` badge's formula, a validation failure's reason, the resize grip.
      // Those are set in the paint and say more than the cell's own text does.
      if (cell.dataset.tip !== '1' && cell.title) return
      const clipped = cell.scrollWidth > cell.clientWidth + 1
      if (clipped) {
        const full = cell.textContent ?? ''
        if (full && cell.title !== full) { cell.title = full; cell.dataset.tip = '1' }
      } else if (cell.dataset.tip === '1') {
        cell.removeAttribute('title')
        delete cell.dataset.tip
      }
    })
    // A WINDOW THAT CHANGES SIZE IS A DIFFERENT WINDOW, and until this the grid
    // only ever repainted on a scroll, an edit or a sheet switch. Two ways to
    // see it, and the second is why this is not a nicety:
    //   • resize the browser taller and the new space stays blank until you
    //     scroll — the virtualiser painted for the old height;
    //   • paint while the scroller measures ZERO (a tab that is not
    //     compositing, a pane laid out after boot) and a SPREADSHEET comes out
    //     a stub, because on that kind the viewport is one of the terms that
    //     decides how far the sheet is ruled. Measured exactly that: nine rows
    //     and one column, on a sheet with a cell at Z2000.
    // Guarded on the measurement actually changing, so this cannot become a
    // repaint loop with a layout that paint() itself provokes.
    if (typeof ResizeObserver !== 'undefined') {
      let seen = ''
      new ResizeObserver(() => {
        const now = `${this.scroller.clientWidth}x${this.scroller.clientHeight}`
        if (now === seen) return
        seen = now
        this.paint()
      }).observe(this.scroller)
    }
    this.paint()
  }

  /** Header: the corner box, then a letter, name, type control and sort mark. */
  /**
   * Sticky offsets for the frozen columns, indexed by visible position.
   *
   * Frozen COLUMNS only. Frozen rows would need a second pane — the rows are
   * absolutely positioned by index so a subset cannot simply stick — and they
   * buy much less here, because the header is sticky already. Losing the label
   * column when you scroll right is the gap a reader actually hits.
   */
  private frozenLefts(): number[] {
    const n = readFrozen(this.sheet).cols
    const out: number[] = []
    let left = GUTTER_W
    const vis = cols(this.sheet)
    for (let i = 0; i < n && i < vis.length; i++) {
      out.push(left)
      left += colW(vis[i])
    }
    return out
  }

  /** `style`/`class` fragments that stick column `ci` if it is frozen. */
  private freeze(ci: number): { st: string; cls: string } {
    const lefts = this.frozenLefts()
    if (lefts[ci] === undefined) return { st: '', cls: '' }
    const last = ci === lefts.length - 1 ? ' dg-freeze-edge' : ''
    return { st: `position:sticky;left:${lefts[ci]}px;`, cls: ` dg-frozen${last}` }
  }

  private header(): string {
    const s = this.sheet
    return `<div class="dg-cell dg-corner" role="columnheader" aria-colindex="1" tabindex="-1" data-all="1" title="${esc(t('Select every cell in the sheet'))}"></div>` +
      `${cols(s).map((c, ci) => {
      const arrow = this.sort?.col === c.id ? (this.sort.dir === 'asc' ? ' ▲' : ' ▼') : ''
      const filtered = this.filters.some((f) => f.col === c.id)
      const fz = this.freeze(ci)
      // `aria-sort` IS THE SORT INDICATOR for anyone not looking at the ▲.
      // Every dataset column is sortable (from the ▾ menu), and
      // `none` is ARIA's word for "sortable, not currently sorted" — omitting
      // it entirely would say the column cannot be sorted at all. The sorted
      // one is read off `this.sorts`, not `this.sort`, so a shift-click's
      // second key is announced as well as the first.
      const sk = this.sorts.find((k) => k.col === c.id)
      const sortAttr = ` aria-sort="${sk ? (sk.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"`
      // Filtered is not a state ARIA has an attribute for, so it goes into the
      // accessible NAME — otherwise the one column hiding rows sounds exactly
      // like the seven that are not.
      const label = filtered
        ? ` aria-label="${esc(t('{name} (filtered)', { name: c.name }))}"`
        : ''
      // The COLUMN header lights with the selection, as the row gutter already
      // did. Excel and Sheets both mark the selected row AND column headers,
      // and with only one of the two the eye keeps losing which column it is
      // in on a wide sheet — the header is the only thing still on screen once
      // the cursor has scrolled away.
      const on = this.colLit(ci) ? ' dg-h-on' : ''
      return `<div class="dg-cell dg-h${filtered ? ' dg-filtered' : ''}${on}${fz.cls}" ` +
        `role="columnheader" aria-colindex="${ariaColIndex(ci)}" tabindex="-1"${sortAttr}${label} ` +
        `style="${fz.st}width:${colW(c)}px" data-col="${esc(c.id)}" data-ci="${ci}">` +
        // TWO LINES, because one could not hold them: the letter, the name,
        // the type control, the filter arrow and the resize grip were sharing
        // 130px and the NAME lost — every column read "A R", "B O", "C :".
        // A spreadsheet whose column names are unreadable is not a spreadsheet.
        // The letter goes on its own strip, where Excel puts it and where it is
        // also the obvious click target for selecting the column.
        // The TYPE rides on the letter strip, which has room going spare, and
        // not beside the name, which does not: a full-width `PERCENT` badge is
        // what clipped `Probability` down to `P.`. It stays a button — the type
        // being one click away is what makes import's refusal to guess honest.
        `<span class="dg-hstrip">` +
        `<span class="dg-letter" title="${esc(t('Select column'))}">${colToLetters(ci)}</span>` +
        `<button class="dg-type" data-retype="${esc(c.id)}" title="${esc(t('{type} — click to change', { type: kindName(c.kind) ?? t(typeLabel({ type: c.type })) }))}">${esc(kindName(c.kind) ?? t(typeLabel({ type: c.type })))}</button>` +
        `</span>` +
        `<span class="dg-hmain">` +
        `<span class="dg-name" title="${esc(c.formula ? `= ${c.formula}` : c.name)}">${esc(c.name)}${arrow}</span>` +
        (c.formula ? `<span class="dg-fx" title="${esc('= ' + c.formula)}">fx</span>` : '') +
        ((c.failed ?? 0) + this.mistypedCount(c) > 0
          ? `<span class="dg-warn" title="${esc(t('{n} value(s) could not be read as {type}', { n: String((c.failed ?? 0) + this.mistypedCount(c)), type: t(typeLabel({ type: c.type })) }))}">!</span>`
          : '') +
        `<span class="dg-filter" data-filter="${esc(c.id)}" title="${esc(t('Filter and sort this column'))}">▾</span>` +
        `</span>` +
        `<span class="dg-grip" data-grip="${esc(c.id)}" title="${esc(t('Drag to resize, double-click to fit the widest value'))}"></span>` +
        `</div>`
    }).join('')}${this.headerAppender()}`
  }

  /**
   * THE COLUMN APPENDER — the `+` at the right end of the header strip.
   *
   * The row appender (`frontierRowHtml`) is the argument for this one: the
   * dataset's frontier was invisible in both directions, one half of it was
   * fixed, and a reader who has learned that the `+` under the last row adds a
   * row has every reason to look for the same mark past the last column. There
   * was nothing there, and Insert column lived only in a right-click nobody had
   * a reason to try. Half a convention is worse than none — it teaches the rule
   * and then breaks it.
   *
   * WHERE IT DIFFERS FROM THE ROW, and it has to. A row is brought into being
   * by TYPING in it, which is why clicking the row appender costs nothing:
   * a row's content is what a row is. A column is not — it needs a NAME and a
   * type before it holds anything, and there is nowhere on the header strip to
   * type one. So the click opens the same New-column dialog the menu opens, and
   * the file still only grows when that dialog is submitted. The invariant the
   * frontier rig states — SELECTION IS FREE, ONLY WRITING COSTS — is kept; it
   * is the gesture in between that differs, because the two things being
   * appended differ.
   *
   * Absent in a read-only workbook, where an invitation is a lie, and on the
   * spreadsheet kind, which has an unbounded grid and needs no invitation.
   */
  private headerAppender(): string {
    if (this.canvas || this.store.readOnly) return ''
    // NOT `.dg-h`, and not `role="columnheader"`. It heads no column: giving it
    // either would put a cell in the header row that `aria-colcount` does not
    // count and that a screen reader would announce as a column the sheet does
    // not have. A button is what it is.
    return `<div class="dg-cell dg-add-col" role="button" tabindex="-1" ` +
      `title="${esc(t('Add a column'))}" aria-label="${esc(t('Add a column'))}">+</div>`
  }

  /**
   * The footer totals — over the rows the reader can SEE.
   *
   * This used to loop `0..rowCount(s)` and ignore `store.order` entirely. Filter
   * the starter sheet to deals over £10,000 and the grid showed four rows worth
   * £69,050 while the footer said, in bold, directly underneath them, £97,050 —
   * the total including the four rows the filter had just removed. The status
   * bar got it right ("4 of 8 rows") the whole time, so the two readouts on the
   * same screen disagreed, and the bigger one was wrong.
   *
   * That is the exact failure this app claims to exist to prevent: a wrong
   * answer that looks right. Someone filters to closed-won and reads off the
   * pipeline.
   *
   * A SORT also writes `store.order` — the same rows in a different order — and
   * summing a permutation gives the same answer, so reading the order vector is
   * right for both and only the label distinguishes them. `dg-part` is set
   * only when rows are actually excluded, because a footer that says "visible"
   * on an unfiltered sheet trains people to stop reading it.
   */
  private totalsRow(): string {
    const s = this.sheet
    const vis = cols(s)
    // THE FOOTER CELL IS THE CONTROL. It used to be a readout with no way in:
    // the row displayed SUM £97,050 and the only thing that could change it was
    // a dropdown in the properties panel, one column at a time — which is why
    // the first person to use dash asked how to click the total. So the row
    // also exists wherever a total COULD be set, and each empty cell under a
    // numeric column invites one rather than sitting blank and dead.
    //
    // It still disappears entirely on a sheet with nothing to add up, and in a
    // read-only workbook, where an invitation would be a lie — that is the
    // original rule ("hide the row rather than the border") kept, not dropped:
    // the border IS the row's whole appearance when it has nothing to say.
    const offer = !this.store.readOnly && vis.some((c) => canTotal(c.type))
    if (!s.totals && !offer) return ''
    const all = rowCount(s)
    const order = this.store.order[s.id]
    const rows = order ?? null
    const n = rows ? rows.length : all
    const filtered = n < all
    return `<div class="dg-cell dg-gutter" role="rowheader" aria-colindex="1" aria-label="${esc(t('Totals'))}"` +
      `${filtered ? ` title="${esc(t('Totals cover the {n} row(s) the filter leaves showing, not all {all}.')
        .replace('{n}', String(n)).replace('{all}', String(all)))}"` : ''}>${filtered ? '⌄' : ''}</div>` +
      `${vis.map((c, ci) => {
      const spec = s.totals?.[c.id]
      const fz = this.freeze(ci)
      const aria = ` role="gridcell" aria-colindex="${ariaColIndex(ci)}" tabindex="-1"`
      const w = `${fz.st}width:${colW(c)}px`
      if (!spec) {
        if (!offer || !canTotal(c.type)) return `<div class="dg-cell${fz.cls}"${aria} style="${w}"></div>`
        return `<div class="dg-cell dg-tot dg-tot-add${fz.cls}"${aria} data-tcol="${esc(c.id)}" ` +
          `title="${esc(t('Add a total to this column'))}" ` +
          `style="${w};text-align:${alignFor(c.type)}"><span class="dg-agg-add">${esc(t('Total'))}</span></div>`
      }
      const comp = this.computed.get(c.id)
      const out = aggregate(spec, (i) => comp ? comp[i] : readCell(s.data[c.id], i), n, rows)
      // A `{ f }` custom total is SUMMED (see `aggregate`) and used to label
      // itself `[object Object]` — `String(spec)` on an object. The arithmetic
      // is deliberately left alone; only the label is repaired, because a
      // footer reading "[object Object] £97,050" is not a statement about
      // anything.
      const label = typeof spec === 'string' ? (Object.hasOwn(AGG_SHORT, spec) ? t(AGG_SHORT[spec]) : String(spec)) : 'fx'
      const hint = out === null
        // The dash is not an error and must not read as one. It says the
        // population is empty, which is a fact about the VIEW — so the hint
        // names the filter, the only thing that can have emptied it.
        ? t('No rows to total — the filter leaves none showing.')
        : typeof spec === 'string' ? t('Click to change or remove this total') : `= ${spec.f}`
      // A COUNT IS NOT MONEY. `formatValue` dresses the answer in the column's
      // own format, which is right for sum/avg/min/max — they are quantities of
      // the same thing — and wrong for a count, which is a number of ROWS:
      // eight deals in a £ column rendered as "count £8.00". Nobody hit this
      // while the only way to choose `count` was a dropdown in a side panel;
      // it is one click from the number now.
      const shown = out === null ? NO_TOTAL : spec === 'count' ? fmtNum(out) : formatValue(out, averaged(c, spec))
      const fit = inRoom(this.table, out, averaged(c, spec), shown, colW(c) - widthOf(this.table, `${label} `, true), true)
      return `<div class="dg-cell${fz.cls}${filtered ? ' dg-part' : ''}${this.store.readOnly ? '' : ' dg-tot'}"${aria} ` +
        `${this.store.readOnly ? '' : `data-tcol="${esc(c.id)}"`}${wholeAttr(esc, fit.whole === undefined ? undefined : `${label} ${fit.whole}`, this.store.readOnly ? undefined : hint)} ` +
        `style="${w};text-align:${alignFor(c.type)}${fit.css ?? ''}">` +
        `<span class="dg-agg">${esc(label)}</span> ${esc(fit.text)}</div>`
    }).join('')}`
  }

  /**
   * Rebuild the view order from the current filters and sorts.
   *
   * VIEW state: it writes `store.order`, which `store.view()` mutates without
   * a checkpoint — so filtering and sorting never dirty the file and never
   * produce an op. Formula columns are read through `computed`, so you can
   * sort by a calculated column that is nowhere in the document.
   */
  applyView(): void {
    // A CANVAS SHEET HAS NO VIEW VECTOR, and must not be given one. Filtering
    // and sorting reorder ROWS OF A DATASET; on a sheet where a formula names
    // `B4` by position, permuting the rows underneath the addresses would make
    // every reference mean something different for one reader than for another.
    // The one thing owed here is that the readouts describing the last sheet
    // stop describing this one.
    if (this.canvas) {
      this.store.view(() => { this.store.order[this.sheetId] = undefined })
      this.announce()
      this.onViewChange?.('')
      return
    }
    const s = this.sheet
    const n = rowCount(s)
    const get = (col: string, row: number): unknown => {
      const comp = this.computed.get(col)
      return comp ? comp[row] : readCell(s.data[col], row)
    }
    const order = this.filters.length || this.sorts.length
      ? buildOrder(n, get, this.filters, this.sorts)
      : undefined
    this.store.view(() => { this.store.order[s.id] = order })
    // EVERY view change ends here — a sort, a filter, a clear, a sheet switch,
    // a structural edit that renumbered the rows — so this is the one place
    // that can promise the three readouts describing the view are still true.
    // They were not: `announce` (the name box and the formula bar) fired only
    // on a selection change, and the row count fired only from inside the
    // filter menu, so sorting moved the cursor onto a different row and all
    // three kept describing the row it had left.
    this.announce()
    this.announceView()
  }

  /** What the status bar should say about this sheet's view, right now. */
  viewStatus(): string {
    if (this.canvas) { const n = countShown(this.canvas); return [n && n.shown < n.all ? viewStatusText(n.shown, n.all, []) : '', ownFilter(this.canvas) ? t('Filtered only for you') : ''].filter(Boolean).join('  ·  ') }
    const s = this.sheet
    return viewStatusText(this.store.order[s.id]?.length ?? null, rowCount(s),
      this.sorts.map((k) => ({
        name: s.columns.find((c) => c.id === k.col)?.name ?? k.col, dir: k.dir,
      })))
  }

  /**
   * The view status, to the status bar AND to assistive technology.
   *
   * The same sentence in two places, because a sighted reader gets it from the
   * footer and a screen-reader user got it from nowhere at all. `.dg-a11y` is
   * the grid's `aria-describedby` target and is NOT a live region — see
   * `build()` for why a polite one would be the wrong shape here.
   */
  private announceView(): void {
    const text = this.viewStatus()
    this.onViewChange?.(text)
    if (this.descEl) this.descEl.textContent = text
  }

  /**
   * How many rows the SELECTION spans — the view's rows, plus the appender when
   * there is one.
   *
   * One function, because the `doc` listener and `paint` both size the selection
   * and a disagreement between them is a cursor that can sit on a row the paint
   * does not draw.
   */
  private selRows(): number {
    if (this.canvas) return this.sel.rows
    const s = this.sheet
    const n = this.store.order[s.id]?.length ?? rowCount(s)
    return this.frontier() >= 0 ? n + 1 : n
  }

  /** The appender's view-row index on the DATASET showing, or -1. See `frontierRow`. */
  private frontier(): number {
    if (this.canvas) return -1
    const s = this.sheet
    const rows = rowCount(s)
    return frontierRow({
      rows,
      viewRows: this.store.order[s.id]?.length ?? rows,
      cols: cols(s).length,
      readOnly: this.store.readOnly,
    })
  }

  /** Is this view row the appender rather than a row the file has? */
  private isFrontier(row: number): boolean {
    const f = this.frontier()
    return f >= 0 && row === f
  }

  /**
   * Make the appender real: `count` rows on the end of the DATA, one commit.
   *
   * Returns the view index the first new row occupies, or -1 if nothing was
   * appended. It is the old view length in both orderings — unsorted the row
   * goes last, and under a sort `buildOrder` sinks blanks to the end in both
   * directions — so the cursor is already on it and does not have to be moved.
   */
  private appendRows(count = 1, carry = false): number {
    const at = this.frontier()
    if (at < 0) return -1
    const s = this.sheet
    const patches = insertRowsAt(s, rowCount(s), count)
    if (!patches.length) return -1
    // ONLY WHEN A PERSON IS ADDING ONE ROW. A paste that appends rows is about
    // to write every one of those cells itself, and a formula carried in
    // underneath it would be a second author of the same cell — the value
    // lands, the formula wins the paint, and the paste looks like it failed.
    const rid = (patches[0] as { rids?: number[] }).rids?.[0]
    const carried = carry && count === 1 && rid !== undefined
      ? this.carryFormulas(rid, rowCount(s) - 1)
      : { patches: [] as Patch[], messages: [] as string[] }
    this.store.commit([...patches, ...carried.patches])
    if (carried.messages.length) this.onNotice?.(carried.messages)
    // The `doc` listener repaints, but only if the store emits synchronously;
    // painting again is cheap and makes the new row's cell findable by the
    // caller that is about to open an editor on it.
    this.paint()
    return at
  }

  /**
   * WHAT HAPPENS TO A PER-CELL FORMULA WHEN A ROW IS APPENDED, and — either
   * way — what the reader is told about it.
   *
   * THE FINDING. `timesheet.xlsx` carries `=SUM(B2:F2)` down a Total column.
   * Add a person and the Total cell for the new row is empty; Excel's table
   * would have filled it. dash's own answer to this is a COLUMN formula, which
   * propagates and is better, but an IMPORTED sheet's per-cell formulas stay
   * per-cell forever and nothing said so at the moment the hole appeared. The
   * silence was the defect, not the emptiness.
   *
   * THE RULE, and why it is not "copy the last row's formula". A dataset does
   * not know which of its rows are data: an imported sheet's last row is very
   * often a TOTALS row (finding 7 — the import cannot know, because the file
   * does not say), and `=SUM(B2:B8)` translated down a row is a wrong number
   * that looks exactly like a right one. So a formula is carried only when the
   * column PROVES it repeats: the last two rows must hold the same formula one
   * row apart — `translate(f[n-2], +1) === f[n-1]`. A run of one is not a
   * pattern, and a day-total sitting under a run of row-totals fails the test
   * on the spot.
   *
   * The translation is a1.ts's, through `translateCellFormula` — the same call
   * a fill makes, so relative and absolute references move by the rules
   * `scripts/test-dash-fill.ts` guards, and a fill never seeds from a computed
   * value (that was the shipped data-loss bug; nothing here reads a value at
   * all — only the stored `f`).
   *
   * AND WHEN IT REFUSES IT SAYS SO. A column that has per-cell formulas but no
   * proven pattern produces a sentence naming the column and pointing at the
   * column formula, which is the thing that would have filled every future row.
   * Silence is the one outcome this function does not have.
   *
   * `rid` is the new row's rid and `below` is the DATA position of the row it
   * follows — `rowCount - 1` for an append, `at - 1` for an insert in the
   * middle, so both doors to a new row get the same answer. Public for that
   * second door, which is gridmenu.ts's.
   */
  carryFormulas(rid: number, below: number): { patches: Patch[]; messages: string[] } {
    const s = this.sheet
    if (!s.cells || below < 0) return { patches: [], messages: [] }
    const keys: string[] = []
    const overs: Array<Record<string, unknown>> = []
    const carried: string[] = []
    const stranded: string[] = []
    for (const col of cols(s)) {
      // A COMPUTED COLUMN already fills every row from its expression — there
      // is nothing per-cell to carry and nothing to warn about.
      if (col.formula) continue
      const at = (r: number): string | undefined => {
        if (r < 0) return undefined
        const f = s.cells?.[`${col.id}:${ridForDataRow(s, r)}`]?.f
        return typeof f === 'string' && f !== '' ? f : undefined
      }
      const last = at(below)
      if (last === undefined) continue
      const prev = at(below - 1)
      if (prev === undefined || translateCellFormula(prev, 1, 0) !== last) {
        stranded.push(col.name)
        continue
      }
      keys.push(`${col.id}:${rid}`)
      overs.push({ f: translateCellFormula(last, 1, 0) })
      carried.push(col.name)
    }
    const messages: string[] = []
    if (carried.length) {
      messages.push(t('The formula in {cols} was carried down to the new row. A column formula would fill every new row, without being asked.', { cols: carried.join(', ') }))
    }
    if (stranded.length) {
      messages.push(t('{cols} holds formulas on single cells that do not repeat down the column, so the new row is empty there. An imported formula stays on the cell it arrived on; give the column a formula and every new row fills itself.', { cols: stranded.join(', ') }))
    }
    return {
      patches: keys.length
        ? [{ op: 'setOverrides', sheet: s.id, keys, v: overs as never, dropEmpty: true } as Patch]
        : [],
      messages,
    }
  }

  /**
   * The cursor is on the appender and something is about to write there — turn
   * it into a real row first. False means the write must not happen.
   */
  private newRowAt = -1
  /** the row that typing has just made: one step with what is typed, and gone again when nothing is */
  private fresh: { sheet: string; rid: number; step: object } | null = null
  private settleRow(wrote: boolean): void {
    const f = this.fresh, s = f && this.store.doc.sheets.find((x): x is TableSheet => x.id === f.sheet && x.kind === 'table'), r = s ? dataRow(s, f!.rid) : -1
    this.fresh = null
    if (!f || !s || r < 0) return
    if (wrote) this.store.joined(f.step)
    // (somebody else may have filled it meanwhile)
    else if (s.columns.every((c) => c.formula || c.kind || (readCell(s.data[c.id], r) ?? '') === '')) this.store.takenBack(f.step)
  }
  private materialiseCursorRow(): boolean {
    if (!this.isFrontier(this.sel.cursor.row)) return true
    // `carry: true` — this is the "add a person" gesture, and finding 11 is
    // about the row it makes. See `carryFormulas`.
    const at = this.appendRows(1, true)
    if (at < 0) return false
    this.fresh = { sheet: this.sheetId, rid: ridAt(this.store, this.sheet, at), step: this.store.lastStep()! }
    return true
  }

  /**
   * Draw the grid again. The rows are rebuilt from nothing, so an editor that is open is
   * lifted out first and put back in the cell drawn in its place: the browser scrolls to
   * follow the caret, colleagues edit, panels open, and none of it may end somebody's word.
   */
  paint(): void {
    // (a word being composed cannot be moved without breaking it)
    if (this.composing && (this.editing || this.cvEditing || this.heading)) { this.paintDue = true; return }
    this.paintDue = false
    const kept = this.liftEditor(), head = this.heading
    if (head) head.held = document.activeElement === head.input ? [head.input.selectionStart ?? 0, head.input.selectionEnd ?? 0] : []
    this.paintAll()
    if (kept) this.placeEditor(kept)
    if (head && head === this.heading) this.placeHeading(head)
  }

  /** The name of a column that somebody is typing in its heading. `held`: while the heading is drawn again, where the
   *  caret was, and leaving the page is not leaving the field. */
  private heading: { sheet: string; col: string; input: HTMLInputElement; finish: (write: boolean) => void; held?: number[] } | null = null
  private placeHeading(h: NonNullable<Grid['heading']>): void {
    const [from, to] = h.held ?? []
    const label = h.sheet === this.sheetId && !this.canvas ? this.head.querySelector<HTMLElement>(`.dg-h[data-col="${CSS.escape(h.col)}"] .dg-name`) : null
    if (label) {
      label.replaceWith(h.input)
      if (from !== undefined) { h.input.focus({ preventScroll: true }); h.input.setSelectionRange(from, to!) }
      h.held = undefined
      return
    }
    const s = this.store.doc.sheets.find((x) => x.id === h.sheet)
    // its column is there, and out of the part that is drawn
    if (s?.kind === 'table' && s.columns.some((c) => c.id === h.col)) { queueMicrotask(() => h.finish(true)); return }
    this.heading = null
    if (h.input.value !== h.input.defaultValue) this.onEditLost?.(s ? 'col' : 'sheet', h.input.value); else this.focusGrid()
  }

  private composing = false
  private paintDue = false

  private liftEditor() {
    const at = this.editing ?? this.cvEditing
    const cell = at ? this.table.querySelector<HTMLElement>('.dg-editing') : null
    if (!at || !cell) return null
    const kept = { at, cell, caret: this.caretIn(cell), focused: document.activeElement === cell, blur: cell.onblur, point: this.point, x: cell.offsetLeft, y: cell.closest<HTMLElement>('.dg-row, .dg-merge')?.offsetTop ?? 0, sx: cell.scrollLeft }
    cell.onblur = null // leaving the page is not leaving the cell
    cell.dataset.kept = ''
    cell.remove()
    return kept
  }

  private placeEditor(k: NonNullable<ReturnType<Grid['liftEditor']>>): void {
    const { cell } = k
    let row = -1, ci = -1
    if ('rid' in k.at) {
      const s = this.sheet, r = dataRow(s, k.at.rid), order = this.store.order[s.id]
      row = r < 0 ? -1 : order ? order.indexOf(r) : r
      const id = k.at.col
      ci = cols(s).findIndex((c) => c.id === id)
    } else {
      const on = k.at.pt ? this.placedSpot(k.at.pt) : k.at
      if (on && k.at.pt) { k.at.row = on.row; k.at.col = on.col }
      row = on?.row ?? -1; ci = on?.col ?? -1
    }
    const drawn = row >= 0 && ci >= 0 ? this.cellEl(row, ci) : null
    if (drawn) {
      Object.assign(cell.dataset, drawn.dataset) // its row may have moved
      const refused = cell.classList.contains('dv-refused')
      cell.className = `${drawn.className} dg-editing${refused ? ' dv-refused' : ''}`
      lined(cell)
      cell.style.cssText = drawn.style.cssText
      drawn.parentElement!.insertBefore(cell, drawn)
      drawn.remove()
    } else {
      // scrolled out of the part that is drawn, or its row has gone: it keeps its place
      const box: Box = { top: row, bottom: row, left: ci, right: ci }
      const g = row >= 0 && ci >= 0 ? (this.canvas ? this.canvasRect(box) : this.datasetRect(box)) : null
      const line = document.createElement('div')
      line.className = 'dg-row dg-adrift'
      line.style.top = `${g?.top ?? k.y}px`
      cell.style.position = 'absolute'
      cell.style.left = `${g?.left ?? k.x}px`
      line.append(cell)
      this.table.append(line)
    }
    if (k.focused) {
      cell.focus({ preventScroll: true })
      if (k.caret) this.setCaret(cell, k.caret.start, k.caret.end)
    }
    cell.scrollLeft = k.sx
    cell.onblur = k.blur
    delete cell.dataset.kept
    if (k.point) { this.point = k.point; this.drawPoint() }
  }

  /** Where a record of a placed table is on this sheet now, or null when it is not. */
  private placedSpot(p: { table: string; rid: number; col: string }): Pos | null {
    const j = placedList(this.store.doc, this.sheetId).find((x) => x.table.id === p.table)
    if (!j) return null
    // (-1: the heading)
    const r = p.rid === -1 ? -1 : dataRow(j.table, p.rid), c = j.table.columns.findIndex((x) => x.id === p.col)
    return (r < 0 && p.rid !== -1) || c < 0 ? null : { row: j.rect.r0 + 1 + r, col: j.rect.c0 + c }
  }

  /** Select from `start` to `end` of an editor's text. */
  private setCaret(cell: HTMLElement, start: number, end: number): void {
    const range = document.createRange()
    range.selectNodeContents(cell)
    const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
    let seen = 0, from = false
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const len = n.nodeValue!.length
      if (!from && start <= seen + len) { range.setStart(n, start - seen); from = true }
      if (end <= seen + len) { range.setEnd(n, end - seen); break }
      seen += len
    }
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
  }

  private paintAll(): void {
    // A repaint detaches the arrow the menu was dropped from, and the menu is
    // mounted on the body — so it would hang there over a grid that has moved.
    closeListMenu()
    // A paint rebuilds the rows, and the pointed-at highlight with them.
    this.point = null
    this.scrolledTo = null
    // Captured BEFORE any innerHTML is replaced: afterwards the previously
    // focused node is detached and `contains` answers false for it, so this is
    // the only moment the question "did the grid have focus?" can be asked.
    const hadFocus = this.hasFocus()
    const cv = this.canvas
    if (cv) {
      this.looks?.styles.start()
      this.paintCanvas(cv, hadFocus)
      if (this.looks?.styles.gaveUp) { this.looks = null; this.paintCanvas(cv, hadFocus); this.slowRule = true; this.onSlowRule?.() }
      // the rest of the rules, a part at a time: typing and scrolling go on meanwhile
      const looks = this.looks
      clearTimeout(this.looksDue)
      if (looks?.styles.more) this.looksDue = setTimeout(() => { if (this.looks === looks && !this.cvEditing && !this.composing) this.paint() }, 30)
      return
    }
    // …and put back what the spreadsheet path borrowed. A grid that had shown a
    // canvas kept its 16,000-column width and its single-line header CSS the
    // moment it was pointed back at a dataset.
    this.host.classList.remove('dg-canvas')
    this.olBar.inset(null)
    this.sel.skip = null
    this.table.style.width = ''
    const s = this.sheet
    const all = rowCount(s)
    // Links, lookups and rollups (fieldkinds.ts), memoised by revision; their
    // values are filled into the table a formula column reads
    const kinds = derivedFor(this.store, s)
    if (s.columns.some((c) => c.formula)) {
      // `now` is frozen from the document so TODAY() shows every reader the
      // same date rather than each reader's own
      const r = recalc(kinds ? kinds.view : s, this.store.doc.modified)
      this.computed = r.values
      this.cycles = r.cycles
    } else if (this.computed.size) { this.computed = new Map(); this.cycles = [] }
    this.computed = withDerived(kinds, this.computed)

    // Per-cell formulas, over CANONICAL positions.
    //
    // A1 addressing counts `s.columns` (every column, hidden included) and the
    // sheet's own row order — NOT the visible grid. Sorting and filtering are
    // view state (store.view()), so a formula must not change meaning when a
    // reader sorts: `=B4*1.2` names a cell in the document, and two people
    // looking at the same file through different sorts have to see the same
    // number. Hiding a column is document state but still editorial, and
    // renumbering every reference behind it would be a silent rewrite.
    // THROUGH THE WORKBOOK, not this sheet alone. This line was the whole of
    // the cross-sheet defect: `recalcWorkbook` has crossed sheets since the
    // workbook graph landed, and `cvRefresh` calls it for the canvas kind —
    // this call site handed the dataset kind the one-sheet `recalcCells`, so
    // `=SUM(Jan!B1:B6)` answered #REF! on a dataset and resolved on a
    // spreadsheet in the same workbook. Two call sites, never two kinds.
    // `own` hands back this sheet's already-computed columns so a calculated
    // column is not evaluated twice.
    // Worked out too when a table this one is linked to has such cells.
    const doc = this.store.doc
    if (needsWorkbook(doc, s)) {
      const all = calculated(doc)
      this.cellValues = this.hasCellFormulas() ? all.get(s.id)?.values ?? EMPTY_CELLS : EMPTY_CELLS
      // …and the columns again, with those and with the cells corrected by hand: the footer,
      // sorting, filtering and every chart read them from here.
      this.computed = seenColumns(doc, s, all)
    } else {
      this.cellValues = EMPTY_CELLS
      if (s.cells && Object.keys(s.cells).length) this.computed = computedColumns(doc, s)
    }

    // Conditional formats are evaluated over the WHOLE column, not the painted
    // window: a colour scale needs the real min and max, and top-N needs every
    // candidate. Evaluating the ~40 visible rows would rescale the ramp on every
    // scroll — the same data would change colour as you moved.
    this.styles.clear()
    const rules = (s as unknown as { condfmt?: Record<string, unknown[]> }).condfmt
    if (rules) {
      const colVals = (c: Column): unknown[] => {
        const comp = this.computed.get(c.id)
        return Array.from({ length: all }, (_, i) => comp ? comp[i] : readCell(s.data[c.id], i))
      }
      // a FORMULA rule binds the sheet's other columns by name (condfmt.ts)
      const named = cfNamedCols(s, rules, colVals)
      for (const c of cols(s)) {
        const rs = rules[c.id]
        if (!Array.isArray(rs) || !rs.length) continue
        this.styles.set(c.id, evaluateRules(rs as never, colVals(c), named))
      }
    }
    const order = this.store.order[s.id]
    const n = order ? order.length : all
    const front = this.frontier()
    this.newRowAt = front
    // The appender is a row of the grid: the selection reaches it, the sizer is
    // tall enough for it, and the lattice stops after it.
    const gridN = front >= 0 ? n + 1 : n
    this.sel.resize(gridN, cols(s).length)
    this.table.style.height = `${gridN * ROW_H}px`

    // Only the visible slice exists. 100k x 6 would be 600,000 nodes, and that
    // — not the arithmetic — is what stops the browser.
    const top = Math.max(0, Math.floor(this.scroller.scrollTop / ROW_H) - OVERSCAN)
    const visible = Math.ceil(this.scroller.clientHeight / ROW_H) + OVERSCAN * 2
    const end = Math.min(gridN, top + visible)

    // Data validation rules, read ONCE per paint rather than per cell: a rule
    // is a column property and re-reading it forty times a row would be forty
    // untrusted-input guards run over the same object. `violationOf` below is
    // called for the PAINTED WINDOW only — the mark is derived, never stored,
    // because a stored flag is stale the instant the value or the rule moves
    // (datavalid.ts's header argues this at length).
    const dvRules = new Map<string, DataRule>(), lists = new Set<string>() // (those whose values are chips with an arrow)
    for (const c of cols(s)) {
      const rule = columnRule(c)
      if (rule) dvRules.set(c.id, rule)
      if (rule && hasDropdown(rule)) lists.add(c.id)
    }

    const body: string[] = []
    for (let i = top; i < end; i++) {
      if (i === front) { body.push(this.frontierRowHtml(i)); continue }
      const rid = ridAt(this.store, s, i)
      const r = dataRow(s, rid)
      const box = this.sel.bounds()
      const rowSelected = i >= box.top && i <= box.bottom
      body.push(`<div class="dg-row" role="row" aria-rowindex="${ariaRowIndex(i)}" data-rid="${Number(rid)}" data-row="${i}" style="top:${i * ROW_H}px">` +
        `<div class="dg-cell dg-gutter${rowSelected ? ' dg-gutter-on' : ''}" role="rowheader" aria-colindex="1" data-rowhead="${i}">${i + 1}</div>` +
        cols(s).map((c, ci) => {
          const over = s.cells?.[`${c.id}:${rid}`]
          const comp = this.computed.get(c.id)
          const fv = this.cellFormulaValue(r, c.id)
          // (the order of `valueAt`, which copies, totals and formulas go by)
          const v = fv !== undefined ? fv
            : over && 'v' in over ? over.v
              : comp ? comp[r]
                : readCell(s.data[c.id], r)
          const note = over?.note ? ' dg-noted' : ''
          const bad = isErr(v) ? ' dg-err' : ''
          const inSel = this.sel.ranges().some((rg) => contains(rg, i, ci))
          const isCursor = this.sel.cursor.row === i && this.sel.cursor.col === ci
          const cf = this.styles.get(c.id)?.[r] ?? null
          let st = `width:${colW(c)}px;text-align:${alignFor(c.type)}`
          // Conditional-format colours are document data: condCellCss and
          // dataBarHtml pass each one through color.ts before it is drawn.
          st += condCellCss(cf)
          // The cell's OWN appearance, LAST so it wins the tie — a hand-set
          // colour is a decision and a conditional format is a rule, and the
          // reader who bolded this cell should see it bold. Additive: an
          // override that sets nothing emits nothing, so a conditional
          // format's background survives untouched.
          st += appearanceCss(over, IN_ROW)
          // the column code's section colour (`[Red]`), as formatValue reads it
          const fcc = typeof v === 'number' && alignFor(c.type) === 'right' &&
            !(c.type === 'percent' && !c.format?.includes('%')) ? codeColor(v, c.format) : undefined
          if (fcc) st += `;color:${fcc}`
          const bar = dataBarHtml(cf)
          // an icon set's "Show Icon Only" hides the value, never an error
          let cut: string | undefined, fits = ''
          const shown = this.showFormulas && typeof over?.f === 'string' ? over.f
            : this.showFormulas && c.formula ? `= ${c.formula}`
              : isErr(v) ? String(v) : cfIconOnly(cf) ? '' : ((x) => { cut = x.whole; fits = x.css ?? ''; return x.text })(inRoom(this.table, v, c, formatValue(v, c), colW(c) - (cf?.icon ? 14 : 0) - (lists.has(c.id) ? CHIP : 0) - edgeRoom(over?.border) - (this.freeze(ci).cls.includes('freeze-edge') ? 1 : 0), faceCss(cf?.bold === true ? { ...over, bold: true } : over, IN_ROW), !cf?.icon && !lists.has(c.id)))
          const fz = this.freeze(ci)
          // Find's marks. Every match is tinted, the current one is filled: a
          // find that highlights only where it jumped tells you nothing about
          // whether the next one is two rows down or two thousand.
          const fk = `${i}:${ci}`
          const hit = this.findHits.has(fk)
            ? (this.findCur === fk ? ' dg-find dg-find-cur' : ' dg-find')
            : ''
          // Data validation. A value that breaks its column's rule is MARKED
          // (never changed, never dropped — the rule arrived after the data and
          // the data is what somebody actually has), and a `list` rule puts a
          // real dropdown arrow in the cell.
          const rule = dvRules.get(c.id)
          // THE COLUMN'S TYPE IS ITS FIRST RULE. Typing "hello" into a Money
          // column was accepted, painted right-aligned like a number, left out
          // of SUM without a word, and the only signal anywhere on screen was
          // a #VALUE! in a DIFFERENT column that happened to read it. The
          // panel's own copy promises "anything that breaks it is marked
          // instead" — so it is marked, here, with the same ring a validation
          // rule draws and a title that says what the number did.
          const why = rule ? violationOf(rule, v) : mistypedWhy(c, v)
          const dvCls = (why !== null ? ` ${INVALID_CLASS}` : '') + (rule && hasDropdown(rule) ? ' dv-list' : '')
          const dvArrow = rule && hasDropdown(rule) ? DROPDOWN_HTML : ''
          const lone = c.formula !== undefined && overOwnsValue(over) ? ' dg-lone' : ''
          const xl = why === null && !lone ? fromExcel(over, v) : null
          const dvTitle = wholeAttr(esc, cut, why !== null ? why : xl ? xl.why : lone ? loneText() : undefined)
          st += fits
          // A Yes/No column draws a checkbox: the dataset's own boolean type,
          // the same face a spreadsheet's Insert ▸ Checkbox gives a cell.
          const face = this.cellFace(c.type === 'bool' && !isErr(v) ? checkState(v) : null,
            fv !== undefined || c.formula !== undefined || (c.kind !== undefined && !!comp) || overOwnsValue(over), rule ?? null, v, esc(oneLine(shown)))
          return `<div class="dg-cell${note}${bad}${inSel ? ' dg-sel' : ''}${isCursor ? ' dg-cursor' : ''}${hit}${fz.cls}${dvCls}${lone}${xl?.cls ?? ''}"${dvTitle} ` +
            `role="gridcell" aria-colindex="${ariaColIndex(ci)}" aria-selected="${inSel}" ` +
            // THE ROVING TABINDEX. Exactly one cell in the grid is in the tab
            // order and it is the cursor — 300 focusable cells would mean 300
            // Tab presses to get past the grid, and Tab already means "next
            // cell" inside it (select.ts owns that key).
            `tabindex="${isCursor ? 0 : -1}" ` +
            `data-col="${esc(c.id)}" data-ci="${ci}" style="${fz.st}${st}">${bar}${cfIconSlot(cf)}<span class="dg-v">${face}</span>${dvArrow}</div>`
        }).join('') + '</div>')
    }
    this.paintEmptyGrid(gridN * ROW_H)
    this.head.innerHTML = this.header()
    this.table.innerHTML = body.join('') + this.outline() + this.antsHtml((b) => this.datasetRect(b))
    hydrateCfIcons(this.table)
    // `totalsRow()` returns '' when the sheet declares no totals, but the
    // element keeps its 2px top rule and its 20px of height — so a sheet with
    // no totals drew a heavy line across the grid under nothing at all. Hide
    // the row rather than the border: the border IS the row's whole appearance
    // when it is empty.
    const totals = this.totalsRow()
    this.foot.hidden = totals === ''
    this.foot.innerHTML = totals
    if (totals === '') this.foot.removeAttribute('aria-rowindex')
    else this.foot.setAttribute('aria-rowindex', String(ariaRowIndex(gridN)))
    this.gridEl.setAttribute('aria-rowcount', String(ariaRowCount(n, front >= 0, totals !== '')))
    this.gridEl.setAttribute('aria-colcount', String(ariaColCount(cols(s).length)))
    // The grid's accessible name is the SHEET's name — data, not a UI string,
    // so there is nothing here to translate.
    if (s.name) this.gridEl.setAttribute('aria-label', s.name)
    if (this.store.readOnly) this.gridEl.setAttribute('aria-readonly', 'true')
    else this.gridEl.removeAttribute('aria-readonly')
    this.paintNote()
    this.wire()
    decorateKinds(this.table, this.store, s)
    this.restoreFocus(hadFocus)
    // AFTER wire(), so anything decorating cells finds the real nodes. The
    // comments overlay used a MutationObserver on the sizer before this
    // existed — correct, and a microtask on every paint for something the
    // grid already knows.
    this.onPaint?.()
  }

  
  /**
   * How many stored values in a numeric column are not numbers — a cache,
   * cleared on every `doc` event, because the header is repainted on every
   * scroll and a full-column scan per scroll is the wrong cost model.
   * `Column.failed` is the count that an import took: of texts among days or yes and
   * no, and in a file from before 0.3.0 of what came in blank; this is the live count
   * of values that are there and are not numbers. The badge shows their sum.
   */
  private mistyped = new Map<string, number>()
  private mistypedCount(c: Column): number {
    if (!isNumericType(c.type) || c.formula) return 0
    const hit = this.mistyped.get(c.id)
    if (hit !== undefined) return hit
    const d = this.sheet.data[c.id]
    let n = 0
    if (d) {
      const rows = rowCount(this.sheet)
      for (let r = 0; r < rows; r++) if (mistypedWhy(c, readCell(d, r)) !== null) n++
    }
    this.mistyped.set(c.id, n)
    return n
  }

  /** The formula stored at a canonical position, if any. */
  private formulaAtPos(row: number, col: number): string | undefined {
    const s = this.sheet
    const c = s.columns[col]
    if (!c) return undefined
    const rid = ridForDataRow(s, row)
    const f = s.cells?.[`${c.id}:${rid}`]?.f
    return typeof f === 'string' && f !== '' ? f : undefined
  }

  private hasCellFormulas(): boolean {
    const cells = this.sheet.cells
    if (!cells) return false
    for (const k in cells) if (typeof cells[k]?.f === 'string') return true
    return false
  }

  
  /** The computed value of a cell formula at a canonical position, if it has one. */
  private cellFormulaValue(row: number, colId: string): unknown {
    if (this.cellValues === EMPTY_CELLS) return undefined
    const ci = this.sheet.columns.findIndex((c) => c.id === colId)
    if (ci < 0) return undefined
    const k = cellKey(row, ci)
    return this.cellValues.has(k) ? this.cellValues.get(k) : undefined
  }

  /**
   * The appender — the one row past the data, and the whole of the dataset's
   * frontier. See the `frontierRow` note for why it is one row and not twenty.
   *
   * It is a REAL DOM ROW, which is the entire point: it can be clicked,
   * arrowed onto, and typed into, and each of those is something the painted
   * lattice it replaces could not do. Its gutter shows `+` rather than a
   * number, because the row it would be numbered is not there yet — that is
   * the visual difference between an invitation and a row of data, and it is
   * the signal that was missing.
   *
   * No `data-rid`: it has no row identity because it is not a row of the file.
   * That also keeps it out of `wire()`'s `.dg-row[data-rid]` sweep and out of
   * comments.ts's rid lookup, neither of which has anything to say about it.
   */
  private frontierRowHtml(i: number): string {
    const box = this.sel.bounds()
    const rowSelected = i >= box.top && i <= box.bottom
    const hint = esc(t('This sheet has exactly the rows it has. Type here to add one.'))
    return `<div class="dg-row dg-add-row" role="row" aria-rowindex="${ariaRowIndex(i)}" ` +
      `data-row="${i}" data-addrow="1" title="${hint}" style="top:${i * ROW_H}px">` +
      `<div class="dg-cell dg-gutter dg-add-gutter${rowSelected ? ' dg-gutter-on' : ''}" ` +
      `role="rowheader" aria-colindex="1" aria-label="${esc(t('Add a row'))}" data-rowhead="${i}">+</div>` +
      cols(this.sheet).map((c, ci) => {
        const inSel = this.sel.ranges().some((rg) => contains(rg, i, ci))
        const isCursor = this.sel.cursor.row === i && this.sel.cursor.col === ci
        const fz = this.freeze(ci)
        return `<div class="dg-cell dg-add-cell${inSel ? ' dg-sel' : ''}${isCursor ? ' dg-cursor' : ''}${fz.cls}" ` +
          `role="gridcell" aria-colindex="${ariaColIndex(ci)}" aria-selected="${inSel}" ` +
          `tabindex="${isCursor ? 0 : -1}" aria-label="${esc(t('Add a row'))}" ` +
          `data-col="${esc(c.id)}" data-ci="${ci}" style="${fz.st}width:${colW(c)}px"></div>`
      }).join('') + '</div>'
  }

  /** Does the keyboard currently live inside this grid? */
  private hasFocus(): boolean {
    const a = typeof document === 'undefined' ? null : document.activeElement
    // a view board (viewbar.ts) is drawn inside the host, OVER the grid: a
    // form field focused there is not the grid's, and a repaint must not take it.
    // Nor a chart that sits on the cells (sheetchartui.ts), nor the Find bar: its own search repaints,
    // and so does a colleague's edit, and the rest of the word went into the cell.
    return !!a && a !== document.body && this.host.contains(a) && !a.closest('.dxv-board, .dx-sc, .dx-find')
  }

  /**
   * Put focus back where it was — on the CURSOR cell, which the paint has just
   * replaced.
   *
   * Every paint rebuilds `.dg-sizer`'s innerHTML, so the focused cell is
   * destroyed roughly forty times a second while somebody holds an arrow key
   * down. Without this, `document.activeElement` falls to BODY on the first
   * keystroke and the grid stops being a focusable thing at all — which is
   * exactly the state the audit found.
   *
   * The scroller is the fallback, never BODY: the cursor can be scrolled clean
   * out of the window (it is virtualised), and focus landing on the document
   * body would drop the reader out of the grid entirely.
   */
  private restoreFocus(had: boolean): void {
    const cur = this.sel.cursor
    const cell = this.cellEl(cur.row, cur.col)
    // The tab stop, whether or not the grid is focused: exactly one thing in
    // here answers Tab from outside, and it is the cursor cell when that cell
    // is painted and the scroller when it is not.
    if (cell) { cell.tabIndex = 0; this.scroller.tabIndex = -1 } else this.scroller.tabIndex = 0
    if (!had) return
    if (cell) cell.focus({ preventScroll: true })
    else this.scroller.focus({ preventScroll: true })
  }

  /**
   * Rule the EMPTY space past the last row and the last column.
   *
   * A spreadsheet's grid does not stop where the data stops — Excel and Sheets
   * both rule the whole window, and that continuing lattice is a good part of
   * what makes a grid read as a sheet rather than as a table someone put on a
   * web page. dash drew rows only where rows existed, so an eight-row workbook
   * ended in a large white rectangle.
   *
   * Painted as a BACKGROUND on the scrolling element rather than as filler
   * rows: empty rows would be real DOM, would have to be virtualised, and would
   * be selectable and editable — a grid you can type into a thousand rows below
   * your data is a different product decision, and not one to make by accident.
   * The background costs nothing and cannot be clicked.
   *
   * It lives on `.dg-table`, which scrolls WITH the content, so the lines stay
   * aligned to the rows. `background-position` steps it down past the header,
   * which is in normal flow above the sizer.
   *
   * AND IT STOPS AT `contentH`. It used to `repeat-y` forever, which drew ruled
   * rows below the last row of the sheet that looked exactly like empty
   * spreadsheet rows and selected nothing when clicked — the visual half of the
   * lie the appender fixes the other half of. Both layers are now sized to the
   * content and told not to repeat, so what is below the data is plain
   * background: the truthful picture of a sheet that ends. The row lattice is
   * offset past the header; the column rules start at the top of `.dg-table`
   * and so have to be that much taller.
   */
  private paintEmptyGrid(contentH: number): void {
    const vis = cols(this.sheet)
    const line = 'var(--grid-line, #edf0f4)'
    // vertical rules at each column boundary, starting after the gutter
    const stops: string[] = []
    let x = GUTTER_W
    stops.push(`transparent 0 ${x - 1}px`, `${line} ${x - 1}px ${x}px`)
    for (const c of vis) {
      const w = colW(c)
      stops.push(`transparent ${x}px ${x + w - 1}px`, `${line} ${x + w - 1}px ${x + w}px`)
      x += w
    }
    const headH = ROW_H + 20
    this.table.parentElement!.style.backgroundImage =
      `repeating-linear-gradient(to bottom, transparent 0 ${ROW_H - 1}px, ${line} ${ROW_H - 1}px ${ROW_H}px),` +
      `linear-gradient(to right, ${stops.join(',')}, transparent ${x}px)`
    this.table.parentElement!.style.backgroundPosition = `0 ${headH}px, 0 0`
    // The ruled area is exactly as WIDE as the sheet. Excel rules to the window
    // edge because its columns go on forever; dash's do not, and ruling past
    // the last one draws cells that cannot be typed into. So the row rules tile
    // down within the sheet's width and stop, and past the final column is
    // plain background — which is the truthful answer to "is there anything
    // over there".
    this.table.parentElement!.style.backgroundSize =
      `${x}px ${contentH}px, ${x}px ${headH + contentH}px`
    this.table.parentElement!.style.backgroundRepeat = 'no-repeat, no-repeat'
  }

  // --- the empty states ------------------------------------------------------
  //
  // A SHEET WITH NOTHING IN IT IS THE ONE SCREEN THAT CANNOT EXPLAIN ITSELF by
  // showing its contents, and dash had three of them that each showed a
  // rectangle of nothing: a dataset with no rows (a heading strip and a `+`),
  // a dataset with no columns (a corner box and a `+`, and no appender at all
  // because `frontierRow` correctly refuses one when there is nothing to type
  // into), and a brand-new spreadsheet (a lattice, and no reason to believe
  // clicking it would do anything).
  //
  // Each note says WHICH KIND you are in and WHAT THE NEXT GESTURE IS, because
  // those are the two facts a reader is missing and they are the two facts that
  // differ between the kinds. This is the cheapest place in the app to teach
  // the column/cell distinction: it is the only moment the reader has nothing
  // else to look at.
  //
  // NOT SHOWN IN A READ-ONLY WORKBOOK — or rather, shown without its
  // invitation. "Type here to add one" in a file that refuses every keystroke
  // is the same lie the frontier rules already refuse to tell (see
  // `frontierRow`: no appender in a read-only workbook), so the heading stays
  // and the gesture is replaced by the reason there is not one.

  /** What this sheet has to say when it is empty, or null when it is not. */
  private noteFor(): { head: string; body: string } | null {
    const ro = this.store.readOnly
    const cv = this.canvas
    if (cv) {
      // The question is "is there ANY cell", never "how many" — and a `for…in`
      // that returns at its first key is NOT O(1): V8 lists every key of a
      // large map before yielding one. Measured 0.3 to 0.7 s at 500k cells, on
      // every paint, and paint runs on every scroll event. So it is answered
      // once per document change, with the used range (`cvRefresh`).
      this.cvRefresh(cv)
      if (this.cvAny) return null
      return {
        head: t('This sheet is empty'),
        body: ro
          ? t('This workbook is read-only, so there is nothing to add here.')
          : t('Click any cell and type. A spreadsheet is typed by cell and its grid does not end, so =SUM( works anywhere.'),
      }
    }
    const s = this.sheet
    if (cols(s).length === 0) {
      return {
        head: t('This dataset has no columns'),
        body: ro
          ? t('This workbook is read-only, so there is nothing to add here.')
          : t('A dataset is typed by column: each one has a name and a type. Add the first with the + at the end of the heading row.'),
      }
    }
    if (rowCount(s) > 0) return null
    return {
      head: t('This dataset has no rows'),
      body: ro
        ? t('This workbook is read-only, so there is nothing to add here.')
        : t('Type in the row marked + above to write the first one, or paste a block of rows into it.'),
    }
  }

  /**
   * Put the empty state on screen, or take it off. Called once per paint.
   *
   * The DATASET's note is in NORMAL FLOW under `.dg-table`, so it lands on the
   * desk immediately below the object's bottom edge — the desk is what says
   * "the table ended here" and the note is what says why there is so little of
   * it. The SPREADSHEET's floats over the lattice near A1 instead
   * (`.dg-note-float`, pointer-events: none), because that kind has no desk to
   * put anything on: its grid runs to the window edge by design and a note
   * below the content would be a thousand rows down.
   */
  private paintNote(): void {
    const el = this.noteEl
    const n = this.noteFor()
    if (!n) {
      if (!el.hidden) { el.hidden = true; el.innerHTML = '' }
      return
    }
    const cls = this.canvas ? 'dg-note dg-note-float' : 'dg-note'
    const html = `<b>${esc(n.head)}</b><span>${esc(n.body)}</span>`
    if (el.className !== cls) el.className = cls
    if (el.innerHTML !== html) el.innerHTML = html
    el.hidden = false
  }

  /**
   * A dataset cell formula's computed value, by rid — undefined when the cell
   * holds no formula (or the sheet is a canvas). The record card reads it so a
   * field with its own `=…` shows what the grid shows, not the stale stored value.
   */
  cellFormulaValueAt(rid: number, colId: string): unknown {
    if (this.canvas) return undefined
    const r = dataRow(this.sheet, rid)
    return r < 0 ? undefined : this.cellFormulaValue(r, colId)
  }

  /** The value under the cursor — the properties panel's format sample. */
  cursorValue(): unknown {
    return this.valueAt(this.sel.cursor.row, this.sel.cursor.col)
  }

  /** What a SPREADSHEET cell shows (a formula's result) — Flash Fill's sources. */
  shownValue(row: number, col: number): unknown { return this.cvValueAt(row, col) }

  /** What a dataset cell SHOWS at a CANONICAL row — `valueAt` without the view's
   *  sort or filter. Data ▸ Remove duplicates compares stored order (dedupe.ts). */
  dataValue(row: number, colId: string, rid: number): unknown {
    const s = this.sheet
    const fv = this.cellFormulaValue(row, colId)
    if (fv !== undefined) return fv
    const over = s.cells?.[`${colId}:${rid}`]
    if (over && 'v' in over) return over.v
    const comp = this.computed.get(colId)
    return comp ? comp[row] : readCell(s.data[colId], row)
  }

  /** Value at a visible position — Create from selection reads its labels here. */
  cellValue(row: number, col: number): unknown { return this.valueAt(row, col) }

  /** The selection's rectangle — the Name Box's "3R x 2C" and its definitions. */
  selectionBox(): { top: number; left: number; bottom: number; right: number } {
    const b = this.sel.bounds()
    return { top: b.top, left: b.left, bottom: b.bottom, right: b.right }
  }

  /**
   * Select a rectangle with the cursor at its top-left — the Name Box's `B2:C4`.
   * The far corner is revealed first so a spreadsheet's extent grows to hold
   * it. False when the rectangle is not on this sheet (a dataset row past its
   * end), and then nothing moved.
   */
  selectRange(top: number, left: number, bottom: number, right: number): boolean {
    this.revealCell(bottom, right)
    this.revealCell(top, left)
    if (this.sel.cursor.row !== top || this.sel.cursor.col !== left) return false
    if (bottom !== top || right !== left) {
      this.sel.extendTo(bottom, right)
      this.paint()
      this.announce()
    }
    return true
  }

  /** Value at a VISIBLE position — what the clipboard and the status bar read. */
  private valueAt(row: number, ci: number): unknown {
    if (this.canvas) return this.cvValueAt(row, ci)
    const s = this.sheet
    const c = cols(s)[ci]
    if (!c) return null
    const rid = ridAt(this.store, s, row)
    // The appender has no rid, and reading through a -1 asks every column for
    // index -1 — `undefined` dressed up as a value the sheet does not hold.
    if (rid < 0) return null
    const r = dataRow(s, rid)
    const fv = this.cellFormulaValue(r, c.id)
    if (fv !== undefined) return fv
    const over = s.cells?.[`${c.id}:${rid}`]
    if (over && 'v' in over) return over.v
    const comp = this.computed.get(c.id)
    return comp ? comp[r] : readCell(s.data[c.id], r)
  }

  /** Write a block of values starting at a visible position. One undo step. */
  private writeBlock(row: number, ci: number, block: unknown[][], extra: Patch[] = []): void {
    if (this.canvas) { this.writeCanvasBlock(row, ci, block); return }
    const s = this.sheet
    const vis = cols(s)
    const patches: Patch[] = [...extra], own: string[] = [], left: unknown[] = []
    const done = new Set(extra.flatMap((p) => (p.op === 'setOverrides' ? p.keys : [])))
    const byCol = new Map<string, { rids: number[]; v: unknown[] }>()
    block.forEach((line, dr) => {
      line.forEach((val, dc) => {
        const c = vis[ci + dc]
        if (!c || c.formula) return          // a computed column is defined by
        const rid = ridAt(this.store, s, row + dr)  // its expression, not by a paste
        if (rid < 0) return
        const had = s.cells?.[`${c.id}:${rid}`]
        if (holdsContent(had) && !done.has(`${c.id}:${rid}`)) { own.push(`${c.id}:${rid}`); left.push(withoutContent(had)) }
        const e = byCol.get(c.id) ?? { rids: [], v: [] }
        // (text from another program: `777` in a column of numbers is a number, as it is typed)
        e.rids.push(rid); e.v.push(typeof val === 'string' && c.type !== 'text' && !c.kind ? plainNumber(c, val) ?? coerceForColumn(val, c.type) : val)
        byCol.set(c.id, e)
      })
    })
    for (const [col, e] of byCol) patches.push({ op: 'setCells', sheet: s.id, col, rids: e.rids, v: e.v })
    if (own.length) patches.push({ op: 'setOverrides', sheet: s.id, keys: own, v: left as never, dropEmpty: true })
    if (patches.length) this.store.commit(patches)
  }

  /** Clear every selected cell — one undo step, formula COLUMNS untouched. */
  clearSelection(soft = false): void {
    if (this.canvas) { this.clearCanvasSelection(soft); return }
    const s = this.sheet
    const b = this.sel.bounds()
    const block: unknown[][] = []
    for (let r = b.top; r <= b.bottom; r++) block.push(new Array(b.right - b.left + 1).fill(null))
    // Clearing a cell has to drop its FORMULA too, not just blank the stored
    // value underneath it. Writing nulls alone left the formula in place and it
    // simply recomputed, so a cut appeared to do nothing and Delete on a
    // formula cell was a no-op.
    const keys: string[] = []
    const overs: Array<Record<string, unknown> | null> = []
    const vis = cols(s)
    for (let r = b.top; r <= b.bottom; r++) {
      for (let c = b.left; c <= b.right; c++) {
        const col = vis[c]
        if (!col) continue
        const rid = ridAt(this.store, s, r)
        const key = `${col.id}:${rid}`
        const had = s.cells?.[key]
        if (!holdsContent(had)) continue
        keys.push(key)
        overs.push(withoutContent(had) as Record<string, unknown> | null)
      }
    }
    // ONE commit, so one ⌘Z puts back both the values and the formulas.
    this.writeBlock(b.top, b.left, block, keys.length
      ? [{ op: 'setOverrides', sheet: s.id, keys, v: overs as never, dropEmpty: true }]
      : [])
  }

  /**
   * Write the formula bar's contents into the active cell.
   *
   * Answers why it REFUSED, or null when it wrote (or had nothing to do). The
   * one refusal is a spreadsheet formula that does not parse — the same check
   * the in-cell editor makes, so the bar is not the door that lets `=A11+` in.
   */
  /** The formula bar (main.ts): references can be put into it by a click; is it left with all that was typed in it? */
  bar: HTMLTextAreaElement | null = null
  leaveBar?: () => boolean
  /** The cell that is open in the grid is left, with what was typed in it. False: it cannot be entered as it is. */
  leaveCell(): boolean {
    this.table.querySelector<HTMLElement>('.dg-editing')?.onblur?.(new FocusEvent('blur'))
    return !this.table.querySelector('.dg-editing.dv-refused')
  }
  /** (main.ts) a formula for the whole column: taken, or why not */
  columnFormula?: (sheet: TableSheet, col: Column, text: string) => string | null
  /** The cell of a spreadsheet that the bar was opened for, as rows and columns come and go (`linesMoved`, `recordsMoved`). */
  barAt: Pos | null = null
  /**
   * Writes into the cell that the bar shows now; the answer is `setActiveCell`'s. WHAT THE BAR HOLDS BELONGS TO THE CELL, THE COLUMN AND THE
   * SHEET IT WAS OPENED FOR, by identity: nothing here asks where the cursor is by the time it is entered.
   */
  barWrites(): (text: string) => string | null {
    const id = this.sheetId, c = this.canvas ? undefined : cols(this.sheet)[this.sel.cursor.col], first = c && !this.isFrontier(this.sel.cursor.row) ? ridAt(this.store, this.sheet, this.sel.cursor.row) : -1
    let rid = first
    const at = this.barAt = this.canvas ? { ...this.sel.cursor } : null, rec = at && this.placedAt(at.row, at.col) ? this.onRecord : null
    return (text) => {
      if (this.sheetId !== id) { this.onEditLost?.('sheet', text); return null } // (`setSheet` has asked before)
      if (this.store.readOnly) return null
      if (at) {
        const to = rec ? this.placedSpot(rec) : at
        if (!to) { this.onEditLost?.('row', text); return null }
        return this.setActiveCell(text, to)
      }
      const s = this.sheet, col = c && s.columns.find((x) => x.id === c.id)
      if (col && text.trim().startsWith('=')) return this.columnFormula ? this.columnFormula(s, col, text) : null
      if (col && first < 0) {
        const why = this.refusal(columnRule(col), coerceForColumn(this.asDay(text, col), col.type)), row = why === null ? this.appendRows(1, true) : -1
        if (why !== null) return why
        rid = row < 0 ? -1 : ridAt(this.store, this.sheet, row)
        this.fresh = rid < 0 ? null : { sheet: id, rid, step: this.store.lastStep()! }
      }
      if (!col || dataRow(this.sheet, rid) < 0) { this.onEditLost?.(col ? 'row' : 'col', text); return null }
      const w = datasetWrite(this.sheet, col, rid, this.asDay(text, col))
      if ('refused' in w) return w.refused
      if (w.patches.length) this.entering(text, () => this.store.commit(w.patches))
      if (this.fresh?.rid === rid) this.settleRow(w.patches.length > 0)
      this.askRow(text, id, col.id, rid)
      return null
    }
  }
  /** While `text`, typed in a cell or the bar, is entered: a protected sheet that refuses it says what it was (protectui.ts). */
  private entering(text: string, write: () => void): void { this.store.entering = text; try { write() } finally { this.store.entering = null } }
  setActiveCell(text: string, cur: Pos = this.sel.cursor): string | null {
    // On a SPREADSHEET a leading `=` is a cell formula, full stop. The dataset
    // path sends it to the COLUMN's expression because that is where a dataset
    // keeps one; here there is no column to own it, which is the whole reason
    // this kind exists — `=SUM(A1:A5)` under a block of numbers had nowhere to
    // land.
    if (this.canvas) {
      if (this.store.readOnly) return null
      const key = canvasKey(cur.row, cur.col)
      const ph = this.placed.length ? placedHit(this.placed, cur.row, cur.col) : null
      if (ph) {
        const r = placedTextPatch(ph, ph.part === 'row' ? this.asDay(text, ph.col) : text, coerceForColumn)
        if ('refused' in r) return this.placedRefusalText(r.refused)
        this.entering(text, () => this.store.commit(r.patches))
        if (ph.part === 'row' && ph.col) this.askRow(text, ph.judged.table.id, ph.col.id, ridForDataRow(ph.judged.table, ph.ri))
        return null
      }
      const had = this.canvas.cells[key]
      if (isFormula(text.trim()) && !isTextFormat(had?.format)) {
        const why = formulaRefusal(text.trim())
        if (why !== null) return why
      }
      const next = this.keyedCell(had, text)
      if (next !== null || had !== undefined) this.entering(text, () => this.writeCanvas({ [key]: next }, undefined, text))
      this.askCells(text, [key])
      return null
    }
    return this.setActiveDatasetCell(text)
  }

  private setActiveDatasetCell(text: string): string | null {
    const c = cols(this.sheet)[this.sel.cursor.col]
    if (!c || this.store.readOnly) return null
    if (text.trim().startsWith('=')) {
      // a leading = in the formula bar sets the COLUMN's expression: dash's
      // formulas are per column, so this is the honest place for it to land
      return this.columnFormula ? this.columnFormula(this.sheet, c, text) : null
    }
    // A VALUE needs a row to live in, so the formula bar over the appender
    // appends one — the same rule as typing into the cell directly. (The `=`
    // branch above does not: a column formula is a property of the column and
    // wants no new row.)
    if (!this.materialiseCursorRow()) return null
    const rid = ridAt(this.store, this.sheet, this.sel.cursor.row)
    if (rid < 0) return null
    const w = datasetWrite(this.sheet, c, rid, text)
    if ('refused' in w) { this.settleRow(false); return w.refused }
    if (w.patches.length) this.store.commit(w.patches)
    this.settleRow(w.patches.length > 0)
    return null
  }

  /**
   * The clip this grid last copied — formulas and all.
   *
   * The SYSTEM clipboard carries values, because that is what every other
   * application expects to receive: paste into Numbers or a mail message and
   * `=D1*3` is not useful there, £37,200 is. But pasting back into a
   * spreadsheet has to preserve the formula, so the copy is remembered here and
   * a paste whose text still MATCHES what we wrote is recognised as our own.
   * That is how Excel and Sheets behave, and the text comparison is what makes
   * it honest: copy something else in between and the match fails, so a stale
   * internal clip can never be pasted in place of what the user actually
   * copied.
   */
  private clip: {
    tsv: string
    /** `up`: so many rows further down is where it was taken than where it lies in the block (filtered rows are left out) */
    block: ClipLine[]
    /** what a cut took away: its look goes when it is pasted (`movedOut`) */
    from?: Array<{ name: string; dress: Dress; held: boolean; table?: { sheet: string; at: string } }>
    /** a CUT, not a copy — see writeClip for why that changes the answer */
    cut?: boolean
    /** the step of undo that emptied the cells: the paste belongs to it */
    step?: object
  } | null = null

  /**
   * ⌘C and ⌘X, as one method — because the gutter menus' Copy and Cut are the
   * SAME gesture reached with a mouse, and two implementations of a cut is how
   * one of them forgets to set `clip.cut` and pastes a copy instead.
   */
  copyToClipboard(cut: boolean): void {
    navigator.clipboard?.writeText(this.copyTsv()).catch(() => { /* a browser that refuses the clipboard still gets the internal clip */ })
    const box = this.sel.bounds()
    if (cut) {
      if (this.clip) { this.clip.cut = true; this.clip.from = this.cutFrom(box) }
      const n = this.store.revision
      this.clearSelection(true)
      if (this.clip) this.clip.step = this.store.revision === n ? undefined : this.store.lastStep() ?? undefined
      this.cutRuns = this.canvas ? this.runsCut(box) : null
    }
    noteCut(cut && this.cutRuns && this.clip && pointedAt(this.store.doc, this.clipSheet, this.cutRuns.rows, this.cutRuns.cols) ? this.clip.tsv : null)
    // THE MARCHING ANTS. Set AFTER a cut's clear, whose own doc event would
    // otherwise count as "the next edit" and take them straight down again.
    this.copyMark = { sheet: this.sheetId, box }
    this.paint()
  }

  /**
   * What was last copied, outlined with a dashed "marching ants" border until
   * Escape, the next edit, a paste, or a view change, as in Excel, Sheets and
   * Numbers. Without it ⌘C changed nothing on screen and the only proof that
   * anything had been copied was pasting it somewhere.
   */
  private copyMark: { sheet: string; box: Box } | null = null
  private keepMark = false
  /** the sheet the clip was taken from */
  private clipSheet = ''
  /** what the sheets were called then, which is how the formulas in it name them */
  private clipNames = new Map<string, string>()
  private clipRenamed(): void {
    const turn: Array<[string, string]> = []
    for (const x of this.store.doc.sheets) {
      const was = this.clipNames.get(x.id)
      if (was !== undefined && was !== x.name) turn.push([was, x.name])
      this.clipNames.set(x.id, x.name)
    }
    // (first all of them to names that nobody has: two may have changed theirs with each other)
    const mid = (i: number): string => `\u0002${i}`
    if (turn.length) for (const l of this.clip?.block ?? []) for (const c of l) if (c.f !== undefined) c.f = turn.reduce((f, [, to], i) => renameSheetRefs(f, mid(i), to), turn.reduce((f, [was], i) => renameSheetRefs(f, was, mid(i)), c.f))
  }
  /** the rows and columns that were cut from a spreadsheet, each with its place in the block; `all`: whole ones */
  private cutRuns: { rows: Run[]; cols: Run[]; all?: 'row' | 'col'; stays?: boolean } | null = null
  private runsCut(b: Box): NonNullable<Grid['cutRuns']> {
    const rows: Run[] = [], w = this.sel.ranges().length === 1 ? this.wholeRanges()[0] : undefined
    let n = 0
    for (const [p, q] of unfiltered(this.canvas!, b.top, b.bottom)) { rows.push([p, q, n]); n += q - p + 1 }
    // (a table that lies there keeps its headings, its totals and what it calculates)
    const stays = this.placed.some((j) => { for (const [p, q] of rows) for (let r = Math.max(p, j.rect.r0); r <= Math.min(q, j.rect.r1); r++) for (let c = Math.max(b.left, j.rect.c0); c <= Math.min(b.right, j.rect.c1); c++) { const h = placedHit([j], r, c); if (h && (h.part !== 'row' || h.col?.formula)) return true } return false })
    return { rows, cols: [[b.left, b.right, 0]], ...(stays ? { stays } : {}), ...(w?.bottom === CANVAS_MAX_ROWS - 1 ? { all: 'col' as const } : w?.right === CANVAS_MAX_COLS - 1 ? { all: 'row' as const } : {}) }
  }
  /** Cells that are cut are moved, and those that point at them say so: where a table that lies there would not take one, none are. */
  noPlace(row: number, col: number): boolean {
    if (!this.placed.length || !this.clip?.cut || !this.moveTo(row, col)) return false
    const no = this.clip.block.some((l, dr) => l.some((x, dc) => {
      const h = placedHit(this.placed, row + dr, col + dc)
      return !!h && (h.part !== 'row' || !h.col || !!h.col.formula || x.f !== undefined || (x.v !== null && x.v !== undefined && x.v !== '' && !this.takes(h.col, x.v)))
    }))
    if (no) this.onNotice?.([t('Some of the cells that were cut have no place there: a heading, a calculated column, or a column of another kind. Nothing was pasted.')])
    return no
  }
  /** Paste Special has what was cut too (main.ts) */
  onCutPasted?: (row: number, col: number) => void
  /** What a paste of cut cells at (row, col) moves; null: it is none, or not from one spreadsheet to another. */
  moveTo(row: number, col: number): Move | null {
    const c = this.cutRuns, s = this.canvas
    if (!s || !c || c.stays || !this.clip?.cut || !this.store.doc.sheets.some((x) => x.id === this.clipSheet && x.kind === 'canvas') || this.cutUndone()) return null
    const go = (runs: Run[], at: number, max: number, all: boolean, beyond: (last: number) => boolean): Run[] => {
      const l = runs.map(([a, b, to]): Run => [a, Math.min(b, a + max - 1 - at - to), to + at]).filter((r) => r[1] >= r[0]), z = l[l.length - 1]
      // (whole columns: down to the last row, if nothing stands there that the paste leaves alone)
      if (all && at === 0 && z && z[2] === z[0] && !beyond(z[1])) z[1] = max - 1
      return l
    }
    const used = (f: (p: { row: number; col: number }) => boolean): boolean => Object.keys(s.cells).some((k) => { const p = canvasPos(k); return !!p && f(p) }), w = c.cols.reduce((n, r) => Math.max(n, r[2] + r[1] - r[0]), 0), h = c.rows.reduce((n, r) => Math.max(n, r[2] + r[1] - r[0]), 0)
    return {
      from: this.clipSheet, to: s.id,
      rows: go(c.rows, row, CANVAS_MAX_ROWS, c.all === 'col', (z) => used((p) => p.row > z && p.col >= col && p.col <= col + w)),
      cols: go(c.cols, col, CANVAS_MAX_COLS, c.all === 'row', (z) => used((p) => p.col > z && p.row >= row && p.row <= row + h)),
    }
  }

  /** Is something marked as copied? (the rig's and Escape's question) */
  hasCopyMark(): boolean { return this.copyMark !== null }

  clearCopyMark(): boolean {
    if (!this.copyMark) return false
    this.copyMark = null
    this.paint()
    return true
  }

  /** What the open editor began with has moved too (`linesMoved`). */
  private editorMoved: ((f: (text: string) => string) => void) | null = null
  /** Somebody deleted the row, the column or the sheet this person was typing in. */
  onEditLost?: (axis: 'row' | 'col' | 'sheet' | 'locked', text: string) => void
  /** …the sheet on screen is not there any more, and another one is about to be shown */
  onSheetGone?: () => void

  /**
   * Rows or columns were put into a spreadsheet or taken out of it. Everything on screen
   * that says WHERE goes with its cells: the editor and what is typed in it, the selection,
   * the copy marks and the clip, and the part of the sheet in view. `own`: this person did
   * it, and the selection is already where they want it.
   */
  linesMoved(s: { sheet: string; axis: 'row' | 'col'; at: number; count: number }, own = false): void {
    docChanged(this.store.doc)
    this.cvDirty = true
    const { axis, at, count } = s, row = axis === 'row'
    const m = shiftReader(s.sheet, axis, at, count, sheetNames(this.store.doc.sheets))
    // a formula being typed, on whichever sheet, may point there
    const cell = this.editing || this.cvEditing ? this.table.querySelector<HTMLElement>('.dg-editing') : null
    if (cell) {
      const text = cell.textContent ?? '', to = (x: string): string => (x.startsWith('=') ? m.text(x, this.sheetId) : x)
      if (to(text) !== text) {
        const c = this.caretIn(cell)
        cell.textContent = to(text)
        if (c) this.setCaret(cell, to(text.slice(0, c.start)).length, to(text.slice(0, c.end)).length)
      }
      this.editorMoved?.(to)
      this.point = null
    }
    if (this.copyMark?.sheet === s.sheet) {
      const b = this.copyMark.box, x = m.span(s.sheet, axis, row ? b.top : b.left, row ? b.bottom : b.right)
      this.copyMark = x ? { sheet: s.sheet, box: row ? { ...b, top: x[0], bottom: x[1] } : { ...b, left: x[0], right: x[1] } } : null
      this.keepMark = !own
    }
    if (this.clip && this.clipSheet) {
      // (what was copied on another sheet may point here)
      for (const l of this.clip.block) for (const c of l) { if (c.f !== undefined) c.f = m.text(c.f, this.clipSheet) }
      if (this.clipSheet === s.sheet) {
        if (this.cutRuns) { const c = this.cutRuns, k = row ? 'rows' as const : 'cols' as const; c[k] = shiftRuns(c[k], at, count, (row ? CANVAS_MAX_ROWS : CANVAS_MAX_COLS) - 1) }
        if (row) this.clipTop = m.near(s.sheet, axis, this.clipTop ?? 0); else this.clipLeft = m.near(s.sheet, axis, this.clipLeft ?? 0)
      }
    }
    if (own) { if (this.copyMark) this.paint(); return }
    if (s.sheet !== this.sheetId || !this.canvas) return
    const e = this.cvEditing
    if (e && !e.pt) {
      const to = m.span(s.sheet, axis, row ? e.row : e.col, row ? e.row : e.col)
      if (to) { if (row) e.row = to[0]; else e.col = to[0] } else {
        this.cvEditing = null
        this.editorMoved = null
        if (cell) { cell.onblur = null; cell.remove(); this.onEditLost?.(axis, cell.textContent ?? '') }
      }
    }
    if (this.barAt) { const b = this.barAt, to = m.span(s.sheet, axis, row ? b.row : b.col, row ? b.row : b.col); if (to) { if (row) b.row = to[0]; else b.col = to[0] } } // (gone: main.ts says so)
    const go = (p: { row: number; col: number }): void => { if (row) p.row = m.near(s.sheet, axis, p.row); else p.col = m.near(s.sheet, axis, p.col) }
    // (whole rows and columns reach the edge of the sheet, and still do)
    this.sel.rows = Math.max(this.sel.rows, this.sel.rows + (row ? count : 0))
    this.sel.cols = Math.max(this.sel.cols, this.sel.cols + (row ? 0 : count))
    for (const p of [this.sel.cursor, ...this.sel.ranges().flatMap((x) => [x.anchor, x.head])]) go(p)
    // what is read stays where it is on the screen
    const cv = this.canvas, n = Math.abs(count), d = count > 0 ? 1 : -1
    if (row) {
      const rs = this.rowSizes(cv, at + n + 1)
      if (rs.top(at) < this.scroller.scrollTop) this.scroller.scrollTop += d * n * (rs.top(at + 1) - rs.top(at) || ROW_H)
    } else {
      const l = this.colLefts(cv, at + n + 1)
      if (l[at] - GUTTER_W < this.scroller.scrollLeft) this.scroller.scrollLeft += d * (l[at + n] - l[at])
    }
  }

  /**
   * Somebody else sorted a list here, and records lie in other rows. What is being typed goes to the record it was begun
   * in, and so does the cursor, when it is on one cell: what is typed next is meant for what is seen. A range stays, but
   * not while somebody types in the bar (`bar`).
   * Returns the cell it was on and the one it is on now, or null.
   */
  recordsMoved(s: { sheet: string; to: (row: number, col: number) => number }, bar = false): { row: number; col: number; to: number } | null {
    docChanged(this.store.doc)
    this.cvDirty = true
    const m = this.copyMark, b = m?.box
    if (m && b && m.sheet === s.sheet) {
      let same = true
      for (let c = b.left; same && c <= Math.min(b.right, b.left + 200); c++) for (let r = b.top; same && r <= Math.min(b.bottom, b.top + 5_000); r++) if (s.to(r, c) !== r) same = false
      if (!same) this.copyMark = null // (what was copied can still be pasted)
    }
    if (s.sheet !== this.sheetId || !this.canvas) return null
    const e = this.cvEditing, cur = this.sel.cursor, all = this.sel.ranges(), box = this.sel.bounds(), single = all.length === 1 && box.top === box.bottom && box.left === box.right, on = e && !e.pt ? e : bar && this.barAt ? this.barAt : single || bar ? cur : null
    if (!on) return null
    const { row, col } = on, to = s.to(row, col)
    if (to === row) return null
    if (e && !e.pt) {
      const cell = this.table.querySelector<HTMLElement>('.dg-editing')
      if (to < 0) {
        this.cvEditing = null
        this.editorMoved = null
        if (cell) { cell.onblur = null; cell.remove(); this.onEditLost?.('row', cell.textContent ?? '') }
        return null
      }
      if (cell) {
        const text = cell.textContent ?? '', now = followRow(text, row, to), c = now === text ? null : this.caretIn(cell)
        if (now !== text) { cell.textContent = now; if (c) this.setCaret(cell, followRow(text.slice(0, c.start), row, to).length, followRow(text.slice(0, c.end), row, to).length) }
        this.editorMoved?.((x) => followRow(x, row, to))
      }
      this.point = null
      e.row = to
    }
    if (bar && this.barAt && to >= 0) this.barAt = Object.assign(this.barAt, { row: to })
    // (of a range what is typed in the bar goes to one cell: that one is what is selected then)
    if (to >= 0 && cur.row === row && cur.col === col && (single || bar)) { if (single) for (const p of [cur, all[0].anchor, all[0].head]) p.row = to; else this.sel.moveTo(to, col) }
    return { row, col, to }
  }

  /** The ants, as a box over the rows; `place` turns a Box into geometry. */
  /** the menu of a filtered column (sheetfilterui.ts), and the boxes of the tables that lie on this sheet */
  onSheetFilter?: (col: number) => void
  placedBoxes(): Box[] { return this.placed.map(({ rect: r }) => ({ top: r.r0, left: r.c0, bottom: r.r1, right: r.c1 })) }
  /** The buttons in the headers of a filter: a funnel where a condition hides rows. The keyboard has Alt+↓ on the cell. */
  private filterButtons(s: CanvasSheet, c0: number, c1: number): string {
    const f = filterOf(s)
    if (!f || runAt(hiddenRows(s), f.r0)) return ''
    let out = ''
    for (let c = Math.max(c0, f.c0); c <= Math.min(c1, f.c1); c++) {
      const g = this.canvasRect({ top: f.r0, bottom: f.r0, left: c, right: c })
      if (!g || g.width < 24) continue
      const on = f.by.some((b) => b.c === c && !b.old), name = String(this.valueAt(f.r0, c) ?? '') || canvasKey(0, c).slice(0, -1)
      out += `<button class="dg-fbtn${on ? ' on' : ''}" data-fcol="${c}" tabindex="-1" aria-haspopup="dialog" aria-label="${esc(on ? t('Filter “{name}”: rows are hidden', { name }) : t('Filter “{name}”', { name }))}" style="left:${g.left + g.width - 21}px;top:${g.top + Math.max(2, g.height - 21)}px">${on ? '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 2h10L7 7v4L5 10V7z"/></svg>' : '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5h7L6 8.5z"/></svg>'}</button>`
    }
    return out
  }

  private antsHtml(place: (b: Box) => { left: number; top: number; width: number; height: number } | null): string {
    const m = this.copyMark
    if (!m || m.sheet !== this.sheetId) return ''
    const g = place(m.box)
    if (!g) return ''
    return `<div class="dg-ants" aria-hidden="true" style="left:${g.left}px;top:${g.top}px;width:${g.width}px;height:${g.height}px"></div>`
  }

  /** A visible-position box → its rectangle on the dataset sizer. */
  private datasetRect(b: Box): { left: number; top: number; width: number; height: number } | null {
    const vis = cols(this.sheet)
    if (!vis.length) return null
    const w = (i: number) => colW(vis[i])
    let left = GUTTER_W
    for (let i = 0; i < b.left; i++) left += w(i)
    let width = 0
    for (let i = b.left; i <= b.right && i < vis.length; i++) width += w(i)
    return { left, top: b.top * ROW_H, width, height: (b.bottom - b.top + 1) * ROW_H }
  }

  /** The same for a spreadsheet, whose rows and columns each have a size. */
  private canvasRect(b: Box, held = true): { left: number; top: number; width: number; height: number } | null {
    const s = this.canvas
    if (!s) return null
    const n = Math.max(b.bottom + 1, this.sel.rows)
    const rs = this.rowSizes(s, n)
    const lefts = this.colLefts(s, Math.max(b.right + 1, this.sel.cols, 1))
    if (held && s.frozen) return this.onScreen(b, rs, lefts, { rows: n, cols: lefts.length - 1 })
    const left = lefts[b.left]
    const top = rs.top(b.top)
    return {
      left, top,
      width: lefts[b.right + 1] - left,
      height: rs.top(b.bottom) + rs.height(b.bottom) - top,
    }
  }

  copyTsv(): string {
    const b = this.sel.bounds()
    this.clipSheet = this.sheetId
    this.clipNames = new Map(this.store.doc.sheets.map((x) => [x.id, x.name]))
    const cut = this.canvas && filteredOut(this.canvas).length ? unfiltered(this.canvas, b.top, b.bottom) : null
    const tsv = cut?.length ? cut.map(([p, q]) => tsvFromRange((r, c) => this.valueAt(r, c), { anchor: { row: p, col: b.left }, head: { row: q, col: b.right } } as Range)).join('\n') : tsvFromRange((r, c) => this.valueAt(r, c),
      { anchor: { row: b.top, col: b.left }, head: { row: b.bottom, col: b.right } } as Range)
    const cv = this.canvas
    if (cv) {
      // Visible IS canonical here — there is no order vector to see through —
      // so the offset a paste translates by is measured straight off the
      // selection.
      const block: ClipLine[] = []
      // (rows that a filter hides are not copied)
      for (const [p, q] of cut?.length ? cut : [[b.top, b.bottom]]) for (let r = p; r <= q; r++) {
        const line: ClipLine = [], up = r - b.top - block.length
        for (let c = b.left; c <= b.right; c++) {
          // Inside a placed table the clip is what the TABLE shows: the grid
          // cell hidden under it must not ride out on a copy (placedgrid.ts).
          const f = this.placedAt(r, c) ? undefined : cv.cells[canvasKey(r, c)]?.f
          line.push({ v: this.cvValueAt(r, c), f, dress: this.dressAt(r, c), ...(f && up ? { up } : {}), ...this.noteAlong(r, c) })
        }
        block.push(line)
      }
      this.clip = { tsv, block }
      this.clipTop = b.top
      this.clipLeft = b.left
      return tsv
    }
    const s = this.sheet
    const block: ClipLine[] = []
    for (let r = b.top; r <= b.bottom; r++) {
      const line: ClipLine = []
      for (let c = b.left; c <= b.right; c++) {
        const col = cols(s)[c]
        const rid = ridAt(this.store, s, r), dr = dataRow(s, rid)
        line.push({
          v: this.valueAt(r, c), dress: col ? dressOfColumn(col, this.valueAt(r, c), s.cells?.[`${col.id}:${rid}`]) : {}, ...this.noteAlong(r, c),
          f: col ? this.formulaAtPos(dr, s.columns.findIndex((x) => x.id === col.id)) : undefined,
        })
      }
      block.push(line)
    }
    this.clip = { tsv, block }
    this.clipTop = dataRow(s, ridAt(this.store, s, b.top))
    this.clipLeft = s.columns.findIndex((x) => x.id === cols(s)[b.left]?.id)
    return tsv
  }

  /** Is what was copied an empty cell with a note? Then there is no text to paste. */
  /** What was last copied here, as text; null: nothing. */
  ownClip(): string | null { return this.clip?.tsv ?? null }
  clipIsNote(): boolean { return this.clip?.tsv === '' && this.clip.block.some((l) => l.some((c) => c.note !== undefined)) }

  pasteTsv(text: string): void {
    const cur = this.sel.cursor
    // A PASTE ONTO THE APPENDER APPENDS. Without this the write would find no
    // rid under any of its lines and land nowhere — a paste that silently does
    // nothing, which is the same class of failure the appender exists to fix.
    // The rows go in first, in their own commit, so the values have somewhere
    // to go; only `pasteTsv` does this, and not `writeBlock`, because
    // `clearSelection` also goes through `writeBlock` and a Delete over the
    // appender must not grow the sheet.
    if (this.isFrontier(cur.row)) {
      const lines = this.clip && this.clip.tsv === text
        ? this.clip.block.length : parseTsv(text).length
      if (lines > 0) this.appendRows(lines)
    }
    // our own clip, still intact on the system clipboard? then formulas ride
    // along, TRANSLATED by how far the block moved
    const own = this.clip && this.clip.tsv === text ? this.clip : null
    const filled = own?.cut ? null : this.repeated(own ? own.block : parseTsv(text))
    if (filled) {
      const { at, block } = filled
      if (this.canvas && filled.many && this.refuseOverMerge({ top: at.top, left: at.left, bottom: at.bottom, right: at.right }, true)) return
      if (!own) this.writeBlock(at.top, at.left, block as string[][])
      else if (this.canvas) this.writeCanvasClip(at.top, at.left, block as ClipLine[])
      else this.writeClip(at.top, at.left, block as ClipLine[])
      return
    }
    if (this.canvas) {
      const blk: unknown[][] = own ? own.block : parseTsv(text)
      const w = Math.max(1, ...blk.map((l) => l.length))
      if (this.refuseOverMerge({ top: cur.row, left: cur.col, bottom: cur.row + Math.max(1, blk.length) - 1, right: cur.col + w - 1 }, true)) return
    }
    if (this.clip && this.clip.tsv === text) {
      if (this.canvas) this.writeCanvasClip(cur.row, cur.col, this.clip.block)
      else this.writeClip(cur.row, cur.col, this.clip.block)
      return
    }
    const grid = parseTsv(text)
    if (!grid.length) return
    this.writeBlock(cur.row, cur.col, grid)
    if (cutElsewhere(text)) this.onNotice?.([t('These cells were cut in another window. The formulas there that count with them do not follow: they point at the emptied place.')])
  }

  /**
   * What was copied, as often as it fits into a larger selection: Excel's rule, when the selection is a whole number of blocks high and
   * wide. One cell fills all of it. A formula moves with each copy; a row that a filter hides is left alone. Null: it goes in once.
   */
  private repeated(block: ClipLine[] | string[][]): { at: Box; block: Array<ClipLine | string[]>; many: boolean } | null {
    const at = this.sel.bounds(), h = block.length, w = Math.max(0, ...block.map((l) => l.length))
    const H = at.bottom - at.top + 1, W = at.right - at.left + 1
    if (!h || !w || this.sel.ranges().length > 1 || (H <= h && W <= w) || H % h || W % w || H * W > FILL_MAX) return null
    const cv = this.canvas, hid = cv ? filteredOut(cv) : [], ms = cv ? this.cvMerges(cv) : []
    // (several rows onto rows that a filter hides in part: some of them would be missing; it goes in once)
    if (h > 1 && Array.from({ length: H }, (_, r) => r).some((r) => runAt(hid, at.top + r))) return null
    // (one merged cell is one cell, and what lies under it holds nothing)
    if (h * w > 1 && ms.some((m) => m.r0 === at.top && m.r1 === at.bottom && m.c0 === at.left && m.c1 === at.right)) return null
    const out: Array<ClipLine | string[]> = []
    for (let r = 0; r < H; r++) {
      const line: unknown[] = [] // with holes, where nothing is to be written
      if (!runAt(hid, at.top + r)) for (let c = 0; c < W; c++) {
        if (ms.length && isHiddenByMerge(ms, at.top + r, at.left + c)) continue
        const cell = block[r % h][c % w]
        // (by how far the copy lies from the first; how far that one lies from the original the paste itself knows, hidden columns too)
        line[c] = typeof cell !== 'object' || cell === null ? cell ?? '' : cell.f === undefined ? cell : { ...cell, f: translateCellFormula(cell.f, r - (r % h), c - (c % w)) }
      }
      out.push(line as ClipLine)
    }
    return { at, block: out, many: h * w > 1 }
  }

  /**
   * Paste a remembered block, translating each formula by the offset it moved.
   *
   * The offset is measured in CANONICAL positions, not visible ones: A1
   * addresses name the document, so a block copied and pasted while a sort is
   * on must shift by the distance the cells actually moved, not by the distance
   * they appear to have moved.
   */
  private writeClip(
    row: number, ci: number, block: ClipLine[],
  ): void {
    const s = this.sheet
    const vis = cols(s)
    const srcTop = this.clipTop ?? row
    const srcLeft = this.clipLeft ?? ci
    const cut = this.clip?.cut === true
    const patches: Patch[] = []
    const byCol = new Map<string, { rids: number[]; v: unknown[] }>()
    const keys: string[] = []
    const overs: Array<Record<string, unknown> | null> = []
    block.forEach((line, dr) => {
      line.forEach((cellv, dc) => {
        const c = vis[ci + dc]
        if (!c || c.formula) return
        const rid = ridAt(this.store, s, row + dr)
        if (rid < 0) return
        const key = `${c.id}:${rid}`
        if (cellv.f !== undefined) {
          // A CUT does not translate. Copying makes a second formula that
          // should mean the same thing in its new place, so its references
          // move; cutting moves the ONE formula, and a formula that travels
          // with its cells still means exactly what it did. Excel agrees, and
          // getting this backwards silently re-points a moved formula at the
          // wrong data.
          //
          // Formulas ELSEWHERE that name the cut cells follow them between
          // spreadsheets (cellmove.ts). Not here: a dataset's cells have no address.
          const dRow = cut ? 0 : dataRow(s, rid) - (srcTop + dr)
          const dColIdx = cut ? 0 : s.columns.findIndex((x) => x.id === c.id) - (srcLeft + dc)
          keys.push(key)
          overs.push({ ...redressed(s.cells?.[key], ofTable(cellv.dress)), f: translateCellFormula(cellv.f, dRow - (cut ? 0 : cellv.up ?? 0), dColIdx) })
        } else {
          const e = byCol.get(c.id) ?? { rids: [], v: [] }
          e.rids.push(rid); e.v.push(cellv.v)
          byCol.set(c.id, e)
          // pasting a plain value over a formula cell must REMOVE the formula
          const had = s.cells?.[key], next = redressed(had, ofTable(cellv.dress))
          if (holdsContent(had) || !alike(next, had)) { keys.push(key); overs.push(Object.keys(next).length ? next : null) }
        }
      })
    })
    for (const [col, e] of byCol) patches.push({ op: 'setCells', sheet: s.id, col, rids: e.rids, v: e.v })
    if (keys.length) {
      patches.push({ op: 'setOverrides', sheet: s.id, keys, v: overs as never, dropEmpty: true })
    }
    patches.push(...this.movedOut(new Set(byCol.size || keys.length ? block.flatMap((line, dr) => line.map((_, dc) => `${vis[ci + dc]?.id}:${ridAt(this.store, s, row + dr)}`)) : [])))
    this.renote(patches, this.noteMoves(block, (dr, dc) => { const c = vis[ci + dc], rid = c ? ridAt(this.store, s, row + dr) : -1; return c && rid >= 0 ? { sheet: s.id, key: `${c.id}:${rid}`, table: true } : null }))
    if (patches.length) this.store.commit(patches)
  }
  /**
   * The look of what was cut goes with it, when it is pasted: Excel empties the cell that it came from altogether. Only a cell that is as
   * the cut left it, by name (rows come and go meanwhile); none at all when the cut was undone, or where the sheet is protected.
   * `onto`: the cells just pasted into.
   */
  private movedOut(onto: ReadonlySet<string>): Patch[] {
    const from = this.clip?.cut ? this.clip.from : undefined, s = this.store.doc.sheets.find((x) => x.id === this.clipSheet)
    if (!from?.length || !s || s.kind !== 'canvas' && s.kind !== 'table') return []
    const now = s.kind === 'canvas' ? this.cellsNamed(s.id) : (k: string): string | null => k
    const at = from.filter((f) => !f.table).map((f) => { const key = now(f.name); return { ...f, key, cell: key === null ? undefined : s.cells?.[key] as CanvasCell | undefined } })
    if (this.cutUndone()) return []
    const cells: Record<string, CanvasCell | null> = {}
    for (const f of at) {
      if (f.key === null || (s.id === this.sheetId && onto.has(f.key)) || this.fullAt(s, f.key)) continue
      const v = undressed(f.cell)
      if (v !== undefined && alike(dressOf(f.cell), f.dress)) cells[f.key] = v
    }
    const keys = Object.keys(cells)
    const out: Patch[] = !keys.length ? [] : s.kind === 'canvas' ? [{ op: 'setCanvasCells', sheet: s.id, cells }] : [{ op: 'setOverrides', sheet: s.id, keys, v: Object.values(cells) as never, dropEmpty: true }]
    return protectionHits(this.store.doc, out).length ? [] : out
  }
  /** Does this cell, by its key, hold anything of its own? (What a dataset's cell holds is in its column.) */
  private fullAt(s: CanvasSheet | TableSheet, key: string): boolean {
    if (holdsContent(s.cells?.[key] as CellOverride | undefined)) return true
    if (s.kind !== 'table') return false
    const i = key.lastIndexOf(':'), r = dataRow(s as TableSheet, Number(key.slice(i + 1)))
    return r >= 0 && (readCell((s as TableSheet).data[key.slice(0, i)], r) ?? '') !== ''
  }
  /** Was the last cut taken back? Then all that it emptied is there again. */
  private cutUndone(): boolean {
    if (this.clip?.step && this.store.holds(this.clip.step)) return false // (what is there again somebody has typed)
    const held = (this.clip?.from ?? []).filter((f) => f.held), named = new Map<string, (name: string) => string | null>()
    return held.length > 0 && held.every((f) => {
      const id = f.table?.sheet ?? this.clipSheet, s = this.store.doc.sheets.find((x) => x.id === id) as CanvasSheet | TableSheet | undefined
      if (!s) return false
      if (s.kind === 'canvas' && !named.has(id)) named.set(id, this.cellsNamed(id))
      const key = f.table ? f.table.at : s.kind === 'canvas' ? named.get(id)!(f.name) : f.name
      return key !== null && this.fullAt(s, key)
    })
  }

  // NOTES, when cells are pasted. One rule for a spreadsheet, a table on it and a dataset: each note goes to the cell that its cell was
  // pasted on; after a cut it leaves the one that it came from; and one that has no place there (a heading, beyond the last column)
  // stays where it is. Worked out for all of them before anything is written, since what was cut and where it goes may overlap.

  /** The note of the cell on screen at (row, col), to go along with a copy. */
  private noteAlong(row: number, col: number): { note?: NoteAlong } {
    const at = this.noteSpot(row, col), text = at ? (this.store.doc.sheets.find((s) => s.id === at.sheet) as CanvasSheet | TableSheet | undefined)?.cells?.[at.key]?.note : undefined
    return at && typeof text === 'string' && text ? { note: { text, at: { sheet: at.sheet, name: at.table ? at.key : this.nameCell(at.sheet, at.key), table: at.table } } } : {}
  }
  /** Where a note of the cell on screen at (row, col) is kept. */
  private noteSpot(row: number, col: number): { sheet: string; key: string; table: boolean } | null {
    const cv = this.canvas
    if (!cv) { const c = cols(this.sheet)[col], rid = c ? ridAt(this.store, this.sheet, row) : -1; return c && rid >= 0 ? { sheet: this.sheet.id, key: `${c.id}:${rid}`, table: true } : null }
    const p = this.placed.length ? placedHit(this.placed, row, col) : null
    if (!p) return row < CANVAS_MAX_ROWS && col < CANVAS_MAX_COLS ? { sheet: cv.id, key: canvasKey(row, col), table: false } : null
    return p.part === 'row' && p.col ? { sheet: p.judged.table.id, key: `${p.col.id}:${ridForDataRow(p.judged.table, p.ri)}`, table: true } : null
  }
  private noteMoves(block: ClipLine[], to: (dr: number, dc: number) => { sheet: string; key: string; table: boolean } | null): NoteMoves {
    const out: NoteMoves = new Map(), here: Array<[NoteAlong, NonNullable<ReturnType<typeof to>>]> = [], stuck: NoteAlong[] = []
    block.forEach((line, dr) => line.forEach((c, dc) => { const at = c.note ? to(dr, dc) : null; if (at) here.push([c.note!, at]); else if (c.note) stuck.push(c.note) }))
    if (this.clip?.cut && here.length && !this.cutUndone()) for (const [n] of here) {
      const s = this.store.doc.sheets.find((x) => x.id === n.at.sheet) as CanvasSheet | TableSheet | undefined, key = !s ? null : n.at.table ? n.at.name : this.cellsNamed(n.at.sheet)(n.at.name)
      // (somebody has changed it meanwhile, or the sheet is protected by now: it stays)
      if (s && key !== null && s.cells?.[key]?.note === n.text && !protectionHits(this.store.doc, [n.at.table ? { op: 'setOverrides', sheet: s.id, keys: [key], v: [null] } : { op: 'setCanvasCells', sheet: s.id, cells: { [key]: null } }]).length) out.set(`${s.id} ${key}`, { sheet: s.id, key, table: n.at.table, note: null })
    }
    for (const [n, at] of here) out.set(`${at.sheet} ${at.key}`, { ...at, note: n.text })
    // (another comes to where one had to stay: both)
    if (this.clip?.cut) for (const n of stuck) { const key = n.at.table ? n.at.name : this.cellsNamed(n.at.sheet)(n.at.name), on = out.get(`${n.at.sheet} ${key}`); if (on?.note) on.note = `${on.note}\n\n${n.text}` }
    return out
  }
  /** …put into what is about to be written. */
  private renote(list: Patch[], moves: NoteMoves): void {
    for (const { sheet, key, table, note } of moves.values()) {
      const with_ = (had: object | null | undefined): Record<string, unknown> | null => { const { note: _n, ...rest } = (had ?? {}) as Record<string, unknown>, next = note === null ? rest : { ...rest, note }; return Object.keys(next).length ? next : null }
      let done = false
      for (let i = list.length - 1; i >= 0 && !done; i--) {
        const p = list[i]
        if (table && p.op === 'setOverrides' && p.sheet === sheet) { const k = p.keys.lastIndexOf(key); if (k >= 0) { list[i] = { ...p, v: p.v.map((x, n) => (n === k ? with_(x as object | null) : x)) as never, dropEmpty: true }; done = true } }
        else if (!table && p.op === 'setCanvasCells' && p.sheet === sheet && key in p.cells) { list[i] = { ...p, cells: { ...p.cells, [key]: with_(p.cells[key]) as CanvasCell | null } }; done = true }
      }
      if (done) continue
      const v = with_((this.store.doc.sheets.find((s) => s.id === sheet) as CanvasSheet | TableSheet | undefined)?.cells?.[key])
      list.push(table ? { op: 'setOverrides', sheet, keys: [key], v: [v] as never, dropEmpty: true } : { op: 'setCanvasCells', sheet, cells: { [key]: v as CanvasCell | null } })
    }
  }

  /** What a cut is about to empty: the cells by name, how each looks, and whether it holds anything. */
  private cutFrom(b: Box): NonNullable<NonNullable<Grid['clip']>['from']> {
    const out: NonNullable<NonNullable<Grid['clip']>['from']> = [], cv = this.canvas
    if (cv) {
      const hid = filteredOut(cv)
      for (const key in cv.cells) {
        const p = canvasPos(key)
        if (!p || p.row < b.top || p.row > b.bottom || p.col < b.left || p.col > b.right || runAt(hid, p.row) || this.placedAt(p.row, p.col)) continue
        out.push({ name: this.nameCell(cv.id, key), dress: dressOf(cv.cells[key]), held: holdsContent(cv.cells[key]) })
      }
      // (what a table that sits here holds, to tell whether the cut was taken back)
      for (const j of this.placed) for (let r = Math.max(b.top, j.rect.r0 + 1); r <= Math.min(b.bottom, j.rect.r0 + tableRows(j.table)) && out.length < FILL_MAX; r++) for (let c = Math.max(b.left, j.rect.c0); c <= Math.min(b.right, j.rect.c1); c++) {
        const at = this.noteSpot(r, c), col = j.table.columns[c - j.rect.c0]
        if (at?.table && !col?.formula && !runAt(hid, r) && this.fullAt(j.table, at.key)) out.push({ name: this.nameCell(cv.id, canvasKey(r, c)), dress: {}, held: true, table: { sheet: at.sheet, at: at.key } })
      }
      return out
    }
    const s = this.sheet, vis = cols(s)
    if (s.cells) for (let r = b.top; r <= b.bottom; r++) for (let c = b.left; c <= b.right; c++) {
      const name = `${vis[c]?.id}:${ridAt(this.store, s, r)}`, over = s.cells[name]
      if (over) out.push({ name, dress: dressOf(over), held: holdsContent(over) || (this.valueAt(r, c) ?? '') !== '' })
    }
    return out
  }
  /** `column:row` of a cell of the dataset on screen, by its element. */
  noteKeyOf(cell: HTMLElement): string | null {
    const col = cell.dataset.col, r = Number(cell.closest<HTMLElement>('.dg-row')?.dataset.row)
    return !this.canvas && col && Number.isInteger(r) ? `${col}:${ridAt(this.store, this.sheet, r)}` : null
  }
  /** How the cell on screen looks, for a copy or a fill: in a placed table, as its column shows it. */
  dressAt(row: number, ci: number): Dress {
    const cv = this.canvas
    if (!cv) { const c = cols(this.sheet)[ci]; return c ? dressOf(this.sheet.cells?.[`${c.id}:${ridAt(this.store, this.sheet, row)}`], false) : {} }
    const ph = this.placed.length ? placedHit(this.placed, row, ci) : null
    if (!ph) return dressOf(cv.cells[canvasKey(row, ci)])
    return ph.col && ph.part !== 'header' ? dressOfColumn(ph.col, this.cvValueAt(row, ci)) : {}
  }

  /**
   * The same paste on a spreadsheet: a COPIED formula's references move with
   * it, a CUT one's do not. Excel's rule, and getting it backwards silently
   * re-points a moved formula at the wrong data.
   */
  private writeCanvasClip(
    row: number, col: number, block: ClipLine[],
  ): void {
    const s = this.canvas
    if (!s) return
    if (this.noPlace(row, col)) return
    this.clipRenamed()
    const cut = this.clip?.cut === true, move = this.moveTo(row, col), names = sheetNames(this.store.doc.sheets)
    const dRow = cut ? 0 : row - (this.clipTop ?? row)
    const dCol = cut ? 0 : col - (this.clipLeft ?? col)
    const cells: Record<string, CanvasCell | null> = {}
    const moves = this.noteMoves(block, (dr, dc) => this.noteSpot(row + dr, col + dc))
    block.forEach((line, dr) => {
      line.forEach((cellv, dc) => {
        const r = row + dr
        const c = col + dc
        if (r >= CANVAS_MAX_ROWS || c >= CANVAS_MAX_COLS) return
        const key = canvasKey(r, c)
        const had = this.placedAt(r, c) ? undefined : s.cells[key]
        const rest = redressed(had, cellv.dress) as CanvasCell
        // (a cell with a note does not become a row of the table above it: growth.ts has to see it)
        const own = moves.get(`${s.id} ${key}`)
        if (own) { if (own.note === null) delete rest.note; else rest.note = own.note }
        if (cellv.f !== undefined) {
          cells[key] = { ...rest, f: move ? movedText(move, names, cellv.f, move.from, move.to) : translateCellFormula(cellv.f, dRow - (cut ? 0 : cellv.up ?? 0), dCol) }
        } else {
          const next: CanvasCell | null = cellv.v == null || cellv.v === ''
            ? (Object.keys(rest).length ? rest : null)
            : { ...rest, v: cellv.v }
          if (next !== null || had !== undefined || this.placedAt(r, c)) cells[key] = next
        }
      })
    })
    const h = this.clip?.block.length || 1, w = Math.max(1, ...(this.clip?.block ?? []).map((l) => l.length)), src = this.store.doc.sheets.find((x) => x.id === this.clipSheet), top = this.clipTop, left = this.clipLeft
    const looks = src?.kind === 'canvas' && top !== null && left !== null && !(cut && this.cutUndone())
      ? this.looksAlong(src as CanvasSheet, block.flatMap((line, dr) => line.map((x, dc): Copied => ({ from: [top + (dr % h) + (x.up ?? 0), left + (dc % w)], to: [row + dr, col + dc] })).filter(Boolean)), cut) : []
    const also = [...this.movedOut(new Set(Object.keys(cells))), ...looks, ...(cut && src && top !== null && left !== null && !this.cutUndone() ? pivotsMoved(this.store.doc, src.id, { top, left, bottom: top + h - 1, right: left + w - 1 }, { sheet: s.id, row, col }) : [])]
    const n = this.store.revision
    this.writeCanvas(cells, undefined, undefined, move ? [...also, ...planMove(this.store.doc, move, also)] : also, moves, move ? { moved: move } : {})
    if (move && this.store.revision !== n) this.cutPasted(row, col, block, cells)
    else if (cut && this.cutRuns?.stays && this.store.revision !== n && pointedAt(this.store.doc, this.clipSheet, this.cutRuns.rows, this.cutRuns.cols)) this.onNotice?.([t('Some of what was cut stays in its table: a heading, or a calculated column. The formulas that count with the cut cells do not follow.')])
  }
  /** One undo takes back the paste and the cut. What was cut is there now: pasted once more, it is a copy of that. */
  cutPasted(row: number, col: number, block: ClipLine[] = this.clip?.block ?? [], cells: Record<string, CanvasCell | null | undefined> = this.canvas?.cells ?? {}): void {
    if (!this.clip || !this.canvas) return
    const { from: _f, step, cut: _c, ...copy } = this.clip
    if (step) this.store.joined(step)
    noteCut(null)
    this.clip = { ...copy, block: block.map((l, r) => l.map((c, k) => ({ v: c.v, dress: c.dress, ...(c.note ? { note: c.note } : {}), f: cells[canvasKey(row + r, col + k)]?.f }))) }
    this.clipSheet = this.canvas.id; this.clipTop = row; this.clipLeft = col; this.cutRuns = null
    this.onCutPasted?.(row, col)
  }

  /** The conditional formats that go along with cells that are copied, cut or filled; none where the sheet does not allow it. */
  private looksAlong(from: CanvasSheet, list: Copied[], cut = false): Patch[] {
    const to = this.canvas
    if (!to || (!rulesOf(to).length && !rulesOf(from).length)) return []
    const l = list.filter((c) => c.to[0] < CANVAS_MAX_ROWS && c.to[1] < CANVAS_MAX_COLS && !this.placedAt(c.to[0], c.to[1]))
    const out = rulesAlong(from, to, l, cut ? l.map((c) => c.from) : []).map((p) => ({ op: 'setSheetProps', sheet: p.sheet, props: p.props, ...(p.drop.length ? { drop: p.drop } : {}) }) as Patch)
    return protectionHits(this.store.doc, out).length ? [] : out
  }

  /** Canonical top-left of the remembered clip, for measuring the paste offset. */
  private clipTop: number | null = null
  private clipLeft: number | null = null

  /**
   * What a cell IS, for a fill — its formula source, or its STORED value.
   *
   * Deliberately not `valueAt`, which answers what the cell SHOWS. Seeding a
   * fill from the shown value writes a formula's result back as a constant, and
   * — when the formula errored — writes the error OBJECT into the column, which
   * is not a value any column can hold. Both destroy the cell they copied, and
   * the file afterwards holds no evidence of what was there.
   */
  private sourceAt(row: number, ci: number): FillCell {
    const cv = this.canvas
    if (cv) {
      // in a placed table the cell on screen is the table's, not the hidden one
      if (this.placedVal && this.placedAt(row, ci)) return { v: this.placedVal(row, ci) as FillCell['v'] }
      const cell = cv.cells[canvasKey(row, ci)]
      if (typeof cell?.f === 'string' && cell.f !== '') return { f: cell.f }
      return { v: cell && 'v' in cell ? cell.v : null }
    }
    const s = this.sheet
    const c = cols(s)[ci]
    if (!c) return { v: null }
    const rid = ridAt(this.store, s, row)
    const r = dataRow(s, rid)
    const f = this.formulaAtPos(r, s.columns.findIndex((x) => x.id === c.id))
    if (f !== undefined) return { f }
    const over = s.cells?.[`${c.id}:${rid}`]
    if (over && 'v' in over) return { v: over.v }
    // A COMPUTED column is defined by its expression: the write path refuses to
    // touch one, so what is read here can only ever be a seed for its own
    // column and never lands anywhere.
    const comp = this.computed.get(c.id)
    return { v: comp ? comp[r] : readCell(s.data[c.id], r) }
  }

  /**
   * ⌘D — the TOP row of the selection, copied down over the rest.
   *
   * Excel's Fill Down, and one seed row exactly: reading a second row and
   * detecting a series between them is the fill HANDLE's job, where the drag
   * says which cells are the seed. Conflating them made ⌘D over four rows
   * alternate rows one and two down the column, overwriting the other two.
   */
  fillDownSelection(): void {
    const b = this.sel.bounds()
    // ONE ROW SELECTED: Excel copies the row ABOVE into it — ⌘D on a single
    // cell is "same as the one above", the most-pressed form of the key.
    if (b.bottom <= b.top) {
      let up = b.top - 1 // (the row above that shows)
      for (const hid = this.canvas ? filteredOut(this.canvas) : []; up >= 0 && runAt(hid, up);) up--
      if (up >= 0) this.fillVertical({ ...b, top: up }, up, 'copy')
      return
    }
    this.fillVertical(b, b.top, 'copy')
  }

  /**
   * ⌘R — Excel's Fill Right: the LEFT column of the selection copied across
   * the rest, a formula's references moved by however many columns it went.
   * One column selected copies the column to its LEFT into it, as ⌘D does
   * from above. Formulas are translated here, by column; the writers then
   * see a zero row distance (`src` is the cell's own row).
   */
  fillRightSelection(): void {
    if (this.store.readOnly) return
    let b = this.sel.bounds()
    if (b.right <= b.left) {
      if (b.left === 0) return
      b = { ...b, left: b.left - 1 }
    }
    const rows = b.bottom - b.top + 1
    if (rows * (b.right - b.left) > FILL_MAX) return
    if (this.refuseOverMerge(b, false)) return
    const out = new Map<number, FillCell[]>()
    for (let c = b.left + 1; c <= b.right; c++) {
      const filled: FillCell[] = []
      for (let i = 0; i < rows; i++) {
        const seed = this.sourceAt(b.top + i, b.left)
        filled.push(seed.f !== undefined
          ? { f: translateCellFormula(seed.f, 0, this.fileColDelta(b.left, c)), src: i }
          : { v: seed.v })
      }
      out.set(c, filled)
    }
    const look = (i: number): Dress => this.dressAt(b.top + i, b.left)
    if (this.canvas) this.writeCanvasFill(b, 0, out, undefined, look, (i) => [b.top + i, b.left])
    else this.writeTableFill(b, 0, out, look)
  }

  /**
   * ⌘Enter WHILE TYPING: the entry goes into every cell of the selection, a
   * formula relative to each cell as Excel enters it, as ONE undo step. The
   * selection stays, so the next ⌘Enter fills the same block again.
   */
  private fillSelectionWith(text: string): void {
    if (this.store.readOnly) return
    const b = this.sel.bounds()
    const cur = this.sel.cursor
    if ((b.bottom - b.top + 1) * (b.right - b.left + 1) > FILL_MAX) return
    const formula = isFormula(text.trim())
    const cv = this.canvas
    if (cv) {
      const cells: Record<string, CanvasCell | null> = {}
      const hid = filteredOut(cv)
      for (let r = b.top; r <= b.bottom; r++) {
        if (runAt(hid, r)) continue
        for (let c = b.left; c <= b.right; c++) {
          if (r >= CANVAS_MAX_ROWS || c >= CANVAS_MAX_COLS) continue
          const key = canvasKey(r, c)
          const src = formula && !isTextFormat(cv.cells[key]?.format)
            ? translateCellFormula(text.trim(), r - cur.row, c - cur.col) : text
          // (a table reads what was typed by its column, and not what a loose cell makes of it)
          const hit = this.placed.length ? placedHit(this.placed, r, c) : null
          const next = hit && !formula ? { v: this.asDay(text, hit.col) } : this.keyedCell(cv.cells[key], src)
          if (next !== null || cv.cells[key] !== undefined || this.placedAt(r, c)) cells[key] = next
        }
      }
      this.writeCanvas(this.uncovered(cells), undefined, formula ? undefined : text)
      this.askCells(text, Object.keys(cells))
      return
    }
    const vis = cols(this.sheet)
    const out = new Map<number, FillCell[]>()
    for (let c = b.left; c <= b.right; c++) {
      const col = vis[c]
      if (!col) continue
      const f = formula ? translateCellFormula(text.trim(), 0, this.fileColDelta(cur.col, c)) : undefined
      out.set(c, Array.from({ length: b.bottom - b.top + 1 }, () => f !== undefined
        ? { f, src: cur.row - b.top }
        : { v: plainNumber(col, text) ?? coerceForColumn(this.asDay(text, col), col.type) }))
    }
    this.writeTableFill(b, 0, out)
  }

  /**
   * How many columns a formula moves going from visible column `from` to
   * visible column `to`. On a spreadsheet that is the visible distance; a
   * dataset formula addresses the FILE's columns, so a hidden column between
   * them counts (the same rule paste and `refFor` follow).
   */
  private fileColDelta(from: number, to: number): number {
    if (this.canvas) return to - from
    const s = this.sheet
    const vis = cols(s)
    const a = s.columns.indexOf(vis[from])
    const z = s.columns.indexOf(vis[to])
    return a < 0 || z < 0 ? to - from : z - a
  }

  /**
   * AutoSum's proposal as a dataset formula spells it, or '' to propose an
   * empty `=SUM()`. The run AutoSum found is in VISIBLE positions; it is only
   * a range of the file when its rows are consecutive file rows in file order
   * and its columns consecutive file columns. A sorted or filtered view, or a
   * hidden column inside the run, makes the cells on screen something no one
   * A1 range names, so nothing is proposed rather than a range over other cells.
   */
  private autoSumRef(box: Box): string {
    if (this.canvas) {
      return box.top === box.bottom && box.left === box.right ? canvasKey(box.top, box.left)
        : `${canvasKey(box.top, box.left)}:${canvasKey(box.bottom, box.right)}`
    }
    const s = this.sheet
    const vis = cols(s)
    const r0 = this.canonicalRow(box.top)
    for (let r = box.top; r <= box.bottom; r++) {
      if (r0 < 0 || this.canonicalRow(r) !== r0 + (r - box.top)) return ''
    }
    const c0 = s.columns.indexOf(vis[box.left])
    for (let c = box.left; c <= box.right; c++) {
      if (c0 < 0 || s.columns.indexOf(vis[c]) !== c0 + (c - box.left)) return ''
    }
    return this.refFor({ row: box.top, col: box.left }, { row: box.bottom, col: box.right })
  }

  /** ⌘` — formulas shown in their cells instead of their results. A VIEW: never stored. */
  showFormulas = false

  /**
   * The Excel keys that act rather than move (select.ts `fillRight` … `comment`).
   * Returns false for anything else so `handleKey` carries on as before.
   */
  private excelKey(a: Action): boolean {
    switch (a.kind) {
      case 'fillRight': this.fillRightSelection(); return true
      case 'showFormulas':
        this.showFormulas = !this.showFormulas
        this.paint()
        return true
      case 'formatCells': this.onFormatCells?.(); return true
      case 'comment': this.onComment?.(); return true
      case 'stamp': {
        // Excel opens the cell holding the stamp; Enter (or ⌘Enter) commits it
        // as a STATIC value — it never becomes =TODAY().
        const now = new Date()
        this.typeInto(a.what === 'date' ? dateStamp(now) : timeStamp(now))
        return true
      }
      case 'autoSum': {
        if (this.store.readOnly) return true
        const box = autoSumRange((r, c) => {
          const v = this.valueAt(r, c)
          return typeof v === 'number' && Number.isFinite(v) ? 'number'
            : v == null || v === '' ? 'blank' : 'other'
        }, this.sel.cursor.row, this.sel.cursor.col)
        const range = box === null ? '' : this.autoSumRef(box)
        if (this.typeInto(`=SUM(${range})`) && range === '') {
          // nothing to propose: the caret waits between the brackets
          getSelection()?.modify('move', 'backward', 'character')
        }
        return true
      }
      case 'numberFormat': case 'outline': case 'hideRows': case 'repeat': case 'newRandom': case 'insertFunction': this.onCommand?.(a); return true
      default: return false
    }
  }
  /** the keys that write a format, a line or a formula (keycmds.ts, main.ts) */
  onCommand?: (a: Action) => void

  /**
   * Excel keys INSIDE a cell editor: ⌘Enter commits into the whole selection
   * (or, with one cell, commits and stays put), and ⌘; / ⌘⇧; insert the date
   * or time at the caret.
   */
  private editorKey(e: KeyboardEvent, cell: HTMLElement, finish: (write: boolean) => void): boolean {
    const cmd = e.metaKey || e.ctrlKey
    if (e.key === 'Enter' && e.altKey) { e.preventDefault(); if (this.cvEditing?.pt?.rid !== -1) this.lineBreak(cell); return true } // (a heading is one line)
    if (e.key === 'Enter' && cmd) {
      e.preventDefault()
      if (!this.sel.isRange()) { finish(true); return true }
      const text = cell.textContent ?? ''
      // A table placed here: all of it, or nothing and the reason, wherever the typing began
      const why = this.canvas && this.placed.length ? this.placedRefuses(text) : null
      if (why !== null) { this.refuse(cell, why); return true }
      finish(false)
      this.fillSelectionWith(text)
      this.paint()
      this.announce()
      return true
    }
    const a = keyToAction(e)
    if (a?.kind === 'stamp') {
      e.preventDefault()
      const now = new Date()
      document.execCommand('insertText', false, a.what === 'date' ? dateStamp(now) : timeStamp(now))
      return true
    }
    return false
  }

  /** Alt+Enter: the next line of the same text. */
  private lineBreak(cell: HTMLElement): void {
    const c = this.caretIn(cell), text = cell.textContent ?? '', at = c ?? { start: text.length, end: text.length }
    this.point = null
    cell.textContent = `${text.slice(0, at.start)}\n${text.slice(at.end)}`
    lined(cell)
    this.setCaret(cell, at.start + 1, at.start + 1)
    cell.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }))
  }

  /** ⌘1 and ⇧F2 open things the grid does not own; main.ts wires them. */
  onFormatCells?: () => void
  onComment?: () => void

  /**
   * DOUBLE-CLICK ON THE FILL HANDLE: fill the selection down as far as the
   * neighbouring column's data goes (excelkeys.ts `fillHandleReach`).
   */
  fillHandleDouble(): void {
    const seed = this.sel.bounds()
    const end = fillHandleReach((r, c) => {
      const v = this.valueAt(r, c)
      return v != null && v !== ''
    }, seed, this.canvas ? this.sel.rows : this.dataRows(), this.sel.cols)
    if (end === null) return
    this.sel.moveTo(seed.top, seed.left)
    this.sel.extendTo(end, seed.right)
    this.fillHandleTo(seed)
    this.paint()
    this.announce()
  }

  /** The dataset's real records on screen — the appender row is not one. */
  private dataRows(): number {
    return this.frontier() >= 0 ? this.selRows() - 1 : this.selRows()
  }

  /**
   * The fill HANDLE, released. `seed` is the block that was selected when the
   * drag began — that block is the seed, and everything the drag added below it
   * continues the series it reads out of them. `invert` is a ctrl-drag (⌥ on a
   * Mac): Excel's inverse fill — a lone number counts, a series is copied.
   */
  fillHandleTo(seed: Box, invert = false): void {
    const b = this.sel.bounds()
    if (b.bottom <= seed.bottom) return
    this.fillVertical({ ...b, left: seed.left, right: seed.right }, seed.bottom, invert ? 'invert' : 'series')
  }

  /**
   * One fill, both kinds, one undo step.
   *
   * `seedBottom` is the last row of the seed band (rows `b.top..seedBottom`);
   * everything below it is written. The seed rows themselves are never
   * rewritten — a fill must leave what it copied byte-identical, and rewriting
   * a formula cell "unchanged" is a chance to get the translation wrong by
   * zero.
   */
  private fillVertical(b: Box, seedBottom: number, mode: FillMode): void {
    if (this.store.readOnly) return
    if (this.refuseOverMerge(b, false)) return
    // (rows that a filter hides are neither read nor written, as in Excel)
    const at = Array.from({ length: b.bottom - b.top + 1 }, (_, i) => b.top + i), hid = this.canvas ? filteredOut(this.canvas) : [], shown = hid.length ? at.filter((r) => !runAt(hid, r)) : at
    const rows = shown.length
    const seedRows = shown.filter((r) => r <= seedBottom).length
    if (seedRows < 1 || rows <= seedRows) return
    // per column: the filled cells, and the seed row each formula came from
    const out = new Map<number, FillCell[]>()
    for (let c = b.left; c <= b.right; c++) {
      const seeds: FillCell[] = []
      for (let i = 0; i < seedRows; i++) seeds.push(this.sourceAt(shown[i], c))
      out.set(c, fillCells(seeds, rows, mode))
    }
    const look = (i: number, c: number): Dress => this.dressAt(shown[i % seedRows], c)
    if (this.canvas) this.writeCanvasFill(b, seedRows, out, shown, look, (i, c) => [shown[i % seedRows], c])
    else this.writeTableFill(b, seedRows, out, look)
  }

  /** The filled cells, written into a DATASET — values and formulas together. */
  private writeTableFill(b: Box, seedRows: number, out: Map<number, FillCell[]>, look?: (i: number, c: number) => Dress): void {
    const s = this.sheet
    const vis = cols(s)
    const patches: Patch[] = []
    const byCol = new Map<string, { rids: number[]; v: unknown[] }>()
    const keys: string[] = []
    const overs: Array<Record<string, unknown> | null> = []
    for (const [c, filled] of out) {
      const col = vis[c]
      if (!col || col.formula) continue        // a computed column is its expression
      for (let i = seedRows; i < filled.length; i++) {
        const rid = ridAt(this.store, s, b.top + i)
        if (rid < 0) continue
        const key = `${col.id}:${rid}`
        const cell = filled[i]
        if (cell.f !== undefined) {
          // Translated by the distance in CANONICAL rows: the grid reads
          // through a sort order, so a fill down the screen under a sort moves
          // the addresses by however far the rows actually are apart.
          const srcRid = ridAt(this.store, s, b.top + (cell.src ?? 0))
          const dRow = dataRow(s, rid) - dataRow(s, srcRid)
          keys.push(key)
          overs.push({ ...redressed(s.cells?.[key], look?.(i, c)), f: translateCellFormula(cell.f, dRow, 0) })
          continue
        }
        // THE LAST GATE. An error is a computed thing and has no business in
        // storage — nothing upstream produces one any more, and if anything
        // ever does again it stops here rather than in somebody's file.
        if (isErr(cell.v)) continue
        const e = byCol.get(col.id) ?? { rids: [], v: [] }
        e.rids.push(rid); e.v.push(cell.v)
        byCol.set(col.id, e)
        // filling a plain value over a formula cell removes the formula
        const had = s.cells?.[key], next = redressed(had, look?.(i, c))
        if (holdsContent(had) || !alike(next, had)) {
          keys.push(key)
          overs.push(Object.keys(next).length ? next : null)
        }
      }
    }
    for (const [col, e] of byCol) patches.push({ op: 'setCells', sheet: s.id, col, rids: e.rids, v: e.v })
    if (keys.length) patches.push({ op: 'setOverrides', sheet: s.id, keys, v: overs as never, dropEmpty: true })
    if (patches.length) this.store.commit(patches)
  }

  /** The same fill on a SPREADSHEET: one cell is `{v}` or `{f}` at an A1 key. */
  private writeCanvasFill(b: Box, seedRows: number, out: Map<number, FillCell[]>, at?: number[], look?: (i: number, c: number) => Dress, src?: (i: number, c: number) => [number, number]): void {
    const cv = this.canvas
    if (!cv) return
    const cells: Record<string, CanvasCell | null> = {}, hid = filteredOut(cv), along: Copied[] = []
    for (const [c, filled] of out) {
      if (c >= CANVAS_MAX_COLS) continue
      for (let i = seedRows; i < filled.length; i++) {
        const r = at?.[i] ?? b.top + i
        if (runAt(hid, r)) continue // (Excel: only what shows is filled)
        if (r >= CANVAS_MAX_ROWS) continue
        const key = canvasKey(r, c)
        if (src) along.push({ from: src(i, c), to: [r, c] })
        const had = cv.cells[key]
        const rest = redressed(had, look?.(i, c)) as CanvasCell
        const cell = filled[i]
        if (cell.f !== undefined) {
          cells[key] = { ...rest, f: translateCellFormula(cell.f, r - (at?.[cell.src ?? 0] ?? b.top + (cell.src ?? 0)), 0) }
          continue
        }
        if (isErr(cell.v)) continue
        const next: CanvasCell | null = cell.v == null || cell.v === ''
          ? (Object.keys(rest).length ? rest : null)
          : { ...rest, v: cell.v }
        // (in a placed table the cell to blank is the table's, whatever is hidden)
        if (next !== null || had !== undefined || this.placedAt(r, c)) cells[key] = next
      }
    }
    this.writeCanvas(cells, undefined, undefined, this.looksAlong(cv, along))
  }

  /** Fires after every repaint — how an overlay knows to re-place its markers. */
  onPaint?: () => void

  // --- live presence (presenceui.ts draws; this only answers geometry) -----
  //
  // A peer's cursor is IDENTITY on a dataset (rid + column id) and an A1
  // position on a spreadsheet — see dash/src/sync/presence.ts for why. These
  // three convert between that and this reader's own view; the overlay itself
  // is presenceui's, re-attached after every paint through `onPaint`.

  /** Where this reader is, as presence: cursor and active range. */
  presenceSel(): PresenceSel | null {
    const cur = this.sel.cursor
    const b = normalize(this.sel.active)
    if (this.isCanvas) return { k: 'cv', r: cur.row, c: cur.col, r0: b.top, c0: b.left, r1: b.bottom, c1: b.right }
    let s: TableSheet
    try { s = this.sheet } catch { return null }
    const vis = cols(s)
    const rid = ridAt(this.store, s, cur.row)
    const rid0 = ridAt(this.store, s, b.top)
    const rid1 = ridAt(this.store, s, b.bottom)
    const col = vis[cur.col]?.id, col0 = vis[b.left]?.id, col1 = vis[b.right]?.id
    if (rid < 0 || rid0 < 0 || rid1 < 0 || !col || !col0 || !col1) return null
    return { k: 'tb', rid, col, rid0, col0, rid1, col1 }
  }

  /** A presence selection → (row, col) boxes in THIS reader's view, or null if off it. */
  private presenceBoxes(p: PresenceSel): { box: Box; cur: Box } | null {
    if (p.k === 'cv') {
      if (!this.isCanvas) return null
      const box = { top: Math.min(p.r0, p.r1), bottom: Math.max(p.r0, p.r1), left: Math.min(p.c0, p.c1), right: Math.max(p.c0, p.c1) }
      return { box, cur: { top: p.r, bottom: p.r, left: p.c, right: p.c } }
    }
    let s: TableSheet
    try { s = this.sheet } catch { return null }
    const order = this.store.order[s.id]
    const rowOf = (rid: number): number => {
      const d = dataRow(s, rid)
      return d < 0 ? -1 : order ? order.indexOf(d) : d
    }
    const vis = cols(s)
    const colOf = (id: string): number => vis.findIndex((c) => c.id === id)
    const r = rowOf(p.rid), c = colOf(p.col)
    if (r < 0 || c < 0) return null // filtered out or hidden here: nothing to point at
    const cur = { top: r, bottom: r, left: c, right: c }
    const r0 = rowOf(p.rid0), r1 = rowOf(p.rid1), c0 = colOf(p.col0), c1 = colOf(p.col1)
    const box = r0 < 0 || r1 < 0 || c0 < 0 || c1 < 0
      ? cur
      : { top: Math.min(r0, r1, r), bottom: Math.max(r0, r1, r), left: Math.min(c0, c1, c), right: Math.max(c0, c1, c) }
    return { box, cur }
  }

  /** A peer's selection as rectangles on the sizer (the overlay's coordinates). */
  presenceRects(p: PresenceSel): { box: PeerRect; cur: PeerRect } | null {
    const b = this.presenceBoxes(p)
    if (!b) return null
    const place = (x: Box) => (this.isCanvas ? this.canvasRect(x) : this.datasetRect(x))
    const box = place(b.box), cur = place(b.cur)
    return box && cur ? { box, cur } : null
  }

  /** Where the sheet is scrolled to, when some of it stays: what is laid over it moves then. */
  frozenAt(): string { const f = this.canvas?.frozen; return f ? `${this.scroller.scrollTop},${this.scroller.scrollLeft}` : '' }
  /** Follow: put this reader's cursor on a peer's, scrolled into view. */
  revealPresence(p: PresenceSel): boolean {
    const b = this.presenceBoxes(p)
    if (!b) return false
    this.revealCell(b.cur.top, b.cur.left)
    return true
  }

  // --- charts on a spreadsheet (sheetchartui.ts draws; this answers where) ---

  /** Where a point of a cell is, on the sizer. */
  chartPoint(at: { r: number; c: number; dx: number; dy: number }): { left: number; top: number } {
    const p = this.canvasRect({ top: at.r, bottom: at.r, left: at.c, right: at.c }, false)
    return { left: (p?.left ?? GUTTER_W) + at.dx, top: (p?.top ?? 0) + at.dy }
  }
  /** The cell under a point of the sizer, and how far into it. */
  chartCell(left: number, top: number): { r: number; c: number; dx: number; dy: number } {
    const s = this.canvas, x = Math.max(GUTTER_W, left), y = Math.max(0, top)
    if (!s) return { r: 0, c: 0, dx: 0, dy: 0 }
    const n = Math.min(CANVAS_MAX_ROWS, Math.ceil(y / ROW_H) + this.sel.rows + 1), rs = this.rowSizes(s, n), r = rs.first(y)
    let c = 0, at = GUTTER_W
    for (let w = this.canvasColW(s, 0); at + w <= x && c < CANVAS_MAX_COLS - 1; w = this.canvasColW(s, c)) { at += w; c++ }
    return { r, c, dx: Math.round(x - at), dy: Math.max(0, Math.round(y - rs.top(r))) }
  }
  /** The rows and columns that hold anything, placed tables and spills included. */
  usedCells(): { rows: number; cols: number } { return { ...this.cvUsed } }

  /** The `.dg-sizer` the overlay lives in (its children are rebuilt by every paint). */
  get sizerEl(): HTMLElement { return this.table }

  /** Asked before an in-cell editor opens (`key` is the A1 address on a
   *  spreadsheet, null on a dataset); false keeps it shut. protectui.ts's
   *  block mode — so a locked cell refuses BEFORE anything is typed, as
   *  Excel's does. Every write is still guarded centrally (Store.guard). */
  editGate?: (sheet: string, key: string | null) => boolean

  /**
   * The status bar's aggregate over the selection — the number people select
   * cells specifically to see.
   *
   * Shared by both kinds, because it asks nothing about how a cell is stored:
   * `valueAt` already answers for either, and a second copy of the arithmetic
   * would be a second chance to disagree about whether blanks count.
   *
   * A SELECTION ON A SPREADSHEET CAN BE ENORMOUS — the sheet is unbounded, and
   * ⌘A selects the ruled area — so the scan is capped. Past the cap it reports
   * the cell count alone rather than freezing the tab to add up a million
   * blanks.
   */
  private selectionSummary(): string {
    const b = this.sel.bounds()
    if (b.bottom <= b.top && b.right <= b.left) return ''
    let cells = (b.bottom - b.top + 1) * (b.right - b.left + 1)
    if (cells > SUMMARY_MAX) return `Cells ${fmtNum(cells)}`
    const nums: number[] = []
    // times of day, and numbers their cell shows as hours, add up to hours
    let times = 0
    const shows = (r: number, c: number): string | undefined => (this.canvas ? this.canvas.cells[canvasKey(r, c)] : cols(this.sheet)[c])?.format
    const hid = this.canvas ? filteredOut(this.canvas) : []
    for (let r = b.top; r <= b.bottom; r++) {
      if (hid.length && runAt(hid, r)) { cells -= b.right - b.left + 1; continue } // (as in Excel, of a filtered list what shows)
      for (let cc = b.left; cc <= b.right; cc++) {
        const x = this.valueAt(r, cc)
        if (typeof x === 'number' && Number.isFinite(x)) { nums.push(x); if (/^\[h+\]/i.test(shows(r, cc) ?? '')) times++; continue }
        const tm = typeof x === 'string' ? readTemporal(x) : null
        if (tm?.kind === 'time') { nums.push(tm.days); times++ }
      }
    }
    const sum = totalOfAll(nums).sum
    if (times && times === nums.length) {
      const hours = (n: number): string => canvasShown({ format: '[h]:mm' }, n)
      return `Sum ${hours(sum)}  ·  Avg ${hours(sum / nums.length)}  ·  Count ${nums.length}  ·  Cells ${cells}`
    }
    return nums.length
      ? `Sum ${fmtNum(sum)}  ·  Avg ${fmtNum(sum / nums.length)}  ·  Count ${nums.length}  ·  Cells ${cells}`
      : `Cells ${cells}`
  }

  /** Tell the app what is selected, for the formula bar and the status bar. */
  announce(): void {
    const cv = this.canvas
    if (cv) { const ph = this.placed.length ? placedHit(this.placed, this.sel.cursor.row, this.sel.cursor.col) : null; this.onRecord = (ph?.part === 'row' || ph?.part === 'header') && ph.col ? { table: ph.judged.table.id, rid: ph.part === 'header' ? -1 : ridForDataRow(ph.judged.table, ph.ri), col: ph.col.id } : null; this.wasFree = ph ? { at: '', near: { below: [], right: [] } } : { at: `${this.sheetId} ${canvasKey(this.sel.cursor.row, this.sel.cursor.col)}`, near: this.nextTo(this.sel.cursor.row, this.sel.cursor.col) } }
    if (!this.onSelectionChange) return
    if (cv) {
      const cur = this.sel.cursor
      this.onSelectionChange(this.selectionSummary(), canvasKey(cur.row, cur.col),
        this.cvSourceAt(cur.row, cur.col))
      return
    }
    const s = this.sheet
    const vis = cols(s)
    const cur = this.sel.cursor
    const c = vis[cur.col]
    const ref = c ? `${colToLetters(cur.col)}${cur.row + 1}` : ''
    const v = this.valueAt(cur.row, cur.col)
    const raw = v == null ? '' : isErr(v) ? String(v) : c ? datasetEntered(v, c) : String(v)
    const summary = this.selectionSummary()
    // The formula bar shows the SOURCE when there is one — a per-cell formula
    // first, then the column's expression, then the value. A bar that shows the
    // computed number for a formula cell is the one place a spreadsheet user
    // looks to find out whether a number was typed or derived.
    const cellSrc = c
      ? this.formulaAtPos(dataRow(s, ridAt(this.store, s, cur.row)),
          s.columns.findIndex((x) => x.id === c.id))
      : undefined
    this.onSelectionChange(summary, ref,
      cellSrc !== undefined ? cellSrc : c?.formula && !overOwnsValue(s.cells?.[`${c.id}:${ridAt(this.store, s, cur.row)}`]) ? `= ${c.formula}` : raw)
  }

  /** The full keyboard set, routed through select.ts's typed actions. */
  handleKey(e: KeyboardEvent): boolean {
    if (this.editing || this.cvEditing) return false
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && this.clearCopyMark()) return true
    // Alt+↓ opens a list-validated cell's picker (Excel, Sheets).
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === 'ArrowDown' && (this.openFilterHere() || this.openCursorDropdown())) return true
    // Excel's Alt+Shift+→ / ← — Data ▸ Group / Ungroup (outline.ts)
    if (this.canvas && e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey &&
      (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      this.outlineCommand(e.key === 'ArrowRight' ? 'group' : 'ungroup')
      return true
    }
    const a = keyToAction(e)
    if (!a) return false
    if (a.kind === 'edit') return this.editActive()
    if (a.kind === 'clear') { this.clearSelection(); return true }
    if (a.kind === 'copy' || a.kind === 'cut') {
      this.copyToClipboard(a.kind === 'cut')
      return true
    }
    if (a.kind === 'paste') return false          // the document paste listener has the data
    if (a.kind === 'undo') { this.store.undo(); return true }
    if (a.kind === 'redo') { this.store.redo(); return true }
    if (this.canvas) {
      if (a.kind === 'move' && a.unit === 'cell' && !a.extend) this.leaveMerge(a.dr, a.dc)
      else if (a.kind === 'tab') this.leaveMerge(0, a.back ? -1 : 1)
      else if (a.kind === 'enter') this.leaveMerge(a.back ? -1 : 1, 0)
      if ((a.kind === 'tab' || a.kind === 'enter') && this.cycleOverMerges(a.kind === 'tab', a.back)) {
        this.scrollIntoView(); this.paint(); this.announce()
        return true
      }
      else if (a.kind === 'move' && a.unit === 'cell' && a.extend && this.extendPastMerge(a.dr, a.dc)) {
        this.scrollIntoView(); this.paint(); this.announce()
        return true
      }
    }
    if (this.excelKey(a)) return true
    // TAB AT THE SHEET'S EDGE LEAVES THE GRID. Inside, Tab is the next cell —
    // the data-entry run — but at the last column (or Shift+Tab at the first)
    // there is no next cell, and swallowing the key there made the grid a
    // keyboard trap: nothing after it (the panel, the sheet tabs) could be
    // reached with Tab at all. Returning false hands the key to the browser,
    // which moves focus on, as it would out of any other control.
    if (a.kind === 'tab' && this.rowByTab(a.back)) return true
    if (a.kind === 'tab' && !this.sel.isRange()) {
      let next = this.sel.cursor.col + (a.back ? -1 : 1)
      if (next >= 0 && this.sel.skip) next = this.sel.skip('col', next, a.back ? -1 : 1) // -1: only collapsed columns that way
      if (next < 0 || next >= this.sel.cols) return false
    }

    const moved = applyMotion(this.sel, a, {
      page: Math.max(1, Math.floor(this.scroller.clientHeight / ROW_H) - 1),
      filled: (row, col) => {
        const v = this.valueAt(row, col)
        return v != null && v !== ''
      },
      // ⌘End: the last USED cell, never the frontier rows past it
      last: () => {
        const cv = this.canvas
        if (cv) {
          this.cvRefresh(cv)
          return { row: Math.max(0, this.cvUsed.rows - 1), col: Math.max(0, this.cvUsed.cols - 1) }
        }
        return { row: Math.max(0, this.dataRows() - 1), col: Math.max(0, this.sel.cols - 1) }
      },
    })
    if (!moved) return false
    this.scrollIntoView()
    this.paint()
    this.announce()
    return true
  }

  /**
   * The active cell is always one the reader can see. A collapse can close over
   * it (their own click, an undo, a collaborator's), and typing would then have
   * no cell to land in and Delete would empty one nobody is looking at. Run by
   * every canvas paint; the key handling itself steps over what is hidden
   * (`Selection.skip`), so this only acts when the ground moved.
   *
   * A single cell goes to the row after the group, which is where its + button
   * is, or to the row above when nothing is visible below. A range stays
   * selected and only its active cell moves, unless all of it is hidden.
   */
  private landVisible(s: CanvasSheet): void {
    const hr = hiddenRows(s)
    const hc = outlineOf(s, 'cols').hidden
    this.sel.skip = hr.length || hc.length
      ? (axis, i, d) => visibleFrom(axis === 'row' ? hr : hc, i, d, axis === 'row' ? 'rows' : 'cols')
      : null
    const cur = this.sel.cursor
    if (!runAt(hr, cur.row) && !runAt(hc, cur.col)) return
    // Text in the formula bar belongs to the cell it was opened on. Moving the
    // cursor under it would commit it into another cell, so this waits
    // (`settleCursor`, when the bar lets go).
    if (this.holdCursor?.()) return
    const near = (runs: typeof hr, i: number, axis: Axis): number => {
      const on = visibleFrom(runs, i, 1, axis)
      return on >= 0 ? on : visibleFrom(runs, i, -1, axis)
    }
    if (this.sel.isRange()) {
      const b = normalize(this.sel.active)
      const row = runAt(hr, cur.row) ? visibleFrom(hr, b.top, 1, 'rows') : cur.row
      const col = runAt(hc, cur.col) ? visibleFrom(hc, b.left, 1, 'cols') : cur.col
      if (row >= 0 && col >= 0 && row <= b.bottom && col <= b.right) { this.sel.cursor = { row, col }; return }
    }
    const row = near(hr, cur.row, 'rows')
    const col = near(hc, cur.col, 'cols')
    if (row < 0 || col < 0) return // the whole axis is hidden: `noCell` says so when it matters
    const ext = this.canvasExtent(s, { row, col })
    this.sel.resize(Math.max(this.sel.rows, ext.rows), Math.max(this.sel.cols, ext.cols))
    this.sel.moveTo(row, col)
  }

  /** True while something outside the grid is editing the active cell. */
  holdCursor?: () => boolean

  /** That edit is over: leave a cell that was collapsed out of sight meanwhile. */
  settleCursor(): void {
    const s = this.canvas
    if (!s || (!runAt(hiddenRows(s), this.sel.cursor.row) && !runAt(outlineOf(s, 'cols').hidden, this.sel.cursor.col))) return
    this.paint()
    this.announce()
  }

  /**
   * The active canvas cell's element, scrolled to if the window has left it.
   * Null only when there is no visible cell to land on, and that is SAID:
   * a keystroke that goes nowhere must not look like one that was typed.
   */
  private cursorCell(): HTMLElement | null {
    const at = (): HTMLElement | null => this.cellEl(this.sel.cursor.row, this.sel.cursor.col)
    if (!at()) {
      this.scrollIntoView()
      this.paint()
      this.scrolledTo = [this.scroller.scrollTop, this.scroller.scrollLeft]
    }
    const cell = at()
    if (!cell) this.sayCollapsed(this.sel.cursor)
    return cell
  }

  /** Where `cursorCell` last scrolled to, already painted. */
  private scrolledTo: [number, number] | null = null

  private sayCollapsed(at: { row: number; col: number }): void {
    this.onNotice?.([t('{ref} is in a collapsed group. Expand the group to see it.', { ref: canvasKey(at.row, at.col) })])
  }

  /**
   * What to say when a write reached cells inside a collapsed group, or null.
   *
   * EXCEL'S RULE: rows hidden by an outline are not filtered rows. Delete, Cut,
   * Paste and Fill act on the whole range, hidden cells included (only a FILTER
   * makes them skip). So does dash, and it says how many it changed, because
   * nothing on screen shows it. Read BEFORE the commit: it compares contents,
   * so clearing a blank or writing the same value is not a change.
   */
  hiddenNote(patches: Patch[]): string | null {
    const s = this.canvas
    if (!s) return null
    const hr = hiddenRows(s)
    const hc = outlineOf(s, 'cols').hidden
    if (!hr.length && !hc.length) return null
    const what = (c: CanvasCell | null | undefined): string => JSON.stringify([c?.v ?? null, c?.f ?? null])
    let n = 0
    for (const p of patches) {
      if (p.op !== 'setCanvasCells' || p.sheet !== s.id) continue
      for (const [key, next] of Object.entries(p.cells)) {
        const pos = canvasPos(key)
        if (!pos || (!runAt(hr, pos.row) && !runAt(hc, pos.col))) continue
        if (what(s.cells[key]) !== what(next)) n++
      }
    }
    return !n ? null : filteredOut(s).length ? (n === 1 ? t('One cell that does not show, in a hidden or filtered row or column, was changed too. Undo puts it back.') : t('{n} cells that do not show, in hidden or filtered rows or columns, were changed too. Undo puts them back.', { n })) : n === 1 ? t('One cell in a collapsed row or column was changed too. Undo puts it back.') : t('{n} cells in collapsed rows or columns were changed too. Undo puts them back.', { n })
  }

  /**
   * Data ▸ Group / Ungroup over the selection (outline.ts) — Excel's
   * Alt+Shift+→ / ←. Whole COLUMNS selected (by their letters) group columns;
   * anything else groups its rows, which is Excel's default when it asks.
   */
  outlineCommand(kind: 'group' | 'ungroup'): boolean {
    const s = this.canvas
    if (!s || this.store.readOnly) return false
    const b = this.sel.bounds()
    const axis: Axis = this.sel.wholeCols ? 'cols' : 'rows'
    const [a, z] = axis === 'rows' ? [b.top, b.bottom] : [b.left, b.right]
    const r = kind === 'group' ? planGroup(s, axis, a, z) : planUngroup(s, axis, a, z)
    if (r.refusal === 'too-deep') this.onNotice?.([t('Groups can be nested at most seven levels deep.')])
    else if (r.refusal === 'not-grouped') this.onNotice?.([t('There is no group here to ungroup.')])
    if (!r.patch) return false
    this.store.commit(r.patch)
    return true
  }

  /** A click on the outline bar: a +/− button or a level button. */
  private outlineAct(a: BarAct): void {
    const s = this.canvas
    if (!s || this.store.readOnly) return
    const p = a.kind === 'toggle' ? planToggle(s, a.axis, a.group) : planShowLevel(s, a.axis, a.level)
    if (p) this.store.commit(p)
  }

  /**
   * How many rows and columns stay put: what the sheet says, but never so much of the
   * window that the rest cannot be scrolled to (a phone; a file that freezes everything).
   */
  private panes(s: CanvasSheet, rs: RowSizes, lefts: number[], ext: { rows: number; cols: number }): { fr: number; fc: number } {
    if (!s.frozen) return { fr: 0, fc: 0 }
    const f = readFrozen(s as unknown as TableSheet), sc = this.scroller
    let fr = Math.min(f.rows, ext.rows - 1, 500), fc = Math.min(f.cols, ext.cols - 1, 200)
    const h = (sc.clientHeight || 600) - (this.head.offsetHeight || ROW_H) - 3 * ROW_H, w = (sc.clientWidth || 800) - 90
    while (fr > 0 && rs.top(fr) > h) fr--
    while (fc > 0 && lefts[fc] > w) fc--
    return { fr, fc }
  }
  /** Where a block is drawn now, on the sizer. What is frozen is where the window is, and
   *  the rest is cut off where the frozen panes begin. `whole`: moved, but not cut. */
  private onScreen(b: Box, rs: RowSizes, lefts: number[], ext: { rows: number; cols: number }, whole = false): { left: number; top: number; width: number; height: number; held: boolean } {
    const s = this.canvas!, { fr, fc } = this.panes(s, rs, lefts, ext), sc = this.scroller
    const part = (a: number, z: number, cut: number, off: number, at: (i: number) => number): [number, number] => {
      const lo = at(a), hi = at(z + 1), edge = at(cut)
      if (!cut) return [lo, hi]
      if (z < cut) return [lo + off, hi + off]
      if (a < cut) return [lo + off, Math.max(edge + off, hi)]
      return whole ? [lo, hi] : [Math.max(lo, edge + off), Math.max(hi, edge + off)]
    }
    const x = part(b.left, b.right, fc, sc.scrollLeft, (i) => lefts[Math.min(i, lefts.length - 1)])
    const y = part(b.top, b.bottom, fr, sc.scrollTop, (i) => (i > b.bottom ? rs.top(b.bottom) + rs.height(b.bottom) : rs.top(i)))
    return { left: x[0], width: x[1] - x[0], top: y[0], height: y[1] - y[0], held: b.top < fr || b.left < fc }
  }

  private cellEl(row: number, ci: number): HTMLElement | null {
    return this.table.querySelector<HTMLElement>(`.dg-merge[data-row="${row}"][data-ci="${ci}"]`) ??
      this.table.querySelector<HTMLElement>(`.dg-row[data-row="${row}"] .dg-cell[data-ci="${ci}"]`)
  }

  private scrollIntoView(): void {
    const cv = this.canvas
    const cur = this.sel.cursor
    if (cv) {
      const rs = this.rowSizes(cv, this.canvasExtent(cv, cur).rows)
      const y = rs.top(cur.row)
      const rowH = rs.height(cur.row)
      const head = this.head.offsetHeight || ROW_H
      const top = this.scroller.scrollTop
      const ext = this.canvasExtent(cv, cur), all = this.colLefts(cv, Math.max(cur.col + 2, ext.cols)), { fr, fc } = this.panes(cv, rs, all, ext)
      const stay = rs.top(fr) // rows that are always in view, and hide what is under them
      if (cur.row < fr) { /* there already */ } else if (y < top + stay + (fr ? 0 : head)) this.scroller.scrollTop = Math.max(0, y - stay - (fr ? 0 : head))
      else if (y + rowH + head > top + this.scroller.clientHeight) {
        // The rows start BELOW the sticky header, so its height counts here.
        // Without it the row stopped just past the bottom edge, focusing its
        // editor made the browser scroll, and that repaint threw the editor
        // away one character into the entry.
        this.scroller.scrollTop = y + rowH + head - this.scroller.clientHeight
      }
      // …and sideways, which the dataset path never needed: its columns end.
      const x = all[cur.col]
      const w = all[cur.col + 1] - x
      if (cur.col < fc) { /* likewise */ } else if (x < this.scroller.scrollLeft + all[fc]) {
        this.scroller.scrollLeft = Math.max(0, x - all[fc])
      } else if (x + w > this.scroller.scrollLeft + this.scroller.clientWidth) {
        this.scroller.scrollLeft = x + w - this.scroller.clientWidth
      }
      return
    }
    const y = cur.row * ROW_H
    const top = this.scroller.scrollTop
    const h = this.scroller.clientHeight - ROW_H * 2
    if (y < top) this.scroller.scrollTop = y
    else if (y + ROW_H > top + h) this.scroller.scrollTop = y + ROW_H - h
  }

  /**
   * Put a VISIBLE position on screen and select it — the whole of what Find
   * needs from the grid, and the whole reason Find can exist at all.
   *
   * The row is very likely NOT IN THE DOM: the body is windowed to about 55
   * rows, so on a 5,000-row sheet a match in the last row is not an element
   * that could be scrolled to. It is arithmetic instead — rows are absolutely
   * positioned at `top: i * ROW_H`, so the scroll offset of any row is known
   * without the row existing — and the paint that follows materialises it.
   *
   * CENTRED rather than nudged to the edge, and only when it is not already
   * comfortably in view: a match that lands on the last visible line reads as
   * "the end of the data", and a reader stepping through matches needs the
   * next one to appear where the last one was.
   *
   * `focus` defaults to FALSE. Find calls this while the reader is still
   * typing in its field, and taking focus back to the grid would eat the next
   * character of the query.
   */
  revealCell(row: number, col: number, opts: { focus?: boolean } = {}): void {
    const cv = this.canvas
    if (cv) {
      const ext = this.canvasExtent(cv, { row, col })
      if (row < 0 || row >= ext.rows || col < 0 || col >= ext.cols) return
      this.sel.resize(ext.rows, ext.cols)
      this.sel.moveTo(row, col)
      this.landVisible(cv) // a match inside a collapsed group: go beside it, and say so
      if (this.sel.cursor.row !== row || this.sel.cursor.col !== col) this.sayCollapsed({ row, col })
      this.scrollIntoView()
      this.paint()
      this.announce()
      if (opts.focus) this.focusGrid()
      return
    }
    const n = this.store.order[this.sheet.id]?.length ?? rowCount(this.sheet)
    if (row < 0 || row >= n || col < 0 || col >= cols(this.sheet).length) return
    this.sel.moveTo(row, col)

    const headH = this.head.offsetHeight || ROW_H + 20
    const vh = this.scroller.clientHeight
    const band = Math.max(ROW_H, vh - headH)
    const y = row * ROW_H
    if (y < this.scroller.scrollTop || y + ROW_H > this.scroller.scrollTop + band) {
      this.scroller.scrollTop = Math.max(0, y - Math.floor((band - ROW_H) / 2))
    }

    // Horizontally, the frozen columns are a band that is always painted over
    // the scroller's left edge, so a cell scrolled to `x` can still be hidden
    // underneath them.
    const vis = cols(this.sheet)
    const lefts = this.frozenLefts()
    const frozenEnd = lefts.length
      ? lefts[lefts.length - 1] + colW(vis[lefts.length - 1])
      : 0
    let x = GUTTER_W
    for (let i = 0; i < col; i++) x += colW(vis[i])
    const w = colW(vis[col])
    const vw = this.scroller.clientWidth
    if (x < this.scroller.scrollLeft + frozenEnd) {
      this.scroller.scrollLeft = Math.max(0, x - frozenEnd)
    } else if (x + w > this.scroller.scrollLeft + vw) {
      this.scroller.scrollLeft = x + w - vw
    }

    this.paint()
    this.announce()
    if (opts.focus) this.focusGrid()
  }

  /**
   * Light the cells Find matched on THIS sheet. `hits` carry visible
   * coordinates; anything on another sheet is the caller's to filter out.
   */
  setFindMarks(hits: Iterable<Pick<Hit, 'row' | 'col'>>, cur?: Pick<Hit, 'row' | 'col'> | null): void {
    this.findHits = new Set()
    for (const h of hits) this.findHits.add(`${h.row}:${h.col}`)
    this.findCur = cur ? `${cur.row}:${cur.col}` : ''
    this.paint()
  }
  /** …and which of them is the one that Find is on */
  setFindCur(cur: Pick<Hit, 'row' | 'col'> | null): void { this.findCur = cur ? `${cur.row}:${cur.col}` : ''; this.paint() }

  /** Mark the spreadsheet cells "Show changes" found; null clears. */
  setChangeMarks(m: ReadonlyMap<string, ReadonlySet<string>> | null): void {
    this.changeMarks = m
    this.paint()
  }

  clearFindMarks(): void {
    if (!this.findHits.size && !this.findCur) return
    this.findHits = new Set()
    this.findCur = ''
    this.paint()
  }

  /**
   * The selection's outline and its fill handle, as ONE absolutely-positioned
   * box over the rows.
   *
   * A per-cell tint alone does not read as a selection — the eye needs the
   * rectangle. And the handle is how a spreadsheet user expects to fill: not a
   * menu item, a square in the corner you drag.
   */
  private outline(): string {
    const b = this.sel.bounds()
    const vis = cols(this.sheet)
    if (!vis.length) return ''
    const w = (i: number) => colW(vis[i])
    let left = GUTTER_W
    for (let i = 0; i < b.left; i++) left += w(i)
    let width = 0
    for (let i = b.left; i <= b.right && i < vis.length; i++) width += w(i)
    const top = b.top * ROW_H
    const height = (b.bottom - b.top + 1) * ROW_H
    return `<div class="dg-outline" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px">` +
      `<span class="dg-handle" title="${esc(t('Drag to fill the selection down or across'))}"></span></div>`
  }

  // --- the spreadsheet path --------------------------------------------------
  //
  // Everything below paints and edits a `kind: 'canvas'` sheet. It shares the
  // scroller, the row height, the selection model and the key map with the
  // dataset path above — a second key handler is how two grids in one app start
  // disagreeing about what Tab does — and diverges exactly where the kinds do:
  // no columns, no rids, no order vector, no end.

  /**
   * Recompute what only a document change can alter: the used range and the
   * formulas.
   *
   * THROUGH THE WORKBOOK, not through this sheet alone. `recalcWorkbook` is
   * what makes `Sheet1!A1` resolve, and a spreadsheet that cannot reach another
   * sheet is half a spreadsheet (docs/dash-sheet-kinds.md says so in as many
   * words). `workbookSources` assembles every sheet — including this one, as
   * the SPARSE `canvasCellSource`, which walks the cell map once and hands over
   * its formulas rather than being scanned rows × cols for them.
   *
   * A table sheet's COLUMN formulas are not supplied, so a cross-sheet
   * reference into a calculated column reads blank rather than its number.
   * That is a gap in this call site, not in the engine: `workbookSources` takes
   * a `computed` callback, and it is eager per sheet, so filling it means
   * running formula.ts's `recalc` over every table sheet in the workbook on
   * every keystroke. It wants a cache that does not exist yet.
   *
   * CACHED, because `paint` runs on every scroll event and a recalculation does
   * not depend on where the window is.
   */
  private cvRefresh(s: CanvasSheet): void {
    if (!this.cvDirty) return
    this.cvDirty = false
    this.fits = fitted(s)
    this.looks = null
    // A SPILLED CELL HOLDS NOTHING IN THE DOCUMENT — only the anchor carries
    // the formula — so the used range has to be ruled past the last STORED
    // cell as well. The frontier is only +20 rows past the used range, so a
    // 100-row spill would otherwise paint 40 rows and stop, with no sign
    // that the rest of the answer exists.
    const rc = canvasHasFormulas(s)
      ? calculated(this.store.doc).get(s.id)
      : undefined
    this.cellValues = rc?.values ?? EMPTY_CELLS
    this.cellLinks = rc?.links ?? EMPTY_LINKS
    this.cellSparks = rc?.sparks
    const used = canvasUsed(s)
    const sp = rc ? spillExtent(rc) : { rows: 0, cols: 0 }
    // …and past the last MERGE, whose anchor alone may hold anything: a title
    // merged across A1:L1 is one stored cell and twelve columns of sheet.
    let mr = 0
    let mc = 0
    for (const m of mergesOf(s)) { mr = Math.max(mr, m.r1 + 1); mc = Math.max(mc, m.c1 + 1) }
    // A PLACED TABLE is part of the used range: a 100k-row table on a grid
    // with three cells of its own still scrolls to its last row.
    this.placed = placedList(this.store.doc, s.id)
    this.placedVal = this.placed.length ? placedReader(this.placed, this.store.doc.modified, (tb) => seenColumns(this.store.doc, tb)) : null
    const pt = placedExtent(this.placed)
    this.cvUsed = {
      rows: Math.max(used.rows, sp.rows, mr, pt.rows), cols: Math.max(used.cols, sp.cols, mc, pt.cols),
    }
    // a used range means a key; only a sheet with none asks the map itself
    this.cvAny = used.rows > 0 || this.placed.length > 0
    if (!this.cvAny) for (const _k in s.cells) { this.cvAny = true; break }
  }

  /**
   * How far the sheet is ruled: past the data, past the cursor, past the window.
   *
   * THIS IS THE UNBOUNDEDNESS, and it is arithmetic rather than storage. The
   * frontier past the CURSOR is the load-bearing term: it guarantees at least
   * one empty row below wherever the cursor is, so ArrowDown at the bottom
   * always has somewhere to go — `Selection.clamp` stops at `rows - 1`, and
   * without slack the last row would be a floor you cannot step off. Every move
   * is followed by a paint, so the slack is restored before the next keystroke.
   *
   * The window term is why SCROLLING keeps finding sheet: reaching the bottom
   * adds another frontier, and the next scroll adds another, up to the address
   * space a1.ts can spell.
   */
  private canvasExtent(s: CanvasSheet, cursor: { row: number; col: number }): { rows: number; cols: number } {
    this.cvRefresh(s)
    const used = { ...this.cvUsed }
    // a chart past the last cell is scrolled to as well (rounded up: rows and
    // columns narrower than usual only leave more room under it)
    for (const { at } of chartsOn(s)) {
      used.rows = Math.max(used.rows, at.r + Math.ceil((at.dy + at.h) / ROW_H) + 1)
      used.cols = Math.max(used.cols, at.c + Math.ceil((at.dx + at.w) / CANVAS_COL_W) + 1)
    }
    const sc = this.scroller as HTMLElement | undefined
    const seenRows = sc ? Math.ceil((sc.scrollTop + sc.clientHeight) / ROW_H) : 0
    const seenCols = sc ? Math.ceil((sc.scrollLeft + sc.clientWidth) / CANVAS_COL_W) : 0
    // COLLAPSED ROWS TAKE NO ROOM, so the window reaches that much further, and
    // the frontier has to be rows somebody can step onto: a sheet ruled only as
    // far as a collapsed group's last row would be a floor under the cursor.
    const past = (axis: Axis, need: number, seen: number, slack: number): number => {
      const hid = axis === 'rows' ? hiddenRows(s) : outlineOf(s, axis).hidden
      const end = Math.max(need + slack, spanShowing(hid, seen + slack, axis))
      const on = visibleFrom(hid, end - 1, 1, axis)
      return on >= end ? on + slack : end
    }
    return {
      rows: Math.min(CANVAS_MAX_ROWS,
        past('rows', Math.max(used.rows, cursor.row + 1), seenRows, FRONTIER_ROWS)),
      cols: Math.min(CANVAS_MAX_COLS,
        past('cols', Math.max(used.cols, cursor.col + 1), seenCols, FRONTIER_COLS)),
    }
  }

  /**
   * Row geometry, with the sparse `rows` height map folded in.
   *
   * The rows are absolutely positioned, so a variable height means every row's
   * top depends on every override above it. That is a prefix sum over the
   * OVERRIDES — a handful of entries — not over the rows, so a sheet with two
   * tall rows and a million ordinary ones costs two additions.
   */
  private rowSizes(s: CanvasSheet, n: number): RowSizes {
    // Every stretch of rows that is not ROW_H tall: a custom height is a stretch
    // of one, and a GROUPED-AND-COLLAPSED run (outline.ts) is one stretch of
    // height 0 however many rows it hides — a million hidden rows are one entry.
    const segs: Array<[number, number, number]> = []
    const hid = hiddenRows(s)
    for (const [a, b] of hid) if (a < n) segs.push([a, Math.min(b, n - 1), 0])
    for (const k in s.rows ?? {}) {
      const i = Number(k) - 1
      const h = Number(s.rows![k])
      if (!Number.isInteger(i) || i < 0 || i >= n) continue
      if (!Number.isFinite(h) || h <= 0 || h === ROW_H) continue
      if (hid.length && runAt(hid, i)) continue
      segs.push([i, i, h])
    }
    this.cvRefresh(s)
    for (const [i, h] of this.fits) if (i < n && !(hid.length && runAt(hid, i))) segs.push([i, i, h])
    segs.sort((a, b) => a[0] - b[0])
    const prefix = new Array<number>(segs.length + 1).fill(0)
    segs.forEach(([a, b, h], j) => { prefix[j + 1] = prefix[j] + (b - a + 1) * (h - ROW_H) })
    /** how many stretches start strictly above row `i` */
    const before = (i: number): number => {
      let lo = 0
      let hi = segs.length
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (segs[m][0] < i) lo = m + 1
        else hi = m
      }
      return lo
    }
    const height = (i: number): number => {
      const j = before(i + 1) - 1
      return j >= 0 && i <= segs[j][1] ? segs[j][2] : ROW_H
    }
    const top = (i: number): number => {
      const j = before(i) - 1
      if (j < 0 || i > segs[j][1]) return i * ROW_H + prefix[j + 1]
      return i * ROW_H + prefix[j] + (i - segs[j][0]) * (segs[j][2] - ROW_H)
    }
    const first = (y: number): number => {
      let lo = 0
      let hi = n
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (top(m) + height(m) <= y) lo = m + 1
        else hi = m
      }
      return Math.max(0, Math.min(lo, n - 1))
    }
    return { top, height, total: n * ROW_H + prefix[segs.length], first }
  }

  /** One column's stored width, or the default. */
  private canvasColW(s: CanvasSheet, c: number): number {
    if (runAt(outlineOf(s, 'cols').hidden, c)) return 0 // collapsed (outline.ts)
    const v = s.cols?.[colToLetters(c)]
    return typeof v === 'number' && Number.isFinite(v) && v >= MIN_COL_W ? v : CANVAS_COL_W
  }

  /** Left edge of every column, gutter included, indexed 0..n (n = the right edge). */
  private colLefts(s: CanvasSheet, n: number): number[] {
    const out = new Array<number>(n + 1)
    let x = GUTTER_W
    for (let c = 0; c < n; c++) { out[c] = x; x += this.canvasColW(s, c) }
    out[n] = x
    return out
  }

  /** The computed value of a canvas cell, if it holds a formula. */
  private cvComputed(row: number, col: number): unknown {
    if (this.cellValues === EMPTY_CELLS) return undefined
    const k = cellKey(row, col)
    return this.cellValues.has(k) ? this.cellValues.get(k) : undefined
  }

  /**
   * The address a HYPERLINK cell may open, or null. Validated HERE, at the
   * moment it is needed (hyperlink.ts `safeLink`): only http, https and mailto
   * become links, and the address never enters the grid's markup.
   */
  private cvLinkAt(row: number, col: number): string | null {
    if (this.placed.length && placedHit(this.placed, row, col)) return null
    return safeLink(this.cellLinks.get(cellKey(row, col)) ?? this.canvas?.cells[canvasKey(row, col)]?.link)
  }

  /** a conditional format took too long, and paints nothing from now on */
  onSlowRule: (() => void) | null = null
  /** …since the page was opened */
  slowRule = false
  private looksDue: ReturnType<typeof setTimeout> | undefined
  /** What the conditional formats of a spreadsheet come to: worked out for the cells that are drawn, and anew after an edit. */
  private looks: { of: CellRule[]; styles: CellStyles } | null = null
  private cellLooks(s: CanvasSheet): CellStyles | null {
    const of = rulesOf(s)
    if (!of.length) return null
    if (this.looks?.of !== of) this.looks = { of, styles: new CellStyles(of, { at: (r, c) => this.cvValueAt(r, c), rows: this.cvUsed.rows, cols: this.cvUsed.cols, now: new Date().toISOString() }) } // (today is today, as it is for “a date occurring”)
    return this.looks.styles
  }

  /** What a canvas cell SHOWS — a formula's result, else the stored value. */
  private cvValueAt(row: number, col: number): unknown {
    const s = this.canvas
    if (!s) return null
    if (this.placedVal && placedHit(this.placed, row, col)) return this.placedVal(row, col)
    const cell = s.cells[canvasKey(row, col)]
    if (cell?.f !== undefined) {
      const v = this.cvComputed(row, col)
      return v === undefined ? null : v
    }
    return this.cvComputed(row, col) ?? (cell && 'v' in cell ? cell.v : null)
  }

  /** What a canvas cell IS — the formula source when it has one. The formula bar. */
  cvSourceAt(row: number, col: number): string {
    const s = this.canvas
    if (!s) return ''
    const ph = this.placed.length ? placedHit(this.placed, row, col) : null
    if (ph) {
      const v = this.placedVal?.(row, col)
      return ph.part === 'row' && ph.col ? datasetEntered(v, ph.col) : v == null ? '' : String(v)
    }
    const cell = s.cells[canvasKey(row, col)]
    if (typeof cell?.f === 'string') return cell.f
    // the ENTERED form (`100%`, `$300.50`), not the stored 1 — finding 2.8
    return enteredForm(cell)
  }

  private paintCanvas(s: CanvasSheet, hadFocus = false): void {
    this.host.classList.add('dg-canvas')
    this.olBar.inset(s)
    this.landVisible(s)
    const ext = this.canvasExtent(s, this.sel.cursor), list = filterOf(s), sifted = filteredOut(s).length ? list : null
    this.sel.resize(ext.rows, ext.cols)
    const ms = this.cvMerges(s)
    this.snapToMerges(ms)
    const rs = this.rowSizes(s, ext.rows)
    const lefts = this.colLefts(s, ext.cols)
    // BOTH AXES have to be declared, and only one of them was. The sizer's
    // HEIGHT is what gives the scrollbar something to run down; without a WIDTH
    // the scroller's extent is whatever the painted window happens to measure,
    // so scrolling right stopped four columns past the edge of the screen and
    // the sheet appeared to end at K. The dataset path never needed it — every
    // column it has is in the DOM — and that is exactly why it was missing.
    this.table.style.height = `${rs.total}px`
    this.table.style.width = `${lefts[ext.cols]}px`

    // The panes that stay (`frozen`): the rows are drawn in a band of their own that the
    // browser keeps under the header, the columns are pinned in every row.
    const { fr, fc } = this.panes(s, rs, lefts, ext)
    const fzH = rs.top(fr), fzW = lefts[fc] - GUTTER_W

    // The window, both ways. Vertically because a sheet is a million rows deep;
    // HORIZONTALLY too, which the dataset path never needed — it has as many
    // columns as the file has, and this one has 16,384.
    const sc = this.scroller
    const y0 = Math.max(0, sc.scrollTop + fzH - OVERSCAN * ROW_H)
    const r0 = Math.max(fr, rs.first(y0))
    const r1 = Math.min(ext.rows, rs.first(sc.scrollTop + sc.clientHeight) + OVERSCAN + 1)
    let c0 = fc
    while (c0 < ext.cols - 1 && lefts[c0 + 1] <= sc.scrollLeft + GUTTER_W + fzW) c0++
    let c1 = c0
    while (c1 < ext.cols && lefts[c1] < sc.scrollLeft + sc.clientWidth) c1++
    c1 = Math.min(ext.cols, c1 + 1)
    // The columns to the left of the window are ONE spacer, not 500 empty divs.
    const padLeft = lefts[c0] - lefts[fc]
    const pad = padLeft > 0 ? `<div class="dg-cell dg-pad" style="width:${padLeft}px"></div>` : ''

    // Data validation, read once per paint. On THIS kind there is no column to
    // hang a rule on, so a rule covers an A1 RANGE and the sheet carries the
    // list — Excel's `sqref`, and model.ts's DATA VALIDATION block says why it
    // is not a field on the cell.
    const dvRules = canvasRules(s)

    const boxes = this.sel.ranges().map(normalize)
    const body: string[] = [], band: string[] = []
    const sparks: Array<{ spec: SparkSpec; w: number; h: number }> = [], looks = this.cellLooks(s)
    // Placed tables' TEXT, filled in with textContent after the rows are
    // built: a table's names and values are document content, and they never
    // pass through markup (placedCellHtml).
    const ptText: Array<{ v: string; chip?: string }> = []
    for (let i = fr ? 0 : r0; i < r1; i++) {
      if (i === fr && fr) i = r0
      if (i >= r1) break
      const h = rs.height(i)
      if (h <= 0) continue // collapsed into a group: absent, as Excel's hidden rows are
      const hst = h === ROW_H ? '' : `;height:${h}px`
      const rowSel = boxes.some((x) => i >= x.top && i <= x.bottom)
      const cells: string[] = [], pinned: string[] = []
      for (let c = fc ? 0 : c0; c < c1; c++) {
        if (c === fc && fc) c = c0
        if (c >= c1) break
        if (lefts[c + 1] === lefts[c]) continue // a collapsed column
        const pin = c < fc ? { cls: ` dg-frozen${c === fc - 1 ? ' dg-freeze-edge' : ''}`, st: `;position:sticky;left:${lefts[c]}px` } : NO_PIN
        const into = c < fc ? pinned : cells
        // UNDER A MERGE: a blank placeholder that keeps the row's flex layout,
        // and nothing else — the merge is painted once, over it, below.
        if (ms.length && mergeAt(ms, i, c)) {
          into.push(`<div class="dg-cell dg-merged${pin.cls}" aria-hidden="true" data-ci="${c}" style="width:${this.canvasColW(s, c)}px${hst}${pin.st}"></div>`)
          continue
        }
        const key = canvasKey(i, c)
        const cell = s.cells[key]
        const v = this.cvValueAt(i, c)
        const spark = v === null && !this.showFormulas ? this.cellSparks?.get(cellKey(i, c)) : undefined
        if (spark) sparks.push({ spec: spark, w: this.canvasColW(s, c), h })
        const inSel = this.sel.ranges().some((rg) => contains(rg, i, c))
        const isCursor = this.sel.cursor.row === i && this.sel.cursor.col === c
        const fk = `${i}:${c}`
        const hit = this.findHits.has(fk)
          ? (this.findCur === fk ? ' dg-find dg-find-cur' : ' dg-find')
          : ''
        const ph = this.placed.length ? placedHit(this.placed, i, c) : null
        if (ph) {
          // (a rule of the sheet is about these cells too: on paper and in Excel they have its colours)
          into.push(this.placedCellHtml(ph, v, key, c, this.canvasColW(s, c), hst + pin.st, inSel, isCursor, hit + pin.cls, ptText, looks?.at(i, c) ?? null))
          continue
        }
        const chg = this.changeMarks?.get(s.id)?.has(key) ? ' dg-changed' : ''
        let st = `width:${this.canvasColW(s, c)}px;text-align:${canvasAlign(cell, v)}${hst}`
        // A TALL ROW CENTRES ITS TEXT — unless the cell WRAPS, and then this
        // same line hides it. `line-height` set to the row height is how one
        // line sits in the middle of a tall row; on a wrapped cell it becomes
        // the height of EVERY line, so a three-line sentence in a 56px row
        // measured 165px of content in a 55px box and lines two and three were
        // simply not on screen. Nothing looked broken: the first line rendered
        // and stopped mid-sentence, which reads as a text that was too long
        // rather than a layout that swallowed it.
        //
        // Two features that never met — row heights predate wrapping, and each
        // is correct alone. A wrapped cell gets normal leading and sits at the
        // top, which is what wrapping is for.
        st += lineCss(cell, h, ROW_H)
        // (the text of a header ends before its filter button: "21" under it read as 2)
        if (list && i === list.r0 && c >= list.c0 && c <= list.c1) st += ';padding-right:24px'
        // The cell's OWN appearance. These were three hand-written lines for
        // the three fields `CanvasCell` carried since commit one; both kinds
        // now share one vocabulary, so this is `appearanceCss` and the dataset
        // loop above calls the same function. Two paint sites with two ideas
        // of what "bold" means is how they drifted the first time.
        st += appearanceCss(cell)
        // (a rule wins over what the cell says itself, as in Excel)
        const cf = looks?.at(i, c) ?? null
        st += condCellCss(cf)
        const face = this.cvFace(cell, v, i, c, dvRules, this.canvasColW(s, c) - (st.includes('padding-right:24px') ? 16 : 0) - (pin.cls.includes('freeze-edge') ? 1 : 0), !st.includes('padding-right:24px'), cf)
        st += face.css + pin.st
        if (i < fr || c < fc) st = st.replace(/(^|;)background:([^;]+)/g, '$1background:linear-gradient($2,$2) var(--bg)') // (the rest scrolls under it)
        into.push(
          `<div class="dg-cell${pin.cls}${face.cls}${inSel ? ' dg-sel' : ''}${isCursor ? ' dg-cursor' : ''}${hit}${chg}"${face.title} ` +
          `role="gridcell" aria-colindex="${ariaColIndex(c)}" aria-selected="${inSel}" ` +
          `tabindex="${isCursor ? 0 : -1}" ` +
          `data-ci="${c}" data-key="${key}"${spark ? ' data-spark=""' : ''} style="${st}">${face.html}</div>`)
      }
      ;(i < fr ? band : body).push(
        `<div class="dg-row${i === fr - 1 ? ' dg-freeze-foot' : ''}" role="row" aria-rowindex="${ariaRowIndex(i)}" data-row="${i}" style="top:${rs.top(i)}px${hst}">` +
        `<div class="dg-cell dg-gutter${rowSel ? ' dg-gutter-on' : ''}${sifted && i > sifted.r0 && i <= sifted.r1 ? ' dg-gutter-f' : ''}" role="rowheader" aria-colindex="1" data-rowhead="${i}"` +
        `${hst ? ` style="${hst.slice(1)};line-height:${h - 1}px"` : ''}>${i + 1}` +
        `<span class="dg-rgrip" data-rgrip="${i}" title="${esc(t('Drag to resize the row, double-click to fit it to its text'))}"></span>` +
        `</div>${pinned.join('')}${pad}${cells.join('')}</div>`)
    }

    // No background lattice: on a spreadsheet the rows past the data are REAL —
    // selectable, typeable — so painting them as a picture (`paintEmptyGrid`,
    // which the dataset path needs precisely because its rows end) would draw a
    // second set of lines underneath the first.
    const surface = this.table.parentElement!
    surface.style.backgroundImage = ''
    this.head.innerHTML = this.canvasHeader(c0, c1, lefts, padLeft, fc)
    const merged = this.mergeOverlays(s, ms, rs, lefts, ext, { r0: fr ? 0 : r0, r1, c0: fc ? 0 : c0, c1 }, dvRules, sparks, fr, looks)
    this.table.innerHTML = (band.length ? `<div class="dg-fz" style="top:${this.head.offsetHeight || ROW_H}px">${band.join('')}${merged.band}</div>` : '') +
      body.join('') + merged.body +
      this.canvasOutline(rs, lefts, ext) + this.antsHtml((b) => this.canvasRect(b)) + this.filterButtons(s, fc ? 0 : c0, c1)
    if (this.descEl?.textContent !== this.viewStatus()) this.announceView() // (a filter, from whoever it comes)
    if (sparks.length) this.drawSparks(sparks)
    if (this.placed.length) this.paintPlaced(rs, lefts, ext, { r0, r1, c0, c1 }, ptText)
    this.foot.hidden = true
    this.foot.innerHTML = ''
    this.foot.removeAttribute('aria-rowindex')
    // UNKNOWN, not "the frontier". See ARIA_UNKNOWN: the extent grows with the
    // cursor and the window, so any number here would be both wrong and stale.
    this.gridEl.setAttribute('aria-rowcount', String(ARIA_UNKNOWN))
    this.gridEl.setAttribute('aria-colcount', String(ARIA_UNKNOWN))
    if (s.name) this.gridEl.setAttribute('aria-label', s.name)
    if (this.store.readOnly) this.gridEl.setAttribute('aria-readonly', 'true')
    else this.gridEl.removeAttribute('aria-readonly')
    this.paintNote()
    this.wireCanvas(s, rs)
    this.olBar.paint(s, {
      rowTop: rs.top, rowH: rs.height, lefts, headH: this.head.offsetHeight || ROW_H,
      gutterW: GUTTER_W, r0, r1, c0, c1, fr, fc,
    }, this.store.readOnly)
    this.restoreFocus(hadFocus)
    this.onPaint?.()
  }

  /**
   * Put each `=SPARKLINE(...)` cell's drawing into the cell just painted.
   *
   * After the markup, as ELEMENTS: the paint loop builds a string, and a
   * sparkline's colours are document data that must never be spelled into
   * one (sparkline.ts). `sparks` is in the same order as the `[data-spark]`
   * cells, because both were produced by the one loop.
   *
   * CACHED BY SIZE AND SPEC, and cloned. A paint runs on every scroll, and a
   * sheet of a thousand sparklines repaints its visible few dozen each time;
   * a clone of a finished <svg> is a fraction of building it. The cache is
   * dropped whole past a bound, so a long session cannot grow it forever.
   */
  private drawSparks(sparks: Array<{ spec: SparkSpec; w: number; h: number }>): void {
    const els = this.table.querySelectorAll<HTMLElement>('.dg-cell[data-spark]')
    if (this.sparkCache.size > 4000) this.sparkCache.clear()
    const label = t('Sparkline')
    els.forEach((el, i) => {
      const sp = sparks[i]
      if (!sp) return
      const w = Math.max(0, sp.w - 7)
      const h = Math.max(0, sp.h - 7)
      let k = this.sparkKeys.get(sp.spec)
      if (k === undefined) { k = sparkKey(sp.spec); this.sparkKeys.set(sp.spec, k) }
      const ck = `${w}x${h}:${k}`
      let svg = this.sparkCache.get(ck)
      // A sparkline is document data; one that cannot be drawn leaves its cell
      // empty rather than throwing out of paint and stalling the whole grid.
      if (!svg) {
        try { svg = drawSparkline(document, sp.spec, w, h, label) } catch { return }
        this.sparkCache.set(ck, svg)
      }
      el.appendChild(svg.cloneNode(true))
    })
  }

  /** The merges on screen. One a placed table covers is kept but hidden, like
   *  the cells under it: it neither draws nor catches the selection there. */
  private cvMerges(s: CanvasSheet): readonly Merge[] {
    const ms = mergesOf(s)
    if (!ms.length || !this.placed.length) return ms
    return ms.filter((m) => !this.overTable({ top: m.r0, left: m.c0, bottom: m.r1, right: m.c1 }))
  }

  /** Does any table placed on this grid touch the box? */
  private overTable(b: Box): boolean {
    return this.placed.some((j) => {
      const r = j.rect
      return b.top <= r.r1 && b.bottom >= r.r0 && b.left <= r.c1 && b.right >= r.c0
    })
  }

  /**
   * What a spreadsheet cell draws INSIDE its box, and the classes, title and
   * colour that go with it: the text or formula, a checkbox, a dropdown chip and
   * its arrow, a link's ↗, a rule's mark, a format code's colour. One spelling
   * for an ordinary cell and for a merge (`mergeOverlays`), which showed only
   * plain text while each of these was drawn in the row loop alone.
   */
  private cvFace(
    cell: CanvasCell | undefined, v: unknown, row: number, col: number, dvRules: ReturnType<typeof canvasRules>, px: number, free: boolean, cf: CellStyle | null = null,
  ): { cls: string; title: string; css: string; html: string } {
    // a code's section colour (`[Red]`) — a fixed palette value, never file text
    const fc = isErr(v) ? undefined : codeColor(v, cell?.format)
    const rule = dvRules.length ? canvasRuleAt(dvRules, row, col) : null
    const why = rule ? violationOf(rule, v) : null
    const list = !!rule && hasDropdown(rule), xl = why === null ? fromExcel(cell) : null
    // A HYPERLINK cell: styled as a link, with a small ↗ to open it. The
    // markup carries NO address — the click reads it back (`cvLinkAt`).
    const linked = (cell?.f !== undefined || cell?.link !== undefined) && this.cvLinkAt(row, col) !== null
    const source = this.showFormulas && cell?.f ? cell.f : null // ctrl+` shows the formula, whatever it draws
    const all = canvasShown(cell, v), fit = inRoom(this.table, v, { type: 'number', format: cell?.format }, oneLine(all), px - (list ? CHIP : 0) - (cf?.icon ? 14 : 0) - edgeRoom(cell?.border), faceCss(cf?.bold === true ? { ...cell, bold: true } : cell), !list && free && !cf?.icon)
    const face = source !== null ? esc(source) : this.cellFace(isCheckCell(cell) ? checkState(v) : null,
      cell?.f !== undefined, rule, v, esc(cell?.wrap && fit.whole === undefined ? all.replace(/\r\n?/g, '\n') : cfIconOnly(cf) && !isErr(v) ? '' : fit.text))
    return {
      cls: `${linked ? ' dg-link' : ''}${cell?.note ? ' dg-noted' : ''}${isErr(v) ? ' dg-err' : ''}` +
        `${why !== null ? ` ${INVALID_CLASS}` : ''}${list ? ' dv-list' : ''}${xl?.cls ?? ''}`,
      title: wholeAttr(esc, source === null ? fit.whole : undefined, why !== null ? why : xl ? xl.why : undefined),
      css: (fc ? `;color:${fc}` : '') + (source === null ? fit.css ?? '' : ''),
      html: `${dataBarHtml(cf)}${cfIconSlot(cf)}<span class="dg-v">${face}</span>${list ? DROPDOWN_HTML : ''}` +
        (linked ? `<span class="dg-linkgo" role="link" title="${esc(t('Open link (or Ctrl+click the cell)'))}">↗</span>` : ''),
    }
  }

  /**
   * Every merge that reaches into the painted window, as ONE absolutely placed
   * cell over the rectangle it spans, showing the ANCHOR's value and format.
   *
   * By the merge's RECTANGLE, not its anchor: the window is virtualised both
   * ways, so a title merged across A1:H1 scrolled until A is off screen must
   * still paint over the columns that are on it. The cells underneath are
   * blank placeholders (`dg-merged`) that only hold the row's layout.
   */
  private mergeOverlays(
    s: CanvasSheet, ms: readonly Merge[],
    rs: RowSizes,
    lefts: number[], ext: { rows: number; cols: number },
    win: { r0: number; r1: number; c0: number; c1: number },
    dvRules: ReturnType<typeof canvasRules>, sparks: Array<{ spec: SparkSpec; w: number; h: number }>, fr = 0, looks: CellStyles | null = null,
  ): { band: string; body: string } {
    let out = '', held = ''
    for (const m of ms) {
      if (m.r1 < win.r0 || m.r0 >= win.r1 || m.c1 < win.c0 || m.c0 >= win.c1) continue
      if (m.r0 >= ext.rows || m.c0 >= ext.cols) continue
      const rB = Math.min(m.r1, ext.rows - 1)
      const cR = Math.min(m.c1, ext.cols - 1)
      const g = this.onScreen({ top: m.r0, left: m.c0, bottom: rB, right: cR }, rs, lefts, ext, true)
      const { left, width, height } = g, top = m.r0 < fr ? rs.top(m.r0) : g.top // (the band is where the window is already)
      const key = canvasKey(m.r0, m.c0)
      const cell = s.cells[key]
      const v = this.cvValueAt(m.r0, m.c0)
      const inSel = this.sel.ranges().some((rg) => contains(rg, m.r0, m.c0))
      const isCursor = this.sel.cursor.row === m.r0 && this.sel.cursor.col === m.c0
      const fk = `${m.r0}:${m.c0}`
      const hit = this.findHits.has(fk) ? (this.findCur === fk ? ' dg-find dg-find-cur' : ' dg-find') : ''
      let st = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;text-align:${canvasAlign(cell, v)}`
      st += cell?.wrap ? `${lineCss(cell, height, ROW_H)};white-space:pre-wrap` : lineCss(cell, height, ROW_H) || `;line-height:${height - 1}px`
      if (width <= 0 || height <= 0) continue // every row or column of it is collapsed
      const list = filterOf(s)
      if (list && m.r0 <= list.r0 && m.r1 >= list.r0 && m.c0 <= list.c1 && m.c1 >= list.c0) st += ';padding-right:24px'
      const cf = looks?.at(m.r0, m.c0) ?? null
      const face = this.cvFace(cell, v, m.r0, m.c0, dvRules, width - (st.includes('padding-right:24px') ? 16 : 0), !st.includes('padding-right:24px'), cf)
      st += appearanceCss(cell) + condCellCss(cf) + face.css
      const spark = v === null && !this.showFormulas ? this.cellSparks?.get(cellKey(m.r0, m.c0)) : undefined
      if (spark) sparks.push({ spec: spark, w: width, h: height })
      const chg = this.changeMarks?.get(s.id)?.has(key) ? ' dg-changed' : ''
      const html = `<div class="dg-cell dg-merge${g.left !== lefts[m.c0] ? ' dg-held' : ''}${face.cls}` +
        `${inSel ? ' dg-sel' : ''}${isCursor ? ' dg-cursor' : ''}${hit}${chg}"${face.title} ` +
        `role="gridcell" aria-rowindex="${ariaRowIndex(m.r0)}" aria-colindex="${ariaColIndex(m.c0)}" ` +
        `aria-rowspan="${m.r1 - m.r0 + 1}" aria-colspan="${m.c1 - m.c0 + 1}" aria-selected="${inSel}" ` +
        `tabindex="${isCursor ? 0 : -1}" data-row="${m.r0}" data-ci="${m.c0}" data-key="${key}" ` +
        `data-merge="${m.r0},${m.c0},${m.r1},${m.c1}"${spark ? ' data-spark=""' : ''} style="${st}">${face.html}</div>`
      if (m.r0 < fr) held += html; else out += html
    }
    return { band: held, body: out }
  }

  /**
   * Excel's selection rule over merges: a selection that touches part of a
   * merge takes all of it, and the active cell is never a covered cell — it is
   * the merge's anchor. Applied at every paint, so a click, a drag, a
   * shift+arrow, Find and the Name box all obey it without each knowing.
   */
  private snapToMerges(ms: readonly Merge[]): void {
    if (!ms.length) return
    const a = this.sel.active
    const b = normalize(a)
    const e = expandBox(ms, b)
    if (e.top !== b.top || e.left !== b.left || e.bottom !== b.bottom || e.right !== b.right) {
      const up = a.anchor.row <= a.head.row
      const lt = a.anchor.col <= a.head.col
      this.sel.active = {
        anchor: { row: up ? e.top : e.bottom, col: lt ? e.left : e.right },
        head: { row: up ? e.bottom : e.top, col: lt ? e.right : e.left },
      }
    }
    const m = mergeAt(ms, this.sel.cursor.row, this.sel.cursor.col)
    if (m) this.sel.cursor = { row: m.r0, col: m.c0 }
  }

  /**
   * Before a key moves the cursor OUT of a merge, stand on the merge's far
   * edge in the direction of travel — so → from a merge over B2:D3 lands on
   * E2, not on C2 (which would snap straight back to B2), and Enter or Tab on
   * a selected merge leaves it instead of cycling inside it.
   */
  private leaveMerge(dr: number, dc: number): void {
    const s = this.canvas
    if (!s) return
    const ms = this.cvMerges(s)
    const m = ms.length ? mergeAt(ms, this.sel.cursor.row, this.sel.cursor.col) : null
    if (!m) return
    const b = normalize(this.sel.active)
    // only when the selection IS the merge — inside a bigger range, Tab and
    // Enter cycle that range, as they do anywhere else
    if (b.top !== m.r0 || b.left !== m.c0 || b.bottom !== m.r1 || b.right !== m.c1) return
    const p = { row: dr > 0 ? m.r1 : m.r0, col: dc > 0 ? m.c1 : m.c0 }
    this.sel.active = { anchor: { ...p }, head: { ...p } }
    this.sel.cursor = p
  }

  /**
   * Tab or Enter INSIDE a selected range that holds merges. The range cycles
   * (select.ts `cycle`) one cell at a time, and a step onto a covered cell
   * would be snapped straight back to its anchor at the next paint — so the
   * cursor never left the merge and never wrapped. Excel walks a merge as ONE
   * stop: keep stepping past covered cells to the next cell that is not one.
   * Answers whether it moved the cursor (only for a range with merges in it).
   */
  private cycleOverMerges(across: boolean, back: boolean): boolean {
    const s = this.canvas
    if (!s || !this.sel.isRange()) return false
    const ms = this.cvMerges(s)
    const b = normalize(this.sel.active)
    if (!ms.length || !touchesMerge(ms, b)) return false
    const cells = (b.bottom - b.top + 1) * (b.right - b.left + 1)
    for (let k = 0; k < cells; k++) {
      if (across) this.sel.tab(back)
      else this.sel.enter(back)
      if (!isHiddenByMerge(ms, this.sel.cursor.row, this.sel.cursor.col)) break
    }
    return true
  }

  /**
   * Shift+arrow over merges. A step that the snap would undo — shrinking a
   * selection back INTO a merge it must keep whole — steps again, until the
   * selection really changes or the sheet ends. Answers whether it handled
   * the key (only when the sheet has merges at all).
   */
  private extendPastMerge(dr: number, dc: number): boolean {
    const s = this.canvas
    if (!s) return false
    const ms = this.cvMerges(s)
    if (!ms.length) return false
    const was = normalize(this.sel.active)
    const anchor = { ...this.sel.active.anchor }
    const head = { ...this.sel.active.head }
    const cursor = { ...this.sel.cursor }
    const limit = Math.max(this.sel.rows, this.sel.cols)
    for (let k = 1; k <= limit; k++) {
      const r = head.row + dr * k
      const c = head.col + dc * k
      if (r < 0 || c < 0 || r >= this.sel.rows || c >= this.sel.cols) break
      this.sel.active = { anchor: { ...anchor }, head: { row: r, col: c } }
      this.sel.cursor = { ...cursor }
      this.snapToMerges(ms)
      const now = normalize(this.sel.active)
      if (now.top !== was.top || now.left !== was.left || now.bottom !== was.bottom || now.right !== was.right) return true
    }
    this.sel.active = { anchor, head }
    this.sel.cursor = cursor
    return true
  }

  /** The merges on this sheet, as A1 ranges — the scripting surface's view. */
  merges(): string[] {
    const s = this.canvas
    return s ? this.cvMerges(s).map((m) => `${canvasKey(m.r0, m.c0)}:${canvasKey(m.r1, m.c1)}`) : []
  }

  /** Select an A1 cell or range on this spreadsheet (`B2`, `B2:D3`). False when it is not one. */
  selectRef(ref: string): boolean {
    if (!this.canvas) return false
    const txt = ref.trim()
    const i = txt.indexOf(':')
    const a = parseRef(i < 0 ? txt : txt.slice(0, i))
    const b = i < 0 ? a : parseRef(txt.slice(i + 1))
    if (!a || !b) return false
    this.sel.resize(Math.max(this.sel.rows, a.row + 1, b.row + 1), Math.max(this.sel.cols, a.col + 1, b.col + 1))
    this.sel.moveTo(a.row, a.col)
    this.sel.extendTo(b.row, b.col)
    // NO paint here: a paint sizes the selection to the ruled extent and would
    // clip a range past it before the caller (a merge) has acted on it.
    return true
  }

  /** Is anything in the selection merged? What the panel's Unmerge asks. */
  selectionTouchesMerge(): boolean {
    const s = this.canvas
    if (!s) return false
    const ms = this.cvMerges(s)
    return this.sel.ranges().some((r) => touchesMerge(ms, normalize(r)))
  }

  /**
   * Merge & Centre, Merge Across, Merge Cells over the selection. One commit,
   * so one ⌘Z puts back the merge AND every value it discarded. When values
   * would be discarded the reader is asked first, in Excel's words; answering
   * no changes nothing. Answers whether anything was merged.
   */
  mergeSelection(mode: MergeMode, confirmLoss: (msg: string) => boolean = (m) => window.confirm(m)): boolean {
    const s = this.canvas
    if (!s || this.store.readOnly) return false
    // ⌘-clicked ranges: Excel refuses, and merging their BOUNDING BOX would
    // swallow every cell between them that nobody selected.
    if (this.sel.extra.length) {
      this.onNotice?.([t('This action won’t work on multiple selections.')])
      return false
    }
    if (this.overTable(this.sel.bounds())) {
      this.onNotice?.([t('Cells in a table can’t be merged.')])
      return false
    }
    const plan = planMerge(s, this.sel.bounds(), mode)
    if (!plan) return false
    if (plan.discards > 0 && !confirmLoss(t('Merging cells only keeps the upper-left value and discards other values.'))) return false
    this.store.commit(plan.patches)
    const m = plan.made[0]
    this.sel.moveTo(m.r0, m.c0)
    if (plan.made.length > 1) {
      const last = plan.made[plan.made.length - 1]
      this.sel.extendTo(last.r1, last.c1)
      this.sel.cursor = { row: m.r0, col: m.c0 }
    }
    this.paint()
    this.announce()
    return true
  }

  /**
   * Unmerge every merge the selection touches — each RANGE of it, never the
   * box around ⌘-clicked ranges, which would unmerge cells nobody selected.
   * One commit.
   */
  unmergeSelection(): boolean {
    const s = this.canvas
    if (!s || this.store.readOnly) return false
    const p = planUnmerge(s, this.sel.ranges().map((r) => normalize(r)))
    if (!p) return false
    this.store.commit(p)
    this.paint()
    this.announce()
    return true
  }

  /** `cells` without the ones a merge covers: a value written there is kept,
   *  read as empty and shown by nobody until the cells are unmerged. */
  private uncovered(cells: Record<string, CanvasCell | null>): Record<string, CanvasCell | null> {
    const ms = this.canvas ? this.cvMerges(this.canvas) : []
    if (!ms.length) return cells
    return Object.fromEntries(Object.entries(cells).filter(([k]) => {
      const p = parseRef(k)
      return !p || !isHiddenByMerge(ms, p.row, p.col)
    }))
  }

  /** The keys a checkbox gesture may write: cells on screen, so neither under a
   *  merge nor under a placed table, whose Yes/No columns are its own. */
  private checkable(at: Array<{ row: number; col: number }>): string[] {
    const ms = this.canvas ? this.cvMerges(this.canvas) : []
    return at.filter((p) => !this.placedAt(p.row, p.col) && !isHiddenByMerge(ms, p.row, p.col)).map((p) => canvasKey(p.row, p.col))
  }

  /** Excel refuses to fill or paste across merges it would have to split. */
  private refuseOverMerge(b: Box, partialOnly: boolean): boolean {
    const s = this.canvas
    if (!s) return false
    const ms = this.cvMerges(s)
    if (!ms.length) return false
    if (partialOnly ? !cutsMerge(ms, b) : !touchesMerge(ms, b)) return false
    this.onNotice?.([partialOnly
      ? t('We can’t do that to a merged cell.')
      : t('To do this, all the merged cells need to be the same size.')])
    return true
  }

  /**
   * One cell of a table placed on this grid (placedgrid.ts).
   *
   * Header: the column's name and its type chip. Data rows: the value under
   * the COLUMN's format and alignment, as the dataset grid draws it, banded by
   * stored row. Totals: the aggregate. The markup carries no document text at
   * all — `ptText` holds it and `paintPlaced` writes it with textContent.
   */
  private placedCellHtml(
    ph: PlacedHit, v: unknown, key: string, c: number, w: number, hst: string,
    inSel: boolean, isCursor: boolean, hit: string, ptText: Array<{ v: string; chip?: string }>, cf: CellStyle | null = null,
  ): string {
    const col = ph.col
    const part = ph.part === 'header' ? ' dg-pt-h' : ph.part === 'totals' ? ' dg-pt-t' : banded(ph.ri) ? ' dg-pt-r dg-pt-band' : ' dg-pt-r'
    const align = ph.part === 'header' || !col ? 'left' : alignFor(col.type)
    const shown = v === null || v === undefined ? ''
      : isErr(v) ? String(v)
        : ph.part === 'header' || !col ? String(v)
          : formatValue(v, ph.part === 'totals' ? averaged(col, ph.judged.table.totals?.[col.id]) : col)
    const fit: ReturnType<typeof inRoom> = ph.part === 'header' || !col || isErr(v) ? { text: shown } : inRoom(this.table, v, col, shown, w - (cf?.icon ? 14 : 0), ph.part === 'totals' || cf?.bold === true)
    const idx = ptText.length
    ptText.push(ph.part === 'header' && col ? { v: oneLine(shown), chip: t('Type: {type}. Click to change it.', { type: t(typeLabel({ type: col.type })) }) } : { v: cfIconOnly(cf) && !isErr(v) ? '' : oneLine(fit.text) })
    const why = ph.part === 'row' && col && !col.formula ? mistypedWhy(col, v) : null
    const text = ph.part === 'row' && col ? uncountedWhy(col, v) : null
    const lone = ph.part === 'row' && col?.formula !== undefined && overOwnsValue(ph.judged.table.cells?.[`${col.id}:${ridForDataRow(ph.judged.table, ph.ri)}`])
    return `<div class="dg-cell dg-pt${lone ? ' dg-lone' : ''}${ph.part === 'row' && col && ph.judged.table.cells?.[`${col.id}:${ridForDataRow(ph.judged.table, ph.ri)}`]?.note ? ' dg-noted' : ''}${text !== null ? ' dg-astext' : ''}${part}${isErr(v) ? ' dg-err' : ''}${why !== null ? ` ${INVALID_CLASS}` : ''}` +
      `${inSel ? ' dg-sel' : ''}${isCursor ? ' dg-cursor' : ''}${hit}" ` +
      `role="${ph.part === 'header' ? 'columnheader' : 'gridcell'}" aria-colindex="${ariaColIndex(c)}" aria-selected="${inSel}" ` +
      `tabindex="${isCursor ? 0 : -1}" data-ci="${c}" data-key="${key}" data-pt="${idx}" ` +
      `style="width:${w}px;text-align:${align}${hst}${condCellCss(cf)}${fit.css ?? ''}"${wholeAttr(esc, fit.whole, text ?? (lone ? loneText() : undefined))}>${dataBarHtml(cf)}${cfIconSlot(cf)}<span class="dg-v"></span></div>`
  }

  /**
   * The placed tables' text, outline and name tab, laid over the painted rows.
   *
   * ONE frame per table in the window, not one per row, so a 100k-row table
   * costs the same as a three-row one. Built with createElement/textContent:
   * a table's name is the document's, and it is never markup.
   */
  private paintPlaced(
    rs: RowSizes,
    lefts: number[], ext: { rows: number; cols: number },
    win: { r0: number; r1: number; c0: number; c1: number },
    ptText: Array<{ v: string; chip?: string }>,
  ): void {
    this.table.querySelectorAll<HTMLElement>('[data-pt]').forEach((el) => {
      const t0 = ptText[Number(el.dataset.pt)]
      if (!t0) return
      const v = el.querySelector<HTMLElement>('.dg-v')
      if (v) v.textContent = t0.v
      if (t0.chip !== undefined) {
        const chip = document.createElement('span')
        chip.className = 'dg-pt-chip'
        chip.textContent = '▾'
        chip.title = t0.chip
        el.appendChild(chip)
      }
    })
    for (const j of this.placed) {
      const { rect } = j
      if (rect.r1 < win.r0 || rect.r0 >= win.r1 || rect.c1 < win.c0 || rect.c0 >= win.c1) continue
      if (rect.c0 >= ext.cols || rect.r0 >= ext.rows) continue
      const cR = Math.min(rect.c1, ext.cols - 1)
      const rB = Math.min(rect.r1, ext.rows - 1)
      const g = this.onScreen({ top: rect.r0, left: rect.c0, bottom: rB, right: cR }, rs, lefts, ext, true)
      const { left, top } = g
      const frame = document.createElement('div')
      frame.className = 'dg-pt-frame'
      frame.dataset.table = j.table.id
      frame.style.left = `${left}px`
      frame.style.top = `${top}px`
      frame.style.width = `${g.width}px`
      frame.style.height = `${g.height}px`
      if (g.held) frame.classList.add('dg-held')
      const tab = document.createElement('button')
      tab.type = 'button'
      tab.className = 'dg-pt-name'
      if (rect.r0 === 0) tab.classList.add('dg-pt-name-in')
      tab.textContent = j.table.name
      tab.title = `${j.table.name}: ${t('Select this table')}`
      tab.dataset.table = j.table.id
      frame.appendChild(tab)
      this.table.appendChild(frame)
    }
  }

  /** Letters, and a grip between each pair. No type, no filter, no sort: a
   *  spreadsheet's columns are not typed and cannot be — see the header note. */
  private canvasHeader(
    c0: number, c1: number, lefts: number[], padLeft: number, fc = 0,
  ): string {
    const pad = padLeft > 0 ? `<div class="dg-cell dg-pad" style="width:${padLeft}px"></div>` : ''
    let out = `<div class="dg-cell dg-corner" role="columnheader" aria-colindex="1" tabindex="-1" data-all="1" title="${esc(t('Select every cell in the sheet'))}"></div>${fc ? '' : pad}`
    for (let c = fc ? 0 : c0; c < c1; c++) {
      if (c === fc && fc) { out += pad; c = c0 }
      if (c >= c1) break
      if (lefts[c + 1] === lefts[c]) continue // a collapsed column
      const pin = c < fc ? { cls: ` dg-frozen${c === fc - 1 ? ' dg-freeze-edge' : ''}`, st: `;position:sticky;left:${lefts[c]}px` } : NO_PIN
      const on = this.colLit(c) ? ' dg-h-on' : ''
      // NO `aria-sort`: a spreadsheet's columns are not sortable, and `none`
      // would say they are but are not sorted, which is a different claim.
      out += `<div class="dg-cell dg-h dg-ch${on}${pin.cls}" role="columnheader" aria-colindex="${ariaColIndex(c)}" tabindex="-1" data-ci="${c}" style="width:${lefts[c + 1] - lefts[c]}px${pin.st}">` +
        `<span class="dg-letter" title="${esc(t('Select column'))}">${colToLetters(c)}</span>` +
        `<span class="dg-grip" data-cgrip="${c}" title="${esc(t('Drag to resize the column'))}"></span>` +
        `</div>`
    }
    return out
  }

  private canvasOutline(
    rs: RowSizes,
    lefts: number[], ext: { rows: number; cols: number },
  ): string {
    // (⌘: each block by itself, and nothing to fill down from)
    const blocks = this.sel.ranges()
    return (blocks.length > 1 ? blocks.map(normalize) : [this.sel.bounds()]).map((b) => this.outlineOf(b, blocks.length === 1, rs, lefts, ext)).join('')
  }
  private outlineOf(b: Box, handle: boolean, rs: RowSizes, lefts: number[], ext: { rows: number; cols: number }): string {
    if (b.left >= ext.cols || b.top >= ext.rows) return ''
    const right = Math.min(b.right, ext.cols - 1)
    const bottom = Math.min(b.bottom, ext.rows - 1)
    const { left, width, top, height } = this.onScreen({ top: b.top, left: b.left, bottom, right }, rs, lefts, ext)
    if (width <= 0 || height <= 0) return '' // scrolled under the panes that stay
    return `<div class="dg-outline" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px">` +
      (handle ? `<span class="dg-handle" title="${esc(t('Drag to fill the selection down or across'))}"></span>` : '') + '</div>'
  }

  private wireCanvas(s: CanvasSheet, rs: { height: (i: number) => number }): void {
    this.wireDropdowns()
    // A placed table's name tab selects the whole table; its type chips
    // retype the column through the app's one retype menu (main.ts).
    this.table.querySelectorAll<HTMLElement>('.dg-pt-name').forEach((el) => {
      el.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        const j = this.placed.find((x) => x.table.id === el.dataset.table)
        if (!j) return
        this.sel.moveTo(j.rect.r0, j.rect.c0)
        this.sel.extendTo(j.rect.r1, j.rect.c1)
        this.paint(); this.announce(); this.focusGrid()
      }
      el.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation()
        if (el.dataset.table) this.onPlacedMenu?.(el.dataset.table)
      }
    })
    this.table.querySelectorAll<HTMLElement>('.dg-pt-chip').forEach((el) => {
      el.onmousedown = (e) => {
        if (e.button !== 0 || this.store.readOnly) return
        e.preventDefault(); e.stopPropagation()
        const cellEl = el.closest<HTMLElement>('.dg-cell')
        const row = Number(cellEl?.parentElement?.dataset.row)
        const ph = placedHit(this.placed, row, Number(cellEl?.dataset.ci))
        if (!ph?.col) return
        const r = el.getBoundingClientRect()
        this.onRetype?.(ph.judged.table, ph.col, r.left, r.bottom)
      }
    })
    const handle = this.table.querySelector<HTMLElement>('.dg-handle')
    if (handle) {
      handle.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        const start = this.sel.bounds()
        const move = (m: MouseEvent) => {
          const el = (m.target as HTMLElement)?.closest?.('.dg-row[data-row]') as HTMLElement | null
          if (!el) return
          const r2 = Number(el.dataset.row)
          if (Number.isFinite(r2) && r2 >= start.top) {
            this.sel.moveTo(start.top, start.left)
            this.sel.extendTo(r2, start.right)
            this.paint()
          }
        }
        const up = (u: MouseEvent) => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          // The block that was selected when the drag began IS the seed — so
          // two cells holding 1 and 2 continue 3, 4, 5. ⌘D is the other
          // gesture and copies one row; they must not share a call.
          this.fillHandleTo(start, u.ctrlKey || u.altKey)
          this.announce()
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
      handle.ondblclick = (e) => { e.preventDefault(); e.stopPropagation(); this.fillHandleDouble() }
    }
    // The whole letter cell selects the column, shift extends, ⌘ adds — the
    // same gesture as a dataset header (see `wire`).
    this.head.querySelectorAll<HTMLElement>('.dg-h[data-ci]').forEach((el) => {
      const ci = Number(el.dataset.ci)
      el.onmousedown = (e) => {
        if (e.button !== 0) return
        if ((e.target as HTMLElement).dataset.cgrip !== undefined) return
        this.headerSelect(ci, e)
        this.dragHeads(ci, '[data-ci]', this.head, (x) => Number(x.dataset.ci), (i) => this.sel.extendCol(i))
      }
      el.oncontextmenu = (e) => {
        e.preventDefault()
        const b = this.sel.bounds()
        if (!(ci >= b.left && ci <= b.right && b.top === 0)) {
          this.sel.selectCol(ci); this.paint(); this.announce()
        }
        this.onCanvasMenu?.('col', e.clientX, e.clientY)
      }
    })
    const corner = this.head.querySelector<HTMLElement>('.dg-corner')
    if (corner) corner.onclick = () => { this.sel.selectAll(); this.paint(); this.announce() }
    this.table.querySelectorAll<HTMLElement>('[data-rowhead]').forEach((el) => {
      const row = Number(el.dataset.rowhead)
      el.onmousedown = (e) => {
        // a right button must not collapse a selection the menu is about to
        // describe — the dataset gutter's rule (see `wire`)
        if (e.button !== 0) return
        if ((e.target as HTMLElement).dataset.rgrip !== undefined) return
        this.rowSelect(row, e)
      }
      el.oncontextmenu = (e) => {
        e.preventDefault()
        const b = this.sel.bounds()
        if (!(row >= b.top && row <= b.bottom && b.left === 0)) {
          this.sel.selectRow(row); this.paint(); this.announce()
        }
        this.onCanvasMenu?.('row', e.clientX, e.clientY)
      }
    })
    // COLUMN WIDTH and ROW HEIGHT: live on the DOM through the drag, one commit
    // on release. A commit per mousemove is one undo entry per pixel — the same
    // rule the dataset path's grip follows, and the reason both need a real
    // mouse to QA rather than a synthetic drag.
    this.head.querySelectorAll<HTMLElement>('[data-cgrip]').forEach((el) => {
      const c = Number(el.dataset.cgrip)
      el.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        const startX = e.clientX
        const startW = this.canvasColW(s, c)
        const cell = el.parentElement as HTMLElement
        const at = (m: MouseEvent) => Math.max(MIN_COL_W, Math.round(startW + m.clientX - startX))
        const move = (m: MouseEvent) => {
          const w = at(m)
          cell.style.width = `${w}px`
          this.table.querySelectorAll<HTMLElement>(`.dg-cell[data-ci="${c}"]:not(.dg-merge)`)
            .forEach((x) => { x.style.width = `${w}px` })
        }
        const up = (m: MouseEvent) => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          const w = at(m)
          if (w !== startW) this.setCanvasSize('col', c, w)
          else this.paint()
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
    })
    this.table.querySelectorAll<HTMLElement>('[data-rgrip]').forEach((el) => {
      const i = Number(el.dataset.rgrip)
      el.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        // the second press gives a height that was set by hand back: the row is as high as its text again, as in Excel (each press
        // draws the rows anew, so no `dblclick` comes)
        if (e.detail === 2) { if (s.rows?.[String(i + 1)] !== undefined) this.setCanvasSize('row', i, null); return }
        const startY = e.clientY
        const startH = rs.height(i)
        const row = el.closest<HTMLElement>('.dg-row')
        const at = (m: MouseEvent) => Math.max(MIN_ROW_H, Math.round(startH + m.clientY - startY))
        const move = (m: MouseEvent) => {
          const h = at(m)
          if (!row) return
          row.style.height = `${h}px`
          row.querySelectorAll<HTMLElement>('.dg-cell')
            .forEach((x) => { x.style.height = `${h}px`; x.style.lineHeight = `${h - 1}px` })
        }
        const up = (m: MouseEvent) => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          const h = at(m)
          if (h !== startH) this.setCanvasSize('row', i, h)
          else this.paint()
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
    })
    // A merge's cell is placed on the table, not in a row, so it carries its
    // own row; every other cell takes its row from the row it sits in.
    this.table.querySelectorAll<HTMLElement>('.dg-row[data-row] .dg-cell[data-key], .dg-merge[data-key]').forEach((el) => {
      const row = Number(el.dataset.row ?? el.parentElement!.dataset.row)
      const ci = Number(el.dataset.ci)
      el.onmousedown = (e) => {
        if (e.button !== 0) return
        if (el.isContentEditable) return // (a press in an open editor puts the caret there)
        e.preventDefault?.()   // keep focusGrid's focus — see the dataset cell's mousedown
        // HYPERLINK: the ↗, or Ctrl/Cmd + click on the cell, opens it (Excel's
        // own "Ctrl+click to follow"); a plain click still just selects.
        const onGo = !!(e.target as HTMLElement | null)?.closest?.('.dg-linkgo')
        if ((onGo || e.ctrlKey || e.metaKey) && openLink(this.cvLinkAt(row, ci))) return
        if (e.shiftKey) this.sel.extendTo(row, ci)
        else this.sel.moveTo(row, ci)
        this.paint(); this.announce(); this.focusGrid()
        // THE SECOND PRESS OPENS THE EDITOR. The first one has just drawn every cell anew, so the browser sees two presses on
        // two elements and sends no `dblclick`: a double-click opened nothing, in either grid.
        if (e.detail === 2 && !e.shiftKey) { this.editActive(); return }
        const move = (m: MouseEvent) => {
          const x = (m.target as HTMLElement)?.closest?.('.dg-cell[data-ci]') as HTMLElement | null
          const rowAt = x?.dataset.row ?? x?.parentElement?.dataset.row
          if (!x || !rowAt) return
          const r2 = Number(rowAt)
          const c2 = Number(x.dataset.ci)
          if (Number.isFinite(r2) && Number.isFinite(c2)) {
            this.sel.extendTo(r2, c2); this.paint(); this.announce()
          }
        }
        const up = () => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
      // NOT `onContextMenu`: that menu is about a DATASET (it reads
      // `grid.sheet`, which throws on this kind). A grid has its own,
      // gridmenu.ts `openCanvasMenu`, built on gridshift's row/column ops.
      el.oncontextmenu = (e) => {
        e.preventDefault()
        if (!this.sel.ranges().some((rg) => contains(rg, row, ci))) {
          this.sel.moveTo(row, ci); this.paint(); this.announce()
        }
        this.onCanvasMenu?.('cell', e.clientX, e.clientY)
      }
    })
  }

  /** A stored column width or row height. `cols` is keyed by LETTER, `rows` by
   *  the 1-based number — the same spelling as an A1 address, so a reader of the
   *  JSON can see which column `"C": 180` is about. */
  private setCanvasSize(axis: 'col' | 'row', i: number, px: number | null): void {
    const s = this.canvas
    if (!s || this.store.readOnly) return
    const key = axis === 'col' ? colToLetters(i) : String(i + 1)
    this.store.commit(axis === 'col'
      ? { op: 'setCanvasSizes', sheet: s.id, cols: { [key]: px } }
      : { op: 'setCanvasSizes', sheet: s.id, rows: { [key]: px } })
  }

  /** What is selected, a column picked by its letter as the whole column and a row by its number as the whole row: the grid is only
   *  as long as it has been scrolled. */
  wholeRanges(): Array<{ top: number; bottom: number; left: number; right: number }> {
    return this.sel.ranges().map(normalize).map((b) => {
      const col = b.top === 0 && (this.sel.wholeCols || b.bottom >= this.sel.rows - 1), row = b.left === 0 && b.right >= this.sel.cols - 1
      return { ...b, ...(col ? { bottom: CANVAS_MAX_ROWS - 1 } : {}), ...(row ? { right: CANVAS_MAX_COLS - 1 } : {}) }
    })
  }
  /** how far down the spreadsheet on screen is filled */
  usedRows(): number { return this.cvUsed.rows }
  /** Is (row, col) inside a table placed on the grid on screen? */
  placedAt(row: number, col: number): boolean {
    return this.placed.length > 0 && placedHit(this.placed, row, col) !== null
  }

  /** What a canvas cell SHOWS — inside a placed table, the table's value. */
  shownAt(row: number, col: number): unknown {
    return this.cvValueAt(row, col)
  }

  /**
   * Canvas patches built outside the grid (Paste Special, Text to Columns, the
   * Cell panel, ⌘B), routed past the tables placed on it exactly as
   * `writeCanvas` routes its own — see placedgrid.ts `routeCanvasPatches`.
   */
  routeCanvasPatches(patches: Patch | readonly Patch[], how: 'content' | 'look' = 'content'): Patch[] {
    const list = Array.isArray(patches) ? patches as readonly Patch[] : [patches as Patch]
    const s = this.canvas
    if (!s) return [...list]
    const seen = how === 'look' ? this.onlyShown(s, list) : [...list]
    return this.placed.length ? routeCanvasPatches(this.placed, s.id, seen, how, coerceForColumn).patches : seen
  }

  /** …without the cells of rows that a filter hides: colouring a selection leaves those as they are */
  private onlyShown(s: CanvasSheet, list: readonly Patch[]): Patch[] {
    const hid = filteredOut(s)
    if (!hid.length) return [...list]
    return list.flatMap((p): Patch[] => {
      if (p.op !== 'setCanvasCells' || p.sheet !== s.id) return [p]
      const cells = Object.fromEntries(Object.entries(p.cells).filter(([k]) => { const at = canvasPos(k); return !at || !runAt(hid, at.row) }))
      return Object.keys(cells).length ? [{ ...p, cells }] : []
    })
  }

  /** What typing `text` in a cell stores. A formula that adds up times is shown in hours,
   *  as in Excel: its answer is a part of a day, and 0.35 says 8:24 to nobody. */
  /** in which order this person writes days in numbers here, once they have said it (typeddays.ts) */
  dayOrder: () => DayOrder | null = () => null
  /** a day that may be two was kept as text; `to` makes it the day that was meant, if it is still there */
  onTwoDays?: (text: string, to: (order: DayOrder) => void) => void
  /** what a column makes of a text that was typed */
  private typedFor = (text: string, type: ColumnType): unknown => coerceForColumn(type === 'date' ? typedDay(text, this.dayOrder()) : text, type)
  private asDay(text: string, col: Pick<Column, 'type'> | null | undefined): string { return col?.type === 'date' ? typedDay(text, this.dayOrder()) : text }
  /** What is TYPED in a cell of a spreadsheet, where it means more than the same text pasted: a day (typeddays.ts), and hours past one day. */
  private keyedCell(had: CanvasCell | undefined, text: string, here = true): CanvasCell | null {
    const plain = !had?.format
    if (plain) {
      const n = readHours(text)
      if (n !== null && n >= 1) return { ...coerceInput(had, text), v: n, format: /:\d+:/.test(text) ? '[h]:mm:ss' : '[h]:mm' } as CanvasCell
    }
    return this.typedCell(had, typedAsDay(had) ? typedDay(text, this.dayOrder()) : text, here)
  }
  private askCells(text: string, keys: readonly string[]): void {
    const id = this.sheetId, cv = this.canvas
    if (!this.onTwoDays || this.dayOrder() || !slashDay(text)) return
    const names = keys.filter((k) => cv?.cells[k]?.v === text && !isTextFormat(cv.cells[k].format)).map((k) => this.nameCell(id, k))
    if (names.length) this.onTwoDays(text, (order) => {
      const s = this.store.doc.sheets.find((x): x is CanvasSheet => x.id === id && x.kind === 'canvas'), at = this.cellsNamed(id), iso = typedDay(text, order), cells: Record<string, CanvasCell | null> = {}
      for (const n of names) { const k = at(n); if (s && k && s.cells[k]?.v === text) cells[k] = coerceInput(s.cells[k], iso) }
      if (iso !== text && Object.keys(cells).length) this.store.commit({ op: 'setCanvasCells', sheet: id, cells })
    })
  }
  private askRow(text: string, sheet: string, col: string, rid: number): void {
    const of = (): { s: TableSheet; c: Column } | null => {
      const s = this.store.doc.sheets.find((x): x is TableSheet => x.id === sheet && x.kind === 'table'), c = s?.columns.find((x) => x.id === col), r = s ? dataRow(s, rid) : -1
      return s && c?.type === 'date' && r >= 0 && readCell(s.data[col], r) === text ? { s, c } : null
    }
    if (!this.onTwoDays || this.dayOrder() || !slashDay(text) || !of()) return
    this.onTwoDays(text, (order) => {
      const on = of(), w = on && datasetWrite(on.s, on.c, rid, typedDay(text, order))
      if (w && 'patches' in w && typedDay(text, order) !== text) this.store.commit(w.patches)
    })
  }

  /** (`here`: it is on the sheet that is shown. A formula is read off that one: on another it gets no format of its own) */
  private typedCell(had: CanvasCell | undefined, text: string, here = true): CanvasCell | null {
    let next = canvasCellEdit(had, text)
    // (several lines are shown as such, as in Excel)
    if (typeof next?.v === 'string' && next.v.includes('\n') && !next.wrap) next = { ...next, wrap: true }
    const cv = here ? this.canvas : null
    if (!next?.f || next.format || !cv) return next
    const doc = this.store.doc, read = workbookReader(doc, { id: cv.id, value: (r, c) => this.cellValue(r, c) })
    const on = (name: string | undefined) => read(name === undefined ? cv.id : doc.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase())?.id ?? '')
    const time = formulaGivesTime(next.f, (r) => { const q = on(r.sheet); return { v: q?.rd.value(r.row, r.col), format: q?.rd.cell(r.row, r.col)?.format } }, {
      has: (n) => !!on(n),
      clip: (r, n) => { const u = on(n)?.used; return u && r.from.row < u.rows && r.from.col < u.cols ? { from: r.from, to: { ...r.to, row: Math.min(r.to.row, u.rows - 1), col: Math.min(r.to.col, u.cols - 1) } } : null },
    })
    return time ? { ...next, format: '[h]:mm' } : next
  }

  /** Write cells into a canvas sheet. One patch, one undo step. */
  private writeCanvas(cells: Record<string, CanvasCell | null>, run?: string, typed?: string, also: Patch[] = [], moves?: NoteMoves, how: { soft?: true; moved?: Move } = {}): void {
    const s = this.canvas
    if (!s || this.store.readOnly || (!Object.keys(cells).length && !moves?.size)) return
    // Inside a placed table the write goes to the TABLE, never to the grid
    // cell hidden under it (placedgrid.ts `routeCanvasWrite`). One commit
    // either way, so one ⌘Z undoes a paste that straddles a table's edge.
    const routed = routeCanvasWrite(this.placed, cells, coerceForColumn)
    // A checkbox left blank by this write (Delete, an emptied editor, a blank
    // paste) holds FALSE, so the box drawn and the value formulas read agree.
    for (const k in routed.canvas) routed.canvas[k] = settleCheck(routed.canvas[k])
    // …and right below or beside one it is a new row or column of it, text and growth in one step (growth.ts).
    const grown = this.placed.length ? grow(this.store.doc, s.id, routed.canvas, typed === undefined ? coerceForColumn : this.typedFor, typed, this.growRules()) : null
    const list: Patch[] = [...routed.patches, ...grown?.patches ?? []]
    if (!grown && Object.keys(routed.canvas).length) list.unshift({ op: 'setCanvasCells', sheet: s.id, cells: routed.canvas, ...how })
    // (a rule that goes along with filled cells and with the row that they become is the latter's)
    const down = list.filter((p) => p.op === 'setSheetProps' && p.sheet === s.id)
    list.push(...also, ...(also.length ? down.map((p) => { list.splice(list.indexOf(p), 1); return p }) : []))
    if (moves) this.renote(list, moves)
    if (!list.length) return
    const p: Patch | Patch[] = list.length === 1 ? list[0] : list
    const keys = Object.keys(cells), at = keys.length === 1 && cells[keys[0]] ? canvasPos(keys[0]) : null, lost = at && runAt(filteredOut(s), at.row) ? at : null, said = lost ? null : this.hiddenNote(list)
    const n = this.store.revision
    if (run && !grown) this.store.runEdit(run, p)
    else this.store.commit(p)
    if (said) this.onNotice?.([said])
    if (grown && this.store.revision !== n) this.onGrown?.(grown.parts, s.id, Object.fromEntries(grown.parts.flatMap((p) => p.keys.map((k) => [k, routed.canvas[k]]))))
    // typed while somebody else's filter took the row away
    if (lost) this.sayWhere?.(s.id, lost)
  }

  /** a name for a cell that stays, wherever its row goes (growthui.ts) */
  nameCell = (_sheet: string, key: string): string => key
  /** …and where a cell with such a name is now; null: its row or column is gone */
  cellsNamed = (_sheet: string): ((name: string) => string | null) => (name) => name
  /** What was written below a table is rows of it now (growthui.ts). */
  onGrown?: (parts: GrownPart[], sheet: string, cells: Record<string, CanvasCell | null>) => void
  /** Does this column take that value? */
  takes(c: Column, v: unknown): boolean { return this.refusal(columnRule(c), v) === null }
  private growRules(): GrowRules {
    // (a result where no cell says anything is one of a formula that fills several cells)
    return { may: (c, v) => this.takes(c, v), full: (r, c) => this.cvComputed(r, c) !== undefined }
  }
  /** Patches made outside the grid (Paste Special, Text to Columns), with the rows that they add to a table; `done` after the commit says so. */
  growing(patches: Patch[]): { patches: Patch[]; done: () => void } {
    const s = this.canvas, was: Record<string, CanvasCell | null> = {}, parts: GrownPart[] = []
    if (!s || !this.placed.length) return { patches, done: () => {} }
    const out = patches.flatMap((p): Patch[] => {
      const g = p.op === 'setCanvasCells' && p.sheet === s.id && !parts.length ? grow(this.store.doc, s.id, p.cells, coerceForColumn, undefined, this.growRules()) : null
      if (!g || p.op !== 'setCanvasCells') return [p]
      parts.push(...g.parts)
      for (const x of g.parts) for (const k of x.keys) was[k] = p.cells[k]
      return g.patches
    })
    const n = this.store.revision
    return { patches: out, done: () => { if (parts.length && this.store.revision !== n) this.onGrown?.(parts, s.id, was) } }
  }
  /** What was typed in a cell next to a table, when that place is in the table by now: in the next free cell on the same side, where it
   *  is a row or a column of its own again. A note that was opened there is a note still, and goes along. Where. */
  private besides(row: number, col: number, text: string, near: NextTo): Pos | null {
    const s = this.canvas, doc = this.store.doc, ph = s && placedHit(placedList(doc, s.id), row, col)
    if (!s || !ph) return null
    const right = near.right.includes(ph.judged.table.id), { r1, c1 } = ph.judged.rect, holds = (k: string): boolean => holdsContent(s.cells[k])
    let to: Pos = right ? { row, col: c1 + 1 } : { row: r1 + 1, col }
    while (placedHit(placedList(doc, s.id), to.row, to.col) || holds(canvasKey(to.row, to.col))) { to = right ? { row, col: to.col + 1 } : { row: to.row + 1, col }; if (to.row >= CANVAS_MAX_ROWS || to.col >= CANVAS_MAX_COLS) return null }
    const old = canvasKey(row, col), key = canvasKey(to.row, to.col), next = this.keyedCell(s.cells[holds(old) ? old : key], text)
    if (!next) return null
    if (holds(old)) { this.store.commit({ op: 'setCanvasCells', sheet: s.id, cells: { [old]: null, [key]: next } }); return to }
    const g = grow(doc, s.id, { [key]: next }, this.typedFor, text, this.growRules()), n = this.store.revision
    this.store.commit(g ? g.patches : { op: 'setCanvasCells', sheet: s.id, cells: { [key]: next } })
    if (g && this.store.revision !== n) this.onGrown?.(g.parts, s.id, { [key]: next })
    return to
  }
  /** Tab in the last cell of a table: a new row, and the cursor at its beginning. As in Excel, with a row of totals too. */
  private rowByTab(back: boolean): boolean {
    const s = this.canvas, { row, col } = this.sel.cursor, ph = s && !back && !this.store.readOnly && !this.sel.isRange() && this.placed.length ? placedHit(this.placed, row, col) : null
    if (!s || !ph || ph.part !== 'row' || col !== ph.judged.rect.c1 || ph.ri !== tableRows(ph.judged.table) - 1) return false
    const p = rowAtEnd(this.store.doc, s.id, ph.judged.table.id, this.growRules()), n = this.store.revision
    if (!p) return false
    this.store.commit(p)
    if (this.store.revision === n) return false
    this.sel.moveTo(row + 1, ph.judged.rect.c0)
    this.scrollIntoView(); this.paint(); this.announce()
    return true
  }
  /** The tables that this cell lies right below, or below, and those it lies beside: these can grow over it. */
  private nextTo(row: number, col: number): NextTo {
    const l = (f: (r: Judged['rect']) => boolean): string[] => this.placed.filter((j) => f(j.rect)).map((j) => j.table.id)
    return { below: l((r) => row > r.r1 && col >= r.c0 && col <= r.c1), right: l((r) => col > r.c1 && row >= r.r0 && row <= r.r1) }
  }
  /** The record of a table that the cursor is on: others put rows in above it, and what is typed next is meant for this one. */
  private onRecord: { table: string; rid: number; col: string } | null = null
  private wasFree: { at: string; near: NextTo } = { at: '', near: { below: [], right: [] } }
  private followRecord(): void {
    if (!this.store.fromOthers || !this.canvas) return
    const cur = this.sel.cursor, b = this.barAt, was = b && b.row === cur.row && b.col === cur.col
    this.follow(cur)
    if (was) Object.assign(b, { row: this.sel.cursor.row, col: this.sel.cursor.col })
  }
  private follow(cur: Pos): void {
    // (a free cell below a table, or beside it, where somebody else has just put a row or a column: still the free one next to it)
    if (!this.onRecord && this.wasFree.at === `${this.sheetId} ${canvasKey(cur.row, cur.col)}`) {
      const ph = placedHit(placedList(this.store.doc, this.sheetId), cur.row, cur.col)
      // (one that somebody has put there is another matter: the cursor stays where it is)
      if (ph && this.wasFree.near.below.includes(ph.judged.table.id)) this.sel.moveTo(ph.judged.rect.r1 + 1, cur.col)
      else if (ph && this.wasFree.near.right.includes(ph.judged.table.id)) this.sel.moveTo(cur.row, ph.judged.rect.c1 + 1)
      return
    }
    const at = this.onRecord && !this.sel.isRange() ? this.placedSpot(this.onRecord) : null
    if (at && (at.row !== cur.row || at.col !== cur.col)) this.sel.moveTo(at.row, at.col)
  }

  /** Put the cursor there, in view, with the keyboard. */
  goTo(row: number, col: number): void { this.sel.moveTo(row, col); this.scrollIntoView(); this.paint(); this.focusGrid() }

  /** What this person has just written is in a row that the filter hides (sheetfilterui.ts says where, and has the button). */
  sayWhere?: (sheet: string, at: { row: number; col: number }) => void

  /** Why a placed cell will not take what was typed, in words. */
  private placedRefusalText(why: PlacedRefusal): string {
    switch (why) {
      case 'header': return t('A table’s heading is a name: it cannot be empty, or a formula.')
      case 'totals': return t('This is the table’s totals row. It is computed from the column.')
      case 'computed': return t('This column is calculated by its formula, so its cells are not typed into.')
      case 'formula': return t('A formula in a table belongs to the whole column. Type a value here, or add a formula column.')
      default: return t('This cell is no longer part of the table.')
    }
  }

  /**
   * Edit one cell of a placed table: the grid's editor, the TABLE's write.
   *
   * The same gestures as `editCanvas` (Enter down, Tab right, Escape abandons)
   * — the reader is on a grid and the keys must not change meaning at a
   * table's edge — but the commit is the dataset path's: `setCells` on the
   * table, the value coerced by the COLUMN's type, one undo step.
   */
  private editPlaced(ph: PlacedHit, row: number, col: number, cell: HTMLElement, seed?: string): void {
    if (ph.part === 'row' && ph.col?.formula) {
      const rid = ridForDataRow(ph.judged.table, ph.ri), own = overOwnsValue(ph.judged.table.cells?.[`${ph.col.id}:${rid}`])
      if (seed !== undefined ? seed.startsWith('=') : !own) { this.onEditFormula?.(ph.col, ph.judged.table, seed); return }
    }
    if ((ph.part !== 'row' && ph.part !== 'header') || !ph.col) {
      // Nothing to edit here: say so where the reader is looking, and leave
      // the cell as it was — the refusal tip is the dataset grid's own.
      const why = this.placedRefusalText(ph.part !== 'row' ? ph.part : 'gone')
      this.refuse(cell, why)
      // no editor is open, so there is nothing for Esc to cancel
      if (this.refuseTip) this.refuseTip.textContent = why
      cell.classList.remove('dv-refused')
      const shown = this.refuseTip
      setTimeout(() => { if (this.refuseTip === shown) this.dropRefusalTip() }, 2600)
      return
    }
    const rid = ph.part === 'header' ? -1 : ridForDataRow(ph.judged.table, ph.ri), was = ph.part === 'header' ? ph.col.name : this.cvSourceAt(row, col)
    this.cvEditing = { row, col, pt: { table: ph.judged.table.id, rid, col: ph.col.id } }
    cell.classList.add('dg-editing')
    cell.contentEditable = 'true'
    cell.textContent = seed !== undefined ? seed : was
    lined(cell)
    cell.focus()
    const range = document.createRange()
    range.selectNodeContents(cell)
    if (seed !== undefined) range.collapse(false)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
    let done = false
    const finish = (write: boolean, move?: 'down' | 'up' | 'right' | 'left') => {
      if (done || !this.cvEditing) return
      const typed = cell.textContent ?? ''
      if (seed === undefined && typed === was) write = false
      let row1: [string, string, number] | null = null
      // Found again in the LIVE document: a peer may have moved the table, or its rows.
      const on = this.placedSpot(this.cvEditing.pt!), live = on ? placedHit(placedList(this.store.doc, this.sheetId), on.row, on.col) : null
      let patches: Patch[] = []
      // the record under the editor is gone: these words are nobody's yet
      if (write && !live) { this.refuse(cell, goneText()); return }
      if (write && live) {
        if (live.col?.formula && live.part === 'row' && isFormula(typed.trim())) { finish(false); this.onEditFormula?.(live.col, live.judged.table, typed.trim()); return }
        if (live.col && live.part === 'row') {
          row1 = [live.judged.table.id, live.col.id, ridForDataRow(live.judged.table, live.ri)]
          const why = this.refusal(columnRule(live.col), coerceForColumn(this.asDay(typed, live.col), live.col.type))
          if (why !== null) { this.refuse(cell, why); return }
        }
        const r = placedTextPatch(live, live.part === 'row' ? this.asDay(typed, live.col) : typed, coerceForColumn)
        if ('refused' in r) { this.refuse(cell, this.placedRefusalText(r.refused)); return }
        patches = r.patches
      }
      cell.classList.remove('dv-refused')
      cell.removeAttribute('title')
      this.dropRefusalTip()
      done = true
      this.cvEditing = null
      cell.contentEditable = 'false'
      cell.classList.remove('dg-editing')
      cell.onblur = null
      if (patches.length) {
        this.entering(typed, () => this.store.runEdit(`pt:${row}:${col}`, patches))
        this.store.endRun()
        if (row1) this.askRow(typed, ...row1)
      }
      if (move) {
        if (move === 'right' && this.rowByTab(false)) { /* a new row of the table */ }
        else if (move === 'right' || move === 'left') this.sel.tab(move === 'left')
        else this.sel.enter(move === 'up')
        this.scrollIntoView()
      }
      this.paint()
      this.announce()
      this.focusGrid()
    }
    cell.onblur = () => finish(true)
    cell.onkeydown = (e) => {
      e.stopPropagation()
      // (⌘Enter fills the selection here too)
      if (this.editorKey(e, cell, finish)) return
      if (e.key === 'Enter') { e.preventDefault(); finish(true, e.shiftKey ? 'up' : 'down'); return }
      if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? 'left' : 'right'); return }
      if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    }
  }

  /** Why this text cannot go into one of the selected cells of a placed table, or null. */
  private placedRefuses(text: string): string | null {
    const b = this.sel.bounds(), seen = new Set<string>()
    if ((b.bottom - b.top + 1) * (b.right - b.left + 1) > FILL_MAX) return t('That is too much to fill at once.')
    for (let c = b.left; c <= b.right; c++) for (let r = b.top; r <= b.bottom; r++) {
      const hit = placedHit(this.placed, r, c)
      // (a column answers once for its rows)
      const k = hit ? `${hit.judged.table.id} ${hit.part} ${hit.col?.id}` : ''
      if (!hit || seen.has(k)) continue
      seen.add(k)
      if (hit.part === 'header') return t('The heading of a table is not filled with its cells. Select the cells below it.') // (a fill gives several columns one name)
      if (hit.col?.formula && hit.part === 'row') return this.placedRefusalText('computed')
      if (hit.col && hit.part === 'row') { const why = this.refusal(columnRule(hit.col), coerceForColumn(this.asDay(text, hit.col), hit.col.type)); if (why !== null) return why }
      const p = placedTextPatch(hit, text, coerceForColumn)
      if ('refused' in p) return this.placedRefusalText(p.refused)
    }
    return null
  }

  /**
   * Open a canvas cell for editing. `seed` is the character that started it.
   *
   * The same shape as the dataset path's `edit`, and deliberately so: the two
   * differ only in what a cell IS, so anything else that differed — where Enter
   * goes, whether Escape writes — would be a second answer to a question the
   * app has already answered.
   */
  private editCanvas(row: number, col: number, cell: HTMLElement, seed?: string): void {
    const s = this.canvas
    if (!s || this.store.readOnly || this.cvEditing) return
    const ph = this.placed.length ? placedHit(this.placed, row, col) : null
    if (ph) { this.editPlaced(ph, row, col, cell, seed); return }
    if (this.editGate && !this.editGate(s.id, canvasKey(row, col))) return
    this.cvEditing = { row, col, near: this.nextTo(row, col) }
    cell.classList.add('dg-editing')
    cell.contentEditable = 'true'
    // A formula cell edits its SOURCE. Showing the computed value would make
    // every edit of a formula silently replace it with its own last result.
    let was = this.cvSourceAt(row, col)
    this.editorMoved = (f) => { was = f(was) }
    cell.textContent = seed !== undefined ? seed : was
    lined(cell)
    cell.focus({ preventScroll: true }) // a scroll repaints, and the editor with it
    const range = document.createRange()
    range.selectNodeContents(cell)
    // F2 is Excel's "edit with the caret at the END": the content is kept and
    // a typed character appends. Selecting it all made F2 behave as a retype.
    range.collapse(false)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)

    let done = false
    const finish = (write: boolean, move?: 'down' | 'up' | 'right' | 'left') => {
      if (done || !this.cvEditing) return
      const typed = cell.textContent ?? ''
      // where its cell is NOW: somebody else may have put a row in above it
      let { row, col } = this.cvEditing
      const key = canvasKey(row, col), near = this.cvEditing.near ?? { below: [], right: [] }
      // …or it is in a table by now, which somebody else has made longer or wider
      const inTable = !!placedHit(placedList(this.store.doc, this.sheetId), row, col)
      // (opened, and left as it was: nothing was said about it, nor about where it came from)
      if (seed === undefined && typed === was) write = false
      // The refusal, on this kind. Same shape as the dataset path's, and
      // deliberately so — the two editors differ only in what a cell IS.
      if (write && !isFormula(typed)) {
        const rule = canvasRuleAt(canvasRules(this.canvas ?? s), row, col)
        const why = this.refusal(rule, this.keyedCell((this.canvas ?? s).cells[key], typed)?.v ?? '')
        if (why !== null) { this.refuse(cell, why); return }
      }
      // A formula that does not PARSE is refused, not committed (finding 3.4).
      // `=A11+` used to land and show #VALUE!, which reads as "A11 holds
      // something odd" when the fault is the typing. Excel stops at "There's a
      // problem with this formula"; Sheets keeps the editor open with the
      // error beside it. So does this, and Escape abandons the edit.
      if (write && isFormula(typed.trim()) && !isTextFormat((this.canvas ?? s).cells[key]?.format)) {
        const why = formulaRefusal(typed.trim())
        if (why !== null) { this.refuse(cell, why); return }
      }
      cell.classList.remove('dv-refused')
      cell.removeAttribute('title')
      this.dropRefusalTip()
      done = true
      this.cvEditing = null
      const text = typed
      cell.contentEditable = 'false'
      cell.classList.remove('dg-editing')
      cell.onblur = null
      if (write && inTable) {
        const at = text.trim() ? this.besides(row, col, text, near) : null
        // (a note that was opened there and emptied: it is gone, and not kept under the table)
        if (!text.trim() && holdsContent(this.canvas?.cells[key])) this.store.commit({ op: 'setCanvasCells', sheet: this.sheetId, cells: { [key]: null } })
        if (at) { ({ row, col } = at); this.sel.moveTo(row, col) } else if (text.trim()) this.onEditLost?.('row', text)
      } else if (write) {
        const live = this.canvas
        const next = this.keyedCell(live?.cells[key], text)
        // Nothing to say: typing nothing into a cell that holds nothing must
        // not write a key — that is the sparseness promise, and the one place
        // the frontier could start costing bytes.
        if (next !== null || live?.cells[key] !== undefined) {
          this.entering(text, () => this.writeCanvas({ [key]: next }, key, text))
          this.store.endRun()
          this.askCells(text, [key])
        }
      }
      if (move) {
        // THROUGH tab()/enter(), NOT A BARE move(). select.ts records a "Tab
        // run" so that Enter after Widget⇥12⇥4.50 comes home to column A —
        // the help card promises it — but that only ever ran for Tab pressed
        // on a cell that was NOT being edited. Real entry is type-then-Tab,
        // which lands here, and this was a plain directional move: no run
        // recorded, no homing, and Enter after a row of typing sat in the last
        // column typed. Measured: Gadget⇥3⏎ left the cursor on row 3 col B.
        // (a filter took this row away meanwhile, and the cursor with it: go on from here)
        if (runAt(filteredOut(this.canvas ?? s), row)) this.sel.moveTo(row, col)
        this.leaveMerge(move === 'down' ? 1 : move === 'up' ? -1 : 0, move === 'right' ? 1 : move === 'left' ? -1 : 0)
        const across = move === 'right' || move === 'left'
        const back = move === 'left' || move === 'up'
        if (!this.cycleOverMerges(across, back)) {
          if (move === 'right' && this.rowByTab(false)) { /* a new row of the table */ }
          else if (across) this.sel.tab(back)
          else this.sel.enter(back)
        }
        this.scrollIntoView()
      }
      this.paint()
      this.announce()
      this.focusGrid()
    }
    cell.onblur = () => finish(true)
    cell.onkeydown = (e) => {
      e.stopPropagation()
      if (this.pointKey(e)) return
      if (this.editorKey(e, cell, finish)) return
      if (e.key === 'Enter') { e.preventDefault(); finish(true, e.shiftKey ? 'up' : 'down'); return }
      if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? 'left' : 'right'); return }
      if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    }
  }

  /** Every selected canvas cell, emptied — one undo step, styles kept. */
  private clearCanvasSelection(soft = false): void {
    const s = this.canvas
    if (!s) return
    const b = this.sel.bounds()
    const cells: Record<string, CanvasCell | null> = {}
    for (const [p, q] of unfiltered(s, b.top, b.bottom)) for (let r = p; r <= q; r++) {
      for (let c = b.left; c <= b.right; c++) {
        const key = canvasKey(r, c)
        const had = s.cells[key]
        // A placed table's cell is the TABLE's: routed there by writeCanvas,
        // whatever the hidden grid cell under it holds.
        if (this.placed.length && placedHit(this.placed, r, c)) { cells[key] = null; continue }
        if (had === undefined) continue      // never written: writing a delete
        cells[key] = canvasCellClear(had)    // for it would be a key to remove
      }
    }
    this.writeCanvas(cells, undefined, undefined, [], undefined, soft ? { soft: true } : {})
  }

  /** A block of text laid down from a visible position — paste, and fill. */
  private writeCanvasBlock(row: number, col: number, block: unknown[][]): void {
    const s = this.canvas
    if (!s) return
    const cells: Record<string, CanvasCell | null> = {}
    block.forEach((line, dr) => {
      line.forEach((val, dc) => {
        const r = row + dr
        const c = col + dc
        if (r >= CANVAS_MAX_ROWS || c >= CANVAS_MAX_COLS) return
        const key = canvasKey(r, c)
        const had = s.cells[key]
        // A pasted value is already typed when it came from this grid; text
        // from another application arrives as a string and is read the same way
        // a typed cell is, so `1,200` from Numbers means what it does here.
        const next = canvasCellPut(had, val)
        if (next !== null || had !== undefined || this.placedAt(r, c)) cells[key] = next
      })
    })
    this.writeCanvas(cells)
  }

  /**
   * The in-cell dropdown arrows, on BOTH kinds — one wiring, called from each
   * paint's own wire step.
   *
   * `onmousedown` with `stopPropagation`, not `onclick`: the grid starts a
   * SELECTION on mousedown over a cell, so a click handler alone would move
   * the cursor, repaint, destroy the node under the pointer and never see the
   * click. The same reason the fill handle and the column grips do it.
   */
  private wireDropdowns(): void {
    this.wireChecks()
    this.table.querySelectorAll<HTMLElement>('.dv-arrow').forEach((arrow) => {
      arrow.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        const cell = arrow.closest<HTMLElement>('.dg-cell')
        if (!cell || this.store.readOnly) return
        this.openDropdownFor(cell)
      }
    })
  }

  /** What goes inside a cell's `.dg-v`: a checkbox, a dropdown chip, or the
   *  shown text. `shownEscaped` is already escaped. Shared by both paint
   *  loops so a Yes/No column and a spreadsheet checkbox wear one face. */
  private cellFace(
    tick: boolean | null, computed: boolean, rule: DataRule | null, v: unknown, shownEscaped: string,
  ): string {
    if (tick !== null) return checkHtml(tick, computed || this.store.readOnly)
    const chip = rule && hasDropdown(rule) ? chipIndex(rule, v) : null
    return chip === null ? shownEscaped : chipHtml(shownEscaped, chip)
  }

  /**
   * A click on a checkbox toggles THAT cell (and selects it). Mousedown with
   * `stopPropagation`, for the reason `wireDropdowns` gives: the cell's own
   * mousedown repaints and the node under the pointer is gone before a click.
   */
  private wireChecks(): void {
    this.table.querySelectorAll<HTMLElement>('.dg-check').forEach((box) => {
      box.onmousedown = (e) => {
        if ((e as MouseEvent).button !== undefined && (e as MouseEvent).button !== 0) return
        e.preventDefault(); e.stopPropagation()
        const cell = box.closest<HTMLElement>('.dg-cell')
        // a merged cell is drawn over the rows, and carries its own row
        const row = Number(cell?.dataset.row ?? cell?.parentElement?.dataset.row)
        const ci = Number(cell?.dataset.ci)
        if (!cell || !Number.isFinite(row) || !Number.isFinite(ci)) return
        this.sel.moveTo(row, ci)
        this.toggleChecks([{ row, col: ci }])
        this.paint(); this.announce(); this.focusGrid()
      }
    })
  }

  /** The selected cells, row-major, clipped to the used range (plus the
   *  cursor) and to `CHECK_CAP` — a whole-column selection is a million. */
  private selectedPositions(): Array<{ row: number; col: number }> {
    const out: Array<{ row: number; col: number }> = []
    const cv = this.canvas
    const cur = this.sel.cursor
    const used = cv ? canvasUsed(cv) : { rows: this.sel.rows, cols: this.sel.cols }
    const maxR = Math.max(used.rows - 1, cur.row)
    const maxC = Math.max(used.cols - 1, cur.col)
    const seen = new Set<string>()
    for (const rg of this.sel.ranges()) {
      const b = normalize(rg)
      // A block the reader drew is taken whole; only a block too big to write
      // (a whole column, a whole sheet) is clipped to the used range.
      const big = (b.bottom - b.top + 1) * (b.right - b.left + 1) > CHECK_CAP
      const bottom = big ? Math.min(b.bottom, maxR) : b.bottom
      const right = big ? Math.min(b.right, maxC) : b.right
      for (let r = b.top; r <= bottom; r++) {
        for (let c = b.left; c <= right; c++) {
          const k = `${r}:${c}`
          if (seen.has(k)) continue
          seen.add(k)
          out.push({ row: r, col: c })
          if (out.length >= CHECK_CAP) return out
        }
      }
    }
    return out
  }

  /**
   * Toggle the checkboxes among `at` (default: the selection). One commit, so
   * one undo step per press. Returns false when none of them is a checkbox —
   * the caller then lets the key do what it did before (Space types a space).
   */
  toggleChecks(at?: Array<{ row: number; col: number }>): boolean {
    if (this.store.readOnly) return false
    const pos = at ?? this.selectedPositions()
    const cv = this.canvas
    if (cv) {
      const hid = filteredOut(cv), cells = toggleCells(cv, this.checkable(hid.length ? pos.filter((p) => !runAt(hid, p.row)) : pos))
      if (!Object.keys(cells).length) return false
      this.writeCanvas(cells)
      return true
    }
    // A dataset: the Yes/No columns, through `setCells`, one column per patch
    // in a single commit.
    const s = this.sheet
    const vis = cols(s)
    const byCol = new Map<string, number[]>()
    const ticked: boolean[] = []
    for (const p of pos) {
      const col = vis[p.col]
      if (!this.dsToggleable(p.row, p.col)) continue
      const rid = ridAt(this.store, s, p.row)
      const v = this.valueAt(p.row, p.col)
      const st = checkState(v)
      if (st === null) continue
      ticked.push(st)
      const list = byCol.get(col.id) ?? []
      list.push(rid)
      byCol.set(col.id, list)
    }
    if (!byCol.size) return false
    const next = !ticked.every(Boolean)
    const patches: Patch[] = [...byCol].map(([col, rids]) =>
      ({ op: 'setCells', sheet: s.id, col, rids, v: rids.map(() => next) }) as Patch)
    this.store.commit(patches.length === 1 ? patches[0] : patches)
    return true
  }

  /**
   * Insert ▸ Checkbox, and the panel's Checkbox switch: make the selected
   * spreadsheet cells checkboxes (`on` true), plain cells again (false), or
   * toggle (undefined — off only when every one already is one). Returns false
   * on a dataset, whose checkboxes are its Yes/No columns.
   */
  setCheckboxes(on?: boolean): boolean {
    const cv = this.canvas
    if (!cv || this.store.readOnly) return false
    const keys = this.checkable(this.selectedPositions())
    const cells = checkboxCells(cv, keys, on)
    if (Object.keys(cells).length) this.writeCanvas(cells)
    this.paint(); this.announce()
    return true
  }

  /** Can Space toggle the cursor cell — a spreadsheet checkbox holding a
   *  boolean or blank, or a stored Yes/No cell of a dataset? */
  private cursorToggleable(): boolean {
    const { row, col } = this.sel.cursor
    const cv = this.canvas
    if (cv) {
      const c = this.placedAt(row, col) ? undefined : cv.cells[canvasKey(row, col)]
      return isCheckCell(c) && c!.f === undefined && checkState(c!.v) !== null
    }
    return this.dsToggleable(row, col) && checkState(this.valueAt(row, col)) !== null
  }

  /**
   * Is a dataset cell's tick STORED in its Yes/No column — the one place a
   * toggle writes? Not when a column formula, a computed column, a per-cell
   * formula or a per-cell stored value owns what is drawn: writing the data
   * column underneath would change nothing on screen and silently rewrite a
   * value the reader cannot see (it surfaces later, when the formula goes).
   */
  private dsToggleable(row: number, ci: number): boolean {
    const s = this.sheet
    const colm = cols(s)[ci]
    if (!colm || colm.type !== 'bool' || colm.formula !== undefined || (colm.kind !== undefined && this.computed.has(colm.id))) return false
    const rid = ridAt(this.store, s, row)
    if (rid < 0) return false
    if (overOwnsValue(s.cells?.[`${colm.id}:${rid}`])) return false
    return this.cellFormulaValue(dataRow(s, rid), colm.id) === undefined
  }

  /** Is the cursor cell a spreadsheet checkbox? The panel's switch reads it. */
  cursorIsCheckbox(): boolean {
    const cv = this.canvas
    return !!cv && !this.placedAt(this.sel.cursor.row, this.sel.cursor.col)
      && isCheckCell(cv.cells[canvasKey(this.sel.cursor.row, this.sel.cursor.col)])
  }

  /**
   * Alt+↓ on a list-validated cell: open its picker, Excel's and Sheets' key.
   * Returns false when the cursor cell has no dropdown.
   */
  /** Alt+↓ on a header of a filter. */
  private openFilterHere(): boolean {
    const f = this.canvas ? filterOf(this.canvas) : null, at = this.sel.cursor
    if (!f || at.row !== f.r0 || at.col < f.c0 || at.col > f.c1 || !this.onSheetFilter) return false
    this.onSheetFilter(at.col)
    return true
  }
  openCursorDropdown(): boolean {
    if (this.store.readOnly) return false
    const cell = this.cellEl(this.sel.cursor.row, this.sel.cursor.col)
    if (!cell || !cell.querySelector('.dv-arrow')) return false
    this.openDropdownFor(cell)
    return true
  }

  /** Open the list picker for one painted cell — the arrow's click and Alt+↓. */
  private openDropdownFor(cell: HTMLElement): void {
    const back = (): void => { this.paint(); this.announce(); this.focusGrid() }
    const cv = this.canvas
    if (cv) {
      const key = cell.dataset.key
      const pos = key ? canvasPos(key) : null
      if (!pos) return
      const rule = canvasRuleAt(canvasRules(cv), pos.row, pos.col)
      if (!rule) return
      openListMenu({
        anchor: cell,
        options: listOptions(rule),
        current: this.cvValueAt(pos.row, pos.col),
        onPick: (v) => {
          const had = this.canvas?.cells[key!]
          const next = this.typedCell(had, v)
          if (next !== null || had !== undefined) this.writeCanvas({ [key!]: next })
          back()
        },
        onCancel: () => this.focusGrid(),
      })
      return
    }
    const s = this.sheet
    const colId = cell.dataset.col
    const rid = Number(cell.parentElement?.dataset.rid)
    const col = s.columns.find((c) => c.id === colId)
    if (!col || !Number.isFinite(rid) || rid < 0) return
    const rule = columnRule(col)
    if (!rule) return
    openListMenu({
      anchor: cell,
      options: listOptions(rule),
      current: readCell(s.data[col.id], dataRow(s, rid)),
      onPick: (v) => {
        // Through `coerceForColumn`, exactly as a typed entry is: a list on
        // a number column stores numbers, or the dropdown would be the one
        // door into the sheet that writes the wrong type.
        this.store.commit({
          op: 'setCells', sheet: s.id, col: col.id, rids: [rid],
          v: [coerceForColumn(v, col.type)],
        })
        back()
      },
      onCancel: () => this.focusGrid(),
    })
  }

  /**
   * Does a rule REFUSE this entry, here, now?
   *
   * `reject` is scoped to the keyboard — see datavalid.ts's header. This is
   * called from the two cell editors and from nowhere else on purpose: a
   * paste, a fill, an import, an undo and a remote collaborator's op all land
   * and are MARKED. A refusal on a remote op would either diverge the replicas
   * or discard somebody else's committed work.
   */
  private refusal(rule: DataRule | null, v: unknown): string | null {
    if (!rule || rule.on !== 'reject') return null
    return violationOf(rule, v)
  }

  /** Paint a refusal into the open editor and keep it open. Nothing is
   *  committed, so nothing the author typed is lost; Escape abandons it. */
  private refuse(cell: HTMLElement, why: string): void {
    cell.classList.add('dv-refused')
    cell.title = why
    if (this.descEl) this.descEl.textContent = why
    // VISIBLE, under the cell. A title is a tooltip nobody hovers for while
    // typing, and a red outline alone says "no" without saying why — the
    // reader was left pressing Enter at a cell that would not take it.
    this.dropRefusalTip()
    const tip = document.createElement('div')
    tip.className = 'dg-refuse-tip'
    tip.setAttribute('role', 'alert')
    tip.textContent = `${why} ${t('Press Esc to cancel.')}`
    const r = cell.getBoundingClientRect()
    tip.style.left = `${Math.round(r.left)}px`
    tip.style.top = `${Math.round(r.bottom + 4)}px`
    document.body.appendChild(tip)
    this.refuseTip = tip
    cell.focus()
  }

  private refuseTip: HTMLElement | null = null

  private dropRefusalTip(): void {
    this.refuseTip?.remove()
    this.refuseTip = null
  }

  private wire(): void {
    this.wireDropdowns()
    // the fill handle: drag down to extend the selection and fill it
    const handle = this.table.querySelector<HTMLElement>('.dg-handle')
    if (handle) {
      handle.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        const start = this.sel.bounds()
        const move = (m: MouseEvent) => {
          const t = (m.target as HTMLElement)?.closest?.('.dg-row[data-row]') as HTMLElement | null
          if (!t) return
          const r2 = Number(t.dataset.row)
          if (Number.isFinite(r2) && r2 >= start.top) {
            this.sel.moveTo(start.top, start.left)
            this.sel.extendTo(r2, start.right)
            this.paint()
          }
        }
        const up = (u: MouseEvent) => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          this.fillHandleTo(start, u.ctrlKey || u.altKey)   // the selected block seeds the series
          this.announce()
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
      handle.ondblclick = (e) => { e.preventDefault(); e.stopPropagation(); this.fillHandleDouble() }
    }
    // A HEADER CLICK SELECTS THE COLUMN. It used to SORT, which is the opposite
    // of what Excel, Sheets, Numbers and Airtable all do, and the selection
    // stayed on the old rectangle, which after the sort covered different rows.
    // Sorting is a command now (the ▾ menu and the right-click menu), never a
    // side effect of aiming at a column. Shift extends, ⌘/Ctrl adds.
    this.head.querySelectorAll<HTMLElement>('.dg-h[data-ci]').forEach((el) => {
      el.onmousedown = (e) => {
        if (e.button !== 0) return
        // the grip, the type chip, the ▾ and an open rename have their own jobs
        if ((e.target as HTMLElement).closest('[data-grip], [data-retype], [data-filter], .dg-rename')) return
        this.headerSelect(Number(el.dataset.ci), e)
      }
    })
    // Double-click the NAME renames the column in place (Airtable's gesture).
    // On the header ROW, which outlives every paint, rather than on the name
    // node, which a paint between the two clicks would replace.
    this.head.ondblclick = (e) => {
      const name = (e.target as HTMLElement | null)?.closest?.('.dg-name')
      const col = name?.closest<HTMLElement>('[data-col]')?.dataset.col
      if (!col || this.canvas) return
      e.stopPropagation()
      this.renameColumnInPlace(col)
    }
    // THE COLUMN GUTTER, right-clicked. On the WHOLE header cell and not just
    // the letter strip: the reader aiming at "this column" aims at the name,
    // the type badge or the letter without distinguishing between them, and a
    // menu that appears over one third of the target is a menu that does
    // nothing twice out of three.
    this.head.querySelectorAll<HTMLElement>('.dg-h[data-col]').forEach((el) => {
      el.oncontextmenu = (e) => {
        e.preventDefault()
        const ci = Number(el.dataset.ci)
        // SELECT FIRST, unless this column is already inside the selection —
        // the same rule the cell menu follows, and the reason right-clicking
        // one of three selected columns still means all three.
        const box = this.sel.bounds()
        if (!(ci >= box.left && ci <= box.right)) {
          this.sel.selectCol(ci)
          this.paint(); this.announce()
        }
        this.onColMenu?.(el.dataset.col!, e.clientX, e.clientY)
      }
    })
    // THE COLUMN APPENDER. A click, not a right-click: it is an invitation, and
    // the file only grows when the dialog it opens is submitted (see
    // `headerAppender` for why a column cannot be typed into being).
    const addCol = this.head.querySelector<HTMLElement>('.dg-add-col')
    if (addCol) addCol.onclick = () => this.onAddColumn?.()
    const corner = this.head.querySelector<HTMLElement>('.dg-corner')
    if (corner) corner.onclick = () => { this.sel.selectAll(); this.paint(); this.announce() }
    // filter caret
    this.head.querySelectorAll<HTMLElement>('[data-filter]').forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation()
        const r = el.getBoundingClientRect()
        this.onFilterMenu?.(el.dataset.filter!, r.left, r.bottom)
      }
    })
    // THE TOTALS ROW, clicked. Every spreadsheet puts this menu on the cell —
    // Excel's total row and Sheets' both — and dash put it in a side panel,
    // which is the one place a reader looking at the number is not looking.
    // `.dg-foot-row` is sticky INSIDE the scroller and sits at the bottom of
    // the window, so the menu it opens has to be placed against the cell's
    // rect and flipped above it; that is panels.ts's job, and it is handed the
    // whole rect for exactly that reason.
    this.foot.querySelectorAll<HTMLElement>('[data-tcol]').forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation()
        this.onTotalsMenu?.(el.dataset.tcol!, el.getBoundingClientRect())
      }
    })
    // column resize: drag the grip, double-click to fit the content
    this.head.querySelectorAll<HTMLElement>('[data-grip]').forEach((el) => {
      const id = el.dataset.grip!
      el.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation()
        const col = this.sheet.columns.find((c) => c.id === id)!
        const startX = e.clientX
        const startW = colW(col)
        const cell = el.parentElement as HTMLElement
        const move = (m: MouseEvent) => {
          // live width during the drag, committed once on release — a commit
          // per mousemove would be one undo entry per pixel
          const w = Math.max(48, Math.round(startW + m.clientX - startX))
          cell.style.width = `${w}px`
          this.table.querySelectorAll<HTMLElement>(`.dg-cell[data-col="${CSS.escape(id)}"]`)
            .forEach((c) => { c.style.width = `${w}px` })
        }
        const up = (m: MouseEvent) => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          const w = Math.max(48, Math.round(startW + m.clientX - startX))
          if (w !== startW) this.store.commit(resizeColumn(this.sheet, id, w))
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
      el.ondblclick = (e) => {
        e.stopPropagation()
        const s2 = this.sheet
        const col = s2.columns.find((c) => c.id === id)!
        const comp = this.computed.get(id)
        const w = autoFitWidth(
          (row) => comp ? comp[row] : readCell(s2.data[id], row),
          col, rowCount(s2))
        // (that is an estimate, and a number that does not quite fit is not shown at all: measured, of as many rows)
        let need = 0
        if (col.type !== 'text' && col.type !== 'enum' && col.type !== 'bool') for (let i = 0, n = rowCount(s2), by = Math.max(1, Math.ceil(n / 500)); i < n; i += by) { const v = comp ? comp[i] : readCell(s2.data[id], i); if (v !== null && v !== undefined) need = Math.max(need, widthOf(this.table, formatValue(v, col), false) + (columnRule(col)?.kind === 'list' ? CHIP : 0) + (this.styles.get(id)?.[i]?.icon ? 14 : 0)) }
        this.store.commit(resizeColumn(s2, id, Math.max(w, Math.ceil(need) + 18)))
      }
    })
    // row header selects the row
    this.table.querySelectorAll<HTMLElement>('[data-rowhead]').forEach((el) => {
      const row = Number(el.dataset.rowhead)
      el.onmousedown = (e) => {
        // A RIGHT BUTTON MUST NOT COLLAPSE THE SELECTION. mousedown fires
        // before contextmenu, so without this guard right-clicking inside a
        // three-row selection re-selected one row and the menu that opened a
        // moment later described a selection the reader never made.
        if ((e as MouseEvent).button !== 0) return
        this.rowSelect(row, e)
      }
      el.oncontextmenu = (e) => {
        e.preventDefault()
        // THE APPENDER HAS NO MENU. Its gutter is a `+`, not a row number,
        // because the row is not there yet — and "Delete row" over a row that
        // does not exist is exactly the kind of item that teaches a reader to
        // stop trusting the menu. Typing is still how it becomes a row.
        if (this.isFrontier(row)) return
        const box = this.sel.bounds()
        if (!(row >= box.top && row <= box.bottom)) {
          this.sel.selectRow(row)
          this.paint(); this.announce()
        }
        this.onRowMenu?.(row, e.clientX, e.clientY)
      }
    })
    this.head.querySelectorAll<HTMLElement>('[data-retype]').forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation()
        const col = this.sheet.columns.find((c) => c.id === el.dataset.retype)
        const r = el.getBoundingClientRect()
        if (col) this.onRetype?.(this.sheet, col, r.left, r.bottom)
      }
    })
    // THE APPENDER'S CELLS. Selecting one is all a click does — the row is not
    // created until something is typed, so clicking around below the data
    // cannot grow the file. Double-click means the same as F2 there: make the
    // row, then edit it.
    this.table.querySelectorAll<HTMLElement>('.dg-add-row .dg-cell[data-ci]').forEach((el) => {
      const row = Number(el.parentElement!.dataset.row)
      const ci = Number(el.dataset.ci)
      el.onmousedown = (e) => {
        if (e.button !== 0) return
        e.preventDefault?.()   // keep focusGrid's focus — see the dataset cell's mousedown
        this.sel.moveTo(row, ci)
        this.paint(); this.announce(); this.focusGrid()
        if (e.detail === 2) this.editActive() // (as on a spreadsheet: there is no `dblclick`)
      }
    })
    this.table.querySelectorAll<HTMLElement>('.dg-row[data-rid] .dg-cell[data-ci]').forEach((el) => {
      const row = Number(el.parentElement!.dataset.row)
      const ci = Number(el.dataset.ci)
      el.onmousedown = (e) => {
        if (e.button !== 0) return
        if (el.isContentEditable) return // (a press in an open editor puts the caret there)
        // OURS, NOT THE BROWSER'S: focusGrid() below puts focus on the cursor
        // cell, and the browser's own mousedown focus step runs AFTER this
        // handler — on a node paint() may just have replaced. On CI's Linux
        // Chromium that left activeElement at BODY after every click, so the
        // next Tab walked to the top bar instead of the next cell. Cancelling
        // the default keeps the focus we set (and stops a drag selecting text).
        e.preventDefault?.()   // (rigs drive this with a plain object)
        if (e.shiftKey) this.sel.extendTo(row, ci)
        else this.sel.moveTo(row, ci)
        this.paint(); this.announce()
        // A CLICKED CELL TAKES FOCUS. It did not, and `document.activeElement`
        // was BODY after every click — so a screen reader had no cursor to
        // report and the roving tabindex had no owner. `paint()` runs first so
        // the cell this focuses is the freshly-painted one.
        this.focusGrid()
        if (e.detail === 2 && !e.shiftKey) { this.editActive(); return } // (as on a spreadsheet, above)
        // drag to extend
        const move = (m: MouseEvent) => {
          const t = (m.target as HTMLElement)?.closest?.('.dg-cell[data-ci]') as HTMLElement | null
          if (!t) return
          const r2 = Number(t.parentElement!.dataset.row)
          const c2 = Number(t.dataset.ci)
          if (Number.isFinite(r2) && Number.isFinite(c2)) {
            this.sel.extendTo(r2, c2); this.paint(); this.announce()
          }
        }
        const up = () => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      }
      el.oncontextmenu = (e) => {
        e.preventDefault()
        if (!this.sel.ranges().some((rg) => contains(rg, row, ci))) {
          // announce, as the row-gutter and column-header menus already do: a
          // right-click that moves the cursor left the name box and formula bar
          // describing the cell it had left
          this.sel.moveTo(row, ci); this.paint(); this.announce()
        }
        this.onContextMenu?.(row, ci, e.clientX, e.clientY)
      }
    })
  }

  /**
   * Sorting is VIEW state. It sorts the order vector and never the data, so it
   * takes no checkpoint, sets no dirty flag and produces no op.
   */
  /** Add or replace a sort key without clearing the others. filter.ts's
   *  buildOrder does the multi-key comparison and sinks blanks both ways. */
  addSort(colId: string, dir: 'asc' | 'desc'): void {
    this.keepRows(() => {
      this.sorts = this.sorts.filter((k) => k.col !== colId).concat({ col: colId, dir })
      this.sort = { col: colId, dir }
      this.applyView()
    })
  }

  setFilter(colId: string, f: ColumnFilter | null): void {
    this.keepRows(() => {
      this.filters = this.filters.filter((x) => x.col !== colId)
      if (f) this.filters.push(f)
      this.applyView()
    })
  }

  clearView(): void {
    this.keepRows(() => { this.filters = []; this.sorts = []; this.sort = null; this.applyView() })
  }

  /** Replace the whole view at once — a saved table view switching in
   *  (viewbar.ts). Still VIEW state: no checkpoint, no op, no dirty flag. */
  setViewState(filters: ColumnFilter[], sorts: Array<{ col: string; dir: 'asc' | 'desc' }>): void {
    this.keepRows(() => {
      this.filters = filters
      this.sorts = sorts
      this.sort = sorts.length ? sorts[sorts.length - 1] : null
      this.applyView()
    })
  }

  /**
   * A VIEW CHANGE MUST NOT MOVE THE SELECTION ONTO OTHER ROWS.
   *
   * The selection is held in VISIBLE positions (select.ts says why), so a sort
   * or filter that reorders the rows underneath it left the highlight on the
   * same screen rectangle, which now covered different records: the review
   * sorted by Owner and the selection sat over rows nobody had picked. Here the
   * selected ROWS are followed by identity instead:
   *   • whole columns stay whole columns (they cover every row either way);
   *   • single-row ranges, cells included, move to wherever their row went;
   *   • a taller block cannot stay a block once its rows scatter, so it
   *     collapses to the cursor cell, which follows its row.
   * A row the new view hides takes the cursor to the top. The copy marks go:
   * they described positions that no longer hold what was copied.
   */
  private keepRows(change: () => void): void {
    if (this.canvas) { change(); return }
    const s = this.sheet
    const rows0 = this.sel.rows
    const ridOf = (v: number): number => ridAt(this.store, s, v)
    const ranges = this.sel.ranges().map(normalize)
    const whole = ranges.every((b) => b.top === 0 && b.bottom >= rows0 - 1)
    const thin = ranges.every((b) => b.top === b.bottom)
    const rangeRids = ranges.map((b) => ridOf(b.top))
    const curRid = ridOf(this.sel.cursor.row)
    const cur = { ...this.sel.cursor }
    this.copyMark = null
    change()
    this.sel.resize(this.selRows(), cols(s).length)
    const order = this.store.order[s.id]
    const posOf = (rid: number): number => {
      if (rid < 0) return -1
      const r = dataRow(s, rid)
      if (r < 0) return -1
      return order ? order.indexOf(r) : r
    }
    if (whole) {
      const all = ranges.map((b) => ({ anchor: { row: 0, col: b.left }, head: { row: this.sel.rows - 1, col: b.right } }))
      this.sel.moveTo(0, ranges[0].left)
      this.sel.active = all[all.length - 1]
      this.sel.extra = all.slice(0, -1)
      this.sel.cursor = this.sel.clamp(Math.max(0, posOf(curRid)), cur.col)
    } else if (thin && rangeRids.every((r) => posOf(r) >= 0)) {
      const moved = ranges.map((b, i) => {
        const row = posOf(rangeRids[i])
        return { anchor: { row, col: b.left }, head: { row, col: b.right } }
      })
      const at = posOf(curRid)
      this.sel.moveTo(at >= 0 ? at : moved[moved.length - 1].anchor.row, cur.col)
      this.sel.active = moved[moved.length - 1]
      this.sel.extra = moved.slice(0, -1)
    } else {
      const at = posOf(curRid)
      this.sel.moveTo(at >= 0 ? at : 0, cur.col)
    }
    this.paint()
    this.announce()
  }

  /**
   * A header mousedown: select the column (plain), extend to it (shift), add
   * it (⌘/Ctrl). Shared by both sheet kinds.
   */
  /** A press on a row number: that row; with shift the rows up to it, with ⌘ that one too;
   *  dragged on, the rows it passes. */
  private rowSelect(row: number, e: MouseEvent): void {
    if (e.shiftKey) this.sel.extendRow(row)
    else if ((e.metaKey || e.ctrlKey) && this.canvas) this.sel.addRow(row) // (a dataset's menu is about one block)
    else this.sel.selectRow(row)
    e.preventDefault() // (a drag selects rows, not the numbers' text)
    this.paint(); this.announce(); this.focusGrid()
    this.dragHeads(row, '[data-rowhead]', this.table, (x) => Number(x.dataset.rowhead), (i) => this.sel.extendRow(i))
  }
  private dragHeads(from: number, what: string, within: HTMLElement, at: (e: HTMLElement) => number, to: (i: number) => void): void {
    let last = from
    const move = (m: MouseEvent): void => {
      const el = (document.elementFromPoint(m.clientX, m.clientY) as HTMLElement | null)?.closest<HTMLElement>(what), i = el && within.contains(el) ? at(el) : NaN
      if (!Number.isFinite(i) || i === last || !m.buttons) return
      last = i
      to(i); this.paint(); this.announce()
    }
    const up = (): void => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up) }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }
  private headerSelect(ci: number, e: MouseEvent): void {
    if (!Number.isFinite(ci)) return
    const was = JSON.stringify([this.sel.ranges(), this.sel.cursor])
    if (e.shiftKey) this.sel.extendCol(ci)
    else if (e.metaKey || e.ctrlKey) this.sel.addCol(ci)
    else this.sel.selectCol(ci)
    // NO REPAINT WHEN NOTHING CHANGED. The second click of a double-click
    // lands on a column the first one already selected; repainting there
    // replaced the header under the pointer between mousedown and mouseup, so
    // the dblclick went to the header ROW and the rename never opened.
    if (JSON.stringify([this.sel.ranges(), this.sel.cursor]) === was) { this.focusGrid(); return }
    this.paint(); this.announce(); this.focusGrid()
  }

  /** Does any selected range cover visible column `ci`? (the lit headers) —
   *  per range, not the bounding box, or ⌘-clicking B then E lit C and D. */
  private colLit(ci: number): boolean {
    return this.sel.ranges().some((r) => {
      const b = normalize(r)
      return ci >= b.left && ci <= b.right
    })
  }

  /**
   * Rename a dataset column ON the grid: the name becomes a field, Enter or a
   * click away commits ONE `setColumn` (one undo step, the same patch the
   * panel's Name field writes), Escape puts the old name back untouched.
   */
  private renameColumnInPlace(colId: string): void {
    if (this.store.readOnly || this.canvas) return
    const cell = this.head.querySelector<HTMLElement>(`.dg-h[data-col="${CSS.escape(colId)}"]`)
    const label = cell?.querySelector<HTMLElement>('.dg-name')
    const col = this.sheet.columns.find((c) => c.id === colId)
    if (!cell || !label || !col) return
    const input = document.createElement('input')
    input.className = 'dg-rename'
    input.value = input.defaultValue = col.name
    input.spellcheck = false
    input.setAttribute('aria-label', t('Column name'))
    label.replaceWith(input)
    input.focus()
    input.select()
    let done = false
    const sheetId = this.sheetId, was = col.name
    const finish = (write: boolean): void => {
      if (done) return
      done = true
      if (this.heading?.input === input) this.heading = null
      const v = input.value.trim()
      if (write && v && v !== was) {
        this.store.commit({ op: 'setColumn', sheet: sheetId, col: colId, patch: { name: v } })
      } else this.paint()
      this.focusGrid()
    }
    const head = this.heading = { sheet: sheetId, col: colId, input, finish } as NonNullable<Grid['heading']>
    input.addEventListener('blur', () => { if (!head.held) finish(true) })
    input.addEventListener('mousedown', (e) => e.stopPropagation())
    input.addEventListener('dblclick', (e) => e.stopPropagation())
    input.addEventListener('keydown', (e) => {
      // the grid owns bare keys otherwise, and a typed letter would land in a cell
      e.stopPropagation()
      if (e.key === 'Enter') { e.preventDefault(); finish(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    })
  }

  /**
   * Open a cell for editing.
   *
   * `seed` is the character that STARTED the edit. Typing over a selected cell
   * replaces its contents in every spreadsheet ever made — it is the single
   * most-used interaction in the whole application, and requiring a
   * double-click first is the difference between "a grid" and "a spreadsheet".
   * When seed is undefined the existing value is loaded and selected, which is
   * what F2 and a double-click do instead.
   */
  private edit(rid: number, colId: string, cell: HTMLElement, seed?: string): void {
    const s = this.sheet
    const col = s.columns.find((c) => c.id === colId)
    if (!col || this.store.readOnly) return
    if (this.editGate && !this.editGate(s.id, null)) return
    // A calculated column: `=` is its formula, for every row, and so are F2 and a
    // double-click. A value is for this one cell, which is then marked (Excel's rule).
    const over = s.cells?.[`${colId}:${rid}`]
    if (col.formula && (seed !== undefined ? seed.startsWith('=') : !overOwnsValue(over))) { this.onEditFormula?.(col, s, seed); return }
    // a link or multi-select opens its picker; a lookup or rollup is computed
    if (col.kind && kindEdit(this.store, s, col, rid, cell, seed)) return
    this.editing = { rid, col: colId }
    const r = dataRow(s, rid)
    const raw = over && 'v' in over ? over.v : readCell(s.data[colId], r)
    cell.classList.add('dg-editing')
    cell.contentEditable = 'true'
    // A formula cell edits its SOURCE. Showing the computed value would make
    // every edit of a formula silently replace it with its own last result —
    // the cell would look unchanged and the formula would be gone.
    const src = this.formulaAtPos(dataRow(s, rid), s.columns.findIndex((c) => c.id === colId))
    cell.textContent = seed !== undefined ? seed
      : src !== undefined ? src
        : col.kind === 'duration' && typeof raw === 'number' ? formatDuration(raw)
          : datasetEntered(raw, col)   // the entered form, not the stored number (2.8)
    const was = cell.textContent
    lined(cell)
    cell.focus()
    const range = document.createRange()
    range.selectNodeContents(cell)
    range.collapse(false)   // caret AFTER the typed char — and at the END on F2, as in Excel
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)

    let done = false
    const finish = (write: boolean, move?: 'down' | 'up' | 'right' | 'left') => {
      if (done || !this.editing) return
      const typed = cell.textContent ?? ''
      if (seed === undefined && typed === was) write = false
      // THE REFUSAL, and the only place in the app that has one. Checked
      // BEFORE anything is torn down, so a refused entry leaves the editor
      // exactly as it was with the author's own text still in it. The patches
      // come from `datasetWrite`, the one spelling the record card shares.
      // …against the document as it is NOW: a colleague may have removed the row.
      const live = this.store.doc.sheets.find((x): x is TableSheet => x.id === s.id && x.kind === 'table')
      const now = live && dataRow(live, rid) >= 0 ? live.columns.find((c) => c.id === colId) : undefined
      if (write && !(live && now)) { this.refuse(cell, goneText()); return }
      if (write && now!.formula && isFormula(typed.trim())) { finish(false); this.onEditFormula?.(now!, live!, typed.trim()); return }
      const w = write ? datasetWrite(live!, now!, rid, this.asDay(typed, now)) : null
      if (w && 'refused' in w) { this.refuse(cell, w.refused); return }
      cell.classList.remove('dv-refused')
      cell.removeAttribute('title')
      this.dropRefusalTip()
      done = true
      this.editing = null
      cell.contentEditable = 'false'
      cell.classList.remove('dg-editing')
      cell.onblur = null
      if (w) {
        this.entering(typed, () => this.store.runEdit(w.key, w.patches))
        this.store.endRun()
        this.askRow(typed, s.id, colId, rid)
      }
      if (this.fresh) {
        const on = this.fresh.sheet === s.id && this.fresh.rid === rid
        if (on) this.settleRow(!!w && w.patches.length > 0 && typed.trim() !== ''); else this.fresh = null
      }
      // COMMIT AND MOVE. Enter goes down, Tab goes right — a spreadsheet that
      // leaves the cursor where it was makes you reach for the mouse between
      // every value, which is most of what data entry is.
      if (move) {
        // THROUGH tab()/enter(), NOT A BARE move(). select.ts records a "Tab
        // run" so that Enter after Widget⇥12⇥4.50 comes home to column A —
        // the help card promises it — but that only ever ran for Tab pressed
        // on a cell that was NOT being edited. Real entry is type-then-Tab,
        // which lands here, and this was a plain directional move: no run
        // recorded, no homing, and Enter after a row of typing sat in the last
        // column typed. Measured: Gadget⇥3⏎ left the cursor on row 3 col B.
        if (move === 'right' && this.rowByTab(false)) { /* a new row of the table */ }
        else if (move === 'right' || move === 'left') this.sel.tab(move === 'left')
        else this.sel.enter(move === 'up')
        this.scrollIntoView()
      }
      this.paint()
      this.announce()
      this.focusGrid()
    }
    cell.onblur = () => finish(true)
    cell.onkeydown = (e) => {
      // stopPropagation on EVERY branch, including the ones that close the
      // editor. finish() clears contentEditable synchronously, so by the time
      // the event reaches the document the "is something being edited?" guard
      // there no longer sees an editor — and Enter moved the cursor twice.
      e.stopPropagation()
      if (this.pointKey(e)) return
      if (this.editorKey(e, cell, finish)) return
      if (e.key === 'Enter') { e.preventDefault(); finish(true, e.shiftKey ? 'up' : 'down'); return }
      if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? 'left' : 'right'); return }
      if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    }
  }

  // --- POINT MODE ------------------------------------------------------------
  //
  // While a formula is being typed and the caret sits where an operand goes
  // (pointref.ts `acceptsRef`), clicking a cell or pressing an arrow key puts
  // that cell's ADDRESS into the formula instead of committing it — Excel's,
  // Sheets' and Numbers' most basic formula gesture. Shift (click or arrow)
  // grows it to a range, a drag draws one, and a second click REPLACES the
  // address just inserted rather than appending another. Any other key ends
  // the pointing and the address stays as typed text. Clicking another sheet's
  // tab inserts `Sheet!A1`, and the arrows then walk that sheet.
  //
  // The editor is never repainted while pointing — a paint rebuilds the rows
  // and would take the contentEditable cell with it — so the range highlight
  // is one box laid over the sizer by hand, and goes with the next paint.

  private point: {
    cell: HTMLElement
    /** where the inserted address sits in the editor's text */
    start: number
    end: number
    /** VISIBLE positions on this sheet; plain positions on `sheet` */
    anchor: Pos
    head: Pos
    sheet?: { id: string; name: string }
  } | null = null

  /** Is a formula edit waiting for a reference? (tabs.ts asks before switching) */
  isPointing(): boolean { return this.pointable() !== null }

  /** The editing cell, when its caret is somewhere an address can go. */
  private pointable(): HTMLElement | null {
    const inBar = !!this.bar && document.activeElement === this.bar
    if (!inBar && !this.editing && !this.cvEditing) return null
    const cell = inBar ? this.bar : this.table.querySelector<HTMLElement>('.dg-editing')
    if (!cell) return null
    const c = this.caretIn(cell)
    if (!c) return null
    const p = this.point
    if (p && p.cell === cell && c.end === p.end && (c.start === p.start || c.start === c.end)) return cell
    if (c.start !== c.end) return null
    return acceptsRef(typedOf(cell).slice(0, c.start)) ? cell : null
  }

  /** The editor's selection as text offsets, or null when it is elsewhere. */
  private caretIn(cell: HTMLElement): { start: number; end: number } | null {
    if (isInput(cell)) return { start: cell.selectionStart ?? cell.value.length, end: cell.selectionEnd ?? cell.value.length }
    const sel = getSelection()
    if (!sel || !sel.rangeCount) return null
    const r = sel.getRangeAt(0)
    if (!cell.contains(r.startContainer) || !cell.contains(r.endContainer)) return null
    const pre = document.createRange()
    pre.selectNodeContents(cell)
    pre.setEnd(r.startContainer, r.startOffset)
    const start = pre.toString().length
    pre.setEnd(r.endContainer, r.endOffset)
    return { start, end: pre.toString().length }
  }

  /** The address of a visible rectangle on THIS sheet, as a formula spells it. */
  private refFor(a: Pos, b: Pos): string {
    if (this.canvas) return refText(a, b)
    // A dataset formula addresses the FILE's rows and columns (cellformula.ts
    // `tableCellSource`): hidden columns count, and a sorted view's row 1 is
    // not the file's row 1. So the clicked visible cell is translated first.
    const s = this.sheet
    const vis = cols(s)
    const canon = (p: Pos): Pos => {
      const r = this.canonicalRow(p.row)
      const c = s.columns.indexOf(vis[p.col])
      return { row: r < 0 ? rowCount(s) : r, col: c < 0 ? p.col : c }
    }
    return refText(canon(a), canon(b))
  }

  /** Insert (or replace) the pointed-at address. False when nothing is pointable. */
  private pointTo(anchor: Pos, head: Pos, sheet?: { id: string; name: string }): boolean {
    const cell = this.pointable()
    if (!cell) return false
    const c = this.caretIn(cell)!
    const p = this.point && this.point.cell === cell && c.end === this.point.end ? this.point : null
    const start = p ? p.start : c.start
    const end = p ? p.end : c.end
    const ref = sheet ? refText(anchor, head, sheet.name) : this.refFor(anchor, head)
    const text = typedOf(cell), next = text.slice(0, start) + ref + text.slice(end)
    const at = start + ref.length
    this.point = { cell, start, end: at, anchor, head, sheet }
    if (isInput(cell)) { cell.value = next; cell.setSelectionRange(at, at); this.drawPoint(); return true }
    cell.textContent = next
    const node = cell.firstChild ?? cell
    const range = document.createRange()
    range.setStart(node, at)
    range.collapse(true)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
    this.drawPoint()
    return true
  }

  /** The coloured box over the pointed-at range (this sheet only). */
  private drawPoint(): void {
    this.table.querySelector('.dg-point')?.remove()
    const p = this.point
    if (!p || p.sheet) return
    const box: Box = {
      top: Math.min(p.anchor.row, p.head.row), bottom: Math.max(p.anchor.row, p.head.row),
      left: Math.min(p.anchor.col, p.head.col), right: Math.max(p.anchor.col, p.head.col),
    }
    const g = this.canvas ? this.canvasRect(box) : this.datasetRect(box)
    if (!g) return
    const el = document.createElement('div')
    el.className = 'dg-point'
    el.setAttribute('aria-hidden', 'true')
    el.style.cssText = `left:${g.left}px;top:${g.top}px;width:${g.width}px;height:${g.height}px`
    this.table.appendChild(el)
  }

  /** no more pointing from the bar */
  pointed(): void { this.endPoint() }
  private endPoint(): void {
    if (!this.point) return
    this.point = null
    this.table.querySelector('.dg-point')?.remove()
  }

  /**
   * A key pressed inside a cell editor: an arrow while pointable points, and
   * anything else that is not a bare modifier ends the pointing. True when the
   * key was consumed.
   */
  private pointKey(e: KeyboardEvent): boolean {
    const step: Record<string, [number, number]> = {
      ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
    }
    const d = step[e.key]
    if (d && !e.metaKey && !e.ctrlKey && !e.altKey && this.pointable()) {
      e.preventDefault()
      const p = this.point
      const from = p ? p.head : { ...this.sel.cursor }
      const rows = p?.sheet ? Infinity : this.sel.rows
      const colsN = p?.sheet ? Infinity : this.sel.cols
      const next = {
        row: Math.max(0, Math.min(rows - 1, from.row + d[0])),
        col: Math.max(0, Math.min(colsN - 1, from.col + d[1])),
      }
      // over a collapsed group, as the plain arrows go (this sheet's own outline)
      if (!p?.sheet && this.sel.skip) {
        const on = d[0] ? this.sel.skip('row', next.row, d[0] > 0 ? 1 : -1) : this.sel.skip('col', next.col, d[1] > 0 ? 1 : -1)
        if (d[0]) next.row = on >= 0 && on < rows ? on : from.row
        else next.col = on >= 0 && on < colsN ? on : from.col
      }
      this.pointTo(e.shiftKey ? (p?.anchor ?? from) : next, next, p?.sheet)
      return true
    }
    if (!['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) this.endPoint()
    return false
  }

  /** A mousedown anywhere on the body, CAPTURE phase: point instead of commit. */
  private pointMouse(e: MouseEvent): void {
    if (e.button !== 0) return
    const editor = this.pointable()
    if (!editor) return
    const tgt = (e.target as HTMLElement | null)?.closest?.('.dg-cell[data-ci]') as HTMLElement | null
    const rowEl = tgt?.closest<HTMLElement>('.dg-row[data-row]')
    if (!tgt || !rowEl || tgt === editor || !this.table.contains(tgt)) return
    // preventDefault keeps focus (and the caret) in the editor: without it the
    // editor blurs, and blur is a commit.
    e.preventDefault()
    e.stopPropagation()
    const at = (el: HTMLElement, row: HTMLElement): Pos => ({ row: Number(row.dataset.row), col: Number(el.dataset.ci) })
    const pos = at(tgt, rowEl)
    const p = this.point
    const anchor = e.shiftKey && p && !p.sheet ? p.anchor : pos
    this.pointTo(anchor, pos)
    const move = (m: MouseEvent): void => {
      const x = (m.target as HTMLElement | null)?.closest?.('.dg-cell[data-ci]') as HTMLElement | null
      const xr = x?.closest<HTMLElement>('.dg-row[data-row]')
      if (!x || !xr || x === editor) return
      const h = at(x, xr)
      if (this.point && h.row === this.point.head.row && h.col === this.point.head.col) return
      this.pointTo(anchor, h)
    }
    const up = (): void => {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
    }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }

  /**
   * Another sheet's tab, clicked while pointing: `Sheet!A1` goes in and the
   * edit stays open on this sheet. True when the click was consumed.
   */
  pointToSheet(id: string): boolean {
    if (!this.pointable()) return false
    if (id === this.sheetId) return true
    const sh = this.store.doc.sheets.find((x) => x.id === id)
    if (!sh) return false
    return this.pointTo({ row: 0, col: 0 }, { row: 0, col: 0 }, { id, name: sh.name })
  }

  /**
   * Keep keystrokes coming to the grid after an edit closes — and after Find
   * closes.
   *
   * FOCUS LANDS ON THE CURSOR CELL, not on the scroller. Both keep the keyboard
   * working (the key handler is on `document`), but only one of them tells a
   * screen reader WHERE the reader is: focusing the scroller announces "grid"
   * and nothing else, and after a click it announced nothing at all because
   * nothing was focused. The scroller stays as the fallback for the moments the
   * cursor is outside the painted window.
   */
  focusGrid(): void {
    const cur = this.sel.cursor
    const cell = this.cellEl(cur.row, cur.col)
    if (cell) { cell.tabIndex = 0; cell.focus({ preventScroll: true }); return }
    if (this.scroller.tabIndex < 0) this.scroller.tabIndex = 0
    this.scroller.focus({ preventScroll: true })
  }

  /**
   * A printable key over a selected cell starts an edit with that character.
   * Called from the app's keydown handler BEFORE keyToAction, because
   * keyToAction deliberately returns null for bare printable keys so that
   * typing can reach exactly here.
   */
  typeInto(ch: string): boolean {
    if (this.editing || this.cvEditing || this.store.readOnly) return false
    // SPACE ON A CHECKBOX TOGGLES the checkboxes in the selection (Sheets,
    // Excel 365) instead of starting an entry. Only when the cursor cell is
    // one: Space on a text cell still types a space.
    if (ch === ' ' && this.cursorToggleable() && this.toggleChecks()) {
      this.paint(); this.announce()
      return true
    }
    if (this.canvas) {
      const cell = this.cursorCell()
      if (!cell) return true // said why; the key is spent, not lost quietly
      const cur = this.sel.cursor
      this.editCanvas(cur.row, cur.col, cell, ch)
      return true
    }
    // TYPING ON THE APPENDER IS WHAT MAKES IT A ROW. This is the gesture the
    // whole frontier decision is about: click below the numbers, start typing,
    // and a real row appears under the caret instead of the last data cell
    // being silently overwritten. Row and words are one step of undo, as in Excel,
    // and with no words there is no row (`settleRow`).
    if (!this.materialiseCursorRow()) return false
    const vis = cols(this.sheet)
    const col = vis[this.sel.cursor.col]
    if (!col) return false
    const rid = ridAt(this.store, this.sheet, this.sel.cursor.row)
    if (rid < 0) return false
    const cell = this.cellEl(this.sel.cursor.row, this.sel.cursor.col)
    if (!cell) return false
    this.edit(rid, col.id, cell, ch)
    return true
  }

  /** F2 / double-click: edit the existing value rather than replacing it. */
  editActive(): boolean {
    if (this.editing || this.cvEditing) return false
    if (this.canvas) {
      const cell = this.cursorCell()
      if (!cell) return true
      const cur = this.sel.cursor
      this.editCanvas(cur.row, cur.col, cell)
      return true
    }
    // F2 on the appender means the same as typing on it — see `typeInto`.
    if (!this.materialiseCursorRow()) return false
    const vis = cols(this.sheet)
    const col = vis[this.sel.cursor.col]
    const rid = ridAt(this.store, this.sheet, this.sel.cursor.row)
    const cell = this.cellEl(this.sel.cursor.row, this.sel.cursor.col)
    if (!col || rid < 0 || !cell) return false
    this.edit(rid, col.id, cell)
    return true
  }
}

/**
 * What the user typed, under the column's declared type.
 *
 * EXPORTED for find.ts's Replace, which is the same question asked by a
 * different door: a replacement lands in a cell exactly as a typed value does,
 * and a second copy of this coercion is a second set of rules for what "1,200"
 * means in a money column.
 */
export function coerceForColumn(text: string, type: ColumnType): unknown {
  const s = text.trim()
  if (s === '') return null
  if (type === 'number' || type === 'money' || type === 'percent') {
    if (tooLong(s)) return s
    // import.ts's reader, as the spreadsheet kind uses: `£1,234.50`, `(5)`,
    // and `12,5 %` to a German reader all mean what they say, and text that is
    // not a whole number (`12abc`) is kept rather than read as its digits.
    // A `%` divides by 100 in ANY numeric column — `15%` is 0.15 wherever it
    // is typed — and a bare `15` in a percent column stays 15, as before.
    const r = readEntryNumber(spacedNumber(s) ?? s, { prefer: viewerDecimal() })
    return r ? r.n : s                      // keep what they typed rather than silently zeroing
  }
  // (another word is kept, as text in a column of numbers is: `maybe` used to become FALSE without a word)
  if (type === 'bool') return /^(y|yes|true|1|✓)$/i.test(s) ? true : /^(n|no|false|0|✗)$/i.test(s) ? false : s
  // what a cell of a spreadsheet reads as a day or a time is one here, and kept the same way
  if (type === 'date') { const c = coerceInput(undefined, s); return typeof c?.v === 'string' && c.format ? c.v : s }
  return s
}

/**
 * What committing `typed` into one dataset cell writes — or why it may not.
 *
 * THE ONE SPELLING of a dataset cell entry. The in-cell editor and the record
 * card (recordcard.ts) both commit through here, so "1,200" in a money column,
 * a `reject` rule's refusal sentence and "typing over a formula removes it"
 * cannot mean one thing in the grid and another in the card. Pure: the caller
 * hands `patches` to `store.runEdit(key, …)` and closes the run, which is what
 * makes each entry one undo step.
 */
export type DatasetWrite = { refused: string } | { key: string; patches: Patch[] }

/** What `typed` means in `col`: its type's reading, and `1:30:00` in a duration. */
const typedValue = (typed: string, col: Column): unknown =>
  (col.kind === 'duration' ? parseDuration(typed) : null) ?? plainNumber(col, typed) ?? coerceForColumn(typed, col.type)

export function datasetWrite(s: TableSheet, col: Column, rid: number, typed: string): DatasetWrite {
  if (!isFormula(typed)) {
    const rule = columnRule(col)
    if (rule && rule.on === 'reject') {
      const why = violationOf(rule, typedValue(typed, col))
      if (why !== null) return { refused: why }
    }
  }
  const key = `${col.id}:${rid}`
  const had = s.cells?.[key]
  if (isFormula(typed)) {
    // A formula rides on the cell OVERRIDE (`CellOverride.f`), which the
    // format reserved for exactly this. The stored value is left alone:
    // the document holds the expression and the number is derived, so a
    // file can never carry a result that disagrees with its own formula.
    return { key, patches: [{ op: 'setOverrides', sheet: s.id, keys: [key], v: [{ ...(had ? withoutContent(had) : null), f: typed }] }] }
  }
  return { key, patches: valuePatches(s, col, rid, typedValue(typed, col)) }
}

/** for the bar at the bottom: grouped, and with the digits that a cell would show */
/** what a chip has beside its words: its padding, and the 4px that it keeps from the edge (datavalid.css) */
const CHIP = 20
/** a border of the cell's own on its left is one more than the grid's */
const edgeRoom = (border: unknown): number => (typeof border === 'string' && border.includes('l') ? 1 : 0)
const fmtNum = (n: number): string => {
  // (eleven digits, and never less than the cents)
  const whole = Math.abs(n) < 1 ? 1 : Math.floor(Math.log10(Math.abs(n))) + 1, plain = !Number.isFinite(n) || n === 0 || (Math.abs(n) >= 1e-4 && Math.abs(n) < 1e15)
  return plain ? new Intl.NumberFormat(undefined, { maximumFractionDigits: Number.isFinite(n) ? Math.max(2, Math.min(10, 11 - whole)) : 2 }).format(n) : generalText(n)
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const isInput = (el: HTMLElement): el is HTMLTextAreaElement => el.tagName === 'TEXTAREA'
/** a text of several lines, in the editor of a cell: it is as tall as they are */
const lined = (cell: HTMLElement): void => {
  const text = cell.textContent ?? ''
  if (text.includes('\n')) cell.classList.add('dg-lines'); else cell.classList.remove('dg-lines')
  // (a browser has no place for the caret after a line break that is the last thing there; a <br> is no text)
  if (text.endsWith('\n') && cell.lastChild?.nodeName !== 'BR') cell.append(document.createElement('br'))
}
/** what is in the editor: a cell of the grid, or the formula bar */
const typedOf = (el: HTMLElement): string => (isInput(el) ? el.value : el.textContent ?? '')
/** one row of what was copied; `up`: see `clip` */
type ClipLine = Array<{ v: unknown; f?: string; up?: number; dress?: Dress; note?: NoteAlong }>
/** The note of a copied cell, and where it was: a cell by its name, or `column:row` of a table. */
interface NoteAlong { text: string; at: { sheet: string; name: string; table: boolean } }
/** What becomes of the note of a cell: its text, or none. */
type NoteMoves = Map<string, { sheet: string; key: string; table: boolean; note: string | null }>
/** In a dataset the column says how a number is shown, and a cell's own format would say nothing. */
const ofTable = (d: Dress | undefined): Dress | undefined => { if (!d) return d; const { format: _f, check: _c, link: _l, ...look } = d; return look }
