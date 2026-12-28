#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// RAND AND RANDBETWEEN (dash/src/chance.ts): the same numbers for everybody and each time the file is opened, others after an edit;
// and INDIRECT and OFFSET (dash/src/cellformula.ts), which say what they read only when they are worked out: always after it.
//
//   node scripts/test-dash-chance.ts
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { Store, applyPatch } = await import('../dash/src/store.ts')
const { DashSync } = await import('../dash/src/sync/crdt.ts')
const { calculated, calculateAll } = await import('../dash/src/calc.ts')
const { cellKey } = await import('../dash/src/cellformula.ts')
const { chance, stateOf } = await import('../dash/src/chance.ts')
const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts')
const { readZip } = await import('../dash/src/zip.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const book = (cells: Any, more: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }, { id: 'o', name: 'Other', kind: 'canvas', cells: { A1: { f: '=S!A1+1' } } }], ...more })
const pos = (k: string): [number, number] => [Number(k.slice(1)) - 1, k.charCodeAt(0) - 65]
const at = (doc: Any, k: string, id = 's'): Any => { const v = (calculated(doc).get(id) as Any)?.values.get(cellKey(...pos(k))); return v?.code ?? v }
const set = (cells: Any): Any => ({ op: 'setCanvasCells', sheet: 's', cells })
const DICE = { A1: { v: 1 }, B1: { f: '=RAND()' }, B2: { f: '=RAND()+RAND()*0' }, B3: { f: '=RANDBETWEEN(1,1000000)' }, B4: { f: '=B3*2' } }

console.log('random numbers')
{
  const doc = book(copy(DICE)), first = ['B1', 'B2', 'B3', 'B4'].map((k) => at(doc, k))
  eq([first[0] >= 0 && first[0] < 1, first[0] !== first[1], first[3] === first[2] * 2], [true, true, true], 'a number for each cell, and what hangs on it goes by it')
  eq(['B1', 'B2', 'B3', 'B4'].map((k) => at(copy(doc), k)), first, 'opened again, they are the same'); const said = JSON.stringify(doc); calculated(doc); eq(JSON.stringify(doc) === said, true, 'and the workbook is not another one for it')
  const st = new Store(copy(doc)) as Any; calculated(st.doc)
  st.commit(set({ D9: { v: 'x' } })); const then = at(st.doc, 'B1'); eq([then !== first[0], at(st.doc, 'B4') === at(st.doc, 'B3') * 2], [true, true], 'an edit anywhere gives others'); st.undo(); eq(at(st.doc, 'B1'), first[0], 'undone, the ones from before')
  st.commit(set({ A1: { v: 1, bold: true } })); eq(at(st.doc, 'B1'), first[0], 'a colour or a bold letter gives none')
  st.commit({ op: 'setDocProps', props: { rand: 7 } }); eq(at(st.doc, 'B1') !== first[0], true, 'F9 gives others'); eq(at(copy(st.doc), 'B1'), at(st.doc, 'B1'), '…and the file keeps them')
  eq(stateOf({ sheets: [{ id: 's', kind: 'canvas', cells: { A1: { v: 1 }, B1: { v: '1' } } }] } as Any) === stateOf({ sheets: [{ id: 's', kind: 'canvas', cells: { B1: { v: '1' }, A1: { v: 1 } } }] } as Any), true, 'the order of the cells in the file says nothing')
}
{
  const N = 100_000, l = Array.from({ length: N }, (_, i) => chance(12345, 's', `${i % 10},${Math.floor(i / 10)}`, 0)), mean = l.reduce((a, b) => a + b, 0) / N, tens = Array(10).fill(0); for (const x of l) tens[Math.floor(x * 10)]++
  eq([new Set(l).size > N - 5, Math.abs(mean - 0.5) < 0.005, tens.every((n) => Math.abs(n - N / 10) < 450), l.every((x) => x >= 0 && x < 1)], [true, true, true, true], '100,000 cells: none alike, spread evenly')
  const turns = Array.from({ length: 5000 }, (_, i) => chance(i, 's', '0,0', 0)), step = turns.slice(1).map((x, i) => (x - 0.5) * (turns[i] - 0.5)); eq(Math.abs(step.reduce((a, b) => a + b, 0) / step.length / (1 / 12)) < 0.05, true, 'one edit after the other: the next number does not go by the last')
}

console.log('two people')
{
  const ann = new DashSync('ann') as Any, bob = new DashSync('bob') as Any, a = book(copy(DICE)), b = book(copy(DICE))
  ann.adopt(a); bob.adopt(b)
  const by = (s: Any, d: Any, p: Any): Any[] => { const l = copy(s.local(d, [p])); applyPatch(d, p); return l }
  const one = by(ann, a, set({ C1: { v: 5 }, A1: { v: 3 } })), two = by(bob, b, set({ C2: { f: '=RAND()' }, C1: { v: 6 } })), three = by(ann, a, { op: 'setDocProps', props: { rand: 99 } })
  ann.apply(a, two); bob.apply(b, [...one, ...three])
  eq(['B1', 'B2', 'B3', 'B4', 'C2'].map((k) => at(a, k)), ['B1', 'B2', 'B3', 'B4', 'C2'].map((k) => at(b, k)), 'both see the same numbers, once both have both edits')
}

console.log('to Excel and back')
{
  const out = await exportXlsx(book({ ...copy(DICE), C1: { f: '=SUM(OFFSET(A1,0,0,1,1))' }, C2: { f: '=INDIRECT("A1")*2' } }), { store: true }), xml = new TextDecoder().decode((await readZip(out.bytes)).get('xl/worksheets/sheet1.xml')!), b3 = at(book(copy({ ...DICE, C1: { f: '=SUM(OFFSET(A1,0,0,1,1))' }, C2: { f: '=INDIRECT("A1")*2' } })), 'B3')
  eq([/<c r="B3"[^>]*><f>([^<]*)<\/f><v>([^<]*)/.exec(xml)?.slice(1), /<c r="C2"[^>]*><f>([^<]*)<\/f><v>([^<]*)/.exec(xml)?.slice(1)], [['RANDBETWEEN(1,1000000)', String(b3)], ['INDIRECT(&quot;A1&quot;)*2', '2']], 'the formula, and the number that is shown')
  const back = await importXlsx(out.bytes, { layout: 'grid' } as Any) as Any
  eq([back.sheets[0].cells.B1.f, back.sheets[0].cells.B4.f, back.sheets[0].cells.C1.f, back.findings.filter((f: Any) => /formula/.test(f.code)).length], ['=RAND()', '=B3*2', '=SUM(OFFSET(A1,0,0,1,1))', 0], 'they come in as formulas, and that a random number is another one is no difference')
}

console.log('what INDIRECT and OFFSET read comes first')
{
  const doc = (cells: Any): Any => { const d = book(cells); (globalThis as Any).bentoCalcCheck = true; return d }
  eq(at(doc({ C1: { f: '=INDIRECT("C2")+1' }, C2: { f: '=INDIRECT("C3")+1' }, C3: { f: '=OFFSET(C3,1,0)+1' }, C4: { f: '=A1+1' }, A1: { v: 1 } }), 'C1'), 5, 'one behind the other, written the wrong way round')
  eq(at(doc({ C1: { f: '=SUM(INDIRECT("D1:D3"))' }, D1: { f: '=E1' }, D2: { f: '=D1*2' }, D3: { v: 1 }, E1: { f: '=INDIRECT("Other!A1")' }, A1: { v: 4 } }), 'C1'), 16, 'a range, over two sheets')
  eq(['C1', 'C2', 'D1'].map((k) => at(doc({ C1: { f: '=INDIRECT("C2")' }, C2: { f: '=C1+1' }, D1: { f: '=IFERROR(INDIRECT("D1"),0)' } }), k)), ['#CYCLE!', '#CYCLE!', '#CYCLE!'], 'a circle is one')
  eq(at(doc({ C1: { f: '=INDIRECT(IFERROR(D1,"C")&"1")' }, D1: { f: '=INDIRECT("E1")' }, E1: { f: '=IF(A1=1,"A","B")' }, A1: { v: 1 } }), 'C1'), 1, 'no circle where only a half-known text would have made one')
  eq(at(doc({ C1: { f: '=SUM(INDIRECT("F1:F9"))' }, F1: { f: '=SEQUENCE(3)' } }), 'C1'), 6, 'the cells a result fills')
  const S = { A1: { v: 1 }, A2: { v: 2 }, A3: { v: 2 }, B1: { v: 10 }, B2: { v: 20 }, B3: { v: 30 }, E1: { v: 1 }, E2: { f: '=1/0' }, E3: { v: 2 }, H1: { v: 'S' }, H2: { v: 'Other' }, H3: { v: '>0' }, H4: { v: '>1' } }
  for (const [f, want, m] of [
    ['=ROWS(UNIQUE(INDIRECT("A1:A3")))', 2, 'what a function makes of the cells is measured by what is in them'], ['=ROWS(OFFSET(A1,0,0,5,2))', 5, 'a place is measured without reading it'],
    ['=SUMIF(INDIRECT("nowhere"),2)', '#REF!', 'SUMIF over an address that is none says so, and is not 0'], ['=COUNTIFS(A1:A3,2,INDIRECT("nowhere"),1)', '#REF!', 'and COUNTIFS'], ['=COUNTBLANK(INDIRECT("nowhere"))', '#REF!', 'and COUNTBLANK'],
    [`=SUMPRODUCT(SUMIF(INDIRECT("'"&H1:H2&"'!A1:A3"),">0"))`, 7, 'one sum for each sheet in a list'], [`=SUM(SUMIF(INDIRECT("'"&H1:H2&"'!A1:A3"),H3:H4))`, 7, 'each with its own criterion'], ['=SUM(SUBTOTAL(9,OFFSET(B1,ROW(1:3)-1,0))*{1;2;3})', 140, 'a total for each row'], ['=SUM(N(INDIRECT("B"&{1,2,3})))', 60, 'N of a list of cells'],
    ['=LET(r,INDIRECT("nowhere"),COUNTIF(r,1))', '#REF!', 'a place that is none, handed on by a name'], ['=COUNTIF(IF(TRUE,INDIRECT("nowhere")),1)', '#REF!', 'or by IF'], ['=ROW(INDEX(A1:B3,2,2,2))', '#REF!', 'INDEX in a second area, of one'], ['=OFFSET(INDEX(A1:B3,2,2,2),0,0)', '#REF!', 'nor does OFFSET start there'],
    ['=COUNTIF(INDEX(E1:E3,2),2)', 0, 'a cell with an error in it is a cell'], ['=SUM(MAP(E1:E3,LAMBDA(x,COUNTIF(x,2))))', 1, 'also one after the other'], ['=ROW(INDEX(E1:E3,2))', 2, 'and has its place'], ['=SUM(OFFSET(INDEX(E1:E3,2),1,0))', 2, 'and others are found from it'],
    ['=IFERROR(MATCH(OFFSET(C1,0,0),A1:A3,0),"none")', 'none', 'one empty cell is looked up like C1'], ['=SUM(OFFSET(INDEX(A1:B3,2,2),0,0,2))', 50, 'OFFSET from the cell INDEX names'], ['=SUM(INDIRECT("C2:C2",FALSE))', 60, 'whole columns in R1C1'], ['=SUM(INDIRECT("R1C1:R3C1",FALSE))', 5, 'a range in R1C1'], ['=INDIRECT("A1",FALSE)', '#REF!', 'A1 is no R1C1 address'], ['=SUM(INDIRECT("two",FALSE))', 3, 'a name is one in both'],
  ] as [string, unknown, string][]) eq(at({ ...doc({ ...copy(S), K9: { f } }), names: { two: { ref: 'S!$A$1:$A$2' } } }, 'K9'), want, `${m}: ${f}`)
  {
    const two = doc({ A1: { v: 500 }, A2: { v: 600 } }), own: Any = { C1: { f: '=SUM(LET(r,A1:A40,OFFSET(r,0,0,2)))' } }; for (let i = 1; i <= 40; i++) own[`A${i}`] = { v: i }
    two.sheets.push({ id: 'z', name: 'S', kind: 'canvas', cells: own }); eq(at(two, 'C1', 'z'), 3, 'of two sheets with one name, each reads itself')
    let deep = '1'; for (let i = 0; i < 24; i++) deep = `N(INDIRECT("A"&${deep}))`
    const t = performance.now(); eq([at(doc({ A1: { v: 1 }, C1: { f: `=${deep}` } }), 'C1'), performance.now() - t < 1500], [1, true], 'one inside the other, 24 deep, is worked out once each')
    // the first one in a workbook large enough to be worked out in part
    const c: Any = {}; for (let i = 1; i <= 3000; i++) { c[`A${i}`] = { v: i }; c[`B${i}`] = { f: `=A${i}*2` } }
    const st = new Store(doc(c)) as Any; calculated(st.doc)
    st.commit(set({ D1: { f: '=SUM(OFFSET(B1,0,0,3))' }, D2: { f: '=INDIRECT("E1")' }, E1: { f: '=D3+1' }, D3: { f: '=A1' } })); eq([at(st.doc, 'D1'), at(st.doc, 'D2')], [12, 2], 'the first INDIRECT typed into a workbook')
    st.commit(set({ A1: { v: 100 } })); eq([at(st.doc, 'D1'), at(st.doc, 'D2')], [210, 101], 'and after the next edit')
    const ms = (f: string): number => { const b: Any = {}; for (let i = 1; i <= 2000; i++) { b[`A${i}`] = { v: i }; b[`B${i}`] = { f } } const d = doc(b), t = performance.now(); calculateAll(d); return performance.now() - t }
    ms('=SUM(A1:A2000)'); const plain = ms('=SUM(A1:A2000)'), by = ms('=SUM(INDIRECT("A1:A2000"))'); eq(by < plain * 6 + 200, true, `2,000 formulas over the same 2,000 cells: ${Math.round(plain)} ms, with INDIRECT ${Math.round(by)} ms`)
  }
  const st = new Store(doc({ A1: { v: 'D' }, D1: { v: 10 }, E1: { v: 20 }, B1: { f: '=INDIRECT(A1&"1")*2' }, B2: { f: '=B1+1' } })) as Any; calculated(st.doc)
  const seen: Any[] = []; for (const c of [{ D1: { v: 11 } }, { A1: { v: 'E' } }, { D1: { v: 99 } }, { E1: { v: 21 } }, { A1: { v: '?' } }, { A1: { v: 'D' } }]) { st.commit(set(c)); seen.push(at(st.doc, 'B2')) }
  eq(seen, [23, 41, 41, 43, '#REF!', 199], 'after each edit it goes by the cell it points to now')
  st.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); eq(at(st.doc, 'B3'), 1, 'a text does not follow a row that is put in, as in Excel')
  eq([...(calculateAll(st.doc).get('s') as Any).values].length > 0, true, 'and all of it was held against a calculation from nothing')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
