// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Named ranges, the half a person touches: the Name Box's grammar, Excel's
// naming rules, "Create from selection", and rename/delete as patches.
//
// The ENGINE half (substitution, scope, shadowing, #REF! on delete) is in
// cellformula.ts's DEFINED NAMES block and is not repeated or changed here.
// This file only decides what a typed word MEANS and which patches follow.
//
// PURE: no DOM. namebox.ts draws; scripts/test-dash-namebox.ts reads this.
//
// WHAT THE NAME BOX DOES WITH ENTER, in Excel's order:
//
//   1. an address or range, optionally sheet-qualified   → select it
//   2. a name the workbook already defines               → select what it names
//   3. a VALID name nobody defined yet                   → define it as the
//                                                          current selection
//   4. anything else                                     → refuse, with why
//
// Step 3 is the one people do not know exists and the one Excel users reach
// for most: select B2:B9, click the Name Box, type `Sales`, Enter. It must not
// fire on a typo of an existing name, which is why lookup (2) comes first and
// is case-insensitive.
//
// THE NAMING RULES ARE EXCEL'S, intersected with what dash's formula scanner
// can read. Excel allows a leading backslash, `?` inside, and any Unicode
// letter. a1.ts's scanner (#1145 owns it) reads `[A-Za-z_][A-Za-z0-9_.]*`, so
// a name spelled `\Rate` or `Umsätze` would be saved and never once consulted
// — exactly the `TAX1` failure validateDefinedName exists to stop. Those are
// refused as `unreachable` with that reason, not silently accepted.

import { REF_ERR, formatRef, isNameLike, mapNames, parseRange, parseRef, qualify, sameSheet } from './a1.ts'
import { validateDefinedName } from './cellformula.ts'
import type { CanvasSheet, DashDoc, DefinedName, TableSheet } from './model.ts'
import type { Patch } from './store.ts'
import { isUnsafeKey } from './sync/crdt.ts'

/** A rectangle of cells, 0-based and normalised (top ≤ bottom, left ≤ right). */
export interface Box { top: number; left: number; bottom: number; right: number }

/** Why a name is refused. Panels localise these (namebox.ts). */
export type NameRule =
  | 'empty' | 'shape' | 'cellshaped' | 'taken'
  | 'long' | 'unreachable' | 'reserved' | 'column'

/** Excel's cap, in characters. */
export const NAME_MAX = 255

// Excel refuses every spelling an R1C1 reference could take — `R`, `C`, `RC`,
// `R1C`, `RC2`, `R1C1` — in either case, because in R1C1 mode they are cells.
const R1C1_RE = /^(?:r\d*c\d*|r\d*|c\d*)$/i
// What Excel itself accepts: a letter, `_` or `\` first; then letters, digits,
// `_`, `.`, `\` and `?`.
const EXCEL_NAME_RE = /^[\p{L}_\\][\p{L}\p{N}_.\\?]*$/u
// Words that cannot be a key in data a collaborator sends: the CRDT refuses
// any op or snapshot naming them (crdt.ts isUnsafeKey) — as the WHOLE key or as
// ANY segment of it, so `Rate.constructor` is refused just like `constructor`.
// A name spelled this way would be one nobody else ever sees, and every
// whole-state snapshot of the replica holding it would be refused too, cells
// and all. So the test is the CRDT's own predicate, not a copy of its list.
// Refused in any case (`Prototype` too), a superset of the CRDT's rule.
const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const unsafe = (n: string): boolean => isUnsafeKey(`names.${n}`) ||
  n.split(/[^A-Za-z0-9_$]+/).some((seg) => RESERVED.has(seg.toLowerCase()))
// Excel refuses TRUE and FALSE as names (any case): a name is looked up before
// the boolean, so defining one would silently change every =TRUE in the book.
const BOOLEAN_RE = /^(?:true|false)$/i

/**
 * Excel's rules, plus the two dash has to add. `self` is the key being renamed,
 * so a rename that only changes case (`sales` → `Sales`) is not "taken".
 */
export function checkName(
  name: string,
  existing?: Record<string, DefinedName>,
  self?: string,
): NameRule | null {
  const n = name.trim()
  if (!n) return 'empty'
  if (n.length > NAME_MAX) return 'long'
  if (parseRef(n) || R1C1_RE.test(n)) return 'cellshaped'
  if (!EXCEL_NAME_RE.test(n)) return 'shape'
  if (!isNameLike(n)) return 'unreachable'
  if (BOOLEAN_RE.test(n) || unsafe(n)) return 'reserved'
  const others = { ...(existing ?? {}) }
  if (self !== undefined) {
    // Saving an entry under its own spelling, or a case change of it, is not
    // a clash — even when a converging peer left a second case-variant behind
    // (sync folds those, but a hand-made file can carry one).
    if (self.toLowerCase() === n.toLowerCase()) return null
    delete others[self]
  }
  const base = validateDefinedName(n, others)
  if (base === 'taken') return 'taken'
  return base
}

/** The key under which `name` is defined, case-insensitively — Excel's lookup. */
export function findName(names: Record<string, DefinedName> | undefined, name: string): string | undefined {
  const exact = name.trim()
  if (names && Object.hasOwn(names, exact)) return exact
  const k = exact.toLowerCase()
  for (const have of Object.keys(names ?? {})) if (have.toLowerCase() === k) return have
  return undefined
}

// --- references -------------------------------------------------------------

/** Split `Sheet1!B2`, `'Q3 pipeline'!B2:C4`; no `!` → no sheet. */
export function splitQualifier(text: string): { sheet?: string; rest: string } | null {
  const s = text.trim()
  if (s.startsWith("'")) {
    const m = /^'((?:[^']|'')+)'!(.*)$/s.exec(s)
    return m ? { sheet: m[1].replace(/''/g, "'"), rest: m[2] } : null
  }
  const bang = s.lastIndexOf('!')
  if (bang < 0) return { rest: s }
  const sheet = s.slice(0, bang)
  return sheet ? { sheet, rest: s.slice(bang + 1) } : null
}

/** `B2`, `$B$2:C4` → a normalised box, or null. */
export function parseBox(text: string): Box | null {
  const r = parseRange(text)
  if (r) {
    return {
      top: Math.min(r.from.row, r.to.row), bottom: Math.max(r.from.row, r.to.row),
      left: Math.min(r.from.col, r.to.col), right: Math.max(r.from.col, r.to.col),
    }
  }
  const c = parseRef(text)
  return c ? { top: c.row, bottom: c.row, left: c.col, right: c.col } : null
}

/**
 * Where a qualified-or-not reference lands: a sheet id and a box. `null` when
 * it is not a plain reference (a formula, a constant, `#REF!`) or names a sheet
 * this workbook does not have.
 */
export function resolveRef(doc: DashDoc, text: string, hereId: string): { sheetId: string; box: Box } | null {
  const raw = text.trim().replace(/^=/, '').trim()
  if (!raw || raw.includes(REF_ERR)) return null
  const q = splitQualifier(raw)
  if (!q) return null
  const box = parseBox(q.rest)
  if (!box) return null
  const sheet = q.sheet === undefined
    ? doc.sheets.find((s) => s.id === hereId)
    : doc.sheets.find((s) => sameSheet(s.name, q.sheet))
  return sheet ? { sheetId: sheet.id, box } : null
}

/** Excel's "refers to" for a selection: absolute, always sheet-qualified. */
export function refText(sheetName: string, box: Box): string {
  const a = formatRef({ row: box.top, col: box.left, absRow: true, absCol: true })
  const single = box.top === box.bottom && box.left === box.right
  const b = formatRef({ row: box.bottom, col: box.right, absRow: true, absCol: true })
  return qualify(sheetName, single ? a : `${a}:${b}`)
}

/** What the Name Box shows: `B2`, or `B2:C4` while a range is selected? Excel
 *  shows the ACTIVE CELL at rest and `3R x 2C` only while dragging. This is the
 *  drag size, for the caller to localise. */
export const boxSize = (b: Box): { rows: number; cols: number } =>
  ({ rows: b.bottom - b.top + 1, cols: b.right - b.left + 1 })

/** The name, if any, whose reference is exactly this box on this sheet —
 *  Excel shows it in the Name Box in place of the address. */
export function nameForBox(doc: DashDoc, sheetId: string, box: Box): string | undefined {
  for (const [k, d] of Object.entries(doc.names ?? {})) {
    if (typeof d?.ref !== 'string' || !isNameLike(k)) continue
    const r = resolveRef(doc, d.ref, sheetId)
    if (r && r.sheetId === sheetId && r.box.top === box.top && r.box.left === box.left &&
      r.box.bottom === box.bottom && r.box.right === box.right) return k
  }
  return undefined
}

// --- the Name Box -----------------------------------------------------------

export type Goto =
  | { kind: 'range'; sheetId: string; box: Box }
  | { kind: 'name'; name: string; sheetId?: string; box?: Box }
  | { kind: 'define'; name: string }
  | { kind: 'bad'; why: NameRule | 'nosheet' | 'notref' }

/** What Enter in the Name Box means. See the file header for the order. */
export function parseGoto(doc: DashDoc, text: string, hereId: string): Goto {
  const raw = text.trim()
  if (!raw) return { kind: 'bad', why: 'empty' }
  const q = splitQualifier(raw)
  if (q && q.sheet !== undefined) {
    const sheet = doc.sheets.find((s) => sameSheet(s.name, q.sheet))
    if (!sheet) return { kind: 'bad', why: 'nosheet' }
    const box = parseBox(q.rest)
    return box ? { kind: 'range', sheetId: sheet.id, box } : { kind: 'bad', why: 'notref' }
  }
  const box = parseBox(raw)
  if (box) return { kind: 'range', sheetId: hereId, box }
  const have = findName(doc.names, raw)
  if (have !== undefined) {
    const d = doc.names![have]
    const at = typeof d?.ref === 'string' ? resolveRef(doc, d.ref, hereId) : null
    return at ? { kind: 'name', name: have, ...at } : { kind: 'name', name: have }
  }
  const why = checkName(raw, doc.names)
  return why ? { kind: 'bad', why } : { kind: 'define', name: raw }
}

// --- patches ----------------------------------------------------------------

/** One patch replacing the name table. Its inverse (store.ts) puts the old
 *  table back, or drops the field if there was none, so undo is exact. */
export function namesPatch(_doc: DashDoc, next: Record<string, DefinedName>): Patch {
  return { op: 'setDocProps', props: { names: next } }
}

/** Define (or redefine) one name. */
export function defineNamePatch(doc: DashDoc, name: string, def: DefinedName): Patch {
  const have = findName(doc.names, name)
  const next: Record<string, DefinedName> = {}
  for (const [k, d] of Object.entries(doc.names ?? {})) next[k === have ? name.trim() : k] = k === have ? def : d
  if (have === undefined) next[name.trim()] = def
  return namesPatch(doc, next)
}

/** Delete a name. Formulas that use it then read `#NAME?` — Excel's answer. */
export function deleteNamePatch(doc: DashDoc, name: string): Patch | null {
  const have = findName(doc.names, name)
  if (have === undefined) return null
  const next = { ...doc.names }
  delete next[have]
  return namesPatch(doc, next)
}

/**
 * Every formula site in the workbook, rewritten by `fix` (null = unchanged),
 * as the patches that own each site — the same three places renameSheetPatches
 * (tabs.ts) walks, so undo restores every formula with the table.
 *
 * `fix` is told the table sheet a site is on, so a rename can leave alone a
 * word that sheet's own COLUMN claims (a column shadows a name there).
 */
function rewriteFormulas(doc: DashDoc, fix: (f: unknown, table?: TableSheet) => string | null): Patch[] {
  const out: Patch[] = []
  for (const s of doc.sheets) {
    if (s.kind === 'canvas') {
      const cells: CanvasSheet['cells'] = {}
      let n = 0
      for (const [k, c] of Object.entries(s.cells)) {
        const f = fix(c?.f)
        if (f !== null) { cells[k] = { ...c, f }; n++ }
      }
      if (n) out.push({ op: 'setCanvasCells', sheet: s.id, cells })
    } else if (s.kind === 'table') {
      const t = s as TableSheet
      for (const c of t.columns) {
        const f = fix(c.formula, t)
        if (f !== null) out.push({ op: 'setColumn', sheet: t.id, col: c.id, patch: { formula: f } })
      }
      const keys: string[] = []
      const v: NonNullable<TableSheet['cells']>[string][] = []
      for (const [k, c] of Object.entries(t.cells ?? {})) {
        const f = fix(c?.f, t)
        if (f !== null) { keys.push(k); v.push({ ...c, f }) }
      }
      if (keys.length) out.push({ op: 'setOverrides', sheet: t.id, keys, v })
    }
  }
  return out
}

/**
 * The dataset whose formulas a rename `from` → `to` would change the MEANING
 * of, or undefined. A column shadows a name on its own dataset (cellformula.ts
 * documentNames), so rewriting `Rate*Amount` to `Revenue*Amount` where the
 * dataset has a Revenue column would silently read the column. Excel's rename
 * never changes what a formula computes, so that rename is refused instead.
 */
export function renameClash(doc: DashDoc, from: string, to: string): string | undefined {
  const have = findName(doc.names, from)
  const target = to.trim().toLowerCase()
  if (have === undefined || have.toLowerCase() === target) return undefined
  const lower = have.toLowerCase()
  const claims = (t: TableSheet, w: string) => t.columns.some((c) => c.id.toLowerCase() === w || c.name.toLowerCase() === w)
  for (const s of doc.sheets) {
    if (s.kind !== 'table') continue
    const t = s as TableSheet
    if (!claims(t, target) || claims(t, lower)) continue
    const uses = (f: unknown) => typeof f === 'string' &&
      mapNames(f, (w) => (w.toLowerCase() === lower ? '\u0000' : w)) !== f
    if (t.columns.some((c) => uses(c.formula)) || Object.values(t.cells ?? {}).some((c) => uses(c?.f))) return t.name
  }
  return undefined
}

/**
 * Rename a name and every use of it — Excel's Name Manager behaviour: `=SUM(Sales)`
 * becomes `=SUM(Revenue)` in the same undo step. Other names defined in terms
 * of it follow too. `def` replaces the definition when the edit also changed
 * what it refers to.
 */
export function renameNamePatches(doc: DashDoc, from: string, to: string, def?: DefinedName): Patch[] {
  const have = findName(doc.names, from)
  if (have === undefined || renameClash(doc, from, to) !== undefined) return []
  const target = to.trim()
  const lower = have.toLowerCase()
  const swap = (src: string, table?: TableSheet): string => mapNames(src, (w) => {
    if (w.toLowerCase() !== lower) return w
    if (table?.columns.some((c) => c.id.toLowerCase() === lower || c.name.toLowerCase() === lower)) return w
    return target
  })
  const next: Record<string, DefinedName> = {}
  for (const [k, d] of Object.entries(doc.names ?? {})) {
    const body = k === have ? (def ?? d) : d
    const ref = typeof body?.ref === 'string' && have !== target ? swap(body.ref) : body?.ref
    next[k === have ? target : k] = ref === body?.ref ? body : { ...body, ref }
  }
  const out: Patch[] = [namesPatch(doc, next)]
  if (have !== target) {
    out.push(...rewriteFormulas(doc, (f, table) => {
      if (typeof f !== 'string') return null
      const n = swap(f, table)
      return n === f ? null : n
    }))
  }
  return out
}

/** "Refers to" as the Name Manager shows it: `=Sheet1!$B$2:$C$4`, `=0.2`, `="EUR"`. */
export function refersToText(d: DefinedName | undefined): string {
  if (!d) return ''
  if (typeof d.ref === 'string' && d.ref.trim()) return `=${d.ref.trim()}`
  if (typeof d.v === 'number') return `=${d.v}`
  if (typeof d.v === 'string') return `="${d.v.replace(/"/g, '""')}"`
  return ''
}

/** The inverse: what a typed "refers to" defines. `=0.2` is a constant, `="x"`
 *  a text constant, anything else a reference or formula text. */
export function parseRefersTo(text: string, prev?: DefinedName): DefinedName | null {
  const body = text.trim().replace(/^=/, '').trim()
  if (!body) return null
  const keep: DefinedName = {}
  if (prev && typeof prev.note === 'string') keep.note = prev.note
  // unknown fields a newer build wrote stay (PLATFORM: formats are additive)
  for (const [k, v] of Object.entries(prev ?? {})) if (k !== 'ref' && k !== 'v' && k !== 'note') keep[k] = v
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(body)) return { ...keep, v: Number(body) }
  const str = /^"((?:[^"]|"")*)"$/.exec(body)
  if (str) return { ...keep, v: str[1].replace(/""/g, '"') }
  return { ...keep, ref: body }
}

// --- Create from selection --------------------------------------------------

export interface CreateFrom { top?: boolean; left?: boolean; bottom?: boolean; right?: boolean }

/**
 * Turn a label into a name the way Excel does: blanks and illegal characters
 * become `_`, a leading digit gets a `_` in front, and a label that reads as a
 * cell (`Q1`, `R2C3`) gets a `_` behind so it does not. Characters dash's
 * scanner cannot read (see the header) become `_` too, so the result always
 * works in a formula.
 */
export function labelToName(label: unknown): string | null {
  if (label == null) return null
  let s = String(label).trim()
  if (!s) return null
  s = s.replace(/[^A-Za-z0-9_.]/g, '_')
  if (!/^[A-Za-z_]/.test(s)) s = `_${s}`
  // a segment the CRDT refuses (`x.constructor`) gets a `_` so it is not one
  s = s.split('.').map((seg) => (unsafe(seg) ? `${seg}_` : seg)).join('.')
  if (parseRef(s) || R1C1_RE.test(s) || BOOLEAN_RE.test(s)) s = `${s}_`
  s = s.slice(0, NAME_MAX)
  return checkName(s) === null ? s : null
}

/**
 * Excel's Formulas › Create from Selection. Each label in the chosen edge names
 * the cells beside it, inside the selection. With Top row AND Left column, the
 * top-left corner's label names the interior — Excel's rule.
 *
 * Returns the names to define and the labels that could not become one.
 */
export function createFromSelection(
  sheetName: string, box: Box, valueAt: (row: number, col: number) => unknown, opts: CreateFrom,
): { made: Array<[string, DefinedName]>; skipped: number } {
  const made: Array<[string, DefinedName]> = []
  let skipped = 0
  const inner: Box = {
    top: box.top + (opts.top ? 1 : 0), bottom: box.bottom - (opts.bottom ? 1 : 0),
    left: box.left + (opts.left ? 1 : 0), right: box.right - (opts.right ? 1 : 0),
  }
  if (inner.top > inner.bottom || inner.left > inner.right) return { made, skipped }
  const add = (label: unknown, b: Box) => {
    const name = labelToName(label)
    if (!name) { skipped++; return }
    made.push([name, { ref: refText(sheetName, b) }])
  }
  if (opts.top) for (let c = inner.left; c <= inner.right; c++) add(valueAt(box.top, c), { ...inner, left: c, right: c })
  if (opts.bottom) for (let c = inner.left; c <= inner.right; c++) add(valueAt(box.bottom, c), { ...inner, left: c, right: c })
  if (opts.left) for (let r = inner.top; r <= inner.bottom; r++) add(valueAt(r, box.left), { ...inner, top: r, bottom: r })
  if (opts.right) for (let r = inner.top; r <= inner.bottom; r++) add(valueAt(r, box.right), { ...inner, top: r, bottom: r })
  if (opts.top && opts.left) {
    const corner = valueAt(box.top, box.left)
    if (corner != null && String(corner).trim()) add(corner, inner)
  }
  // Two labels that clean to one spelling: the LATER wins, as each one in
  // Excel replaces the definition before it.
  const seen = new Map<string, number>()
  made.forEach(([n], i) => seen.set(n.toLowerCase(), i))
  return { made: made.filter(([n], i) => seen.get(n.toLowerCase()) === i), skipped }
}

/** Fold created names into the table: one patch, replacing same-spelled ones. */
export function createNamesPatch(doc: DashDoc, made: Array<[string, DefinedName]>): Patch | null {
  if (!made.length) return null
  const next: Record<string, DefinedName> = { ...(doc.names ?? {}) }
  for (const [name, def] of made) {
    const have = findName(next, name)
    if (have !== undefined) delete next[have]
    next[name] = def
  }
  return namesPatch(doc, next)
}
