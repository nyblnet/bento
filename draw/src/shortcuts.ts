// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The keyboard shortcuts sheet (?): every command that has keys, by group,
// with a field that finds a row by its words or by its keys ("ctrl d",
// "⇧⌘z"). The rows come from commands.ts, so the sheet cannot say a key the
// app does not answer to; the keys that depend on what the canvas is doing,
// and the gestures, are commands.ts GESTURES.
//
// Built on the kernel's dialog (focus trap, Escape, focus given back).

import './commands.css'
import { createDialog, type Dialog } from '../../kernel/src/ui/dialog.ts'
import { GESTURES, GROUPS, MAC, caps, type Command, type Group } from './commands.ts'
import { t } from './i18n.ts'

interface Row { group: Group; label: string; en: string; chords: string[][] }

const SPOKEN: Record<string, string> = { '⌘': 'Command', '⇧': 'Shift', '⌥': 'Option', '⌫': 'Backspace', '↵': 'Enter', '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down', '☰': 'Menu' }
/** ⌘ cmd command ctrl control → mod, ⇧ shift, ⌥ alt option: a query and a
 *  chord compared either way. */
const NORM: Record<string, string> = { '⌘': 'mod', cmd: 'mod', command: 'mod', ctrl: 'mod', control: 'mod', '⇧': 'shift', shift: 'shift', '⌥': 'alt', alt: 'alt', option: 'alt', opt: 'alt' }
const tokens = (s: string): string[] =>
  (s.toLowerCase().match(/command|control|option|shift|cmd|ctrl|alt|opt|esc|del|enter|tab|f\d+|[⌘⇧⌥]|[^\s+]/gu) ?? []).map((k) => NORM[k] ?? k)
const same = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join() === [...b].sort().join()

function rows(cmds: readonly Command[]): Row[] {
  const out: Row[] = []
  for (const c of cmds) {
    if (!c.keys?.length || c.menuOnly) continue
    out.push({ group: c.group, label: t(c.en), en: c.en, chords: c.keys.map((k) => caps(k)) })
  }
  for (const g of GESTURES) {
    out.push({ group: g.group, label: t(g.en), en: g.en, chords: [...(g.keys ?? []).map((k) => caps(k)), ...(g.words ?? []).map((w) => [t(w)])] })
  }
  return out
}

let current: Dialog | null = null

export function openShortcuts(cmds: readonly Command[]): Dialog {
  current?.close()
  const all = rows(cmds)
  const body = document.createElement('div')
  body.className = 'd-keysheet'
  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'd-keysheet-search'
  search.placeholder = t('Find a shortcut')
  search.setAttribute('aria-label', t('Find a shortcut'))
  const list = document.createElement('div')
  list.className = 'd-keysheet-list'
  const empty = document.createElement('p')
  empty.className = 'd-hint'
  empty.setAttribute('role', 'status')
  body.append(search, list, empty)

  const rowEl = (r: Row): HTMLElement => {
    const el = document.createElement('div')
    el.className = 'd-keysheet-row'
    el.setAttribute('role', 'listitem')
    const name = document.createElement('span')
    name.className = 'd-keysheet-name'
    name.textContent = r.label
    const keys = document.createElement('span')
    keys.className = 'd-keys'
    r.chords.forEach((chord, i) => {
      if (i) { const or = document.createElement('span'); or.className = 'd-keys-or'; or.textContent = t('or'); keys.append(or) }
      for (const k of chord) { const kbd = document.createElement('kbd'); kbd.textContent = k; keys.append(kbd) }
    })
    el.append(name, keys)
    el.setAttribute('aria-label', `${r.label}: ${r.chords.map((c) => c.map((k) => SPOKEN[k] ?? k).join(' ')).join(` ${t('or')} `)}`)
    return el
  }
  const matches = (r: Row, q: string): boolean => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const hay = `${r.label} ${r.en}`.toLowerCase()
    if (words.every((w) => hay.includes(w))) return true
    const k = tokens(q)
    return k.length > 0 && r.chords.some((c) => same(tokens(c.join(' ')), k))
  }
  const paint = (): void => {
    const q = search.value.trim()
    const parts: HTMLElement[] = []
    for (const [g, en] of GROUPS) {
      const these = all.filter((r) => r.group === g && (!q || matches(r, q)))
      if (!these.length) continue
      const sec = document.createElement('section')
      sec.className = 'd-keysheet-group'
      const h = document.createElement('h3')
      h.textContent = t(en)
      const ul = document.createElement('div')
      ul.setAttribute('role', 'list')
      ul.setAttribute('aria-label', t(en))
      ul.append(...these.map(rowEl))
      sec.append(h, ul)
      parts.push(sec)
    }
    list.replaceChildren(...parts)
    empty.textContent = parts.length ? '' : t('No shortcut matches.')
  }
  search.addEventListener('input', paint)
  // Escape in a filled field empties it first, as a search field does. The
  // dialog listens on the document in the capture phase, so this listens on
  // the window, which comes before it.
  const onEsc = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || document.activeElement !== search || !search.value) return
    e.preventDefault()
    e.stopPropagation()
    search.value = ''
    paint()
  }
  addEventListener('keydown', onEsc, true)
  paint()
  const done = document.createElement('button')
  done.type = 'button'
  done.className = 'd-btn d-primary'
  done.textContent = t('Done')
  const note = document.createElement('p')
  note.className = 'd-hint d-keysheet-mod'
  note.textContent = MAC ? '' : t('On a Mac, Ctrl is ⌘.')
  body.append(note)
  const dlg = createDialog({ title: t('Keyboard shortcuts'), content: body, actions: [done], onClose: () => { removeEventListener('keydown', onEsc, true); if (current === dlg) current = null } })
  dlg.card.classList.add('d-keysheet-card')
  done.addEventListener('click', () => dlg.close())
  current = dlg
  dlg.open()
  search.focus()
  return dlg
}
