#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// "Shrink text on overflow": the fitting rules and who may write them.
//
//   node scripts/test-slides-autofit.ts
//
// slides/src/autofit.ts writes the fitted size into the ordinary `fontSize`,
// and only while the store announces a LOCAL change, inside that change's undo
// step. These rows drive the REAL Store and the REAL sync engine with a fake
// measurer (characters × size → lines × size × lineHeight): the search, the
// floor, one undo step, nothing written on open / replace / undo / read-only /
// a remote op, base adoption, two peers that never trade fits, the paste gate
// and the schema keys, and renderers that never read the flag. The browser
// half (typing, resizing, the inspector, ⌘K) is test-slides-autofit-browser.mjs.

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { Store } = await import('../slides/src/store.ts')
const { defaultText } = await import('../slides/src/model.ts')
const AF = await import('../slides/src/autofit.ts')
const { sanitizeElement, CHECKED_KEYS } = await import('../slides/src/untrusted.ts')
const { MODEL_KEYS } = await import('../slides/src/modelkeys.generated.ts')
const E = await import('../slides/src/sync/crdt.ts')

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
type Doc = Record<string, any>
type Op = Record<string, any>
const J = (x: unknown) => JSON.stringify(x)
let failures = 0, checks = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }

/** Fake measurer: plain text, one glyph = 0.5em wide, wraps by width. */
let calls = 0
const text = (html: string) => html.replace(/<[^>]*>/g, '')
const need = (el: Doc) => {
  const paras = String(el.html).split(/<br>|<\/p>/).map(text).filter((p, i, a) => p.length || i < a.length - 1)
  const perLine = Math.max(1, Math.floor(el.w / (el.fontSize * 0.5)))
  const lines = Math.max(1, paras.reduce((n, p) => n + Math.max(1, Math.ceil(p.length / perLine)), 0))
  return Math.ceil(lines * el.fontSize * (el.lineHeight || 1.2))
}
const measure = (els: Doc[]) => { calls++; return els.map(need) }

const box = (id: string, html: string, over: Doc = {}) => ({
  ...defaultText({ html, x: 100, y: 100, w: 400, h: 120, fontSize: 40, lineHeight: 1.2 }), id, role: 'body',
  autofit: { mode: 'shrink', base: 40 }, ...over,
})
const deck = (els: Doc[], more: Doc[] = []) => ({
  format: 'bento/slides', version: 1, docId: 'd-autofit', title: 't',
  size: { width: 1280, height: 720 },
  theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'sans-serif' },
  slides: [
    { id: 's1', background: '#fff', transition: 'fade', notes: '', elements: els },
    { id: 's2', background: '#fff', transition: 'fade', notes: '', elements: more },
  ],
})
const content = (d: Doc) => { const { modified: _m, ...rest } = d; return J(rest) }
const el = (s: InstanceType<typeof Store>, id = 'a', slide = 0) => s.doc.slides[slide].elements.find((e: Doc) => e.id === id) as Doc
const LONG = 'word '.repeat(40)
/** overflows at 40 in a 400 × 120 box, fits well above the floor */
const MID = 'word '.repeat(12)

console.log('\n1. fitSizes')
{
  const d = deck([]) as Doc
  const fits = AF.fitSizes([box('a', 'short') as any], d as any, measure as any)[0]
  ok(fits.size === 40 && fits.over === 0, `fits at base -> base (${J(fits)})`)
  const b = box('b', MID)
  const r = AF.fitSizes([b as any], d as any, measure as any)[0]
  ok(r.size < 40 && r.size >= AF.autofitFloor(40, 'body', 1280), `overflows -> shrinks inside [floor, base] (${r.size})`)
  ok(need({ ...b, fontSize: r.size }) <= b.h + 1, 'the chosen size fits')
  ok(need({ ...b, fontSize: r.size + 0.5 }) > b.h + 1 || r.size + 0.5 > 40, 'and the next grid size up does not (largest that fits)')
  ok(r.size * 2 === Math.round(r.size * 2), 'lands on the 0.5px grid')
  const again = AF.fitSizes([{ ...b, fontSize: r.size } as any], d as any, measure as any)[0]
  ok(again.size === r.size, 'idempotent: refitting a fitted box finds the same size')
  const hopeless = box('c', 'x'.repeat(4000))
  const h = AF.fitSizes([hopeless as any], d as any, measure as any)[0]
  ok(h.size === AF.autofitFloor(40, 'body', 1280) && h.over > 0, `hopeless -> floor, still over (${J(h)})`)
  const empty = AF.fitSizes([box('e', '<p></p>', { h: 5 }) as any], d as any, measure as any)[0]
  ok(empty.size === 40, 'an empty box keeps its base (a placeholder is not content)')
  const many = Array.from({ length: 50 }, (_, i) => box(`m${i}`, 'word '.repeat(10 + i * 3), { w: 300 + i }))
  calls = 0
  AF.fitSizes(many as any, d as any, measure as any)
  ok(calls <= 10, `batched: 50 boxes in ${calls} measure calls (<= 10)`)
}

console.log('\n2. autofitFloor')
{
  ok(AF.autofitFloor(40, 'body', 1280) === 24, 'body: 60% of 40 = 24')
  ok(AF.autofitFloor(40, 'title', 1280) === 28, 'title: 70% of 40 = 28')
  ok(AF.autofitFloor(18, 'body', 1280) === 12, 'body minimum 12')
  ok(AF.autofitFloor(19, 'title', 1280) === 14, 'title minimum 14')
  ok(AF.autofitFloor(18, 'body', 2560) === 18, 'minima scale with the slide width (24 at 2560, capped at base 18)')
  ok(AF.autofitFloor(30, 'body', 2560) === 24, 'minimum 24 at 2560 wide')
  ok(AF.autofitFloor(10, 'body', 1280) === 10, 'a base below the floor is its own floor (nothing shrinks)')
  let low = Infinity
  for (let b = 12; b <= 200; b += 0.5) low = Math.min(low, AF.autofitFloor(b, 'body', 1280))
  ok(low >= 12, 'never below 12 at 1280 for a base of 12 or more')
}

console.log('\n3. store wiring: one step')
{
  const s = new Store(deck([box('a', 'short')]) as any)
  AF.wireAutofit(s, measure as any)
  const before = content(s.doc)
  s.commit(() => { el(s).html = MID })
  const fitted = el(s).fontSize
  ok(fitted < 40, `a commit that overflows shrinks fontSize in the same step (${fitted})`)
  ok(el(s).h === 120, 'the box does not grow')
  s.undo()
  ok(content(s.doc) === before, 'one undo restores html AND fontSize')
  s.redo()
  ok(el(s).html === MID && el(s).fontSize === fitted, 'redo re-applies both')
  s.commit(() => { el(s).html = 'short again' })
  ok(el(s).fontSize === 40, 'deleting text grows back to base')
  s.commit(() => { el(s).html = MID })
  const small = el(s).fontSize
  s.commit(() => { el(s).h = 400 })
  ok(el(s).fontSize === 40, `enlarging the box grows it back (${small} -> 40), never past base`)
  s.commit(() => { el(s).w = 200; el(s).h = 120 })
  ok(el(s).fontSize < small, 'a narrower box shrinks further')
}

console.log('\n4. no writes: open, replace, read-only, undo')
{
  const D = deck([box('a', LONG)], [box('a', LONG, { autofit: { mode: 'shrink', base: 40 } })])
  const s = new Store(JSON.parse(J(D)) as any)
  const snap = J(s.doc)
  AF.wireAutofit(s, measure as any)
  ok(J(s.doc) === snap, 'installing on a deck that already overflows writes nothing')
  s.commit(() => { s.doc.slides[1].notes = 'unrelated' })
  ok(el(s).fontSize === 40 && el(s, 'a', 1).fontSize === 40, 'an unrelated local edit does not refit untouched boxes')
  const s2 = new Store(JSON.parse(J(D)) as any)
  AF.wireAutofit(s2, measure as any)
  const next = JSON.parse(J(D)); next.slides[0].elements[0].fontSize = 50 // an older build's bigger size
  s2.replaceDoc(next)
  ok(J(s2.doc) === J(next), 'replaceDoc (Replace from JSON, restore) arrives exactly as it is')
  const s3 = new Store(JSON.parse(J(deck([box('a', 'short')]))) as any)
  AF.wireAutofit(s3, measure as any)
  s3.readOnly = true
  const ro = J(s3.doc)
  s3.commit(() => { el(s3).html = LONG })
  ok(J(s3.doc) === ro, 'read-only: the commit is inert and nothing is written')
  s3.readOnly = false
  const pre = content(s3.doc)
  s3.commit(() => { el(s3).html = LONG })
  const post = content(s3.doc)
  ok(el(s3).fontSize < 40, 'writable again: the commit fits')
  s3.undo()
  ok(content(s3.doc) === pre, 'undo restores exactly the step, and writes nothing of its own')
  s3.redo()
  ok(content(s3.doc) === post, 'redo re-applies exactly the step, and writes nothing of its own')
}

console.log('\n5. base adoption')
{
  const s = new Store(deck([box('a', LONG)]) as any)
  AF.wireAutofit(s, measure as any)
  s.commit(() => { el(s).html = LONG + 'more ' })
  const fit = el(s).fontSize
  s.checkpoint(); el(s).fontSize = 30; s.touch()
  ok(el(s).autofit.base === 30, 'a size set by hand (the inspector) becomes the base')
  ok(el(s).fontSize < 30 && el(s).fontSize < fit, `and the box is refit against it at once (${fit} -> ${el(s).fontSize})`)
  s.commit(() => { el(s).html = 'x' })
  ok(el(s).fontSize === 30, 'short text now returns to the new base, not the old one')
  s.undo()
  ok(el(s).autofit.base === 30, 'undo of the text edit keeps the adopted base')
  const old = new Store(deck([box('a', 'short', { fontSize: 48, autofit: { mode: 'shrink', base: 40 } })]) as any)
  AF.wireAutofit(old, measure as any)
  ok(el(old).fontSize === 48 && el(old).autofit.base === 40, 'fontSize above base on open: untouched')
  old.commit(() => { el(old).html = 'short!' })
  ok(el(old).autofit.base === 48, 'the next local edit of that box adopts it as the base (an older build raised it)')
  const same = new Store(deck([box('a', LONG)]) as any)
  AF.wireAutofit(same, measure as any)
  same.commit(() => { el(same).html = LONG + '1' })
  const before = J(el(same))
  same.checkpoint(); el(same).fontSize = el(same).fontSize + 0; same.touch()
  ok(J(el(same)) === before, 'typing the size it already has is a no-op')
}

console.log('\n6. collab: only the actor writes')
{
  class Local {
    store: InstanceType<typeof Store>; st: any; shadow: string
    constructor(actor: string, json: string) {
      this.store = new Store(JSON.parse(json)); this.st = new E.SyncState(actor); this.st.adopt(this.store.doc); this.shadow = J(this.store.doc)
      AF.wireAutofit(this.store, measure as any)
    }
    flush(): Op[] { const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.store.doc, { text: true }))); this.shadow = J(this.store.doc); return ops }
    /** the session's apply: engine apply, then the store events (not local) */
    recv(ops: Op[]) { this.flush(); const r = this.st.apply(this.store.doc, JSON.parse(J(ops))); if (r.changed) this.shadow = J(this.store.doc); this.store.emit('doc'); return r }
  }
  const D = J(deck([box('a', 'short'), box('b', 'other')]))
  const A = new Local('aaaa1111', D), B = new Local('bbbb2222', D)
  A.store.commit(() => { el(A.store).html = LONG })
  const ops = A.flush()
  ok(ops.some((o) => o.k === 'fontSize'), 'the actor\'s ops carry the fitted fontSize')
  B.recv(ops)
  ok(el(B.store).fontSize === el(A.store).fontSize, 'the receiver draws the same size')
  ok(B.flush().length === 0, 'receiving and announcing it (not local) produces zero ops')
  B.store.commit(() => { el(B.store, 'b').html = 'changed' })
  const bops = B.flush()
  ok(!bops.some((o) => o.k === 'fontSize' || (o.k === 'autofit')), 'an unrelated local edit on the receiver writes no fit for the actor\'s box')
  A.recv(bops)
  ok(A.flush().length === 0, 'and the actor, receiving it, writes nothing back')
  const strip = (d: Doc) => J(d.slides)
  ok(strip(A.store.doc) === strip(B.store.doc), 'both converge')
}

console.log('\n7. sizes owned elsewhere are inert')
{
  const tok = box('t', LONG, { themeRefs: { fontSize: '$size' } })
  const copy = box('c', LONG, { component: { id: 'k', key: 'x' } })
  const main = box('m', LONG, { component: { id: 'k', key: 'x', main: true } })
  ok(!AF.autofitActive(tok as any) && !AF.autofitEligible(tok as any), 'a token-bound size: not active, not eligible')
  ok(!AF.autofitActive(copy as any) && !AF.autofitEligible(copy as any), 'a component copy: not active, not eligible')
  ok(AF.autofitActive(main as any), 'the main is fitted normally')
  const s = new Store(deck([tok, copy, main]) as any)
  AF.wireAutofit(s, measure as any)
  s.commit(() => { for (const e of s.doc.slides[0].elements as Doc[]) e.html += ' more' })
  ok(el(s, 't').fontSize === 40 && el(s, 'c').fontSize === 40, 'their fontSize is never written')
  ok(el(s, 'm').fontSize < 40, 'the main shrinks')
  const t2 = defaultText({ html: 'x', fontSize: 36 }) as Doc
  AF.enableAutofit(t2 as any)
  ok(J(t2.autofit) === J({ mode: 'shrink', base: 36 }), 'enable: base = current size')
  t2.fontSize = 10; AF.disableAutofit(t2 as any)
  ok(!('autofit' in t2) && t2.fontSize === 36, 'disable: fontSize back to base, flag gone')
}

console.log('\n8. the paste gate and the schema')
{
  const keep = sanitizeElement(box('a', 'x')) as Doc
  ok(J(keep?.autofit) === J({ mode: 'shrink', base: 40 }), 'a valid autofit survives the gate')
  for (const bad of [{ mode: 'grow', base: 40 }, { mode: 'shrink' }, { mode: 'shrink', base: -1 }, 'shrink', { mode: 'shrink', base: 40, x: 1 }]) {
    const out = sanitizeElement(box('a', 'x', { autofit: bad })) as Doc
    const okDrop = J(bad).includes('"x":1') ? J(out?.autofit) === J({ mode: 'shrink', base: 40 }) : !('autofit' in (out ?? {}))
    ok(!!out && okDrop && out.fontSize === 40, `gate: ${J(bad)} -> ${J(out?.autofit)} (the box and its size kept)`)
  }
  ok((MODEL_KEYS.element.text as readonly string[]).includes('autofit'), 'MODEL_KEYS.element.text has autofit')
  ok(CHECKED_KEYS.element.includes('autofit'), 'CHECKED_KEYS covers it')
  const schema = readFileSync(join(root, 'schema/slides.json'), 'utf8')
  ok(schema.includes('"autofit"'), 'schema/slides.json describes it')
}

console.log('\n9. fonts not loaded yet')
{
  const s = new Store(deck([box('a', 'short')]) as any)
  const queue: Array<() => void> = []
  let loaded = false, waits = 0
  AF.wireAutofit(s, measure as any, { ready: () => loaded, settleLater: (retry) => { waits++; queue.push(retry) } })
  s.commit(() => { el(s).html = MID })
  ok(el(s).fontSize === 40 && queue.length === 1, 'a box whose font is still loading is not measured yet (pending)')
  const steps = (s as any).undoStack.length
  loaded = true
  queue.shift()!()
  ok(el(s).fontSize < 40, `once the fonts settle it is fitted (${el(s).fontSize})`)
  ok((s as any).undoStack.length === steps, 'inside the open step (touch), not a new one')
  s.undo()
  ok(el(s).html === 'short' && el(s).fontSize === 40, 'one undo takes back the text and the late fit')
  loaded = false
  s.commit(() => { el(s).html = MID + ' x' })
  for (let i = 0; i < 5 && queue.length; i++) queue.shift()!()
  ok(waits === 2 && queue.length === 0, `a face that never loads: one retry, which measures anyway (${waits} waits)`)
  ok(el(s).fontSize < 40, 'and fits with what the browser has')
}

console.log('\n11. a merge that no longer fits: said, and Fit now')
{
  const s = new Store(deck([box('a', 'short')]) as any)
  AF.wireAutofit(s, measure as any)
  s.commit(() => { el(s).html = MID })
  const fitted = el(s).fontSize
  // a collaborator's height change arrives as a remote op: nobody refits
  el(s).h = 60; s.emit('doc')
  ok(el(s).fontSize === fitted, 'a remote op never refits (the size stays as merged)')
  const [f] = AF.fitSizes([el(s)], s.doc, measure as any)
  ok(f.size !== el(s).fontSize, `the size that fits differs from the stored one (${f.size} vs ${fitted}): the inspector can say so`)
  const steps = (s as any).undoStack.length
  const pre = content(s.doc)
  AF.refitNow(s, ['a'])
  ok(el(s).fontSize === f.size && el(s).h === 60, `Fit now writes the fitting size (${el(s).fontSize}), the box unchanged`)
  ok(el(s).autofit.base === 40, 'and keeps the author\'s base (not a hand-set size)')
  ok((s as any).undoStack.length === steps + 1, 'as its own undo step')
  s.undo()
  ok(content(s.doc) === pre, 'which one undo takes back')
  const ro = new Store(deck([box('a', MID)]) as any)
  AF.wireAutofit(ro, measure as any)
  ro.readOnly = true
  const snap = J(ro.doc)
  AF.refitNow(ro, ['a'])
  ok(J(ro.doc) === snap, 'read-only: Fit now writes nothing')
}

console.log('\n12. a base far above the stored size')
{
  const s = new Store(deck([box('a', 'short', { fontSize: 20, autofit: { mode: 'shrink', base: 4000 } })]) as any)
  AF.wireAutofit(s, measure as any)
  ok(AF.autofitBase(el(s)) <= 20 / AF.AUTOFIT_DEEPEST + 1e-6, `the base a fit starts from is held to fontSize / ${AF.AUTOFIT_DEEPEST} (${AF.autofitBase(el(s))})`)
  s.commit(() => { el(s).html = 'short!' })
  ok(el(s).fontSize <= 20 / AF.AUTOFIT_DEEPEST + 1e-6, `one keystroke cannot jump to the stored base (${el(s).fontSize}, not 2400)`)
  ok(el(s).fontSize * 2 === Math.round(el(s).fontSize * 2), 'and lands on the 0.5px grid')
  const legit = box('b', 'x', { fontSize: 24, autofit: { mode: 'shrink', base: 40 } })
  ok(AF.autofitBase(legit as any) === 40, 'a box at its floor keeps its full base (24 = 60% of 40)')
}

console.log('\n13. a fit waiting for fonts outlives remote ops')
{
  const s = new Store(deck([box('a', 'short'), box('b', 'other')]) as any)
  const queue: Array<() => void> = []
  let loaded = false
  AF.wireAutofit(s, measure as any, { ready: () => loaded, settleLater: (retry) => { queue.push(retry) } })
  s.commit(() => { el(s).html = MID })
  ok(el(s).fontSize === 40 && queue.length === 1, 'pending while the font loads')
  el(s, 'b').html = 'remote edit'; s.emit('doc') // a collaborator's op on another box
  loaded = true
  queue.shift()!()
  ok(el(s).fontSize < 40, `the retry still fits it after a remote op (${el(s).fontSize})`)
  const u = new Store(deck([box('a', 'short')]) as any)
  const q2: Array<() => void> = []
  let l2 = false
  AF.wireAutofit(u, measure as any, { ready: () => l2, settleLater: (retry) => { q2.push(retry) } })
  u.commit(() => { el(u).html = MID })
  u.undo()
  l2 = true
  const after = J(u.doc)
  q2.shift()!()
  ok(J(u.doc) === after, 'undone before the fonts settled: the retry writes nothing (and does not touch)')
  const w = new Store(deck([box('a', 'short')]) as any)
  const q3: Array<() => void> = []
  let l3 = false
  AF.wireAutofit(w, measure as any, { ready: () => l3, settleLater: (retry) => { q3.push(retry) } })
  w.commit(() => { el(w).html = 'still short' })
  const stamp = J(w.doc)
  l3 = true
  q3.shift()!()
  ok(J(w.doc) === stamp, 'a retry whose fit changes nothing does not bump modified (no sync op)')
}

console.log('\n14. the heading face is a fit input')
{
  const d = deck([box('a', 'x', { role: 'title' }), box('b', 'x')]) as Doc
  const [t0, b0] = d.slides[0].elements.map((e: Doc) => AF.fitSignature(e, d as any))
  d.theme.headingFamily = 'Georgia'
  ok(AF.fitSignature(d.slides[0].elements[0], d as any) !== t0, 'theme.headingFamily changes the signature of a title box')
  ok(AF.fitSignature(d.slides[0].elements[1], d as any) === b0, 'and not of a body box with its own font')
}

console.log('\n10. renderers draw the stored size')
for (const f of ['slides/src/render.ts', 'slides/src/present.ts', 'slides/src/measure.ts']) {
  ok(!/autofit/i.test(readFileSync(join(root, f), 'utf8')), `${f} never reads autofit`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
