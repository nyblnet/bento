// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Structured paste in, and copy out: what is on a clipboard becomes BLOCKS,
// and blocks leave as Markdown, html and a lossless bento flavour.
//
// THE CLIPBOARD IS FOREIGN INPUT. Everything read here was written by another
// program — a word processor, a web page, a chat window, or a page built to
// look like a bento clipboard — so nothing on it is trusted for its shape,
// its size or its markup:
//
//   · html is parsed INERT (sanitize.ts inertBody's rule: DOMParser, never a
//     detached div, whose images load and whose handlers fire), walked, and
//     rebuilt from an allowlist of what a block can be. No string from the
//     clipboard is ever interpolated into markup: inline content is rebuilt
//     node by node and then goes through the app's one inline sanitizer, the
//     same gate every block's html passes on the way in from a file.
//   · nothing is FETCHED. A remote image becomes a link to it, never an image
//     block that a reader opening the file would then load (DECISIONS
//     2026-08-03: a space does not phone home). Only a `data:` picture, or one
//     the space already holds, becomes an image.
//   · every count is CAPPED — blocks, nesting, table cells, bytes — so a
//     hostile or merely enormous paste ends in a bounded number of blocks and
//     a notice, never a frozen tab.
//   · the bento flavour is REBUILT field by field from a per-type allowlist,
//     with fresh ids, exactly as slides rebuilds a clip (slides/src/editor/
//     clipboard.ts parseClip): a payload is never handed to the document as is.
//
// SPLIT IN TWO. This file is the conversion and the splice — pure functions
// over strings and block arrays, plus the html walker, which needs a DOM
// parser and nothing else. clipboard.ts is the editor glue: events, one
// commit, the caret. So the mapping is testable without an editor
// (scripts/test-spaces-paste.ts in node; the html corpus in Chromium, in
// scripts/test-spaces-paste-browser.mjs).
//
// NO NEW BLOCK TYPE AND NO NEW FIELD. Everything a paste makes is a type and
// field this format already has, so an older build opens a space somebody
// pasted into exactly as it opens any other.

// `.ts` extensions ON PURPOSE: the node rig imports this module directly.
import { isColumn, isLayout, inColumns, columnsOf, dissolve, MIN_COLUMNS } from './columns.ts'
import { diagramHtml, diagramSource } from './diagram/source.ts'
import { escSource, sourceOf } from './mathtex.ts'
import { BLOCK_ID } from './blocks.ts'
import { type Block, type Page, type SpacesDoc, uid, writeTable, tableOf, TABLE_MAX_COLS, TABLE_MAX_ROWS, effectiveParents, linkCard, linkCardHtml } from './model.ts'
import { canonicalize, sanitizeInline, escText, externalHref, textOf } from './sanitize.ts'
import { parseNote, resolveWikilinks, resolvePageLinks } from './markdown.ts'
import { SPEC, mdLayout, type MdCtx } from './blocks.ts'
import { parseRuns, serializeRuns, canonicalMarks, textLength, type Run } from './marks.ts'
import { mergeNotes, renameRefs, refsIn } from './footnotes.ts'

/** The bento flavour's MIME type. A custom type: browsers carry it between
 *  their own pages and drop it everywhere else, where Markdown and html stand
 *  in for it. */
export const BENTO_MIME = 'application/x-bento-spaces+json'

/**
 * The ceilings. Generous for anything a person copies on purpose — a long
 * document out of a word processor is a few hundred blocks — and small enough
 * that the worst case still pastes in well under a second.
 */
export const LIMITS = {
  /** blocks one paste may make; the rest is dropped and the notice says so */
  blocks: 2000,
  /** characters of html or text read at all */
  input: 4_000_000,
  /** list nesting kept; deeper items stay at this depth rather than vanishing */
  listDepth: 8,
  /** how deep the html walk recurses before reading what is left as text */
  walkDepth: 200,
  /** characters in one table cell, and in one code block */
  cell: 20_000,
  code: 65_536,
  /** one embedded picture, and all of them together (bytes of data: URI) */
  image: 4 * 1024 * 1024,
  images: 24 * 1024 * 1024,
  /** the bento flavour, whole */
  internal: 32 * 1024 * 1024,
} as const

/** What a paste turned into. */
export interface Pasted {
  /** fresh ids, parents only ever naming an EARLIER block of this list */
  blocks: Block[]
  /** footnote definitions the pasted text carried, by label */
  footnotes?: Record<string, string>
  /** `data:` bytes an image or clip block will need interned, by placeholder key */
  assets?: Record<string, string>
  /** the paste was cut at LIMITS.blocks */
  truncated?: boolean
  /** pictures that live on the web and were kept as links */
  remoteImages?: number
}

const mk = (type: string, extra: Partial<Block> = {}): Block => ({ id: uid('b'), type, html: '', ...extra })

/** Types whose `html` is ordinary inline text that another run of text can
 *  join — not code (text, not markup), not a table (cells), not a card. */
const PROSE = new Set(['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'quote', 'callout', 'toggle'])
export const isProse = (b: Block | undefined): boolean => !!b && PROSE.has(b.type)

/**
 * The inline sanitizer — sanitize.ts's, wherever a DOM exists, which is
 * everywhere this runs for real. Node (the rig) has no DOM, and sanitize.ts's
 * fallback there strips every tag, so the rig would test a different answer;
 * this fallback keeps the same rule instead: the canonical marks, a link only
 * with an http(s)/mailto/#p/ href and no other attribute.
 */
function clean(html: string): string {
  if (typeof DOMParser !== 'undefined') return canonicalize(html)
  return serializeRuns(parseRuns(html).map((r) => ({
    ...r,
    marks: r.marks.flatMap((m) => {
      if (m.tag !== 'a') return [m]
      const href = /href\s*=\s*"([^"]*)"/i.exec(m.attrs)?.[1] ?? ''
      return /^(?:https?:|mailto:|#p\/)/i.test(href) ? [{ tag: 'a' as const, attrs: ` href="${href}"` }] : []
    }),
  })))
}

/** Plain text of inline html, for the "is there anything here" question. */
function hasText(html: string): boolean {
  return parseRuns(html).some((r) => (r.text ?? '').replace(/[\s\u00a0\u200b]/g, '') !== '')
}

// ---- text ------------------------------------------------------------------

/**
 * Does this plain text mean to be Markdown?
 *
 * CONSERVATIVE, because the cost is asymmetric: reading a shopping list as
 * Markdown at worst turns `- milk` into a bullet, which is what it was; reading
 * a sentence with two asterisks in it as Markdown italicises half of it. So a
 * BLOCK construct anywhere (a heading, a list, a quote, a fence, a table, a
 * rule between text) decides it, and inline syntax only counts when it is
 * unambiguous: a `[link](https://…)`, `**bold**`, or a `code span`.
 */
export function looksLikeMarkdown(text: string): boolean {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let hits = 0
  for (let i = 0; i < lines.length && i < 4000; i++) {
    const l = lines[i]
    if (/^ {0,3}#{1,6} \S/.test(l)) return true
    if (/^ {0,3}(```|~~~)/.test(l)) return true
    if (/^ {0,3}> \S/.test(l)) hits++
    if (/^\s*([-*+]|\d{1,9}[.)]) \S/.test(l)) hits++
    if (/^\s*[-*+] \[[ xX]\] /.test(l)) return true
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1] ?? '')) return true
    if (/^ {0,3}([-*_])( *\1){2,} *$/.test(l) && i > 0 && i < lines.length - 1) hits++
    if (/\[[^\]\n]+\]\((https?:|mailto:)[^)\s]+\)/.test(l)) return true
    if (/(^|[^*\w])\*\*\S[^*\n]*\S?\*\*(?!\*)/.test(l)) hits++
    if (/(^|[^`])`[^`\n]+`(?!`)/.test(l)) hits++
    if (/^!\[[^\]]*\]\(/.test(l)) return true
    if (hits >= 2) return true
  }
  return hits >= 1 && lines.filter((l) => l.trim()).length <= 2
}

/** A bare web address inside plain text, as a link. */
const URL_IN_TEXT = /\b(?:https?:\/\/|mailto:)[^\s<>"']+[^\s<>"'.,;:!?)\]]/g

/** Escaped text with its web addresses made links — built, never interpolated. */
function linkified(line: string): string {
  let out = ''
  let at = 0
  for (const m of line.matchAll(URL_IN_TEXT)) {
    const url = externalHref(m[0])
    out += escText(line.slice(at, m.index))
    out += url ? `<a href="${escAttr(url)}">${escText(m[0])}</a>` : escText(m[0])
    at = m.index! + m[0].length
  }
  return out + escText(line.slice(at))
}
const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Plain text that is not Markdown: one paragraph per non-empty line. */
export function fromPlain(text: string): Pasted {
  const blocks: Block[] = []
  let truncated = false
  for (const raw of text.slice(0, LIMITS.input).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) continue
    if (blocks.length >= LIMITS.blocks) { truncated = true; break }
    blocks.push(mk('p', { html: clean(linkified(line)) }))
  }
  return { blocks, ...(truncated ? { truncated } : {}) }
}

/** What the Markdown path needs to know about the space it lands in. */
export interface PasteContext {
  /** a page name → its id, for `[[wikilinks]]` (mentions.ts nameIndex) */
  pageByName?: (name: string) => string | undefined
  /** does this page id exist in the space (for internal page links and cards) */
  pageExists?: (id: string) => boolean
  /** does the space already hold this asset key */
  assetExists?: (key: string) => boolean
}

/** A line nothing real can contain, so the note parser cannot take a pasted
 *  `# Heading` as a page title or a leading `---` as front matter. */
const SENTINEL = 'bentopastesentinel0d6f'

/** Markdown → blocks, through the importer's own parser (markdown.ts). */
export function fromMarkdown(text: string, ctx: PasteContext = {}): Pasted {
  const note = parseNote(`${SENTINEL}\n\n${text.slice(0, LIMITS.input)}`, '')
  let blocks = note.blocks
  if (blocks[0]?.type === 'p' && blocks[0].html === SENTINEL) blocks = blocks.slice(1)
  let remoteImages = 0
  const out: Block[] = []
  const ids = new Set<string>()
  // a `{#id}` the text carried is the writer's id, not ours: fresh ids always,
  // children re-pointed — a paste never claims an id the space may hold
  const rename = new Map<string, string>()
  for (const b of blocks) {
    if (out.length >= LIMITS.blocks) break
    const fresh = uid('b')
    rename.set(b.id, fresh)
    b.id = fresh
    if (b.parent) {
      const p = rename.get(b.parent)
      if (p && ids.has(p)) b.parent = p
      else delete b.parent
    }
    if (b.type === 'image') {
      // NEVER an image the file would load from the web: a link to it instead
      const src = String(b.src ?? '')
      if (!dataImage(src)) {
        const url = externalHref(src)
        if (url) remoteImages++
        const label = String(b.alt ?? '') || src
        const html = url ? `<a href="${escAttr(url)}">${escText(label)}</a>` : escText(label)
        for (const k of Object.keys(b)) if (k !== 'id' && k !== 'parent') delete b[k]
        b.type = 'p'
        b.html = html
        if (!hasText(html)) continue
      }
    }
    if (isSource(b.type)) b.html = sourceHtml(b.type, b.html ?? '')
    ids.add(b.id)
    out.push(b)
  }
  const lookup = (t: string) => ctx.pageByName?.(t.trim())
  resolvePageLinks(out, lookup)
  for (const b of out) {
    if (b.type === 'embed') {
      // an embed names a page by its title; one this space has becomes a live
      // embed, anything else the paragraph-with-a-link it would have been
      const m = /href="#w\/([^"]*)"/.exec(String(b.html ?? ''))
      let target = ''
      try { target = m ? decodeURIComponent(m[1]) : '' } catch { target = m?.[1] ?? '' }
      const id = target ? lookup(target) : undefined
      if (id) { b.page = id; b.html = '' } else { b.type = 'p'; delete b.page; delete b.anchor }
    }
    if (typeof b.html === 'string' && b.html && !isSource(b.type)) {
      b.html = clean(resolveWikilinks(b.html, lookup).html)
    }
    if (b.type === 'table' && Array.isArray(b.rows)) {
      const shape = tableOf(b)
      writeTable(b, { ...shape, rows: shape.rows.map((r) => r.map((c) => clean(resolveWikilinks(c, lookup).html))) })
    }
  }
  const footnotes: Record<string, string> = {}
  for (const [k, v] of Object.entries(note.footnotes ?? {})) footnotes[k] = clean(resolveWikilinks(v, lookup).html)
  return {
    blocks: out,
    ...(Object.keys(footnotes).length ? { footnotes } : {}),
    ...(blocks.length > out.length ? { truncated: true } : {}),
    ...(remoteImages ? { remoteImages } : {}),
  }
}

/** Plain text, either way: Markdown when it reads as Markdown. */
export function fromText(text: string, ctx: PasteContext = {}): Pasted {
  const capped = text.slice(0, LIMITS.input)
  return looksLikeMarkdown(capped) ? fromMarkdown(capped, ctx) : fromPlain(capped)
}

/** A `data:` picture this format embeds. SVG is not one: a picture that is a
 *  document is a different trust question, and no paste needs it. */
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+/\s]+=*$/i
const dataImage = (src: string): boolean => src.length <= LIMITS.image && DATA_IMAGE.test(src)
const DATA_MEDIA = /^data:(?:video|audio)\/[\w.+-]{1,40};base64,[A-Za-z0-9+/]+=*$/i

// ---- html --------------------------------------------------------------------

/** Subtrees that are never content: code, chrome, and anything that loads. */
const DROP = 'script,style,template,noscript,iframe,frame,frameset,object,embed,applet,head,meta,link,title,base,svg,math,canvas,audio,video,source,track,map,area,button,select,textarea,option,datalist,dialog,portal,param,input:not([type=checkbox])'

const HEADING: Record<string, string> = { H1: 'h1', H2: 'h2', H3: 'h3', H4: 'h3', H5: 'h3', H6: 'h3' }

/** Elements that are blocks wherever they appear. */
const BLOCKISH = new Set([
  'P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'NAV', 'ASIDE', 'FIGURE', 'FIGCAPTION',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'BLOCKQUOTE', 'PRE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'DETAILS', 'SUMMARY', 'IMG', 'CENTER',
  'ADDRESS', 'FORM', 'FIELDSET', 'LEGEND', 'HGROUP', 'BODY', 'HTML',
])

const BLOCK_SEL = [...BLOCKISH].join(',')

const MONO = /\b(?:mono|monospace|courier|consolas|menlo|monaco|inconsolata|fira code|source code|jetbrains|sf mono|roboto mono|ubuntu mono|lucida console)\b/i

/** Options the editor knows and the html does not. */
export interface HtmlOptions extends PasteContext {
  /** VS Code puts its language beside the html (`vscode-editor-data`) */
  codeLang?: string
  /**
   * A picture source the CALLER resolves (a file import's `bento-media:<n>`
   * placeholder for a picture inside the package): it becomes an image block
   * carrying that source, for the caller to replace with the bytes. Anything
   * this does not claim is read as a paste reads it.
   */
  heldImage?: (src: string) => boolean
  /** blocks one read may make, instead of LIMITS.blocks (a whole document
   *  imported is longer than anything copied) */
  maxBlocks?: number
}

/**
 * Clipboard html → blocks.
 *
 * The shapes this has to read are not tidy html; they are what Google Docs,
 * Word, Notion, GitHub and the open web each put on a clipboard, and each has
 * its own dialect for the same few things:
 *
 *   · Google Docs wraps the whole selection in `<b id="docs-internal-guid-…"
 *     style="font-weight:normal">` — a `<b>` that means NOT bold — and says
 *     bold and italic with `font-weight:700` / `font-style:italic` spans. A
 *     checklist item is `<li role="checkbox" aria-checked>`, its box an image.
 *     Nested list levels are sibling `<ul>`s, not children of the item.
 *   · Word marks a list item as `<p class=MsoListParagraph style="mso-list:l0
 *     level2 lfo1">` with its bullet or number as literal text in a span that
 *     says `mso-list:Ignore`. There is no `<ul>` at all.
 *   · GitHub and most docs sites: real lists, `<input type=checkbox>` task
 *     items, code in `<pre>` with the language on a class
 *     (`highlight-source-js`, `language-js`), alerts as
 *     `div.markdown-alert-warning`.
 *   · Notion: semantic tags, to-dos as a checkbox element in the item.
 */
export function fromHtml(html: string, opts: HtmlOptions = {}): Pasted {
  const doc = new DOMParser().parseFromString(html.slice(0, LIMITS.input), 'text/html')
  return fromBody(doc.body, opts)
}

/**
 * The same mapping, from a body already parsed INERT (DOMParser, or a
 * document from `createHTMLDocument` — never a live one). The body is
 * CONSUMED: junk subtrees and Word's list markers are removed from it. The
 * file importer (docimport.ts) comes in here, so a Word or web-page file and a
 * paste of the same text make the same blocks.
 */
export function fromBody(body: HTMLElement, opts: HtmlOptions = {}): Pasted {
  const doc = body.ownerDocument
  // Word's list markers first: they are read before they are removed
  const wordList = new Map<Element, { level: number; ordered: boolean }>()
  for (const p of [...body.querySelectorAll('[style*="mso-list"]')]) {
    const style = (p.getAttribute('style') ?? '').toLowerCase()
    if (/mso-list\s*:\s*ignore/.test(style)) continue
    const level = Number(/level(\d+)/.exec(style)?.[1] ?? 1)
    const marker = [...p.querySelectorAll('[style]')].find((s) => /mso-list\s*:\s*ignore/i.test(s.getAttribute('style') ?? ''))
    const text = (marker?.textContent ?? '').replace(/[\s\u00a0]+/g, '')
    wordList.set(p, { level: Math.max(1, Math.min(level, 9)), ordered: /^\(?[0-9a-zA-Z]{1,5}[.)]$/.test(text) })
  }
  for (const s of [...body.querySelectorAll('[style]')]) {
    if (/mso-list\s*:\s*ignore/i.test(s.getAttribute('style') ?? '')) s.remove()
  }
  for (const junk of [...body.querySelectorAll(DROP)]) junk.remove()
  // LibreOffice writes a deeper list level as a list holding only a list,
  // AFTER the list whose item owns it (`<ul><li>a</li></ul><ul><ul><li>b`):
  // that wrapper belongs inside the item before it
  for (const list of [...body.querySelectorAll('ul, ol')]) {
    const first = list.firstElementChild
    const prev = list.previousElementSibling
    if (!first || !/^(UL|OL)$/.test(first.tagName) || [...list.children].some((c) => c.tagName === 'LI')) continue
    const owner = prev && /^(UL|OL)$/.test(prev.tagName) ? prev.lastElementChild : null
    if (owner?.tagName === 'LI') owner.append(list)
  }

  const w = new Walker(doc, opts, wordList)
  w.flow(body, undefined, 0)
  return w.result()
}

interface Marks { strong?: boolean; em?: boolean; u?: boolean; s?: boolean; code?: boolean; sup?: boolean; sub?: boolean; mark?: boolean }

class Walker {
  blocks: Block[] = []
  truncated = false
  remoteImages = 0
  imageBytes = 0
  /** Word list items: the open item at each level, innermost last */
  wordStack: Block[] = []
  /** the inert document inline content is rebuilt in — never the live one */
  scratch: Document

  private opts: HtmlOptions
  private wordList: Map<Element, { level: number; ordered: boolean }>

  // no parameter properties: node's strip-only loader (the rig) refuses them
  constructor(doc: Document, opts: HtmlOptions, wordList: Map<Element, { level: number; ordered: boolean }>) {
    this.opts = opts
    this.wordList = wordList
    this.scratch = doc.implementation.createHTMLDocument('')
  }

  result(): Pasted {
    return {
      blocks: this.blocks,
      ...(this.truncated ? { truncated: true } : {}),
      ...(this.remoteImages ? { remoteImages: this.remoteImages } : {}),
    }
  }

  add(type: string, extra: Partial<Block>, parent: string | undefined): Block | null {
    if (this.blocks.length >= (this.opts.maxBlocks ?? LIMITS.blocks)) { this.truncated = true; return null }
    const b = mk(type, extra)
    if (parent) b.parent = parent
    this.blocks.push(b)
    return b
  }

  // ---- block flow ----------------------------------------------------------

  /** A container's children: runs of inline content become paragraphs, block
   *  elements are read by kind. */
  flow(el: Element, parent: string | undefined, depth: number): void {
    let inline: Node[] = []
    const flush = () => {
      if (!inline.length) return
      const nodes = inline
      inline = []
      this.paragraph(nodes, parent)
    }
    for (const child of [...el.childNodes]) {
      if (this.truncated) return
      if (child.nodeType === 3) { inline.push(child); continue }
      if (child.nodeType !== 1) continue
      const c = child as HTMLElement
      if (this.isBlock(c)) {
        flush()
        if (!c.matches('[style*="mso-list"]') || !this.wordList.has(c)) this.wordStack.length = 0
        this.block(c, parent, depth + 1)
      } else inline.push(c)
    }
    flush()
  }

  /** Block-level by tag, or an inline element WRAPPING blocks (Google Docs'
   *  whole-document `<b>`), which is read as a transparent container. */
  isBlock(el: Element): boolean {
    if (BLOCKISH.has(el.tagName)) return true
    if (el.tagName === 'INPUT') return false
    let v = this.wraps.get(el)
    if (v === undefined) { v = !!el.querySelector(BLOCK_SEL); this.wraps.set(el, v) }
    return v
  }
  private wraps = new WeakMap<Element, boolean>()

  block(el: HTMLElement, parent: string | undefined, depth: number): void {
    const tag = el.tagName
    if (depth > LIMITS.walkDepth) { this.paragraph([...el.childNodes], parent); return }
    const word = this.wordList.get(el)
    if (word) { this.wordItem(el, word, parent); return }
    if (HEADING[tag] || (el.getAttribute('role') === 'heading' && /^[1-6]$/.test(el.getAttribute('aria-level') ?? ''))) {
      const type = HEADING[tag] ?? `h${Math.min(3, Number(el.getAttribute('aria-level')))}`
      this.text(type, [...el.childNodes], parent, {})
      return
    }
    switch (tag) {
      case 'UL': case 'OL': case 'DL': this.list(el, parent, tag === 'OL', 0, depth); return
      case 'LI': case 'DT': case 'DD': this.item(el, parent, false, 0, depth); return
      case 'PRE': this.code(el, parent); return
      case 'HR': this.add('divider', {}, parent); return
      case 'TABLE': this.table(el, parent, depth); return
      case 'IMG': this.image(el, parent); return
      case 'BLOCKQUOTE': this.quote(el, parent); return
      case 'DETAILS': this.details(el, parent, depth); return
      case 'FIGURE': {
        // one picture and its caption are one image block, captioned
        const imgs = el.querySelectorAll('img')
        const cap = el.querySelector('figcaption')
        if (imgs.length === 1 && cap) {
          const before = this.blocks.length
          this.image(imgs[0] as HTMLElement, parent)
          const made = this.blocks[before]
          const caption = this.inline([...cap.childNodes], [])
          if (made?.type === 'image' && hasText(caption)) made.caption = caption
          else if (hasText(caption)) this.add('p', { html: caption }, parent)
          return
        }
        break
      }
      case 'FIGCAPTION': case 'CAPTION': case 'SUMMARY': case 'LEGEND':
        this.paragraph([...el.childNodes], parent); return
    }
    const cls = typeof el.className === 'string' ? el.className : ''
    // a GitHub alert, and the html <aside>: a callout holding its own blocks
    const alert = /\bmarkdown-alert-(note|tip|important|warning|caution)\b/.exec(cls)
    if (alert || tag === 'ASIDE') {
      const box = this.add('callout', { tone: alert ? alert[1] : 'note' }, parent)
      if (!box) return
      for (const t of [...el.querySelectorAll(':scope > .markdown-alert-title')]) t.remove()
      this.flow(el, box.id, depth)
      // the box's first paragraph is its own text, the way a callout is typed
      const first = this.blocks[this.blocks.indexOf(box) + 1]
      if (first && first.parent === box.id && first.type === 'p') {
        box.html = first.html
        this.blocks.splice(this.blocks.indexOf(first), 1)
        for (const b of this.blocks) if (b.parent === first.id) b.parent = box.id
      }
      return
    }
    // Word's paragraph styles that are really headings or quotes
    if (/\bMsoTitle\b/.test(cls)) { this.text('h1', [...el.childNodes], parent, {}); return }
    if (/\bMsoSubtitle\b/.test(cls)) { this.text('h2', [...el.childNodes], parent, {}); return }
    if (/\bMso(Intense)?Quote\b/.test(cls)) { this.text('quote', [...el.childNodes], parent, {}); return }
    // a block painted as preformatted monospace — what VS Code and most code
    // views copy — is code, one line per child line
    const style = (el as HTMLElement).style
    if (style && /^pre/.test(style.whiteSpace ?? '') && MONO.test(style.fontFamily ?? '')) {
      this.add('code', { html: escText(linesOf(el).replace(/\n+$/, '').slice(0, LIMITS.code)), ...(langOk(this.opts.codeLang) ? { lang: this.opts.codeLang!.toLowerCase() } : {}) }, parent)
      return
    }
    // a paragraph that starts with a checkbox is a to-do (outside a list)
    const box = el.querySelector(':scope > input[type=checkbox], :scope > label > input[type=checkbox]')
    if (box && !this.hasBlockChild(el)) {
      this.text('todo', [...el.childNodes], parent, { done: (box as HTMLInputElement).hasAttribute('checked') })
      return
    }
    if (this.hasBlockChild(el)) { this.flow(el, parent, depth); return }
    this.paragraph([...el.childNodes], parent)
  }

  hasBlockChild(el: Element): boolean {
    // a picture inside a paragraph does not make it a container: it is placed
    // after the paragraph's text (`text`)
    for (const c of el.children) if (c.tagName !== 'IMG' && this.isBlock(c)) return true
    return false
  }

  /** Inline nodes as one paragraph — and any pictures in them as image blocks
   *  after it, since a block's html holds no image. */
  paragraph(nodes: Node[], parent: string | undefined): void {
    this.text('p', nodes, parent, {})
  }

  text(type: string, nodes: Node[], parent: string | undefined, extra: Partial<Block>): Block | null {
    const imgs: HTMLElement[] = []
    const html = this.inline(nodes, imgs)
    let made: Block | null = null
    if (hasText(html)) made = this.add(type, { html, ...extra }, parent)
    for (const img of imgs) this.image(img, parent)
    return made
  }

  // ---- lists ---------------------------------------------------------------

  list(el: Element, parent: string | undefined, ordered: boolean, level: number, depth: number): void {
    if (depth > LIMITS.walkDepth) { this.paragraph([...el.childNodes], parent); return }
    let last: Block | null = null
    for (const child of [...el.childNodes]) {
      if (this.truncated) return
      if (child.nodeType === 1) {
        const c = child as HTMLElement
        if (c.tagName === 'LI' || c.tagName === 'DT' || c.tagName === 'DD') {
          last = this.item(c, parent, ordered, level, depth + 1) ?? last
          continue
        }
        if (c.tagName === 'UL' || c.tagName === 'OL') {
          // Google Docs: a deeper level is a SIBLING list, owned by the item before it
          const deeper = level + 1 < LIMITS.listDepth
          this.list(c, deeper ? (last?.id ?? parent) : parent, c.tagName === 'OL', deeper ? level + 1 : level, depth + 1)
          continue
        }
        last = this.item(c, parent, ordered, level, depth + 1) ?? last
      } else if (child.nodeType === 3 && (child.textContent ?? '').trim()) {
        last = this.text(ordered ? 'number' : 'bullet', [child], parent, {}) ?? last
      }
    }
  }

  /** One list item: its own line, then whatever it holds as its children. */
  item(li: HTMLElement, parent: string | undefined, ordered: boolean, level: number, depth: number): Block | null {
    if (depth > LIMITS.walkDepth) return this.text(ordered ? 'number' : 'bullet', [...li.childNodes], parent, {})
    // A CHECKBOX DRAWN AS AN ELEMENT (Notion's `div.checkbox-on`) is taken
    // off first: it is a block-level tag, and would otherwise read as the
    // item's first child rather than as what makes the item a to-do
    const cls = (e: Element) => (typeof (e as HTMLElement).className === 'string' ? (e as HTMLElement).className : '')
    let done: boolean | undefined
    for (const c of [...li.children]) {
      if (c.tagName !== 'INPUT' && /\bcheckbox\b/i.test(cls(c)) && !(c.textContent ?? '').trim()) {
        done = /checkbox-on|\bchecked\b/i.test(cls(c))
        c.remove()
        break
      }
    }
    const own: Node[] = []
    const rest: Element[] = []
    const said = () => own.some((n) => (n.textContent ?? '').trim())
    for (const child of [...li.childNodes]) {
      if (child.nodeType === 1 && this.isBlock(child as Element) && (child as Element).tagName !== 'IMG') {
        const c = child as Element
        // Google Docs and Notion wrap the item's own text in a <p>/<div>
        if (!rest.length && !said() && /^(P|DIV|SPAN|LABEL)$/.test(c.tagName) && !this.hasBlockChild(c)) {
          own.push(...c.childNodes)
          continue
        }
        rest.push(c)
      } else if (!rest.length) own.push(child)
      else if (child.nodeType === 1 || (child.textContent ?? '').trim()) rest.push(child as Element)
    }
    // A TO-DO, in each dialect: an <input type=checkbox>, an ARIA checkbox item
    // (Google Docs), a checkbox element by class (Notion), or `[ ] ` text
    if (li.getAttribute('role') === 'checkbox') done = li.getAttribute('aria-checked') === 'true'
    const input = li.querySelector('input[type=checkbox]')
    if (input && done === undefined && own.some((n) => n === input || n.contains?.(input))) done = input.hasAttribute('checked')
    const boxEl = done === undefined ? own.find((n) => n.nodeType === 1 && /\bcheckbox\b/i.test(cls(n as Element))) as Element | undefined : undefined
    if (boxEl) done = /checkbox-on|\bchecked\b/i.test(cls(boxEl))
    if (done !== undefined) {
      // the box itself is not text: Docs draws it as an image, Notion as an element
      for (let i = 0; i < own.length; i++) {
        const n = own[i]
        if (n.nodeType !== 1) { if ((n.textContent ?? '').trim()) break; continue }
        const e = n as Element
        if (e.tagName === 'IMG' || e.tagName === 'INPUT' || /\bcheckbox\b/i.test(cls(e))) { own.splice(i--, 1); continue }
        const lead = e.querySelector('img, input[type=checkbox]')
        if (lead && !(e.textContent ?? '').trim()) { own.splice(i--, 1); continue }
        if (lead) lead.remove()
        break
      }
    }
    const imgs: HTMLElement[] = []
    let html = this.inline(own, imgs)
    if (done === undefined) {
      const m = /^\s*\[([ xX])\]\s+/.exec(codeText(html))
      if (m) { done = m[1] !== ' '; html = dropLeading(html, m[0].length) }
    }
    const type = done !== undefined ? 'todo' : ordered ? 'number' : 'bullet'
    const block = this.add(type, { html, ...(done !== undefined ? { done } : {}) }, parent)
    if (!block) return null
    for (const img of imgs) this.image(img, block.id)
    const deeper = level + 1 < LIMITS.listDepth
    for (const c of rest) {
      if (this.truncated) break
      if (c.nodeType !== 1) { this.paragraph([c], deeper ? block.id : parent); continue }
      if (c.tagName === 'UL' || c.tagName === 'OL') this.list(c, deeper ? block.id : parent, c.tagName === 'OL', deeper ? level + 1 : level, depth + 1)
      else this.block(c as HTMLElement, deeper ? block.id : parent, depth + 1)
    }
    return block
  }

  /** A Word list paragraph, nested by its `levelN`. */
  wordItem(el: HTMLElement, word: { level: number; ordered: boolean }, parent: string | undefined): void {
    const level = Math.min(word.level, LIMITS.listDepth)
    this.wordStack.length = Math.min(this.wordStack.length, level - 1)
    const owner = this.wordStack[this.wordStack.length - 1]?.id ?? parent
    const b = this.text(word.ordered ? 'number' : 'bullet', [...el.childNodes], owner, {})
    if (b) this.wordStack[level - 1] = b
  }

  // ---- the other blocks ----------------------------------------------------

  code(el: HTMLElement, parent: string | undefined): void {
    const text = linesOf(el).replace(/\n$/, '').slice(0, LIMITS.code)
    // the language, from wherever this dialect keeps it
    let lang = el.getAttribute('lang') ?? el.getAttribute('data-language') ?? ''
    const codeEl = el.querySelector('code')
    const classes = [el, codeEl, el.parentElement, el.parentElement?.parentElement]
      .map((e) => (e && typeof (e as HTMLElement).className === 'string' ? (e as HTMLElement).className : '')).join(' ')
    const m = /\b(?:language|lang|highlight-source)-([\w#+.-]{1,32})/i.exec(classes)
    if (!lang && m) lang = m[1]
    if (!lang && codeEl) lang = codeEl.getAttribute('data-lang') ?? ''
    this.add('code', { html: escText(text), ...(langOk(lang) ? { lang: lang.toLowerCase() } : {}) }, parent)
  }

  quote(el: HTMLElement, parent: string | undefined): void {
    // A QUOTE HOLDS LINES, not blocks (it is not a container): every block
    // inside it becomes a line of the one quote.
    const imgs: HTMLElement[] = []
    const html = this.inline([...el.childNodes], imgs)
    if (hasText(html)) this.add('quote', { html }, parent)
    for (const img of imgs) this.image(img, parent)
  }

  details(el: HTMLElement, parent: string | undefined, depth: number): void {
    const summary = el.querySelector(':scope > summary')
    const head = summary ? this.inline([...summary.childNodes], []) : ''
    const fold = this.add('toggle', { html: head, open: el.hasAttribute('open') }, parent)
    if (!fold) return
    summary?.remove()
    this.flow(el, fold.id, depth)
  }

  table(el: HTMLElement, parent: string | undefined, depth: number): void {
    const trs = [...el.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')]
    const grid = trs.map((tr) => [...tr.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH'))
    // A LAYOUT TABLE — one cell, or one column of whole blocks — is how email
    // and old pages lay out a page, not a table of data: read what is in it.
    const cells = grid.reduce((n, r) => n + r.length, 0)
    if (cells <= 1 || grid.every((r) => r.length <= 1) && grid.some((r) => r[0] && this.hasBlockChild(r[0]))) {
      for (const r of grid) for (const c of r) this.flow(c, parent, depth)
      return
    }
    const rows: string[][] = []
    const align: string[] = []
    for (const r of grid.slice(0, TABLE_MAX_ROWS)) {
      const row: string[] = []
      for (const c of r) {
        if (row.length >= TABLE_MAX_COLS) break
        const html = this.inline([...c.childNodes], [], true)
        row.push(capHtml(html, LIMITS.cell))
        const a = ((c as HTMLElement).style?.textAlign || c.getAttribute('align') || '').toLowerCase()
        if (rows.length === 0) align.push(a === 'center' || a === 'right' || a === 'left' ? a : '')
        // a spanned cell keeps the grid square: the cells it covers are empty
        const span = Math.min(Number(c.getAttribute('colspan')) || 1, TABLE_MAX_COLS)
        for (let k = 1; k < span && row.length < TABLE_MAX_COLS; k++) { row.push(''); if (rows.length === 0) align.push('') }
      }
      rows.push(row)
    }
    const width = Math.max(1, ...rows.map((r) => r.length))
    const header = !!el.querySelector(':scope > thead') || (grid[0]?.length > 0 && grid[0].every((c) => c.tagName === 'TH'))
    const b = this.add('table', {}, parent)
    if (!b) return
    writeTable(b, {
      rows: rows.map((r) => Array.from({ length: width }, (_, k) => r[k] ?? '')),
      cols: Array<number>(width).fill(1),
      colAlign: Array.from({ length: width }, (_, k) => align[k] ?? ''),
      header,
    })
  }

  image(img: HTMLElement, parent: string | undefined): void {
    const src = (img.getAttribute('src') ?? '').trim()
    const alt = (img.getAttribute('alt') ?? '').trim().slice(0, 500)
    if (this.opts.heldImage?.(src)) {
      this.add('image', { src, ...(alt ? { alt } : {}) }, parent)
      return
    }
    if (dataImage(src) && this.imageBytes + src.length <= LIMITS.images) {
      this.imageBytes += src.length
      this.add('image', { src: src.replace(/\s+/g, ''), ...(alt ? { alt } : {}) }, parent)
      return
    }
    const url = externalHref(src)
    if (url) {
      // never fetched — kept as where it was, which a reader can choose to open
      this.remoteImages++
      const a = this.scratch.createElement('a')
      a.setAttribute('href', url)
      a.textContent = alt || url
      this.add('p', { html: clean(a.outerHTML) }, parent)
      return
    }
    if (alt) this.add('p', { html: clean(escText(alt)) }, parent)
  }

  // ---- inline ----------------------------------------------------------------

  /**
   * Inline nodes → the format's inline html. Rebuilt NODE BY NODE in an inert
   * scratch document from what each node means (its tag and the inline style
   * the dialects use for bold and italic), then through sanitizeInline and the
   * canonical mark order. `cell` reads block structure inside a table cell as
   * line breaks. Pictures are handed back in `imgs` for the caller to place.
   */
  inline(nodes: Node[], imgs: HTMLElement[], cell = false): string {
    const out = this.scratch.createElement('div')
    let budget = LIMITS.cell * 8
    const walk = (node: Node, into: Element, marks: Marks, depth: number, inLink: boolean): void => {
      if (budget <= 0) return
      if (node.nodeType === 3) {
        const text = (node.textContent ?? '').replace(/[\t\n\r\f ]+/g, ' ')
        budget -= text.length
        if (text) into.append(this.scratch.createTextNode(text))
        return
      }
      if (node.nodeType !== 1) return
      const el = node as HTMLElement
      const tag = el.tagName
      if (tag === 'BR') { into.append(this.scratch.createElement('br')); return }
      if (tag === 'IMG') { if (!cell) imgs.push(el); else if (el.getAttribute('alt')) into.append(this.scratch.createTextNode(el.getAttribute('alt')!)); return }
      if (tag === 'INPUT') return
      if (depth > LIMITS.walkDepth) { into.append(this.scratch.createTextNode((el.textContent ?? '').slice(0, 2000))); return }
      // block structure INSIDE inline content (a table cell, a quote, a list
      // item's second paragraph): a line break between blocks, a space between cells
      // one break per LINE: a table or list wrapper is not a line of its own
      const blockish = BLOCKISH.has(tag) && !/^(IMG|TD|TH|TABLE|THEAD|TBODY|TFOOT|UL|OL|DL)$/.test(tag)
      if (blockish && lastIsText(out)) into.append(this.scratch.createElement('br'))
      if ((tag === 'TD' || tag === 'TH') && into.lastChild) into.append(this.scratch.createTextNode(' '))
      if ((tag === 'LI') && (el.parentElement?.tagName === 'UL' || el.parentElement?.tagName === 'OL')) into.append(this.scratch.createTextNode('• '))
      let host: Element = into
      const want = marksOf(el, marks, inLink)
      for (const k of Object.keys(want) as Array<keyof Marks>) {
        if (!want[k] || marks[k]) continue
        const tagName = k === 'strong' ? 'strong' : k === 'em' ? 'em' : k
        const m = this.scratch.createElement(tagName)
        host.append(m)
        host = m
      }
      let link = inLink
      if (tag === 'A' && !inLink) {
        const href = externalHref(el.getAttribute('href') ?? '')
        if (href) {
          const a = this.scratch.createElement('a')
          a.setAttribute('href', href)
          host.append(a)
          host = a
          link = true
        }
      }
      const next = { ...marks, ...want }
      for (const c of [...el.childNodes]) walk(c, host, next, depth + 1, link)
    }
    for (const n of nodes) walk(n, out, {}, 0, false)
    out.normalize()
    for (const n of [...out.querySelectorAll('*'), out]) {
      for (const c of n.childNodes) if (c.nodeType === 3) c.textContent = (c.textContent ?? '').replace(/ {2,}/g, ' ')
    }
    tidyBreaks(out)
    outerSpaces(out)
    trimEdges(out)
    return clean(out.innerHTML)
  }
}

/** The marks an element adds, in its tag and its inline style. */
function marksOf(el: HTMLElement, outer: Marks, inLink: boolean): Marks {
  const tag = el.tagName
  const st = el.style
  const weight = (st?.fontWeight ?? '').trim().toLowerCase()
  const light = weight === 'normal' || weight === 'lighter' || (/^\d+$/.test(weight) && Number(weight) <= 500)
  // A BROWSER'S OWN SNAPSHOT of what it copied — Chrome and Safari write the
  // COMPUTED style of every run (orphans, widows, -webkit-text-stroke-width
  // and the rest) — says font-weight 700 for a word copied out of a HEADING.
  // That is the heading's look, not a bold the writer chose: a word copied
  // from a title into a sentence must not arrive bold. A bold the writer did
  // choose is still a <b>/<strong> in that snapshot, and Docs' and Word's
  // weight spans carry no such properties, so both still read as bold.
  const snapshot = /(?:^|;)\s*(?:orphans|widows|-webkit-text-stroke-width)\s*:/i.test(el.getAttribute('style') ?? '')
  const heavy = !snapshot && (weight === 'bold' || weight === 'bolder' || (/^\d+$/.test(weight) && Number(weight) >= 600))
  const italic = (st?.fontStyle ?? '').toLowerCase()
  const deco = `${st?.textDecoration ?? ''} ${st?.textDecorationLine ?? ''}`.toLowerCase()
  const va = (st?.verticalAlign ?? '').toLowerCase()
  const m: Marks = {}
  if (((tag === 'B' || tag === 'STRONG') && !light) || heavy) m.strong = true
  if (((tag === 'I' || tag === 'EM' || tag === 'CITE' || tag === 'DFN' || tag === 'VAR') && italic !== 'normal') || italic === 'italic' || italic === 'oblique') m.em = true
  // a link is underlined by every source that draws one: that is the link, not a mark
  if (!inLink && tag !== 'A' && ((tag === 'U' || tag === 'INS') || deco.includes('underline'))) m.u = true
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || deco.includes('line-through')) m.s = true
  if (tag === 'SUP' || va === 'super') m.sup = true
  if (tag === 'SUB' || va === 'sub') m.sub = true
  if (tag === 'MARK') m.mark = true
  // `<font face>` is how LibreOffice's html says a typeface
  const face = tag === 'FONT' ? el.getAttribute('face') ?? '' : ''
  if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT' || ((MONO.test(st?.fontFamily ?? '') || MONO.test(face)) && !outer.code)) m.code = true
  return m
}

/** Is there text in the rebuilt run so far, after its last line break? */
function lastIsText(root: Element): boolean {
  let n: Node | null = root.lastChild
  while (n && n.nodeType === 1 && (n as Element).tagName !== 'BR' && n.lastChild) n = n.lastChild
  return !!n && !(n.nodeType === 1 && (n as Element).tagName === 'BR') && !!(root.textContent ?? '').trim()
}

/** No space hugging a line break: `a <br> b` is `a<br>b`, as typed. */
function tidyBreaks(root: Element): void {
  for (const br of [...root.querySelectorAll('br')]) {
    const prev = br.previousSibling, next = br.nextSibling
    if (prev?.nodeType === 3) prev.textContent = (prev.textContent ?? '').replace(/[ \t]+$/, '')
    if (next?.nodeType === 3) next.textContent = (next.textContent ?? '').replace(/^[ \t]+/, '')
  }
}

/**
 * A space at the edge of a mark goes OUTSIDE it: Docs and Word routinely bold
 * "word " with its trailing space, and `**word **` is not bold in Markdown.
 */
function outerSpaces(root: Element): void {
  for (const el of [...root.querySelectorAll('strong,em,u,s,code,sub,sup,mark,a')].reverse()) {
    const first = el.firstChild, last = el.lastChild
    if (first?.nodeType === 3 && /^ /.test(first.textContent ?? '')) {
      first.textContent = (first.textContent ?? '').replace(/^ +/, '')
      el.before(' ')
    }
    if (last?.nodeType === 3 && / $/.test(last.textContent ?? '')) {
      last.textContent = (last.textContent ?? '').replace(/ +$/, '')
      el.after(' ')
    }
  }
}

/** Leading and trailing whitespace and line breaks off a rebuilt run. */
function trimEdges(root: Element): void {
  for (const end of ['first', 'last'] as const) {
    for (;;) {
      let n: Node | null = root
      while (n && n.nodeType === 1 && (end === 'first' ? n.firstChild : n.lastChild)) n = end === 'first' ? n.firstChild : n.lastChild
      if (!n || n === root) break
      if (n.nodeType === 1 && (n as Element).tagName === 'BR') { n.parentNode!.removeChild(n); continue }
      if (n.nodeType === 3) {
        const t = n.textContent ?? ''
        const cut = end === 'first' ? t.replace(/^[\s\u00a0]+/, '') : t.replace(/[\s\u00a0]+$/, '')
        if (cut) { if (cut !== t) n.textContent = cut; break }
      }
      // an empty text node or an empty element: remove it and look again
      const p: Node | null = n.parentNode
      p?.removeChild(n)
      if (!p) break
    }
  }
}

/** Text of a preformatted element, with its line structure. */
function linesOf(el: Element): string {
  let out = ''
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out += n.textContent ?? ''; return }
    if (n.nodeType !== 1) return
    const tag = (n as Element).tagName
    if (tag === 'BR') { out += '\n'; return }
    const line = (tag === 'DIV' || tag === 'P') && n !== el
    if (line && out && !out.endsWith('\n')) out += '\n'
    for (const c of n.childNodes) walk(c)
    if (line && !out.endsWith('\n')) out += '\n'
  }
  walk(el)
  return out.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n')
}

const langOk = (lang: string | undefined): boolean => !!lang && /^[A-Za-z0-9_+#.-]{1,32}$/.test(lang)

/**
 * A code block's text out of its stored html: entities decoded, any markup
 * dropped (a code block's html is text — sanitize.ts escText), line breaks
 * kept. Through the mark parser rather than the DOM, so it is the same in the
 * rig and in the browser.
 */
function codeText(html: string): string {
  return parseRuns(html).map((r) => (r.br ? '\n' : r.text)).join('')
}

/** Html with its first `n` characters of TEXT removed, marks kept. */
function dropLeading(html: string, n: number): string {
  return sliceHtml(html, n, Infinity)
}

/** A run of html cut to `max` characters of text. */
function capHtml(html: string, max: number): string {
  return textLength(parseRuns(html)) > max ? sliceHtml(html, 0, max) : html
}

/**
 * The part of a block's inline html between two TEXT offsets — the same
 * offsets marks.ts measures a selection in (a `<br>` counts one). Marks are
 * kept, cut at the edges.
 */
export function sliceHtml(html: string, start: number, end: number): string {
  const out: Run[] = []
  let at = 0
  for (const r of parseRuns(html)) {
    const len = r.br ? 1 : r.text.length
    const a = Math.max(start, at), b = Math.min(end, at + len)
    if (b > a) out.push(r.br ? r : { ...r, text: r.text.slice(a - at, b - at) })
    at += len
  }
  return serializeRuns(out)
}

// ---- the bento flavour ---------------------------------------------------------

/**
 * The block types the flavour carries, and per type the fields it may set.
 *
 * AN ALLOWLIST, so a payload cannot set a field this build has not decided is
 * safe to take from a stranger. A type outside it — a view, a chart, a field
 * value, anything newer than this build — arrives as the paragraph its own
 * `html` already is: readable, and nothing it names (a schema, a period) is
 * assumed to exist here.
 */
export const CARRY: Readonly<Record<string, readonly string[]>> = {
  p: [], h1: ['toggle', 'open'], h2: ['toggle', 'open'], h3: ['toggle', 'open'], bullet: [], number: [], quote: [], divider: [],
  todo: ['done'], toggle: ['open'], callout: ['tone', 'icon'], code: ['lang'],
  table: ['rows', 'cols', 'colAlign', 'header'],
  image: ['src', 'alt', 'caption', 'width', 'w', 'h'],
  media: ['src', 'kind', 'alt', 'caption', 'poster', 'controls', 'loop', 'muted', 'width', 'w', 'h'],
  link: ['url', 'title', 'desc', 'site', 'icon', 'image'],
  pagelink: ['page'], embed: ['page', 'anchor', 'block'],
  canvas: ['ratio'],
  toc: [], columns: [], column: ['weight'],
  diagram: [], math: [],
}

/**
 * The registered types that are NOT carried, and why each arrives as its words:
 * they mean something only beside this space's own schema or history. Written
 * down so that a new type is a decision here and never an omission
 * (scripts/test-spaces-paste.ts holds the two lists to the registry).
 */
export const NOT_CARRIED: ReadonlySet<string> = new Set(['prop', 'view', 'chart'])

/** A block whose html is SOURCE — stored as escaped text, never inline markup. */
export const isSource = (type: string): boolean => type === 'code' || type === 'diagram' || type === 'math'

/** Source html from anywhere, rebuilt from its text in the form its type stores. */
function sourceHtml(type: string, html: string): string {
  if (type === 'code') return escText(codeText(html).slice(0, LIMITS.code))
  if (type === 'diagram') return diagramHtml(diagramSource(html).slice(0, LIMITS.code))
  return escSource(sourceOf(html).slice(0, LIMITS.code))
}

/**
 * Columns only where they can stand: a column belongs to a layout, a layout
 * holds two or more, and none goes inside another (columns.ts). Copying part of
 * a layout, pasting one into a column, or a payload from anywhere can break
 * each of those; what is in them is kept, in order, and only the frame goes.
 */
export function tidyColumns(blocks: Block[], insideColumn = false): Block[] {
  const byId = new Map(blocks.map((b) => [b.id, b]))
  for (const c of [...blocks]) {
    if (!isColumn(c) || isLayout(byId.get(c.parent ?? ''))) continue
    for (const b of blocks) if (b.parent === c.id) { if (c.parent) b.parent = c.parent; else delete b.parent }
    blocks.splice(blocks.indexOf(c), 1)
  }
  for (const l of blocks.filter(isLayout)) {
    let last: Block | undefined
    for (const b of blocks) if (b.parent === l.id) { if (isColumn(b)) last = b; else if (last) b.parent = last.id; else if (l.parent) b.parent = l.parent; else delete b.parent }
    if (insideColumn || inColumns(blocks, l.id) || columnsOf(blocks, l.id).length < MIN_COLUMNS) dissolve(blocks, l.id)
  }
  return blocks
}

interface Payload { bento: 'spaces-blocks'; v: 1; from?: string; blocks: Block[]; assets?: Record<string, string>; footnotes?: Record<string, string> }

/**
 * Blocks → the bento flavour: the blocks as they are, plus the embedded bytes
 * they point at and the footnotes they cite, so another space can take them
 * whole. REVIEW THREADS DO NOT TRAVEL — a clipboard is readable by every app,
 * and a comment is workspace, not document (model.ts `Comment`).
 */
export function toInternal(blocks: Block[], doc: SpacesDoc): string {
  const out = JSON.parse(JSON.stringify(blocks)) as Block[]
  const assets: Record<string, string> = {}
  let bytes = 0
  for (const b of out) {
    delete b.comments
    for (const k of ['src', 'poster', 'image'] as const) {
      const v = b[k]
      if (typeof v !== 'string' || !v.startsWith('asset:')) continue
      const key = v.slice(6)
      const data = doc.assets?.[key]
      if (typeof data === 'string' && bytes + data.length <= LIMITS.internal / 2) { assets[key] = data; bytes += data.length }
    }
  }
  const footnotes: Record<string, string> = {}
  for (const b of out) {
    for (const label of refsIn(`${b.html ?? ''}${Array.isArray(b.rows) ? JSON.stringify(b.rows) : ''}`)) {
      const note = doc.footnotes?.[label]
      if (typeof note === 'string') footnotes[label] = note
    }
  }
  const payload: Payload = {
    // NOT the space's docId (`from` is reserved and unread): a clipboard is
    // readable by every app, and a stable id for the document is a
    // fingerprint nothing on the reading side needs
    bento: 'spaces-blocks', v: 1, blocks: out,
    ...(Object.keys(assets).length ? { assets } : {}),
    ...(Object.keys(footnotes).length ? { footnotes } : {}),
  }
  return JSON.stringify(payload)
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)
const num = (v: unknown, lo: number, hi: number): number | undefined =>
  (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined)

/**
 * The bento flavour → blocks, or null when it is not one.
 *
 * Every block is REBUILT: a fresh id, a parent only when it names an earlier
 * block of the same payload, the type's allowed fields only, each checked for
 * type and range, every piece of html through the inline sanitizer, and an
 * address only when it is local (`asset:` the payload carries, or `data:`).
 * A page link or embed is kept only when this space has that page.
 */
export function fromInternal(json: string, ctx: PasteContext = {}): Pasted | null {
  if (!json || json.length > LIMITS.internal) return null
  let raw: unknown
  try { raw = JSON.parse(json) } catch { return null }
  if (!isObj(raw) || raw.bento !== 'spaces-blocks' || raw.v !== 1 || !Array.isArray(raw.blocks)) return null
  const srcAssets = isObj(raw.assets) ? raw.assets : {}
  const assets: Record<string, string> = {}
  const blocks: Block[] = []
  const rename = new Map<string, string>()
  const kept = new Map<string, Block>()
  let truncated = false
  // an `asset:` the payload carries is re-keyed on the way in (clipboard.ts
  // interns the bytes); one it does not carry is kept only when this space
  // already holds that very key — the same space, pasted into itself
  const local = (v: unknown, kind: RegExp): string | undefined => {
    if (typeof v !== 'string') return undefined
    if (v.startsWith('asset:')) {
      const key = v.slice(6)
      if (!/^[A-Za-z0-9_~-]{1,128}$/.test(key)) return undefined
      const data = Object.hasOwn(srcAssets, key) ? srcAssets[key] : undefined
      if (typeof data === 'string' && data.length <= LIMITS.image * 2 && kind.test(data)) { assets[key] = data; return v }
      return ctx.assetExists?.(key) ? v : undefined
    }
    if (v.length <= LIMITS.image && kind.test(v)) return v
    return undefined
  }
  for (const item of raw.blocks as unknown[]) {
    if (blocks.length >= LIMITS.blocks) { truncated = true; break }
    if (!isObj(item)) continue
    const type = typeof item.type === 'string' ? item.type : 'p'
    const fields = Object.hasOwn(CARRY, type) ? CARRY[type] : null
    const html = typeof item.html === 'string' ? item.html.slice(0, LIMITS.cell * 4) : ''
    const b: Block = { id: uid('b'), type: fields ? type : 'p', html: '' }
    if (typeof item.id === 'string') rename.set(item.id, b.id)
    const parent = typeof item.parent === 'string' ? rename.get(item.parent) : undefined
    if (parent && kept.has(parent)) b.parent = parent
    b.html = isSource(b.type) ? sourceHtml(b.type, html) : clean(html)
    for (const k of fields ?? []) {
      if (type === 'table' && k !== 'rows') continue
      const v = item[k]
      switch (k) {
        case 'toggle': if (v === true) b.toggle = true; break
        case 'weight': { const n = num(v, 0.01, 100); if (n !== undefined) b.weight = n; break }
        case 'block': if (typeof v === 'string' && BLOCK_ID.test(v)) b.block = v; break
        case 'done': case 'open': case 'header': case 'controls': case 'loop': case 'muted':
          if (typeof v === 'boolean') b[k] = v; break
        case 'lang': if (langOk(str(v, 32))) b.lang = String(v); break
        case 'tone': if (typeof v === 'string' && /^[a-z]{1,24}$/.test(v)) b.tone = v; break
        case 'kind': if (v === 'video' || v === 'audio') b.kind = v; break
        case 'icon': { const s = str(v, 16); if (s && !/[<>&"'\s]/.test(s)) b.icon = s; break }
        case 'alt': case 'title': case 'desc': case 'site': case 'anchor': { const s = str(v, 500); if (s) b[k] = s; break }
        case 'caption': { const s = str(v, LIMITS.cell); if (s) b.caption = clean(s); break }
        case 'width': { const n = num(v, 10, 100); if (n !== undefined) b.width = n; break }
        case 'w': case 'h': { const n = num(v, 1, 20000); if (n !== undefined) b[k] = Math.round(n); break }
        case 'ratio': { const n = num(v, 0.1, 10); if (n !== undefined) b[k] = n; break }
        case 'url': { const u = externalHref(v); if (u) b.url = u.slice(0, 2048); break }
        case 'src':
          if (type === 'image') { const s = local(v, DATA_IMAGE); if (s) b.src = s }
          else { const s = local(v, DATA_MEDIA); if (s) b.src = s }
          break
        case 'poster': case 'image': { const s = local(v, DATA_IMAGE); if (s) b[k] = s; break }
        case 'page': if (typeof v === 'string' && ctx.pageExists?.(v)) b.page = v; break
        case 'rows': if (Array.isArray(v)) {
          const shape = tableOf({ id: '', type: 'table', rows: v as string[][], cols: item.cols as number[], colAlign: item.colAlign as string[], header: item.header as boolean })
          writeTable(b, { ...shape, rows: shape.rows.map((r) => r.map((c) => clean(capHtml(c, LIMITS.cell)))) })
        } break
      }
    }
    // a card or a picture that lost what it pointed at is the text it was
    if ((b.type === 'pagelink' || b.type === 'embed') && !b.page) { b.type = 'p'; delete b.anchor; delete b.block }
    if ((b.type === 'image' || b.type === 'media') && !b.src) {
      const keep = { id: b.id, parent: b.parent }
      for (const k of Object.keys(b)) delete b[k]
      Object.assign(b, keep, { type: 'p', html: clean(escText(String(item.alt ?? item.caption ?? ''))) })
      if (!b.parent) delete b.parent
    }
    if (b.type === 'link') b.html = linkCardHtml(linkCard(b))
    if (b.type === 'table' && !Array.isArray(b.rows)) { b.type = 'p'; b.html = clean(html) }
    // a canvas card keeps where it sits
    if (b.parent && kept.get(b.parent)?.type === 'canvas') {
      const x = num(item.x, -100000, 100000), y = num(item.y, -100000, 100000)
      if (x !== undefined && y !== undefined) { b.x = x; b.y = y }
    }
    if (b.type === 'p' && !hasText(b.html ?? '')) continue
    blocks.push(b)
    kept.set(b.id, b)
  }
  const footnotes: Record<string, string> = {}
  if (isObj(raw.footnotes)) {
    for (const [k, v] of Object.entries(raw.footnotes)) {
      if (typeof v === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(k) && Object.keys(footnotes).length < 500) footnotes[k] = clean(v.slice(0, LIMITS.cell))
    }
  }
  if (!blocks.length) return null
  return {
    blocks,
    ...(Object.keys(assets).length ? { assets } : {}),
    ...(Object.keys(footnotes).length ? { footnotes } : {}),
    ...(truncated ? { truncated } : {}),
  }
}

// ---- copy out -------------------------------------------------------------------

/**
 * Blocks → Markdown, through the exporter's own registry (blocks.ts toMd,
 * mdLayout), so a copied range says exactly what a downloaded page says.
 */
export function toMarkdown(blocks: Block[], ctx: MdCtx): string {
  const out: string[] = []
  const layout = mdLayout(blocks)
  const item = (b: Block | undefined) => !!b && (b.type === 'bullet' || b.type === 'number' || b.type === 'todo')
  blocks.forEach((b, i) => {
    const { quote, indent, sep, close } = layout[i]
    const text = ctx.inline(b.html ?? '')
    const spec = SPEC.get(b.type)
    const own = (spec?.toMd ? spec.toMd(b, text, indent, ctx) : [text]).flatMap((l) => l.split('\n'))
    out.push(...own.map((l) => (l ? quote + l : quote.trimEnd())))
    for (const c of close) out.push(c.line ? c.quote + c.line : c.quote.trimEnd())
    // a list stays ONE list: no blank line between two of its items, which
    // every other program reads as a list of separate paragraphs
    if (!(sep === '' && !close.length && item(b) && item(blocks[i + 1]))) out.push(sep)
  })
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

/**
 * Blocks → html for other programs (a word processor, a mail, a web editor).
 *
 * Built with createElement in an INERT document, never from strings: a block's
 * inline html goes through sanitizeInline and is parsed inert before its nodes
 * are adopted, and every other value (a code block's text, an alt, a url) is
 * set as text or as an attribute value through the DOM. Internal `#p/` links
 * mean nothing outside this space and leave as their words.
 */
export function toHtml(blocks: Block[], doc: SpacesDoc): string {
  const out = document.implementation.createHTMLDocument('')
  const root = out.createElement('div')
  const eff = effectiveParents({ blocks } as Page)
  const kids = new Map<string | undefined, Block[]>()
  for (const b of blocks) {
    const p = eff.get(b.id)
    const list = kids.get(p) ?? []
    list.push(b)
    kids.set(p, list)
  }
  const inline = (into: Element, html: string) => {
    const body = new DOMParser().parseFromString(sanitizeInline(html), 'text/html').body
    for (const a of [...body.querySelectorAll('a')]) {
      if ((a.getAttribute('href') ?? '').startsWith('#')) a.replaceWith(...a.childNodes)
      else { a.removeAttribute('target'); a.removeAttribute('rel') }
    }
    for (const n of [...body.childNodes]) into.append(out.importNode(n, true))
  }
  const asset = (src: string): string => {
    if (src.startsWith('asset:')) {
      const v = doc.assets?.[src.slice(6)]
      return typeof v === 'string' && DATA_IMAGE.test(v) ? v : ''
    }
    return DATA_IMAGE.test(src) ? src : ''
  }
  const emit = (parent: Element, list: Block[]) => {
    let listEl: Element | null = null
    let listKind = ''
    for (const b of list) {
      const kind = b.type === 'number' ? 'ol' : (b.type === 'bullet' || b.type === 'todo') ? 'ul' : ''
      if (!kind) { listEl = null; listKind = '' }
      else if (!listEl || listKind !== kind) { listEl = out.createElement(kind); listKind = kind; parent.append(listEl) }
      const children = kids.get(b.id) ?? []
      let el: Element
      switch (b.type) {
        case 'h1': case 'h2': case 'h3': case 'p': case 'quote':
          el = out.createElement(b.type === 'quote' ? 'blockquote' : b.type); inline(el, b.html ?? ''); break
        case 'bullet': case 'number': case 'todo':
          el = out.createElement('li')
          if (b.type === 'todo') {
            const box = out.createElement('input')
            box.setAttribute('type', 'checkbox')
            box.setAttribute('disabled', '')
            if (b.done) box.setAttribute('checked', '')
            el.append(box, out.createTextNode(' '))
          }
          inline(el, b.html ?? '')
          break
        case 'code': {
          el = out.createElement('pre')
          const code = out.createElement('code')
          if (langOk(String(b.lang ?? ''))) code.setAttribute('class', `language-${b.lang}`)
          code.textContent = codeText(b.html ?? '')
          el.append(code)
          break
        }
        case 'divider': el = out.createElement('hr'); break
        case 'callout': el = out.createElement('blockquote'); { const p = out.createElement('p'); inline(p, b.html ?? ''); el.append(p) } break
        case 'toggle': {
          el = out.createElement('details')
          if (b.open) el.setAttribute('open', '')
          const s = out.createElement('summary'); inline(s, b.html ?? ''); el.append(s)
          break
        }
        case 'table': {
          el = out.createElement('table')
          const t = tableOf(b)
          t.rows.forEach((r, ri) => {
            const head = t.header && ri === 0
            const tr = out.createElement('tr')
            r.forEach((c, ci) => {
              const cell = out.createElement(head ? 'th' : 'td')
              if (t.colAlign[ci]) cell.setAttribute('style', `text-align: ${t.colAlign[ci]}`)
              inline(cell, c)
              tr.append(cell)
            })
            if (head) { const th = out.createElement('thead'); th.append(tr); el.append(th) }
            else { let tb = el.querySelector('tbody'); if (!tb) { tb = out.createElement('tbody'); el.append(tb) } tb.append(tr) }
          })
          break
        }
        case 'image': {
          const src = asset(String(b.src ?? ''))
          if (src) {
            el = out.createElement('img')
            el.setAttribute('src', src)
            el.setAttribute('alt', String(b.alt ?? ''))
          } else el = out.createElement('p')
          if (!src && b.alt) el.textContent = String(b.alt)
          break
        }
        case 'link': {
          const c = linkCard(b)
          el = out.createElement('p')
          if (c.url) { const a = out.createElement('a'); a.setAttribute('href', c.url); a.textContent = c.title; el.append(a) }
          else el.textContent = c.title
          if (c.desc) el.append(out.createTextNode(` — ${c.desc}`))
          break
        }
        case 'pagelink': case 'embed':
          el = out.createElement('p')
          el.textContent = doc.pages.find((p) => p.id === b.page)?.title ?? textOf(b.html)
          break
        default:
          el = out.createElement('p'); inline(el, b.html ?? '')
      }
      ;(listEl ?? parent).append(el)
      if (children.length) emit(el.tagName === 'LI' || el.tagName === 'DETAILS' || el.tagName === 'BLOCKQUOTE' ? el : parent, children)
    }
  }
  emit(root, kids.get(undefined) ?? [])
  return root.innerHTML
}

// ---- the splice -------------------------------------------------------------------

const LIST_ITEM = new Set(['bullet', 'number', 'todo'])

/** Where the caret goes after a paste: a block, and a text offset into it. */
export interface Landing { id: string; offset: number }

const runsLen = (html: string): number => textLength(parseRuns(html))
const join = (a: string, b: string): string => canonicalMarks(a + b)

/** The block's subtree, by the one parent rule: its index and its last descendant's. */
function subtreeEnd(page: Page, id: string): number {
  const eff = effectiveParents(page)
  const at = page.blocks.findIndex((b) => b.id === id)
  const inside = new Set([id])
  let end = at
  for (let i = at + 1; i < page.blocks.length; i++) {
    const p = eff.get(page.blocks[i].id)
    if (p && inside.has(p)) { inside.add(page.blocks[i].id); end = i } else break
  }
  return end
}

/**
 * Put pasted blocks into a page at the caret, MUTATING the page — the caller
 * runs this inside ONE store commit, so the whole paste is one undo step.
 *
 * `before` and `after` are the target's html either side of the caret (a
 * selection already taken out). The rules, which are the ones a person
 * expects from every editor that has them:
 *
 *   · one block of prose, into a line that has text: it is TEXT, inserted at
 *     the caret, and the line keeps its type;
 *   · anything into an EMPTY line: the line becomes the first pasted block (a
 *     pasted heading makes a heading of it), the rest follow;
 *   · at the START of a line with text: the blocks go in above it;
 *   · in the middle or at the end: the line is split at the caret — a leading
 *     plain paragraph joins the first half, the second half joins the last
 *     pasted block when that is the same kind of line, or stays a line of its
 *     own kind.
 *
 * Pasted top-level blocks take the target's own parent, so a paste inside a
 * list item's children stays there — and into a callout, like ⏎, goes IN.
 */
export function spliceInto(page: Page, target: Block, before: string, after: string, pasted: Block[]): Landing {
  const into = SPEC.get(target.type)?.container === 'always'
  const textual = isProse(target)
  const ids = new Set(pasted.map((b) => b.id))
  const tops = pasted.filter((b) => !b.parent || !ids.has(b.parent))
  const place = (parent: string | undefined) => {
    for (const b of tops) { if (parent) b.parent = parent; else delete b.parent }
  }
  const first = pasted[0]
  const end = (b: Block): Landing => ({ id: b.id, offset: runsLen(b.html ?? '') })
  // LINES PASTED INTO A LIST ITEM BECOME ITEMS of that list, as Docs and
  // Notion make them: three lines into a bullet are three bullets, not a
  // bullet, two loose paragraphs and a bullet holding the line's second half.
  // Only when every pasted block is a top-level paragraph — a paste that
  // brings its own structure (a heading, a list, a quote) keeps it.
  const plainLines = LIST_ITEM.has(target.type) && pasted.every((b) => b.type === 'p' && !b.parent)
  const adopt = (list: Block[]) => {
    if (!plainLines) return
    for (const b of list) { b.type = target.type; if (target.type === 'todo') b.done = false }
  }

  // one line of prose into a line with text: inline, at the caret
  if (pasted.length === 1 && isProse(first) && textual && (before || after)) {
    const mid = join(before, first.html ?? '')
    target.html = join(mid, after)
    return { id: target.id, offset: runsLen(mid) }
  }

  const at = page.blocks.indexOf(target)
  // into an empty line: the line becomes the first pasted block
  if (!before && !after && !into) {
    place(target.parent)
    if (first.type === 'p' && textual) target.html = first.html ?? ''
    else {
      const keep: Partial<Block> = { id: target.id }
      if (target.parent) keep.parent = target.parent
      if (target.comments) keep.comments = target.comments
      // a canvas card keeps where it sits on the surface
      if (typeof target.x === 'number' && typeof target.y === 'number') { keep.x = target.x; keep.y = target.y }
      for (const k of Object.keys(target)) delete target[k]
      Object.assign(target, first, keep)
      if (!keep.parent) delete target.parent
    }
    for (const b of pasted) if (b.parent === first.id) b.parent = target.id
    const rest = pasted.slice(1)
    adopt(rest)
    page.blocks.splice(subtreeEnd(page, target.id) + 1, 0, ...rest)
    return end(rest[rest.length - 1] ?? target)
  }

  // at the very start of a line with text: the blocks go in above it
  if (!before) {
    place(target.parent)
    adopt(pasted)
    target.html = after
    page.blocks.splice(at, 0, ...pasted)
    return end(pasted[pasted.length - 1])
  }

  // anywhere else: split the line at the caret
  place(into ? target.id : target.parent)
  target.html = before
  let rest = pasted
  let landing: Landing = { id: target.id, offset: runsLen(before) }
  if (first.type === 'p' && textual) {
    target.html = join(before, first.html ?? '')
    landing = end(target)
    for (const b of pasted) if (b.parent === first.id) b.parent = target.id
    rest = pasted.slice(1)
  }
  adopt(rest)
  // into a callout its first lines go first; anywhere else after the line's own children
  const pos = into ? at + 1 : subtreeEnd(page, target.id) + 1
  page.blocks.splice(pos, 0, ...rest)
  const restTops = rest.filter((b) => tops.includes(b))
  const last = restTops[restTops.length - 1]
  if (rest.length) landing = end(rest[rest.length - 1])
  if (after) {
    // the line's second half joins the last pasted line when it is plain
    // text, or the same kind of line — the rule every rich editor follows
    // (Docs, Notion, ProseMirror): "one¶two" into the middle of a heading
    // leaves "two world" a paragraph, not a second heading made of a tail
    const sameKind = !!last && isProse(last) && last.type !== 'toggle' && last.type !== 'callout'
      && (last.type === target.type || target.type === 'p' || last.type === 'p')
    if (!last) {
      target.html = join(target.html ?? '', after)
    } else if (sameKind && rest[rest.length - 1] === last) {
      last.html = join(last.html ?? '', after)
    } else {
      const tail = mk(textual && !into ? target.type : 'p', { html: after })
      SPEC.get(tail.type)?.init?.(tail)
      const owner = into ? target.id : target.parent
      if (owner) tail.parent = owner
      page.blocks.splice(pos + rest.length, 0, tail)
    }
  }
  return landing
}

/** Footnotes a paste brought, merged into the space's (renaming a clash), and
 *  the pasted blocks' references rewritten to match. Inside the commit. */
export function mergeFootnotes(doc: SpacesDoc, pasted: Pasted): void {
  if (!pasted.footnotes) return
  const table = (doc.footnotes ??= {})
  const renames = mergeNotes(table, pasted.footnotes, new Set(Object.keys(table)))
  if (!renames.size) return
  for (const b of pasted.blocks) {
    if (b.html) b.html = renameRefs(b.html, renames)
    if (b.type === 'table' && Array.isArray(b.rows)) writeTable(b, { ...tableOf(b), rows: tableOf(b).rows.map((r) => r.map((c) => renameRefs(c, renames))) })
  }
}

// ---- cut -------------------------------------------------------------------------

/** What a cross-block selection covers: whole blocks, and the parts of the
 *  first and last that stay behind when it is cut. */
export interface Covered {
  /** every block the copy carries, in page order */
  ids: string[]
  /** the first block was only partly selected: the html before the selection */
  head?: { id: string; keep: string }
  /** the last block was only partly selected: the html after the selection */
  tail?: { id: string; keep: string }
}

/**
 * Take a covered range out of a page — inside ONE commit. A partly selected
 * first and last block are joined, as deleting across lines does everywhere;
 * a page is never left with no block at all. Returns where the caret goes.
 */
export function cutBlocks(page: Page, c: Covered): Landing {
  const drop = new Set(c.ids)
  if (c.head) drop.delete(c.head.id)
  let landing: Landing | null = null
  const head = c.head ? page.blocks.find((b) => b.id === c.head!.id) : undefined
  const tail = c.tail ? page.blocks.find((b) => b.id === c.tail!.id) : undefined
  if (head) {
    head.html = join(c.head!.keep, tail && c.tail!.id !== head.id ? c.tail!.keep : '')
    landing = { id: head.id, offset: runsLen(c.head!.keep) }
  } else if (tail) {
    tail.html = c.tail!.keep
    drop.delete(tail.id)
    landing = { id: tail.id, offset: 0 }
  }
  const at = page.blocks.findIndex((b) => drop.has(b.id))
  // a removed block's children that were not removed go up to its parent
  const eff = effectiveParents(page)
  for (const b of page.blocks) {
    if (drop.has(b.id)) continue
    let p = eff.get(b.id)
    while (p && drop.has(p)) p = eff.get(p)
    if (b.parent && drop.has(b.parent)) { if (p) b.parent = p; else delete b.parent }
  }
  page.blocks = page.blocks.filter((b) => !drop.has(b.id))
  if (!page.blocks.length) page.blocks.push(mk('p'))
  if (!landing) {
    const near = page.blocks[Math.max(0, Math.min(at, page.blocks.length) - 1)] ?? page.blocks[0]
    landing = { id: near.id, offset: runsLen(near.html ?? '') }
  }
  return landing
}

/** Every descendant of these blocks, by the one parent rule, in page order. */
export function withDescendants(page: Page, ids: Iterable<string>): string[] {
  const eff = effectiveParents(page)
  const keep = new Set(ids)
  for (const b of page.blocks) {
    const p = eff.get(b.id)
    if (p && keep.has(p)) keep.add(b.id)
  }
  return page.blocks.filter((b) => keep.has(b.id)).map((b) => b.id)
}

/** Deep copies of blocks for a clipboard, with partial edges cut to the
 *  selection and parents outside the copy dropped. */
export function copyOf(page: Page, c: Covered, sel: { head?: string; tail?: string }): Block[] {
  const out = JSON.parse(JSON.stringify(page.blocks.filter((b) => c.ids.includes(b.id)))) as Block[]
  const ids = new Set(out.map((b) => b.id))
  for (const b of out) {
    if (b.parent && !ids.has(b.parent)) delete b.parent
    if (c.head && b.id === c.head.id && sel.head !== undefined) b.html = sel.head
    if (c.tail && b.id === c.tail.id && sel.tail !== undefined) b.html = sel.tail
  }
  return out
}

