// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Items to SVG markup. THE ONE RENDERER.
//
// The canvas sets these strings as the content of its per-item <svg> nodes,
// and the SVG export, the file-manager preview and embeds use the very same
// strings, so what is on screen is what is exported. Nothing here touches the
// DOM: text is measured through a function the caller passes in (a canvas
// measureText in the browser, `estimate` in a rig), so Node can run all of it.
//
// SECURITY IS THE POINT OF THIS FILE. A drawing arrives from a file, a paste
// or a peer, and every value in it is somebody else's. The rules, which the
// rig (scripts/test-draw-svg.ts) holds the output to:
//
//   - a string from an item reaches the output only through `esc()` (text) or
//     `safeColor()` (colours); a number only through `n()`;
//   - `kind` and `id` never reach the output at all. A kind only SELECTS one
//     of our own outlines, a tip only selects one of our own tip drawings;
//   - path data is ours (kinds.ts, router.ts) and is still checked against a
//     character whitelist before it is written;
//   - no `style` attribute, no <foreignObject>, no <script> and no event
//     attribute is ever written. The ONE `href` is a picture's, on <image>,
//     and it is written only when it is a data: URL of a raster that passed
//     images.ts's strict check (or, on the canvas only, a `blob:` URL this
//     page minted from one). A picture's `src` only NAMES an asset; one that
//     is not an asset key, or whose asset fails the check, is drawn as an
//     empty frame. So there is no place in the output where a value could
//     turn into a request or into running code.
//   - ONE url() is written, and only in one shape: `fill="url(#bdh…)"` for a
//     hatched fill, naming a <pattern> written right beside it in the same
//     markup. Its id is `bdh`, a number and the two colours after safeColor()
//     spelled in [a-z0-9_] alone (`hatchId`), so nothing from a file can end
//     the attribute or point anywhere but at that pattern. What the pattern
//     draws follows from its id alone, so two copies of one id (two exports
//     on one page) draw the same thing whichever one a browser finds.
//
// The elements written are svg, g, path, rect, text, tspan, title, desc,
// image and pattern.

import type { Box, Edge, Page, Pt, Routed, Shape } from './model.ts'
import { isEdge, shapeBounds, unionBox } from './model.ts'
import { EDGE, kindOf, lookOf, textBoxOf, type Look } from './kinds.ts'
import { brushOf, inkShapePath } from './ink.ts'
import { ASSET_KEY, isImageDataUrl } from './images.ts'
import { hash32, seed2, wobble } from './sketch.ts'
import { votesOf } from './votes.ts'

/** The label font. System fonts only: a drawing never fetches a font, and an
 *  exported SVG draws with whatever the reader's machine has. */
export const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

/** Line height, as a multiple of the font size. */
export const LINE_HEIGHT = 1.3

/**
 * Where the baseline of a line sits below the top of its line box, as a
 * multiple of the font size.
 *
 * 1.0 is not the font's ascent alone: it is the ascent PLUS the half-leading a
 * browser puts above the glyphs when line-height is 1.3. For the fonts in FONT
 * that sum is 0.99 to 1.06 (San Francisco 1.005, Roboto 0.99, Arial 0.997,
 * Segoe UI 1.06), so an HTML text box with the same font, size and line-height
 * 1.3 laid over the label has its baselines where these are, and the words do
 * not jump when editing starts. It also puts the middle of the capitals within
 * a hundredth of the middle of the line, so a one-line label looks centred.
 */
export const ASCENT = 1

/** Width in px of `text` at `size` px. The browser passes a canvas
 *  measureText; rigs pass `estimate`. */
export type Measure = (text: string, size: number, bold: boolean) => number

// ──────────────────────────────────────────────────────────────── numbers

/** A finite number, rounded to 2 decimals. Anything else is 0: "NaN" in one
 *  attribute makes a browser drop the whole element, and in a viewBox the
 *  whole picture. */
function fin(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0
  const r = Math.round(Math.min(1e9, Math.max(-1e9, v)) * 100) / 100
  return r === 0 ? 0 : r // no "-0"
}

/** `fin` as the text of an attribute. The only way a number is written. */
const n = (v: unknown): string => String(fin(v))

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// ─────────────────────────────────────────────────────────────────── text

// What XML 1.0 does not allow in a document at all, escaped or not: the C0
// controls other than tab, newline and return, U+FFFE, U+FFFF, and half of a
// surrogate pair. One of these makes a strict parser reject the whole file,
// so an exported SVG would not open. No `u` flag: the surrogates are matched
// as code units on purpose.
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

const clean = (s: string): string => s.replace(FORBIDDEN, '')

const ENT: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

/** Text made safe for XML, as element content or inside a quoted attribute. */
export function esc(s: string): string {
  return clean(String(s)).replace(/[&<>"']/g, (c) => ENT[c])
}

// ──────────────────────────────────────────────────────────────── colours

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
// rgb()/hsl() with arguments made only of digits, dots, percent signs,
// commas, spaces, slashes and the unit `deg`. No nested function, so no
// var(), calc() or url() can hide inside.
const FUNC = /^(?:rgb|rgba|hsl|hsla)\((?:[0-9.%, /]|deg)*\)$/i
// `none`, `transparent`, `currentColor` and the named colours. Letters only,
// so whatever the word is, it cannot open a function, end the attribute or
// start a declaration. A word that is not a colour is simply not painted.
const NAMED = /^[A-Za-z]{1,20}$/

/**
 * A colour that is safe to write into a presentation attribute, or `fallback`.
 *
 * A WHITELIST, never a blacklist: `url(...)` would make the viewer fetch
 * something, and a quote or an angle bracket would end the attribute. Rather
 * than list what is dangerous, only the few shapes a colour can have pass.
 */
export function safeColor(v: unknown, fallback: string): string {
  if (typeof v !== 'string' || v.length > 64) return fallback
  const c = v.trim()
  return HEX.test(c) || FUNC.test(c) || NAMED.test(c) ? c : fallback
}

// ────────────────────────────────────────────────────────────── measuring

// Characters drawn a full em wide: CJK ideographs, kana, Hangul, full-width
// forms. Between any two of them a line may break, as the scripts allow.
const CJK = '\\u2E80-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFE30-\\uFE4F\\uFF00-\\uFFEF\\u{20000}-\\u{3FFFD}'
const WIDE = new RegExp(`[${CJK}\\u{1F000}-\\u{1FAFF}]`, 'u')
const TOKEN = new RegExp(`( +)|([${CJK}])|([^ ${CJK}]+)`, 'gu')
// Marks, joiners and variation selectors belong to the character before them:
// they take no width and a line never breaks in front of one.
const GLUE = /[\p{M}\u200B-\u200D\uFE00-\uFE0F]/u

function charWidth(ch: string): number {
  if (GLUE.test(ch)) return 0
  if (WIDE.test(ch)) return 1
  if (ch === ' ' || ch === '\u00A0') return 0.28
  if ("ijl.,:;'|!`".includes(ch)) return 0.26
  if ('ftrI()[]{}/\\-"*'.includes(ch)) return 0.34
  if ('mwMW@%'.includes(ch)) return 0.86
  if (ch >= '0' && ch <= '9') return 0.56
  if (ch >= 'A' && ch <= 'Z') return 0.66
  if (ch >= 'a' && ch <= 'z') return 0.53
  return 0.58
}

/**
 * A deterministic stand-in for measureText: a width per class of character,
 * times the size. Close to a system sans-serif, and the same on every machine,
 * which a rig needs and a real font cannot give. Also what an export uses when
 * there is no canvas to measure with.
 */
export const estimate: Measure = (text, size, bold) => {
  let em = 0
  for (const ch of text) em += charWidth(ch)
  return em * size * (bold ? 1.06 : 1)
}

// ─────────────────────────────────────────────────────────────── wrapping

/** The most text and the most lines one label is laid out for. A pasted file
 *  as a label must not hang a render. */
const MAX_CHARS = 20000
const MAX_LINES = 200

/**
 * `text` as the lines it is drawn in.
 *
 * Explicit newlines are kept. Lines break at spaces and between CJK
 * characters; a word wider than the box breaks by characters, always taking at
 * least one, so a width of zero still ends. Spaces at the end of a line are
 * dropped, so they never count toward its width and never push a centred line
 * off centre; spaces at the start of a paragraph are kept, as indentation.
 *
 * The lines hold exactly the characters that are drawn (the ones XML forbids
 * are already gone), so the editor can lay its text box out from them.
 */
export function wrapLines(text: string, maxWidth: number, size: number, bold: boolean, measure: Measure): string[] {
  if (typeof text !== 'string' || text === '') return []
  let cut = text.length > MAX_CHARS
  const src = clean(cut ? text.slice(0, MAX_CHARS) : text)
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(/\t/g, ' ')
  const mw = maxWidth === Infinity ? Infinity : isNum(maxWidth) ? maxWidth : 0
  const width = (s: string): number => {
    const w = measure(s, size, bold)
    return isNum(w) ? w : 0
  }
  const out: string[] = []
  paras: for (const para of src.split('\n')) {
    let line = ''
    let fresh = true // still on the paragraph's first line: leading spaces are indentation
    for (const m of para.matchAll(TOKEN)) {
      const tok = m[0]
      if (m[1] !== undefined) {
        if (line !== '' || fresh) line += tok
        continue
      }
      if (width(line + tok) <= mw) { line += tok; continue }
      if (line.trim() !== '') out.push(line.trimEnd())
      line = ''
      fresh = false
      if (out.length > MAX_LINES) break paras
      if (width(tok) <= mw) { line = tok; continue }
      // one word wider than the box: by characters, at least one per line
      for (const ch of tok) {
        if (line !== '' && !GLUE.test(ch) && !line.endsWith('\u200D') && width(line + ch) > mw) {
          out.push(line)
          line = ch
          if (out.length > MAX_LINES) break paras
        } else line += ch
      }
    }
    out.push(line.trimEnd())
    if (out.length > MAX_LINES) break
  }
  if (out.length > MAX_LINES) cut = true
  if (cut) {
    out.length = Math.min(out.length, MAX_LINES - 1)
    out.push('\u2026')
  }
  return out
}

// ───────────────────────────────────────────────────────────────── shapes

/** Path data may hold only path commands and numbers. kinds.ts and router.ts
 *  are ours, and this is checked anyway: it is the one attribute that is long,
 *  built elsewhere, and written without escaping. */
const PATH_OK = /^[MLHVCSQTAZmlhvcsqtaz0-9eE .,+-]*$/
/** What a route may hold: the router writes lines and cubics only. */
const ROUTE_OK = /^[MLCZmlcz0-9eE .,+-]*$/

/** A box side that can be drawn. parseDoc already guarantees this for a
 *  loaded file; a shape handed over by a peer or a script has not been
 *  through it. */
const side = (v: unknown): number => (isNum(v) && v > 0 ? Math.min(v, 1e7) : 1)

/** The shape with a box that is safe to do geometry on. */
function sane(s: Shape): Shape {
  const ok = isNum(s.x) && isNum(s.y) && isNum(s.w) && s.w > 0 && isNum(s.h) && s.h > 0
    && (s.rot === undefined || isNum(s.rot))
  if (ok) return s
  return { ...s, x: fin(s.x), y: fin(s.y), w: side(s.w), h: side(s.h), rot: isNum(s.rot) ? s.rot : undefined }
}

/** The smallest size a sticky note's text shrinks to. */
const STICKY_FLOOR = 8

export interface LabelLayout {
  /** the wrapped lines, exactly as drawn */
  lines: string[]
  /** the font size used: the item's, or smaller on a sticky note that shrank */
  size: number
  /** the x every line is anchored at */
  x: number
  /** the baseline of the first line */
  y0: number
  /** the distance from one baseline to the next */
  lineHeight: number
  anchor: 'start' | 'middle' | 'end'
}

/**
 * The resolved label of a shape, in the shape's own coordinates. The editor
 * positions its text box from this, so the two can never disagree about where
 * the words are.
 *
 * A STICKY NOTE FITS ITS TEXT: when the wrapped block is taller than the note,
 * the size steps down by a tenth at a time until it fits or reaches 8 px. A
 * note is a fixed square, and one that hides half its words is worse than one
 * with smaller words. Every other kind keeps its size and overflows.
 */
export function labelLayout(s0: Shape, measure: Measure): LabelLayout {
  const s = sane(s0)
  const look = lookOf(s)
  const tb = textBoxOf(s)
  const box: Box = { x: fin(tb.x), y: fin(tb.y), w: Math.max(0, fin(tb.w)), h: Math.max(0, fin(tb.h)) }
  const text = typeof s.text === 'string' ? s.text : ''
  let size = look.size
  let lines = wrapLines(text, box.w, size, look.bold, measure)
  if (s.kind === 'sticky') {
    while (size > STICKY_FLOOR && lines.length * LINE_HEIGHT * size > box.h) {
      size = Math.max(STICKY_FLOOR, size * 0.9)
      lines = wrapLines(text, box.w, size, look.bold, measure)
    }
  }
  const lineHeight = LINE_HEIGHT * size
  const anchor = look.align === 'left' ? 'start' : look.align === 'right' ? 'end' : 'middle'
  const x = anchor === 'start' ? box.x : anchor === 'end' ? box.x + box.w : box.x + box.w / 2
  const top = look.valign === 'top' ? box.y : box.y + (box.h - lines.length * lineHeight) / 2
  return { lines, size, x, y0: top + ASCENT * size, lineHeight, anchor }
}

/** The dash attributes for a stroke. Dotted is zero-length dashes with round
 *  caps: each one is drawn as a dot as wide as the stroke. */
function dashAttrs(dash: 'solid' | 'dashed' | 'dotted', sw: number): string {
  if (dash === 'dashed') return ` stroke-dasharray="${n(sw * 4)} ${n(sw * 3)}"`
  if (dash === 'dotted') return ` stroke-dasharray="0 ${n(sw * 2.2)}" stroke-linecap="round"`
  return ''
}

/** Lines of text as one <text>. Every line carries its own x and y: an empty
 *  line keeps its place that way, where a relative `dy` on an empty <tspan> is
 *  dropped by some renderers. `xml:space` keeps a paragraph's indentation. */
function textMarkup(lines: string[], x: number, y0: number, lineHeight: number, size: number, anchor: string, bold: boolean, color: string): string {
  if (!lines.length) return ''
  let out = `<text font-family="${FONT}" font-size="${n(size)}"${bold ? ' font-weight="600"' : ''} text-anchor="${anchor}" fill="${color}" xml:space="preserve">`
  lines.forEach((line, i) => { out += `<tspan x="${n(x)}" y="${n(y0 + i * lineHeight)}">${esc(line)}</tspan>` })
  return out + '</text>'
}

// ───────────────────────────────────────────────────── fill styles, sketch

const bare = (c: string): boolean => c === '' || /^(none|transparent)$/i.test(c)

/** A colour after safeColor() as a word an id may hold: letters and digits
 *  stay, anything else becomes `_` and its code, so two colours never give
 *  the same word. */
const idWord = (c: string): string => c.toLowerCase().replace(/[^a-z0-9]/g, (ch) => `_${ch.charCodeAt(0).toString(16)}`)

/**
 * The id of a hatch pattern: `bdh`, the item's number (a hash of its id: the
 * id itself never reaches the output), and the two colours. Made of
 * [a-z0-9_] only. Unique per item, so an item's own node always holds the
 * pattern it names; and what the pattern draws is a function of the id.
 */
export function hatchId(itemId: unknown, bg: string, line: string): string {
  return `bdh${hash32(String(itemId)).toString(36)}_${idWord(bg)}_${idWord(line)}`
}

/** Line spacing of a hatch, px. */
const HATCH = 8

/**
 * How a shape's inside is painted: the fill attribute(s), and any <pattern>
 * it names. `fillStyle` absent (or unknown) paints the fill as it always did.
 */
function paintOf(id: unknown, look: Look, kindFill: string, kindStroke: string): { attrs: string; defs: string } {
  const base = safeColor(look.fill, kindFill)
  // the fill colour wins: a solid or half fill with no colour is no fill (kinds.ts filled)
  switch (look.fillStyle) {
    case 'none': return { attrs: ' fill="none"', defs: '' }
    case 'semi': return { attrs: bare(base) ? ` fill="${base}"` : ` fill="${base}" fill-opacity="0.5"`, defs: '' }
    case 'hatch': {
      const st = safeColor(look.stroke, kindStroke)
      const line = bare(st) ? EDGE.stroke : st
      const bg = bare(base) ? 'none' : base
      const pid = hatchId(id, bg, line)
      const defs = `<pattern id="${pid}" patternUnits="userSpaceOnUse" width="${HATCH}" height="${HATCH}" patternTransform="rotate(45)">`
        + (bg === 'none' ? '' : `<rect width="${HATCH}" height="${HATCH}" fill="${bg}"/>`)
        + `<path d="M${HATCH / 2} 0V${HATCH}" stroke="${line}" stroke-width="1.5"/></pattern>`
      return { attrs: ` fill="url(#${pid})"`, defs }
    }
    default: return { attrs: ` fill="${base}"`, defs: '' }
  }
}

/** How far a sketched stroke wanders: more for a thicker line, never more
 *  than a twentieth of the shape's smaller side. */
const sketchAmp = (sw: number, room: number): number => Math.min(0.6 + sw * 0.35, 3, Math.max(0.3, room / 20))

/**
 * A stroke drawn by hand: two passes along `d`, seeded by the item, the
 * second thinner. Empty when `d` cannot be read (the caller draws it clean).
 */
function sketchStrokes(d: string, id: unknown, sw: number, room: number, attrs: string): string {
  const seed = hash32(String(id))
  const amp = sketchAmp(sw, room)
  const a = wobble(d, seed, amp)
  const b = wobble(d, seed2(seed), amp)
  if (!a || !b || !PATH_OK.test(a) || !PATH_OK.test(b)) return ''
  return `<path d="${a}" fill="none" stroke-width="${n(sw)}"${attrs}/>`
    + `<path d="${b}" fill="none" stroke-width="${n(sw * 0.6)}"${attrs}/>`
}

/** Faded items are wrapped in one group, so the outline, the tips and the
 *  label fade as one picture and not as layers showing through each other. */
const faded = (inner: string, opacity: number): string =>
  opacity < 1 ? `<g opacity="${n(opacity)}">${inner}</g>` : inner

/** What a picture's asset key is drawn from: the asset's data: URL (the
 *  export), or a blob: URL minted from it (the canvas). Absent: no pictures,
 *  only their frames (the still in a saved file). */
export type AssetHref = (key: string) => string | undefined

/** A `blob:` URL as a browser mints one for this page: its origin, then a
 *  UUID. Nothing else in it, so nothing can end the attribute. */
const BLOB_URL = /^blob:(?:null|https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?|file:\/\/)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** An href a picture may be drawn from. */
export const safeImageHref = (v: unknown): v is string =>
  typeof v === 'string' && (BLOB_URL.test(v) || isImageDataUrl(v))

/** A picture's box when there is nothing to show in it: a quiet frame with a
 *  small mountain and sun, our own drawing. Paths only. */
function picturePlaceholder(w: number, h: number): string {
  const g = Math.max(4, Math.min(w, h) * 0.34)
  const x = (w - g) / 2, y = (h - g * 0.8) / 2
  const at = (u: number, v: number): string => `${n(x + u * g)} ${n(y + v * g)}`
  const r = g * 0.1
  const sx = x + g * 0.78, sy = y + g * 0.16
  return `<path d="M0 0H${n(w)}V${n(h)}H0Z" fill="#EEF2F8" stroke="#AEB8C6" stroke-width="1" stroke-dasharray="4 3"/>`
    + `<path d="M${at(0, 0.8)}L${at(0.34, 0.36)}L${at(0.56, 0.62)}L${at(0.72, 0.46)}L${at(1, 0.8)}Z" fill="#AEB8C6"/>`
    + `<path d="M${n(sx - r)} ${n(sy)}A${n(r)} ${n(r)} 0 1 0 ${n(sx + r)} ${n(sy)}A${n(r)} ${n(r)} 0 1 0 ${n(sx - r)} ${n(sy)}Z" fill="#AEB8C6"/>`
}

/** A picture, in its own coordinates: an optional fill behind it, the
 *  picture covering its box and cut to it (a box resized out of proportion
 *  crops, it never stretches), an optional outline, the caption. */
function imageMarkup(s: Shape, asset: AssetHref | undefined, measure: Measure, missing?: string): string {
  const look = lookOf(s)
  const box = `M0 0H${n(s.w)}V${n(s.h)}H0Z`
  let out = ''
  const fill = safeColor(look.fill, 'none')
  if (fill !== 'none' && fill !== 'transparent') out += `<path d="${box}" fill="${fill}"/>`
  let href: string | undefined
  try { href = typeof s.src === 'string' && ASSET_KEY.test(s.src) && asset ? asset(s.src) : undefined } catch { href = undefined }
  if (safeImageHref(href)) out += `<image href="${esc(href)}" width="${n(s.w)}" height="${n(s.h)}" preserveAspectRatio="xMidYMid slice"/>`
  else out += (missing && typeof s.src === 'string' ? `<title>${esc(missing)}</title>` : '') + picturePlaceholder(s.w, s.h)
  const stroke = safeColor(look.stroke, 'none')
  if (stroke !== 'none' && look.sw > 0) out += `<path d="${box}" fill="none" stroke="${stroke}" stroke-width="${n(look.sw)}" stroke-linejoin="round"${dashAttrs(look.dash, look.sw)}/>`
  const l = labelLayout(s, measure)
  out += textMarkup(l.lines, l.x, l.y0, l.lineHeight, l.size, l.anchor, look.bold, safeColor(look.color, kindOf('image').color))
  return faded(out, look.opacity)
}

/** What a shape is drawn with besides itself. */
export interface ShapeOpts {
  /** draw its dot votes as a badge (workshop.ts); off in an export unless the
   *  person asks for them */
  votes?: boolean
  /** the voter id whose own dots the badge marks */
  me?: string
  /** what a picture says that is not in this copy */
  missing?: string
}

/**
 * The dot-vote badge: a pill in the shape's top right corner with the number
 * of dots, ringed when `me` has one there. NUMBERS ONLY reach the output: the
 * count is summed from cleaned whole numbers (votes.ts) and the voter ids
 * never leave this function.
 */
export function voteBadge(s: Shape, me?: string): string {
  const votes = votesOf(s)
  let total = 0
  for (const v of votes.values()) total += v
  if (total <= 0) return ''
  const label = total > 999 ? '999+' : String(Math.floor(total))
  const h = 22
  const w = Math.max(h, label.length * 7.6 + 12)
  const x = Math.max(0, fin(s.w) - w - 6)
  const y = 6
  const mine = !!me && (votes.get(me) ?? 0) > 0
  let out = `<g>`
  out += `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${h}" rx="${h / 2}" fill="#2F6FED" stroke="#FFFFFF" stroke-width="1.5"/>`
  if (mine) out += `<rect x="${n(x + 3)}" y="${n(y + 3)}" width="${n(w - 6)}" height="${h - 6}" rx="${(h - 6) / 2}" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>`
  out += `<text x="${n(x + w / 2)}" y="${n(y + 15.5)}" font-family="${FONT}" font-size="12" font-weight="700" text-anchor="middle" fill="#FFFFFF">${label}</text>`
  return out + '</g>'
}

/**
 * One shape, in its OWN coordinates (0…w, 0…h): the outline, then the label.
 * No outer <svg> and no rotation, the caller places and rotates it. Nothing
 * for hit testing is added: that is done from the model, not from the DOM.
 * `asset` resolves a picture's key (absent: pictures are drawn as frames).
 */
export function shapeMarkup(s0: Shape, measure: Measure, assetOrOpts?: AssetHref | ShapeOpts, more: ShapeOpts = {}): string {
  // (integration) draw-images added `asset` and draw-workshop `opts` as the
  // same third argument: a function is the asset lookup, an object the opts
  const asset = typeof assetOrOpts === 'function' ? assetOrOpts : undefined
  const opts = typeof assetOrOpts === 'object' && assetOrOpts ? assetOrOpts : more
  const s = sane(s0)
  if (s.kind === 'image') return imageMarkup(s, asset, measure, opts.missing)
  const kind = kindOf(s.kind)
  const look = lookOf(s)
  if (s.kind === 'ink') return faded(inkMarkup(s, look.stroke, kind.stroke) + labelMarkup(s, measure, safeColor(look.color, kind.color)), look.opacity)
  let d = kind.path(s.w, s.h)
  if (typeof d !== 'string' || !PATH_OK.test(d)) d = `M0 0H${n(s.w)}V${n(s.h)}H0Z`
  const paint = paintOf(s.id, look, kind.fill, kind.stroke)
  const stroke = safeColor(look.stroke, kind.stroke)
  const lines = ` stroke="${stroke}" stroke-linejoin="round"${dashAttrs(look.dash, look.sw)}`
  // sketched: the inside is the clean outline, the stroke is drawn by hand
  const hand = look.sketch && look.sw > 0 && !bare(stroke)
    ? sketchStrokes(d, s.id, look.sw, Math.min(s.w, s.h), lines + (look.dash === 'solid' ? ' stroke-linecap="round"' : ''))
    : ''
  let out = paint.defs + (hand
    ? `<path d="${d}"${paint.attrs} stroke="none"/>` + hand
    : `<path d="${d}"${paint.attrs} stroke="${stroke}" stroke-width="${n(look.sw)}" stroke-linejoin="round"${dashAttrs(look.dash, look.sw)}/>`)
  out += labelMarkup(s, measure, safeColor(look.color, kind.color))
  // the badge is not faded with the shape: a dot is read at full strength
  return faded(out, look.opacity) + (opts.votes ? voteBadge(s, opts.me) : '')
}

function labelMarkup(s: Shape, measure: Measure, color: string): string {
  const l = labelLayout(s, measure)
  return textMarkup(l.lines, l.x, l.y0, l.lineHeight, l.size, l.anchor, lookOf(s).bold, color)
}

/** A freehand stroke: one filled outline (ink.ts), in the stroke colour. A
 *  highlighter is see-through as a whole, so where it crosses itself it is
 *  not darker. A colour of nothing would make the stroke impossible to find,
 *  so it is drawn in the default. */
function inkMarkup(s: Shape, stroke: string, fallback: string): string {
  let d = inkShapePath(s)
  if (!PATH_OK.test(d)) d = ''
  let color = safeColor(stroke, fallback)
  if (color === 'none' || color === 'transparent') color = fallback
  return `<path d="${d}" fill="${color}"${brushOf(s) === 'highlighter' ? ' opacity="0.4"' : ''}/>`
}

// ────────────────────────────────────────────────────────────────── edges

const pt = (p: unknown): Pt | null => {
  const q = p as Pt | null | undefined
  return q && isNum(q.x) && isNum(q.y) ? { x: q.x, y: q.y } : null
}

/** The route as far as it can be trusted: its usable points, and its ends. */
function routePoints(r: Routed): { flat: Pt[]; a: Pt; b: Pt } {
  const flat: Pt[] = []
  if (Array.isArray(r?.flat)) for (const p of r.flat) { const q = pt(p); if (q) flat.push(q) }
  const a = pt(r?.a) ?? flat[0] ?? { x: 0, y: 0 }
  const b = pt(r?.b) ?? flat[flat.length - 1] ?? a
  if (!flat.length) flat.push(a, b)
  return { flat, a, b }
}

const unit = (x: number, y: number): Pt | null => {
  const len = Math.hypot(x, y)
  return isNum(len) && len > 1e-9 ? { x: x / len, y: y / len } : null
}

/** How long a tip is. Never under 8 px, so a hairline still shows which way
 *  it points. */
const tipLen = (sw: number): number => Math.max(8, sw * 4)

/**
 * One tip, drawn with its point AT `p` and pointing along `dir`.
 *
 * Tips are geometry of our own, not <marker>s: a marker is referenced through
 * `url(#id)`, ids are document-global, and the only url() this file writes is
 * a hatch's (`paintOf`).
 * The tip NAME only chooses a branch here; an unknown one draws nothing.
 */
function tipMarkup(tip: unknown, p: Pt, dir: Pt, len: number, stroke: string, sw: number): string {
  // back along the route, and across it
  const bx = -dir.x * len, by = -dir.y * len
  const px = -dir.y * len, py = dir.x * len
  const at = (back: number, across: number): string => `${n(p.x + bx * back + px * across)} ${n(p.y + by * back + py * across)}`
  const line = ` fill="none" stroke="${stroke}" stroke-width="${n(sw)}" stroke-linecap="round" stroke-linejoin="round"/>`
  const solid = ` fill="${stroke}" stroke="${stroke}" stroke-width="${n(sw)}" stroke-linejoin="round"/>`
  switch (tip) {
    case 'arrow': return `<path d="M${at(1, 0.5)}L${at(0, 0)}L${at(1, -0.5)}"${line}`
    case 'triangle': return `<path d="M${at(0, 0)}L${at(1, 0.5)}L${at(1, -0.5)}Z"${solid}`
    case 'diamond': return `<path d="M${at(0, 0)}L${at(0.5, 0.32)}L${at(1, 0)}L${at(0.5, -0.32)}Z"${solid}`
    case 'bar': return `<path d="M${at(0, 0.5)}L${at(0, -0.5)}"${line}`
    case 'dot': {
      // a circle that touches the end point, as two arcs: no <circle>, so the
      // output stays a list of paths
      const r = len * 0.35
      const cx = p.x - dir.x * r, cy = p.y - dir.y * r
      return `<path d="M${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)}Z"${solid}`
    }
    default: return ''
  }
}

/** The widest an edge label wraps to. */
const EDGE_LABEL_W = 160

/**
 * One connector, in PAGE coordinates: the route, its two tips, its label.
 *
 * `plate` is the colour behind the label (the page's, normally), so the line
 * does not run through the words.
 */
export function edgeMarkup(e: Edge, r: Routed, measure: Measure, plate?: string): string {
  const look = lookOf(e)
  const stroke = safeColor(look.stroke, EDGE.stroke)
  const { flat, a, b } = routePoints(r)
  // The route is written as the router made it only when it is nothing but
  // path commands and numbers. Otherwise it is rebuilt from the polyline,
  // through n(), which is correct for straight and elbow routes and close
  // for a curve.
  const d = typeof r?.d === 'string' && r.d !== '' && ROUTE_OK.test(r.d)
    ? r.d
    : flat.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join('')
  const dash = look.dash === 'dashed' ? dashAttrs('dashed', look.sw) : look.dash === 'dotted' ? ` stroke-dasharray="0 ${n(look.sw * 2.2)}"` : ''
  // sketched: the router's line, drawn by hand; the tips stay clean
  const hand = look.sketch && look.sw > 0 && !bare(stroke)
    ? sketchStrokes(d, e.id, look.sw, Infinity, ` stroke="${stroke}" stroke-linejoin="round" stroke-linecap="round"${dash}`)
    : ''
  let out = hand || `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${n(look.sw)}"`
    + ` stroke-linejoin="round" stroke-linecap="round"${dash}/>`

  // The start tip points OUT of the route, against the direction it leaves
  // in; the end tip points the way the route arrives.
  const len = tipLen(look.sw)
  const last = flat.length - 1
  const da = pt(r?.da)
  const db = pt(r?.db)
  const dirA = (da && unit(-da.x, -da.y)) ?? unit(flat[0].x - flat[Math.min(1, last)].x, flat[0].y - flat[Math.min(1, last)].y) ?? { x: -1, y: 0 }
  const dirB = (db && unit(db.x, db.y)) ?? unit(flat[last].x - flat[Math.max(0, last - 1)].x, flat[last].y - flat[Math.max(0, last - 1)].y) ?? { x: 1, y: 0 }
  out += tipMarkup(e.start === undefined ? 'none' : e.start, a, dirA, len, stroke, look.sw)
  out += tipMarkup(e.end === undefined ? 'arrow' : e.end, b, dirB, len, stroke, look.sw)

  const lines = typeof e.text === 'string' ? wrapLines(e.text, EDGE_LABEL_W, look.size, look.bold, measure) : []
  if (lines.length) {
    const c = pt(r?.label) ?? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    let widest = 0
    for (const line of lines) {
      const w = measure(line, look.size, look.bold)
      if (isNum(w) && w > widest) widest = w
    }
    const lh = LINE_HEIGHT * look.size
    const padX = 6, padY = 3
    const w = Math.min(widest, 4000) + padX * 2
    const h = lines.length * lh + padY * 2
    out += `<rect x="${n(c.x - w / 2)}" y="${n(c.y - h / 2)}" width="${n(w)}" height="${n(h)}" rx="4" fill="${safeColor(plate, '#FFFFFF')}"/>`
    out += textMarkup(lines, c.x, c.y - h / 2 + padY + ASCENT * look.size, lh, look.size, 'middle', look.bold, safeColor(look.color, EDGE.color))
  }
  return faded(out, look.opacity)
}

// ────────────────────────────────────────────────────────────────── pages

/**
 * The bounds of a shape on the page: its rotated box, and its label box when
 * it has a label. For every kind but a frame the label box is inside the
 * outline and adds nothing; a frame's title sits ABOVE it and would be cut off
 * an export without this.
 */
function shapeBox(s0: Shape): Box {
  const s = sane(s0)
  const base = shapeBounds(s)
  if (typeof s.text !== 'string' || s.text === '') return base
  const tb = textBoxOf(s)
  if (!(isNum(tb.x) && isNum(tb.y) && isNum(tb.w) && isNum(tb.h))) return base
  const rad = ((s.rot ?? 0) * Math.PI) / 180
  const cos = Math.cos(rad), sin = Math.sin(rad)
  const cx = s.w / 2, cy = s.h / 2
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [lx, ly] of [[tb.x, tb.y], [tb.x + tb.w, tb.y], [tb.x, tb.y + tb.h], [tb.x + tb.w, tb.y + tb.h]]) {
    const px = s.x + cx + (lx - cx) * cos - (ly - cy) * sin
    const py = s.y + cy + (lx - cx) * sin + (ly - cy) * cos
    x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py)
  }
  return unionBox([base, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }]) ?? base
}

/** The bounds of a routed edge: the route's box grown by the tip length, so a
 *  tip that sticks out sideways is inside. */
function edgeBox(e: Edge, r: Routed): Box {
  const grow = tipLen(lookOf(e).sw)
  const rb = r?.box
  let box: Box
  if (rb && isNum(rb.x) && isNum(rb.y) && isNum(rb.w) && isNum(rb.h) && rb.w >= 0 && rb.h >= 0) box = rb
  else {
    const { flat } = routePoints(r)
    box = unionBox(flat.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })))!
  }
  return { x: box.x - grow, y: box.y - grow, w: box.w + grow * 2, h: box.h + grow * 2 }
}

type Drawn = { shape: Shape; box: Box } | { edge: Edge; routed: Routed; box: Box }

/** The items to draw, in z-order, each with its bounds. The router is asked
 *  for each edge ONCE, here. */
function collect(page: Page, route: (e: Edge) => Routed, ids?: ReadonlySet<string>): Drawn[] {
  const out: Drawn[] = []
  if (!Array.isArray(page?.shapes)) return out
  for (const it of page.shapes) {
    if (!it || typeof it !== 'object') continue
    if (ids && !ids.has(it.id)) continue
    if (isEdge(it)) {
      const routed = route(it)
      out.push({ edge: it, routed, box: edgeBox(it, routed) })
    } else out.push({ shape: it, box: shapeBox(it) })
  }
  return out
}

/**
 * The bounds of the chosen items (all of them, or only `ids`), or null when
 * there are none. The same computation `pageSvg` sizes its picture with.
 */
export function itemsBounds(page: Page, route: (e: Edge) => Routed, ids?: ReadonlySet<string>): Box | null {
  return unionBox(collect(page, route, ids).map((d) => d.box))
}

export interface PageSvgOpts {
  /** draw only these items; an edge is drawn only when it is itself listed */
  ids?: ReadonlySet<string>
  /** space around the items, px; absent = 24 */
  pad?: number
  /** a colour behind everything; absent or null = transparent */
  bg?: string | null
  /** draw dot votes (workshop.ts) as badges; absent = not, an export leaves
   *  them out unless the person asks for them */
  votes?: boolean
  /** read out by assistive technology as the picture's name and description */
  title?: string
  desc?: string
  /** a picture's key to its data: URL; absent = pictures as empty frames */
  assets?: AssetHref
}

/**
 * A page, or a selection from it, as a COMPLETE standalone SVG document, with
 * the box it shows. An empty page or selection is still a valid, small SVG.
 */
export function pageSvg(page: Page, route: (e: Edge) => Routed, measure: Measure, opts: PageSvgOpts = {}): { svg: string; box: Box } {
  const drawn = collect(page, route, opts.ids)
  const pad = isNum(opts.pad) && opts.pad >= 0 ? Math.min(opts.pad, 10000) : 24
  const b = unionBox(drawn.map((d) => d.box)) ?? { x: 0, y: 0, w: 0, h: 0 }
  const box: Box = {
    x: fin(b.x - pad), y: fin(b.y - pad),
    w: Math.max(1, fin(b.w + pad * 2)), h: Math.max(1, fin(b.h + pad * 2)),
  }
  const bg = opts.bg == null ? '' : safeColor(opts.bg, '')
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(box.x)} ${n(box.y)} ${n(box.w)} ${n(box.h)}" width="${n(box.w)}" height="${n(box.h)}" role="img">`
  if (typeof opts.title === 'string' && opts.title) svg += `<title>${esc(opts.title)}</title>`
  if (typeof opts.desc === 'string' && opts.desc) svg += `<desc>${esc(opts.desc)}</desc>`
  if (bg) svg += `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.w)}" height="${n(box.h)}" fill="${bg}"/>`
  // the plate behind an edge label matches what is behind the edge
  const plate = bg && bg !== 'none' && bg !== 'transparent' ? bg : undefined
  for (const d of drawn) {
    if ('edge' in d) { svg += edgeMarkup(d.edge, d.routed, measure, plate); continue }
    const s = sane(d.shape)
    const rot = isNum(s.rot) && s.rot % 360 !== 0 ? ` rotate(${n(s.rot)} ${n(s.w / 2)} ${n(s.h / 2)})` : ''
    svg += `<g transform="translate(${n(s.x)} ${n(s.y)})${rot}">${shapeMarkup(s, measure, opts.assets, { votes: opts.votes === true })}</g>`
  }
  return { svg: svg + '</svg>', box }
}
