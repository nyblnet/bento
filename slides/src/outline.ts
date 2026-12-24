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
 *   - ``` fences first: the lines between a fence pair are one CODE block,
 *     verbatim — a `# heading`, `---` or `Notes:` inside one is literal, and
 *     the info string names the language (codefence.ts codeLanguage; an
 *     unknown one is plain monospace). ```` ```math ```` is maths. A fence
 *     that is never closed is not a fence.
 *   - Maths: `$$` alone on a line up to the next `$$` alone on a line (no
 *     blank line between; closed pairs only), or a line that is only
 *     `$$…$$`, is one MATHS block. A formula past 2 000 characters is a code
 *     block (lang latex) instead, so nothing is lost.
 *   - A GFM pipe table (a header row, a `|:--|--:|` separator, then rows) is
 *     a TABLE block; separator colons align the columns, `\|` is a pipe, a
 *     short row is padded and a long one's extra cells join its last. Past 12
 *     columns it is a code block of the raw lines; with no separator row it
 *     stays text.
 *   - A Markdown image alone on a line: an embedded `data:image/*` one is an
 *     IMAGE block with its alt text (at most 40 per paste, each at most
 *     MEDIA_EMBED_BUDGET; such lines are swapped for tokens before the
 *     character cap, so a big picture never truncates the text after it).
 *     A linked one (http, relative) is NEVER fetched and makes no element:
 *     `alt <url>` goes to the speaker notes, one line each. Anything else
 *     (a malformed or non-image data URI) is left out and reported to the
 *     console. An image inside a sentence stays text.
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
 *   - Blocks (code, maths, table, image) work in outline mode too: they
 *     attach to the title above them.
 *   - ONE BLOCK PER SLIDE. A body `text A, block 1, text B, block 2, text C`
 *     becomes [text A + block 1], [text B + block 2 + text C]: the slides
 *     share the title, the first keeps the notes. A block under a title or
 *     section heading goes on a follow-on content slide with that title.
 *   - Caps: 200 000 characters, 300 slides.
 *
 * BUILD. Each slide becomes a compact slide (`layout` + `role` + `md`,
 * compact.ts) and goes through expandDocWithStats — the agents' authoring
 * path — so element ids are the layout's own (`ltc-title`, `ltc-body`…) and
 * every slide on one layout morphs into the next. A block is NOT laid out
 * by compact.ts (its layOut stacks text donors only): `placeBlock` adds it to
 * the expanded slide as a real Code, Text (`$$…$$` maths, rendered at render
 * time: there is no maths type), Table or Image element with a FIXED id
 * (`ol-code`, `ol-math`, `ol-table`, `ol-image` — not layout ids, so Apply
 * layout keeps them as content, and one per slide, so they are unique), in
 * the body's frame: beside the text (code, a narrow table, an image) or
 * below it (maths, a wide table), or the whole frame when there is no text.
 * Long code (24 lines / 8 000 characters) and long tables (12 rows, header
 * repeated) are pre-chunked onto slides of their own; consecutive code
 * slides share `ol-code`, so their tokens morph. Then the untrusted gate,
 * as for any foreign slide. Slide ids come only from the caller's `newId`.
 * Embedded pictures stay `data:` until `internOutlineImages` moves them into
 * doc.assets, INSIDE the caller's one commit.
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
 * Blocks are fitted first, by `fitRich` (its measurer injected too): code and
 * maths shrink down the same ladder until they fit on BOTH axes (code never
 * wraps, display maths neither), to half their size at most; a table takes the
 * largest size whose rows fit and its box shrinks to those rows. A block is
 * never split or cut; one still too big at its floor is counted in
 * `overflowing`. fitRich runs before fitSlides, so a body continuation clones
 * the already-fitted block.
 * Sizes are ordinary `fontSize` values: there is no autofit flag, and the
 * format does not change.
 */

import { expandDocWithStats } from './compact.ts'
import { sanitizeSlide, withDropReport } from './untrusted.ts'
import { paletteOf, resolveRef, type Palette } from './palette.ts'
import { codeLanguage } from './editor/codefence.ts'
import { markdownToHtml } from './editor/markdown.ts'
import {
  defaultCode, defaultImage, defaultTable, defaultText, internAsset, isLightBg, readableInk, tableStyleFor,
  MEDIA_EMBED_BUDGET,
} from './model.ts'
import type { BentoDoc, CodeElement, ImageElement, Slide, SlideElement, TableCell, TableElement, TextElement } from './model.ts'

export const OUTLINE_LIMITS = { chars: 200_000, slides: 300, splitsPerSlide: 60, images: 40 }

export type OutlineKind = 'title' | 'section' | 'content' | 'quote'

/** A rich block: what becomes a real element rather than body text. */
export type OutlineBlock =
  | { k: 'code'; text: string; lang?: string }
  | { k: 'math'; tex: string }
  | { k: 'table'; header: string[]; rows: string[][]; align: Array<'left' | 'center' | 'right' | undefined> }
  /** src is a `data:image/*` URI, always (a linked picture is never a block) */
  | { k: 'image'; src: string; alt: string }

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
  /** content only: the rich blocks, in order; `before` = how many `body`
   *  lines precede the block */
  blocks?: Array<OutlineBlock & { before: number }>
  /** how many linked (never fetched) pictures went to the notes */
  linkedImages?: number
  /** how many embedded pictures were left out (unreadable, too large, or
   *  past OUTLINE_LIMITS.images); the caller says so */
  droppedImages?: number
}

/** The fixed element ids of the blocks (one block per slide, so unique). */
export const OL_IDS = { code: 'ol-code', math: 'ol-math', table: 'ol-table', image: 'ol-image' } as const

/** The built-in layout each kind is laid onto. */
export const OUTLINE_LAYOUT: Record<OutlineKind, string> = {
  title: 'layout-title',
  section: 'layout-section',
  content: 'layout-title-content',
  quote: 'layout-quote',
}

// ---------------------------------------------------------------------------
// parse

type Line = { text: string; fenced: boolean; fence?: 'code' | 'math'; edge?: 'open' | 'close' | 'one'; info?: string }
type Tok =
  | { k: 'h'; level: number; text: string }
  | { k: 'break' }
  | ({ k: 'line' } & Line)

const FENCE = /^\s{0,3}```/
const FENCE_INFO = /^(\s{0,3})```\s*([\w+#.-]*)/
const MATH_FENCE = /^\s{0,3}\$\$\s*$/
const MATH_ONE = /^\s{0,3}\$\$((?:(?!\$\$).)+)\$\$\s*$/
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const BREAK = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const SETEXT1 = /^\s{0,3}={3,}\s*$/
const NOTES = /^\s*(?:(?:speaker\s+)?notes:\s*|\?\?\?\s*$)/i
const IMAGE_ONLY = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/
const IMAGE_PARTS = /^\s*!\[([^\]]*)\]\(\s*([^)\s]*)(?:\s+"[^"]*")?\s*\)\s*$/
const QUOTE = /^\s*>\s?/
const ATTRIBUTION = /^\s*(?:—|–|--)\s*/
const BULLET = /^(\s*)[-*]\s+/
/** a GFM table separator row: `|:--|--:|:-:|` (at least one pipe) */
const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
/** an embedded picture alone on a line */
const DATA_IMAGE = /^[ \t]*!\[([^\]\n]*)\]\((data:image\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*,[^)\s]+)\)[ \t]*$/gim
/** the token a data URI is parked under while the text is parsed (U+E001 is
 *  private use: no pasted text means anything by it) */
const DATA_TOKEN = /\uE001(\d+)\uE001/g
const MAX_COLUMNS = 12
const MATH_CHARS = 2_000
const ALT_CHARS = 1_000

interface Prepared { toks: Tok[]; uris: string[]; ok: boolean[] }

/**
 * Park every embedded picture that is alone on a line under a short token,
 * BEFORE the character cap: a photo is easily 300 000 characters, and cutting
 * the text there would lose everything after it. At most
 * OUTLINE_LIMITS.images of them become pictures, each at most
 * MEDIA_EMBED_BUDGET bytes; the rest are left out (`ok` false), but the token
 * still restores verbatim wherever the line is text (inside a code fence).
 */
function extractDataImages(text: string): { text: string; uris: string[]; ok: boolean[] } {
  const uris: string[] = []
  const ok: boolean[] = []
  let good = 0
  // a literal parking character in the paste would restore as a picture's
  // URI: it means nothing to anyone, so it goes, like the zero-width spaces
  const out = text.replace(/\uE001/g, '').replace(DATA_IMAGE, (_m, alt: string, uri: string) => {
    const comma = uri.indexOf(',')
    const payload = uri.length - comma - 1
    const b64 = /;base64,/i.test(uri.slice(0, comma + 1))
    const bytes = b64 ? Math.floor(payload * 3 / 4) : payload
    const fine = bytes <= MEDIA_EMBED_BUDGET && good < OUTLINE_LIMITS.images && decodes(uri.slice(comma + 1), b64)
    if (fine) good++
    ok.push(fine)
    return `![${alt}](\uE001${uris.push(uri) - 1}\uE001)`
  })
  return { text: out, uris, ok }
}

/**
 * Whether a data URI's payload decodes. A truncated copy of a Markdown file
 * is enough to make one that does not, and a picture whose bytes cannot be
 * read must never reach doc.assets: everything downstream (the blob offload
 * pass over ALL assets) decodes it and would throw on every edit.
 */
export function decodes(payload: string, base64: boolean): boolean {
  if (!payload) return false
  if (base64) {
    // atob is lenient about whitespace and missing padding; the asset path is
    // not, so ask for canonical base64 only
    if (payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) return false
    try { atob(payload.slice(0, 4096)); atob(payload.slice(-4)); return true } catch { return false }
  }
  try { decodeURIComponent(payload); return true } catch { return false }
}

function prepare(text: string): Prepared {
  const x = extractDataImages(text)
  return { toks: dropFrontMatter(tokenize(normalise(x.text))), uris: x.uris, ok: x.ok }
}

function normalise(text: string): string[] {
  return text.slice(0, OUTLINE_LIMITS.chars)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B\uFEFF]/g, '')
    .replace(/\t/g, '  ')
    .split('\n')
}

/** Line → token, fences first. Only a fence that closes is a fence; then
 *  `$$` maths, the same way (closed, and never across a blank line). */
function tokenize(lines: string[]): Tok[] {
  const fenceOpen = new Set<number>()
  for (let i = 0, open = -1; i < lines.length; i++) {
    if (!FENCE.test(lines[i])) continue
    if (open < 0) open = i
    else { fenceOpen.add(open); fenceOpen.add(i); open = -1 }
  }
  // code-fenced line indices, so the maths pass never reaches inside one
  const inCode = new Set<number>()
  for (let i = 0, on = false; i < lines.length; i++) {
    if (fenceOpen.has(i)) { inCode.add(i); on = !on; continue }
    if (on) inCode.add(i)
  }
  const math = new Map<number, 'open' | 'close' | 'one' | 'in'>()
  for (let i = 0, open = -1; i < lines.length; i++) {
    if (inCode.has(i) || blank(lines[i])) { open = -1; continue }
    if (MATH_FENCE.test(lines[i])) {
      if (open < 0) open = i
      else {
        math.set(open, 'open'); math.set(i, 'close')
        for (let k = open + 1; k < i; k++) math.set(k, 'in')
        open = -1
      }
      continue
    }
    if (open < 0 && MATH_ONE.test(lines[i])) math.set(i, 'one')
  }
  const out: Tok[] = []
  let inFence = false
  let kind: 'code' | 'math' = 'code'
  lines.forEach((raw, i) => {
    if (fenceOpen.has(i)) {
      if (!inFence) {
        const m = raw.match(FENCE_INFO)
        const info = m ? m[2] : ''
        kind = info.toLowerCase() === 'math' ? 'math' : 'code'
        out.push({ k: 'line', text: raw, fenced: true, fence: kind, edge: 'open', info })
      } else out.push({ k: 'line', text: raw, fenced: true, fence: kind, edge: 'close' })
      inFence = !inFence
      return
    }
    if (inFence) { out.push({ k: 'line', text: raw, fenced: true, fence: kind }); return }
    const mk = math.get(i)
    if (mk) { out.push({ k: 'line', text: raw, fenced: true, fence: 'math', ...(mk === 'in' ? {} : { edge: mk }) }); return }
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

interface Block { title: string | null; kind: OutlineKind; lines: Line[] }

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

/** One table row's cells: outer pipes off, split on unescaped `|`, `\|` a pipe. */
function cellsOf(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}

const isTableLine = (l: Line | undefined) => !!l && !l.fenced && !blank(l.text) && l.text.includes('|')

/** What a run of lines starting at `i` is, when it is a block. */
type Found =
  | { block: OutlineBlock; next: number }
  | { linked: string; next: number }
  | { dropped: true; next: number; picture?: true }

/**
 * The block starting at line `i`, if one does: a closed code or maths fence,
 * a one-line `$$…$$`, a pipe table, or a picture alone on a line. `uris`/`ok`
 * resolve the parked data URIs.
 */
function blockAt(lines: Line[], i: number, p: Prepared): Found | null {
  const l = lines[i]
  if (l.fenced && l.fence && (l.edge === 'open' || l.edge === 'one')) {
    if (l.edge === 'one') {
      const tex = l.text.match(MATH_ONE)?.[1].trim() ?? ''
      return tex ? { block: mathBlock([tex]), next: i + 1 } : { dropped: true, next: i + 1 }
    }
    let j = i + 1
    while (j < lines.length && lines[j].edge !== 'close') j++
    // code keeps its lines verbatim, less the opener's own indent (an
    // indented fence in a bulleted outline)
    const indent = (l.text.match(/^ */)?.[0].length ?? 0)
    const inner = lines.slice(i + 1, j).map((x) => x.text.replace(new RegExp(`^ {0,${indent}}`), ''))
    const next = Math.min(lines.length, j + 1)
    if (l.fence === 'math') {
      const tex = inner.map((x) => x.trim()).filter(Boolean)
      return tex.length ? { block: mathBlock(tex), next } : { dropped: true, next }
    }
    if (!inner.some((x) => !blank(x))) return { dropped: true, next }
    const lang = codeLanguage(l.info ?? '')
    return { block: { k: 'code', text: inner.join('\n'), ...(lang ? { lang } : {}) }, next }
  }
  if (l.fenced) return null
  // a pipe table: header, separator, rows
  const sep = lines[i + 1]
  if (isTableLine(l) && sep && isTableLine(sep) && SEP.test(sep.text)) {
    const header = cellsOf(l.text)
    const seps = cellsOf(sep.text)
    if (header.length === seps.length) {
      let j = i + 2
      while (j < lines.length && isTableLine(lines[j])) j++
      if (header.length > MAX_COLUMNS) {
        return { block: { k: 'code', text: lines.slice(i, j).map((x) => x.text).join('\n') }, next: j }
      }
      const n = header.length
      const align = seps.map((c) => {
        const left = c.startsWith(':'), right = c.endsWith(':')
        return left && right ? 'center' as const : right ? 'right' as const : left ? 'left' as const : undefined
      })
      const rows = lines.slice(i + 2, j).map((x) => {
        const c = cellsOf(x.text)
        // a ragged row is padded; extra cells join the last one, nothing lost
        if (c.length > n) return [...c.slice(0, n - 1), c.slice(n - 1).join(' | ')]
        while (c.length < n) c.push('')
        return c
      })
      return { block: { k: 'table', header, rows, align }, next: j }
    }
  }
  if (IMAGE_ONLY.test(l.text)) {
    const m = l.text.match(IMAGE_PARTS)
    const alt = (m?.[1] ?? '').trim()
    const src = m?.[2] ?? ''
    const tok = /^\uE001(\d+)\uE001$/.exec(src)
    if (tok) {
      const n = Number(tok[1])
      if (p.ok[n]) return { block: { k: 'image', src: p.uris[n], alt: alt.slice(0, ALT_CHARS) }, next: i + 1 }
      // too large, unreadable, or past the per-paste limit: the caller counts
      // it (the toast says so) and logs it once
      return { dropped: true, picture: true, next: i + 1 }
    }
    if (m && src && !/^data:/i.test(src)) return { linked: alt ? `${alt} <${src}>` : `<${src}>`, next: i + 1 }
    return { dropped: true, picture: true, next: i + 1 }
  }
  return null
}

/** A picture line that makes no picture: logged once (the toast counts it). */
function logDropped(l: Line): void {
  console.info('[bento] outline: a picture was left out (unreadable, over the size budget, or past the limit of', OUTLINE_LIMITS.images, 'per paste) —', l.text.trim().replace(/\uE001/g, '').slice(0, 120))
}

/** TeX lines → a maths block; past MATH_CHARS a latex code block (lossless). */
function mathBlock(tex: string[]): OutlineBlock {
  const joined = tex.join(' ')
  return joined.length > MATH_CHARS ? { k: 'code', text: tex.join('\n'), lang: 'latex' } : { k: 'math', tex: joined }
}

/** PowerPoint outline: titles flush left, bullets indented or marked. */
function outlineMode(toks: Line[], p: Prepared): OutlineSlide[] {
  const out: OutlineSlide[] = []
  let cur: OutlineSlide | null = null
  const ensure = () => { if (!cur) { cur = { kind: 'content', title: '', body: [] }; out.push(cur) } return cur }
  for (let i = 0; i < toks.length; i++) {
    const { text } = toks[i]
    if (blank(text) && !toks[i].fenced) continue
    const found = blockAt(toks, i, p)
    if (found) {
      const line = toks[i]
      i = found.next - 1
      if ('dropped' in found) {
        if (found.picture) { const c = ensure(); c.droppedImages = (c.droppedImages ?? 0) + 1; logDropped(line) }
        continue
      }
      const c = ensure()
      if ('linked' in found) {
        c.notes = [c.notes, found.linked].filter(Boolean).join('\n')
        c.linkedImages = (c.linkedImages ?? 0) + 1
        continue
      }
      ;(c.blocks ??= []).push({ ...found.block, before: c.body.length })
      continue
    }
    if (toks[i].fenced) continue // an empty fence
    const indent = text.match(/^ */)![0].length
    const marked = BULLET.test(text)
    if (!indent && !marked) { cur = { kind: 'content', title: text.trim(), body: [] }; out.push(cur); continue }
    const depth = marked ? 1 + Math.floor(indent / 2) : Math.max(1, Math.floor(indent / 2))
    const item = text.trim().replace(/^[-*]\s+/, '')
    ensure().body.push(depth >= 2 ? `  - ${item}` : `- ${item}`)
  }
  return out
}

/** Marks where a block sat in the body while blank lines are tidied. */
const SENTINEL = /^\u0000B(\d+)$/

/** Finish one block: notes, rich blocks, quotes, subtitles. A title or
 *  section with blocks gives a follow-on content slide for them. */
function finish(b: Block, p: Prepared): OutlineSlide[] {
  let lines = b.lines
  let title = b.title
  // a block with no heading: its first line is the title (unless it opens a
  // quote, notes or a block)
  if (title === null) {
    const first = lines.findIndex((l) => !blank(l.text))
    if (first < 0) return []
    const l = lines[first]
    if (!l.fenced && !QUOTE.test(l.text) && !NOTES.test(l.text) && !IMAGE_ONLY.test(l.text) && !blockAt(lines, first, p)) {
      title = asTitle(l.text)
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
  const blocks: OutlineBlock[] = []
  const linked: string[] = []
  let droppedImages = 0
  for (let i = 0; i < lines.length; i++) {
    const found = blockAt(lines, i, p)
    if (found) {
      if ('dropped' in found && found.picture) { droppedImages++; logDropped(lines[i]) }
      i = found.next - 1
      if ('linked' in found) linked.push(found.linked)
      else if ('block' in found) body.push(`\u0000B${blocks.push(found.block) - 1}`)
      continue
    }
    const l = lines[i]
    if (l.fenced) { body.push(l.text); continue }
    body.push(l.text.trimEnd())
  }
  // trim blank lines at both ends; collapse runs of blanks to one; note where
  // each block sat (a sentinel is not a line)
  const tidy: string[] = []
  const at: number[] = []
  for (const s of body) {
    const m = SENTINEL.exec(s)
    if (m) { at[Number(m[1])] = tidy.length; continue }
    if (!(blank(s) && (!tidy.length || blank(tidy[tidy.length - 1])))) tidy.push(s)
  }
  while (tidy.length && blank(tidy[tidy.length - 1])) tidy.pop()
  const placed = blocks.map((blk, i) => ({ ...blk, before: Math.min(at[i], tidy.length) }))
  const noteText = () => [notes.join('\n').trim(), ...linked].filter(Boolean).join('\n')
  const extra = { ...(linked.length ? { linkedImages: linked.length } : {}), ...(droppedImages ? { droppedImages } : {}) }
  if (b.kind === 'title' || b.kind === 'section') {
    const [sub, ...rest] = tidy
    const more = rest.join('\n').trim()
    const n = [more, noteText()].filter(Boolean).join('\n\n')
    const head: OutlineSlide = { kind: b.kind, title, body: [], ...(sub ? { subtitle: sub.replace(/^[-*]\s+/, '').trim() } : {}), ...(n ? { notes: n } : {}), ...extra }
    if (!placed.length) return [head]
    return [head, { kind: 'content', title, body: [], blocks: placed.map((x) => ({ ...x, before: 0 })) }]
  }
  const real = tidy.filter((s) => !blank(s))
  // a quote slide: every line a `> ` line, an optional attribution last
  if (real.length && !placed.length && lines.every((l) => !l.fenced)) {
    let attr: string | undefined
    let qs = real
    const last = qs[qs.length - 1].replace(QUOTE, '')
    if (ATTRIBUTION.test(last) && qs.length > 1) { attr = '— ' + last.replace(ATTRIBUTION, '').trim(); qs = qs.slice(0, -1) }
    if (qs.every((s) => QUOTE.test(s))) {
      const n = noteText()
      return [{
        kind: 'quote', title, body: qs.map((s) => s.replace(QUOTE, '')),
        ...(attr ? { attribution: attr } : {}), ...(n ? { notes: n } : {}), ...extra,
      }]
    }
  }
  const n = noteText()
  return [{ kind: 'content', title, body: tidy, ...(n ? { notes: n } : {}), ...(placed.length ? { blocks: placed } : {}), ...extra }]
}

/** Put the parked data URIs back into every string that leaves the parser. */
function restore(slides: OutlineSlide[], p: Prepared): OutlineSlide[] {
  if (!p.uris.length) return slides
  const r = (s: string) => s.replace(DATA_TOKEN, (m, n: string) => p.uris[Number(n)] ?? m)
  return slides.map((o) => {
    const x: OutlineSlide = { ...o, title: r(o.title), body: o.body.map(r) }
    if (o.subtitle !== undefined) x.subtitle = r(o.subtitle)
    if (o.attribution !== undefined) x.attribution = r(o.attribution)
    if (o.notes !== undefined) x.notes = r(o.notes)
    if (o.blocks) x.blocks = o.blocks.map((b) => (b.k === 'code' ? { ...b, text: r(b.text) } : b))
    return x
  })
}

/** Text → slides. Deterministic; never throws; [] for nothing usable. */
export function parseOutline(text: string): OutlineSlide[] {
  if (typeof text !== 'string' || !text.trim()) return []
  const p = prepare(text)
  const toks = p.toks
  const heads = toks.filter((t): t is Extract<Tok, { k: 'h' }> => t.k === 'h')
  const breaks = toks.some((t) => t.k === 'break')
  if (!heads.length && !breaks) {
    return restore(outlineMode(toks as Line[], p).slice(0, OUTLINE_LIMITS.slides), p)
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
    cur!.lines.push({ text: t.text, fenced: t.fenced, fence: t.fence, edge: t.edge, info: t.info })
  }
  const out: OutlineSlide[] = []
  for (const b of blocks) {
    if (out.length >= OUTLINE_LIMITS.slides) break
    out.push(...finish(b, p))
  }
  return restore(out.slice(0, OUTLINE_LIMITS.slides), p)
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
  const toks = prepare(text).toks
  const slides = parseOutline(text)
  if (/^#!/.test(s)) return false // a shell script
  const heads = toks.filter((t): t is Extract<Tok, { k: 'h' }> => t.k === 'h')
  if (heads.length) {
    if (!slides.some((x) => x.title)) return false
    // `# ` is also a code comment: with only level-1 headings, every other
    // line must read as an outline line (a bullet, a quote, notes, a picture,
    // a pipe table that has its separator row)
    if (heads.every((h) => h.level === 1)) {
      const other = toks.filter((t): t is Extract<Tok, { k: 'line' }> => t.k === 'line' && !t.fenced && !blank(t.text))
      const table = other.some((l) => l.text.includes('|') && SEP.test(l.text))
      return other.every((l) => BULLET.test(l.text) || QUOTE.test(l.text) || NOTES.test(l.text) || IMAGE_ONLY.test(l.text)
        || (table && l.text.includes('|')))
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
  const segs: Seg[] = outline.flatMap(segment).flatMap(withinGate)
  const role = (r: string, md: string | undefined): Obj[] => (md && md.trim() ? [{ role: r, md }] : [])
  const compact = {
    compact: true,
    size: deck.size,
    theme: deck.theme,
    ...(deck.layouts ? { layouts: deck.layouts } : {}),
    slides: segs.map((o) => {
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
  // the blocks go onto the expanded slides BEFORE the gate, which checks them
  // like everything else
  segs.forEach((o, i) => { if (o.block && doc.slides[i]) placeBlock(doc.slides[i], o.block, deck) })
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

/** An outline slide carrying (at most) one block: what the build lays out. */
type Seg = OutlineSlide & { block?: OutlineBlock }

/** Code lines and characters per slide, table body rows per slide. */
const CODE_LINES = 24
const CODE_CHARS = 8_000
const TABLE_ROWS = 12
/** what one merged code part past the continuation cap may hold (the gate
 *  drops an element whose content passes 64 KB) */
const CODE_MAX = 60_000

/** A block's slide-sized parts: code by lines and characters, a table by
 *  rows with its header repeated. Pure and deterministic. */
function chunkBlock(b: OutlineBlock): OutlineBlock[] {
  if (b.k === 'code') {
    const parts: string[][] = [[]]
    let size = 0
    // a single line past the character budget goes over several parts
    const lines = b.text.split('\n').flatMap((l) => {
      const out: string[] = []
      while (l.length > CODE_CHARS) { out.push(l.slice(0, CODE_CHARS)); l = l.slice(CODE_CHARS) }
      out.push(l)
      return out
    })
    for (const l of lines) {
      const cur = parts[parts.length - 1]
      if (cur.length && (cur.length >= CODE_LINES || size + l.length + 1 > CODE_CHARS)) { parts.push([]); size = 0 }
      parts[parts.length - 1].push(l)
      size += l.length + 1
    }
    return parts.map((ls) => ({ ...b, text: ls.join('\n') }))
  }
  if (b.k === 'table' && b.rows.length > TABLE_ROWS) {
    const out: OutlineBlock[] = []
    for (let i = 0; i < b.rows.length; i += TABLE_ROWS) out.push({ ...b, rows: b.rows.slice(i, i + TABLE_ROWS) })
    return out
  }
  return [b]
}

/** Merge parts past the cap into the last one kept. */
function mergeParts(parts: OutlineBlock[], keep: number): OutlineBlock[] {
  if (parts.length <= keep) return parts
  const head = parts.slice(0, keep - 1)
  const rest = parts.slice(keep - 1)
  const first = rest[0]
  console.info('[bento] outline: a block reached the continuation cap; the rest stays on its last slide')
  if (first.k === 'code') {
    let text = rest.map((x) => (x as { text: string }).text).join('\n')
    if (text.length > CODE_MAX) { console.info('[bento] outline: a code block was cut at', CODE_MAX, 'characters'); text = text.slice(0, CODE_MAX) }
    return [...head, { ...first, text }]
  }
  if (first.k === 'table') return [...head, { ...first, rows: rest.flatMap((x) => (x as { rows: string[][] }).rows) }]
  return parts.slice(0, keep)
}

/**
 * One rich block per slide: `text A, block 1, text B, block 2, text C` →
 * [text A + block 1], [text B + block 2 + text C]. The slides share the
 * title; the first keeps the notes. Long code and tables are pre-chunked,
 * each part a slide of its own; at most OUTLINE_LIMITS.splitsPerSlide parts
 * per outline slide, the rest merged into the last (it then overflows and is
 * counted by the fit).
 */
function segment(o: OutlineSlide): Seg[] {
  const blocks = o.blocks ?? []
  const base: Seg = { ...o }
  delete base.blocks
  delete base.linkedImages
  delete base.droppedImages
  if (!blocks.length) return [base]
  const trim = (ls: string[]) => {
    const a = [...ls]
    while (a.length && blank(a[0])) a.shift()
    while (a.length && blank(a[a.length - 1])) a.pop()
    return a
  }
  let budget = OUTLINE_LIMITS.splitsPerSlide
  const out: Seg[] = []
  blocks.forEach((blk, j) => {
    const { before, ...block } = blk
    // the text before this block rides with it; after the last, that too
    const text = o.body.slice(j ? blocks[j - 1].before : 0, j === blocks.length - 1 ? o.body.length : before)
    const left = Math.max(1, budget - (blocks.length - 1 - j))
    const parts = mergeParts(chunkBlock(block as OutlineBlock), left)
    budget -= parts.length
    parts.forEach((part, k) => {
      const seg: Seg = { ...base, body: k === 0 ? trim(text) : [], block: part }
      if (out.length) { delete seg.notes }
      out.push(seg)
    })
  })
  return out
}

function withinGate(o: Seg): Seg[] {
  const spill: string[] = []
  const head: Seg = { ...o, title: cutLine(o.title, spill) ?? '', subtitle: cutLine(o.subtitle, spill), attribution: cutLine(o.attribution, spill) }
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
    const part: Seg = { ...head, body }
    if (i) { delete part.notes; delete part.block }
    return part
  })
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

type Frame = { x: number; y: number; w: number; h: number }

/**
 * Lay one block onto an expanded slide (pure; mutates `slide`). The frame is
 * the body's (B); with text the two share it — beside (code, a table of up to
 * four columns, an image on the left) or stacked (maths, a wider table) —
 * and with none the block takes all of it and the empty body placeholder
 * goes. A layout with no body slot: the area under the title. Exported for
 * the node rig; outlineToSlides is the caller.
 */
export function placeBlock(slide: Slide, block: OutlineBlock, deck: Pick<BentoDoc, 'size' | 'theme'>): void {
  const W = deck.size?.width ?? 1280
  const H = deck.size?.height ?? 720
  const G = Math.round((40 * W) / 1600)
  const title = slide.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title')
  const body = slide.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'body')
  let B: Frame
  if (body) B = { x: body.x, y: body.y, w: body.w, h: body.h }
  else if (title) {
    const y = title.y + title.h + G
    B = { x: title.x, y, w: title.w, h: Math.max(G, H - y - Math.round((72 * H) / 900)) }
  } else {
    const x = Math.round(W * 0.075), y = Math.round(H * 0.1)
    B = { x, y, w: W - 2 * x, h: H - y - Math.round((72 * H) / 900) }
  }
  const withText = !!body && hasText(body)
  if (body && !withText) slide.elements = slide.elements.filter((e) => e !== body)
  let frame: Frame = B
  if (withText && body) {
    // a tall frame (a portrait deck) has no room beside its text: stack
    const tall = B.w < B.h
    const wide = tall || block.k === 'math' || (block.k === 'table' && block.header.length >= 5)
    if (block.k === 'image' && !tall) {
      const iw = Math.round((B.w - G) / 2)
      frame = { x: B.x, y: B.y, w: iw, h: B.h }
      Object.assign(body, { x: B.x + iw + G, w: B.w - iw - G })
    } else if (wide) {
      const bh = Math.round((B.h - G) * (block.k === 'table' && !tall ? 0.3 : 0.4))
      Object.assign(body, { h: bh })
      frame = { x: B.x, y: B.y + bh + G, w: B.w, h: B.h - bh - G }
    } else {
      const bw = Math.round((B.w - G) * 0.38)
      Object.assign(body, { w: bw })
      frame = { x: B.x + bw + G, y: B.y, w: B.w - bw - G, h: B.h }
    }
  }
  const bf = body?.fontSize ?? Math.round(26 * Math.min(W / 1600, H / 900))
  const ink = title?.color ?? readableInk(slide.background ?? '#FFFFFF')
  const themeColor = title?.themeRefs?.color
  const refs = themeColor ? { themeRefs: { color: themeColor } } : {}
  let el: SlideElement
  if (block.k === 'code') {
    el = defaultCode({
      id: OL_IDS.code, ...frame, content: block.text, ...(block.lang ? { grammarName: block.lang } : {}),
      fontSize: Math.max(14, Math.round(bf * 0.85)), lineHeight: 1.4, color: ink, align: 'left', valign: 'top', ...refs,
    })
  } else if (block.k === 'math') {
    el = defaultText({
      id: OL_IDS.math, ...frame, html: '$$' + esc(block.tex) + '$$', fontSize: Math.round(bf * 1.5),
      fontWeight: 400, color: ink, align: 'center', valign: 'middle', lineHeight: 1.25, ...refs,
    })
  } else if (block.k === 'table') {
    const spill: string[] = []
    const all = [block.header, ...block.rows]
    const columns = block.header.map((_, c) => {
      const chars = Math.max(...all.map((r) => (r[c] ?? '').length))
      return { w: Math.min(4, Math.max(1, Math.round((chars / 8) * 2) / 2)) }
    })
    const rows = all.map((r) => ({
      cells: r.map((cell, c): TableCell => {
        const a = block.align[c]
        return { html: markdownToHtml(cutLine(cell, spill) ?? ''), ...(a ? { align: a } : {}) }
      }),
    }))
    const base = tableStyleFor(deck.theme)
    const fs = Math.max(12, Math.round(bf * 0.8))
    const r = fs / base.fontSize
    const style = { ...base, fontSize: fs, cellPadY: Math.round(base.cellPadY * r), cellPadX: Math.round(base.cellPadX * r) }
    const bg = slide.background ?? deck.theme?.background ?? '#FFFFFF'
    if (!isLightBg(bg)) {
      // as editor.newTable() does on a dark slide
      style.color = readableInk(bg)
      style.zebra = 'rgba(255,255,255,0.06)'
      style.borderColor = 'rgba(255,255,255,0.16)'
    }
    el = defaultTable({ id: OL_IDS.table, ...frame, header: true, columns, rows, style }, deck.theme)
    if (spill.length) slide.notes = clampNotes([slide.notes, ...spill].filter(Boolean).join('\n\n'))
  } else {
    el = defaultImage(block.src, { id: OL_IDS.image, ...frame, fit: 'contain', ...(block.alt ? { alt: block.alt } : {}) })
  }
  slide.elements.push(el)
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

// ---------------------------------------------------------------------------
// fit: the blocks

/** The injected measurer for the blocks (the editor passes measure.ts). */
export interface RichMeasure {
  /** px each code/maths element's content runs past its own box, either axis (0 = fits) */
  box: (els: Array<CodeElement | TextElement>) => number[]
  /** natural rendered height of each table's rows (measured at h = 1) */
  tableHeight: (els: TableElement[]) => number[]
}

const OL_SET = new Set<string>(Object.values(OL_IDS))

/**
 * Fit every block to its frame: code and maths shrink down the ladder until
 * nothing runs past the box on either axis, to a floor of half their size
 * (code 12 px, maths 14 px at least); a table takes the largest size whose
 * rows fit its frame (padding scaled with it) and its box becomes those rows'
 * height, so rows are never stretched. Never split, never cut: a block still
 * too big at its floor stays there and is counted in `overflowing`. Pure: the
 * measuring is `m`, two `box` calls and one `tableHeight` call at most. Runs
 * BEFORE fitSlides, so body continuations clone the fitted block.
 */
export function fitRich(input: Slide[], m: RichMeasure): { slides: Slide[]; shrunk: number; overflowing: number } {
  const slides: Slide[] = JSON.parse(JSON.stringify(input))
  let shrunk = 0
  let overflowing = 0
  const boxes: Array<CodeElement | TextElement> = []
  const tables: TableElement[] = []
  // the parts of one source table split across slides: adjacent slides, same
  // title, same header row. They take one size (the smallest any part needs)
  // so stepping through them the table does not change type size
  const group: number[] = []
  type Mark = { title: string; head: string } | null
  let prev = null as Mark
  for (const s of slides) {
    let seen = null as Mark
    const title = (s.elements.find((e) => e.type === 'text' && (e as TextElement).role === 'title') as TextElement | undefined)?.html ?? ''
    for (const el of s.elements) {
      if (!OL_SET.has(el.id)) continue
      if (el.type === 'code' || el.type === 'text') boxes.push(el)
      else if (el.type === 'table') {
        const head = JSON.stringify(el.rows[0]?.cells.map((c) => c.html) ?? [])
        const same = !!prev && prev.title === title && prev.head === head
        group.push(same ? group[group.length - 1] : tables.length)
        tables.push(el)
        seen = { title, head }
      }
    }
    prev = seen
  }
  if (boxes.length) {
    const floor = (el: CodeElement | TextElement) => Math.max(el.type === 'code' ? 12 : 14, Math.round(0.5 * el.fontSize))
    const first = m.box(boxes)
    const over = boxes.filter((_, i) => !fits(first[i] ?? 0))
    const plan = over.map((el) => ({ el, sizes: ladder(el.fontSize, floor(el)) }))
    const flat = plan.flatMap((p) => p.sizes.map((f) => ({ ...p.el, fontSize: f })))
    const res = flat.length ? m.box(flat) : []
    let k = 0
    for (const p of plan) {
      const r = res.slice(k, k + p.sizes.length)
      k += p.sizes.length
      const idx = r.findIndex((v) => fits(v ?? 0)) // sizes descend: the first that fits is the largest
      if (p.sizes.length) shrunk++
      if (idx >= 0) { p.el.fontSize = p.sizes[idx]; continue }
      p.el.fontSize = floor(p.el)
      overflowing++
    }
  }
  if (tables.length) {
    const plan = tables.map((el) => {
      const f0 = el.style.fontSize
      const sizes = [f0, ...ladder(f0, Math.max(12, Math.round(0.6 * f0)))]
      const at = (f: number) => ({
        ...el.style, fontSize: f,
        cellPadY: Math.round((el.style.cellPadY * f) / f0), cellPadX: Math.round((el.style.cellPadX * f) / f0),
      })
      return { el, sizes, at }
    })
    const flat = plan.flatMap((p) => p.sizes.map((f) => ({ ...p.el, h: 1, style: p.at(f) })))
    const res = m.tableHeight(flat)
    let k = 0
    const chosen = plan.map((p) => {
      const r = res.slice(k, k + p.sizes.length)
      k += p.sizes.length
      const idx = r.findIndex((v) => (v ?? Infinity) <= p.el.h)
      return { r, idx }
    })
    // a group's size: the smallest any of its parts chose (by size, not by
    // ladder index: the parts' frames, and so ladders, may differ)
    const sizeOf = (i: number) => { const { idx } = chosen[i]; const z = plan[i].sizes; return z[idx >= 0 ? idx : z.length - 1] }
    const groupSize = new Map<number, number>()
    plan.forEach((_, i) => groupSize.set(group[i], Math.min(groupSize.get(group[i]) ?? Infinity, sizeOf(i))))
    plan.forEach((p, i) => {
      const { r, idx } = chosen[i]
      const want = groupSize.get(group[i])!
      // the largest step of its own ladder at or below the group's size
      let j = p.sizes.findIndex((f) => f <= want)
      if (j < 0) j = p.sizes.length - 1
      const fit = (r[j] ?? Infinity) <= p.el.h
      const f = p.sizes[j]
      if (f !== p.el.style.fontSize) shrunk++
      p.el.style = p.at(f)
      if (idx >= 0 && fit) { p.el.h = Math.max(1, Math.ceil(r[j])); return }
      overflowing++
    })
  }
  return { slides, shrunk, overflowing }
}

/**
 * Move every embedded picture the outline placed into `doc.assets` (identical
 * bytes share one key, so a continuation's copy costs nothing). Mutates both;
 * call it INSIDE the store.commit that inserts the slides, so the assets and
 * the slides are one undo step and one sync batch (undo then takes the slides
 * back and leaves the bytes parked, as it does for every picture). Returns
 * how many srcs it rewrote.
 */
export function internOutlineImages(doc: BentoDoc, slides: Slide[]): number {
  let n = 0
  for (const s of slides) {
    for (const el of s.elements) {
      if (el.type === 'image' && el.src.startsWith('data:')) { (el as ImageElement).src = internAsset(doc, el.src); n++ }
    }
  }
  return n
}
