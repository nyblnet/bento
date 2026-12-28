// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// AN OPEN MENU HAS THE KEYS. The menus are opened with the mouse and leave the focus in the grid, so what was typed next went
// into a cell behind the menu, at a place nobody was looking at. One listener for all of them, the later ones too: arrows,
// Home and End move, Enter presses, Escape closes, a letter goes to the next item that begins with it, or to the menu's own
// search field. A key with Ctrl or Cmd, and F1 to F12, close the menu and do what they always do.

/** (a comment's card is no menu: it can stand open while somebody types) */
const MENUS = '.dx-pop:not(.dxc-pop), .dx-tab-menu, .dx-nb-menu, .dx-dd.open, .dxs-open'
const editable = (e: Element | null): boolean => !!e && (/^(?:TEXTAREA|SELECT)$/.test(e.tagName) || (e.tagName === 'INPUT' && !/^(?:checkbox|radio|button)$/.test((e as HTMLInputElement).type)) || (e as HTMLElement).isContentEditable)
const seen = (e: HTMLElement): boolean => e.offsetParent !== null || getComputedStyle(e).position === 'fixed'

export function installMenuKeys(o: { shut(): void; back(): void }): void {
  const open = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(MENUS)].filter(seen).pop()
  /** (the menus of the bar are part of the page: they close, and only what floats is taken away) */
  const close = (m: HTMLElement): void => { if (m.matches('.dx-dd')) o.shut(); else if (m.matches('.dxs-wrap')) m.classList.remove('dxs-open'); else m.remove() }
  /** the focus was on something that is gone now: back to the cells */
  const home = (): void => { setTimeout(() => { if (!open() && (!document.activeElement || document.activeElement === document.body)) o.back() }, 0) }
  window.addEventListener('keydown', (e) => {
    const m = open(), at = document.activeElement as HTMLElement | null
    if (!m || e.isComposing || editable(at) || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return
    const inside = m.contains(at)
    if (e.key === 'Escape' && m.matches('.dx-tab-menu, .dx-nb-menu')) { e.preventDefault(); e.stopPropagation(); close(m); home(); return } // (and nothing else)
    if (e.key === 'Escape') { setTimeout(() => { if (m.isConnected) close(m) }, 0); home(); return }
    if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) { close(m); return }
    if ((e.key === 'Enter' || e.key === ' ' || e.key === 'Tab') && inside) { if (e.key !== 'Tab') home(); return } // (the browser's: it presses, or goes on)
    e.stopPropagation()
    const field = [...m.querySelectorAll<HTMLElement>('input, textarea')].find((x) => editable(x) && seen(x))
    if (e.key.length === 1 && e.key !== ' ' && field && !(inside && at?.matches('button, a'))) { field.focus(); return } // (…and the letter lands there)
    e.preventDefault()
    const items = [...m.querySelectorAll<HTMLElement>('button, a[href], input[type="checkbox"]')].filter((x) => !(x as HTMLButtonElement).disabled && seen(x) && !x.matches('.dx-dd-trig, .dxs-open > button'))
    if (!items.length) return
    const i = at ? items.indexOf(at) : -1, on = items.findIndex((x) => x.classList.contains('dx-pop-on'))
    const to = e.key === 'ArrowDown' || e.key === 'Tab' ? (i < 0 ? Math.max(on, 0) : (i + 1) % items.length)
      : e.key === 'ArrowUp' ? (i < 0 ? (on < 0 ? items.length - 1 : on) : (i + items.length - 1) % items.length)
        : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
          : e.key.length === 1 && e.key !== ' ' ? [...items.keys()].map((k) => (i + 1 + k) % items.length).find((k) => (items[k].textContent ?? '').trim().toLowerCase().startsWith(e.key.toLowerCase())) : undefined
    if (to !== undefined) items[to].focus()
  }, true)
}
