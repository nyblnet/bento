// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Message deleted · Undo": the toast that follows a delete of your own
// message. What is held and how it goes back is undo.ts (pure); this is the
// toast, its timer and its key.
//
// · The toast is slides' (.ed-toast with an action): a dark pill at the foot
//   of the channel, its words said as a status, its Undo an ordinary button a
//   Tab reaches.
// · It stays UNDO_MS, and does not run out while the pointer is on it or the
//   keyboard is in it (WCAG 2.2.1): it starts again, with a little time, when
//   they leave.
// · ⌘Z / Ctrl+Z while it is up is its Undo — except in a field (the composer,
//   an edit box, the search, the title), where the key is that field's own
//   undo, and under a dialog.
// · One at a time. A second delete replaces the first toast, and the first
//   message stays deleted, as Gmail and Slack do.

import { t } from './i18n.ts'
import type { Store } from './store.ts'
import { deleteHeld, restoreHeld, type Held } from './undo.ts'

/** How long the toast offers Undo. */
export const UNDO_MS = 8000
/** What is left when the pointer or the focus leaves a paused toast. */
const RESUME_MS = 3000

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export class MessageUndo {
  private store: Store
  private mount: HTMLElement
  private status: (text: string) => void
  private box: HTMLElement | null = null
  private held: Held | null = null
  private timer = 0
  private ends = 0
  private left = 0
  private hover = false
  private label: (() => void) | null = null

  constructor(store: Store, mount: HTMLElement, status: (text: string) => void) {
    this.store = store
    this.mount = mount
    this.status = status
    document.addEventListener('keydown', (e) => {
      // the Z key by its letter, or by its place where the layout has no
      // Latin letters (Cyrillic, Greek…: e.key is 'я', e.code is still KeyZ)
      const z = e.key.toLowerCase() === 'z' || (!/^[a-z]$/i.test(e.key) && e.code === 'KeyZ')
      if (!this.held || e.defaultPrevented || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || !z) return
      const on = e.target as HTMLElement | null
      if (on?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
      if (document.querySelector('.bkd-overlay')) return
      e.preventDefault()
      this.undo()
    })
  }

  /** Is Undo on offer now? */
  get open(): boolean { return !!this.held }

  /** Delete a message, and offer it back. */
  remove(messageId: string): void {
    let held = null as Held | null
    this.store.commit(() => { held = deleteHeld(this.store.doc, messageId) })
    if (held) this.show(held)
  }

  /** Put the held message back. */
  undo(): void {
    const held = this.held
    if (!held) return
    this.close()
    let r = 'gone' as ReturnType<typeof restoreHeld>
    if (this.store.readOnly) {
      this.status(t('This copy cannot write any more, so the message stays deleted.'))
      return
    }
    this.store.commit(() => { r = restoreHeld(this.store.doc, held) })
    if (r === 'restored') this.status(t('Message restored'))
    else if (r === 'gone') this.status(t('The message cannot come back: its channel was deleted.'))
  }

  /** The reader changed language. */
  relabel(): void { this.label?.() }

  /** Take the toast down; the message stays deleted. */
  close(): void {
    window.clearTimeout(this.timer)
    // the keyboard was on the toast: it goes back to the composer, not to nowhere
    if (this.box?.contains(document.activeElement)) this.mount.querySelector<HTMLElement>('#tkInput')?.focus()
    this.held = null
    this.label = null
    this.box?.remove()
    this.box = null
    this.hover = false
  }

  private show(held: Held): void {
    this.close()
    this.held = held
    const box = el('div', 'tk-toast')
    box.setAttribute('role', 'status')
    const words = box.appendChild(el('span'))
    const act = box.appendChild(el('button', 'tk-toast-act'))
    act.type = 'button'
    const x = box.appendChild(el('button', 'tk-toast-x', '×'))
    x.type = 'button'
    this.label = () => {
      words.textContent = t('Message deleted')
      act.textContent = t('Undo')
      act.title = t('Undo ({key})', { key: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z' })
      x.title = t('Dismiss')
      x.setAttribute('aria-label', t('Dismiss'))
    }
    this.label()
    act.onclick = () => this.undo()
    x.onclick = () => this.close()
    const pause = (): void => { this.left = Math.max(this.ends - Date.now(), 0); window.clearTimeout(this.timer) }
    const resume = (): void => { if (this.box === box && !this.hover && !box.contains(document.activeElement)) this.run(Math.max(this.left, RESUME_MS)) }
    box.addEventListener('pointerenter', () => { this.hover = true; pause() })
    box.addEventListener('pointerleave', () => { this.hover = false; resume() })
    box.addEventListener('focusin', pause)
    box.addEventListener('focusout', () => window.setTimeout(resume))
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close() } })
    this.box = box
    this.mount.appendChild(box)
    this.run(UNDO_MS)
  }

  private run(ms: number): void {
    window.clearTimeout(this.timer)
    this.ends = Date.now() + ms
    this.timer = window.setTimeout(() => this.close(), ms)
  }
}
