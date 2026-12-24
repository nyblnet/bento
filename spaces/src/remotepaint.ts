// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SOMEBODY ELSE'S EDIT, DRAWN WITHOUT TOUCHING WHAT YOU ARE DOING.
//
// Every remote edit used to empty the page and build it again. The element with
// the caret in it went too, so the next letters typed landed on nothing: 40 of
// 40 lost in a measured run, with nothing said. The rule here:
//
//   · Only the blocks the edit changed are drawn again (store.arrival). The
//     others keep their elements, listeners, selection and playing video.
//   · A block's EDITABLE HOST is never replaced while the block keeps its kind.
//     When its words changed under the caret, the new words go into the same
//     element and the caret goes back beside the letter it stood beside. The
//     sync engine names every letter, so that is not a guess (remotetext.ts).
//   · Blocks that come, go or move are put in around the rest. The element with
//     the caret is the one that stays put; the others move around it.
//   · What is worked out FROM other blocks (a view, an embed, a contents list,
//     a sum, footnotes, backlinks) follows a moment later (`settle`), and never
//     while you are using it.
//   · Where a whole redraw is the only way, the caret, the selection and the
//     scroll position are put back by block id and letter.
//
// What must not change at all for a while (a word being composed, a drag, a
// menu opened from the caret) is held earlier: sync/session.ts `mayApply`.

import { tokenize } from '../../kernel/src/sync/crdt.ts'
import { tableOf, type Block, type Page } from './model.ts'
import type { Store } from './store.ts'
import type { Arrival, PageChange } from './arrival.ts'
import { alignGrids, htmlUnits, letterBefore, matchTokens, moveUnit, unitAfter, unitsOf, type Letter } from './remotetext.ts'
import { readInline } from './tags.ts'

export interface RemotePaintHost {
  store: Store
  main(): HTMLElement
  /** the page root drawn now */
  view(): HTMLElement | null
  /** draw the page's blocks again, unwired: `ids` asks for those alone, in a holder */
  render(page: Page, only: Block | null): ParentNode
  /** attach the editor to freshly drawn nodes under `holder` */
  wire(holder: HTMLElement): void
  /** the whole page, as after a local change */
  repaint(): void
  /** marks and folds over the page: comments, block references, sections, selected blocks */
  dress(): void
  /** the page's foot, drawn again: footnotes, backlinks, unlinked mentions */
  foot(page: Page): { notes: HTMLElement | null; tail: HTMLElement[] }
  letters(pageId: string, blockId: string): readonly Letter[] | null
  /** this copy's name in a letter's id */
  actor(): string
  /** what this person has written in a block (or a cell, or a diagram) since they
   *  entered it, and how much of that is before the caret */
  written(seat: Pick<Seat, 'kind' | 'id'>, html: string, caret: { u: number; letter: string | null }): { html: string; before: number }
  /** change text on this copy's own account, as an ordinary edit once the sync is done */
  mend(fn: () => void): void
  /** a diagram's source is open: put the new text in it. False when it is not. */
  source(id: string, before: string, after: string): boolean
  /** run `fn` with the editor's own input and blur handlers standing down */
  quiet(fn: () => void): void
  /** a menu, dialog or picker is open over the page */
  busy(): boolean
  /** the block being edited is gone from the page */
  lost(seat: Seat, change: PageChange | undefined): void
}

/** Where the keyboard is: which editable place, and between which letters. */
export interface Seat {
  /** 'source' is a diagram's open source field */
  kind: 'block' | 'cell' | 'title' | 'note' | 'source'
  /** the page it is on */
  page: string
  id: string
  r?: number
  c?: number
  a: Point
  f: Point
  html: string
  focused: boolean
  /** the block it is in, and the blocks before that one, nearest first */
  block?: Block
  prev: string[]
  /** for each token of `html`, whether this copy wrote it */
  own?: boolean[]
  /** what they have written in it since they entered it */
  wrote?: { html: string; before: number }
}
interface Point { u: number; letter: string | null; seat?: { kind: Seat['kind']; id: string } }

const q = (s: string): string => CSS.escape(s)
const SEATS = '[data-edit],[data-cell],[data-page-title],[data-edit-note]'

const seatOf = (h: HTMLElement): Pick<Seat, 'kind' | 'id' | 'r' | 'c'> =>
  h.dataset.edit !== undefined ? { kind: 'block', id: h.dataset.edit }
    : h.dataset.cell !== undefined ? { kind: 'cell', id: h.dataset.cell, r: Number(h.dataset.r), c: Number(h.dataset.c) }
      : h.dataset.pageTitle !== undefined ? { kind: 'title', id: h.dataset.pageTitle }
        : { kind: 'note', id: h.dataset.editNote ?? '' }

const hostOf = (root: ParentNode, s: Pick<Seat, 'kind' | 'id' | 'r' | 'c'>): HTMLElement | null =>
  root.querySelector<HTMLElement>(
    s.kind === 'block' ? `[data-edit="${q(s.id)}"]`
      : s.kind === 'cell' ? `[data-cell="${q(s.id)}"][data-r="${s.r}"][data-c="${s.c}"]`
        : s.kind === 'source' ? `[data-block-id="${q(s.id)}"] .sp-dg-src`
        : s.kind === 'title' ? `[data-page-title="${q(s.id)}"]` : `[data-edit-note="${q(s.id)}"]`)

// ---- positions in a host -----------------------------------------------------

/** Units (remotetext.ts) before a DOM position. */
export function unitAt(host: HTMLElement, node: Node, off: number): number {
  const r = document.createRange()
  r.setStart(host, 0)
  r.setEnd(node, off)
  const text = r.toString().length
  return host.querySelector('br') ? text + r.cloneContents().querySelectorAll('br').length : text
}

/** The DOM position `u` units into a host: at the end of the letter before it. */
export function pointAt(host: HTMLElement, u: number): [Node, number] {
  let n = 0
  let last: [Node, number] = [host, 0]
  const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let x = w.nextNode(); x; x = w.nextNode()) {
    if (x.nodeType === Node.TEXT_NODE) {
      const len = (x as Text).length
      if (n + len >= u) {
        // a drawn formula or mention is one thing: the caret goes beside it
        const chip = x.parentElement?.closest<HTMLElement>('.sp-imath,.sp-at')
        if (chip && host.contains(chip) && chip.shadowRoot) return [chip.parentNode!, [...chip.parentNode!.childNodes].indexOf(chip) + (u > n ? 1 : 0)]
        return [x, u - n]
      }
      n += len
      last = [x, len]
    } else if ((x as Element).tagName === 'BR') {
      if (n >= u) return last
      n++
      last = [x.parentNode!, [...x.parentNode!.childNodes].indexOf(x as ChildNode) + 1]
    }
  }
  return last
}

// ---- the painter -------------------------------------------------------------

/** Kinds whose drawing says something about other blocks or other pages. */
const DERIVED = '.sp-view,.sp-embed,.sp-chart,.sp-ans,.sp-at,a[href^="#p/"],[data-type="toc"],[data-type="pagelink"],[data-type="link"],[data-type="canvas"],[data-type="column"],[data-type="columns"]'
const SETTLE_MS = 300

export class RemotePaint {
  private seat: Seat | null = null
  private held: { el: HTMLElement; top: number } | null = null
  /** how a derived block was drawn, before the editor dressed it */
  private readonly drawn = new WeakMap<Element, string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  /** blocks whose own controls were in use when their change came */
  private readonly owed = new Set<string>()
  /** does this page draw anything that is worked out from elsewhere? */
  private derives = false
  /** what the next `settle` has to look at */
  private due = { page: false, foot: false }
  /** a whole redraw is wanted, and waits for the field being filled in */
  private wait = false

  constructor(private readonly h: RemotePaintHost) {}

  /** A freshly rendered page, before anything is added to it: remember how its derived parts look. */
  note(view: ParentNode): void {
    if (view === this.h.view() || (view as Element).classList?.contains('sp-page')) this.derives = false
    const seen = new Set<HTMLElement>()
    for (const x of view.querySelectorAll(DERIVED)) {
      const el = ownBlock(x)
      if (el && !seen.has(el)) { seen.add(el); this.drew(el) }
    }
    for (const x of view.querySelectorAll('.sp-props')) this.drew(x)
  }
  private drew(el: Element, as = el.classList.contains('sp-props') ? el.outerHTML : face(el as HTMLElement)): void {
    this.drawn.set(el, as)
    this.derives = true
  }

  // ---- before and after ------------------------------------------------------

  /** Just before a remote edit is applied: where the keyboard is, in letters. */
  before(): void {
    this.seat = this.readSeat()
    this.held = this.readScroll()
  }

  private readSeat(): Seat | null {
    const main = this.h.main()
    const sel = getSelection()
    const at = document.activeElement
    const inPage = (n: Node | null): HTMLElement | null => {
      const e = n instanceof Element ? n : n?.parentElement
      const host = e?.closest<HTMLElement>(SEATS) ?? null
      return host && main.contains(host) && host.isContentEditable ? host : null
    }
    const active = inPage(at)
    const a = sel?.rangeCount ? inPage(sel.anchorNode) : null
    const f = sel?.rangeCount ? inPage(sel.focusNode) : null
    const host = active ?? f
    const page = this.h.store.pageId
    const blocks = this.h.store.page?.blocks ?? []
    const about = (kind: Seat['kind'], id: string, html: string, caret: Point): Pick<Seat, 'page' | 'block' | 'prev' | 'wrote'> => {
      const i = kind === 'block' || kind === 'cell' || kind === 'source' ? blocks.findIndex((b) => b.id === id) : -1
      return {
        page, prev: blocks.slice(Math.max(0, i - 20), Math.max(0, i)).map((b) => b.id).reverse(),
        ...(i >= 0 ? { block: structuredClone(blocks[i]), wrote: this.h.written({ kind, id }, html, caret) } : {}),
      }
    }
    if (at instanceof HTMLTextAreaElement && at.matches('.sp-dg-src') && main.contains(at)) {
      const id = ownBlock(at)?.dataset.blockId ?? '', html = this.h.store.block(id)?.html ?? '', p = { u: at.selectionStart, letter: null }
      return { kind: 'source', id, html, focused: true, a: p, f: p, ...about('source', id, html, p) }
    }
    if (!host) return null
    const s = seatOf(host)
    const html = this.html(host)
    const point = (node: Node | null | undefined, off: number, where: HTMLElement | null): Point => {
      if (!node || !where) return { u: htmlUnits(html), letter: null }
      const w = seatOf(where)
      const u = unitAt(where, node, off)
      const letters = w.kind === 'block' ? this.h.letters(this.h.store.pageId, w.id) : null
      return { u, letter: letters ? letterBefore(letters, this.html(where), u) : null, ...(where === host ? {} : { seat: w }) }
    }
    const toks = s.kind === 'block' ? this.h.letters(page, s.id)?.filter((x) => !x.d) : null
    const me = this.h.actor()
    const own = toks && toks.map((x) => x.t).join('') === html ? toks.map((x) => x.id.split('.')[1] === me && x.id[0] !== 's') : undefined
    const caret = point(sel?.focusNode, sel?.focusOffset ?? 0, f)
    return {
      ...s, html, focused: !!active, ...(own ? { own } : {}), ...about(s.kind, s.id, html, caret),
      a: point(sel?.anchorNode, sel?.anchorOffset ?? 0, a), f: caret,
    }
  }

  /** A host's text as the model writes it. */
  private html(host: HTMLElement): string {
    if (host.dataset.edit !== undefined) return this.h.store.block(host.dataset.edit)?.html ?? ''
    return readInline(host)
  }

  /** The line being written, or the first line in view: it must not move on the screen. */
  private readScroll(): { el: HTMLElement; top: number } | null {
    const main = this.h.main()
    const box = main.getBoundingClientRect()
    const at = document.activeElement
    let el = at instanceof Element && main.contains(at) ? at.closest<HTMLElement>('[data-block-id]') : null
    if (el) {
      const r = el.getBoundingClientRect()
      if (r.bottom < box.top || r.top > box.bottom) el = null
    }
    if (!el && main.scrollTop > 0) {
      const x = box.left + box.width / 2
      for (let y = box.top + 8; y < box.bottom && !el; y += 24) {
        el = document.elementsFromPoint(x, y).map((n) => n.closest<HTMLElement>('[data-block-id]')).find((n) => !!n && main.contains(n)) ?? null
      }
    }
    return el ? { el, top: el.getBoundingClientRect().top } : null
  }

  /** The edit is in the document: put it on the screen. */
  after(a: Arrival | null): void {
    const s = this.h.store
    const page = s.page
    const view = this.h.view()
    if (!a) this.before()
    const ch = a?.pages.find((x) => x.id === page?.id)
    if (this.seat) this.follow(this.seat, ch)
    if (!page || !view?.isConnected || view.querySelector<HTMLElement>('[data-page-title]')?.dataset.pageTitle !== page.id || !a || this.wait || this.whole(a, ch)) {
      // a field ON the page (a canvas's name, a value) is not written down until
      // it is left, so it is not taken away before that
      if (view?.isConnected && page && s.page === page && this.inField()) { this.wait = true; this.settleSoon(); return }
      this.redraw(ch)
      return
    }
    let dressed = false
    if (ch) {
      this.h.quiet(() => {
        const title = ch.head.find(([k]) => k === 'title')
        if (title) this.words(hostOf(view, { kind: 'title', id: page.id }), (h) => { h.textContent = page.title })
        const moved = !!ch.order || ch.blocks.some((b) => b.before === undefined || b.after === undefined || shape(b.before) !== shape(b.after))
        if (moved) { this.arrange(page, new Set(ch.blocks.map((b) => b.id))); dressed = true } else {
          for (const b of ch.blocks) dressed = this.block(page, b.id, b.before!, b.after!) || dressed
        }
      })
      if (dressed) this.h.quiet(() => this.h.dress())
      this.place(ch)
    }
    this.steady()
    // A letter in a plain line says nothing about any other line. Only what
    // could be showing somewhere else is looked at again, and later.
    const plain = !!ch && !a.doc.length && !a.added.length && !a.gone.length && !a.order && a.pages.length === 1 && !ch.head.length && !dressed &&
      ch.blocks.every((b) => !/\[\^|#p\//.test((b.before ?? '') + (b.after ?? '')))
    this.due.foot ||= !plain
    // …and another page can put a row in this one's strip that was not there
    const props = a.pages.some((p) => p.id !== page.id && (p.head.length > 0 || p.blocks.some((b) => !b.before || !b.after || !sameBut(b.before, b.after, ['html', 'comments']))))
    this.due.page ||= this.derives || this.owed.size > 0 || props || a.added.length > 0 || a.gone.length > 0
    if (this.due.foot || this.due.page) this.settleSoon()
  }

  /** Is this a change only a whole redraw can show? The page's look, or its frame. */
  private whole(a: Arrival, ch: PageChange | undefined): boolean {
    if (a.doc.some(([k]) => !/^(footnotes|title|home|assets|blobs|trail|revisions)\b/.test(k))) return true
    if (a.doc.some(([k]) => k.startsWith('assets'))) return true
    if (!ch) return false
    if (ch.head.some(([k]) => k !== 'title' && k !== 'comments')) return true
    // a board makes the page wide, and the last one leaving makes it narrow
    return ch.blocks.some((b) => (b.before === undefined || b.after === undefined) && /"type":"view"/.test(b.before ?? b.after!))
  }

  /** Everything again, and everybody back in their seat. */
  redraw(ch?: PageChange): void {
    clearTimeout(this.timer)
    this.owed.clear()
    this.wait = false
    this.due = { page: false, foot: false }
    const main = this.h.main(), top = main.scrollTop
    this.h.repaint()
    main.scrollTop = top
    this.place(ch)
    this.steady()
  }

  // ---- one block ---------------------------------------------------------------

  /** Draw one block that kept its place and kind. Returns whether its marks have to be drawn again. */
  private block(page: Page, id: string, before: string, after: string): boolean {
    const b = this.h.store.block(id)
    const el = this.node(id)
    if (!b || !el) return false
    // a comment is a mark in the margin, not part of the block (comments.ts)
    if (sameBut(before, after, ['comments'])) return true
    const only = sameBut(before, after, ['html', 'rows', 'comments'])
    if (el.closest('.sp-props')) { this.owed.add(id); return false }
    if (only && this.h.source(id, before, after)) return false
    if (this.inUse(el)) { this.owed.add(id); return false }
    const holder = document.createElement('div')
    holder.append(this.h.render(page, b))
    const fresh = holder.querySelector<HTMLElement>(`[data-block-id="${q(id)}"]`)
    if (!fresh) return false
    const heading = /^h[1-6]$/.test(b.type)
    if (only && this.sameHost(el, fresh)) return heading
    this.swap(el, fresh, holder)
    return true
  }

  /** The words alone changed: into the element that is there. */
  private sameHost(el: HTMLElement, fresh: HTMLElement): boolean {
    const id = el.dataset.blockId!
    const cells = [...el.querySelectorAll<HTMLElement>(`[data-cell="${q(id)}"]`)]
    if (cells.length) {
      const next = [...fresh.querySelectorAll<HTMLElement>(`[data-cell="${q(id)}"]`)]
      if (next.length !== cells.length || cells.some((c, i) => c.dataset.r !== next[i].dataset.r || c.dataset.c !== next[i].dataset.c || c.tagName !== next[i].tagName)) return false
      cells.forEach((c, i) => this.words(c, () => c.replaceChildren(...next[i].childNodes), next[i]))
      return true
    }
    const h = own(el, '[data-edit]'), f = own(fresh, '[data-edit]')
    if (!h || !f || el.dataset.type === 'math' || el.dataset.type === 'diagram') return false
    this.words(h, () => h.replaceChildren(...f.childNodes), f)
    if (f.dataset.empty) h.dataset.empty = '1'
    else delete h.dataset.empty
    return true
  }

  /** New words into a host, unless it already shows them. `fresh` is the same host drawn again. */
  private words(host: HTMLElement | null, put: (h: HTMLElement) => void, fresh?: HTMLElement): void {
    if (!host || (fresh ? readInline(host) === readInline(fresh) : host.textContent === this.h.store.page?.title)) return
    put(host)
  }

  /**
   * `el` becomes `fresh`, and keeps what is its own to keep: the blocks nested
   * in it, and its editable host when there is one on both sides — a host that
   * is replaced loses the caret, and any menu that was opened from it.
   */
  private swap(el: HTMLElement, fresh: HTMLElement, holder: HTMLElement): HTMLElement {
    const inner = nests(fresh).map((n) => [n, [...n.children].filter(isRegion)] as const)
    const olds = nests(el)
    if (this.isDerived(fresh)) this.drew(fresh)
    this.h.wire(holder)
    inner.forEach(([n, kids], i) => {
      const from = olds[i]
      if (!from) return
      for (const k of kids) k.remove()
      n.append(...[...from.children].filter(isRegion))
    })
    const h = own(el, '[data-edit]'), f = own(fresh, '[data-edit]')
    if (h && f && h.tagName === f.tagName && el.dataset.type === fresh.dataset.type && fresh.dataset.type !== 'math') {
      if (readInline(h) !== readInline(f)) h.replaceChildren(...f.childNodes)
      if (f.dataset.empty) h.dataset.empty = '1'
      else delete h.dataset.empty
      // the element stays, so the caret in it does: everything around it is new
      if (el.tagName === fresh.tagName && !inner.length) {
        for (const n of [...el.childNodes]) if (!n.contains(h)) n.remove()
        const pivot = [...el.childNodes].find((n) => n.contains(h))!
        let past = false
        for (const n of [...fresh.childNodes]) {
          if (n.contains(f)) { past = true; continue }
          if (past) el.append(n); else el.insertBefore(n, pivot)
        }
        el.className = fresh.className
        for (const at of [...el.attributes]) if (at.name !== 'class' && !fresh.hasAttribute(at.name)) el.removeAttribute(at.name)
        for (const at of [...fresh.attributes]) if (at.name !== 'class') el.setAttribute(at.name, at.value)
        if (this.isDerived(el)) this.drew(el, this.drawn.get(fresh) ?? '')
        return el
      }
      f.replaceWith(h)
    }
    // a toggle heading's body is beside it, not in it
    el.replaceWith(fresh)
    return fresh
  }

  // ---- blocks that come, go and move -------------------------------------------

  /** Bring the page's blocks to where the document has them, around the caret. */
  private arrange(page: Page, changed: Set<string>): void {
    const inner = this.h.view()?.querySelector<HTMLElement>('.sp-page-inner')
    if (!inner) return
    const old = new Map<string, HTMLElement>()
    for (const el of inner.querySelectorAll<HTMLElement>('[data-block-id]')) if (!el.closest('.sp-embed-body')) old.set(el.dataset.blockId!, el)
    const bodies = new Map<string, HTMLElement>()
    for (const el of inner.querySelectorAll<HTMLElement>('.sp-th-body[data-fold-of]')) bodies.set(el.dataset.foldOf!, el)
    const lists = new Set<Element>()

    const root = document.createElement('div')
    root.append(this.h.render(page, null))
    const caret = this.caretEl()

    /** the element to show for a freshly drawn one: the one on the page when it is still right */
    const pick = (f: HTMLElement): HTMLElement => {
      const id = f.dataset.blockId
      if (f.dataset.foldOf !== undefined) {
        const o = bodies.get(f.dataset.foldOf)
        const el = o ?? f
        el.hidden = f.hidden
        this.region(el, [...f.children].filter(isRegion).map((x) => pick(x as HTMLElement)), caret)
        return el
      }
      if (f.classList.contains('sp-props')) {
        const o = inner.querySelector<HTMLElement>(':scope > .sp-props')
        if (o && this.drawn.get(o) === f.outerHTML) return o
        this.wireAlone(f)
        return f
      }
      if (id === undefined) {
        // a list: the one its caret is in, else the one its first line was in
        const kids = [...f.children].filter(isRegion) as HTMLElement[]
        const was = (k: HTMLElement): HTMLElement | null => old.get(k.dataset.blockId ?? '')?.parentElement ?? null
        const fits = (l: Element | null): l is HTMLElement => !!l && l.tagName === f.tagName && l.classList.contains('sp-list') && !lists.has(l)
        const mine = kids.find((k) => caret && old.get(k.dataset.blockId ?? '')?.contains(caret))
        const o = [mine && was(mine), ...kids.map(was)].find((l) => fits(l ?? null)) ?? null
        const el = o ?? f
        lists.add(el)
        this.region(el, kids.map(pick), caret)
        return el
      }
      const o = old.get(id)
      // a canvas places its cards and columns size each other: one of those is
      // drawn again whole when what it holds changed
      if (f.dataset.type === 'canvas' || f.dataset.type === 'columns') {
        const held = [...f.querySelectorAll<HTMLElement>('[data-block-id]')]
        if (o && !changed.has(id) && count(o) === held.length && held.every((x) => !changed.has(x.dataset.blockId!) && o.contains(old.get(x.dataset.blockId!) ?? null))) return o
        this.wireAlone(f)
        return f
      }
      if (o && !changed.has(id) && o.dataset.type === f.dataset.type) {
        const to = nests(o)
        nests(f).forEach((n, i) => { if (to[i]) this.region(to[i], [...n.children].filter(isRegion).map((x) => pick(x as HTMLElement)), caret) })
        return o
      }
      // new or changed: what is nested in it is picked first, then it is wired alone
      const kids = nests(f).map((n) => {
        const k = ([...n.children].filter(isRegion) as HTMLElement[])
        for (const x of k) x.remove()
        return [n, k] as const
      })
      const holder = document.createElement('div')
      holder.append(f)
      const el = o && o.tagName === f.tagName && o.dataset.type === f.dataset.type && !kids.some(([, k]) => k.length) && !nests(o).some((n) => [...n.children].some(isRegion))
        ? this.swap(o, f, holder) : f
      if (el === f && holder.contains(f)) {
        if (this.isDerived(f)) this.drew(f)
        this.h.wire(holder)
      }
      const to = nests(el)
      kids.forEach(([n, k], i) => this.region(to[i] ?? n, k.map(pick), caret))
      return el
    }

    const kids = ([...root.children].filter(isRegion) as HTMLElement[]).map(pick)
    this.region(inner, kids, caret)
    // chrome of a column that was empty, or has become so
    for (const b of inner.querySelectorAll('.sp-col-empty')) if (b.parentElement?.querySelector(':scope > [data-block-id], :scope > .sp-list')) b.remove()
  }

  private wireAlone(f: HTMLElement): void {
    const holder = document.createElement('div')
    f.replaceWith(holder)
    holder.append(f)
    this.note(holder)
    this.h.wire(holder)
  }

  /** Make the blocks directly under `box` exactly `want`, moving anything but the caret's. */
  private region(box: HTMLElement, want: HTMLElement[], caret: Element | null): void {
    const keep = new Set<Element>(want)
    const now = [...box.children].filter(isRegion)
    // where the region ends: what the page puts after its blocks stays after them
    let end: ChildNode | null
    if (now.length) end = now[now.length - 1].nextSibling
    else end = box.classList.contains('sp-page-inner') ? box.querySelector(':scope > .sp-fnotes, :scope > .sp-backlinks') : null
    for (const x of now) if (!keep.has(x)) x.remove()
    const skip = (n: ChildNode | null): ChildNode | null => {
      while (n && n !== end && !(n instanceof Element && isRegion(n))) n = n.nextSibling
      return n
    }
    let cur = skip(box.firstChild)
    if (!now.length) cur = end
    for (const el of want) {
      if (cur === el) { cur = skip(el.nextSibling); continue }
      if (caret && el.parentNode === box && el.contains(caret)) {
        while (cur && cur !== el) { const x = cur; cur = skip(x.nextSibling); x.remove() }
        cur = skip(el.nextSibling)
        continue
      }
      box.insertBefore(el, cur ?? end)
    }
  }

  // ---- the parts that follow ------------------------------------------------------

  settleSoon(ms = SETTLE_MS): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.settle(), ms)
  }

  /** What other blocks and other pages say on this page, brought up to date. */
  private settle(): void {
    const page = this.h.store.page
    const view = this.h.view()
    const inner = view?.querySelector<HTMLElement>('.sp-page-inner')
    if (!page || !view?.isConnected || !inner) return
    if (this.h.busy() || (this.wait && this.inField())) { this.settleSoon(); return }
    if (this.wait) { this.before(); this.redraw(); return }
    const due = this.due
    this.due = { page: false, foot: false }
    this.before()
    this.h.quiet(() => {
      const stale = new Set(this.owed)
      for (const id of stale) if (!this.node(id)) { stale.delete(id); this.owed.delete(id) }
      let swapped = false
      const strip = inner.querySelector<HTMLElement>(':scope > .sp-props')
      if (due.page || stale.size) {
        const root = document.createElement('div')
        root.append(this.h.render(page, null))
        const freshStrip = root.querySelector<HTMLElement>(':scope > .sp-props')
        // the strip of properties is one thing: its rows are worked out together
        if (!strip?.contains(document.activeElement)) {
          for (const x of (freshStrip ?? strip)?.querySelectorAll<HTMLElement>('[data-block-id]') ?? []) this.owed.delete(x.dataset.blockId!)
          if ((strip && this.drawn.get(strip)) !== (freshStrip ? freshStrip.outerHTML : undefined)) {
            if (freshStrip) this.wireAlone(freshStrip)
            if (strip && freshStrip) strip.replaceWith(freshStrip)
            else if (strip) strip.remove()
            else if (freshStrip) inner.insertBefore(freshStrip, [...inner.children].find(isRegion) ?? inner.querySelector(':scope > .sp-fnotes, :scope > .sp-backlinks'))
          }
        }
        for (const f of root.querySelectorAll<HTMLElement>('[data-block-id]')) {
          const id = f.dataset.blockId!
          if (f.closest('.sp-embed-body') || f.closest('.sp-props')) continue
          const el = this.node(id)
          if (!el || !(stale.has(id) || this.isDerived(f) || this.drawn.has(el))) continue
          if (!stale.has(id) && this.drawn.get(el) === face(f)) continue
          if (this.inUse(el)) { this.owed.add(id); continue }
          this.owed.delete(id)
          const holder = document.createElement('div')
          f.replaceWith(holder)
          holder.append(f)
          this.swap(el, f, holder)
          swapped = true
        }
      }
      if (!due.foot) { if (swapped) this.h.dress(); return }
      const { notes, tail } = this.h.foot(page)
      const old = inner.querySelector<HTMLElement>(':scope > .sp-fnotes')
      if (old && !notes) old.remove()
      else if (notes && !(old && bare(old) === bare(notes))) {
        const holder = document.createElement('div')
        holder.append(notes)
        this.h.wire(holder)
        if (old) old.replaceWith(notes)
        else inner.insertBefore(notes, inner.querySelector(':scope > .sp-backlinks'))
      }
      for (const n of tail) {
        const was = inner.querySelector<HTMLElement>(`:scope > .${n.className}`)
        if (was && was.outerHTML !== n.outerHTML && !was.contains(document.activeElement)) was.replaceWith(n)
      }
      this.h.dress()
    })
    this.place(undefined)
    this.steady()
    if (this.owed.size) { this.due.page = true; this.settleSoon(1000) }
  }

  // ---- helpers ----------------------------------------------------------------------

  private node(id: string): HTMLElement | null {
    return this.h.view()?.querySelector<HTMLElement>(`[data-block-id="${q(id)}"]`) ?? null
  }
  private isDerived(el: Element): boolean {
    if (el.matches(DERIVED)) return true
    return [...el.querySelectorAll(DERIVED)].some((x) => ownBlock(x) === el)
  }
  /** A field or button of the block itself has the keyboard: not now. */
  private inUse(el: HTMLElement): boolean {
    const a = document.activeElement as HTMLElement | null
    return !!a && el.contains(a) && ownBlock(a) === el && !a.closest(SEATS) && a !== el
  }
  private inField(): boolean {
    const a = document.activeElement
    return a instanceof HTMLInputElement && a.type !== 'checkbox' && this.h.main().contains(a)
  }
  private caretEl(): Element | null {
    const a = document.activeElement
    return a && a !== document.body && this.h.main().contains(a) ? a : null
  }

  /** Put the caret and the selection back where `before` found them, if they are not there. */
  private place(ch: PageChange | undefined): void {
    const s = this.seat
    this.seat = null
    if (!s) return
    const main = this.h.main()
    if (s.kind === 'cell') {
      // a row put in above, a column taken out: the cell is somewhere else now
      const b = this.h.store.block(s.id)
      const al = b && s.block && s.page === this.h.store.pageId ? alignGrids(tableOf(s.block).rows, tableOf(b).rows) : null
      if (al) { s.r = al.row[s.r!] ?? -1; s.c = al.col[s.c!] ?? -1 }
    }
    const host = s.page === this.h.store.pageId ? hostOf(main, s) : null
    if (!host) { if (s.focused && (s.kind === 'block' || s.kind === 'cell' || s.kind === 'source')) this.h.lost(s, ch); return }
    // read-only now (the page went to the Trash, which says so itself), or a
    // diagram's source, which looks after its own caret
    if (!host.isContentEditable) return
    const at = (p: Point): [Node, number] | null => {
      const h = p.seat ? hostOf(main, p.seat) : host
      if (!h) return null
      const id = p.seat ? p.seat.id : s.kind === 'block' ? s.id : null
      let u = p.u
      const letters = id !== null && (p.seat?.kind ?? s.kind) === 'block' ? this.h.letters(this.h.store.pageId, id) : null
      const by = letters && p.letter !== null ? unitAfter(letters, p.letter) : null
      if (by !== null) u = by
      else if (!p.seat) u = moveUnit(s.html, this.html(h), p.u)
      return pointAt(h, u)
    }
    const a = at(s.a), f = at(s.f)
    if (!a || !f) return
    this.h.quiet(() => {
      if (s.focused && document.activeElement !== host) host.focus({ preventScroll: true })
      const sel = getSelection()
      if (!sel) return
      if (sel.anchorNode === a[0] && sel.anchorOffset === a[1] && sel.focusNode === f[0] && sel.focusOffset === f[1]) return
      // the same place written another way is left alone: setting it would end a composition
      if (sel.rangeCount && host.contains(sel.anchorNode) && host.contains(sel.focusNode) && !s.a.seat && !s.f.seat &&
        unitAt(host, sel.anchorNode!, sel.anchorOffset) === unitAt(host, a[0], a[1]) &&
        unitAt(host, sel.focusNode!, sel.focusOffset) === unitAt(host, f[0], f[1])) return
      sel.setBaseAndExtent(a[0], a[1], f[0], f[1])
    })
  }

  /**
   * Somebody pressed ⏎ in this line before the caret, or ⌫ at its start: the
   * words the caret is in are in another block now, and it goes with them.
   *
   * They moved the line as THEY had it. Letters that had not reached them are
   * not in the moved words, and each copy puts back those it wrote itself —
   * only those, or two people in the line would both put back the same ones.
   */
  private follow(s: Seat, ch: PageChange | undefined): void {
    if (!ch || s.kind !== 'block' || s.a.seat || s.f.seat || !s.html) return
    const text = (json: string | undefined): string => (json === undefined ? '' : String((JSON.parse(json) as Block).html ?? ''))
    const write = (id: string, html: string): void => {
      const b = this.h.store.block(id)
      if (b && b.html !== html) this.h.mend(() => { b.html = html })
    }
    const mine = tokenize(s.html), wrote = s.own ?? []
    const sp = (x: string): string => (x === '&nbsp;' || x === '\u00a0' ? ' ' : x)
    /** `part` as the words of `mine` from `from` on: which of them it has, or null when it is something else */
    const has = (part: string[], from: number): Set<number> | null => {
      const at = matchTokens(part.map(sp), mine.slice(from).map(sp))
      return part.length && at.every((i) => i >= 0) ? new Set([...at].map((i) => i + from)) : null
    }
    /** the caret goes to `id`, where of `mine` the tokens in `kept` follow `lead` units */
    const to = (id: string, lead: number, kept: (i: number) => boolean): void => {
      s.id = id
      for (const p of [s.a, s.f]) {
        let n = 0, u = lead
        mine.forEach((x, i) => { if (n < p.u && kept(i)) u += unitsOf(x); n += unitsOf(x) })
        p.u = u
        p.letter = null
      }
      s.html = this.h.store.block(id)?.html ?? ''
      s.own = undefined
    }
    const own = this.h.store.page?.blocks.find((b) => b.id === s.id)
    if (!own) {
      for (const b of ch.blocks) {
        const x = text(b.before), y = text(b.after)
        if (b.before === undefined || b.after === undefined || y.length <= x.length || !y.startsWith(x)) continue
        const got = has(tokenize(y.slice(x.length)), 0)
        // the line, and not a word or two that happen to be in it as well
        if (!got || got.size * 2 < mine.length) continue
        const kept = (i: number): boolean => got.has(i) || !!wrote[i]
        write(b.id, x + mine.filter((_, i) => kept(i)).join(''))
        to(b.id, htmlUnits(x), kept)
        return
      }
      return
    }
    const now = tokenize(own.html ?? '')
    let most = 0
    while (most < now.length && most < mine.length && sp(now[most]) === sp(mine[most])) most++
    for (const b of ch.blocks) {
      if (b.before !== undefined) continue
      const cut = tokenize(text(b.after))
      while (cut.length && sp(cut[0]) === ' ') cut.shift()
      // Where the cut was: what is left of the line is its start and then what
      // they had not seen; the new line is the rest, but for that. (A space on
      // both sides of the cut makes more than one place possible.)
      // "this and " is "this " and "and ", or "this", " and" and " ": a letter on
      // both sides of what they had not seen can be either one. The first way is
      // right far more often, so it is tried everywhere before the second.
      for (const second of [false, true]) for (let h = most; h >= 0; h--) {
        const extra = now.slice(h)
        let from = h
        while (from < mine.length && sp(mine[from]) === ' ') from++
        const rest = (g: Set<number>): number[] => mine.map((_, i) => i).filter((i) => i >= from && !g.has(i))
        const is = (at: number[], part: string[]): boolean => at.length === part.length && at.every((i, k) => sp(mine[i]) === sp(part[k]))
        let got = has(cut, from)
        if (!got) continue
        let missing = rest(got)
        if (!is(missing, extra)) {
          const theirs = second ? has(extra, from) : null
          if (!theirs || !is(rest(theirs), cut)) continue
          missing = [...theirs]
          got = new Set(rest(theirs))
        }
        if (Math.min(s.a.u, s.f.u) <= htmlUnits(mine.slice(0, h).join(''))) return
        const there = got, kept = (i: number): boolean => i >= from && (there.has(i) || !!wrote[i])
        if (missing.some((i) => wrote[i])) {
          write(s.id, mine.slice(0, h).join('') + extra.filter((_, k) => !wrote[missing[k]]).join(''))
          write(b.id, mine.filter((_, i) => kept(i)).join(''))
        }
        to(b.id, 0, kept)
        return
      }
    }
  }

  /** The line `before` measured goes back to where it was on the screen. */
  private steady(): void {
    const k = this.held
    this.held = null
    if (!k) return
    const el = k.el.isConnected ? k.el : this.node(k.el.dataset.blockId ?? '')
    if (!el) return
    const by = el.getBoundingClientRect().top - k.top
    if (Math.abs(by) > 0.5) this.h.main().scrollTop += by
  }
}

// ---- the shape of a drawn page ----------------------------------------------------

/** What renderBlocks puts side by side: blocks, lists of them, a heading's folded body, the strip. */
const isRegion = (x: Element): boolean =>
  (x as HTMLElement).dataset?.blockId !== undefined || x.classList.contains('sp-list') || x.classList.contains('sp-th-body') || x.classList.contains('sp-props')

const count = (el: HTMLElement): number => el.querySelectorAll('[data-block-id]').length

/** The block an element is part of, looking past the blocks an embed shows. */
function ownBlock(x: Element): HTMLElement | null {
  return x.closest<HTMLElement>('[data-block-id]')
}
/** The first `sel` of a block that is its own and not a nested block's. */
const own = (el: HTMLElement, sel: string): HTMLElement | null => {
  for (const x of el.querySelectorAll<HTMLElement>(sel)) if (ownBlock(x) === el) return x
  return null
}

/** Where a block holds its children: its body, or itself (a list item). */
function nests(el: HTMLElement): HTMLElement[] {
  const t = el.dataset.type
  const body = [...el.children].find((c) => c.classList.contains(`sp-${t}-body`) || c.classList.contains('sp-th-body')) as HTMLElement | undefined
  if (body && !body.matches('.sp-embed-body')) return [body]
  return el.tagName === 'LI' ? [el] : []
}

/** A drawn block without the blocks nested in it. */
function face(el: HTMLElement): string {
  const n = nests(el)
  if (!n.length || !n.some((x) => [...x.children].some(isRegion))) return el.outerHTML
  const c = el.cloneNode(true) as HTMLElement
  for (const x of nests(c)) for (const k of [...x.children]) if (isRegion(k)) k.remove()
  return c.outerHTML
}
/** A footnote section by its labels and words: the editor adds nothing else to it. */
const bare = (el: HTMLElement): string =>
  [...el.querySelectorAll<HTMLElement>('[data-edit-note], .sp-fnbody')].map((n) => `${n.dataset.editNote}\u001f${n.innerHTML}`).join('\u001e')

/** What decides where and how a block sits, apart from what it says. */
function shape(json: string): string {
  const b = JSON.parse(json) as Block
  return JSON.stringify([b.type, b.parent, b.open, b.toggle])
}
/** Equal but for these keys? */
function sameBut(before: string, after: string, but: string[]): boolean {
  const a = JSON.parse(before) as Record<string, unknown>, b = JSON.parse(after) as Record<string, unknown>
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!but.includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false
  }
  return true
}
