// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Pictures of a drawing, and drawings back out of pictures.
//
// A PNG is the SVG export (svg.ts, the one renderer) drawn into a canvas at
// 1x, 2x or 3x, so it looks exactly as the page does: the same outlines, the
// same system font the canvas measures with. Nothing is fetched: an <img> of
// an SVG cannot load anything, and the SVG has no address in it to load.
//
// A picture is only a picture unless the person asks for more. The dialog can
// put the items it shows inside it (io/embed.ts), and then whoever gets it can
// open and edit them, text hidden behind other shapes included. So that is off
// each time the dialog opens, is never remembered, and no route that skips
// the dialog (the menu's exports and copies) does it at all.
//
// Opening, dropping or pasting a picture that does carry a drawing adds its
// items back as a paste: fresh ids, connectors
// kept glued among themselves, one undo step. What a picture carries is read
// like any file, as somebody else's data.
//
// The reader's scale and background are kept by this browser, never in the
// file.

import './exportimage.css'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { fileBase as withoutExtension, suggestedFileName } from '../../kernel/src/save.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { t } from './i18n.ts'
import { isEdge } from './model.ts'
import type { Canvas } from './canvas.ts'
import type { Store } from './store.ts'
import {
  MAX_PICTURE, asciiJson, looksSvg, pictureScene, pixelSize, pngWithScene, sceneDoc, sceneItems, svgScene, svgWithScene,
} from './io/embed.ts'

export interface PngOpts {
  /** 1, 2 or 3 (any number from 0.1 to 8 is taken); absent = the reader's last choice */
  scale?: number
  /** nothing behind the drawing; absent = the reader's last choice */
  transparent?: boolean
  /** only the selection (with what is in a selected frame); absent = the page */
  selectionOnly?: boolean
  /** carry the items in the file; absent = NO, always */
  embed?: boolean
}

export interface Picture {
  blob: Blob
  width: number
  height: number
  /** the scale used: below the one asked for when the picture was too large */
  scale: number
  asked: number
}

export interface Added { items: number; glued: number }

/** What this browser remembers. Never whether to include the drawing. */
interface Choice { scale: number; transparent: boolean }
const CHOICE_KEY = 'bento-draw-export'
const SCALES = [1, 2, 3]

/** An exported picture's name before its extension, by the save's own rule
 *  (kernel suggestedFileName: the title with underscores for anything but
 *  letters, digits and hyphens; the app's name while the drawing is
 *  encrypted), so "Q3 plan" saves as Q3_plan.bento.html, Q3_plan.png and
 *  Q3_plan.svg alike. */
export const fileBase = (doc: { docId: string; title: string }): string => withoutExtension(suggestedFileName(doc))

/** The root's width and height set to the pixel size, so every engine draws
 *  the vector picture at that size rather than enlarging a small bitmap. */
function sized(svg: string, w: number, h: number): string {
  const end = svg.indexOf('>')
  return svg.slice(0, end).replace(/ width="[^"]*" height="[^"]*"/, ` width="${w}" height="${h}"`) + svg.slice(end)
}

function boxOf(svg: string): { w: number; h: number } {
  const m = /viewBox="[-\d.e]+ [-\d.e]+ ([\d.e]+) ([\d.e]+)"/.exec(svg.slice(0, svg.indexOf('>')))
  return { w: m ? Number(m[1]) : 1, h: m ? Number(m[2]) : 1 }
}

const svgUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

async function decode(svg: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = svgUrl(svg)
  await img.decode()
  return img
}

/** Draw `img` at `w` by `h` into a PNG; null when this browser could not
 *  make a canvas that large. */
async function raster(img: HTMLImageElement, w: number, h: number): Promise<Blob | null> {
  try {
    if (typeof OffscreenCanvas === 'function') {
      const c = new OffscreenCanvas(w, h)
      const g = c.getContext('2d')
      if (!g) return null
      g.drawImage(img, 0, 0, w, h)
      return await c.convertToBlob({ type: 'image/png' })
    }
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')
    if (!g) return null
    g.drawImage(img, 0, 0, w, h)
    return await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  } catch {
    return null
  }
}

export interface ImageExport {
  /** the page or the selection as a PNG */
  png(opts?: PngOpts): Promise<Picture>
  /** the page or the selection as an SVG document, with the drawing in it only when `embed` is true;
   *  `bg` as canvas.exportSvg takes it */
  svg(selectionOnly: boolean, embed?: boolean, bg?: string | null): string
  dialog(): void
  copyPng(): Promise<boolean>
  copySvg(): Promise<boolean>
  /** add what a PNG or SVG file carries to the open page; null when nothing was added (said in a toast) */
  addPicture(file: Blob): Promise<Added | null>
  /** the same for SVG text (a paste); null when nothing was added */
  addSvgText(text: string): Added | null
  /** does a picture file carry a drawing? (for the draw.io menu, which takes both) */
  carries(file: Blob): Promise<boolean>
  /** the file chooser for "Add from a picture…" */
  pick(): void
}

export function imageExport(ctx: {
  store: Store
  canvas: Canvas
  toast: (msg: string) => void
  copyText: (text: string, said: string) => Promise<void>
}): ImageExport {
  const { store, canvas, toast } = ctx

  const choice = (): Choice => {
    const c = lsJson<Partial<Choice>>(CHOICE_KEY, {})
    return {
      scale: SCALES.includes(c.scale as number) ? (c.scale as number) : 2,
      transparent: c.transparent === true,
    }
  }
  const remember = (c: Choice): void => { lsSetJson(CHOICE_KEY, { scale: c.scale, transparent: c.transparent }) }

  /** What a copy takes: the selection when there is one, else the page. */
  const copyScope = (): boolean => store.selection.size > 0

  function scene(selectionOnly: boolean): string {
    return asciiJson(sceneDoc(store.doc, store.page, canvas.exportIds(selectionOnly)))
  }

  function svg(selectionOnly: boolean, embed = false, bg?: string | null): string {
    const out = canvas.exportSvg(selectionOnly, bg)
    return embed ? svgWithScene(out, scene(selectionOnly)) : out
  }

  async function png(opts: PngOpts = {}): Promise<Picture> {
    const c = choice()
    const asked = typeof opts.scale === 'number' && Number.isFinite(opts.scale) ? Math.min(8, Math.max(0.1, opts.scale)) : c.scale
    const clear = opts.transparent ?? c.transparent
    const only = !!opts.selectionOnly && store.selection.size > 0
    const plain = canvas.exportSvg(only, clear ? null : canvas.paper())
    // what the picture shows, taken now: the selection, the page or the
    // drawing may change while it is drawn, and it must carry what it shows
    const carried = opts.embed === true ? scene(only) : null
    const box = boxOf(plain)
    let { width, height, scale } = pixelSize(box.w, box.h, asked)
    let blob: Blob | null = null
    // a browser may still refuse a canvas this large: halve until it does not
    for (let i = 0; i < 6 && !blob; i++) {
      if (i) ({ width, height, scale } = pixelSize(box.w, box.h, scale / 2))
      blob = await raster(await decode(sized(plain, width, height)), width, height)
    }
    if (!blob) throw new Error('bento/draw: this browser could not make the picture')
    if (carried !== null) {
      const bytes = await pngWithScene(new Uint8Array(await blob.arrayBuffer()), carried, scale)
      if (bytes) blob = new Blob([bytes as BlobPart], { type: 'image/png' })
    }
    return { blob, width, height, scale, asked }
  }

  function save(blob: Blob, name: string): void {
    const a = document.createElement('a')
    const url = URL.createObjectURL(blob)
    a.href = url
    a.download = name
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const reducedNote = (p: Picture): string =>
    t('Too large at {asked}×, so it was made at {w} × {h} px.', { asked: String(p.asked), w: String(p.width), h: String(p.height) })

  async function copyPng(opts: PngOpts = { selectionOnly: copyScope() }): Promise<boolean> {
    const clip = navigator.clipboard
    if (!clip?.write || typeof ClipboardItem !== 'function') {
      toast(t('This browser cannot copy pictures. Use Export PNG… instead.'))
      return false
    }
    // made inside the click, with the picture as a promise: Safari allows a
    // clipboard write only while the gesture is still being handled
    const made = png(opts)
    made.catch(() => {})
    try {
      await clip.write([new ClipboardItem({ 'image/png': made.then((p) => p.blob) })])
      const p = await made
      toast(p.scale < p.asked ? reducedNote(p) : t('Copied as PNG'))
      return true
    } catch {
      toast(t('This browser would not copy the picture. Use Export PNG… instead.'))
      return false
    }
  }

  async function copySvg(text = svg(copyScope())): Promise<boolean> {
    const clip = navigator.clipboard
    const svgOk = typeof ClipboardItem === 'function' && typeof (ClipboardItem as unknown as { supports?: (t: string) => boolean }).supports === 'function'
      && (ClipboardItem as unknown as { supports: (t: string) => boolean }).supports('image/svg+xml')
    if (clip?.write && svgOk) {
      try {
        await clip.write([new ClipboardItem({
          'image/svg+xml': new Blob([text], { type: 'image/svg+xml' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        })])
        toast(t('Copied as SVG'))
        return true
      } catch { /* the text alone, below */ }
    }
    await ctx.copyText(text, t('Copied as SVG'))
    return true
  }

  // ── the dialog
  function dialog(): void {
    const c = choice()
    // the page unless the reader picks the selection, each time: a picture
    // of one shape by surprise is worse than one click (nothing is kept)
    let only = false
    // off each time it opens, whatever was picked last: see the header
    let embed = false
    let type: 'png' | 'svg' = 'png'
    const body = el('div', 'd-form d-xp')
    const preview = el('div', 'd-xp-preview')
    const img = el('img')
    img.alt = ''
    preview.append(img)
    const size = el('p', 'd-hint d-xp-size')
    size.setAttribute('aria-live', 'polite')

    const seg = <T>(label: string, opts: Array<[T, string]>, now: () => T, set: (v: T) => void): HTMLElement => {
      const row = el('div', 'd-xp-row')
      const name = el('span', 'd-xp-label', label)
      const group = el('div', 'd-xp-seg')
      group.setAttribute('role', 'group')
      group.setAttribute('aria-label', label)
      const buttons: Array<[HTMLButtonElement, T]> = []
      for (const [v, text] of opts) {
        const b = el('button', '', text)
        b.type = 'button'
        b.addEventListener('click', () => { set(v); paint() })
        buttons.push([b, v])
        group.append(b)
      }
      row.append(name, group)
      paints.push(() => { for (const [b, v] of buttons) b.setAttribute('aria-pressed', String(v === now())) })
      return row
    }
    const check = (label: string, hint: string, now: () => boolean, set: (v: boolean) => void, off = false): HTMLElement => {
      const row = el('label', 'd-xp-check')
      const box = el('input')
      box.type = 'checkbox'
      box.disabled = off
      box.addEventListener('change', () => { set(box.checked); paint() })
      const words = el('span', '', label)
      if (hint) words.append(el('small', '', hint))
      row.append(box, words)
      paints.push(() => { box.checked = now() })
      return row
    }
    const scope = (): HTMLElement => {
      const n = store.selection.size
      const row = el('div', 'd-xp-row')
      const name = el('span', 'd-xp-label', t('Contents'))
      const group = el('div', 'd-xp-scope')
      group.setAttribute('role', 'radiogroup')
      group.setAttribute('aria-label', t('Contents'))
      const radio = (v: boolean, text: string, off: boolean): HTMLElement => {
        const label = el('label', 'd-xp-radio')
        const input = el('input')
        input.type = 'radio'
        input.name = 'd-xp-scope'
        input.value = v ? 'selection' : 'page'
        input.disabled = off
        input.addEventListener('change', () => { if (input.checked) { only = v; paint() } })
        label.append(input, el('span', '', text))
        paints.push(() => { input.checked = only === v })
        return label
      }
      group.append(
        radio(false, t('Whole page'), false),
        radio(true, n === 1 ? t('Selection (1 item)') : t('Selection ({n} items)', { n: String(n) }), n === 0),
      )
      row.append(name, group)
      return row
    }
    const paints: Array<() => void> = []
    let shown = ''
    const paint = (): void => {
      for (const p of paints) p()
      remember(c)
      const plain = canvas.exportSvg(only, c.transparent ? null : canvas.paper())
      const box = boxOf(plain)
      scaleRow.hidden = type === 'svg' // it has no pixels of its own
      svgNote.hidden = type !== 'svg'
      const px = type === 'svg' ? { width: Math.round(box.w), height: Math.round(box.h), scale: c.scale } : pixelSize(box.w, box.h, c.scale)
      size.textContent = px.scale < c.scale
        ? t('Too large at {asked}×, so it will be made at {w} × {h} px.', { asked: String(c.scale), w: String(px.width), h: String(px.height) })
        : t('{w} × {h} px', { w: String(px.width), h: String(px.height) })
      preview.classList.toggle('clear', c.transparent)
      const key = `${only}|${c.transparent}`
      if (key !== shown) { shown = key; img.src = svgUrl(plain) }
    }
    const scaleRow = seg(t('Scale'), SCALES.map((s): [number, string] => [s, `${s}×`]), () => c.scale, (v) => { c.scale = v })
    // true of every SVG, with or without the drawing: its words are text
    const svgNote = el('p', 'd-hint d-xp-svgnote', t('An SVG keeps its words as text that can be read, including any behind other shapes.'))
    body.append(
      preview,
      seg<'png' | 'svg'>(t('File type'), [['png', 'PNG'], ['svg', 'SVG']], () => type, (v) => { type = v }),
      scaleRow,
      scope(),
      check(t('Transparent background'), '', () => c.transparent, (v) => { c.transparent = v }),
      check(t('Include the editable drawing'), t('Anyone who gets the picture can open and edit the drawing, including text hidden behind shapes.'), () => embed, (v) => { embed = v }),
      svgNote,
      size,
    )
    const copyB = el('button', 'd-btn', t('Copy'))
    copyB.type = 'button'
    const go = el('button', 'd-btn d-primary', t('Export'))
    go.type = 'button'
    // closed (exported, copied or dismissed): back to the canvas, since the
    // menu item that opened it is gone and the focus would fall to the page
    const dlg = createDialog({ title: t('Export picture'), content: body, actions: [copyB, go], onClose: () => canvas.root.focus({ preventScroll: true }) })
    const busy = (on: boolean): void => { go.disabled = copyB.disabled = on }
    const svgText = (): string => svg(only, embed, c.transparent ? null : canvas.paper())
    go.addEventListener('click', () => {
      if (type === 'svg') {
        save(new Blob([svgText()], { type: 'image/svg+xml' }), `${fileBase(store.doc)}.svg`)
        dlg.close()
        return
      }
      busy(true)
      void png({ selectionOnly: only, scale: c.scale, transparent: c.transparent, embed }).then((p) => {
        save(p.blob, `${fileBase(store.doc)}.png`)
        dlg.close()
        if (p.scale < p.asked) toast(reducedNote(p))
      }, () => {
        busy(false)
        toast(t('This browser could not make the picture.'))
      })
    })
    copyB.addEventListener('click', () => {
      busy(true)
      void (type === 'svg' ? copySvg(svgText()) : copyPng({ selectionOnly: only, scale: c.scale, transparent: c.transparent, embed })).then((done) => {
        if (done) dlg.close()
        else busy(false)
      })
    })
    paint()
    dlg.open()
    go.focus()
  }

  // ── bringing a drawing back
  function why(w: string): string {
    switch (w) {
      case 'none': return t('That picture has no drawing in it. Only a PNG or SVG exported from bento/draw, with the drawing included, opens again as shapes. Nothing was changed.')
      case 'too-big': return t('That picture holds too large a drawing to add. Nothing was changed.')
      case 'newer': return t('That picture was made by a newer bento/draw, so its drawing cannot be added here. Nothing was changed.')
      case 'empty': return t('There is nothing to add in that picture.')
      case 'not-picture': return t('That is not a PNG or SVG picture. Nothing was changed.')
      default: return t('The drawing in that picture is damaged and could not be read. Nothing was changed.')
    }
  }

  function addScene(json: string): Added | null {
    if (store.readOnly) return null
    const got = sceneItems(json)
    if (!got.ok) { toast(why(got.why)); return null }
    // the app's own paste: fresh ids, glue kept among what came, centred in
    // the view, one undo step, and selected
    canvas.pasteText(JSON.stringify({ __bento: 'draw-clip', v: 1, items: got.items }))
    const made = store.page.shapes.filter((s) => store.selection.has(s.id))
    const ids = new Set(made.map((s) => s.id))
    const glued = made.filter((s) => isEdge(s) && !!s.from.el && !!s.to.el && ids.has(s.from.el) && ids.has(s.to.el)).length
    toast(t('Added {n} items from the picture', { n: String(made.length) }))
    return { items: made.length, glued }
  }

  async function addPicture(file: Blob): Promise<Added | null> {
    if (store.readOnly) return null
    if (file.size > MAX_PICTURE) { toast(why('too-big')); return null }
    let got
    try { got = await pictureScene(new Uint8Array(await file.arrayBuffer())) } catch { got = { why: 'damaged' as const } }
    if ('why' in got) { toast(why(got.why)); return null }
    return addScene(got.json)
  }

  function addSvgText(text: string): Added | null {
    const json = looksSvg(text) ? svgScene(text) : null
    if (json === null) { toast(why('none')); return null }
    return addScene(json)
  }

  async function carries(file: Blob): Promise<boolean> {
    if (file.size > MAX_PICTURE) return false
    try { return 'json' in await pictureScene(new Uint8Array(await file.arrayBuffer())) } catch { return false }
  }

  function pick(): void {
    const input = el('input')
    input.type = 'file'
    input.accept = '.png,.svg,image/png,image/svg+xml'
    input.addEventListener('change', () => {
      const f = input.files?.[0]
      if (f) void addPicture(f)
    })
    input.click()
  }

  return { png, svg, dialog, copyPng, copySvg, addPicture, addSvgText, carries, pick }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}
