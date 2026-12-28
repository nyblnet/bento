// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Focus that survives a row repaint.
//
// A message row is redrawn as a NEW node whenever what it shows changes: a
// reaction (anyone's, arriving live), a pin, an edit, a thread's count, a
// file's bytes. A node that is replaced, or moved, takes the focus with it,
// and the browser drops it on <body>: a keyboard user loses their place and a
// screen reader starts over from the top of the page. So the view holds the
// focus before it places a list's rows and puts it back after:
//
//   the same control      every control in a row carries `data-ctl`, a key
//                         that names what it does, not where it is: 'reply',
//                         'pin', 'react' (the picker's button), 'react:👍' (a
//                         reaction chip), 'pick:👍' (an emoji in the open
//                         picker), 'thread', 'quote', 'file:2'. The new row's
//                         control with the same key takes the focus. A link
//                         in the message's text has no key of its own: it is
//                         'link:<n>', the n-th link of the row.
//   a near one            a key the new row lacks falls back along ctlChain():
//                         the chip of a reaction just taken back goes to the
//                         React button, an emoji picked goes to its chip.
//   the row               a row that held the focus itself (a roving tabindex
//                         puts it there) gets it back, tabindex and all; a
//                         row whose controls are all gone does too.
//   a neighbour           the message was deleted: the next row still there,
//                         else the one before.
//   the composer          nothing is left: the caller's fallback.
//
// The keys are compared as strings, never built into a selector: a reaction's
// emoji is another person's text.

export interface HeldFocus {
  /** the message id of the row that held the focus */
  id: string
  /** the data-ctl keys to try in the new row, in order (empty: the row itself) */
  ctls: string[]
  /** the element that had it, to tell "still focused" from "lost" */
  had: HTMLElement
  /** the ids of the other rows, nearest first: after it, then before it */
  near: string[]
}

/** The keys to try for a control that had the focus, best first. Pure. */
export function ctlChain(ctl: string): string[] {
  if (!ctl) return []
  const at = ctl.indexOf(':')
  const kind = at < 0 ? ctl : ctl.slice(0, at)
  const what = at < 0 ? '' : ctl.slice(at + 1)
  // an emoji picked lands on its chip; a chip that is gone (the last of that
  // reaction taken back) lands on the React button that brings it back
  if (kind === 'pick') return [ctl, 'react:' + what, 'react']
  if (kind === 'react' && what) return [ctl, 'react']
  // a file at an index that is gone: the first file still there
  if (kind === 'file' && what) return [ctl, 'file:0']
  return [ctl]
}

/** The ids of the rows around `index`, nearest first, the following side
 *  before the preceding one at equal distance. Pure. */
export function nearOrder(ids: string[], index: number): string[] {
  const out: string[] = []
  for (let d = 1; d < ids.length; d++) {
    if (index + d < ids.length) out.push(ids[index + d])
    if (index - d >= 0) out.push(ids[index - d])
  }
  return out
}

/** A row's controls with their keys, in order: every `data-ctl` element, and
 *  every link in the message's text as 'link:<n>'. */
function controls(row: HTMLElement): Array<[string, HTMLElement]> {
  const out: Array<[string, HTMLElement]> = []
  let links = 0
  for (const n of row.querySelectorAll<HTMLElement>('[data-ctl], a[href]')) {
    if (n.dataset.ctl !== undefined) out.push([n.dataset.ctl, n])
    else if (!n.closest('[data-ctl]')) out.push(['link:' + links++, n])
  }
  return out
}

const rowsOf = (list: HTMLElement): HTMLElement[] =>
  [...list.children].filter((n): n is HTMLElement => n instanceof HTMLElement && n.classList.contains('tk-msg') && !!n.dataset.id)

/** What held the focus in `list`, before its rows are replaced. Null when the
 *  focus is not on a message row or inside one. */
export function holdFocus(list: HTMLElement): HeldFocus | null {
  const a = document.activeElement
  if (!(a instanceof HTMLElement) || !list.contains(a)) return null
  const rows = rowsOf(list)
  const row = rows.find((r) => r.contains(a))
  if (!row) return null
  const ctl = a === row ? '' : controls(row).find(([, n]) => n === a || n.contains(a))?.[0] ?? ''
  const ids = rows.map((r) => r.dataset.id!)
  return { id: row.dataset.id!, ctls: ctlChain(ctl), had: a, near: nearOrder(ids, ids.indexOf(row.dataset.id!)) }
}

const usable = (n: HTMLElement): boolean =>
  !(n as HTMLButtonElement).disabled && !n.hidden && n.isConnected

// ---- the tab stop ------------------------------------------------------------
//
// One message of a list takes Tab: the one the reader was last at, kept BY ITS ID,
// since its row is a new node after a reaction, a pin or an edit. Gone, it is the
// nearest message that is there. Until the reader has been at one, it is the newest;
// after that a message arriving does not move it.

const stops = new WeakMap<HTMLElement, { id?: string; ids: string[] }>()

/** Place the tab stop. Call it after every placement of `list`'s rows. */
export function rove(list: HTMLElement): void {
  const rows = rowsOf(list)
  if (!rows.length) return // search results, or nothing yet: the stop is kept
  const s = stops.get(list) ?? { ids: [] }
  const has = new Set(rows.map((r) => r.dataset.id!))
  if (s.id !== undefined && !has.has(s.id)) {
    const at = s.ids.indexOf(s.id)
    s.id = at < 0 ? undefined : nearOrder(s.ids, at).find((id) => has.has(id))
  }
  s.ids = rows.map((r) => r.dataset.id!)
  stops.set(list, s)
  const id = s.id ?? s.ids.at(-1)
  for (const r of rows) r.tabIndex = r.dataset.id === id ? 0 : -1
}

/** The stop follows the focus: onto a message, or any control in one. */
export function keepStop(list: HTMLElement): void {
  list.addEventListener('focusin', (e) => {
    const row = rowsOf(list).find((r) => r.contains(e.target as Node))
    if (!row) return
    const s = stops.get(list) ?? { ids: rowsOf(list).map((r) => r.dataset.id!) }
    s.id = row.dataset.id
    stops.set(list, s)
    for (const r of rowsOf(list)) r.tabIndex = r === row ? 0 : -1
  })
}

/** Where a roving tabindex is in use (one row of the list at tabindex 0), the
 *  tab stop moves to the row the focus is put back in, so Tab and the arrows
 *  carry on from there whichever of the two runs last. Without one, nothing
 *  is changed. */
function claimStop(rows: HTMLElement[], row: HTMLElement): void {
  if (!rows.some((r) => r.tabIndex === 0)) return
  for (const r of rows) if (r.hasAttribute('tabindex') || r === row) r.tabIndex = r === row ? 0 : -1
}

/** Focus `n`, which may sit in a part of its row drawn only while the row is
 *  hovered or holds the focus (the action bar). With no box it cannot take
 *  the focus, and it gets no box until the row holds the focus: so each
 *  hidden ancestor is drawn for the call, then left to the stylesheet again
 *  (`:focus-within` keeps it drawn from then on). */
function focusIn(n: HTMLElement, row: HTMLElement): void {
  const shown: HTMLElement[] = []
  for (let p = n.parentElement; p && p !== row; p = p.parentElement)
    if (getComputedStyle(p).display === 'none') { p.style.display = 'block'; shown.push(p) }
  n.focus({ preventScroll: true })
  for (const p of shown) p.style.removeProperty('display')
}

/**
 * A control that opens a dialog (Delete) gets the focus back from it when it
 * closes, but the dialog takes the focus out of the row first, and a control
 * in the row's action bar is then no longer drawn and cannot take it back:
 * the focus falls to <body>. Keep the control's part of the row drawn until
 * the focus is back on it.
 */
export function keepDrawn(ctl: HTMLElement): void {
  const row = ctl.closest<HTMLElement>('.tk-msg')
  if (!row || !row.contains(ctl)) return
  const kept: HTMLElement[] = []
  for (let p = ctl.parentElement; p && p !== row; p = p.parentElement) {
    p.style.display = getComputedStyle(p).display
    kept.push(p)
  }
  ctl.addEventListener('focus', () => { for (const p of kept) p.style.removeProperty('display') }, { once: true })
}

/** Focus a row itself. A row that is not focusable yet (no roving tabindex)
 *  becomes focusable by script only (tabindex -1), out of the Tab order. */
function focusRow(row: HTMLElement): void {
  if (!row.hasAttribute('tabindex')) row.tabIndex = -1
  row.focus({ preventScroll: true })
}

/**
 * Put the focus back after `list`'s rows were placed. Does nothing when the
 * focus is still where it was, or when something took it on purpose (an edit
 * box, a dialog): only a focus that fell to <body> is restored.
 * `fallback` runs when no row is left to take it.
 */
export function restoreFocus(list: HTMLElement, held: HeldFocus | null, fallback: () => void): void {
  if (!held) return
  const a = document.activeElement
  if (a === held.had && held.had.isConnected) return
  if (a && a !== document.body) return
  const all = rowsOf(list)
  const rows = new Map(all.map((r) => [r.dataset.id!, r]))
  const row = rows.get(held.id)
  if (row) {
    const ctls = controls(row).filter(([, n]) => usable(n))
    const hit = held.ctls.map((want) => ctls.find(([k]) => k === want)?.[1]).find((c) => c)
    claimStop(all, row)
    if (hit) focusIn(hit, row)
    else focusRow(row)
    return
  }
  for (const id of held.near) {
    const n = rows.get(id)
    if (n) { claimStop(all, n); focusRow(n); return }
  }
  fallback()
}
