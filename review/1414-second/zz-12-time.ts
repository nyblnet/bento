// size and time in a 2 MB document
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const V: any = { now: (await import('../slides/src/sync/crdt.ts') as any).SyncState, main: (await import('./zz-main/slides/src/sync/crdt.ts') as any).SyncState }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)), box = (id: string, html: string) => ({ id, type: 'text', html })
const base = () => ({ title: 'd', theme: {}, slides: Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, background: '#fff', notes: '', elements: Array.from({ length: 10 }, (_, j) => box(`e${j}`, 'word '.repeat(200))) })) }) as any
const med = (f: () => void, n = 9) => { const t: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); f(); t.push(performance.now() - a) } return Math.round(t.sort((a, b) => a - b)[n >> 1] * 10) / 10 }
for (const round of [1, 2]) for (const [v, E] of Object.entries(V) as any) for (const waits of [0, 100, 3000]) {
  const c = { st: new E('c'), doc: base() } as any; c.st.adopt(c.doc)
  for (let i = 0; i < 100; i++) { const w = copy(c.doc); c.doc.slides[i].elements[0].html += 'x'; c.st.diff(w, c.doc, { text: true }) } // 100 texts with a history
  const ops = Array.from({ length: waits }, (_, i) => ({ a: `w${i % 5}`, s: Math.floor(i / 5) + 1, l: 200 + i, op: 'txt', el: `s1\u001fnever${i % 20}`, sd: [1, 'q'], ins: [{ at: '^', toks: ['a', 'b'] }] })); c.st.apply(c.doc, copy(ops))
  let j: any; const save = med(() => { j = JSON.stringify(c.st.toJSON()) }), was = copy(c.doc), flush = med(() => { c.st.diff(was, c.doc, { text: true }) }), open = med(() => { E.fromJSON('n', JSON.parse(j)) })
  const rdoc = copy(c.doc), join = med(() => { const d = { st: new E('d'), doc: base() } as any; d.st.adopt(d.doc); d.st.mergeSnapshot(d.doc, rdoc, JSON.parse(j)) }, 5), d = { st: new E('d'), doc: base() } as any; d.st.adopt(d.doc); d.st.mergeSnapshot(d.doc, rdoc, JSON.parse(j)); const again = med(() => { d.st.mergeSnapshot(d.doc, rdoc, JSON.parse(j)) }, 5)
  const box1 = med(() => { c.st.apply(c.doc, [{ a: 'zz' + Math.random(), s: 1, l: 5, op: 'set', k: 'title', v: 'q' }]) })
  if (round === 2) console.log(`${v.padEnd(5)}${String(waits).padStart(5)} waiting: doc ${Math.round(JSON.stringify(c.doc).length / 1000)} KB, state ${Math.round(j.length / 1000)} KB; state for a save ${save} ms, diff ${flush}, open ${open}, join ${join}, merge again ${again}, one edit from others ${box1} ms`)
}
