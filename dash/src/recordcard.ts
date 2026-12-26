// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE RECORD CARD — Airtable's expanded record, in dash's properties panel.
//
// On a DATASET, Space on a selected row (or the ⤢ button that appears in the
// gutter of the hovered row) hands the panel to one record: every field of the
// row as a labelled, typed editor — hidden columns included and marked, a
// computed column read-only with its formula shown — the row's comments with a
// composer, and previous/next arrows that walk the CURRENT view (sort and
// filter), exactly the rows the reader is looking at, in their order.
//
// IT IS NOT A SECOND EDITOR. Every field commits through `datasetWrite`
// (grid.ts), the function the in-cell editor commits through, so "1,200" in a
// money column, a `reject` rule's refusal sentence and "typing over a formula
// removes it" are one rule spelled once. Each commit is one `runEdit` + `endRun`
// — one undo step per field, exactly one grid entry's worth. A text field
// commits when it is left or on Enter; a DATE field too, never on 'change'
// (Chrome fires one per keystroke that leaves a valid date). Escape CANCELS
// the draft and closes, as the grid editor's Escape does.
//
// IT HOLDS NO RECORD OF ITS OWN. The record is the row under the grid's cursor,
// read fresh on every build: the panel rebuilds on every document and selection
// event (panels.ts), so a card that cached a rid would describe a row the grid
// had moved off. Previous/next MOVE THE GRID'S CURSOR, which is why Escape can
// hand focus straight back to the row's cell — it is already the cursor cell.
//
// UNTRUSTED CONTENT. Column names, values and comments are the document's, so
// every one of them reaches the page through `textContent` or `.value`; element
// ids are minted from positions, never from a column id.

import './recordcard.css'
import { t } from './i18n.ts'
import { formatValue } from './format.ts'
import type { Column, Comment, TableSheet } from './model.ts'
import { readCell, type Store } from './store.ts'
import { datasetEntered, datasetWrite, type Grid } from './grid.ts'
import { hiddenSet } from './rowcol.ts'
import { isDerivedKind } from './kinds.ts'
import { kindEdit, kindName } from './fieldkinds.ts'
import { columnRule, listOptions } from './datavalid.ts'
import {
  addCommentPatch, commentAuthor, newComment, relTime, rowOfRid, sheetComments,
} from './comments.ts'
import type { PanelKit } from './cellprops.ts'
import type { Panels } from './panels.ts'

// --- the pure half: what each field is edited WITH -------------------------
//
// Exported for scripts/test-dash-recordcard.ts, which holds the mapping and the
// write path to the grid's without a browser.

/** The editor a field gets. Computed columns are read, never typed over. */
export type FieldEditor = 'computed' | 'text' | 'number' | 'date' | 'bool' | 'choice' | 'picker'

/**
 * Column → editor.
 *
 * A `list` validation rule makes any column a CHOICE, as it makes the grid draw
 * its in-cell arrow; `enum` (Category) is a choice of the values already in the
 * column. Money and percent are numbers: the column's format prints them, and
 * `coerceForColumn` reads `£1,200` and `15%` back exactly as the grid does.
 */
export function fieldEditor(col: Column): FieldEditor {
  if (typeof col.formula === 'string' && col.formula) return 'computed'
  // A lookup or rollup is computed too. Links and multiple choices are lists:
  // the grid's own picker edits them, and text over one would drop what it held.
  if (isDerivedKind(col.kind)) return 'computed'
  if (col.kind === 'link' || col.kind === 'multi') return 'picker'
  const rule = columnRule(col)
  if (rule && rule.kind === 'list') return 'choice'
  switch (col.type) {
    case 'number': case 'money': case 'percent': return 'number'
    case 'date': return 'date'
    case 'bool': return 'bool'
    case 'enum': return 'choice'
    default: return 'text'
  }
}

/** The values a choice field offers: the rule's list, else the column's own. */
export function choiceOptions(sheet: TableSheet, col: Column, cap = 200): string[] {
  const rule = columnRule(col)
  if (rule && rule.kind === 'list') return listOptions(rule)
  const seen = new Set<string>()
  const n = sheet.rids.reduce((k, [, c]) => k + c, 0)
  for (let r = 0; r < n && seen.size < cap; r++) {
    const v = readCell(sheet.data[col.id], r)
    if (v != null && v !== '') seen.add(String(v))
  }
  return [...seen].sort((a, b) => a.localeCompare(b))
}

/** A value a native date picker can hold: an ISO calendar date, or nothing. */
export const pickableDate = (v: unknown): boolean =>
  v == null || v === '' || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))

export interface RecordField {
  col: Column
  /** position in `sheet.columns` — the only thing an element id is built from */
  index: number
  editor: FieldEditor
  hidden: boolean
  /** true when the cell holds its OWN formula (`cells[key].f`) */
  formula: boolean
  /** the value the GRID displays: a cell formula's result, an override, a computed or stored value */
  value: unknown
  /** what the editor shows: the ENTERED form, or a cell formula's source */
  entered: string
  /** what the grid prints, through the column's format */
  shown: string
}

/**
 * Every field of one record, in column order, hidden ones included.
 *
 * The value is read in the grid's own order (grid.ts, the row paint): a cell
 * formula's result first, then a value override, then the computed column,
 * then the stored vector — so the card can never print a number the grid does
 * not. `formulaValue` is the grid's `cellFormulaValueAt`; without it (no
 * recalc yet) a formula cell falls back to the stored value, as the grid does.
 */
export function recordFields(
  sheet: TableSheet, rid: number, computed?: ReadonlyMap<string, ArrayLike<unknown>>,
  formulaValue?: (rid: number, colId: string) => unknown,
): RecordField[] {
  const row = rowOfRid(sheet, rid)
  if (row < 0) return []
  const hidden = hiddenSet(sheet)
  return sheet.columns.map((col, index) => {
    const editor = fieldEditor(col)
    const comp = computed?.get(col.id)
    const over = sheet.cells?.[`${col.id}:${rid}`]
    const f = typeof over?.f === 'string' && over.f !== '' ? over.f : undefined
    const fv = f !== undefined ? formulaValue?.(rid, col.id) : undefined
    const value = fv !== undefined ? fv
      : editor === 'computed' || col.kind === 'link' ? comp?.[row] ?? null
        : over && 'v' in over ? over.v
          : readCell(sheet.data[col.id], row)
    const entered = f !== undefined ? f : datasetEntered(value, col)
    let shown = ''
    try { shown = formatValue(value, col) } catch { shown = value == null ? '' : String(value) }
    return { col, index, editor, hidden: hidden.has(col.id), formula: f !== undefined, value, entered, shown }
  })
}

/**
 * The input a field is typed into. A date picker only for a plain ISO date: a
 * native date input DROPS any value it cannot parse, so a cell formula's
 * `=…` source or a non-ISO date would render blank in one.
 */
export function inputKind(f: Pick<RecordField, 'editor' | 'formula' | 'value'>): 'date' | 'text' {
  return f.editor === 'date' && !f.formula && pickableDate(f.value) ? 'date' : 'text'
}

/** The comments anchored to any cell of this record. */
export function recordComments(sheet: TableSheet, rid: number): Comment[] {
  return sheetComments(sheet).filter((c) => {
    const a = c.anchor as { kind?: unknown; rid?: unknown }
    return a.kind === 'cell' && a.rid === rid
  })
}

/**
 * The visible row `step` places from `row`, or -1 past either end. `viewRows`
 * is the length of the view's order vector — the rows the reader can see — so
 * a filtered-out row is never landed on and a sort is walked in its order.
 */
export function stepRow(row: number, step: 1 | -1, viewRows: number): number {
  const next = row + step
  return next >= 0 && next < viewRows ? next : -1
}

// --- the DOM half -------------------------------------------------------------

export interface RecordCardHost {
  store: Store
  grid: Grid
  panels: Panels
  kit: PanelKit
  /** the grid's host element (`.dx-grid`), where the row ⤢ is offered */
  gridEl: HTMLElement
}

export interface RecordCard {
  /** Open on the cursor row. False when there is no record there to show. */
  open(): boolean
  close(focusGrid?: boolean): void
  isOpen(): boolean
}

const KEY = 'record'

export function mountRecordCard(host: RecordCardHost): RecordCard {
  const { store, grid, panels, kit } = host

  /** Uncommitted text, by column position, so a rebuild cannot eat a draft. */
  let refusal: { index: number; why: string; typed: string } | null = null
  /**
   * True while the card is being closed by Escape. Escape CANCELS, as it does
   * in the grid's editor (and as the refusal sentence promises): moving focus
   * back to the grid blurs the field, and a blur must not save the draft.
   */
  let discarding = false
  /** Per field of the current build: put the field back to its stored form. */
  let reverts: Array<() => void> = []
  /** Per text/date control of the current build: commit its draft, true when nothing is left refused. */
  const flushers = new WeakMap<HTMLElement, () => boolean>()

  function sheet(): TableSheet | null {
    if (grid.isCanvas) return null
    try { return grid.sheet } catch { return null }
  }

  const viewRows = (s: TableSheet): number =>
    store.order[s.id]?.length ?? s.rids.reduce((k, [, c]) => k + c, 0)

  /** The record under the cursor: its rid, or -1 (the appender, an empty sheet). */
  function cursorRid(s: TableSheet): number {
    const row = grid.sel.cursor.row
    if (row < 0 || row >= viewRows(s)) return -1
    const canon = grid.canonicalRow(row)
    if (canon < 0) return -1
    let i = 0
    for (const [start, count] of s.rids) {
      if (canon < i + count) return start + (canon - i)
      i += count
    }
    return -1
  }

  function isOpen(): boolean { return panels.override() === KEY }

  function close(focusGrid = true): void {
    if (!isOpen()) return
    refusal = null
    discarding = true
    try {
      for (const r of reverts) r()
      reverts = []
      panels.setOverride(null)
      if (focusGrid) grid.focusGrid()
    } finally {
      discarding = false
    }
  }

  function go(step: 1 | -1): void {
    const s = sheet()
    if (!s) return
    const next = stepRow(grid.sel.cursor.row, step, viewRows(s))
    if (next < 0) return
    const a = document.activeElement as HTMLElement | null
    // A draft in the focused field is committed before the record changes —
    // and a refused one keeps the card where it is, with the sentence showing,
    // exactly as the grid's editor will not move off a refused entry.
    const flush = a ? flushers.get(a) : undefined
    if (flush && !flush()) return
    const fi = a?.closest<HTMLElement>('[data-fi]')?.dataset.fi
    const nav = a?.dataset.nav
    refusal = null
    grid.revealCell(next, grid.sel.cursor.col)
    panels.refresh()
    const root = document.querySelector<HTMLElement>('.drc')
    const back = (fi !== undefined && root?.querySelector<HTMLElement>(`[data-fi="${Number(fi)}"] input, [data-fi="${Number(fi)}"] .drc-ctl`))
      || (nav && root?.querySelector<HTMLElement>(`[data-nav="${nav === 'prev' ? 'prev' : 'next'}"]`))
      || root
    back?.focus()
  }

  const owner = {
    key: KEY,
    build(panel: HTMLElement): void {
      const s = sheet()
      const rid = s ? cursorRid(s) : -1
      if (!s || rid < 0) {
        // Off a dataset, or onto the appender: nothing to show. Hand the panel
        // back on the next tick — giving it back from inside its own build
        // would re-enter the render that is running now.
        queueMicrotask(() => { if (isOpen()) close(false) })
        return
      }
      build(panel, s, rid)
    },
  }

  function build(panel: HTMLElement, s: TableSheet, rid: number): void {
    const ro = store.readOnly
    reverts = []
    const row = grid.sel.cursor.row
    const total = viewRows(s)

    const root = document.createElement('section')
    root.className = 'drc'
    root.tabIndex = -1
    root.setAttribute('role', 'region')
    const headId = 'drc-title'
    root.setAttribute('aria-labelledby', headId)
    panel.appendChild(root)

    kit.section(root, t('Record'))

    // the record's own heading: which row of how many, and the arrows
    const bar = document.createElement('div')
    bar.className = 'drc-bar'
    const title = document.createElement('span')
    title.id = headId
    title.className = 'drc-title'
    title.textContent = t('Record {n} of {total}', { n: String(row + 1), total: String(total) })
    const navBtn = (dir: 'prev' | 'next', glyph: string, label: string, disabled: boolean): HTMLButtonElement => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'dp-btn drc-nav'
      b.dataset.nav = dir
      b.textContent = glyph
      b.title = label
      b.setAttribute('aria-label', label)
      b.disabled = disabled
      b.addEventListener('click', () => go(dir === 'prev' ? -1 : 1))
      return b
    }
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'dp-btn drc-nav'
    closeBtn.textContent = '×'
    closeBtn.title = t('Close record (Esc)')
    closeBtn.setAttribute('aria-label', t('Close record (Esc)'))
    closeBtn.addEventListener('click', () => close())
    bar.append(
      title,
      navBtn('prev', '↑', t('Previous record (K)'), row <= 0),
      navBtn('next', '↓', t('Next record (J)'), row >= total - 1),
      closeBtn,
    )
    root.appendChild(bar)

    for (const f of fieldsOf(s, rid)) {
      field(root, s, rid, f, ro)
    }

    comments(root, s, rid, ro)

    root.addEventListener('keydown', (e) => onKey(e))
  }

  const fieldsOf = (s: TableSheet, rid: number): RecordField[] =>
    recordFields(s, rid, grid.computed as ReadonlyMap<string, ArrayLike<unknown>>,
      (r, c) => grid.cellFormulaValueAt(r, c))

  function field(root: HTMLElement, s: TableSheet, rid: number, f: RecordField, ro: boolean): void {
    const label = f.hidden ? t('{name} (hidden)', { name: f.col.name }) : f.col.name
    if (f.editor === 'computed') {
      kit.readonlyRow(root, label, f.shown)
      const r = root.lastElementChild as HTMLElement
      r.dataset.fi = String(f.index)
      r.classList.add('drc-field')
      const v = r.querySelector<HTMLElement>('.dp-value')
      if (v) { v.tabIndex = 0; v.classList.add('drc-ctl') }
      const code = document.createElement('p')
      code.className = 'dp-note drc-formula'
      code.textContent = f.col.formula ? t('Computed: ={formula}', { formula: String(f.col.formula) }) : kindName(f.col.kind) ?? ''
      root.appendChild(code)
      return
    }

    if (f.editor === 'picker') {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'dp-btn drc-ctl drc-pick'
      b.id = `drc-f-${f.index}`
      b.disabled = ro
      b.textContent = f.shown || '—'
      b.addEventListener('click', () => { kindEdit(store, s, f.col, rid, b) })
      kit.row(root, label, b)
      const r = root.lastElementChild as HTMLElement
      r.dataset.fi = String(f.index)
      r.classList.add('drc-field')
      return
    }

    let ctl: HTMLInputElement
    const commit = (typed: string): boolean => {
      const live = sheet()
      if (!live || store.readOnly) return false
      const col = live.columns.find((c) => c.id === f.col.id)
      if (!col) return false
      const w = datasetWrite(live, col, rid, typed)
      if ('refused' in w) {
        refusal = { index: f.index, why: w.refused, typed }
        showRefusal(w.refused)
        return false
      }
      refusal = null
      clearRefusal()
      store.runEdit(w.key, w.patches)
      store.endRun()
      return true
    }

    if (f.editor === 'bool') {
      ctl = kit.check(f.value === true, (v) => { commit(v ? 'TRUE' : 'FALSE') })
    } else {
      ctl = document.createElement('input')
      ctl.type = inputKind(f)
      ctl.spellcheck = false
      ctl.value = f.entered
      if (f.editor === 'number') ctl.inputMode = 'decimal'
      if (f.editor === 'choice') {
        const list = document.createElement('datalist')
        list.id = `drc-list-${f.index}`
        for (const o of choiceOptions(s, f.col)) {
          const opt = document.createElement('option')
          opt.value = o
          list.appendChild(opt)
        }
        root.appendChild(list)
        ctl.setAttribute('list', list.id)
      }
      let base = f.entered
      const input = ctl
      const tryCommit = (): boolean => {
        if (discarding || input.value === base) return true
        // A date picker half typed over (`02/03/` with no year yet) reports
        // '' — committing that would CLEAR the cell. Leave it to be finished.
        if (input.validity?.badInput) return false
        if (commit(input.value)) {
          // The panel does not rebuild under a focused field (panels.ts
          // `editing`), so the field shows the stored value's entered form
          // itself — `1,200` typed reads back as the grid would show it.
          const live = sheet()
          const now = live ? fieldsOf(live, rid)[f.index] : undefined
          base = now?.entered ?? input.value
          input.value = base
          return true
        }
        input.focus()
        return false
      }
      flushers.set(input, tryCommit)
      reverts.push(() => { input.value = base })
      // A DATE commits when it is left (blur) or on Enter, never on 'change':
      // Chrome fires 'change' for every keystroke that leaves a valid date, so
      // typing the year 2027 would write 0002, 0020 and 0202 first — four undo
      // steps and four synced ops for one entry. Text fires 'change' on leave.
      input.addEventListener(input.type === 'date' ? 'blur' : 'change', () => { tryCommit() })
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (tryCommit()) input.select?.() }
      })
    }
    ctl.id = `drc-f-${f.index}`
    ctl.classList.add('drc-ctl')
    ctl.disabled = ro
    kit.row(root, label, ctl)
    const r = root.lastElementChild as HTMLElement
    r.dataset.fi = String(f.index)
    r.classList.add('drc-field')
    if (f.hidden) r.classList.add('drc-hidden')
    // What the grid PRINTS, under the field, whenever the typed form differs:
    // a money column's £1,200, or a cell formula's result next to its source.
    if ((f.editor === 'number' || f.formula) && f.shown && f.shown !== f.entered) {
      const fmt = document.createElement('p')
      fmt.className = 'dp-note drc-shown'
      fmt.id = `drc-shown-${f.index}`
      fmt.textContent = f.shown
      root.appendChild(fmt)
      ctl.setAttribute('aria-describedby', fmt.id)
    }
    const msg = document.createElement('p')
    msg.className = 'dp-note dp-note-warn drc-refuse'
    msg.setAttribute('role', 'alert')
    msg.hidden = true
    root.appendChild(msg)
    function showRefusal(why: string): void {
      msg.textContent = `${why} ${t('Press Esc to cancel.')}`
      msg.hidden = false
      ctl.setAttribute('aria-invalid', 'true')
    }
    function clearRefusal(): void {
      msg.hidden = true
      msg.textContent = ''
      ctl.removeAttribute('aria-invalid')
    }
    if (refusal && refusal.index === f.index) {
      ctl.value = refusal.typed
      showRefusal(refusal.why)
    }
  }

  function comments(root: HTMLElement, s: TableSheet, rid: number, ro: boolean): void {
    kit.section(root, t('Comments'))
    const list = recordComments(s, rid)
    if (!list.length) kit.note(root, t('No comments on this record yet.'))
    for (const c of list) {
      const item = document.createElement('div')
      item.className = 'drc-comment'
      if (c.resolved) item.classList.add('drc-resolved')
      const meta = document.createElement('div')
      meta.className = 'drc-meta'
      const colName = s.columns.find((x) => x.id === (c.anchor as { col?: unknown }).col)?.name ?? ''
      meta.textContent = [c.author || t('Anonymous'), colName, relTime(c.at)].filter(Boolean).join(' · ')
      const body = document.createElement('div')
      body.className = 'drc-text'
      body.textContent = c.text
      item.append(meta, body)
      for (const r of c.replies ?? []) {
        const rep = document.createElement('div')
        rep.className = 'drc-reply'
        rep.textContent = `${r.author || t('Anonymous')}: ${r.text}`
        item.appendChild(rep)
      }
      root.appendChild(item)
    }
    if (ro) return
    const ta = document.createElement('textarea')
    ta.className = 'drc-compose'
    ta.rows = 2
    ta.id = 'drc-compose'
    ta.placeholder = t('Add a comment')
    ta.setAttribute('aria-label', t('Add a comment'))
    root.appendChild(ta)
    const add = document.createElement('button')
    add.type = 'button'
    add.className = 'dp-btn dp-block drc-add'
    add.textContent = t('Comment')
    const send = (): void => {
      const text = ta.value.trim()
      const live = sheet()
      if (!text || !live) { ta.focus(); return }
      // Anchored to the cursor CELL of this record — the anchor the grid's own
      // "Comment" makes, so the thread shows in the grid's marker too. No new
      // anchor kind: an older build would list a row anchor as unknown.
      const vis = live.columns.filter((c) => !hiddenSet(live).has(c.id))
      const col = vis[grid.sel.cursor.col] ?? live.columns[0]
      if (!col) return
      const c = newComment(live, { kind: 'cell', col: col.id, rid }, commentAuthor() || t('Anonymous'),
        text, grid.computed as unknown as Map<string, unknown[]>)
      ta.value = ''
      store.commit(addCommentPatch(live, c))
      panels.refresh()
      document.querySelector<HTMLElement>('.drc-compose')?.focus()
    }
    add.addEventListener('click', send)
    ta.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send() }
    })
    root.appendChild(add)
  }

  function onKey(e: KeyboardEvent): void {
    const tEl = e.target as HTMLElement
    const typing = tEl.tagName === 'TEXTAREA'
      || (tEl.tagName === 'INPUT' && (tEl as HTMLInputElement).type !== 'checkbox')
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    // Alt+↑/↓ walks records from inside a field; bare ↑/↓ and J/K from
    // anywhere else in the card (a text field owns its own arrows and letters).
    const mod = e.metaKey || e.ctrlKey
    if (!mod && (e.altKey || !typing)) {
      const k = e.key
      const dir = k === 'ArrowDown' || (!e.altKey && (k === 'j' || k === 'J')) ? 1
        : k === 'ArrowUp' || (!e.altKey && (k === 'k' || k === 'K')) ? -1 : 0
      if (dir) {
        e.preventDefault()
        e.stopPropagation()
        go(dir)
        return
      }
    }
    // Keys typed in the card are the card's: a bare letter on a button here
    // must not fall through to the grid and start editing the cell behind it.
    if (!mod && e.key.length === 1) e.stopPropagation()
  }

  // --- the ⤢ in the hovered row's gutter -------------------------------------
  //
  // Appended INTO the gutter cell, so it scrolls with the row and a repaint
  // (which rebuilds the rows) simply takes it away. Mousedown is stopped so the
  // gutter's own row-select does not run under it.
  const expand = document.createElement('button')
  expand.type = 'button'
  expand.className = 'drc-expand'
  expand.textContent = '⤢'
  expand.tabIndex = -1
  expand.title = t('Expand record (Space)')
  expand.setAttribute('aria-label', t('Expand record (Space)'))
  expand.addEventListener('mousedown', (e) => { e.stopPropagation(); e.preventDefault() })
  expand.addEventListener('click', (e) => {
    e.stopPropagation()
    const r = Number(expand.closest<HTMLElement>('.dg-row')?.dataset.row)
    if (!Number.isInteger(r)) return
    grid.revealCell(r, grid.sel.cursor.col)
    open()
  })
  const { gridEl } = host
  gridEl.addEventListener('mouseover', (e) => {
    if (!sheet()) { expand.remove(); return }
    const rowEl = (e.target as HTMLElement).closest?.<HTMLElement>('.dg-row[data-rid]')
    const gutter = rowEl?.querySelector<HTMLElement>('.dg-gutter')
    if (gutter && expand.parentElement !== gutter) gutter.appendChild(expand)
  })
  gridEl.addEventListener('mouseleave', () => expand.remove())

  function open(): boolean {
    const s = sheet()
    if (!s || cursorRid(s) < 0) return false
    store.endRun()
    refusal = null
    panels.setOverride(owner)
    panels.reveal(t('Record'))
    document.querySelector<HTMLElement>('.drc')?.focus()
    return true
  }

  return { open, close, isOpen }
}
