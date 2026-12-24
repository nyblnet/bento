// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A PAGE AS A WORD DOCUMENT — Save ▾ → "Export page as Word (.docx)…".
//
// A minimal, valid OOXML package written in the browser with nothing new in
// the bundle: the parts are strings built here, and the container is the
// kernel's ZIP writer (kernel/src/convert/zip.ts, the one bento/dash and the
// convert engine already use — DEFLATE through CompressionStream, STORED where
// that is missing, CRC-32 on every part).
//
// WHAT COMES ACROSS, AS WORD'S OWN THINGS rather than look-alikes, so the file
// behaves in Word the way its reader expects: headings are Heading 1–3 (the
// navigation pane and a table of contents find them), lists are real numbering
// (numbering.xml — nesting kept, a numbered list restarts at 1), footnotes are
// Word footnotes, links are hyperlinks, a table is a table with a repeating
// header row, a picture is an inline picture. To-dos are ☐/☑, a quote is a
// ruled paragraph, code is monospace on a tint, a callout is a tinted box that
// says its kind in words, a divider is a rule.
//
// XML-ESCAPED, ALWAYS. Every string out of the document goes through `x()`,
// which escapes the five XML specials AND drops the characters XML 1.0 forbids
// (a stray U+0001 in a paragraph makes Word refuse the whole file as corrupt —
// it is not a rendering glitch, it is "Word found unreadable content").
//
// PURE: `docxParts` returns the parts and the rig reads them without a ZIP;
// `pageToDocx` zips them. Drawings of charts, canvases and board-like views
// (exportimage.ts) and PNG stand-ins for pictures Word cannot show (WebP, SVG)
// are made in the browser and handed in.

import { headerLength } from './fields.ts'
import { relCtx, type RelCtx } from './relations.ts'
import { trashedIds } from './trash.ts'
import { outlineOf } from './nav.ts'
import { sourceOf } from './mathtex.ts'
import { diagramSource } from './diagram/source.ts'
import type { Page, SpacesDoc } from './model.ts'
import { linkCard } from './model.ts'
import { t } from './i18n.ts'
import { TONE, mediaPlayback } from './blocks.ts'
import { tokenize } from './highlight.ts'
import { viewEmbed, anchorOf } from './embed.ts'
import { fieldByKey } from './fields.ts'
import { noteOf } from './footnotes.ts'
import { PLAIN, resolvePageDesign, type Design } from './designs.ts'
import { writeZip, type ZipEntry } from '../../kernel/src/convert/zip.ts'
import {
  exportPages, blockTree, inlineSegs, plainText, notesOnPage, pictureOf, remoteHost, viewTable, inkOf, propText, workedOut, embedWhy,
  LIST_KIND, type BlockNode, type Seg, type PageNotes, type Picture,
} from './exportcommon.ts'

export interface DocxExportOpts {
  subtree?: boolean
  /** drawings of figure blocks, by block id (exportimage.ts) — PNG */
  figures?: ReadonlyMap<string, Picture>
  /** PNG stand-ins for pictures Word cannot show, by their `src` */
  rasters?: ReadonlyMap<string, Picture>
  /** 'letter' where the reader's region prints on it; A4 everywhere else */
  paper?: 'a4' | 'letter'
  /** the created/modified stamp; fixed in the rig so the bytes are stable */
  now?: Date
}

export interface DocxStats { pages: number; pictures: number; remote: number; footnotes: number }

// ---- escaping -------------------------------------------------------------------

/**
 * Text or an attribute value, for XML. Characters XML 1.0 does not allow at all
 * — C0 controls other than tab/LF/CR, lone surrogates, U+FFFE/U+FFFF — are
 * dropped, because escaping cannot make them legal and one of them is enough
 * for Word to reject the package.
 */
export const x = (s: string): string =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const HEX6 = /^#([0-9a-f]{6})$/i
/** `#rrggbb` → `RRGGBB` for w:color, or the fallback. */
const hex = (v: string | undefined, fallback: string): string => {
  const m = v ? HEX6.exec(v) : null
  return m ? m[1].toUpperCase() : fallback
}
/** Mix two `RRGGBB`s, `p` of the first. */
const mix = (a: string, b: string, p: number): string => {
  const n = (s: string, i: number) => parseInt(s.slice(i, i + 2), 16)
  return [0, 2, 4].map((i) => Math.round(n(a, i) * p + n(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('').toUpperCase()
}

// ---- namespaces -------------------------------------------------------------------

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

// ---- fonts -----------------------------------------------------------------------------

/** A design's font name → a family Word has. The stacks are system stacks
 *  (designs.ts FONT_STACKS); a document has to name ONE face. */
function wordFont(ref: string, role: 'body' | 'display' | 'mono'): string {
  if (role === 'mono') return ref === 'typewriter' ? 'Courier New' : 'Consolas'
  switch (ref) {
    case 'transitional': return 'Cambria'
    case 'oldstyle': return 'Palatino Linotype'
    case 'news': return 'Georgia'
    case 'mono': return 'Consolas'
    case 'typewriter': return 'Courier New'
    case 'condensed': return 'Arial Narrow'
    case 'grotesk': return 'Arial'
    default: return 'Calibri'
  }
}

// ---- the writer -------------------------------------------------------------------------

interface Box { line: string; fill: string }

interface Ctx {
  doc: SpacesDoc
  opts: DocxExportOpts
  /** relationships of document.xml, in order; rId1.. are fixed parts */
  rels: Array<{ id: string; type: string; target: string; external?: boolean }>
  media: ZipEntry[]
  /** page id → bookmark name */
  pageMark: Map<string, string>
  blockMark: Map<string, string>
  bookmarkSeq: number
  /** numbering instances (w:num) after the shared bullet one: abstract ids */
  nums: number[]
  footnotes: string[]
  pictureSeq: number
  stats: DocxStats
  notes?: PageNotes
  /** paragraph decoration for a block inside a callout or a quote */
  box?: Box
  quote?: boolean
  indent: number
  ink: string
  accent: string
  muted: string
  soft: string
  rule: string
  rtl: boolean
  width: number
  chain: string[]
  rel: RelCtx
  trash: ReadonlySet<string>
}

/**
 * An outward address as a relationship target Word will open, or ''.
 *
 * The href already passed the allowlist (https/http/mailto); this is about the
 * PACKAGE. An external target is parsed as a URI when the file opens, and one
 * that is not a URI — a space in the host, a stray bracket — is reported as a
 * malformed hyperlink and the document as unreadable. The WHATWG parser
 * percent-encodes what it can; what it cannot parse keeps its words and loses
 * the link, the same rule as a `javascript:` one.
 */
export function wordTarget(href: string): string {
  try {
    const u = new URL(href)
    if (u.protocol !== 'https:' && u.protocol !== 'http:' && u.protocol !== 'mailto:') return ''
    // an opaque path (mailto:) is left as written by the parser: whatever
    // RFC 3986 does not allow is percent-encoded here
    return u.href.replace(/[^A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/gu, (ch) => encodeURIComponent(ch))
  } catch { return '' }
}

const rel = (c: Ctx, type: string, target: string, external = false): string => {
  const id = `rId${c.rels.length + 1}`
  c.rels.push({ id, type, target, external })
  return id
}

interface Para {
  style?: string
  num?: { id: number; lvl: number }
  keepNext?: boolean
  pageBreak?: boolean
  border?: string
  shd?: string
  spacing?: string
  indent?: number
  hanging?: number
  jc?: string
}

/** pPr, in the schema's order (CT_PPrBase): Word rejects out-of-order children. */
function pPr(p: Para, c: Ctx): string {
  let s = ''
  if (p.style) s += `<w:pStyle w:val="${p.style}"/>`
  if (p.keepNext) s += '<w:keepNext/>'
  if (p.pageBreak) s += '<w:pageBreakBefore/>'
  if (p.num) s += `<w:numPr><w:ilvl w:val="${Math.min(8, p.num.lvl)}"/><w:numId w:val="${p.num.id}"/></w:numPr>`
  const box = c.box
  const border = p.border ?? (box ? `<w:pBdr><w:left w:val="single" w:sz="${c.quote ? 18 : 24}" w:space="8" w:color="${box.line}"/></w:pBdr>` : '')
  s += border
  const shd = p.shd ?? (box && box.fill ? box.fill : '')
  if (shd) s += `<w:shd w:val="clear" w:color="auto" w:fill="${shd}"/>`
  if (c.rtl) s += '<w:bidi/>'
  if (p.spacing) s += p.spacing
  const left = (p.indent ?? 0) + (p.num ? 0 : c.indent)
  if (left || p.hanging) s += `<w:ind w:left="${left}"${p.hanging ? ` w:hanging="${p.hanging}"` : ''}/>`
  if (p.jc) s += `<w:jc w:val="${p.jc}"/>`
  return s ? `<w:pPr>${s}</w:pPr>` : ''
}

const para = (p: Para, runs: string, c: Ctx): string => `<w:p>${pPr(p, c)}${runs}</w:p>`

interface RunStyle { style?: string; font?: string; bold?: boolean; italic?: boolean; strike?: boolean; color?: string; size?: number; highlight?: string; underline?: string; shd?: string; vert?: 'superscript' | 'subscript' }

/** rPr, in the schema's order (CT_RPr). */
function rPr(r: RunStyle): string {
  let s = ''
  if (r.style) s += `<w:rStyle w:val="${r.style}"/>`
  if (r.font) s += `<w:rFonts w:ascii="${x(r.font)}" w:hAnsi="${x(r.font)}" w:cs="${x(r.font)}"/>`
  if (r.bold) s += '<w:b/><w:bCs/>'
  if (r.italic) s += '<w:i/><w:iCs/>'
  if (r.strike) s += '<w:strike/>'
  if (r.color) s += `<w:color w:val="${r.color}"/>`
  if (r.size) s += `<w:sz w:val="${r.size}"/><w:szCs w:val="${r.size}"/>`
  if (r.highlight) s += `<w:highlight w:val="${r.highlight}"/>`
  if (r.underline) s += `<w:u w:val="single"${r.underline !== 'auto' ? ` w:color="${r.underline}"` : ''}/>`
  if (r.shd) s += `<w:shd w:val="clear" w:color="auto" w:fill="${r.shd}"/>`
  if (r.vert) s += `<w:vertAlign w:val="${r.vert}"/>`
  return s ? `<w:rPr>${s}</w:rPr>` : ''
}

/** Text as one or more runs: tabs are <w:tab/>, newlines are <w:br/>. */
function textRuns(text: string, r: RunStyle): string {
  if (!text) return ''
  const props = rPr(r)
  let out = ''
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    if (i > 0) out += `<w:r>${props}<w:br/></w:r>`
    const parts = line.split('\t')
    parts.forEach((part, j) => {
      if (j > 0) out += `<w:r>${props}<w:tab/></w:r>`
      if (part) out += `<w:r>${props}<w:t xml:space="preserve">${x(part)}</w:t></w:r>`
    })
  })
  return out
}

/** A footnote, as Word's own: its text goes to footnotes.xml, a reference here. */
function footnoteRef(label: string, c: Ctx): string {
  const id = c.footnotes.length + 1
  const text = noteOf(c.doc, label) ?? ''
  const body = inlineSegs(text).map((s) => (s.br ? '<w:r><w:br/></w:r>' : textRuns(s.text, segStyle(s, c)))).join('')
  c.footnotes.push(`<w:footnote w:id="${id}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>`
    + `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>${body}</w:p></w:footnote>`)
  c.stats.footnotes++
  return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`
}

function segStyle(s: Seg, c: Ctx): RunStyle {
  const r: RunStyle = {}
  if (s.strong) r.bold = true
  if (s.em) r.italic = true
  if (s.s) r.strike = true
  if (s.u) r.underline = 'auto'
  if (s.sup) r.vert = 'superscript'
  if (s.sub) r.vert = 'subscript'
  if (s.code) r.style = 'CodeChar'
  const ink = inkOf(s.ink)
  if (ink) r.color = hex(ink, c.ink)
  if (s.mark !== undefined) {
    // SHADING, not Word's highlight: highlight is a closed set of sixteen
    // saturated colours (a blue band would be cyan), shading takes the tint
    // the page draws — the palette hue, or the accent, mixed into white
    const band = inkOf(s.mark)
    r.shd = band ? mix(hex(band, '5B6472'), 'FFFFFF', 0.22) : mix(c.accent, 'FFFFFF', 0.3)
  }
  return r
}

/** Inline html → runs, hyperlinks and footnote references. */
function runs(html: unknown, c: Ctx, base: RunStyle = {}): string {
  let out = ''
  const segs = inlineSegs(html, c.notes)
  // a footnote's LABEL, from its number, for the reference's text
  const byNum = new Map<number, string>()
  if (c.notes) for (const [label, n] of c.notes.num) byNum.set(n, label)
  for (const s of segs) {
    if (s.note !== undefined) { out += footnoteRef(byNum.get(s.note) ?? '', c); continue }
    if (s.br) { out += '<w:r><w:br/></w:r>'; continue }
    const st = { ...base, ...segStyle(s, c) }
    const to = s.href ? wordTarget(s.href) : ''
    if (to) {
      const id = rel(c, `${REL}/hyperlink`, to, true)
      out += `<w:hyperlink r:id="${id}">${textRuns(s.text, { ...st, style: st.style ?? 'Hyperlink' })}</w:hyperlink>`
    } else if (s.page) {
      const mark = (s.block && c.blockMark.get(s.block)) || c.pageMark.get(s.page)
      out += mark
        ? `<w:hyperlink w:anchor="${mark}">${textRuns(s.text, { ...st, style: st.style ?? 'Hyperlink' })}</w:hyperlink>`
        : textRuns(s.text, st)
    } else out += textRuns(s.text, st)
  }
  return out
}

/** A bookmark around nothing, for a link to land on. Names are minted here. */
function bookmark(name: string | undefined, c: Ctx): string {
  if (!name) return ''
  const id = c.bookmarkSeq++
  return `<w:bookmarkStart w:id="${id}" w:name="${name}"/><w:bookmarkEnd w:id="${id}"/>`
}

const EMU = 9525
/** An inline picture run. `pct` is the block's width as a % of the column. */
function pictureRun(p: Picture, alt: string, c: Ctx, pct?: unknown): string {
  const ext = p.mime === 'image/png' ? 'png' : p.mime === 'image/jpeg' ? 'jpeg' : 'gif'
  const n = ++c.pictureSeq
  const name = `media/image${n}.${ext}`
  c.media.push({ name: `word/${name}`, data: p.bytes })
  const id = rel(c, `${REL}/image`, name)
  // fit the column, never upscale past the picture's own size
  const colPx = (c.width - c.indent) / 15
  const want = typeof pct === 'number' && Number.isFinite(pct) ? colPx * Math.max(10, Math.min(100, pct)) / 100 : colPx
  const w0 = p.w || 480, h0 = p.h || 320
  const w = Math.min(w0, want)
  const h = (h0 * w) / w0
  const cx = Math.max(1, Math.round(w * EMU)), cy = Math.max(1, Math.round(h * EMU))
  c.stats.pictures++
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${n}" name="Picture ${n}" descr="${x(alt)}"/>`
    + `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${A}" noChangeAspect="1"/></wp:cNvGraphicFramePr>`
    + `<a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}">`
    + `<pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${ext}" descr="${x(alt)}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
}

/** The picture Word can show for a src: PNG/JPEG/GIF as they are, else the stand-in. */
function wordPicture(src: string, c: Ctx): Picture | null {
  const p = pictureOf(src, c.doc)
  if (!p) return null
  if (p.mime === 'image/png' || p.mime === 'image/jpeg' || p.mime === 'image/gif') return p
  return c.opts.rasters?.get(src) ?? null
}

const note = (text: string, c: Ctx): string => para({ style: 'Caption' }, textRuns(text, { italic: true }), c)

function table(rows: string[][], header: boolean, weights: number[], align: string[], c: Ctx, cell: (v: string, head: boolean) => string): string {
  const w = Math.max(1, ...rows.map((r) => r.length))
  const total = c.width - c.indent
  const sum = weights.slice(0, w).reduce((a, b) => a + b, 0) || w
  const cols = Array.from({ length: w }, (_, i) => Math.max(400, Math.round((total * (weights[i] ?? 1)) / sum)))
  let s = `<w:tbl><w:tblPr><w:tblStyle w:val="BentoTable"/><w:tblW w:w="${cols.reduce((a, b) => a + b, 0)}" w:type="dxa"/>`
  if (c.indent) s += `<w:tblInd w:w="${c.indent}" w:type="dxa"/>`
  s += '<w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>'
  s += '<w:tblGrid>' + cols.map((cw) => `<w:gridCol w:w="${cw}"/>`).join('') + '</w:tblGrid>'
  const saved = { box: c.box, indent: c.indent, quote: c.quote }
  c.box = undefined; c.indent = 0; c.quote = false
  rows.forEach((r, i) => {
    const head = header && i === 0
    s += '<w:tr>' + (head ? '<w:trPr><w:tblHeader/></w:trPr>' : '')
    for (let j = 0; j < w; j++) {
      const jc = align[j] === 'center' ? 'center' : align[j] === 'right' ? 'right' : ''
      s += `<w:tc><w:tcPr><w:tcW w:w="${cols[j]}" w:type="dxa"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="${c.soft}"/>` : ''}</w:tcPr>`
        + para({ style: 'TableText', ...(jc ? { jc } : {}) }, cell(r[j] ?? '', head), c) + '</w:tc>'
    }
    s += '</w:tr>'
  })
  Object.assign(c, saved)
  // a paragraph after every table: two tables in a row would otherwise merge
  return s + '</w:tbl>' + para({ spacing: '<w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/>' }, '', c)
}

/** Shift the left edge for a nested block (toggle, embed, canvas). */
function nested(c: Ctx, by: number, fn: () => string): string {
  c.indent += by
  try { return fn() } finally { c.indent -= by }
}

function block(n: BlockNode, c: Ctx): string {
  const b = n.b
  const mark = bookmark(c.blockMark.get(b.id), c)
  const kids = () => nodes(n.kids, c, 0)
  switch (b.type) {
    case 'p': return para({}, mark + runs(b.html, c), c) + kids()
    case 'h1': case 'h2': case 'h3': {
      const lvl = b.type.slice(1)
      return para({ style: `Heading${lvl}` }, mark + runs(b.html, c), c) + kids()
    }
    case 'quote': {
      const saved = { box: c.box, quote: c.quote }
      c.box = { line: c.rule, fill: c.box?.fill ?? '' }
      c.quote = true
      try { return para({ style: 'Quote' }, mark + runs(b.html, c), c) + kids() } finally { Object.assign(c, saved) }
    }
    case 'divider':
      return para({ border: `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${c.rule}"/></w:pBdr>`,
        spacing: '<w:spacing w:before="120" w:after="240"/>' }, mark, c)
    case 'code': {
      const text = plainText(b.html)
      let body = ''
      let at = 0
      const tone: Record<string, RunStyle> = {
        c: { color: c.muted, italic: true }, s: { color: '1C6B4B' }, n: { color: '7A5200' },
        k: { color: '6B3FA0' }, l: { color: '0D6382' }, p: { color: '1C4FB5' },
      }
      for (const tok of tokenize(text, b.lang)) {
        if (tok.a > at) body += textRuns(text.slice(at, tok.a), {})
        body += textRuns(text.slice(tok.a, tok.b), tok.k ? tone[tok.k] ?? {} : {})
        at = tok.b
      }
      if (at < text.length) body += textRuns(text.slice(at), {})
      return para({ style: 'Code' }, mark + body, c)
    }
    case 'callout': {
      const raw = typeof b.tone === 'string' ? b.tone : 'note'
      const known = TONE.has(raw) ? raw : 'note'
      const pal = designOf(c)
      const key = `tone${known[0].toUpperCase()}${known.slice(1)}` as keyof Design['light']
      const hue = hex(pal.light[key] ?? '#7d9cbd', '7D9CBD')
      const saved = { box: c.box, quote: c.quote }
      c.box = { line: hue, fill: mix(hue, 'FFFFFF', 0.13) }
      c.quote = false
      try {
        const word = toneWord(raw)
        const icon = typeof b.icon === 'string' && b.icon && !/^[a-z][A-Za-z]+$/.test(b.icon) ? [...b.icon].slice(0, 2).join('') + ' ' : ''
        let s = para({ keepNext: true }, mark + textRuns(icon + word, { bold: true, color: mix(hue, c.ink, 0.5), size: 19 }), c)
        if (plainText(b.html).trim()) s += para({}, runs(b.html, c), c)
        return s + kids()
      } finally { Object.assign(c, saved) }
    }
    case 'toggle':
      return para({ keepNext: true }, mark + textRuns('▾ ', { color: c.muted }) + runs(b.html, c, { bold: true }), c)
        + nested(c, 360, kids)
    case 'table': {
      const rows = Array.isArray(b.rows) ? (b.rows as unknown[]).filter(Array.isArray).map((r) => (r as unknown[]).map((v) => (typeof v === 'string' ? v : ''))) : []
      if (!rows.length) return para({}, mark + runs(b.html, c), c)
      const weights = Array.isArray(b.cols) ? (b.cols as unknown[]).map((v) => (typeof v === 'number' && v > 0 && Number.isFinite(v) ? v : 1)) : []
      const align = Array.isArray(b.colAlign) ? (b.colAlign as unknown[]).map(String) : []
      return (mark ? para({}, mark, c) : '') + table(rows, b.header !== false, weights, align, c, (v, head) => runs(v, c, head ? { bold: true } : {}))
    }
    case 'image': {
      const src = String(b.src ?? '')
      const p = wordPicture(src, c)
      const cap = b.caption ? para({ style: 'Caption' }, runs(b.caption, c), c) : ''
      if (p) return para({ keepNext: !!cap }, mark + pictureRun(p, String(b.alt ?? ''), c, b.width), c) + cap
      const host = src ? remoteHost(src, c.doc) : ''
      if (host) c.stats.remote++
      return note(host ? t('Image from {host}', { host }) : (String(b.alt ?? '') || t('Image')), c) + cap
    }
    case 'media': {
      const play = mediaPlayback(b)
      const word = play.kind === 'audio' ? t('Audio') : t('Video')
      const poster = wordPicture(String(b.poster ?? ''), c)
      const cap = b.caption ? para({ style: 'Caption' }, runs(b.caption, c), c) : ''
      if (poster) return para({ keepNext: true }, mark + pictureRun(poster, word, c, b.width), c) + (cap || note(word, c))
      return note(word, c) + cap
    }
    case 'pagelink': {
      const target = String(b.page ?? '')
      const page = c.trash.has(target) ? undefined : c.doc.pages.find((p) => p.id === target)
      const title = page?.title || t('Untitled')
      const bm = page ? c.pageMark.get(page.id) : undefined
      const text = textRuns('→ ' + title, { style: bm ? 'Hyperlink' : undefined })
      return para({}, mark + (bm ? `<w:hyperlink w:anchor="${bm}">${text}</w:hyperlink>` : text), c)
    }
    case 'embed': {
      const view = viewEmbed(b, c.doc, c.chain)
      if (!view.ok) return note(embedWhy(view.why, view.anchor), c)
      const anchor = anchorOf(b)
      const head = para({ style: 'Caption', keepNext: true }, mark + textRuns(anchor ? `${view.page.title} › ${anchor}` : view.page.title, {}), c)
      c.chain.push(view.key)
      try {
        const saved = { box: c.box, quote: c.quote }
        c.box = { line: c.accent, fill: c.box?.fill ?? '' }
        c.quote = true
        try { return head + nodes(blockTree({ ...view.page, blocks: view.blocks }), c, 0) } finally { Object.assign(c, saved) }
      } finally { c.chain.pop() }
    }
    case 'link': {
      const card = linkCard(b)
      const title = card.title || t('A link with nothing in it yet')
      const to = card.url ? wordTarget(card.url) : ''
      let s = to
        ? para({}, mark + `<w:hyperlink r:id="${rel(c, `${REL}/hyperlink`, to, true)}">${textRuns(title, { style: 'Hyperlink', bold: true })}</w:hyperlink>`, c)
        : para({}, mark + textRuns(title, { bold: true }), c)
      if (card.desc) s += para({}, textRuns(card.desc, {}), c)
      if (card.site || card.url) s += para({ style: 'Caption' }, textRuns(card.site || card.url, {}), c)
      return s
    }
    case 'prop': {
      const key = String((b as { key?: unknown }).key ?? '')
      const f = fieldByKey(c.doc, key)
      const label = typeof f?.label === 'string' && f.label ? f.label : key
      return propPara(label, propText(c.rel, c.doc.pages.find((p) => p.blocks.includes(b)), f, (b as { value?: unknown }).value), c, mark)
    }
    // Word has no columns inside a page of text that would not reflow the rest
    // of it, so side by side reads in order: the first column, then the next
    case 'columns': case 'column': return (mark ? para({}, mark, c) : '') + kids()
    case 'toc':
      return outlineOf(c.doc.pages.find((p) => p.blocks.includes(b))).map((h, i) => {
        const to = c.blockMark.get(h.id)
        const text = textRuns(h.text, to ? { style: 'Hyperlink' } : {})
        return nested(c, (h.level - 1) * 280, () => para({ spacing: '<w:spacing w:before="0" w:after="40"/>' }, (i ? '' : mark) + (to ? `<w:hyperlink w:anchor="${to}">${text}</w:hyperlink>` : text), c))
      }).join('') || para({}, mark, c)
    case 'chart': case 'canvas': case 'view': case 'diagram': case 'math':
      return figure(n, c, mark)
    default:
      return para({}, mark + runs(b.html, c), c) + kids()
  }
}

const propPara = (label: string, v: string, c: Ctx, mark = ''): string =>
  para({ spacing: '<w:spacing w:before="0" w:after="40"/>' }, mark + textRuns(label + ': ', { color: c.muted }) + textRuns(v, {}), c)

function designOf(c: Ctx): Design {
  return resolvePageDesign(c.doc, c.chain[0])?.design ?? PLAIN
}

function figure(n: BlockNode, c: Ctx, mark: string): string {
  const b = n.b
  const source = b.type === 'diagram' ? diagramSource(b.html) : b.type === 'math' ? sourceOf(b.html) : undefined
  const title = source === undefined ? plainText(b.html).trim() : b.type === 'math' ? source.trim() : ''
  const drawn = c.opts.figures?.get(b.id)
  if (drawn && (drawn.mime === 'image/png' || drawn.mime === 'image/jpeg')) {
    const alt = title || (b.type === 'chart' ? t('Chart') : b.type === 'canvas' ? t('Canvas') : b.type === 'diagram' ? t('Diagram') : b.type === 'math' ? t('Equation') : t('Issues'))
    return para({}, mark + pictureRun(drawn, alt, c), c)
  }
  if (source !== undefined) return para({ style: 'Code' }, mark + textRuns(source, {}), c)
  if (b.type === 'view') {
    const v = viewTable(c.doc, b, t('Untitled'))
    let s = para({ style: 'Heading4', keepNext: true }, mark + textRuns(`${v.title || t('Issues')} · ${v.rows.length + v.more}`, {}), c)
    if (!v.rows.length) return s
    const rows = [v.head.map((h, i) => (i === 0 ? t('Page') : h)), ...v.rows.map((r) => r.cells)]
    const ids = v.rows.map((r) => r.pageId)
    let at = 0
    s += table(rows, true, [], [], c, (text, head) => {
      // the first cell of each body row links to the page when it came along
      const row = Math.floor(at / rows[0].length)
      const col = at % rows[0].length
      at++
      const bm = !head && col === 0 ? c.pageMark.get(ids[row - 1] ?? '') : undefined
      const r = textRuns(text, head ? { bold: true } : bm ? { style: 'Hyperlink' } : {})
      return bm ? `<w:hyperlink w:anchor="${bm}">${r}</w:hyperlink>` : r
    })
    if (v.more) s += note(t('{n} more not shown', { n: v.more }), c)
    return s
  }
  if (b.type === 'canvas') {
    return para({ style: 'Heading4', keepNext: true }, mark + textRuns(title || t('Canvas'), {}), c) + nodes(n.kids, c, 0)
  }
  return para({ style: 'Heading4' }, mark + textRuns(title || t('Chart'), {}), c)
}

function toneWord(tone: string): string {
  switch (tone) {
    case 'note': return t('Note')
    case 'tip': return t('Tip')
    case 'important': return t('Important')
    case 'warning': return t('Warning')
    case 'caution': return t('Caution')
    default: return tone
  }
}

/** Siblings; consecutive list items of one kind are one list at `lvl`. */
function nodes(list: BlockNode[], c: Ctx, lvl: number): string {
  let out = ''
  let i = 0
  while (i < list.length) {
    const kind = LIST_KIND[list[i].b.type]
    if (!kind) { out += block(list[i], c); i++; continue }
    // a numbered list restarts at 1: its own w:num over the decimal abstract
    let numId = 1
    if (kind === 'ol') { c.nums.push(1); numId = c.nums.length + 1 }
    while (i < list.length && LIST_KIND[list[i].b.type] === kind) {
      const n = list[i]
      const mark = bookmark(c.blockMark.get(n.b.id), c)
      if (kind === 'todo') {
        const done = !!n.b.done
        out += para({ indent: 360 * (lvl + 1) + 360, hanging: 360, spacing: '<w:spacing w:after="40"/>' }, mark
          + textRuns((done ? '☑' : '☐') + '\t', { font: 'Segoe UI Symbol', color: done ? c.accent : c.muted })
          + runs(n.b.html, c, done ? { strike: true, color: c.muted } : {}), c)
      } else {
        out += para({ style: 'ListParagraph', num: { id: numId, lvl } }, mark + runs(n.b.html, c), c)
      }
      out += nodes(n.kids, c, lvl + 1)
      i++
    }
  }
  return out
}

// ---- the fixed parts ---------------------------------------------------------------

function stylesXml(d: Design): string {
  const L = d.light
  const ink = hex(L.ink, '1E2A3A'), muted = hex(L.muted, '5B6472'), soft = hex(L.soft, 'F5F7FA'), rule = hex(L.rule, 'E3E8EF')
  const link = hex(L.accentInk, '7A5200'), accent = hex(L.accent, 'F7A600')
  const body = wordFont(d.fonts.body, 'body'), display = wordFont(d.fonts.display, 'display'), mono = wordFont(d.fonts.mono, 'mono')
  const fonts = (f: string) => `<w:rFonts w:ascii="${x(f)}" w:hAnsi="${x(f)}" w:eastAsia="${x(f)}" w:cs="${x(f)}"/>`
  const heading = (id: string, name: string, lvl: number, size: number, before: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>`
    + `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="80"/><w:outlineLvl w:val="${lvl}"/></w:pPr>`
    + `<w:rPr>${fonts(display)}<w:b/><w:bCs/><w:color w:val="${ink}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`
  return XML_HEAD + `<w:styles xmlns:w="${W}">`
    + `<w:docDefaults><w:rPrDefault><w:rPr>${fonts(body)}<w:color w:val="${ink}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>`
    + '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>`
    + `<w:pPr><w:keepNext/><w:spacing w:before="0" w:after="240" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr>${fonts(display)}<w:b/><w:bCs/><w:color w:val="${ink}"/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr></w:style>`
    + heading('Heading1', 'heading 1', 0, 34, 360)
    + heading('Heading2', 'heading 2', 1, 28, 300)
    + heading('Heading3', 'heading 3', 2, 23, 240)
    + heading('Heading4', 'heading 4', 3, 22, 200)
    + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="0"/></w:pPr><w:rPr><w:color w:val="${ink}"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/>`
    + `<w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="${rule}"/><w:left w:val="single" w:sz="4" w:space="6" w:color="${rule}"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${rule}"/><w:right w:val="single" w:sz="4" w:space="6" w:color="${rule}"/></w:pBdr>`
    + `<w:shd w:val="clear" w:color="auto" w:fill="${soft}"/><w:spacing w:before="120" w:after="200" w:line="264" w:lineRule="auto"/><w:ind w:left="144" w:right="144"/></w:pPr>`
    + `<w:rPr>${fonts(mono)}<w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="${muted}"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>`
    + '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="40"/><w:contextualSpacing/></w:pPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="252" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>'
    + `<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>`
    + '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>'
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="${link}"/><w:u w:val="single" w:color="${accent}"/></w:rPr></w:style>`
    + `<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Inline Code"/><w:rPr>${fonts(mono)}<w:sz w:val="20"/><w:szCs w:val="20"/><w:shd w:val="clear" w:color="auto" w:fill="${soft}"/></w:rPr></w:style>`
    + `<w:style w:type="table" w:styleId="BentoTable"><w:name w:val="Bento Table"/><w:tblPr><w:tblBorders>`
    + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="${rule}"/>`).join('')
    + '</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + '</w:styles>'
}

function numberingXml(nums: number[]): string {
  const bullets = ['•', '◦', '▪']
  const formats = ['decimal', 'lowerLetter', 'lowerRoman']
  const lvl = (i: number, fmt: string, text: string, font?: string) =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>`
    + `<w:pPr><w:ind w:left="${360 * (i + 1) + 360}" w:hanging="360"/></w:pPr>${font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr>` : ''}</w:lvl>`
  let s = XML_HEAD + `<w:numbering xmlns:w="${W}">`
  s += '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>'
  for (let i = 0; i < 9; i++) s += lvl(i, 'bullet', bullets[i % 3], 'Calibri')
  s += '</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>'
  for (let i = 0; i < 9; i++) s += lvl(i, formats[i % 3], `%${i + 1}.`)
  s += '</w:abstractNum>'
  s += '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
  nums.forEach((abs, k) => {
    s += `<w:num w:numId="${k + 2}"><w:abstractNumId w:val="${abs}"/>`
    for (let i = 0; i < 9; i++) s += `<w:lvlOverride w:ilvl="${i}"><w:startOverride w:val="1"/></w:lvlOverride>`
    s += '</w:num>'
  })
  return s + '</w:numbering>'
}

const isoStamp = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * The package's parts, in the order they are zipped — `[Content_Types].xml`
 * FIRST (kernel zip.ts writeZip says why).
 */
export function docxParts(doc: SpacesDoc, rootId: string, opts: DocxExportOpts = {}): { parts: ZipEntry[]; stats: DocxStats } {
  const list = exportPages(doc, rootId, !!opts.subtree)
  const d = resolvePageDesign(doc, rootId)?.design ?? PLAIN
  const L = d.light
  const letter = opts.paper === 'letter'
  const pageW = letter ? 12240 : 11906, pageH = letter ? 15840 : 16838
  const c: Ctx = {
    doc, opts, rels: [], media: [], pageMark: new Map(), blockMark: new Map(), bookmarkSeq: 1, nums: [],
    footnotes: [], pictureSeq: 0, stats: { pages: list.length, pictures: 0, remote: 0, footnotes: 0 },
    indent: 0, ink: hex(L.ink, '1E2A3A'), accent: hex(L.accent, 'F7A600'), muted: hex(L.muted, '5B6472'),
    soft: hex(L.soft, 'F5F7FA'), rule: hex(L.rule, 'E3E8EF'), rtl: doc.theme?.dir === 'rtl', width: pageW - 2880, chain: [], rel: relCtx(doc), trash: trashedIds(doc),
  }
  // the fixed relationships first, so their ids never move
  rel(c, `${REL}/styles`, 'styles.xml')
  rel(c, `${REL}/numbering`, 'numbering.xml')
  rel(c, `${REL}/settings`, 'settings.xml')
  rel(c, `${REL}/footnotes`, 'footnotes.xml')
  list.forEach((e, i) => c.pageMark.set(e.page.id, `p${i + 1}`))
  const included = new Set(list.map((e) => e.page.id))
  for (const { page } of list) {
    if ((page.blocks ?? []).some((b) => b.type === 'toc')) for (const h of outlineOf(page)) if (!c.blockMark.has(h.id)) c.blockMark.set(h.id, `b${c.blockMark.size + 1}`)
    for (const m of JSON.stringify(page.blocks ?? []).matchAll(/#p\/([^"\\/]+)\/([A-Za-z][A-Za-z0-9_-]{0,63})/g)) {
      if (included.has(m[1]) && !c.blockMark.has(m[2])) c.blockMark.set(m[2], `b${c.blockMark.size + 1}`)
    }
  }

  let body = ''
  list.forEach(({ page }, i) => {
    c.chain = [page.id]
    c.notes = notesOnPage(doc, page)
    const cover = typeof page.cover === 'string' ? wordPicture(page.cover, c) : null
    if (cover) body += para({ pageBreak: i > 0, keepNext: true }, pictureRun(cover, '', c), c)
    const icon = typeof page.icon === 'string' && page.icon && !/^[a-z][A-Za-z]+$/.test(page.icon) ? [...page.icon].slice(0, 2).join('') + ' ' : ''
    body += para({ style: 'Title', pageBreak: i > 0 && !cover }, bookmark(c.pageMark.get(page.id), c) + textRuns(icon + (page.title || t('Untitled')), {}), c)
    const tree = blockTree(page as Page)
    const head = headerLength(page)
    body += nodes(tree.slice(0, head), c, 0) + workedOut(c.rel, page).map((w) => propPara(w.label, w.text, c)).join('') + nodes(tree.slice(head), c, 0)
  })
  if (!body) body = para({}, '', c)

  const sect = `<w:sectPr><w:footnotePr><w:numFmt w:val="decimal"/></w:footnotePr><w:pgSz w:w="${pageW}" w:h="${pageH}"/>`
    + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>'
  const document = XML_HEAD
    + `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}"><w:body>${body}${sect}</w:body></w:document>`

  const footnotes = XML_HEAD + `<w:footnotes xmlns:w="${W}" xmlns:r="${R}">`
    + '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>'
    + '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
    + c.footnotes.join('') + '</w:footnotes>'

  const settings = XML_HEAD + `<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="360"/>`
    + '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>'

  const docRels = XML_HEAD + `<Relationships xmlns="${PKG_REL}">`
    + c.rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${x(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')
    + '</Relationships>'

  const title = list[0]?.page.title || doc.title || t('Untitled')
  const now = isoStamp(opts.now ?? new Date())
  const core = XML_HEAD
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${x(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`
  const app = XML_HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>bento/spaces</Application></Properties>'

  const types = XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
    + '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>'
    + '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    + '</Types>'
  const rootRels = XML_HEAD + `<Relationships xmlns="${PKG_REL}">`
    + `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>`
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + `<Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/>`
    + '</Relationships>'

  const enc = new TextEncoder()
  const parts: ZipEntry[] = [
    { name: '[Content_Types].xml', data: enc.encode(types) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'docProps/core.xml', data: enc.encode(core) },
    { name: 'docProps/app.xml', data: enc.encode(app) },
    { name: 'word/document.xml', data: enc.encode(document) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml(d)) },
    { name: 'word/numbering.xml', data: enc.encode(numberingXml(c.nums)) },
    { name: 'word/settings.xml', data: enc.encode(settings) },
    { name: 'word/footnotes.xml', data: enc.encode(footnotes) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    ...c.media,
  ]
  return { parts, stats: c.stats }
}

/** The .docx bytes. */
export async function pageToDocx(doc: SpacesDoc, rootId: string, opts: DocxExportOpts = {}): Promise<{ bytes: Uint8Array; stats: DocxStats }> {
  const { parts, stats } = docxParts(doc, rootId, opts)
  return { bytes: await writeZip(parts, { at: opts.now }), stats }
}

