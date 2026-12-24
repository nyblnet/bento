// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The browser half of an import that is not only Markdown: opening a dropped
// .zip (a Notion export, as it downloaded), and the report afterwards.
//
// The plan itself is pure and lives in migrate.ts; the editor keeps the parts
// that need the store (images, the sanitizer, the one commit). This file is
// what sits either side of that: turning a drop into files, and telling the
// person what came in, what did not, and why.

import { t } from './i18n'
import { listZip, ZipRefused, ZIP_LIMITS, type ZipSkip } from './zipin'
import { humanBytes } from './assets'
import type { MigrationReport } from './migrate'

/** A picked or dropped file, with the path it had on disk (editor.ts's shape). */
export interface Picked { path: string; file: File }

/** Why a file did not come in. The words are skipReason's. */
export type SkipReason = ZipSkip | 'nested' | 'not-zip' | 'attachment' | 'unreferenced' | 'unreadable' | 'too-many'

export interface Skipped { path: string; reason: SkipReason }

export const ZIP_EXT = /\.zip$/i
/** One text file (a note or a CSV) — anything bigger is not a note. */
export const MAX_TEXT_BYTES = 16 * 1024 * 1024
/** The archive itself. Past this a browser tab is in trouble before we are. */
const MAX_ZIP_BYTES = 1024 * 1024 * 1024

/**
 * What an import READS out of an archive: notes, tables, the images a note can
 * show, a zip inside the zip, and a saved space. Anything else (a PDF, a video,
 * a spreadsheet) is an ATTACHMENT, which a space does not keep: it is listed by
 * name so links to it can be re-pointed and the report can say so, but its
 * bytes are never inflated and never count against the archive's budget — a
 * workspace export with a gigabyte of recordings must not crowd its notes out.
 */
const READ_EXT = /\.(md|markdown|mdown|mkd|csv|zip|png|jpe?g|gif|webp|avif|svg|bmp|html?|json)$/i

/** A name in an export that is the exporting system's, not the author's. */
const junk = (path: string): boolean =>
  path.split('/').some((s) => s.startsWith('.') || s === '__MACOSX')

/** Let the page paint: a long import yields between steps so the status
 *  line and the tab stay alive. A timeout, not rAF — rAF never fires in a
 *  hidden tab, and an import someone switched away from must still finish. */
export const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/**
 * What a .zip is: notes to unpack (Markdown, CSV, or the zips a big Notion
 * export is split into), or ONE document (docimport.ts). Decided from the
 * entry names alone — nothing is inflated. Anything unreadable is 'notes',
 * because that path says why an archive could not be opened.
 */
export async function archiveHolds(file: File): Promise<'notes' | 'document'> {
  if (file.size > MAX_ZIP_BYTES) return 'notes'
  const names: string[] = []
  try { listZip(new Uint8Array(await file.arrayBuffer()), (p) => { if (!junk(p)) names.push(p.toLowerCase()); return false }) } catch { return 'notes' }
  const has = (re: RegExp) => names.some((n) => re.test(n))
  if (has(/^word\/document\.xml$/) || (has(/^content\.xml$/) && has(/^mimetype$/))) return 'document'
  if (has(/\.(md|markdown|mdown|mkd|csv|zip)$/)) return 'notes'
  return has(/\.html?$/) ? 'document' : 'notes'
}

/**
 * Every .zip in a drop, opened in place: its entries become files with the
 * paths they had inside the archive. A zip INSIDE the zip (Notion's large
 * exports arrive as `Export-….zip` holding `Part-1.zip`) is opened too, one
 * level down and no further. Everything refused is listed, with its reason.
 */
export async function expandArchives(
  picked: Picked[],
  progress: (msg: string) => void,
): Promise<{ files: Picked[]; skipped: Skipped[] }> {
  const files: Picked[] = []
  const skipped: Skipped[] = []
  // ONE budget for the whole drop, not one per archive: a zip holding six
  // 128 MB Part zips must not get six times the limit. A Part zip's own bytes
  // are handed back once it has been opened, so the export inside it is not
  // charged twice.
  let spent = 0
  const open = async (name: string, bytes: Uint8Array, depth: number): Promise<void> => {
    let listing
    const attachments: string[] = []
    try {
      listing = listZip(bytes, (p) => {
        if (junk(p)) return false
        if (READ_EXT.test(p)) return true
        attachments.push(p)
        return false
      }, { ...ZIP_LIMITS, maxTotal: Math.max(0, ZIP_LIMITS.maxTotal - spent) })
    } catch (e) {
      skipped.push({ path: name, reason: e instanceof ZipRefused ? (e.code === 'too-many' ? 'too-many' : e.code === 'too-large' ? 'too-large' : e.code === 'damaged' ? 'damaged' : 'not-zip') : 'not-zip' })
      return
    }
    for (const s of listing.skipped) skipped.push({ path: s.path, reason: s.reason })
    for (const item of listing.items) spent += item.size
    // a name and no bytes: the editor re-points links to it and reports it
    for (const path of attachments) files.push({ path, file: new File([], path.slice(path.lastIndexOf('/') + 1)) })
    let n = 0
    for (const item of listing.items) {
      if (++n % 25 === 0) {
        progress(t('Unpacking {name}… {n} of {total}', { name, n, total: listing.items.length }))
        await breathe()
      }
      let data: Uint8Array
      try { data = await item.read() } catch (e) {
        skipped.push({ path: item.path, reason: (e as Error)?.message === 'bomb' ? 'bomb' : 'damaged' })
        continue
      }
      if (ZIP_EXT.test(item.path)) {
        if (depth >= 1) skipped.push({ path: item.path, reason: 'nested' })
        else {
          spent -= item.size
          await open(item.path, data, depth + 1)
        }
        continue
      }
      const base = item.path.slice(item.path.lastIndexOf('/') + 1)
      files.push({ path: item.path, file: new File([data as BlobPart], base) })
    }
  }
  for (const p of picked) {
    if (!ZIP_EXT.test(p.path)) { files.push(p); continue }
    if (p.file.size > MAX_ZIP_BYTES) { skipped.push({ path: p.path, reason: 'too-large' }); continue }
    progress(t('Opening {name}…', { name: p.path }))
    let bytes: Uint8Array
    try { bytes = new Uint8Array(await p.file.arrayBuffer()) } catch {
      skipped.push({ path: p.path, reason: 'unreadable' })
      continue
    }
    await open(p.path, bytes, 0)
  }
  return { files, skipped }
}

/** One reason, in words. A SWITCH OF LITERALS so the i18n sweep sees each. */
export function skipReason(r: SkipReason): string {
  switch (r) {
    case 'unsafe-path': return t('Its name points outside the export, so it was refused')
    case 'encrypted': return t('Password-protected inside the archive')
    case 'method': return t('Compressed in a way this browser cannot read')
    case 'bomb': return t('Expands far beyond its size, refused as a possible zip bomb')
    case 'too-large': return t('Too large to import')
    case 'budget': return t('Past the size limit for one import')
    case 'damaged': return t('Damaged or truncated')
    case 'nested': return t('A zip inside a zip inside a zip')
    case 'not-zip': return t('Not a zip archive this importer can read')
    case 'too-many': return t('Too many files in one archive')
    case 'attachment': return t('An attachment: a space keeps images, not other files')
    case 'unreferenced': return t('An image no note shows')
    default: return t('Could not be read')
  }
}

export interface ImportOutcome {
  report: MigrationReport
  skipped: Skipped[]
  images: { embedded: number; bytes: number; unresolved: number; declined: number }
  designed: number
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** How many names a list shows before it says "and N more". */
const LIST_CAP = 12

/** A captioned list of names, folded when long. Every name is TEXT — they
 *  come out of somebody else's files. */
function nameList(caption: string, items: Array<{ name: string; note?: string }>): HTMLElement {
  const box = el('details', 'sp-imp-list')
  if (items.length <= 4) box.open = true
  const sum = el('summary', 'sp-imp-sum')
  sum.append(el('span', '', caption), el('span', 'sp-imp-count', String(items.length)))
  box.append(sum)
  const ul = el('ul')
  for (const it of items.slice(0, LIST_CAP)) {
    const li = el('li')
    li.append(el('span', 'sp-imp-name', it.name))
    if (it.note) li.append(el('span', 'sp-imp-why', it.note))
    ul.append(li)
  }
  if (items.length > LIST_CAP) ul.append(el('li', 'sp-imp-more', t('…and {n} more', { n: items.length - LIST_CAP })))
  box.append(ul)
  return box
}

/**
 * The import report: four numbers, then the details that need a decision or
 * an explanation — which links did not resolve, which files stayed out and
 * why — then the notes, then ⌘Z. Slides' dialog: one card, sections with
 * captions, the primary action last.
 */
export function renderImportReport(card: HTMLElement, close: () => void, o: ImportOutcome): void {
  const r = o.report
  card.classList.add('sp-imp')

  const lead = el('p', 'sp-imp-lead', r.notion
    ? t('Your Notion export is now part of this space.')
    : t('Your notes are now part of this space.'))
  card.append(lead)

  const stats = el('div', 'sp-imp-stats')
  const tile = (n: number, label: string, warn = false) => {
    const d = el('div', 'sp-imp-stat' + (warn ? ' sp-imp-warn' : ''))
    d.append(el('strong', '', n.toLocaleString()), el('span', '', label))
    stats.append(d)
  }
  tile(r.pages, t('Pages'))
  tile(r.databases.length, t('Databases'))
  tile(r.linked, t('Links resolved'))
  const look = o.skipped.length + r.danglingNames.length
  tile(look, t('Need a look'), look > 0)
  card.append(stats)

  const lines: string[] = []
  lines.push(t('{pages} page(s) and {blocks} block(s) added from {files} file(s).',
    { pages: r.pages, blocks: r.blocks, files: r.files }))
  for (const db of r.databases) {
    lines.push(t('“{name}” became a table view with {n} row page(s).', { name: db.title, n: db.rows }))
  }
  if (r.rowsDropped) lines.push(t('{n} database row(s) were past the import limit and did not come in.', { n: r.rowsDropped }))
  if (r.props) {
    lines.push(r.fieldsAdded.length
      ? t('{n} value(s) became properties, in {fields} new field(s): {names}.',
        { n: r.props, fields: r.fieldsAdded.length, names: r.fieldsAdded.slice(0, 8).join(', ') + (r.fieldsAdded.length > 8 ? '…' : '') })
      : t('{n} value(s) became properties, in fields this space already had.', { n: r.props }))
  }
  if (r.frontmatterMapped) lines.push(t('{n} page(s) had their frontmatter turned into properties.', { n: r.frontmatterMapped }))
  if (r.aliases) lines.push(t('{n} alias(es) now find their page from a [[link]] or search.', { n: r.aliases }))
  if (r.tagged) lines.push(t('{n} page(s) brought their tags, now #tags in the page.', { n: r.tagged }))
  if (r.frontmatterKept) {
    lines.push(t('{n} page(s) kept frontmatter that has no field type, verbatim in a folded block.', { n: r.frontmatterKept }))
  }
  if (r.duplicateNames) {
    lines.push(t('{n} note name(s) appear more than once, so links naming them all went to the first.',
      { n: r.duplicateNames }))
  }
  if (o.designed) lines.push(t('{n} page(s) arrived with a design of their own.', { n: o.designed }))
  if (r.tables) lines.push(t('{n} table(s) imported, with their column alignment.', { n: r.tables }))
  const im = o.images
  if (im.embedded) lines.push(t('{n} image(s) embedded ({size}).', { n: im.embedded, size: humanBytes(im.bytes) }))
  if (im.unresolved) {
    lines.push(t('{n} image(s) could not be opened, so their paths are kept as text. Import again with the image files included.', { n: im.unresolved }))
  }
  if (im.declined) lines.push(t('{n} image(s) were left as paths because embedding stopped there.', { n: im.declined }))
  if (r.remoteImages) {
    lines.push(t('{n} image(s) point at the web. Nothing loads until a reader asks.', { n: r.remoteImages }))
  }
  const notes = el('div', 'sp-imp-notes')
  for (const line of lines) notes.append(el('p', 'sp-note', line))
  card.append(notes)

  if (r.danglingNames.length) {
    const box = nameList(t('Links to notes that were not in the import'), r.danglingNames.map((name) => ({ name })))
    box.append(el('p', 'sp-note', t('They stay as [[Name]] text. Once a page has that name, they show under its Unlinked mentions.')))
    card.append(box)
  }
  if (o.skipped.length) {
    card.append(nameList(t('Files that were not imported'),
      o.skipped.map((s) => ({ name: s.path, note: skipReason(s.reason) }))))
  }

  // "removes the pages", not "puts the space back exactly as it was" — the
  // image bytes stay for REDO's sake (editor.ts says why)
  card.append(el('p', 'sp-note sp-imp-undo', t('⌘Z removes the imported pages again.')))
  const acts = el('div', 'sp-dlg-actions')
  const b = el('button', 'sp-btn sp-primary', t('Done'))
  b.type = 'button'
  b.addEventListener('click', close)
  acts.append(b)
  card.append(acts)
}
