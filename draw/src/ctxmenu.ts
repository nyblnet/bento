// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The context menu: one floating list, opened at a point, gone at the next
// press anywhere else. It renders rows and runs what is chosen; WHAT the rows
// are is decided by whoever opens it (menus.ts, from commands.ts MENUS). The
// structure is slides' editor/ctxmenu.ts; what it adds is the keyboard
// (arrows, Home, End, Enter, Space, a submenu on → and back on ←) and
// submenus, which a connector's route and tips need.
//
// One at a time: a module-level singleton, so a second right-click replaces
// the first menu wherever it came from.
//
// Every word on a row is set with textContent. Icons and hints are ours.

import './commands.css'

export type CtxRow =
  | 'sep'
  | {
    label: string
    /** a key hint, greyed at the end */
    hint?: string
    /** the command this row runs; lands on data-cmd */
    cmd?: string
    disabled?: boolean
    danger?: boolean
    /** a radio row, and whether it is the one in force */
    checked?: boolean
    /** a small picture of our own (a kind's outline), never the drawing's */
    icon?: string
    run?: () => void
    sub?: CtxRow[]
  }

interface Open { root: HTMLElement; detach: () => void; restore: HTMLElement | null; at: number }
let open: Open | null = null

export const ctxMenuIsOpen = (): boolean => !!open
/** When the open menu was opened (performance.now()), or -1. */
export const ctxMenuOpenedAt = (): number => open?.at ?? -1

/** Close the open menu, if any. `refocus` gives the focus back to where it was. */
export function closeCtxMenu(refocus = false): void {
  const o = open
  if (!o) return
  open = null
  o.detach()
  o.root.remove()
  if (refocus && o.restore?.isConnected) o.restore.focus({ preventScroll: true })
}

/** Drop leading, trailing and doubled separators, and submenus with nothing in them. */
export function tidy(rows: CtxRow[]): CtxRow[] {
  const out: CtxRow[] = []
  for (const r of rows) {
    if (r === 'sep') { if (out.length && out[out.length - 1] !== 'sep') out.push(r); continue }
    if (r.sub) { const sub = tidy(r.sub); if (!sub.length) continue; out.push({ ...r, sub }); continue }
    out.push(r)
  }
  while (out.length && out[out.length - 1] === 'sep') out.pop()
  return out
}

const items = (menu: HTMLElement): HTMLButtonElement[] =>
  [...menu.children].filter((n): n is HTMLButtonElement => n instanceof HTMLButtonElement && !n.disabled)

/**
 * Open a menu at a viewport point. `label` names it for a screen reader.
 * `keyboard`: it was opened by a key, so the first row takes the focus (a
 * pointer user gets the focus on the menu itself, and no ring).
 */
export function openCtxMenu(x: number, y: number, rows: CtxRow[], opts: { label: string; keyboard?: boolean; restore?: HTMLElement | null; above?: number }): HTMLElement | null {
  closeCtxMenu()
  const list = tidy(rows)
  if (!list.length) return null
  const menus: HTMLElement[] = []

  const build = (rows: CtxRow[], level: number, label: string): HTMLElement => {
    const menu = document.createElement('div')
    menu.className = 'd-ctx'
    menu.setAttribute('role', 'menu')
    menu.setAttribute('aria-label', label)
    menu.tabIndex = -1
    menu.dataset.level = String(level)
    for (const row of rows) {
      if (row === 'sep') {
        const s = document.createElement('div')
        s.className = 'd-ctx-sep'
        s.setAttribute('role', 'separator')
        menu.append(s)
        continue
      }
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'd-ctx-item' + (row.danger ? ' d-ctx-danger' : '')
      b.setAttribute('role', row.checked !== undefined ? 'menuitemradio' : 'menuitem')
      if (row.checked !== undefined) b.setAttribute('aria-checked', String(row.checked))
      b.disabled = !!row.disabled
      if (row.cmd) b.dataset.cmd = row.cmd
      b.tabIndex = -1
      const mark = document.createElement('span')
      mark.className = 'd-ctx-mark'
      mark.setAttribute('aria-hidden', 'true')
      if (row.checked) mark.textContent = '✓'
      const text = document.createElement('span')
      text.className = 'd-ctx-text'
      text.textContent = row.label
      b.append(mark)
      if (row.icon) {
        const ico = document.createElement('span')
        ico.className = 'd-ctx-ico'
        ico.setAttribute('aria-hidden', 'true')
        ico.innerHTML = row.icon
        b.append(ico)
      }
      b.append(text)
      if (row.hint) {
        const k = document.createElement('kbd')
        k.textContent = row.hint
        b.append(k)
      }
      if (row.sub) {
        b.setAttribute('aria-haspopup', 'menu')
        b.setAttribute('aria-expanded', 'false')
        const arrow = document.createElement('span')
        arrow.className = 'd-ctx-arrow'
        arrow.setAttribute('aria-hidden', 'true')
        arrow.textContent = '›'
        b.append(arrow)
        const sub = row.sub
        const show = (focus: boolean): void => {
          closeFrom(level + 1)
          const m = build(sub, level + 1, row.label)
          b.setAttribute('aria-expanded', 'true')
          document.body.append(m)
          const r = b.getBoundingClientRect()
          place(m, r.right - 2, r.top - 5, r.left + 2)
          menus[level + 1] = m
          if (focus) items(m)[0]?.focus()
        }
        b.addEventListener('click', () => show(true))
        b.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') show(false) })
        b.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); show(true) } })
      } else {
        // a row without a submenu closes any open from this level
        b.addEventListener('pointerenter', () => closeFrom(level + 1))
        // click, not pointerdown: the dismissal below listens to pointerdown
        b.addEventListener('click', () => { closeCtxMenu(true); row.run?.() })
      }
      menu.append(b)
    }
    menu.addEventListener('keydown', (e) => onKey(e, menu, level))
    return menu
  }

  const closeFrom = (level: number): void => {
    for (let i = menus.length - 1; i >= level; i--) {
      menus[i]?.remove()
      menus.length = i
      menus[i - 1]?.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false')
    }
  }

  const onKey = (e: KeyboardEvent, menu: HTMLElement, level: number): void => {
    const rows = items(menu)
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const go = (i: number): void => { e.preventDefault(); rows[(i + rows.length) % rows.length]?.focus() }
    if (e.key === 'ArrowDown') go(at < 0 ? 0 : at + 1)
    else if (e.key === 'ArrowUp') go(at < 0 ? rows.length - 1 : at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(rows.length - 1)
    else if (e.key === 'ArrowLeft' && level > 0) {
      e.preventDefault()
      const opener = menus[level - 1]?.querySelector<HTMLElement>('[aria-expanded="true"]')
      closeFrom(level)
      opener?.focus()
    } else if (e.key === 'Tab') { e.preventDefault(); closeCtxMenu(true) }
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // a letter goes to the next row that starts with it, as in any menu
      const k = e.key.toLocaleLowerCase()
      const next = rows.findIndex((r, i) => i > at && r.textContent?.trim().toLocaleLowerCase().startsWith(k))
      const first = rows.findIndex((r) => r.textContent?.trim().toLocaleLowerCase().startsWith(k))
      if (next >= 0 || first >= 0) go(next >= 0 ? next : first)
    } else return
    // a key the menu answered is not the canvas's
    e.stopPropagation()
  }

  const root = build(list, 0, opts.label)
  root.classList.add('d-ctx-root')
  menus[0] = root
  root.style.visibility = 'hidden'
  document.body.append(root)
  // `above`: where its bottom goes when it does not fit below (the top of
  // the selection it was opened for, so it never covers it)
  place(root, x, y, x, opts.above ?? y)
  root.style.visibility = ''

  // Dismissal, in the capture phase, so a press anywhere closes the menu
  // before that press does anything else. A wheel or a resize would leave it
  // pointing at the wrong thing.
  const inside = (t: EventTarget | null): boolean => menus.some((m) => m?.contains(t as Node))
  const onDown = (e: Event): void => { if (!inside(e.target)) closeCtxMenu() }
  const onDocKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    e.stopPropagation() // Escape closes THIS, not the selection behind it
    e.preventDefault()
    const level = menus.length - 1
    if (level > 0) {
      const opener = menus[level - 1]?.querySelector<HTMLElement>('[aria-expanded="true"]')
      closeFrom(level)
      opener?.focus()
    } else closeCtxMenu(true)
  }
  const onAway = (e: Event): void => { if (!inside(e.target)) closeCtxMenu() }
  const onBlur = (): void => closeCtxMenu()
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('keydown', onDocKey, true)
  document.addEventListener('wheel', onAway, true)
  addEventListener('resize', onBlur)
  addEventListener('blur', onBlur)
  open = {
    root,
    restore: opts.restore ?? (document.activeElement as HTMLElement | null),
    at: performance.now(),
    detach: () => {
      for (const m of menus) m?.remove()
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onDocKey, true)
      document.removeEventListener('wheel', onAway, true)
      removeEventListener('resize', onBlur)
      removeEventListener('blur', onBlur)
    },
  }
  if (opts.keyboard) items(root)[0]?.focus()
  else root.focus({ preventScroll: true })
  return root
}

/**
 * Put a menu at (x, y), flipped back inside the window when it would hang off
 * an edge: to the other side of `flipX` (a submenu flips to the left of its
 * row), or up from `flipY`. Flipping rather than clamping keeps the pointer outside
 * the menu, so the next click does not land on a row by accident.
 */
function place(menu: HTMLElement, x: number, y: number, flipX = x, flipY = y): void {
  const m = menu.getBoundingClientRect()
  const pad = 8
  const vw = innerWidth, vh = innerHeight
  let left = x, top = y
  if (left + m.width > vw - pad) left = flipX - m.width
  if (top + m.height > vh - pad) top = Math.max(pad, flipY - m.height)
  if (m.height > vh - pad * 2) {
    top = pad
    menu.style.maxHeight = `${vh - pad * 2}px`
    menu.style.overflowY = 'auto'
  }
  menu.style.left = `${Math.round(Math.max(pad, Math.min(left, vw - pad - m.width)))}px`
  menu.style.top = `${Math.round(Math.max(pad, top))}px`
}
