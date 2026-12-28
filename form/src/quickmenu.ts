// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Two popups the builder opens on the spot:
//
//   openTypeMenu     the "/" quick insert: a filter field over every question
//                    type (a combobox and its listbox). Type to filter, arrows
//                    to move, Enter to choose, Esc to close. An Esc or an Enter
//                    that ends an IME composition belongs to the composition
//                    and is never taken.
//   openContextMenu  a right-click (or Shift+F10, or the context-menu key)
//                    menu at a point: kernel ui/menu.ts's menu, its trigger
//                    hidden, so rows, arrows, Esc and outside presses behave
//                    as every other menu in Bento does.
//
// Both draw with textContent only; a type's name and a page's title are text.

import { createMenu, type Menu } from '../../kernel/src/ui/menu.ts'
import { glyph } from './icons.ts'

export interface TypeChoice {
  type: string
  /** its name in the reader's language */
  name: string
}

/** True while a key belongs to an IME composition (keyCode 229 is how
 *  Safari and older Chrome say so). */
export const composing = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229

let seq = 0

/**
 * Open the type menu under `anchor`, inside `host`. `onClose` runs once, and
 * says how it closed: after `onPick` when a type was chosen, on Esc, or away
 * (a press outside, focus gone elsewhere); Tab closes it as Esc does. Returns a function that closes
 * it without choosing.
 */
export function openTypeMenu(host: HTMLElement, anchor: HTMLElement, choices: TypeChoice[],
  words: { filter: string; list: string; none: string },
  onPick: (type: string) => void, onClose: (how: 'pick' | 'escape' | 'away') => void): () => void {
  const id = `fmq-${++seq}`
  const box = document.createElement('div')
  box.className = 'fmq'
  box.dataset.quick = ''
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'fmq-filter'
  input.dir = 'auto'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.placeholder = words.filter
  input.setAttribute('aria-label', words.filter)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', `${id}-list`)
  const list = document.createElement('ul')
  list.className = 'fmq-list'
  list.id = `${id}-list`
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', words.list)
  const none = document.createElement('p')
  none.className = 'fmq-none'
  none.textContent = words.none
  none.hidden = true
  box.append(input, list, none)

  let shown: TypeChoice[] = []
  let active = 0
  let ime = false
  let done = false

  const rank = (c: TypeChoice, q: string): number => {
    if (!q) return 0
    const name = c.name.toLocaleLowerCase()
    if (name.startsWith(q)) return 1
    if (name.split(/[\s/]+/).some((w) => w.startsWith(q))) return 2
    if (name.includes(q)) return 3
    // the English key too, so "/check" finds Checkboxes in any language
    if (c.type.startsWith(q)) return 4
    return -1
  }

  const paint = (): void => {
    const q = input.value.trim().toLocaleLowerCase()
    shown = choices.map((c, i) => ({ c, i, r: rank(c, q) })).filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c)
    if (active >= shown.length) active = Math.max(0, shown.length - 1)
    list.replaceChildren()
    shown.forEach((c, i) => {
      const li = document.createElement('li')
      li.className = 'fmq-opt'
      li.id = `${id}-${i}`
      li.dataset.type = c.type
      li.setAttribute('role', 'option')
      li.setAttribute('aria-selected', String(i === active))
      if (i === active) li.classList.add('on')
      const name = document.createElement('span')
      name.textContent = c.name
      li.append(glyph(c.type, 16), name)
      li.addEventListener('mousedown', (e) => e.preventDefault())
      li.addEventListener('mousemove', () => { if (active !== i) { active = i; mark() } })
      li.addEventListener('click', () => choose(i))
      list.append(li)
    })
    none.hidden = shown.length > 0
    mark()
  }
  const mark = (): void => {
    list.querySelectorAll<HTMLElement>('.fmq-opt').forEach((li, i) => {
      li.classList.toggle('on', i === active)
      li.setAttribute('aria-selected', String(i === active))
    })
    const on = list.children[active] as HTMLElement | undefined
    if (on) {
      input.setAttribute('aria-activedescendant', on.id)
      on.scrollIntoView({ block: 'nearest' })
    } else {
      input.removeAttribute('aria-activedescendant')
    }
  }

  const close = (how: 'escape' | 'away'): void => {
    if (done) return
    done = true
    box.remove()
    document.removeEventListener('pointerdown', outside, true)
    onClose(how)
  }
  const choose = (i: number): void => {
    const c = shown[i]
    if (!c || done) return
    done = true
    box.remove()
    document.removeEventListener('pointerdown', outside, true)
    onPick(c.type)
    onClose('pick')
  }
  const outside = (e: Event): void => { if (!box.contains(e.target as Node)) close('away') }

  input.addEventListener('compositionstart', () => { ime = true })
  input.addEventListener('compositionend', () => { ime = false })
  input.addEventListener('input', () => { active = 0; paint() })
  input.addEventListener('keydown', (e) => {
    if (ime || composing(e)) return
    const n = shown.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (n) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; mark() }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(active)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close('escape')
    } else if (e.key === 'Tab') {
      // the menu is gone once Tab lands, so it would land on nothing: back
      // where "/" was typed, as Esc does
      e.preventDefault()
      close('escape')
    }
  })
  box.addEventListener('focusout', (e) => {
    if (!box.contains(e.relatedTarget as Node | null)) close('away')
  })

  host.append(box)
  paint()
  // under the anchor, or over it when there is no room below; never off screen
  const r = anchor.getBoundingClientRect()
  const vw = document.documentElement.clientWidth || window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(300, vw - 32)
  const rtl = getComputedStyle(anchor).direction === 'rtl'
  let left = rtl ? r.right - width : r.left
  left = Math.max(16, Math.min(left, vw - 16 - width))
  box.style.width = `${width}px`
  box.style.left = `${left}px`
  const h = box.offsetHeight || 320
  const below = vh - r.bottom - 8
  box.style.top = `${below >= h || below >= r.top ? r.bottom + 4 : Math.max(8, r.top - 4 - h)}px`
  input.focus()
  document.addEventListener('pointerdown', outside, true)
  return () => close('away')
}

/**
 * Open a kernel menu at a point. `fill` adds its rows. When it closes, focus
 * goes back to `restore` unless an action has put it somewhere else.
 */
export function openContextMenu(host: HTMLElement, x: number, y: number, tip: string,
  fill: (m: Menu) => void, restore: () => void): Menu {
  let m: Menu | null = null
  m = createMenu('', tip, { fill: () => { if (m) fill(m) } })
  m.root.classList.add('fmb-ctx')
  m.root.dataset.ctx = ''
  m.trigger.tabIndex = -1
  m.trigger.classList.add('fmb-ctx-trigger')
  m.root.style.left = `${x}px`
  m.root.style.top = `${y}px`
  host.append(m.root)
  m.open()
  // kept on screen: moved back by what it overhangs
  const box = m.menu.getBoundingClientRect()
  const vw = document.documentElement.clientWidth || window.innerWidth
  const over = box.bottom - (window.innerHeight - 8)
  if (over > 0) m.root.style.top = `${Math.max(8, y - over)}px`
  if (box.right > vw - 8) m.root.style.left = `${Math.max(8, x - (box.right - (vw - 8)))}px`
  if (box.left < 8) m.root.style.left = `${x + (8 - box.left)}px`
  first(m)
  const watch = new MutationObserver(() => {
    if (m!.isOpen) return
    watch.disconnect()
    const a = document.activeElement
    const lost = !a || a === document.body || m!.root.contains(a)
    m!.destroy()
    if (lost) restore()
  })
  watch.observe(m.trigger, { attributes: true, attributeFilter: ['aria-expanded'] })
  return m
}

/** Focus a menu's first row that can run. */
export function first(m: Menu): void {
  const row = [...m.menu.querySelectorAll<HTMLElement>('.bkm-item')].find((b) => b.getAttribute('aria-disabled') !== 'true')
  row?.focus()
}
