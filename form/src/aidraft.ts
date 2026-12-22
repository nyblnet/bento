// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The "Draft with AI…" dialog of the owner file. The prompt and the reading of
// the reply are aiprompt.ts (pure); this is only the dialog around them.
//
// Nothing here talks to a network: the owner carries the prompt to whatever
// assistant they like and pastes the reply back. The reply is a stranger's
// author content: it is read with parseDoc, shown with textContent only, and
// can never set this file's identity, key or responses (readDraft drops them,
// store.replaceDoc keeps the live ones in any case).

import './aidraft.css'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import { allItems, type FormDoc, type Item } from './model.ts'
import { lint } from './logic.ts'
import type { Lint } from './contract.ts'
import type { Store } from './store.ts'
import { buildPrompt, carriesKey, readDraft, draftSummary, orphanedResponses, mergeDraft, dropsAttached, keepsAttached, type DraftMode } from './aiprompt.ts'

export interface AiDraftOpts {
  store: Store
  status: (text: string, ms?: number) => void
  /** Write `doc` as another owner file (Duplicate as new form's path). */
  saveAsNew: (doc: FormDoc) => Promise<void>
  /** Where focus lands when the dialog closes and what opened it (a menu
   *  item) is gone: a keyboard user is never dropped on the page body. */
  opener?: HTMLElement
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

/** A lint finding as a sentence, the builder's own wording. */
function lintSentence(doc: FormDoc, l: Lint): string {
  if (l.code === 'noQuestions') return t('This form has no questions yet')
  const items = allItems(doc)
  const item = l.item ? items.find((i) => i.id === l.item) : undefined
  const pageAt = l.item ? doc.pages.findIndex((p) => p.id === l.item) : -1
  const numberOf = (it: Item): number => items.filter((i) => i.type !== 'note').indexOf(it) + 1
  const label = item ? item.label.trim().replace(/\s+/g, ' ') : ''
  const name = label ? (label.length > 60 ? `${label.slice(0, 60)}…` : label)
    : item ? t('Question {n}', { n: numberOf(item) })
      : pageAt >= 0 ? t('Page {n}', { n: pageAt + 1 }) : t('A question')
  switch (l.code) {
    case 'noLabel': return t('{name} has no label', { name })
    case 'fewOptions': return item?.type === 'matrix' ? t('{name} needs at least two columns', { name }) : t('{name} needs at least two options', { name })
    case 'noRows': return t('{name} needs at least one row', { name })
    case 'condMissing': return t('{name} depends on a question that no longer exists', { name })
    case 'condLater': return t('{name} depends on a question that comes after it', { name })
    default: return t('{name} needs attention', { name })
  }
}

export function openAiDraft(o: AiDraftOpts): void {
  const { store } = o
  const body = el('div', 'fm-dialog fm-ai')
  body.dataset.aiDraft = ''
  body.append(el('p', '', t('Describe the form, copy the prompt into any chat assistant, then paste its answer here. This file sends nothing anywhere.')))

  // ── step 1: what to ask for
  const modes = el('fieldset', 'fm-ai-modes')
  modes.append(el('legend', 'fm-ai-sr', t('What to draft')))
  const radio = (value: DraftMode, text: string, checked: boolean): HTMLInputElement => {
    const lab = el('label', 'fm-ai-mode')
    const r = el('input')
    r.type = 'radio'
    r.name = 'fm-ai-mode'
    r.value = value
    r.checked = checked
    lab.append(r, el('span', '', text))
    modes.append(lab)
    return r
  }
  const hasQuestions = allItems(store.doc).length > 0
  radio('new', t('New form'), true)
  const improve = radio('improve', t('Improve this form'), false)
  improve.disabled = !hasQuestions
  const mode = (): DraftMode => (improve.checked ? 'improve' : 'new')

  const descLabel = el('label', 'fm-ai-field')
  const desc = el('textarea', 'fm-json fm-ai-desc')
  desc.rows = 3
  // the owner's own words, in whatever script they write
  desc.dir = 'auto'
  desc.placeholder = t('For example: a 5-question feedback form for a cooking class, with a 1-5 rating and one open question')
  descLabel.append(el('span', 'fm-ai-label', t('Describe the form you want')), desc)

  const copyRow = el('div', 'fm-ai-row')
  const copyBtn = el('button', 'fm-bar-btn fm-ai-copy', t('Copy prompt'))
  copyBtn.type = 'button'
  const copyNote = el('span', 'fm-ai-note')
  copyNote.setAttribute('role', 'status')
  copyRow.append(copyBtn, copyNote)
  // "this file sends nothing" is true and not the whole story: the prompt
  // holds the answer key, and the owner is about to paste it somewhere
  const keyNote = el('p', 'fm-ai-key', t('This prompt includes the correct answers. They go to whichever assistant you paste it into.'))
  keyNote.id = 'fm-ai-key'
  const paintKey = (): void => {
    keyNote.hidden = !(mode() === 'improve' && carriesKey(store.doc))
    if (keyNote.hidden) copyBtn.removeAttribute('aria-describedby')
    else copyBtn.setAttribute('aria-describedby', keyNote.id)
  }
  modes.addEventListener('change', paintKey)
  paintKey()
  // shown only when the browser refuses the clipboard: the prompt, to copy by hand
  const promptOut = el('textarea', 'fm-json fm-ai-prompt')
  promptOut.readOnly = true
  promptOut.rows = 5
  promptOut.hidden = true
  // the prompt and the reply are JSON and English instructions: left to right
  // under an RTL interface too, or their braces and quotes are mirrored
  promptOut.dir = 'ltr'
  promptOut.setAttribute('aria-label', t('The prompt'))

  copyBtn.onclick = () => {
    const prompt = buildPrompt(desc.value, mode(), mode() === 'improve' ? store.doc : undefined)
    promptOut.value = prompt
    const fallback = (): void => {
      promptOut.hidden = false
      promptOut.focus()
      promptOut.select()
      copyNote.textContent = t('The browser did not allow copying. Select the prompt below and copy it.')
    }
    if (!navigator.clipboard) { fallback(); return }
    navigator.clipboard.writeText(prompt).then(() => {
      promptOut.hidden = true
      copyNote.textContent = t('Prompt copied. Paste it into any chat assistant.')
    }, fallback)
  }

  // ── step 2: the answer
  const replyLabel = el('label', 'fm-ai-field')
  const reply = el('textarea', 'fm-json fm-ai-reply')
  reply.rows = 6
  reply.spellcheck = false
  reply.dir = 'ltr'
  reply.placeholder = '{ "format": "bento/form", … }'
  replyLabel.append(el('span', 'fm-ai-label', t('Paste the answer')), reply)

  const problem = el('p', 'fm-dialog-problem')
  problem.setAttribute('role', 'alert')
  const preview = el('div', 'fm-ai-preview')
  preview.setAttribute('aria-live', 'polite')
  preview.hidden = true
  const warn = el('p', 'fm-ai-warn')
  warn.setAttribute('role', 'alert')
  warn.hidden = true

  body.append(modes, descLabel, keyNote, copyRow, promptOut, replyLabel, problem, preview, warn)

  const cancel = el('button', 'fm-bar-btn', t('Cancel'))
  cancel.type = 'button'
  const asNew = el('button', 'fm-bar-btn fm-ai-asnew', t('Save as new form…'))
  asNew.type = 'button'
  const replace = el('button', 'fm-bar-btn fm-primary fm-ai-replace', t('Replace questions'))
  replace.type = 'button'
  const land = (): void => {
    const at = document.activeElement
    if ((!at || at === document.body || !at.isConnected) && o.opener?.isConnected) o.opener.focus()
  }
  const d = createDialog({ title: t('Draft with AI'), content: body, actions: [cancel, asNew, replace], dismissOnBackdrop: false, onClose: land })
  d.card.classList.add('fm-ai-card')

  let draft: FormDoc | null = null
  /** The orphan count the owner has been warned about for THIS draft. */
  let warned = -1

  const read = (): void => {
    draft = null
    warned = -1
    warn.hidden = true
    replace.textContent = t('Replace questions')
    preview.replaceChildren()
    preview.hidden = true
    problem.textContent = ''
    const res = readDraft(reply.value)
    if (!res.ok) {
      if (res.err === 'nojson') problem.textContent = t('No JSON object found in that answer.')
      else if (res.err !== 'empty') problem.textContent = t('That answer is not a form this file can use: {why}', { why: res.detail })
    } else {
      draft = res.doc
      const s = draftSummary(res.doc)
      const title = el('p', 'fm-ai-title', s.title.trim() || t('Untitled form'))
      title.dir = 'auto'
      const counts = el('p', 'fm-ai-counts', t('Pages: {pages} · Questions: {n}', { pages: s.pages, n: s.questions }))
      preview.append(title, counts)
      const notes: string[] = []
      if (s.unknown) notes.push(t('{n} items have a type this version does not know. They are kept and shown as text.', { n: s.unknown }))
      // what Replace would really put in: the draft with what hangs on the kept questions
      const improving = mode() === 'improve'
      const merged = mergeDraft(store.doc, res.doc, improving)
      if (dropsAttached(store.doc, improving)) notes.push(t('A new form drops this one\'s branching, endings, calculations, feedback and translations. To keep them, choose "Improve this form".'))
      if (improving && keepsAttached(store.doc, res.doc)) notes.push(t('Kept from this form because the answer left it out: branching, calculations, feedback or translations.'))
      for (const l of lint(merged)) notes.push(lintSentence(merged, l))
      if (res.repaired.length) notes.push(t('{n} details were repaired on reading.', { n: res.repaired.length }))
      if (res.stripped.length) notes.push(t('Ignored from the answer: {list}. This file keeps its own identity, key and responses.', { list: res.stripped.join(', ') }))
      if (notes.length) {
        const ul = el('ul', 'fm-ai-notes')
        for (const n of notes) ul.append(el('li', '', n))
        preview.append(ul)
      } else preview.append(el('p', 'fm-ai-fine', t('Nothing to fix.')))
      preview.hidden = false
    }
    replace.disabled = !draft || store.readOnly
    asNew.disabled = !draft
  }
  reply.addEventListener('input', read)
  modes.addEventListener('change', read)
  read()

  cancel.onclick = () => d.close()
  replace.onclick = () => {
    if (!draft || store.readOnly) return
    const lost = orphanedResponses(store.doc, draft)
    if (lost > 0 && warned !== lost) {
      warned = lost
      warn.textContent = t('{n} responses answered questions this draft drops. Their answers stay in the file, but no question shows them.', { n: lost })
      warn.hidden = false
      replace.textContent = t('Replace anyway')
      replace.focus()
      return
    }
    // the open file's identity, tags and fields the draft does not define;
    // replaceDoc keeps its key and responses in any case
    const next = mergeDraft(store.doc, draft, mode() === 'improve')
    d.close()
    store.replaceDoc(next)
    land()
    o.status(t('Questions replaced. Undo brings the old ones back.'), 9000)
  }
  asNew.onclick = () => {
    if (!draft) return
    const next = draft
    d.close()
    void o.saveAsNew(next)
  }

  d.open()
  desc.focus()
}
