// damaged or hostile `wait`; talk's timer; the limit
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const E = (await import('../slides/src/sync/crdt.ts') as any).SyncState, copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const box = (id: string, html: string) => ({ id, type: 'text', html })
const base = (big = 0) => ({ title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [box('o', 'old'), ...(big ? [box('B', 'x'.repeat(big))] : [])] }] }) as any
const open = (n: string, state?: any, doc = base()) => { const c = { st: state ? E.fromJSON(n, copy(state)) : new E(n), doc } as any; c.st.adopt(c.doc); return c }
const clean = () => { const c = open('z'); return copy(c.st.toJSON()) }
const time = (f: () => void) => { const t = performance.now(); f(); return Math.round(performance.now() - t) }
const el = 's\u001fnever'
const cases: Record<string, any> = {
  '50,000 sets of different keys': Array.from({ length: 50000 }, (_, i) => ({ a: 'h', s: i + 1, l: 1, op: 'set', sl: 's', el, k: `k${i}`, v: 1 })),
  '50,000 letters, each after the one before, listed backwards': Array.from({ length: 50000 }, (_, i) => ({ a: 'h', s: i + 1, l: i + 2, op: 'txt', el: 's\u001fo', sd: [0, 'hx'], ins: [{ at: i ? `${i + 1}.h.0` : '^', toks: ['a'] }] })).reverse(),
  '50,000 edits after gaps, one author each': Array.from({ length: 50000 }, (_, i) => ({ a: 'h' + i, s: 9, l: 1, op: 'set', k: 'title', v: 'x' })),
  '50,000 for one author after a gap, backwards': Array.from({ length: 50000 }, (_, i) => ({ a: 'h', s: 60000 - i, l: 1, op: 'set', k: 'title', v: 'x' + i })),
}
for (const [name, wait] of Object.entries(cases)) for (const claimed of [true, false]) {
  const st = clean(); if (claimed) for (const o of wait) st.vv[o.a] = Math.max(st.vv[o.a] ?? 0, o.s); st.wait = wait
  let c: any, d: any, e: any; const o = time(() => { c = open('c', st) }), s = time(() => { c.st.toJSON() }), m = time(() => { d = open('d'); d.st.mergeSnapshot(d.doc, base(), copy(st)) }), m2 = time(() => { d.st.mergeSnapshot(d.doc, base(), copy(st)) }), g = time(() => { void d.st.gapKey })
  console.log(`${name}${claimed ? '' : ' (vv does not claim them)'}: open ${o} ms, state ${s} ms, merge ${m} ms, again ${m2} ms, gapKey ${g} ms, kept ${c.st.toJSON().wait?.length ?? 0} / ${JSON.stringify(c.st.toJSON().wait ?? '').length}`)
}
{ // seed right, so they are applied: chain backwards, waiting for the box, which then comes
  const a = open('a'), was = copy(a.doc); a.doc.slides[0].elements.push(box('n', '')); const ins = copy(a.st.diff(was, a.doc, { text: true })), a2 = open('a2', a.st.toJSON(), copy(a.doc)), ops: any[] = []
  for (let i = 0; i < 3000; i++) { const w = copy(a2.doc); a2.doc.slides[0].elements[1].html += 'a'; ops.push(...copy(a2.st.diff(w, a2.doc, { text: true }))) }
  for (const [n, list] of [['in order', ops], ['backwards', ops.slice().reverse()]] as any) { const st = clean(); st.vv.a2 = 3000; st.wait = list; const c = open('c', st); let err = ''; const t = time(() => { try { c.st.apply(c.doc, copy(ins)) } catch (e: any) { err = String(e).slice(0, 60) } }); console.log(`3,000 typed letters wait (${JSON.stringify(ops).length} characters), ${n}; the box comes: ${t} ms, ${c.doc.slides[0].elements[1]?.html.length} letters ${err}`)
    const h = open('h'), t2 = time(() => { try { h.st.mergeSnapshot(h.doc, copy(a.doc), { ...copy(a.st.toJSON()), vv: { ...a.st.vv, a2: 3000 }, wait: copy(list) }) } catch (e: any) { err = String(e).slice(0, 60) } }); console.log(`    the same in a snapshot with the box: ${t2} ms, ${h.doc.slides[0].elements[1]?.html.length} letters ${err}`) }
}
// contents
const odd: any[] = [
  { a: 'h', s: 1, l: 2 ** 53, op: 'set', k: 'title', v: 'HIJACK' }, { a: 'h', s: 2, l: 2 ** 53, op: 'ins', kind: 'element', id: el, sl: 's', ord: 'k', node: null }, { a: 'h', s: 3, l: null, op: 'set', sl: 's', el, k: 'x', v: 1 },
  { a: 'h', s: 4, l: 3, op: 'nonsense' }, { a: 'h', s: 5, l: 3, op: 'txt', el, sd: [null, 'q'], ins: [{ at: 7, toks: ['x'] }] }, { a: 'h', s: 6, l: 3, op: 'set', sl: 's', el: '', k: 'x', v: 1 }, { a: 'h', s: 7, l: 3, op: 'set', el: null, k: 'toString', v: 1 }, { a: 'h', s: 8, l: 3, op: 'ord', kind: 'element', id: 's\u001ftoString', ord: 'k', sl: 's' },
  { a: 'toString', s: 1, l: 3, op: 'set', k: 'lang', v: 'x' }, { a: 'h', s: 9, l: 3, op: 'txt', el: 'toString', sd: [1, 'q'] }, { a: 'h', s: 10, l: 3, op: 'del', kind: 'slide', id: 's', cas: null }, { a: 'h', s: 11, l: 3, op: 'txt', el: 's\u001fo', sd: [1, 'q'], ins: [{ toks: ['x'] }] }, { a: 'h', s: 12, l: 3, op: 'txt', el, sd: [1, 'q'], base: '', del: null, ins: [{ at: '^', toks: [] }] }, { a: 'h', s: 13, l: 3, op: 'set', k: 'collab', v: {} }, { a: 'h', s: 14, l: 3, op: 'set', k: 'docId', v: 'x' }, { a: 'h', s: 2 ** 53 - 1, l: 3, op: 'set', k: 'title', v: 'x' },
]
let threw = 0
for (const o of odd) for (const claim of [0, 1]) for (const extra of [{}, { lamport: 5 }]) {
  const st = { ...clean(), ...extra, wait: [o] }; if (claim) st.vv[o.a] = o.s
  try { const c = open('c', st); const j = copy(c.st.toJSON()); const d = open('d'); for (let i = 0; i < 3; i++) d.st.mergeSnapshot(d.doc, copy(c.doc), copy(j)); d.st.toJSON(); const x = open('x'); for (let i = 0; i < 3; i++) x.st.mergeSnapshot(x.doc, base(), copy(st)); x.st.apply(x.doc, [{ a: 'v', s: 1, l: 4, op: 'ins', kind: 'element', id: el, sl: 's', ord: 'k', node: box('never', '') }]); const w = copy(x.doc); x.doc.title += '!'; x.st.diff(w, x.doc, { text: true }); x.st.toJSON()
    if (c.st.lamport > 10 || x.st.lamport > 100 || x.doc.title !== 'd!' || x.doc.slides[0]?.elements[0]?.html !== 'old') console.log(`${JSON.stringify(o).slice(0, 110)} claimed ${claim}: honest copy that opened it clock ${c.st.lamport}; merged directly: clock ${x.st.lamport} title ${x.doc.title} slides ${x.doc.slides.length}; second hand: clock ${d.st.lamport} title ${d.doc.title}`)
  } catch (e: any) { threw++; console.log('THREW', JSON.stringify(o).slice(0, 120), claim, e.stack.split('\n').slice(0, 3).join(' ')) }
}
console.log('threw', threw)
