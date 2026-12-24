// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Finding an emoji, with no DOM: the index over emoji-data.ts, the search the
// picker and the :shortcode: list share, what a composer's text asks for, and
// the "who reacted" sentence. emoji.ts draws these; scripts/test-talk-model.ts
// checks them.

import { EMOJI_TABLE } from './emoji-data.ts'

export interface EmojiEntry {
  emoji: string
  /** GitHub/Slack-style shortcodes, without colons; the first is its name */
  codes: string[]
  /** search words that are not a shortcode */
  words: string[]
  /** index into EmojiIndex.cats */
  cat: number
}

export interface EmojiIndex {
  list: EmojiEntry[]
  cats: Array<{ name: string; items: EmojiEntry[] }>
  /** shortcode → emoji */
  byCode: Map<string, string>
  /** emoji → its first shortcode */
  codeOf: Map<string, string>
}

let INDEX: EmojiIndex | null = null

/** Parsed the first time anything asks, never at boot. */
export function emojiIndex(): EmojiIndex {
  if (INDEX) return INDEX
  const list: EmojiEntry[] = []
  const cats: EmojiIndex['cats'] = []
  const byCode = new Map<string, string>()
  const codeOf = new Map<string, string>()
  EMOJI_TABLE.forEach(([name, lines], cat) => {
    const items: EmojiEntry[] = []
    for (const line of lines.split('\n')) {
      const [emoji, codes, ...words] = line.split(' ')
      if (!emoji || !codes) continue
      const e: EmojiEntry = { emoji, codes: codes.split(','), words, cat }
      for (const c of e.codes) if (!byCode.has(c)) byCode.set(c, emoji)
      if (!codeOf.has(emoji)) codeOf.set(emoji, e.codes[0])
      items.push(e)
      list.push(e)
    }
    cats.push({ name, items })
  })
  INDEX = { list, cats, byCode, codeOf }
  return INDEX
}

/** The emoji whose shortcodes or words match `query`, best first: an exact
 *  shortcode, then a shortcode that starts with it, then one with a part that
 *  does, then a word that does, then a shortcode holding it. Table order breaks
 *  ties. */
export function findEmoji(query: string, limit = Infinity): EmojiEntry[] {
  const q = query.trim().toLowerCase().replace(/^:|:$/g, '').replace(/\s+/g, '_')
  if (!q) return []
  const scored: Array<[number, number, EmojiEntry]> = []
  emojiIndex().list.forEach((e, i) => {
    let best = 9
    for (const c of e.codes) {
      if (c === q) best = Math.min(best, 0)
      else if (c.startsWith(q)) best = Math.min(best, 1)
      else if (c.split(/[_-]/).some((p) => p.startsWith(q))) best = Math.min(best, 2)
      else if (c.includes(q)) best = Math.min(best, 4)
    }
    if (best > 3 && e.words.some((w) => w.startsWith(q))) best = 3
    if (best < 9) scored.push([best, i, e])
  })
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  return scored.slice(0, limit).map((s) => s[2])
}

/** What the text before a composer's caret asks the :shortcode: list for: the
 *  characters after a colon that starts a word, at least two of them. A clock
 *  time (12:30), a URL (http://) and a word with a colon in it (a:bc) do not
 *  ask. */
export function shortcodeQuery(before: string): string | null {
  const m = /(?:^|[\s([{"'“‘]):([a-z0-9_+-]{2,40})$/iu.exec(before)
  if (!m) return null
  return m[1].toLowerCase()
}

/** A whole `:code:` just typed before the caret, if it names an emoji. */
export function typedShortcode(before: string): { code: string; emoji: string } | null {
  const m = /(?:^|[\s([{"'“‘]):([a-z0-9_+-]{1,40}):$/i.exec(before)
  if (!m) return null
  const emoji = emojiIndex().byCode.get(m[1].toLowerCase())
  return emoji ? { code: m[1], emoji } : null
}

/** How `:code:` or the emoji itself is said in a sentence. */
export function emojiLabel(emoji: string): string {
  const c = emojiIndex().codeOf.get(emoji)
  return c ? `:${c}:` : emoji
}

export interface WhoWords {
  one(a: string, emoji: string): string
  two(a: string, b: string, emoji: string): string
  /** two names and `n` (≥ 1) more */
  many(a: string, b: string, n: number, emoji: string): string
  you: string
  someone: string
}

/** "Ana, Ben and 3 others reacted with :tada:". The reader is "You" and comes
 *  first; an author id whose name nobody here knows is "Someone". The names
 *  are other people's text: the caller puts the result in a textContent. */
export function whoReacted(by: string[], emoji: string, nameOf: (id: string) => string, self: string, words: WhoWords): string {
  const ids = [...by.filter((b) => b === self), ...by.filter((b) => b !== self)]
  const names = ids.map((id) => (id === self ? words.you : nameOf(id).trim() || words.someone))
  const e = emojiLabel(emoji)
  if (names.length <= 1) return words.one(names[0] ?? words.someone, e)
  if (names.length === 2) return words.two(names[0], names[1], e)
  return words.many(names[0], names[1], names.length - 2, e)
}
