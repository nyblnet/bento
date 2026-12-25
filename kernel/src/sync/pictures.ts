// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Pictures a document names, and those it lacks.
//
// A picture's bytes are in `doc.assets`, under a key; an item says only the key. A file is
// saved without the pictures nothing names. Whoever opens it knows of the picture (its
// register is in the sync state) and does not have it, so when somebody else puts it into
// the document again, the mention alone is not enough. See docs/DECISIONS.md 2026-12-25.

/** Keys are named as `asset:<key>` (also inside html), as the value of a field called
 *  `asset` or `…AssetId`, or by their form (bento/draw). A name too many does no harm. */
const NAMES = [/asset:([^"\\]{1,200})(?=["\\])/g, /"(?:asset|[a-zA-Z]+AssetId)":"([^"\\]{1,200})"/g, /(sha256-[0-9a-f]{64})/g]

/** Every key that JSON text names. */
export function namedAssets(json: string): Set<string> {
  const out = new Set<string>()
  // (a built-in face is in the app, not in the document)
  for (const re of NAMES) for (const m of json.matchAll(re)) if (!m[1].startsWith('builtin:')) out.add(m[1])
  return out
}

interface Doc { assets?: Record<string, unknown>; blobs?: Record<string, unknown> }

/** Every key a document names, but for its pictures themselves and the fields in `not`. */
export function assetsInUse(doc: Doc, not: ReadonlySet<string> = new Set(), keep = ''): Set<string> {
  const rest: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(doc)) if (k !== 'assets' && k !== 'blobs' && k !== 'collab' && (k === keep || !not.has(k))) rest[k] = v
  return namedAssets(JSON.stringify(rest))
}

/** Is it here, or on its way (a reference to where its bytes are kept)? */
export const hasAsset = (doc: Doc, k: string): boolean =>
  (!!doc.assets && Object.hasOwn(doc.assets, k)) || (!!doc.blobs && Object.hasOwn(doc.blobs, k))

/** The number of bytes in a base64 data: URI; -1 for any other. */
export function dataSize(uri: string): number {
  const at = uri.indexOf(';base64,')
  if (!uri.startsWith('data:') || at < 0) return -1
  const n = uri.length - at - 8, pad = uri.endsWith('==') ? 2 : uri.endsWith('=') ? 1 : 0
  return Math.floor((n * 3) / 4) - (n % 4 ? 0 : pad)
}
