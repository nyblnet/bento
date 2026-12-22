// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The icon sets conditional formatting draws — Excel's six most used, as
// inline SVG built node by node.
//
// A FIXED, BUILT-IN SET. Nothing here reads the document except the two facts
// condfmt.ts already validated into a slot's `data-cfi`: which of OUR sets,
// and which of its icons. Both are checked again here against the table, and
// every shape is made with createElementNS and numeric attributes — so there
// is no string a file could put that becomes markup.
//
// ORDER IS EXCEL'S: icon 0 is the one for the LOWEST values (the red arrow,
// the red light, the empty quarter), the last is for the highest.
//
// COLOURS ARE LITERALS, not theme tokens. A traffic light is red/amber/green
// in light and dark alike, and Excel's icons are what a reader matches them
// against.

import './cficons.css'
import { ICON_SETS, isIconSet, type IconSetName } from './condfmt.ts'

const SVG = 'http://www.w3.org/2000/svg'
const RED = '#d9372b'
const AMBER = '#e9a20b'
const GREEN = '#2f9e44'
const GREY = '#9aa0a6'
const BLUE = '#3b6fd8'

type Shape = [tag: string, attrs: Record<string, string | number>]

const circle = (fill: string): Shape => ['circle', { cx: 8, cy: 8, r: 6.5, fill }]

function shapes(set: IconSetName, i: number): Shape[] {
  switch (set) {
    case '3Arrows': {
      const fill = [RED, AMBER, GREEN][i]
      // down, right, up — one arrow drawn pointing up, rotated
      const turn = [180, 90, 0][i]
      return [['path', {
        d: 'M8 1.5 L14 8 L10 8 L10 14.5 L6 14.5 L6 8 L2 8 Z',
        fill, transform: `rotate(${turn} 8 8)`,
      }]]
    }
    case '3TrafficLights1':
      return [circle([RED, AMBER, GREEN][i])]
    case '3Symbols': {
      const out: Shape[] = [circle([RED, AMBER, GREEN][i])]
      const ink = { stroke: '#ffffff', 'stroke-width': 2, 'stroke-linecap': 'round', fill: 'none' }
      if (i === 0) out.push(['path', { d: 'M5.5 5.5 L10.5 10.5 M10.5 5.5 L5.5 10.5', ...ink }])
      else if (i === 1) out.push(['path', { d: 'M8 4.5 L8 9', ...ink }], ['circle', { cx: 8, cy: 11.5, r: 1.1, fill: '#ffffff' }])
      else out.push(['path', { d: 'M4.8 8.3 L7.1 10.6 L11.3 5.6', ...ink }])
      return out
    }
    case '4Rating':
    case '5Rating': {
      // signal bars: icon i fills i + (4Rating ? 1 : 0) of four bars
      const lit = set === '4Rating' ? i + 1 : i
      const out: Shape[] = []
      for (let b = 0; b < 4; b++) {
        const h = 4 + b * 3
        out.push(['rect', { x: 1.5 + b * 3.5, y: 14.5 - h, width: 2.6, height: h, rx: 0.5, fill: b < lit ? BLUE : GREY }])
      }
      return out
    }
    case '5Quarters': {
      const out: Shape[] = [['circle', { cx: 8, cy: 8, r: 6.5, fill: '#ffffff', stroke: '#4a4a4a', 'stroke-width': 1.2 }]]
      if (i === 4) out.push(['circle', { cx: 8, cy: 8, r: 6.5, fill: '#4a4a4a' }])
      else if (i > 0) {
        // a wedge from 12 o'clock, clockwise, i quarters of the disc
        const a = (i / 4) * 2 * Math.PI
        const x = 8 + 6.5 * Math.sin(a)
        const y = 8 - 6.5 * Math.cos(a)
        out.push(['path', {
          d: `M8 8 L8 1.5 A6.5 6.5 0 ${i > 2 ? 1 : 0} 1 ${x.toFixed(3)} ${y.toFixed(3)} Z`, fill: '#4a4a4a',
        }])
      }
      return out
    }
  }
}

/** One icon as an <svg> element, or null for anything not in the table. */
export function iconSvg(set: unknown, i: unknown, doc: Document = document): SVGSVGElement | null {
  if (!isIconSet(set)) return null
  const k = Number(i)
  if (!Number.isInteger(k) || k < 0 || k >= ICON_SETS[set]) return null
  // a document without SVG support (a text-only DOM) draws no icon, never throws
  if (typeof doc?.createElementNS !== 'function') return null
  const svg = doc.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('class', 'dg-cfi-svg')
  svg.dataset.icon = `${set}/${k}`
  for (const [tag, attrs] of shapes(set, k)) {
    const el = doc.createElementNS(SVG, tag)
    for (const [n, v] of Object.entries(attrs)) el.setAttribute(n, String(v))
    svg.appendChild(el)
  }
  return svg
}

/**
 * Fill every icon slot under `root` (condfmt.ts `cfIconSlot`). Called after
 * the grid replaces its rows; a slot whose name is not ours stays empty.
 */
export function hydrateCfIcons(root: ParentNode): void {
  for (const slot of root.querySelectorAll<HTMLElement>('.dg-cfi[data-cfi]')) {
    if (slot.firstChild) continue
    const [set, i] = (slot.dataset.cfi ?? '').split('/')
    const svg = iconSvg(set, i, slot.ownerDocument)
    if (svg) slot.appendChild(svg)
  }
}
