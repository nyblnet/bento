// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Importing documents: Word (.docx), OpenDocument (.odt), web pages (.html),
// and a Google Docs "Download → Web page (.html, zipped)". Each file becomes
// one page.
//
// THE MAPPING IS PASTE'S. A Word file is read into an html-shaped tree
// (docread.ts), that tree is BUILT as DOM — createElement, setAttribute and
// text nodes, from an allowlist of tags and attributes, never a string of
// markup — in an inert document, and paste.ts's walker (`fromBody`) turns it
// into blocks. A web page is parsed inert (DOMParser) and goes to the same
// walker. So a heading, a list or a table arrives the same way whether it was
// pasted out of Word or imported from the .docx: one mapping to get right.
//
// ONE IMPORT IS ONE ⌘Z. Everything slow — reading and unzipping, decoding and
// downscaling pictures, hashing them — happens first; the pages, their
// footnotes and their picture references then land in ONE store commit, as
// the Markdown import does (editor.ts importFiles). Picture bytes go into the
// asset pool before it (assets.ts internAsset), which an undo leaves in place
// for a redo to find, exactly as every other image insert does.
//
// NOTHING IS FETCHED. A picture inside the package is the package's own
// bytes; a picture a document LINKS to on the web arrives as a link to it.
// No new block type and no new field: everything an import makes is a type a
// paste already makes, so an older build reads an imported page like any
// other.

import { t } from './i18n'
import { fromBody, mergeFootnotes, LIMITS, type Pasted } from './paste'
import { openPackage, PkgError, PKG_LIMITS, resolvePart, imageMime, type Parts, type PkgRefusal } from './docpkg'
import { readDocx, readOdt, packageKind, MEDIA, TAGS, ATTRS, type H, type ReadStats } from './docread'
import { prepareImage, internAsset, humanBytes } from './assets'
import { sanitizeInline, externalHref, escText } from './sanitize'
import { uid, tableOf, writeTable, type Block, type Page } from './model'
import type { Store } from './store'

/** The files this importer takes. A .zip is a Google Docs download (or a
 *  .docx under another name); a .html that is a bento file is a SPACE. */
export const DOC_EXT = /\.(docx|odt|html?|zip)$/i
/** For a file picker. */
export const DOC_ACCEPT = '.docx,.odt,.html,.htm,.zip'

/** Blocks one document may make: far past any real document, short of a tab
 *  that stops answering. */
const MAX_BLOCKS = 20_000
/** Characters of one web page read at all. */
const MAX_HTML = 16 * 1024 * 1024
/** Above this many bytes of pictures, ask before embedding more. */
const IMAGE_BUDGET = 12 * 1024 * 1024
/** Files one import takes. */
const MAX_FILES = 200

/** A picked or dropped file, with the path it had on disk. */
export interface PickedDoc { path: string; file: File }

/** What the importer needs from the editor. */
export interface DocImportHost {
  store: Store
  notice(msg: string): void
  status(msg: string, ms?: number): void
  repaint(): void
  openOverlay(title: string, build: (body: HTMLElement, close: () => void) => void): void
  importSpace(file: File, under?: string): Promise<void>
}

/** Is this a document the importer reads (rather than a Markdown note)? */
export const isDocumentPath = (path: string): boolean => DOC_EXT.test(path)

type Refusal = PkgRefusal | 'space'

interface Picture { name: string; blob: Blob | null; mime?: string }

/** One document, read and mapped, not yet in the space. */
interface ReadOne {
  title: string
  pasted: Pasted
  pictures: Picture[]
  stats: ReadStats
}

// ---- building the tree as DOM ----------------------------------------------------

/** The reader's tree as DOM in an inert document: allowlisted tags and
 *  attributes only, text as text nodes. */
function build(doc: Document, nodes: Array<H | string>, into: Element, depth = 0): void {
  for (const n of nodes) {
    if (typeof n === 'string') { into.append(doc.createTextNode(n)); continue }
    if (!TAGS.has(n.tag) || depth > 400) continue
    const el = doc.createElement(n.tag)
    for (const [k, v] of Object.entries(n.attrs ?? {})) if (ATTRS.has(k)) el.setAttribute(k, v)
    build(doc, n.kids, el, depth + 1)
    into.append(el)
  }
}

const heldImage = (src: string): boolean => src.startsWith(MEDIA)

/** A footnote body (one or more paragraphs) as the note's inline html. */
function noteHtml(root: Element): string {
  const got = fromBody(root as HTMLElement, { maxBlocks: 50 })
  return got.blocks.map((b) => b.html ?? '').filter(Boolean).join('<br>')
}

/** A file's name without its folder and extension: the title of last resort. */
const stem = (path: string): string => path.replace(/^.*\//, '').replace(/\.[^.]*$/, '').trim()

const emptyStats = (): ReadStats => ({ comments: 0, equations: 0, charts: 0, objects: 0, remoteImages: 0, footnotes: 0, tables: 0, pageBreaks: 0 })

// ---- Word and OpenDocument ---------------------------------------------------------

function fromPackageDoc(parts: Parts, kind: 'docx' | 'odt'): ReadOne {
  const read = kind === 'docx' ? readDocx(parts) : readOdt(parts)
  const scratch = document.implementation.createHTMLDocument('')
  build(scratch, read.body.kids, scratch.body)
  const pasted = fromBody(scratch.body, { heldImage, maxBlocks: MAX_BLOCKS })
  const footnotes: Record<string, string> = {}
  for (const note of read.notes) {
    const box = scratch.createElement('div')
    build(scratch, note.body.kids, box)
    const html = noteHtml(box)
    if (html) footnotes[note.label] = html
  }
  if (Object.keys(footnotes).length) pasted.footnotes = footnotes
  const pictures = read.media.map((m) => ({ name: m.name, blob: m.mime ? new Blob([m.data as BlobPart], { type: m.mime }) : null, ...(m.mime ? { mime: m.mime } : {}) }))
  if (pasted.remoteImages) read.stats.remoteImages += pasted.remoteImages
  return { title: read.title ?? '', pasted, pictures, stats: read.stats }
}

// ---- web pages ---------------------------------------------------------------------

/** CSS properties a class rule may lend an element, for the walker's marks. */
const LENT = /^(font-weight|font-style|text-decoration(-line)?|vertical-align|font-family|white-space)$/i

/**
 * A page that says bold with a CLASS — Google Docs' export does, every run
 * `<span class="c3">` with `.c3{font-weight:700}` in a style sheet — gets
 * those few properties written onto the element, where the walker reads them.
 * Single-class rules only, a bounded amount of CSS, and only the properties
 * that make a mark; nothing is ever loaded.
 */
function lendClassStyles(doc: Document): void {
  let css = ''
  for (const s of doc.querySelectorAll('style')) { css += `${s.textContent ?? ''}\n`; if (css.length > 512 * 1024) break }
  const rules = new Map<string, string>()
  for (const m of css.slice(0, 512 * 1024).matchAll(/(?<=^|[}\s;])\.([A-Za-z_][\w-]{0,80})\s*\{([^{}]{0,4000})\}/g)) {
    const decls = m[2].split(';').map((d) => d.trim()).filter((d) => LENT.test(d.split(':')[0]?.trim() ?? ''))
    if (decls.length) rules.set(m[1], `${rules.get(m[1]) ?? ''}${decls.join(';')};`)
    if (rules.size > 5000) break
  }
  if (!rules.size) return
  let n = 0
  for (const el of doc.body.querySelectorAll('[class]')) {
    if (++n > 200_000) break
    let lent = ''
    for (const c of el.classList) lent += rules.get(c) ?? ''
    // the element's own style is written last, so it wins
    if (lent) el.setAttribute('style', `${lent}${el.getAttribute('style') ?? ''}`)
  }
}

/** How each exporter marks a footnote REFERENCE: Google Docs (`#ftnt1`),
 *  LibreOffice (`#sdfootnote1sym`, `#sdendnote1sym`), Word (`#_ftn1`,
 *  `#_edn1`), and pandoc / markdown-it and every DPUB-ARIA page (`#fn1`,
 *  `role=doc-noteref`). */
const NOTE_REF = /^#(ftnt\d+|sd(?:foot|end)note\d+sym|_(?:ftn|edn)\d+|fn\d+|fn:[\w.-]{1,40})$/

/**
 * A web page's footnotes, in each exporter's dialect, as this format's:
 * `[^n]` where the reference was, the note's words in the space's footnotes,
 * the note block at the foot of the page gone.
 */
function webFootnotes(doc: Document, stats: ReadStats, footnotes: Record<string, string>): void {
  const body = doc.body
  const labels = new Map<Element, string>()
  const emptied = new Set<Element>()
  let next = 1
  for (const a of [...body.querySelectorAll('a[href^="#"]')].slice(0, 4000)) {
    if (!a.isConnected) continue
    const href = a.getAttribute('href') ?? ''
    if (!NOTE_REF.test(href) && a.getAttribute('role') !== 'doc-noteref' && !a.classList.contains('footnote-ref')) continue
    const id = href.slice(1)
    let target: Element | null = null
    try { target = doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`) } catch { target = null }
    if (!target || target.contains(a)) continue
    // the note is the item, or the block, the target sits in
    const box = target.closest('li') ?? target.closest('div, aside, section')
    if (!box || box === body || box.contains(a)) continue
    let label = labels.get(box)
    if (!label) {
      label = String(next++)
      labels.set(box, label)
      // its backlinks and number are the exporter's furniture
      for (const back of [...box.querySelectorAll('a[href^="#"]')]) if ((back.textContent ?? '').trim().length <= 6) back.remove()
      if (box.parentElement) emptied.add(box.parentElement)
      box.remove()
      const html = noteHtml(box)
      if (html) { footnotes[label] = html; stats.footnotes++ }
    }
    ;(a.closest('sup') ?? a).replaceWith(doc.createTextNode(`[^${label}]`))
  }
  if (!labels.size) return
  // what held the notes, if they were all it held, and the rule above them
  for (let el of emptied) {
    while (el !== body && el.isConnected && !(el.textContent ?? '').trim() && !el.querySelector('img, table')) {
      const up: Element = el.parentElement ?? body
      el.remove()
      el = up
    }
  }
  while (body.lastElementChild?.tagName === 'HR') body.lastElementChild.remove()
}

/** Google Docs' export: what it does that a clipboard does not. */
function googleDocs(doc: Document, stats: ReadStats): void {
  const body = doc.body
  // its links go through a redirect; the address is the `q` it carries
  for (const a of body.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? ''
    if (!/^https:\/\/www\.google\.com\/url\?/.test(href)) continue
    try {
      const q = externalHref(new URL(href).searchParams.get('q') ?? '')
      if (q) a.setAttribute('href', q)
    } catch { /* keep it as written */ }
  }
  // comments: the reference in the text and the comment at the foot, both out
  for (const a of [...body.querySelectorAll('a[id^="cmnt"]')]) {
    if (!/^cmnt\d+$/.test(a.id)) continue
    stats.comments++
    const box = a.closest('div') ?? a.parentElement
    if (box && box !== body) box.remove()
  }
  for (const a of [...body.querySelectorAll('a[href^="#cmnt"]')]) (a.closest('sup') ?? a).remove()
  // a deeper list level is a SIBLING list with a deeper `lst-kix_…-N` class:
  // it goes inside the last item of the list above it
  const open: Array<{ level: number; list: Element }> = []
  for (const el of [...body.children]) {
    const m = /\blst-kix_[\w]+-(\d+)\b/.exec(el.getAttribute('class') ?? '')
    if (!m || (el.tagName !== 'UL' && el.tagName !== 'OL')) { open.length = 0; continue }
    const level = Number(m[1])
    while (open.length && open[open.length - 1].level >= level) open.pop()
    const host = open[open.length - 1]?.list.lastElementChild
    if (host && host.tagName === 'LI') host.append(el)
    open.push({ level, list: el })
  }
  // Title and Subtitle are paragraphs with a class: an h1 and an h2, and
  // the page's title below when the Title opens the document
  for (const p of [...body.querySelectorAll('p.title, p.subtitle')]) {
    const hx = doc.createElement(p.classList.contains('title') ? 'h1' : 'h2')
    if (p.classList.contains('title')) hx.setAttribute('data-bento-title', '')
    hx.append(...p.childNodes)
    p.replaceWith(hx)
  }
}

/**
 * A web page → blocks. `resolve` finds a picture the page names by a
 * relative path among the files that came with it (the zip it was in, or
 * the folder dropped beside it).
 */
function fromWebPage(text: string, resolve: (src: string) => Picture | null): ReadOne | 'space' {
  // INERT: DOMParser builds no browsing context, so nothing in it runs or loads
  const doc = new DOMParser().parseFromString(text.slice(0, MAX_HTML), 'text/html')
  if (doc.getElementById('bento-doc')) return 'space'
  const stats = emptyStats()
  const footnotes: Record<string, string> = {}
  lendClassStyles(doc)
  const google = /\bdoc-content\b/.test(doc.body.className) || !!doc.querySelector('[class*="lst-kix_"], a[href^="https://www.google.com/url?"], a[id^="ftnt"], a[id^="cmnt"]')
  if (google) googleDocs(doc, stats)
  webFootnotes(doc, stats, footnotes)
  // LibreOffice's page header and footer: a page number is not content
  for (const el of [...doc.body.querySelectorAll('div[title="header"], div[title="footer"], [style*="mso-element:header"], [style*="mso-element:footer"]')]) el.remove()
  let title = (doc.querySelector('title')?.textContent ?? '').replace(/\s+/g, ' ').trim()
  // a Title-styled paragraph that opens the page is the page's title
  // (Word's MsoTitle; Google Docs' p.title, marked before it became an h1)
  const firstEl = [...doc.body.querySelectorAll('h1, h2, h3, p, ul, ol, table, pre, blockquote')].find((e) => (e.textContent ?? '').trim())
  if (firstEl && (firstEl.matches('.MsoTitle') || firstEl.hasAttribute('data-bento-title'))) {
    title = (firstEl.textContent ?? '').replace(/\s+/g, ' ').trim()
    firstEl.remove()
  }
  // pictures: a relative path the selection carries becomes a placeholder
  // for its bytes; one it does not carry is said to be missing
  const pictures: Picture[] = []
  const index = new Map<string, number>()
  for (const img of doc.body.querySelectorAll('img')) {
    let src = (img.getAttribute('src') ?? '').trim()
    // `//host/pic.png` is a web address without its scheme: a web picture,
    // which the walker makes a link to — never a file that went missing
    if (src.startsWith('//')) { src = `https:${src}`; img.setAttribute('src', src) }
    if (!src || /^(data|https?):/i.test(src)) continue
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) { img.remove(); continue }
    let n = index.get(src)
    if (n === undefined) {
      const found = resolve(src)
      n = pictures.length
      pictures.push(found ?? { name: src, blob: null })
      index.set(src, n)
    }
    img.setAttribute('src', `${MEDIA}${n}`)
  }
  const pasted = fromBody(doc.body, { heldImage, maxBlocks: MAX_BLOCKS })
  if (Object.keys(footnotes).length) pasted.footnotes = footnotes
  stats.remoteImages += pasted.remoteImages ?? 0
  return { title, pasted, pictures, stats }
}

// ---- the import --------------------------------------------------------------------

/**
 * Import documents as pages, in ONE undoable step, and report what came
 * across and what could not.
 */
export async function importDocuments(host: DocImportHost, picked: PickedDoc[], under?: string): Promise<void> {
  const s = host.store
  if (s.readOnly) { host.notice(t('This file is open read-only')); return }
  const docs = picked.filter((p) => isDocumentPath(p.path))
  const others = picked.filter((p) => !isDocumentPath(p.path))

  // A single bento file is a SPACE, and the space importer takes it — the
  // same gesture brings either in. Read once here to know.
  const failed: Array<{ name: string; why: Refusal }> = []
  const texts = new Map<PickedDoc, string>()
  for (const d of docs) {
    if (!/\.html?$/i.test(d.path)) continue
    if (d.file.size > MAX_HTML) { failed.push({ name: d.path, why: 'too-large' }); continue }
    try { texts.set(d, await d.file.text()) } catch { failed.push({ name: d.path, why: 'damaged' }) }
  }
  const spaceFile = [...texts].find(([, text]) => /id\s*=\s*["']?bento-doc\b/.test(text))
  if (spaceFile && docs.length === 1) { await host.importSpace(spaceFile[0].file, under); return }

  host.status(t('Reading {n} file(s)…', { n: docs.length }))
  // siblings dropped with a web page: its pictures, by path and by name
  const byPath = new Map<string, File>()
  const byName = new Map<string, File>()
  for (const o of others) {
    const key = o.path.toLowerCase()
    if (!byPath.has(key)) byPath.set(key, o.file)
    const name = key.slice(key.lastIndexOf('/') + 1)
    if (!byName.has(name)) byName.set(name, o.file)
  }

  const read: Array<ReadOne & { file: string }> = []
  for (const d of docs.slice(0, MAX_FILES)) {
    if (failed.some((f) => f.name === d.path)) continue
    try {
      if (/\.html?$/i.test(d.path)) {
        const text = texts.get(d)
        if (text === undefined) continue
        const got = fromWebPage(text, (src) => {
          const at = resolvePart(d.path, src)
          const file = (at && byPath.get(at.toLowerCase())) ?? byName.get(decodeName(src))
          return file ? { name: src, blob: file, mime: imageMime(file.name) ?? file.type } : null
        })
        if (got === 'space') { failed.push({ name: d.path, why: 'space' }); continue }
        read.push({ ...got, file: d.path })
        continue
      }
      if (d.file.size > PKG_LIMITS.file) { failed.push({ name: d.path, why: 'too-large' }); continue }
      const parts = await openPackage(new Uint8Array(await d.file.arrayBuffer()))
      const kind = packageKind(parts)
      if (kind === 'docx' || kind === 'odt') { read.push({ ...fromPackageDoc(parts, kind), file: d.path }); continue }
      if (kind === 'html') {
        // Google Docs' zip: the page (or pages) and an images/ folder
        const pages = [...parts.keys()].filter((n) => /\.html?$/i.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n))
        for (const name of pages.slice(0, MAX_FILES)) {
          const bytes = parts.get(name)!
          if (bytes.length > MAX_HTML) { failed.push({ name: `${d.path}/${name}`, why: 'too-large' }); continue }
          const got = fromWebPage(new TextDecoder().decode(bytes), (src) => {
            const at = resolvePart(name, src)
            const data = at ? parts.get(at) : undefined
            const mime = at ? imageMime(at) : undefined
            return at && data ? { name: at, blob: mime ? new Blob([data as BlobPart], { type: mime }) : null, ...(mime ? { mime } : {}) } : null
          })
          if (got === 'space') { failed.push({ name: `${d.path}/${name}`, why: 'space' }); continue }
          // the zip is named after the document; the page inside it often too
          read.push({ ...got, title: got.title || stem(pages.length === 1 ? d.path : name), file: d.path })
        }
        continue
      }
      failed.push({ name: d.path, why: 'not-document' })
    } catch (e) {
      failed.push({ name: d.path, why: e instanceof PkgError ? e.reason : 'damaged' })
    }
  }
  if (docs.length > MAX_FILES) for (const d of docs.slice(MAX_FILES)) failed.push({ name: d.path, why: 'too-large' })

  // ---- pictures, before the commit -----------------------------------------------
  let embedded = 0
  let embeddedBytes = 0
  let unshown = 0
  let missing = 0
  let declined = 0
  let keep = true
  let asked = false
  for (const one of read) {
    const done = new Map<number, Partial<Block> | null>()
    for (const b of one.pasted.blocks) {
      if (typeof b.src !== 'string' || !b.src.startsWith(MEDIA)) continue
      const n = Number(b.src.slice(MEDIA.length))
      const pic = one.pictures[n]
      let made = done.get(n)
      if (made === undefined) {
        made = null
        if (pic?.blob && keep && embeddedBytes > IMAGE_BUDGET && !asked) {
          asked = true
          keep = confirm(t('The pictures in these documents come to {size} so far, and they all travel inside the file. Keep embedding them?', { size: humanBytes(embeddedBytes) }))
        }
        if (pic?.blob && keep) {
          try {
            const prepared = await prepareImage(pic.blob)
            // a part that does not decode is not a picture, whatever it is named
            if (prepared.w) {
              made = { src: await internAsset(s.doc, prepared.dataUri), w: prepared.w, h: prepared.h, ...(prepared.original ? {} : { original: false }) }
              embedded++
              embeddedBytes += prepared.dataUri.length
            }
          } catch { made = null }
        }
        done.set(n, made)
        if (!made) {
          // three different facts, and the report says which
          if (pic?.blob && !keep) declined++
          else if (pic && imageLike(pic.name)) unshown++
          else missing++
        }
      }
      if (made) { Object.assign(b, made); continue }
      // kept as what it was, visibly: never a broken picture
      const name = pic?.name ?? ''
      b.type = 'p'
      delete b.src
      delete b.alt
      b.html = `<em>${escText(t('Image not imported'))}: </em><code>${escText(name.replace(/^.*\//, ''))}</code>${typeof b.caption === 'string' && b.caption ? ` ${b.caption}` : ''}`
      delete b.caption
    }
  }

  // ---- pages ------------------------------------------------------------------------
  const parent = under && s.index.page.has(under) ? under : undefined
  const pages: Page[] = []
  let blocks = 0
  // counted from what was MADE: a one-cell layout table a page uses for
  // spacing is read as its text, and is not a table the report should claim
  let tables = 0
  let truncated = false
  for (const one of read) {
    const bl = one.pasted.blocks as Block[]
    let title = one.title
    // no title of its own: a single heading that opens the page is one
    if (!title && bl[0]?.type === 'h1' && bl.filter((b) => b.type === 'h1').length === 1) {
      title = textOfHtml(bl[0].html ?? '')
      bl.shift()
      for (const b of bl) if (b.parent && !bl.some((x) => x.id === b.parent)) delete b.parent
    }
    if (!title) title = stem(one.file)
    // …and a first line that only repeats the title (a web page's <h1> under
    // its <title>, LibreOffice's title paragraph) is the title, not content
    const key = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase()
    if (bl[0] && /^(p|h1|h2)$/.test(bl[0].type) && !bl.some((b) => b.parent === bl[0].id) && key(textOfHtml(bl[0].html ?? '')) === key(title)) bl.shift()
    // THE security gate, run once over every block, as every import does
    for (const b of bl) {
      if (b.html) b.html = sanitizeInline(b.html)
      if (typeof b.caption === 'string') b.caption = sanitizeInline(b.caption)
      if (b.type === 'table') { const tb = tableOf(b); writeTable(b, { ...tb, rows: tb.rows.map((r) => r.map((c) => sanitizeInline(c))) }) }
    }
    for (const [label, html] of Object.entries(one.pasted.footnotes ?? {})) one.pasted.footnotes![label] = sanitizeInline(html)
    if (one.pasted.truncated) truncated = true
    blocks += bl.length
    tables += bl.filter((b) => b.type === 'table').length
    // an empty document is still a page you can write on (as the Markdown
    // import leaves an empty note)
    if (!bl.length) bl.push({ id: uid('b'), type: 'p', html: '' })
    pages.push({ id: uid('p'), title: title.slice(0, 300), ...(parent ? { parent } : {}), blocks: bl })
  }

  if (pages.length) {
    // ONE commit: the pages and their footnotes, so ⌘Z takes them together
    s.commit(() => {
      for (const one of read) mergeFootnotes(s.doc, one.pasted)
      s.doc.pages.push(...pages)
    })
    s.goToPage(pages[0].id)
    host.repaint()
    host.status(t('Imported'))
  }

  // ---- the report ------------------------------------------------------------------
  const sum = (k: keyof ReadStats) => read.reduce((n, r) => n + r.stats[k], 0)
  host.openOverlay(pages.length ? t('Imported') : t('Nothing was imported'), (card, close) => {
    const lines: string[] = []
    if (pages.length) {
      lines.push(t('{pages} page(s) and {blocks} block(s) added from {files} file(s).', { pages: pages.length, blocks, files: new Set(read.map((r) => r.file)).size }))
      if (tables) lines.push(t('{n} table(s) came across as tables.', { n: tables }))
      if (embedded) lines.push(t('{n} image(s) embedded ({size}).', { n: embedded, size: humanBytes(embeddedBytes) }))
      if (missing) lines.push(t('{n} image(s) could not be opened, so their paths are kept as text. Import again with the image files included.', { n: missing }))
      if (unshown) lines.push(t('{n} picture(s) are in a format a browser cannot show (such as EMF or TIFF), so their file names are kept as text.', { n: unshown }))
      if (declined) lines.push(t('{n} image(s) were left as paths because embedding stopped there.', { n: declined }))
      if (sum('remoteImages')) lines.push(t('Pictures from the web were kept as links — nothing was downloaded'))
      if (sum('footnotes')) lines.push(t('{n} footnote(s) came across as footnotes.', { n: sum('footnotes') }))
      if (sum('comments')) lines.push(t('{n} comment(s) in the documents were left out.', { n: sum('comments') }))
      const lost = sum('equations') + sum('charts') + sum('objects')
      if (lost) lines.push(t('{n} equation(s), chart(s) or embedded object(s) could not come across and were left out.', { n: lost }))
      if (truncated) lines.push(t('A document was longer than {n} blocks; the rest was left out.', { n: String(MAX_BLOCKS) }))
    }
    for (const line of lines) card.append(note(line))
    if (failed.length) {
      card.append(note(t('These files could not be imported:')))
      const ul = document.createElement('ul')
      ul.className = 'sp-note sp-import-failed'
      for (const f of failed.slice(0, 50)) {
        const li = document.createElement('li')
        li.textContent = `${f.name.replace(/^.*\//, '')} — ${refusalText(f.why)}`
        ul.append(li)
      }
      card.append(ul)
    }
    if (pages.length) card.append(note(t('⌘Z removes the imported pages again.')))
    const b = document.createElement('button')
    b.className = 'sp-btn sp-primary'
    b.type = 'button'
    b.textContent = t('Close')
    b.addEventListener('click', close)
    card.append(b)
  })
}

const note = (text: string): HTMLElement => {
  const p = document.createElement('p')
  p.className = 'sp-note'
  p.textContent = text
  return p
}

/** A file name that names a picture, whatever this browser makes of it. */
const imageLike = (name: string): boolean => /\.(emf|wmf|tiff?|svg|pict?|eps|jxr|wdp|heic)$/i.test(name)

function decodeName(src: string): string {
  let s = src.split(/[?#]/)[0]
  try { s = decodeURIComponent(s) } catch { /* as written */ }
  return s.slice(s.lastIndexOf('/') + 1).toLowerCase()
}

function textOfHtml(html: string): string {
  const d = new DOMParser().parseFromString(html, 'text/html')
  return (d.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function refusalText(why: Refusal): string {
  switch (why) {
    case 'too-large': return t('too large to import')
    case 'unsafe': return t('refused: it is built to overwhelm whatever opens it')
    case 'encrypted': return t('it is password-protected')
    case 'not-document': return t('not a Word, OpenDocument or web-page document')
    case 'space': return t('a bento file — import it on its own')
    default: return t('the file is damaged or is not a document')
  }
}

/** For the rig and the agent surface: the caps an import works under. */
export const DOC_LIMITS = { files: MAX_FILES, blocks: MAX_BLOCKS, html: MAX_HTML, paste: LIMITS.blocks } as const
