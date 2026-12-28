// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A quiz, question by question: what was answered, whether it was right, the
// right answer when it was not, the points, and the author's feedback. One
// builder for three places: the done page of a practice quiz, the owner's
// score report in Results, and the score report saved as its own file.
//
// Rules this module holds:
//
//   1. NOTHING IS PARSED AS MARKUP. Labels, answers and feedback are author
//      or respondent text; they reach the page through textContent only.
//   2. RIGHT AND WRONG ARE NEVER COLOUR ALONE: each carries a mark and a word.
//   3. A SAVED SCORE REPORT IS STATIC. It is built with DOM calls in a
//      document of its own and serialized: no script, no event handler, no
//      external anything, and a CSP that forbids all of it besides. It holds
//      ONE response, the one it reports on.

import { t, locale } from './i18n.ts'
import { OPTION_TYPES, OTHER_ID, optionLabel, questions, type Answers, type FormDoc, type Item, type Response } from './model.ts'
import { cleanAnswer, cleanAnswers, otherText } from './logic.ts'
import { isSignature, readFile, typedName } from './attach.ts'
import { sizeText } from './fillattach.ts'
import { positions, resolveRecall } from './recall.ts'
import type { ItemScore } from './contract.ts'

/** The saved report's policy: nothing loads, nothing runs; its own style only. */
export const REPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"

/** An answer as words, the way Results shows it. `all` is the whole answer
 *  set (a stranger's data: any shape). '' when there is none. */
export function answerText(item: Item, all: unknown): string {
  if (!all || typeof all !== 'object' || !Object.hasOwn(all, item.id)) return ''
  const a: unknown = (all as Record<string, unknown>)[item.id]
  const one = (v: unknown): string => {
    if (OPTION_TYPES.includes(item.type) && v === OTHER_ID) {
      const text = otherText(item, all)
      return text === undefined ? t('Other') : t('Other: {text}', { text })
    }
    return OPTION_TYPES.includes(item.type) ? optionLabel(item, String(v)) : String(v)
  }
  // a signature is "Signed", or the name typed; a file its name and size:
  // never the strokes or the bytes (attach.ts), on screen, on paper or in a report
  if (item.type === 'signature') {
    if (!isSignature(a)) return ''
    const name = typedName(a)
    return name === null ? t('Signed') : t('Signed by typing: {name}', { name })
  }
  if (item.type === 'file') {
    const f = readFile(a)
    return f ? `${f.name} (${sizeText(f.size)})` : ''
  }
  if (item.type === 'hidden') return typeof a === 'string' ? a : ''
  if (item.type === 'yesno' || item.type === 'consent') return a === 'yes' ? t('Yes') : a === 'no' ? t('No') : ''
  if (item.type === 'ranking') {
    // an order that is not a full one is not an answer (logic.ts), so it is not shown as one
    const order = cleanAnswer(item, a)
    return Array.isArray(order) ? order.map((id, i) => `${i + 1}. ${optionLabel(item, id)}`).join('\n') : ''
  }
  if (item.type === 'matrix') {
    const grid = cleanAnswer(item, a)
    if (!grid || typeof grid !== 'object' || Array.isArray(grid)) return ''
    return (item.rows ?? []).filter((row) => Object.hasOwn(grid, row.id)).map((row) => {
      const x = grid[row.id]
      return `${row.label}: ${(Array.isArray(x) ? x : [x]).map((id) => optionLabel(item, id)).join(', ')}`
    }).join('\n')
  }
  if (Array.isArray(a)) return a.map(one).join(', ')
  if (typeof a === 'string' || typeof a === 'number') return one(a)
  return ''
}

/** The right answer as words: the options marked correct, Yes or No, or the
 *  accepted answers. '' when the item has no key. */
export function keyText(item: Item): string {
  const key = Array.isArray(item.correct) ? item.correct.filter((c): c is string => typeof c === 'string') : []
  if (!key.length) return ''
  if (item.type === 'yesno') return key[0] === 'yes' ? t('Yes') : key[0] === 'no' ? t('No') : ''
  if (OPTION_TYPES.includes(item.type)) return key.map((id) => optionLabel(item, id)).join(', ')
  return key.join(' / ')
}

const fmt = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 })

/** "60%" of a score, or '' when there is nothing to score. */
export const percent = (got: number, max: number): string => (max > 0 ? `${Math.round((got / max) * 100)}%` : '')

/**
 * The question by question list. Graded items show their verdict; with
 * `all`, the questions the quiz does not grade are listed too, with the
 * answer alone. `d` is the document the nodes belong to (a saved report is
 * built in a document of its own).
 */
export function reviewList(doc: FormDoc, answers: unknown, per: Record<string, ItemScore>,
  opts: { all?: boolean; d?: Document } = {}): HTMLOListElement {
  const d = opts.d ?? document
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = d.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  const list = el('ol', 'fm-quiz-review')
  // a label that recalls an answer reads with this person's answer (recall.ts)
  let given: Answers = {}
  try { given = answers && typeof answers === 'object' ? cleanAnswers(doc, answers as Answers) : {} } catch { given = {} }
  const pos = positions(doc)
  const words = { yes: t('Yes'), no: t('No'), other: t('Other') }
  questions(doc).forEach((item, i) => {
    // a hidden field was never shown to the person this is for (DECISIONS.md 2026-12-21)
    if (item.type === 'hidden') return
    const s = Object.hasOwn(per, item.id) ? per[item.id] : undefined
    const said = answerText(item, answers)
    if (!s && (!opts.all || !said)) return
    const li = el('li', `fm-quiz-item ${s ? (s.right ? 'fm-quiz-right' : 'fm-quiz-wrong') : 'fm-quiz-ungraded'}`)
    li.dataset.item = item.id
    if (s) li.dataset.right = String(s.right)
    const q = el('h3', 'fm-quiz-q', resolveRecall(doc, item.label, given, pos.get(item.id) ?? null, words).trim() || t('Question {n}', { n: i + 1 }))
    q.dir = 'auto'
    li.append(q)
    if (s) {
      const verdict = el('p', 'fm-quiz-verdict')
      const mark = el('span', 'fm-quiz-mark', s.right ? '\u2713' : '\u2717')
      mark.setAttribute('aria-hidden', 'true')
      verdict.append(mark, el('span', 'fm-quiz-word', s.right ? t('Right') : t('Wrong')),
        el('span', 'fm-quiz-pts', t('Points: {got} of {max}', { got: fmt(s.got), max: fmt(s.max) })))
      li.append(verdict)
    }
    const dl = el('dl', 'fm-quiz-ans')
    const pair = (name: string, value: string, cls: string): void => {
      const row = el('div', cls)
      const dd = el('dd', undefined, value)
      dd.dir = 'auto'
      row.append(el('dt', undefined, name), dd)
      dl.append(row)
    }
    pair(t('Your answer'), said || t('No answer'), 'fm-quiz-given')
    if (s && !s.right) {
      const want = keyText(item)
      if (want) pair(t('Right answer'), want, 'fm-quiz-want')
    }
    li.append(dl)
    if (s?.feedback) {
      const fb = el('p', 'fm-quiz-feedback', s.feedback)
      fb.dir = 'auto'
      li.append(fb)
    }
    list.append(li)
  })
  return list
}

const REPORT_CSS = `
:root{color-scheme:light dark;--ink:#1e2a3a;--dim:#5b6677;--line:#d9dee6;--bg:#fff;--card:#f6f8fb;--ok:#1d7a46;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--ink:#e7ebf1;--dim:#a3acb9;--line:#3a4352;--bg:#14181f;--card:#1c222b;--ok:#6fd39b;--bad:#ff8a80}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 16px 48px}
.kicker{margin:0;color:var(--dim);font-size:13px;letter-spacing:.04em;text-transform:uppercase}
h1{margin:4px 0 4px;font-size:24px;line-height:1.25;overflow-wrap:anywhere}
.when{margin:0 0 16px;color:var(--dim)}
.total{margin:0 0 24px;padding:12px 16px;border:1px solid var(--line);border-radius:10px;background:var(--card);font-size:18px;font-weight:600}
.fm-quiz-review{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.fm-quiz-item{padding:14px 16px;border:1px solid var(--line);border-inline-start-width:4px;border-radius:10px;break-inside:avoid}
.fm-quiz-right{border-inline-start-color:var(--ok)}
.fm-quiz-wrong{border-inline-start-color:var(--bad)}
.fm-quiz-q{margin:0 0 6px;font-size:16px;overflow-wrap:anywhere;white-space:pre-wrap}
.fm-quiz-verdict{margin:0 0 8px;display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;font-weight:600}
.fm-quiz-right .fm-quiz-verdict{color:var(--ok)}
.fm-quiz-wrong .fm-quiz-verdict{color:var(--bad)}
.fm-quiz-pts{color:var(--dim);font-weight:400}
.fm-quiz-ans{margin:0;display:grid;gap:4px}
.fm-quiz-ans div{display:flex;flex-wrap:wrap;gap:0 8px}
.fm-quiz-ans dt{color:var(--dim)}
.fm-quiz-ans dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.fm-quiz-feedback{margin:10px 0 0;padding:8px 12px;border-radius:8px;background:var(--card);white-space:pre-wrap;overflow-wrap:anywhere}
.foot{margin-top:32px;color:var(--dim);font-size:12px}
@media print{body{background:#fff;color:#000}main{padding:0}.total,.fm-quiz-feedback{background:none}}
`

/** The heading lines every score report starts with. */
export function reportHead(r: Response, s: { got: number; max: number }, d: Document = document): HTMLElement[] {
  const p = (cls: string, text: string): HTMLElement => {
    const e = d.createElement('p')
    e.className = cls
    e.textContent = text
    return e
  }
  const when = Number.isFinite(r.at) ? new Date(r.at).toLocaleString() : t('Unknown time')
  const pct = percent(s.got, s.max)
  const total = t('Score: {got} of {max}', { got: fmt(s.got), max: fmt(s.max) })
  return [p('when', t('Submitted {when}', { when })), p('total', pct ? `${total} (${pct})` : total)]
}

/**
 * One response's score report as a complete HTML file (rule 3). The text
 * comes out of the serializer, which escapes it; nothing here is a template.
 */
export function scoreReportHtml(doc: FormDoc, r: Response, s: { got: number; max: number; per?: Record<string, ItemScore> }): string {
  const d = document.implementation.createHTMLDocument('')
  const html = d.documentElement
  html.lang = locale()
  html.dir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'
  const head = d.head
  head.replaceChildren()
  const meta = (attrs: Record<string, string>): void => {
    const m = d.createElement('meta')
    for (const [k, v] of Object.entries(attrs)) m.setAttribute(k, v)
    head.append(m)
  }
  meta({ charset: 'utf-8' })
  meta({ 'http-equiv': 'Content-Security-Policy', content: REPORT_CSP })
  meta({ name: 'referrer', content: 'no-referrer' })
  meta({ name: 'viewport', content: 'width=device-width, initial-scale=1' })
  const title = d.createElement('title')
  title.textContent = `${t('Score report')} · ${doc.title || t('Untitled form')}`
  const style = d.createElement('style')
  style.textContent = REPORT_CSS
  head.append(title, style)

  const main = d.createElement('main')
  const kicker = d.createElement('p')
  kicker.className = 'kicker'
  kicker.textContent = t('Score report')
  const h1 = d.createElement('h1')
  h1.dir = 'auto'
  h1.textContent = doc.title || t('Untitled form')
  const foot = d.createElement('p')
  foot.className = 'foot'
  foot.textContent = t('Made with bento/form. This page holds one person\'s answers and nothing else.')
  main.append(kicker, h1, ...reportHead(r, s, d), reviewList(doc, r.answers, s.per ?? {}, { all: true, d }), foot)
  d.body.replaceChildren(main)
  return `<!doctype html>\n${html.outerHTML}\n`
}
