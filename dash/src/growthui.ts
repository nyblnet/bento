// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What the screen says when a table on a spreadsheet grows (growth.ts): that it did, with a way out; and which cells lie
// under a table, until somebody puts them below it or says that they may lie there.

import { t } from './i18n.ts'
import { covered, nextName, outOfTable, putBelow, type GrownPart } from './growth.ts'
import type { Grid } from './grid.ts'
import type { CanvasCell, TableSheet } from './model.ts'
import { judgePlacements } from './placement.ts'
import type { Store } from './store.ts'

export interface StripNotice { message: string; actions?: Array<{ label: string; run: () => void }> }
/** a name for a cell that stays, wherever its row goes; and where these are now (sync/crdt.ts) */
export interface CellNames { nameOfCell(sheet: string, key: string): string; cellsNamed(sheet: string): (name: string) => string | null }
export interface GrowthHost {
  store: Store
  grid: Grid
  /** (the session can be another one after a while: asked each time) */
  names: () => CellNames
  say(text: string, stands?: boolean): void
  /** the line under the bar; null takes it away, if it is still this one */
  strip(of: string, n: StripNotice | null): void
  /** what the line is about: one of these names, '' for something else, null when there is none */
  showing(): string | null
}

const some = (l: readonly string[]): string => l.slice(0, 5).join(', ') + (l.length > 5 ? ' …' : '')
const HOLD_MS = 12_000

export function installGrowth(h: GrowthHost): void {
  const { store, grid } = h
  // --- it grew -------------------------------------------------------------
  let timer: ReturnType<typeof setTimeout> | undefined, grown: GrownPart[] = []
  /** are its new rows or columns still there? */
  const there = (p: GrownPart): boolean => { const x = store.doc.sheets.find((q): q is TableSheet => q.id === p.table.id && q.kind === 'table'); return !!x && (p.cols.length ? x.columns.some((c) => c.id === p.cols[0].id) : x.rids.some(([a, n]) => p.rids[0] >= a && p.rids[0] < a + n)) }
  const over = (): void => { clearTimeout(timer); grown = []; h.strip('grown', null); look() }
  grid.onGrown = (parts, sheet, cells) => {
    const heads = Object.fromEntries(parts.flatMap((p) => p.cols.flatMap((c) => (p.heads[c.id] ? [[p.heads[c.id].key, { cell: p.heads[c.id].cell, made: c.name }] as const] : []))))
    const was = [...Object.entries(heads).map(([k, x]): [string, { cell: CanvasCell | null; made: unknown }] => [h.names().nameOfCell(sheet, k), x]), ...Object.entries(cells).filter(([k]) => !(k in heads)).map(([k, cell]): [string, { cell: CanvasCell | null; made: unknown }] => [h.names().nameOfCell(sheet, k), { cell, made: parts.find((p) => k in p.made)?.made[k] }])]
    for (const p of parts) {
      for (const c of p.cols) mine.set(c.id, { table: p.table.id, own: !!p.heads[c.id], ...(p.heads[c.id] ? { was: heads[p.heads[c.id].key] } : {}) })
      for (const c of p.table.columns) known.add(c.id)
    }
    clearTimeout(timer)
    grown = parts
    h.strip('grown', { message: parts[0].cols.length ? t('What you wrote beside the table “{name}” is a column of it now: {columns}.', { name: parts[0].table.name, columns: parts[0].cols.map((c) => c.name).join(', ') }) : t('What you wrote below the table “{name}” belongs to it now. New rows: {n}.', { name: parts.map((p) => p.table.name).join(', '), n: parts.reduce((n, p) => n + p.rids.length, 0) }), actions: [{ label: t('Keep it out of the table'), run: () => {
      // (with all that is in these rows by now, from whoever; and if they are not the last ones any more, they stay)
      const at = h.names().cellsNamed(sheet), looks = Object.fromEntries(was.flatMap(([n, c]) => { const k = at(n); return k === null ? [] : [[k, c]] })), l = parts.map((p) => outOfTable(store.doc, sheet, p, looks))
      grown = []
      if (l.every((p) => p !== null)) store.commit(l.flat()); else h.say(parts[0].cols.length ? t('This column cannot be taken out of the table any more. Delete it there.') : t('These rows cannot be taken out of the table any more. Delete them there.'))
      grid.focusGrid()
      look()
    } }] })
    timer = setTimeout(over, HOLD_MS)
  }

  // --- what does not show --------------------------------------------------
  const may = (x: TableSheet, sheet: string): ((key: string) => boolean) => { const l = x.placed?.under as unknown, names = Array.isArray(l) ? new Set(l) : null; return (k) => !!names?.has(h.names().nameOfCell(sheet, k)) }
  grid.nameCell = (sheet, key) => h.names().nameOfCell(sheet, key)
  grid.cellsNamed = (sheet) => h.names().cellsNamed(sheet)
  let shown = ''
  const look = (): void => {
    const sheet = grid.showingId(), l = covered(store.doc, sheet).flatMap((x) => { const ok = may(x.table, sheet), keys = x.keys.filter((k) => !ok(k)); return keys.length ? [{ ...x, keys }] : [] }), is = l.length ? JSON.stringify([sheet, l.map((x) => [x.table.id, x.keys])]) : ''
    // (another message may have taken the place of this one)
    if (is === shown && (!is || h.showing() !== null)) return
    if (is && h.showing() === 'grown') return // (after that one)
    shown = is
    const x = l[0]
    if (!x) { h.strip('under', null); return }
    h.strip('under', { message: t('Cells that do not show, because the table “{name}” lies over them: {cells}.', { name: x.table.name, cells: some(x.keys) }), ...(store.readOnly ? {} : { actions: [
      { label: t('Put them below the table'), run: () => {
        const p = putBelow(store.doc, sheet, x.table.id)
        if (!p) { h.say(t('There is no room below the table for them.')); return }
        store.commit(p.patch)
        if (grid.showingId() === sheet) grid.goTo(p.at.row, p.at.col)
      } },
      { label: t('Leave them there'), run: () => { const now = store.doc.sheets.find((s): s is TableSheet => s.id === x.table.id && s.kind === 'table'); if (now?.placed) store.commit({ op: 'setSheetProps', sheet: now.id, props: { placed: { ...now.placed, under: (covered(store.doc, sheet).find((q) => q.table.id === now.id)?.keys ?? []).slice(0, 2_000).map((k) => h.names().nameOfCell(sheet, k)) } } }) } },
    ] }) })
  }

  // --- two columns of one name, made at the same moment ----------------------
  /** columns that were made here by writing beside a table; `own`: with a name that somebody wrote; `gave`: that has given way once */
  const mine = new Map<string, { table: string; own: boolean; gave?: true; was?: { made: unknown } }>()
  /** columns that were there before (one that gets the same name later is somebody's wish) */
  let known = new Set<string>()
  const twins = (): void => {
    if (!mine.size || store.readOnly) return
    const before = known, same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
    known = new Set([...before, ...[...mine.values()].flatMap((m) => store.doc.sheets.flatMap((s) => (s.id === m.table && s.kind === 'table' ? s.columns.map((c) => c.id) : [])))])
    for (const [id, m] of mine) {
      const x = store.doc.sheets.find((s): s is TableSheet => s.id === m.table && s.kind === 'table'), c = x?.columns.find((q) => q.id === id)
      // (one of the two gives way, the same one whoever looks: the one with the greater id)
      if (!x || !c || !x.columns.some((q) => q.id < id && same(q.name, c.name) && (m.gave || !before.has(q.id)))) continue
      const old = c.name.trim(), others = x.columns.filter((q) => q !== c), taken = new Set(others.map((q) => q.name.trim().toLowerCase()))
      let name = m.own ? old : nextName(others, taken)
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${old} ${n}`
      // (no undo step: nobody asked for it)
      store.commitForGood({ op: 'setColumn', sheet: m.table, col: id, patch: { name } })
      // …and kept out of the table later, it is the heading that it was
      if (m.was) m.was.made = name
      for (const p of grown) p.cols = p.cols.map((q) => (q.id === id ? { ...q, name } : q))
      if (!m.gave) h.say(t('Somebody else added a column “{name}” at the same moment. Yours is “{new}” now.', { name: old, new: name }), true)
      m.gave = true
    }
  }

  // --- two tables that reach each other --------------------------------------
  const apart = (): Map<string, string> => new Map(judgePlacements(store.doc).problems.flatMap(({ id, problem }) => (problem === 'overlap' ? [[id, id] as [string, string]] : [])))
  let met = apart()
  const meet = (): void => {
    const now = apart()
    for (const id of now.keys()) {
      if (met.has(id)) continue
      const b = store.doc.sheets.find((s) => s.id === id)
      if (b) h.say(t('Another table has grown into “{name}”, so “{name}” has a tab of its own now.', { name: b.name }), true)
    }
    met = now
  }

  store.on('doc', () => {
    // (undone: there is nothing to keep out)
    if (grown.length && !grown.every(there)) over()
    look()
    meet()
    if (mine.size) queueMicrotask(twins)
  })
  const had = grid.onSheetChange
  grid.onSheetChange = (id) => { had?.(id); look() }
  look()
}
