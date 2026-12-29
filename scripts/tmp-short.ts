import { Win, copy, sharedBook } from './lib/dash-live-room.ts'
const { setColumnType } = await import('../dash/src/store.ts') as any, { readAs } = await import('../dash/src/cellprops.ts') as any, { kindPatches, gateKindWrites } = await import('../dash/src/kinds.ts') as any, { readBack } = await import('../dash/src/import.ts') as any
const F: any = await sharedBook(); F.sheets = F.sheets.filter((s: any) => s.id === 't'); F.sheets.push({ id: 'z', name: 'Z', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'n', name: 'N', type: 'text' }], data: { n: { enc: 'raw', v: ['2', 'Bo', '007'] } } })
const prng = (a: number) => () => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const own = (w: any): any[] => copy(w.session.log.filter((o: any) => o.a === w.session.actor)), T = (w: any) => w.doc.sheets.find((s: any) => s.id === 't'), C = (w: any) => T(w).columns.find((c: any) => c.id === 'b')
const V: Array<[string, any[]]> = [['text', ['2', '007', 'x', '4']], ['number', [2, '12%', '007', 5]], ['money', [2, 3.5, 4, 5]], ['percent', [0.5, 1, 2, 0.12]], ['bool', [true, false, true, 'x']], ['text', ['2', '3', '2', '3']], ['date', ['2024-03-01', '2024-03-02', 'x', null]]]
const TO = ['text', 'number', 'money', 'percent', 'bool', 'date', 'enum'], KIND = ['link', 'multi', 'url', null]
const N = Number(process.env.N ?? 6000), FROM = Number(process.env.FROM ?? 1), ONLY = Number(process.env.ONLY ?? 0), bad: Record<string, string[]> = {}
const real = Math.random
for (let seed = ONLY || FROM; seed < (ONLY ? ONLY + 1 : FROM + N); seed++) {
  const r = prng(seed), pick = <X>(l: X[]): X => l[Math.floor(r() * l.length)], f = copy(F), c = T({ doc: f }).columns[1], [type, v] = pick(V); c.type = type; if (r() < 0.7) c.seen = type; T({ doc: f }).data.b = { enc: 'raw', v }
  let k = 0; const mk = (i: number) => { Math.random = () => (i * 0.3 + 0.1 + (++k % 7) / 100); const w: any = new Win(copy(f)); Math.random = real; return w }
  const W = [mk(seed % 2), mk(1 - seed % 2)], at = W.map(() => 0), acts: string[] = []
  const give = (i: number) => { const l = own(W[i]), n = at[i]; at[i] = l.length; W[1 - i].session.applyRemote(l.slice(n)) }, text = (w: any) => { const c = C(w), d = T(w).data.b; return `${c?.kind ?? c?.type} ${JSON.stringify(d?.enc === 'dict' ? d.idx.map((i: any) => (i === null ? null : d.dict[i])) : d?.v)}` }
  for (let n = 4 + Math.floor(r() * 5); n--;) {
    const i = r() < 0.5 ? 0 : 1, w = W[i], x = r(), c = C(w), who = 'ab'[i]
    try {
      if (x < 0.22) { const t = pick(TO); if (c.kind) continue; setColumnType(w.store, 't', 'b', t, () => {}, readAs); acts.push(`${who}:${t}`) }
      else if (x < 0.4) { const t = pick(KIND); if ((c.kind ?? null) === t) continue; w.store.commit(kindPatches(w.doc, T(w), c, t, { to: 'z' })); acts.push(`${who}:${t ?? 'plain'}`) }
      else if (x < 0.6) { w.store.undo(); acts.push(`${who} undo`) } else if (x < 0.75) { w.store.redo(); acts.push(`${who} redo`) }
      else if (x < 0.82) { const y = pick(['007', '5', 7, 'x']); w.store.commit(gateKindWrites(w.doc, [{ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [y] }])); acts.push(`${who} types ${JSON.stringify(y)}`) }
      else if (x < 0.92) { give(i); acts.push(`${who} heard`) } else { for (let j = 0; j < 3; j++) { give(0); give(1) } acts.push('all') }
      if (ONLY) console.log(acts.at(-1), '|', text(W[0]), '|', text(W[1]))
    } catch (e) { if (ONLY) console.log('refused', String(e).slice(0, 80)) }
  }
  for (let j = 0; j < 4; j++) { give(0); give(1) }
  const a = text(W[0]), b = text(W[1]), say = (k: string) => (bad[k] ??= []).push(`${seed}: ${type}${c.seen ? ' guessed' : ''} ${JSON.stringify(v)}: ${acts.join(', ')} => ${a} | ${b}`)
  if (a !== b) say('apart'); else { const c = C(W[0]); if (['number', 'money', 'percent', 'bool'].includes(c.type) && c.kind !== 'link' && c.kind !== 'multi' && JSON.parse(a.slice(a.indexOf('['))).some((x: any) => typeof x === 'string' && String(readBack(x, c.type)) === x && readBack(x, c.type) !== x)) say('text') }
  for (const w of W) w.close()
}
for (const [k, l] of Object.entries(bad)) { console.log(k, l.length); for (const x of l.sort((a, b) => a.length - b.length).slice(0, Number(process.env.SHOW ?? 4))) console.log('  ', x.slice(0, 330)) }
console.log(N, 'done'); process.exit(0)
