// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The owner's side of a quiz in Results: how often each graded question was
// answered right ("most missed"), and one response's score report, to read,
// print, or save as a static file to hand back to the person who answered.
// The key never leaves the owner file except inside a report the owner saves
// for one person, which is the offline "release scores".

import { t } from './i18n.ts'
import { questions, type FormDoc, type Response } from './model.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { percent, reportHead, reviewList } from './quizreport.ts'
import type { ItemScore } from './contract.ts'

export interface RightRate { right: number; n: number }

/** How many of the graded answers to each item were right. An item a
 *  response did not see (hidden by logic) does not count for it. */
export function rightRates(scores: ({ per?: Record<string, ItemScore> } | null)[]): Map<string, RightRate> {
  const out = new Map<string, RightRate>()
  for (const s of scores) {
    if (!s?.per) continue
    for (const [id, x] of Object.entries(s.per)) {
      const r = out.get(id) ?? { right: 0, n: 0 }
      r.n++
      if (x.right) r.right++
      out.set(id, r)
    }
  }
  return out
}

const pctOf = (r: RightRate): string => percent(r.right, r.n) || '0%'

const p = (cls: string, text: string): HTMLParagraphElement => {
  const e = document.createElement('p')
  e.className = cls
  e.textContent = text
  return e
}

/** "40% answered correctly (2 of 5)" under a graded question in the summary. */
export function rightRateLine(r: RightRate): HTMLElement {
  const e = p('fm-res-dim fm-quiz-rate', t('{pct} answered correctly ({right} of {n})', { pct: pctOf(r), right: r.right, n: r.n }))
  e.dataset.rightRate = String(r.n ? r.right / r.n : 0)
  return e
}

/** The three graded questions answered right least often, worst first; null
 *  when every graded answer was right (or nothing is graded). */
export function mostMissed(doc: FormDoc, rates: Map<string, RightRate>): HTMLElement | null {
  const order = questions(doc)
  const missed = order
    .map((item, i) => ({ item, i, r: rates.get(item.id) }))
    .filter((x): x is { item: typeof x.item; i: number; r: RightRate } => !!x.r && x.r.n > 0 && x.r.right < x.r.n)
    .sort((a, b) => a.r.right / a.r.n - b.r.right / b.r.n || a.i - b.i)
    .slice(0, 3)
  if (!missed.length) return null
  const sec = document.createElement('section')
  sec.className = 'fm-res-q fm-quiz-missed'
  sec.dataset.mostMissed = ''
  const head = document.createElement('h3')
  head.className = 'fm-res-q-h'
  head.textContent = t('Most missed')
  const list = document.createElement('ol')
  list.className = 'fm-quiz-missed-list'
  for (const x of missed) {
    const li = document.createElement('li')
    li.dataset.item = x.item.id
    const name = document.createElement('span')
    name.className = 'fm-quiz-missed-q'
    name.dir = 'auto'
    name.textContent = x.item.label.trim() || t('Question {n}', { n: x.i + 1 })
    const n = document.createElement('span')
    n.className = 'fm-res-dim'
    n.textContent = t('{pct} right ({right} of {n})', { pct: pctOf(x.r), right: x.r.right, n: x.r.n })
    li.append(name, ' ', n)
    list.append(li)
  }
  sec.append(head, list)
  return sec
}

/**
 * One response's score report in a dialog: the sheet, Print, and (when the
 * host can download) Save score report. Printing hides everything but the
 * sheet (quiz.css, `fm-printing-report`).
 */
export function openScoreReport(doc: FormDoc, r: Response, s: { got: number; max: number; per?: Record<string, ItemScore> },
  save?: () => void): void {
  const body = document.createElement('div')
  body.className = 'fm-report'
  body.dataset.scoreReport = ''
  const title = document.createElement('p')
  title.className = 'fm-report-form'
  title.dir = 'auto'
  title.textContent = doc.title || t('Untitled form')
  body.append(title, ...reportHead(r, s), reviewList(doc, r.answers, s.per ?? {}, { all: true }))

  const btn = (words: string, cls = 'fm-btn'): HTMLButtonElement => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = cls
    b.textContent = words
    return b
  }
  const close = btn(t('Close'))
  const print = btn(t('Print'))
  print.dataset.reportPrint = ''
  const actions = [close, print]
  if (save) {
    const keep = btn(t('Save score report'), 'fm-btn fm-primary')
    keep.dataset.reportSave = ''
    keep.addEventListener('click', save)
    actions.push(keep)
  }
  const root = document.documentElement
  const d = createDialog({ title: t('Score report'), content: body, actions, onClose: () => root.classList.remove('fm-printing-report') })
  d.root.classList.add('fm-report-overlay')
  d.card.classList.add('fm-report-card')
  close.addEventListener('click', () => d.close())
  print.addEventListener('click', () => {
    root.classList.add('fm-printing-report')
    const done = (): void => { root.classList.remove('fm-printing-report'); window.removeEventListener('afterprint', done) }
    window.addEventListener('afterprint', done)
    try { window.print() } catch { done() }
  })
  d.open()
}
