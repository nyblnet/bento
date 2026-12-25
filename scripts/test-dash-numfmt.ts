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
ok(isErr(serial), 'a NUMBER under a calendar code is still refused — dash keeps no serial (datetime.ts)')

const col = { type: 'number' as const, format: '#,##0.00;[Red](#,##0.00);"–"' }
ok(formatValue(-1234.5, col) === '(1,234.50)', 'a column formatted with sections prints the negative section')
ok(formatValue(0, col) === '–', '…and the zero section')
ok(shownCode(-1234.5, col.format)?.color === RED, '…and reports its colour')
ok(formatValue(1234567, { type: 'money', format: '$0.0,,"M"' }) === '$1.2M', 'an imported money column scaled to millions prints $1.2M, not $1234567.0M')

ok(canvasShown({ format: '# ??/16' } as never, 2.3125) === '2  5/16', 'a spreadsheet cell shows its custom code')
ok(canvasShown({ format: '0;-0;0;"Name: "@' } as never, 'Ada') === 'Name: Ada', 'a text cell takes the text section')
ok(canvasShown({ format: '[h]:mm' } as never, 1.5) === '36:00', 'a duration cell shows elapsed hours')
ok(canvasShown({ format: 'yyyy-mm-dd' } as never, 46085) !== '2026-03-04',
  'control: a number under a calendar code is NOT painted as a serial date on the grid')
ok(canvasShown({ format: '#,##0.00' } as never, 1234.5) === '1,234.50', 'control: a plain pattern prints as before')

console.log(`\n${pass}/${pass + fail} checks passed`)
if (fail) process.exit(1)
