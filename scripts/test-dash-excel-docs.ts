#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// EVERY FUNCTION DASH HAS, against what Microsoft says it answers.
//
//   node scripts/test-dash-excel-docs.ts
//
// Two sources, each named on its row:
//
//   1. The worked examples of Microsoft's own page for the function (support.microsoft.com),
//      in scripts/fixtures/dash-excel-docs.json: the numbers and formulas of each table,
//      laid out as the page says to paste them, at A1, and the result printed beside them.
//      The table is put on a spreadsheet and the whole sheet is calculated, so references,
//      criteria and dates go the way they go in the app. 2.5 printed as "$2.50" is
//      compared to the digits printed.
//   2. For what the pages say in words (what a negative does, what a blank is, what
//      happens on a miss), rows written here with the page named.
//
// WHERE DASH ANSWERS OTHERWISE ON PURPOSE it is in DIFFERENT below, with the reason: the
// list is the whole of it, and a row that starts to agree fails until it is taken off.

import { readFileSync } from 'node:fs'
const { canvasCellSource, recalcCells, cellKey } = await import('../dash/src/cellformula.ts')
const { isErr, FUNCTIONS } = await import('../dash/src/formula.ts')
const { setViewerLocale } = await import('../dash/src/format.ts')
const { readTemporal } = await import('../dash/src/datetime.ts')
setViewerLocale('en-US')

let checks = 0, failures = 0
const seen = new Set<string>(), agree: string[] = []
const url = (fn: string): string => PAGE[fn] ?? `https://support.microsoft.com/en-us/excel/functions/${fn.toLowerCase().replace(/\./g, '-')}-function`
const PAGE: Record<string, string> = {}

type Val = number | string | boolean | null
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const two = (n: number | string): string => String(n).padStart(2, '0')
const year = (y: string): string => (y.length === 4 ? y : `${Number(y) < 30 ? 20 : 19}${y}`)
/** What a US Excel makes of a table's cell when it is pasted; dash keeps a date as `yyyy-mm-dd`. */
function pasted(s: string): Val | { f: string } {
  if (s === '') return null
  if (/^=/.test(s)) return { f: s }
  if (/^#(?:N\/A|[A-Z/0]+[!?])$/.test(s)) return { f: `=${s}` }
  if (/^(?:TRUE|FALSE)$/.test(s)) return s === 'TRUE'
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?: (\d{1,2}):(\d{2}))?$/.exec(s)
  if (m) return `${year(m[3])}-${two(m[1])}-${two(m[2])}${m[4] ? ` ${two(m[4])}:${m[5]}` : ''}`
  m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/.exec(s)
  if (m) return `${year(m[3])}-${two(MON.indexOf(m[2].toLowerCase()) + 1)}-${two(m[1])}`
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))? ([AP])M$/.exec(s)
  if (m) return `${two((Number(m[1]) % 12) + (m[4] === 'P' ? 12 : 0))}:${m[2]}${m[3] && m[3] !== '00' ? `:${m[3]}` : ''}`
  const n = /^(\(?)(-?)\$?(-?[\d,]*\.?\d+)(%?)(\)?)$/.exec(s)
  if (n && !/^0\d/.test(n[3])) { const v = Number(n[3].replace(/,/g, '')) * (n[1] ? -1 : 1) * (n[2] ? -1 : 1); return n[4] ? Number((v / 100).toPrecision(15)) : v }
  return s
}
const show = (v: unknown): string => (isErr(v) ? v.code : JSON.stringify(v))
const serial = (v: unknown): number | null => { const t = readTemporal(v); return t ? (t.kind === 'time' ? t.days : t.days + 25569) : null }
/** Does an answer agree with what the page prints, to the digits it prints? */
function same(got: unknown, want: string): boolean {
  if (isErr(got)) return got.code === want || (want === '' && false)
  const w = pasted(want)
  if (w === null) return got === '' || got === null
  if (typeof w === 'boolean') return got === w
  if (typeof w === 'object') return false
  if (typeof w === 'number') {
    const digits = (/\.(\d+)/.exec(want)?.[1].length ?? 0) + (want.includes('%') ? 2 : 0)
    // (a number that is text, `=RIGHT("a5")`, is printed the same way)
    const n = typeof got === 'number' ? got : serial(got) ?? (String(got) === want ? w : NaN)
    return Math.abs(n - w) <= 0.5000001 * 10 ** -digits
  }
  if (typeof got === 'string' && got.trim() === want) return true // (a web page drops the outer spaces)
  return got === w || (serial(w) !== null && serial(got) === serial(w)) || String(got) === want
}

function sheet(rows: string[][]): Map<string, unknown> {
  const cells: Record<string, { v?: Val; f?: string }> = {}
  rows.forEach((r, i) => r.forEach((s, j) => {
    const p = pasted(s)
    if (p !== null) cells[String.fromCharCode(65 + j) + (i + 1)] = typeof p === 'object' ? p : { v: p }
  }))
  return recalcCells(canvasCellSource({ id: 'g', name: 'Sheet1', kind: 'canvas', cells } as never), '2011-12-01T12:00:00').values as Map<string, unknown>
}
const at = (a: string): string => cellKey(Number(a.slice(1)) - 1, a.charCodeAt(0) - 65)

function verdict(fn: string, formula: string, got: unknown, want: string, from: string): void {
  checks++
  seen.add(fn)
  const why = DIFFERENT[formula]
  if (same(got, want)) {
    if (why) { failures++; console.log(`  FAIL  ${fn}: ${formula} agrees with Excel now; take it off the list of differences`) }
    return
  }
  if (why) { agree.push(`${fn}: ${formula} is ${show(got)} here, ${want || 'empty'} in Excel. ${why}`); return }
  failures++
  console.log(`  FAIL  ${fn}: ${formula} gave ${show(got)}, Excel gives ${want || 'an empty text'}  [${from}]`)
}

/** Answers that differ from Excel on purpose, each with why. */
const RANGE = 'A range whose end is the answer of a function; it is refused, not half read.'
const TWO_DAYS = 'The text is two different days, one in the US and one elsewhere, and dash does not guess.'
const DIFFERENT: Record<string, string> = {
  '=SUM(A2:CHOOSE(2,A3,A4,A5))': RANGE,
  '=SUM(B2:INDEX(A2:C6, 5, 2))': RANGE,
  '=INDEX((A1:C6, A8:C11), 2, 2, 2)': 'Several areas in one reference are refused.',
  '=COUNTIFS(A2:A7, "<5",B2:B7,"<5/3/2011")': TWO_DAYS,
  '=DATEVALUE(A2 & "/" & A3 & "/" & A4)': TWO_DAYS,
  '=DATEVALUE("5-JUL")': 'No year is written, and dash does not take today’s.',
  '=COUNT(A5:A6)': 'The page’s own slip: its words count A5 through A7. A5 is TRUE and A6 an error, and neither is a number.',
  '=SUM(--(A:B&A1:B1="55"))': 'Two whole columns against a heading row are two million values in one formula; it says so. A1:B1000 works.',
  '=MAX((A:A=7)*ROW(A:A))': 'The row numbers of a whole column are a million values in one formula, more than dash places; it says so. A1:A1000 works.',
}

const DOCS = JSON.parse(readFileSync(new URL('./fixtures/dash-excel-docs.json', import.meta.url), 'utf8')) as
  Array<{ fn: string; url: string; tables: Array<{ rows: string[][]; checks: Array<[string, string]> }> }>
for (const d of DOCS) {
  PAGE[d.fn] = d.url
  for (const t of d.tables) {
    const v = sheet(t.rows)
    for (const [a, want] of t.checks) {
      const f = t.rows[Number(a.slice(1)) - 1][a.charCodeAt(0) - 65]
      verdict(d.fn, f, v.get(at(a)) ?? null, want, d.url)
    }
  }
}

// ---------------------------------------------------------------- what the pages say in words

const OPERATORS = 'https://support.microsoft.com/en-us/office/calculation-operators-and-precedence-in-excel-48be406d-4975-4d31-b2b8-7af9e0e2878a'
const PRECISION = 'https://learn.microsoft.com/en-us/office/troubleshoot/excel/floating-point-arithmetic-inaccurate-result'
const ARRAYS = 'https://support.microsoft.com/en-us/office/dynamic-array-formulas-and-spilled-array-behavior-205c6b06-03ba-4151-89a1-87a7eb36e531'

/** One table of cells and what formulas over it answer. `want` is the text Excel shows; a
 *  spilled answer is written row by row, `1,2;3,4`. */
function rows(fn: string, from: string, table: string[][], list: Array<[string, string]>): void {
  list.forEach(([f, want]) => {
    const big = [...table.map((r) => [...r]), [], [], [f]], r0 = big.length - 1
    const v = sheet(big)
    if (!/[,;]/.test(want) || /^["(]/.test(want)) return verdict(fn, f, v.get(cellKey(r0, 0)) ?? null, want.replace(/^"(.*)"$/, '$1'), from)
    checks++; seen.add(fn)
    const bad = want.split(';').flatMap((l, i) => l.split(',').map((w, j) => (same(v.get(cellKey(r0 + i, j)) ?? null, w) ? '' : `${show(v.get(cellKey(r0 + i, j)))} for ${w}`))).filter(Boolean)
    if (bad.length) { failures++; console.log(`  FAIL  ${fn}: ${f} gave ${bad.slice(0, 4).join(', ')}  [${from}]`) }
  })
}
const page = (fn: string, table: string[][], list: Array<[string, string]>): void => rows(fn, url(fn), table, list)
const none: string[][] = []

rows('operators', OPERATORS, [['5', '', 'abc', '2011-03-01', 'TRUE'], ['0.3', '', '5']], [
  ['=2^3^2', '64'], ['=-2^2', '4'], ['=2^-1', '0.5'], ['=50%*2', '1'], ['=10-2-3', '5'], ['=1.5E+3', '1500'], ['=1E2+1', '101'],
  ['=1="1"', 'FALSE'], ['=TRUE=1', 'FALSE'], ['="a"="A"', 'TRUE'], ['="a">1', 'TRUE'], ['=TRUE>"z"', 'TRUE'], ['=B1=0', 'TRUE'], ['=B1=""', 'TRUE'], ['=B1=FALSE', 'TRUE'],
  ['=D1>40000', 'TRUE'], ['=D1=40603', 'TRUE'], ['=D1*2', '81206'], ['=0^0', '#NUM!'], ['=0^-1', '#DIV/0!'], ['=(-8)^(1/3)', '#NUM!'], ['=10^400', '#NUM!'], ['=1/0', '#DIV/0!'],
  ['=""+1', '#VALUE!'], ['=C1+1', '#VALUE!'], ['="5"+1', '6'], ['=TRUE+1', '2'], ['=0.1+0.2&""', '"0.3"'], ['=(1/3)&""', '"0.333333333333333"'], ['=1&2', '"12"'], ['=E1&"x"', 'TRUEx'],
  ['=#N/A+1', '#N/A'], ['="b"<"A"', 'FALSE'],
])
rows('operators', PRECISION, none, [['=0.1+0.2=0.3', 'TRUE'], ['=1.1*3=3.3', 'TRUE'], ['=0.5-0.4-0.1', '0'], ['=1.333+1.225-1.333-1.225', '0'], ['=0.1+0.2>0.3', 'FALSE'], ['=1/3=0.333', 'FALSE']])
rows('operators', ARRAYS, [['1', '2'], ['3', '4']], [['=A1:B2*10', '10,20;30,40'], ['={1,2}+{10;20}', '11,12;21,22'], ['=ROUND({1.26,2.34},{1;0})', '1.3,2.3;1,2'], ['=IF(A1:B2>2,"y","n")', 'n,n;y,y']])

const mixed = [['5', 'x'], ['', '7'], ['TRUE', '#N/A'], ["abc", '2011-03-01'], ['1.5', '']]
page('SUM', [...mixed, ['0:30:00', '08:15:00 AM'], ['0:45:00', '']].map((r) => r.map((c) => c.replace('0:30:00', '12:30:00 AM').replace('0:45:00', '12:45:00 AM').replace('08:15', '8:15'))), [
  ['=SUM(A1:A5)', '6.5'], ['=SUM(1,"5",TRUE)', '7'], ['=SUM("abc")', '#VALUE!'], ['=SUM(B1:B3)', '#N/A'], ['=SUM(A1,A4)', '5'], ['=SUM(A6:A7,B6)', '0.3958'], ['=SUM(A6:A7,B6)*24', '9.5'], ['=SUM(A2:A2)', '0'],
])
page('AVERAGE', mixed, [['=AVERAGE(A1:A5)', '3.25'], ['=AVERAGE(A2:A4)', '#DIV/0!'], ['=AVERAGE(1,TRUE)', '1']])
page('COUNT', mixed, [['=COUNT(A1:B5)', '4'], ['=COUNT(1,"5","x",TRUE)', '3'], ['=COUNT(B4:B4)', '1']])
page('COUNTA', [['', '=""', 'x']], [['=COUNTA(A1:C1)', '2'], ['=COUNTBLANK(A1:C1)', '2']]); page('COUNTBLANK', [['', '=""', 'x']], [['=COUNTBLANK(A1:C1)', '2']])
const days = [['3/1/2011', '9:05:00 AM'], ['3/9/2011', '12:30:00 PM'], ['3/5/2011', '8:15:00 AM']]
page('MAX', days, [['=MAX(A1:A3)', '3/9/2011'], ['=MAX(A1,A2,40000)', '40611'], ['=MAX(B1:B3)', '12:30:00 PM'], ['=MAX("x")', '#VALUE!'], ['=MAX(C1:C3)', '0']])
page('MIN', days, [['=MIN(A1:A3)', '3/1/2011'], ['=MIN(B1:B3)', '8:15:00 AM'], ['=MIN(C1:C3)', '0']])
page('AVERAGE', days, [['=AVERAGE(A1:A3)', '3/5/2011']]); page('MEDIAN', days, [['=MEDIAN(A1:A3)', '3/5/2011'], ['=MEDIAN(C1:C3)', '#NUM!']])
page('LARGE', days, [['=LARGE(A1:A3,2)', '3/5/2011'], ['=LARGE(A1:A3,4)', '#NUM!'], ['=SUM(LARGE({5,3,9,1},{1,2}))', '14'], ['=LARGE({5,3,9,1},{1,2})', '9,5']])
page('SMALL', days, [['=SMALL(B1:B3,1)', '8:15:00 AM'], ['=SMALL({5,3},0)', '#NUM!']])
page('PRODUCT', [['', 'x']], [['=PRODUCT(A1:B1)', '0'], ['=PRODUCT(2,"3")', '6']])
page('MODE', none, [['=MODE({1,2,3})', '#N/A'], ['=MODE({2,3,3,2})', '2']])
page('VARP', none, [['=VARP({1,2,3,4})', '1.25']]); page('STDEV', none, [['=STDEV({1})', '#DIV/0!']])
page('PERCENTILE', [['1'], ['2'], ['3'], ['4']], [['=PERCENTILE(A1:A4,0.3)', '1.9'], ['=PERCENTILE(A1:A4,1.1)', '#NUM!'], ['=PERCENTILE(B1:B4,0.5)', '#NUM!'], ['=PERCENTILE(A1:A4,"x")', '#VALUE!']])
page('QUARTILE', [['1'], ['2'], ['3'], ['4']], [['=QUARTILE(A1:A4,5)', '#NUM!'], ['=QUARTILE(A1:A4,0)', '1']])
page('RANK', [['7'], ['3']], [['=RANK(5,A1:A2)', '#N/A']]); page('CORREL', [['3', '9'], ['2', '7'], ['4', '12'], ['5', '15'], ['6', '17'], ['', '100']], [['=CORREL(A1:A5,B1:B5)', '0.997054'], ['=CORREL(A1:A6,B1:B6)', '0.997054'], ['=CORREL(A1:A5,B1:B4)', '#N/A']])
page('TREND', [['1', '2'], ['2', '4'], ['3', '6']], [['=TREND(B1:B3,A1:A3,{4,5})', '8,10'], ['=TREND(B1:B3)', '2;4;6']])
page('GROWTH', [['11', '33100'], ['12', '47300'], ['13', '69000'], ['14', '102000'], ['15', '150000'], ['16', '220000'], ['17'], ['18']], [['=GROWTH(B1:B6,A1:A6,A7:A8)', '320197;468536'], ['=GROWTH(B1:B6,A1:A6,11)', '32618']])

const area = [['north', '10'], ['South', '20'], ['', '30'], ['5', '40'], ["'5", '50'], ['TRUE', '60'], ['N*rth', '70'], ['#N/A', '80'], ['=""', '90']]
page('SUMIF', area, [
  ['=SUMIF(A1:A9,"NORTH",B1:B9)', '10'], ['=SUMIF(A1:A9,"n*",B1:B9)', '80'], ['=SUMIF(A1:A9,"N~*rth",B1:B9)', '70'], ['=SUMIF(A1:A9,"?outh",B1:B9)', '20'], ['=SUMIF(A1:A9,TRUE,B1:B9)', '60'],
  ['=SUMIF(A1:A9,"",B1:B9)', '120'], ['=SUMIF(A1:A9,"=",B1:B9)', '30'], ['=SUMIF(A1:A9,"<>",B1:B9)', '420'], ['=SUMIF(A1:A9,"<>north",B1:B9)', '440'], ['=SUMIF(A1:A9,"#N/A",B1:B9)', '80'], ['=SUMIF(B1:B9,">=80")', '170'], ['=SUMIF(A1:A9,{"north","south"},B1:B9)', '10,20'], ['=SUM(SUMIF(A1:A9,{"north","south"},B1:B9))', '30'],
])
page('COUNTIF', [['1', '3/1/2011'], ['2', '3/2/2011'], ['57', '3/3/2011'], ['', 'apples'], ['x', 'Apple pie']], [
  ['=COUNTIF(A1:A5,"<>57")', '4'], ['=COUNTIF(A1:A5,"<3")', '2'], ['=COUNTIF(A1:A5,"2")', '1'], ['=COUNTIF(B1:B5,"apple*")', '2'], ['=COUNTIF(B1:B5,"*e*")', '2'], ['=COUNTIF(B1:B5,">"&B1)', '2'], ['=COUNTIF(B1:B5,B2)', '1'], ['=COUNTIF(B1:B5,40604)', '1'], ['=COUNTIF(B1:B5,">=2011-03-02")', '2'], ['=COUNTIF(A1:A5,C1)', '0'], ['=COUNTIF(A1:A5,">a")', '1'],
])
page('AVERAGEIFS', [['1', 'a'], ['2', 'b']], [['=AVERAGEIFS(A1:A2,B1:B2,"z")', '#DIV/0!']])
page('SUMIFS', [['5', 'Apples', 'Tom'], ['4', 'Apples', 'Sarah'], ['15', 'Artichokes', 'Tom'], ['3', 'Artichokes', 'Sarah'], ['22', 'Bananas', 'Tom'], ['12', 'Bananas', 'Sarah'], ['10', 'Carrots', 'Tom'], ['33', 'Carrots', 'Sarah']], [['=SUMIFS(A1:A8, B1:B8, "=A*", C1:C8, "Tom")', '20'], ['=SUMIFS(A1:A8, B1:B8, "<>Bananas", C1:C8, "Tom")', '30'], ['=SUMIFS(A1:A8,B1:B7,"a*")', '#VALUE!']])
page('SUMPRODUCT', [['a', '1', '10'], ['b', '2', 'x'], ['a', '3', '30']], [['=SUMPRODUCT(B1:B3,C1:C3)', '100'], ['=SUMPRODUCT((A1:A3="a")*B1:B3)', '4'], ['=SUMPRODUCT(--(A1:A3="a"))', '2'], ['=SUMPRODUCT(A1:A3="a")', '0'], ['=SUMPRODUCT(B1:B3,C1:C2)', '#VALUE!'], ['=SUMPRODUCT({1,2},{3;4})', '#VALUE!']])
page('SUBTOTAL', [['10'], ['20'], ['=SUBTOTAL(9,A1:A2)'], ['5'], ['=SUBTOTAL(9,A4:A4)']], [['=SUBTOTAL(9,A1:A5)', '35'], ['=SUBTOTAL(109,A1:A5)', '35'], ['=SUBTOTAL(2,A1:A5)', '3'], ['=SUM(A1:A5)', '70'], ['=SUBTOTAL(12,A1:A5)', '#VALUE!']])
page('AGGREGATE', [['10'], ['=SUBTOTAL(9,A1:A1)'], ['#N/A']], [['=AGGREGATE(9,2,A1:A3)', '10'], ['=AGGREGATE(9,6,A1:A3)', '20'], ['=AGGREGATE(9,0,A1:A3)', '#N/A'], ['=AGGREGATE(18,6,{1;2;3;4},0.5)', '2.5']])

const fruit = [['Apple', '10', '1'], ['Banana', '20', '2'], ['Cherry', '30', '3'], ['Date', '40', '4']]
page('VLOOKUP', fruit, [['=VLOOKUP("Fontana",A1:C4,2,FALSE)', '#N/A'], ['=VLOOKUP("banana",A1:C4,2,FALSE)', '20'], ['=VLOOKUP("ch*",A1:C4,3,FALSE)', '3'], ['=VLOOKUP("Bz",A1:C4,2)', '20'], ['=VLOOKUP("Aa",A1:C4,2,TRUE)', '#N/A'], ['=VLOOKUP("Date",A1:C4,4,FALSE)', '#REF!'], ['=VLOOKUP("Date",A1:C4,0,FALSE)', '#VALUE!'], ['=VLOOKUP("Date",A1:C4,{2,3},FALSE)', '40,4'], ['=VLOOKUP("Date",A1:C4,2,)', '40'], ['=VLOOKUP("10",B1:C4,2,FALSE)', '#N/A']])
page('HLOOKUP', none, [['=HLOOKUP(2.5,{1,2,3;"a","b","c"},2)', 'b'], ['=HLOOKUP(2.5,{1,2,3;"a","b","c"},2,FALSE)', '#N/A']])
page('MATCH', fruit, [['=MATCH("b",{"a","b","c"},0)', '2'], ['=MATCH(25,B1:B4)', '2'], ['=MATCH(25,{40,30,20,10},-1)', '2'], ['=MATCH("*rry",A1:A4,0)', '3'], ['=MATCH(5,B1:B4)', '#N/A'], ['=MATCH(9E+307,B1:B4)', '4'], ['=MATCH({10,30},B1:B4,0)', '1,3']])
page('LOOKUP', [['4.14', 'red'], ['4.19', 'orange'], ['5.17', 'yellow'], ['5.77', 'green'], ['6.39', 'blue']], [['=LOOKUP(4.19,A1:A5,B1:B5)', 'orange'], ['=LOOKUP(5.75,A1:A5,B1:B5)', 'yellow'], ['=LOOKUP(7.66,A1:A5,B1:B5)', 'blue'], ['=LOOKUP(0,A1:A5,B1:B5)', '#N/A'], ['=LOOKUP(5.2,A1:B5)', 'yellow'], ['=LOOKUP(2,1/(A1:A5<>""),B1:B5)', 'blue'], ['=LOOKUP("C",{"a","b","c","d";1,2,3,4})', '3']])
page('INDEX', fruit, [['=INDEX(A1:C4,2,0)', 'Banana,20,2'], ['=INDEX(A1:C4,2)', 'Banana,20,2'], ['=SUM(INDEX(A1:C4,0,2))', '100'], ['=INDEX(A1:C4,5,1)', '#REF!'], ['=INDEX(A1:C4,1,4)', '#REF!'], ['=INDEX(A1:A4,3)', 'Cherry'], ['=INDEX(A1:C1,2)', '10'], ['=INDEX(B1:B4,{1;3})', '10;30'], ['=INDEX(B1:B4,MATCH("Date",A1:A4,0))', '40']])
page('XLOOKUP', fruit, [['=XLOOKUP("Cherry",A1:A4,B1:B4)', '30'], ['=XLOOKUP("Fig",A1:A4,B1:B4)', '#N/A'], ['=XLOOKUP("Fig",A1:A4,B1:B4,"none")', 'none'], ['=XLOOKUP(25,B1:B4,A1:A4,,-1)', 'Banana'], ['=XLOOKUP(25,B1:B4,A1:A4,,1)', 'Cherry'], ['=XLOOKUP("b*",A1:A4,B1:B4,,2)', '20'], ['=XLOOKUP("b*",A1:A4,B1:B4)', '#N/A'], ['=XLOOKUP("Date",A1:A4,B1:C4)', '40,4'], ['=XLOOKUP({"Date";"Apple"},A1:A4,B1:B4)', '40;10'], ['=XLOOKUP(1,{1,2,1},{"a","b","c"},,0,-1)', 'c'], ['=XLOOKUP("Date",A1:A4,B1:B3)', '#VALUE!']])
page('XMATCH', none, [['=XMATCH(4,{5,4,3,2,1})', '2'], ['=XMATCH(4.5,{5,4,3,2,1},1)', '1'], ['=XMATCH(4.5,{5,4,3,2,1},-1)', '2'], ['=XMATCH("b",{"a","B"})', '2']])

page('IF', [['50'], ['23'], ['', '#N/A']], [['=IF(A1>100,"Over Budget","OK")', 'OK'], ['=IF(B3,1,2)', '#N/A'], ['=IF("abc",1,2)', '#VALUE!'], ['=IF("true",1,2)', '1'], ['=IF(A3,1,2)', '2'], ['=IF(FALSE,1)', 'FALSE'], ['=IF(TRUE,,1)', '0'], ['=IF(TRUE,5,1/0)', '5'], ['=IF(TRUE,7,A1:A3)', '7'], ['=SUM(IF(TRUE,A1:A2,0))', '73']])
page('IFS', none, [['=IFS(FALSE,1,TRUE,2)', '2'], ['=IFS(FALSE,1)', '#N/A'], ['=IFS("x",1)', '#VALUE!'], ['=IFS(1/0,1,TRUE,2)', '#DIV/0!']])
page('IFNA', none, [['=IFNA(#N/A,"Not found")', 'Not found'], ['=IFNA(1/0,"x")', '#DIV/0!'], ['=IFNA(5,"x")', '5']]); page('IFERROR', none, [['=IFERROR(1/0,)', '0'], ['=IFERROR({1,#N/A,3},0)', '1,0,3']])
page('SWITCH', [['1/2/2011', '99', '3']], [['=SWITCH(WEEKDAY(A1),1,"Sunday",2,"Monday",3,"Tuesday","No match")', 'Sunday'], ['=SWITCH(B1,1,"Sunday",2,"Monday",3,"Tuesday")', '#N/A'], ['=SWITCH(B1,1,"Sunday",2,"Monday","No match")', 'No match'], ['=SWITCH(C1,1,"Sunday",2,"Monday",3,"Tuesday","No match")', 'Tuesday'], ['=SWITCH("3",3,"number","text")', 'text']])
const flags = [['50', 'TRUE', 'x', ''], ['100', 'FALSE', 'y', '']]
page('AND', flags, [['=AND(A1>1,A1<100)', 'TRUE'], ['=IF(AND(A1<A2,A1<100),A1,"The value is out of range")', '50'], ['=IF(AND(A2>1,A2<100),A2,"The value is out of range")', 'The value is out of range'], ['=AND(B1:B2)', 'FALSE'], ['=AND(B1:D1)', 'TRUE'], ['=AND(C1:D2)', '#VALUE!'], ['=AND(A1:A2>10)', 'TRUE'], ['=AND("x")', '#VALUE!'], ['=AND(TRUE,1/0)', '#DIV/0!']])
page('OR', flags, [['=OR(A1>1,A1<100)', 'TRUE'], ['=IF(OR(A1<0,A1>50),A1,"The value is out of range")', 'The value is out of range'], ['=OR(B1:B2)', 'TRUE'], ['=OR(C1:C2)', '#VALUE!']])
page('XOR', none, [['=XOR(3>0,2<9)', 'FALSE'], ['=XOR(3>12,4<6)', 'TRUE'], ['=XOR({TRUE,TRUE,TRUE})', 'TRUE']])
page('NOT', flags, [['=NOT(A1>100)', 'TRUE'], ['=NOT("x")', '#VALUE!'], ['=NOT(D1)', 'TRUE'], ['=NOT(#N/A)', '#N/A']])
page('TRUE', none, [['=TRUE()', 'TRUE'], ['=TRUE', 'TRUE']]); page('FALSE', none, [['=FALSE()', 'FALSE']]); page('NA', none, [['=NA()', '#N/A']])
for (const f of ['ISBLANK', 'ISERR', 'ISERROR', 'ISNUMBER', 'ISTEXT']) PAGE[f] = PAGE.IS
page('ISBLANK', [['', '=""']], [['=ISBLANK(A1)', 'TRUE'], ['=ISBLANK(B1)', 'FALSE'], ['=ISBLANK("")', 'FALSE']]); page('ISERR', none, [['=ISERR(1/0)', 'TRUE'], ['=ISERR(#N/A)', 'FALSE']]); page('ISERROR', none, [['=ISERROR(#N/A)', 'TRUE'], ['=ISERROR(1)', 'FALSE']])
page('ISNUMBER', days, [['=ISNUMBER(A1)', 'TRUE'], ['=ISNUMBER("5")', 'FALSE'], ['=ISNUMBER(B1)', 'TRUE']]); page('ISTEXT', days, [['=ISTEXT(A1)', 'FALSE'], ['=ISTEXT("5")', 'TRUE'], ['=ISTEXT(5)', 'FALSE']])

page('LEFT', none, [['=LEFT("abc",-1)', '#VALUE!'], ['=LEFT("abc",0)', ''], ['=LEFT("abc",9)', 'abc'], ['=LEFT("abc",)', ''], ['=LEFT(#N/A,1)', '#N/A']]); page('RIGHT', none, [['=RIGHT("abc",-1)', '#VALUE!'], ['=RIGHT("abc",0)', ''], ['=RIGHT("abc",9)', 'abc']])
page('MID', none, [['=MID("abc",0,1)', '#VALUE!'], ['=MID("abc",1,-1)', '#VALUE!'], ['=MID("abc",2,9)', 'bc'], ['=MID("abc",4,1)', '']]); page('LEN', [['', '#N/A', '3/1/2011']], [['=LEN(A1)', '0'], ['=LEN(B1)', '#N/A'], ['=LEN(1/4)', '4']])
PAGE.FIND = 'https://support.microsoft.com/en-us/office/find-findb-functions-c7912941-af2a-4bdf-a553-d0d89b0a0628'
page('FIND', [['Miriam McGovern']], [['=FIND("M",A1)', '1'], ['=FIND("m",A1)', '6'], ['=FIND("M",A1,3)', '8'], ['=FIND("z",A1)', '#VALUE!'], ['=FIND("",A1)', '1'], ['=FIND("M",A1,0)', '#VALUE!']])
page('SEARCH', none, [['=SEARCH("n","printer")', '4'], ['=SEARCH("base","database")', '5'], ['=SEARCH("z","abc")', '#VALUE!'], ['=SEARCH("b?d","abcd")', '2'], ['=SEARCH("b?d","abd")', '#VALUE!'], ['=SEARCH("b*d","abcd")', '2'], ['=SEARCH("~?","what?")', '5'], ['=SEARCH("(a)","xay")', '#VALUE!']])
page('SUBSTITUTE', none, [['=SUBSTITUTE("aaa","a","b",0)', '#VALUE!'], ['=SUBSTITUTE("aaa","a","b",4)', 'aaa'], ['=SUBSTITUTE("aAa","a","b")', 'bAb'], ['=SUBSTITUTE("aaa","","b")', 'aaa']])
page('TRIM', none, [['=LEN(TRIM("  a   b "))', '3'], ['=LEN(TRIM("a"&UNICHAR(160)))', '2'], ['=LEN(TRIM("a"&UNICHAR(10)&"b"))', '3']]); page('PROPER', none, [['=PROPER("it\'s o\'neil")', "It'S O'Neil"]])
page('REPT', none, [['=REPT("ab",2.9)', 'abab'], ['=REPT("ab",-1)', '#VALUE!'], ['=REPT("ab",0)', ''], ['=REPT("ab",20000)', '#VALUE!']]); page('REPLACE', none, [['=REPLACE("abc",0,1,"x")', '#VALUE!']])
page('CONCATENATE', [['brook trout', 'Andreas', 'Hauser'], ['species'], ['32']], [['=CONCATENATE("Stream population for ", A1, " ", A2, " is ", A3, "/mile.")', 'Stream population for brook trout species is 32/mile.'], ['=CONCATENATE(B1, " ", C1)', 'Andreas Hauser']])
page('TEXTJOIN', none, [['=TEXTJOIN({",",";"},TRUE,{"a","b","c","d"})', '"a,b;c,d"'], ['=TEXTJOIN("-",FALSE,"a","","b")', 'a--b'], ['=TEXTJOIN("-",TRUE,"a",#N/A)', '#N/A']])
page('TEXT', [['3/14/2012', '1:29:00 PM', 'abc']], [['=TEXT(1234.567,"$#,##0.00")', '"$1,234.57"'], ['=TEXT(A1,"MM/DD/YY")', '"03/14/12"'], ['=TEXT(A1,"DDDD")', 'Wednesday'], ['=TEXT(B1,"H:MM AM/PM")', '"1:29 PM"'], ['=TEXT(0.285,"0.0%")', '"28.5%"'], ['=TRIM(TEXT(0.34,"# ?/?"))', '"1/3"'], ['=TEXT(12200000,"0.00E+00")', '"1.22E+07"'], ['=TEXT(1234567898,"[<=9999999]###-####;(###) ###-####")', '"(123) 456-7898"'], ['=TEXT(1234,"0000000")', '"0001234"'], ['=TEXT(40982,"yyyy-mm-dd")', '"2012-03-14"'], ['=TEXT(C1,"0.00")', 'abc'], ['=TEXT(5,"")', '']])
page('VALUE', [['']], [['=VALUE("abc")', '#VALUE!'], ['=VALUE("12%")', '0.12'], ['=VALUE("3/15/2011")', '40617'], ['=VALUE(A1)', '0'], ['=VALUE("")', '#VALUE!'], ['=VALUE("(5)")', '-5']]); page('NUMBERVALUE', none, [['=NUMBERVALUE("")', '0'], ['=NUMBERVALUE("1.2.3")', '#VALUE!'], ['=NUMBERVALUE("9%%")', '0.0009']])
page('UNICHAR', none, [['=UNICHAR(32)&"x"', '" x"']]); page('HYPERLINK', none, [['=HYPERLINK("https://example.com","Report")', 'Report'], ['=HYPERLINK("https://example.com")', 'https://example.com']])

page('MOD', [['3/1/2011 18:00']], [['=MOD(5,0)', '#DIV/0!'], ['=MOD(5.5,2)', '1.5'], ['=MOD(-0.25,1)', '0.75'], ['=MOD(A1,1)', '0.75'], ['=MOD(0,5)', '0']]); page('POWER', none, [['=POWER(0,0)', '#NUM!'], ['=POWER(-1,0.5)', '#NUM!']])
page('CEILING', [['9:07:00 AM']], [['=CEILING(5,0)', '0'], ['=CEILING(5,-2)', '#NUM!'], ['=CEILING(A1,TIME(0,15,0))', '9:15:00 AM'], ['=CEILING("x",1)', '#VALUE!']]); page('FLOOR', [['9:07:00 AM']], [['=FLOOR(5,0)', '#DIV/0!'], ['=FLOOR(-2.5,2)', '-4'], ['=FLOOR(A1,TIME(0,15,0))', '9:00:00 AM']])
page('MROUND', [['9:08:00 AM']], [['=MROUND(A1,TIME(0,15,0))', '9:15:00 AM'], ['=MROUND(7.5,5)', '10'], ['=MROUND(5,0)', '0']])
page('ROUND', none, [['=ROUND(2.5,0)', '3'], ['=ROUND(-2.5,0)', '-3'], ['=ROUND(1.005,2)', '1.01'], ['=ROUND(2.675,2)', '2.68'], ['=ROUND(0.285,2)', '0.29'], ['=ROUND(5.5,)', '6'], ['=ROUND("x",1)', '#VALUE!'], ['=ROUND(1234.5678,-9)', '0']])
page('ROUNDUP', none, [['=ROUNDUP(1.1*100,0)', '110'], ['=ROUNDUP(0.00001,2)', '0.01'], ['=ROUNDUP(-2.1,0)', '-3']]); page('ROUNDDOWN', none, [['=ROUNDDOWN(-2.9,0)', '-2'], ['=ROUNDDOWN(4.35*100,0)', '435'], ['=ROUNDDOWN(0.3*10,0)', '3']])
page('INT', none, [['=INT(-0.5)', '-1']]); page('SQRT', none, [['=SQRT(-1)', '#NUM!'], ['=SQRT("4")', '2']]); page('LN', none, [['=LN(0)', '#NUM!']]); page('LOG10', none, [['=LOG10(-1)', '#NUM!']]); page('EXP', none, [['=EXP(1000)', '#NUM!']])
// the plain functions of step 7a: the pages' own examples first, then what they say in words
page('EXACT', [['word', 'word'], ['Word', 'word'], ['w ord', 'word']], [['=EXACT(A1,B1)', 'TRUE'], ['=EXACT(A2,B2)', 'FALSE'], ['=EXACT(A3,B3)', 'FALSE'], ['=EXACT(5,"5")', 'TRUE'], ['=EXACT(#N/A,1)', '#N/A']])
page('CHAR', none, [['=CHAR(65)', 'A'], ['=CHAR(33)', '!'], ['=CHAR(128)', '€'], ['=CHAR(65.9)', 'A'], ['=CHAR(0)', '#VALUE!'], ['=CHAR(256)', '#VALUE!'], ['=LEN("a"&CHAR(10)&"b")', '3']]); page('CODE', none, [['=CODE("A")', '65'], ['=CODE("!")', '33'], ['=CODE("€uro")', '128'], ['=CODE("é")', '233'], ['=CODE("Ω")', '63'], ['=CODE("")', '#VALUE!']])
page('CLEAN', [['=CHAR(9)&"Monthly report"&CHAR(10)']], [['=CLEAN(A1)', 'Monthly report'], ['=LEN(CLEAN(A1))', '14'], ['=LEN(CLEAN("a"&UNICHAR(160)))', '2']])
page('T', [['Rainfall'], ['19'], ['TRUE'], ['3/1/2011']], [['=T(A1)', 'Rainfall'], ['=T(A2)', ''], ['=T(A3)', ''], ['=T(A4)', ''], ['=T(#N/A)', '#N/A'], ['=T(A1:A3)', 'Rainfall']]); page('N', [['7'], ['Even'], ['TRUE'], ['4/17/2011']], [['=N(A1)', '7'], ['=N(A2)', '0'], ['=N(A3)', '1'], ['=N(A4)', '40650'], ['=N("7")', '0'], ['=N(A1:A3)', '7'], ['=SUMPRODUCT(N(A1:A3=7))', '1'], ['=N(1/0)', '#DIV/0!']])
page('FIXED', [['1234.567'], ['-1234.567'], ['44.332']], [['=FIXED(A1,1)', '"1,234.6"'], ['=FIXED(A1,-1)', '"1,230"'], ['=FIXED(A2,-1,TRUE)', '-1230'], ['=FIXED(A3)', '44.33'], ['=FIXED(1.005,2)', '1.01'], ['=ISTEXT(FIXED(1))', 'TRUE'], ['=LEN(FIXED(0,127))', '129'], ['=FIXED(1234.567,)', '"1,235"'], ['=FIXED(1,128)', '#VALUE!']])
page('TRUNC', none, [['=TRUNC(8.9)', '8'], ['=TRUNC(-8.9)', '-8'], ['=TRUNC(0.45)', '0'], ['=TRUNC(1234.567,2)', '1234.56'], ['=TRUNC(1234.567,-2)', '1200'], ['=TRUNC("2011-03-01 18:00")', '3/1/2011']]); page('QUOTIENT', none, [['=QUOTIENT(5,2)', '2'], ['=QUOTIENT(4.5,3.1)', '1'], ['=QUOTIENT(-10,3)', '-3'], ['=QUOTIENT(5,0)', '#DIV/0!'], ['=QUOTIENT("x",1)', '#VALUE!'], ['=QUOTIENT(0.6,0.2)', '3'], ['=QUOTIENT(999999999999999,2)', '499999999999999'], ['=QUOTIENT(TRUE,1)', '#VALUE!'], ['=TRUNC(999999999999999/2)', '499999999999999'], ['=TRUNC(5.5,)', '5']])
page('EVEN', none, [['=EVEN(1.5)', '2'], ['=EVEN(3)', '4'], ['=EVEN(2)', '2'], ['=EVEN(-1)', '-2'], ['=EVEN(0)', '0'], ['=EVEN("x")', '#VALUE!']]); page('ODD', none, [['=ODD(1.5)', '3'], ['=ODD(3)', '3'], ['=ODD(2)', '3'], ['=ODD(-1)', '-1'], ['=ODD(-2)', '-3'], ['=ODD(0)', '1']])
page('CEILING.MATH', none, [['=CEILING.MATH(24.3,5)', '25'], ['=CEILING.MATH(6.7)', '7'], ['=CEILING.MATH(-8.1,2)', '-8'], ['=CEILING.MATH(-5.5,2,-1)', '-6'], ['=CEILING.MATH(-6.3,1,1)', '-7'], ['=CEILING.MATH(5.5,-2)', '6'], ['=CEILING.MATH(5,0)', '0'], ['=CEILING.MATH(0.3,0.1)', '0.3']])
page('FLOOR.MATH', none, [['=FLOOR.MATH(24.3,5)', '20'], ['=FLOOR.MATH(6.7)', '6'], ['=FLOOR.MATH(-8.1,2)', '-10'], ['=FLOOR.MATH(-5.5,2,-1)', '-4'], ['=FLOOR.MATH(-6.3,1,-1)', '-6'], ['=FLOOR.MATH(5,0)', '0']])
page('LOG', none, [['=LOG(10)', '1'], ['=LOG(8,2)', '3'], ['=LOG(86,2.7182818)', '4.4543473'], ['=LOG(125,5)=3', 'TRUE'], ['=LOG(1000)=3', 'TRUE'], ['=LOG(0)', '#NUM!'], ['=LOG(5,1)', '#DIV/0!'], ['=LOG(5,-2)', '#NUM!']])
page('SIN', none, [['=SIN(PI())', '0.0'], ['=SIN(PI()/2)', '1.0'], ['=SIN(30*PI()/180)', '0.5'], ['=SIN(RADIANS(30))', '0.5'], ['=SIN(2^27)', '#NUM!']]); page('COS', none, [['=COS(1.047)', '0.5001711'], ['=COS(60*PI()/180)', '0.5'], ['=COS(RADIANS(60))', '0.5']]); page('TAN', none, [['=TAN(0.785)', '0.99920'], ['=TAN(45*PI()/180)', '1'], ['=TAN(RADIANS(45))', '1']])
page('RADIANS', none, [['=RADIANS(270)', '4.712389']]); page('DEGREES', none, [['=DEGREES(PI())', '180']]); page('FACT', none, [['=FACT(5)', '120'], ['=FACT(1.9)', '1'], ['=FACT(0)', '1'], ['=FACT(-1)', '#NUM!'], ['=FACT(1)', '1'], ['=FACT(171)', '#NUM!'], ['=FACT(20)', '2432902008176640000']])
page('COMBIN', none, [['=COMBIN(8,2)', '28'], ['=COMBIN(52,5)', '2598960'], ['=COMBIN(8.9,2.9)', '28'], ['=COMBIN(8,9)', '#NUM!'], ['=COMBIN(-1,0)', '#NUM!'], ['=COMBIN("x",1)', '#VALUE!'], ['=COMBIN(2000,1000)', '#NUM!']]); page('PERMUT', [['100'], ['3']], [['=PERMUT(A1,A2)', '970200'], ['=PERMUT(3,2)', '6'], ['=PERMUT(0,0)', '#NUM!'], ['=PERMUT(3,4)', '#NUM!']])
page('GCD', [['24', '36', '', 'x']], [['=GCD(5,2)', '1'], ['=GCD(24,36)', '12'], ['=GCD(7,1)', '1'], ['=GCD(5,0)', '5'], ['=GCD(A1:C1)', '12'], ['=GCD(A1:D1)', '#VALUE!'], ['=GCD(-1,2)', '#NUM!'], ['=GCD(2^53,2)', '#NUM!'], ['=GCD(7.9,14)', '7']]); page('LCM', none, [['=LCM(5,2)', '10'], ['=LCM(24,36)', '72'], ['=LCM(5,0)', '0'], ['=LCM(2^52,3)', '#NUM!']])
page('SUMSQ', [['3', 'x', 'TRUE', '', '4']], [['=SUMSQ(3,4)', '25'], ['=SUMSQ(A1:E1)', '25'], ['=SUMSQ("3",TRUE)', '10'], ['=SUMSQ("x")', '#VALUE!']])
const seven = [['4'], ['5'], ['8'], ['7'], ['11'], ['4'], ['3'], ['x'], ['']]
page('GEOMEAN', seven, [['=GEOMEAN(A1:A7)', '5.476987'], ['=GEOMEAN(A1:A9)', '5.476987'], ['=GEOMEAN(4,9)=6', 'TRUE'], ['=GEOMEAN(1,0)', '#NUM!'], ['=GEOMEAN(A8:A9)', '#NUM!'], ['=GEOMEAN(1E200,1E200)/1E200', '1.000000']]); page('HARMEAN', seven, [['=HARMEAN(A1:A7)', '5.028376'], ['=HARMEAN(1,-1)', '#NUM!']])
for (const f of ['ISNA', 'ISLOGICAL', 'ISNONTEXT', 'ISREF']) PAGE[f] = PAGE.IS
page('ISNA', none, [['=ISNA(1/0)', 'FALSE'], ['=ISNA(1)', 'FALSE']]); page('ISLOGICAL', none, [['=ISLOGICAL(1>0)', 'TRUE'], ['=ISLOGICAL(1/0)', 'FALSE']]); page('ISNONTEXT', [['', 'a', '3/1/2011']], [['=ISNONTEXT(A1)', 'TRUE'], ['=ISNONTEXT(B1)', 'FALSE'], ['=ISNONTEXT(C1)', 'TRUE'], ['=ISNONTEXT(1/0)', 'TRUE']])
page('ISODD', none, [['=ISODD(-1)', 'TRUE'], ['=ISODD(2.5)', 'FALSE'], ['=ISODD(5)', 'TRUE'], ['=ISODD("x")', '#VALUE!']]); page('ISEVEN', [['12/23/2011', '']], [['=ISEVEN(-1)', 'FALSE'], ['=ISEVEN(2.5)', 'TRUE'], ['=ISEVEN(5)', 'FALSE'], ['=ISEVEN(0)', 'TRUE'], ['=ISEVEN(A1)', 'TRUE'], ['=ISEVEN(B1)', 'TRUE']])
page('ISREF', none, [['=ISREF(A1:B9)', 'TRUE'], ['=ISREF(A1+1)', 'FALSE'], ['=ISREF("A1")', 'FALSE'], ['=ISREF(A4)', 'TRUE'], ['=ISREF(INDEX(D1:D3,2))', 'TRUE'], ['=ISREF(INDEX({1,2},2))', 'FALSE'], ['=ISREF(IF(TRUE,A1,5))', 'TRUE'], ['=ISREF(IF(FALSE,A1,5))', 'FALSE'], ['=LET(x,A1,ISREF(x))', 'TRUE'], ['=LET(x,5,ISREF(x))', 'FALSE']])
page('ISFORMULA', [['=TODAY()'], ['7'], ['Hello, world!'], ['=3/0']], [['=ISFORMULA(A1)', 'TRUE'], ['=ISFORMULA(A2)', 'FALSE'], ['=ISFORMULA(A3)', 'FALSE'], ['=ISFORMULA(A4)', 'TRUE'], ['=ISFORMULA(A5)', 'FALSE'], ['=ISFORMULA(5)', '#VALUE!'], ['=ISFORMULA(A1:A5)', 'TRUE;FALSE;FALSE;TRUE;FALSE'], ['=SUMPRODUCT(--ISFORMULA(A1:A4))', '2']])
page('TYPE', [['Smith', '', '3/1/2011']], [['=TYPE(A1)', '2'], ['=TYPE("Mr. "&A1)', '2'], ['=TYPE(2+A1)', '16'], ['=TYPE({1,2;3,4})', '64'], ['=TYPE(TRUE)', '4'], ['=TYPE(B1)', '1'], ['=TYPE(C1)', '1'], ['=TYPE(A1:B1)', '64']])
page('ERROR.TYPE', [['#NULL!'], ['#DIV/0!'], ['#REF!']], [['=ERROR.TYPE(A1)', '1'], ['=IF(ERROR.TYPE(A2)<3,CHOOSE(ERROR.TYPE(A2),"Ranges do not intersect","The divisor is zero"))', 'The divisor is zero'], ['=ERROR.TYPE(#VALUE!)', '3'], ['=ERROR.TYPE(A3)', '4'], ['=ERROR.TYPE(NOSUCH(1))', '5'], ['=ERROR.TYPE(SQRT(-1))', '6'], ['=ERROR.TYPE(#N/A)', '7'], ['=ERROR.TYPE(5)', '#N/A']])
page('FREQUENCY', [['79', '70'], ['85', '79'], ['78', '89'], ['85'], ['50'], ['81'], ['95'], ['88'], ['97'], ['x']], [['=FREQUENCY(A1:A10,B1:B3)', '1;2;4;2'], ['=FREQUENCY(A1:A10,{89;70;79})', '4;1;2;2'], ['=FREQUENCY(C1:C3,B1:B3)', '0;0;0;0'], ['=FREQUENCY(A1:A9,C1:C3)', '9'], ['=SUM(FREQUENCY(A1:A9,A1:A9))', '9'], ['=SUM(--(FREQUENCY(A1:A9,A1:A9)>0))', '8']])
const people = [['Tom', '52', 'East'], ['Fritz', '19', 'West'], ['Amy', '22', 'East'], ['Sravan', '66', 'West'], ['Xi', '19', 'East']]
page('SORTBY', people, [['=SORTBY(A1:C5,C1:C5,1,B1:B5,-1)', 'Tom,52,East;Amy,22,East;Xi,19,East;Sravan,66,West;Fritz,19,West'], ['=SORTBY(A1:A5,B1:B5)', 'Fritz;Xi;Amy;Tom;Sravan'], ['=SORTBY(A1:A5,C1:C5,,B1:B5)', 'Xi;Amy;Tom;Fritz;Sravan'], ['=SORTBY({"a","b","c"},{3,1,2})', 'b,c,a'], ['=SORTBY(A1:A5,B1:B5,2)', '#VALUE!'], ['=SORTBY(A1:A5,B1:B4)', '#VALUE!'], ['=SORTBY(A1:A5,B1:C5)', '#VALUE!'], ['=SORTBY(5,1)', '5']])
page('ADDRESS', none, [['=ADDRESS(2,3)', '$C$2'], ['=ADDRESS(2,3,2)', 'C$2'], ['=ADDRESS(2,3,3)', '$C2'], ['=ADDRESS(2,3,4)', 'C2'], ['=ADDRESS(2,3,2,FALSE)', 'R2C[3]'], ['=ADDRESS(2,3,1,FALSE,"[Book1]Sheet1")', "'[Book1]Sheet1'!R2C3"], ['=ADDRESS(2,3,1,FALSE,"EXCEL SHEET")', "'EXCEL SHEET'!R2C3"], ['=ADDRESS(1,1,,,"Sheet2")', 'Sheet2!$A$1'], ['=ADDRESS(1,1,1,TRUE,"Übersicht")', 'Übersicht!$A$1'], ['=ADDRESS(1,1,1,TRUE,"R1C1")', "'R1C1'!$A$1"], ['=ADDRESS(1,1,1,TRUE,"A1")', "'A1'!$A$1"], ["=ADDRESS(1,1,1,TRUE,\"It's\")", "'It''s'!$A$1"], ['=ADDRESS(0,1)', '#VALUE!'], ['=ADDRESS(1,16385)', '#VALUE!'], ['=ADDRESS(1,1,5)', '#VALUE!']])
page('SHEET', none, [['=SHEET()', '1'], ['=SHEET(A9)', '1'], ['=SHEET("badSheetName")', '#N/A'], ['=SHEET(5)', '#N/A']])

page('INDIRECT', [['Data'], ['B2', '1.333'], ['B3', '45'], ['=1/0', '10'], ['5', '62']], [['=INDIRECT(A2)', '1.333'], ['=INDIRECT(A3)', '45'], ['=INDIRECT("B"&A5)', '62'], ['=INDIRECT("x y")', '#REF!'], ['=INDIRECT("")', '#REF!'], ['=INDIRECT(A4)', '#DIV/0!'], ['=INDIRECT("A1048577")', '#REF!'], ['=INDIRECT("XFE1")', '#REF!'], ['=INDIRECT("R5C2",FALSE)', '62'], ['=SUM(INDIRECT("B2:B5"))', '118.333'], ['=SUM(ROW(INDIRECT("1:9")))', '45'], ['=INDIRECT("B2:B3")', '1.333;45'], ['=INDIRECT("[Other.xlsx]S!A1")', '#REF!']])
page('OFFSET', [['', 'Data', 'Data'], ['', '4', '10'], ['', '8', '3'], ['', '3', '6'], ['', '5', '7']], [['=OFFSET(D3,-1,-2,1,1)', '4'], ['=SUM(OFFSET(D3:F5,-1,-2,3,3))', '34'], ['=OFFSET(D3,-3,-3)', '#REF!'], ['=SUM(OFFSET(B2,1,0,2))', '11'], ['=SUM(OFFSET(B5,0,0,-2,2))', '21'], ['=OFFSET(B2,1,1)', '3'], ['=OFFSET(B2,,1)', '10'], ['=OFFSET(5,1,1)', '#VALUE!'], ['=OFFSET(B2,0,0,0)', '#REF!'], ['=OFFSET(B2,"x",0)', '#VALUE!'], ['=OFFSET(B2:C3,1,0)', '8,3;3,6'], ['=SUM(OFFSET(B2,0,0,COUNT(B1:B5),1))', '20'], ['=AVERAGE(OFFSET(B1,COUNTA(B1:B5)-1,0,-3,1))', '5.3333']])
page('RAND', none, [['=AND(RAND()>=0,RAND()<1)', 'TRUE'], ['=RAND()=RAND()', 'FALSE'], ['=AND(RAND()*100>=0,RAND()*100<100)', 'TRUE']]); page('RANDBETWEEN', none, [['=AND(RANDBETWEEN(1,100)>=1,RANDBETWEEN(1,100)<=100)', 'TRUE'], ['=ABS(RANDBETWEEN(-1,1))<=1', 'TRUE'], ['=RANDBETWEEN(3.2,4.9)', '4'], ['=RANDBETWEEN(5,1)', '#NUM!'], ['=RANDBETWEEN("x",1)', '#VALUE!']])
page('SEQUENCE', none, [['=SEQUENCE(2,3)', '1,2,3;4,5,6'], ['=SEQUENCE(3,,5,-2)', '5;3;1']]); page('LET', none, [['=LET(x, 5, SUM(x, 1))', '6']])
page('FILTER', fruit, [['=FILTER(A1:B4,B1:B4>25)', 'Cherry,30;Date,40'], ['=FILTER(A1:A4,B1:B4>99,"none")', 'none'], ['=FILTER(A1:A4,B1:B4>99)', '#CALC!'], ['=FILTER(A1:A4,{1;#N/A;0;1})', '#N/A']])
page('SORT', [['3', 'c'], ['1', 'a'], ['2', 'B']], [['=SORT(A1:B3)', '1,a;2,B;3,c'], ['=SORT(A1:B3,2,-1)', '3,c;2,B;1,a'], ['=SORT({3,1,2},1,1,TRUE)', '1,2,3']]); page('UNIQUE', none, [['=UNIQUE({1;2;1;3})', '1;2;3'], ['=UNIQUE({1;2;1},FALSE,TRUE)', '2'], ['=UNIQUE({"a";"A"})', 'a']])
page('TRANSPOSE', [['1', '2'], ['3', '4']], [['=TRANSPOSE(A1:B2)', '1,3;2,4']]); page('TOCOL', [['1', '2'], ['3', '4']], [['=TOCOL(A1:B2)', '1;2;3;4'], ['=TOCOL(A1:B2,,TRUE)', '1;3;2;4']]); page('TOROW', [['1', ''], ['3', '4']], [['=TOROW(A1:B2,1)', '1,3,4']])
page('TAKE', [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']], [['=TAKE(A1:C3,2)', '1,2,3;4,5,6'], ['=TAKE(A1:C3,,2)', '1,2;4,5;7,8'], ['=TAKE(A1:C3,-2)', '4,5,6;7,8,9'], ['=TAKE(A1:C3,2,2)', '1,2;4,5']]); page('DROP', [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']], [['=DROP(A1:C3,2)', '7,8,9'], ['=DROP(A1:C3,,2)', '3;6;9'], ['=DROP(A1:C3,-2)', '1,2,3'], ['=DROP(A1:C3,2,2)', '9']])
page('CHOOSECOLS', [['1', '2', '3'], ['4', '5', '6']], [['=CHOOSECOLS(A1:C2,1,3,1)', '1,3,1;4,6,4'], ['=CHOOSECOLS(A1:C2,-1)', '3;6'], ['=CHOOSECOLS(A1:C2,4)', '#VALUE!']]); page('CHOOSEROWS', [['1', '2'], ['3', '4'], ['5', '6']], [['=CHOOSEROWS(A1:B3,{1,3},2)', '1,2;5,6;3,4'], ['=CHOOSEROWS(A1:B3,-1)', '5,6']])
page('HSTACK', none, [['=HSTACK({1;2},{3;4})', '1,3;2,4'], ['=HSTACK({1;2},{3})', '1,3;2,#N/A']]); page('VSTACK', none, [['=VSTACK({1,2},{3,4})', '1,2;3,4'], ['=VSTACK({1,2},3)', '1,2;3,#N/A']]); page('EXPAND', none, [['=EXPAND({1,2;3,4},3,3)', '1,2,#N/A;3,4,#N/A;#N/A,#N/A,#N/A']])
page('WRAPROWS', none, [['=WRAPROWS({"A","B","C","D"},3,"x")', 'A,B,C;D,x,x']]); page('WRAPCOLS', none, [['=WRAPCOLS({"A","B","C","D"},3)', 'A,D;B,#N/A;C,#N/A']]); page('TEXTSPLIT', none, [['=TEXTSPLIT("Dakota Lennon Sanchez"," ")', 'Dakota,Lennon,Sanchez'], ['=TEXTSPLIT("1,2,3;4,5,6",",",";")', '1,2,3;4,5,6']])
page('LAMBDA', [['104']], [['=LAMBDA(temp, (5/9) * (temp-32))(A1)', '40'], ['=LAMBDA(a, b, SQRT((a^2+b^2)))(3,4)', '5'], ['=LAMBDA(text, LEN(TRIM(text)) - LEN(SUBSTITUTE(TRIM(text), " ", "")) + 1)("I came, I saw, I conquered.")', '6']])
page('MAP', none, [['=MAP({1,2,5,6},LAMBDA(a,IF(a>4,a*a,a)))', '1,2,25,36']]); page('REDUCE', none, [['=REDUCE(0,{1,2;3,4},LAMBDA(a,b,a+b^2))', '30']]); page('SCAN', none, [['=SCAN(1,{1,2,3},LAMBDA(a,b,a*b))', '1,2,6']]); page('MAKEARRAY', none, [['=MAKEARRAY(2,3,LAMBDA(r,c,r*c))', '1,2,3;2,4,6']]); page('BYROW', none, [['=BYROW({1,2;3,4},LAMBDA(r,MAX(r)))', '2;4']]); page('BYCOL', none, [['=BYCOL({1,2;3,4},LAMBDA(c,MAX(c)))', '3,4']])
page('DECIMAL', none, [['=DECIMAL("FF",16)', '255'], ['=DECIMAL(111,2)', '7'], ['=DECIMAL("zap",36)', '45745'], ['=DECIMAL("9",8)', '#NUM!']])
page('ROW', none, [['=ROW(B5)', '5']]); page('COLUMN', none, [['=COLUMN(D10)', '4'], ['=COLUMN(B1:D1)', '2,3,4']]); page('CHOOSE', none, [['=CHOOSE(0,1)', '#VALUE!'], ['=CHOOSE(3,1,2)', '#VALUE!'], ['=CHOOSE(2.9,"a","b","c")', 'b'], ['=CHOOSE(1,"a",1/0)', 'a']])

page('DATE', none, [['=DATE(108,1,2)', '1/2/2008'], ['=DATE(2008,1,2)', '1/2/2008'], ['=DATE(2008,14,2)', '2/2/2009'], ['=DATE(2008,-3,2)', '9/2/2007'], ['=DATE(2008,1,35)', '2/4/2008'], ['=DATE(2008,1,-15)', '12/16/2007'], ['=DATE(10000,1,1)', '#NUM!'], ['=DATE(-1,1,1)', '#NUM!']])
page('DATEDIF', [['1/1/2001', '1/1/2003'], ['6/1/2001', '8/15/2002']], [['=DATEDIF(A1,B1,"Y")', '2'], ['=DATEDIF(A2,B2,"D")', '440'], ['=DATEDIF(A2,B2,"YD")', '75'], ['=DATEDIF(B1,A1,"D")', '#NUM!'], ['=DATEDIF(A2,B2,"m")', '14']])
page('DATEVALUE', none, [['=DATEVALUE("August 22, 2011")', '40777'], ['=DATEVALUE("x")', '#VALUE!'], ['=DATEVALUE("2011-02-30")', '#VALUE!']]); page('DAY', none, [['=DAY(40617)', '15'], ['=DAY("x")', '#VALUE!']]); page('MONTH', none, [['=MONTH(40617)', '3']]); page('YEAR', none, [['=YEAR(40617)', '2011']])
page('HOUR', none, [['=HOUR("7:45 PM")', '19'], ['=HOUR(0.78125)', '18'], ['=HOUR("x")', '#VALUE!']]); page('MINUTE', none, [['=MINUTE("6:45 PM")', '45'], ['=MINUTE(0.78125)', '45']]); page('SECOND', none, [['=SECOND("6:45:18 PM")', '18']])
page('TIME', none, [['=TIME(27,0,0)', '0.125'], ['=TIME(0,750,0)', '0.520833'], ['=TIME(0,0,2000)', '0.023148'], ['=TIME(-1,0,0)', '#NUM!']]); page('TIMEVALUE', none, [['=TIMEVALUE("x")', '#VALUE!'], ['=TIMEVALUE("14:24")', '0.6']])
page('NOW', none, [['=NOW()-TODAY()<1', 'TRUE'], ['=INT(NOW())=TODAY()', 'TRUE']]); page('TODAY', none, [['=TODAY()+5', '12/6/2011'], ['=MONTH(TODAY())', '12']])
page('EDATE', none, [['=EDATE("2011-01-31",1)', '2/28/2011'], ['=EDATE("x",1)', '#VALUE!'], ['=EDATE("2011-01-15",1.9)', '2/15/2011']]); page('WEEKDAY', none, [['=WEEKDAY("2008-02-14")', '5'], ['=WEEKDAY("2008-02-14",2)', '4'], ['=WEEKDAY("2008-02-14",3)', '3'], ['=WEEKDAY("2008-02-14",4)', '#NUM!'], ['=WEEKDAY(39492)', '5']])
page('YEARFRAC', none, [['=YEARFRAC("2012-01-01","2012-07-30")', '0.58055556'], ['=YEARFRAC("2012-01-01","2012-07-30",5)', '#NUM!']]); page('DAYS', none, [['=DAYS(40617,40600)', '17'], ['=DAYS("x",1)', '#VALUE!']]); page('NETWORKDAYS', none, [['=NETWORKDAYS("x","2011-01-01")', '#VALUE!']])

page('IRR', [['-1000'], ['500'], ['600'], ['x'], ['300']], [['=IRR(A1:A5)', '0.2047'], ['=IRR({100,200})', '#NUM!'], ['=IRR({-100,230,-132})', '0.1'], ['=IRR({-100,230,-132},0.3)', '0.2'], ['=IRR({-100,#N/A,120})', '#N/A']])
page('NPV', none, [['=NPV(0.1,{110,121})', '200'], ['=NPV(0.1,110,#N/A)', '#N/A']]); page('PMT', none, [['=PMT(0,10,1000)', '-100'], ['=PMT("x",10,1000)', '#VALUE!'], ['=PMT(0.1,0,1000)', '#NUM!'], ['=PMT(0.01,12,1000,#N/A)', '#N/A']]); page('PV', none, [['=PV(0,10,-100)', '1000']]); page('FV', none, [['=FV(0,10,-100)', '1000']])
page('XNPV', none, [['=XNPV(0.09,{100,200},{40000})', '#NUM!'], ['=XNPV(0.09,{-10000,2750},{39448,39508})', '-7288.68']]); page('XIRR', none, [['=XIRR({100,200},{39448,39508})', '#NUM!']])

// ranges written longer than they are filled: the empty cells at the end are cells
const short = [['5'], ['abc'], ['7']], OWN_WORDS = 'the page of the function; that A1:A10 is ten cells is how Excel reads any range'
rows('COUNTBLANK', OWN_WORDS, short, [['=COUNTBLANK(B1:B5)', '5'], ['=COUNTIF(B1:B5,"")', '5'], ['=SUM(B1:B5)', '0']])
{
  const t = (f: string): unknown => sheet([['5', '', f], ['abc'], ['7']]).get(cellKey(0, 2)) ?? null
  const list: Array<[string, string]> = [['=COUNTBLANK(A1:A10)', '7'], ['=COUNTIF(A1:A10,"")', '7'], ['=COUNTIF(A1:A10,"<>abc")', '9'], ['=COUNTIF(A1:A10,"=")', '7'], ['=SUMPRODUCT(--(A1:A10=""))', '7'], ['=SUMPRODUCT(--(A1:A10<>"x"))', '10'], ['=SUMPRODUCT(--(A:A=""))', '1048573'], ['=SUMPRODUCT((A:A=5)*1)', '1'],
    ['=AVERAGE(IF(A3:A8="",0,A3:A8))', '1.166667'], ['=MIN(A3:A8*1)', '0'], ['=AND(A1:A6<>"")', 'FALSE'], ['=OR(A1:A6="")', 'TRUE'], ['=XOR(A3:A5="")', 'FALSE'], ['=TEXTJOIN(",",FALSE,A3:A6)', '"7,,,"'], ['=INDEX(A:A,5000)', ''], ['=INDEX(A:A,3)', '7'], ['=COUNTIF(A:A,"")', '1048573'], ['=MAX((A:A=7)*ROW(A:A))', '3'], ['=ROWS(A1:A10)', '10'], ['=COUNT(A1:A10*1)', '9'], ['=SUM(A1:A10)', '12'], ['=COUNTA(A1:A10)', '3'],
    ['=ROWS(UNIQUE(A1:A10))', '4'], ['=COUNTA(UNIQUE(A1:A10))', '4'], ['=COLUMNS(TRANSPOSE(A1:A10))', '10'], ['=ROWS(SORT(A1:A10))', '10'], ['=REDUCE(0,-A5:A9,LAMBDA(a,v,a+1))', '5'], ['=SUM(--(A:B&A1:B1="55"))', '1']]
  for (const [f, want] of list) verdict('COUNTIF', f, t(f), want.replace(/^"(.*)"$/, '$1'), OWN_WORDS)
}
// a date is a number, and `*` is any TEXT
page('COUNTIF', [['3/1/2011', '1'], ['x', '2'], ['3/2/2011', '3'], ['9:05:00 AM', '4']], [['=COUNTIF(A1:A4,"*")', '1'], ['=COUNTIF(A1:A4,"<>*")', '3'], ['=SUMIF(A1:A4,"*",B1:B4)', '2'], ['=MATCH("*",A1:A4,0)', '2'], ['=VLOOKUP("*",A1:B4,2,FALSE)', '2'], ['=XLOOKUP("*",A1:A4,B1:B4,"n",2)', '2'], ['=COUNTIF(A1:A4,"2011*")', '0']])
page('COUNTIFS', [['x', '1'], ['y', '2'], ['x', '1']], [['=COUNTIFS(A1:A3,{"x","y"},B1:B3,{1;2})', '2,0;0,1'], ['=SUM(COUNTIFS(A1:A3,{"x","y"},B1:B3,{1;2}))', '3']])
page('DATE', none, [['=DATE(1900,1,1)*1', '1'], ['=DATE(1900,3,1)*1', '61'], ['=DATE(9999,12,31)+0', '9999-12-31'], ['=DATE(9999,12,32)', '#NUM!'], ['=EDATE("1900-01-31",-5)', '#NUM!'], ['=EOMONTH("9999-12-01",1)', '#NUM!'], ['=DATE(2026,1,1)-50000', '-3977']])
page('NPV', none, [['=NPV(-1,1)', '#DIV/0!']]); page('SUM', none, [['=SUM(1E308,1E308)', '#NUM!'], ['=1E400', '#NUM!']]); page('TEXT', none, [['=TEXT(TRUE,"0")&"!"', 'TRUE!']])

// ---------------------------------------------------------------- in a dataset's column

// A calculated column is worked out a row at a time, as [@Price] is in an Excel table.
const { evaluate } = await import('../dash/src/formula.ts')
const COLS: Record<string, unknown[]> = { v: [10, 30, 20, 30], k: ['a', 'b', 'a', 'A'], e: [true, null, false, true], n: ['x', 'x', 'x', null] }
function column(f: string, want: unknown[]): void {
  checks++
  const cols = new Map(Object.entries(COLS)), got = evaluate(f, { cols: cols as never, n: 4 }).map((x) => (isErr(x) ? x.code : typeof x === 'number' ? Number(x.toFixed(6)) : x))
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log(`  FAIL  a column of ${f} gave ${JSON.stringify(got)}, Excel's table gives ${JSON.stringify(want)}`) }
}
column('RANK(v,v)', [4, 1, 3, 1]); column('RANK.AVG(v,v)', [4, 1.5, 3, 1.5]); column('PERCENTRANK(v,v)', [0, 0.666, 0.333, 0.666]); column('COUNTIF(k,k)', [3, 1, 3, 3]); column('SUMIF(k,k,v)', [60, 30, 60, 60]); column('COUNTIF(v,">"&v)', [3, 0, 2, 0]); column('SUMIF(v,"<="&v)', [10, 90, 30, 90]); column('COUNTIF(k,k&"*")', [3, 1, 3, 3])
column('AND(e,v>5)', [true, true, false, true]); column('AND(e)', [true, '#VALUE!', false, true]); column('OR(e,v>25)', [true, true, false, true]); column('XLOOKUP(k,k,v)', [10, 30, 10, 10]); column('XLOOKUP(v,v,k,,0,-1)', ['a', 'A', 'a', 'A']); column('MATCH(v,v,0)', [1, 2, 3, 2]); column('IF(v>15,v,0)', [0, 30, 20, 30]); column('v/SUM(v)', [0.111111, 0.333333, 0.222222, 0.333333]); column('IFERROR(IFERROR(1/(v-10),v),0)', [10, 0.05, 0.1, 0.05]); column('ROUND(v/3,1)', [3.3, 10, 6.7, 10]); column('LARGE(v,v/10)', [30, 20, 30, 20])
{
  // …at a size where asking every row about every other would never end
  const N = 100_000, V = Array.from({ length: N }, (_, i) => (i * 7919) % 100_003), K = V.map((x) => `k${x % 1000}`), D = V.map((x) => new Date(1.6e12 + (x % 900) * 864e5).toISOString().slice(0, 10))
  for (const f of ['COUNTIF(V,"<>"&V)', 'SUMIF(V,"<>"&V,V)', 'AVERAGEIF(V,">"&V)', 'COUNTIFS(K,K,V,"<="&V)', 'MAXIFS(V,K,K,V,"<"&V)', 'RANK(V,V)', 'PERCENTRANK(V,V)', 'COUNTIF(V,">"&V)', 'COUNTIF(K,K)', 'SUMIFS(V,K,K,D,"<="&D)', 'VLOOKUP(V,V,1)', 'XLOOKUP(V+0.5,V,K,,-1)', 'COUNTIF(K,K&"*")']) {
    checks++
    const run = (n: number): number => { const t0 = performance.now(), cut = (v: unknown[]): never => (n < N ? v.slice(0, n) : v) as never; evaluate(f, { cols: new Map([['V', cut(V)], ['K', cut(K)], ['D', cut(D)]]), n }); return performance.now() - t0 }
    // (a few thousand first: where those are slow, a hundred thousand would never end)
    const few = run(8000)
    if (few > 1500) { failures++; console.log(`  FAIL  a column of ${f} over 8,000 rows takes ${Math.round(few)} ms`); break }
    const ms = run(N)
    if (ms > 6000) { failures++; console.log(`  FAIL  a column of ${f} over 100,000 rows takes ${Math.round(ms)} ms`) }
  }
  checks++
  if (!failures) { // (forty deep would not end where each level is worked out twice)
  const deep = `${'IFERROR('.repeat(40)}V${',0)'.repeat(40)}`, t0 = performance.now(); evaluate(deep, { cols: new Map([['V', V as never]]), n: N }); const nest = recalcCells(canvasCellSource({ cells: { A1: { f: `=${'('.repeat(20_000)}1${')'.repeat(20_000)}` }, A2: { v: 1 } } } as never)).values
  if (performance.now() - t0 > 6000 || nest.size !== 1) { failures++; console.log('  FAIL  a formula nested forty deep, or twenty thousand') }
  }
}

{
  // a long list of criteria is looked up; the answers are those of asking one at a time
  const n = 60, pick = (i: number, l: unknown[]): unknown => l[(i * 7919 + i * i * 31) % l.length]
  const V = Array.from({ length: n }, (_, i) => pick(i, [3.3000000000000003, 3.3, 6.6, 1.1 * 3, 9.9, 0, null, 'x', '', true, '2026-03-04', 1e16, 1.5])), K = Array.from({ length: n }, (_, i) => pick(i + 5, ['a', 'B', 'b', null])), A = Array.from({ length: n }, (_, i) => pick(i + 9, [1, 2.5, 1e16, -3, null, 'w']))
  const cols = (at?: number): never => new Map(Object.entries({ V, K, A, x: at === undefined ? V : [V[at]], y: at === undefined ? K : [K[at]] })) as never
  for (const op of ['">"', '"<"', '">="', '"<="', '"<>"', '"="', '""']) for (const f of ['COUNTIF(V,@)', 'SUMIF(V,@,A)', 'AVERAGEIF(V,@,A)', 'COUNTIFS(K,y,V,@)', 'SUMIFS(A,K,y,V,@)', 'MAXIFS(A,V,@)', 'MINIFS(A,K,"<>"&y,V,@)', 'COUNTIFS(K,"b",V,@)']) {
    checks++
    const src = f.replace('@', `${op}&x`), all = evaluate(src, { cols: cols(), n }), bad = all.findIndex((v, i) => { const w = evaluate(src, { cols: cols(i), n: 1 })[0]; return isErr(v) || isErr(w) ? !(isErr(v) && isErr(w) && v.code === w.code) : typeof v === 'number' && typeof w === 'number' ? Math.abs(v - w) > 1e-9 * Math.max(1, Math.abs(w)) : v !== w })
    if (bad >= 0) { failures++; console.log(`  FAIL  ${src} for a list gives ${show(all[bad])} in row ${bad + 1}, and not what it gives alone`) }
  }
  checks++
  if (failures) console.log('  (the long list was not tried)')
  else {
  const W = Array.from({ length: 20_000 }, (_, i) => i), over = evaluate('COUNTIFS(W,"<"&W,Z,">"&Z)', { cols: new Map([['W', W as never], ['Z', W as never]]), n: 20_000 })
  if (over.some((x) => !isErr(x))) { failures++; console.log('  FAIL  a list too long to compare is an error in some rows and a number in others') }
  }
}

// ---------------------------------------------------------------- every function has a row

// dash's own names: Google's COUNTUNIQUE and SPARKLINE, and AVG for AVERAGE
const OWN = new Set(['AVG', 'COUNTUNIQUE', 'SPARKLINE'])
for (const f of ['FORECAST.LINEAR']) seen.add(f)
checks++
const bare = FUNCTIONS.filter((f) => !seen.has(f) && !OWN.has(f))
if (bare.length) { failures++; console.log(`  FAIL  functions with no row from Microsoft: ${bare.join(' ')}`) }
for (const f of Object.keys(DIFFERENT)) if (!agree.some((a) => a.includes(f))) { failures++; console.log(`  FAIL  ${f} is listed as different and was never asked`) }

console.log(`\nAnswers that differ from Excel, on purpose (${agree.length}):`)
for (const a of agree) console.log(`  ${a}`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
