// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pure, DOM-free validation and resolution for `doc.theme.brand`.
//
// Kept free of DOM imports so restoregate.ts, validate.ts and Node test rigs
// share the exact same rules that editor.ts enforces at render time.

import { internAsset, type BentoDoc, type Brand } from './model.ts'

/** Maximum size for an inline logo SVG or data: URI (matches untrusted.ts LIMITS.markup). */
export const BRAND_LOGO_MAX = 4 * 1024 * 1024
/** Maximum length for `theme.brand.name` and asset keys (matches untrusted.ts LIMITS.scalar). */
export const BRAND_NAME_MAX = 200

const ASSET_KEY_BAD = /["'<>{};]/
const IMAGE_DATA_URI =
  /^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*(?:;base64)?,/i
const SVG_MARKUP = /^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg(?=[\s>])/i

/** True when `v` is an `asset:<key>` reference with a well-formed key. */
export function isBrandAssetRef(v: string): boolean {
  if (!v.startsWith('asset:')) return false
  const key = v.slice(6)
  return key.length > 0 && key.length <= BRAND_NAME_MAX && !ASSET_KEY_BAD.test(key)
}

/** True when `v` is an embedded `data:image/…` URI (no remote URLs or non-image data URIs). */
export function isBrandImage(v: string): boolean {
  return v.length > 0 && v.length <= BRAND_LOGO_MAX && IMAGE_DATA_URI.test(v)
}

/** True when `v` looks like raw `<svg…>` markup (still sanitized before DOM insertion). */
export function isSvgBrand(v: string): boolean {
  return v.length > 0 && v.length <= BRAND_LOGO_MAX && SVG_MARKUP.test(v)
}

/**
 * Valid raw value for `theme.brand.logo` / `theme.brand.logoDark`:
 * `asset:<key>`, an embedded `data:image/…` URI, or raw `<svg…>` markup.
 * Remote URLs (`https://…`) and other schemes (`javascript:…`, `data:text/html,…`)
 * are refused so opening a deck stays offline-first and safe by construction.
 */
export function isValidRef(v: unknown): v is string {
  if (typeof v !== 'string' || !v || v.length > BRAND_LOGO_MAX) return false
  return isBrandAssetRef(v) || isBrandImage(v) || isSvgBrand(v)
}

/** Valid value for `theme.brand.name`. Empty string is allowed (mark-only mode). */
export function isValidName(v: unknown): v is string {
  return typeof v === 'string' && v.length <= BRAND_NAME_MAX
}

export interface Logo {
  kind: 'svg' | 'img'
  src: string
}

/**
 * Resolve a `theme.brand.logo` / `logoDark` reference against `doc.assets` and
 * classify the resulting payload. Returns `undefined` when absent, unresolved, or
 * invalid.
 */
export function resolveLogo(doc: BentoDoc, ref: unknown): Logo | undefined {
  if (!isValidRef(ref)) return undefined
  const src = ref.startsWith('asset:') ? doc.assets?.[ref.slice(6)] : ref
  if (typeof src !== 'string' || !src || src.length > BRAND_LOGO_MAX) return undefined
  if (isSvgBrand(src)) return { kind: 'svg', src }
  if (isBrandImage(src)) return { kind: 'img', src }
  return undefined
}

function isInlineBrandAsset(v: unknown): v is string {
  return typeof v === 'string' && (isBrandImage(v) || isSvgBrand(v))
}

/**
 * Intern inline `theme.brand.logo` / `logoDark` payloads (`data:image/…` or
 * raw `<svg…>` markup) into `doc.assets` via `internAsset`, replacing each
 * field with its `asset:<key>` reference.
 *
 * Returns the same `doc` reference when nothing needs interning, or a shallow
 * copy otherwise so the live document is never mutated out from under callers.
 */
export function internBrandAssets(doc: BentoDoc): BentoDoc {
  const brand = doc.theme?.brand
  if (!brand) return doc
  const internLogo = isInlineBrandAsset(brand.logo)
  const internDark = isInlineBrandAsset(brand.logoDark)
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
