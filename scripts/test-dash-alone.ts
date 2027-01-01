#!/usr/bin/env node
// Sync changes nothing for the person who works: what a workbook without sync shows after some acts, one with it shows too,
// and so does a colleague who hears of them, and somebody who is given the state at the end.
//
//   node scripts/test-dash-alone.ts            (RUNS=n SEED=n ONLY=n ACTS=n); at a release 75 times as many
//
// The rigs with several people ask whether all copies are the same. A column of links made one of choices was emptied, on every
// copy, by the note that travels with a value: they agreed. So here the measure is the store alone, which knows no such note.
// Random acts, those of the menus: a column's type and kind, links from both sides, choices, what is typed, corrections and looks, rows
// and records put in, deleted, sorted and moved, a formula, the column itself, undo and redo, saved and opened again. Compared after each
// act: columns, values, what a link, a lookup and a rollup show, and every formula's result. What each conversion SHOULD give is
// written by hand in test-dash-conversions.ts: a store without sync can be wrong too.

import { Person, Store, applyPatch, asked, copy, dice, failed, numbers, type Any } from './lib/dash-people.ts'
const { kindPatches } = await import('../dash/src/kinds.ts') as Any
const { setColumnType } = await import('../dash/src/store.ts') as Any, { readAs } = await import('../dash/src/cellprops.ts') as Any
const { setLinkPatches, linkCells = (_: Any, t: Any): Any[] => t.rids.flatMap(([, n]: Any) => Array(n).fill({ text: '(no such function)' })), derivedVectors } = await import('../dash/src/links.ts') as Any
const RUNS = Number(process.env.RUNS ?? (process.env.BENTO_RELEASE_APP ? 30_000 : 400)), SEED = Number(process.env.SEED ?? 1), ACTS = Number(process.env.ACTS ?? 7), ONLY = Number(process.env.ONLY ?? 0)
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${typeof more === 'string' ? more : JSON.stringify(more)}`}`) }
const warn = console.warn; console.warn = () => {}

const NAMES = ['Ada', 'Bo', 'Cy'], ROWS = 4
const ref = (id: string, name: string, formula: string, type = 'text'): Any => ({ id, name, type, formula })
const book = (type: string, v: Any[], more: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'alone', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [
  { id: 'o', name: 'Orders', kind: 'table', rids: [[1, ROWS]], nextRid: ROWS + 1, steps: [], columns: [{ id: 'n', name: 'N', type: 'text' }, { id: 'c', name: 'C', type, ...more }, { id: 'w', name: 'W', type: 'text', kind: 'link', to: 'cl' },
    { id: 'lu', name: 'LU', type: 'text', kind: 'lookup', via: 'w', field: 'nm' }, { id: 'ro', name: 'RO', type: 'number', kind: 'rollup', via: 'c', field: 'a', agg: 'sum' }, ref('f', 'F', 'IFERROR(C&"!","?")'), ref('g', 'G', 'IFERROR(C*2,-1)', 'number')],
    data: { n: { enc: 'raw', v: ['p', 'q', 'r', 's'] }, c: { enc: 'raw', v }, w: { enc: 'raw', v: [[1], [2, 3], null, [3]] } } },
  { id: 'cl', name: 'Clients', kind: 'table', columns: [{ id: 'nm', name: 'Name', type: 'text' }, { id: 'a', name: 'Amount', type: 'number' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { nm: { enc: 'raw', v: NAMES }, a: { enc: 'raw', v: [10, 20, 30] } } },
  { id: 's', name: 'Sums', kind: 'canvas', cells: { A1: { f: '=SUM(Clients!B2:B9)' }, A2: { f: '=COUNTA(Clients!A2:A9)' } } }] })
const START: Array<() => Any> = [
  () => book('text', ['Ada', 'Bo, Cy', 'x', null]), () => book('number', [2, 1, 5, null]), () => book('bool', [true, false, null, true]), () => book('percent', [0.12, 1, 0.5, null]), () => book('date', ['2024-05-06', '2024-05-06T10:30', null, '2025-01-01']),
  () => book('text', [[1], [2], [3, 1], null], { kind: 'link', to: 'cl' }), () => book('text', [['Ada'], ['Ada', 'Bo'], ['x'], null], { kind: 'multi', options: ['Ada', 'Bo', 'x'] }),
  // (a text that stood among numbers when the file was opened: nobody knows any more how it was typed)
  () => book('number', [2, '007', 5, 'x']), () => book('money', ['1,200.5', 4, '12%', null]), () => book('text', [5, true, 'Ada', '2024-05-06']), () => book('bool', ['maybe', true, false, 3]),
  // (…and in a column whose type dash has guessed)
  // (links and choices in a column that has a type of numbers: two people chose the one and the other at one moment)
  () => book('money', [[1], '2', '1,200.5', null], { kind: 'link', to: 'cl' }), () => book('number', [['2'], ['1', '3'], ['x'], null], { kind: 'multi', options: ['1', '2', '3', 'x'] }),
  () => book('number', [2, '12%', 4, 'x'], { seen: 'number' }), () => book('text', [2, 'x', '007', true], { seen: 'text' }), () => book('money', ['1,200.5', 9.5, '2024-05-06', null], { seen: 'money' }),
]
const TYPED = ['Ada', 'Bo, Cy', '007', '1,200.5', '12%', '✓', 'yes', '2024-05-06', '1/2/2024', 'x', 5, 0.12, true, false, null, '7e1', '$7.50']
/** what everybody sees: the columns, the values, and what a link names */
const sorted = (_k: string, v: Any): Any => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)
const held = (t: Any, c: Any): Any[] | undefined => { const d = t.data[c.id]; return d?.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d?.v }
// (a formula by what it gives: that its text follows a column that is renamed, moved or deleted is the engine's work, and test-dash-people.ts has it)
const seen = (doc: Any): string => JSON.stringify([doc.sheets.map((t: Any) => (t.kind !== 'table' ? [t.id] : [t.id, t.rids, t.columns.map((c: Any) => (c.formula ? { ...c, formula: 'yes' } : c)), t.cells && Object.keys(t.cells).length ? t.cells : {}, t.columns.map((c: Any) => held(t, c)), t.columns.filter((c: Any) => c.kind === 'link').map((c: Any) => linkCells(doc, t, c)), [...derivedVectors(doc, t).vectors].map(([k, v]: Any) => [k, v])])), [...numbers(doc)]], sorted)

/** THE TYPE OF A COLUMN AND WHAT STANDS IN IT AGREE, after every act: a column of numbers holds numbers, or texts that no number can be read from. A text that
 *  could be one, `2`, is left out of every sum. It may be there only if somebody wrote it in that very cell, or the file had it there: no choice in a menu, no undo and nobody else's edit makes one. */
const { isOdd = (v: Any, ty: string): boolean => typeof v === 'string' && ['number', 'money', 'percent'].includes(ty) && Number.isFinite(Number(v)) } = await import('../dash/src/sync/value.ts').catch(() => ({})) as Any
const odds = (doc: Any): string[] => { const t = doc.sheets.find((x: Any) => x.id === 'o'), c = t?.columns.find((x: Any) => x.id === 'c'); return !c || c.formula || ['link', 'multi', 'lookup', 'rollup'].includes(c.kind) ? [] : (held(t, c) ?? []).flatMap((v, i) => (v !== null && !Array.isArray(v) && isOdd(v, c.type) ? [`${JSON.stringify(v)} in row ${rids(t)[i]}`] : [])) }
const typedIn = (x: Any): boolean => /^(cell|a new row)/.test(x.say)
const disagree = (doc: Any, may: Set<string>, after: string): string | null => { const l = odds(doc).filter((v) => !may.has(v)); return l.length ? `after ${after}: ${l.join()} in a column of the type ${doc.sheets[0].columns.find((x: Any) => x.id === 'c').type}` : null }
type Act = { say: string; do: (s: Any) => Any[] | null } | { say: 'undo' | 'redo' | 'reopen' }
const sheet = (s: Any, id: string): Any => s.doc.sheets.find((x: Any) => x.id === id), col = (s: Any): Any => sheet(s, 'o')?.columns.find((c: Any) => c.id === 'c')
const rids = (t: Any): number[] => t.rids.flatMap(([a, n]: number[]) => Array.from({ length: n }, (_, i) => a + i))
const VIA: Any = { to: 'cl', via: 'w', field: 'a', agg: 'sum' }
const kind = (k: string | null): Act => ({ say: `kind ${k}`, do: (s) => (col(s) ? kindPatches(s.doc, sheet(s, 'o'), col(s), k, VIA) : null) })
/** what the menu commits for a type (a column whose type dash has guessed goes another way: store.ts `setColumnType`) */
const retype = (s: Any, t: string): Any[] => { const l: Any[] = []; setColumnType({ doc: s.doc, commit: (p: Any) => l.push(...[p].flat()) }, 'o', 'c', t, () => {}, readAs); return l }
const type = (t: string): Act => ({ say: `type ${t}`, do: (s) => (!col(s) || (!col(s).kind && col(s).type === t) ? null : [...(col(s).kind ? kindPatches(s.doc, sheet(s, 'o'), col(s), null) : []), ...(col(s).type === t ? [] : retype(s, t))]) })
const row = (s: Any, i: number, id = 'o'): number => { const l = rids(sheet(s, id)); return l[i % l.length] }
const type_ = (at: number, v: Any, pick: number): Act => ({ say: `cell ${at} ${JSON.stringify(v)} ${pick}`, do: (s) => { const t = sheet(s, 'o'), c = col(s); if (!c || c.formula || c.kind === 'lookup' || c.kind === 'rollup') return null; const cl = rids(sheet(s, 'cl'))
  return c.kind === 'link' ? setLinkPatches(s.doc, t, c, row(s, at), cl.filter((_, i) => pick >> i & 1)) : [{ op: 'setCells', sheet: 'o', col: 'c', rids: [row(s, at)], v: [c.kind === 'multi' ? ((l) => (l.length ? l : null) /* (as the picker, a paste and Delete write it: nothing chosen is an empty cell) */)(['Ada', 'B', 'x'].filter((_, i) => pick >> i & 1)) : v] }] } })
let fresh = 7000
const act = (R: () => number): Act => {
  const pick = <T,>(l: readonly T[]): T => l[Math.floor(R() * l.length)], x = R(), i = Math.floor(R() * 4), n = ++fresh
  if (x < 0.20) return kind(pick([null, 'link', 'multi', 'url', 'rating', 'link', 'multi', 'email', 'phone', 'duration', 'lookup', 'rollup']))
  if (x < 0.30) return type(pick(['text', 'number', 'money', 'percent', 'bool', 'date']))
  if (x < 0.45) return type_(i, pick(TYPED), Math.floor(R() * 8))
  if (x < 0.50) return { say: `row ${i} away`, do: (s) => (rids(sheet(s, 'o')).length > 1 ? [{ op: 'deleteRows', sheet: 'o', rids: [row(s, i)] }] : null) }
  if (x < 0.54) { const v = pick(TYPED); return { say: `a new row ${JSON.stringify(v)}`, do: (s) => { const c = col(s); return [{ op: 'insertRows', sheet: 'o', rids: [n], at: [Math.min(i, rids(sheet(s, 'o')).length)], values: { n: ['new'], ...(c && !c.formula && !c.kind ? { c: [v] } : {}) } }] } } }
  if (x < 0.57) return { say: 'column away', do: (s) => (col(s) ? [{ op: 'removeColumn', sheet: 'o', col: 'c' }] : null) }
  if (x < 0.59) return { say: 'a record renamed', do: (s) => [{ op: 'setCells', sheet: 'cl', col: 'nm', rids: [row(s, i, 'cl')], v: ['Zoe'] }] }
  if (x < 0.61) return { say: `record ${i} away`, do: (s) => (rids(sheet(s, 'cl')).length > 1 ? [{ op: 'deleteRows', sheet: 'cl', rids: [row(s, i, 'cl')] }] : null) }
  if (x < 0.63) { const p = Math.floor(R() * 8); return { say: `linked from the other side ${p}`, do: (s) => { const t = sheet(s, 'cl'), c = t.columns.find((y: Any) => y.inverseOf); return c ? setLinkPatches(s.doc, t, c, row(s, i, 'cl'), rids(sheet(s, 'o')).filter((_, j) => p >> j & 1)) : null } } }
  if (x < 0.66) { const o = pick([{ v: 99, was: 5 }, { bold: true }, null, { v: 'word', was: 'x', bg: '#ff0000' }]); return { say: `corrected ${i} ${JSON.stringify(o)}`, do: (s) => (col(s) ? [{ op: 'setOverrides', sheet: 'o', keys: [`c:${row(s, i)}`], v: [o] }] : null) } }
  if (x < 0.67) return { say: 'renamed', do: (s) => (col(s) ? [{ op: 'setColumn', sheet: 'o', col: 'c', patch: { name: `C${n}` } }] : null) }
  if (x < 0.70) return { say: 'a formula', do: (s) => (col(s) ? [...(col(s).kind ? kindPatches(s.doc, sheet(s, 'o'), col(s), null) : []), { op: 'setColumn', sheet: 'o', col: 'c', patch: { formula: col(s).formula ? undefined : 'N&"?"' } }] : null) }
  if (x < 0.72) return { say: 'columns moved', do: (s) => { const l = sheet(s, 'o').columns.map((c: Any) => c.id); return [{ op: 'reorderColumns', sheet: 'o', order: [...l.slice(1), l[0]] }] } }
  if (x < 0.93) return { say: 'undo' }
  return { say: R() < 0.8 ? 'redo' : 'reopen' }
}
/** One act in one store, as the app makes it: null, or why it was refused. (The app tries a step of several patches on a copy first.) */
const go = (s: Any, x: Act): string | null => {
  try {
    if (x.say === 'undo') s.undo(); else if (x.say === 'redo') s.redo()
    else if ('do' in x) { const l = x.do(s); if (!l?.length) return 'nothing to do'; const trial = copy(s.doc); for (const p of l) applyPatch(trial, copy(p)); s.commit(l) }
    return null
  } catch (e) { return String(e).slice(0, 80) }
}
const others = (is: string, want: string, who: string, acts: readonly Act[]): string | null => {
  if (is === want) return null
  let i = 0; while (is[i] === want[i]) i++
  return `${who}, after ${acts.map((y) => y.say).join(' · ')}:\n          …${is.slice(Math.max(0, i - 160), i + 140)}…\n          instead of\n          …${want.slice(Math.max(0, i - 160), i + 140)}…`
}
let refused = 0, places = 0
/** the same without the order of the columns, which two people who both move, delete and undo may find another than one would (docs/dash-release.md) */
const noOrder = (x: string): string => { const [sheets, results] = JSON.parse(x); return JSON.stringify([sheets.map((t: Any) => (t.length === 1 ? t : [t[0], t[1], t[3], ...t[2].map((c: Any, i: number) => [c, t[4][i]]).sort((a: Any, b: Any) => (a[0].id < b[0].id ? -1 : 1)), [...t[6]].sort()])), [...results].sort()]) }
/** null when all is well, or who saw what else, after which act. `turns`: two people, one after the other, each hearing the other in between. */
const run = (start: Any, acts: readonly Act[], turns = false): string | null => {
  let bare = new Store(copy(start)); const p = [new Person('ann', copy(start)), new Person('bob', copy(start))], did: number[] = [], back: number[] = [], may = new Set(odds(start))
  for (const [n, x] of acts.entries()) {
    const done = acts.slice(0, n + 1)
    if (x.say === 'reopen') { bare = new Store(copy(bare.doc)); p[1].hear(p[0].mail()); p[0].hear(p[1].mail()); for (const i of turns ? [0, 1] : [0]) p[i] = p[i].reopen(`${'ab'[i]}${n}`); did.length = back.length = 0; continue }
    // (whose act it was undoes it: that is what one person doing all of it would undo)
    const i = x.say === 'undo' ? did.at(-1) : x.say === 'redo' ? back.at(-1) : turns ? n % 3 === 2 ? 0 : n % 2 : 0
    if (i === undefined) continue
    // (an undo of what somebody else has written in since is refused, and the app says so: nothing changes, and there the comparison ends)
    const no = p[i].refusedN, stood = turns ? seen(p[i].store.doc) : '', f = go(p[i].store, x)
    if (turns && (x.say === 'undo' || x.say === 'redo') && p[i].refusedN > no) { refused++; return others(seen(p[i].store.doc), stood, 'whoever was told that it cannot be undone', done) }
    const e = go(bare, x)
    if (e !== f) return `after ${done.map((y) => y.say).join(' · ')}: without sync “${e}”, with sync “${f}”`
    if (e !== null) continue
    if (typedIn(x)) for (const v of odds(bare.doc)) may.add(v)
    const no_ = disagree(bare.doc, may, done.map((y) => y.say).join(' · ')); if (no_) return no_
    if (x.say === 'undo') { did.pop(); back.push(i) } else if (x.say === 'redo') { back.pop(); did.push(i) } else { did.push(i); back.length = 0 }
    if (turns && seen(p[i].store.doc) !== seen(bare.doc) && noOrder(seen(p[i].store.doc)) === noOrder(seen(bare.doc))) { places++; p[1 - i].hear(p[i].mail()); return others(seen(p[1 - i].store.doc), seen(p[i].store.doc), 'a colleague, with the columns in another order than for one person', done) }
    const want = seen(bare.doc), how = others(seen(p[i].store.doc), want, 'whoever did it', done); if (how) return how
    p[1 - i].hear(p[i].mail()); p[i].hear(p[1 - i].mail()); for (const q of [1 - i, i]) { const h = others(seen(p[q].store.doc), want, q === i ? 'whoever did it, once the other has heard' : 'a colleague', done); if (h) return h }
  }
  const z = new Person('zed', copy(start)); z.merge(p[0]); return others(seen(z.store.doc), seen(bare.doc), 'somebody who is given the state', acts)
}

console.log('One act after the other, by hand')
const U: Act = { say: 'undo' }, RE: Act = { say: 'redo' }, OPEN: Act = { say: 'reopen' }
const kinds = [null, 'link', 'multi', 'url', 'rating', 'lookup'] as const
for (const [i, name] of ['text', 'numbers', 'checkboxes', 'percents', 'dates', 'links', 'choices', 'numbers with a text among them', 'money with texts among it', 'text with real numbers in it', 'checkboxes with a word among them', 'links in a column of money', 'choices in a column of numbers', 'numbers, guessed', 'text, guessed', 'money, guessed'].entries()) {
  const bad: string[] = []
  for (const k of kinds) for (const m of kinds) for (const l of [[kind(k), U, RE], [kind(k), OPEN, kind(m)], [kind(k), kind(m), U, U]]) { const how = run(START[i](), l); if (how) bad.push(how) }
  ok(!bad.length, `a column of ${name}, given every kind and then every other, undone and done again: as without sync`, bad[0])
}
for (const [i, acts, what] of [[8, [type_(1, 'x', 0), kind('url'), U], 'money, of which only texts are left, made an address column and back'], [7, [type_(0, 'x', 0), type_(2, 'y', 0), kind('email'), U, RE, U], 'numbers, of which only texts are left, made mail addresses and back, twice'], [13, [type('bool'), U, RE, U], 'guessed numbers with 12% among them made checkboxes and back, twice'], [13, [type('date'), type('percent'), U, U], 'the same made dates, then percents, and back'], [14, [type('number'), U], 'guessed text with a real number in it made numbers and back']] as Array<[number, Act[], string]>) {
  const how = run(START[i](), acts); ok(!how, `${what}: the texts of the file stay for a colleague too`, how)
}
{ // (and what it should be, in words)
  const go = (i: number, ...l: Act[]): Any => { const p = new Person('ann', START[i]()); for (const x of l) { if (x.say === 'undo') p.store.undo(); else if ('do' in x) p.c(x.do(p.store)) } const d = p.sh('o').data.c; return d.enc === 'dict' ? d.idx.map((j: number | null) => (j === null ? null : d.dict[j])) : d.v }
  for (const [i, k, want] of [[5, 'multi', [['Ada'], ['Bo'], ['Cy', 'Ada'], null]], [6, 'link', [[1], [1, 2], 'x', null]], [1, 'multi', [['2'], ['1'], ['5'], null]], [2, 'multi', [['true'], ['false'], null, ['true']]]] as Any) { const is = go(i, kind(k)); ok(JSON.stringify(is) === JSON.stringify(want), `${['', 'numbers', 'checkboxes', '', '', 'links', 'choices'][i]} made ${k === 'multi' ? 'choices' : 'links'}: nothing is lost`, is) }
}

console.log('\nTwo at one moment: what it should be, not only the same')
{
  const late = (p: Any, n: number): void => { for (let i = 0; i < n; i++) p.c({ op: 'setTitle', title: `${p.name}${i}` }) }, does = (p: Any, x: Act): void => { if (x.say === 'undo') p.store.undo(); else if ('do' in x) p.c(x.do(p.store)) }
  const is = (p: Any): Any[] => { const t = p.sh('o'), c = t.columns[1], d = t.data.c, v = d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v; return c.kind === 'link' ? linkCells(p.store.doc, t, c).map((x: Any) => x.text ?? x.rids) : v }
  const two = (name: string, start: Any, f: (a: Any, b: Any, say: () => void) => void, wants: Any): void => {
    for (const how of ['by edits', 'by the state']) for (const first of ['ann', 'bob']) {
      const a = new Person('ann', copy(start)), b = new Person('bob', copy(start)); late(first === 'ann' ? b : a, 5)
      const say = (): void => { if (how === 'by edits') for (let i = 0; i < 3; i++) { const m = a.mail(), n = b.mail(); a.hear(n); b.hear(m) } else { const c = b.reopen('bob'); b.merge(a); a.merge(c); for (let i = 0; i < 3; i++) { const m = a.mail(), n = b.mail(); a.hear(n); b.hear(m) } } }
      const want = Array.isArray(wants) ? wants : wants[first]; f(a, b, say); say(); const l = [is(a), is(b)].map((x) => JSON.stringify(x))
      ok(l.every((x) => x === JSON.stringify(want)), `${name} (${how}, ${first === 'ann' ? 'the second' : 'the first'} later)`, l)
    }
  }
  two('names made links, and at that moment an address column by a colleague: whoever is later, the names or the links', START[0](), (a, b) => { does(a, kind('link')); does(b, kind('url')) }, { ann: ['Ada', 'Bo, Cy', 'x', null], bob: [[1], [2, 3], 'x', []] })
  two('numbers made links while a colleague makes them money: no record is linked', START[1](), (a, b) => { does(a, kind('link')); b.c({ op: 'setColumn', sheet: 'o', col: 'c', patch: { type: 'money' } }) }, ['2', '1', '5', []])
  two('numbers made links while a colleague makes them money, and the links taken off: text, which can be made money again', START[1](), (a, b, say) => { does(a, kind('link')); late(b, 3); b.c({ op: 'setColumn', sheet: 'o', col: 'c', patch: { type: 'money' } }); say(); does(a, kind(null)); say(); if (col(a.store).type !== 'text') return; does(b, type('money')) }, [2, 1, 5, null])
  // (what nobody changed stands: both columns were empty for everybody once, or the cell where the two cross)
  const z = (p: Any): void => { p.store.undo() }, types = (p: Any, rid: number, v: Any): void => p.c({ op: 'setCells', sheet: 'o', col: 'c', rids: [rid], v: [v] }), noCol = (p: Any): void => p.c({ op: 'removeColumn', sheet: 'o', col: 'c' }), noRow = (p: Any): void => p.c({ op: 'deleteRows', sheet: 'o', rids: [2] })
  two('a cell typed and taken back while a colleague makes a lookup, and the other way round: what was there', START[0](), (a, b, say) => { types(a, 4, '2'); say(); z(a); does(b, kind('lookup')); say(); z(b); does(a, kind('lookup')); say(); z(a) }, ['Ada', 'Bo, Cy', 'x', null])
  two('typed while a colleague makes a lookup of the column, who takes that back: what was typed', START[0](), (a, b, say) => { types(a, 2, 'new'); does(b, kind('lookup')); say(); z(b) }, ['Ada', 'new', 'x', null])
  two('typed twice in an empty cell, a colleague makes a lookup, both taken back, and the lookup too: empty', START[0](), (a, b, say) => { types(a, 4, 'one'); types(a, 4, 'two'); say(); does(b, kind('lookup')); say(); z(a); z(a); say(); z(b) }, ['Ada', 'Bo, Cy', 'x', null])
  two('the same, and done again both: the second', START[0](), (a, b, say) => { types(a, 4, 'one'); types(a, 4, 'two'); say(); does(b, kind('lookup')); say(); z(a); z(a); say(); z(b); say(); a.store.redo(); a.store.redo() }, ['Ada', 'Bo, Cy', 'x', 'two'])
  two('a lookup made one of plain text, by choice: empty for both, and as it was when both steps are taken back', START[0](), (a, b, say) => { does(a, kind('lookup')); say(); does(a, kind(null)); say(); if (!is(b).every((x: Any) => x === null)) return types(b, 1, 'NOT EMPTY'); z(a); say(); z(a) }, ['Ada', 'Bo, Cy', 'x', null])
  two('links under a lookup that a colleague makes and takes back: the same records', START[5](), (a, b, say) => { const was = JSON.stringify(is(a)); does(b, kind('lookup')); say(); z(b); say(); if (JSON.stringify(is(a)) !== was || JSON.stringify(is(b)) !== was) types(a, 1, 'NOT THE SAME') }, is({ sh: (id: string) => START[5]().sheets.find((x: Any) => x.id === id), store: { doc: START[5]() } }))
  two('a column deleted, back while a colleague deletes a row, deleted again, the row back, the column back: all of it', START[0](), (a, b, say) => { noCol(a); say(); z(a); noRow(b); say(); noCol(a); say(); z(b); say(); z(a) }, ['Ada', 'Bo, Cy', 'x', null])
  two('a row deleted, back while a colleague deletes the column, deleted again, the column back, the row back: all of it', START[0](), (a, b, say) => { noRow(a); say(); z(a); noCol(b); say(); noRow(a); say(); z(b); say(); z(a) }, ['Ada', 'Bo, Cy', 'x', null])
  two('a row with choices deleted, the column made links by a colleague, and the row back: its text is there', START[6](), (a, b, say) => { a.c({ op: 'deleteRows', sheet: 'o', rids: [2] }); say(); does(b, kind('link')); say(); a.store.undo() }, [[1], [1, 2], 'x', []])
  // (the records were deleted once and are back: they had their names when the edits were made)
  const again = (p: Any): void => { p.c({ op: 'deleteRows', sheet: 'cl', rids: [1, 2] }); p.store.undo(); p.c({ op: 'setSheet', id: 'cl' }); p.store.undo() }
  two('records deleted and back, then names made links and an address column at one moment: the names are kept', START[0](), (a, b, say) => { again(a); say(); late(b, 9); does(a, kind('link')); does(b, kind('url')) }, ['Ada', 'Bo, Cy', 'x', null])
  two('records deleted and back, a row that links to one deleted, the column made plain by a colleague, the row back: with its name', START[5](), (a, b, say) => { again(a); say(); a.c({ op: 'deleteRows', sheet: 'o', rids: [2] }); say(); does(b, kind(null)); say(); a.store.undo() }, ['Ada', 'Bo', 'Cy, Ada', null])
}
{ // links no more, the type changed by a colleague, and a row deleted and put back by a third, all heard at once
  const start = book('number', [1, 2, 3, 4]), p = ['ann', 'bob', 'cat', 'dan'].map((n) => new Person(n, copy(start))), [a, b, c, d] = p, one = (x: Any, k: string | null): void => x.c(kindPatches(x.store.doc, x.sh('o'), col(x.store), k, { to: 'cl' }))
  one(a, 'link'); const m = a.mail(); for (let i = 0; i < 20; i++) b.c({ op: 'setTitle', title: `t${i}` }); b.c({ op: 'setColumn', sheet: 'o', col: 'c', patch: { type: 'percent' } }); const n = b.mail(); one(a, null); const o = a.mail(); c.c({ op: 'deleteRows', sheet: 'o', rids: [1] }); c.store.undo(); const r = c.mail()
  // (whatever comes first, and whatever comes together with it)
  const said: Any = { m, n, o, r }, orders = (l: string[]): string[][] => (l.length ? l.flatMap((x, i) => orders(l.filter((_, j) => j !== i)).map((y) => [x, ...y])) : [[]]), bad: string[] = []; void d
  for (const l of orders(['m', 'n', 'o', 'r'])) if (l.indexOf('m') < l.indexOf('o')) for (const cut of [0, 1, 2, 3]) { const x = new Person('dan', copy(start)); for (const y of [l.slice(0, cut), l.slice(cut)]) x.hear(y.flatMap((z) => said[z])); const is = JSON.stringify(held(x.sh('o'), { id: 'c' })); if (is !== '[1,2,3,4]') bad.push(`${l.join('')} ${cut}: ${is}`) }
  ok(!bad.length, 'links made plain, percent by a colleague, and a row deleted and back, heard in every order: numbers for everybody', bad)
}
{ // a record deleted, and linked to at that moment by somebody whose edit counts as the later one: no file and no answer has its name
  for (const [what, gone] of [['a record', { op: 'deleteRows', sheet: 'cl', rids: [2] }], ['its table', { op: 'setSheet', id: 'cl' }]] as Array<[string, Any]>) {
    const start = book('text', [[1], null, null, null], { kind: 'link', to: 'cl' }), a = new Person('ann', copy(start)), b = new Person('bob', copy(start))
    for (let i = 0; i < 6; i++) b.c({ op: 'setTitle', title: `b${i}` })
    b.c(setLinkPatches(b.store.doc, b.sh('o'), col(b.store), 2, [2])); a.c(gone); const m = a.mail(), n = b.mail(); a.hear(n); b.hear(m)
    const has = [a, b].map((p) => /\bBo\b/.test(JSON.stringify([p.store.doc, p.sync.toJSON(), p.sync.give([['r\u001fo\u001f2', 'v\u001fc', [n.at(-1).l, 'bob']]])])))
    // (somebody who has heard of none of it makes the column plain: each reads the link by its name, whether that comes before the record is back or after)
    const z = b.reopen('zed'), y = b.reopen('yan'); a.store.undo(); const u = a.mail(); b.hear(u); z.hear(u); const c = new Person('cat', copy(start)); c.hear(m); c.hear(n); c.hear(u)
    const e = new Person('eve', copy(start)); e.c(kindPatches(e.store.doc, e.sh('o'), col(e.store), null)); const v = e.mail(); y.hear(v); y.hear(u); for (const p of [a, b, z, c]) p.hear(v)
    asked([a, b, z, y, c])
    const l = [a, b, z, y, c].map((p) => held(p.sh('o'), { id: 'c' })![1]); ok(!has.includes(true) && l.every((x) => x === 'Bo'), `${what} deleted while somebody links to it: no file and no answer has its name, and it is there again when it is back`, [has, l])
  }
}
{ // (a real yes or no in a column of text; the later of the two edits is the one who deletes)
  const z = new Person('zed', START[0]()), b = new Person('bob', START[0]()); z.c({ op: 'setCells', sheet: 'o', col: 'c', rids: [2], v: [false] }); z.c({ op: 'deleteRows', sheet: 'o', rids: [2] }); const m = z.mail()
  b.c(kindPatches(b.store.doc, b.sh('o'), col(b.store), 'link', { to: 'cl' })); z.hear(b.mail()); b.hear(m); z.store.undo(); b.hear(z.mail()); const l = [z, b].map((p) => p.sh('o').data.c.v[1])
  ok(l.every((x) => x === 'false'), 'a row deleted and brought back into a column that a colleague made links: the same for both, and text', l)
}
{ // a record that is called what two others are together
  const d = book('text', [[1, 2], null, null, null], { kind: 'link', to: 'cl' }); d.sheets[1].data.nm.v = ['Ada', 'Bo', 'Ada, Bo']; const p = new Person('ann', d), t = (): Any => p.sh('o')
  p.c(kindPatches(p.store.doc, t(), col(p.store), null)); p.c(kindPatches(p.store.doc, t(), col(p.store), 'link', { to: 'cl' })); const l = linkCells(p.store.doc, t(), col(p.store))[0]
  ok(l.text === 'Ada, Bo' && !l.rids.length, 'a text that is one record’s name, and two others’ together: it stays text, and nothing is picked', l)
}

console.log('\nAt random')
for (const [turns, what] of [[false, 'by one person: with sync, for a colleague and by the state'], [true, 'by two who take turns: for both of them and by the state']] as Array<[boolean, string]>) {
  refused = places = 0
  const bad: string[] = [], N = turns ? Math.ceil(RUNS / 2) : RUNS, FROM = ONLY || (turns ? SEED + 2e8 : SEED)
  // (…and those that were wrong once: a whole column was empty after a colleague's undo and one's own; a lookup deleted and back)
  const ONCE = ONLY ? [] : turns ? [200000859, 200001206, 200004850, 200005745, 200006307, 200014476, 200012213, 200009148] : [1537, 1595, 1718, 4895, 6080, 18705, 19835, 4390, 22884, 24996]
  for (const n of [...ONCE, ...Array.from({ length: ONLY ? 1 : N }, (_, i) => FROM + i)]) {
    const { R } = dice(n), i = Math.floor(R() * START.length); let acts = Array.from({ length: ACTS }, () => act(R)), how = run(START[i](), acts, turns)
    if (!how) continue
    for (let k = 0; k < acts.length;) { const less = acts.filter((_, j) => j !== k), h = run(START[i](), less, turns); if (h) { acts = less; how = h; k = 0 } else k++ }
    bad.push(`${n}: ${JSON.stringify(held(START[i]().sheets[0], { id: 'c' }))} ${how}`)
  }
  ok(!bad.length, `${ONLY ? 1 : N} runs of ${ACTS} acts ${what} it is what it is without sync (${bad.length} were not${turns ? `; ${refused} ended with an undo that was refused, and said so, ${places} with a column in another place, for both` : ''})`, bad.slice(0, Number(process.env.SHOW ?? 3)).join('\n        '))
}
{ // two people, apart, and then together: whatever they agree on, a column has what its kind can hold, and shows nobody else's
  const bad: string[] = [], pairs = Math.ceil(RUNS / 2)
  const wrong = (p: Any, start: Any, keeps: boolean): string | null => {
    const t = p.sh('o'), c = t?.columns.find((x: Any) => x.id === 'c'); if (!c) return null
    const d = t.data.c, v: Any[] = !d ? [] : d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v
    for (const x of v) { if (Array.isArray(x) && c.kind !== 'link' && c.kind !== 'multi') return `a list in a column of ${c.kind ?? c.type}: ${JSON.stringify(x)}`; if (Array.isArray(x) && x.some((y) => typeof y !== (c.kind === 'link' ? 'number' : 'string'))) return `in a column of ${c.kind}: ${JSON.stringify(x)}`; if (typeof x === 'number' && c.kind === 'link') return `a number among links: ${x}` }
    // (nobody has cleared, deleted or written anything, only made another kind of column of it: no cell may be empty that was not)
    if (keeps && c.kind !== 'lookup' && c.kind !== 'rollup' && !c.formula) { const was = start.sheets[0].data.c.v; for (const [i, x] of v.entries()) if (was[i] !== null && was[i] !== undefined && (x === null || x === '' || (Array.isArray(x) && !x.length))) return `${JSON.stringify(was[i])} is gone` }
    return null
  }
  const apart = (start: Any, x: readonly Act[], y: readonly Act[], late: number, state: boolean, mid = 0): string | null => {
    const a = new Person('ann', copy(start)), b = new Person('bob', copy(start)); for (let i = 0; i < late; i++) b.c({ op: 'setTitle', title: `t${i}` })
    // (`mid`: the first hears so many acts of the second, who then goes on without having heard anything)
    const may = new Set(odds(start)), does = (p: Any, l: readonly Act[]): void => { for (const z of l) if (z.say !== 'reopen') { const was = new Set(odds(p.store.doc)); go(p.store, z); if (typedIn(z)) for (const v of odds(p.store.doc)) if (!was.has(v)) may.add(v) } }
    does(a, x); does(b, y.slice(0, mid)); if (mid) a.hear(b.mail()); does(b, y.slice(mid))
    if (state) { const c = b.reopen('bob'); b.merge(a); a.merge(c) }
    // (what a state leaves out, of a column that is deleted there, is asked for, as in the app)
    for (let i = 0; i < 4; i++) { if (state) asked([a, b]); const m = a.mail(), n = b.mail(); a.hear(n); b.hear(m) }
    // (and once more when one of them makes it plain)
    let no_ = disagree(a.store.doc, may, 'the exchange')
    if (!no_ && col(a.store)?.kind) { const c = copy(a.store.doc), s = new Store(c); if (go(s, kind(null)) === null) no_ = disagree(s.doc, may, 'the exchange, and made plain') }
    const keeps = [...x, ...y].every((z) => /^(kind (?!lookup|rollup)|type|undo|redo|renamed|columns moved|a record renamed)/.test(z.say)), how = wrong(a, start, keeps) ?? wrong(b, start, keeps) ?? no_ ?? (seen(a.store.doc) === seen(b.store.doc) ? null : `not the same:\n          ${seen(a.store.doc)}\n          ${seen(b.store.doc)}`)
    return how && `${x.map((z) => z.say).join(' · ')} | ${y.map((z) => z.say).join(' · ')} (${late}, ${mid} heard before, ${state ? 'state' : 'edits'}): ${how}`
  }
  // (three of four with nothing but choices in the menu and undo, on numbers, checkboxes, percents and days: that is where type and values come apart)
  const menu = (R: () => number): Act => { const x = R(), one = <T,>(l: readonly T[]): T => l[Math.floor(R() * l.length)]; return x < 0.45 ? { say: 'undo' } : x < 0.5 ? { say: 'redo' } : x < 0.75 ? kind(one([null, 'link', 'multi', 'rating'])) : type(one(['text', 'text', 'number', 'money', 'bool'])) }
  for (let n = SEED; n < SEED + pairs * 4; n++) {
    const few = n % 4 !== 0, { R, I } = dice(n + 5e8), start = START[few ? 1 + I(4) : I(START.length)](), late = I(8), state = R() < 0.5, mid = I(3); let l = [0, 1].map(() => Array.from({ length: 1 + I(3) }, () => (few ? menu : act)(R))), how = apart(start, l[0], l[1], late, state, mid)
    if (!how) continue
    for (let go = true; go;) { go = false; for (const w of [0, 1]) for (let k = 0; k < l[w].length; k++) { const less = l.map((x, i) => (i === w ? x.filter((_, j) => j !== k) : x)), h = apart(start, less[0], less[1], late, state, mid); if (h) { l = less; how = h; go = true } } }
    bad.push(`${n}: ${JSON.stringify(start.sheets[0].data.c.v)} ${how}`)
  }
  ok(!bad.length, `${pairs * 4} times two people apart, one to three acts each: the same for both, and of the column's kind (${bad.length} were not)`, bad.slice(0, Number(process.env.SHOW ?? 3)).join('\n        '))
}
ok(!failed.length, 'no edit threw while it was made', failed.slice(0, 3))
console.warn = warn
console.log(`\n${failures ? `FAILED ${failures} of` : 'ok:'} ${checks} checks`)
process.exit(failures ? 1 : 0)
