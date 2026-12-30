// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHICH FORMULAS COME TO THE SAME IN EXCEL AS HERE, told before the file is written. A list of what differs always lacks something
// ("1,50" is 1.5 here and 150 in an English Excel; a day is a text here and a number there; ROUND may lack an argument here), so this
// is the other list: a formula is made of parts named here, each used on the kind of value it is for, or it is not said to be safe.
// Nothing is turned from one kind into another: a text is never a number, a day is never a text.
//
// What else is kept track of, because the two part there:
//   · WHAT A SUBTRACTION LEAVES. 0.3-0.2-0.1 is 0 here; in Excel it is that only as the last step of a formula, and -0.00000000000000003
//     inside one. So such a difference may be shown, rounded, added to and multiplied, but nothing may be decided by it (`rough`).
//   · DAYS BEFORE MARCH 1900, which Excel counts otherwise (`low`, the earliest year a day can lie in).
//   · TEXTS THAT LOOK LIKE A TIME, which are compared as times here (`words` do not).
//   · Excel's limits: a formula that breaks one makes it offer to repair the file.
//
// It is about formulas of ONE row (`=B3*C3`), the calculated columns of a table. The caller also compares what they come to.

/** What a column holds in its cells, all of them: `mixed` is nothing that a formula may read. */
export type Holds = 'num' | 'text' | 'day' | 'bool' | 'mixed'
export interface Holding {
  holds: Holds
  /** an empty cell among them */
  gaps?: boolean
  /** numbers (or days): all whole */
  whole?: boolean
  /** the greatest of them, without its sign */
  most?: number
  /** days: the year of the first */
  low?: number
  /** texts: none looks like a number of a time or a day */
  words?: boolean
  /** texts of letters whose capitals are one letter each, in every country */
  cased?: boolean
  /** texts: so many letters has the longest */
  long?: number
}
interface Is extends Omit<Holding, 'holds' | 'gaps'> {
  t: Holds
  column?: boolean
  /** it, where it is written out */
  lit?: string
  rough?: boolean
  /** a column of days has an empty cell */
  gaps_?: boolean
  /** it was made with days */
  days?: boolean
  /** a number that is a year: not before this one */
  year?: number
}

class Unsure extends Error {}
const no = (): never => { throw new Unsure() }

// (without i and I: their capitals and small ones are others in Turkey)
const CASED = /^[\x20-\x48\x4a-\x68\x6a-\x7e\u00a1-\u00b4\u00b6-\u00de\u00e0-\u00fe]*$/
/** a sign between two digits that times, days and scores have */
const TIMELIKE = /\d\s*[-:/.,]\s*\d|^\s|\s$/
/** line breaks, tabs and what a file cannot hold, signs of two halves (LEN), and Excel's `_x000d_` */
const ODD_TEXT = /[^\S ]|[\u0000-\u001f\u007f-\u009f\ufffe\uffff]|[\ud800-\udfff]|_x[0-9a-f]{4}_/i
const LONG = 32_000, DEEP = 50, MANY = 200, LETTERS = 250
/** Excel takes 8,192 */
export const LONGEST_FORMULA = 8000
/** Excel's days are counted as ours from this year on */
const SURE = 1901
/** so far a small number moves a day, in years (as months) */
const SMALL = 120, MOVES = 20

/** `values` as they are in the file: days as numbers already, with `day` telling which. Empty ones say nothing. */
export function holdingOf(values: Iterable<{ v: unknown; day: boolean }>): Holding {
  let t: Holds | undefined, whole = true, words = true, cased = true, gaps = false, most = 0, least = Infinity, long = 0
  for (const { v, day } of values) {
    if (v === undefined || v === null || v === '') { gaps = true; continue }
    const is: Holds = typeof v === 'number' && Number.isFinite(v) && (v === 0 || Math.abs(v) > 1e-290) ? (day ? 'day' : 'num') : typeof v === 'boolean' ? 'bool' : typeof v === 'string' && !day && !ODD_TEXT.test(v) ? 'text' : 'mixed'
    if (is === 'mixed' || (t !== undefined && t !== is)) return { holds: 'mixed' }
    t = is
    if (typeof v === 'number') { if (!Number.isSafeInteger(v)) whole = false; most = Math.max(most, Math.abs(v)); least = Math.min(least, v) }
    if (typeof v === 'string') { if (!CASED.test(v)) cased = false; if (TIMELIKE.test(v)) words = false; long = Math.max(long, v.length) }
  }
  return { holds: t ?? 'num', gaps, whole, most, words, cased, long, ...(t === 'day' ? { low: least < 1 ? 0 : Math.floor(1899.99 + least / 365.25) } : {}) }
}

type Tok = { k: 'num' | 'str' | 'ref' | 'fn' | 'bool' | 'op'; s: string }
function lex(src: string): Tok[] {
  const out: Tok[] = [], re = /[ \n]*(?:(\d+(?:\.\d+)?)|"((?:[^"]|"")*)"|(\$?[A-Z]{1,3}\$?\d+)(?![\w.(])|(TRUE|FALSE)(?![\w.(])|([A-Z][A-Z0-9]*) *\(|(<=|>=|<>|[-+*/^&=<>%(),]))/giy
  const end = src.replace(/[ \n]+$/, '').length
  while (re.lastIndex < end) {
    const m = re.exec(src)
    if (!m) return no()
    if (m[1] !== undefined) { if (m[1].length > 15) no(); out.push({ k: 'num', s: m[1] }) }
    else if (m[2] !== undefined) { if (m[2].length > LETTERS) no(); out.push({ k: 'str', s: m[2].replace(/""/g, '"') }) }
    else if (m[3]) out.push({ k: 'ref', s: m[3].replace(/\$/g, '').toUpperCase() })
    else if (m[4]) out.push({ k: 'bool', s: m[4] })
    else if (m[5]) out.push({ k: 'fn', s: m[5].toUpperCase() })
    else out.push({ k: 'op', s: m[6] })
  }
  return out
}

const num = (more: Partial<Is> = {}): Is => ({ t: 'num', ...more })
/** a whole number up to 10^15, which is written the same everywhere (2.5 is "2,5" in a German Excel) */
const joins = (x: Is): boolean => x.t === 'text' || (x.t === 'num' && !!x.whole && (x.most ?? Infinity) < 1e15)
const small = (x: Is): boolean => x.t === 'num' && !!x.whole && (x.most ?? Infinity) <= 2 * SMALL
const sure = (x: Is): boolean => (x.low ?? 0) >= SURE
/** a day that is a column's own may be missing: that is an error here, and seen */
const readable = (x: Is): boolean => x.t === 'day' && !x.rough && sure(x)
const text = (long: number, more: Partial<Is> = {}): Is => (long > LONG ? no() : { t: 'text', long, ...more })

/** Is `src` (no `=`) safe, and what does it come to? null: not said to be. `column`: what the column of an address holds. */
export function comesTo(src: string, column: (address: string) => Holding | undefined): Holds | null {
  if (src.length > LONGEST_FORMULA) return null
  try {
    const l = lex(src)
    let p = 0, deep = 0
    const op = (...s: string[]): string | null => (l[p]?.k === 'op' && s.includes(l[p].s) ? l[p++].s : null), need = (s: string): void => { if (!op(s)) no() }
    const both = (a: Is, b: Is): boolean => !!a.days || !!b.days

    const compare = (): Is => {
      if (++deep > DEEP) no()
      let a = join()
      for (let o; (o = op('=', '<>', '<', '>', '<=', '>='));) {
        const b = join(), equal = o === '=' || o === '<>'
        // (is there anything in that cell?)
        const empty = equal && ((a.column && b.lit === '') || (b.column && a.lit === ''))
        if (!empty && (a.t !== b.t || a.rough || b.rough || !(a.t === 'num' || (a.t === 'day' && (a.column || sure(a)) && (b.column || sure(b))) || (a.t === 'text' && equal && a.words && b.words)))) no()
        a = { t: 'bool', days: both(a, b) }
      }
      deep--
      return a
    }
    const join = (): Is => {
      let a = sum()
      while (op('&')) { const b = sum(); if (!joins(a) || !joins(b)) no(); a = text((a.long ?? 16) + (b.long ?? 16), { cased: a.cased !== false && b.cased !== false, days: both(a, b) }) }
      return a
    }
    const sum = (): Is => {
      let a = product()
      for (let o; (o = op('+', '-'));) {
        const b = product(), days = both(a, b), whole = !!a.whole && !!b.whole, rough = !whole, most = (a.most ?? Infinity) + (b.most ?? Infinity)
        if (whole && most > 1e15) no()
        if (a.t === 'num' && b.t === 'num') {
          const by = b.lit !== undefined && small(b) ? Number(b.lit) : undefined
          a = num({ whole, rough, most, days, ...(a.year !== undefined && by !== undefined ? { year: o === '+' ? a.year : a.year - by } : {}) })
        } else if ((a.t === 'day' && b.t === 'num') || (o === '+' && a.t === 'num' && b.t === 'day')) {
          const d = a.t === 'day' ? a : b, n = a.t === 'day' ? b : a
          a = { t: 'day', days: true, whole, rough, most, low: small(n) && !(d.column && d.gaps_) ? (d.low ?? 0) - 1 : 0 }
        } else if (o === '-' && a.t === 'day' && b.t === 'day' && (a.column || sure(a)) && (b.column || sure(b))) a = num({ whole, rough, most: Math.max(a.most ?? Infinity, b.most ?? Infinity), days: true })
        else no()
      }
      return a
    }
    const product = (): Is => {
      let a = power()
      for (let o; (o = op('*', '/'));) {
        const b = power()
        if (a.t !== 'num' || b.t !== 'num' || (o === '/' && b.rough)) no()
        const most = o === '*' ? (a.most ?? Infinity) * (b.most ?? Infinity) : Number(b.lit) >= 1 ? a.most ?? Infinity : Infinity, whole = o === '*' && !!a.whole && !!b.whole && most < 1e15
        a = num({ whole, rough: !!a.rough || !!b.rough, days: both(a, b), most })
      }
      return a
    }
    const raised = (a: Is, b: Is): Is => (a.t === 'num' && b.t === 'num' && !a.rough && b.whole ? num({ days: both(a, b) }) : no())
    const power = (): Is => { let a = signed(); while (op('^')) a = raised(a, signed()); return a }
    const signed = (): Is => {
      if (op('-', '+')) { if (++deep > DEEP) no(); const a = signed(); deep--; return a.t === 'num' ? num({ whole: a.whole, rough: a.rough, most: a.most, days: a.days }) : no() }
      let a = one()
      while (op('%')) { if (a.t !== 'num') no(); a = num({ rough: a.rough, days: a.days }) }
      return a
    }
    const one = (): Is => {
      const x = l[p++]
      if (!x) return no()
      if (x.k === 'num') { const v = Number(x.s), whole = /^\d+$/.test(x.s); return num({ lit: x.s, whole, most: v, ...(whole && v >= SURE && v <= 9999 ? { year: v } : {}) }) }
      if (x.k === 'str') return ODD_TEXT.test(x.s) ? no() : text(x.s.length, { lit: x.s, cased: CASED.test(x.s), words: !TIMELIKE.test(x.s) })
      if (x.k === 'bool') return { t: 'bool' }
      if (x.k === 'ref') { const c = column(x.s); if (!c || c.holds === 'mixed') return no(); const { holds, gaps, ...rest } = c; return { ...rest, t: holds, column: true, gaps_: !!gaps, days: holds === 'day' } }
      if (x.k === 'fn') {
        const args: Is[] = []
        if (!op(')')) { do args.push(compare()); while (op(',')); need(')') }
        if (args.length > MANY) no()
        return { ...call(x.s, args), days: args.some((a) => a.days) || x.s === 'DATE' }
      }
      if (x.s !== '(') return no()
      const a = compare()
      need(')')
      return { ...a, column: false, lit: undefined, ...(a.gaps_ && a.t === 'day' ? { low: 0 } : {}) }
    }

    const call = (name: string, a: Is[]): Is => {
      const n = a.length, are = (...t: Holds[]): boolean => n === t.length && a.every((x, i) => x.t === t[i]), every = (...t: Holds[]): boolean => n > 0 && a.every((x) => t.includes(x.t)), fine = a.every((x) => !x.rough)
      const rough = !fine, of = (most: number): Is => num({ whole: true, most }), long = a[0]?.long ?? 0, cased = a[0]?.cased, words = a[0]?.words
      // (a day out of several: any may be the missing one)
      const low = (l: Is[]): number => Math.min(...l.map((x) => (x.gaps_ ? 0 : x.low ?? 0)))
      switch (name) {
        case 'ABS': return are('num') ? num({ whole: a[0].whole, most: a[0].most, rough }) : no()
        case 'SQRT': return are('num') && fine ? num() : no()
        case 'SIGN': return are('num') && fine ? of(1) : no()
        case 'INT': return are('num') && fine ? num({ whole: true, most: (a[0].most ?? Infinity) + 1 }) : no()
        // (to the nearest, a rest of the seventeenth digit is lost; away from it, it counts)
        case 'ROUND': return are('num', 'num') && a[1].whole && small(a[1]) ? num({ rough: false }) : no()
        case 'ROUNDUP': case 'ROUNDDOWN': return are('num', 'num') && fine && small(a[1]) ? num({ whole: a[1].lit === '0', most: a[0].most }) : no()
        // (what is cut off a product is decided by its last digit)
        case 'TRUNC': return (are('num') || (are('num', 'num') && small(a[1]))) && fine && (a[0].column || a[0].whole) ? num({ whole: n === 1 || a[1].lit === '0', most: a[0].most }) : no()
        case 'EVEN': case 'ODD': return are('num') && a[0].whole ? of((a[0].most ?? Infinity) + 1) : no()
        // (what they say of an empty cell is not the same everywhere)
        case 'ISODD': case 'ISEVEN': return are('num') && a[0].whole && !a[0].gaps_ && (a[0].most ?? Infinity) <= 1e8 ? { t: 'bool' } : no()
        case 'QUOTIENT': return are('num', 'num') && a[0].whole && (a[0].most ?? Infinity) <= 1e13 && a[1].lit !== undefined && a[1].whole && Number(a[1].lit) >= 1 ? of(a[0].most ?? Infinity) : no()
        // (alike but for the last digit)
        case 'SIN': case 'COS': case 'TAN': return are('num') && fine && (a[0].most ?? Infinity) <= 1e6 ? num({ rough: true }) : no()
        case 'RADIANS': case 'DEGREES': case 'LOG': return are('num') && fine ? num({ rough: true }) : no()
        case 'SUMSQ': return every('num') ? num({ rough: true }) : no()
        case 'EXACT': return are('text', 'text') ? { t: 'bool' } : no()
        // (Excel gives up where the number is some hundred million times the other)
        case 'MOD': return are('num', 'num') && fine && (a[0].most ?? Infinity) <= 1e8 && a[1].lit !== undefined && a[1].whole && Number(a[1].lit) >= 1 ? num({ whole: a[0].whole, most: a[1].most }) : no()
        case 'POWER': return n === 2 ? raised(a[0], a[1]) : no()
        case 'SUM': case 'AVERAGE': return every('num') ? num({ rough: true }) : no()
        case 'MIN': case 'MAX': return every('num') ? num({ whole: a.every((x) => x.whole), most: Math.max(...a.map((x) => x.most ?? Infinity)), rough }) : every('day') ? { t: 'day', low: low(a), rough, whole: a.every((x) => x.whole) } : no()
        case 'AND': case 'OR': return every('bool') ? { t: 'bool' } : no()
        case 'NOT': return are('bool') ? { t: 'bool' } : no()
        case 'IF': {
          if (n < 2 || n > 3 || !['bool', 'num'].includes(a[0].t) || a[0].rough) return no()
          const [, x, y] = a
          return y && x.t === y.t
            ? { t: x.t, whole: !!x.whole && !!y.whole, most: Math.max(x.most ?? Infinity, y.most ?? Infinity), rough: !!x.rough || !!y.rough, cased: !!x.cased && !!y.cased, words: !!x.words && !!y.words, long: Math.max(x.long ?? 0, y.long ?? 0), low: low([x, y]) }
            : { t: 'mixed' }
        }
        // (an error over days here may be none there: the year of an empty cell)
        case 'IFERROR': return n === 2 && !a[0].days ? (a[0].t === a[1].t ? { t: a[0].t, rough, long: Math.max(long, a[1].long ?? 0) } : { t: 'mixed' }) : no()
        case 'YEAR': return are('day') && readable(a[0]) ? num({ whole: true, most: 9999, year: a[0].low }) : no()
        case 'MONTH': case 'DAY': return are('day') && readable(a[0]) ? of(31) : no()
        case 'HOUR': case 'MINUTE': case 'SECOND': return are('day') && a[0].column ? of(60) : no()
        case 'WEEKDAY': return (are('day') || (are('day', 'num') && /^[123]$/.test(a[1].lit ?? ''))) && readable(a[0]) ? of(7) : no()
        case 'EDATE': case 'EOMONTH': return are('day', 'num') && readable(a[0]) && small(a[1]) ? { t: 'day', whole: true, low: (a[0].low ?? 0) - MOVES } : no()
        case 'DATE': return are('num', 'num', 'num') && a[0].year !== undefined && a[0].year - MOVES - 1 >= SURE && small(a[1]) && small(a[2]) ? { t: 'day', whole: true, low: a[0].year - MOVES - 1 } : no()
        case 'DATEDIF': return are('day', 'day', 'text') && readable(a[0]) && readable(a[1]) && !a[0].gaps_ && !a[1].gaps_ && a[0].whole && a[1].whole && /^(?:y|m|d|ym)$/i.test(a[2].lit ?? '') ? of(4e6) : no()
        case 'LEN': return are('text') ? of(LONG) : no()
        case 'LEFT': case 'RIGHT': return are('text') || (are('text', 'num') && fine) ? text(long, { cased, words }) : no()
        case 'MID': return are('text', 'num', 'num') && fine ? text(long, { cased, words }) : no()
        case 'TRIM': return are('text') ? text(long, { cased, words }) : no()
        case 'UPPER': case 'LOWER': return are('text') && cased ? text(long, { cased, words }) : no()
        case 'CONCATENATE': case 'CONCAT': return n > 0 && a.every(joins) ? text(a.reduce((k, x) => k + (x.long ?? 16), 0), { cased: a.every((x) => x.cased !== false) }) : no()
        case 'SUBSTITUTE': return are('text', 'text', 'text') ? text((long + 1) * Math.max(1, a[2].long ?? 0), { cased: cased && a[2].cased }) : no()
        case 'FIND': return are('text', 'text') && !!a[0].lit ? of(LONG) : no()
        case 'SEARCH': return are('text', 'text') && /^[^*?~]+$/.test(a[0].lit ?? '') && a[0].cased && a[1].cased ? of(LONG) : no()
        case 'ISNUMBER': return are('num') && !a[0].column ? { t: 'bool' } : no()
        case 'ISBLANK': return n === 1 && a[0].column ? { t: 'bool' } : no()
        // (points, commas and the letters of a day are other ones in other languages of Excel)
        case 'TEXT': return are('num', 'text') && joins(a[0]) && /^0{1,15}%?$/.test(a[1].lit ?? '') ? text(24, { cased: true }) : no()
        default: return no()
      }
    }

    const all = compare()
    return p === l.length ? all.t : null
  } catch (e) {
    if (e instanceof Unsure) return null
    throw e
  }
}
