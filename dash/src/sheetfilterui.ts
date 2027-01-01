// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE FILTER OF A SPREADSHEET ON THE SCREEN: on and off, the menu in its headers, sorting, "Apply again", and what the
// others' filters do to this person. The rules are sheetfilter.ts's; the menu is the datasets' (filterui.ts), but that
// nothing happens until "Apply filter" is pressed: here everybody sees it, and it is one step to undo.

import { canvasKey, canvasPos } from './canvascell.ts'
import { touchesSpill } from './dedupe.ts'
import { calculated } from './calc.ts'
import { readTemporal } from './datetime.ts'
import { isBlank, toPredicate, type ColumnFilter } from './filter.ts'
import { openColumnMenu, type GridLike } from './filterui.ts'
import type { Grid } from './grid.ts'
import { t } from './i18n.ts'
import type { CanvasSheet, ColumnType, TableSheet } from './model.ts'
import { normalize } from './select.ts'
import { mapProp, sheetNames, shiftReader } from './addresses.ts'
import { carried, countShown, FILTER_BY, filterAfter, filteredOut, filterOf, ownFilter, planCondition, planFilterOff, planFilterOn, planReapply, planShowRow, planSort, planUnfit, setOwnFilter, type FilterBox, type SheetFilter, type ValueAt } from './sheetfilter.ts'
import { runAt } from './outline.ts'
import { cellKey } from './cellformula.ts'
import { applyPatch, type Patch, type Store } from './store.ts'
import { docChanged } from './edition.ts'

export interface SheetFilterHost {
  /** two have written in one place unheard, and that is told by itself (sync/clash.ts) */
  clashing?: () => boolean
  store: Store
  grid: Grid
  /** the block of written cells around this one */
  region(sheet: CanvasSheet, at: { row: number; col: number }): FilterBox
  /** `stands`: not taken away by the next message */
  say(text: string, stands?: boolean): void
  /** the line under the bar, with a button; null: that one is over */
  strip(n: { message: string; action: { label: string; run: () => void } } | null): void
  /** rows or columns of a spreadsheet were put in or taken out by somebody else */
  onLines(f: (l: { sheet: string; axis: 'row' | 'col'; at: number; count: number }) => void): void
  /** …or records of a list went to other rows, by somebody else's sort (-1: gone) */
  onSeats(f: (s: { sheet: string; to: (row: number, col: number) => number }) => void): void
}
export interface SheetFilterUi {
  /** on for the list here, or off */
  toggle(): boolean
  /** the menu of a column; without one, of the column that the cursor is in */
  open(col?: number): boolean
  again(): void
  sort(dir: 'asc' | 'desc'): boolean
  /** A workbook has been opened, or one has taken its place: was it changed by a dash without filters? (sheetfilter.ts) */
  opened(first?: boolean): void
}

/** What a cell of this sheet shows, worked out where it is a formula. */
export function valuesOf(store: Store, sheet: CanvasSheet): ValueAt {
  let all: ReadonlyMap<string, unknown> | undefined
  return (r, c) => {
    const cell = sheet.cells[canvasKey(r, c)]
    all ??= calculated(store.doc).get(sheet.id)?.values as ReadonlyMap<string, unknown> | undefined
    const v = all?.get(cellKey(r, c))
    return v !== undefined ? (v && typeof v === 'object' && 'code' in v ? String(v.code) : v) : cell?.f === undefined ? cell?.v : null
  }
}

export function installSheetFilter(h: SheetFilterHost): SheetFilterUi {
  const { store, grid } = h
  const sheet = (): CanvasSheet | null => grid.canvas as CanvasSheet | null
  /** an edit for everybody; or, for who may only read, on this screen */
  const commit = (p: Patch | null, s: CanvasSheet | null | undefined = sheet()): boolean => {
    if (!p || !s) return false
    // (a protected sheet may have refused it)
    if (!store.readOnly) { const n = store.revision; store.commit(p); return store.revision !== n }
    const first = !ownFilter(s)
    setOwnFilter(s, filterAfter(s, p)); mine.set(s.id, ownFilter(s)!); store.seenOtherwise()
    if (first) h.say(t('Filtered only for you: the workbook is as it was. Ctrl+Shift+L brings back the author’s view.'))
    return true
  }
  /** a reader's own filters, by sheet: a sheet can be another object after an edit of the author's */
  const mine = new Map<string, Record<string, unknown>>()
  const authors = (s: CanvasSheet): void => { mine.delete(s.id); setOwnFilter(s, null); store.seenOtherwise(); h.say(t('This is the author’s view again.')) }

  const open = (col?: number): boolean => {
    const s = sheet(), f = s && filterOf(s)
    if (!s || !f) return false
    const c = col ?? grid.sel.cursor.col
    if (c < f.c0 || c > f.c1) return false
    // (while the menu is open, others put columns in and out)
    const on = { sheet: s.id, c }
    menu = on
    const now = (): { s: CanvasSheet; c: number } | null => {
      const x = store.doc.sheets.find((x): x is CanvasSheet => x.id === on.sheet && x.kind === 'canvas'), f = x && filterOf(x)
      if (x && f && on.c >= f.c0 && on.c <= f.c1) return { s: x, c: on.c }
      h.say(f ? t('Somebody else deleted this column.') : t('Somebody else took the filter off.'))
      return null
    }
    const at = document.querySelector<HTMLElement>(`.dg-fbtn[data-fcol="${c}"]`)?.getBoundingClientRect(), el = openColumnMenu({
      store, grid: asTable(store, s, f), colId: `c${c}`, x: at ? at.left : 80, y: at ? at.bottom + 2 : 80,
      shared: {
        apply: (pred) => { const n = now(); if (n) commit(planCondition(n.s, n.c, pred, valuesOf(store, n.s)), n.s) },
        sort: store.readOnly ? null : (dir) => { const n = now(); if (n) sortBy(n.c, dir, n.s) }, again: () => { const n = now(); if (n) again(n.s) },
        off: () => { const n = now(); if (n) { if (ownFilter(n.s)) authors(n.s); else commit(planFilterOff(n.s), n.s) } }, offLabel: ownFilter(s) ? t('Back to the author’s view') : t('Turn the filter off'),
        closed: () => grid.focusGrid(),
      },
    })
    return !!el
  }
  let menu: { sheet: string; c: number } | null = null
  /** what the last sort here has written, for a moment: somebody may have been typing there */
  let sorted: { sheet: string; at: number; cells: Map<string, string> } | null = null
  const sortBy = (c: number, dir: 'asc' | 'desc', s = sheet()): boolean => {
    const f = s && filterOf(s)
    if (!s || !f || store.readOnly) return false
    const r = planSort(s, c, dir, valuesOf(store, s), (x) => {
      if (grid.placedBoxes().some((b) => b.top <= x.r1 && b.bottom > x.r0 && b.left <= x.c1 && b.right >= x.c0)) return 'table'
      const of = calculated(store.doc).get(s.id)
      return touchesSpill(s, { top: x.r0 + 1, bottom: x.r1, left: x.c0, right: x.c1 }, of?.values, of?.spills) ? 'spill' : null
    })
    if (r.refusal) { h.say(r.refusal === 'spill' ? t('This range holds part of a spilled array, and part of an array cannot be moved. Copy it and paste values first.') : r.refusal === 'merged' ? t('Merged cells in the list cannot be sorted. Unmerge them first.') : t('A table lies in this list. Sort the table from its own sheet.')); return false }
    const n = countShown(s)
    if (!commit(r.patch, s)) return false
    if (r.patch?.op === 'setCanvasCells') sorted = { sheet: s.id, at: Date.now(), cells: new Map(Object.entries(r.patch.cells).map(([k, x]) => [k, says(x)])) }
    if (n && n.shown < n.all) h.say(t('Sorted the rows that show. Hidden rows stayed where they are.'))
    return true
  }
  const again = (s = sheet()): void => { if (s) commit(planReapply(s, valuesOf(store, s)), s) }
  /** what a cell holds: of a formula not the places and names in it, which others may move and rename */
  const says = (x: { v?: unknown; f?: unknown } | null | undefined): string => (typeof x?.f === 'string' ? `=${x.f.replace(/#REF!/g, '#').replace(/"[^"]*"|(?:'(?:[^']|'')*'!?|[$\p{L}_][$\p{L}\p{N}_.]*!?(?!\())+/gu, (m) => (m[0] === '"' ? m : '#')).replace(/(?:#[:!]?)+/g, '#')}` : JSON.stringify(x?.v ?? null))

  // --- what somebody else's filter does here -------------------------------------------------
  /** …`rough`: without the places, where rows have come or gone */
  const look = (s: CanvasSheet, rough = false): string => { const f = filterOf(s); return f ? JSON.stringify([f.n, f.by.map((b) => (rough ? [b.key, b.where] : [b.key, b.where, b.hidden.length, b.hidden[0], b.hidden.at(-1), b.hidden.reduce((n, [x, y]) => n + y - x + 1, 0)]))]) : '' }
  const looks = (): Map<string, [string, string]> => new Map(store.doc.sheets.flatMap((s) => (s.kind === 'canvas' && filterOf(s) ? [[s.id, [look(s), look(s, true)]] as [string, [string, string]]] : [])))
  let seen = looks()
  /** sheets whose rows have moved since */
  const moved = new Set<string>()
  const wrote = new Map<string, { sheet: string; key: string; at: number; says: string; text: string }>()
  store.beforePatch((list) => {
    for (const p of list) if (p.op === 'setCanvasCells' && Object.keys(p.cells).length < 50) for (const [k, c] of Object.entries(p.cells)) if (c?.v !== undefined || c?.f !== undefined) { const id = `${p.sheet} ${k}`; wrote.delete(id); wrote.set(id, { sheet: p.sheet, key: k, at: Date.now(), says: says(c), text: String(c.f ?? c.v) }) }
    while (wrote.size > 200) wrote.delete(wrote.keys().next().value!)
    return list
  })
  // The sheets whose rows all show because a dash without filters had changed the workbook. Whoever opened it is told, and so
  // are the others, whose rows come back at the same moment.
  const olds = (): Map<string, string> => new Map(store.doc.sheets.flatMap((s) => (s.kind === 'canvas' && filterOf(s)?.by.some((b) => b.old) ? [[s.id, s.name] as [string, string]] : [])))
  let old = olds(), of = store.doc
  /** says so for the ones that are new, and whether there was one */
  const tellOld = (others: boolean): boolean => {
    const now = olds(), news = [...now].filter(([id]) => !old.has(id)).map(([, name]) => name)
    old = now
    for (const name of news) {
      h.say(!others ? t('“{sheet}” was changed in a version of dash that does not know filters. Every row is shown; apply the filter again.', { sheet: name })
        : store.whose ? t('{name} opened a copy that was changed in a version of dash that does not know filters. Every row of “{sheet}” is shown; apply the filter again.', { name: store.whose, sheet: name })
        : t('Somebody else opened a copy that was changed in a version of dash that does not know filters. Every row of “{sheet}” is shown; apply the filter again.', { sheet: name }), true)
    }
    return news.length > 0
  }
  const opened = (first = false): void => {
    // (nobody has asked for it: a protected sheet does not stand in its way, and undo does not hide other rows than were hidden)
    const guard = store.guard
    store.guard = null
    try { if (first || store.doc.fits !== undefined) for (const p of planUnfit(store.doc)) { if (store.readOnly) { applyPatch(store.doc, p); docChanged(store.doc) } else store.commitForGood(p) } } finally { store.guard = guard }
    delete store.doc.fits
    tellOld(false)
  }

  store.on('doc', () => {
    const swapped = of !== store.doc, told = (swapped || store.fromOthers) && tellOld(store.fromOthers)
    of = store.doc
    for (const s of store.doc.sheets) { const o = mine.get(s.id); if (o && ownFilter(s) !== o) setOwnFilter(s, o) }
    const now = looks(), was = seen, lines = new Set(moved)
    seen = now
    moved.clear()
    const lost = replaced()
    if (lost) h.say(lost)
    const s = sheet()
    if (!store.fromOthers || told || !s || lost || was.get(s.id)?.[lines.has(s.id) ? 1 : 0] === now.get(s.id)?.[lines.has(s.id) ? 1 : 0]) return
    const n = countShown(s), f = filterOf(s)
    if (!f) { h.say(t('Somebody else took the filter off.')); return }
    if (!n || (!filteredOut(s).length && !was.has(s.id))) return
    const text = t('Somebody else changed the filter: {n} of {all} rows show.', { n: n.shown, all: n.all })
    const typed = [...wrote.values()].reverse().find((w) => w.sheet === s.id && Date.now() - w.at < 120_000 && runAt(filteredOut(s), Number(/\d+$/.exec(w.key)![0]) - 1) && s.cells[w.key])
    h.say(text)
    if (typed) where(s.id, typed.key)
  })

  /** Typed at the same moment: the later of two edits of one cell stands. Whose text or record that cost is told, for a moment. */
  const replaced = (): string | null => {
    const cell = (sheet: string, k: string): string => says((store.doc.sheets.find((x) => x.id === sheet) as CanvasSheet | undefined)?.cells?.[k]), late = Date.now() - 15_000
    let text: string | null = null
    if (sorted && sorted.at < late) sorted = null
    for (const [k, is] of sorted?.cells ?? []) {
      if (cell(sorted!.sheet, k) === is) continue
      sorted!.cells.delete(k)
      if (store.fromOthers) text ??= t('Somebody else wrote in {cell} while you sorted. What the sort had put there is gone: look at that row, or undo the sort.', { cell: k })
    }
    for (const [id, w] of wrote) {
      if (cell(w.sheet, w.key) === w.says) continue
      wrote.delete(id)
      if (store.fromOthers && w.at > late && !h.clashing?.() && store.doc.sheets.some((x) => x.id === w.sheet)) { text ??= t('“{text}”, which you wrote in {cell}, was just replaced by somebody else.', { text: w.text.slice(0, 80), cell: w.key }) }
    }
    return text
  }

  // Text of this person's in a row that the filter hides: said until the row shows, or something else is said there.
  let hides: { sheet: string; key: string } | null = null
  const where = (sheet: string, key: string): void => {
    hides = { sheet, key }
    const row = canvasPos(key)!.row
    h.strip({ message: t('What you wrote in {cell} is still there, in a row that the filter hides.', { cell: key }), action: { label: t('Show row {row} for everybody', { row: row + 1 }), run: () => {
      const cv = store.doc.sheets.find((x): x is CanvasSheet => x.id === sheet && x.kind === 'canvas'), at = canvasPos(hides?.key ?? key)!
      hides = null
      commit(cv ? planShowRow(cv, at.row) : null, cv)
      if (grid.showingId() === sheet) grid.goTo(at.row, at.col)
    } } })
  }
  grid.sayWhere = (sheet, at) => where(sheet, canvasKey(at.row, at.col))
  store.on('doc', () => {
    if (!hides) return
    const cv = store.doc.sheets.find((x): x is CanvasSheet => x.id === hides!.sheet && x.kind === 'canvas')
    if (!cv || !cv.cells[hides.key] || !runAt(filteredOut(cv), canvasPos(hides.key)!.row)) { hides = null; h.strip(null) }
  })

  h.onLines((l) => { // what is remembered by its place goes along
    if (l.axis === 'row') moved.add(l.sheet)
    const to = (n: number): number => (n < l.at ? n : l.count < 0 && n < l.at - l.count ? -1 : n + l.count)
    if (menu?.sheet === l.sheet && l.axis === 'col' && menu.c >= 0) menu.c = to(menu.c)
    const key = (k: string): string | null => { const p = canvasPos(k), n = p && to(p[l.axis]); return !p || n! < 0 ? null : canvasKey(l.axis === 'row' ? n! : p.row, l.axis === 'col' ? n! : p.col) }
    for (const [id, w] of [...wrote]) if (w.sheet === l.sheet) { wrote.delete(id); const k = key(w.key); if (k) wrote.set(`${w.sheet} ${k}`, { ...w, key: k }) }
    if (hides?.sheet === l.sheet) { const k = key(hides.key), was = hides.key; if (!k) { hides = null; h.strip(null) } else if (k !== was) where(l.sheet, k) }
    if (sorted?.sheet === l.sheet) sorted = { ...sorted, cells: new Map([...sorted.cells].flatMap(([k, x]) => { const n = key(k); return n ? [[n, x] as [string, string]] : [] })) }
  })
  h.onSeats((l) => { // (after a sort these are where their record is)
    const key = (k: string): string | null => { const p = canvasPos(k), r = p ? l.to(p.row, p.col) : -1; return !p || r < 0 ? null : canvasKey(r, p.col) }
    moved.add(l.sheet)
    const went = [...wrote].filter(([, w]) => w.sheet === l.sheet)
    for (const [id] of went) wrote.delete(id)
    for (const [, w] of went) { const k = key(w.key), c = k === null ? undefined : (store.doc.sheets.find((x) => x.id === l.sheet) as CanvasSheet | undefined)?.cells?.[k]; if (k) wrote.set(`${w.sheet} ${k}`, { ...w, key: k, says: typeof c?.f === 'string' && w.says[0] === '=' ? says(c) : w.says }) }
    if (hides?.sheet === l.sheet) { const k = key(hides.key), was = hides.key; if (!k) { hides = null; h.strip(null) } else if (k !== was) where(l.sheet, k) }
    if (sorted?.sheet === l.sheet) sorted = null
    // (what a reader filtered for themselves are records as well)
    const o = mine.get(l.sheet), s = store.doc.sheets.find((x) => x.id === l.sheet)
    if (!o || !s) return
    const to = Object.fromEntries(Object.entries(o).map(([k, v]) => { const e = v as { c?: unknown; hidden?: unknown }; if (!k.startsWith(FILTER_BY) || typeof e?.c !== 'number' || !Array.isArray(e.hidden)) return [k, v]; return [k, { ...e, hidden: carried(e.hidden as Array<[number, number]>, (r) => l.to(r, e.c as number)) }] }))
    mine.set(l.sheet, to); setOwnFilter(s, to)
  })
  h.onLines((l) => { // (rows the author puts in and takes out move those that this reader's filter hides)
    const o = mine.get(l.sheet), s = store.doc.sheets.find((x) => x.id === l.sheet)
    if (!o || !s) return
    const m = shiftReader(l.sheet, l.axis, l.at, l.count, sheetNames(store.doc.sheets)), to = Object.fromEntries(Object.entries(o).flatMap(([k, v]) => { const x = mapProp(l.sheet, k, v, m); return x === undefined ? [] : [[k, x]] }))
    mine.set(l.sheet, to); setOwnFilter(s, to)
  })

  const ui: SheetFilterUi = {
    open, again, opened, sort: (dir) => sortBy(grid.sel.cursor.col, dir),
    toggle() {
      const s = sheet()
      if (!s) return false
      if (ownFilter(s)) { authors(s); return true }
      if (filterOf(s)) return commit(planFilterOff(s))
      const b = normalize(grid.sel.active), one = b.top === b.bottom && b.left === b.right, box = one ? h.region(s, { row: b.top, col: b.left }) : { r0: b.top, c0: b.left, r1: b.bottom, c1: b.right }
      if (box.r1 <= box.r0) { h.say(t('Select the list to filter, with its headers in the first row.')); return false }
      return commit(planFilterOn(s, box))
    },
  }
  grid.onSheetFilter = (c) => { open(c) }
  return ui
}

/** The range as the datasets' menu reads one: its columns, and what their cells show. */
function asTable(store: Store, s: CanvasSheet, f: SheetFilter): GridLike {
  const valueAt = valuesOf(store, s), n = f.r1 - f.r0, cols = Array.from({ length: f.c1 - f.c0 + 1 }, (_, i) => f.c0 + i)
  const values = new Map<string, unknown[]>()
  const column = (c: number): unknown[] => { const id = `c${c}`; let l = values.get(id); if (!l) values.set(id, l = Array.from({ length: n }, (_, i) => valueAt(f.r0 + 1 + i, c))); return l }
  const table = { id: s.id, name: s.name, kind: 'table', rids: [[1, n]], nextRid: n + 1, steps: [], data: {}, columns: cols.map((c) => ({ id: `c${c}`, name: headerOf(s, f, c), get type() { return typeOf(column(c)) }, format: formatOf(s, f, c) })) } as unknown as TableSheet
  return {
    sheet: table, canvas: null, computed: { get: (id: string) => column(Number(id.slice(1))) } as unknown as GridLike['computed'], sorts: [],
    filters: f.by.flatMap((b): ColumnFilter[] => { const pred = toPredicate(b.where); return pred ? [{ col: `c${b.c}`, pred }] : [] }),
    setFilter() {}, addSort() {}, clearView() {},
  }
}
export const headerOf = (s: CanvasSheet, f: FilterBox, c: number): string => { const v = s.cells[canvasKey(f.r0, c)]?.v; return isBlank(v) ? canvasKey(0, c).slice(0, -1) : String(v) }
const formatOf = (s: CanvasSheet, f: FilterBox, c: number): string | undefined => { for (let r = f.r0 + 1; r <= Math.min(f.r1, f.r0 + 50); r++) { const x = s.cells[canvasKey(r, c)]; if (x && !isBlank(x.v ?? x.f)) return x.format } return undefined }
function typeOf(l: unknown[]): ColumnType {
  let numbers = 0, dates = 0, some = 0
  for (const v of l) { if (isBlank(v)) continue; some++; if (typeof v === 'number') numbers++; else if (typeof v === 'string' && readTemporal(v)) dates++; if (some >= 500) break }
  return some && numbers === some ? 'number' : some && dates === some ? 'date' : 'text'
}
