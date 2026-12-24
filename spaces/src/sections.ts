// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A heading's SECTION, and folding it — pure and DOM-free, so the rules are
// asserted in node (scripts/test-spaces-toggle-headings.ts).
//
// TWO KINDS OF FOLD live in a page, and they are different facts:
//
//  · A TOGGLE HEADING (model.ts `Block.toggle`) owns its children by `parent`
//    and folds them with `open`, exactly like a toggle. That is DOCUMENT data:
//    the author decided the section starts shut, it travels with the file, it
//    is one commit, one undo step, and every collaborator sees it.
//
//  · A SECTION FOLD on an ordinary heading is Obsidian's: the heading hides
//    everything after it up to the next heading of the same or a higher level.
//    That is VIEW state, the reader's and nobody else's — it is kept per
//    docId and page in this reader's localStorage (foldui.ts), next to the
//    other viewer preferences, never in the document. Folding a section to get
//    it out of your way must not fold it for the person editing beside you,
//    dirty the file, or land on the undo stack.
//
// The section is POSITIONAL (the next heading ends it), not by `parent`, because
// that is what a heading means on the page: nothing in the format says "these
// blocks belong to that heading", and the section a reader sees is the one a
// printout, a table of contents and an embed of `Page#Section` (embed.ts) see.

import type { Block, Page } from './model'
import { effectiveParents } from './model.ts'
import { headingLevel, isToggleHeading, containerOf, HEADING_TYPES } from './blocks.ts'

/**
 * The blocks a heading's section covers: indices `[from, to)` in the page's
 * array, `from` being the block after the heading. Empty (`from === to`) for a
 * heading with nothing under it, for a heading that is a card on a canvas,
 * and for anything that is not a heading.
 *
 * The rule, in the order it is asked of each following block:
 *  · a block outside the heading's own container ends it — a heading inside a
 *    callout or a toggle sections only what is in there with it;
 *  · a heading of the same or a higher level AT THE SAME DEPTH ends it. One
 *    deeper (inside a toggle within the section) is content of the section,
 *    not a sibling of its heading;
 *  · everything else — deeper headings, nested blocks, a toggle heading's
 *    whole body — is in it.
 *
 * Nesting is the EFFECTIVE parent (model.ts), the one rule every reader of
 * the tree uses, so a merged document whose `parent` points somewhere odd is
 * sectioned exactly as it is drawn.
 */
export function sectionRange(
  blocks: readonly Block[], at: number, eff: ReadonlyMap<string, string | undefined> = effOf(blocks),
): { from: number; to: number } {
  const h = blocks[at]
  const level = headingLevel(h)
  if (!level) return { from: at + 1, to: at + 1 }
  const scope = eff.get(h.id)
  // A heading ON A CANVAS is a card placed by hand: the blocks after it in the
  // array are other cards, wherever they were dropped, not its section — and
  // folding one would make cards across the board vanish.
  if (scope !== undefined && blocks.find((x) => x.id === scope)?.type === 'canvas') return { from: at + 1, to: at + 1 }
  const inside = (id: string): boolean => {
    if (scope === undefined) return true
    for (let up = eff.get(id); up !== undefined; up = eff.get(up)) if (up === scope) return true
    return false
  }
  let to = at + 1
  for (; to < blocks.length; to++) {
    const b = blocks[to]
    if (!inside(b.id)) break
    const l = headingLevel(b)
    if (l && l <= level && eff.get(b.id) === scope) break
  }
  return { from: at + 1, to }
}

const effOf = (blocks: readonly Block[]) => effectiveParents({ blocks } as unknown as Page)

/**
 * The ordinary headings that HAVE a section to fold, in page order. A toggle
 * heading is not one of them: its fold is its own twist and its own field.
 */
export function foldableHeadings(page: Page): string[] {
  const eff = effectiveParents(page)
  const out: string[] = []
  page.blocks.forEach((b, i) => {
    if (!headingLevel(b) || isToggleHeading(b)) return
    const r = sectionRange(page.blocks, i, eff)
    if (r.to > r.from) out.push(b.id)
  })
  return out
}

/**
 * Every block a set of section folds hides, with how many each folded heading
 * hides itself (for its "{n} more" line). A fold naming a block that is no
 * longer an ordinary heading on this page — deleted, turned into a paragraph
 * or a toggle heading by a collaborator — hides nothing: stale view state may
 * never make content disappear.
 */
export function foldedAway(page: Page, folded: ReadonlySet<string>): { hidden: Set<string>; counts: Map<string, number> } {
  const hidden = new Set<string>()
  const counts = new Map<string, number>()
  if (!folded.size) return { hidden, counts }
  const eff = effectiveParents(page)
  page.blocks.forEach((b, i) => {
    if (!folded.has(b.id) || !headingLevel(b) || isToggleHeading(b)) return
    const r = sectionRange(page.blocks, i, eff)
    if (r.to <= r.from) return
    counts.set(b.id, r.to - r.from)
    for (let j = r.from; j < r.to; j++) hidden.add(page.blocks[j].id)
  })
  return { hidden, counts }
}

/**
 * The folded headings whose section holds `blockId` — what has to open for a
 * find hit or a followed link to be SEEN. The heading itself is not hidden by
 * its own fold, so landing on it opens nothing.
 */
export function foldsHiding(page: Page, folded: ReadonlySet<string>, blockId: string): string[] {
  if (!folded.size) return []
  const eff = effectiveParents(page)
  const out: string[] = []
  page.blocks.forEach((b, i) => {
    if (!folded.has(b.id) || !headingLevel(b) || isToggleHeading(b)) return
    const r = sectionRange(page.blocks, i, eff)
    for (let j = r.from; j < r.to; j++) if (page.blocks[j].id === blockId) { out.push(b.id); return }
  })
  return out
}

/** Index just past a block's whole subtree (its effective descendants). */
export function subtreeEnd(blocks: readonly Block[], at: number, eff: ReadonlyMap<string, string | undefined> = effOf(blocks)): number {
  const under = new Set([blocks[at]?.id])
  let j = at + 1
  for (; j < blocks.length; j++) {
    const p = eff.get(blocks[j].id)
    if (p === undefined || !under.has(p)) break
    under.add(blocks[j].id)
  }
  return j
}

/**
 * WHERE ⏎ PUTS THE NEW LINE, for the cases a fold changes.
 *
 *  · ⏎ at the very START of a heading or a fold title that has words: an
 *    empty line ABOVE it, and the words stay where they are (`above: true`).
 *    Splitting there would move the whole title out — into an open fold's
 *    body, or past a shut one's — and leave an empty heading behind.
 *  · An OPEN fold (a toggle or a toggle heading that is open): INSIDE, as its
 *    first child — the line appears directly under the title you were typing,
 *    where you are looking, which is Notion's rule. `into: true`.
 *  · A SHUT fold: after its WHOLE subtree, as its sibling. Landing directly
 *    after the title put the new block between a container and its children:
 *    the array stayed pre-order but the renderer's forward pass then popped
 *    the open container and drew every child at the top level (measured on a
 *    toggle with a body: ⏎ on its title spilled the body out of it). And
 *    inside a shut fold the line would be invisible.
 *
 * Everything else is `at + 1`, unchanged — a heading whose section THIS
 * READER folded included. A section is positional (sectionRange): any line
 * placed before the next heading is IN it, "after the section" does not
 * exist, and a line put there is born folded away with the caret in it. The
 * editor opens whatever section fold would hide the new line instead
 * (foldui.ts reveal), so ⏎ at the end of a folded heading unfolds it and
 * starts the line directly under it, as in a text editor.
 */
export function splitPlacement(
  blocks: readonly Block[], at: number, atStart = false,
): { at: number; into: boolean; above: boolean } {
  const b = blocks[at]
  if (!b) return { at: at + 1, into: false, above: false }
  const fold = containerOf(b) === 'fold'
  if (atStart && (fold || headingLevel(b))) return { at, into: false, above: true }
  if (fold) {
    if (b.open === true) return { at: at + 1, into: true, above: false }
    return { at: subtreeEnd(blocks, at), into: false, above: false }
  }
  return { at: at + 1, into: false, above: false }
}

/**
 * Where "Add below" (the gutter's ＋, the block menu) puts a new SIBLING: past
 * whatever a fold holds. Directly below a fold's title is between the fold and
 * its body — the body then draws outside it. A heading whose section this
 * reader folded is `at + 1`, for splitPlacement's reason: the editor opens the
 * section rather than hide the new line in it.
 */
export function belowPlacement(blocks: readonly Block[], at: number): number {
  const b = blocks[at]
  if (!b) return at + 1
  if (containerOf(b) === 'fold') return subtreeEnd(blocks, at)
  return at + 1
}

/**
 * THE MARKDOWN SHORTCUT for a toggle heading: `> ` then `# `, Notion's
 * spelling. `> ` alone converts a line to a quote the moment the space lands
 * (blocks.ts), so the two-keystroke form can only be caught as a `# `-run typed
 * into an EMPTY quote — the quote IS the `>`. The other order, `# ` then `> `
 * into an empty heading, reads the same and is caught too.
 *
 * Returns the heading type to become, or null. `text` is the block's whole
 * text with non-breaking spaces already normalised (editor.autoformat).
 */
export function toggleHeadingTrigger(type: string, text: string): string | null {
  if (type === 'quote') {
    const m = /^(#{1,3}) $/.exec(text)
    return m ? `h${m[1].length}` : null
  }
  if (HEADING_TYPES.has(type) && text === '> ') return type
  return null
}

/**
 * Turn a block into a toggle heading, or a toggle heading into anything else
 * — the part of a type change that is about the FOLD, so editor.setType stays
 * the registry's (blocks.ts `init`).
 *
 * `toggle` is cleared on every type change and set again only by a toggle
 * heading's own variant, so "Heading 2" in Turn into means a plain heading 2
 * and a bullet never carries a stale flag that would resurrect the fold if it
 * became a heading again.
 *
 * A HEADING TURNED INTO A TOGGLE HEADING TAKES ITS SECTION WITH IT: the blocks
 * at its own level up to the next heading of the same or higher level become
 * its children (deeper blocks keep their own parents, so the array stays
 * pre-order). "Make this section collapsible" is the reason anyone converts an
 * existing heading, and an empty toggle above the content it was meant to fold
 * would be a fold with nothing in it. Turned back, the children stay children
 * of a heading that owns nothing — drawn, as in every older build, straight
 * after it — so the two conversions undo each other.
 *
 * Mutates `b` and its page's blocks; call it inside a store commit.
 */
export function applyToggleHeading(blocks: Block[], b: Block, wasHeading: boolean): void {
  if (!isToggleHeading(b)) return
  if (b.open === undefined) b.open = true
  if (!wasHeading) return
  const at = blocks.indexOf(b)
  if (at < 0) return
  const eff = effOf(blocks)
  const scope = eff.get(b.id)
  const r = sectionRange(blocks, at, eff)
  for (let j = r.from; j < r.to; j++) {
    const x = blocks[j]
    if (eff.get(x.id) === scope) x.parent = b.id
  }
}
