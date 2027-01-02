// random lives on the engine. argv: engine seeds first GAP ; env V=1 detail, NOSNAP, NOFILE
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const [which, N, S0, GAP] = [process.argv[2], Number(process.argv[3] ?? 300), Number(process.argv[4] ?? 1), Number(process.argv[5] ?? 0)]
const E = (await import(which === 'now' ? '../slides/src/sync/crdt.ts' : which === 'old' ? './lib/sync-baseline-frozen.ts' : `./zz-${which}/slides/src/sync/crdt.ts`) as any).SyncState
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const rng = (s: number) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const box = (id: string, html: string) => ({ id, type: 'text', html, x: 0 })
const slide = (id: string, ...elements: any[]) => ({ id, background: '#fff', notes: '', elements })
const base = () => ({ title: 'd', theme: {}, slides: [slide('s', box('o', 'old'), box('q', 'qq')), slide('t', box('p', 'pp'))] }) as any
const tally: any = {}; let bad = 0, waited = 0, left = 0, ms = 0
const STRUCT = !process.env.NOSTRUCT
for (let seed = S0; seed < S0 + N; seed++) {
  const r = rng(seed), pick = (n: number) => Math.floor(r() * n), log: string[] = []
  let made = 0, inc = 0
  const streams: Record<string, any[]> = {}
  const mk = (n: string) => { const c: any = { n, st: new E(n), doc: base(), bin: [], sent: {} }; c.st.adopt(c.doc); streams[n] = []; return c }
  const P = ['a', 'b', 'c', 'd'].map(mk)
  const edit = (c: any, what: string, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); const o = copy(c.st.diff(was, c.doc, { text: true })) as any[]; c.st.restoreLimbo?.(c.doc, c.doc.slides.map((s: any) => s.id)); streams[c.n].push(...o); if (o.length) log.push(`${c.n} ${what} [${o.map((x) => `${x.op}${x.s}@${x.l}`)}]`) }
  const act = (c: any) => {
    const d = c.doc, k = pick(STRUCT ? 14 : 9), sl = d.slides[pick(d.slides.length)], el = sl?.elements[pick(sl.elements.length)]
    if (k < 4 && el) edit(c, `type ${sl.id}/${el.id}`, () => { const h = String(el.html ?? ''), at = pick(h.length + 1); el.html = r() < 0.7 ? h.slice(0, at) + 'ABCDEFGH'[pick(8)] + (made++ % 10) + h.slice(at) : h.slice(0, at) + h.slice(at + 2) })
    else if (k < 5 && el) edit(c, `x ${sl.id}/${el.id}`, () => { el.x = ++made })
    else if (k < 6 && sl) edit(c, `add ${sl.id}`, () => { sl.elements.splice(pick(sl.elements.length + 1), 0, box(`n${made++}`, 'new')) })
    else if (k < 7 && el) edit(c, `del ${sl.id}/${el.id}`, () => { c.bin.push([sl.id, copy(el)]); sl.elements.splice(sl.elements.indexOf(el), 1) })
    else if (k < 8 && c.bin.length) { const [sid, e] = c.bin.pop(), s = d.slides.find((x: any) => x.id === sid); if (s && !s.elements.some((x: any) => x.id === e.id)) edit(c, `undel ${sid}/${e.id}`, () => { s.elements.push(e) }) }
    else if (k < 9) edit(c, 'title', () => { d.title = `t${made++}` })
    else if (k < 10 && d.slides.length > 1) edit(c, `delslide ${sl.id}`, () => { c.sbin = copy(sl); d.slides.splice(d.slides.indexOf(sl), 1) })
    else if (k < 11 && c.sbin && !d.slides.some((s: any) => s.id === c.sbin.id)) edit(c, `undelslide ${c.sbin.id}`, () => { d.slides.splice(pick(d.slides.length + 1), 0, c.sbin); c.sbin = null })
    else if (k < 12 && el && d.slides.length > 1) { const to = d.slides[pick(d.slides.length)]; if (to !== sl && !to.elements.some((x: any) => x.id === el.id)) edit(c, `move ${sl.id}/${el.id}>${to.id}`, () => { sl.elements.splice(sl.elements.indexOf(el), 1); to.elements.push(el) }) }
    else if (k < 13 && sl) edit(c, `addslide`, () => { d.slides.push(slide(`S${made++}`, box('m', 'mm'))) })
    else if (k < 14 && sl) edit(c, 'order', () => { sl.elements.reverse() })
  }
  const recv = (c: any) => {
    const names = Object.keys(streams).filter((n) => n !== c.n), n = names[pick(names.length)], got = c.sent[n] ?? 0, st = streams[n]
    if (got >= st.length) return
    if (GAP && r() < GAP) { const i = got + pick(st.length - got); c.st.apply(c.doc, copy([st[i]])); log.push(`${c.n} << ${n}${st[i].s} (skip)`); return }
    const to = got + 1 + pick(Math.min(4, st.length - got)); c.st.apply(c.doc, copy(st.slice(got, to))); c.sent[n] = to; log.push(`${c.n} < ${n}${st[got].s}..${st[to - 1].s}`)
  }
  const t0 = performance.now()
  try {
    for (let step = 0; step < 60; step++) {
      const c = P[pick(4)], k = r()
      if (k < 0.45) act(c); else if (k < 0.8) recv(c)
      else if (k < 0.9 && !process.env.NOFILE) { const n = `${'abcd'[P.indexOf(c)]}${++inc}`; const j = copy(c.st.toJSON()); if (j.wait) waited++; c.st = E.fromJSON(n, j); c.doc = copy(c.doc); c.st.adopt(c.doc); c.n = n; streams[n] = []; log.push(`${n} REOPEN`) }
      else if (!process.env.NOSNAP) { const o = P[pick(4)]; if (o !== c) { const j = copy(o.st.toJSON()); if (j.wait) waited++; for (let i = 0; i < 1 + pick(2); i++) c.st.mergeSnapshot(c.doc, copy(o.doc), copy(j)); log.push(`${c.n} <<= ${o.n}`) } }
    }
    // FRESH: whoever joins from a copy's stored state, and then gets every edit
    if (process.env.FRESH) for (const c of P.slice()) { const j = { n: 'j' + c.n, st: new E('j' + c.n), doc: base() } as any; j.st.adopt(j.doc); j.st.mergeSnapshot(j.doc, copy(c.doc), copy(c.st.toJSON())); P.push(j) }
    for (const c of P) for (const n in streams) if (n !== c.n) c.st.apply(c.doc, copy(streams[n]))
  } catch (e: any) { bad++; console.log(`seed ${seed} THREW ${e.stack.split('\n').slice(0, 3)}`); continue }
  ms += performance.now() - t0
  // the relay has all edits; nobody has an edit the others lack
  const show = (c: any) => c.doc.title + ' ' + c.doc.slides.map((s: any) => `${s.id}[${s.elements.map((e: any) => `${e.id}:${e.html}:${e.x}`)}]`).join(' ')
  const ends = P.map(show)
  if (P.some((c) => c.st.toJSON().wait)) left++
  if (new Set(ends).size > 1) { bad++; if (process.env.V) { console.log(`seed ${seed}\n   ${log.join('\n   ')}`); P.forEach((c, i) => console.log(c.n, ends[i])) } tally[seed] = 1 }
  // and after everybody merged everybody's snapshot, twice
  for (let k = 0; k < 2; k++) for (const c of P) for (const o of P) if (o !== c) c.st.mergeSnapshot(c.doc, copy(o.doc), copy(o.st.toJSON()))
  if (new Set(P.map(show)).size > 1) tally.afterMerge = (tally.afterMerge ?? 0) + 1
}
const { afterMerge = 0, ...seeds } = tally
console.log(`${which} gap ${GAP}: ${N} lives, ${bad} end apart after all edits, ${afterMerge} still after merging all copies; ${waited} states with waiting edits, ${left} lives end with some left; ${Math.round(ms)} ms; seeds ${Object.keys(seeds).join(' ').slice(0, 6000)}`)
