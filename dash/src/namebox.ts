// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Name Box, the Name Manager and Create from Selection — Excel's three
// doors onto defined names. The grammar and the patches are names.ts; this
// file draws and wires.
//
// THE NAME BOX IS THE FORMULA BAR'S LEFT END (`.dx-ref`), which used to be a
// span that only reported. It is a field now, and Excel's: it shows the active
// cell (or the name the selection exactly is), `3R x 2C` while a drag is in
// progress, and Enter on what you typed goes there — or DEFINES it, when it is
// a new valid name and a range is selected.
//
// UNTRUSTED TEXT. Every name and every "refers to" comes from a document, a
// paste or a peer. All of it reaches the page through `textContent` and
// `.value`; nothing here builds markup from document content.

import './namebox.css'
import { openDialog } from './dialog.ts'
import { t } from './i18n.ts'
import type { DashDoc, DefinedName } from './model.ts'
import {
  type Box, type CreateFrom, type NameRule, boxSize, checkName, createFromSelection,
  createNamesPatch, defineNamePatch, deleteNamePatch, findName, nameForBox, parseGoto,
  parseRefersTo, refText, refersToText, renameClash, renameNamePatches, resolveRef,
} from './names.ts'
import type { Patch } from './store.ts'

/** What the Name Box needs from the grid — narrow, so a rig can fake it. */
export interface NameGrid {
  readonly isCanvas: boolean
  showingId(): string
  setSheet(id: string): void
  selectionBox(): Box
  selectRange(top: number, left: number, bottom: number, right: number): boolean
  cellValue(row: number, col: number): unknown
  focusGrid(): void
}

export interface NameStore {
  readonly doc: DashDoc
  readonly readOnly?: boolean
  commit(patches: Patch | Patch[]): void
}

export interface NameBoxHooks {
  /** a sentence for the reader, after something happened */
  notice?: (msg: string) => void
}

export interface NameBox {
  /** the grid announced a new selection; `ref` is its active cell */
  show(ref: string): void
  openManager(): void
  openCreate(): void
}

/** Why a name or a Name Box entry is refused, in the reader's language. */
export function ruleText(why: NameRule | 'nosheet' | 'notref' | 'notcanvas' | 'readonly'): string {
  switch (why) {
    case 'empty': return t('A name cannot be blank.')
    case 'long': return t('A name can be at most 255 characters long.')
    case 'cellshaped': return t('That is a cell reference (like A1 or R1C1), so it cannot be a name.')
    case 'shape': return t('A name must start with a letter, “_” or “\\”, and cannot contain spaces or symbols.')
    case 'unreachable': return t('Formulas here can only read names made of A–Z, 0–9, “_” and “.”, so this name would never be used.')
    case 'reserved': return t('That word is reserved, so it cannot be a name.')
    case 'column': return t('A dataset that uses this name has a column spelled that way, so its formulas would read the column instead.')
    case 'taken': return t('There is already a name spelled that way (names ignore case).')
    case 'nosheet': return t('There is no sheet with that name.')
    case 'notref': return t('Type a cell reference, a range or a name.')
    case 'notcanvas': return t('Names point at spreadsheet cells; a dataset’s columns already have names.')
    case 'readonly': return t('This workbook is read-only.')
  }
}

export function installNameBox(
  input: HTMLInputElement, menuBtn: HTMLButtonElement,
  store: NameStore, grid: NameGrid, hooks: NameBoxHooks = {},
): NameBox {
  let lastRef = ''
  let dragging = false

  const display = (): string => {
    const box = grid.selectionBox()
    const sz = boxSize(box)
    if (dragging && (sz.rows > 1 || sz.cols > 1)) {
      return t('{rows}R x {cols}C', { rows: String(sz.rows), cols: String(sz.cols) })
    }
    if (sz.rows > 1 || sz.cols > 1 || lastRef) {
      const named = nameForBox(store.doc, grid.showingId(), box)
      if (named) return named
    }
    return lastRef
  }
  const repaint = () => { if (document.activeElement !== input) input.value = display() }

  // A drag is a mouse held down inside the grid. Excel shows the size only
  // then; at rest it is the active cell again.
  document.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement | null)?.closest?.('.dg-scroll')) dragging = true
  }, true)
  document.addEventListener('mouseup', () => {
    if (!dragging) return
    dragging = false
    repaint()
  }, true)

  // --- the refusal tip, the same one the formula bar shows
  const tipClear = () => {
    input.classList.remove('dv-refused')
    input.removeAttribute('aria-invalid')
    document.querySelector('.dx-nb-tip')?.remove()
  }
  const refuse = (msg: string) => {
    tipClear()
    input.classList.add('dv-refused')
    input.setAttribute('aria-invalid', 'true')
    const tip = document.createElement('div')
    tip.className = 'dg-refuse-tip dx-nb-tip'
    tip.setAttribute('role', 'alert')
    tip.textContent = msg
    const r = input.getBoundingClientRect()
    tip.style.left = `${Math.round(r.left)}px`
    tip.style.top = `${Math.round(r.bottom + 4)}px`
    document.body.appendChild(tip)
  }

  const go = (sheetId: string, box: Box): boolean => {
    if (sheetId !== grid.showingId()) grid.setSheet(sheetId)
    // (a pivot, or a sheet that is left only when what is typed there is put right: the cells in view are not the ones named)
    if (sheetId !== grid.showingId()) return false
    return grid.selectRange(box.top, box.left, box.bottom, box.right)
  }
  const writable = (): boolean => !store.readOnly

  const enter = (): boolean => {
    const g = parseGoto(store.doc, input.value, grid.showingId())
    switch (g.kind) {
      case 'range':
        if (!go(g.sheetId, g.box)) { refuse(ruleText('notref')); return false }
        return true
      case 'name':
        if (!g.sheetId || !g.box || !go(g.sheetId, g.box)) {
          refuse(t('“{name}” does not refer to cells, so there is nothing to select.', { name: g.name }))
          return false
        }
        return true
      case 'define': {
        if (!writable()) { refuse(ruleText('readonly')); return false }
        if (!grid.isCanvas) { refuse(ruleText('notcanvas')); return false }
        const sheet = store.doc.sheets.find((s) => s.id === grid.showingId())
        if (!sheet) return false
        store.commit(defineNamePatch(store.doc, g.name, { ref: refText(sheet.name, grid.selectionBox()) }))
        hooks.notice?.(t('Defined “{name}”.', { name: g.name }))
        return true
      }
      case 'bad':
        refuse(ruleText(g.why))
        return false
    }
  }

  input.addEventListener('focus', () => { tipClear(); input.select() })
  input.addEventListener('input', tipClear)
  input.addEventListener('blur', () => { tipClear(); input.value = display() })
  input.addEventListener('keydown', (e) => {
    // the app's document-level key handlers must not see what is typed here
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      input.value = display()
      tipClear()
      grid.focusGrid()
      return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (enter()) {
      tipClear()
      grid.focusGrid()
      input.value = display()
    }
  })

  // --- the ▾ beside it: the names, then the two dialogs
  const closeMenu = () => document.querySelector('.dx-nb-menu')?.remove()
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    if (document.querySelector('.dx-nb-menu')) { closeMenu(); return }
    const menu = document.createElement('div')
    menu.className = 'dx-nb-menu'
    menu.setAttribute('role', 'menu')
    const item = (label: string, fn: () => void, cls = '') => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `dx-btn ${cls}`.trim()
      b.setAttribute('role', 'menuitem')
      b.textContent = label
      b.addEventListener('click', () => { closeMenu(); fn() })
      menu.append(b)
    }
    const names = Object.keys(store.doc.names ?? {}).sort((a, b) => a.localeCompare(b))
    for (const n of names) {
      item(n, () => { input.value = n; if (enter()) input.value = display() }, 'dx-nb-name')
    }
    if (names.length) menu.append(Object.assign(document.createElement('hr'), { className: 'dx-nb-sep' }))
    item(t('Name Manager…'), () => openManager())
    item(t('Create from selection…'), () => openCreate())
    const r = input.getBoundingClientRect()
    menu.style.left = `${Math.round(r.left)}px`
    menu.style.top = `${Math.round(r.bottom + 4)}px`
    document.body.append(menu)
    setTimeout(() => document.addEventListener('mousedown', function away(ev) {
      if (!(ev.target as HTMLElement).closest('.dx-nb-menu')) closeMenu()
      document.removeEventListener('mousedown', away, true)
    }, true))
  })

  // Excel: Ctrl+F3 is the Name Manager, Ctrl+Shift+F3 Create from Selection.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F3' || !(e.ctrlKey || e.metaKey) || e.altKey) return
    if (document.querySelector('[aria-modal="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    if (e.shiftKey) openCreate()
    else openManager()
  }, true)

  // --- the Name Manager ------------------------------------------------------

  function openManager(): void {
    const d = openDialog(t('Name Manager'))
    d.card.classList.add('dx-nm')
    d.card.append(d.h(t('Name Manager')))
    const filter = document.createElement('input')
    filter.type = 'search'
    filter.className = 'dx-nm-filter'
    filter.placeholder = t('Filter names')
    filter.setAttribute('aria-label', t('Filter names'))
    d.card.append(filter)

    const table = document.createElement('table')
    table.className = 'dx-nm-table'
    const head = table.createTHead().insertRow()
    for (const h of [t('Name'), t('Refers to'), t('Scope'), t('Comment')]) {
      const th = document.createElement('th')
      th.textContent = h
      head.append(th)
    }
    const body = table.createTBody()
    const wrap = document.createElement('div')
    wrap.className = 'dx-nm-list'
    wrap.append(table)
    d.card.append(wrap)

    // the edit form under the list
    const field = (label: string, cls: string) => {
      const i = document.createElement('input')
      i.className = cls
      i.spellcheck = false
      i.setAttribute('aria-label', label)
      d.card.append(d.row(label, i))
      return i
    }
    const nameIn = field(t('Name'), 'dx-nm-name')
    const refIn = field(t('Refers to'), 'dx-nm-ref')
    const noteIn = field(t('Comment'), 'dx-nm-note')
    const err = document.createElement('p')
    err.className = 'dx-nm-err'
    err.setAttribute('role', 'alert')
    d.card.append(err)

    let current: string | undefined // the key being edited; undefined = new
    const pick = (key: string | undefined) => {
      current = key
      const def = key === undefined ? undefined : store.doc.names?.[key]
      nameIn.value = key ?? ''
      if (key === undefined) {
        const sheet = store.doc.sheets.find((s) => s.id === grid.showingId())
        refIn.value = sheet && grid.isCanvas ? `=${refText(sheet.name, grid.selectionBox())}` : ''
      } else refIn.value = refersToText(def)
      noteIn.value = typeof def?.note === 'string' ? def.note : ''
      err.textContent = ''
      del.disabled = key === undefined || !writable()
      render()
    }

    const render = () => {
      body.replaceChildren()
      const q = filter.value.trim().toLowerCase()
      const names = Object.entries(store.doc.names ?? {}).sort(([a], [b]) => a.localeCompare(b))
      for (const [k, def] of names) {
        const shown = refersToText(def)
        if (q && !k.toLowerCase().includes(q) && !shown.toLowerCase().includes(q)) continue
        const tr = body.insertRow()
        tr.className = 'dx-nm-row'
        tr.tabIndex = 0
        tr.dataset.selected = k === current ? 'true' : 'false'
        for (const text of [k, shown, t('Workbook'), typeof def?.note === 'string' ? def.note : '']) {
          const td = tr.insertCell()
          td.textContent = text
        }
        tr.addEventListener('click', () => pick(k))
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(k) })
        tr.addEventListener('dblclick', () => {
          const at = typeof def?.ref === 'string' ? resolveRef(store.doc, def.ref, grid.showingId()) : null
          if (at) { d.close(); go(at.sheetId, at.box); grid.focusGrid() }
        })
      }
      if (!body.rows.length) {
        const td = body.insertRow().insertCell()
        td.colSpan = 4
        td.className = 'dx-nm-empty'
        td.textContent = names.length ? t('No names match the filter.') : t('This workbook has no names yet.')
      }
    }

    const save = () => {
      if (!writable()) { err.textContent = ruleText('readonly'); return }
      const name = nameIn.value.trim()
      const why = checkName(name, store.doc.names, current)
      if (why) { err.textContent = ruleText(why); return }
      if (current !== undefined && renameClash(store.doc, current, name) !== undefined) {
        err.textContent = ruleText('column'); return
      }
      const prev = current === undefined ? undefined : store.doc.names?.[current]
      const def = parseRefersTo(refIn.value, prev)
      if (!def) { err.textContent = t('“Refers to” cannot be blank.'); return }
      const note = noteIn.value.trim()
      const full: DefinedName = { ...def }
      if (note) full.note = note
      else delete full.note
      const patches = current === undefined
        ? [defineNamePatch(store.doc, name, full)]
        : renameNamePatches(store.doc, current, name, full)
      store.commit(patches)
      pick(findName(store.doc.names, name))
    }
    const remove = () => {
      if (current === undefined || !writable()) return
      const p = deleteNamePatch(store.doc, current)
      if (p) store.commit(p)
      pick(undefined)
      // the Delete button is disabled now, which drops focus out of the
      // dialog — and with it Escape. Put it somewhere that keeps both.
      nameIn.focus()
    }

    const newBtn = d.button(t('New'), () => { pick(undefined); nameIn.focus() })
    const saveBtn = d.button(t('Save'), save)
    saveBtn.classList.add('dx-nm-save')
    const del = d.button(t('Delete'), remove)
    del.classList.add('dx-nm-del')
    const close = d.button(t('Close'), () => d.close())
    d.card.append(d.actions(newBtn, saveBtn, del, close))
    for (const i of [nameIn, refIn, noteIn]) {
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save() } })
    }
    filter.addEventListener('input', render)
    // Open on the name the selection is, else on a new one for it.
    pick(nameForBox(store.doc, grid.showingId(), grid.selectionBox()))
    d.mount()
    filter.focus()
  }

  // --- Create from selection -------------------------------------------------

  function openCreate(): void {
    if (!grid.isCanvas) { hooks.notice?.(ruleText('notcanvas')); return }
    if (!writable()) { hooks.notice?.(ruleText('readonly')); return }
    const box = grid.selectionBox()
    const text = (r: number, c: number) => {
      const v = grid.cellValue(r, c)
      return typeof v === 'string' && v.trim() !== ''
    }
    // Excel's guess: a text label along an edge is a label.
    let topText = false
    for (let c = box.left + 1; c <= box.right; c++) if (text(box.top, c)) topText = true
    let leftText = false
    for (let r = box.top + 1; r <= box.bottom; r++) if (text(r, box.left)) leftText = true
    const opts: CreateFrom = { top: topText || !leftText, left: leftText }

    const d = openDialog(t('Create names from selection'))
    d.card.classList.add('dx-nm-create')
    d.card.append(d.h(t('Create names from values in the:')))
    const box1 = (label: string, k: keyof CreateFrom) => {
      const el = d.check(label, !!opts[k], (v) => { opts[k] = v })
      el.dataset.edge = k
      d.card.append(el)
    }
    box1(t('Top row'), 'top')
    box1(t('Left column'), 'left')
    box1(t('Bottom row'), 'bottom')
    box1(t('Right column'), 'right')
    const ok = d.button(t('OK'), () => {
      const sheet = store.doc.sheets.find((s) => s.id === grid.showingId())
      if (!sheet) return
      const r = createFromSelection(sheet.name, box, (row, col) => grid.cellValue(row, col), opts)
      const p = createNamesPatch(store.doc, r.made)
      d.close()
      if (p) store.commit(p)
      hooks.notice?.(t('Created {n} name(s).', { n: String(r.made.length) }))
      grid.focusGrid()
    })
    ok.classList.add('dx-nm-ok')
    d.card.append(d.actions(ok, d.button(t('Cancel'), () => d.close())))
    d.mount()
  }

  return {
    show(ref: string) { lastRef = ref; repaint() },
    openManager,
    openCreate,
  }
}
