// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Bento text element → p:sp with a p:txBody.
//
// The mapping decisions here are PR #88's (its exporter drove real PowerPoint
// through PptxGenJS and learned where the bodies are); the emission is
// first-party OOXML through xmlout. Adopted from #88 and credited inline where
// they bite: the b/i/u/br run walker with its trailing-break trim, CODE →
// Courier New, fontWeight ≥ 600 → bold, per-run hyperlinks, zero text-box
// insets, shrink-to-fit, the `bento:<id>` object name, and the
// text-gradient/effects report codes. Where this module DIVERGES from #88 it
// says so and why — a first-party writer is not bound by PptxGenJS's blind
// spots (strike-through, hollow glyphs, real letter-spacing).
//
// No DOM anywhere: the input html is the sanitizer's subset (render.ts
// ALLOWED_TAGS: B I U BR SPAN DIV P STRONG EM S CODE, the list tags UL OL LI,
// and A, whose web href is the one attribute kept — every other attribute is
// already stripped), which a small tokenizer covers completely. The writer
// must run under node, and pulling in a DOM shim for eleven known tags would
// be the dependency this rework exists to delete.

import { EMU_PER_PX } from '../types.ts'
import type { Report } from '../report.ts'
import { typefaceOf } from './fonts.ts'
import { parseColor, solidFill as paintFill } from './shapes.ts'
import { scrubC0, x, type XChild, type XNode } from '../xmlout.ts'

// --- input --------------------------------------------------------------------
// Structural subset of slides' TextElement (same inversion as types.ts: the
// writer never imports from an app). The real element is a superset; unknown
// fields are ignored, the effect-shaped ones are read only to REPORT them.

export interface TextElIn {
  id: string
  morphId?: string
  x: number; y: number; w: number; h: number
  /** degrees, clockwise */
  rotation: number
  opacity: number
  /** sanitized inline html (render.ts sanitizeHtml's subset) */
  html: string
  /** px — bento's canvas unit, NOT points */
  fontSize: number
  fontFamily: string
  fontWeight: number
  color: string
  align: 'left' | 'center' | 'right'
  valign: 'top' | 'middle' | 'bottom'
  /** multiplier (1.25 = 125%) */
  lineHeight: number
  /** px tracking for letter-spaced caps labels */
  letterSpacing?: number
  textStroke?: { width: number; color: string; fill?: string }
  placeholder?: string
  /** the box behind the text: fill, border (drawn inside the edge), corner radius, inner padding; px */
  boxFill?: string
  boxStroke?: string
  boxStrokeWidth?: number
  boxRadius?: number
  boxPadding?: number
  colorGradient?: unknown
  shadow?: unknown
  blur?: number
  blend?: string
  backdropFilter?: number
}

/** Values dynamic field tokens resolve against — same shape render.ts's
 *  FieldContext computes per slide; the caller ports fieldContext's arithmetic
 *  (page = 1-based position among non-state slides). */
export interface FieldValues {
  page: number
  /** this slide's number as PowerPoint counts it (every slide, hidden ones
   *  included). Where it differs from `page` (bento counts only shown
   *  slides), {{page}} is written as fixed text, not a live slide-number
   *  field, which PowerPoint would recompute to the wrong number. */
  pptxSlide?: number
  pages: number
  title: string
  date: Date
  author: string
  company: string
  subject: string
  event: string
}

export interface TextSpOpts {
  /** p:cNvPr id — the integrator allocates, starting at 2 (the spTree preamble
   *  claims 1) */
  shapeId: number
  /** doc.theme.fontFamily — the fallback when the element has no stack */
  themeFontFamily: string
  /** omit = {{tokens}} stay literal text, mirroring resolveFields without ctx */
  fields?: FieldValues
  /** element `link` mapped upstream: the integrator allocates the rel (slide
   *  jump or external URL) and hands the id down */
  link?: { rId: string; slideJump?: boolean }
  /** an inline `<a href>` → the r:id of an external hyperlink rel the
   *  integrator allocated for that address (one per address per slide).
   *  Omitted: inline links export as plain text. */
  linkFor?: (url: string) => string
  report?: Report
  /** source location for report entries, e.g. 'slide 4' */
  where?: string
}

// --- colour -------------------------------------------------------------------
// Ported from #88's pptxColor, alpha kept 0..1 instead of a transparency
// percentage (raw OOXML wants a:alpha in 1000ths of a percent, so the
// percentage detour would just round twice).

export interface CssColor { hex: string; alpha: number }

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)

/** '#abc', '#aabbccdd', rgb()/rgba(), 'transparent' → six-digit hex + alpha.
 *  Unparseable input falls back opaque: a wrong-but-visible colour beats an
 *  invisible run the author cannot diagnose. */
export function cssColor(value?: string, fallback = '000000'): CssColor {
  const raw = (value ?? '').trim()
  if (!raw || raw === 'none' || raw === 'transparent') return { hex: fallback, alpha: 0 }
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)%?)?\s*\)$/i)
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : Number(rgb[4]) > 1 ? Number(rgb[4]) / 100 : Number(rgb[4])
    return {
      hex: [rgb[1], rgb[2], rgb[3]]
        .map((n) => clamp(Math.round(Number(n)), 0, 255).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase(),
      alpha: clamp(a, 0, 1),
    }
  }
  let hex = raw.replace(/^#/, '')
  if (/^[0-9a-f]{3,4}$/i.test(hex)) hex = [...hex].map((c) => c + c).join('')
  if (/^[0-9a-f]{6,8}$/i.test(hex)) {
    return { hex: hex.slice(0, 6).toUpperCase(), alpha: hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1 }
  }
  return { hex: fallback, alpha: 1 }
}

/** a:solidFill; a:alpha only when translucent — PowerPoint writes opaque
 *  colours bare, and matching the native shape keeps diffs readable. */
function solidFill(hex: string, alpha: number): XNode {
  return x('a:solidFill', undefined, [
    x('a:srgbClr', { val: hex }, alpha < 1 ? [x('a:alpha', { val: Math.round(clamp(alpha, 0, 1) * 100000) })] : undefined),
  ])
}

// --- the inline-html tokenizer ------------------------------------------------

export interface RunStyle {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** CODE → Courier New, #88's mapping (OOXML has no semantic code run) */
  code?: boolean
  /** an inline `<a href>`: the web address, already checked by safeHref */
  href?: string
}

/**
 * The one attribute the tokenizer reads: an anchor's href, and only when it
 * is an address a slide reader can follow — http, https or mailto, bounded,
 * with no whitespace, quote, angle bracket or control character. Anything
 * else (javascript:, data:, a relative path, a broken-out attribute) is not
 * a link: its text exports, unlinked. The renderer's own rule (isWebUrl) is
 * stricter still — http and https only — so this never widens what a deck
 * can carry; mailto is accepted because it is an ordinary hyperlink in
 * PowerPoint.
 */
export function safeHref(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const v = decodeEntities(raw).trim()
  return v.length <= 2048 && /^(?:https?:\/\/|mailto:)[^\s\x00-\x1f\x7f"'<>]+$/i.test(v) ? v : undefined
}

const HREF_RE = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i

const hrefOfTag = (tag: string): string | undefined => {
  const m = HREF_RE.exec(tag)
  return m ? safeHref(m[1] ?? m[2] ?? m[3]) : undefined
}

export interface InlineRun {
  text: string
  style: RunStyle
  /** a line break follows this run. A FLAG, not a token — #88's breakLine
   *  semantics, kept exactly: consecutive <br><br> collapse into one break. */
  breakAfter: boolean
}

// Entities the sanitizer's innerHTML round-trip can emit: the five XML-ish
// named ones, &nbsp; (contentEditable's favourite), and numeric references.
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
}

function decodeEntities(s: string): string {
  return s.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      // C0 controls (minus tab/lf/cr) are unrepresentable in XML 1.0 — xmlout
      // would throw on the whole part. One corrupt entity must not kill an
      // export, so it decodes to nothing.
      if (!Number.isFinite(code) || code > 0x10ffff) return m
      if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) return ''
      return String.fromCodePoint(code)
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m
  })
}

const sameStyle = (a: RunStyle, b: RunStyle): boolean =>
  !a.bold === !b.bold && !a.italic === !b.italic && !a.underline === !b.underline &&
  !a.strike === !b.strike && !a.code === !b.code && a.href === b.href

/** A list item's place: which list kind, how deep, and whether a UL sits
 *  above it (render's `ul ul` rule draws those with a circle, not a disc). */
export interface ListInfo {
  ordered: boolean
  /** 0 = top-level item; OOXML a:pPr lvl */
  level: number
  /** a UL somewhere above this item's own list (styles.css `ul ul`) */
  nestedInUl: boolean
  /** text inside a list that is not an item's first line — what follows a
   *  nested list inside its item (`<li>a<ul>…</ul>more</li>`): it sits at the
   *  item's indent, unbulleted */
  continuation?: boolean
}

/** One OOXML paragraph: each list item gets its own; text outside lists
 *  shares one, with a:br between its lines, as before lists were exported. */
export interface InlinePara {
  runs: InlineRun[]
  list?: ListInfo
}

/**
 * Parse the sanitized subset into PARAGRAPHS of flat styled runs — #88's
 * richRuns walker without the DOM. b/strong, i/em, u, s/strike nest via a
 * style stack; br marks a break; span is transparent; any other tag (the
 * sanitizer should have unwrapped it, but paste boundaries have leaked before)
 * contributes only its children's text. Attributes are skipped unparsed — the
 * sanitizer strips them, and nothing here should trust one that survived —
 * except an anchor's href, which is read and held to safeHref's rule before
 * it becomes a link.
 *
 * ONE deliberate divergence from #88: div/p mark a break on OPEN as well as on
 * close. contentEditable's most common shape is `line1<div>line2</div>` — the
 * first line bare, each further line wrapped — and close-only breaking glues
 * line1 to line2 (a real #88 bug, visible in its own output). The breakAfter
 * flag is idempotent, so `</div><div>` seams still collapse to one break.
 *
 * Lists: every LI opens its own paragraph carrying its depth, so
 * `<li>One<ul><li>Two</li></ul></li><li>Three</li>` is three paragraphs at
 * levels 0, 1, 0 — the shape PowerPoint itself writes for a bulleted body.
 * Text outside lists stays ONE paragraph with breaks, so a list-free element
 * exports byte-identically to before.
 *
 * The TRAILING-BREAK TRIM is #88's, kept exactly: contentEditable loves to
 * leave a final <br> (or an empty trailing <div>), and without the trim every
 * exported box gains a phantom empty line that PowerPoint then includes in
 * anchor math — a bottom-anchored label visibly floats one line high. The rig
 * demonstrates the phantom by passing trimTrailingBreak=false. With lists it
 * applies per paragraph: `<li>One<br></li>` is one line, not two.
 */
export function parseParagraphs(html: string, trimTrailingBreak = true): InlinePara[] {
  const paras: InlinePara[] = []
  let cur: InlinePara = { runs: [] }
  /** keep `cur` even when empty: an item the author made (an empty bullet) */
  let curExplicit = false
  const stack: RunStyle[] = [{}]
  /** open UL/OL, outermost first: true = OL */
  const lists: boolean[] = []

  const listInfo = (continuation: boolean): ListInfo | undefined => {
    if (!lists.length) return undefined
    const info: ListInfo = {
      ordered: lists[lists.length - 1],
      level: lists.length - 1,
      nestedInUl: lists.slice(0, -1).some((ordered) => !ordered),
    }
    if (continuation) info.continuation = true
    return info
  }
  const openPara = (list: ListInfo | undefined, explicit: boolean) => {
    const runs = cur.runs
    // a list boundary ends a line, and layout drops the space before it
    const last = runs[runs.length - 1]
    if (last && !last.breakAfter) {
      last.text = last.text.replace(/ +$/, '')
      if (!last.text) runs.pop()
    }
    if (runs.length || curExplicit) paras.push(cur)
    cur = list ? { runs: [], list } : { runs: [] }
    curExplicit = explicit
  }

  const pushText = (raw: string) => {
    // The canvas paints this html with white-space:normal, so runs of
    // ordinary whitespace collapse to one space in every Bento surface — the
    // export matches the PAINT, not the markup. &nbsp; (U+00A0) is not in the
    // class and survives, which is exactly how authors spell a hard space.
    // scrubC0: a LITERAL control char (a bad paste, a corrupt import) gets the
    // same treatment the entity decoder gives an encoded one — dropped, so it
    // costs a character instead of throwing away the whole export at serialize.
    let text = scrubC0(decodeEntities(raw)).replace(/[ \t\r\n]+/g, ' ')
    const runs = cur.runs
    const last = runs[runs.length - 1]
    // browser layout also eats whitespace at a line start / across a seam
    if (!last || last.breakAfter || last.text.endsWith(' ')) text = text.replace(/^ +/, '')
    if (!text) return
    const style = stack[stack.length - 1]
    if (last && !last.breakAfter && sameStyle(last.style, style)) last.text += text
    else runs.push({ text, style: { ...style }, breakAfter: false })
  }

  const markBreak = () => {
    const runs = cur.runs
    if (runs.length) runs[runs.length - 1].breakAfter = true
    else runs.push({ text: '', style: {}, breakAfter: true })
  }

  const TAG = /<\/?([a-zA-Z][a-zA-Z0-9]*)(?:[\s/][^>]*)?>/g
  let pos = 0
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    if (m.index > pos) pushText(html.slice(pos, m.index))
    pos = m.index + m[0].length
    const closing = m[0][1] === '/'
    const tag = m[1].toUpperCase()
    if (tag === 'BR') { markBreak(); continue }
    if (tag === 'DIV' || tag === 'P') { if (cur.runs.length) markBreak(); continue }
    if (tag === 'UL' || tag === 'OL') {
      if (!closing) {
        // a list is a block: whatever came before it ends here
        openPara(undefined, false)
        lists.push(tag === 'OL')
      } else if (lists.length) {
        lists.pop()
        // back in the enclosing item, if any: its text resumes unbulleted at
        // that item's indent; outside every list, a plain paragraph
        openPara(listInfo(true), false)
      }
      continue
    }
    if (tag === 'LI') {
      // a stray LI outside any list: the sanitizer would keep it, the
      // browser paints a block — a line of its own, no bullet
      if (!lists.length) { if (cur.runs.length) markBreak(); continue }
      openPara(listInfo(closing), !closing)
      continue
    }
    const next = { ...stack[stack.length - 1] }
    switch (tag) {
      case 'B': case 'STRONG': next.bold = true; break
      case 'I': case 'EM': next.italic = true; break
      case 'U': next.underline = true; break
      case 'S': case 'STRIKE': next.strike = true; break
      case 'CODE': next.code = true; break
      // a link whose href is unsafe or missing still pushes, so its close
      // pops its own frame; its text simply carries no address
      case 'A': next.href = closing ? undefined : hrefOfTag(m[0]); break
      default: continue // span + unknown: transparent, children pass through
    }
    if (closing) { if (stack.length > 1) stack.pop() }
    else stack.push(next)
  }
  if (pos < html.length) pushText(html.slice(pos))
  // the last paragraph is not trimmed of spaces: list-free text keeps exactly
  // the runs it always had
  if (cur.runs.length || curExplicit || !paras.length) paras.push(cur)

  if (trimTrailingBreak) {
    for (const p of paras) {
      const last = p.runs[p.runs.length - 1]
      if (!last) continue
      last.breakAfter = false
      // `<li><br></li>` (contentEditable's empty bullet) holds no line
      if (p.list && !last.text && p.runs.length === 1) p.runs.pop()
    }
  }
  return paras
}

/** Every paragraph's runs in one stream, a break at each seam — the view
 *  from before lists, for callers that want runs and nothing else. */
export function parseInlineHtml(html: string, trimTrailingBreak = true): InlineRun[] {
  const out: InlineRun[] = []
  for (const p of parseParagraphs(html, trimTrailingBreak)) {
    if (out.length && p.runs.length) out[out.length - 1].breakAfter = true
    out.push(...p.runs)
  }
  return out
}

// --- dynamic fields -----------------------------------------------------------
// resolveFields' semantics PORTED, not imported (the writer does not reach into slides/):
// same token grammar, same zero-pad rule ({{page:2}} → "06"), same
// empty-string default for missing doc-props. The two tokens PowerPoint can
// keep LIVE become a:fld — {{page}} → type="slidenum" (330 census hits, THE
// footer field) and {{date}} → type="datetime"; every other token freezes to
// the text it resolved to at export time.

const FIELD_RE = /\{\{\s*(page|pages|title|date|time|author|company|subject|event)(?::([^}]*))?\s*\}\}/gi

const pad = (n: number, arg?: string): string => {
  const w = parseInt(arg ?? '', 10)
  return w > 0 ? String(n).padStart(w, '0') : String(n)
}

type Piece =
  | { kind: 'text'; text: string }
  | { kind: 'fld'; type: 'slidenum' | 'datetime'; cached: string; frozenPad: boolean }

function splitFields(text: string, ctx: FieldValues | undefined, onFrozen: (token: string) => void): Piece[] {
  if (!ctx || text.indexOf('{{') < 0) return [{ kind: 'text', text }]
  const pieces: Piece[] = []
  let pos = 0
  FIELD_RE.lastIndex = 0
  for (let m = FIELD_RE.exec(text); m; m = FIELD_RE.exec(text)) {
    if (m.index > pos) pieces.push({ kind: 'text', text: text.slice(pos, m.index) })
    pos = m.index + m[0].length
    const arg = m[2]
    switch (m[1].toLowerCase()) {
      case 'page':
        if (ctx.pptxSlide !== undefined && ctx.pptxSlide !== ctx.page) {
          // PowerPoint would number this slide differently (a hidden slide
          // or a state comes before it): a live field would show its number,
          // not bento's, so the page is fixed text, reported as frozen
          pieces.push({ kind: 'text', text: pad(ctx.page, arg) })
          onFrozen('page')
          break
        }
        // the cached a:t honours the pad; the live field re-renders unpadded
        // the moment PowerPoint recomputes — an approximation, reported below
        pieces.push({ kind: 'fld', type: 'slidenum', cached: pad(ctx.page, arg), frozenPad: parseInt(arg ?? '', 10) > 0 })
        break
      case 'date':
        pieces.push({ kind: 'fld', type: 'datetime', cached: ctx.date.toLocaleDateString(), frozenPad: false })
        break
      case 'pages': pieces.push({ kind: 'text', text: pad(ctx.pages, arg) }); onFrozen('pages'); break
      case 'title': pieces.push({ kind: 'text', text: ctx.title }); onFrozen('title'); break
      case 'time':
        pieces.push({ kind: 'text', text: ctx.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })
        onFrozen('time')
        break
      case 'author': pieces.push({ kind: 'text', text: ctx.author }); onFrozen('author'); break
      case 'company': pieces.push({ kind: 'text', text: ctx.company }); onFrozen('company'); break
      case 'subject': pieces.push({ kind: 'text', text: ctx.subject }); onFrozen('subject'); break
      case 'event': pieces.push({ kind: 'text', text: ctx.event }); onFrozen('event'); break
    }
  }
  if (pos < text.length) pieces.push({ kind: 'text', text: text.slice(pos) })
  return pieces
}

// --- the shape ----------------------------------------------------------------

const pxEmu = (px: number): number => Math.round(px * EMU_PER_PX)

const ANCHOR: Record<TextElIn['valign'], string> = { top: 't', middle: 'ctr', bottom: 'b' }
const ALGN: Record<TextElIn['align'], string> = { left: 'l', center: 'ctr', right: 'r' }

/** The stack's typeface (fonts.ts: first real family, generics mapped) —
 *  #88's firstFont, which took the first family even when it was generic. */
const firstFont = (stack: string): string => typefaceOf(stack)

const stripTags = (html: string): string => html.replace(/<[^>]*>/g, '')

/** The side of the square a rounded corner takes from PowerPoint's text area:
 *  a roundRect's own text rectangle is inset by radius × (1 − cos 45°), where
 *  the CSS box has no such inset. */
const ROUND_INSET = 1 - Math.SQRT1_2

/** A text element's own box: geometry, fill, border and the text insets. */
function boxOf(el: TextElIn, report?: Report, where = ''): { geom: XNode; paint: XNode[]; inset: number } {
  const px = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
  const colour = (css: string | undefined): string | undefined => {
    if (parseColor(css)) return css
    report?.add('approximated', 'color-unparsed', where, `text box colour '${css}' not parseable; left out`)
    return undefined
  }
  const fill = colour(el.boxFill)
  const stroke = px(el.boxStrokeWidth) ? colour(el.boxStroke) : undefined
  const bw = (parseColor(stroke)?.alpha ?? 0) > 0 ? px(el.boxStrokeWidth) : 0
  const short = Math.max(Math.min(el.w, el.h), 1)
  const opacity = clamp(el.opacity ?? 1, 0, 1) // a hand-written deck may leave it out
  // corners of nothing painted would only move the words
  const painted = bw > 0 || (parseColor(fill)?.alpha ?? 0) > 0
  const radius = painted ? Math.min(px(el.boxRadius), short / 2) : 0
  const geom = radius
    ? x('a:prstGeom', { prst: 'roundRect' }, [
        x('a:avLst', undefined, [x('a:gd', { name: 'adj', fmla: `val ${Math.round((radius / short) * 100000)}` })]),
      ])
    : x('a:prstGeom', { prst: 'rect' }, [x('a:avLst')])
  const paint = [paintFill(fill, opacity)]
  // CSS draws the border inside the box: algn="in"
  if (bw) paint.push(x('a:ln', { w: pxEmu(bw), algn: 'in' }, [paintFill(stroke, opacity)]))
  return { geom, paint, inset: Math.max(0, pxEmu(px(el.boxPadding) + bw - radius * ROUND_INSET)) }
}

/**
 * One bento text element as a finished p:sp. Returns null for an UNFILLED
 * placeholder (#88's skip: present mode hides those, so exporting the prompt
 * text would show scaffolding the author never sees).
 *
 * Emits its own a:xfrm — the shapes module has the same needs and the
 * integrator dedups the helper when both are in the tree.
 */
export function textSp(el: TextElIn, opts: TextSpOpts): XNode | null {
  if (el.placeholder && !stripTags(el.html).trim()) return null

  const report = opts.report
  const where = opts.where ?? ''
  // #88's report codes, carried over: these visual features have no OOXML
  // text-run equivalent and flatten to the base colour / plain glyphs.
  if (el.colorGradient) report?.add('approximated', 'text-gradient-flattened', where, 'text gradient fill flattened to the solid colour')
  if (el.shadow || el.blur || el.blend || el.backdropFilter) {
    report?.add('approximated', 'text-effects-simplified', where, 'shadow/blur/blend effects on text dropped')
  }

  const face = firstFont(el.fontFamily || opts.themeFontFamily)
  const ink = cssColor(el.color)
  // element opacity composes into every run's alpha — a text sp has no fill
  // of its own to carry it (#88 routed this through combineTransparency)
  const alpha = ink.alpha * clamp(el.opacity, 0, 1)
  const hollow = el.textStroke?.fill === 'none'

  // Character properties shared by every run: OOXML has no element-level run
  // style on a plain text box (lstStyle defaults do not survive user edits
  // well), so the element's typography rides on each a:rPr and per-run
  // overrides merge in. fontWeight ≥ 600 → bold is #88's threshold.
  const runRPr = (style: RunStyle): XNode => {
    // px*75 = px→pt→centipoints; clamped to ST_TextFontSize's legal range
    // (100..400000 = 1pt..4000pt) — a sub-1.34px fontSize would otherwise
    // emit a schema-invalid sz and risk a repair dialog.
    const attrs: Record<string, string | number> = { sz: clamp(Math.round(el.fontSize * 75), 100, 400000) }
    if (el.fontWeight >= 600 || style.bold) attrs.b = 1
    if (style.italic) attrs.i = 1
    if (style.underline) attrs.u = 'sng'
    // first-party win over #88: PptxGenJS had no strike-through API, raw
    // OOXML has an attribute
    if (style.strike) attrs.strike = 'sngStrike'
    // spc is centipoints (3px tracking → 2.25pt → 225). #88 capped this at
    // 0.1pt working around a PptxGenJS/LibreOffice interaction; the raw
    // attribute renders correctly in PowerPoint, so the real value goes out.
    if (el.letterSpacing) attrs.spc = Math.round(el.letterSpacing * 75)
    const kids: XChild[] = []
    // schema order within CT_TextCharacterProperties: ln, fill, latin, hlink
    if (el.textStroke?.width) {
      const sc = cssColor(el.textStroke.color)
      kids.push(x('a:ln', { w: pxEmu(el.textStroke.width) }, [solidFill(sc.hex, sc.alpha)]))
    }
    // hollow glyphs (textStroke fill:'none'): outline above + noFill interior —
    // expressible in raw OOXML, another thing PptxGenJS could not say
    kids.push(hollow ? x('a:noFill') : solidFill(ink.hex, alpha))
    kids.push(x('a:latin', { typeface: style.code ? 'Courier New' : face }))
    if (style.href && opts.linkFor) {
      // an inline link is the run's own, and wins over the element's link
      // for the words it covers — as a click on them does in Bento
      kids.push(x('a:hlinkClick', { 'r:id': opts.linkFor(style.href) }))
    } else if (opts.link) {
      // per-RUN hyperlinks, #88's hard-won fix: shape-level links on rich
      // text produced dangling rel ids; rPr-level is also where PowerPoint
      // itself puts them
      kids.push(x('a:hlinkClick', {
        'r:id': opts.link.rId,
        ...(opts.link.slideJump ? { action: 'ppaction://hlinksldjump' } : {}),
      }))
    }
    return x('a:rPr', attrs, kids)
  }

  // Paragraph properties. A list item carries its level, its hanging indent
  // and its bullet, all mirroring styles.css: each list level indents
  // 1.35em with the marker hanging in that gutter (outside), `ul` draws a
  // disc, `ul ul` a circle, `ol` decimal numbers — which PowerPoint keeps
  // LIVE as buAutoNum, so renumbering follows edits there too. Centred and
  // right-aligned lists keep the hanging indent: styles.css draws their
  // markers inside the line instead, but a zero indent in OOXML glues the
  // bullet to the first word (rendered, LibreOffice), while the hang keeps a
  // gap and still centres the line. Once an element has a list, its other paragraphs say
  // buNone outright rather than trusting what an inherited style might add.
  const hang = 1.35 * el.fontSize
  const lineSpacing = el.lineHeight > 0 && Number.isFinite(el.lineHeight)
    ? [x('a:lnSpc', undefined, [x('a:spcPct', { val: Math.round(el.lineHeight * 100000) })])]
    : []
  const paraPr = (list: ListInfo | undefined, hasLists: boolean): XNode => {
    if (!list) return x('a:pPr', { algn: ALGN[el.align] }, hasLists ? [...lineSpacing, x('a:buNone')] : lineSpacing.length ? lineSpacing : undefined)
    // OOXML has nine levels (lvl 0..8); deeper html nests share the ninth
    const level = Math.min(list.level, 8)
    const marL = clamp(pxEmu((level + 1) * hang), 0, 51206400)
    const indent = list.continuation ? 0 : -clamp(pxEmu(hang), 0, 51206400)
    const attrs: Record<string, string | number> = { marL, indent }
    if (level) attrs.lvl = level
    attrs.algn = ALGN[el.align]
    // schema order in CT_TextParagraphProperties: lnSpc, …, buFont, bullet
    const bullet: XNode[] = list.continuation
      ? [x('a:buNone')]
      : list.ordered
        ? [x('a:buAutoNum', { type: 'arabicPeriod' })]
        : [x('a:buFont', { typeface: 'Arial' }), x('a:buChar', { char: list.nestedInUl ? '◦' : '•' })]
    return x('a:pPr', attrs, [...lineSpacing, ...bullet])
  }

  // runs → a:r / a:fld / a:br
  let frozenTokens = 0
  let padLost = false
  let fldSeq = 0
  const paraNodes: XNode[] = []
  const paras = parseParagraphs(el.html)
  const hasLists = paras.some((p) => p.list)
  for (const para of paras) {
    const paraKids: XChild[] = []
    for (const run of para.runs) {
      if (run.text) {
        for (const piece of splitFields(run.text, opts.fields, () => { frozenTokens++ })) {
          if (piece.kind === 'text') {
            if (piece.text) paraKids.push(x('a:r', undefined, [runRPr(run.style), x('a:t', undefined, [piece.text])]))
          } else {
            if (piece.frozenPad) padLost = true
            // the id must be GUID-shaped; deterministic from shapeId + ordinal
            // so identical input bytes give identical output (diffable exports)
            const guid = `{BE27B040-0000-4000-8000-${(opts.shapeId * 4096 + fldSeq++).toString(16).toUpperCase().padStart(12, '0')}}`
            paraKids.push(x('a:fld', { id: guid, type: piece.type }, [runRPr(run.style), x('a:t', undefined, [piece.cached])]))
          }
        }
      }
      if (run.breakAfter) paraKids.push(x('a:br', undefined, [runRPr(run.style)]))
    }
    paraNodes.push(x('a:p', undefined, [paraPr(para.list, hasLists), ...paraKids]))
  }
  if (frozenTokens) report?.add('approximated', 'text-field-frozen', where, 'dynamic field resolved to literal text (PowerPoint will not re-compute it)')
  if (padLost) report?.add('approximated', 'text-field-pad-lost', where, 'zero-padded {{page:N}} exported as a live slide-number field; the pad is lost when PowerPoint re-renders it')

  const rot = ((el.rotation % 360) + 360) % 360
  const box = boxOf(el, report, where)

  return x('p:sp', undefined, [
    x('p:nvSpPr', undefined, [
      // `bento:<morph key>` object name (#88): survives a round-trip through
      // PowerPoint's selection pane, so re-import can restore morph pairing
      x('p:cNvPr', { id: opts.shapeId, name: `bento:${el.morphId || el.id}` }),
      x('p:cNvSpPr', { txBox: 1 }),
      x('p:nvPr'),
    ]),
    x('p:spPr', undefined, [
      x('a:xfrm', rot ? { rot: Math.round(rot * 60000) } : undefined, [
        x('a:off', { x: pxEmu(el.x), y: pxEmu(el.y) }),
        x('a:ext', { cx: pxEmu(el.w), cy: pxEmu(el.h) }),
      ]),
      box.geom,
      ...box.paint,
    ]),
    x('p:txBody', undefined, [
      // insets of the box's own padding (zero without one) + shrink-to-fit,
      // both #88's: bento paints text flush to its box and the box is authored FIXED — normAutofit keeps overflow
      // inside it instead of spilling over neighbouring shapes
      x('a:bodyPr', { wrap: 'square', lIns: box.inset, tIns: box.inset, rIns: box.inset, bIns: box.inset, anchor: ANCHOR[el.valign] }, [
        x('a:normAutofit'),
      ]),
      x('a:lstStyle'),
      // a txBody must contain at least one a:p; an empty element still
      // exports as an (empty) editable box
      ...paraNodes,
    ]),
  ])
}
