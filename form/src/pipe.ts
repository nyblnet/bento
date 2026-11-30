// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Piping: `{{question-id}}` in a later question's words shows the answer given
// to that question. Pure: a document and answers in, text out.
//
// Rules this module holds:
//
//   1. TEXT IN, TEXT OUT. An answer is a stranger's words. The result is set
//      with textContent, never parsed, and an answer that itself holds
//      `{{…}}` is shown as typed: there is one pass, never a second.
//   2. ONLY AN EARLIER QUESTION THAT IS SHOWING. A hidden question's answer is
//      dropped from the response, so it must not be shown either; a later
//      one has no answer yet. Both read as GAP, as does no answer.
//   3. A TOKEN THAT NAMES NO QUESTION IS THE AUTHOR'S OWN TEXT, left as it is
//      (the builder warns about it).
//   4. BOUNDED. A long answer is cut to MAX_PIPED characters, on one line.
//   5. STORED WORDS NEVER CHANGE. The token is what the document and the
//      revision hold; only what a reader is shown differs.

import { allItems, isSafeId, type Answers, type FormDoc, type Item } from './model.ts'

/** What stands in for an answer there is none of. */
export const GAP = '…'
export const MAX_PIPED = 200

const TOKEN = /\{\{\s*([A-Za-z0-9_-]{1,64})\s*\}\}/g

/** The ids a text names, in order, each once. */
export function pipedIds(text: unknown): string[] {
  if (typeof text !== 'string') return []
  return [...new Set([...text.matchAll(TOKEN)].map((m) => m[1]).filter(isSafeId))]
}

/** The token that shows a question's answer. */
export const pipeToken = (id: string): string => `{{${id}}}`

const oneLine = (s: string): string => {
  const flat = [...s.replace(/\s+/g, ' ').trim()]
  return flat.length > MAX_PIPED ? flat.slice(0, MAX_PIPED - 1).join('') + '…' : flat.join('')
}

/** Replace each token through `word`; undefined leaves the token as it is.
 *  A function replacement, so `$&` in an answer is plain text (rule 1). */
const replace = (text: string, word: (id: string) => string | undefined): string =>
  text.replace(TOKEN, (whole, id: string) => word(id) ?? whole)

/**
 * `text` as the person answering sees it, where `at` is the id of the item or
 * page it belongs to. `say` turns one question's answer into words in the
 * reader's language; an empty string is no answer.
 */
export function pipe(
  text: string, at: string, doc: FormDoc, answers: Answers, visible: ReadonlySet<string>,
  say: (item: Item, answers: Answers) => string,
): string {
  if (!text.includes('{{')) return text
  const before = earlier(doc, at)
  const all = new Map(allItems(doc).filter((i) => i.type !== 'note').map((i) => [i.id, i]))
  return replace(text, (id) => {
    const item = all.get(id)
    if (!item) return undefined
    if (!before.has(id) || !visible.has(id)) return GAP
    return oneLine(say(item, answers)) || GAP
  })
}

/** `text` as the owner sees it in results and exports: each token as the
 *  label of the question it names. */
export function pipeLabels(text: string, doc: FormDoc): string {
  if (!text.includes('{{')) return text
  const all = new Map(allItems(doc).filter((i) => i.type !== 'note').map((i) => [i.id, i]))
  return replace(text, (id) => {
    const item = all.get(id)
    // the label's own tokens stay as they are: one pass here too
    return item ? `[${oneLine(String(item.label ?? '')) || id}]` : undefined
  })
}

/** The ids of every question before the item or page `at`. */
export function earlier(doc: FormDoc, at: string): Set<string> {
  const out = new Set<string>()
  for (const page of doc.pages) {
    if (page.id === at) return out
    for (const item of page.items) {
      if (item.id === at) return out
      if (item.type !== 'note') out.add(item.id)
    }
  }
  return out
}
