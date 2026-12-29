// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CONDITIONAL FORMATS ON THE CELLS OF A SPREADSHEET. The rules and their looks are those of a dataset (condfmt.ts); what is here is where
// they apply and what they are worked out from.
//
// THE FORMAT. One optional field of a spreadsheet for each rule, so that two people who change two rules both have their way:
//
//     'cfRule:<id>'?: { n: 3, ref: 'B2:B40,D2:D40', rule: { kind: 'cellValue', op: '>', value: 100, style: {…} } }
//
// `n` is its place in the order: as in a dataset, the one that comes later wins what both say (Excel counts the other way round, and has
// the same outcome). The range moves with its rows and columns (addresses.ts). A rule with a formula has it in `f`, written for the first
// cell of the range, as in Excel; how it moves is in relform.ts. A dataset's `expr` is another language, and not read here.
//
// ONLY WHAT IS ON THE SCREEN IS WORKED OUT. A rule that compares each cell with all of them (the ten largest, a colour scale) is first made
// into one that does not, from one walk over its range: "at least 940". So a rule over a whole column costs that walk after an edit, and
// the cells that are painted. An older dash paints none of it and keeps the fields.

import { colToLetters, formatSpan, parseRange, parseRef } from './a1.ts'
import { evalCellArray, type RefScope } from './cellformula.ts'
import { ICON_SETS, defaultThresholds, evaluateRules, isIconSet, stopsIfTrue, type CellStyle, type IconSetRule, type Rule } from './condfmt.ts'
import { sqrefBox } from './condfmtxlsx.ts'
import { readTemporal } from './datetime.ts'
import { isErr, type Cell, type Vec } from './formula.ts'
import type { CanvasSheet } from './model.ts'
import { fromRel, toRel, type RelForm } from './relform.ts'
import { serialOf } from './xlrules.ts'
import { serialToIso } from './xlsx.ts'

export const CELL_RULE = 'cfRule:'
/** Rules that would take minutes. Each cell that is drawn asks a formula, and one can be written that never comes to an end: a file with
 *  it would not open, and the rule could not be taken away. One that is only slow is worked out a part at a time (`more`); one that
 *  needs GIVE_UP for a single cell, seen several times, paints nothing until it is changed, and that is said. */
const GIVE_UP = 40
const SLOW = new WeakSet<object>()
export const tooSlow = (rule: object): boolean => SLOW.has(rule)
/** A comparison as a formula: `x` compared with what stands in `a` (and `b`). */
export const COMPARED: Record<string, (x: string, a: string, b: string) => string> = {
  '>': (x, a) => `${x}>${a}`, '>=': (x, a) => `${x}>=${a}`, '<': (x, a) => `${x}<${a}`, '<=': (x, a) => `${x}<=${a}`, '=': (x, a) => `${x}=${a}`, '<>': (x, a) => `${x}<>${a}`,
  between: (x, a, b) => `AND(${x}>=MIN(${a},${b}),${x}<=MAX(${a},${b}))`, 'not between': (x, a, b) => `OR(${x}<MIN(${a},${b}),${x}>MAX(${a},${b}))`,
}
export interface Box { top: number; bottom: number; left: number; right: number }
export interface CellRule { key: string; n: number; ref: string; boxes: Box[]; rule: Rule & { f?: string } }

export const boxesOf = (ref: unknown): Box[] => (typeof ref === 'string' && ref.length < 20_000 ? ref.split(',').slice(0, 1000).flatMap((p) => { const b = sqrefBox(p.trim()); return b ? [b] : [] }) : [])
export const boxText = (b: Box): string => {
  const cell = (row: number, col: number): { row: number; col: number; absRow: false; absCol: false } => ({ row, col, absRow: false, absCol: false })
  return b.top === b.bottom && b.left === b.right ? `${colToLetters(b.left)}${b.top + 1}` : formatSpan(cell(b.top, b.left), cell(b.bottom, b.right), b.top === 0 && b.bottom === 1_048_575 ? 'col' : b.left === 0 && b.right === 16_383 ? 'row' : undefined)
}
export const holds = (b: Box, row: number, col: number): boolean => row >= b.top && row <= b.bottom && col >= b.left && col <= b.right

const READ = new WeakMap<object, { of: unknown[]; rules: CellRule[] }>()
/** The rules of a sheet, the one that wins last. Checked at every reading; what is stored stays as it is. */
export function rulesOf(sheet: Pick<CanvasSheet, 'cells'>): CellRule[] {
  const s = sheet as unknown as Record<string, unknown>, of: unknown[] = []
  for (const k in s) if (k.startsWith(CELL_RULE)) of.push(k, s[k])
  const had = READ.get(sheet)
  if (had && had.of.length === of.length && had.of.every((v, i) => v === of[i])) return had.rules
  const rules: CellRule[] = []
  for (let i = 0; i < of.length && rules.length < 2000; i += 2) {
    const v = of[i + 1] as { n?: unknown; ref?: unknown; rule?: unknown } | null
    if (!v || typeof v !== 'object' || !v.rule || typeof v.rule !== 'object') continue
    const boxes = boxesOf(v.ref)
    if (boxes.length) rules.push({ key: of[i] as string, n: typeof v.n === 'number' && Number.isFinite(v.n) ? v.n : 0, ref: v.ref as string, boxes, rule: v.rule as CellRule['rule'] })
  }
  rules.sort((a, b) => a.n - b.n || (a.key < b.key ? -1 : 1))
  READ.set(sheet, { of, rules })
  return rules
}

/** What the rules see: the value of a cell of this sheet, how far it is filled, and the time. */
export interface Seen { at(row: number, col: number): unknown; rows: number; cols: number; now?: string }

const COMPARES = new Set(['>', '>=', '<', '<=', '=', '<>', 'between'])
/** a day or a time as the number that it is in Excel, and in every formula here */
const plain = (v: unknown): unknown => { const t = typeof v === 'string' ? readTemporal(v) : null; return t ? serialOf(t) : v }
const number = (v: unknown): number | null => { const x = plain(v); if (typeof x === 'number') return Number.isFinite(x) ? x : null; if (typeof x !== 'string' || !x.trim()) return null; const n = Number(x.trim()); return Number.isFinite(n) ? n : null }
const word = (v: unknown): string => (v == null || isErr(v) ? '' : String(v).trim().toLowerCase())

/** of numbers in order */
const percentile = (l: number[], p: number): number => { const h = (l.length - 1) * Math.min(1, Math.max(0, p)), i = Math.floor(h); return l[i] + (h - i) * ((l[i + 1] ?? l[i]) - l[i]) }
/** A rule for one cell: the look that it gives this value, or null. */
type One = (v: unknown, row: number, col: number) => CellStyle | null
/** no time for it now */
const LATER: CellStyle = {}

export class CellStyles {
  private readonly rules: CellRule[]
  private readonly seen: Seen
  private readonly made = new Map<string, One>()
  private readonly drawn = new Map<number, CellStyle | null>()
  /** `budget`: milliseconds for the formulas of one drawing; what is not reached is drawn the next time */
  constructor(rules: CellRule[], seen: Seen, budget = 250) { this.rules = rules; this.seen = seen; this.budget = budget }
  private readonly budget: number
  private readonly took = new Map<CellRule, [ms: number, cells: number]>()
  private spent = 0
  /** a rule was given up: what it has painted so far is to be drawn anew */
  gaveUp = false
  /** there was no time for some cells: draw again, and what is known by now stays */
  more = false
  /** a drawing begins */
  start(): void { this.spent = 0; this.more = false }
  private charge(r: CellRule, ms: number): void {
    this.spent += ms
    const t = this.took.get(r) ?? [0, 0]; t[0] += ms; t[1]++; this.took.set(r, t)
    if (t[1] >= 5 && t[0] > 1000 && t[0] / t[1] > GIVE_UP) { SLOW.add(r.rule); this.gaveUp = true }
  }
  /** How this cell looks by the rules; null when none says anything. */
  at(row: number, col: number): CellStyle | null {
    const k = row * 16_384 + col, had = this.drawn.get(k)
    if (had !== undefined) return had
    let out: CellStyle | null = null, whole = true
    // from the one that wins to the one that loses: each says what no stronger one has said
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const r = this.rules[i]
      if (SLOW.has(r.rule) || !r.boxes.some((b) => holds(b, row, col))) continue
      let one = this.made.get(r.key)
      if (!one) this.made.set(r.key, one = this.make(r))
      const s = one(this.seen.at(row, col), row, col)
      if (s === LATER) { whole = false; this.more = true; continue }
      if (!s) continue
      out = { ...s, ...Object.fromEntries(Object.entries(out ?? {}).filter(([, v]) => v !== undefined)) }
      if (stopsIfTrue(r.rule)) break
    }
    if (whole) this.drawn.set(k, out)
    return out
  }

  /** every cell of the range that is filled, once */
  private *cells(r: CellRule): Generator<unknown> {
    const met = r.boxes.length > 1 ? new Set<number>() : null
    for (const b of r.boxes) for (let row = b.top; row <= Math.min(b.bottom, this.seen.rows - 1); row++) for (let col = b.left; col <= Math.min(b.right, this.seen.cols - 1); col++) {
      if (met) { const k = row * 16_384 + col; if (met.has(k)) continue; met.add(k) }
      yield this.seen.at(row, col)
    }
  }

  private make(r: CellRule): One {
    const rule = r.rule, style = (rule as { style?: CellStyle }).style, look = style && typeof style === 'object' ? style : null
    /** (the engine of the datasets, for one value) */
    const engine = (x: Rule): One => (v) => evaluateRules([x], [number(v) ?? v])[0]
    const numbers = (): number[] => { const l: number[] = []; for (const v of this.cells(r)) { const n = number(v); if (n !== null) l.push(n) } return l }
    const ends = (l: number[]): [number, number] => { let lo = Infinity, hi = -Infinity; for (const n of l) { if (n < lo) lo = n; if (n > hi) hi = n } return [lo, hi] }
    const cut = (l: number[], k: number, bottom: boolean): One => {
      if (!l.length || !(k >= 1)) return () => null
      l.sort((a, b) => (bottom ? a - b : b - a))
      const at = l[Math.min(Math.floor(k), l.length) - 1]
      return (v) => { const n = number(v); return n !== null && (bottom ? n <= at : n >= at) ? look : null }
    }
    switch (rule.kind) {
      case 'cellValue': {
        if (!COMPARES.has(rule.op)) return (v) => evaluateRules([rule], [isErr(v) ? String(v) : v])[0]
        // an empty cell is 0 beside a number, as in Excel
        const to = { ...rule, value: plain(rule.value), to: plain(rule.to) }, asked = number(rule.value) !== null
        // (nor is a number or a day more or less than a text)
        const words = !asked && !['=', '<>'].includes(rule.op)
        // (a text is no number, and so neither more nor less than one: only not equal to it)
        return (v) => { if (isErr(v)) return null; if (!asked) return words && (typeof v !== 'string' || readTemporal(v)) && !readTemporal(rule.value) ? null : evaluateRules([to], [v])[0]; const n = v === null || v === undefined ? 0 : number(v); return n === null ? (rule.op === '<>' ? look : null) : evaluateRules([to], [n])[0] }
      }
      case 'colorScale': {
        const l = numbers(), [lo, hi] = ends(l), three = typeof rule.colors?.[2] === 'string', stops = Array.isArray(rule.stops) ? rule.stops : []
        if (lo > hi) return () => null
        if (stops.some((s) => s?.type === 'percentile')) l.sort((a, b) => a - b)
        const at = (i: number): number | undefined => { const s = stops[i], v = typeof s?.value === 'number' && Number.isFinite(s.value) ? s.value : NaN; return Number.isNaN(v) ? undefined : s!.type === 'percentile' ? percentile(l, v / 100) : lo + ((hi - lo) * v) / 100 }
        const mid = rule.mid ?? at(1), min = rule.min ?? at(0) ?? lo, max = rule.max ?? at(2) ?? hi
        return engine({ ...rule, min, max, ...(three && mid !== undefined ? { mid } : {}) })
      }
      case 'dataBar': { const [lo, hi] = ends(numbers()); return lo > hi ? () => null : engine({ ...rule, min: rule.min ?? Math.min(0, lo), max: rule.max ?? Math.max(0, hi) }) }
      case 'topN': return cut(numbers(), Number(rule.n), rule.bottom === true)
      case 'topPercent': { const l = numbers(), n = Number(rule.n); return n > 0 ? cut(l, Math.max(1, Math.floor((l.length * Math.min(100, n)) / 100)), rule.bottom === true) : () => null }
      case 'average': {
        const l = numbers(), mean = l.reduce((a, b) => a + b, 0) / l.length, near = (n: number): boolean => Math.abs(n - mean) <= 1e-13 * Math.abs(mean), below = rule.below === true, equal = rule.equal === true
        return (v) => { const n = number(v); return n !== null && l.length && (near(n) ? equal : below ? n < mean : n > mean) ? look : null }
      }
      case 'duplicates': case 'unique': {
        const n = new Map<string, number>()
        for (const v of this.cells(r)) { const w = word(v); if (w) n.set(w, (n.get(w) ?? 0) + 1) }
        return (v) => { const w = word(v), k = w ? n.get(w) ?? 0 : 0; return k && (rule.kind === 'unique' ? k === 1 : k > 1) ? look : null }
      }
      case 'iconSet': return this.icons(rule, numbers())
      case 'dateOccurring': return (v) => evaluateRules([rule], [typeof v === 'number' && v >= 1 ? serialToIso(v, false) : v])[0] // (a number that is shown as a day)
      case 'formula': return look && typeof rule.f === 'string' ? this.formula(rule.f, r, look) : () => null
      default: return () => null // (of a later build)
    }
  }

  private icons(rule: IconSetRule, l: number[]): One {
    if (!isIconSet(rule.set) || !l.length) return () => null
    l.sort((a, b) => a - b)
    const n = ICON_SETS[rule.set], lo = l[0], hi = l[l.length - 1], cuts = Array.isArray(rule.thresholds) && rule.thresholds.length === n - 1 ? rule.thresholds : defaultThresholds(rule.set)
    const at = cuts.map((c) => { const v = typeof c?.value === 'number' && Number.isFinite(c.value) ? c.value : 0; return { type: 'num' as const, value: c?.type === 'num' ? v : c?.type === 'percentile' ? percentile(l, v / 100) : lo + ((hi - lo) * v) / 100, ...(c?.gt === true ? { gt: true } : {}) } })
    return (v) => { const x = number(v); return x === null ? null : evaluateRules([{ ...rule, thresholds: at }], [x])[0] }
  }

  private formula(f: string, r: CellRule, look: CellStyle): One {
    const from = { row: r.boxes[0].top, col: r.boxes[0].left }, form: RelForm | null = toRel(f, from)
    if (!form) return () => null
    const said = new Map<string, boolean>(), lists = new Map<string, Vec>(), { seen } = this
    const read = (row: number, col: number): Cell => { const v = seen.at(row, col); return (v === undefined ? null : v) as Cell }
    // (a range that every cell asks about is read once)
    const scope: RefScope = { has: () => false, workbook: false, shared: 32, clip: (x) => { const row = Math.min(Math.max(x.from.row, x.to.row), seen.rows - 1), col = Math.min(Math.max(x.from.col, x.to.col), seen.cols - 1), top = Math.min(x.from.row, x.to.row), left = Math.min(x.from.col, x.to.col); return row < top || col < left ? null : { from: { ...x.from, row: top, col: left }, to: { ...x.to, row, col } } } }
    return (_v, row, col) => {
      const text = fromRel(form, { row, col }), key = /\b(?:ROW|COLUMN)\s*\(\s*\)/i.test(text) ? `${row},${col} ${text}` : text
      let hit = said.get(key)
      if (hit === undefined) {
        if (this.spent > this.budget) return LATER
        let v: Cell = null
        const from = performance.now()
        try {
          v = evalCellArray(text.replace(/^=/, ''), (x) => (x.sheet === undefined ? read(x.row, x.col) : null), {
            now: seen.now, scope, at: { row, col },
            range: (d) => {
              const b = d.box!, w = d.at!, k = `${b.r0},${b.c0},${b.r1},${b.c1}/${w.row},${w.col},${w.rows},${w.cols}`
              let l = lists.get(k)
              if (!l) { l = []; for (let y = b.r0; y <= b.r1; y++) for (let x = b.c0; x <= b.c1; x++) l.push(read(y, x)); Object.assign(l, { __cols: d.width, __at: w }); lists.set(k, l) }
              return l
            },
          }).value
        } catch { /* a formula nobody can read paints nothing */ }
        hit = typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : typeof v === 'string' && v.toLowerCase() === 'true'
        said.set(key, hit)
        this.charge(r, performance.now() - from)
      }
      return hit ? look : null
    }
  }
}

/** Why this formula cannot be one of a rule here; null when it can. */
export const formulaFits = (f: string): boolean => toRel(f, { row: 0, col: 0 }) !== null && !/[[\]]/.test(f) && !farOff(f)
/** …and what in it a rule cannot work out: these two say in words which cells they mean, and a rule reads only those that it names */
export const farOff = (f: string): string | null => /\b(INDIRECT|OFFSET)\s*\(/i.exec(f.replace(/"[^"]*"/g, '""'))?.[1].toUpperCase() ?? null
/** `B2:B40, D2` as somebody types it, or null */
export function rangeText(text: string): string | null {
  const parts = text.replace(/;/g, ',').split(/[,\s]+/).filter(Boolean), boxes = parts.map((p) => (/^\$?[a-z]{1,3}\$?\d+(:|$)|:/i.test(p) && (p.includes(':') ? parseRange(p) || sqrefBox(p) : parseRef(p)) ? sqrefBox(p) : null))
  return parts.length && boxes.every((b) => b !== null && b.right < 16_384 && b.bottom < 1_048_576) ? boxes.map((b) => boxText(b!)).join(',') : null
}

// --- copied, cut and filled --------------------------------------------------

const meet = (a: Box, b: Box): boolean => a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left
export const without = (a: Box, h: Box): Box[] => (!meet(a, h) ? [a] : [
  { ...a, bottom: h.top - 1 }, { ...a, top: h.bottom + 1 },
  { top: Math.max(a.top, h.top), bottom: Math.min(a.bottom, h.bottom), left: a.left, right: h.left - 1 }, { top: Math.max(a.top, h.top), bottom: Math.min(a.bottom, h.bottom), left: h.right + 1, right: a.right },
].filter((b) => b.top <= b.bottom && b.left <= b.right))
/** two that lie side by side, or one in the other, are one */
function tidy(l: Box[]): Box[] {
  const out = [...l]
  for (let again = out.length < 500; again;) {
    again = false
    for (let i = 0; i < out.length && !again; i++) for (let j = 0; j < out.length && !again; j++) if (i !== j) {
      const a = out[i], b = out[j], wide = a.left === b.left && a.right === b.right && b.top <= a.bottom + 1 && b.top >= a.top, tall = a.top === b.top && a.bottom === b.bottom && b.left <= a.right + 1 && b.left >= a.left, inside = b.top >= a.top && b.bottom <= a.bottom && b.left >= a.left && b.right <= a.right
      if (wide || tall || inside) { out[i] = { top: a.top, left: a.left, bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right) }; out.splice(j, 1); again = true }
    }
  }
  return out
}
function boxesFrom(cells: Array<[number, number]>): Box[] {
  const l = [...cells].sort((a, b) => a[0] - b[0] || a[1] - b[1]), out: Box[] = []
  let open = new Map<string, Box>(), row = -2, next = new Map<string, Box>()
  const line = (b: Box): void => { const k = `${b.left}:${b.right}`, up = open.get(k); if (up && up.bottom === b.top - 1) { up.bottom = b.top; next.set(k, up) } else { out.push(b); next.set(k, b) } }
  let run: Box | null = null
  for (const [r, c] of l) {
    if (run && run.top === r && c <= run.right + 1) { run.right = Math.max(run.right, c); continue }
    if (run) line(run)
    if (r !== row) { open = next; next = new Map(); row = r }
    run = { top: r, bottom: r, left: c, right: c }
  }
  if (run) line(run)
  return out
}
/** a cell that is written, and the one that it is a copy of */
export interface Copied { from: [number, number]; to: [number, number] }
type Fields = Record<string, unknown>
/**
 * The rules of the cells that were copied, cut (`gone`: the cells that it leaves) or filled go along, as in Excel, and a cell that is
 * written over loses its own. Nothing where that changes nothing. To another sheet a rule goes as one of its own there; not one whose
 * formula names a cell of the sheet that it came from.
 */
export function rulesAlong(from: Pick<CanvasSheet, 'id' | 'cells'>, to: Pick<CanvasSheet, 'id' | 'cells'>, list: readonly Copied[], gone: ReadonlyArray<[number, number]> = []): Array<{ sheet: string; props: Fields; drop: string[] }> {
  const patches = new Map<string, { sheet: string; props: Fields; drop: string[] }>()
  const put = (sheet: string, key: string, v: unknown): void => { const p = patches.get(sheet) ?? patches.set(sheet, { sheet, props: {}, drop: [] }).get(sheet)!; if (v === null) p.drop.push(key); else p.props[key] = v }
  const has = (r: CellRule, [row, col]: [number, number]): boolean => r.boxes.some((b) => holds(b, row, col)), same = from.id === to.id
  const written = new Set(list.map((c) => c.to[0] * 16_384 + c.to[1])), left = gone.filter(([r, c]) => !same || !written.has(r * 16_384 + c))
  const over = (r: CellRule, boxes: Box[]): unknown => moved(r, (from as unknown as Fields)[r.key] ?? (to as unknown as Fields)[r.key], boxes)
  const change = (sheet: string, r: CellRule, add: Array<[number, number]>, del: Array<[number, number]>): void => {
    if (!add.length && !del.length) return
    let l = r.boxes
    for (const h of boxesFrom(del)) l = l.flatMap((b) => without(b, h))
    l = tidy([...l, ...boxesFrom(add)])
    if (l.length <= 500) put(sheet, r.key, l.length ? over(r, l) : null)
  }
  for (const r of rulesOf(to)) {
    const add: Array<[number, number]> = [], del: Array<[number, number]> = same ? left.filter((c) => has(r, c)) : []
    for (const c of list) { const want = same && has(r, c.from), is = has(r, c.to); if (want && !is) add.push(c.to); else if (is && !want) del.push(c.to) }
    change(to.id, r, add, del)
  }
  if (!same) {
    let n = Math.max(0, ...rulesOf(to).map((r) => r.n))
    for (const r of rulesOf(from)) {
      const add = list.filter((c) => has(r, c.from)).map((c) => c.to), form = typeof r.rule.f === 'string' ? toRel(r.rule.f, { row: 0, col: 0 }) : null
      if (add.length && !form?.u.some((u) => [...u.r, ...u.c].some((e) => 'a' in e))) { const l = tidy(boxesFrom(add)); if (l.length <= 500) put(to.id, `${CELL_RULE}${crypto.randomUUID().slice(0, 8)}`, { ...(over(r, l) as object), n: ++n }) }
      change(from.id, r, [], left.filter((c) => has(r, c)))
    }
  }
  return [...patches.values()]
}
/** The rules less these cells, for whoever takes them away there. */
export function rulesOff(sheet: Pick<CanvasSheet, 'id' | 'cells'>, off: readonly Box[]): { props: Fields; drop: string[] } {
  const props: Fields = {}, drop: string[] = []
  for (const r of rulesOf(sheet)) {
    if (!r.boxes.some((b) => off.some((o) => meet(b, o)))) continue
    const l = off.reduce<Box[]>((k, o) => k.flatMap((b) => without(b, o)), r.boxes)
    if (l.length) props[r.key] = moved(r, (sheet as unknown as Fields)[r.key], l); else drop.push(r.key)
  }
  return { props, drop }
}
/** a rule over other cells: its formula is written for the first of them */
export function moved(r: CellRule, stored: unknown, boxes: Box[]): unknown {
  const f = typeof r.rule.f === 'string' ? toRel(r.rule.f, { row: r.boxes[0].top, col: r.boxes[0].left }) : null
  return { ...(stored as object), ref: boxes.map(boxText).join(','), rule: f ? { ...r.rule, f: fromRel(f, { row: boxes[0].top, col: boxes[0].left }) } : r.rule }
}
/** Which cells a change of these two values of one rule is about: where it was and is, when it says something else; else where it came or went. */
export function rulesDiffer(was: unknown, now: unknown): Box[] {
  const one = (v: unknown): CellRule | undefined => rulesOf({ cells: {}, [`${CELL_RULE}x`]: v } as never)[0], a = one(was), b = one(now)
  if (!a || !b) return (a ?? b)?.boxes ?? []
  const said = (r: CellRule): string => JSON.stringify([r.n, typeof r.rule.f === 'string' ? { ...r.rule, f: toRel(r.rule.f, { row: r.boxes[0].top, col: r.boxes[0].left }) } : r.rule])
  const less = (x: Box[], y: Box[]): Box[] => y.reduce((k, o) => k.flatMap((q) => without(q, o)), x)
  return said(a) !== said(b) ? [...a.boxes, ...b.boxes] : [...less(a.boxes, b.boxes), ...less(b.boxes, a.boxes)]
}
/** A list grows by `n` rows below `box`, its rows so far: a rule that is about a column of it from the first to the last is about those too. */
export function rulesDown(sheet: Pick<CanvasSheet, 'id' | 'cells'>, box: Box, n: number): Fields {
  const props: Fields = {}
  for (const r of rulesOf(sheet)) {
    const has = (row: number, col: number): boolean => r.boxes.some((b) => holds(b, row, col)), add: Array<[number, number]> = []
    for (let c = box.left; c <= box.right; c++) if (has(box.top, c) && has(box.bottom, c)) for (let k = 1; k <= n && add.length < 20_000; k++) if (!has(box.bottom + k, c)) add.push([box.bottom + k, c])
    if (add.length) { const l = tidy([...r.boxes, ...boxesFrom(add)]); if (l.length <= 500) props[r.key] = moved(r, (sheet as unknown as Fields)[r.key], l) }
  }
  return props
}
