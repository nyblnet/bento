// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read receipts on screen (receipts.ts is the logic, model.ts rule 8 the
// format). Everything a receipt says is a peer's claim, and every name in it
// is a peer's text: it is put on screen with textContent, never as markup.
//
// What the view asks of this module, and nothing else (view.ts keeps a handle
// and calls these from its own paint and read paths):
//   sharing()    is this reader sharing, so their own messages show who saw them
//   read(ch)     the reader has just read `ch` to its end: write, throttled
//   paint()      redraw the sidebar toggle (labels follow the language)
//   line(ch, …)  the "Seen by …" line under the reader's newest message
//   openList(…)  the "Seen by" list of one message

import { claimedName } from './vouchstate.ts'
import { t } from './i18n.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import './receipts.css'
import type { Store } from './store.ts'
import type { Channel, Message } from './model.ts'
import { authorId, authorName, lastRead, sharesSeen, setSharesSeen } from './viewer.ts'
import { clearSeen, mySeen, seenBy, seenWait, writeSeen, type Reader } from './receipts.ts'

/** The eye on a message's controls and on the sidebar toggle: a constant. */
export const EYE = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.2" fill="currentColor"/></svg>'

/** How many names the line under a message spells out before "and N more". */
const LINE_NAMES = 3

export interface ReceiptsHost {
  /** who is here now: a reader who never wrote is named from here */
  peers(): Array<{ by?: string; name: string }>
  /** repaint the talk (sharing changed what is drawn) */
  repaint(): void
  status(text: string): void
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export class Receipts {
  private store: Store
  private host: ReceiptsHost
  private button: HTMLButtonElement
  private lineEl: HTMLElement | null = null
  /** channel → when this tab last wrote a receipt there */
  private last = new Map<string, number>()
  private timers = new Map<string, number>()

  constructor(store: Store, host: ReceiptsHost, nav: HTMLElement) {
    this.store = store
    this.host = host
    this.button = el('button', 'tk-receipts')
    this.button.type = 'button'
    this.button.id = 'tkReceipts'
    this.button.onclick = () => this.openPrefs()
    // above the reader's own name: both are about this reader
    nav.insertBefore(this.button, nav.querySelector('#tkMe'))
    this.paint()
  }

  /** Sharing is on for this reader, in a copy that can write. A copy that
   *  cannot write shares nothing, and so (reciprocity) sees nothing. */
  sharing(): boolean {
    return !this.store.readOnly && sharesSeen(this.store.doc.docId)
  }

  paint(): void {
    const on = this.sharing()
    const b = this.button
    b.replaceChildren()
    const icon = el('span', 'tk-receipts-icon')
    icon.innerHTML = EYE // a constant
    b.append(icon, el('span', '', on ? t('Read receipts: on') : t('Read receipts: off')))
    b.classList.toggle('on', on)
    b.title = t('Read receipts')
    b.setAttribute('aria-haspopup', 'dialog')
  }

  /**
   * The reader has read `channelId` to its end (view.ts maybeRead). Writes the
   * read mark as their receipt, if they share, at most once per SEEN_EVERY per
   * channel, and only when it moved. Never from inside the event that called
   * it: that can be the session applying somebody else's change, which takes
   * no local one.
   */
  read(channelId: string): void {
    if (!this.sharing() || this.timers.has(channelId)) return
    const wait = seenWait(this.last.get(channelId), Date.now())
    this.timers.set(channelId, window.setTimeout(() => {
      this.timers.delete(channelId)
      this.flush(channelId)
    }, wait))
  }

  private flush(channelId: string): void {
    if (!this.sharing()) return
    const { doc } = this.store
    const mark = lastRead(doc.docId, channelId)
    if (!mark || mySeen(doc, channelId, authorId())?.m === mark) return
    let wrote = false
    const who = { by: authorId(), name: authorName() }
    this.store.commit(() => { wrote = writeSeen(this.store.doc, channelId, who, mark) })
    if (wrote) this.last.set(channelId, Date.now())
  }

  private setSharing(on: boolean): void {
    if (this.store.readOnly) return
    const { docId } = this.store.doc
    setSharesSeen(docId, on)
    if (on) {
      this.last.clear()
      this.read(this.store.channelId)
    } else {
      for (const id of this.timers.values()) window.clearTimeout(id)
      this.timers.clear()
      // turning it off takes this reader's receipts out of the talk
      const self = authorId()
      if (this.store.doc.seen && Object.keys(this.store.doc.seen).some((k) => k.endsWith(' ' + self))) {
        this.store.commit(() => { clearSeen(this.store.doc, self) })
      }
    }
    this.host.status(on ? t('Read receipts: on') : t('Read receipts: off'))
    this.host.repaint()
  }

  private nameOf(r: Reader): string {
    const name = claimedName(r.name) // a ✓ in it would pose as a verified one
    if (name) return name
    const here = this.host.peers().find((p) => p.by === r.by)
    return claimedName(here?.name) || t('Someone')
  }

  /**
   * The line under this reader's newest message in `visible`: who has read
   * it. Null when they do not share, have no message there, or nobody who
   * shares has read it. One node, reused, so a repaint does not rebuild it.
   */
  line(ch: Channel, visible: Message[]): { after: string; el: HTMLElement } | null {
    if (!this.sharing()) return null
    const self = authorId()
    let mine: Message | undefined
    for (let i = visible.length - 1; i >= 0 && !mine; i--) if (visible[i].by === self) mine = visible[i]
    if (!mine) return null
    const readers = seenBy(this.store.doc, ch.id, mine.id, self)
    if (!readers.length) return null
    const names = readers.map((r) => this.nameOf(r))
    const shown = names.slice(0, LINE_NAMES).join(', ')
    const words = names.length > LINE_NAMES
      ? t('Seen by {names} and {n} more', { n: names.length - LINE_NAMES, names: shown } /* names last: t() fills in order, and a name may read `{n}` */)
      : t('Seen by {names}', { names: shown })
    const box = (this.lineEl ??= el('div', 'tk-seen'))
    let b = box.firstElementChild as HTMLButtonElement | null
    if (!b) { b = el('button', 'tk-seen-btn'); b.type = 'button'; box.appendChild(b) }
    b.textContent = words
    b.setAttribute('aria-haspopup', 'dialog')
    b.onclick = () => this.openList(ch.id, mine.id)
    box.dataset.for = mine.id
    return { after: mine.id, el: box }
  }

  /** Who has read one message, newest receipt first, with when. */
  openList(channelId: string, messageId: string): void {
    const body = el('div', 'tk-seenlist')
    const readers = this.sharing() ? seenBy(this.store.doc, channelId, messageId, authorId()) : []
    for (const r of readers) {
      const row = el('div', 'tk-seen-row')
      row.appendChild(el('b', 'tk-name', this.nameOf(r)))
      if (r.at) row.appendChild(el('span', 'tk-dim', new Date(r.at).toLocaleString()))
      body.appendChild(row)
    }
    if (!readers.length) body.appendChild(el('p', 'tk-dim', t('Nobody who shares read receipts has seen this yet.')))
    body.appendChild(el('p', 'tk-dim tk-seen-note', t('Only people who share their own read receipts appear here. What a copy says someone has read is its claim.')))
    const done = el('button', 'tk-btn tk-primary', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Seen by'), content: body, actions: [done] })
    done.onclick = () => d.close()
    d.open()
    done.focus()
  }

  /** The choice, and what it means, in plain words. */
  openPrefs(): void {
    const body = el('div', 'tk-form tk-receipts-form')
    const row = el('label', 'tk-check')
    const box = el('input')
    box.type = 'checkbox'
    box.id = 'tkReceiptsOn'
    box.checked = this.sharing()
    box.disabled = this.store.readOnly
    row.append(box, el('span', '', t('Share how far I have read')))
    body.appendChild(row)
    body.appendChild(el('p', '', t('People in this talk will see how far you have read. Saved copies of the file keep it.')))
    body.appendChild(el('p', 'tk-dim', t('It is off unless you turn it on. You see how far others have read only while you share yours, and turning it off removes yours from the talk.')))
    if (this.store.readOnly) body.appendChild(el('p', 'tk-dim', t('A copy that cannot write shares no read receipts and shows none.')))
    box.onchange = () => this.setSharing(box.checked)
    const done = el('button', 'tk-btn tk-primary', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Read receipts'), content: body, actions: [done] })
    done.onclick = () => d.close()
    d.open()
    ;(box.disabled ? done : box).focus()
  }
}
