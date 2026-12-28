// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find, and Replace.
//
// WHY THIS IS NOT OPTIONAL, AND WHY THE BROWSER'S ⌘F IS WORSE THAN NOTHING.
//
// The grid is WINDOWED (grid.ts: only the visible slice exists, two spacers
// hold the scrollbar honest). On a 5,000-row sheet about 55 rows are in the
// DOM. So an unclaimed ⌘F hands the search to the browser, the browser scans
// the ~55 rows it can see, and it reports "0/0" for a value that is sitting in
// the file. Measured on the rig sheet: the value in the LAST row is absent from
// `document.body.innerText` until the grid is scrolled to it. That is not a
// missing feature, it is the application telling the user their data is not
// there. Virtualisation bought the row count; this is the bill.
//
// FOUR DECISIONS, each of which has a wrong answer that looks right:
//
//  1. WHAT IS SEARCHED — what the reader SEES, and also what the file STORES.
//     A money cell holding 12400 shows "£12,400.00". Someone typing "12,400"
//     means the thing on their screen; someone typing "12400" means the number
//     they typed in. Matching only the display fails the second; matching only
//     the stored value fails the first — and a search that answers "not found"
//     about a value on screen is the exact failure this file exists to fix. So
//     a cell offers TWO haystacks and either may match. The `Formulas` mode is
//     the separate question: it searches what the FORMULA BAR would show (the
//     per-cell formula, the column's expression) — because somebody hunting a
//     formula is hunting the source, not its result. The control is on the bar,
//     labelled, because a search mode nobody can see is a search mode nobody
//     trusts.
//
//  2. WHICH ROWS — the ones the reader can SEE, in the order they are shown.
//     `store.order[sheetId]` is the view vector (filters and sorts write it
//     without touching the document), and hidden columns are out of the visible
//     column list. A find that jumps to a row the filter has hidden lands the
//     selection on a DIFFERENT row than the one that matched, silently, because
//     visible position and canonical position are the same number right up
//     until somebody sorts. Everything below walks visible positions and
//     converts to rid only at the edge — the same discipline select.ts states.
//
//  3. HOW FAR — this sheet by default, the whole workbook on request.
//     Excel offers both and defaults to the sheet, and that is the right
//     default here for a reason particular to dash: the view vector, the
//     selection and the scroll position all belong to the sheet on screen, so
//     an all-sheets default would let an innocent ⌘F rearrange what the reader
//     is looking at. The scope control names the answer in words ("This sheet"
//     / "All sheets") rather than leaving it to be inferred, and the match
//     counter names the sheet a cross-workbook hit landed on.
//
//  4. REPLACE, ONLY WHERE IT CAN BE HONEST. A Replace that writes through a
//     filter incorrectly is far worse than no Replace, so this one is built out
//     of the same rid-keyed patches the rest of the app writes: a match knows
//     its rid, and a rid does not move when a filter does. What it REFUSES is
//     the interesting half — a cell whose value is produced by a formula
//     (column expression or per-cell `f`) is not rewritten, because the write
//     would be overwritten by the next recalculation and the user would watch
//     their edit evaporate; and a match found ONLY in the formatted text
//     ("£12,400.00") is not rewritten, because there is no defensible way to
//     push a substring of a rendering back into a number. Both are COUNTED and
//     reported, never skipped in silence. A hand correction (`cells[k].v`) is
//     rewritten in place as an override, so the layer that wins on screen is
//     the layer that changes.
//
// Everything above the UI section is pure and runs in node —
// `scripts/test-dash-find.ts` is the guard.

import './find.css'
import { formatValue } from './format.ts'
import { calculated } from './calc.ts'
import { datasetEntered } from './cellprops.ts'
import { formatDuration } from './kinds.ts'
import { columnRule, violationOf } from './datavalid.ts'
import { replacedCell, walkCells, type ReadCell } from './findcells.ts'
import { judgePlacements } from './placement.ts'
import { placedHit, placedList, placedTextPatch, widened } from './placedgrid.ts'
import { fenceOf, protectionHits, sheetProtection } from './protect.ts'
import { readCell, type Patch, type Store } from './store.ts'
import type { CanvasCell, CanvasSheet, CellOverride, Column, ColumnType, DashDoc, Sheet, TableSheet } from './model.ts'
import { isErr, type Vec } from './formula.ts'
import { seenColumns } from './seencolumns.ts'
import { hiddenSet } from './rowcol.ts'
import { colToLetters } from './a1.ts'
import { keyToAction } from './select.ts'
import { t } from './i18n.ts'
// TYPE-ONLY, and deliberately. grid.ts imports this module for real (it mounts
// the bar), so a value import back would be a runtime cycle between the two
// biggest modules in the app. What Replace needs from the grid — the coercion
// that decides what "1,200" means in a money column — is INJECTED instead,
// which also leaves `planReplace` a pure function the rig can drive in node.
import type { Grid } from './grid.ts'

// --- what a query is ---------------------------------------------------------

/** Which layer of a cell the query is asked about. */
export type LookIn = 'values' | 'formulas'

export interface FindQuery {
  query: string
  /** default false: people type lowercase and mean either */
  caseSensitive?: boolean
  /** the whole cell must equal the query — Excel's "match entire cell contents" */
  wholeCell?: boolean
  look?: LookIn
}

/** In small letters, and as long as before: one that would become two (`İ`) stays, or what is
 *  cut out of the text by its place in here is cut out beside it. */
function lower(s: string): string {
  const l = s.toLowerCase()
  return l.length === s.length ? l : Array.from(s, (c) => { const d = c.toLowerCase(); return d.length === c.length ? d : c }).join('')
}

/**
 * Does one haystack answer the query?
 *
 * Trimmed on the WHOLE-CELL path only. "Acme " and "Acme" are the same answer
 * to "is this cell Acme?", and they are not the same answer to "does this cell
 * contain 'me '?" — so the trim belongs to equality and nowhere else.
 */
export function matchText(hay: string, q: FindQuery): boolean {
  if (q.query === '') return false
  const a = q.caseSensitive ? hay : lower(hay)
  const b = q.caseSensitive ? q.query : lower(q.query)
  return q.wholeCell ? a.trim() === b.trim() : a.includes(b)
}

/**
 * Substitute every occurrence in one cell's text.
 *
 * Hand-rolled rather than a RegExp because the query is USER TEXT: `.` and `(`
 * and `$` are all things people search a spreadsheet for, and an escaping bug
 * in a replace is a data-loss bug. Whole-cell mode replaces the cell outright,
 * which is what "match entire cell contents" has to mean on the write side.
 */
export function replaceIn(
  hay: string, find: string, repl: string, caseSensitive = false, wholeCell = false,
): string {
  if (wholeCell) return repl
  if (find === '') return hay
  const h = caseSensitive ? hay : lower(hay)
  const f = caseSensitive ? find : lower(find)
  let out = ''
  let i = 0
  for (;;) {
    const k = h.indexOf(f, i)
    if (k < 0) return out + hay.slice(i)
    out += hay.slice(i, k) + repl
    i = k + f.length
  }
}

/**
 * The next match index, wrapping at both ends.
 *
 * WRAPPING IS THE WHOLE CONTRACT of a find bar's Enter key, and the off-by-one
 * lives at the start: with nothing selected yet (`cur < 0`) the first Enter
 * must land on match 0 going forward and on the LAST match going back, not on
 * match 1 and match -1.
 */
export function stepIndex(n: number, cur: number, dir: 1 | -1): number {
  if (n <= 0) return -1
  if (cur < 0) return dir === 1 ? 0 : n - 1
  return ((cur + dir) % n + n) % n
}

// --- what a search reads -----------------------------------------------------

/** The subset of a column a search needs. Kept minimal so a rig can supply one. */
export interface SearchColumn {
  id: string
  name: string
  type: ColumnType
  format?: string
  kind?: Column['kind']
  /** a COMPUTED column: its cells are derived and Replace refuses them */
  formula?: string
}

/**
 * A sheet, flattened to what a search walks — and nothing else.
 *
 * `order` is the VIEW VECTOR: visible row → canonical row, or null for "the
 * sheet's own order". `columns` are the VISIBLE columns in visible order. Both
 * are the caller's job precisely because they are the two things a find gets
 * wrong: the grid paints through them, so the search has to as well.
 */
export interface SearchTarget {
  sheetId: string
  sheetName: string
  columns: SearchColumn[]
  order: number[] | null
  rows: number
  /** canonical row → the value the reader SEES (formula result, override, stored) */
  valueAt: (colId: string, row: number) => unknown
  /** canonical row → the STORED value, which is the only thing Replace may rewrite */
  storedAt: (colId: string, row: number) => unknown
  /** canonical row → what the formula bar shows, if the cell has a source */
  sourceAt?: (colId: string, row: number) => string | undefined
  /** canonical row → the cell's hand-correction override, if it carries a value */
  overrideAt?: (colId: string, row: number) => CellOverride | undefined
  ridAt: (row: number) => number
}

/** Why a match cannot be rewritten. Counted and reported, never silently dropped. */
export type Locked = 'computed' | 'formula' | 'display-only'
/** …and what is found out only when it is to be written: a protected cell, and one that would not take it */
export type LeftAlone = Locked | 'protected' | 'refused'

export interface Hit {
  sheetId: string
  sheetName: string
  /** VISIBLE coordinates — what the grid selects and scrolls to */
  row: number
  col: number
  colId: string
  /** the sheet's own row index, for reading and for writing an override key */
  canonRow: number
  rid: number
  /** the text that matched, for a preview line */
  text: string
  /** absent = Replace may rewrite this cell */
  locked?: Locked | 'refused'
  /** rewrite the OVERRIDE rather than the column: that is the layer on screen */
  viaOverride?: boolean
  /** on a spreadsheet: the cell (`B7`), where it is one of the spreadsheet's own */
  cell?: string
  /** …or the table on it that the match is in; `rid` and `colId` are that table's */
  table?: string
  /** …and there: the heading of a column */
  part?: 'header'
}

/** A walk through sheets, as far as it has come. */
export interface Walk {
  hits: Hit[]
  /** matches that nobody can see: in hidden or filtered rows, hidden columns, under a merge or a table */
  hidden: number
}

/**
 * What one cell shows, exactly as grid.ts paints it.
 *
 * The error branch mirrors the grid's (`isErr(v) ? String(v) : formatValue`) so
 * that searching "#CYCLE!" finds the cells displaying it — the one thing a
 * reader is most likely to hunt for and the one a formatter would swallow.
 */
export function displayOf(v: unknown, col: SearchColumn): string {
  if (v == null || v === '') return ''
  if (isErr(v)) return String(v)
  // text, enum and date are returned by formatValue unchanged (format.ts), and
  // formatValue builds an Intl.NumberFormat per call — 30,000 of them on a
  // 5,000-row sheet. Skipping the ones that cannot differ from the raw string
  // is most of the search's budget on a typical wide sheet.
  if (!Array.isArray(v) && (col.type === 'text' || col.type === 'enum' || col.type === 'date')) return String(v)
  return formatValue(v, col as Pick<Column, 'type' | 'format' | 'kind'>)
}

/**
 * What stands in the bar, or in the cell when it is edited, for a value of this column: `$1200.00`,
 * `50%`, `1:30:00`, in the viewer's own way of writing numbers. Never the number underneath, which
 * nobody sees (5400 seconds, a half with a point): changed and read again it was another one.
 * Of a link, which holds the numbers of records, there is nothing.
 */
export function barText(v: unknown, col: SearchColumn): string {
  if (v == null || col.kind === 'link') return ''
  if (Array.isArray(v)) return v.filter((x) => x != null).map(String).join(', ')
  return typeof v === 'number' && col.kind === 'duration' ? formatDuration(v) : datasetEntered(v, col)
}

/**
 * Every match in one sheet, in the order the reader would walk them:
 * top to bottom of the VISIBLE rows, left to right across the VISIBLE columns.
 */
export function searchTarget(target: SearchTarget, q: FindQuery): Hit[] {
  const w: Walk = { hits: [], hidden: 0 }
  for (const _ of walkTarget(target, q, w)) { /* in one go */ }
  return w.hits
}

/** …in pieces, so that whoever walks a large sheet can stop between two of them. */
export function* walkTarget(target: SearchTarget, q: FindQuery, w: Walk): Generator<void, void> {
  const out = w.hits
  if (q.query === '') return
  const look = q.look ?? 'values'
  const n = target.order ? target.order.length : target.rows
  for (let vis = 0; vis < n; vis++) {
    const canon = target.order ? target.order[vis] : vis
    if (vis % 200 === 199) yield
    if (canon == null || canon < 0 || canon >= target.rows) continue
    for (let ci = 0; ci < target.columns.length; ci++) {
      const col = target.columns[ci]
      const src = target.sourceAt?.(col.id, canon)
      const stored = target.storedAt(col.id, canon)
      const over = target.overrideAt?.(col.id, canon)
      const hasOverrideValue = over !== undefined && 'v' in over

      if (look === 'formulas') {
        // The formula bar's own precedence (grid.ts announce): a per-cell
        // source, then the column's expression, then the raw value. Searching
        // the RESULT here would make the two modes the same mode for every
        // cell that is not a formula, which is most of them.
        const hay = src !== undefined ? src
          : col.formula ? `= ${col.formula}`
            : barText(hasOverrideValue ? over!.v : stored, col)
        if (!matchText(hay, q)) continue
        out.push({
          sheetId: target.sheetId, sheetName: target.sheetName,
          row: vis, col: ci, colId: col.id, canonRow: canon,
          rid: target.ridAt(vis), text: hay,
          ...lockOf(col, src, hasOverrideValue, false),
        })
        continue
      }

      const shown = target.valueAt(col.id, canon)
      const display = displayOf(shown, col)
      // What stands in the bar is the second haystack, and it is what Replace
      // can actually rewrite — so which one matched is recorded, not just that
      // one did.
      const under = barText(hasOverrideValue ? over!.v : stored, col)
      const inStored = matchText(under, q)
      const inDisplay = under === display ? inStored : matchText(display, q)
      if (!inStored && !inDisplay) continue
      out.push({
        sheetId: target.sheetId, sheetName: target.sheetName,
        row: vis, col: ci, colId: col.id, canonRow: canon,
        rid: target.ridAt(vis), text: display || under,
        ...lockOf(col, src, hasOverrideValue, !inStored),
      })
    }
  }
}

function lockOf(
  col: SearchColumn, src: string | undefined, viaOverride: boolean, displayOnly: boolean,
): { locked?: Hit['locked']; viaOverride?: boolean } {
  if (col.formula || col.kind === 'lookup' || col.kind === 'rollup') return { locked: 'computed' }
  // (the name of a record is changed where the record is)
  if (col.kind === 'link' || col.kind === 'attachment') return { locked: 'refused' }
  if (src !== undefined) return { locked: 'formula' }
  if (displayOnly) return { locked: 'display-only' }
  return viaOverride ? { viaOverride: true } : {}
}

/** A1-style label for a hit, for the "found it here" line. */
export const hitRef = (h: Hit): string => `${colToLetters(h.col)}${h.row + 1}`

// --- building a target out of a real sheet -----------------------------------

/**
 * One code path for the sheet on screen and for every other sheet in the book.
 *
 * `computed` is the grid's already-recalculated formula columns for the sheet
 * it is showing; without it the columns are recalculated here. Doing it in two
 * different ways is how the sheet you are looking at and the sheet you are not
 * come to disagree about what a formula column contains.
 */
export function buildTarget(
  doc: DashDoc, sheet: TableSheet, order: number[] | null, computed?: Map<string, Vec>,
  /** the hidden columns too, as a table on a spreadsheet has them */
  all = false,
): SearchTarget {
  const hidden = all ? new Set<string>() : hiddenSet(sheet)
  const visible = sheet.columns.filter((c) => !hidden.has(c.id))
  const rows = sheet.rids.reduce((a, [, c]) => a + c, 0)

  const comp = computed ?? seenColumns(doc, sheet)

  // (asked row after row: from where the one before was found)
  let at = 0, before = 0
  const rid = (row: number): number => {
    let i = row >= before ? before : 0
    for (let k = row >= before ? at : 0; k < sheet.rids.length; k++) {
      const [start, count] = sheet.rids[k]
      if (row < i + count) { at = k; before = i }
      if (row < i + count) return start + (row - i)
      i += count
    }
    return -1
  }
  const over = (colId: string, row: number): CellOverride | undefined =>
    sheet.cells?.[`${colId}:${rid(row)}`]
  const source = (colId: string, row: number): string | undefined => {
    const f = over(colId, row)?.f
    return typeof f === 'string' && f !== '' ? f : undefined
  }

  return {
    sheetId: sheet.id,
    sheetName: sheet.name,
    columns: visible.map((c) => ({
      id: c.id, name: c.name, type: c.type, format: c.format, formula: c.formula, kind: c.kind,
    })),
    order,
    rows,
    storedAt: (colId, row) => readCell(sheet.data[colId], row),
    overrideAt: over,
    sourceAt: source,
    valueAt: (colId, row) => {
      // (`comp` has the cells corrected by hand and the ones with a formula of their own)
      const v = comp.get(colId)
      return v ? v[row] : readCell(sheet.data[colId], row)
    },
    ridAt: (vis) => rid(order ? order[vis] : vis),
  }
}

// --- Replace -----------------------------------------------------------------

/**
 * What a typed value means in a column of this type — grid.ts's
 * `coerceForColumn`, handed in rather than imported. A replacement lands in a
 * cell exactly as a typed value does, and two copies of that rule is two
 * answers to "is 1,200 a number here?".
 */
export type Coerce = (text: string, type: ColumnType) => unknown

export interface ReplacePlan {
  patches: Patch[]
  /** cells that will change */
  done: number
  /** matches that will not, by reason — every one of these is shown to the user */
  skipped: Record<LeftAlone, number>
}

/** What Replace asks of the page, where it writes as somebody types. */
export interface ReplaceHow {
  doc: DashDoc
  /** a text typed in a column of a dataset */
  value(text: string, col: Column): unknown
  /** a text typed in a cell of a spreadsheet */
  read: ReadCell
  /** is this formula one that cannot be read? */
  wrong(formula: string): boolean
}

/**
 * Turn a list of hits into ONE undo step.
 *
 * Keyed by RID throughout, which is what makes this safe under a filter and a
 * sort alike: `setCells` names rows the document knows about, so the vector the
 * reader is looking through cannot re-target the write. The one case that reads
 * the view at all is choosing WHICH hits to rewrite, and the hits came from the
 * view on purpose.
 */
export function planReplace(
  hits: Hit[], sheets: Map<string, TableSheet>, q: FindQuery, repl: string,
  coerce: Coerce, how?: ReplaceHow,
): ReplacePlan {
  const skipped: Record<LeftAlone, number> = { computed: 0, formula: 0, 'display-only': 0, protected: 0, refused: 0 }
  const byGrid = new Map<string, Record<string, CanvasCell | null>>(), heads = new Map<string, TableSheet>()
  const named: Patch[] = []
  const grids = new Map<string, { sheet: CanvasSheet; fence: ReturnType<typeof fenceOf>; placed: ReturnType<typeof placedList> } | null>()
  const gridOf = (id: string) => {
    let g = grids.get(id)
    if (g === undefined) {
      const s = how?.doc.sheets.find((x): x is CanvasSheet => x.id === id && x.kind === 'canvas')
      grids.set(id, g = s ? { sheet: s, fence: fenceOf(how!.doc, s), placed: placedList(how!.doc, s.id) } : null)
    }
    return g
  }
  /** Is it a place that somebody has protected? With "warn" as well: that asks whoever types there, and nobody is asked here. */
  const guarded = (h: Hit): boolean => {
    const g = h.cell || h.table ? gridOf(h.sheetId) : null
    if (g) return g.fence(h.row, h.col, h.cell ?? '', h.table ? sheets.get(h.table) : undefined)
    return !!how && !!sheetProtection(sheets.get(h.sheetId) as Sheet | undefined)
  }
  const byCol = new Map<string, { sheet: string; col: string; rids: number[]; v: unknown[] }>()
  const byOver = new Map<string, { sheet: string; keys: string[]; v: Array<CellOverride | null> }>()
  let done = 0

  for (const h of hits) {
    if (h.locked) { skipped[h.locked]++; continue }
    if (guarded(h)) { skipped.protected++; continue }
    if (h.cell) {
      const g = gridOf(h.sheetId)
      if (!g || !how) continue
      const r = replacedCell(g.sheet, h, q, repl, how.read, how.wrong)
      if (r === 'refused') { skipped.refused++; continue }
      if (r === 'same') continue
      if (r === 'shown') { skipped['display-only']++; continue }
      done++
      let cells = byGrid.get(h.sheetId)
      if (!cells) byGrid.set(h.sheetId, cells = {})
      cells[h.cell] = r.cell
      continue
    }
    const sheet = sheets.get(h.table ?? h.sheetId)
    if (!sheet) continue
    if (h.part === 'header') {
      const j = gridOf(h.sheetId)?.placed.find((x) => x.table.id === sheet.id), now = heads.get(sheet.id) ?? sheet, was = now.columns.find((c) => c.id === h.colId)
      if (!j || !was) continue
      const hit = placedHit([{ ...j, table: now }], h.row, h.col)
      const next = replaceIn(was.name, q.query, repl, q.caseSensitive === true, q.wholeCell === true)
      const p = hit && next !== was.name ? placedTextPatch(hit, next, coerce) : null
      if (!p || 'refused' in p || !p.patches.length || protectionHits(how!.doc, p.patches).length) { skipped.refused++; continue }
      done++
      named.push(...p.patches)
      heads.set(sheet.id, { ...now, columns: now.columns.map((c) => (c.id === was.id ? { ...c, name: (p.patches[0] as Extract<Patch, { op: 'setColumn' }>).patch.name as string } : c)) })
      continue
    }
    const col = sheet.columns.find((c) => c.id === h.colId)
    if (!col) continue
    const key = `${h.colId}:${h.rid}`
    const existing = sheet.cells?.[key]
    const before = h.viaOverride && existing && 'v' in existing
      ? existing.v
      : readCell(sheet.data[h.colId], h.canonRow)
    const put = (x: string): string => replaceIn(x, q.query, repl, q.caseSensitive === true, q.wholeCell === true)
    let value: unknown
    if (Array.isArray(before)) {
      // (choices: each by itself, and one that is emptied goes. A comma that is put in makes two of it, one that it had does not.)
      if (before.some((x) => typeof x !== 'string')) { skipped.refused++; continue }
      value = q.wholeCell && before.length > 1 ? null : before.flatMap((x) => { const y = put(x); return y === x || !repl.includes(',') ? [y] : y.split(',').map((z) => z.trim()) }).filter((x, i, l) => x.trim() !== '' && l.indexOf(x) === i)
      if (value === null) { skipped.refused++; continue }
      // (`red, blue`, asked of the two together, is in neither)
      if (JSON.stringify(value) === JSON.stringify(before)) { if (repl !== q.query) skipped['display-only']++; continue }
    } else {
      const text = barText(before, col), next = put(text)
      if (next === text) continue
      value = how ? how.value(next, col) : coerce(next, col.type)
      if (how && value === before) { skipped['display-only']++; continue }
      // (`faalse` is no yes and no no, and a rating is one of so many stars)
      const odd = col.type === 'bool' ? typeof value !== 'boolean' : col.kind === 'rating' ? !(Number.isInteger(value) && Number(value) >= 0 && Number(value) <= (col.max ?? 5)) : false
      if (how && odd && value !== null) { skipped.refused++; continue }
    }
    const rule = how ? columnRule(col) : null
    if (rule?.on === 'reject' && violationOf(rule, value ?? '') !== null) { skipped.refused++; continue }
    done++
    if (h.viaOverride) {
      const e = byOver.get(sheet.id) ?? { sheet: sheet.id, keys: [], v: [] }
      e.keys.push(key)
      e.v.push({ ...(existing ?? {}), v: value })
      byOver.set(sheet.id, e)
    } else {
      const k = `${sheet.id}\u001F${h.colId}`
      const e = byCol.get(k) ?? { sheet: sheet.id, col: h.colId, rids: [], v: [] }
      e.rids.push(h.rid)
      e.v.push(value)
      byCol.set(k, e)
    }
  }

  const patches: Patch[] = []
  for (const [sheet, cells] of byGrid) patches.push({ op: 'setCanvasCells', sheet, cells })
  patches.push(...named)
  for (const e of byCol.values()) {
    patches.push({ op: 'setCells', sheet: e.sheet, col: e.col, rids: e.rids, v: e.v })
    // (a format that dash chose shows the decimals that came in)
    const s = sheets.get(e.sheet)!, wide = how ? widened(s, s.columns.find((c) => c.id === e.col)!, e.v) : []
    if (wide.length && !protectionHits(how!.doc, wide).length) patches.push(...wide)
  }
  for (const e of byOver.values()) {
    patches.push({ op: 'setOverrides', sheet: e.sheet, keys: e.keys, v: e.v, dropEmpty: true })
  }
  return { patches, done, skipped }
}

// --- the bar -----------------------------------------------------------------

export interface FindHost {
  store: Store
  grid: Grid
  /** where the bar is mounted — the grid's own host, which is `position: relative` */
  el: HTMLElement
  /** grid.ts's `coerceForColumn` — see `Coerce` */
  coerce: Coerce
  /** as somebody types: `ReplaceHow` without the document */
  how: Omit<ReplaceHow, 'doc'>
}

export interface FindUI {
  open(select?: boolean): void
  close(): void
  isOpen(): boolean
  /**
   * Set the query (and any option) and search NOW, skipping the debounce.
   *
   * The scripting entry point — and the one a rig can drive deterministically,
   * because everything else about this bar is deliberately time-based. It
   * writes the controls as well as the state: a bar that is searching
   * case-sensitively while its own Aa button is off is a bar that lies about
   * what it just told you.
   */
  setQuery(query: string, opts?: Partial<Omit<FindQuery, 'query'>> & { scope?: 'sheet' | 'book' }): void
  /** ⌘G / ⇧⌘G, and Enter inside the field */
  step(back: boolean): void
  /** the grid changed sheets under us */
  sheetChanged(): void
  /** the current results, for scripting and for the rig */
  results(): Hit[]
  index(): number
  destroy(): void
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Re-searching on every keystroke of a 5,000-row sheet is the one thing that would make this feel slow. */
const DEBOUNCE_MS = 120
/** so long it may take without a pause (nobody sees it), and so long between two */
const AT_ONCE = 40, SLICE = 12

interface Spot { sheet: string; row: number; col: number }
const sameSpot = (a: Spot, b: Spot): boolean => a.sheet === b.sheet && a.row === b.row && a.col === b.col
/** the same cell, though rows may have come in above it */
const sameHit = (a: Hit, b: Hit): boolean => a.sheetId === b.sheetId && a.cell === b.cell && a.table === b.table && a.colId === b.colId && a.rid === b.rid && a.part === b.part && (a.rid >= 0 || a.row === b.row)

class FindBar implements FindUI {
  private store: Store
  private grid: Grid
  private coerce: Coerce
  private how: Omit<ReplaceHow, 'doc'>
  private root: HTMLElement
  private q: HTMLInputElement
  private r!: HTMLInputElement
  private countEl: HTMLElement
  private noteEl: HTMLElement
  private opts: FindQuery = { query: '', caseSensitive: false, wholeCell: false, look: 'values' }
  private scope: 'sheet' | 'book' = 'sheet'
  private hits: Hit[] = []
  private at = -1
  /** matches that nobody can see (`Walk.hidden`) */
  private hidden = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** guards the re-search that a sheet switch of our OWN making would trigger */
  private jumping = false
  private offDoc: () => void
  private offView: () => void
  private onKey: (e: KeyboardEvent) => void

  constructor(host: FindHost) {
    this.store = host.store
    this.grid = host.grid
    this.coerce = host.coerce
    this.how = host.how
    this.root = document.createElement('div')
    this.root.className = 'dx-find'
    this.root.hidden = true
    this.root.setAttribute('role', 'search')
    this.root.innerHTML = this.markup()
    host.el.appendChild(this.root)

    this.q = this.root.querySelector<HTMLInputElement>('.dx-find-q')!
    this.countEl = this.root.querySelector<HTMLElement>('.dx-find-count')!
    this.noteEl = this.root.querySelector<HTMLElement>('.dx-find-note')!
    this.wire()

    // A LISTENER, NOT A KEY LIST. `keyToAction` in select.ts is the single
    // description of this application's keyboard (help.ts's card is generated
    // from it), so the bar asks the map what a keystroke means rather than
    // testing for 'f' itself. CAPTURE phase, exactly as help.ts claims '?':
    // main.ts's own document handler bails out when focus is in an input, so a
    // bubble-phase ⌘F would not open the bar from the title field, and Escape
    // inside the bar would never reach anything.
    this.onKey = (e: KeyboardEvent) => this.handleKey(e)
    document.addEventListener('keydown', this.onKey, true)

    // The results describe a document and a view. When either moves — an edit,
    // a filter, a sort — they are stale, and a stale hit list points the
    // selection at rows that have moved.
    const refresh = () => {
      if (!this.open_) return
      // What was under way looked at another document: its rows are not those of this one.
      const cut = !!this.job, leads = cut && this.leads
      this.stale = true
      this.job = null
      clearTimeout(this.timer); clearTimeout(this.going)
      // (the grid has not been told yet that its sheet is gone; and a search that takes its time
      // waits until whoever types has stopped)
      const gone = !this.store.doc.sheets.some((s) => s.id === this.grid.showingId()), now = performance.now()
      if (cut && !this.cutAt) this.cutAt = now
      // (somebody who does not stop: after a second it is done in one go, or it would never end)
      const enough = this.cutAt > 0 && now - this.cutAt > 1000
      if (gone || cut || enough || this.lastMs > 60) this.timer = setTimeout(() => this.run(leads, true, enough ? Infinity : AT_ONCE), gone || enough ? 0 : DEBOUNCE_MS)
      else this.run(false, true)
    }
    this.offDoc = this.store.on('doc', refresh)
    this.offView = this.store.on('view', refresh)
  }

  private open_ = false

  private markup(): string {
    // Read-only workbooks get the whole FIND half and none of the Replace half.
    // Find is a read; a Replace control that is present and refuses is a worse
    // answer than one that was never offered.
    const ro = this.store.readOnly
    return `<div class="dx-find-line">` +
      `<input class="dx-find-q" type="search" spellcheck="false" autocomplete="off" ` +
      `placeholder="${esc(t('Find in this sheet'))}" aria-label="${esc(t('Find'))}">` +
      `<span class="dx-find-count" aria-live="polite"></span>` +
      `<button class="dx-find-b dx-find-prev" title="${esc(t('Previous match (⇧⏎)'))}">↑</button>` +
      `<button class="dx-find-b dx-find-next" title="${esc(t('Next match (⏎)'))}">↓</button>` +
      `<button class="dx-find-b dx-find-x" title="${esc(t('Close find (Esc)'))}">✕</button>` +
      `</div>` +
      `<div class="dx-find-line dx-find-opts">` +
      `<button class="dx-find-t" data-o="case" title="${esc(t('Match case'))}">Aa</button>` +
      `<button class="dx-find-t" data-o="whole" title="${esc(t('Match the whole cell'))}">${esc(t('Whole cell'))}</button>` +
      `<select class="dx-find-look" title="${esc(t('Search the values on screen, or the formulas behind them'))}">` +
      `<option value="values">${esc(t('Values'))}</option>` +
      `<option value="formulas">${esc(t('Formulas'))}</option></select>` +
      `<select class="dx-find-scope" title="${esc(t('How far to search'))}">` +
      `<option value="sheet">${esc(t('This sheet'))}</option>` +
      `<option value="book">${esc(t('All sheets'))}</option></select>` +
      (ro ? '' : `<button class="dx-find-t dx-find-rt">${esc(t('Replace…'))}</button>`) +
      `</div>` +
      (ro ? '' : `<div class="dx-find-line dx-find-rep" hidden>` +
        `<input class="dx-find-r" spellcheck="false" autocomplete="off" ` +
        `placeholder="${esc(t('Replace with'))}" aria-label="${esc(t('Replace with'))}">` +
        `<button class="dx-find-b dx-find-r1">${esc(t('Replace'))}</button>` +
        `<button class="dx-find-b dx-find-ra">${esc(t('Replace all'))}</button>` +
        `</div>`) +
      `<div class="dx-find-note" aria-live="polite"></div>`
  }

  private wire(): void {
    this.q.addEventListener('input', () => {
      this.opts = { ...this.opts, query: this.q.value }
      this.schedule(false)
    })
    this.q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.step(e.shiftKey) }
    })
    const on = (sel: string, fn: () => void): void => {
      this.root.querySelector<HTMLElement>(sel)?.addEventListener('click', (e) => {
        e.preventDefault(); fn()
      })
    }
    on('.dx-find-next', () => this.step(false))
    on('.dx-find-prev', () => this.step(true))
    on('.dx-find-x', () => this.close())
    for (const b of this.root.querySelectorAll<HTMLElement>('.dx-find-t[data-o]')) {
      b.addEventListener('click', () => {
        const o = b.dataset.o
        if (o === 'case') this.opts = { ...this.opts, caseSensitive: !this.opts.caseSensitive }
        else this.opts = { ...this.opts, wholeCell: !this.opts.wholeCell }
        b.classList.toggle('on',
          o === 'case' ? this.opts.caseSensitive === true : this.opts.wholeCell === true)
        this.schedule(false)
      })
    }
    const look = this.root.querySelector<HTMLSelectElement>('.dx-find-look')!
    look.addEventListener('change', () => {
      this.opts = { ...this.opts, look: look.value as LookIn }
      this.schedule(false)
    })
    const scope = this.root.querySelector<HTMLSelectElement>('.dx-find-scope')!
    scope.addEventListener('change', () => {
      this.scope = scope.value === 'book' ? 'book' : 'sheet'
      // The placeholder is the plainest place to say what is being searched —
      // it is in the field the user is typing into.
      this.q.placeholder = this.scope === 'book' ? t('Find in all sheets') : t('Find in this sheet')
      this.schedule(false)
    })
    const rt = this.root.querySelector<HTMLElement>('.dx-find-rt')
    if (rt) {
      const row = this.root.querySelector<HTMLElement>('.dx-find-rep')!
      this.r = this.root.querySelector<HTMLInputElement>('.dx-find-r')!
      rt.addEventListener('click', () => {
        row.hidden = !row.hidden
        rt.classList.toggle('on', !row.hidden)
        if (!row.hidden) this.r.focus()
      })
      this.r.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.replaceCurrent() }
      })
      on('.dx-find-r1', () => this.replaceCurrent())
      on('.dx-find-ra', () => this.replaceAll())
    }
  }

  private handleKey(e: KeyboardEvent): void {
    // Escape closes, from anywhere the bar can be reached from. A cell editor
    // stops its own keydown before it ever gets here (grid.ts `edit`), so this
    // cannot steal the Esc that cancels an edit.
    if (e.key === 'Escape' && this.open_) {
      e.preventDefault(); e.stopPropagation(); this.close(); return
    }
    const mod = e.metaKey || e.ctrlKey, on = e.target as HTMLElement | null
    // (F3 where somebody types in a cell or in the bar is theirs)
    if (e.altKey || (!mod && (e.key !== 'F3' || e.shiftKey || (!!on?.closest?.('input, textarea, [contenteditable="true"]') && !this.root.contains(on))))) return
    const a = keyToAction(e)
    if (!a) return
    // GIVE ⌘F BACK when the grid is not on screen — the dashboard hides it.
    // The claim to this key is earned by the virtualiser: where the browser's
    // own find would be WRONG, we take it, and where the browser can see
    // everything there is to see (a dashboard renders its whole content) taking
    // it would be a downgrade, plus a focused field nobody can see.
    if ((a.kind === 'find' || a.kind === 'findNext') && !this.gridVisible()) return
    // (on a Mac ⌃H is Backspace to whoever types)
    if (a.kind === 'replace' && /Mac|iPhone|iPad/.test(navigator.platform) && (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return
    if (a.kind === 'replace' && this.gridVisible()) { e.preventDefault(); e.stopPropagation(); this.open(true); this.replacing(); return }
    if (a.kind === 'find') { e.preventDefault(); e.stopPropagation(); this.open(true); return }
    if (a.kind === 'findNext') { e.preventDefault(); e.stopPropagation(); this.step(a.back) }
  }

  /** Is the grid this bar belongs to actually painted? */
  private gridVisible(): boolean {
    const host = this.root.parentElement
    return !!host && host.offsetParent !== null
  }

  /** ⌃H: with the field for what comes instead; the caret stays in what is looked for */
  private replacing(): void {
    const row = this.root.querySelector<HTMLElement>('.dx-find-rep')
    if (!row) return
    row.hidden = false
    this.root.querySelector('.dx-find-rt')!.classList.add('on')
  }

  open(select = true, leads = true): void {
    const was = this.open_
    this.open_ = true
    this.root.hidden = false
    // Seed from the selection the way every editor does: whatever is in the
    // active cell is overwhelmingly what you were about to type.
    this.q.focus()
    if (select) this.q.select()
    // (it was open, and what is under way goes on)
    if (was && (this.job || this.then)) return
    this.run(leads)
  }

  close(): void {
    this.open_ = false
    this.root.hidden = true
    clearTimeout(this.timer); clearTimeout(this.going)
    this.job = null; this.then = null; this.cutAt = 0
    this.hits = []; this.hidden = 0
    this.at = -1
    this.marked = this.from = this.landed = null
    this.noteEl.dataset.sticky = ''
    this.ranSig = '\u0000'
    this.grid.clearFindMarks()
    this.grid.focusGrid()
  }

  isOpen(): boolean { return this.open_ }
  results(): Hit[] { return this.hits }
  index(): number { return this.at }

  setQuery(
    query: string, o: Partial<Omit<FindQuery, 'query'>> & { scope?: 'sheet' | 'book' } = {},
  ): void {
    if (!this.open_) this.open(false)
    this.q.value = query
    this.opts = {
      query,
      caseSensitive: o.caseSensitive ?? this.opts.caseSensitive,
      wholeCell: o.wholeCell ?? this.opts.wholeCell,
      look: o.look ?? this.opts.look,
    }
    if (o.scope) this.scope = o.scope
    this.syncControls()
    this.at = -1
    this.schedule(true)
  }

  /** Push the current options back onto the controls, so the bar cannot misreport itself. */
  private syncControls(): void {
    const set = (sel: string, on: boolean): void => {
      this.root.querySelector<HTMLElement>(sel)?.classList.toggle('on', on)
    }
    set('.dx-find-t[data-o="case"]', this.opts.caseSensitive === true)
    set('.dx-find-t[data-o="whole"]', this.opts.wholeCell === true)
    const look = this.root.querySelector<HTMLSelectElement>('.dx-find-look')
    if (look) look.value = this.opts.look ?? 'values'
    const scope = this.root.querySelector<HTMLSelectElement>('.dx-find-scope')
    if (scope) scope.value = this.scope
    this.q.placeholder = this.scope === 'book' ? t('Find in all sheets') : t('Find in this sheet')
  }

  sheetChanged(): void {
    if (this.jumping || !this.open_) return
    this.at = -1
    this.landed = null
    if (this.scope === 'sheet') this.noteEl.dataset.sticky = ''
    // (somebody has opened a tab, to see it where they left it)
    this.run(false, this.scope === 'book')
  }

  private schedule(now: boolean): void {
    clearTimeout(this.timer)
    // Another search: what was asked of the one before, and was waiting for it, is not asked of this one,
    // and what was said of it is no longer true.
    this.then = null
    this.noteEl.dataset.sticky = ''
    this.noteEl.hidden = true
    this.countEl.textContent = this.q.value === '' ? '' : '…'
    if (now) { this.run(); return }
    this.timer = setTimeout(() => this.run(), DEBOUNCE_MS)
  }

  /**
   * The sheets of this search, each in pieces. A spreadsheet has the tables that lie on it, and
   * those have no turn of their own; a pivot has no cells that somebody typed. The sheet on screen
   * goes first and the ones after it follow, so that Enter goes on from where the reader is.
   */
  private* search(q: FindQuery, w: Walk): Generator<void, void> {
    const doc = this.store.doc, id = this.grid.showingId(), lying = judgePlacements(doc).honoured
    const from = doc.sheets.findIndex((s) => s.id === id)
    const list = this.scope === 'sheet' ? doc.sheets.slice(from, from + 1) : [...doc.sheets.slice(from), ...doc.sheets.slice(0, from)]
    for (const s of list) {
      if (s.kind === 'canvas') yield* walkCells(doc, s, q, calculated(doc).get(s.id), (x) => seenColumns(doc, x), w)
      else if (s.kind === 'table' && (s.id === id || !lying.has(s.id))) {
        const order = this.store.order[s.id] ?? null, computed = s.id === id ? this.grid.computed as Map<string, Vec> : seenColumns(doc, s), n = w.hits.length
        yield* walkTarget(buildTarget(doc, s, order, computed), q, w)
        if (!order && !hiddenSet(s).size) continue
        const all: Walk = { hits: [], hidden: 0 }
        yield* walkTarget(buildTarget(doc, s, null, computed, true), q, all)
        w.hidden += Math.max(0, all.hits.length - (w.hits.length - n))
      }
    }
  }

  /** the search that is under way */
  private job: Generator<void, void> | null = null
  private walk: Walk = { hits: [], hidden: 0 }
  private going: ReturnType<typeof setTimeout> | undefined
  /** what waits for its end */
  private then: (() => void) | null = null
  /** …and that is "Replace all": a step or a single one asked for meanwhile does not take its place */
  private all = false
  private didAll = { at: -1e9, what: '' }
  /** since when edits have been cutting it short */
  private cutAt = 0
  /** the document has changed since */
  private stale = false
  private began = 0
  /** may the search take the reader to its first match? Not when it is done again because of an edit */
  private leads = true
  /** where the cursor was when it began */
  private start: Spot | null = null

  /** `same`: the search that was, done again; what waits for it still does */
  private run(leads = true, same = false, ms = AT_ONCE): void {
    if (!this.open_) return
    clearTimeout(this.timer); clearTimeout(this.going)
    this.job = null
    this.stale = false
    if (!same) this.then = null
    const q = this.opts
    this.ranSig = this.sig()
    if (q.query === '') {
      this.hits = []; this.at = -1; this.hidden = 0; this.then = null
      this.grid.clearFindMarks()
      this.paintCount()
      return
    }
    this.leads = leads
    if (!same) this.start = this.spot()
    this.began = performance.now()
    this.job = this.search(q, this.walk = { hits: [], hidden: 0 })
    this.pump(ms)
  }

  /** On with the search for so long; then the page has its turn. */
  private pump(ms: number): void {
    const end = performance.now() + ms
    while (this.job) {
      if (this.job.next().done) { this.job = null; this.found(); return }
      if (performance.now() > end) break
    }
    this.countEl.textContent = '…'
    this.going = setTimeout(() => this.pump(SLICE), 0)
  }

  /** `do` once the results are there and are those of the document as it is */
  private when(act: () => void, all = false): void {
    if (this.then && this.all && !all) return
    clearTimeout(this.timer)
    this.then = act
    this.all = all
    if (this.stale || this.ranSig !== this.sig()) { this.run(false, true); return }
    if (!this.job) { this.then = null; act() }
  }

  private found(): void {
    const keep = this.at >= 0 ? this.hits[this.at] : null
    this.hits = this.walk.hits
    this.hidden = this.walk.hidden
    this.cutAt = 0
    this.lastMs = performance.now() - this.began
    // Hold the reader's place across a re-search where we can: an edit
    // elsewhere in the sheet should not throw them back to match 1.
    this.at = keep ? this.hits.findIndex((h) => sameHit(h, keep)) : -1
    const then = this.then
    this.then = null
    // INCREMENTAL: land on the first match as the query is typed, the way ⌘F
    // behaves everywhere else — the match may be nowhere near the viewport, and
    // answering "how many" without "where" is answering the easier half. The
    // first one FROM THE CURSOR ON, as in Excel; and while somebody goes on
    // typing, from where the cursor was before the search moved it. An edit
    // moves nobody: whoever types in the sheet has the cursor.
    // Nor does a search that ends late: whoever has gone elsewhere meanwhile types there.
    const on = this.spot(), typing = document.activeElement?.closest?.('.dg-editing')
    if (this.at < 0 && this.hits.length && this.leads && !then && !typing && this.start && sameSpot(on, this.start)) {
      if (!this.landed || !sameSpot(on, this.landed)) this.from = on
      this.at = Math.max(0, this.after(this.from ?? on, false, true))
      this.jumpTo(this.at)
      this.landed = this.spot()
    } else {
      this.marks()
      this.paintCount()
    }
    then?.()
  }

  private from: Spot | null = null
  private landed: Spot | null = null
  private spot(): Spot { const c = this.grid.sel.cursor; return { sheet: this.grid.showingId(), row: c.row, col: c.col } }
  /** The first match after a place, or before it; `here`: or in it. -1: none on that sheet, on that side. */
  private after(p: Spot, back: boolean, here = false): number {
    const ord = (h: Hit): number => h.row - p.row || h.col - p.col
    if (back) { for (let i = this.hits.length - 1; i >= 0; i--) if (this.hits[i].sheetId === p.sheet && ord(this.hits[i]) < 0) return i; return this.hits.length - 1 }
    const i = this.hits.findIndex((h) => h.sheetId !== p.sheet || (here ? ord(h) >= 0 : ord(h) > 0))
    return i < 0 ? 0 : i
  }

  /** how long the last search took — reported in the bar's title, and measurable */
  lastMs = 0

  private marked: { hits: Hit[]; id: string } | null = null
  private marks(): void {
    const id = this.grid.showingId()
    const cur = this.at >= 0 && this.hits[this.at]?.sheetId === id ? this.hits[this.at] : null
    // (all of them are marked once, and not at every step from one to the next)
    if (this.marked?.hits === this.hits && this.marked.id === id) { this.grid.setFindCur(cur); return }
    this.marked = { hits: this.hits, id }
    this.grid.setFindMarks(this.hits.filter((h) => h.sheetId === id), cur)
  }

  private paintCount(): void {
    const n = this.hits.length
    if (this.opts.query === '') { this.countEl.textContent = ''; this.noteEl.hidden = true; return }
    // `at` is -1 while the reader is on none of them: after an edit the search moves nobody.
    this.countEl.textContent = n === 0 ? t('No matches')
      : this.at < 0 ? t('{n} found', { n })
        : t('{i} of {n}').replace('{i}', String(this.at + 1)).replace('{n}', String(n))
    this.countEl.classList.toggle('none', n === 0)
    this.countEl.title = t('{n} match(es) in {ms} ms').replace('{n}', String(n))
      .replace('{ms}', String(Math.round(this.lastMs)))
    if (this.noteEl.dataset.sticky === '1') return
    const cur = this.at >= 0 ? this.hits[this.at] : null
    const said = [
      // In workbook scope the sheet a match landed on is half the answer.
      cur && this.scope === 'book' ? `${cur.sheetName} · ${hitRef(cur)}` : '',
      this.hidden ? t('Not counted, because hidden: {n}.', { n: this.hidden }) : '',
      this.scope === 'book' && this.store.doc.sheets.some((s) => s.kind === 'pivot') ? t('Pivots are not searched.') : '',
    ].filter(Boolean)
    this.noteEl.classList.remove('warn')
    this.noteEl.hidden = !said.length
    this.noteEl.textContent = said.join(' · ')
  }

  /**
   * What produced the hit list currently held. Enter cancels the pending
   * debounce, so without this a reader who types and presses Enter inside 120ms
   * — which is most readers — walked the PREVIOUS query's matches: the count
   * said one thing and the grid jumped somewhere else entirely. Measured in the
   * browser before this existed.
   */
  private ranSig = '\u0000'
  private sig(): string {
    const o = this.opts
    return JSON.stringify([o.query, o.caseSensitive ?? false, o.wholeCell ?? false,
      o.look ?? 'values', this.scope])
  }

  step(back: boolean): void {
    if (!this.open_) {
      // (a search from before goes on, as Excel's "find next" does with its window closed)
      const again = this.q.value !== ''
      this.open(true, !again)
      if (!again) return
    }
    if (this.opts.query !== this.q.value) this.opts = { ...this.opts, query: this.q.value }
    this.when(() => {
      if (!this.hits.length) { this.paintCount(); return }
      // From where the reader is, who may have gone elsewhere since the last match.
      const cur = this.at >= 0 ? this.hits[this.at] : null, on = this.spot()
      this.at = cur && sameSpot(on, { sheet: cur.sheetId, row: cur.row, col: cur.col })
        ? stepIndex(this.hits.length, this.at, back ? -1 : 1) : this.after(on, back)
      this.landed = null
      this.jumpTo(this.at)
    })
  }

  private jumpTo(i: number): void {
    const h = this.hits[i]
    if (!h) return
    this.noteEl.dataset.sticky = ''
    if (h.sheetId !== this.grid.showingId()) {
      this.jumping = true
      try { this.grid.setSheet(h.sheetId) } finally { this.jumping = false }
      // (what is typed in the formula bar has to be entered first, and could not be)
      if (this.grid.showingId() !== h.sheetId) return
    }
    // THE WHOLE POINT: the row may not be in the DOM at all. `revealCell`
    // scrolls it into the window and selects it, and does NOT take focus —
    // the reader is still typing in the find field.
    this.grid.revealCell(h.row, h.col, { focus: false })
    this.marks()
    this.paintCount()
    this.aside()
  }

  /** The bar does not lie on what it found: then it goes to the other end of the sheet. */
  private aside(): void {
    const c = this.root.parentElement?.querySelector('.dg-find-cur')?.getBoundingClientRect?.(), b = this.root.getBoundingClientRect?.()
    if (c && b && c.left < b.right && c.right > b.left && c.top < b.bottom && c.bottom > b.top) this.root.classList.toggle('low')
  }

  // --- Replace ---------------------------------------------------------------

  /** The match that the reader is on. On none of them: to the next one, which they see before it changes. */
  private replaceCurrent(): void {
    if (this.store.readOnly) return
    if (this.opts.query !== this.q.value) this.opts = { ...this.opts, query: this.q.value }
    const repl = this.r?.value ?? ''
    this.when(() => {
      const cur = this.at >= 0 ? this.hits[this.at] : null
      if (!cur || !sameSpot(this.spot(), { sheet: cur.sheetId, row: cur.row, col: cur.col })) { this.step(false); return }
      this.apply([cur], true, repl)
    })
  }

  private replaceAll(): void {
    if (this.store.readOnly) return
    if (this.opts.query !== this.q.value) this.opts = { ...this.opts, query: this.q.value }
    // (what stands there when it is asked for, and not when a long search has ended)
    const repl = this.r?.value ?? ''
    // (the second click of a double one would say that nothing was replaced)
    const what = this.sig() + repl
    if (what === this.didAll.what && performance.now() - this.didAll.at < 500) return
    this.when(() => { this.apply(this.hits, false, repl); this.didAll = { at: performance.now(), what } }, true)
  }

  private apply(hits: Hit[], single: boolean, repl: string): void {
    const sheets = new Map<string, TableSheet>()
    for (const s of this.store.doc.sheets) if (s.kind === 'table') sheets.set(s.id, s)
    const plan = planReplace(hits, sheets, this.opts, repl, this.coerce, { doc: this.store.doc, ...this.how })
    if (plan.patches.length) {
      const n = this.store.revision
      this.store.commit(plan.patches)
      // (refused as a whole: whoever refused it says so)
      if (this.store.revision === n) return
    }
    const k = plan.skipped, parts: string[] = [t('{n} replaced').replace('{n}', String(plan.done))]
    // SAY WHAT WAS REFUSED, and why. A Replace all that quietly rewrites 40 of
    // 47 matches is the failure mode this whole feature is guarding against.
    if (k.computed) parts.push(t('{n} in computed columns left alone').replace('{n}', String(k.computed)))
    if (k.formula) parts.push(t('{n} hold formulas and were left alone').replace('{n}', String(k.formula)))
    if (k['display-only']) {
      parts.push(t('{n} matched only the formatted text, not the stored value')
        .replace('{n}', String(k['display-only'])))
    }
    if (k.protected) parts.push(t('{n} in protected cells left alone', { n: k.protected }))
    if (k.refused) parts.push(t('{n} would not be taken there and were left alone', { n: k.refused }))
    if (!single && this.hidden) parts.push(t('Not changed, because hidden: {n}.', { n: this.hidden }))
    this.noteEl.hidden = false
    this.noteEl.dataset.sticky = '1'
    this.noteEl.textContent = parts.join(' · ')
    this.noteEl.classList.toggle('warn', parts.length > 1)
    // on to the NEXT match, as Excel does; where nothing was changed the reader reads why
    if (single && plan.done) this.step(false)
  }

  destroy(): void {
    clearTimeout(this.timer); clearTimeout(this.going)
    document.removeEventListener('keydown', this.onKey, true)
    this.offDoc(); this.offView()
    this.root.remove()
  }
}

export function mountFind(host: FindHost): FindUI {
  const bar = new FindBar(host)
  // The scripting handle, beside main.ts's `__sync`. An agent (and the browser
  // rig) needs a way to drive a search and read its results without synthesising
  // keystrokes.
  ;(globalThis as unknown as Record<string, unknown>).__find = bar
  return bar
}
