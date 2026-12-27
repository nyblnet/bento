#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash FORMULAS AS A LANGUAGE — LET, LAMBDA, the helpers that take one,
// the TEXT… splitters, the array-shaping functions, and the empty argument.
//
//   node scripts/test-dash-lambda.ts
//
// EVERY EXPECTED VALUE IS EXCEL 365's for the same sheet. The fixture is chosen
// so the nearly-right answers differ from the right ones:
//
//   SCOPE              a LET name shadows an outer one only inside its own
//                      brackets, and a LAMBDA sees the names where it was
//                      WRITTEN, not where it is called — the classic
//                      dynamic-scoping bug answers 101 where Excel says 2.
//   A LAMBDA IS NOT A  a lambda that reaches a cell uncalled is #CALC!, a
//   VALUE              wrong number of arguments is #VALUE!, and a helper
//                      whose LAMBDA returns an array per element is #CALC!
//                      rather than its first value.
//   PADDING IS #N/A    HSTACK, VSTACK, WRAPROWS, EXPAND and TEXTSPLIT pad with
//                      #N/A unless told otherwise — a blank there would read as
//                      data somebody left empty.
//   EMPTY IS #CALC!    TAKE(…, 0), DROP of everything and a TOCOL that skipped
//                      every cell are #CALC!, not a blank cell.
//   A RANGE IS THE     TAKE(A1:A10, -1) is A10 — blank — even though the sheet
//   SIZE WRITTEN       only holds A1:A3. cellformula.ts clips ranges to what a
//                      sheet holds; these functions put the written size back.
//   THE EMPTY ARGUMENT SEQUENCE(3,,5) is 5, 6, 7: an empty argument is the
//                      default, not zero — and IF(TRUE,) is 0, not TRUE.
//   THE FILE           a .xlsx must say `_xlfn.LET(_xlpm.x, …)` or Excel opens
//                      the cell as #NAME?; an import must take the prefix off
//                      or the formula never goes live here.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const { cellKey, recalcWorkbook, workbookSources, cellFormulaProblem } = await import('../dash/src/cellformula.ts')
const { isErr, evaluate, dependencies, FUNCTIONS } = await import('../dash/src/formula.ts')
const { FN_SIGNATURE } = await import('../dash/src/fnsig.ts')
type Cell = import('../dash/src/formula.ts').Cell
type Vec = import('../dash/src/formula.ts').Vec

// The xlsx half is loaded only if this build has it, so the rig reports RED on
// a build without the module rather than refusing to start.
const xlfn = await import('../dash/src/xlfn.ts').catch(() => null)

// --- fixtures ----------------------------------------------------------------

const A1 = (a: string): { row: number; col: number } => {
  const m = /^([A-Z]+)(\d+)$/.exec(a)!
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { row: Number(m[2]) - 1, col: col - 1 }
}

/**
 * The sheet every formula below runs on:
 *
 *      A    B    C    D
 *   1  1    a    10   -
 *   2  2    b    20   +
 *   3  3    c    30
 *   4  (blank, and so on down)
 *   5            #DIV/0! in C5 (=1/0)
 */
const SHEET: Record<string, unknown> = {
  A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 },
  B1: { v: 'a' }, B2: { v: 'b' }, B3: { v: 'c' },
  C1: { v: 10 }, C2: { v: 20 }, C3: { v: 30 }, C5: { f: '=1/0' },
  D1: { v: '-' }, D2: { v: '+' },
  E1: { v: 'Little Red Riding Hood\'s red hood' },
}

/** Evaluate formulas on the fixture sheet, each anchored far enough apart that no two spills meet. */
function run(fs: string[]): Array<{ get: (r: number, c: number) => Cell; rect: (rows: number, cols: number) => Cell[][] }> {
  const cells: Record<string, unknown> = { ...SHEET }
  fs.forEach((f, i) => { cells[`Z${i * 40 + 1}`] = { f } })
  const r = recalcWorkbook(workbookSources({ sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] } as never)).get('s')!
  const z = A1('Z1').col
  return fs.map((_, i) => {
    const get = (rr: number, cc: number): Cell => r.values.get(cellKey(i * 40 + rr, z + cc)) ?? null
    return { get, rect: (rows, cols) => Array.from({ length: rows }, (_, rr) => Array.from({ length: cols }, (_, cc) => get(rr, cc))) }
  })
}

const show = (v: Cell): string => (isErr(v) ? String(v) : JSON.stringify(v))
const showRect = (m: Cell[][]): string => m.map((row) => row.map(show).join(' ')).join(' / ')
const NA = '#N/A'

/**
 * Each row: a formula, and Excel's spilled answer as a rectangle (one row of
 * one cell for a scalar). An error is written as its code. The rectangle is
 * read one row and one column PAST what is expected, so a spill that runs on
 * too far fails here too.
 */
type Want = Array<Array<string | number | boolean | null>>
function table(title: string, rows: Array<[string, Want, string?]>): void {
  console.log(`\n${title}`)
  const got = run(rows.map(([f]) => f))
  rows.forEach(([f, want, why], i) => {
    const h = want.length
    const w = Math.max(...want.map((r) => r.length))
    const m = got[i].rect(h + 1, w + 1)
    const match = want.every((row, r) => row.every((x, c) => {
      const v = m[r][c]
      return typeof x === 'string' && /^#/.test(x) ? isErr(v) && String(v) === x : v === x
    }))
    const beyond = m[h].every((v) => v === null) && m.every((row) => row[w] === null)
    const label = showRect(want.map((row) => row.map((x) => x as Cell)))
      .replace(/"#([^"]+)"/g, '#$1')
    ok(match && beyond, `${f} → ${label}${why ? `   (${why})` : ''}${match && beyond ? '' : `   GOT ${showRect(m)}`}`)
  })
}

// --- 0. a workbook name spelled like a variable -------------------------------------

{
  console.log('\na defined name spelled like a LET or LAMBDA variable')
  const calcNamed = (f: string): unknown => {
    const d = { names: { rate: { v: 100 }, Total: { ref: 'S!$A$1' } }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 7 }, B1: { f } } }] }
    return recalcWorkbook(workbookSources(d as never)).get('s')!.values.get(cellKey(0, 1))
  }
  for (const [f, want] of [
    ['=LET(rate,2,rate*3)', 6], ['=LAMBDA(rate,rate*3)(2)', 6], ['=LET(Rate, rate*2, Rate+1)', 201],
    ['=LET(rate,2,rate)+rate', 102], ['=LET(x,LAMBDA(rate,rate+1),x(1)+rate)', 102],
    ['=LET(total,2,t,"rate, total",total&t)', '2rate, total'], ['=LET(a,1,rate,a+1,b,rate*2,b)', 4], ['=LET(x,rate,x+total)', 107],
  ] as const) { const got = calcNamed(f); ok(got === want, `${f} → ${JSON.stringify(want)}   (rate is 100 and Total is 7 outside)${got === want ? '' : `   GOT ${String(got)}`}`) }
}

// --- 1. LET ----------------------------------------------------------------------

table('LET — names for the parts of a calculation', [
  ['=LET(x,2,y,x*3,x+y)', [[8]], 'a later name may use an earlier one'],
  ['=LET(x,A2,x*10)', [[20]]],
  ['=LET(x,1,LET(x,2,x)+x)', [[3]], 'the inner x shadows the outer one only inside its own brackets'],
  ['=LET(total,SUM(C1:C3),n,COUNT(C1:C3),total/n)', [[20]]],
  ['=LET(r,A1:A3,r*2)', [[2], [4], [6]], 'a name may hold a range, and the result spills'],
  ['=LET(x,1,y)', [['#NAME?']], 'an unbound name is #NAME?, Excel\'s'],
  ['=LET(x,1/0,5)', [[5]], 'an error bound and never used is not the answer'],
])

// --- 2. LAMBDA -------------------------------------------------------------------

table('LAMBDA — a function written in the cell', [
  ['=LAMBDA(x,x+1)(2)', [[3]], 'called straight away'],
  ['=LAMBDA(x,y,x*y)(3,4)', [[12]]],
  ['=LAMBDA(x,x+1)', [['#CALC!']], 'a lambda that reaches a cell uncalled is #CALC!'],
  ['=LAMBDA(x,y,x+y)(1)', [['#VALUE!']], 'too few arguments is #VALUE!'],
  ['=LAMBDA(x,x)(1,2)', [['#VALUE!']], 'and so is too many'],
  ['=LET(f,LAMBDA(x,x*2),f(4))', [[8]], 'a LET name holding a lambda is called by name'],
  ['=LET(f,LAMBDA(x,x*2),f)', [['#CALC!']], 'and returning it uncalled is #CALC!'],
  ['=LET(x,1,f,LAMBDA(y,x+y),LET(x,100,f(1)))', [[2]],
    'a lambda sees the x where it was WRITTEN (1), not where it is called (100) — 101 is the dynamic-scope bug'],
  ['=LET(sq,LAMBDA(n,n*n),sq(A3)+sq(2))', [[13]]],
])

// --- 3. the helpers -------------------------------------------------------------

table('MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY', [
  ['=MAP(A1:A3,LAMBDA(v,v*10))', [[10], [20], [30]]],
  ['=MAP(A1:A3,B1:B3,LAMBDA(n,s,s&n))', [['a1'], ['b2'], ['c3']], 'two arrays, one value of each per call'],
  ['=REDUCE(0,A1:A3,LAMBDA(acc,v,acc+v))', [[6]]],
  ['=REDUCE(1,C1:C3,LAMBDA(acc,v,acc*v))', [[6000]]],
  ['=SCAN(0,A1:A3,LAMBDA(acc,v,acc+v))', [[1], [3], [6]], 'a running total'],
  ['=SCAN("",B1:B3,LAMBDA(acc,v,acc&v))', [['a'], ['ab'], ['abc']]],
  ['=BYROW(A1:C3,LAMBDA(r,COUNT(r)))', [[2], [2], [2]], 'one answer per row, a column of them'],
  ['=BYCOL(A1:C3,LAMBDA(c,COUNTA(c)))', [[3, 3, 3]], 'one answer per column, a row of them'],
  ['=BYROW(C1:C3,SUM)', [[10], [20], [30]], 'a built-in\'s name stands for LAMBDA(x, SUM(x)) — Excel\'s eta form'],
  ['=MAKEARRAY(2,3,LAMBDA(r,c,r*c))', [[1, 2, 3], [2, 4, 6]]],
  ['=MAKEARRAY(0,2,LAMBDA(r,c,1))', [['#VALUE!']], 'rows below 1 is #VALUE!, Excel\'s'],
  ['=BYROW(A1:C2,LAMBDA(r,r))', [['#CALC!'], ['#CALC!']], 'a LAMBDA that returns a whole row per call is #CALC! — no arrays of arrays'],
  ['=MAP(A1:A2,LAMBDA(a,b,a))', [['#VALUE!']], 'a LAMBDA taking the wrong number of values is #VALUE!'],
  ['=MAP(A1:A2,5)', [['#VALUE!']], 'a value where the LAMBDA belongs is #VALUE!'],
])

// --- 4. TEXTBEFORE, TEXTAFTER, TEXTSPLIT -----------------------------------------

table('TEXTBEFORE and TEXTAFTER', [
  ['=TEXTBEFORE(E1,"Red")', [['Little ']]],
  ['=TEXTBEFORE(E1,"red",1,1)', [['Little ']], 'match_mode 1 ignores case'],
  ['=TEXTBEFORE(E1,"red",2,1)', [['Little Red Riding Hood\'s ']], 'the second, ignoring case'],
  ['=TEXTBEFORE(E1,"red",2)', [[NA]], 'matching case there is only one "red", so the second is #N/A'],
  ['=TEXTBEFORE("a-b-c","-",-1)', [['a-b']], 'a negative instance counts from the end'],
  ['=TEXTAFTER("a-b-c","-",-1)', [['c']]],
  ['=TEXTAFTER("a-b-c","-",2)', [['c']]],
  ['=TEXTBEFORE("a-b","-",2,,1)', [['a-b']], 'match_end: the end of the text is one more delimiter'],
  ['=TEXTAFTER("a-b","-",2,,1)', [['']]],
  ['=TEXTBEFORE("abc","x",,,,"none")', [['none']], 'if_not_found, with the empty arguments before it left at their defaults'],
  ['=TEXTBEFORE("abc","x")', [[NA]]],
  ['=TEXTBEFORE("abc","b",0)', [['#VALUE!']], 'instance 0 is #VALUE!'],
  ['=TEXTBEFORE("abc","b",5)', [['#VALUE!']], 'an instance past the length of the text is #VALUE!'],
  ['=TEXTAFTER("abc","")', [['abc']], 'an empty delimiter matches at once'],
  ['=TEXTBEFORE("abc","",-1)', [['abc']], '…from the end, at the end'],
  ['=TEXTBEFORE("a+b-c",D1:D2)', [['a']], 'a range of delimiters: whichever comes first'],
  ['=TEXTAFTER("a+b-c",D1:D2,-1)', [['c']]],
  ['=TEXTBEFORE(B1:B3&"-x","-")', [['a'], ['b'], ['c']], 'over an array of texts, one answer each'],
])

table('TEXTSPLIT', [
  ['=TEXTSPLIT("a,b;c,d",",",";")', [['a', 'b'], ['c', 'd']]],
  ['=TEXTSPLIT("a,b;c",",",";")', [['a', 'b'], ['c', NA]], 'a short row is padded with #N/A'],
  ['=TEXTSPLIT("a,b;c",",",";",,,"-")', [['a', 'b'], ['c', '-']], 'or with pad_with'],
  ['=TEXTSPLIT("a,,b",",")', [['a', '', 'b']], 'two delimiters together are an empty piece'],
  ['=TEXTSPLIT("a,,b",",",,TRUE)', [['a', 'b']], 'unless ignore_empty'],
  ['=TEXTSPLIT("aXbxc","x",,,1)', [['a', 'b', 'c']], 'match_mode 1 ignores case'],
  ['=TEXTSPLIT("aXbxc","x")', [['aXb', 'c']]],
  ['=TEXTSPLIT("a;b",,";")', [['a'], ['b']], 'rows only, the column delimiter left empty'],
  ['=TEXTSPLIT("1,2",",")', [['1', '2']], 'the pieces are TEXT'],
  ['=TEXTSPLIT("a-b+c",D1:D2)', [['a', 'b', 'c']], 'any of a range of delimiters'],
])

// --- 5. shaping arrays ------------------------------------------------------------

table('HSTACK, VSTACK, TAKE, DROP, CHOOSECOLS, CHOOSEROWS', [
  ['=HSTACK(A1:A3,B1:B2)', [[1, 'a'], [2, 'b'], [3, NA]], 'the shorter one is padded with #N/A'],
  ['=HSTACK(A1:A2,"x")', [[1, 'x'], [2, NA]], 'a single value is a 1×1 array'],
  ['=VSTACK(A1:B1,A2)', [[1, 'a'], [2, NA]], 'the narrower one is padded with #N/A'],
  ['=VSTACK(A1:A2,B1:B2)', [[1], [2], ['a'], ['b']]],
  ['=TAKE(A1:B3,2)', [[1, 'a'], [2, 'b']]],
  ['=TAKE(A1:B3,-1)', [[3, 'c']], 'a negative count takes from the end'],
  ['=TAKE(A1:B3,,-1)', [['a'], ['b'], ['c']], 'rows left empty: every row, the last column'],
  ['=TAKE(A1:B3,10)', [[1, 'a'], [2, 'b'], [3, 'c']], 'more than there are is all of them'],
  ['=TAKE(A1:B3,0)', [['#CALC!']], 'none is #CALC!, an empty array'],
  // A blank stays blank here: `=A9` on its own reads blank in dash where Excel
  // prints 0, and these functions keep that engine-wide rule rather than a second one.
  ['=TAKE(A1:A10,-1)', [[null]], 'the last row AS WRITTEN — A10, which is blank'],
  ['=ROWS(DROP(A1:A10,2))', [[8]], 'and the size is the size written'],
  ['=DROP(A1:B3,1)', [[2, 'b'], [3, 'c']]],
  ['=DROP(A1:B3,-2)', [[1, 'a']]],
  ['=DROP(A1:B3,1,-1)', [[2], [3]]],
  ['=DROP(A1:B3,3)', [['#CALC!']], 'dropping everything is #CALC!'],
  ['=CHOOSECOLS(A1:C3,3,1)', [[10, 1], [20, 2], [30, 3]]],
  ['=CHOOSECOLS(A1:C3,-1)', [[10], [20], [30]], 'a negative number counts from the right'],
  ['=CHOOSECOLS(A1:C3,4)', [['#VALUE!']], 'past the edge is #VALUE!'],
  ['=CHOOSECOLS(A1:C3,0)', [['#VALUE!']], 'and so is 0'],
  ['=CHOOSEROWS(A1:B3,3,1)', [[3, 'c'], [1, 'a']]],
  ['=CHOOSEROWS(A1:B3,-1,-1)', [[3, 'c'], [3, 'c']], 'the same row twice is allowed'],
])

table('WRAPROWS, WRAPCOLS, TOCOL, TOROW, EXPAND', [
  ['=WRAPROWS(SEQUENCE(5),2)', [[1, 2], [3, 4], [5, NA]], 'the last row padded with #N/A'],
  ['=WRAPROWS(SEQUENCE(5),2,0)', [[1, 2], [3, 4], [5, 0]]],
  ['=WRAPCOLS(SEQUENCE(5),2)', [[1, 3, 5], [2, 4, NA]]],
  ['=WRAPROWS(A1:B3,2)', [['#VALUE!']], 'only a single row or column folds'],
  ['=WRAPROWS(SEQUENCE(5),0)', [['#NUM!']], 'a wrap count below 1 is #NUM!'],
  ['=TOROW(A1:B2)', [[1, 'a', 2, 'b']], 'row by row'],
  ['=TOCOL(A1:B2,,TRUE)', [[1], [2], ['a'], ['b']], 'or column by column'],
  ['=TOCOL(C1:C5)', [[10], [20], [30], [null], ['#DIV/0!']]],
  ['=TOCOL(C1:C5,1)', [[10], [20], [30], ['#DIV/0!']], 'ignore 1 skips blanks'],
  ['=TOCOL(C1:C5,2)', [[10], [20], [30], [null]], 'ignore 2 skips errors'],
  ['=TOCOL(C1:C5,3)', [[10], [20], [30]], 'ignore 3 skips both'],
  ['=TOCOL(A5:B9,1)', [['#CALC!']], 'nothing left is #CALC!'],
  ['=TOCOL(A1:A2,4)', [['#VALUE!']], 'ignore is 0 to 3'],
  ['=EXPAND(A1:A2,3,2)', [[1, NA], [2, NA], [NA, NA]], 'padded with #N/A'],
  ['=EXPAND(A1,2,2,0)', [[1, 0], [0, 0]]],
  ['=EXPAND(A1:A3,2)', [['#VALUE!']], 'smaller than the array is #VALUE!'],
])

// --- 6. the empty argument --------------------------------------------------------

table('an EMPTY argument is the default, as in Excel', [
  ['=SEQUENCE(3,,5)', [[5], [6], [7]], 'columns left empty is 1, not 0 (which would be #CALC!)'],
  ['=SEQUENCE(2,2,,10)', [[1, 11], [21, 31]], 'start left empty is 1'],
  ['=SORT(A1:A3,,-1)', [[3], [2], [1]]],
  ['=UNIQUE(A1:A3,,TRUE)', [[1], [2], [3]], 'by_col left empty is FALSE'],
  ['=IF(TRUE,)', [[0]], 'an empty branch is 0'],
  ['=IF(FALSE,1,)', [[0]]],
  ['=IF(FALSE,1)', [[false]], 'an ABSENT one is still FALSE'],
  ['=IF(TRUE,A9)', [[null]], 'a branch reading a blank cell is that blank, not TRUE (dash shows a blank where Excel prints 0 — the engine-wide rule for =A9)'],
  ['=NOTAFUNCTION(1)', [['#NAME?']]],
])

// Excel reads an empty argument to its OLDER functions as 0 / "" / FALSE — not
// the default — so LEFT("abc",) is "" and MID("abc",,2) is #VALUE!. The
// functions people write one for read it so (`EMPTY_IS_ZERO`); in the others it
// is #VALUE!, refused at entry and kept as Excel's value on import.
table('an EMPTY argument to an older function is never quietly the default', [
  ['=LEFT("abc",)', [['']], 'Excel: "", no characters'],
  ['=RIGHT("abc",)', [['']], 'Excel: "", no characters'],
  ['=MID("abc",,2)', [['#VALUE!']], 'Excel: #VALUE! (start 0)'],
  ['=FIND("b","abc",)', [['#VALUE!']], 'Excel: #VALUE! (start 0)'],
  ['=SUBSTITUTE("aaa","a","b",)', [['#VALUE!']], 'Excel: #VALUE! (instance 0)'],
  ['=IFERROR(1/0,)', [[0]], 'Excel: 0'],
  ['=SUM(1,)', [['#VALUE!']]],
  ['=LET(x,SUM(1,),x)', [['#VALUE!']], 'inside a LET too'],
])

// --- 7. entry, the column language, the picker --------------------------------------

console.log('\ntyped into a cell, written in a column, listed in the picker')
{
  for (const f of ['=LAMBDA(x,x+1)(2)', '=SEQUENCE(3,,5)', '=LET(x,A1,x*2)', '=MAP(A1:A3,LAMBDA(v,v*2))', '=(LAMBDA(x,x))(1)']) {
    ok(cellFormulaProblem(f) === null, `${f} is accepted at entry (${JSON.stringify(cellFormulaProblem(f))})`)
  }
  ok(cellFormulaProblem('=LET(x,1,x') !== null, '=LET(x,1,x is still refused — a bracket never closed')
  for (const f of ['=LEFT("abc",)', '=INDEX(A1:C3,2,)', '=IFERROR(1/0,)', '=IFNA(NA(),)', '=PMT(0.01,12,100,,1)', '=VLOOKUP(1,A1:B2,2,)']) {
    ok(cellFormulaProblem(f) === null, `${f} is accepted at entry, and its empty argument is 0`)
  }
  for (const f of ['=SUM(1,)', '=MID("abc",,2)', '=LET(x,1,)']) {
    ok(cellFormulaProblem(f) !== null, `${f} is refused at entry`)
  }

  // the column language is the same engine: LET per row
  const cols = new Map<string, Vec>([['price', [2, 3, 4]], ['qty', [10, 10, 1]]])
  const out = evaluate('LET(t, price*qty, IF(t>20, t, 0))', { cols, n: 3 })
  ok(JSON.stringify(out) === '[0,30,0]', `a column expression with LET is per row: ${JSON.stringify(out)}`)
  const deps = dependencies('LET(t, price*qty, LAMBDA(x, x+t)(qty))').sort()
  ok(JSON.stringify(deps) === '["price","qty"]',
    `a LET or LAMBDA name is not a column the expression depends on: ${JSON.stringify(deps)}`)
  const own = dependencies('LET(price, price*2, price)')
  ok(JSON.stringify(own) === '["price"]',
    `a LET value is read BEFORE its name binds, so LET(price, price*2, price) depends on the column price: ${JSON.stringify(own)}`)
  // …and the recalc graph orders it: the column first, then the formula
  const shadow = evaluate('LET(price, price*2, price)', { cols: new Map<string, Vec>([['price', [5, 7]]]), n: 2 })
  ok(JSON.stringify(shadow) === '[10,14]', `and it computes price*2 from the column: ${JSON.stringify(shadow)}`)
  const { recalc } = await import('../dash/src/formula.ts')
  const r = recalc({
    id: 'sh', name: 'S', kind: 'table', rids: [[1, 2]], steps: [],
    columns: [
      { id: 'out', name: 'out', type: 'number', formula: 'LET(price, price*2, price)' },
      { id: 'price', name: 'price', type: 'number', formula: 'qty*10' },
      { id: 'qty', name: 'qty', type: 'number' },
    ],
    data: { qty: { enc: 'raw', v: [1, 2] } },
  } as never)
  ok(r.order.indexOf('price') >= 0 && r.order.indexOf('price') < r.order.indexOf('out') &&
    JSON.stringify(r.values.get('out')) === '[20,40]',
    `recalc computes the column price before LET(price, price*2, price) reads it: order ${JSON.stringify(r.order)}, out ${JSON.stringify(r.values.get('out')?.map(String))}`)

  const added = ['LET', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY', 'TEXTSPLIT', 'TEXTBEFORE',
    'TEXTAFTER', 'HSTACK', 'VSTACK', 'TAKE', 'DROP', 'CHOOSECOLS', 'CHOOSEROWS', 'WRAPROWS', 'WRAPCOLS', 'TOCOL',
    'TOROW', 'EXPAND']
  const missing = added.filter((f) => !FUNCTIONS.includes(f) || !FN_SIGNATURE[f])
  ok(!missing.length, `all ${added.length} are known to the engine and have a signature in the picker (missing: ${missing.join(', ') || 'none'})`)
}

// --- 8. the .xlsx spelling ------------------------------------------------------------

console.log('\nthe .xlsx file says _xlfn. and _xlpm.')
if (!xlfn) {
  ok(false, 'dash/src/xlfn.ts exists — this build writes LET and XLOOKUP into a .xlsx bare, which Excel opens as #NAME?')
} else {
  const { toXlsxFormula, fromXlsxFormula, XLFN_FUNCTIONS } = xlfn
  const known = new Set(FUNCTIONS)
  const cases: Array<[string, string]> = [
    ['LET(x,2,y,x*3,x+y)', '_xlfn.LET(_xlpm.x,2,_xlpm.y,_xlpm.x*3,_xlpm.x+_xlpm.y)'],
    ['LAMBDA(a,b,a+b)(1,2)', '_xlfn.LAMBDA(_xlpm.a,_xlpm.b,_xlpm.a+_xlpm.b)(1,2)'],
    ['LET(f,LAMBDA(x,x*2),f(4))', '_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2),_xlpm.f(4))'],
    ['MAP(A1:A3,LAMBDA(v,v+1))', '_xlfn.MAP(A1:A3,_xlfn.LAMBDA(_xlpm.v,_xlpm.v+1))'],
    ['FILTER(A1:A9,A1:A9>2)+SUM(1)', '_xlfn._xlws.FILTER(A1:A9,A1:A9>2)+SUM(1)'],
    ['SORT(A1:A3)', '_xlfn._xlws.SORT(A1:A3)'],
    ['XLOOKUP("XLOOKUP(x",A1:A3,B1:B3)', '_xlfn.XLOOKUP("XLOOKUP(x",A1:A3,B1:B3)'],
    ['STDEV.S(A1:A3)+TEXTSPLIT("a,b",",")', '_xlfn.STDEV.S(A1:A3)+_xlfn.TEXTSPLIT("a,b",",")'],
    ['LET(v,"a,b",w,1,v&w)', '_xlfn.LET(_xlpm.v,"a,b",_xlpm.w,1,_xlpm.v&_xlpm.w)'],
    ['SORTBY(A1:A3,B1:B3,-1)', '_xlfn.SORTBY(A1:A3,B1:B3,-1)'],
    ['CEILING.MATH(A1,5)', '_xlfn.CEILING.MATH(A1,5)'],
    ['FLOOR.MATH(-A1,5,1)', '_xlfn.FLOOR.MATH(-A1,5,1)'],
    ['SHEET()+SHEET("SHEET(1)")', '_xlfn.SHEET()+_xlfn.SHEET("SHEET(1)")'],
    ['IF(ISFORMULA(A1),1,2)', 'IF(_xlfn.ISFORMULA(A1),1,2)'],
    ["'LET x'!A1+VLOOKUP(1,A1:B2,2)", "'LET x'!A1+VLOOKUP(1,A1:B2,2)"],
  ]
  for (const [dash, file] of cases) {
    const out = toXlsxFormula(dash)
    ok(out === file, `export writes ${dash} as ${file}${out === file ? '' : `   GOT ${out}`}`)
    const back = fromXlsxFormula(file, known)
    ok(back === dash, `…and import reads it back as ${dash}${back === dash ? '' : `   GOT ${back}`}`)
  }
  ok(toXlsxFormula('_xlfn.XLOOKUP(1,A1:A2,B1:B2)') === '_xlfn.XLOOKUP(1,A1:A2,B1:B2)', 'a prefix already there is not doubled')
  ok(fromXlsxFormula('_xlfn.GROUPBY(A1:A3,B1:B3,SUM)', known) === '_xlfn.GROUPBY(A1:A3,B1:B3,SUM)',
    'a function dash cannot compute KEEPS its prefix, so a round trip does not turn it into #NAME? in Excel')
  const stray = XLFN_FUNCTIONS.filter((f) => !FUNCTIONS.includes(f))
  ok(!stray.length, `every prefixed name is a dash function (${stray.join(', ') || 'all are'})`)

  // THROUGH THE REAL IMPORTER AND EXPORTER
  const { importXlsx, exportXlsx } = await import('../dash/src/xlsx.ts')
  const { writeZip, readZip } = await import('../dash/src/zip.ts')
  const enc = new TextEncoder()
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const is = (ref: string, s: string) => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`
  const nc = (ref: string, v: number) => `<c r="${ref}"><v>${v}</v></c>`
  const fc = (ref: string, f: string, v: number) => `<c r="${ref}"><f>${f}</f><v>${v}</v></c>`
  const parts = [
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="${M}"><sheetData>` +
      `<row r="1">${is('A1', 'Key')}${is('B1', 'Value')}${is('C1', 'Calc')}</row>` +
      `<row r="2">${nc('A2', 1)}${nc('B2', 10)}${fc('C2', '_xlfn.LET(_xlpm.x,B2*2,_xlpm.x+1)', 21)}</row>` +
      `<row r="3">${nc('A3', 2)}${nc('B3', 20)}${fc('C3', '_xlfn.XLOOKUP(2,A2:A3,B2:B3)', 20)}</row>` +
      `<row r="4">${nc('A4', 3)}${nc('B4', 30)}${fc('C4', '_xlfn.GROUPBY(A2:A3,B2:B3,SUM)', 7)}</row>` +
      `<row r="5">${nc('A5', 4)}${nc('B5', 40)}${fc('C5', '_xlfn.XLOOKUP(2.5,A2:A3,B2:B3,,-1)', 20)}</row>` +
      `<row r="6">${nc('A6', 5)}${nc('B6', 50)}${fc('C6', 'VLOOKUP(2,A2:B3,2,)', 20)}</row>` +
      `<row r="7">${nc('A7', 6)}${nc('B7', 60)}${fc('C7', '_xlfn.TEXTBEFORE("a-b","-")&_xlfn.TAKE(B2:B3,-1)', 0)}</row>` +
      `<row r="8">${nc('A8', 7)}${nc('B8', 7.2)}${fc('C8', '_xlfn.CEILING.MATH(B8,5)', 10)}</row>` +
      `<row r="9">${nc('A9', 8)}${nc('B9', 7.2)}${fc('C9', '_xlfn.FLOOR.MATH(-B9,5)', -10)}</row>` +
      `<row r="10">${nc('A10', 9)}${nc('B10', 1)}${fc('C10', '_xlfn.SHEET()', 1)}</row>` +
      `<row r="11">${nc('A11', 10)}${nc('B11', 1)}<c r="C11" t="b"><f>_xlfn.ISFORMULA(C10)</f><v>1</v></c></row>` +
      `<row r="12">${nc('A12', 11)}${nc('B12', 1)}${fc('C12', 'SUM(_xlfn.TAKE(_xlfn.SORTBY(B2:B4,A2:A4,-1),1))', 30)}</row>` +
      '</sheetData></worksheet>'],
  ].map(([name, s]) => ({ name, data: enc.encode(s) }))
  const imported = await importXlsx(await writeZip(parts), { idPrefix: 'lx' })
  const sheet = imported.sheets[0] as { columns: Array<{ id: string }>; cells?: Record<string, Record<string, unknown>> }
  const calc = sheet.columns[2].id
  // overrides are keyed by row id, and the importer numbers rows from 1
  const at = (r: number) => sheet.cells?.[`${calc}:${r + 1}`] ?? {}
  ok(at(0).f === '=LET(x,B1*2,x+1)',
    `an Excel LET imports LIVE, without its prefixes: ${JSON.stringify(at(0))}`)
  ok(at(1).f === '=XLOOKUP(2,A1:A2,B1:B2)' && at(1).xlsxF === undefined,
    `XLOOKUP is live: ${JSON.stringify(at(1))}`)
  ok(at(3).f === '=XLOOKUP(2.5,A1:A2,B1:B2,,-1)' && at(3).xlsxF === undefined,
    `XLOOKUP(…,,-1), the next smaller match, is live and agrees with Excel: ${JSON.stringify(at(3))}`)
  ok(at(4).f === '=VLOOKUP(2,A1:B2,2,)',
    `VLOOKUP(…,2,) — an empty argument, read as FALSE — is live: ${JSON.stringify(at(4))}`)
  ok(at(5).f === '=TEXTBEFORE("a-b","-")&TAKE(B1:B2,-1)',
    `a function dash computes as Excel does still imports live, prefixes off: ${JSON.stringify(at(5))}`)
  const five = ['=CEILING.MATH(B7,5)', '=FLOOR.MATH(-B8,5)', '=SHEET()', '=ISFORMULA(C9)', '=SUM(TAKE(SORTBY(B1:B3,A1:A3,-1),1))']
  five.forEach((f, i) => ok(at(6 + i).f === f, `${f} imports live, its prefix off: ${JSON.stringify(at(6 + i))}`))
  const nl = imported.findings.find((x: { code: string }) => x.code === 'formula-not-live') as { message: string } | undefined
  ok(!!nl && /^1 formula /.test(nl.message), `and the import says the one dash lacks stayed as Excel's value: ${nl?.message}`)
  const { liveFormula } = await import('../dash/src/xlsx.ts')
  const lx = liveFormula('_xlfn.XLOOKUP(2,A2:A3,B2:B3)')
  ok(!lx.ok && 'inexact' in lx && lx.inexact === 'XLOOKUP',
    `and names XLOOKUP as one dash has but not exactly — not as a function dash lacks: ${JSON.stringify(lx)}`)
  const le = liveFormula('MID(A1,,2)')
  ok(!le.ok && 'inexact' in le && le.inexact === 'MID', `likewise MID given an empty argument: ${JSON.stringify(le)}`)
  ok(at(2).f === undefined && typeof at(2).xlsxF === 'string' && (at(2).xlsxF as string).includes('_xlfn.GROUPBY'),
    `a function dash lacks keeps Excel's number and its prefixed text: ${JSON.stringify(at(2))}`)

  const doc = { format: 'bento/dash', version: 1, docId: 'x', title: 'T', sheets: imported.sheets }
  const out = await exportXlsx(doc as never, { store: true })
  const files = await readZip(out.bytes)
  const xml = new TextDecoder().decode(files.get('xl/worksheets/sheet1.xml')!)
  ok(xml.includes('<f>_xlfn.LET(_xlpm.x,B2*2,_xlpm.x+1)</f>'), 'and exports back as _xlfn.LET(_xlpm.x,B2*2,_xlpm.x+1) — what Excel wrote')
  ok(xml.includes('<f>_xlfn.XLOOKUP(2,A2:A3,B2:B3)</f>'), 'and _xlfn.XLOOKUP(2,A2:A3,B2:B3)')
  for (const f of ['_xlfn.CEILING.MATH(B8,5)', '_xlfn.FLOOR.MATH(-B9,5)', '_xlfn.SHEET()', '_xlfn.ISFORMULA(C10)', '_xlfn.SORTBY(B2:B4,A2:A4,-1)']) ok(xml.includes(f), `and ${f} as Excel wrote it`)
  ok(xml.includes('<f>_xlfn.GROUPBY(A2:A3,B2:B3,SUM)</f>'), 'and the formula dash could not compute goes back with its prefix intact')
}

console.log(`\n${failures ? `${failures} FAILED` : `${checks}/${checks} checks passed`}`)
process.exit(failures ? 1 : 0)
