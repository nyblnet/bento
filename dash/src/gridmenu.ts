// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The grid's three context menus — cell, row gutter, column header — and the
// popover they are drawn in.
//
// WHY THIS IS ITS OWN FILE. The cell menu used to live in main.ts, and main.ts
// BOOTS ON EVALUATION: a rig cannot import it, so nothing could ever assert
// what a right-click actually produces. Two of this app's menus have shipped
// unreachable (findings 5 and 8) precisely because "the builder returns the
// right items" and "the item appears when a person right-clicks" are different
// facts and only the first one was ever checked. Everything here — the items,
// the wiring that puts them on the DOM handlers, and what each item commits —
// is reachable from a test that mounts a real Grid. `scripts/test-dash-menu.ts`
// is that test, and it drives real `contextmenu` events.
//
// WHAT IS AND IS NOT ON EACH MENU. The three menus are about three different
// things and are deliberately not one menu with three headings:
//
//   CELL — the cell and the block around it. Clipboard, insert/delete on both
//     axes (a cell sits at the crossing of two), Fill down, Clear contents,
//     Paste special, Split into columns, and the conditional formats. This is
//     the long one because a cell is where every gesture in the app converges.
//   ROW GUTTER — a whole row, or every row the selection covers. Clipboard,
//     insert above/below, delete, clear. NO Fill down (a row is not a fill
//     direction — a fill runs down a column), NO conditional formats (dash's
//     rules are per COLUMN; offering them from a row would be a control that
//     silently acted on something else), NO Split into columns (a column op).
//   COLUMN HEADER — a whole column, or every column the selection covers.
//     Clipboard, insert left/right, delete, clear, Split into columns, the
//     conditional formats (which ARE column-scoped, and this is their honest
//     home), and a way back into the sort/filter menu the caret already owns —
//     routed to the SAME function the caret calls, because two implementations
//     of "hide this column" is how the two start to disagree.
//
// The counts come off the SELECTION and are spelled into the labels ("Insert 3
// rows above"), which is Excel's rule and is also the only way the reader can
// tell, before clicking, what the menu thinks it is about.

import { ridOf } from './placedgrid.ts'
import { noteAt, notePatch, noteText, type NoteAt } from './notes.ts'
import { t } from './i18n.ts'
import {
  insertRowsAt, deleteRowsAt, insertColumn, deleteColumn, setHidden,
} from './rowcol.ts'
import { applyPatch, type Store, type Patch } from './store.ts'
import type { Column, ColumnType, DashDoc, TableSheet } from './model.ts'
import { TYPE_LABEL } from './format.ts'
import type { Grid } from './grid.ts'
import { planShift } from './gridshift.ts'
import { unfiltered } from './sheetfilter.ts'
import { colToLetters, parseRef } from './a1.ts'
import { switchPatch, switchable } from './keptcells.ts'
import { contains, normalize } from './select.ts'
import { hiddenAt, planHide, planUnhide } from './outline.ts'
import { freezeGrid, readFrozen } from './rowcol.ts'
import { working } from './working.ts'
import {
  blankCondFmtRule, condFmtPatch, describeCondFmtRule, readCondFmt, readOperand,
} from './condfmtui.ts'

/** The types a new column can be given — the panel's list, in its order. */
const COLUMN_TYPES: ColumnType[] = ['text', 'number', 'money', 'percent', 'date', 'bool', 'enum']

/** Local, because gridmenu.ts must not import main.ts — see the note above. */
function esc(s: string): string {
  // quotes too, so it is safe in an attribute as well as in text
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/**
 * The app-shaped things a menu item needs and this module must not own: a
 * modal dialog, the findings strip, a toast, and the three commands whose
 * implementations are closures over the live app.
 */
export interface MenuHooks {
  askForm(opts: {
    title: string
    fields: Array<{
      key: string; label: string; value?: string; placeholder?: string; mono?: boolean
      options?: Array<readonly [string, string]>
    }>
    hint?: string
    submit?: string
    check?: (values: Record<string, string>) => string | null
  }): Promise<Record<string, string> | null>
  /** the note of the selected cell, to write in it */
  editNote(): void
  /** the amber strip — sentences the reader has to be able to re-read */
  notice(messages: string[]): void
  /** the transient confirmation — "a rule was added", and it is visible on screen */
  toast(message: string): void
  /** ⌘C / ⌘X, through the same path the keyboard takes */
  copy(cut: boolean): void
  /** ⌘V, through the same path the document paste listener takes */
  paste(): void
  pasteSpecial(x: number, y: number): void
  split(): void
  /** open the panel's full rule editor — every kind the engine implements */
  condFmt(): void
  /** the caret menu, from the header's right-click — one implementation, two doors */
  filterMenu(colId: string, x: number, y: number): void
}

/**
 * A menu, anchored at a point.
 *
 * ESCAPE CLOSES IT. It did not, which is finding 13: every other dismissable
 * surface in the app takes Escape, the menu is opened by a gesture that leaves
 * the hand nowhere near the mouse, and a menu that can only be dismissed by
 * clicking somewhere harmless is a menu people click something in by accident.
 * The listener is CAPTURE-phase and removes itself with the popover, so it
 * cannot outlive the thing it closes and cannot swallow an Escape meant for a
 * cell editor that opened afterwards.
 */
export function popover(x: number, y: number, html: string): HTMLElement {
  document.querySelector('.dx-pop')?.remove()
  const el = document.createElement('div')
  el.className = 'dx-pop'
  el.style.left = `${Math.min(x, innerWidth - 260)}px`
  el.style.top = `${Math.min(y, innerHeight - 40)}px`
  el.innerHTML = html
  document.body.appendChild(el)
  // DETACHED MEANS GONE. A menu can leave the document by four routes — an
  // item was clicked, a click landed outside, Escape, or the next `popover`
  // replaced it — and only one of them runs `close`. A listener still holding
  // an Escape for a menu that is no longer on screen SWALLOWS the Escape the
  // reader meant for the cell editor or the help card, which is a worse bug
  // than the one Escape was added to fix. So both listeners stand down the
  // moment the node is detached.
  return dismissable(el) && el
}

/**
 * Give a popover the four ways out, for anything that builds its own element.
 *
 * `filterui.ts` does exactly that — `el.className = 'dx-pop dfx'` — so it took
 * the STYLING of a popover and none of the behaviour, and Escape did nothing on
 * the column menu while working everywhere else. One class name, two builders,
 * one of them with listeners: measured in a browser, not caught by either
 * rig, because each rig only knew about its own menu.
 *
 * Exported so there is one answer rather than a second copy of these listeners.
 */
export function dismissable(el: HTMLElement, escaped?: () => void): true {
  const gone = (): boolean => el.parentElement === null
  const onKey = (e: KeyboardEvent): void => {
    if (gone()) { close(); return }
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    close()
    escaped?.()
  }
  const off = (e: MouseEvent): void => {
    if (gone() || !el.contains(e.target as Node)) close()
  }
  function close(): void {
    el.remove()
    document.removeEventListener('mousedown', off)
    document.removeEventListener('keydown', onKey, true)
  }
  document.addEventListener('keydown', onKey, true)
  // The click that OPENED the menu must not also close it, which is what the
  // zero-delay timeout is for: mousedown is still travelling when this runs.
  setTimeout(() => document.addEventListener('mousedown', off), 0)
  return true
}

const sep = '<div class="dx-pop-sep"></div>'

/**
 * The clipboard verbs, first on every menu.
 *
 * "The menu is also missing Copy, Cut and Paste, which is the other reason
 * people right-click" — finding 8. They go at the TOP because that is where
 * every other application in the world puts them, and a reader scanning for
 * Copy who finds Insert row first concludes this menu is not the one.
 */
const clipboardItems = (): string =>
  `<button data-a="cut">${esc(t('Cut'))}</button>` +
  `<button data-a="copy">${esc(t('Copy'))}</button>` +
  `<button data-a="paste">${esc(t('Paste'))}</button>`

/** True when this item was one of the three above, and it has been handled. */
function runClipboard(a: string | undefined, hooks: MenuHooks): boolean {
  if (a === 'cut') { hooks.copy(true); return true }
  if (a === 'copy') { hooks.copy(false); return true }
  if (a === 'paste') { hooks.paste(); return true }
  return false
}

/**
 * How many rows this menu is about, and where they start — in CANONICAL data
 * positions, which is the only coordinate a structural op accepts.
 *
 * `clicked` is a VIEW row. When it is inside the selection the menu is about
 * the whole selection; when it is not (right-clicking away from a selection)
 * it is about that one row. And under a SORT the selected view rows need not
 * be canonically contiguous — three rows on screen can be rows 2, 7 and 9 of
 * the file — so that case falls back to one row rather than deleting a range
 * the reader never selected. The labels are built from this same answer, so
 * what the menu says is what the menu does.
 */
export function rowSpan(grid: Grid, clicked: number): { at: number; count: number } {
  const one = (): { at: number; count: number } => {
    const at = grid.canonicalRow(clicked)
    return at < 0 ? { at: -1, count: 0 } : { at, count: 1 }
  }
  const b = grid.sel.bounds()
  if (clicked < b.top || clicked > b.bottom) return one()
  const rows: number[] = []
  for (let r = b.top; r <= b.bottom; r++) {
    const c = grid.canonicalRow(r)
    if (c >= 0) rows.push(c)
  }
  if (!rows.length) return one()
  rows.sort((p, q) => p - q)
  const contiguous = rows[rows.length - 1] - rows[0] === rows.length - 1
  return contiguous ? { at: rows[0], count: rows.length } : one()
}

/**
 * The same question for columns. `clicked` is a column ID; the answer is a run
 * of positions in `sheet.columns` — which is NOT the visible index, because a
 * hidden column sits in the first and not the second.
 */
export function colSpan(grid: Grid, clicked: string): { at: number; count: number; ids: string[] } {
  const s = grid.sheet
  const vis = grid.visibleColumns()
  const pos = (id: string): number => s.columns.findIndex((c) => c.id === id)
  const one = (): { at: number; count: number; ids: string[] } => {
    const at = pos(clicked)
    return at < 0 ? { at: -1, count: 0, ids: [] } : { at, count: 1, ids: [clicked] }
  }
  const b = grid.sel.bounds()
  const ci = vis.findIndex((c) => c.id === clicked)
  if (ci < 0 || ci < b.left || ci > b.right) return one()
  const ids = vis.slice(b.left, b.right + 1).map((c) => c.id)
  const at = ids.map(pos).filter((p) => p >= 0).sort((p, q) => p - q)
  if (!at.length) return one()
  const contiguous = at[at.length - 1] - at[0] === at.length - 1
  return contiguous ? { at: at[0], count: at.length, ids } : one()
}

/** "row" / "3 rows" — the noun the labels are built out of. */
const rowsWord = (n: number): string =>
  (n === 1 ? t('row') : t('{n} rows').replace('{n}', String(n)))
const colsWord = (n: number): string =>
  (n === 1 ? t('column') : t('{n} columns').replace('{n}', String(n)))

/** The conditional-format block, which is about a COLUMN wherever it is opened from. */
const condFmtItems = (): string =>
  `<button data-a="cf-gt">${esc(t('Highlight cells greater than…'))}</button>` +
  `<button data-a="cf-dup">${esc(t('Highlight duplicate values'))}</button>` +
  `<button data-a="cf-scale">${esc(t('Colour scale'))}</button>` +
  `<button data-a="cf-bar">${esc(t('Data bars'))}</button>` +
  `<button data-a="cf-more">${esc(t('More conditional formatting…'))}</button>` +
  `<button data-a="cf-off">${esc(t('Remove formatting'))}</button>`

/**
 * The conditional-format items, run. Returns true when `a` was one of them.
 *
 * ONE implementation, reached from the cell menu and the column menu, because
 * these rules are stored per column and a second copy of the writing is how
 * two menus start to disagree about what a rule is.
 */
function runCondFmt(
  a: string | undefined, store: Store, sheet: TableSheet, col: Column | undefined, hooks: MenuHooks,
): boolean {
  if (a === 'cf-more') { hooks.condFmt(); return true }
  if (!col) return a?.startsWith('cf-') ?? false
  if (a === 'cf-gt') {
    // THE ONE EVERYBODY REACHES FOR, one click from where they right-clicked.
    // "Flag anyone over 40 hours" was the task that found this feature
    // unreachable, and routing it through the panel would answer it in three
    // moves. The panel is still there for the other five kinds and for the
    // colours; this is the shortcut, and it writes the same rule object.
    void hooks.askForm({
      title: t('Highlight cells greater than…'),
      fields: [{ key: 'n', label: t('Value'), value: '0' }],
      submit: t('Highlight'),
      check: (v) => (v.n.trim() === '' ? t('A value to compare against.') : null),
    }).then((got) => {
      if (!got) return
      const rule = blankCondFmtRule('cellValue')
      if (rule.kind === 'cellValue') rule.value = readOperand('>', got.n)
      const next = [...readCondFmt(sheet, col.id), rule]
      store.commit(condFmtPatch(sheet, col.id, next) as Patch)
      hooks.toast(describeCondFmtRule(rule))
    })
    return true
  }
  if (a === 'cf-dup') {
    // Job 4's other half, and the same story: implemented, persisted, painted,
    // and unreachable.
    const rule = blankCondFmtRule('duplicates')
    store.commit(condFmtPatch(sheet, col.id, [...readCondFmt(sheet, col.id), rule]) as Patch)
    hooks.toast(describeCondFmtRule(rule))
    return true
  }
  if (a === 'cf-scale' || a === 'cf-bar' || a === 'cf-off') {
    // Conditional formats are DOCUMENT data — they travel with the file — and
    // live in an additive field, so an older build keeps them. The two presets
    // REPLACE the column's rules rather than appending, which is what they have
    // always done: a colour scale is a whole-column treatment and stacking two
    // of them is never what the click meant.
    const rules = a === 'cf-off' ? [] : [blankCondFmtRule(a === 'cf-scale' ? 'colorScale' : 'dataBar')]
    store.commit(condFmtPatch(sheet, col.id, rules) as Patch)
    return true
  }
  return false
}

/**
 * Ask for a name and insert a column at `at`.
 *
 * The dialog is the whole reason the column appender is a click and not a
 * keystroke: a column needs a name before it can hold anything, so there is
 * nothing to type into on the header strip.
 */
function askInsertColumn(store: Store, grid: Grid, at: number, hooks: MenuHooks): void {
  const sheet = grid.sheet
  void hooks.askForm({
    title: t('New column'),
    // THE TYPE IS CHOSEN UP FRONT, as Airtable's add-field dialog does. A
    // name-only dialog made every new column Text and left the reader to find
    // the type chip afterwards to say what the column actually holds.
    fields: [
      { key: 'name', label: t('Column name'), value: t('New column') },
      { key: 'type', label: t('Type'), value: 'text', options: COLUMN_TYPES.map((tp) => [tp, t(TYPE_LABEL[tp])] as const) },
    ],
    submit: t('Insert'),
  }).then((got) => {
    if (!got) return
    const id = `c-${Math.floor(Date.now() % 1e8).toString(36)}`
    const type = (COLUMN_TYPES as string[]).includes(got.type) ? got.type as ColumnType : 'text'
    store.commit([
      ...insertColumn(sheet, at, { id, name: got.name.trim() || t('New column'), type }),
      ...grid.shiftFormulas('col', at, 1),
    ])
  })
}

/** Wire every item's click to the one action it names. */
function onPick(el: HTMLElement, run: (a: string | undefined) => void): void {
  el.querySelectorAll<HTMLElement>('button').forEach((b) => {
    b.onclick = () => { run(b.dataset.a); el.remove() }
  })
}

/** The CELL menu — a cell is the crossing of a row and a column, so it has both. */
export function openCellMenu(
  store: Store, grid: Grid, row: number, ci: number, x: number, y: number, hooks: MenuHooks,
): void {
  const sheet = grid.sheet
  // THE VISIBLE list, not `sheet.columns`. `ci` counts shown columns, so on a
  // sheet with one column hidden the old `sheet.columns[ci]` named — and
  // deleted — the column to its right.
  const col = grid.visibleColumns()[ci]
  const kept = switchable(sheet, keysIn(grid, Object.keys(sheet.cells ?? {}), (k) => { const i = k.indexOf(':'); return [grid.visibleRow(Number(k.slice(i + 1))), grid.visibleColumns().findIndex((c) => c.id === k.slice(0, i))] }))
  // (new remarks here are comments; a note that came with a file or a paste can be changed and taken away)
  const noted: NoteAt | null = col ? { sheet: sheet.id, key: `${col.id}:${ridOf(sheet, grid.canonicalRow(row))}`, table: true } : null, has = noteText(store, noted) !== ''
  const el = popover(x, y,
    clipboardItems() + sep + keptItem(kept.length) +
    (has ? `<button data-a="note">${esc(t('Edit note'))}</button><button data-a="note-del">${esc(t('Delete note'))}</button>${sep}` : '') +
    `<button data-a="irow-above">${esc(t('Insert row above'))}</button>` +
    `<button data-a="irow-below">${esc(t('Insert row below'))}</button>` +
    `<button data-a="drow">${esc(t('Delete row'))}</button>` +
    sep +
    `<button data-a="icol">${esc(t('Insert column'))}</button>` +
    `<button data-a="dcol">${esc(t('Delete column'))}</button>` +
    sep +
    `<button data-a="fill">${esc(t('Fill down'))}</button>` +
    `<button data-a="clear">${esc(t('Clear contents'))}</button>` +
    sep +
    `<button data-a="paste-special">${esc(t('Paste special…'))}</button>` +
    `<button data-a="split">${esc(t('Split into columns…'))}</button>` +
    sep + condFmtItems())
  onPick(el, (a) => {
    if (runClipboard(a, hooks)) return
    if (a === 'note') { hooks.editNote(); return }
    if (a === 'note-del' && noted) { store.commit(notePatch(store, noted, '')); return }
    if (a === 'use-here') { const p = switchPatch(sheet, kept); if (p) store.commit(p); return }
    if (runCondFmt(a, store, sheet, col, hooks)) return
    // `row` is a VISIBLE index and every structural op takes a canonical one.
    // They differ the moment somebody sorts, and passing the wrong one deletes
    // the wrong row — silently, because the view re-sorts over the evidence.
    // Each edit also carries the reference shift for the cell formulas, in the
    // SAME commit: a document where the rows have moved and the formulas have
    // not is a workbook of plausible wrong numbers.
    const at = grid.canonicalRow(row)
    if (a === 'irow-above') insertRows(store, grid, at, 1)
    else if (a === 'irow-below') insertRows(store, grid, at + 1, 1)
    else if (a === 'drow') deleteRows(store, grid, at, 1)
    else if (a === 'icol') {
      askInsertColumn(store, grid, sheet.columns.findIndex((c) => c.id === col?.id) + 1, hooks)
    } else if (a === 'dcol' && col) {
      deleteColumns(store, grid, [col.id])
    } else if (a === 'fill') grid.fillDownSelection()
    else if (a === 'clear') grid.clearSelection()
    else if (a === 'paste-special') hooks.pasteSpecial(x, y)
    else if (a === 'split') hooks.split()
  })
}

/** The ROW gutter menu — about whole rows, and it says how many. */
export function openRowMenu(
  store: Store, grid: Grid, row: number, x: number, y: number, hooks: MenuHooks,
): void {
  const { at, count } = rowSpan(grid, row)
  if (at < 0) return
  const n = rowsWord(count)
  const el = popover(x, y,
    clipboardItems() + sep +
    `<button data-a="above">${esc(t('Insert {n} above').replace('{n}', n))}</button>` +
    `<button data-a="below">${esc(t('Insert {n} below').replace('{n}', n))}</button>` +
    `<button data-a="del">${esc(t('Delete {n}').replace('{n}', n))}</button>` +
    sep +
    `<button data-a="clear">${esc(t('Clear contents'))}</button>`)
  onPick(el, (a) => {
    if (runClipboard(a, hooks)) return
    if (a === 'above') insertRows(store, grid, at, count)
    else if (a === 'below') insertRows(store, grid, at + count, count)
    else if (a === 'del') deleteRows(store, grid, at, count)
    else if (a === 'clear') grid.clearSelection()
  })
}

/** The COLUMN header menu — about whole columns, and it says how many. */
export function openColMenu(
  store: Store, grid: Grid, colId: string, x: number, y: number, hooks: MenuHooks,
): void {
  const sheet = grid.sheet
  const { at, count, ids } = colSpan(grid, colId)
  if (at < 0) return
  const col = sheet.columns.find((c) => c.id === colId)
  const n = colsWord(count)
  const el = popover(x, y,
    clipboardItems() + sep +
    `<button data-a="left">${esc(t('Insert {n} to the left').replace('{n}', n))}</button>` +
    `<button data-a="right">${esc(t('Insert {n} to the right').replace('{n}', n))}</button>` +
    `<button data-a="del">${esc(t('Delete {n}').replace('{n}', n))}</button>` +
    sep +
    `<button data-a="clear">${esc(t('Clear contents'))}</button>` +
    `<button data-a="split">${esc(t('Split into columns…'))}</button>` +
    sep +
    `<button data-a="sort">${esc(t('Sort and filter…'))}</button>` +
    `<button data-a="hide">${esc(t('Hide this column'))}</button>` +
    sep + condFmtItems())
  onPick(el, (a) => {
    if (runClipboard(a, hooks)) return
    if (runCondFmt(a, store, sheet, col, hooks)) return
    if (a === 'left') askInsertColumn(store, grid, at, hooks)
    else if (a === 'right') askInsertColumn(store, grid, at + count, hooks)
    else if (a === 'del') deleteColumns(store, grid, ids)
    else if (a === 'clear') grid.clearSelection()
    else if (a === 'split') hooks.split()
    else if (a === 'sort') hooks.filterMenu(colId, x, y)
    else if (a === 'hide') store.commit(setHidden(sheet, colId, true))
  })
}

/**
 * Insert, with the reference shift and — on a row that follows a run of
 * per-cell formulas — the formula those rows prove repeats (grid.carryFormulas,
 * finding 11). ONE commit, so one ⌘Z puts all three back.
 */
function insertRows(store: Store, grid: Grid, at: number, count: number): void {
  if (at < 0 || count < 1) return
  const sheet = grid.sheet
  const patches = insertRowsAt(sheet, at, count)
  if (!patches.length) return
  const rid = (patches[0] as { rids?: number[] }).rids?.[0]
  // Only for a single row, and only when there is a row ABOVE it to read the
  // pattern from — inserting at the top of the sheet has no preceding run and
  // inserting several rows would need a pattern per row, which is a fill and
  // not an insert.
  const carried = count === 1 && rid !== undefined && at > 0
    ? grid.carryFormulas(rid, at - 1)
    : { patches: [] as Patch[], messages: [] as string[] }
  store.commit([...patches, ...grid.shiftFormulas('row', at, count), ...carried.patches])
  if (carried.messages.length) grid.onNotice?.(carried.messages)
}

function deleteRows(store: Store, grid: Grid, at: number, count: number): void {
  if (at < 0 || count < 1) return
  const sheet = grid.sheet
  store.commit([...deleteRowsAt(sheet, at, count), ...grid.shiftFormulas('row', at, -count)])
}

/**
 * Delete columns, right to left.
 *
 * RIGHT TO LEFT and one at a time, because both `deleteColumn` and
 * `shiftFormulas` are computed against the sheet as it is NOW: computing three
 * deletions up front against one snapshot and applying them in sequence
 * deletes the wrong two columns. Still one commit, so it is one ⌘Z.
 */
function deleteColumns(store: Store, grid: Grid, ids: string[]): void {
  const sheet = grid.sheet
  const order = ids
    .map((id) => ({ id, at: sheet.columns.findIndex((c) => c.id === id) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => b.at - a.at)
  const patches: Patch[] = []
  for (const { id, at } of order) {
    patches.push(...deleteColumn(sheet, id), ...grid.shiftFormulas('col', at, -1))
  }
  if (patches.length) store.commit(patches)
}

/**
 * A SPREADSHEET's menu — cell, row gutter or column letter.
 *
 * Built on gridshift's `planShift`, which moves the cells, sizes, every
 * formula and name in the workbook, and the tables placed on the grid, as ONE
 * patch list — so one commit, one ⌘Z. A cut that would go through a placed
 * table adds or removes a row of the table too, as in Excel; what cannot be
 * done is refused with planShift's reason in the notice strip, never half done.
 *
 * `lines`: only the inserts and deletes, for the Data menu. That is the way in
 * without a right click: on a phone, and from the keyboard.
 *
 * The counts come off the selection (the grid selects what was clicked before
 * this opens), so "Insert 3 rows above" says what it will do. NO hide, no
 * conditional formats and no sort here: a grid has none of them yet, and a
 * menu item that cannot work is the failure this file is organised against.
 */
export function openCanvasMenu(
  store: Store, grid: Grid, where: 'cell' | 'row' | 'col' | 'lines', x: number, y: number, hooks: MenuHooks,
): void {
  const sheet = grid.canvas
  if (!sheet) return
  const b = grid.sel.bounds()
  // each block of rows, and of columns, that is selected: ⌘ adds more than one
  const R = spansOf(grid, 'row'), C = spansOf(grid, 'col')
  const rows = R.reduce((n, [a, z]) => n + z - a + 1, 0), cols = C.reduce((n, [a, z]) => n + z - a + 1, 0)
  const rn = rowsWord(rows)
  const seen = R.flatMap(([a, z]) => unfiltered(sheet, a, z)).reduce((n, [a, z]) => n + z - a + 1, 0) // (what a filter hides is not deleted)
  const cn = colsWord(cols)
  const item = (a: string, label: string): string => `<button data-a="${a}">${esc(label)}</button>`
  const lines = (p: Patch | null): void => { if (p && !store.readOnly) store.commit(p) }
  const rowItems = (both: boolean): string =>
    item('row-above', t('Insert {n} above').replace('{n}', rn)) +
    (both && R.length === 1 ? item('row-below', t('Insert {n} below').replace('{n}', rn)) : '') +
    item('row-del', t('Delete {n}').replace('{n}', rowsWord(seen)))
  const rowHide = item('row-hide', t('Hide {n}').replace('{n}', rn)) + (R.some(([p, q]) => hiddenAt(sheet, 'rows', p, q).length) ? item('row-show', t('Show hidden rows')) : '')
  const colHide = item('col-hide', t('Hide {n}').replace('{n}', cn)) + (C.some(([p, q]) => hiddenAt(sheet, 'cols', p, q).length) ? item('col-show', t('Show hidden columns')) : '')
  const kept = switchable(sheet, keysIn(grid, Object.keys(sheet.cells), (k) => { const r = parseRef(k); return r ? [r.row, r.col] : [-1, -1] }))
  const linkedKeys = keysIn(grid, Object.keys(sheet.cells).filter((k) => sheet.cells[k]?.link !== undefined), (k) => { const r = parseRef(k); return r ? [r.row, r.col] : [-1, -1] })
  const noted = where === 'cell' ? noteAt(store, sheet, grid.sel.cursor.row, grid.sel.cursor.col) : null, has = noteText(store, noted) !== ''
  const fz = readFrozen(sheet as unknown as TableSheet)
  const unfreeze = fz.rows || fz.cols ? item('unfreeze', t('Unfreeze panes')) : ''
  const colItems = (both: boolean): string =>
    item('col-left', t('Insert {n} to the left').replace('{n}', cn)) +
    (both && C.length === 1 ? item('col-right', t('Insert {n} to the right').replace('{n}', cn)) : '') +
    item('col-del', t('Delete {n}').replace('{n}', cn))
  const body = where === 'row'
    ? rowItems(true) + sep + rowHide + sep + item('freeze-rows', t('Freeze rows 1 to {n}').replace('{n}', String(b.bottom + 1))) + unfreeze + sep + item('clear', t('Clear contents'))
    : where === 'col'
      ? colItems(true) + sep + colHide + sep + item('freeze-cols', t('Freeze columns A to {n}').replace('{n}', colToLetters(b.right))) + unfreeze + sep + item('clear', t('Clear contents'))
      : where === 'lines' ? rowItems(true) + rowHide + sep + colItems(true) + colHide + sep + (b.top || b.left ? item('freeze-here', t('Freeze above and left of {cell}').replace('{cell}', `${colToLetters(b.left)}${b.top + 1}`)) : '') + unfreeze
      : keptItem(kept.length) + (linkedKeys.length ? item('unlink', t('Remove link')) + sep : '') + (noted ? item('note', has ? t('Edit note') : t('New note')) + (has ? item('note-del', t('Delete note')) : '') + sep : '') + rowItems(false) + sep + colItems(false) + sep +
        item('fill', t('Fill down')) + item('clear', t('Clear contents')) + sep +
        (b.top || b.left ? item('freeze-here', t('Freeze above and left of {cell}').replace('{cell}', `${colToLetters(b.left)}${b.top + 1}`)) : '') + unfreeze + (b.top || b.left || unfreeze ? sep : '') +
        item('paste-special', t('Paste special…'))
  const el = popover(x, y, (where === 'lines' ? '' : clipboardItems() + sep) + body)
  onPick(el, (a) => {
    if (runClipboard(a, hooks)) return
    if (a === 'note') hooks.editNote()
    else if (a === 'note-del' && noted) store.commit(notePatch(store, noted, ''))
    else if (a === 'unlink') store.commit({ op: 'setCanvasCells', sheet: sheet.id, cells: Object.fromEntries(linkedKeys.map((k) => { const { link: _l, ...rest } = sheet.cells[k]; return [k, Object.keys(rest).length ? rest : null] })) })
    else if (a === 'row-above') shiftGrid(store, sheet.id, 'row', R.map(([p, q]) => [p, q - p + 1]), hooks)
    else if (a === 'row-below') shiftGrid(store, sheet.id, 'row', [[b.bottom + 1, rows]], hooks)
    else if (a === 'row-del') shiftGrid(store, sheet.id, 'row', R.flatMap(([p, q]) => unfiltered(sheet, p, q)).map(([p, q]) => [p, p - q - 1]), hooks) // (not what a filter hides)
    else if (a === 'col-left') shiftGrid(store, sheet.id, 'col', C.map(([p, q]) => [p, q - p + 1]), hooks)
    else if (a === 'col-right') shiftGrid(store, sheet.id, 'col', [[b.right + 1, cols]], hooks)
    else if (a === 'col-del') shiftGrid(store, sheet.id, 'col', C.map(([p, q]) => [p, p - q - 1]), hooks)
    else if (a === 'use-here') lines(switchPatch(sheet, kept))
    else if (a === 'row-hide') lines(planHide(sheet, 'rows', R))
    else if (a === 'col-hide') lines(planHide(sheet, 'cols', C))
    else if (a === 'row-show') lines(planUnhide(sheet, 'rows', R))
    else if (a === 'col-show') lines(planUnhide(sheet, 'cols', C))
    else if (a === 'freeze-rows') lines(freezeGrid(sheet, b.bottom + 1, 0) as Patch)
    else if (a === 'freeze-cols') lines(freezeGrid(sheet, 0, b.right + 1) as Patch)
    else if (a === 'freeze-here') lines(freezeGrid(sheet, b.top, b.left) as Patch)
    else if (a === 'unfreeze') lines(freezeGrid(sheet, 0, 0) as Patch)
    else if (a === 'fill') grid.fillDownSelection()
    else if (a === 'clear') grid.clearSelection()
    else if (a === 'paste-special') hooks.pasteSpecial(x, y)
  })
}

/** the blocks of rows, or of columns, that the selection reaches, in order */
export const spansOf = (grid: Grid, axis: 'row' | 'col'): Array<[number, number]> => {
  const out: Array<[number, number]> = []
  for (const [a, z] of grid.sel.ranges().map((g): [number, number] => { const n = normalize(g); return axis === 'row' ? [n.top, n.bottom] : [n.left, n.right] }).sort((p, q) => p[0] - q[0])) {
    const p = out[out.length - 1]
    if (p && a <= p[1] + 1) p[1] = Math.max(p[1], z); else out.push([a, z])
  }
  return out
}
/** those of `keys` that are selected */
const keysIn = (grid: Grid, keys: string[], at: (k: string) => [number, number]): string[] => {
  const ranges = grid.sel.ranges()
  return keys.filter((k) => { const [r, c] = at(k); return r >= 0 && c >= 0 && ranges.some((g) => contains(g, r, c)) })
}
/** Excel's value was kept in these, and dash has a formula for them (keptcells.ts) */
const keptItem = (n: number): string => (n ? `<button data-a="use-here">${esc(n === 1 ? t('Use dash’s formula here') : t('Use dash’s formulas in {n} cells', { n }))}</button>${sep}` : '')

/** Inserts or deletes on a grid (`where`: at, and how many), committed whole or refused with the reason. */
export function shiftGrid(
  store: Store, sheetId: string, axis: 'row' | 'col', where: Array<[number, number]>, hooks: Pick<MenuHooks, 'notice'>,
): boolean {
  if (store.readOnly) return false
  const go = (): boolean => {
    // from the last one up, so that those above keep their numbers
    const from = [...where].sort((p, q) => q[0] - p[0]), all: Patch[] = [], said: string[] = []
    const doc = from.length > 1 ? structuredClone(store.doc) : store.doc
    for (const [at, count] of from) {
      const plan = planShift(doc, sheetId, axis, at, count)
      if (!plan.ok) { hooks.notice([plan.message]); return false }
      if (from.length > 1) for (const p of plan.patches) applyPatch(doc, structuredClone(p))
      all.push(...plan.patches)
      said.push(...plan.said)
    }
    store.commit(all)
    if (said.length) hooks.notice(said)
    return true
  }
  // everything is worked out again after it (grid.ts `cvRefresh`), which in a sheet of
  // tens of thousands of formulas takes seconds
  if (typeof document === 'undefined' || formulasIn(store.doc) < 20_000) return go()
  void working(where[0][1] > 0 ? t('Inserting and calculating…') : t('Deleting and calculating…'), go)
  return true
}
const formulasIn = (doc: DashDoc): number => {
  let n = 0
  for (const s of doc.sheets) if (s.kind === 'canvas') for (const k in s.cells) if (s.cells[k]?.f !== undefined) n++
  return n
}

/**
 * THE WIRING, and it lives here rather than in main.ts on purpose.
 *
 * A menu nobody hooked up is the failure mode this whole file is organised
 * against, so the hook-up is in the same module as the menus and a rig that
 * calls this function has tested the real path from `contextmenu` to items.
 * main.ts's whole share of these three menus is one call to this.
 */
export function installGridMenus(store: Store, grid: Grid, hooks: MenuHooks): void {
  grid.onContextMenu = (row, ci, x, y) => openCellMenu(store, grid, row, ci, x, y, hooks)
  grid.onRowMenu = (row, x, y) => openRowMenu(store, grid, row, x, y, hooks)
  grid.onColMenu = (colId, x, y) => openColMenu(store, grid, colId, x, y, hooks)
  grid.onCanvasMenu = (where, x, y) => openCanvasMenu(store, grid, where, x, y, hooks)
  // The header's `+`. It appends at the END, which is the only position the
  // control's position on screen could mean.
  grid.onAddColumn = () => {
    if (store.readOnly || grid.isCanvas) return
    askInsertColumn(store, grid, grid.sheet.columns.length, hooks)
  }
}
