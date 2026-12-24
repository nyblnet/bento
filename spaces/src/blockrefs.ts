// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// BLOCK REFERENCES — a link, an embed and a backlink that name ONE BLOCK.
//
// Obsidian's `[[Page#^id]]` and `![[Page#^id]]`, and Notion's "copy link to
// block", in this format's terms. Nothing new is stored for a link: the href is
// `#p/<page>/<block>`, which sanitize.ts has admitted, model.ts has indexed and
// the editor has navigated (to the page) since before this module existed — so
// a link written here is a working link in every build already shipped, which
// is the whole reason the fragment form was chosen over a new attribute. The
// one stored addition is an embed's `block` (embed.ts `blockOf`).
//
// TARGETS ARE IDS, NEVER POSITIONS OR TEXT. Two people editing at once can
// reorder, retype or re-indent the target and every link still lands; the only
// way to break one is to delete the block, and that degrades to the page with a
// quiet note (blockrefsui.ts), never a throw.
//
// This file is PURE — no DOM — so scripts/test-spaces-blockrefs.ts imports it
// directly: the href split, the picker's candidates, the backlink grouping, and
// the Markdown spelling of a block link in both directions.

import { refTarget, tableOf, type Block, type Page, type SpacesDoc, type SpaceIndex, type Backlink } from './model.ts'
import { headingsOf, plain } from './embed.ts'
import { livePages } from './trash.ts'

/** The href of a link to one block. Ids come out of a file, so a caller that
 *  writes this into an html STRING escapes it (`esc`); the DOM path sets it. */
export const blockHref = (pageId: string, blockId: string): string => `#p/${pageId}/${blockId}`

/**
 * An href, read as a reference: the page, the block when it names one, and
 * whether that block is still there. `null` for anything that is not `#p/`.
 *
 * `missing` is the deleted-target case, and it is the reason this returns an
 * answer rather than a lookup that can fail: the caller still has a PAGE to go
 * to, and says quietly that the block is gone.
 */
export function readRef(href: string, index: Pick<SpaceIndex, 'page' | 'block'>):
  { page: string; block?: string; missing?: true } | null {
  const m = /^#p\/(.+)$/.exec(href)
  if (!m) return null
  const at = refTarget(m[1], (id) => index.page.has(id))
  if (!index.page.has(at.page)) return null
  if (!at.block) return { page: at.page }
  const found = index.block.get(at.block)
  return found && found.pageId === at.page ? { page: at.page, block: at.block } : { page: at.page, block: at.block, missing: true }
}

// ---- text ------------------------------------------------------------------

const HEADING = new Set(['h1', 'h2', 'h3'])
export const isHeading = (b: Block): boolean => HEADING.has(b.type)

/**
 * A block as one line of plain text, for a picker row, a badge's list, a link's
 * words and an embed's header. Never html: it is shown with textContent.
 *
 * A block whose content is not its `html` still says something — a table its
 * first cells, an image its caption or alt — because a row that reads "" is a
 * row nobody can choose.
 */
export function blockPreview(b: Block | undefined, max = 80): string {
  if (!b) return ''
  let text = plain(b.html)
  if (!text && b.type === 'table') {
    try { text = tableOf(b).rows.flat().map((c) => plain(c)).filter(Boolean).join(' · ') } catch { text = '' }
  }
  if (!text) text = plain(b.caption ?? b.alt ?? b.title ?? '')
  text = text.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  // at a WORD boundary when there is one in the last stretch: these words
  // become a link's text, and "the band beh…" reads as a typo for good
  let cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  if (space >= max * 0.6) cut = cut.slice(0, space)
  return `${cut.trimEnd()}…`
}

/**
 * The words a NEW link to a block is written with.
 *
 * A heading reads as where it is — `Page › Heading`, or just the heading when
 * the link sits on the same page. Any other block reads as its own first words,
 * which is what Notion's block mention shows and what makes a sentence like
 * "as decided in <link>" read as prose; a block with no words falls back to
 * its page's title.
 */
export function linkWords(doc: SpacesDoc, pageId: string, blockId: string, here?: string): string {
  const page = doc.pages.find((p) => p.id === pageId)
  const b = page?.blocks.find((x) => x.id === blockId)
  const title = page?.title || 'Untitled'
  if (!b) return title
  const text = blockPreview(b, 60)
  if (isHeading(b) && text) return pageId === here ? text : `${title} › ${text}`
  return text || title
}

// ---- the [[ picker --------------------------------------------------------

export interface RefCandidate {
  kind: 'heading' | 'block'
  pageId: string
  blockId: string
  /** the row's words — the heading, or the block's preview */
  label: string
  /** the page it is on, and for a heading its level */
  pageTitle: string
  level?: number
  type: string
}

/**
 * What `[[Page#…` offers. `null` when the query has no `#`, which is the
 * picker's ordinary page search and none of this module's business.
 *
 *  · `Page#`      → that page's headings, filtered by what follows the `#`
 *  · `Page#^`     → that page's blocks, filtered by their words (or id)
 *  · `#…` / `#^…` → the same, on the page being edited (Obsidian's `[[#^`)
 *
 * The page part matches a title or alias exactly first — case-insensitively —
 * and only then as a substring, so `[[Plan#` on a space holding "Plan" and
 * "Planning" lists the one that was typed, not both.
 */
export function refCandidates(
  doc: SpacesDoc,
  query: string,
  here: string | undefined,
  names: (p: Page) => string[] = (p) => [p.title],
  limit = 40,
): RefCandidate[] | null {
  const hash = query.indexOf('#')
  if (hash < 0) return null
  const pagePart = query.slice(0, hash).trim().toLowerCase()
  let frag = query.slice(hash + 1)
  const blocks = frag.startsWith('^')
  if (blocks) frag = frag.slice(1)
  const want = frag.replace(/\s+/g, ' ').trim().toLowerCase()

  let pages: Page[]
  if (!pagePart) pages = doc.pages.filter((p) => p.id === here)
  else {
    // a page in the Trash answers to no name, as `[[Name]]` itself rules (mentions.ts)
    const live = livePages(doc)
    const exact = live.filter((p) => names(p).some((n) => String(n).trim().toLowerCase() === pagePart))
    pages = exact.length ? exact : live.filter((p) => names(p).some((n) => String(n).toLowerCase().includes(pagePart))).slice(0, 5)
  }

  const out: RefCandidate[] = []
  for (const page of pages) {
    const title = page.title || 'Untitled'
    if (!blocks) {
      for (const h of headingsOf(page)) {
        if (want && !h.text.toLowerCase().includes(want)) continue
        out.push({ kind: 'heading', pageId: page.id, blockId: h.id, label: h.text, pageTitle: title, level: h.level, type: `h${h.level}` })
        if (out.length >= limit) return out
      }
      continue
    }
    for (const b of page.blocks) {
      // A field value is the page's header strip, not prose anybody quotes.
      if (b.type === 'prop') continue
      const label = blockPreview(b, 90)
      if (!label) continue
      if (want && !label.toLowerCase().includes(want) && !b.id.toLowerCase().startsWith(want)) continue
      out.push({ kind: 'block', pageId: page.id, blockId: b.id, label, pageTitle: title, type: b.type })
      if (out.length >= limit) return out
    }
  }
  return out
}

// ---- backlinks, by the block they name ------------------------------------

export interface BlockGroup {
  /** the block on this page the references name */
  blockId: string
  /** undefined when the block is gone — the references still exist */
  block?: Block
  refs: Backlink[]
}

/**
 * A page's backlinks, split into the ones that name the PAGE and one group per
 * BLOCK they name, the groups in page order and a deleted target's group last.
 *
 * A source block that links to the same target twice counts ONCE — the panel
 * and the badge both answer "how many places depend on this", and one sentence
 * with two links to it is one place.
 */
export function groupBacklinks(index: Pick<SpaceIndex, 'backlinks' | 'page'>, pageId: string): { page: Backlink[]; blocks: BlockGroup[] } {
  const all = index.backlinks.get(pageId) ?? []
  const page: Backlink[] = []
  const byBlock = new Map<string, Backlink[]>()
  const seen = new Set<string>()
  for (const r of all) {
    const key = `${r.toBlock ?? ''}\u0000${r.blockId}`
    if (seen.has(key)) continue
    seen.add(key)
    if (!r.toBlock) { page.push(r); continue }
    const list = byBlock.get(r.toBlock)
    if (list) list.push(r)
    else byBlock.set(r.toBlock, [r])
  }
  const host = index.page.get(pageId)
  const order = new Map((host?.blocks ?? []).map((b, i) => [b.id, i]))
  const blocks: BlockGroup[] = [...byBlock].map(([blockId, refs]) => {
    const block = host?.blocks.find((b) => b.id === blockId)
    return { blockId, ...(block ? { block } : {}), refs }
  })
  blocks.sort((a, b) => (order.get(a.blockId) ?? Infinity) - (order.get(b.blockId) ?? Infinity))
  return { page, blocks }
}

/** How many distinct places name each block of a page — the badge's number. */
export function blockRefCounts(index: Pick<SpaceIndex, 'backlinks' | 'page'>, pageId: string): Map<string, Backlink[]> {
  const out = new Map<string, Backlink[]>()
  for (const g of groupBacklinks(index, pageId).blocks) if (g.block) out.set(g.blockId, g.refs)
  return out
}

// ---- Markdown --------------------------------------------------------------

/**
 * An id Obsidian can carry after a `^`: letters, digits and dashes — and not
 * a short one with no letter in it, which is how `E = mc ^2` and `x ^-1` read.
 * ONE rule for both directions: the importer (markdown.ts) takes only these
 * as anchors, so the exporter writes ` ^id` only for these, and any other id
 * keeps `{#id}`, which comes back the same.
 */
export const CARET_OK = /^(?=[^A-Za-z]*[A-Za-z]|.{4})[A-Za-z0-9-]{1,64}$/
/** A page title a `[[wikilink]]` can spell — the pagelink exporter's rule. */
const wikiSafe = (s: string): boolean => !!s && s.trim() === s && /^[^[\]|#^\n]+$/.test(s)

/** Blocks whose LAST LINE a ` ^id` may end — Obsidian reads it there. */
const SUFFIX_TYPES = new Set(['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'quote', 'callout'])

/**
 * Every block id something in the space names: an inline `#p/<page>/<block>`
 * link anywhere (cells included), and an embed's `block`. These are the blocks
 * an export must mark, or the references to them arrive nowhere.
 */
export function referencedBlocks(doc: SpacesDoc): Set<string> {
  const out = new Set<string>()
  const pages = new Set(doc.pages.map((p) => p.id))
  // a page in the Trash is not exported, so what it points at needs no mark
  for (const p of livePages(doc)) {
    for (const b of p.blocks) {
      if (b.type === 'embed' && typeof b.block === 'string' && b.block) out.add(b.block)
      const src = `${b.html ?? ''}\n${Array.isArray(b.rows) ? JSON.stringify(b.rows) : ''}`
      for (const m of src.matchAll(/href=\\?"#p\/([^"\\]+)\\?"/g)) {
        const at = refTarget(m[1], (id) => pages.has(id))
        if (at.block) out.add(at.block)
      }
    }
  }
  return out
}

/**
 * How a link to this block is spelled in Markdown, or null when it cannot be.
 *
 *  · a HEADING whose text is wikilink-safe and unique on its page → `Page#Heading`,
 *    Obsidian's heading link, which needs no marker on the target;
 *  · anything else with an Obsidian-shaped id → `Page#^id`;
 *  · otherwise null: the link stays `[words](#p/…)` and the target its `{#id}`.
 */
export function wikiRef(page: Page | undefined, blockId: string): string | null {
  if (!page || !wikiSafe(page.title ?? '')) return null
  const b = page.blocks.find((x) => x.id === blockId)
  // a block that is not there has no ^ to point at: the link keeps its href
  if (!b) return null
  if (isHeading(b)) {
    const text = plain(b.html)
    const same = headingsOf(page).filter((h) => h.text.toLowerCase() === text.toLowerCase())
    if (wikiSafe(text) && same.length === 1) return `${page.title}#${text}`
  }
  return CARET_OK.test(blockId) ? `${page.title}#^${blockId}` : null
}

/** Is this block's link written with a ` ^id` (so the target must carry one)? */
export function needsCaret(page: Page, blockId: string): boolean {
  const ref = wikiRef(page, blockId)
  return !!ref && ref.endsWith(`#^${blockId}`)
}

/**
 * Inline html with every block link rewritten as the wikilink an Obsidian
 * vault would hold — `[[Page#^id|words]]` — ahead of htmlToMd, which writes
 * everything else. The words are the link's TEXT (its marks dropped: a wikilink
 * alias is plain), kept html-escaped, because the result is still html until
 * htmlToMd decodes it. A link that cannot be spelled stays as it was.
 */
export function wikiBlockLinks(html: string, doc: SpacesDoc): string {
  if (!html.includes('#p/')) return html
  const pages = new Map(doc.pages.map((p) => [p.id, p]))
  return html.replace(/<a\s[^>]*?href="#p\/([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (whole, raw: string, inner: string) => {
    const at = refTarget(raw, (id) => pages.has(id))
    if (!at.block) return whole
    const ref = wikiRef(pages.get(at.page), at.block)
    const words = inner.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    if (!ref || /[[\]|]/.test(words)) return whole
    return words ? `[[${ref}|${words}]]` : `[[${ref}]]`
  })
}

/**
 * A marked block's Markdown lines, with its ` ^id`.
 *
 * On the LAST line of a text block, which is where Obsidian reads it; for any
 * other block at the top level, alone on a line after it with a blank line
 * before, which is Obsidian's spelling for a table, a fence or an image. Null
 * when neither fits (a nested non-text block) — the caller writes `{#id}`
 * instead, which this app reads back the same way.
 */
export function withCaret(b: Block, lines: string[], top: boolean): string[] | null {
  if (!CARET_OK.test(b.id)) return null
  if (SUFFIX_TYPES.has(b.type)) {
    for (let j = lines.length - 1; j >= 0; j--) {
      if (!lines[j].replace(/^[>\s]*/, '')) continue
      const out = [...lines]
      out[j] = `${out[j]} ^${b.id}`
      return out
    }
    return null
  }
  return top ? [...lines, '', `^${b.id}`] : null
}

