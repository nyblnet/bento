// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT A REMOTE CHANGE CHANGED. No DOM (scripts/test-spaces-remote-text.ts).
//
// The sync engine writes a collaborator's edit straight into the document and
// says only "something moved". Two things here need to know what: the page on
// screen, to redraw those blocks and no others (remotepaint.ts), and a table
// two people are in (tablewatch.ts).
//
// So the pages an edit names, and the page in view, are captured before it is
// applied and compared after.

import type { Page, SpacesDoc } from './model.ts'
import { DOC_MAPS } from './docmaps.ts'
import { SPACES_FIELDS } from './docclass.ts'

type Rec = Record<string, unknown>

interface PageCap { head: Rec; json: Map<string, string>; order: string[] }

/** The document as it was, as far as an edit can reach it. */
export interface Capture {
  pages: Map<string, PageCap | null>
  order: string[]
  /** doc-level values by identity: the engine replaces a value, never edits one */
  doc: Map<string, unknown>
}

/** Everything about a page but its blocks, by value. */
const headOf = (p: Page): Rec => {
  const { blocks: _b, id: _i, ...rest } = p as unknown as Rec
  return JSON.parse(JSON.stringify(rest)) as Rec
}

const capPage = (p: Page): PageCap => {
  const json = new Map<string, string>()
  for (const b of p.blocks) json.set(b.id, JSON.stringify(b))
  return { head: headOf(p), json, order: p.blocks.map((b) => b.id) }
}

/** identity, file modes and history: never somebody's edit, never in a step */
const NOT_CONTENT = new Set<string>(Object.entries(SPACES_FIELDS).filter(([, c]) => c !== 'content').map(([k]) => k))

/** Doc-level keys by name; the entries of a per-key map as `map.entry`. */
function docValues(doc: SpacesDoc): Map<string, unknown> {
  const out = new Map<string, unknown>()
  const maps = new Set<string>([...DOC_MAPS, 'assets', 'blobs'])
  for (const [k, v] of Object.entries(doc as unknown as Rec)) {
    if (k === 'pages' || k === 'modified' || NOT_CONTENT.has(k)) continue
    if (maps.has(k) && v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [e, x] of Object.entries(v)) out.set(`${k}\u001f${e}`, x)
    } else out.set(k, v)
  }
  return out
}

/** `ids`: the pages the edit may touch; null for all of them (a whole snapshot arrives). */
export function capture(doc: SpacesDoc, ids: ReadonlySet<string> | null): Capture {
  const pages = new Map<string, PageCap | null>()
  if (ids) for (const id of ids) pages.set(id, null)
  for (const p of doc.pages) if (!ids || ids.has(p.id)) pages.set(p.id, capPage(p))
  return { pages, order: doc.pages.map((p) => p.id), doc: docValues(doc) }
}

export interface BlockChange { id: string; before?: string; after?: string; /** the block it now follows */ prev?: string }
export interface PageChange {
  id: string
  /** [key, before, after] of what is not a block */
  head: Array<[string, unknown, unknown]>
  blocks: BlockChange[]
  /** the order after, when blocks that were here before now stand differently */
  order?: string[]
}
export interface Arrival {
  /** the copy it came from */
  by?: string
  pages: PageChange[]
  /** pages that came, with the page each now follows, and pages that went */
  added: Array<{ id: string; json: string; prev?: string }>
  gone: string[]
  /** the page order after, when pages that were here before now stand differently */
  order?: string[]
  /** [key, before, after] at doc level, `map␟entry` for one entry of a map */
  doc: Array<[string, unknown, unknown]>
}

const sameOrder = (a: string[], b: string[]): boolean => {
  const inA = new Set(a), inB = new Set(b)
  const x = a.filter((i) => inB.has(i)), y = b.filter((i) => inA.has(i))
  return x.every((v, i) => v === y[i])
}

export function compare(cap: Capture, doc: SpacesDoc): Arrival {
  const out: Arrival = { pages: [], added: [], gone: [], doc: [] }
  const now = new Map(doc.pages.map((p) => [p.id, p]))
  const had = new Set(cap.order)
  const order = doc.pages.map((p) => p.id)
  for (const id of cap.order) if (!now.has(id)) out.gone.push(id)
  order.forEach((id, i) => { if (!had.has(id)) out.added.push({ id, json: JSON.stringify(now.get(id)), prev: order[i - 1] }) })
  if (!sameOrder(cap.order, order)) out.order = order

  for (const [id, was] of cap.pages) {
    const p = now.get(id)
    if (!was || !p) continue
    const ch: PageChange = { id, head: [], blocks: [] }
    const head = headOf(p)
    for (const k of new Set([...Object.keys(was.head), ...Object.keys(head)])) {
      if (JSON.stringify(was.head[k]) !== JSON.stringify(head[k])) ch.head.push([k, was.head[k], head[k]])
    }
    const seen = new Set<string>()
    p.blocks.forEach((b, i) => {
      seen.add(b.id)
      const before = was.json.get(b.id), after = JSON.stringify(b)
      if (before !== after) ch.blocks.push({ id: b.id, before, after, ...(before === undefined ? { prev: p.blocks[i - 1]?.id } : {}) })
    })
    for (const [bid, before] of was.json) if (!seen.has(bid)) ch.blocks.push({ id: bid, before })
    const ids = p.blocks.map((b) => b.id)
    if (!sameOrder(was.order, ids)) ch.order = ids
    if (ch.head.length || ch.blocks.length || ch.order) out.pages.push(ch)
  }
  const vals = docValues(doc)
  for (const k of new Set([...cap.doc.keys(), ...vals.keys()])) {
    const a = cap.doc.get(k), b = vals.get(k)
    // by value: the log outlives the objects it is about
    if (a !== b && !(typeof a === 'object' && same(a, b))) out.doc.push([k, typeof a === 'object' ? structuredClone(a) : a, typeof b === 'object' ? structuredClone(b) : b])
  }
  return out
}

export const nothing = (a: Arrival): boolean =>
  !a.pages.length && !a.added.length && !a.gone.length && !a.order && !a.doc.length

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
