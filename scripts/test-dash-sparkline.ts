#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash SPARKLINE — Google Sheets' in-cell chart, as a cell formula.
//
//   node scripts/test-dash-sparkline.ts
//
// WHAT THIS PROVES, and the failure each block is written against:
//
//   OPTIONS          Sheets' two spellings — the array constant
//                    {"charttype","column";"color","red"} and a two-column
//                    range — are one shape and read alike; keys are case-
//                    blind; an unknown key is ignored; a wrong TYPE is #VALUE!.
//   ARRAY CONSTANTS  `{1,2;3,4}` is Excel's constant: rows by `;`, columns by
//                    `,`, constants only. Without it the first spelling above
//                    could not be written. A formula with no brace lexes
//                    exactly as before (`;` outside braces is still refused).
//   THE VALUE        a sparkline cell is BLANK to everything that reads it —
//                    `=A1+1` beside it is 1, not #VALUE! and not "[object]" —
//                    and the picture reaches the grid on `CellRecalc.sparks`.
//   THE MATHS        a line runs edge to edge, highest value at the top; a
//                    column rises from ZERO; winloss splits the box; a bar is
//                    a share of `max`; rtl mirrors; ymin/ymax clip.
//   COLOURS          document data, so untrusted. An allowlist of colour
//                    NOTATIONS; `url(…)`, `var(…)`, a quote, a declaration —
//                    each is dropped and the default paints. The drawing sets
//                    colours through the CSSOM only, never into markup.
//   XLSX             Excel has no SPARKLINE: the text goes out as written,
//                    with no cached value, and a finding says so.
//   1000 CELLS       recalculated and drawn inside a frame's budget.

const { evalCellArray, recalcWorkbook, workbookSources, cellFormulaProblem, cellKey } =
  await import('../dash/src/cellformula.ts')
const { evaluate, isErr, syntaxProblem, FUNCTIONS } = await import('../dash/src/formula.ts')
const { sparkColor, sparkOptions, sparkSpec, sparkGeometry, drawSparkline, sparkKey } =
  await import('../dash/src/sparkline.ts')
const { FN_SIGNATURE } = await import('../dash/src/fnsig.ts')
const { exportXlsx } = await import('../dash/src/xlsx.ts')
const { readZip } = await import('../dash/src/zip.ts')
type SparkSpec = import('../dash/src/sparkline.ts').SparkSpec
type DashDoc = import('../dash/src/model.ts').DashDoc

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const section = (s: string) => console.log(`\n${s}`)

// --- fixtures ----------------------------------------------------------------

/** A1 → {row, col}, 0-based. */
const A1 = (a: string): { row: number; col: number } => {
  const m = /^([A-Z]+)(\d+)$/.exec(a)!
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { row: Number(m[2]) - 1, col: col - 1 }
}
/** Evaluate one cell formula over a literal sheet. */
function cell(src: string, lit: Record<string, unknown> = {}) {
  const vals = new Map<string, unknown>()
  for (const [k, v] of Object.entries(lit)) { const p = A1(k); vals.set(`${p.row},${p.col}`, v) }
  return evalCellArray(src, (r) => (vals.get(`${r.row},${r.col}`) ?? null) as never)
}
const SERIES = { A1: 3, A2: 7, A3: 1, A4: 9, A5: 4 }
const isSpec = (v: unknown): v is SparkSpec => typeof v === 'object' && v !== null && 'type' in v && 'values' in v
/** A spec from formula text, or the error it evaluated to. */
function specOf(src: string, lit: Record<string, unknown> = SERIES): SparkSpec | string {
  const r = cell(src, lit)
  if (isErr(r.value)) return `${r.value.code}${r.value.why ? ` ${r.value.why}` : ''}`
  return r.spark ?? `no spark (value ${JSON.stringify(r.value)})`
}

// --- registration ------------------------------------------------------------

section('SPARKLINE is a function this build knows')
ok(FUNCTIONS.includes('SPARKLINE'), 'FUNCTIONS lists SPARKLINE')
ok(FN_SIGNATURE.SPARKLINE === 'SPARKLINE(data, [options])', 'and fnsig.ts gives its signature as Sheets writes it')
ok(cellFormulaProblem('=SPARKLINE(A1:A5)') === null, '=SPARKLINE(A1:A5) is accepted at entry')
ok(cellFormulaProblem('=SPARKLINE(A1:A5,{"charttype","column";"color","red"})') === null,
  'and so is the array-constant options form')

// --- array constants ---------------------------------------------------------

section('array constants: {1,2;3,4}')
{
  const r = cell('={1,2;3,4}')
  ok(r.rows === 2 && r.cols === 2 && JSON.stringify(r.cells) === '[1,2,3,4]',
    `={1,2;3,4} is 2 rows of 2, row-major (${r.rows}x${r.cols} ${JSON.stringify(r.cells)})`)
  const row = cell('={1,2,3}')
  ok(row.rows === 1 && row.cols === 3, `={1,2,3} is one row of three (${row.rows}x${row.cols})`)
  const col = cell('={1;2;3}')
  ok(col.rows === 3 && col.cols === 1, `={1;2;3} is one column of three (${col.rows}x${col.cols})`)
  ok(cell('=SUM({1,2,3})').value === 6, '=SUM({1,2,3}) is 6')
  const mixed = cell('={-1,"a";TRUE,#N/A}')
  ok(mixed.cells?.[0] === -1 && mixed.cells?.[1] === 'a' && mixed.cells?.[2] === true &&
    isErr(mixed.cells?.[3]) && (mixed.cells?.[3] as { code: string }).code === '#N/A',
  'constants of every kind: a signed number, text, TRUE, an error literal')
  ok(cell('={1,2}*10').cells?.join() === '10,20', '={1,2}*10 broadcasts like a range')
  // BROADCASTING (review finding). Before array constants parsed, the braces
  // were skipped, so `{2}` read as 2 — a stored `x*{2}` must keep its value —
  // and a rectangle pairs with a rectangle by Excel's rule, never a zip.
  ok(cell('=A1:A3*{2}', { A1: 1, A2: 2, A3: 3 }).cells?.join() === '2,4,6',
    `=A1:A3*{2} is {2;4;6}: a one-value constant is a scalar (${cell('=A1:A3*{2}', { A1: 1, A2: 2, A3: 3 }).cells?.join()})`)
  ok(cell('={2}').value === 2 && cell('={2}').rows === 1, '={2} is the number 2')
  const outer = cell('={1,2}+{1;2}')
  ok(outer.rows === 2 && outer.cols === 2 && outer.cells?.join() === '2,3,3,4',
    `={1,2}+{1;2} is the 2x2 {2,3;3,4}, as in Excel (${outer.rows}x${outer.cols} ${outer.cells?.join()})`)
  const rc = cell('=A1:A3+{10,20}', { A1: 1, A2: 2, A3: 3 })
  ok(rc.rows === 3 && rc.cols === 2 && rc.cells?.join() === '11,21,12,22,13,23',
    `=A1:A3+{10,20} is 3x2, as in Excel (${rc.rows}x${rc.cols} ${rc.cells?.join()})`)
  const short = cell('={1,2,3}+{10,20}')
  ok(short.cols === 3 && short.cells?.[1] === 22 && isErr(short.cells?.[2]) &&
    (short.cells?.[2] as { code: string }).code === '#N/A',
  `={1,2,3}+{10,20}: past the end of the shorter side is #N/A, as in Excel (${short.cells?.map(String).join()})`)
  const colCtx = (src: string) => evaluate(src, { cols: new Map([['x', [1, 2, 3]]]), n: 3 })
  ok(colCtx('x*{2}').join() === '2,4,6', `a COLUMN formula x*{2} is still x*2 (${colCtx('x*{2}').map(String).join()})`)
  const wide = colCtx('x+{10,20}')
  ok(wide.length === 3 && wide.every((v) => isErr(v) && (v as { code: string }).code === '#VALUE!'),
    `a column formula x+{10,20} is #VALUE! on every row, not a zip padded with 0 (${wide.map(String).join()})`)
  const iff = colCtx('IF(x>1,{1,2},0)')
  ok(iff[0] === 0 && isErr(iff[1]) && isErr(iff[2]),
    `IF(x>1,{1,2},0) in a column: 0 where the test is FALSE, #VALUE! where it picks the constant — never TRUE (${iff.map(String).join()})`)
  ok(syntaxProblem('{1,2;3}')?.code === 'unexpected', 'a ragged constant {1,2;3} is refused at entry (Excel refuses it)')
  ok(cellFormulaProblem('={A1,2}') !== null, 'a reference inside a constant is refused at entry (Excel: constants only)')
  ok(syntaxProblem('{1,2')?.code === 'incomplete', 'an unclosed {1,2 is incomplete')
  ok(syntaxProblem('{}') !== null, 'an empty {} is refused')
  ok(syntaxProblem('1;2')?.code === 'unexpected', 'a `;` OUTSIDE braces is still refused, as it always was')
  const loose = evaluate('SUM(1;2)', { cols: new Map(), n: 1 })[0]
  ok(loose === 1, `and still skipped at evaluation exactly as before — SUM(1;2) reads as SUM(1 2), which is 1 (${String(loose)})`)
}

// --- options -----------------------------------------------------------------

section('options: Sheets\' two spellings are one shape')
{
  const a = specOf('=SPARKLINE(A1:A5,{"charttype","column";"color","red"})')
  ok(isSpec(a) && a.type === 'column' && a.color === 'red', `array constant: column, red (${JSON.stringify(a)})`)
  const b = specOf('=SPARKLINE(A1:A5,C1:D2)', { ...SERIES, C1: 'charttype', D1: 'column', C2: 'color', D2: 'red' })
  ok(isSpec(b) && isSpec(a) && JSON.stringify(a) === JSON.stringify(b), 'a two-column RANGE of pairs reads the same')
  const c = specOf('=SPARKLINE(A1:A5,{"ChartType","WinLoss";"COLOR","Red"})')
  ok(isSpec(c) && c.type === 'winloss' && c.color === 'red', 'keys and type names are case-blind')
  const d = specOf('=SPARKLINE(A1:A5,{"charttype","bar";"wibble",3})')
  ok(isSpec(d) && d.type === 'bar', 'an unknown key is ignored (Sheets ignores it)')
  const e = specOf('=SPARKLINE(A1:A5)')
  ok(isSpec(e) && e.type === 'line' && e.linewidth === 1 && !e.rtl && e.color === undefined,
    'no options: a line, width 1, left to right, the theme\'s colour')
  ok(String(specOf('=SPARKLINE(A1:A5,{"charttype","pie"})')).startsWith('#VALUE!'), 'charttype "pie" is #VALUE!')
  ok(String(specOf('=SPARKLINE(A1:A5,{"charttype","column","color"})')).startsWith('#VALUE!'),
    'options three wide are #VALUE! — a name and a value is two columns')
  ok(String(specOf('=SPARKLINE(A1:A5,"column")')).startsWith('#VALUE!'), 'a bare string is not options: #VALUE!')
  ok(String(specOf('=SPARKLINE()')).startsWith('#VALUE!'), 'no data: #VALUE!')
  ok(String(specOf('=SPARKLINE(A1:A5,{"a",1},{"b",2})')).startsWith('#VALUE!'), 'three arguments: #VALUE!')
  const blankRow = sparkOptions(Object.assign(['charttype', 'column', null, null], { __cols: 2 }))
  ok(!('error' in blankRow) && blankRow.get('charttype') === 'column' && blankRow.size === 1,
    'a blank row in an options range is skipped')
  const f = specOf('=SPARKLINE(A1:A5,{"linewidth",3;"ymin",0;"ymax",20;"rtl",TRUE;"axis","true";"max",50})')
  ok(isSpec(f) && f.linewidth === 3 && f.ymin === 0 && f.ymax === 20 && f.rtl && f.axis && f.max === 50,
    `numbers and booleans read (${JSON.stringify(f)})`)
  const g = specOf('=SPARKLINE(A1:A5,{"linewidth",500})')
  ok(isSpec(g) && g.linewidth === 10, 'a linewidth past 10 is held at 10 (a cell is ~20px tall)')
}

// --- data rules --------------------------------------------------------------

section('data: empty, nan, and errors')
{
  const lit = { A1: 1, A2: null, A3: 'x', A4: '5', A5: true, A6: 2 }
  const d = specOf('=SPARKLINE(A1:A6)', lit)
  ok(isSpec(d) && d.values.join() === '1,2', `default: blanks and non-numbers are ignored (${isSpec(d) ? d.values : d})`)
  const z = specOf('=SPARKLINE(A1:A6,{"empty","zero"})', lit)
  ok(isSpec(z) && z.values.join() === '1,0,2', `empty "zero" plots a blank as 0 (${isSpec(z) ? z.values : z})`)
  const c = specOf('=SPARKLINE(A1:A6,{"nan","convert"})', lit)
  ok(isSpec(c) && c.values.join() === '1,0,5,1,2', `nan "convert": "x"→0, "5"→5, TRUE→1 (${isSpec(c) ? c.values : c})`)
  const er = specOf('=SPARKLINE(A1:A3)', { A1: 1, A2: '=1/0', A3: 2 })
  // a stored string that looks like a formula is TEXT in a literal source; use a real error value
  const r = evalCellArray('=SPARKLINE(A1:A3)', (p) => (p.row === 1 ? cell('=1/0').value : p.row) as never)
  ok(isErr(r.value) && r.value.code === '#DIV/0!' && r.spark === undefined,
    `an error in the data is the answer — never a line through the cells that worked (${String(r.value)})`)
  ok(isSpec(er), 'text that looks like a formula is text, and ignored')
  const none = specOf('=SPARKLINE(A1:A3)', {})
  ok(isSpec(none) && none.values.length === 0, 'an empty range is a sparkline with nothing to draw, not an error')
}

// --- the value ---------------------------------------------------------------

section('the value is blank; the picture is on the side channel')
{
  const r = cell('=SPARKLINE(A1:A5)', SERIES)
  ok(r.value === null && r.rows === 1 && r.cols === 1, 'the cell\'s value is null — it neither spills nor prints')
  const nested = cell('=IF(TRUE,SPARKLINE(A1:A5),"")', SERIES)
  ok(nested.spark === undefined, 'only the OUTERMOST call draws; nested, it is just a blank value')

  const doc = {
    format: 'bento/dash', version: 1, docId: 'spark', sheets: [{
      id: 's1', name: 'Sheet1', kind: 'canvas',
      cells: {
        A1: { v: 3 }, A2: { v: 7 }, A3: { v: 1 },
        B1: { f: '=SPARKLINE(A1:A3)' },
        C1: { f: '=B1+1' },
        D1: { f: '=ISBLANK(B1)' },
        E1: { f: '=B1&"x"' },
      },
    }],
  } as unknown as DashDoc
  const rc = recalcWorkbook(workbookSources(doc)).get('s1')!
  const k = (a: string) => { const p = A1(a); return cellKey(p.row, p.col) }
  ok(rc.values.get(k('B1')) === null, 'recalcWorkbook: B1 holds null')
  ok(rc.sparks?.get(k('B1'))?.values.join() === '3,7,1', 'and CellRecalc.sparks carries what B1 draws')
  ok(rc.values.get(k('C1')) === 1, '=B1+1 reads the sparkline cell as blank: 1')
  ok(rc.values.get(k('E1')) === 'x', '=B1&"x" is "x" — no "[object Object]" anywhere')
  ok(rc.sparks?.size === 1, 'only the sparkline cell is in sparks')
  ok(!JSON.stringify(doc).includes('"type"'), 'nothing about the drawing is written into the document')
}

// --- maths -------------------------------------------------------------------

section('scaling maths')
const spec = (values: number[], extra: Partial<SparkSpec> = {}): SparkSpec =>
  ({ type: 'line', values, linewidth: 1, axis: false, rtl: false, ...extra })
const pts = (d: string | undefined) => [...(d ?? '').matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
{
  const g = sparkGeometry(spec([3, 7, 1, 9, 4]), 100, 20)
  const p = pts(g.path)
  ok(p.length === 5 && p[0][0] === 0 && p[4][0] === 100, `a line runs edge to edge: x 0 → 100 (${p.map((q) => q[0])})`)
  ok(p[3][1] === 0.5 && p[2][1] === 19.5, `highest value at the top, lowest at the bottom, inset by half the stroke (${p.map((q) => q[1])})`)
  ok(Math.abs(p[1][0] - 25) < 0.01, 'points are evenly spaced')
  const flat = pts(sparkGeometry(spec([5, 5, 5]), 60, 20).path)
  ok(flat.every((q) => q[1] === 10), 'all-equal values sit mid-height')
  const one = pts(sparkGeometry(spec([5]), 60, 20).path)
  ok(one.length === 2 && one[0][0] === 0 && one[1][0] === 60, 'one point is a level line across the cell')
  const rtl = pts(sparkGeometry(spec([1, 2], { rtl: true }), 50, 20).path)
  ok(rtl[0][0] === 50 && rtl[1][0] === 0, 'rtl mirrors: the first point is on the right')
  const clip = pts(sparkGeometry(spec([0, 50, 100], { ymin: 25, ymax: 75 }), 40, 20).path)
  ok(clip[0][1] === 19.5 && clip[2][1] === 0.5 && clip[1][1] === 10, 'ymin/ymax set the scale; values past them clip to the edge')
  const thick = pts(sparkGeometry(spec([0, 1], { linewidth: 4 }), 40, 20).path)
  ok(thick[0][1] === 18 && thick[1][1] === 2, 'a thick line is inset by its own half-width')
  ok(sparkGeometry(spec([]), 40, 20).path === undefined, 'nothing to draw draws nothing')
  ok(sparkGeometry(spec([1, 2]), 0, 20).path === undefined, 'a zero-width box draws nothing (and does not divide by it)')

  const col = sparkGeometry(spec([2, -1, 4], { type: 'column', negcolor: 'red' }), 60, 20)
  ok(col.rects.length === 3, `column: one rect per value (${col.rects.length})`)
  // scale -1..4 over 20px: zero at 16px
  ok(col.rects[0].y + col.rects[0].h === 16 && col.rects[1].y === 16, 'columns rise from ZERO, and a negative one hangs below it')
  ok(Math.abs(col.rects[2].h - 16) < 0.01 && Math.abs(col.rects[1].h - 4) < 0.01, 'heights are proportional to the values')
  ok(col.rects[1].color === 'red' && col.rects[1].role === 'neg' && col.rects[0].color === undefined, 'negcolor paints the negative column only')
  ok(col.rects.every((r, i) => r.x >= i * 20 && r.x + r.w <= (i + 1) * 20 + 0.01), 'each column stays inside its slot')
  const allPos = sparkGeometry(spec([5, 6], { type: 'column' }), 20, 20)
  ok(allPos.rects[0].y + allPos.rects[0].h === 20, 'all-positive columns stand on the bottom edge (0 is in the scale)')
  const tint = sparkGeometry(spec([5, 1, 9, 3], {
    type: 'column', color: 'gray', highcolor: 'green', lowcolor: 'red', firstcolor: 'blue', lastcolor: 'black',
  }), 40, 20).rects.map((r) => r.color)
  ok(tint.join() === 'blue,red,green,black', `first/last beat high/low beat the base colour (${tint})`)
  const firstIsHigh = sparkGeometry(spec([9, 1], { type: 'column', highcolor: 'green', firstcolor: 'blue' }), 40, 20).rects[0].color
  ok(firstIsHigh === 'blue', 'when the first value is also the highest, firstcolor wins')
  const ax = sparkGeometry(spec([2, -2], { type: 'column', axis: true }), 40, 20)
  ok(ax.axisY === 10, 'axis: TRUE draws the zero line')
  const colRtl = sparkGeometry(spec([1, 2], { type: 'column', rtl: true }), 40, 20)
  ok(colRtl.rects[0].x > colRtl.rects[1].x, 'rtl columns run right to left')

  const wl = sparkGeometry(spec([3, -2, 0], { type: 'winloss' }), 30, 20)
  ok(wl.rects[0].y === 0 && wl.rects[0].h === 10, 'winloss: a win fills the top half')
  ok(wl.rects[1].y === 10 && wl.rects[1].h === 10, 'a loss fills the bottom half, whatever its size')
  ok(wl.rects[2].h === 0, 'and zero is neither')

  const bar = sparkGeometry(spec([30, 20], { type: 'bar' }), 100, 20)
  ok(bar.rects.length === 2 && bar.rects[0].w === 60 && bar.rects[1].x === 60 && bar.rects[1].w === 40,
    'bar: segments share the width by value (default max = the total)')
  ok(bar.rects[0].role === 'bar1' && bar.rects[1].role === 'bar2', 'alternating color1 / color2')
  const capped = sparkGeometry(spec([30, 20], { type: 'bar', max: 100 }), 100, 20)
  ok(capped.rects[0].w === 30 && capped.rects[1].w === 20, 'max: 100 makes each segment a share of 100')
  const over = sparkGeometry(spec([80, 80], { type: 'bar', max: 100 }), 100, 20)
  ok(over.rects[1].x + over.rects[1].w === 100, 'a total past max is clipped at the right edge')
  const neg = sparkGeometry(spec([-5, 10], { type: 'bar' }), 100, 20)
  ok(neg.rects[0].w === 0 && neg.rects[1].w === 100, 'a negative segment has no width')
  const barRtl = sparkGeometry(spec([30, 20], { type: 'bar', rtl: true }), 100, 20)
  ok(barRtl.rects[0].x === 40, 'rtl: the first segment starts at the right')
}

// --- colours -----------------------------------------------------------------

section('colours are an allowlist of notations')
{
  const good: Array<[string, string]> = [
    ['red', 'red'], ['Red', 'red'], ['  #F00 ', '#f00'], ['#ff000080', '#ff000080'], ['#abcd', '#abcd'],
    ['rgb(255, 0, 0)', 'rgb(255, 0, 0)'], ['rgba(0,0,0,.5)', 'rgba(0,0,0,.5)'],
    ['hsl(120deg 50% 50% / 0.5)', 'hsl(120deg 50% 50% / 0.5)'], ['rebeccapurple', 'rebeccapurple'],
  ]
  for (const [v, want] of good) ok(sparkColor(v) === want, `${JSON.stringify(v)} is a colour → ${want}`)
  const bad = [
    'red" onload="alert(1)', "red' onmouseover='x", 'url(http://127.0.0.1:9/x)', 'url(#x)',
    'var(--accent)', 'expression(alert(1))', 'red;background:url(x)', 'red}body{display:none',
    '#ff000', '#gggggg', 'rgb(1,2,3);x', 'rgb(calc(1),2,3)', 'notacolour', '<svg>', 'javascript:alert(1)',
    'currentcolor', 'inherit', '', ' ', 'a'.repeat(100), 'rgb(' + '1,'.repeat(40) + '1)',
  ]
  for (const v of bad) ok(sparkColor(v) === null, `${JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v)} is not a colour`)
  ok(sparkColor(42) === null && sparkColor(null) === null && sparkColor({ toString: () => 'red' }) === null,
    'only text can be a colour')
  const hostile = specOf('=SPARKLINE(A1:A5,{"color","red"" onload=""alert(1)";"negcolor","url(http://x/y)";"highcolor","var(--x)"})')
  ok(isSpec(hostile) && hostile.color === undefined && hostile.negcolor === undefined && hostile.highcolor === undefined,
    'hostile colours in a formula are dropped from the spec; the default paints')
  ok(isSpec(hostile) && !sparkKey(hostile).includes('onload') && !sparkKey(hostile).includes('url('),
    'and nothing of them survives into what the grid caches')
}

// --- drawing (a recording document: what is built, and how) -------------------

section('the drawing is elements, and colours go through the CSSOM')
type Rec = { tag: string; ns: string; attrs: Record<string, string>; style: Record<string, string>; kids: Rec[] }
function fakeDoc(): Document {
  const make = (ns: string, tag: string): Rec & Record<string, unknown> => {
    const r: Rec & Record<string, unknown> = {
      tag, ns, attrs: {}, style: {}, kids: [],
    }
    r.setAttribute = (k: string, v: string) => { r.attrs[k] = String(v) }
    r.appendChild = (c: Rec) => { r.kids.push(c); return c }
    ;(r as { style: unknown }).style = Object.assign({}, {
      setProperty(k: string, v: string) { (this as Record<string, string>)[k] = v },
    })
    return r
  }
  return {
    createElementNS: make,
    createElement: () => { throw new Error('drawSparkline must not use createElement (HTML namespace)') },
  } as unknown as Document
}
{
  const s = sparkSpec([Object.assign([1, 5, 2], {}), Object.assign(['color', 'red', 'charttype', 'line'], { __cols: 2 })])
  ok(isSpec(s), 'sparkSpec reads an options array directly')
  const svg = drawSparkline(fakeDoc(), s as SparkSpec, 90, 14, 'Sparkline') as unknown as Rec
  ok(svg.tag === 'svg' && svg.ns === 'http://www.w3.org/2000/svg', 'an <svg> in the SVG namespace')
  ok(svg.attrs.width === '90' && svg.attrs.height === '14' && svg.attrs.viewBox === '0 0 90 14', 'sized to the box it was given')
  ok(svg.attrs.role === 'img' && svg.attrs['aria-label'] === 'Sparkline', 'role img, labelled')
  const path = svg.kids.find((k) => k.tag === 'path')!
  ok(!!path && (path.style as Record<string, unknown>).stroke === 'red', 'the line\'s colour is set as a style PROPERTY')
  ok(Object.values(path.attrs).every((v) => !/red/.test(v)), 'and appears in no attribute')
  const cs = sparkSpec([[1, -2, 3], Object.assign(['charttype', 'column'], { __cols: 2 })]) as SparkSpec
  const csvg = drawSparkline(fakeDoc(), cs, 60, 14, 'x') as unknown as Rec
  ok(csvg.kids.filter((k) => k.tag === 'rect').length === 3, 'column: N <rect>s')
  // A spec somebody built by hand — not through sparkSpec — still cannot paint a non-colour.
  const forged = { ...cs, color: 'url(http://127.0.0.1:9/x)', negcolor: 'red" onload="x' }
  const fsvg = drawSparkline(fakeDoc(), forged, 60, 14, 'x') as unknown as Rec
  const painted = JSON.stringify(fsvg)
  ok(!painted.includes('url(') && !painted.includes('onload'), 'a forged spec\'s colours are re-checked at the draw and dropped')
}

// --- xlsx ---------------------------------------------------------------------

section('xlsx: Excel has no SPARKLINE')
{
  const doc = {
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'spark-x', title: 'Spark',
    sheets: [{
      id: 'sheet-1', name: 'Trend', kind: 'table', rids: [[1, 3]],
      columns: [{ id: 'a', name: 'A', type: 'number' }, { id: 'b', name: 'B', type: 'text' }],
      data: { a: { enc: 'raw', v: [1, 2, 3] }, b: { enc: 'raw', v: [null, null, null] } },
      cells: { 'b:1': { f: '=SPARKLINE(A1:A3,{"charttype","column";"color","red"})', v: 7 } },
    }],
  } as unknown as DashDoc
  const out = await exportXlsx(doc, {})
  const pkg = await readZip(out.bytes)
  const xml = new TextDecoder().decode(pkg.get('xl/worksheets/sheet1.xml')!)
  const c = /<c r="B2"[^>]*>(.*?)<\/c>/.exec(xml)?.[1] ?? ''
  ok(c.includes('<f>SPARKLINE(A2:A4,{&quot;charttype&quot;,&quot;column&quot;;&quot;color&quot;,&quot;red&quot;})</f>'),
    `the formula goes out as written, shifted to Excel's rows (${c})`)
  ok(!c.includes('<v>'), 'with NO cached value — not even a stale one stored under it')
  const f = out.findings.find((x) => /SPARKLINE/.test(x.message))
  ok(!!f && f.code === 'formula-not-live' && f.sheet === 'Trend', 'and a finding says Excel will not draw it')
}

// --- 1000 cells ---------------------------------------------------------------

section('a thousand sparklines')
{
  const cells: Record<string, unknown> = {}
  for (let r = 1; r <= 1000; r++) {
    for (let c = 0; c < 12; c++) cells[`${String.fromCharCode(65 + c)}${r}`] = { v: (r * 7 + c * 13) % 23 }
    cells[`M${r}`] = { f: `=SPARKLINE(A${r}:L${r}${r % 2 ? '' : ',{"charttype","column"}'})` }
  }
  const doc = { format: 'bento/dash', version: 1, docId: 'k', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] } as unknown as DashDoc
  const t0 = performance.now()
  const rc = recalcWorkbook(workbookSources(doc)).get('s')!
  const t1 = performance.now()
  ok(rc.sparks?.size === 1000, `1000 sparkline cells recalculate (${rc.sparks?.size})`)
  ok(t1 - t0 < 1500, `in ${(t1 - t0).toFixed(0)} ms (budget 1500 ms on a slow runner)`)
  const t2 = performance.now()
  const d = fakeDoc()
  for (const s of rc.sparks!.values()) drawSparkline(d, s, 93, 14, 'x')
  const t3 = performance.now()
  ok(t3 - t2 < 500, `and draw from scratch in ${(t3 - t2).toFixed(0)} ms — the grid draws only the visible few and clones from a cache`)
  const keys = new Set([...rc.sparks!.values()].map(sparkKey))
  ok(keys.size < 1000, `rows with the same values share one cached drawing (${keys.size} distinct of 1000)`)
}

section('a long series (review finding: Math.min(...vals) overflowed the stack)')
{
  const cells: Record<string, { v?: unknown; f?: string }> = {}
  const N = 200_000
  for (let r = 1; r <= N; r++) cells[`A${r}`] = { v: Math.sin(r / 1000) * 100 + (r === 123_457 ? 500 : 0) }
  cells.B1 = { f: `=SPARKLINE(A1:A${N})` }
  cells.C1 = { f: `=SPARKLINE(A1:A${N},{"charttype","column"})` }
  const doc = { format: 'bento/dash', version: 1, docId: 'L', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] } as unknown as DashDoc
  const rc = recalcWorkbook(workbookSources(doc)).get('s')!
  const line = rc.sparks?.get(cellKey(0, 1))
  const colS = rc.sparks?.get(cellKey(0, 2))
  ok(line?.values.length === N, `=SPARKLINE(A1:A${N}) carries all ${N} values (${line?.values.length})`)
  let g: ReturnType<typeof sparkGeometry> | string = 'not run'
  try { g = sparkGeometry(line!, 100, 14) } catch (e) { g = String(e) }
  ok(typeof g !== 'string', `and its geometry does not throw (${typeof g === 'string' ? g : 'ok'})`)
  const p = typeof g === 'string' ? [] : pts(g.path)
  ok(p.length > 2 && p.length <= 202, `the path is bounded by the cell width, not the series: ${p.length} points for 100 px`)
  ok(p.length > 0 && p[0][0] === 0 && p[p.length - 1][0] === 100, 'it still spans the cell edge to edge')
  ok(p.some((q) => q[1] === 0.5), 'and the single spike is kept (its point is at the top)')
  let cg: ReturnType<typeof sparkGeometry> | string = 'not run'
  try { cg = sparkGeometry(colS!, 100, 14) } catch (e) { cg = String(e) }
  ok(typeof cg !== 'string', `a column sparkline over ${N} values does not throw either (${typeof cg === 'string' ? cg : 'ok'})`)
  let drew = 'not run'
  try { drawSparkline(fakeDoc(), line!, 100, 14, 'x'); drew = 'ok' } catch (e) { drew = String(e) }
  ok(drew === 'ok', `drawSparkline over ${N} values does not throw (${drew})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILURE(S)`); process.exit(1) }
console.log('dash sparkline: all checks passed')
