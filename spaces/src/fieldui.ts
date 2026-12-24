// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// How the field types that are not a word LOOK: a real checkbox, and an
// address that opens. Shared by every surface that draws a value — the header
// strip, a table cell, a board card, a gallery tile — so a box is one control
// and a link one element everywhere, the way a select's chip already is.
//
// The decisions about VALUES (what is checked, what is a safe link) are
// fieldkinds.ts's and are pure; this file only builds DOM from their answers,
// with createElement and textContent — nothing from the document is ever
// parsed as markup or interpolated into an attribute.

import type { FieldSpec, FieldType } from './fields.ts'
import { ICONS, type IconName } from './icons'
import { isChecked, hrefOf, coerceValue, inputTypeOf, refusalText } from './fieldkinds.ts'
import { t } from './i18n'

/** Each type's mark in a picker. */
export function fieldTypeIcon(vt: FieldType | string | undefined): IconName {
  switch (vt) {
    case 'select': return 'chevronDown'
    case 'number': return 'hash'
    case 'date': return 'calendar'
    case 'person': return 'people'
    case 'labels': return 'tag'
    case 'checkbox': return 'todo'
    case 'url': return 'globe'
    case 'email': return 'mail'
    case 'phone': return 'phone'
    case 'relation': return 'link'
    case 'rollup': return 'chart'
    case 'formula': return 'formula'
    default: return 'text'
  }
}

/**
 * A REAL checkbox for a field value.
 *
 * An `<input type="checkbox">` rather than a drawn one, so the platform's
 * own semantics (role, state, Space to toggle, forced-colours) come free.
 *
 * Where nothing may change it — a reader, a printout, a locked space — it is
 * READ-ONLY rather than disabled: `aria-readonly`, and a click that does
 * nothing. A disabled box is the platform's "not available", which Chromium
 * draws washed out — a ticked box in the reading view read as a pale grey
 * smudge beside the ink of every to-do on the same page. A fact should read
 * at full strength.
 *
 * The click is NOT handled here when it is editable. The editor owns the
 * writer: it cancels the native toggle and commits the new value through the
 * store, so one click is one commit and one undo step, and the box then
 * repaints from the document.
 */
export function checkBox(f: FieldSpec, value: unknown, editable: boolean, cls: string): HTMLInputElement {
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.className = `sp-fcheck ${cls}`
  box.checked = isChecked(value)
  const name = typeof f.label === 'string' && f.label ? f.label : String(f.key ?? '')
  box.setAttribute('aria-label', name)
  if (editable) {
    box.title = box.checked ? t('Uncheck {field}', { field: name }) : t('Check {field}', { field: name })
  } else {
    box.classList.add('sp-fcheck-ro')
    box.setAttribute('aria-readonly', 'true')
    // the native toggle, from a click, a label's click or Space, is cancelled:
    // what the box shows is what the document says, and nothing else
    box.addEventListener('click', (e) => e.preventDefault())
  }
  return box
}

/**
 * Where a box is, in words that survive a repaint.
 *
 * Ticking a box repaints the page, so the element that had focus is gone the
 * moment the value is written — and a keyboard user who pressed Space was
 * left on <body>, where the next Space scrolls the page instead of unticking
 * the box. The address is the same attributes the editor wires by (a cell's
 * page and field, a card's prop block, a header field's block), inside the
 * same view, so the focus lands on the SAME box after the paint, even when the
 * card it sits on has just moved to the other column.
 */
function boxAddress(box: HTMLElement): string {
  const q = (v: string) => `"${CSS.escape(v)}"`
  const view = box.closest<HTMLElement>('.sp-view[data-block-id]')?.dataset.blockId
  const scope = view ? `.sp-view[data-block-id=${q(view)}] ` : ''
  const d = box.dataset
  if (d.cellPage && d.cellField) {
    return `${scope}input.sp-fcheck[data-cell-page=${q(d.cellPage)}][data-cell-field=${q(d.cellField)}]`
  }
  if (d.setField) return `${scope}input.sp-fcheck[data-set-field=${q(d.setField)}]`
  const block = box.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
  if (d.editField !== undefined && block) return `[data-block-id=${q(block)}] input.sp-fcheck[data-edit-field]`
  return ''
}

/**
 * Run a box's write, and put the focus back on that box afterwards if it had
 * it. `root` is where the repainted page lives.
 */
export function keepFocus(box: HTMLElement, root: ParentNode, write: () => void): void {
  const sel = document.activeElement === box ? boxAddress(box) : ''
  write()
  if (sel) root.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true })
}

/**
 * A card's chip for a box: the box, then the field's name.
 *
 * A LABEL element, so the name is part of the target — on a card the box is
 * small and a finger aims at the word.
 */
export function checkChip(f: FieldSpec, value: unknown, editable: boolean, attrs: Record<string, string>): HTMLElement {
  const chip = document.createElement('label')
  chip.className = 'sp-issue-chip sp-issue-check' + (editable ? ' sp-fcheck-live' : '')
  const box = checkBox(f, value, editable, '')
  for (const k of Object.keys(attrs)) box.dataset[k] = attrs[k]
  chip.append(box, document.createTextNode(typeof f.label === 'string' && f.label ? f.label : String(f.key ?? '')))
  return chip
}

/**
 * The value AS a link — for a surface with no editor, where the address is the
 * whole of what there is to do with it. Null when the value opens nothing
 * (empty, or not an allowed address), and the caller draws text instead.
 */
export function valueLink(f: FieldSpec | undefined, value: unknown, cls: string): HTMLAnchorElement | null {
  const href = hrefOf(f, value)
  if (!href) return null
  const a = document.createElement('a')
  a.className = cls
  a.href = href
  a.textContent = String(value)
  outward(a, href)
  return a
}

/**
 * The small "open" mark beside an editable address.
 *
 * Where there IS an editor the value itself is the control that edits it —
 * the same button a select or a date is, so the gesture does not change with
 * the type — and opening the address is this, beside it. Null when there is
 * nothing safe to open.
 */
export function openMark(f: FieldSpec | undefined, value: unknown): HTMLAnchorElement | null {
  const href = hrefOf(f, value)
  if (!href) return null
  const a = document.createElement('a')
  a.className = 'sp-fopen'
  a.href = href
  outward(a, href)
  const what = f?.vt === 'email' ? t('Send an email') : f?.vt === 'phone' ? t('Call this number') : t('Open link')
  a.title = what
  a.setAttribute('aria-label', what)
  // the icon set is markup WE wrote, never document content
  a.innerHTML = ICONS[f?.vt === 'email' ? 'mail' : f?.vt === 'phone' ? 'phone' : 'external']
  return a
}

/** Leave the document, and leave it nothing: no opener, no referrer. */
function outward(a: HTMLAnchorElement, href: string): void {
  a.rel = 'noopener noreferrer'
  // a web address opens beside the space; mail and phone hand off to an app
  if (/^https?:/i.test(href)) a.target = '_blank'
}

/**
 * The type picker in "New property": every type as an icon and its name.
 *
 * A RADIO GROUP of buttons rather than a native select, because a select's
 * options cannot carry the icon, and ten types read faster as marks than as a
 * dropdown of words. Arrow keys move the choice (the radio-group pattern), Tab
 * leaves it.
 */
export function typePicker(
  types: FieldType[], label: (vt: FieldType) => string, initial: FieldType,
  onChange?: (vt: FieldType) => void,
): { el: HTMLElement; value: () => FieldType } {
  let current = initial
  const group = document.createElement('div')
  group.className = 'sp-ftypes'
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', t('Type'))
  const buttons: HTMLButtonElement[] = []
  const select = (vt: FieldType, focus = false) => {
    const changed = current !== vt
    current = vt
    for (const b of buttons) {
      const on = b.dataset.vt === vt
      b.setAttribute('aria-checked', String(on))
      b.tabIndex = on ? 0 : -1
      b.classList.toggle('sp-on', on)
      if (on && focus) b.focus()
    }
    if (changed) onChange?.(vt)
  }
  for (const vt of types) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'sp-ftype'
    b.dataset.vt = vt
    b.setAttribute('role', 'radio')
    const ico = document.createElement('span')
    ico.className = 'sp-ftype-ico'
    ico.setAttribute('aria-hidden', 'true')
    ico.innerHTML = ICONS[fieldTypeIcon(vt)]
    const name = document.createElement('span')
    name.textContent = label(vt)
    b.append(ico, name)
    b.addEventListener('click', () => select(vt))
    b.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
      if (!step) return
      e.preventDefault()
      // logical order, so a right-to-left reader's ArrowLeft still moves on
      const rtl = getComputedStyle(group).direction === 'rtl' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      const at = types.indexOf(current)
      select(types[(at + (rtl ? -step : step) + types.length) % types.length], true)
    })
    buttons.push(b)
    group.append(b)
  }
  select(initial)
  return { el: group, value: () => current }
}

/**
 * The one-line editor a field picker opens for anything that is not a list of
 * options: free text, a number, a date — and now an address, which is CHECKED
 * before it is written.
 *
 * Enter commits. An address that is not one is refused IN PLACE: the box stays
 * open with what was typed, marked invalid, and a sentence under it says what
 * would be accepted — so nothing is written, nothing lands on the undo stack,
 * and nothing the person typed is lost. Empty is always allowed: it clears.
 */
export function valueInput(
  pop: HTMLElement, f: FieldSpec, cur: unknown, commit: (v: unknown) => void,
): HTMLInputElement {
  const input = document.createElement('input')
  input.className = 'sp-find'
  input.type = inputTypeOf(f.vt)
  input.value = String(cur ?? '')
  input.placeholder = f.vt === 'url' ? 'https://' : f.label
  if (f.vt === 'url' || f.vt === 'email' || f.vt === 'phone') {
    input.autocomplete = 'off'
    input.spellcheck = false
  }
  input.setAttribute('aria-label', f.label)
  const note = document.createElement('div')
  note.className = 'sp-fnote'
  note.id = `sp-fnote-${Math.random().toString(36).slice(2, 9)}`
  note.setAttribute('role', 'alert')
  note.hidden = true
  input.addEventListener('input', () => {
    if (note.hidden) return
    note.hidden = true
    input.removeAttribute('aria-invalid')
    input.removeAttribute('aria-describedby')
  })
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const raw = input.value.trim()
    if (f.vt === 'number') { commit(raw === '' ? '' : Number(raw)); return }
    const c = coerceValue(f, raw)
    if (!c.ok) {
      note.textContent = refusalText(c.reason)
      note.hidden = false
      input.setAttribute('aria-invalid', 'true')
      input.setAttribute('aria-describedby', note.id)
      return
    }
    commit(c.value)
  })
  pop.append(input, note)
  return input
}
