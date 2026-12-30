// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT AN ORDINARY WORKBOOK HAS, for the rigs that live random lives.
//
// The tables that they started from were full to the last cell, and had nothing on them. A value typed in an empty cell was lost for months of such lives
// (2026-12-29), until a reader tried an empty cell. So a part of all lives starts with these.

type Any = any
/** what there is; each of them is there in half of the workbooks */
export const ORDINARY = ['empty cells', 'an empty column', 'an empty row at the end', 'a single row', 'a formula column', 'a total row', 'a filter and a sort', 'a hidden column', 'two datasets that link to each other', 'a long text'] as const
export const LONG = `${'A long note, with commas, "quotes" and 12 numbers. '.repeat(40)}\nand a second line`

/** …put into the datasets of this workbook, by chance. `keep`: rows and columns that the rig needs as they are */
export function ordinary(doc: Any, chance: () => number, only?: readonly string[]): string[] {
  const has = ORDINARY.filter((x) => (only ? only.includes(x) : chance() < 0.5)), on = (x: (typeof ORDINARY)[number]): boolean => has.includes(x)
  const tables: Any[] = doc.sheets.filter((s: Any) => s.kind === 'table')
  for (const t of tables) {
    const plain = (d: Any): Any[] => (d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : [...d.v]), rows = (): number => t.rids.reduce((n: number, [, k]: Any) => n + k, 0)
    const each = (f: (v: Any[], c: Any) => Any[]): void => { for (const c of t.columns) if (t.data[c.id]) t.data[c.id] = { enc: 'raw', v: f(plain(t.data[c.id]), c) } }
    if (on('a single row')) { const first = t.rids[0][0]; t.rids = [[first, 1]]; each((v) => v.slice(0, 1)) }
    if (on('empty cells')) each((v) => v.map((x) => (chance() < 0.4 ? null : x)))
    if (on('an empty row at the end')) { const rid = t.nextRid++; t.rids = [...t.rids, [rid, 1]]; each((v) => [...v, null]) }
    const add = (id: string, more: Any, v?: Any[]): void => { if (t.columns.some((c: Any) => c.id === id)) return; t.columns.push({ id, name: id.toUpperCase(), type: 'text', ...more }); if (v) t.data[id] = { enc: 'raw', v } }
    const num = t.columns.find((c: Any) => c.type === 'number' && !c.kind && !c.formula)
    if (on('an empty column')) add('empty', {}, Array(rows()).fill(null))
    if (on('a formula column') && num) add('twice', { type: 'number', formula: `${num.name} * 2` })
    if (on('a long text')) { const c = t.columns.find((x: Any) => x.type === 'text' && !x.kind && !x.formula); if (c && rows()) { const v = plain(t.data[c.id]); v[v.length - 1] = LONG; t.data[c.id] = { enc: 'raw', v } } }
    if (on('a total row') && num) t.totals = { [num.id]: 'sum' }
    if (on('a filter and a sort') || on('a hidden column')) {
      const c = num ?? t.columns[0]
      t.tableViews = [{ id: 'v1', name: 'View', kind: 'grid', ...(on('a filter and a sort') ? { filter: [{ col: c.id, pred: { op: 'greater', v: 1 } }], sort: [{ col: c.id, dir: 'desc' }] } : {}), ...(on('a hidden column') ? { hidden: [t.columns.at(-1).id] } : {}) }]; t.view = 'v1'
    }
  }
  if (on('two datasets that link to each other') && tables.length > 1) {
    const [a, b] = tables, first = (t: Any): number => t.rids[0][0], n = (t: Any): number => t.rids.reduce((n: number, [, k]: Any) => n + k, 0)
    for (const [t, to] of [[a, b], [b, a]]) if (!t.columns.some((c: Any) => c.id === 'other')) { t.columns.push({ id: 'other', name: 'Other', type: 'text', kind: 'link', to: to.id }); t.data.other = { enc: 'raw', v: Array.from({ length: n(t) }, (_, i) => (i ? null : [first(to)])) } }
  }
  return has
}
