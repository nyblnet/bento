// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Excel number-format CODES — Format Cells ▸ Custom — as one engine.
//
// `#,##0.00;[Red](#,##0.00);"–";@` is the most portable piece of presentation
// in the spreadsheet world: every workbook a person brings to dash carries
// codes like it, and before this file dash read them as "a prefix, grouping,
// some decimals" (format.ts `readPattern`) and dropped the rest — the second
// section, the colour, the condition, the fraction, the exponent, the literal
// text. A `0.0,,"M"` revenue column printed 1234567.0M.
//
// ═══ WHAT THE ANSWER MUST BE ═══════════════════════════════════════════════
//
//   EXCEL'S `TEXT(value, code)`, CHARACTER FOR CHARACTER, in en-US.
//
// That is the contract `scripts/test-dash-numfmt.ts` holds, with every case
// written as `value, code → string, colour`. Where Excel's rule is odd it is
// kept: `(###) ###-####` over 5551234 prints `() 555-1234`, a `?` pads with a
// space, a fixed `# ?/8` rounds the eighths half away from zero, 1.005 under
// `0.00` is 1.01 (Excel rounds the 15-significant-digit DECIMAL, not the
// binary double that is a hair under 1.005).
//
// THE TWO DELIBERATE DEPARTURES, both owned by format.ts's opening argument:
//
//   * the decimal and grouping GLYPHS are the viewer's (`opts.decimal`,
//     `opts.group`) — the code says how many digits, the reader's locale says
//     how to punctuate them. The defaults are Excel's en-US `.` and `,`.
//   * month and day NAMES are the viewer's too (`opts.names`), English by
//     default.
//
// `*x` (repeat x to fill the cell) is APPROXIMATED as nothing: a fill depends
// on the column's pixel width, which a string cannot know. `_x` (a space as
// wide as x) is one space. Both are what TEXT() prints in Excel too.
//
// ═══ UNTRUSTED INPUT ═══════════════════════════════════════════════════════
//
// A code comes from a file, a paste or a peer. So: a code longer than Excel's
// own 255-character limit is refused (`null`, and the caller falls back), the
// digit counts are capped, a colour is only ever one of the FIXED palette
// below — the document's bracket text never reaches a style attribute — and
// nothing here throws. The output is plain text for `textContent` or `esc()`.
//
// NOTHING HERE IMPORTS THE DOM, the i18n facade or the store: the node rig
// runs this file bare, and format.ts / formula.ts call into it.

/** Excel's eight named colours, as `[Red]` spells them. */
const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#00ff00',
  blue: '#0000ff', yellow: '#ffff00', magenta: '#ff00ff', cyan: '#00ffff',
}

/** `[Color1]`…`[Color56]`: Excel's default 56-entry indexed palette. */
const INDEXED = [
  '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff',
  '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#c0c0c0', '#808080',
  '#9999ff', '#993366', '#ffffcc', '#ccffff', '#660066', '#ff8080', '#0066cc', '#ccccff',
  '#000080', '#ff00ff', '#ffff00', '#00ffff', '#800080', '#800000', '#008080', '#0000ff',
  '#00ccff', '#ccffff', '#ccffcc', '#ffff99', '#99ccff', '#ff99cc', '#cc99ff', '#ffcc99',
  '#3366ff', '#33cccc', '#99cc00', '#ffcc00', '#ff9900', '#ff6600', '#666699', '#969696',
  '#003366', '#339966', '#003300', '#333300', '#993300', '#993366', '#333399', '#333333',
]

/** The longest code Excel itself accepts. */
const MAX_CODE = 255
/** Excel shows at most 30 decimals; more is an attack, not a format. */
const MAX_FRAC = 30
/** digit placeholders in one section, at most */
const MAX_SLOTS = 60

export interface NumfmtOpts {
  /** the decimal separator to print — default '.' */
  decimal?: string
  /** the grouping separator to print — default ',' */
  group?: string
  /** month and weekday names, long form; short forms are derived as Excel does */
  names?: { months?: readonly string[]; monthsShort?: readonly string[]; days?: readonly string[]; daysShort?: readonly string[] }
}

export interface Shown {
  text: string
  /** a `#rrggbb` from the fixed palette, when the section named a colour */
  color?: string
}

// --- tokens ----------------------------------------------------------------

type Tok =
  | { k: 'lit'; v: string }
  | { k: 'ph'; v: '0' | '#' | '?' }
  | { k: 'dot' }
  | { k: 'comma' }
  | { k: 'pct' }
  | { k: 'exp'; plus: boolean }
  | { k: 'slash' }
  | { k: 'den'; v: number }
  | { k: 'at' }
  | { k: 'general' }
  | { k: 'date'; v: string }       // y.. m.. d.. h.. s.. am/pm a/p, as written
  | { k: 'elapsed'; v: string }    // [h] [mm] [ss]
  | { k: 'fsec'; n: number }       // .0 .00 .000 after seconds

interface Cond { op: string; n: number }

interface Section {
  toks: Tok[]
  color?: string
  cond?: Cond
  /** date/time section */
  date: boolean
  /** has a digit placeholder, General, or @ — something that prints the value */
  prints: boolean
  text: boolean
}

export interface Compiled {
  sections: Section[]
}

const COND_RE = /^(<=|>=|<>|<|>|=)\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/

/** Split on `;` outside quotes, brackets and escapes. */
function splitSections(code: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c === '"') {
      const j = code.indexOf('"', i + 1)
      const end = j < 0 ? code.length : j + 1
      cur += code.slice(i, end); i = end - 1; continue
    }
    if (c === '\\' || c === '_' || c === '*') { cur += code.slice(i, i + 2); i++; continue }
    if (c === '[') {
      const j = code.indexOf(']', i)
      const end = j < 0 ? code.length : j + 1
      cur += code.slice(i, end); i = end - 1; continue
    }
    if (c === ';') { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  return out
}

function lexSection(src: string): Section {
  const toks: Tok[] = []
  let color: string | undefined
  let cond: Cond | undefined
  const lit = (v: string): void => {
    const last = toks[toks.length - 1]
    if (last && last.k === 'lit') last.v += v
    else toks.push({ k: 'lit', v })
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    const rest = src.slice(i)
    if (c === '"') {
      const j = src.indexOf('"', i + 1)
      lit(src.slice(i + 1, j < 0 ? src.length : j))
      i = j < 0 ? src.length : j + 1
      continue
    }
    if (c === '\\') { lit(src[i + 1] ?? ''); i += 2; continue }
    if (c === '_') { if (i + 1 < src.length) lit(' '); i += 2; continue }
    if (c === '*') { i += 2; continue }   // fill: approximated as nothing (see the header)
    if (c === '[') {
      const j = src.indexOf(']', i)
      const inner = src.slice(i + 1, j < 0 ? src.length : j)
      i = j < 0 ? src.length : j + 1
      const low = inner.toLowerCase()
      if (NAMED[low]) { color = NAMED[low]; continue }
      const ci = /^color\s*(\d{1,2})$/.exec(low)
      if (ci) { const n = +ci[1]; if (n >= 1 && n <= 56) color = INDEXED[n - 1]; continue }
      const m = COND_RE.exec(inner.trim())
      if (m) { const n = Number(m[2]); if (Number.isFinite(n)) cond = { op: m[1], n }; continue }
      if (/^(h+|m+|s+)$/i.test(inner)) { toks.push({ k: 'elapsed', v: low }); continue }
      if (inner.startsWith('$')) {
        // [$€-407] is a currency literal plus a locale; [$-409] is a locale alone
        const dash = inner.indexOf('-', 1)
        const sym = inner.slice(1, dash < 0 ? inner.length : dash)
        if (sym) lit(sym)
        continue
      }
      continue                                   // an unknown bracket is dropped, as Excel's display does
    }
    if (/^general/i.test(rest)) { toks.push({ k: 'general' }); i += 7; continue }
    if (/^am\/pm/i.test(rest)) { toks.push({ k: 'date', v: rest.slice(0, 5) }); i += 5; continue }
    if (/^a\/p/i.test(rest)) { toks.push({ k: 'date', v: rest.slice(0, 3) }); i += 3; continue }
    if (c === '0' || c === '#' || c === '?') { toks.push({ k: 'ph', v: c }); i++; continue }
    if (c === '.') {
      // fractional seconds: `ss.000` — a dot followed by zeros, after a seconds token
      const prev = lastNonLit(toks)
      const zeros = /^\.(0{1,3})(?![0#?])/.exec(rest)
      if (zeros && prev && ((prev.k === 'date' && prev.v[0].toLowerCase() === 's') || (prev.k === 'elapsed' && prev.v[0] === 's'))) {
        toks.push({ k: 'fsec', n: zeros[1].length }); i += zeros[0].length; continue
      }
      toks.push({ k: 'dot' }); i++; continue
    }
    if (c === ',') { toks.push({ k: 'comma' }); i++; continue }
    if (c === '%') { toks.push({ k: 'pct' }); i++; continue }
    if (c === '@') { toks.push({ k: 'at' }); i++; continue }
    if ((c === 'E' || c === 'e') && (src[i + 1] === '+' || src[i + 1] === '-') && hasPh(toks)) {
      toks.push({ k: 'exp', plus: src[i + 1] === '+' }); i += 2; continue
    }
    if (c === '/') {
      toks.push({ k: 'slash' }); i++
      const d = /^[1-9]\d{0,5}/.exec(src.slice(i))
      if (d && hasPh(toks)) { toks.push({ k: 'den', v: +d[0] }); i += d[0].length }
      continue
    }
    if (/[ymdhs]/i.test(c)) {
      let j = i
      const lc = c.toLowerCase()
      while (j < src.length && src[j].toLowerCase() === lc) j++
      toks.push({ k: 'date', v: src.slice(i, j) })
      i = j
      continue
    }
    lit(c); i++
  }
  // A section with digit placeholders is a NUMBER section: its stray letters
  // (`0 Items`) are text, not a month and a second.
  if (hasPh(toks)) {
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j]
      if (t.k === 'date') toks[j] = { k: 'lit', v: t.v }
    }
  }
  const date = toks.some((t) => t.k === 'date' || t.k === 'elapsed')
  const prints = toks.some((t) => t.k === 'ph' || t.k === 'general' || t.k === 'at' || t.k === 'date' || t.k === 'elapsed')
  // a bare `/` that turned out not to be a fraction is literal text
  const fixed = toks.map((t, idx): Tok => {
    if (t.k !== 'slash') return t
    const before = toks[idx - 1]
    const after = toks[idx + 1]
    return before?.k === 'ph' && (after?.k === 'ph' || after?.k === 'den') && !date ? t : { k: 'lit', v: '/' }
  })
  return { toks: fixed, color, cond, date, prints, text: toks.some((t) => t.k === 'at') }
}

function lastNonLit(toks: Tok[]): Tok | undefined {
  for (let j = toks.length - 1; j >= 0; j--) if (toks[j].k !== 'lit') return toks[j]
  return undefined
}
const hasPh = (toks: Tok[]): boolean => toks.some((t) => t.k === 'ph')

const cache = new Map<string, Compiled | null>()

/** Parse a code, or null when it is not one this engine will draw. Cached. */
export function compile(code: string): Compiled | null {
  if (typeof code !== 'string') return null
  const hit = cache.get(code)
  if (hit !== undefined) return hit
  let out: Compiled | null = null
  if (code.length > 0 && code.length <= MAX_CODE) {
    const parts = splitSections(code)
    const sections = parts.length <= 4 ? parts.map(lexSection) : []
    // more digit slots than any number has is a code built to make a huge string
    const slots = (s: Section): number => s.toks.filter((t) => t.k === 'ph').length
    if (sections.length && sections.every((s) => slots(s) <= MAX_SLOTS)) out = { sections }
  }
  if (cache.size > 500) cache.clear()
  cache.set(code, out)
  return out
}

// --- choosing a section -------------------------------------------------------

const test = (c: Cond, v: number): boolean => {
  switch (c.op) {
    case '<': return v < c.n
    case '<=': return v <= c.n
    case '>': return v > c.n
    case '>=': return v >= c.n
    case '=': return v === c.n
    default: return v !== c.n
  }
}

/** Which section a number uses, and whether that section prints its own sign. */
function pick(cp: Compiled, v: number): { s: Section; signed: boolean } | null {
  const num = cp.sections.length === 4 ? cp.sections.slice(0, 3) : cp.sections
  // a lone text section (`@`, `"x"@`) never formats a number: General does
  if (num.length === 1 && num[0].text && !num[0].toks.some((t) => t.k === 'ph' || t.k === 'general')) {
    return { s: { toks: [{ k: 'general' }], date: false, prints: true, text: false }, signed: true }
  }
  if (num[0]?.cond || num[1]?.cond) {
    // explicit conditions: first that matches; the third (or a condition-less
    // second) is the else. A conditional section shows the value's own sign.
    if (num[0].cond && test(num[0].cond, v)) return { s: num[0], signed: true }
    if (num[1]) {
      if (!num[1].cond || test(num[1].cond, v)) return { s: num[1], signed: true }
      if (num[2]) return { s: num[2], signed: true }
      return null                     // no section matches: Excel prints ####
    }
    return num[0].cond ? null : { s: num[0], signed: true }
  }
  if (num.length === 1) return { s: num[0], signed: true }
  if (v < 0) return { s: num[1], signed: false }
  if (v === 0 && num.length >= 3) return { s: num[2], signed: false }
  return { s: num[0], signed: true }
}

// --- decimal arithmetic --------------------------------------------------------
//
// Excel rounds the DECIMAL it shows, at 15 significant digits, half away from
// zero. So the value is first written as 15 significant digits
// (`toExponential(14)`) and every rounding after that is on the digit string:
// 1.005 is "100500000000000e-2", and two decimals of it are 1.01 — where
// `(1.005).toFixed(2)` is "1.00", because the double is 1.00499999999999989…

/** d.ddd… × 10^e, the digits without the point */
interface Dec { digits: string; e: number }

/** |v| as 15 significant digits: d.ddd… × 10^e, digits without the point. */
function toDec(abs: number): Dec {
  if (abs === 0) return { digits: '0', e: 0 }
  const [m, ex] = abs.toExponential(14).split('e')
  return { digits: m.replace('.', '').replace(/0+$/, '') || '0', e: Number(ex) }
}

/** Round |v|×10^shift to `dp` decimals: integer and fraction digit strings. */
function roundTo(abs: number, dp: number, shift = 0): { int: string; frac: string } {
  if (abs === 0) return { int: '0', frac: '0'.repeat(dp) }
  const d = toDec(abs)
  let e = d.e + shift
  const keep = e + 1 + dp               // significant digits that survive
  let ds = d.digits
  if (keep < 0) return { int: '0', frac: '0'.repeat(dp) }
  if (keep < ds.length) {
    const up = ds.charCodeAt(keep) >= 53   // '5'
    const arr = ds.slice(0, keep).split('').map(Number)
    if (up) {
      let k = arr.length - 1
      while (k >= 0 && arr[k] === 9) { arr[k] = 0; k-- }
      if (k >= 0) arr[k]++
      else { arr.unshift(1); e++ }
    }
    ds = arr.join('')
    if (!ds) return { int: '0', frac: '0'.repeat(dp) }
  }
  // place the point: digits ds represent ds[0].ds[1..] × 10^e
  let int: string
  let frac: string
  if (e >= 0) {
    const padded = ds.padEnd(e + 1, '0')
    int = padded.slice(0, e + 1)
    frac = padded.slice(e + 1)
  } else {
    int = '0'
    frac = '0'.repeat(-e - 1) + ds
  }
  frac = frac.padEnd(dp, '0').slice(0, dp)
  int = int.replace(/^0+(?=\d)/, '')
  return { int, frac }
}

const group3 = (s: string, sep: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, sep)

// --- General ---------------------------------------------------------------------

/** Excel's General, as TEXT(x, "General") prints it: up to 11 characters, the decimal point among them and a minus not. */
const general = (v: number, o: Required<Pick<NumfmtOpts, 'decimal'>>): string => generalIn(v, 11, o.decimal)!
/** …and in a cell that has room for `max` of them: rounded to that, or as a power, and null when not even that fits. */
export function generalIn(v: number, max: number, decimal = '.'): string | null {
  const o = { decimal }, abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  max = Math.min(11, max)
  if (max < 1) return null
  if (abs === 0) return '0'
  if (abs < 10 ** max && abs >= 1e-9) {
    const { int } = roundTo(abs, 0)
    const room = Math.max(0, max - 1 - int.length)
    const r = roundTo(abs, room)
    const frac = r.frac.replace(/0+$/, '')
    // (a very small number, of which a power would show more: 7.9E-08 and not 0.0000001)
    const more = abs < 1e-4 && frac.replace(/^0+/, '').length < Math.min(6, max - 5) && Number(`0.${frac}`) !== abs
    if ((r.int !== '0' || frac) && r.int.length <= max && !more) return sign + r.int + (frac ? o.decimal + frac : '')
  }
  // scientific, five decimals at most, trailing zeros trimmed
  const tail = abs >= 1e100 || abs < 1e-99 ? 5 : 4, dp = Math.min(5, max - 2 - tail)
  if (max < 1 + tail) return abs < 0.5 ? '0' : null // (0.0001 where only one digit fits)
  const d = toDec(abs)
  let e = d.e
  let m = roundTo(abs, Math.max(0, dp), -e)
  if (m.int.length > 1) { e++; m = roundTo(abs, Math.max(0, dp), -e) }
  const frac = m.frac.replace(/0+$/, '')
  return `${sign}${m.int}${frac ? o.decimal + frac : ''}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`
}

// --- number sections ---------------------------------------------------------------

function renderNumber(s: Section, v: number, signed: boolean, o: Required<Pick<NumfmtOpts, 'decimal' | 'group'>>): string {
  const toks = s.toks
  const neg = signed && v < 0
  const abs = Math.abs(v)
  if (toks.some((t) => t.k === 'general')) {
    const g = general(abs, o)
    return (neg ? '-' : '') + toks.map((t) => t.k === 'general' ? g : t.k === 'lit' ? t.v : t.k === 'pct' ? '%' : '').join('')
  }
  const phs = toks.filter((t) => t.k === 'ph').length
  if (!phs) {
    // literals only: `"zero"`, `"-"` — the value does not print, its sign does
    return (neg ? '-' : '') + toks.map((t) => t.k === 'lit' ? t.v : t.k === 'pct' ? '%' : t.k === 'dot' ? o.decimal : t.k === 'comma' ? ',' : '').join('')
  }
  const slash = toks.findIndex((t) => t.k === 'slash')
  if (slash >= 0) return renderFraction(toks, slash, abs, neg)
  const expAt = toks.findIndex((t) => t.k === 'exp')

  // percent and scaling commas, as a decimal shift
  let shift = 2 * toks.filter((t) => t.k === 'pct').length
  let lastPh = -1
  toks.forEach((t, i) => { if (t.k === 'ph' && (expAt < 0 || i < expAt)) lastPh = i })
  const commas = new Set<number>()     // comma tokens that are grouping or scaling, not literal
  let groupOn = false
  const dotAt = toks.findIndex((t, i) => t.k === 'dot' && (expAt < 0 || i < expAt))
  toks.forEach((t, i) => {
    if (t.k !== 'comma' || (expAt >= 0 && i > expAt)) return
    commas.add(i)
    if (i > lastPh) { shift -= 3; return }
    const intEnd = dotAt < 0 ? lastPh : dotAt
    const before = toks.slice(0, i).some((x) => x.k === 'ph')
    if (before && i < intEnd) groupOn = true
  })
  // trailing commas directly before the decimal point also scale: `#,##0,.0`
  // is rare enough that Excel's own reading — grouping — is kept above.

  const mantEnd = expAt < 0 ? toks.length : expAt
  const intPh: number[] = []
  const fracPh: number[] = []
  for (let i = 0; i < mantEnd; i++) {
    if (toks[i].k !== 'ph') continue
    if (dotAt >= 0 && i > dotAt) fracPh.push(i)
    else intPh.push(i)
  }
  const dp = Math.min(MAX_FRAC, fracPh.length)

  let exp = 0
  let r: { int: string; frac: string }
  if (expAt >= 0) {
    if (abs !== 0) {
      const p = Math.max(1, intPh.length)
      const eng = intPh.length > 1 && (toks[intPh[0]] as { v: string }).v === '#'
      const e0 = toDec(abs).e
      exp = eng ? Math.floor(e0 / p) * p : e0 - (p - 1)
      r = roundTo(abs, dp, -exp)
      if (r.int.length > p) {
        exp = eng ? exp + p : exp + 1
        r = roundTo(abs, dp, -exp)
      }
    } else r = { int: '0', frac: '0'.repeat(dp) }
  } else r = roundTo(abs, dp, shift)

  // integer digits; '' when the integer part is zero, so `#` prints nothing
  const intDigits = r.int === '0' ? '' : r.int
  const intOut = new Map<number, string>()
  if (groupOn) {
    let minZ = 0
    let seenZero = false
    for (const i of intPh) { const p = (toks[i] as { v: string }).v; if (p === '0') seenZero = true; if (seenZero && p !== '#') minZ++ }
    const padded = intDigits.padStart(minZ, '0')
    intPh.forEach((i, k) => intOut.set(i, k === 0 ? group3(padded, o.group) : ''))
  } else {
    const n = intPh.length
    for (let k = 0; k < n; k++) {
      const i = intPh[n - 1 - k]
      const p = (toks[i] as { v: string }).v
      const dIdx = intDigits.length - 1 - k
      let ch = dIdx >= 0 ? intDigits[dIdx] : p === '0' ? '0' : p === '?' ? ' ' : ''
      if (k === n - 1 && dIdx > 0) ch = intDigits.slice(0, dIdx) + ch
      intOut.set(i, ch)
    }
  }
  // fraction digits: trailing zeros fall away under `#` and turn to spaces under `?`
  const fracOut = new Map<number, string>()
  let trailing = true
  for (let k = fracPh.length - 1; k >= 0; k--) {
    const i = fracPh[k]
    const p = (toks[i] as { v: string }).v
    const ch = r.frac[k] ?? '0'
    if (trailing && ch === '0' && p !== '0') { fracOut.set(i, p === '?' ? ' ' : ''); continue }
    trailing = false
    fracOut.set(i, ch)
  }

  let out = ''
  const leadInt = intPh.length === 0 && intDigits ? intDigits : ''
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.k === 'lit') out += t.v
    else if (t.k === 'ph') {
      if (expAt >= 0 && i > expAt) continue
      out += intOut.get(i) ?? fracOut.get(i) ?? ''
    } else if (t.k === 'dot') {
      if (expAt >= 0 && i > expAt) out += o.decimal
      else if (i === dotAt) out += leadInt + o.decimal
      else out += '.'
    } else if (t.k === 'comma') { if (!commas.has(i)) out += ',' }
    else if (t.k === 'pct') out += '%'
    else if (t.k === 'exp') {
      const ePh = toks.slice(i + 1).filter((x) => x.k === 'ph') as Array<{ v: string }>
      const minE = ePh.filter((x) => x.v === '0').length
      out += `${'E'}${exp < 0 ? '-' : t.plus ? '+' : ''}${String(Math.abs(exp)).padStart(minE, '0')}`
    } else if (t.k === 'at') { /* a number in a text slot prints nothing there */ }
  }
  if (leadInt && dotAt < 0) out = leadInt + out
  return (neg ? '-' : '') + out
}

function renderFraction(toks: Tok[], slash: number, abs: number, neg: boolean): string {
  // numerator: the run of placeholders right before the slash
  let nStart = slash
  while (nStart > 0 && toks[nStart - 1].k === 'ph') nStart--
  const numPh = toks.slice(nStart, slash).map((t) => (t as { v: string }).v)
  const intPh: number[] = []
  for (let i = 0; i < nStart; i++) if (toks[i].k === 'ph') intPh.push(i)
  let denEnd = slash + 1
  let fixed: number | null = null
  const denPh: string[] = []
  if (toks[denEnd]?.k === 'den') { fixed = (toks[denEnd] as { v: number }).v; denEnd++ } else {
    while (denEnd < toks.length && toks[denEnd].k === 'ph') { denPh.push((toks[denEnd] as { v: string }).v); denEnd++ }
  }
  const hasInt = intPh.length > 0
  let whole = hasInt ? Math.floor(abs) : 0
  const f = hasInt ? abs - whole : abs
  let num: number
  let den: number
  if (fixed !== null) {
    den = fixed
    num = Math.floor(f * den + 0.5 + 1e-9)
  } else {
    const maxDen = Math.min(9999, 10 ** Math.min(4, denPh.length) - 1)
    let best = { n: Math.round(f), d: 1, err: Math.abs(f - Math.round(f)) }
    for (let d = 2; d <= maxDen && best.err > 1e-12; d++) {
      const n = Math.round(f * d)
      const err = Math.abs(f - n / d)
      if (err < best.err - 1e-15) best = { n, d, err }
    }
    num = best.n
    den = best.d
  }
  if (hasInt && num === den && den > 0) { whole++; num = 0 }
  const blankFrac = hasInt && num === 0
  // integer part
  let intStr = ''
  if (hasInt) {
    const digits = whole === 0 ? '' : String(whole)
    const n = intPh.length
    const parts: string[] = []
    for (let k = 0; k < n; k++) {
      const p = (toks[intPh[n - 1 - k]] as { v: string }).v
      const dIdx = digits.length - 1 - k
      let ch = dIdx >= 0 ? digits[dIdx] : p === '0' ? '0' : p === '?' ? ' ' : ''
      if (k === n - 1 && dIdx > 0) ch = digits.slice(0, dIdx) + ch
      parts.unshift(ch)
    }
    intStr = parts.join('')
    if (whole === 0 && num === 0) intStr = intStr || '0'
  }
  const pad = (s: string, ph: string[], left: boolean): string => {
    const width = ph.length
    if (s.length >= width) return s
    const fill = ph.includes('0') ? '0' : ph.includes('?') ? ' ' : ''
    if (!fill) return s
    return left ? s.padStart(width, fill) : s.padEnd(width, fill === '0' ? ' ' : fill)
  }
  let numStr = pad(String(num), numPh, true)
  let denStr = fixed !== null ? String(fixed) : pad(String(den), denPh, false)
  if (blankFrac) { numStr = ' '.repeat(numStr.length); denStr = ' '.repeat(denStr.length) }
  let out = ''
  let intDone = false
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (i >= nStart && i < denEnd) {
      if (i === nStart) out += numStr + (blankFrac ? ' ' : '/') + denStr
      continue
    }
    if (t.k === 'ph') { if (!intDone) { out += intStr; intDone = true } continue }
    if (t.k === 'lit') out += t.v
    else if (t.k === 'pct') out += '%'
  }
  return (neg && (whole !== 0 || num !== 0) ? '-' : '') + out
}

// --- dates and times -----------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Excel's 1900 calendar: serial 1 is 1900-01-01, 60 is the 29 February that never was. */
export function serialParts(serial: number): { y: number; mo: number; d: number; wd: number } {
  const day = Math.floor(serial)
  const wd = ((day % 7) + 6) % 7          // serial 1 is a Sunday in Excel's reckoning
  if (day === 0) return { y: 1900, mo: 1, d: 0, wd }
  if (day === 60) return { y: 1900, mo: 2, d: 29, wd }
  const base = day < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)
  const dt = new Date(base + day * 86_400_000)
  return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate(), wd }
}

/** Days since 1970-01-01 (dash's Temporal) as an Excel serial. */
export const serialOfDays = (days: number): number => days + 25569

function renderDate(s: Section, v: number, o: NumfmtOpts): string | null {
  if (!Number.isFinite(v) || v < 0 || v >= 2958466) return null    // Excel: ######
  const toks = s.toks
  const fd = toks.reduce((m, t) => t.k === 'fsec' ? Math.max(m, t.n) : m, 0)
  const unit = 10 ** fd
  const perDay = 86400 * unit
  const total = Math.round(v * perDay)            // positive, so half rounds up
  const day = Math.floor(total / perDay)
  const rem = total - day * perDay
  const secsAll = Math.floor(rem / unit)
  const frac = rem - secsAll * unit
  const h = Math.floor(secsAll / 3600)
  const mi = Math.floor((secsAll % 3600) / 60)
  const sec = secsAll % 60
  const p = serialParts(day)
  const twelve = toks.some((t) => t.k === 'date' && /^(am\/pm|a\/p)$/i.test(t.v))
  const months = o.names?.months ?? MONTHS
  const monthsShort = o.names?.monthsShort ?? months.map((m) => m.slice(0, 3))
  const days = o.names?.days ?? DAYS
  const daysShort = o.names?.daysShort ?? days.map((d) => d.slice(0, 3))
  const two = (n: number): string => String(n).padStart(2, '0')
  let out = ''
  toks.forEach((t, i) => {
    if (t.k === 'lit') { out += t.v; return }
    if (t.k === 'dot') { out += o.decimal ?? '.'; return }
    if (t.k === 'comma') { out += ','; return }
    if (t.k === 'pct') { out += '%'; return }
    if (t.k === 'ph') { out += t.v === '0' ? '0' : ''; return }
    if (t.k === 'fsec') { out += (o.decimal ?? '.') + String(frac).padStart(fd, '0').slice(0, t.n); return }
    if (t.k === 'elapsed') {
      const n = t.v[0] === 'h' ? Math.floor(total / (3600 * unit)) : t.v[0] === 'm' ? Math.floor(total / (60 * unit)) : Math.floor(total / unit)
      out += String(n).padStart(t.v.length, '0')
      return
    }
    if (t.k !== 'date') return
    const x = t.v
    const lx = x.toLowerCase()
    switch (lx[0]) {
      case 'y': out += lx.length <= 2 ? two(p.y % 100) : String(p.y).padStart(4, '0'); break
      case 'm':
        if (lx.length <= 2 && minuteAt(toks, i)) { out += lx.length === 2 ? two(mi) : String(mi); break }
        out += lx.length === 1 ? String(p.mo) : lx.length === 2 ? two(p.mo)
          : lx.length === 3 ? monthsShort[p.mo - 1] : lx.length === 5 ? months[p.mo - 1].slice(0, 1) : months[p.mo - 1]
        break
      case 'd':
        out += lx.length === 1 ? String(p.d) : lx.length === 2 ? two(p.d)
          : lx.length === 3 ? daysShort[p.wd] : days[p.wd]
        break
      case 'h': {
        const hh = twelve ? ((h + 11) % 12) + 1 : h
        out += lx.length >= 2 ? two(hh) : String(hh)
        break
      }
      case 's': out += lx.length >= 2 ? two(sec) : String(sec); break
      default: {
        const pm = h >= 12
        if (lx === 'a/p') out += pm ? (x[2] === 'p' ? 'p' : 'P') : (x[0] === 'a' ? 'a' : 'A')
        else out += pm ? (x[3] === 'p' ? 'pm' : 'PM') : (x[0] === 'a' ? 'am' : 'AM')
      }
    }
  })
  return out
}

// --- text ------------------------------------------------------------------------

function renderText(s: Section, v: string): string {
  return s.toks.map((t) => t.k === 'at' ? v : t.k === 'lit' ? t.v : t.k === 'dot' ? '.' : t.k === 'comma' ? ',' : t.k === 'pct' ? '%' : '').join('')
}

/** The text section, if the code has one: the 4th, or a lone section with `@`. */
function textSection(cp: Compiled): Section | null {
  if (cp.sections.length === 4) return cp.sections[3]
  const at = cp.sections.find((s) => s.text)
  return at ?? null
}

// --- the entry points --------------------------------------------------------------

/** Does the code have a section that prints a number (not a date/time)? */
export function isNumberCode(code: string): boolean {
  const cp = compile(code)
  return !!cp && cp.sections.some((s, i) => !s.date && (i < 3 || cp.sections.length < 4) &&
    s.toks.some((t) => t.k === 'ph' || t.k === 'general'))
}

/** Does the number `v` fall into a DATE/TIME section of this code? */
export function datePartFor(code: string, v: number): 'calendar' | 'clock' | null {
  const cp = compile(code)
  if (!cp) return null
  const p = pick(cp, v)
  if (!p || !p.s.date) return null
  const cal = p.s.toks.some((t) => t.k === 'date' && /^[yd]|^m{3,}/i.test(t.v)) ||
    p.s.toks.some((t, i) => t.k === 'date' && /^m{1,2}$/i.test(t.v) && !minuteAt(p.s.toks, i))
  return cal ? 'calendar' : 'clock'
}

function minuteAt(toks: Tok[], i: number): boolean {
  for (let j = i - 1; j >= 0; j--) {
    const x = toks[j]
    if (x.k === 'lit') continue
    if ((x.k === 'date' && /^h/i.test(x.v)) || (x.k === 'elapsed' && x.v[0] === 'h')) return true
    break
  }
  for (let j = i + 1; j < toks.length; j++) {
    const x = toks[j]
    if (x.k === 'lit') continue
    return (x.k === 'date' && /^s/i.test(x.v)) || (x.k === 'elapsed' && x.v[0] === 's')
  }
  return false
}

/** Does the code say anything at all — a placeholder, a date token, General, `@`? */
export function codePrints(code: string): boolean {
  const cp = compile(code)
  return !!cp && cp.sections.some((s) => s.prints)
}

/** Does the code carry a text section (`@`, or a fourth section)? */
export function hasTextSection(code: string): boolean {
  const cp = compile(code)
  return !!cp && textSection(cp) !== null
}

/**
 * Format a value under a code — Excel's `TEXT(value, code)` plus the colour
 * the section names. A number under a date/time section is read as Excel's
 * serial (format.ts decides whether dash wants that). `null` when Excel would
 * print `####` (a negative date, no section matching) or the code is refused.
 */
export function formatCode(v: number | string | boolean, code: string, opts: NumfmtOpts = {}): Shown | null {
  const cp = compile(code)
  if (!cp) return null
  const o = { decimal: opts.decimal ?? '.', group: opts.group ?? ',' }
  if (typeof v === 'boolean') v = v ? 'TRUE' : 'FALSE'
  if (typeof v === 'string') {
    const s = textSection(cp)
    if (!s) return { text: v }
    return withColor(renderText(s, v), s.color)
  }
  if (!Number.isFinite(v)) return null
  const p = pick(cp, v)
  if (!p) return null
  if (p.s.date) {
    // a date section shows the magnitude; a negative serial is ####
    const signedV = p.signed ? v : Math.abs(v)
    const t = renderDate(p.s, signedV, { ...opts, ...o })
    return t === null ? null : withColor(t, p.s.color)
  }
  return withColor(renderNumber(p.s, v, p.signed, o), p.s.color)
}

const withColor = (text: string, color: string | undefined): Shown => color ? { text, color } : { text }

/** The fixed palette, for tests and the panel. */
export const NUMFMT_COLORS = { named: NAMED, indexed: INDEXED } as const
