// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CELL HISTORY (the active spreadsheet cell's earlier values, and who last
// wrote it while that person is live) and SHOW CHANGES (mark every cell that
// differs from a kept version). The decisions are cellhistory.ts; read its
// header for exactly what is and is not known about a cell's past.
//
// Ways in: the Cell section of the properties panel (cellprops.ts),
// ⌘⌥⇧H / Ctrl+Alt+Shift+H, and "Show changes" beside each kept version in
// Version history (about.ts).
//
// NOTHING HERE WRITES. Not to the document, not to the file, not to IndexedDB:
// both features read the version timeline the autosave already keeps, and the
// CRDT registers the session already holds. A sealed workbook keeps no
// timeline (PLATFORM §4), and this module does not ask for one.

import { listVersions } from '../../kernel/src/autosave.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import { openDialog } from './dialog.ts'
import { enteredForm } from './cellprops.ts'
import type { Grid } from './grid.ts'
import { formatRef } from './a1.ts'
import './cellhistory.css'
import type { Store } from './store.ts'
import type { CanvasCell } from './model.ts'
import {
  cellTimeline, priorValues, contentOf, cellRegister, writerOf, changedCells, countChanges,
  type CellContent,
} from './cellhistory.ts'
import { t } from './i18n.ts'

/** What the live session offers — `SyncSession`, narrowed to what is read. */
export interface HistorySession {
  actor: string
  state?: { regs?: Record<string, Record<string, [number, string]>> }
  peers(): Array<{ actor: string; name: string; color: string }>
}

export interface CellHistoryHost {
  store: Store
  grid: Grid
  sync: HistorySession
  /** where the "Showing changes" chip sits */
  app: HTMLElement
}

let host: CellHistoryHost | null = null

const when = (at: number): string => new Date(at).toLocaleString([], {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

/** A cell's content as the formula bar would show it. */
export function shownContent(c: CellContent | null): string {
  if (!c) return ''
  if (c.f !== undefined) return c.f
  return enteredForm(c as CanvasCell)
}

// --- the dialog -----------------------------------------------------------------

/** Open Cell history for the cursor cell. False when no spreadsheet is showing. */
export function openCellHistory(): boolean {
  const h = host
  if (!h) return false
  const sheet = h.grid.canvas
  if (!sheet) return false
  const { row, col } = h.grid.sel.cursor
  // grid.ts `canvasKey`, spelled here so About's import graph stays off the grid
  const addr = formatRef({ row, col, absRow: false, absCol: false })
  const current = contentOf(Object.prototype.hasOwnProperty.call(sheet.cells, addr) ? sheet.cells[addr] : undefined)

  const d = openDialog(t('Cell history'))
  const { card, note, close } = d
  card.classList.add('dx-hist')
  card.append(d.h(t('Cell history')))
  card.append(d.row(t('Cell'), d.value(`${sheet.name}!${addr}`)))
  const now = d.value(shownContent(current) || t('(empty)'))
  now.classList.add('dx-hist-now')
  card.append(d.row(t('Now'), now))

  // WHO, from the register — only ever a name a live tab is announcing now.
  const w = writerOf(cellRegister(h.sync.state?.regs, sheet.id, addr), h.sync.actor, h.sync.peers())
  if (w) {
    const by = note(w.kind === 'you' ? t('Last changed by you, in this tab.')
      : w.kind === 'peer' ? t('Last changed by {name}.', { name: w.name || t('a collaborator') })
        : t('Last changed by someone who is not here now.'))
    by.classList.add('dx-hist-by')
    card.append(by)
  }

  const list = document.createElement('ol')
  list.className = 'dx-hist-list'
  card.append(list)

  if (isBodySealed()) {
    // Not "no history": there is none BY DESIGN, and the reader should know why.
    card.append(note(t('A password-protected workbook keeps no local versions, so it has no cell history.')))
  } else {
    const wait = note(t('Reading the versions kept in this browser…'))
    card.append(wait)
    void listVersions(h.store.doc.docId).then((versions) => {
      const prior = priorValues(cellTimeline(versions, sheet.id, addr), current)
      if (!prior.length) {
        wait.textContent = t('No earlier values of this cell are kept in this browser.')
        return
      }
      wait.remove()
      list.replaceChildren(...prior.map((e) => {
        const li = document.createElement('li')
        li.className = 'dx-hist-item'
        const v = document.createElement('span')
        v.className = 'dx-hist-v'
        v.textContent = shownContent(e.cell) || t('(empty)')
        if (!e.cell) v.classList.add('dx-hist-empty')
        const at = document.createElement('span')
        at.className = 'dx-hist-at'
        at.textContent = t('recorded {when}', { when: when(e.at) })
        li.append(v, at)
        return li
      }))
    })
  }
  card.append(note(t('Earlier values come from the versions this browser keeps, about one per two minutes of editing — never from the file, never online.')))
  const foot = d.actions(d.button(t('Close'), close))
  foot.classList.add('dx-about-foot')
  card.append(foot)
  d.mount()
  return true
}

// --- show changes ---------------------------------------------------------------

let since: { at: number; then: unknown } | null = null
let chip: HTMLElement | null = null
let off: (() => void) | null = null

function paintChanges(): void {
  const h = host
  if (!h || !since) return
  const marks = changedCells(since.then, h.store.doc)
  h.grid.setChangeMarks(marks)
  if (!chip) {
    chip = document.createElement('div')
    chip.className = 'dx-changes-chip'
    chip.setAttribute('role', 'status')
    const text = document.createElement('span')
    const hide = document.createElement('button')
    hide.className = 'dx-btn'
    hide.textContent = t('Hide changes')
    hide.addEventListener('click', hideChanges)
    chip.append(text, hide)
    h.app.append(chip)
  }
  const n = countChanges(marks)
  chip.firstElementChild!.textContent = t('{n} cell(s) changed since {when}', { n, when: when(since.at) })
}

/** Mark every spreadsheet cell that differs from the version kept at `at`. */
export function showChangesSince(at: number, json: string): boolean {
  if (!host) return false
  let then: unknown
  try { then = JSON.parse(json) } catch { return false }
  since = { at, then }
  off ??= host.store.on('doc', paintChanges)
  paintChanges()
  return true
}

export function hideChanges(): void {
  since = null
  off?.()
  off = null
  chip?.remove()
  chip = null
  host?.grid.setChangeMarks(null)
}

/** The chord: ⌘⌥⇧H / Ctrl+Alt+Shift+H. `code`, not `key` — ⌥ rewrites the
 *  key on a Mac (⌥⇧H types Ó). */
export function isHistoryChord(e: Pick<KeyboardEvent, 'code' | 'altKey' | 'shiftKey' | 'metaKey' | 'ctrlKey'>): boolean {
  return e.code === 'KeyH' && e.altKey && e.shiftKey && (e.metaKey || e.ctrlKey)
}

export function mountCellHistory(h: CellHistoryHost): void {
  host = h
  document.addEventListener('keydown', (e) => {
    if (!isHistoryChord(e)) return
    if (openCellHistory()) e.preventDefault()
  })
}
