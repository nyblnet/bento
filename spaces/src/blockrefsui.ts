// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// BLOCK REFERENCES, the browser half: copy a link to a block, follow one to the
// block (scrolled to and flashed), the count beside a block that is referenced,
// the backlinks panel grouped by the block each reference names, the `[[Page#`
// rows of the link picker, and a pasted block link becoming a link.
//
// The decisions live in src/blockrefs.ts, which is pure and rigged in node;
// this file only draws them. It is a module of its own, wired into editor.ts
// with a few lines, because editor.ts is where every concurrent change lands.
//
// UNTRUSTED TEXT ONLY EVER REACHES THE DOM AS TEXT. Page titles, block words
// and ids come out of a file someone mailed you: rows are built with
// textContent, and the one html string this writes (the link a paste inserts)
// is assembled from `esc`-escaped parts.

import { BENTO_MIME, isSource } from './paste.ts'
import type { Store } from './store.ts'
import { t } from './i18n.ts'
import { ICONS } from './icons.ts'
import { esc } from './sanitize.ts'
import { namesOf } from './mentions.ts'
import { headingsOf } from './embed.ts'
import {
  readRef, blockHref, linkWords, wikiRef, refCandidates, groupBacklinks, blockRefCounts, blockPreview,
  type RefCandidate,
} from './blockrefs.ts'
import type { Backlink, Page } from './model.ts'

/** What the editor lends this module, so it stays out of editor internals. */
export interface RefsHost {
  store: Store
  /** the surface the current page was just painted into */
  main(): HTMLElement
  /** go to a link's page and block, opening what hides it (the editor's followAnchor) */
  follow(pageId: string, href: string): void
  /** the editor's popover — anchored on a desktop, a bottom sheet on a phone */
  popover(anchor: HTMLElement, build: (pop: HTMLElement, close: () => void) => void): void
  /** the quiet status line */
  status(msg: string, ms?: number): void
  /** can the reader write into this page right now? */
  editable(): boolean
}

/** How long the arrival flash lasts — the CSS animation's length, plus slack. */
const FLASH_MS = 1900

const iconFor = (type: string): string =>
  Object.hasOwn(ICONS, type) ? ICONS[type as keyof typeof ICONS] : ICONS.text

export class BlockRefsUi {
  private host: RefsHost

  constructor(host: RefsHost) {
    this.host = host
  }

  // ---- copy ----------------------------------------------------------------

  /**
   * Put a link to one block on the clipboard, in two forms at once.
   *
   * `text/html` is the in-space link — `<a href="#p/<page>/<block>">` and the
   * block's own words — which this app (and any rich editor) pastes as a link.
   * `text/plain` is the form a link takes everywhere else: the wikilink an
   * Obsidian vault, a Markdown file or this app's own paste handler reads,
   * `[[Page#^id]]` (or `[[Page#Heading]]` for a heading). A copy event is the
   * one route that sets both: `navigator.clipboard.write` with html needs a
   * permission prompt in some browsers and none of the fallbacks keep html.
   */
  copyLink(blockId: string): boolean {
    const s = this.host.store
    const at = s.index.block.get(blockId)
    if (!at) return false
    const page = s.index.page.get(at.pageId)
    const href = blockHref(at.pageId, blockId)
    const ref = wikiRef(page, blockId)
    const plainText = ref ? `[[${ref}]]` : href
    const html = `<a href="${esc(href)}">${esc(linkWords(s.doc, at.pageId, blockId))}</a>`
    let done = false
    const onCopy = (e: ClipboardEvent) => {
      if (!e.clipboardData) return
      e.clipboardData.setData('text/plain', plainText)
      e.clipboardData.setData('text/html', html)
      e.preventDefault()
      done = true
    }
    document.addEventListener('copy', onCopy, true)
    try { document.execCommand('copy') } catch { /* fall through to the async API */ }
    document.removeEventListener('copy', onCopy, true)
    if (!done) void navigator.clipboard?.writeText(plainText).catch(() => { /* nothing more to try */ })
    this.host.status(t('Link to block copied'))
    this.flash(blockId)
    return true
  }

  // ---- follow ----------------------------------------------------------------

  /**
   * After a `#p/…` link has taken the reader to its PAGE, take them to the
   * block: scrolled to the middle of the view and flashed in the accent, so the
   * eye lands on it. A block that is gone leaves them on the page with a quiet
   * note — the link degrades, it never throws and never does nothing.
   */
  reveal(href: string): void {
    const s = this.host.store
    const ref = readRef(href, s.index)
    if (!ref?.block || ref.page !== s.pageId) return
    if (ref.missing) { this.host.status(t('That block is no longer on this page — here is the page'), 3200); return }
    this.flash(ref.block, true)
  }

  /** Follow a `#p/…` href to its page, and to its block when it names one. */
  follow(href: string): void {
    const s = this.host.store
    const ref = readRef(href, s.index)
    if (!ref) return
    this.host.follow(ref.page, href)
  }

  /**
   * Scroll to a block on the page in view and flash it. A block folded inside
   * a closed toggle is shown for the visit — in the DOM only: opening a toggle
   * is an edit, and following a link is not.
   */
  private flash(blockId: string, scroll = false): void {
    const node = this.host.main().querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`)
    if (!node) return
    for (let up: HTMLElement | null = node.parentElement; up; up = up.parentElement) {
      if (up.hidden && up.matches('.sp-toggle-body, .sp-th-body')) up.hidden = false
    }
    if (scroll) {
      const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      node.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
    }
    node.classList.remove('sp-ref-flash')
    // a re-flash of the same block restarts the animation rather than being lost
    void node.offsetWidth
    node.classList.add('sp-ref-flash')
    setTimeout(() => node.classList.remove('sp-ref-flash'), FLASH_MS)
  }

  // ---- the badge -----------------------------------------------------------

  /**
   * Rebuild the reference counts for the page on screen: beside every block
   * that something else names, a small mark with how many places do. Derived
   * at paint, never stored — a count in the file goes stale in somebody else's
   * copy the moment they type. Editor-only, like the comment markers whose
   * margin it shares (the editor holds that gate).
   */
  refresh(): void {
    const s = this.host.store
    const main = this.host.main()
    for (const old of main.querySelectorAll('.sp-ref-mark')) old.remove()
    const page = s.page
    if (!page) return
    for (const [blockId, refs] of blockRefCounts(s.index, page.id)) {
      const node = main.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`)
      if (!node) continue
      const n = new Set(refs.map((r) => r.blockId)).size
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'sp-ref-mark'
      b.contentEditable = 'false'
      b.innerHTML = ICONS.link
      const count = document.createElement('span')
      count.textContent = String(n)
      b.append(count)
      const label = n === 1 ? t('1 place links to this block') : t('{n} places link to this block', { n })
      b.title = label
      b.setAttribute('aria-label', label)
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        e.preventDefault()
        this.host.popover(b, (pop, close) => this.refList(pop, refs, close))
      })
      node.append(b)
    }
  }

  /** The places that link to one block, each a way to go there. */
  private refList(pop: HTMLElement, refs: Backlink[], close: () => void): void {
    pop.classList.add('sp-ref-pop')
    const head = document.createElement('div')
    head.className = 'sp-ref-pophead'
    head.textContent = t('Linked from')
    const list = document.createElement('ul')
    list.className = 'sp-results'
    const s = this.host.store
    const seen = new Set<string>()
    for (const r of refs) {
      if (seen.has(r.blockId)) continue
      seen.add(r.blockId)
      const from = s.index.page.get(r.pageId)
      if (!from) continue
      const li = document.createElement('li')
      li.append(resultRow(ICONS.page, from.title || t('Untitled'), blockPreview(s.index.block.get(r.blockId)?.block, 90), () => {
        close()
        this.follow(blockHref(r.pageId, r.blockId))
      }))
      list.append(li)
    }
    pop.append(head, list)
    pop.querySelector<HTMLElement>('.sp-result')?.focus()
  }

  // ---- the backlinks panel -----------------------------------------------

  /**
   * "Linked from", in two parts: the places that link to the PAGE, then one
   * group per BLOCK of the page something names, in page order — so before
   * rewriting a paragraph an author sees who quotes exactly that paragraph.
   * Every source opens AT the referencing block, not at the top of its page.
   */
  panel(pageId: string): HTMLElement {
    const s = this.host.store
    const box = document.createElement('section')
    box.className = 'sp-backlinks'
    const groups = groupBacklinks(s.index, pageId)
    if (!groups.page.length && !groups.blocks.length) return box
    const h = document.createElement('h2')
    h.className = 'sp-backlinks-h'
    h.textContent = t('Linked from')
    box.append(h)

    // The PAGE's references list each source page once, as the panel always
    // has. A BLOCK's list every place that names it, so the group agrees with
    // the count beside the block — three references there, three rows here.
    const sources = (refs: Backlink[], each: 'page' | 'block'): HTMLElement => {
      const ul = document.createElement('ul')
      ul.className = 'sp-backlink-list'
      const seen = new Set<string>()
      for (const r of refs) {
        const key = each === 'page' ? r.pageId : r.blockId
        if (seen.has(key)) continue
        seen.add(key)
        const from = s.index.page.get(r.pageId)
        if (!from) continue
        const li = document.createElement('li')
        const a = document.createElement('a')
        a.href = blockHref(from.id, r.blockId)
        a.textContent = from.title || t('Untitled')
        a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.follow(a.getAttribute('href')!) })
        li.append(a)
        const snippet = blockPreview(s.index.block.get(r.blockId)?.block, 120)
        if (snippet) {
          const sn = document.createElement('span')
          sn.className = 'sp-snippet'
          sn.textContent = snippet
          li.append(sn)
        }
        ul.append(li)
      }
      return ul
    }

    if (groups.page.length) box.append(sources(groups.page, 'page'))
    for (const g of groups.blocks) {
      const wrap = document.createElement('div')
      wrap.className = 'sp-backlink-group'
      wrap.dataset.target = g.blockId
      const to = document.createElement(g.block ? 'a' : 'div')
      to.className = 'sp-backlink-to'
      const ico = document.createElement('span')
      ico.className = 'sp-backlink-ico'
      ico.innerHTML = iconFor(g.block?.type ?? 'text')
      const words = document.createElement('span')
      if (g.block) {
        const a = to as HTMLAnchorElement
        a.href = blockHref(pageId, g.blockId)
        words.textContent = blockPreview(g.block, 90) || t('This block')
        a.title = t('Go to this block')
        a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.reveal(a.getAttribute('href')!) })
      } else {
        to.classList.add('sp-dead')
        words.textContent = t('A block that is no longer on this page')
      }
      to.append(ico, words)
      wrap.append(to, sources(g.refs, 'block'))
      box.append(wrap)
    }
    return box
  }

  // ---- paste ----------------------------------------------------------------

  /**
   * A block link pasted into a block becomes a LINK, not the text of one.
   *
   * Recognised: what `copyLink` writes as plain text (`[[Page#^id]]`,
   * `[[Page#Heading]]`, with or without `|words`), the same for a plain
   * `[[Page]]`, and a bare `#p/…` href. Each must resolve in THIS space; text
   * that does not is left to the ordinary paste, untouched. Words selected
   * when pasting become the link's words, as Notion does.
   */
  onPaste(e: ClipboardEvent): void {
    if (!this.host.editable()) return
    const dt = e.clipboardData
    // Blocks copied from a space paste as blocks (clipboard.ts). A page card's
    // plain text is `[[Page]]` too, and it is a card that was copied.
    if (!dt || dt.files?.length || dt.types.includes(BENTO_MIME)) return
    const hostEl = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>('[data-edit]')
    const s = this.host.store
    if (!hostEl || isSource(s.block(hostEl.dataset.edit ?? '')?.type ?? '')) return
    const ref = this.pasted(dt.getData('text/plain').trim())
    if (!ref) return
    e.preventDefault()
    const sel = window.getSelection()
    const picked = sel && !sel.isCollapsed && hostEl.contains(sel.anchorNode) ? sel.toString().trim() : ''
    const words = picked || ref.words || (ref.block ? linkWords(s.doc, ref.page, ref.block, s.pageId) : s.index.page.get(ref.page)?.title || t('Untitled'))
    const href = ref.block ? blockHref(ref.page, ref.block) : `#p/${ref.page}`
    // ITS OWN UNDO STEP: whatever was being typed closes first, and the
    // insertion closes after itself, so ⌘Z takes away the link and only it.
    s.endRun()
    document.execCommand('insertHTML', false, `<a href="${esc(href)}">${esc(words)}</a>${picked ? '' : '&nbsp;'}`)
    s.endRun()
  }

  /** A pasted string as a reference into this space, or null. */
  private pasted(text: string): { page: string; block?: string; words?: string } | null {
    if (!text || text.length > 600 || /\n/.test(text)) return null
    const s = this.host.store
    if (/^#p\/\S+$/.test(text)) {
      const r = readRef(text, s.index)
      if (!r) return null
      return r.block && !r.missing ? { page: r.page, block: r.block } : { page: r.page }
    }
    const m = /^\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]$/.exec(text)
    if (!m) return null
    const inner = m[1]
    const words = m[2]?.trim() || undefined
    const hash = inner.indexOf('#')
    const name = (hash < 0 ? inner : inner.slice(0, hash)).trim().toLowerCase()
    const frag = hash < 0 ? '' : inner.slice(hash + 1).trim()
    const page: Page | undefined = name
      ? s.doc.pages.find((p) => !s.index.trashed.has(p.id) && namesOf(p).some((n) => String(n).trim().toLowerCase() === name))
      : s.page
    if (!page) return null
    if (frag.startsWith('^')) {
      const id = frag.slice(1)
      return page.blocks.some((b) => b.id === id) ? { page: page.id, block: id, ...(words ? { words } : {}) } : { page: page.id, ...(words ? { words } : {}) }
    }
    if (frag) {
      const want = frag.split('#').pop()!.replace(/\s+/g, ' ').toLowerCase()
      const h = headingsOf(page).find((x) => x.text.toLowerCase() === want)
      if (h) return { page: page.id, block: h.id, ...(words ? { words } : {}) }
    }
    return { page: page.id, ...(words ? { words } : {}) }
  }
}

// ---- the picker ---------------------------------------------------------------

/** One row in the shape of the app's other result lists (`.sp-result`). */
function resultRow(icon: string, label: string, sub: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.className = 'sp-result'
  b.type = 'button'
  const ico = document.createElement('span')
  ico.className = 'sp-result-ico'
  ico.innerHTML = icon
  const txt = document.createElement('span')
  txt.className = 'sp-result-txt'
  const strong = document.createElement('strong')
  strong.textContent = label
  txt.append(strong)
  if (sub) {
    const span = document.createElement('span')
    span.textContent = sub
    txt.append(span)
  }
  b.append(ico, txt)
  b.addEventListener('click', run)
  return b
}

/**
 * Fill a picker's list with what `[[Page#…` offers — the page's headings, or
 * after `#^` its blocks — and return true; return false for a query with no
 * `#`, which is the caller's ordinary page search.
 */
export function fillRefRows(
  list: HTMLElement,
  store: Store,
  query: string,
  choose: (c: RefCandidate) => void,
  opts: { exclude?: string; only?: 'block' | 'heading'; noHereHeadings?: boolean } = {},
): boolean {
  const found = refCandidates(store.doc, query, store.pageId, namesOf)
  if (!found) return false
  list.replaceChildren()
  const rows = found.filter((c) => c.blockId !== opts.exclude && (!opts.only || c.kind === opts.only) &&
    // a SECTION of the page being edited would embed the page inside itself
    !(opts.noHereHeadings && c.kind === 'heading' && c.pageId === store.pageId))
  for (const c of rows) {
    const li = document.createElement('li')
    const where = c.pageId === store.pageId ? t('This page') : c.pageTitle
    li.append(resultRow(iconFor(c.type), c.label,
      c.kind === 'heading' ? t('Heading on {page}', { page: where }) : t('Block on {page}', { page: where }),
      () => choose(c)))
    list.append(li)
  }
  if (!rows.length) {
    const li = document.createElement('li')
    li.className = 'sp-noresult'
    li.textContent = query.includes('#^') ? t('No block on that page matches') : t('No heading on that page matches')
    list.append(li)
  }
  return true
}

/** The one line under a picker that says the `#` and `#^` forms exist. */
export function refHint(embed = false): HTMLElement {
  const p = document.createElement('p')
  p.className = 'sp-ref-hint'
  p.textContent = embed
    ? t('Type Page#^ to embed one block of a page')
    : t('Type Page# for a heading, Page#^ for one block')
  return p
}
