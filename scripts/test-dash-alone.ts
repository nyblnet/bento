#!/usr/bin/env node
// Sync changes nothing for the person who works: what a workbook without sync shows after some acts, one with it shows too,
// and so does a colleague who hears of them, and somebody who is given the state at the end.
//
//   node scripts/test-dash-alone.ts            (RUNS=n SEED=n ONLY=n ACTS=n)
//
// The rigs with several people ask whether all copies are the same. A column of links made one of choices was emptied, on every
// copy, by the note that travels with a value: they agreed. So here the measure is the store alone, which knows no such note.
// Random acts on one column: its type and its kind, links, choices, what is typed, rows and records deleted, the column itself,
// undo and redo, saved and opened again.

import { Person, Store, copy, dice, failed, type Any } from './lib/dash-people.ts'
const { kindPatches } = await import('../dash/src/kinds.ts') as Any
const { setLinkPatches, linkCells } = await import('../dash/src/links.ts') as Any
const RUNS = Number(process.env.RUNS ?? 3000), SEED = Number(process.env.SEED ?? 1), ACTS = Number(process.env.ACTS ?? 7), ONLY = Number(process.env.ONLY ?? 0)
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${typeof more === 'string' ? more : JSON.stringify(more)}`}`) }
const warn = console.warn; console.warn = () => {}

const NAMES = ['Ada', 'Bo', 'Cy'], ROWS = 4
const book = (type: string, v: Any[], more: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'alone', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [
  { id: 'o', name: 'Orders', kind: 'table', columns: [{ id: 'n', name: 'N', type: 'text' }, { id: 'c', name: 'C', type, ...more }], rids: [[1, ROWS]], nextRid: ROWS + 1, steps: [], data: { n: { enc: 'raw', v: ['p', 'q', 'r', 's'] }, c: { enc: 'raw', v } } },
  { id: 'cl', name: 'Clients', kind: 'table', columns: [{ id: 'nm', name: 'Name', type: 'text' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { nm: { enc: 'raw', v: NAMES } } }] })
const START: Array<() => Any> = [
  () => book('text', ['Ada', 'Bo, Cy', 'x', null]), () => book('number', [2, 1, 5, null]), () => book('bool', [true, false, null, true]), () => book('percent', [0.12, 1, 0.5, null]), () => book('date', ['2024-05-06', '2024-05-06T10:30', null, '2025-01-01']),
  () => book('text', [[1], [2], [3, 1], null], { kind: 'link', to: 'cl' }), () => book('text', [['Ada'], ['Ada', 'Bo'], ['x'], null], { kind: 'multi', options: ['Ada', 'Bo', 'x'] }),
]
const TYPED = ['Ada', 'Bo, Cy', '007', '1,200.5', '12%', '✓', 'yes', '2024-05-06', '1/2/2024', 'x', 5, 0.12, true, false, null, '7e1', '$7.50']
/** what everybody sees: the columns, the values, and what a link names */
const seen = (doc: Any): string => JSON.stringify(doc.sheets.map((t: Any) => [t.id, t.rids, t.columns, t.columns.map((c: Any) => { const d = t.data[c.id]; return d?.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d?.v }), t.columns.filter((c: Any) => c.kind === 'link').map((c: Any) => linkCells(doc, t, c))]), (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v))

type Act = { say: string; do: (s: Any) => Any[] | null } | { say: 'undo' | 'redo' | 'reopen' }
const sheet = (s: Any, id: string): Any => s.doc.sheets.find((x: Any) => x.id === id), col = (s: Any): Any => sheet(s, 'o')?.columns.find((c: Any) => c.id === 'c')
const rids = (t: Any): number[] => t.rids.flatMap(([a, n]: number[]) => Array.from({ length: n }, (_, i) => a + i))
const kind = (k: string | null): Act => ({ say: `kind ${k}`, do: (s) => (col(s) ? kindPatches(s.doc, sheet(s, 'o'), col(s), k, { to: 'cl' }) : null) })
const type = (t: string): Act => ({ say: `type ${t}`, do: (s) => (!col(s) ? null : [...(col(s).kind ? kindPatches(s.doc, sheet(s, 'o'), col(s), null) : []), { op: 'setColumn', sheet: 'o', col: 'c', patch: { type: t } }]) })
const type_ = (at: number, v: Any, pick: number): Act => ({ say: `cell ${at} ${JSON.stringify(v)} ${pick}`, do: (s) => { const t = sheet(s, 'o'), c = col(s), l = t ? rids(t) : []; if (!c || !l.length) return null; const rid = l[at % l.length]; const cl = rids(sheet(s, 'cl'))
  return c.kind === 'link' ? setLinkPatches(s.doc, t, c, rid, cl.filter((_, i) => pick >> i & 1)) : [{ op: 'setCells', sheet: 'o', col: 'c', rids: [rid], v: [c.kind === 'multi' ? [...'AB'].filter((_, i) => pick >> i & 1) : v] }] } })
const act = (R: () => number): Act => {
  const pick = <T,>(l: readonly T[]): T => l[Math.floor(R() * l.length)], x = R()
  if (x < 0.24) return kind(pick([null, 'link', 'multi', 'url', 'rating', 'link', 'multi']))
  if (x < 0.36) return type(pick(['text', 'number', 'money', 'percent', 'bool', 'date']))
  if (x < 0.55) return type_(Math.floor(R() * 4), pick(TYPED), 1 + Math.floor(R() * 7))
  if (x < 0.62) { const i = Math.floor(R() * 4); return { say: `row ${i} away`, do: (s) => { const l = rids(sheet(s, 'o')); return l.length > 1 ? [{ op: 'deleteRows', sheet: 'o', rids: [l[i % l.length]] }] : null } } }
  if (x < 0.66) return { say: 'column away', do: (s) => (col(s) ? [{ op: 'removeColumn', sheet: 'o', col: 'c' }] : null) }
  if (x < 0.68) return { say: 'a record renamed', do: (s) => { const l = rids(sheet(s, 'cl')); return [{ op: 'setCells', sheet: 'cl', col: 'nm', rids: [l[0]], v: ['Zoe'] }] } }
  if (x < 0.91) return { say: 'undo' }
  return { say: R() < 0.75 ? 'redo' : 'reopen' }
}
/** null when all is well, or who saw what else, after which act */
const run = (start: Any, acts: readonly Act[]): string | null => {
  let bare = new Store(copy(start)), a = new Person('ann', copy(start)); const b = new Person('bob', copy(start)); let from = copy(start)
  for (const [n, x] of acts.entries()) {
    const go = (s: Any): string => { try { if (x.say === 'undo') s.undo(); else if (x.say === 'redo') s.redo(); else if ('do' in x) { const l = x.do(s); if (l?.length) s.commit(l) } return '' } catch (e) { return String(e).slice(0, 80) } }
    if (x.say === 'reopen') { bare = new Store(copy(bare.doc)); b.hear(a.mail()); a = a.reopen(`ann${n}`); from = null as Any; continue }
    // (a step that is refused: a store without sync has done half of it by then, and with sync it is tried on a copy first: nothing changes)
    const f = go(a.store), e = f && x.say !== 'undo' && x.say !== 'redo' ? go(new Store(copy(bare.doc))) : go(bare), want = seen(bare.doc), last = `after ${acts.slice(0, n + 1).map((y) => y.say).join(' · ')}`
    if (e !== f) return `${last}: alone “${e}”, with sync “${f}”`
    if (seen(a.store.doc) !== want) return `the one who did it, ${last}:\n          ${seen(a.store.doc)}\n          instead of\n          ${want}`
    b.hear(a.mail()); if (seen(b.store.doc) !== want) return `a colleague, ${last}:\n          ${seen(b.store.doc)}\n          instead of\n          ${want}`
  }
  const z = new Person('zed', copy(start)); z.merge(a); if (seen(z.store.doc) !== seen(bare.doc)) return `somebody who is given the state, after ${acts.map((y) => y.say).join(' · ')}:\n          ${seen(z.store.doc)}\n          instead of\n          ${seen(bare.doc)}`
  return null
}

console.log('One act after the other, by hand')
const U: Act = { say: 'undo' }, RE: Act = { say: 'redo' }, OPEN: Act = { say: 'reopen' }
const kinds = [null, 'link', 'multi', 'url', 'rating'] as const
for (const [i, name] of ['text', 'numbers', 'checkboxes', 'percents', 'dates', 'links', 'choices'].entries()) {
  const bad: string[] = []
  for (const k of kinds) for (const m of kinds) for (const l of [[kind(k), U, RE], [kind(k), OPEN, kind(m)], [kind(k), kind(m), U, U]]) { const how = run(START[i](), l); if (how) bad.push(how) }
  ok(!bad.length, `a column of ${name}, given every kind and then every other, undone and done again: as without sync`, bad[0])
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
  two('a row with choices deleted, the column made links by a colleague, and the row back: its text is there', START[6](), (a, b, say) => { a.c({ op: 'deleteRows', sheet: 'o', rids: [2] }); say(); does(b, kind('link')); say(); a.store.undo() }, [[1], [1, 2], 'x', []])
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
{
  const bad: string[] = []
  for (let n = ONLY || SEED; n < (ONLY ? ONLY + 1 : SEED + RUNS); n++) {
    const { R } = dice(n), i = Math.floor(R() * START.length); let acts = Array.from({ length: ACTS }, () => act(R)), how = run(START[i](), acts)
    if (!how) continue
    for (let k = 0; k < acts.length;) { const less = acts.filter((_, j) => j !== k), h = run(START[i](), less); if (h) { acts = less; how = h; k = 0 } else k++ }
    bad.push(`${n}: ${how}`)
  }
  ok(!bad.length, `${ONLY ? 1 : RUNS} runs of ${ACTS} acts: with sync, for a colleague and by the state it is what it is without (${bad.length} were not)`, bad.slice(0, Number(process.env.SHOW ?? 3)).join('\n        '))
}
{ // two people, apart, and then together: whatever they agree on, a column has what its kind can hold, and shows nobody else's
  const bad: string[] = [], pairs = Math.ceil(RUNS / 2)
  const wrong = (p: Any, start: Any): string | null => {
    const t = p.sh('o'), c = t?.columns.find((x: Any) => x.id === 'c'); if (!c) return null
    const d = t.data.c, v: Any[] = !d ? [] : d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v
    for (const x of v) { if (Array.isArray(x) && c.kind !== 'link' && c.kind !== 'multi') return `a list in a column of ${c.kind ?? c.type}: ${JSON.stringify(x)}`; if (Array.isArray(x) && x.some((y) => typeof y !== (c.kind === 'link' ? 'number' : 'string'))) return `in a column of ${c.kind}: ${JSON.stringify(x)}`; if (typeof x === 'number' && c.kind === 'link') return `a number among links: ${x}` }
    void start; return null
  }
  const apart = (start: Any, x: readonly Act[], y: readonly Act[], late: number, state: boolean): string | null => {
    const a = new Person('ann', copy(start)), b = new Person('bob', copy(start)); for (let i = 0; i < late; i++) b.c({ op: 'setTitle', title: `t${i}` })
    for (const [p, l] of [[a, x], [b, y]] as Any) for (const z of l) { try { if (z.say === 'undo') p.store.undo(); else if (z.say === 'redo') p.store.redo(); else if ('do' in z) { const q = z.do(p.store); if (q?.length) p.c(q) } } catch { /* refused */ } }
    if (state) { const c = b.reopen('bob'); b.merge(a); a.merge(c) }
    for (let i = 0; i < 4; i++) { const m = a.mail(), n = b.mail(); a.hear(n); b.hear(m) }
    const how = wrong(a, start) ?? wrong(b, start) ?? (seen(a.store.doc) === seen(b.store.doc) ? null : `not the same:\n          ${seen(a.store.doc)}\n          ${seen(b.store.doc)}`)
    return how && `${x.map((z) => z.say).join(' · ')} | ${y.map((z) => z.say).join(' · ')} (${late}, ${state ? 'state' : 'edits'}): ${how}`
  }
  for (let n = SEED; n < SEED + pairs; n++) {
    const { R, I } = dice(n + 5e8), start = START[I(START.length)](), late = I(8), state = R() < 0.5; let l = [0, 1].map(() => Array.from({ length: 1 + I(3) }, () => act(R))), how = apart(start, l[0], l[1], late, state)
    if (!how) continue
    for (let go = true; go;) { go = false; for (const w of [0, 1]) for (let k = 0; k < l[w].length; k++) { const less = l.map((x, i) => (i === w ? x.filter((_, j) => j !== k) : x)), h = apart(start, less[0], less[1], late, state); if (h) { l = less; how = h; go = true } } }
    bad.push(`${n}: ${JSON.stringify(start.sheets[0].data.c.v)} ${how}`)
  }
  ok(!bad.length, `${pairs} times two people apart, one to three acts each: the same for both, and of the column's kind (${bad.length} were not)`, bad.slice(0, Number(process.env.SHOW ?? 3)).join('\n        '))
}
ok(!failed.length, 'no edit threw while it was made', failed.slice(0, 3))
console.warn = warn
console.log(`\n${failures ? `FAILED ${failures} of` : 'ok:'} ${checks} checks`)
process.exit(failures ? 1 : 0)
