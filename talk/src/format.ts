// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The composer's formatting commands, as text in → text out.
//
// Every command writes talk's OWN markdown subset (md.ts), and only what md.ts
// draws: **bold**, *italic*, ~~strike~~, `code`, a fenced block, "> " quotes
// and "- " lists. There is no link command: md.ts draws a bare http(s) or
// mailto address as a link and has no `[text](url)` form, so there is nothing
// to write around a selection.
//
// Pure and DOM-free: `applyFormat` takes the composer's text and selection and
// says what to replace and what to select after. composer.ts applies it to a
// textarea; scripts/test-talk-composer.ts drives it directly and parses each
// result back through md.ts. A command applied twice gives back the text it
// started from (a toggle), and nothing here ever reads the text as markup.

export type FormatId = 'bold' | 'italic' | 'strike' | 'code' | 'codeblock' | 'quote' | 'list'

/** One command: what it is, and the key that runs it with the platform's
 *  modifier (⌘ on a Mac, Ctrl elsewhere): `key` as the help card writes it,
 *  `code` the KeyboardEvent.code of that key on a US layout (formatForKey). */
export interface FormatCommand { id: FormatId; code: string; shift: boolean; key: string }

/**
 * The commands, in toolbar order. The keys follow Slack where the browser
 * lets a page have them (⌘B, ⌘I, ⌘⇧X, ⌘⇧9, ⌘⇧8). Code is ⌘E as in GitHub and
 * Google Docs, and a code block ⌘⇧E: Slack's ⌘⇧C opens the inspector in
 * Chrome, and its ⌘⌥⇧C is AltGr+Shift+C — a letter — on many keyboards.
 * Not used, because the talk already answers to them: ⌘S save, ⌘K search.
 */
export const FORMATS: readonly FormatCommand[] = [
  { id: 'bold', code: 'KeyB', shift: false, key: 'B' },
  { id: 'italic', code: 'KeyI', shift: false, key: 'I' },
  { id: 'strike', code: 'KeyX', shift: true, key: 'X' },
  { id: 'code', code: 'KeyE', shift: false, key: 'E' },
  { id: 'codeblock', code: 'KeyE', shift: true, key: 'E' },
  { id: 'quote', code: 'Digit9', shift: true, key: '9' },
  { id: 'list', code: 'Digit8', shift: true, key: '8' },
]

/** The command a key press asks for, or undefined. `mod` is whether the
 *  platform's modifier is held; Alt never is (AltGr types letters). A letter
 *  is the letter the layout types (⌘B on Dvorak is the key marked B); where
 *  the key types no Latin letter (Cyrillic, Greek…), and for the digits, whose
 *  character Shift changes, it is the key's place. */
export function formatForKey(e: { key: string; code: string; shiftKey: boolean; altKey: boolean }, mod: boolean): FormatId | undefined {
  if (!mod || e.altKey) return undefined
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : ''
  // a letter of another script: the key's place stands in for its letter. A
  // key that types punctuation does not (Dvorak types `.` on the US E key,
  // and ⌘. is not ⌘E)
  const script = !letter && /^\p{L}$/u.test(e.key)
  return FORMATS.find((f) => f.shift === e.shiftKey
    && (/^Key/.test(f.code) ? (letter ? f.key === letter : script && f.code === e.code) : f.code === e.code))?.id
}

/** Replace [from, to) with `text`, then select [selStart, selEnd). */
export interface FormatEdit { from: number; to: number; text: string; selStart: number; selEnd: number }

const MARK: Record<'bold' | 'italic' | 'strike' | 'code', string> = { bold: '**', italic: '*', strike: '~~', code: '`' }

/** Length of the run of `ch` ending at `end` (exclusive) / starting at `at`. */
const runBefore = (s: string, end: number, ch: string): number => { let n = 0; while (end - n - 1 >= 0 && s[end - n - 1] === ch) n++; return n }
const runAfter = (s: string, at: number, ch: string): number => { let n = 0; while (s[at + n] === ch) n++; return n }

/**
 * Is the stretch [a, b) of `s` closed by `m` on both sides, as md.ts reads it?
 * A single `*` is italic only where its run of stars is odd: `**x**` is bold,
 * not italic, and `***x***` is both.
 */
function around(s: string, a: number, b: number, m: string): boolean {
  if (a < m.length || s.slice(a - m.length, a) !== m || s.slice(b, b + m.length) !== m) return false
  if (m === '*') return runBefore(s, a, '*') % 2 === 1 && runAfter(s, b, '*') % 2 === 1
  return true
}

/** Does `s` itself start and end with `m` around something? For `*`, its
 *  whole run of stars at each end is what counts, as in around(). */
const wrapped = (s: string, m: string): boolean => s.length > 2 * m.length && around(s, m.length, s.length - m.length, m)
  && (m !== '*' || (runAfter(s, 0, '*') % 2 === 1 && runBefore(s, s.length, '*') % 2 === 1))

function inline(value: string, start: number, end: number, m: string, id: FormatId): FormatEdit {
  const sel = value.slice(start, end)
  // off: the marks sit just outside the selection (also an empty one: `**|**`)
  if (around(value, start, end, m)) {
    return { from: start - m.length, to: end + m.length, text: sel, selStart: start - m.length, selEnd: end - m.length }
  }
  // off: the selection is the marked text, marks included
  if (wrapped(sel, m)) {
    const inner = sel.slice(m.length, sel.length - m.length)
    return { from: start, to: end, text: inner, selStart: start, selEnd: start + inner.length }
  }
  // inline code cannot hold a backtick: that is a block's work
  if (id === 'code' && sel.includes('`')) return block(value, start, end)
  if (!sel.trim()) {
    // nothing selected: the marks, with the caret between them
    return { from: start, to: end, text: sel + m + m, selStart: end + m.length, selEnd: end + m.length }
  }
  const lines = sel.split('\n')
  if (lines.length > 1) {
    // a mark does not cross a list item or a quote: each line gets its own
    // a line's block marker ("> ", "- ") stays in front of the mark
    const split = (l: string): [string, string, string, string] => {
      const lead = l.match(/^\s*/)![0]
      const trail = l.slice(lead.length).match(/\s*$/)![0]
      const core = l.slice(lead.length, l.length - trail.length)
      const pre = core.match(/^(?:>\s?|[-*]\s+(?=\S))/)?.[0] ?? ''
      return [lead, pre, core.slice(pre.length), trail]
    }
    const bodies = lines.map((l) => split(l)[2]).filter((b) => b)
    const off = bodies.length > 0 && bodies.every((b) => wrapped(b, m))
    const text = lines.map((l) => {
      const [lead, pre, body, trail] = split(l)
      if (!body) return l
      return lead + pre + (off ? body.slice(m.length, body.length - m.length) : m + body + m) + trail
    }).join('\n')
    return { from: start, to: end, text, selStart: start, selEnd: start + text.length }
  }
  // an opener must touch its word (md.ts), so the spaces stay outside
  const lead = sel.match(/^\s*/)![0]
  const trail = sel.match(/\s*$/)![0]
  const core = sel.slice(lead.length, sel.length - trail.length)
  const text = lead + m + core + m + trail
  const at = start + lead.length + m.length
  return { from: start, to: end, text, selStart: at, selEnd: at + core.length }
}

/** A fenced block around the selection, or an empty one at the caret. Fences
 *  go on lines of their own, as md.ts needs them. */
function block(value: string, start: number, end: number): FormatEdit {
  let sel = value.slice(start, end)
  // off: the selection is a whole fenced block
  const fenced = /^```[^\n]*\n([\s\S]*)\n```\s*$/.exec(sel)
  if (fenced) return { from: start, to: end, text: fenced[1], selStart: start, selEnd: start + fenced[1].length }
  // off: the selection is what a block holds, its fences on the lines around
  // it (what this command leaves selected, so pressed again it takes it back)
  if (start > 0 && value[start - 1] === '\n' && value.slice(end, end + 4) === '\n```') {
    const open = value.lastIndexOf('\n', start - 2) + 1
    const close = value.indexOf('\n', end + 1)
    const shut = close < 0 ? value.length : close
    if (/^```[^\n]*$/.test(value.slice(open, start - 1)) && /^```\s*$/.test(value.slice(end + 1, shut))
      && !sel.split('\n').some((l) => /^```\s*$/.test(l))) {
      return { from: open, to: shut, text: sel, selStart: open, selEnd: open + sel.length }
    }
  }
  let to = end
  if (sel.endsWith('\n')) { sel = sel.slice(0, -1); to-- }
  const before = start > 0 && value[start - 1] !== '\n' ? '\n' : ''
  const after = to < value.length && value[to] !== '\n' ? '\n' : ''
  const text = before + '```\n' + sel + '\n```' + after
  const at = start + before.length + 4
  return { from: start, to, text, selStart: at, selEnd: at + sel.length }
}

const PREFIX: Record<'quote' | 'list', { add: string; has: RegExp }> = {
  quote: { add: '> ', has: /^>\s?/ },
  list: { add: '- ', has: /^[-*]\s+/ },
}

/** Quote or list every line the selection touches; off again when every
 *  written line already is one. */
function lines(value: string, start: number, end: number, id: 'quote' | 'list'): FormatEdit {
  const { add, has } = PREFIX[id]
  const from = value.lastIndexOf('\n', start - 1) + 1
  // a selection that ends at the start of a line does not take that line
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end
  const nl = value.indexOf('\n', last)
  const to = nl < 0 ? value.length : nl
  const rows = value.slice(from, to).split('\n')
  const filled = rows.filter((l) => l.trim())
  const off = filled.length > 0 && filled.every((l) => has.test(l))
  const out = rows.map((l, i) => {
    if (off) return l.replace(has, '')
    if (has.test(l)) return l
    // a blank line is left alone, unless it is the only line (a new item)
    return l.trim() || (rows.length === 1 && i === 0) ? add + l : l
  })
  const text = out.join('\n')
  if (start === end) {
    // the caret keeps its place in its line's words
    const shift = out[0].length - rows[0].length
    const at = Math.max(from, start + shift)
    return { from, to, text, selStart: at, selEnd: at }
  }
  return { from, to, text, selStart: from, selEnd: from + text.length }
}

/** What a command does to `value` with [start, end) selected. */
export function applyFormat(value: string, start: number, end: number, id: FormatId): FormatEdit {
  const a = Math.max(0, Math.min(start, end, value.length))
  const b = Math.min(value.length, Math.max(start, end))
  switch (id) {
    case 'codeblock': return block(value, a, b)
    case 'quote': case 'list': return lines(value, a, b, id)
    default: return inline(value, a, b, MARK[id], id)
  }
}

/** The text after an edit, for the rig and for a textarea that cannot take
 *  the edit through the browser's own undo stack. */
export const editedText = (value: string, e: FormatEdit): string => value.slice(0, e.from) + e.text + value.slice(e.to)
