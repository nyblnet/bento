// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Excel's rules for a VALUE, on their own: what day number a date is, when two values are
// the same, which comes first, how a number rounds, and which cells a criterion like
// `">=5"` or `"*es"` means. formula.ts asks here, so that `=`, COUNTIF, MATCH and SORT
// cannot each have an opinion.
//
// No errors and no arrays: those are formula.ts's.

import { dateFromParts, readTemporal, writeTemporal, type Temporal } from './datetime.ts'
import { inferColumn, readEntryNumber } from './import.ts'
import { serialOfDays } from './numfmt.ts'

// --- dates as numbers --------------------------------------------------------

/** Excel's day number of a moment (46085 is 4 March 2026); of a time, its part of a day. */
export const serialOf = (t: Temporal): number => { if (t.kind === 'time') return t.days; const n = serialOfDays(t.days); return n < 61 ? n - 1 : n } // (Excel's 1900 had a 29 February)

/** What a value is as a NUMBER in a range: a number, or a date or time as Excel counts
 *  it. Text, however it looks, and TRUE/FALSE are not numbers there. */
export function numberIn(v: unknown): number | null {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return null
  const t = readTemporal(v)
  return t ? serialOf(t) : null
}

export type Kind = 'number' | 'time' | 'moment'
/** A number worked out from moments, as the moment it is: an average of dates is a date. */
export function asKind(n: number, kind: Kind): number | string {
  if (kind === 'time' && n >= 0 && n < 1) return writeTemporal({ kind: 'time', days: n })
  if (kind !== 'moment' || !(n >= 0 && n < 2_958_466)) return n
  const days = momentOf(n)!.days
  if (n < 1) return writeTemporal({ kind: 'time', days: n })
  return writeTemporal({ kind: Math.abs(days - Math.round(days)) < 1 / 172_800 ? 'date' : 'datetime', days: Math.abs(days - Math.round(days)) < 1 / 172_800 ? Math.round(days) : days })
}
export const kindOf = (v: unknown): Kind => {
  const t = typeof v === 'string' ? readTemporal(v) : null
  return !t ? 'number' : t.kind === 'time' ? 'time' : 'moment'
}

/** A day number as the moment, for YEAR(45000). Excel's 1900 had a 29 February, so its
 *  first two months are a day out from everybody else's. */
export function momentOf(n: number): Temporal | null {
  if (!(n >= 0 && n < 2_958_466)) return null
  if (n < 1) return { kind: 'time', days: n }
  const days = n - serialOfDays(0) + (n < 60 ? 1 : 0)
  return { kind: Number.isInteger(n) ? 'date' : 'datetime', days }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** A date (and time) as text a person or another program writes: `22-May-2011`,
 *  `May 22, 2011 6:35 AM`, `2011/02/23`, and `22/5/2011`, whose day cannot be a month. Null
 *  for what is not one, and for `3/4/2026`, which is two. */
export function readMoment(s: string): Temporal | null {
  const direct = readTemporal(s)
  if (direct) return direct
  if (s.length > 60) return null
  const m = /^(.*?)[ T,]*\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?$/i.exec(s.trim())
  let time = 0, rest = s.trim()
  if (m) {
    let h = Number(m[2])
    if (m[5]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/^p/i.test(m[5]) ? 12 : 0) }
    if (h > 23 || Number(m[3]) > 59 || Number(m[4] ?? 0) > 59) return null
    time = (h * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) / 86_400
    rest = m[1].trim()
    if (!rest) return { kind: 'time', days: time }
  }
  const at = (y: string, mo: number, d: string): Temporal | null => {
    const yy = y.length <= 2 ? Number(y) + (Number(y) < 30 ? 2000 : 1900) : Number(y)
    const day = mo >= 1 && mo <= 12 && Number(d) >= 1 && Number(d) <= 31 ? dateFromParts(yy, mo, Number(d)) : null
    if (day === null || new Date(day * 86_400_000).getUTCMonth() !== mo - 1) return null
    return m ? { kind: 'datetime', days: day + time } : { kind: 'date', days: day }
  }
  let d = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(rest)
  if (d) return at(d[1], Number(d[2]), d[3])
  const month = (w: string): number => { const i = MONTHS.indexOf(w.slice(0, 3).toLowerCase()); return i + 1 }
  d = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?[ ,-]+(\d{4}|\d{2})$/.exec(rest)
  if (d) return at(d[3], month(d[2]), d[1])
  d = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(rest)
  if (d) return at(d[3], month(d[1]), d[2])
  d = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(rest)
  if (!d) return null
  const inf = inferColumn([rest])
  if (inf.type !== 'date' || inf.ambiguous) return null
  return Number(d[1]) > 12 ? at(d[3], Number(d[2]), d[1]) : at(d[3], Number(d[1]), d[2])
}
/** A date written so that it is two different days. */
export const isTwoDays = (s: string): boolean => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(s.trim()) && readMoment(s) === null && !!inferColumn([s.trim()]).ambiguous

// --- numbers -----------------------------------------------------------------

/** 15 digits, as Excel keeps and compares them. */
export const digits15 = (n: number): number => (Number.isInteger(n) && Math.abs(n) < 1e15 ? n : Number(n.toPrecision(15)))

export const sameNumber = (a: number, b: number): boolean =>
  a === b || (Math.abs(a - b) <= Math.abs(a) * 1e-14 && digits15(a) === digits15(b))

/** What is left when a sum cancels out is nothing: `0.3-0.2-0.1` is 0. */
export const settled = (r: number, a: number, b: number): number =>
  (r !== 0 && Math.abs(r) < 8.9e-16 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : r)

/** A number in text (`&`, LEN, LEFT): at most 15 digits, so 0.1+0.2 reads 0.3. */
export function numberText(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  const s = String(Number.isInteger(n) && Math.abs(n) < 1e15 ? n : digits15(n))
  return s.includes('e') ? s.replace(/e([+-])(\d+)/, (_, sign: string, d: string) => `E${sign}${d.padStart(2, '0')}`) : s
}

/** Move the decimal point, by the digits and not by a multiplication that adds some. */
const shift = (x: number, by: number): number => { const [m, e] = String(x).split('e'); return Number(`${m}e${Number(e ?? 0) + by}`) }

/** ROUND ('half', away from zero), ROUNDUP ('up', away from zero), ROUNDDOWN ('down'). */
export function roundAt(x: number, dp: number, how: 'half' | 'up' | 'down'): number {
  if (!Number.isFinite(x) || x === 0 || (dp >= 0 && Number.isInteger(x))) return x
  const d = Math.max(-400, Math.min(400, Math.trunc(dp)))
  const a = shift(digits15(Math.abs(x)), d)
  const k = !Number.isFinite(a) ? a : how === 'half' ? Math.floor(a + 0.5) : how === 'up' ? Math.ceil(a) : Math.floor(a)
  if (!Number.isFinite(k)) return x
  const r = shift(k, -d)
  return r === 0 ? 0 : x < 0 ? -r : r
}

/** The multiple of `m` at (or, 'up'/'down', next to) `x`: CEILING, FLOOR. */
export function multipleOf(x: number, m: number, how: 'up' | 'down'): number {
  const q = digits15(x / m), k = how === 'up' ? Math.ceil(q) : Math.floor(q)
  const r = digits15(k * m)
  return r === 0 ? 0 : r
}

// --- order -------------------------------------------------------------------

const PLAIN = /^[a-z0-9 ]*$/
let collator: Intl.Collator | undefined
/** Text in order, capitals ignored; the same on every machine. */
export function compareText(x: string, y: string): number {
  const a = x.toLowerCase(), b = y.toLowerCase()
  if (a === b) return 0
  if (PLAIN.test(a) && PLAIN.test(b)) return a < b ? -1 : 1
  return (collator ??= new Intl.Collator('en', { sensitivity: 'accent' })).compare(a, b) || (a < b ? -1 : 1)
}

const rank = (v: unknown): number => (typeof v === 'number' ? 0 : typeof v === 'boolean' ? 2 : typeof v === 'string' ? (numberIn(v) !== null ? 0 : 1) : -1)

/**
 * Two values in Excel's order, for `=`, `<` and the rest: every number before every text
 * before FALSE before TRUE, whatever they look like, so `1="1"` is FALSE. A blank is what
 * the other side needs it to be: 0, "" or FALSE.
 */
export function compareValues(x: unknown, y: unknown): number {
  let a = rank(x), b = rank(y)
  if (a < 0 && b < 0) return 0
  if (a < 0) { x = b === 0 ? 0 : b === 1 ? '' : false; a = b }
  if (b < 0) { y = a === 0 ? 0 : a === 1 ? '' : false; b = a }
  if (a !== b) return a < b ? -1 : 1
  if (a === 1) return compareText(x as string, y as string)
  if (a === 2) return Number(x) - Number(y)
  const m = numberIn(x)!, n = numberIn(y)!
  // (two times a rounding apart are one time)
  if (sameNumber(m, n) || ((typeof x === 'string' || typeof y === 'string') && Math.abs(m - n) < 1 / 172_800)) return 0
  return m < n ? -1 : 1
}

// --- wildcards ---------------------------------------------------------------

type Glob = Array<string | 1 | 2> // a character, one of any, any run
/** `?` one character, `*` any run, `~` before either for itself. */
export function globOf(pattern: string): Glob {
  const out: Glob = []
  const p = pattern.toLowerCase()
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '~' && i + 1 < p.length && '~?*'.includes(p[i + 1])) out.push(p[++i])
    else if (c === '*') { if (out[out.length - 1] !== 2) out.push(2) } else out.push(c === '?' ? 1 : c)
  }
  return out
}
export const hasWild = (s: string): boolean => /[*?~]/.test(s)

/** Does the pattern match from `from`: to the end, or (`whole` false) as far as it goes?
 *  Steps back only to the last `*`, so no pattern can make it slow. */
export function globAt(g: Glob, text: string, from = 0, whole = true): boolean {
  let i = from, j = 0, star = -1, mark = 0
  for (;;) {
    if (j === g.length) { if (!whole || i === text.length) return true } else if (g[j] === 2) { star = ++j; mark = i; continue } else if (i < text.length && (g[j] === 1 || g[j] === text[i])) { i++; j++; continue }
    if (star < 0 || mark >= text.length) return false
    j = star; i = ++mark
  }
}
/** Where the pattern first occurs in `text` at or after `from`, or -1. */
export function globFind(g: Glob, text: string, from: number): number {
  const s = text.toLowerCase()
  // up to its first `*`, where it can start; after that, whether the rest follows at all.
  // (If it does not follow the first place it could start, it follows no later one.)
  const star = g.indexOf(2), head = star < 0 ? g : g.slice(0, star), rest = star < 0 ? null : g.slice(star)
  const first = head.length && typeof head[0] === 'string' ? head[0] : null
  for (let i = from; i <= s.length; i++) {
    if (first !== null) { i = s.indexOf(first, i); if (i < 0) return -1 }
    if (globAt(head, s, i, false)) return !rest || globAt(rest, s, i + head.length, false) ? i : -1
  }
  return -1
}

// --- criteria ----------------------------------------------------------------

/** What makes two cells equal to a criterion: a number and a text that is that number are. */
export function criterionKey(v: unknown): string {
  if (v === null || v === undefined) return 'e'
  if (typeof v === 'number') return `n${digits15(v)}`
  if (typeof v === 'boolean') return `b${v}`
  if (typeof v !== 'string') return 'x'
  if (v === '') return 'e'
  const n = textNumber(v)
  return n !== null ? `n${digits15(n)}` : `t${v.toLowerCase()}`
}
/** A text that is a number, as a criterion reads one. One of more than 15 digits is a card
 *  or a serial number: read as a number, two different ones would be the same. */
function textNumber(s: string): number | null {
  const c = s.charCodeAt(0)
  if (c > 57 && c < 128) return null // (starts with a letter: not worth reading)
  const t = readTemporal(s)
  if (t) return serialOf(t)
  if ((s.match(/\d/g)?.length ?? 0) > 15) return null
  return readEntryNumber(s, { prefer: '.' })?.n ?? null
}

export interface Criterion {
  test: (v: unknown) => boolean
  /** set when it means exactly the cells of this `criterionKey` */
  key?: string
  /** set when it means every cell but those */
  but?: string
  /** set when it means the numbers on one side of `n` */
  than?: { op: string; n: number }
}

/**
 * A criterion of COUNTIF and its family. `errorOf` gives an error value's code, since a
 * criterion can ask for "#N/A". A string means the date it cannot decide on is refused.
 */
export function criterionOf(crit: unknown, errorOf: (v: unknown) => string | null): Criterion | string {
  const equal = (key: string): Criterion => ({ key, test: (v) => errorOf(v) === null && criterionKey(v) === key })
  if (crit === null || crit === undefined) return equal('n0')
  if (typeof crit !== 'string') return equal(criterionKey(crit))
  const m = /^(<=|>=|<>|<|>|=)([^]*)$/.exec(crit)
  const op = m?.[1] ?? '', rest = m ? m[2] : crit
  const not = (c: Criterion): Criterion => ({ but: c.key, test: (v) => !c.test(v) })
  if (rest === '') {
    if (op === '=') return { test: (v) => v === null || v === undefined }
    if (op === '<>') return { test: (v) => v !== null && v !== undefined }
    return op === '' ? { test: (v) => v === null || v === undefined || v === '' } : { test: () => false }
  }
  const eq = op === '' || op === '=' || op === '<>'
  const word = /^(true|false)$/i.exec(rest.trim())
  const n = textNumber(rest.trim()) ?? (() => { const t = readMoment(rest); return t ? serialOf(t) : null })()
  if (eq) {
    let c: Criterion
    if (word) c = equal(`b${rest.trim().toLowerCase()}`)
    else if (n !== null) c = equal(`n${digits15(n)}`)
    else if (/^#[A-Z/0]+[!?A]$/i.test(rest)) { const code = rest.toUpperCase(); c = { test: (v) => errorOf(v) === code } }
    else if (hasWild(rest)) { const g = globOf(rest); c = { test: (v) => typeof v === 'string' && v !== '' && globAt(g, v.toLowerCase()) && numberIn(v) === null } } // a date is a number
    else c = equal(`t${rest.toLowerCase()}`)
    return op === '<>' ? not(c) : c
  }
  const hit = (d: number): boolean => (op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0)
  if (n !== null) return { than: { op, n }, test: (v) => { const x = numberIn(v); return x !== null && hit(sameNumber(x, n) ? 0 : x - n) } }
  if (word) { const b = word[1].toLowerCase() === 'true'; return { test: (v) => typeof v === 'boolean' && hit(Number(v) - Number(b)) } }
  if (isTwoDays(rest)) return rest.trim()
  return { test: (v) => typeof v === 'string' && v !== '' && numberIn(v) === null && hit(compareText(v, rest)) }
}
