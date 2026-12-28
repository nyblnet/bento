// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A NOTE ON A CELL: a word about a number, beside it, for whoever reads the sheet. (A remark somebody is to answer is a comment thread,
// which a dataset has: comments.ts.) The note is part of its cell (`note`), so it moves, sorts, is copied and is undone with it.
//
// A note may come from anybody's file: it reaches the page by textContent only.
//
// What is typed is not lost: leaving the note in any way keeps it, and where it cannot be kept (the cell is gone, the sheet is
// protected) the box stays open with the text in it.

import type { CanvasCell, CanvasSheet, CellOverride, TableSheet } from './model.ts'
import type { Grid } from './grid.ts'
import type { Patch, Store } from './store.ts'
import { formatRef, parseRef } from './a1.ts'
import { placedHit, ridOf } from './placedgrid.ts'
import { placedOn } from './placement.ts'
import { mergeAt, mergesOf } from './merge.ts'
import { t } from './i18n.ts'
import './notes.css'

/** Where a note of the cell at (row, col) of a spreadsheet is kept: in the cell, or with a value of the table that sits there.
 *  null: a heading or a total of a table, which have none. */
export type NoteAt = { sheet: string; key: string; table: boolean }
export function noteAt(store: Store, sheet: CanvasSheet, row: number, col: number): NoteAt | null {
  const p = placedHit(placedOn(store.doc, sheet.id), row, col)
  if (!p) return { sheet: sheet.id, key: formatRef({ row, col, absRow: false, absCol: false }), table: false }
  return p.part === 'row' && p.col ? { sheet: p.judged.table.id, key: `${p.col.id}:${ridOf(p.judged.table, p.ri)}`, table: true } : null
}
const cellOf = (store: Store, at: NoteAt): CanvasCell | CellOverride | undefined => (store.doc.sheets.find((s) => s.id === at.sheet) as CanvasSheet | TableSheet | undefined)?.cells?.[at.key]
export const noteText = (store: Store, at: NoteAt | null): string => { const n = at && cellOf(store, at)?.note; return typeof n === 'string' ? n : '' }

/** The note, or none with '' */
export function notePatch(store: Store, at: NoteAt, text: string): Patch {
  const { note: _n, ...rest } = (cellOf(store, at) ?? {}) as Record<string, unknown>, next = text ? { ...rest, note: text } : rest, v = Object.keys(next).length ? next : null
  return at.table ? { op: 'setOverrides', sheet: at.sheet, keys: [at.key], v: [v] as never, dropEmpty: true } : { op: 'setCanvasCells', sheet: at.sheet, cells: { [at.key]: v } }
}

export interface Notes {
  /** open the note of the selected cell to write in it; false: this cell can have none */
  edit(): boolean
  /** keep what is being written; false: it cannot be, and the box is still open */
  leave(): boolean
}

export function mountNotes(store: Store, grid: Grid, gridEl: HTMLElement): Notes {
  const card = document.createElement('div')
  card.className = 'dn-card'
  card.setAttribute('role', 'note')
  card.hidden = true
  document.body.append(card)
  let box: HTMLElement | null = null

  const hide = (): void => { card.hidden = true }
  const beside = (el: HTMLElement, cell: Element): void => {
    const r = cell.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight
    el.style.left = `${Math.max(4, r.right + 6 + w > innerWidth ? r.left - w - 6 : r.right + 6)}px`
    el.style.top = `${Math.max(4, Math.min(r.top, innerHeight - h - 4))}px`
  }
  const show = (cell: HTMLElement | null): void => {
    const s = grid.canvas
    if (box || !cell?.classList.contains('dg-noted')) return hide()
    let text = ''
    if (s) { const p = parseRef(cell.dataset.key ?? ''); text = p ? noteText(store, noteAt(store, s, p.row, p.col)) : '' }
    else { const key = grid.noteKeyOf(cell); text = key ? noteText(store, { sheet: grid.sheet.id, key, table: true }) : '' }
    if (!text) return hide()
    card.textContent = text
    card.hidden = false
    beside(card, cell)
  }
  const cursor = (): HTMLElement | null => gridEl.querySelector<HTMLElement>('.dg-cell.dg-cursor')
  gridEl.addEventListener('mouseover', (e) => { const c = (e.target as Element | null)?.closest?.<HTMLElement>('.dg-cell'); show(c?.classList.contains('dg-noted') ? c : cursor()) })
  gridEl.addEventListener('mouseleave', () => show(cursor()))
  gridEl.addEventListener('scroll', hide, true)
  // (after a move, a paint, somebody's edit)
  let due = 0
  const soon = (): void => { cancelAnimationFrame(due); due = requestAnimationFrame(() => show(cursor())) }
  const said = grid.onSelectionChange
  grid.onSelectionChange = (...a) => { said?.(...a); soon() }
  store.on('doc', soon)
  addEventListener('blur', hide)

  /** The box that is open: false, when what is in it cannot be kept (it stays open then, and says why) */
  let leave: (() => boolean) | null = null
  store.leaving = () => { leave?.() }

  const edit = (): boolean => {
    const s = grid.canvas, c = grid.sel.cursor, cell = cursor()
    const at = s ? noteAt(store, s, c.row, c.col) : cell && grid.noteKeyOf(cell) ? { sheet: grid.sheet.id, key: grid.noteKeyOf(cell)!, table: true } : null
    if (!at || !cell) return false
    if (store.readOnly) { show(cell); return true }
    if (leave && !leave()) return true
    hide()
    // By name: rows may come and go meanwhile. What the note was, to tell whether somebody else has written in it.
    const name = at.table ? at.key : grid.nameCell(at.sheet, at.key), whose = store.doc
    let was = noteText(store, at), failed: string | null = null, told: string | null = null, over = false
    const el = document.createElement('div'), area = document.createElement('textarea'), why = document.createElement('p'), row = document.createElement('div'), drop = document.createElement('button'), done = document.createElement('button')
    el.className = 'dn-box'
    el.setAttribute('role', 'dialog')
    el.tabIndex = -1 // (a click on its edge does not leave it)
    el.setAttribute('aria-label', t('Note on {cell}', { cell: s ? formatRef({ ...c, absRow: false, absCol: false }) : `${grid.visibleColumns()[c.col]?.name ?? ''} ${c.row + 1}` }))
    area.value = was
    area.rows = 5
    area.setAttribute('aria-label', el.getAttribute('aria-label')!)
    why.className = 'dn-why'
    why.setAttribute('role', 'alert')
    drop.type = done.type = 'button'
    drop.textContent = t('Delete note')
    done.textContent = t('Save')
    done.className = 'dn-done'
    row.append(...(was ? [drop] : []), done)
    el.append(area, why, row)
    document.body.append(el)
    box = el
    beside(el, cell)
    area.focus()
    area.setSelectionRange(was.length, was.length)

    const shut = (): void => { document.removeEventListener('mousedown', off, true); document.removeEventListener('keyup', again, true); heard(); if (box === el) { box = null; leave = null } el.remove() }
    const say = (m: string, last = false): false => { over = last; why.textContent = m; done.textContent = last ? t('Close') : t('Save'); return false }
    /** …the cell that shows, if somebody has merged this one meanwhile */
    const seen = (key: string | null): string | null => {
      const p = key === null ? null : parseRef(key), m = p && mergeAt(mergesOf(store.doc.sheets.find((x) => x.id === at.sheet)), p.row, p.col)
      return m ? formatRef({ row: m.r0, col: m.c0, absRow: false, absCol: false }) : key
    }
    /** false: it could not be kept, and the box is still open */
    const keep = (text: string): boolean => {
      if (text === was) { shut(); return true }
      const key = store.doc !== whose ? null : at.table ? at.key : seen(grid.cellsNamed(at.sheet)(name)), now: NoteAt = { ...at, key: key ?? '' }, host = store.doc.sheets.find((x) => x.id === at.sheet) as TableSheet | undefined
      const gone = key === null || !host || (at.table && (!host.columns?.some((x) => key.startsWith(`${x.id}:`)) || !host.rids.some(([a, n]) => { const r = Number(key.slice(key.lastIndexOf(':') + 1)); return r >= a && r < a + n })))
      if (gone) return say(t('The cell of this note is gone. Copy the text if you need it.'), true)
      const theirs = noteText(store, now), other = !!theirs && theirs !== was && theirs !== text
      // (nobody takes away what somebody else wrote meanwhile without having seen it)
      if (other && !text) { was = theirs; area.value = theirs; return say(t('Somebody else has changed this note meanwhile.')) }
      const next = other ? `${text}\n\n${theirs}` : text
      told = text // (a protected sheet says so in a window of its own, which takes the keyboard)
      if (theirs !== next) store.commit(notePatch(store, now, next))
      if (noteText(store, now) !== next) return say(t('The note could not be saved here.'))
      shut()
      soon()
      return true
    }
    // After "Edit anyway" it is kept after all; and after any change it is worth another try.
    const heard = store.on('doc', () => {
      if (told === null || box !== el) return
      const key = at.table ? at.key : seen(grid.cellsNamed(at.sheet)(name))
      if (key !== null && told && noteText(store, { ...at, key }) === told && text() === told) { shut(); return }
      told = null
    })
    const text = (): string => (area.value.trim() ? area.value.replace(/\r\n?/g, '\n') : '')
    const back = (): void => { if (!box) grid.focusGrid() }
    /** Escape, Save: a second time with the same text leaves one that cannot be kept */
    const out = (): void => { const x = text(), before = over; if (failed === x && told === x) { shut(); back() } else if (keep(x)) back(); else if (box === el && (before || failed === x)) { shut(); back() } else failed = text() }
    leave = () => keep(text()) || (area.focus(), false)
    /** the window that said why is closed: on with the note */
    const again = (): void => { setTimeout(() => { if (box === el && document.activeElement === document.body) area.focus() }, 0) }
    document.addEventListener('keyup', again, true)
    const off = (e: MouseEvent): void => { if (el.contains(e.target as Node)) return; if ((e.target as Element).closest?.('[role=dialog], [aria-modal=true], .dx-ask-back, .dx-about-back')) { document.addEventListener('click', again, { once: true }); return } if (text() === told || !keep(text())) { e.preventDefault(); e.stopPropagation(); area.focus() } }
    document.addEventListener('mousedown', off, true)
    // (F6, Tab: the keyboard goes somewhere else in the window)
    el.addEventListener('focusout', () => setTimeout(() => { if (box === el && !el.contains(document.activeElement) && text() !== told && !keep(text())) { told = text(); area.focus() } }, 0))
    // (the grid takes keys from anywhere)
    el.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.altKey && /^[sp]$/i.test(e.key)) { if (!keep(text()) && e.key.toLowerCase() === 'p') { e.preventDefault(); e.stopPropagation() } return } // (then the window's own: it is saved, or printed, with the note; one that cannot be kept stays open)
      e.stopPropagation()
      // (Tab past the last button, or back out of the text: the box is the last thing on the page, and the browser itself comes next)
      const ends = e.key === 'Tab' && document.activeElement === (e.shiftKey ? area : done)
      if (e.key === 'F6' || ends) { e.preventDefault(); if (keep(text())) back(); else area.focus() }
      if (e.key === 'Escape' || (e.key === 'Enter' && mod)) { e.preventDefault(); out() }
    })
    for (const k of ['keypress', 'keyup', 'paste', 'copy', 'cut'] as const) el.addEventListener(k, (e) => e.stopPropagation())
    drop.addEventListener('click', () => { if (keep('')) back(); else area.focus() })
    done.addEventListener('click', out)
    return true
  }
  return { edit, leave: () => (leave ? leave() : true) }
}
