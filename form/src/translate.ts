// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Translate…": the owner's view for a form in several languages (model.ts
// rule 8, lang.ts). A dialog laid out as a side-by-side grid, base text on
// the start side and the translation beside it, for every string the form
// shows: its title and description, page titles, questions, help, options,
// matrix rows, scale end words and the confirmation.
//
// Every keystroke is a store commit, as in the builder, so ⌘Z takes it back
// and the file is marked unsaved. NOTHING HERE IS PARSED AS MARKUP: the
// author's words and a pasted translation reach the page as textContent and
// input values only.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t, locale } from './i18n.ts'
import {
  COMMON_LANGUAGES, addLanguage, applyTranslationJSON, baseLanguage, contentLanguages, entries,
  isRtlLanguage, keepsTokens, languageName, progress, removeLanguage, setEntry, translationJSON, type Entry, type PasteResult,
} from './lang.ts'
import { isLangCode, type FormDoc } from './model.ts'
import type { Store } from './store.ts'
import './translate.css'

export interface TranslateHost {
  store: Store
  /** a line on the bar's status */
  status(text: string, ms?: number): void
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const button = (text: string, cls = 'fm-bar-btn'): HTMLButtonElement => {
  const b = h('button', cls, text)
  b.type = 'button'
  return b
}

/** The author's own language, as a content language code. */
const authorLanguage = (): string => {
  const l = locale()
  return isLangCode(l) ? l : 'en'
}

/** A language, named for the author and, when that differs, in itself. */
const nameFor = (code: string): string => {
  const mine = languageName(code, authorLanguage())
  const its = languageName(code)
  return mine === its ? mine : `${mine} · ${its}`
}

/** Where a string sits and what it is, in the author's language. */
function where(e: Entry, num: Map<string, number>): string {
  const item = e.item
  const of = item ? (item.type === 'note' ? t('Text block') : t('Question {n}', { n: num.get(item.id) ?? 0 })) : ''
  switch (e.kind) {
    case 'title': return t('Form title')
    case 'description': return t('Form description')
    case 'confirm': return t('Confirmation message')
    case 'closed': return t('Message when closed')
    case 'patternHint': return `${of} · ${t('Message when the answer does not match')}`
    case 'feedbackRight': return `${of} · ${t('Feedback when right')}`
    case 'feedbackWrong': return `${of} · ${t('Feedback when wrong')}`
    case 'endingTitle': return `${t('Ending {n}', { n: e.page })} · ${t('Ending title')}`
    case 'endingText': return `${t('Ending {n}', { n: e.page })} · ${t('Ending text')}`
    case 'page': return t('Page {n} title', { n: e.page })
    case 'label': return of
    case 'help': return `${of} · ${t('Help')}`
    case 'option': return `${of} · ${item?.type === 'matrix' ? t('Column') : t('Choice')}`
    case 'row': return `${of} · ${t('Matrix row')}`
    case 'minLabel': return `${of} · ${t('Low end')}`
    case 'maxLabel': return `${of} · ${t('High end')}`
  }
}

/** Open the Translate view over the owner file in `host.store`. */
export function openTranslate(host: TranslateHost): void {
  const { store } = host
  const doc = (): FormDoc => store.doc
  /** the language being translated into; '' while there is none */
  let target = contentLanguages(doc())[1] ?? ''
  /** the base, chosen here until the first language is added */
  let pendingBase = authorLanguage()
  let own = false

  const body = h('div', 'fm-tr')
  const head = h('div', 'fm-tr-head')
  const grid = h('div', 'fm-tr-grid')
  grid.setAttribute('role', 'list')
  const live = h('p', 'fm-tr-live')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  const paste = h('div', 'fm-tr-paste')
  paste.hidden = true
  body.append(head, live, paste, grid)

  const close = button(t('Done'), 'fm-bar-btn fm-primary')
  const d = createDialog({ title: t('Translate'), content: body, actions: [close], onClose: () => off() })
  d.card.classList.add('fm-tr-card')
  close.onclick = () => d.close()

  const commit = (fn: () => void): void => {
    own = true
    try { store.commit(fn) } finally { own = false }
  }
  const say = (text: string): void => { live.textContent = text }

  // ─────────────────────────────────────────────────────────── the head

  const progressEl = h('span', 'fm-tr-progress')
  const paintProgress = (): void => {
    if (!target) { progressEl.textContent = ''; return }
    const p = progress(doc(), target)
    progressEl.textContent = t('{done} of {total} translated', { done: p.done, total: p.total })
  }

  function paintHead(): void {
    const langs = contentLanguages(doc())
    const base = baseLanguage(doc()) ?? pendingBase
    const locked = store.readOnly
    head.replaceChildren()

    // written in
    const baseRow = h('label', 'fm-tr-field')
    baseRow.append(h('span', 'fm-tr-cap', t('Written in')))
    const baseSel = h('select', 'fm-input fm-tr-select')
    const codes = [...new Set([base, ...COMMON_LANGUAGES])]
    for (const c of codes.sort((a, b) => nameFor(a).localeCompare(nameFor(b)))) {
      if (langs.slice(1).includes(c)) continue
      const o = h('option', '', nameFor(c))
      o.value = c
      o.selected = c === base
      baseSel.append(o)
    }
    baseSel.disabled = locked
    baseSel.onchange = () => {
      const code = baseSel.value
      if (!langs.length) { pendingBase = code; paintAll(); return }
      commit(() => { if (doc().languages) doc().languages![0] = code })
      paintAll()
      baseSel.focus()
    }
    baseRow.append(baseSel)

    // into
    const intoRow = h('label', 'fm-tr-field')
    intoRow.append(h('span', 'fm-tr-cap', t('Translate into')))
    const intoSel = h('select', 'fm-input fm-tr-select')
    intoSel.dataset.k = 'into'
    for (const c of langs.slice(1)) {
      const o = h('option', '', nameFor(c))
      o.value = c
      o.selected = c === target
      intoSel.append(o)
    }
    intoSel.disabled = langs.length < 2
    intoSel.onchange = () => { target = intoSel.value; paintAll(); intoSel.focus() }
    intoRow.append(intoSel)

    // add a language
    const addRow = h('label', 'fm-tr-field')
    addRow.append(h('span', 'fm-tr-cap', t('Add a language')))
    const addSel = h('select', 'fm-input fm-tr-select')
    addSel.dataset.k = 'add'
    const none = h('option', '', t('Choose…'))
    none.value = ''
    addSel.append(none)
    const taken = new Set([base, ...langs].map((c) => c.toLowerCase()))
    for (const c of [...COMMON_LANGUAGES].filter((c) => !taken.has(c.toLowerCase())).sort((a, b) => nameFor(a).localeCompare(nameFor(b)))) {
      const o = h('option', '', nameFor(c))
      o.value = c
      addSel.append(o)
    }
    addSel.disabled = locked
    addSel.onchange = () => {
      const code = addSel.value
      if (!code) return
      let added = false
      commit(() => { added = addLanguage(doc(), code, base) })
      if (!added) { say(t('That language could not be added.')); return }
      target = code
      paintAll()
      say(t('{lang} added. Type each translation beside its original.', { lang: nameFor(code) }))
      ;(grid.querySelector('textarea, input') as HTMLElement | null)?.focus()
    }
    addRow.append(addSel)

    const tools = h('div', 'fm-tr-tools')
    if (target) {
      const remove = button(t('Remove {lang}', { lang: languageName(target, authorLanguage()) }), 'fm-bar-btn fm-tr-remove')
      remove.disabled = locked
      remove.onclick = () => {
        const gone = target
        commit(() => removeLanguage(doc(), gone))
        target = contentLanguages(doc())[1] ?? ''
        paintAll()
        say(t('{lang} removed, with its translations. Undo brings it back.', { lang: nameFor(gone) }))
        ;(head.querySelector('[data-k="add"]') as HTMLElement | null)?.focus()
      }
      const copy = button(t('Copy for translation'))
      copy.onclick = () => {
        const json = translationJSON(doc(), target)
        if (!navigator.clipboard) { say(t('The browser did not allow copying.')); return }
        navigator.clipboard.writeText(json).then(
          () => say(t('Copied. Paste it to a translator, then paste the reply back here.')),
          () => say(t('The browser did not allow copying.')),
        )
      }
      const pasteBtn = button(t('Paste translation…'))
      pasteBtn.disabled = locked
      pasteBtn.setAttribute('aria-expanded', String(!paste.hidden))
      pasteBtn.onclick = () => {
        paste.hidden = !paste.hidden
        pasteBtn.setAttribute('aria-expanded', String(!paste.hidden))
        if (!paste.hidden) (paste.querySelector('textarea') as HTMLTextAreaElement | null)?.focus()
      }
      tools.append(progressEl, copy, pasteBtn, remove)
    }
    head.append(baseRow, intoRow, addRow, tools)
    paintProgress()
  }

  // ─────────────────────────────────────────────────────────── paste

  function paintPaste(): void {
    paste.replaceChildren()
    const ta = h('textarea', 'fm-json')
    ta.rows = 6
    ta.spellcheck = false
    ta.placeholder = '{ "format": "bento/form-translation", … }'
    ta.setAttribute('aria-label', t('Translation JSON'))
    const apply = button(t('Apply translation'), 'fm-bar-btn fm-primary')
    apply.onclick = () => {
      let res = { ok: false } as PasteResult
      const want = target
      // tried on a copy first: a paste that does not read changes nothing
      const trial = JSON.parse(JSON.stringify(doc())) as FormDoc
      if (!applyTranslationJSON(trial, ta.value, want).ok) {
        say(t('That is not a translation of this form.'))
        return
      }
      commit(() => { res = applyTranslationJSON(doc(), ta.value, want) })
      if (!res.ok) return
      target = res.lang
      ta.value = ''
      paste.hidden = true
      paintAll()
      say(t('{n} translations applied.', { n: res.applied }))
    }
    paste.append(h('p', 'fm-tr-hint', t('Paste the JSON a translator sent back. Strings it does not name stay as they are.')), ta, apply)
  }

  // ─────────────────────────────────────────────────────────── the grid

  function paintGrid(): void {
    grid.replaceChildren()
    const base = baseLanguage(doc()) ?? pendingBase
    if (!target) {
      grid.append(h('p', 'fm-tr-empty', t('This form is in one language. Add a language to translate it: people answering then choose their language at the top of the form, and every answer counts together.')))
      return
    }
    const num = new Map<string, number>()
    let n = 0
    for (const p of doc().pages) for (const i of p.items) if (i.type !== 'note') num.set(i.id, ++n)
    const rtl = isRtlLanguage(target)
    const targetName = languageName(target, authorLanguage())
    const cols = h('div', 'fm-tr-row fm-tr-cols')
    cols.setAttribute('aria-hidden', 'true')
    cols.append(h('span', 'fm-tr-colhead', nameFor(base)), h('span', 'fm-tr-colhead', nameFor(target)))
    grid.append(cols)
    const list = entries(doc(), target)
    list.forEach((e, idx) => {
      const row = h('div', 'fm-tr-row')
      row.setAttribute('role', 'listitem')
      if (!e.text.trim()) row.classList.add('fm-tr-todo')
      const context = h('span', 'fm-tr-where', where(e, num))
      const src = h('div', 'fm-tr-src', e.base)
      src.id = `fm-tr-src-${idx}`
      src.lang = base
      src.dir = 'auto'
      const left = h('div', 'fm-tr-left')
      left.append(context, src)
      const field: HTMLInputElement | HTMLTextAreaElement = e.long ? h('textarea', 'fm-input fm-tr-input') : h('input', 'fm-input fm-tr-input')
      if (field instanceof HTMLTextAreaElement) field.rows = Math.min(4, Math.max(1, e.base.split('\n').length))
      field.value = e.text
      field.lang = target
      // the translation runs the way its language does; dir=auto would follow
      // the first strong letter, which an empty field has none of
      field.dir = rtl ? 'rtl' : 'auto'
      field.placeholder = e.base.split('\n')[0].slice(0, 80)
      field.dataset.k = e.key
      field.setAttribute('aria-label', `${where(e, num)}, ${targetName}`)
      field.setAttribute('aria-describedby', src.id)
      field.disabled = store.readOnly
      field.addEventListener('input', () => {
        commit(() => { setEntry(doc(), target, e.key, field.value) })
        row.classList.toggle('fm-tr-todo', !field.value.trim())
        paintProgress()
      })
      // Enter in a one-line field moves on, the way a translation tool does
      if (field instanceof HTMLInputElement) {
        field.addEventListener('keydown', (ev) => {
          if (ev.key !== 'Enter' || ev.isComposing) return
          ev.preventDefault()
          const all = [...grid.querySelectorAll<HTMLElement>('.fm-tr-input')]
          all[all.indexOf(field) + (ev.shiftKey ? -1 : 1)]?.focus()
        })
      }
      // a token the translation dropped: the base text shows instead (lang.ts pick)
      const lost = h('p', 'fm-tr-lost', t('Keep every {{…}} as it is: it is filled in with an answer or a number. Until then the base text shows.'))
      lost.id = `fm-tr-lost-${idx}`
      const check = (): void => {
        const bad = field.value.trim() !== '' && !keepsTokens(e.base, field.value)
        lost.hidden = !bad
        if (bad) field.setAttribute('aria-invalid', 'true')
        else field.removeAttribute('aria-invalid')
        field.setAttribute('aria-describedby', bad ? `${src.id} ${lost.id}` : src.id)
      }
      check()
      field.addEventListener('input', check)
      left.append(lost)
      row.append(left, field)
      grid.append(row)
    })
  }

  function paintAll(): void {
    const focused = document.activeElement as HTMLElement | null
    const key = focused && d.card.contains(focused) ? focused.dataset.k : undefined
    paintHead()
    paintGrid()
    if (key) (d.card.querySelector(`[data-k="${CSS.escape(key)}"]`) as HTMLElement | null)?.focus()
  }

  // an undo, or any change from outside this view, is drawn again
  const off = store.on('doc', () => {
    if (own) return
    const langs = contentLanguages(doc())
    if (!langs.slice(1).includes(target)) target = langs[1] ?? ''
    paintAll()
  })

  paintPaste()
  paintAll()
  d.open()
  // straight to the work: the first string still to translate, else the first
  const first = grid.querySelector<HTMLElement>('.fm-tr-todo .fm-tr-input') ?? grid.querySelector<HTMLElement>('.fm-tr-input')
  if (first && !store.readOnly) first.focus()
  host.status('')
}
