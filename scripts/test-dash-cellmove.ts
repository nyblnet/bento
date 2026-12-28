#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT POINTS AT A CELL THAT IS CUT AND PASTED POINTS AT ITS NEW PLACE, as in Excel (dash/src/cellmove.ts).
//
//   node scripts/test-dash-cellmove.ts [first seed] [how many]
//
// First each rule by itself, then workbooks made at random: before and after a move every formula shows the same value, unless it
// depends on a cell that was written over or on a range of which only a part went. Worked out from nothing each time, and undone.

import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { applyPatch } = await import('../dash/src/store.ts')
const { cellKey, recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts')
const { movedText, movedCells, planMove, shiftRuns } = await import('../dash/src/cellmove.ts')
const { sheetNames } = await import('../dash/src/addresses.ts')
const { protectionHits } = await import('../dash/src/protect.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = canon(a), y = canon(b), ok = x === y; if (!ok) failures++; console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${m}${ok ? '' : `: got ${x}, wanted ${y}`}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const col = (c: number): string => String.fromCharCode(65 + c), a1 = (r: number, c: number): string => `${col(c)}${r + 1}`
const at = (k: string): [number, number] => [Number(k.slice(1)) - 1, k.charCodeAt(0) - 65]
const doc = (cells: Any = {}, props: Any = {}, more: Any = {}, names: Any = undefined): Any => ({ format: 'bento/dash', version: 1, docId: 'a', title: '', ...(names ? { names } : {}), sheets: [{ id: 's', name: 'Sheet1', kind: 'canvas', cells, ...props }, { id: 'o', name: 'Two words', kind: 'canvas', cells: {}, ...more }] })
/** the move of `box` ("A1:B2") on sheet `from` to `cell` */
const mv = (box: string, cell: string, from = 's', to = 's'): Any => { const [a, b = a] = box.split(':').map(at), z = at(cell); return { from, to, rows: [[a[0], b[0], z[0]]], cols: [[a[1], b[1], z[1]]] } }
const sheet = (d: Any, id: string): Any => d.sheets.find((s: Any) => s.id === id)
/** Cut and pasted, as grid.ts puts it together. Gives back the patches that undo it. */
function move(d: Any, m: Any): Any[] {
  const back: Any[] = [], go = (p: Any): void => { back.unshift(applyPatch(d, p).inverse) }, src = sheet(d, m.from).cells
  const [r0, r1, R] = m.rows[0], [c0, c1, C] = m.cols[0], clip: Any = {}, none: Any = {}
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { clip[a1(r + R - r0, c + C - c0)] = src[a1(r, c)] ?? null; if (src[a1(r, c)]) none[a1(r, c)] = null }
  go({ op: 'setCanvasCells', sheet: m.from, cells: none })
  const list = [{ op: 'setCanvasCells', sheet: m.to, cells: movedCells(d, m, clip), moved: m }, ...planMove(d, m)]
  for (const p of copy(list)) go(p)
  return back
}
const value = (d: Any, s: string, k: string): unknown => { const [r, c] = at(k), v = recalcWorkbook(workbookSources(d)).get(s)?.values.get(cellKey(r, c)); return v ?? sheet(d, s).cells[k]?.v ?? null }
const text = (f: string, m: Any, self = 's', now = self): string => movedText(m, sheetNames(doc().sheets), f, self, now)

console.log('\nwhat was reported')
{
  const d = doc({ F1: { v: 3 }, G1: { f: '=F1+1' }, F2: { f: '=F1*4' }, G2: { f: '=F2+100' } }), was = copy(d), back = move(d, mv('F1', 'I5'))
  eq(['G1', 'F2', 'G2', 'I5'].map((k) => value(d, 's', k)), [4, 12, 112, 3], 'F1 is cut to I5: what counts with it goes on doing so')
  eq([d.sheets[0].cells.G1.f, d.sheets[0].cells.F2.f, d.sheets[0].cells.F1 ?? null], ['=I5+1', '=I5*4', null], 'and says where it is')
  for (const p of back) applyPatch(d, p)
  eq(d, was, 'undone, everything is as it was')
}

console.log('\nreferences')
eq([text('=F1+$F$1+$F1+F$1', mv('F1', 'I5')), text('=A1', mv('F1', 'I5')), text('="F1"&F1', mv('F1', 'I5')), text('=SUM(F1)', mv('F1', 'I5'))], ['=I5+$I$5+$I5+I$5', '=A1', '="F1"&I5', '=SUM(I5)'], 'one cell, with and without $; not in quoted text')
eq([text('=SUM(A1:A3)', mv('A1:B3', 'D5')), text('=SUM($A$3:A1)', mv('A1:B3', 'D5'))], ['=SUM(D5:D7)', '=SUM($D$7:D5)'], 'a range that went whole')
eq([text('=SUM(A1:A5)', mv('A5', 'A9')), text('=SUM(A1:A9)', mv('A9', 'A5')), text('=SUM(A3:A9)', mv('A3', 'A1')), text('=SUM(A3:B9)', mv('A9:C9', 'A11')), text('=SUM(B1:D1)', mv('D1', 'F1'))], ['=SUM(A1:A9)', '=SUM(A1:A5)', '=SUM(A1:A9)', '=SUM(A3:B11)', '=SUM(B1:F1)'], 'an edge that went straight along takes its end with it')
eq([text('=SUM(A1:A5)', mv('A5', 'C5')), text('=SUM(A1:A5)', mv('A3', 'A9')), text('=SUM(A1:B5)', mv('A5', 'A9')), text('=SUM(A1:A3)', mv('A1', 'A6')), text('=SUM(A1:A5)', mv('A5', 'A9', 's', 'o'))], ['=SUM(A1:A5)', '=SUM(A1:A5)', '=SUM(A1:B5)', '=SUM(A1:A3)', '=SUM(A1:A5)'], 'else it stays: sideways, from the middle, half an edge, past the other end, to another sheet')
eq([text('=B1', mv('A1', 'B1')), text('=SUM(B1:B2)', mv('A1:A2', 'B1')), text('=SUM(B1:B3)', mv('A1:A2', 'B1')), text('=A2+A1', mv('A1:A2', 'A2'))], ['=#REF!', '=SUM(#REF!)', '=SUM(B1:B3)', '=A3+A2'], 'what was written over is #REF!, and no other value; a block that is moved over itself is not')
eq([text('=F1+G1', mv('F1', 'I5', 's', 'o')), text("='Two words'!A1+Sheet1!F1", mv('F1', 'I5', 's', 'o')), text('=F1+G1', mv('F1', 'I5', 's', 'o'), 's', 'o'), text('=Sheet1!F1+A1', mv('F1', 'I5', 's', 'o'), 'o')], ["='Two words'!I5+G1", "='Two words'!A1+'Two words'!I5", '=I5+Sheet1!G1', "='Two words'!I5+A1"], 'to another sheet: from there, by name, in what went along, and there')
eq([text('=SUM(A:A)', { ...mv('A1', 'C1'), rows: [[0, 1048575, 0]] }), text('=SUM(A:B)', { ...mv('A1', 'C1'), rows: [[0, 1048575, 0]] }), text('=SUM(A:A)', mv('A1:A5', 'C1')), text('=SUM(2:3)', { ...mv('A2:A3', 'A7'), cols: [[0, 16383, 0]] })], ['=SUM(C:C)', '=SUM(A:B)', '=SUM(A:A)', '=SUM(7:8)'], 'whole columns and rows, when all of them went')
eq([shiftRuns([[4, 6, 0]], 0, 2, 99), shiftRuns([[4, 6, 0]], 5, 1, 99), shiftRuns([[4, 6, 0]], 5, -1, 99), shiftRuns([[4, 6, 0]], 9, 3, 99), shiftRuns([[4, 6, 0]], 3, -9, 99)], [[[6, 8, 0]], [[4, 4, 0], [6, 7, 1]], [[4, 4, 0], [5, 5, 2]], [[4, 6, 0]], []], 'rows put in or taken out between the cut and the paste')

console.log('\neverything else that names a cell')
const after = (d: Any, m: Any): Any => { const was = copy(d), back = move(d, m), out = copy(d); for (const p of back) applyPatch(d, p); eq(d, was, '  (undone)'); return out }
{
  const d = after(doc({ F1: { v: 3 }, F2: { v: 4 } }, {}, {}, { One: { ref: 'Sheet1!$F$1' }, All: { ref: 'Sheet1!$F$1:$F$2' }, Gone: { ref: 'Sheet1!$I$6' }, Rate: { v: 2 } }), mv('F1:F2', 'I5'))
  eq([d.names.One.ref, d.names.All.ref, d.names.Gone.ref, d.names.Rate], ['Sheet1!$I$5', 'Sheet1!$I$5:$I$6', '#REF!', { v: 2 }], 'names')
}
{
  const ch = { 'chart:x': { kind: 'bar' }, 'chartAt:x': { r: 9, c: 9, dx: 0, dy: 0, w: 300, h: 200 }, 'chartData:x': { cats: 'A1:A3', series: [{ id: 'a', values: 'B1:B3', name: 'B1' }] } }
  eq([after(doc({ A1: { v: 1 } }, ch), mv('A1:B3', 'D5')).sheets[0]['chartData:x'], after(doc({ A1: { v: 1 } }, ch), mv('A1:B3', 'D5', 's', 'o')).sheets[0]['chartData:x'], after(doc({ A1: { v: 1 } }, ch), mv('A1:A3', 'D5', 's', 'o')).sheets[0]['chartData:x']], [{ cats: 'D5:D7', series: [{ id: 'a', values: 'E5:E7', name: 'E5' }] }, { on: 'o', cats: 'D5:D7', series: [{ id: 'a', values: 'E5:E7', name: 'E5' }] }, ch['chartData:x']], 'a chart; to another sheet when all of its cells go')
  eq(after(doc({ A1: { v: 1 } }, { pageSetup: { printArea: 'A1:B3', scale: 80 } }), mv('A1:B3', 'D5')).sheets[0].pageSetup, { printArea: 'D5:E7', scale: 80 }, 'the print area')
}
{
  const l = (d: Any, i = 0): unknown => (d.sheets[i].validations ?? []).map((v: Any) => [v.ref, v.rule.formula ?? v.rule.min]), num = (ref: string, min = 1): Any => ({ ref, rule: { kind: 'number', min } }), f = { ref: 'A1:A9', rule: { kind: 'formula', formula: '=A1>$F$1' } }
  eq([l(after(doc({ A1: { v: 1 } }, { validations: [num('A1:A3')] }), mv('A1:A3', 'D5'))), l(after(doc({ A1: { v: 1 } }, { validations: [num('A1:A9'), num('D1:D9', 5)] }), mv('A8:A9', 'D8'))), l(after(doc({ F1: { v: 1 } }, { validations: [f] }), mv('F1', 'I5')))], [[['D5:D7', 1]], [['A1:A7', 1], ['D1:D7', 5], ['D8:D9', 1]], [['A1:A9', '=A1>$I$5']]], 'checks on input go with their cells, and what they ask about follows')
  const d = after(doc({ A1: { v: 1 } }, { validations: [num('A1')] }), mv('A1', 'D5', 's', 'o'))
  eq([d.sheets[0].validations ?? null, l(d, 1)], [null, [['D5', 1]]], '…to another sheet too')
}
{
  const d = after(doc({ F1: { v: 1 } }, { 'cfRule:x': { ref: 'A1:A9', n: 1, rule: { op: 'formula', f: '=A1>$F$1', bg: 'red' } } }), mv('F1', 'I5'))
  eq(d.sheets[0]['cfRule:x'].rule.f, '=A1>$I$5', 'the fixed cell of a conditional format')
}
{
  const t = { id: 't', name: 'T', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'x', name: 'X', type: 'number' }, { id: 'y', name: 'Y', type: 'number', formula: '[X]*Sheet1!$F$1' }], data: { x: { enc: 'raw', v: [1, 2] } }, cells: { 'x:1': { f: '=Sheet1!F1+1' } } }
  const d = doc({ F1: { v: 3 } }); d.sheets.push(t)
  const x = after(d, mv('F1', 'I5'))
  eq([x.sheets[2].cells['x:1'].f, x.sheets[2].columns[1].formula], ['=Sheet1!I5+1', '[X]*Sheet1!$I$5'], 'a dataset: a formula in a cell, and a calculated column')
  const locked = doc({ F1: { v: 3 } }, {}, { cells: { A1: { f: '=Sheet1!F1' } }, protect: { mode: 'block' } })
  eq(protectionHits(locked, planMove(locked, mv('F1', 'I5'))).length, 0, 'a formula on a protected sheet follows, as in Excel')
}

console.log('\nat random')
const rnd = (seed: number) => (): number => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
const first = Number(process.argv[2] ?? 1), many = Number(process.argv[3] ?? 1500)
let compared = 0, left = 0, wrong = 0
for (let seed = first; seed < first + many; seed++) {
  const R = rnd(seed), n = (k: number): number => Math.floor(R() * k), ids = ['s', 'o'], called: Any = { s: 'Sheet1', o: "'Two words'" }
  type Ref = { on: string; r0: number; c0: number; r1: number; c1: number }
  const d = doc(), refs = new Map<string, Ref[]>()
  const ref = (on: string): [Ref, string] => { const r0 = n(9), c0 = n(6), wide = R() < 0.4, r1 = wide ? Math.min(8, r0 + n(4)) : r0, c1 = wide ? Math.min(5, c0 + n(3)) : c0, s = (r: number, c: number): string => `${R() < 0.3 ? '$' : ''}${col(c)}${R() < 0.3 ? '$' : ''}${r + 1}`; return [{ on, r0, c0, r1, c1 }, wide ? `${s(r0, c0)}:${s(r1, c1)}` : s(r0, c0)] }
  // two names of the workbook, each a cell or a range
  const named = ['One', 'Many'].map((k) => { const on = ids[n(2)], [x, t] = ref(on); return { k, x, t: `${called[on]}!${t.replace(/\$/g, '').replace(/([A-F])(\d)/g, '$$$1$$$2')}` } })
  d.names = Object.fromEntries(named.map(({ k, t }) => [k, { ref: t }]))
  for (const id of ids) for (let r = 0; r < 9; r++) for (let c = 0; c < 6; c++) {
    const x = R(), k = a1(r, c), cells = sheet(d, id).cells
    if (x < 0.45) cells[k] = { v: 1 + n(97) }
    else if (x < 0.8) {
      const own: Ref[] = [], parts = Array.from({ length: 1 + n(2) }, () => {
        if (R() < 0.12) { const m = named[n(2)]; own.push(m.x); return `SUM(${m.k})` }
        const on = R() < 0.7 ? id : ids[n(2)], [y, t] = ref(on); own.push(y); return `SUM(${on !== id || R() < 0.1 ? `${called[on]}!` : ''}${t})`
      })
      cells[k] = { f: `=${parts.join('+')}+${n(5)}` }; refs.set(`${id} ${k}`, own)
    }
  }
  const from = ids[n(2)], to = R() < 0.7 ? from : ids[n(2)], r0 = n(9), c0 = n(6), h = n(Math.min(4, 9 - r0)), w = n(Math.min(3, 6 - c0)), tr = n(12), tc = n(9)
  const m = { from, to, rows: [[r0, r0 + h, tr]], cols: [[c0, c0 + w, tc]] } as Any
  const inSrc = (s: string, r: number, c: number): boolean => s === from && r >= r0 && r <= r0 + h && c >= c0 && c <= c0 + w, over = (s: string, r: number, c: number): boolean => s === to && r >= tr && r <= tr + h && c >= tc && c <= tc + w && !inSrc(s, r, c)
  // by the cells themselves, not by the code under test: which formulas hang on something written over, on a range that went in part, or on themselves
  const off = new Map<string, boolean>()
  const bad = (k: string): boolean => {
    if (off.has(k)) return off.get(k)!
    off.set(k, true)
    const b = (refs.get(k) ?? []).some((x) => { let moved = 0, all = 0, hit = false; for (let r = x.r0; r <= x.r1; r++) for (let c = x.c0; c <= x.c1; c++) { all++; if (inSrc(x.on, r, c)) moved++; if (over(x.on, r, c) || bad(`${x.on} ${a1(r, c)}`)) hit = true } return hit || (moved > 0 && moved < all) })
    off.set(k, b); return b
  }
  const was = copy(d), v0 = recalcWorkbook(workbookSources(d)), back = move(d, m), v1 = recalcWorkbook(workbookSources(copy(d)))
  for (const k of refs.keys()) {
    const [s, c] = k.split(' '), [r, cc] = at(c)
    if (over(s, r, cc)) continue
    if (bad(k)) { left++; continue }
    const now = inSrc(s, r, cc) ? [to, r + tr - r0, cc + tc - c0] as const : [s, r, cc] as const, x = v0.get(s)?.values.get(cellKey(r, cc)), y = v1.get(now[0])?.values.get(cellKey(now[1], now[2]))
    compared++
    if (canon(x) !== canon(y)) { wrong++; if (wrong < 6) console.log(`  seed ${seed}: ${s}!${c} ${sheet(was, s).cells[c].f} was ${canon(x)}, is ${canon(y)} as ${sheet(d, now[0]).cells[a1(now[1], now[2])]?.f}; ${canon(m)}`) }
  }
  for (const p of back) applyPatch(d, p)
  if (canon(d) !== canon(was)) { wrong++; if (wrong < 6) console.log(`  seed ${seed}: undone it is not what it was`) }
}
eq([wrong, compared > many], [0, true], `${many} workbooks: ${compared} formulas show the same as before the move (${left} hang on what was written over or on part of a range)`)

// Several moves in the store of one window, one over the other, also over what a sum, a chart, a name and the print area take in: each undo
// gives exactly the workbook before that step, and each redo the one after it.
{
  const { Store } = await import('../dash/src/store.ts')
  let bad = 0, steps = 0
  for (let seed = first; seed < first + Math.min(many, 600); seed++) {
    const R = rnd(seed * 7919), n = (k: number): number => Math.floor(R() * k), cells: Any = {}, any = (): string => a1(n(8), n(7))
    const wide = (): string => { const r = n(6), c = n(5); return `${a1(r, c)}:${a1(r + n(3), c + n(3))}` }
    for (let i = 0; i < 25; i++) cells[any()] = R() < 0.5 ? { v: n(50) } : { f: R() < 0.5 ? `=${any()}+1` : `=SUM(${wide()})` }
    const props = { 'chartData:x': { series: [{ id: 'a', values: wide() }] }, pageSetup: { printArea: wide() }, validations: [{ ref: wide(), rule: { kind: 'number', min: 1 } }], 'cfRule:x': { ref: wide(), n: 1, rule: { op: 'formula', f: `=$${col(n(7))}$${1 + n(8)}>1`, bg: 'red' } } }
    const store = new Store(doc(cells, props, {}, { N: { ref: `Sheet1!${any()}` } }) as Any), now = (): string => canon(store.doc.sheets) + canon(store.doc.names), seen = [now()]
    for (let k = 0; k < 4; k++) {
      const r = n(7), c = n(6), h = n(2), w = n(2), m: Any = { from: 's', to: R() < 0.8 ? 's' : 'o', rows: [[r, r + h, n(7)]], cols: [[c, c + w, n(6)]] }, src = sheet(store.doc, 's').cells, clip: Any = {}, none: Any = {}
      for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) { const from = a1(r + y, c + x); clip[a1(m.rows[0][2] + y, m.cols[0][2] + x)] = src[from] ?? null; if (src[from]) none[from] = null }
      store.commit([{ op: 'setCanvasCells', sheet: 's', cells: none, soft: true }] as Any)
      const step = store.lastStep()!
      store.commit([{ op: 'setCanvasCells', sheet: m.to, cells: movedCells(store.doc, m, clip), moved: m }, ...planMove(store.doc, m)] as Any)
      store.joined(step); seen.push(now()); steps++
    }
    const go = (what: 'undo' | 'redo', k: number): void => { store[what](); if (now() !== seen[k] && !bad++) console.log(`  seed ${seed}: ${what} ${k}`) }
    for (let turn = 0; turn < 2; turn++) { for (let k = 3; k >= 0; k--) go('undo', k); for (let k = 1; k <= 4; k++) go('redo', k) }
  }
  eq(bad, 0, `${steps} moves one over the other, each undone and made again twice: exactly as before and after`)
}

console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `\n${checks} checks, all as they should be`)
process.exit(failures ? 1 : 0)
