// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// ⌘K / Ctrl+K: the quick switcher. One field that finds a channel (with its
// unread count), a person (Enter jumps to their newest message), a message
// (the newest search hits) or a command (commands.ts), and the keys that walk
// the channels: Alt+↑/↓, and Alt+Shift+↑/↓ for those with something unread.
//
// It is the shared modal dialog (kernel/src/ui/dialog.ts): role=dialog,
// aria-modal, a focus trap, Esc closes it and hands focus back to where ⌘K
// was pressed. Inside, the field is a combobox over a listbox; the arrows move
// the active option (aria-activedescendant), Enter or a click takes it.
//
// EVERY ROW IS SOMEONE ELSE'S TEXT: channel names, people's names, messages.
// They are put on screen with textContent only; this file has no innerHTML.
//
// What the switcher remembers — the channels this reader opened lately — is
// the reader's, in this browser by docId, never in the file.

import { createDialog, type Dialog } from '../../kernel/src/ui/dialog.ts'
import '../../kernel/src/ui/dialog.css'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { resolvedTheme, setTheme } from '../../kernel/src/theme.ts'
import { t } from './i18n.ts'
import { channelOf } from './model.ts'
import type { Store } from './store.ts'
import { authorId, isMuted, mentionCount, unreadCount } from './viewer.ts'
import {
  dispatch, keyLabel, paletteEntries, stepChannel, talkCommands, touchRecent,
  type Command, type Entry, type ViewActions,
} from './commands.ts'
import './palette.css'

/** How many rows the list draws at most. */
const ROWS = 50

const recentKey = (docId: string): string => `bento-talk-recent-${docId}`

export interface Palette {
  commands: Command[]
  open(query?: string): void
  close(): void
  readonly isOpen: boolean
}

/** Wire the switcher and the keys into the running talk. Call once, after the view. */
export function installPalette(store: Store, view: ViewActions): Palette {
  const recent = (): string[] => {
    const v = lsJson<unknown>(recentKey(store.doc.docId), [])
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  }
  const touch = (): void => { lsSetJson(recentKey(store.doc.docId), touchRecent(recent(), store.channelId)) }
  touch()
  store.on('view', touch)

  /** A channel's badge as the sidebar draws it; the open one is being read. */
  const badge = (id: string): { n: number; mention: number } => {
    if (id === store.channelId) return { n: 0, mention: 0 }
    const mention = mentionCount(store.doc, id)
    return { n: isMuted(store.doc.docId, id) ? 0 : unreadCount(store.doc, id), mention }
  }

  const step = (dir: 1 | -1, unread: boolean): void => {
    const pick = unread ? (c: { id: string }) => { const b = badge(c.id); return b.n > 0 || b.mention > 0 } : undefined
    const id = stepChannel(store.doc, store.channelId, dir, pick)
    if (id) view.openChannel(id)
    else if (unread) view.status(t('No other channel has unread messages'))
  }

  let dialog: Dialog | null = null
  /** the open switcher's repaint: what a peer changes (a new unread, a
   *  renamed or deleted channel) shows while it is open */
  let repaint: (() => void) | null = null

  const commands = talkCommands({
    view,
    readOnly: () => store.readOnly,
    dark: () => resolvedTheme() === 'dark',
    toggleTheme: () => { setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark') },
    step,
    openSwitcher: () => open(),
  })

  function choose(e: Entry): void {
    dialog?.close()
    const to = e.target
    if (to.kind === 'channel') view.openChannel(to.channelId)
    else if (to.kind === 'person' || to.kind === 'message') view.show(to.channelId, to.messageId)
    else if (to.kind === 'search') view.search(to.query)
    else commands.find((c) => c.id === to.id)?.run()
  }

  function open(query = ''): void {
    if (dialog) return
    const box = document.createElement('div')
    box.className = 'tk-pal'
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'tk-pal-input'
    input.id = 'tkPalInput'
    input.spellcheck = false
    input.autocomplete = 'off'
    input.placeholder = t('Jump to a channel, person, message or command')
    input.setAttribute('aria-label', t('Jump to…'))
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-autocomplete', 'list')
    input.setAttribute('aria-controls', 'tkPalList')
    const list = document.createElement('ul')
    list.className = 'tk-pal-list'
    list.id = 'tkPalList'
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', t('Results'))
    const foot = document.createElement('div')
    foot.className = 'tk-pal-foot'
    foot.textContent = t('Type # for channels, @ for people, > for commands')
    box.append(input, list, foot)

    let shown: Entry[] = []
    let at = 0
    const mark = (): void => {
      list.querySelectorAll('[role=option]').forEach((li, i) => li.setAttribute('aria-selected', String(i === at)))
      input.setAttribute('aria-activedescendant', shown.length ? `tkPalOpt${at}` : '')
      list.querySelector<HTMLElement>(`#tkPalOpt${at}`)?.scrollIntoView?.({ block: 'nearest' })
    }
    const paint = (keep = false): void => {
      // a repaint keeps the active row where it is, by what it is
      const was = keep ? shown[at]?.key : undefined
      shown = paletteEntries({
        doc: store.doc, query: input.value, current: store.channelId, recent: recent(),
        self: authorId(), commands, badge,
      }).slice(0, ROWS)
      const again = was === undefined ? -1 : shown.findIndex((e) => e.key === was)
      at = again >= 0 ? again : Math.min(at, Math.max(0, shown.length - 1))
      list.replaceChildren(...shown.map((e, i) => row(e, i, () => choose(e), () => { if (at !== i) { at = i; mark() } })))
      if (!shown.length) {
        const li = document.createElement('li')
        li.className = 'tk-pal-empty'
        li.setAttribute('role', 'presentation')
        li.textContent = t('Nothing matches')
        list.appendChild(li)
      }
      mark()
    }

    input.addEventListener('input', () => { at = 0; paint() })
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return // an IME's Enter is its own
      const n = shown.length
      if (e.key === 'ArrowDown' && !e.altKey) { e.preventDefault(); if (n) { at = (at + 1) % n; mark() } }
      else if (e.key === 'ArrowUp' && !e.altKey) { e.preventDefault(); if (n) { at = (at - 1 + n) % n; mark() } }
      else if (e.key === 'PageDown') { e.preventDefault(); if (n) { at = Math.min(n - 1, at + 8); mark() } }
      else if (e.key === 'PageUp') { e.preventDefault(); if (n) { at = Math.max(0, at - 8); mark() } }
      else if (e.key === 'Enter') { e.preventDefault(); const pick = shown[at]; if (pick) choose(pick) }
    })

    dialog = createDialog({ label: t('Jump to…'), content: box, onClose: () => { dialog = null; repaint = null } })
    repaint = () => paint(true)
    dialog.root.classList.add('tk-pal-overlay')
    dialog.card.classList.add('tk-pal-card')
    input.value = query
    paint()
    dialog.open()
    input.focus()
  }

  // Capture phase, on the window: ⌘K is the switcher's before view.ts's older
  // handler (which focused the search box) can see it, and Alt+↑ in an empty
  // composer walks the channels instead of editing the last message.
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return
    const k = e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey
    if (dialog) {
      if (k) { e.preventDefault(); e.stopImmediatePropagation(); dialog.close() }
      return
    }
    // another dialog is open: its keys are its own, and ⌘K does nothing behind it
    if (document.querySelector('.bkd-overlay')) {
      if (k) { e.preventDefault(); e.stopImmediatePropagation() }
      return
    }
    // An edit of a message in progress keeps its keys: a channel switch ends
    // the edit (view.ts onView) and would drop the unsaved words, so Alt+↑/↓
    // there stay the text field's own.
    if (e.altKey && e.target instanceof Element && e.target.closest('.tk-editbox')) return
    if (dispatch(commands, e)) e.stopImmediatePropagation()
  }, true)

  store.on('doc', () => repaint?.())
  store.on('remote', () => repaint?.())

  // a channel that was deleted is dropped from the recents the next time they are read
  store.on('doc', () => { if (!channelOf(store.doc, store.channelId)) touch() })

  return {
    commands,
    open,
    close: () => dialog?.close(),
    get isOpen() { return !!dialog },
  }
}

/** One option. Its words are text nodes: a name made of markup stays markup-shaped text. */
function row(e: Entry, i: number, pick: () => void, hover: () => void): HTMLLIElement {
  const li = document.createElement('li')
  li.className = 'tk-pal-opt tk-pal-' + e.target.kind
  li.id = `tkPalOpt${i}`
  li.setAttribute('role', 'option')
  li.dataset.key = e.key
  const icon = span('tk-pal-icon', e.target.kind === 'channel' ? '#' : e.target.kind === 'person' ? '@'
    : e.target.kind === 'command' ? '›' : e.target.kind === 'search' ? '⌕' : '“')
  icon.setAttribute('aria-hidden', 'true')
  const main = span('tk-pal-main', '')
  main.appendChild(span('tk-pal-label', e.target.kind === 'search' ? t('Search messages for “{q}”', { q: e.label }) : e.label))
  if (e.detail) main.appendChild(span('tk-pal-detail', e.detail))
  li.append(icon, main)
  if (e.unread || e.mention) {
    // as the sidebar draws it: a muted channel shows only its mentions
    const n = e.unread ?? e.mention ?? 0
    const b = span('tk-badge' + (e.mention ? ' mention' : ''), n > 99 ? '99+' : String(n))
    b.setAttribute('aria-label', e.unread && e.mention ? t('{n} unread, {m} mentioning you', { n: e.unread, m: e.mention })
      : e.unread ? t('{n} unread', { n: e.unread }) : t('{m} mentioning you', { m: e.mention ?? 0 }))
    li.appendChild(b)
  }
  if (e.keys?.length) {
    const keys = span('tk-pal-keys', '')
    for (const k of e.keys) keys.appendChild(document.createElement('kbd')).textContent = keyLabel(k)
    li.appendChild(keys)
  }
  const kind = e.target.kind
  li.appendChild(span('tk-pal-kind', kind === 'channel' ? t('Channel') : kind === 'person' ? t('Person')
    : kind === 'command' ? t('Command') : kind === 'message' ? t('Message') : t('Search')))
  li.addEventListener('mousedown', (ev) => ev.preventDefault()) // the field keeps focus
  li.addEventListener('click', pick)
  li.addEventListener('mousemove', hover)
  return li
}

function span(cls: string, text: string): HTMLSpanElement {
  const s = document.createElement('span')
  s.className = cls
  if (text) s.textContent = text
  return s
}
