// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Slides from an outline or Markdown — offline, deterministic, fitted.
 *
 * Paste notes, a Markdown file or an outline copied out of PowerPoint/Word
 * and get one slide per heading, built from the deck's own layouts, with
 * every text box fitted to its frame: shrunk a little first, then split onto
 * a continuation slide. No model, no network, no account: the same text
 * always gives the same slides.
 *
 * Pure and node-importable (scripts/test-slides-outline.ts drives it). The
 * one thing a pure module cannot do — measure rendered text — is injected
 * into `fitSlides` as an `OverflowFn`; the editor passes measure.ts, the
 * instrument validate.ts uses for `text-overflow`, so the fit and the
 * validator can never disagree.
 *
 * THE GRAMMAR (parseOutline)
 *
 *   - Normalise: CRLF/CR → LF, zero-width spaces dropped, a tab is two
 *     spaces, `+ ` / `• ` bullets are `- ` (an en dash is not a bullet:
 *     `– Name` attributes a quote).
 *   - ``` fences first: lines between a fence pair are body text, verbatim —
 *     a `# heading`, `---` or `Notes:` inside one is literal. A fence that is
 *     never closed is not a fence.
 *   - Headings `#`…`######`. H = the shallowest level used. When level H+1
 *     also appears, an H heading is the TITLE slide when nothing precedes
 *     it and a SECTION divider otherwise, and H+1 is a CONTENT slide; with no
 *     H+1, every H heading is content. Deeper headings are bold body lines.
 *   - A setext `===` underline makes the line above a `#` heading. A `---`
 *     underline does NOT (it is a slide break, as decks mean it).
 *   - `---`, `***` or `___` alone on a line ends a slide. A block without a
 *     heading takes its first line as the title.
 *   - No headings and no separators = OUTLINE mode (PowerPoint's "Outline
 *     view" copy): unindented lines are titles, indented or bulleted lines
 *     are bullets, two levels deep at most.
 *   - A title or section slide's first body line is its subtitle (kicker);
 *     any further lines go to the speaker notes, so nothing is lost.
 *   - `Notes:` / `Speaker notes:` / `???` starts the speaker notes, which run
 *     to the end of the slide and are plain text. `Note:` (singular) is
 *     ordinary slide text: it is too common inside content to steal a body.
 *   - A body that is only `> ` lines (optionally ending `— Name`) is a QUOTE
 *     slide; its heading becomes the slide's name. In a mixed body a `> x`
 *     line is italic.
 *   - A line that is only a Markdown image is left out (nothing is ever
 *     fetched) and reported to the console, in outline mode too.
 *   - Caps: 200 000 characters, 300 slides.
 *
 * BUILD. Each slide becomes a compact slide (`layout` + `role` + `md`,
 * compact.ts) and goes through expandDocWithStats — the agents' authoring
 * path — so element ids are the layout's own (`ltc-title`, `ltc-body`…) and
 * every slide on one layout morphs into the next. Then the untrusted gate,
 * as for any foreign slide. Slide ids come only from the caller's `newId`.
 *
 * FIT. Text that overflows its frame is shrunk in steps of 8% down to a
 * floor (body and quote: 60% of the layout size, never under 12 px; others
 * 70%, never under 14 px), the largest size that fits winning. A body still
 * too long at the floor is split at a line break onto a continuation slide
 * with the same title and element ids (so it morphs), as many times as it
 * needs up to 60; the measuring per continuation is bounded by how many lines
 * a box can hold, never by the body's length, so a long paste stays fast.
 * Any other text (a title, a quote) still too long at its floor is cut at a
 * word with `…`, its full text going to the speaker notes. A single line too
 * long for an empty slide at the floor, or a body past 60 continuations,
 * still overflows: fitSlides counts it (`overflowing`) and the editor says
 * so (sentence splitting is phase 2).
 * Sizes are ordinary `fontSize` values: there is no autofit flag, and the
 * format does not change.
 */

import { expandDocWithStats } from './compact.ts'
import { sanitizeSlide, withDropReport } from './untrusted.ts'
import { paletteOf, resolveRef, type Palette } from './palette.ts'
import type { BentoDoc, Slide, SlideElement, TextElement } from './model.ts'

export const OUTLINE_LIMITS = { chars: 200_000, slides: 300, splitsPerSlide: 60 }

export type OutlineKind = 'title' | 'section' | 'content' | 'quote'

export interface OutlineSlide {
  kind: OutlineKind
  title: string
  /** markdown lines (content: the body; quote: the quote's lines) */
  body: string[]
  /** title: the subtitle; section: the kicker */
  subtitle?: string
  /** quote only: who said it */
  attribution?: string
  /** speaker notes, plain text */
  notes?: string
}

/** The built-in layout each kind is laid onto. */
export const OUTLINE_LAYOUT: Record<OutlineKind, string> = {
  title: 'layout-title',
  section: 'layout-section',
  content: 'layout-title-content',
  quote: 'layout-quote',
}

// ---------------------------------------------------------------------------
// parse

type Tok =
  | { k: 'h'; level: number; text: string }
  | { k: 'break' }
  | { k: 'line'; text: string; fenced: boolean }

const FENCE = /^\s{0,3}```/
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const BREAK = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const SETEXT1 = /^\s{0,3}={3,}\s*$/
const NOTES = /^\s*(?:(?:speaker\s+)?notes:\s*|\?\?\?\s*$)/i
const IMAGE_ONLY = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/
const QUOTE = /^\s*>\s?/
const ATTRIBUTION = /^\s*(?:—|–|--)\s*/
const BULLET = /^(\s*)[-*]\s+/

function normalise(text: string): string[] {
  return text.slice(0, OUTLINE_LIMITS.chars)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B\uFEFF]/g, '')
    .replace(/\t/g, '  ')
    .split('\n')
}

/** Line → token, fences first. Only a fence that closes is a fence. */
function tokenize(lines: string[]): Tok[] {
  const fenceOpen = new Set<number>()
  for (let i = 0, open = -1; i < lines.length; i++) {
    if (!FENCE.test(lines[i])) continue
    if (open < 0) open = i
    else { fenceOpen.add(open); fenceOpen.add(i); open = -1 }
  }
  const out: Tok[] = []
  let inFence = false
  lines.forEach((raw, i) => {
    if (fenceOpen.has(i)) { out.push({ k: 'line', text: raw, fenced: true }); inFence = !inFence; return }
    if (inFence) { out.push({ k: 'line', text: raw, fenced: true }); return }
    const h = raw.match(HEADING)
    if (h && h[2].trim()) { out.push({ k: 'h', level: h[1].length, text: h[2].trim() }); return }
    // a setext `===` underline makes the line above it a level-1 heading
    // (a `---` underline stays a slide break: that is what decks mean by it)
    const prev = out[out.length - 1]
    if (SETEXT1.test(raw) && prev?.k === 'line' && !prev.fenced && !blank(prev.text) && !BULLET.test(prev.text) && !QUOTE.test(prev.text)) {
      out[out.length - 1] = { k: 'h', level: 1, text: prev.text.trim() }
      return
    }
    if (BREAK.test(raw)) { out.push({ k: 'break' }); return }
    // `+ ` and pasted bullet glyphs are the same bullet as `- ` (an en dash is
    // not: `– Name` is how a quote is attributed)
    out.push({ k: 'line', text: raw.replace(/^(\s*)(?:\+|•|◦|▪|‣)\s+/, '$1- '), fenced: false })
  })
  return out
}

interface Block { title: string | null; kind: OutlineKind; lines: Array<{ text: string; fenced: boolean }> }

const blank = (s: string) => !s.trim()

/** Strip a bullet marker off a line that is becoming a title. */
const asTitle = (s: string) => s.trim().replace(/^[-*]\s+/, '')

/** Drop a Marp/Slidev front matter block: the text opens with `---`, then
 *  only `key: value` lines up to the next `---`. */
function dropFrontMatter(toks: Tok[]): Tok[] {
  const start = toks.findIndex((t) => t.k !== 'line' || !blank(t.text))
  if (start < 0 || toks[start].k !== 'break') return toks
  const end = toks.findIndex((t, i) => i > start && t.k !== 'line')
  if (end < 0 || toks[end].k !== 'break') return toks
  const mid = toks.slice(start + 1, end) as Array<Extract<Tok, { k: 'line' }>>
  const keyed = mid.filter((l) => !blank(l.text))
  if (!keyed.length || !keyed.every((l) => !l.fenced && /^[\w-]+:(\s|$)/.test(l.text.trim()))) return toks
  return toks.slice(end + 1)
}

/** PowerPoint outline: titles flush left, bullets indented or marked. */
function outlineMode(toks: Array<{ text: string }>): OutlineSlide[] {
  const out: OutlineSlide[] = []
  let cur: OutlineSlide | null = null
  for (const { text } of toks) {
    if (blank(text)) continue
    if (IMAGE_ONLY.test(text)) { console.info('[bento] outline: an image line was left out —', text.trim()); continue }
    const indent = text.match(/^ */)![0].length
    const marked = BULLET.test(text)
    if (!indent && !marked) { cur = { kind: 'content', title: text.trim(), body: [] }; out.push(cur); continue }
    const depth = marked ? 1 + Math.floor(indent / 2) : Math.max(1, Math.floor(indent / 2))
    const item = text.trim().replace(/^[-*]\s+/, '')
    if (!cur) { cur = { kind: 'content', title: '', body: [] }; out.push(cur) }
    cur.body.push(depth >= 2 ? `  - ${item}` : `- ${item}`)
  }
  return out
}

/** Finish one block: notes, images, quotes, subtitles. */
function finish(b: Block): OutlineSlide | null {
  let lines = b.lines
  let title = b.title
  // a block with no heading: its first line is the title (unless it opens a quote)
  if (title === null) {
    const first = lines.findIndex((l) => !blank(l.text))
    if (first < 0) return null
    if (!lines[first].fenced && !QUOTE.test(lines[first].text) && !NOTES.test(lines[first].text)) {
      title = asTitle(lines[first].text)
      lines = lines.slice(first + 1)
    } else title = ''
  }
  // notes run from the marker to the end of the slide
  const notes: string[] = []
  const ni = lines.findIndex((l) => !l.fenced && NOTES.test(l.text))
  if (ni >= 0) {
    const rest = lines[ni].text.replace(NOTES, '')
    if (rest.trim()) notes.push(rest.trim())
    for (const l of lines.slice(ni + 1)) notes.push(l.text)
    lines = lines.slice(0, ni)
  }
  const body: string[] = []
  for (const l of lines) {
    if (l.fenced) { body.push(l.text); continue }
    if (IMAGE_ONLY.test(l.text)) { console.info('[bento] outline: an image line was left out —', l.text.trim()); continue }
    body.push(l.text.trimEnd())
  }
  // trim blank lines at both ends; collapse runs of blanks to one
  const tidy: string[] = []
  for (const s of body) if (!(blank(s) && (!tidy.length || blank(tidy[tidy.length - 1])))) tidy.push(s)
  while (tidy.length && blank(tidy[tidy.length - 1])) tidy.pop()
  const noteText = () => notes.join('\n').trim()
  if (b.kind === 'title' || b.kind === 'section') {
    const [sub, ...rest] = tidy
    const extra = rest.join('\n').trim()
    const n = [extra, noteText()].filter(Boolean).join('\n\n')
    return { kind: b.kind, title, body: [], ...(sub ? { subtitle: sub.replace(/^[-*]\s+/, '').trim() } : {}), ...(n ? { notes: n } : {}) }
  }
  const real = tidy.filter((s) => !blank(s))
  // a quote slide: every line a `> ` line, an optional attribution last
  if (real.length && lines.every((l) => !l.fenced)) {
    let attr: string | undefined
    let qs = real
    const last = qs[qs.length - 1].replace(QUOTE, '')
    if (ATTRIBUTION.test(last) && qs.length > 1) { attr = '— ' + last.replace(ATTRIBUTION, '').trim(); qs = qs.slice(0, -1) }
    if (qs.every((s) => QUOTE.test(s))) {
      const n = noteText()
      return {
        kind: 'quote', title, body: qs.map((s) => s.replace(QUOTE, '')),
        ...(attr ? { attribution: attr } : {}), ...(n ? { notes: n } : {}),
      }
    }
  }
  const n = noteText()
  return { kind: 'content', title, body: tidy, ...(n ? { notes: n } : {}) }
}

/** Text → slides. Deterministic; never throws; [] for nothing usable. */
export function parseOutline(text: string): OutlineSlide[] {
  if (typeof text !== 'string' || !text.trim()) return []
  const toks = dropFrontMatter(tokenize(normalise(text)))
  const heads = toks.filter((t): t is Extract<Tok, { k: 'h' }> => t.k === 'h')
  const breaks = toks.some((t) => t.k === 'break')
  if (!heads.length && !breaks) {
    return outlineMode(toks as Array<{ text: string }>).slice(0, OUTLINE_LIMITS.slides)
  }
  const H = heads.length ? Math.min(...heads.map((h) => h.level)) : 1
  const hasSub = heads.some((h) => h.level === H + 1)
  const blocks: Block[] = []
  let cur: Block | null = null
  const open = (title: string | null, kind: OutlineKind) => { cur = { title, kind, lines: [] }; blocks.push(cur) }
  for (const t of toks) {
    if (t.k === 'break') { cur = null; continue }
    if (t.k === 'h') {
      if (t.level === H) {
        const first = !blocks.some((b) => b.title !== null || b.lines.some((l) => !blank(l.text)))
        open(t.text, hasSub ? (first ? 'title' : 'section') : 'content')
        continue
      }
      if (hasSub && t.level === H + 1) { open(t.text, 'content'); continue }
      // deeper: a bold line in the current slide
      if (!cur) open(null, 'content')
      cur!.lines.push({ text: `**${t.text}**`, fenced: false })
      continue
    }
    if (!cur) { if (blank(t.text)) continue; open(null, 'content') }
    cur!.lines.push({ text: t.text, fenced: t.fenced })
  }
  const out: OutlineSlide[] = []
  for (const b of blocks) {
    if (out.length >= OUTLINE_LIMITS.slides) break
    const s = finish(b)
    if (s) out.push(s)
  }
  return out
}

/**
 * Is this pasted text an outline rather than a sentence? Strict on purpose:
 * pasting into the slide list makes slides only when this says yes, and a
 * false yes turns a sentence into a slide. JSON (a Bento clip, a document)
 * is never an outline.
 */
export function looksLikeOutline(text: string): boolean {
  if (typeof text !== 'string' || !text.trim()) return false
  const s = text.trim()
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) return false
  const toks = dropFrontMatter(tokenize(normalise(text)))
  const slides = parseOutline(text)
  if (/^#!/.test(s)) return false // a shell script
  const heads = toks.filter((t): t is Extract<Tok, { k: 'h' }> => t.k === 'h')
  if (heads.length) {
    if (!slides.some((x) => x.title)) return false
    // `# ` is also a code comment: with only level-1 headings, every other
    // line must read as an outline line (a bullet, a quote, notes)
    if (heads.every((h) => h.level === 1)) {
      const other = toks.filter((t): t is Extract<Tok, { k: 'line' }> => t.k === 'line' && !t.fenced && !blank(t.text))
      return other.every((l) => BULLET.test(l.text) || QUOTE.test(l.text) || NOTES.test(l.text))
    }
    return true
  }
  if (toks.some((t) => t.k === 'break')) return slides.length >= 2
  const lines = toks.filter((t): t is Extract<Tok, { k: 'line' }> => t.k === 'line' && !blank(t.text))
  const titles = lines.filter((l) => !/^ /.test(l.text) && !BULLET.test(l.text)).length
  const indented = lines.some((l) => /^ /.test(l.text))
  return titles >= 2 && indented
}

// ---------------------------------------------------------------------------
// build

type Obj = Record<string, unknown>

/**
 * Outline → full slides for this deck. Element ids are the layouts' own;
 * slide ids come from `newId` alone, so a counter makes it deterministic.
 */
export function outlineToSlides(
  outline: OutlineSlide[],
  deck: Pick<BentoDoc, 'size' | 'theme' | 'layouts'>,
  newId: () => string,
): Slide[] {
  if (!outline.length) return []
  outline = outline.flatMap(withinGate)
  const role = (r: string, md: string | undefined): Obj[] => (md && md.trim() ? [{ role: r, md }] : [])
  const compact = {
    compact: true,
    size: deck.size,
    theme: deck.theme,
    ...(deck.layouts ? { layouts: deck.layouts } : {}),
    slides: outline.map((o) => {
      const elements: Obj[] =
        o.kind === 'title' ? [...role('title', o.title), ...role('subtitle', o.subtitle)]
        : o.kind === 'section' ? [...role('title', o.title), ...role('kicker', o.subtitle)]
        : o.kind === 'quote' ? [...role('quote', o.body.join('\n')), ...role('attribution', o.attribution)]
        : [...role('title', o.title), ...role('body', o.body.map(mixedLine).join('\n'))]
      return {
        id: newId(),
        layout: OUTLINE_LAYOUT[o.kind],
        notes: o.notes ?? '',
        ...(o.kind === 'quote' && o.title ? { name: o.title } : {}),
        elements,
      }
    }),
  }
  const { doc } = expandDocWithStats(compact)
  // OUTLINE_LAYOUT names built-ins, and findLayout (compact.ts) prefers a
  // built-in over a deck layout of the same id: every slide here was drawn in
  // the built-ins' fixed colours, so every one is dressed in the deck's theme
  const palette = paletteOf(deck as BentoDoc)
  for (const s of doc.slides) wearTheme(s, deck.theme, palette)
  const { result, dropped } = withDropReport(() => doc.slides.map((s) => sanitizeSlide(s)).filter((s): s is Slide => !!s))
  if (dropped.length) console.info('[bento] outline: fields dropped by the gate', dropped)
  return result
}

/**
 * The built-in layouts are drawn in fixed colours (white ground, #1E2A3A ink,
 * the system face). An outline slide wears the DECK's theme instead: every
 * colour bound to a palette slot (themeRefs, so a later theme change follows)
 * with its literal already resolved, and every face the theme's — headings
 * (title, kicker) in `headingFamily` when the deck has one. The dark section
 * divider takes bg2 / tx2. A ref the layout already carries is replaced, not kept:
 * a built-in that binds its own colours gives the same slide as one that does
 * not, with no literal left behind its ref.
 */
export function wearTheme(slide: Slide, theme: BentoDoc['theme'], palette: Palette) {
  const dark = isDark(slide.background)
  const bind = (holder: { themeRefs?: Record<string, string> }, path: string, ref: string, set: (v: string) => void) => {
    const v = resolveRef(ref, palette)
    if (!v) return
    set(v)
    ;(holder.themeRefs ??= {})[path] = ref
  }
  bind(slide, 'background', dark ? 'bg2' : 'bg1', (v) => { slide.background = v })
  // ink straight from the slot: a lightness shift of a deep ink turns
  // saturated (navy +32% is a bright blue), and an alpha would need the
  // ` /a` ref dance; the hierarchy is size and weight, as it is in the theme
  const ink = dark ? 'tx2' : 'tx1'
  for (const el of slide.elements as Array<SlideElement & { fill?: unknown; color?: unknown }>) {
    if (el.type === 'shape' && typeof el.fill === 'string' && el.fill !== 'transparent') {
      const ref = el.fill.toLowerCase() === '#f3f0ea' ? (dark ? 'bg2' : 'bg1') : 'accent1'
      bind(el, 'fill', ref, (v) => { el.fill = v })
    }
    if (el.type !== 'text') continue
    const role = el.role ?? ''
    const lit = typeof el.color === 'string' ? el.color.toLowerCase() : ''
    const ref = lit === '#f7a600' || role === 'kicker' ? 'accent1' : ink
    bind(el, 'color', ref, (v) => { el.color = v })
    el.fontFamily = (role === 'title' || role === 'kicker') && theme.headingFamily ? theme.headingFamily : theme.fontFamily
  }
}

/** Relative luminance under one half: the built-ins' dark grounds. */
function isDark(c: string | undefined): boolean {
  const m = /^#([0-9a-f]{6})/i.exec(c ?? '')
  if (!m) return false
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
}

/** The untrusted gate DROPS an element whose html passes LIMITS.html (64 KB)
 *  and notes past the same size, so nothing that large may reach it: escaping
 *  grows text up to 6× (`"` → `&quot;`), so a body goes over several slides
 *  (same title and ids, the fit's own continuations) in chunks of at most
 *  BODY_CHARS of markdown (a single longer line breaks at its spaces), a
 *  title-like line past LINE_CHARS is cut at a word with `…` (the whole of it
 *  kept in the notes), and notes are clamped to NOTES_CHARS. */
const BODY_CHARS = 8_000
const LINE_CHARS = 2_000
const NOTES_CHARS = 60_000

const clampNotes = (n: string) => (n.length > NOTES_CHARS ? n.slice(0, NOTES_CHARS - 1) + '…' : n)

function cutLine(s: string | undefined, spill: string[]): string | undefined {
  if (s === undefined || s.length <= LINE_CHARS) return s
  spill.push(s)
  return s.slice(0, LINE_CHARS).replace(/\s+\S*$/, '') + '…'
}

function withinGate(o: OutlineSlide): OutlineSlide[] {
  const spill: string[] = []
  const head: OutlineSlide = { ...o, title: cutLine(o.title, spill) ?? '', subtitle: cutLine(o.subtitle, spill), attribution: cutLine(o.attribution, spill) }
  if (head.subtitle === undefined) delete head.subtitle
  if (head.attribution === undefined) delete head.attribution
  const notes = [o.notes, ...spill].filter(Boolean).join('\n\n')
  if (notes) head.notes = clampNotes(notes)
  const chunks: string[][] = [[]]
  let size = 0
  // a single line longer than a chunk breaks at spaces (or hard, with none)
  const pieces = (l: string): string[] => {
    const out: string[] = []
    while (l.length > BODY_CHARS) {
      const at = l.lastIndexOf(' ', BODY_CHARS)
      const cut = at > BODY_CHARS / 2 ? at : BODY_CHARS
      out.push(l.slice(0, cut)); l = l.slice(cut).trimStart()
    }
    out.push(l)
    return out
  }
  for (const line of o.body.flatMap(pieces)) {
    if (size + line.length + 1 > BODY_CHARS && chunks[chunks.length - 1].length) { chunks.push([]); size = 0 }
    chunks[chunks.length - 1].push(line)
    size += line.length + 1
  }
  if (chunks.length < 2) return [{ ...head, body: chunks[0] }]
  return chunks.map((body, i) => {
    const part: OutlineSlide = { ...head, body }
    if (i) delete part.notes
    return part
  })
}

/** A `> x` line in a mixed body reads as an aside: italic. */
const mixedLine = (s: string) => (QUOTE.test(s) ? `*${s.replace(QUOTE, '').trim()}*` : s)

// ---------------------------------------------------------------------------
// fit

/** px each element overflows its own box by (0 = fits). Injected: the editor
 *  passes measure.ts measureElements; the node rig a fake. */
export type OverflowFn = (els: TextElement[]) => number[]

const FIT_ROLES = new Set(['title', 'subtitle', 'body', 'quote', 'attribution', 'kicker'])
const STEP = 0.92
const fits = (px: number) => px <= 1

const hasText = (el: TextElement) => !!el.html.replace(/<br\s*\/?>/gi, '').replace(/&nbsp;|\u00a0/g, ' ').trim()

/** The smallest size this element may be shrunk to. */
export function fitFloor(el: TextElement): number {
  const f0 = el.fontSize
  return el.role === 'body' || el.role === 'quote' ? Math.max(12, Math.round(0.6 * f0)) : Math.max(14, Math.round(0.7 * f0))
}

/** f0, f0·0.92, f0·0.92², … down to the floor (the floor itself included). */
function ladder(f0: number, floor: number): number[] {
  const out: number[] = []
  for (let f = f0 * STEP; f > floor; f *= STEP) {
    const r = Math.floor(f)
    if (r > floor && r < f0 && !out.includes(r)) out.push(r)
  }
  if (floor < f0) out.push(floor)
  return out
}

const sized = (el: TextElement, fontSize: number): TextElement => ({ ...el, fontSize })

/** Lines either side of the last part's length the split measures first. */
const WINDOW = 3

/** Split a body's html into its lines, dropping blank lines at either end. */
const linesOf = (html: string) => html.split(/<br\s*\/?>/i)
const joinLines = (ls: string[]) => {
  const a = [...ls]
  while (a.length && !a[0].replace(/&nbsp;|\u00a0/g, ' ').trim()) a.shift()
  while (a.length && !a[a.length - 1].replace(/&nbsp;|\u00a0/g, ' ').trim()) a.pop()
  return a.join('<br>')
}

/**
 * The most `<br>` lines a box can possibly hold at this size: every line is
 * at least one line box (the strut), so no prefix longer than this can fit.
 * Bounds the split's measuring to O(lines per slide²) per pass however long
 * the body is — measuring every prefix of the whole remainder was cubic and
 * froze the tab on a long paste.
 */
function maxLinesFor(el: TextElement, size: number): number {
  return Math.max(1, Math.ceil(el.h / (size * Math.max(0.5, el.lineHeight || 1)))) + 2
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' }
/** html → plain text, for the speaker notes. */
export function htmlToPlain(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e: string) => ENTITIES[e]).replace(/\u00a0/g, ' ').trim()
}

/** How many words of text the html holds (tags are not words). */
const wordsIn = (html: string) => html.split(/(<[^>]*>)/).reduce((n, part, i) => n + (i % 2 ? 0 : (part.match(/\S+/g) ?? []).length), 0)

/** The first `n` words of the html, then `…`; tags left open are closed. */
export function truncateHtml(html: string, n: number): string {
  const parts = html.split(/(<[^>]*>)/)
  const open: string[] = []
  let out = ''
  let left = n
  for (let i = 0; i < parts.length && left > 0; i++) {
    const part = parts[i]
    if (i % 2) {
      const m = part.match(/^<(\/)?([a-z][a-z0-9]*)/i)
      if (m && !/^br$/i.test(m[2]) && !part.endsWith('/>')) {
        if (m[1]) { const at = open.lastIndexOf(m[2].toLowerCase()); if (at >= 0) open.splice(at, 1) } else open.push(m[2].toLowerCase())
      }
      out += part
      continue
    }
    const words = part.split(/(\s+)/)
    for (let k = 0; k < words.length && left > 0; k++) {
      out += words[k]
      if (k % 2 === 0 && words[k]) left--
    }
  }
  out = out.replace(/(?:\s|&nbsp;|<br\s*\/?>)+$/i, '')
  return out + '…' + open.reverse().map((t) => `</${t}>`).join('')
}

/**
 * Fit every slide's text to its frames: shrink, then split bodies onto
 * continuation slides placed right after their slide; any other text still
 * too long at its floor (a title, a quote) is cut at a word with `…` and its
 * full text goes to the speaker notes. Pure: `overflow` does all the
 * measuring, in batched calls. Returns new slides; the input is not mutated.
 * `overflowing` counts boxes that still overflow (a single line too long for
 * an empty slide, a body past the continuation cap): the caller says so.
 */
export function fitSlides(
  input: Slide[],
  overflow: OverflowFn,
  newId: () => string,
): { slides: Slide[]; shrunk: number; split: number; truncated: number; overflowing: number } {
  const slides: Slide[] = JSON.parse(JSON.stringify(input))
  let shrunk = 0
  let split = 0
  let truncated = 0
  let overflowing = 0
  const targets: TextElement[] = []
  for (const s of slides) {
    for (const el of s.elements) {
      if (el.type === 'text' && el.role && FIT_ROLES.has(el.role) && hasText(el)) targets.push(el)
    }
  }
  // 1. measure everything once at its layout size
  const first = overflow(targets)
  const over = targets.filter((_, i) => !fits(first[i] ?? 0))
  // 2. shrink: every candidate size of every overflowing element in ONE call.
  //    A body with more lines than the box can hold even at its floor skips
  //    straight to the split (measuring its whole length at every size would
  //    be wasted work on a long paste).
  const tooLong: Array<{ el: TextElement; f0: number }> = []
  const tooLongOther: TextElement[] = []
  const hopeless = (el: TextElement) => el.role === 'body' && linesOf(el.html).length > maxLinesFor(el, fitFloor(el))
  const plan = over.filter((el) => !hopeless(el)).map((el) => ({ el, sizes: ladder(el.fontSize, fitFloor(el)) }))
  for (const el of over) {
    if (!hopeless(el)) continue
    tooLong.push({ el, f0: el.fontSize })
    el.fontSize = fitFloor(el)
    shrunk++
  }
  const flat = plan.flatMap((p) => p.sizes.map((f) => sized(p.el, f)))
  const res = flat.length ? overflow(flat) : []
  let k = 0
  for (const p of plan) {
    const r = res.slice(k, k + p.sizes.length)
    k += p.sizes.length
    const f0 = p.el.fontSize
    const idx = r.findIndex((v) => fits(v ?? 0)) // sizes descend: the first that fits is the largest
    if (idx >= 0) { p.el.fontSize = p.sizes[idx]; shrunk++; continue }
    p.el.fontSize = fitFloor(p.el)
    shrunk++
    if (p.el.role === 'body') tooLong.push({ el: p.el, f0 })
    else tooLongOther.push(p.el)
  }
  const slideOf = (el: TextElement) => slides.find((s) => s.elements.includes(el))!
  // 3. cut: a title (or quote, subtitle…) too long at its floor keeps the most
  //    words that fit, then `…`; the full text goes to the speaker notes so
  //    nothing is lost. A binary search on the word count, every pending
  //    element's probe in one call per round.
  if (tooLongOther.length) {
    const st = tooLongOther.map((el) => ({ el, html: el.html, lo: 0, hi: wordsIn(el.html) - 1 }))
    for (;;) {
      const live = st.filter((x) => x.lo < x.hi)
      if (!live.length) break
      const mids = live.map((x) => Math.ceil((x.lo + x.hi) / 2))
      const r = overflow(live.map((x, i) => ({ ...x.el, html: truncateHtml(x.html, mids[i]) })))
      live.forEach((x, i) => { if (fits(r[i] ?? 0)) x.lo = mids[i]; else x.hi = mids[i] - 1 })
    }
    for (const x of st) {
      x.el.html = truncateHtml(x.html, Math.max(1, x.lo))
      if (x.lo < 1) overflowing++ // not even one word fits
      const s = slideOf(x.el)
      s.notes = clampNotes([s.notes, htmlToPlain(x.html)].filter((n) => n && n.trim()).join('\n\n'))
      truncated++
    }
  }
  if (!tooLong.length) return { slides, shrunk, split, truncated, overflowing }
  // 4. split: a body still too long at the floor goes over several slides at
  //    a size a little above the floor, so a continuation reads as the same
  //    slide; each continuation is a clone of the fitted slide (same title,
  //    same element ids, so it morphs), placed right after it.
  const after = new Map<Slide, Slide[]>()
  for (const { el, f0 } of tooLong) {
    const slide = slideOf(el)
    const size = Math.max(fitFloor(el), Math.round(0.8 * f0))
    const conts: Slide[] = []
    let cur: TextElement = el
    let curSlide = slide
    let rest = linesOf(el.html)
    let lastKeep = 0
    for (let n = 0; ; n++) {
      cur.fontSize = size
      if (n === 0 && rest.length < 2) {
        // one line, too long at its floor even on an empty slide: it stays at
        // the floor (sentence splitting is phase 2)
        cur.fontSize = fitFloor(el)
        overflowing++
        break
      }
      if (n >= OUTLINE_LIMITS.splitsPerSlide) {
        // past the cap: the rest stays on this slide and overflows; the
        // caller tells the user (validate() flags the box too)
        cur.html = joinLines(rest)
        overflowing++
        console.info('[bento] outline: a body reached the continuation cap; the rest overflows its last slide')
        break
      }
      // keep the longest prefix that fits (at least one line). The last
      // part's line count is the guess: measure a narrow window around it,
      // and only when the answer is not inside the window every prefix that
      // could possibly fit — one call either way, almost always.
      const cand = Math.min(rest.length, maxLinesFor(cur, size))
      const measure = (lo: number, hi: number) => {
        const r = overflow(Array.from({ length: hi - lo + 1 }, (_, i) => sized({ ...cur, html: joinLines(rest.slice(0, lo + i)) }, size)))
        let best = 0
        for (let i = r.length - 1; i >= 0; i--) if (fits(r[i] ?? 0)) { best = lo + i; break }
        return { best, firstFits: fits(r[0] ?? 0), lastFits: fits(r[r.length - 1] ?? 0) }
      }
      let keep = -1
      if (lastKeep > 0) {
        const hi = Math.min(cand, lastKeep + WINDOW), lo = Math.max(1, Math.min(hi, lastKeep - WINDOW))
        const w = measure(lo, hi)
        // trusted when it brackets the answer: the low end fits (or is line 1)
        // and the high end does not (or is as far as anything could fit)
        if ((w.firstFits || lo === 1) && (!w.lastFits || hi === cand)) keep = w.best
      }
      if (keep < 0) keep = measure(1, cand).best
      if (keep === 0) { keep = 1; overflowing++ } // one line too long even here: it stays, at this size
      if (keep >= rest.length) { cur.html = joinLines(rest); break }
      lastKeep = keep
      cur.html = joinLines(rest.slice(0, keep))
      rest = rest.slice(keep)
      // a continuation starting on blank lines starts on the next real one
      while (rest.length && !rest[0].replace(/&nbsp;|\u00a0/g, ' ').trim()) rest.shift()
      if (!rest.length) break
      const clone: Slide = JSON.parse(JSON.stringify(curSlide))
      clone.id = newId()
      clone.notes = ''
      delete clone.name
      const body = clone.elements.find((e) => e.id === el.id) as TextElement
      body.html = joinLines(rest)
      conts.push(clone)
      split++
      cur = body
      curSlide = clone
    }
    after.set(slide, conts)
  }
  const out: Slide[] = []
  for (const s of slides) out.push(s, ...(after.get(s) ?? []))
  return { slides: out, shrunk, split, truncated, overflowing }
}
