// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SPARKLINE(data, [options]) — a chart the size of one cell.
//
// Google Sheets' function, Excel's feature. Excel draws sparklines as an OBJECT
// on the sheet (Insert ▸ Sparklines), stored beside the cells as an
// `x14:sparklineGroup`; Sheets draws them as the RESULT of a formula. The
// formula is the better shape for a document whose cells are its source of
// truth: the chart is recomputed from the same graph as every other value,
// fills down like any formula, and needs no second object model kept in step
// with the cells. So dash takes Sheets' spelling and Sheets' options:
//
//   =SPARKLINE(B2:M2)
//   =SPARKLINE(B2:M2, {"charttype","column";"negcolor","red"})
//   =SPARKLINE(B2:M2, P1:Q4)          (a two-column range of key/value pairs)
//
// THE VALUE IS BLANK. A sparkline cell has no number in it: `=A1+1` beside one
// reads it as empty, CSV writes an empty field, and nothing that coerces a
// value ever meets a new kind of thing. The picture travels on a side channel
// — `CellResult.spark`, then `CellRecalc.sparks` — that only the grid reads.
// That is the whole reason a new value type was NOT added to `Cell`: every
// switch over a value in the codebase would have had to learn what a picture
// is, and the ones that did not would have printed `[object Object]`.
//
// ONLY THE OUTERMOST CALL DRAWS. `=SPARKLINE(A1:A5)` draws; `=IF(x,
// SPARKLINE(A1:A5), "")` evaluates to blank and draws nothing, because which of
// two nested sparklines a vectorised IF "chose" is not a question this engine
// can answer honestly. Stated here so it reads as the rule it is.
//
// COLOURS ARE DOCUMENT DATA, so they are untrusted (docs/PLATFORM.md; issue
// #1158 was a stored XSS through a chart colour). `sparkColor` is an allowlist
// of colour NOTATIONS — hex, a CSS colour name, rgb()/hsl() with numbers in
// them — and a colour that is not one is dropped, never cleaned; the default
// paints instead. The SVG is then built with createElementNS and the colour is
// set through the CSSOM, so even a value that slipped past could not end an
// attribute. Both walls, because `fill: url(http://…)` is a valid colour
// declaration that fetches, and it contains no quote at all.
//
// PURE BELOW `drawSparkline`: everything that decides a number is a function of
// its arguments, so scripts/test-dash-sparkline.ts can hold the maths without a
// browser.

/** What a value looks like from here. Structural, so this module does not
 *  import formula.ts (which imports it). An object is a formula error. */
type V = number | string | boolean | null | undefined | { code: string }
type Arg = V | V[]

export type SparkType = 'line' | 'column' | 'bar' | 'winloss'

export interface SparkSpec {
  type: SparkType
  /** the series after the `empty` and `nan` rules: numbers only */
  values: number[]
  /** validated colours; absent = the stylesheet's default */
  color?: string
  negcolor?: string
  highcolor?: string
  lowcolor?: string
  firstcolor?: string
  lastcolor?: string
  color1?: string
  color2?: string
  axiscolor?: string
  linewidth: number
  ymin?: number
  ymax?: number
  /** bar only: the width the whole bar stands for. Absent = the sum. */
  max?: number
  axis: boolean
  rtl: boolean
}

/** A refusal, with the reason `#VALUE!` carries. */
export interface SparkRefusal { error: string }
/** An error value inside the data, handed back to propagate unchanged. */
export interface SparkPropagate { propagate: { code: string } }

// --- colours -----------------------------------------------------------------

/** CSS Color Module 4's named colours — the words a person types for one. */
const NAMED = new Set((
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue ' +
  'blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk ' +
  'crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki ' +
  'darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
  'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue ' +
  'dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite ' +
  'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
  'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
  'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen ' +
  'lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen ' +
  'magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen ' +
  'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream ' +
  'mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
  'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
  'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
  'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen ' +
  'steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
).split(' '))

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
/** rgb()/hsl() with NOTHING but numbers, signs, units of angle and separators
 *  inside — no letters other than `deg`, so no `url`, no `var`, no `calc`. */
const FUNC = /^(?:rgba?|hsla?)\((?:[\s\d.,%/+-]|deg)*\)$/i

/**
 * A colour from the document, as a colour, or null.
 *
 * Refused, never repaired: `red" onload="x` is not "red with junk after it",
 * it is not a colour, and the caller paints its default.
 */
export function sparkColor(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || s.length > 64) return null
  if (HEX.test(s)) return s.toLowerCase()
  if (NAMED.has(s.toLowerCase())) return s.toLowerCase()
  if (FUNC.test(s)) return s.toLowerCase()
  return null
}

// --- options -----------------------------------------------------------------

const TYPES: ReadonlySet<string> = new Set(['line', 'column', 'bar', 'winloss'])
const COLOUR_KEYS = [
  'color', 'negcolor', 'highcolor', 'lowcolor', 'firstcolor', 'lastcolor',
  'color1', 'color2', 'axiscolor',
] as const

const isErrV = (v: unknown): v is { code: string } =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const toBool = (v: V): boolean | undefined => {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (s === 'true') return true
    if (s === 'false') return false
  }
  return undefined
}
const toNum = (v: V): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim())
    if (Number.isFinite(n)) return n
  }
  return undefined
}

/** The width of a bound or literal array, as formula.ts's `Shaped` spells it. */
const widthOf = (v: V[]): number => {
  const c = (v as V[] & { __cols?: number }).__cols
  return typeof c === 'number' && c > 0 ? c : 1
}

/**
 * The options argument, as key → value.
 *
 * Sheets' two shapes, and they are one shape: an array constant
 * `{"charttype","bar";"max",100}` and a range of two columns are both a
 * rectangle two wide, key on the left. Anything else is refused — a one-column
 * list of alternating keys and values is a guess about intent this does not
 * make. Keys are case-blind, unknown keys are ignored (Sheets does both), and a
 * blank row in an options RANGE is skipped, because a range drawn a row too
 * long is the commonest way to write one.
 */
export function sparkOptions(opt: Arg): Map<string, V> | SparkRefusal {
  const out = new Map<string, V>()
  if (opt === undefined || opt === null) return out
  if (!Array.isArray(opt)) {
    return { error: 'SPARKLINE\'s options are pairs: {"charttype","column"} or a two-column range of names and values' }
  }
  if (widthOf(opt) !== 2) {
    return { error: 'SPARKLINE\'s options are two columns wide: an option\'s name on the left, its value on the right' }
  }
  for (let i = 0; i < opt.length; i += 2) {
    const k = opt[i]
    const v = opt[i + 1]
    if ((k === null || k === '') && (v === null || v === '' || v === undefined)) continue
    if (typeof k !== 'string') continue
    out.set(k.trim().toLowerCase(), v ?? null)
  }
  return out
}

// --- the spec ----------------------------------------------------------------

/**
 * Arguments → what to draw, or why not.
 *
 * DATA. Every value of the range, row-major, then two rules Sheets names:
 *   `empty`  blank cells: "ignore" drops them (default), "zero" plots 0.
 *   `nan`    text and booleans: "ignore" drops them (default), "convert" plots
 *            text that reads whole as a number as that number, TRUE/FALSE as
 *            1/0, and any other text as 0.
 * An ERROR in the data is the formula's answer, as everywhere else in dash: a
 * line drawn through the cells that happened to work is a chart with a piece
 * missing and no sign of it.
 */
export function sparkSpec(args: Arg[]): SparkSpec | SparkRefusal | SparkPropagate {
  if (!args.length) return { error: 'SPARKLINE needs the data to draw' }
  if (args.length > 2) return { error: 'SPARKLINE takes the data and, optionally, its options' }
  const data = args[0]
  if (isErrV(data as V)) return { propagate: data as { code: string } }
  const opts = sparkOptions(args[1])
  if ('error' in opts) return opts as SparkRefusal
  const optErr = [...opts.values()].find((v) => isErrV(v))
  if (optErr) return { propagate: optErr as { code: string } }

  const rawType = opts.get('charttype')
  let type: SparkType = 'line'
  if (rawType !== undefined && rawType !== null && rawType !== '') {
    const t = String(rawType).trim().toLowerCase()
    if (!TYPES.has(t)) return { error: `"${String(rawType)}" is not a sparkline type: line, column, bar or winloss` }
    type = t as SparkType
  }

  const empty = String(opts.get('empty') ?? 'ignore').trim().toLowerCase()
  const nan = String(opts.get('nan') ?? 'ignore').trim().toLowerCase()
  const list: V[] = Array.isArray(data) ? data : [data as V]
  const values: number[] = []
  for (const x of list) {
    if (isErrV(x)) return { propagate: x }
    if (typeof x === 'number') { if (Number.isFinite(x)) values.push(x); continue }
    if (x === null || x === undefined || x === '') { if (empty === 'zero') values.push(0); continue }
    if (nan !== 'convert') continue
    if (typeof x === 'boolean') { values.push(x ? 1 : 0); continue }
    values.push(toNum(x) ?? 0)
  }

  const spec: SparkSpec = { type, values, linewidth: 1, axis: false, rtl: false }
  for (const k of COLOUR_KEYS) {
    const c = sparkColor(opts.get(k))
    if (c) spec[k] = c
  }
  const lw = toNum(opts.get('linewidth'))
  // Thinner than a hairline vanishes; thicker than the cell is a filled box.
  if (lw !== undefined && lw > 0) spec.linewidth = Math.min(lw, 10)
  const ymin = toNum(opts.get('ymin'))
  const ymax = toNum(opts.get('ymax'))
  if (ymin !== undefined) spec.ymin = ymin
  if (ymax !== undefined) spec.ymax = ymax
  const max = toNum(opts.get('max'))
  if (max !== undefined && max > 0) spec.max = max
  spec.axis = toBool(opts.get('axis')) ?? false
  spec.rtl = toBool(opts.get('rtl')) ?? false
  return spec
}

/** A stable key for a spec — what the grid caches a drawing under. */
export function sparkKey(spec: SparkSpec): string {
  return JSON.stringify(spec)
}

// --- geometry ----------------------------------------------------------------

/** A filled rectangle; `role` picks the default colour when `color` is absent. */
export interface SparkRect {
  x: number; y: number; w: number; h: number
  color?: string
  role: 'pos' | 'neg' | 'bar1' | 'bar2'
}
export interface SparkGeometry {
  /** line: one polyline, as SVG path data */
  path?: string
  /** column, winloss, bar */
  rects: SparkRect[]
  /** the zero line, when `axis` asks for it and it is inside the box */
  axisY?: number
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const r2 = (v: number): number => Math.round(v * 100) / 100

/**
 * The smallest and largest of `vals`, by a loop. NOT `Math.min(...vals)`: a
 * spread passes every value as an argument, and a series of ~150k values (one
 * `=SPARKLINE(A1:A200000)`) overflows the call stack — thrown during paint.
 */
function extent(vals: readonly number[]): { lo: number; hi: number } {
  let lo = Infinity, hi = -Infinity
  for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v }
  return { lo, hi }
}

/**
 * Which points of an n-point line are worth drawing across `w` pixels.
 *
 * All of them while there are at most two per pixel. Past that, per pixel
 * column the lowest and highest point (in the order they occur), plus the
 * first and last point — so every peak and trough stays visible, the line
 * still spans the cell, and the path is O(w) long however long the series is.
 */
function linePoints(vals: readonly number[], w: number): number[] {
  const n = vals.length
  const cap = Math.max(2, Math.ceil(w) * 2)
  if (n <= cap) return Array.from({ length: n }, (_, i) => i)
  const buckets = Math.max(1, Math.ceil(w))
  const keep: number[] = [0]
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor((b * n) / buckets), e = Math.floor(((b + 1) * n) / buckets)
    if (e <= s) continue
    let mn = s, mx = s
    for (let i = s + 1; i < e; i++) { if (vals[i] < vals[mn]) mn = i; if (vals[i] > vals[mx]) mx = i }
    for (const i of mn <= mx ? [mn, mx] : [mx, mn]) if (i !== keep[keep.length - 1]) keep.push(i)
  }
  if (keep[keep.length - 1] !== n - 1) keep.push(n - 1)
  return keep
}

/** The colour of the i-th column/winloss mark — first/last beat high/low beat negative. */
function markColor(spec: SparkSpec, i: number, v: number, lo: number, hi: number): string | undefined {
  let c = spec.color
  if (v < 0 && spec.negcolor) c = spec.negcolor
  if (v === lo && spec.lowcolor) c = spec.lowcolor
  if (v === hi && spec.highcolor) c = spec.highcolor
  if (i === 0 && spec.firstcolor) c = spec.firstcolor
  if (i === spec.values.length - 1 && spec.lastcolor) c = spec.lastcolor
  return c
}

/**
 * Where everything goes in a `w` × `h` box.
 *
 * LINE. n points across the full width, first at x=0 and last at x=w (one
 * point is a level line across the cell). y runs from `ymax` (default: the
 * largest value) at the top to `ymin` (default: the smallest) at the bottom,
 * inset by half the stroke so a peak is not shaved off; a value outside an
 * explicit ymin/ymax is clipped to the edge. All-equal values sit mid-height.
 *
 * COLUMN. n equal slots, each column centred in its slot, rising from zero —
 * the scale always includes 0 unless ymin/ymax say otherwise, so a column's
 * height is its value and not its distance from the smallest.
 *
 * WINLOSS. The same slots; a positive value is a block on the top half, a
 * negative one on the bottom half, zero is a block of no height.
 *
 * BAR. ONE horizontal bar: each value a segment, left to right, alternating
 * color1 and color2, as a share of `max` (default: the total). A negative
 * value has no width. A total past `max` is clipped at the right edge.
 *
 * `rtl` mirrors the x axis for all four.
 */
export function sparkGeometry(spec: SparkSpec, w: number, h: number): SparkGeometry {
  const vals = spec.values
  const n = vals.length
  const out: SparkGeometry = { rects: [] }
  if (!(w > 0) || !(h > 0) || n === 0) return out
  const fx = (x: number): number => r2(spec.rtl ? w - x : x)

  if (spec.type === 'line') {
    const pad = Math.min(spec.linewidth / 2, h / 2)
    const ext = extent(vals)
    let lo = spec.ymin ?? ext.lo
    let hi = spec.ymax ?? ext.hi
    if (lo > hi) [lo, hi] = [hi, lo]
    const span = hi - lo
    const fy = (v: number): number => {
      if (span === 0) return r2(h / 2)
      const t = (clamp(v, lo, hi) - lo) / span
      return r2(pad + (1 - t) * (h - 2 * pad))
    }
    if (n === 1) {
      out.path = `M${fx(0)} ${fy(vals[0])}L${fx(w)} ${fy(vals[0])}`
    } else {
      out.path = linePoints(vals, w).map((i, k) => `${k ? 'L' : 'M'}${fx((i / (n - 1)) * w)} ${fy(vals[i])}`).join('')
    }
    return out
  }

  const slot = w / n
  const gap = slot >= 4 ? slot * 0.2 : 0
  const bw = slot - gap
  const { lo: dataLo, hi: dataHi } = extent(vals)

  if (spec.type === 'bar') {
    const total = vals.reduce((a, v) => a + Math.max(0, v), 0)
    const max = spec.max ?? total
    let x = 0
    vals.forEach((v, i) => {
      const part = max > 0 ? (Math.max(0, v) / max) * w : 0
      const x1 = Math.min(w, x + part)
      const role = i % 2 === 0 ? 'bar1' : 'bar2'
      const color = role === 'bar1' ? spec.color1 : spec.color2
      const left = spec.rtl ? w - x1 : x
      out.rects.push({ x: r2(left), y: 0, w: r2(x1 - x), h: r2(h), color, role })
      x = x1
    })
    return out
  }

  if (spec.type === 'winloss') {
    const mid = h / 2
    vals.forEach((v, i) => {
      const x = spec.rtl ? w - (i * slot + gap / 2) - bw : i * slot + gap / 2
      const y = v > 0 ? 0 : mid
      const hh = v === 0 ? 0 : mid
      out.rects.push({
        x: r2(x), y: r2(y), w: r2(bw), h: r2(hh),
        color: markColor(spec, i, v, dataLo, dataHi), role: v < 0 ? 'neg' : 'pos',
      })
    })
    if (spec.axis) out.axisY = r2(mid)
    return out
  }

  // column
  let lo = spec.ymin ?? Math.min(0, dataLo)
  let hi = spec.ymax ?? Math.max(0, dataHi)
  if (lo > hi) [lo, hi] = [hi, lo]
  if (hi === lo) hi = lo + 1
  const fy = (v: number): number => h * (1 - (clamp(v, lo, hi) - lo) / (hi - lo))
  const base = fy(clamp(0, lo, hi))
  vals.forEach((v, i) => {
    const y = fy(v)
    const x = spec.rtl ? w - (i * slot + gap / 2) - bw : i * slot + gap / 2
    out.rects.push({
      x: r2(x), y: r2(Math.min(y, base)), w: r2(bw), h: r2(Math.abs(base - y)),
      color: markColor(spec, i, v, dataLo, dataHi), role: v < 0 ? 'neg' : 'pos',
    })
  })
  if (spec.axis && lo <= 0 && hi >= 0) out.axisY = r2(base)
  return out
}

// --- drawing -----------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg'

/**
 * The drawing, as an <svg> element sized `w` × `h`.
 *
 * createElementNS and numbers only. A colour reaches the element through
 * `style.setProperty` — the CSSOM parses it as a value and cannot be talked
 * into a second declaration — and only after `sparkColor` let it through.
 * Default colours are the stylesheet's (`.dg-spark …` in styles.css), so a
 * sparkline follows the theme and dark mode until the author picks one.
 */
export function drawSparkline(doc: Document, spec: SparkSpec, w: number, h: number, label: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg') as SVGSVGElement
  svg.setAttribute('class', `dg-spark dg-spark-${spec.type}`)
  svg.setAttribute('width', String(Math.max(0, Math.round(w))))
  svg.setAttribute('height', String(Math.max(0, Math.round(h))))
  svg.setAttribute('viewBox', `0 0 ${Math.max(0, Math.round(w))} ${Math.max(0, Math.round(h))}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', label)
  const g = sparkGeometry(spec, Math.round(w), Math.round(h))
  const paint = (el: SVGElement, prop: 'fill' | 'stroke', c: string | undefined): void => {
    const ok = sparkColor(c)
    if (ok) el.style.setProperty(prop, ok)
  }
  if (g.axisY !== undefined) {
    const ln = doc.createElementNS(SVG, 'line') as SVGLineElement
    ln.setAttribute('class', 'dg-spark-axis')
    ln.setAttribute('x1', '0'); ln.setAttribute('x2', String(Math.round(w)))
    ln.setAttribute('y1', String(g.axisY)); ln.setAttribute('y2', String(g.axisY))
    paint(ln, 'stroke', spec.axiscolor)
    svg.appendChild(ln)
  }
  for (const r of g.rects) {
    const el = doc.createElementNS(SVG, 'rect') as SVGRectElement
    el.setAttribute('class', `dg-spark-${r.role}`)
    el.setAttribute('x', String(r.x)); el.setAttribute('y', String(r.y))
    el.setAttribute('width', String(r.w)); el.setAttribute('height', String(r.h))
    paint(el, 'fill', r.color)
    svg.appendChild(el)
  }
  if (g.path) {
    const p = doc.createElementNS(SVG, 'path') as SVGPathElement
    p.setAttribute('class', 'dg-spark-line')
    p.setAttribute('d', g.path)
    p.setAttribute('stroke-width', String(spec.linewidth))
    paint(p, 'stroke', spec.color)
    svg.appendChild(p)
  }
  return svg
}
