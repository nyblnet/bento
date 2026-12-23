// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A written copy holds only words that are still in it.
//
// A text column stores each word once and a number per row (`enc: 'dict'`). When a
// row is deleted or a cell is typed over, the open workbook keeps the word: undo
// and a live session point into that list, and renumbering it under them would
// make cells read another word. So the deleted text stayed in every file, in the
// view-only copy sent to somebody else as much as in one's own.
//
// The list is made again on the copy that is about to be written, never on the
// open workbook. Same words, same order, same format: any build reads it.

import type { ColumnData, DashDoc, TableSheet } from './model.ts'

function usedOnly(d: ColumnData): ColumnData {
  if (d.enc !== 'dict' || !Array.isArray(d.dict) || !Array.isArray(d.idx)) return d
  const n = d.dict.length
  const to = new Int32Array(n).fill(-1)
  let used = 0
  for (const k of d.idx) {
    if (k !== null && typeof k !== 'number') return d // a hand-made file: it still reads, so it is left alone
    if (k !== null && to[k] === -1) { to[k] = 0; used++ }
  }
  if (used === n) return d
  const dict: string[] = []
  for (let k = 0; k < n; k++) if (to[k] === 0) { to[k] = dict.length; dict.push(d.dict[k]) }
  // a number that points at no word (a damaged file) still points at none
  return { ...d, dict, idx: d.idx.map((k) => (k !== null && k >= 0 && k < n && Number.isInteger(k) ? to[k] : k)) }
}

/**
 * The workbook with every text column's word list cut down to what its rows use.
 * Everything that did not change is the same object, so this is cheap to ask for
 * and must be given to something that reads it, not to something that edits it.
 */
export function withUsedWords(doc: DashDoc): DashDoc {
  if (!Array.isArray(doc.sheets)) return doc
  let any = false
  const sheets = doc.sheets.map((s) => {
    if (s.kind !== 'table' || !s.data) return s
    let data: Record<string, ColumnData> | undefined
    for (const [k, d] of Object.entries((s as TableSheet).data)) {
      const c = usedOnly(d)
      if (c !== d) (data ??= { ...(s as TableSheet).data })[k] = c
    }
    if (!data) return s
    any = true
    return { ...s, data }
  })
  return any ? { ...doc, sheets } as DashDoc : doc
}
