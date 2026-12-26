#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SORTING A LIST WHILE OTHERS WORK IN IT. Every value says for which record it was typed ("r3|B#17": record r3, column B, the
// 17th that was typed), and stands in the row of that record in the end, whoever sorted, put rows and columns in or out, undid or
// was away meanwhile. And all copies are equal.
//
//   node scripts/test-dash-sort-people.ts        (RUNS=n SEED=n for the random part; ONLY=hand|random)

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const { Person, shown, copy, dice, diff, asked, failed, A } = await import('./lib/dash-people.ts') as Any
const { filterOf, planCondition, planFilterOn, planSort } = await import('../dash/src/sheetfilter.ts') as Any
const { mintDiff } = await import('../dash/src/sync/restore.ts') as Any
const { colToLetters, lettersToCol } = await import('../dash/src/a1.ts') as Any

let checks = 0, failures = 0
const ok = (c: unknown, m: string, why?: unknown): void => { checks++; if (c) console.log(`  ok    ${m}`); else { failures++; console.log(`  FAIL  ${m}${why === undefined ? '' : `\n        ${(typeof why === 'string' ? why : JSON.stringify(why) ?? '').slice(0, 1800)}`}`) } }

// --- a list whose cells say whose they are -------------------------------------------------
let uid = 100
const said = (rec: string, col: string): string => `${rec}|${col}#${uid++}`
/** Records r1… in rows 2…, the record's name in the column "id", three columns typed in; a value beside the list, and one below it */
const start = (n = 6, formulas = false): Any => {
  const cells: Any = { A1: { v: 'id' }, B1: { v: 'B' }, C1: { v: 'C' }, D1: { v: 'D' }, F2: { v: 'beside' }, F4: { v: 'beside too' } }
  for (let i = 1; i <= n; i++) { cells[`A${i + 1}`] = { v: `r${i}` }; for (const c of 'BCD') if ((i + c.charCodeAt(0)) % 5) cells[`${c}${i + 1}`] = { v: `r${i}|${c}#${(i * 37 + c.charCodeAt(0) * 11) % 97}` } }
  // (each reads its own row, a fixed cell and a whole column; and one beside the list reads a row of it by its place)
  if (formulas) { cells.D1 = { v: 'F' }; for (let i = 1; i <= n; i++) cells[`D${i + 1}`] = { f: `=A${i + 1}&"/"&$F$2&COUNTA(F:F)` }; cells.G3 = { f: '=A3' } }
  cells[`B${n + 5}`] = { v: 'below' }
  return { format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells, filter: { ref: `A1:D${n + 1}`, n: 1 } }] }
}
/** the columns of the list by the word in their header, and its records by row */
const look = (s: Any): { cols: Map<string, number>; recs: Map<number, string>; end: number; f: Any } => {
  const f = filterOf(s), cols = new Map<string, number>(), recs = new Map<number, string>()
  if (f) for (let c = f.c0; c <= f.c1; c++) { const h = s.cells[A(f.r0, c)]?.v; if (h) cols.set(String(h), c) }
  const id = cols.get('id')
  if (f && id !== undefined) for (let r = f.r0 + 1; r <= f.r1; r++) { const v = s.cells[A(r, id)]?.v; if (v) recs.set(r, String(v)) }
  return { cols, recs, end: f?.r1 ?? 0, f }
}
const orderOf = (v: unknown): unknown => { const m = /#(\d+)$/.exec(String(v ?? '')); return m ? Number(m[1]) : v ?? null }
const sort = (p: Any, by: string, dir = 'asc'): void => { const s = p.sh(), l = look(s), c = l.cols.get(by); if (c === undefined) return; const x = planSort(s, c, dir, (r: number, k: number) => orderOf(s.cells[A(r, k)]?.v)); if (x.patch) p.c(x.patch) }
const type = (p: Any, rec: string, by: string): string | null => { const s = p.sh(), l = look(s), row = [...l.recs].find(([, v]) => v === rec)?.[0], c = l.cols.get(by); if (row === undefined || c === undefined || by === 'id') return null; const v = said(rec, by); p.c({ op: 'setCanvasCells', sheet: 's', cells: { [A(row, c)]: { v } } }); return v }
/** Hides the records that `pick` says, by a condition with a number of its own; `HID` knows which these were. */
const HID = new Map<number, Set<string>>()
const hide = (p: Any, by: string, pick: (rec: string) => boolean): void => { const s = p.sh(), l = look(s), c = l.cols.get(by); if (c === undefined) return; const n = 1000 + uid++; HID.set(n, new Set([...l.recs.values()].filter(pick))); const x = planCondition(s, c, { op: 'greater', v: n }, (r: number) => (HID.get(n)!.has(l.recs.get(r) ?? '') ? 0 : 1e9)); if (x) p.c(x) }
/** null, or a condition that hides other records than it did when somebody applied it */
const wrongly = (p: Any): string | null => {
  const l = look(p.sh())
  for (const b of l.f?.by ?? []) { const n = (b.where.value ?? b.where.v) as number, was = HID.get(n); if (b.old || !was || !l.cols.has('id')) continue; const now = new Set([...l.recs].filter(([r]) => b.hidden.some(([x, y]: Any) => x <= r && r <= y)).map(([, v]) => v)), there = [...l.recs.values()].filter((v) => was.has(v)); if (there.length !== now.size || there.some((v) => !now.has(v))) return `filter ${n} hid ${[...was]}, and hides ${[...now]} now: ${table(p)}` }
  return null
}
/** null, or what is not where it belongs. (Of a column that somebody put in, and undid when another had typed in it, the header is gone.) */
const wrong = (p: Any): string | null => {
  const s = p.sh(), l = look(s), seen = new Set<string>(), F = l.cols.get('F')
  if (F !== undefined && l.cols.has('id')) for (const [r] of l.recs) { const f = s.cells[A(r, F)]?.f, own = `=${A(r, l.cols.get('id')!)}&`; if (f !== undefined && !f.startsWith(own)) return `${A(r, F)} is ${f}, and should read its own row` }
  for (const [r, rec] of l.recs) { if (seen.has(rec)) return `record ${rec} is there twice`; seen.add(rec); for (const [name, c] of l.cols) { const v = s.cells[A(r, c)]?.v; if (name === 'id' || name === 'F' || v === undefined) continue; const m = /^(r\w+)\|(\w+)#/.exec(String(v)); if (!m || m[1] !== rec || m[2] !== name) return `${A(r, c)} in the row of ${rec}, column ${name}, says ${v}` } }
  const rows = new Set(l.recs.keys())
  for (const [k, x] of Object.entries(s.cells) as Any) { const m = /^([A-Z]+)(\d+)$/.exec(k)!; if (typeof x?.v === 'string' && x.v.includes('|') && !(rows.has(Number(m[2]) - 1) && ([...l.cols.values()].includes(lettersToCol(m[1])) || (!l.cols.has(/\|(\w+)#/.exec(x.v)?.[1] ?? '') && x.v.startsWith(`${l.recs.get(Number(m[2]) - 1)}|`))))) return `${k} says ${x.v} and is in no record` }
  return null
}
const table = (p: Any): string => { const s = p.sh(), l = look(s); return [...l.recs].map(([r]) => [...l.cols.values()].map((c) => s.cells[A(r, c)]?.v ?? '·').join(' ')).join(' / ') }
const people = (n = 3, doc = start()): Any[] => ['ann', 'bob', 'cat'].slice(0, n).map((x) => new Person(x, copy(doc)))
const settle = (ps: Any[]): void => { for (let i = 0; i < 12; i++) { let any = false; for (const p of ps) { const m = p.mail(); if (!m.length) continue; any = true; for (const q of ps) if (q !== p) q.hear(copy(m)) } if (!any) break } asked(ps) }
const same = (ps: Any[], m: string, more: () => unknown = () => true): void => { const w = ps.map(wrong).find(Boolean) ?? ps.map(wrongly).find(Boolean) ?? null, d = ps.slice(1).map((p) => shown(p)).find((x) => x !== shown(ps[0])); const x = more(); ok(!w && !d && x === true, m, w ?? (d ? `copies differ${diff(d, shown(ps[0]))}` : [x, ps.map(table)])) }
const at = (p: Any, rec: string, by: string): unknown => { const s = p.sh(), l = look(s), r = [...l.recs].find(([, v]) => v === rec)?.[0]; return r === undefined ? undefined : s.cells[A(r, l.cols.get(by)!)]?.v }
const ids = (p: Any): string => [...look(p.sh()).recs.values()].join(' ')

if (process.env.ONLY !== 'random') {
  console.log('by hand')
  { const ps = people(2), [a, b] = ps; sort(a, 'B', 'desc'); const v = type(b, 'r2', 'C'); settle(ps); same(ps, 'typed while somebody else sorts: it is in its record', () => at(a, 'r2', 'C') === v || at(a, 'r2', 'C')) }
  { const ps = people(2), [a, b] = ps; const v = type(b, 'r2', 'B'), w = type(b, 'r5', 'D'); sort(a, 'B', 'desc'); settle(ps); same(ps, '…and the other way round', () => (at(b, 'r2', 'B') === v && at(a, 'r5', 'D') === w) || [v, w]) }
  { const ps = people(3), [a, b, c] = ps; sort(a, 'B'); sort(b, 'C', 'desc'); const v = type(c, 'r4', 'D'); settle(ps); same(ps, 'two sort at the same moment, a third types: one order, no value lost', () => at(a, 'r4', 'D') === v && ids(a).split(' ').length === 6) }
  { const ps = people(2), [a, b] = ps, l: Any[] = []; for (const [rec, col] of [['r1', 'B'], ['r3', 'C'], ['r6', 'D'], ['r2', 'B']]) l.push([rec, col, type(b, rec, col)]); sort(a, 'B'); sort(a, 'C', 'desc'); sort(a, 'D'); const x = type(a, 'r5', 'C'); settle(ps); same(ps, 'days alone, and three sorts meanwhile: every value in its record', () => l.every(([r, c, v]) => at(b, r, c) === v) && at(b, 'r5', 'C') === x) }
  { const ps = people(2), [a, b] = ps; const old = at(b, 'r3', 'D'); type(b, 'r3', 'D'); settle(ps); sort(a, 'B', 'desc'); settle(ps); b.store.undo(); settle(ps); same(ps, 'undo of typing after somebody else’s sort: taken back in the record', () => at(a, 'r3', 'D') === old || [old, at(a, 'r3', 'D')]) }
  { const ps = people(2), [a, b] = ps, was = ids(a); sort(a, 'B', 'desc'); const v = type(b, 'r2', 'C'); settle(ps); a.store.undo(); settle(ps); same(ps, 'the sort undone: the order before, and what was typed since', () => ids(b) === was && at(b, 'r2', 'C') === v) }
  { const ps = people(2), [a, b] = ps; sort(a, 'B', 'desc'); hide(b, 'C', (r) => r === 'r2' || r === 'r5'); settle(ps); same(ps, 'filtered while somebody else sorts: the same records are hidden', () => filterOf(a.sh()).by[0].hidden.length > 0) }
  { const ps = people(3), [a, b, c] = ps, r = (p: Any): number => [...look(p.sh()).recs].find(([, v]) => v === 'r3')![0]; sort(a, 'B', 'desc'); settle(ps); for (const p of [b, c]) p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: r(p), count: -1 }); settle(ps); same(ps, 'two delete one record at the same moment: that one is gone, and no other', () => ids(a).split(' ').sort().join() === 'r1,r2,r4,r5,r6' || ids(a)); b.store.undo(); settle(ps); same(ps, '…and one of them undoes it') }
  { const ps = people(2), [a, b] = ps, r = [...look(b.sh()).recs].find(([, v]) => v === 'r3')![0]; sort(a, 'B', 'desc'); b.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: r, count: -1 }); settle(ps); same(ps, 'a record deleted while somebody else sorts: that one goes, and no other', () => ids(a).split(' ').sort().join() === 'r1,r2,r4,r5,r6' || ids(a)); b.store.undo(); settle(ps); same(ps, '…and it is there again', () => ids(a).split(' ').length === 6) }
  { const ps = people(2), [a, b] = ps; sort(a, 'B', 'desc'); b.c([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 3, count: 1 }, { op: 'setCanvasCells', sheet: 's', cells: { A4: { v: 'rnew' }, C4: { v: said('rnew', 'C') } } }]); settle(ps); same(ps, 'a row put in while somebody else sorts: what is written in it stays together', () => ids(a).split(' ').length === 7) }
  { // two delete rows that lie over each other, and one of them sorts
    const ps = people(2), [a, b] = ps, del = (p: Any, at: number, count: number): void => p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at, count: -count }), id = (p: Any, r: number): string => p.sh().cells[A(r, 0)].v
    type(b, 'r4', 'B'); type(b, 'r4', 'B'); const seen = [id(b, 1), id(b, 2)]; del(b, 1, 2); sort(a, 'B', 'desc'); seen.push(id(a, 1)); del(a, 1, 1); settle(ps); same(ps, 'one deletes two rows, another sorts and deletes the first: what they saw in them is gone, and nothing else', () => { const left = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].filter((r) => !seen.includes(r)), now = ids(a).split(' ').sort(); return left.every((r) => now.includes(r)) || [left, now] })
  }
  { // a formula that reads another row says a place, whoever sorts, undoes and sorts again before it is heard of; one that reads its own row goes along
    const F = (p: Any): string => [2, 3, 4, 5, 6, 7].map((r) => `${p.sh().cells[`A${r}`]?.v} ${p.sh().cells[`D${r}`]?.f}`).join(', '), bad: string[] = []; let n = 0
    for (const f of ['=B#', '=SUM(#:#)', '=S!B#', "=SUM(B$2:B#)"]) for (let row = 2; row < 8; row++) for (let to = 2; to < 8; to++) for (const how of ['twice', 'undo', 'undone after']) {
      const ps = people(2), [a, b] = ps, src = f.replace(/#/g, String(to)), rec = a.sh().cells[`A${row}`].v; sort(b, 'B'); if (how === 'twice') sort(b, 'C', 'desc'); if (how === 'undo') b.store.undo()
      if (how === 'undone after') settle(ps); a.c({ op: 'setCanvasCells', sheet: 's', cells: { [`D${row}`]: { f: src } } }); if (how === 'undone after') { settle(ps); b.store.undo() } settle(ps); n++
      const who = how === 'undone after' ? null : [...look(a.sh()).recs].find(([, v]) => v === rec)![0] + 1, is = who === null ? null : a.sh().cells[`D${who}`]?.f, want = f.replace(/#/g, String(to === row && who !== null ? who : to))
      if (F(a) !== F(b) || (who !== null && is !== want)) bad.push(`${src} typed in D${row}, ${how}: ${F(a)} | ${F(b)}, wanted ${want}`)
    }
    ok(!bad.length, `formulas typed while somebody sorts, undoes or sorts again: ${n - bad.length} of ${n} say the same for both, and what was meant`, bad.slice(0, 3))
    const d = start(); d.sheets[0].cells = Object.fromEntries(Object.entries(d.sheets[0].cells).filter(([k]) => k[0] !== 'D')) as Any; for (let r = 2; r < 8; r++) d.sheets[0].cells[`D${r}`] = { v: 1, xlsxV: 1, xlsxF: `=SUM(B${r}*2)`, xlsxArray: `D${r}:D${r}` }
    const ps = people(2, d), [a] = ps; sort(a, 'B', 'desc'); settle(ps); ok(shown(ps[0]) === shown(ps[1]) && [2, 3, 4, 5, 6, 7].every((r) => a.sh().cells[`D${r}`].xlsxArray === `D${r}:D${r}`), 'the range of an Excel array formula goes with its row')
  }
  { // a formula that said another row, in a cell that lies in that row by now: what is typed there anew means its own row, and a colour changes nothing
    const D = (p: Any): string => [2, 3, 4, 5, 6, 7].map((r) => p.sh().cells[`D${r}`]?.f ?? '·').join(' '), fill = (p: Any): void => p.c({ op: 'setCanvasCells', sheet: 's', cells: Object.fromEntries([2, 3, 4, 5, 6, 7].map((r) => [`D${r}`, { f: `=B${r}*2` }])) }), own = '=B2*2 =B3*2 =B4*2 =B5*2 =B6*2 =B7*2', bad: string[] = []
    for (const who of [0, 1]) for (const way of ['typed over', 'cleared first', 'after an undo', 'coloured']) {
      const ps = people(2), [a, b] = ps; let at = 0
      if (way === 'after an undo') { const home = a.sh().cells.A2.v; sort(a, 'B'); settle(ps); at = [...look(b.sh()).recs].find(([, v]) => v === home)![0] + 1; b.c({ op: 'setCanvasCells', sheet: 's', cells: { [`D${at}`]: { f: '=B2' } } }); settle(ps); a.store.undo(); settle(ps); at = 2 }
      else { const to = [2, 3, 4, 5, 6, 7].find((r) => { const p = people(1)[0], v = p.sh().cells.A2.v; sort(p, 'B'); return p.sh().cells[`A${r}`].v === v })!; a.c({ op: 'setCanvasCells', sheet: 's', cells: { D2: { f: `=B${to}` } } }); sort(b, 'B'); settle(ps); at = to }
      const said = a.sh().cells[`D${at}`].f, p = ps[who]
      if (way === 'cleared first') { p.c({ op: 'setCanvasCells', sheet: 's', cells: { [`D${at}`]: null } }); settle(ps) }
      if (way === 'coloured') p.c({ op: 'setCanvasCells', sheet: 's', cells: { [`D${at}`]: { ...p.sh().cells[`D${at}`], bold: true } } }); else fill(p)
      settle(ps); sort(a, 'C', 'desc'); settle(ps); sort(b, 'B', 'desc'); settle(ps)
      if (D(a) !== D(b) || (way === 'coloured' ? !D(a).split(' ').includes(said) : D(a) !== own)) bad.push(`${way} by ${who}, it said ${said}: ${D(a)} | ${D(b)}`)
    }
    ok(!bad.length, 'typed anew over a formula that read another row: it reads its own; coloured only, it still reads the other', bad)
  }
  { // what no dash writes: nothing, and quickly
    const { readLines, Lines } = await import('../dash/src/sync/lines.ts') as Any, { validOp } = await import('../dash/src/sync/crdt.ts') as Any, g = (rows: Any, recs: Any): Any => [1, 'x', [[0, 3, rows, recs]]]
    ok([g([[1, 2]], [1, 1]), g([[1, 2]], [1, 9]), g([[0, 1e12]], [[0, 1e12]]), g('ab', 'cd'), [1, 'x', [['__proto__', 3, [[1, 2]], [2, 1]]]]].every((o) => !readLines({ o })) && !validOp({ op: 'srt', a: 'q', s: 1, l: 2, sh: 's', v: [[0, 3, [[1, 2]], [2, 2]]] }) && validOp({ op: 'srt', a: 'q', s: 1, l: 2, sh: 's', v: [[0, 3, [[1, 2]], [2, 1]]] }), 'an order with a record in two rows, in none, or without end is none')
    const t = performance.now(), j = readLines({ r: { del: [[0, 200_000, 5, 'x']] }, d: Array.from({ length: 200_000 }, (_, i) => [i, 5, 'x', [[0, 5, i + 1]]]) }), n = new Lines().having('s', j).seats('s').groups.length, ms = Math.round(performance.now() - t); ok(n === 1 && ms < 5_000, `200,000 deletes of which each means the next record: ${ms} ms`, [n, ms])
    const both = (l: Any[]): string => JSON.stringify(new Lines().having('s', readLines({ r: { del: [[1, 1, 5, 'x'], [2, 1, 5, 'y']] }, d: l })).seats('s').groups.map((x: Any) => [x.c, [...x.from]])), l = [[1, 5, 'x', [[0, 5, 3]]], [2, 5, 'y', [[2, 3, 4]]]]; ok(both(l) === both([...l].reverse()), 'deletes that mean records in other columns: the same, whichever was heard of first', [both(l), both([...l].reverse())])
  }
  { // an edit of 90 characters that names a million rows in 200 columns
    const { validOp } = await import('../dash/src/sync/crdt.ts') as Any, p = people(1)[0], op = { op: 'srt', a: 'zed', s: 1, l: 9, sh: 's', v: [[0, 199, [[1, 1_000_000]], [[2, 999_999], 1]]] }, t = performance.now(); const good = validOp(op); p.hear([op]); const ms = Math.round(performance.now() - t); ok(good && ms < 8_000, `a sort of every row in 200 columns: ${ms} ms`, [good, ms])
  }
  { const N = 12_000, ps = people(2, start(N)), [a, b] = ps; sort(a, 'B', 'desc'); b.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -(N - 100) }); settle(ps); const l = ids(a).split(' '); ok(l.length === 100 && l.every((r) => Number(r.slice(1)) > N - 100) && shown(a) === shown(b) && !wrong(a), `${N} records sorted while somebody deletes all but the last hundred: these are what is left`, [l.length, l.slice(0, 5), wrong(a), failed[0]]) }
  { const ps = people(2), [a, b] = ps; for (let i = 0; i < 50; i++) sort(a, 'BCD'[i % 3], i % 2 ? 'asc' : 'desc'); settle(ps); type(b, 'r1', 'B'); settle(ps); const one = people(1)[0]; sort(one, 'B', 'desc'); const n = JSON.stringify(a.sync.toJSON()).length, m = JSON.stringify(one.sync.toJSON()).length; same(ps, `fifty sorts one after another: a state of ${n} characters, after one ${m}`, () => n < m + 700 || [n, m]) }
}

// --- anything, in any order ----------------------------------------------------------------
if (process.env.ONLY !== 'hand') {
  const RUNS = Number(process.env.RUNS ?? 300), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  const KINDS = ['type', 'type', 'type', 'type', 'type', 'clear', 'sort', 'sort', 'sort', 'undo', 'undo', 'redo', 'in', 'del', 'colin', 'coldel', 'hear', 'hear', 'hear', 'hear', 'reopen', 'merge', 'hide', 'hide', 'dels', 'ref']
  const play = (acts: Any[]): string | null => {
    uid = 100; failed.length = 0; HID.clear()
    // what has to be there in the end, as far as nothing is undone: the last word on each cell, by its record
    const last = new Map<string, { l: number; a: string; v: unknown }>(), dead = new Set<string>(), calm = !acts.some((a) => ['undo', 'redo', 'coldel'].includes(a.k)), f = acts.some((a) => a.x === 7), refs = f && acts.some((a) => a.k === 'ref')
    const note = (p: Any, rec: string, col: string, v: unknown): void => { const k = `${rec} ${col}`, h = last.get(k), l = p.sync.lamport; if (!h || l > h.l || (l === h.l && p.name > h.a)) last.set(k, { l, a: p.name, v }) }
    const ps = people(3, start(6, f)), box: Any[][][] = [[], [], []], send = (i: number): void => { const m = ps[i].mail(); if (m.length) box.forEach((b, j) => { if (j !== i) b.push(m) }) }
    try {
      for (const { k, i, x, y, n } of acts) {
        const p = ps[i], s = p.sh(), l = look(s), recs = [...l.recs.values()], cols = [...l.cols.keys()].filter((c) => c !== 'id' && c !== 'F'), rec = recs[x % (recs.length || 1)], col = cols[y % (cols.length || 1)]
        if (k === 'type' && rec && col) { const v = type(p, rec, col); if (v) note(p, rec, col, v) }
        else if (k === 'clear' && rec && col) { const c = A([...l.recs].find(([, v]) => v === rec)![0], l.cols.get(col)!); if (s.cells[c]) { p.c({ op: 'setCanvasCells', sheet: 's', cells: { [c]: null } }); note(p, rec, col, undefined) } }
        else if (k === 'sort' && col) sort(p, col, y % 2 ? 'asc' : 'desc')
        else if (k === 'dels' && recs.length > 3 && l.recs.has(1 + (x % 3)) && l.recs.has(2 + (x % 3))) { const r = 1 + (x % 3); dead.add(l.recs.get(r)!); dead.add(l.recs.get(r + 1)!); p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: r, count: -2 }) }
        else if (k === 'ref' && refs && l.cols.has('F')) { const c = l.cols.get('F')!, r = [...l.recs.keys()][x % recs.length]; if (r !== undefined) p.c({ op: 'setCanvasCells', sheet: 's', cells: { [A(r, c)]: { f: [`=B${2 + y}`, `=SUM(${2 + y}:${2 + y})`, `=S!B${2 + y}+A${r + 1}`][n % 3] } } }) }
        else if (k === 'hide' && col) hide(p, col, (v) => (v.charCodeAt(v.length - 1) + x) % 3 > 0)
        else if (k === 'undo') p.store.undo(); else if (k === 'redo') p.store.redo()
        // (a new record says who it is in the same step)
        else if (k === 'in' && l.f && l.cols.has('id')) { const r = l.f.r0 + 1 + (x % Math.max(1, l.end - l.f.r0)), name = `rn${n}`; p.c([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: r, count: 1 }, { op: 'setCanvasCells', sheet: 's', cells: { [A(r, l.cols.get('id')!)]: { v: name } } }]) }
        else if (k === 'del' && recs.length > 2) { dead.add(rec); p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: [...l.recs].find(([, v]) => v === rec)![0], count: -1 }) }
        else if (k === 'colin' && l.f && l.f.c1 > l.f.c0) { const c = l.f.c0 + 1 + (y % (l.f.c1 - l.f.c0)); p.c([{ op: 'shiftCanvas', sheet: 's', axis: 'col', at: c, count: 1 }, { op: 'setCanvasCells', sheet: 's', cells: { [A(l.f.r0, c)]: { v: `N${n}` } } }]) }
        else if (k === 'coldel' && cols.length > 1 && col) p.c({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: l.cols.get(col)!, count: -1 })
        else if (k === 'hear') { const m = box[i].shift(); if (m) p.hear(copy(m)) }
        else if (k === 'merge') p.merge(ps[(i + 1 + (x % 2)) % 3])
        else if (k === 'reopen') { send(i); ps[i] = p.reopen(p.name) }
        send(i)
      }
      for (let q = 0; box.some((b) => b.length); q++) { if (q > 4000) return 'they never stop'; const m = box[q % 3].shift(); if (m) { ps[q % 3].hear(copy(m)); send(q % 3) } }
      asked(ps); for (let i = 0; i < 3; i++) send(i); for (let q = 0; box.some((b) => b.length) && q < 4000; q++) { const m = box[q % 3].shift(); if (m) { ps[q % 3].hear(copy(m)); send(q % 3) } }
      if (failed.length) return `an edit threw: ${failed[0]}`
      const l = ps.map((p) => shown(p)), j = l.findIndex((x) => x !== l[0]); if (j > 0) return `copies differ${diff(l[j], l[0])}`
      // (a list with such a formula may be sorted by writing its cells, where the later edit of a cell stands)
      if (refs) return null
      const w = ps.map(wrong).find(Boolean) ?? ps.map(wrongly).find(Boolean)
      if (w) return w
      const there = new Set(look(ps[0].sh()).recs.values()), away = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].find((r) => !dead.has(r) && !there.has(r))
      if (away && look(ps[0].sh()).cols.has('id')) return `record ${away} is gone, and nobody deleted it: ${table(ps[0])}`
      if (calm) for (const [k, h] of last) { const [rec, col] = k.split(' '); if (there.has(rec) && at(ps[0], rec, col) !== h.v) return `${k} says ${at(ps[0], rec, col)}, and the last that was typed is ${h.v}` }
      return null
    } catch (e) { return `THREW ${String((e as Error).stack).slice(0, 500)}` }
  }
  let sorted = 0
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    const d = dice(seed), away = d.R() < 0.4 ? d.I(3) : -1; let acts: Any[] = Array.from({ length: 6 + d.I(16) }, (_, n) => ({ k: KINDS[d.I(KINDS.length)], i: d.I(3), x: d.I(8), y: d.I(6), n })).filter((a: Any) => !(a.i === away && ['hear', 'merge'].includes(a.k))); if (acts.some((a) => a.k === 'sort')) sorted++
    let why = play(acts)
    if (!why) continue
    if (bad.length < 3) for (let more = true; more;) { more = false; for (let i = 0; i < acts.length; i++) { const l = acts.filter((_, j) => j !== i), w = play(l); if (w && w.slice(0, 8) === why!.slice(0, 8)) { acts = l; why = w; more = true; break } } }
    bad.push(`${seed}: ${acts.map((x) => `${'abc'[x.i]}:${x.k}${x.x}${x.y}`).join(' ')}  ${why!.slice(0, 420)}`)
  }
  ok(!bad.length, `in any order: ${RUNS - bad.length} of ${RUNS} end the same, with every value in its record (${sorted} of them with a sort)`, bad.slice(0, 4).join('\n        '))
}
void colToLetters
if (process.env.ONLY !== 'hand') { // a crash backup: what somebody did alone, given back as edits while others went on
  const RUNS = Math.ceil(Number(process.env.RUNS ?? 300) / 3), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  let none = 0
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    uid = 100; failed.length = 0; HID.clear()
    const d = dice(seed), base = start(6, seed % 3 === 0), [w, x, y] = people(3, base), did: string[] = []
    const act = (p: Any, k: string): void => { const l = look(p.sh()), recs = [...l.recs.values()], rec = recs[d.I(recs.length)], col = 'BC'[d.I(2)]; did.push(`${p.name}:${k} ${rec} ${col}`); if (k === 'type') type(p, rec, col); else if (k === 'sort') sort(p, col, d.R() < 0.5 ? 'asc' : 'desc'); else if (k === 'hide') hide(p, col, (v) => v.charCodeAt(1) % 2 > 0); else if (k === 'undo') p.store.undo(); else if (recs.length > 3) p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: [...l.recs].find(([, v]) => v === rec)![0], count: -1 }) }
    try {
      for (let i = 0; i < 3 + d.I(5); i++) act(w, ['type', 'sort', 'sort', 'del', 'hide', 'undo'][d.I(6)])
      for (let i = 0; i < d.I(4); i++) act(x, ['type', 'type', 'sort', 'del'][d.I(4)])
      const ops = mintDiff(copy(base), null, 1, copy(w.store.doc))
      if (!ops) { none++; bad.push(`${seed}: no edits from the backup: ${did.join(', ')}`); continue }
      const m = x.mail(); if (d.R() < 0.5) { y.hear(copy(ops)); y.hear(m); x.hear(ops) } else { y.hear(m); y.hear(copy(ops)); x.hear(ops) }
      settle([x, y])
      const why = failed[0] ?? wrong(x) ?? wrongly(x) ?? (shown(x) !== shown(y) ? `copies differ${diff(shown(x), shown(y))}` : null)
      if (why) bad.push(`${seed}: ${did.join(', ')}  ${String(why).slice(0, 500)}`)
    } catch (e) { bad.push(`${seed}: ${did.join(', ')} THREW ${String((e as Error).stack).slice(0, 400)}`) }
  }
  ok(!bad.length, `a crash backup with sorts in it: ${RUNS - bad.length} of ${RUNS} given back, every value in its record`, bad.slice(0, 4).join('\n        '))
}
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
