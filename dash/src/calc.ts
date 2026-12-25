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

import { recalcWorkbook, sameCell, workbookSources, type CellRecalc, type Kept, type SheetSource } from './cellformula.ts'
import { editionOf, onlyCells } from './edition.ts'
import { viewerKey } from './format.ts'
import { VOLATILE } from './formula.ts'
import { linkedColumns } from './linkedcols.ts'
import type { CanvasSheet, DashDoc, TableSheet } from './model.ts'

export { cellsOnly, docChanged, editionOf, NOT_READ, READ } from './edition.ts'
export type Calculated = Map<string, CellRecalc>

/** What is read beside the cells, as it stands: another one is seen, whoever changed it and whatever they said. */
const frame = (doc: DashDoc): string => JSON.stringify([viewerKey(), doc.names, doc.sheets.map((s) => {
  const x = s as unknown as Record<string, unknown>
  return [s.id, s.name, s.kind, x.merges, x.rowOutline, x.placed, x.columns, x.rids]
})])

interface Held { edition: number; viewer: string; now: string | undefined; all: Calculated; kept?: Kept; sources: SheetSource[]; frame: string }
const held = new WeakMap<object, Held>()
/** So long as all of it takes no longer than this, all of it is worked out: nothing is gained, and it needs no trust. */
const WORTH_MS = 12
export const tune = { worth: WORTH_MS, /** how often each was done, for the rigs */ some: 0, all: 0 }

/** Does a calculated column of a dataset read the time? Those are worked out with the rest only. */
const timedColumns = (doc: DashDoc): boolean => doc.sheets.some((s) => s.kind === 'table' && (s as TableSheet).columns.some((c) => typeof c.formula === 'string' && [...VOLATILE].some((v) => c.formula!.toUpperCase().includes(v))))

/** The whole workbook from nothing. What print, export and opening use. */
export const calculateAll = (doc: DashDoc): Calculated => recalcWorkbook(workbookSources(doc, linkedColumns(doc)), doc.modified)

function afresh(doc: DashDoc, edition: number): Calculated {
  const t = performance.now(), sources = workbookSources(doc, linkedColumns(doc)), keep: { kept?: Kept } = {}
  const all = recalcWorkbook(sources, doc.modified, keep), took = performance.now() - t
  tune.all++
  // (what is kept is a lot of memory: not for a workbook that is quick as it is)
  if (edition) { const kept = (took > tune.worth || checking()) && !timedColumns(doc) ? keep.kept : undefined; held.set(doc, { edition, viewer: viewerKey(), now: doc.modified, all, kept, sources: kept ? sources : [], frame: kept ? frame(doc) : '' }) }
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
  const cells = onlyCells(doc)
  if (h?.kept && cells && h.frame === frame(doc)) {
    const kept = h.kept
    h.kept = undefined // (whatever happens in here, half of it is not used again)
    const changes = changesOf(doc, h), all = changes && kept.update(doc.modified, changes)
    if (all) {
      tune.some++
      Object.assign(h, { edition, now: doc.modified, all, kept })
      if (checking()) agree(doc, all)
      return all
    }
  }
  return afresh(doc, edition)
}

/** "Recalculate everything": from nothing, and where the results of before were not the same, by sheet and cell. */
export function recalculate(doc: DashDoc): string[] {
  const was = calculated(doc), all = afresh(doc, editionOf(doc)), out: string[] = []
  onlyCells(doc)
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
