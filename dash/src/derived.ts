// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// LIVE DERIVED TABLES — a query result that is a sheet, and stays true.
//
// docs/dash-sql.md promised "the result is a real sheet", and model.ts has
// carried the shape since commit one: a `TableSheet` with `from` (the source
// sheet id) and `steps` (the pipeline). Nothing ran it. This file is the
// smallest thing that does, and it is deliberately a VIEW, not a writer:
//
//   · THE DOCUMENT KEEPS LAST KNOWN VALUES. `data` on a derived sheet is the
//     result as it was when the sheet was made (or last replaced by a patch).
//     An older build, an exporter that reads the document directly, or this
//     build when the pipeline cannot run (a source deleted, an op a newer build
//     wrote) shows those — never zeros, never blanks (model.ts, `unknown-op`).
//   · WHAT ANY READER SEES IS RECOMPUTED. `liveSheet` re-runs `steps` over the
//     source as it is NOW and hands back a sheet-shaped answer; `liveDoc` does
//     it for the whole workbook. The grid, SQL (the panel and
//     window.bento.sql), CSV and .xlsx export, print, the chart and a pivot's
//     source all read through one of them — a reader that did not would show
//     different numbers from the grid for the same sheet. Nothing is
//     written back: a re-derivation is not an edit, it has no author, and
//     writing it would put one replica's recompute on every other replica's
//     undo stack and wire. Every replica derives the same rows from the same
//     source, exactly as linked charts do (docs/DECISIONS.md, vault entry:
//     "Linked charts derive identically on every replica").
//   · PROJECTION IS THE SHEET'S OWN COLUMN LIST. The format has no `project`
//     op (sql.ts says why it must not invent one), so the derived sheet's
//     `columns` ARE the projection: re-run the steps, keep those ids, in that
//     order. Renaming or resizing a column of the result therefore works, and
//     costs no new field.
//   · A DERIVED SHEET IS READ-ONLY AS DATA. Typing into a query result would
//     be an edit the next recompute silently discards. `refuseDerivedWrites`
//     drops such patches and says why, the same way a spreadsheet refuses to
//     type into one cell of a spilled array.
//
// The SQL text the sheet was compiled from rides along as `sql` (an optional
// extra field — PLATFORM §3: older builds keep it, newer ones may ignore it) so
// the query can be reopened and edited. It is DOCUMENT CONTENT and therefore
// untrusted: it is only ever put in a textarea's `value` and re-compiled.

import { isSafeId, type Column, type DashDoc, type Sheet, type Step, type TableSheet } from './model.ts'
import { readCell, type Patch } from './store.ts'
import { deleteRowsAt, insertRowsAt } from './rowcol.ts'
import { materialize, runSteps, type StepIssue } from './steps.ts'
import { project, runSql, type SqlIssue } from './sql.ts'

/** A table sheet whose rows come from another sheet through `steps`. */
export function isDerived(s: Sheet | undefined): s is TableSheet {
  return !!s && s.kind === 'table' && typeof (s as TableSheet).from === 'string'
    && (s as TableSheet).from !== '' && Array.isArray((s as TableSheet).steps)
}

/** The query text a derived sheet was made from, or '' when it has none. */
export function sqlOf(s: Sheet | undefined): string {
  const q = s ? (s as { sql?: unknown }).sql : undefined
  return typeof q === 'string' ? q : ''
}

export interface LiveResult {
  /** what to show: the recomputed sheet, or the stored one when it cannot run */
  sheet: TableSheet
  /** true when `sheet` is the recomputed answer rather than last known values */
  live: boolean
  issues: StepIssue[]
}

/** How deep a chain of derived-from-derived may go before it is refused. A
 *  document is untrusted; `a.from = b, b.from = a` must not hang the grid. */
const MAX_DEPTH = 16

const memo = new WeakMap<TableSheet, { rev: number; src: unknown; out: LiveResult }>()

/**
 * Recompute a derived sheet over its source as the document holds it now.
 *
 * `rev` is the store's revision: the answer is memoised per (sheet, revision),
 * so the grid can ask on every paint and pay for one run per edit.
 */
export function liveResult(doc: DashDoc, sheet: TableSheet, rev = -1, depth = 0, seen?: Set<string>): LiveResult {
  const stale = (issues: StepIssue[]): LiveResult => ({ sheet, live: false, issues })
  if (!isDerived(sheet)) return stale([])
  const hit = memo.get(sheet)
  if (hit && rev >= 0 && hit.rev === rev && hit.src === doc) return hit.out
  const visited = seen ?? new Set<string>()
  if (visited.has(sheet.id) || depth > MAX_DEPTH) {
    return stale([{ code: 'derived-cycle', severity: 'fatal',
      message: `"${sheet.name}" is derived from itself through other sheets, so it cannot be recomputed.` }])
  }
  visited.add(sheet.id)
  const raw = (doc.sheets as Sheet[]).find((x) => x.id === sheet.from)
  if (!raw || raw.kind !== 'table') {
    return stale([{ code: 'derived-missing-source', severity: 'fatal',
      message: `"${sheet.name}" reads a sheet that is no longer in this workbook; it shows its last known values.` }])
  }
  let src: TableSheet = raw
  if (isDerived(raw)) {
    // a source that cannot be recomputed makes this one unrecomputable too —
    // running over ITS last known values would present a stale answer as live
    const up = liveResult(doc, raw, rev, depth + 1, visited)
    if (!up.live) return stale(up.issues)
    src = up.sheet
  }
  let out: LiveResult
  try {
    const r = runSteps(src, sheet.steps, { doc })
    if (!r.ok) {
      out = stale(r.issues)
    } else {
      const ids = sheet.columns.map((c) => c.id)
      const frame = project(r.frame, ids)
      if (frame.columns.length !== ids.length) {
        out = stale([{ code: 'derived-lost-column', severity: 'fatal',
          message: `"${sheet.name}" expects columns its pipeline no longer produces; it shows its last known values.` }])
      } else {
        const m = materialize(frame, { id: sheet.id, name: sheet.name })
        const view: TableSheet = {
          ...sheet,
          // the SHEET's column metadata (names, widths, formats), never a
          // formula: a computed source column arrives here already computed,
          // and re-evaluating its expression over the result would read
          // columns the result does not have.
          columns: sheet.columns.map(stripFormula),
          rids: m.rids,
          nextRid: m.nextRid,
          data: m.data,
        }
        // Per-row overrides key on rids, and these rids are positions in a
        // result that reorders whenever its source does — they would land on
        // the wrong row. A query result carries none.
        delete view.cells
        out = { sheet: view, live: true, issues: r.issues }
      }
    }
  } catch (e) {
    out = stale([{ code: 'derived-threw', severity: 'fatal',
      message: `"${sheet.name}" could not be recomputed: ${e instanceof Error ? e.message : String(e)}` }])
  }
  if (rev >= 0 && depth === 0) memo.set(sheet, { rev, src: doc, out })
  return out
}

const ridsInOrder = (s: TableSheet): number[] => {
  const out: number[] = []
  for (const [start, count] of s.rids) for (let i = 0; i < count; i++) out.push(start + i)
  return out
}

function stripFormula(c: Column): Column {
  // A link's, lookup's or rollup's configuration goes too: the result holds the
  // names and totals themselves, and recomputing them from record ids it does
  // not have drew blanks and zeros. Other kinds (rating, URL) are how a stored
  // value looks, and stay.
  if (c.kind === 'link' || c.kind === 'lookup' || c.kind === 'rollup') {
    const { formula: _g, kind: _k, to: _t, via: _v, field: _fi, agg: _a, inverseOf: _i, ...plain } = c as Column & Record<string, unknown>
    return plain as unknown as Column
  }
  if (!('formula' in c)) return c
  const { formula: _f, ...rest } = c as Column & { formula?: unknown }
  return rest as Column
}

/** The sheet any reader should see: the recomputed one for a derived sheet,
 *  identity for anything else. The grid draws through this; so do CSV export,
 *  the chart and a pivot's source. */
export function liveSheet(store: { doc: DashDoc; revision: number }, s: TableSheet): TableSheet {
  if (!isDerived(s)) return s
  return liveResult(store.doc, s, store.revision).sheet
}

const docMemo = new WeakMap<DashDoc, { rev: number; out: DashDoc }>()

/**
 * The workbook as a READER sees it: every derived sheet replaced by its live
 * recompute, everything else the same object. For readers that walk the whole
 * workbook (SQL over a query result, the .xlsx export, print) rather than one
 * sheet — without it they read the last known values stored at creation and
 * disagree with the grid about the same sheet.
 *
 * A shallow copy, never written to: it is a view, and the store's document
 * stays the only thing edits land in. Identity when there is nothing derived.
 */
export function liveDoc(doc: DashDoc, rev = -1): DashDoc {
  if (!(doc.sheets as Sheet[]).some(isDerived)) return doc
  const hit = docMemo.get(doc)
  if (hit && rev >= 0 && hit.rev === rev) return hit.out
  const sheets = (doc.sheets as Sheet[]).map((s) => isDerived(s) ? liveResult(doc, s, rev).sheet : s)
  const out = { ...doc, sheets } as DashDoc
  if (rev >= 0) docMemo.set(doc, { rev, out })
  return out
}

// --- making one -----------------------------------------------------------------

export type CreateOutcome =
  | { ok: true; patch: Patch; sheet: TableSheet }
  | { ok: false; reason: 'compile' | 'multi-frame' | 'no-columns' | 'duplicate-columns' | 'unsafe-name'; issues: SqlIssue[] }

/**
 * The ONE patch that turns a query into a live derived sheet.
 *
 * `setSheet` inserts it whole and inverts to its removal, so Create table is a
 * single undo step. (The sync engine ships a NEW sheet as a state snapshot,
 * and a snapshot merge adds a sheet the peer lacks — which is why creating
 * goes this way and UPDATING does not: see `updateTablePatches`.) The sheet's `data` is the result as it
 * stands — last known values for any reader that cannot run the pipeline — and
 * `from` + `steps` are what keeps it live for every reader that can.
 */
export function createTablePatch(
  doc: DashDoc, sql: string, meta: { id: string; name: string; at?: number },
): CreateOutcome {
  // over the LIVE workbook: a query FROM another query result reads what that
  // result is now, not what it was when it was made
  const r = runSql(sql, { doc: liveDoc(doc) })
  if (!r.ok || !r.frame || !r.compiled.main) {
    return { ok: false, reason: 'compile', issues: r.issues }
  }
  // A CTE or a UNION of sub-queries runs as several frames, each materialised
  // for the next. A sheet has ONE `from` and ONE step list, so that shape has
  // no faithful home yet — refused rather than flattened into a stale copy.
  if (r.compiled.frames.length !== 1) return { ok: false, reason: 'multi-frame', issues: [] }
  const main = r.compiled.main
  if (!r.frame.columns.length) return { ok: false, reason: 'no-columns', issues: [] }
  const ids = r.frame.columns.map((c) => c.id)
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'duplicate-columns', issues: [] }
  // A column id is identity in the format, and parseDoc RE-MINTS one it cannot
  // trust (a quote, an angle bracket…). An alias spelled that way would come
  // back under a new id on the next open and stop matching the pipeline that
  // produces it — so it is refused here, where the reader can still rename it.
  if (!ids.every(isSafeId)) return { ok: false, reason: 'unsafe-name', issues: [] }
  const steps: Step[] = JSON.parse(JSON.stringify(main.steps)) as Step[]
  const m = materialize(r.frame, { id: meta.id, name: meta.name, from: main.from, steps })
  const sheet: TableSheet = { ...m, columns: m.columns.map(stripFormula), sql }
  const at = meta.at ?? doc.sheets.length
  return { ok: true, sheet, patch: { op: 'setSheet', id: meta.id, sheet, at } as Patch }
}

// --- changing one ------------------------------------------------------------------

export type UpdateOutcome =
  | { ok: true; patches: Patch[]; sheet: TableSheet }
  | { ok: false; reason: Exclude<CreateOutcome, { ok: true }>['reason'] | 'self-reference' | 'not-derived'; issues: SqlIssue[] }

/**
 * Re-point an existing derived sheet at a new query — Update table — as
 * patches the collaboration engine has ops for.
 *
 * NOT a whole-sheet `setSheet` over the old one. The CRDT has no op for
 * replacing a sheet in place: it falls back to a state snapshot, and a
 * snapshot merge never re-assigns a sheet the peer already holds — so the
 * peer kept the OLD query and steps under a mixed column list, and its live
 * recompute fell to "derived-lost-column". Every patch here is one the sync
 * engine expresses as ops (sync/crdt.ts `localOne`):
 *
 *   1. setSheetProps — the pipeline: `from`, `steps`, `sql`
 *   2. deleteRows / insertRows — the row count, keeping the rids that remain
 *      (new rids are minted through rowcol, so they stay in this actor's block)
 *   3. removeColumn for result columns the new query no longer produces
 *   4. for kept columns, setColumn {type} when it changed, then setCells —
 *      the reader's own width and display name on that column survive
 *   5. addColumn, with values, for the new ones; then reorderColumns
 *
 * One `commit` of the list is one undo step. `refuseDerivedWrites` lets the
 * row and column writes through BECAUSE the batch re-points the pipeline
 * (step 1): they are the result of the new query, not a hand edit.
 */
export function updateTablePatches(doc: DashDoc, sheetId: string, sql: string): UpdateOutcome {
  const cur = (doc.sheets as Sheet[]).find((s) => s.id === sheetId)
  if (!isDerived(cur)) return { ok: false, reason: 'not-derived', issues: [] }
  const made = createTablePatch(doc, sql, { id: cur.id, name: cur.name })
  if (!made.ok) return made
  const next = made.sheet
  // a result that reads itself has no answer — refused before it becomes a cycle
  if (next.from === cur.id) return { ok: false, reason: 'self-reference', issues: [] }
  const id = cur.id
  const patches: Patch[] = []
  patches.push({
    op: 'setSheetProps', sheet: id,
    props: { from: next.from!, steps: next.steps, sql },
  } as Patch)

  // rows: keep the leading rids, trim or extend the tail
  const n = next.rids.reduce((a, [, c]) => a + c, 0)
  const had = cur.rids.reduce((a, [, c]) => a + c, 0)
  let rids = ridsInOrder(cur).slice(0, Math.min(n, had))
  if (had > n) patches.push(...deleteRowsAt(cur, n, had - n))
  if (n > had) {
    const ins = insertRowsAt(cur, had, n - had)
    patches.push(...ins)
    for (const p of ins) if (p.op === 'insertRows') rids = rids.concat(p.rids)
  }

  const nextIds = next.columns.map((c) => c.id)
  for (const c of cur.columns) {
    if (!nextIds.includes(c.id)) patches.push({ op: 'removeColumn', sheet: id, col: c.id })
  }
  for (const c of next.columns) {
    const old = cur.columns.find((x) => x.id === c.id)
    const d = next.data[c.id]!
    const vals = Array.from({ length: n }, (_, i) => readCell(d, i))
    if (old) {
      if (old.type !== c.type) patches.push({ op: 'setColumn', sheet: id, col: c.id, patch: { type: c.type } })
      if (n) patches.push({ op: 'setCells', sheet: id, col: c.id, rids: rids.slice(), v: vals, whole: true })
    } else {
      patches.push({ op: 'addColumn', sheet: id, column: c, data: { enc: 'raw', v: vals as Array<number | string | boolean | null> } })
    }
  }
  const after = cur.columns.map((c) => c.id).filter((x) => nextIds.includes(x))
  for (const x of nextIds) if (!after.includes(x)) after.push(x)
  if (after.join('\u0000') !== nextIds.join('\u0000')) patches.push({ op: 'reorderColumns', sheet: id, order: nextIds })
  return { ok: true, patches, sheet: next }
}

// --- refusing edits to the result --------------------------------------------------

/** Ops that change a derived sheet's ROWS or VALUES — the things a recompute owns. */
const DATA_OPS = new Set(['setCells', 'setOverrides', 'insertRows', 'deleteRows', 'addColumn', 'removeColumn', 'refreshBinding'])
/** `setColumn` keys that rewrite values rather than describe the column. */
const DATA_KEYS = new Set(['type', 'formula', 'parsed'])

/** Would this patch write into a derived sheet's data? */
export function writesDerived(doc: DashDoc, p: Patch): boolean {
  const q = p as { op: string; sheet?: unknown; patch?: Record<string, unknown> }
  if (typeof q.sheet !== 'string') return false
  const s = (doc.sheets as Sheet[]).find((x) => x.id === q.sheet)
  if (!isDerived(s)) return false
  if (DATA_OPS.has(q.op)) return true
  if (q.op === 'setColumn' && q.patch) return Object.keys(q.patch).some((k) => DATA_KEYS.has(k))
  return false
}

/**
 * A `beforePatch` hook: drop writes into derived sheets, and say so once per
 * gesture. Install it BEFORE the sync session's hook, so a refused write is
 * never broadcast.
 */
export function refuseDerivedWrites(
  store: { doc: DashDoc }, say: () => void,
): (patches: Patch[]) => Patch[] | void {
  return (patches) => {
    // A batch that re-points a derived sheet's pipeline (Update table, or the
    // undo of one) rewrites that sheet's rows and columns as the new query's
    // result — those writes ARE the recompute, not a hand edit into it.
    const repointed = new Set<string>()
    for (const p of patches) {
      const q = p as { op: string; sheet?: unknown; props?: Record<string, unknown> }
      if (q.op === 'setSheetProps' && typeof q.sheet === 'string' && q.props && 'steps' in q.props) repointed.add(q.sheet)
    }
    const keep = patches.filter((p) => {
      const sh = (p as { sheet?: unknown }).sheet
      if (typeof sh === 'string' && repointed.has(sh)) return true
      return !writesDerived(store.doc, p)
    })
    if (keep.length === patches.length) return undefined
    say()
    return keep
  }
}
