// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ONE calculation of a workbook, for everything that shows it: the grid, the charts, the
// name of the region, copy. Each used to work the whole workbook out for itself.
//
// A document is changed in place, so it cannot say that it changed: whoever changes one that
// is on screen says so (`docChanged`, store.ts). A document nobody has said that of is a
// copy somebody made to read once, and nothing is kept for it.
//
// AFTER AN EDIT OF CELLS ONLY WHAT HANGS ON THEM IS WORKED OUT, where that is certain to give what working out all of it
// gives (cellformula.ts `Kept`). Everything else a formula can read is listed below, and a change of any of it is a
// calculation from nothing. DECISIONS 2026-12-25; scripts/test-dash-calc.ts holds the lists to the format.

import { renameSheetRefs } from './a1.ts'
import { sheetNames, shiftReader } from './addresses.ts'
import { recalcWorkbook, sameCell, workbookSources, type CellRecalc, type Kept, type Moved, type SheetSource, type Was } from './cellformula.ts'
import { docChanged, editionOf, sinceLast } from './edition.ts'
import { viewerKey } from './format.ts'
import { VOLATILE } from './formula.ts'
import { linkedColumns } from './linkedcols.ts'
import type { CanvasSheet, DashDoc, DefinedName, TableSheet } from './model.ts'
import { filteredOut } from './sheetfilter.ts'

export { cellsOnly, docChanged, editionOf, NOT_READ, READ } from './edition.ts'
export type Calculated = Map<string, CellRecalc>

/** a number for what is hidden by a filter: the same one for the same reading of it (sheetfilter.ts) */
const seen = new WeakMap<object, number>()
let seenLast = 0
const same = (o: object): number => { let n = seen.get(o); if (!n) seen.set(o, n = ++seenLast); return n }
/** What is read beside the cells, as it stands: another one is seen, whoever changed it and whatever they said. */
const frame = (doc: DashDoc): string => JSON.stringify([viewerKey(), doc.names, doc.sheets.map((s) => {
  const x = s as unknown as Record<string, unknown>
  return [s.id, s.name, s.kind, x.merges, x.rowOutline, x.placed, x.columns, x.rids, s.kind === 'canvas' ? same(filteredOut(s as CanvasSheet)) : 0]
})])

interface Held { edition: number; viewer: string; now: string | undefined; all: Calculated; kept?: Kept; sources: SheetSource[]; frame: string; called: Called }
const held = new WeakMap<object, Held>()
const NOTHING: Called = { names: {}, sheets: [] }
/** So long as all of it takes no longer than this, all of it is worked out: nothing is gained, and it needs no trust. */
const WORTH_MS = 12
export const tune = { worth: WORTH_MS, /** how often each was done, for the rigs */ some: 0, carried: 0, all: 0 }

/** Does a calculated column of a dataset read the time? Those are worked out with the rest only. */
const timedColumns = (doc: DashDoc): boolean => doc.sheets.some((s) => s.kind === 'table' && (s as TableSheet).columns.some((c) => typeof c.formula === 'string' && [...VOLATILE].some((v) => !v.startsWith('RAND') && c.formula!.toUpperCase().includes(v))))

/** The whole workbook from nothing. What print, export and opening use. */
export const calculateAll = (doc: DashDoc): Calculated => recalcWorkbook(workbookSources(doc, linkedColumns(doc)), doc.modified)

/** What the names are, and the sheets. */
interface Called { names: Record<string, DefinedName>; sheets: Array<{ id: string; name: string }> }
const calledNow = (doc: DashDoc): Called => ({ names: structuredClone(doc.names ?? {}), sheets: doc.sheets.map(({ id, name }) => ({ id, name })) })
/** more of them than this, and every formula is taken to say one */
const MANY = 40
/** and after more moves of rows than this, each of which is asked of every formula, all of it is less work */
const MOVES = 8
/** From the calculation before to this one (cellformula.ts `Was`). */
function since(kept: Kept, was: Called, doc: DashDoc, moves: readonly Moved[]): Was {
  const low = (x: unknown): string => String(x).toLowerCase(), quoted = (x: string): string => x.split("'").join("''")
  const first = (l: Called['sheets']): Map<string, string> => new Map(l.map((s): [string, string] => [low(s.name), s.id]).reverse())
  const a = first(was.sheets), b = first(doc.sheets), words = new Set<string>(), gone = new Set<string>(), come = new Set<string>()
  // a sheet that has a new name, which none had, and whose old one none has: its formulas are known. Any other: `words`
  const renamed: Array<{ from: string; to: string }> = []
  for (const s of doc.sheets) {
    const o = was.sheets.find((x) => x.id === s.id)
    if (!o || low(o.name) === low(s.name) || a.get(low(o.name)) !== s.id || b.has(low(o.name)) || a.has(low(s.name)) || b.get(low(s.name)) !== s.id) continue
    renamed.push({ from: o.name, to: s.name }); gone.add(quoted(low(o.name))); come.add(quoted(low(s.name)))
  }
  for (const n of [...a.keys(), ...b.keys()]) { const q = quoted(n); if (a.get(n) !== b.get(n) && !gone.has(q) && !come.has(q)) words.add(q) }
  const says = (src: string, l: ReadonlySet<string>): boolean => {
    if (!l.size) return false
    if (l.size > MANY) return true
    const t = src.toLowerCase()
    for (const w of l) if (t.includes(w)) return true
    return false
  }
  const steps = moves.map((m) => shiftReader(m.sheet, m.axis, m.at, m.count, sheetNames(was.sheets)))
  const moved = (src: string, sheet: string): string => {
    const t = steps.reduce((x, m) => m.text(x, sheet), src)
    return says(t, gone) ? renamed.reduce((x, r) => renameSheetRefs(x, r.from, r.to), t) : t
  }
  // (a formula that said a new name before it was one, or says one that is gone, reads something else)
  const other = (before: string, after: string): boolean => says(before, words) || says(after, words) || says(before, come) || says(after, gone)
  const names = doc.names ?? {}, rest = (d: DefinedName | undefined): string => JSON.stringify(d && { ...d, ref: '' }) ?? ''
  let late = Object.keys({ ...was.names, ...names }).filter((n) => {
    const o = was.names[n], d = names[n], x = String(o?.ref), y = String(d?.ref)
    // (what `Sales[Amount]` stands for is not in its text)
    return !o || !d || y.includes('[') || rest(o) !== rest(d) || moved(x, '') !== y || other(x, y)
  })
  // (and a name may be made of names)
  while (late.length) {
    for (const n of late) words.add(low(n))
    late = Object.entries(names).filter(([n, d]) => !words.has(low(n)) && says(String(d?.ref), words)).map(([n]) => n)
  }
  return { kept, moves, moved, other }
}
/** a defined name may stand for `ROW()`: no formula says so */
const PLACE_IN_NAMES = /ROW|COLUMN|SUBTOTAL|AGGREGATE|\bSHEET\s*\(|ISFORMULA|INDIRECT|OFFSET/i

/** All of it; `was`: but for what is certain to be what it was. */
function afresh(doc: DashDoc, edition: number, was?: Was): Calculated {
  const t = performance.now(), sources = workbookSources(doc, linkedColumns(doc)), keep: { kept?: Kept; was?: Was; carried?: boolean } = { was }
  const all = recalcWorkbook(sources, doc.modified, keep), took = performance.now() - t
  if (keep.carried) tune.carried++; else tune.all++
  // (what is kept is a lot of memory: not for a workbook that is quick as it is)
  if (edition) {
    const kept = (keep.carried || took > tune.worth || checking()) && !timedColumns(doc) ? keep.kept : undefined
    held.set(doc, { edition, viewer: viewerKey(), now: doc.modified, all, kept, sources: kept ? sources : [], frame: kept ? frame(doc) : '', called: kept ? calledNow(doc) : NOTHING })
  }
  if (keep.carried && checking()) agree(doc, all)
  return all
}

/** The cells that are others than when this was worked out, by the position of their sheet; null when it cannot tell. */
function changesOf(doc: DashDoc, h: Held): Map<number, string[]> | null {
  const out = new Map<number, string[]>()
  for (const [i, s] of doc.sheets.entries()) {
    if (s.kind !== 'canvas') continue
    const l = h.sources[i].source.renew?.(s as CanvasSheet)
    if (!l) return null
    if (l.length) out.set(i, l)
  }
  return out
}

/** In the rigs: every workbook is worked out in part, however small, and what comes out is held against all of it. */
const checking = (): boolean => (globalThis as { bentoCalcCheck?: unknown }).bentoCalcCheck === true
function agree(doc: DashDoc, got: Calculated): void {
  const bad = [...calculateAll(doc)].flatMap(([id, r]) => different(got.get(id), r).map((k) => `${id} ${k}`))
  if (bad.length) { console.error('[bento-calc] results that were not right:', bad.slice(0, 20).join(', ')); throw new Error(`[bento-calc] results that were not right: ${bad.slice(0, 20).join(', ')}`) }
}

/** The workbook worked out, once per change. Not to be written to. */
export function calculated(doc: DashDoc): Calculated {
  const edition = editionOf(doc), h = held.get(doc)
  if (!edition) return calculateAll(doc)
  if (h && h.edition === edition && h.now === doc.modified && h.viewer === viewerKey()) return h.all
  const { cells, moves } = sinceLast(doc), kept = h?.kept
  if (h) h.kept = undefined // (whatever happens from here on, half of it is not used again)
  if (h && kept && cells && h.frame === frame(doc)) {
    kept.ready()
    const changes = changesOf(doc, h), all = changes && kept.update(doc.modified, changes)
    if (all) {
      tune.some++
      Object.assign(h, { edition, now: doc.modified, all, kept })
      if (checking()) agree(doc, all)
      return all
    }
    return afresh(doc, edition)
  }
  // (after another way to write numbers, or another time zone, every result may be another)
  return afresh(doc, edition, h && kept && moves.length <= MOVES && h.viewer === viewerKey() && !PLACE_IN_NAMES.test(JSON.stringify(doc.names ?? '')) ? since(kept, h.called, doc, moves) : undefined)
}

/** "Recalculate everything": from nothing, and where the results of before were not the same, by sheet and cell. */
export function recalculate(doc: DashDoc): string[] {
  const was = calculated(doc)
  docChanged(doc) // (whoever keeps something by the number of the edition reads it again)
  const all = afresh(doc, editionOf(doc)), out: string[] = []
  sinceLast(doc)
  for (const [id, r] of all) out.push(...different(was.get(id), r).map((k) => `${id} ${k}`))
  return out
}
const listed = (l: Iterable<unknown> | undefined): string => [...(l ?? [])].map((x) => JSON.stringify(x)).sort().join()
/** where two results for one sheet are not the same */
export function different(a: CellRecalc | undefined, b: CellRecalc): string[] {
  const out: string[] = []
  for (const [k, v] of b.values) if (!a?.values.has(k) || !sameCell(a.values.get(k), v)) out.push(k)
  for (const k of a?.values.keys() ?? []) if (!b.values.has(k)) out.push(k)
  for (const f of ['links', 'sparks', 'arrays'] as const) if (listed(a?.[f]) !== listed(b[f])) out.push(f)
  return out
}
