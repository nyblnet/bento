// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CELL EDIT HISTORY and SHOW CHANGES — the decisions, with no DOM in them.
// The dialog, the chip and the grid marks are cellhistoryui.ts.
//
// WHAT DASH ACTUALLY KNOWS ABOUT A CELL'S PAST, and nothing more is claimed:
//
//  1. THE LOCAL VERSION TIMELINE (kernel autosave `listVersions`): up to 20
//     whole-workbook snapshots per docId, kept in THIS browser only, written
//     at most once per two minutes of editing (about.ts `rememberVersion`).
//     Diffing one cell across them gives the values it HELD and the time a
//     snapshot first saw each one. That is not the time of the keystroke —
//     two edits inside one two-minute window are one step here, and the
//     dialog says "recorded", never "changed at". It is also not WHO: a
//     snapshot carries no author, and adding one would put a name into a
//     store that is per-browser and unattributed by design.
//
//  2. THE CRDT REGISTER (sync/crdt.ts): every write to a spreadsheet cell's
//     content claims the register `g␟<A1>` on its sheet node, stamped
//     `[lamport, actor]`. So the LAST writer of a cell is known exactly — as
//     an actor id. Actor ids are minted per TAB (session.ts `tabActor`), so
//     the id names a person only while that tab is live and announcing a
//     name through presence. Mapped here: this tab → "you"; a live peer →
//     the name its presence carries; anything else → "someone not here
//     now", which is the honest answer for a reloaded tab, a peer who left,
//     or a register restored from a saved file's `collab.sync`. Lamport
//     clocks are causal order, not time, so no time is derived from them.
//
// Nothing here writes to the document or to the file: the history lives
// where it already lived, and a sealed workbook has no timeline at all —
// `listVersions` returns nothing while the body is sealed, and the UI checks
// `isBodySealed()` before asking (PLATFORM §4).

import { shNode, type Reg } from './sync/crdt.ts'
import { enteredForm } from './cellprops.ts'
import type { CanvasCell } from './model.ts'

/** One stored snapshot, as the kernel's `listVersions` hands it back. */
export interface VersionLike {
  at: number
  json: string
}

/** A cell's CONTENT — what the value register covers, plus the number
 *  format, because the format is part of what was TYPED: `50%` is stored as
 *  0.5 with `0%`, `$300.50` as 300.5 with a currency pattern, `2026-03-04` as
 *  that string with a date pattern. Dropping the format would show history
 *  in a form the formula bar never shows (`0.5`, `'2026-03-04`). Bold, a
 *  colour, alignment are presentation and are not carried. */
export interface CellContent {
  v?: unknown
  f?: string
  format?: string
}

/** One distinct state of a cell across the timeline. */
export interface HistoryEntry {
  /** the first snapshot that recorded this state */
  at: number
  /** null: the cell was empty (or absent) at that point */
  cell: CellContent | null
}

/** The content half of a cell, or null for an empty one. */
export function contentOf(cell: CanvasCell | undefined | null): CellContent | null {
  if (!cell || typeof cell !== 'object') return null
  const out: CellContent = {}
  if (typeof cell.f === 'string' && cell.f !== '') out.f = cell.f
  if (cell.v !== undefined && cell.v !== null && cell.v !== '') out.v = cell.v
  if (out.f === undefined && out.v === undefined) return null
  if (typeof cell.format === 'string' && cell.format !== '') out.format = cell.format
  return out
}

/** A cell's content exactly as the formula bar shows it — the formula
 *  source, or grid.ts's ENTERED form (`50%`, `$300.50`, `2026-03-04`). */
export function shownContent(c: CellContent | null): string {
  if (!c) return ''
  if (c.f !== undefined) return c.f
  return enteredForm(c as CanvasCell)
}

/** Equal content. A formula cell is equal when its FORMULA is — a cached
 *  result that moved because an input moved is not an edit to this cell.
 *  Otherwise the stored value AND its entered form must match: typing `500%`
 *  over a plain 5 keeps v = 5 but is a different entry, while giving 0.5 two
 *  decimals changes how it LOOKS and not what was entered, and is not a step. */
export function sameContent(a: CellContent | null, b: CellContent | null): boolean {
  if (!a || !b) return a === b
  if (a.f !== undefined || b.f !== undefined) return a.f === b.f
  const sameV = Object.is(a.v, b.v) || JSON.stringify(a.v) === JSON.stringify(b.v)
  return sameV && shownContent(a) === shownContent(b)
}

/** The cells map of one spreadsheet in a parsed snapshot, or undefined when
 *  that snapshot has no such spreadsheet. Read defensively: a snapshot is
 *  this app's own JSON, but from an earlier build and an untrusted store. */
function cellsIn(doc: unknown, sheetId: string): Record<string, CanvasCell> | undefined {
  const sheets = (doc as { sheets?: unknown } | null)?.sheets
  if (!Array.isArray(sheets)) return undefined
  for (const s of sheets) {
    if (!s || typeof s !== 'object') continue
    const sh = s as { id?: unknown; kind?: unknown; cells?: unknown }
    if (sh.id !== sheetId || sh.kind !== 'canvas') continue
    return sh.cells && typeof sh.cells === 'object' ? sh.cells as Record<string, CanvasCell> : {}
  }
  return undefined
}

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** Parse once per snapshot — a version is a whole workbook, and the dialog
 *  and the change marks may both ask for the same one. */
export type Parsed = { at: number; doc: unknown }
export function parseVersions(versions: readonly VersionLike[]): Parsed[] {
  const out: Parsed[] = []
  for (const v of versions) {
    if (!v || typeof v.json !== 'string' || typeof v.at !== 'number') continue
    try { out.push({ at: v.at, doc: JSON.parse(v.json) }) } catch { /* unreadable: skipped, never guessed */ }
  }
  return out
}

/**
 * A cell's distinct states across the timeline, OLDEST FIRST. Consecutive
 * snapshots holding the same content collapse into one entry, stamped with
 * the first of them. A snapshot whose workbook has no such sheet (before it
 * was added, or after it was removed) says nothing about the cell and is
 * skipped rather than read as "empty".
 */
export function cellTimeline(versions: readonly VersionLike[] | readonly Parsed[], sheetId: string, addr: string): HistoryEntry[] {
  const parsed: Parsed[] = versions.length && 'json' in versions[0]
    ? parseVersions(versions as readonly VersionLike[])
    : [...versions as readonly Parsed[]]
  parsed.sort((a, b) => a.at - b.at)
  const out: HistoryEntry[] = []
  for (const p of parsed) {
    const cells = cellsIn(p.doc, sheetId)
    if (!cells) continue
    const cell = contentOf(own(cells, addr) ? cells[addr] : undefined)
    const last = out[out.length - 1]
    if (last && sameContent(last.cell, cell)) continue
    out.push({ at: p.at, cell })
  }
  return out
}

/**
 * The values the cell held BEFORE the one it holds now, NEWEST FIRST — what
 * the dialog lists. The newest snapshot usually already holds the current
 * value (autosave caught up); then it is the present, not the past, and is
 * dropped. A leading empty state (the cell before anyone typed in it) is
 * kept: "it was empty" is history too.
 */
export function priorValues(timeline: readonly HistoryEntry[], current: CellContent | null): HistoryEntry[] {
  const list = [...timeline]
  if (list.length && sameContent(list[list.length - 1].cell, current)) list.pop()
  return list.reverse()
}

// --- who last wrote it --------------------------------------------------------

export type Writer =
  | { kind: 'you' }
  | { kind: 'peer'; name: string; color: string }
  /** an actor no live tab answers to: a peer who left, a reloaded tab, a saved register */
  | { kind: 'gone' }

/** The register a spreadsheet cell's content lives in — crdt.ts's `cvKey`,
 *  spelled through the same node helper so it cannot drift. */
export function cellRegister(
  regs: Record<string, Record<string, Reg>> | undefined, sheetId: string, addr: string,
): Reg | undefined {
  const node = regs?.[shNode(sheetId)]
  if (!node || typeof node !== 'object') return undefined
  const key = `g\u001f${addr}`
  if (!own(node, key)) return undefined
  const r = node[key]
  return Array.isArray(r) && typeof r[1] === 'string' ? r : undefined
}

/** Map a register's actor onto a person, if anyone live answers to it. */
export function writerOf(
  reg: Reg | undefined, self: string,
  peers: ReadonlyArray<{ actor: string; name: string; color: string }>,
): Writer | null {
  if (!reg) return null
  const actor = reg[1].split('!')[0] // (a reference in it has followed a cell since: who wrote the rest)
  if (actor === self) return { kind: 'you' }
  const p = peers.find((x) => x.actor === actor)
  if (p) return { kind: 'peer', name: String(p.name || ''), color: String(p.color || '') }
  return { kind: 'gone' }
}

// --- show changes ----------------------------------------------------------------

/**
 * Every spreadsheet cell whose CONTENT differs between a kept version and the
 * workbook now, per sheet id, as A1 keys. Sheets that are new since the
 * version mark every non-empty cell; sheets that were removed have nothing on
 * screen to mark and are not reported. Dataset sheets are not compared (their
 * cells are addressed by row id, not position — deferred).
 */
export function changedCells(
  then: unknown,
  now: { sheets: ReadonlyArray<{ id: string; kind?: string; cells?: Record<string, CanvasCell> }> },
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const s of now.sheets) {
    if (s.kind !== 'canvas') continue
    const before = cellsIn(then, s.id) ?? {}
    const after = s.cells ?? {}
    const keys = new Set<string>()
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = contentOf(own(before, k) ? before[k] : undefined)
      const b = contentOf(own(after, k) ? after[k] : undefined)
      if (!sameContent(a, b)) keys.add(k)
    }
    if (keys.size) out.set(s.id, keys)
  }
  return out
}

/** How many cells a change map marks, across every sheet. */
export function countChanges(m: ReadonlyMap<string, ReadonlySet<string>>): number {
  let n = 0
  for (const s of m.values()) n += s.size
  return n
}
