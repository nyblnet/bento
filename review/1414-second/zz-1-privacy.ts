// what a person deleted, and what waits
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const V: any = { now: (await import('../slides/src/sync/crdt.ts') as any).SyncState, f3: (await import('./zz-f3/slides/src/sync/crdt.ts') as any).SyncState, main: (await import('./zz-main/slides/src/sync/crdt.ts') as any).SyncState }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const box = (id: string, html: string) => ({ id, type: 'text', html })
const base = () => ({ title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [box('o', 'old')] }] }) as any
for (const [v, E] of Object.entries(V) as any) {
  const open = (n: string) => { const c = { st: new E(n), doc: base() } as any; c.st.adopt(c.doc); return c }
  const edit = (c: any, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
  const again = (c: any, n: string) => { const x = { st: E.fromJSON(n, copy(c.st.toJSON())), doc: copy(c.doc) }; x.st.adopt(x.doc); return x }
  const els = (d: any) => d.slides[0].elements
  const has = (c: any) => { const j = copy(c.st.toJSON()); const s = JSON.stringify([j, c.doc]) + JSON.stringify([j, c.doc]).replace(/","/g, ''); const joined = Object.values(j.txt ?? {}).map((t: any) => t.toks.map((x: any) => x.t).join('')).join('|'); return /SECRET/.test(s + joined) ? 'HOLDS SECRET' : 'clean' }
  const out: any = {}
  { // 1 Ann's box was made offline; Ben gets only what she does after opening it again: she takes the word out
    const a = open('a'); edit(a, (d) => els(d).push(box('n', 'plan SECRET 1'))); const a2 = again(a, 'a2'), b = open('b')
    b.st.apply(b.doc, edit(a2, (d) => { els(d)[1].html = 'plan 1' })); out['1 base of the edit that deletes it'] = has(b) }
  { // 2 Ann types it, live, after a gap; Ben (who has all) deletes it; Cem holds both
    const a = open('a'), b = open('b'), c = open('c'); const e1 = edit(a, (d) => { d.title = 'x' }), e2 = edit(a, (d) => { els(d)[0].html = 'old SECRET' })
    b.st.apply(b.doc, [...copy(e1), ...copy(e2)]); const e3 = edit(b, (d) => { els(d)[0].html = 'old' }); c.st.apply(c.doc, copy(e2)); c.st.apply(c.doc, copy(e3)); out['2 after a gap, deleted by another'] = has(c) }
  { // 2b text generation exists: Cem has it
    const a = open('a'), b = open('b'), c = open('c'); const e0 = edit(a, (d) => { els(d)[0].html = 'old .' }), e1 = edit(a, (d) => { d.title = 'x' }), e2 = edit(a, (d) => { els(d)[0].html = 'old . SECRET' })
    b.st.apply(b.doc, copy([...e0, ...e1, ...e2])); const e3 = edit(b, (d) => { els(d)[0].html = 'old .' }); c.st.apply(c.doc, copy([...e0, ...e2])); c.st.apply(c.doc, copy(e3)); out['2b the same, in a text Cem has'] = has(c) + ` ${els(c.doc)[0].html} wait ${JSON.stringify(c.st.toJSON().wait?.length)}` }
  { // 3 box put in and taken out again, both after a gap
    const a = open('a'), c = open('c'); edit(a, (d) => { d.title = 'x' }); const e = [...edit(a, (d) => els(d).push(box('n', 'SECRET'))), ...edit(a, (d) => els(d).splice(1, 1))]
    c.st.apply(c.doc, e); out['3 box added and deleted after a gap'] = has(c) }
  { // 4 a slide with it, the box deleted by somebody else, whose edit has come
    const a = open('a'), b = open('b'), c = open('c'); const e1 = edit(a, (d) => { d.title = 'x' }), e = edit(a, (d) => d.slides.push({ id: 't', background: '#fff', notes: '', elements: [box('n', 'SECRET')] }))
    b.st.apply(b.doc, copy([...e1, ...e])); const x = edit(b, (d) => d.slides[1].elements.splice(0, 1)); c.st.apply(c.doc, copy(e)); c.st.apply(c.doc, x); out['4 slide after a gap, its box deleted by another'] = has(c) }
  { // 5 text of a waiting box replaced as a whole
    const a = open('a'); edit(a, (d) => els(d).push(box('n', ''))); const a2 = again(a, 'a2'), b = open('b')
    b.st.apply(b.doc, edit(a2, (d) => { els(d)[1].html = 'SECRET' })); b.st.apply(b.doc, [{ a: 'q', s: 1, l: 99, op: 'set', sl: 's', el: 's\u001fn', k: 'html', v: 'fine' }]); out['5 text replaced as a whole'] = has(b) }
  { // 6 deleted letters, the delete comes first to a text here
    const a = open('a'), b = open('b'), c = open('c'), d0 = open('d'); const x = edit(d0, (d) => { els(d)[0].html = 'old Dan' }); a.st.apply(a.doc, copy(x)); const y = edit(a, (d) => { els(d)[0].html = 'old Dan SECRET' }); b.st.apply(b.doc, copy([...x, ...y])); const z = edit(b, (d) => { els(d)[0].html = 'old Dan' })
    c.st.apply(c.doc, copy([...y])); c.st.apply(c.doc, copy(z)); out['6 waits for Dan\'s words, deleted by Ben'] = has(c) + ` wait ${c.st.toJSON().wait?.length}` }
  console.log(v); for (const k in out) console.log('  ', k.padEnd(52), out[k])
}
