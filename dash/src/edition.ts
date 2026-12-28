// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// When a document last changed, and whether it was more than cells (calc.ts). By itself, so that the store needs nothing else.

import type { Moved } from './cellformula.ts'
import type { Patch } from './store.ts'

/** What a formula reads of a workbook and of a spreadsheet beside the cells: another one is a calculation from nothing. */
export const READ = { doc: ['names', 'sheets', 'modified', 'rand'], canvas: ['id', 'name', 'kind', 'cells', 'merges', 'rowOutline', 'placed', 'filter', 'filterBy:'] } as const
/** What none reads. A field that is on neither list fails scripts/test-dash-calc.ts. */
export const NOT_READ = {
  doc: ['format', 'version', 'policy', 'refs', 'fits', 'docId', 'title', 'meta', 'measures', 'story', 'chart', 'views', 'theme', 'assets', 'collab', 'blobs', 'readonly', 'template'],
  canvas: ['comments', 'pageSetup', 'cols', 'rows', 'frozen', 'lines', 'colOutline', 'validations', 'cfRule:', 'protectedRanges', 'protect', 'tabColor', 'hidden', 'excelState', 'chart:', 'chartAt:', 'chartData:'],
} as const

const unread = (k: string): boolean => (NOT_READ.canvas as readonly string[]).includes(k.slice(0, k.indexOf(':') + 1) || k)
/** Does this edit change nothing but cells of spreadsheets, and what no formula reads? */
export function cellsOnly(patches: readonly Patch[]): boolean {
  return patches.every((p) => p.op === 'setCanvasCells' || p.op === 'sortCells' || p.op === 'setCanvasSizes' || p.op === 'setComment' || p.op === 'setTitle'
    || (p.op === 'setSheetProps' && [...Object.keys(p.props), ...(p.drop ?? [])].every(unread)))
}

const editions = new WeakMap<object, number>()
/** documents of which something else than cells of a spreadsheet changed since they were last worked out */
const more = new WeakSet<object>()
/** rows and columns that were put in or taken out since, where somebody said so */
const lines = new WeakMap<object, Moved[]>()
let last = 0
/** This document is on screen, and it is not what it was. `cells`: nothing but cells of spreadsheets, and what no formula
 *  reads. Whoever does not know that says nothing. */
export function docChanged(doc: object, cells = false): void { editions.set(doc, ++last); if (!cells) more.add(doc) }
/** Changes whenever the document does; 0 for one nobody watches. */
export const editionOf = (doc: object): number => editions.get(doc) ?? 0
/** Rows or columns of a spreadsheet moved. Only a hint of where to find the results of before: saying nothing costs time. */
export function linesMoved(doc: object, m: Moved): void { const l = lines.get(doc); if (l) l.push(m); else lines.set(doc, [m]) }
/** What changed since this was last asked: only cells? And which lines moved? */
export function sinceLast(doc: object): { cells: boolean; moves: readonly Moved[] } {
  const moves = lines.get(doc) ?? []
  lines.delete(doc)
  return { cells: !more.delete(doc), moves }
}
