// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Polls on screen: the card a poll message shows, the composer's "Create poll"
// button and its dialog. The format and the counting are model.ts (`poll`,
// `votes`, tally()); this file only draws them.
//
// EVERYTHING A POLL SAYS IS A PEER'S TEXT: the question, every option, and
// the names of the people who voted. It is put on screen with textContent and
// set as a property (`title`), never interpolated into markup. The only
// `innerHTML` here is the constant icon.

import { t } from './i18n.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import './poll.css'
import {
  tally, pollOf, cleanPoll, MAX_POLL_OPTIONS, MAX_POLL_OPTION, MAX_POLL_QUESTION,
  type Message, type Poll, type TalkDoc,
} from './model.ts'

const ICON = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M4 16V9M10 16V4M16 16v-5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** True when the message's text is just its poll's question: the card says it,
 *  so the row does not say it twice. An edited text is shown above the card. */
export function textIsQuestion(m: Message): boolean {
  const p = pollOf(m)
  return !!p && m.text.trim() === p.q
}

/** What a row's drawing depends on beyond the message: the tally. Part of the
 *  row's signature, so a vote anywhere repaints exactly the rows it changes. */
export function pollSig(doc: TalkDoc, m: Message): string {
  if (!m.poll) return ''
  const r = pollOf(m) && tally(doc, m.id)
  return r ? JSON.stringify([r.poll, r.options.map((o) => o.by)]) : ''
}

export interface CardContext {
  /** this reader's author id: their own vote is marked */
  self: string
  /** a view-only or reading copy shows the results and takes no vote */
  readOnly: boolean
  /** the name to show for a voter's author id */
  nameOf: (by: string) => string
  vote: (option: number) => void
}

/** The card of a poll message, or null when the message has no poll this
 *  build can show (its text is then all there is, as in an older build). */
export function pollCard(doc: TalkDoc, m: Message, ctx: CardContext): HTMLElement | null {
  const r = pollOf(m) && tally(doc, m.id)
  if (!r) return null
  const card = el('div', 'tk-poll')
  card.setAttribute('role', 'group')
  card.setAttribute('aria-label', t('Poll: {q}', { q: r.poll.q }))
  const head = el('div', 'tk-poll-head')
  const icon = el('span', 'tk-poll-icon')
  icon.innerHTML = ICON // a constant
  head.append(icon, el('span', 'tk-poll-kind', r.poll.multi ? t('Poll · choose any') : t('Poll · choose one')))
  // an edit back to the question hides the row's text, and with it the mark
  if (m.edited && textIsQuestion(m)) head.appendChild(el('span', 'tk-edited', t('(edited)')))
  card.appendChild(head)
  card.appendChild(el('div', 'tk-poll-q', r.poll.q))

  const most = Math.max(1, ...r.options.map((o) => o.by.length))
  r.options.forEach((o, i) => {
    const mine = o.by.includes(ctx.self)
    const b = el('button', 'tk-poll-opt' + (mine ? ' mine' : ''))
    b.type = 'button'
    b.dataset.option = String(i)
    b.dataset.ctl = 'poll:' + i // focuskeep.ts: a peer's repaint keeps the focus here
    b.disabled = ctx.readOnly
    b.setAttribute('aria-pressed', String(mine))
    const bar = el('span', 'tk-poll-bar')
    bar.style.width = `${Math.round((o.by.length / most) * 100)}%`
    const text = el('span', 'tk-poll-text', o.text)
    const n = el('span', 'tk-poll-n', String(o.by.length))
    b.append(bar, text, n)
    // who chose it: names are a peer's text, so the tip is a property
    const names = o.by.map(ctx.nameOf)
    b.title = names.length ? names.join(', ') : t('No votes yet')
    b.setAttribute('aria-label', t('{option}: {n} vote(s)', { option: o.text, n: o.by.length }) + (mine ? ' · ' + t('your vote') : ''))
    b.onclick = () => {
      // the vote repaints the row, so the button pressed is replaced: give the
      // focus to its successor, or a keyboard voter is thrown to the page
      const row = b.closest<HTMLElement>('.tk-msg')
      const list = row?.parentElement
      const kept = document.activeElement === b
      ctx.vote(i)
      if (!kept || b.isConnected || !row || !list) return
      for (const r of list.querySelectorAll<HTMLElement>(':scope > .tk-msg')) {
        if (r.dataset.id === row.dataset.id) r.querySelector<HTMLElement>(`.tk-poll-opt[data-option="${i}"]`)?.focus()
      }
    }
    card.appendChild(b)
  })
  card.appendChild(el('div', 'tk-poll-foot', r.voters === 1 ? t('1 person voted') : t('{n} people voted', { n: r.voters })))
  return card
}

/** The composer's "Create poll" button. Its words are set by labelPollButtons(). */
export function pollButton(run: () => void): HTMLButtonElement {
  const b = el('button', 'tk-btn tk-icon tk-pollbtn')
  b.type = 'button'
  b.innerHTML = ICON // a constant
  b.onclick = run
  return b
}

/** Say the poll buttons' words again (on every paint, so a language change
 *  reaches them). */
export function labelPollButtons(root: HTMLElement): void {
  for (const b of root.querySelectorAll<HTMLElement>('.tk-pollbtn')) {
    b.title = t('Create poll (or type /poll Question? | Option A | Option B)')
    b.setAttribute('aria-label', t('Create poll'))
  }
}

/** Ask for a poll: a question, one option a line, and whether several may be
 *  chosen. `run` gets a cleaned poll; the dialog stays open, saying why, while
 *  what was typed is not one. */
/** `refuse`: why it cannot be posted now, if it cannot; the dialog then stays. */
export function askPoll(run: (poll: Poll) => void, refuse: () => string = () => ''): void {
  const body = el('div', 'tk-form')
  const qLab = el('label', '', t('Question'))
  const q = el('input')
  q.type = 'text'
  q.maxLength = MAX_POLL_QUESTION
  q.id = 'tkPollQ'
  qLab.appendChild(q)
  const oLab = el('label', '', t('Options, one a line (2 to {n})', { n: MAX_POLL_OPTIONS }))
  const opts = el('textarea')
  opts.rows = 4
  opts.id = 'tkPollOptions'
  oLab.appendChild(opts)
  const mLab = el('label', 'tk-check')
  const multi = el('input')
  multi.type = 'checkbox'
  multi.id = 'tkPollMulti'
  mLab.append(multi, el('span', '', t('Allow choosing more than one')))
  const why = el('p', 'tk-dim')
  body.append(qLab, oLab, mLab, why)
  const cancel = el('button', 'tk-btn', t('Cancel'))
  cancel.type = 'button'
  const ok = el('button', 'tk-btn tk-primary', t('Post poll'))
  ok.type = 'button'
  ok.id = 'tkPollPost'
  const d = createDialog({ title: t('Create poll'), content: body, actions: [cancel, ok] })
  cancel.onclick = () => d.close()
  ok.onclick = () => {
    const lines = opts.value.split('\n')
    const poll = cleanPoll(q.value, lines, multi.checked)
    if (!poll) { why.textContent = t('A poll needs a question and at least 2 different options.'); return }
    if (lines.filter((l) => l.trim()).length > MAX_POLL_OPTIONS || lines.some((l) => [...l.trim()].length > MAX_POLL_OPTION)) {
      why.textContent = t('A poll has at most {n} options of {max} characters each.', { n: MAX_POLL_OPTIONS, max: MAX_POLL_OPTION })
      return
    }
    why.textContent = refuse()
    if (why.textContent) return
    d.close()
    run(poll)
  }
  q.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); opts.focus() } }
  d.open()
  q.focus()
}
