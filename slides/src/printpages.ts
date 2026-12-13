// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Which frames Print/PDF draws — the decisions, DOM-free.
 *
 * The default is one page per linear slide, in its final state, exactly as the
 * deck is handed over. `expandSteps` adds one page per click step (issue #966):
 * the slide's initial state, then the state after each → press, so a slide
 * with N steps prints as N+1 pages. Steps need not be contiguous; the pages
 * follow `stepsOf`, the same presses a presenter makes.
 *
 * Print and "export as images" share the page set: hidden slides and state
 * slides are material the audience was not handed, so neither becomes a page.
 */

import { flagged } from './layout.ts'
import { inLinearFlow, type BentoDoc, type Slide } from './model.ts'
import { stepsOf } from './steps.ts'

export interface PrintPage {
  slide: Slide
  /** The step the page shows; absent means every element, the final state. */
  step?: number
}

/** The pages Print/PDF draws, in deck order. */
export function printPages(doc: BentoDoc, expandSteps = false): PrintPage[] {
  const pages: PrintPage[] = []
  for (const slide of doc.slides) {
    if (!inLinearFlow(slide)) continue
    if (!expandSteps) {
      pages.push({ slide })
      continue
    }
    // Hidden elements (and children of hidden frames) are never drawn by
    // renderSlide, so their steps must not produce duplicate unchanged pages.
    const hidden = flagged(slide, 'hidden')
    const visible = slide.elements.filter((el) => !hidden.has(el.id))
    for (const step of [0, ...stepsOf(visible)]) pages.push({ slide, step })
  }
  return pages
}
