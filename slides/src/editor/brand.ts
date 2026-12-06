// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Editor topbar brand rendering (`doc.theme.brand`), with a fallback to the
// built-in `bento/slides` mark. A logo is only ever an <img> of an image data
// URI (brand.ts resolveLogo): never markup inserted into the app's DOM.

import { isBrandObject, isValidName, resolveLogo } from '../brand'
import type { BentoDoc } from '../model'

const SVG_NS = 'http://www.w3.org/2000/svg'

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

function buildMark(src: string | undefined, extraClass?: string): Element | undefined {
  return src ? buildImgMark(src, extraClass) : undefined
}

/** The resolved top-bar branding: image data URIs and the wordmark text. */
export interface Brand {
  light?: string
  dark?: string
  name?: string
}

/** Resolve the effective topbar branding for `doc`, for cheap change detection on `store.on('doc')`. */
export function resolveBrand(doc: BentoDoc): Brand {
  // a brand that is not a plain object (a string, an array) is no brand
  const brand = isBrandObject(doc.theme?.brand) ? doc.theme.brand : undefined
  return {
    light: resolveLogo(brand?.logo),
    dark: resolveLogo(brand?.logoDark),
    // Trim the name to make sure we don't have any superfluous spaces
    name: isValidName(brand?.name) ? brand.name.trim() : undefined,
  }
}

export function isEqual(current: Brand | undefined, next: Brand): boolean {
  if (!current) return false
  return current.name === next.name
    && current.light === next.light
    && current.dark === next.dark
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
