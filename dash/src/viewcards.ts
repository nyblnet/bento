// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The gallery and form boards (viewbar.ts mounts them; galleryform.ts is
// their data layer).
//
//   • GALLERY: one card per row of the view's filtered, sorted order, in a
//     grid that fits as many as the width allows (the card size sets the
//     minimum width). A cover image from the document's own assets, the
//     record's title, then the fields "Customize cards" leaves shown. A card
//     opens the record — every field, read-only — beside the cards, with
//     "Open in grid" to edit it there.
//   • FORM: the editor-side half of Airtable's forms. Fill it in and Submit
//     appends ONE row (one patch, one undo step), typed exactly as a cell
//     would be; a required field or a column rule refuses with the grid's own
//     words, every field at once. "Edit form" lays out the form: title,
//     description, fields in order, required, help text.
//
// Typing survives a redraw: a collaborator's edit repaints the board, and the
// focused field (its value and caret) and every value typed so far are put
// back. UNTRUSTED CONTENT: names, help text and values go in through
// `textContent` and `value`; nothing is interpolated into markup.

import './viewcards.css'
import { t } from './i18n.ts'
import type { Store } from './store.ts'
import type { Grid } from './grid.ts'
import { coerceForColumn } from './grid.ts'
import type { TableSheet, TableView } from './model.ts'
import type { Get } from './filter.ts'
import { formatValue } from './format.ts'
import { galleryCards, ridAt, rowOfRid } from './views.ts'
import {
  CARD_SIZES, cardSize, coverSrc, formEdit, inputFor, readForm, submitForm,
} from './galleryform.ts'

export interface CardsHost {
  store: Store
  grid: Grid
  board: HTMLElement
  get(s: TableSheet): Get
  /** write this view back into the table's list (one undoable patch) */
  saveView(s: TableSheet, next: TableView): void
  /** show the plain grid with `row` (a data position) selected */
  openInGrid(s: TableSheet, row: number): void
  /** repaint the board */
  redraw(): void
}

const GALLERY_CAP = 300

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}
const button = (cls: string, text: string, run: () => void): HTMLButtonElement => {
  const b = el('button', cls, text)
  b.type = 'button'
  b.addEventListener('click', run)
  return b
}

export interface Cards {
  gallery(s: TableSheet, v: TableView): void
  form(s: TableSheet, v: TableView): void
  /** the bar's tools for a gallery or a form view */
  tools(s: TableSheet, v: TableView, into: HTMLElement): void
  /** run a board repaint keeping the focused field, its text and its caret */
  keepFocus(draw: () => void): void
}

export function mountCards(h: CardsHost): Cards {
  const { store, board } = h
  /** view id → the record open beside the gallery (its rid) */
  const open = new Map<string, number>()
  /** view id → 'design' while the form is being laid out */
  const designing = new Set<string>()
  /** view id → what each field holds as typed, not yet submitted */
  const drafts = new Map<string, Map<string, string>>()
  /** view id → refusals from the last Submit, by column ('' = the form) */
  const errors = new Map<string, Record<string, string>>()
  /** view id → the last submit added a row (cleared by the next keystroke) */
  const sent = new Set<string>()

  /** the view as the document holds it NOW (a closure's copy goes stale) */
  const latest = (sid: string, vid: string): { s: TableSheet; v: TableView } | null => {
    const s = store.doc.sheets.find((x) => x.id === sid)
    if (!s || s.kind !== 'table') return null
    const v = (Array.isArray(s.tableViews) ? s.tableViews : []).find((x) => x?.id === vid)
    return v ? { s, v } : null
  }

  // A text field commits on blur, and blur comes from the mousedown on the
  // NEXT control; committing then repaints the board under the press, and the
  // click lands on nothing. So an edit made while a button is held waits for
  // the release, and every edit is worked out from the view as it stands when
  // it runs, so the waiting one and the click's own both take effect.
  let pressing = false
  const held: (() => void)[] = []
  const flush = (): void => { for (const run of held.splice(0)) run() }
  window.addEventListener('mousedown', () => { pressing = true }, true)
  window.addEventListener('mouseup', () => { pressing = false; setTimeout(flush, 0) }, true)
  window.addEventListener('blur', () => { if (pressing) { pressing = false; setTimeout(flush, 0) } })

  const draftOf = (id: string): Map<string, string> => {
    let d = drafts.get(id)
    if (!d) { d = new Map(); drafts.set(id, d) }
    return d
  }

  // --- gallery ---------------------------------------------------------------

  function gallery(s: TableSheet, v: TableView): void {
    const get = h.get(s)
    const cards = galleryCards(s, v, get)
    const wrap = el('div', 'dxv-gwrap')
    const grid = el('div', 'dxv-gallery')
    grid.dataset.size = cardSize(v)
    const hasCover = !!v.cover && s.columns.some((c) => c.id === v.cover)
    for (const c of cards.slice(0, GALLERY_CAP)) {
      const card = el('article', 'dxv-gcard')
      card.tabIndex = 0
      card.dataset.row = String(c.row)
      if (hasCover) {
        const src = coverSrc(store.doc.assets, c.cover)
        if (src) {
          const img = el('img', 'dxv-cover')
          img.alt = ''
          img.src = src
          card.append(img)
        } else card.append(el('div', 'dxv-cover dxv-nocover'))
      }
      const body = el('div', 'dxv-gbody')
      body.append(el('div', 'dxv-card-title', c.title || t('Untitled record')))
      for (const f of c.fields) {
        const row = el('div', 'dxv-gfield')
        row.append(el('span', 'dxv-card-k', f.name), el('span', 'dxv-card-v', f.text))
        body.append(row)
      }
      card.append(body)
      card.setAttribute('aria-label', c.title || t('Untitled record'))
      if (open.get(v.id) === c.rid) card.classList.add('dxv-open')
      const show = (): void => { open.set(v.id, c.rid); h.redraw() }
      card.addEventListener('click', show)
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show() }
      })
      grid.append(card)
    }
    if (!cards.length) grid.append(el('p', 'dxv-empty', t('No records in this view.')))
    if (cards.length > GALLERY_CAP) grid.append(el('p', 'dxv-more-n', t('{n} more', { n: cards.length - GALLERY_CAP })))
    wrap.append(grid)
    const rid = open.get(v.id)
    const row = rid === undefined ? -1 : rowOfRid(s, rid)
    if (row >= 0) wrap.append(detail(s, v, row, get))
    else open.delete(v.id)
    board.append(wrap)
  }

  /** The record a card opened: every field, read-only. */
  function detail(s: TableSheet, v: TableView, row: number, get: Get): HTMLElement {
    const box = el('aside', 'dxv-detail')
    box.setAttribute('aria-label', t('Record'))
    const head = el('header', 'dxv-detail-head')
    const first = s.columns[0]
    head.append(el('h3', 'dxv-detail-title', (first && formatValue(get(first.id, row), first)) || t('Untitled record')))
    head.append(button('dxv-detail-x', '✕', () => { open.delete(v.id); h.redraw() }))
    head.lastElementChild!.setAttribute('aria-label', t('Close'))
    box.append(head)
    const dl = el('dl', 'dxv-detail-fields')
    for (const c of s.columns) {
      dl.append(el('dt', '', c.name), el('dd', '', formatValue(get(c.id, row), c) || '—'))
    }
    box.append(dl)
    const rid = ridAt(s, row)
    box.append(button('dxv-btn dxv-detail-open', t('Open in grid'), () => {
      const now = rowOfRid(s, rid)
      if (now >= 0) h.openInGrid(s, now)
    }))
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); open.delete(v.id); h.redraw() }
    })
    return box
  }

  // --- form ------------------------------------------------------------------

  function form(s: TableSheet, v: TableView): void {
    if (designing.has(v.id) && !store.readOnly) design(s, v)
    else fill(s, v)
  }

  function fill(s: TableSheet, v: TableView): void {
    const spec = readForm(s, v)
    const draft = draftOf(v.id)
    const errs = errors.get(v.id) ?? {}
    const f = el('form', 'dxv-form')
    f.noValidate = true
    f.append(el('h2', 'dxv-form-title', spec.title))
    if (spec.note) f.append(el('p', 'dxv-form-note', spec.note))
    spec.fields.forEach((field, i) => {
      const col = field.col
      const wrap = el('div', 'dxv-ff')
      wrap.dataset.col = col.id
      const id = `dxv-ff-${i}`
      const label = el('label', 'dxv-ff-label', col.name)
      label.htmlFor = id
      if (field.required) label.append(el('span', 'dxv-req', ' *'))
      wrap.append(label)
      if (field.help) wrap.append(el('p', 'dxv-ff-help', field.help))
      const kind = inputFor(col)
      let input: HTMLInputElement | HTMLSelectElement
      if (kind.kind === 'choice') {
        const sel = el('select', 'dxv-ff-in')
        sel.append(el('option', '', ''))
        for (const o of kind.options) {
          const opt = el('option', '', o)
          opt.value = o
          sel.append(opt)
        }
        sel.value = draft.get(col.id) ?? ''
        input = sel
      } else {
        const inp = el('input', 'dxv-ff-in')
        if (kind.kind === 'check') {
          inp.type = 'checkbox'
          inp.checked = draft.get(col.id) === 'true'
        } else {
          inp.type = kind.kind === 'date' ? 'date' : 'text'
          if (kind.kind === 'text' && kind.numeric) inp.inputMode = 'decimal'
          inp.value = draft.get(col.id) ?? ''
        }
        input = inp
      }
      input.id = id
      input.dataset.key = `f:${col.id}`
      input.disabled = store.readOnly
      if (field.required) input.setAttribute('aria-required', 'true')
      const note = (): void => {
        draft.set(col.id, input instanceof HTMLInputElement && input.type === 'checkbox' ? (input.checked ? 'true' : '') : input.value)
        sent.delete(v.id)
      }
      input.addEventListener('input', note)
      input.addEventListener('change', note)
      wrap.append(input)
      if (errs[col.id]) {
        wrap.classList.add('dxv-ff-bad')
        input.setAttribute('aria-invalid', 'true')
        const why = el('p', 'dxv-ff-err', errs[col.id])
        why.id = `${id}-err`
        why.setAttribute('role', 'alert')
        input.setAttribute('aria-describedby', why.id)
        wrap.append(why)
      }
      f.append(wrap)
    })
    if (!spec.fields.length) f.append(el('p', 'dxv-empty', t('This form has no fields. Use Edit form to add some.')))
    if (errs['']) f.append(el('p', 'dxv-ff-err', errs['']))
    const actions = el('div', 'dxv-form-actions')
    const submit = el('button', 'dxv-btn dxv-primary dxv-submit', t('Submit'))
    submit.type = 'submit'
    submit.disabled = store.readOnly || !spec.fields.length
    actions.append(submit, button('dxv-btn dxv-clear', t('Clear form'), () => {
      drafts.delete(v.id); errors.delete(v.id); sent.delete(v.id); h.redraw()
    }))
    if (sent.has(v.id)) {
      const done = el('p', 'dxv-form-done', t('Record added.'))
      done.setAttribute('role', 'status')
      actions.append(done)
    }
    f.append(actions)
    f.addEventListener('submit', (e) => {
      e.preventDefault()
      if (store.readOnly) return
      const cur = store.doc.sheets.find((x) => x.id === s.id)
      if (!cur || cur.kind !== 'table') return
      const view = (Array.isArray(cur.tableViews) ? cur.tableViews : []).find((x) => x?.id === v.id) ?? v
      const r = submitForm(cur, view, Object.fromEntries(draft), coerceForColumn)
      if (!r.ok) {
        errors.set(v.id, r.errors)
        sent.delete(v.id)
        h.redraw()
        const bad = board.querySelector<HTMLElement>('.dxv-ff-bad .dxv-ff-in')
        bad?.focus()
        return
      }
      // reset BEFORE the commit: the commit repaints, and the form it paints
      // must be the empty one
      drafts.delete(v.id)
      errors.delete(v.id)
      sent.add(v.id)
      store.commit(r.patch)
      h.redraw()
      board.querySelector<HTMLElement>('.dxv-ff-in')?.focus()
    })
    // the fields' keys are their own (Enter submits, ⌘Z undoes the typing)
    f.addEventListener('keydown', (e) => {
      const tg = e.target as HTMLElement
      if (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA') e.stopPropagation()
    })
    board.append(f)
  }

  function design(s: TableSheet, v: TableView): void {
    const spec = readForm(s, v)
    const save = (edit: (s: TableSheet, v: TableView) => TableView): void => {
      const run = (): void => {
        const cur = latest(s.id, v.id)
        if (!cur || store.readOnly) return
        const next = edit(cur.s, cur.v)
        if (next !== cur.v) h.saveView(cur.s, next)
      }
      if (pressing) held.push(run); else run()
    }
    const box = el('div', 'dxv-form dxv-design')
    const title = el('input', 'dxv-design-title')
    title.value = spec.title
    title.dataset.key = 'title'
    title.setAttribute('aria-label', t('Form title'))
    title.addEventListener('change', () => {
      const text = title.value
      save((_, cur) => formEdit.text(cur, 'formTitle', text === cur.name ? '' : text))
    })
    const note = el('textarea', 'dxv-design-note')
    note.value = spec.note
    note.dataset.key = 'note'
    note.placeholder = t('Description')
    note.setAttribute('aria-label', t('Description'))
    note.addEventListener('change', () => {
      const text = note.value
      save((_, cur) => formEdit.text(cur, 'formNote', text))
    })
    box.append(title, note)
    spec.fields.forEach((field, i) => {
      const col = field.col
      const row = el('div', 'dxv-ff dxv-dfield')
      row.dataset.col = col.id
      const top = el('div', 'dxv-dfield-top')
      top.append(el('span', 'dxv-ff-label', col.name))
      const req = el('label', 'dxv-dreq')
      const box2 = el('input')
      box2.type = 'checkbox'
      box2.checked = field.required
      box2.dataset.key = `req:${col.id}`
      box2.addEventListener('change', () => { const on = box2.checked; save((cs, cv) => formEdit.required(cs, cv, col.id, on)) })
      req.append(box2, el('span', '', t('Required')))
      const up = button('dxv-dbtn', '↑', () => save((cs, cv) => formEdit.move(cs, cv, col.id, -1)))
      up.disabled = i === 0
      up.setAttribute('aria-label', t('Move up'))
      const down = button('dxv-dbtn', '↓', () => save((cs, cv) => formEdit.move(cs, cv, col.id, 1)))
      down.disabled = i === spec.fields.length - 1
      down.setAttribute('aria-label', t('Move down'))
      const hide = button('dxv-dbtn dxv-dhide', '✕', () => save((cs, cv) => formEdit.hide(cs, cv, col.id)))
      hide.setAttribute('aria-label', t('Remove from form'))
      hide.title = t('Remove from form')
      top.append(req, up, down, hide)
      const help = el('input', 'dxv-dhelp')
      help.value = field.help
      help.placeholder = t('Help text')
      help.setAttribute('aria-label', t('Help text'))
      help.dataset.key = `help:${col.id}`
      help.addEventListener('change', () => {
        const text = help.value
        save((cs, cv) => formEdit.help(cs, cv, col.id, text))
      })
      row.append(top, help)
      box.append(row)
    })
    if (spec.unused.length) {
      const add = el('select', 'dxv-dadd')
      add.setAttribute('aria-label', t('Add a field'))
      add.dataset.key = 'add'
      add.append(el('option', '', '＋ ' + t('Add a field')))
      for (const c of spec.unused) {
        const o = el('option', '', c.name)
        o.value = c.id
        add.append(o)
      }
      add.value = ''
      add.addEventListener('change', () => {
        const col = add.value
        if (col) save((cs, cv) => formEdit.show(cs, cv, col))
      })
      box.append(add)
    }
    box.addEventListener('keydown', (e) => {
      const tg = e.target as HTMLElement
      if (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA') {
        e.stopPropagation()
        if (e.key === 'Enter' && tg.tagName === 'INPUT') (tg as HTMLInputElement).blur()
      }
    })
    board.append(box)
  }

  // --- the bar's tools -------------------------------------------------------

  function tools(s: TableSheet, v: TableView, into: HTMLElement): void {
    const save = (next: TableView): void => h.saveView(s, next)
    if (v.kind === 'gallery') {
      const label = el('label', 'dxv-by')
      label.append(el('span', '', t('Cover')))
      const sel = el('select', 'dxv-by-sel dxv-cover-sel')
      const none = el('option', '', t('None'))
      none.value = ''
      sel.append(none)
      for (const c of s.columns) {
        const o = el('option', '', c.name)
        o.value = c.id
        sel.append(o)
      }
      sel.value = v.cover && s.columns.some((c) => c.id === v.cover) ? v.cover : ''
      sel.disabled = store.readOnly
      sel.addEventListener('change', () => {
        const next: TableView = { ...v }
        if (sel.value) next.cover = sel.value; else delete next.cover
        save(next)
      })
      label.append(sel)
      const size = el('label', 'dxv-by')
      size.append(el('span', '', t('Card size')))
      const ss = el('select', 'dxv-by-sel dxv-size-sel')
      const names: Record<string, string> = { small: t('Small'), medium: t('Medium'), large: t('Large') }
      for (const k of CARD_SIZES) {
        const o = el('option', '', names[k])
        o.value = k
        ss.append(o)
      }
      ss.value = cardSize(v)
      ss.disabled = store.readOnly
      ss.addEventListener('change', () => {
        const next: TableView = { ...v }
        if (ss.value === 'medium') delete next.cardSize; else next.cardSize = ss.value
        save(next)
      })
      size.append(ss)
      into.prepend(label, size)
    } else if (v.kind === 'form' && !store.readOnly) {
      const on = designing.has(v.id)
      const b = button('dxv-hide dxv-design-toggle', on ? t('Preview') : t('Edit form'), () => {
        if (designing.has(v.id)) designing.delete(v.id); else designing.add(v.id)
        h.redraw()
      })
      b.setAttribute('aria-pressed', String(on))
      into.append(b)
    }
  }

  // --- typing survives a repaint --------------------------------------------

  function keepFocus(draw: () => void): void {
    const a = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null
    const key = a && board.contains(a) ? a.dataset.key : undefined
    const typed = key && 'value' in a! && a!.type !== 'checkbox' ? a!.value : undefined
    let sel: [number | null, number | null] = [null, null]
    try { if (key && a && 'selectionStart' in a) sel = [a.selectionStart, a.selectionEnd] } catch { /* a select or a date field has no caret */ }
    draw()
    if (!key) return
    const back = [...board.querySelectorAll<HTMLInputElement>('[data-key]')].find((x) => x.dataset.key === key)
    if (!back) return
    // a form field's draft is what it holds (fill() painted it from there):
    // writing the old text back would show a value Submit no longer sends,
    // e.g. after Enter submitted and the reset repainted the focused field
    if (typed !== undefined && !key.startsWith('f:') && back.value !== typed && back.tagName !== 'SELECT') back.value = typed
    back.focus()
    try { if (sel[0] !== null) back.setSelectionRange(sel[0], sel[1]) } catch { /* not a text field */ }
  }

  return { gallery, form, tools, keepFocus }
}
