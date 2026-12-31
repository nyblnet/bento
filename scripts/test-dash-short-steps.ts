#!/usr/bin/env node
// SHORT STEPS ON ONE COLUMN: two or three people give it types and kinds, write into it, take that back and do it again.
//
//   node scripts/test-dash-short-steps.ts
//   ONLY=301594 node scripts/test-dash-short-steps.ts                     one of them, act by act
//   RUNS=60000 FROM=1 PEOPLE=3 GONE=1 node scripts/test-dash-short-steps.ts    more of them; three people; the row and the column deleted among the acts
//
// 4 to 8 acts by chance, each heard at once or not. In the end everybody has heard everything: all show the same, and no number stands as a text
// among numbers (test-dash-number-texts.ts). 60,000 take a minute. Of the code before 2026-12-29, 602 of 60,000 left such a text; of the first
// answer to that, which made the numbers unseen in the middle of a step, 4 of 60,000 ended with two copies that differed.

import { Win, copy, sharedBook } from './lib/dash-live-room.ts'
import { Typed, later } from './lib/dash-typed.ts'
import { ordinary } from './lib/dash-ordinary.ts'
const { setColumnType } = await import('../dash/src/store.ts') as any, { readAs } = await import('../dash/src/cellprops.ts') as any
const { kindPatches, gateKindWrites } = await import('../dash/src/kinds.ts') as any, { asWritten } = await import('../dash/src/sync/value.ts') as any
const F: any = await sharedBook(); F.sheets = F.sheets.filter((s: any) => s.id === 't')
F.sheets.push({ id: 'z', name: 'Z', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'n', name: 'N', type: 'text' }], data: { n: { enc: 'raw', v: ['2', 'Bo', '007'] } } })
const prng = (a: number) => (): number => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const own = (w: any): any[] => copy(w.session.log.filter((o: any) => o.a === w.session.actor)), T = (w: any): any => w.doc.sheets.find((s: any) => s.id === 't'), C = (w: any): any => T(w).columns.find((c: any) => c.id === 'b')
const V: Array<[string, any[]]> = [['text', ['2', '007', 'x', '4']], ['number', [2, '12%', '007', 5]], ['money', [2, 3.5, 4, 5]], ['percent', [0.5, 1, 2, 0.12]], ['bool', [true, false, true, 'x']], ['text', ['2', '3', '2', '3']], ['date', ['2024-03-01', '2024-03-02', 'x', null]],
  // (with empty cells: a value typed in one of them was lost when a colleague took a type back)
  ['number', [2, null, null, 5]], ['text', [null, 'x', null, '4']], ['bool', [null, true, null, null]]]
const TO = ['text', 'number', 'money', 'percent', 'bool', 'date', 'enum'], KIND = ['link', 'multi', 'url', null]
/** from this seed on a lookup and a rollup are among the kinds, also picked once more: they keep no values */
const LOOK = 1_000_000
const RUNS = Number(process.env.RUNS ?? 6000), ONLY = Number(process.env.ONLY ?? 0), FROM = ONLY || Number(process.env.FROM ?? 1), PEOPLE = Number(process.env.PEOPLE ?? 2), GONE = !!process.env.GONE
const real = Math.random, warn = console.warn; if (!ONLY) console.warn = () => {}
const apart: string[] = [], texts: string[] = [], gone: string[] = [], typed = new Typed(); let acted = 0
const text = (w: any): string => { const c = C(w), d = T(w).data.b; return c ? `${c.kind ?? c.type} ${JSON.stringify(d?.enc === 'dict' ? d.idx.map((i: any) => (i === null ? null : d.dict[i])) : d?.v)}` : 'no column' }
// (…and those that were wrong once: a link to record 3 taken for the text "3"; a value whose writer is told; a lookup taken back, and what had stood there from the start was gone)
const ONCE = ONLY || PEOPLE !== 2 ? [] : GONE ? [18005567, 24006457, 27018434, 1018579] : [28654, 169571, 1014551, 1008148, 1022380, 1031860, 1005306, 2023325, 2027229, 2023827, 2036611, 2038496, 1030931, 1006363, 1104937, 1124680, 10011072, 10004249, 22048593]
const MORE = ONLY || FROM !== 1 ? 0 : Math.ceil(RUNS / 2) // (…and half as many with lookups, more undo, and every other pair live)
for (const seed of [...ONCE, ...Array.from({ length: ONLY ? 1 : RUNS }, (_, i) => FROM + i), ...Array.from({ length: MORE }, (_, i) => LOOK + i)]) {
  const r = prng(seed), pick = <X>(l: X[]): X => l[Math.floor(r() * l.length)], f = copy(F), c0 = T({ doc: f }).columns[1], [type, v] = pick(V); c0.type = type; if (r() < 0.7) c0.seen = type; T({ doc: f }).data.b = { enc: 'raw', v }
  // (every other one starts with what an ordinary workbook has)
  const has = seed % 2 ? ordinary(f, r) : [], first = T({ doc: f }).rids, ROW = first.some(([a, l]: any) => a <= 2 && 2 < a + l) ? 2 : first[0][0]; if (ONLY) console.log('  starts with', has.join(', ') || 'full tables')
  typed.forget(); typed.begins(f); let k = 0; const mk = (i: number): any => { Math.random = () => (((i + seed) % PEOPLE) * 0.3 + 0.1 + (++k % 7) / 100); const w: any = new Win(copy(f)); Math.random = real; typed.watch(w); return w } // (whose name is the lesser)
  const W = Array.from({ length: PEOPLE }, (_, i) => mk(i)), at = W.map(() => W.map(() => 0)), acts: string[] = []
  const give = (i: number, to?: number): void => { const l = own(W[i]); W.forEach((w, j) => { if (j === i || (to !== undefined && j !== to)) return; const n = at[i][j]; at[i][j] = l.length; w.session.applyRemote(copy(l.slice(n))) }) }, all = (n: number): void => { while (n--) W.forEach((_, i) => give(i)) }
  for (let n = 4 + Math.floor(r() * 5); n--;) {
    const i = Math.floor(r() * PEOPLE), w = W[i], y_ = r(), x = seed >= LOOK ? [0.1, 0.3, 0.5, 0.5, 0.5, 0.5, 0.3, 0.7, 0.8, 0.8, 0.3, 0.9][Math.floor(y_ * 12)] : y_ /* (there more is taken back, and less is made another type) */, c = C(w), who = 'abc'[i], was = acts.length
    try {
      if (GONE && r() < 0.2) {
        if (r() < 0.5) { if (!c) continue; w.commit({ op: 'removeColumn', sheet: 't', col: 'b' }); acts.push(`${who}: column away`) }
        else { if (!T(w).rids.some(([a, l]: any) => a <= ROW && ROW < a + l)) continue; w.commit({ op: 'deleteRows', sheet: 't', rids: [ROW] }); acts.push(`${who}: row away`) }
      } else if (x < 0.22) { const t = pick(TO); if (!c || c.kind) continue; setColumnType(w.store, 't', 'b', t, () => {}, readAs); acts.push(`${who}: ${t}`) }
      else if (x < 0.4) { const t = pick(seed >= LOOK ? [...KIND, 'lookup', 'rollup', 'lookup'] : KIND); if (!c || ((c.kind ?? null) === t && !(t && /^(lookup|rollup)$/.test(t)))) continue; w.store.commit(kindPatches(w.doc, T(w), c, t, { to: 'z', via: 'a', field: 'n' })); acts.push(`${who}: ${t ?? 'plain'}`) }
      else if (x < 0.6) { w.store.undo(); acts.push(`${who} takes back`) } else if (x < 0.75) { w.store.redo(); acts.push(`${who} again`) }
      else if (x < 0.82) { const y = pick(['007', '5', 7, 'x']); if (!c) continue; w.store.commit(gateKindWrites(w.doc, [{ op: 'setCells', sheet: 't', col: 'b', rids: [ROW], v: [y] }])); acts.push(`${who} writes ${JSON.stringify(y)}`) }
      else if (x < 0.92) { const to = PEOPLE > 2 && r() < 0.5 ? (i + 1 + Math.floor(r() * (PEOPLE - 1))) % PEOPLE : undefined; give(i, to); acts.push(`${who} is heard${to === undefined ? '' : ` by ${'abc'[to]}`}`) } else { all(3); acts.push('all hear all') }
    } catch (e) { if (ONLY) console.log('refused:', String((e as Error).message).slice(0, 120)) }
    if (seed >= LOOK && seed % 2) all(3) // (every other one of these: both are live)
    acted += acts.length - was
    if (ONLY && acts.length > was) console.log(`  ${acts.at(-1)!.padEnd(18)}`, W.map(text).join('  |  '))
  }
  later(10); all(5)
  const l = W.map(text), c = C(W[0]), say = (): string => `${seed}: ${type}${c0.seen ? ', guessed,' : ''} ${JSON.stringify(v)}: ${acts.join(', ')} => ${l.join(' | ')}`
  if (l.some((x) => x !== l[0]) || W.some((w) => JSON.stringify(T(w).rids) !== JSON.stringify(T(W[0]).rids))) apart.push(say())
  else if (c && ['number', 'money', 'percent', 'bool'].includes(c.type) && c.kind !== 'link' && c.kind !== 'multi' && JSON.parse(l[0].slice(l[0].indexOf('['))).some((x: any) => asWritten(x, c) !== x)) texts.push(say())
  // (two seconds go by for people: what stands no more, and whose writer was told and can put it back, is not lost: docs/dash-collab.md §6.9g)
  for (const w of W) w.session.clashNow()
  const lost = [...new Set(W.flatMap((w) => typed.lost(w)))].filter((x) => !x.startsWith('[its writer was told')); if (lost.length) gone.push(`${say()} || ${lost.join('; ')}`)
  for (const w of W) w.close()
}
console.warn = warn
for (const [what, list] of [['lose what was typed last', gone], ['end with copies that differ', apart], ['leave a number as a text among numbers', texts]] as const) {
  console.log(`  ${list.length ? 'FAIL ' : 'ok   '} ${list.length} of ${(ONLY ? 1 : RUNS) + MORE} ${what}`)
  for (const x of list.sort((a, b) => a.length - b.length).slice(0, 4)) console.log(`        ${x.slice(0, 420)}`)
}
console.log(`  ${acted > (ONLY ? 0 : RUNS * 3) ? 'ok   ' : 'FAIL '} control: ${acted} acts were done`)
const failed = gone.length + apart.length + texts.length || acted <= (ONLY ? 0 : RUNS * 3)
console.log(failed ? '\nFAILED' : '\nok')
process.exit(failed ? 1 : 0)
