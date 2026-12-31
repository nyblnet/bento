// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT A REMOTE CHANGE CHANGED. No DOM (scripts/test-spaces-remote-text.ts).
//
// The sync engine writes a collaborator's edit straight into the document and
// says only "something moved". Two things here need to know what: the page on
// screen, to redraw those blocks and no others (remotepaint.ts), and undo, so
// that taking back my step does not take back theirs (store.ts).
//
// So the pages an edit names, and the page in view, are captured before it is
// applied and compared after.

import { tableOf, writeTable, type Block, type Page, type SpacesDoc } from './model.ts'
import { DOC_MAPS } from './docmaps.ts'
import { SPACES_FIELDS } from './docclass.ts'
import { mergeGrid } from '../../kernel/src/gridwords.ts'
import { rebaseText, rebaseValue } from './remotetext.ts'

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

// ---- undo ------------------------------------------------------------------

/** `items` in the order `after` gives the ids it knows; the others stay behind what they followed. */
function reorder<T extends { id: string }>(items: T[], after: string[]): T[] {
  const at = new Map(after.map((id, i) => [id, i]))
  const known = items.filter((x) => at.has(x.id)).sort((x, y) => at.get(x.id)! - at.get(y.id)!)
  let i = 0
  return items.map((x) => (at.has(x.id) ? known[i++] : x))
}

const insertAfter = <T extends { id: string }>(items: T[], item: T, prev: string | undefined): void => {
  const at = prev === undefined ? -1 : items.findIndex((x) => x.id === prev)
  items.splice(prev === undefined ? 0 : at < 0 ? items.length : at + 1, 0, item)
}

const set = (o: Rec, k: string, v: unknown): void => { if (v === undefined) delete o[k]; else o[k] = v }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * How much of a step can still be taken back once their changes are in it.
 * 'all'; 'part', when they changed a plain value it also changed (theirs stays,
 * the rest goes back); 'none', when it is about what the page is made of — a
 * line or a page I made that they have written in, a line's kind or place, the
 * size of a table: half of that is not a page anybody made.
 */
export type Extent = 'all' | 'part' | 'none'
export const less = (a: Extent, b: Extent): Extent => (a === 'none' || b === 'none' ? 'none' : a === 'part' || b === 'part' ? 'part' : 'all')
const STRUCTURE = new Set(['type', 'parent', 'toggle', 'rows'])
/** Blocks whose `html` is their value written out, for a build that does not know them: one thing with it. */
const WRITTEN_OUT = new Set(['prop', 'link', 'embed'])

/** One value of theirs into a step's version. Two edits of a line's text are merged;
 *  of anything else there can be only one, and it is theirs. */
const take = (o: Rec, k: string, before: unknown, after: unknown, text: false | 'line' | 'value' = false): Extent => {
  const mine = o[k]
  if (text && typeof before === 'string' && typeof after === 'string' && typeof mine === 'string') { o[k] = (text === 'line' ? rebaseText : rebaseValue)(before, after, mine); return 'all' }
  const clash = !same(mine, before) && !same(mine, after)
  set(o, k, after === undefined ? after : structuredClone(after))
  return !clash ? 'all' : STRUCTURE.has(k) ? 'none' : 'part'
}

/** What is left of a step about a table when they changed `k`, one of the keys that go by column. */
const sized = (k: string, before: Rec, after: Rec, mine: Rec): Extent => {
  if (!['cols', 'colAlign', 'header'].includes(k) || same(before[k], after[k])) return 'all'
  const w = (x: Rec): number => tableOf(x as unknown as Block).w
  if (k !== 'header' && w(mine) !== w(before)) return 'none'
  return !same(mine[k], before[k]) && !same(mine[k], after[k]) ? 'part' : 'all'
}

/** Make a collaborator's change to one page in a step's copy of that page.
 *  Says how much of the step is left to take back. */
export function replayPage(page: Page, ch: PageChange): Extent {
  let left: Extent = 'all'
  for (const [k, before, after] of ch.head) {
    left = less(left, take(page as unknown as Rec, k, before, after, k === 'title' && 'value'))
  }
  for (const b of ch.blocks) {
    const at = page.blocks.findIndex((x) => x.id === b.id)
    if (b.after === undefined) { if (at >= 0) page.blocks.splice(at, 1); continue }
    const after = JSON.parse(b.after) as Rec
    if (at < 0) {
      // new — or one my step made that they have written in since: taking the
      // step back would take their words too
      if (b.before !== undefined) left = 'none'
      insertAfter(page.blocks, after as unknown as Block, b.prev)
      continue
    }
    if (b.before === undefined) { page.blocks[at] = after as unknown as Block; continue }
    const before = JSON.parse(b.before) as Rec
    const mine = page.blocks[at] as unknown as Rec
    // a table is one value, and two people in it are in two cells of it
    const table = mine.type === 'table' && !same(before.rows, after.rows)
    if (table) {
      const T = (x: Rec) => tableOf(x as unknown as Block)
      const rows = mergeGrid(T(before).rows, T(after).rows, T(mine).rows, rebaseValue, String(mine.id))
      if (!rows) left = 'none'
      const at = T(after)
      // widths and alignments go by position: with a column of my step's more or less, theirs fit no column
      for (const k of ['cols', 'colAlign', 'header']) left = less(left, sized(k, before, after, mine))
      for (const k of ['cols', 'colAlign', 'header']) if (same(before[k], after[k]) && at.w === T(mine).w) (at as unknown as Rec)[k] = (T(mine) as unknown as Rec)[k]
      writeTable(mine as unknown as Block, { ...at, rows: rows ?? at.rows })
    }
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k]))
    // a line my step turned into something else, and they have set that up since
    if (!same(mine.type, before.type) && keys.some((k) => k !== 'html' && k !== 'comments')) left = 'none'
    // the value and its text are both changed: theirs is the pair, never a mix
    const clash = (k: string): boolean => !same(mine[k], before[k]) && !same(mine[k], after[k])
    if (!table && keys.includes('html') && clash('html') && (WRITTEN_OUT.has(String(mine.type)) || keys.some((k) => k !== 'html' && k !== 'comments' && clash(k)))) {
      for (const k of keys) set(mine, k, after[k])
      left = less(left, keys.some((k) => STRUCTURE.has(k)) ? 'none' : 'part')
      continue
    }
    for (const k of keys) {
      if (table && (k === 'rows' || k === 'html' || k === 'cols' || k === 'colAlign' || k === 'header')) continue
      if (mine.type === 'table') left = less(left, sized(k, before, after, mine))
      left = less(left, take(mine, k, before[k], after[k], k === 'html' && 'line'))
    }
  }
  if (ch.order) page.blocks = reorder(page.blocks, ch.order)
  return left
}

/** Footnotes travel as one value, and are taken note by note: a reference that
 *  comes back needs the note it is to. */
const notes = (doc: Rec, before: unknown, after: unknown): Extent => {
  const [was, now, mine] = [before, after, doc.footnotes].map((v) => ({ ...(v as Rec | undefined) }))
  let left: Extent = 'all'
  for (const n of new Set([...Object.keys(was), ...Object.keys(now)])) if (!same(was[n], now[n])) left = less(left, take(mine, n, was[n], now[n], 'value'))
  set(doc, 'footnotes', Object.keys(mine).length ? mine : undefined)
  return left
}

/** …and in a step's copy of the whole document. */
export function replayDoc(doc: SpacesDoc, a: Arrival): Extent {
  let left: Extent = 'all'
  const gone = new Set(a.gone)
  if (gone.size) doc.pages = doc.pages.filter((p) => !gone.has(p.id))
  for (const x of a.added) if (!doc.pages.some((p) => p.id === x.id)) insertAfter(doc.pages, JSON.parse(x.json) as Page, x.prev)
  for (const ch of a.pages) {
    const p = doc.pages.find((x) => x.id === ch.id)
    // a page my step made, that they have written on since
    if (!p) { if (!gone.has(ch.id)) left = 'none'; continue }
    left = less(left, replayPage(p, ch))
  }
  if (a.order) doc.pages = reorder(doc.pages, a.order)
  for (const [key, before, after] of a.doc) {
    const [k, entry] = key.split('\u001f')
    if (k === 'assets' || k === 'blobs') continue // a step carries no pictures (store.ts snapshot)
    let o = doc as unknown as Rec
    if (entry !== undefined) o = (o[k] && typeof o[k] === 'object' ? o[k] : (o[k] = {})) as Rec
    if (key === 'footnotes') { left = less(left, notes(o, before, after)); continue }
    const one = take(o, entry ?? k, before, after)
    // a list or a set of things (the properties, the theme): without its own
    // part of that, the rest of a step would name what is not there
    left = less(left, one === 'part' && [before, after].some((v) => v !== null && typeof v === 'object') ? 'none' : one)
  }
  return left
}

/**
 * The log undo reads: what arrived since each step. A colleague typing a
 * paragraph arrives a letter at a time, and the letters of one block follow
 * each other here as one change — until a step of mine is taken between them
 * (`seal`), which has seen the first half and not the second.
 */
export class ArrivalLog {
  items: Arrival[] = []
  /** items dropped from the front, so a step's position stays true */
  private from = 0
  private sealed = true

  get at(): number { this.sealed = true; return this.from + this.items.length }

  push(a: Arrival): void {
    if (nothing(a)) return
    const last = this.items[this.items.length - 1]
    const x = !this.sealed && last ? joined(last, a) : null
    if (x) this.items[this.items.length - 1] = x
    else this.items.push(a)
    this.sealed = false
  }
  since(at: number): Arrival[] { return this.items.slice(Math.max(0, at - this.from)) }
  /**
   * A step that could not be taken back is part of the document from now on:
   * for the steps before it, it is one more change they did not make. `whole`
   * is everything from that step's state to now — of page `only`, for a step
   * of one page — and stands for what was logged since.
   */
  settle(at: number, whole: Arrival, only?: string): void {
    const rest = only === undefined ? [] : this.since(at).map((a) => ({ ...a, pages: a.pages.filter((p) => p.id !== only) })).filter((a) => !nothing(a))
    this.items.splice(Math.max(0, at - this.from), this.items.length, ...rest)
    if (!nothing(whole)) this.items.push(whole)
    this.sealed = true
  }
  clear(): void { this.from += this.items.length; this.items = [] }
  /** nothing before `at` will be asked for again */
  trim(at: number): void {
    const n = at - this.from
    if (n > 0) { this.items.splice(0, n); this.from = at }
  }
}

/** Two changes to the text of the same one block, the second on top of the first. */
function joined(a: Arrival, b: Arrival): Arrival | null {
  const one = (x: Arrival): BlockChange | null =>
    x.pages.length === 1 && !x.added.length && !x.gone.length && !x.order && !x.doc.length &&
    !x.pages[0].head.length && !x.pages[0].order && x.pages[0].blocks.length === 1 ? x.pages[0].blocks[0] : null
  const p = one(a), q = one(b)
  if (!p || !q || p.id !== q.id || a.pages[0].id !== b.pages[0].id) return null
  if (p.before === undefined || p.after === undefined || q.after === undefined || p.after !== q.before) return null
  return { ...a, pages: [{ ...a.pages[0], blocks: [{ id: p.id, before: p.before, after: q.after }] }] }
}
