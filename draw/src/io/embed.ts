// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A drawing carried inside a picture of it: the PNG and SVG an export makes
// hold the exported items, so opening, dropping or pasting the picture brings
// them back as shapes and connectors. Excalidraw's trick, kept in the file.
//
// Pure functions, no DOM: the rig (scripts/test-draw-embed.ts) runs all of it
// in Node.
//
//   - PNG: one iTXt chunk, keyword `bento/draw`, inserted before IEND with its
//     CRC. Its text is zlib-compressed when CompressionStream exists (flag 1),
//     plain otherwise (flag 0); a reader takes both, and a tEXt chunk too.
//   - SVG: one <metadata> element whose only child, <bento:scene>, holds the
//     JSON as XML-escaped ASCII. Every character outside printable ASCII is a
//     JSON \u escape and every `&`, `<`, `>`, `"` and `'` an entity, so no
//     label can end the element, open a CDATA section or start a tag.
//
// The payload is a whole bento/draw document of one page (`sceneDoc`). It is
// read back like a file: SOMEBODY ELSE'S DATA, cleaned by parseDoc, refused
// whole when it is too big, and never trusted to be what it says.

import { FORMAT, isEdge, parseDoc, frozenBy, type DrawDoc, type Item, type Page } from '../model.ts'
import { esc } from '../svg.ts'
import { unescapeXml } from './xml.ts'

/** The PNG chunk keyword, and the name the SVG element is known by. */
export const SCENE_KEY = 'bento/draw'
/** The namespace of the SVG element that holds the drawing. */
export const SCENE_NS = 'https://bento.page/ns/draw'
/** Largest picture file read for a drawing. */
export const MAX_PICTURE = 64 * 1024 * 1024
/** Largest drawing text a picture may hold, once inflated (bytes). */
export const MAX_SCENE = 32 * 1024 * 1024
/** Most items brought back from one picture. */
export const MAX_ITEMS = 50_000
/** What the decompressor is handed at a time (see io/drawio.ts INFLATE_STEP). */
const STEP = 4096

// ────────────────────────────────────────────────────────────── the scene

/**
 * The document a picture carries: the drawing's format, version and connector
 * rules, and ONE page holding the exported items. No docId: a picture posted
 * somewhere must not carry the identity of the file it came from.
 */
export function sceneDoc(doc: DrawDoc, page: Page, ids?: ReadonlySet<string>): Record<string, unknown> {
  const shapes = page.shapes.filter((s) => !ids || ids.has(s.id))
  return {
    format: FORMAT, version: doc.version, router: doc.router, title: doc.title,
    pages: [{ id: page.id, name: page.name, shapes }],
  }
}

/** JSON as printable ASCII: everything else becomes a \u escape, which JSON
 *  reads back as the same string. Lone surrogates and U+FFFE survive too. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

export type SceneResult =
  | { ok: true; items: Item[]; router: number; repaired: number }
  | { ok: false; why: 'none' | 'damaged' | 'too-big' | 'newer' | 'empty' }

/**
 * The items a picture's drawing text holds, cleaned exactly as an opened file
 * is. Refused whole: unreadable, not a drawing, from a newer build, or too
 * many items. Ids are the file's; the caller mints fresh ones as a paste does.
 */
export function sceneItems(json: string): SceneResult {
  if (json.length > MAX_SCENE) return { ok: false, why: 'too-big' }
  const parsed = parseDoc(json)
  if (!parsed.ok) return { ok: false, why: parsed.err === 'empty' ? 'empty' : 'damaged' }
  if (parsed.frozen || frozenBy(parsed.doc)) return { ok: false, why: 'newer' }
  const items = parsed.doc.pages.flatMap((p) => p.shapes)
  if (items.length > MAX_ITEMS) return { ok: false, why: 'too-big' }
  if (!items.length) return { ok: false, why: 'empty' }
  // what the reader repaired, less the docId a picture never carries
  const repaired = parsed.repaired.filter((r) => r !== 'docId').length
  return { ok: true, items, router: parsed.doc.router, repaired }
}

/** How many of `items` are connectors with both ends glued to items present. */
export function gluedEdges(items: readonly Item[]): number {
  const ids = new Set(items.map((i) => i.id))
  return items.filter((i) => isEdge(i) && !!i.from.el && !!i.to.el && ids.has(i.from.el) && ids.has(i.to.el)).length
}

// ──────────────────────────────────────────────────────────────────── PNG

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export const isPng = (b: Uint8Array): boolean => b.length >= 8 && SIG.every((x, i) => b[i] === x)

let TABLE: Uint32Array | null = null

/** CRC-32 as PNG defines it (ISO 3309, the zlib one). */
export function crc32(b: Uint8Array, from = 0, to = b.length): number {
  if (!TABLE) {
    TABLE = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      TABLE[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = from; i < to; i++) c = TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface Chunk { type: string; at: number; size: number; data: Uint8Array; crcOk: boolean }

/** The chunks of a PNG, in order, or null when it is not a well-formed one:
 *  a length past the end, or no IEND. */
export function pngChunks(b: Uint8Array): Chunk[] | null {
  if (!isPng(b)) return null
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const out: Chunk[] = []
  for (let at = 8; at + 12 <= b.length;) {
    const size = view.getUint32(at)
    const end = at + 12 + size
    if (size > 0x7fffffff || end > b.length) return null
    const type = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7])
    if (!/^[A-Za-z]{4}$/.test(type)) return null
    const crcOk = crc32(b, at + 4, at + 8 + size) === view.getUint32(at + 8 + size)
    out.push({ type, at, size, data: b.subarray(at + 8, at + 8 + size), crcOk })
    at = end
    if (type === 'IEND') return out
  }
  return null
}

/** One chunk, length and CRC included. */
export function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length))
  return out
}

const latin1 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)

/** An iTXt chunk's data: keyword, then the compression flag and method, an
 *  empty language tag and translated keyword, then the text bytes. */
export function itxt(keyword: string, text: Uint8Array, compressed: boolean): Uint8Array {
  const head = latin1(keyword)
  const out = new Uint8Array(head.length + 5 + text.length)
  out.set(head, 0)
  // [nul, flag, method 0 (zlib), language nul, translated nul]
  out.set([0, compressed ? 1 : 0, 0, 0, 0], head.length)
  out.set(text, head.length + 5)
  return out
}

/** A pHYs chunk's data: `scale` times 72 dots an inch, so a 2x picture is
 *  placed at the size it was drawn by an app that reads it. */
export function phys(scale: number): Uint8Array {
  const ppm = Math.max(1, Math.round((72 / 0.0254) * scale))
  const out = new Uint8Array(9)
  const view = new DataView(out.buffer)
  view.setUint32(0, ppm)
  view.setUint32(4, ppm)
  out[8] = 1 // the unit is the metre
  return out
}

/**
 * The PNG with `add` chunks put before IEND (or, for pHYs, before the first
 * IDAT, where the format requires it). A chunk of the same type and keyword
 * already there is dropped first, so exporting an export does not stack two.
 * Returns null when `png` is not a well-formed PNG.
 */
export function pngWith(png: Uint8Array, add: Array<{ type: string; data: Uint8Array }>): Uint8Array | null {
  const chunks = pngChunks(png)
  if (!chunks) return null
  const keyOf = (type: string, data: Uint8Array): string => {
    if (type !== 'iTXt' && type !== 'tEXt' && type !== 'zTXt') return type
    const nul = data.subarray(0, 80).indexOf(0)
    return `${type}:${String.fromCharCode(...data.subarray(0, nul < 0 ? Math.min(80, data.length) : nul))}`
  }
  const replaced = new Set(add.map((a) => keyOf(a.type, a.data)))
  const parts: Uint8Array[] = [png.subarray(0, 8)]
  let physDone = !add.some((a) => a.type === 'pHYs')
  for (const c of chunks) {
    if (replaced.has(keyOf(c.type, c.data))) continue
    if (c.type === 'IDAT' && !physDone) {
      for (const a of add) if (a.type === 'pHYs') parts.push(chunk(a.type, a.data))
      physDone = true
    }
    if (c.type === 'IEND') for (const a of add) if (a.type !== 'pHYs') parts.push(chunk(a.type, a.data))
    parts.push(png.subarray(c.at, c.at + 12 + c.size))
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** The text of the first chunk keyed `keyword` (iTXt or tEXt), with whether
 *  it is compressed; null when there is none. A chunk whose CRC is wrong is
 *  damaged and is not read. */
export function pngText(png: Uint8Array, keyword = SCENE_KEY): { bytes: Uint8Array; compressed: boolean } | 'damaged' | null {
  const chunks = pngChunks(png)
  if (!chunks) return isPng(png) ? 'damaged' : null
  for (const c of chunks) {
    if (c.type !== 'iTXt' && c.type !== 'tEXt') continue
    // a keyword is 1 to 79 bytes: a longer run is not one, and is never
    // spread into an argument list (a megabyte of it would throw)
    const nul = c.data.subarray(0, 80).indexOf(0)
    if (nul < 1 || String.fromCharCode(...c.data.subarray(0, nul)) !== keyword) continue
    if (!c.crcOk) return 'damaged'
    if (c.type === 'tEXt') return { bytes: c.data.subarray(nul + 1), compressed: false }
    const flag = c.data[nul + 1], method = c.data[nul + 2]
    if ((flag !== 0 && flag !== 1) || method !== 0) return 'damaged'
    // skip the language tag and the translated keyword
    const lang = c.data.indexOf(0, nul + 3)
    const tr = lang < 0 ? -1 : c.data.indexOf(0, lang + 1)
    if (tr < 0) return 'damaged'
    return { bytes: c.data.subarray(tr + 1), compressed: flag === 1 }
  }
  return null
}

/** zlib deflate, through the platform's CompressionStream; null where there
 *  is none, and the text is then stored plain. */
export async function deflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null
  const out = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()
  return new Uint8Array(out)
}

/** Inflate zlib data, stopping the moment more than `limit` bytes have come
 *  out: a few kilobytes can inflate to gigabytes. Input is handed over a
 *  little at a time, only as output is read. */
export async function inflate(bytes: Uint8Array, limit = MAX_SCENE): Promise<Uint8Array | 'too-big' | 'damaged'> {
  if (typeof DecompressionStream !== 'function') return 'damaged'
  let at = 0
  const source = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= bytes.length) { c.close(); return }
      c.enqueue(bytes.slice(at, at + STEP))
      at += STEP
    },
  }, { highWaterMark: 0 })
  const reader = source.pipeThrough(new DecompressionStream('deflate') as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const parts: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > limit) { void reader.cancel().catch(() => {}); return 'too-big' }
      parts.push(value)
    }
  } catch {
    void reader.cancel().catch(() => {})
    return 'damaged'
  }
  const out = new Uint8Array(total)
  let k = 0
  for (const p of parts) { out.set(p, k); k += p.length }
  return out
}

/** The PNG with the drawing text in it, compressed where the platform can. */
export async function pngWithScene(png: Uint8Array, json: string, scale = 1): Promise<Uint8Array | null> {
  const raw = new TextEncoder().encode(json)
  const packed = await deflate(raw)
  const add = [{ type: 'iTXt', data: itxt(SCENE_KEY, packed ?? raw, !!packed) }]
  if (scale !== 1 && Number.isFinite(scale) && scale > 0) add.unshift({ type: 'pHYs', data: phys(scale) })
  return pngWith(png, add)
}

// ──────────────────────────────────────────────────────────────────── SVG

const OPEN = `<metadata><bento:scene xmlns:bento="${SCENE_NS}">`
const CLOSE = '</bento:scene></metadata>'

/** The SVG document with the drawing text in a <metadata> element, last
 *  inside the root. `svg` is one pageSvg made, ending in </svg>. */
export function svgWithScene(svg: string, json: string): string {
  const end = svg.lastIndexOf('</svg>')
  if (end < 0) return svg
  // esc() leaves only entities and printable ASCII: no `<` can be written
  return `${svg.slice(0, end)}${OPEN}${esc(json)}${CLOSE}${svg.slice(end)}`
}

/** The drawing text an SVG carries, or null. Only the exact element this file
 *  writes counts, and its content must be plain text (no tags, no CDATA). */
export function svgScene(text: string): string | null {
  const at = text.indexOf(OPEN)
  if (at < 0) return null
  const from = at + OPEN.length
  const to = text.indexOf(CLOSE, from)
  if (to < 0) return null
  const body = text.slice(from, to)
  if (body.includes('<')) return null
  return unescapeXml(body)
}

// ─────────────────────────────────────────────────────────────── a picture

export type PictureScene = { json: string } | { why: 'none' | 'damaged' | 'too-big' | 'not-picture' }

/** Does this text look like an SVG document (a paste of one, or a file)? */
export const looksSvg = (s: string): boolean => /^\s*(?:\uFEFF)?(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(s.slice(0, 4096))

/** The drawing text a picture file carries: a PNG's chunk or an SVG's
 *  metadata. `not-picture` for anything else; `none` for a picture without. */
export async function pictureScene(bytes: Uint8Array): Promise<PictureScene> {
  if (bytes.length > MAX_PICTURE) return { why: 'too-big' }
  if (isPng(bytes)) {
    const got = pngText(bytes)
    if (got === null) return { why: 'none' }
    if (got === 'damaged') return { why: 'damaged' }
    if (!got.compressed) {
      if (got.bytes.length > MAX_SCENE) return { why: 'too-big' }
      return { json: new TextDecoder().decode(got.bytes) }
    }
    const raw = await inflate(got.bytes)
    if (typeof raw === 'string') return { why: raw }
    return { json: new TextDecoder().decode(raw) }
  }
  const text = new TextDecoder().decode(bytes)
  if (!looksSvg(text)) return { why: 'not-picture' }
  const json = svgScene(text)
  return json === null ? { why: 'none' } : { json }
}

// ───────────────────────────────────────────────────────────── pixel size

/** Longest side of a picture an export makes, px. */
export const MAX_SIDE = 16384
/** Most pixels in a picture an export makes: 32 M, 128 MB of canvas. */
export const MAX_PIXELS = 32 * 1024 * 1024

/**
 * The pixel size of a `w` by `h` picture at `asked` times, kept inside
 * MAX_SIDE and MAX_PIXELS: when it would not fit, the scale goes down until
 * it does, and `scale` says what was used.
 */
export function pixelSize(w: number, h: number, asked: number): { width: number; height: number; scale: number } {
  const bw = Math.max(1, Number.isFinite(w) ? w : 1), bh = Math.max(1, Number.isFinite(h) ? h : 1)
  const want = Number.isFinite(asked) && asked > 0 ? Math.min(asked, 8) : 1
  const fit = Math.min(MAX_SIDE / bw, MAX_SIDE / bh, Math.sqrt(MAX_PIXELS / (bw * bh)))
  if (fit >= want) return { width: Math.max(1, Math.round(bw * want)), height: Math.max(1, Math.round(bh * want)), scale: want }
  // floor, so neither limit is passed by rounding
  return { width: Math.max(1, Math.floor(bw * fit)), height: Math.max(1, Math.floor(bh * fit)), scale: fit }
}
