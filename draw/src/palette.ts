// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The command palette (⌘K, or / when not typing): one field that finds any
// command by name, in the reader's language or in English, and runs it.
// ↑↓ choose, Enter runs, Escape closes and gives the focus back.
//
// The list is commands.ts's; this file only shows it. Recently run commands
// come first while the field is empty, kept by this browser (never the file).

import './commands.css'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { GROUPS, caps, rank, type Command } from './commands.ts'
import { t } from './i18n.ts'

const RECENT = 'bento-draw-cmd-recent'
let seq = 0

export function paletteIsOpen(): boolean { return !!document.querySelector('.d-cmdk-overlay') }

/** `home`: where the focus goes back to when the palette was opened from
 *  nowhere (the body) or from a menu row that has since gone: the canvas. */
export function openPalette(cmds: readonly Command[], home?: HTMLElement): HTMLElement {
  document.querySelector('.d-cmdk-overlay')?.remove()
  const opener = document.activeElement as HTMLElement | null
  const id = `d-cmdk-${++seq}`
  const overlay = document.createElement('div')
  overlay.className = 'd-cmdk-overlay'
  const box = document.createElement('div')
  box.className = 'd-cmdk'
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  box.setAttribute('aria-label', t('Command palette'))
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'd-cmdk-input'
  input.placeholder = t('Type a command…')
  input.setAttribute('aria-label', t('Command palette'))
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', id)
  input.spellcheck = false
  input.autocomplete = 'off'
  const list = document.createElement('ul')
  list.className = 'd-cmdk-list'
  list.id = id
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', t('Commands'))
  box.append(input, list)
  overlay.append(box)

  const groupName = new Map(GROUPS.map(([g, en]) => [g, en]))
  let shown: Command[] = []
  let at = 0
  const paint = (): void => {
    shown = rank(cmds, input.value, lsJson<string[]>(RECENT, []))
    at = Math.min(at, Math.max(0, shown.length - 1))
    list.replaceChildren(...shown.map((c, i) => {
      const li = document.createElement('li')
      li.id = `${id}-${i}`
      li.className = 'd-cmdk-row'
      li.setAttribute('role', 'option')
      li.setAttribute('aria-selected', String(i === at))
      li.dataset.cmd = c.id
      const name = document.createElement('span')
      name.className = 'd-cmdk-name'
      name.textContent = c.title()
      const group = document.createElement('span')
      group.className = 'd-cmdk-group'
      group.textContent = t(groupName.get(c.group) ?? '')
      li.append(name, group)
      if (c.keys?.length) {
        const keys = document.createElement('span')
        keys.className = 'd-keys'
        for (const k of caps(c.keys[0])) {
          const kbd = document.createElement('kbd')
          kbd.textContent = k
          keys.append(kbd)
        }
        li.append(keys)
      }
      // pointerdown, not click: the field must keep the focus until it runs
      li.addEventListener('pointerdown', (e) => { e.preventDefault(); runAt(i) })
      li.addEventListener('pointermove', () => { if (at !== i) { at = i; mark() } })
      return li
    }))
    if (!shown.length) {
      const li = document.createElement('li')
      li.className = 'd-cmdk-empty'
      li.setAttribute('role', 'status')
      li.textContent = t('No command matches.')
      list.append(li)
    }
    mark()
  }
  const mark = (): void => {
    list.querySelectorAll('[role="option"]').forEach((n, i) => n.setAttribute('aria-selected', String(i === at)))
    if (shown.length) input.setAttribute('aria-activedescendant', `${id}-${at}`)
    else input.removeAttribute('aria-activedescendant')
    list.children[at]?.scrollIntoView?.({ block: 'nearest' })
  }
  // Escape and a run give the focus back to where ⌘K was pressed; a click
  // elsewhere keeps its own
  const close = (restore: boolean): void => {
    overlay.remove()
    if (!restore) return
    const back = opener && opener !== document.body && opener.isConnected && opener.getClientRects().length ? opener : home
    back?.focus({ preventScroll: true })
  }
  const runAt = (i: number): void => {
    const c = shown[i]
    if (!c) return
    close(true)
    lsSetJson(RECENT, [c.id, ...lsJson<string[]>(RECENT, []).filter((x) => x !== c.id)].slice(0, 8))
    c.run()
  }
  input.addEventListener('input', () => { at = 0; paint() })
  input.addEventListener('keydown', (e) => {
    e.stopPropagation() // the app's keys stay out of the field
    if (e.isComposing) return // Enter ends an IME composition; it does not run
    const n = Math.max(1, shown.length)
    if (e.key === 'Escape') { e.preventDefault(); close(true) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % n; mark() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = (at - 1 + n) % n; mark() }
    else if (e.key === 'PageDown') { e.preventDefault(); at = Math.min(n - 1, at + 8); mark() }
    else if (e.key === 'PageUp') { e.preventDefault(); at = Math.max(0, at - 8); mark() }
    else if (e.key === 'Enter') { e.preventDefault(); runAt(at) }
    else if (e.key === 'Tab') e.preventDefault() // the field is all there is
  })
  input.addEventListener('blur', () => setTimeout(() => { if (overlay.isConnected && !box.contains(document.activeElement)) close(false) }, 0))
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) { e.preventDefault(); close(true) } })
  document.body.append(overlay)
  paint()
  input.focus()
  return overlay
}
