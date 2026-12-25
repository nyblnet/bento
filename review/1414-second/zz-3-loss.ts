// work lost by what `wait` leaves out
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const V: any = { now: (await import('../slides/src/sync/crdt.ts') as any).SyncState, f3: (await import('./zz-f3/slides/src/sync/crdt.ts') as any).SyncState, main: (await import('./zz-main/slides/src/sync/crdt.ts') as any).SyncState }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const box = (id: string, html: string) => ({ id, type: 'text', html })
const slide = (id: string, ...elements: any[]) => ({ id, background: '#fff', notes: '', elements })
const base = () => ({ title: 'd', theme: {}, slides: [slide('s', box('o', 'old')), slide('t', box('p', 'p'))] }) as any
for (const [v, E] of Object.entries(V) as any) {
  const open = (n: string) => { const c = { st: new E(n), doc: base() } as any; c.st.adopt(c.doc); return c }
  const edit = (c: any, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); const o = copy(c.st.diff(was, c.doc, { text: true })) as any[]; c.st.restoreLimbo(c.doc, c.doc.slides.map((s: any) => s.id)); return o }
  const again = (c: any, n: string) => { const x = { st: E.fromJSON(n, copy(c.st.toJSON())), doc: copy(c.doc) }; x.st.adopt(x.doc); return x }
  const show = (c: any) => c.doc.slides.map((s: any) => `${s.id}[${s.elements.map((e: any) => `${e.id}:${String(e.html).slice(0, 20)}${e.x ? ` x${e.x}` : ''}`)}]`).join(' ') + (c.st.toJSON().wait ? ` WAITS ${c.st.toJSON().wait.length}` : '')
  const snap = (to: any, from: any) => to.st.mergeSnapshot(to.doc, copy(from.doc), copy(from.st.toJSON()))
  console.log(v)
  { // a slide deleted by Ben, who does not know Ann's box on it; undone. Cem got what Ann typed before the box
    const a = open('a'), b = open('b'), c = open('c')
    const e0 = edit(a, (d) => d.slides[1].elements.push(box('n', 'box'))), a2 = again(a, 'a2')
    const e1 = [...edit(a2, (d) => { d.slides[1].elements[1].html = 'box typed' }), ...edit(a2, (d) => { d.slides[1].elements[1].x = 5 })]
    let was: any; for (let i = 0; i < 6; i++) b.st.lamport++
    const bt = copy(b.st.vv); const d1 = edit(b, (d) => { was = d.slides.splice(1, 1)[0] }), u1 = edit(b, (d) => d.slides.push(was)); void bt
    c.st.apply(c.doc, copy(e1)); c.st.apply(c.doc, copy(d1)); const c2 = again(c, 'c2'), dora = open('d'); snap(dora, c)
    for (const x of [c, c2, dora, a2, b]) x.st.apply(x.doc, copy([...e0, ...e1, ...d1, ...u1]))
    console.log('  slide deleted and put back: Ann ', show(a2)); console.log('     Cem, who stayed          ', show(c)); console.log('     Cem\'s file, opened again ', show(c2)); console.log('     Dora, from Cem\'s snapshot', show(dora))
  }
  { // the limit: a long waiting text
    const a = open('a'); const e0 = edit(a, (d) => d.slides[0].elements.push(box('n', 'box'))), a2 = again(a, 'a2'), b = open('b')
    const e1 = [...edit(a2, (d) => { d.slides[0].elements[1].html = 'box ' + 'word '.repeat(24000) }), ...edit(a2, (d) => { d.slides[0].elements[1].html += 'END' }), ...edit(a2, (d) => { d.slides[0].elements[1].x = 9 })]; if (process.argv[2]) e1[1].s = e1[1].s
    b.st.apply(b.doc, copy(e1)); const b2 = again(b, 'b2'); b2.st.apply(b2.doc, copy([...e0, ...e1])); b.st.apply(b.doc, copy(e0))
    console.log(`  a text of ${a2.doc.slides[0].elements[1].html.length} characters pasted (edits ${JSON.stringify(e1).length}): stayed`, b.doc.slides[0].elements[1].html.length, '| from the file', b2.doc.slides[0].elements[1].html.length, 'gap', b2.st.gappedActors.length, 'vv', b2.st.vv.a2)
  }
  { // after a gap: a slide put back by Ann (undo) while Cem's delete of it is newer: its box, which Cem's delete did not know
    const c = open('c'), x = open('x')
    const ops = [{ a: 'q', s: 1, l: 5, op: 'set', k: 'title', v: 'q' }, { a: 'q', s: 2, l: 11, op: 'ins', kind: 'slide', id: 'u', ord: 'zz', node: slide('u', box('k', 'KEPT')) }]
    const del = [{ a: 'r', s: 1, l: 12, op: 'del', kind: 'slide', id: 'u', cas: [] }], undo = [{ a: 'r', s: 2, l: 20, op: 'ins', kind: 'slide', id: 'u', ord: 'zz', node: slide('u') }]
    x.st.apply(x.doc, copy([...ops, ...del])); c.st.apply(c.doc, copy([ops[1], ...del])); const c2 = again(c, 'c2')
    for (const y of [x, c, c2]) y.st.apply(y.doc, copy([...ops, ...del, ...undo])); console.log('  after a gap, slide put back:', show(x), '| stayed', show(c), '| from the file', show(c2))
  }
  { // after a gap: Ann's delete of slide u knew box k; Cem's newer delete did not
    const c = open('c'), x = open('x')
    const pre = [{ a: 'z', s: 1, l: 3, op: 'ins', kind: 'slide', id: 'u', ord: 'zz', node: slide('u') }, { a: 'z', s: 2, l: 4, op: 'ins', kind: 'element', id: 'u\u001fk', sl: 'u', ord: 'k', node: box('k', 'DELETED BOX') }]
    const ops = [{ a: 'q', s: 1, l: 5, op: 'set', k: 'title', v: 'q' }, { a: 'q', s: 2, l: 11, op: 'del', kind: 'slide', id: 'u', cas: ['u\u001fk'] }]
    const del = [{ a: 'r', s: 1, l: 12, op: 'del', kind: 'slide', id: 'u', cas: [] }], undo = [{ a: 'r', s: 2, l: 20, op: 'ins', kind: 'slide', id: 'u', ord: 'zz', node: slide('u') }]
    x.st.apply(x.doc, copy([...pre, ...ops, ...del])); c.st.apply(c.doc, copy([...pre, ops[1], ...del])); const c2 = again(c, 'c2')
    for (const y of [x, c, c2]) y.st.apply(y.doc, copy([...ops, ...del, ...undo])); console.log('  after a gap, slide deleted twice, put back:', show(x), '| stayed', show(c), '| from the file', show(c2))
  }
}
