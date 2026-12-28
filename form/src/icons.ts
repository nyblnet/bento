// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The builder's line icons: one per question type, and the few actions the
// chrome draws. 20×20, 1.7px strokes, round caps, the same drawing style as
// slides' toolbar, so the two apps read as one product.
//
// Built node by node (createElementNS + setAttribute): nothing here is parsed
// as markup.

const SVG_NS = 'http://www.w3.org/2000/svg'

interface Glyph {
  /** stroked paths */
  p?: string[]
  /** filled dots: [cx, cy, r] */
  d?: Array<[number, number, number]>
  /** stroked circles: [cx, cy, r] */
  c?: Array<[number, number, number]>
}

const GLYPHS: Record<string, Glyph> = {
  // question types
  text: { p: ['M3 7h14', 'M3 11h8'] },
  paragraph: { p: ['M3 5h14', 'M3 9h14', 'M3 13h14', 'M3 17h8'] },
  choice: { c: [[5, 6, 2.2], [5, 14, 2.2]], d: [[5, 6, 1]], p: ['M10 6h7', 'M10 14h7'] },
  multi: { p: ['M3 4h4v4H3z', 'M3.8 6l.9.9L6.3 5', 'M3 12h4v4H3z', 'M10 6h7', 'M10 14h7'] },
  dropdown: { p: ['M3 6h14v8H3z', 'M11 9l1.5 1.5L14 9'] },
  scale: { p: ['M3 10h14'], d: [[3, 10, 1.6], [7.7, 10, 1.6], [12.3, 10, 1.6], [17, 10, 1.6]] },
  number: { p: ['M7 3L5.5 17', 'M14.5 3L13 17', 'M3.5 7.5h14', 'M2.5 12.5h14'] },
  date: { p: ['M3 5h14v12H3z', 'M3 9h14', 'M7 3v4', 'M13 3v4'] },
  yesno: { p: ['M3 7h7a3 3 0 010 6H3a3 3 0 010-6z', 'M10 7h7a3 3 0 010 6h-7'], d: [[6, 10, 1.6]] },
  rating: { p: ['M10 3l2.1 4.4 4.8.6-3.5 3.3.9 4.8L10 13.8 5.7 16.1l.9-4.8L3.1 8l4.8-.6z'] },
  ranking: { p: ['M8 5h9', 'M8 10h9', 'M8 15h9', 'M3.5 4.2l1-.7V7', 'M3 9.3c.8-.8 2-.4 2 .4s-2 1.6-2 2.3h2.2', 'M3 14h2l-1 1.2c1 0 1.4.4 1.4 1s-.6 1-1.3 1-1.1-.3-1.1-.6'] },
  matrix: { p: ['M3 3h14v14H3z', 'M3 8h14', 'M3 12.5h14', 'M8 3v14'] },
  time: { c: [[10, 10, 7]], p: ['M10 6v4l3 2'] },
  email: { p: ['M3 5h14v10H3z', 'M3 5l7 6 7-6'] },
  url: { p: ['M8.5 11.5a3 3 0 004.2 0l2.6-2.6a3 3 0 00-4.2-4.2l-.9.9', 'M11.5 8.5a3 3 0 00-4.2 0l-2.6 2.6a3 3 0 004.2 4.2l.9-.9'] },
  phone: { p: ['M6 2.5h8v15H6z', 'M9 15h2'] },
  consent: { p: ['M3 3h14v14H3z', 'M6.5 10l2.5 2.5 4.5-5'] },
  note: { p: ['M4 5h12', 'M10 5v11', 'M7.5 16h5'] },
  signature: { p: ['M3 14c2-3 3-8 4.5-8s-.5 8 1.5 8 2-4 3-4 1 3 2.2 3 1.6-1.6 2.8-2', 'M3 17h14'] },
  file: { p: ['M5 3h7l3 3v11H5z', 'M12 3v3h3', 'M10 15V9', 'M7.5 11.5L10 9l2.5 2.5'] },
  hidden: { p: ['M2 10s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6z', 'M3 3l14 14'], c: [[10, 10, 2.5]] },
  unknown: { c: [[10, 10, 7]], p: ['M8 8a2 2 0 113 1.7c-.7.4-1 .8-1 1.6'], d: [[10, 14, 0.9]] },

  // actions
  plus: { p: ['M10 4v12', 'M4 10h12'] },
  up: { p: ['M10 16V4', 'M5 9l5-5 5 5'] },
  down: { p: ['M10 4v12', 'M5 11l5 5 5-5'] },
  copy: { p: ['M7 7h9v9H7z', 'M4 13V4h9'] },
  trash: { p: ['M4 6h12', 'M8 6V4h4v2', 'M5.5 6l.8 10h7.4l.8-10', 'M8.5 9v4.5', 'M11.5 9v4.5'] },
  close: { p: ['M5 5l10 10', 'M15 5L5 15'] },
  grip: { d: [[7.5, 5, 1.2], [12.5, 5, 1.2], [7.5, 10, 1.2], [12.5, 10, 1.2], [7.5, 15, 1.2], [12.5, 15, 1.2]] },
  page: { p: ['M5 3h7l3 3v11H5z', 'M12 3v3h3'] },
  branch: { p: ['M6 3v14', 'M6 8c0 3 8 2 8 6v3', 'M11 14l3 3 3-3'] },
  check: { p: ['M4 10.5l4 4 8-9'] },
  form: { p: ['M4 3h12v14H4z', 'M7 7h6', 'M7 10h6', 'M7 13h3'] },
  quiz: { c: [[10, 10, 7]], p: ['M7 10.5l2 2 4-4.5'] },
  alert: { p: ['M10 3l8 14H2z', 'M10 8v4'], d: [[10, 14.5, 0.9]] },
  build: { p: ['M3 17l4-1 9-9-3-3-9 9z', 'M11 6l3 3'] },
  eye: { p: ['M2 10s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6z'], c: [[10, 10, 2.5]] },
  chart: { p: ['M4 16V9', 'M8 16V4', 'M12 16v-5', 'M16 16V7', 'M2.5 16.5h15'] },
}

/** An icon by name; an unknown name draws the "unknown" glyph. */
export function glyph(name: string, size = 16): SVGElement {
  const g = GLYPHS[name] ?? GLYPHS.unknown
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const d of g.p ?? []) {
    const p = document.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    p.setAttribute('fill', 'none')
    p.setAttribute('stroke', 'currentColor')
    p.setAttribute('stroke-width', '1.7')
    p.setAttribute('stroke-linecap', 'round')
    p.setAttribute('stroke-linejoin', 'round')
    svg.append(p)
  }
  for (const [cx, cy, r] of g.c ?? []) {
    const c = document.createElementNS(SVG_NS, 'circle')
    for (const [k, v] of Object.entries({ cx, cy, r })) c.setAttribute(k, String(v))
    c.setAttribute('fill', 'none')
    c.setAttribute('stroke', 'currentColor')
    c.setAttribute('stroke-width', '1.7')
    svg.append(c)
  }
  for (const [cx, cy, r] of g.d ?? []) {
    const c = document.createElementNS(SVG_NS, 'circle')
    for (const [k, v] of Object.entries({ cx, cy, r })) c.setAttribute(k, String(v))
    c.setAttribute('fill', 'currentColor')
    svg.append(c)
  }
  return svg
}

export const hasGlyph = (name: string): boolean => name in GLYPHS
