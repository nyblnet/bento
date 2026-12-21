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
 *     spaces, `+ ` / `• ` bullets are `- `.
 *   - ``` fences first: lines between a fence pair are body text, verbatim —
 *     a `# heading`, `---` or `Notes:` inside one is literal. A fence that is
 *     never closed is not a fence.
 *   - Headings `#`…`######`. H = the shallowest level used. When level H+1
 *     also appears, an H heading is the TITLE slide when nothing precedes
 *     it and a SECTION divider otherwise, and H+1 is a CONTENT slide; with no
 *     H+1, every H heading is content. Deeper headings are bold body lines.
 *   - `---`, `***` or `___` alone on a line ends a slide. A block without a
 *     heading takes its first line as the title.
 *   - No headings and no separators = OUTLINE mode (PowerPoint's "Outline
 *     view" copy): unindented lines are titles, indented or bulleted lines
 *     are bullets, two levels deep at most.
 *   - A title or section slide's first body line is its subtitle (kicker);
 *     any further lines go to the speaker notes, so nothing is lost.
 *   - `Notes:` / `Speaker notes:` / `???` starts the speaker notes, which run
 *     to the end of the slide and are plain text.
 *   - A body that is only `> ` lines (optionally ending `— Name`) is a QUOTE
 *     slide; its heading becomes the slide's name. In a mixed body a `> x`
 *     line is italic.
 *   - A line that is only a Markdown image is left out (nothing is ever
 *     fetched) and reported to the console.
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
 * needs up to 20. A single line too long for an empty slide at the floor
 * stays at the floor — the known limit (sentence splitting is phase 2).
 * Sizes are ordinary `fontSize` values: there is no autofit flag, and the
 * format does not change.
 */

import { expandDocWithStats } from './compact.ts'
import { sanitizeSlide, withDropReport } from './untrusted.ts'
import type { BentoDoc, Slide, TextElement } from './model.ts'

export const OUTLINE_LIMITS = { chars: 200_000, slides: 300, splitsPerSlide: 20 }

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
const NOTES = /^\s*(?:(?:speaker\s+)?notes?:\s*|\?\?\?\s*$)/i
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
    if (BREAK.test(raw)) { out.push({ k: 'break' }); return }
    // `+ ` and pasted bullet glyphs are the same bullet as `- `
    out.push({ k: 'line', text: raw.replace(/^(\s*)(?:\+|•|◦|▪|‣|–)\s+/, '$1- '), fenced: false })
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
  if (toks.some((t) => t.k === 'h')) return slides.length >= 1 && slides.some((x) => x.title)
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
  const { result, dropped } = withDropReport(() => doc.slides.map((s) => sanitizeSlide(s)).filter((s): s is Slide => !!s))
  if (dropped.length) console.info('[bento] outline: fields dropped by the gate', dropped)
  return result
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

/** Split a body's html into its lines, dropping blank lines at either end. */
const linesOf = (html: string) => html.split(/<br\s*\/?>/i)
const joinLines = (ls: string[]) => {
  const a = [...ls]
  while (a.length && !a[0].replace(/&nbsp;|\u00a0/g, ' ').trim()) a.shift()
  while (a.length && !a[a.length - 1].replace(/&nbsp;|\u00a0/g, ' ').trim()) a.pop()
  return a.join('<br>')
}

/**
 * Fit every slide's text to its frames: shrink, then split bodies onto
 * continuation slides placed right after their slide. Pure: `overflow` does
 * all the measuring, in a few batched calls. Returns new slides; the input is
 * not mutated.
 */
export function fitSlides(
  input: Slide[],
  overflow: OverflowFn,
  newId: () => string,
): { slides: Slide[]; shrunk: number; split: number } {
  const slides: Slide[] = JSON.parse(JSON.stringify(input))
  let shrunk = 0
  let split = 0
  const targets: TextElement[] = []
  for (const s of slides) {
    for (const el of s.elements) {
      if (el.type === 'text' && el.role && FIT_ROLES.has(el.role) && hasText(el)) targets.push(el)
    }
  }
  // 1. measure everything once at its layout size
  const first = overflow(targets)
  const over = targets.filter((_, i) => !fits(first[i] ?? 0))
  // 2. shrink: every candidate size of every overflowing element in ONE call
  const plan = over.map((el) => ({ el, sizes: ladder(el.fontSize, fitFloor(el)) }))
  const flat = plan.flatMap((p) => p.sizes.map((f) => sized(p.el, f)))
  const res = overflow(flat)
  let k = 0
  const tooLong: Array<{ el: TextElement; f0: number }> = []
  for (const p of plan) {
    const r = res.slice(k, k + p.sizes.length)
    k += p.sizes.length
    const f0 = p.el.fontSize
    const idx = r.findIndex((v) => fits(v ?? 0)) // sizes descend: the first that fits is the largest
    if (idx >= 0) { p.el.fontSize = p.sizes[idx]; shrunk++; continue }
    p.el.fontSize = fitFloor(p.el)
    shrunk++
    if (p.el.role === 'body') tooLong.push({ el: p.el, f0 })
  }
  if (!tooLong.length) return { slides, shrunk, split }
  // 3. split: a body still too long at the floor goes over several slides at
  //    a size a little above the floor, so a continuation reads as the same
  //    slide; each continuation is a clone of the fitted slide (same title,
  //    same element ids, so it morphs), placed right after it.
  const after = new Map<Slide, Slide[]>()
  for (const { el, f0 } of tooLong) {
    const slide = slides.find((s) => s.elements.includes(el))!
    const size = Math.max(fitFloor(el), Math.round(0.8 * f0))
    const conts: Slide[] = []
    let cur: TextElement = el
    let curSlide = slide
    let rest = linesOf(el.html)
    for (let n = 0; ; n++) {
      cur.fontSize = size
      if (n >= OUTLINE_LIMITS.splitsPerSlide || rest.length < 2) { cur.html = joinLines(rest); break }
      // every prefix in one call; keep the longest that fits (at least one line)
      const prefixes = rest.map((_, i) => sized({ ...cur, html: joinLines(rest.slice(0, i + 1)) }, size))
      const r = overflow(prefixes)
      let keep = 1
      for (let i = r.length - 1; i >= 0; i--) if (fits(r[i] ?? 0)) { keep = i + 1; break }
      if (keep >= rest.length) { cur.html = joinLines(rest); break }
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
  return { slides: out, shrunk, split }
}
