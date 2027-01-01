// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The view switcher above a table, and the boards it switches to.
//
// docs/dash-unified.md "Views per table" — Airtable's views, on the same rows.
// views.ts is the data layer (lanes, months, the one-cell move patches); this
// file is the only UI for it:
//
//   • THE BAR: the plain grid ("All rows") and every saved view as chips;
//     "New view ▾" makes a grid, kanban or calendar view; the active saved
//     view's ▾ renames or deletes it. A grid view gets "Hide fields", a board
//     its "Stack by" / "Date field" picker.
//   • A SAVED GRID VIEW keeps the grid's own filter and sort (the order-vector
//     machinery in filter.ts / grid.ts, nothing parallel) plus hidden fields.
//     Switching to it restores them; changing a filter or sort while it is up
//     writes them back into the view, as Airtable does — one undoable
//     `setSheetProps`. The plain grid keeps today's behaviour: its filters are
//     viewer state and are never written.
//   • A BOARD (kanban, calendar) is drawn OVER the grid inside `.dx-grid`, so
//     everything that hides the grid (a pivot, the dashboard) hides the board
//     with it. Dragging a card writes the `by` cell through views.ts's
//     `moveCard` / `moveToDay`: one patch, one undo step, one collab op.
//   • GALLERY and FORM boards are drawn by viewcards.ts, on the same board.
//
// WHICH VIEW IS UP is the reader's own (activeview.ts): switching is not an
// edit, does not dirty the file and does not move a collaborator's screen.
//
// UNTRUSTED CONTENT: view names, lane labels and card text come from the file
// or a peer. Every one goes in through `textContent`; nothing is interpolated
// into markup or an attribute.

import './viewbar.css'
import { t, intlLocale } from './i18n.ts'
import { readCell, type Store, type Patch } from './store.ts'
import type { Grid } from './grid.ts'
import type { Column, TableSheet, TableView } from './model.ts'
import { fromFilters } from './filter.ts'
import { formatValue } from './format.ts'
import { insertRowsAt } from './rowcol.ts'
import { mountCards } from './viewcards.ts'
import { defaultCover } from './galleryform.ts'
import { activeView, activeViewId, setActiveView, seedActiveViews, DRAWN_KINDS } from './activeview.ts'
import {
  calendarMonth, dayOf, defaultBy, kanbanLanes, laneOptions, moveCard, moveToDay, newViewId,
  readViews, ridAt, rowOfRid, shownColumns, viewOrder, viewState, writeViews, type Lane,
} from './views.ts'

export interface ViewBarHost {
  store: Store
  grid: Grid
  /** the strip above the grid */
  bar: HTMLElement
  /** `.dx-grid` — the board is drawn inside it */
  gridEl: HTMLElement
}

export interface ViewBar {
  /** True while a board covers the grid: keys must not type into hidden cells. */
  covers(): boolean
  refresh(): void
}

/** Cards drawn per lane / per day before "N more" — the board is not virtualised. */
const LANE_CAP = 200
const DAY_CAP = 4

const KIND_GLYPH: Record<string, string> = { grid: '▦', kanban: '▥', calendar: '▤', gallery: '▣', form: '☰' }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** Same filter and sort, compared as stored JSON. */
const gridKey = (filter: unknown, sort: unknown): string => JSON.stringify([filter ?? [], sort ?? []])
/** A view's filter and sort as the grid would hold them — the checked form, so
 *  a malformed entry in a file never reads as "the reader changed something". */
const viewKey = (s: TableSheet, v: TableView): string => {
  const live = viewState(s, v)
  return gridKey(fromFilters(live.filters), live.sorts)
}

export function mountViewBar(host: ViewBarHost): ViewBar {
  const { store, grid, bar, gridEl } = host
  bar.setAttribute('role', 'toolbar')
  // which view each table opens on is read from the file ONCE, here, before any
  // peer is connected — never again from a collaborator's later write
  seedActiveViews(store.doc.sheets)
  bar.setAttribute('aria-label', t('Views of this table'))
  const board = el('div', 'dxv-board')
  board.hidden = true
  gridEl.append(board)

  /** the sheet the grid's view state was last restored for */
  let lastSheet = ''
  /** the active grid view's filter+sort as last restored or saved — the third
   *  side of the comparison that tells "the reader changed the grid" from "the
   *  document changed the view" (an undo, a collaborator) */
  let synced = ''
  let restoring = false
  /** calendar month on screen, per view id */
  const months = new Map<string, { y: number; m: number }>()

  const table = (): TableSheet | null => {
    if (grid.canvas) return null
    const s = store.doc.sheets.find((x) => x.id === grid.showingId())
    return s && s.kind === 'table' ? s : null
  }
  const getter = (s: TableSheet) => (col: string, row: number): unknown => {
    const comp = s.id === grid.showingId() ? grid.computed.get(col) : undefined
    return comp ? comp[row] : readCell(s.data[col], row)
  }
  const boardKind = (v: TableView | undefined): string =>
    v && DRAWN_KINDS.has(v.kind) && v.kind !== 'grid' ? v.kind : ''

  const commitViews = (s: TableSheet, next: TableView[], extra?: Record<string, unknown>): void => {
    if (store.readOnly) return
    store.commit(writeViews(s, next, extra) as Patch)
  }

  // --- the grid's filter and sort, in and out of a saved grid view ----------

  /** Put the active view's filter and sort onto the grid (or clear them). */
  const restoreGrid = (s: TableSheet): void => {
    const v = activeView(s)
    const grid0 = !boardKind(v)
    restoring = true
    try {
      const live = viewState(s, v && grid0 ? v : undefined)
      grid.setViewState(live.filters, live.sorts)
    } finally { restoring = false }
    synced = v && grid0 ? viewKey(s, v) : ''
    lastSheet = s.id
  }

  /**
   * The grid's view changed. On a saved grid view the reader's filter or sort
   * is written back into it — unless the DOCUMENT changed the view since it was
   * last synced, in which case the document wins and the grid follows it.
   * Deferred a microtask: this can run inside a store event, and a commit from
   * inside one would nest a second `doc` dispatch under the first.
   */
  const onGridView = (): void => {
    if (restoring) return
    queueMicrotask(() => {
      const s = table()
      if (!s || s.id !== lastSheet) return
      const v = activeView(s)
      if (!v || boardKind(v)) return
      const stored = viewKey(s, v)
      if (stored !== synced) { restoreGrid(s); return }
      const filter = fromFilters(grid.filters)
      const sort = grid.sorts.map((k) => ({ col: k.col, dir: k.dir }))
      const now = gridKey(filter, sort)
      if (now === stored || store.readOnly) return
      synced = now
      const next = readViews(s).map((x) => {
        if (x.id !== v.id) return x
        const out: TableView = { ...x }
        if (filter.length) out.filter = filter; else delete out.filter
        if (sort.length) out.sort = sort; else delete out.sort
        return out
      })
      commitViews(s, next)
    })
  }
  const prevView = grid.onViewChange
  grid.onViewChange = (text) => { prevView?.(text); onGridView() }

  const switchTo = (s: TableSheet, id: string): void => {
    setActiveView(s.id, id)
    restoreGrid(s)
    refresh()
  }

  // --- menus ------------------------------------------------------------------

  const closePop = (): void => { document.querySelector('.dx-pop.dxv-pop')?.remove() }
  const openPop = (anchor: HTMLElement, fill: (pop: HTMLElement) => void): void => {
    closePop()
    const pop = el('div', 'dx-pop dxv-pop')
    pop.setAttribute('role', 'menu')
    fill(pop)
    document.body.append(pop)
    const r = anchor.getBoundingClientRect()
    const w = pop.offsetWidth
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`
    pop.style.top = `${r.bottom + 4}px`
    const away = (e: Event): void => {
      if (pop.contains(e.target as Node) || anchor.contains(e.target as Node)) return
      pop.remove()
      document.removeEventListener('mousedown', away, true)
    }
    setTimeout(() => document.addEventListener('mousedown', away, true))
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { pop.remove(); anchor.focus() } })
    pop.querySelector<HTMLElement>('button, input, select')?.focus()
  }
  const item = (pop: HTMLElement, label: string, run: () => void, cls = ''): HTMLButtonElement => {
    const b = el('button', cls, label)
    b.type = 'button'
    b.setAttribute('role', 'menuitem')
    b.addEventListener('click', () => { closePop(); run() })
    pop.append(b)
    return b
  }

  const uniqueName = (s: TableSheet, base: string): string => {
    const names = new Set(readViews(s).map((v) => v.name))
    if (!names.has(base)) return base
    for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`
  }

  const createView = (kind: 'grid' | 'kanban' | 'calendar' | 'gallery' | 'form'): void => {
    const s = table()
    if (!s || store.readOnly) return
    const base = kind === 'grid' ? t('Grid view') : kind === 'kanban' ? t('Kanban') : kind === 'calendar' ? t('Calendar')
      : kind === 'gallery' ? t('Gallery') : t('Form')
    const v: TableView = { id: newViewId(s), name: uniqueName(s, base), kind }
    if (kind === 'gallery') {
      const cover = defaultCover(s)
      if (cover) v.cover = cover
    } else if (kind === 'form') {
      // nothing stored: a form with no `formFields` asks for every stored field
    } else if (kind !== 'grid') {
      const by = defaultBy(s, kind)
      if (by) v.by = by
    } else {
      // A new grid view starts from what the reader is looking at, so "save
      // this filter as a view" is one click: filter, then New view ▸ Grid.
      const filter = fromFilters(grid.filters)
      const sort = grid.sorts.map((k) => ({ col: k.col, dir: k.dir }))
      if (filter.length) v.filter = filter
      if (sort.length) v.sort = sort
    }
    // `view` rides along so a saved file opens on the view its author made last
    commitViews(s, [...readViews(s), v], { view: v.id })
    switchTo(s, v.id)
  }

  const renameView = (v: TableView, chip: HTMLElement): void => {
    const input = el('input', 'dxv-rename')
    input.value = v.name
    input.setAttribute('aria-label', t('View name'))
    chip.replaceWith(input)
    input.focus()
    input.select()
    let done = false
    const finish = (keep: boolean): void => {
      if (done) return
      done = true
      const name = input.value.trim().slice(0, 120)
      input.remove()
      if (keep && name && name !== v.name) {
        const cur = table()
        if (cur) commitViews(cur, readViews(cur).map((x) => (x.id === v.id ? { ...x, name } : x)))
      }
      refresh()
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
      e.stopPropagation()
    })
    input.addEventListener('blur', () => finish(true))
  }

  const deleteView = (s: TableSheet, v: TableView): void => {
    commitViews(s, readViews(s).filter((x) => x.id !== v.id))
    setActiveView(s.id, '')
    restoreGrid(s)
    refresh()
  }

  const setBy = (s: TableSheet, v: TableView, by: string): void => {
    commitViews(s, readViews(s).map((x) => (x.id === v.id ? { ...x, by } : x)))
  }

  const toggleHidden = (s: TableSheet, v: TableView, colId: string, hide: boolean): void => {
    commitViews(s, readViews(s).map((x) => {
      if (x.id !== v.id) return x
      const set = new Set(Array.isArray(x.hidden) ? x.hidden : [])
      if (hide) set.add(colId); else set.delete(colId)
      const out: TableView = { ...x }
      if (set.size) out.hidden = [...set]; else delete out.hidden
      return out
    }))
  }

  // --- the bar ----------------------------------------------------------------

  const drawBar = (s: TableSheet): void => {
    bar.textContent = ''
    const views = readViews(s)
    const active = activeViewId(s)
    const list = el('div', 'dxv-chips')
    const chip = (id: string, label: string, kind: string): HTMLButtonElement => {
      const b = el('button', 'dxv-chip')
      b.type = 'button'
      b.dataset.view = id
      b.setAttribute('aria-pressed', String(id === active))
      if (kind) b.append(el('span', 'dxv-glyph', KIND_GLYPH[kind] ?? KIND_GLYPH.grid))
      b.append(el('span', 'dxv-name', label))
      b.addEventListener('click', () => { if (activeViewId(s) !== id) switchTo(s, id) })
      list.append(b)
      return b
    }
    chip('', t('All rows'), '')
    for (const v of views) {
      const b = chip(v.id, v.name, DRAWN_KINDS.has(v.kind) ? v.kind : 'grid')
      if (store.readOnly) continue
      b.addEventListener('dblclick', () => renameView(v, b))
      if (v.id === active) {
        const more = el('button', 'dxv-more', '▾')
        more.type = 'button'
        more.title = t('View options')
        more.setAttribute('aria-label', t('View options'))
        more.setAttribute('aria-haspopup', 'menu')
        more.addEventListener('click', () => openPop(more, (pop) => {
          item(pop, t('Rename view'), () => {
            const c = bar.querySelector<HTMLElement>(`.dxv-chip[aria-pressed="true"]`)
            if (c) renameView(v, c)
          })
          item(pop, t('Delete view'), () => deleteView(s, v), 'dxv-danger')
        }))
        list.append(more)
      }
    }
    bar.append(list)

    if (!store.readOnly) {
      const add = el('button', 'dxv-new')
      add.type = 'button'
      add.setAttribute('aria-haspopup', 'menu')
      add.append(el('span', '', '＋ ' + t('New view')), el('span', 'dxv-caret', '▾'))
      add.addEventListener('click', () => openPop(add, (pop) => {
        item(pop, `${KIND_GLYPH.grid}  ${t('Grid')}`, () => createView('grid')).dataset.kind = 'grid'
        item(pop, `${KIND_GLYPH.kanban}  ${t('Kanban')}`, () => createView('kanban')).dataset.kind = 'kanban'
        item(pop, `${KIND_GLYPH.calendar}  ${t('Calendar')}`, () => createView('calendar')).dataset.kind = 'calendar'
        item(pop, `${KIND_GLYPH.gallery}  ${t('Gallery')}`, () => createView('gallery')).dataset.kind = 'gallery'
        item(pop, `${KIND_GLYPH.form}  ${t('Form')}`, () => createView('form')).dataset.kind = 'form'
      }))
      bar.append(add)
    }

    const v = activeView(s)
    const kind = boardKind(v)
    const tools = el('div', 'dxv-tools')
    if (v && (kind === 'gallery' || kind === 'form')) cards.tools(s, v, tools)
    if (v && (kind === 'kanban' || kind === 'calendar')) {
      const label = el('label', 'dxv-by')
      label.append(el('span', '', kind === 'calendar' ? t('Date field') : t('Stack by')))
      const sel = el('select', 'dxv-by-sel')
      const fits = (c: Column): boolean => !c.formula && (kind === 'calendar'
        ? c.type === 'date'
        : c.type === 'text' || c.type === 'enum' || c.type === 'bool' || laneOptions(c).length > 0)
      for (const c of s.columns.filter(fits)) {
        const o = el('option', '', c.name)
        o.value = c.id
        sel.append(o)
      }
      sel.value = v.by ?? ''
      sel.disabled = store.readOnly
      sel.addEventListener('change', () => setBy(s, v, sel.value))
      label.append(sel)
      tools.append(label)
    } else if (v && kind !== 'form' && !store.readOnly) {
      // a gallery's "Customize cards" is the same list: the fields cards show
      const n = Array.isArray(v.hidden) ? v.hidden.length : 0
      const hide = el('button', 'dxv-hide', kind === 'gallery' ? t('Customize cards') : n ? t('Hide fields ({n})', { n }) : t('Hide fields'))
      hide.type = 'button'
      hide.setAttribute('aria-haspopup', 'menu')
      hide.addEventListener('click', () => openPop(hide, (pop) => {
        pop.classList.add('dxv-fields')
        const cur = table()
        const cv = cur && activeView(cur)
        if (!cur || !cv) return
        for (const c of cur.columns) {
          const row = el('label', 'dxv-field')
          const box = el('input')
          box.type = 'checkbox'
          box.checked = !(cv.hidden ?? []).includes(c.id)
          box.dataset.col = c.id
          box.addEventListener('change', () => {
            const now = table()
            const nv = now && activeView(now)
            if (now && nv) toggleHidden(now, nv, c.id, !box.checked)
          })
          row.append(box, el('span', '', c.name))
          pop.append(row)
        }
      }))
      tools.append(hide)
    }
    bar.append(tools)
  }

  // --- cards and dragging -----------------------------------------------------

  /** title column: the first shown, stored column that is not the `by` one */
  const titleCol = (s: TableSheet, v: TableView): Column | undefined =>
    shownColumns(s, v).find((c) => c.id !== v.by && !c.formula) ?? shownColumns(s, v).find((c) => c.id !== v.by)

  const card = (s: TableSheet, v: TableView, row: number, fields: number): HTMLElement => {
    const get = getter(s)
    const c = el('div', 'dxv-card')
    c.tabIndex = 0
    c.dataset.row = String(row)
    const head = titleCol(s, v)
    const title = head ? formatValue(get(head.id, row), head) : ''
    c.append(el('div', 'dxv-card-title', title || t('Untitled record')))
    let shown = 0
    for (const col of shownColumns(s, v)) {
      if (shown >= fields || col.id === head?.id || col.id === v.by) continue
      const text = formatValue(get(col.id, row), col)
      if (!text) continue
      const f = el('div', 'dxv-card-field')
      f.append(el('span', 'dxv-card-k', col.name), el('span', 'dxv-card-v', text))
      c.append(f)
      shown++
    }
    c.setAttribute('aria-label', title || t('Untitled record'))
    return c
  }

  /**
   * Drag a card to a drop target (`[data-drop]`). Pointer events, so a mouse, a
   * pen and a finger all work; the ghost ignores the pointer so
   * `elementFromPoint` finds the target under it. Nothing is written until the
   * drop, and then exactly one patch.
   */
  const draggable = (c: HTMLElement, drop: (target: HTMLElement) => void): void => {
    if (store.readOnly) return
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const x0 = e.clientX
      const y0 = e.clientY
      let ghost: HTMLElement | null = null
      let over: HTMLElement | null = null
      const target = (x: number, y: number): HTMLElement | null =>
        (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop]') ?? null
      const move = (ev: PointerEvent): void => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return
          const r = c.getBoundingClientRect()
          ghost = c.cloneNode(true) as HTMLElement
          ghost.classList.add('dxv-ghost')
          ghost.style.width = `${r.width}px`
          document.body.append(ghost)
          c.classList.add('dxv-dragging')
        }
        ghost.style.left = `${ev.clientX - 12}px`
        ghost.style.top = `${ev.clientY - 10}px`
        const tg = target(ev.clientX, ev.clientY)
        if (tg !== over) { over?.classList.remove('dxv-over'); tg?.classList.add('dxv-over'); over = tg }
      }
      const end = (ev: PointerEvent | null): void => {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', up)
        document.removeEventListener('keydown', esc, true)
        over?.classList.remove('dxv-over')
        const was = ghost
        ghost?.remove()
        c.classList.remove('dxv-dragging')
        if (was && ev) {
          const tg = target(ev.clientX, ev.clientY)
          if (tg) drop(tg)
        }
      }
      const up = (ev: PointerEvent): void => end(ev)
      const esc = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') { ev.stopPropagation(); end(null) } }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', up)
      document.addEventListener('keydown', esc, true)
    })
  }

  // --- kanban -------------------------------------------------------------------

  /** lane element → its lane, for the board drawn NOW. A drop reads the lane off
   *  the element under the pointer at drop time, never an index captured when
   *  the drag began: a collaborator's edit mid-drag redraws the board. */
  const laneOf = new WeakMap<HTMLElement, Lane>()

  const addCard = (lane: Lane, foot: HTMLElement): void => {
    const input = el('input', 'dxv-add-in')
    input.placeholder = t('New card title')
    input.setAttribute('aria-label', t('New card title'))
    foot.replaceWith(input)
    input.focus()
    let done = false
    const finish = (keep: boolean): void => {
      if (done) return
      done = true
      const text = input.value.trim()
      input.remove()
      const cur = table()
      const view = cur && activeView(cur)
      if (keep && text && cur && view) {
        const n = cur.rids.reduce((k, [, c]) => k + c, 0)
        const [ins] = insertRowsAt(cur, n, 1)
        if (ins && ins.op === 'insertRows') {
          const values: Record<string, unknown[]> = {}
          const head = titleCol(cur, view)
          if (head && (head.type === 'text' || head.type === 'enum')) values[head.id] = [text]
          if (view.by && lane.value !== null) values[view.by] = [lane.value]
          // ONE patch: the row arrives with its title and its lane, so one undo
          // takes the card away and no collaborator sees a blank row first.
          store.commit({ ...ins, values })
        }
      }
      refresh()
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
      e.stopPropagation()
    })
    input.addEventListener('blur', () => finish(true))
  }

  const drawKanban = (s: TableSheet, v: TableView): void => {
    const lanes = kanbanLanes(s, v, getter(s))
    if (!lanes) {
      board.append(el('p', 'dxv-empty', t('This table has no column a kanban can stack by — add a text column.')))
      return
    }
    const wrap = el('div', 'dxv-lanes')
    lanes.forEach((lane, i) => {
      const col = el('section', 'dxv-lane')
      col.dataset.drop = String(i)
      col.dataset.lane = lane.value === null ? '' : String(lane.value)
      laneOf.set(col, lane)
      const head = el('header', 'dxv-lane-head')
      head.append(el('span', 'dxv-lane-name', lane.value === null ? t('No value') : lane.label || String(lane.value)),
        el('span', 'dxv-lane-n', String(lane.rows.length)))
      col.append(head)
      const body = el('div', 'dxv-lane-body')
      for (const row of lane.rows.slice(0, LANE_CAP)) {
        const c = card(s, v, row, 3)
        // the RECORD, not its position: rows can move under a drag in flight
        const rid = ridAt(s, row)
        draggable(c, (tg) => {
          const to = laneOf.get(tg)
          const cur = table()
          const view = cur && activeView(cur)
          if (!to || !cur || !view) return
          const now = rowOfRid(cur, rid)
          // gone, or already in that lane (as the board drawn now shows it)
          if (now < 0 || to.rows.includes(now)) return
          const p = moveCard(cur, view, now, to.value)
          if (p) store.commit(p)
        })
        // the keyboard's drag: Alt+← / Alt+→ move the card one lane over
        c.addEventListener('keydown', (e) => {
          if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || store.readOnly) return
          e.preventDefault()
          e.stopPropagation()
          const to = i + (e.key === 'ArrowLeft' ? -1 : 1)
          if (!lanes[to]) return
          const p = moveCard(s, v, row, lanes[to].value)
          if (p) store.commit(p)
          board.querySelector<HTMLElement>(`.dxv-card[data-row="${row}"]`)?.focus()
        })
        body.append(c)
      }
      if (lane.rows.length > LANE_CAP) body.append(el('p', 'dxv-more-n', t('{n} more', { n: lane.rows.length - LANE_CAP })))
      col.append(body)
      if (!store.readOnly) {
        const foot = el('button', 'dxv-add', '＋ ' + t('Add a card'))
        foot.type = 'button'
        foot.addEventListener('click', () => addCard(lane, foot))
        col.append(foot)
      }
      wrap.append(col)
    })
    board.append(wrap)
  }

  // --- calendar ----------------------------------------------------------------

  const drawCalendar = (s: TableSheet, v: TableView): void => {
    if (!s.columns.some((c) => c.id === v.by)) {
      board.append(el('p', 'dxv-empty', t('This table has no date column for a calendar.')))
      return
    }
    const get = getter(s)
    let ym = months.get(v.id)
    if (!ym) {
      // open on the first dated record's month, else this month
      const first = viewOrder(s, v, get).map((r) => dayOf(get(v.by!, r))).find(Boolean)
      const d = first ? new Date(`${first}T00:00:00Z`) : new Date()
      ym = { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 }
      months.set(v.id, ym)
    }
    const cal = calendarMonth(s, v, get, ym.y, ym.m)
    if (!cal) return
    const loc = intlLocale()
    const head = el('header', 'dxv-cal-head')
    const step = (d: number) => (): void => {
      const n = ym!.m + d
      months.set(v.id, { y: ym!.y + Math.floor((n - 1) / 12), m: ((n - 1) % 12 + 12) % 12 + 1 })
      refresh()
    }
    const prev = el('button', 'dxv-cal-nav', '‹')
    prev.type = 'button'
    prev.setAttribute('aria-label', t('Previous month'))
    prev.addEventListener('click', step(-1))
    const next = el('button', 'dxv-cal-nav', '›')
    next.type = 'button'
    next.setAttribute('aria-label', t('Next month'))
    next.addEventListener('click', step(1))
    const title = new Date(Date.UTC(ym.y, ym.m - 1, 1)).toLocaleDateString(loc, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    head.append(prev, el('h3', 'dxv-cal-title', title), next)
    board.append(head)

    const body = el('div', 'dxv-cal')
    const gridEl2 = el('div', 'dxv-month')
    // weekday names, Monday first (2024-01-01 was a Monday)
    for (let i = 0; i < 7; i++) {
      gridEl2.append(el('div', 'dxv-wd', new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(loc, { weekday: 'short', timeZone: 'UTC' })))
    }
    const place = (row: number, c: HTMLElement): void => {
      const rid = ridAt(s, row)
      draggable(c, (tg) => {
        const day = tg.dataset.day
        const cur = table()
        const view = cur && activeView(cur)
        if (!day || !cur || !view?.by) return
        const now = rowOfRid(cur, rid)
        if (now < 0) return
        const was = getter(cur)(view.by, now)
        if (dayOf(was) === day) return
        const p = moveToDay(cur, view, now, day, was)
        if (p) store.commit(p)
      })
    }
    for (const week of cal.weeks) {
      for (const day of week) {
        const cell = el('div', 'dxv-day')
        if (!day) { cell.classList.add('dxv-out'); gridEl2.append(cell); continue }
        cell.dataset.drop = day
        cell.dataset.day = day
        cell.append(el('span', 'dxv-day-n', String(Number(day.slice(8)))))
        const rows = cal.byDay.get(day) ?? []
        for (const row of rows.slice(0, DAY_CAP)) {
          const c = card(s, v, row, 0)
          c.classList.add('dxv-chipcard')
          place(row, c)
          cell.append(c)
        }
        if (rows.length > DAY_CAP) cell.append(el('span', 'dxv-more-n', t('{n} more', { n: rows.length - DAY_CAP })))
        gridEl2.append(cell)
      }
    }
    body.append(gridEl2)
    if (cal.undated.length) {
      const side = el('aside', 'dxv-undated')
      side.append(el('h4', '', t('No date ({n})', { n: cal.undated.length })))
      for (const row of cal.undated.slice(0, LANE_CAP)) {
        const c = card(s, v, row, 0)
        c.classList.add('dxv-chipcard')
        place(row, c)
        side.append(c)
      }
      body.append(side)
    }
    board.append(body)
  }

  // --- gallery and form (viewcards.ts) ------------------------------------------

  const cards = mountCards({
    store, grid, board,
    get: (s) => getter(s),
    saveView: (s, next) => { commitViews(s, readViews(s).map((x) => (x.id === next.id ? next : x))); refresh() },
    openInGrid: (s, row) => {
      switchTo(s, '')
      const order = store.order[s.id]
      const at = order ? order.indexOf(row) : row
      if (at >= 0) grid.revealCell(at, 0, { focus: true })
    },
    redraw: () => refresh(),
  })

  // --- everything --------------------------------------------------------------

  let covering = false
  function refresh(): void {
    const s = table()
    // the grid is hidden (a pivot, the dashboard) or on a spreadsheet: no bar
    if (!s || gridEl.hidden) {
      bar.hidden = true
      board.hidden = true
      covering = false
      return
    }
    if (s.id !== lastSheet) restoreGrid(s)
    bar.hidden = false
    // a view name being typed survives a repaint from elsewhere
    if (!bar.querySelector('.dxv-rename')) drawBar(s)
    const v = activeView(s)
    const kind = boardKind(v)
    covering = !!kind
    board.hidden = !kind
    if (!kind || !v) { board.textContent = ''; return }
    // an add-card field being typed into survives a repaint from elsewhere
    if (board.contains(document.activeElement) && document.activeElement?.classList.contains('dxv-add-in')) return
    const scroll = board.querySelector('.dxv-lanes')?.scrollLeft ?? 0
    if (kind === 'gallery' || kind === 'form') {
      // viewcards.ts: the focused field, its text and the scroll survive
      const top = board.scrollTop
      cards.keepFocus(() => {
        board.textContent = ''
        board.dataset.kind = kind
        if (kind === 'gallery') cards.gallery(s, v); else cards.form(s, v)
      })
      board.scrollTop = top
      return
    }
    board.textContent = ''
    board.dataset.kind = kind
    if (kind === 'kanban') drawKanban(s, v)
    else drawCalendar(s, v)
    const lanes = board.querySelector('.dxv-lanes')
    if (lanes) lanes.scrollLeft = scroll
  }

  // A sheet switch resets the grid's filters (grid.setSheet), then lands here:
  // put the new sheet's view back.
  const prevSheet = grid.onSheetChange
  grid.onSheetChange = (id) => {
    prevSheet?.(id)
    const s = table()
    if (s) restoreGrid(s)
    refresh()
  }
  store.on('doc', () => {
    const s = table()
    // an undo or a collaborator changed the active grid view's filter or sort
    if (s && s.id === lastSheet) {
      const v = activeView(s)
      const key = v && !boardKind(v) ? viewKey(s, v) : ''
      if (key !== synced) restoreGrid(s)
    }
    refresh()
  })
  // a pivot or the dashboard hides the grid by its `hidden` attribute
  new MutationObserver(() => refresh()).observe(gridEl, { attributes: true, attributeFilter: ['hidden'] })
  refresh()

  return { covers: () => covering && !gridEl.hidden, refresh }
}
