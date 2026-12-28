#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A box keeps its text field when its type changes under the same id.
//
//   node scripts/test-slides-textfield.ts
//
// The store (slides/src/store.ts carryTextFields) gives an element that had a
// text field before a LOCAL change, and has none after, an empty one. So a
// fence turning a text box into code, a layout, Replace from JSON, a version
// restore and every undo and redo of those reach collaborators as ordinary
// text edits (txt ops).
//
// Drives the REAL Store and the REAL engine the way the session does (flush =
// diff the shadow against store.doc; receive = apply, then adopt the shadow),
// with no transport. Receivers can run another tree's engine:
// RECEIVER_CRDT=<path to that tree's slides/src/sync/crdt.ts> checks that an
// older copy gets the same text (a mixed room). The sender is always this tree.

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const { Store } = await import('../slides/src/store.ts')
const { defaultText, applyLayout, layoutElementIds } = await import('../slides/src/model.ts')
const { fencedElements, splitFences, estimatedFrames } = await import('../slides/src/editor/codefence.ts')
const { gateRestored } = await import('../slides/src/restoregate.ts')
const { sanitizeElement } = await import('../slides/src/untrusted.ts')
const { validateDoc } = await import('../slides/src/validate.ts')
const E = await import('../slides/src/sync/crdt.ts')
const RX = process.env.RECEIVER_CRDT ? await import(process.env.RECEIVER_CRDT) : E

type Doc = Record<string, any>
type Op = Record<string, any>
const J = (x: unknown) => JSON.stringify(x)
let failures = 0, checks = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }

/** The local copy: the app's Store with the session's flush. */
class Local {
  store: InstanceType<typeof Store>
  st: any
  shadow: string
  log: Op[] = []
  constructor(actor: string, json: string, state?: string) {
    this.store = new Store(JSON.parse(json))
    this.st = state ? E.SyncState.fromJSON(actor, JSON.parse(state)) : new E.SyncState(actor)
    this.st.adopt(this.store.doc)
    this.shadow = J(this.store.doc)
  }
  flush(): Op[] {
    const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.store.doc, { text: true })))
    this.shadow = J(this.store.doc); this.log.push(...ops); return ops
  }
  recv(ops: Op[]) { this.flush(); const r = this.st.apply(this.store.doc, JSON.parse(J(ops))); if (r.changed) this.shadow = J(this.store.doc); return r }
  snap() { this.flush(); return J({ doc: this.store.doc, state: this.st.toJSON() }) }
  save() { this.flush(); return { json: J(this.store.doc), state: J(this.st.toJSON()) } }
  el(id = 't1') { return this.store.doc.slides[0].elements.find((e: Doc) => e.id === id) as Doc | undefined }
}
/** A receiving copy: document + engine (possibly another tree's). */
class Peer {
  doc: Doc; st: any; shadow: string; log: Op[] = []
  constructor(actor: string, json: string, state?: string, Eng: any = RX) {
    this.doc = JSON.parse(json)
    this.st = state ? Eng.SyncState.fromJSON(actor, JSON.parse(state)) : new Eng.SyncState(actor)
    this.st.adopt(this.doc); this.shadow = J(this.doc)
  }
  flush(): Op[] { const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.doc, { text: true }))); this.shadow = J(this.doc); this.log.push(...ops); return ops }
  recv(ops: Op[]) { this.flush(); const r = this.st.apply(this.doc, JSON.parse(J(ops))); if (r.changed) this.shadow = J(this.doc); return r }
  recvSnap(s: string) { this.flush(); const { doc, state } = JSON.parse(s); const r = this.st.mergeSnapshot(this.doc, doc, state); if (r.changed) this.shadow = J(this.doc); return r }
  edit(fn: (d: Doc) => void) { fn(this.doc); return this.flush() }
  save() { this.flush(); return { json: J(this.doc), state: J(this.st.toJSON()) } }
  el(id = 't1') { return this.doc.slides[0].elements.find((e: Doc) => e.id === id) as Doc | undefined }
}

const textSets = (ops: Op[]) => ops.filter((o) => o.op === 'set' && o.k === 'html').length
const txtOps = (ops: Op[]) => ops.filter((o) => o.op === 'txt').length
const html = (c: Local | Peer, id = 't1') => c.el(id)?.html ?? '(absent)'
const type = (c: Local | Peer, id = 't1') => c.el(id)?.type ?? '(absent)'

const deck = (body = 'whole') => J({
  format: 'bento/slides', version: 1, docId: 'd-textfield', title: 't',
  size: { width: 1280, height: 720 },
  theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'sans-serif' },
  slides: [
    { id: 's1', background: '#fff', transition: 'fade', notes: '', elements: [{ ...defaultText({ html: body, x: 100, y: 100, w: 600 }), id: 't1', role: 'body' }] },
    { id: 's2', background: '#fff', transition: 'fade', notes: '', elements: [{ ...defaultText({ html: 'two' }), id: 'u1' }] },
  ],
})

/** The canvas's fence commit (canvas.ts commitFences), on slide 1's t1. */
const fence = (L: Local, text = '```js\nlet x = 1\n```') => {
  const s = L.store.doc.slides[0]
  const el = s.elements.find((e: Doc) => e.id === 't1')
  const parts = splitFences(text)
  L.store.commit(() => { const at = s.elements.indexOf(el); s.elements.splice(at, 1, ...fencedElements(el, parts, estimatedFrames(el, parts))) })
  return L.flush()
}
const type_ = (L: Local, s: string) => { L.store.commit(() => { L.el()!.html = L.el()!.html + s }); return L.flush() }
const undo = (L: Local) => { L.store.undo(); return L.flush() }
const redo = (L: Local) => { L.store.redo(); return L.flush() }

// Two fixed actor ids for the local copy, so every run is the same.
const S1 = 'zq7k2m9x', S2 = 'b8n4tc0e'

console.log(`\nreceivers: ${process.env.RECEIVER_CRDT ?? 'this tree'}`)

console.log('\n1. text -> code (fence) -> undo -> redo: the text goes as text edits')
for (const [tag, actor] of [['S1', S1], ['S2', S2]]) {
  const D = deck(), A = new Local(actor, D)
  const f = fence(A)
  ok(textSets(f) === 0 && type(A) === 'code', `${tag}: the fence sends no text set (${textSets(f)}), the box is code`)
  ok(html(A) === '', `${tag}: the code box's text field is empty, not the old prose (${J(html(A))})`)
  const u = undo(A)
  ok(textSets(u) === 0 && type(A) === 'text' && html(A) === 'whole', `${tag}: undo sends no text set (${textSets(u)}) and the prose is back (${type(A)} ${J(html(A))})`)
  const r = redo(A)
  ok(textSets(r) === 0 && type(A) === 'code', `${tag}: redo sends no text set (${textSets(r)})`)
}

console.log('\n2. after fence + undo, the setter types: every route delivers it')
{
  const D = deck(), A = new Local(S1, D), P = new Peer('p1aaaaaa', D), Q = new Peer('q1aaaaaa', D)
  const fu = [...fence(A), ...undo(A)]
  P.recv(fu); Q.recv(fu)
  const t = type_(A, ' TYPED')
  ok(txtOps(t) === 1, 'the typing is one txt op')
  P.recv(t)
  ok(html(P) === 'whole TYPED' && type(P) === 'text', `by op (${J(html(P))})`)
  Q.recvSnap(A.snap())
  ok(html(Q) === 'whole TYPED', `by snapshot (${J(html(Q))})`)
  const N = new Peer('n1aaaaaa', D); N.recv(A.log.slice())
  ok(html(N) === 'whole TYPED', `catch-up from the log (${J(html(N))})`)
  const F = P.save(), P2 = new Peer('p2aaaaaa', F.json, F.state); P2.recvSnap(A.snap())
  ok(html(P2) === 'whole TYPED', `receiver reopened + snapshot (${J(html(P2))})`)
  const G = A.save(), A2 = new Local('zr7k2m9x', G.json, G.state), t2 = type_(A2, '!')
  P.recv(t2)
  ok(html(P) === 'whole TYPED!' && html(A2) === 'whole TYPED!', `the setter reopened its own file and typed again (${J(html(P))})`)
}

console.log('\n3. after the fence, html is empty everywhere and no prose is left in any document')
{
  const D = deck('secret words'), A = new Local(S1, D), P = new Peer('p1aaaaaa', D), Q = new Peer('q1aaaaaa', D)
  const f = fence(A)
  ok(textSets(f) === 0 && txtOps(f) === 1 && f.filter((o) => o.op === 'txt').every((o) => !o.ins && o.del?.length), `one delete-only txt op, no html set (${J(f.map((o) => o.op + ' ' + (o.k ?? '')))})`)
  ok(!J(A.store.doc).includes('secret words') && !A.save().json.includes('secret words') && html(A) === '', "no prose anywhere in the sender's document or its saved document JSON")
  P.recv(f)
  ok(type(P) === 'code' && html(P) === '', `receiver by op: html "" (${J(html(P))})`)
  Q.recvSnap(A.snap())
  ok(type(Q) === 'code' && html(Q) === '', `receiver by snapshot: html "" (${J(html(Q))})`)
  const N = new Peer('n1aaaaaa', D); N.recv(A.log.slice())
  ok(type(N) === 'code' && html(N) === '', `newcomer by catch-up: html "" (${J(html(N))})`)
  const F = P.save(), P2 = new Peer('p2aaaaaa', F.json, F.state)
  ok(type(P2) === 'code' && html(P2) === '' && !F.json.includes('secret words'), `receiver saved and reopened: html "", no prose in its document (${J(html(P2))})`)
  for (const c of [P, Q, N]) if (J(c.doc).includes('secret words')) ok(false, 'a receiver document holds the prose')
  // What was deleted leaves its identity behind, never its content (#1406, docs/PLATFORM.md §5):
  // no saved state holds the words, the letters' ids stay, and every copy still agrees.
  const states = { sender: A.st.toJSON(), receiver: P.st.toJSON(), 'receiver by snapshot': Q.st.toJSON(), newcomer: N.st.toJSON() }
  for (const [who, st] of Object.entries(states)) {
    const toks = (st.txt?.['s1\u001ft1']?.toks ?? []) as Array<{ t?: string; d?: unknown }>
    ok(toks.length === 'secret words'.length && toks.every((t) => t.d && !t.t) && !J(st).includes('secret words'), `${who}: the saved state keeps ${toks.length} deleted ids and none of the words (${J(toks[0])})`)
  }
  // (the order of an element's keys may differ between copies; what they hold may not)
  const sorted = (v: any): any => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v
  ok([P, Q, N].every((c) => J(sorted(c.doc.slides)) === J(sorted(A.store.doc.slides))), 'and every copy holds the same slides')
}

console.log('\n3b. KNOWN RESIDUAL: words typed by someone else while the box converts stay hidden in html')
{
  const D = deck('whole'), A = new Local(S1, D), Q = new Peer('q1aaaaaa', D)
  const q = Q.edit((d) => { d.slides[0].elements[0].html = 'whole Q' })
  const f = fence(A)
  A.recv(q); Q.recv(f)
  ok(type(A) === 'code' && type(Q) === 'code' && html(A) === html(Q), `every copy agrees: html ${J(html(A))} on A, ${J(html(Q))} on Q`)
  ok(html(A) === ' Q', `the concurrent words stay in the code box's html, hidden (${J(html(A))}); not cleared again, by the ruling`)
}

console.log('\n4. two typists after fence + undo converge')
{
  const D = deck(), A = new Local(S1, D), B = new Peer('b1aaaaaa', D)
  B.recv([...fence(A), ...undo(A)])
  const a = type_(A, ' A'), b = B.edit((d) => { d.slides[0].elements[0].html = 'whole B' })
  A.recv(b); B.recv(a)
  ok(html(A) === html(B) && html(A).includes(' A') && html(A).includes('B'), `both words on both copies (${J(html(A))} / ${J(html(B))})`)
}

console.log('\n5. a typist (receiver) who typed BEFORE the fence keeps their words everywhere')
{
  const D = deck(), A = new Local(S1, D), Q = new Peer('q1aaaaaa', D)
  A.recv(Q.edit((d) => { d.slides[0].elements[0].html = 'whole Q' }))
  Q.recv([...fence(A), ...undo(A)])
  Q.recv(type_(A, ' A'))
  ok(html(A) === 'whole Q A' && html(Q) === 'whole Q A', `A ${J(html(A))}, Q ${J(html(Q))}`)
}

console.log('\n6. applying a layout to a box that became code')
{
  const D = deck(), A = new Local(S1, D), P = new Peer('p1aaaaaa', D)
  P.recv(fence(A))
  const layout = { id: 'ly', background: '#fff', transition: 'fade', notes: '', elements: [{ ...defaultText({ html: '', x: 50, y: 50, w: 800, placeholder: 'Body' }), id: 't1', role: 'body' }] }
  A.store.commit(() => { const s = A.store.doc.slides[0]; s.elements = applyLayout(s, layout as any, layoutElementIds(A.store.doc)) })
  const l = A.flush()
  ok(textSets(l) === 0 && type(A) === 'text', `layout apply sends no text set (${textSets(l)}), the box is text again`)
  P.recv(l); P.recv(type_(A, 'after'))
  ok(html(P) === 'after', `typing after the layout arrives (${J(html(P))})`)
  const u = undo(A)
  ok(textSets(u) === 0, `undo of the layout sends no text set (${textSets(u)})`)
}

console.log('\n7. Replace from JSON turning the box into a shape (same id), then undo')
{
  const D = deck(), A = new Local(S1, D), P = new Peer('p1aaaaaa', D)
  const next = JSON.parse(J(A.store.doc))
  next.slides[0].elements[0] = { id: 't1', type: 'shape', shape: 'rect', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, fill: '#f00' }
  A.store.replaceDoc(next)
  const r = A.flush(), u = undo(A)
  ok(textSets(r) === 0 && type(A) === 'text' && textSets(u) === 0, `replace ${textSets(r)} and undo ${textSets(u)} text sets`)
  P.recv([...r, ...u]); P.recv(type_(A, ' TYPED'))
  ok(html(P) === 'whole TYPED', `typing after arrives (${J(html(P))})`)
}

console.log('\n8. restoring a version from before the fence (the restore gate, then replaceDoc)')
{
  const D = deck(), A = new Local(S1, D), P = new Peer('p1aaaaaa', D)
  const before = J(A.store.doc)
  P.recv(fence(A))
  const gated = gateRestored(before, A.store.doc)
  ok(!!gated, 'the version passes the restore gate')
  A.store.replaceDoc(gated!.doc)
  const r = A.flush()
  ok(textSets(r) === 0 && type(A) === 'text' && html(A) === 'whole', `restore sends no text set (${textSets(r)})`)
  P.recv(r); P.recv(type_(A, ' TYPED'))
  ok(html(P) === 'whole TYPED', `typing after the restore arrives (${J(html(P))})`)
  // and a version taken WHILE code keeps the field through the gate, so
  // restoring code over code writes nothing either
  P.recv(fence(A))
  const asCode = J(A.store.doc)
  A.store.commit(() => { A.el()!.x = 7 }); P.recv(A.flush())
  const g2 = gateRestored(asCode, A.store.doc)!
  A.store.replaceDoc(g2.doc)
  ok(textSets(A.flush()) === 0, 'restoring a code-era version over code sends no text set')
}

console.log('\n9. the format keeps the field: paste and restore gates keep html on code')
{
  const kept = sanitizeElement({ id: 'c1', type: 'code', x: 0, y: 0, w: 9, h: 9, rotation: 0, opacity: 1, content: 'x', fontSize: 20, fontFamily: 'mono', align: 'left', valign: 'top', lineHeight: 1.2, color: '#000', html: '' }) as Doc | null
  ok(!!kept && kept.html === '', `sanitizeElement keeps a code element's html (${J(kept?.html)})`)
}

console.log('\n10. remote changes are never carried (only local edits fill the field)')
{
  const D = deck(), A = new Local(S1, D), O = new Peer('o1aaaaaa', D)
  // another copy turns the box into code WITHOUT the field (as an older shell does)
  const o = O.edit((d) => { d.slides[0].elements[0] = { id: 't1', type: 'code', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, content: 'c' } })
  A.recv(o)
  ok(type(A) === 'code' && html(A) === '(absent)', `A shows the remote change as sent (${J(html(A))})`)
  ok(A.flush().length === 0, 'and sends nothing back')
  A.store.commit(() => { A.el()!.x = 5 })
  ok(A.flush().every((x) => x.k !== 'html'), 'a later local edit of that box does not add the field (it had none before the edit)')
}

console.log('\n11. undo to a state an older copy wrote (code with no field) keeps the field')
{
  const D = deck(), A = new Local(S1, D), O = new Peer('o1aaaaaa', D)
  // an older shell turns the box into code without the field; A then moves it
  A.recv(O.edit((d) => { d.slides[0].elements[0] = { id: 't1', type: 'code', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, content: 'c' } }))
  A.store.commit(() => { A.el()!.x = 5 }); O.recv(A.flush())
  // the older copy turns it back into text
  A.recv(O.edit((d) => { d.slides[0].elements[0] = { ...defaultText({ html: 'back' }), id: 't1' } }))
  const u = undo(A)
  ok(type(A) === 'code' && textSets(u) === 0, `A's undo returns to code without a text set (${textSets(u)}, field ${J(html(A))})`)
}

console.log('\n12. an id shared across slides (the morph idiom) is matched per slide')
{
  const d = JSON.parse(deck())
  d.slides[1].elements.push({ id: 't1', type: 'shape', shape: 'rect', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, fill: '#f00' })
  const A = new Local(S1, J(d))
  A.store.commit(() => { A.store.doc.slides[0].elements[0].x = 3 })
  const ops = A.flush(), sh = A.store.doc.slides[1].elements.find((e: Doc) => e.type === 'shape')
  ok(ops.every((o) => o.k !== 'html') && !('html' in sh), `slide 2's shape t1 is not given slide 1's text field (${J(ops.map((o) => o.k ?? o.op))})`)
}

console.log('\n13. opening ANOTHER deck that happens to share an element id')
{
  const A = new Local(S1, deck())
  const b = JSON.parse(deck()); b.docId = 'd-other'
  b.slides[0].elements[0] = { id: 't1', type: 'shape', shape: 'rect', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, fill: '#f00' }
  A.store.replaceDoc(b)
  ok(!('html' in A.el()!), `another deck opened here arrives as it is (${J(Object.keys(A.el()!))})`)
}

console.log('\n14. the deck checker warns about text kept on a box that is not text')
{
  const d = JSON.parse(deck())
  d.slides[0].elements.push({ id: 'k1', type: 'shape', shape: 'rect', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, fill: '#f00', html: 'notes nobody sees' })
  d.slides[0].elements.push({ id: 'k2', type: 'shape', shape: 'rect', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, fill: '#f00', html: '' })
  const f = validateDoc(d, { measure: false }).findings.filter((x: Doc) => x.code === 'hidden-text')
  ok(f.length === 1 && f[0].element === 'k1' && f[0].severity === 'warning', `a non-empty html on a shape warns, an empty one does not (${J(f.map((x: Doc) => x.element))})`)
  ok(validateDoc(d, { measure: false }).findings.every((x: Doc) => !(x.code === 'unknown-key' && x.path === 'html')), 'html is not reported as an unknown key')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
