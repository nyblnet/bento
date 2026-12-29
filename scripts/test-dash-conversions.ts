#!/usr/bin/env node
// What a column's values become when its type or kind is chosen from the menu: every pair, written by hand.
//
//   node scripts/test-dash-conversions.ts
//
// Two copies that agree can both be wrong, and so can a store with sync and one without: a column of numbers made
// "Multiple select" showed nothing at all, the same for everybody. So this table is not made by the code. `=` is what
// was there; `no` is a refusal, which says why and changes nothing. After each: undo gives the start again, and redo the
// same as before; with sync, without it, and for a colleague.

import { Person, Store, copy, type Any } from './lib/dash-people.ts'
const { kindPatches } = await import('../dash/src/kinds.ts') as Any
const { setColumnType, applyPatch } = await import('../dash/src/store.ts') as Any
const { readAs } = await import('../dash/src/cellprops.ts') as Any
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${JSON.stringify(more)}`}`) }

const no = 'no', same = '=', _ = null, none = [_, _, _, _, _]
const TYPES = ['text', 'number', 'money', 'percent', 'date', 'bool'], KINDS = ['plain', 'link', 'multi', 'url', 'email', 'phone', 'rating', 'duration', 'lookup', 'rollup']
type Want = Any[] | '=' | 'no'
// Clients are Ada (1), Bo (2) and Cy (3). A record is a number, a choice is text in a list.
const T: Array<[string, string, Any, Any[], Record<string, Want>]> = [
  ['words', 'text', {}, ['Ada', 'Bo, Cy', 'x', '007', 'yes'], { number: no, money: no, percent: no, date: no, bool: no,
    link: [[1], [2, 3], 'x', '007', 'yes'], multi: [['Ada'], ['Bo', 'Cy'], ['x'], ['007'], ['yes']], url: same, email: same, phone: same, rating: no, duration: no }],
  ['numbers as text', 'text', {}, ['1', '2.5', '1,200.50', '12%', '007'], { number: [1, 2.5, 1200.5, 0.12, 7], money: [1, 2.5, 1200.5, 0.12, 7], percent: [1, 2.5, 1200.5, 0.12, 7], date: no, bool: no,
    link: same, multi: [['1'], ['2.5'], ['1', '200.50'], ['12%'], ['007']], url: same, email: same, phone: same, rating: [1, 2.5, 1200.5, 0.12, 7], duration: [1, 2.5, 1200.5, 0.12, 7] }],
  ['days as text', 'text', {}, ['2024-05-06', '2024-12-31', '2025-01-01', '2023-02-28', '1999-12-31'], { number: no, money: no, percent: no, date: same, bool: no,
    link: same, multi: [['2024-05-06'], ['2024-12-31'], ['2025-01-01'], ['2023-02-28'], ['1999-12-31']], url: same, email: same, phone: same, rating: no, duration: no }],
  ['yes and no as text', 'text', {}, ['yes', 'no', 'true', 'false', 'yes'], { number: no, money: no, percent: no, date: no, bool: [true, false, true, false, true],
    link: same, multi: [['yes'], ['no'], ['true'], ['false'], ['yes']], url: same, email: same, phone: same, rating: no, duration: no }],
  ['numbers', 'number', {}, [2, 1.5, 0, -3, 1200], { text: ['2', '1.5', '0', '-3', '1200'], money: same, percent: same, date: no, bool: no,
    link: ['2', '1.5', '0', '-3', '1200'], multi: [['2'], ['1.5'], ['0'], ['-3'], ['1200']], url: ['2', '1.5', '0', '-3', '1200'], email: ['2', '1.5', '0', '-3', '1200'], phone: ['2', '1.5', '0', '-3', '1200'], rating: same, duration: same }],
  ['money', 'money', {}, [9.99, 1200.5, 0, -3, 2], { text: ['9.99', '1200.5', '0', '-3', '2'], number: same, percent: same, date: no, bool: no,
    link: ['9.99', '1200.5', '0', '-3', '2'], multi: [['9.99'], ['1200.5'], ['0'], ['-3'], ['2']], url: ['9.99', '1200.5', '0', '-3', '2'], email: ['9.99', '1200.5', '0', '-3', '2'], phone: ['9.99', '1200.5', '0', '-3', '2'], rating: same, duration: same }],
  ['percents', 'percent', {}, [0.12, 1, 0, 0.055, -0.5], { text: ['0.12', '1', '0', '0.055', '-0.5'], number: same, money: same, date: no, bool: no,
    link: ['0.12', '1', '0', '0.055', '-0.5'], multi: [['0.12'], ['1'], ['0'], ['0.055'], ['-0.5']], url: ['0.12', '1', '0', '0.055', '-0.5'], email: ['0.12', '1', '0', '0.055', '-0.5'], phone: ['0.12', '1', '0', '0.055', '-0.5'], rating: same, duration: same }],
  ['dates', 'date', {}, ['2024-05-06', '2024-05-06T10:30', '2025-01-01', '1999-12-31', '2024-02-29'], { text: same, number: no, money: no, percent: no, bool: no,
    link: same, multi: [['2024-05-06'], ['2024-05-06T10:30'], ['2025-01-01'], ['1999-12-31'], ['2024-02-29']], url: same, email: same, phone: same, rating: no, duration: no }],
  ['checkboxes', 'bool', {}, [true, false, true, true, false], { text: ['true', 'false', 'true', 'true', 'false'], number: no, money: no, percent: no, date: no,
    link: ['true', 'false', 'true', 'true', 'false'], multi: [['true'], ['false'], ['true'], ['true'], ['false']], url: ['true', 'false', 'true', 'true', 'false'], email: ['true', 'false', 'true', 'true', 'false'], phone: ['true', 'false', 'true', 'true', 'false'], rating: no, duration: no }],
  // (record 9 is no client's: it has no name)
  ['links', 'text', { kind: 'link', to: 'cl' }, [[1], [2, 3], [3, 1], [9], []], { plain: ['Ada', 'Bo, Cy', 'Cy, Ada', _, _], multi: [['Ada'], ['Bo', 'Cy'], ['Cy', 'Ada'], _, _],
    url: ['Ada', 'Bo, Cy', 'Cy, Ada', _, _], email: ['Ada', 'Bo, Cy', 'Cy, Ada', _, _], phone: ['Ada', 'Bo, Cy', 'Cy, Ada', _, _], rating: no, duration: no }],
  ['choices', 'text', { kind: 'multi', options: ['Ada', 'Bo', 'Cy', 'x', '007'] }, [['Ada'], ['Bo', 'Cy'], ['x'], ['007'], []], { plain: ['Ada', 'Bo, Cy', 'x', '007', _], link: [[1], [2, 3], 'x', '007', _],
    url: ['Ada', 'Bo, Cy', 'x', '007', _], email: ['Ada', 'Bo, Cy', 'x', '007', _], phone: ['Ada', 'Bo, Cy', 'x', '007', _], rating: no, duration: no }],
  ['choices that are numbers', 'text', { kind: 'multi', options: ['1', '2'] }, [['1'], ['2'], _, ['1'], ['2']], { plain: ['1', '2', _, '1', '2'], link: ['1', '2', _, '1', '2'], url: ['1', '2', _, '1', '2'], email: ['1', '2', _, '1', '2'], phone: ['1', '2', _, '1', '2'], rating: [1, 2, _, 1, 2], duration: [1, 2, _, 1, 2] }],
  // (two people chose links and money, or choices and numbers, at one moment: made anything else it is a column of text first)
  ['links in a column of money', 'money', { kind: 'link', to: 'cl' }, [[1], '2', '1,200.5', [2, 3], _], { plain: ['Ada', '2', '1,200.5', 'Bo, Cy', _], multi: [['Ada'], ['2'], ['1', '200.5'], ['Bo', 'Cy'], _], url: ['Ada', '2', '1,200.5', 'Bo, Cy', _], email: ['Ada', '2', '1,200.5', 'Bo, Cy', _], phone: ['Ada', '2', '1,200.5', 'Bo, Cy', _], rating: no, duration: no }],
  ['numbers that were made links, in a column of money', 'money', { kind: 'link', to: 'cl' }, ['2', '1.5', _, '-3', '1200'], { plain: same, multi: [['2'], ['1.5'], _, ['-3'], ['1200']], url: same, email: same, phone: same, rating: [2, 1.5, _, -3, 1200], duration: [2, 1.5, _, -3, 1200] }],
  ['choices in a column of numbers', 'number', { kind: 'multi', options: ['1', '2'] }, [['1'], ['2'], _, ['1'], ['2']], { plain: ['1', '2', _, '1', '2'], link: ['1', '2', _, '1', '2'], url: ['1', '2', _, '1', '2'], email: ['1', '2', _, '1', '2'], phone: ['1', '2', _, '1', '2'], rating: [1, 2, _, 1, 2], duration: [1, 2, _, 1, 2] }],
  ['choices in a column of checkboxes', 'bool', { kind: 'multi', options: ['yes', 'x'] }, [['yes'], ['x'], _, _, _], { plain: ['yes', 'x', _, _, _], link: ['yes', 'x', _, _, _], url: ['yes', 'x', _, _, _], email: ['yes', 'x', _, _, _], phone: ['yes', 'x', _, _, _], rating: no, duration: no }],
  ['addresses', 'text', { kind: 'url' }, ['https://a.b/c', 'example.com', 'Ada', '007', _], { plain: same, link: ['https://a.b/c', 'example.com', [1], '007', _], multi: [['https://a.b/c'], ['example.com'], ['Ada'], ['007'], _], email: same, phone: same, rating: no, duration: no }],
  ['mail addresses', 'text', { kind: 'email' }, ['a@b.c', 'Ada', 'Bo, Cy', '5', 'yes'], { plain: same, link: ['a@b.c', [1], [2, 3], '5', 'yes'], multi: [['a@b.c'], ['Ada'], ['Bo', 'Cy'], ['5'], ['yes']], url: same, phone: same, rating: no, duration: no }],
  ['telephone numbers', 'text', { kind: 'phone' }, ['+41 44 123', '044', 'Ada', '1-2-3', '5'], { plain: same, link: ['+41 44 123', '044', [1], '1-2-3', '5'], multi: [['+41 44 123'], ['044'], ['Ada'], ['1-2-3'], ['5']], url: same, email: same, rating: no, duration: no }],
  ['stars', 'number', { kind: 'rating', max: 5 }, [1, 5, 3, 0, 4], { plain: same, link: ['1', '5', '3', '0', '4'], multi: [['1'], ['5'], ['3'], ['0'], ['4']], url: ['1', '5', '3', '0', '4'], email: ['1', '5', '3', '0', '4'], phone: ['1', '5', '3', '0', '4'], duration: same }],
  ['durations', 'number', { kind: 'duration' }, [60, 90, 3600, 0, 1.5], { plain: same, link: ['60', '90', '3600', '0', '1.5'], multi: [['60'], ['90'], ['3600'], ['0'], ['1.5']], url: ['60', '90', '3600', '0', '1.5'], email: ['60', '90', '3600', '0', '1.5'], phone: ['60', '90', '3600', '0', '1.5'], rating: same }],
]
const book = (type: string, v: Any[], more: Any): Any => ({ format: 'bento/dash', version: 1, docId: 'a', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [
  { id: 'o', name: 'Orders', kind: 'table', columns: [{ id: 'c', name: 'C', type, ...more }, { id: 'w', name: 'W', type: 'text', kind: 'link', to: 'cl' }], rids: [[1, 5]], nextRid: 6, steps: [], data: { c: { enc: 'raw', v }, w: { enc: 'raw', v: [[1], [2], [3], [1, 2], null] } } },
  { id: 'cl', name: 'Clients', kind: 'table', columns: [{ id: 'nm', name: 'Name', type: 'text' }, { id: 'a', name: 'Amount', type: 'number' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { nm: { enc: 'raw', v: ['Ada', 'Bo', 'Cy'] }, a: { enc: 'raw', v: [10, 20, 30] } } }] })
const table = (s: Any): Any => s.doc.sheets.find((x: Any) => x.id === 'o')
const values = (s: Any): Any[] => { const d = table(s).data.c; return d ? d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v : none }
/** the choice in the menu, as fieldkinds.ts and main.ts make it: null when it went, or why not */
const choose = (s: Any, to: string): string | null => {
  if (TYPES.includes(to)) { let said = ''; return setColumnType(s, 'o', 'c', to, (m: string) => { said = m }, readAs) ? null : said }
  const t = table(s), l = kindPatches(s.doc, t, t.columns[0], to === 'plain' ? null : to, to === 'link' ? { to: 'cl' } : { via: 'w', field: 'a', agg: 'sum' })
  try { const trial = copy(s.doc); for (const p of l) applyPatch(trial, p) } catch (e) { return String((e as Error).message) } // (`commitChecked`)
  s.commit(l); return null
}
const js = JSON.stringify
const { isOdd } = await import('../dash/src/sync/value.ts') as Any
/** a value that its column would read as something else by its text (test-dash-alone.ts says why there may be none) */
const odd = (s: Any): Any => { const c = table(s).columns[0]; return ['link', 'multi', 'lookup', 'rollup'].includes(c.kind) ? undefined : values(s).find((v) => v !== null && (Array.isArray(v) || isOdd(v, c.type))) }
for (const [name, type, more, v, wants] of T) {
  console.log(`\n${name}  ${js(v)}`)
  for (const to of [...TYPES, ...KINDS]) {
    if (TYPES.includes(to) ? !!more.kind || to === type : (more.kind ?? 'plain') === to) continue // (a column of a kind is offered kinds only)
    const want = to === 'lookup' || to === 'rollup' ? none : wants[to]; if (!want) { ok(false, `${to}: is in the table`); continue }
    const start = book(type, v, more), bare = new Store(copy(start)), a = new Person('ann', copy(start)), b = new Person('bob', copy(start)), after = want === same || want === no ? v : want, wrong: string[] = []
    const all = (what: string, is: Any[]): void => { b.hear(a.mail()); for (const [who, s] of [['without sync', bare], ['with sync', a.store], ['a colleague', b.store]] as Any) if (js(values(s)) !== js(is)) wrong.push(`${what}, ${who}: ${js(values(s))}`) }
    const said = [choose(bare, to), choose(a.store, to)]
    if (said.some((x) => (want === no ? !x || !x.includes('“C”') : x !== null))) wrong.push(`said: ${js(said)}`)
    all(to, after); if (want !== no) for (const s of [bare, a.store, b.store]) if (odd(s) !== undefined) wrong.push(`${js(odd(s))} in a column of the type ${table(s).columns[0].type}`)
    if (want !== no) { for (const s of [bare, a.store]) s.undo(); all('undone', v); if (js(table(a.store).columns) !== js(start.sheets[0].columns)) wrong.push(`undone: ${js(table(a.store).columns[0])}`); for (const s of [bare, a.store]) s.redo(); all('done again', after) }
    ok(!wrong.length, `${to.padEnd(8)} ${want === no ? 'refused, and it says why' : js(after)}`, wrong)
  }
}
console.log(`\n${failures ? `FAILED ${failures} of` : 'ok:'} ${checks} checks`)
process.exit(failures ? 1 : 0)
