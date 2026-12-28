#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CONDITIONAL FORMATS ON A SPREADSHEET (dash/src/cellrules.ts, relform.ts): which cells a rule paints, where it goes when rows and columns
// move, alone and with two people at once, and to Excel and back.
//
//   node scripts/test-dash-cellrules.ts      RUNS=2000 SEED=5 for more random rooms
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { CellStyles, rulesAlong, rulesOf, rulesOff, tooSlow, rangeText, formulaFits } = await import('../dash/src/cellrules.ts')
const { canvasKey, canvasPos } = await import('../dash/src/canvascell.ts')
const { Store } = await import('../dash/src/store.ts')
const { DashSync } = await import('../dash/src/sync/crdt.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let checks = 0, failures = 0
const flat = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([m], [n]) => (m < n ? -1 : 1))) : x)) ?? ''
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [flat(got), flat(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const RED = { bg: '#ff0000' }, INK = { color: '#0000ff' }
const sheetOf = (cells: Any, ...rules: Array<[string, Any]>): Any => ({ id: 's', name: 'S', kind: 'canvas', cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, v && typeof v === 'object' ? v : { v }])), ...Object.fromEntries(rules.map(([ref, rule], i) => [`cfRule:r${i}`, { n: i + 1, ref, rule }])) })
const styles = (s: Any): Any => { const l = Object.keys(s.cells).map((k) => canvasPos(k)!); return new CellStyles(rulesOf(s), { at: (r: number, c: number) => s.cells[canvasKey(r, c)]?.v ?? null, rows: Math.max(...l.map((p) => p.row)) + 1, cols: Math.max(...l.map((p) => p.col)) + 1, now: '2026-01-10T12:00:00Z' }) }
/** the cells of A1:F12 that these rules paint */
const hit = (cells: Any, ...rules: Array<[string, Any]>): string => { const st = styles(sheetOf(cells, ...rules)), out: string[] = []; for (let r = 0; r < 12; r++) for (let c = 0; c < 6; c++) if (st.at(r, c)) out.push(canvasKey(r, c)); return out.join(' ') }
const N = { A1: 10, A2: 20, A3: 30, A4: 40, A5: 'word', A7: 50, B1: 5, B2: 45, B3: '2026-01-10' }

console.log('which cells')
eq(hit(N, ['A1:B3', { kind: 'cellValue', op: '>', value: 25, style: RED }]), 'B2 A3 B3', 'greater than: a day is the number it is in Excel')
eq(hit(N, ['A5:A8', { kind: 'cellValue', op: '<', value: 5, style: RED }]), 'A6 A8', 'an empty cell is 0 beside a number, as in Excel')
eq(hit(N, ['B3:B4', { kind: 'cellValue', op: '=', value: '2026-01-10', style: RED }], ['A1', { kind: 'cellValue', op: 'between', value: 20, to: 5, style: RED }]), 'A1 B3', 'a day, and between either way round')
eq(hit(N, ['A1:B9', { kind: 'topN', n: 2, style: RED }]), 'B3 A7', 'the two largest of the whole range, two columns together')
eq([hit(N, ['A1:A9', { kind: 'topPercent', n: 40, bottom: true, style: RED }]), hit(N, ['A1:A9', { kind: 'average', style: RED }]), hit(N, ['A1:A9', { kind: 'average', below: true, equal: true, style: RED }])], ['A1 A2', 'A4 A7', 'A1 A2 A3'], 'percent and average')
eq([hit({ A1: 'x', A2: 'X ', B1: 'y', B2: 3, B3: 3 }, ['A1:B9', { kind: 'duplicates', style: RED }]), hit({ A1: 'x', A2: 'X ', B1: 'y', B2: 3, B3: 3 }, ['A1:B9', { kind: 'unique', style: RED }])], ['A1 A2 B2 B3', 'B1'], 'twice and once')
eq(hit({ A1: 1, B1: 'x', A2: 2, B2: 'y', A3: 3, B3: 'x' }, ['A1:B3', { kind: 'formula', f: '=$B1="x"', style: RED }]), 'A1 B1 A3 B3', 'a formula with a $ is about the row')
eq(hit({ A1: 1, A2: 2, A3: 1, A4: 1 }, ['A1:A4', { kind: 'formula', f: '=COUNTIF($A$1:$A1,$A1)>1', style: RED }]), 'A3 A4', 'a range that grows: every second one and after')
eq(hit({ B2: 4, B3: 5, C2: 5, C3: 4 }, ['B2:C3', { kind: 'formula', f: '=B2=MAX($B$2:$C$3)', style: RED }]), 'C2 B3', 'the largest, each cell beside all of them')
eq([hit({ A1: 1 }, ['A1:B2', { kind: 'formula', f: '=MOD(ROW()+COLUMN(),2)=0', style: RED }]), hit({ A1: 1 }, ['A1:A2', { kind: 'formula', f: '=1/0', style: RED }], ['A1:A2', { kind: 'formula', f: '=SUM(', style: RED }], ['A1:A2', { kind: 'formula', f: '=T!A1=1', style: RED }], ['A1:A2', { kind: 'formula', expr: 'value > 0', style: RED }])], ['A1 B2', ''], 'every other one; an error, half a formula, another sheet and another language paint nothing')
eq(hit(N, ['A:A', { kind: 'cellValue', op: '>', value: 35, style: RED }], ['2:2', { kind: 'cellValue', op: 'notBlank', style: INK }]), 'A2 B2 A4 A7', 'a whole column and a whole row')
eq([hit({ A1: '-', A2: '10 pcs', A3: '', A5: 1 }, ['A1:A5', { kind: 'cellValue', op: '<', value: 5, style: RED }]), hit({ A1: '-', A3: '', A5: 1 }, ['A1:A5', { kind: 'cellValue', op: '=', value: 0, style: RED }]), hit({ A1: '', A3: 1 }, ['A1:A3', { kind: 'formula', f: '=ISBLANK(A1)', style: RED }]), hit({ A1: '-', A2: 5 }, ['A1:A2', { kind: 'cellValue', op: '<>', value: 5, style: RED }])], ['A4 A5', 'A2 A4', 'A2', 'A1'], 'a text beside a number is no match, the empty text of a formula neither; only an empty cell is 0')
eq(hit({ A1: 0.1, A2: 0.1, A3: 0.1 }, ['A1:A3', { kind: 'average', below: true, style: RED }]), '', 'three of the same are not below their average')
{ const now = new Date(), day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5 + 25569; eq(hit({ A1: day, A2: day - 1 }, ['A1:A2', { kind: 'dateOccurring', period: 'today', style: RED }]), 'A1', 'a number that is a day') }
{
  const cells: Any = { A1: 1 }, r = { kind: 'formula', f: '=SUM(SEQUENCE(1000,1000)+A1)>1', style: RED }, s = sheetOf(cells, ['A1:Z3000', r], ['A1', { kind: 'cellValue', op: '>', value: 0, style: INK }]), st = new CellStyles(rulesOf(s), { at: (r: number, c: number) => cells[canvasKey(r, c)] ?? null, rows: 3000, cols: 26 })
  let t = 0; for (let k = 0; k < 60 && !st.gaveUp; k++) { st.start(); const from = performance.now(); for (let i = 0; i < 100; i++) for (let c = 0; c < 26; c++) st.at(i, c); t = Math.max(t, performance.now() - from) }
  eq([t < 2500, st.gaveUp, tooSlow(rulesOf(s)[0].rule), new CellStyles(rulesOf(s), { at: () => 1, rows: 1, cols: 1 }).at(0, 0)], [true, true, true, INK], 'one that takes for ever is given up, and the others go on')
  const slow = sheetOf(cells, ['A1:Z100', { kind: 'formula', f: '=SUM(SEQUENCE(60,60)+A1)<>0', style: RED }]), some = new CellStyles(rulesOf(slow), { at: () => 1, rows: 100, cols: 26 }, 20); let turns = 0, got = 0; do { some.start(); got = 0; for (let i = 0; i < 100; i++) for (let c = 0; c < 26; c++) if (some.at(i, c)) got++; turns++ } while (some.more && turns < 5000)
  eq([got, turns > 1, some.gaveUp], [2600, true, false], 'one that is only slow is worked out a part at a time, and none of it is missing in the end')
}
{
  const all = styles(sheetOf(N, ['A1:A9', { kind: 'colorScale', colors: ['#000000', '#ffffff'] }], ['A1:A9', { kind: 'cellValue', op: '>', value: 35, style: INK }], ['A1:A9', { kind: 'dataBar', color: '#ff0000' }], ['A1:A9', { kind: 'iconSet', set: '3Arrows' }]))
  eq([all.at(6, 0), all.at(0, 0).icon, all.at(4, 0)?.bg ?? null], [{ bg: '#ffffff', color: '#0000ff', bar: { pct: 100, color: '#ff0000', axis: 0 }, icon: { set: '3Arrows', i: 2 } }, { set: '3Arrows', i: 0 }, null], 'they add up, and each one is said by the last that says it')
  const stop = (n: boolean): Any => styles(sheetOf(N, ['A1:A9', { kind: 'colorScale', colors: ['#000000', '#ffffff'] }], ['A1:A9', { kind: 'cellValue', op: '>', value: 35, style: INK, ...(n ? { stopIfTrue: true } : {}) }]))
  eq([stop(true).at(6, 0), stop(false).at(6, 0), stop(true).at(0, 0)], [INK, { ...INK, bg: '#ffffff' }, { bg: '#000000' }], '“stop if true” keeps the weaker ones away, where it is true')
}
eq([rulesOf(sheetOf({}, ['nonsense', { kind: 'topN' }], ['A1', null], ['A1', 5]) as Any).length, rulesOf({ id: 's', cells: {}, 'cfRule:a': 7, 'cfRule:b': { ref: 'A1' }, 'cfRule:c': null, 'cfRule:d': { ref: 5, rule: {} } } as Any).length], [0, 0], 'what is no rule is none')
eq([rangeText('b2:b40, d2'), rangeText('$A:$B'), rangeText('3:5'), rangeText('hello'), rangeText(''), rangeText('A1:'), formulaFits('=T!A1'), formulaFits('=A1>1')], ['B2:B40,D2', 'A:B', '3:5', null, null, null, false, true], 'a range as somebody types it')

console.log('rows and columns move')
const doc = (s: Any): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [s, { id: 'o', name: 'O', kind: 'canvas', cells: { A1: { v: 1 } } }] })
const rule = (p: Any, k = 'cfRule:r0'): Any => { const v = p.doc.sheets[0][k]; return v ? [v.ref, v.rule.f ?? null] : null }
{
  const F = '=AND($C2>B$1,SUM($A$2:$A$5)>D3,COUNTIF($C$2:$C2,$C2)=1)', make = (): Any => new Store(doc(sheetOf({ A1: 1, C2: 5, D9: 1 }, ['B2:B9,D2:D9', { kind: 'formula', f: F, style: RED }]))) as Any
  const go = (...l: Any[]): Any => { const s = make(); for (const [axis, at, count] of l) s.commit({ op: 'shiftCanvas', sheet: 's', axis, at, count }); return s }
  eq(rule(go(['row', 1, 2])), ['B4:B11,D4:D11', '=AND($C4>B$1,SUM($A$4:$A$7)>D5,COUNTIF($C$4:$C4,$C4)=1)'], 'two rows above it')
  eq(rule(go(['row', 1, -1])), ['B2:B8,D2:D8', '=AND($C2>B$1,SUM($A$2:$A$4)>D3,COUNTIF(#REF!,$C2)=1)'], 'its first row deleted: it is about the next one; only what was nailed to that row is gone')
  eq(rule(go(['row', 4, 3])), ['B2:B12,D2:D12', '=AND($C2>B$1,SUM($A$2:$A$8)>D3,COUNTIF($C$2:$C2,$C2)=1)'], 'rows put into it are in it')
  eq(rule(go(['col', 0, 1])), ['C2:C9,E2:E9', '=AND($D2>C$1,SUM($B$2:$B$5)>E3,COUNTIF($D$2:$D2,$D2)=1)'], 'a column before it')
  eq(rule(go(['col', 1, -1])), ['C2:C9', '=AND($B2>C$1,SUM($A$2:$A$5)>E3,COUNTIF($B$2:$B2,$B2)=1)'], 'the first of its columns deleted')
  const gone = go(['col', 1, -3]); eq(rule(gone), null, 'all of it deleted'); gone.undo(); eq(rule(gone), ['B2:B9,D2:D9', F], '…and undone')
  const up = new Store(doc(sheetOf({ A9: 1 }, ['B3:B9', { kind: 'formula', f: '=B1>5', style: RED }]))) as Any; up.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -1 }); up.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -1 }); up.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 2 }); eq(rule(up), ['B3:B9', '=B1>5'], '“two rows above me” is that again, though there was no such row for a while')
  const s = go(['row', 1, -1]); s.undo(); eq(rule(s), ['B2:B9,D2:D9', F], 'undo brings the formula back too')
}

console.log('two people at once')
{
  const rng = (seed: number) => { let a = seed >>> 0; return (n: number): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n } }
  const person = (name: string, d: Any): Any => {
    const sync = new DashSync(name) as Any, mine = copy(d), out: Any[] = []
    sync.adopt(mine)
    const store = new Store(mine) as Any
    store.beforePatch((l: Any[]) => { out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true })
    store.afterPatch(() => sync.settle(store.doc))
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
    return { store, sync, out, get doc() { return store.doc } }
  }
  const FS = ['=$C2>B$1', '=B2=MAX($B$2:$B$9)', '=COUNTIF($C$2:$C2,$C2)>1', '=ROW()>$D$4', '=AND(B2>1,C3<$A$1)', '=SUM(B:B)>5']
  const RUNS = Number(process.env.RUNS ?? 150), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  const fields = (p: Any): Any => Object.fromEntries(Object.entries(p.doc.sheets.find((s: Any) => s.id === 's') ?? {}).filter(([k]) => k.startsWith('cfRule:')))
  for (let seed = SEED; seed < SEED + RUNS && bad.length < 3; seed++) {
    const n = rng(seed), cells: Any = {}
    for (let r = 0; r < 12; r++) for (let c = 0; c < 5; c++) cells[canvasKey(r, c)] = r * 10 + c
    const d = doc(sheetOf(cells, ['B2:B9', { kind: 'formula', f: FS[n(FS.length)], style: RED }], ['A1:C5,E2:E9', { kind: 'topN', n: 3, style: INK }])), two = [person('a', d), person('b', d)]
    const swap = (): void => { const [x, y] = two.map((p) => p.out.splice(0)); if (y.length) { two[0].sync.apply(two[0].doc, copy(y)); two[0].store.changedRemotely() } if (x.length) { two[1].sync.apply(two[1].doc, copy(x)); two[1].store.changedRemotely() } }
    try {
      for (let i = 0; i < 16; i++) {
        const p = two[n(2)], s = p.doc.sheets.find((q: Any) => q.id === 's'), own = Object.keys(s).filter((k) => k.startsWith('cfRule:')), k = own[n(own.length || 1)], at = 1 + n(8)
        const acts = [
          () => p.store.commit({ op: 'shiftCanvas', sheet: 's', axis: n(3) ? 'row' : 'col', at: n(9), count: n(2) ? 1 + n(3) : -1 - n(3) }),
          () => p.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: n(9), count: n(2) ? 1 : -1 }),
          () => p.store.commit({ op: 'setSheetProps', sheet: 's', props: { [`cfRule:${i}x${seed}`]: { n: 5 + i, ref: `B${at}:C${at + 3}`, rule: { kind: 'formula', f: FS[n(FS.length)].replace(/2/g, String(at)), style: RED } } } }),
          () => { if (k) p.store.commit({ op: 'setSheetProps', sheet: 's', props: { [k]: { ...s[k], rule: { ...s[k].rule, style: { bg: '#00ff00' } } } } }) },
          () => { if (k) p.store.commit({ op: 'setSheetProps', sheet: 's', props: {}, drop: [k] }) },
          () => p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { [canvasKey(n(9), n(4))]: { v: n(99) } } }),
          () => p.store.undo(), () => p.store.undo(), () => p.store.redo(),
        ]
        acts[n(acts.length)]()
        if (!n(3)) swap()
      }
      swap(); swap()
      const [x, y] = two.map((p) => flat(fields(p)))
      if (x !== y) bad.push(`seed ${seed}: ${x} and ${y}`)
      // …and a third who opens what the first has saved sees the same
    } catch (e) { bad.push(`seed ${seed}: ${String((e as Error).stack).slice(0, 400)}`) }
  }
  eq(bad, [], `${RUNS} rooms of two who move rows and columns, change rules, undo and redo: both end with the same rules`)
  // what a formula nails to a row is whole again when the row is back
  const d = doc(sheetOf({ A1: 1, B9: 2 }, ['B2:B9', { kind: 'formula', f: '=B2>$D$2', style: RED }])), a = person('a', d), b = person('b', d), swap = (): void => { const x = a.out.splice(0), y = b.out.splice(0); a.sync.apply(a.doc, copy(y)); b.sync.apply(b.doc, copy(x)); a.store.changedRemotely(); b.store.changedRemotely() }
  a.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -1 }); b.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); swap()
  eq([rule(a), rule(b)], Array(2).fill(['B3:B9', '=B3>#REF!']), 'one deletes the first row, the other puts one above'); a.store.undo(); swap(); eq([rule(a), rule(b)], Array(2).fill(['B3:B10', '=B3>$D$3']), 'undone, it is whole again for both')
}
eq(hit({ A1: 5, A2: '2026-01-10', A3: 'b', A4: '1/20/2026' }, ['A1:A4', { kind: 'cellValue', op: '>', value: '1/15/2026', style: RED }]), 'A3 A4', 'a value that is only a text: numbers and days are neither more nor less')
console.log('copied, cut, filled')
{
  const F = { kind: 'formula', f: '=$C2>B$1', style: RED }, base = (): Any => sheetOf({ A1: 1 }, ['B2:B9', F], ['D1:D3', { kind: 'topN', n: 1, style: INK }]), of = (l: Any[], id = 's'): Any => { const p = l.find((x) => x.sheet === id); return p ? [Object.fromEntries(Object.entries(p.props).map(([k, v]: Any) => [k, [v.ref, v.rule.f ?? null]])), p.drop] : null }
  const block = (r: number, c: number, h: number, w: number, dr: number, dc: number): Any[] => Array.from({ length: h * w }, (_, i) => ({ from: [r + Math.floor(i / w), c + (i % w)], to: [r + dr + Math.floor(i / w), c + dc + (i % w)] }))
  const s = base()
  eq(of(rulesAlong(s, s, block(1, 1, 2, 1, 0, 3))), [{ 'cfRule:r0': ['B2:B9,E2:E3', '=$C2>B$1'] }, []], 'copied beside it: the same rule for more cells')
  eq(of(rulesAlong(s, s, block(0, 0, 2, 1, 2, 1))), [{ 'cfRule:r0': ['B2,B5:B9', '=$C2>B$1'] }, []], 'plain cells put over it: they have none')
  eq(of(rulesAlong(s, s, block(0, 0, 1, 1, 1, 1))), [{ 'cfRule:r0': ['B3:B9', '=$C3>B$1'] }, []], 'over its first cell: the formula is about the next one')
  eq(of(rulesAlong(s, s, block(0, 3, 3, 1, 9, 0), [[0, 3], [1, 3], [2, 3]])), [{ 'cfRule:r1': ['D10:D12', null] }, []], 'cut: it moves')
  eq(rulesAlong(s, s, block(20, 0, 3, 1, 3, 0)), [], 'cells without any: nothing is written')
  { const o = rulesOff(s, [{ top: 1, bottom: 2, left: 0, right: 5 }]) as Any; eq([Object.entries(o.props).map(([k, v]: Any) => [k, v.ref, v.rule.f ?? null]), o.drop], [[['cfRule:r0', 'B4:B9', '=$C4>B$1'], ['cfRule:r1', 'D1', null]], []], 'taken away from some cells: the rest keeps it') }
  {
    const { protectionHits } = await import('../dash/src/protect.ts') as Any, d = doc({ ...base(), protectedRanges: [{ id: 'p', ref: 'B8:B12', mode: 'block' }] }), hits = (ref: string, rule: Any = F): number => protectionHits(d, [{ op: 'setSheetProps', sheet: 's', props: { 'cfRule:r0': { n: 1, ref, rule } } }]).length
    eq([hits('B2:B9', { ...F, style: INK }), hits('B2:B9,E2:E3'), hits('B1:B9', { ...F, f: '=$C1>B$1' }), hits('B2:B7'), hits('B2:B10')], [1, 0, 0, 1, 1], 'where cells are protected a rule is neither changed nor taken away; a copy beside them is no change of them')
  }
  const o = { id: 'o', cells: {}, 'cfRule:r0': { n: 7, ref: 'A1:A2', rule: { kind: 'topN', n: 1, style: RED } } } as Any
  const l = rulesAlong(s, o, [...block(1, 1, 1, 1, 0, 0), ...block(0, 3, 3, 1, 0, 0)], [[0, 3], [1, 3], [2, 3]])
  const there = of(l, 'o'), key = Object.keys(there[0])[0]
  eq([Object.values(there[0]), /^cfRule:\w{8}$/.test(key), of(l)], [[['D1:D3', null]], true, [{}, ['cfRule:r1']]], 'cut to another sheet: a rule of its own there; one that is about a nailed row stays behind')
}

console.log('to Excel and back')
{
  const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts'), { readZip, writeZip } = await import('../dash/src/zip.ts')
  const S = { bg: '#ff0000', color: '#0000ff', bold: true }, T = { bg: '#00ff00', italic: true }
  const file = async (...r: Array<[string, Any]>): Promise<Any> => exportXlsx(doc(sheetOf({ A1: 1, A2: 2, B2: 3, B3: '2026-01-10', C9: 'x' }, ...r)), { at: new Date(0) }) as Any
  const back = async (bytes: Uint8Array): Promise<Any> => { const r = await importXlsx(bytes, { layout: 'grid', idPrefix: 'z' }) as Any, g = r.sheets[0]; return { rules: rulesOf(g).map((x: Any) => [x.ref, x.rule]), said: r.findings.filter((f: Any) => f.code === 'conditional-format').map((f: Any) => f.message), look: r.findings.filter((f: Any) => f.code === 'look-dropped').map((f: Any) => f.message), g } }
  const ALL: Array<[string, Any]> = [
    ['B2:B40,D2:D40', { kind: 'cellValue', op: 'between', value: 1, to: 9, style: S }], ['A:A', { kind: 'cellValue', op: '>', value: 5, style: T, stopIfTrue: true }], ['A1:C9', { kind: 'formula', f: '=AND($A1>B$1,COUNTIF($A$1:$A1,$A1)>1)', style: S }],
    ['A1:A9', { kind: 'topN', n: 3, style: S }], ['A1:A9', { kind: 'topPercent', n: 10, bottom: true, style: S }], ['A1:A9', { kind: 'average', below: true, style: S }], ['A1:A9', { kind: 'duplicates', style: S }], ['A1:A9', { kind: 'unique', style: S }],
    ['C1:C9', { kind: 'colorScale', colors: ['#ff0000', '#ffff00', '#00ff00'], stops: [null, { type: 'percentile', value: 50 }, null] }], ['C1:C9', { kind: 'colorScale', colors: ['#ff0000', '#00ff00'], min: 0, max: 100 }],
    ['C1:C9', { kind: 'cellValue', op: 'contains', value: 'a "b" & <c>', style: S }], ['A1:A9', { kind: 'dateOccurring', period: 'today', style: S }], ['B2:B9', { kind: 'iconSet', set: '3Arrows', reverse: true }], ['B2:B9', { kind: 'dataBar', color: '#ff0000' }],
  ]
  const x = await file(...ALL), one = await back(x.bytes)
  eq(one.said, [], 'nothing is left out'); for (const [i, [ref, rule]] of ALL.entries()) { const got = one.rules[i]; eq([got?.[0], got?.[1].kind, got?.[1].f, got?.[1].op, got?.[1].stopIfTrue, got?.[1].style, got?.[1].stops], [ref, rule.kind, rule.f, rule.op, rule.stopIfTrue, rule.style, rule.stops], `${rule.kind} on ${ref}, in its place`) }
  eq((await back((await exportXlsx(doc({ ...one.g, id: 's' }), { at: new Date(0) }) as Any).bytes)).rules, one.rules, 'and once more there and back: the same')
  const zip = await readZip(x.bytes) as Map<string, Uint8Array>, path = 'xl/worksheets/sheet1.xml', xml = new TextDecoder().decode(zip.get(path)!)
  eq([/<conditionalFormatting sqref="B2:B40 D2:D40"><cfRule type="cellIs" dxfId="\d+" priority="14"/.test(xml), [...xml.matchAll(/priority="(\d+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b).join() === ALL.map((_, i) => i + 1).join(), [...xml.matchAll(/stopIfTrue/g)].length], [true, true, 1], 'Excel’s order: the one that wins is number 1')
  // a file as Excel writes it, with what dash has no other word for
  const theirs = async (cf: string, dxf?: string): Promise<Any> => { const y = await file(['A1', { kind: 'topN', n: 1, style: S }]), z = await readZip(y.bytes) as Map<string, Uint8Array>, w = new TextDecoder().decode(z.get(path)!); return back(await writeZip([...z].map(([name, data]) => ({ name, data: name === path ? new TextEncoder().encode(w.replace(/<conditionalFormatting[\s\S]*<\/conditionalFormatting>/, () => cf)) : dxf && name === 'xl/styles.xml' ? new TextEncoder().encode(new TextDecoder().decode(data).replace(/<dxfs[\s\S]*<\/dxfs>/, () => `<dxfs count="1">${dxf}</dxfs>`)) : data })))) }
  const cf = (ref: string, attrs: string, body = ''): string => `<conditionalFormatting sqref="${ref}"><cfRule dxfId="0" ${attrs}>${body}</cfRule></conditionalFormatting>`, fm = (f: string): string => `<formula>${f}</formula>`
  const y = await theirs(cf('B2:B9', 'type="cellIs" priority="2" operator="greaterThan"', fm('$D$1*2')) + cf('A1:A9', 'type="expression" priority="1" stopIfTrue="1"', fm('ISODD(ROW())')) + cf('C1:C9', 'type="beginsWith" priority="3" operator="beginsWith" text="ab"', fm('LEFT(C1,2)="ab"')) + cf('C1:C9', 'type="containsErrors" priority="4"', fm('ISERROR(C1)')))
  eq([y.said, y.rules.map(([ref, r]: Any) => [ref, r.kind === 'formula' ? r.f : r.kind, r.stopIfTrue ?? false])], [[], [['C1:C9', '=ISERROR(C1)', false], ['C1:C9', 'cellValue', false], ['B2:B9', '=B2>($D$1*2)', false], ['A1:A9', '=ISODD(ROW())', true]]], 'a value beside another cell, a formula, texts, errors: by their number, not by where they stand')
  const n = await theirs(cf('A1:A9', 'type="expression" priority="1"', fm('Other!A1&gt;1')) + cf('A1:A9', 'type="expression" priority="2"', fm('NOSUCHTHING(A1)')) + cf('A1:A9', 'type="aboveAverage" priority="3" stdDev="1"') + cf('A1:A9', 'type="somethingNew" priority="4"') + cf('nonsense', 'type="top10" priority="5" rank="1"') + cf('A1:A2', 'type="top10" priority="6" rank="1"'))
  const w = await theirs(cf('A5:A8 A2', 'type="expression" priority="1"', fm('A2&gt;5')) + cf('A1:A9', 'type="expression" priority="2"', fm('INDIRECT("A1")&gt;1')) + cf('A1:A9', 'type="colorScale" priority="3"', '<colorScale><cfvo type="num" val="$B$1"/><cfvo type="max"/><color rgb="FFFF0000"/><color rgb="FF00FF00"/></colorScale>')); eq([w.rules.map(([ref, r]: Any) => [ref, r.f ?? r.kind]), /: 2 /.test(w.said[0] ?? '')], [[['A5:A8,A2', '=A5>5']], true], 'a formula is about the upper left cell of all areas, whichever comes first; what cannot be worked out is counted')
  const p = new TextDecoder().decode((await readZip((await file(['A5:A8,A2', { kind: 'formula', f: '=A5>5', style: S }], ['B9,C3', { kind: 'formula', f: '=B9>5', style: S }], ['A1', { kind: 'cellValue', op: 'contains', value: 'a\u0001*?', style: S }])).bytes) as Map<string, Uint8Array>).get(path)!)
  eq([/sqref="A2 A5:A8"[^]*?<formula>A2&gt;5</.test(p), /sqref="C3"[^]*?<formula>C3&gt;5/.test(p), /sqref="B9"[^]*?<formula>B9&gt;5/.test(p), p.includes('SEARCH(&quot;a~*~?&quot;'), /[\u0001]/.test(p)], [true, true, true, true, false], 'and is written for that one; a text has no wildcards and no character that XML does not have')
  const lk = await theirs(cf('A1:A2', 'type="top10" priority="6" rank="1"'), '<dxf><font><b/><strike/><color theme="9"/></font><fill><patternFill><bgColor rgb="FFFF0000"/></patternFill></fill></dxf>'); eq([lk.rules[0][1].style, lk.look], [{ bold: true, bg: '#ff0000' }, ['Conditional formats of “S” that look different here: 1. What does not come along: colours of the workbook’s theme, underline and strikethrough.']], 'what of a rule’s look does not come along is said')
  eq([n.rules.length, n.said.length, /: 5 /.test(n.said[0] ?? '')], [1, 1, true], 'what dash lacks is counted and said, and the rest comes in')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
