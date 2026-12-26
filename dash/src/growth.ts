// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A TABLE ON A SPREADSHEET GROWS when somebody writes right below it, as in Excel (DECISIONS 2026-12-26).
//
// `growDown` says which rows an edit of cells adds to which table. Only into rows that are empty as wide as the table,
// so nothing ever has to move; anything else is a loose cell, as before.
//
// WHAT A TABLE GROWS OVER. In a live workbook somebody else may just have written in a cell that the table reaches when
// both are together. Cells under a table are kept and do not show, so that text would be gone for everybody, without a
// word. The window of whoever wrote it makes a row of the table of it (`Covers`): nobody else does, so it is made once,
// and as each time a cell is taken from the sheet it ends. Their undo takes it back with the text (`Store.takeIn`).
// What cannot be a row, or whose author is not here, stays where it is: `covered` finds it, and the screen says so.

import { parseRef } from './a1.ts'
import { holdsContent } from './canvascell.ts'
import type { CanvasCell, CanvasSheet, Column, ColumnType, DashDoc, TableSheet } from './model.ts'
import { protectionHits } from './protect.ts'
import { mergeAt, mergesOf } from './merge.ts'
import { runAt } from './outline.ts'
import { hiddenRows } from './sheetfilter.ts'
import { hasTotals, placedOn, tableRows, type Judged } from './placement.ts'
import { deleteRowsAt, insertRowsAt } from './rowcol.ts'
import { readCell, type Patch, type Store } from './store.ts'

export type Coerce = (text: string, type: ColumnType) => unknown
type Cells = Record<string, CanvasCell | null>
const LAST_ROW = (1 << 20) - 1
const canvas = (doc: DashDoc, id: string): CanvasSheet | undefined => doc.sheets.find((s): s is CanvasSheet => s.id === id && s.kind === 'canvas')
/** Are its rows its own, and not worked out from something else? */
const plain = (t: TableSheet): boolean => !(t.steps ?? []).length && (t as { from?: unknown }).from === undefined && (t as { query?: unknown }).query === undefined && !Object.values(t.data).some((d) => d.enc === 'pack')
const says = (c: CanvasCell | null | undefined): c is CanvasCell => !!c && holdsContent(c)

const YES_NO = /^(?:y|yes|true|1|✓|n|no|false|0|✗)$/i
/** What a cell's value is in this column; undefined when the column cannot hold it, or would not show it. */
function valueIn(col: Column | undefined, c: CanvasCell, coerce: Coerce): unknown {
  if (!col || col.formula || (typeof c.f === 'string' && c.f !== '')) return undefined
  const v = c.v
  if (v === null || v === undefined || v === '' || typeof v === 'object') return undefined
  // (a link, a lookup, tags and the like hold other things than text; a rating and a duration, numbers)
  if (col.kind === 'rating' || col.kind === 'duration') return typeof v === 'number' ? v : undefined
  if (col.kind && !['url', 'email', 'phone'].includes(col.kind)) return undefined
  if (col.type === 'bool') return typeof v === 'boolean' ? v : YES_NO.test(String(v).trim()) ? coerce(String(v), 'bool') : undefined
  if (typeof v === 'number' && (col.type === 'number' || col.type === 'money' || col.type === 'percent')) return v
  return coerce(String(v), col.type)
}
/** `lines`: a value for each column, by row. The rows are put in at the end. */
function rowsOf(t: TableSheet, lines: ReadonlyArray<ReadonlyMap<string, unknown>>): { patches: Patch[]; rids: number[] } | null {
  const [ins] = insertRowsAt(t, tableRows(t), lines.length)
  if (ins?.op !== 'insertRows') return null
  const values: Record<string, unknown[]> = {}
  for (const c of t.columns) if (lines.some((l) => l.has(c.id))) values[c.id] = lines.map((l) => l.get(c.id) ?? null)
  return { patches: [{ ...ins, values }], rids: ins.rids }
}

/** …the rows that were added to one table, and the cells that they were */
export interface GrownPart { table: TableSheet; rids: number[]; keys: string[]; /** what each cell became */ made: Record<string, unknown> }
export interface Grown { patches: Patch[]; parts: GrownPart[] }
/** `may`: does the column take this value? `full`: does this place show something that no cell says (a spilled formula)? */
export interface GrowRules { may?: (col: Column, v: unknown) => boolean; full?: (row: number, col: number) => boolean }
/** `cells` written on this sheet, with the rows that they add to the tables right above them; null when they add none.
 *  `typed`: what somebody typed in the one cell, as they typed it (`007` is text in a column of text). */
export function growDown(doc: DashDoc, sheet: string, cells: Cells, coerce: Coerce, typed?: string, { may = () => true, full }: GrowRules = {}): Grown | null {
  const s = canvas(doc, sheet), list = s ? placedOn(doc, sheet) : []
  if (!s || !list.length) return null
  const at = new Map<number, Map<number, [string, CanvasCell]>>(), gone = new Set<string>(), parts: GrownPart[] = [], patches: Patch[] = []
  for (const [key, c] of Object.entries(cells)) { const p = says(c) ? parseRef(key) : null; if (p) (at.get(p.row) ?? at.set(p.row, new Map()).get(p.row)!).set(p.col, [key, c!]) }
  for (const j of list) {
    const { c0, c1, r1 } = j.rect
    if (hasTotals(j.table) || !plain(j.table)) continue
    const lines: Array<Map<string, unknown>> = [], used: string[] = [], made: Record<string, unknown> = {}
    for (let r = r1 + 1; r <= LAST_ROW; r++) {
      const here = [...at.get(r) ?? []].filter(([c]) => c >= c0 && c <= c1)
      if (!here.length || occupied(s, list, j, r, full)) break
      const line = new Map<string, unknown>()
      let fits = false, no = false
      for (const [c, [key, cell]] of here) {
        const col = j.table.columns[c - c0], v = valueIn(col, typed === undefined || cell.f !== undefined ? cell : { v: typed }, coerce)
        // (a calculated column fills itself; a formula of a cell's own is nothing that a table takes: then none of this row is)
        if (v === undefined) { if (!col?.formula || (typeof cell.f === 'string' && here.length === 1)) no = true; continue }
        if (!may(col!, v)) { no = true; continue }
        line.set(col!.id, v); made[key] = v; fits = true
      }
      if (no || !fits) break
      lines.push(line); used.push(...here.map(([, [key]]) => key))
    }
    const rows = lines.length ? rowsOf(j.table, lines) : null
    // (a protected table does not grow, and what is written beside it stays there)
    if (!rows || protectionHits(doc, rows.patches).length) continue
    for (const k of used) gone.add(k)
    patches.push(...rows.patches); parts.push({ table: j.table, rids: rows.rids, keys: used, made })
  }
  if (!parts.length) return null
  const rest = Object.fromEntries(Object.entries(cells).filter(([k]) => !gone.has(k)))
  return { patches: [...(Object.keys(rest).length ? [{ op: 'setCanvasCells', sheet, cells: rest } as Patch] : []), ...patches], parts }
}
/** Does this column take, and show, what somebody typed? A formula is none of its values. */
export function fits(col: Column | undefined, typed: string, coerce: Coerce, may: (col: Column, v: unknown) => boolean = () => true): boolean {
  const v = typed.trim().startsWith('=') ? undefined : valueIn(col, { v: typed } as CanvasCell, coerce)
  return v !== undefined && may(col!, v)
}
/** Something that was being typed below a table when that place became a row of somebody else's: it is a row of its own, and `at` where. */
export function rowOf(doc: DashDoc, sheet: string, table: string, col: number, typed: string, coerce: Coerce, { may = () => true, full }: GrowRules = {}): { patches: Patch[]; row: number } | null {
  const s = canvas(doc, sheet), list = placedOn(doc, sheet), j = list.find((x) => x.table.id === table), c = j?.table.columns[col - j.rect.c0]
  if (!s || !j || hasTotals(j.table) || !plain(j.table) || j.rect.r1 >= LAST_ROW || occupied(s, list, j, j.rect.r1 + 1, full)) return null
  const v = fits(c, typed, coerce, may) ? valueIn(c, { v: typed } as CanvasCell, coerce) : undefined, rows = v === undefined ? null : rowsOf(j.table, [new Map([[c!.id, v]])])
  return rows && !protectionHits(doc, rows.patches).length ? { patches: rows.patches, row: j.rect.r1 + 1 } : null
}

const letters = (c: number): string => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
const nameAt = (r: number, c: number): string => letters(c) + (r + 1)

/** An empty row at the end of this table (Tab in its last cell), or null when there is no room for one, or it would not show. */
export function rowAtEnd(doc: DashDoc, sheet: string, table: string, { full }: GrowRules = {}): Patch[] | null {
  const s = canvas(doc, sheet), list = placedOn(doc, sheet), j = list.find((x) => x.table.id === table)
  if (!s || !j || !plain(j.table) || j.rect.r1 >= LAST_ROW || runAt(hiddenRows(s), j.rect.r1 + 1) || occupied(s, list, j, j.rect.r1 + 1, full)) return null
  const p = rowsOf(j.table, [new Map()])?.patches
  return p && !protectionHits(doc, p).length ? p : null
}

/** The last rows of a table as cells of the sheet again, where they lie, with all that is in them by now; null when these are not its
 *  last ones any more, or a cell cannot be one. `was`: the cells that they were, and what became
 *  of each: where that is still in the table, the cell is as it was (a day, and not its text). */
export function outOfTable(doc: DashDoc, sheet: string, { table, rids }: Pick<GrownPart, 'table' | 'rids'>, was: Record<string, { cell: CanvasCell | null; made: unknown }> = {}): Patch[] | null {
  const s = canvas(doc, sheet), j = placedOn(doc, sheet).find((x) => x.table.id === table.id), n = rids.length
  if (!s || !j || hasTotals(j.table) || !plain(j.table)) return null
  const all = j.table.rids.flatMap(([a, k]) => Array.from({ length: k }, (_, i) => a + i)), from = all.length - n
  if (from < 0 || rids.some((r, i) => all[from + i] !== r)) return null
  const cells: Cells = {}
  for (let i = 0; i < n; i++) for (const [c, col] of j.table.columns.entries()) {
    const key = nameAt(j.rect.r0 + 1 + from + i, j.rect.c0 + c), own = j.table.cells?.[`${col.id}:${rids[i]}`]
    if (says(s.cells[key]) || own?.f !== undefined || (col.kind && !['url', 'email', 'phone', 'rating', 'duration'].includes(col.kind) && readCell(j.table.data[col.id], from + i) != null)) return null
    const v = own && holdsContent(own) ? own.v : col.formula ? null : readCell(j.table.data[col.id], from + i)
    if (v !== null && v !== undefined) cells[key] = was[key]?.cell && was[key].made === v ? was[key].cell : { v } as CanvasCell
  }
  return [...deleteRowsAt(j.table, from, n), ...(Object.keys(cells).length ? [{ op: 'setCanvasCells', sheet, cells } as Patch] : [])]
}

/** Is there anything in this row, as wide as the table? */
function occupied(s: CanvasSheet, list: readonly Judged[], j: Judged, r: number, full?: (row: number, col: number) => boolean): boolean {
  if (list.some((x) => x !== j && r >= x.rect.r0 && r <= x.rect.r1 && x.rect.c0 <= j.rect.c1 && x.rect.c1 >= j.rect.c0)) return true
  const merged = mergesOf(s)
  for (let c = j.rect.c0; c <= j.rect.c1; c++) if ((merged.length && mergeAt(merged, r, c)) || says(s.cells[nameAt(r, c)]) || full?.(r, c)) return true
  return false
}

/** The cells under a table, below it: as they lie to each other, with an empty row between, so that it can still grow. */
export function putBelow(doc: DashDoc, sheet: string, table: string): { patch: Patch; at: { row: number; col: number } } | null {
  const s = canvas(doc, sheet), list = placedOn(doc, sheet), x = covered(doc, sheet).find((q) => q.table.id === table)
  if (!s || !x) return null
  const all = x.keys.map((k) => ({ k, ...parseRef(k)! })), top = Math.min(...all.map((p) => p.row)), end = Math.max(...all.map((p) => p.row)), mine = new Set(x.keys)
  for (let by = x.rect.r1 + 2 - top, tries = 0; tries < 10_000 && end + by <= LAST_ROW; by++, tries++) {
    if (all.some((p) => { const k = nameAt(p.row + by, p.col); return (says(s.cells[k]) && !mine.has(k)) || list.some((j) => p.row + by >= j.rect.r0 && p.row + by <= j.rect.r1 && p.col >= j.rect.c0 && p.col <= j.rect.c1) })) continue
    const first = all.reduce((a, b) => (b.row < a.row || (b.row === a.row && b.col < a.col) ? b : a))
    return { patch: { op: 'setCanvasCells', sheet, cells: { ...Object.fromEntries(all.map((p) => [p.k, null])), ...Object.fromEntries(all.map((p) => [nameAt(p.row + by, p.col), s.cells[p.k]])) } }, at: { row: first.row + by, col: first.col } }
  }
  return null
}

export interface CoveredCells { table: TableSheet; rect: Judged['rect']; keys: string[] }
/** The cells of a sheet that say something and lie under a table, by table. */
export function covered(doc: DashDoc, sheet: string): CoveredCells[] {
  const s = canvas(doc, sheet), out = new Map<string, CoveredCells>()
  const list = s ? placedOn(doc, sheet) : []
  // (whichever is less to go through: this is asked after every edit)
  const area = list.reduce((n, { rect: r }) => n + (r.r1 - r.r0 + 1) * (r.c1 - r.c0 + 1), 0)
  if (!area) return []
  let cells = 0
  for (const _ in s!.cells) if (++cells > area) break
  const keys = cells > area ? list.flatMap(({ rect: r }) => Array.from({ length: r.r1 - r.r0 + 1 }, (_, i) => Array.from({ length: r.c1 - r.c0 + 1 }, (_x, k) => nameAt(r.r0 + i, r.c0 + k))).flat()) : Object.keys(s!.cells)
  for (const k of keys) {
    if (!says(s!.cells[k])) continue
    const p = parseRef(k), j = p && list.find((x) => p.row >= x.rect.r0 && p.row <= x.rect.r1 && p.col >= x.rect.c0 && p.col <= x.rect.c1)
    if (!j) continue
    const had = out.get(j.table.id)
    if (had) had.keys.push(k); else out.set(j.table.id, { table: j.table, rect: j.rect, keys: [k] })
  }
  return [...out.values()]
}

/** who wrote what, and where it is (sync/crdt.ts) */
export interface Wrote {
  wroteHere(sheet: string, key: string): boolean
  /** a name for a cell that stays, wherever its row goes; and where that one is now */
  nameOfCell(sheet: string, key: string): string
  cellsNamed(sheet: string): (name: string) => string | null
  /** when somebody last put this table where it lies, by hand */
  placedBy(table: string): string
}

/** Watches what tables come to lie over (see above): cells beside them that this person has written in this window. */
export class Covers {
  private readonly store: Store
  private readonly sync: Wrote
  private readonly coerce: Coerce
  private readonly rules: GrowRules
  /** by sheet and name: is it under a table, as far as this person has seen, and which tables was it below? Only over those can one
   *  grow downwards; one that has got wider lies over notes beside it, which are no records. */
  private readonly mine = new Map<string, { sheet: string; name: string; under: boolean; below: ReadonlySet<string> }>()
  private placed = new Map<string, string>()
  private busy = false
  /** these cells are rows of this table now, each in this row and column of it */
  onTaken?: (table: TableSheet, cells: ReadonlyMap<string, { rid: number; col: string }>) => void
  private wrote: Array<[string, string]> = []
  constructor(store: Store, sync: Wrote, coerce: Coerce = (s) => s, rules: GrowRules = {}) {
    this.store = store; this.sync = sync; this.coerce = coerce; this.rules = rules
    // (which step wrote it, so that undoing it takes back the row as well)
    store.beforePatch((l) => { this.wrote = l.length <= 50 ? l.flatMap((p) => (p.op === 'setCanvasCells' ? Object.keys(p.cells).slice(0, 1000).flatMap((k): Array<[string, string]> => (says(p.cells[k]) ? [[p.sheet, k]] : [])) : [])) : []; return l })
    store.afterPatch(() => { for (const [sheet, k] of this.wrote.splice(0)) { const name = sync.nameOfCell(sheet, k), id = `${sheet} ${name}`; store.remember(id); this.mine.delete(id); this.mine.set(id, { sheet, name, under: false, below: new Set() }) } while (this.mine.size > 2_000) this.mine.delete(this.mine.keys().next().value!) })
    store.on('doc', () => { if (!store.fromOthers && !this.busy) this.see() })
    this.see()
  }
  /** what lies under a table now, by this person's own doing or knowledge */
  private see(): void {
    const on = this.tables()
    for (const m of this.mine.values()) {
      const p = this.spot(m, on)
      m.under = !!p?.j
      m.below = new Set(p ? on.get(m.sheet)!.list.filter((x) => p.row > x.rect.r1 && p.col >= x.rect.c0 && p.col <= x.rect.c1).map((x) => x.table.id) : [])
    }
    this.placed = new Map(this.store.doc.sheets.flatMap((s) => (s.kind === 'table' && s.placed ? [[s.id, this.sync.placedBy(s.id)] as [string, string]] : [])))
  }
  /** the tables on each sheet that one of these cells is on: once for all of them */
  private tables(): Map<string, { list: Judged[]; at: (name: string) => string | null; cells: CanvasSheet['cells'] }> {
    const out: ReturnType<Covers['tables']> = new Map()
    for (const { sheet } of this.mine.values()) if (!out.has(sheet)) { const list = placedOn(this.store.doc, sheet); out.set(sheet, { list, at: list.length ? this.sync.cellsNamed(sheet) : () => null, cells: canvas(this.store.doc, sheet)?.cells ?? {} }) }
    return out
  }
  private spot(m: { sheet: string; name: string }, on: ReturnType<Covers['tables']>): { key: string; row: number; col: number; j?: Judged } | null {
    const { list, at, cells } = on.get(m.sheet)!, key = at(m.name)
    if (key === null || !says(cells[key])) return null
    const p = parseRef(key)
    if (!p) return null
    return { key, row: p.row, col: p.col, j: list.find((x) => p.row >= x.rect.r0 && p.row <= x.rect.r1 && p.col >= x.rect.c0 && p.col <= x.rect.c1) }
  }
  /** After somebody else's edit: what this person wrote, and a table lies over now, becomes rows of it. How many cells. */
  look(): number {
    if (this.store.readOnly || !this.mine.size) { this.see(); return 0 }
    let n = 0
    this.busy = true
    // (a row put in can make the table lie over another cell; each time there is one cell less on the sheet)
    try { for (let made = this.once(); made; made = this.once()) n += made } finally { this.busy = false }
    this.see()
    return n
  }
  private once(): number {
    // (a table that somebody has just put there, or moved there, was meant to lie there: they were asked)
    const on = this.tables(), news = [...this.mine.values()].flatMap((m) => { const o = m.under ? null : this.spot(m, on); return o?.j && plain(o.j.table) && m.below.has(o.j.table.id) && this.placed.get(o.j.table.id) === this.sync.placedBy(o.j.table.id) && this.sync.wroteHere(m.sheet, o.key) ? [{ ...o, j: o.j, id: `${m.sheet} ${m.name}`, sheet: m.sheet }] : [] })
    for (const { j, sheet } of news) {
      const s = canvas(this.store.doc, sheet)!, fit = news.filter((x) => x.j === j).flatMap((o) => { const col = j.table.columns[o.col - j.rect.c0], v = valueIn(col, s.cells[o.key], this.coerce); return v === undefined || !(this.rules.may?.(col!, v) ?? true) ? [] : [{ ...o, col: col!.id, v, step: this.store.stepOf(o.id) }] })
      // Each step gets its own part, so that undo takes them back one by one: a name, and then the number beside it.
      const steps = [...new Set(fit.map((o) => o.step))].sort((a, b) => Number(a < 0) - Number(b < 0) || a - b), rid = new Map<number, number>(), done = new Map<string, { rid: number; col: string }>()
      for (const step of steps) {
        const part = fit.filter((o) => o.step === step).sort((a, b) => a.row - b.row), fresh = [...new Set(part.map((o) => o.row))].filter((r) => !rid.has(r))
        const now = this.store.doc.sheets.find((x): x is TableSheet => x.id === j.table.id && x.kind === 'table')
        const rows = fresh.length && now ? rowsOf(now, fresh.map((r) => new Map(part.filter((o) => o.row === r).map((o) => [o.col, o.v])))) : null
        const old = part.filter((o) => rid.has(o.row)), p: Patch[] = [{ op: 'setCanvasCells', sheet, cells: Object.fromEntries(part.map((o) => [o.key, null])) }, ...rows?.patches ?? [], ...old.map((o): Patch => ({ op: 'setCells', sheet: j.table.id, col: o.col, rids: [rid.get(o.row)!], v: [o.v] }))]
        // (on a protected sheet it stays where it is, and `covered` tells)
        if (protectionHits(this.store.doc, p).length) continue
        const n = this.store.revision
        this.store.takeIn(part.map((o) => o.id), p)
        if (this.store.revision === n) continue
        fresh.forEach((r, i) => rid.set(r, rows!.rids[i]))
        for (const o of part) done.set(o.key, { rid: rid.get(o.row)!, col: o.col })
      }
      if (!done.size) continue
      this.onTaken?.(j.table, done)
      return done.size
    }
    return 0
  }
}
