// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The Activity inbox and All unreads on screen: two entries at the top of the
// channel list, and a pane over the channel that lists what activity.ts finds.
//
// Everything listed was written by someone else: names, channel names and
// message text are put on screen with `textContent` only (the gist is md.ts's
// plain text). The only `innerHTML` here takes the constant icons below.
//
// What it changes is the READER's: opening the pane, the filter, and the read
// marks (viewer.ts), never the talk. While the pane is open the channel under
// it is not being read, so the view does not mark it read (View.maybeRead).

import { claimedName } from './vouchstate.ts'
import { t } from './i18n.ts'
import { plain } from './md.ts'
import { filesOf, shownFileName, type Message } from './model.ts'
import type { Store } from './store.ts'
import { authorId, readMark, isMuted, markRead } from './viewer.ts'
import { activity, allUnreads, ACTIVITY_KINDS, type ActivityKind, type ActivityItem } from './activity.ts'
import './activity.css'

/** What the pane asks of the view. */
export interface ActivityHost {
  store: Store
  /** open a channel at a message, and the thread `root` beside it if given */
  go(channelId: string, messageId: string, root?: string): void
  /** read marks changed, or the channel is in view again: repaint and read */
  reread(): void
  /** put the focus back in the channel's composer */
  focus(): void
}

type Mode = 'activity' | 'unreads'
type Filter = 'all' | ActivityKind

const ICON = {
  inbox: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 11l2-7h10l2 7v5H3v-5zM3 11h4l1 2h4l1-2h4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linejoin="round"/></svg>',
  unread: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 5h12M4 10h12M4 15h7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="15.5" cy="15" r="2.2" fill="currentColor"/></svg>',
}

/** How many of a channel's unread messages All unreads shows. */
const FIRST = 3
/** How many activity items are drawn at once. */
const LIMIT = 200

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const gist = (m: Message, max: number): string => plain(m.text, max) || shownFileName(filesOf(m)[0]?.name).slice(0, max)

const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** When, in the words the channel uses for it. */
function stamp(at: number): string {
  if (!at || !Number.isFinite(at)) return ''
  const d = new Date(at)
  const now = new Date()
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (sameDay(d, now)) return time
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t('Yesterday') + ' ' + time
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + ' ' + time
}

const kindLabel = (k: ActivityKind): string =>
  k === 'mention' ? t('Mentioned you') : k === 'reply' ? t('Replied to you') : t('In a thread you are in')

const filterLabel = (f: Filter): string =>
  f === 'all' ? t('All') : f === 'mention' ? t('Mentions') : f === 'reply' ? t('Replies') : t('Threads')

export class Activity {
  /** the pane is over the channel */
  open = false
  private mode: Mode = 'activity'
  private filter: Filter = 'all'
  private host: ActivityHost
  private root: HTMLElement
  private entry: HTMLButtonElement
  private unreadsEntry: HTMLButtonElement
  private pane: HTMLElement
  private title: HTMLElement
  private close: HTMLButtonElement
  private tabs: HTMLElement
  private list: HTMLElement

  constructor(root: HTMLElement, host: ActivityHost) {
    this.root = root
    this.host = host

    // the two entries, above the channels
    const nav = root.querySelector<HTMLElement>('#tkNav')!
    const box = el('div', 'tk-act-nav')
    this.entry = this.navButton('tkActivity', ICON.inbox, () => this.show('activity'))
    this.unreadsEntry = this.navButton('tkUnreads', ICON.unread, () => this.show('unreads'))
    box.append(this.entry, this.unreadsEntry)
    nav.prepend(box)
    // picking a channel, even the open one, leaves the pane
    nav.querySelector('#tkChannels')?.addEventListener('click', () => this.hide(false))

    // the pane: over the channel, which keeps its place and its scroll
    const chan = root.querySelector<HTMLElement>('.tk-chan')!
    this.pane = el('section', 'tk-activity')
    this.pane.id = 'tkActivityPane'
    this.pane.hidden = true
    const head = el('header', 'tk-chan-head')
    this.title = el('h1', 'tk-chan-name')
    this.title.id = 'tkActivityTitle'
    this.close = el('button', 'tk-btn tk-icon', '×')
    this.close.type = 'button'
    this.close.id = 'tkActivityClose'
    this.close.onclick = () => this.hide(true)
    this.tabs = el('div', 'tk-act-tabs')
    this.tabs.setAttribute('role', 'tablist')
    for (const f of ['all', ...ACTIVITY_KINDS] as Filter[]) {
      const b = el('button', 'tk-act-tab')
      b.type = 'button'
      b.dataset.filter = f
      b.setAttribute('role', 'tab')
      b.onclick = () => { this.filter = f; this.paint() }
      this.tabs.appendChild(b)
    }
    this.tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      const all = [...this.tabs.children] as HTMLButtonElement[]
      const i = all.findIndex((b) => b.dataset.filter === this.filter)
      const dir = (e.key === 'ArrowRight') !== (getComputedStyle(this.tabs).direction === 'rtl') ? 1 : -1
      const next = all[(i + dir + all.length) % all.length]
      e.preventDefault()
      this.filter = next.dataset.filter as Filter
      this.paint()
      next.focus()
    })
    head.append(this.title, this.tabs, this.close)
    const scroll = el('div', 'tk-scroll')
    this.list = el('div', 'tk-list tk-act-list')
    this.list.id = 'tkActivityList'
    scroll.appendChild(this.list)
    this.pane.append(head, scroll)
    this.pane.addEventListener('keydown', (e) => this.key(e))
    chan.appendChild(this.pane)

    // another channel, a replaced talk: the reader has moved on
    host.store.on('view', () => this.hide(false))

    // Before the view's own keys (capture, on window): ⌘/Ctrl K goes to the
    // search box, which is under the pane and inert while it is open, so the
    // pane makes way first. Esc pressed with the focus nowhere in particular
    // (the page, or the channel list) closes the pane, as it does inside it;
    // in a field, a menu or a dialog it means something there and is left alone.
    window.addEventListener('keydown', (e) => {
      if (!this.open) return
      // ⌘K (the switcher, palette.ts) and ⌘⇧F (the search box) both open
      // something the pane would cover
      const key = e.key.toLowerCase()
      // the composer takes the focus first, so the switcher's Esc hands it back
      // there rather than to this pane's hidden tab
      if ((e.metaKey || e.ctrlKey) && (key === 'k' || (e.shiftKey && key === 'f'))) { this.hide(true); return }
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const on = e.target as HTMLElement | null
      if (on && this.pane.contains(on)) return // the pane's own handler
      const loose = !on || on === document.body || on === document.documentElement ||
        (!!on.closest?.('#tkNav') && !on.closest('input, textarea, [contenteditable]'))
      if (!loose || document.querySelector('.bkd-overlay, .bkm-open')) return
      e.preventDefault()
      this.hide(true)
    }, true)
  }

  private navButton(id: string, icon: string, run: () => void): HTMLButtonElement {
    const b = el('button', 'tk-ch tk-act-entry')
    b.type = 'button'
    b.id = id
    const i = el('span', 'tk-act-icon')
    i.innerHTML = icon // a constant
    b.append(i, el('span', 'tk-ch-name'))
    b.onclick = () => { run(); this.root.classList.remove('tk-side-open') }
    return b
  }

  show(mode: Mode): void {
    this.mode = mode
    this.open = true
    this.setInert(true)
    this.pane.hidden = false
    this.root.classList.add('tk-activity-open')
    this.list.replaceChildren()
    this.paint()
    const first = this.list.querySelector<HTMLElement>('.tk-act-item')
    ;(first ?? (mode === 'activity' ? this.tabs.querySelector<HTMLElement>('[aria-selected="true"]') : null) ?? this.close).focus()
  }

  /** `back`: the reader closed it, so the composer gets the focus. */
  hide(back: boolean): void {
    if (!this.open) return
    this.open = false
    this.setInert(false)
    this.pane.hidden = true
    this.root.classList.remove('tk-activity-open')
    this.list.replaceChildren()
    this.paintEntries()
    this.host.reread()
    if (back) this.host.focus()
  }

  /** The channel under the pane can be neither read nor reached. */
  private setInert(on: boolean): void {
    for (const c of this.pane.parentElement!.children) if (c !== this.pane) (c as HTMLElement).inert = on
  }

  private key(e: KeyboardEvent): void {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); this.hide(true); return }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    const on = e.target as HTMLElement
    if (!this.list.contains(on)) return
    const all = [...this.list.querySelectorAll<HTMLElement>('button')]
    const i = all.indexOf(on)
    const to = e.key === 'ArrowUp' ? all[i - 1] : e.key === 'ArrowDown' ? all[i + 1] : e.key === 'Home' ? all[0] : all.at(-1)
    if (!to) return
    e.preventDefault()
    to.focus()
  }

  private me(): string { return authorId() }
  private marks = (channelId: string): string | undefined => readMark(this.host.store.doc, channelId)
  private muted = (channelId: string): boolean => isMuted(this.host.store.doc.docId, channelId)

  /** The two entries, and the pane when it is open. Cheap enough to run on
   *  every repaint: one pass over the talk. */
  paint(): void {
    this.paintEntries()
    if (!this.open) return
    // a repaint keeps the focus on the same item
    const had = (document.activeElement as HTMLElement | null)?.dataset?.key
    const inList = this.list.contains(document.activeElement)
    this.title.textContent = this.mode === 'activity' ? t('Activity') : t('All unreads')
    this.close.title = t('Close')
    this.close.setAttribute('aria-label', t('Close'))
    this.pane.setAttribute('aria-label', this.title.textContent)
    this.tabs.hidden = this.mode !== 'activity'
    this.tabs.setAttribute('aria-label', t('Filter activity'))
    for (const b of this.tabs.children as HTMLCollectionOf<HTMLButtonElement>) {
      const on = b.dataset.filter === this.filter
      b.textContent = filterLabel(b.dataset.filter as Filter)
      b.setAttribute('aria-selected', String(on))
      b.tabIndex = on ? 0 : -1
      b.classList.toggle('on', on)
    }
    this.list.setAttribute('role', 'list')
    if (this.mode === 'activity') this.paintActivity()
    else this.paintUnreads()
    if (had && inList) [...this.list.querySelectorAll<HTMLElement>('[data-key]')].find((n) => n.dataset.key === had)?.focus()
  }

  private paintEntries(): void {
    const doc = this.host.store.doc
    const items = activity(doc, this.me(), this.marks, this.muted)
    const n = items.filter((x) => x.unread).length
    this.fillEntry(this.entry, t('Activity'), n, n ? t('{n} unread for you', { n }) : '')
    this.entry.classList.toggle('on', this.open && this.mode === 'activity')
    this.entry.classList.toggle('unread', n > 0)
    this.entry.setAttribute('aria-pressed', String(this.open && this.mode === 'activity'))
    this.fillEntry(this.unreadsEntry, t('All unreads'), 0, '')
    this.unreadsEntry.classList.toggle('on', this.open && this.mode === 'unreads')
    this.unreadsEntry.setAttribute('aria-pressed', String(this.open && this.mode === 'unreads'))
  }

  private fillEntry(b: HTMLButtonElement, label: string, n: number, said: string): void {
    b.querySelector('.tk-ch-name')!.textContent = label
    b.querySelector('.tk-badge')?.remove()
    if (!n) return
    const badge = el('span', 'tk-badge', n > 99 ? '99+' : String(n))
    badge.setAttribute('aria-label', said)
    b.appendChild(badge)
  }

  private paintActivity(): void {
    const doc = this.host.store.doc
    const all = activity(doc, this.me(), this.marks, this.muted)
    const shown = (this.filter === 'all' ? all : all.filter((x) => x.kinds.includes(this.filter as ActivityKind))).slice(0, LIMIT)
    if (!shown.length) {
      this.list.replaceChildren(el('div', 'tk-empty', t('Nothing here yet. Mentions of you, replies to you and new replies in threads you are in will show here.')))
      return
    }
    this.list.replaceChildren(...shown.map((x) => this.item(x)))
  }

  private item(x: ActivityItem): HTMLElement {
    const { channel, message } = x
    const kind = this.filter === 'all' ? x.kinds[0] : this.filter as ActivityKind
    const b = el('button', 'tk-hit tk-act-item' + (x.unread ? ' unread' : ''))
    b.type = 'button'
    b.dataset.key = JSON.stringify(['a', channel.id, message.id])
    b.dataset.id = message.id
    b.dataset.kind = kind
    b.setAttribute('role', 'listitem')
    const top = el('div', 'tk-meta')
    const dot = top.appendChild(el('span', 'tk-act-dot'))
    if (x.unread) { dot.setAttribute('role', 'img'); dot.setAttribute('aria-label', t('Unread')); dot.title = t('Unread') }
    top.appendChild(el('span', 'tk-act-kind', kindLabel(kind)))
    top.appendChild(el('b', 'tk-name', claimedName(message.name) || t('Someone')))
    top.appendChild(el('span', 'tk-time', '#' + channel.name + ' · ' + stamp(message.at)))
    b.appendChild(top)
    b.appendChild(el('div', 'tk-text', gist(message, 240)))
    b.onclick = () => this.jump(channel.id, message.id, x.root)
    return b
  }

  private paintUnreads(): void {
    const doc = this.host.store.doc
    const groups = allUnreads(doc, this.me(), this.marks, this.muted, FIRST)
    if (!groups.length) {
      this.list.replaceChildren(el('div', 'tk-empty', t('Nothing unread. You are all caught up.')))
      return
    }
    this.list.replaceChildren(...groups.map((g) => {
      const box = el('section', 'tk-act-group')
      box.dataset.channel = g.channel.id
      box.setAttribute('role', 'listitem')
      const head = el('div', 'tk-act-group-head')
      head.appendChild(el('b', 'tk-act-group-name', '#' + g.channel.name))
      const badge = el('span', 'tk-badge' + (g.mentions ? ' mention' : ''), g.count > 99 ? '99+' : String(g.count))
      badge.setAttribute('aria-label', g.mentions
        ? t('{n} unread, {m} mentioning you', { n: g.count, m: g.mentions })
        : t('{n} unread', { n: g.count }))
      head.appendChild(badge)
      const read = el('button', 'tk-btn tk-act-read', t('Mark as read'))
      read.type = 'button'
      read.dataset.key = 'r' + g.channel.id
      read.onclick = () => {
        markRead(this.host.store.doc, g.channel.id)
        this.host.reread()
        this.paint()
        if (!this.list.contains(document.activeElement)) (this.list.querySelector<HTMLElement>('button') ?? this.close).focus()
      }
      head.appendChild(read)
      box.appendChild(head)
      for (const m of g.first) {
        const b = el('button', 'tk-hit tk-act-item unread')
        b.type = 'button'
        b.dataset.key = JSON.stringify(['u', g.channel.id, m.id])
        b.dataset.id = m.id
        const top = el('div', 'tk-meta')
        top.appendChild(el('b', 'tk-name', claimedName(m.name) || t('Someone')))
        top.appendChild(el('span', 'tk-time', stamp(m.at)))
        b.appendChild(top)
        b.appendChild(el('div', 'tk-text', gist(m, 240)))
        b.onclick = () => this.jump(g.channel.id, m.id)
        box.appendChild(b)
      }
      if (g.count > g.first.length) {
        const more = el('button', 'tk-act-more', t('{n} more unread in #{name}', { n: g.count - g.first.length, name: g.channel.name }))
        more.type = 'button'
        more.dataset.key = 'm' + g.channel.id
        more.onclick = () => this.jump(g.channel.id, g.first[0].id)
        box.appendChild(more)
      }
      return box
    }))
  }

  private jump(channelId: string, messageId: string, root?: string): void {
    this.hide(false)
    this.host.go(channelId, messageId, root)
  }
}
