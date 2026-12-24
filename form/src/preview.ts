// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The still that every save writes into the file, for readers that run no
// script: Finder and Files thumbnails, preview panes, the bento/home shelf.
// The kernel (save.ts registerPreview) owns where it goes, deletes it before a
// real reader's first paint, replaces the last one on every save, refuses any
// markup that could unbalance the file, and writes NONE into an encrypted
// file. This module only draws.
//
// WHAT IT SHOWS, by copy:
//
//   · a FORM COPY or a COLLECTOR: a card with the title, the description and
//     the first page's first few questions (labels; options as bullets). That
//     is what the person who receives the file is about to be asked, and all
//     of it is in the file in plain text already, for the same person.
//   · the OWNER FILE: the title and how many questions, and nothing else.
//     Never a response, an answer, the private key, a description or a
//     label: an owner file is the one copy that holds other people's answers,
//     and a thumbnail is shown by file managers to whoever looks at the
//     screen. Less is the right amount.
//   · a PASSWORD-PROTECTED owner file: nothing at all. The kernel's veto does
//     this; `isBodySealed()` is repeated here so that the rule is visible
//     where the drawing is, and holds even if the kernel's ever weakened.
//
// No runtime CSS exists for this audience (the stylesheet is compressed into
// the payload a thumbnailer never inflates), so every rule is inline, and no
// author text is ever written as markup: nodes are built and their text set.
// The colours are the suite's light palette, fixed: there is no reader here to
// hold a theme preference.

import { isBodySealed } from '../../kernel/src/save.ts'
import { t } from './i18n.ts'
import { ITEM_TYPES, HAS_OPTIONS, isOwnerFile, questions, type FormDoc, type Item } from './model.ts'
import { resolveRecall } from './recall.ts'

/** How much of the first page a thumbnail can usefully show. */
export const PREVIEW_QUESTIONS = 4
export const PREVIEW_OPTIONS = 4
const MAX_TITLE = 200
const MAX_DESC = 280
const MAX_LABEL = 160
const MAX_OPTION = 80

const cut = (s: unknown, n: number): string => {
  const str = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''
  return str.length > n ? `${str.slice(0, n - 1)}…` : str
}

export interface PreviewQuestion { label: string; required: boolean; options: string[]; more: number }
export type PreviewContent =
  | { kind: 'owner'; title: string; count: number }
  | { kind: 'copy'; title: string; description: string; questions: PreviewQuestion[]; more: number }

const known = (i: Item): boolean => (ITEM_TYPES as readonly string[]).includes(i.type) && i.type !== 'note'

/** What the still shows, with no DOM: the node rig reads this. */
export function previewContent(doc: FormDoc): PreviewContent {
  const title = cut(doc.title, MAX_TITLE)
  if (isOwnerFile(doc)) return { kind: 'owner', title, count: questions(doc).length }
  // a hidden field is never shown to a respondent, so never to a thumbnailer
  const first = (doc.pages[0]?.items ?? []).filter((i) => known(i) && i.type !== 'hidden')
  const qs = first.slice(0, PREVIEW_QUESTIONS).map((i): PreviewQuestion => {
    // a grid is answered row by row: its rows are what it asks about
    const list = i.type === 'matrix' ? i.rows : i.options
    const opts = HAS_OPTIONS.includes(i.type) && Array.isArray(list) ? list : []
    return {
      // a recalled answer is a blank on a still: nobody has answered yet
      label: cut(typeof i.label === 'string' ? resolveRecall(doc, i.label, {}, null) : i.label, MAX_LABEL),
      required: !!i.required,
      options: opts.slice(0, PREVIEW_OPTIONS).map((o) => cut(o?.label, MAX_OPTION)),
      more: Math.max(0, opts.length - PREVIEW_OPTIONS),
    }
  })
  return { kind: 'copy', title, description: cut(doc.description, MAX_DESC), questions: qs, more: Math.max(0, first.length - qs.length) }
}

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif`

function el(tag: string, css: string, text?: string): HTMLElement {
  const e = document.createElement(tag)
  e.style.cssText = css
  if (text !== undefined) {
    e.textContent = text
    // author text in any script: each line finds its own direction
    e.dir = 'auto'
  }
  return e
}

/** The element the kernel puts in the file, or null for none. */
export function buildFormPreview(doc: FormDoc): HTMLElement | null {
  // The OWNER file under a password gets none. A form copy or collector saved
  // from it is written plain (main.ts writeCopy) and holds nothing the password
  // guards, so this module does not veto it; today the kernel still does,
  // since its veto reads the window's password flag rather than the copy's.
  if (isBodySealed() && isOwnerFile(doc)) return null
  const c = previewContent(doc)
  const host = el('div', `position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483000;overflow:hidden;background:#f5f7fa;color:#1e2a3a;font-family:${FONT};display:flex;justify-content:center;align-items:flex-start;padding:6vh 5vw;box-sizing:border-box`)
  const card = el('div', 'width:100%;max-width:640px;background:#ffffff;border:1px solid #e3e8ef;border-top:8px solid #f7a600;border-radius:14px;padding:28px 32px;box-sizing:border-box;box-shadow:0 2px 10px rgba(30,42,58,0.06)')
  host.append(card)
  card.append(el('div', 'font-size:30px;line-height:1.2;font-weight:700;margin:0 0 8px;overflow-wrap:anywhere', c.title || t('Untitled form')))
  if (c.kind === 'owner') {
    card.append(el('div', 'font-size:18px;color:#5b6472', c.count === 1 ? t('1 question') : t('{n} questions', { n: c.count })))
  } else {
    if (c.description) card.append(el('div', 'font-size:16px;line-height:1.45;color:#31445c;margin:0 0 6px;overflow-wrap:anywhere', c.description))
    for (const q of c.questions) {
      const box = el('div', 'margin:18px 0 0;padding:14px 0 0;border-top:1px solid #e3e8ef')
      const label = el('div', 'font-size:17px;font-weight:600;line-height:1.35;overflow-wrap:anywhere', q.label || t('Untitled question'))
      if (q.required) label.append(el('span', 'color:#c0392b', ' *'))
      box.append(label)
      if (q.options.length) {
        const ul = el('ul', 'margin:8px 0 0;padding-inline-start:22px;font-size:15px;color:#31445c;line-height:1.5')
        for (const o of q.options) ul.append(el('li', 'margin:2px 0;overflow-wrap:anywhere', o))
        if (q.more) ul.append(el('li', 'margin:2px 0;color:#5b6472;list-style:none', `+${q.more}`))
        box.append(ul)
      } else {
        box.append(el('div', 'margin:10px 0 0;height:22px;border-bottom:1px solid #c7ced8;max-width:70%'))
      }
      card.append(box)
    }
    if (c.more) card.append(el('div', 'margin:16px 0 0;color:#5b6472;font-size:14px', `+${c.more}`))
  }
  card.append(el('div', 'margin:22px 0 0;font-size:12px;color:#8b95a4;letter-spacing:0.02em', 'bento/form'))
  return host
}
