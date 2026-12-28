// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE EXPORTS' CHROME: the two Save ▾ rows ("Export page as HTML…", "Export
// page as Word (.docx)…"), their dialog, and the "Export as PNG / SVG" rows a
// board, a chart, a canvas or a table carries on its ⋯ menu.
//
// Its own module, wired into editor.ts with a few lines, so the editor file
// (which every sibling branch edits) grows by those lines and nothing else.
// The writers are pure and tested in node — exporthtml.ts, exportdocx.ts,
// exportcommon.ts; the drawing is exportimage.ts. What lives here is the
// sequence: pick, draw the pictures the writers need, write, download.
//
// NOTHING HERE TOUCHES THE DOCUMENT. An export reads `store.doc` and writes a
// file elsewhere; there is no commit, no undo entry, nothing for the CRDT to
// see. It runs the same in a read-only file.

import type { Dialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import { ICONS } from './icons.ts'
import { row, type Menu } from './menus.ts'
import type { Block, SpacesDoc } from './model.ts'
import type { Store } from './store.ts'
import { pageToHtml } from './exporthtml.ts'
import { pageToDocx } from './exportdocx.ts'
import { drawBlocks, svgToPng, rasterize, type Drawing } from './exportimage.ts'
import {
  exportPages, drawnInExports, imageExportable, pictureOf, fileStem, plainText, type Picture,
} from './exportcommon.ts'

export interface ExportHost {
  store: Store
  openOverlay(title: string, build: (body: HTMLElement, close: () => void) => void, o?: { wide?: boolean; top?: boolean; className?: string }): Dialog
  notice(msg: string): void
}

export type PageFormat = 'html' | 'docx'

// ---- the rows -------------------------------------------------------------------

/** The two Save ▾ rows, in the export slot (doccmds.ts SAVE_ORDER). */
export function exportPageRows(m: Menu, h: ExportHost): void {
  const off = !h.store.page
  row(m, { icon: ICONS.globe, label: t('Export page as HTML…'), desc: t('A standalone web page — no scripts, pictures inside, prints well'),
    off, run: () => openPageExport(h, 'html') })
  row(m, { icon: ICONS.page, label: t('Export page as Word (.docx)…'), desc: t('Headings, lists, tables, footnotes and pictures, as a Word document'),
    off, run: () => openPageExport(h, 'docx') })
}

/** "Export as PNG" and "Export as SVG", for a block that is a picture of something. */
export function blockImageRows(m: Menu, h: ExportHost, blockId: string): void {
  const at = h.store.index.block.get(blockId)
  if (!at || !imageExportable(at.block)) return
  m.separator()
  row(m, { icon: ICONS.image, label: t('Export as PNG'), run: () => { void exportBlockImage(h, at.pageId, at.block, 'png') } })
  row(m, { icon: ICONS.image, label: t('Export as SVG'), run: () => { void exportBlockImage(h, at.pageId, at.block, 'svg') } })
}

// ---- downloads ------------------------------------------------------------------

/** Hand the reader a file. The object URL outlives the click by a moment. */
export function download(data: Uint8Array | string, name: string, type: string): void {
  const blob = new Blob([data as BlobPart], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

/** What a block's picture is called: its title, else its kind, else the page's. */
function blockName(doc: SpacesDoc, pageId: string, b: Block): string {
  // a diagram's html is its source, not its name
  const own = b.type === 'diagram' ? '' : plainText(b.html).trim()
  const page = doc.pages.find((p) => p.id === pageId)?.title ?? ''
  return fileStem(own || page, b.type)
}

async function exportBlockImage(h: ExportHost, pageId: string, b: Block, kind: 'png' | 'svg'): Promise<void> {
  // the typing run is closed first: a half-typed word in a cell is not in the
  // document yet, and the picture is drawn FROM the document
  h.store.endRun()
  const doc = h.store.doc
  const title = b.type === 'diagram' ? '' : plainText(b.html).trim()
  try {
    const d = (await drawBlocks(doc, pageId, [b.id], { vector: kind === 'svg', title })).get(b.id)
    if (!d) { h.notice(t('That could not be drawn')); return }
    const name = blockName(doc, pageId, b)
    if (kind === 'svg') download(d.svg, `${name}.svg`, 'image/svg+xml')
    else download(await svgToPng(d.svg, d.w, d.h, 2), `${name}.png`, 'image/png')
    h.notice(t('Exported {name}', { name: `${name}.${kind}` }))
  } catch {
    h.notice(t('That could not be drawn'))
  }
}

// ---- the pictures the page exports carry ----------------------------------------

const enc = new TextEncoder()

/** Draw every chart, canvas and board-like view on the exported pages. */
async function figuresFor(doc: SpacesDoc, pageIds: string[], format: PageFormat): Promise<Map<string, Picture>> {
  const out = new Map<string, Picture>()
  for (const pid of pageIds) {
    const page = doc.pages.find((p) => p.id === pid)
    if (!page) continue
    const ids = page.blocks.filter((b) => drawnInExports(b, format)).map((b) => b.id)
    if (!ids.length) continue
    // a VECTOR where the block is one and the target can show it (HTML); a
    // PNG for everything Word gets and for every HTML-made drawing
    // a drawing that fails leaves its block to the table of words the writers
    // fall back to; it never costs the reader the whole export
    let drawn: Map<string, Drawing>
    try { drawn = await drawBlocks(doc, pid, ids, { vector: format === 'html', light: true }) } catch { continue }
    for (const [id, d] of drawn) {
      if (format === 'html' && d.vector) out.set(id, { mime: 'image/svg+xml', bytes: enc.encode(d.svg), w: d.w, h: d.h })
      else {
        try { out.set(id, { mime: 'image/png', bytes: await svgToPng(d.svg, d.w, d.h, 2), w: d.w, h: d.h }) } catch { /* left to the table */ }
      }
    }
  }
  return out
}

/** PNG stand-ins for the pictures Word cannot show (WebP, SVG), by src. */
async function rastersFor(doc: SpacesDoc, pageIds: string[]): Promise<Map<string, Picture>> {
  const out = new Map<string, Picture>()
  const want = new Set<string>()
  for (const pid of pageIds) {
    const page = doc.pages.find((p) => p.id === pid)
    if (!page) continue
    if (typeof page.cover === 'string') want.add(page.cover)
    for (const b of page.blocks) {
      if (b.type === 'image' && typeof b.src === 'string') want.add(b.src)
      if (b.type === 'media' && typeof b.poster === 'string') want.add(b.poster)
    }
  }
  for (const src of want) {
    const p = pictureOf(src, doc)
    if (!p || p.mime === 'image/png' || p.mime === 'image/jpeg' || p.mime === 'image/gif') continue
    const uri = `data:${p.mime};base64,${toB64(p.bytes)}`
    const png = await rasterize(uri, p.w, p.h)
    if (png) out.set(src, { mime: 'image/png', bytes: png, w: p.w, h: p.h })
  }
  return out
}

function toB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** Letter where the reader's region prints on it; A4 everywhere else. */
function paperFor(): 'a4' | 'letter' {
  const lang = typeof navigator !== 'undefined' ? navigator.language : ''
  return /-(US|CA|MX|PH|CL|CO|VE|PR|GT|CR|PA|DO|SV|NI|HN|BO)$/i.test(lang) ? 'letter' : 'a4'
}

/** Write one page (and maybe its sub-pages) and download it. */
export async function exportPage(h: ExportHost, format: PageFormat, pageId: string, subtree: boolean): Promise<boolean> {
  h.store.endRun()
  const doc = h.store.doc
  const pages = exportPages(doc, pageId, subtree)
  if (!pages.length) return false
  const ids = pages.map((e) => e.page.id)
  const name = fileStem(pages[0].page.title, t('Untitled'))
  const figures = await figuresFor(doc, ids, format)
  if (format === 'html') {
    const out = pageToHtml(doc, pageId, { subtree, figures })
    download(out.html, `${name}.html`, 'text/html')
    h.notice(t('Exported {n} page(s) as HTML', { n: out.pages }))
  } else {
    const out = await pageToDocx(doc, pageId, { subtree, figures, rasters: await rastersFor(doc, ids), paper: paperFor() })
    download(out.bytes, `${name}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    h.notice(t('Exported {n} page(s) as a Word document', { n: out.stats.pages }))
  }
  return true
}

// ---- the dialog -------------------------------------------------------------------

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/**
 * Which page, and whether the pages under it come along — the same two
 * questions "Export page as a space…" asks, laid out the same way, with the
 * count of what will travel moving as the answers do.
 */
export function openPageExport(h: ExportHost, format: PageFormat): void {
  const s = h.store
  const title = format === 'html' ? t('Export a page as HTML') : t('Export a page as Word')
  const d = h.openOverlay(title, (card, close) => {
    card.append(el('p', 'sp-note', format === 'html'
      ? t('One web page that opens anywhere: the page’s design, its pictures inside the file, links between the exported pages kept — and no scripts.')
      : t('A Word document with real headings, lists, tables and footnotes. Boards, charts and canvases come across as pictures.')))

    const pick = el('select', 'sp-select sp-export-page')
    for (const { page, depth } of s.tree()) {
      const o = el('option')
      o.value = page.id
      o.textContent = `${'· '.repeat(depth)}${page.title || t('Untitled')}`
      if (page.id === s.pageId) o.selected = true
      pick.append(o)
    }
    const pageRow = el('div', 'sp-row')
    pageRow.append(el('span', '', t('Page')), pick)
    card.append(pageRow)

    const kids = el('input', 'sp-export-kids')
    kids.type = 'checkbox'
    kids.checked = false
    const kidsRow = el('label', 'sp-row')
    kidsRow.append(el('span', '', t('Include the pages nested under it')), kids)
    card.append(kidsRow)

    const summary = el('p', 'sp-note sp-export-summary')
    const recount = () => {
      const list = exportPages(s.doc, pick.value, kids.checked)
      const blocks = list.reduce((n, e) => n + e.page.blocks.length, 0)
      const parts = [t('{pages} page(s) and {blocks} block(s) will travel.', { pages: list.length, blocks })]
      let remote = 0
      for (const { page } of list) for (const b of page.blocks) if (b.type === 'image' && typeof b.src === 'string' && b.src && !pictureOf(b.src, s.doc)) remote++
      if (remote) parts.push(t('{n} picture(s) on the web stay behind — the file makes no requests.', { n: remote }))
      summary.textContent = parts.join(' ')
    }
    pick.addEventListener('change', recount)
    kids.addEventListener('change', recount)
    recount()
    card.append(summary)

    const go = el('button', 'sp-btn sp-primary', t('Export'))
    go.type = 'button'
    go.addEventListener('click', () => {
      go.disabled = true
      go.textContent = t('Preparing…')
      void exportPage(h, format, pick.value, kids.checked)
        .then(() => close())
        .catch(() => { h.notice(t('That could not be exported')); go.disabled = false; go.textContent = t('Export') })
    })
    const cancel = el('button', 'sp-btn', t('Close'))
    cancel.type = 'button'
    cancel.addEventListener('click', close)
    const acts = el('div', 'sp-actions sp-dlg-actions')
    acts.append(cancel, go)
    card.append(acts)
    queueMicrotask(() => go.focus())
  })
  d.card.classList.add('sp-dlg-narrow')
}
