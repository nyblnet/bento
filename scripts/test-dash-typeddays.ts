#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// DAYS AS THEY ARE TYPED (dash/src/typeddays.ts): which texts are one day, which are two, and that a paste reads none of them anew.
//
//   node scripts/test-dash-typeddays.ts
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { namedDay, slashDay, typedDay, orderOf, asked, setOrder } = await import('../dash/src/typeddays.ts')
const { canvasCellPut } = await import('../dash/src/grid.ts')
let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }

eq(['4-Mar-2026', '04-mar-2026', '4-March-2026', '31-Dec-1999', '4-Mar-2026 9:05', ' 4-Mar-2026 '].map(namedDay), ['2026-03-04', '2026-03-04', '2026-03-04', '1999-12-31', '2026-03-04 9:05', '2026-03-04'], 'a day with its month by name')
eq(['Jan-26', 'Mar 4', '4-Mar', '4-Mar-26', '31-Feb-2026', '4-Foo-2026', '4-3-2026', 'x 4-Mar-2026', '5-Marble-2026', '1-Junk-2020', '4-Mar-2026 99:99', '4-Mar-2026 13:00 pm'].map(namedDay), Array(12).fill(null), 'what is no whole day, or none at all, stays what it is')
eq([slashDay('3/4/2026'), slashDay('25/12/2026'), slashDay('12/25/2026'), slashDay('3.4.2026'), slashDay('3-4-2026'), slashDay('3/4/26'), slashDay('3/4/2026 9:00 pm')], [{ dmy: '2026-04-03', mdy: '2026-03-04' }, { dmy: '2026-12-25', mdy: null }, { dmy: null, mdy: '2026-12-25' }, { dmy: '2026-04-03', mdy: '2026-03-04' }, { dmy: '2026-04-03', mdy: '2026-03-04' }, { dmy: '2026-04-03', mdy: '2026-03-04' }, { dmy: '2026-04-03 9:00 pm', mdy: '2026-03-04 9:00 pm' }], 'a day in numbers, in either order')
eq(['1.2.10', '3-4-26', '1/2', '30/30/2026', '2026/3/4', '3/4.2026', '3/4/202', '31/2/2026', '1/2/2026/3', '3/4/2026 99:99'].map(slashDay), Array(10).fill(null), 'a chapter, a score and a day there is not are none')
eq([typedDay('3/4/2026', null), typedDay('3/4/2026', 'dmy'), typedDay('3/4/2026', 'mdy'), typedDay('25/12/2026', 'mdy'), typedDay('4-Mar-2026', null), typedDay('Jan-26', 'dmy')], ['3/4/2026', '2026-04-03', '2026-03-04', '25/12/2026', '2026-03-04', 'Jan-26'], 'nothing is guessed until somebody says it, and then what is no day in that order stays text')
eq([orderOf('a'), asked('a')], [null, false], 'nobody has been asked'); setOrder('a', 'asked'); eq([orderOf('a'), asked('a')], [null, true], 'asked, and not answered'); setOrder('a', 'dmy'); eq([orderOf('a'), orderOf('b')], ['dmy', null], 'answered, for this workbook only')
// (one reading for what is typed with spaces, pasted, in a column of days and in a formula)
{
  const { readTypedDate } = await import('../dash/src/cellprops.ts'), { violationOf } = await import('../dash/src/datavalid.ts'), { calculateAll } = await import('../dash/src/calc.ts'), { cellKey } = await import('../dash/src/cellformula.ts')
  const none = ['5 Marble 2026', '5 Mayor 2026', '1 Junk 2026', '3 Decor 2026', 'Marble 5, 2026', '5 Marc 2026', '5 Augustus 2026', '5 Septem 2026'], days = ['5 Mar 2026', '5 Mar. 2026', '5 March 2026', 'march 5, 2026', 'MAR 5 2026']
  eq(none.map((v) => [canvasCellPut(undefined, v), readTypedDate(v)]), none.map((v) => [{ v }, null]), 'a word that only begins like a month is none: the text stays')
  eq([...days, '5 Sep 2026', '5 Sept 2026', 'Sept. 5, 2026', '5 May 2026'].map(readTypedDate), [...Array(5).fill('2026-03-05'), ...Array(3).fill('2026-09-05'), '2026-05-05'], 'whole, and in its usual short form, it is one')
  const cells = Object.fromEntries([...none, '5 Mar 2026'].map((v, i) => [`A${i + 1}`, { f: `=DATEVALUE("${v}")` }])), got = calculateAll({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] } as never).get('s')!.values
  eq([...none, ''].map((_, i) => { const v = got.get(cellKey(i, 0)) as { code?: string }; return v?.code ?? v }), [...none.map(() => '#VALUE!'), '2026-03-05'], 'nor does a formula read one')
  const rule = { kind: 'date', op: 'between', min: '2026-01-01', max: '2026-12-31' } as never
  eq([violationOf(rule, '5 Marble 2026') === null, violationOf(rule, '5 Mar 2026') === null], [false, true], 'and a rule that wants a day refuses it')
}
eq([canvasCellPut(undefined, '4-Mar-2026'), canvasCellPut(undefined, '3/4/2026'), canvasCellPut(undefined, '26:30')], [{ v: '4-Mar-2026' }, { v: '3/4/2026' }, { v: '26:30' }], 'pasting goes by its own rule, as before')

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
