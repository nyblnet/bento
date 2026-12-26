// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * What another copy may say (docs/dash-collab.md §6.9d). A peer, a relay and a file are all
 * untrusted, and an edit is looked at as closely as a whole document: a sheet is the same
 * thing whichever way it comes.
 *
 * Every rule here is about the edit ALONE, never about what this copy holds, so that all
 * copies leave out the same ones and still say the same. It names what this build reads; a
 * field it does not know is a newer build's, and passes.
 */
import { readLines } from './lines.ts'

type Bag = Record<string, unknown>
const obj = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)
const map = (v: unknown, ok: (x: unknown) => boolean): boolean => v === undefined || (obj(v) && Object.values(v).every(ok))
const text = (v: unknown): v is string => typeof v === 'string'
const maybe = (v: unknown, ok: (x: unknown) => boolean): boolean => v === undefined || v === null || ok(v)

/** Rows are written out one by one, and a few letters can claim any number of them. */
export const MAX_ROWS = 5_000_000
/** …and this many need no column that has as many values: more would cost everybody seconds, for a line of text */
const EMPTY_ROWS = 50_000

/** The rows of a dataset as runs, none of them twice; how many, or -1 when it is no such list. */
export function rowCount(v: unknown): number {
  if (!Array.isArray(v)) return -1
  let n = 0
  for (const r of v) {
    if (!Array.isArray(r) || !Number.isSafeInteger(r[0]) || !Number.isSafeInteger(r[1]) || r[0] < 0 || r[1] < 0 || !Number.isSafeInteger(r[0] + r[1])) return -1
    n += r[1]
    if (n > MAX_ROWS) return -1
  }
  const by = v.filter((r) => r[1] > 0).sort((x, y) => x[0] - y[0])
  return by.every((r, i) => !i || by[i - 1][0] + by[i - 1][1] <= r[0]) ? n : -1
}

/** how many values a column holds, or -1 when it is no column data */
function dataLength(d: unknown): number {
  if (!obj(d)) return -1
  if (d.enc === 'dict') return Array.isArray(d.dict) && Array.isArray(d.idx) ? d.idx.length : -1
  if (d.enc === 'pack') return text(d.b64) && Number.isSafeInteger(d.n) ? Math.min(d.n as number, d.b64.length * 8) : -1
  return Array.isArray(d.v) ? d.v.length : -1
}

/** A cell, or a correction. Its pattern is read wherever it is drawn: one that was no text stopped the page. */
export const isCell = (c: unknown): boolean => obj(c) && (c.format === undefined || text(c.format))
/** the fields of a column that are read as text */
const COLUMN_TEXT = new Set(['format', 'unit', 'role', 'formula', 'parsed', 'kind', 'to', 'via', 'field', 'agg'])
const columnField = (k: string, v: unknown): boolean =>
  k === 'name' || k === 'type' ? text(v) : k === 'options' ? maybe(v, (l) => Array.isArray(l) && l.every(text)) : !COLUMN_TEXT.has(k) || maybe(v, text)
export const isColumn = (c: unknown): c is Bag & { id: string } =>
  obj(c) && text(c.id) && !!c.id && (c.name === undefined || text(c.name)) && Object.entries(c).every(([k, v]) => k === 'name' || k === 'type' ? v === undefined || text(v) : columnField(k, v))

/** Is this a sheet this build can hold? One of a kind it does not know is held as it is. */
export function isSheet(s: unknown): s is Bag & { id: string; name: string; kind: string } {
  if (!obj(s) || !text(s.id) || !s.id || !text(s.name) || !text(s.kind)) return false
  if (s.comments !== undefined && !Array.isArray(s.comments)) return false
  if (s.kind === 'canvas') {
    const size = (x: unknown): boolean => typeof x === 'number'
    return obj(s.cells) && map(s.cells, isCell) && map(s.cols, size) && map(s.rows, size) && (s.lines === undefined || readLines(s.lines) !== null)
  }
  if (s.kind !== 'table') return true
  if (!Array.isArray(s.columns) || !s.columns.every(isColumn) || !obj(s.data) || !map(s.cells, isCell)) return false
  if (new Set(s.columns.map((c) => (c as { id: string }).id)).size !== s.columns.length) return false
  const n = rowCount(s.rids), long = Object.values(s.data).map(dataLength)
  return n >= 0 && !long.includes(-1) && n <= Math.max(EMPTY_ROWS, ...long)
}

/** parts of a sheet that only edits of their own kind change: its cells, its rows, its columns */
const SHEET_PARTS = new Set(['id', 'kind', 'columns', 'data', 'rids', 'nextRid', 'cells', 'cols', 'rows', 'lines'])
/** the maps of a workbook whose entries are written one by one, and what an entry is */
const ENTRY: Record<string, (v: unknown) => boolean> = { names: obj, measures: obj, blobs: obj, assets: text }

/** May this be written on the workbook (`n` absent), a sheet (`s␟id`) or a column (`c␟sheet␟id`)?
 *  `v` undefined takes it off. */
export function maySet(n: string | undefined, k: string, v: unknown): boolean {
  if (n === undefined || n === '') {
    const dot = k.indexOf('.'), field = dot > 0 ? k.slice(0, dot) : k
    const entry = Object.hasOwn(ENTRY, field) ? ENTRY[field] : undefined
    if (entry) return v === undefined || (dot > 0 ? entry(v) : obj(v) && Object.values(v).every(entry))
    if (field === 'sheets') return false
    if (k === 'title') return text(v)
    if (k === 'views') return v === undefined || (Array.isArray(v) && v.every((x) => obj(x) && (x.tiles === undefined || (Array.isArray(x.tiles) && x.tiles.every(obj)))))
    if (k === 'theme' || k === 'meta' || k === 'story' || k === 'chart') return maybe(v, obj)
    return true
  }
  if (n[0] === 's') return !SHEET_PARTS.has(k) && (k === 'name' ? text(v) : k === 'comments' || k === 'steps' ? v === undefined || Array.isArray(v) : true)
  if (n[0] === 'c') return k !== 'id' && columnField(k, v)
  return true
}
