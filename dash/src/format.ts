// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Turning a stored value into the string a reader sees.
//
// THE LINE THIS FILE DRAWS, because PLATFORM §8 does not draw it yet:
//
//   The number FORMAT is DOCUMENT data — the author chose two decimal places
//   and a pound sign, and everyone who opens the file must see the same thing,
//   or two people reading one board disagree about what it says.
//
//   The GROUPING and DECIMAL GLYPHS are VIEWER chrome, the same rule locale
//   already follows everywhere else in Bento. A German reader of a British
//   author's workbook should see 1.234,50 for the value the author formatted
//   as #,##0.00 — same number, same precision, their own separators.
//
// So the format string says WHAT to show and the viewer's locale says HOW to
// punctuate it. Getting this backwards either freezes one reader's separators
// into everyone else's file, or lets the author's chosen precision drift.

import type { Column, ColumnKind, ColumnType } from './model.ts'
import { intlLocale } from './i18n.ts'
import { readTemporal, formatTemporal, isTemporalPattern, isTimeOnlyPattern, names } from './datetime.ts'
import { formatCode, datePartFor, codePrints, hasTextSection, serialOfDays, type NumfmtOpts, type Shown, generalIn } from './numfmt.ts'

/**
 * Viewer-scoped, never in the document.
 *
 * PULLED, not pushed. This used to be a module variable somebody had to
 * remember to set, and nobody ever did: it stayed `undefined` for the life of
 * the app, `Intl` fell through to the browser, and choosing French in About
 * gave French chrome above English-punctuated numbers. Pushing it from the
 * language picker would have fixed that one call site and left the next one —
 * `window.bento.i18n.setLocale` reaches the kernel directly and never passes
 * through the app's facade at all. Asking at format time cannot go out of step
 * with the answer.
 *
 * The override survives for tests, which need a locale without a global.
 */
let viewerLocale: string | undefined

export const setViewerLocale = (l: string | undefined): void => { viewerLocale = l }

const forNumbers = (): string | undefined => viewerLocale ?? intlLocale()
/** How somebody WRITES what dash reads (days, digits in groups): dash's own language, and of it the browser's country, as 3/4 is a day in
 *  April in Britain and one in March in America. Where dash has no such language and shows English for it, the browser's own. */
const OWN = new Set(['en', 'de', 'es', 'fr', 'it', 'ja', 'pt', 'zh'])
function forReading(): string | undefined {
  if (viewerLocale) return viewerLocale
  const own = intlLocale(), nav = typeof navigator !== 'undefined' ? navigator.language : undefined, base = (l: string): string => l.split('-')[0].toLowerCase()
  if (!nav || own === nav) return own
  try { new Intl.Locale(nav) } catch { return own }
  return base(own) === base(nav) || (base(own) === 'en' && !OWN.has(base(nav))) ? nav : own
}
/** What of the person looking a formula can read: how they write numbers, and where their clock is. */
export const viewerKey = (): string => `${forNumbers() ?? ''} ${new Date(2026, 0, 1).getTimezoneOffset()} ${new Date(2026, 6, 1).getTimezoneOffset()}`

/**
 * The VIEWER's decimal separator — '.' or ','. What a typist means by `1,234`
 * (import.ts `readEntryNumber` asks this to break a tie only a single value
 * can have), and the separator the formula bar writes a number back with, so
 * that what it shows is what the same person would type to get it again.
 */
export function viewerDecimal(): '.' | ',' {
  // (asked for every number that is drawn, and each answer makes a formatter)
  const l = forNumbers() ?? ''
  if (decimalOf?.l === l) return decimalOf.is
  let is: '.' | ',' = '.'
  try { if (new Intl.NumberFormat(l || undefined).formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ',') is = ',' } catch { /* the point */ }
  decimalOf = { l, is }
  return is
}
let decimalOf: { l: string; is: '.' | ',' } | null = null

/** `1 200,50`: digits in groups of three with a space between, where the viewer's language writes them so (French, Polish, Swedish…), be
 *  it a plain, a no-break or a narrow one. The text without them, or null when it is no such number. */
export function spacedNumber(text: string): string | null {
  if (!/^[^\d]*[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:,\d+)?[^\d]*$/.test(text)) return null
  try {
    const by = new Intl.NumberFormat(forReading()).formatToParts(1234567).find((p) => p.type === 'group')?.value
    return by && /^\s$/.test(by) ? text.replace(/(\d)[ \u00a0\u202f](?=\d{3})/g, '$1') : null
  } catch { return null }
}
/** Does the viewer's language write the day before the month? */
export function dayFirst(): boolean {
  try { const l = new Intl.DateTimeFormat(forReading(), { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(0).map((p) => p.type); return l.indexOf('day') < l.indexOf('month') } catch { return false }
}

/** (made once: Find asks this of every number of a sheet) */
const typing = new Map<string, Intl.NumberFormat>()
/**
 * A number written the way a person would TYPE it, in the viewer's own
 * separators: no grouping, as many digits as the value needs (15 significant,
 * or 17 when 15 would not read back as the same double), and at least `minDp`
 * decimals. The formula bar's half of "show what was entered".
 */
export function typedNumber(n: number, minDp = 0): string {
  let digits = 15
  if (Number(n.toPrecision(15)) !== n) digits = 17
  const fmt = (sig: number) => {
    const key = `${forNumbers() ?? ''}|${sig}`
    let f = typing.get(key)
    if (!f) typing.set(key, f = new Intl.NumberFormat(forNumbers(), { useGrouping: false, maximumSignificantDigits: sig }))
    return f.format(n)
  }
  let out = fmt(digits)
  if (minDp > 0) {
    // pad to the format's decimals: `$300.5` under `$#,##0.00` reads `$300.50`
    const dec = viewerDecimal()
    const at = out.indexOf(dec)
    const have = at < 0 ? 0 : out.length - at - 1
    if (have < minDp) out = (at < 0 ? out + dec : out) + '0'.repeat(minDp - have)
  }
  return out
}

// ═══ FULL EXCEL CODES ═════════════════════════════════════════════════════
//
// numfmt.ts is the Excel format-code engine — sections, conditions, colours,
// scaling, fractions, exponents, elapsed time. Every NUMBER shown under a code
// goes through it, so a column, a cell and TEXT() print one answer. The two
// things this file adds are its own rules: the glyphs and names are the
// VIEWER's, and a number under a CALENDAR pattern is not read as a serial
// (dash keeps a date as a date — datetime.ts). `readPattern` survives for the
// panel's preset round trip and for the one case the engine is not asked:
// a percent COLUMN whose pattern carries no `%`.

const optsCache = new Map<string, NumfmtOpts>()
function engineOpts(): NumfmtOpts {
  const loc = forNumbers() ?? ''
  const hit = optsCache.get(loc)
  if (hit) return hit
  let group = ','
  try {
    group = new Intl.NumberFormat(loc || undefined).formatToParts(1234567.5).find((p) => p.type === 'group')?.value ?? ','
  } catch { /* the default */ }
  const l = loc || undefined
  const o: NumfmtOpts = {
    decimal: viewerDecimal(),
    group,
    names: {
      months: names(l, 'month', 'long'), monthsShort: names(l, 'month', 'short'),
      days: names(l, 'weekday', 'long'), daysShort: names(l, 'weekday', 'short'),
    },
  }
  optsCache.set(loc, o)
  return o
}

/**
 * A value under a full Excel code — text and the section's colour — or null
 * when the engine is not the one to answer: no code, a code that prints
 * nothing, a NUMBER under a calendar pattern (no serials), a date under a
 * number code, or text with no text section to put it in.
 */
export function shownCode(v: unknown, fmt: unknown): Shown | null {
  if (typeof fmt !== 'string' || !fmt || !codePrints(fmt)) return null
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null
    // less than no time: -1:30 (Excel, which fills the cell with #, cannot say it)
    if (v < 0 && (/^\[[hms]+\]/i.test(fmt) || (showsHours(fmt) && codePrints(fmt)))) { const s = shownCode(-v, fmt); return s && { ...s, text: `-${s.text}` } }
    if (datePartFor(fmt, v) === 'calendar') return null
    return formatCode(v, fmt, engineOpts())
  }
  if (typeof v !== 'string') return null
  const t = readTemporal(v)
  if (t) {
    if (t.kind !== 'time' && (fmt === SYSTEM_DATE || fmt === SYSTEM_DATE_TIME)) { const text = systemDate(t, fmt === SYSTEM_DATE_TIME); if (text !== null) return { text } }
    const serial = t.kind === 'time' ? t.days : serialOfDays(t.days)
    return datePartFor(fmt, serial) ? formatCode(serial, fmt, engineOpts()) : null
  }
  return hasTextSection(fmt) ? formatCode(v, fmt, engineOpts()) : null
}

/** The colour a code's section paints this value in (`[Red]`), or undefined. */
export const codeColor = (v: unknown, fmt: unknown): string | undefined => shownCode(v, fmt)?.color

/**
 * TEXT(value, code) where the engine answers, else null and formula.ts keeps
 * its own refusals (a serial under a date pattern, a code that prints nothing).
 */
export function textOf(v: unknown, fmt: string): string | null {
  return shownCode(v, fmt)?.text ?? null
}

/**
 * What an Excel-style pattern means, and the ONE place that decides it.
 *
 * Exported because `TEXT(value, "#,##0.00")` is the same question a column's
 * format field asks, and answering it twice is a bug with a delay on it: the
 * two readings agree on the day they are written and drift on the first edit,
 * after which a column and a formula print the same number differently on the
 * same screen. See `formatNumber`, which is the whole of TEXT.
 *
 * We support the part people actually write — a currency prefix, thousands
 * grouping, and a fixed number of decimals — and ignore the rest rather than
 * pretending. `digits` reports whether the pattern said anything about digits
 * AT ALL, which is what tells a number pattern from a date one (`dd/mm/yyyy`
 * has no `0` and no `#` in it). A caller that cannot format dates needs to
 * REFUSE one rather than print the value unchanged and look like it worked.
 */
export function readPattern(fmt: string | undefined): {
  prefix: string; suffix: string; group: boolean; dp: number | null; pct: boolean
  digits: boolean
} {
  if (!fmt) return { prefix: '', suffix: '', group: false, dp: null, pct: false, digits: false }
  const pct = fmt.includes('%')
  const body = fmt.replace('%', '')
  const m = body.match(/[#0][#0,]*(?:\.0+)?/)
  const digits = m?.[0] ?? ''
  const at = m ? body.indexOf(digits) : -1
  const dot = digits.indexOf('.')
  return {
    prefix: at >= 0 ? body.slice(0, at) : '',
    suffix: at >= 0 ? body.slice(at + digits.length) : '',
    group: digits.includes(','),
    // `null` means "decide from the value" (0 for an integer, 2 otherwise) and
    // is right ONLY when the pattern says nothing about digits at all. A
    // pattern with digits and no decimal point says something very definite —
    // NO decimals — and answering `null` there made "#,##0" print 1,234.50 and
    // "0" print 7.60. Formatting a column as a whole number has never worked on
    // either kind of sheet; Excel rounds, and so do we now.
    dp: dot >= 0 ? digits.length - dot - 1 : (digits ? 0 : null),
    pct,
    digits: digits !== '',
  }
}

/**
 * One `Intl.NumberFormat` per (locale, decimals, grouping), made once.
 *
 * Constructing one is the expensive part of formatting a number, and this
 * ran once per CELL per paint: scrolling a 50k-row sheet of numbers spent
 * more time building formatters than drawing. The key holds everything the
 * options say, and the locale, so a language switch gets new ones.
 */
const formatters = new Map<string, Intl.NumberFormat>()
function numberFormat(locale: string | undefined, dp: number, group: boolean): Intl.NumberFormat {
  const key = `${locale ?? ''}|${dp}|${group}`
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat(locale, {
      minimumFractionDigits: dp,
      maximumFractionDigits: dp,
      useGrouping: group,
    })
    formatters.set(key, f)
  }
  return f
}

/**
 * Assemble the digits. `Intl` does the punctuation, so the VIEWER's separators
 * apply to the AUTHOR's precision — the split this file exists to make.
 */
/** a hundred times as much: 0.575 is 57.5, and not 57.49999999999999, which would be shown as 57% */
const hundred = (n: number): number => Number((n * 100).toPrecision(15))
function assemble(
  shown: number, p: ReturnType<typeof readPattern>, dp: number, group: boolean,
): string {
  const body = numberFormat(forNumbers(), dp, group).format(shown)
  return `${p.prefix}${body}${p.suffix}${p.pct && !p.suffix ? '%' : ''}`
}

/**
 * A number under an explicit pattern, with no column to ask about defaults.
 *
 * This is `TEXT(value, format)` and nothing else, which is why it lives here
 * rather than in formula.ts: it is the same engine the column panel drives, so
 * `TEXT(A1, "#,##0.00")` and a column formatted `#,##0.00` can never disagree
 * about what that string means.
 *
 * The pattern is REQUIRED, so none of `formatValue`'s type-shaped defaults
 * apply: a caller who wrote a pattern said what they wanted. What is still
 * inferred is the one thing the pattern genuinely leaves open — a pattern with
 * no decimal point at all (`readPattern` returns `dp: null` only when there
 * were no digit placeholders either, which `TEXT` refuses before it gets here).
 */
export function formatNumber(n: number, fmt: string): string {
  const coded = shownCode(n, fmt)
  if (coded) return coded.text
  const p = readPattern(fmt)
  const shown = p.pct ? hundred(n) : n
  return assemble(shown, p, p.dp ?? (shown % 1 === 0 ? 0 : 2), p.group)
}

/** Excel's short date of the system (its formats 14 and 22, which go by number): everybody sees it as their own language writes a date. The
 *  rest of the code is for whoever does not know the mark, an older dash. */
export const SYSTEM_DATE = '[$-sys]m/d/yyyy', SYSTEM_DATE_TIME = '[$-sys]m/d/yyyy h:mm'
/** Is it a format that shows a number as hours: `[h]:mm`, `h:mm:ss`? */
export const showsHours = (f: unknown): boolean => typeof f === 'string' && (/\[(?:h+|m+|s+)\]/i.test(f) || isTimeOnlyPattern(f))
/** Hours typed where hours are shown, as the days that Excel counts them in: `1:30`, `40:00`, `-0:15:30`. */
export function readHours(text: string): number | null {
  const m = /^(-?)(\d{1,6}):([0-5]\d)(?::([0-5]\d))?$/.exec(text.trim())
  return m ? ((m[1] ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0))) / 86_400 : null
}
/** …and such a number as somebody would type it, or null when it is no whole number of seconds. */
export function typedHours(n: number): string | null {
  const s = Math.round(Math.abs(n) * 86_400)
  if (!Number.isFinite(n) || s > 3.6e9 || Math.abs(Math.abs(n) * 86_400 - s) > 1e-4) return null
  const two = (x: number): string => String(x).padStart(2, '0')
  return `${n < 0 ? '-' : ''}${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}${s % 60 ? `:${two(s % 60)}` : ''}`
}
export const isSystemDate = (f: unknown): boolean => f === SYSTEM_DATE || f === SYSTEM_DATE_TIME
/** What such a cell shows can be typed into it, and asked for in its filter: 3/4/2026 in the order that the viewer sees. The day as dash
 *  keeps it, or null when it is none. (Anywhere else 3/4 is two days, and is not guessed.) */
export function readSystemDate(text: string): string | null {
  const x = text.trim().replace(/[\u200e\u200f]/g, '').replace(/(\d) г\./, '$1'), // (Bulgarian: 4.03.2026 г.)
     at = /(?:,? +(\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([ap])\.?m\.?)?)$/i.exec(x), day = (at ? x.slice(0, at.index) : x).trim()
  // (the year first: 2026. 3. 4. in Korean, 2026/3/4 in Japanese)
  const front = /^(\d{4})([/.-]) ?(\d{1,2})\2 ?(\d{1,2})\.?$/.exec(day), m = front ? null : /^(\d{1,2})([/.-]) ?(\d{1,2})\2 ?(\d{4}|\d{2})\.?$/.exec(day)
  if (!front && !m) return null
  const a = Number(m?.[1]), b = Number(m?.[3]), y = front ? Number(front[1]) : m![4].length === 2 ? Number(m![4]) + (Number(m![4]) < 30 ? 2000 : 1900) : Number(m![4]), first = a > 12 || (b <= 12 && dayFirst())
  const d = front ? Number(front[4]) : first ? a : b, mo = front ? Number(front[3]) : first ? b : a, on = new Date(Date.UTC(y, mo - 1, d)), two = (n: string | number): string => String(n).padStart(2, '0')
  let h = Number(at?.[1] ?? 0)
  if (at?.[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/p/i.test(at[4]) ? 12 : 0) }
  if (on.getUTCMonth() !== mo - 1 || on.getUTCDate() !== d || h > 23 || Number(at?.[2] ?? 0) > 59 || Number(at?.[3] ?? 0) > 59) return null
  return `${String(y).padStart(4, '0')}-${two(mo)}-${two(d)}${at ? ` ${two(h)}:${at[2]}${at[3] ? `:${at[3]}` : ''}` : ''}`
}
function systemDate(t: { days: number }, time: boolean): string | null {
  try {
    const at = new Date(Math.floor(t.days * 1440 + 1e-4) * 60_000)
    return new Intl.DateTimeFormat(forReading(), { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn' }).format(at).replace(/[\u200e\u200f]/g, '') + (time ? ` ${at.getUTCHours()}:${String(at.getUTCMinutes()).padStart(2, '0')}` : '')
  } catch { return null }
}

/**
 * A date or time under a date/time pattern — `dd mmm yyyy`, `h:mm AM/PM` — or
 * null when the pair is not one (a number pattern, or a value that is no date).
 *
 * The pattern is the author's (document data); the month and day NAMES are the
 * viewer's, exactly as the separators of a number are (this file's opening).
 * A NUMBER under a clock-only pattern is that many days of clock: `B1 - A1`
 * over two times is a duration (0.0625), and a Time cell shows it as 01:30.
 * Under a pattern with a day it is the day Excel counts by it, 46000 is
 * 2025-12-09, as every formula here reads it too. The value stays the number.
 * Below 1 (Excel's 0-Jan-00) and past the year 9999 it is shown as a number.
 */
export function formatTemporalValue(v: unknown, fmt: unknown): string | null {
  if (!isTemporalPattern(fmt)) return null
  const f = String(fmt)
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) return null
    // (Excel has a 29 February 1900 that never was: up to there it is one day further on)
    if (!isTimeOnlyPattern(f)) return v < 1 || v >= 2_958_466 ? null : formatTemporal({ kind: 'datetime', days: v - (v < 60 ? 25568 : 25569) }, f, forNumbers())
    return formatTemporal({ kind: 'time', days: v % 1 }, f, forNumbers())
  }
  const t = readTemporal(v)
  return t ? formatTemporal(t, f, forNumbers()) : null
}

/**
 * A NUMBER WITHOUT A FORMAT SHOWS ITS DIGITS, as Excel's General does: 1234.567 and not 1234.57, 0.3 for 0.1+0.2, a third with as many as
 * fit, eleven characters at most, and very large and very small ones as a power. `chars`: the room that a cell has; what does not fit is
 * rounded to it and never cut, and `####` when not even a power fits. The value stays what it is.
 *
 * NOT AS EXCEL: a whole number of up to fifteen digits is shown whole or not at all. Excel makes 9.78316E+12 of the article number
 * 9783161484100, and of the next one too.
 */
export function generalText(n: number, chars?: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) { const all = String(n === 0 ? 0 : n); return chars !== undefined && all.length > chars ? '####' : all }
  const max = chars ?? 11
  return generalIn(n, max - (n < 0 && max < 11 ? 1 : 0), viewerDecimal()) ?? '####'
}
/**
 * A total that dash shows by itself (totals row, status bar, pivot, metric, chart, file preview). Two errors are kept out of it, which
 * `a + b + c` shows as 5.55E-17 where 0.1 + 0.2 - 0.3 is nothing, and as -3.08E-12 under a ledger that balances:
 *  - THE ADDING: what each step rounds away is carried along (Neumaier, and what that rounds away too), so the order of the rows does not matter.
 *  - THE NUMBERS: 0.1 is not quite a tenth. A total has no more decimals than the numbers have (cents add up to cents); where they have no
 *    last decimal (a third, net * 1.19), it ends where their own rounding errors begin: the sum of their sizes, and not the largest times
 *    their count, which takes the cents from a long column with one large number in it.
 * `=SUM()` is what it is, as in Excel.
 */
export class Total {
  n = 0
  private s = 0
  private lost = 0
  private rest = 0
  private sizes = 0
  /** the decimals that every number so far does with; 13 is "no end to them" */
  private places = 0
  add(v: number): void {
    const t = this.s + v, a = Math.abs(v)
    const e = Math.abs(this.s) >= a ? (this.s - t) + v : (v - t) + this.s, l = this.lost + e
    this.rest += Math.abs(this.lost) >= Math.abs(e) ? (this.lost - l) + e : (e - l) + this.lost
    this.s = t; this.lost = l; this.n++
    this.sizes += a
    if (this.places > 12 || Math.round(v * TEN[this.places]) / TEN[this.places] === v) return
    // (a number is what its first 15 digits say, as in Excel: 0.30000000000000004 is somebody's 0.1 + 0.2, and has one decimal)
    const u = Number(v.toPrecision(15))
    let k = 0 // (from the start: what does with 7 may not do with 9, where the digits end, and the order must not tell)
    while (k < 13 && Math.round(u * TEN[k]) / TEN[k] !== u) k++
    if (k > this.places) this.places = k
  }
  get sum(): number {
    if (!Number.isFinite(this.s)) return this.s
    const sum = this.s + (this.lost + this.rest)
    if (this.n < 2 || Number.isInteger(sum)) return sum + 0
    const to = this.places < 13 ? this.places : Math.floor(-Math.log10(this.sizes * 2 ** -52))
    return to >= 0 && to <= 100 ? Number(sum.toFixed(to)) + 0 : sum
  }
  get avg(): number { return this.sum / this.n }
}
const TEN = Array.from({ length: 13 }, (_, i) => 10 ** i)
export const totalOfAll = (list: Iterable<number>): Total => { const t = new Total(); for (const v of list) t.add(v); return t }

/** Is a number in this column, or under this format, shown so? */
export const isGeneral = (col: Pick<Column, 'type' | 'format'> & { kind?: Column['kind'] }): boolean => (!col.format || /^general$/i.test(col.format.trim())) && col.kind !== 'rating' && col.kind !== 'duration' && col.type !== 'money' && col.type !== 'percent'
/** An average has two decimals, where its column says nothing: `Avg 3.3333333333` is nobody's wish. */
export const averaged = <C extends Pick<Column, 'type' | 'format'>>(col: C, fn: unknown): C => (fn === 'avg' && isGeneral(col) ? { ...col, format: '0.00' } : col)

/** Format one value for display. Never mutates, never throws. */
export function formatValue(v: unknown, col: Pick<Column, 'type' | 'format'> & { kind?: Column['kind'] }): string {
  if (v == null || v === '') return ''
  // The Airtable layer: a list (tags, attachments, a lookup's values) reads as
  // its items joined, whatever the base type says; a link's display is
  // resolved by links.ts, since a rid means nothing without its table.
  if (Array.isArray(v)) return v.filter((x) => x != null && x !== '').map(String).join(', ')
  const t: ColumnType = col.type
  if (t === 'bool') return typeof v === 'string' && !/^(?:true|false|yes|no|y|n|0|1|✓|✗)$/i.test(v.trim()) ? v : v ? '✓' : ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE' // a formula's answer, in a column of something else
  if (t === 'date') return String(v)
  if (t === 'text' || t === 'enum') return String(v)
  if (col.kind === 'rating') {
    const n = Math.max(0, Math.round(Number(v)))
    return Number.isFinite(n) ? '★'.repeat(Math.min(n, 10)) : String(v)
  }
  if (col.kind === 'duration') {
    const secs = Number(v)
    if (!Number.isFinite(secs)) return String(v)
    const sign = secs < 0 ? '-' : ''
    const a = Math.abs(Math.round(secs))
    const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), s2 = a % 60
    return `${sign}${h}:${String(m).padStart(2, '0')}:${String(s2).padStart(2, '0')}`
  }
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return String(v)
  if (col.format && !isGeneral(col) && !(t === 'percent' && !col.format.includes('%'))) {
    const coded = shownCode(n, col.format)
    if (coded) return coded.text
  }
  if (isGeneral(col)) return generalText(n)

  const p = readPattern(col.format)
  const isPct = p.pct || t === 'percent'
  // (a format that says nothing of digits, `"txt"`: the number as it is)
  if (!p.digits && !isPct && t !== 'money') return generalText(n)
  const shown = isPct ? hundred(n) : n
  // Intl.NumberFormat throws for more than 100 fraction digits, so a format
  // string like "0.000…" (long enough) would break the never-throws contract.
  const rawDp = p.dp ?? (t === 'money' ? 2 : isPct ? 0 : shown % 1 === 0 ? 0 : 2)
  const dp = Math.max(0, Math.min(100, rawDp))

  // GROUPING IS A PROPERTY OF THE COLUMN, never of one value. A plain number
  // used to group from 10,000 up, so one column printed `8600` beside `24,800`.
  // With no pattern, Money groups (as currency always does) and a plain number
  // does not — Excel's, Sheets' and Numbers' General, and the only rule that
  // cannot print a year as 2,026. A pattern with `#,##0` groups everything.
  const group = p.group || (!col.format && t === 'money')
  // A percent COLUMN prints a `%` even with no pattern saying so, which
  // `assemble` cannot know from the pattern alone — so the sign is appended
  // here when the type, rather than the pattern, is what asked for it.
  const out = assemble(shown, p, dp, group)
  return isPct && !p.pct && !p.suffix ? `${out}%` : out
}

/**
 * A value as a LIST shows it — a filter checklist, the pivot's filter list.
 *
 * A quantity prints the way its column prints it: a money column's box says
 * £4,300 because the cell above it says £4,300, and a checklist that said 4300
 * asked the reader to translate between two spellings of one number on one
 * screen. Everything else prints as stored. `formatValue` is NOT used for those
 * on purpose: it prints `false` in a Yes/No column as '' — the empty label the
 * "(Blanks)" box owns — and a list must never offer two boxes that read alike.
 */
export function listLabel(v: unknown, col: Pick<Column, 'type' | 'format'> | undefined): string {
  if (v == null) return ''
  const t = col?.type
  if (col && (t === 'number' || t === 'money' || t === 'percent')) {
    const n = typeof v === 'number' ? v : Number(v)
    // (every digit there is: two values must not look alike in a list)
    if (Number.isFinite(n) && String(v).trim() !== '') return isGeneral(col) ? typedNumber(n) : formatValue(n, col)
  }
  return String(v)
}

/** Right-align anything that is a quantity; left-align anything that is a word. */
export const alignFor = (t: ColumnType): 'left' | 'right' =>
  t === 'number' || t === 'money' || t === 'percent' ? 'right' : 'left'

export const TYPE_LABEL: Record<ColumnType, string> = {
  text: 'Text', number: 'Number', money: 'Money',
  percent: 'Percent', date: 'Date', bool: 'Yes/No', enum: 'Category',
}

/** A column total, as the Total picker and the totals menu name it. English
 *  here, translated at render time — the model words (`avg`) are not words a
 *  reader should have to decode. */
export const AGG_WORD: Record<'sum' | 'avg' | 'count' | 'min' | 'max', string> = {
  sum: 'Sum', avg: 'Average', count: 'Count', min: 'Minimum', max: 'Maximum',
}

/** …and as the footer cell labels its own number, where there is room for a
 *  short word only. Same keys, the catalogs' short forms ("Mittelw."). */
export const AGG_SHORT: Record<'sum' | 'avg' | 'count' | 'min' | 'max', string> = {
  sum: 'sum', avg: 'avg', count: 'count', min: 'min', max: 'max',
}

// (a word of the document is looked up in these, and `constructor` is in none of them, as it would be in a plain object)
for (const table of [TYPE_LABEL, AGG_WORD, AGG_SHORT]) Object.setPrototypeOf(table, null)

/** The label for a field kind of the Airtable layer. */
export const KIND_LABEL: Record<ColumnKind, string> = {
  link: 'Link', lookup: 'Lookup', rollup: 'Rollup', multi: 'Tags',
  attachment: 'Attachment', url: 'URL', email: 'Email', phone: 'Phone',
  rating: 'Rating', duration: 'Duration',
}

/**
 * The label a column's type control shows — its kind's when it has one, its
 * type's otherwise, and NEVER undefined: a file from a newer build may carry a
 * type or kind this build has never heard of, and a missing label is exactly
 * what stopped the previous build from opening such a file at all.
 */
export function typeLabel(col: { type: string; kind?: string }): string {
  return (col.kind && (KIND_LABEL as Record<string, string>)[col.kind])
    || (TYPE_LABEL as Record<string, string>)[col.type]
    || col.kind || col.type || 'Text'
}
