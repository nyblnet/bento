// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What a saved sync state belongs to, and whether it can be believed.
//
// A state says which edits made this document. It is worthless beside another
// document, and worse than none: two copies would agree on every register and
// show different numbers. An older dash, a script or a hand edit changes the
// document and carries `collab` along as it found it, so a state is saved with a
// hash of the content it describes and is ignored beside any other.

import { readCell } from '../store.ts'
import type { DashDoc, TableSheet, Sheet } from '../model.ts'
import { readLines } from './lines.ts'
import { rowCount } from './check.ts'
import { unfoldRows, type RowRun } from './runs.ts'
import { LOCAL_ONLY_DOC_KEYS, MAX_L, READS_V, SYNC_V, hasUnsafeKeys, isBook, isNaming, validOp, type Op, type SyncStateJSON } from './crdt.ts'

/** The shared content: no identity, no keys, and none of what is worked out again
 *  on opening (the row watermark, an empty overlay). */
function shared(doc: DashDoc, lines = false): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const from = doc as unknown as Record<string, unknown>
  for (const k of Object.keys(from).sort()) if (!LOCAL_ONLY_DOC_KEYS.has(k)) out[k] = from[k]
  out.sheets = doc.sheets.map((s) => {
    if (s.kind === 'canvas' && s.lines && !lines) { const { lines: _l, ...rest } = s; return rest }
    if (s.kind !== 'table') return s
    const { nextRid: _n, cells, ...rest } = s as TableSheet & { nextRid?: number }
    return cells && Object.keys(cells).length ? { ...rest, cells } : rest
  })
  return out
}

/** 106 bits of a plain string hash: it tells documents apart, it does not prove anything. */
export const contentHash = (doc: DashDoc): string => hashOf(JSON.stringify(shared(doc, true)))
function hashOf(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57, c = 0x9e3779b9, d = 0x7f4a7c15
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    a = Math.imul(a ^ ch, 2654435761); b = Math.imul(b ^ ch, 1597334677)
    c = Math.imul(c ^ ch, 2246822507); d = Math.imul(d ^ ch, 3266489909)
  }
  return [a ^ (b >>> 15), b ^ (c >>> 13), c ^ (d >>> 16), d ^ (a >>> 14)].map((x) => (x >>> 0).toString(36)).join('.') + `.${s.length.toString(36)}`
}

const sorted = (_k: string, v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v)

/** what a sheet says, however a copy stores it, and what is known beside it (`DashSync.whatIsKnown`) */
export const sheetHash = (s: Sheet, beside: unknown): string => hashOf(JSON.stringify([shared(tidy({ sheets: [s] } as unknown as DashDoc)), beside], sorted))

const none = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length

/** The document without empty maps that say the same as no map: what is left when the
 *  last name, measure or column width is taken away. */
export function tidy(doc: DashDoc): DashDoc {
  const less = (o: object, keys: string[]): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k, v]) => !(keys.includes(k) && none(v))))
  const out = less(doc, ['names', 'measures']) as unknown as DashDoc
  out.sheets = doc.sheets.map((s) => {
    if (s.kind === 'table') return less(s, ['cells']) as unknown as TableSheet
    if (s.kind !== 'canvas') return s
    const c = less(s, ['cols', 'rows'])
    c.cells = Object.fromEntries(Object.entries(s.cells ?? {}).filter(([, v]) => !none(v)))
    return c as unknown as typeof s
  })
  return out
}

/** Do two documents say the same, however each stores it? */
export function sameContent(x: DashDoc, y: DashDoc): boolean {
  const flat = (doc: DashDoc): string => {
    const d = shared(tidy(doc))
    d.sheets = (d.sheets as DashDoc['sheets']).map((s) => {
      if (s.kind !== 'table') return s
      const rids = s.rids.flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i))
      return { ...s, rids, data: Object.fromEntries(Object.entries(s.data).map(([k, c]) => [k, c.enc === 'pack' ? c : rids.map((_, i) => readCell(c, i) ?? null)])) }
    })
    return JSON.stringify(d, sorted)
  }
  return flat(x) === flat(y)
}

/** `collab.sync` as a file carries it. */
export interface SavedSync extends SyncStateJSON {
  /** `contentHash` of the document it was saved with */
  h?: string
  /** which edit stands in which cells of a dataset, in runs of rows (runs.ts). `readState` writes them out */
  rows?: RowRun[]
  /** edits the relay is not known to hold, for the next time this copy is live */
  log?: Op[]
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const int = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
// (negative: what an old comment list said, commentsync.ts)
const reg = (v: unknown): boolean => Array.isArray(v) && v.length >= 2 && Number.isSafeInteger(v[0]) && (v[0] as number) <= MAX_L && typeof v[1] === 'string'
/** rows as runs; bounded, because they are written out one by one */
const rle = (b: unknown): boolean => rowCount(b) >= 0
const each = (v: unknown, ok: (x: unknown) => boolean): boolean => v === undefined || (obj(v) && Object.values(v).every(ok))

/** How many edits and values of states were not valid and left out, since this window opened (`window.bento` shows it to who looks) */
export const leftOut = { count: 0 }
type Bag = Record<string, unknown>
/** `m` without what is not valid in it, entry by entry */
function good(m: unknown, ok: (x: unknown) => boolean): unknown {
  if (!obj(m) || Object.entries(m).every(([k, x]) => k !== '__proto__' && ok(x))) return m
  return Object.fromEntries(Object.entries(m).filter(([k, x]) => { const y = k !== '__proto__' && ok(x); if (!y) leftOut.count++; return y }))
}
const goodIn = (m: unknown, ok: (x: unknown) => boolean): unknown => (obj(m) ? good(Object.fromEntries(Object.entries(m).map(([k, x]) => [k, good(x, ok)])), obj) : m)
const goodOps = (l: unknown): unknown => (Array.isArray(l) && !l.every((o) => validOp(o) && !hasUnsafeKeys(o)) ? l.filter((o) => { const y = validOp(o) && !hasUnsafeKeys(o); if (!y) leftOut.count++; return y }) : l)
const typed = (e: unknown): boolean => obj(e) && reg(e.r) && !hasUnsafeKeys(e) && (Array.isArray(e.v) ? e.as === undefined || isNaming(e.as) : e.as === undefined && ['string', 'number', 'boolean'].includes(typeof e.v)) && (e.in === undefined || typeof e.in === 'string')

/**
 * A state from a file or a peer, or null when it is not one this build can use.
 * A FILE IS UNTRUSTED: a state of the wrong shape threw while the workbook was
 * opening, and the workbook did not open.
 *
 * ONE BAD EDIT DOES NOT COST THE STATE. The edits that wait, the ones not delivered yet, parked values, and what was typed stand each by
 * itself: one that is not valid is left out, counted (`leftOut`) and said in the console. One edit whose list of names was
 * of another length kept two tabs from everybody. What says how the document hangs together (stamps, places,
 * lines) is taken whole or not at all, as before.
 */
export function readState(given: unknown, file = false): SavedSync | null {
  if (!obj(given)) return null
  const whole = file || given.rows === undefined ? unfoldRows(given) : null // (runs are in files only)
  if (!whole) return null
  const before = leftOut.count, j: Bag = { ...whole }
  for (const [k, y] of Object.entries({
    pending: obj(j.pending) ? Object.fromEntries(Object.entries(j.pending).map(([n, l]): [string, unknown] => [n, goodOps(l)]).filter(([, l]) => !Array.isArray(l) || l.length)) : j.pending, log: goodOps(j.log),
    stash: goodIn(j.stash, (e) => obj(e) && reg(e.r) && !hasUnsafeKeys(e) && (e.in === undefined || typeof e.in === 'string') && (e.as === undefined || isNaming(e.as))), gaps: goodIn(j.gaps, reg), asTyped: goodIn(j.asTyped, typed),
  })) if (y !== undefined) j[k] = y
  if (leftOut.count > before) console.warn(`[bento-sync] ${leftOut.count - before} edits or values of a state were not valid, and were left out`)
  if (!READS_V.includes(j.v) || (j.lamport !== undefined && !int(j.lamport)) || hasUnsafeKeys(j)) return null
  const s = j as unknown as SavedSync
  const fine = each(s.vv, int)
    && (s.had === undefined || (obj(s.had) && each(s.had, int))) && (s.ver === undefined || (Array.isArray(s.ver) && typeof s.ver[0] === 'string' && s.ver[0].length <= 80))
    && each(s.regs, (n) => each(n, reg))
    && each(s.pos, (p) => obj(p) && typeof p.p === 'string' && typeof p.o === 'string' && reg(p.r))
    && each(s.births, reg) && each(s.tombs, reg) && each(s.backs, reg) && (s.cut === undefined || s.cut === 1)
    && (s.attic === undefined || isBook({ sheets: [] }, s))
    && each(s.want, (k) => typeof k === 'string')
    && each(s.rpos, (k) => typeof k === 'string')
    && each(s.rnamed, (l) => Array.isArray(l) && l.every((c) => typeof c === 'string'))
    && each(s.base, rle)
    && each(s.stash, obj) && each(s.gaps, obj) && each(s.asTyped, obj)
    && each(s.born, (b) => obj(b) && reg(b.r) && rle(b.rids) && Array.isArray(b.cols) && b.cols.every((c) => typeof c === 'string'))
    && each(s.pending, Array.isArray) && (s.log === undefined || Array.isArray(s.log))
    && (s.lines === undefined || (obj(s.lines) && Object.values(s.lines).every((l) => readLines(l) !== null)))
    && (s.hid === undefined || (obj(s.hid) && Object.values(s.hid).every((l) => readLines(l, true) !== null)))
    && each(s.lost, (l) => Array.isArray(l) && l.length <= 200_000 && l.every((e) => Array.isArray(e) && typeof e[0] === 'string' && e[0].length < 400))
    && (s.o === undefined || typeof s.o === 'string') && (s.h === undefined || typeof s.h === 'string')
  return fine ? { ...s, v: SYNC_V, vv: s.vv ?? {} } : null
}
