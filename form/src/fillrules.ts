// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What fill mode SAYS about validation rules and a closed form (rules.ts):
// the hint under a question, the message for each rule's problem code, and
// the screen a closed form shows instead of its questions.
//
// Everything the author wrote (the pattern hint, the closed message) reaches
// the page as textContent, never as markup (fill.ts rule 1).

import { locale, t } from './i18n.ts'
import type { FormDoc, Item } from './model.ts'
import { hasOther } from './logic.ts'
import { dateRange, minLengthOf, pickRange } from './rules.ts'
import type { ProblemCode } from './contract.ts'

/** A YYYY-MM-DD day in the reader's words, or as written when the language has no calendar. */
function day(s: string): string {
  const [y, m, d] = s.split('-').map(Number)
  try {
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale(), { timeZone: 'UTC', dateStyle: 'medium' })
  } catch { return s }
}

const offered = (item: Item): number =>
  (Array.isArray(item.options) ? item.options.length : 0) + (hasOther(item) ? 1 : 0)

/** How many boxes may be ticked, in words, or null with no limit. */
function picks(item: Item): string | null {
  const { min, max } = pickRange(item, offered(item))
  if (min !== null && max !== null) return min === max ? t('Choose exactly {n}.', { n: min }) : t('Choose between {min} and {max}.', { min, max })
  if (min !== null) return t('Choose at least {n}.', { n: min })
  if (max !== null) return t('Choose at most {n}.', { n: max })
  return null
}

/** The line under a question that says what its rules allow, or null. */
export function ruleHint(item: Item): string | null {
  switch (item.type) {
    case 'text':
    case 'paragraph': {
      const max = typeof item.maxLength === 'number' && item.maxLength > 0 ? item.maxLength : null
      const min = minLengthOf(item)
      if (min !== null && max !== null) return t('Between {min} and {max} characters.', { min, max })
      if (min !== null) return t('At least {n} characters.', { n: min })
      return max !== null ? t('Up to {n} characters.', { n: max }) : null
    }
    case 'multi':
      return picks(item)
    case 'number':
      return item.integer === true ? t('Whole numbers only.') : null
    case 'date': {
      const { min, max } = dateRange(item)
      if (min && max) return t('A date from {from} to {to}.', { from: day(min), to: day(max) })
      if (min) return t('A date on or after {date}.', { date: day(min) })
      return max ? t('A date on or before {date}.', { date: day(max) }) : null
    }
    default:
      return null
  }
}

/** The message for a rule's problem, or null for a code that is not a rule's. */
export function ruleMessage(code: ProblemCode, item: Item): string | null {
  switch (code) {
    case 'tooFew':
    case 'tooMany':
      return picks(item) ?? t('Choose a different number of options.')
    case 'tooShort': {
      const min = minLengthOf(item)
      return min !== null ? t('This answer is too short. Use at least {n} characters.', { n: min }) : t('This answer is too short.')
    }
    case 'noMatch':
      return typeof item.patternHint === 'string' && item.patternHint.trim()
        ? item.patternHint.trim()
        : t('This answer is not in the format this question asks for.')
    case 'notInteger': return t('Enter a whole number.')
    case 'tooEarly': {
      const { min } = dateRange(item)
      return min ? t('Enter {date} or later.', { date: day(min) }) : t('This date is too early.')
    }
    case 'tooLate': {
      const { max } = dateRange(item)
      return max ? t('Enter {date} or earlier.', { date: day(max) }) : t('This date is too late.')
    }
    default: return null
  }
}

/** What a closed form shows instead of its questions. */
export function closedScreen(doc: FormDoc): HTMLElement {
  const box = document.createElement('div')
  box.className = 'fm-fill-done fm-fill-closed'
  box.dataset.closed = ''
  const title = document.createElement('h1')
  title.className = 'fm-fill-title'
  title.dir = 'auto'
  title.textContent = doc.title.trim() || t('Untitled form')
  const said = document.createElement('p')
  said.className = 'fm-fill-closed-msg'
  said.dir = 'auto'
  const own = typeof doc.settings?.closedMessage === 'string' ? doc.settings.closedMessage.trim() : ''
  said.textContent = own || t('This form is no longer accepting responses.')
  box.append(title, said)
  return box
}

/** The owner's preview of a closed form: a notice, and the form below it. */
export function previewClosedNotice(): HTMLElement {
  const p = document.createElement('p')
  p.className = 'fm-fill-closed-note'
  p.setAttribute('role', 'note')
  p.textContent = t('This form is closed. People who open a copy see the closed message instead of the questions; here you can still try it.')
  return p
}
