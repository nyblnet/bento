// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pictures coming in: a paste, a drop or a file chosen from the menu. Reads
// the file, makes it no bigger than it needs to be, and adds it as one undo
// step. What is kept, and what is trusted, is images.ts.
//
// EVERY FILE IS HOSTILE. Its bytes, not its name or its stated type, say what
// it is (images.ts sniff). A raster is decoded by the browser's image decoder
// and nothing else. An SVG is a document that can carry script and addresses:
// it is parsed inert, cleaned by the kernel's allowlist sanitizer
// (kernel/src/svgsafe.ts, read-only here), drawn through an <img> (which runs
// no script and fetches nothing) onto a canvas, and kept as the PNG that
// comes out. The markup itself is never kept and never reaches the page.

import { cleanSvgElement } from '../../kernel/src/svgsafe.ts'
import type { Store } from './store.ts'
import type { Shape } from './model.ts'
import { uid } from './model.ts'
import {
  ASSETS_WARN, MAX_ASSET_BYTES, MAX_SIDE, REENCODE_OVER, assetKeyOf, assetsWeight, dataUrlBytes, isImageDataUrl,
  mayMove, placeSize, putAsset, rowOf, sniff, toDataUrl, type ImageMime,
} from './images.ts'
import { t } from './i18n.ts'

/** Past this a file is not even read. */
const MAX_INPUT = 64 * 1024 * 1024
/** The most SVG text read, and the most files one paste or drop adds. */
const MAX_SVG_TEXT = 4 * 1024 * 1024
const MAX_FILES = 24

/** Why a file was not added: not a picture, too large, or unreadable. */
export type Refusal = 'type' | 'big' | 'read'

export type Prepared =
  | { ok: true; url: string; key: string; w: number; h: number; scaled: boolean }
  | { ok: false; why: Refusal }

const canvasBlob = (c: HTMLCanvasElement, type: string, q?: number): Promise<Blob | null> =>
  new Promise((res) => { try { c.toBlob(res, type, q) } catch { res(null) } })

const bytesOf = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer())

/** Is this the start of an SVG document? Text that opens with an XML
 *  declaration, a comment or a doctype before `<svg`. */
function looksSvg(head: Uint8Array): boolean {
  const s = new TextDecoder().decode(head).replace(/^\uFEFF/, '').trimStart()
  return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)
}

/** An SVG made safe and turned into a PNG, or null. */
async function rasterizeSvg(text: string): Promise<Blob | null> {
  if (text.length > MAX_SVG_TEXT) return null
  // an internal subset can define entities that expand without end
  if (/<!DOCTYPE[^>]*\[/i.test(text)) return null
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || doc.getElementsByTagName('parsererror').length) return null
  // the strictest the kernel offers: no <style>, no style, no data-*, no
  // address of any kind, no scheme or url() hidden in a value
  if (!cleanSvgElement(root, { scopeStyle: null, remoteHref: false, strictValues: true, dataAttrs: false })) return null
  // its size: width and height in px, else the viewBox, else a square
  const len = (v: string | null): number => { const m = v && /^\s*([0-9]*\.?[0-9]+)\s*(px)?\s*$/.exec(v); return m ? Number(m[1]) : 0 }
  let w = len(root.getAttribute('width')), h = len(root.getAttribute('height'))
  const vb = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  if ((!w || !h) && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    if (w) h = (w * vb[3]) / vb[2]
    else if (h) w = (h * vb[2]) / vb[3]
    else { w = vb[2]; h = vb[3] }
  }
  if (!(w > 0) || !(h > 0)) { w = 512; h = 512 }
  // drawn sharp: small icons are drawn at least 1,024 px across, never past the cap
  const k = Math.min(MAX_SIDE / Math.max(w, h), Math.max(1, 1024 / Math.max(w, h)))
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k))
  if (vb.length !== 4 || !vb.every(Number.isFinite)) root.setAttribute('viewBox', `0 0 ${w} ${h}`)
  root.setAttribute('width', String(W))
  root.setAttribute('height', String(H))
  const xml = new XMLSerializer().serializeToString(root)
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, W, H)
    return await canvasBlob(c, 'image/png')
  } catch { return null } finally { URL.revokeObjectURL(url) }
}

/**
 * A file read and made ready to keep: the type its bytes say, no longer than
 * MAX_SIDE on either side, re-encoded when it is large and that makes it
 * smaller, and its key. A picture already small enough is kept byte for
 * byte, which keeps an animated GIF moving and a screenshot exact.
 */
export async function prepareImage(file: Blob): Promise<Prepared> {
  if (file.size > MAX_INPUT) return { ok: false, why: 'big' }
  let src: Blob = file
  let head = await bytesOf(file.slice(0, 1024))
  let mime = sniff(head)
  let fromSvg = false
  if (!mime) {
    if (!looksSvg(head)) return { ok: false, why: 'type' }
    const png = await rasterizeSvg(await file.text())
    if (!png) return { ok: false, why: 'read' }
    src = png
    head = await bytesOf(png.slice(0, 64))
    mime = sniff(head)
    fromSvg = true
    if (mime !== 'image/png') return { ok: false, why: 'read' }
  }
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(src) } catch { return { ok: false, why: 'read' } }
  const nw = bmp.width, nh = bmp.height
  if (!(nw > 0) || !(nh > 0)) { bmp.close(); return { ok: false, why: 'read' } }
  const scale = Math.min(1, MAX_SIDE / Math.max(nw, nh))
  let out: { mime: ImageMime; bytes: Uint8Array } = { mime, bytes: await bytesOf(src) }
  let w = nw, h = nh
  // a moving picture (a GIF, an animated PNG or WebP) would keep only its
  // first frame: it is re-encoded only when it must be, too long or too heavy
  const still = !mayMove(out.bytes, mime)
  if (scale < 1 || (out.bytes.length > REENCODE_OVER && (still || out.bytes.length > MAX_ASSET_BYTES))) {
    w = Math.max(1, Math.round(nw * scale))
    h = Math.max(1, Math.round(nh * scale))
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    if (ctx) {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bmp, 0, 0, w, h)
      // a lossless picture (a screenshot, a diagram) stays lossless while
      // that is affordable; a photo, or one that would be too large, becomes
      // a WebP (or a JPEG where the browser cannot write WebP)
      const lossless = mime === 'image/png' || mime === 'image/gif'
      const tries: Array<[string, number | undefined]> = lossless ? [['image/png', undefined], ['image/webp', 0.85]] : [['image/webp', 0.85], ['image/jpeg', 0.85]]
      let best: { mime: ImageMime; bytes: Uint8Array } | null = null
      for (const [type, q] of tries) {
        const b = await canvasBlob(c, type, q)
        if (!b) continue
        const bytes = await bytesOf(b)
        const m = sniff(bytes)
        if (!m) continue
        if (!best || bytes.length < best.bytes.length) best = { mime: m, bytes }
        // a PNG that is small enough wins: it keeps every pixel
        if (lossless && m === 'image/png' && bytes.length <= 2 * REENCODE_OVER) break
      }
      // never larger than what came in, unless it had to be made smaller
      if (best && (scale < 1 || best.bytes.length < out.bytes.length)) out = best
      else { w = nw; h = nh }
    } else { w = nw; h = nh }
  }
  bmp.close()
  if (out.bytes.length > MAX_ASSET_BYTES || (scale < 1 && w === nw)) return { ok: false, why: 'big' }
  const url = toDataUrl(out.mime, out.bytes)
  if (!isImageDataUrl(url)) return { ok: false, why: 'read' }
  return { ok: true, url, key: await assetKeyOf(out.bytes), w, h, scaled: scale < 1 && !fromSvg }
}

/** Is this a file a person would call a picture? By its stated type or its
 *  name; what it really is, its bytes decide later. */
export const isPictureFile = (f: File): boolean =>
  /^image\//i.test(f.type) || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)

export interface Inserted { ids: string[]; refused: Refusal[]; scaled: number }

/**
 * Add pictures centred on a page point (or on the point `at` gives for the
 * row's width and height), in a row: one undo step for all of
 * them, and they are selected. What could not be added is counted, never
 * dropped silently; `say` is how the person is told. Reading takes a while,
 * so a gesture may have started meanwhile: `settle` ends it (the canvas puts
 * it back) just before the step, which would otherwise take in its half-done
 * state.
 */
export async function insertImages(store: Store, files: Blob[], at: { x: number; y: number } | ((w: number, h: number) => { x: number; y: number }), say: (msg: string) => void, settle?: () => void): Promise<Inserted> {
  const res: Inserted = { ids: [], refused: [], scaled: 0 }
  if (store.readOnly) return res
  const ready: Array<Extract<Prepared, { ok: true }>> = []
  for (const f of files.slice(0, MAX_FILES)) {
    let p: Prepared
    try { p = await prepareImage(f) } catch { p = { ok: false, why: 'read' } }
    if (p.ok === false) res.refused.push(p.why)
    else ready.push(p)
  }
  if (ready.length && !store.readOnly) {
    const sizes = ready.map((p) => placeSize(p.w, p.h))
    // a place may depend on the row's size (Canvas.placeFor finds room for it)
    const row = rowOf(sizes, 0, 0)
    const c = typeof at === 'function'
      ? at(row[row.length - 1].x + row[row.length - 1].w - row[0].x, Math.max(...row.map((b) => b.h)))
      : at
    const boxes = rowOf(sizes, c.x, c.y)
    settle?.()
    const page = store.page
    store.change(() => {
      ready.forEach((p, i) => {
        putAsset(store.doc, p.key, p.url)
        const s: Shape = { id: uid('s'), kind: 'image', src: p.key, ...boxes[i] }
        page.shapes.push(s)
        res.ids.push(s.id)
      })
    })
    store.select(res.ids)
    res.scaled = ready.filter((p) => p.scaled).length
  }
  const lines: string[] = []
  if (res.refused.includes('type')) lines.push(t('That file is not a picture bento/draw can add. PNG, JPEG, WebP, GIF and SVG work.'))
  if (res.refused.includes('big')) lines.push(t('That picture is too large to add, even made smaller. Nothing was changed.'))
  if (res.refused.includes('read')) lines.push(t('That picture could not be read. Nothing was changed.'))
  if (res.scaled) lines.push(t('A large picture was made smaller, to {px} px on its longest side.', { px: String(MAX_SIDE) }))
  const weight = assetsWeight(store.doc)
  if (ready.length && weight > ASSETS_WARN) {
    lines.push(t('The pictures in this drawing now take {size} MB. A file this large is slow to open and to send.', { size: (weight / 1048576).toFixed(1) }))
  }
  if (lines.length) say(lines.join(' '))
  return res
}

/**
 * The canvas's pictures, as `blob:` URLs: a short string to put in the
 * markup, so moving a picture does not re-parse megabytes of base64, and the
 * browser decodes each picture once. Minted only from a value that passed the
 * strict check, and kept for as long as the page is open: a key's bytes never
 * change (a value that differs from the one minted from is minted again).
 */
export class AssetUrls {
  private made = new Map<string, { v: string; url: string }>()
  constructor(private assets: () => Record<string, string> | undefined) {}

  href = (key: string): string | undefined => {
    const a = this.assets()
    if (!a || !Object.hasOwn(a, key)) return undefined
    const v = a[key]
    const had = this.made.get(key)
    if (had && had.v === v) return had.url
    const got = dataUrlBytes(v)
    if (!got) return undefined
    if (had) URL.revokeObjectURL(had.url)
    const url = URL.createObjectURL(new Blob([got.bytes as Uint8Array<ArrayBuffer>], { type: got.mime }))
    this.made.set(key, { v, url })
    return url
  }
}
