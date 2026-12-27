// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// An Excel workbook that goes on calculating after it is imported, and says where it does
// not agree with Excel.
//
//   1. BEFORE a formula is judged it is spelled the way dash reads it (`respell`): a sheet
//      name with letters outside A–Z is quoted, `Jan:Mar!B9` is the three cells it means,
//      a name that belongs to one sheet gets a name of its own.
//   2. AFTER every sheet is read, `settle` works the workbook out and compares each result
//      with the one Excel stored. An error, or a result of another shape, never takes the
//      place of a number: the cell goes back to Excel's value, with its formula beside it.
//      A result that is merely different stays live, is marked, and is told.
//
// The file is untrusted: everything here is text and numbers, and nothing is evaluated but
// by dash's own engine.

import { colToLetters, mapNames, mapRefs, mapStructured, quoteSheet, sheetQualifiers, type RefUnit } from './a1.ts'
import { parseSpec } from './structured.ts'
import { boundNames } from './xlfn.ts'
import { cellKey, expandNames, documentNames, recalcWorkbook, sameCell, workbookSources } from './cellformula.ts'
import { answersByRow, isErr } from './formula.ts'
import { numberIn, numberText } from './xlrules.ts'
import { t } from './i18n.ts'
import type { CanvasCell, CanvasSheet, CellOverride, DashDoc, DefinedName, TableSheet } from './model.ts'

/** What Excel stored for a cell; null when the file holds no result for it. */
export type Stored = { n: number } | { s: string } | { b: boolean } | { e: string } | null

/** A cell whose formula went live, and what is needed to take that back. */
export interface LiveCell {
  sheet: TableSheet | CanvasSheet
  key: string
  row: number
  col: number
  /** as the workbook wrote it, without the `=` */
  src: string
  had: Stored
  /** Excel's result as a dash value */
  shown: unknown
  /** the block of an array formula, and the cells of it that hold results */
  array?: string
  size?: { rows: number; cols: number }
  covers?: Array<{ key: string; row: number; col: number; had: Stored; cell: CanvasCell }>
  /** it reads a dataset in a way that has no exact address here (its header row, `A:A`) */
  loose?: boolean
  /** it reads a dataset on another sheet, whose rows are not where Excel had them */
  far?: boolean
}

// --- spelling ----------------------------------------------------------------------

/** `src` with `f` applied to everything outside "text" and 'quoted names'. */
function outside(src: string, f: (s: string) => string): string {
  return src.split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/).map((s, i) => (i % 2 ? s : f(s))).join('')
}

export interface Spelling {
  /** the sheets that come in, in Excel's order */
  sheets: readonly string[]
  /** for one sheet (lower-cased): a name as it is written there → as it is called here */
  names?: ReadonlyMap<string, ReadonlyMap<string, string>>
}

/** Functions a list of cells can stand in for a stack of sheets in. */
const STACKS = /\b(?:SUM|AVERAGE|COUNT|COUNTA|MAX|MIN|PRODUCT|STDEV|STDEV\.S|STDEV\.P|STDEVP|VAR|VAR\.S|VAR\.P|VARP)\s*\((?:[^()]*,)?\s*$/i

export function respell(src: string, self: string, sp: Spelling): string {
  let out = src
  // Übersicht!A1 → 'Übersicht'!A1
  if (/[^\x00-\x7f]/.test(out)) out = outside(out, (s) => s.replace(/([\p{L}\p{N}_.]+)!/gu, (m, n: string) => (/[^\x00-\x7f]/.test(n) ? `'${n}'!` : m)))
  // Jan:Mar!B9 → Jan!B9,Feb!B9,Mar!B9
  if (out.includes(':') && out.includes('!')) {
    const at = (n: string): number => sp.sheets.findIndex((x) => x.toLowerCase() === n.toLowerCase())
    out = out.replace(/(?:'((?:[^']|'')+):((?:[^']|'')+)'|([\p{L}\p{N}_.]+):([\p{L}\p{N}_.]+))!(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?)/gu,
      (m, qa: string | undefined, qb: string | undefined, a: string | undefined, b: string | undefined, ref: string, pos: number, all: string) => {
        const un = (x: string): string => x.replace(/''/g, "'"), i = at(qa !== undefined ? un(qa) : a!), j = at(qb !== undefined ? un(qb) : b!)
        const before = all.slice(0, pos)
        if (i < 0 || j < i || (before.match(/"/g)?.length ?? 0) % 2 || !STACKS.test(before) || !/^\s*[,)]/.test(all.slice(pos + m.length))) return m
        return sp.sheets.slice(i, j + 1).map((n) => `${quoteSheet(n)}!${ref}`).join(',')
      })
  }
  const own = sp.names?.get(self.toLowerCase())
  if (own?.size) {
    const bound = /\b(?:LET|LAMBDA)\s*\(/i.test(out) ? boundNames(out) : null // (its own words, not the workbook's)
    out = mapNames(out, (w) => (bound?.has(w.toLowerCase()) ? w : own.get(w.toLowerCase()) ?? w))
  }
  return out
}

/** Why a formula's references cannot be followed, or null. `sheets` and `tables` lower-cased. */
export function unreachable(src: string, sheets: ReadonlySet<string>, tables: ReadonlySet<string>): 'sheet' | 'table' | null {
  let table = false
  const flat = mapStructured(src, (name, _spec, text) => { if (!tables.has(name.toLowerCase())) { table = true; return text } return '0' })
  const bare = flat.replace(/"(?:[^"]|"")*"/g, '""')
  if (table || /\[/.test(bare)) return 'table'
  if (/[\p{L}\p{N}_.]\s*:\s*[\p{L}\p{N}_.]+!/u.test(bare.replace(/'(?:[^']|'')*'/g, 'q'))) return 'sheet' // a stack of sheets
  for (const q of sheetQualifiers(flat)) {
    if (!sheets.has(q.sheet.toLowerCase())) return 'sheet'
    if (!/^\$?(?:[A-Za-z]{1,3}\$?\d+\b|[A-Za-z]{1,3}$|\d+$)/.test(q.after.split(':')[0])) return 'sheet'
  }
  return null
}

/** An Excel table as its file describes it. */
export interface TableAt { sheet: string; box: { top: number; bottom: number; left: number; right: number }; headerRows: number; totalsRows: number; columns: string[] }

/** `Sales[Qty]` as the cells it means, in a formula at `row` of sheet `self`, for a table that comes in cell for cell. */
export function tableCells(src: string, self: string, row: number, tables: ReadonlyMap<string, TableAt>): string {
  if (!src.includes('[')) return src
  return mapStructured(src, (name, raw, text) => {
    const at = tables.get(name.toLowerCase()), spec = at && parseSpec(raw)
    if (!at || !spec) return text
    const col = (n: string | undefined, dflt: number): number => (n === undefined ? dflt : at.columns.findIndex((c) => c.toLowerCase() === n.toLowerCase()))
    const c0 = col(spec.from, 0), c1 = col(spec.to, at.columns.length - 1)
    if (c0 < 0 || c1 < 0) return text
    const { top, bottom, left } = at.box, first = top + at.headerRows, last = bottom - at.totalsRows
    const [r0, r1] = spec.item === 'headers' ? [top, top] : spec.item === 'totals' ? [bottom, bottom] : spec.item === 'all' ? [top, bottom] : spec.item === 'thisrow' ? [row, row] : [first, last]
    if ((spec.item === 'headers' && !at.headerRows) || (spec.item === 'totals' && !at.totalsRows) || r1 < r0) return text
    const pin = spec.item === 'thisrow' ? '' : '$', cell = (r: number, c: number): string => `$${colToLetters(left + c)}${pin}${r + 1}`
    const from = cell(r0, Math.min(c0, c1)), to = cell(r1, Math.max(c0, c1)), on = at.sheet.toLowerCase() === self.toLowerCase() ? '' : `${quoteSheet(at.sheet)}!`
    return `${on}${from}${from === to ? '' : `:${to}`}`
  })
}

/** The structured references taken out, so that what is in their brackets is not read as calls. */
export const withoutTables = (src: string): string => mapStructured(src, () => '0')

/** Which arguments of a function expect ONE value, where it is not all of them (`answersByRow`). */
const ONE_VALUE: Record<string, (i: number) => boolean> = {
  COUNTIF: (i) => i === 1, SUMIF: (i) => i === 1, AVERAGEIF: (i) => i === 1, COUNTIFS: (i) => i % 2 === 1,
  SUMIFS: (i) => i > 0 && i % 2 === 0, AVERAGEIFS: (i) => i > 0 && i % 2 === 0, MINIFS: (i) => i > 0 && i % 2 === 0, MAXIFS: (i) => i > 0 && i % 2 === 0,
  MATCH: (i) => i !== 1, XMATCH: (i) => i !== 1, VLOOKUP: (i) => i !== 1, HLOOKUP: (i) => i !== 1, XLOOKUP: (i) => i === 0, LOOKUP: (i) => i === 0,
  LARGE: (i) => i === 1, SMALL: (i) => i === 1, INDEX: (i) => i > 0, RANK: (i) => i === 0,
}
/**
 * Must Excel be told that this is an ARRAY formula? Written as a plain one, `SUM(A1:A3*B1:B3)`
 * is read with one cell of each range (`@A1:A3`), which is another number. SUMPRODUCT takes
 * its arguments as arrays anyway, though not through an IF. The evaluator knows for certain
 * (`CellResult.array`), but only of what it ran: this also reads the branches it did not.
 * `body` has its names expanded.
 */
export function needsArray(body: string): boolean {
  const R = '\u0001'
  let s = mapRefs(body, (u) => (u.to || u.whole ? R : 'A')).replace(/"(?:[^"]|"")*"/g, '""')
  // a call that answers with a range when it runs: INDEX with a 0 for the row or the
  // column, OFFSET with a height or a width
  for (let from = 0; ;) {
    const m = /\b(INDEX|OFFSET)\s*\(/i.exec(s.slice(from))
    if (!m) break
    const i = from + m.index, a0 = i + m[0].length, args: string[] = ['']
    let j = a0, depth = 1
    for (; depth && j < s.length; j++) { const c = s[j]; if (c === '(') depth++; else if (c === ')') depth--; if (c === ',' && depth === 1) args.push(''); else if (depth) args[args.length - 1] += c }
    const a = args.map((x) => x.trim()), none = (x: string | undefined): boolean => x === '0' || x === ''
    const wide = m[1].toUpperCase() === 'INDEX' ? a[0].includes(R) && (none(a[1]) || (a.length > 2 && none(a[2]))) : [a[3], a[4]].some((x) => x !== undefined && x !== '' && x !== '1') || a[0] === R
    if (wide) { s = `${s.slice(0, i)}${R}${s.slice(j)}`; from = i + 1 } else from = a0
  }
  for (let from = 0; ;) {
    const m = /\bSUMPRODUCT\s*\(/i.exec(s.slice(from))
    if (!m) break
    const i = from + m.index
    let j = i + m[0].length, depth = 1
    while (depth && j < s.length) { if (s[j] === '(') depth++; else if (s[j] === ')') depth--; j++ }
    if (/\b(?:IF|IFS|IFERROR|IFNA|SWITCH|CHOOSE)\s*\(/i.test(s.slice(i, j))) { from = i + m[0].length; continue }
    s = `${s.slice(0, i)} A ${s.slice(j)}`
    from = i
  }
  if (!s.includes(R)) return false
  for (let was = ''; was !== s;) { was = s; s = s.replace(/(^|[^A-Za-z0-9_.])\(\s*\u0001\s*\)/g, `$1${R}`) }
  // inside out: a call of ranges and values is judged and becomes a value
  for (let n = 0; n < 2000; n++) {
    const m = /([A-Za-z_][A-Za-z0-9_.]*)?\s*\(([^()]*)\)/.exec(s)
    if (!m) break
    const fn = (m[1] ?? '').toUpperCase(), inner = m[2], args = inner.split(',')
    const lifts = /\u0001\s*(?:[-+*/^&=<>%])|[-+*/^&=<>]\s*\u0001/.test(inner)
    if (lifts) return true
    if (fn && args.some((a, i) => a.trim() === R && (ONE_VALUE[fn] ? ONE_VALUE[fn](i) : answersByRow(fn) && !/^(?:AND|OR|XOR|IF|IFS|IFERROR|IFNA|CHOOSE|SWITCH|CONCATENATE)$/.test(fn)))) return true
    // what a plain bracket holds may still be a range to what is around it
    s = s.slice(0, m.index) + (!fn && inner.trim() === R ? R : ' A ') + s.slice(m.index + m[0].length)
  }
  return /\u0001\s*[-+*/^&=<>%]|[-+*/^&=<>]\s*\u0001/.test(s)
}

// --- which cells a formula reads -------------------------------------------------------

export interface Reads { sheet: string; r0: number; r1: number; c0: number; c1: number; whole: boolean }
export function readsOf(src: string, self: string): Reads[] {
  const out: Reads[] = []
  mapRefs(src, (u: RefUnit) => {
    const b = u.to ?? u.from
    out.push({
      sheet: (u.sheet ?? self).toLowerCase(), whole: !!u.whole,
      r0: Math.min(u.from.row, b.row), r1: Math.max(u.from.row, b.row), c0: Math.min(u.from.col, b.col), c1: Math.max(u.from.col, b.col),
    })
    return u.text
  })
  return out
}

// --- comparing ----------------------------------------------------------------------------

const EPOCH_1904 = 1462
/** Functions whose answer is a place, or counts a heading: right by accident, if at all, where the headings have no row. */
export const COUNTS_PLACES = /\b(?:INDEX|MATCH|XMATCH|ROWS?|COUNTA|COUNTBLANK|OFFSET|INDIRECT|ADDRESS|CELL|SUBTOTAL|AGGREGATE)\s*\(/i
/** Is dash's result what Excel stored? A blank passed on is 0 in Excel and blank here. */
function agrees(v: unknown, had: NonNullable<Stored>, epoch1904: boolean): boolean {
  if ('e' in had) return isErr(v) && v.code === had.e
  if (isErr(v)) return false
  if ('b' in had) return v === had.b
  if ('s' in had) return String(v ?? '') === had.s
  if (v === null || v === undefined || v === '') return had.n === 0
  const n = numberIn(v)
  if (n === null) return false
  const same = (a: number, b: number): boolean => {
    const d = Math.abs(a - b), size = Math.max(Math.abs(a), Math.abs(b))
    // (the last lines of a loan schedule keep the rounding of all those before: 0.0129 of 240,000)
    return d <= 1e-9 * size || size < 1e-11 || (Math.min(Math.abs(a), Math.abs(b)) === 0 && d <= 1e-9) || (d <= 1e-7 && d <= 1e-5 * size)
  }
  return same(n, had.n) || (typeof v === 'string' && (same(n, had.n + (epoch1904 ? EPOCH_1904 : 0)) || Math.abs(n - had.n) < 1.2e-5)) // (a time is kept to the second)
}

const said = (v: unknown, other?: unknown): string => {
  const text = typeof v === 'string' && typeof other === 'number' // (4, and the text “4”)
  const s = text ? `“${v}”` : isErr(v) ? v.code : v === null || v === undefined || v === '' ? t('empty') : typeof v === 'number' ? numberText(Number(v.toPrecision(9))) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v)
  return s.length > 40 ? `${s.slice(0, 39)}…` : s
}

export interface Settled { code: 'formula-not-live' | 'formula-differs'; sheet: string; message: string }

const VOLATILE = /\b(?:TODAY|NOW)\s*\(/i

/** Work the imported sheets out, hold every result against Excel's, and put right what must be. */
export function settle(
  sheets: Array<TableSheet | CanvasSheet>, names: Record<string, DefinedName>, live: LiveCell[],
  opts: { epoch1904: boolean; saved?: string },
): Settled[] {
  if (!live.length) return []
  // The moment Excel last worked it out: what it stored for a bare NOW() or TODAY(), else when the file was saved.
  const clock = live.find((c) => /^\s*NOW\(\s*\)\s*$/i.test(c.src) && c.had && 'n' in c.had) ?? live.find((c) => /^\s*TODAY\(\s*\)\s*$/i.test(c.src) && c.had && 'n' in c.had)
  const serial = clock ? (clock.had as { n: number }).n + (opts.epoch1904 ? EPOCH_1904 : 0) : NaN
  const read = serial > 20_000 && serial < 200_000 ? new Date(1899, 11, 30 + Math.floor(serial), 0, 0, Math.round((serial % 1) * 86400) + (/NOW/i.test(clock!.src) ? 0 : 43200)) : null
  const saved = read ? read.toISOString() : opts.saved ?? new Date().toISOString()
  const doc = { format: 'bento/dash', version: 1, docId: 'import', title: '', sheets, names, modified: saved } as unknown as DashDoc
  const left = new Set(live), froze: LiveCell[] = [], instead = new Map<LiveCell, unknown>()
  const cellOf = (c: LiveCell): CanvasCell | CellOverride | undefined => c.sheet.cells?.[c.key] as CanvasCell | undefined
  const scope = documentNames(names)
  const reads = new Map<LiveCell, Reads[]>()
  const readsOfCell = (c: LiveCell): Reads[] => {
    const had = reads.get(c)
    if (had) return had
    const f = String((cellOf(c) as { f?: string } | undefined)?.f ?? '').replace(/^=/, '')
    const r = readsOf(expandNames(f, scope).expr, c.sheet.name)
    reads.set(c, r)
    return r
  }
  /** Those that do not read another of them: what the rest come from. */
  const roots = (list: LiveCell[]): LiveCell[] => {
    if (list.length > 3000) return list
    const by = new Map<string, LiveCell[]>()
    for (const c of list) { const k = c.sheet.name.toLowerCase(), l = by.get(k); if (l) l.push(c); else by.set(k, [c]) }
    const inBox = (c: LiveCell, b: Reads): boolean => c.row <= b.r1 && c.row + (c.size?.rows ?? 1) > b.r0 && c.col <= b.c1 && c.col + (c.size?.cols ?? 1) > b.c0
    const top = list.filter((c) => !readsOfCell(c).some((b) => by.get(b.sheet)?.some((x) => x !== c && inBox(x, b))))
    return top.length ? top : list
  }
  const freeze = (c: LiveCell): void => {
    left.delete(c); froze.push(c)
    const cells = c.sheet.cells as Record<string, Record<string, unknown>>, { f, xlsxF: _x, xlsxV: _v, xlsxArray: _a, ...rest } = cells[c.key] ?? {}
    // (a dataset keeps the value in its column already)
    cells[c.key] = { ...rest, ...(c.sheet.kind === 'canvas' ? { ...(c.shown !== undefined ? { v: c.shown } : {}), xlsxV: c.shown ?? null } : {}), xlsxF: `=${c.src}`, ...(c.array ? { xlsxArray: c.array } : {}),
      ...(instead.has(c) ? { ...(!c.covers && typeof f === 'string' ? { hereF: f } : {}), hereV: isErr(instead.get(c)) ? (instead.get(c) as { code: string }).code : instead.get(c) ?? null } : {}) }
    for (const k of c.covers ?? []) cells[k.key] = k.cell as Record<string, unknown>
  }
  let differ: Array<{ c: LiveCell; v: unknown }> = []
  const moves = live.some((c) => VOLATILE.test(c.src)), rolls = live.some((c) => /\bRAND(?:BETWEEN)?\s*\(/i.test(c.src))
  for (let round = 0; ; round++) {
    const all = recalcWorkbook(workbookSources(doc), doc.modified)
    const wrong: LiveCell[] = []
    differ = []
    // The day may have turned between Excel's last calculation and the save. A cell that agrees
    // on the day before or after only moved with the date.
    let near: Array<ReturnType<typeof recalcWorkbook>> | null = null
    // …and what comes of a RAND is another number each time: it is not held against Excel's.
    let rolled: ReturnType<typeof recalcWorkbook> | null = null
    const turned = (c: LiveCell): boolean => {
      if (rolls) {
        rolled ??= recalcWorkbook(workbookSources({ ...doc, rand: 1 } as DashDoc), doc.modified)
        const k = cellKey(c.row, c.col)
        if (/\bRAND(?:BETWEEN)?\s*\(/i.test(c.src) || !sameCell(rolled.get(c.sheet.id)?.values.get(k) ?? null, all.get(c.sheet.id)?.values.get(k) ?? null)) return true
      }
      if (!moves) return false
      near ??= [-1, 1].map((d) => { const day = new Date(Date.parse(saved) + d * 86_400_000).toISOString(); return recalcWorkbook(workbookSources({ ...doc, modified: day } as DashDoc), day) })
      return near.some((a) => agrees(a.get(c.sheet.id)?.values.get(cellKey(c.row, c.col)) ?? null, c.had!, opts.epoch1904))
    }
    for (const c of left) {
      const res = all.get(c.sheet.id), k = cellKey(c.row, c.col), v = res?.values.get(k) ?? null
      const claim = res?.spills.get(k), size = claim ? claim.rows * claim.cols : 1
      if (c.size ? size > 1 || c.size.rows * c.size.cols > 1 ? (claim?.rows ?? 1) !== c.size.rows || (claim?.cols ?? 1) !== c.size.cols : false : size > 1) { wrong.push(c); continue }
      if (c.loose && (!c.had || COUNTS_PLACES.test(c.src))) { wrong.push(c); continue }
      if (!c.had) { if (isErr(v)) wrong.push(c); continue }
      if (isErr(v) && !('e' in c.had)) { wrong.push(c); continue }
      const bad = !agrees(v, c.had, opts.epoch1904) || c.covers?.some((x) => x.had && !agrees(res?.values.get(cellKey(x.row, x.col)) ?? null, x.had, opts.epoch1904))
      if (bad && !turned(c)) { if (c.loose || c.far || c.covers) { wrong.push(c); instead.set(c, v) } else differ.push({ c, v }) }
    }
    if (!wrong.length) break
    for (const c of round < 12 ? roots(wrong) : wrong) freeze(c)
  }

  // An array formula goes back to Excel as one, for as long as nobody edits it.
  for (const c of left) if (c.array) Object.assign(cellOf(c)!, { xlsxF: (cellOf(c) as { f?: string }).f, xlsxArray: c.array })

  const out: Settled[] = []
  const bySheet = <T,>(list: T[], of: (x: T) => LiveCell): Array<[string, T[]]> => {
    const m = new Map<string, T[]>()
    for (const x of list) { const k = of(x).sheet.name, l = m.get(k); if (l) l.push(x); else m.set(k, [x]) }
    return [...m]
  }
  const place = (c: LiveCell): string => (c.sheet.kind === 'canvas' ? c.key : `${c.sheet.columns[c.col]?.name ?? ''} ${c.row + 1}`)
  const list = (l: string[]): string => `${l.slice(0, 5).join('; ')}${l.length > 5 ? '; …' : ''}`
  const lost = froze.filter((c) => !instead.has(c)), moved = froze.filter((c) => instead.has(c))
  for (const [sheet, l] of bySheet(moved, (c) => c)) {
    out.push({ code: 'formula-not-live', sheet, message: t('Cells in “{sheet}” that kept the value Excel calculated, because they read a sheet that is a dataset here and came to something else: {n}. They are marked: {list}.', { n: l.length, sheet, list: list(l.map((c) => t('{cell} (Excel {was}, here {now})', { cell: place(c), was: said(c.shown, instead.get(c)), now: said(instead.get(c), c.shown) }))) }) })
  }
  for (const [sheet, l] of bySheet(lost, (c) => c)) {
    out.push({ code: 'formula-not-live', sheet, message: t('Formulas in “{sheet}” that kept the value Excel calculated, because dash came to an error or to several cells: {n}. They are marked: {list}.', { n: l.length, sheet, list: list(l.map(place)) }) })
  }
  const real = differ, first = new Set(roots(real.map((d) => d.c)))
  for (const { c } of real) Object.assign(cellOf(c)!, { xlsxF: (cellOf(c) as { f?: string }).f, xlsxV: c.shown ?? null })
  for (const [sheet, l] of bySheet(real, (d) => d.c)) {
    const top = l.filter((d) => first.has(d.c)), rest = l.length - top.length
    if (top.length) out.push({ code: 'formula-differs', sheet, message: t('Cells in “{sheet}” that come to something else here than in Excel: {n}. They are marked: {list}.', { n: top.length, sheet, list: list(top.map(({ c, v }) => t('{cell} (Excel {was}, here {now})', { cell: place(c), was: said(c.shown, v), now: said(v, c.shown) }))) }) })
    if (rest) out.push({ code: 'formula-differs', sheet, message: t('Other cells in “{sheet}” that differ because they use those: {n}. They are marked too.', { n: rest, sheet }) })
  }
  return out
}
