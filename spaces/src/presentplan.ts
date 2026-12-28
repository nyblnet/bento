// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Present a page: WHICH blocks go on WHICH slide. Pure and DOM-free, so the
// split is asserted in node (scripts/test-spaces-present.ts). The overlay that
// draws it is present.ts; the token a presenter carries in presence, for
// follow-me, is presentmark.ts.
//
// THE SPLIT IS THE DECK EXPORT'S. `deckTopBlocks` and `deckBreak` (todeck.ts)
// are the sectioning rule — h1 and h2 start a slide, a divider starts one with
// no title, nothing inside a container or a list breaks — and this file calls
// them rather than restating them. A page presented here and the same page
// exported with "Export page as slides…" begin their slides at the same blocks.
//
// WHAT DIFFERS, deliberately, because one is a picture of the page and the
// other is a new document:
//   · Every block of a section travels with it, including nested children —
//     the slide draws the REAL blocks through the app's renderer, so a toggle
//     is a toggle and a board is a board, not a table standing in for one.
//   · The heading that opens a section is ON its slide (it is its title); a
//     divider is not drawn — it is only the break.
//   · A heading with nothing under it is still a slide: in a talk that is a
//     section header. The deck export, which packs text boxes, has nothing to
//     put on one and skips it.
//   · A slide of nothing — two dividers in a row, a trailing empty line, a
//     heading nobody typed into — is dropped, because a blank slide in the
//     middle of a talk reads as a fault. (An empty heading still breaks, as a
//     divider does; the export titles that slide 'Untitled', present does not.)
//
// THE FORMAT IS UNTOUCHED. Presenting writes nothing to the document: no field,
// no block type, no setting. An older build opening a file that was presented
// sees the same bytes it would have seen otherwise.

import type { Page, Block } from './model.ts'
import { deckTopBlocks, deckBreak } from './todeck.ts'
import { headerLength } from './fields.ts'

export interface PresentSlide {
  /** the title slide (the page's own title, icon and cover) or a section */
  kind: 'title' | 'section'
  /**
   * The words for the counter, the "go to" readout and the slide's accessible
   * name: the section heading's text, or '' for an untitled section. The
   * title slide's is the page title.
   */
  title: string
  /** the page's blocks drawn on this slide, in page (pre-)order */
  blocks: Block[]
}

/** A text block whose text is empty — the trailing line every editor leaves. */
function blank(b: Block): boolean {
  if (b.type !== 'p') return false
  const text = String(b.html ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0|\s/g, '')
  return text === ''
}

/**
 * A heading with no words and nothing else in it — the empty heading a writer
 * leaves after `# ` and never fills. It still BREAKS (the deck export breaks
 * there too), but as a divider does: drawn, it would be a blank slide titled
 * by nothing, and the deck export's stand-in title ('Untitled') is an English
 * word nobody wrote. A heading holding only a picture or an equation is not
 * empty.
 */
function noWords(b: Block): boolean {
  return String(b.html ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0|\s/g, '') === ''
}
function emptyHeading(b: Block): boolean {
  return noWords(b) && !/<(img|svg|math)\b/i.test(String(b.html ?? ''))
}

/**
 * One page → its slides. Always at least one: the title slide, which is what a
 * page with no content (or only a title) presents as.
 *
 * The fields strip (the `prop` blocks that open a page, fields.ts headerLength)
 * rides on the title slide, under the title, exactly where the page draws it.
 */
export function planSlides(page: Page): PresentSlide[] {
  const blocks = Array.isArray(page.blocks) ? page.blocks : []
  const head = headerLength({ ...page, blocks })
  const slides: PresentSlide[] = [{ kind: 'title', title: String(page.title ?? ''), blocks: blocks.slice(0, head) }]
  const top = new Set(deckTopBlocks({ ...page, blocks }).map((b) => b.id))

  let cur: PresentSlide | null = null
  let titled = false
  const close = (): void => {
    if (!cur) return
    // a titled section is a slide even when it is only its heading; an
    // untitled one needs something on it that is not an empty line
    if (titled || cur.blocks.some((b) => !blank(b))) slides.push(cur)
    cur = null
  }
  for (let i = head; i < blocks.length; i++) {
    const b = blocks[i]
    const brk = top.has(b.id) ? deckBreak(b) : null
    if (brk !== null) {
      close()
      titled = b.type !== 'divider' && !emptyHeading(b)
      cur = { kind: 'section', title: titled && !noWords(b) ? brk : '', blocks: titled ? [b] : [] }
      continue
    }
    if (!cur) { cur = { kind: 'section', title: '', blocks: [] }; titled = false }
    cur.blocks.push(b)
  }
  close()
  return slides
}
