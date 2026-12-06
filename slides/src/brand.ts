// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pure, DOM-free validation and resolution for `doc.theme.brand`.
//
// Kept free of DOM imports so restoregate.ts, the inspector, the top bar and
// Node test rigs share the exact same rules.
//
// A logo is a PICTURE and nothing else: an embedded `data:image/…` URI, held
// INLINE in theme.brand. It is only ever drawn through an <img> element
// (editor/brand.ts), so even an SVG logo, which must arrive as
// `data:image/svg+xml`, is an image document: no script, no styles reaching
// the app. Markup, `asset:` references, remote URLs and other data: types are
// not logo sources; a file that carries one opens on the default mark.
//
// Inline, not in doc.assets: an older bento/slides prunes every asset it does
// not know is referenced when it saves, so a logo parked there would be lost
// the first time a branded deck is saved by an older copy. The size cap keeps
// the theme small enough to travel in one live-sync frame.

import type { Brand } from './model.ts'

/** Maximum length of a logo data: URI. The theme travels whole in a live-sync
 *  op, so two logos at this size still fit well inside one relay frame. */
export const BRAND_LOGO_MAX = 256 * 1024
/** Maximum length for `theme.brand.name` (matches untrusted.ts LIMITS.scalar). */
export const BRAND_NAME_MAX = 200

const IMAGE_DATA_URI =
  /^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*(?:;base64)?,/i

/** True when `v` is an embedded `data:image/…` URI within the size cap. */
export function isBrandImage(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= BRAND_LOGO_MAX && IMAGE_DATA_URI.test(v)
}

/** Valid value for `theme.brand.logo` / `theme.brand.logoDark`. */
export const isValidRef = isBrandImage

/** Valid value for `theme.brand.name`. Empty string is allowed (mark-only mode). */
export function isValidName(v: unknown): v is string {
  return typeof v === 'string' && v.length <= BRAND_NAME_MAX
}

/** A brand is a plain object; anything else (a string, an array, null) is no brand. */
export function isBrandObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** The logo the top bar draws for `ref`, or `undefined` (default mark). */
export function resolveLogo(ref: unknown): string | undefined {
  return isBrandImage(ref) ? ref : undefined
}

/** Only the valid fields of whatever `v` is: what the inspector edits from. */
export function cleanBrand(v: unknown): Brand {
  const out: Brand = {}
  if (!isBrandObject(v)) return out
  if (isBrandImage(v.logo)) out.logo = v.logo
  if (isBrandImage(v.logoDark)) out.logoDark = v.logoDark
  if (isValidName(v.name)) out.name = v.name
  return out
}
