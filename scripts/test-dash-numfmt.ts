#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Excel number-format codes (Format Cells ▸ Custom) — dash/src/numfmt.ts.
//
// THE CONTRACT: for a value and a code, the engine prints what Excel's
// `TEXT(value, code)` prints in en-US, character for character, and reports
// the colour the chosen section names. Every row below is `value, code →
// text, colour`. They are Excel's answers, including the odd ones: `?` pads
// with a SPACE, a `#` integer of zero prints nothing (`.5`), a phone mask with
// too few digits keeps its brackets (`() 555-1234`), and 1.005 under `0.00` is
// 1.01 because Excel rounds the 15-digit DECIMAL half away from zero, not the
// binary double (which `toFixed` rounds down).
//
// Then the integration: TEXT() through the evaluator, a column's display, a
// spreadsheet cell's display and its colour — one engine for all of them —
// and the untrusted-input guards (a colour is only ever a palette value).
//
// Run: node scripts/test-dash-numfmt.ts

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { formatCode, compile, NUMFMT_COLORS } = await import('../dash/src/numfmt.ts')
const { setViewerLocale, formatValue, shownCode } = await import('../dash/src/format.ts')
const { evaluate, isErr } = await import('../dash/src/formula.ts')
const { canvasShown } = await import('../dash/src/grid.ts')

let pass = 0
let fail = 0
function ok(cond: unknown, msg: string): void {
  if (cond) { pass++; console.log(`  ok    ${msg}`) } else { fail++; console.log(`  FAIL  ${msg}`) }
}

const RED = '#ff0000'
const BLUE = '#0000ff'
const GREEN = '#00ff00'
const T = (h: number, m: number, s: number): number => (h * 3600 + m * 60 + s) / 86400

// [value, code, Excel's TEXT() output, colour or undefined]. `null` = Excel shows ####.
type Row = [number | string | boolean, string, string | null, string?]
const ROWS: Row[] = [
  // --- digit placeholders, decimals, rounding (half away from zero, on the decimal)
  [1234.5, '0', '1235'],
  [1234.5, '0.00', '1234.50'],
  [1234.5, '#,##0', '1,235'],
  [1234.5, '#,##0.00', '1,234.50'],
  [1234567.891, '#,##0.00', '1,234,567.89'],
  [0, '#,##0', '0'],
  [0, '#,###', ''],
  [0.5, '#.##', '.5'],
  [0.5, '0.##', '0.5'],
  [5, '0.##', '5.'],
  [5, '#', '5'],
  [0, '#', ''],
  [12, '000', '012'],
  [12, '0000', '0012'],
  [7, '00.00', '07.00'],
  [12, '0,000.00', '0,012.00'],
  [123.456, '000.000', '123.456'],
  [1.5, '0.0?', '1.5 '],
  [1.25, '?.??', '1.25'],
  [0.5, '?.??', ' .5 '],
  [1.005, '0.00', '1.01'],
  [1.45, '0.0', '1.5'],
  [2.675, '0.00', '2.68'],
  [2.5, '0', '3'],
  [-2.5, '0', '-3'],
  [-0.5, '0', '-1'],
  [0.125, '0.00', '0.13'],
  [-0.125, '0.00', '-0.13'],
  [0.001, '0.00', '0.00'],
  [1e-10, '0.00', '0.00'],
  [1234567890123456789, '0', '1234567890123460000'],
  [0.1 + 0.2, '0.0000000000000000', '0.3000000000000000'],
  // --- currency and literal text
  [1234.5, '$#,##0.00', '$1,234.50'],
  [-1234.5, '$#,##0.00', '-$1,234.50'],
  [1234.5, '0.00" kg"', '1234.50 kg'],
  [5, '\\$0', '$5'],
  [5, '0\\%', '5%'],
  [5, '"+"0;"-"0;"±"0', '+5'],
  [-5, '"+"0;"-"0;"±"0', '-5'],
  [0, '"+"0;"-"0;"±"0', '±0'],
  [1234.5, '[$€-407]#,##0.00', '€1,234.50'],
  [1234.5, '#,##0.00 [$€-1]', '1,234.50 €'],
  [5551234567, '(###) ###-####', '(555) 123-4567'],
  [5551234, '(###) ###-####', '() 555-1234'],
  [123456789, '000-00-0000', '123-45-6789'],
  // --- spacing _x and fill *x (TEXT drops the fill)
  [5, '_(0_)', ' 5 '],
  [5, '0_)', '5 '],
  [1234.5, '_($* #,##0.00_)', ' $1,234.50 '],
  [-1234.5, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', ' $(1,234.50)'],
  [0, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', ' $-   '],
  ['abc', '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', ' abc '],
  // --- sections: positive;negative;zero;text
  [-1234.5, '#,##0.00;(#,##0.00)', '(1,234.50)'],
  [1234.5, '#,##0.00;(#,##0.00)', '1,234.50'],
  [0, '#,##0.00;(#,##0.00)', '0.00'],
  [0, '0;-0;"zero"', 'zero'],
  [0, '0.00;-0.00;;@', ''],
  [-5, '0;;0', ''],
  [-5, '0;-0', '-5'],
  [-5, '0;0', '5'],
  [-5, 'General;(General)', '(5)'],
  // --- colours
  [-1234.5, '#,##0.00;[Red](#,##0.00)', '(1,234.50)', RED],
  [1234.5, '#,##0.00;[Red](#,##0.00)', '1,234.50'],
  [5, '[Blue]0;[Red]-0', '5', BLUE],
  [-5, '[Blue]0;[Red]-0', '-5', RED],
  [0, '[Blue]0;[Red]-0;[Green]0', '0', GREEN],
  [-1, '[Red]0;[Blue]0', '1', BLUE],
  [5, '[Color10]0', '5', '#008000'],
  [5, '[Color3]0', '5', RED],
  [5, '[COLOR56]0', '5', '#333333'],
  [5, '[Magenta]0', '5', '#ff00ff'],
  [5, '[cyan]0', '5', '#00ffff'],
  // --- conditions
  [150, '[>=100]"big";"small"', 'big'],
  [50, '[>=100]"big";"small"', 'small'],
  [150, '[Red][>=100]0;[Blue][<100]0', '150', RED],
  [50, '[Red][>=100]0;[Blue][<100]0', '50', BLUE],
  [500, '[<1000]0;[<1000000]0.0,"K";0.0,,"M"', '500'],
  [25000, '[<1000]0;[<1000000]0.0,"K";0.0,,"M"', '25.0K'],
  [2500000, '[<1000]0;[<1000000]0.0,"K";0.0,,"M"', '2.5M'],
  // --- thousands scaling (trailing commas)
  [1234567, '#,##0,', '1,235'],
  [1234567, '0.0,,"M"', '1.2M'],
  [1234567890, '#,##0,,," B"', '1 B'],
  [999, '#,##0,"K"', '1K'],
  [1234, '#,##0.0,"K"', '1.2K'],
  // --- percent
  [0.456, '0%', '46%'],
  [0.456, '0.0%', '45.6%'],
  [0.0045, '0.00%', '0.45%'],
  [-0.25, '0%', '-25%'],
  [1, '0%', '100%'],
  // --- scientific
  [12345, '0.00E+00', '1.23E+04'],
  [0.00012345, '0.00E+00', '1.23E-04'],
  [12345, '0.00E-00', '1.23E04'],
  [0.00012345, '0.00E-00', '1.23E-04'],
  [12345, '##0.0E+0', '12.3E+3'],
  [1234567, '##0.0E+0', '1.2E+6'],
  [0, '0.00E+00', '0.00E+00'],
  [-12345, '0.00E+00', '-1.23E+04'],
  [99999, '0.0E+00', '1.0E+05'],
  // --- fractions
  [1.25, '# ?/?', '1 1/4'],
  [0.5, '# ?/?', ' 1/2'],
  [-1.25, '# ?/?', '-1 1/4'],
  [1.5, '?/?', '3/2'],
  [0.333, '?/?', '1/3'],
  [3.14159, '# ???/???', '3  16/113'],
  [1.25, '# ??/??', '1  1/4 '],
  [2.3, '# ?/8', '2 2/8'],
  [2.3125, '# ??/16', '2  5/16'],
  [0.75, '# ?/4', ' 3/4'],
  [2, '# ?/?', '2    '],
  // --- General and @
  [1.5, 'General', '1.5'],
  [1 / 3, 'General', '0.333333333'],
  [123456789012, 'General', '1.23457E+11'],
  [1234.5, 'General" units"', '1234.5 units'],
  [5, '@', '5'],
  ['abc', '@', 'abc'],
  ['abc', '"Name: "@', 'Name: abc'],
  ['abc', '0;-0;0;[Red]@', 'abc', RED],
  ['abc', '0.00', 'abc'],
  ['x', '0;0;0', 'x'],
  [true, '0', 'TRUE'],
  // --- dates (Excel serials: 46085 is 2026-03-04, a Wednesday)
  [46085, 'yyyy-mm-dd', '2026-03-04'],
  [46085, 'dd/mm/yyyy', '04/03/2026'],
  [46085, 'm/d/yy', '3/4/26'],
  [46085, 'd mmm yyyy', '4 Mar 2026'],
  [46085, 'dddd, mmmm d, yyyy', 'Wednesday, March 4, 2026'],
  [46085, 'ddd', 'Wed'],
  [46085, 'mmmmm', 'M'],
  [46085, '[$-409]mmmm d, yyyy', 'March 4, 2026'],
  [46085.5, 'yyyy-mm-dd hh:mm', '2026-03-04 12:00'],
  [46085.75, 'h:mm AM/PM', '6:00 PM'],
  [46085.75, 'hh:mm:ss', '18:00:00'],
  [46085.999999, 'yyyy-mm-dd hh:mm:ss', '2026-03-05 00:00:00'],
  [60, 'yyyy-mm-dd', '1900-02-29'],
  [61, 'yyyy-mm-dd', '1900-03-01'],
  [1, 'dddd', 'Sunday'],
  [-1, 'yyyy-mm-dd', null],
  // --- times, elapsed, fractional seconds
  [0.5, 'h AM/PM', '12 PM'],
  [0, 'h AM/PM', '12 AM'],
  [0.25, 'h:mm A/P', '6:00 A'],
  [0.5, '"Time: "h:mm', 'Time: 12:00'],
  [1.5, 'h:mm', '12:00'],
  [1.5, '[h]:mm', '36:00'],
  [1.5, '[h]:mm:ss', '36:00:00'],
  [0.0625, '[mm]:ss', '90:00'],
  [0.0625, '[ss]', '5400'],
  [T(12, 0, 0.5), 'hh:mm:ss.0', '12:00:00.5'],
  [T(12, 0, 0.5), 'hh:mm:ss', '12:00:01'],
  [T(12, 34, 56.789), 'hh:mm:ss.000', '12:34:56.789'],
  [T(0, 1, 5.25), 'mm:ss.00', '01:05.25'],
]

console.log(`Excel TEXT() parity — ${ROWS.length} cases`)
for (const [v, code, want, color] of ROWS) {
  const got = formatCode(v, code)
  const label = `TEXT(${JSON.stringify(v)}, ${JSON.stringify(code)})`
  if (want === null) { ok(got === null, `${label} is #### (null)`); continue }
  ok(got?.text === want, `${label} = ${JSON.stringify(want)}${got?.text === want ? '' : ` (got ${JSON.stringify(got?.text)})`}`)
  ok(got?.color === color, `  …colour ${color ?? 'none'}${got?.color === color ? '' : ` (got ${got?.color})`}`)
}
ok(ROWS.length >= 100, `at least 100 Excel cases (${ROWS.length})`)

// --- the viewer's glyphs: the code says how many digits, the locale how to punctuate
ok(formatCode(1234.5, '#,##0.00', { decimal: ',', group: '.' })?.text === '1.234,50',
  'a German reader sees 1.234,50 for #,##0.00 — same digits, their separators')

// --- untrusted input: colours are palette values only, codes are bounded
const palette = new Set<string>([...Object.values(NUMFMT_COLORS.named), ...NUMFMT_COLORS.indexed])
for (const code of ['[Color99]0', '[Color0]0', '[red;background:url(x)]0', '[#123456]0', '[<script>]0', '["Red"]0']) {
  const c = formatCode(5, code)?.color
  ok(c === undefined || palette.has(c), `${code}: no colour outside the fixed palette (got ${c})`)
  ok(c === undefined, `${code}: and in fact none at all`)
}
for (const code of ['[Red]0', '[Blue]0;[Red]0', '[Color23]0']) {
  const c = formatCode(-5, code)?.color
  ok(!!c && /^#[0-9a-f]{6}$/.test(c) && palette.has(c), `${code}: the colour is a #rrggbb from the palette`)
}
ok(compile('0'.repeat(256)) === null, 'a code longer than Excel\'s 255 characters is refused')
ok(compile('0;0;0;@;0') === null, 'five sections is not a code')
const big = formatCode(1, '0.' + '0'.repeat(200))
ok(big === null || big.text.length < 40, 'a code asking for 200 decimals cannot make a 200-digit string')
for (const v of [NaN, Infinity, -Infinity]) ok(formatCode(v, '0.00') === null, `${v} formats to nothing rather than throwing`)
let threw = false
try {
  for (const code of ['"', '[', '\\', '_', '*', ';;;', '0/', '/0', 'E+', '0E+', '[h', '?/', '#,##0.00;[Red', '0.0,,,,,,,,,,,,', '[>=]0']) {
    formatCode(-1234.5, code); formatCode('t', code); formatCode(0, code)
  }
} catch { threw = true }
ok(!threw, 'malformed codes never throw')

// --- integration: one engine for TEXT(), a column, and a spreadsheet cell
setViewerLocale('en-US')
const ev = (src: string): unknown => evaluate(src, { cols: new Map(), n: 1 })[0] ?? null
ok(ev('TEXT(-1234.5, "#,##0.00;(#,##0.00)")') === '(1,234.50)', 'TEXT() takes the negative section')
ok(ev('TEXT(1.25, "# ?/?")') === '1 1/4', 'TEXT() prints a fraction')
ok(ev('TEXT(12345, "0.00E+00")') === '1.23E+04', 'TEXT() prints scientific')
ok(ev('TEXT(1.5, "[h]:mm")') === '36:00', 'TEXT() prints elapsed hours past a day')
ok(ev('TEXT(1234567, "0.0,,")') === '1.2', 'TEXT() scales by trailing commas')
ok(ev('TEXT(-1234.5, "$#,##0.00")') === '-$1,234.50', 'TEXT() puts the minus before the currency sign, as Excel does')
ok(ev('TEXT(5, "@")') === '5', 'TEXT(5, "@") is "5"')
ok(ev('TEXT("2026-03-04", "dddd")') === 'Wednesday', 'a dash date under a date code prints through the engine')
const serial = ev('TEXT(46085, "dd/mm/yyyy")')
ok(serial === '04/03/2026', 'a NUMBER under a calendar code is the day Excel counts by it')

const col = { type: 'number' as const, format: '#,##0.00;[Red](#,##0.00);"–"' }
ok(formatValue(-1234.5, col) === '(1,234.50)', 'a column formatted with sections prints the negative section')
ok(formatValue(0, col) === '–', '…and the zero section')
ok(shownCode(-1234.5, col.format)?.color === RED, '…and reports its colour')
ok(formatValue(1234567, { type: 'money', format: '$0.0,,"M"' }) === '$1.2M', 'an imported money column scaled to millions prints $1.2M, not $1234567.0M')

ok(canvasShown({ format: '# ??/16' } as never, 2.3125) === '2  5/16', 'a spreadsheet cell shows its custom code')
ok(canvasShown({ format: '0;-0;0;"Name: "@' } as never, 'Ada') === 'Name: Ada', 'a text cell takes the text section')
ok(canvasShown({ format: '[h]:mm' } as never, 1.5) === '36:00', 'a duration cell shows elapsed hours')
for (const [n, f, want] of [[46085, 'yyyy-mm-dd', '2026-03-04'], [46000, 'd-mmm-yy', '9-Dec-25'], [46000.75, 'yyyy-mm-dd hh:mm', '2025-12-09 18:00'], [1, 'yyyy-mm-dd', '1900-01-01'], [59, 'yyyy-mm-dd', '1900-02-28'], [61, 'yyyy-mm-dd', '1900-03-01'], [2958465, 'yyyy-mm-dd', '9999-12-31']] as const)
  ok(canvasShown({ format: f } as never, n) === want, `${n} under ${f} is the day Excel counts by it, as formulas read it: ${canvasShown({ format: f } as never, n)}`)
for (const n of [0, 0.5, -3, 2958466, 1e300]) ok(!/19|20|99/.test(canvasShown({ format: 'yyyy-mm-dd' } as never, n)) || n > 1e6, `${n} is no day, and shown as a number: ${canvasShown({ format: 'yyyy-mm-dd' } as never, n)}`)
ok(canvasShown({ format: '#,##0.00' } as never, 1234.5) === '1,234.50', 'control: a plain pattern prints as before')

// A number without a format: Excel's General, in eleven characters or in as many as the cell has room for
{
  const { generalText, averaged } = await import('../dash/src/format.ts'), show = (v: number): string => formatValue(v, { type: 'number' })
  const l: Array<[number, string]> = [[1234.567, '1234.567'], [0.256, '0.256'], [0.1 + 0.2, '0.3'], [1 / 3, '0.333333333'], [-1 / 3, '-0.333333333'], [2 / 3, '0.666666667'], [1e5 / 3, '33333.33333'], [5, '5'], [0, '0'], [-0.5, '-0.5'], [12345678901, '12345678901'], [123456789012, '123456789012'], [9783161484100, '9783161484100'], [-999999999999999, '-999999999999999'], [1e15, '1E+15'], [123456789012.5, '1.23457E+11'], [1e21, '1E+21'], [0.0001234, '0.0001234'], [1.5e-10, '1.5E-10'], [7.894410268e-8, '7.89441E-08'], [0.00001, '0.00001'], [99999999999.9, '1E+11'], [1.0000000001, '1'], [2026, '2026']]
  const bad = l.filter(([v, want]) => show(v) !== want || canvasShown({ v } as never, v) !== want).map(([v, want]) => `${v}: ${show(v)}, wanted ${want}`); ok(!bad.length, `a number without a format shows its digits ${bad.join(' | ')}`)
  const narrow = ([[1234.567, 6, '1234.6'], [1234.567, 5, '1235'], [1234.567, 4, '1235'], [1234.567, 3, '####'], [1 / 3, 4, '0.33'], [123456789, 9, '123456789'], [123456789, 7, '####'], [123456789.5, 7, '1.2E+08'], [123456789.5, 5, '1E+08'], [123456789.5, 4, '####'], [2e18, 5, '2E+18'], [-1234.567, 6, '-1235'], [0.00012, 4, '0'], [9.99, 3, '10'], [999.9, 3, '####']] as Array<[number, number, string]>).filter(([v, n, want]) => generalText(v, n) !== want).map(([v, n, want]) => `${v} in ${n}: ${generalText(v, n)}, wanted ${want}`); ok(!narrow.length, `…and in a narrow cell it is rounded, never cut ${narrow.join(' | ')}`)
  let cut = 0; for (let i = 0; i < 20_000; i++) { const v = (Math.random() - 0.5) * 10 ** (Math.random() * 24 - 8), n = 1 + Math.floor(Math.random() * 11), s = generalText(v, n); if (s === '####') continue; const m = /^-?\d+(?:\.(\d+))?(?:E([+-]\d+))?$/.exec(s), step = m ? 10 ** (Number(m[2] ?? 0) - (m[1]?.length ?? 0)) : 0; if (!m || (n < 11 ? s.length > n : s.replace('-', '').length > 11) || Math.abs(Number(s) - v) > step * 0.500001) cut++ } ok(cut === 0, `20,000 numbers in cells of every width: each fits, and is itself rounded to the last place shown (${cut} are not)`)
  { const { listLabel, Total, totalOfAll } = await import('../dash/src/format.ts'), { aggregate } = await import('../dash/src/grid.ts'), col = { type: 'number' as const }, ids = [9783161484100, 9783161484117, 1 / 3]; ok(JSON.stringify(ids.map((v) => listLabel(v, col))) === '["9783161484100","9783161484117","0.3333333333333333"]', 'a list of values has every digit of them')
    const sum = (l: number[]) => aggregate('sum', (i) => l[i], l.length, null); ok(sum([0.1, 0.2, -0.3]) === 0 && sum([19.99, -19.99, 100.1, -100.1, 0.3, -0.1, -0.2]) === 0 && sum([1e-17]) === 1e-17 && sum([1, 1e-9]) === 1 + 1e-9 && sum([1e-20, 2e-20]) === 3e-20 && sum([900000000000000, -899999999999999]) === 1 && sum([5e12, -4999999999999.99]) === 0.01 && sum([1234567.1, -1234567]) === 0.1 && sum([1 / 3]) === 1 / 3 && Object.is(sum([0.1, -0.1]), 0) && Object.is(sum([-0]), 0) && sum([1e308, 1e308]) === Infinity, 'a total that cancels out is nothing, and a small one is itself'); const l = evaluate('=SUM(0.1,0.2,-0.3)'.slice(1), {} as never) as unknown; ok(typeof l !== 'number' || l !== 0, '=SUM() is left as Excel has it')
    // ledgers: debits first, then the credits in another order; one cent over; the rows in any order; the same digits everywhere
    let x = 7; const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647, mix = (a: number[]) => a.map((v) => [rnd(), v]).sort((p, q) => p[0] - q[0]).map((p) => p[1])
    let open = 0, cent = 0, exact = 0, order = 0, tried = 0
    for (const most of [100, 1e6, 1e9]) for (const n of [10, 50, 200, 1000, 5000]) for (let i = 0; i < 20; i++) {
      tried++; const c = Array.from({ length: n }, () => Math.round(rnd() * most * 100)), a = c.map((v) => v / 100), all = [...a, ...mix(a.map((v) => -v))]
      if (!Object.is(sum(all), 0)) open++; if (sum([...all, 0.01]) !== 0.01) cent++
      const signed = c.map((v, k) => (k % 3 ? v : -v)), s = sum(signed.map((v) => v / 100)); if (s !== signed.reduce((p, q) => p + q, 0) / 100) exact++
      const thirds = signed.map((v) => v / 300), day = signed.map((v) => v / 86400); if (new Set([0, 1, 2].map(() => sum(mix(thirds)))).size > 1 || new Set([0, 1, 2].map(() => sum(mix(day)))).size > 1) order++
    }
    ok(open === 0 && cent === 0 && exact === 0, `${tried} ledgers: balanced is 0, one cent over is 0.01, and cents add up to the cent (${open}/${cent}/${exact})`); ok(order === 0, `the order of the rows does not change a total, of thirds and of seconds either (${order})`)
    // (the exact sum of the numbers as they are stored, by whole numbers)
    const units = (v: number): bigint => { let e = 0n; while (!Number.isInteger(v)) { v *= 2; e++ } return (BigInt(v) << 200n) >> e }, truly = (l: number[]): number => Number(l.reduce((t, v) => t + units(v), 0n) * 1000000n >> 200n) / 1e6
    let lost = 0, columns = 0
    for (const [most, n] of [[4e9, 20000], [5e8, 100000], [2.5e9, 20000], [1e10, 5000], [1e10, 100000]]) for (let i = 0; i < 3; i++) for (const more of [[most], [most, -most]]) { columns++; const l = [...more, ...Array.from({ length: n }, () => Math.round(rnd() * 1e4) * 1.19)]; if (Math.abs(sum(l)! - truly(l)) > 0.005) lost++; if (sum([...l, ...mix(l.map((v) => -v))]) !== 0) lost++ }
    ok(lost === 0, `amounts that are not rounded keep their cents beside a very large one (${lost} of ${columns})`)
    // a price, its net and its tax, the last one worked out and not rounded: nothing is left over
    let over = 0
    for (let i = 0; i < 3000; i++) { const l: number[] = []; for (let k = 0; k < 3; k++) { const g = Math.round(rnd() * 1e6) / 100; l.push(g, -(g * 0.81), -(g * 0.19)) } if (totalOfAll(l).sum !== 0) over++ }
    ok(over === 0 && totalOfAll([0.1 + 0.2, -0.3]).sum === 0, `price less net less tax is 0 (${over} of 3000 are not)`)
    const { runPivot } = await import('../dash/src/pivot.ts'), { summarize } = await import('../dash/src/filter.ts'), rows = Array.from({ length: 900 }, (_, i) => Math.round((rnd() - 0.5) * 1e7) / 100 + (i % 7 ? 0 : 1 / 3)), g = rows.map((_, i) => 'abc'[i % 3])
    const sheet = { id: 't', kind: 'table', name: 'T', rids: [[1, 900]], columns: [{ id: 'g', name: 'G', type: 'text' }, { id: 'v', name: 'V', type: 'number' }], data: { g: { enc: 'raw', v: g }, v: { enc: 'raw', v: rows } } }
    const text = JSON.stringify(runPivot(sheet as never, { from: 't', rows: ['g'], cols: [], values: [{ col: 'v', fn: 'sum' }, { col: 'v', fn: 'avg' }] } as never)), dash = sum(rows)!, mean = aggregate('avg', (i) => rows[i], 900, null)!
    ok(text.includes(`"v":${dash}`) && text.includes(`"v":${mean}`) && 'abc'.split('').every((k) => text.includes(`"v":${sum(rows.filter((_, i) => g[i] === k))}`)), 'a pivot says the digits of the totals row: every group, the grand total and the average')
    const m = summarize((_c, r) => rows[r], 'v', rows.map((_, i) => i)); ok(m.sum === dash && m.avg === mean && totalOfAll(rows).sum === dash && new Total().sum === 0, 'and so does a metric') }
  setViewerLocale('de-DE'); ok(show(1234.567) === '1234,567', "with the viewer's decimal sign"); setViewerLocale('en-US')
  ok(formatValue(1234.567, { type: 'money' }) === '1,234.57' && formatValue(0.256, { type: 'percent' }) === '26%' && formatValue(1234.567, { type: 'number', format: '0.00' }) === '1234.57', 'money, percent and whatever has a format are as before')
  ok(formatValue(10 / 3, averaged({ type: 'number' }, 'avg')) === '3.33' && formatValue(10 / 3, averaged({ type: 'number' }, 'sum')) === '3.333333333' && averaged({ type: 'number', format: '0.0' }, 'avg').format === '0.0', 'an average has two decimals where its column says nothing')
}

console.log(`\n${pass}/${pass + fail} checks passed`)
if (fail) process.exit(1)
