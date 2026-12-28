// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The keyboard shortcuts sheet: "?" (outside a text field) and the owner's
// More menu open it. It lists what the keys do in the mode on screen, grouped
// as slides' sheet (slides/src/editor/shortcuts.ts) is: General, then the
// view's own group. It is the kernel dialog, so it is modal, Escape closes it
// and focus goes back where it was.
//
// No single-letter shortcut is added anywhere (WCAG 2.1.4): "?" is the only
// printable key this app answers to, it never fires inside a field that takes
// typing, and the sheet lists it, so it can be found and understood.
//
// Every row is a key the app (or the browser, for a native control) really
// handles today. A row added here without the key behind it is a lie the
// browser rig cannot catch; a key added elsewhere belongs here too.

import { createDialog, type Dialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import './shortcuts.css'

/** What is on screen: the owner file's three views, a form copy, a collector. */
export type ShortcutMode = 'build' | 'preview' | 'results' | 'fill' | 'collector'

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
/** Keycaps as this keyboard prints them. */
const MOD = MAC ? '⌘' : 'Ctrl'
const SHIFT = MAC ? '⇧' : 'Shift'
/** What a screen reader says for a glyph, in the reader's language (called at render, never at module scope). */
function spoken(k: string): string {
  switch (k) {
    case '⌘': return t('Command')
    case '⇧': return t('Shift')
    case '←': return t('Left arrow')
    case '→': return t('Right arrow')
    case '↑': return t('Up arrow')
    case '↓': return t('Down arrow')
    case '?': return t('Question mark')
    default: return k
  }
}

interface Row { label: string; keys: string[][] }
interface Group { title: string; rows: Row[] }

function groups(mode: ShortcutMode): Group[] {
  const owner = mode === 'build' || mode === 'preview' || mode === 'results'
  const general: Row[] = [
    { label: t('Show keyboard shortcuts (not while typing in a field)'), keys: [['?']] },
    { label: t('Move to the next control, or back'), keys: [['Tab'], [SHIFT, 'Tab']] },
    { label: t('Close a dialog or a menu'), keys: [['Esc']] },
  ]
  if (owner || mode === 'collector') general.push({ label: mode === 'collector' ? t('Save the responses into this file') : t('Save'), keys: [[MOD, 'S']] })
  if (owner) general.push({ label: t('Switch between Build, Preview and Results, on the view tabs'), keys: [['←'], ['→'], ['Home'], ['End']] })
  const out: Group[] = [{ title: t('General'), rows: general }]
  if (mode === 'build') {
    out.push({ title: t('Building'), rows: [
      { label: t('Undo the last change to the form; in a text field, undo the typing'), keys: [[MOD, 'Z']] },
      { label: t('Redo'), keys: [[MOD, SHIFT, 'Z'], [MOD, 'Y']] },
    ] })
  }
  if (mode === 'preview' || mode === 'fill' || mode === 'collector') {
    out.push({ title: t('Filling in'), rows: [
      { label: t('Choose between the options of a question'), keys: [['↑'], ['↓']] },
      { label: t('Tick or untick a box'), keys: [['Space']] },
      { label: t('One question at a time: pick the option marked with that letter, while the question has focus'), keys: [['A'], ['B'], ['C']] },
      { label: t('In a one-line answer: the next page, or Submit on the last one'), keys: [['Enter']] },
      { label: t('Move an item in a ranking: on its Move up or Move down button'), keys: [['Enter']] },
      { label: t('Go to a question named in the list of problems'), keys: [['Enter']] },
    ] })
  }
  if (mode === 'results') {
    out.push({ title: t('Results'), rows: [
      { label: t('Switch between Summary, Responses and Individual, on their tabs'), keys: [['←'], ['→'], ['Home'], ['End']] },
      { label: t('Scroll the responses table, once it has focus'), keys: [['←'], ['→'], ['↑'], ['↓']] },
      { label: t('In Individual: the previous or next response (not while typing in a field)'), keys: [['←'], ['→']] },
    ] })
    // present.ts: its keys, while the presentation is on screen
    out.push({ title: t('Presenting results'), rows: [
      { label: t('Next slide'), keys: [['→'], ['Space'], ['PageDown']] },
      { label: t('Previous slide'), keys: [['←'], ['PageUp']] },
      { label: t('First or last slide'), keys: [['Home'], ['End']] },
      { label: t('Stop presenting'), keys: [['Esc']] },
    ] })
  }
  return out
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

let openSheet: Dialog | null = null

/** Open the sheet for the mode on screen (once: a second call while it is open does nothing). */
export function openShortcuts(mode: ShortcutMode): void {
  if (openSheet?.isOpen) return
  const body = h('div', 'fm-keys')
  body.dataset.shortcuts = mode
  // the list scrolls inside the card, so Close stays in reach at its foot; it
  // takes focus first, so the arrow keys scroll it straight away
  body.tabIndex = 0
  body.setAttribute('role', 'region')
  body.setAttribute('aria-label', t('Keyboard shortcuts'))
  for (const g of groups(mode)) {
    body.append(h('h3', 'fm-keys-group', g.title))
    const list = h('ul', 'fm-keys-list')
    for (const r of g.rows) {
      const li = h('li', 'fm-keys-row')
      const keys = h('span', 'fm-keys-keys')
      r.keys.forEach((chord, i) => {
        if (i) keys.append(h('span', 'fm-keys-or', t('or')))
        const c = h('span', 'fm-keys-chord')
        c.dataset.keys = chord.join(' ')
        // one name for the chord: "Control S", not "C-t-r-l S"
        c.setAttribute('aria-label', chord.map(spoken).join(' '))
        c.setAttribute('role', 'img')
        for (const k of chord) c.append(h('kbd', '', k))
        keys.append(c)
      })
      li.append(h('span', 'fm-keys-name', r.label), keys)
      list.append(li)
    }
    body.append(list)
  }
  const close = h('button', 'fm-bar-btn fm-primary', t('Close'))
  close.type = 'button'
  const d = createDialog({ title: t('Keyboard shortcuts'), content: body, actions: [close], onClose: () => { openSheet = null } })
  d.card.classList.add('fm-keys-card')
  close.onclick = () => d.close()
  openSheet = d
  d.open()
}

/** A field where "?" is typing, not a command. */
function takesTyping(el: EventTarget | null): boolean {
  const n = el as HTMLElement | null
  if (!n || !n.tagName) return false
  if (n.isContentEditable || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT') return true
  if (n.tagName !== 'INPUT') return false
  // a box, a radio or a button has no text to type into
  return !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/.test((n as HTMLInputElement).type)
}

/** "?" opens the sheet for whatever `mode()` says is on screen. */
export function installShortcutKey(mode: () => ShortcutMode): void {
  window.addEventListener('keydown', (e) => {
    if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return
    if (takesTyping(e.target)) return
    // another dialog is open: the key is not ours to take
    if (document.querySelector('.bkd-overlay, [data-present]')) return
    if ([...document.querySelectorAll<HTMLElement>('[role="menu"]')].some((m) => m.getClientRects().length > 0)) return
    e.preventDefault()
    openShortcuts(mode())
  })
}
