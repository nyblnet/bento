// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Undo that reverts only this person's own step.
//
// An undo step used to be the whole document as it was before the step, and
// undo put that whole document back. In a deck others edit live, that also
// took back whatever THEY had done since: their new elements, their property
// changes, their text. A step is now the set of values it changed, before and
// after, each at the place it lives:
//
//   D␟key            a document-level value (theme, title, …)
//   M␟map␟key        one entry of a per-key map (assets, blobs)
//   O                the slide order
//   S␟slide          a slide exists;   s␟slide␟key   one of its properties
//   o␟slide          the element order on that slide
//   E␟slide␟el       an element exists; P␟slide␟el␟key one of its properties
//
// Undo is three-way per place: a value still as the step left it goes back to
// what it was before; a value someone has changed since is left as it is. An
// element (or slide) the step ADDED is removed only if nobody has changed it
// since; otherwise it stays, and the caller says so. Orders are merged: what
// the step moved goes back unless someone reordered since, and anything
// restored goes back beside the neighbour it had. The document's identity
// (docId, collab, readonly, template) and `modified` are never in a step.
//
// DOM-free; scripts/test-slides-undo.ts drives it through the Store.

import type { BentoDoc } from './model'
import { FROM_LIVE } from './restoregate'

const SEP = '\u001f'
const SKIP_DOC = new Set<string>(['slides', 'modified', ...FROM_LIVE])
const MAPS = new Set(['assets', 'blobs'])

/** place -> the value there, encoded (enc); absent = not in the map. */
export type Index = Map<string, string>

// A string is kept as itself, so a picture's data URI is never copied or
// re-read on each change (equal references compare at once); anything else,
// and any string that itself starts with NUL, is NUL + its JSON. So every
// value has exactly one encoding and decodes back to itself.
const enc = (v: unknown): string => (typeof v === 'string' && !v.startsWith('\u0000') ? v : '\u0000' + JSON.stringify(v))
const dec = (v: string): unknown => (v.startsWith('\u0000') ? JSON.parse(v.slice(1)) : v)

/** One step: the values it changed, before and after (undefined = absent). */
export interface Delta {
  before: Map<string, string | undefined>
  after: Map<string, string | undefined>
}

const J = JSON.stringify
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
type Rec = Record<string, unknown>

export function indexDoc(doc: BentoDoc): Index {
  const m: Index = new Map()
  const d = doc as unknown as Rec
  for (const [k, v] of Object.entries(d)) {
    if (SKIP_DOC.has(k) || v === undefined) continue
    if (MAPS.has(k) && isObj(v)) { for (const [mk, mv] of Object.entries(v)) m.set(`M${SEP}${k}${SEP}${mk}`, enc(mv)); continue }
    m.set(`D${SEP}${k}`, enc(v))
  }
  const slides = Array.isArray(doc.slides) ? doc.slides : []
  m.set('O', enc(slides.map((s) => s.id)))
  for (const s of slides) {
    m.set(`S${SEP}${s.id}`, '1')
    for (const [k, v] of Object.entries(s as unknown as Rec)) {
      if (k === 'id' || k === 'elements' || v === undefined) continue
      m.set(`s${SEP}${s.id}${SEP}${k}`, enc(v))
    }
    const els = Array.isArray(s.elements) ? s.elements : []
    m.set(`o${SEP}${s.id}`, enc(els.map((e) => e.id)))
    for (const e of els) {
      m.set(`E${SEP}${s.id}${SEP}${e.id}`, '1')
      for (const [k, v] of Object.entries(e as unknown as Rec)) {
        if (k === 'id' || v === undefined) continue
        m.set(`P${SEP}${s.id}${SEP}${e.id}${SEP}${k}`, enc(v))
      }
    }
  }
  return m
}

export const emptyDelta = (): Delta => ({ before: new Map(), after: new Map() })
export const isEmpty = (d: Delta) => d.after.size === 0

/** Add the change prev -> next to `d` (the step goes on: first `before` wins, last `after` wins). */
export function fold(d: Delta, prev: Index, next: Index): void {
  const visit = (k: string) => {
    const a = prev.get(k), b = next.get(k)
    if (a === b) return
    if (!d.before.has(k)) d.before.set(k, a)
    d.after.set(k, b)
    if (d.before.get(k) === b) { d.before.delete(k); d.after.delete(k) }
  }
  for (const k of prev.keys()) visit(k)
  for (const k of next.keys()) if (!prev.has(k)) visit(k)
}

const parts = (k: string) => k.split(SEP)
/** The unit (slide or element) a place belongs to, for the "added since" rule. */
const unitOf = (k: string): string | null => {
  const p = parts(k)
  if (p[0] === 'S' || p[0] === 's' || p[0] === 'o') return `S${SEP}${p[1]}`
  if (p[0] === 'E' || p[0] === 'P') return `E${SEP}${p[1]}${SEP}${p[2]}`
  return null
}
const under = (k: string, unit: string): boolean => {
  const u = parts(unit)
  const p = parts(k)
  if (u[0] === 'S') return p[1] === u[1] && p[0] !== 'O' && p[0] !== 'D' && p[0] !== 'M'
  return (p[0] === 'E' || p[0] === 'P') && p[1] === u[1] && p[2] === u[2]
}

export interface Applied {
  doc: BentoDoc
  /** the step that puts back what this one changed (for redo, or undo of the redo) */
  inverse: Delta
  /** elements (or slides) the step added that stay, because someone changed them since */
  kept: number
  /** values left as they are, because someone changed them since */
  skipped: number
}

/**
 * Take `d` back on `live`: each place still as the step left it goes back to
 * its `before` value. Returns a new document; `live` is not touched.
 * `finish` runs on the result before the inverse is taken (the store's carry).
 */
export function applyBack(live: BentoDoc, d: Delta, finish?: (doc: BentoDoc) => void): Applied {
  const L = indexDoc(live)
  const doc = JSON.parse(JSON.stringify(live)) as BentoDoc
  let kept = 0
  let skipped = 0

  // units the step ADDED: removed only if nothing in them changed since
  const keptUnits = new Set<string>()
  for (const [k, after] of d.after) {
    const p = parts(k)
    if ((p[0] !== 'S' && p[0] !== 'E') || d.before.get(k) !== undefined || after === undefined) continue
    if (!L.has(k)) continue // gone already
    const changed = [...d.after].some(([x, v]) => under(x, k) && parts(x)[0] !== 'o' && L.get(x) !== v) ||
      [...L.keys()].some((x) => under(x, k) && parts(x)[0] !== 'o' && !d.after.has(x))
    if (changed) { keptUnits.add(k); kept++ }
  }
  const inKept = (k: string) => { const u = unitOf(k); if (!u) return false; for (const ku of keptUnits) if (u === ku || (parts(ku)[0] === 'S' && under(k, ku))) return true; return false }

  // the target value of every other place the step changed
  const target = new Map<string, string | undefined>()
  for (const [k, after] of d.after) {
    const p0 = parts(k)[0]
    if (p0 === 'O' || p0 === 'o' || inKept(k)) continue
    const before = d.before.get(k)
    if (p0 === 'M' && before === undefined) continue // never drop a picture's bytes
    if (L.get(k) !== after) { skipped++; continue } // someone changed it since: theirs stays
    target.set(k, before)
  }

  const slideOf = (id: string) => doc.slides.find((s) => s.id === id)
  // 1. slides that come or go
  for (const [k, v] of target) {
    const p = parts(k)
    if (p[0] !== 'S') continue
    if (v === undefined) doc.slides = doc.slides.filter((s) => s.id !== p[1])
    else if (!slideOf(p[1])) doc.slides.push({ id: p[1], elements: [] } as unknown as BentoDoc['slides'][number])
  }
  // 2. elements that come or go
  for (const [k, v] of target) {
    const p = parts(k)
    if (p[0] !== 'E') continue
    const s = slideOf(p[1])
    if (!s) { if (v !== undefined) skipped++; continue }
    if (v === undefined) s.elements = s.elements.filter((e) => e.id !== p[2])
    else if (!s.elements.some((e) => e.id === p[2])) s.elements.push({ id: p[2] } as unknown as BentoDoc['slides'][number]['elements'][number])
  }
  // 3. values
  for (const [k, v] of target) {
    const p = parts(k)
    if (p[0] === 'D') { const r = doc as unknown as Rec; if (v === undefined) delete r[p[1]]; else r[p[1]] = dec(v); continue }
    if (p[0] === 'M') { const r = doc as unknown as Rec; const m = (isObj(r[p[1]]) ? r[p[1]] : (r[p[1]] = {})) as Rec; if (v === undefined) delete m[p[2]]; else m[p[2]] = dec(v); continue }
    if (p[0] === 's') { const s = slideOf(p[1]) as unknown as Rec | undefined; if (!s) continue; if (v === undefined) delete s[p[2]]; else s[p[2]] = dec(v); continue }
    if (p[0] === 'P') {
      const e = slideOf(p[1])?.elements.find((x) => x.id === p[2]) as unknown as Rec | undefined
      if (!e) continue
      if (v === undefined) delete e[p[3]]; else e[p[3]] = dec(v)
    }
  }
  // 4. orders: what the step moved goes back unless someone reordered since;
  // anything restored goes back beside the neighbour it had
  const order = <T extends { id: string }>(items: T[], k: string): T[] => {
    const beforeIds = d.before.get(k) ? (dec(d.before.get(k)!) as string[]) : null
    if (!beforeIds) return items
    const byId = new Map(items.map((x) => [x.id, x]))
    const liveIds = L.get(k) ? (dec(L.get(k)!) as string[]) : []
    const afterIds = d.after.get(k) ? (dec(d.after.get(k)!) as string[]) : []
    // nobody reordered since if what the step left and what is here now
    // agree on the ids they share (others may have added or removed some)
    const inLive = new Set(liveIds), inAfter = new Set(afterIds)
    const untouched = J(afterIds.filter((id) => inLive.has(id))) === J(liveIds.filter((id) => inAfter.has(id)))
    let ids: string[]
    if (untouched) {
      ids = beforeIds.filter((id) => byId.has(id))
      // others' additions: last stays last, otherwise after the one before it
      liveIds.forEach((id, at) => {
        if (ids.includes(id) || !byId.has(id)) return
        if (at === liveIds.length - 1) { ids.push(id); return }
        const prevId = liveIds.slice(0, at).reverse().find((y) => ids.includes(y))
        ids.splice(prevId ? ids.indexOf(prevId) + 1 : 0, 0, id)
      })
      for (const x of items) if (!ids.includes(x.id)) ids.push(x.id)
    } else {
      ids = items.filter((x) => inLive.has(x.id)).map((x) => x.id)
      for (const id of beforeIds) {
        if (!byId.has(id) || ids.includes(id)) continue
        const bi = beforeIds.indexOf(id)
        const prevId = beforeIds.slice(0, bi).reverse().find((y) => ids.includes(y))
        ids.splice(prevId ? ids.indexOf(prevId) + 1 : 0, 0, id)
      }
      for (const x of items) if (!ids.includes(x.id)) ids.push(x.id)
    }
    return ids.map((id) => byId.get(id)!)
  }
  doc.slides = order(doc.slides, 'O')
  for (const s of doc.slides) s.elements = order(s.elements, `o${SEP}${s.id}`)

  finish?.(doc)
  const inverse = emptyDelta()
  fold(inverse, L, indexDoc(doc))
  return { doc, inverse, kept, skipped }
}
