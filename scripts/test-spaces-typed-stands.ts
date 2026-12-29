#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY TYPED STANDS, whatever another person did to the same place without having seen it.
//
//   node --no-warnings scripts/test-spaces-typed-stands.ts [--few] [--loud] [--only <words of a name>]      (--few: one order, not eight)
//
// Copies that all lost the same words agree, so a rig that compares copies is green. Here each word typed is kept beside the
// document. Two people are apart: Ann types a word, Bob does something to the place she typed in (or beside it), and they meet.
// Then her word has to be there, once. `gone` is a word nobody meant to take away.
//
// Spaces' own Store and SyncSession, the kernel's transport and the real relay code (lib/live-room.ts). What Bob does is what
// the editor's commit does, by the app's own functions where it has them. Every case is played in all orders: who comes back
// first, who wrote more elsewhere meanwhile (the later clock wins a value), and with Ann's file closed and opened in between.
//
// LOSES names the cases in which her word is gone as of 29 December 2026. A case that is not in it must keep the word in every
// order; one that is in it and loses nothing any more is red as well: take it out. Whether the app tells her is the editor's
// matter: test-spaces-typed-stands-browser.mjs.
import { Client as Base, OnlineTransport, Relay, settle, sharedDoc, until } from './lib/live-room.ts'
const { Store } = await import('../spaces/src/store.ts')
const { SyncSession } = await import('../spaces/src/sync/session.ts')
const { tableOf, writeTable } = await import('../spaces/src/model.ts')
const { propBlock, propHtml, fieldByKey, withField } = await import('../spaces/src/fields.ts')
const { trashPage, restorePage } = await import('../spaces/src/trash.ts')
const { putTemplate, makeTemplate } = await import('../spaces/src/templates.ts')

const arg = (n: string): string | undefined => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined }
const FEW = process.argv.includes('--few'), LOUD = process.argv.includes('--loud'), ONLY = arg('--only')
Relay.unlimited = true
console.warn = () => {}

const WORD = 'ANNA'
type Doc = any
type Act = (c: any) => void
const page = (c: any, id = 'p0'): any => c.store.doc.pages.find((p: any) => p.id === id)
const block = (c: any, id: string): any => c.store.block(id)
/** one step of the editor */
const step = (f: (c: any) => void, scope: 'page' | 'doc' = 'doc'): Act => (c) => { c.store.goToPage('p0'); c.store.commit(() => f(c), { scope }); c.session.flush() }
const undo: Act = (c) => { c.store.undo(); c.session.flush() }
const both = (...a: Act[]): Act => (c) => { for (const f of a) f(c) }

const cell = (r: number, k: number, v: string): Act => step((c) => { const b = block(c, 'tb'), t = tableOf(b); t.rows[r][k] = v; writeTable(b, t) }, 'page')
const table = (f: (t: any) => void): Act => step((c) => { const b = block(c, 'tb'), t = tableOf(b); f(t); writeTable(b, t) })
const typeIn = (id: string, w: string): Act => step((c) => { const b = block(c, id); b.html = `${b.html.slice(0, 3)}${w}${b.html.slice(3)}` }, 'page')
const field = (id: string, v: unknown): Act => step((c) => { const b = block(c, id); b.value = v; b.html = propHtml(fieldByKey(c.store.doc, b.key)!, v) }, 'page')
const set = (id: string, k: string, v: unknown): Act => step((c) => { block(c, id)[k] = v }, 'page')
const title = (v: string): Act => step((c) => { page(c).title = v })
const say = (id: string | null, w: string): Act => step((c) => { const h = id ? block(c, id) : page(c); h.comments = [...(h.comments ?? []), { id: `cm${w.length}`, author: 'x', at: '2026-12-29T00:00:00Z', text: w }] }, 'page')
const reply = (id: string, w: string): Act => step((c) => { const h = block(c, id); h.comments = h.comments.map((x: any, i: number) => (i ? x : { ...x, replies: [...(x.replies ?? []), { id: `cm${w.length}`, author: 'x', at: '2026-12-29T00:00:00Z', text: w }] })) }, 'page')
const del = (id: string): Act => step((c) => { const p = page(c); p.blocks = p.blocks.filter((b: any) => b.id !== id && b.parent !== id) })
const move = (id: string): Act => step((c) => { const p = page(c), [b] = p.blocks.splice(p.blocks.findIndex((x: any) => x.id === id), 1); p.blocks.push(b) })
const kind = (id: string, type: string): Act => step((c) => { block(c, id).type = type })
const join: Act = step((c) => { const p = page(c), i = p.blocks.findIndex((b: any) => b.id === 'b2'); p.blocks[i - 1].html += p.blocks[i].html; p.blocks.splice(i, 1) })
const split: Act = step((c) => { const p = page(c), i = p.blocks.findIndex((b: any) => b.id === 'b2'), b = p.blocks[i], h = b.html; b.html = h.slice(0, 2); p.blocks.splice(i + 1, 0, { id: 'sp1', type: b.type, html: h.slice(2) }) })
const cutPaste = (id: string): Act => both(del(id), step((c) => { page(c).blocks.push({ ...JSON.parse(JSON.stringify(BASE.pages[0].blocks.find((b: any) => b.id === id))), id: 'pasted1' }) }))

const TABLE: Array<[string, Act]> = [
  ['types in another cell', cell(2, 1, 'bob')], ['types in another cell and takes it back', both(cell(2, 1, 'bob'), undo)],
  ['types in the same cell and takes it back', both(cell(1, 1, 'bob'), undo)], ['types in the same cell', cell(1, 1, 'bob')],
  ['adds a row', table((t) => { t.rows.push(['', '', '']) })], ['adds a column', table((t) => { t.rows.forEach((r: string[]) => r.push('')); t.cols.push(1); t.colAlign.push('') })],
  ['moves the row', table((t) => { t.rows.push(t.rows.splice(1, 1)[0]) })], ['deletes another row', table((t) => { t.rows.splice(2, 1) })],
  ['takes the header off', table((t) => { t.header = false })], ['centres a column', table((t) => { t.colAlign[0] = 'center' })],
  ['deletes the table and takes it back', both(del('tb'), undo)], ['moves the table', move('tb')], ['remarks on the table', say('tb', 'bob')],
]
const LINE: Array<[string, Act]> = [
  ['types in it', typeIn('b2', 'bob')], ['types in it and takes it back', both(typeIn('b2', 'bob'), undo)], ['makes it a heading', kind('b2', 'h2')], ['makes it code', kind('b2', 'code')], ['moves it', move('b2')],
  ['splits it', split], ['splits it and takes it back', both(split, undo)], ['joins it to the line above', join], ['joins it and takes it back', both(join, undo)],
  ['cuts it and pastes it below', cutPaste('b2')], ['cuts, pastes and takes both back', both(cutPaste('b2'), undo, undo)], ['deletes it and takes it back', both(del('b2'), undo)],
  ['sends the page to the Trash and restores it', both(step((c) => { trashPage(c.store.doc, 'p0', { at: '2026-12-29T00:00:00Z' }) }), step((c) => { restorePage(c.store.doc, 'p0') }))],
  ['deletes the page for good and takes it back', both(step((c) => { c.store.doc.pages = c.store.doc.pages.filter((p: any) => p.id !== 'p0') }), undo)],
  ['remarks on it', say('b2', 'bob')], ['indents it', set('b2', 'parent', 'b1')],
]
const PROP: Array<[string, Act]> = [
  ['types another value', field('pr', 'bob')], ['types another value and takes it back', both(field('pr', 'bob'), undo)], ['changes another property', field('pd', '2027-01-01')],
  ['deletes the property and takes it back', both(del('pr'), undo)], ['moves the property', move('pr')], ['adds a property to the space', step((c) => { c.store.doc.fields = withField(c.store.doc, { key: 'neu', label: 'Neu', vt: 'text' } as any) })],
  ['renames the property', step((c) => { const f = { ...fieldByKey(c.store.doc, 'project')!, label: 'Plan' }; c.store.doc.fields = withField(c.store.doc, f); const b = block(c, 'pr'); b.html = propHtml(f, b.value) })],
]
const CASES: Array<[string, Act, Array<[string, Act]>]> = [
  ['a word in a line', typeIn('b2', WORD), LINE],
  ['a word in a new line under it', step((c) => { const p = page(c); p.blocks.splice(p.blocks.findIndex((b: any) => b.id === 'b2') + 1, 0, { id: 'nl', type: 'p', html: WORD, parent: 'b2' }) }), LINE],
  ['a word in a cell', cell(1, 1, WORD), TABLE],
  ['a word in a new row', table((t) => { t.rows.push([WORD, '', '']) }), TABLE],
  ['a property', field('pr', WORD), PROP],
  ['the title of the page', title(`p0 ${WORD}`), [['types another title', title('bob')], ['types another title and takes it back', both(title('bob'), undo)], ['deletes a line and takes it back', both(del('b1'), undo)], ['deletes the page for good and takes it back', LINE[13][1]]]],
  ['a remark on a line', say('b2', WORD), [['remarks on it too', say('b2', 'bob')], ['remarks and takes it back', both(say('b2', 'bob'), undo)], ['types in the line', typeIn('b2', 'bob')], ['deletes the line and takes it back', both(del('b2'), undo)]]],
  ['a reply to a remark', reply('b3', WORD), [['replies, too', reply('b3', 'bob')], ['ticks it off', step((c) => { const h = block(c, 'b3'); h.comments = h.comments.map((x: any) => ({ ...x, resolved: true })) })], ['remarks on the same line', say('b3', 'bob')]]],
  ['a remark on the page', say(null, WORD), [['remarks on it too', say(null, 'bob')], ['types in a line', typeIn('b2', 'bob')]]],
  ['another name of the page', step((c) => { page(c).aliases = [...(page(c).aliases ?? []), WORD] }), [['adds another', step((c) => { page(c).aliases = [...(page(c).aliases ?? []), 'bob'] })]]],
  ['a template', step((c) => { putTemplate(c.store.doc, makeTemplate(page(c), WORD)) }), [['saves one, too', step((c) => { putTemplate(c.store.doc, makeTemplate(page(c), 'bob')) })]]],
  ['a footnote', step((c) => { (c.store.doc.footnotes ??= {}).f1 = WORD }), [['writes another', step((c) => { (c.store.doc.footnotes ??= {}).f2 = 'bob' })]]],
  ['a new property of the space', step((c) => { c.store.doc.fields = withField(c.store.doc, { key: 'anna', label: WORD, vt: 'text' } as any) }), [['adds another', step((c) => { c.store.doc.fields = withField(c.store.doc, { key: 'bob', label: 'Bob', vt: 'text' } as any) })]]],
  ['a caption', set('im', 'caption', WORD), [['types another and takes it back', both(set('im', 'caption', 'bob'), undo)], ['writes an alt text', set('im', 'alt', 'bob')], ['deletes the picture and takes it back', both(del('im'), undo)]]],
]

/** Everything a space says, each thing once: a table and a property carry their words a second time in `html`. */
function said(d: Doc): string[] {
  const out: string[] = [], add = (...v: unknown[]): void => { for (const x of v) if (x !== undefined && x !== null) out.push(typeof x === 'string' ? x : JSON.stringify(x)) }
  for (const p of d.pages) {
    add(p.title, ...(p.aliases ?? []), ...(p.comments ?? []))
    for (const b of p.blocks) { if (b.rows) add(...b.rows.flat()); else add(b.type === 'prop' ? b.value : b.html); add(b.caption, b.alt, ...(b.comments ?? [])) }
  }
  add(...(d.templates ?? []).map((t: any) => t.name), ...Object.values(d.footnotes ?? {}), ...(d.fields ?? []).map((f: any) => f.label))
  return out
}
const count = (d: Doc): number => said(d).reduce((n, x) => n + x.split(WORD).length - 1, 0)

const BASE = await sharedDoc() as any
for (const k of ['slides', 'theme', 'size', 'layouts']) delete BASE[k]
Object.assign(BASE, {
  format: 'bento/spaces', version: 1, title: 'Together', home: 'p0', theme: { measure: 720 }, footnotes: { 1: 'n' },
  pages: [{ id: 'p0', title: 'p0', blocks: [
    { id: 'pr', type: 'prop', key: 'project', value: 'plan', html: 'Project: plan' }, { id: 'pd', type: 'prop', key: 'due', value: '2026-12-31', html: 'Due: 2026-12-31' },
    { id: 'b1', type: 'p', html: 'first line' }, { id: 'b2', type: 'p', html: 'second line' }, { id: 'b3', type: 'p', html: 'third line', comments: [{ id: 'c1', author: 'x', at: '2026-12-28T00:00:00Z', text: 'hm' }] },
    { id: 'tb', type: 'table', rows: [['a', 'b', 'c'], ['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']], html: 'a b c' }, { id: 'im', type: 'image', src: '', html: '' }] },
  { id: 'p1', title: 'p1', blocks: [{ id: 'x1', type: 'p', html: 'elsewhere' }] }],
})
BASE.collab.on = true; delete BASE.collab.shared

const client = (doc: any): any => {
  const store = new Store(JSON.parse(JSON.stringify(doc))) as any
  return Object.assign(Object.create(Base.prototype), { store, session: new SyncSession(store), tr: null, notices: [], Transport: OnlineTransport })
}
const shut = (c: any): void => { if (c.tr) c.leave(); c.session.stop?.() }
const busy = (c: any, n: number): void => { for (let i = 0; i < n; i++) { c.store.goToPage('p1'); c.store.commit(() => { c.store.block('x1').html += 'x' }); c.session.flush() } }

interface Way { first: 'Ann' | 'Bob'; busier: 'Ann' | 'Bob'; file: boolean }
const WAYS: Way[] = (['Ann', 'Bob'] as const).flatMap((first) => (['Ann', 'Bob'] as const).flatMap((busier) => [false, true].map((file) => ({ first, busier, file })))).filter((w) => !FEW || (w.first === 'Ann' && w.busier === 'Bob' && !w.file))
async function play(ann: Act, bob: Act, w: Way): Promise<string> {
  const { mintCollab } = await import('../kernel/src/sync/online.ts')
  const doc = JSON.parse(JSON.stringify(BASE)); doc.docId = `d${Math.random().toString(36).slice(2, 10)}`
  doc.collab = { ...await mintCollab(), on: true }; delete doc.collab.shared
  doc.collab.room = doc.collab.room.replace(/^wss?:\/\/[^/]+/, 'wss://relay.test'); new Relay(new URL(doc.collab.room).pathname.replace(/^\/d\//, ''))
  let a = client(doc).join(), b = client(doc).join()
  try {
    // both have been here, and know each other's copy
    a.store.commit(() => { a.store.block('x1').html += 'a' }); a.session.flush()
    if (!await until(() => a.body() === b.body() && b.store.block('x1').html.endsWith('a'), 8000)) return 'never together'
    a.leave(); b.leave(); a.tr = b.tr = null
    busy(a, w.busier === 'Ann' ? 12 : 0); busy(b, w.busier === 'Bob' ? 12 : 0)
    ann(a); bob(b)
    if (count(a.store.doc) !== 1) return `the act did not work (${count(a.store.doc)})`
    if (w.file) { const f = a.file(); shut(a); a = client(f) }
    const [one, two] = w.first === 'Ann' ? [a, b] : [b, a]
    one.join(); await settle(120); two.join()
    if (!await until(() => a.body() === b.body() && a.store.block('x1')?.html === b.store.block('x1')?.html && (a.store.block('x1')?.html.length ?? 0) >= 22, 12_000)) return 'not the same'
    await settle(150)
    const n = count(a.store.doc)
    return a.body() !== b.body() ? 'not the same' : n === 1 ? 'there' : n ? `there ${n} times` : 'gone'
  } finally { shut(a); shut(b) }
}

const jobs = CASES.flatMap(([what, ann, acts]) => acts.map(([does, bob]) => ({ name: `Ann: ${what}. Bob ${does}`, ann, bob, out: [] as string[] }))).filter((j) => !ONLY || j.name.includes(ONLY))
const todo = jobs.flatMap((j) => WAYS.map((w, i) => async () => { j.out[i] = await play(j.ann, j.bob, w).catch((e) => `error ${String(e).slice(0, 80)}`) }))
await Promise.all(Array.from({ length: 12 }, async () => { while (todo.length) await todo.shift()!() }))
/** What is lost today: a line put back by undo or pasted is a new one with Bob's words in it, and these are each one value. */
const LOSES = (name: string): boolean => {
  const [, what, does] = /^Ann: (.*?)\. Bob (.*)$/.exec(name)!
  if (what === 'a word in a line') return /joins|cuts|deletes/.test(does)
  if (/^a word in a (cell|new row)$/.test(what)) return /cell|row|adds a column|deletes the table/.test(does)
  if (what === 'a property') return /another value|deletes the property/.test(does)
  if (what === 'the title of the page') return /another title|for good/.test(does)
  if (what === 'a remark on a line') return /remarks|deletes/.test(does)
  if (what === 'a remark on the page') return /remarks/.test(does)
  if (what === 'a caption') return /takes it back/.test(does)
  return ['a reply to a remark', 'another name of the page', 'a template', 'a footnote'].includes(what)
}
let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; if (!c || LOUD) console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
for (const j of jobs) {
  const n = new Map<string, number>(); for (const o of j.out) n.set(o, (n.get(o) ?? 0) + 1)
  const all = [...n].map(([k, v]) => `${k} ${v}/${WAYS.length}`).join(', '), odd = [...n.keys()].filter((k) => k !== 'there' && k !== 'gone')
  if (odd.length) ok(false, `${j.name}: ${all}`)
  else if (LOSES(j.name)) ok(n.has('gone'), `${j.name}: ${all}${n.has('gone') ? ' (known)' : '. It loses nothing any more: take it out of LOSES'}`)
  else ok(!n.has('gone'), `${j.name}: ${all}`)
}
console.log(`${jobs.filter((j) => LOSES(j.name)).length} of ${jobs.length} cases are known to lose the word\n\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
