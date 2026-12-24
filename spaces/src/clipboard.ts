// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The editor's side of the clipboard: the `paste`, `copy` and `cut` events,
// turned into ONE store commit each.
//
// The conversions live in paste.ts and are pure; this file only reads the
// event, decides what kind of paste it is, and lands the result where the
// caret was. Its own module rather than more of editor.ts so the clipboard is
// one place to read — editor.ts only forwards three events here.
//
// ONE USER ACTION = ONE COMMIT = ONE UNDO. A paste of forty blocks is one
// ⌘Z, and so is a cut. Everything asynchronous (hashing embedded pictures)
// happens BEFORE the commit, exactly as an inserted image does it
// (editor.placeImage), so the bytes and the blocks that point at them land in
// one synchronous mutation that the CRDT sees as one change.

import { inColumns } from './columns.ts'
import type { Block, Page } from './model'
import type { Store } from './store'
import { canonicalize, sanitizeInline, externalHref, inertBody } from './sanitize'
import { canonicalMarks, applyMark, linkAttrs, offsetsOf, rangeAt } from './marks'
import { readInline } from './tags.ts'
import { internAsset } from './assets'
import { markdownContext } from './about'
import { definitionLines } from './footnotes.ts'
import { htmlToMd } from './marks.ts'
import { nameIndex, nameKey } from './mentions.ts'
import { t } from './i18n'
import {
  BENTO_MIME, fromHtml, fromInternal, fromPlain, fromText, toHtml, toInternal, toMarkdown, spliceInto,
  mergeFootnotes, cutBlocks, copyOf, withDescendants, type Pasted, type Covered, type Landing, isSource, tidyColumns } from './paste.ts'
import { placeNewCard } from './canvas.ts'

/** What the clipboard needs from the editor. */
export interface ClipHost {
  store: Store
  /** the editor's page surface */
  main: HTMLElement
  /** repaint the page in view after a commit */
  paint(): void
  /** a one-line message the reader should see */
  notice(msg: string): void
  /** false in a locked space and in reading view: copy, never change */
  editable(): boolean
}

/** Two clipboard flavours that are not text: Chrome's own for VS Code. */
const VSCODE = 'vscode-editor-data'

/** Inline html of a DOM fragment, the way a block host is read. */
function fragmentHtml(frag: DocumentFragment): string {
  const box = document.createElement('div')
  box.append(frag)
  // Wrapped, because the html parser under sanitizeInline drops whitespace
  // that comes before any element — and " delta", the half of a line after a
  // caret, must keep its space. A bare span is no mark, so it leaves no trace.
  return canonicalMarks(sanitizeInline(`<span>${readInline(box)}</span>`))
}

/** The host's html either side of a range (the range itself taken out). */
function aroundRange(host: HTMLElement, r: Range): [string, string] {
  const head = document.createRange()
  head.selectNodeContents(host)
  head.setEnd(r.startContainer, r.startOffset)
  const tail = document.createRange()
  tail.selectNodeContents(host)
  tail.setStart(r.endContainer, r.endOffset)
  // a line emptied by a cut holds the engine's own placeholder <br>, which is
  // nobody's text: kept, it became a line break after everything pasted
  if (!host.textContent && host.childNodes.length === 1 && host.firstChild!.nodeName === 'BR') return ['', '']
  return [fragmentHtml(head.cloneContents()), fragmentHtml(tail.cloneContents())]
}

/** Put the caret at a text offset in a block, after the repaint has landed. */
function land(host: ClipHost, at: Landing): void {
  const go = () => {
    const el = host.main.querySelector<HTMLElement>(`[data-edit="${CSS.escape(at.id)}"]`)
    if (!el) return
    el.focus()
    const sel = getSelection()
    if (!sel) return
    let r: Range
    try { r = rangeAt(el, at.offset, at.offset) } catch { r = document.createRange() }
    // an empty line has no text node for rangeAt to stand in
    if (!el.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(el); r.collapse(false) }
    sel.removeAllRanges()
    sel.addRange(r)
  }
  // A hidden tab starves requestAnimationFrame (CLAUDE.md), so a timer backs it.
  let done = false
  const once = () => { if (!done) { done = true; go() } }
  if (document.visibilityState === 'hidden') setTimeout(once, 0)
  else { requestAnimationFrame(once); setTimeout(once, 120) }
}

/**
 * Was this paste asked for as PLAIN TEXT — ⇧⌘V (or ⌥⇧⌘V) / Ctrl+Shift+V? The browser
 * already hands such a paste only text/plain, but nothing on the event says
 * which key raised it, and plain text is otherwise read as Markdown when it
 * looks like Markdown. So the key is noted as it goes down, and a paste in
 * the same moment is taken line for line.
 */
let plainKeyAt = 0
const plainAsked = (): boolean => Date.now() - plainKeyAt < 1000
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    // every ⌘V notes itself, so a plain ⌘V right after a ⇧⌘V is not plain
    if ((e.metaKey || e.ctrlKey) && (e.key === 'v' || e.key === 'V' || e.code === 'KeyV')) plainKeyAt = e.shiftKey ? Date.now() : 0
  }, true)
}

/** What a paste could read on this clipboard, in order of fidelity. */
function readClipboard(host: ClipHost, dt: DataTransfer): Pasted | null {
  const s = host.store
  const names = nameIndex(s.doc).byName
  const ctx = {
    pageByName: (name: string) => names.get(nameKey(name)),
    pageExists: (id: string) => s.index.page.has(id),
    assetExists: (key: string) => typeof s.doc.assets?.[key] === 'string',
  }
  const plain = plainAsked()
  // 1. another space (or this one): lossless, and rebuilt field by field
  const internal = plain ? '' : dt.getData(BENTO_MIME)
  if (internal) {
    const got = fromInternal(internal, ctx)
    if (got) return got
  }
  const html = plain ? '' : dt.getData('text/html')
  const text = dt.getData('text/plain')
  // 2. rich text — unless it is only a picture, which the file path takes
  if (html) {
    let lang: string | undefined
    try { lang = (JSON.parse(dt.getData(VSCODE) || '{}') as { mode?: unknown }).mode as string | undefined } catch { lang = undefined }
    // Markdown SOURCE copied from a code editor is Markdown, not a code block
    // "Copy image" puts the picture AND an <img> tag on the clipboard: with
    // no words in the html, the file is what was meant (the editor's file path)
    if (dt.files?.length && !inertBody(html).textContent?.trim()) return null
    if (!(lang === 'markdown' && text)) {
      const got = fromHtml(html, { ...ctx, codeLang: typeof lang === 'string' ? lang : undefined })
      if (got.blocks.length) return got
    }
  }
  // 3. plain text: Markdown when it reads as Markdown, else a paragraph a line
  if (text) {
    // ⇧⌘V is "paste as plain text": the lines as they are, no Markdown read in
    const got = plain ? fromPlain(text) : fromText(text, ctx)
    return got.blocks.length ? got : null
  }
  return null
}

/**
 * A paste into a block. True when it was handled here; false leaves the event
 * to the browser (a single line of plain text, which the typing run takes
 * exactly as it always has) or to the editor's file path (a picture).
 */
export function handlePaste(e: ClipboardEvent, host: ClipHost): boolean {
  const s = host.store
  const dt = e.clipboardData
  if (!dt || !host.editable()) return false
  const active = document.activeElement as HTMLElement | null
  const el = active?.closest<HTMLElement>('[data-edit]')
  if (!el || !host.main.contains(el)) return false
  const id = el.dataset.edit!
  const b = s.block(id)
  const page = s.page
  if (!b || !page || !page.blocks.includes(b)) return false
  const sel = getSelection()
  const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null
  if (!range || !el.contains(range.startContainer) || !el.contains(range.endContainer)) return false
  const text = dt.getData('text/plain')
  const plain = plainAsked()
  const internal = plain ? '' : dt.getData(BENTO_MIME)

  // SOURCE CODE TAKES TEXT. A code block's html is its text, so a paste there
  // is the clipboard's plain text and nothing else, whatever else it carries.
  if (isSource(b.type)) {
    if (!text) return false
    e.preventDefault()
    document.execCommand('insertText', false, text)
    return true
  }

  // A WEB ADDRESS PASTED OVER SELECTED WORDS LINKS THEM.
  const url = !internal && !range.collapsed && /^\S+$/.test(text.trim()) ? externalHref(text.trim()) : ''
  if (url) {
    const at = offsetsOf(el, range)
    if (at && at.end > at.start) {
      e.preventDefault()
      s.commit(() => { b.html = canonicalize(applyMark(b.html ?? '', at.start, at.end, 'a', { op: 'on', attrs: linkAttrs(url) })) }, { structure: false })
      host.paint()
      land(host, { id, offset: at.end })
      return true
    }
  }

  // One line of plain text with no richer flavour: the browser's own insert,
  // inside the typing run — what a paste of a word has always done.
  if (!internal && (plain || !dt.getData('text/html')) && !/[\r\n]/.test(text.trim())) return false

  const pasted = readClipboard(host, dt)
  if (!pasted || !pasted.blocks.length) return false
  tidyColumns(pasted.blocks, inColumns(page.blocks, id))
  e.preventDefault()
  // The caret, taken NOW: the commit below may wait for pictures to hash.
  const [before, after] = aroundRange(el, range)
  void commitPaste(host, id, before, after, pasted, b.html ?? '')
  return true
}

async function commitPaste(host: ClipHost, id: string, before: string, after: string, pasted: Pasted, was: string): Promise<void> {
  const s = host.store
  // Embedded pictures go into the asset pool first (content-addressed, so a
  // picture pasted twice is stored once), as every inserted image does.
  const keyed = new Map<string, string>()
  try {
    for (const [key, data] of Object.entries(pasted.assets ?? {})) keyed.set(`asset:${key}`, await internAsset(s.doc, data))
    for (const b of pasted.blocks) {
      for (const k of ['src', 'poster', 'image'] as const) {
        const v = b[k]
        if (typeof v !== 'string') continue
        if (v.startsWith('data:')) b[k] = await internAsset(s.doc, v)
        else if (keyed.has(v)) b[k] = keyed.get(v)
      }
    }
  } catch {
    host.notice(t('That paste could not be read'))
    return
  }
  const b = s.block(id)
  const page = s.page
  if (!b || !page || !page.blocks.includes(b)) return
  // A LINE THAT CHANGED WHILE THE PICTURES HASHED — a collaborator's edit
  // landed in the meantime — is not split at a caret measured in its old
  // text, which would write that old text back over theirs: the paste goes
  // in after the line as it now is.
  if ((b.html ?? '') !== was) { before = b.html ?? ''; after = '' }
  let at: Landing = { id, offset: 0 }
  s.commit(() => {
    mergeFootnotes(s.doc, pasted)
    at = spliceInto(page, b, before, after, pasted.blocks as Block[])
    // a card pasted onto a canvas is placed in a free spot, as a new card is
    // (canvas.ts placeNewCard) — never stacked on the card it was pasted from
    for (const p of pasted.blocks) if (typeof p.x !== 'number' && page.blocks.includes(p)) placeNewCard(page, p)
  })
  host.paint()
  land(host, at)
  if (pasted.truncated) host.notice(t('Pasted the first {n} blocks — the rest was too long for one paste', { n: String(pasted.blocks.length) }))
  else if (pasted.remoteImages) host.notice(t('Pictures from the web were kept as links — nothing was downloaded'))
}

/**
 * What a selection covers, when it crosses blocks — null when it lies inside
 * one block's text (the browser's own copy is right there) or outside the page.
 */
function coveredBy(host: ClipHost, range: Range): { covered: Covered; head?: string; tail?: string } | null {
  const s = host.store
  const page = s.page
  if (!page) return null
  const inOne = (n: Node) => (n instanceof HTMLElement ? n : n.parentElement)?.closest('[data-edit],[data-cell],[data-page-title],[data-edit-note]')
  const a = inOne(range.startContainer), z = inOne(range.endContainer)
  if (a && a === z) return null
  if (!host.main.contains(range.commonAncestorContainer)) return null
  const hit: string[] = []
  for (const b of page.blocks) {
    const node = host.main.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(b.id)}"]`)
    if (!node) continue
    const own = node.querySelector<HTMLElement>(`[data-edit="${CSS.escape(b.id)}"]`) ?? node
    if (range.intersectsNode(own)) hit.push(b.id)
  }
  // A SELECTION THAT ONLY TOUCHES AN EDGE LINE does not take it. A triple
  // click on a paragraph selects to offset 0 of the NEXT line, and a drag
  // that starts after a line's last letter begins at its end: neither means
  // that line, and taking it copied an empty "##" after the paragraph.
  const partOf = (el: HTMLElement): string => {
    const r = document.createRange()
    r.selectNodeContents(el)
    if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset)
    if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset)
    return r.collapsed ? '' : r.toString()
  }
  const textHost = (id: string) => host.main.querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)
  while (hit.length > 1) {
    const h = textHost(hit[hit.length - 1])
    if (!h || partOf(h)) break
    hit.pop()
  }
  while (hit.length > 1) {
    const h = textHost(hit[0])
    if (!h || partOf(h)) break
    hit.shift()
  }
  if (!hit.length) return null
  // what is left is one line of text: the browser's own copy is right there
  if (hit.length === 1 && textHost(hit[0])) return null
  // INSIDE ONE BLOCK THAT HAS NO TEXT OF ITS OWN — across a table's cells, a
  // board's cards, an embedded page — the selection is the reader's text, not
  // the block: the browser's own copy is the right one there
  if (hit.length === 1 && !host.main.querySelector(`[data-edit="${CSS.escape(hit[0])}"]`)) {
    const node = host.main.querySelector(`[data-block-id="${CSS.escape(hit[0])}"]`)
    if (node?.contains(range.startContainer) && node.contains(range.endContainer)) return null
  }
  const hostOf = (id: string) => host.main.querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)
  const first = hostOf(hit[0]), last = hostOf(hit[hit.length - 1])
  const covered: Covered = { ids: [] }
  let head: string | undefined, tail: string | undefined
  // A SELECTION THAT STARTS OR ENDS INSIDE A LINE takes only its part of it
  if (first && first.contains(range.startContainer) && hit.length > 1) {
    const [keep] = aroundRange(first, range)
    const r = document.createRange()
    r.selectNodeContents(first)
    r.setStart(range.startContainer, range.startOffset)
    head = fragmentHtml(r.cloneContents())
    covered.head = { id: hit[0], keep }
  }
  if (last && last.contains(range.endContainer) && hit.length > 1) {
    const r = document.createRange()
    r.selectNodeContents(last)
    r.setEnd(range.endContainer, range.endOffset)
    tail = fragmentHtml(r.cloneContents())
    const [, keep] = aroundRange(last, range)
    covered.tail = { id: hit[hit.length - 1], keep }
  }
  // a whole block carries what it holds, folded or not; a partly selected
  // line is only its words
  const whole = hit.filter((id) => id !== covered.head?.id && id !== covered.tail?.id)
  const all = new Set(withDescendants(page, whole))
  if (covered.head) all.add(covered.head.id)
  if (covered.tail) all.add(covered.tail.id)
  covered.ids = page.blocks.filter((b) => all.has(b.id)).map((b) => b.id)
  return { covered, head, tail }
}

/** The three flavours, for blocks already copied out of the document (paste.ts copyOf). */
function write(dt: DataTransfer, s: Store, page: Page, blocks: Block[]): void {
  let md = toMarkdown(blocks, markdownContext(s, page))
  const notes = definitionLines(s.doc, { ...page, blocks }, htmlToMd)
  if (notes.length) md += `\n${notes.join('\n')}\n`
  dt.setData('text/plain', md)
  dt.setData('text/html', toHtml(blocks, s.doc))
  dt.setData(BENTO_MIME, toInternal(blocks, s.doc))
}

/**
 * Put these blocks of the page in view on the clipboard, with what is nested in
 * them: a block SELECTION's ⌘C (blocksel.ts), in the same three flavours as
 * every other copy, so it pastes back as the blocks it was.
 */
export function copyBlocks(e: ClipboardEvent, s: Store, ids: readonly string[]): boolean {
  const page = s.page
  if (!page || !e.clipboardData) return false
  const blocks = copyOf(page, { ids: withDescendants(page, [...ids]) }, {})
  if (!blocks.length) return false
  e.preventDefault()
  write(e.clipboardData, s, page, blocks)
  return true
}

/**
 * Copy — or cut — blocks: Markdown as the plain text, html for other
 * programs, and the bento flavour for another space. A cut takes them out in
 * the same gesture, as one commit.
 *
 * WHICH blocks, in order of how explicitly they were asked for: the block
 * menu's Copy (copyBlock below), a selection that crosses blocks, then the
 * store's block-level selection. A selection inside one line of text is the
 * browser's own copy and is left alone.
 */
export function handleCopy(e: ClipboardEvent, host: ClipHost, cut: boolean): boolean {
  const dt = e.clipboardData
  const s = host.store
  const page = s.page
  if (!dt || !page) return false
  const sel = getSelection()
  let found: { covered: Covered; head?: string; tail?: string } | null = null
  if (asked) {
    found = { covered: { ids: withDescendants(page, asked) } }
  } else if (sel && sel.rangeCount && !sel.isCollapsed) {
    found = coveredBy(host, sel.getRangeAt(0))
  }
  // selected BLOCKS are blocksel.ts's: it answers its own ⌘C and ⌘X (copyBlocks)
  if (!found || !found.covered.ids.length) return false
  const blocks = copyOf(page, found.covered, { head: found.head, tail: found.tail })
  if (!blocks.length) return false
  e.preventDefault()
  write(dt, s, page, blocks)
  if (cut && host.editable()) {
    let at: Landing | null = null
    s.commit(() => { at = cutBlocks(page, found!.covered) })
    sel?.removeAllRanges()
    host.paint()
    if (at) land(host, at)
  }
  return true
}

/** The blocks the block menu asked to copy, while its copy runs. */
let asked: string[] | null = null

/**
 * Copy one block — and everything nested in it — from its menu. Through the
 * browser's own copy command, so the three flavours are written by
 * handleCopy exactly as ⌘C writes them; a click is the user gesture that
 * command needs.
 */
export function copyBlock(id: string): boolean {
  asked = [id]
  try { return document.execCommand('copy') } catch { return false } finally { asked = null }
}
