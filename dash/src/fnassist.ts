// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// IN-CELL FORMULA HELP, the widget: the function list under the editor, the
// argument tooltip, and F4 — on the grid's cell editor and the formula bar.
//
// The text questions (which word, which argument, what F4 writes) are
// fnhint.ts's, pinned by scripts/test-dash-fnhint.ts; this file only reads the
// caret, draws, and writes back. Behaviour, as Excel and Sheets have it:
//
//   · typing a function name drops a list of matches under the editor —
//     prefix matches first — ↑/↓ walk it, Tab (or Enter) writes `NAME(`, a
//     click on a row does the same, Escape closes the list and KEEPS the edit;
//   · inside a call's brackets a tooltip shows the signature with the argument
//     being typed in bold;
//   · F4 cycles the reference at the caret A1 → $A$1 → A$1 → $A1 → A1.
//
// WHEN ONLY SUBSTRINGS MATCH, NOTHING IS PRE-SELECTED. `=Total` matches
// SUBTOTAL, and a list that grabbed Enter there would turn a column name the
// author meant into a function call they did not. So Tab and Enter belong to
// the list only while a row is highlighted: a prefix match highlights the first
// row at once, a substring-only list waits for ↓.
//
// ONE LISTENER SET PER ROOT, CAPTURE PHASE. The grid's cell editor is whatever
// `.dg-editing` cell is open, rebuilt on paint, so the listeners sit on the
// scroller and look at the event's target; the formula bar passes the input
// itself. Capture runs before the editor's own onkeydown (commit on Enter/Tab,
// cancel on Escape), which is what lets the list have those keys first.
//
// UNTRUSTED TEXT: the formula is the document's. Everything here is built with
// createElement + textContent; nothing is ever interpolated into HTML.

import { t } from './i18n.ts'
import { FN_SIGNATURE } from './fnsig.ts'
import { applyCompletion, completionAt, cycleAbsolute, hintAt, type Completion } from './fnhint.ts'
import './fnassist.css'

let seq = 0

/** The caret of an <input> or a contentEditable, as a text offset. */
function readCaret(el: HTMLElement): { text: string; caret: number } | null {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const caret = el.selectionStart ?? el.value.length
    if (el.selectionEnd !== null && el.selectionEnd !== caret) return null   // a selection, not a caret
    return { text: el.value, caret }
  }
  const sel = getSelection()
  if (!sel || !sel.rangeCount) return null
  const r = sel.getRangeAt(0)
  if (!r.collapsed || !el.contains(r.startContainer)) return null
  const pre = document.createRange()
  pre.selectNodeContents(el)
  pre.setEnd(r.startContainer, r.startOffset)
  return { text: el.textContent ?? '', caret: pre.toString().length }
}

function writeCaret(el: HTMLElement, text: string, caret: number): void {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.value = text
    el.setSelectionRange(caret, caret)
    return
  }
  el.textContent = text
  const node = el.firstChild ?? el
  const range = document.createRange()
  range.setStart(node, Math.min(caret, node.textContent?.length ?? 0))
  range.collapse(true)
  getSelection()?.removeAllRanges()
  getSelection()?.addRange(range)
}

export interface FormulaAssist {
  /** Close the list and the tooltip (the editor closed). */
  close(): void
  /** Re-read the caret and redraw (text changed under us). */
  refresh(): void
}

/**
 * Wire formula help onto every editor `editorOf` finds under `root`.
 * `changed` runs after the assist rewrites the editor's text itself.
 */
export function attachFormulaAssist(
  root: HTMLElement,
  editorOf: (target: EventTarget | null) => HTMLElement | null,
  changed?: (editor: HTMLElement) => void,
): FormulaAssist {
  const id = `dx-ac-${++seq}`
  const list = document.createElement('div')
  list.className = 'dx-ac'
  list.id = `${id}-list`
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', t('Functions'))
  list.hidden = true
  const rows = document.createElement('div')
  rows.className = 'dx-ac-rows'
  const foot = document.createElement('div')
  foot.className = 'dx-ac-foot'
  foot.setAttribute('aria-hidden', 'true')
  foot.textContent = t('Tab inserts · Esc closes')
  list.append(rows, foot)
  const tip = document.createElement('div')
  tip.className = 'dx-ac-tip'
  tip.id = `${id}-tip`
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true

  let editor: HTMLElement | null = null
  let comp: Completion | null = null
  let active = -1
  /** the text Escape closed the list on: stays closed until it changes */
  let dismissed: string | null = null

  const mount = (): void => {
    if (!list.isConnected) document.body.append(list)
    if (!tip.isConnected) document.body.append(tip)
  }

  /** Under the editor, kept inside the window (above it when there is no room). */
  const place = (el: HTMLElement, anchor: HTMLElement, gap = 2): void => {
    const r = anchor.getBoundingClientRect()
    const w = el.offsetWidth, h = el.offsetHeight
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight
    let left = Math.max(4, Math.min(r.left, vw - w - 4))
    let top = r.bottom + gap
    if (top + h > vh - 4 && r.top - gap - h >= 4) top = r.top - gap - h
    if (!Number.isFinite(left)) left = 4
    el.style.left = `${Math.round(left)}px`
    el.style.top = `${Math.round(top)}px`
  }

  const setAria = (): void => {
    if (!editor) return
    const open = !list.hidden
    editor.setAttribute('aria-autocomplete', 'list')
    editor.setAttribute('aria-controls', list.id)
    editor.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (open && active >= 0) editor.setAttribute('aria-activedescendant', `${id}-opt-${active}`)
    else editor.removeAttribute('aria-activedescendant')
  }

  const clearAria = (el: HTMLElement | null): void => {
    if (!el) return
    for (const a of ['aria-autocomplete', 'aria-controls', 'aria-expanded', 'aria-activedescendant']) el.removeAttribute(a)
  }

  const hideList = (): void => { list.hidden = true; comp = null; active = -1; setAria() }
  const hideTip = (): void => { tip.hidden = true }

  const close = (): void => {
    list.hidden = true; comp = null; active = -1
    hideTip()
    clearAria(editor)
    editor = null
    dismissed = null
  }

  const drawList = (): void => {
    const c = comp!
    rows.replaceChildren(...c.items.map((name, i) => {
      const row = document.createElement('div')
      row.className = 'dx-ac-item'
      row.id = `${id}-opt-${i}`
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', i === active ? 'true' : 'false')
      row.dataset.fn = name
      const b = document.createElement('b')
      b.textContent = name
      const rest = document.createElement('span')
      rest.className = 'dx-ac-args'
      const sig = FN_SIGNATURE[name] ?? `${name}()`
      rest.textContent = sig.startsWith(name) ? sig.slice(name.length) : sig
      row.append(b, rest)
      return row
    }))
  }

  const markActive = (): void => {
    rows.querySelectorAll<HTMLElement>('.dx-ac-item').forEach((row, i) => {
      row.setAttribute('aria-selected', i === active ? 'true' : 'false')
      if (i === active) row.scrollIntoView?.({ block: 'nearest' })
    })
    setAria()
  }

  // ONLY TYPING OPENS THE LIST. Every other re-read (a caret move, a click,
  // focus, F4, and above all grid.ts point mode writing `G10` after ↓ or a
  // click) may update or close a list that is already open, never open one.
  // Pointed addresses can spell a function's middle — G1, G10, OG1, OG10 are
  // all inside LOG10 — and a list opened over them took the next ↑/↓ (and
  // then Enter/Tab) away from the pointer. Excel likewise offers the list
  // only as you type a name.
  const refresh = (mayOpen = false): void => {
    const el = editor
    if (!el) return
    const at = readCaret(el)
    if (!at || !/^\s*=/.test(at.text)) { hideList(); hideTip(); return }
    if (dismissed !== null && dismissed !== at.text) dismissed = null
    const c = dismissed === null && (mayOpen || !list.hidden) ? completionAt(at.text, at.caret) : null
    if (c) {
      const same = comp && comp.items.join() === c.items.join()
      comp = c
      if (!same) active = c.items[0].startsWith(c.word.toUpperCase()) ? 0 : -1
      mount()
      drawList()
      list.hidden = false
      hideTip()
      place(list, el)
      setAria()
      return
    }
    hideList()
    const h = hintAt(at.text, at.caret)
    if (!h) { hideTip(); return }
    mount()
    tip.replaceChildren(...h.parts.map((p) => {
      if (!p.current) return document.createTextNode(p.text)
      const b = document.createElement('b')
      b.textContent = p.text
      return b
    }))
    tip.dataset.arg = String(h.arg)
    tip.hidden = false
    place(tip, el)
  }

  const accept = (i: number): void => {
    const el = editor
    const c = comp
    if (!el || !c || !c.items[i]) return
    const at = readCaret(el)
    if (!at) return
    const next = applyCompletion(at.text, c.from, c.to, c.items[i])
    writeCaret(el, next.text, next.caret)
    hideList()
    changed?.(el)
    refresh()
  }

  const stop = (e: Event): void => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation() }

  root.addEventListener('keydown', (e) => {
    const el = editorOf(e.target)
    if (!el) return
    if (editor !== el) { close(); editor = el }
    const bare = !e.ctrlKey && !e.metaKey && !e.altKey
    if (!list.hidden && comp && bare) {
      const n = comp.items.length
      if (e.key === 'ArrowDown') { stop(e); active = (active + 1) % n; markActive(); return }
      if (e.key === 'ArrowUp') { stop(e); active = active <= 0 ? n - 1 : active - 1; markActive(); return }
      if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey)) {
        if (active >= 0) { stop(e); accept(active); return }
      }
      if (e.key === 'Escape') {
        stop(e)
        dismissed = readCaret(el)?.text ?? ''
        hideList()
        refresh()
        return
      }
    }
    if (e.key === 'F4' && bare && !e.shiftKey) {
      const at = readCaret(el)
      if (!at || !/^\s*=/.test(at.text)) return
      stop(e)   // in a formula F4 belongs to the edit, ref there or not (Excel)
      const next = cycleAbsolute(at.text, at.caret)
      if (!next) return
      writeCaret(el, next.text, next.caret)
      changed?.(el)
      refresh()
    }
  }, true)

  const later = (e: Event): void => {
    const el = editorOf(e.target)
    if (!el || el.dataset.kept !== undefined) return
    if (editor !== el) { close(); editor = el }
    refresh(e.type === 'input')
  }
  root.addEventListener('input', later, true)
  root.addEventListener('keyup', (e) => {
    // ↑/↓ inside the list must not re-read (and reset) it
    if (!list.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) return
    if (['Tab', 'Enter', 'Escape', 'F4', 'Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) return
    later(e)
  }, true)
  root.addEventListener('mouseup', later, true)
  root.addEventListener('focusin', later, true)
  root.addEventListener('focusout', (e) => {
    // (`kept`: grid.ts is moving the editor into a fresh paint, not closing it)
    if (editorOf(e.target) === editor && editor?.dataset.kept === undefined) close()
  }, true)
  // Pointing at a cell (grid.ts point mode) rewrites the editor from a
  // mousedown elsewhere; re-read once the gesture ends.
  document.addEventListener('mouseup', () => { if (editor) requestAnimationFrame(() => refresh()) })

  // A row is chosen on MOUSEDOWN, with the default prevented, so the editor
  // never loses focus (a blur there is a commit).
  list.addEventListener('mousedown', (e) => {
    e.preventDefault()
    const row = (e.target as HTMLElement | null)?.closest?.('.dx-ac-item') as HTMLElement | null
    if (!row) return
    const i = [...rows.children].indexOf(row)
    if (i >= 0) accept(i)
  })

  return { close, refresh }
}
