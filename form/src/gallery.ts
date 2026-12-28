// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The template gallery: one card per template (templates.ts), in a dialog.
//
// The cards are buttons in a grid with one tab stop: the arrow keys move
// between them (Left and Right follow the reading direction, Up and Down move
// a row), Home and End jump to the ends, Enter or Space chooses, and Escape
// closes (the shared dialog). Choosing hands a FRESH document to the caller,
// which writes it to a new file; the gallery itself never touches the open
// form.
//
// Names and descriptions are interface strings (t()); what the templates ask
// is the author's text and is not translated.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import { questions, type FormDoc } from './model.ts'
import { TEMPLATES, type TemplateId } from './templates.ts'
import './gallery.css'

/** What the gallery calls each template, read at render time. */
function words(id: TemplateId): { name: string; blurb: string } {
  switch (id) {
    case 'rsvp': return { name: t('Event RSVP'), blurb: t('Who is coming, how many guests, and what they eat') }
    case 'feedback': return { name: t('Customer feedback'), blurb: t('A 0 to 10 recommendation score, the reason, and follow-ups that depend on it') }
    case 'job': return { name: t('Job application'), blurb: t('Contact details, the role, experience and consent to keep the answers') }
    case 'order': return { name: t('Order form'), blurb: t('Product, quantity, pick-up or delivery, a date and contact details') }
    case 'quiz': return { name: t('Quiz'), blurb: t('Graded questions with points and an answer key only you hold') }
    case 'intake': return { name: t('Health intake and consent'), blurb: t('Sensitive questions, sealed so only you can read the answers, and a consent') }
    case 'course': return { name: t('Course evaluation'), blurb: t('A grid of statements, an overall rating and open comments') }
    case 'picnic': return { name: t('Team picnic sign-up'), blurb: t('The sample form: who is coming, guests and food, over two pages') }
  }
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** Open the gallery. `choose` gets a new document (fresh docId and ids) and
 *  the template's name; the dialog is already closed when it runs. `back` is
 *  where focus goes on close when what opened the gallery has gone (a menu
 *  row, a dismissed notice). */
export function openGallery(choose: (doc: FormDoc, name: string) => void, back?: HTMLElement): void {
  const body = el('div', 'fm-dialog fm-gallery')
  body.append(el('p', '', t('Each template becomes a new form in a file of its own, with its own key. The form open now stays as it is.')))
  const grid = el('div', 'fm-tpl-grid')
  grid.setAttribute('role', 'group')
  grid.setAttribute('aria-label', t('Templates'))
  const cards: HTMLButtonElement[] = []
  for (const tpl of TEMPLATES) {
    const { name, blurb } = words(tpl.id)
    const n = questions(tpl.make()).length
    const card = el('button', 'fm-tpl')
    card.type = 'button'
    card.dataset.template = tpl.id
    card.tabIndex = cards.length ? -1 : 0
    const nameEl = el('span', 'fm-tpl-name', name)
    const blurbEl = el('span', 'fm-tpl-blurb', blurb)
    const meta = el('span', 'fm-tpl-meta', n === 1 ? t('1 question') : t('{n} questions', { n }))
    card.append(nameEl, blurbEl, meta)
    card.onclick = () => {
      d.close()
      choose(tpl.make(), name)
    }
    cards.push(card)
    grid.append(card)
  }
  body.append(grid)

  /** How many cards sit on the first row: the grid's column count. */
  const columns = (): number => {
    const top = cards[0].offsetTop
    let n = 0
    while (n < cards.length && cards[n].offsetTop === top) n++
    return Math.max(1, n)
  }
  const move = (to: number): void => {
    const at = Math.max(0, Math.min(cards.length - 1, to))
    for (const [i, c] of cards.entries()) c.tabIndex = i === at ? 0 : -1
    cards[at].focus()
    cards[at].scrollIntoView({ block: 'nearest' })
  }
  grid.addEventListener('keydown', (e) => {
    const at = cards.indexOf(e.target as HTMLButtonElement)
    if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return
    const rtl = getComputedStyle(grid).direction === 'rtl'
    const cols = columns()
    let to = -1
    if (e.key === 'ArrowRight') to = at + (rtl ? -1 : 1)
    else if (e.key === 'ArrowLeft') to = at + (rtl ? 1 : -1)
    else if (e.key === 'ArrowDown') to = at + cols
    else if (e.key === 'ArrowUp') to = at - cols
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = cards.length - 1
    else return
    e.preventDefault()
    if (to < 0 || to >= cards.length) return
    move(to)
  })

  const cancel = el('button', 'fm-bar-btn', t('Cancel'))
  cancel.type = 'button'
  const d = createDialog({
    title: t('New form from a template'), content: body, actions: [cancel],
    onClose: () => { if (back && (!document.activeElement || document.activeElement === document.body)) back.focus() },
  })
  d.card.classList.add('fm-gallery-card')
  cancel.onclick = () => d.close()
  d.open()
  cards[0].focus()
}
