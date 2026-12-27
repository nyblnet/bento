// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A DAMAGED VALUE COSTS THAT VALUE, AND NEVER THE FILE. One text where a list belongs, somewhere in a story, kept a whole workbook from
// opening. What a field must be is said here, once, and what is something else is left out when the file is read: that value alone,
// and it is named (`Left`). A word this build does not know (a kind, a function, a type of a later one) is no damage and stays.
//
// Only what more than itself hangs on is here: scripts/test-dash-values-browser.mjs puts other things in every place and says which.

/** what was left out: where, and what it was, as text */
export interface Left { at: string; was: string }

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 'text': a string (a number is one, written out). 'list': an array. 'records': an array of objects, others in it go. 'record': an object.
 *  'word': a string, and a number is none. 'notes': as 'records', and a bare text among them is one that says that, by nobody. 'total': a word, or `{ f }` with a formula. */
type Must = 'text' | 'word' | 'notes' | 'list' | 'records' | 'record' | 'total'
/** `*`: every entry of a list, or every key of an object */
const RULES: ReadonlyArray<readonly [string, Must]> = [
  ['title', 'text'],
  ['views', 'records'], ['views.*.name', 'text'], ['views.*.tiles', 'records'], ['views.*.tiles.*.bind', 'record'], ['views.*.tiles.*.bind.series', 'list'], ['views.*.tiles.*.bind.cols', 'list'],
  ['story', 'record'], ['story.steps', 'records'], ['story.steps.*.filters', 'records'], ['story.steps.*.sorts', 'records'],
  ['story.steps.*.chart', 'record'], ['story.steps.*.chart.series', 'list'], ['story.steps.*.highlight', 'record'], ['story.steps.*.highlight.values', 'list'],
  ['chart', 'record'], ['chart.binding', 'record'], ['chart.binding.series', 'list'],
  ['sheets.*.name', 'text'], ['sheets.*.cells', 'record'], ['sheets.*.data', 'record'], ['sheets.*.totals', 'record'], ['sheets.*.totals.*', 'total'],
  ['sheets.*.steps', 'list'], ['sheets.*.columns.*.name', 'text'], ['sheets.*.columns.*.type', 'word'], ['sheets.*.columns.*.format', 'text'], ['sheets.*.columns.*.formula', 'text'], ['sheets.*.columns.*.unit', 'text'],
  ['sheets.*.condfmt', 'record'], ['sheets.*.condfmt.*', 'records'], ['sheets.*.condfmt.*.*.expr', 'text'], ['sheets.*.comments.*.text', 'text'], ['sheets.*.comments.*.replies.*.text', 'text'],
  ['sheets.*.tableViews', 'records'], ['sheets.*.tableViews.*.hidden', 'list'], ['sheets.*.protectedRanges', 'records'], ['sheets.*.protectedRanges.*.desc', 'text'],
  ['sheets.*.comments', 'notes'], ['sheets.*.comments.*.replies', 'notes'], ['sheets.*.comments.*.mentions', 'list'],
  ['sheets.*.pivot', 'record'], ['sheets.*.pivot.cells', 'record'], ['sheets.*.pivot.cells.cols', 'record'], ['sheets.*.pivot.cells.ref', 'text'], ['sheets.*.pivot.filters', 'records'],
]

const said = (v: unknown): string => { const s = typeof v === 'string' ? v : JSON.stringify(v) ?? ''; return s.length > 40 ? `${s.slice(0, 40)}…` : s }

/** Entries that say nothing without a part of theirs: they go whole. The question: is it there? */
const WHOLE: ReadonlyArray<readonly [string, (x: Rec) => boolean]> = [
  ['story.steps.*.filters', (x) => isRec(x.pred) && typeof x.pred.op === 'string'],
  ['sheets.*.pivot.filters', (x) => x.pred === undefined || (isRec(x.pred) && typeof x.pred.op === 'string')],
  ['sheets.*.condfmt.*', (x) => x.kind !== 'formula' || typeof x.expr === 'string'],
]
/** …and what is empty, and not away, when it was no such thing */
const EMPTY: ReadonlyArray<readonly [string, string, () => unknown]> = [['views.*', 'tiles', () => []], ['sheets.*.comments.*', 'text', () => ''], ['sheets.*.comments.*.replies.*', 'text', () => '']]

/** the kinds of sheet these rules are about; one of a later version is held as it is */
const OURS = new Set<unknown>(['table', 'canvas', 'pivot'])
/** Rows are written out one by one, and a few letters can claim any number of them. Fewer than this stay, with or without values: a
 *  dataset may have a formula column only. */
const MAX_ROWS = 5_000_000

/** The document (JSON, and nobody else's: it is changed) without what cannot be what it says; and what that was. `null`: nothing was
 *  changed. An empty list: something was, and nothing is lost by it (a number for a text, no title). */
export function makeSound(doc: Rec): Left[] | null {
  const left: Left[] = []
  let changed = false
  const quiet = (): void => { changed = true }
  const out: Out = (at, was) => { changed = true; left.push({ at: at.join('.'), was: said(was) }) }
  const check = (o: Rec | unknown[], k: string, must: Must, at: string[]): void => {
    const v = (o as Rec)[k]
    if (v === undefined) return
    if (must === 'notes' && Array.isArray(v)) v.forEach((x, i) => { if (typeof x === 'string') { quiet(); v[i] = { author: '', at: '', text: x, ...(k === 'comments' ? { anchor: { kind: 'sheet' } } : {}) } } })
    if ((must === 'records' || must === 'notes') && Array.isArray(v)) {
      if (v.every(isRec)) return
      quiet()
      v.forEach((x, i) => { if (!isRec(x) && x !== null) out([...at, String(i)], x) });
      (o as Rec)[k] = v.filter(isRec)
      return
    }
    if (must === 'text' || must === 'word' ? typeof v === 'string' : must === 'list' ? Array.isArray(v) : must === 'total' ? typeof v === 'string' || (isRec(v) && (v.f === undefined || typeof v.f === 'string')) : must === 'record' && isRec(v)) return
    // (a number is a text written out, null is how some writers say "nothing": nothing is lost by either)
    if (must === 'text' && typeof v === 'number') { quiet(); (o as Rec)[k] = String(v); return }
    if (v !== null) out(at, v)
    quiet()
    delete (o as Rec)[k]
  }
  const sheets: unknown[] = Array.isArray(doc.sheets) ? doc.sheets : []
  sheets.forEach((s, i) => {
    if (!isRec(s)) { out(['sheets', String(i)], s); sheets[i] = { name: '' }; return }
    // (no word at all is read as a dataset, as ever, unless it has cells and nothing of a dataset; what is no word is told by what the sheet has)
    if (typeof s.kind === 'string') return
    if (s.kind === undefined) { if (isRec(s.cells) && s.columns === undefined && s.data === undefined) { quiet(); s.kind = 'canvas' } return }
    out(['sheets', String(i), 'kind'], s.kind)
    s.kind = Array.isArray(s.columns) ? 'table' : isRec(s.pivot) ? 'pivot' : isRec(s.cells) ? 'canvas' : 'table'
  })
  const ours = (s: unknown): boolean => isRec(s) && (s.kind === undefined || OURS.has(s.kind))
  const walk = (o: unknown, path: string[], at: string[], f: (o: Rec, k: string, at: string[]) => void): void => {
    if (typeof o !== 'object' || o === null) return
    const [k, ...rest] = path
    for (const key of k === '*' ? Object.keys(o) : Object.hasOwn(o, k) ? [k] : []) {
      if (!rest.length) f(o as Rec, key, [...at, key])
      else if (o !== sheets || ours((o as unknown[])[Number(key)])) walk((o as Rec)[key], rest, [...at, key], f)
    }
  }
  for (const [path, must] of RULES) walk(doc, path.split('.'), [], (o, k, at) => check(o, k, must, at))
  for (const [path, need] of WHOLE) walk(doc, path.split('.'), [], (o, k, at) => {
    const list = o[k]
    if (!Array.isArray(list) || list.every(need)) return
    list.forEach((x, i) => { if (!need(x)) out([...at, String(i)], x) })
    o[k] = list.filter(need)
  })
  for (const [path, key, make] of EMPTY) walk(doc, path.split('.'), [], (o, k) => { const x = o[k]; if (isRec(x) && x[key] === undefined) { quiet(); x[key] = make() } })
  if (typeof doc.title !== 'string') { quiet(); doc.title = '' }
  const names = new Set(sheets.map((s) => (isRec(s) && typeof s.name === 'string' ? s.name.toLowerCase() : '')))
  sheets.forEach((s, i) => {
    if (!isRec(s) || !ours(s)) return
    const at = ['sheets', String(i)]
    if (typeof s.name !== 'string') {
      // (a name nobody has: a formula that says "Sheet 1" means the sheet that is called so)
      let n = i + 1
      while (names.has(`sheet ${n}`)) n++
      names.add(`sheet ${n}`)
      out([...at, 'name'], '')
      s.name = `Sheet ${n}`
    }
    if (isRec(s.cells)) cells(s.cells, [...at, 'cells'], out, quiet)
    if (s.kind === 'canvas' || s.kind === 'pivot') return
    if (isRec(s.data)) for (const k of Object.keys(s.data)) {
      if (holds(s.data[k])) continue
      out([...at, 'data', k], s.data[k])
      s.data[k] = { enc: 'raw', v: [] }
    }
    if (Array.isArray(s.columns) || isRec(s.data)) columns(s, at, out)
    rows(s, at, out, quiet)
  })
  return changed ? left : null
}
type Out = (at: string[], was: unknown) => void

/** A bare value is a cell that says only that. What is no cell at all goes, and so does a pattern that is no text: every page that drew it stopped. */
function cells(all: Rec, at: string[], out: Out, quiet: () => void): void {
  for (const k of Object.keys(all)) {
    const c = all[k]
    if (isRec(c)) {
      if (c.format === undefined || typeof c.format === 'string') continue
      if (c.format !== null) out([...at, k, 'format'], c.format)
      quiet()
      const { format: _, ...rest } = c
      all[k] = rest
    } else if (typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean') { quiet(); all[k] = { v: c } }
    else { quiet(); if (c !== null) out([...at, k], c); delete all[k] }
  }
}

/** Are these the values of a column? */
const holds = (d: unknown): boolean => isRec(d) && (d.enc === 'dict' ? Array.isArray(d.dict) && Array.isArray(d.idx) : d.enc === 'pack' ? typeof d.b64 === 'string' && typeof d.n === 'number' : Array.isArray(d.v))
const long = (d: unknown): number => (!isRec(d) ? 0 : Array.isArray(d.idx) ? d.idx.length : Array.isArray(d.v) ? d.v.length : typeof d.n === 'number' ? d.n : 0)

/** Without a list of rows, with counts that are none and values that have no row by it, or with more rows than there can be, there are as
 *  many as the data has. (What can be read of the list is mended by `repairRids`, model.ts.) */
function rows(s: Rec, at: string[], out: Out, quiet: () => void): void {
  const many = (r: unknown): number => { const n = Array.isArray(r) ? Number(r[1] ?? NaN) : NaN; return Number.isFinite(n) && n >= 0 ? n : NaN }
  const l = Array.isArray(s.rids) ? s.rids : null, counts = l?.map(many) ?? [], n = counts.reduce((k, x) => k + (x || 0), 0)
  let have = Math.min(MAX_ROWS, Math.max(0, ...Object.values(isRec(s.data) ? s.data : {}).map(long)))
  const all = l && !(counts.some(Number.isNaN) && n < have) ? l as Array<[number, number]> : null
  if (all && !(n > MAX_ROWS)) return
  quiet()
  if (s.rids !== undefined && s.rids !== null) out([...at, 'rids'], s.rids)
  if (!all) { s.rids = have ? [[1, have]] : []; return }
  s.rids = all.flatMap((r) => { if (!Array.isArray(r) || !(r[1] > 0) || !have) return []; const k = Math.min(have, r[1]); have -= k; return [[r[0], k]] })
}

/** An entry that is no column goes, one without an id gets a new one (model.ts), and data without a column gets a plain one, named as its key.
 *  Never by place, by name or because it is the last one left: that puts one column's values under another's. */
function columns(s: Rec, at: string[], out: Out): void {
  const was = Array.isArray(s.columns) ? s.columns : [], bad = (c: unknown): boolean => !isRec(c) || typeof c.id !== 'string'
  if (Array.isArray(s.columns) && !was.some(bad)) return
  if (!Array.isArray(s.columns)) out([...at, 'columns'], s.columns ?? '')
  was.forEach((c, k) => { if (bad(c)) out([...at, 'columns', String(k), ...(isRec(c) ? ['id'] : [])], isRec(c) ? c.id ?? '' : c) })
  const have = new Set(was.filter(isRec).map((c) => c.id)), lost = Object.keys(isRec(s.data) ? s.data : {}).filter((id) => !have.has(id))
  s.columns = [...was.filter(isRec), ...lost.map((id) => ({ id, name: id, type: 'text' }))]
}

/** What reading a file left out, by the list of sheets, which every copy of the document on its way to the page has. */
const read = new WeakMap<object, readonly Left[]>()
/** `left` may be empty: something was changed, and nothing of it is a value left out (an id that two had, a place on a sheet) */
export const remember = (doc: { sheets: object }, left: readonly Left[]): void => { read.set(doc.sheets, left) }
/** null: nothing was changed when this was read */
export const leftOut = (doc: { sheets: object }): readonly Left[] | null => read.get(doc.sheets) ?? null
