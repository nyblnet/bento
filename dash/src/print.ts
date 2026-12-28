// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Print and PDF export — the whole view on paper, not the window.
//
// WHY THIS IS NOT A STYLESHEET. The grid is WINDOWED (grid.ts): forty-odd rows
// of a five-thousand-row sheet exist in the DOM at any moment, and the two
// spacer rows that hold the scrollbar honest hold nothing a printer can read.
// A `@media print` block over that surface prints whatever happened to be
// scrolled into view and omits the rest — and it omits it INVISIBLY, because
// the page that comes out has a header row, a body and a totals line and looks
// finished. A spreadsheet that quietly drops rows is a wrong answer wearing a
// right answer's clothes, which is the failure this whole application exists to
// refuse. So printing builds a SECOND, un-windowed rendering of the view and
// prints that.
//
// ═══ WHAT THE PRINTOUT IS OF ═════════════════════════════════════════════════
//
// THE VIEW VECTOR, and nothing else. `store.order[sheetId]` is the single
// source of truth for which rows are showing and in what order (store.ts
// `view()`); the footer totals, the chart, Find and the status bar all read it.
// A printout that read `sheet.rids` instead would disagree with every one of
// them the moment somebody filtered — and it would disagree in the direction
// that hands a reader rows they had just excluded. So the row loop indexes
// `order`, the totals pass `order` to the same `aggregate` the footer calls,
// and the caption is `viewStatusText`, which is the exact sentence in the
// status bar. Three readouts, one function each, no second opinion.
//
// This is also why print takes the grid's `computed` map rather than
// recalculating behind it: a formula column is derived, and two derivations of
// one column is how the paper and the screen start to differ.
//
// ═══ THE WIDE-SHEET ANSWER ═══════════════════════════════════════════════════
//
// A column must never be silently clipped off the right edge — that is the same
// class of loss as the missing rows, and worse, because a clipped column takes
// its heading with it and the page looks complete. Two answers exist and
// `planColumns` uses BOTH, in this order:
//
//   1. SHRINK, but only as far as reading survives. Everything scales from one
//      number, applied to the emitted widths and font size — never a CSS
//      `transform`, which paginates as one unbreakable box and would slice the
//      table at the first page boundary. `MIN_SCALE` is 0.7 because the base
//      type is 11px: 70% is 7.7px, a shade under 6pt, and a shrink past that
//      is not reading, it is evidence that the page was the wrong shape.
//   2. CONTINUE ON LATER PAGES. Past the floor the columns are split into
//      BLOCKS, each block a whole table of its own with the full row set, its
//      own repeated header and its own totals — and each carrying the row
//      gutter and the sheet's FROZEN columns again, so a continuation page can
//      still be read against its labels. Every block is captioned "Columns
//      9–14 of 22", so a reader holding page 40 knows what they are holding.
//
// The invariant, which the rig pins: every visible column appears in at least
// one block, and no block is wider than the page. Nothing is ever dropped and
// nothing ever runs off the edge.
//
// ═══ PAGINATION IS THE BROWSER'S ════════════════════════════════════════════
//
// Rows are not paginated here. `thead { display: table-header-group }` is what
// repeats a column header on every page, and it is the ONLY mechanism that
// gets it right across engines; hand-cut pages of N rows each are wrong the
// moment a row wraps, a printer's margins differ or the reader picks a
// different paper size in the system dialog. What this file owns is that the
// row set is COMPLETE and the columns FIT; where the paper is torn is the
// renderer's job, helped by `break-inside: avoid` on every row.
//
// The totals row is the last row of `<tbody>`, deliberately NOT a `<tfoot>`:
// a footer group repeats on every page, and a page-3-of-40 line reading
// "SUM £4,182,900" under a partial column of numbers is a total of something
// nobody asked for.
//
// ═══ WHAT IS NOT HERE ════════════════════════════════════════════════════════
//
// No page numbers BY DEFAULT. A sheet's own PAGE SETUP (pagesetup.ts) can
// carry an Excel header and footer — `Page &P of &N` — and those print through
// `@page` margin boxes on a NAMED page per sheet: Chromium paints margin boxes,
// `counter(page)` and `counter(pages)` since M131 (the build this ships against
// is far past it, and the browser rig reads the numbers back out of a real
// PDF). An engine without margin boxes prints the sheet without them, which is
// what every engine did before. Without a setup the system print dialog's own
// headers and footers remain where page numbers come from, and the Print
// dialog says so.
//
// WHAT THE PAGE HEADER DOES CARRY, on every page rather than once per sheet:
// the sheet name, the workbook title, the view sentence and the DATE. It is
// the first row of the `<thead>`, which is to say it repeats by the same
// `table-header-group` mechanism that repeats the column names — Excel's "rows
// to repeat at top", built out of the one thing that works across engines.
// A caption in a `<div>` above the table, which is what this used to be,
// appears on page one and is never seen again.
//
// Table-sheet per-cell colours (`CellOverride.color/bg/bold`) are NOT painted,
// because the grid does not paint them either (grid.ts's table path applies
// conditional formats only). Printing something the screen does not show is the
// same defect as printing less than the screen shows, pointed the other way.
// Spreadsheet cells DO carry theirs, because there the grid paints them.
//
// Everything down to `openPrintDialog` is pure and DOM-free, which is what
// `scripts/test-dash-print.ts` drives: the row completeness, the column
// planning and the totals arithmetic are all decisions, and a decision checked
// by eye in a print preview is a decision nobody checks twice.

import './print.css'
import { printedCharts, type PrintedChart } from './sheetchartprint.ts'
import { t } from './i18n.ts'
import { averaged, formatValue, alignFor, typeLabel } from './format.ts'
import { readCell, type Store } from './store.ts'
import { hiddenSet, readFrozen } from './rowcol.ts'
import { outlineOf, runAt } from './outline.ts'
import { hiddenRows } from './sheetfilter.ts'
import { colToLetters } from './a1.ts'
import { isErr, type Vec } from './formula.ts'
import { seenColumns } from './seencolumns.ts'
import { cfNamedCols, evaluateRules, type CellStyle } from './condfmt.ts'
import { safeColor } from './color.ts'
import {
  aggregate, NO_TOTAL, canvasAlign, canvasKey, canvasShown, canvasUsed, viewStatusText,
  type TotalSpec,
} from './grid.ts'
import { cellKey, recalcWorkbook, workbookSources } from './cellformula.ts'
import { faceCss, heightFor, heightsOf } from './fonts.ts'
import { CellStyles, rulesOf } from './cellrules.ts'
import { inRoom, type OnPaper } from './roomfor.ts'
import { isHiddenByMerge, mergeAt, mergesOf } from './merge.ts'
import { flattenPlaced } from './tableize.ts'
import type {
  CanvasCell, CanvasSheet, Column, DashDoc, Sheet, TableSheet,
} from './model.ts'
import {
  fitsToPages, marginBoxCss, parseArea, parseTitleRows, readPageSetup, type PageSetup,
} from './pagesetup.ts'

// --- paper -------------------------------------------------------------------

export interface Paper {
  id: string
  label: string
  /** millimetres, PORTRAIT — orientation swaps them at use */
  w: number
  h: number
}

/** The two everybody has, plus the one a wide model actually wants. */
export const PAPERS: readonly Paper[] = [
  { id: 'a4', label: 'A4', w: 210, h: 297 },
  { id: 'letter', label: 'Letter', w: 215.9, h: 279.4 },
  // US Legal — Excel's third paper, and what a long ledger is printed on.
  { id: 'legal', label: 'Legal', w: 215.9, h: 355.6 },
  { id: 'a3', label: 'A3', w: 297, h: 420 },
] as const

/**
 * Millimetres of margin on every edge, by choice. 10mm is the floor: under it
 * consumer printers clip, and a margin that loses the last column is the same
 * defect as a column planner that drops one.
 *
 * The choice is real work rather than decoration — `pageBox` shrinks with it,
 * so a narrow margin puts more columns in a block, changes the shrink factor
 * and moves the page estimate. It is the one knob a reader has when a sheet is
 * one column wider than the paper.
 */
export const MARGINS: Readonly<Record<string, number>> = {
  narrow: 10, normal: 12, wide: 20,
}

/** The default, and the number the `@page` rule used to be fixed at. */
export const MARGIN_MM = MARGINS.normal

/** CSS px per millimetre: 96 dpi over 25.4mm to the inch, which is the pixel
 *  the `@page` box is measured in whatever the printer's real dots are. */
export const PX_PER_MM = 96 / 25.4

export type Orientation = 'portrait' | 'landscape'
/** How a sheet wider than the paper is dealt with — see the header. */
export type WideMode = 'auto' | 'fit' | 'split'
export type Scope = 'sheet' | 'workbook'
export type MarginChoice = 'narrow' | 'normal' | 'wide'

export interface PrintOptions {
  paper: string
  orientation: Orientation
  wide: WideMode
  scope: Scope
  margin: MarginChoice
  /** the repeating page header — see `captionRow` */
  header: boolean
}

export const DEFAULT_OPTIONS: PrintOptions = {
  paper: 'a4', orientation: 'landscape', wide: 'auto', scope: 'sheet',
  // The header defaults ON because the caption it replaces was unconditional:
  // a printout that lost its sheet name in an upgrade is a regression, not a
  // new default.
  margin: 'normal', header: true,
}

const marginOf = (o: PrintOptions): number => MARGINS[o.margin] ?? MARGIN_MM

const paperOf = (id: string): Paper => PAPERS.find((p) => p.id === id) ?? PAPERS[0]

/** The printable box, in CSS px. */
export function pageBox(opts: PrintOptions): { w: number; h: number } {
  const p = paperOf(opts.paper)
  const w = opts.orientation === 'landscape' ? p.h : p.w
  const h = opts.orientation === 'landscape' ? p.w : p.h
  const m = marginOf(opts)
  return {
    w: (w - m * 2) * PX_PER_MM,
    h: (h - m * 2) * PX_PER_MM,
  }
}

// --- geometry ----------------------------------------------------------------

/** Base metrics at scale 1. Denser than the screen: paper has no scrollbar and
 *  a row you can see all of is worth more than a row you can click. */
const FONT_PX = 11
/** print.css's */
const PRINT_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const ROW_H = 18
const HEAD_H = 24
/** The row-number gutter. Narrower than the grid's 52px — no selection to show. */
const GUTTER_W = 34
const _GUTTER_W = GUTTER_W
/** Per-row border allowance (px, unscaled) in the fit-to-height arithmetic:
 *  a collapsed 0.5px rule does not shrink with the type. */
const ROW_RULE = 0.6
/** The sheet caption block above each table, for the page-count estimate. */
const CAPTION_H = 46

/**
 * How far the type may shrink before splitting is the better answer.
 * 0.7 × 11px is 7.7px, a shade under 6pt. See the header.
 */
export const MIN_SCALE = 0.7

/** A column width safe to compute with — `Column.w` is `unknown` in a file.
 *  preview.ts's `colW`, and for the same reason: one NaN reaches the layout
 *  and takes the whole printout with it. */
const colW = (c: Column): number =>
  typeof c.w === 'number' && Number.isFinite(c.w)
    ? Math.min(600, Math.max(40, Math.round(c.w)))
    : 130

/** A spreadsheet column's width. `cols` is keyed by LETTER (model.ts). */
const canvasColW = (s: CanvasSheet, ci: number): number => {
  const v = s.cols?.[colToLetters(ci)]
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(600, Math.max(24, Math.round(v)))
    : 100
}

/** (a number or a day has the width that it was measured with, roomfor.ts) */
const noKern = (v: unknown): string => (typeof v === 'number' || (typeof v === 'string' && /\d/.test(v)) ? 'font-kerning:none;' : '')

type High = { rows: Record<string, number> }
/** The heights of a sheet that is printed. A cell merged over several rows is printed in the first one, which has to be high enough for its letters. */
function onPaper(sheet: CanvasSheet): High {
  const high = heightsOf(sheet)
  for (const m of mergesOf(sheet)) if (m.r1 > m.r0) {
    const k = String(m.r0 + 1), own = Math.min(heightFor(sheet.cells[canvasKey(m.r0, m.c0)], 1), Array.from({ length: Math.min(40, m.r1 - m.r0 + 1) }, (_, i) => high.rows[String(m.r0 + 1 + i)] ?? GRID_ROW_H).reduce((a, b) => a + b, 0))
    if (own > (high.rows[k] ?? GRID_ROW_H)) high.rows[k] = own
  }
  return high
}
const canvasRowH = (s: High, r: number): number => {
  const v = s.rows?.[String(r + 1)]
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(400, Math.max(10, Math.round(v)))
    : ROW_H
}

/** The height on paper of what covers `at` on screen, row by row. */
function paperHeight(s: High, at: { r: number; dy: number; h: number }): number {
  let out = 0
  for (let r = at.r, y = at.dy, left = at.h; left > 0 && r < 1048576; r++, y = 0) {
    const own = Number(s.rows?.[String(r + 1)]), on = own > 0 ? own : GRID_ROW_H, take = Math.min(left, Math.max(0, on - y))
    out += take * canvasRowH(s, r) / on
    left -= take
  }
  return out
}
const GRID_ROW_H = 20 // grid.ts
const FAR_ROWS = 2000, FAR_COLS = 200

export interface ColumnPlan {
  /** One multiplier for every emitted width and font size. Never a transform. */
  scale: number
  /** Column INDEXES (into the visible column list) per printed block. */
  blocks: number[][]
  /** Frozen columns repeated on continuation blocks, if they were cheap enough. */
  repeated: number[]
}

/**
 * Fit `widths` into `avail`, by shrinking, splitting, or both.
 *
 * PURE, and the reason the wide-sheet promise is checkable at all: the two
 * things that must hold — every column placed, no block wider than the page —
 * are properties of this return value and of nothing else.
 *
 * `keep` is the frozen-column prefix. It is repeated on every continuation
 * block so a page of numbers still has its labels, but only while it costs
 * under `KEEP_BUDGET` of the page: past that the repetition IS the page and
 * the reader is worse off than with bare numbers.
 */
const KEEP_BUDGET = 0.4

/** Slack (px) on every "does it fit" comparison. A fit-to-pages scale is
 *  computed as `avail / natural`, and `natural * that` can come back one ulp
 *  over `avail` — which, without slack, demoted a fitted sheet to `split`
 *  and pushed its last column onto a page of its own. A thousandth of a
 *  pixel is invisible on paper and far above float noise. */
const FIT_EPS = 1e-3

export function planColumns(
  widths: number[], avail: number, mode: WideMode, keep: number[] = [],
  /** PAGE SETUP: `gutter` 0 when row headings are off; `scale` a scale the
   *  sheet's own setup chose (custom % or fit-to-pages), which replaces the
   *  mode's — blocks are then cut at that scale, as `split` cuts at 1. */
  o: { gutter?: number; scale?: number } = {},
): ColumnPlan {
  const all = widths.map((_, i) => i)
  if (!widths.length) return { scale: 1, blocks: [[]], repeated: [] }
  const GUTTER_W = o.gutter ?? _GUTTER_W
  const sum = (list: number[]): number =>
    list.reduce((n, i) => n + widths[i], 0)
  const natural = GUTTER_W + sum(all)
  if (o.scale !== undefined && Number.isFinite(o.scale) && o.scale > 0) {
    if (natural * o.scale <= avail + FIT_EPS) return { scale: o.scale, blocks: [all], repeated: [] }
    mode = 'split'
  }

  if (natural <= avail + FIT_EPS && mode !== 'split') return { scale: 1, blocks: [all], repeated: [] }
  if (mode === 'fit') {
    // Asked for one page wide, and no floor: the reader said so. Still never
    // clipped — the scale is exact, so the last column lands on the paper.
    return { scale: Math.min(1, avail / natural), blocks: [all], repeated: [] }
  }

  // AUTO shrinks to the floor first and splits only if that was not enough.
  // SPLIT never shrinks: the reader asked for actual size.
  const scale = mode === 'split'
    ? (o.scale !== undefined && Number.isFinite(o.scale) && o.scale > 0 ? o.scale : 1)
    : Math.max(MIN_SCALE, Math.min(1, avail / natural))
  if (mode === 'auto' && natural * scale <= avail + FIT_EPS) {
    return { scale, blocks: [all], repeated: [] }
  }

  // Blocks, measured at the chosen scale.
  const keepSet = new Set(keep.filter((i) => i >= 0 && i < widths.length))
  const repeated = sum([...keepSet]) * scale <= avail * KEEP_BUDGET
    ? [...keepSet].sort((a, b) => a - b)
    : []
  const fixed = (GUTTER_W + sum(repeated)) * scale

  const blocks: number[][] = []
  let cur: number[] = []
  let width = GUTTER_W * scale
  for (const i of all) {
    const w = widths[i] * scale
    // A repeated column rides every block; it must not also be placed on its
    // own, or it would print twice on the block it belongs to.
    if (repeated.includes(i)) continue
    if (cur.length && width + w > avail + FIT_EPS) {
      blocks.push(cur)
      cur = []
      width = fixed
    }
    cur.push(i)
    width += w
  }
  if (cur.length) blocks.push(cur)
  if (!blocks.length) blocks.push([])

  // Put the repeated columns back at the head of every block, in column order.
  const withKeep = blocks.map((b) => [...repeated, ...b].sort((a, b2) => a - b2))

  // THE LAST GUARANTEE. One column can be wider than the page all by itself —
  // a 600px note column on portrait A4 — and a block holding it would print
  // off the edge. Nothing may be clipped, so the whole job shrinks until the
  // widest block fits. Rare, deliberate, and it is why the promise is
  // unconditional.
  let widest = 0
  for (const b of withKeep) widest = Math.max(widest, GUTTER_W + sum(b))
  const fitted = widest * scale <= avail ? scale : avail / widest
  return { scale: fitted, blocks: withKeep, repeated }
}

// --- reading a sheet ----------------------------------------------------------

/**
 * One sheet as the reader is seeing it.
 *
 * `order` is `store.order[sheet.id]` verbatim — null/undefined means "no filter
 * and no sort", which is not the same as an empty view and must not be confused
 * with one.
 */
export interface SheetView {
  sheet: Sheet
  order?: number[] | null
  /** the grid's formula columns, or freshly recalculated for an off-screen sheet */
  computed?: Map<string, Vec>
  /** per-cell formula results, keyed `cellKey(canonicalRow, columnIndex)` */
  cellValues?: ReadonlyMap<string, unknown>
  /** the charts that sit on a spreadsheet, drawn */
  charts?: PrintedChart[]
  /** the status bar's own sentence about this view */
  status?: string
}

const rowsOf = (s: TableSheet): number => s.rids.reduce((n, [, c]) => n + c, 0)

/** Canonical row index → rid, expanded ONCE. The row loop then indexes it. */
function expandRids(sheet: TableSheet): number[] {
  const out: number[] = []
  for (const [start, count] of sheet.rids) {
    for (let i = 0; i < count; i++) out.push(start + i)
  }
  return out
}

const hasCellFormulas = (sheet: Sheet): boolean => {
  if (sheet.kind === 'table') {
    const cells = (sheet as TableSheet).cells
    for (const k in cells) if (typeof cells[k]?.f === 'string' && cells[k]!.f !== '') return true
    return false
  }
  if (sheet.kind === 'canvas') {
    const cells = (sheet as CanvasSheet).cells
    for (const k in cells) if (typeof cells[k]?.f === 'string' && cells[k]!.f !== '') return true
  }
  return false
}

/**
 * The views to print, assembled from the store.
 *
 * DOM-FREE, so the rig drives the same path the button does. `shown` supplies
 * the grid's already-computed formula columns for the sheet on screen: the grid
 * has them, they cost a full pass to rebuild, and a second derivation of one
 * column is how the paper and the screen start to disagree.
 */
export function collectViews(
  store: Store,
  scope: Scope,
  shown: { id: string; computed?: Map<string, Vec> } | null,
): SheetView[] {
  // a placed table prints where it sits, not on a page of its own
  const doc = flattenPlaced(store.doc).doc
  const wanted = (doc.sheets ?? []).filter((s) =>
    (s.kind === 'table' || s.kind === 'canvas')
    && (scope === 'workbook' || s.id === shown?.id))

  // Column formulas first: the cell-formula pass reads them for `=B4*Margin`.
  const computed = new Map<string, Map<string, Vec>>()
  for (const s of wanted) {
    if (s.kind !== 'table') continue
    const table = s as TableSheet
    if (shown && s.id === shown.id && shown.computed) { computed.set(s.id, shown.computed); continue }
    if (!table.columns.some((c) => c.formula || c.kind) && !Object.keys(table.cells ?? {}).length) continue
    // (from the workbook itself: a table this one links to may be cells by now)
    // Links, lookups and rollups are derived too: their stored vectors hold ids
    // or nothing. Never throws: a broken expression is an error VALUE in a cell, and a
    // printout is not the place to discover the engine can decline.
    try {
      computed.set(s.id, seenColumns(store.doc, table))
    } catch { /* the column prints from its stored data, which is honest */ }
  }

  // Per-cell formulas are a WORKBOOK graph (`=Sales!C2`), so they are computed
  // once for the file rather than once per sheet — the same call main.ts makes
  // for the promote bridge.
  let cells: Map<string, { values: ReadonlyMap<string, unknown> }> | null = null
  if ((doc.sheets ?? []).some(hasCellFormulas)) {
    try {
      cells = recalcWorkbook(
        workbookSources(doc, (tb) => computed.get(tb.id)),
        doc.modified,
      ) as unknown as Map<string, { values: ReadonlyMap<string, unknown> }>
    } catch { cells = null }
  }

  return wanted.map((sheet) => {
    const order = store.order[sheet.id] ?? null
    const status = sheet.kind === 'table'
      ? viewStatusText(order ? order.length : null, rowsOf(sheet as TableSheet), [])
      : ''
    return {
      sheet,
      order,
      computed: computed.get(sheet.id),
      cellValues: cells?.get(sheet.id)?.values,
      ...(sheet.kind === 'canvas' ? { charts: printedCharts(store.doc, store.doc.sheets.find((x) => x.id === sheet.id) as CanvasSheet, (at) => paperHeight(onPaper(sheet as CanvasSheet), at)) } : {}),
      status,
    }
  })
}

// --- markup ------------------------------------------------------------------

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * A colour safe to put in a `style` attribute. preview.ts's `cssColor`, and the
 * same reason: conditional-format and cell colours are author data, an
 * attribute is CSS, and `;` and `}` are what matter there rather than `<`.
 * The rule itself lives in color.ts, which depends on nothing.
 */
export function styleColor(v: unknown): string | null {
  return safeColor(v)
}

const AGG_LABEL: Record<string, string> = {
  sum: 'SUM', avg: 'AVG', count: 'COUNT', min: 'MIN', max: 'MAX',
}
Object.setPrototypeOf(AGG_LABEL, null) // (a word of the document is looked up in it)

const nf = (n: number): string => n.toLocaleString()

/** One `<td>`'s inline style, from a conditional format. */
function cellStyle(cf: CellStyle | null | undefined): string {
  if (!cf) return ''
  let out = ''
  const bg = styleColor(cf.bg)
  const fg = styleColor(cf.color)
  if (bg) out += `background:${bg};`
  if (fg) out += `color:${fg};`
  if (cf.bold) out += 'font-weight:600;'
  if (cf.italic) out += 'font-style:italic;'
  return out
}

interface Metrics {
  scale: number
  font: number
  row: number
  head: number
  gutter: number
}

const r2 = (n: number): number => Math.round(n * 100) / 100

/** `tight`: the scale is a PAGE SETUP's (fit to pages, a custom %), so the
 *  legibility floors go — the author asked for this size, and a floor would
 *  push a sheet fitted to one page onto two. `gutter` 0: headings are off. */
const metricsFor = (scale: number, tight = false, gutter = GUTTER_W): Metrics => tight
  ? {
    scale,
    font: Math.max(1, Math.round(FONT_PX * scale * 10) / 10),
    row: r2(ROW_H * scale),
    head: r2(HEAD_H * scale),
    gutter: gutter ? r2(gutter * scale) : 0,
  }
  : {
    scale,
    font: Math.round(FONT_PX * scale * 10) / 10,
    row: Math.max(9, Math.round(ROW_H * scale)),
    head: Math.max(12, Math.round(HEAD_H * scale)),
    gutter: gutter ? Math.max(16, Math.round(GUTTER_W * scale)) : 0,
  }

/**
 * One sheet's print settings: the job's options with the sheet's own page
 * setup laid over them field by field (`resolveSetup`).
 */
export interface Effective {
  opts: PrintOptions
  setup: PageSetup
  box: { w: number; h: number }
  grid: boolean
  headings: boolean
}

/**
 * The sheet's `pageSetup` over the dialog's options. A field the sheet sets
 * wins — it is the author's, and it travels with the file the way Excel's
 * Page Setup does; a field it does not set is the reader's choice. The scope
 * and the caption header are always the reader's: they are about this job.
 */
export function resolveSetup(opts: PrintOptions, raw: unknown): Effective {
  const setup = readPageSetup(raw)
  const o: PrintOptions = {
    ...opts,
    paper: setup.paper ?? opts.paper,
    orientation: setup.orientation ?? opts.orientation,
    margin: setup.margins ?? opts.margin,
  }
  return {
    opts: o, setup, box: pageBox(o),
    grid: setup.gridlines !== false,
    headings: setup.headings !== false,
  }
}

/**
 * The column plan for one sheet under its setup.
 *
 * `body` is the unscaled height of the rows plus the column heading row, and
 * `rows` how many rows that is — the fit-to-height arithmetic needs both,
 * because a collapsed border does not shrink with the type (`ROW_RULE`).
 */
function planFor(
  eff: Effective, widths: number[], keep: number[], rows: number, body: number,
): ColumnPlan & { tight: boolean } {
  const gutter = eff.headings ? GUTTER_W : 0
  const ps = eff.setup
  if (fitsToPages(ps)) {
    const fw = ps.fitWidth ?? 0
    const fh = ps.fitHeight ?? 0
    const natW = gutter + widths.reduce((n, w) => n + w, 0)
    let s = 1
    if (fw > 0 && natW > 0) s = Math.min(s, (fw * eff.box.w) / natW)
    if (fh > 0 && body > 0) {
      const fixed = (eff.opts.header ? CAPTION_H : 0) + (rows + 2) * ROW_RULE
      // 3% slack for the renderer's own rounding: a sheet "fitted" to one
      // page that spills one row onto a second has failed at the one thing
      // it was asked to do.
      s = Math.min(s, Math.max(0.01, ((fh * eff.box.h) * 0.97 - fixed) / body))
    }
    return { ...planColumns(widths, eff.box.w, 'split', keep, { gutter, scale: s }), tight: true }
  }
  if (ps.scale !== undefined) {
    return { ...planColumns(widths, eff.box.w, 'split', keep, { gutter, scale: ps.scale / 100 }), tight: true }
  }
  return { ...planColumns(widths, eff.box.w, eff.opts.wide, keep, { gutter }), tight: false }
}

/** The `<section>` attributes for one printed block: its named page, and the
 *  vertical centring when the block fits on one page. */
function sectionOpen(eff: Effective, page: string, height: number): string {
  let st = page ? `page:${page};` : ''
  if (eff.setup.centerV && height <= eff.box.h) {
    st += `display:flex;flex-direction:column;justify-content:center;min-height:${Math.floor(eff.box.h - 4)}px;`
  }
  return `<section class="dxpr-sheet"${st ? ` style="${st}"` : ''}>`
}

/** The `<table>` class and style for one block. */
function tableOpen(eff: Effective, extraClass: string, width: number, font: number): string {
  const cls = `dxpr-t${extraClass}${eff.grid ? '' : ' dxpr-nogrid'}`
  const centre = eff.setup.centerH ? 'margin-left:auto;margin-right:auto;' : ''
  return `<table class="${cls}" style="width:${width}px;font-size:${font}px;${centre}">`
}

/** The caption over one table: sheet name, what the view is, which columns. */
function caption(
  doc: DashDoc, name: string, status: string, block: string, when?: string,
): string {
  const bits = [status, block].filter(Boolean).join('  ·  ')
  return `<div class="dxpr-cap">` +
    `<span class="dxpr-name">${esc(name || t('(untitled sheet)'))}</span>` +
    `<span class="dxpr-title">${esc(doc.title || '')}</span>` +
    (bits ? `<span class="dxpr-view">${esc(bits)}</span>` : '') +
    (when ? `<span class="dxpr-when">${esc(when)}</span>` : '') +
    `</div>`
}

/**
 * The date on the printout, in the VIEWER's locale.
 *
 * Taken from an argument rather than from `new Date()` inside the builder, so
 * `buildPrintable` stays a pure function of its inputs: a rig that could not
 * pin the date could not assert on the markup at all, and a printout is not the
 * place to discover the one impure line.
 */
const safeDate = (d: Date): string => {
  try { return d.toLocaleDateString() } catch { return d.toISOString().slice(0, 10) }
}
const safeTime = (d: Date): string => {
  try { return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) } catch { return d.toISOString().slice(11, 16) }
}

const stamp = (when: Date): string => {
  try {
    return when.toLocaleString(undefined,
      { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch { return when.toISOString().slice(0, 16).replace('T', ' ') }
}

/**
 * THE PAGE HEADER: the caption, as the first row of the `<thead>`.
 *
 * That one move is the whole of "repeat rows at top". A `<div>` above the table
 * prints once, on the page the table starts on; a `<thead>` row prints on every
 * page the table reaches, by the same `table-header-group` rule that repeats
 * the column names, which is the only mechanism that behaves across engines
 * (see the file header). So page 27 of a budget now names the sheet, the
 * workbook, the view it is a view OF, and the day it was printed.
 *
 * It is a `th` spanning the whole table because a header row that did not span
 * would be laid out against the column widths and hyphenate the workbook title
 * into the row-number gutter.
 */
function captionRow(cols: number, inner: string, gutter = true): string {
  return `<tr class="dxpr-caprow"><th colspan="${cols + (gutter ? 1 : 0)}">${inner}</th></tr>`
}

/** "Columns 9–14 of 22", or '' when the sheet fitted in one block. */
const blockLabel = (from: number, to: number, total: number, split: boolean): string =>
  split ? t('Columns {from}–{to} of {total}', { from: from + 1, to: to + 1, total }) : ''

/**
 * A dataset sheet, as one table per column block.
 *
 * THE ROW LOOP IS THE POINT. It runs the whole view vector, once per block,
 * with no window anywhere in it.
 */
function tableMarkup(
  doc: DashDoc, view: SheetView, eff: Effective, page: string, when: string,
): { html: string; rows: number; blocks: number } {
  const opts = eff.opts
  const sheet = view.sheet as TableSheet
  const hidden = hiddenSet(sheet)
  const vis = sheet.columns.filter((c) => !hidden.has(c.id))
  const all = rowsOf(sheet)
  const order = view.order ?? null
  const n = order ? order.length : all

  if (!vis.length || !n) {
    return {
      html: `${sectionOpen(eff, page, Infinity)}${opts.header ? caption(doc, sheet.name, view.status ?? '', '', when) : ''}` +
        `<p class="dxpr-empty">${esc(t('Nothing to print — this sheet is empty.'))}</p></section>`,
      rows: 0, blocks: 1,
    }
  }

  const plan = planFor(
    eff, vis.map(colW),
    // The frozen columns are the sheet's own answer to "which columns must stay
    // in view when the rest scrolls away", so they are the right ones to repeat
    // when the rest goes onto another page.
    Array.from({ length: Math.min(readFrozen(sheet).cols, vis.length) }, (_, i) => i),
    n + (sheet.totals ? 1 : 0), (n + (sheet.totals ? 1 : 0)) * ROW_H + HEAD_H,
  )
  const m = metricsFor(plan.scale, plan.tight, eff.headings ? GUTTER_W : 0)
  const g = eff.headings
  const cw = (w: number): number => (plan.tight ? r2(w * m.scale) : Math.round(w * m.scale))
  const paper: OnPaper = { px: m.font, font: PRINT_FONT }
  const blockH = (opts.header ? CAPTION_H : 0) + m.head + (n + (sheet.totals ? 1 : 0)) * (m.row + ROW_RULE)
  const rids = expandRids(sheet)

  // Conditional formats over the WHOLE column, exactly as the grid evaluates
  // them: a colour scale needs the real min and max, so evaluating only the
  // rows the filter leaves would recolour the same data on every click.
  const styles = new Map<string, Array<CellStyle | null>>()
  const rules = (sheet as unknown as { condfmt?: Record<string, unknown[]> }).condfmt
  if (rules) {
    const colVals = (c: Column): unknown[] => {
      const comp = view.computed?.get(c.id)
      const vals: unknown[] = new Array(all)
      for (let i = 0; i < all; i++) vals[i] = comp ? comp[i] : readCell(sheet.data[c.id], i)
      return vals
    }
    // formula rules bind the other columns by name, hidden ones included —
    // exactly as the grid does
    const named = cfNamedCols(sheet, rules, colVals)
    for (const c of vis) {
      const rs = rules[c.id]
      if (!Array.isArray(rs) || !rs.length) continue
      try {
        styles.set(c.id, evaluateRules(rs as never, colVals(c), named))
      } catch { /* a rule this build cannot run leaves the column plain */ }
    }
  }

  /** The grid's own precedence: cell formula, then column formula, then a hand
   *  override, then the stored value (grid.ts `paint`). */
  const valueAt = (c: Column, ci: number, r: number, rid: number): unknown => {
    if (view.cellValues) {
      const k = cellKey(r, ci)
      if (view.cellValues.has(k)) return view.cellValues.get(k)
    }
    const comp = view.computed?.get(c.id)
    if (comp) return comp[r]
    const over = sheet.cells?.[`${c.id}:${rid}`]
    if (over && 'v' in over) return over.v
    return readCell(sheet.data[c.id], r)
  }

  const out: string[] = []
  const multi = plan.blocks.length > 1
  plan.blocks.forEach((block) => {
    const columns = block.map((i) => vis[i])
    // The ABSOLUTE index in `sheet.columns`, which is what a cell formula's
    // position is counted in — hidden columns included (grid.ts says why).
    const absolute = block.map((i) => sheet.columns.indexOf(vis[i]))
    const width = m.gutter + columns.reduce((w, c) => w + cw(colW(c)), 0)

    const parts: string[] = []
    parts.push(sectionOpen(eff, page, blockH))
    parts.push(tableOpen(eff, '', width, m.font))
    parts.push(`<colgroup>${g ? `<col style="width:${m.gutter}px">` : ''}` +
      columns.map((c) => `<col style="width:${cw(colW(c))}px">`).join('') +
      `</colgroup>`)

    parts.push('<thead>')
    if (opts.header) {
      parts.push(captionRow(columns.length, caption(doc, sheet.name, view.status ?? '',
        blockLabel(block[0], block[block.length - 1], vis.length, multi), when), g))
    }
    parts.push(`<tr style="height:${m.head}px">${g ? '<th class="dxpr-g"></th>' : ''}` +
      columns.map((c) =>
        `<th><span class="dxpr-h">${esc(c.name || c.id)}</span>` +
        // The same argument expression grid.ts's header uses, deliberately: the
        // i18n rig cannot see through a t() whose argument is not a literal, so
        // each indirect call site is DECLARED by its expression, and a second
        // spelling of this one would be a second declaration to keep in step.
        `<span class="dxpr-type">${esc(t(typeLabel({ type: c.type })))}</span>` +
        (c.formula ? `<span class="dxpr-fx">fx</span>` : '') +
        `</th>`).join('') + `</tr></thead>`)

    parts.push('<tbody>')
    for (let i = 0; i < n; i++) {
      const r = order ? order[i] : i
      const rid = rids[r] ?? -1
      const cells: string[] = []
      for (let k = 0; k < columns.length; k++) {
        const c = columns[k]
        const v = valueAt(c, absolute[k], r, rid)
        const cf = styles.get(c.id)?.[r] ?? null
        const over = sheet.cells?.[`${c.id}:${rid}`]
        const st = `text-align:${alignFor(c.type)};${cellStyle(cf)}${noKern(v)}`
        const shown = isErr(v) ? String(v) : inRoom(paper, v, c, formatValue(v, c), cw(colW(c)) + 7 - (over?.note ? 8 : 0), cf?.bold === true, false).text
        cells.push(`<td style="${st}"${isErr(v) ? ' class="dxpr-err"' : ''}>` +
          `${esc(shown)}${over?.note ? '<span class="dxpr-note">•</span>' : ''}</td>`)
      }
      // The gutter carries the VISIBLE row number, which is what the grid shows
      // and what a reader would call out — not the rid, which is identity.
      parts.push(`<tr style="height:${m.row}px">${g ? `<td class="dxpr-g">${i + 1}</td>` : ''}${cells.join('')}</tr>`)
    }

    // THE TOTALS ROW, over the rows the filter leaves showing. Same `aggregate`
    // the footer calls, same `order` vector, so the paper cannot say a number
    // the screen does not (grid.ts `totalsRow` for the bug this repeats).
    if (sheet.totals) {
      const tds = columns.map((c) => {
        const spec = sheet.totals?.[c.id] as TotalSpec | undefined
        if (!spec) return `<td></td>`
        const comp = view.computed?.get(c.id)
        const value = aggregate(spec, (idx) => (comp ? comp[idx] : readCell(sheet.data[c.id], idx)), n, order)
        const label = typeof spec === 'string' ? (AGG_LABEL[spec] ?? spec.toUpperCase()) : 'ƒ'
        // `null` = nothing in view to total. Paper has no tooltip to explain the
        // dash, but printing a fabricated 0 that the screen no longer shows
        // would break this row's one promise: the paper cannot say a number the
        // screen does not.
        const shown = value === null ? NO_TOTAL : spec === 'count' ? nf(value) : formatValue(value, averaged(c, spec))
        return `<td style="text-align:${alignFor(c.type)}">` +
          `<span class="dxpr-agg">${esc(label)}</span> ${esc(shown)}</td>`
      })
      parts.push(`<tr class="dxpr-tot" style="height:${m.row}px">` +
        `${g ? '<td class="dxpr-g"></td>' : ''}${tds.join('')}</tr>`)
    }
    parts.push('</tbody></table></section>')
    out.push(parts.join(''))
  })

  return { html: out.join(''), rows: n, blocks: plan.blocks.length }
}

/**
 * A spreadsheet sheet — the sparse A1 map.
 *
 * THE USED RANGE, not the ruled frontier. On screen the rows past the data are
 * real (you can type in them); on paper twenty empty ruled rows are twenty
 * empty ruled rows. A cell's own colour, weight and alignment DO print here,
 * because here the grid paints them.
 */
function canvasMarkup(
  doc: DashDoc, view: SheetView, eff: Effective, page: string, when: string,
): { html: string; rows: number; blocks: number } {
  const opts = eff.opts
  const sheet = view.sheet as CanvasSheet, high = onPaper(sheet)
  const used = { ...canvasUsed(sheet) }
  const filled = { ...used }
  // A chart past the last cell prints too: the paper is ruled as far as it reaches.
  const charts = (view.charts ?? []).map((ch) => {
    let r1 = ch.at.r, c1 = ch.at.c
    for (let h = ch.at.dy + ch.at.h - canvasRowH(high, r1); h > 0 && r1 < 1048575; h -= canvasRowH(high, r1)) r1++
    for (let w = ch.at.dx + ch.at.w - canvasColW(sheet, c1); w > 0 && c1 < 16383; w -= canvasColW(sheet, c1)) c1++
    // (one a million rows below the last cell is not worth a million empty rows)
    if (r1 - filled.rows < FAR_ROWS && c1 - filled.cols < FAR_COLS) { used.rows = Math.max(used.rows, r1 + 1); used.cols = Math.max(used.cols, c1 + 1) }
    return { ...ch, r1, c1, row: -1, above: 0, cut: false }
  })
  // THE PRINT AREA, clamped to the used range: an area of A1:XFD1048576 in a
  // file is a billion empty cells, and a printout is not where that is paid
  // for. Empty rows and columns past the data print nothing in Excel either.
  const area = parseArea(eff.setup.printArea)
  const top = area ? area.top : 0
  const left = area ? area.left : 0
  const bottom = area ? Math.min(area.bottom, used.rows - 1) : used.rows - 1
  const right = area ? Math.min(area.right, used.cols - 1) : used.cols - 1
  if (!used.rows || !used.cols || bottom < top || right < left) {
    return {
      html: `${sectionOpen(eff, page, Infinity)}${opts.header ? caption(doc, sheet.name, '', '', when) : ''}` +
        `<p class="dxpr-empty">${esc(t('Nothing to print — this sheet is empty.'))}</p></section>`,
      rows: 0, blocks: 1,
    }
  }

  // ROWS TO REPEAT AT TOP (Excel's Print Titles). They ride the `<thead>`, so
  // the renderer repeats them on every page by the same `table-header-group`
  // rule that repeats the column letters, and they leave the body — a title
  // row inside the area prints once at the top of page one, not twice.
  // What a closed group hides stays off the paper, as in Excel; the letters and
  // numbers in the margins jump over it.
  const hr = hiddenRows(sheet)
  const hc = outlineOf(sheet, 'cols').hidden
  const titles = parseTitleRows(eff.setup.titleRows)
  const titleRows: number[] = []
  if (titles) for (let r = titles.top; r <= titles.bottom; r++) if (!runAt(hr, r)) titleRows.push(r)
  const titleSet = new Set(titleRows)
  const bodyRows: number[] = []
  for (let r = top; r <= bottom; r++) if (!titleSet.has(r) && !runAt(hr, r)) bodyRows.push(r)

  // The row a chart is printed with: its own, or the first one of it that is printed.
  // Rows that are not on the paper (closed groups, above the print area) are cut off it.
  for (const ch of charts) {
    ch.row = bodyRows.find((r) => r >= ch.at.r && r <= ch.r1) ?? -1
    for (let r = ch.at.r; r < ch.row; r++) if (!runAt(hr, r)) { ch.above += canvasRowH(high, r); if (!titleSet.has(r)) ch.cut = true }
  }
  const cols: number[] = []
  for (let c = left; c <= right; c++) if (!runAt(hc, c)) cols.push(c)
  const widths = cols.map((c) => canvasColW(sheet, c))
  const allRows = [...titleRows, ...bodyRows]
  const bodyH = allRows.reduce((n, r) => n + canvasRowH(high, r), 0) + (eff.headings ? HEAD_H : 0)
  const plan = planFor(eff, widths, [], allRows.length, bodyH)
  const m = metricsFor(plan.scale, plan.tight, eff.headings ? GUTTER_W : 0)
  const g = eff.headings
  const cw = (w: number): number => (plan.tight ? r2(w * m.scale) : Math.round(w * m.scale))
  const paper: OnPaper = { px: m.font, font: PRINT_FONT }
  const rh = (r: number): number => (plan.tight
    ? r2(canvasRowH(high, r) * m.scale)
    : Math.max(9, Math.round(canvasRowH(high, r) * m.scale)))
  const blockH = (opts.header ? CAPTION_H : 0) + (g ? m.head : 0) +
    allRows.reduce((n, r) => n + rh(r) + ROW_RULE, 0)
  const multi = plan.blocks.length > 1

  const valueAt = (r: number, c: number, cell: CanvasCell | undefined): unknown => {
    const computed = view.cellValues?.get(cellKey(r, c))
    if (computed !== undefined) return computed
    return cell && 'v' in cell ? cell.v : null
  }

  const rules = rulesOf(sheet), looks = rules.length ? new CellStyles(rules, { at: (r, c) => valueAt(r, c, sheet.cells[canvasKey(r, c)]), rows: filled.rows, cols: filled.cols, now: new Date().toISOString() }, 20_000) : null
  const merges = mergesOf(sheet)
  /**
   * A chart is put INSIDE the cell its corner is in, so it stays with its row whatever
   * page that lands on. One wider than the columns on this page is cut at the edge and
   * goes on beside the next ones, as a table does.
   */
  const chartAt = (r: number, i: number, block: number[]): string => {
    let html = ''
    for (const ch of charts) {
      const c = cols[i], first = block[0] === i
      if (ch.row !== r || ch.c1 < cols[block[0]] || !(ch.at.c === c || (first && ch.at.c < c))) continue
      let before = 0 // how much of it earlier pages have shown
      for (let k = ch.at.c; k < c; k++) before += canvasColW(sheet, k)
      const left = ch.at.dx - before, start = Math.max(0, left)
      const room = block.reduce((w, k) => w + (cols[k] >= c ? widths[k] : 0), 0) - start
      const w = Math.min(ch.at.w - (start - left), room)
      if (w <= 0) continue
      const z = m.scale, px = (n: number): string => `${r2(n)}px`
      html += `<div class="dxpr-chart" style="left:${px(start * z)};top:${px((ch.cut ? Math.max(0, ch.at.dy - ch.above) : ch.at.dy - ch.above) * z)};width:${px(w * z)};height:${px((ch.cut ? ch.at.h - Math.max(0, ch.above - ch.at.dy) : ch.at.h) * z)}">` +
        `<div style="position:absolute;left:0;top:0;width:${px(ch.at.w)};height:${px(ch.at.h)};transform-origin:0 0;transform:scale(${r2(z * 1000) / 1000}) translate(${px(left - start)}, ${px(ch.cut ? Math.min(0, ch.at.dy - ch.above) : 0)})">` +
        (ch.title ? `<div class="dxpr-chart-t">${esc(ch.title)}</div>` : '') +
        ch.notes.map((n) => `<div class="dxpr-chart-n">${esc(n)}</div>`).join('') + ch.svg + '</div></div>'
    }
    return html
  }
  const rowHtml = (r: number, block: number[], tag: 'td' | 'th'): string => {
    const cells = block.map((i) => {
      const c = cols[i]
      const chart = charts.length ? chartAt(r, i, block) : ''
      // A cell a merge covers keeps its value but shows nothing, on paper as
      // on screen.
      const covered = isHiddenByMerge(merges, r, c)
      const cell = covered ? undefined : sheet.cells[canvasKey(r, c)]
      const v = covered ? null : valueAt(r, c, cell)
      let st = `text-align:${canvasAlign(cell, v)};`
      const cf = covered ? null : looks?.at(r, c) ?? null
      const bg = styleColor(cf?.bg) ?? styleColor(cell?.bg)
      const fg = styleColor(cf?.color) ?? styleColor(cell?.color)
      if (bg) st += `background:${bg};`
      if (fg) st += `color:${fg};`
      // (as on the screen: the face, the size, struck out or underlined, and where it stands)
      const face = faceCss(cf?.bold ? { ...cell, bold: true } : cell)
      if (face) st += `${face.slice(1)};`
      if (cell?.italic || cf?.italic) st += 'font-style:italic;'
      if (cell?.underline || cell?.strike) st += `text-decoration:${[cell.underline ? 'underline' : '', cell.strike ? 'line-through' : ''].filter(Boolean).join(' ')};`
      if (cell?.valign === 'top' || cell?.valign === 'middle' || cell?.valign === 'bottom') st += `vertical-align:${cell.valign};`
      // several lines as on the screen, and no more of them than the row is high: the pages are counted by that
      // (a merged cell is printed in its first row, in one line as ever)
      const lines = cell?.wrap === true && !isErr(v) && !mergeAt(merges, r, c)
      const note = cell?.note ? '<span class="dxpr-note">•</span>' : ''
      // (a number that does not fit is ####, as on the screen: cut short it reads as another one)
      const all = canvasShown(cell, v), shown = lines || (typeof v !== 'number' && typeof v !== 'string') ? all : inRoom(paper, v, { type: 'number', format: cell?.format }, all, cw(widths[i]) + 7 - (cell?.note ? 8 : 0), face, false).text
      if (!lines) st += noKern(v)
      const low = !lines && heightFor(cell, 1) * m.scale > rh(r)
      if (lines) st += 'white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.35;' + (st.includes('vertical-align') ? '' : 'vertical-align:top;')
      const cls = [chart ? 'dxpr-has-chart' : '', tag === 'th' ? 'dxpr-tcell' : '', isErr(v) ? 'dxpr-err' : ''].filter(Boolean).join(' ')
      return `<${tag} style="${st}"${cls ? ` class="${cls}"` : ''}>` +
        `${lines ? `<div style="max-height:${rh(r)}px;overflow:hidden">${esc(canvasShown(cell, v).replace(/\r\n?/g, '\n'))}${note}</div>` : low ? `<div style="max-height:${rh(r)}px;overflow:hidden">${esc(shown)}${note}</div>` : `${esc(shown)}${note}`}${chart}</${tag}>`
    })
    return `<tr${tag === 'th' ? ' class="dxpr-trow"' : ''} style="height:${rh(r)}px">` +
      `${g ? `<td class="dxpr-g">${r + 1}</td>` : ''}${cells.join('')}</tr>`
  }

  const out: string[] = []
  plan.blocks.forEach((block) => {
    const width = m.gutter + block.reduce((w, i) => w + cw(widths[i]), 0)
    const parts: string[] = []
    parts.push(sectionOpen(eff, page, blockH))
    parts.push(tableOpen(eff, ' dxpr-cv', width, m.font))
    parts.push(`<colgroup>${g ? `<col style="width:${m.gutter}px">` : ''}` +
      block.map((i) => `<col style="width:${cw(widths[i])}px">`).join('') +
      `</colgroup>`)
    parts.push('<thead>')
    if (opts.header) {
      parts.push(captionRow(block.length, caption(doc, sheet.name, '',
        blockLabel(block[0], block[block.length - 1], cols.length, multi), when), g))
    }
    if (g) {
      parts.push(`<tr style="height:${m.head}px"><th class="dxpr-g"></th>` +
        block.map((i) => `<th class="dxpr-g">${esc(colToLetters(cols[i]))}</th>`).join('') +
        `</tr>`)
    }
    for (const r of titleRows) parts.push(rowHtml(r, block, 'th'))
    parts.push('</thead><tbody>')
    for (const r of bodyRows) parts.push(rowHtml(r, block, 'td'))
    parts.push('</tbody></table></section>')
    out.push(parts.join(''))
  })

  return { html: out.join(''), rows: allRows.length, blocks: plan.blocks.length }
}

export interface Printable {
  /** the `#dx-print` subtree, markup only — no `<html>`, no `<body>` */
  html: string
  /** the `@page` rule this job needs */
  pageCss: string
  /** rows that will be printed, summed over sheets — never a window */
  rows: number
  /** column blocks, summed over sheets. More than one sheet means continuation. */
  blocks: number
  sheets: number
  /** an ESTIMATE, for the dialog's warning. The renderer paginates, not us. */
  pages: number
}

/**
 * The whole printout, as one string.
 *
 * A STRING, not built DOM: it is measurable, it is what the rig asserts on, and
 * on a 250,000-row view a hundred thousand `createElement` calls cost more than
 * the concatenation and the single `innerHTML` that follows it.
 */
export function buildPrintable(
  doc: DashDoc, views: SheetView[], opts: PrintOptions = DEFAULT_OPTIONS,
  /** the moment on the page header. An ARGUMENT so this stays pure — see `stamp`. */
  now: Date = new Date(),
): Printable {
  const when = opts.header ? stamp(now) : ''
  const parts: string[] = []
  const named: string[] = []
  let rows = 0
  let blocks = 0
  let pages = 0

  views.forEach((view, vi) => {
    // A sheet with a page setup gets a NAMED PAGE of its own, so one job can
    // print a landscape Legal budget beside a portrait A4 list, each with its
    // own header and footer. A sheet without one prints on the job's `@page`
    // exactly as before — which is also why the rule list below is unchanged
    // for every workbook that has never had a setup.
    const raw = (view.sheet as unknown as Record<string, unknown>).pageSetup
    const eff = resolveSetup(opts, raw)
    const box = eff.box
    let page = ''
    if (Object.keys(eff.setup).length) {
      page = `dxp${vi}`
      const p = paperOf(eff.opts.paper)
      const sz = eff.opts.orientation === 'landscape' ? `${p.h}mm ${p.w}mm` : `${p.w}mm ${p.h}mm`
      const d = new Date(now.getTime())
      named.push(`@page ${page}{size:${sz};margin:${marginOf(eff.opts)}mm;` +
        marginBoxCss(eff.setup.header, eff.setup.footer, {
          sheet: view.sheet.name || '', file: doc.title || '',
          date: safeDate(d), time: safeTime(d),
        }) + `}`)
    }
    const built = view.sheet.kind === 'canvas'
      ? canvasMarkup(doc, view, eff, page, when)
      : tableMarkup(doc, view, eff, page, when)
    parts.push(built.html)
    rows += built.rows
    blocks += built.blocks
    // Rows that fit under the caption and the repeated header. A floor of one:
    // a page that holds no rows would divide by zero and report Infinity pages.
    // The caption is subtracted per PAGE because it now prints per page — it
    // rides the thead. With the header off it costs nothing and the estimate
    // says so, which is the difference between an estimate and a constant.
    const perPage = Math.max(1,
      Math.floor((box.h - (opts.header ? CAPTION_H : 0) - HEAD_H) / ROW_H))
    pages += fitsToPages(eff.setup) && (eff.setup.fitHeight ?? 0) > 0
      ? built.blocks * eff.setup.fitHeight!
      : built.blocks * Math.max(1, Math.ceil(built.rows / perPage))
  })

  const p = paperOf(opts.paper)
  const size = opts.orientation === 'landscape' ? `${p.h}mm ${p.w}mm` : `${p.w}mm ${p.h}mm`
  return {
    html: parts.join(''),
    pageCss: `@page{size:${size};margin:${marginOf(opts)}mm}${named.join('')}`,
    rows,
    blocks,
    sheets: views.length,
    pages,
  }
}

// --- the DOM half -------------------------------------------------------------

const ROOT_ID = 'dx-print'

/**
 * Past this many rows the beforeprint FALLBACK declines to build a table.
 *
 * The fallback exists because a reader can reach the browser's own Print
 * without touching our button (File ▸ Print, ⌘P intercepted by an extension, a
 * "save as PDF" from the OS), and what that used to produce was one page of
 * application chrome with the grid crushed into a column. It now produces the
 * real printout — but it has no dialog, so nobody consented to five thousand
 * pages, and it runs INSIDE the print event where a long build stalls the
 * browser's own dialog. Past the ceiling it prints a card that says which
 * control to use. It never prints SOME of the rows: a short table is the exact
 * lie this whole file exists to refuse.
 */
const FALLBACK_ROW_MAX = 20_000

/** Where the reader's choices live. VIEWER state — paper size is a fact about
 *  the printer in the room, not about the workbook, so it never enters the
 *  document (the rule locale and reduced motion already follow). */
const PREF_KEY = 'bento-dash-print'

export function loadOptions(): PrintOptions {
  try {
    const raw = localStorage.getItem(PREF_KEY)
    if (!raw) return { ...DEFAULT_OPTIONS }
    const got = JSON.parse(raw) as Partial<PrintOptions>
    return {
      paper: PAPERS.some((p) => p.id === got.paper) ? got.paper! : DEFAULT_OPTIONS.paper,
      orientation: got.orientation === 'portrait' ? 'portrait' : 'landscape',
      wide: got.wide === 'fit' || got.wide === 'split' ? got.wide : 'auto',
      scope: got.scope === 'workbook' ? 'workbook' : 'sheet',
      margin: got.margin === 'narrow' || got.margin === 'wide' ? got.margin : 'normal',
      // Only an explicit false turns it off: a preference file written by the
      // build before this option existed carries no key, and that reader's
      // printouts must not silently lose the sheet name they have always had.
      header: got.header !== false,
    }
  } catch { return { ...DEFAULT_OPTIONS } }
}

const saveOptions = (o: PrintOptions): void => {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(o)) } catch { /* private mode */ }
}

/** Mount the printout and hand it to the browser. Cleans up after itself. */
export function renderAndPrint(built: Printable): void {
  const root = mount(built)
  // A beat for layout, matching slides' exportPdf: `print()` fired in the same
  // task as the insertion can measure a table the engine has not laid out.
  setTimeout(() => window.print(), 120)
  const done = (): void => {
    root.remove()
    window.removeEventListener('afterprint', done)
  }
  window.addEventListener('afterprint', done)
}

function mount(built: Printable): HTMLElement {
  document.getElementById(ROOT_ID)?.remove()
  const root = document.createElement('div')
  root.id = ROOT_ID
  // RUNTIME-OWNED. `capturePristine` clones the live document, so a save while
  // the printout is mounted would write the whole table into the file — every
  // row, in plaintext, in the shell. The kernel strips marked nodes from every
  // serialization (kernel/src/save.ts).
  root.setAttribute('data-bento-transient', '')
  const style = document.createElement('style')
  style.textContent = built.pageCss
  root.appendChild(style)
  const body = document.createElement('div')
  body.className = 'dxpr-body'
  body.innerHTML = built.html
  root.appendChild(body)
  document.body.appendChild(root)
  return root
}

export interface PrintHost {
  store: Store
  /** the sheet the grid is showing, and its computed columns */
  shown: () => { id: string; computed?: Map<string, Vec> } | null
  /** opens the sheet's Page setup (pagesetupui.ts). Optional, and a callback
   *  rather than an import: that dialog returns here when it closes. */
  pageSetup?: () => void
}

/** Everything the dialog needs to describe a job, without building it. */
function summarize(host: PrintHost, opts: PrintOptions): Printable {
  const views = collectViews(host.store, opts.scope, host.shown())
  return buildPrintable(host.store.doc, views, opts)
}

/**
 * The Print dialog: `.dx-ask` furniture, because this is the same object as
 * askForm at the same size and a second dialog style is a second thing to keep
 * in step with the theme.
 */
export function openPrintDialog(host: PrintHost): void {
  document.querySelector('.dx-ask-back')?.remove()
  const opts = loadOptions()

  const back = document.createElement('div')
  back.className = 'dx-ask-back'
  const card = document.createElement('div')
  card.className = 'dx-ask dx-print-card'
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')

  const h = document.createElement('h2')
  h.className = 'dx-ask-title'
  h.textContent = t('Print')
  card.append(h)

  const select = (
    label: string, options: Array<[string, string]>, value: string,
    onChange: (v: string) => void,
  ): void => {
    const row = document.createElement('label')
    row.className = 'dx-ask-row'
    const lab = document.createElement('span')
    lab.textContent = label
    const sel = document.createElement('select')
    sel.className = 'dx-ask-in'
    for (const [v, text] of options) {
      const o = document.createElement('option')
      o.value = v
      o.textContent = text
      sel.append(o)
    }
    sel.value = value
    sel.addEventListener('change', () => onChange(sel.value))
    row.append(lab, sel)
    card.append(row)
  }

  const note = document.createElement('p')
  note.className = 'dx-ask-hint'
  const warn = document.createElement('p')
  warn.className = 'dx-ask-err'
  warn.hidden = true

  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'dx-btn dx-ask-go'
  ok.textContent = t('Print')

  const refresh = (): void => {
    // Summarising builds the markup and throws it away, which is honest about
    // the cost and is what makes the page estimate the real one. It is also the
    // only way the warning can be true before the reader commits.
    const built = summarize(host, opts)
    note.textContent = t('{rows} row(s) across {sheets} sheet(s) · about {pages} page(s)', {
      rows: nf(built.rows), sheets: nf(built.sheets), pages: nf(built.pages),
    })
    const big = built.pages > 200
    warn.hidden = !big
    if (big) {
      warn.textContent = t('That is {pages} pages. Check the printer before sending it.', {
        pages: nf(built.pages),
      })
    }
    ok.disabled = built.rows === 0
  }

  select(t('Sheets'), [
    ['sheet', t('The sheet on screen')],
    ['workbook', t('Every sheet')],
  ], opts.scope, (v) => { opts.scope = v as Scope; refresh() })

  select(t('Paper'), PAPERS.map((p) => [p.id, p.label] as [string, string]), opts.paper,
    (v) => { opts.paper = v; refresh() })

  select(t('Orientation'), [
    ['landscape', t('Landscape')],
    ['portrait', t('Portrait')],
  ], opts.orientation, (v) => { opts.orientation = v as Orientation; refresh() })

  select(t('Wide sheets'), [
    ['auto', t('Shrink a little, then continue on later pages')],
    ['fit', t('Shrink until the sheet fits the page width')],
    ['split', t('Full size — continue the columns on later pages')],
  ], opts.wide, (v) => { opts.wide = v as WideMode; refresh() })

  // The margin is not decoration: it changes the printable width, so it feeds
  // the column planner and moves the page estimate under the reader's hand.
  select(t('Margins'), [
    ['normal', t('Normal — 12mm')],
    ['narrow', t('Narrow — 10mm, for one more column')],
    ['wide', t('Wide — 20mm, room to bind or annotate')],
  ], opts.margin, (v) => { opts.margin = v as MarginChoice; refresh() })

  select(t('Page header'), [
    ['on', t('Sheet name, workbook and date on every page')],
    ['off', t('No page header')],
  ], opts.header ? 'on' : 'off', (v) => { opts.header = v === 'on'; refresh() })

  card.append(note, warn)

  // WHERE PAGE NUMBERS COME FROM, said out loud. dash cannot print them: the
  // CSS that would (`@page { @bottom-right { content: counter(page) } }`) is
  // unimplemented in every browser, and a second set of numbers disagreeing
  // with the ones the system dialog can already print is worse than none. What
  // was wrong was leaving a reader to guess that from an absence.
  const pageNums = document.createElement('p')
  pageNums.className = 'dx-ask-hint'
  pageNums.textContent = t('Page numbers come from your browser’s own print dialog — turn on its headers and footers there.')
  // A sheet with its own page setup: say that it wins over the selects above
  // for the fields it sets, and drop the page-number note when the setup
  // prints its own header or footer.
  const shownId = host.shown()?.id
  const shownSheet = host.store.doc.sheets.find((s) => s.id === shownId)
  const own = readPageSetup((shownSheet as unknown as Record<string, unknown> | undefined)?.pageSetup)
  if (Object.keys(own).length) {
    const ownNote = document.createElement('p')
    ownNote.className = 'dx-ask-hint'
    ownNote.dataset.pgs = 'own'
    ownNote.textContent = t('This sheet has its own page setup; the choices it makes win over the ones above.')
    card.append(ownNote)
  }
  if (!own.header && !own.footer) card.append(pageNums)

  const foot = document.createElement('div')
  foot.className = 'dx-ask-foot'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'dx-btn'
  cancel.textContent = t('Cancel')
  if (host.pageSetup && shownSheet) {
    const setup = document.createElement('button')
    setup.type = 'button'
    setup.className = 'dx-btn dx-print-setup'
    setup.textContent = t('Page setup…')
    setup.addEventListener('click', () => { close(); host.pageSetup!() })
    foot.append(setup)
  }
  foot.append(cancel, ok)
  card.append(foot)

  const close = (): void => {
    back.remove()
    document.removeEventListener('keydown', onKey, true)
  }
  // CAPTURE, and stopped here: the grid turns a bare keystroke into a cell edit
  // (askForm carries the same note and the same reason).
  const onKey = (e: KeyboardEvent): void => {
    if (!back.contains(e.target as Node)) return
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Enter') { e.preventDefault(); go() }
  }
  const go = (): void => {
    const built = summarize(host, opts)
    if (!built.rows) return
    saveOptions(opts)
    close()
    renderAndPrint(built)
  }
  document.addEventListener('keydown', onKey, true)
  cancel.addEventListener('click', close)
  ok.addEventListener('click', go)
  back.addEventListener('mousedown', (e) => { if (e.target === back) close() })

  back.append(card)
  document.body.append(back)
  refresh()
  ok.focus()
}

/**
 * Wire ⌘P and the browser's own print.
 *
 * TWO ENTRY POINTS, because there are two ways to reach a printer. ⌘P opens the
 * dialog (and is taken from the browser, whose raw print of this app is a page
 * of chrome). `beforeprint` covers everything else — the File menu, an
 * extension, the OS — by building the real printout in place, so no route into
 * the printer produces the crushed-chrome page any more.
 */
export function installPrint(host: PrintHost): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'p' || e.altKey) return
    e.preventDefault()
    openPrintDialog(host)
  }
  const onBefore = (): void => {
    if (document.getElementById(ROOT_ID)) return   // our own dialog got here first
    const opts = loadOptions()
    const views = collectViews(host.store, opts.scope, host.shown())
    const rows = views.reduce((n, v) => n + (v.order ? v.order.length
      : v.sheet.kind === 'table' ? rowsOf(v.sheet as TableSheet) : canvasUsed(v.sheet as CanvasSheet).rows), 0)
    const built = rows > FALLBACK_ROW_MAX
      ? {
        ...buildPrintable(host.store.doc, [], opts),
        html: `<section class="dxpr-sheet"><p class="dxpr-empty">` +
          `${esc(t('This view has {rows} rows. Use Print… in the Data menu to print it.', { rows: nf(rows) }))}` +
          `</p></section>`,
      }
      : buildPrintable(host.store.doc, views, opts)
    const root = mount(built)
    const after = (): void => {
      root.remove()
      window.removeEventListener('afterprint', after)
    }
    window.addEventListener('afterprint', after)
  }
  document.addEventListener('keydown', onKey)
  window.addEventListener('beforeprint', onBefore)
  return () => {
    document.removeEventListener('keydown', onKey)
    window.removeEventListener('beforeprint', onBefore)
  }
}

export const _internals = { FONT_PX, ROW_H, GUTTER_W, CAPTION_H, FALLBACK_ROW_MAX, colW }
