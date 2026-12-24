// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// WHAT THE TWO DOCUMENT EXPORTS SHARE — a page as standalone HTML
// (exporthtml.ts) and a page as a Word document (exportdocx.ts).
//
// PURE AND DOM-FREE, like todeck.ts and portable.ts, so everything that decides
// what leaves the space is asserted in node (scripts/test-spaces-export.ts):
// which pages go, how a block's inline html becomes runs, which links survive,
// which pictures are bytes in the file and which would have been a request.
//
// EVERYTHING HERE READS A DOCUMENT SOMEBODY MAILED YOU. A block's `html` was
// sanitized at load, and the exports do not lean on that: inline html is
// re-read by marks.ts `parseRuns` into TEXT plus a closed set of marks, and the
// writers build their output from those runs alone — the text escaped, the
// marks spelled by us. No string out of the file is ever pasted into markup.

import { diagramKind, diagramSource } from './diagram/source.ts'
import { trashedIds } from './trash.ts'
import { sayDates } from './atmention.ts'
import { valuesOf, type FieldSpec } from './fields.ts'
import { relCtx, computedOf, relationLabel, rollupApplies, rollupOf, type RelCtx } from './relations.ts'
import { pageFormulas, plainOf, renderClock, withFormulas, valueField, isFormula } from './formula.ts'
import { t, locale } from './i18n.ts'
import type { EmbedProblem } from './embed.ts'
import type { Block, Page, SpacesDoc } from './model.ts'
import { assetValue, effectiveParents } from './model.ts'
import { parseRuns, type Mark } from './marks.ts'
import { externalHref } from './sanitize.ts'
import { notesOnPage, type PageNotes } from './footnotes.ts'
import { fieldsOf, passesFilter, sortRows, viewRows, layoutOf } from './fields.ts'
import { readableOf } from './query.ts'

// ---- which pages ------------------------------------------------------------

export interface ExportPage { page: Page; depth: number }

/**
 * The page, and — when asked — every page nested under it, in tree order.
 *
 * Archived pages BELOW the root stay behind, as they do on paper: somebody
 * archived them precisely so they would stop turning up. The root itself goes
 * even when archived, because exporting it is the explicit request.
 *
 * Cycle-safe by a visited set: `parent` is data out of a file, and a page that
 * names its own grandchild as its parent must not hang the export.
 */
export function exportPages(doc: SpacesDoc, rootId: string, subtree: boolean): ExportPage[] {
  const pages = Array.isArray(doc.pages) ? doc.pages : []
  const root = pages.find((p) => p.id === rootId)
  if (!root) return []
  const out: ExportPage[] = [{ page: root, depth: 0 }]
  if (!subtree) return out
  const kids = new Map<string, Page[]>()
  for (const p of pages) {
    if (typeof p.parent !== 'string') continue
    const list = kids.get(p.parent) ?? []
    list.push(p)
    kids.set(p.parent, list)
  }
  // archived pages stay behind, and so does the Trash: a deleted page must not
  // leave in a file handed to somebody else
  const trash = trashedIds(doc)
  const seen = new Set([root.id])
  const walk = (id: string, depth: number) => {
    for (const p of kids.get(id) ?? []) {
      if (seen.has(p.id) || p.archived || trash.has(p.id)) continue
      seen.add(p.id)
      out.push({ page: p, depth })
      walk(p.id, depth + 1)
    }
  }
  walk(root.id, 1)
  return out
}

// ---- the block tree ---------------------------------------------------------

export interface BlockNode { b: Block; kids: BlockNode[] }

/**
 * A page's flat, pre-order blocks as a tree — by model.ts `effectiveParents`,
 * the read-time rule that is acyclic by construction, so a hand-edited parent
 * that points forward or at itself lands the block at the top instead of
 * looping or vanishing.
 */
export function blockTree(page: Page): BlockNode[] {
  const blocks = Array.isArray(page.blocks) ? page.blocks.filter((b) => b && typeof b === 'object') : []
  const eff = effectiveParents({ ...page, blocks })
  const nodes = new Map<string, BlockNode>()
  const top: BlockNode[] = []
  for (const b of blocks) {
    const n: BlockNode = { b, kids: [] }
    const p = eff.get(b.id)
    const host = p !== undefined ? nodes.get(p) : undefined
    if (host) host.kids.push(n)
    else top.push(n)
    // a duplicated id is repaired at load (model.ts repairId); if one gets
    // here anyway the FIRST keeps its children, as the renderer does
    if (!nodes.has(b.id)) nodes.set(b.id, n)
  }
  return top
}

/** List kinds, for grouping consecutive items into one list. */
export const LIST_KIND: Readonly<Record<string, 'ul' | 'ol' | 'todo'>> = { bullet: 'ul', number: 'ol', todo: 'todo' }

// ---- inline runs ------------------------------------------------------------

/**
 * One stretch of text with its marks resolved to plain facts.
 *
 * `href` is ALREADY DECIDED: an outward `https:`/`http:`/`mailto:` address, or
 * `page`/`block` for a `#p/` link — and nothing else ever. A link whose target
 * is anything else keeps its words and loses the link.
 */
export interface Seg {
  text: string
  br?: true
  strong?: true
  em?: true
  u?: true
  s?: true
  code?: true
  sub?: true
  sup?: true
  /** a highlight: '' for the plain accent band, else a palette name */
  mark?: string
  /** a text colour: a palette name */
  ink?: string
  /** an outward address */
  href?: string
  /** a link inside the space */
  page?: string
  block?: string
  /** a footnote reference, as the number the page gives it */
  note?: number
}

const PALETTE_NAME = /^[a-z0-9-]{1,16}$/

const decodeAttr = (s: string): string =>
  s.replace(/&(#\d+|#[xX][0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, body: string) => {
    if (body === 'amp') return '&'
    if (body === 'lt') return '<'
    if (body === 'gt') return '>'
    if (body === 'quot') return '"'
    if (body === 'apos') return "'"
    const n = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
  })

/** The href a mark carries, decoded, or ''. */
function hrefOf(m: Mark): string {
  const found = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m.attrs)
  return found ? decodeAttr(found[1] ?? found[2] ?? '') : ''
}

/**
 * Where a link may take a reader of the EXPORT: out to the web or a mail
 * client, or to a page (and block) inside the space. Anything else — every
 * `javascript:`, `data:`, `vbscript:`, relative path and fragment this app did
 * not mint — is no link at all. An allowlist on the raw string, as
 * sanitize.ts `externalHref` explains: it fails closed against a scheme
 * normalisation nobody has thought of yet.
 */
export function linkTarget(raw: string): { href: string } | { page: string; block?: string } | null {
  const url = raw.trim()
  const m = /^#p\/([^/]+)(?:\/([^/]+))?$/.exec(url)
  if (m) return m[2] ? { page: m[1], block: m[2] } : { page: m[1] }
  const out = externalHref(url)
  return out ? { href: out } : null
}

const refRe = (): RegExp => /\[\^([A-Za-z0-9_-]{1,32})\]/g

/**
 * Inline html → segments.
 *
 * marks.ts `parseRuns` is the same parse the canonicaliser and the markdown
 * exporter use, so a mark the model can hold is a mark this sees — and it
 * yields DECODED text, never markup. Footnote references (`[^label]`, a text
 * token in the prose) become numbered segments here, numbered by the page's
 * own order (footnotes.ts), so the export and the screen agree on every number.
 */
export function inlineSegs(html: unknown, notes?: PageNotes): Seg[] {
  const out: Seg[] = []
  if (typeof html !== 'string' || !html) return out
  for (const run of parseRuns(html)) {
    const base: Seg = { text: '' }
    for (const m of run.marks) {
      switch (m.tag) {
        case 'strong': base.strong = true; break
        case 'em': base.em = true; break
        case 'u': base.u = true; break
        case 's': base.s = true; break
        case 'code': base.code = true; break
        case 'sub': base.sub = true; break
        case 'sup': base.sup = true; break
        case 'mark': {
          const c = /sp-bg-([a-z0-9-]{1,16})/.exec(m.attrs)?.[1] ?? ''
          base.mark = PALETTE_NAME.test(c) ? c : ''
          break
        }
        case 'span': {
          const c = /sp-fg-([a-z0-9-]{1,16})/.exec(m.attrs)?.[1]
          if (c && PALETTE_NAME.test(c)) base.ink = c
          break
        }
        case 'a': {
          const to = linkTarget(hrefOf(m))
          if (to && 'href' in to) base.href = to.href
          else if (to) { base.page = to.page; if (to.block) base.block = to.block }
          break
        }
      }
    }
    if (run.br) { out.push({ ...base, br: true }); continue }
    if (!run.text) continue
    if (!base.code && !run.marks.some((m) => m.tag === 'a')) run.text = sayDates(run.text, locale())
    // footnote references: only outside code, and only labels this page numbers
    if (!notes || base.code || !notes.num.size) { out.push({ ...base, text: run.text }); continue }
    let at = 0
    for (const m of run.text.matchAll(refRe())) {
      const n = notes.num.get(m[1])
      if (n === undefined) continue
      if (m.index! > at) out.push({ ...base, text: run.text.slice(at, m.index) })
      out.push({ text: String(n), note: n })
      at = m.index! + m[0].length
    }
    if (at < run.text.length) out.push({ ...base, text: run.text.slice(at) })
  }
  return out
}

/** The plain text of inline html — every mark dropped, `<br>` a newline. */
export function plainText(html: unknown): string {
  if (typeof html !== 'string' || !html) return ''
  return parseRuns(html).map((r) => (r.br ? '\n' : r.text)).join('')
}

export { notesOnPage, type PageNotes }

/**
 * The palette the marks name (marks.ts PALETTE), in the light theme's values —
 * styles.css `--c-*`. An export is printed and mailed, and a reader with no
 * app has no theme to ask.
 */
export const INK: Readonly<Record<string, string>> = {
  gray: '#5b6472', brown: '#8a5a3c', orange: '#b35c00', yellow: '#8a6a00', green: '#1f7a4d',
  blue: '#1f5fbf', purple: '#6b3fbf', pink: '#b3327a', red: '#c0392b',
}
export const inkOf = (name: string | undefined): string | undefined =>
  name && Object.hasOwn(INK, name) ? INK[name] : undefined

// ---- pictures ---------------------------------------------------------------

/** Raster or vector bytes an export can carry, with the size to draw them at. */
export interface Picture {
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/svg+xml'
  bytes: Uint8Array
  /** intrinsic CSS px; 0 when unknown */
  w: number
  h: number
}

const PICTURE_MIMES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'])

/** base64 → bytes, without a DOM and without Buffer (the rig and the app both run this). */
export function fromBase64(b64: string): Uint8Array | null {
  const clean = b64.replace(/[\s]/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null
  try {
    const bin = atob(clean)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch { return null }
}

export function toBase64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(bin)
}

/**
 * A `data:` URI's type and bytes, or null.
 *
 * The type is matched against a closed list: what comes back is something the
 * exports may put in a picture slot, and nothing else. A `data:text/html` in an
 * image's src is not a picture whatever the file claims.
 */
export function parseDataUri(src: string): { mime: string; bytes: Uint8Array } | null {
  const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)((?:;[a-z0-9-]+=[^;,]*)*)(;base64)?,(.*)$/is.exec(src)
  if (!m) return null
  const mime = m[1].toLowerCase()
  let bytes: Uint8Array | null
  if (m[3]) bytes = fromBase64(m[4])
  else {
    try { bytes = new TextEncoder().encode(decodeURIComponent(m[4])) } catch { bytes = null }
  }
  return bytes ? { mime, bytes } : null
}

/** Intrinsic pixel size from the bytes — PNG, JPEG, GIF, WebP, SVG. */
export function imageSize(bytes: Uint8Array, mime: string): { w: number; h: number } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = bytes.length
  if (mime === 'image/png') {
    if (n < 24 || v.getUint32(0) !== 0x89504e47) return null
    return { w: v.getUint32(16), h: v.getUint32(20) }
  }
  if (mime === 'image/gif') {
    if (n < 10 || bytes[0] !== 0x47) return null
    return { w: v.getUint16(6, true), h: v.getUint16(8, true) }
  }
  if (mime === 'image/jpeg') {
    if (n < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
    let i = 2
    while (i + 9 < n) {
      if (bytes[i] !== 0xff) { i++; continue }
      const marker = bytes[i + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
      const len = v.getUint16(i + 2)
      // SOF0..SOF15, except DHT (c4), JPG (c8) and DAC (cc)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: v.getUint16(i + 7), h: v.getUint16(i + 5) }
      }
      i += 2 + len
    }
    return null
  }
  if (mime === 'image/webp') {
    if (n < 30 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57454250) return null
    const kind = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (kind === 'VP8 ') return { w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff }
    if (kind === 'VP8L') {
      const b = v.getUint32(21, true)
      return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }
    }
    if (kind === 'VP8X') {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return { w, h }
    }
    return null
  }
  if (mime === 'image/svg+xml') {
    const head = new TextDecoder().decode(bytes.subarray(0, 4096))
    const tag = /<svg\b[^>]*>/i.exec(head)?.[0] ?? ''
    const num = (name: string) => {
      const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, 'i').exec(tag)
      return m ? parseFloat(m[1]) : NaN
    }
    let w = num('width'), h = num('height')
    if (!(w > 0 && h > 0)) {
      const vb = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag)
      if (vb) { w = parseFloat(vb[1]); h = parseFloat(vb[2]) }
    }
    return w > 0 && h > 0 ? { w: Math.round(w), h: Math.round(h) } : null
  }
  return null
}

/**
 * The picture a `src` stands for — IN THE FILE, or nothing.
 *
 * `asset:` resolves through the table (model.ts `assetValue`, hasOwn-guarded)
 * and must arrive at a `data:` image; a remote URL, at either step, is not
 * fetched by an export any more than by the page (model.ts `loadsRemotely`).
 * The caller says what it does instead — a line naming the address.
 */
export function pictureOf(src: unknown, doc: SpacesDoc): Picture | null {
  if (typeof src !== 'string' || !src) return null
  const value = assetValue(src, doc)
  if (!value.startsWith('data:')) return null
  const d = parseDataUri(value)
  if (!d || !PICTURE_MIMES.has(d.mime)) return null
  const size = imageSize(d.bytes, d.mime)
  return { mime: d.mime as Picture['mime'], bytes: d.bytes, w: size?.w ?? 0, h: size?.h ?? 0 }
}

/** A remote src's host, for the line that stands in for it. Parsing only. */
export function remoteHost(src: string, doc: SpacesDoc): string {
  const value = assetValue(src, doc) || src
  try { return new URL(value).host } catch { return '' }
}

// ---- figures ------------------------------------------------------------------

/**
 * The blocks whose content is a DRAWING rather than text: a progress chart, a
 * canvas of placed cards, and a view in a layout that is a picture (board,
 * gallery, calendar, timeline, workload). The browser half draws each one from
 * the rendered page (exportimage.ts) and hands the pictures in; without one, a
 * block falls back to what its data says, in words and tables. A view in the
 * LIST or TABLE layout is already a table, and goes as one — selectable text a
 * screen reader can walk beats a picture of the same rows.
 */
export function drawnInExports(b: Block, format: 'html' | 'docx' = 'html'): boolean {
  if (b.type === 'chart' || b.type === 'canvas') return true
  // …a diagram this build can draw; another kind goes as its source
  if (b.type === 'diagram') return diagramKind(diagramSource(b.html)).kind === 'flowchart'
  // a web page has MathML; Word gets the formula as a picture
  if (b.type === 'math') return format === 'docx'
  if (b.type !== 'view') return false
  const l = layoutOf((b as { layout?: unknown }).layout)
  return l !== 'list' && l !== 'table'
}

/** The blocks a reader can export as a PNG or SVG from their ⋯ menu. */
export const imageExportable = (b: Block): boolean =>
  b.type === 'chart' || b.type === 'canvas' || b.type === 'view' || b.type === 'table' || b.type === 'diagram'

// ---- file names ------------------------------------------------------------------

/**
 * The file-name stem for a title: letters and digits of ANY script kept, every
 * run of anything else one hyphen. (`\w` is ASCII-only, so a page called
 * 議事録 or Протокол was downloaded as "page.html".) Cut at 80 characters, not
 * 80 UTF-16 units, so a cut never halves an emoji or a CJK extension character.
 */
export const fileStem = (title: string, fallback: string): string => {
  const clean = (s: string) => (s || '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '')
  return Array.from(clean(title) || clean(fallback) || 'page').slice(0, 80).join('')
}

// ---- a page's properties, in words -------------------------------------------------

/** A stored value as words: a relation by its pages' titles, never their ids. */
export function valueText(ctx: RelCtx, f: FieldSpec | undefined, v: unknown): string {
  return f?.vt === 'relation' ? relationLabel(ctx, v) : readableOf(valueField(fieldsOf(ctx.doc), f), v)
}

/**
 * What a page's header SHOWS AND DOES NOT STORE, as label and words: the way
 * back of a relation, a rollup, a formula — the lines the Markdown export
 * writes there too (about.ts).
 */
export function workedOut(ctx: RelCtx, page: Page): Array<{ label: string; text: string }> {
  const values = valuesOf(page)
  const out = computedOf(ctx, page).map((c) => ({
    label: c.label, text: c.kind === 'back' ? c.pages.map((p) => p.title || t('Untitled')).join(', ') : c.value.text,
  }))
  for (const p of pageFormulas(fieldsOf(ctx.doc), page, values, renderClock(), locale())) {
    if (values.has(p.field.key)) continue
    out.push({ label: String(p.field.label ?? p.field.key), text: formulaText(p) })
  }
  return out
}

const formulaText = (p: ReturnType<typeof pageFormulas>[number]): string =>
  (p.compiled.ok ? readableOf({ key: '', label: '', vt: p.compiled.type ?? 'text' } as FieldSpec, plainOf(p.result.value)) : '') || '—'

/** The words for one of a page's own `prop` blocks. A formula is computed, whatever an older build stored. */
export function propText(ctx: RelCtx, page: Page | undefined, f: FieldSpec | undefined, v: unknown): string {
  if (f && page && isFormula(f)) {
    const p = pageFormulas(fieldsOf(ctx.doc), page, valuesOf(page), renderClock(), locale()).find((x) => x.field.key === f.key)
    return p ? formulaText(p) : '—'
  }
  if (f && page && f.vt === 'rollup') return (rollupApplies(ctx, page, f) ? rollupOf(ctx, page, f)?.text : '') || '—'
  return valueText(ctx, f, v) || '—'
}

/** Why an embed shows nothing, in the words the page uses (render.ts). */
export function embedWhy(why: EmbedProblem, anchor: string | undefined): string {
  switch (why) {
    case 'cycle': return t('This embed is inside itself — the loop stops here.')
    case 'depth': return t('Embeds are not followed deeper than this.')
    case 'no-section': return t('No section named {name} on this page.', { name: anchor ?? '' })
    case 'no-block': return t('The block this embed showed is no longer on this page.')
    case 'trashed': return t('This page is in the Trash.')
    default: return t('This embed points at a page that is not here.')
  }
}

// ---- a view as rows ----------------------------------------------------------------

export interface ViewTable {
  /** the view's own heading (its html), as text */
  title: string
  head: string[]
  rows: Array<{ pageId: string; cells: string[] }>
  /** rows beyond the cap, counted rather than silently dropped */
  more: number
}

/** A view in a document stops being a table anybody reads long before this. */
export const VIEW_ROW_CAP = 500

/**
 * The rows a `view` block stands for, as a table of words — the same source,
 * filter and sort the screen draws (render.ts renderView), so the export is the
 * board you were looking at. Columns are the page title and then every field
 * any row carries, in the schema's order.
 */
export function viewTable(doc: SpacesDoc, b: Block, untitled: string): ViewTable {
  const schema = fieldsOf(doc)
  const ctx = relCtx(doc)
  // formulas computed first, so a view filtered or sorted by one is the view
  const all = withFormulas(viewRows(doc, (b as { source?: unknown }).source), schema, undefined, locale())
  const rows = sortRows(doc, all.filter((r) => passesFilter(doc, r.values, (b as { filter?: unknown }).filter, r.page)),
    (b as { sort?: unknown }).sort)
  const cell = (r: (typeof rows)[number], f: FieldSpec): string =>
    f.vt === 'rollup' ? (rollupApplies(ctx, r.page, f) ? rollupOf(ctx, r.page, f)?.text ?? '' : '') : valueText(ctx, f, r.values.get(f.key))
  const fields = schema.filter((f) => rows.some((r) => cell(r, f) !== ''))
  const label = (f: { label?: unknown; key?: unknown }) =>
    typeof f.label === 'string' && f.label ? f.label : String(f.key ?? '')
  return {
    title: plainText(b.html),
    head: ['', ...fields.map(label)],
    rows: rows.slice(0, VIEW_ROW_CAP).map((r) => ({
      pageId: r.page.id,
      cells: [r.page.title || untitled, ...fields.map((f) => cell(r, f))],
    })),
    more: Math.max(0, rows.length - VIEW_ROW_CAP),
  }
}
