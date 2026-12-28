// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Attention on screen: the tab title's count, the app badge, desktop
// notifications (opt-in), the "N new messages" bar over a channel opened with
// unread messages above the fold, the "Jump to present" pill, and Shift+Esc to
// mark everything read. The decisions are attention.ts's, held by
// scripts/test-talk-attention.ts; this file only applies them.
//
// Everything a peer wrote reaches the screen as textContent or as the string
// of a system notification (which shows text as text). No markup is built
// from it here.

import { noteEnd } from './atend.ts'
import { t } from './i18n.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import { Arrivals, STALE_MS, badgeOf, countAttention, noticeOf, noticeTag, tabTitle, whyFor } from './attention.ts'
import { filesOf, fleeting } from './model.ts'
import type { Store } from './store.ts'
import { authorId, isMuted, mentionCount, notifyOn, setNotify, unreadCount } from './viewer.ts'

export interface AttentionHost {
  /** the reader is looking at the open channel's newest messages right now */
  reading(): boolean
  /** open a channel at one message */
  reveal(channelId: string, messageId: string): void
  /** everything in every channel is read */
  markAllRead(): void
}

/** At most this many notifications from one batch of arrivals. */
const BURST = 3

export class Attention {
  private arrivals = new Arrivals()
  private badge = ''

  constructor(private store: Store, private host: AttentionHost) {
    this.arrivals.take(store.doc)
    // what this copy did itself, or a whole talk loaded in place, is not news
    store.on('doc', () => { this.arrivals.take(store.doc) })
    store.on('remote', () => this.arrived())
    // Shift+Esc: every channel read. Esc alone belongs to the fields and the
    // message list; Shift+Esc is taken before any of them sees it.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return
      if (document.querySelector('.bkd-overlay')) return // a dialog's Esc is the dialog's
      e.preventDefault()
      e.stopPropagation()
      this.host.markAllRead()
    }, true)
  }

  /** The tab title and the app badge, from the read marks as they are now. */
  paint(): void {
    const doc = this.store.doc
    const sealed = isBodySealed()
    const counts = countAttention(doc.channels, {
      unread: (id) => unreadCount(doc, id),
      mentions: (id) => mentionCount(doc, id),
      muted: (id) => isMuted(doc.docId, id),
    }, this.host.reading() ? this.store.channelId : null)
    const title = tabTitle(doc.title, counts, sealed)
    if (document.title !== title) document.title = title
    this.setBadge(badgeOf(counts, sealed))
  }

  /** navigator.setAppBadge where there is one (an installed app); never fatal. */
  private setBadge(b: number | 'mark' | null): void {
    const key = String(b)
    if (key === this.badge) return
    this.badge = key
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
    try {
      const p = b === null ? nav.clearAppBadge?.() : b === 'mark' ? nav.setAppBadge?.() : nav.setAppBadge?.(b)
      p?.catch(() => {})
    } catch { /* not offered here */ }
  }

  /** Somebody else's change arrived: notify for what is for this reader. */
  private arrived(): void {
    const fresh = this.arrivals.take(this.store.doc)
    if (!fresh.length) return
    const doc = this.store.doc
    if (!notifyOn(doc.docId) || document.visibilityState !== 'hidden') return
    if (typeof Notification !== 'function' || Notification.permission !== 'granted') return
    const self = authorId()
    const sealed = isBodySealed()
    let shown = 0
    for (const { channel, message } of fresh) {
      if (shown >= BURST) break
      // a muted channel never notifies, not even for a mention
      if (isMuted(doc.docId, channel.id)) continue
      const why = whyFor(channel, message, self)
      if (!why) continue
      if (typeof message.at === 'number' && Date.now() - message.at > STALE_MS) continue
      const { title, body } = noticeOf({
        // the system keeps a notification after its message has disappeared,
        // so such a message's says only what it is
        why, sealed: sealed || fleeting(doc, channel, message), name: message.name, text: message.text, files: filesOf(message).length,
        channelName: channel.name, talkTitle: doc.title,
      }, {
        mention: t('New mention'),
        reply: t('New reply'),
        files: (n) => n === 1 ? t('1 file') : t('{n} files', { n }),
      })
      try {
        const n = new Notification(title, { body, tag: noticeTag(doc.docId, channel.id) })
        n.onclick = () => {
          window.focus()
          this.host.reveal(channel.id, message.id)
          n.close()
        }
        shown++
      } catch { /* a browser that will only notify from a service worker */ }
    }
  }
}

/**
 * The reader's switch for desktop notifications from this talk, for the dialog
 * that holds this browser's settings. Off until turned on; the browser is
 * asked for permission only by this click.
 */
export function notifyRow(docId: string): HTMLElement {
  const row = document.createElement('div')
  row.className = 'tk-check-row'
  const label = row.appendChild(document.createElement('label'))
  label.className = 'tk-check'
  const box = label.appendChild(document.createElement('input'))
  box.type = 'checkbox'
  box.id = 'tkNotify'
  label.appendChild(document.createElement('span')).textContent = t('Notify me of mentions and replies while this tab is in the background')
  const note = row.appendChild(document.createElement('p'))
  note.className = 'tk-dim'
  note.setAttribute('role', 'status')
  const can = typeof Notification === 'function'
  box.checked = can && notifyOn(docId) && Notification.permission === 'granted'
  const refuse = (why: string): void => { box.checked = false; setNotify(docId, false); note.textContent = why }
  box.onchange = async () => {
    note.textContent = ''
    if (!box.checked) { setNotify(docId, false); return }
    if (!can) { refuse(t('This browser cannot show notifications.')); return }
    let perm = Notification.permission
    if (perm === 'default') {
      try { perm = await Notification.requestPermission() } catch { perm = 'denied' }
    }
    if (perm !== 'granted') { refuse(t('Notifications are turned off for this page in the browser’s settings.')); return }
    setNotify(docId, true)
  }
  return row
}

/**
 * The bars over a channel's messages. When a channel opens with its first
 * unread message above what is shown, a bar says how many are new and jumps
 * to them (Discord's "new messages" bar, Slack's "Jump to first unread"); far
 * up in a channel's history, a pill goes back to the newest (Discord's "Jump
 * to present"). The existing "N new ↓" pill (view.ts) still says what arrived
 * while scrolled up, and while it shows, this one does not (styles.css).
 */
export function wireJumps(o: {
  scroll: HTMLElement
  list: HTMLElement
  /** view.ts's "N new ↓" pill; the present pill goes after it */
  pill: HTMLElement
  toEnd(): void
  /** take the "New" line away: the reader has seen it */
  dismissNew(): void
}): void {
  const bar = document.createElement('div')
  bar.className = 'tk-unreadbar'
  bar.id = 'tkUnreadBar'
  bar.hidden = true
  const said = bar.appendChild(document.createElement('span'))
  const jump = bar.appendChild(document.createElement('button'))
  jump.type = 'button'
  jump.className = 'tk-unreadbar-jump'
  const done = bar.appendChild(document.createElement('button'))
  done.type = 'button'
  done.className = 'tk-unreadbar-done'
  o.scroll.before(bar)

  const present = document.createElement('button')
  present.type = 'button'
  present.className = 'tk-newpill tk-present'
  present.id = 'tkPresent'
  present.hidden = true
  o.pill.after(present)

  const divider = (): HTMLElement | null => o.list.querySelector<HTMLElement>(':scope > .tk-day.tk-new')

  const sync = (): void => {
    const d = divider()
    const box = o.scroll.getBoundingClientRect()
    const above = !!d && box.height > 0 && d.getBoundingClientRect().bottom <= box.top + 1
    if (above && d) {
      let n = 0
      for (let x = d.nextElementSibling; x; x = x.nextElementSibling) if (x.classList.contains('tk-msg') && !x.classList.contains('own')) n++
      said.textContent = n === 1 ? t('1 new message') : t('{n} new messages', { n })
      jump.textContent = t('Jump to first unread') + ' ↑'
      done.textContent = t('Mark as read')
      bar.style.top = `${o.scroll.offsetTop}px`
    }
    bar.hidden = !above
    const s = o.scroll
    const far = s.clientHeight > 0 && s.scrollHeight - s.scrollTop - s.clientHeight > s.clientHeight
    if (far) present.textContent = t('Jump to present') + ' ↓'
    present.hidden = !far
  }

  jump.onclick = () => {
    divider()?.scrollIntoView({ block: 'start' })
    noteEnd(o.scroll)
    sync()
  }
  done.onclick = () => { o.dismissNew(); sync() }
  present.onclick = () => { o.toEnd(); sync() }
  o.scroll.addEventListener('scroll', sync, { passive: true })
  new MutationObserver(sync).observe(o.list, { childList: true })
  new ResizeObserver(sync).observe(o.scroll)
}
