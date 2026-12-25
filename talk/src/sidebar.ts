// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The sidebar's organisation: Starred at the top, the channels, a folded
// Archived group, and the channel browser. Also what an archived channel looks
// like when it is open: its composer is replaced by "This channel is archived
// · Unarchive", and its messages take no reaction, vote, reply, edit or pin.
//
// view.ts keeps painting the channel buttons; arrange() runs after it and
// moves each button into its group (channels.ts decides which). Everything
// else here is built once and re-said on every arrange, so a change of
// language reaches it with the next paint.
//
// THE RULE OF view.ts HOLDS HERE: names and topics are a peer's text and go on
// screen through textContent only. The only innerHTML below takes the constant
// icons of this file.

import { t } from './i18n.ts'
import { createMenu, type Menu } from '../../kernel/src/ui/menu.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { archiveChannel, archiveOf, channelOf, unarchiveChannel, type Channel } from './model.ts'
import { channelInfos, filterChannels, sidebarGroups } from './channels.ts'
import { authorId, isStarred, setStarred, starredIds } from './viewer.ts'
import type { Store } from './store.ts'
import './sidebar.css'

const ICON = {
  star: '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>',
  starOn: '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z" stroke="currentColor" stroke-width="1.5" fill="currentColor" stroke-linejoin="round"/></svg>',
  archive: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 4h14v3H3zM4.5 7v9h11V7M8 10.5h4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  browse: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 5h8M3 10h6M3 15h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="14" cy="12" r="2.8" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M16 14l2 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  more: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="4" cy="10" r="1.6" fill="currentColor"/><circle cx="10" cy="10" r="1.6" fill="currentColor"/><circle cx="16" cy="10" r="1.6" fill="currentColor"/></svg>',
  fold: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M7 5l5 5-5 5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** The small "Archived" mark beside a channel's name: in the header, in the
 *  browser and on a search hit. */
export function archivedTag(): HTMLElement {
  const tag = el('span', 'tk-arch-tag', t('Archived'))
  return tag
}

export interface SidebarHost {
  store: Store
  status(text: string): void
  /** paint the channel list again (which calls arrange) */
  repaint(): void
}

/** Shut the phone's drawer for something that opens over the talk. What had the
 *  focus in it is out of reach then, so the drawer's button gets it first, and
 *  gets it back from a dialog. */
export function leaveDrawer(root: HTMLElement): void {
  if (!root.classList.contains('tk-side-open')) return
  root.querySelector<HTMLElement>('#tkSide')?.focus()
  root.classList.remove('tk-side-open')
}

export class Sidebar {
  private root: HTMLElement
  private host: SidebarHost
  private store: Store
  private starHead: HTMLElement
  private starList: HTMLUListElement
  private browse: HTMLButtonElement
  private fold: HTMLButtonElement
  private archList: HTMLUListElement
  private star: HTMLButtonElement
  private tag: HTMLElement
  private menu: Menu
  private bar: HTMLElement
  /** the Archived group is open: the reader's, in memory */
  private archOpen = false

  constructor(root: HTMLElement, host: SidebarHost) {
    this.root = root
    this.host = host
    this.store = host.store
    const $ = (id: string): HTMLElement => root.querySelector<HTMLElement>('#' + id)!
    const channels = $('tkChannels')

    // ── the sidebar: Starred above the channels, then Browse and Archived
    this.starHead = el('div', 'tk-side-head tk-star-head')
    this.starHead.id = 'tkStarHead'
    this.starHead.appendChild(el('span'))
    this.starList = el('ul', 'tk-channels')
    this.starList.id = 'tkStarred'
    const firstHead = channels.previousElementSibling!
    firstHead.before(this.starHead, this.starList)

    this.browse = el('button', 'tk-side-row')
    this.browse.id = 'tkBrowse'
    this.browse.type = 'button'
    this.browse.onclick = () => this.openBrowser()
    this.fold = el('button', 'tk-side-row tk-fold')
    this.fold.id = 'tkArchFold'
    this.fold.type = 'button'
    this.fold.setAttribute('aria-controls', 'tkArchived')
    this.fold.onclick = () => { this.archOpen = !this.archOpen; this.paintFold(this.archList.childElementCount) }
    this.archList = el('ul', 'tk-channels tk-arch-list')
    this.archList.id = 'tkArchived'
    channels.after(this.browse, this.fold, this.archList)

    // ── the channel header: a star beside the name, the channel's menu after the bell
    const name = $('tkChName')
    this.star = el('button', 'tk-btn tk-icon tk-star')
    this.star.id = 'tkStar'
    this.star.type = 'button'
    this.star.onclick = () => this.toggleStar()
    this.tag = archivedTag()
    this.tag.id = 'tkArchTag'
    name.after(this.star, this.tag)
    this.menu = createMenu('', '', { alignEnd: true, fill: () => this.fillMenu() })
    this.menu.trigger.id = 'tkChMenu'
    this.menu.trigger.classList.add('tk-btn', 'tk-icon', 'tk-chmenu')
    this.menu.trigger.innerHTML = ICON.more // a constant
    $('tkMute').after(this.menu.root)

    // ── an archived channel's composer: what it says instead
    this.bar = el('div', 'tk-arch-bar')
    this.bar.id = 'tkArchBar'
    this.bar.setAttribute('role', 'note')
    $('tkComposer').before(this.bar)

    // An archived channel's messages take no reaction, vote, reply, edit or pin. The
    // controls are hidden by sidebar.css; a reaction chip stays on show, so
    // pressing it (or Enter on it) is stopped here, before view.ts hears it.
    root.addEventListener('click', (e) => {
      if (!this.openArchived()) return
      const on = e.target as HTMLElement | null
      if (on?.closest?.('#tkList .tk-chip, #tkList .tk-acts, #tkList .tk-poll-opt, #tkThreadList .tk-chip, #tkThreadList .tk-acts, #tkThreadList .tk-poll-opt')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }, true)
  }

  /** Is the open channel archived? */
  private openArchived(): boolean {
    const ch = channelOf(this.store.doc, this.store.channelId)
    return !!ch && !!archiveOf(ch)
  }

  /** Move view.ts's channel buttons into their groups, and paint what this
   *  module owns. Runs after every paint of the channel list. */
  arrange(ul: HTMLElement): void {
    const doc = this.store.doc
    const stars = starredIds(doc.docId) // read once, not once per channel
    const groups = sidebarGroups(doc, (id) => stars.has(id))
    const items = new Map<string, HTMLElement>()
    for (const li of [...ul.children] as HTMLElement[]) {
      const id = li.querySelector<HTMLElement>('.tk-ch')?.dataset.id
      if (id) items.set(id, li)
    }
    const take = (list: Channel[]): HTMLElement[] => list.map((c) => items.get(c.id)).filter((x): x is HTMLElement => !!x)
    this.starList.replaceChildren(...take(groups.starred))
    ul.replaceChildren(...take(groups.channels))
    const arch = take(groups.archived)
    for (const li of arch) li.querySelector('.tk-ch')?.classList.add('archived')
    this.archList.replaceChildren(...arch)

    this.starHead.firstElementChild!.textContent = t('Starred')
    this.starHead.hidden = this.starList.hidden = !groups.starred.length
    const icon = el('span', 'tk-side-icon')
    icon.innerHTML = ICON.browse // a constant
    this.browse.replaceChildren(icon, el('span', '', t('Browse channels')))
    this.browse.title = t('Every channel of this talk, archived ones too')
    this.paintFold(arch.length)
    this.paintHead()
  }

  private paintFold(n: number): void {
    // an archived channel that is open shows where it is
    const open = this.archOpen || this.openArchived()
    this.fold.hidden = !n
    this.archList.hidden = !n || !open
    this.fold.setAttribute('aria-expanded', String(open))
    const chev = el('span', 'tk-fold-chev')
    chev.innerHTML = ICON.fold // a constant
    this.fold.replaceChildren(chev, el('span', 'tk-fold-word', t('Archived')), el('span', 'tk-fold-n', String(n)))
    this.fold.setAttribute('aria-label', t('Archived channels: {n}', { n }))
  }

  /** The header's star, the Archived mark, the read-only state and its bar. */
  private paintHead(): void {
    const doc = this.store.doc
    const ch = channelOf(doc, this.store.channelId)
    const starred = !!ch && isStarred(doc.docId, ch.id)
    this.star.hidden = !ch
    this.star.innerHTML = starred ? ICON.starOn : ICON.star // constants
    this.star.classList.toggle('on', starred)
    this.star.setAttribute('aria-pressed', String(starred))
    const tip = starred ? t('Unstar this channel') : t('Star this channel: list it first, for you')
    this.star.title = tip
    this.star.setAttribute('aria-label', t('Star this channel'))
    this.menu.trigger.title = t('Channel options')
    this.menu.trigger.setAttribute('aria-label', t('Channel options'))
    this.menu.root.hidden = !ch

    const archived = !!ch && !!archiveOf(ch)
    this.tag.textContent = t('Archived')
    this.tag.hidden = !archived
    this.root.classList.toggle('tk-arch-on', archived)
    this.bar.hidden = !archived
    if (archived) {
      const words = el('span', 'tk-arch-words', t('This channel is archived'))
      const parts: HTMLElement[] = [words]
      if (!this.store.readOnly) {
        parts.push(el('span', 'tk-arch-dot', '·'))
        const un = el('button', 'tk-btn tk-arch-undo', t('Unarchive'))
        un.type = 'button'
        un.id = 'tkUnarchive'
        un.onclick = () => this.setArchived(this.store.channelId, false)
        parts.push(un)
      }
      this.bar.replaceChildren(...parts)
    } else this.bar.replaceChildren()
  }

  private fillMenu(): void {
    const m = this.menu
    m.menu.replaceChildren()
    const doc = this.store.doc
    const ch = channelOf(doc, this.store.channelId)
    if (!ch) return
    const starred = isStarred(doc.docId, ch.id)
    m.item(starred ? t('Unstar channel') : t('Star channel'), () => this.toggleStar())
    if (!this.store.readOnly) {
      if (archiveOf(ch)) m.item(t('Unarchive channel'), () => this.setArchived(ch.id, false))
      // the description is a tooltip, never a second line (the suite's menus)
      else m.item(t('Archive channel'), () => this.setArchived(ch.id, true)).title = t('Out of the list and read-only, for everyone. Nothing is deleted.')
    }
    m.separator()
    // (the dialog gives the focus back to what had it: the row is gone by then)
    m.item(t('Browse channels…'), () => { m.trigger.focus(); this.openBrowser() })
  }

  private toggleStar(): void {
    const { docId } = this.store.doc
    const id = this.store.channelId
    if (!channelOf(this.store.doc, id)) return
    setStarred(docId, id, !isStarred(docId, id))
    // the reader's: no commit, nothing in the talk changes
    this.host.repaint()
  }

  private setArchived(id: string, on: boolean): void {
    const ch = channelOf(this.store.doc, id)
    if (!ch || this.store.readOnly) return
    let done = false
    this.store.commit(() => { done = on ? archiveChannel(this.store.doc, id, authorId()) : unarchiveChannel(this.store.doc, id) })
    if (on && !done && !archiveOf(ch)) this.host.status(t('A talk keeps at least one channel that is not archived.'))
    else if (done) this.host.status(on ? t('#{name} archived', { name: ch.name }) : t('#{name} is back in the list', { name: ch.name }))
  }

  /** "Browse channels": every channel, the most recently active first. */
  private openBrowser(): void {
    const body = el('div', 'tk-browser')
    const filter = el('input', 'tk-search tk-browse-filter')
    filter.type = 'search'
    filter.spellcheck = false
    filter.placeholder = t('Filter channels')
    filter.setAttribute('aria-label', t('Filter channels'))
    const list = el('div', 'tk-browse-list')
    list.id = 'tkBrowseList'
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', t('Channels'))
    body.append(filter, list)
    const done = el('button', 'tk-btn tk-primary', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Browse channels'), content: body, actions: [done] })
    done.onclick = () => d.close()

    let rows: Array<{ id: string; b: HTMLButtonElement }> = []
    let on = 0
    const go = (id: string): void => {
      d.close()
      this.store.openChannel(id)
      this.root.classList.remove('tk-side-open')
    }
    const mark = (): void => {
      rows.forEach((r, i) => {
        r.b.classList.toggle('active', i === on)
        r.b.setAttribute('aria-selected', String(i === on))
      })
      rows[on]?.b.scrollIntoView({ block: 'nearest' })
    }
    const fill = (): void => {
      const infos = filterChannels(channelInfos(this.store.doc), filter.value)
      rows = infos.map((info) => {
        const b = el('button', 'tk-hit tk-browse-row' + (info.archived ? ' archived' : ''))
        b.type = 'button'
        b.setAttribute('role', 'option')
        b.tabIndex = -1
        b.dataset.id = info.channel.id
        const top = el('div', 'tk-meta')
        top.appendChild(el('b', 'tk-browse-name', '#' + info.channel.name))
        if (info.archived) top.appendChild(archivedTag())
        if (info.channel.id === this.store.channelId) top.appendChild(el('span', 'tk-browse-here', t('Open now')))
        b.appendChild(top)
        const topic = typeof info.channel.topic === 'string' ? info.channel.topic : ''
        if (topic) b.appendChild(el('div', 'tk-browse-topic', topic))
        const count = info.count === 1 ? t('1 message') : t('{n} messages', { n: info.count })
        b.appendChild(el('div', 'tk-browse-stats', !info.count ? t('No messages yet')
          // a channel whose every clock is unusable has a count and no time
          : info.last ? count + ' · ' + t('last {when}', { when: when(info.last) }) : count))
        b.onclick = () => go(info.channel.id)
        return { id: info.channel.id, b }
      })
      on = 0
      list.replaceChildren(...rows.map((r) => r.b))
      if (!rows.length) list.appendChild(el('p', 'tk-dim', t('No channel matches “{q}”', { q: filter.value.trim() })))
      mark()
    }
    filter.oninput = fill
    filter.onkeydown = (e) => {
      if (e.isComposing) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (!rows.length) return
        on = (on + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length
        mark()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (rows[on]) go(rows[on].id)
      }
    }
    fill()
    d.open()
    filter.focus()
  }
}

/** When a channel last had a message: the time today, the date otherwise.
 *  In the browser's locale, as every date in talk is. */
function when(at: number): string {
  const d = new Date(at)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' })
}
