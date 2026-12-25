// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pictures in a drawing: how they are kept, and what is trusted. PURE: no DOM,
// so the rig (scripts/test-draw-images.ts) runs all of it in node. Reading a
// file and making it smaller is imagein.ts, which needs a browser.
//
// THE FORMAT, additive to version 1:
//
//   doc.assets   { "sha256-<64 hex>": "data:image/png;base64,…", … }
//   an item      { "kind": "image", "src": "sha256-<64 hex>", x, y, w, h, … }
//
// - THE KEY IS THE CONTENT. It is the SHA-256 of the stored bytes, so the same
//   picture added twice is kept once, and two copies of a drawing that add it
//   at the same moment write the same key with the same value: the map merges
//   per key under the sync engine without a conflict.
// - `src` NAMES AN ASSET, NEVER AN ADDRESS. A src that is not a key is removed
//   when the file is read (a repair, reported), and the renderer checks again:
//   nothing in a drawing can make the reader ask the network for a picture.
// - ONLY RASTERS, ONLY BASE64, ONLY SO BIG. A value is drawn only when it is a
//   data: URL of PNG, JPEG, WebP or GIF, its bytes start the way that format
//   starts, and it is under the cap. SVG is never stored: an SVG is a
//   document that can carry script and addresses, so imagein.ts sanitizes one
//   and turns it into a PNG first.
// - A KEY THIS BUILD DOES NOT OWN IS KEPT. Only `sha256-` keys are ever pruned,
//   so whatever a later build keeps in `assets` survives this one.
// - PRUNED IN THE FILE, NEVER IN THE OPEN DRAWING (withoutUnusedPictures). Adding a
//   picture is not an undo step of its own: the bytes stay while this drawing is open, so
//   ⌘Z finds them, and the next save has them because they are named again. Taking them
//   out of the open drawing would also be an edit, and take them from colleagues.

import { frozenBy } from './model.ts'

/** What an asset key looks like. */
export const ASSET_KEY = /^sha256-[0-9a-f]{64}$/
const ASSET_KEY_G = /sha256-[0-9a-f]{64}/g

/** The picture formats kept, by data: URL type. */
export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export type ImageMime = (typeof IMAGE_MIMES)[number]

/** The most one picture may hold, after it was made smaller. */
export const MAX_ASSET_BYTES = 8 * 1024 * 1024
/** The longest side a picture is kept at. A wall of screenshots at 2,048 px is
 *  sharp on any screen and a fraction of the bytes of a phone's photo. */
export const MAX_SIDE = 2048
/** Over this many bytes, a picture is re-encoded when that makes it smaller. */
export const REENCODE_OVER = 1024 * 1024
/** Where a drawing's pictures together start to make it slow to open and to
 *  send: the person is told, never stopped. */
export const ASSETS_WARN = 25 * 1024 * 1024
/** The longest side a new picture is placed at on the canvas, in page px. */
export const PLACE_SIDE = 640

const DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]*={0,2})$/
const MAX_URL = 'data:image/jpeg;base64,'.length + Math.ceil(MAX_ASSET_BYTES / 3) * 4

/** The format the first bytes say, or null. */
export function sniff(b: Uint8Array): ImageMime | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif'
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  return null
}

/**
 * May these bytes move? An animated PNG (an `acTL` chunk before the first
 * `IDAT`), an animated WebP (the VP8X animation flag), and any GIF (one is
 * not opened to count its frames). Drawing one onto a canvas keeps only its
 * first frame, so a moving picture is not re-encoded just to be smaller.
 */
export function mayMove(b: Uint8Array, mime: ImageMime): boolean {
  if (mime === 'image/gif') return true
  if (mime === 'image/webp') return b.length > 20 && b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x58 && (b[20] & 0x02) !== 0
  if (mime !== 'image/png') return false
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let at = 8; at + 8 <= b.length;) {
    const type = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7])
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND') return false
    at += 12 + dv.getUint32(at)
  }
  return false
}

/**
 * A data: URL that may be drawn: a raster type on the list, base64 and
 * nothing else (no parameters, no whitespace, no percent-encoding), padded
 * correctly, under the cap, and its bytes really are that type. Everything
 * else is refused: an SVG, text/html, an address, a value with a quote.
 */
export function isImageDataUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > MAX_URL) return false
  const m = DATA_URL.exec(v)
  if (!m || !m[2].length || m[2].length % 4 !== 0) return false
  const head = fromBase64(m[2].slice(0, 24))
  return !!head && sniff(head) === m[1]
}

/** The type and bytes of a data: URL that may be drawn, or null. */
export function dataUrlBytes(v: unknown): { mime: ImageMime; bytes: Uint8Array } | null {
  if (!isImageDataUrl(v)) return null
  const comma = v.indexOf(',')
  const bytes = fromBase64(v.slice(comma + 1))
  return bytes ? { mime: v.slice(5, v.indexOf(';')) as ImageMime, bytes } : null
}

export function toBase64(b: Uint8Array): string {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < b.length; i += CH) s += String.fromCharCode(...b.subarray(i, i + CH))
  return btoa(s)
}

export function fromBase64(s: string): Uint8Array | null {
  let bin: string
  try { bin = atob(s) } catch { return null }
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const toDataUrl = (mime: ImageMime, bytes: Uint8Array): string => `data:${mime};base64,${toBase64(bytes)}`

// ─────────────────────────────────────────────────────────────── the key

/** SHA-256, written out, for a context without crypto.subtle (an insecure
 *  origin, an older engine). It gives exactly the bytes subtle gives, so a key
 *  never depends on where the picture was added; the rig holds the two equal. */
export function sha256(data: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ])
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const len = data.length
  const total = Math.ceil((len + 9) / 64) * 64
  const buf = new Uint8Array(total)
  buf.set(data)
  buf[len] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(total - 8, Math.floor(len / 0x20000000))
  dv.setUint32(total - 4, (len * 8) >>> 0)
  const W = new Uint32Array(64)
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2]
      W[i] = (W[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + W[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7]
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h
  }
  const out = new Uint8Array(32)
  const ov = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i])
  return out
}

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

/** The asset key of these bytes. */
export async function assetKeyOf(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try { return `sha256-${hex(new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)))}` } catch { /* below */ }
  }
  return `sha256-${hex(sha256(bytes))}`
}

// ──────────────────────────────────────────────────────────── the store

type Assets = Record<string, string>
interface WithAssets { assets?: Assets; [k: string]: unknown }

/** Put a picture in the drawing's assets under its key. Called inside the
 *  same change that adds the item, so an insert is one step. A key already
 *  there with other bytes was not made by hashing them (it came with a file
 *  or a paste); the bytes that truly hash to it replace it. */
export function putAsset(doc: WithAssets, key: string, url: string): void {
  if (!ASSET_KEY.test(key) || !isImageDataUrl(url)) throw new Error('bento/draw: not a picture this drawing can keep')
  const a = isAssets(doc.assets) ? doc.assets : (doc.assets = {})
  if (a[key] !== url) a[key] = url
}

const isAssets = (v: unknown): v is Assets => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Take pictures that arrive with a paste of another drawing's items. Each one
 * is taken only when it may be drawn and its bytes hash to its key, so a
 * paste can never put other bytes under a key this drawing uses; one already
 * here is never replaced. With `wanted` (the keys the pasted items name),
 * only those are looked at, however many there are: a clip cannot bring
 * pictures nothing in it shows, and a copy of many pictures loses none.
 * Returns how many were added.
 */
export async function adoptAssets(doc: WithAssets, incoming: unknown, wanted?: ReadonlySet<string>): Promise<number> {
  if (!isAssets(incoming)) return 0
  let n = 0
  for (const [key, url] of Object.entries(incoming)) {
    if (wanted && !wanted.has(key)) continue
    if (!ASSET_KEY.test(key) || (isAssets(doc.assets) && Object.hasOwn(doc.assets, key))) continue
    const got = dataUrlBytes(url)
    if (!got || await assetKeyOf(got.bytes) !== key) continue
    putAsset(doc, key, url as string)
    n++
  }
  return n
}

/** Every asset key named anywhere in `v` but the assets map itself: any
 *  string, at any depth, so a field a later build adds still holds its
 *  picture. */
export function assetRefs(v: unknown, out = new Set<string>()): Set<string> {
  const walk = (x: unknown, depth: number): void => {
    if (typeof x === 'string') { if (x.length >= 71) for (const m of x.matchAll(ASSET_KEY_G)) out.add(m[0]); return }
    if (!x || typeof x !== 'object' || depth > 64) return
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return }
    for (const [k, y] of Object.entries(x)) if (!(depth === 0 && k === 'assets')) walk(y, depth + 1)
  }
  walk(v, 0)
  return out
}

/** Keys in text (an undo step's JSON), added to `out`. */
export function keysIn(text: string, out = new Set<string>()): Set<string> {
  for (const m of text.matchAll(ASSET_KEY_G)) out.add(m[0])
  return out
}

/**
 * The drawing as a FILE holds it: without the pictures nothing in it names. The open drawing
 * keeps them, so undo, here or by somebody else in the session, still finds them, and the
 * next save writes them again. A name anywhere counts, at any depth, also in a field or an
 * asset this build does not know. The sync state is no mention: it may still hold the last
 * values of an item that was deleted. A picture that is only referred to (`blobs`, its bytes
 * are on their way) goes by the same rule.
 */
export function withoutUnusedPictures<T extends WithAssets>(doc: T): T {
  // a newer build's drawing may name them in a way this one does not know
  if (frozenBy(doc as unknown as { version: number; router: number })) return doc
  const { assets, blobs, collab: _c, ...rest } = doc as WithAssets
  const texts = isAssets(assets) ? Object.values(assets).filter((v) => typeof v !== 'string' || !v.startsWith('data:')) : []
  const used = keysIn(JSON.stringify([rest, texts]))
  const out: Record<string, unknown> = { ...doc }
  let less = false
  for (const [field, map] of [['assets', assets], ['blobs', blobs]] as const) {
    if (!isAssets(map)) continue
    const all = Object.entries(map), kept = all.filter(([k]) => !ASSET_KEY.test(k) || used.has(k))
    if (kept.length === all.length) continue
    less = true
    if (kept.length) out[field] = Object.fromEntries(kept)
    else delete out[field]
  }
  return less ? out as T : doc
}

/** What the pictures in a drawing weigh, in bytes, near enough. */
export function assetsWeight(doc: WithAssets): number {
  let n = 0
  if (isAssets(doc.assets)) for (const v of Object.values(doc.assets)) if (typeof v === 'string') n += Math.floor(v.length * 0.75)
  return n
}

/**
 * The load-time check for pictures (parseDoc calls it). `assets` that is not
 * an object is removed; an entry that is not a string is removed. An entry
 * that is a string is KEPT even when this build would not draw it: a later
 * build may keep other things there. An image item whose `src` is not a key
 * loses its `src` and is drawn as an empty picture. Repairs are reported.
 */
export function cleanAssets(doc: WithAssets, repaired: string[]): void {
  if (doc.assets === undefined) return
  if (!isAssets(doc.assets)) { delete doc.assets; repaired.push('assets'); return }
  for (const [k, v] of Object.entries(doc.assets)) {
    if (typeof v !== 'string' || !decodable(v)) { delete doc.assets[k]; repaired.push(`asset ${k.slice(0, 80)}`) }
  }
}

/**
 * A `data:` value that cannot be decoded is damage, never a later build's
 * value: no build can read it. It is removed, because the sync session hands
 * every `data:` asset to the kernel's blob offload, which decodes it (atob, or
 * decodeURIComponent for a plain one) and would throw on it. Any other string
 * is left alone.
 */
function decodable(v: string): boolean {
  if (!v.startsWith('data:')) return true
  const m = /^data:[^;,]*(;base64)?,/.exec(v)
  if (!m) return false
  const body = v.slice(m[0].length)
  try {
    if (m[1]) atob(body)
    else decodeURIComponent(body)
    return true
  } catch { return false }
}

export function cleanImageItem(it: { kind: string; src?: unknown }, where: string, repaired: string[]): void {
  if (it.kind !== 'image' || it.src === undefined) return
  if (typeof it.src !== 'string' || !ASSET_KEY.test(it.src)) { delete it.src; repaired.push(`image ${where} source`) }
}

// ──────────────────────────────────────────────────────────── geometry

export interface Size { w: number; h: number }

/** A picture's size on the canvas: its own, with its longest side at most
 *  PLACE_SIDE, never under 8 px. */
export function placeSize(w: number, h: number, side = PLACE_SIDE): Size {
  if (!(w > 0) || !(h > 0)) return { w: 320, h: 240 }
  const k = Math.min(1, side / Math.max(w, h))
  return { w: Math.max(8, Math.round(w * k)), h: Math.max(8, Math.round(h * k)) }
}

/**
 * Where a picture's caption may paint, in page coordinates: the band `depth`
 * deep under the picture, in its own coordinates, turned with it. The canvas
 * indexes it so the caption of a turned picture is found where it is drawn.
 */
export function captionBounds(s: { x: number; y: number; w: number; h: number; rot?: number }, depth: number): { x: number; y: number; w: number; h: number } {
  const r = ((s.rot ?? 0) * Math.PI) / 180
  const c = Math.cos(r), n = Math.sin(r)
  const cx = s.w / 2, cy = s.h / 2
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [u, v] of [[0, s.h], [s.w, s.h], [0, s.h + depth], [s.w, s.h + depth]]) {
    const x = s.x + cx + (u - cx) * c - (v - cy) * n
    const y = s.y + cy + (u - cx) * n + (v - cy) * c
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Boxes for pictures placed in a row centred on (cx, cy), `gap` apart. */
export function rowOf(sizes: Size[], cx: number, cy: number, gap = 24): Array<{ x: number; y: number; w: number; h: number }> {
  const total = sizes.reduce((s, z) => s + z.w, 0) + gap * Math.max(0, sizes.length - 1)
  let x = Math.round(cx - total / 2)
  return sizes.map((z) => {
    const b = { x, y: Math.round(cy - z.h / 2), w: z.w, h: z.h }
    x += z.w + gap
    return b
  })
}

/**
 * A resize that keeps the shape's proportions, in its own (unturned)
 * coordinates. `orig` is the box the drag started from, `dir` the handle, and
 * x0…y1 the box the free resize would give. A corner follows whichever side
 * moved further and keeps the opposite corner; a side keeps the middle of the
 * sides next to it.
 */
export function lockAspect(orig: { x: number; y: number; w: number; h: number }, dir: string, x0: number, y0: number, x1: number, y1: number, least = 8): { x0: number; y0: number; x1: number; y1: number } {
  const ratio = orig.w / orig.h
  if (!(ratio > 0) || !Number.isFinite(ratio)) return { x0, y0, x1, y1 }
  let w = x1 - x0, h = y1 - y0
  const horiz = dir.includes('e') || dir.includes('w')
  const vert = dir.includes('n') || dir.includes('s')
  if (horiz && vert) { if (w / orig.w >= h / orig.h) h = w / ratio; else w = h * ratio }
  else if (horiz) h = w / ratio
  else w = h * ratio
  if (w < least || h < least) { const k = least / Math.min(w, h); w *= k; h *= k }
  const r2 = (v: number): number => Math.round(v * 100) / 100
  w = r2(w); h = r2(h)
  const cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2
  const nx0 = dir.includes('w') ? x1 - w : dir.includes('e') ? x0 : r2(cx - w / 2)
  const ny0 = dir.includes('n') ? y1 - h : dir.includes('s') ? y0 : r2(cy - h / 2)
  return { x0: nx0, y0: ny0, x1: nx0 + w, y1: ny0 + h }
}
