// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Editor topbar brand rendering (`doc.theme.brand`) with strict sanitization
// and backwards-compatible fallback to the built-in `bento/slides` mark.

import { cleanSvgChildren } from '../../../kernel/src/svgsafe.ts'
import { isValidName, resolveLogo, type Logo } from '../brand'
import type { BentoDoc } from '../model'

const SVG_NS = 'http://www.w3.org/2000/svg'
const NUM_PX = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/

/** Built-in bento/slides 20×20 mark — the fallback when no custom logo applies. */
function defaultLogoMark(extraClass?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', extraClass ? `ed-logo-mark ${extraClass}` : 'ed-logo-mark')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('width', '20')
  svg.setAttribute('height', '20')
  svg.setAttribute('aria-hidden', 'true')
  const rects: Array<[string, string, string, string, string, string]> = [
    ['0', '0', '32', '32', '7', '#16273E'],
    ['5', '5', '7', '22', '2.5', '#5E7699'],
    ['14', '5', '13', '10', '2.5', '#FF9E8A'],
    ['14', '17', '13', '10', '2.5', '#F0EBE0'],
  ]
  for (const [x, y, width, height, rx, fill] of rects) {
    const rect = document.createElementNS(SVG_NS, 'rect')
    if (x !== '0') rect.setAttribute('x', x)
    if (y !== '0') rect.setAttribute('y', y)
    rect.setAttribute('width', width)
    rect.setAttribute('height', height)
    rect.setAttribute('rx', rx)
    rect.setAttribute('fill', fill)
    svg.appendChild(rect)
  }
  return svg
}

/** Built-in `bento/slides` wordmark with coral slash. */
function defaultWordmark(): HTMLElement {
  const label = document.createElement('b')
  const slash = document.createElement('span')
  slash.style.color = '#FF9E8A'
  slash.textContent = '/'
  label.append('bento', slash, 'slides')
  return label
}

function parsePx(raw: string | null): number | undefined {
  const match = NUM_PX.exec(raw ?? '')
  const value = match ? Number(match[1]) : 0
  return value > 0 ? value : undefined
}

/** Ensure an SVG logo scales cleanly to the 20px-tall topbar slot. */
function normalizeSvgBox(svg: SVGSVGElement): void {
  if (!svg.hasAttribute('viewBox')) {
    const width = parsePx(svg.getAttribute('width'))
    const height = parsePx(svg.getAttribute('height'))
    if (width && height) svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  }
  if (svg.hasAttribute('viewBox')) {
    svg.removeAttribute('width')
    svg.removeAttribute('height')
  } else {
    svg.setAttribute('width', '20')
    svg.setAttribute('height', '20')
  }
}

/**
 * Sanitize untrusted `<svg>` markup for the topbar slot.
 *
 * `scopeStyle: null` refuses both `<style>` blocks and inline `style="..."`
 * attributes so author CSS can never escape to the top-level page (e.g.
 * `@media`, `@keyframes`, `:root` overrides, or `position: fixed`), and
 * `refuseAttrs` strips `class` (no host `.ed-*` class hijacking) and
 * `overflow` (keeps painting inside the 20px logo box).
 */
function buildSvgMark(src: string, extraClass?: string): SVGSVGElement | undefined {
  const parsed = new DOMParser().parseFromString(src, 'text/html')
  cleanSvgChildren(parsed.body, {
    scopeStyle: null,
    remoteHref: false,
    strictValues: true,
    dataAttrs: false,
    refuseTags: ['a'],
    refuseAttrs: ['class', 'overflow'],
  })
  const rawSvg = Array.from(parsed.body.children).find((el) => el.localName.toLowerCase() === 'svg')
  if (!rawSvg) return undefined

  const svg = document.importNode(rawSvg, true) as SVGSVGElement
  normalizeSvgBox(svg)
  svg.removeAttribute('id')
  svg.removeAttribute('tabindex')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.classList.add('ed-logo-mark')
  if (extraClass) svg.classList.add(extraClass)
  return svg
}

/** Build an embedded `<img>` mark, falling back to the default mark if decoding fails. */
function buildImgMark(src: string, extraClass?: string): HTMLImageElement {
  const img = document.createElement('img')
  img.className = extraClass ? `ed-logo-mark ${extraClass}` : 'ed-logo-mark'
  img.alt = ''
  img.setAttribute('aria-hidden', 'true')
  img.decoding = 'async'
  img.addEventListener('error', () => { img.replaceWith(defaultLogoMark(extraClass)) }, { once: true })
  img.src = src
  return img
}

function buildMark(logo: Logo | undefined, extraClass?: string): Element | undefined {
  if (!logo) return undefined
  return logo.kind === 'svg' ? buildSvgMark(logo.src, extraClass) : buildImgMark(logo.src, extraClass)
}

export interface Brand {
  light?: Logo
  dark?: Logo
  name?: string
}

function isEqualLogo(current: Logo | undefined, next: Logo | undefined): boolean {
  return current?.kind === next?.kind && current?.src === next?.src
}

/** Resolve the effective topbar branding for `doc`, for cheap change detection on `store.on('doc')`. */
export function resolveBrand(doc: BentoDoc): Brand {
  const brand = doc.theme?.brand
  return {
    light: resolveLogo(doc, brand?.logo),
    dark: resolveLogo(doc, brand?.logoDark),
    // Trim the name to make sure we don't have any superfluous spaces
    name: isValidName(brand?.name) ? brand.name.trim() : undefined,
  }
}

export function isEqual(current: Brand | undefined, next: Brand): boolean {
  if (!current) return false
  return current.name === next.name
    && isEqualLogo(current.light, next.light)
    && isEqualLogo(current.dark, next.dark)
}

/**
 * Populate the topbar `.ed-logo` button from `brand`, falling back independently
 * to the built-in Bento mark and `bento/slides` wordmark whenever a field is
 * absent or fails validation/sanitization.
 */
export function renderTopbarBrand(button: HTMLElement, brand: Brand): void {
  const darkNode = buildMark(brand.dark, 'ed-logo-dark')
  const lightNode = buildMark(brand.light, darkNode ? 'ed-logo-light' : undefined)

  const nodes: Node[] = []
  if (lightNode && darkNode) nodes.push(lightNode, darkNode)
  else if (lightNode) nodes.push(lightNode)
  else if (darkNode) nodes.push(defaultLogoMark('ed-logo-light'), darkNode)
  else nodes.push(defaultLogoMark())

  if (brand.name === undefined) {
    nodes.push(defaultWordmark())
  } else if (brand.name.length > 0) {
    const label = document.createElement('b')
    label.textContent = brand.name
    nodes.push(label)
  }

  button.replaceChildren(...nodes)
}
