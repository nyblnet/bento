// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Rich labels: formatting as MARKS OVER CHARACTER RANGES of a plain string.
//
// THE FORMAT (additive; docs/DECISIONS.md, "bento/draw: rich labels").
//
//   text:  "Plan\nShip it\nTell people"      ← still a PLAIN STRING
//   marks: [[0, 4, 'b'], [5, 22, 'lb'], [10, 12, 'c:#c0392b']]
//   font:  'serif'
//
// A mark is `[from, to, type]` over UTF-16 offsets of `text`, `from`
// inclusive, `to` exclusive. The types this build draws:
//
//   b  bold        i  italic       u  underline      s  strikethrough
//   c:#rrggbb      the colour of the characters (hex only, lower case)
//   lb / ln        a bulleted / numbered list: a paragraph (a line between
//                  two newlines) is a list item when its FIRST character
//                  carries the mark. An empty paragraph never shows a marker.
//
// `font` picks one of a few SYSTEM font stacks for the whole item (FONTS
// below). Nothing is fetched, and a name this build does not know is drawn in
// the default.
//
// WHY NOT MARKUP. `text` staying a plain string is what lets the sync engine
// merge a label character by character, lets an older build show every word
// (it ignores `marks` and `font`, keeps them, and saves them back), and keeps
// any string from a file away from a parser. It is the bento/type model
// (type/src/inline.ts), spelled compactly because a drawing holds many small
// labels.
//
// WHAT IS KEPT THAT THIS BUILD DOES NOT KNOW. A mark whose type is a string
// this build does not know is kept, clamped to the text, and never drawn: a
// later build's new mark survives a round trip through this one.
//
// Pure: no DOM. scripts/test-draw-rich.ts holds every function here to its
// golden cases.

/** A mark: [from, to, type]. */
export type Mark = [number, number, string]

/** The most marks one label keeps. A file with more keeps the first ones. */
export const MAX_MARKS = 2000
/** The longest type string kept (an unknown type included). */
const MAX_TYPE = 32

// ───────────────────────────────────────────────────────────────── fonts

/** The font choices: system stacks only, so a drawing never fetches a font
 *  and an exported SVG draws with whatever the reader's machine has. */
export const FONTS = {
  sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  serif: "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, Cambria, 'Times New Roman', 'Noto Serif', serif",
  mono: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', 'DejaVu Sans Mono', monospace",
  round: "ui-rounded, 'SF Pro Rounded', 'Hiragino Maru Gothic ProN', Quicksand, Comfortaa, Manjari, 'Arial Rounded MT', 'Arial Rounded MT Bold', Calibri, sans-serif",
} as const

export type FontKey = keyof typeof FONTS
export const FONT_KEYS = Object.keys(FONTS) as FontKey[]

/** The item's font choice; anything this build does not offer is the default. */
export const fontOf = (it: { font?: unknown }): FontKey =>
  typeof it.font === 'string' && Object.hasOwn(FONTS, it.font) ? it.font as FontKey : 'sans'

/** The stack to draw an item's label in: one of FONTS, never a file's string. */
export const fontStack = (it: { font?: unknown }): string => FONTS[fontOf(it)]

// ───────────────────────────────────────────────────────────────── types

/** The flags a character can carry, one bit each. */
export const B = 1, I = 2, U = 4, S = 8, LB = 16, LN = 32
const INLINE: ReadonlyArray<[string, number]> = [['b', B], ['i', I], ['u', U], ['s', S], ['lb', LB], ['ln', LN]]
const BIT: Readonly<Record<string, number>> = Object.fromEntries(INLINE)
export const LIST = LB | LN

export type InlineType = 'b' | 'i' | 'u' | 's'
export type ListType = 'lb' | 'ln'

const HEX6 = /^#[0-9a-f]{6}$/
const HEX3 = /^#[0-9a-f]{3}$/

/** A colour as a mark may carry it: `#rrggbb`, lower case; anything else null. */
export function markColor(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const c = v.trim().toLowerCase()
  if (HEX6.test(c)) return c
  if (HEX3.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`
  return null
}

/** Is this a type this build draws (a colour only with a good value)? */
const known = (t: string): boolean => Object.hasOwn(BIT, t) || (t.startsWith('c:') && markColor(t.slice(2)) === t.slice(2))

// ─────────────────────────────────────────────────────────────── offsets

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff

/** An offset moved off the middle of a surrogate pair (to its start), so a
 *  mark never cuts a character in two. */
function snap(text: string, at: number): number {
  return at > 0 && at < text.length && isLow(text.charCodeAt(at)) && isHigh(text.charCodeAt(at - 1)) ? at - 1 : at
}

const int = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null

/**
 * The marks of a file, as far as they can be read: an array of
 * [from, to, type] with offsets clamped to the text, empty ranges dropped,
 * a known type with a bad value (a colour that is not hex) dropped, and at
 * most MAX_MARKS kept. Unknown types are KEPT (a later build's), clamped.
 * Order and overlaps are left as they are: this is a repair, not a rewrite.
 * Returns null when nothing usable is left.
 */
export function readMarks(v: unknown, text: string): Mark[] | null {
  if (!Array.isArray(v)) return null
  const len = text.length
  const out: Mark[] = []
  for (const m of v) {
    if (out.length >= MAX_MARKS) break
    if (!Array.isArray(m) || m.length !== 3) continue
    const a0 = int(m[0]), b0 = int(m[1]), t = m[2]
    if (a0 === null || b0 === null || typeof t !== 'string' || !t || t.length > MAX_TYPE) continue
    if (t.startsWith('c:') && !known(t)) continue
    const a = snap(text, Math.min(len, Math.max(0, a0)))
    let b = Math.min(len, Math.max(0, b0))
    if (b < len && isLow(text.charCodeAt(b)) && b > 0 && isHigh(text.charCodeAt(b - 1))) b++
    if (b <= a) continue
    out.push([a, b, t])
  }
  return out.length ? out : null
}

// ────────────────────────────────────────────────────── per-character styles

/** Every character's flags and colour, from the marks this build draws. A
 *  later colour mark wins over an earlier one; flags add up. */
export interface Styles {
  flags: Uint8Array
  color: Array<string | undefined>
}

export function stylesOf(text: string, marks: unknown): Styles {
  const len = text.length
  const flags = new Uint8Array(len)
  const color: Array<string | undefined> = new Array(len)
  const list = readMarks(marks, text)
  if (list) {
    for (const [a, b, t] of list) {
      const bit = BIT[t]
      if (bit) { for (let k = a; k < b; k++) flags[k] |= bit; continue }
      if (t.startsWith('c:')) { const c = t.slice(2); for (let k = a; k < b; k++) color[k] = c }
    }
  }
  return { flags, color }
}

/** Does the item carry any mark this build draws? */
export function hasDrawnMarks(text: string, marks: unknown): boolean {
  const list = readMarks(marks, text)
  return !!list && list.some((m) => known(m[2]))
}

/** The marks back from per-character styles: the ONE canonical spelling.
 *  Maximal runs per type, sorted by from, to, then type; unknown marks
 *  (already clamped) are kept and sorted with the rest. */
function emit(text: string, st: Styles, unknown: Mark[]): Mark[] {
  const len = text.length
  const out: Mark[] = []
  for (const [t, bit] of INLINE) {
    let k = 0
    while (k < len) {
      if (!(st.flags[k] & bit)) { k++; continue }
      const a = k
      while (k < len && st.flags[k] & bit) k++
      out.push([a, k, t])
    }
  }
  let k = 0
  while (k < len) {
    const c = st.color[k]
    if (!c) { k++; continue }
    const a = k
    while (k < len && st.color[k] === c) k++
    out.push([a, k, `c:${c}`])
  }
  out.push(...unknown)
  out.sort((x, y) => x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0))
  return out.slice(0, MAX_MARKS)
}

const unknownOf = (marks: Mark[] | null): Mark[] => (marks ?? []).filter((m) => !known(m[2]))

/** The marks in their canonical form for `text` (see `emit`). */
export function normalizeMarks(text: string, marks: unknown): Mark[] {
  return emit(text, stylesOf(text, marks), unknownOf(readMarks(marks, text)))
}

// ────────────────────────────────────────────────────────────── rebasing

/**
 * `marks` made for `oldText`, moved onto `newText`. The edit is read as ONE
 * splice (common prefix and suffix), so the result depends on the two strings
 * alone, the same on every machine.
 *
 * Where the splice meets a mark:
 *   - typed INSIDE a mark, or right AFTER its end: the new characters carry it
 *     (typing on after a bold word stays bold);
 *   - typed right BEFORE a mark's start: they do not, except for a list mark,
 *     which also grows at its start (typing at the start of a bulleted line
 *     keeps the bullet);
 *   - text REPLACED: the new text carries what the first replaced character
 *     carried; a mark wholly inside what was removed is gone.
 */
export function rebaseMarks(oldText: string, newText: string, marks: unknown): Mark[] {
  const list = readMarks(marks, oldText)
  if (!list) return []
  if (oldText === newText) return normalizeMarks(newText, list)
  const ol = oldText.length, nl = newText.length
  let p = 0
  const max = Math.min(ol, nl)
  while (p < max && oldText.charCodeAt(p) === newText.charCodeAt(p)) p++
  let s = 0
  while (s < max - p && oldText.charCodeAt(ol - 1 - s) === newText.charCodeAt(nl - 1 - s)) s++
  // never split a surrogate pair at either edge of the splice
  if (p > 0 && isHigh(oldText.charCodeAt(p - 1))) p--
  if (s > 0 && isLow(oldText.charCodeAt(ol - s))) s--
  const end = ol - s // the replaced range of oldText is [p, end)
  const ins = nl - s - p
  const del = end - p
  const delta = nl - ol
  const moved: Mark[] = []
  for (const [a, b, t] of list) {
    const list = t === 'lb' || t === 'ln'
    const a2 = a < p ? a
      : a === p ? (del > 0 || list ? p : p + ins)
        : a < end ? p + ins
          : a + delta
    const b2 = b < p ? b
      : b === p ? (del === 0 ? p + ins : p)
        : b <= end ? p + ins
          : b + delta
    if (b2 > a2) moved.push([a2, b2, t])
  }
  return normalizeMarks(newText, moved)
}

// ──────────────────────────────────────────────────────────────── editing

function edit(text: string, marks: unknown, fn: (st: Styles) => void): Mark[] {
  const st = stylesOf(text, marks)
  fn(st)
  return emit(text, st, unknownOf(readMarks(marks, text)))
}

/** Does every character in [from, to) carry `type`? False for an empty range. */
export function covers(text: string, marks: unknown, from: number, to: number, type: InlineType | ListType): boolean {
  if (to <= from) return false
  const { flags } = stylesOf(text, marks)
  const bit = BIT[type]
  for (let k = from; k < to; k++) if (!(flags[k] & bit)) return false
  return true
}

/** `type` on [from, to): removed when every character there has it, added
 *  otherwise (the way every editor's B button works). */
export function toggleMark(text: string, marks: unknown, from: number, to: number, type: InlineType): Mark[] {
  const a = Math.max(0, Math.min(from, to)), b = Math.min(text.length, Math.max(from, to))
  const on = !covers(text, marks, a, b, type)
  const bit = BIT[type]
  return edit(text, marks, (st) => { for (let k = a; k < b; k++) st.flags[k] = on ? st.flags[k] | bit : st.flags[k] & ~bit })
}

/** `type` set (or cleared) on [from, to), whatever was there. */
export function setMark(text: string, marks: unknown, from: number, to: number, type: InlineType, on: boolean): Mark[] {
  const a = Math.max(0, Math.min(from, to)), b = Math.min(text.length, Math.max(from, to))
  const bit = BIT[type]
  return edit(text, marks, (st) => { for (let k = a; k < b; k++) st.flags[k] = on ? st.flags[k] | bit : st.flags[k] & ~bit })
}

/** The colour of [from, to): a hex colour, or null to clear it (the item's
 *  own colour shows). A value that is not a hex colour clears. */
export function setColor(text: string, marks: unknown, from: number, to: number, color: string | null): Mark[] {
  const a = Math.max(0, Math.min(from, to)), b = Math.min(text.length, Math.max(from, to))
  const c = markColor(color) ?? undefined
  return edit(text, marks, (st) => { for (let k = a; k < b; k++) st.color[k] = c })
}

/** The paragraphs [from, to) touches: from the start of the first one to the
 *  end of the last one (its newline not included). */
export function paragraphSpan(text: string, from: number, to: number): [number, number] {
  const a = Math.max(0, Math.min(from, to)), b = Math.min(text.length, Math.max(from, to))
  const start = text.lastIndexOf('\n', a - 1) + 1
  // a selection that ends just after a newline does not take the next line
  const last = b > a && text[b - 1] === '\n' ? b - 1 : b
  const nl = text.indexOf('\n', last)
  return [start, nl < 0 ? text.length : Math.max(start, nl)]
}

/** Which list the paragraph at `at` is in, if any. */
export function listAt(text: string, marks: unknown, at: number): ListType | null {
  const [a, b] = paragraphSpan(text, at, at)
  if (b <= a) return null
  const f = stylesOf(text, marks).flags[a]
  return f & LB ? 'lb' : f & LN ? 'ln' : null
}

/**
 * The paragraphs [from, to) touches made a `kind` list, or, when every one
 * that has words already is, taken out of any list. `empty` is true when
 * there was no character to put the mark on (the caret on an empty line):
 * the editor then gives the mark to what is typed next.
 */
export function toggleList(text: string, marks: unknown, from: number, to: number, kind: ListType): { marks: Mark[]; empty: boolean } {
  const [a, b] = paragraphSpan(text, from, to)
  if (b <= a) return { marks: normalizeMarks(text, marks), empty: true }
  const st0 = stylesOf(text, marks)
  const bit = BIT[kind]
  let all = true
  for (let k = a; k <= b && all; k++) {
    const starts = k === a || text[k - 1] === '\n'
    if (starts && k < b && text[k] !== '\n' && !(st0.flags[k] & bit)) all = false
  }
  return {
    marks: edit(text, marks, (st) => {
      for (let k = a; k < b; k++) st.flags[k] = all ? st.flags[k] & ~LIST : (st.flags[k] & ~LIST) | bit
    }),
    empty: false,
  }
}

/** What [from, to) carries throughout, for the buttons' pressed state. An
 *  empty range reads the character before it (what typing there continues). */
export function activeIn(text: string, marks: unknown, from: number, to: number): { flags: number; color: string | null } {
  const st = stylesOf(text, marks)
  let a = Math.max(0, Math.min(from, to)), b = Math.min(text.length, Math.max(from, to))
  if (b <= a) {
    if (a === 0) return { flags: 0, color: null }
    a = a - 1; b = a + 1
  }
  let f = 0xff
  let c: string | null | undefined
  for (let k = a; k < b; k++) {
    f &= st.flags[k]
    const ck = st.color[k] ?? null
    c = c === undefined ? ck : c === ck ? c : null
  }
  const lst = listAt(text, marks, from)
  return { flags: (f & ~LIST) | (lst === 'lb' ? LB : lst === 'ln' ? LN : 0), color: c ?? null }
}

/** The word around `at` (letters, digits and joiners), or null between words. */
export function wordAt(text: string, at: number): [number, number] | null {
  const word = /[\p{L}\p{N}\p{M}_'’\u200D-]/u
  let a = at, b = at
  while (a > 0 && word.test(text[a - 1])) a--
  while (b < text.length && word.test(text[b])) b++
  return b > a && a < at && at < b ? [a, b] : null
}
