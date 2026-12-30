#!/usr/bin/env node
// A TEXT THAT A CHANGE OF TYPE WRITES IS READ BY THE TYPE THAT ITS COLUMN HAS NOW (docs/dash-collab.md §6.9d).
//
//   node scripts/test-dash-number-texts.ts
//
// Six times in three days another order of two people's changes of a type left "2" among numbers, where a sum passes it over.
// Whoever makes 2 a text writes "2" and nothing else, so that spelling is the number wherever the column is one of numbers:
// from the moment a workbook is opened, alone or together, and whatever a note on the wire says. Another spelling (`007`) can be meant.

import { Win, copy, sharedBook } from './lib/dash-live-room.ts'
const { Store, setColumnType } = await import('../dash/src/store.ts') as any
const { readAs } = await import('../dash/src/cellprops.ts') as any
const { parseDoc } = await import('../dash/src/model.ts') as any
const { readBack } = await import('../dash/src/import.ts') as any
const { asWritten = (v: unknown): unknown => v, wordOf = String } = await import('../dash/src/sync/value.ts') as any
let checks = 0, failures = 0
const js = JSON.stringify, ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${js(more).slice(0, 900)}`}`) }

console.log('what a type writes, it reads')
const EDGES: Record<string, unknown[]> = {
  number: [0, 2, -2.5, 0.1 + 0.2, 1234, 1.234, 1234567.891, 1e21, 1e-7, 5e-324, 1.7976931348623157e308, 2 ** 53 - 1, 12345678901234567890],
  money: [0, 9.99, -1200.5, 1e21, 0.1 + 0.2], percent: [0, 0.12, 1, 0.055, -0.5, 0.1 + 0.2, 1e-7], bool: [true, false],
}
for (const [type, l] of Object.entries(EDGES)) ok(l.every((v) => asWritten(wordOf(v), { type }) === v), `${type}: ${l.map(wordOf).join(' ')}`, l.map((v) => asWritten(wordOf(v), { type })))
ok(asWritten(wordOf(-0), { type: 'number' }) === 0, 'number: -0 is 0, as in a file')
ok(['2024-03-01', '2024-03-01T10:30', '0099-01-01'].every((v) => asWritten(v, { type: 'date' }) === v), 'date: a day is its own text')
ok(wordOf(true) === 'true' && wordOf(false) === 'false', 'yes and no are written `true` and `false`, whatever language dash speaks')
const MEANT = ['007', '02134', '1,200.5', '$3', '5%', ' 2', '2.0', '+2', '1e3', 'NaN', 'Infinity', '٣', 'x', '']
ok(MEANT.every((w) => asWritten(w, { type: 'number' }) === w), 'another spelling is left as it is', MEANT.map((w) => asWritten(w, { type: 'number' })))
ok(['yes', 'True', '1', 'oui', '✓'].every((w) => asWritten(w, { type: 'bool' }) === w), '…among checkboxes too')
ok(['text', 'enum', 'date'].every((type) => ['2', 'true', '0.12'].every((w) => asWritten(w, { type }) === w)) && ['link', 'multi'].every((kind) => asWritten('2', { type: 'number', kind }) === '2'), 'and in a column of text, choices, links or days every text is')

console.log('\nfrom the beginning, and alone too')
const book = (cols: any[], data: any, more: any = {}): any => ({ format: 'bento/dash', version: 1, docId: 'a', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 'o', name: 'O', kind: 'table', columns: cols, rids: [[1, 4]], nextRid: 5, steps: [], data }], ...more })
const read = (d: any): unknown[] => (d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v)
{
  const cols = [{ id: 'n', name: 'N', type: 'number' }, { id: 'm', name: 'M', type: 'money' }, { id: 'b', name: 'B', type: 'bool' }, { id: 'zip', name: 'Zip', type: 'text' }, { id: 'l', name: 'L', type: 'number', kind: 'link', to: 'o' }]
  const data = { n: { enc: 'raw', v: [1, '2', '007', null] }, m: { enc: 'dict', dict: ['9.99', 'n/a'], idx: [0, 1, 0, null] }, b: { enc: 'raw', v: [true, 'false', 'x', null] }, zip: { enc: 'raw', v: ['12345', '02134', '90210', '2'] }, l: { enc: 'raw', v: [[1], '2', null, null] } }
  const want = { n: [1, 2, '007', null], m: [9.99, 'n/a', 9.99, null], b: [true, false, 'x', null], zip: ['12345', '02134', '90210', '2'], l: [[1], '2', null, null] }
  const all = (doc: any): any => Object.fromEntries(Object.entries(doc.sheets[0].data).map(([k, d]) => [k, read(d)]))
  const r = parseDoc(js(book(cols, data)))
  ok(js(all(r.doc)) === js(want) && !r.repairs.length, 'a file is opened: its numbers written as text are numbers; codes in a column of text, and links, are as they were', [all(r.doc), r.repairs])
  const cold = parseDoc(js(book(cols, data, { policy: 'one-of-later' })))
  ok(js(all(cold.doc)) === js(Object.fromEntries(Object.entries(data).map(([k, d]) => [k, read(d)]))), 'a file of a later dash is left alone')
  const clean = book(cols, Object.fromEntries(Object.entries(want).map(([k, v]) => [k, { enc: 'raw', v }]))), text = js(clean.sheets)
  ok(js(parseDoc(js(clean)).doc.sheets) === text, 'and where there is none, nothing is written anew')
  const s = new Store(parseDoc(js(clean)).doc), n = (): unknown[] => read(s.doc.sheets[0].data.n)
  s.commit({ op: 'setCells', sheet: 'o', col: 'n', rids: [1, 3], v: ['5', '008'] }); ok(js(n()) === js([5, 2, '008', null]), 'written by a script: the same', n()); s.undo(); ok(js(n()) === js(want.n), '…and undone', n())
  s.commit({ op: 'insertRows', sheet: 'o', rids: [5], at: [0], values: { n: ['7'], zip: ['7'] } }); ok(n()[0] === 7 && read(s.doc.sheets[0].data.zip)[0] === '7', 'a new row: the same', n())
  s.commit({ op: 'addColumn', sheet: 'o', at: 0, column: { id: 'q', name: 'Q', type: 'number' }, data: { enc: 'raw', v: ['1', 2, 'x', null, '4'] } }); ok(js(read(s.doc.sheets[0].data.q)) === js([1, 2, 'x', null, 4]), 'a new column: the same', read(s.doc.sheets[0].data.q))
  s.commit({ op: 'setSheet', id: 'o2', sheet: { ...copy(clean.sheets[0]), id: 'o2', name: 'O2', data: copy(data) } }); ok(js(all({ sheets: [s.doc.sheets.find((x: any) => x.id === 'o2')] })) === js(want), 'a new tab: the same')
}

const F: any = await sharedBook(); F.sheets = F.sheets.filter((s: any) => s.id === 't')
const own = (w: any): any[] => copy(w.session.log.filter((o: any) => o.a === w.session.actor)), T = (w: any): any => w.doc.sheets[0]
const real = Math.random
/** two windows; `first`: whose name is the lesser */
const pair = (f: any, first: number): any[] => { const l = [0, 1].map((i) => { let k = 0; Math.random = () => ((i === first ? 0.1 : 0.7) + (++k % 7) / 100); return new Win(copy(f)) }); Math.random = real; return l }
const post = (): ((x: any, y: any) => void) => { const at = new Map<any, number>(); return (x, y) => { const l = own(x), from = at.get(x) ?? 0; at.set(x, l.length); y.session.applyRemote(l.slice(from)) } }

console.log('\nwhoever comes, a sum stays')
{
  const f = copy(F); T({ doc: f }).columns[1].type = 'number'; T({ doc: f }).data.b = { enc: 'raw', v: ['1', 2, '007', '4'] }
  const opened = parseDoc(js(f)).doc, [A, B] = pair(opened, 0), alone = js(read(T(A).data.b)), give = post()
  A.commit({ op: 'setTitle', title: 'x' }); B.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: ['y'] }); give(A, B); give(B, A)
  const z = copy(B.session.snapshot()); A.session.applySnapshot(z.doc, z.state)
  ok(alone === js([1, 2, '007', 4]) && [A, B].every((w) => js(read(T(w).data.b)) === alone), 'the values are the same alone, and with a colleague', [alone, read(T(A).data.b), read(T(B).data.b)]); A.close(); B.close()
}

console.log('\na wrong note on the wire does no harm')
for (const [type, words, is] of [['number', ['1', '2.5', '1e+21', '-3'], [1, 2.5, 1e21, -3]], ['money', ['9.99', '0', '3', '4'], [9.99, 0, 3, 4]], ['percent', ['0.12', '1', '0', '0.5'], [0.12, 1, 0, 0.5]], ['bool', ['true', 'false', 'true', 'true'], [true, false, true, true]]] as Array<[string, string[], unknown[]]>) {
  const f = copy(F); T({ doc: f }).columns[1].type = type; T({ doc: f }).data.b = { enc: 'raw', v: is.map(() => null) }
  const [A, B] = pair(f, 0), op = { a: 'zz', s: 1, l: 5, op: 'cell', sh: 't', col: 'b', rids: [1, 2, 3, 4], v: words, in: { b: type } }
  A.session.applyRemote([copy(op)]); const by = js(read(T(A).data.b)); const z = copy(A.session.snapshot()); B.session.applySnapshot(z.doc, z.state)
  const C: any = new Win(copy(A.file()))
  ok([by, js(read(T(B).data.b)), js(read(T(C).data.b))].every((x) => x === js(is)), `${type}: ${words.join(' ')}, said to be meant as text: read by an edit, by a state and in a file`, [by, read(T(B).data.b), read(T(C).data.b)])
  for (const w of [A, B, C]) w.close()
}

console.log('\ntwo people give one column two types, and one of them takes it back')
const TO = ['text', 'number', 'money', 'percent', 'bool', 'date', 'enum'], FROM: Record<string, unknown[]> = { number: [2, 3, 4, 5], money: [2, 3.5, 4, 5], percent: [0.12, 0.5, 1, 0.07], bool: [true, false, true, false], text: ['1', '2', '3', '4'] }
for (const [type, v] of Object.entries(FROM)) for (const seen of [true, false]) {
  let ways = 0; const apart: string[] = [], texts: string[] = []
  for (const x of TO) for (const y of TO) for (const first of [0, 1]) for (const heard of [false, true]) for (const back of ['the one', 'the other', 'both']) for (const again of [false, true]) {
    if (x === type || y === type) continue
    const f = copy(F), c = T({ doc: f }).columns[1]; c.type = type; if (seen) c.seen = type; T({ doc: f }).data.b = { enc: 'raw', v }
    const [A, B] = pair(f, first), give = post(), both = (): void => { for (let i = 0; i < 3; i++) { give(A, B); give(B, A) } }, to = (w: any, t: string): void => { setColumnType(w.store, 't', 'b', t, () => {}, readAs) }
    to(A, x); if (heard) give(A, B); to(B, y); both()
    if (back !== 'the other') A.store.undo(); if (back !== 'the one') B.store.undo(); if (again) { if (back !== 'the other') A.store.redo(); if (back !== 'the one') B.store.redo() } both(); ways++
    const s = (w: any): string => `${T(w).columns[1].type} ${js(read(T(w).data.b))}`, is = T(A).columns[1].type, what = `the one ${x}, the other ${y}${heard ? ' after it' : ''}, ${back} back${again ? ' and again' : ''}: ${s(A)}`
    if (s(A) !== s(B)) apart.push(`${what} | ${s(B)}`)
    if (['number', 'money', 'percent', 'bool'].includes(is) && read(T(A).data.b).some((w) => typeof w === 'string' && String(readBack(w, is)) === w && readBack(w, is) !== w)) texts.push(what)
    A.close(); B.close()
  }
  ok(!apart.length && !texts.length, `${type}${seen ? ', guessed' : ''}: ${ways} ways, the same for both and no number is a text`, { texts: texts.length, apart: apart.length, such: [...texts.slice(0, 3), ...apart.slice(0, 3)] })
}

console.log('\none gives a column a type while the other writes into it')
for (const guess of [true, false]) {
  let ways = 0; const apart: string[] = []
  for (const type of ['number', 'money', 'percent', 'bool', 'date', 'text']) for (const to of TO) for (const v of [2, '2', '001', 'x', true, '1,200.5', '2024-05-06']) for (const first of [0, 1]) {
    const f = copy(F), c = T({ doc: f }).columns[1]; c.type = type; if (guess) c.seen = type
    T({ doc: f }).data.b = { enc: 'raw', v: FROM[type] ?? ['2024-03-01', '2024-03-02', '2024-03-03', '2024-03-04'] }
    const [A, B] = pair(f, first), C: any = new Win(copy(f)), D: any = new Win(copy(f)); ways++
    setColumnType(A.store, 't', 'b', to, () => {}, readAs); B.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [3], v: [v] })
    const a = own(A), b = own(B); A.session.applyRemote(copy(b)); B.session.applyRemote(copy(a))
    for (let i = 0, n = [a.length, b.length]; i < 2; i++) { const x = own(A).slice(n[0]), y = own(B).slice(n[1]); n[0] += x.length; n[1] += y.length; A.session.applyRemote(copy(y)); B.session.applyRemote(copy(x)) } // (what the one puts back on hearing the other)
    C.session.applyRemote(copy([...own(B), ...own(A)])); const z = copy(B.session.snapshot()); D.session.applySnapshot(z.doc, z.state)
    const E: any = new Win(copy(A.file())), l = [A, B, C, D, E].map((w) => `${T(w).columns[1].type} ${js(read(T(w).data.b))}`)
    if (new Set(l).size > 1) apart.push(`${type} to ${to}, ${js(v)}: ${[...new Set(l)].join(' | ')}`)
    for (const w of [A, B, C, D, E]) w.close()
  }
  ok(!apart.length, `${guess ? 'guessed' : 'chosen'}: ${ways} ways, the same for both, by edits, by a state and in a file`, [apart.length, ...apart.slice(0, 3)])
}
console.log(`\n${failures ? `FAILED ${failures} of` : 'ok:'} ${checks} checks`)
process.exit(failures ? 1 : 0)
