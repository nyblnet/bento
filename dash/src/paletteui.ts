// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The command palette's box: ⌘K / ⇧⌘P opens it, ↑↓ choose, Enter runs, Esc
// closes and hands focus back to the grid. The registry and the matcher are in
// palette.ts, which has no DOM so a rig can read it; this file is the drawing.
//
// The box is slides' (editor/commands.ts `openPalette`) in dash's tokens: a
// combobox input over a listbox, `aria-activedescendant` naming the chosen
// row, the shortcut chips at the row's end. One difference, and it is dash's
// menu rule rather than a taste: a command that cannot run on the sheet on
// screen is GREYED WITH ITS REASON, never hidden — main.ts `gateActions` does
// the same to the bar, because a control that vanishes reads as a missing
// feature while a greyed one that says "Charts bind to a dataset's columns —
// this is a spreadsheet" teaches the difference the two kinds exist for.
// Greyed rows sort after the live ones so Enter on the first row always runs.

import { t } from './i18n.ts'
import { keyToAction, type KeyChord } from './select.ts'
import { chips } from './help.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import {
  COMMANDS, rank, bumpRecent, chordOf, type Chord, type CommandSpec, type HookId,
} from './palette.ts'

export interface PaletteHost {
  app: HTMLElement
  readOnly: () => boolean
  /** the kind of the sheet on screen ('table', 'canvas', 'pivot', '' for none) */
  kind: () => string
  /** the verbs main.ts owns, each a call to what the menu item calls */
  hooks: Record<HookId, () => void>
  /** why a hook cannot run right now — '' (or absent) when it can */
  can?: Partial<Record<HookId, () => string | null>>
  /** put focus on the grid's cursor cell */
  focusGrid: () => void
}

/** Per viewer, never in the document — like the locale and the theme. */
const RECENT = 'bento-dash-cmd-recent'

const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

const toKeyChord = (c: Chord): KeyChord =>
  ({ key: c.key, mod: c.mod ? 'either' : 'none', shift: !!c.shift, alt: !!c.alt })

let openBox: { close: (restore: boolean) => void } | null = null

/** Is the palette on screen? (for the rig and for main.ts's Escape routing) */
export function paletteOpen(): boolean { return openBox !== null }

export function installPalette(host: PaletteHost): { open: () => void } {
  const { app } = host

  const button = (act: string): HTMLButtonElement | null =>
    app.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)

  /** '' = runs; null = not offered at all (a control this build does not show). */
  const reasonFor = (c: CommandSpec): string | null => {
    const r = c.route
    if ('act' in r) {
      const b = button(r.act)
      if (!b || b.hidden) return null
      // the bar's own answer, from tabs.ts's table: disabled with its reason as
      // the tooltip (`gateActions`), or the read-only lock
      return b.disabled ? (b.title || t('This action needs a dataset sheet, and the sheet on screen is not one.')) : ''
    }
    if (c.write && host.readOnly()) return t('This workbook is open read-only, so its sheets cannot be changed.')
    if (c.table && host.kind() !== 'table') return t('This action needs a dataset sheet, and the sheet on screen is not one.')
    if ('hook' in r) {
      const can = host.can?.[r.hook]
      return can ? can() : ''
    }
    return ''
  }

  const run = (c: CommandSpec): void => {
    const r = c.route
    if ('act' in r) { button(r.act)?.click(); return }
    if ('hook' in r) { host.hooks[r.hook](); return }
    // A KEY ROUTE IS THE KEY. Dispatched at the focused grid cell, so it meets
    // the same capture listeners (find.ts, tabs.ts, panels.ts) and the same
    // bubble listeners (main.ts's fill / paste special / text to columns, the
    // grid's own map) a real key press does.
    host.focusGrid()
    const mac = isMac()
    const ev = new KeyboardEvent('keydown', {
      key: r.key.key, bubbles: true, cancelable: true,
      metaKey: !!r.key.mod && mac, ctrlKey: !!r.key.mod && !mac,
      shiftKey: !!r.key.shift, altKey: !!r.key.alt,
    })
    ;(document.activeElement ?? document.body).dispatchEvent(ev)
  }

  const open = (): void => {
    if (openBox) return
    shut()
    // A CELL BEING EDITED IS COMMITTED FIRST, the way leaving it any other way
    // commits it (grid.ts: `cell.onblur = () => finish(true)`). Not doing so
    // left the palette stuck: focusing the field blurred the cell, the cell's
    // commit handed focus back to the grid, and the field never had it — so
    // typing went into the sheet behind a modal that no key could close. A
    // commit the cell REFUSES (validation, a formula that does not parse)
    // keeps the editor and its reason on screen, and the palette stays shut:
    // the edit is the thing to finish first, as in Excel, whose dialogs do not
    // open over a cell in Edit mode.
    const editing = document.activeElement as HTMLElement | null
    if (editing?.isContentEditable) {
      editing.blur()
      if ((document.activeElement as HTMLElement | null)?.isContentEditable) return
    }
    const opener = document.activeElement as HTMLElement | null
    const overlay = document.createElement('div')
    overlay.className = 'dx-cmdk-overlay'
    const box = document.createElement('div')
    box.className = 'dx-cmdk'
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-label', t('Command palette'))
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'dx-cmdk-input'
    input.placeholder = t('Type a command…')
    input.spellcheck = false
    input.autocomplete = 'off'
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-autocomplete', 'list')
    input.setAttribute('aria-controls', 'dx-cmdk-list')
    input.setAttribute('aria-label', t('Command palette'))
    const list = document.createElement('ul')
    list.className = 'dx-cmdk-list'
    list.id = 'dx-cmdk-list'
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', t('Command palette'))
    box.append(input, list)
    overlay.appendChild(box)

    // gated once per open: nothing the reader can do while typing here changes
    // which sheet is on screen
    const why = new Map<string, string>()
    const offered: CommandSpec[] = []
    for (const c of COMMANDS) {
      const r = reasonFor(c)
      if (r === null) continue
      why.set(c.id, r)
      offered.push(c)
    }

    let shown: CommandSpec[] = []
    let at = 0
    const paint = (): void => {
      const ranked = rank(offered, input.value, lsJson<string[]>(RECENT, []))
      shown = [...ranked.filter((c) => !why.get(c.id)), ...ranked.filter((c) => !!why.get(c.id))]
      at = Math.min(at, Math.max(0, shown.length - 1))
      list.replaceChildren(...shown.map((c, i) => {
        const li = document.createElement('li')
        li.id = `dx-cmdk-${i}`
        li.className = 'dx-cmdk-row'
        li.setAttribute('role', 'option')
        li.setAttribute('aria-selected', String(i === at))
        li.dataset.cmd = c.id
        const reason = why.get(c.id) ?? ''
        const text = document.createElement('span')
        text.className = 'dx-cmdk-text'
        const name = document.createElement('span')
        name.className = 'dx-cmdk-name'
        name.textContent = t(c.label)
        text.appendChild(name)
        if (reason) {
          li.setAttribute('aria-disabled', 'true')
          const sub = document.createElement('span')
          sub.className = 'dx-cmdk-why'
          sub.textContent = reason
          text.appendChild(sub)
        }
        li.appendChild(text)
        const chord = chordOf(c)
        if (chord) {
          const keys = document.createElement('span')
          keys.className = 'dx-cmdk-keys'
          for (const k of chips([toKeyChord(chord)])) {
            const kbd = document.createElement('kbd')
            kbd.textContent = k
            keys.appendChild(kbd)
          }
          li.appendChild(keys)
        }
        li.addEventListener('mousedown', (e) => { e.preventDefault(); runAt(i) })
        li.addEventListener('mousemove', () => {
          if (at !== i) { at = i; mark() }
        })
        return li
      }))
      if (!shown.length) {
        const li = document.createElement('li')
        li.className = 'dx-cmdk-empty'
        li.textContent = t('No matching command')
        list.appendChild(li)
      }
      mark()
    }
    /** move the highlight without rebuilding the rows */
    const mark = (): void => {
      list.querySelectorAll('[role="option"]').forEach((li, i) => li.setAttribute('aria-selected', String(i === at)))
      if (shown.length) input.setAttribute('aria-activedescendant', `dx-cmdk-${at}`)
      else input.removeAttribute('aria-activedescendant')
      ;(list.children[at] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' })
    }

    // Esc and a run hand focus back: to the control ⌘K was pressed in, or to
    // the grid's cursor when it was pressed over the grid (or the page).
    const close = (restore: boolean): void => {
      overlay.remove()
      window.removeEventListener('keydown', trap, true)
      openBox = null
      if (!restore) return
      if (opener && opener.isConnected && opener !== document.body && !opener.closest('.dg-scroll')) {
        opener.focus({ preventScroll: true })
      } else host.focusGrid()
    }
    const runAt = (i: number): void => {
      const c = shown[i]
      if (!c || why.get(c.id)) return
      lsSetJson(RECENT, bumpRecent(lsJson<string[]>(RECENT, []), c.id))
      close(true)
      run(c)
    }
    const step = (d: number): void => {
      if (!shown.length) return
      at = (at + d + shown.length) % shown.length
      mark()
    }
    input.addEventListener('input', () => { at = 0; paint() })
    // ONE KEY HANDLER, on the WINDOW in the capture phase: that runs before
    // every document listener in the app (help.ts's ?, tabs.ts's [, find's ⌘F,
    // the grid's map), so none of them can act behind the dialog. Stopping the
    // event there stops nothing the browser does by default — typed letters
    // still land in the field.
    const trap = (e: KeyboardEvent): void => {
      if (!box.contains(e.target as Node)) {
        // Focus is somewhere it should not be while a modal is up. Never a
        // trap with no exit: Esc and the toggle still close the box.
        if (e.key === 'Escape' || keyToAction(e)?.kind === 'palette') {
          e.preventDefault(); e.stopPropagation(); close(true)
        }
        return
      }
      e.stopPropagation()
      if (e.isComposing || e.keyCode === 229) return    // Enter ends an IME composition
      if (keyToAction(e)?.kind === 'palette') { e.preventDefault(); close(true) }
      else if (e.key === 'Escape') { e.preventDefault(); close(true) }
      else if (e.key === 'ArrowDown') { e.preventDefault(); step(1) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1) }
      else if (e.key === 'PageDown') { e.preventDefault(); step(Math.min(8, shown.length - 1 - at) || 0) }
      else if (e.key === 'PageUp') { e.preventDefault(); step(-Math.min(8, at)) }
      else if (e.key === 'Enter') { e.preventDefault(); runAt(at) }
      else if (e.key === 'Tab') e.preventDefault()        // modal: focus stays in the field
    }
    window.addEventListener('keydown', trap, true)
    input.addEventListener('blur', () => setTimeout(() => {
      if (openBox && !box.contains(document.activeElement)) close(false)
    }, 0))
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(true) } })
    document.body.appendChild(overlay)
    openBox = { close }
    paint()
    input.focus()
    // Belt and braces for the stuck-open case above: a dialog whose field could
    // not take focus is a modal nobody can type into. Take it down at once.
    if (document.activeElement !== input) close(false)
  }

  /** Shut the bar's dropdowns and the floating menus before the palette covers them. */
  function shut(): void {
    for (const dd of app.querySelectorAll('.dx-dd.open')) dd.classList.remove('open')
    document.querySelector('.dx-pop')?.remove()
  }

  // ⌘K / ⇧⌘P — the map (select.ts) says which keys; this only listens.
  // On the WINDOW in the capture phase: ahead of every document listener, so
  // neither the grid nor a cell editor sees the chord.
  window.addEventListener('keydown', (e) => {
    if (keyToAction(e)?.kind !== 'palette') return
    if (openBox) return                           // the trap above handles the toggle
    // another modal owns the keyboard (a dialog, the password gate)
    if (document.querySelector('[aria-modal="true"], .dx-about-back, .dx-ask-back')) return
    e.preventDefault()
    e.stopImmediatePropagation()
    open()
  }, true)

  return { open }
}
