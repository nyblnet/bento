// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE INDEX, KEPT ACROSS A KEYSTROKE when the keystroke cannot have changed it.
//
// `buildIndex` (model.ts) is a pass over every block in the space: the id maps,
// the page tree, and a link scan for the backlinks. The typing run called it on
// EVERY keystroke (store.touch), because a run mutates `doc` in place and the
// index is derived from `doc`. Measured in the built shell, typing into a
// 2,000-block page: about 116 ms a keystroke at 5,000 pages and 319 at 10,000,
// against 18 and 29 with the rebuild gone — a cost growing with pages you are
// not looking at.
//
// What a run can change is narrow by construction (store.ts): text in ONE
// block, or a title, on the page in view. Of everything the index holds, the
// only part that text can move is the LINKS — the page map, the tree and the
// block map hold object references, and a run mutates the objects they point
// at, not which objects they are. So the question per keystroke is not "rebuild
// the index?" but "is the index still right about this page?", and that is a
// pass over one page:
//
//   · the page is the same object, at the same place in `doc.pages`, under the
//     same parent;
//   · it holds the same block objects, in the same order, each still indexed
//     to this page;
//   · its links — every target, in order, with the block that holds it — are
//     the string `buildIndex` recorded for it.
//
// If all of that holds, a full rebuild would produce an index equal to the one
// we have (scripts/test-spaces-liveindex.ts checks exactly that, against a
// rebuild, over random edit sequences). If ANY of it fails — a link typed or
// deleted, a block that is not the one indexed — the answer is the full
// rebuild, as before. Nothing is patched in place: a kept index is one that
// was proven unchanged, never one that was edited to match.
//
// The other pages are not re-checked, and that is the run contract rather than
// an assumption made here: a run's checkpoint is the PAGE (store.ts entry
// scope 'page'), so a run that touched a second page would already be undone
// wrongly. Every runEdit caller writes one block, one title or one footnote.

import { buildIndex, blockLinks, type Page, type SpaceIndex, type SpacesDoc } from './model.ts'

/** What `buildIndex` saw of each page — the evidence a keystroke is checked against. */
interface Seen {
  /** doc.pages.length at build */
  pages: number
  /** page id → position in doc.pages */
  pos: Map<string, number>
  /** page id → `parent` as written (not resolved: a change either way rebuilds) */
  parent: Map<string, string | undefined>
  /** page id → the block array's length */
  count: Map<string, number>
  /** page id → its links, in index order (model.ts buildIndex `sigs`) */
  sigs: Map<string, string>
}

const seen = new WeakMap<SpaceIndex, Seen>()

/** `buildIndex`, recording what it saw so a later keystroke can be checked cheaply. */
export function buildLiveIndex(doc: SpacesDoc): SpaceIndex {
  const sigs = new Map<string, string>()
  const index = buildIndex(doc, sigs)
  const pos = new Map<string, number>()
  const parent = new Map<string, string | undefined>()
  const count = new Map<string, number>()
  doc.pages.forEach((p, i) => {
    // first occurrence only, as the index's own page map would be read back by
    // id — a duplicate id is a document parseDoc repairs, but a rebuild is the
    // safe answer to one either way (pos would then disagree)
    if (pos.has(p.id)) return
    pos.set(p.id, i)
    parent.set(p.id, p.parent)
    count.set(p.id, p.blocks.length)
  })
  seen.set(index, { pages: doc.pages.length, pos, parent, count, sigs })
  return index
}

/** One page's links in the form `buildIndex` records them. */
function sigOf(page: Page, index: SpaceIndex): string {
  let sig = ''
  // a page in the Trash links to nothing (buildIndex)
  if (index.trashed.has(page.id)) return sig
  for (const b of page.blocks) {
    for (const { to, toBlock } of blockLinks(b, index.page)) sig += `${to}\u0001${toBlock ?? ''}\u0001${b.id}\u0002`
  }
  return sig
}

/**
 * Is `index` still exactly what `buildIndex(doc)` would return, given that
 * only the pages named in `pageIds` can have changed since it was built?
 *
 * False for an index this module did not build — nothing to check against,
 * so the caller rebuilds.
 */
export function indexHolds(index: SpaceIndex, doc: SpacesDoc, pageIds: Iterable<string>): boolean {
  const s = seen.get(index)
  if (!s || doc.pages.length !== s.pages) return false
  for (const id of pageIds) {
    const page = index.page.get(id)
    const at = s.pos.get(id)
    if (!page || at === undefined || doc.pages[at] !== page) return false
    if (page.parent !== s.parent.get(id)) return false
    if (page.blocks.length !== s.count.get(id)) return false
    for (const b of page.blocks) {
      const e = index.block.get(b.id)
      if (!e || e.block !== b || e.pageId !== id) return false
    }
    if (sigOf(page, index) !== s.sigs.get(id)) return false
  }
  return true
}
