#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync M0 convergence rig.
//
//   node scripts/test-sync.ts        (Node ≥ 23.6 strips types natively)
//
// Property-based: N simulated actors mutate their own replica through the
// same differ the editor uses, ops travel through per-(from,to) FIFO queues
// delivered in random interleavings, and at quiescence every replica's
// materialized document AND sync state must be identical. Plus targeted
// cases: delete-wins, undo-resurrection, move-vs-delete, RGA text merge,
// gap buffering, snapshot merge (file forks), and same-element-id on many
// slides (the morph idiom — baseDoc carries a duplicated 'cast' id so every
// random run exercises composite element identity).

import { SyncState, keyBetween, spreadKey, tokenize, materialize, contentHash } from '../slides/src/sync/crdt.ts'
import type { Op } from '../slides/src/sync/crdt.ts'
// Generator + fixtures are SHARED with scripts/test-sync-equiv.ts (the
// byte-equivalence rig) — one opinion about what a document and an edit are.
import { mulberry32, stable, baseDoc, randomMutation } from './lib/sync-fixtures.ts'
import type { Doc } from './lib/sync-fixtures.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) {
    failures++
    console.error(`  ✗ ${msg}`)
  }
}

// ---------------------------------------------------------------------------
// keyBetween / spreadKey / tokenize unit properties
// ---------------------------------------------------------------------------
{
  console.log('keyBetween properties…')
  const rnd = mulberry32(1)
  const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  const randKey = () => {
    let k = ''
    const n = 1 + Math.floor(rnd() * 6)
    for (let i = 0; i < n; i++) k += DIGITS[Math.floor(rnd() * 62)]
    while (k.endsWith('0') && k.length > 1) k = k.slice(0, -1)
    return k === '0' ? '1' : k
  }
  for (let i = 0; i < 20000; i++) {
    let a = randKey()
    let b = randKey()
    if (a === b) continue
    if (a > b) [a, b] = [b, a]
    const m = keyBetween(a, b)
    ok(a < m && m < b, `between(${a},${b}) = ${m} out of range`)
    ok(!m.endsWith('0'), `between(${a},${b}) = ${m} ends in 0`)
  }
  for (let i = 0; i < 2000; i++) {
    const a = randKey()
    const lo = keyBetween('', a)
    const hi = keyBetween(a, '')
    ok(lo < a, `before(${a}) = ${lo} not lower`)
    ok(hi > a, `after(${a}) = ${hi} not higher`)
  }
  // chains: repeated prepend/append stay ordered and reasonably short
  let k = keyBetween('', '')
  let prev = k
  for (let i = 0; i < 200; i++) {
    const n = keyBetween(prev, '')
    ok(n > prev, `append chain broke at ${i}`)
    prev = n
  }
  ok(prev.length < 60, `append chain key grew to ${prev.length} chars`)
  prev = k
  for (let i = 0; i < 200; i++) {
    const n = keyBetween('', prev)
    ok(n < prev, `prepend chain broke at ${i}`)
    prev = n
  }
  for (let n = 1; n <= 40; n++) {
    for (let i = 0; i + 1 < n; i++) {
      ok(spreadKey(i, n) < spreadKey(i + 1, n), `spreadKey(${i},${n}) not increasing`)
    }
  }
  const t = tokenize('a<b>x&amp;y</b> ok')
  ok(t.join('|') === 'a|<b>|x|&amp;|y|</b>| |o|k', `tokenize: ${t.join('|')}`)
  ok(t.join('') === 'a<b>x&amp;y</b> ok', 'tokenize round-trip')
}

// ---------------------------------------------------------------------------
// simulated replicas
// ---------------------------------------------------------------------------

class Replica {
  doc: Doc
  state: SyncState
  shadow: string
  log: Op[] = []
  undoStack: string[] = []
  counter = 0
  actor: string
  constructor(actor: string) {
    this.actor = actor
    this.doc = baseDoc()
    this.state = new SyncState(actor)
    this.state.adopt(this.doc)
    this.shadow = JSON.stringify(this.doc)
  }
  /** run an editor-like mutation, diff, return the minted ops */
  /** `text: false` diffs a changed text key as a whole-value SET, as diffText's self-heal fallback does */
  mutate(fn: (doc: Doc) => void, text = true): Op[] {
    this.undoStack.push(this.shadow)
    fn(this.doc)
    return this.flush(text)
  }
  undo(): Op[] {
    const prev = this.undoStack.pop()
    if (!prev) return []
    this.doc = JSON.parse(prev)
    return this.flush()
  }
  flush(text = true): Op[] {
    const ops = this.state.diff(JSON.parse(this.shadow), this.doc, { text, places: true })
    this.shadow = JSON.stringify(this.doc)
    this.log.push(...ops)
    return ops
  }
  receive(ops: Op[]) {
    this.state.apply(this.doc, ops)
    this.log.push(...ops)
    this.shadow = JSON.stringify(this.doc)
  }
  /** numbers this copy has used that no op it handed over carries */
  unsent(): number[] {
    const have = new Set(this.log.filter((o) => o.a === this.actor).map((o) => o.s))
    return Array.from({ length: this.state.vv[this.actor] ?? 0 }, (_, i) => i + 1).filter((n) => !have.has(n))
  }
  /** numbers of ours that two different ops were handed over with */
  reused(): number[] {
    const by = new Map<number, string>()
    return this.log.filter((o) => {
      if (o.a !== this.actor) return false
      const text = JSON.stringify(o), had = by.get(o.s)
      by.set(o.s, text)
      return had !== undefined && had !== text
    }).map((o) => o.s)
  }
  fingerprint(): string {
    const d = JSON.parse(JSON.stringify(this.doc))
    delete d.modified
    return stable(d)
  }
  stateFingerprint(): string {
    const j = this.state.toJSON() as any
    // txt of DEAD nodes is invisible and intentionally asymmetric (kept on
    // one side, buffered as pending ops on the other) — excluded here
    const txt = Object.fromEntries(Object.entries(j.txt).filter(([id]) => !this.state.dead(id)))
    return stable({ regs: j.regs, pos: j.pos, births: j.births, tombs: j.tombs, txt, vv: j.vv })
  }
}

// ---------------------------------------------------------------------------
// random convergence runs
// ---------------------------------------------------------------------------
{
  console.log('random convergence runs…')
  const SEEDS = parseInt(process.env.SEEDS ?? '40', 10)
  const SEED_ONLY = process.env.SEED_ONLY ? parseInt(process.env.SEED_ONLY, 10) : 0
  if (process.env.DBG_EL) (globalThis as any).__dbgEl = process.env.DBG_EL
  const STEPS = parseInt(process.env.STEPS ?? '140', 10)
  const ACTORS = parseInt(process.env.ACTORS ?? '3', 10)
  for (let seed = SEED_ONLY || 1; seed <= (SEED_ONLY || SEEDS); seed++) {
    const rnd = mulberry32(seed * 7919)
    const N = ACTORS
    const reps = Array.from({ length: N }, (_, i) => new Replica(`a${i}`))
    // per-(from,to) FIFO queues of op batches
    const queues = new Map<string, Op[][]>()
    const qk = (f: number, t: number) => `${f}>${t}`
    for (let f = 0; f < N; f++) for (let t = 0; t < N; t++) if (f !== t) queues.set(qk(f, t), [])

    for (let s = 0; s < STEPS; s++) {
      const dice = rnd()
      if (dice < 0.45) {
        const i = Math.floor(rnd() * N)
        const r = reps[i]
        ;(globalThis as any).__dbgTag = `mut@${r.actor}`
        const ops = rnd() < 0.06 ? r.undo() : r.mutate(randomMutation(r, rnd))
        if (ops.length) for (let t = 0; t < N; t++) if (t !== i) queues.get(qk(i, t))!.push(ops)
      } else {
        // deliver one pending batch on a random edge
        const edges = [...queues.entries()].filter(([, q]) => q.length)
        if (!edges.length) continue
        const [key, q] = edges[Math.floor(rnd() * edges.length)]
        const to = parseInt(key.split('>')[1], 10)
        ;(globalThis as any).__dbgTag = `recv@${reps[to].actor}`
        reps[to].receive(q.shift()!)
      }
    }
    // drain
    let moved = true
    while (moved) {
      moved = false
      for (const [key, q] of queues) {
        if (!q.length) continue
        moved = true
        const to = parseInt(key.split('>')[1], 10)
        ;(globalThis as any).__dbgTag = `drain@${reps[to].actor}`
        reps[to].receive(q.shift()!)
      }
    }
    const fp0 = reps[0].fingerprint()
    const st0 = reps[0].stateFingerprint()
    let bad = false
    for (const r of reps) ok(!r.unsent().length && !r.reused().length, `seed ${seed}: ${r.actor} used numbers it never sent (${r.unsent()}) or used twice (${r.reused()})`)
    for (let i = 1; i < N; i++) {
      ok(reps[i].fingerprint() === fp0, `seed ${seed}: doc diverged (replica ${i})`)
      ok(reps[i].stateFingerprint() === st0, `seed ${seed}: state diverged (replica ${i})`)
      if (reps[i].fingerprint() !== fp0 || reps[i].stateFingerprint() !== st0) bad = true
    }
    if (bad) {
      // componentwise blame
      for (const part of ['regs', 'pos', 'births', 'tombs', 'txt', 'vv'] as const) {
        const p0 = stable((reps[0].state.toJSON() as any)[part])
        for (let i = 1; i < N; i++) {
          const pi = stable((reps[i].state.toJSON() as any)[part])
          if (pi !== p0) {
            let d = 0
            while (d < p0.length && p0[d] === pi[d]) d++
            console.error(`    seed ${seed} ${part} differs @${d}:\n      r0: …${p0.slice(Math.max(0, d - 60), d + 120)}\n      r${i}: …${pi.slice(Math.max(0, d - 60), d + 120)}`)
          }
        }
      }
      for (let i = 1; i < N; i++) {
        const fi = reps[i].fingerprint()
        if (fi === fp0) continue
        let d = 0
        while (d < fp0.length && fp0[d] === fi[d]) d++
        console.error(`    seed ${seed} doc differs @${d}:\n      r0: …${fp0.slice(Math.max(0, d - 80), d + 160)}\n      r${i}: …${fi.slice(Math.max(0, d - 80), d + 160)}`)
      }
      break
    }
  }
}

// ---------------------------------------------------------------------------
// targeted semantics
// ---------------------------------------------------------------------------
{
  console.log('delete-wins vs concurrent edit…')
  const A = new Replica('A')
  const B = new Replica('B')
  const opsA = A.mutate((d) => d.slides.splice(1, 1)) // A deletes s2
  const opsB = B.mutate((d) => {
    d.slides[1].elements[0].html = 'edited concurrently'
  })
  A.receive(opsB)
  B.receive(opsA)
  ok(A.fingerprint() === B.fingerprint(), 'delete-wins converged')
  ok(!A.doc.slides.some((s: any) => s.id === 's2'), 'slide gone on A')
  ok(!B.doc.slides.some((s: any) => s.id === 's2'), 'slide gone on B')
}
{
  console.log('undo resurrects a deleted slide…')
  const A = new Replica('A')
  const B = new Replica('B')
  const del = A.mutate((d) => d.slides.splice(1, 1))
  B.receive(del)
  ok(!B.doc.slides.some((s: any) => s.id === 's2'), 'B saw the delete')
  const res = A.undo()
  ok(res.length > 0, 'undo produced ops')
  B.receive(res)
  ok(B.doc.slides.some((s: any) => s.id === 's2'), 'B saw the resurrection')
  ok(A.fingerprint() === B.fingerprint(), 'resurrection converged')
  ok(B.doc.slides.find((s: any) => s.id === 's2').elements.length === 2, 'slide content restored')
}
{
  console.log('move-out vs slide-delete cascade…')
  const A = new Replica('A')
  const B = new Replica('B')
  // A moves s1-r1 to s3; B deletes s1 (saw r1 inside → cascades it)
  const mv = A.mutate((d) => {
    const s1 = d.slides.find((s: any) => s.id === 's1')
    const s3 = d.slides.find((s: any) => s.id === 's3')
    const i = s1.elements.findIndex((e: any) => e.id === 's1-r1')
    const [el] = s1.elements.splice(i, 1)
    s3.elements.push(el)
  })
  const del = B.mutate((d) => d.slides.splice(0, 1))
  A.receive(del)
  B.receive(mv)
  ok(A.fingerprint() === B.fingerprint(), 'move-vs-delete converged')
}
{
  console.log('concurrent inserts keep both…')
  const A = new Replica('A')
  const B = new Replica('B')
  const ia = A.mutate((d) => d.slides[0].elements.push({ id: 'A-new', type: 'shape', shape: 'rect', x: 1, y: 1, w: 10, h: 10, rotation: 0, opacity: 1, fill: '#111', stroke: 'none', strokeWidth: 0, radius: 0 }))
  const ib = B.mutate((d) => d.slides[0].elements.push({ id: 'B-new', type: 'shape', shape: 'rect', x: 2, y: 2, w: 10, h: 10, rotation: 0, opacity: 1, fill: '#222', stroke: 'none', strokeWidth: 0, radius: 0 }))
  A.receive(ib)
  B.receive(ia)
  ok(A.fingerprint() === B.fingerprint(), 'concurrent inserts converged')
  const ids = A.doc.slides[0].elements.map((e: any) => e.id)
  ok(ids.includes('A-new') && ids.includes('B-new'), 'both inserts present')
}
{
  console.log('RGA: concurrent text edits merge…')
  const A = new Replica('A')
  const B = new Replica('B')
  const ea = A.mutate((d) => {
    const el = d.slides[0].elements[0]
    el.html = 'START ' + el.html // prepend
  })
  const eb = B.mutate((d) => {
    const el = d.slides[0].elements[0]
    el.html = el.html + ' END' // append
  })
  A.receive(eb)
  B.receive(ea)
  ok(A.fingerprint() === B.fingerprint(), 'text merge converged')
  const html = A.doc.slides[0].elements[0].html
  ok(html.startsWith('START ') && html.endsWith(' END') && html.includes('<b>world</b>'), `merged text kept both edits: "${html}"`)
}
{
  console.log('RGA: same-position concurrent inserts stay whole…')
  const A = new Replica('A')
  const B = new Replica('B')
  const ea = A.mutate((d) => (d.slides[0].elements[0].html = 'Hello ABC <b>world</b>'))
  const eb = B.mutate((d) => (d.slides[0].elements[0].html = 'Hello XYZ <b>world</b>'))
  A.receive(eb)
  B.receive(ea)
  ok(A.fingerprint() === B.fingerprint(), 'same-position insert converged')
  const html = A.doc.slides[0].elements[0].html as string
  ok(html.includes('ABC') && html.includes('XYZ'), `both runs present: "${html}"`)
  ok(/ABC/.test(html) && !/A.*B.*C/.test(html.replace(/ABC/, '')), `runs not interleaved: "${html}"`)
}
{
  console.log('gap buffering + catch-up…')
  const A = new Replica('A')
  const B = new Replica('B')
  const b1 = A.mutate((d) => (d.title = 'one'))
  const b2 = A.mutate((d) => (d.title = 'two'))
  const b3 = A.mutate((d) => (d.title = 'three'))
  B.receive(b3) // arrives first — must buffer
  ok(B.doc.title === 'Rig deck', 'gapped op held back')
  ok(B.state.gappedActors.includes('A'), 'gap detected for catch-up')
  B.receive(b1)
  ok(B.doc.title === 'one', 'first op applied, gap persists')
  B.receive(b2) // fills the gap → drains b3
  ok(B.doc.title === 'three', 'gap drained in order')
  ok(A.fingerprint() === B.fingerprint(), 'gap run converged')
}
{
  console.log('snapshot merge (file fork / late joiner)…')
  const A = new Replica('A')
  const B = new Replica('B')
  A.mutate((d) => (d.title = 'A says'))
  A.mutate((d) => d.slides[0].elements.push({ id: 'A-x', type: 'shape', shape: 'rect', x: 5, y: 5, w: 10, h: 10, rotation: 0, opacity: 1, fill: '#333', stroke: 'none', strokeWidth: 0, radius: 0 }))
  B.mutate((d) => (d.slides[2].background = '#654321'))
  B.mutate((d) => d.slides.splice(1, 1)) // B deletes s2
  // exchange snapshots both ways (no op log)
  const aDoc = JSON.parse(JSON.stringify(A.doc))
  const aState = JSON.parse(JSON.stringify(A.state.toJSON()))
  const bDoc = JSON.parse(JSON.stringify(B.doc))
  const bState = JSON.parse(JSON.stringify(B.state.toJSON()))
  A.state.mergeSnapshot(A.doc, bDoc, bState)
  A.shadow = JSON.stringify(A.doc)
  B.state.mergeSnapshot(B.doc, aDoc, aState)
  B.shadow = JSON.stringify(B.doc)
  ok(A.fingerprint() === B.fingerprint(), 'snapshot fork merge converged')
  ok(A.doc.title === 'A says', 'A title survived')
  ok(!A.doc.slides.some((s: any) => s.id === 's2'), 'B delete survived')
  ok(A.doc.slides[0].elements.some((e: any) => e.id === 'A-x'), 'A insert survived')
  // late joiner from pristine file
  const C = new Replica('C')
  C.state.mergeSnapshot(C.doc, JSON.parse(JSON.stringify(A.doc)), A.state.toJSON())
  C.shadow = JSON.stringify(C.doc)
  ok(C.fingerprint() === A.fingerprint(), 'late joiner converged from snapshot')
}
{
  console.log('op-log catch-up (missingFor)…')
  const A = new Replica('A')
  const B = new Replica('B')
  const batches = [
    A.mutate((d) => (d.title = 'x1')),
    A.mutate((d) => (d.slides[0].background = '#222222')),
    A.mutate((d) => d.slides[0].elements.push({ id: 'A-q', type: 'shape', shape: 'rect', x: 9, y: 9, w: 10, h: 10, rotation: 0, opacity: 1, fill: '#444', stroke: 'none', strokeWidth: 0, radius: 0 })),
  ]
  B.receive(batches[0])
  const missing = B.state.missingFor(A.log, B.state.toJSON().vv)
  ok(missing.length === batches[1].length + batches[2].length, `missingFor found ${missing.length} ops`)
  B.receive(missing)
  ok(A.fingerprint() === B.fingerprint(), 'log catch-up converged')
}

// ---------------------------------------------------------------------------
// duplicated element ids across slides (the morph idiom) — regression for
// the v1 bare-id identity collapse that dropped one copy per replica
// ---------------------------------------------------------------------------
const castCount = (d: Doc) =>
  d.slides.filter((s: any) => s.elements.some((e: any) => e.id === 'cast')).length
{
  console.log('dup id across slides: adopt + structural op keeps every copy…')
  // the launch-blocker repro: both replicas adopt the same file with 'cast'
  // on s1 AND s2; any structural op must not evict either copy anywhere
  const A = new Replica('A')
  const B = new Replica('B')
  const ops = A.mutate((d) =>
    d.slides[0].elements.push({ id: 'A-extra', type: 'shape', shape: 'rect', x: 3, y: 3, w: 10, h: 10, rotation: 0, opacity: 1, fill: '#123', stroke: 'none', strokeWidth: 0, radius: 0 }),
  )
  B.receive(ops)
  ok(A.fingerprint() === B.fingerprint(), 'adopt-dup structural op converged')
  ok(castCount(A.doc) === 2, `A keeps cast on both slides (${castCount(A.doc)})`)
  ok(castCount(B.doc) === 2, `B keeps cast on both slides (${castCount(B.doc)})`)
}
{
  console.log('dup id: concurrent edits land on the right copy…')
  const A = new Replica('A')
  const B = new Replica('B')
  const castOn = (d: Doc, sid: string) =>
    d.slides.find((s: any) => s.id === sid).elements.find((e: any) => e.id === 'cast')
  const ea = A.mutate((d) => (castOn(d, 's1').x = 111))
  const eb = B.mutate((d) => (castOn(d, 's2').x = 222))
  A.receive(eb)
  B.receive(ea)
  ok(A.fingerprint() === B.fingerprint(), 'per-copy edits converged')
  ok(castOn(A.doc, 's1').x === 111 && castOn(A.doc, 's2').x === 222, 'each copy took its own edit on A')
  ok(castOn(B.doc, 's1').x === 111 && castOn(B.doc, 's2').x === 222, 'each copy took its own edit on B')
}
{
  console.log('dup id: concurrent RGA text edits stay per-copy…')
  const A = new Replica('A')
  const B = new Replica('B')
  const castOn = (d: Doc, sid: string) =>
    d.slides.find((s: any) => s.id === sid).elements.find((e: any) => e.id === 'cast')
  const ea = A.mutate((d) => (castOn(d, 's1').html = 'ONE ' + castOn(d, 's1').html))
  const eb = B.mutate((d) => (castOn(d, 's2').html = castOn(d, 's2').html + ' TWO'))
  A.receive(eb)
  B.receive(ea)
  ok(A.fingerprint() === B.fingerprint(), 'per-copy text edits converged')
  ok(castOn(A.doc, 's1').html === 'ONE Morph <b>me</b>', `s1 copy text: "${castOn(A.doc, 's1').html}"`)
  ok(castOn(A.doc, 's2').html === 'Morph <b>me</b> TWO', `s2 copy text: "${castOn(A.doc, 's2').html}"`)
}
{
  console.log('dup id: created by diff (paste-with-same-id) replicates…')
  const A = new Replica('A')
  const B = new Replica('B')
  const mk = () => ({ id: 'dup-x', type: 'shape', shape: 'rect', x: 7, y: 7, w: 20, h: 20, rotation: 0, opacity: 1, fill: '#777', stroke: 'none', strokeWidth: 0, radius: 0 })
  const o1 = A.mutate((d) => d.slides[0].elements.push(mk()))
  const o2 = A.mutate((d) => d.slides[1].elements.push({ ...mk(), x: 77 }))
  B.receive(o1)
  B.receive(o2)
  ok(A.fingerprint() === B.fingerprint(), 'diff-created dup converged')
  const on = (d: Doc, sid: string) =>
    d.slides.find((s: any) => s.id === sid).elements.find((e: any) => e.id === 'dup-x')
  ok(on(B.doc, 's1')?.x === 7 && on(B.doc, 's2')?.x === 77, 'both copies present on B with their own props')
}
{
  console.log('dup id: delete one copy, edit the other concurrently…')
  const A = new Replica('A')
  const B = new Replica('B')
  const del = A.mutate((d) => {
    const s1 = d.slides.find((s: any) => s.id === 's1')
    s1.elements = s1.elements.filter((e: any) => e.id !== 'cast')
  })
  const edit = B.mutate((d) => {
    const c = d.slides.find((s: any) => s.id === 's2').elements.find((e: any) => e.id === 'cast')
    c.fill = undefined
    c.x = 999
  })
  A.receive(edit)
  B.receive(del)
  ok(A.fingerprint() === B.fingerprint(), 'delete-one-copy converged')
  ok(!A.doc.slides.find((s: any) => s.id === 's1').elements.some((e: any) => e.id === 'cast'), 's1 copy gone')
  ok(A.doc.slides.find((s: any) => s.id === 's2').elements.find((e: any) => e.id === 'cast').x === 999, 's2 copy edited')
}
{
  console.log('dup id: concurrent moves onto one slide converge…')
  // A moves s1's cast → s3 while B moves s2's cast → s3: both replicas must
  // agree (the two copies collapse to one under the within-slide id
  // invariant — documented degradation, never divergence)
  const A = new Replica('A')
  const B = new Replica('B')
  const mv = (d: Doc, from: string) => {
    const f = d.slides.find((s: any) => s.id === from)
    const s3 = d.slides.find((s: any) => s.id === 's3')
    const i = f.elements.findIndex((e: any) => e.id === 'cast')
    const [el] = f.elements.splice(i, 1)
    s3.elements.push(el)
  }
  const ma = A.mutate((d) => mv(d, 's1'))
  const mb = B.mutate((d) => mv(d, 's2'))
  A.receive(mb)
  B.receive(ma)
  ok(A.fingerprint() === B.fingerprint(), 'colliding moves converged')
  ok(
    A.doc.slides.find((s: any) => s.id === 's3').elements.filter((e: any) => e.id === 'cast').length === 1,
    'exactly one cast on s3 after collision',
  )
}
{
  console.log('dup id: snapshot fork merge keeps both copies…')
  const A = new Replica('A')
  const B = new Replica('B')
  A.mutate((d) => (d.slides.find((s: any) => s.id === 's1').elements.find((e: any) => e.id === 'cast').y = 41))
  B.mutate((d) => (d.slides.find((s: any) => s.id === 's2').elements.find((e: any) => e.id === 'cast').y = 42))
  const aDoc = JSON.parse(JSON.stringify(A.doc))
  const aState = JSON.parse(JSON.stringify(A.state.toJSON()))
  const bDoc = JSON.parse(JSON.stringify(B.doc))
  const bState = JSON.parse(JSON.stringify(B.state.toJSON()))
  A.state.mergeSnapshot(A.doc, bDoc, bState)
  A.shadow = JSON.stringify(A.doc)
  B.state.mergeSnapshot(B.doc, aDoc, aState)
  B.shadow = JSON.stringify(B.doc)
  ok(A.fingerprint() === B.fingerprint(), 'dup-id fork merge converged')
  ok(castCount(A.doc) === 2, 'both copies survive the fork merge')
  const y = (sid: string) =>
    A.doc.slides.find((s: any) => s.id === sid).elements.find((e: any) => e.id === 'cast').y
  ok(y('s1') === 41 && y('s2') === 42, 'fork edits landed on their own copies')
}

{
  // LARGE TEXT. The rig only ever generated short strings, which is how a
  // stack overflow in applyTxtToState survived 46k checks: tokenize() is
  // per-character, so ~200KB of text is ~200k tokens, and inserting them with
  // splice(idx, 0, ...toks) spread them as CALL ARGUMENTS and blew the stack.
  // The throw happened inside diff(), so session.flush() failed and NOTHING
  // synced for the rest of the session. Guard the whole class here.
  console.log('large text: 300KB element diffs, merges and converges…')
  const A = new Replica('A')
  const B = new Replica('B')
  const big = 'word '.repeat(60_000) // ~300KB
  const ea = A.mutate((d) => { d.slides[0].elements[0].html = big + ' AAA' })
  const eb = B.mutate((d) => { d.slides[0].elements[0].html = d.slides[0].elements[0].html + ' BBB' })
  A.receive(eb)
  B.receive(ea)
  ok(A.fingerprint() === B.fingerprint(), 'large-text merge converged')
  const html = A.doc.slides[0].elements[0].html
  ok(html.includes('AAA') && html.includes('BBB'), 'large-text merge kept both edits')
  ok(html.length > 200_000, `large text survived the merge (${html.length} chars)`)
}
{
  // DIFF FAILURE RECOVERY. A differ bug must not wedge the session: the shadow
  // only advances after a successful diff, so an uncaught throw re-diffs the
  // same delta forever. session.ts recovers by advancing the shadow and
  // shipping a snapshot — but those discarded ops CONSUMED sequence numbers,
  // leaving a permanent hole that stalls peers on the gap buffer. This asserts
  // the snapshot actually clears that stall.
  console.log('diff failure: seq gap from discarded ops recovers via snapshot…')
  const A = new Replica('A')
  const B = new Replica('B')
  B.receive(A.mutate((d) => { d.title = 't1' }))
  // ops A mints then DISCARDS, exactly as a mid-diff throw would: seqs spent,
  // ops never broadcast
  A.mutate((d) => { d.title = 't2' })
  A.mutate((d) => { d.title = 't3' })
  const later = A.mutate((d) => { d.title = 't4' })
  B.receive(later)
  ok(B.doc.title === 't1', 'peer stalls on the sequence gap (as designed)')
  // the recovery session.ts performs
  B.state.mergeSnapshot(B.doc, JSON.parse(JSON.stringify(A.doc)), JSON.parse(JSON.stringify(A.state.toJSON())))
  ok(B.doc.title === 't4', 'snapshot cleared the gap and caught the peer up')
  ok(A.fingerprint() === B.fingerprint(), 'diff-failure recovery converged')
}
{
  console.log('pre-v2 saved state and snapshots are discarded…')
  const A = new Replica('A')
  const legacy = { lamport: 9, vv: { Z: 4 }, regs: { 'cast x': [9, 'Z'] }, pos: {}, births: {}, tombs: {}, txt: {}, stash: {}, limbo: {} }
  const s = SyncState.fromJSON('A', legacy as any)
  ok(s.lamport === 0 && Object.keys(s.regs).length === 0, 'v1 state ignored by fromJSON')
  const before = A.fingerprint()
  const r = A.state.mergeSnapshot(A.doc, baseDoc(), legacy as any)
  ok(!r.changed && A.fingerprint() === before, 'v1 snapshot ignored by mergeSnapshot')
}

{
  // A FIRST-SAVED file must carry its CRDT state, or a colleague's offline
  // edit on top of it is LOST. session.attach() restores collab.sync when the
  // file has it; without it the file joins as a never-synced adopt, whose null
  // registers [0,''] lose to every real op, and the replica's Lamport clock
  // starts near zero. So the colleague's causally LATER edit carries a lower
  // stamp than the author's OLDER ones, and loses (measured on #792, which
  // skipped stampInto for a deck that wasn't yet share-eligible: its first save).
  console.log('a first-saved file must carry its sync state, or a later offline edit is lost…')
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
  const field = (d: Doc) => (d.slides[0].elements[0] as { x: number })
  const scenario = (stamped: boolean) => {
    // A: a never-shared deck, a field edited five times, then the FIRST save
    const docA = baseDoc()
    const A = new SyncState('A'); A.adopt(docA)
    const logA: Op[] = []
    for (let i = 1; i <= 5; i++) {
      const before = clone(docA); field(docA).x = 100 + i
      logA.push(...A.diff(before, docA, { text: true, places: true }))
    }
    const file = { doc: clone(docA), sync: stamped ? clone(A.toJSON()) : null }
    // B opens that file OFFLINE, as session.attach() does, and edits on top of it
    const docB = clone(file.doc)
    const B = file.sync ? SyncState.fromJSON('B', file.sync) : new SyncState('B')
    B.adopt(docB)
    const before = clone(docB); field(docB).x = 999
    const opsB = B.diff(before, docB, { text: true, places: true })
    // they meet
    A.apply(docA, opsB)
    B.apply(docB, logA)
    return { a: field(docA).x, b: field(docB).x }
  }
  const kept = scenario(true)
  ok(kept.a === 999 && kept.b === 999, "with collab.sync (what stampInto writes): the colleague's later edit wins on both")
  // the control that makes the row above mean something: the same scenario
  // WITHOUT the stamp must show the loss, or this rig can't see the bug
  const lost = scenario(false)
  ok(lost.a === lost.b && lost.a === 105, 'control: WITHOUT collab.sync the later edit is lost (both converge on the older 105)')
}

{
  // A malformed item from a peer must not stop sync. Each bad item sits between
  // two good ones, on two copies; both good ones must land, the sender's
  // sequence must advance, and edits must still cross both ways afterwards.
  console.log('a malformed item from a peer does not stop sync…')
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
  const K = (sl: string, el: string) => `${sl}\u001f${el}`
  const box = (id: unknown) => ({ id, type: 'shape', x: 1 })
  const slide = (id: string, elements: unknown) => ({ id, background: '#1', notes: '', elements })
  const attempt = (name: string, f: () => void) => { try { f() } catch (e) { ok(false, `${name}: threw ${(e as Error).message}`) } }
  let round = 0
  const crosses = (name: string, A: Replica, B: Replica) => {
    for (const [X, Y, way] of [[A, B, 'A>B'], [B, A, 'B>A'], [A, B, 'A>B again']] as const) attempt(`${name}, ${way}`, () => {
      const tag = `${way} ${++round}`
      const first = X.doc.slides.find((q: any) => q.id === 's1')
      Y.receive(copy(X.mutate((d) => {
        d.title = tag
        if (first) { first.notes = tag; first.elements.push(box(`n-${tag}`)) }
        d.slides.find((q: any) => q.id === 's3')?.elements.push(box(`m-${tag}`))
        d.assets.mark = tag
      })))
      const got = Y.doc.slides.find((q: any) => q.id === 's1')
      ok(!!first && got?.notes === tag && got.elements.some((e: any) => e.id === `n-${tag}`) &&
        Y.doc.title === tag && Y.doc.assets.mark === tag, `${name}: edits cross ${tag}`)
      Y.receive(copy(X.mutate((d) => { d.slides.reverse(); d.slides.forEach((q: any) => q.elements.reverse()) })))
      const order = (d: Doc) => d.slides.map((q: any) => `${q.id}:${q.elements.map((e: any) => e.id)}`).join(' ')
      ok(order(X.doc) === order(Y.doc), `${name}: reordering crosses ${tag}`)
    })
    ok(A.fingerprint() === B.fingerprint(), `${name}: the copies agree`)
  }
  const el = K('s1', 's1-t1')
  const bad: [string, unknown[]][] = [
    ['control', []],
    ...[null, undefined, 5, [null], []].map((v): [string, unknown[]] => [`child list ${JSON.stringify(v)}`, [{ op: 'set', sl: 's1', k: 'elements', v }]]),
    ['child list through el', [{ op: 'del', kind: 'slide', id: 's1', cas: [] }, { op: 'set', el: 's1', k: 'elements', v: null, l: 95 }, { op: 'ins', kind: 'slide', id: 's1', ord: 'V', node: slide('s1', [box('s1-t1')]) }]],
    ['child list set before its slide', [{ op: 'set', sl: 'late', k: 'elements', v: null, l: 95 }, { op: 'ins', kind: 'slide', id: 'late', ord: 'W', node: slide('late', []) }]],
    ['slide id', [{ op: 'set', sl: 's1', k: 'id', v: 's2' }]],
    ['element id', [{ op: 'set', sl: 's1', el, k: 'id', v: { toString: 1 } }]],
    ['set el 5', [{ op: 'set', el: 5, k: 'x', v: 1 }]],
    ['set key 5', [{ op: 'set', k: 5, v: 1 }]],
    ['assets 5', [{ op: 'set', k: 'assets', v: 5 }]],
    ['null element', [{ op: 'ins', kind: 'element', id: K('s1', 'q'), sl: 's1', ord: 'V', node: null }]],
    ['element under another key', [{ op: 'ins', kind: 'element', id: K('s1', 'q'), sl: 's1', ord: 'V', node: box('other') }]],
    ['element under another slide', [{ op: 'ins', kind: 'element', id: K('s1', 'q'), sl: 's2', ord: 'V', node: box('q') }]],
    ['slide whose child id is an object', [{ op: 'ins', kind: 'slide', id: 'q', ord: 'V', node: slide('q', [box({ toString: 1 })]) }]],
    ['null slide', [{ op: 'ins', kind: 'slide', id: 'q', ord: 'V', node: null }]],
    ['slide without a child list', [{ op: 'ins', kind: 'slide', id: 'q', ord: 'V', node: { id: 'q' } }]],
    ['slide with a null child', [{ op: 'ins', kind: 'slide', id: 'q', ord: 'V', node: slide('q', [null]) }]],
    ['slide under another key', [{ op: 'ins', kind: 'slide', id: 'q', ord: 'V', node: slide('s1', []) }]],
    ['slide under an element key', [{ op: 'ins', kind: 'slide', id: K('s1', 's1-r1'), ord: 'V', node: slide(K('s1', 's1-r1'), []) }]],
    ['slide named @doc', [{ op: 'ins', kind: 'slide', id: '@doc', ord: 'V', node: slide('@doc', []) }]],
    ['ins ord an object', [{ op: 'ins', kind: 'slide', id: 'q', ord: { toString: 1 }, node: slide('q', []) }]],
    ['element delete naming a slide', [{ op: 'del', kind: 'element', id: 's1' }]],
    ['cascade naming a slide', [{ op: 'del', kind: 'slide', id: 'gone', cas: ['s1'] }]],
    ['cascade 5', [{ op: 'del', kind: 'slide', id: 'gone', cas: 5 }]],
    ['ord an object', [{ op: 'ord', kind: 'slide', id: 's1', ord: { toString: 1 } }]],
    ['ord id an object', [{ op: 'ord', kind: 'slide', id: { toString: 1 }, ord: 'V' }]],
    ['txt on a value that is not text', [{ op: 'set', el, k: 'html', v: null }, { op: 'txt', el, sd: [90, 'q'], del: ['x'] }]],
    ['txt el 5', [{ op: 'txt', el: 5, sd: [9, 'q'] }]],
    ['txt without sd', [{ op: 'txt', el, base: 'x' }, { op: 'txt', el }]],
    ['txt base null', [{ op: 'txt', el, sd: [9, 'q'], base: null }]],
    ['txt del 5', [{ op: 'txt', el, sd: [9, 'q'], base: 'x', del: 5 }]],
    ['txt ins 5', [{ op: 'txt', el, sd: [9, 'q'], base: 'x', ins: 5 }]],
    ['txt ins with a null group', [{ op: 'txt', el, sd: [9, 'q'], base: 'x', ins: [null] }]],
    ['txt tokens in a string', [{ op: 'txt', el, sd: [9, 'q'], base: 'x', ins: [{ at: '^', toks: 'xy' }] }]],
    ['txt tokens 5', [{ op: 'txt', el, sd: [9, 'q'], base: 'x', ins: [{ at: '^', toks: 5 }] }]],
  ]
  for (const [name, items] of bad) for (const late of [false, true]) {
    const label = late ? `${name} (via the gap buffer)` : name
    const A = new Replica('A'), B = new Replica('B')
    const ops = [{ op: 'set', sl: 's2', k: 'notes', v: 'before' }, ...items, { op: 'set', sl: 's2', k: 'background', v: 'after' }]
      .map((o, i) => ({ a: 'peer', s: i + 1, l: 50 + i, ...(o as object) })) as Op[]
    for (const r of [A, B]) attempt(label, () => { if (late) r.receive(copy(ops.slice(1))); r.receive(copy(late ? ops.slice(0, 1) : ops)) })
    for (const r of [A, B]) {
      const s2 = r.doc.slides.find((q: any) => q.id === 's2')
      ok(s2?.notes === 'before' && s2.background === 'after' && r.state.vv.peer === ops.length && !r.state.births['@doc'], `${label}: the good ops landed and the sequence advanced`)
    }
    crosses(label, A, B)
  }
  {
    const A = new Replica('A'), B = new Replica('B')
    const ops = [null, 5, { a: 'peer', s: 1, l: 50, op: 'set', k: 'title', v: 'after' }] as unknown as Op[]
    for (const r of [A, B]) attempt('not an op', () => r.state.apply(r.doc, copy(ops)))
    ok([A, B].every((r) => r.doc.title === 'after' && r.state.lamport === 50), 'not an op: skipped, and the good op landed')
    for (const r of [A, B]) r.shadow = JSON.stringify(r.doc)
    crosses('not an op', A, B)
  }
  {
    // a file may hold elements whose id is missing or a number: still accepted
    const A = new Replica('A'), B = new Replica('B')
    const ops = A.mutate((d) => { d.slides[2].elements.push(box(undefined), box(7)); d.slides.push(slide('odd', [box(undefined), box(8)])) })
    B.receive(copy(ops))
    ok(B.doc.slides[2].elements.length === 2 && B.doc.slides.find((q: any) => q.id === 'odd')?.elements.length === 2, 'elements with a missing or numeric id still sync')
    const C = new Replica('C')
    C.state.mergeSnapshot(C.doc, copy(A.doc), copy(A.state.toJSON()))
    ok(C.doc.slides.find((q: any) => q.id === 'odd')?.elements.length === 2, 'and still arrive in a snapshot')
  }

  const snaps: [string, (d: Doc, st: any) => void][] = [
    ['control', () => {}],
    ['null slide', (d) => { d.slides.unshift(null) }],
    ['child list null', (d, st) => { d.slides[0].elements = null; st.regs['s1 notes'] = [60, 'peer'] }],
    ['new slide, child list null', (d, st) => { d.slides.unshift(slide('q', null)); st.births.q = [60, 'peer'] }],
    ['slide named @doc', (d) => { d.slides.unshift(slide('@doc', [])) }],
    ['slide id an object', (d) => { d.slides.unshift(slide({ toString: 1 } as never, [])) }],
    ['null child', (d, st) => { d.slides[0].elements.push(null, box('sibling')); st.pos[K('s1', 'sibling')] = { p: 's1', o: 'V', r: [st.lamport, 'peer'] } }],
    ['child whose id is an object', (d) => { d.slides[0].elements.push(box({ toString: 1 })) }],
    ['register over the child list', (d, st) => { d.slides[0].elements = []; st.regs['s1 elements'] = [60, 'peer'] }],
    ['register over an id', (_d, st) => { st.regs[`${el} id`] = [60, 'peer'] }],
    ['assets 5', (d, st) => { d.assets = 5; st.regs['@doc assets'] = [60, 'peer'] }],
    ['null limbo', (_d, st) => { st.limbo[K('s1', 'q')] = null; st.births[K('s1', 'q')] = [60, 'peer']; st.pos[K('s1', 'q')] = { p: 's1', o: 'V', r: [60, 'peer'] } }],
    ['null limbo named @doc', (_d, st) => { st.limbo['@doc'] = null }],
    ['null birth', (_d, st) => { st.births.born = null }],
    ['null tomb', (_d, st) => { st.tombs[K('s2', 's2-t1')] = null }],
    ['null pos', (_d, st) => { st.pos.s1 = null }],
    ['pos without a stamp', (_d, st) => { st.pos.s1 = { p: '@doc', o: 'V' } }],
    ['pos ord an object', (_d, st) => { st.pos.s1 = { p: '@doc', o: { toString: 1 }, r: [60, 'peer'] } }],
    ['pos under another slide', (d, st) => { d.slides[0].elements.push(box('w')); st.pos[K('s1', 'w')] = { p: 's2', o: 'V', r: [60, 'peer'] } }],
    ['null register', (_d, st) => { st.regs['s1 notes'] = null }],
    ['null text state', (_d, st) => { st.txt[el] = null }],
    ['null token', (_d, st) => { st.txt[el] = { sd: [60, 'peer'], toks: [null] } }],
    ['@doc reborn', (d, st) => { st.births['@doc'] = [60, 'peer']; d.docId = 'other'; d.collab = { room: 'other', key: 'other' } }],
  ]
  for (const [name, spoil] of snaps) {
    const label = `snapshot, ${name}`
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    const collab = { room: 'mine', key: 'mine' }
    const before = new Replica('before').mutate((d) => { d.slides.push(slide('born', [])); d.slides[1].elements.shift() })
    for (const r of [A, B]) { r.doc.collab = copy(collab); r.receive(copy(before)) }
    P.mutate((d) => { d.title = 'good'; d.slides.push(slide('fresh', [box('f')])) })
    const d = copy(P.doc), st = copy(P.state.toJSON()) as any
    spoil(d, st)
    for (const r of [A, B]) {
      attempt(label, () => r.state.mergeSnapshot(r.doc, copy(d), copy(st)))
      r.shadow = JSON.stringify(r.doc)
      ok(r.doc.title === 'good' && r.doc.slides.find((q: any) => q?.id === 'fresh')?.elements.length === 1, `${label}: the good items landed`)
      ok(r.doc.docId === 'doc-1' && JSON.stringify(r.doc.collab) === JSON.stringify(collab), `${label}: docId and collab are unchanged`)
      ok(!r.state.births['@doc'] && !r.state.births.q && !r.state.births[K('s1', 'q')] && !r.state.pos[K('s1', 'q')] &&
        r.doc.slides.find((q: any) => q.id === 's1')?.elements.some((e: any) => e.id === 's1-t1') &&
        (name !== 'null child' || r.doc.slides.some((q: any) => q.elements.some((e: any) => e.id === 'sibling'))) &&
        (name !== 'child list null' || !r.state.regs['s1 notes']), `${label}: a refused item left no record`)
    }
    crosses(label, A, B)
  }
  for (const [k, parked] of [['elements', { v: null, r: [95, 'peer'] }], ['notes', { v: 'x' }]] as const) {
    // a value parked for a deleted slide is replayed when the slide comes back
    const label = `snapshot, parked ${k}`
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    P.mutate((d) => { d.slides = d.slides.filter((q: any) => q.id !== 's1') })
    const st = copy(P.state.toJSON()) as any
    st.regs[`s1 ${k}`] = [95, 'peer']
    st.stash.s1 = { [k]: parked }
    for (const r of [A, B]) attempt(label, () => {
      r.state.mergeSnapshot(r.doc, copy(P.doc), copy(st))
      r.receive([{ a: 'back', s: 1, l: 90, op: 'ins', kind: 'slide', id: 's1', ord: 'V', node: slide('s1', [box('s1-t1')]) }] as unknown as Op[])
    })
    if (k === 'elements') crosses(label, A, B)
    ok([A, B].every((r) => r.doc.slides.find((q: any) => q.id === 's1')?.elements?.length), `${label}: the slide came back`)
  }
  {
    // a refused slide takes ALL its records with it: its older delete without
    // its newer birth would drop a slide that is alive everywhere else
    const label = 'snapshot, restored slide with a bad child list'
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    P.mutate((d) => d.slides.splice(0, 1))
    P.undo()
    const d = copy(P.doc), st = copy(P.state.toJSON()) as any
    d.slides.find((q: any) => q.id === 's1').elements = null
    st.limbo[K('s1', 'q')] = box('q')
    st.pos[K('s1', 'q')] = { p: 's1', o: 'V', r: [st.lamport, 'peer'] }
    for (const r of [A, B]) attempt(label, () => { r.state.mergeSnapshot(r.doc, copy(d), copy(st)); r.shadow = JSON.stringify(r.doc) })
    ok([A, B].every((r) => r.doc.slides.some((q: any) => q.id === 's1') && !r.state.tombs.s1), `${label}: the slide is still there`)
    ok([A, B].every((r) => !r.state.limbo[K('s1', 'q')] && !r.doc.slides.some((q: any) => q.elements.some((e: any) => e.id === 'q'))), `${label}: nothing of it was kept`)
    crosses(label, A, B)
  }
  {
    const A = new Replica('A'), P = new Replica('peer')
    P.mutate((d) => { d.title = 'good' })
    for (const d of [null, { ...copy(P.doc), slides: null }]) attempt('snapshot without a slide list', () => A.state.mergeSnapshot(A.doc, d as never, copy(P.state.toJSON())))
    ok(!A.state.vv.peer, 'a snapshot without a slide list counts nothing as seen')
    A.receive(copy(P.log))
    ok(A.doc.title === 'good', 'so the same edits still arrive as ops')
  }

  // two live copies, then one that joins later, then both reloaded
  const reload = (r: Replica, actor: string): Replica => {
    const n = new Replica(actor)
    n.doc = copy(r.doc)
    n.state = SyncState.fromJSON(actor, copy(r.state.toJSON()))
    n.state.adopt(n.doc)
    n.shadow = JSON.stringify(n.doc)
    return n
  }
  const everyone = (name: string, A: Replica, B: Replica) => {
    crosses(name, A, B)
    const C = new Replica('C')
    attempt(`${name}, joining later`, () => C.state.mergeSnapshot(C.doc, copy(A.doc), copy(A.state.toJSON())))
    C.shadow = JSON.stringify(C.doc)
    // the copy that just joined edits FIRST: nothing but the snapshot has set its clock
    crosses(`${name}, joining later`, C, A)
    crosses(`${name}, after a reload`, reload(A, 'A2'), reload(A, 'B2'))
  }
  // Values arrive as JSON text, parsed afresh for each copy (so 1e999 stays itself).
  // No row edits text.
  const wire = (t: string) => JSON.parse(t)
  console.log('a peer cannot break the clock…')
  for (const l of [undefined, '"x"', '"60"', 'true', '{}', '-5', '1.5', '1e999', '1e300', '9007199254740992', '9007199254740991', '4503599627370496']) {
    const label = `clock ${l ?? 'missing'}`
    const A = new Replica('A'), B = new Replica('B')
    for (const r of [A, B]) attempt(label, () => r.receive([
      wire(`{"a":"peer","s":1,${l ? `"l":${l},` : ''}"op":"set","sl":"s2","k":"notes","v":"x"}`),
      wire('{"a":"peer","s":2,"l":51,"op":"set","sl":"s2","k":"background","v":"after"}'),
    ]))
    ok([A, B].every((r) => r.doc.slides[1].background === 'after' && r.state.vv.peer === 2), `${label}: the next good op landed`)
    if (l === '1.5') ok([A, B].every((r) => r.doc.slides[1].notes === 'x'), `${label}: accepted`)
    if (['"60"', '-5', '1e300'].includes(l!)) ok([A, B].every((r) => r.doc.slides[1].notes === 'second'), `${label}: refused`)
    everyone(label, A, B)
  }
  {
    const A = new Replica('A'), B = new Replica('B')
    for (const r of [A, B]) r.receive([wire('{"a":"peer","s":1,"l":9000,"op":"set","sl":"s1","k":"id","v":"x"}'), wire('{"a":"peer","s":2,"l":8000,"op":"set","k":"prototype.x","v":1}')])
    ok([A, B].every((r) => r.state.lamport < 100 && r.state.vv.peer === 2), 'a refused op uses up its sequence but does not move the clock')
    everyone('a refused op', A, B)
  }
  for (const way of ['op', 'snapshot'] as const) {
    // One far-ahead stamp, then ordinary edits past wherever it took the clocks.
    // Copies that only get an honest snapshot of that must not fall behind, and
    // merging one must not push a live copy ahead of the others.
    const label = `after one far-ahead ${way}`
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    for (const r of [A, B]) {
      if (way === 'op') r.receive([wire('{"a":"peer","s":1,"l":9007199254740991,"op":"set","sl":"s2","k":"notes","v":"x"}')])
      else {
        const st = copy(P.state.toJSON()) as any
        st.regs['s2 notes'] = wire('[9007199254740991,"peer"]')
        r.state.mergeSnapshot(r.doc, copy(P.doc), st)
        r.shadow = JSON.stringify(r.doc)
      }
    }
    crosses(label, A, B)
    const before = A.state.lamport
    for (let i = 0; i < 3; i++) A.state.mergeSnapshot(A.doc, copy(B.doc), copy(B.state.toJSON()))
    A.shadow = JSON.stringify(A.doc)
    ok(A.state.lamport - before < 100, `${label}: merging honest snapshots does not push the clock`)
    // last: the joiner trades edits with A alone, so B would wait for A's numbers
    everyone(`${label}, and after those merges`, A, B)
  }
  {
    // a file whose clock is already past the free range still works
    const A = new Replica('A'), B = new Replica('B')
    A.state.lamport = 2 ** 52 + 5
    everyone('a clock past the free range', A, B)
    ok(B.state.lamport > 2 ** 52 + 5 && B.state.lamport < 2 ** 52 + 2 ** 20, 'and the other copy keeps up with it')
  }
  console.log('an op with no place in a sequence is skipped…')
  for (const head of ['"a":{"toString":1},"s":1', '"a":5,"s":1', '"s":1', '"a":"peer"', ...['{"toString":1}', '"1"', '1.5', '0', '-1', '1e999', '9007199254740992'].map((n) => `"a":"peer","s":${n}`)]) {
    const label = `header ${head}`
    const A = new Replica('A'), B = new Replica('B')
    const bad = `{${head},"l":50,"op":"set","sl":"s2","k":"notes","v":"x"}`
    for (const r of [A, B]) attempt(label, () => r.receive([wire(bad), wire('{"a":"peer","s":1,"l":51,"op":"set","sl":"s2","k":"background","v":"after"}')]))
    ok([A, B].every((r) => r.doc.slides[1].background === 'after' && r.doc.slides[1].notes === 'second' && r.state.vv.peer === 1 && Object.keys(r.state.vv).length === 1), `${label}: skipped, and the good op with the next number landed`)
    everyone(label, A, B)
  }
  for (const claim of ['"9"', '1.5', '-1', '1e999', '9007199254740991', '4503599627370496']) {
    // both live copies get the claim about A, and A's next edits still arrive
    const label = `snapshot, vv claim ${claim}`
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    for (const r of [A, B]) {
      const st = copy(P.state.toJSON()) as any
      st.vv.A = wire(claim)
      attempt(label, () => r.state.mergeSnapshot(r.doc, copy(P.doc), st))
    }
    if (claim !== '4503599627370496') { ok(!B.state.vv.A, `${label}: refused`); everyone(label, A, B); continue }
    // Exactly the limit: the live copies and a reload are fine. OPEN: a copy that
    // joins later refuses A's count once it passes the limit, so it misses A's
    // edits until A reloads (an unlimited claim can stop them for everyone).
    crosses(label, A, B)
    crosses(`${label}, after a reload`, reload(A, 'A2'), reload(A, 'B2'))
  }
  for (const clock of [2.5, 1000000.25, 3]) {
    // An older copy whose clock was made fractional stamps its real edits with
    // fractions, and saves that clock: opened here, its edits must still arrive.
    const label = `a saved clock of ${clock}`
    const O = new Replica('O')
    const saved = copy(O.state.toJSON()) as any
    saved.lamport = clock
    const open = (actor: string): Replica => { const r = new Replica(actor); r.state = SyncState.fromJSON(actor, copy(saved)); r.state.adopt(r.doc); return r }
    const A = open('A'), B = new Replica('B')
    const first = A.mutate((d) => { d.slides[1].notes = 'first edit' })
    ok(first.length === 1 && first[0].l === clock + 1, `${label}: its first edit is stamped from it`)
    B.receive(copy(first))
    ok(B.doc.slides[1].notes === 'first edit', `${label}: its first edit arrives`)
    // text: both type, one deletes, at different places
    const a = A.mutate((d) => { d.slides[0].elements[0].html = 'START ' + d.slides[0].elements[0].html })
    const b = B.mutate((d) => { d.slides[0].elements[0].html = d.slides[0].elements[0].html.replace('world', 'all') + ' END' })
    A.receive(copy(b)); B.receive(copy(a))
    const html = A.doc.slides[0].elements[0].html
    ok(html === B.doc.slides[0].elements[0].html && html === 'START Hello <b>all</b> END', `${label}: text typed and deleted by both merges (${html})`)
    everyone(label, A, B)
  }
  for (const [part, put, kept] of [
    ['lamport', (st) => { st.lamport = 2.5 }, (st) => st.lamport >= 2.5],
    ['births', (st) => { st.births.s1 = [2.5, 'peer'] }, (st) => st.births.s1?.[0] === 2.5],
    ['tombs', (st) => { st.tombs[K('s1', 'none')] = [2.5, 'peer'] }, (st) => st.tombs[K('s1', 'none')]?.[0] === 2.5],
    ['pos', (st) => { st.pos.s1 = { p: '@doc', o: '0z', r: [2.5, 'peer'] } }, (st) => st.pos.s1.r[0] === 2.5],
    ['regs', (st) => { st.regs['s1 notes'] = [2.5, 'peer'] }, (st) => st.regs['s1 notes']?.[0] === 2.5],
    ['txt', (st) => { st.txt[el] = { sd: [2.5, 'h'], toks: [{ id: 's2.5.h.0', t: 'x' }] } }, (st) => st.txt[el]?.sd[0] === 2.5],
  ] as [string, (st: any) => void, (st: any) => boolean][]) {
    const label = `snapshot, a fraction in ${part}`
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    for (const r of [A, B]) {
      const st = copy(P.state.toJSON()) as any
      st.lamport = 3
      put(st)
      attempt(label, () => r.state.mergeSnapshot(r.doc, copy(P.doc), st))
      r.shadow = JSON.stringify(r.doc)
      ok(kept(r.state), `${label}: kept`)
    }
    everyone(label, A, B)
  }
  console.log('a text op that adds and deletes nothing is used up once…')
  const waiting = (r: Replica): number => Object.values((r.state as any).pending as Record<string, unknown[]>).reduce((n, l) => n + l.length, 0)
  const gone = K('s1', 's1-r1')
  for (const [what, extra] of [
    ['an empty group', { ins: [{ at: '^', toks: [] }] }],
    ['empty groups', { ins: [{ at: '^', toks: [] }, { at: 'nowhere', toks: [] }] }],
    ['an empty group after an unknown token', { ins: [{ at: 'nowhere', toks: [] }] }],
    ['empty lists', { ins: [], del: [] }],
    ['nothing at all', {}],
  ] as [string, object][]) for (const base of [undefined, '']) for (const [where, node] of [['a node it lacks', K('s1', 'nope')], ['a node it has', el], ['a deleted node', gone]]) for (const route of ['live', 'gap', 'catch-up'] as const) {
    const label = `text op with ${what}${base === undefined ? '' : ' and a base'}, ${where}, ${route}`
    const A = new Replica('A'), B = new Replica('B')
    const empty = { op: 'txt', el: node, sd: [9, 'q'], ...(base === undefined ? {} : { base }), ...extra }
    const good = { op: 'set', sl: 's2', k: 'background', v: 'after' }
    // catch-up: good, bad and good again, from several senders, in one batch
    const list = (route === 'catch-up' ? [{ op: 'del', kind: 'element', id: gone }, { op: 'set', sl: 's2', k: 'notes', v: 'x' }, empty, empty, good] : [{ op: 'del', kind: 'element', id: gone }, empty, good])
      .map((o, i) => ({ a: 'peer', s: i + 1, l: 5 + i, ...o })) as Op[]
    const other = [{ a: 'peer2', s: 1, l: 20, ...empty }, { a: 'peer2', s: 2, l: 21, op: 'set', k: 'assets.other', v: 'there' }] as Op[]
    for (const r of [A, B]) attempt(label, () => {
      if (route === 'gap') { r.receive(copy(list.slice(1))); r.receive(copy(list.slice(0, 1))) } else r.receive(copy(route === 'catch-up' ? [...list, ...other] : list))
    })
    ok([A, B].every((r) => r.doc.slides[1].background === 'after' && r.state.vv.peer === list.length && (route !== 'catch-up' || r.doc.assets.other === 'there')), `${label}: the rest of the batch landed`)
    // It waits as on main: for a deleted node to come back, or (with no base) for its
    // seed, as `q` matches no text here. Once it has run with a base, it isn't kept.
    const may = where === 'a deleted node' || base === undefined ? (route === 'catch-up' ? 3 : 1) : 0
    ok([A, B].every((r) => waiting(r) === may), `${label}: ${may ? 'waits, as on main' : 'not kept'} (${waiting(A)})`)
    if (route === 'live') everyone(label, A, B)
  }
  {
    // pending: it arrives for a node that is not there yet, behind a real edit that waits
    const label = 'empty text ops beside an edit waiting for its node'
    const A = new Replica('A')
    const late = K('s1', 'late')
    attempt(label, () => A.receive([
      { a: 'peer', s: 1, l: 5, op: 'txt', el: late, sd: [9, 'q'], base: 'seed', ins: [{ at: '^', toks: ['X'] }] },
      { a: 'peer', s: 2, l: 6, op: 'txt', el: late, sd: [9, 'q'], ins: [{ at: '^', toks: [] }] },
      { a: 'peer', s: 3, l: 7, op: 'txt', el: late, sd: [9, 'q'], del: ['unknown'], ins: [{ at: '^', toks: [] }] },
    ] as unknown as Op[]))
    ok(waiting(A) === 2, `${label}: the two real edits wait, the empty one does not (${waiting(A)})`)
    attempt(label, () => A.receive([{ a: 'peer', s: 4, l: 8, op: 'ins', kind: 'element', id: late, sl: 's1', ord: 'V', node: { id: 'late', type: 'text', html: 'seed' } }] as unknown as Op[]))
    ok(waiting(A) === 0 && A.doc.slides[0].elements.find((e: any) => e.id === 'late')?.html === 'seedX', `${label}: the real text is there when the node arrives`)
  }
  {
    // what must not change: empty groups beside real tokens, seeds others wait for
    const label = 'empty groups beside real edits'
    const A = new Replica('A'), B = new Replica('B')
    const mix = [{ a: 'peer', s: 1, l: 60, op: 'txt', el, sd: [50, 'q'], base: 'ab', del: ['s50.q.0'], ins: [{ at: '^', toks: [] }, { at: '^', toks: ['X', 'Y'] }, { at: 's50.q.1', toks: [] }] }] as unknown as Op[]
    for (const r of [A, B]) attempt(label, () => { r.receive(copy(mix)); r.receive(copy(mix)) })
    ok([A, B].every((r) => r.doc.slides[0].elements[0].html === 'XYb'), `${label}: land once (${A.doc.slides[0].elements[0].html})`)
    everyone(label, A, B)
    const C = new Replica('C')
    attempt(label, () => C.receive([{ a: 'peer', s: 1, l: 60, op: 'txt', el, sd: [50, 'q'], ins: [{ at: '^', toks: ['X'] }] }] as unknown as Op[]))
    ok(waiting(C) === 1, 'a real edit waits for its seed')
    attempt(label, () => C.receive([{ a: 'peer2', s: 1, l: 61, op: 'txt', el, sd: [50, 'q'], base: 'ab', ins: [{ at: '^', toks: [] }] }] as unknown as Op[]))
    ok(waiting(C) === 0 && C.doc.slides[0].elements[0].html === 'Xab', `and lands when the seed comes with nothing else (${C.doc.slides[0].elements[0].html})`)
    const D = new Replica('D')
    attempt(label, () => D.receive([
      { a: 'peer', s: 1, l: 50, op: 'del', kind: 'element', id: el },
      { a: 'peer', s: 2, l: 51, op: 'txt', el, sd: [60, 'q'], base: 'seeded', ins: [{ at: '^', toks: [] }] },
      { a: 'peer', s: 3, l: 55, op: 'ins', kind: 'element', id: el, sl: 's1', ord: 'V', node: { ...baseDoc().slides[0].elements[0], html: 'payload' } },
    ] as unknown as Op[]))
    ok(D.doc.slides[0].elements.find((e: any) => e.id === 's1-t1')?.html === 'seeded' && waiting(D) === 0, 'a seed for a deleted node still lands when the node comes back')
  }
  console.log('a text op with no edits ends the same in either order…')
  {
    // It can still seed a text: with no base, from the html when its hash matches.
    // Copies that get it on either side of a delete, or before the text exists, must
    // end alike, so it waits as on main. Later edits replace the whole text.
    const node = baseDoc().slides[0].elements[0]
    const seed = (over: object = {}) => ({ a: 'zz', s: 1, l: 7, op: 'txt', el, sd: [1e6, contentHash(node.html)], ...over })
    const gone = { a: 'other', s: 1, l: 20, op: 'del', kind: 'element', id: el }
    const back = { a: 'other', s: 2, l: 30, op: 'ins', kind: 'element', id: el, sl: 's1', ord: 'V', node }
    const fresh = K('s1', 'fresh'), born = { a: 'other', s: 1, l: 30, op: 'ins', kind: 'element', id: fresh, sl: 's1', ord: 'V', node: { ...node, id: 'fresh' } }
    const cases: [string, unknown[], unknown[]][] = [
      ['on either side of a delete', [seed(), gone, back], [gone, seed(), back]],
      ['after a delete, or after the text is back', [gone, seed(), back], [gone, back, seed()]],
      ['before or after its text is inserted', [seed({ el: fresh }), born], [born, seed({ el: fresh })]],
      ['with a base, on either side of a delete', [seed({ base: node.html }), gone, back], [gone, seed({ base: node.html }), back]],
    ]
    for (const [name, x, y] of cases) for (const first of [0, 1]) {
      const label = `a text op with no edits, ${name}, ${first ? 'B' : 'A'} edits first`
      const A = new Replica('A'), B = new Replica('B')
      attempt(label, () => { for (const o of x) A.receive([copy(o)] as Op[]); for (const o of y) B.receive([copy(o)] as Op[]) })
      const id = name.includes('inserted') ? 'fresh' : 's1-t1'
      let agreed = 0
      for (let i = 0; i < 10; i++) {
        const [P, Q] = (i + first) % 2 ? [B, A] : [A, B]
        attempt(label, () => Q.receive(copy(P.mutate((d) => { const e = d.slides[0].elements.find((q: any) => q.id === id); if (e) e.html = `whole ${i}`; d.title = `t${i}` }))))
        if (A.fingerprint() === B.fingerprint()) agreed++
      }
      ok(agreed === 10, `${label}: the copies agree after each of 10 later edits (${agreed})`)
    }
  }
  {
    // Waiting is not progress: many of them wait for a node that is deleted and
    // brought back again and again, and each wakes once a time, with no loop.
    const label = 'text ops with no edits waiting through repeated deletes'
    const A = new Replica('A'), node = baseDoc().slides[0].elements[0]
    const ops: unknown[] = [{ a: 'other', s: 1, l: 20, op: 'del', kind: 'element', id: el }]
    for (let i = 0; i < 400; i++) ops.push({ a: `zz${i % 4}`, s: Math.floor(i / 4) + 1, l: 21, op: 'txt', el, sd: [9, `h${i % 3}`], ...(i % 2 ? { base: node.html } : {}), ins: [{ at: '^', toks: [] }] })
    const started = Date.now()
    attempt(label, () => A.receive(copy(ops) as Op[]))
    for (let round = 0; round < 6; round++) attempt(label, () => A.receive([
      { a: 'other', s: 2 + round * 2, l: 40 + round * 2, op: 'ins', kind: 'element', id: el, sl: 's1', ord: 'V', node },
      { a: 'other', s: 3 + round * 2, l: 41 + round * 2, op: 'del', kind: 'element', id: el },
    ] as unknown as Op[]))
    ok(Date.now() - started < 5_000 && A.state.vv.other === 13, `${label}: all delivered, in ${Date.now() - started} ms`)
  }
  for (const toks of [[], ['x']]) {
    // 20 of them in one catch-up batch, then one honest edit: no extra edits needed
    const label = `20 text ops with ${toks.length ? 'one token (the control)' : 'an empty group'} in a catch-up batch`
    const A = new Replica('A'), J = new Replica('J')
    const batch = Array.from({ length: 20 }, (_, i) => ({ a: 'peer', s: i + 1, l: 5 + i, op: 'txt', el: K('s1', 'nope'), sd: [1, 'h0'], base: '', ins: [{ at: '^', toks }] })) as unknown as Op[]
    attempt(label, () => A.receive(copy(batch)))
    const honest = A.mutate((d) => { d.title = 'honest' })
    attempt(label, () => J.receive(copy([...batch, ...honest])))
    ok(J.doc.title === 'honest' && J.state.vv.peer === 20, `${label}: the joiner is in step at once`)
    crosses(label, A, J)
  }
  console.log('a value an op may carry also passes in a snapshot, wherever it moves…')
  // plain JSON text, only just past the limits; `last` replaces the innermost value
  const nest = (n: number, last = '1') => JSON.parse('{"k":'.repeat(n) + last + '}'.repeat(n))
  const holder = (): Replica => {
    const r = new Replica('A')
    r.mutate((d) => { d.slides[0].elements.push({ id: 'plain', type: 'shape', x: 1 }) })
    return r
  }
  // a joiner (and a copy reopened from saved state) that gets only the holder's snapshot
  const reaches = (r: Replica): string => {
    const want = `t${++round}`
    r.mutate((d) => { d.title = want })
    const out: string[] = []
    for (const [how, st] of [['now', r.state], ['reopened', SyncState.fromJSON('again', copy(r.state.toJSON()))]] as const) {
      const C = new Replica('C')
      C.state.mergeSnapshot(C.doc, copy(r.doc), copy(st.toJSON()))
      // …and what the joiner then holds must pass on again: no level may be gained
      const D = new Replica('D')
      D.state.mergeSnapshot(D.doc, copy(C.doc), copy(C.state.toJSON()))
      if (C.doc.title !== want) out.push(how)
      else if (D.doc.title !== want) out.push(`${how}, passed on`)
    }
    return out.join('+') || 'yes'
  }
  const plain = K('s1', 'plain'), has = (o: any) => o?.meta !== undefined
  const slideOf = (r: Replica, id: string) => r.doc.slides.find((q: any) => q.id === id)
  // each route: the deepest value its op may carry, the op, where it lands, and a later delete of what holds it
  const routes: [string, number, (v: unknown) => object, (r: Replica) => boolean, ((d: Doc) => void)?][] = [
    ['set on an element', 64, (v) => ({ op: 'set', sl: 's1', el: plain, k: 'meta', v }), (r) => has(r.doc.slides[0].elements.find((e: any) => e.id === 'plain')), (d) => { d.slides[0].elements = d.slides[0].elements.filter((e: any) => e.id !== 'plain') }],
    ['set on a slide', 64, (v) => ({ op: 'set', sl: 's3', k: 'meta', v }), (r) => has(slideOf(r, 's3')), (d) => { d.slides = d.slides.filter((q: any) => q.id !== 's3') }],
    ['set on the document', 64, (v) => ({ op: 'set', k: 'meta', v }), (r) => has(r.doc)],
    ['set of a map entry', 64, (v) => ({ op: 'set', k: 'assets.deep', v }), (r) => r.doc.assets.deep !== undefined],
    ['set of a whole map', 64, (v) => ({ op: 'set', k: 'assets', v }), (r) => r.doc.assets.k !== undefined],
    ['ins of an element', 63, (v) => ({ op: 'ins', kind: 'element', id: K('s1', 'new'), sl: 's1', ord: 'V', node: { id: 'new', type: 'shape', meta: v } }), (r) => has(r.doc.slides[0].elements.find((e: any) => e.id === 'new')), (d) => { d.slides[0].elements = d.slides[0].elements.filter((e: any) => e.id !== 'new') }],
    ['ins of a slide, its own value', 63, (v) => ({ op: 'ins', kind: 'slide', id: 'new', ord: 'V', node: { ...slide('new', []), meta: v } }), (r) => has(slideOf(r, 'new')), (d) => { d.slides = d.slides.filter((q: any) => q.id !== 'new') }],
    ['ins of a slide, its element', 61, (v) => ({ op: 'ins', kind: 'slide', id: 'new', ord: 'V', node: slide('new', [{ ...box('x'), meta: v }]) }), (r) => has(slideOf(r, 'new')?.elements[0]), (d) => { d.slides = d.slides.filter((q: any) => q.id !== 'new') }],
    ['extra data beside a text seed', 63, (v) => ({ op: 'txt', el, sd: [9, 'q', v], base: 'x', ins: [{ at: '^', toks: ['y'] }] }), (r) => !!r.state.txt[el], (d) => { d.slides[0].elements.shift() }],
  ]
  for (const [name, limit, op, landed, remove] of routes) for (const [n, last, takes] of [
    [limit - 4, '1', true], [limit, '1', true], [limit + 1, '1', false], [limit, '{"__proto__":1}', false], [limit - 1, '{"__proto__":1}', false], [limit - 1, '{"k":1}', true],
  ] as [number, string, boolean][]) {
    const label = `${name}, ${n} levels${last === '1' ? '' : ` then ${last}`}`
    const r = holder()
    attempt(label, () => r.receive([{ a: 'peer', s: 1, l: 5, ...op(nest(n, last)) }] as unknown as Op[]))
    ok(landed(r) === takes && r.state.vv.peer === 1, `${label}: ${takes ? 'accepted' : 'refused'} as an op`)
    ok(reaches(r) === 'yes', `${label}: the snapshot reaches a joiner (${reaches(r)})`)
    if (takes && remove) {
      r.mutate(remove)
      ok(reaches(r) === 'yes', `${label}: and after the holder is deleted (${reaches(r)})`)
    }
  }
  for (const [where, set] of [['element', { sl: 's1', el: plain }], ['slide', { sl: 's3' }]] as const) for (const n of [61, 62, 64, 65]) {
    // a value set while its holder is deleted waits in stash, and comes back with it
    const label = `a value of ${n} levels parked for a deleted ${where}`
    const r = holder()
    const [id, node] = where === 'element' ? [plain, { id: 'plain', type: 'shape' }] : ['s3', slide('s3', [])]
    attempt(label, () => r.receive([
      { a: 'peer', s: 1, l: 5, op: 'del', kind: where, id },
      { a: 'peer', s: 2, l: 60, op: 'set', ...set, k: 'meta', v: nest(n) },
    ] as unknown as Op[]))
    ok(!!(r.state.stash[id]?.meta) === (n <= 64), `${label}: ${n <= 64 ? 'in stash' : 'refused'}`)
    ok(reaches(r) === 'yes', `${label}: the snapshot reaches a joiner (${reaches(r)})`)
    attempt(label, () => r.receive([{ a: 'peer', s: 3, l: 30, op: 'ins', kind: where, id, sl: 's1', ord: 'V', node }] as unknown as Op[]))
    ok(reaches(r) === 'yes', `${label}: and once it is back (${reaches(r)})`)
  }
  for (const n of [61, 63, 64, 65]) {
    // an element whose slide is deleted waits in limbo; the value must fit there, and back on the slide
    const label = `a value of ${n} levels on an element in limbo`
    const r = holder()
    attempt(label, () => r.receive([
      { a: 'peer', s: 1, l: 50, op: 'ins', kind: 'element', id: K('gone', 'x'), sl: 'gone', ord: 'V', node: box('x') },
      { a: 'peer', s: 2, l: 51, op: 'set', sl: 'gone', el: K('gone', 'x'), k: 'meta', v: nest(n) },
    ] as unknown as Op[]))
    ok(has(r.state.limbo[K('gone', 'x')]) === (n <= 64), `${label}: ${n <= 64 ? 'accepted' : 'refused'}`)
    ok(reaches(r) === 'yes', `${label}: the snapshot reaches a joiner (${reaches(r)})`)
    attempt(label, () => r.receive([{ a: 'peer', s: 3, l: 52, op: 'ins', kind: 'slide', id: 'gone', ord: 'V', node: slide('gone', []) }] as unknown as Op[]))
    ok(slideOf(r, 'gone')?.elements.length === 1 && reaches(r) === 'yes', `${label}: and once its slide is there (${reaches(r)})`)
  }
  for (const [part, limit, put] of [
    // a SNAPSHOT may not bring in a value too deep for where it can move next
    ['an element', 64, (d, _st, v) => { d.slides[0].elements[1].meta = v }],
    ['a slide', 64, (d, _st, v) => { d.slides[2].meta = v }],
    ['a map entry', 64, (d, _st, v) => { d.assets.deep = v }],
    ['the document', 65, (d, _st, v) => { d.meta = v }],
    ['limbo', 64, (_d, st, v) => { st.limbo[K('gone', 'x')] = { ...box('x'), meta: v }; st.pos[K('gone', 'x')] = { p: 'gone', o: 'V', r: [2, 'peer'] } }],
    ['stash', 64, (_d, st, v) => { st.tombs[K('s1', 'old')] = [2, 'peer']; st.stash[K('s1', 'old')] = { meta: { v, r: [2, 'peer'] } }; st.regs[`${K('s1', 'old')} meta`] = [2, 'peer'] }],
    ['beside a text seed', 63, (d, st, v) => { st.txt[el] = { sd: [2, 'h', v], toks: [] }; d.slides[0].elements[0].html = '' }],
  ] as [string, number, (d: Doc, st: any, v: unknown) => void][]) for (const [n, last, takes] of [[limit, '1', true], [limit + 1, '1', false], [limit, '{"__proto__":1}', false], [limit - 1, '{"__proto__":1}', false]] as [number, string, boolean][]) {
    const label = `a snapshot with ${n} levels${last === '1' ? '' : ` then ${last}`} in ${part}`
    const r = holder(), P = new Replica('peer')
    P.mutate((d) => { d.title = 'good' })
    const d = copy(P.doc), st = copy(P.state.toJSON()) as any
    put(d, st, nest(n, last))
    attempt(label, () => r.state.mergeSnapshot(r.doc, d, st))
    r.shadow = JSON.stringify(r.doc)
    ok((r.doc.title === 'good') === takes && (takes || !r.state.vv.peer), `${label}: ${takes ? 'accepted' : 'refused whole'}`)
    ok(reaches(r) === 'yes', `${label}: the copy's own snapshot still reaches a joiner (${reaches(r)})`)
  }
  for (const part of ['births', 'tombs', 'regs', 'pos', 'vv']) for (const bad of ['{"__proto__":1}', '{"k":{"constructor":1}}']) {
    const label = `a snapshot with ${bad} in its ${part}`
    const r = new Replica('A'), P = new Replica('peer')
    P.mutate((d) => { d.title = 'good' })
    const st = copy(P.state.toJSON()) as any
    st[part].extra = JSON.parse(bad)
    attempt(label, () => r.state.mergeSnapshot(r.doc, copy(P.doc), st))
    ok(r.doc.title !== 'good' && !r.state.vv.peer, `${label}: refused whole`)
  }
  // diff and diffText only: a flush that fails after diff, a relay refusal and other routes are
  // not covered here (this harness keeps its own log)
  console.log('diff and diffText never use a sequence number without its op…')
  for (const clock of [1000, 2 ** 53]) {
    // someone types just before a character whose clock is far ahead: the text
    // op's own check fails, and a whole-value set goes out instead
    const label = `typing just before a character with clock ${clock}`
    const A = new Replica('A'), B = new Replica('B')
    B.receive(copy(A.mutate((d) => { d.slides[0].elements[0].html = 'Xello <b>world</b>' })))
    const far = [{ a: 'zz-peer', s: 1, l: clock, op: 'txt', el, sd: (A.log[0] as any).sd, ins: [{ at: '^', toks: ['!'] }] }] as unknown as Op[]
    for (const r of [A, B]) r.receive(copy(far))
    const was = A.state.lamport
    const typed = A.mutate((d) => { d.slides[0].elements[0].html = 'Q' + d.slides[0].elements[0].html })
    ok(typed.length === 1 && typed[0].s === 2 && typed[0].op === (clock === 1000 ? 'txt' : 'set'), `${label}: one ${typed[0]?.op}, with the next number (${typed.map((o) => o.s)})`)
    // the failed try's tokens used a clock value, so it is not used again: the set takes the one after
    ok(typed[0]?.l === was + (clock === 1000 ? 1 : 2) && A.state.lamport === typed[0]?.l, `${label}: and a clock value of its own`)
    ok((clock === 1000) === !!A.state.txt[el] && (clock === 1000) === !A.state.regs[`${el} html`], `${label}: the text state matches what was sent`)
    B.receive(copy(typed))
    const later = A.mutate((d) => { d.title = 'later' })
    B.receive(copy(later))
    ok(B.doc.title === 'later' && !B.state.gappedActors.length && A.fingerprint() === B.fingerprint() && A.stateFingerprint() === B.stateFingerprint(), `${label}: the later title edit arrives live, and the copies agree`)
    const ops = new Replica('C'), snap = new Replica('D')
    ops.receive(copy([...far, ...A.log.filter((o) => o.a === 'A')]))
    snap.state.mergeSnapshot(snap.doc, copy(A.doc), copy(A.state.toJSON())); snap.shadow = JSON.stringify(snap.doc)
    ok([ops, snap].every((r) => r.doc.title === 'later' && r.fingerprint() === A.fingerprint()), `${label}: and for a copy that joins later, by ops or by snapshot`)
    ok(!A.unsent().length, `${label}: no number went unsent (${A.unsent()})`)
    crosses(label, A, B)
  }
  {
    const label = 'one set at 2^53, then three typed edits'
    const A = new Replica('A'), B = new Replica('B')
    const far = [{ a: 'peer', s: 1, l: 2 ** 53, op: 'set', k: 'title', v: 'x' }] as unknown as Op[]
    for (const r of [A, B]) r.receive(copy(far))
    for (const c of 'QRS') B.receive(copy(A.mutate((d) => { d.slides[0].elements[0].html += c })))
    B.receive(copy(A.mutate((d) => { d.slides[0].elements[1].x = 777 })))
    ok(B.doc.slides[0].elements[1].x === 777 && B.doc.slides[0].elements[0].html.endsWith('QRS') && !A.unsent().length, `${label}: all arrive, and no number went unsent`)
  }
  {
    // a diff that throws hands over none of its ops, so none may keep its number
    const label = 'a diff that throws part way'
    const A = new Replica('A'), B = new Replica('B')
    B.receive(copy(A.mutate((d) => { d.title = 'one' })))
    const [clock, number] = [A.state.lamport, A.state.vv.A]
    let threw = false
    try { A.mutate((d) => { d.title = 'two'; d.slides[0].elements.push(null) }) } catch { threw = true }
    ok(threw && A.state.vv.A === number && !A.unsent().length, `${label}: its number is given back`)
    ok(A.state.lamport > clock, `${label}: its clock value is not, so no two edits share a stamp`)
    A.doc.slides[0].elements.pop()
    A.shadow = JSON.stringify(A.doc) // what the session does, before it sends a snapshot
    const snap = [copy(A.doc), copy(A.state.toJSON())] as const
    const next = A.mutate((d) => { d.slides[0].notes = 'next' })
    ok(next[0].s === number + 1, `${label}: the next edit takes that number`)
    B.receive(copy(next))
    ok(B.doc.slides[0].notes === 'next' && !B.state.gappedActors.length, `${label}: so it arrives even without the snapshot`)
    B.state.mergeSnapshot(B.doc, ...snap); B.shadow = JSON.stringify(B.doc)
    ok(B.doc.title === 'two' && A.fingerprint() === B.fingerprint(), `${label}: and the snapshot still brings the edit it held`)
    crosses(label, A, B)
    const first = new Replica('A')
    try { first.mutate((d) => { d.title = 'x'; d.slides[0].elements.push(null) }) } catch { /* expected */ }
    ok(!first.state.vv.A, `${label}, as the first edit: nothing counts as sent`)
  }
  {
    // the trial edit throws after its tokens are in: none of them may share a
    // clock value with the next op (the getter stands in for any such throw)
    const label = 'a text edit that throws after writing its tokens'
    const A = new Replica('A')
    A.mutate((d) => { d.slides[0].elements[0].html = 'Xello <b>world</b>' })
    const gen = A.state.txt[el]
    let armed = true
    Object.defineProperty(gen, 'pd', { configurable: true, enumerable: false, get() { if (armed) { armed = false; throw new Error('injected') } return undefined } })
    let threw = false
    try { A.mutate((d) => { d.slides[0].elements[0].html = 'QXello <b>world</b>' }) } catch { threw = true }
    delete gen.pd
    const left = gen.toks.map((t) => t.id).filter((id) => id.endsWith('.A.0'))
    const next = A.mutate((d) => { d.title = 'next' })
    ok(threw && left.length > 0 && next.every((o) => !left.includes(`${o.l}.A.0`)), `${label}: the next op has its own clock value (${left} and ${next.map((o) => o.l)})`)
    ok(!A.unsent().length && !A.reused().length, `${label}: and every number has one op`)
  }
  for (const tok of [1, 3, 1e12, 2 ** 53]) {
    // A snapshot's text tokens carry a clock above its own (1 is the control).
    // Then three people type in that text at once.
    let blocked = 0, sets = 0
    for (let seed = 1; seed <= 40; seed++) {
      const label = `seeded run, snapshot tokens at ${tok}, ${seed}`
      const rnd = mulberry32(seed * 48611)
      const P = new Replica('peer'), reps = ['A', 'B', 'C'].map((a) => new Replica(a))
      P.mutate((d) => { d.title = 'from the snapshot' })
      const doc = copy(P.doc), st = copy(P.state.toJSON()) as any
      doc.slides[0].elements[0].html = 'uvwxyz'
      st.txt[el] = { sd: [1, 'h1'], toks: [...'uvwxyz'].map((t, i) => ({ id: `${i % 2 ? tok : 1}.zz${i}.0`, t })) }
      for (const r of reps) { r.state.mergeSnapshot(r.doc, copy(doc), copy(st)); r.shadow = JSON.stringify(r.doc) }
      const q: Op[][][][] = reps.map(() => reps.map(() => []))
      for (let n = 0; n < 60; n++) {
        const i = Math.floor(rnd() * 3), from = Math.floor(rnd() * 3)
        if (rnd() < 0.45) {
          const at = rnd(), cut = rnd() < 0.2 ? 1 : 0
          const ops = reps[i].mutate((d) => {
            const e = d.slides[0].elements[0], p = Math.floor(at * (e.html.length + 1))
            e.html = e.html.slice(0, p) + 'ABC'[i] + e.html.slice(p + cut)
          })
          if (ops.some((o) => o.op === 'set')) sets++
          reps.forEach((_, to) => { if (to !== i) q[i][to].push(ops) })
        } else if (q[from][i].length) reps[i].receive(copy(q[from][i].shift()!))
      }
      for (let moved = true; moved;) {
        moved = false
        reps.forEach((r, to) => reps.forEach((_, from) => { if (q[from][to].length) { moved = true; r.receive(copy(q[from][to].shift()!)) } }))
      }
      ok(reps.every((r) => !r.unsent().length && !r.reused().length), `${label}: every number has one op (${reps.map((r) => `${r.actor}:${r.unsent()}/${r.reused()}`)})`)
      const held = reps.some((r) => r.state.gappedActors.length || reps.some((x) => (r.state.vv[x.actor] ?? 0) !== (x.state.vv[x.actor] ?? 0)))
      if (held) blocked++
      ok(!held && reps.every((r) => r.fingerprint() === reps[0].fingerprint()), `${label}: nobody is held back, and the copies agree`)
    }
    // the case must be reached: text edits that went out as a whole-value set
    ok(blocked === 0 && (tok === 1 ? sets === 0 : sets > 0), `seeded runs, snapshot tokens at ${tok}: ${sets} text edits sent as a set, ${blocked} runs held back`)
  }
  {
    // Diffs that throw at random points give numbers back. What each number
    // carries must still be one op, the same on every copy that has it.
    let throws = 0, gaveBack = 0
    for (let seed = 1; seed <= 40; seed++) {
      const label = `seeded run, diffs that throw, ${seed}`
      const rnd = mulberry32(seed * 15485863)
      const reps = ['A', 'B', 'C'].map((a) => new Replica(a))
      const q: Op[][][] = reps.map(() => [])
      for (let step = 0; step < 80; step++) {
        const i = Math.floor(rnd() * 3), r = reps[i], dice = rnd()
        if (dice < 0.15) {
          const number = r.state.vv[r.actor] ?? 0, clock = r.state.lamport
          let threw = false
          // one change per op the diff makes first; a null element then makes it throw
          try { r.mutate((d) => { d.title = `t${step}`; d.extra = step; if (rnd() < 0.5) d.theme = { step }; d.slides.forEach((s: any) => s.elements.push(null)) }) } catch { threw = true }
          r.doc.slides.forEach((s: any) => { s.elements = s.elements.filter(Boolean) })
          r.shadow = JSON.stringify(r.doc) // as the session does, then it sends a snapshot
          if (threw) { throws++; if (r.state.lamport > clock) gaveBack++ }
          ok(threw && (r.state.vv[r.actor] ?? 0) === number, `${label}, step ${step}: the numbers are given back`)
          if (rnd() < 0.6) for (const x of reps) if (x !== r) { x.state.mergeSnapshot(x.doc, copy(r.doc), copy(r.state.toJSON())); x.shadow = JSON.stringify(x.doc) }
        } else if (dice < 0.6) {
          const ops = r.mutate(randomMutation(r, rnd))
          if (ops.length) reps.forEach((_, to) => { if (to !== i) q[to].push(copy(ops)) })
        } else if (q[i].length) r.receive(q[i].shift()!)
      }
      reps.forEach((r, i) => { while (q[i].length) r.receive(q[i].shift()!) })
      ok(reps.every((r) => !r.unsent().length && !r.reused().length), `${label}: every number has one op (${reps.map((r) => `${r.actor}:${r.unsent()}/${r.reused()}`)})`)
      const seen = new Map<string, string>()
      ok(reps.every((r) => r.log.every((o) => { const k = `${o.a}:${o.s}`, t = JSON.stringify(o); if (!seen.has(k)) seen.set(k, t); return seen.get(k) === t })), `${label}: and it is the same op on every copy`)
      ok(reps.every((r) => !r.state.gappedActors.length), `${label}: nobody is held back`)
    }
    ok(throws > 100 && gaveBack > 100, `seeded runs, diffs that throw: ${throws} threw, ${gaveBack} after taking numbers`)
  }
  for (const [name, near] of [['ordinary clocks', false], ['clocks near 2^53', true]] as const) {
    // three people type and edit at random while someone else's text and property
    // ops arrive. Whether the text ends alike near 2^53 is the clock rules'
    // business; that nobody's later edits are held back is this check's.
    let used = 0, sets = 0
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = mulberry32(seed * 104729)
      const reps = ['A', 'B', 'C'].map((a) => new Replica(a))
      const watch = new Replica('watch') // picks real anchors for the other ops
      const queue: Op[][][] = reps.map(() => [])
      let n = 0
      const all = (ops: Op[], but = -1) => { watch.receive(copy(ops)); reps.forEach((_, i) => { if (i !== but) queue[i].push(copy(ops)) }) }
      for (let step = 0; step < 90; step++) {
        const i = Math.floor(rnd() * 3), dice = rnd()
        if (dice < 0.45) {
          const typing = rnd() < 0.7, at = Math.floor(rnd() * 3), which = rnd()
          const ops = reps[i].mutate(typing ? (d) => {
            const texts = d.slides.flatMap((q: any) => q.elements).filter((e: any) => typeof e.html === 'string')
            const e = texts[Math.floor(which * texts.length)]
            if (e && !/[<&]/.test(e.html.slice(0, at))) e.html = e.html.slice(0, at) + 'abcdef'[step % 6] + e.html.slice(at)
          } : randomMutation(reps[i], rnd))
          used += ops.length
          if (typing && ops.some((o) => o.op === 'set' && o.k === 'html')) sets++
          if (ops.length) all(ops, i)
        } else if (dice < 0.6) {
          const texts = Object.entries(watch.state.txt)
          const l = near ? 2 ** 53 - (seed % 2 ? 0 : Math.floor(rnd() * 40)) : watch.state.lamport + 1
          if (texts.length) {
            const [id, gen] = texts[Math.floor(rnd() * texts.length)]
            const anchor = rnd() < 0.5 || !gen.toks.length ? '^' : gen.toks[Math.floor(rnd() * gen.toks.length)].id
            all([{ a: 'zz-peer', s: ++n, l, op: 'txt', el: id, sd: copy(gen.sd), ins: [{ at: anchor, toks: ['*'] }] }])
          } else all([{ a: 'zz-peer', s: ++n, l, op: 'set', sl: 's2', k: 'notes', v: n }])
        } else if (queue[i].length) reps[i].receive(queue[i].shift()!)
      }
      reps.forEach((r, i) => { while (queue[i].length) r.receive(queue[i].shift()!) })
      ok(reps.every((r) => !r.unsent().length && !r.reused().length), `seeded run, ${name}, ${seed}: every number has its op (${reps.map((r) => `${r.actor}:${r.unsent()}`)})`)
      ok(reps.every((r) => reps.every((q) => (q.state.vv[r.actor] ?? 0) === (r.state.vv[r.actor] ?? 0)) && !r.state.gappedActors.length), `seeded run, ${name}, ${seed}: nobody's edits are held back`)
      if (!near) ok(reps.every((r) => r.fingerprint() === reps[0].fingerprint()), `seeded run, ${name}, ${seed}: the copies agree`)
    }
    // the run must reach what it is for: whole-value sets in place of text edits
    ok(used > 1000 && (near ? sets > 0 : sets === 0), `seeded runs, ${name}: ${used} ops, ${sets} text edits sent as a set`)
  }
  const stamps: [string, (d: Doc, st: any) => void][] = [
    ...['"x"', '1e999', '9007199254740992'].map((l): [string, (d: Doc, st: any) => void] => [`clock ${l}`, (_d, st) => { st.lamport = wire(l) }]),
    ['clock missing', (_d, st) => { delete st.lamport }],
    ['birth ahead of the clock', (_d, st) => { st.births.s1 = [60, 'peer'] }],
    ['tomb ahead of the clock', (d, st) => { d.slides.splice(1, 1); st.tombs.s2 = [60, 'peer'] }],
    ['register ahead of the clock', (_d, st) => { st.regs['s1 notes'] = [60, 'peer'] }],
    ['position ahead of the clock', (d, st) => { d.slides[0].elements.push(box('w')); st.pos[K('s1', 'w')] = { p: 's1', o: 'V', r: [60, 'peer'] } }],
    ['birth stamp "x"', (_d, st) => { st.births.s1 = ['x', 'peer'] }],
    ['birth stamp empty', (_d, st) => { st.births.s1 = [] }],
    ['register stamp "x"', (_d, st) => { st.regs['s1 notes'] = ['x', 'peer'] }],
    ['position stamp "x"', (d, st) => { d.slides[0].elements.push(box('w')); st.pos[K('s1', 'w')] = { p: 's1', o: 'V', r: ['x', 'peer'] } }],
    ['register actor not a string', (_d, st) => { st.regs['@doc title'] = [2, { toString: 1 }] }],
  ]
  for (const [name, spoil] of stamps) {
    const label = `snapshot, ${name}`
    const A = new Replica('A'), B = new Replica('B'), P = new Replica('peer')
    P.mutate((d) => { d.slides[2].background = 'good' })
    for (const r of [A, B]) {
      const d = copy(P.doc), st = copy(P.state.toJSON()) as any
      spoil(d, st)
      attempt(label, () => r.state.mergeSnapshot(r.doc, d, st))
      r.shadow = JSON.stringify(r.doc)
      ok(r.doc.slides.find((q: any) => q.id === 's3')?.background === 'good', `${label}: the good edit landed`)
    }
    if (name === 'clock 1e999') ok(A.state.lamport < 100 && B.state.lamport < 100, `${label}: the clock did not move`)
    if (name === 'position stamp "x"') ok(!A.state.pos[K('s1', 'w')] && !B.state.pos[K('s1', 'w')], `${label}: refused`)
    if (name === 'register actor not a string') for (const r of [A, B]) {
      // an equal clock value: the stamps are told apart by their actors
      attempt(label, () => r.receive([wire('{"a":"zz","s":1,"l":2,"op":"set","k":"title","v":"tie"}')]))
      ok(r.doc.title === 'tie', `${label}: an edit with an equal clock value lands`)
    }
    if (name === 'tomb ahead of the clock') {
      // putting the deleted slide back must win over the delete
      const back = baseDoc().slides[1]
      B.receive(copy(A.mutate((d) => { d.slides.push(back) })))
      ok(B.doc.slides.some((q: any) => q.id === 's2'), `${label}: the slide can be put back`)
    }
    everyone(label, A, B)
  }
  {
    // A text generation ahead of the snapshot's clock: looked at only through
    // the clock it must move. The document and its text stay as they were.
    const A = new Replica('A'), P = new Replica('peer')
    const st = copy(P.state.toJSON()) as any
    st.txt[el] = { sd: [60, 'h'], toks: [] }
    const d = copy(P.doc)
    d.slides[0].elements[0].html = ''
    A.state.mergeSnapshot(A.doc, d, st)
    ok(A.state.lamport === 60, 'snapshot, text generation ahead of the clock: the clock catches up')
  }
}

// ---------------------------------------------------------------------------
// a text seed out-ranks the register it was derived from
// ---------------------------------------------------------------------------
// A seed is [max(register, birth) lamport, contentHash]: minted from the very
// html register it then duels, at the same lamport. Comparing the two with
// cmpReg fell through to 'h…' versus the setter's actor id, so on the setter
// (and on any replica that took the set before the edit) every later text op
// from other peers was dropped whenever that id sorted above 'h' — while the
// editor kept its edit. Every other row in this rig names actors 'A', 'a0'…,
// which sort below 'h': that is why nothing here saw it. These rows name
// setters on both sides of 'h'.
{
  console.log('text seed vs the register it was derived from (setters above and below "h")…')
  const SETTERS = ['zzzzzzzz', 'k3j9a8b1', 'aaaaaaaa', '4f8a2c1e']
  const OTHERS = ['bbbbbbbb', 'mmmmmmmm']
  const html = (r: Replica) => r.doc.slides[0].elements[0].html
  const e0 = (d: Doc) => d.slides[0].elements[0]
  const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
  const snap = (from: Replica, into: Replica) => {
    into.state.mergeSnapshot(into.doc, copy(from.doc), copy(from.state.toJSON()))
    into.shadow = JSON.stringify(into.doc)
  }
  const all = (label: string, want: string, ...rs: Replica[]) => {
    const got = rs.map(html)
    ok(got.every((h) => h === want), `${label}: every copy reads "${want}" (${got.map((h) => `"${h}"`).join(' ')})`)
    ok(rs.every((r) => r.stateFingerprint() === rs[0].stateFingerprint()), `${label}: sync state converged`)
  }
  for (const a of SETTERS) for (const o of OTHERS) {
    const tag = `setter ${a}, editors ${o}…`
    {
      // applyTxt: the setter (and a bystander that took the set first) gets the edit
      const A = new Replica(a), B = new Replica(o), C = new Replica(o + '2')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      ok(set.length === 1 && (set[0] as any).op === 'set', `${tag}: the setup really is a whole-value set`)
      B.receive(set)
      C.receive(set)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      ok(typed.length === 1 && (typed[0] as any).op === 'txt', `${tag}: the edit really is a text op`)
      A.receive(typed)
      C.receive(typed)
      all(`text after set, ${tag}`, 'xy', A, B, C)
    }
    {
      // applySet: a replica that takes the edit BEFORE the set it was seeded from
      const A = new Replica(a), B = new Replica(o), C = new Replica(o + '2')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      B.receive(set)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      C.receive(typed)
      C.receive(set)
      A.receive(typed)
      all(`set after its own seed's edit, ${tag}`, 'xy', A, B, C)
    }
    {
      // mergeSnapshot, both directions of the duel: the setter takes the editor's
      // snapshot (remote generation vs local register), and a copy holding only
      // the generation takes the setter's snapshot (remote register vs local
      // generation, then the local-generation sweep)
      const A = new Replica(a), B = new Replica(o), C = new Replica(o + '2')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      B.receive(set)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      C.receive(typed)
      snap(B, A)
      ok(html(A) === 'xy', `snapshot into the setter keeps the edit, ${tag} ("${html(A)}")`)
      snap(A, C)
      ok(html(C) === 'xy', `setter's snapshot into a copy holding the edit keeps it, ${tag} ("${html(C)}")`)
      all(`snapshot merge, ${tag}`, 'xy', A, B, C)
    }
    {
      // positive control: a set at a HIGHER lamport still discards text ops
      // against the seed it replaced, in either delivery order
      const A = new Replica(a), B = new Replica(o), C = new Replica(o + '2')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      B.receive(set)
      C.receive(set)
      const t1 = B.mutate((d) => (e0(d).html += 'y'))
      A.receive(t1)
      C.receive(t1)
      const later = A.mutate((d) => (e0(d).html = 'Z'), false) // A has seen t1: strictly after the seed
      const stale = B.mutate((d) => (e0(d).html += 'w')) // concurrent, against the old seed
      ok((later[0] as any).l > (t1[0] as any).sd[0], `${tag}: the later set really is above the seed`)
      C.receive(stale)
      C.receive(later)
      B.receive(later)
      A.receive(stale)
      all(`a later set discards stale-seed text, ${tag}`, 'Z', A, B, C)
      // and a stale op that arrives after a snapshot of the later set
      const D = new Replica(o + '3')
      D.receive(set)
      snap(A, D)
      D.receive(stale)
      ok(html(D) === 'Z', `a later set discards stale-seed text after a snapshot, ${tag} ("${html(D)}")`)
    }
    {
      // concurrent first editors of the same base derive the SAME seed and merge
      const A = new Replica(a), B = new Replica(o), C = new Replica(o + '2')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      B.receive(set)
      C.receive(set)
      const tb = B.mutate((d) => (e0(d).html = 'b' + e0(d).html))
      const tc = C.mutate((d) => (e0(d).html += 'c'))
      ok(stable((tb[0] as any).sd) === stable((tc[0] as any).sd), `${tag}: concurrent first editors derive one seed`)
      A.receive(tc)
      A.receive(tb)
      B.receive(tc)
      C.receive(tb)
      all(`concurrent first editors after a set, ${tag}`, 'bxc', A, B, C)
    }
    {
      // a set concurrent with the edit, at the SAME lamport as the seed (it did
      // not see the register the seed came from): one outcome everywhere
      const A = new Replica(a), B = new Replica(o), C = new Replica(o + '2')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      B.receive(set)
      const rival = C.mutate((d) => (e0(d).html = 'q'), false)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      ok((rival[0] as any).l === (typed[0] as any).sd[0], `${tag}: the rival set really ties the seed's lamport`)
      A.receive(typed)
      A.receive(rival)
      C.receive(typed)
      C.receive(set)
      B.receive(rival)
      all(`equal-lamport rival set, ${tag}`, 'xy', A, B, C)
    }
  }
}
{
  // A text op that reaches an element LACKING the text key: the set that
  // created the key has not arrived, or it lost to the generation (a seed
  // out-ranks the register it was derived from). The generation is the text
  // either way, so it is written; it used to be merged and never written, and
  // the late set then lost to it, so that copy never showed the text at all.
  console.log('text generation reaching an element that lacks the text key…')
  const SETTERS = ['zzzzzzzz', 'k3j9a8b1', 'aaaaaaaa', '4f8a2c1e']
  const e0 = (d: Doc) => d.slides[0].elements[0]
  const html = (r: Replica) => ('html' in e0(r.doc) ? e0(r.doc).html : '(no key)')
  const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
  const keyless = (actor: string) => {
    const r = new Replica(actor)
    delete e0(r.doc).html
    r.state = new (r.state.constructor as any)(actor)
    r.state.adopt(r.doc)
    r.shadow = JSON.stringify(r.doc)
    return r
  }
  const snap = (from: Replica, into: Replica) => {
    into.state.mergeSnapshot(into.doc, copy(from.doc), copy(from.state.toJSON()))
    into.shadow = JSON.stringify(into.doc)
  }
  const all = (label: string, want: string, ...rs: Replica[]) => {
    const got = rs.map(html)
    ok(got.every((h) => h === want), `${label}: every copy reads "${want}" (${got.map((h) => `"${h}"`).join(' ')})`)
    ok(rs.every((r) => r.stateFingerprint() === rs[0].stateFingerprint()), `${label}: sync state converged`)
  }
  for (const a of SETTERS) {
    const tag = `setter ${a}`
    {
      // the edit before the set that created the key, then the set
      const A = keyless(a), B = keyless('bbbbbbbb'), C = keyless('cccccccc')
      const set = A.mutate((d) => (e0(d).html = 'x'))
      ok(set.length === 1 && (set[0] as any).op === 'set', `${tag}: absent → string really is a set`)
      B.receive(set)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      C.receive(typed)
      ok(html(C) === 'xy', `text before its key: the copy without the key shows the text at once, ${tag} ("${html(C)}")`)
      C.receive(set)
      A.receive(typed)
      all(`text before its key, then the set, ${tag}`, 'xy', A, B, C)
    }
    {
      // the set first, then the edit: unchanged behaviour (control)
      const A = keyless(a), B = keyless('bbbbbbbb'), C = keyless('cccccccc')
      const set = A.mutate((d) => (e0(d).html = 'x'))
      B.receive(set)
      C.receive(set)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      C.receive(typed)
      A.receive(typed)
      all(`the set, then text, ${tag}`, 'xy', A, B, C)
    }
    {
      // snapshot merge into and out of a copy that holds the edit but not the key
      const A = keyless(a), B = keyless('bbbbbbbb'), C = keyless('cccccccc'), D = keyless('dddddddd')
      const set = A.mutate((d) => (e0(d).html = 'x'))
      B.receive(set)
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      C.receive(typed)
      snap(C, D)
      ok(html(D) === 'xy', `snapshot from a keyless copy holding the edit writes the text, ${tag} ("${html(D)}")`)
      snap(A, C)
      snap(C, A)
      snap(B, D)
      all(`snapshot merges with a keyless copy, ${tag}`, 'xy', A, B, C, D)
    }
    {
      // a peer removed the key at the seed's own lamport, concurrently with the
      // edit: the generation out-ranks that removal everywhere
      const A = new Replica(a), B = new Replica('bbbbbbbb'), C = new Replica('mmmmmmmm')
      const set = A.mutate((d) => (e0(d).html = 'x'), false)
      B.receive(set)
      const del = C.mutate((d) => { delete e0(d).html })
      const typed = B.mutate((d) => (e0(d).html += 'y'))
      ok((del[0] as any).l === (typed[0] as any).sd[0], `${tag}: the removal really ties the seed's lamport`)
      A.receive(del)
      A.receive(typed)
      C.receive(typed)
      C.receive(set)
      B.receive(del)
      all(`a removal at the seed's lamport loses to the edit, ${tag}`, 'xy', A, B, C)
    }
    {
      // positive control: a LATER removal still wins, and a stale edit after it
      // does not bring the key back
      const A = new Replica(a), B = new Replica('bbbbbbbb'), C = new Replica('mmmmmmmm')
      const t1 = B.mutate((d) => (e0(d).html += 'y'))
      A.receive(t1)
      C.receive(t1)
      const del = A.mutate((d) => { delete e0(d).html })
      const stale = B.mutate((d) => (e0(d).html += 'w'))
      C.receive(stale)
      C.receive(del)
      B.receive(del)
      A.receive(stale)
      all(`a later removal wins over stale text, ${tag}`, '(no key)', A, B, C)
    }
  }
}
{
  // The random runs above never send a whole-value text set and name every
  // actor below 'h'. These do both: some flushes diff text as a set, actor ids
  // sort on both sides of 'h'. And some edits change an element's type between
  // text and shape, which removes or creates the text key, so text ops meet
  // elements that lack it.
  console.log('random convergence with whole-value text sets, key-absent elements and actors above "h"…')
  const typeFlip = (rnd: () => number) => (d: Doc) => {
    const els = d.slides.flatMap((x: any) => x.elements)
    if (!els.length) return
    const el = els[Math.floor(rnd() * els.length)]
    if ('html' in el) {
      el.type = 'shape'
      delete el.html
    } else {
      el.type = 'text'
      el.html = `t${Math.floor(rnd() * 100)}`
    }
  }
  const SEEDS = parseInt(process.env.TIE_SEEDS ?? '60', 10)
  const NAMES = [['z0', 'z1', 'z2'], ['k0', 'a1', 'z2'], ['4f', 'q9', 'm3']]
  let bad = 0
  for (let seed = 1; seed <= SEEDS && !bad; seed++) for (const names of NAMES) {
    const rnd = mulberry32(seed * 104729)
    const reps = names.map((n) => new Replica(n))
    const N = reps.length
    const queues = new Map<string, Op[][]>()
    for (let f = 0; f < N; f++) for (let t = 0; t < N; t++) if (f !== t) queues.set(`${f}>${t}`, [])
    for (let s = 0; s < 120; s++) {
      if (rnd() < 0.45) {
        const i = Math.floor(rnd() * N)
        const ops = reps[i].mutate(rnd() < 0.12 ? typeFlip(rnd) : randomMutation(reps[i], rnd), rnd() >= 0.2)
        if (ops.length) for (let t = 0; t < N; t++) if (t !== i) queues.get(`${i}>${t}`)!.push(ops)
      } else {
        const edges = [...queues.entries()].filter(([, q]) => q.length)
        if (!edges.length) continue
        const [key, q] = edges[Math.floor(rnd() * edges.length)]
        reps[parseInt(key.split('>')[1], 10)].receive(q.shift()!)
      }
    }
    for (let moved = true; moved; ) {
      moved = false
      for (const [key, q] of queues) if (q.length) { moved = true; reps[parseInt(key.split('>')[1], 10)].receive(q.shift()!) }
    }
    for (let i = 1; i < N; i++) {
      const same = reps[i].fingerprint() === reps[0].fingerprint() && reps[i].stateFingerprint() === reps[0].stateFingerprint()
      ok(same, `seed ${seed}, actors ${names.join('/')}: replica ${names[i]} diverged`)
      if (!same) bad++
    }
  }
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
