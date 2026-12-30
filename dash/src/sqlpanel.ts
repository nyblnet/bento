// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The SQL query panel — Data ▸ SQL query…
//
// sql.ts compiles SQL to the step pipeline the format already has; until this
// file it was reachable only as `window.bento.sql`. This is the surface:
//
//   · an editor (a monospace textarea; ⌘/Ctrl+Enter runs, Ctrl+Space completes)
//   · sheet and column name completion (sqlassist.ts decides, this draws)
//   · a live preview — the first PREVIEW_ROWS rows, each column with its type
//   · compile errors IN PLACE: the message, "line L, column C", the offending
//     line with a caret under the position, and a click that puts the cursor
//     there
//   · Create table — the result as a NEW sheet whose rows stay live (derived.ts:
//     `from` + `steps`, recomputed over the source on every edit), one patch,
//     one undo. On a sheet that is already a query result the same button
//     reads Update table and replaces that sheet's pipeline in place.
//
// EVERYTHING FROM THE DOCUMENT IS UNTRUSTED — sheet names, column names, cell
// values and the stored query text. All of it reaches the DOM through
// textContent or an input's `value`. There is no innerHTML in this file.

import './sqlpanel.css'
import type { DashDoc, TableSheet } from './model.ts'
import type { Store } from './store.ts'
import { openDialog } from './dialog.ts'
import { runSql, tablesOf, type SqlIssue, type SqlResult } from './sql.ts'
import { values } from './steps.ts'
import { completeAt, locate, quoteName, type Completion } from './sqlassist.ts'
import { createTablePatch, isDerived, liveDoc, sqlOf, updateTablePatches } from './derived.ts'
import { mintSheetName } from './tabs.ts'
import { formatValue, TYPE_LABEL } from './format.ts'
import { t } from './i18n.ts'

const PREVIEW_ROWS = 50
const RUN_DELAY_MS = 250

export interface SqlPanelHost {
  store: Store
  /** the table sheet on screen, if any — seeds the query or is the one to update */
  current: () => TableSheet | null
  /** show a sheet once it exists */
  open: (id: string) => void
}

/** What the editor starts with: the sheet's own query, or a SELECT over it. */
export function initialQuery(doc: DashDoc, current: TableSheet | null): string {
  const own = sqlOf(current ?? undefined)
  if (own) return own
  const tables = tablesOf(doc)
  const base = current && !isDerived(current) ? current : tables.find((x) => {
    const s = doc.sheets.find((y) => y.id === x.id)
    return s && !isDerived(s)
  })
  if (!base) return 'SELECT '
  return `SELECT *\nFROM ${quoteName(base.name)}\nLIMIT 100`
}

export function openSqlPanel(host: SqlPanelHost): void {
  const { store } = host
  const current = host.current()
  const editing = current && isDerived(current) && sqlOf(current) ? current : null
  const d = openDialog(t('SQL query'))
  d.card.classList.add('dx-sql')

  d.card.append(d.h(t('SQL query')))
  d.card.append(d.note(t('Ask a question of this workbook’s sheets. Create table makes the answer a sheet that stays live: edit a source cell and it recomputes.')))

  const wrap = document.createElement('div')
  wrap.className = 'dx-sql-edit'
  const ta = document.createElement('textarea')
  ta.className = 'dx-sql-input'
  ta.spellcheck = false
  ta.rows = 6
  ta.setAttribute('autocapitalize', 'off')
  ta.setAttribute('autocomplete', 'off')
  ta.setAttribute('aria-label', t('SQL query'))
  ta.setAttribute('aria-autocomplete', 'list')
  ta.value = initialQuery(store.doc, current)
  const list = document.createElement('ul')
  list.className = 'dx-sql-complete'
  list.setAttribute('role', 'listbox')
  list.id = 'dx-sql-complete'
  list.hidden = true
  ta.setAttribute('aria-controls', list.id)
  wrap.append(ta, list)
  d.card.append(wrap)

  const hint = document.createElement('p')
  hint.className = 'dx-about-note dx-sql-hint'
  hint.textContent = t('⌘/Ctrl+Enter runs the query · Ctrl+Space suggests sheet and column names')
  d.card.append(hint)

  const status = document.createElement('div')
  status.className = 'dx-sql-status'
  status.setAttribute('role', 'status')
  const errors = document.createElement('div')
  errors.className = 'dx-sql-errors'
  const preview = document.createElement('div')
  preview.className = 'dx-sql-preview'
  d.card.append(status, errors, preview)

  const runBtn = d.button(t('Run'), () => run())
  runBtn.classList.add('dx-sql-run')
  const createBtn = d.button(editing ? t('Update table') : t('Create table'), () => create())
  createBtn.classList.add('dx-sql-create')
  const closeBtn = d.button(t('Close'), () => d.close())
  d.card.append(d.actions(runBtn, createBtn, closeBtn))

  // --- completion --------------------------------------------------------------
  let items: Completion[] = []
  let active = 0
  let range = { start: 0, end: 0 }
  const closeList = (): void => { list.hidden = true; items = []; ta.removeAttribute('aria-activedescendant') }
  const drawList = (): void => {
    list.textContent = ''
    items.forEach((c, i) => {
      const li = document.createElement('li')
      li.id = `dx-sql-opt-${i}`
      li.setAttribute('role', 'option')
      li.className = 'dx-sql-opt' + (i === active ? ' on' : '')
      li.setAttribute('aria-selected', String(i === active))
      const name = document.createElement('span')
      name.className = 'dx-sql-opt-name'
      name.textContent = c.label
      const kind = document.createElement('span')
      kind.className = 'dx-sql-opt-kind'
      kind.textContent = c.kind === 'table' ? t('sheet') : (c.table ?? '')
      li.append(name, kind)
      // mousedown, not click: a click would blur the textarea first
      li.addEventListener('mousedown', (e) => { e.preventDefault(); accept(i) })
      list.append(li)
    })
    list.hidden = items.length === 0
    if (items.length) ta.setAttribute('aria-activedescendant', `dx-sql-opt-${active}`)
  }
  const suggest = (force = false): void => {
    const r = completeAt(ta.value, ta.selectionStart ?? ta.value.length, tablesOf(store.doc), { force })
    items = r.items
    range = { start: r.start, end: r.end }
    active = 0
    drawList()
  }
  const accept = (i: number): void => {
    const c = items[i]
    if (!c) return
    const v = ta.value
    ta.value = v.slice(0, range.start) + c.insert + v.slice(range.end)
    const at = range.start + c.insert.length
    ta.setSelectionRange(at, at)
    closeList()
    ta.focus()
    schedule()
  }

  // --- running -----------------------------------------------------------------
  let last: SqlResult | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (): void => {
    clearTimeout(timer)
    timer = setTimeout(run, RUN_DELAY_MS)
  }
  const run = (): void => {
    clearTimeout(timer)
    const text = ta.value
    // over the LIVE workbook, so a query over another query result previews
    // what that result shows now (derived.ts `liveDoc`)
    last = runSql(text, { doc: liveDoc(store.doc, store.revision) })
    drawResult(text, last)
  }

  const drawResult = (text: string, r: SqlResult): void => {
    errors.textContent = ''
    preview.textContent = ''
    const fatal = r.issues.filter((i) => i.severity === 'fatal' || i.severity === 'unresolved')
    if (!r.ok || !r.frame) {
      status.textContent = t('The query did not run.')
      status.dataset.state = 'error'
      for (const i of fatal.length ? fatal : r.issues) errors.append(drawIssue(text, i))
      createBtn.disabled = true
      return
    }
    for (const i of r.issues) errors.append(drawIssue(text, i))
    const f = r.frame
    status.dataset.state = 'ok'
    status.textContent = f.n === 1
      ? t('1 row · {cols} columns', { cols: f.columns.length })
      : t('{n} rows · {cols} columns', { n: f.n, cols: f.columns.length })
    if (f.n > PREVIEW_ROWS) {
      status.textContent += ' · ' + t('showing the first {n}', { n: PREVIEW_ROWS })
    }
    createBtn.disabled = false
    const table = document.createElement('table')
    const thead = document.createElement('thead')
    const hr = document.createElement('tr')
    const cols = f.columns.map((c) => ({ c, v: values(f, c.id) }))
    for (const { c } of cols) {
      const th = document.createElement('th')
      const name = document.createElement('span')
      name.className = 'dx-sql-col'
      name.textContent = c.name || c.id
      const type = document.createElement('span')
      type.className = 'dx-sql-type'
      type.textContent = TYPE_LABEL[c.type] ? t(TYPE_LABEL[c.type]) : c.type
      th.append(name, type)
      hr.append(th)
    }
    thead.append(hr)
    const tbody = document.createElement('tbody')
    const n = Math.min(f.n, PREVIEW_ROWS)
    for (let i = 0; i < n; i++) {
      const tr = document.createElement('tr')
      for (const { c, v } of cols) {
        const td = document.createElement('td')
        const x = v ? v[i] : null
        let s: string
        try { s = typeof x === 'object' && x !== null ? String(x) : formatValue(x, c) } catch { s = String(x ?? '') }
        td.textContent = s
        if (typeof x === 'number') td.className = 'num'
        tr.append(td)
      }
      tbody.append(tr)
    }
    table.append(thead, tbody)
    preview.append(table)
  }

  const drawIssue = (text: string, i: SqlIssue): HTMLElement => {
    const box = document.createElement('div')
    box.className = 'dx-sql-issue' + (i.severity === 'fatal' ? ' fatal' : '')
    const msg = document.createElement('div')
    msg.className = 'dx-sql-msg'
    msg.textContent = i.message
    box.append(msg)
    if (typeof i.pos === 'number') {
      const at = locate(text, i.pos)
      const where = document.createElement('button')
      where.type = 'button'
      where.className = 'dx-sql-where'
      where.textContent = t('Line {line}, column {col}', { line: at.line, col: at.col })
      where.addEventListener('click', () => {
        const p = Math.min(i.pos!, text.length)
        ta.focus()
        ta.setSelectionRange(p, Math.min(p + 1, text.length))
      })
      const pre = document.createElement('pre')
      pre.className = 'dx-sql-caret'
      // the line, then a caret under the column — as text, never markup
      pre.textContent = `${at.text}\n${' '.repeat(Math.max(0, at.col - 1))}^`
      box.append(where, pre)
    }
    return box
  }

  // --- making the sheet ----------------------------------------------------------
  const refuse = (reason: string): void => {
    errors.textContent = ''
    const box = document.createElement('div')
    box.className = 'dx-sql-issue fatal'
    box.textContent = reason === 'self-reference'
      ? t('A query result cannot read from itself. Choose another sheet after FROM.')
      : reason === 'multi-frame'
        ? t('A query with WITH or a UNION of sub-queries can be previewed, but cannot become a live table yet.')
        : reason === 'duplicate-columns'
          ? t('Two result columns share a name. Give one an alias with AS.')
          : reason === 'unsafe-name'
            ? t('A result column name cannot contain quotes, angle brackets, ampersands or backslashes. Rename it with AS.')
            : t('The query returns no columns.')
    errors.append(box)
  }

  const create = (): void => {
    const text = ta.value
    const doc = store.doc
    if (editing && doc.sheets.some((s) => s.id === editing.id)) {
      // IN PLACE, as patches the collaboration engine has ops for — never a
      // whole-sheet replacement, which a peer's snapshot merge does not take
      // (derived.ts `updateTablePatches`). One commit, one undo.
      const up = updateTablePatches(doc, editing.id, text)
      if (!up.ok) {
        if (up.reason === 'compile') run()
        else refuse(up.reason)
        return
      }
      store.commit(up.patches)
      d.close()
      host.open(editing.id)
      return
    }
    let id: string
    let n = 0
    do { id = `sql-${Date.now().toString(36)}${n ? `-${n}` : ''}`; n++ } while (doc.sheets.some((s) => s.id === id))
    const name = mintSheetName(doc, t('Query result'))
    const outcome = createTablePatch(doc, text, { id, name })
    if (!outcome.ok) {
      if (outcome.reason === 'compile') run()
      else refuse(outcome.reason)
      return
    }
    // right after the sheet it reads from, where a reader looks for it
    const src = doc.sheets.findIndex((s) => s.id === outcome.sheet.from)
    if (src >= 0) (outcome.patch as { at?: number }).at = src + 1
    store.commit(outcome.patch)
    d.close()
    host.open(id)
  }

  // --- keys --------------------------------------------------------------------
  ta.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey
    if (!list.hidden && items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
        drawList()
        return
      }
      if ((e.key === 'Enter' && !mod) || e.key === 'Tab') { e.preventDefault(); accept(active); return }
      if (e.key === 'Escape') {
        // shut the list, not the dialog
        e.preventDefault(); e.stopPropagation(); closeList(); return
      }
    }
    if (mod && e.key === 'Enter') { e.preventDefault(); closeList(); run(); return }
    if (e.ctrlKey && (e.key === ' ' || e.code === 'Space')) { e.preventDefault(); suggest(true) }
  })
  ta.addEventListener('input', () => { suggest(); schedule() })
  ta.addEventListener('click', () => { if (!list.hidden) suggest() })
  ta.addEventListener('blur', () => { setTimeout(closeList, 120) })

  d.mount()
  ta.focus()
  ta.setSelectionRange(ta.value.length, ta.value.length)
  run()
}
