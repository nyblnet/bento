// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// GETTING AROUND A SPACE: favorites, recents and a page's outline — the pure
// half. No DOM and no storage here, so scripts/test-spaces-nav.ts asserts every
// rule in node; src/navui.ts is the browser half that draws and stores them.
//
// TWO KINDS OF STATE, and the split is the whole design:
//
// · FAVORITES AND RECENTS BELONG TO THE READER, never to the document. A space
//   is a file you mail; a star you put on a page is a fact about you, and a
//   file that carried it would hand your stars to everyone it is forwarded to
//   (and make the bytes depend on who last looked). So they live beside the
//   pane width and the theme — reader-local storage, keyed by `docId` — and
//   NOTHING in this file writes to a document. They hold page IDS only: a
//   title in plaintext storage would outlive a password set on the space.
//
// · THE OUTLINE IS DERIVED, never stored. It is the page's own h1–h3 blocks,
//   read every time something asks, so it cannot disagree with the page. The
//   `toc` block is the same derivation drawn INSIDE the page; the only thing a
//   `toc` block stores is its type and a readable fallback (see TOC_FALLBACK).

import type { Block, Page } from './model.ts'
import { effectiveParents } from './model.ts'

/** How many pages "Recent" remembers. Notion and Obsidian both show about ten. */
export const RECENT_CAP = 10
/**
 * A ceiling on stars, not a product limit anyone should meet: storage is read
 * back from a place other code (and other builds) can write, so every list is
 * bounded before it is trusted.
 */
export const FAV_CAP = 200

/** Where one space's lists are kept in reader storage (navui.ts). Also
 *  deleted the moment a password is set (doccmds.ts), with the space's
 *  versions and recovery copy. */
export const NAV_PREFIX = 'bento-sp-nav:'
export const navKey = (docId: string): string => `${NAV_PREFIX}${docId}`

/** The reader-local navigation state for one space. Page ids only. */
export interface NavState {
  fav: string[]
  recent: string[]
}

export const emptyNav = (): NavState => ({ fav: [], recent: [] })

/** A page id as storage may hold it: a non-empty string of sane length. */
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200

/** Unique ids, first occurrence wins, capped. */
function cleanList(v: unknown, cap: number): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of v) {
    if (!isId(x) || seen.has(x)) continue
    seen.add(x)
    out.push(x)
    if (out.length >= cap) break
  }
  return out
}

/**
 * Whatever storage handed back, as a NavState.
 *
 * Reader storage is shared by every file opened from the same origin — on
 * `file://` that is every file on the disk — and by every build that ever ran
 * there. So the value is UNTRUSTED: wrong shapes, duplicates, non-strings and
 * oversized lists all come out as a clean, bounded state, never a throw.
 */
export function parseNav(raw: unknown): NavState {
  if (!raw || typeof raw !== 'object') return emptyNav()
  const r = raw as { fav?: unknown; recent?: unknown }
  return { fav: cleanList(r.fav, FAV_CAP), recent: cleanList(r.recent, RECENT_CAP) }
}

/** The page just opened goes to the front; a repeat moves, never duplicates. */
export function pushRecent(list: readonly string[], id: string, cap = RECENT_CAP): string[] {
  if (!isId(id)) return [...list]
  return [id, ...list.filter((x) => x !== id)].slice(0, cap)
}

/** Is this page starred? */
export const isFav = (list: readonly string[], id: string): boolean => list.includes(id)

/**
 * Star or unstar. A new star goes LAST — the order is the reader's, and the
 * newest arrival at the bottom is what every sidebar does (Notion, Obsidian's
 * bookmarks), so nothing they arranged moves.
 */
export function toggleFav(list: readonly string[], id: string): string[] {
  if (!isId(id)) return [...list]
  if (list.includes(id)) return list.filter((x) => x !== id)
  return [...list, id].slice(-FAV_CAP)
}

/**
 * Move a star to sit before `before` (or last, for null) — drag to reorder.
 * An id that is not starred is added there, which is what dropping a page from
 * the tree onto the Favorites list means.
 */
export function moveFav(list: readonly string[], id: string, before: string | null): string[] {
  if (!isId(id)) return [...list]
  const rest = list.filter((x) => x !== id)
  const at = before === null ? -1 : rest.indexOf(before)
  if (at < 0) rest.push(id)
  else rest.splice(at, 0, id)
  return rest.slice(-FAV_CAP)
}

/**
 * The ids that still name a page, in order.
 *
 * A deleted page is SKIPPED, not forgotten, at display: undo, a version
 * restore or a collaborator's undo can bring it back, and the star should come
 * back with it. The stored list is pruned only when the reader next changes it
 * (navui.ts), so stale ids cannot pile up either.
 */
export function livePages(list: readonly string[], exists: (id: string) => boolean): string[] {
  return list.filter((id) => exists(id))
}

// ---- the outline ------------------------------------------------------------

export type HeadingLevel = 1 | 2 | 3

export interface Heading {
  /** the heading BLOCK's id — what a link, a click and the scroll-spy key on */
  id: string
  level: HeadingLevel
  /** plain text, entities decoded, whitespace collapsed */
  text: string
}

const LEVEL: Record<string, HeadingLevel> = { h1: 1, h2: 2, h3: 3 }

/**
 * Inline html → the words a reader sees, with no DOM.
 *
 * A TAG CONTRIBUTES NOTHING (`Roll<b>out</b>` is "Rollout", as textContent
 * says), the handful of entities sanitize.ts and esc() write are decoded, and
 * numeric references are decoded with a range check — a file can say `&#0;`.
 */
export function plainOf(html: unknown): string {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp|#39);/gi, (m, e: string) => {
      const k = e.toLowerCase()
      if (k === 'amp') return '&'
      if (k === 'lt') return '<'
      if (k === 'gt') return '>'
      if (k === 'quot') return '"'
      if (k === 'apos' || k === '#39') return "'"
      if (k === 'nbsp') return ' '
      const n = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m
    })
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A page's headings, in reading order — the outline, the floating table of
 * contents and every `toc` block are this one list.
 *
 * Three exclusions, each a heading a reader cannot be taken to:
 *   · an EMPTY heading (nothing to click on, nothing to read);
 *   · one inside a fold that is shut (`toggle` without `open`) — it is not on
 *     the screen, and opening the reader's fold is not the outline's call;
 *   · one inside a `canvas`, whose cards are placed by hand: a card's heading
 *     is a label on a picture, not a section of the page.
 * Nesting is read by `effectiveParents`, the one positional rule, so a merged
 * cycle in `parent` can neither loop this nor hide a heading.
 */
export function outlineOf(page: Page | undefined, isFold: (type: string) => boolean = (t) => t === 'toggle'): Heading[] {
  if (!page || !Array.isArray(page.blocks)) return []
  const eff = effectiveParents(page)
  const byId = new Map<string, Block>(page.blocks.map((b) => [b.id, b]))
  const out: Heading[] = []
  for (const b of page.blocks) {
    const level = LEVEL[b.type]
    if (!level) continue
    let hidden = false
    for (let p = eff.get(b.id); p; p = eff.get(p)) {
      const owner = byId.get(p)
      if (!owner) break
      if (owner.type === 'canvas' || (isFold(owner.type) && !owner.open)) { hidden = true; break }
    }
    if (hidden) continue
    const text = plainOf(b.html)
    if (!text) continue
    out.push({ id: b.id, level, text })
  }
  return out
}

/** The heading the scroll position is in: the last one whose top has passed
 *  `line` (px from the top of the scroller), else the first. `tops` are in the
 *  outline's order. -1 for an empty outline. */
export function activeHeading(tops: readonly number[], line: number): number {
  if (!tops.length) return -1
  let at = 0
  for (let i = 0; i < tops.length; i++) if (tops[i] <= line) at = i
  return at
}

// ---- headings out as markdown ------------------------------------------------

/**
 * GitHub's heading anchors (github-slugger): lowercase, everything that is not
 * a letter, mark, number, connector, space or hyphen dropped, spaces to
 * hyphens — and a REPEAT of the same slug in one file gets `-1`, `-2`. One
 * slugger per exported FILE, fed every heading in file order, or the counters
 * disagree with the renderer's and the second "Notes" links to the first.
 */
export function slugger(): (text: string) => string {
  const seen = new Map<string, number>()
  return (text: string) => {
    const base = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-')
    let slug = base
    while (seen.has(slug)) {
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      slug = `${base}-${n}`
    }
    seen.set(slug, 0)
    return slug
  }
}

/** A heading as the exporter knows it: its words and the anchor it got. */
export interface TocEntry { level: HeadingLevel; text: string; slug: string }

/**
 * The marker a `toc` block leaves in Markdown. An html comment, which GitHub,
 * Obsidian and every html renderer hide — the reader sees the list of links
 * under it, and this importer (markdown.ts) reads the marker and the list back
 * as ONE live `toc` block instead of a stale bullet list.
 */
export const TOC_MARK = '<!-- bento:toc -->'

/** The marker as the importer reads it: bare, or carrying the block's own
 *  fallback line when it is not the default (a toc made in another language). */
export const TOC_MARK_RE = /^<!-- bento:toc(?: text="([^"<>]*)")? -->$/

/** One list line the exporter writes under the marker — what the importer skips. */
export const TOC_LINE = /^\s*[-*+] \[(?:\\.|[^\]\\])*\]\(#[^)\s]*\)\s*$/

/**
 * A `toc` block as Markdown: the marker, then a nested list of links to the
 * heading anchors. Nesting is RELATIVE to the shallowest heading present, so a
 * page that starts at h2 does not open with an indented list (which Markdown
 * reads as code at four columns).
 */
export function tocToMd(entries: readonly TocEntry[], indent = '', label = ''): string[] {
  // The fallback line rides in the marker only when it is not the default, so
  // the common case is the bare marker. `"`, `<` and `>` cannot appear in it:
  // any of them could end the attribute or the comment early.
  const text = label.replace(/["<>]/g, '').replace(/\s+/g, ' ').trim()
  const out = [indent + (text && text !== TOC_FALLBACK ? `<!-- bento:toc text="${text}" -->` : TOC_MARK)]
  if (!entries.length) return out
  const top = Math.min(...entries.map((e) => e.level))
  for (const e of entries) {
    // `[`, `]` and `\` end or escape the link text early
    const label = e.text.replace(/([\\[\]])/g, '\\$1')
    out.push(`${indent}${'  '.repeat(e.level - top)}- [${label}](#${e.slug})`)
  }
  return out
}

/**
 * What a build that has never heard of `toc` shows: the block's `html`
 * (render.ts's default case). The DERIVED list is deliberately not copied
 * into it — headings change after the block is inserted, and a stale list of
 * links that an old build presents as the contents is a quiet lie. A line that
 * says what stood here is the honest fallback, and nothing is lost by it: the
 * contents are the headings, which are still on the page. The editor writes it
 * in the author's language when the block is made; this English form is for
 * paths with no locale (the Markdown importer, the agent API).
 */
export const TOC_FALLBACK = 'Table of contents'
