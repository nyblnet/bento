// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// WORDS OF MINE IN A LINE SOMEBODY ELSE DELETED, WHO HAD NOT SEEN THEM.
//
// The deletion stands. With the caret still in that line, what was written
// there is kept as a line of its own (editor.ts lineGone). Without it the words
// were gone and nothing said so: two people, one of them offline, one writes in
// a line and goes on to the next, the other deletes the first or joins it to
// the line above.
//
// Which of my words the other had seen is not in what they send. So this errs
// on one side: words that MAY not have been seen are shown to the person who
// wrote them, who puts them back with one click or lets them go. Told once too
// often costs a glance.
//
// Which words those may be: kernel/src/unseen.ts.

import { wholeAt } from '../../kernel/src/wordsin.ts'
import { plain } from '../../kernel/src/unseen.ts'
export * from '../../kernel/src/unseen.ts'

/** A line of mine as it was just before a change arrived. */
export interface Mine {
  page: string
  pageTitle: string
  id: string
  json: string
  /** what I wrote in it, place by place, as inline html; null: the line goes as a whole (a new one, a table, a picture, code) */
  words: string[] | null
  /** the lines above it, nearest first */
  prev: string[]
  /** how often each of its words stood in the space before they went: as soon as all do again, there is nothing to offer */
  need?: number[]
}

/** All that a line says: its text or cells, a caption or a card's words, the remarks on it. */
export function sayOf(json: string): string {
  const b = JSON.parse(json) as Record<string, unknown>
  const own = Array.isArray(b.rows) ? b.rows.flat().map(String).join(' ') : String(b.html ?? '') || String(b.value ?? '')
  const more = ['title', 'desc', 'caption', 'alt', 'url'].map((k) => b[k]).filter((x): x is string => typeof x === 'string' && x !== own)
  const said = (Array.isArray(b.comments) ? b.comments : []).flatMap((c: { text?: unknown; replies?: Array<{ text?: unknown }> }) => [c?.text, ...(Array.isArray(c?.replies) ? c.replies.map((r) => r?.text) : [])]).filter((x): x is string => typeof x === 'string')
  // remarks are plain text: a < in one is no tag
  return [plain([own, ...more].join(' ')), ...said].join(' ').trim()
}
/** What of a line may be missing, place by place; none: it has no words. */
export const partsOf = (m: Mine): string[] => (m.words === null ? [sayOf(m.json)] : m.words.map(plain)).filter(Boolean)
export const saidIn = (m: Mine): string => partsOf(m).join(' … ')

/** How often `words` stands in these texts, as whole words: an "ok" is in no "book". */
export function times(words: string, texts: readonly string[]): number {
  let n = 0
  if (!words) return n
  for (const x of texts) for (let i = x.indexOf(words); i >= 0;) {
    const end = i + words.length, whole = wholeAt(words, x, i)
    if (whole) n++
    i = x.indexOf(words, whole ? end : i + 1)
  }
  return n
}
