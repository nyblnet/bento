// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Field kinds — the pure half of the Airtable layer's UI (docs/dash-unified.md).
//
// No DOM and no i18n here, so the node rigs and the grid ask the same
// questions: what a typed duration means, which strings may become links, and
// which patches turn a column into a kind (or back into a plain column). The
// widgets that call these live in fieldkinds.ts.
//
// EVERY VALUE HERE IS DOCUMENT DATA, so attacker-controlled: a URL cell is
// whatever the file says. `safeHref` is the one gate between a cell and an
// `href`, and it answers null — render as text — for anything that is not
// http(s), mailto or tel.

import type { Column, ColumnKind, ColumnType, DashDoc, RollupAgg, TableSheet } from './model.ts'
import { KIND_BASE } from './model.ts'
import { readCell, type Patch, type Store } from './store.ts'
import type { Vec } from './formula.ts'
import { derivedVectors, linkCells, materialize, linkRids, linkTarget, namesOf, readsNames, ridAt, ridsIn, rowOf, setManyLinkPatches } from './links.ts'

/** The kinds the header menu offers, in menu order. `attachment` waits for its
 *  asset picker, so it is read and kept, never offered. */
export const OFFERED_KINDS: ColumnKind[] = ['link', 'lookup', 'rollup', 'multi', 'url', 'email', 'phone', 'rating', 'duration']

export const ROLLUP_AGGS: RollupAgg[] = ['sum', 'avg', 'min', 'max', 'count', 'counta', 'concat', 'and', 'or']

/** Kinds whose cells are computed from another table and hold nothing. */
export const isDerivedKind = (k: unknown): boolean => k === 'lookup' || k === 'rollup'

const rowsOf = (t: TableSheet): number => t.rids.reduce((n, [, k]) => n + k, 0)
const allRids = (t: TableSheet): number[] => Array.from({ length: rowsOf(t) }, (_, r) => ridAt(t, r))

// ---------------------------------------------------------------- durations

/** Seconds as h:mm:ss — the display, and what the editor opens with. */
export function formatDuration(secs: number): string {
  if (!Number.isFinite(secs)) return ''
  const sign = secs < 0 ? '-' : ''
  const a = Math.abs(Math.round(secs))
  const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), s = a % 60
  return `${sign}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/**
 * A typed duration, in seconds, or null when it is not one.
 *
 *   1:30:15  h:mm:ss          1:30   h:mm (Airtable's and a clock's reading)
 *   90       minutes          1.5h · 90m · 45s · 1h 30m   with units
 *
 * A bare number is MINUTES: nobody types 5400 meaning an hour and a half, and
 * the stored unit (seconds) is not a unit anyone enters.
 */
export function parseDuration(text: string): number | null {
  const s = text.trim().toLowerCase()
  if (!s) return null
  const neg = s.startsWith('-')
  const body = neg ? s.slice(1).trim() : s
  let secs: number | null = null
  let m: RegExpMatchArray | null
  if ((m = body.match(/^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$/))) secs = +m[1] * 3600 + +m[2] * 60 + +m[3]
  else if ((m = body.match(/^(\d+):([0-5]?\d)$/))) secs = +m[1] * 3600 + +m[2] * 60
  else if (/^\d+(?:\.\d+)?$/.test(body)) secs = Number(body) * 60
  else if (/^(?:\d+(?:\.\d+)?\s*[hms]\s*)+$/.test(body)) {
    secs = 0
    for (const u of body.matchAll(/(\d+(?:\.\d+)?)\s*([hms])/g)) secs += Number(u[1]) * (u[2] === 'h' ? 3600 : u[2] === 'm' ? 60 : 1)
  }
  if (secs === null || !Number.isFinite(secs)) return null
  secs = Math.round(secs)
  return neg ? -secs : secs
}

// ---------------------------------------------------------------- links out

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/
const PHONE = /^\+?[\d\s().-]{3,30}$/

/**
 * The href a url/email/phone cell may carry, or null (show it as text).
 *
 * ONLY http, https, mailto and tel ever come out. `javascript:`, `data:`,
 * `vbscript:`, `file:` and every scheme a future browser invents are refused
 * by naming what is allowed, not what is not. A URL kind accepts a bare host
 * (`example.com/x`) as https, which is how people type them.
 */
export function safeHref(kind: unknown, v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || s.length > 2048 || /[\u0000-\u001f\u007f]/.test(s)) return null
  if (kind === 'email') return EMAIL.test(s) ? `mailto:${s}` : null
  if (kind === 'phone') {
    if (!PHONE.test(s) || (s.match(/\d/g)?.length ?? 0) < 3) return null
    return `tel:${s.replace(/[\s().-]/g, '')}`
  }
  if (kind !== 'url') return null
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(s)
  // a bare host — but never a string that merely LOOKS schemeless because it
  // hides one behind whitespace or an entity; those failed the control test
  const candidate = hasScheme ? s : /^[\w-]+(\.[\w-]+)+([/?#:].*)?$/.test(s) ? `https://${s}` : null
  if (!candidate) return null
  try {
    const u = new URL(candidate)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch { return null }
}

// ---------------------------------------------------------------- multi

/** A multi-select cell as its options — tolerant of a lone string and of junk. */
export function optionsIn(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' && v.trim() !== '' ? v.split(',') : []
  const out: string[] = []
  for (const x of list) {
    if (typeof x !== 'string' && typeof x !== 'number') continue
    const s = String(x).trim()
    if (s && !out.includes(s)) out.push(s)
  }
  return out
}

/** Which of the FIXED palette's slots an option wears — its index in the
 *  column's options. Never a colour from the document. */
export function optionSlot(col: Pick<Column, 'options'>, opt: string): number {
  const i = Array.isArray(col.options) ? col.options.indexOf(opt) : -1
  return i < 0 ? -1 : i % CHIP_SLOTS
}
export const CHIP_SLOTS = 8

// ---------------------------------------------------------------- kind changes

/** A fresh column id on `t`, derived from a hint. */
function freshId(t: TableSheet, hint: string): string {
  const base = hint.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'col'
  let id = base
  for (let i = 2; t.columns.some((c) => c.id === id); i++) id = `${base}${i}`
  return id
}

const tableOf = (doc: DashDoc, id: string | undefined): TableSheet | undefined => {
  const s = id ? doc.sheets.find((x) => x.id === id) : undefined
  return s && s.kind === 'table' ? (s as TableSheet) : undefined
}

/** Every column, anywhere in the workbook, that mirrors `t`.`col`. */
export function mirrorsOf(doc: DashDoc, t: TableSheet, colId: string): Array<{ sheet: TableSheet; col: Column }> {
  const out: Array<{ sheet: TableSheet; col: Column }> = []
  for (const s of doc.sheets) {
    if (s.kind !== 'table') continue
    for (const c of (s as TableSheet).columns) {
      if (c.kind === 'link' && c.inverseOf?.table === t.id && c.inverseOf.col === colId) out.push({ sheet: s as TableSheet, col: c })
    }
  }
  return out
}

/** The kind fields a column can carry; cleared when its kind changes. */
const KIND_FIELDS = ['kind', 'to', 'inverseOf', 'via', 'field', 'agg', 'options', 'max'] as const

export interface KindSettings {
  /** link: the target table */
  to?: string
  /** lookup/rollup */
  via?: string
  field?: string
  agg?: RollupAgg
}

/**
 * The patches that make `col` a column of `kind` (null: a plain column again).
 *
 * ONE commit's worth, so one undo restores the column, its values and the
 * mirror on the other table together. The order matters and is the point:
 *
 *   1. LEAVE the old kind. A link stops being one by writing its rows' NAMES
 *      as text (what the reader was looking at, not rids that mean nothing
 *      without their table) and by removing its mirror column — a mirror of a
 *      column that no longer links would read as an empty link forever.
 *   2. CLEAR values a derived kind would hide. A lookup or rollup stores
 *      nothing; values left under one are invisible bytes that resurface on
 *      the day the kind is cleared, and they would make the base-type change
 *      below refuse over text no one can see.
 *   3. THE BASE TYPE, through `setColumn` — which converts storage or refuses
 *      (store.ts), so a Text column of words cannot quietly become a Rating of
 *      zeros. The caller reports the refusal.
 *   4. CONVERT the values into the new kind's shape (link: names matched to
 *      the target's primary field; multi: comma lists split into options).
 *   5. THE KIND FIELDS, and for a link the derived mirror on the target.
 *
 * Throws only through the store when the commit is refused.
 */
export function kindPatches(doc: DashDoc, t: TableSheet, col: Column, kind: ColumnKind | null, opts: KindSettings = {}): Patch[] {
  const out: Patch[] = []
  const rids = allRids(t)
  const n = rids.length
  const values = (): unknown[] => Array.from({ length: n }, (_, r) => readCell(t.data[col.id], r))

  // 1. leave a link
  let current: unknown[] | null = null
  if (col.kind === 'link' && kind !== 'link') {
    const target = col.inverseOf ? tableOf(doc, col.inverseOf.table) : tableOf(doc, col.to)
    if (!col.inverseOf) {
      const names = linkCells(doc, t, col).map((c) => c.text ?? (target ? namesOf(target, c.rids) || null : null))
      if (t.data[col.id] && n) out.push({ op: 'setCells', sheet: t.id, col: col.id, rids, v: names })
      current = names
      for (const m of mirrorsOf(doc, t, col.id)) out.push({ op: 'removeColumn', sheet: m.sheet.id, col: m.col.id })
    }
  }
  // a multi going plain keeps its words, joined
  if (col.kind === 'multi' && kind !== 'multi') {
    const joined = values().map((v) => { const o = optionsIn(v); return o.length ? o.join(', ') : null })
    if (t.data[col.id] && n) out.push({ op: 'setCells', sheet: t.id, col: col.id, rids, v: joined })
    current = joined
  }

  // …and both leave text. Where a colleague gave the column a type of numbers at the same moment it was made links, that type
  // would stand over texts, and a sum would leave them out: it becomes text with them, in this step.
  let type = col.type
  if (current && type !== 'text' && type !== 'enum') { type = 'text'; out.push({ op: 'setColumn', sheet: t.id, col: col.id, patch: { type }, bare: true }) }

  // 2. clear what a derived kind would hide (nothing to clear on an inverse)
  const nextDerived = isDerivedKind(kind)
  if (nextDerived && t.data[col.id] && n) {
    out.push({ op: 'setCells', sheet: t.id, col: col.id, rids, v: Array(n).fill(null) })
    current = Array(n).fill(null)
  }

  // 3. the base type
  const base: ColumnType = kind ? KIND_BASE[kind] : type
  if (base !== type) out.push({ op: 'setColumn', sheet: t.id, col: col.id, patch: { type: base } })

  // 4. convert values into the new shape
  const now = current ?? values()
  if (kind === 'link' && col.kind !== 'link') {
    const target = tableOf(doc, opts.to)
    if (target) {
      // (what is no record's name, or more than one's, stays the text it is: links.ts `readsNames`)
      const read = readsNames(target)
      const linked = now.map((v) => (v == null || v === '' ? null : read(String(v)) ?? String(v)))
      if (t.data[col.id] && n) out.push({ op: 'setCells', sheet: t.id, col: col.id, rids, v: linked })
    }
  }
  let options: string[] | undefined
  if (kind === 'multi') {
    options = Array.isArray(col.options) ? col.options.filter((o) => typeof o === 'string') : []
    const split = now.map((v) => { const o = optionsIn(typeof v === 'number' || typeof v === 'boolean' ? String(v) : v); for (const x of o) if (!options!.includes(x)) options!.push(x); return o.length ? o : null })
    if (t.data[col.id] && n && col.kind !== 'multi') out.push({ op: 'setCells', sheet: t.id, col: col.id, rids, v: split })
  }

  // 5. the kind fields: every one written, so a stale `via` from an earlier
  //    kind cannot linger (undefined DELETES — store.ts and crdt.ts agree)
  const patch: Record<string, unknown> = {}
  for (const k of KIND_FIELDS) patch[k] = undefined
  if (kind) patch.kind = kind
  if (kind === 'link') patch.to = opts.to
  if (kind === 'lookup' || kind === 'rollup') { patch.via = opts.via; patch.field = opts.field }
  if (kind === 'rollup') patch.agg = opts.agg ?? 'sum'
  if (kind === 'multi') patch.options = options
  if (kind === 'rating') patch.max = typeof col.max === 'number' && col.max >= 1 && col.max <= 10 ? col.max : 5
  // keep what is unchanged out of the patch, so undo and sync carry only news
  for (const k of Object.keys(patch)) {
    if (JSON.stringify((col as Record<string, unknown>)[k]) === JSON.stringify(patch[k])) delete patch[k]
  }
  if (Object.keys(patch).length) out.push({ op: 'setColumn', sheet: t.id, col: col.id, patch })

  // the mirror: a derived column on the target, named for this table
  if (kind === 'link' && col.kind !== 'link') {
    const target = tableOf(doc, opts.to)
    if (target && target.id !== t.id) {
      const mirror: Column = {
        id: freshId(target, `${t.id}_${col.id}`), name: t.name || t.id, type: 'text',
        kind: 'link', inverseOf: { table: t.id, col: col.id },
      }
      out.push({ op: 'addColumn', sheet: target.id, column: mirror })
    }
  }
  return out
}

/** Rating as stored: a whole number 1..max, or null for "no rating". */
export function ratingValue(v: unknown, max: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0
}

/** The rating a click on star `i` (1-based) sets: clicking the current top
 *  star clears it, as Airtable's and every app-store rating does. */
export function ratingClick(current: number, i: number): number | null {
  return current === i ? null : i
}

// ---------------------------------------------------------------- the write gate

/**
 * Every cell write into a kind column, made the kind's shape — the one gate,
 * installed as the store's FIRST `beforePatch` hook (main.ts), so a paste, a
 * Delete, a fill, the formula bar, find-and-replace and paste-special all
 * land the same way, and collaboration ships what was actually written.
 *
 *   link (owner)    text is matched to records by name (a copied link cell
 *                   pastes back as the same links); rid lists are kept when
 *                   their records exist; anything else becomes empty
 *   link (mirror)   rewritten as the OWNER rows' edit, the only stored side
 *   lookup/rollup   dropped: computed, stores nothing (a value written under
 *                   one would be invisible, then resurface when the kind is
 *                   cleared)
 *   multi           text split into options
 *   duration        text parsed as a duration (1:30:00, 90m…)
 *   rating          a whole number within 1..max, else empty
 *
 * A list that changes a column's kind (kindPatches) is that change's own
 * conversion and passes untouched. `onDropped` hears about refused writes.
 */
export function gateKindWrites(doc: DashDoc, patches: Patch[], onDropped?: (n: number) => void, told?: { text?: (n: number) => void; out?: (n: number) => void; held?: (n: number) => void }): Patch[] {
  const rekinded = new Set<string>()
  for (const p of patches) {
    if (p.op === 'setColumn' && 'kind' in (p.patch as object)) rekinded.add(`${p.sheet}\u001f${p.col}`)
    if (p.op === 'addColumn' || p.op === 'removeColumn') rekinded.add(`${p.sheet}\u001f${(p as { col?: string; column?: Column }).col ?? (p as { column?: Column }).column?.id}`)
  }
  let changed = false
  let dropped = 0
  const out: Patch[] = []
  for (const p of patches) {
    if (p.op !== 'setCells' || rekinded.has(`${p.sheet}\u001f${p.col}`)) { out.push(p); continue }
    const t = tableOf(doc, p.sheet)
    const col = t?.columns.find((c) => c.id === p.col)
    if (!t || !col?.kind) { out.push(p); continue }
    changed = true
    const k = col.kind
    if (isDerivedKind(k)) { dropped += p.rids.length; continue }
    if (k === 'link') {
      const target = linkTarget(doc, t, col)
      if (!target) { dropped += p.rids.length; continue }
      let read: ((text: string) => number[] | null) | undefined, texts = 0
      const exists = (r: number): boolean => rowOf(target, r) >= 0
      const nexts = p.v.map((v) => {
        if (v == null || v === '') return []
        if (typeof v === 'string') {
          const l = v.trim() ? (read ??= readsNames(target))(v) : []
          if (l) return l
          texts++
          return col.inverseOf ? null : v
        }
        return ridsIn(v).filter(exists)
      })
      // (the other side of a link holds nothing of its own: a text has no place there, and the cell is left as it is)
      const on = nexts.flatMap((v, i) => (v === null ? [] : [i]))
      if (on.length) out.push(...setManyLinkPatches(doc, t, col, on.map((i) => p.rids[i]), on.map((i) => nexts[i]), told?.held))
      if (texts) (col.inverseOf ? told?.out : told?.text)?.(texts)
      continue
    }
    let v: unknown[] = p.v
    if (k === 'multi') v = p.v.map((x) => { const o = optionsIn(x); return o.length ? o : null })
    else if (k === 'duration') v = p.v.map((x) => (typeof x === 'string' ? parseDuration(x) ?? (x.trim() ? x : null) : x))
    else if (k === 'rating') {
      const max = typeof col.max === 'number' && col.max >= 1 && col.max <= 10 ? Math.round(col.max) : 5
      v = p.v.map((x) => {
        if (x == null || x === '') return null
        const n = ratingValue(x, max)
        return n >= 1 ? n : null
      })
    } else { out.push(p); continue }
    out.push({ ...p, v })
  }
  if (dropped) onDropped?.(dropped)
  return changed ? out : patches
}

// ---------------------------------------------------------------- memo

/** What this layer computes for one table, at one document revision. */
export interface Derived {
  /** link (labels), lookup and rollup vectors, by column id */
  vectors: Map<string, Vec>
  /** the table with those columns filled in — what formula columns read */
  view: TableSheet
  /** every row's linked rids, per link column (owner or mirror) */
  links: Map<string, number[][]>
}

/**
 * MEMOISED BY DOCUMENT REVISION. A paint runs on every scroll, and deriving a
 * mirror or a rollup walks the WHOLE linking table — measured at 60–120 ms a
 * scroll on a 5k-row table linked from a 30k-row one. `store.revision`
 * advances on every document change, local or remote, and on nothing else, so
 * a scroll re-reads the answer and an edit recomputes it once.
 */
const derivedCache = new WeakMap<Store, Map<string, { rev: number; doc: DashDoc; sheet: TableSheet; d: Derived }>>()

/** This layer's values for `s`, or null when `s` has no link, lookup or rollup. */
export function derivedFor(store: Store, s: TableSheet): Derived | null {
  if (!s.columns.some((c) => c.kind === 'link' || isDerivedKind(c.kind))) return null
  let per = derivedCache.get(store)
  if (!per) { per = new Map(); derivedCache.set(store, per) }
  const hit = per.get(s.id)
  if (hit && hit.rev === store.revision && hit.doc === store.doc && hit.sheet === s) return hit.d
  const doc = store.doc
  const { vectors } = derivedVectors(doc, s)
  const links = new Map<string, number[][]>()
  for (const c of s.columns) if (c.kind === 'link') links.set(c.id, linkRids(doc, s, c))
  const d: Derived = { vectors, view: materialize(s, vectors), links }
  per.set(s.id, { rev: store.revision, doc, sheet: s, d })
  return d
}

