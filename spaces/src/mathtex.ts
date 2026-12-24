// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// MATHS, THE PURE HALF: where the formulas are in a run of text, how big a
// formula may be, and the engine's MathML turned into a checked tree. No DOM,
// so scripts/test-spaces-math.ts drives every line of it in node.
//
// ————— THE ENGINE IS SLIDES' ———————————————————————————————————————————————
//
// `slides/src/maths` (LaTeX, Typst and mhchem → MathML Core, no network; see
// docs/DECISIONS.md 2026-09-15 and 2026-09-24). Imported READ-ONLY from
// another app's zone, which convert/src/export.ts already does; the entry in
// docs/DECISIONS.md (2026-12-21) records it as provisional until the engine
// moves to kernel/src/maths. Nothing here edits it, and nothing here depends on
// more than its two entry points.
//
// ————— THE FORMAT ADDS NOTHING INLINE ——————————————————————————————————————
//
// An inline formula is the TEXT `$…$` in a block's html, exactly as a tag is
// the `#` in the prose and a footnote is `[^1]`. An older build shows the
// source as typed, a re-save keeps every byte, and the CRDT merges typing in
// it like any other text, because it IS text. The `$…$` rule is the one slides
// renders and Obsidian and GitHub read: no space just inside the dollars, and
// no digit straight after the closing one — so "it costs $5 and $10" is prose.
//
// A display formula is a `math` BLOCK whose html is its source as html-escaped
// plain text — the same storage a `code` block has, for the same reason: what
// is stored is what was typed, so typing merges and an older build shows it.
//
// ————— THE ENGINE'S OUTPUT IS CHECKED, NOT TRUSTED ——————————————————————————
//
// The engine builds every attribute itself (its rig throws `\href`, `onload=`
// and a `url(` colour at it), and slides inserts its MathML as markup on that
// basis. Spaces does not: `parseMathML` reads the string back into a tree
// against an allowlist of elements, attributes and CSS properties, and the
// DOM half (maths.ts) builds nodes from that tree with createElementNS and
// createTextNode. A future engine change that emitted something new would show
// the formula's source here, not run it.

import { renderMath, mathError } from '../../slides/src/maths/index.ts'

// ---- limits -----------------------------------------------------------------
//
// A formula is content out of a file somebody mailed you. Each limit is far
// past anything typed by hand and well short of what would stall a render:
// measured in node, a 100,000-character formula renders to 1 MB of MathML in
// 68 ms, and 5,000 nested braces exhaust the engine's stack (caught, but it is
// the stack). A formula past a limit shows its source and says why.

/** characters in one display formula (a `math` block) */
export const MATH_BLOCK_MAX = 10000
/** characters in one inline `$…$` formula */
export const MATH_INLINE_MAX = 1000
/** brace nesting */
export const MATH_DEPTH_MAX = 64
/** MathML characters the engine may produce for one formula */
export const MATHML_MAX = 400000
/** elements in one formula's tree */
export const MATH_NODES_MAX = 20000
/** element nesting in one formula's tree */
export const MATH_TREE_DEPTH_MAX = 160
/** how far one length in a formula may reach, in ems of the text around it:
 *  forwards (`\hspace`, `\kern`, a stretched delimiter) and backwards (a
 *  negative kern, which pulls what follows over what came before) */
export const MATH_REACH_MAX = 24
export const MATH_PULL_MAX = 6
/** how much bigger than the text around it a formula's type may grow
 *  (`\Huge` is 2.488; two nested are allowed, three are not) */
export const MATH_SCALE_MAX = 6.25

export type MathProblem = 'too-long' | 'too-deep' | 'too-large'

/** Why a formula is refused before the engine sees it, or null. */
export function texLimit(src: string, display: boolean): MathProblem | null {
  if (src.length > (display ? MATH_BLOCK_MAX : MATH_INLINE_MAX)) return 'too-long'
  let depth = 0
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') { i++; continue }
    if (c === '{') { if (++depth > MATH_DEPTH_MAX) return 'too-deep' } else if (c === '}') depth--
  }
  return null
}

// ---- finding formulas in text -------------------------------------------------

export interface MathHit {
  /** where the token starts (its first `$`) and ends (after its last) */
  at: number
  end: number
  /** the source between the delimiters */
  src: string
  display: boolean
}

// THE TWO RULES, slides' (slides/src/maths/delimiters.ts) restated over one
// run of text so the DOM walk, the live autoformat and the Markdown importer
// all ask the same question.
//
// Display, `$$…$$`: any body, a `\` escapes the next character, no NUL (the
// Markdown importer's placeholder character).
const DISPLAY = /(^|[^\\])\$\$((?:[^$\\\u0000]|\\[^\u0000])+?)\$\$/g
// Inline, `$…$`: the first and last characters are not space, the body has no
// newline, no `$` unless escaped, and the closing `$` is not followed by a
// digit. The prefix refuses an escaped opener and a third dollar.
const INLINE = /(^|[^\\$])\$((?:[^$\\\s\u0000]|\\[^\n\u0000])(?:(?:[^$\\\n\u0000]|\\[^\n\u0000])*?(?:[^$\\\s\u0000]|\\[^\n\u0000]))?)\$(?!\d)/g

/**
 * Every formula in a run of text, in order. Display tokens are found first and
 * blanked, so a `$` inside one can never pair with a `$` outside it.
 */
export function scanMath(text: string): MathHit[] {
  if (text.indexOf('$') < 0) return []
  const hits: MathHit[] = []
  let masked = text
  for (const m of text.matchAll(DISPLAY)) {
    const at = m.index! + m[1].length
    const end = m.index! + m[0].length
    hits.push({ at, end, src: m[2], display: true })
  }
  if (hits.length) {
    // same length, so every offset found below is an offset into `text`
    masked = ''
    let cut = 0
    for (const h of hits) { masked += text.slice(cut, h.at) + '\u0001'.repeat(h.end - h.at); cut = h.end }
    masked += text.slice(cut)
  }
  for (const m of masked.matchAll(INLINE)) {
    const at = m.index! + m[1].length
    hits.push({ at, end: m.index! + m[0].length, src: m[2], display: false })
  }
  return hits.sort((a, b) => a.at - b.at)
}

/**
 * The inline formula that ENDS exactly at `caret`, or null — the live
 * autoformat's question, asked when a `$` has just been typed.
 *
 * Stricter than the render rule on one point. The render rule refuses a token
 * followed by a digit, which a caret at the end of a line can never see yet:
 * typing "between $5-$" would otherwise become maths one keystroke before the
 * "10" arrives. So a source starting with a digit is never converted live; it
 * still renders on its own when the caret leaves, if it is followed by no digit.
 */
export function mathEndingAt(text: string, caret: number): MathHit | null {
  const before = text.slice(0, caret)
  const hit = scanMath(before).filter((h) => h.end === caret).pop()
  if (!hit || hit.display) return null
  if (/^\d/.test(hit.src)) return null
  return hit
}

// ---- rendering through the engine ----------------------------------------------

export interface MathTree {
  tag: string
  /** 'm' MathML, 's' SVG (the engine draws the arrows Chrome will not stretch) */
  ns: 'm' | 's'
  attrs: Array<[string, string]>
  kids: Array<MathTree | string>
}

export type MathResult =
  | { ok: true; tree: MathTree; /** a command the engine did not know, drawn as its name */ unknown: boolean }
  | { ok: false; why: string }

/** `typst:` straight after the opening delimiter selects Typst (slides' rule). */
const TYPST = /^typst:\s*/

/** a small LRU: a page's formulas are few and redrawn often */
const CACHE_MAX = 256
const cache = new Map<string, MathResult>()

/**
 * A formula, rendered and checked — or why not. NEVER THROWS: a formula is
 * content, it arrives half-typed, and an exception here would blank the page.
 * The result is immutable and cached; maths.ts builds fresh DOM from it.
 */
export function texToTree(raw: string, display: boolean): MathResult {
  const key = (display ? 'D' : 'I') + raw
  const hit = cache.get(key)
  if (hit) { cache.delete(key); cache.set(key, hit); return hit }
  const out = compute(raw, display)
  cache.set(key, out)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
  return out
}

function compute(raw: string, display: boolean): MathResult {
  // a no-break space is what a contentEditable types at the end of a line
  const src = raw.replace(/\u00a0/g, ' ')
  if (!src.trim()) return { ok: false, why: 'empty' }
  const limit = texLimit(src, display)
  if (limit) return { ok: false, why: limit }
  const m = TYPST.exec(src)
  const body = m ? src.slice(m[0].length) : src
  const syntax = m ? 'typst' as const : 'latex' as const
  let ml: string | null = null
  try {
    // LENIENT, as slides renders (#551): one unknown command is drawn as its
    // own name in a warning colour and the rest of the formula renders
    ml = renderMath(body, { display, syntax, lenient: true })
  } catch { ml = null }
  if (!ml) return { ok: false, why: whyNot(body, display, syntax) }
  if (ml.length > MATHML_MAX) return { ok: false, why: 'too-large' }
  const tree = parseMathML(ml)
  if (!tree) return { ok: false, why: 'unsafe' }
  if (!mathFits(tree)) return { ok: false, why: 'too-large' }
  return { ok: true, tree, unknown: ml.includes('bento-math-unknown') }
}

function whyNot(body: string, display: boolean, syntax: 'latex' | 'typst'): string {
  try { return mathError(body, { display, syntax }) ?? 'invalid' } catch { return 'invalid' }
}

/** The first command the engine does not know, for a formula that rendered
 *  anyway (lenient) — the editor's hint. Null when there is none. */
export function unknownCommand(raw: string, display: boolean): string | null {
  const src = raw.replace(/\u00a0/g, ' ')
  const m = TYPST.exec(src)
  if (m) return null
  try {
    const why = mathError(src, { display, syntax: 'latex' })
    return why && why.startsWith('\\') ? why : null
  } catch { return null }
}

// ---- reading the engine's MathML back, against an allowlist -------------------------

const MATHML_TAGS = new Set([
  'math', 'mrow', 'mi', 'mn', 'mo', 'mtext', 'mspace', 'ms', 'mfrac', 'mstyle', 'msqrt', 'mroot',
  'msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd',
  'mpadded', 'mphantom', 'mmultiscripts', 'mprescripts', 'none', 'menclose', 'merror', 'semantics', 'annotation',
])
const SVG_TAGS = new Set(['svg', 'line', 'path'])

/** a length, a number, a percentage, a keyword */
const PLAIN = /^[-\w.%# ]{0,64}$/
const COLOR = (v: string): boolean =>
  /^#[0-9a-f]{3,8}$/i.test(v) || /^[a-z]{3,20}$/i.test(v) || /^(rgba?|hsla?)\(\s*[\d.%,\s/]+\)$/i.test(v)

/** Attributes the engine emits, each with the shape its value must have. */
const MATH_ATTRS: Record<string, (v: string) => boolean> = {
  display: (v) => v === 'block' || v === 'inline',
  mathvariant: (v) => /^[a-z-]{1,24}$/.test(v),
  lspace: (v) => PLAIN.test(v), rspace: (v) => PLAIN.test(v),
  form: (v) => /^(prefix|infix|postfix)$/.test(v),
  stretchy: (v) => /^(true|false)$/.test(v), fence: (v) => /^(true|false)$/.test(v),
  largeop: (v) => /^(true|false)$/.test(v), accent: (v) => /^(true|false)$/.test(v),
  movablelimits: (v) => /^(true|false)$/.test(v), displaystyle: (v) => /^(true|false)$/.test(v),
  minsize: (v) => PLAIN.test(v), maxsize: (v) => PLAIN.test(v),
  linethickness: (v) => PLAIN.test(v), scriptlevel: (v) => /^[-+]?\d{1,2}$/.test(v),
  width: (v) => PLAIN.test(v), height: (v) => PLAIN.test(v), depth: (v) => PLAIN.test(v),
  voffset: (v) => PLAIN.test(v), columnalign: (v) => /^(left|right|center)( (left|right|center))*$/.test(v),
  mathcolor: COLOR, mathbackground: COLOR,
  notation: (v) => /^[a-z ]{1,64}$/.test(v),
  class: (v) => v === 'bento-math-unknown',
  style: (v) => safeStyle(v),
}
const SVG_ATTRS: Record<string, (v: string) => boolean> = {
  role: (v) => v === 'img',
  'aria-label': (v) => v.length <= 64,
  x: (v) => PLAIN.test(v), y: (v) => PLAIN.test(v),
  x1: (v) => PLAIN.test(v), x2: (v) => PLAIN.test(v), y1: (v) => PLAIN.test(v), y2: (v) => PLAIN.test(v),
  width: (v) => PLAIN.test(v), height: (v) => PLAIN.test(v),
  viewBox: (v) => /^[-\d. ]{1,40}$/.test(v),
  overflow: (v) => v === 'visible' || v === 'hidden',
  stroke: (v) => v === 'currentColor' || COLOR(v),
  'stroke-width': (v) => PLAIN.test(v),
  'stroke-linecap': (v) => /^(round|butt|square)$/.test(v),
  fill: (v) => v === 'none' || v === 'currentColor' || COLOR(v),
  d: (v) => /^[MLQCZHVmlqczhv\d.,\s-]{1,512}$/.test(v),
  style: (v) => safeStyle(v),
}

/** CSS properties the engine writes (borders, padding, a colour, a gradient
 *  line for \cancel, a transform for the laps, positioning for drawn arrows). */
const CSS_PROPS = new Set([
  'color', 'background', 'background-color', 'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
  'border', 'border-top', 'border-bottom', 'border-left', 'border-right',
  'font-size', 'font-weight', 'transform', 'margin-left', 'math-depth', 'text-align',
  'position', 'left', 'top', 'bottom', 'right', 'width', 'height', 'min-width', 'overflow',
])
/** the only functions a value may call */
const CSS_FUNCS = new Set(['linear-gradient', 'rgb', 'rgba', 'hsl', 'hsla', 'scalex', 'translatex'])

/**
 * A style attribute the engine could have written, and nothing else: known
 * properties, values of words, numbers, colours and the five functions above.
 * No `url(`, no `image(`, no `expression(`, no escapes, no quotes, no `@`.
 */
export function safeStyle(v: string): boolean {
  if (v.length > 512 || /[\\"'<>@{}!]/.test(v)) return false
  for (const decl of v.split(';')) {
    if (!decl.trim()) continue
    const c = decl.indexOf(':')
    if (c < 0) return false
    const prop = decl.slice(0, c).trim().toLowerCase()
    const val = decl.slice(c + 1).trim()
    if (!CSS_PROPS.has(prop)) return false
    if (!/^[-\w\s.#%,()/]*$/.test(val)) return false
    for (const f of val.matchAll(/([-\w]+)\s*\(/g)) if (!CSS_FUNCS.has(f[1].toLowerCase())) return false
  }
  return true
}

const ENTITY = /&(amp|lt|gt|quot|#39);/g
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
/** The engine's four escapes back to characters; any other `&` is refused. */
function decode(s: string): string | null {
  if (/&(?!(amp|lt|gt|quot|#39);)/.test(s)) return null
  return s.replace(ENTITY, (_m, e: string) => ENT[e])
}

/**
 * The engine's MathML string → a checked tree, or null when ANYTHING in it is
 * outside the allowlist. A strict reader of a strict writer: tags, quoted
 * attributes and text, nothing else (no comments, no CDATA, no processing
 * instructions, no unquoted or duplicate attributes).
 */
export function parseMathML(ml: string): MathTree | null {
  const TOKEN = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z][\w:-]*="[^"<>]*")*)\s*(\/?)>|([^<]+)/y
  const ATTR = /\s+([a-zA-Z][\w:-]*)="([^"<>]*)"/g
  const root: MathTree = { tag: '#root', ns: 'm', attrs: [], kids: [] }
  const stack: MathTree[] = [root]
  let nodes = 0
  let i = 0
  while (i < ml.length) {
    TOKEN.lastIndex = i
    const m = TOKEN.exec(ml)
    if (!m) return null
    i = TOKEN.lastIndex
    const top = stack[stack.length - 1]
    if (m[5] !== undefined) {
      const text = decode(m[5])
      if (text === null) return null
      top.kids.push(text)
      continue
    }
    const tag = m[2]
    if (m[1]) {
      if (top.tag !== tag || stack.length < 2) return null
      stack.pop()
      continue
    }
    const inSvg = top.ns === 's'
    const ns: 'm' | 's' = SVG_TAGS.has(tag) ? 's' : 'm'
    if (ns === 'm' && (!MATHML_TAGS.has(tag) || inSvg)) return null
    if (ns === 's' && tag !== 'svg' && !inSvg) return null
    if (tag === 'math' && stack.length !== 1) return null
    if (stack.length === 1 && tag !== 'math') return null
    const rules = ns === 's' ? SVG_ATTRS : MATH_ATTRS
    const attrs: Array<[string, string]> = []
    const seen = new Set<string>()
    for (const a of m[3].matchAll(ATTR)) {
      const name = a[1]
      const value = decode(a[2])
      if (value === null || seen.has(name)) return null
      seen.add(name)
      if (name === 'xmlns') {
        if (tag !== 'math' || value !== 'http://www.w3.org/1998/Math/MathML') return null
        continue
      }
      // own properties only: a name like `constructor` must not find a function
      const ok = Object.hasOwn(rules, name) ? rules[name] : null
      if (!ok || !ok(value)) return null
      attrs.push([name, value])
    }
    if (++nodes > MATH_NODES_MAX || stack.length > MATH_TREE_DEPTH_MAX) return null
    const node: MathTree = { tag, ns, attrs, kids: [] }
    top.kids.push(node)
    if (!m[4]) stack.push(node)
  }
  if (stack.length !== 1 || root.kids.length !== 1 || typeof root.kids[0] === 'string') return null
  return root.kids[0] as MathTree
}

// ---- how big a formula may draw ---------------------------------------------------
//
// The allowlist says WHAT a formula may say; this says how LARGE. A length is
// the author's number (`\hspace{3000em}`, `\kern-30em`, `\Huge` nested ten
// deep), and on a page it is layout: 3,000em of `mspace` made the page scroll
// 48,000px sideways, a negative kern pulled a formula out of sight (or over the prose before it),
// and compounded `\Huge` asks the rasterizer for glyphs thousands of pixels
// tall. Nothing in the engine's own corpus reaches past 3.5em, so the bounds
// below refuse only what no one types by hand; a refused formula shows its
// source and says it is too large.

const EM_PER: Record<string, number> = {
  em: 1, ex: 0.5, px: 1 / 16, pt: 0.1, pc: 1.2, bp: 0.1004, mu: 1 / 18, mm: 0.2845, cm: 2.845, in: 7.227,
}
const LENGTH = /(-?(?:\d+\.?\d*|\.\d+))(em|ex|px|pt|pc|bp|mu|mm|cm|in)(?![a-z])/gi

/** every length in a value, in ems of the surrounding text, inside the bounds */
function reachOk(value: string, scale: number): boolean {
  for (const m of value.matchAll(LENGTH)) {
    const em = parseFloat(m[1]) * EM_PER[m[2].toLowerCase()] * scale
    if (!(em <= MATH_REACH_MAX && em >= -MATH_PULL_MAX)) return false
  }
  return true
}

/** a style's font-size as a factor of its parent's (1 when it sets none) */
function fontFactor(style: string): number {
  const m = /(?:^|;)\s*font-size\s*:\s*([\d.]+)(em|%)/i.exec(style)
  if (!m) return 1
  const n = parseFloat(m[1])
  return m[2] === '%' ? n / 100 : n
}

/** Does a checked tree draw within the bounds above? */
export function mathFits(t: MathTree, scale = 1): boolean {
  let s = scale
  const style = t.attrs.find(([k]) => k === 'style')?.[1]
  if (style) {
    s *= fontFactor(style)
    if (!(s <= MATH_SCALE_MAX)) return false
  }
  // an svg's own coordinates are its viewBox's, not lengths on the page
  if (t.ns === 'm' || t.tag === 'svg') {
    for (const [k, v] of t.attrs) {
      // a style's font-size is the scale above; its other lengths are reach
      if (!reachOk(k === 'style' ? v.replace(/font-size\s*:[^;]*/gi, '') : v, s)) return false
    }
  }
  for (const k of t.kids) if (typeof k !== 'string' && !mathFits(k, s)) return false
  return true
}

/** Every element and attribute in a tree — what the rig holds to the allowlist. */
export function walkTree(t: MathTree, visit: (n: MathTree) => void): void {
  visit(t)
  for (const k of t.kids) if (typeof k !== 'string') walkTree(k, visit)
}

/** The plain text of a tree, for a rig and for an accessible fallback. */
export function treeText(t: MathTree): string {
  return t.kids.map((k) => (typeof k === 'string' ? k : treeText(k))).join('')
}

// ---- a math block's text ---------------------------------------------------------

/** html-escaped plain text, as a math (or code) block stores its source */
export const escSource = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** a stored source back to the text that was typed (the four escapes only;
 *  DOM-free, for node and for the Markdown and deck exporters) */
export function sourceOf(html: string | undefined): string {
  if (!html) return ''
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, '\u00a0').replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) => ENT[e])
}
