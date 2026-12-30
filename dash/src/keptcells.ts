// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Cells from an .xlsx file that show Excel's value and not dash's: what they say, and the
// step from Excel's value to dash's formula.
//
// Excel's value is kept where dash cannot work a formula out, and where it can but came to
// something else from a sheet that is a dataset here (xlsxlive.ts). Of the second kind the
// stored value may be the stale one, and kept it would stay so while its inputs change.

import { t } from './i18n.ts'
import type { CanvasSheet, CellOverride, Sheet, TableSheet } from './model.ts'
import { readCell, type Patch } from './store.ts'
import { rowOfRid } from './views.ts'

interface Kept { f?: unknown; v?: unknown; xlsxF?: unknown; xlsxV?: unknown; hereF?: unknown; hereV?: unknown }
// (from a file, so it can be anything at all, also what cannot be made text)
const said = (v: unknown): string => (v === null || v === undefined || v === '' ? t('empty') : typeof v === 'boolean' ? String(v).toUpperCase() : typeof v === 'number' ? String(Number(v.toPrecision(12))) : typeof v === 'object' ? String((v as { code?: unknown }).code instanceof Object ? '?' : (v as { code?: unknown }).code ?? '?') : String(v))
/** The values into a text, all in one go: one of them may itself say "{dash}". */
const fill = (text: string, vars: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, k: string) => vars[k] ?? all)

/** The mark of such a cell and what it says; null for every other cell. `shown`: what a
 *  dataset has in the column, where the correction holds no value of its own. */
export function fromExcel(c: Kept | undefined, shown?: unknown): { cls: string; why: string } | null {
  if (!c || typeof c.xlsxF !== 'string') return null
  if (typeof c.f === 'string') return c.f === c.xlsxF && 'xlsxV' in c ? { cls: ' dg-differs', why: fill(t('Excel had {value} here.'), { value: said(c.xlsxV) }) } : null
  if ('xlsxV' in c && (c.xlsxV ?? null) !== (c.v ?? null)) return null // edited since
  if (canSwitch(c)) return { cls: ' dg-kept', why: fill(t('Excel calculated {excel} here, dash {dash}. Excel’s value was kept and does not change. Right-click to use dash’s formula: {formula}'), { excel: said('xlsxV' in c ? c.xlsxV : shown), dash: said(c.hereV), formula: String(c.hereF) }) }
  if ('hereV' in c) return { cls: ' dg-kept', why: fill(t('Excel calculated {excel} here, dash {dash}. Excel’s value was kept and does not change: {formula}'), { excel: said('xlsxV' in c ? c.xlsxV : shown), dash: said(c.hereV), formula: c.xlsxF }) }
  return { cls: ' dg-kept', why: fill(t('The value Excel calculated. dash does not work this formula out, so it does not change: {formula}'), { formula: c.xlsxF }) }
}
/** does dash have a formula for it? */
export const canSwitch = (c: Kept | undefined): boolean => !!c && c.f === undefined && typeof c.xlsxF === 'string' && typeof c.hereF === 'string' && !('xlsxV' in c && (c.xlsxV ?? null) !== (c.v ?? null))

/** The cells of these that show Excel's value and could show dash's. */
export const switchable = (sheet: Sheet, keys: Iterable<string>): string[] => {
  const cells = (sheet as CanvasSheet | TableSheet).cells as Record<string, Kept> | undefined
  return cells ? [...keys].filter((k) => canSwitch(cells[k])) : []
}
/** what the column has under a correction that holds no value of its own */
const inColumn = (s: TableSheet, key: string): unknown => { const i = key.indexOf(':'); return readCell(s.data[key.slice(0, i)], rowOfRid(s, Number(key.slice(i + 1)))) }
/** From here on dash's formula, which says what Excel had for as long as nobody edits it. */
export function switchPatch(sheet: CanvasSheet | TableSheet, keys: string[]): Patch | null {
  const next: Record<string, CellOverride> = {}
  for (const k of keys) {
    const c = (sheet.cells as Record<string, CellOverride> | undefined)?.[k]
    if (!c || !canSwitch(c)) continue
    const { v, hereF, hereV: _h, xlsxF: _x, xlsxArray: _a, ...rest } = c
    next[k] = { ...rest, f: hereF as string, xlsxF: hereF as string, xlsxV: 'xlsxV' in c ? c.xlsxV : v ?? (sheet.kind === 'table' ? inColumn(sheet, k) : null) }
  }
  if (!Object.keys(next).length) return null
  return sheet.kind === 'canvas' ? { op: 'setCanvasCells', sheet: sheet.id, cells: next } as Patch
    : { op: 'setOverrides', sheet: sheet.id, keys: Object.keys(next), v: Object.values(next) }
}
