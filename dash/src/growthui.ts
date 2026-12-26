// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What the screen says when a table on a spreadsheet grows (growth.ts): that it did, with a way out; that it grew over
// something this person wrote; and which cells lie under a table, with a way to see them again.

import { t } from './i18n.ts'
import { Covers, covered, outOfTable, putBelow, type Coerce, type GrownPart, type Wrote } from './growth.ts'
import type { Grid } from './grid.ts'
import type { CanvasCell, TableSheet } from './model.ts'
import { judgePlacements } from './placement.ts'
import type { Store } from './store.ts'

export interface StripNotice { message: string; actions?: Array<{ label: string; run: () => void }> }
export interface GrowthHost {
  store: Store
  grid: Grid
  sync: () => Wrote
  coerce: Coerce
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
  // (the session can be another one after a while: asked each time)
  const wrote: Wrote = { wroteHere: (s, k) => h.sync().wroteHere(s, k), nameOfCell: (s, k) => h.sync().nameOfCell(s, k), cellsNamed: (s) => h.sync().cellsNamed(s), placedBy: (x) => h.sync().placedBy(x) }
  const covers = new Covers(store, wrote, h.coerce, { may: (c, v) => grid.takes(c, v) })
  covers.onTaken = (table, cells) => { grid.editorInto(table.id, cells); h.say(t('The table “{name}” grew over what you had written in {cells}. It belongs to the table now.', { name: table.name, cells: some([...cells.keys()]) }), true) }

  // --- it grew -------------------------------------------------------------
  let timer: ReturnType<typeof setTimeout> | undefined, grown: GrownPart[] = []
  const rows = (id: string): TableSheet['rids'] => store.doc.sheets.find((x): x is TableSheet => x.id === id && x.kind === 'table')?.rids ?? []
  const over = (): void => { clearTimeout(timer); grown = []; h.strip('grown', null); look() }
  grid.onGrown = (parts, sheet, cells) => {
    const was = Object.entries(cells).map(([k, cell]): [string, { cell: CanvasCell | null; made: unknown }] => [wrote.nameOfCell(sheet, k), { cell, made: parts.find((p) => k in p.made)?.made[k] }])
    clearTimeout(timer)
    grown = parts
    h.strip('grown', { message: t('What you wrote below the table “{name}” belongs to it now. New rows: {n}.', { name: parts.map((p) => p.table.name).join(', '), n: parts.reduce((n, p) => n + p.rids.length, 0) }), actions: [{ label: t('Keep it out of the table'), run: () => {
      // (with all that is in these rows by now, from whoever; and if they are not the last ones any more, they stay)
      const at = wrote.cellsNamed(sheet), looks = Object.fromEntries(was.flatMap(([n, c]) => { const k = at(n); return k === null ? [] : [[k, c]] })), l = parts.map((p) => outOfTable(store.doc, sheet, p, looks))
      grown = []
      if (l.every((p) => p !== null)) store.commit(l.flat()); else h.say(t('These rows cannot be taken out of the table any more. Delete them there.'))
      grid.focusGrid()
      look()
    } }] })
    timer = setTimeout(over, HOLD_MS)
  }

  // --- what does not show --------------------------------------------------
  const accepted = (x: TableSheet): number => { const n = (x.placed?.under as unknown); return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0 }
  let shown = ''
  const look = (): void => {
    const sheet = grid.showingId(), l = covered(store.doc, sheet).filter((x) => x.keys.length > accepted(x.table)), is = l.length ? JSON.stringify([sheet, l.map((x) => [x.table.id, x.keys])]) : ''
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
      { label: t('Leave them there'), run: () => { const now = store.doc.sheets.find((s): s is TableSheet => s.id === x.table.id && s.kind === 'table'); if (now?.placed) store.commit({ op: 'setSheetProps', sheet: now.id, props: { placed: { ...now.placed, under: covered(store.doc, sheet).find((q) => q.table.id === now.id)?.keys.length ?? 0 } } }) } },
    ] }) })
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
    if (grown.length && grown.some((p) => !rows(p.table.id).some(([a, n]) => p.rids[0] >= a && p.rids[0] < a + n))) over()
    if (store.fromOthers) queueMicrotask(() => { covers.look(); look() }); else look()
    meet()
  })
  const had = grid.onSheetChange
  grid.onSheetChange = (id) => { had?.(id); look() }
  look()
}
