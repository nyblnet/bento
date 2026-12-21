#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash fourth function pack — finance, date fractions, regression, bases,
// and HYPERLINK's address handling.
//
//   node scripts/test-dash-finance-date-fns.ts
//
// EVERY EXPECTED NUMBER IS EXCEL'S, and the comment on each row says where it
// comes from: "Excel doc" is the worked example in Microsoft's own reference
// page for that function, computed by Excel and printed there. A finance
// function nobody re-derives by hand is only as good as its agreement with the
// spreadsheet the reader's colleague used, so the rig compares against that
// spreadsheet's published answers rather than against a formula re-typed here.
//
// THE REFUSALS ARE CHECKED AS HARD AS THE ANSWERS: a RATE or XIRR that did
// not converge, a YEARFRAC basis that does not exist, a WEEKNUM return type
// Excel does not have — each must be an error, not a plausible number.
//
// HYPERLINK SAFETY (the half of this rig that is not arithmetic): the address
// a formula computes is attacker-controlled, so `safeLink` must refuse every
// scheme but http, https and mailto, including the disguised spellings. The
// browser rig (test-dash-hyperlink-browser.mjs) proves the grid never opens
// one; this half proves the decision it delegates to.

const { evaluate, isErr, FUNCTIONS } = await import('../dash/src/formula.ts')
type Cell = import('../dash/src/formula.ts').Cell
type Vec = import('../dash/src/formula.ts').Vec
const { FN_SIGNATURE } = await import('../dash/src/fnsig.ts')
const { recalcCells, canvasCellSource, cellKey } = await import('../dash/src/cellformula.ts')
const { safeLink, openLink } = await import('../dash/src/hyperlink.ts')
const { toXlsxFormula } = await import('../dash/src/xlfn.ts')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const ev = (src: string, cols: Record<string, Vec> = {}): Cell => {
  const map = new Map<string, Vec>()
  let n = 1
  for (const [k, v] of Object.entries(cols)) { map.set(k, v); n = Math.max(n, v.length) }
  return evaluate(src, { cols: map, n })[0] ?? null
}
const code = (v: Cell): string => (isErr(v) ? v.code : `not an error (${JSON.stringify(v)})`)
/** Within `eps` of Excel's printed value (which is itself rounded). */
const near = (src: string, want: number, eps: number, cols?: Record<string, Vec>, why = ''): void => {
  const v = ev(src, cols)
  ok(typeof v === 'number' && Math.abs(v - want) <= eps, `${src} = ${want}${why ? ` — ${why}` : ''} (got ${JSON.stringify(isErr(v) ? v.code : v)})`)
}
const is = (src: string, want: Cell, cols?: Record<string, Vec>, why = ''): void => {
  const v = ev(src, cols)
  ok(v === want, `${src} = ${JSON.stringify(want)}${why ? ` — ${why}` : ''} (got ${JSON.stringify(isErr(v) ? v.code : v)})`)
}
const err = (src: string, want: string, cols?: Record<string, Vec>, why = ''): void => {
  ok(code(ev(src, cols)) === want, `${src} is ${want}${why ? ` — ${why}` : ''} (got ${code(ev(src, cols))})`)
}

// ------------------------------------------------------- finance: iterative
{
  // Excel doc (XIRR / XNPV): the same five dated flows.
  const flows = {
    v: [-10000, 2750, 4250, 3250, 2750] as Vec,
    d: ['2008-01-01', '2008-03-01', '2008-10-30', '2009-02-15', '2009-04-01'] as Vec,
  }
  near('XIRR(v, d, 0.1)', 0.373362535, 1e-8, flows, 'Excel doc')
  near('XIRR(v, d)', 0.373362535, 1e-8, flows, 'the guess defaults to 10%')
  near('XNPV(0.09, v, d)', 2086.647602, 1e-5, flows, 'Excel doc')
  err('XIRR(v, d)', '#NUM!', { v: [100, 200, 300], d: flows.d.slice(0, 3) },
    'flows that never change sign have no rate — #NUM!, never a number')
  err('XIRR(v, d)', '#NUM!', { v: flows.v, d: flows.d.slice(0, 4) }, 'four dates for five values is #NUM!, as Excel')
  err('XIRR(v, d)', '#NUM!', { v: [-100, 110], d: ['2020-01-02', '2020-01-01'] }, 'a date before the first is #NUM!')
  err('XIRR(v, d)', '#VALUE!', { v: [-100, 110], d: ['2020-01-01', 'soon'] }, 'a date that is not a date is #VALUE!')

  // Excel doc (RATE): 4-year loan of 8000 at 200 a month.
  near('RATE(4*12, -200, 8000)', 0.0077, 5e-5, {}, 'Excel doc — 1% monthly (rounded)')
  near('RATE(4*12, -200, 8000)*12', 0.09241767, 1e-7, {}, 'Excel doc — 9.24% annual')
  // A 30-year mortgage is the case where Newton from 10% overshoots: 360
  // payments of 1073.64 on 200,000 is 5% a year (the standard amortisation table).
  near('RATE(360, -1073.64, 200000)*12', 0.05, 1e-5, {}, 'a 360-month mortgage converges too')
  err('RATE(10, 100, 1000)', '#NUM!', {}, 'a loan you are PAID to take has no rate — #NUM!, not a guess')

  // Excel doc (NPER)
  near('NPER(0.12/12, -100, -1000, 10000, 1)', 59.6738657, 1e-6, {}, 'Excel doc')
  near('NPER(0.12/12, -100, -1000, 10000)', 60.0821229, 1e-6, {}, 'Excel doc')
  near('NPER(0.12/12, -100, -1000)', -9.57859404, 1e-6, {}, 'Excel doc')
}

// ---------------------------------------------------- finance: closed form
{
  near('IPMT(0.1/12, 1, 36, 8000)', -66.67, 5e-3, {}, 'Excel doc')
  near('IPMT(0.1, 3, 3, 8000)', -292.45, 5e-3, {}, 'Excel doc')
  err('IPMT(0.1, 4, 3, 8000)', '#NUM!', {}, 'a period past the term is #NUM!')
  near('PPMT(0.1/12, 1, 2*12, 2000)', -75.62, 5e-3, {}, 'Excel doc')
  near('PPMT(0.08, 10, 10, 200000)', -27598.05, 5e-3, {}, 'Excel doc')
  near('CUMIPMT(0.09/12, 30*12, 125000, 13, 24, 0)', -11135.23213, 1e-5, {}, 'Excel doc')
  near('CUMIPMT(0.09/12, 30*12, 125000, 1, 1, 0)', -937.5, 1e-9, {}, 'Excel doc')
  near('CUMPRINC(0.09/12, 30*12, 125000, 13, 24, 0)', -934.1071234, 1e-6, {}, 'Excel doc')
  near('CUMPRINC(0.09/12, 30*12, 125000, 1, 1, 0)', -68.27827118, 1e-7, {}, 'Excel doc')
  err('CUMIPMT(0.09/12, 360, 125000, 13, 24, 2)', '#NUM!', {}, 'type must be 0 or 1')
  near('SLN(30000, 7500, 10)', 2250, 1e-9, {}, 'Excel doc')
  near('DDB(2400, 300, 10*365, 1)', 1.32, 5e-3, {}, 'Excel doc — first day')
  near('DDB(2400, 300, 10*12, 1, 2)', 40, 1e-9, {}, 'Excel doc — first month')
  near('DDB(2400, 300, 10, 1, 2)', 480, 1e-9, {}, 'Excel doc — first year')
  near('DDB(2400, 300, 10, 2, 1.5)', 306, 1e-9, {}, 'Excel doc — second year, factor 1.5')
  near('DDB(2400, 300, 10, 10)', 22.12, 5e-3, {}, 'Excel doc — tenth year')
  // Excel doc (DB): 1,000,000 cost, 100,000 salvage, 6 years, 7 months in year one.
  near('DB(1000000, 100000, 6, 1, 7)', 186083.33, 5e-3, {}, 'Excel doc — rate rounded to 3 places')
  near('DB(1000000, 100000, 6, 2, 7)', 259639.42, 5e-3, {}, 'Excel doc')
  near('DB(1000000, 100000, 6, 3, 7)', 176814.44, 5e-3, {}, 'Excel doc')
  near('DB(1000000, 100000, 6, 7, 7)', 15845.10, 5e-3, {}, 'Excel doc — the pro-rated seventh year')
  near('EFFECT(0.0525, 4)', 0.0535427, 1e-7, {}, 'Excel doc')
  near('NOMINAL(0.053543, 4)', 0.05250032, 1e-8, {}, 'Excel doc')
  err('EFFECT(0, 4)', '#NUM!', {}, 'a zero rate is #NUM!')
  const m = { m: [-120000, 39000, 30000, 21000, 37000, 46000] as Vec }
  near('MIRR(m, 0.1, 0.12)', 0.1261, 5e-5, m, 'Excel doc — 13% shown; 12.61%')
  near('MIRR(m, 0.1, 0.14)', 0.1348, 5e-5, m, 'Excel doc — 14% shown; 13.48%')
  near('MIRR(m, 0.1, 0.12)', -0.048, 5e-4, { m: m.m.slice(0, 4) }, 'Excel doc — after three years, -4.8%')
}

// ------------------------------------------------------------------ dates
{
  is('WEEKNUM("2012-03-09")', 10, {}, 'Excel doc — weeks start Sunday')
  is('WEEKNUM("2012-03-09", 2)', 11, {}, 'Excel doc — weeks start Monday')
  // 2024-01-07 is a Sunday: week 2 when weeks start on Sunday, still week 1 on Monday
  is('WEEKNUM("2024-01-07")', 2)
  is('WEEKNUM("2024-01-07", 11)', 1)
  is('WEEKNUM("2024-01-07", 17)', 2)
  is('WEEKNUM("2021-01-01", 21)', 53, {}, 'type 21 is the ISO week — 1 Jan 2021 is ISO week 53 of 2020')
  err('WEEKNUM("2024-01-07", 3)', '#NUM!', {}, 'return type 3 does not exist for WEEKNUM')
  is('ISOWEEKNUM("2012-03-09")', 10, {}, 'Excel doc')
  is('ISOWEEKNUM("2021-01-01")', 53)
  // Excel doc (YEARFRAC): 1 Jan 2012 to 30 Jul 2012.
  near('YEARFRAC("2012-01-01", "2012-07-30")', 0.58055556, 1e-8, {}, 'Excel doc — basis 0, US 30/360')
  near('YEARFRAC("2012-01-01", "2012-07-30", 1)', 0.57650273, 1e-8, {}, 'Excel doc — actual/actual')
  near('YEARFRAC("2012-01-01", "2012-07-30", 3)', 0.57808219, 1e-8, {}, 'Excel doc — actual/365')
  near('YEARFRAC("2012-01-01", "2012-07-30", 2)', 211 / 360, 1e-12, {}, 'actual/360')
  near('YEARFRAC("2012-07-30", "2012-01-01", 1)', 0.57650273, 1e-8, {}, 'order does not matter')
  err('YEARFRAC("2012-01-01", "2012-07-30", 5)', '#NUM!', {}, 'basis 5 does not exist')
  is('DAYS360("2011-01-30", "2011-12-31")', 330, {}, 'Excel doc')
  is('DAYS360("2011-01-01", "2011-01-31")', 30, {}, 'Excel doc')
  is('DAYS360("2011-01-01", "2011-12-31")', 360, {}, 'Excel doc')
  is('DAYS360("2011-01-30", "2011-12-31", TRUE)', 330, {}, 'European method')
  is('DAYS360("2011-01-01", "2011-01-31", TRUE)', 29, {}, 'European: the 31st is the 30th')
  // Excel doc (NETWORKDAYS.INTL / WORKDAY.INTL)
  is('NETWORKDAYS.INTL("2006-01-01", "2006-01-31")', 22, {}, 'Excel doc')
  is('NETWORKDAYS.INTL("2006-02-28", "2006-01-31")', -21, {}, 'Excel doc — backwards is negative')
  const hol = { h: ['2006-01-02', '2006-01-16'] as Vec }
  is('NETWORKDAYS.INTL("2006-01-01", "2006-02-01", 7, h)', 22, hol, 'Excel doc — Friday/Saturday weekend')
  is('NETWORKDAYS.INTL("2006-01-01", "2006-02-01", "0010001", h)', 20, hol, 'Excel doc — Wednesday and Sunday off')
  err('WORKDAY.INTL("2012-01-01", 30, 0)', '#NUM!', {}, 'Excel doc — weekend 0 is #NUM!')
  is('WORKDAY.INTL("2012-01-01", 90, 11)', '2012-04-14', {}, 'Excel doc (serial 41013)')
  is('WORKDAY.INTL("2012-01-01", 30, 17)', '2012-02-05', {}, 'Excel doc (Saturday-only weekend)')
  err('WORKDAY.INTL("2012-01-01", 30, "1111111")', '#VALUE!', {}, 'no working day at all')
  err('WORKDAY.INTL("2012-01-01", 30, "11")', '#VALUE!', {}, 'a weekend string is seven characters')
}

// ------------------------------------------------------------- regression
{
  // Excel doc (FORECAST / FORECAST.LINEAR)
  const f = { y: [6, 7, 9, 15, 21] as Vec, x: [20, 28, 31, 38, 40] as Vec }
  near('FORECAST(30, y, x)', 10.607253, 1e-6, f, 'Excel doc')
  near('FORECAST.LINEAR(30, y, x)', 10.607253, 1e-6, f, 'Excel doc')
  near('TREND(y, x, 30)', 10.607253, 1e-6, f, 'TREND agrees with FORECAST at one x')
  err('FORECAST(30, y, x)', '#N/A', { y: [1, 2, 3], x: [1, 2] }, 'ranges of different sizes are #N/A')
  err('FORECAST(30, y, x)', '#DIV/0!', { y: [1, 2, 3], x: [5, 5, 5] }, 'x values that do not vary are #DIV/0!')
  // Excel doc (SLOPE, RSQ, STEYX share this data; INTERCEPT uses its first five)
  const s = { y: [2, 3, 9, 1, 8, 7, 5] as Vec, x: [6, 5, 11, 7, 5, 4, 4] as Vec }
  near('SLOPE(y, x)', 0.305556, 1e-6, s, 'Excel doc')
  near('RSQ(y, x)', 0.05795, 1e-5, s, 'Excel doc')
  near('STEYX(y, x)', 3.305719, 1e-6, s, 'Excel doc')
  near('INTERCEPT(y, x)', 0.0483871, 1e-7, { y: [2, 3, 9, 1, 8], x: [6, 5, 11, 7, 5] }, 'Excel doc')
  near('SLOPE(y, x)', 0.305556, 1e-6, { y: [2, 3, 9, 1, 8, 7, 5, 'n/a'], x: [6, 5, 11, 7, 5, 4, 4, 99] },
    'a pair with text in it is dropped, not read as zero')
  // Excel doc (GROWTH): units sold in months 11–16, projected to month 17.
  const g = { u: [33100, 47300, 69000, 102000, 150000, 220000] as Vec, mo: [11, 12, 13, 14, 15, 16] as Vec }
  near('GROWTH(u, mo, 17)', 320196.7184, 1e-3, g, 'Excel doc')
  near('GROWTH(u, mo)', 32618.20377, 1e-4, g, 'Excel doc — first fitted value')
  err('GROWTH(u, mo, 17)', '#NUM!', { u: [1, 0, 3], mo: [1, 2, 3] }, 'a non-positive y cannot be fitted exponentially')
}

// --------------------------------------------------------- rank, aggregate
{
  const p = { p: [13, 12, 11, 8, 4, 3, 2, 1, 1, 1] as Vec }
  is('PERCENTRANK.INC(p, 2)', 0.333, p, 'Excel doc — truncated, not rounded')
  is('PERCENTRANK.INC(p, 4)', 0.555, p, 'Excel doc')
  is('PERCENTRANK.INC(p, 8)', 0.666, p, 'Excel doc')
  is('PERCENTRANK.INC(p, 5)', 0.583, p, 'Excel doc — interpolated between 4 and 8')
  is('PERCENTRANK(p, 5)', 0.583, p, 'the legacy name is the same function')
  err('PERCENTRANK.INC(p, 14)', '#N/A', p, 'outside the data is #N/A')
  const r = { r: [89, 88, 92, 101, 94, 97, 95] as Vec }
  is('RANK.AVG(94, r)', 4, r, 'Excel doc')
  is('RANK.AVG(1, p)', 9, p, 'three tied values at ranks 8, 9 and 10 share rank 9')
  is('RANK.AVG(1, p, 1)', 2, p, 'ascending: ranks 1, 2, 3 share 2')
  err('RANK.AVG(5, p)', '#N/A', p, 'a value not in the list is #N/A')
  const e = { e: [10, 'x', 30, 5] as Vec }
  const withErr: Vec = [10, ev('1/0'), 30, 5]
  is('AGGREGATE(9, 6, e)', 45, { e: withErr }, 'AGGREGATE(9, 6, …) sums while ignoring the #DIV/0! — what it is for')
  err('AGGREGATE(9, 4, e)', '#DIV/0!', { e: withErr }, 'option 4 ignores nothing, so the error propagates')
  is('AGGREGATE(14, 6, e, 2)', 10, { e: withErr }, 'LARGE through AGGREGATE, errors ignored')
  is('AGGREGATE(4, 0, e)', 30, e, 'MAX')
  err('AGGREGATE(20, 0, e)', '#VALUE!', e, 'function 20 does not exist')
}

// ----------------------------------------------------------- bases, text
{
  is('BASE(7, 2)', '111', {}, 'Excel doc')
  is('BASE(100, 16)', '64', {}, 'Excel doc')
  is('BASE(15, 2, 10)', '0000001111', {}, 'Excel doc')
  is('DECIMAL("FF", 16)', 255, {}, 'Excel doc')
  is('DECIMAL(111, 2)', 7, {}, 'Excel doc')
  is('DECIMAL("zap", 36)', 45745, {}, 'Excel doc')
  err('DECIMAL("12", 2)', '#NUM!', {}, '"2" is not a binary digit')
  is('ROMAN(499)', 'CDXCIX', {}, 'Excel doc (form 0)')
  is('ROMAN(1999)', 'MCMXCIX')
  // Excel's doc table for 499 across the five forms, and its logical forms:
  // TRUE is classic, FALSE is simplified (form 4) — not 0, which num(FALSE) is.
  is('ROMAN(499, 0)', 'CDXCIX', {}, 'Excel doc')
  is('ROMAN(499, 1)', 'LDVLIV', {}, 'Excel doc')
  is('ROMAN(499, 2)', 'XDIX', {}, 'Excel doc')
  is('ROMAN(499, 3)', 'VDIV', {}, 'Excel doc')
  is('ROMAN(499, 4)', 'ID', {}, 'Excel doc')
  is('ROMAN(499, TRUE)', 'CDXCIX', {}, 'Excel doc (TRUE = classic)')
  is('ROMAN(499, FALSE)', 'ID', {}, 'Excel doc (FALSE = simplified)')
  is('ROMAN(1999, 1)', 'MLMVLIV', {}, 'Excel')
  is('ROMAN(1999, 2)', 'MXMIX', {}, 'Excel')
  is('ROMAN(1999, 3)', 'MVMIV', {}, 'Excel')
  is('ROMAN(1999, 4)', 'MIM', {}, 'Excel')
  is('ROMAN(45, 1)', 'VL', {}, 'Excel')
  is('ROMAN(0)', '', {}, 'Excel: zero is the empty string')
  err('ROMAN(499, 5)', '#VALUE!', {}, 'Excel: form is 0 to 4')
  err('ROMAN(4000)', '#VALUE!', {}, 'Excel: 0 to 3999')
  err('ROMAN(-1)', '#VALUE!', {}, 'Excel: negative is #VALUE!')
  is('NUMBERVALUE("2.500,27", ",", ".")', 2500.27, {}, 'Excel doc')
  is('NUMBERVALUE("3.5%")', 0.035, {}, 'Excel doc')
  err('NUMBERVALUE("1.2.3")', '#VALUE!', {}, 'two decimal separators')
  is('UNICHAR(66)', 'B', {}, 'Excel doc')
  is('UNICODE("B")', 66, {}, 'Excel doc')
  err('UNICHAR(0)', '#VALUE!', {}, 'code point 0 is #VALUE!')
}

// -------------------------------------------------------------- HYPERLINK
{
  is('HYPERLINK("https://example.com/report", "Report")', 'Report', {}, 'the cell shows the friendly name')
  is('HYPERLINK("https://example.com/report")', 'https://example.com/report', {}, 'or the address when there is none')
  // Link mode is how the grid learns where a cell goes.
  const linked = evaluate('HYPERLINK("https://example.com/a", "A")', { cols: new Map(), n: 1, link: true })[0]
  ok(linked === 'https://example.com/a', 'in link mode HYPERLINK answers with the address')

  // Through the cell engine: the address is whatever the formula computes.
  const sheet = {
    cells: {
      [cellKey(0, 0)]: { v: 'https://example.com/q?x=1' },
      [cellKey(0, 1)]: { f: '=HYPERLINK(A1, "Open")' },
      [cellKey(0, 2)]: { f: '=HYPERLINK("javascript:alert(1)", "Click")' },
      [cellKey(0, 3)]: { f: '=1+1' },
    },
  }
  const rc = recalcCells(canvasCellSource(sheet as never))
  ok(rc.values.get(cellKey(0, 1)) === 'Open', 'B1 shows "Open"')
  ok(rc.links?.get(cellKey(0, 1)) === 'https://example.com/q?x=1', 'and points at A1\'s address, read through the reference')
  ok(rc.links?.get(cellKey(0, 2)) === 'javascript:alert(1)', 'the raw address is recorded as text…')
  ok(safeLink(rc.links?.get(cellKey(0, 2))) === null, '…and refused by safeLink, so it never becomes a link')
  ok(!rc.links?.has(cellKey(0, 3)), 'a formula without HYPERLINK has no link entry (and no second evaluation)')

  // The safety decision itself.
  for (const good of ['https://example.com', 'http://example.com/a b'.replace(' ', '%20'), 'mailto:someone@example.com']) {
    ok(safeLink(good) !== null, `safeLink allows ${good}`)
  }
  for (const bad of [
    'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd',
    'blob:https://example.com/x', 'tel:123', 'example.com', '//example.com', 'https://', 'about:blank',
    '', 'http://exa mple.com',
  ]) ok(safeLink(bad) === null, `safeLink refuses ${JSON.stringify(bad)}`)
  ok(safeLink(42) === null && safeLink(null) === null, 'and anything that is not text')
  const opened: unknown[][] = []
  const win = { open: (...a: unknown[]) => { opened.push(a); return null } }
  ok(openLink('javascript:alert(1)', win as never) === false && opened.length === 0, 'openLink never calls window.open for a refused address')
  ok(openLink('https://example.com/x', win as never) === true, 'and opens a good one')
  ok(opened.length === 1 && opened[0][0] === 'https://example.com/x' && opened[0][1] === '_blank' &&
    opened[0][2] === 'noopener,noreferrer', 'in a new tab, with noopener and noreferrer')
}

// ----------------------------------------------------------- xlsx import
// The pack makes unprefixed names importable LIVE: Excel's cached value is then
// thrown away and dash recomputes. That is right only where dash computes what
// Excel computes for every argument a file can hold.
{
  const { liveFormula, importXlsx } = await import('../dash/src/xlsx.ts')
  const { writeZip } = await import('../dash/src/zip.ts')
  for (const f of ['ROMAN(A1,2)', 'ROMAN(A1,FALSE)', 'YEARFRAC(A1,B1,1)', 'WEEKNUM(A1,21)', 'XIRR(A1:A3,B1:B3)',
    'HYPERLINK("https://example.com","x")']) {
    ok(liveFormula(f).ok, `${f} imports live: dash reads every argument of it as Excel does`)
  }
  for (const f of ['TREND(A1:A3,B1:C3)', 'GROWTH(A1:A3,B1:C3,B4:C4)', '1+TREND(A1:A3)']) {
    const r = liveFormula(f)
    ok(!r.ok && 'inexact' in r && /^(TREND|GROWTH)$/.test(r.inexact ?? ''),
      `${f} keeps Excel's value: dash's TREND/GROWTH fit one x, and multiple regression would go live as #REF! (${JSON.stringify(r)})`)
  }
  // Through the real importer: Excel saved "ID" for =ROMAN(499,FALSE) and
  // "XDIX" for =ROMAN(499,2); both now go live and recompute to the same text.
  const enc = new TextEncoder()
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const fs = (ref: string, f: string, v: string) => `<c r="${ref}" t="str"><f>${f}</f><v>${v}</v></c>`
  const fn = (ref: string, f: string, v: number) => `<c r="${ref}"><f>${f}</f><v>${v}</v></c>`
  const parts = [
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="${M}"><sheetData>` +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>N</t></is></c><c r="B1" t="inlineStr"><is><t>Calc</t></is></c></row>' +
      `<row r="2"><c r="A2"><v>499</v></c>${fs('B2', 'ROMAN(A2,FALSE)', 'ID')}</row>` +
      `<row r="3"><c r="A3"><v>499</v></c>${fs('B3', 'ROMAN(A3,2)', 'XDIX')}</row>` +
      `<row r="4"><c r="A4"><v>3</v></c>${fn('B4', 'TREND(A2:A4,A2:B4)', 3)}</row>` +
      '</sheetData></worksheet>'],
  ].map(([name, s]) => ({ name, data: enc.encode(s) }))
  const imported = await importXlsx(await writeZip(parts), { idPrefix: 'fx' })
  const sheet = imported.sheets[0] as { columns: Array<{ id: string }>; cells?: Record<string, Record<string, unknown>> }
  const calc = sheet.columns[1].id
  const at = (r: number) => sheet.cells?.[`${calc}:${r + 1}`] ?? {}
  ok(at(0).f === '=ROMAN(A1,FALSE)', `=ROMAN(A2,FALSE) imports live: ${JSON.stringify(at(0))}`)
  ok(at(1).f === '=ROMAN(A2,2)', `=ROMAN(A3,2) imports live: ${JSON.stringify(at(1))}`)
  ok(at(2).f === undefined && at(2).xlsxF === '=TREND(A2:A4,A2:B4)',
    `a two-x TREND keeps Excel's value and its text beside it: ${JSON.stringify(at(2))}`)
  // and recompute to exactly what Excel cached
  is('ROMAN(n, FALSE)', 'ID', { n: [499] }, 'Excel: the value the file cached')
  is('ROMAN(n, 2)', 'XDIX', { n: [499] }, 'Excel: the value the file cached')
}

{
  const pack = ['XIRR', 'XNPV', 'RATE', 'NPER', 'IPMT', 'PPMT', 'CUMIPMT', 'CUMPRINC', 'SLN', 'DDB', 'DB',
    'EFFECT', 'NOMINAL', 'MIRR', 'WEEKNUM', 'ISOWEEKNUM', 'YEARFRAC', 'DAYS360', 'NETWORKDAYS.INTL',
    'WORKDAY.INTL', 'FORECAST', 'FORECAST.LINEAR', 'TREND', 'GROWTH', 'SLOPE', 'INTERCEPT', 'RSQ', 'STEYX',
    'PERCENTRANK', 'PERCENTRANK.INC', 'RANK.AVG', 'AGGREGATE', 'BASE', 'DECIMAL', 'ROMAN', 'NUMBERVALUE',
    'UNICHAR', 'UNICODE', 'HYPERLINK']
  for (const f of pack) ok(FUNCTIONS.includes(f) && !!FN_SIGNATURE[f], `${f} is registered and has a signature`)
  ok(new Set(FUNCTIONS).size === FUNCTIONS.length, 'no name is registered twice')
  // Excel writes these with the _xlfn. prefix; without it Excel opens #NAME?.
  ok(toXlsxFormula('ISOWEEKNUM(A1)+RANK.AVG(1,B1:B3)') === '_xlfn.ISOWEEKNUM(A1)+_xlfn.RANK.AVG(1,B1:B3)',
    'export prefixes the 2010+ functions Excel needs prefixed')
  ok(toXlsxFormula('XIRR(A1:A3,B1:B3)') === 'XIRR(A1:A3,B1:B3)', 'and leaves the 2007 ones bare')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
