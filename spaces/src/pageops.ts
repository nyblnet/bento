// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Whole-page operations the page tree's context menu offers — duplicate and
// move — as pure functions over `doc.pages`, so the rules are rigged in node
// (scripts/test-spaces-ctxmenu.ts) and the menu only commits their answer.

import { trashMark } from './trash.ts'
import type { Block, Page } from './model.ts'

/** A page and everything nested under it, in `doc.pages` order, root first. */
export function subtreeIds(pages: readonly Page[], id: string): string[] {
  const kids = new Map<string, string[]>()
  for (const p of pages) if (p.parent) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p.id])
  const out: string[] = []
  const seen = new Set<string>()
  const walk = (x: string) => {
    // a cycle (two concurrent re-parents can make one — store.tree explains)
    // must not recurse forever
    if (seen.has(x)) return
    seen.add(x)
    out.push(x)
    for (const k of kids.get(x) ?? []) walk(k)
  }
  if (pages.some((p) => p.id === id)) walk(id)
  return out
}

/**
 * Where a page may be moved to, in sidebar order: every page that is not the
 * page itself, not inside it (a page cannot contain its own ancestor — the
 * rule reparentPage enforces), not archived, and not ALREADY its parent (that
 * row would be a move to where it is). The top level is offered separately by
 * the menu, and only when the page is not already there.
 */
export function moveTargets<T extends { page: Page; depth: number }>(
  tree: readonly T[], pages: readonly Page[], id: string,
): T[] {
  const inside = new Set(subtreeIds(pages, id))
  const current = pages.find((p) => p.id === id)?.parent ?? ''
  return tree.filter((r) => !inside.has(r.page.id) && !r.page.archived && r.page.id !== current)
}

export interface DuplicateOpts {
  /** a fresh page id (model.ts `uid('p')` in the app) */
  pageId: () => string
  /** a fresh block id (`uid('b')`) */
  blockId: () => string
  /** the copy's title, from the original's (localised by the caller) */
  title: (original: string) => string
}

/**
 * Copies of a page and its subpages, ready to splice into `doc.pages`.
 *
 * Every page and block id is fresh, and every `parent` inside the copy points
 * at the copy — a duplicated toggle must not adopt the original's children,
 * and a duplicated subpage must not hang under the original page.
 *
 * What does NOT travel, and why:
 *   journal   one page per date is the journal's whole rule (journal.ts); a
 *             second page claiming the same day would make "today" ambiguous
 *   aliases   an alias names ONE page; two pages answering to it makes every
 *             [[alias]] link resolve to whichever is found first
 *   comments  a thread is a conversation that happened on the original —
 *             the page's AND its blocks' (Block.comments), or one thread id
 *             would answer from two pages
 *   journalHome  one page holds the journal (journal.ts); a copy is not it
 *   created/edited  the copy is new
 *   archived  on the ROOT only: the copy of an archived page is a page someone
 *             just asked for. An archived SUBPAGE stays archived in the copy —
 *             it was out of the sidebar on purpose, and duplicating its parent
 *             must not put it back.
 * Only the root copy gets the new title; subpages keep theirs, as in Notion.
 */
export function duplicatePages(pages: readonly Page[], id: string, o: DuplicateOpts): Page[] {
  // a subpage in the Trash was deleted: copying its parent must not make a
  // second deleted page (nor, were its mark dropped, bring it back)
  const ids = subtreeIds(pages.filter((p) => p.id === id || !trashMark(p)), id)
  const byId = new Map(pages.map((p) => [p.id, p]))
  const pageMap = new Map(ids.map((x) => [x, o.pageId()]))
  return ids.map((x) => {
    const src = byId.get(x)!
    const copy = JSON.parse(JSON.stringify(src)) as Page
    copy.id = pageMap.get(x)!
    if (x === id) copy.title = o.title(src.title)
    else if (src.parent && pageMap.has(src.parent)) copy.parent = pageMap.get(src.parent)
    delete copy.journal
    delete copy.aliases
    delete copy.comments
    delete copy.journalHome
    delete copy.created
    delete copy.edited
    if (x === id) delete copy.archived
    const blockMap = new Map<string, string>()
    const blocks = Array.isArray(copy.blocks) ? copy.blocks : []
    for (const b of blocks) blockMap.set(b.id, o.blockId())
    copy.blocks = blocks.map((b: Block) => {
      const nb = { ...b, id: blockMap.get(b.id)! }
      delete nb.comments
      if (nb.parent) {
        const to = blockMap.get(nb.parent)
        // a parent outside the page is dropped, as parseDoc drops it
        if (to) nb.parent = to
        else delete nb.parent
      }
      return nb
    })
    return copy
  })
}

/** Where the copies go: straight after the original, so the copy is its next sibling. */
export function duplicateIndex(pages: readonly Page[], id: string): number {
  const i = pages.findIndex((p) => p.id === id)
  return i < 0 ? pages.length : i + 1
}
