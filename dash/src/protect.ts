// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// PROTECTED SHEETS AND RANGES — a guard against ACCIDENTAL edits, and nothing
// more. Excel's Review ▸ Protect Sheet (every cell locked unless it was marked
// Unlocked first) and Google Sheets' Protected ranges, including Sheets' "Show
// a warning when editing this range".
//
// WHAT THIS IS NOT. It is not security, and it does not pretend to be. Anyone
// who can edit the workbook can unprotect it from the same menu, an older
// build that does not know these fields edits freely, and a collaborator's
// edit is applied on arrival whatever this replica thinks of it. There is
// deliberately NO PASSWORD: Excel's sheet password is a 16-bit hash that has
// been trivially reversible for decades, and a password field here would be a
// promise this file cannot keep. Dash already has the real thing for "this
// person may not change this": a reader copy, which is cryptographically
// read-only (sync/, share.ts). This is the other thing — the fence around the
// formulas in a budget template, so a stray keystroke does not overwrite them.
//
// THE FORMAT (all additive — PLATFORM §3; an older build round-trips every
// field through the open index signatures and simply does not enforce them):
//
//   Sheet.protect          { mode?: 'warn' | 'block' } — the sheet is protected.
//                          ABSENT means unprotected. `mode` absent = 'block',
//                          Excel's behaviour.
//   Sheet.protectedRanges  [{ id, ref, desc?, mode? }] — `ref` is an A1 range
//                          on this sheet (`B2:D9`, `C4`) or a defined name
//                          whose `ref` points at this sheet. Spreadsheet kind
//                          only, for now.
//   CanvasCell.unlocked    `true` = this cell stays editable on a protected
//                          sheet. ABSENT = locked, which is Excel's default
//                          (every cell's Format ▸ Protection ▸ Locked starts
//                          ticked). Stored as `unlocked: true` rather than
//                          `locked: false` so that the default is absence and a
//                          cleared field is deleted, as every other cell field.
//
// THE SEAM. Every edit the reader makes reaches the document through
// `Store.commit` or `Store.runEdit` (typing, paste, fill, delete, clear, cut,
// sort, insert, find-and-replace, the panel, the agent API). Both ask
// `Store.guard` before anything else — before the collaboration hook mints an
// op, so a refused edit is never broadcast. `PATCH_POLICY` below names every
// patch op in the store's union as guarded or exempt, with the reason, and the
// type is `Record<Patch['op'], …>` so a new op that nobody classified does not
// compile; scripts/test-dash-protect.ts holds the same list against the
// union's source text and drives each guarded op through a real Store.
//
// NOT GUARDED, ON PURPOSE:
//   * undo / redo — they replay inverses of edits that already landed; refusing
//     half an inverse would leave history describing a document that does not
//     exist. Protecting a sheet does not rewrite history (Excel clears its undo
//     stack instead, which we do not need to).
//   * a collaborator's op — it is applied by sync/ directly onto the document,
//     not through commit. Refusing a remote op would diverge the replicas or
//     discard committed work; protection is local UX, the same bargain
//     datavalid.ts's `reject` makes.
//   * the protection settings themselves (`protect`, `protectedRanges`) — or
//     nobody could ever unprotect.

import { rulesDiffer } from './cellrules.ts'
import { parseRange, parseRef } from './a1.ts'
import type { Patch } from './store.ts'
import type { CanvasCell, CanvasSheet, DashDoc, Sheet, TableSheet } from './model.ts'
import { placedOn } from './placement.ts'
import { isFilterKey, sortedKeys } from './sheetfilter.ts'

export type ProtectMode = 'warn' | 'block'

export interface SheetProtection {
  /** absent = 'block' */
  mode?: ProtectMode | (string & {})
  [extra: string]: unknown
}

export interface ProtectedRange {
  id: string
  /** `B2:D9`, `C4`, or a defined name */
  ref: string
  /** what it is and why it is fenced — shown in the warning */
  desc?: string
  /** absent = 'block' */
  mode?: ProtectMode | (string & {})
  [extra: string]: unknown
}

/** Sheet keys that carry protection. Never guarded, or nobody could unprotect. */
export const PROTECT_KEYS = ['protect', 'protectedRanges'] as const

/**
 * `setSheetProps` keys a protected sheet still accepts. Everything NOT listed
 * is refused, including keys a future build adds: on a protected sheet the
 * conservative direction is "no", and a key that should be allowed is one line
 * here. Excel's defaults, mapped:
 *   name      renaming a sheet is workbook structure (Protect Workbook), not
 *             Protect Sheet.
 *   frozen    Excel lets you freeze panes on a protected sheet.
 *   comments  threads are discussion about the sheet, not its content —
 *             Sheets lets commenters comment on protected ranges.
 * Refused (by not being listed): condfmt and validations (formatting and data
 * rules), totals (a dataset's totals row is content), merges, and anything new.
 */
export const SHEET_PROPS_ALLOWED: ReadonlySet<string> = new Set([
  ...PROTECT_KEYS, 'name', 'frozen', 'comments',
])

/**
 * How the guard treats each patch op. A `Record` over the union, so adding an
 * op to store.ts without deciding here is a type error.
 *
 *   cells    writes spreadsheet cells — checked per address (locked + ranges)
 *   sheet    writes a whole sheet's content or layout — refused whenever the
 *            sheet (or, for a placed table, its host grid) is protected
 *   structure  inserts or removes rows/columns — refused as 'sheet' is, AND, on
 *            a spreadsheet, whenever the shift reaches a protected range (it
 *            would move or delete fenced cells, and a range's `ref` is not
 *            shifted). An op with numeric `at` and `axis` ('row' | 'col') is
 *            judged by where it lands: a shift wholly after a range leaves it
 *            alone. One without them crosses every range on the sheet. This is
 *            also the policy for an op nobody classified (see protectionHits).
 *   props    `setSheetProps` — refused on a protected sheet unless every key
 *            is in SHEET_PROPS_ALLOWED
 *   replace  `setSheet` — adding or removing a sheet is workbook structure and
 *            allowed; REPLACING an existing protected sheet's body is refused
 *   exempt   not about a sheet's cells at all
 */
export type OpPolicy = 'cells' | 'sheet' | 'structure' | 'props' | 'replace' | 'exempt'

export const PATCH_POLICY: Record<Patch['op'], OpPolicy> = {
  setCells: 'sheet',
  setOverrides: 'sheet',
  insertRows: 'structure',
  deleteRows: 'structure',
  setColumn: 'sheet',
  addColumn: 'structure',
  removeColumn: 'structure',
  reorderColumns: 'sheet',
  applySteps: 'sheet',
  refreshBinding: 'sheet',
  shiftCanvas: 'structure',
  setCanvasCells: 'cells',
  sortCells: 'cells',
  setCanvasSizes: 'sheet',
  hideLines: 'sheet',
  setSheetProps: 'props',
  setSheet: 'replace',
  // Workbook-level, not a sheet's cells: the title, measures, dashboards, the
  // story, tab order, and comment threads (discussion, not content).
  setDocProps: 'exempt',
  setMeasure: 'exempt',
  setTitle: 'exempt',
  setView: 'exempt',
  reorderSheets: 'exempt',
  setComment: 'exempt',
}

// --- reading ----------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** An unknown mode (a future build's) is treated as the STRICTER one. */
const modeOf = (m: unknown): ProtectMode => (m === 'warn' ? 'warn' : 'block')

/** The sheet's protection, or null when it is not protected. */
export function sheetProtection(sheet: Sheet | undefined): { mode: ProtectMode } | null {
  const p = (sheet as { protect?: unknown } | undefined)?.protect
  if (!isObj(p)) return null
  return { mode: modeOf(p.mode) }
}

/** The sheet's protected ranges, malformed entries dropped (never thrown on). */
export function protectedRanges(sheet: Sheet | undefined): ProtectedRange[] {
  const raw = (sheet as { protectedRanges?: unknown } | undefined)?.protectedRanges
  if (!Array.isArray(raw)) return []
  const out: ProtectedRange[] = []
  for (const e of raw) {
    if (!isObj(e) || typeof e.id !== 'string' || typeof e.ref !== 'string') continue
    out.push(e as ProtectedRange)
  }
  return out
}

export const isUnlocked = (cell: CanvasCell | undefined | null): boolean => cell?.unlocked === true

/** Is the sheet carrying any protection at all — for the tab's lock badge. */
export const hasProtection = (sheet: Sheet | undefined): boolean =>
  !!sheetProtection(sheet) || protectedRanges(sheet).length > 0

export interface Box { top: number; left: number; bottom: number; right: number }

const unquote = (s: string): string =>
  s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s

/**
 * The cells a range entry covers ON THIS SHEET, as a 0-based box — or null
 * when it names nothing here (a malformed ref, an unknown name, a name on
 * another sheet). Defined names are resolved at check time, so moving the name
 * moves the fence.
 */
export function rangeBox(doc: DashDoc, sheet: Sheet, ref: string): Box | null {
  let r = ref.trim()
  if (/^[A-Za-z_\\][\w.]*$/.test(r) && !parseRef(r)) {
    const names = doc.names ?? {}
    const hit = Object.keys(names).find((k) => k.toLowerCase() === r.toLowerCase())
    const target = hit ? names[hit]?.ref : undefined
    if (typeof target !== 'string') return null
    r = target.trim()
  }
  const bang = r.lastIndexOf('!')
  if (bang >= 0) {
    const on = unquote(r.slice(0, bang))
    if (on.toLowerCase() !== sheet.name.toLowerCase()) return null
    r = r.slice(bang + 1)
  }
  const one = parseRef(r)
  const rr = one ? { from: one, to: one } : parseRange(r)
  if (!rr) return null
  return {
    top: Math.min(rr.from.row, rr.to.row), bottom: Math.max(rr.from.row, rr.to.row),
    left: Math.min(rr.from.col, rr.to.col), right: Math.max(rr.from.col, rr.to.col),
  }
}

/** `B7` → {row: 6, col: 1}; anything else null. */
const addr = (key: string): { row: number; col: number } | null => {
  const r = parseRef(key)
  return r && !r.absCol && !r.absRow ? { row: r.row, col: r.col } : null
}

const inBox = (b: Box, row: number, col: number): boolean =>
  row >= b.top && row <= b.bottom && col >= b.left && col <= b.right

// --- the decision -----------------------------------------------------------

export interface Hit {
  sheet: string
  sheetName: string
  /** 'sheet' = the protected sheet itself; 'range' = one protected range */
  by: 'sheet' | 'range'
  mode: ProtectMode
  range?: ProtectedRange
  /** the first cell refused, when the hit is about a cell */
  cell?: string
}

/** The ranges of one spreadsheet, resolved once per check. */
function resolvedRanges(doc: DashDoc, sheet: Sheet): Array<{ r: ProtectedRange; box: Box }> {
  const out: Array<{ r: ProtectedRange; box: Box }> = []
  for (const r of protectedRanges(sheet)) {
    const box = rangeBox(doc, sheet, r.ref)
    if (box) out.push({ r, box })
  }
  return out
}

/**
 * Is ONE spreadsheet cell protected? The answer the editor asks before it
 * opens, and the overlay paints from. Null = editable.
 */
export function cellProtection(doc: DashDoc, sheet: CanvasSheet, key: string): Hit | null {
  const at = addr(key)
  const sp = sheetProtection(sheet)
  if (sp && !isUnlocked(sheet.cells[key])) {
    return { sheet: sheet.id, sheetName: sheet.name, by: 'sheet', mode: sp.mode, cell: key }
  }
  if (!at) return null
  for (const { r, box } of resolvedRanges(doc, sheet)) {
    if (inBox(box, at.row, at.col)) {
      return { sheet: sheet.id, sheetName: sheet.name, by: 'range', mode: modeOf(r.mode), range: r, cell: key }
    }
  }
  return null
}

/** Which cells of a spreadsheet are protected, asked of many: what is read of the sheet is read once.
 *  `table`: the cells of a table that lies on it. */
export function fenceOf(doc: DashDoc, sheet: CanvasSheet): (row: number, col: number, key: string, table?: Sheet) => boolean {
  const all = !!sheetProtection(sheet), boxes = resolvedRanges(doc, sheet)
  return (row, col, key, table) => (table ? all || !!sheetProtection(table) : all && !isUnlocked(sheet.cells[key])) || boxes.some(({ box }) => inBox(box, row, col))
}

/** The sheet's own protection or, for a table placed on a grid, its host's. */
function wholeSheetProtection(doc: DashDoc, sheet: Sheet): Hit | null {
  const own = sheetProtection(sheet)
  if (own) return { sheet: sheet.id, sheetName: sheet.name, by: 'sheet', mode: own.mode }
  const on = (sheet as { placed?: { on?: unknown } }).placed?.on
  if (typeof on === 'string') {
    const host = doc.sheets.find((s) => s.id === on)
    const hp = sheetProtection(host)
    if (host && hp) return { sheet: host.id, sheetName: host.name, by: 'sheet', mode: hp.mode }
  }
  return null
}

const sheetById = (doc: DashDoc, id: string): Sheet | undefined =>
  doc.sheets.find((s) => s.id === id)

/**
 * Every protection these patches would cross, against the document as it is
 * NOW (before any of them applies). Empty = allowed.
 *
 * One hit per (sheet, range) — the reader is told what they ran into, not every
 * cell of a 10,000-cell paste.
 */
export function protectionHits(doc: DashDoc, patches: readonly Patch[]): Hit[] {
  const carries = carriesRefRewrites(patches)
  const out: Hit[] = []
  const seen = new Set<string>()
  const add = (h: Hit | null): void => {
    if (!h) return
    const k = `${h.sheet}\u001f${h.by}\u001f${h.range?.id ?? ''}`
    if (seen.has(k)) return
    seen.add(k)
    out.push(h)
  }
  for (const p of patches) {
    // An op from nowhere (a newer build's, or one a merge added before anyone
    // classified it): the strictest policy that still lets a free sheet work.
    const policy: OpPolicy = PATCH_POLICY[p.op] ?? 'structure'
    if (policy === 'exempt') continue
    if ('along' in p || (carries && isRefRewrite(doc, p))) continue
    if (policy === 'cells' && (p.op === 'setCanvasCells' || p.op === 'sortCells')) {
      const s = sheetById(doc, p.sheet)
      if (!s || s.kind !== 'canvas') continue
      const sp = sheetProtection(s)
      const ranges = resolvedRanges(doc, s)
      if (!sp && !ranges.length) continue
      for (const key of p.op === 'sortCells' ? sortedKeys(p) : Object.keys(p.cells)) {
        if (sp && !isUnlocked(s.cells[key])) {
          add({ sheet: s.id, sheetName: s.name, by: 'sheet', mode: sp.mode, cell: key })
        }
        const at = addr(key)
        if (!at) continue
        for (const { r, box } of ranges) {
          if (inBox(box, at.row, at.col)) {
            add({ sheet: s.id, sheetName: s.name, by: 'range', mode: modeOf(r.mode), range: r, cell: key })
          }
        }
      }
      continue
    }
    if (policy === 'props' && p.op === 'setSheetProps') {
      const s = sheetById(doc, p.sheet)
      if (!s) continue
      const keys = [...Object.keys(p.props), ...(p.drop ?? [])]
      if (keys.every((k) => SHEET_PROPS_ALLOWED.has(k))) continue
      if (keys.every(isFilterKey) && mayFilter(s)) continue
      add(wholeSheetProtection(doc, s))
      // a conditional format of cells in a protected range
      if (s.kind === 'canvas') for (const k of keys) if (k.startsWith('cfRule:')) { const l = rulesDiffer((s as unknown as Record<string, unknown>)[k], p.props[k]); for (const { r, box } of resolvedRanges(doc, s)) if (l.some((b) => b.top <= box.bottom && b.bottom >= box.top && b.left <= box.right && b.right >= box.left)) add({ sheet: s.id, sheetName: s.name, by: 'range', mode: modeOf(r.mode), range: r }) }
      // moving a table off a protected range takes its cells out from under it
      if (s.kind === 'table' && keys.includes('placed')) for (const h of rangesOverTable(doc, s, p)) add(h)
      continue
    }
    if (policy === 'replace' && p.op === 'setSheet') {
      if (!p.sheet) continue // removal: workbook structure
      const s = sheetById(doc, p.id)
      if (!s) continue // a new sheet
      add(wholeSheetProtection(doc, s))
      continue
    }
    const sid = (p as { sheet?: unknown }).sheet
    if (typeof sid !== 'string') continue
    const s = sheetById(doc, sid)
    if (!s) continue
    add(wholeSheetProtection(doc, s))
    if (s.kind === 'table') for (const h of rangesOverTable(doc, s, p)) add(h)
    if (policy === 'structure' && s.kind === 'canvas') {
      for (const { r, box } of resolvedRanges(doc, s)) {
        if (shiftReaches(p, box)) {
          add({ sheet: s.id, sheetName: s.name, by: 'range', mode: modeOf(r.mode), range: r })
        }
      }
    }
  }
  return out
}

/**
 * The host grid's protected ranges a patch to a table placed on it reaches. A
 * value write is asked cell by cell; anything else (a row inserted, a column
 * renamed) moves or rewrites the whole table, so any overlap counts.
 */
function rangesOverTable(doc: DashDoc, table: TableSheet, p: Patch): Hit[] {
  const on = (table as { placed?: { on?: unknown } }).placed?.on
  const host = typeof on === 'string' ? sheetById(doc, on) : undefined
  if (!host || host.kind !== 'canvas') return []
  const ranges = resolvedRanges(doc, host)
  if (!ranges.length) return []
  const j = placedOn(doc, host.id).find((x) => x.table.id === table.id)
  if (!j) return []
  const { r0, c0, r1, c1 } = j.rect
  let boxes: Box[] = [{ top: r0, left: c0, bottom: r1, right: c1 }]
  if (p.op === 'setCells' || p.op === 'setOverrides') {
    const row = new Map<number, number>()
    let i = 0
    for (const [start, n] of table.rids) for (let k = 0; k < n; k++) row.set(start + k, i++)
    const cells: Array<[string, number]> = p.op === 'setCells' ? p.rids.map((rid) => [p.col, rid])
      : p.keys.map((k) => { const at = k.lastIndexOf(':'); return [k.slice(0, at), Number(k.slice(at + 1))] })
    boxes = cells.flatMap(([id, rid]) => {
      const at = row.get(rid)
      const col = table.columns.findIndex((c) => c.id === id)
      return at === undefined || col < 0 ? [] : [{ top: r0 + 1 + at, bottom: r0 + 1 + at, left: c0 + col, right: c0 + col }]
    })
  }
  return ranges.filter(({ box }) => boxes.some((b) => b.top <= box.bottom && box.top <= b.bottom && b.left <= box.right && box.left <= b.right))
    .map(({ r }) => ({ sheet: host.id, sheetName: host.name, by: 'range' as const, mode: modeOf(r.mode), range: r }))
}

/**
 * Does a structural op move or delete cells inside `box`? Inserting or
 * deleting at index `at` (0-based) shifts everything from `at` on, so a range
 * that ends before `at` is untouched and every other one moves or loses
 * cells. An op without a readable position crosses every range.
 */
function shiftReaches(p: Patch, box: Box): boolean {
  const { axis, at, count } = p as { axis?: unknown; at?: unknown; count?: unknown }
  if (typeof at !== 'number' || !Number.isFinite(at)) return true
  // A spreadsheet's shift moves the fence with its cells (addresses.ts): only one that
  // puts lines into it, or takes some of it away, reaches it.
  if (p.op === 'shiftCanvas' && typeof count === 'number' && (axis === 'row' || axis === 'col')) {
    const [lo, hi] = axis === 'row' ? [box.top, box.bottom] : [box.left, box.right]
    return count > 0 ? at > lo && at <= hi : at <= hi && at - count - 1 >= lo
  }
  if (axis === 'row') return at <= box.bottom
  if (axis === 'col') return at <= box.right
  return true
}

/**
 * CARRIED REFERENCE REWRITES. Renaming or deleting a sheet rewrites every
 * formula that names it, on every sheet, in the same commit (tabs.ts
 * `renameSheetPatches`) — so undo puts the name and the formulas back
 * together. Inserting or deleting rows or columns does the same: grid.ts
 * `shiftFormulas` walks EVERY sheet and moves each reference into the rows
 * that moved (gridmenu.ts commits it with the insert). Excel updates those
 * formulas on a protected sheet too: the sheet's MEANING did not change, only
 * the spelling of a reference into it. Without this, protecting one sheet
 * would make every other sheet impossible to rename, and every dataset it
 * reads impossible to insert a row into. Narrow on purpose: only alongside a
 * rename, a removal or a structural op, and only a write that changes nothing
 * but a formula's text — a find-and-replace that rewrites formulas on a
 * protected sheet is still refused. The structural op itself is still judged
 * by its own policy, so inserting a row INTO a protected sheet is refused.
 */
const STRUCTURAL_OPS: ReadonlySet<string> = new Set([
  'insertRows', 'deleteRows', 'addColumn', 'removeColumn',
  // open PR #1135's spreadsheet row/column shift — named before it lands so the
  // formulas it carries are exempt the day it does
  'shiftCanvas',
])

function carriesRefRewrites(patches: readonly Patch[]): boolean {
  return patches.some((p) =>
    (p.op === 'setSheetProps' && !p.drop?.length && Object.keys(p.props).length === 1 && 'name' in p.props) ||
    (p.op === 'setSheet' && !p.sheet) ||
    STRUCTURAL_OPS.has(p.op))
}

const sameButF = (a: Record<string, unknown> | null | undefined, b: Record<string, unknown> | null | undefined): boolean => {
  if (!a || !b) return false
  const ka = Object.keys(a).filter((k) => k !== 'f' && a[k] !== undefined)
  const kb = Object.keys(b).filter((k) => k !== 'f' && b[k] !== undefined)
  if (ka.length !== kb.length) return false
  return ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k])) &&
    typeof a.f === 'string' && typeof b.f === 'string'
}

/** The cells a chart is drawn from (sheetchart.ts), moved with them and nothing else. */
const sameButCells = (a: unknown, b: unknown): boolean => {
  // (in one order: what was read back need not have its keys as they were written)
  const sorted = (o: Record<string, unknown>): unknown[] => Object.keys(o).sort().map((k) => [k, o[k]])
  const bare = (v: unknown): string | null => (isObj(v) && Array.isArray(v.series)
    ? JSON.stringify(sorted({ ...v, on: 0, cats: 'cats' in v, series: v.series.map((s) => (isObj(s) ? sorted({ ...s, values: 0, name: 'name' in s }) : s)) })) : null)
  const x = bare(a)
  return x !== null && x === bare(b)
}

function isRefRewrite(doc: DashDoc, p: Patch): boolean {
  if (p.op === 'setSheetProps') {
    const s = sheetById(doc, p.sheet) as unknown as Record<string, unknown> | undefined, keys = Object.keys(p.props)
    return !!s && !p.drop?.length && keys.length > 0 && keys.every((k) => k.startsWith('chartData:') && sameButCells(s[k], p.props[k]))
  }
  if (p.op === 'setCanvasCells') {
    const s = sheetById(doc, p.sheet)
    if (!s || s.kind !== 'canvas') return false
    return Object.entries(p.cells).every(([k, next]) => sameButF(s.cells[k], next))
  }
  if (p.op === 'setColumn') {
    return Object.keys(p.patch).every((k) => k === 'formula') && typeof p.patch.formula === 'string' && !p.data
  }
  if (p.op === 'setOverrides') {
    const s = sheetById(doc, p.sheet)
    if (!s || s.kind !== 'table') return false
    return p.keys.every((k, i) => sameButF(s.cells?.[k] as Record<string, unknown> | undefined, p.v[i] as Record<string, unknown> | null | undefined))
  }
  return false
}

/** The strictest mode among the hits: one 'block' refuses the whole edit. */
export const decide = (hits: readonly Hit[]): 'allow' | ProtectMode =>
  !hits.length ? 'allow' : hits.some((h) => h.mode === 'block') ? 'block' : 'warn'

// --- writing ----------------------------------------------------------------

/** May people filter this sheet though it is protected? Excel's "Use AutoFilter": no, unless its owner says so. */
export const mayFilter = (sheet: Sheet): boolean => { const p = (sheet as { protect?: unknown }).protect; return isObj(p) && p.filter === true }
export function allowFilterPatch(sheet: Sheet, on: boolean): Patch | null {
  const cur = (sheet as { protect?: unknown }).protect
  if (!isObj(cur) || mayFilter(sheet) === on) return null
  const { filter: _, ...rest } = cur
  return { op: 'setSheetProps', sheet: sheet.id, props: { protect: on ? { ...rest, filter: true } : rest } }
}

/** Protect (mode) or unprotect (null) a sheet. One register under collab. */
export function protectSheetPatch(sheet: Sheet, mode: ProtectMode | null): Patch | null {
  const cur = (sheet as { protect?: unknown }).protect
  if (mode === null) {
    return cur === undefined ? null : { op: 'setSheetProps', sheet: sheet.id, props: {}, drop: ['protect'] }
  }
  // keep any field a newer build put there
  const next = { ...(isObj(cur) ? cur : {}), mode }
  return { op: 'setSheetProps', sheet: sheet.id, props: { protect: next } }
}

/** Replace the sheet's range list; an empty list removes the key. */
export function rangesPatch(sheet: Sheet, next: ProtectedRange[]): Patch {
  return next.length
    ? { op: 'setSheetProps', sheet: sheet.id, props: { protectedRanges: next } }
    : { op: 'setSheetProps', sheet: sheet.id, props: {}, drop: ['protectedRanges'] }
}

/** A fresh range id, unique on the sheet. */
export function mintRangeId(sheet: Sheet, seed: number = Date.now()): string {
  const have = new Set(protectedRanges(sheet).map((r) => r.id))
  let n = seed % 1_000_000
  let id = `pr${n.toString(36)}`
  while (have.has(id)) { n++; id = `pr${n.toString(36)}` }
  return id
}

/** Add a range to the sheet's list (raw entries a newer build wrote are kept). */
export function addRangePatch(sheet: Sheet, entry: ProtectedRange): Patch {
  const raw = (sheet as { protectedRanges?: unknown }).protectedRanges
  const list = Array.isArray(raw) ? raw.slice() as ProtectedRange[] : []
  list.push(entry)
  return rangesPatch(sheet, list)
}

/** Remove one range by id (raw entries a newer build wrote are kept). */
export function removeRangePatch(sheet: Sheet, id: string): Patch {
  const raw = (sheet as { protectedRanges?: unknown }).protectedRanges
  const list = (Array.isArray(raw) ? raw : []).filter((e) => !(isObj(e) && e.id === id)) as ProtectedRange[]
  return rangesPatch(sheet, list)
}

/**
 * Set Locked on the given cells. `locked: true` DELETES `unlocked` (absence is
 * the default), and an empty cell that only existed to carry `unlocked` goes
 * with it — the sparseness promise setCanvasCells makes.
 */
export function lockPatch(sheet: CanvasSheet, keys: readonly string[], locked: boolean): Patch | null {
  const cells: Record<string, CanvasCell | null> = {}
  for (const k of keys) {
    const had = sheet.cells[k]
    if (locked) {
      if (!had || had.unlocked === undefined) continue
      const { unlocked: _u, ...rest } = had
      cells[k] = Object.keys(rest).length ? rest : null
    } else {
      if (had?.unlocked === true) continue
      cells[k] = { ...(had ?? {}), unlocked: true }
    }
  }
  return Object.keys(cells).length ? { op: 'setCanvasCells', sheet: sheet.id, cells } : null
}

// --- installing -------------------------------------------------------------

/** The slice of Store the guard needs — so the node rig can hand it a real one. */
export interface Guardable {
  doc: DashDoc
  guard: ((patches: Patch[]) => boolean) | null
  commit(patches: Patch | Patch[]): void
}

export interface GuardHandle {
  /** Re-commit patches that were refused in 'warn' mode, once, past the guard. */
  editAnyway(patches: Patch[]): void
  uninstall(): void
}

/**
 * Install the guard. `onRefuse` hears every refusal with the hits and the
 * patches; in 'warn' mode it may call `editAnyway(patches)` to land them.
 * DOM-free, so the node rig and the browser share this one decision.
 */
export function installGuard(
  store: Guardable,
  onRefuse: (decision: ProtectMode, hits: Hit[], patches: Patch[]) => void,
): GuardHandle {
  let bypass = false
  store.guard = (patches) => {
    if (bypass) return true
    const hits = protectionHits(store.doc, patches)
    const d = decide(hits)
    if (d === 'allow') return true
    onRefuse(d, hits, patches)
    return false
  }
  return {
    editAnyway(patches) {
      bypass = true
      try { store.commit(patches) } finally { bypass = false }
    },
    uninstall() { store.guard = null },
  }
}
