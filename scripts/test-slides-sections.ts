#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Named sections over the slide list (slides/src/sections.ts), the model
// behind the slide sorter and the sidebar's section headers:
//
//   node scripts/test-slides-sections.ts
//
// WHAT THIS PROVES. A section is `Slide.section` on the parent that starts
// it; membership is positional over parents, states ride with their parent.
// A move decides which section each moved slide JOINS and recomputes the
// labels: a section whose first slide leaves hands its name to the next one,
// a slide dropped under a header joins that section, a section emptied by a
// move is gone, and whole sections land on a boundary instead of splitting
// another. Two hundred random moves keep every unit contiguous and every
// label on a parent. The field is a known model key with a schema entry and
// an untrusted check, and it syncs as an ordinary slide key.

import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import type { SlideS } from '../slides/src/sections.ts'
import type { BentoDoc } from '../slides/src/model.ts'
// app source imports without extensions (Vite); the hooks resolve them
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { labelsAfterDelete, planMove, planMoveSection, sectionAt, sectionParents, sectionsOf } = await import('../slides/src/sections.ts')
const { MODEL_KEYS } = await import('../slides/src/modelkeys.generated.ts')
const { SLIDE_CHECKS, sanitizeSlide } = await import('../slides/src/untrusted.ts')
const { newDoc } = await import('../slides/src/model.ts')
const { SyncState } = await import('../slides/src/sync/crdt.ts')
const { parseClip, insertSlides } = await import('../slides/src/editor/clipboard.ts')

let failures = 0, checks = 0
const ok = (cond: unknown, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))

type S = SlideS & { id: string }
// 0 a | 1 b | A: 2 c, 3 d (+4 d1 state), 5 e | B: 6 f, 7 g | C: 8 h
const mk = (): S[] => [
  { id: 'a' }, { id: 'b' },
  { id: 'c', section: 'A' }, { id: 'd' }, { id: 'd1', stateOf: 'd' }, { id: 'e' },
  { id: 'f', section: 'B' }, { id: 'g' },
  { id: 'h', section: 'C' },
]
const ids = (s: S[]) => s.map((x) => x.id).join(' ')
/** "name:ids|name:ids" — what the sorter would show */
const shape = (s: S[]) => sectionsOf(s).map((x) => `${x.name ?? '-'}:${x.parents.map((p) => s[p].id).join('')}`).join('|')
const apply = (s: S[], plan: ReturnType<typeof planMove<S>>): S[] => {
  if (!plan) return s
  const out = plan.order.map((x) => ({ ...x }))
  for (const [id, name] of plan.labels) { const t = out.find((x) => x.id === id)!; if (name) t.section = name; else delete t.section }
  return out
}

console.log('\nsections of a deck')
{
  ok(sectionsOf([{ id: 'a' }, { id: 'b' }]).length === 0, 'no label anywhere: no sections')
  const s = mk()
  ok(shape(s) === '-:ab|A:cde|B:fg|C:h', `the leading untitled section, then A, B, C (${shape(s)})`)
  const secs = sectionsOf(s)
  ok(secs[1].start === 2 && secs[1].end === 6 && secs[3].end === 9, 'ranges cover the states, the last runs to the end')
  ok(sectionAt(s, 4) === 1, 'a state belongs to its parent\'s section')
  ok(shape([{ id: 'x', section: 'X' }, { id: 'y' }]) === 'X:xy', 'a label on the first slide: no untitled section')
  ok(shape([{ id: 'x', section: 'X' }, { id: 'y', stateOf: 'x', section: 'Y' }, { id: 'z' }]) === 'X:xz', 'a label on a state is ignored')
  ok(shape([{ id: 'x', section: 'X' }, { id: 'y', section: '  ' }]) === 'X:xy', 'a blank label is no label')
  // a state that drifted away still counts in its parent's section
  const drift: S[] = [{ id: 'p', section: 'P' }, { id: 'q', section: 'Q' }, { id: 'p1', stateOf: 'p' }]
  ok(sectionAt(drift, 2) === 0, 'a drifted state counts in its parent\'s section')
  ok(sectionParents(s, 'f').join() === '6,7' && sectionParents(s, '').join() === '0,1', 'sectionParents by key')
}

console.log('\nmoving slides')
{
  // a plain slide into another section joins it, positionally
  let s = apply(mk(), planMove(mk(), [0], 7))
  ok(ids(s) === 'b c d d1 e f a g h' && shape(s) === '-:b|A:cde|B:fag|C:h', `a slide dropped inside B joins B (${shape(s)})`)

  // the label slide alone: its name moves to the next slide that stayed
  s = apply(mk(), planMove(mk(), [2], 8, 'prev'))
  ok(shape(s) === '-:ab|A:de|B:fgc|C:h' && s.find((x) => x.id === 'd')!.section === 'A' && !s.find((x) => x.id === 'c')!.section,
    `moving A's first slide hands "A" to the next (${shape(s)})`)

  // the last slide of a section leaves: the section is gone
  s = apply(mk(), planMove(mk(), [8], 0))
  ok(shape(s) === '-:hab|A:cde|B:fg' && !s.find((x) => x.id === 'h')!.section, `C emptied by the move is gone (${shape(s)})`)
  // ...unless the SECTION is what is being moved (dragged by its header)
  s = apply(mk(), planMove(mk(), [8], 3, 'next', { asSections: true }))
  ok(shape(s) === '-:ab|C:h|A:cde|B:fg', `a one-slide section dragged by its header moves as a section (${shape(s)})`)

  // join 'next' at a section start joins it; 'prev' stays in the section before
  s = apply(mk(), planMove(mk(), [0], 6, 'next'))
  ok(shape(s) === '-:b|A:cde|B:afg|C:h' && s.find((x) => x.id === 'a')!.section === 'B' && !s.find((x) => x.id === 'f')!.section,
    `dropped under B's header: joins B, and leads it (${shape(s)})`)
  s = apply(mk(), planMove(mk(), [0], 6, 'prev'))
  ok(shape(s) === '-:b|A:cdea|B:fg|C:h', `dropped after A's last slide: joins A (${shape(s)})`)

  // order unchanged, membership changed: A's last slide joins B
  const p = planMove(mk(), [5], 6, 'next')
  ok(!!p && ids(p.order as S[]) === ids(mk()) && shape(apply(mk(), p)) === '-:ab|A:cd|B:efg|C:h', 'same order, joining the section below is still a change')
  ok(planMove(mk(), [5], 6, 'prev') === null, 'the same drop joining the section it is in: nothing to do')
  ok(planMove(mk(), [3], 3) === null && planMove(mk(), [3], 4) === null, 'a drop onto the selection itself: nothing')
  // the mirror: B's first slide dropped after A's last slide joins A, and B
  // carries on from the next slide (order unchanged, membership changed)
  const q = planMove(mk(), [6], 6, 'prev')
  ok(!!q && ids(q.order as S[]) === ids(mk()) && shape(apply(mk(), q)) === '-:ab|A:cdef|B:g|C:h',
    `a section's first slide dropped after the previous section's last slide joins it (${q ? shape(apply(mk(), q)) : 'null'})`)
  ok(planMove(mk(), [6, 7], 6, 'prev') === null, 'but a whole section dropped where it starts: nothing')
  ok(planMove(mk(), [3, 6], 3, 'prev') === null, 'and a scattered selection dropped onto itself: nothing')

  // whole sections: land on a boundary, never inside another
  s = apply(mk(), planMove(mk(), [6, 7], 3))
  ok(shape(s) === '-:ab|B:fg|A:cde|C:h', `B dropped inside A snaps to A's start (${shape(s)})`)
  s = apply(mk(), planMove(mk(), [6, 7], 5))
  ok(shape(s) === '-:ab|A:cde|B:fg|C:h' && planMove(mk(), [6, 7], 5) === null, 'B dropped near A\'s end snaps to where it already is: nothing')
  ok(shape(apply(mk(), planMove(mk(), [6, 7], 0))) === '-:ab|B:fg|A:cde|C:h', 'a section dropped into the untitled section goes after it')
  s = apply(mk(), planMove(mk(), [2, 3, 5, 8], 9))
  ok(shape(s) === '-:ab|B:fg|A:cde|C:h', `two whole sections move together and keep their names (${shape(s)})`)
  ok(ids(s).includes('d d1'), 'and the state stays behind its parent')

  // a state is never separated from its parent
  s = apply(mk(), planMove(mk(), [4], 0))
  ok(ids(s).startsWith('d d1 a') && shape(s) === '-:dab|A:ce|B:fg|C:h', `selecting a state moves its parent unit (${shape(s)})`)
}

console.log('\nrandom moves keep the invariants')
{
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  let s: S[] = [
    { id: 'a' }, { id: 'b', section: 'S1' }, { id: 'b1', stateOf: 'b' }, { id: 'b2', stateOf: 'b' }, { id: 'c' },
    { id: 'd', section: 'S2' }, { id: 'e' }, { id: 'e1', stateOf: 'e' }, { id: 'f', section: 'S3' }, { id: 'g' }, { id: 'h' },
  ]
  let broken = '', changed = 0
  for (let n = 0; n < 200 && !broken; n++) {
    const sel = Array.from({ length: 1 + rnd(3) }, () => rnd(s.length))
    const plan = planMove(s, sel, rnd(s.length + 1), rnd(2) ? 'next' : 'prev')
    if (plan) changed++
    s = apply(s, plan)
    for (let i = 0; i < s.length; i++) {
      const st = s[i]
      if (st.stateOf) {
        const prev = s[i - 1]
        if (!prev || (prev.id !== st.stateOf && prev.stateOf !== st.stateOf)) broken = `move ${n}: ${st.id} is not behind its parent (${ids(s)})`
        if (st.section) broken = `move ${n}: a label landed on state ${st.id}`
      }
    }
    if (s.length !== 11) broken = `move ${n}: slides lost`
  }
  ok(!broken && changed > 100, broken || `200 random moves (${changed} changed something): units contiguous, labels only on parents`)
}

console.log('\nmoving a section')
{
  const up = planMoveSection(mk(), 'f', -1) as S[]
  ok(shape(up) === '-:ab|B:fg|A:cde|C:h' && ids(up).includes('d d1'), `B up: swaps with A, the state rides along (${shape(up)})`)
  const down = planMoveSection(mk(), 'c', 1) as S[]
  ok(shape(down) === '-:ab|B:fg|A:cde|C:h', `A down (${shape(down)})`)
  ok(shape(planMoveSection(mk(), 'f', 1) as S[]) === '-:ab|A:cde|C:h|B:fg', 'B down: after C')
  ok(planMoveSection(mk(), 'c', -1) === null, 'not above the untitled section')
  ok(planMoveSection(mk(), 'h', 1) === null, 'not past the end')
  ok(planMoveSection(mk(), '', 1) === null, 'the untitled section does not move')
}

console.log('\ndeleting')
{
  const s = mk()
  const ch = labelsAfterDelete(s, new Set(['c']))
  ok(JSON.stringify(ch) === '[["d","A"]]', `deleting A's first slide keeps A on the next one (${JSON.stringify(ch)})`)
  ok(labelsAfterDelete(s, new Set(['h'])).length === 0, 'deleting the whole of C: nothing to relabel')
  ok(labelsAfterDelete([{ id: 'x' }, { id: 'y' }], new Set(['x'])).length === 0, 'no sections: nothing')
}

console.log('\nformat: model key, schema, untrusted, paste, sync')
{
  ok((MODEL_KEYS as Record<string, readonly string[]>).slide.includes('section'), 'modelkeys knows Slide.section')
  const schema = JSON.parse(readFileSync('schema/slides.json', 'utf8'))
  ok(JSON.stringify(schema).includes('"section"') && !!schema.$defs?.slide?.properties?.section, 'schema/slides.json has Slide.section')
  ok(typeof SLIDE_CHECKS.section === 'function', 'untrusted.ts checks it')
  const clean = sanitizeSlide({ id: 's1', elements: [], section: 'Intro' })
  ok(clean?.section === 'Intro', 'a pasted slide keeps a string label through sanitizing')
  const bad = sanitizeSlide({ id: 's1', elements: [], section: { evil: 1 } })
  ok(bad && bad.section === undefined, 'and drops a non-string one')
  const doc = newDoc() as BentoDoc
  const clip = parseClip(JSON.stringify({ __bento: 'clip', kind: 'slides', slides: [{ id: 'p1', elements: [], section: 'Intro', background: '#fff', transition: 'none', notes: '' }] }))
  const ins = clip ? insertSlides(clip, doc, 0) : []
  ok(ins.length === 1 && ins[0].section === undefined, 'a pasted slide never starts a section')

  // live sync: labels and moves are ordinary slide ops
  const base = newDoc() as BentoDoc
  base.slides = [0, 1, 2, 3].map((i) => ({ ...clone(base.slides[0]), id: `s${i}` }))
  const a = new SyncState('A'), b = new SyncState('B')
  const docA = clone(base), docB = clone(base)
  a.adopt(docA); b.adopt(docB)
  const before = clone(docA)
  const plan = planMove(docA.slides as any, [3], 1, 'next')
  docA.slides[2].section = 'Two'
  docA.slides = (plan?.order ?? docA.slides) as any
  b.apply(docB, a.diff(before, docA, { text: true }))
  ok(docB.slides.map((x) => x.id).join() === docA.slides.map((x) => x.id).join() && docB.slides.find((x) => x.id === 's2')?.section === 'Two',
    `a peer gets the same order and the label (${docB.slides.map((x) => `${x.id}${x.section ? ':' + x.section : ''}`).join(' ')})`)
  // concurrent: A renames, B moves the labelled slide; both converge
  const ba = clone(docA), bb = clone(docB)
  docA.slides.find((x) => x.id === 's2')!.section = 'Renamed'
  docB.slides = [docB.slides[3], ...docB.slides.slice(0, 3)]
  const opsA = a.diff(ba, docA, { text: true }), opsB = b.diff(bb, docB, { text: true })
  b.apply(docB, opsA); a.apply(docA, opsB)
  const view = (d: BentoDoc) => d.slides.map((x) => `${x.id}${x.section ? ':' + x.section : ''}`).join(' ')
  ok(view(docA) === view(docB) && view(docA).includes('s2:Renamed'), `a rename and a move converge (${view(docA)} | ${view(docB)})`)
  const bd = clone(docA)
  delete docA.slides.find((x) => x.id === 's2')!.section
  b.apply(docB, a.diff(bd, docA, { text: true }))
  ok(docB.slides.every((x) => x.section === undefined), 'removing the label reaches the peer')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
