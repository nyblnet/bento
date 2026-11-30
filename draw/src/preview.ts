// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The still of the first page that every save writes into the file, for
// readers that run no script: Finder and Files thumbnails, preview panes.
// The kernel (save.ts registerPreview) owns where it goes, deletes it before
// a real reader's first paint, replaces the last one on every save, and
// writes NONE into an encrypted file. This module only draws.
//
// The picture is svg.ts's, like the canvas and the export, so it holds to the
// same rules: nothing from the drawing becomes markup, and nothing is asked
// for. It fits a fixed budget in three steps: the page; its shapes and
// connectors without their words; a card with the title.

import { routeEdge } from './router.ts'
import { isEdge, isShape, type DrawDoc, type Item, type Page, type Shape } from './model.ts'
import { FONT, pageSvg, type Measure } from './svg.ts'

/** A preview is a courtesy; it must never be why a file is large. */
export const PREVIEW_BUDGET = 64 * 1024
/** Past this many items not even the boxes could fit, so nothing is drawn
 *  just to be thrown away. */
export const PREVIEW_ITEMS = 2000

const PAPER = '#F7F8FA'

export type Preview = { tier: 'page' | 'boxes'; svg: string; bg: string } | { tier: 'card'; title: string; bg: string }

const bytes = (s: string): number => new TextEncoder().encode(s).length

/** What the preview shows, with no DOM: the rig runs this. */
export function previewOf(doc: DrawDoc, measure: Measure): Preview {
  const page = doc.pages[0]
  const bg = page?.bg && /^#[0-9a-fA-F]{3,8}$/.test(page.bg) ? page.bg : PAPER
  if (page?.shapes.length && page.shapes.length <= PREVIEW_ITEMS) {
    const shapes = new Map<string, Shape>()
    for (const s of page.shapes) if (isShape(s)) shapes.set(s.id, s)
    const draw = (shown: Page): string =>
      pageSvg(shown, (e) => routeEdge(e, (id) => shapes.get(id), doc.router), measure, { pad: 40, bg }).svg
    // a label's plate goes with its words
    const bare = (it: Item): Item => { const { text: _, ...rest } = it; return rest as Item }
    const tiers = [['page', () => page], ['boxes', () => ({ ...page, shapes: page.shapes.filter((s) => isEdge(s) || s.kind !== 'text').map(bare) })]] as const
    for (const [tier, shown] of tiers) {
      const svg = draw(shown())
      if (bytes(svg) <= PREVIEW_BUDGET) return { tier, svg, bg }
    }
  }
  return { tier: 'card', title: doc.title.slice(0, 200), bg }
}

/** The element the kernel puts in the file. */
export function buildDrawPreview(doc: DrawDoc, measure: Measure): HTMLElement {
  const got = previewOf(doc, measure)
  const host = document.createElement('div')
  host.style.cssText = `position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483000;overflow:hidden;display:flex;align-items:center;justify-content:center;background:${got.bg};font-family:${FONT}`
  if (got.tier === 'card') {
    const title = document.createElement('div')
    title.style.cssText = 'padding:40px;font-size:40px;font-weight:600;text-align:center;color:#1E2A3A'
    title.textContent = got.title
    host.append(title)
    return host
  }
  // the same markup the canvas mounts, from svg.ts
  host.innerHTML = got.svg
  const svg = host.firstElementChild!
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '100%')
  return host
}
