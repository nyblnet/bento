// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Word (.docx) and OpenDocument (.odt) → an html-shaped tree that the PASTE
// mapping turns into blocks.
//
// ONE MAPPING. What a heading, a list, a table or a bold word becomes is
// decided once, in paste.ts's html walker — the code that already reads what
// Word, Google Docs and the web put on a clipboard. This file only answers
// the question that walker cannot: what does this XML MEAN, in html's terms?
// Word says "heading" in a paragraph style whose id is localised (`berschrift1`
// in a German Word) and whose NAME is not ("heading 1"); a list is a paragraph
// pointing into numbering.xml, not a <ul>; a link is a relationship id; a
// footnote is a number pointing into another part. Each of those is resolved
// here into a small tree of html tags (`H`), which the browser side builds
// with createElement — never a string of markup — and hands to the walker.
//
// THE TREE CARRIES NOTHING THE WALKER WOULD NOT TAKE FROM A PASTE. Its tags
// are an allowlist (`TAGS`), its only attributes are a checked external href,
// a picture placeholder, alt text and a colspan. A picture is never a URL: an
// embedded one is a placeholder (`bento-media:<n>`) the importer resolves to
// the package's own bytes, and one that LINKS to the web becomes a link,
// never an image a reader's copy would load.
//
// Pure: no DOM, so scripts/test-spaces-word-import.ts runs every fixture in
// node. `.ts` extensions ON PURPOSE: the rig imports this module directly.

import {
  type Parts, type XEl, type XNode, PkgError, partText, parseXml, resolvePart, readRels,
  kids, kid, find, textIn, imageMime,
} from './docpkg.ts'
import { externalHref } from './sanitize.ts'

/** An html-shaped node. Built into DOM by docimport.ts, from TAGS only. */
export interface H { tag: string; attrs?: Record<string, string>; kids: Array<H | string> }

/** Every tag a reader here may emit. */
export const TAGS = new Set([
  'body', 'div', 'p', 'h1', 'h2', 'h3', 'blockquote', 'pre', 'hr', 'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'a', 'br',
  'strong', 'em', 'u', 's', 'sup', 'sub', 'mark', 'code', 'figure', 'figcaption',
])
/** …and every attribute. */
export const ATTRS = new Set(['href', 'src', 'alt', 'colspan'])

/** The scheme of an embedded picture's placeholder. */
export const MEDIA = 'bento-media:'

/** A picture the package carries, by placeholder index. `mime` is absent for
 *  a format a browser cannot show (EMF, WMF, TIFF). */
export interface Media { name: string; data: Uint8Array; mime?: string }

export interface ReadStats {
  /** review comments in the file, which an import leaves out */
  comments: number
  /** equations, charts or SmartArt, embedded objects: left out, counted */
  equations: number
  charts: number
  objects: number
  /** pictures that link to the web, kept as links */
  remoteImages: number
  /** footnotes and endnotes, kept as footnotes */
  footnotes: number
  tables: number
  pageBreaks: number
}

export interface ReadDoc {
  /** the document's own title, when it names one */
  title?: string
  body: H
  /** footnote bodies, by the label the text references (`[^label]`) */
  notes: Array<{ label: string; body: H }>
  media: Media[]
  stats: ReadStats
}

const emptyStats = (): ReadStats => ({ comments: 0, equations: 0, charts: 0, objects: 0, remoteImages: 0, footnotes: 0, tables: 0, pageBreaks: 0 })

const h = (tag: string, kidsOf: Array<H | string> = [], attrs?: Record<string, string>): H => (attrs ? { tag, attrs, kids: kidsOf } : { tag, kids: kidsOf })

/** Does an inline run say anything (text or a picture)? */
function said(nodes: Array<H | string>): boolean {
  for (const n of nodes) {
    if (typeof n === 'string') { if (n.replace(/[\s\u00a0\u200b]/g, '')) return true; continue }
    if (n.tag === 'img') return true
    if (said(n.kids)) return true
  }
  return false
}

/** The plain text of an inline run. */
function plain(nodes: Array<H | string>): string {
  let s = ''
  for (const n of nodes) s += typeof n === 'string' ? n : n.tag === 'br' ? '\n' : plain(n.kids)
  return s
}

const MONO = /\b(?:mono|monospace|courier|consolas|menlo|monaco|inconsolata|fira code|source code|jetbrains|sf mono|roboto mono|ubuntu mono|lucida console|liberation mono|dejavu sans mono|noto mono|cascadia)\b/i

/** A web address a link may carry: http(s) or mailto, no control characters. */
function linkHref(raw: string): string {
  const url = externalHref(raw.trim())
  return url && !/[\0-\x1f\x7f]/.test(url) ? url : ''
}

/** The run marks a reader resolved. */
interface RunMarks { b?: boolean; i?: boolean; u?: boolean; s?: boolean; sup?: boolean; sub?: boolean; mark?: boolean; code?: boolean }

/** Text wrapped in the tags its marks say, outermost first. */
function marked(text: string | H, m: RunMarks): H | string {
  let node: H | string = text
  const order: Array<[keyof RunMarks, string]> = [['sub', 'sub'], ['sup', 'sup'], ['code', 'code'], ['mark', 'mark'], ['s', 's'], ['u', 'u'], ['i', 'em'], ['b', 'strong']]
  for (const [k, tag] of order) if (m[k]) node = h(tag, [node])
  return node
}

/**
 * Block flow: paragraphs, list items nested by level, code lines gathered
 * into one block, and tables — the one place both readers write html.
 */
class Flow {
  root: H
  private lists: Array<{ level: number; ordered: boolean; list: H; li: H | null }> = []
  private pre: H | null = null
  constructor(root: H) { this.root = root }

  get out(): Array<H | string> { return this.root.kids }

  closeLists(): void { this.lists.length = 0 }
  closePre(): void { this.pre = null }

  para(tag: string, inline: Array<H | string>): void {
    this.closeLists()
    this.closePre()
    if (said(inline)) this.out.push(h(tag, inline))
  }

  code(line: string): void {
    this.closeLists()
    if (!this.pre) { this.pre = h('pre', []); this.out.push(this.pre) } else this.pre.kids.push('\n')
    this.pre.kids.push(line)
  }

  hr(): void {
    this.closeLists()
    this.closePre()
    this.out.push(h('hr'))
  }

  block(node: H): void {
    this.closeLists()
    this.closePre()
    this.out.push(node)
  }

  /** A list item at `level` (0 = outermost). */
  item(level: number, ordered: boolean, inline: Array<H | string>): void {
    this.closePre()
    const L = Math.max(0, Math.min(level, 8))
    while (this.lists.length && this.lists[this.lists.length - 1].level > L) this.lists.pop()
    let top = this.lists[this.lists.length - 1]
    if (top && top.level === L && top.ordered !== ordered) { this.lists.pop(); top = this.lists[this.lists.length - 1] }
    if (!top || top.level < L) {
      const list = h(ordered ? 'ol' : 'ul')
      // a deeper level hangs off the item above it, or off the list when it
      // has no item yet (a list that starts at level 2)
      if (top) (top.li ?? top.list).kids.push(list)
      else this.out.push(list)
      top = { level: L, ordered, list, li: null }
      this.lists.push(top)
    }
    const li = h('li', said(inline) ? inline : [])
    top.list.kids.push(li)
    top.li = li
  }

  /**
   * A caption paragraph. Right after a paragraph that holds only a picture it
   * is that picture's caption (a figure, which the walker makes one captioned
   * image block); anywhere else it is a paragraph.
   */
  caption(inline: Array<H | string>): void {
    const last = this.out[this.out.length - 1]
    if (typeof last !== 'string' && last?.tag === 'p' && said(inline)) {
      const solid = last.kids.filter((k) => typeof k !== 'string' || k.trim())
      const img = solid.length === 1 && typeof solid[0] !== 'string' && solid[0].tag === 'img' ? solid[0] : null
      if (img) {
        this.closeLists()
        this.closePre()
        last.tag = 'figure'
        last.kids = [img, h('figcaption', inline)]
        return
      }
    }
    this.para('p', inline)
  }

  /** A further paragraph of the open list item. */
  itemPara(inline: Array<H | string>): boolean {
    const top = this.lists[this.lists.length - 1]
    if (!top?.li || !said(inline)) return false
    top.li.kids.push(h('p', inline))
    return true
  }
}

// =============================================================================
// DOCX
// =============================================================================

interface WStyle {
  name: string
  basedOn?: string
  isDefault: boolean
  kind?: string
  outline?: number
  numId?: string
  ilvl?: number
  marks: RunMarks
  /** the style's own font is monospace */
  mono: boolean
}

/** What a style NAME means. Word localises style ids but not the built-in
 *  names, so the name is what is read. */
function styleKind(name: string): string | undefined {
  const n = name.toLowerCase().trim()
  const head = /^heading\s*([1-9])$/.exec(n)
  if (head) return `h${Math.min(3, Number(head[1]))}`
  if (n === 'title') return 'title'
  if (n === 'subtitle') return 'subtitle'
  // Word's own Caption, pandoc's Image Caption
  if (/^(?:image |figure |table )?caption$/.test(n)) return 'caption'
  if (/\bquote\b|^block text$|\bquotations?$/.test(n)) return 'quote'
  if (/\bcode\b|^source|preformatted|^plain text$|^macro text$|verbatim|^console\b/.test(n)) return 'code'
  return undefined
}

/** Is a Word toggle property on? `<w:b/>` yes, `<w:b w:val="0"/>` no. */
function on(el: XEl | undefined): boolean | undefined {
  if (!el) return undefined
  const v = (el.attrs.get('w:val') ?? '').toLowerCase()
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none')
}

/** The marks a `w:rPr` sets, undefined where it says nothing. */
function rPrMarks(rPr: XEl | undefined): RunMarks & { vanish?: boolean; mono?: boolean } {
  const m: RunMarks & { vanish?: boolean; mono?: boolean } = {}
  if (!rPr) return m
  const b = on(kid(rPr, 'w:b')); if (b !== undefined) m.b = b
  const i = on(kid(rPr, 'w:i')); if (i !== undefined) m.i = i
  const u = kid(rPr, 'w:u'); if (u) m.u = on(u)
  const s = on(kid(rPr, 'w:strike')) || on(kid(rPr, 'w:dstrike')); if (kid(rPr, 'w:strike') || kid(rPr, 'w:dstrike')) m.s = !!s
  const va = kid(rPr, 'w:vertAlign')?.attrs.get('w:val')
  if (va === 'superscript') m.sup = true
  if (va === 'subscript') m.sub = true
  if (va === 'baseline') { m.sup = false; m.sub = false }
  const hl = kid(rPr, 'w:highlight')?.attrs.get('w:val')
  if (hl !== undefined) m.mark = hl !== 'none'
  const shd = kid(rPr, 'w:shd')?.attrs.get('w:fill')
  if (shd && !/^(auto|ffffff|000000)?$/i.test(shd)) m.mark = true
  const fonts = kid(rPr, 'w:rFonts')
  if (fonts) m.mono = MONO.test(`${fonts.attrs.get('w:ascii') ?? ''} ${fonts.attrs.get('w:hAnsi') ?? ''}`)
  if (kid(rPr, 'w:vanish')) m.vanish = on(kid(rPr, 'w:vanish'))
  return m
}

class DocxReader {
  private parts: Parts
  private part = ''
  private rels = new Map<string, { target: string; type: string; external: boolean }>()
  private styles = new Map<string, WStyle>()
  /** numId → ilvl → ordered? (null: a level with no marker) */
  private numbering = new Map<string, Map<number, boolean | null>>()
  private fields: Array<{ instr: string; phase: 'instr' | 'result'; href: string }> = []
  private noteLabels = new Map<string, string>()
  private wanted: Array<{ kind: 'footnote' | 'endnote'; id: string; label: string }> = []
  private nextLabel = 1
  private mediaIndex = new Map<string, number>()
  media: Media[] = []
  stats = emptyStats()
  /** paragraphs out of text boxes, placed after the paragraph holding them */
  private after: XEl[] = []
  title?: string

  constructor(parts: Parts) { this.parts = parts }

  read(): ReadDoc {
    const rootRels = readRels(this.parts, '')
    let main: string | null = null
    for (const r of rootRels.values()) if (r.type === 'officeDocument') main = resolvePart('', r.target)
    if (!main && this.parts.has('word/document.xml')) main = 'word/document.xml'
    if (!main || !this.parts.has(main)) throw new PkgError('not-document', 'no Word document part')
    this.part = main
    this.rels = readRels(this.parts, main)
    const relPart = (type: string, fallback: string): string | undefined => {
      for (const r of this.rels.values()) if (r.type === type && !r.external) return resolvePart(main!, r.target) ?? undefined
      return this.parts.has(fallback) ? fallback : undefined
    }
    this.readStyles(relPart('styles', 'word/styles.xml'))
    this.readNumbering(relPart('numbering', 'word/numbering.xml'))
    const comments = relPart('comments', 'word/comments.xml')
    if (comments) this.stats.comments = kids(parseXml(partText(this.parts, comments) ?? '<x/>'), 'w:comment').length
    for (const r of rootRels.values()) {
      if (r.type !== 'core-properties') continue
      const core = resolvePart('', r.target)
      const t = core ? partText(this.parts, core) : undefined
      if (t) { const title = textIn(find(parseXml(t), 'dc:title')[0]).trim(); if (title) this.title = title.slice(0, 300) }
    }

    const doc = parseXml(partText(this.parts, main)!)
    const body = kid(doc, 'w:body')
    if (!body) throw new PkgError('not-document', 'a Word document with no body')
    const flow = new Flow(h('body'))
    // a Title paragraph that OPENS the document is the page's title
    const first = kids(body).find((k) => k.name === 'w:p' && plain(this.inlineOf(k, true)).trim())
    if (first && this.paraKind(first).kind === 'title') {
      const t = plain(this.inlineOf(first, true)).replace(/\s+/g, ' ').trim()
      if (t) { this.title = t.slice(0, 300); this.skip = first }
    }
    this.blocks(body, flow)

    const notes: ReadDoc['notes'] = []
    for (const kind of ['footnote', 'endnote'] as const) {
      const part = relPart(`${kind}s`, `word/${kind}s.xml`)
      if (!part) continue
      const want = new Map(this.wanted.filter((w) => w.kind === kind).map((w) => [w.id, w.label]))
      if (!want.size) continue
      this.part = part
      this.rels = readRels(this.parts, part)
      for (const n of kids(parseXml(partText(this.parts, part) ?? '<x/>'), `w:${kind}`)) {
        const label = want.get(n.attrs.get('w:id') ?? '')
        if (!label) continue
        const nf = new Flow(h('div'))
        this.blocks(n, nf)
        notes.push({ label, body: nf.root })
      }
    }
    notes.sort((a, b) => Number(a.label) - Number(b.label))
    this.stats.footnotes = notes.length
    return { ...(this.title ? { title: this.title } : {}), body: flow.root, notes, media: this.media, stats: this.stats }
  }

  private skip: XEl | null = null

  // ---- styles and numbering --------------------------------------------------

  private readStyles(part: string | undefined): void {
    const text = part ? partText(this.parts, part) : undefined
    if (!text) return
    for (const s of kids(parseXml(text), 'w:style')) {
      const id = s.attrs.get('w:styleId')
      if (!id) continue
      const name = kid(s, 'w:name')?.attrs.get('w:val') ?? id
      const pPr = kid(s, 'w:pPr')
      const numPr = kid(pPr, 'w:numPr')
      const outline = kid(pPr, 'w:outlineLvl')?.attrs.get('w:val')
      const rPr = rPrMarks(kid(s, 'w:rPr'))
      this.styles.set(id, {
        name,
        basedOn: kid(s, 'w:basedOn')?.attrs.get('w:val'),
        isDefault: /^(1|true|on)$/i.test(s.attrs.get('w:default') ?? ''),
        kind: styleKind(name),
        ...(outline !== undefined && /^\d$/.test(outline) ? { outline: Number(outline) } : {}),
        ...(numPr ? { numId: kid(numPr, 'w:numId')?.attrs.get('w:val'), ilvl: Number(kid(numPr, 'w:ilvl')?.attrs.get('w:val') ?? 0) || 0 } : {}),
        marks: { b: rPr.b, i: rPr.i, u: rPr.u, s: rPr.s, sup: rPr.sup, sub: rPr.sub, mark: rPr.mark },
        mono: !!rPr.mono,
      })
    }
  }

  /** A style and its ancestors, nearest first (bounded: a basedOn loop ends). */
  private chain(id: string | undefined): WStyle[] {
    const out: WStyle[] = []
    for (let k = 0; id && k < 12; k++) {
      const st = this.styles.get(id)
      if (!st || out.includes(st)) break
      out.push(st)
      id = st.basedOn
    }
    return out
  }

  private readNumbering(part: string | undefined): void {
    const text = part ? partText(this.parts, part) : undefined
    if (!text) return
    const root = parseXml(text)
    const abstract = new Map<string, Map<number, boolean | null>>()
    for (const a of kids(root, 'w:abstractNum')) {
      const levels = new Map<number, boolean | null>()
      for (const lvl of kids(a, 'w:lvl')) {
        const fmt = kid(lvl, 'w:numFmt')?.attrs.get('w:val') ?? 'decimal'
        levels.set(Number(lvl.attrs.get('w:ilvl') ?? 0) || 0, fmt === 'none' ? null : fmt !== 'bullet')
      }
      abstract.set(a.attrs.get('w:abstractNumId') ?? '', levels)
    }
    for (const n of kids(root, 'w:num')) {
      const levels = abstract.get(kid(n, 'w:abstractNumId')?.attrs.get('w:val') ?? '')
      if (levels) this.numbering.set(n.attrs.get('w:numId') ?? '', levels)
    }
  }

  /** What a paragraph is: its kind from its style, and its list level. */
  private paraKind(p: XEl): { kind?: string; list?: { level: number; ordered: boolean }; codeStyle: boolean; styleMono: boolean } {
    const pPr = kid(p, 'w:pPr')
    const chain = this.chain(kid(pPr, 'w:pStyle')?.attrs.get('w:val'))
    let kind = chain.find((st) => st.kind)?.kind
    if (!kind) {
      const direct = kid(pPr, 'w:outlineLvl')?.attrs.get('w:val')
      const outline = direct !== undefined && /^\d$/.test(direct) ? Number(direct) : chain.find((st) => st.outline !== undefined)?.outline
      if (outline !== undefined && outline < 9) kind = `h${Math.min(3, outline + 1)}`
    }
    let list: { level: number; ordered: boolean } | undefined
    if (!kind || kind === 'quote') {
      const numPr = kid(pPr, 'w:numPr')
      const styled = chain.find((st) => st.numId !== undefined)
      const numId = kid(numPr, 'w:numId')?.attrs.get('w:val') ?? styled?.numId
      const ilvlRaw = kid(numPr, 'w:ilvl')?.attrs.get('w:val')
      const ilvl = ilvlRaw !== undefined ? Number(ilvlRaw) || 0 : styled?.ilvl ?? 0
      if (numId && numId !== '0') {
        const fmt = this.numbering.get(numId)?.get(ilvl)
        // a level with no marker is an indent, not a list
        if (fmt !== null) list = { level: ilvl, ordered: fmt ?? false }
      }
      // Word's own "List Bullet 2", "List Number 3": a deeper level that is
      // its own numbering at level 0, drawn further in. The NAME says how deep.
      const named = chain.map((st) => /^list (bullet|number)\s*([2-9])$/i.exec(st.name.trim())).find(Boolean)
      if (named && list && !kid(numPr, 'w:ilvl')) list = { level: Number(named[2]) - 1, ordered: list.ordered }
    }
    const styleMono = chain.some((st) => st.mono && !st.isDefault)
    return { kind, ...(list ? { list } : {}), codeStyle: kind === 'code', styleMono }
  }

  // ---- blocks ----------------------------------------------------------------

  /** A container's block-level children: paragraphs, tables, content controls. */
  private blocks(el: XEl, flow: Flow, depth = 0): void {
    if (depth > 64) return
    for (const c of kids(el)) {
      switch (c.name) {
        case 'w:p': this.paragraph(c, flow); break
        case 'w:tbl': this.table(c, flow); break
        case 'w:sdt': this.blocks(kid(c, 'w:sdtContent') ?? c, flow, depth + 1); break
        case 'w:customXml': case 'w:smartTag': this.blocks(c, flow, depth + 1); break
        case 'mc:AlternateContent': this.blocks(kid(c, 'mc:Choice') ?? kid(c, 'mc:Fallback') ?? c, flow, depth + 1); break
        default: break
      }
    }
  }

  private paragraph(p: XEl, flow: Flow): void {
    if (p === this.skip) return
    const pPr = kid(p, 'w:pPr')
    if (on(kid(pPr, 'w:pageBreakBefore'))) { flow.hr(); this.stats.pageBreaks++ }
    const what = this.paraKind(p)
    const segments = this.segments(p)
    segments.forEach((inline, k) => {
      if (k > 0) { flow.hr(); this.stats.pageBreaks++ }
      this.place(inline, what, flow)
    })
    // text boxes the paragraph anchored, after it
    const boxes = this.after
    this.after = []
    for (const q of boxes) this.paragraph(q, flow)
  }

  /** One segment of a paragraph (a page break splits one) into the flow. */
  private place(inline: Array<H | string>, what: ReturnType<DocxReader['paraKind']>, flow: Flow): void {
    const kind = what.kind
    if (kind === 'code' || (!what.list && !kind && allMono(inline, what.styleMono))) {
      flow.code(plain(stripCode(inline)))
      return
    }
    if (what.list) { flow.item(what.list.level, what.list.ordered, inline); return }
    if (kind === 'caption') { flow.caption(inline); return }
    const tag = kind === 'title' ? 'h1' : kind === 'subtitle' ? 'h2' : kind === 'quote' ? 'blockquote' : kind && /^h[1-3]$/.test(kind) ? kind : 'p'
    flow.para(tag, inline)
  }

  /** A paragraph's inline content, cut at page breaks. */
  private segments(p: XEl): Array<Array<H | string>> {
    const out: Array<Array<H | string>> = [[]]
    this.inlineInto(p, out, 0)
    return out
  }

  /** Inline content alone (for the title test): no page-break split. */
  private inlineOf(p: XEl, quiet = false): Array<H | string> {
    const save = {
      after: this.after, media: this.media.length, stats: { ...this.stats }, index: new Map(this.mediaIndex),
      fields: this.fields.map((f) => ({ ...f })), label: this.nextLabel, labels: new Map(this.noteLabels), wanted: this.wanted.length,
    }
    const out: Array<Array<H | string>> = [[]]
    this.inlineInto(p, out, 0)
    if (quiet) {
      this.after = save.after; this.media.length = save.media; this.stats = save.stats; this.mediaIndex = save.index
      this.fields = save.fields; this.nextLabel = save.label; this.noteLabels = save.labels; this.wanted.length = save.wanted
    }
    return out.flat()
  }

  private inlineInto(el: XEl, out: Array<Array<H | string>>, depth: number, href = ''): void {
    if (depth > 64) return
    const push = (n: H | string) => {
      const active = this.fields.find((f) => f.phase === 'instr')
      if (active) return
      const link = href || [...this.fields].reverse().find((f) => f.href)?.href || ''
      out[out.length - 1].push(link && (typeof n === 'string' || n.tag !== 'img') ? h('a', [n], { href: link }) : n)
    }
    for (const c of kids(el)) {
      switch (c.name) {
        case 'w:r': this.run(c, out, push); break
        case 'w:hyperlink': {
          const rel = this.rels.get(c.attrs.get('r:id') ?? '')
          const url = rel && rel.external ? linkHref(rel.target) : ''
          this.inlineInto(c, out, depth + 1, url || href)
          break
        }
        case 'w:fldSimple': {
          const m = /^\s*HYPERLINK\s+"([^"]*)"/i.exec(c.attrs.get('w:instr') ?? '')
          this.inlineInto(c, out, depth + 1, (m && linkHref(m[1])) || href)
          break
        }
        case 'w:ins': case 'w:moveTo': case 'w:smartTag': case 'w:customXml': case 'w:sdt': case 'w:sdtContent': case 'w:dir': case 'w:bdo':
          this.inlineInto(c, out, depth + 1, href); break
        case 'mc:AlternateContent': this.inlineInto(kid(c, 'mc:Choice') ?? kid(c, 'mc:Fallback') ?? c, out, depth + 1, href); break
        case 'm:oMath': case 'm:oMathPara': this.stats.equations++; break
        // deletions, comments' anchors, bookmarks, proofing marks: not text
        default: break
      }
    }
  }

  private run(r: XEl, out: Array<Array<H | string>>, push: (n: H | string) => void): void {
    const rPr = kid(r, 'w:rPr')
    const direct = rPrMarks(rPr)
    if (direct.vanish) return
    // a character style's marks, then the run's own over them; the
    // PARAGRAPH style's are not taken: a heading's bold is the heading
    const charStyle = this.chain(kid(rPr, 'w:rStyle')?.attrs.get('w:val'))
    const m: RunMarks = {}
    for (const st of [...charStyle].reverse()) {
      for (const [k, v] of Object.entries(st.marks)) if (v !== undefined) (m as Record<string, boolean>)[k] = v
      if (st.mono) m.code = true
    }
    for (const k of ['b', 'i', 'u', 's', 'sup', 'sub', 'mark'] as const) if (direct[k] !== undefined) m[k] = direct[k]
    if (direct.mono !== undefined) m.code = direct.mono
    let text = ''
    const flush = () => { if (text) { push(marked(text, m)); text = '' } }
    for (const c of kids(r)) {
      switch (c.name) {
        case 'w:t': text += textIn(c); break
        case 'w:tab': case 'w:ptab': text += ' '; break
        case 'w:noBreakHyphen': text += '\u2011'; break
        case 'w:cr': flush(); push(h('br')); break
        case 'w:br': {
          flush()
          const type = c.attrs.get('w:type')
          if (type === 'page') out.push([])
          else if (type !== 'column') push(h('br'))
          break
        }
        case 'w:fldChar': {
          flush()
          const type = c.attrs.get('w:fldCharType')
          if (type === 'begin') { if (this.fields.length < 32) this.fields.push({ instr: '', phase: 'instr', href: '' }) }
          else if (type === 'separate') {
            const f = this.fields[this.fields.length - 1]
            if (f) {
              f.phase = 'result'
              const mm = /^\s*HYPERLINK\s+"([^"]*)"/i.exec(f.instr)
              f.href = mm ? linkHref(mm[1]) : ''
            }
          } else if (type === 'end') this.fields.pop()
          break
        }
        case 'w:instrText': { const f = this.fields[this.fields.length - 1]; if (f && f.phase === 'instr' && f.instr.length < 4096) f.instr += textIn(c); break }
        case 'w:footnoteReference': case 'w:endnoteReference': {
          flush()
          const kind = c.name === 'w:footnoteReference' ? 'footnote' : 'endnote'
          const id = c.attrs.get('w:id') ?? ''
          let label = this.noteLabels.get(`${kind}:${id}`)
          if (!label) {
            label = String(this.nextLabel++)
            this.noteLabels.set(`${kind}:${id}`, label)
            this.wanted.push({ kind, id, label })
          }
          // the reference is TEXT (footnotes.ts), never superscripted
          push(`[^${label}]`)
          break
        }
        case 'w:drawing': flush(); this.drawing(c, push); break
        case 'w:pict': flush(); this.pict(c, push); break
        case 'w:object': flush(); this.stats.objects++; break
        case 'mc:AlternateContent': {
          flush()
          const pick = kid(c, 'mc:Choice') ?? kid(c, 'mc:Fallback')
          for (const k of kids(pick)) {
            if (k.name === 'w:drawing') this.drawing(k, push)
            else if (k.name === 'w:pict') this.pict(k, push)
          }
          break
        }
        default: break
      }
    }
    flush()
  }

  // ---- pictures and drawings -----------------------------------------------

  private drawing(d: XEl, push: (n: H | string) => void): void {
    const docPr = find(d, 'wp:docPr')[0]
    const alt = (docPr?.attrs.get('descr') || docPr?.attrs.get('title') || '').replace(/\s+/g, ' ').trim().slice(0, 500)
    const gd = find(d, 'a:graphicData')[0]
    const uri = gd?.attrs.get('uri') ?? ''
    if (/\/chart$|chartex/i.test(uri)) { this.stats.charts++; return }
    if (/\/diagram$/i.test(uri)) { this.stats.charts++; return }
    const blip = find(d, 'a:blip')[0]
    if (blip) { this.picture(blip.attrs.get('r:embed'), blip.attrs.get('r:link'), alt, push); return }
    // a shape holding text: its paragraphs follow the paragraph it sits in
    const box = find(d, 'w:txbxContent')[0]
    if (box) { this.after.push(...find(box, 'w:p')); return }
    this.stats.objects++
  }

  private pict(p: XEl, push: (n: H | string) => void): void {
    const img = find(p, 'v:imagedata')[0]
    if (img) {
      const alt = (img.attrs.get('o:title') ?? '').trim().slice(0, 500)
      this.picture(img.attrs.get('r:id'), undefined, alt, push)
      return
    }
    const box = find(p, 'w:txbxContent')[0]
    if (box) { this.after.push(...find(box, 'w:p')); return }
    this.stats.objects++
  }

  private picture(embed: string | undefined, linked: string | undefined, alt: string, push: (n: H | string) => void): void {
    const rel = this.rels.get(embed ?? '') ?? this.rels.get(linked ?? '')
    if (!rel) return
    if (rel.external) {
      // NEVER fetched: a picture that lives on the web is a link to it
      const url = linkHref(rel.target)
      if (url) { this.stats.remoteImages++; push(h('a', [alt || url], { href: url })) }
      return
    }
    const name = resolvePart(this.part, rel.target)
    const data = name ? this.parts.get(name) : undefined
    if (!name || !data) return
    push(this.mediaNode(name, data, alt))
  }

  mediaNode(name: string, data: Uint8Array, alt: string): H {
    let n = this.mediaIndex.get(name)
    if (n === undefined) {
      n = this.media.length
      this.media.push({ name, data, ...(imageMime(name) ? { mime: imageMime(name) } : {}) })
      this.mediaIndex.set(name, n)
    }
    return h('img', [], alt ? { src: `${MEDIA}${n}`, alt } : { src: `${MEDIA}${n}` })
  }

  // ---- tables ------------------------------------------------------------------

  private table(tbl: XEl, flow: Flow): void {
    this.stats.tables++
    const head: H[] = []
    const body: H[] = []
    const pictures: H[] = []
    let headerOpen = true
    for (const tr of this.rows(tbl)) {
      const header = headerOpen && on(kid(kid(tr, 'w:trPr'), 'w:tblHeader')) === true
      if (!header) headerOpen = false
      const row = h('tr')
      for (const tc of this.cells(tr)) {
        const tcPr = kid(tc, 'w:tcPr')
        const vm = kid(tcPr, 'w:vMerge')
        const covered = vm && (vm.attrs.get('w:val') ?? 'continue') !== 'restart'
        const span = Math.max(1, Math.min(Number(kid(tcPr, 'w:gridSpan')?.attrs.get('w:val') ?? 1) || 1, 64))
        const cell = h(header ? 'th' : 'td', [], span > 1 ? { colspan: String(span) } : undefined)
        if (!covered) this.cellContent(tc, cell, pictures, 0)
        row.kids.push(cell)
      }
      ;(header ? head : body).push(row)
    }
    const table = h('table', [...(head.length ? [h('thead', head)] : []), h('tbody', body)])
    flow.block(table)
    // a picture in a cell cannot live in a table cell's text: it follows the table
    for (const img of pictures) flow.para('p', [img])
  }

  private rows(tbl: XEl): XEl[] {
    const out: XEl[] = []
    for (const c of kids(tbl)) {
      if (c.name === 'w:tr') out.push(c)
      else if (c.name === 'w:sdt' || c.name === 'w:customXml') out.push(...this.rows(kid(c, 'w:sdtContent') ?? c))
    }
    return out
  }

  private cells(tr: XEl): XEl[] {
    const out: XEl[] = []
    for (const c of kids(tr)) {
      if (c.name === 'w:tc') out.push(c)
      else if (c.name === 'w:sdt' || c.name === 'w:customXml') out.push(...this.cells(kid(c, 'w:sdtContent') ?? c))
    }
    return out
  }

  /** A cell's paragraphs as `<p>`s (nested tables read row by row as lines). */
  private cellContent(el: XEl, cell: H, pictures: H[], depth: number): void {
    if (depth > 16) return
    for (const c of kids(el)) {
      if (c.name === 'w:p') {
        const inline = this.segments(c).flat()
        const kept = liftImages(inline, pictures)
        if (said(kept)) cell.kids.push(h('p', kept))
        for (const q of this.after.splice(0)) { const more = liftImages(this.segments(q).flat(), pictures); if (said(more)) cell.kids.push(h('p', more)) }
      } else if (c.name === 'w:tbl') {
        this.stats.tables++
        for (const tr of this.rows(c)) for (const tc of this.cells(tr)) this.cellContent(tc, cell, pictures, depth + 1)
      } else if (c.name === 'w:sdt') this.cellContent(kid(c, 'w:sdtContent') ?? c, cell, pictures, depth + 1)
    }
  }
}

/** Every word of the paragraph is set in a monospace face: it is code. */
function allMono(inline: Array<H | string>, styleMono: boolean): boolean {
  if (!plain(inline).trim()) return false
  if (styleMono) return true
  const walk = (nodes: Array<H | string>, code: boolean): boolean => nodes.every((n) => {
    if (typeof n === 'string') return code || !n.trim()
    if (n.tag === 'img' || n.tag === 'a') return false
    return walk(n.kids, code || n.tag === 'code')
  })
  return walk(inline, false)
}

/** Pictures out of an inline run (into `into`), the rest kept. */
function liftImages(nodes: Array<H | string>, into: H[]): Array<H | string> {
  const out: Array<H | string> = []
  for (const n of nodes) {
    if (typeof n === 'string') { out.push(n); continue }
    if (n.tag === 'img') { into.push(n); continue }
    out.push({ ...n, kids: liftImages(n.kids, into) })
  }
  return out
}

/** A code block's text keeps no marks: they are dropped, the words kept. */
function stripCode(nodes: Array<H | string>): Array<H | string> {
  return nodes.flatMap((n) => (typeof n === 'string' ? [n] : n.tag === 'br' ? ['\n'] : n.tag === 'img' ? [] : stripCode(n.kids)))
}

/** A .docx package → the tree. Throws PkgError when it is not one. */
export function readDocx(parts: Parts): ReadDoc {
  return new DocxReader(parts).read()
}

// =============================================================================
// ODT
// =============================================================================

interface OStyle {
  name: string
  display: string
  family: string
  parent?: string
  marks: RunMarks
  breakBefore: boolean
  breakAfter: boolean
  listStyle?: string
  auto: boolean
}

function oKind(st: OStyle): string | undefined {
  const n = `${st.display || st.name}`.replace(/_20_/g, ' ').toLowerCase().trim()
  const head = /^heading\s*([1-9])$/.exec(n)
  if (head) return `h${Math.min(3, Number(head[1]))}`
  if (n === 'title') return 'title'
  if (n === 'subtitle') return 'subtitle'
  // the caption styles: LibreOffice's Caption and Figure, pandoc's FigureCaption
  if (/^(?:image|figure|table|illustration)?\s*caption$|^(?:figure|illustration|drawing)$/.test(n)) return 'caption'
  if (/^quotations?$|\bquote\b/.test(n)) return 'quote'
  if (/preformatted|^source text$|\bcode\b/.test(n)) return 'code'
  return undefined
}

class OdtReader {
  private parts: Parts
  private styles = new Map<string, OStyle>()
  /** list style name → level (1-based) → ordered? */
  private listStyles = new Map<string, Map<number, boolean>>()
  private monoFaces = new Set<string>()
  private nextLabel = 1
  private notes: ReadDoc['notes'] = []
  private mediaIndex = new Map<string, number>()
  media: Media[] = []
  stats = emptyStats()
  private after: XEl[] = []
  private title?: string
  private skip: XEl | null = null

  constructor(parts: Parts) { this.parts = parts }

  read(): ReadDoc {
    const mime = this.parts.get('mimetype')
    const kindOf = mime ? new TextDecoder().decode(mime).trim() : ''
    if (kindOf && kindOf !== 'application/vnd.oasis.opendocument.text') throw new PkgError('not-document', `an OpenDocument ${kindOf}`)
    const contentText = partText(this.parts, 'content.xml')
    if (!contentText) throw new PkgError('not-document', 'no OpenDocument content')
    const stylesText = partText(this.parts, 'styles.xml')
    const content = parseXml(contentText)
    if (stylesText) this.readStyles(parseXml(stylesText), false)
    this.readStyles(content, true)
    const metaText = partText(this.parts, 'meta.xml')
    if (metaText) { const t = textIn(find(parseXml(metaText), 'dc:title')[0]).trim(); if (t) this.title = t.slice(0, 300) }

    const text = kid(kid(content, 'office:body'), 'office:text')
    if (!text) throw new PkgError('not-document', 'an OpenDocument file with no text body')
    this.stats.comments = find(text, 'office:annotation').length
    const flow = new Flow(h('body'))
    const first = this.firstPara(text)
    if (first) {
      const st = this.chainKind(first.attrs.get('text:style-name'))
      if (st === 'title') { const t = plain(this.inline(first, true)).replace(/\s+/g, ' ').trim(); if (t) { this.title = t.slice(0, 300); this.skip = first } }
    }
    this.blocks(text, flow, 0)
    this.stats.footnotes = this.notes.length
    return { ...(this.title ? { title: this.title } : {}), body: flow.root, notes: this.notes, media: this.media, stats: this.stats }
  }

  private firstPara(el: XEl): XEl | undefined {
    for (const c of kids(el)) {
      if ((c.name === 'text:p' || c.name === 'text:h') && plain(this.inline(c, true)).trim()) return c
      if (c.name === 'text:p' || c.name === 'text:h' || c.name === 'table:table' || c.name === 'text:list') return undefined
    }
    return undefined
  }

  private readStyles(root: XEl, auto: boolean): void {
    for (const face of find(root, 'style:font-face')) {
      const fam = `${face.attrs.get('svg:font-family') ?? ''} ${face.attrs.get('style:name') ?? ''}`
      if (face.attrs.get('style:font-pitch') === 'fixed' || MONO.test(fam)) this.monoFaces.add(face.attrs.get('style:name') ?? '')
    }
    for (const holder of [kid(root, 'office:styles'), kid(root, 'office:automatic-styles')]) {
      for (const s of kids(holder)) {
        if (s.name === 'text:list-style') {
          const levels = new Map<number, boolean>()
          for (const l of kids(s)) {
            const lvl = Number(l.attrs.get('text:level') ?? 1) || 1
            levels.set(lvl, l.name === 'text:list-level-style-number')
          }
          this.listStyles.set(s.attrs.get('style:name') ?? '', levels)
          continue
        }
        if (s.name !== 'style:style') continue
        const name = s.attrs.get('style:name')
        if (!name) continue
        const tp = kid(s, 'style:text-properties')
        const pp = kid(s, 'style:paragraph-properties')
        this.styles.set(name, {
          name,
          display: s.attrs.get('style:display-name') ?? '',
          family: s.attrs.get('style:family') ?? '',
          parent: s.attrs.get('style:parent-style-name'),
          marks: this.textMarks(tp),
          breakBefore: pp?.attrs.get('fo:break-before') === 'page',
          breakAfter: pp?.attrs.get('fo:break-after') === 'page',
          listStyle: s.attrs.get('style:list-style-name'),
          auto: auto && holder?.name === 'office:automatic-styles',
        })
      }
    }
  }

  private textMarks(tp: XEl | undefined): RunMarks {
    const m: RunMarks = {}
    if (!tp) return m
    const w = (tp.attrs.get('fo:font-weight') ?? '').toLowerCase()
    if (w) m.b = w === 'bold' || (/^\d+$/.test(w) && Number(w) >= 600)
    const it = (tp.attrs.get('fo:font-style') ?? '').toLowerCase()
    if (it) m.i = it === 'italic' || it === 'oblique'
    const ul = tp.attrs.get('style:text-underline-style')
    if (ul) m.u = ul !== 'none'
    const lt = tp.attrs.get('style:text-line-through-style')
    if (lt) m.s = lt !== 'none'
    const pos = (tp.attrs.get('style:text-position') ?? '').trim().toLowerCase()
    if (pos) {
      const lead = pos.split(/\s+/)[0]
      if (lead === 'super' || (/^\d/.test(lead) && parseFloat(lead) > 0)) m.sup = true
      else if (lead === 'sub' || (/^-\d/.test(lead) && parseFloat(lead) < 0)) m.sub = true
    }
    const bg = (tp.attrs.get('fo:background-color') ?? '').toLowerCase()
    if (bg) m.mark = bg !== 'transparent' && bg !== '#ffffff'
    const font = `${tp.attrs.get('style:font-name') ?? ''}`
    if (font && this.monoFaces.has(font)) m.code = true
    else if (MONO.test(`${font} ${tp.attrs.get('fo:font-family') ?? ''}`)) m.code = true
    return m
  }

  private chain(name: string | undefined): OStyle[] {
    const out: OStyle[] = []
    for (let k = 0; name && k < 12; k++) {
      const st = this.styles.get(name)
      if (!st || out.includes(st)) break
      out.push(st)
      name = st.parent
    }
    return out
  }

  private chainKind(name: string | undefined): string | undefined {
    const chain = this.chain(name)
    for (const st of chain) { const k = oKind(st); if (k) return k }
    // a style the file uses but does not define is one of the application's
    // own (pandoc writes `Title` and leaves LibreOffice to supply it)
    return !chain.length && name ? oKind({ name, display: '', family: '', marks: {}, breakBefore: false, breakAfter: false, auto: false }) : undefined
  }

  // ---- blocks ----------------------------------------------------------------

  private blocks(el: XEl, flow: Flow, depth: number): void {
    if (depth > 64) return
    for (const c of kids(el)) {
      switch (c.name) {
        case 'text:p': case 'text:h': this.paragraph(c, flow); break
        case 'text:list': this.list(c, flow, 0, c.attrs.get('text:style-name'), depth + 1); break
        case 'text:numbered-paragraph': {
          const level = Math.max(0, (Number(c.attrs.get('text:level') ?? 1) || 1) - 1)
          const ordered = this.listStyles.get(c.attrs.get('text:style-name') ?? '')?.get(level + 1) ?? true
          for (const p of kids(c)) if (p.name === 'text:p' || p.name === 'text:h') flow.item(level, ordered, this.inline(p))
          break
        }
        case 'table:table': this.table(c, flow); break
        case 'text:section': case 'text:index-body': case 'text:table-of-content': case 'text:alphabetical-index':
        case 'text:illustration-index': case 'text:bibliography': case 'text:user-index': case 'text:object-index': case 'text:table-index':
          this.blocks(c, flow, depth + 1); break
        case 'text:soft-page-break': break
        default: break
      }
    }
  }

  private paragraph(p: XEl, flow: Flow): void {
    if (p === this.skip) return
    const chain = this.chain(p.attrs.get('text:style-name'))
    if (chain.some((st) => st.breakBefore)) { flow.hr(); this.stats.pageBreaks++ }
    let kind = this.chainKind(p.attrs.get('text:style-name'))
    if (p.name === 'text:h' && (!kind || /^h/.test(kind))) {
      const lvl = Number(p.attrs.get('text:outline-level') ?? 1) || 1
      kind = `h${Math.min(3, Math.max(1, lvl))}`
    }
    const inline = this.inline(p)
    // a paragraph set entirely in a monospace face is code, as in a .docx
    if (kind === 'code' || (!kind && allMono(inline, false))) flow.code(plain(stripCode(inline)))
    else if (kind === 'caption') flow.caption(inline)
    else {
      const tag = kind === 'title' ? 'h1' : kind === 'subtitle' ? 'h2' : kind === 'quote' ? 'blockquote' : kind && /^h[1-3]$/.test(kind) ? kind : 'p'
      flow.para(tag, inline)
    }
    const boxes = this.after
    this.after = []
    for (const q of boxes) this.paragraph(q, flow)
    if (chain.some((st) => st.breakAfter)) { flow.hr(); this.stats.pageBreaks++ }
  }

  private list(el: XEl, flow: Flow, level: number, style: string | undefined, depth: number): void {
    if (depth > 64) return
    const own = el.attrs.get('text:style-name') ?? style
    for (const item of kids(el)) {
      if (item.name !== 'text:list-item' && item.name !== 'text:list-header') continue
      let first = true
      for (const c of kids(item)) {
        if (c.name === 'text:p' || c.name === 'text:h') {
          const inline = this.inline(c)
          const st = own ?? this.chain(c.attrs.get('text:style-name')).find((s) => s.listStyle)?.listStyle
          const ordered = this.listStyles.get(st ?? '')?.get(level + 1) ?? false
          if (first) { flow.item(level, ordered, inline); first = false }
          else flow.itemPara(inline)
        } else if (c.name === 'text:list') {
          if (first) { flow.item(level, false, []); first = false }
          this.list(c, flow, level + 1, own, depth + 1)
        } else if (c.name === 'table:table') this.table(c, flow)
      }
    }
  }

  // ---- inline ------------------------------------------------------------------

  private inline(p: XEl, quiet = false): Array<H | string> {
    const save = { after: this.after, media: this.media.length, stats: { ...this.stats }, label: this.nextLabel, notes: this.notes.length, index: new Map(this.mediaIndex) }
    const out: Array<H | string> = []
    const pst = this.chain(p.attrs.get('text:style-name'))[0]
    // an AUTOMATIC paragraph style's own text properties are formatting the
    // author applied to the whole paragraph; a named style's are its look
    const base: RunMarks = pst?.auto ? { ...pst.marks } : {}
    this.inlineInto(p, out, base, '', 0)
    if (quiet) {
      this.after = save.after; this.media.length = save.media; this.stats = save.stats
      this.nextLabel = save.label; this.notes.length = save.notes; this.mediaIndex = save.index
    }
    return out
  }

  private inlineInto(el: XEl, out: Array<H | string>, marks: RunMarks, href: string, depth: number): void {
    if (depth > 64) return
    const push = (n: H | string) => out.push(href && (typeof n === 'string' || n.tag !== 'img') ? h('a', [n], { href }) : n)
    for (const c of el.kids as XNode[]) {
      if (typeof c === 'string') { if (c) push(marked(c.replace(/\s+/g, ' '), marks)); continue }
      switch (c.name) {
        case 'text:span': {
          const m = { ...marks }
          for (const st of this.chain(c.attrs.get('text:style-name')).reverse()) for (const [k, v] of Object.entries(st.marks)) if (v !== undefined) (m as Record<string, boolean>)[k] = v
          this.inlineInto(c, out, m, href, depth + 1)
          break
        }
        case 'text:a': {
          const url = linkHref(c.attrs.get('xlink:href') ?? '')
          this.inlineInto(c, out, marks, url || href, depth + 1)
          break
        }
        case 'text:s': push(' '.repeat(Math.min(Number(c.attrs.get('text:c') ?? 1) || 1, 64))); break
        case 'text:tab': push(' '); break
        case 'text:line-break': push(h('br')); break
        case 'text:note': {
          const label = String(this.nextLabel++)
          const nf = new Flow(h('div'))
          this.blocks(kid(c, 'text:note-body') ?? c, nf, depth + 1)
          this.notes.push({ label, body: nf.root })
          push(`[^${label}]`)
          break
        }
        case 'draw:frame': this.frame(c, push); break
        case 'draw:a': {
          const url = linkHref(c.attrs.get('xlink:href') ?? '')
          for (const f of kids(c, 'draw:frame')) this.frame(f, push, url)
          break
        }
        case 'office:annotation': case 'office:annotation-end': case 'text:bookmark': case 'text:bookmark-start': case 'text:bookmark-end':
        case 'text:reference-mark': case 'text:reference-mark-start': case 'text:reference-mark-end': case 'text:soft-page-break':
        case 'text:change': case 'text:change-start': case 'text:change-end': case 'text:note-citation':
          break
        default:
          // fields (dates, page numbers, cross-references), ruby, meta: their text
          this.inlineInto(c, out, marks, href, depth + 1)
      }
    }
  }

  private frame(f: XEl, push: (n: H | string) => void, href = ''): void {
    const alt = (textIn(kid(f, 'svg:desc')) || textIn(kid(f, 'svg:title')) || '').replace(/\s+/g, ' ').trim().slice(0, 500)
    const img = kid(f, 'draw:image')
    const obj = kid(f, 'draw:object') ?? kid(f, 'draw:object-ole')
    const box = kid(f, 'draw:text-box')
    if (obj) {
      const target = obj.attrs.get('xlink:href') ?? ''
      const mf = partText(this.parts, `${resolvePart('content.xml', target.replace(/^\.\//, '')) ?? ''}/content.xml`.replace(/^\//, ''))
      if (mf && /<math[\s>:]|math:math/.test(mf)) this.stats.equations++
      else if (mf && /chart:chart/.test(mf)) this.stats.charts++
      else this.stats.objects++
      return
    }
    if (img) {
      const target = img.attrs.get('xlink:href') ?? ''
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
        const url = linkHref(target)
        if (url) { this.stats.remoteImages++; push(h('a', [alt || url], { href: url })) }
        return
      }
      const name = resolvePart('content.xml', target)
      const data = name ? this.parts.get(name) : undefined
      if (!name || !data) return
      let n = this.mediaIndex.get(name)
      if (n === undefined) {
        n = this.media.length
        this.media.push({ name, data, ...(imageMime(name) ? { mime: imageMime(name) } : {}) })
        this.mediaIndex.set(name, n)
      }
      const node = h('img', [], alt ? { src: `${MEDIA}${n}`, alt } : { src: `${MEDIA}${n}` })
      push(href ? h('a', [node], { href }) : node)
      return
    }
    if (box) this.after.push(...kids(box).filter((k) => k.name === 'text:p' || k.name === 'text:h'))
  }

  // ---- tables ------------------------------------------------------------------

  private table(tbl: XEl, flow: Flow): void {
    this.stats.tables++
    const head: H[] = []
    const body: H[] = []
    const pictures: H[] = []
    const rowsOf = (el: XEl, header: boolean, depth: number): void => {
      if (depth > 8) return
      for (const c of kids(el)) {
        if (c.name === 'table:table-row') (header ? head : body).push(this.row(c, header, pictures))
        else if (c.name === 'table:table-header-rows') rowsOf(c, true, depth + 1)
        else if (c.name === 'table:table-rows' || c.name === 'table:table-row-group') rowsOf(c, header, depth + 1)
      }
    }
    rowsOf(tbl, false, 0)
    flow.block(h('table', [...(head.length ? [h('thead', head)] : []), h('tbody', body)]))
    for (const img of pictures) flow.para('p', [img])
  }

  private row(tr: XEl, header: boolean, pictures: H[]): H {
    const row = h('tr')
    for (const c of kids(tr)) {
      if (c.name === 'table:covered-table-cell') continue
      if (c.name !== 'table:table-cell') continue
      const span = Math.max(1, Math.min(Number(c.attrs.get('table:number-columns-spanned') ?? 1) || 1, 64))
      const repeat = Math.max(1, Math.min(Number(c.attrs.get('table:number-columns-repeated') ?? 1) || 1, 64))
      for (let r = 0; r < repeat; r++) {
        const cell = h(header ? 'th' : 'td', [], span > 1 ? { colspan: String(span) } : undefined)
        this.cellContent(c, cell, pictures, 0)
        row.kids.push(cell)
      }
    }
    return row
  }

  private cellContent(el: XEl, cell: H, pictures: H[], depth: number): void {
    if (depth > 16) return
    for (const c of kids(el)) {
      if (c.name === 'text:p' || c.name === 'text:h') {
        const kept = liftImages(this.inline(c), pictures)
        if (said(kept)) cell.kids.push(h('p', kept))
        this.after.length = 0
      } else if (c.name === 'text:list') {
        for (const p of find(c, 'text:p')) { const kept = liftImages(this.inline(p), pictures); if (said(kept)) cell.kids.push(h('p', kept)) }
      } else if (c.name === 'table:table') {
        this.stats.tables++
        for (const p of find(c, 'text:p')) { const kept = liftImages(this.inline(p), pictures); if (said(kept)) cell.kids.push(h('p', kept)) }
      }
    }
  }
}

/** An .odt package → the tree. Throws PkgError when it is not one. */
export function readOdt(parts: Parts): ReadDoc {
  return new OdtReader(parts).read()
}

/** Which reader a package needs, by what it holds. */
export function packageKind(parts: Parts): 'docx' | 'odt' | 'html' | 'notes' | undefined {
  if (parts.has('[Content_Types].xml') && (parts.has('word/document.xml') || parts.has('_rels/.rels'))) return 'docx'
  if (parts.has('content.xml') && parts.has('mimetype')) return 'odt'
  const names = [...parts.keys()].filter((n) => !/(^|\/)(__MACOSX|\.)/.test(n))
  if (names.some((n) => /\.(md|markdown|csv)$/i.test(n))) return 'notes'
  if (names.some((n) => /\.html?$/i.test(n))) return 'html'
  return undefined
}

/** Every element node of a tree, for a count (the rig, the report). */
export function countTags(node: H, tag: string): number {
  let n = node.tag === tag ? 1 : 0
  for (const k of node.kids) if (typeof k !== 'string') n += countTags(k, tag)
  return n
}
