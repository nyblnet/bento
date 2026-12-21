// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The charts on Results: small SVG pictures of numbers results.ts already
// counted. App-local, no library, no network.
//
// Rules this module holds:
//
//   1. NO MARKUP IS EVER A STRING. Every element is made with createElement /
//      createElementNS and every label is textContent, so an option a
//      stranger named can never become an element or an attribute.
//   2. A CHART NEVER CARRIES MEANING ALONE. The text beside it (the bar lists,
//      the counts, the NPS line) says everything the picture shows: a chart is
//      aria-hidden, or a role="img" with a summary in words when there is no
//      such text.
//   3. COLOURS ARE TOKENS (results.css), in a fixed order; past the eighth
//      option every slice is the same neutral, never a generated hue. Light and
//      dark take their own steps of the same hues.
//   4. SIZES ARE THE PAGE'S. No viewBox scaling on the bar charts: x is in
//      percent, y in pixels, so text stays its size on a phone.
//   5. RIGHT TO LEFT, A CHART READS FROM THE RIGHT like the bar lists beside
//      it (`rtl`): the first column or part is drawn at the right edge.

const NS = 'http://www.w3.org/2000/svg'

/** The categorical slots results.css defines (--fm-s1..8). */
export const SLOTS = 8
/** The class that gives a mark its slot's colour; options past the eighth share one neutral. */
export const slotClass = (i: number): string => (i < SLOTS ? `fm-c${i + 1}` : 'fm-cx')

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}

/** A <title> child: the browser's own hover label, set as text. */
function titled<E extends SVGElement>(e: E, text: string | undefined): E {
  if (text) { const t = el('title'); t.textContent = text; e.append(t) }
  return e
}

/** Rule 2: hidden from assistive tech, or an image with a summary. */
function describe(svg: SVGSVGElement, label?: string): SVGSVGElement {
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label) } else svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  return svg
}

const shorten = (s: string, max: number): string => (s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s)

const pct = (x: number): string => `${Number(x.toFixed(4))}%`

// ───────────────────────────────────────────────────────────────── donut

/** A ring of slices, one per count in order, starting at the top and going
 *  clockwise, with `center` written in its hole. */
export function donut(counts: number[], o: { center: string; tips?: string[]; label?: string }): SVGSVGElement {
  const svg = describe(el('svg', { class: 'fm-ch fm-ch-donut', viewBox: '0 0 42 42', width: 132, height: 132 }), o.label)
  // r = 100 / 2π: the circumference is 100, so a dash length is a percentage
  const ring = { cx: 21, cy: 21, r: 15.9155, fill: 'none', 'stroke-width': 6 }
  svg.append(el('circle', { ...ring, class: 'fm-ch-ring' }))
  const total = counts.reduce((a, n) => a + n, 0)
  const live = counts.filter((n) => n > 0).length
  // a 2px-ish surface gap between slices, none when one slice is the whole ring
  const gap = live > 1 ? 0.8 : 0
  let at = 0
  counts.forEach((n, i) => {
    if (!total || n <= 0) return
    const len = (n / total) * 100
    const seg = el('circle', {
      ...ring,
      class: `fm-ch-slice ${slotClass(i)}`,
      'stroke-dasharray': `${Math.max(0.01, len - gap)} ${100 - Math.max(0.01, len - gap)}`,
      // the ring starts at three o'clock: 25 moves it to twelve
      'stroke-dashoffset': 25 - at,
    })
    svg.append(titled(seg, o.tips?.[i]))
    at += len
  })
  const mid = el('text', { x: 21, y: 21, class: 'fm-ch-center', 'text-anchor': 'middle', 'dominant-baseline': 'central' })
  mid.textContent = o.center
  svg.append(mid)
  return svg
}

// ───────────────────────────────────────────────────────────────── columns

export interface Column {
  n: number
  /** under the column (shortened to fit) */
  label: string
  /** the hover label; the full text */
  tip?: string
  /** a slot class, or none for the single-series colour */
  cls?: string
}

/** Vertical columns from one baseline, a column per entry, one scale. The
 *  count sits over each column when there are few enough to read. */
export function columns(cols: Column[], o: { height?: number; label?: string; ticks?: 'all' | 'ends'; rtl?: boolean } = {}): SVGSVGElement {
  const k = Math.max(1, cols.length)
  const H = o.height ?? 140
  const values = k <= 16
  const top = values ? 18 : 6
  const bottom = 22
  const ph = H - top - bottom
  const max = Math.max(1, ...cols.map((c) => c.n))
  const svg = describe(el('svg', { class: 'fm-ch fm-ch-cols', width: '100%', height: H }), o.label)
  // a few columns stay slim instead of stretching across a wide page
  svg.style.maxWidth = `${Math.max(240, k * 72)}px`
  const slot = 100 / k
  // rule 5: the slot a column sits in, counted from the reading side
  const at = (i: number): number => (o.rtl ? k - 1 - i : i)
  const fill = k <= 12 ? 0.62 : k <= 40 ? 0.78 : 0.88
  const all = (o.ticks ?? (k <= 14 ? 'all' : 'ends')) === 'all'
  const ticks = all ? cols.map((_, i) => i) : [...new Set([0, Math.floor((k - 1) / 2), k - 1])]
  const chars = Math.max(4, Math.floor(72 / k))

  svg.append(el('line', { x1: '0%', x2: '100%', y1: top + ph + 0.5, y2: top + ph + 0.5, class: 'fm-ch-base' }))
  cols.forEach((c, i) => {
    const bh = c.n > 0 ? Math.max(2, (c.n / max) * ph) : 0
    const g = titled(el('g', { class: `fm-ch-col ${c.cls ?? ''}`.trim() }), c.tip ?? `${c.label}: ${c.n}`)
    // the hit target is the whole slot, taller and wider than the mark
    g.append(el('rect', { x: pct(at(i) * slot), width: pct(slot), y: 0, height: top + ph, class: 'fm-ch-hit' }))
    if (bh) {
      g.append(el('rect', {
        x: pct(at(i) * slot + (slot * (1 - fill)) / 2), width: pct(slot * fill),
        y: top + ph - bh, height: bh, rx: Math.min(3, bh / 2), class: 'fm-ch-bar',
      }))
    }
    if (values) {
      const v = el('text', { x: pct(at(i) * slot + slot / 2), y: top + ph - bh - 5, 'text-anchor': 'middle', class: 'fm-ch-val' })
      v.textContent = String(c.n)
      g.append(v)
    }
    svg.append(g)
  })
  for (const i of ticks) {
    // the end labels hug the chart's own edges; SVG anchors are left / right
    const j = at(i)
    const edge = !all && k > 1 ? (j === 0 ? 'start' : j === k - 1 ? 'end' : 'middle') : 'middle'
    const x = edge === 'start' ? j * slot : edge === 'end' ? (j + 1) * slot : j * slot + slot / 2
    // an option's label is the author's words: its own direction (results.css)
    const tx = el('text', { x: pct(x), y: H - 6, 'text-anchor': edge, class: 'fm-ch-tick', dir: 'auto' })
    tx.textContent = all ? shorten(cols[i].label, chars) : cols[i].label
    svg.append(tx)
  }
  return svg
}

// ───────────────────────────────────────────────────────────────── stacked

/** One bar split into parts by share, in order, with a hair of surface
 *  between them. */
export function stacked(parts: { n: number; cls: string; tip?: string }[], o: { rtl?: boolean } = {}): SVGSVGElement {
  const svg = describe(el('svg', { class: 'fm-ch fm-ch-stack', width: '100%', height: 16 }))
  const total = parts.reduce((a, p) => a + p.n, 0)
  if (!total) return svg
  const live = parts.filter((p) => p.n > 0).length
  const gap = live > 1 ? 0.4 : 0
  let at = 0
  for (const p of parts) {
    if (p.n <= 0) continue
    const w = (p.n / total) * 100
    const width = Math.max(0.2, w - gap)
    svg.append(titled(el('rect', { x: pct(o.rtl ? 100 - at - width : at), width: pct(width), y: 0, height: 16, rx: 3, class: `fm-ch-part ${p.cls}` }), p.tip))
    at += w
  }
  return svg
}

// ───────────────────────────────────────────────────────────────── heatmap

/** A grid: a row per matrix row, a column per matrix column, each cell its
 *  count as text and shaded by its share of the busiest cell. A table so long
 *  labels wrap; aria-hidden because the bar lists under it say the same. */
export function heatmap(rows: string[], cols: string[], counts: number[][]): HTMLTableElement {
  const table = document.createElement('table')
  table.className = 'fm-ch-heat'
  table.setAttribute('aria-hidden', 'true')
  const max = Math.max(1, ...counts.flat())
  const head = document.createElement('tr')
  head.append(document.createElement('th'))
  for (const c of cols) {
    const th = document.createElement('th')
    th.textContent = c
    th.dir = 'auto'
    head.append(th)
  }
  const thead = document.createElement('thead')
  thead.append(head)
  const tbody = document.createElement('tbody')
  rows.forEach((r, ri) => {
    const tr = document.createElement('tr')
    const th = document.createElement('th')
    th.textContent = r
    th.dir = 'auto'
    tr.append(th)
    cols.forEach((_, ci) => {
      const n = counts[ri]?.[ci] ?? 0
      const td = document.createElement('td')
      const share = Math.round((n / max) * 100)
      // a number into a custom property: nothing a respondent typed
      td.style.setProperty('--fm-heat', `${n ? Math.max(8, share) : 0}%`)
      if (share > 55) td.classList.add('fm-hot')
      td.textContent = String(n)
      tr.append(td)
    })
    tbody.append(tr)
  })
  table.append(thead, tbody)
  return table
}
