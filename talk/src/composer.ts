// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The composer's formatting: a toolbar, its keys, and a help card.
//
// What a command writes is decided in format.ts (pure, and only talk's own
// markdown subset). This module puts it on screen and applies it to a
// textarea through the browser's own editing, so ⌘Z takes a command back
// like anything typed, and the composer's `input` handlers (grow, draft,
// typing, the @ list) run as they would for typing.
//
// Whether the toolbar shows is the READER's (viewer.ts's rule): one choice in
// this browser's storage, for every talk, never in the file. Everything here
// is built from constants and t(); nothing a peer wrote reaches this module.

import { t } from './i18n.ts'
import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { FORMATS, applyFormat, editedText, formatForKey, type FormatCommand, type FormatId } from './format.ts'
import './composer.css'

const PREF = 'bento-talk-format-bar'

const isMac = (): boolean => /Mac|iP(hone|ad|od)/.test(navigator.platform)

/** The key a command answers to, as this platform writes it. */
export function keyLabel(f: FormatCommand): string {
  return isMac() ? '⌘' + (f.shift ? '⇧' : '') + f.key : 'Ctrl+' + (f.shift ? 'Shift+' : '') + f.key
}

/** The formatting keys, for the shortcut sheet: what each does, and its key. */
export const formatKeys = (): Array<[string, string]> => FORMATS.map((f) => [label(f.id), keyLabel(f)])

function label(id: FormatId): string {
  switch (id) {
    case 'bold': return t('Bold')
    case 'italic': return t('Italic')
    case 'strike': return t('Strikethrough')
    case 'code': return t('Code')
    case 'codeblock': return t('Code block')
    case 'quote': return t('Quote')
    case 'list': return t('Bulleted list')
  }
}

/** What each command writes, shown in the help card: the marks around its
 *  own name, so the card needs no words of its own. */
function syntax(id: FormatId): string {
  const w = label(id)
  switch (id) {
    case 'bold': return `**${w}**`
    case 'italic': return `*${w}*`
    case 'strike': return `~~${w}~~`
    case 'code': return '`' + w + '`'
    case 'codeblock': return '```\n' + w + '\n```'
    case 'quote': return '> ' + w
    case 'list': return '- ' + w
  }
}

// constant markup only (see view.ts's note): the toolbar's glyphs
const GLYPH: Record<FormatId | 'help' | 'toggle', string> = {
  bold: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M6 4h5a3 3 0 010 6H6zM6 10h6a3 3 0 010 6H6z" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linejoin="round"/></svg>',
  italic: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M9 4h6M5 16h6M12 4l-4 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
  strike: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 10h14M14 6c-.5-1.5-2-2.3-4-2.3-2.3 0-4 1.2-4 3 0 1 .5 1.7 1.4 2.2M6 14c.5 1.5 2 2.3 4 2.3 2.3 0 4-1.2 4-3" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linecap="round"/></svg>',
  code: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M7 5l-5 5 5 5M13 5l5 5-5 5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  codeblock: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M8 8l-2 2 2 2M12 8l2 2-2 2" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  quote: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 15c2.5-1 3.5-3 3.5-5.5V6H4v4h3.5M11.5 15c2.5-1 3.5-3 3.5-5.5V6h-3.5v4H15" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  list: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="4" cy="5" r="1.3" fill="currentColor"/><circle cx="4" cy="10" r="1.3" fill="currentColor"/><circle cx="4" cy="15" r="1.3" fill="currentColor"/><path d="M8 5h9M8 10h9M8 15h9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  help: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="7.2" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M8 8a2 2 0 113 1.7c-.7.4-1 .9-1 1.6" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="10" cy="14" r="1" fill="currentColor"/></svg>',
  toggle: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M2 15l4-10 4 10M3.5 11.5h5M12 9.5c.6-.8 1.5-1.2 2.5-1.2 1.5 0 2.5.9 2.5 2.4V15M17 12.2c-3.2 0-5 .6-5 1.6 0 .8.7 1.3 1.8 1.3 1.6 0 3.2-1 3.2-2.9" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** Is the toolbar shown? On unless this reader turned it off. */
export const formatBarOn = (): boolean => lsGet(PREF) !== 'off'

/** Run a command on a textarea's selection. */
export function runFormat(input: HTMLTextAreaElement, id: FormatId): void {
  const before = input.value
  const edit = applyFormat(before, input.selectionStart, input.selectionEnd, id)
  const want = editedText(before, edit)
  input.focus()
  input.setSelectionRange(edit.from, edit.to)
  // through the browser's editing, so it is one step of the undo history
  let done = false
  try { done = edit.text ? document.execCommand('insertText', false, edit.text) : document.execCommand('delete') } catch { done = false }
  if (!done || input.value !== want) {
    input.value = want
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  input.setSelectionRange(edit.selStart, edit.selEnd)
}

/** The keys alone, for a field with no toolbar (the box a message is edited in). */
export function wireFormatKeys(input: HTMLTextAreaElement): void {
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.defaultPrevented) return
    const id = formatForKey(e, isMac() ? e.metaKey : e.ctrlKey)
    if (!id) return
    e.preventDefault()
    runFormat(input, id)
  })
}

/**
 * A toolbar is one stop on the Tab path (WAI-ARIA toolbar): Tab reaches the
 * button last used, and the arrows, Home and End move between them. Without
 * it, Shift+Tab from the composer crossed eight buttons to leave it.
 */
function rove(bar: HTMLElement, items: HTMLButtonElement[]): void {
  const at = (b: HTMLButtonElement): void => { for (const x of items) x.tabIndex = x === b ? 0 : -1 }
  at(items[0])
  bar.addEventListener('focusin', (e) => { const b = items.find((x) => x === e.target); if (b) at(b) })
  bar.addEventListener('keydown', (e) => {
    const i = items.indexOf(e.target as HTMLButtonElement)
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return
    const back = getComputedStyle(bar).direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
    const fwd = back === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft'
    const to = e.key === fwd ? (i + 1) % items.length : e.key === back ? (i - 1 + items.length) % items.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1
    if (to < 0) return
    e.preventDefault()
    at(items[to])
    items[to].focus()
  })
}

interface Bar { show(on: boolean): void; relabel(): void }
const bars = new Set<Bar>()

/** Re-say every toolbar's words, after the language changed. */
export function relabelComposers(): void { for (const b of bars) b.relabel() }

function setBarPref(on: boolean): void {
  lsSet(PREF, on ? 'on' : 'off')
  for (const b of bars) b.show(on)
}

/**
 * Give a composer its formatting: the keys, a toolbar over the text (with
 * the Enter/Shift+Enter hint and a help card), and the button that shows or
 * hides it. `form` holds `input` and its send button.
 */
export function wireComposer(form: HTMLFormElement, input: HTMLTextAreaElement): void {
  wireFormatKeys(input)

  const bar = el('div', 'tk-fmt')
  bar.setAttribute('role', 'toolbar')
  const buttons = new Map<FormatId, HTMLButtonElement>()
  for (const f of FORMATS) {
    const b = el('button', 'tk-fmt-btn')
    b.type = 'button'
    b.dataset.fmt = f.id
    b.innerHTML = GLYPH[f.id] // a constant
    // the text keeps its focus and its selection
    b.onmousedown = (e) => e.preventDefault()
    b.onclick = () => runFormat(input, f.id)
    buttons.set(f.id, b)
    bar.appendChild(b)
  }
  const help = el('button', 'tk-fmt-btn tk-fmt-helpbtn')
  help.type = 'button'
  help.innerHTML = GLYPH.help // a constant
  help.setAttribute('aria-expanded', 'false')
  help.onmousedown = (e) => e.preventDefault()
  const hint = el('span', 'tk-fmt-hint')
  bar.append(el('span', 'tk-fmt-sep'), help, hint)
  rove(bar, [...buttons.values(), help])

  const toggle = el('button', 'tk-btn tk-icon tk-fmt-toggle')
  toggle.type = 'button'
  toggle.innerHTML = GLYPH.toggle // a constant
  toggle.onmousedown = (e) => e.preventDefault()
  toggle.onclick = () => setBarPref(!formatBarOn())

  form.insertBefore(bar, input)
  const send = form.querySelector('button[type=submit]')
  form.insertBefore(toggle, send)

  // ---- the help card: what talk's markdown is, and the keys for it ----
  let card: HTMLElement | null = null
  const closeCard = (): void => {
    card?.remove()
    card = null
    help.setAttribute('aria-expanded', 'false')
  }
  const openCard = (): void => {
    card = el('div', 'tk-fmt-card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', t('Formatting help'))
    card.appendChild(el('div', 'tk-fmt-card-head', t('Formatting help')))
    const table = card.appendChild(el('div', 'tk-fmt-rows'))
    for (const f of FORMATS) {
      const row = table.appendChild(el('div', 'tk-fmt-row'))
      row.dataset.fmt = f.id
      row.appendChild(el(f.id === 'codeblock' ? 'pre' : 'code', 'tk-fmt-src', syntax(f.id)))
      row.appendChild(el('kbd', '', keyLabel(f)))
    }
    card.appendChild(el('p', 'tk-fmt-note', t('A web or mailto address becomes a link by itself.')))
    card.appendChild(el('p', 'tk-fmt-note', t('In an empty box, ↑ edits your last message.')))
    card.appendChild(el('p', 'tk-fmt-note', t('Enter to send · Shift+Enter for a new line')))
    form.appendChild(card)
    help.setAttribute('aria-expanded', 'true')
  }
  help.onclick = () => { if (card) closeCard(); else openCard() }
  // Esc puts the card away before it means anything else in the composer
  form.addEventListener('keydown', (e) => {
    if (card && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCard() }
  }, true)
  document.addEventListener('pointerdown', (e) => {
    if (card && !card.contains(e.target as Node) && !help.contains(e.target as Node)) closeCard()
  })

  const self: Bar = {
    show(on) {
      bar.hidden = !on
      form.classList.toggle('tk-fmt-on', on)
      toggle.setAttribute('aria-pressed', String(on))
      toggle.title = on ? t('Hide formatting') : t('Show formatting')
      if (!on) closeCard()
    },
    relabel() {
      bar.setAttribute('aria-label', t('Formatting'))
      for (const f of FORMATS) {
        const b = buttons.get(f.id)!
        b.title = `${label(f.id)} (${keyLabel(f)})`
        b.setAttribute('aria-label', label(f.id))
        b.setAttribute('aria-keyshortcuts', (isMac() ? 'Meta+' : 'Control+') + (f.shift ? 'Shift+' : '') + f.key)
      }
      help.title = t('Formatting help')
      help.setAttribute('aria-label', t('Formatting help'))
      hint.textContent = t('Enter to send · Shift+Enter for a new line')
      toggle.setAttribute('aria-label', t('Formatting'))
      toggle.title = formatBarOn() ? t('Hide formatting') : t('Show formatting')
      if (card) { closeCard(); openCard() }
    },
  }
  bars.add(self)
  self.relabel()
  self.show(formatBarOn())
}
