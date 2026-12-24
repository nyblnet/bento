// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A BLOCK AS A PICTURE — "Export as PNG" / "Export as SVG" on the ⋯ menu of a
// board, a gallery, a calendar, a timeline, a workload chart, a progress chart,
// a canvas or a table; and the drawings the HTML and Word exports carry for the
// same blocks.
//
// HOW, after slides' svgexport.ts and exportimages.ts (read, not imported —
// PLATFORM §9 keeps renderers per app). The block is rendered by THE renderer
// (render.ts renderPage) into an off-screen host at the width the page has on
// screen, so the browser lays it out exactly as the reader sees it, and the
// layout is READ, never re-derived:
//
//   · a block whose drawing IS an <svg> (a progress chart, a timeline, a
//     workload chart) is written as that SVG, standalone — vectors a design
//     tool opens and edits, every colour and font inlined as presentation
//     attributes so it needs none of styles.css;
//   · anything else (a board's columns of cards, a canvas, a calendar) is HTML,
//     and goes into an SVG <foreignObject> as an inline-styled COPY: each
//     element rebuilt with createElement, carrying only the computed styles
//     that differ from its tag's defaults, its text as text nodes. A browser
//     draws it; that is the form a PNG is made from.
//
// THE COPY IS BUILT, NOT CLONED: no attribute of the original crosses except a
// short allowlist (an image's data: src, a cell's span, a checkbox's state, an
// SVG's geometry), so nothing the document carried — not an id, not an
// on-anything, not a class — reaches the picture. A computed value that would
// fetch (`url(http…)`) is left out: the picture makes no request when opened.
//
// PNG = that SVG drawn on a canvas at 2× (slides' scale for a high-DPI screen
// or a print). Nothing is fetched and no font is downloaded: system faces and
// the space's own embedded faces (as data: @font-face) are all a picture has.

import { withoutTrash } from './trash.ts'
import type { SpacesDoc } from './model.ts'
import { renderPage } from './render.ts'
import { resolvePageDesign, fontAssetUri, assetFamily, FONT_ROLES, FONT_STACKS } from './designs.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'
/** The margin a picture keeps around its block, so a board's title is not on the edge. */
const PAD = 16
const XHTML_NS = 'http://www.w3.org/1999/xhtml'

export interface Drawing {
  /** a standalone SVG document */
  svg: string
  /** CSS px */
  w: number
  h: number
  /** true when the SVG is native vectors, false when it wraps HTML */
  vector: boolean
}

// ---- computed styles -----------------------------------------------------------

/** Never copied: behaviour, motion and anything that only matters to a pointer. */
const SKIP = /^(transition|animation|cursor|pointer-events|user-select|-webkit-user-select|will-change|-webkit-user-modify|caret-color|-webkit-tap-highlight-color|touch-action|scroll-|overscroll-|contain-intrinsic|view-transition|anchor-|position-try|interactivity|field-sizing|app-region|-webkit-app-region|content-visibility)/

/** Inherited properties: a child must restate one whenever it differs from its parent. */
const INHERITED = new Set([
  'color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'font-stretch', 'font-feature-settings',
  'font-variation-settings', 'font-kerning', 'font-variant-numeric', 'font-variant-caps', 'font-variant-ligatures',
  'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'text-indent', 'text-transform', 'white-space',
  'white-space-collapse', 'text-wrap', 'text-wrap-mode', 'word-break', 'overflow-wrap', 'direction', 'visibility',
  'list-style-type', 'list-style-position', 'list-style-image', 'border-collapse', 'border-spacing', 'caption-side',
  'empty-cells', 'quotes', 'tab-size', 'hyphens', 'text-rendering', '-webkit-font-smoothing', 'text-shadow',
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap',
  'stroke-linejoin', 'text-anchor', 'dominant-baseline', 'paint-order', 'accent-color', 'color-scheme',
  'writing-mode', 'text-decoration-skip-ink', 'text-underline-offset', 'text-underline-position', 'orphans', 'widows',
])

/** Presentation properties an SVG element carries as attributes. */
const SVG_PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap',
  'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline',
  'letter-spacing', 'visibility', 'display']

/** An SVG attribute worth keeping: geometry and paint, never behaviour or a link out. */
function svgAttrOk(name: string, value: string): boolean {
  const n = name.toLowerCase()
  if (n.startsWith('on') || n === 'style' || n === 'class') return false
  if (n === 'href' || n === 'xlink:href') return value.startsWith('#') || /^data:image\/(png|jpeg|gif|webp);/i.test(value)
  if (/url\(/i.test(value) && !/url\(\s*["']?#/i.test(value)) return false
  return true
}

/** A computed value that would reach the network is not a value a picture keeps. */
const fetches = (v: string): boolean => /url\(/i.test(v) && !/url\(\s*["']?(data:|#)/i.test(v)

/**
 * Per-tag default computed styles, measured in a BLANK document.
 *
 * Not in this one: the app's own `* { box-sizing: border-box }` would then
 * count as a default, never be written, and every box in the copy would lay
 * out content-box — measured, cards 20px taller than on screen. An about:blank
 * frame has the UA sheet and nothing else, which is what the copy will have.
 */
class Defaults {
  private frame: HTMLIFrameElement
  private cache = new Map<string, Map<string, string>>()
  constructor() {
    this.frame = document.createElement('iframe')
    this.frame.setAttribute('data-bento-transient', '')
    this.frame.setAttribute('aria-hidden', 'true')
    // measured from here, so of this origin; nothing in it may run
    this.frame.setAttribute('sandbox', 'allow-same-origin')
    this.frame.tabIndex = -1
    this.frame.style.cssText = 'position:fixed;left:-100000px;top:0;width:800px;height:600px;border:0;visibility:hidden'
    document.body.appendChild(this.frame)
  }
  of(el: Element): Map<string, string> {
    const key = (el.namespaceURI === SVG_NS ? 'svg:' : '') + el.localName
    let m = this.cache.get(key)
    if (m) return m
    const d = this.frame.contentDocument!
    const probe = el.namespaceURI === SVG_NS ? d.createElementNS(SVG_NS, el.localName) : d.createElement(el.localName)
    const host = el.namespaceURI === SVG_NS && el.localName !== 'svg' ? d.createElementNS(SVG_NS, 'svg') : null
    if (host) { host.appendChild(probe); d.body.appendChild(host) } else d.body.appendChild(probe)
    const cs = this.frame.contentWindow!.getComputedStyle(probe)
    m = new Map()
    for (let i = 0; i < cs.length; i++) { const p = cs[i]; m.set(p, cs.getPropertyValue(p)) }
    ;(host ?? probe).remove()
    this.cache.set(key, m)
    return m
  }
  done(): void { this.frame.remove() }
}

/** The declarations an element needs to look the way it does, standing alone. */
function styleText(cs: CSSStyleDeclaration, def: Map<string, string>, parent: CSSStyleDeclaration | Map<string, string> | null): string {
  const out: string[] = []
  const parentOf = (p: string) => (parent instanceof Map ? parent.get(p) : parent?.getPropertyValue(p))
  for (let i = 0; i < cs.length; i++) {
    const p = cs[i]
    if (p.startsWith('--') || SKIP.test(p)) continue
    const v = cs.getPropertyValue(p)
    if (!v || fetches(v)) continue
    const inherited = INHERITED.has(p)
    if (v !== def.get(p) || (inherited && parent && v !== parentOf(p))) out.push(`${p}:${v}`)
  }
  return out.join(';')
}

const PSEUDO_CONTENT = /^"((?:[^"\\]|\\.)*)"$/

interface CopyCtx {
  defaults: Defaults
  families: Set<string>
  /** true for an element paper does not carry (printHidden) */
  hidden: (el: Element) => boolean
}

/**
 * SVG elements that never cross into a picture: behaviour (script, an
 * animation that can rewrite an attribute after the copy was checked) and a
 * nested foreign document. Defence in depth — the renderer draws none of them
 * today. (A link becomes a plain group: copySvg.)
 */
const SVG_DROP = /^(script|foreignObject|set|animate|animateMotion|animateTransform|discard|handler|iframe|video|audio)$/i

/**
 * WHAT PAPER DOES NOT CARRY, a picture does not either: the selectors the
 * app's own stylesheets hide under `@media print` — a calendar's month arrows
 * and its Today button, a chart's period picker, a canvas's grips. A picture
 * is a print of the block, and a control in it would navigate nothing. Read
 * from the CSSOM, so a rule added for print later is honoured here without a
 * second list; the selectors are the app's own, never the document's.
 */
function printHidden(): (el: Element) => boolean {
  const sels: string[] = []
  const walk = (rules: CSSRuleList, print: boolean) => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSMediaRule) walk(r.cssRules, print || /\bprint\b/.test(r.media.mediaText))
      else if (print && r instanceof CSSStyleRule && r.style.getPropertyValue('display') === 'none') sels.push(r.selectorText)
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    try { walk(sheet.cssRules, false) } catch { /* a sheet the page may not read */ }
  }
  // each selector on its own: one a browser cannot parse must not void the rest
  const ok = sels.filter((s) => { try { document.documentElement.matches(s); return true } catch { return false } })
  if (!ok.length) return () => false
  const all = ok.join(',')
  return (el) => el.matches(all)
}

/** ::before / ::after as a span, when the pseudo-element draws something. */
function pseudo(el: Element, which: '::before' | '::after', c: CopyCtx, parent: CSSStyleDeclaration): HTMLElement | null {
  const cs = getComputedStyle(el, which)
  const content = cs.getPropertyValue('content')
  if (!content || content === 'none' || content === 'normal') return null
  const span = document.createElement('span')
  const m = PSEUDO_CONTENT.exec(content)
  if (m) span.textContent = m[1].replace(/\\(.)/g, '$1')
  span.setAttribute('style', styleText(cs, c.defaults.of(span), parent))
  return span
}

/** An SVG subtree, rebuilt: kept attributes, computed paint as attributes. */
function copySvg(src: SVGElement, c: CopyCtx): SVGElement {
  // a link (a timeline's titles) is a group in a picture: its words, no target
  const out = document.createElementNS(SVG_NS, src.localName === 'a' ? 'g' : src.localName) as SVGElement
  for (const a of Array.from(src.attributes)) {
    if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue
    if (!svgAttrOk(a.name, a.value)) continue
    try { out.setAttribute(a.name, a.value) } catch { /* a name the DOM will not take */ }
  }
  const cs = getComputedStyle(src)
  for (const p of SVG_PROPS) {
    const v = cs.getPropertyValue(p)
    if (!v || fetches(v)) continue
    if (p === 'display' && v !== 'none') continue
    if (p === 'visibility' && v === 'visible') continue
    out.setAttribute(p, v)
  }
  if (src.localName === 'text' || src.localName === 'tspan') c.families.add(cs.fontFamily)
  for (const n of Array.from(src.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) out.appendChild(document.createTextNode(n.nodeValue ?? ''))
    else if (n instanceof SVGElement && !SVG_DROP.test(n.localName) && !c.hidden(n)) out.appendChild(copySvg(n, c))
  }
  return out
}

/** An HTML subtree, rebuilt with inline computed styles. */
function copyHtml(src: Element, c: CopyCtx, parent: CSSStyleDeclaration | Map<string, string> | null): Node | null {
  if (src instanceof SVGSVGElement) {
    if (c.hidden(src)) return null
    const svg = copySvg(src, c)
    const r = src.getBoundingClientRect()
    svg.setAttribute('width', String(r.width))
    svg.setAttribute('height', String(r.height))
    const cs = getComputedStyle(src)
    // its PLACE as well as its box: a gallery card's generated cover is an
    // absolutely positioned <svg> under the card's letter, and dropped into
    // the flow it shoved the letter to the card's edge
    let place = `display:${cs.display === 'inline' ? 'inline-block' : cs.display};vertical-align:${cs.verticalAlign};color:${cs.color};margin:${cs.margin}`
    if (cs.position !== 'static') {
      place += `;position:${cs.position};top:${cs.top};right:${cs.right};bottom:${cs.bottom};left:${cs.left}`
      if (cs.zIndex !== 'auto') place += `;z-index:${cs.zIndex}`
    }
    if (cs.opacity !== '1') place += `;opacity:${cs.opacity}`
    svg.setAttribute('style', place)
    return svg
  }
  if (!(src instanceof HTMLElement)) return null
  const tag = src.localName
  if (tag === 'script' || tag === 'style' || tag === 'template' || tag === 'iframe' || tag === 'object' || tag === 'embed') return null
  if (c.hidden(src)) return null
  const cs = getComputedStyle(src)
  if (cs.display === 'none') return null
  // a player is a still in a picture
  const as = tag === 'video' || tag === 'audio' || tag === 'canvas' ? 'div' : tag === 'button' ? 'span' : tag === 'a' ? 'span' : tag
  const out = document.createElement(as)
  if (tag === 'img') {
    const s = (src as HTMLImageElement).currentSrc || (src as HTMLImageElement).src
    if (s.startsWith('data:image/')) out.setAttribute('src', s)
    out.setAttribute('alt', '')
  }
  if (tag === 'td' || tag === 'th') {
    for (const a of ['colspan', 'rowspan']) { const v = src.getAttribute(a); if (v && /^\d{1,3}$/.test(v)) out.setAttribute(a, v) }
  }
  if (tag === 'input') {
    const i = src as HTMLInputElement
    if (i.type === 'checkbox' || i.type === 'radio') {
      out.setAttribute('type', i.type)
      if (i.checked) out.setAttribute('checked', '')
    }
  }
  if (tag === 'col') { const v = src.getAttribute('span'); if (v && /^\d{1,2}$/.test(v)) out.setAttribute('span', v) }
  const def = c.defaults.of(out)
  let style = styleText(cs, def, parent)
  if (as === 'span' && tag !== 'span') style = `display:${cs.display};` + style
  out.setAttribute('style', style)
  c.families.add(cs.fontFamily)
  const before = pseudo(src, '::before', c, cs)
  if (before) out.appendChild(before)
  for (const n of Array.from(src.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) out.appendChild(document.createTextNode(n.nodeValue ?? ''))
    else if (n.nodeType === Node.ELEMENT_NODE) {
      const kid = copyHtml(n as Element, c, cs)
      if (kid) out.appendChild(kid)
    }
  }
  const after = pseudo(src, '::after', c, cs)
  if (after) out.appendChild(after)
  return out
}

// ---- the off-screen render ----------------------------------------------------------

/** The page surface with the focus: one of a split's two (split.ts). */
const surface = (): Element | null => document.querySelector('.sp-pane-on .sp-main') ?? document.querySelector('.sp-main')

/** The width the page's column has on screen, so the copy lays out the same. */
function liveWidth(): number {
  const inner = surface()?.querySelector<HTMLElement>('.sp-page-inner')
  const w = inner?.getBoundingClientRect().width ?? 0
  return w >= 240 ? Math.round(w) : 760
}

const visible = (c: string): boolean => !!c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c)

/** The ground the block sits on: the first painted ancestor, on screen. */
function groundOf(el: Element): string {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor
    if (visible(bg)) return bg
  }
  const main = surface()
  const bg = main ? getComputedStyle(main).backgroundColor : ''
  return visible(bg) ? bg : '#ffffff'
}

/** The space's embedded faces a drawing uses, as data: @font-face rules. */
function faceRules(doc: SpacesDoc, pageId: string, families: Set<string>): string {
  const d = resolvePageDesign(doc, pageId)?.design
  if (!d) return ''
  const used = [...families].join(',')
  const out: string[] = []
  for (const role of FONT_ROLES) {
    const ref = d.fonts[role]
    if (Object.hasOwn(FONT_STACKS, ref)) continue
    const family = assetFamily(ref)
    const uri = fontAssetUri(doc, ref)
    if (!uri || !used.includes(family) || !/^data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=]+$/i.test(uri)) continue
    out.push(`@font-face{font-family:'${family}';src:url("${uri}")}`)
  }
  return out.join('')
}

const ser = (n: Node): string => new XMLSerializer().serializeToString(n)
const escXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const r2 = (v: number): string => String(Math.round(v * 100) / 100)

/** The one <svg> a block's drawing is, if it is one: a chart, a timeline, a workload. */
function soleSvg(el: HTMLElement): SVGSVGElement | null {
  // a diagram's figure IS the drawing, and a small one is under the size below
  const dg = el.querySelector<SVGSVGElement>('.sp-dg-fig > svg')
  if (dg) return dg
  const all = Array.from(el.querySelectorAll('svg')).filter((s) => {
    const r = s.getBoundingClientRect()
    return r.width >= 160 && r.height >= 80
  })
  return all.length === 1 ? all[0] : null
}

/**
 * Draw one block of one page. `vector: 'auto'` writes native SVG where the
 * block's drawing is one; `false` always wraps the HTML (what a PNG is drawn
 * from, so a raster of a chart and of a board come from the same path).
 */
export interface DrawOpts {
  /** native SVG where the block's drawing is one (default true) */
  vector?: boolean
  /** the SVG's <title> */
  title?: string
  /**
   * Draw in the LIGHT palette whatever the app is showing. A page export is a
   * document to print and mail, and the app's dark interface is a viewer
   * preference (kernel theme.ts), not the document's — the same reason print
   * maps dark under `@media screen` only. A picture taken from a block's own
   * ⋯ menu is what the reader is looking at, and keeps their theme.
   */
  light?: boolean
}

export async function drawBlock(doc: SpacesDoc, pageId: string, blockId: string, opts: DrawOpts = {}): Promise<Drawing | null> {
  return (await drawBlocks(doc, pageId, [blockId], opts)).get(blockId) ?? null
}

/** Several blocks of one page, from ONE render of it. */
export async function drawBlocks(doc: SpacesDoc, pageId: string, ids: string[], opts: DrawOpts = {}): Promise<Map<string, Drawing>> {
  const out = new Map<string, Drawing>()
  // a picture leaves the app: a card or an embed of a deleted page is not in it
  // (unless the page being drawn is itself the deleted one)
  const live = withoutTrash(doc)
  if (live.pages.some((p) => p.id === pageId)) doc = live
  const page = doc.pages.find((p) => p.id === pageId)
  if (!page || !ids.length) return out
  const host = document.createElement('div')
  // laid out, never seen: off-screen, outside the editor, marked transient so
  // a save that runs meanwhile never writes it into the file
  host.setAttribute('data-bento-transient', '')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${liveWidth()}px;pointer-events:none`
  const art = renderPage(page, doc, {
    editable: false, forceOpen: true, printing: true,
    titleOf: (id) => doc.pages.find((p) => p.id === id)?.title,
  })
  host.appendChild(art)
  document.body.appendChild(host)
  const defaults = new Defaults()
  const hidden = printHidden()
  const root = document.documentElement
  const theme = root.dataset.theme
  const scheme = root.style.colorScheme
  const flip = !!opts.light && theme !== 'light'
  try {
    // everything that waits, BEFORE the theme moves: from here to the end of
    // the loop is synchronous, so no frame is painted while the app wears the
    // light palette for the measurement — nothing flashes
    await Promise.all(Array.from(host.querySelectorAll('img')).map((i) => i.decode().catch(() => undefined)))
    await document.fonts?.ready
    if (flip) { root.dataset.theme = 'light'; root.style.colorScheme = 'light' }
    for (const blockId of ids) {
      const el = host.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`)
      if (!el) continue
      const widened = unscroll(el, host)
      const d = drawOne(el, doc, pageId, defaults, hidden, opts, widened)
      if (d) out.set(blockId, d)
    }
    return out
  } finally {
    if (flip) {
      if (theme === undefined) delete root.dataset.theme
      else root.dataset.theme = theme
      root.style.colorScheme = scheme
    }
    defaults.done()
    host.remove()
  }
}

function drawOne(el: HTMLElement, doc: SpacesDoc, pageId: string, defaults: Defaults, hidden: (el: Element) => boolean, opts: DrawOpts, widened = false): Drawing | null {
  {
    const ground = groundOf(el)
    const c: CopyCtx = { defaults, families: new Set(), hidden }
    const title = opts.title ? `<title>${escXml(opts.title)}</title>` : ''

    const sole = opts.vector !== false ? soleSvg(el) : null
    if (sole) {
      const r = sole.getBoundingClientRect()
      const copy = copySvg(sole, c)
      copy.removeAttribute('width'); copy.removeAttribute('height')
      const vb = sole.viewBox?.baseVal
      const box = vb && vb.width ? `${vb.x} ${vb.y} ${vb.width} ${vb.height}` : `0 0 ${r2(r.width)} ${r2(r.height)}`
      copy.setAttribute('viewBox', box)
      const [bx, by, bw, bh] = box.split(' ').map(Number)
      const inner = Array.from(copy.childNodes).map(ser).join('').replace(/ xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
      const faces = faceRules(doc, pageId, c.families)
      // the margin, in the drawing's own units
      const p = PAD * (bw / Math.max(1, r.width))
      const outer = `${r2(bx - p)} ${r2(by - p)} ${r2(bw + 2 * p)} ${r2(bh + 2 * p)}`
      const W = r.width + 2 * PAD, H = r.height + 2 * PAD
      const svg = `<svg xmlns="${SVG_NS}" width="${r2(W)}" height="${r2(H)}" viewBox="${outer}">`
        + title + (faces ? `<style>${faces}</style>` : '')
        + `<rect x="${r2(bx - p)}" y="${r2(by - p)}" width="${r2(bw + 2 * p)}" height="${r2(bh + 2 * p)}" fill="${escXml(ground)}"/>`
        + `<svg x="${bx}" y="${by}" width="${bw}" height="${bh}" viewBox="${box}" overflow="visible"${sole.getAttribute('preserveAspectRatio') ? ` preserveAspectRatio="${escXml(sole.getAttribute('preserveAspectRatio')!)}"` : ''}>${inner}</svg></svg>`
      return { svg, w: W, h: H, vector: true }
    }

    const r = el.getBoundingClientRect()
    // a block that was widened to hold its scroller is cut back to what it
    // draws, so a six-lane board is not followed by a strip of empty page
    const w = Math.ceil(widened ? Math.min(r.width, contentRight(el) - r.left + 1) : r.width), h = Math.ceil(r.height)
    const copy = copyHtml(el, c, null) as HTMLElement | null
    if (!copy) return null
    // the block's own outer margin is page layout, not picture
    copy.style.margin = '0'
    const wrap = document.createElement('div')
    wrap.setAttribute('style', `width:${w}px;height:${h}px;padding:${PAD}px;box-sizing:content-box;background:${ground};overflow:hidden`)
    wrap.appendChild(copy)
    const faces = faceRules(doc, pageId, c.families)
    if (faces) {
      const st = document.createElement('style')
      st.textContent = faces
      wrap.insertBefore(st, copy)
    }
    const xhtml = /^<div xmlns=/.test(ser(wrap)) ? ser(wrap) : ser(wrap).replace(/^<div /, `<div xmlns="${XHTML_NS}" `)
    const W = w + 2 * PAD, H = h + 2 * PAD
    const svg = `<svg xmlns="${SVG_NS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${title}`
      + `<foreignObject x="0" y="0" width="${W}" height="${H}">${xhtml}</foreignObject></svg>`
    return { svg, w: W, h: H, vector: false }
  }
}

/**
 * A PICTURE HAS NO SCROLLBAR. A board wider than the column scrolls on screen
 * and a column of cards may scroll inside its lane; a picture of either has to
 * show all of it. This render is a throwaway, so its scrollers are opened up
 * in place: vertical ones lose their cap, and the host widens by whatever a
 * horizontal one was hiding, so the block grows to hold it. `overflow: hidden`
 * is left alone — an ellipsis on a card title is a choice, not a scroller.
 */
function unscroll(el: HTMLElement, host: HTMLElement): boolean {
  let widened = false
  for (let pass = 0; pass < 3; pass++) {
    let extra = 0
    for (const n of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) {
      const cs = getComputedStyle(n)
      if (!/auto|scroll/.test(cs.overflowX + cs.overflowY)) continue
      // BOTH axes at once: CSS turns a `visible` beside an `auto` back into
      // `auto`, so opening one axis alone opens nothing
      const dx = n.scrollWidth - n.clientWidth
      if (dx > 1) extra = Math.max(extra, dx)
      if (n.scrollHeight - n.clientHeight > 1) { n.style.maxHeight = 'none'; n.style.height = 'auto' }
      n.style.overflow = 'visible'
    }
    if (extra <= 1) return widened
    widened = true
    for (const inner of Array.from(host.querySelectorAll<HTMLElement>('.sp-page-inner'))) inner.style.maxWidth = 'none'
    host.style.width = `${Math.ceil(host.getBoundingClientRect().width + extra + 2)}px`
  }
  return widened
}

/** The right edge of what a block actually paints: text, fills, frames, pictures. */
function contentRight(el: HTMLElement): number {
  // -Infinity, not 0: this host sits at x = -100000, so every edge is negative
  let right = -Infinity
  for (const n of Array.from(el.querySelectorAll<HTMLElement | SVGElement>('*'))) {
    const cs = getComputedStyle(n)
    const paints = n instanceof SVGSVGElement || n.localName === 'img'
      || visible(cs.backgroundColor) || parseFloat(cs.borderRightWidth) > 0
      || Array.from(n.childNodes).some((c) => c.nodeType === Node.TEXT_NODE && /\S/.test(c.nodeValue ?? ''))
    if (paints) right = Math.max(right, n.getBoundingClientRect().right)
  }
  return Number.isFinite(right) ? right : el.getBoundingClientRect().right
}

/** Draw an SVG on a canvas at `scale` and return PNG bytes. */
export async function svgToPng(svg: string, w: number, h: number, scale = 2): Promise<Uint8Array> {
  // a canvas has a ceiling (16k a side, less on some phones): a very tall
  // board is drawn at the scale that fits rather than failing
  const k = Math.max(0.25, Math.min(scale, 8192 / Math.max(w, 1), 8192 / Math.max(h, 1), Math.sqrt(40e6 / Math.max(1, w * h))))
  const img = new Image()
  img.decoding = 'sync'
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  const cv = document.createElement('canvas')
  cv.width = Math.max(1, Math.round(w * k))
  cv.height = Math.max(1, Math.round(h * k))
  const g = cv.getContext('2d')
  if (!g) throw new Error('no 2d context')
  g.drawImage(img, 0, 0, cv.width, cv.height)
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'))
  if (!blob) throw new Error('the picture could not be encoded')
  return new Uint8Array(await blob.arrayBuffer())
}

/** Any picture the browser can decode → PNG bytes at its own size (for Word). */
export async function rasterize(dataUri: string, w: number, h: number): Promise<Uint8Array | null> {
  try {
    const img = new Image()
    img.src = dataUri
    await img.decode()
    const W = w || img.naturalWidth || 480, H = h || img.naturalHeight || 320
    const k = Math.min(2, 4096 / Math.max(W, H))
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k))
    cv.getContext('2d')?.drawImage(img, 0, 0, cv.width, cv.height)
    const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'))
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null
  } catch { return null }
}
