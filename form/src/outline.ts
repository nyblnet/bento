// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Text pasted into the builder, read as questions or as options.
//
// Pure: no DOM, no ids, no document. The builder turns what this returns into
// items (ops.ts), so the parser can be held to its rules in node.
//
//   parseList(text)     one option per non-empty line, list markers stripped
//                       ("- ", "* ", "• ", "1. ", "a) ", "[ ] ", "( ) ")
//   parseOutline(text)  questions: a numbered or plain line is a question, the
//                       bulleted lines under it are its options; "[ ]" bullets
//                       make checkboxes; a trailing "*" makes it required; a
//                       Markdown heading is a text block
//
// Everything is capped: the text read, the lines, a label's length, the
// options of one question and the questions made. Nothing here is markup:
// the labels it returns are plain strings, set with textContent and value.

import { MAX_ITEMS, MAX_LABEL, MAX_OPTIONS } from './model.ts'

/** The most text either parser reads; the rest of a paste is ignored. */
export const MAX_PASTE = 200_000
/** The most lines either parser reads. */
export const MAX_LINES = 5_000

export type OutlineType = 'text' | 'choice' | 'multi' | 'note'

export interface OutlineQuestion {
  type: OutlineType
  label: string
  required?: boolean
  /** choice / multi only, never empty there */
  options?: string[]
}

export interface Outline {
  questions: OutlineQuestion[]
  /** questions past the cap, not made */
  dropped: number
  /** options past MAX_OPTIONS on one question, not made */
  droppedOptions: number
}

type Mark = 'num' | 'bullet' | 'letter' | 'box' | 'dot' | 'heading' | 'plain'

interface Line {
  indent: number
  mark: Mark
  text: string
  /** a letter marker's letter, lower case, 0 for "a" */
  letter?: number
  /** the trimmed line, marker and all */
  raw: string
}

// The markers, each anchored at the line's start and needing a space after
// it, so "-5 degrees" or "*important*" is text, not a list.
const NUM = /^(?:\(\d{1,3}\)|(?:Q\s?)?\d{1,3}[.):])(?:\s+|$)/i
const BOX = /^(?:[-*+•]\s+)?(?:\[[ xX✓✔]?\]|[☐☑☒])\s*/
const DOT = /^(?:[-*+•]\s+)?(?:\(\s?\)|[○◯])\s*/
const BULLET = /^[-*+•‣◦·–—](?:\s+|$)/
const LETTER = /^\(?[a-zA-Z][.)](?:\s+|$)/
const HEADING = /^#{1,6}(?:\s+|$)/

/** Text that is nothing but punctuation, symbols of rule-drawing and space:
 *  "---", "***", "===", "• •". An emoji is kept: it is something. */
const JUNK = /^[\p{P}\p{Z}\p{Sm}\p{Cf}\s]*$/u

function lines(text: string): string[] {
  return String(text ?? '').slice(0, MAX_PASTE).replace(/\r\n?/g, '\n').split('\n').slice(0, MAX_LINES)
}

function indentOf(raw: string): number {
  let n = 0
  for (const ch of raw) {
    if (ch === ' ' || ch === '\u00a0') n++
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

function classify(raw: string): Line | null {
  const indent = indentOf(raw)
  const s = raw.trim()
  if (!s) return null
  const tries: Array<[Mark, RegExp]> = [['heading', HEADING], ['box', BOX], ['dot', DOT], ['num', NUM], ['bullet', BULLET], ['letter', LETTER]]
  for (const [mark, re] of tries) {
    const m = re.exec(s)
    if (m) {
      const l: Line = { indent, mark, text: s.slice(m[0].length).trim(), raw: s }
      if (mark === 'letter') l.letter = s.replace(/^\(/, '').toLowerCase().charCodeAt(0) - 97
      return l
    }
  }
  return { indent, mark: 'plain', text: s, raw: s }
}

/** A letter marker counts only in its place in a run "a, b, c…" (from "a"),
 *  so "J. K. Rowling" or "A. Lincoln" alone keep their initial. `next` is the
 *  letter the run expects; a line out of place is plain text, kept whole. */
function lettered(l: Line, next: number): Line {
  return l.mark === 'letter' && l.letter !== next ? { indent: l.indent, mark: 'plain', text: l.raw, raw: l.raw } : l
}

const clip = (s: string): string => s.slice(0, MAX_LABEL)

/** "**Bold**" (the whole label) loses its asterisks. */
const unbold = (s: string): string => {
  const m = /^\*\*(.+)\*\*$/.exec(s)
  return m ? m[1].trim() : s
}

/** A question's label and whether a trailing "*" marked it required. */
function questionText(raw: string): { label: string; required: boolean } {
  let s = unbold(raw.trim())
  let required = false
  // "Name *", "Name*", "**Name** *"; not "**Name**", which is bold
  const m = /^(.*\S)\s+\*$/.exec(s) ?? /^(.*[^*\s])\*$/.exec(s)
  if (m) { s = m[1]; required = true }
  return { label: clip(unbold(s.trim())), required }
}

/** One option per non-empty line, each line's list marker stripped. */
export function parseList(text: string, max = MAX_OPTIONS): string[] {
  const out: string[] = []
  // a letter run starts on the first line or after a marked one, never after
  // a line of plain text: "J. K. Rowling" then "A. Lincoln" are two names
  let next = 0
  let marked = true
  for (const raw of lines(text)) {
    const c = classify(raw)
    if (!c) continue
    const l: Line = lettered(c, marked ? next : -1)
    if (l.mark === 'letter') next++
    marked = l.mark !== 'plain'
    if (l.mark === 'heading' && !l.text) continue
    const label = clip(l.text)
    if (!label || JUNK.test(label)) continue
    if (out.length >= max) break
    out.push(label)
  }
  return out
}

/**
 * Questions from an outline. `max` is how many may be made (the room left in
 * the form); the rest are counted in `dropped`.
 */
export function parseOutline(text: string, max = MAX_ITEMS): Outline {
  const qs: Array<OutlineQuestion & { indent: number; bulleted: boolean; boxes: number }> = []
  let droppedOptions = 0
  let cur: (typeof qs)[number] | null = null
  let next = 0
  for (const raw of lines(text)) {
    const c = classify(raw)
    const l: Line | null = c && lettered(c, cur ? next : -1)
    if (!l || !l.text || JUNK.test(l.text)) continue
    if (l.mark === 'heading') {
      qs.push({ type: 'note', label: clip(unbold(l.text)), indent: l.indent, bulleted: false, boxes: 0 })
      cur = null
      continue
    }
    const optionLike: boolean = l.mark === 'bullet' || l.mark === 'letter' || l.mark === 'box' || l.mark === 'dot'
    // an option belongs to the question above it: under a numbered or plain
    // question any marked line does; under a bulleted one, only a deeper one
    const attaches = !!cur && (
      optionLike ? (!cur.bulleted || l.indent > cur.indent)
        : l.mark === 'plain' && l.indent > cur.indent
    )
    if (cur && attaches) {
      const opts = (cur.options ??= [])
      if (opts.length >= MAX_OPTIONS) { droppedOptions++; continue }
      opts.push(clip(l.text))
      if (l.mark === 'letter') next++
      if (l.mark === 'box') cur.boxes++
      continue
    }
    const { label, required } = questionText(l.text)
    if (!label) continue
    cur = { type: 'text', label, indent: l.indent, bulleted: optionLike, boxes: 0 }
    next = 0
    if (required) cur.required = true
    qs.push(cur)
  }
  const questions: OutlineQuestion[] = []
  let dropped = 0
  for (const q of qs) {
    if (questions.length >= Math.max(0, max)) { dropped++; continue }
    const out: OutlineQuestion = { type: q.type, label: q.label }
    if (q.options?.length) {
      out.type = q.boxes ? 'multi' : 'choice'
      out.options = q.options
    }
    if (q.required && out.type !== 'note') out.required = true
    questions.push(out)
  }
  return { questions, dropped, droppedOptions }
}

/** Whether a paste into a label is an outline rather than words for that
 *  one label: two or more questions, or a question with options. */
export const isOutline = (o: Outline): boolean =>
  o.questions.length + o.dropped >= 2 || o.questions.some((q) => !!q.options?.length)
