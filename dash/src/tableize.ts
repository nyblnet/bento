// Format as table / Convert to range — the bridge, done in place.
//
// docs/dash-unified.md. The two-kinds design's bridge was a COPY in each
// direction (promote.ts says why: other formulas point into the range by
// position, and nothing could keep them pointing at the right cell). Placement
// removes that reason. A table placed exactly over its old range is read at the
// same addresses (placedsource.ts), so formatting a range as a table can
// CONSUME the range, and converting it back can put every cell where it was.
//
// Both return store PATCHES, so each is one undo step and travels to every
// replica through the ops the sync engine already has (setSheet,
// setCanvasCells, setOverrides). Neither mutates the document it is given.

import { SHEET_COLS, SHEET_ROWS, colToLetters, formatRef, formatSpan, mapNames, mapRefs, qualify, sameSheet, type RefUnit } from './a1.ts'
import { cellKey, recalcWorkbook, workbookSources } from './cellformula.ts'
import { linkedColumns } from './linkedcols.ts'
import type { CanvasCell, CanvasSheet, DashDoc, TableSheet } from './model.ts'
import { judgePlacements, overlaps, placedOn, tableRect, hasTotals, tableRows, type Judged } from './placement.ts'
import { flattenToSpreadsheet, promoteRange, type CellBox, type PromoteFinding, type PromoteResult } from './promote.ts'
import { columnWords, ownColumns } from './colnames.ts'
import { answersByRow, isErr } from './formula.ts'
import { placedReader, ridOf } from './placedgrid.ts'
import { TYPE_LABEL } from './format.ts'
import { optionsIn, safeHref } from './kinds.ts'
import { dressOfColumn } from './looks.ts'
import { seenColumns } from './seencolumns.ts'
import { applyPatch, readCell, type Patch } from './store.ts'
import { planUnmerge } from './merge.ts'
import { mapStructured } from './a1.ts'
import { chartsToCells } from './sheetchart.ts'
import { t } from './i18n.ts'
import { resolveStructured, tableIndex } from './structured.ts'

const key = (row: number, col: number): string => formatRef({ row, col, absRow: false, absCol: false })

/**
 * Why Format as table refused, for a caller that says it in the reader's
 * language (`message` is the English, for scripts and the rig).
 */
export type TableizeRefusal = 'not-grid' | 'empty' | 'header-only' | 'no-room' | 'overlap' | 'formulas'

export type TableizeResult =
  | { ok: true; patches: Patch[]; findings: PromoteFinding[]; placed: { on: string; r: number; c: number }; id: string }
  | {
      ok: false; message: string; findings: PromoteFinding[]; code: TableizeRefusal
      /** code 'formulas': the cells whose formulas would become values, A1 spelling */
      cells?: string[]
    }

/**
 * Make `box` on grid `gridId` a table, in place.
 *
 * The header comes from the range when it has one; when it does not, the table
 * needs the row ABOVE for its header, and that row must be empty across the
 * table's columns — Excel inserts a row there, which would move cells other
 * formulas point at, so this asks for room instead of making it.
 *
 * VALUES ARE KEPT EXACTLY. The range is consumed, so every formula elsewhere
 * that reads it reads the TABLE now: a column is typed only when typing changes
 * no value in it ('02134' stays text, and a column of 5, "n/a", 7 keeps its
 * numbers as numbers), otherwise it is a text column holding each value as it
 * was (`keepValues`).
 *
 * FORMULAS. A column whose every cell is the same row-relative formula becomes
 * a calculated column, as in Excel. Any OTHER formula in the range — one that
 * reads outside it (a `$F$1` rate, a running total), or differs from row to row
 * — cannot stay a live formula in a placed table (placedsource.ts, KNOWN
 * LIMIT). It is never frozen silently: without `freeze` this REFUSES with code
 * 'formulas' and the cells, so the caller can ask; with `freeze: true` those
 * cells keep the value they compute now and a finding names them.
 */
export function formatAsTable(
  doc: DashDoc, gridId: string, box: CellBox,
  opts: { sheetId: string; name: string; header?: boolean | 'auto'; at?: string; freeze?: boolean },
): TableizeResult {
  const grid = doc.sheets.find((s) => s.id === gridId)
  if (!grid || grid.kind !== 'canvas') return { ok: false, findings: [], code: 'not-grid', message: t('Only a range on a sheet can become a table.') }
  const g = grid as CanvasSheet
  // The range AS SELECTED may not touch a table (Excel judges the selection,
  // before any trimming could shrink it clear of one).
  const asked = { r0: box.top, c0: box.left, r1: box.bottom, c1: box.right }
  const inside = placedOn(doc, gridId).find((p) => overlaps(p.rect, asked))
  if (inside) {
    return { ok: false, findings: [], code: 'overlap', message: t('That range overlaps the table “{name}”.', { name: inside.table.name }) }
  }
  const computed = recalcWorkbook(workbookSources(doc, linkedColumns(doc))).get(gridId)?.values
  const promote = (cells: Record<string, CanvasCell>) => promoteRange({ cells, computed }, box, {
    sheetId: opts.sheetId, name: opts.name, header: opts.header ?? 'auto', from: g.name, at: opts.at,
  })
  let res = promote(g.cells)
  let source = g.cells
  if (!res.ok) {
    return { ...res, code: res.empty ? 'empty' : 'header-only' }
  }
  // FORMULAS that cannot stay formulas: everything not lifted into a
  // calculated column — per-cell ones (a placed table would read them in its
  // own coordinates and show a stale value), ones promote dropped because they
  // read outside the range, and a formula in the header row (a column name is
  // text, as in Excel).
  {
    const left = res.used.left
    const lifted = new Set(res.sheet.columns.flatMap((c, i) => (c.formula ? [left + i] : [])))
    const firstBody = res.header ? res.used.top + 1 : res.used.top
    const lost: string[] = []
    for (let row = res.used.top; row <= res.used.bottom; row++) {
      for (let col = res.used.left; col <= res.used.right; col++) {
        if (typeof g.cells[key(row, col)]?.f !== 'string') continue
        if (row >= firstBody && lifted.has(col)) continue
        lost.push(key(row, col))
      }
    }
    if (lost.length && !opts.freeze) {
      return {
        ok: false, code: 'formulas', cells: lost, findings: res.findings,
        message: t('Formulas that cannot stay formulas in a table: {n} ({cells}). A table’s formula belongs to its whole column and reads only its own row. Nothing was changed.', { n: lost.length, cells: lost.slice(0, 4).join(', ') + (lost.length > 4 ? ', …' : '') }),
      }
    }
    if (lost.length) {
      const frozen: Record<string, CanvasCell> = { ...g.cells }
      for (const k of lost) {
        const { f: _f, ...rest } = g.cells[k]
        const p = posOfKey(k)
        const v = computed?.get(cellKey(p.row, p.col))
        frozen[k] = { ...rest, v: isErr(v) ? v.code : v ?? null }
      }
      const again = promote(frozen)
      if (!again.ok) return { ...again, code: 'header-only' }
      res = again
      source = frozen
      const n = lost.length
      res.findings.push({
        severity: 'suspicious', code: 'formula-valued',
        message: t('Formulas replaced by the values computed now: {n} ({cells}). A table’s formula belongs to its whole column. Undo brings them back; Convert to range does not.', { n, cells: lost.slice(0, 4).join(', ') + (n > 4 ? ', …' : '') }),
      })
    }
  }
  keepValues(res, source)
  const { used } = res
  let r = used.top
  if (!res.header) {
    r = used.top - 1
    const free = r >= 0 && Array.from({ length: used.right - used.left + 1 }, (_, i) => used.left + i)
      .every((c) => isBlank(g.cells[key(r, c)]))
    if (!free) {
      return {
        ok: false, findings: res.findings, code: 'no-room',
        message: t('This range has no header row, and the row above it is not empty. Add a row of column names, or make room above the range.'),
      }
    }
  }
  // Its notes go along with the values. A heading has none in a table: its note goes to the first value under it.
  for (let row = used.top; row <= used.bottom; row++) for (let col = used.left; col <= used.right; col++) {
    const note = g.cells[key(row, col)]?.note, c = res.sheet.columns[col - used.left], first = res.header ? used.top + 1 : used.top
    if (typeof note !== 'string' || !note || !c || first > used.bottom) continue
    const k = `${c.id}:${ridOf(res.sheet, Math.max(row, first) - first)}`, had = (res.sheet.cells ??= {})[k], held = typeof had?.note === 'string' ? had.note : ''
    res.sheet.cells[k] = { ...had, note: held ? `${held}\n\n${note}` : note }
  }
  const placed = { on: gridId, r, c: used.left }
  // The table is the range now, not a copy of it: drop the copy's provenance.
  const sheet: TableSheet = { ...res.sheet, steps: [], placed }
  const rect = tableRect(sheet, placed)
  const clash = placedOn(doc, gridId).find((p) => overlaps(p.rect, rect))
  if (clash) {
    return { ok: false, findings: res.findings, code: 'overlap', message: t('That range overlaps the table “{name}”.', { name: clash.table.name }) }
  }
  const cleared: Record<string, null> = {}
  for (let row = used.top; row <= used.bottom; row++) {
    for (let col = used.left; col <= used.right; col++) if (g.cells[key(row, col)] !== undefined) cleared[key(row, col)] = null
  }
  const at = doc.sheets.findIndex((s) => s.id === gridId) + 1
  return {
    ok: true,
    id: sheet.id,
    // in place, so the copy's reassurance ("the range is unchanged") is false here
    findings: res.findings.filter((f) => f.code !== 'copy-not-move' && f.code !== 'formula-dropped'),
    placed,
    patches: [
      { op: 'setSheet', id: sheet.id, sheet, at },
      ...(Object.keys(cleared).length ? [{ op: 'setCanvasCells', sheet: gridId, cells: cleared } as Patch] : []),
    ],
  }
}

/**
 * Make every non-formula column of `res` hold EXACTLY what its cells held.
 *
 * promote.ts types a column for a COPY, where coercing is a fair reading of
 * the data and the originals stay on the spreadsheet. In place there is no
 * original: the table is what every formula reads. So a column keeps the type
 * promote inferred only when that type changes no value; otherwise it is a
 * text column whose stored values are the cells' own (numbers stay numbers,
 * so =SUM over it still adds them; '02134' stays '02134'). `source` is the
 * cell map the final promote read, formulas already frozen to values.
 */
function keepValues(res: Extract<PromoteResult, { ok: true }>, source: Record<string, CanvasCell>): void {
  const { used, sheet } = res
  const firstBody = res.header ? used.top + 1 : used.top
  const n = used.bottom - firstBody + 1
  sheet.columns.forEach((col, i) => {
    if (typeof col.formula === 'string' && col.formula.trim()) return
    const orig: unknown[] = []
    for (let r = 0; r < n; r++) {
      const cell = source[key(firstBody + r, used.left + i)]
      const v = cell && 'v' in cell ? cell.v : null
      orig.push(v === undefined || v === '' ? null : v)
    }
    const same = orig.every((v, r) => {
      const got = readCell(sheet.data[col.id], r)
      return got === v || (v === null && got == null)
    })
    if (same) return
    let sample = '', became = ''
    orig.some((v, r) => {
      const got = readCell(sheet.data[col.id], r)
      if (got === v || (v === null && got == null)) return false
      sample = JSON.stringify(v); became = got == null ? '' : JSON.stringify(got)
      return true
    })
    const was = col.type
    col.type = 'text'
    delete col.parsed
    delete col.failed
    sheet.data[col.id] = { enc: 'raw', v: orig as Array<string | number | boolean | null> }
    res.findings = res.findings.filter((f) => !(f.column === col.name && (f.code === 'coerce-failed' || f.code === 'date-ambiguous')))
    res.findings.push({
      severity: 'note', code: 'values-kept', column: col.name,
      message: became ? t('“{name}” is a text column holding every value exactly as it was: as {type}, {value} would have become {other}.', { name: col.name, type: t(TYPE_LABEL[was]), value: sample, other: became })
        : t('“{name}” is a text column holding every value exactly as it was: as {type}, {value} would have become blank.', { name: col.name, type: t(TYPE_LABEL[was]), value: sample }),
    })
  })
  // Promote's "the error is still on the sheet": in place a calculated column
  // computes its error again, live, as the cells did.
  res.findings = res.findings.filter((f) => f.code !== 'formula-error'
    || !sheet.columns.some((c) => c.name === f.column && typeof c.formula === 'string'))
}

const isBlank = (c: CanvasCell | undefined): boolean =>
  !c || ((c.v === undefined || c.v === null || c.v === '') && !c.f)

const unsummed = (title: string): string => t('The chart “{title}” added up rows with the same label. From plain cells it draws each row by itself.', { title })

export type ConvertResult =
  | { ok: true; patches: Patch[]; findings: PromoteFinding[] }
  | { ok: false; message: string }

/**
 * Turn table `tableId` back into plain cells, where it stands — Excel's
 * "Convert to Range".
 *
 * A PLACED table's cells land on its grid at the same addresses, so every
 * `A1` reference into it keeps reading the same cell. An UNPLACED table's own
 * sheet becomes a grid in place (same id, same tab), header in row 1.
 *
 * Every formula elsewhere that named the table is rewritten first, exactly as
 * Excel does: `Sales[Amount]` becomes the cells it meant, and `Sales!B2` — a
 * dataset address, whose row 1 is the first DATA row — becomes the grid
 * address of the same cell. Nothing is left pointing at a table that is gone.
 */
export function convertToRange(doc: DashDoc, tableId: string): ConvertResult {
  const found = doc.sheets.find((s) => s.id === tableId)
  if (!found || found.kind !== 'table') return { ok: false, message: t('That is not a table.') }
  const table = found as TableSheet
  const { honoured } = judgePlacements(doc)
  const placedJ = honoured.get(table.id)
  // Where the cells will land, and what the table looks like from there.
  const hostId = placedJ ? placedJ.at.on : table.id
  const hostName = placedJ ? doc.sheets.find((s) => s.id === placedJ.at.on)!.name : table.name
  const anchor = placedJ ? { r: placedJ.at.r, c: placedJ.at.c } : { r: 0, c: 0 }
  const asPlaced: Judged = placedJ ?? { table, at: { on: table.id, r: 0, c: 0 }, rect: tableRect(table, { r: 0, c: 0 }) }
  const n = tableRows(table)

  // The structured index as it will be: this table placed where its cells land.
  const idx = tableIndex(doc, new Map([...honoured, [table.id, asPlaced]]))
  if (!placedJ) for (const [k, x] of idx.byName) if (x.table === table) idx.byName.set(k, { table, placed: asPlaced, host: hostName })

  /** Rewrite one formula on sheet `sheetId` at `row` so nothing names this table. */
  const rewrite = (src: string, sheetId: string, row: number): string => {
    // ORDER MATTERS. `Sales!B2` is a DATASET address (row 1 = first data row);
    // on the grid the same cell is one row below the header, offset by the
    // anchor. This pass runs FIRST, because the structured pass below writes
    // grid addresses — and when the table's own sheet becomes the grid it keeps
    // the table's name, so running this second would shift those again.
    let out = mapRefs(src, (u: RefUnit) => {
      if (!u.sheet || !sameSheet(u.sheet, table.name)) return u.text
      const move = (ref: RefUnit['from']) => ({ ...ref, row: ref.row + anchor.r + 1, col: ref.col + anchor.c })
      return qualify(hostName, u.to ? formatSpan(move(u.from), inGrid(move(u.to))) : formatRef(move(u.from)), u.to?.twice)
    })
    out = mapStructured(out, (tw, spec, text) =>
      idx.byName.get(tw.toLowerCase())?.table === table
        ? resolveStructured(idx, tw, spec, { sheetId: sheetId === table.id ? hostId : sheetId, row }) ?? text
        : text)
    return out
  }

  const patches: Patch[] = []
  const findings: PromoteFinding[] = []

  // 1. Every OTHER sheet's formulas.
  for (const s of doc.sheets) {
    if (s.id === table.id) continue
    if (s.kind === 'canvas') {
      const changed: Record<string, CanvasCell> = {}
      for (const [k, cell] of Object.entries((s as CanvasSheet).cells)) {
        if (typeof cell?.f !== 'string') continue
        const row = rowOfKey(k)
        const next = rewrite(cell.f, s.id, row)
        if (next !== cell.f) changed[k] = { ...cell, f: next }
      }
      if (Object.keys(changed).length) patches.push({ op: 'setCanvasCells', sheet: s.id, cells: changed })
    } else if (s.kind === 'table') {
      const ts = s as TableSheet
      const keys: string[] = []
      const v: unknown[] = []
      for (const [k, over] of Object.entries(ts.cells ?? {})) {
        if (typeof over?.f !== 'string') continue
        const next = rewrite(over.f, ts.id, -1)
        if (next !== over.f) { keys.push(k); v.push({ ...over, f: next }) }
      }
      if (keys.length) patches.push({ op: 'setOverrides', sheet: ts.id, keys, v } as unknown as Patch)
    }
  }

  // …and the workbook's names that point into it.
  const renamed = Object.entries(doc.names ?? {}).map(([k, d]) => [k, typeof d?.ref === 'string' ? { ...d, ref: rewrite(d.ref, '', -1) } : d] as const)
  if (renamed.some(([k, d]) => d?.ref !== doc.names?.[k]?.ref)) {
    patches.push({ op: 'setDocProps', props: { names: Object.fromEntries(renamed) } } as unknown as Patch)
  }

  // …and the charts drawn from it.
  const charts = chartsToCells(doc, table, hostId, anchor.r, anchor.c)
  patches.push(...charts.patches)
  for (const title of charts.summed) {
    findings.push({ severity: 'suspicious', code: 'chart-unsummed', message: unsummed(title) })
  }

  // 2. The table's own cells, flattened, then moved to the anchor.
  const computed = table.columns.some((c) => c.formula || c.kind) || Object.keys(table.cells ?? {}).length ? seenColumns(doc, table) : undefined
  const flat = flattenToSpreadsheet(table, { sheetId: hostId, name: hostName, computed, header: true })
  const cells: Record<string, CanvasCell> = {}
  const placedSeen = (r: number, id?: string): unknown => { const v = id === undefined ? undefined : computed?.get(id)?.[r]; return isErr(v) ? String(v) : v }
  /** does a formula in one cell name a column of its dataset by a word? It means all of the column, which a cell of a spreadsheet cannot hold */
  const byWord = (src: string): boolean => { let any = false; ownColumns(src, table.columns, (_c, text) => { any = true; return text }); return any }
  for (const [k, cell] of Object.entries(flat.sheet.cells)) {
    const pos = posOfKey(k)
    const at = { row: pos.row + anchor.r, col: pos.col + anchor.c }
    const out: CanvasCell = { ...cell }
    if (typeof out.f === 'string') {
      if (!byWord(out.f)) out.f = shiftFormula(rewrite(out.f, table.id, pos.row - 1), anchor.r, anchor.c)
      else {
        const v = placedSeen(pos.row - 1, table.columns[pos.col]?.id)
        delete out.f
        if (v !== undefined && v !== null) out.v = v as CanvasCell['v']
        findings.push({ severity: 'suspicious', code: 'formula-valued', column: table.columns[pos.col]?.name, message: t('A formula in one cell of “{name}” names columns of the dataset, and is now the value it had.', { name: table.columns[pos.col]?.name ?? '' }) })
      }
    }
    cells[key(at.row, at.col)] = out
  }
  const asValues = new Set<string>()
  // A calculated column becomes a formula in every row, as Excel's does — when
  // every name in it is a column of this table. Otherwise its values stand,
  // which flatten already wrote, and its finding says so.
  table.columns.forEach((col, ci) => {
    if (typeof col.formula !== 'string' || !col.formula.trim()) return
    const perRow = columnFormulaToA1(table, col.formula, anchor)
    if (!perRow) { asValues.add(col.name); return }
    for (let r = 0; r < n; r++) {
      const at = key(anchor.r + 1 + r, anchor.c + ci)
      cells[at] = { ...(cells[at] ?? {}), f: perRow(anchor.r + 1 + r) }
      delete cells[at].v
    }
    const h = key(anchor.r, anchor.c + ci)
    if (cells[h]) delete cells[h].note
  })
  // The totals row becomes formulas over the cells above it.
  if (hasTotals(table) && n) {
    const AGG: Record<string, string> = { sum: 'SUM', avg: 'AVERAGE', count: 'COUNT', min: 'MIN', max: 'MAX' }
    table.columns.forEach((col, ci) => {
      const spec = table.totals?.[col.id]
      if (typeof spec !== 'string' || !AGG[spec]) return
      const L = colToLetters(anchor.c + ci)
      cells[key(anchor.r + n + 1, anchor.c + ci)] = { f: `=${AGG[spec]}(${L}${anchor.r + 2}:${L}${anchor.r + n + 1})`, bold: true, ...(spec === 'count' ? {} : dressOfColumn(col, col.type !== 'date' ? 0 : sampleDay(n, (r) => computed?.get(col.id)?.[r] ?? readCell(table.data[col.id], r)))) }
    })
  }
  for (const f of flat.findings) if (f.code !== 'copy-not-move' && (f.code !== 'column-formula-flattened' || asValues.has(f.column ?? ''))) findings.push(f)

  if (placedJ) {
    const host = doc.sheets.find((s) => s.id === hostId) as CanvasSheet
    const hidden = Object.keys(cells).filter((k) => !isBlank(host.cells[k]))
    if (hidden.length) {
      findings.push({
        severity: 'suspicious', code: 'hidden-cells-replaced',
        message: t('Cells hidden under the table, replaced by the table’s own: {n}.', { n: hidden.length }),
      })
    }
    // The rectangle becomes exactly what the table showed: a cell hidden where
    // the table is blank must not surface, and a merge it was covering would
    // hide the values written under it.
    const { r0, c0, r1, c1 } = placedJ.rect
    for (const k of Object.keys(host.cells)) {
      const at = posOfKey(k)
      if (!(k in cells) && at.row >= r0 && at.row <= r1 && at.col >= c0 && at.col <= c1) (cells as Record<string, CanvasCell | null>)[k] = null
    }
    const unmerge = planUnmerge(host, { top: r0, left: c0, bottom: r1, right: c1 })
    if (unmerge) patches.push(unmerge)
    patches.push({ op: 'setCanvasCells', sheet: hostId, cells })
    patches.push({ op: 'setSheet', id: table.id })
  } else {
    const at = doc.sheets.findIndex((s) => s.id === table.id)
    const grid: CanvasSheet = { id: table.id, name: table.name, kind: 'canvas', cells, ...(flat.sheet.cols ? { cols: flat.sheet.cols } : {}) }
    patches.push({ op: 'setSheet', id: table.id, sheet: grid, at })
  }
  return { ok: true, patches, findings }
}

/**
 * The workbook with every placed table written into its grid as plain cells —
 * for a reader that draws a grid from its cells alone (print, .xlsx export).
 * Read literally, a grid lacks the table and shows what the table hides. The
 * same document when nothing is placed; never the caller's own objects.
 */
export function flattenPlaced(doc: DashDoc, opts: { formulas?: boolean } = {}): { doc: DashDoc; names: string[]; placed: Judged[]; formulas: PlacedFormula[] } {
  const names: string[] = [], tables: Judged[] = [], formulas: PlacedFormula[] = []
  let out = doc
  for (const [id, placed] of judgePlacements(doc).honoured) {
    const r = convertToRange(out, id)
    if (!r.ok) continue
    // THE CELLS HOLD WHAT THE GRID SHOWS, read from the workbook as it is. Not
    // formulas made from the table's: a table it links to may be gone from
    // `out` already, and a cell overridden by hand shows its stored value.
    const shown = placedReader([placed], doc.modified, (t) => seenColumns(doc, t))
    const { r0, c0, r1, c1 } = placed.rect
    for (const p of r.patches) {
      if (p.op !== 'setCanvasCells' || p.sheet !== placed.at.on) continue
      const cells = p.cells as Record<string, CanvasCell | null>
      if (opts.formulas) formulas.push(...columnFormulas(placed, cells, shown))
      for (let row = r0 + 1; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const k = key(row, col)
          if (row === r1 && hasTotals(placed.table) && cells[k]?.f) continue // a total stays live
          const { f: _f, v: _v, ...look } = cells[k] ?? {}
          const v = shown(row, col)
          const err = isErr(v) ? String(v) : ''
          // an error stays one: what sums the column shows it too
          cells[k] = err === '#DIV/0!' ? { ...look, f: '=1/0' } : err === '#N/A' ? { ...look, f: '=NA()' }
            : v === null || v === undefined || v === '' ? (Object.keys(look).length ? look : null)
              : { ...look, v: err || (Array.isArray(v) ? optionsIn(v).join(', ') : v), ...leads(placed.table.columns[col - c0]?.kind, v) }
        }
      }
    }
    if (out === doc) out = JSON.parse(JSON.stringify(doc)) as DashDoc
    names.push(doc.sheets.find((s) => s.id === id)!.name)
    tables.push(placed)
    for (const p of r.patches) applyPatch(out, p)
  }
  return { doc: out, names, placed: tables, formulas }
}

/** A calculated column of a placed table as formulas of cells: `at` (A1) → the formula, and what the table shows there. */
export interface PlacedFormula { table: string; on: string; col: number; at: Map<string, { f: string; v: unknown }> }

/** …where every row of it is calculated: a value typed over one is not taken from a formula. (Before the values are written over them.) */
function columnFormulas(p: Judged, cells: Record<string, CanvasCell | null>, shown: (row: number, col: number) => unknown): PlacedFormula[] {
  const n = tableRows(p.table), over = new Set(Object.entries(p.table.cells ?? {}).filter(([, c]) => c && ('v' in c || 'f' in c)).map(([k]) => k.slice(0, k.lastIndexOf(':'))))
  return p.table.columns.flatMap((c, i) => {
    if (typeof c.formula !== 'string' || !c.formula.trim() || !n || over.has(c.id)) return []
    const at = new Map<string, { f: string; v: unknown }>()
    for (let r = p.rect.r0 + 1; r <= p.rect.r0 + n; r++) {
      const k = key(r, p.rect.c0 + i), f = cells[k]?.f
      if (typeof f !== 'string') return []
      at.set(k, { f, v: shown(r, p.rect.c0 + i) })
    }
    return [{ table: p.table.id, on: p.at.on, col: i, at }]
  })
}

/** A value that looks as the days of a column do: a time, a day, or both. */
function sampleDay(n: number, at: (r: number) => unknown): string {
  let day = false, clock = false
  for (let r = 0; r < n && !(day && clock); r++) { const v = String(at(r) ?? ''); if (/^\d{4}-/.test(v)) day = true; if (/(?:^|[T ])\d{1,2}:\d\d/.test(v)) clock = true }
  return clock ? (day ? '2000-01-01T12:00' : '12:00') : '2000-01-01'
}

/** An address of a web or mail column is one to click as a cell, too. */
const leads = (kind: unknown, v: unknown): { link?: string } => { const href = kind === 'url' || kind === 'email' ? safeHref(kind, v) : null; return href ? { link: href } : {} }

/** 0-based row of a grid cell key (A1 spelling). */
function rowOfKey(k: string): number { return posOfKey(k).row }
function posOfKey(k: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(k)
  if (!m) return { row: -1, col: -1 }
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { row: Number(m[2]) - 1, col: col - 1 }
}

/** A whole column (or row) of the table ends where the grid does. */
const inGrid = (r: RefUnit['from']): RefUnit['from'] => ({ ...r, row: Math.min(r.row, SHEET_ROWS - 1), col: Math.min(r.col, SHEET_COLS - 1) })

/** Shift every relative reference in a grid formula by (dRow, dCol). */
function shiftFormula(src: string, dRow: number, dCol: number): string {
  if (!dRow && !dCol) return src
  return mapRefs(src, (u) => {
    if (u.sheet) return u.text
    const mv = (r: RefUnit['from']) => ({ ...r, row: r.absRow ? r.row : r.row + dRow, col: r.absCol ? r.col : r.col + dCol })
    return u.to ? formatSpan(mv(u.from), inGrid(mv(u.to))) : formatRef(mv(u.from))
  })
}

/**
 * A calculated column's expression (`Amount * Qty`) as an A1 formula for one
 * grid row (`=B3*C3`) — or null when it names anything that is not a column of
 * this table, or reads a whole column at once: it cannot stand in one cell.
 */
function columnFormulaToA1(t: TableSheet, expr: string, anchor: { r: number; c: number }): ((row: number) => string) | null {
  const at = columnWords(t.columns), colAt = (name: string): number => at.get(name.toLowerCase()) ?? -1
  let unknown = false
  const words = new Set<string>()
  mapNames(expr, (w) => { words.add(w); return w })
  // [Bracketed column] names are copied verbatim by the scanner; find them here.
  for (const m of expr.matchAll(/\[([^\]]+)\]/g)) words.add(`[${m[1]}]`)
  for (const w of words) {
    const name = w.startsWith('[') ? w.slice(1, -1) : w
    if (/^(TRUE|FALSE)$/i.test(name)) continue
    if (colAt(name) < 0) unknown = true
  }
  // A column called Q1, FY2024 or Tax1 is spelled bare in the expression, and
  // the scanner reads it as a CELL ADDRESS, so mapNames never sees it. Emitted
  // unchanged it would point the grid formula at cell Q1 — a wrong number that
  // looks right. Every address-shaped word must be a column of this table, and
  // is translated like any other name; one that is not makes the column keep
  // its values instead.
  mapRefs(expr, (u: RefUnit) => {
    if (u.sheet || u.to || colAt(u.text) < 0) unknown = true
    return u.text
  })
  if (unknown) return null
  // `Amount / SUM(Amount)`: the SUM is of the column, and one cell of it is not
  // that. A formula that reads a whole column keeps its values.
  for (const m of expr.replace(/"[^"]*"/g, '""').replace(/\[[^\]]*\]/g, '0').matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)) if (!answersByRow(m[1])) return null
  return (row: number) => {
    const cell = (name: string) => `${colToLetters(anchor.c + colAt(name))}${row + 1}`
    // addresses first: the cells written next are addresses too, and must not
    // be read back as column names
    let out = mapRefs(expr, (u: RefUnit) => cell(u.text))
    out = mapNames(out, (w) => (/^(TRUE|FALSE)$/i.test(w) ? w : cell(w)))
    out = out.replace(/\[([^\]]+)\]/g, (_, name: string) => cell(name))
    return `=${out}`
  }
}
