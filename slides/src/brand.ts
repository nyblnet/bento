// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pure, DOM-free validation and resolution for `doc.theme.brand`.
//
// Kept free of DOM imports so restoregate.ts, validate.ts and Node test rigs
// share the exact same rules that editor.ts enforces at render time.
//
// A logo is a PICTURE and nothing else: an embedded `data:image/…` URI, or an
// `asset:<key>` whose stored value is one. It is only ever drawn through an
// <img> element (editor/brand.ts), so even an SVG logo — which must arrive as
// `data:image/svg+xml` — is an image document: no script, no styles reaching
// the app. Markup is never a logo source; a file that carries it opens on the
// default mark.

import { internAsset, type BentoDoc, type Brand } from './model.ts'

/** Maximum size for a logo data: URI (matches untrusted.ts LIMITS.markup). */
export const BRAND_LOGO_MAX = 4 * 1024 * 1024
/** Maximum length for `theme.brand.name` and asset keys (matches untrusted.ts LIMITS.scalar). */
export const BRAND_NAME_MAX = 200

const ASSET_KEY_BAD = /["'<>{};]/
const IMAGE_DATA_URI =
  /^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*(?:;base64)?,/i

/** True when `v` is an `asset:<key>` reference with a well-formed key. */
export function isBrandAssetRef(v: string): boolean {
  if (!v.startsWith('asset:')) return false
  const key = v.slice(6)
  return key.length > 0 && key.length <= BRAND_NAME_MAX && !ASSET_KEY_BAD.test(key)
}

/** True when `v` is an embedded `data:image/…` URI (no remote URLs, no other data: types). */
export function isBrandImage(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= BRAND_LOGO_MAX && IMAGE_DATA_URI.test(v)
}

/**
 * Valid raw value for `theme.brand.logo` / `theme.brand.logoDark`:
 * `asset:<key>` or an embedded `data:image/…` URI. Everything else — remote
 * URLs, other schemes, other data: types, markup — is refused.
 */
export function isValidRef(v: unknown): v is string {
  if (typeof v !== 'string' || !v || v.length > BRAND_LOGO_MAX) return false
  return isBrandAssetRef(v) || isBrandImage(v)
}

/** Valid value for `theme.brand.name`. Empty string is allowed (mark-only mode). */
export function isValidName(v: unknown): v is string {
  return typeof v === 'string' && v.length <= BRAND_NAME_MAX
}

/**
 * Resolve a `theme.brand.logo` / `logoDark` reference against `doc.assets` to
 * the image data URI the top bar draws. Returns `undefined` when absent,
 * unresolved, or anything but an image data URI (an asset holding markup or
 * another data: type included).
 */
export function resolveLogo(doc: BentoDoc, ref: unknown): string | undefined {
  if (!isValidRef(ref)) return undefined
  const src = ref.startsWith('asset:') ? doc.assets?.[ref.slice(6)] : ref
  return isBrandImage(src) ? src : undefined
}

/**
 * Intern inline `theme.brand.logo` / `logoDark` image data URIs into
 * `doc.assets` via `internAsset`, replacing each field with its `asset:<key>`
 * reference. Anything that is not an image data URI is left where it is.
 *
 * Returns the same `doc` reference when nothing needs interning, or a shallow
 * copy otherwise so the live document is never mutated out from under callers.
 */
export function internBrandAssets(doc: BentoDoc): BentoDoc {
  const brand = doc.theme?.brand
  if (!brand) return doc
  const internLogo = isBrandImage(brand.logo)
  const internDark = isBrandImage(brand.logoDark)
  if (!internLogo && !internDark) return doc

  const nextBrand: Brand = { ...brand }
  const nextDoc: BentoDoc = {
    ...doc,
    assets: doc.assets ? { ...doc.assets } : {},
    theme: { ...doc.theme, brand: nextBrand },
  }
  if (internLogo && nextBrand.logo) nextBrand.logo = internAsset(nextDoc, nextBrand.logo)
  if (internDark && nextBrand.logoDark) nextBrand.logoDark = internAsset(nextDoc, nextBrand.logoDark)
  return nextDoc
}
