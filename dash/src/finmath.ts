// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The arithmetic behind the finance, date-fraction and regression functions.
//
// PURE NUMBERS IN, a number or a refusal out. formula.ts reads the arguments
// (coercion, dates, ranges) and turns a `Fail` into its FormulaError; nothing
// here knows what a cell or a column is, which is what lets the rig check each
// algorithm against Excel's published results one number at a time.
//
// EXCEL'S ALGORITHM, NOT A TEXTBOOK'S. Where Excel's answer depends on HOW it
// computes — the US 30/360 end-of-February rule, YEARFRAC basis 1's averaged
// year, DDB switching to "whatever is left above salvage", DB's rate rounded
// to three places — the code follows Excel (as LibreOffice's Excel-compatible
// implementations document it) and the rig cites the Excel result for each.
//
// THE ITERATIVE ONES (RATE, XIRR) are Newton's method from Excel's default
// guess of 10%, with a fixed iteration budget, and a refusal (#NUM!) when the
// budget runs out. A rate that did not converge is not reported as one.
//
// DATES ARE DAY NUMBERS (days since 1970-01-01, datetime.ts). Every function
// here works on DIFFERENCES between dates or on calendar parts, so the epoch
// never shows — and Excel's phantom 29 February 1900 (serial 60) cannot reach
// a result: dash has no serial numbers, and no function here returns one.

export interface Fail { e: '#NUM!' | '#DIV/0!' | '#VALUE!' | '#N/A'; why: string }
export type Num = number | Fail
export const failed = (v: unknown): v is Fail =>
  typeof v === 'object' && v !== null && typeof (v as Fail).e === 'string'
const num_ = (why: string): Fail => ({ e: '#NUM!', why })

// --- annuities ---------------------------------------------------------------

/** Excel's FV — the sign convention is the cash's: money paid out is negative. */
export const fv = (rate: number, nper: number, pmt: number, pv = 0, type = 0): number => {
  if (rate === 0) return -(pv + pmt * nper)
  const p = (1 + rate) ** nper
  return -(pv * p + pmt * (1 + rate * (type ? 1 : 0)) * (p - 1) / rate)
}

export const pmt = (rate: number, nper: number, pv: number, fvv = 0, type = 0): number => {
  if (rate === 0) return -(pv + fvv) / nper
  const p = (1 + rate) ** nper
  return -(pv * p + fvv) * rate / ((p - 1) * (1 + rate * (type ? 1 : 0)))
}

/**
 * The interest part of payment `per`. Excel's construction: the balance after
 * `per - 1` payments (FV of the loan so far), times the rate — with a payment
 * in ADVANCE (`type` 1) the first period carries no interest at all.
 */
function ipmtOf(rate: number, per: number, nper: number, pv: number, fvv: number, type: number): number {
  const p = pmt(rate, nper, pv, fvv, type)
  let i: number
  if (per === 1) i = type ? 0 : -pv
  else if (type) i = fv(rate, per - 2, p, pv, 1) - p
  else i = fv(rate, per - 1, p, pv, 0)
  return i * rate
}

export function ipmt(rate: number, per: number, nper: number, pv: number, fvv = 0, type = 0): Num {
  if (per < 1 || per > nper) return num_(`period ${per} is outside the ${nper} periods of the loan`)
  return ipmtOf(rate, per, nper, pv, fvv, type ? 1 : 0)
}

export function ppmt(rate: number, per: number, nper: number, pv: number, fvv = 0, type = 0): Num {
  if (per < 1 || per > nper) return num_(`period ${per} is outside the ${nper} periods of the loan`)
  return pmt(rate, nper, pv, fvv, type) - ipmtOf(rate, per, nper, pv, fvv, type ? 1 : 0)
}

/**
 * CUMIPMT / CUMPRINC — interest (or principal) paid between two periods.
 * Excel refuses a zero or negative rate, nper or pv, a start after the end, an
 * end past the term, and a type other than 0 or 1, all with #NUM!.
 */
export function cumulative(principal: boolean, rate: number, nper: number, pv: number,
  start: number, end: number, type: number): Num {
  start = Math.trunc(start); end = Math.trunc(end)
  if (!(rate > 0) || !(nper > 0) || !(pv > 0)) return num_('the rate, the number of periods and the loan must all be positive')
  if (start < 1 || end < start || end > nper) return num_(`periods ${start} to ${end} are not inside the ${nper} periods of the loan`)
  if (type !== 0 && type !== 1) return num_('type is 0 (payment at the end of each period) or 1 (at the start)')
  let total = 0
  for (let per = start; per <= end; per++) {
    const i = ipmtOf(rate, per, nper, pv, 0, type)
    total += principal ? pmt(rate, nper, pv, 0, type) - i : i
  }
  return total
}

/** NPER — how many periods a payment takes to move `pv` to `fv`. */
export function nper(rate: number, pmtv: number, pv: number, fvv = 0, type = 0): Num {
  if (rate === 0) {
    if (pmtv === 0) return { e: '#DIV/0!', why: 'with no interest and no payment the balance never moves' }
    return -(pv + fvv) / pmtv
  }
  const t = type ? 1 : 0
  const a = pmtv * (1 + rate * t) - fvv * rate
  const b = pmtv * (1 + rate * t) + pv * rate
  const q = a / b
  if (!(q > 0) || !Number.isFinite(q) || !(1 + rate > 0)) {
    return num_('no number of periods gets this payment to that balance')
  }
  return Math.log(q) / Math.log(1 + rate)
}

/**
 * RATE — the rate per period that makes the annuity balance. Newton's method
 * from `guess` (Excel's default 10%). It runs on the PRESENT-VALUE form of the
 * equation first, which converges in a handful of steps for ordinary loans,
 * and falls back to the FUTURE-VALUE form (slower, but it does not overshoot
 * below -100% when the guess is far above the answer, as it is for a
 * 360-month mortgage). Neither converging is #NUM!, as in Excel — a rate that
 * did not settle is not reported as one.
 */
export function rate(nperv: number, pmtv: number, pv: number, fvv = 0, type = 0, guess = 0.1): Num {
  const t = type ? 1 : 0
  const n = nperv
  if (!(n > 0)) return num_('RATE needs a positive number of periods')
  const pvForm = (r: number): number => {
    if (Math.abs(r) < 1e-12) return pv + pmtv * n + fvv
    const v = (1 + r) ** -n
    return pv + pmtv * (1 + r * t) * (1 - v) / r + fvv * v
  }
  const fvForm = (r: number): number => {
    if (Math.abs(r) < 1e-12) return pv + pmtv * n + fvv
    const p = (1 + r) ** n
    return pv * p + pmtv * (1 + r * t) * (p - 1) / r + fvv
  }
  for (const f of [pvForm, fvForm]) {
    let r = guess
    for (let i = 0; i < 1000; i++) {
      if (!(r > -1)) break
      const y = f(r)
      const h = Math.max(1e-7, Math.abs(r) * 1e-7)
      const d = (f(r + h) - f(r - h)) / (2 * h)
      if (!Number.isFinite(y) || !Number.isFinite(d) || d === 0) break
      const next = r - y / d
      if (Math.abs(next - r) < 1e-10) return next
      r = next
    }
  }
  return num_('RATE did not converge on a rate — try a different guess')
}

/** XNPV — each flow discounted by its own date, the first date as day zero. */
export function xnpv(r: number, values: number[], days: number[]): Num {
  if (values.length !== days.length) return num_('XNPV needs one date for each value')
  if (!values.length) return num_('XNPV needs at least one value')
  if (!(r > -1)) return num_('the rate must be more than -100%')
  const d0 = days[0]
  let s = 0
  for (let i = 0; i < values.length; i++) {
    if (days[i] < d0) return num_('no date may come before the first one')
    s += values[i] / (1 + r) ** ((days[i] - d0) / 365)
  }
  return s
}

/**
 * XIRR — the rate at which XNPV is zero. Newton from 10% with Excel's budget
 * of 100 iterations; it needs at least one payment IN and one OUT, and every
 * date on or after the first.
 */
export function xirr(values: number[], days: number[], guess = 0.1): Num {
  if (values.length !== days.length) return num_('XIRR needs one date for each value')
  if (!values.some((v) => v > 0) || !values.some((v) => v < 0)) {
    return num_('XIRR needs at least one positive and one negative cash flow')
  }
  const d0 = days[0]
  if (days.some((d) => d < d0)) return num_('no date may come before the first one')
  const t = days.map((d) => (d - d0) / 365)
  let r = guess
  for (let i = 0; i < 100; i++) {
    if (!(r > -1)) break
    let f = 0
    let df = 0
    for (let k = 0; k < values.length; k++) {
      const p = (1 + r) ** t[k]
      f += values[k] / p
      df -= t[k] * values[k] / (p * (1 + r))
    }
    if (!Number.isFinite(f) || !Number.isFinite(df) || df === 0) break
    const next = r - f / df
    if (Math.abs(next - r) < 1e-10) return next
    r = next
  }
  return num_('XIRR did not converge on a rate — try a different guess')
}

/** MIRR — positive flows reinvested at one rate, negative ones financed at another. */
export function mirr(values: number[], financeRate: number, reinvestRate: number): Num {
  const n = values.length
  let pos = 0
  let neg = 0
  for (let i = 0; i < n; i++) {
    const v = values[i]
    if (v > 0) pos += v / (1 + reinvestRate) ** i
    else if (v < 0) neg += v / (1 + financeRate) ** i
  }
  if (pos === 0 || neg === 0) return { e: '#DIV/0!', why: 'MIRR needs at least one positive and one negative cash flow' }
  // Excel's: (-NPV(reinvest, positives)·(1+reinvest)^n / (NPV(finance, negatives)·(1+finance)))^(1/(n-1)) − 1,
  // with NPV discounting from period 1; the sums above discount from period 0.
  return (-pos * (1 + reinvestRate) ** (n - 1) / neg) ** (1 / (n - 1)) - 1
}

// --- depreciation -------------------------------------------------------------

export function sln(cost: number, salvage: number, life: number): Num {
  if (life === 0) return { e: '#DIV/0!', why: 'a life of zero periods' }
  return (cost - salvage) / life
}

/**
 * DDB — declining balance at `factor` times the straight-line rate, never
 * taking the book value below salvage (the last charge is whatever is left).
 */
export function ddb(cost: number, salvage: number, life: number, period: number, factor = 2): Num {
  if (cost < 0 || salvage < 0 || !(life > 0) || !(period > 0) || !(factor > 0) || period > life) {
    return num_('DDB needs cost and salvage of at least 0, a positive life and factor, and a period inside the life')
  }
  let r = factor / life
  let before: number
  if (r >= 1) { r = 1; before = period === 1 ? cost : 0 } else before = cost * (1 - r) ** (period - 1)
  const after = cost * (1 - r) ** period
  const d = after < salvage ? before - salvage : before - after
  return d < 0 ? 0 : d
}

/**
 * DB — fixed declining balance. Excel ROUNDS the rate to three decimals, and
 * the first and last years are pro-rated by `month`: both are part of the
 * answer, and a "more precise" rate is a different number from Excel's.
 */
export function db(cost: number, salvage: number, life: number, period: number, month = 12): Num {
  month = Math.trunc(month)
  if (cost < 0 || salvage < 0 || !(life > 0) || month < 1 || month > 12) {
    return num_('DB needs cost and salvage of at least 0, a positive life, and a month from 1 to 12')
  }
  period = Math.trunc(period)
  if (period < 1 || period > life + 1) return num_(`period ${period} is outside the life of the asset`)
  if (cost === 0) return 0
  const r = Math.round((1 - (salvage / cost) ** (1 / life)) * 1000) / 1000
  let total = cost * r * month / 12
  if (period === 1) return total
  for (let p = 2; p <= period; p++) {
    const d = p === life + 1 ? (cost - total) * r * (12 - month) / 12 : (cost - total) * r
    if (p === period) return d
    total += d
  }
  return 0
}

// --- interest-rate conversion ---------------------------------------------------

export function effect(nominal: number, npery: number): Num {
  const p = Math.trunc(npery)
  if (!(nominal > 0) || p < 1) return num_('EFFECT needs a positive rate and at least one period a year')
  return (1 + nominal / p) ** p - 1
}

export function nominal(eff: number, npery: number): Num {
  const p = Math.trunc(npery)
  if (!(eff > 0) || p < 1) return num_('NOMINAL needs a positive rate and at least one period a year')
  return p * ((1 + eff) ** (1 / p) - 1)
}

// --- dates ---------------------------------------------------------------------

const leap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
const monthLen = (y: number, m: number): number =>
  m === 2 ? (leap(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31
/** Calendar parts of a day number (days since 1970-01-01). */
export function ymd(day: number): { y: number; m: number; d: number } {
  const dt = new Date(day * 86_400_000)
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}
const dayOf = (y: number, m: number, d: number): number => Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
/** 0 = Sunday, as `Date.getUTCDay`. 1970-01-01 was a Thursday. */
export const weekday = (day: number): number => (((day + 4) % 7) + 7) % 7

/**
 * DAYS360 — the 30/360 day count. `european` FALSE is the US (NASD) method,
 * where a start on the last day of February counts as the 30th and an end on
 * the 31st rolls to the 1st of the next month unless the start is the 30th or
 * 31st. Excel's sign: a start after the end is a negative count.
 */
export function days360(start: number, end: number, european = false): number {
  const a = ymd(start); const b = ymd(end)
  let d1 = a.d; let d2 = b.d
  if (d1 === 31) d1 = 30
  else if (!european && a.m === 2 && d1 === monthLen(a.y, 2)) d1 = 30
  if (d2 === 31) {
    if (european) d2 = 30
    else if (d1 === 30) d2 = 30
  }
  return (b.y - a.y) * 360 + (b.m - a.m) * 30 + (d2 - d1)
}

/**
 * YEARFRAC — the fraction of a year between two dates, Excel's five bases:
 * 0 US 30/360, 1 actual/actual, 2 actual/360, 3 actual/365, 4 European 30/360.
 * The order of the two dates does not matter. Basis 1 is the subtle one, and
 * follows Excel: within one year (or less than a year apart) the divisor is
 * 365 or 366 depending on whether a 29 February is spanned; across years it is
 * the AVERAGE length of every calendar year the span touches.
 */
export function yearfrac(s: number, e: number, basis: number): Num {
  const b = Math.trunc(basis)
  if (b < 0 || b > 4) return num_(`YEARFRAC's basis is 0 to 4, not ${basis}`)
  if (s > e) [s, e] = [e, s]
  if (s === e) return 0
  const A = ymd(s); const B = ymd(e)
  if (b === 2) return (e - s) / 360
  if (b === 3) return (e - s) / 365
  if (b === 4) return days360(s, e, true) / 360
  if (b === 0) {
    let d1 = A.d; let d2 = B.d
    const lastFeb = (p: { y: number; m: number; d: number }) => p.m === 2 && p.d === monthLen(p.y, 2)
    if (d1 === 31 && d2 === 31) { d1 = 30; d2 = 30 }
    else if (d1 === 31) d1 = 30
    else if (d1 === 30 && d2 === 31) d2 = 30
    else if (lastFeb(A) && lastFeb(B)) { d1 = 30; d2 = 30 }
    else if (lastFeb(A)) d1 = 30
    return ((B.y - A.y) * 360 + (B.m - A.m) * 30 + (d2 - d1)) / 360
  }
  // basis 1
  const withinYear = A.y === B.y || (B.y === A.y + 1 && (A.m > B.m || (A.m === B.m && A.d >= B.d)))
  if (withinYear) {
    let len = 365
    if (A.y === B.y && leap(A.y)) len = 366
    else {
      for (let y = A.y; y <= B.y; y++) {
        if (!leap(y)) continue
        const f = dayOf(y, 2, 29)
        if (f >= s && f <= e) { len = 366; break }
      }
    }
    return (e - s) / len
  }
  const years = B.y - A.y + 1
  const span = dayOf(B.y + 1, 1, 1) - dayOf(A.y, 1, 1)
  return (e - s) / (span / years)
}

/** ISOWEEKNUM — ISO 8601: weeks start Monday, week 1 holds the year's first Thursday. */
export function isoWeek(day: number): number {
  const wd = (weekday(day) + 6) % 7              // Monday = 0
  const thursday = day - wd + 3
  const y = ymd(thursday).y
  return Math.floor((thursday - dayOf(y, 1, 1)) / 7) + 1
}

/**
 * WEEKNUM — Excel's "system 1": the week holding 1 January is week 1, and the
 * return type says which day a week starts on (1/17 Sunday, 2/11 Monday,
 * 12 Tuesday … 16 Saturday). Type 21 is the ISO week ("system 2").
 */
export function weekNum(day: number, type: number): Num {
  const t = Math.trunc(type)
  if (t === 21) return isoWeek(day)
  const startDay: Record<number, number> = { 1: 0, 2: 1, 11: 1, 12: 2, 13: 3, 14: 4, 15: 5, 16: 6, 17: 0 }
  const s = startDay[t]
  if (s === undefined) return num_(`WEEKNUM's return type is 1, 2, 11–17 or 21, not ${type}`)
  const y = ymd(day).y
  const jan1 = dayOf(y, 1, 1)
  const offset = (weekday(jan1) - s + 7) % 7
  return Math.floor((day - jan1 + offset) / 7) + 1
}

/**
 * The weekend argument of NETWORKDAYS.INTL / WORKDAY.INTL as seven flags,
 * Monday first. A number 1–7 is a two-day weekend (1 Sat+Sun … 7 Fri+Sat),
 * 11–17 a one-day one (11 Sunday … 17 Saturday); a seven-character string of
 * 0s and 1s says it day by day, Monday first.
 */
export function weekendMask(w: number | string | null | undefined): boolean[] | Fail {
  if (w === null || w === undefined || w === '') w = 1
  if (typeof w === 'string') {
    if (!/^[01]{7}$/.test(w)) return { e: '#VALUE!', why: 'a weekend string is seven 0s and 1s, Monday first, like "0000011"' }
    return [...w].map((c) => c === '1')
  }
  const n = Math.trunc(w)
  const m = Array<boolean>(7).fill(false)
  if (n >= 1 && n <= 7) {
    // 1 = Saturday+Sunday (Monday-first indexes 5 and 6), 2 = Sunday+Monday, …
    m[(5 + n - 1) % 7] = true
    m[(6 + n - 1) % 7] = true
    return m
  }
  if (n >= 11 && n <= 17) { m[(n - 11 + 6) % 7] = true; return m }
  return num_(`the weekend is 1–7, 11–17 or a string like "0000011", not ${w}`)
}
/** Is `day` a weekend day under a Monday-first mask? */
export const offDay = (day: number, mask: boolean[]): boolean => mask[(weekday(day) + 6) % 7]

// --- regression over one x ---------------------------------------------------------

/**
 * The (x, y) pairs a regression reads: two ranges of the same size, and only
 * the positions where BOTH hold a number (text, booleans and blanks drop the
 * whole pair — Excel's rule for SLOPE, INTERCEPT, RSQ, STEYX and FORECAST).
 */
export interface Fit { n: number; mx: number; my: number; sxx: number; syy: number; sxy: number }
export function fit(xs: number[], ys: number[]): Fit {
  const n = xs.length
  let mx = 0; let my = 0
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i] }
  mx /= n; my /= n
  let sxx = 0; let syy = 0; let sxy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx; const dy = ys[i] - my
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy
  }
  return { n, mx, my, sxx, syy, sxy }
}
export function slope(f: Fit): Num {
  if (f.n < 1 || f.sxx === 0) return { e: '#DIV/0!', why: 'the x values do not vary, so there is no line through them' }
  return f.sxy / f.sxx
}
export function intercept(f: Fit): Num {
  const b = slope(f)
  return failed(b) ? b : f.my - b * f.mx
}
export function rsq(f: Fit): Num {
  if (f.n < 2 || f.sxx === 0 || f.syy === 0) return { e: '#DIV/0!', why: 'one of the two ranges does not vary' }
  return (f.sxy * f.sxy) / (f.sxx * f.syy)
}
export function steyx(f: Fit): Num {
  if (f.n < 3) return { e: '#DIV/0!', why: 'STEYX needs at least three pairs of numbers' }
  if (f.sxx === 0) return { e: '#DIV/0!', why: 'the x values do not vary' }
  return Math.sqrt((f.syy - (f.sxy * f.sxy) / f.sxx) / (f.n - 2))
}

// --- number bases and text --------------------------------------------------------

export function base(n: number, radix: number, minLength = 0): Num | string {
  n = Math.trunc(n); radix = Math.trunc(radix); minLength = Math.trunc(minLength)
  if (n < 0 || n >= 2 ** 53) return num_('BASE takes a whole number from 0 up to 2^53')
  if (radix < 2 || radix > 36) return num_('the radix is 2 to 36')
  if (minLength < 0 || minLength > 255) return num_('the minimum length is 0 to 255')
  return n.toString(radix).toUpperCase().padStart(minLength, '0')
}

export function decimal(text: string, radix: number): Num {
  radix = Math.trunc(radix)
  if (radix < 2 || radix > 36) return num_('the radix is 2 to 36')
  const s = text.trim()
  if (s.length > 255) return { e: '#VALUE!', why: 'DECIMAL reads at most 255 characters' }
  let v = 0
  for (const ch of s.toUpperCase()) {
    const d = parseInt(ch, 36)
    if (Number.isNaN(d) || d >= radix) return num_(`"${ch}" is not a digit in base ${radix}`)
    v = v * radix + d
  }
  if (v >= 2 ** 53) return num_('the number is too large')
  return v
}

// --- whole numbers and characters ---------------------------------------------

/** The most a whole number can be and still be told from its neighbour. */
const WHOLE = 2 ** 53

/** n * (n - 1) * … `k` of them, over k! when `sets`; null when there is no such count. */
export function choose(n: number, k: number, sets: boolean): number | null {
  if (n < 0 || k < 0 || n < k) return null
  let r = 1
  if (!sets) { for (let i = 0; i < k && Number.isFinite(r); i++) r *= n - i; return r }
  const m = Math.min(k, n - k)
  // (each step is itself a count, so it is whole until it is past what a number can hold)
  for (let i = 1; i <= m && Number.isFinite(r); i++) r = r * (n - m + i) / i
  return r < WHOLE ? Math.round(r) : r
}

/** GCD or LCM of whole numbers; null when one of them, or the answer, is out of reach. */
export function divisor(list: readonly number[], least: boolean): number | null {
  const gcd = (a: number, b: number): number => { while (b) [a, b] = [b, a % b]; return a }
  let r = least ? 1 : 0
  for (const x of list) {
    const n = Math.trunc(x)
    if (n < 0 || n >= WHOLE) return null
    if (!least) r = gcd(r, n)
    else if (n === 0 || r === 0) r = 0
    else { r = r / gcd(r, n) * n; if (r >= WHOLE) return null }
  }
  return r
}

/** log to a base, whole where it is whole: LOG(125, 5) is 3. */
export function logTo(x: number, b: number): number {
  const r = b === 10 ? Math.log10(x) : b === 2 ? Math.log2(x) : Math.log(x) / Math.log(b), k = Math.round(r)
  return Math.abs(r - k) < 1e-9 && b ** k === x ? k : r
}

/** The characters 128 to 159 as Windows has them; the rest of the first 256 are Unicode's own. */
const WINDOWS = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178'
export const charOf = (n: number): string => (n >= 128 && n < 160 ? WINDOWS[n - 128] : String.fromCharCode(n))
/** …and back. A character Windows has no number for is a question mark, 63, as in Excel. */
export function codeOf(c: string): number {
  const i = WINDOWS.indexOf(c), n = c.charCodeAt(0)
  return i >= 0 ? i + 128 : n < 128 || (n >= 160 && n < 256) ? n : 63
}

/** ROMAN, the classic form (Excel's form 0): 499 is CDXCIX. */
export function roman(n: number, form = 0): Num | string {
  n = Math.trunc(n)
  form = Math.trunc(form)
  if (n < 0 || n > 3999) return { e: '#VALUE!', why: 'ROMAN writes 0 to 3999' }
  if (form < 0 || form > 4) return { e: '#VALUE!', why: 'ROMAN\'s form is 0 (classic) to 4 (simplified)' }
  // Excel's concise forms: where the classic numeral writes a "4" or "9"
  // pair (CD, XC, IX, ...), each step of `form` lets the subtracted letter
  // reach one place further down (CDXCIX -> LDVLIV -> XDIX -> VDIV -> ID),
  // as long as what it reaches still fits. The walk is the one LibreOffice
  // uses to match Excel numeral for numeral.
  const chars = ['M', 'D', 'C', 'L', 'X', 'V', 'I']
  const vals = [1000, 500, 100, 50, 10, 5, 1]
  const last = vals.length - 1
  let out = ''
  for (let i = 0; i <= last / 2; i++) {
    let idx = 2 * i
    const digit = Math.floor(n / vals[idx])
    if (digit % 5 === 4) {
      const idx2 = digit === 4 ? idx - 1 : idx - 2
      let steps = 0
      while (steps < form && idx < last) {
        steps++
        if (vals[idx2] - vals[idx + 1] <= n) idx++
        else steps = form
      }
      out += chars[idx] + chars[idx2]
      n = n + vals[idx] - vals[idx2]
    } else {
      if (digit > 4) out += chars[idx - 1]
      out += chars[idx].repeat(digit % 5)
      n %= vals[idx]
    }
  }
  return out
}
