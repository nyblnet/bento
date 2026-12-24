// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Paper. Two sheets, both printed by the browser's own print dialog:
//
//   · the BLANK FORM: every page and every question, drawn as a paper form is
//     (empty circles, empty boxes, ruled lines, a grid), for the people who
//     will answer on paper, on a clipboard, at a door;
//   · the RECEIPT: after Submit in a form copy, the questions and the answers
//     this person gave, for their own records. No e-mail is needed: the page
//     that has the answers prints them. Never the response code (that is
//     ciphertext, and paper is no way to send it back).
//
// THE SHEET IS TRANSIENT. It is built only when Print is chosen, appended to
// <body>, and removed on `afterprint` (and, failing that, before the next
// sheet). It is marked data-bento-transient as well, so that even a save that
// lands while the dialog is open can never write it into a file; saves clone
// the pristine shell anyway, so this is the second lock, not the first.
//
// print.css hides everything but the sheet under @media print while the root
// carries `fm-printing`, and hides the sheet on screen at all times.
//
// Nothing here is parsed as markup: every label, option and answer is a text
// node (fill.ts rule 1).

import './print.css'
import { locale, t } from './i18n.ts'
import { ITEM_TYPES, OTHER_ID, type Answers, type FormDoc, type Item, type Option } from './model.ts'
import { ratingMax, scaleRange } from './logic.ts'
import { answerText } from './resultsview.ts'
import { positions, resolveRecall } from './recall.ts'

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

// a hidden field is filled in by the link, never shown and never asked: it
// has no place on paper, blank or answered (DECISIONS.md 2026-12-21)
const known = (item: Item): boolean => (ITEM_TYPES as readonly string[]).includes(item.type) && item.type !== 'hidden'

/** Author text that may recall an answer (recall.ts), as it reads on paper:
 *  the answer given before it, or a blank to write on. */
const recalled = (doc: FormDoc, text: string, answers: Answers, at: number | null): string =>
  resolveRecall(doc, text, answers, at, { yes: t('Yes'), no: t('No'), other: t('Other') })

/** An empty mark: a circle for one-of, a box for any-of. Optionally numbered. */
function mark(kind: 'circle' | 'box', n?: number | string): HTMLElement {
  const m = h('span', `fm-pr-mark fm-pr-${kind}`, n === undefined ? '' : String(n))
  m.dataset.mark = kind
  m.setAttribute('aria-hidden', 'true')
  return m
}

function optionList(options: Option[], kind: 'circle' | 'box', other: boolean): HTMLElement {
  const ul = h('ul', 'fm-pr-opts')
  for (const o of options) {
    const li = h('li', 'fm-pr-opt')
    li.append(mark(kind), h('span', undefined, o.label))
    ul.append(li)
  }
  if (other) {
    const li = h('li', 'fm-pr-opt')
    li.append(mark(kind), h('span', undefined, t('Other:')), h('span', 'fm-pr-fill'))
    ul.append(li)
  }
  return ul
}

const lines = (n: number): HTMLElement => {
  const box = h('div', 'fm-pr-lines')
  for (let i = 0; i < n; i++) box.append(h('div', 'fm-pr-line'))
  return box
}

function writeBox(hint: string, wide = false): HTMLElement {
  const row = h('div', 'fm-pr-row')
  const b = h('span', `fm-pr-write${wide ? ' fm-pr-write-wide' : ''}`)
  b.dataset.mark = 'write'
  row.append(b)
  if (hint) row.append(h('span', 'fm-pr-hint', hint))
  return row
}

/** One question drawn for a pen. */
function blankItem(doc: FormDoc, item: Item, n: number): HTMLElement {
  const q = h('section', 'fm-pr-q')
  q.dataset.prItem = item.id
  // the question's own text sets its side, marks and options included
  q.dir = 'auto'
  if (item.type === 'note') {
    const p = h('p', 'fm-pr-note', recalled(doc, item.label, {}, null))
    p.dir = 'auto'
    q.append(p)
    return q
  }
  const head = h('h3', 'fm-pr-label')
  head.dir = 'auto'
  head.append(h('span', 'fm-pr-num', `${n}.`), ' ', recalled(doc, item.label, {}, null) || t('Untitled question'))
  if (item.required) head.append(h('span', 'fm-pr-req', ' *'))
  q.append(head)
  if (item.help) {
    const help = h('p', 'fm-pr-help', recalled(doc, item.help, {}, null))
    help.dir = 'auto'
    q.append(help)
  }
  const opts = item.options ?? []
  switch (item.type) {
    case 'choice':
    case 'dropdown':
      q.append(optionList(opts, 'circle', !!item.other && item.type === 'choice'))
      break
    case 'multi':
      q.append(h('p', 'fm-pr-hint', t('Tick all that apply.')), optionList(opts, 'box', !!item.other))
      break
    case 'yesno':
      q.append(optionList([{ id: 'yes', label: t('Yes') }, { id: 'no', label: t('No') }], 'circle', false))
      break
    case 'consent': {
      // the statement is the question: one box to tick beside it
      const row = h('div', 'fm-pr-row')
      row.append(mark('box'), h('span', undefined, t('I agree')))
      q.append(row)
      break
    }
    case 'scale':
    case 'rating': {
      const { min: lo, max: hi } = item.type === 'scale' ? scaleRange(item) : { min: 1, max: ratingMax(item) }
      const row = h('div', 'fm-pr-scale')
      if (item.type === 'scale' && item.minLabel) row.append(h('span', 'fm-pr-end', item.minLabel))
      for (let v = lo; v <= hi; v++) row.append(mark('circle', v))
      if (item.type === 'scale' && item.maxLabel) row.append(h('span', 'fm-pr-end', item.maxLabel))
      q.append(row)
      break
    }
    case 'matrix': {
      const table = h('table', 'fm-pr-grid')
      const head = h('tr')
      head.append(h('th'))
      for (const c of opts) head.append(h('th', undefined, c.label))
      const thead = h('thead')
      thead.append(head)
      const body = h('tbody')
      for (const r of item.rows ?? []) {
        const tr = h('tr')
        tr.append(h('th', undefined, r.label))
        for (let i = 0; i < opts.length; i++) {
          const td = h('td')
          td.append(mark(item.multiple ? 'box' : 'circle'))
          tr.append(td)
        }
        body.append(tr)
      }
      table.append(thead, body)
      q.append(table)
      break
    }
    case 'ranking': {
      q.append(h('p', 'fm-pr-hint', t('Number them in order, 1 for the first.')))
      const ul = h('ul', 'fm-pr-opts')
      for (const o of opts) {
        const li = h('li', 'fm-pr-opt')
        li.append(mark('box'), h('span', undefined, o.label))
        ul.append(li)
      }
      q.append(ul)
      break
    }
    case 'paragraph': q.append(lines(5)); break
    case 'date': q.append(writeBox(t('Year-month-day'))); break
    case 'time': q.append(writeBox(t('Hours:minutes'))); break
    case 'number': q.append(writeBox('')); break
    // text, email, url, phone, and anything this build does not know: a line
    default: q.append(lines(1))
  }
  return q
}

function sheetHead(doc: FormDoc, into: HTMLElement): void {
  const title = h('h1', 'fm-pr-title', doc.title.trim() || t('Untitled form'))
  title.dir = 'auto'
  into.append(title)
  if (doc.description) {
    const d = h('p', 'fm-pr-desc', doc.description)
    d.dir = 'auto'
    into.append(d)
  }
}

/** The blank form, every page and question. Exported for the rigs. */
export function blankSheet(doc: FormDoc): HTMLElement {
  const sheet = h('div', 'fm-print')
  sheet.dataset.printSheet = 'blank'
  sheet.setAttribute('aria-hidden', 'true')
  sheet.dir = 'auto'
  sheetHead(doc, sheet)
  if (doc.pages.some((p) => p.items.some((i) => i.required && known(i)))) {
    sheet.append(h('p', 'fm-pr-hint', t('* Required')))
  }
  let n = 0
  for (const page of doc.pages) {
    const items = page.items.filter(known)
    if (!items.length) continue
    const sec = h('div', 'fm-pr-page')
    if (page.title) {
      const ph = h('h2', 'fm-pr-pagetitle', page.title)
      ph.dir = 'auto'
      sec.append(ph)
    }
    for (const item of items) sec.append(blankItem(doc, item, item.type === 'note' ? n : ++n))
    sheet.append(sec)
  }
  return sheet
}

/** What one person answered, for their own records. */
export function receiptSheet(doc: FormDoc, answers: Answers, rid: string, at = new Date()): HTMLElement {
  let when: string
  try { when = at.toLocaleString(locale()) } catch { when = at.toLocaleString() }
  const sheet = h('div', 'fm-print')
  sheet.dataset.printSheet = 'receipt'
  sheet.setAttribute('aria-hidden', 'true')
  sheetHead(doc, sheet)
  const meta = h('p', 'fm-pr-hint')
  meta.append(t('Your answers, as sealed on {when}.', { when }), ' ', t('Receipt:'), ' ', h('code', undefined, rid))
  sheet.append(meta)
  const list = h('dl', 'fm-pr-answers')
  const pos = positions(doc)
  for (const page of doc.pages) for (const item of page.items) {
    if (!known(item) || item.type === 'note') continue
    if (!Object.hasOwn(answers, item.id)) continue
    const text = answerText(item, { rid, at: 0, rev: '', answers })
    if (!text && answers[item.id] !== OTHER_ID) continue
    const dt = h('dt', undefined, recalled(doc, item.label, answers, pos.get(item.id) ?? null) || t('Untitled question'))
    dt.dir = 'auto'
    const dd = h('dd', undefined, text)
    dd.dir = 'auto'
    list.append(dt, dd)
  }
  if (!list.childElementCount) sheet.append(h('p', undefined, t('No questions were answered.')))
  else sheet.append(list)
  sheet.append(h('p', 'fm-pr-hint fm-pr-foot', t("Sealed so that only the form's owner can read them. This page is your own copy.")))
  return sheet
}

/** Put `sheet` on paper: in the DOM only from now until the dialog closes. */
export function printSheet(sheet: HTMLElement): void {
  for (const old of Array.from(document.querySelectorAll('.fm-print'))) old.remove()
  sheet.dataset.bentoTransient = ''
  const root = document.documentElement
  const done = (): void => {
    window.removeEventListener('afterprint', done)
    sheet.remove()
    if (!document.querySelector('.fm-print')) root.classList.remove('fm-printing')
  }
  window.addEventListener('afterprint', done)
  document.body.append(sheet)
  root.classList.add('fm-printing')
  try { window.print() } catch { done() }
}
