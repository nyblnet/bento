// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The query editor's two pure helpers — name completion and error location.
//
// NO DOM HERE, so scripts/test-dash-sqlpanel.ts can hold both to their answers.
// sqlpanel.ts draws what these compute, with textContent only: every name below
// is a sheet or column name, which is DOCUMENT CONTENT and therefore untrusted.
//
// COMPLETION IS A SCAN, NOT A PARSE. The text being completed is by definition
// an unfinished query, which the compiler (rightly) refuses; so this looks at
// the characters around the caret and the FROM/JOIN names anywhere in the text,
// and never asks sql.ts to make sense of a half-typed statement.

import type { SqlTable } from './sql.ts'

export interface Completion {
  /** what the list shows — the bare name */
  label: string
  kind: 'table' | 'column'
  /** what replaces the typed prefix — quoted when the name needs it */
  insert: string
  /** for a column: the table it belongs to */
  table?: string
}

export interface CompletionResult {
  /** the range of the text the chosen item replaces, [start, end) */
  start: number
  end: number
  items: Completion[]
}

const WORD = /[\p{L}\p{N}_$]/u
const BARE = /^[\p{L}_][\p{L}\p{N}_$]*$/u

/** Every word the SQL surface treats as structure — a name spelled like one
 *  must be quoted or the parser reads it as the keyword. */
const RESERVED = new Set([
  'SELECT', 'FROM', 'WHERE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET',
  'UNION', 'ALL', 'DISTINCT', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS',
  'NATURAL', 'ON', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'BETWEEN', 'LIKE',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'ASC', 'DESC', 'WITH', 'TRUE', 'FALSE',
  'MANY', 'OVER', 'INTERSECT', 'EXCEPT', 'MINUS',
])

/**
 * A name as the query must spell it. Bare when it can be; otherwise `[…]`, or
 * `"…"` for a name containing `]`, or backticks for one containing both — the
 * lexer has no escape inside a quoted name, so the quote must be one the name
 * does not contain. A name with all three cannot be written and is offered bare.
 */
export function quoteName(name: string): string {
  if (BARE.test(name) && !RESERVED.has(name.toUpperCase())) return name
  if (!name.includes(']')) return `[${name}]`
  if (!name.includes('"')) return `"${name}"`
  if (!name.includes('`')) return `\`${name}\``
  return name
}

/** The names a query reads FROM or JOINs, resolved against the catalogue. */
export function referencedTables(text: string, tables: readonly SqlTable[]): SqlTable[] {
  const out: SqlTable[] = []
  const re = /\b(?:FROM|JOIN)\s+(?:MANY\s+)?(?:"([^"]*)"|\[([^\]]*)\]|`([^`]*)`|([\p{L}_][\p{L}\p{N}_$]*))/giu
  for (const m of text.matchAll(re)) {
    const name = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').toLowerCase()
    const t = tables.find((x) => x.name.toLowerCase() === name || x.id.toLowerCase() === name)
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

/**
 * What could complete the name at `caret`.
 *
 * Context decides the kind: after FROM or JOIN only sheets make sense; after
 * `Table.` only that table's columns; anywhere else the columns of the tables
 * the query already reads (every table's, before it names one), then sheet
 * names. With nothing typed, the list opens only where a name is certainly
 * next (after FROM/JOIN or a dot) — or when `force` says the reader asked.
 */
export function completeAt(
  text: string, caret: number, tables: readonly SqlTable[], opts: { force?: boolean; max?: number } = {},
): CompletionResult {
  const max = opts.max ?? 12
  const none = { start: caret, end: caret, items: [] as Completion[] }
  // inside a 'string'? nothing to complete. Count quotes before the caret.
  const before = text.slice(0, caret)
  if (((before.match(/'/g) ?? []).length % 2) === 1) return none

  // the typed prefix: an open quote ([, ", `) up to the caret, or a bare word
  let start = caret
  let open = ''
  const q = Math.max(before.lastIndexOf('['), before.lastIndexOf('"'), before.lastIndexOf('`'))
  if (q >= 0) {
    const ch = before[q]
    const close = ch === '[' ? ']' : ch
    const quotesBefore = (before.slice(0, q).split(ch).length - 1)
    const tail = before.slice(q + 1)
    // an OPEN quote: no closer after it, and (for symmetric quotes) it is not
    // itself the closer of an earlier pair
    if (!tail.includes(close) && (ch === '[' || quotesBefore % 2 === 0)) { start = q; open = ch }
  }
  if (!open) while (start > 0 && WORD.test(text[start - 1])) start--
  let end = caret
  if (!open) while (end < text.length && WORD.test(text[end])) end++
  const prefix = (open ? text.slice(start + 1, caret) : text.slice(start, caret)).toLowerCase()

  // what precedes the prefix: a dot (Table.col) or a keyword
  let k = start
  while (k > 0 && /\s/.test(text[k - 1])) k--
  let dotTable: SqlTable | undefined
  let afterSource = false
  if (text[k - 1] === '.') {
    const left = text.slice(0, k - 1)
    const m = /(?:"([^"]*)"|\[([^\]]*)\]|`([^`]*)`|([\p{L}_][\p{L}\p{N}_$]*))$/u.exec(left)
    const name = m ? (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').toLowerCase() : ''
    dotTable = tables.find((x) => x.name.toLowerCase() === name || x.id.toLowerCase() === name)
    if (!dotTable) return none
  } else {
    let w = k
    while (w > 0 && WORD.test(text[w - 1])) w--
    const kw = text.slice(w, k).toUpperCase()
    afterSource = kw === 'FROM' || kw === 'JOIN' || kw === 'MANY'
  }
  if (!prefix && !open && !opts.force && !dotTable && !afterSource) return none

  const items: Completion[] = []
  const seen = new Set<string>()
  const add = (c: Completion): void => {
    const key = `${c.kind}:${c.label.toLowerCase()}:${c.table ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    items.push(c)
  }
  const cols = (t: SqlTable): void => {
    for (const c of t.columns) add({ label: c.name, kind: 'column', insert: quoteName(c.name), table: t.name })
  }
  if (dotTable) cols(dotTable)
  else if (afterSource) for (const t of tables) add({ label: t.name, kind: 'table', insert: quoteName(t.name) })
  else {
    const used = referencedTables(text, tables)
    for (const t of used.length ? used : tables) cols(t)
    for (const t of tables) add({ label: t.name, kind: 'table', insert: quoteName(t.name) })
  }
  // starts-with first, then contains; the catalogue's own order within each
  const starts = items.filter((c) => c.label.toLowerCase().startsWith(prefix))
  const within = prefix ? items.filter((c) => !c.label.toLowerCase().startsWith(prefix) && c.label.toLowerCase().includes(prefix)) : []
  const ranked = [...starts, ...within]
  // the best candidate is exactly what is typed: nothing left to offer
  if (!opts.force && !open && ranked.length && ranked[0].insert === text.slice(start, end)) return none
  return { start, end: open ? caret : end, items: ranked.slice(0, max) }
}

export interface SqlLocation {
  /** 1-based */
  line: number
  /** 1-based, in characters */
  col: number
  /** the text of that line, for showing under the message */
  text: string
}

/** Where a 0-based offset falls, as a person counts it. Clamped to the text. */
export function locate(text: string, pos: number): SqlLocation {
  const p = Math.max(0, Math.min(Number.isFinite(pos) ? Math.floor(pos) : 0, text.length))
  const lineStart = text.lastIndexOf('\n', p - 1) + 1
  const nl = text.indexOf('\n', p)
  const lineEnd = nl < 0 ? text.length : nl
  let line = 1
  for (let i = 0; i < lineStart; i++) if (text[i] === '\n') line++
  return { line, col: p - lineStart + 1, text: text.slice(lineStart, lineEnd) }
}
