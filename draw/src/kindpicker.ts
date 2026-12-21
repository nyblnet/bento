// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The kind picker: what the Shapes menu shows, as a popup of its own, for
// Change shape (the palette's "Change shape…", and "Find a shape…" at the top
// of the right-click menu's Change shape). A field that finds a kind by its
// name here or in English, or by its group's, then the kinds by group, each
// with its outline drawn small (`kindIcon`, the same picture the Shapes menu
// and the right-click menu show, from swap.ts).
//
// It looks like the bar's menus because it IS one to the eye: the kernel's
// menu classes (`bkm`, `bkm-open`, `bkm-menu`, `bkm-item`) with the Shapes
// menu's own (`d-shapes`, `d-find`, `d-set`), opened at a point rather than
// under a button.
//
// Keys: typing filters; ↓ (or Enter, which picks the first match) leaves the
// field; the arrows, Home and End walk the rows; Enter or a click picks;
// Tab moves between the field and the rows; Escape or a press outside closes,
// and a resize places it again. Picking or Escape gives the focus back to
// `home` (the canvas). Every word is set with textContent; an icon is
// our own markup, from kinds.ts paths, never the drawing's.

import './kindpicker.css'
import { KINDS } from './kinds.ts'
import { SWAP_SETS, kindIcon, swapTargets } from './swap.ts'
import { t } from './i18n.ts'

/** Letters without accents, lower case: how a search compares. */
const plain = (v: string): string => v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

let openPicker: { close(refocus: boolean): void } | null = null

export const kindPickerIsOpen = (): boolean => !!openPicker
export function closeKindPicker(refocus = false): void { openPicker?.close(refocus) }

export interface PickerOpts {
  /** the popup's name, said by a screen reader */
  label: string
  /** the kind every target already is: its row is marked */
  current: string | null
  /** where the focus goes when it closes */
  home: HTMLElement
  /** run with the kind chosen, after the popup has closed */
  pick(kind: string): void
}

/**
 * Open the picker with its top left at viewport (x, y); `above` is where its
 * bottom goes instead when it does not fit below (the top of the selection,
 * so it never covers what it changes).
 */
export function openKindPicker(x: number, y: number, above: number, opts: PickerOpts): HTMLElement {
  closeKindPicker()
  const wrap = document.createElement('div')
  wrap.className = 'bkm bkm-open d-kindpick'
  const pop = document.createElement('div')
  pop.className = 'bkm-menu d-shapes'
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', opts.label)
  const find = document.createElement('input')
  find.className = 'd-find'
  find.type = 'search'
  find.placeholder = t('Find a shape')
  find.setAttribute('aria-label', t('Find a shape'))
  find.spellcheck = false
  find.autocomplete = 'off'
  const list = document.createElement('div')
  list.setAttribute('role', 'menu')
  list.setAttribute('aria-label', opts.label)
  const none = document.createElement('p')
  none.className = 'd-empty'
  none.setAttribute('role', 'status')
  pop.append(find, list, none)
  wrap.append(pop)

  const rows = (): HTMLButtonElement[] => [...list.querySelectorAll<HTMLButtonElement>('.bkm-item')]
  const paint = (): void => {
    const want = plain(find.value).split(/\s+/).filter(Boolean)
    list.replaceChildren()
    for (const [set, title] of SWAP_SETS) {
      const g = document.createElement('div')
      g.className = 'd-set'
      g.setAttribute('role', 'group')
      g.setAttribute('aria-label', t(title))
      for (const kind of swapTargets(set)) {
        const k = KINDS[kind]
        if (!want.every((w) => plain([t(k.name), k.name, t(title), title].join(' ')).includes(w))) continue
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'bkm-item' + (kind === opts.current ? ' bkm-selected' : '')
        b.setAttribute('role', 'menuitemradio')
        b.setAttribute('aria-checked', String(kind === opts.current))
        b.dataset.kind = kind
        b.tabIndex = -1
        const ico = document.createElement('span')
        ico.className = 'bkm-ico'
        ico.innerHTML = kindIcon(kind) // ours: a kinds.ts path, never the drawing's
        const body = document.createElement('span')
        body.className = 'bkm-body'
        const text = document.createElement('span')
        text.className = 'bkm-text'
        text.textContent = t(k.name)
        body.append(text)
        b.append(ico, body)
        b.addEventListener('click', () => choose(kind))
        g.append(b)
      }
      if (!g.childElementCount) continue
      const cap = document.createElement('div')
      cap.className = 'd-caption'
      cap.textContent = t(title)
      list.append(cap, g)
    }
    none.textContent = list.childElementCount ? '' : t('No shape matches.')
  }

  let done = false
  const close = (refocus: boolean): void => {
    if (done) return
    done = true
    openPicker = null
    document.removeEventListener('pointerdown', onDown, true)
    removeEventListener('resize', place)
    removeEventListener('blur', onAway)
    wrap.remove()
    if (refocus && opts.home.isConnected) opts.home.focus({ preventScroll: true })
  }
  const choose = (kind: string): void => { close(true); opts.pick(kind) }
  const onDown = (e: Event): void => { if (!wrap.contains(e.target as Node)) close(false) }
  const onAway = (): void => close(false)

  find.addEventListener('input', paint)
  find.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Enter') { e.preventDefault(); const r = rows()[0]; if (r) choose(r.dataset.kind!) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); rows()[0]?.focus() }
  })
  pop.addEventListener('keydown', (e) => {
    // the app's keys stay out of the picker, whatever has the focus in it
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); close(true); return }
    if (e.key === 'Tab') { e.preventDefault(); if (document.activeElement === find) rows()[0]?.focus(); else find.focus(); return }
    if (e.target === find) return
    const all = rows()
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const go = (i: number): void => { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i))]?.focus() }
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') go(at + 1)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { if (at <= 0) { e.preventDefault(); find.focus() } else go(at - 1) }
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(all.length - 1)
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && /\S/.test(e.key)) {
      // a letter typed on a row is a search
      e.preventDefault()
      find.focus()
      find.value += e.key
      paint()
    }
  })

  paint()
  wrap.style.visibility = 'hidden'
  document.body.append(wrap)
  // below the point, or above the selection; never off the window. Placed
  // again, not closed, when the window changes size: on a phone the
  // on-screen keyboard that the search field calls up is a resize.
  function place(): void {
    const pad = 8
    const vw = innerWidth, vh = innerHeight
    const room = Math.max(vh - y - pad, above - pad)
    pop.style.maxHeight = `${Math.max(120, Math.min(600, room, vh - pad * 2))}px`
    const r = pop.getBoundingClientRect()
    const top = y + r.height <= vh - pad ? y : Math.max(pad, Math.min(above, vh - pad) - r.height)
    pop.style.left = `${Math.round(Math.max(pad, Math.min(x - r.width / 2, vw - pad - r.width)))}px`
    pop.style.top = `${Math.round(Math.max(pad, top))}px`
  }
  place()
  wrap.style.visibility = ''
  // the kind in force is in view, wherever its group is in the list
  list.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest' })
  document.addEventListener('pointerdown', onDown, true)
  addEventListener('resize', place)
  addEventListener('blur', onAway)
  openPicker = { close }
  find.focus({ preventScroll: true })
  return wrap
}
