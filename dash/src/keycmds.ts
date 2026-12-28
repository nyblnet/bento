// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What Excel's keys for formats, borders, hidden rows and F4 write (select.ts says which keys they are).
//
// They write what the panel and the menus write, by the same functions, so there is one way a cell is given a look.
// F4 repeats the last look or number format somebody gave cells here, by a key, the panel or the toolbar, and the
// last rows or columns put in or deleted. It is read off the edit itself (`seen`), so nobody has to report to it.
import { appearancePatch, applyAppearance, isAppearanceField, normaliseEdges, overrideFormatPatch, overrideKeys, sameCell, type AppearanceEdit, type CellRange } from './cellfmt.ts'
import { formatPatch, localeSymbol, rangeKeys, recastForFormat, stylePatch } from './cellprops.ts'
import { hiddenSet } from './rowcol.ts'
import { type CanvasCell, type CanvasSheet, type CellOverride, type TableSheet } from './model.ts'
import { planHide, planUnhide } from './outline.ts'
import { shiftGrid, spansOf, type MenuHooks } from './gridmenu.ts'
import { t } from './i18n.ts'
import type { Grid } from './grid.ts'
import type { Patch, Store } from './store.ts'

/** Excel's formats for Ctrl+Shift+1 to 6, and none for Ctrl+Shift+`. The currency sign is that of whoever presses the key. */
export function keyFormat(digit: string, locale?: string): string | undefined {
  switch (digit) {
    case '1': return '#,##0.00'
    case '2': return 'h:mm AM/PM'
    case '3': return 'd-mmm-yy'
    case '4': return `${localeSymbol(locale)}#,##0.00`
    case '5': return '0%'
    case '6': return '0.00E+00'
    default: return undefined
  }
}

/** The outline of each block of cells: which edges each cell of it gets, by its place. */
export function outlineEdges(ranges: readonly CellRange[]): Map<string, string> {
  const out = new Map<string, string>()
  const add = (r: number, c: number, e: string): void => { out.set(`${r}:${c}`, (out.get(`${r}:${c}`) ?? '') + e) }
  for (const g of ranges) {
    const r0 = Math.min(g.anchor.row, g.head.row), r1 = Math.max(g.anchor.row, g.head.row), c0 = Math.min(g.anchor.col, g.head.col), c1 = Math.max(g.anchor.col, g.head.col)
    for (let c = c0; c <= c1; c++) { add(r0, c, 't'); add(r1, c, 'b') }
    for (let r = r0; r <= r1; r++) { add(r, c0, 'l'); add(r, c1, 'r') }
  }
  return out
}

type Look = AppearanceEdit & { format?: string | null }
/** Only its look is another: which fields, and what they are now. Null: its content is another, or nothing is. */
function lookOf(was: Record<string, unknown> | null | undefined, now: Record<string, unknown> | null | undefined): Look | null {
  // (a number format reads the value anew: “5%” becomes 0.05. Any other new value was typed or pasted, and brought its format along)
  const same = JSON.stringify(was?.v) === JSON.stringify(now?.v) || (was?.format !== now?.format && JSON.stringify(recastForFormat(was as CanvasCell | undefined, now?.format as string | undefined).cell?.v) === JSON.stringify(now?.v))
  if (!same) return null
  const out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(was ?? {}), ...Object.keys(now ?? {})])) {
    const a = was?.[k], b = now?.[k]
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    if (!isAppearanceField(k) && k !== 'format') { if (k === 'v') continue; return null }
    out[k] = b ?? null
  }
  return Object.keys(out).length ? out as Look : null
}

/** What F4 does again. */
export type Last = { look: Look } | { shift: 'row' | 'col'; add: boolean } | null
/** …after this edit: nothing, when it was anything else (a value, a hidden row, a name). */
export function lastOf(doc: Store['doc'], list: readonly Patch[]): Last {
  const shifts = list.filter((p) => p.op === 'shiftCanvas')
  if (shifts.length) {
    const s = shifts[0]
    return s.op === 'shiftCanvas' && shifts.every((p) => p.op === 'shiftCanvas' && p.axis === s.axis && p.count > 0 === s.count > 0) ? { shift: s.axis, add: s.count > 0 } : null
  }
  let look: Look | null = null, some = false
  for (const p of list) {
    const pairs: Array<[Record<string, unknown> | undefined, Record<string, unknown> | null]> = []
    if (p.op === 'setCanvasCells') {
      const s = doc.sheets.find((x): x is CanvasSheet => x.id === p.sheet && x.kind === 'canvas')
      for (const k in p.cells) pairs.push([s?.cells[k] as Record<string, unknown> | undefined, p.cells[k] as Record<string, unknown> | null])
    } else if (p.op === 'setOverrides') {
      const s = doc.sheets.find((x): x is TableSheet => x.id === p.sheet && x.kind === 'table')
      p.keys.forEach((k, i) => pairs.push([s?.cells?.[k] as Record<string, unknown> | undefined, (p.v[i] ?? null) as Record<string, unknown> | null]))
    } else return null
    for (const [was, now] of pairs) {
      const x = lookOf(was, now)
      if (!x || (look && JSON.stringify(look) !== JSON.stringify(x))) return null
      look = x; some = true
    }
  }
  return some && look ? { look } : null
}

export interface KeyCommands {
  format(digit: string): void
  outline(): void
  hideRows(show: boolean): void
  repeat(): void
  /** other numbers for every RAND, an edit like any other */
  newRandom(): void
  /** asked before each edit of this window */
  seen(list: readonly Patch[]): void
}

export function keyCommands(store: Store, grid: Grid, hooks: Pick<MenuHooks, 'notice'>, locale: () => string | undefined): KeyCommands {
  let last: Last = null
  const ranges = (): CellRange[] => grid.sel.ranges() as CellRange[]
  const commit = (l: Patch[]): void => { if (l.length) store.commit(l) }
  const shown = (s: TableSheet): TableSheet['columns'] => { const h = hiddenSet(s); return s.columns.filter((c) => !h.has(c.id)) }
  const overKeys = (s: TableSheet, r = ranges()): string[] => overrideKeys(s, store.order[s.id], shown(s), r)
  const NUMERIC = new Set(['number', 'money', 'percent'])

  const setFormat = (f: string | undefined): void => {
    const cv = grid.canvas
    if (!cv) {
      const s = grid.sheet, day = /[dhy]/i.test(f ?? '')
      // (a column has one kind of value: days are not written as a percentage)
      const keys = day ? [] : overKeys(s).filter((k) => NUMERIC.has(s.columns.find((c) => c.id === k.slice(0, k.indexOf(':')))?.type ?? '')), p = overrideFormatPatch(s, keys, f)
      if (p) commit([p])
      return
    }
    const r = formatPatch(cv, rangeKeys(ranges()), f)
    if (r.patch) commit(grid.routeCanvasPatches(r.patch, 'look'))
    if (r.refused) hooks.notice([t('{n} value(s) could not be read as this format, and were left as they are.').replace('{n}', String(r.refused))])
  }
  const setLook = (edit: AppearanceEdit): void => {
    const cv = grid.canvas, p = cv ? stylePatch(cv, rangeKeys(ranges()), edit) : appearancePatch(grid.sheet, overKeys(grid.sheet), edit)
    if (p) commit(cv ? grid.routeCanvasPatches(p, 'look') : [p])
  }
  const outline = (): void => {
    if (store.readOnly) return
    const cv = grid.canvas, cells: Record<string, CanvasCell | null> = {}, keys: string[] = [], vals: Array<CellOverride | null> = []
    for (const [at, e] of outlineEdges(ranges())) {
      const [row, col] = at.split(':').map(Number), one = [{ anchor: { row, col }, head: { row, col } }], k = cv ? rangeKeys(one)[0] : overKeys(grid.sheet, one)[0]
      if (!k) continue
      const was = cv ? cv.cells[k] : grid.sheet.cells?.[k], edit = { border: normaliseEdges(`${was?.border ?? ''}${e}`) }
      const now = applyAppearance<Record<string, unknown>>(was as Record<string, unknown> | undefined, edit)
      if (sameCell(now, was as Record<string, unknown> | undefined)) continue
      if (cv) cells[k] = now as CanvasCell | null; else { keys.push(k); vals.push(now as CellOverride | null) }
    }
    if (cv && Object.keys(cells).length) commit(grid.routeCanvasPatches({ op: 'setCanvasCells', sheet: cv.id, cells }, 'look'))
    else if (keys.length) commit([{ op: 'setOverrides', sheet: grid.sheet.id, keys, v: vals, dropEmpty: true }])
  }
  return {
    format: (digit) => { if (!store.readOnly) setFormat(keyFormat(digit, locale())) },
    outline,
    hideRows: (show) => {
      const cv = grid.canvas
      if (!cv || store.readOnly) return
      const p = (show ? planUnhide : planHide)(cv, 'rows', spansOf(grid, 'row'))
      if (p) commit([p])
    },
    newRandom: () => {
      const rolls = /\bRAND(?:BETWEEN)?\s*\(/i, names = Object.values(store.doc.names ?? {}).some((n) => rolls.test(String(n?.ref ?? '')))
      if (store.readOnly || !(names || store.doc.sheets.some((s) => (s.kind === 'canvas' || s.kind === 'table') && Object.values(s.cells ?? {}).some((c) => typeof c?.f === 'string' && rolls.test(c.f))))) return
      store.commit({ op: 'setDocProps', props: { rand: Math.floor(Math.random() * 2 ** 32) } })
    },
    repeat: () => {
      if (!last || store.readOnly) return
      if ('shift' in last) {
        const cv = grid.canvas, { shift, add } = last
        if (cv) shiftGrid(store, cv.id, shift, spansOf(grid, shift).map(([a, z]) => [a, add ? z - a + 1 : a - z - 1]), hooks)
        return
      }
      const { format, ...look } = last.look, again = last
      if (format !== undefined) setFormat(format ?? undefined)
      if (Object.keys(look).length) setLook(look)
      last = again
    },
    // (what is typed may bring its format along: 5%)
    seen: (list) => { last = store.entering !== null ? null : lastOf(store.doc, list) },
  }
}
