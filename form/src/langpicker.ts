// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The language choice in a form copy's header, for a form written in several
// languages (model.ts rule 8, lang.ts). The header's select then lists the
// FORM's languages, each named in itself, instead of the chrome's; choosing
// one changes the questions and, where bento/form has a catalog for it, the
// buttons and messages too.
//
// The first choice is the reader's: one they made before for this form (kept
// in this browser, never in the file), else the best match of the browser's
// languages, else the form's base language.

import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { t, locale, setLocale, localeChoices, applyDirection } from './i18n.ts'
import { baseLanguage, bestLanguage, chromeLocaleFor, contentLanguages, isMultilingual, isRtlLanguage, languageName, localize } from './lang.ts'
import type { FormDoc } from './model.ts'

export interface ContentPicker {
  /** the content language showing */
  current(): string
  /** the form as the reader of that language sees it */
  view(): FormDoc
  /** list the form's languages in the select */
  paint(select: HTMLSelectElement): void
  /** switch to `code`; returns false when it is already showing */
  choose(code: string): boolean
  /** back to the language it opened in, chrome included (a collector's next
   *  person); returns false when that is already showing */
  reset(): boolean
}

/** A picker for this form, or null when it is in one language. A collector
 *  passes `remember: false`: one device, many people, and one person's choice
 *  is nothing the next should inherit (fill.ts rule 6). */
export function contentPicker(doc: FormDoc, opts: { remember?: boolean } = {}): ContentPicker | null {
  if (!isMultilingual(doc)) return null
  const remember = opts.remember !== false
  const langs = contentLanguages(doc)
  const key = `bento-form-lang-${doc.docId}`
  const saved = remember ? lsGet(key) : null
  let current = saved && langs.includes(saved) ? saved : bestLanguage(langs, navigator.languages ?? [navigator.language])
  const first = current
  const firstChrome = locale()
  let shown: FormDoc | null = null
  return {
    current: () => current,
    view: () => (shown ??= localize(doc, current)),
    paint(select) {
      select.title = t('Language')
      select.setAttribute('aria-label', t('Language'))
      select.replaceChildren()
      for (const code of langs) {
        const o = document.createElement('option')
        o.textContent = languageName(code)
        o.value = code
        o.lang = code
        o.selected = code === current
        select.append(o)
      }
    },
    choose(code) {
      if (code === current || !langs.includes(code)) return false
      current = code
      shown = null
      if (remember) lsSet(key, code)
      const chrome = chromeLocaleFor(code, localeChoices().map((c) => c.code))
      if (chrome && chrome !== locale()) {
        setLocale(chrome)
        applyDirection()
      }
      return true
    },
    reset() {
      const chromeBack = locale() !== firstChrome
      if (current === first && !chromeBack) return false
      current = first
      shown = null
      if (chromeBack) {
        setLocale(firstChrome)
        applyDirection()
      }
      return true
    },
  }
}

/**
 * Say on `el` (the element the form is drawn in) which language its words
 * are in and which way they run: the content language showing, else the
 * base the author named. A screen reader then reads Arabic questions as
 * Arabic under English buttons, and an Arabic form lays out right to left
 * even where bento/form has no Arabic catalog. A form that names no language
 * is left exactly as before.
 */
export function markContent(el: HTMLElement, doc: FormDoc, content: ContentPicker | null): void {
  const code = content?.current() ?? baseLanguage(doc)
  if (!code) return
  el.lang = code
  el.dir = isRtlLanguage(code) ? 'rtl' : 'ltr'
}
