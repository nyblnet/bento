// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The owner's controls for answer recall, hidden fields and prefilled links
// (recall.ts holds the rules). Kept out of builder.ts so the builder only
// calls in.
//
//   - "Insert answer…" beside a label, a help text or the confirmation
//     message: a menu of the EARLIER questions; choosing one puts its token
//     `{{<id>}}` at the caret, as if it had been typed.
//   - The line under a field that holds a token, saying what respondents see:
//     "Respondents see: Hello [Q2: Your name]".
//   - "Prefilled link…": choose values, copy the `#…` that fills them in.
//
// Nothing here is parsed as markup: textContent, value and setAttribute only.

import { t } from './i18n.ts'
import { createMenu, type Menu } from '../../kernel/src/ui/menu.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { hasRecall, type FormDoc, type Item } from './model.ts'
import { PREFILL_TYPES, paramOf, prefillFragment, recallReadable } from './recall.ts'

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export interface RecallChoice { id: string; name: string }

/** The menus this module made. The builder redraws by replacing its whole
 *  column, so a menu whose trigger has left the page is let go here. */
const menus = new Set<Menu>()
let sweeping = false
/** Let go of the menus no longer on the page. Run once the current redraw
 *  has finished: a menu still being built is not on the page yet either. */
function sweep(): void {
  if (sweeping) return
  sweeping = true
  queueMicrotask(() => {
    sweeping = false
    for (const m of menus) if (!m.root.isConnected) { m.destroy(); menus.delete(m) }
  })
}

type TextField = HTMLInputElement | HTMLTextAreaElement

/** Put `text` at the caret of `field` (over any selection), as typing would:
 *  the field's own input handler commits it. False when it would not fit. */
export function insertAtCaret(field: TextField, text: string): boolean {
  const v = field.value
  const a = field.selectionStart ?? v.length
  const b = field.selectionEnd ?? a
  const next = v.slice(0, a) + text + v.slice(b)
  if (field.maxLength > 0 && next.length > field.maxLength) return false
  field.value = next
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.focus()
  const at = a + text.length
  try { field.setSelectionRange(at, at) } catch { /* not a field with a caret */ }
  return true
}

/**
 * `wrap` (a field's label) with an "Insert answer…" menu beside it. `choices`
 * is read when the menu opens, so a renamed question shows its new name.
 * Returns `wrap` unchanged when there is nothing earlier to recall.
 */
export function withInsert(wrap: HTMLElement, field: TextField, choices: () => RecallChoice[], fieldName: string): HTMLElement {
  if (!choices().length) return wrap
  sweep()
  const menu = createMenu(t('Insert answer…'), t('Insert an earlier answer into: {field}', { field: fieldName }), {
    className: 'fm-recall-menu',
    fill: () => {
      for (const c of choices()) {
        menu.item(c.name, () => { insertAtCaret(field, `{{${c.id}}}`) })
      }
    },
  })
  menus.add(menu)
  // ArrowDown on the closed trigger opens the menu on its first row; the
  // document's own arrow handling must not then move one row further.
  menu.trigger.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' && menu.menu.contains(document.activeElement)) ev.stopPropagation()
  })
  menu.trigger.classList.add('fm-btn', 'fm-quiet', 'fm-recall-btn')
  if (field.disabled) menu.trigger.disabled = true
  const row = h('div', 'fm-recall-row')
  row.append(wrap, menu.root)
  return row
}

/** The line that says what respondents see for a text holding tokens.
 *  `update` re-reads the text; the builder runs it on every soft update. */
export function recallHint(get: () => string, name: (id: string) => string | null): { el: HTMLElement; update(): void } {
  const el = h('p', 'fm-build-hint fm-recall-hint')
  el.dir = 'auto'
  el.hidden = true
  const update = (): void => {
    const text = get()
    const on = hasRecall(text)
    el.hidden = !on
    const words = on ? t('Respondents see: {text}', { text: recallReadable(text, (id) => name(id) ?? t('a missing question')) }) : ''
    if (el.textContent !== words) el.textContent = words
  }
  return { el, update }
}

// ───────────────────────────────────────────────────────────────── prefilled link

/** "Prefilled link…": a value for each question a link can fill, and the
 *  `#…` that carries them. Only the fragment is built; nothing is saved. */
export function openPrefillDialog(doc: FormDoc, nameOf: (item: Item) => string): void {
  const body = h('div', 'fm-dialog fm-prefill')
  body.append(h('p', '', t('Choose answers to fill in ahead of time, then copy the link ending. Add it to the end of the address where the form copy is opened or hosted (for example form.html#…). Respondents can still change any answer they can see.')))
  body.append(h('p', '', t('A hidden field takes its value only from the link. It is not secret: anyone who opens the link can read or change it.')))

  const values: Record<string, string | string[]> = {}
  const items = doc.pages.flatMap((p) => p.items).filter((i) => PREFILL_TYPES.includes(i.type))
  const out = h('input', 'fm-input fm-prefill-out')
  out.type = 'text'
  out.readOnly = true
  out.spellcheck = false
  // a link reads left to right in every language
  out.dir = 'ltr'
  out.setAttribute('aria-label', t('Link ending'))
  const status = h('p', 'fm-prefill-status')
  status.setAttribute('role', 'status')
  const paint = (): void => {
    out.value = prefillFragment(doc, values)
    status.textContent = ''
  }

  const list = h('div', 'fm-prefill-list')
  let n = 0
  for (const item of items) {
    const id = `fm-prefill-${++n}`
    const row = h('div', 'fm-prefill-row')
    const cap = h('label', 'fm-build-cap', item.type === 'hidden' ? t('Hidden field: {name}', { name: paramOf(item) }) : nameOf(item))
    cap.dir = 'auto'
    cap.htmlFor = id
    row.append(cap)
    const opts = Array.isArray(item.options) ? item.options : []
    if (item.type === 'multi') {
      const fs = h('fieldset', 'fm-prefill-multi')
      fs.setAttribute('aria-label', nameOf(item))
      cap.removeAttribute('for')
      opts.forEach((o, i) => {
        const box = h('input')
        box.type = 'checkbox'
        if (i === 0) box.id = id
        box.addEventListener('change', () => {
          const had = new Set(Array.isArray(values[item.id]) ? values[item.id] as string[] : [])
          if (box.checked) had.add(o.id)
          else had.delete(o.id)
          values[item.id] = opts.filter((x) => had.has(x.id)).map((x) => x.id)
          paint()
        })
        const l = h('label', 'fm-build-check')
        const span = h('span', undefined, o.label)
        span.dir = 'auto'
        l.append(box, span)
        fs.append(l)
      })
      row.append(fs)
    } else if (item.type === 'choice' || item.type === 'dropdown' || item.type === 'yesno') {
      const pairs: Array<[string, string]> = item.type === 'yesno'
        ? [['yes', t('Yes')], ['no', t('No')]]
        : opts.map((o) => [o.id, o.label])
      const sel = h('select', 'fm-input')
      sel.id = id
      sel.append(h('option', undefined, t('No value')))
      // positions, not ids, are the DOM values
      pairs.forEach(([, label], i) => { const e = h('option', undefined, label); e.value = String(i); sel.append(e) })
      sel.options[0].value = ''
      sel.addEventListener('change', () => {
        values[item.id] = sel.value === '' ? '' : pairs[Number(sel.value)][0]
        paint()
      })
      row.append(sel)
    } else {
      const input = h('input', 'fm-input')
      input.id = id
      input.type = item.type === 'number' || item.type === 'scale' || item.type === 'rating' ? 'number'
        : item.type === 'date' ? 'date' : item.type === 'time' ? 'time' : 'text'
      if (input.type === 'text') input.dir = 'auto'
      input.addEventListener('input', () => { values[item.id] = input.value; paint() })
      row.append(input)
    }
    list.append(row)
  }
  if (!items.length) body.append(h('p', '', t('This form has no questions a link can fill in.')))
  else body.append(list)

  const outRow = h('div', 'fm-prefill-outrow')
  outRow.append(out)
  body.append(outRow, status)

  const close = h('button', 'fm-bar-btn', t('Close'))
  close.type = 'button'
  const copy = h('button', 'fm-bar-btn fm-primary', t('Copy link ending'))
  copy.type = 'button'
  copy.dataset.prefillCopy = ''
  const d = createDialog({ title: t('Prefilled link'), content: body, actions: [close, copy] })
  close.onclick = () => d.close()
  copy.onclick = () => {
    if (!out.value) { status.textContent = t('Choose at least one value first.'); return }
    void (async () => {
      let ok = false
      try { if (navigator.clipboard) { await navigator.clipboard.writeText(out.value); ok = true } } catch { ok = false }
      if (ok) { status.textContent = t('Copied'); return }
      out.focus()
      out.select()
      status.textContent = t('Copying was blocked. The link ending is selected: copy it by hand.')
    })()
  }
  paint()
  d.open()
}
