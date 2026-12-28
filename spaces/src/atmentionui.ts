// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Inline @-mentions — the browser half: the chip, the @ picker, reminders and
// the Upcoming list. The model (tokens, parsing, labels) is atmention.ts.
//
// THE CHIP. A mention is a text token in `Block.html` (`@2026-12-24`); on
// screen it is a chip that reads "Tomorrow". The chip is a `<span class=sp-at>`
// whose LIGHT DOM is the token, exactly as stored, and whose label lives in a
// SHADOW ROOT. That one choice does three jobs:
//
//   · the DOM text equals the model text, so every offset the editor computes
//     over a host (the format bar, caret.ts, find) stays an offset into html;
//   · `readInline` (tags.ts) unwraps the span and leaves the token, and a clone
//     never carries a shadow root, so the label cannot leak into the file;
//   · a static serialization (the file-manager still, preview.ts) has no shadow
//     root at all and shows the token itself — locale-neutral, as a file must be.
//
// `contenteditable=false` makes it one atom in the editor: the caret steps over
// it and one Backspace deletes the whole token, never half of a date.
//
// UNTRUSTED CONTENT. A token comes out of a file somebody mailed you. Nothing
// here builds markup from it: labels go in through `textContent`, the person's
// colour is computed from a hash and assigned as a style property, and the only
// innerHTML is this file's own icon constants.

import { t, locale } from './i18n.ts'
import { ICONS } from './icons.ts'
import type { Store } from './store.ts'
import type { Page } from './model.ts'
import {
  type When, parseWhen, relLabel, absLabel, tokenOf, scanMentions, scanDates, knownPeople, upcoming, dueReminders,
  pagesForPerson, dayDiff, dueAt, datedMentions, safeColor, parseSeen, type DatedMention,
} from './atmention.ts'
import { journalFor, todayISO } from './journal.ts'
import { namesOf } from './mentions.ts'
import { livePages } from './trash.ts'
import { readInline, spaceChips } from './tags.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import { sanitizeInline } from './sanitize.ts'
import { CARD_HUES, hashId } from './procedural.ts'

/** Class of a rendered mention chip. tags.ts readInline unwraps it. */
export const AT_CLASS = 'sp-at'

// ---- who the space knows, for chips drawn by render.ts ------------------------

/** One known person: a name, and a colour when they are live in the session. */
export interface Person { name: string; color?: string }

let peopleSource: () => Person[] = () => []
/** The editor registers where people come from; render.ts only reads. */
export function setPeopleSource(fn: () => Person[]): void { peopleSource = fn }

/**
 * A person's colour: their live presence colour when they are here, otherwise
 * one of the card hues, chosen by name — so Ana is the same colour on every
 * page, in every copy, for every reader.
 */
export function personColor(p: Person): string {
  // a peer's colour is whatever their copy announced (atmention.ts safeColor)
  return safeColor(p.color) || `hsl(${CARD_HUES[hashId(p.name.toLowerCase()) % CARD_HUES.length]} 55% 46%)`
}

const initialOf = (name: string): string => [...(name || '?').trim()][0] ?? '?'

/** The reader's locale for dates: the UI language, with the browser's region when it is English. */
export function dateLocale(): string {
  const ui = locale()
  try {
    const nav = navigator.language || ''
    if (nav.toLowerCase().split('-')[0] === ui.toLowerCase().split('-')[0]) return nav
  } catch { /* no navigator */ }
  return ui
}

// ---- the chip ----------------------------------------------------------------

const NO_DESCEND = new Set(['A', 'CODE', 'SCRIPT', 'STYLE', 'TEXTAREA'])

let sheet: CSSStyleSheet | null | undefined
/** The chip's inside. Custom properties inherit through a shadow boundary, so
 *  the theme's tokens reach it; nothing else from the page does. */
// `:host::before` (a zero-width character) matters: with an inline-block as the
// first thing in the chip, Chromium has no caret position in front of a chip
// that opens its line — Home went BEHIND it, and nothing could be typed there.
const CHIP_CSS = `
:host { all: initial; font: inherit; color: inherit; }
.l { white-space: nowrap; }
:host::before { content: '\\200b'; }
.i svg { display: inline-block; vertical-align: -0.12em; margin-inline-end: .22em; width: .95em; height: .95em; }
.d { display: inline-grid; place-items: center; width: 1.2em; height: 1.2em; border-radius: 50%;
  margin-inline-end: .25em; vertical-align: middle; position: relative; top: -0.08em; font-size: .78em; font-weight: 700; color: #fff;
  text-transform: uppercase; line-height: 1; }
`
function styleChip(root: ShadowRoot): void {
  if (sheet === undefined) {
    try { sheet = new CSSStyleSheet(); sheet.replaceSync(CHIP_CSS) } catch { sheet = null }
  }
  if (sheet) root.adoptedStyleSheets = [sheet]
  else { const s = document.createElement('style'); s.textContent = CHIP_CSS; root.append(s) }
}

export interface ChipOpts { printing?: boolean; editable?: boolean }

/** A date chip for a token. */
export function dateChip(raw: string, w: When, o: ChipOpts = {}): HTMLElement {
  const chip = document.createElement('span')
  chip.className = AT_CLASS + ' sp-at-date'
  chip.contentEditable = 'false'
  chip.dataset.at = w.iso
  chip.textContent = raw
  chip.setAttribute('role', 'link')
  if (!o.editable) chip.tabIndex = 0
  // print reads absolute ("Tuesday, December 22, 2026"), and stays so
  if (o.printing) chip.dataset.abs = '1'
  try {
    const root = chip.attachShadow({ mode: 'open' })
    styleChip(root)
    root.append(el('span', 'i'), el('span', 'l'))
  } catch { /* no shadow DOM: the token shows as itself, which is still right */ }
  paintDate(chip, w, o)
  return chip
}

/**
 * Everything about a date chip that depends on WHEN it is read: the label,
 * the today/past/rang classes, the hover. Separate from building it so a
 * file left open past midnight can relabel its chips in place (refreshDates)
 * — "Tomorrow" must not still say so the next morning.
 */
function paintDate(chip: HTMLElement, w: When, o: ChipOpts = {}): void {
  const loc = dateLocale()
  const now = new Date()
  const diff = dayDiff(todayISO(now), w.iso)
  chip.classList.toggle('sp-at-remind', !!w.remind)
  chip.classList.toggle('sp-at-today', diff === 0)
  chip.classList.toggle('sp-at-past', diff < 0)
  chip.classList.toggle('sp-at-rang', !!w.remind && dueAt(w) <= now.getTime())
  const full = absLabel(w, loc)
  chip.title = w.remind ? `${full} · ${t('Reminder — rings while this file is open')}` : full
  chip.setAttribute('aria-label', w.remind ? t('Reminder: {when}', { when: full }) : full)
  const root = chip.shadowRoot
  if (!root) return
  const ico = root.querySelector<HTMLElement>('.i')
  if (ico) ico.innerHTML = w.remind ? ICONS.bell : ICONS.calendar
  const l = root.querySelector<HTMLElement>('.l')
  if (l) l.textContent = o.printing ? full : relLabel(w, now, loc)
}

/** Relabel every date chip on screen against the clock as it is now. */
export function refreshDates(scope: ParentNode = document): void {
  for (const chip of scope.querySelectorAll<HTMLElement>('.' + AT_CLASS + '.sp-at-date')) {
    const hit = scanDates(chip.textContent ?? '')[0]
    if (hit) paintDate(chip, hit.when, { printing: chip.dataset.abs === '1' })
  }
}

/** A person chip — the presence dot, then the name. */
export function personChip(raw: string, p: Person, o: ChipOpts = {}): HTMLElement {
  const chip = document.createElement('span')
  chip.className = AT_CLASS + ' sp-at-person'
  chip.contentEditable = 'false'
  chip.dataset.person = p.name
  chip.textContent = raw
  chip.title = p.name
  chip.setAttribute('role', 'button')
  chip.setAttribute('aria-label', t('{name} — pages that mention them', { name: p.name }))
  if (!o.editable) chip.tabIndex = 0
  try {
    const root = chip.attachShadow({ mode: 'open' })
    styleChip(root)
    const dot = document.createElement('span')
    dot.className = 'd'
    dot.style.backgroundColor = personColor(p)
    dot.textContent = initialOf(p.name)
    const l = document.createElement('span')
    l.className = 'l'
    l.textContent = p.name
    root.append(dot, l)
  } catch { /* the token shows as itself */ }
  return chip
}

/**
 * Turn every mention token in already-sanitized content into a chip, in place.
 *
 * The same walk as decorateTags: never inside `<a>` or `<code>` (a token there
 * is a link's words or code), never inside a chip, so it is idempotent and
 * safe to run again on blur.
 */
export function decorateAt(host: HTMLElement, o: ChipOpts = {}): void {
  if (typeof document === 'undefined' || !host.textContent?.includes('@')) return
  const people = peopleSource()
  const byName = new Map(people.map((p) => [p.name.toLowerCase(), p]))
  const names = people.map((p) => p.name)
  const walk = (node: Node): void => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const e = child as HTMLElement
        if (!NO_DESCEND.has(e.tagName) && !e.classList.contains(AT_CLASS) && !e.classList.contains('sp-imath')) walk(e)
        continue
      }
      if (child.nodeType !== Node.TEXT_NODE) continue
      const text = child.nodeValue ?? ''
      if (!text.includes('@')) continue
      const hits = scanMentions(text, names)
      if (!hits.length) continue
      const frag = document.createDocumentFragment()
      let cut = 0
      for (const h of hits) {
        if (h.at > cut) frag.append(document.createTextNode(text.slice(cut, h.at)))
        const raw = text.slice(h.at, h.at + h.len)
        frag.append(h.kind === 'date'
          ? dateChip(raw, h.when, o)
          : personChip(raw, byName.get(h.name.toLowerCase()) ?? { name: h.name }, o))
        cut = h.at + h.len
      }
      if (cut < text.length) frag.append(document.createTextNode(text.slice(cut)))
      child.parentNode?.replaceChild(frag, child)
    }
  }
  walk(host)
}

/** A line of text for a list: its date tokens read as labels, never as ISO. */
export function prettyText(text: string): string {
  const hits = scanDates(text)
  if (!hits.length) return text
  const loc = dateLocale()
  const now = new Date()
  let out = text
  for (const h of [...hits].reverse()) out = out.slice(0, h.at) + relLabel(h.when, now, loc) + out.slice(h.at + h.len)
  return out
}

/**
 * Put the selection on a clipboard or drag with its chips as tokens. False, and
 * nothing written, when there is no chip in it: the browser's own copy stands.
 */
function putSelection(to: DataTransfer): boolean {
  const sel = getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false
  const r = sel.getRangeAt(0)
  const box = document.createElement('div')
  box.append(r.cloneContents())
  // (a formula chip hides its source the same way — maths.ts)
  if (!box.querySelector(`.${AT_CLASS},.sp-imath`)) return false
  for (const chrome of box.querySelectorAll('button,input,select')) chrome.remove()
  let text = ''
  const walk = (n: Node): void => {
    if (n.nodeType === Node.TEXT_NODE) { text += n.nodeValue ?? ''; return }
    if (!(n instanceof HTMLElement)) return
    if (n.tagName === 'BR') { text += '\n'; return }
    if ((n.dataset.blockId || n.tagName === 'TR') && text && !text.endsWith('\n')) text += '\n'
    if ((n.tagName === 'TD' || n.tagName === 'TH') && text && !text.endsWith('\n')) text += '\t'
    n.childNodes.forEach(walk)
  }
  box.childNodes.forEach(walk)
  to.setData('text/plain', text.replace(/\u00a0/g, ' '))
  const html = readInline(box)
  // inside one line the fragment is inline html and nothing else
  to.setData('text/html', box.querySelector('[data-block-id]') ? html : sanitizeInline(html))
  return true
}

// ---- the editor's side ----------------------------------------------------------

/** What the editor lends this module. Keeps it out of editor internals. */
export interface AtHost {
  store: Store
  /** true while nothing may be written (read-only file, reading view) */
  readOnly(): boolean
  /** a popover anchored at a rect, with the editor's dismissal rules */
  float(pop: HTMLElement, anchor: DOMRect | HTMLElement, onEscape: () => void): void
  closeOverlay(): void
  /** a modal dialog (the kernel's) */
  dialog(title: string, build: (body: HTMLElement, close: () => void) => void): void
  /** a popover of controls, anchored on an element */
  popover(anchor: HTMLElement, build: (pop: HTMLElement, close: () => void) => void): void
  /** go to (and create, on this explicit request) the journal entry for a day */
  openJournal(iso: string): void
  /** go to a page, and bring a block into view */
  goTo(pageId: string, blockId?: string): void
  notice(msg: string): void
  /** the people live in the session, with their presence colours */
  peers(): Person[]
  /** the reader's own name, if they have given one */
  me(): string
}

const FIRED_KEY = 'bento-spaces-reminded:'
const POLL_MS = 15_000

const el = (tag: string, cls = '', text = ''): HTMLElement => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export class AtMentions {
  private host: AtHost
  private peopleRev = -1
  private peopleCache: Person[] = []
  private timer: ReturnType<typeof setInterval> | undefined
  private toast: HTMLElement | null = null
  /** the reader's day at the last check, to relabel chips when it turns */
  private day = ''
  /** a picker is open: the line's blur must not redraw chips under its @ */
  private picking = false
  /** the @ menu is open over a line */
  get isPicking(): boolean { return this.picking }

  constructor(host: AtHost) {
    this.host = host
    setPeopleSource(() => this.people())
  }

  /** Known people, derived from the space and the session, cached per revision. */
  people(): Person[] {
    const s = this.host.store
    const peers = this.host.peers()
    const rev = s.revision * 1000 + peers.length
    if (rev !== this.peopleRev) {
      const colors = new Map(peers.map((p) => [p.name.toLowerCase(), p.color]))
      const me = this.host.me()
      this.peopleCache = knownPeople(s.doc, [me, ...peers.map((p) => p.name)].filter(Boolean))
        .map((name) => ({ name, color: colors.get(name.toLowerCase()) }))
      this.peopleRev = rev
    }
    return this.peopleCache
  }

  /**
   * Clicks, blur and drags on a page area. Delegation survives repaints; a NEW
   * page area (a language change builds the window again) is attached anew.
   */
  attach(main: HTMLElement): void {
    main.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest?.<HTMLElement>('.' + AT_CLASS)
      if (!chip || !main.contains(chip)) return
      e.preventDefault()
      e.stopPropagation()
      this.activate(chip)
    })
    // A token typed by hand becomes a chip when the caret leaves the line —
    // the tag rule (chips settle on blur, never mid-run). `focusout` follows
    // the editor's own `blur`, so this sees the line after it is canonical.
    main.addEventListener('focusout', (e) => {
      const host = e.target as HTMLElement
      if (!this.picking && host.isContentEditable && (host.dataset?.edit || host.dataset?.cell)) {
        // the model already has these spaces (readInline adds the same ones)
        spaceChips(host)
        decorateAt(host, { editable: true })
      }
    })
    main.addEventListener('dragstart', (e) => {
      const el2 = e.target instanceof Element ? e.target : null
      if (!e.dataTransfer || el2?.closest('[draggable="true"],a,img')) return
      putSelection(e.dataTransfer)
    })
  }

  /** What the window and the document are listened to for, once. */
  install(): void {
    // A chip is focusable only where nothing is editable (reading view, a
    // read-only file), and Enter on it must OPEN it. On `window`, capture
    // phase: the editor's own keymap listens on the document in the capture
    // phase, finds the chip's line by `[data-edit]` and treats ⏎ as "split
    // this block" — measured in reading view, Tab to a date and ⏎ emptied the
    // line into a new block. Window capture runs first and keeps the key.
    window.addEventListener('keydown', (e) => {
      const chip = e.target as HTMLElement
      if ((e.key === 'Enter' || e.key === ' ') && chip instanceof HTMLElement && chip.classList.contains(AT_CLASS) &&
          chip.closest('.sp-main') && !chip.isContentEditable) {
        e.preventDefault()
        e.stopPropagation()
        this.activate(chip)
      }
    }, true)
    // COPY, CUT AND DRAG CARRY THE TOKEN. A browser serializes what is DRAWN,
    // and a shadow host's light DOM is not: "Ship @2026-12-22 now" was put on
    // the clipboard as "Ship  now", so cutting a line and pasting it lost the
    // date. The token goes instead, in both flavours.
    //
    // After the editor's own listener: a selection that crosses blocks is
    // clipboard.ts's, and it carries the blocks themselves.
    for (const type of ['copy', 'cut'] as const) {
      document.addEventListener(type, (e) => {
        if (e.defaultPrevented || !(e.target instanceof Element) || !e.target.closest('.sp-main') || !e.clipboardData || !putSelection(e.clipboardData)) return
        e.preventDefault()
        if (type === 'cut' && !this.host.readOnly()) document.execCommand('delete')
      })
    }
    const leave = () => { if (document.visibilityState === 'hidden') this.leave() }
    document.addEventListener('visibilitychange', leave)
    window.addEventListener('pagehide', () => this.leave())
  }

  private activate(chip: HTMLElement): void {
    const iso = chip.dataset.at
    if (iso) { this.openDay(iso); return }
    const name = chip.dataset.person
    if (name) this.openPerson(name, chip)
  }

  /** A date was clicked: its journal entry, made now if this is the first ask. */
  openDay(iso: string): void {
    const s = this.host.store
    const page = journalFor(s.doc, iso)
    if (page && !page.archived) { this.host.goTo(page.id); return }
    if (this.host.readOnly()) {
      this.host.notice(t('This file has no journal entry for {date}', { date: absLabel({ iso }, dateLocale()) }))
      return
    }
    this.host.openJournal(iso)
  }

  /** A person was clicked: where they are mentioned, and what is theirs. */
  openPerson(name: string, anchor: HTMLElement): void {
    const s = this.host.store
    const p = this.people().find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? { name }
    const { mentioned, assigned } = pagesForPerson(s.doc, p.name)
    this.host.popover(anchor, (pop, close) => {
      pop.classList.add('sp-atperson')
      const head = el('div', 'sp-atperson-head')
      const dot = el('span', 'sp-dot', initialOf(p.name))
      dot.style.backgroundColor = personColor(p)
      head.append(dot, el('strong', '', p.name))
      pop.append(head)
      const list = (caption: string, pages: Page[]) => {
        if (!pages.length) return
        pop.append(el('div', 'sp-atperson-cap', caption))
        const ul = el('ul', 'sp-results')
        for (const pg of pages.slice(0, 12)) {
          const li = document.createElement('li')
          const b = el('button', 'sp-result') as HTMLButtonElement
          b.type = 'button'
          const ico = el('span', 'sp-result-ico')
          ico.innerHTML = ICONS.page
          const txt = el('span', 'sp-result-txt')
          txt.append(el('strong', '', pg.title || t('Untitled')))
          b.append(ico, txt)
          b.addEventListener('click', () => { close(); this.host.goTo(pg.id) })
          li.append(b)
          ul.append(li)
        }
        pop.append(ul)
      }
      list(t('Mentioned on'), mentioned)
      list(t('Assigned to them'), assigned)
      if (!mentioned.length && !assigned.length) pop.append(el('p', 'sp-atnote', t('No page mentions {name} yet.', { name: p.name })))
    })
  }

  // ---- the picker --------------------------------------------------------------

  /**
   * `@` was typed. Called from the editor's keydown, BEFORE the character lands,
   * so it only answers whether a picker will open; the picker itself opens a
   * turn later, when the `@` is in the line.
   */
  wantsPicker(blockType: string): boolean {
    if (this.host.readOnly() || blockType === 'code' || blockType === 'math' || blockType === 'diagram') return false
    const sel = getSelection()
    if (!sel || !sel.rangeCount) return false
    const r = sel.getRangeAt(0)
    // never inside a link's words or inline code
    let n: Node | null = r.startContainer
    while (n && !(n instanceof HTMLElement && n.dataset.edit)) {
      if (n instanceof HTMLElement && (n.tagName === 'A' || n.tagName === 'CODE')) return false
      n = n.parentNode
    }
    // the @ must open a word, as the token scanner requires
    const before = r.startContainer.nodeType === Node.TEXT_NODE
      ? (r.startContainer.nodeValue ?? '').slice(0, r.startOffset).slice(-1)
      : ''
    return !before || !/[\p{L}\p{N}_@\u23F0]/u.test(before)
  }

  /** Open the picker for the `@` just typed into `host`. */
  openPicker(blockId: string, host: HTMLElement): void {
    const sel = getSelection()
    if (!sel || !sel.rangeCount) return
    const r = sel.getRangeAt(0)
    const node = r.startContainer
    if (node.nodeType !== Node.TEXT_NODE || !host.contains(node)) return
    const text = node.nodeValue ?? ''
    const at = text.lastIndexOf('@', r.startOffset - 1)
    if (at < 0 || r.startOffset - at > 32) return
    // anything typed after the @ before this opened (a fast typist) seeds the filter
    const typed = text.slice(at + 1, r.startOffset)
    if (/\s/.test(typed)) return
    // WHERE THE @ IS, AS A TEXT OFFSET INTO THE HOST — never a node reference.
    // Opening the picker blurs the line, and the editor's blur (canonicalize,
    // the #tag settle's normalize) replaces text nodes; so does a
    // collaborator's edit, which repaints the page while this is open. A held
    // node was then detached, and the pick landed at the END of a stale copy:
    // "#urgent ship @" became "#urgent ship @@2026-12-22" (measured). An
    // offset (DOM text equals model text — chips carry their token) survives
    // both, and the live host is looked up again by block id.
    const offset = (() => { const rr = document.createRange(); rr.setStart(host, 0); rr.setEnd(node, at); return rr.toString().length })()
    const want = '@' + typed
    const anchor = r.getBoundingClientRect()
    const s = this.host.store
    this.picking = true

    /** The line as it is NOW: the same element, or its repaint. */
    const live = (): HTMLElement | null => {
      if (host.isConnected) return host
      const h = document.querySelector<HTMLElement>(`[data-edit="${CSS.escape(blockId)}"]`)
      return h?.isContentEditable ? h : null
    }
    /** The `@query` in `h`, if it is still where it was. */
    const locate = (h: HTMLElement, again = true): { node: Text; at: number } | null => {
      h.normalize()
      const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT)
      let pos = 0
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        if (offset < pos + n.length) {
          const i = offset - pos
          if (n.data.slice(i, i + want.length) !== want) return null
          // a repaint may have drawn "@Ada" as a chip around our @: take it apart
          const chip = n.parentElement?.closest<HTMLElement>('.' + AT_CLASS)
          if (chip && h.contains(chip)) {
            if (!again) return null
            chip.replaceWith(document.createTextNode(chip.textContent ?? ''))
            return locate(h, false)
          }
          return { node: n, at: i }
        }
        pos += n.length
      }
      return null
    }

    const pop = el('div', 'sp-pop sp-atpop')
    pop.setAttribute('role', 'dialog')
    pop.setAttribute('aria-label', t('Mention a date, person or page'))
    const find = document.createElement('input')
    find.className = 'sp-find'
    find.placeholder = t('Date, person or page…')
    find.setAttribute('aria-label', t('Mention a date, person or page'))
    find.setAttribute('role', 'combobox')
    find.setAttribute('aria-expanded', 'true')
    find.value = typed
    const list = el('ul', 'sp-results')
    list.setAttribute('role', 'listbox')
    list.id = 'sp-atlist'
    find.setAttribute('aria-controls', list.id)
    const foot = el('p', 'sp-atnote', t('Add “remind” to be reminded — reminders ring while this file is open.'))
    pop.append(find, list, foot)

    interface Item { icon: HTMLElement; label: string; sub: string; run: () => void }
    let items: Item[] = []
    let sel2 = 0

    const caretAt = (h: HTMLElement, place: (rr: Range) => void) => {
      h.focus()
      const c = getSelection()
      if (!c) return
      const rr = document.createRange()
      place(rr)
      rr.collapse(true)
      c.removeAllRanges(); c.addRange(rr)
    }
    const commitFrom = (h: HTMLElement) => {
      s.commit(() => {
        const blk = s.block(blockId)
        if (blk) blk.html = sanitizeInline(readInline(h))
      }, { structure: false })
    }
    // NOTHING TYPED IS EVER SWALLOWED. "meet me @ home" opens this picker at
    // the @, and the words after it land in the filter; when it closes without
    // a pick (Escape, a leading space, a space after no match) they go back
    // into the line, exactly as typed, as one commit.
    let closed = false
    const bail = (focusBack = true) => {
      if (closed) return
      closed = true
      this.picking = false
      this.host.closeOverlay()
      const h = live()
      if (!h) return
      const spot = locate(h)
      const extra = find.value.startsWith(typed) ? find.value.slice(typed.length) : ''
      let caret: { node: Node; at: number } | null = spot ? { node: spot.node, at: spot.at + want.length } : null
      if (extra && !this.host.readOnly()) {
        const tail = !!spot && (h.textContent ?? '').length > offset + want.length
        // a space at the end of a line collapses unless it is a no-break one —
        // what the browser itself inserts when you type it there
        const words = !tail ? extra.replace(/ $/, '\u00a0') : extra
        if (spot) {
          spot.node.insertData(spot.at + want.length, words)
          caret = { node: spot.node, at: spot.at + want.length + words.length }
        } else {
          const tn = document.createTextNode(words)
          h.append(tn)
          caret = { node: tn, at: tn.length }
        }
        commitFrom(h)
      }
      if (focusBack) {
        const c = caret
        caretAt(h, (rr) => { if (c && c.node.isConnected) rr.setStart(c.node, Math.min(c.at, (c.node as Text).length)); else { rr.selectNodeContents(h); rr.collapse(false) } })
      }
    }

    // Replace the `@query` in the line with `made`, then commit ONCE: one pick,
    // one undo step, one CRDT text batch.
    const insert = (made: Node) => {
      if (closed) return
      closed = true
      this.picking = false
      this.host.closeOverlay()
      const h = live()
      if (!s.block(blockId) || !h || this.host.readOnly()) return
      const spot = locate(h)
      // what follows decides the gap: a space already there is enough, a word
      // needs one, and the end of the line needs one that does not collapse
      let next = ''
      if (spot) {
        next = (h.textContent ?? '').slice(offset + want.length, offset + want.length + 1)
        const rr = document.createRange()
        rr.setStart(spot.node, spot.at)
        rr.setEnd(spot.node, spot.at + want.length)
        rr.deleteContents()
        rr.insertNode(made)
      } else {
        h.append(made)
      }
      let caret: { node: Node; at: number }
      if (/[ \u00a0]/.test(next) && made.nextSibling?.nodeType === Node.TEXT_NODE) {
        caret = { node: made.nextSibling, at: 1 }
      } else {
        const gap = document.createTextNode(next ? ' ' : '\u00a0')
        made.parentNode!.insertBefore(gap, made.nextSibling)
        caret = { node: gap, at: 1 }
      }
      delete h.dataset.empty
      commitFrom(h)
      caretAt(h, (rr) => { if (caret.node.isConnected) rr.setStart(caret.node, caret.at); else { rr.selectNodeContents(h); rr.collapse(false) } })
    }

    const icon = (svg: string): HTMLElement => { const i = el('span', 'sp-result-ico'); i.innerHTML = svg; return i }

    const build = () => {
      const q = find.value.trim()
      const loc = dateLocale()
      const now = new Date()
      items = []
      const groups: Array<[string, Item[]]> = []
      // dates
      const dates: Item[] = []
      const whens = parseWhen(q, { now, locale: loc })
      for (const w of whens) {
        dates.push({
          icon: icon(w.remind ? ICONS.bell : ICONS.calendar),
          label: w.remind ? t('Remind me {when}', { when: relLabel(w, now, loc) }) : relLabel(w, now, loc),
          sub: absLabel(w, loc),
          run: () => insert(dateChip(tokenOf(w), w, { editable: true })),
        })
      }
      // a time was given and no reminder asked for: offer one
      const first = whens[0]
      if (first?.time && !first.remind) {
        const w: When = { ...first, remind: true }
        dates.push({
          icon: icon(ICONS.bell), label: t('Remind me {when}', { when: relLabel(w, now, loc) }),
          sub: t('Rings while this file is open'),
          run: () => insert(dateChip(tokenOf(w), w, { editable: true })),
        })
      }
      // people
      const people: Item[] = []
      const ql = q.toLowerCase()
      for (const p of this.people()) {
        const n = p.name.toLowerCase()
        if (ql && !n.startsWith(ql) && !n.split(' ').some((part) => part.startsWith(ql))) continue
        const dot = el('span', 'sp-result-ico')
        const d = el('span', 'sp-dot', initialOf(p.name))
        d.style.backgroundColor = personColor(p)
        dot.append(d)
        people.push({
          icon: dot, label: p.name,
          sub: p.name.toLowerCase() === this.host.me().toLowerCase() ? t('you') : '',
          run: () => insert(personChip('@' + p.name, p, { editable: true })),
        })
        if (people.length >= 5) break
      }
      // pages — the [[ picker's link, so a page mention IS a page link
      const pages: Item[] = []
      if (q) {
        for (const pg of livePages(s.doc)) {
          if (pg.archived) continue
          if (!namesOf(pg).some((n) => n.toLowerCase().includes(ql))) continue
          pages.push({
            icon: icon(ICONS.page), label: pg.title || t('Untitled'), sub: '',
            run: () => {
              const a = document.createElement('a')
              a.setAttribute('href', '#p/' + pg.id)
              a.textContent = pg.title || t('Untitled')
              insert(a)
            },
          })
          if (pages.length >= 5) break
        }
      }
      // A person comes first when the words are their name ("@tom" with a Tom
      // here), or when the only date reading is the start of a reminder word
      // ("@ale" is Alex before it is "alert"). Otherwise dates lead.
      const oneWord = !!ql && !/\s/.test(ql)
      const named = oneWord && this.people().some((p) => p.name.toLowerCase().split(' ').includes(ql))
      const peopleFirst = named || (oneWord && !!whens[0]?.remind && !/\d/.test(ql))
      if (people.length && peopleFirst) groups.push([t('People'), people])
      if (dates.length) groups.push([t('Date'), dates])
      if (people.length && !peopleFirst) groups.push([t('People'), people])
      if (pages.length) groups.push([t('Pages'), pages])

      list.replaceChildren()
      for (const [cap, rows] of groups) {
        const c = el('li', 'sp-results-cap', cap)
        c.setAttribute('role', 'presentation')
        list.append(c)
        for (const it of rows) {
          const i = items.length
          items.push(it)
          const li = document.createElement('li')
          const b = el('button', 'sp-result') as HTMLButtonElement
          b.type = 'button'
          b.id = `sp-at-opt-${i}`
          b.setAttribute('role', 'option')
          const txt = el('span', 'sp-result-txt')
          txt.append(el('strong', '', it.label))
          if (it.sub) txt.append(el('span', '', it.sub))
          b.append(it.icon, txt)
          // pointerdown, not click: the press must not blur the filter first
          b.addEventListener('mousedown', (e) => e.preventDefault())
          b.addEventListener('click', () => it.run())
          li.append(b)
          list.append(li)
        }
      }
      if (!items.length) list.append(el('li', 'sp-noresult', t('Nothing matches — try “tomorrow”, “Friday 3pm” or a name')))
      sel2 = 0
      mark()
    }
    const mark = () => {
      list.querySelectorAll<HTMLElement>('.sp-result').forEach((r2, i) => {
        r2.classList.toggle('sp-sel', i === sel2)
        r2.setAttribute('aria-selected', String(i === sel2))
        if (i === sel2) { r2.scrollIntoView?.({ block: 'nearest' }); find.setAttribute('aria-activedescendant', r2.id) }
      })
    }
    find.addEventListener('input', (e) => {
      // A space straight after the @ is prose ("meet me @ home"). So are two
      // words nothing matches — but ONE is not: "last " and "jan " are on
      // their way to "last friday" and "jan 12".
      if (/^\s/.test(find.value) && !(e as InputEvent).isComposing) { bail(); return }
      build()
      if (!items.length && /\s$/.test(find.value) && find.value.trim().split(/\s+/).length >= 2) bail()
    })
    find.addEventListener('keydown', (e) => {
      // ⏎ and the arrows belong to an input method while it is composing
      if (e.isComposing || e.keyCode === 229) return
      const n = items.length
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); sel2 = (sel2 + 1) % n; mark() }
      else if (e.key === 'ArrowUp' && n) { e.preventDefault(); sel2 = (sel2 - 1 + n) % n; mark() }
      else if ((e.key === 'Enter' || e.key === 'Tab') && n) { e.preventDefault(); items[sel2]?.run() }
      else if (e.key === 'Enter') { e.preventDefault(); bail() }
      else if (e.key === 'Backspace' && !find.value) { e.preventDefault(); bail() }
    })
    build()
    this.host.float(pop, anchor.width || anchor.height ? anchor : host, () => bail())
    // a press elsewhere closes the popover through the editor, which knows
    // nothing of the filter's words: give them back, and leave the focus
    // where the press put it
    find.addEventListener('blur', () => setTimeout(() => { if (!pop.isConnected) bail(false) }, 0))
    find.focus()
    find.setSelectionRange(find.value.length, find.value.length)
  }

  // ---- reminders -------------------------------------------------------------

  private firedKey(): string { return FIRED_KEY + (this.host.store.doc.docId ?? '') }

  /**
   * This reader's record of reminders already shown. Reader-local, never in the
   * file, and for a sealed space never a date or an id (atmention.ts SeenRecord).
   */
  private seen(): { keys: Set<string>; upTo: number } {
    let raw: string | null = null
    try { raw = localStorage.getItem(this.firedKey()) } catch { /* memory only */ }
    const rec = parseSeen(raw)
    const keys = new Set(this.firedMem)
    if (typeof rec === 'number') return { keys, upTo: rec }
    for (const k of rec) keys.add(k)
    if (raw && isBodySealed()) {
      // the space was sealed after this list was written: it must not stay
      this.firedMem = new Set(keys)
      try { localStorage.removeItem(this.firedKey()) } catch { /* no storage */ }
    }
    return { keys, upTo: 0 }
  }

  private markFired(keys: string[], all: ReadonlySet<string>): void {
    this.firedMem = new Set([...this.firedMem, ...keys])
    if (isBodySealed()) return
    try { localStorage.setItem(this.firedKey(), JSON.stringify([...all, ...keys].slice(-500))) } catch { /* no storage: it rings again next open */ }
  }

  /** Leaving a sealed space that rang: only WHEN it was left is remembered. */
  private leave(): void {
    if (!isBodySealed()) return
    this.seen() // drops a list from before it was sealed
    if (!this.firedMem.size) return
    try { localStorage.setItem(this.firedKey(), JSON.stringify(Date.now())) } catch { /* no storage */ }
  }
  /** shown in this session: all a browser with no storage, or a sealed space, keeps while open */
  private firedMem = new Set<string>()
  /** what the notice on screen is about, until it is opened or dismissed */
  private ringing: DatedMention[] = []

  /** Start watching the clock. Nothing is prompted, nothing is fetched. */
  startReminders(): void {
    if (this.timer) return
    setTimeout(() => this.check(), 1200)
    this.timer = setInterval(() => this.check(), POLL_MS)
  }

  private dated: { rev: number; doc: unknown; all: DatedMention[] } | null = null

  /** Ring whatever has come due. Public for the rig's clock. */
  check(): void {
    // a file left open over midnight: "Tomorrow" becomes "Today" in place,
    // and a reminder that has rung looks it
    const day = todayISO()
    if (this.day !== day || document.querySelector('.sp-at-remind:not(.sp-at-rang)')) refreshDates()
    this.day = day
    const { keys, upTo } = this.seen()
    // asked every few seconds, of a space that has usually not changed since
    const s = this.host.store
    if (this.dated?.rev !== s.revision || this.dated.doc !== s.doc) this.dated = { rev: s.revision, doc: s.doc, all: datedMentions(s.doc) }
    const due = dueReminders(s.doc, Date.now(), keys, upTo, this.dated.all)
    if (!due.length) return
    this.markFired(due.map((m) => m.key), keys)
    // a notice nobody has answered yet is added to, never replaced
    this.ringing = [...due, ...(this.toast?.isConnected ? this.ringing : [])]
    this.ring(this.ringing)
  }

  private ring(due: DatedMention[]): void {
    const loc = dateLocale()
    const first = due[0]
    const what = prettyText(first.text) || first.page.title || t('Untitled')
    this.toast?.remove()
    const box = el('div', 'sp-remind')
    box.setAttribute('role', 'alert')
    const ico = el('span', 'sp-remind-ico')
    ico.innerHTML = ICONS.bell
    const body = el('div', 'sp-remind-body')
    body.append(el('strong', '', due.length > 1 ? t('{n} reminders are due', { n: String(due.length) }) : t('Reminder')))
    body.append(el('span', 'sp-remind-what', what))
    body.append(el('span', 'sp-remind-when', `${relLabel(first.when, new Date(), loc)} · ${first.page.title || t('Untitled')}`))
    const open = el('button', 'sp-btn sp-remind-open', due.length > 1 ? t('Upcoming…') : t('Open')) as HTMLButtonElement
    open.type = 'button'
    open.addEventListener('click', () => {
      box.remove()
      if (due.length > 1) this.openUpcoming()
      else this.host.goTo(first.page.id, first.blockId)
    })
    const x = el('button', 'sp-btn sp-remind-x') as HTMLButtonElement
    x.type = 'button'
    x.innerHTML = ICONS.close
    x.title = t('Dismiss')
    x.setAttribute('aria-label', t('Dismiss'))
    x.addEventListener('click', () => box.remove())
    box.append(ico, body, open, x)
    document.body.append(box)
    this.toast = box
    // the system notification: only ever with a permission the reader granted
    // from an explicit click in Upcoming — never asked for here. The system
    // keeps what it shows, so a sealed space sends no words of its own.
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const sealed = isBodySealed()
        const n = new Notification(due.length > 1 ? t('{n} reminders are due', { n: String(due.length) }) : t('Reminder'), {
          body: sealed ? '' : `${what} — ${absLabel(first.when, loc)}`,
          // the minute: two tabs of one file show one, and a later reminder
          // still alerts (a reused tag replaces the old one silently)
          tag: `bento-spaces-reminder:${this.host.store.doc.docId ?? ''}:${Math.floor(Date.now() / 60000)}`,
        })
        n.addEventListener('click', () => { window.focus(); n.close() })
      }
    } catch { /* a host without notifications */ }
  }

  // ---- Upcoming ----------------------------------------------------------------

  /** The rows of the Upcoming list, for the dialog and the journal's card. */
  private rows(list: DatedMention[], close?: () => void): HTMLElement {
    const loc = dateLocale()
    const now = new Date()
    const ul = el('ul', 'sp-results sp-upcoming-list')
    for (const m of list.slice(0, 40)) {
      const li = document.createElement('li')
      const b = el('button', 'sp-result') as HTMLButtonElement
      b.type = 'button'
      const ico = el('span', 'sp-result-ico')
      ico.innerHTML = m.when.remind ? ICONS.bell : ICONS.calendar
      const txt = el('span', 'sp-result-txt')
      txt.append(el('strong', '', prettyText(m.text) || m.page.title || t('Untitled')))
      txt.append(el('span', '', `${relLabel(m.when, now, loc)} · ${m.page.title || t('Untitled')}`))
      b.title = absLabel(m.when, loc)
      b.append(ico, txt)
      b.addEventListener('click', () => { close?.(); this.host.goTo(m.page.id, m.blockId) })
      li.append(b)
      ul.append(li)
    }
    return ul
  }

  /** The dialog: what has rung this week, and the next two weeks. */
  openUpcoming(): void {
    this.host.dialog(t('Upcoming'), (body, close) => {
      body.classList.add('sp-upcoming')
      const { due, soon } = upcoming(this.host.store.doc, new Date(), 14)
      if (due.length) {
        body.append(el('h3', 'sp-upcoming-cap', t('Reminders this week')))
        body.append(this.rows(due, close))
      }
      body.append(el('h3', 'sp-upcoming-cap', t('Next two weeks')))
      if (soon.length) body.append(this.rows(soon, close))
      else body.append(el('p', 'sp-atnote', t('Nothing dated in the next two weeks. Type @ in any line to add a date or a reminder.')))
      // HONEST ABOUT THE CLOCK: there is no server, so nothing rings while the
      // file is closed, and the UI says so rather than implying otherwise.
      body.append(el('p', 'sp-atnote', t('Reminders ring while this file is open in a browser — nothing is sent anywhere, so nothing rings while it is closed.')))
      this.notifyControl(body)
    })
  }

  /** The system-notification opt-in: asked for only from this click. */
  private notifyControl(body: HTMLElement): void {
    if (!('Notification' in window)) return
    const perm = Notification.permission
    if (perm === 'granted') { body.append(el('p', 'sp-atnote', t('Reminders also show as system notifications.'))); return }
    if (perm === 'denied') { body.append(el('p', 'sp-atnote', t('System notifications are blocked for this file in your browser settings.'))); return }
    const b = el('button', 'sp-btn sp-upcoming-notify', t('Also show system notifications')) as HTMLButtonElement
    b.type = 'button'
    b.addEventListener('click', async () => {
      try {
        const r = await Notification.requestPermission()
        // closed without an answer: still undecided, so the button stays
        if (r === 'default') return
        b.replaceWith(el('p', 'sp-atnote', r === 'granted'
          ? t('Reminders also show as system notifications.')
          : t('System notifications are blocked for this file in your browser settings.')))
      } catch { b.disabled = true }
    })
    body.append(b)
  }

  /**
   * The card on a journal entry: the lines anywhere in the space that mention
   * THIS day — a date's backlinks — and, on today's entry, what is coming up,
   * so the day's page shows what is due without anyone asking. Editor chrome,
   * outside every editable host, so it never reaches the model. Null when
   * there is nothing to show.
   */
  journalCard(iso: string, pageId: string): HTMLElement | null {
    const doc = this.host.store.doc
    const onDay = datedMentions(doc).filter((m) => m.when.iso === iso && m.page.id !== pageId)
    let soon: DatedMention[] = []
    if (iso === todayISO()) {
      const u = upcoming(doc, new Date(), 7)
      // a line already listed as mentioning today is not listed twice
      const listed = new Set(onDay.map((m) => m.key))
      soon = [...u.due.slice(0, 3), ...u.soon].filter((m) => !listed.has(m.key) && (m.when.iso !== iso || m.when.remind))
    }
    if (!onDay.length && !soon.length) return null
    const card = el('section', 'sp-upcoming-card')
    const section = (title: string, list: DatedMention[], all: boolean) => {
      const head = el('div', 'sp-upcoming-head')
      head.append(el('span', 'sp-upcoming-title', title))
      if (all) {
        const b = el('button', 'sp-jstep', t('All…')) as HTMLButtonElement
        b.type = 'button'
        b.addEventListener('click', () => this.openUpcoming())
        head.append(b)
      }
      card.append(head, this.rows(list.slice(0, 6)))
    }
    card.setAttribute('aria-label', onDay.length ? t('Mentioned on this day') : t('Upcoming'))
    if (onDay.length) section(t('Mentioned on this day'), onDay, false)
    if (soon.length) section(t('Upcoming'), soon, true)
    return card
  }
}
