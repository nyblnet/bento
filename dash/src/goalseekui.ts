// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Goal Seek dialog: Excel's three fields, then Excel's status card.
//
// Every decision is in goalseek.ts (and rigged there with no DOM). What this
// owns is ASK (Set cell / To value / By changing cell, the selection prefilled
// as Set cell), SAY (the refusal beside the fields, the status in Excel's
// words) and COMMIT — ONE `setCanvasCells` patch, made only by OK on the
// status card, so one Goal Seek is one press of ⌘Z and Cancel has nothing to
// undo. Every string reaches the page through textContent.

import { openDialog } from './dialog.ts'
import { canvasKey } from './grid.ts'
import { goalProblemText, goalSeek, goalStatusText, type GoalOutcome } from './goalseek.ts'
import type { CanvasSheet } from './model.ts'
import type { Store } from './store.ts'
import { t } from './i18n.ts'

export interface GoalSeekHost {
  store: Store
  /** the spreadsheet on screen */
  sheetId: string
  /** the selected cell, offered as Set cell — as Excel offers it */
  cursor?: { row: number; col: number } | null
}

/** A number as the status card prints it: up to 15 significant digits. */
const show = (n: number): string =>
  Number.isFinite(n) ? String(Number(n.toPrecision(15))) : '#N/A'

export function openGoalSeek(host: GoalSeekHost): void {
  const d = openDialog(t('Goal Seek'))
  d.card.classList.add('dx-goalseek')

  const field = (name: string, value: string): HTMLInputElement => {
    const i = document.createElement('input')
    i.type = 'text'
    i.className = 'dx-about-in'
    i.spellcheck = false
    i.autocomplete = 'off'
    i.dataset.gs = name
    i.value = value
    return i
  }
  const setIn = field('set', host.cursor ? canvasKey(host.cursor.row, host.cursor.col) : '')
  const toIn = field('to', '')
  toIn.inputMode = 'decimal'
  const changeIn = field('change', '')
  const err = d.note('')
  err.dataset.gs = 'error'
  err.setAttribute('role', 'alert')
  err.hidden = true

  const fail = (msg: string, at: HTMLInputElement) => {
    err.textContent = msg
    err.hidden = false
    at.focus()
    at.select()
  }

  const run = () => {
    const res = goalSeek(host.store.doc, {
      sheetId: host.sheetId,
      setCell: setIn.value,
      toValue: toIn.value,
      changingCell: changeIn.value,
    })
    if ('problem' in res) {
      const at = res.problem === 'to-value' ? toIn
        : res.problem === 'set-ref' || res.problem === 'set-formula' ? setIn
          : changeIn
      fail(goalProblemText(res.problem), at)
      return
    }
    status(res.outcome)
  }

  const ok = d.button(t('OK'), run)
  ok.dataset.gs = 'ok'
  const cancel = d.button(t('Cancel'), d.close)
  cancel.dataset.gs = 'cancel'
  for (const i of [setIn, toIn, changeIn]) {
    i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run() }
    })
  }

  d.card.append(
    d.h(t('Goal Seek')),
    d.row(t('Set cell:'), setIn),
    d.row(t('To value:'), toIn),
    d.row(t('By changing cell:'), changeIn),
    err,
    d.actions(ok, cancel),
  )

  /** Excel's second card. Nothing has been written yet; OK writes once. */
  const status = (o: GoalOutcome) => {
    const keep = d.button(t('OK'), () => {
      commit(host, o)
      d.close()
    })
    keep.dataset.gs = 'keep'
    const restore = d.button(t('Cancel'), d.close)
    restore.dataset.gs = 'restore'
    const line = d.note(goalStatusText(o))
    line.dataset.gs = 'status'
    const target = d.value(show(o.target))
    target.dataset.gs = 'target'
    const current = d.value(show(o.value))
    current.dataset.gs = 'current'
    const x = d.value(show(o.x))
    x.dataset.gs = 'x'
    d.card.replaceChildren(
      d.h(t('Goal Seek Status')),
      line,
      d.row(t('Target value:'), target),
      d.row(t('Current value:'), current),
      d.row(t('{cell} becomes:', { cell: o.changingCell }), x),
      d.actions(keep, restore),
    )
    d.card.setAttribute('aria-label', t('Goal Seek Status'))
    keep.focus()
  }

  d.mount()
  // Excel puts the caret in the first empty field: Set cell is usually
  // prefilled from the selection, so that is To value.
  ;(setIn.value ? toIn : setIn).focus()
}

/**
 * Keep the answer: ONE patch. The cell is re-read at the moment of OK, so a
 * format or note a collaborator set while the card was open is kept; a cell
 * that has since become a formula is left alone rather than overwritten.
 */
function commit(host: GoalSeekHost, o: GoalOutcome): void {
  const { store } = host
  if (store.readOnly) return
  const s = store.doc.sheets.find((x) => x.id === host.sheetId) as CanvasSheet | undefined
  if (!s || s.kind !== 'canvas') return
  const now = s.cells[o.changingCell]
  if (typeof now?.f === 'string' && now.f.trim() !== '') return
  store.commit({
    op: 'setCanvasCells',
    sheet: host.sheetId,
    cells: { [o.changingCell]: { ...(now ?? {}), v: o.x } },
  })
}
