// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Where the commands meet the person: the keys, the right-click menu, a long
// press, the palette and the sheet, all from the one list in commands.ts.
//
// HOW A RIGHT-CLICK BECOMES A MENU. A right-drag pans the canvas (canvas.ts),
// so a right press opens the menu only if it did not move. Browsers send
// `contextmenu` at different moments: on the press (Linux, macOS) or after
// the release (Windows). So a press that has not been let go waits for its
// release, and one already let go opens at once. A `contextmenu` with no
// press behind it is the keyboard's menu key or Shift+F10, which the canvas
// answers too: the menu then opens at the selection, with its first row
// focused. A finger held still for 550 ms opens it as well, and whatever
// that finger had started on the canvas is put back.
//
// WHAT A ROW DOES is its command's `run`: the menu adds nothing. A row is
// shown when its command applies and dimmed when it cannot run now.

import { closeCtxMenu, ctxMenuIsOpen, ctxMenuOpenedAt, openCtxMenu, type CtxRow } from './ctxmenu.ts'
import { MENUS, applies, dispatch, drawCommands, hint, menuFor, type Command, type Env, type MenuRow } from './commands.ts'
import { openPalette, paletteIsOpen } from './palette.ts'
import { openShortcuts } from './shortcuts.ts'
import { itemOf, type Item, type Pt } from './model.ts'
import { openKindPicker } from './kindpicker.ts'
import { swapCurrent } from './swap.ts'
import { t } from './i18n.ts'

type Given = Omit<Env, 'openPalette' | 'openShortcuts' | 'openMenu' | 'here' | 'openKindPicker'> & {
  /** commands a feature module declares itself (autolayout.ts's
   *  autoLayoutCommand()): dispatched, searched and listed like the rest */
  extra?: readonly Command[]
}

export interface Commands {
  readonly list: readonly Command[]
  /** the canvas's keydown, after the keys that depend on its state */
  canvasKey(e: KeyboardEvent): boolean
  /** run a command by id, if it applies; false when it does not */
  run(id: string): boolean
  /** the right-click menu for what is at a viewport point */
  openMenuAt(x: number, y: number): HTMLElement | null
  /** the menu for the selection (Shift+F10) */
  openMenu(): HTMLElement | null
}

const LONG_PRESS = 550

export function wireCommands(given: Given): Commands {
  const { store, canvas } = given
  /** the page point a menu was opened on, while one of its rows runs */
  let here: Pt | null = null
  let running = false
  const env: Env = {
    ...given,
    openPalette: () => { closeCtxMenu(); openPalette(list, canvas.root) },
    openShortcuts: () => { closeCtxMenu(); openShortcuts(list) },
    openMenu: () => { openMenu() },
    here: () => (running ? here : null),
    openKindPicker: () => {
      closeCtxMenu()
      const a = anchor()
      openKindPicker(a.x, a.y, a.above ?? a.y, {
        label: t('Change shape'), current: swapCurrent(store.page, store.selection), home: canvas.root,
        // the same command a menu row runs, so it is one undo step and says
        // what it left alone
        pick: (kind) => { const c = byId.get(`shape-${kind}`); if (c && applies(c)) c.run() },
      })
    },
  }
  const list = [...drawCommands(env), ...(given.extra ?? [])]
  const byId = new Map(list.map((c) => [c.id, c]))

  const rowsOf = (spec: MenuRow[], inSub = false): CtxRow[] => spec.flatMap((r): CtxRow[] => {
    if (r === 'sep') return ['sep']
    if (typeof r === 'object') return [{ label: t(r.sub), sub: rowsOf(r.ids, true) }]
    const c = byId.get(r)
    if (!c || !(c.when?.() ?? true)) return []
    return [{
      label: inSub && c.short ? c.short() : c.title(),
      hint: c.keys?.length && !inSub ? hint(c.keys[0]) : undefined,
      cmd: c.id,
      disabled: !(c.enabled?.() ?? true),
      danger: c.danger,
      checked: inSub ? c.checked?.() : undefined,
      icon: c.icon?.(),
      run: () => { running = true; try { c.run() } finally { running = false; here = null } },
    }]
  })

  /** the page and drawing the open menu was made for */
  let openFor: { page: string; doc: object } | null = null
  const show = (x: number, y: number, item: Item | null, at: Pt, keyboard: boolean, above?: number): HTMLElement | null => {
    here = at
    const m = openCtxMenu(x, y, rowsOf(MENUS[menuFor(item, store.selection)]), { label: t('Menu'), keyboard, restore: canvas.root, above })
    openFor = m ? { page: store.pageId, doc: store.doc } : null
    return m
  }
  // its rows were decided for one page: another page, or another drawing,
  // closes it rather than let "Add here" or Delete act on what is now shown
  store.on('view', () => {
    if (openFor && ctxMenuIsOpen() && (store.pageId !== openFor.page || store.doc !== openFor.doc)) closeCtxMenu()
    if (!ctxMenuIsOpen()) openFor = null
  })

  /** What is under a viewport point: it joins the selection the way a click
   *  would, so the menu acts on what was clicked. Empty paper clears it. */
  const openMenuAt = (x: number, y: number): HTMLElement | null => {
    const p = canvas.toPage(x, y)
    const it = canvas.hit(p)
    if (!it) store.select([])
    else if (!store.selection.has(it.id)) store.select([it.id])
    return show(x, y, it, p, false)
  }

  /** By keyboard: at the bottom of the selection, or the middle of the view. */
  const openMenu = (): HTMLElement | null => {
    const { x, y, at, above } = anchor()
    const first = [...store.selection].map((id) => itemOf(store.page, id)).find(Boolean) ?? null
    return show(x, y, first, at, true, above)
  }
  /** Where a popup for the selection opens: under it, or under the middle of
   *  the view; `above` is the top of the selection, for one that does not fit. */
  function anchor(): { x: number; y: number; at: Pt; above?: number } {
    const r = canvas.root.getBoundingClientRect()
    const v = canvas.viewBox()
    const b = store.selection.size ? canvas.contentBounds(store.selection) : null
    const at: Pt = b ? { x: b.x + b.w / 2, y: b.y + b.h } : { x: v.x + v.w / 2, y: v.y + v.h / 2 }
    const s = canvas.toScreen(at)
    const x = r.left + Math.min(Math.max(s.x, 8), r.width - 8)
    const y = r.top + Math.min(Math.max(s.y + (b ? 6 : 0), 8), r.height - 8)
    // too low for the menu: it goes above the selection instead
    const above = b ? r.top + Math.max(canvas.toScreen({ x: b.x, y: b.y }).y - 6, 8) : undefined
    return { x, y, at, above }
  }

  // ── the pointer
  const root = canvas.root
  let press: { x: number; y: number; moved: boolean; up: boolean; pending: boolean } | null = null
  let finger: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null
  const dropFinger = (): void => { if (finger) clearTimeout(finger.timer); finger = null }
  const longPress = (): void => {
    const f = finger
    dropFinger()
    if (!f) return
    canvas.cancelDrag()
    openMenuAt(f.x, f.y)
  }
  /** the last press of any button: a Mac's Ctrl-click is a right-click that
   *  arrives as a left press */
  let last = { x: 0, y: 0, at: -1e9 }
  root.addEventListener('pointerdown', (e) => {
    last = { x: e.clientX, y: e.clientY, at: performance.now() }
    if (e.button === 2) press = { x: e.clientX, y: e.clientY, moved: false, up: false, pending: false }
    if (e.pointerType !== 'touch') return
    // a second finger is a pinch, never a press
    if (finger) { dropFinger(); return }
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(longPress, LONG_PRESS) }
  })
  root.addEventListener('pointermove', (e) => {
    if (press && !press.up && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.moved = true
    if (finger?.id === e.pointerId && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > 10) dropFinger()
  })
  const up = (e: PointerEvent): void => {
    if (finger?.id === e.pointerId) dropFinger()
    if (e.button !== 2 || !press) return
    const p = press
    p.up = true
    if (p.pending) { press = null; if (!p.moved) openMenuAt(e.clientX, e.clientY) }
  }
  root.addEventListener('pointerup', up)
  root.addEventListener('pointercancel', (e) => { if (finger?.id === e.pointerId) dropFinger(); press = null })
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    // a finger held down: the browser's own long press came first
    if (finger) { longPress(); return }
    // the same gesture, already answered
    if (ctxMenuIsOpen() && performance.now() - ctxMenuOpenedAt() < 400) return
    if (press && !press.up) { press.pending = true; return }
    if (press) { const p = press; press = null; if (!p.moved) openMenuAt(e.clientX, e.clientY); return }
    if (performance.now() - last.at < 800 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6) { openMenuAt(e.clientX, e.clientY); return }
    openMenu()
  })

  // ── keys anywhere else in the app: the 'app' commands
  const typing = (): boolean => {
    const a = document.activeElement as HTMLElement | null
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)
  }
  addEventListener('keydown', (e) => {
    // a dialog, the palette or a menu has the keys
    if (e.defaultPrevented || ctxMenuIsOpen() || paletteIsOpen() || document.querySelector('.bkd-overlay')) return
    if (forward(e)) return
    dispatch(list, e, { canvas: false, typing: typing() })
  })

  /* KEYS WITH NO HOME. After the file opens, after a click on the bar's
     background, or once a menu row that had the focus has gone, the focus is
     on <body>, and a person who presses R, Enter or ⌘D gets nothing at all.
     So a key pressed there is the canvas's: the canvas takes the focus (so
     the key's release, Space's above all, reaches it too) and the press is
     handed to it as if it had been its own. The same for a key a button of
     the chrome has no use for (a letter, a ⌘ chord, Delete): after a click on
     the zoom or the outline button, R still picks the rectangle. A key a
     button or a tab uses itself (Enter, Space, the arrows, Tab, Escape, the
     menu key) stays the button's, and Tab on <body> stays the browser's. */
  const OWN = new Set(['Enter', ' ', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'ContextMenu', 'F10'])
  const forward = (e: KeyboardEvent): boolean => {
    if (e.isComposing || !canvas.root.isConnected) return false
    const a = document.activeElement as HTMLElement | null
    const nowhere = !a || a === document.body || a === document.documentElement
    if (nowhere ? e.key === 'Tab' : a.tagName !== 'BUTTON' || OWN.has(e.key)) return false
    // a button inside a popup, a dialog or a menu keeps every key
    if (a?.closest?.('[role="dialog"], [role="menu"], [role="listbox"], .bkm-menu, .d-ctx')) return false
    if (document.querySelector('.bkm.bkm-open')) return false
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return false
    canvas.root.focus({ preventScroll: true })
    const again = new KeyboardEvent('keydown', {
      key: e.key, code: e.code, location: e.location, repeat: e.repeat,
      ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey,
      bubbles: true, cancelable: true,
    })
    canvas.root.dispatchEvent(again)
    if (again.defaultPrevented) e.preventDefault()
    return true
  }

  return {
    list,
    canvasKey: (e) => (ctxMenuIsOpen() || paletteIsOpen() ? false : dispatch(list, e, { canvas: true, typing: false })),
    run: (id) => {
      const c = byId.get(id)
      if (!c || !applies(c)) return false
      c.run()
      return true
    },
    openMenuAt,
    openMenu,
  }
}
