// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Saved messages, reminders and links to a message, on screen.
//
//   - A message's controls get Save (a bookmark) and ⋯ (Copy link to message,
//     Remind me…). "Saved" above the channels lists what this reader saved.
//   - A link is a fragment, `#m=<id>`: opened with it, or when it changes, the
//     file opens the message's channel and brings the message into view.
//   - A reminder fires while the file is open, as a banner, and one that came
//     due while it was closed fires when it is next opened.
//
// All of it is the reader's, in this browser by docId (later.ts), never in
// the file. Everything a peer wrote reaches the screen as textContent: names,
// channel names and message text are never markup here either (view.ts).

import { claimedName } from './vouchstate.ts'
import { whileOpen } from './whileopen.ts'
import { t } from './i18n.ts'
import { leaveDrawer } from './sidebar.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { plain } from './md.ts'
import { filesOf, shownFileName, findMessage, type Message } from './model.ts'
import { createDialog, type Dialog } from '../../kernel/src/ui/dialog.ts'
import type { Store } from './store.ts'
import type { View } from './view.ts'
import {
  cleanSaved, savedJson, isSaved, toggleSaved, unsave, setReminder, clearReminder, reminderOf,
  dueReminders, nextReminder, savedList, remindAt, linkFor, idFromHash, fillOnce, REMIND_CHOICES,
  type SavedMap, type RemindChoice,
} from './later.ts'

const BOOKMARK = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M6 3h8v14l-4-3-4 3V3z" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linejoin="round"/></svg>'
const BOOKMARKED = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M6 3h8v14l-4-3-4 3V3z" stroke="currentColor" stroke-width="1.6" fill="currentColor" stroke-linejoin="round"/></svg>'
const MORE = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="4" cy="10" r="1.6" fill="currentColor"/><circle cx="10" cy="10" r="1.6" fill="currentColor"/><circle cx="16" cy="10" r="1.6" fill="currentColor"/></svg>'

/** The longest a timer waits before looking again: a long delay can overflow
 *  setTimeout, and a laptop that slept should not wait a whole interval. */
const MAX_WAIT = 60 * 60_000

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const gist = (m: Message, max: number): string => plain(m.text, max) || shownFileName(filesOf(m)[0]?.name).slice(0, max)
const clock = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
/** a time, with its day when that is not today */
function when(at: number): string {
  const d = new Date(at)
  const same = d.toDateString() === new Date().toDateString()
  return same ? clock(at) : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + clock(at)
}

export class Saved {
  private view: View
  private store: Store
  private timer = 0
  private entry: HTMLButtonElement
  private dialog: { d: Dialog; body: HTMLElement } | null = null
  /** the row whose ⋯ menu is open, and how to close it */
  private closeMenu: (() => void) | null = null

  constructor(root: HTMLElement, view: View, store: Store) {
    this.view = view
    this.store = store

    // "Saved", above the channels
    const nav = root.querySelector<HTMLElement>('#tkNav')!
    const wrap = el('div', 'tk-saved-nav')
    this.entry = el('button', 'tk-ch tk-saved-open')
    this.entry.type = 'button'
    this.entry.id = 'tkSavedOpen'
    this.entry.setAttribute('aria-haspopup', 'dialog')
    this.entry.onclick = () => { leaveDrawer(root); this.openList() }
    wrap.appendChild(this.entry)
    nav.prepend(wrap)

    view.extend((art, m, editing) => this.decorate(art, m, editing), () => this.paintEntry())

    // a reminder due now (also one that came due while the file was closed),
    // and one that comes due while it is open
    const look = (): void => this.check()
    document.addEventListener('visibilitychange', () => { if (!document.hidden) look() })
    window.addEventListener('focus', look)
    // another tab of this talk saved, unsaved or fired a reminder
    window.addEventListener('storage', (e) => { if (e.key === this.key()) { this.cache = null; this.marks(); this.paintEntry(); this.repaintList(); this.schedule() } })
    window.addEventListener('hashchange', () => this.follow(location.hash))
    this.follow(location.hash)
    this.check()
  }

  // ───────────────────────────────────────────────────────────── storage

  private key(): string { return `bento-talk-saved-${this.store.doc.docId}` }
  /** what storage held when last read: every row asks, so it is read once */
  private cache: SavedMap | null = null
  private load(): SavedMap { return (this.cache ??= cleanSaved(lsJson<unknown>(this.key(), null))) }
  /** read again: another tab of this talk may have written since */
  private fresh(): SavedMap { this.cache = null; return this.load() }
  private write(s: SavedMap): void { this.cache = s; lsSetJson(this.key(), savedJson(s)) }
  private change(fn: (s: SavedMap) => void): void {
    const s = this.fresh()
    fn(s)
    this.write(s)
    this.marks()
    this.paintEntry()
    this.repaintList()
    this.schedule()
  }

  // ───────────────────────────────────────────────────────────── a message's controls

  private decorate(art: HTMLElement, m: Message, editing: boolean): void {
    const s = this.load()
    this.mark(art, isSaved(s, m.id))
    // a locked copy draws no message controls (view.ts): its saved list and
    // `#m=` links still work
    const acts = art.querySelector<HTMLElement>(':scope > .tk-acts')
    if (editing || !acts) return
    const save = el('button', 'tk-act tk-act-save')
    save.type = 'button'
    save.dataset.ctl = 'save' // focuskeep.ts: a repaint keeps the focus here
    save.onclick = () => this.toggle(m.id)
    acts.appendChild(save)
    this.paintSave(save, isSaved(s, m.id))

    const wrap = el('div', 'bkm bkm-end tk-later')
    const more = el('button', 'tk-act tk-act-later')
    more.type = 'button'
    more.dataset.ctl = 'later'
    more.innerHTML = MORE // a constant
    more.title = t('More actions')
    more.setAttribute('aria-label', t('More actions'))
    more.setAttribute('aria-haspopup', 'menu')
    more.setAttribute('aria-expanded', 'false')
    more.onclick = (e) => { e.stopPropagation(); this.toggleMenu(wrap, more, m) }
    wrap.appendChild(more)
    acts.appendChild(wrap)
  }

  private paintSave(b: HTMLElement, on: boolean): void {
    b.innerHTML = on ? BOOKMARKED : BOOKMARK // constants
    const tip = on ? t('Remove from saved') : t('Save for later')
    b.title = tip
    b.setAttribute('aria-label', tip)
    b.setAttribute('aria-pressed', String(on))
  }

  /** The small "Saved" line on a saved message, as a pinned one has. */
  private mark(art: HTMLElement, on: boolean): void {
    art.classList.toggle('saved', on)
    const body = art.querySelector<HTMLElement>(':scope > .tk-body')
    const had = body?.querySelector(':scope > .tk-saved-mark')
    if (!on) { had?.remove(); return }
    if (!body || had) return
    const line = el('div', 'tk-pinned tk-saved-mark')
    line.innerHTML = BOOKMARKED // a constant
    line.appendChild(el('span', '', t('Saved for later')))
    body.prepend(line)
  }

  /** Every row on screen, in the channel and the thread pane, says whether
   *  its message is saved: rows are kept while unchanged (view.ts). */
  private marks(): void {
    const s = this.load()
    for (const art of document.querySelectorAll<HTMLElement>('.tk-msg[data-id]')) {
      const on = isSaved(s, art.dataset.id!)
      this.mark(art, on)
      const b = art.querySelector<HTMLElement>(':scope > .tk-acts > .tk-act-save')
      if (b && b.getAttribute('aria-pressed') !== String(on)) this.paintSave(b, on)
    }
  }

  private toggle(id: string): void {
    let res = ''
    this.change((s) => { res = toggleSaved(s, id, Date.now()) })
    if (res === 'saved') this.view.status(t('Saved for later. Only you can see what you save.'))
    else if (res === 'full') this.view.status(t('You have saved as many messages as this talk keeps. Remove some first.'))
    else this.view.status(t('Removed from saved'))
  }

  private toggleMenu(wrap: HTMLElement, trigger: HTMLButtonElement, m: Message): void {
    const was = wrap.classList.contains('bkm-open')
    this.closeMenu?.()
    if (was) return
    const menu = el('div', 'bkm-menu')
    menu.setAttribute('role', 'menu')
    const item = (label: string, run: () => void, hint?: string): HTMLButtonElement => {
      const b = el('button', 'bkm-item')
      b.type = 'button'
      b.setAttribute('role', 'menuitem')
      const body = b.appendChild(el('span', 'bkm-body'))
      body.appendChild(el('span', 'bkm-text', label))
      if (hint) body.appendChild(el('span', 'bkm-hint', hint))
      // the button first: a message's controls are drawn only while it has the
      // focus, and shutting the menu takes the focused row away
      b.onclick = (e) => { e.stopPropagation(); trigger.focus(); close(); run() }
      menu.appendChild(b)
      return b
    }
    const link = linkFor(m.id)
    if (link) item(t('Copy link to message'), () => this.copyLink(link), t('Link works in this talk file'))
    const sep = menu.appendChild(el('div', 'bkm-sep'))
    sep.setAttribute('role', 'separator')
    const labels: Record<RemindChoice, string> = {
      m20: t('Remind me in 20 minutes'),
      h1: t('Remind me in 1 hour'),
      h3: t('Remind me in 3 hours'),
      tomorrow: t('Remind me tomorrow at {time}', { time: clock(remindAt('tomorrow', Date.now())) }),
    }
    for (const c of REMIND_CHOICES) item(labels[c], () => this.remind(m.id, c)).dataset.remind = c
    const set = reminderOf(this.load(), m.id)
    if (set !== undefined) item(t('Cancel reminder'), () => this.change((s) => clearReminder(s, m.id)), t('Set for {time}', { time: when(set) })).dataset.remind = 'off'
    wrap.appendChild(menu)
    // open upward when the list would run past the bottom of the messages
    const scroller = wrap.closest('.tk-scroll')
    wrap.classList.add('bkm-open')
    const room = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight
    wrap.classList.toggle('tk-up', menu.getBoundingClientRect().bottom > room)
    trigger.setAttribute('aria-expanded', 'true')

    const outside = (e: Event): void => { if (!wrap.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent): void => {
      // focus has gone elsewhere (Tab, the composer): the keys are the page's
      if (!wrap.contains(document.activeElement)) { close(); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); trigger.focus(); close(); return }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const rows = [...menu.querySelectorAll<HTMLElement>('.bkm-item')]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      // the menu's arrows, not the message list's (it may move between rows)
      e.preventDefault()
      e.stopPropagation()
      rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus()
    }
    const close = (): void => {
      wrap.classList.remove('bkm-open', 'tk-up')
      menu.remove()
      trigger.setAttribute('aria-expanded', 'false')
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
      if (this.closeMenu === close) this.closeMenu = null
    }
    this.closeMenu = close
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    menu.querySelector<HTMLElement>('.bkm-item')?.focus()
  }

  private copyLink(link: string): void {
    const done = (): void => this.view.status(t('Link copied. It opens this message in this talk file.'))
    const fail = (): void => this.view.status(t('The browser did not allow copying.'))
    try {
      const p = navigator.clipboard?.writeText(link)
      if (p) p.then(done, fail)
      else fail()
    } catch { fail() }
  }

  private remind(id: string, c: RemindChoice): void {
    const at = remindAt(c, Date.now())
    let ok = false
    this.change((s) => { ok = setReminder(s, id, at, Date.now()) })
    this.view.status(ok
      ? t('Reminder set for {time}. It shows while this file is open.', { time: when(at) })
      : t('You have saved as many messages as this talk keeps. Remove some first.'))
  }

  // ───────────────────────────────────────────────────────────── reminders

  private schedule(): void {
    window.clearTimeout(this.timer)
    const next = nextReminder(this.load())
    if (next === undefined) return
    this.timer = window.setTimeout(() => this.check(), Math.min(Math.max(0, next - Date.now()), MAX_WAIT))
  }

  /** Fire what is due. Each is cleared in storage before it is shown, so
   *  another tab of this talk that looks next does not show it again. */
  private check(): void {
    const s = this.fresh()
    const due = dueReminders(s, Date.now())
    if (due.length) {
      for (const id of due) clearReminder(s, id)
      this.write(s)
      this.marks()
      this.repaintList()
      for (const id of due) this.fire(id)
    }
    this.schedule()
  }

  private fire(id: string): void {
    const b = this.view.banner(
      () => {
        const hit = findMessage(this.store.doc, id)
        if (!hit) return t('Reminder: a message that was deleted')
        // three values from other people: filled in one pass (later.ts)
        return fillOnce(t('Reminder: {name} in #{channel}: “{text}”'), {
          name: hit.message.name || t('Someone'), channel: hit.channel.name, text: gist(hit.message, 120),
        })
      },
      { label: () => t('Show'), run: () => { this.view.revealMessage(id) } },
    )
    b.classList.add('tk-reminder')
    b.dataset.id = id
  }

  // ───────────────────────────────────────────────────────────── links

  /** Open the message a `#m=` hash names. Anything else in the hash is not
   *  ours and is left alone; an id not in this talk is said, not guessed at. */
  private follow(hash: string): void {
    const id = idFromHash(hash)
    if (!id) return
    if (!this.view.revealMessage(id)) this.view.status(t('That message is not in this talk.'))
  }

  // ───────────────────────────────────────────────────────────── the list

  private paintEntry(): void {
    const n = Object.keys(this.load()).length
    const icon = el('span', 'tk-hash tk-saved-icon')
    icon.innerHTML = BOOKMARK // a constant
    const parts: HTMLElement[] = [icon, el('span', 'tk-ch-name', t('Saved items'))]
    if (n) parts.push(el('span', 'tk-saved-n', n > 99 ? '99+' : String(n)))
    this.entry.replaceChildren(...parts)
    this.entry.title = t('Messages you saved for later, kept in this browser only')
    this.entry.setAttribute('aria-label', n ? t('Saved items: {n}', { n }) : t('Saved items'))
  }

  private openList(): void {
    const body = el('div', 'tk-pinlist tk-savedlist')
    const done = el('button', 'tk-btn tk-primary', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Saved items'), content: body, actions: [done], onClose: () => { this.dialog = null } })
    done.onclick = () => d.close()
    this.dialog = { d, body }
    this.fillList(body)
    d.open()
    ;(body.querySelector<HTMLElement>('.tk-hit:not(:disabled)') ?? done).focus()
    // a listed message can disappear while the list is up
    whileOpen(this.store, body, () => {
      const had = body.contains(document.activeElement)
      this.repaintList()
      if (had) (body.querySelector<HTMLElement>('.tk-hit:not(:disabled)') ?? done).focus()
    })
  }

  private repaintList(): void { if (this.dialog) this.fillList(this.dialog.body) }

  private fillList(body: HTMLElement): void {
    const s = this.load()
    const doc = this.store.doc
    const rows: HTMLElement[] = [el('p', 'tk-dim', t('Kept in this browser only, never in the file. Nobody else sees what you save.'))]
    for (const item of savedList(s)) {
      const row = el('div', 'tk-saved-item')
      row.dataset.id = item.id
      const hit = findMessage(doc, item.id)
      const b = el('button', 'tk-hit')
      b.type = 'button'
      const top = el('div', 'tk-meta')
      if (hit) {
        const { channel, message } = hit
        top.appendChild(el('b', 'tk-name', claimedName(message.name) || t('Someone')))
        top.appendChild(el('span', 'tk-time', '#' + channel.name + ' · ' + when(message.at)))
        b.appendChild(top)
        b.appendChild(el('div', 'tk-text', gist(message, 240)))
        b.onclick = () => { this.dialog?.d.close(); this.view.revealMessage(item.id) }
      } else {
        // not here: deleted, or a talk replaced since. It stays until removed.
        top.appendChild(el('span', 'tk-time', t('Saved {time}', { time: when(item.at) })))
        b.appendChild(top)
        b.appendChild(el('div', 'tk-text tk-dim', t('a message that was deleted')))
        b.disabled = true
        row.classList.add('gone')
      }
      if (item.remind !== undefined) b.appendChild(el('div', 'tk-saved-when', t('Reminder at {time}', { time: when(item.remind) })))
      const x = el('button', 'tk-btn tk-icon tk-saved-remove', '×')
      x.type = 'button'
      x.title = t('Remove from saved')
      x.setAttribute('aria-label', t('Remove from saved'))
      x.onclick = () => this.change((st) => unsave(st, item.id))
      row.append(b, x)
      rows.push(row)
    }
    if (rows.length === 1) rows.push(el('p', 'tk-dim tk-saved-empty', t('Nothing saved yet. Use the bookmark on a message to keep it here.')))
    body.replaceChildren(...rows)
  }
}
