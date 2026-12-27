// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Conditional formatting — rules in, styles out.
//
// PURE FUNCTIONS, NO DOM. A rule evaluates to a style and the grid applies it.
// That split is what makes the feature testable in node, and it is also what
// makes it cheap: the grid is windowed (grid.ts), so it asks for the styles of
// the ~40 rows it is about to paint, not of 100,000 it is not.
//
// RULES COMPOSE, THEY DO NOT SHADOW. Excel's rule list is first-match-wins with
// a "Stop If True" checkbox, and the result is the single most common complaint
// about the feature: a colour scale and a "highlight negatives in red" rule are
// both correct, both wanted, and one of them silently does nothing. Here the
// LAST rule to set a PROPERTY wins that property, so a scale under a cell-value
// rule keeps its background and takes the later rule's text colour. Composing
// wrongly is visible; discarding silently is not.
//
// COLOURS BLEND IN LINEAR LIGHT, not by averaging the encoded bytes. sRGB is
// gamma-encoded (~2.2), so the byte 128 is NOT half the light of 255 — it is
// about 21.6% of it. Averaging bytes therefore loses about half the luminance
// at the midpoint, which is why so many three-colour heatmaps have a dark muddy
// band through the middle. The working, for red→green at t = 0.5:
//
//   naive   (255+0)/2 = 128         → #808000, a dark olive-brown
//   linear  lin(255)=1, lin(0)=0
//           mid = 0.5 in LIGHT
//           enc(0.5) = 1.055·0.5^(1/2.4) − 0.055 = 0.7354 → 188
//                                   → #bcbc00, the yellow a person expects
//
// Alpha is NOT gamma-encoded — it is a coverage fraction — so it interpolates
// linearly while the colour channels do not. Getting that backwards makes
// translucent scales wrong in the opposite direction.
//
// DATA BARS SHARE ONE ZERO AXIS. This is the part naive implementations get
// wrong: they map each value onto (v − min)/(max − min) from the LEFT EDGE, so
// the most negative row gets a bar of length zero (invisible — the row that
// most needs to be seen) and −50 beside +100 draws two-thirds as long as it
// should. Zero belongs at |min|/(|min| + max) of the width, with one scale for
// both sides and negatives running left from it. `axis` rides on every entry
// because the renderer cannot recompute it from a single row.
//
// NO SPREAD MEANS NO RANKING. When every value is identical the fraction is
// 0/0. Every cell is simultaneously the minimum and the maximum, so the only
// non-arbitrary answer is the middle of the ramp — it claims neither "lowest"
// nor "highest". What it must never be is NaN, which reaches CSS as
// `#NaNNaNNaN` and paints nothing, on the day the data happened to be flat.
//
// A CELL WITH NO NUMBER GETS NO COLOUR. Text in a numeric column has no
// position on a scale; giving it the min colour reads as "this is the lowest
// value", which is a claim about data that is not there.
//
// Never `Math.min(...values)`: the spread is one argument per row and blows the
// stack somewhere past ~125k of them, which is inside the row target the format
// was sized for. Every reduction here is a loop.

import { columnWords } from './colnames.ts'
import { evaluate, isErr, type Cell, type EvalCtx, type Vec } from './formula.ts'
import { safeColor } from './color.ts'
import { localWallClock, readTemporal, writeTemporal } from './datetime.ts'

// --- styles ------------------------------------------------------------------

/**
 * What a rule can say about one cell. Every property is optional because
 * composition merges by PROPERTY: an absent one means "this rule has no opinion
 * here", which is not the same as "clear it".
 */
export interface CellStyle {
  color?: string
  bg?: string
  bold?: boolean
  italic?: boolean
  bar?: BarStyle
  /** an icon-set rule's verdict for this cell (iconSet) */
  icon?: IconStyle
}

/**
 * Which icon of which BUILT-IN set. `set` is always a key of ICON_SETS by the
 * time it is here — the renderer looks it up again anyway, because a style is
 * reachable from a file and a name that is not ours must draw nothing.
 */
export interface IconStyle {
  set: IconSetName
  /** 0 = the icon for the lowest values (Excel's own ordering) */
  i: number
  /** Excel's "Show Icon Only": the value is not drawn */
  only?: boolean
}

export interface BarStyle {
  /** 0–100, as a fraction of the WHOLE cell width, measured FROM `axis`. */
  pct: number
  color: string
  /** draw leftwards from the axis */
  negative?: boolean
  /**
   * Where zero sits, 0–100 from the left edge. Carried per cell rather than
   * returned once because the grid paints one row at a time and a bar drawn
   * without its axis is drawn in the wrong place.
   */
  axis?: number
}

// --- rules -------------------------------------------------------------------

export type CompareOp =
  | '>' | '>=' | '<' | '<=' | '=' | '<>'
  | 'between' | 'contains' | 'startsWith' | 'endsWith' | 'blank' | 'notBlank'

export interface CellValueRule {
  kind: 'cellValue'
  op: CompareOp
  value?: unknown
  /** the upper bound of `between`; ignored by every other op */
  to?: unknown
  style: CellStyle
}

/** `colors` is [low, high] or [low, mid, high]. */
export type ScaleColors = [string, string, string?]

export interface ColorScaleRule {
  kind: 'colorScale'
  /** Absent means "from the data". Present pins the domain, so two columns can
   *  be coloured on the SAME scale and compared — which is the whole reason a
   *  fixed domain exists. */
  min?: number
  mid?: number
  max?: number
  colors: ScaleColors
  /** On a spreadsheet (cellrules.ts): where the ends or the middle are that no number says, as Excel has them: a percentile, or a percent
   *  of the way from the smallest to the largest. */
  stops?: Array<{ type: 'percent' | 'percentile'; value: number } | null>
}

export interface DataBarRule {
  kind: 'dataBar'
  color: string
  /** Absent = negatives use `color`. A different colour is the honest default
   *  for a signed column, but it is the author's call, not ours. */
  negativeColor?: string
  min?: number
  max?: number
}

export interface TopNRule {
  kind: 'topN'
  n: number
  bottom?: boolean
  style: CellStyle
}

export interface DuplicatesRule { kind: 'duplicates'; style: CellStyle }

/**
 * An arbitrary expression, evaluated by the formula engine with the column
 * bound to `value` — `value > AVERAGE(value)` is one vectorised pass, not one
 * parse per row.
 */
export interface FormulaRule { kind: 'formula'; expr: string; style: CellStyle }

/**
 * Top or bottom N PERCENT — its own kind, not a flag on `topN`, so an older
 * build (which paints nothing for a kind it does not know) cannot read "top
 * 10%" as "top 10 rows" and highlight the wrong cells.
 */
export interface TopPercentRule {
  kind: 'topPercent'
  /** 1–100 */
  n: number
  bottom?: boolean
  style: CellStyle
}

/** Above or below the column's mean — Excel's `aboveAverage`. */
export interface AverageRule {
  kind: 'average'
  below?: boolean
  /** "or equal to" — Excel's `equalAverage` */
  equal?: boolean
  style: CellStyle
}

/** Values that appear exactly once — Excel's `uniqueValues`. */
export interface UniqueRule { kind: 'unique'; style: CellStyle }

/** Excel's ten "A Date Occurring" periods, its own spellings. */
export const DATE_PERIODS = [
  'yesterday', 'today', 'tomorrow', 'last7Days',
  'lastWeek', 'thisWeek', 'nextWeek', 'lastMonth', 'thisMonth', 'nextMonth',
] as const
export type DatePeriod = (typeof DATE_PERIODS)[number]

export interface DateRule { kind: 'dateOccurring'; period: DatePeriod; style: CellStyle }

/** The built-in icon sets this build draws, with how many icons each has. */
export const ICON_SETS = {
  '3Arrows': 3,
  '3TrafficLights1': 3,
  '3Symbols': 3,
  '4Rating': 4,
  '5Quarters': 5,
  '5Rating': 5,
} as const
export type IconSetName = keyof typeof ICON_SETS

export const isIconSet = (s: unknown): s is IconSetName =>
  typeof s === 'string' && Object.prototype.hasOwnProperty.call(ICON_SETS, s)

/**
 * One cut-off between two icons. `percent` is a share of the min…max SPAN,
 * `percentile` a share of the RANKED values (PERCENTILE.INC), `num` a literal.
 * `gt` is Excel's `gte="0"`: the icon starts strictly ABOVE the value.
 */
export interface IconThreshold {
  type: 'percent' | 'percentile' | 'num'
  value: number
  gt?: boolean
}

export interface IconSetRule {
  kind: 'iconSet'
  set: IconSetName
  /** n − 1 cut-offs, lowest first. Absent = Excel's defaults (33/67 …). */
  thresholds?: IconThreshold[]
  reverse?: boolean
  /** Excel's "Show Icon Only" */
  iconOnly?: boolean
}

export type Rule =
  | CellValueRule | ColorScaleRule | DataBarRule
  | TopNRule | DuplicatesRule | FormulaRule
  | TopPercentRule | AverageRule | UniqueRule | DateRule | IconSetRule

/**
 * Excel's "Stop If True", as an OPTIONAL flag any rule may carry. Absent is
 * the composing behaviour the header argues for. Present and matching, the
 * rule takes the cell outright: no EARLIER rule in the list (lower precedence,
 * since the last rule wins) paints it. An older build ignores the flag and
 * composes — the colours differ, nothing is lost.
 */
export const stopsIfTrue = (r: unknown): boolean =>
  !!r && typeof r === 'object' && (r as { stopIfTrue?: unknown }).stopIfTrue === true

// --- numbers -----------------------------------------------------------------

/**
 * The numeric position of a cell, or null if it has none.
 *
 * Deliberately STRICTER than formula.ts's `num`, which strips `%`, `,` and
 * currency glyphs so that arithmetic over a scruffy import still works. Ranking
 * is a different job: `num` puts "50%" at 50, which on a scale beside 0.5 is a
 * category error — the two would sit at opposite ends of a colour ramp while
 * meaning the same thing. So only a real number, or text that is unambiguously
 * one, gets a position. Booleans do not: a tick column has no magnitude.
 */
function numOf(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const t = v.trim()
    if (t === '') return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }
  return null
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)

/** min/max in one loop. Spreading into Math.min overflows the stack at 100k. */
function extent(values: unknown[]): { lo: number; hi: number; any: boolean } {
  let lo = Infinity
  let hi = -Infinity
  let any = false
  for (const v of values) {
    const n = numOf(v)
    if (n === null) continue
    any = true
    if (n < lo) lo = n
    if (n > hi) hi = n
  }
  return { lo, hi, any }
}

// --- colour ------------------------------------------------------------------

interface RGBA { r: number; g: number; b: number; a: number }

/**
 * Hex (3/4/6/8) and rgb()/rgba() with numeric channels. Named colours and
 * `var(--accent)` return null ON PURPOSE: resolving them needs a DOM, this file
 * has none, and inventing black would be a wrong colour rather than a missing
 * one. `mixColors` degrades to the nearest stop instead — still a colour the
 * author actually chose.
 */
function parseColor(s: string): RGBA | null {
  const t = s.trim()
  const hex = /^#([0-9a-f]+)$/i.exec(t)
  if (hex) {
    const h = hex[1]
    if (h.length === 3 || h.length === 4) {
      const ch = [...h].map((c) => parseInt(c + c, 16))
      return { r: ch[0], g: ch[1], b: ch[2], a: h.length === 4 ? ch[3] / 255 : 1 }
    }
    if (h.length === 6 || h.length === 8) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      }
    }
    return null
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(t)
  if (!fn) return null
  const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  if (parts.length < 3 || !parts.slice(0, 3).every((x) => Number.isFinite(x))) return null
  const a = parts.length > 3 && Number.isFinite(parts[3]) ? parts[3] : 1
  return { r: parts[0], g: parts[1], b: parts[2], a }
}

const hex2 = (x: number): string =>
  Math.round(clamp(x, 0, 255)).toString(16).padStart(2, '0')

/** `#rrggbb` while opaque — shortest, and what a colour input round-trips. */
function formatColor(c: RGBA): string {
  if (c.a >= 1) return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`
  const a = Math.round(clamp(c.a, 0, 1) * 1000) / 1000
  return `rgba(${Math.round(clamp(c.r, 0, 255))}, ${Math.round(clamp(c.g, 0, 255))}, ${Math.round(clamp(c.b, 0, 255))}, ${a})`
}

// The sRGB transfer function, both directions. The 0.04045/0.0031308 elbow is
// the linear segment near black — dropping it (a plain 2.2 power) is close but
// visibly wrong in the darkest few percent, which is exactly where a "low"
// colour usually lives.
const toLinear = (c: number): number => {
  const x = clamp(c, 0, 255) / 255
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
}
const toSrgb = (x: number): number => {
  const c = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055
  return Math.round(clamp(c, 0, 1) * 255)
}

/**
 * Blend two colours in linear light. `t` outside [0,1] clamps, and t exactly at
 * an endpoint returns that endpoint EXACTLY — a stop must never drift by a
 * rounding unit as it passes through the encode/decode round trip, or the
 * author's chosen midpoint colour is not the colour anybody sees at the middle.
 */
export function mixColors(a: string, b: string, t: number): string {
  const ca = parseColor(a)
  const cb = parseColor(b)
  // Unparseable: snap, do not invent. See parseColor. A stop we cannot parse
  // is passed through only if it is still a colour (a name, `var(--x)`); one
  // that is not a colour at all comes back as no colour, never as itself.
  if (!ca || !cb) return safeColor(t < 0.5 ? a : b) ?? ''
  if (t <= 0) return formatColor(ca)
  if (t >= 1) return formatColor(cb)
  const ch = (x: number, y: number): number => toSrgb(toLinear(x) + (toLinear(y) - toLinear(x)) * t)
  return formatColor({
    r: ch(ca.r, cb.r),
    g: ch(ca.g, cb.g),
    b: ch(ca.b, cb.b),
    // coverage, not light: linear in the encoded value
    a: ca.a + (cb.a - ca.a) * t,
  })
}

export interface ScaleOpts { min?: number; mid?: number; max?: number }

/**
 * One colour per value. Non-numeric cells get `''` — no colour, not the low
 * colour.
 *
 * Two stops ramp low→high. Three ramp low→mid→high with `mid` at the VALUE the
 * author names (default: halfway between the bounds), so a diverging scale can
 * be pinned to zero on a column that runs −20…+300 and the neutral colour lands
 * on zero rather than on 140.
 */
export function colorScale(values: unknown[], colors: ScaleColors, opts: ScaleOpts = {}): string[] {
  // A rule is DOCUMENT data, so `colors` is whatever the file said it was.
  // Two stops are the minimum a ramp can have; below that there is nothing to
  // interpolate and no colour is the honest answer. Nothing here may throw —
  // this runs inside the grid's paint path, and an exception there blanks the
  // whole grid over one bad rule.
  const list: unknown[] = Array.isArray(colors) ? colors : []
  if (typeof list[0] !== 'string' || typeof list[1] !== 'string') return values.map(() => '')

  const { lo: dataLo, hi: dataHi } = extent(values)
  const lo = opts.min ?? dataLo
  const hi = opts.max ?? dataHi
  const three = typeof list[2] === 'string'
  const c0 = list[0]
  const c1 = list[1]
  const c2 = three ? (list[2] as string) : list[1]

  // With no numeric values at all lo/hi are ±Infinity, so the span is negative
  // and this falls into the degenerate branch below — where every cell is
  // non-numeric and therefore uncoloured anyway. No special case needed, and no
  // NaN can escape.
  const span = hi - lo
  if (!(span > 0)) {
    // No spread, so no ranking (header). Middle of the ramp, and for a
    // three-stop scale that is exactly the author's mid colour.
    const flat = three ? mixColors(c1, c1, 0) : mixColors(c0, c2, 0.5)
    return values.map((v) => (numOf(v) === null ? '' : flat))
  }

  const mid = opts.mid ?? (lo + hi) / 2
  return values.map((v) => {
    const n = numOf(v)
    if (n === null) return ''
    const x = clamp(n, lo, hi)
    if (!three) return mixColors(c0, c2, (x - lo) / span)
    if (x <= mid) {
      const sub = mid - lo
      // mid pinned AT the low bound: everything at or below it is the mid colour
      return mixColors(c0, c1, sub > 0 ? clamp((x - lo) / sub, 0, 1) : 1)
    }
    const sub = hi - mid
    return mixColors(c1, c2, sub > 0 ? clamp((x - mid) / sub, 0, 1) : 0)
  })
}

// --- data bars ---------------------------------------------------------------

export interface BarOpts { min?: number; max?: number }

export interface BarWidth {
  /** 0–100 of the whole cell width, measured from `axis`. */
  pct: number
  negative: boolean
  /** 0–100 from the left edge: where zero is. Identical for every row. */
  axis: number
}

/**
 * Bar geometry for a column, sharing ONE zero axis and ONE scale.
 *
 * The domain includes zero by default (`min(0, …)`, `max(0, …)`) — Excel's
 * automatic rule, and the right one twice over: a column of 10…20 draws bars in
 * proportion to their VALUES rather than making 10 invisible because it happens
 * to be the smallest, and an all-equal column gets full bars instead of 0/0.
 */
export function dataBarWidths(values: unknown[], opts: BarOpts = {}): BarWidth[] {
  const { lo: dataLo, hi: dataHi, any } = extent(values)
  const lo = opts.min ?? (any ? Math.min(0, dataLo) : 0)
  const hi = opts.max ?? (any ? Math.max(0, dataHi) : 0)
  const span = hi - lo
  if (!(span > 0)) return values.map(() => ({ pct: 0, negative: false, axis: 0 }))

  // Zero's share of the width. All-positive data puts it at the left edge (0),
  // all-negative at the right (100), and a signed column somewhere between —
  // which is the only way a −50 and a +100 can be read against each other.
  const axis = clamp((-lo / span) * 100, 0, 100)
  return values.map((v) => {
    const n = numOf(v)
    if (n === null) return { pct: 0, negative: false, axis }
    const x = clamp(n, lo, hi)
    return { pct: clamp((Math.abs(x) / span) * 100, 0, 100), negative: x < 0, axis }
  })
}

// --- painting ----------------------------------------------------------------

const pctOf = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) ? clamp(n, 0, 100) : 0

/**
 * The inline CSS a conditional format puts on a grid cell, `;`-prefixed to fit
 * the grid's `st +=` paint loop (cellfmt.ts `appearanceCss` is the same shape).
 *
 * The colours here came out of a RULE, and a rule is document data: a stop,
 * a style's `bg`, a `color` the file said. They go into a `style="…"` attribute
 * built as a string, so each one passes color.ts `safeColor` or is not drawn.
 */
export function condCellCss(cf: CellStyle | null | undefined): string {
  if (!cf) return ''
  let st = ''
  const bg = safeColor(cf.bg)
  if (bg) st += `;background:${bg}`
  const fg = safeColor(cf.color)
  if (fg) st += `;color:${fg}`
  if (cf.bold) st += ';font-weight:600'
  if (cf.italic) st += ';font-style:italic'
  // room for the icon on the cell's left, where Excel draws it
  if (cf.icon && isIconSet(cf.icon.set)) st += ';padding-left:22px'
  return st
}

/**
 * The icon's SLOT, or '' — an empty span naming a BUILT-IN set and an index,
 * both re-validated here (a style is reachable from a file). The SVG itself is
 * built by cficons.ts with createElementNS after the row is in the DOM, so no
 * markup string ever carries a drawing, and nothing from the document reaches
 * one.
 */
export function cfIconSlot(cf: CellStyle | null | undefined): string {
  const ic = cf?.icon
  if (!ic || typeof ic !== 'object' || !isIconSet(ic.set)) return ''
  const i = Number(ic.i)
  if (!Number.isInteger(i) || i < 0 || i >= ICON_SETS[ic.set]) return ''
  return `<span class="dg-cfi" data-cfi="${ic.set}/${i}"></span>`
}

/** Excel's "Show Icon Only": the value's text is not drawn. */
export const cfIconOnly = (cf: CellStyle | null | undefined): boolean =>
  !!cf?.icon && cf.icon.only === true && cfIconSlot(cf) !== ''

/**
 * A data bar's markup, or '' for a cell without one. Negatives run LEFT of the
 * shared axis. The bar's colour is the rule's — document data — so it passes
 * `safeColor`; a bar whose colour is not a colour draws in the stylesheet's
 * default rather than in whatever the file wrote.
 */
export function dataBarHtml(cf: CellStyle | null | undefined): string {
  const bar = cf?.bar
  if (!bar || typeof bar !== 'object') return ''
  const pct = pctOf(bar.pct)
  const axis = pctOf((bar as { axis?: number }).axis)
  const left = bar.negative ? Math.max(0, axis) - pct : axis
  const col = safeColor(bar.color)
  return `<span class="dg-bar" style="left:${left}%;width:${pct}%${col ? `;background:${col}` : ''}"></span>`
}

// --- predicates --------------------------------------------------------------

const isBlank = (v: unknown): boolean =>
  v == null || (typeof v === 'string' && v.trim() === '')

const text = (v: unknown): string => (v == null ? '' : String(v).trim().toLowerCase())

/**
 * Numeric when BOTH sides are numeric, otherwise a case-insensitive text
 * compare — Excel's rule, and the one people expect when a rule written for a
 * number column meets a column that turned out to be text.
 */
function compare(op: CompareOp, a: unknown, b: unknown): boolean {
  const x = numOf(a)
  const y = numOf(b)
  if (x !== null && y !== null) {
    switch (op) {
      case '>': return x > y
      case '>=': return x >= y
      case '<': return x < y
      case '<=': return x <= y
      case '=': return x === y
      case '<>': return x !== y
      default: return false
    }
  }
  const s = text(a)
  const t = text(b)
  switch (op) {
    case '>': return s > t
    case '>=': return s >= t
    case '<': return s < t
    case '<=': return s <= t
    case '=': return s === t
    case '<>': return s !== t
    default: return false
  }
}

function matchCellValue(rule: CellValueRule, v: unknown): boolean {
  switch (rule.op) {
    case 'blank': return isBlank(v)
    case 'notBlank': return !isBlank(v)
    case 'contains':
    case 'startsWith':
    case 'endsWith': {
      const needle = text(rule.value)
      // An empty needle matches every cell — a rule that says nothing while
      // looking like it says something. Refuse it.
      if (needle === '') return false
      const s = text(v)
      return rule.op === 'contains' ? s.includes(needle)
        : rule.op === 'startsWith' ? s.startsWith(needle)
          : s.endsWith(needle)
    }
    case 'between': {
      const n = numOf(v)
      const a = numOf(rule.value)
      const b = numOf(rule.to)
      if (n === null || a === null || b === null) return false
      // bounds sort themselves: "between 100 and 10" is a typo, not an empty set
      return n >= Math.min(a, b) && n <= Math.max(a, b)
    }
    default: return compare(rule.op, v, rule.value)
  }
}

/**
 * The n largest (or smallest) values, TIES INCLUDED.
 *
 * Excluding a tie means the rule picks arbitrarily between two identical
 * numbers, and the grid then shows one of two visibly equal cells highlighted —
 * which reads as a difference in the data that does not exist. So "top 1" of
 * 10, 10, 9 is both tens.
 */
function topNMask(values: unknown[], n: number, bottom: boolean): boolean[] {
  const none = values.map(() => false)
  if (!(n > 0)) return none
  const nums: number[] = []
  for (const v of values) {
    const x = numOf(v)
    if (x !== null) nums.push(x)
  }
  if (!nums.length) return none
  nums.sort((a, b) => (bottom ? a - b : b - a))
  const cut = nums[Math.min(n, nums.length) - 1]
  return values.map((v) => {
    const x = numOf(v)
    return x !== null && (bottom ? x <= cut : x >= cut)
  })
}

/**
 * Values appearing more than once.
 *
 * Compared as trimmed, case-insensitive text, so what LOOKS the same counts as
 * the same — the rule exists to catch what the eye should have caught, and a
 * reader who sees "ACME" twice does not care that one of them is a number or
 * has a trailing space. Blanks are never duplicates: absence repeated is still
 * absence, and flagging it lights up every empty cell in a sparse column.
 */
function duplicatesMask(values: unknown[]): boolean[] {
  const seen = new Map<string, number>()
  const keys = values.map((v) => (isBlank(v) ? null : text(v)))
  for (const k of keys) if (k !== null) seen.set(k, (seen.get(k) ?? 0) + 1)
  return keys.map((k) => k !== null && (seen.get(k) ?? 0) > 1)
}

/**
 * Top or bottom N PERCENT, Excel's way: the cut is the k-th value where
 * k = INT(count × n / 100), never less than one — so the top 10% of 15 values
 * is the top ONE (INT(1.5)), not two, and of five values still one. Ties at the
 * cut are in, as for `topN`.
 */
function topPercentMask(values: unknown[], pct: number, bottom: boolean): boolean[] {
  if (!(pct > 0)) return values.map(() => false)
  let count = 0
  for (const v of values) if (numOf(v) !== null) count++
  const k = Math.max(1, Math.floor((count * Math.min(100, pct)) / 100))
  return topNMask(values, k, bottom)
}

/**
 * Above / below the arithmetic mean of the column's NUMBERS. Text and blanks
 * are neither counted in the mean nor ever matched — Excel's AVERAGE.
 */
function averageMask(values: unknown[], below: boolean, equal: boolean): boolean[] {
  let sum = 0
  let n = 0
  for (const v of values) {
    const x = numOf(v)
    if (x !== null) { sum += x; n++ }
  }
  if (!n) return values.map(() => false)
  const mean = sum / n
  return values.map((v) => {
    const x = numOf(v)
    if (x === null) return false
    return below ? (equal ? x <= mean : x < mean) : (equal ? x >= mean : x > mean)
  })
}

/** Exactly once — the complement of `duplicatesMask` over non-blank cells. */
function uniqueMask(values: unknown[]): boolean[] {
  const dup = duplicatesMask(values)
  return values.map((v, i) => !isBlank(v) && !dup[i])
}

/** Today's day number (days since 1970-01-01), in the READER's own zone. */
export function todayDay(now: number = Date.now()): number {
  const w = localWallClock(now)
  return w ? Math.floor(w.days) : Math.floor(now / 86_400_000)
}

/**
 * Excel's "A Date Occurring". Weeks run Sunday to Saturday (WEEKDAY(…,1),
 * which is what Excel writes into the rule's own formula); "last 7 days" is
 * today and the six before it. A datetime counts by its DAY (Excel's
 * FLOOR(A1,1)). Only a date is ever matched: text that is not one, a time of
 * day and a bare number never are.
 */
export function dateOccurs(period: string, v: unknown, today: number): boolean {
  const tv = readTemporal(v)
  if (!tv || tv.kind === 'time') return false
  const d = Math.floor(tv.days)
  // 1970-01-01 was a Thursday: Sunday = 0
  const dow = (((today + 4) % 7) + 7) % 7
  const sun = today - dow
  const ym = (day: number): number => {
    const t = writeTemporal({ kind: 'date', days: day })
    return Number(t.slice(0, 4)) * 12 + Number(t.slice(5, 7)) - 1
  }
  switch (period) {
    case 'yesterday': return d === today - 1
    case 'today': return d === today
    case 'tomorrow': return d === today + 1
    case 'last7Days': return d <= today && d >= today - 6
    case 'thisWeek': return d >= sun && d <= sun + 6
    case 'lastWeek': return d >= sun - 7 && d <= sun - 1
    case 'nextWeek': return d >= sun + 7 && d <= sun + 13
    case 'thisMonth': return ym(d) === ym(today)
    case 'lastMonth': return ym(d) === ym(today) - 1
    case 'nextMonth': return ym(d) === ym(today) + 1
    default: return false
  }
}

/**
 * Excel's default cut-offs, in percent of the span: thirds as 33/67, quarters,
 * fifths. Written out rather than computed — 100/3 is 33.3…, and Excel's own
 * defaults (what a file without `cfvo`s means) are the integers.
 */
const DEFAULT_CUTS: Record<number, number[]> = { 3: [33, 67], 4: [25, 50, 75], 5: [20, 40, 60, 80] }
export function defaultThresholds(set: IconSetName): IconThreshold[] {
  return (DEFAULT_CUTS[ICON_SETS[set]] ?? []).map((value) => ({ type: 'percent', value }))
}

/** PERCENTILE.INC over sorted numbers: rank (n−1)·p, linear between ranks. */
function percentileInc(sorted: number[], p: number): number {
  const n = sorted.length
  if (n === 1) return sorted[0]
  const h = (n - 1) * clamp(p, 0, 1)
  const lo = Math.floor(h)
  const hi = Math.min(n - 1, lo + 1)
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo])
}

/**
 * One icon index per cell (null where there is no number), Excel's way: each
 * cut-off becomes a VALUE once for the whole column, and a cell takes the
 * highest icon whose cut-off it reaches (`>=`, or `>` where `gt`). The first
 * icon is for everything below the first cut-off.
 */
export function iconIndexes(values: unknown[], rule: IconSetRule): Array<number | null> {
  if (!isIconSet(rule.set)) return values.map(() => null)
  const n = ICON_SETS[rule.set]
  const raw = Array.isArray(rule.thresholds) && rule.thresholds.length === n - 1
    ? rule.thresholds : defaultThresholds(rule.set)
  const nums: number[] = []
  for (const v of values) {
    const x = numOf(v)
    if (x !== null) nums.push(x)
  }
  if (!nums.length) return values.map(() => null)
  nums.sort((a, b) => a - b)
  const lo = nums[0]
  const hi = nums[nums.length - 1]
  const cuts = raw.map((t) => {
    const val = t && typeof t.value === 'number' && Number.isFinite(t.value) ? t.value : 0
    const at = t?.type === 'num' ? val
      : t?.type === 'percentile' ? percentileInc(nums, val / 100)
        : lo + ((hi - lo) * val) / 100
    return { at, gt: t?.gt === true }
  })
  return values.map((v) => {
    const x = numOf(v)
    if (x === null) return null
    let i = 0
    for (let k = 0; k < cuts.length; k++) {
      if (cuts[k].gt ? x > cuts[k].at : x >= cuts[k].at) i = k + 1
    }
    return rule.reverse === true ? n - 1 - i : i
  })
}

const toCell = (v: unknown): Cell => {
  if (v == null) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' || typeof v === 'boolean') return v
  return String(v)
}

/**
 * Spreadsheet truth, not JavaScript truth. Only TRUE, a non-zero number, or the
 * word "true" match; an error never does. JS would call every non-empty string
 * truthy, so `expr: 'UPPER(value)'` would light up the entire column.
 */
const truthy = (c: Cell | undefined): boolean => {
  if (c == null || isErr(c)) return false
  if (typeof c === 'boolean') return c
  if (typeof c === 'number') return c !== 0
  return c.trim().toLowerCase() === 'true'
}

function formulaMask(expr: string, values: unknown[], cols?: Record<string, unknown[]>): boolean[] {
  const map = new Map<string, Vec>()
  if (cols) {
    for (const [k, v] of Object.entries(cols)) {
      const vec: Vec = v.map(toCell)
      map.set(k, vec)
      map.set(k.toLowerCase(), vec)
    }
  }
  // last, so `value` always means the column being formatted
  map.set('value', values.map(toCell))
  const ctx: EvalCtx = { cols: map, n: values.length }
  const out = evaluate(expr, ctx)
  return values.map((_, i) => truthy(out[i]))
}

/**
 * The sheet's columns BY NAME, for `formula` rules — `value > [Target]`
 * compares one column with another, and nothing else binds `[Target]`. Built
 * only when some rule on the sheet is a formula (the common sheet has none,
 * and every column read here is a whole-column copy). A word means the column
 * it means in any formula of the dataset (colnames.ts).
 */
export function cfNamedCols<C extends { id: string; name: string }>(
  sheet: { columns: readonly C[] },
  rules: Record<string, unknown> | null | undefined,
  values: (c: C) => unknown[],
): Record<string, unknown[]> | undefined {
  if (!rules || typeof rules !== 'object') return undefined
  const any = Object.values(rules).some((rs) => Array.isArray(rs) &&
    rs.some((r) => !!r && typeof r === 'object' && (r as { kind?: unknown }).kind === 'formula'))
  if (!any) return undefined
  const out: Record<string, unknown[]> = {}, have = new Map<number, unknown[]>()
  for (const [w, i] of columnWords(sheet.columns)) { if (!have.has(i)) have.set(i, values(sheet.columns[i])); out[w] = have.get(i)! }
  return out
}

// --- evaluation --------------------------------------------------------------

/**
 * Merge one rule's opinion over what earlier rules said.
 *
 * Property by property, and NOT by spreading `next`: an object that carries an
 * explicit `bg: undefined` (which is what `{...rule.style}` produces after a
 * property is cleared in the UI) would spread that undefined straight over a
 * background an earlier rule set, deleting it. Silently.
 */
function mergeStyle(base: CellStyle | null, next: CellStyle): CellStyle {
  const out: CellStyle = base ? { ...base } : {}
  if (next.color !== undefined) out.color = next.color
  if (next.bg !== undefined) out.bg = next.bg
  if (next.bold !== undefined) out.bold = next.bold
  if (next.italic !== undefined) out.italic = next.italic
  if (next.bar !== undefined) out.bar = next.bar
  if (next.icon !== undefined) out.icon = next.icon
  return out
}

export interface EvalOpts {
  /** today's day number, for `dateOccurring`; default: the reader's today */
  today?: number
}

function stylesFor(
  rule: Rule,
  values: unknown[],
  cols?: Record<string, unknown[]>,
  opts: EvalOpts = {},
): Array<CellStyle | null> {
  // A rule with no `style` cannot say anything, and a file can carry one.
  const mask = (m: boolean[], style: CellStyle | undefined): Array<CellStyle | null> =>
    style && typeof style === 'object' ? m.map((hit) => (hit ? style : null)) : values.map(() => null)

  switch (rule.kind) {
    case 'colorScale':
      return colorScale(values, rule.colors, rule).map((bg) => (bg ? { bg } : null))

    case 'dataBar': {
      const widths = dataBarWidths(values, rule)
      return widths.map((w, i) => (numOf(values[i]) === null ? null : {
        bar: {
          pct: w.pct,
          color: w.negative ? (rule.negativeColor ?? rule.color) : rule.color,
          ...(w.negative ? { negative: true } : {}),
          axis: w.axis,
        },
      }))
    }

    case 'cellValue':
      return mask(values.map((v) => matchCellValue(rule, v)), rule.style)

    case 'topN':
      return mask(topNMask(values, rule.n, rule.bottom === true), rule.style)

    case 'duplicates':
      return mask(duplicatesMask(values), rule.style)

    case 'formula':
      return mask(formulaMask(rule.expr, values, cols), rule.style)

    case 'topPercent':
      return mask(topPercentMask(values, rule.n, rule.bottom === true), rule.style)

    case 'average':
      return mask(averageMask(values, rule.below === true, rule.equal === true), rule.style)

    case 'unique':
      return mask(uniqueMask(values), rule.style)

    case 'dateOccurring': {
      const today = typeof opts.today === 'number' ? opts.today : todayDay()
      return mask(values.map((v) => dateOccurs(rule.period, v, today)), rule.style)
    }

    case 'iconSet': {
      const set = rule.set
      const only = rule.iconOnly === true
      return iconIndexes(values, rule).map((i) => (i === null ? null : {
        icon: only ? { set, i, only: true } : { set, i },
      }))
    }

    default:
      // A rule kind from a later build. Ignored, never thrown on and never
      // guessed at — model.ts's policy for unknown ops, for the same reason: a
      // file must open, and a formatting rule nobody can read must not paint
      // something that is merely plausible.
      return values.map(() => null)
  }
}

/**
 * One style per row, or null where no rule had anything to say.
 *
 * Rules apply IN ORDER and the last one to set a property wins it, so ordering
 * is meaningful without any rule being able to silence another (header).
 *
 * `cols` is the cross-column escape hatch: with it, a formula rule can say
 * `value > [Target] * 1.1` and colour the Actual column by comparing it against
 * another. Without it a formula sees `value` alone, which covers the common
 * case and keeps the caller free of the whole sheet.
 */
export function evaluateRules(
  rules: Rule[],
  values: unknown[],
  cols?: Record<string, unknown[]>,
  opts: EvalOpts = {},
): Array<CellStyle | null> {
  const out: Array<CellStyle | null> = values.map(() => null)
  if (!values.length || !Array.isArray(rules)) return out
  const all: Array<Array<CellStyle | null> | null> = rules.map((rule) =>
    // The list came out of the document. A hand edit can put anything in it,
    // and the rules AROUND a broken one are still the author's intent.
    (!rule || typeof rule !== 'object' ? null : stylesFor(rule, values, cols, opts)))
  // STOP IF TRUE: per cell, the LAST matching rule that carries the flag is
  // where painting starts; everything before it is outranked (stopsIfTrue).
  const from = values.map(() => 0)
  for (let r = rules.length - 1; r >= 0; r--) {
    const styles = all[r]
    if (!styles || !stopsIfTrue(rules[r])) continue
    for (let i = 0; i < values.length; i++) if (styles[i] && from[i] < r) from[i] = r
  }
  for (let r = 0; r < rules.length; r++) {
    const styles = all[r]
    if (!styles) continue
    for (let i = 0; i < values.length; i++) {
      const s = styles[i]
      // mergeStyle always builds a fresh object, so a caller can never mutate a
      // rule's own style through the result
      if (s && r >= from[i]) out[i] = mergeStyle(out[i], s)
    }
  }
  return out
}
