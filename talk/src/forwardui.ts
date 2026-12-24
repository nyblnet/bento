// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Forward and #channel on screen: the Forward… dialog, the card a forward is
// drawn with, `#name` links in message text, and the `#` list in a composer.
// The format and the rules are forward.ts; view.ts hooks these in.
//
// Everything drawn here was written by somebody else (a name, a channel name,
// the forwarded text): it reaches the page through textContent and md.ts's
// data tree, never as markup. The only innerHTML is the constant icon.

import { t } from './i18n.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { plain } from './md.ts'
import { channelOf, findMessage, filesOf, shownFileName, isArchived, type Message, type TalkDoc } from './model.ts'
import { channelChoices, channelMatches, commentOf, forwardMessage, forwardOf, fwdOf, splitChannels, type Fwd } from './forward.ts'
import { whileOpen } from './whileopen.ts'
import { claimedName } from './vouchstate.ts'
import type { Store } from './store.ts'
import { me } from './viewer.ts'

export const FWD_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M12 5l5 5-5 5M17 10H8a5 5 0 00-5 5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** Both values are somebody else's text, and t() fills its placeholders one
 *  after another: a person named `{channel}` would be filled with the channel.
 *  So t() gets two private-use marks, and both are filled in one pass. */
const fromWords = (words: (v: { name: string; channel: string }) => string, name: string, channel: string): string =>
  words({ name: '\ue000', channel: '\ue001' }).replace(/[\ue000\ue001]/g, (c) => (c === '\ue000' ? name : channel))

// ───────────────────────────────────────────────────────────── the dialog

export interface ForwardHost {
  store: Store
  status(text: string): void
}

/** Forward… : pick a channel (the search narrows the list), add a comment if
 *  you like, and the forward is posted there. The reader stays where they are. */
export function openForward(host: ForwardHost, srcId: string): void {
  const { store } = host
  const src = findMessage(store.doc, srcId)
  if (!src || store.readOnly) return
  const body = el('div', 'tk-form tk-fwd-form')
  const preview = body.appendChild(el('div', 'tk-fwd tk-fwd-preview'))
  // what will be forwarded: the message, or, for a forward with no comment of
  // its own, the original it carries (forward.ts forwardMessage)
  const own = commentOf(src.message).trim()
  const inner = own ? null : fwdOf(src.message)
  preview.appendChild(el('div', 'tk-fwd-head', fromWords((v) => t('{name} in #{channel}', v),
    claimedName(inner ? inner.name : src.message.name) || t('Someone'), inner ? inner.ch : src.channel.name)))
  preview.appendChild(el('div', 'tk-fwd-gist', plain(inner ? inner.text : own, 160) || shownFileName(filesOf(src.message)[0]?.name)))

  if (forwardOf(store.doc, srcId)?.fwd.ttl) {
    body.appendChild(el('p', 'tk-dim', t('This message disappears, and so does its forward, at the same time.')))
  }

  const findLab = body.appendChild(el('label', '', t('Forward to')))
  const find = findLab.appendChild(el('input'))
  find.type = 'search'
  find.placeholder = t('Search channels')
  find.setAttribute('aria-label', t('Search channels'))
  find.maxLength = 40
  const list = body.appendChild(el('div', 'tk-fwd-list'))
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', t('Channels'))
  const noteLab = body.appendChild(el('label', '', t('Add a comment (optional)')))
  const note = noteLab.appendChild(el('textarea'))
  note.rows = 2
  note.maxLength = 4000

  const cancel = el('button', 'tk-btn', t('Cancel'))
  cancel.type = 'button'
  const go = el('button', 'tk-btn tk-primary', t('Forward'))
  go.type = 'button'
  const d = createDialog({ title: t('Forward message'), content: body, actions: [cancel, go] })
  let picked: string | null = null

  const paint = (): void => {
    // an archived channel is read-only on screen, so it is not offered
    const found = channelMatches(store.doc, find.value.trim().replace(/^#+/, ''), Infinity).filter((c) => !isArchived(c)).slice(0, 50)
    list.replaceChildren(...found.map((ch) => {
      const b = el('button', 'tk-fwd-ch' + (picked === ch.id ? ' on' : ''))
      b.type = 'button'
      b.dataset.id = ch.id
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(picked === ch.id))
      b.appendChild(el('span', 'tk-fwd-hash', '#'))
      b.appendChild(el('span', '', ch.name))
      if (ch.id === src.channel.id) b.appendChild(el('span', 'tk-dim', t('(this channel)')))
      b.onclick = () => { picked = ch.id; paint(); note.focus() }
      return b
    }))
    if (!found.length) list.appendChild(el('p', 'tk-dim', t('No channel matches.')))
    go.disabled = !picked || !channelOf(store.doc, picked)
  }
  find.oninput = paint
  find.onkeydown = (e) => {
    // Enter takes the first channel the search left
    if (e.key === 'Enter') {
      e.preventDefault()
      const first = list.querySelector<HTMLElement>('.tk-fwd-ch')
      if (first) first.click()
    }
  }
  const send = (): void => {
    if (!picked) return
    const to = channelOf(store.doc, picked)
    if (!to) return
    let made: Message | null = null
    store.commit(() => { made = forwardMessage(store.doc, srcId, to.id, me(), note.value) })
    d.close()
    host.status(made ? t('Forwarded to #{name}', { name: to.name }) : t('That message is no longer here.'))
  }
  note.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send() }
  }
  cancel.onclick = () => d.close()
  go.onclick = send
  paint()
  d.open()
  find.focus()
  // the message can be deleted, or disappear, while its words are up here
  whileOpen(store, body, () => { if (findMessage(store.doc, srcId)) paint(); else { d.close(); host.status(t('That message is no longer here.')) } })
}

// ───────────────────────────────────────────────────────────── the card

/** What a forward's card is drawn from; part of a row's signature, so a row
 *  is redrawn when its original comes or goes or its channel is renamed. */
export interface FwdView extends Fwd {
  /** the original is still in this talk: the card jumps to it */
  live: boolean
  /** the channel's name now, or as it was when forwarded */
  chName: string
}

export function fwdView(doc: TalkDoc, m: Message): FwdView | undefined {
  const f = fwdOf(m)
  if (!f) return undefined
  const hit = findMessage(doc, f.id)
  return { ...f, name: claimedName(f.name), live: !!hit, chName: hit?.channel.name ?? channelOf(doc, f.from)?.name ?? f.ch }
}

/** The quoted card. `text` renders the forwarded text into a node (view.ts
 *  renderBlocks, so links and #channels behave as in any message); `jump`
 *  goes to the original. The caller appends the forward's files to it. */
export function fwdCard(f: FwdView, text: (into: HTMLElement) => void, jump: (id: string) => void, when: string): HTMLElement {
  const card = el('div', 'tk-fwd')
  const head = el('button', 'tk-fwd-head')
  head.type = 'button'
  const icon = el('span', 'tk-fwd-icon')
  icon.innerHTML = FWD_ICON // a constant
  head.appendChild(icon)
  head.appendChild(el('span', 'tk-fwd-from', f.chName
    ? fromWords((v) => t('Forwarded from {name} · #{channel}', v), f.name || t('Someone'), f.chName)
    : t('Forwarded from {name}', { name: f.name || t('Someone') })))
  if (when) head.appendChild(el('span', 'tk-time', when))
  if (f.live) {
    head.title = t('Go to the original message')
    head.onclick = () => jump(f.id)
  } else {
    head.disabled = true
    head.title = t('The original message is no longer here')
  }
  card.appendChild(head)
  if (f.text.trim()) {
    const body = el('div', 'tk-text')
    text(body)
    card.appendChild(body)
  }
  return card
}

// ───────────────────────────────────────────────────────────── #channel links

/** Append `text` to `into`, a `#name` of an existing channel as a link to it.
 *  `chans` are the names this row links (channelRefs). */
export function appendChannelRuns(into: HTMLElement, text: string, chans: string[]): void {
  if (!chans.length) { into.appendChild(document.createTextNode(text)); return }
  for (const run of splitChannels(text, chans)) {
    if (run.ch === undefined) { into.appendChild(document.createTextNode(run.v)); continue }
    const a = el('button', 'tk-chlink', run.v)
    a.type = 'button'
    a.dataset.ch = run.ch
    into.appendChild(a)
  }
}

/** One listener for every `#name` link under `root`: open that channel, by
 *  NAME at the moment of the click (a link drawn before a rename still goes
 *  where its text says, or nowhere). */
export function wireChannelLinks(root: HTMLElement, open: (channelId: string) => void, doc: () => TalkDoc): void {
  root.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('.tk-chlink')
    if (!a || !root.contains(a)) return
    const ch = doc().channels.find((c) => c.name === a.dataset.ch)
    if (ch) { e.preventDefault(); open(ch.id) }
  })
}

// ───────────────────────────────────────────────────────────── the # list

/**
 * `#` in a composer offers the talk's channels, as `@` offers people: arrows
 * move, Enter or Tab picks, Esc closes. The text gets a plain `#name `; the
 * link is drawn from it at render time.
 *
 * The keys are taken in the CAPTURE phase on the composer's form, so they
 * reach the list before the textarea's own Enter-sends handler.
 */
export function wireChannelPicker(input: HTMLTextAreaElement, doc: () => TalkDoc, readOnly: () => boolean): void {
  let box: HTMLElement | null = null
  let items: string[] = []
  let on = 0
  const close = (): void => { box?.remove(); box = null; items = [] }
  const mark = (): void => {
    if (!box) return
    ;[...box.children].forEach((b, i) => { b.classList.toggle('on', i === on); b.setAttribute('aria-selected', String(i === on)) })
  }
  const pick = (i: number): void => {
    const name = items[i]
    const caret = input.selectionStart
    const start = input.value.lastIndexOf('#', caret - 1)
    close()
    if (name === undefined || start < 0) return
    const put = '#' + name + ' '
    input.value = input.value.slice(0, start) + put + input.value.slice(caret)
    input.setSelectionRange(start + put.length, start + put.length)
    input.focus()
    input.dispatchEvent(new Event('input')) // grow, draft: as if it had been typed
  }
  input.addEventListener('input', () => {
    const before = input.value.slice(0, input.selectionStart)
    const m = /(?:^|[^\p{L}\p{N}_&#])#([\p{L}\p{N}_-]{0,40})$/u.exec(before)
    if (!m || readOnly()) { close(); return }
    const next = channelChoices(doc(), m[1].toLowerCase())
    if (!next.length) { close(); return }
    if (!box) {
      box = el('div', 'tk-mentions tk-chpick')
      box.setAttribute('role', 'listbox')
      box.setAttribute('aria-label', t('Channels to link'))
      input.parentElement!.appendChild(box)
      on = 0
    }
    on = Math.min(on, next.length - 1)
    items = next
    box.replaceChildren(...items.map((name, i) => {
      const b = el('button', 'tk-mention' + (i === on ? ' on' : ''))
      b.type = 'button'
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(i === on))
      b.appendChild(el('span', 'tk-fwd-hash', '#'))
      b.appendChild(el('span', '', name))
      b.onmousedown = (e) => e.preventDefault() // the composer keeps its focus
      b.onclick = () => pick(i)
      return b
    }))
  })
  input.addEventListener('blur', close)
  input.form?.addEventListener('keydown', (e) => {
    if (!box || e.target !== input || e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      on = (on + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
      mark()
    } else if (e.key === 'Enter' || e.key === 'Tab') pick(on)
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }, true)
}
