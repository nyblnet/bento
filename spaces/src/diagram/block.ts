// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A `diagram` block on the page: the drawing, or — when there is nothing to
// draw — the honest alternative. render.ts calls this for every surface (the
// editor, the reading view, print, a sealed copy, the file-manager still), so
// they cannot disagree about what a diagram looks like. Editing is
// diagramedit.ts's, layered on top by the editor; nothing here is editable.

import type { Block } from '../model'
import { t } from '../i18n.ts'
import { FONT, estimateWidth } from './mermaid.ts'
import { diagramSource, isMermaidKind, type DiagramIssue } from './source.ts'
import { diagramModel, diagramSvg, type DiagramModel, type Measure } from './svg.ts'

/**
 * Text widths in the drawing's own font, from a canvas when there is one.
 *
 * The layout sizes every node from these widths and the drawing breaks lines
 * with them, so the box and the words in it are measured by the same ruler.
 * Without a canvas (a node rig) it is mermaid.ts's glyph-class estimate.
 */
let ruler: CanvasRenderingContext2D | null | undefined
export const measure: Measure = (text, fs) => {
  if (ruler === undefined) {
    try { ruler = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null } catch { ruler = null }
  }
  if (!ruler) return estimateWidth(text, fs)
  ruler.font = `${fs}px ${FONT}`
  return ruler.measureText(text).width
}

/**
 * The model for a source, remembered. The editor repaints the whole page on
 * every structural change, undo and remote edit, and laying out a big
 * flowchart takes a while (a few hundred ms at mermaid.ts's caps), so a page
 * of diagrams would otherwise re-run every layout on every Enter. Keyed by
 * the source alone: the palette and the ruler are fixed for the session. The
 * model is only ever read after this.
 */
const MODELS = new Map<string, DiagramModel>()
const KEEP = 32
export function modelOf(source: string): DiagramModel {
  const have = MODELS.get(source)
  if (have) { MODELS.delete(source); MODELS.set(source, have); return have }
  const model = diagramModel(source, measure)
  MODELS.set(source, model)
  if (MODELS.size > KEEP) MODELS.delete(MODELS.keys().next().value as string)
  return model
}

/** The parser's own words for an issue, behind the line it names. */
export function issueLine(issue: DiagramIssue): HTMLElement {
  const line = document.createElement('span')
  line.className = 'sp-dg-issue'
  if (issue.line > 0) {
    const at = document.createElement('b')
    at.textContent = t('Line {n}', { n: issue.line })
    line.append(at, ' ')
  }
  // English, from mermaid.ts: it is the parser's report about the SOURCE, which
  // is written in Mermaid's own English keywords anyway
  const msg = document.createElement('code')
  msg.textContent = issue.message
  line.append(msg)
  return line
}

/**
 * The block's content for a model: the figure, or a note with the source.
 *
 * `editable` adds what a click needs to open the source (diagramedit.ts) and
 * an empty-state prompt; a reader sees only the drawing.
 */
export function diagramBody(model: DiagramModel, source: string, editable: boolean): HTMLElement {
  const body = document.createElement('div')
  body.className = 'sp-dg-body'
  if (model.kind === 'other') {
    // A KIND THIS BUILD CANNOT DRAW is kept, and shown as what it is. The
    // source is the document; a note saying so is better than a blank box or
    // a broken picture, and the block still exports as the ```mermaid fence
    // that GitHub and Obsidian will draw.
    const note = document.createElement('p')
    note.className = 'sp-dg-note'
    // …and a source that is no diagram at all yet (a paragraph turned into
    // one, a flowchart missing its first line) says how to start one, rather
    // than naming its first word as a kind of diagram
    note.textContent = isMermaidKind(model.word)
      ? t('Only Mermaid flowcharts can be drawn here. This “{kind}” diagram is kept as its source.', { kind: model.word })
      : t('A diagram starts with a line saying what it is, such as “flowchart LR”. Until then it is kept as its source.')
    const pre = document.createElement('pre')
    pre.className = 'sp-dg-source'
    const code = document.createElement('code')
    code.textContent = source
    pre.appendChild(code)
    body.append(note, pre)
    return body
  }
  if (!model.elements.length) {
    if (editable) {
      const empty = document.createElement('p')
      empty.className = 'sp-dg-empty'
      empty.textContent = t('An empty diagram. Click to write it in Mermaid.')
      body.appendChild(empty)
    }
    return body
  }
  const fig = document.createElement('figure')
  fig.className = 'sp-dg-fig'
  const svg = diagramSvg(model, measure)
  svg.setAttribute('role', 'img')
  const shown = model.labels.slice(0, 12).map((l) => l.replace(/\s+/g, ' ')).join(', ')
  svg.setAttribute('aria-label', t('Diagram: {labels}', { labels: model.labels.length > 12 ? `${shown}, …` : shown }))
  fig.appendChild(svg)
  body.appendChild(fig)
  return body
}

/** render.ts's `case 'diagram'`. */
export function renderDiagram(el: HTMLElement, b: Block, editable: boolean): void {
  const source = diagramSource(b.html)
  const body = diagramBody(modelOf(source), source, editable)
  if (editable) {
    // a button NAMED BY ITS PICTURE ("Diagram: Idea, Worth doing?, …"), with
    // what pressing it does as its description
    body.tabIndex = 0
    body.setAttribute('role', 'button')
    body.title = t('Edit the diagram')
  }
  el.appendChild(body)
}
