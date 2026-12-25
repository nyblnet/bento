// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Review comments on screen: the pins over the canvas, a thread's popover and
// the Comments panel. The format and every rule about it are comments.ts.
//
// WHAT THIS FILE PROMISES.
//
// - EVERYTHING A COMMENT SAYS IS TEXT. Its words and its author's name come
//   from a file somebody else wrote. They reach the page through textContent
//   and setAttribute only: never innerHTML, never a template with them in it,
//   and a web address in one is characters, not a link.
// - PINS ARE CHROME, NOT THE DRAWING. They live in a layer of their own over
//   the canvas, in SCREEN pixels (the same size at every zoom), and only those
//   the camera can see are in the DOM. Present mode (body.dp-on), print, the
//   SVG export and the still never show one.
// - EVERY CHANGE IS ONE UNDO STEP, through store.changeComments, as slides
//   does it. A locked copy shows the threads and offers nothing to change.
// - WHAT OPENS RETURNS FOCUS TO THE CANVAS when it closes, so the keys keep
//   working where the person was.
// - THE NAME IS THE READER'S. Asked for once, kept by this browser under the
//   suite's key (`bento-author`, which slides uses too), never taken from the
//   network and never written anywhere but on the comments it signs.

import './comments.css'
import type { Store } from './store.ts'
import type { Canvas } from './canvas.ts'
import { isEdge, uid, type Item, type Page, type Pt } from './model.ts'
import { kindOf } from './kinds.ts'
import {
  AUTHOR_MAX, TEXT_MAX, addReply, addThread, anchorOf, cleanAuthor, itemPoint, pageThreads, removeReply, removeThread,
  setResolved, threadsOf, type DrawComment, type Thread,
} from './comments.ts'
import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { locale, t } from './i18n.ts'

/** The pin's size, px; its pointed corner sits PIN_GAP px off the anchor, so
 *  a selected shape's corner handle stays free to grab. */
const PIN = 26
export const PIN_GAP = 4
const AUTHOR_KEY = 'bento-author'

type Filter = 'open' | 'resolved' | 'all'

export interface CommentsHost {
  store: Store
  canvas: Canvas
  /** where the pins and the thread float: the canvas's own box */
  stage: HTMLElement
  /** where the panel goes, beside the stage */
  main: HTMLElement
  toast(msg: string): void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function btn(cls: string, text: string, onClick: () => void, label?: string): HTMLButtonElement {
  const b = el('button', cls, text)
  b.type = 'button'
  if (label) { b.title = label; b.setAttribute('aria-label', label) }
  b.addEventListener('click', onClick)
  return b
}

/** "3 minutes ago", in the reader's language, from the browser's own words. */
function when(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const s = (Date.now() - ms) / 1000
  const lang = locale() === 'x-pseudo' ? 'en' : locale()
  try {
    const rel = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
    if (s < 45) return rel.format(0, 'second')
    if (s < 3600) return rel.format(-Math.round(s / 60), 'minute')
    if (s < 86400) return rel.format(-Math.round(s / 3600), 'hour')
    if (s < 86400 * 30) return rel.format(-Math.round(s / 86400), 'day')
    return new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(ms)
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

export class CommentsUI {
  /** the next click on the canvas places a comment */
  placing = false
  readonly layer: HTMLElement
  readonly panel: HTMLElement
  private pop: HTMLElement | null = null
  /** what the popover shows: a thread, or a comment being written */
  private popFor: { thread: string } | { draft: { page: string; el?: string; x: number; y: number } } | null = null
  private filter: Filter = 'open'
  private queued = false
  private panelQueued = false
  private onModeChange: (on: boolean) => void = () => {}

  constructor(private host: CommentsHost) {
    const { store, canvas, stage, main } = host
    this.layer = el('div', 'd-pins')
    stage.append(this.layer)
    this.panel = el('aside', 'd-cpanel')
    this.panel.hidden = true
    main.append(this.panel)

    store.on('doc', () => {
      const c = store.lastChange
      this.queue()
      if (c.comments || c.full) { this.refreshPop(); this.queuePanel() }
    })
    let shown = store.pageId
    store.on('view', () => {
      // another page: what was open there is not on this one
      if (store.pageId !== shown) {
        // …unless the page was deleted by somebody else: then what is being
        // written goes on, about the page that is open now
        const words = !store.lastChange.gone || store.doc.pages.some((p) => p.id === shown) ? '' : this.pop?.querySelector('textarea')?.value ?? ''
        shown = store.pageId
        this.close(false)
        if (words.trim() && this.editable) queueMicrotask(() => this.goOn(words))
      }
      this.queue()
      this.queuePanel()
    })
    // a wheel over a pin still pans and zooms the canvas under it
    this.layer.addEventListener('wheel', (e) => {
      e.preventDefault()
      canvas.root.dispatchEvent(new WheelEvent('wheel', e))
    }, { passive: false })
    // a drag moves shapes without telling the store until it ends: keep the
    // pins on what they are about while it runs
    canvas.root.addEventListener('pointermove', (e) => { if (e.buttons) this.queue() })
    // …and when it ends or is put back (Escape mid-drag tells the store
    // nothing), the pins return with what they are about
    for (const ev of ['pointerup', 'pointercancel', 'keyup'] as const) canvas.root.addEventListener(ev, () => this.queue())

    // The comment tool's click. Taken before the canvas sees it, so placing a
    // comment never selects, drags or draws anything.
    canvas.root.addEventListener('pointerdown', (e) => {
      if (!this.placing || e.button !== 0) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const p = canvas.toPage(e.clientX, e.clientY)
      const it = canvas.hit(p)
      this.setPlacing(false)
      this.compose(it ? this.draftOn(it) : { page: store.pageId, x: round(p.x), y: round(p.y) })
    }, true)
    canvas.root.addEventListener('keydown', (e) => this.onKey(e), true)
    document.addEventListener('pointerdown', (e) => {
      if (!this.pop) return
      const n = e.target as Node
      if (this.pop.contains(n) || (n instanceof Element && n.closest('.d-pin, .d-cpanel'))) return
      // words being written are not thrown away by a click elsewhere
      if (this.pop.querySelector<HTMLTextAreaElement>('.d-ctext')?.value.trim()) return
      this.close(false)
    }, true)
  }

  /** The bar's tool button follows this. */
  onMode(fn: (on: boolean) => void): void { this.onModeChange = fn }

  get editable(): boolean { return !this.host.store.readOnly }

  // ─────────────────────────────────────────────────────────── the tool

  /** Turn the comment tool on or off. On, the next click on the canvas puts a
   *  comment there, or on the shape it lands on. */
  setPlacing(on: boolean): void {
    if (on && !this.editable) return
    if (on) this.host.canvas.setTool({ t: 'select' }) // before: that hook turns this off
    this.placing = on
    this.host.canvas.root.classList.toggle('d-commenting', on)
    this.onModeChange(on)
  }

  /** The canvas chose another tool. */
  toolChanged(): void { if (this.placing) this.setPlacing(false) }

  /** The menu's and the key's entry: on the selected item when there is one,
   *  else the tool, so the next click says where. */
  add(): void {
    if (!this.editable) return
    const { store } = this.host
    const sel = [...store.selection]
    const it = sel.length ? store.page.shapes.find((s) => s.id === sel[0]) : undefined
    if (it) { this.close(false); this.compose(this.draftOn(it)); return }
    this.tool()
  }

  /** The bar's button: always the tool, whatever is selected. */
  tool(): void {
    if (!this.editable) return
    this.close(false)
    this.setPlacing(true)
    this.host.toast(t('Click where the comment goes, or on a shape.'))
    this.host.canvas.root.focus({ preventScroll: true })
  }

  private draftOn(it: Item): { page: string; el: string; x: number; y: number } {
    const p = this.pointOf(it)
    return { page: this.host.store.pageId, el: it.id, x: p.x, y: p.y }
  }

  private onKey(e: KeyboardEvent): void {
    // a label being written inside the canvas: its keys are its own
    const at = e.target as HTMLElement | null
    if (at && at !== this.host.canvas.root && (at.tagName === 'TEXTAREA' || at.tagName === 'INPUT' || at.isContentEditable)) return
    if (e.key === 'Escape' && this.placing) {
      this.setPlacing(false)
      e.preventDefault(); e.stopImmediatePropagation()
      return
    }
    // an open popover closes from the canvas too; a drag under way goes first
    if (e.key === 'Escape' && this.pop && !this.host.canvas.busy) {
      this.close(true)
      e.preventDefault(); e.stopImmediatePropagation()
      return
    }
    if (this.placing && e.key === 'Enter') {
      // no pointer to say where: the middle of what is on screen
      const v = this.host.canvas.viewBox()
      this.setPlacing(false)
      this.compose({ page: this.host.store.pageId, x: round(v.x + v.w / 2), y: round(v.y + v.h / 2) })
      e.preventDefault(); e.stopImmediatePropagation()
      return
    }
    // Alt+Shift+C (Shift+C connects from the selection) is the 'comment' command in the
    // list (main.ts, through commands.ts), so the sheet and palette have it
  }

  // ───────────────────────────────────────────────────────────── pins

  queue(): void {
    if (this.queued) return
    this.queued = true
    requestAnimationFrame(() => { this.queued = false; this.paint() })
  }

  /** Where a thread's pin points, in page coordinates, on the page shown. */
  private anchor(root: DrawComment, page: Page): Pt {
    return anchorOf(root, page, (it) => this.pointOf(it))
  }

  /** Where the canvas draws `it`'s comment point: a connector's label point
   *  (its glued ends store none), a shape's top right corner. */
  private pointOf(it: Item): Pt {
    const { canvas, store } = this.host
    return isEdge(it) ? canvas.routeOf(it).label : itemPoint(it, (id) => store.page.shapes.find((s) => s.id === id)) ?? { x: 0, y: 0 }
  }

  /** Draw the pins the camera can see. */
  paint(): void {
    const { store, canvas } = this.host
    const page = store.page
    const W = this.layer.clientWidth, H = this.layer.clientHeight
    const showResolved = !this.panel.hidden && this.filter !== 'open'
    const open = this.popFor && 'thread' in this.popFor ? this.popFor.thread : null
    const want: Array<{ th: Thread & { n: number }; s: Pt }> = []
    for (const th of pageThreads(store.doc, page.id)) {
      if (th.root.resolved && !showResolved && th.root.id !== open) continue
      const s = canvas.toScreen(this.anchor(th.root, page))
      // only what is on screen, and a pin's width beyond it
      if (s.x < -PIN * 2 || s.y < -PIN || s.x > W + PIN || s.y > H + PIN * 2) continue
      want.push({ th, s })
    }
    const have = new Map<string, HTMLButtonElement>()
    for (const n of [...this.layer.children] as HTMLButtonElement[]) {
      if (n.dataset.id && !n.classList.contains('new')) have.set(n.dataset.id, n)
      else n.remove()
    }
    const keep = new Set<string>()
    for (const { th, s } of want) {
      const id = th.root.id
      keep.add(id)
      let b = have.get(id)
      if (!b) {
        b = el('button', 'd-pin')
        b.type = 'button'
        b.dataset.id = id
        b.addEventListener('click', (e) => { e.stopPropagation(); this.openThread(id) })
        this.layer.append(b)
      }
      b.textContent = String(th.n)
      b.classList.toggle('resolved', !!th.root.resolved)
      b.classList.toggle('on', id === open)
      const said = t('Comment {n} by {author}: {text}', { n: String(th.n), author: th.root.author || t('Someone'), text: th.root.text.slice(0, 120) })
      b.setAttribute('aria-label', said)
      b.title = said
      b.style.left = `${s.x + PIN_GAP}px`
      b.style.top = `${s.y - PIN_GAP}px`
    }
    for (const [id, n] of have) if (!keep.has(id)) n.remove()
    // the comment being written has a pin of its own, where it will go
    if (this.popFor && 'draft' in this.popFor && this.popFor.draft.page === page.id) {
      const d = this.popFor.draft
      const s = canvas.toScreen(d.el ? this.anchor({ ...d, id: '', author: '', at: '', text: '' }, page) : d)
      const g = el('span', 'd-pin new', '+')
      g.setAttribute('aria-hidden', 'true')
      g.style.left = `${s.x + PIN_GAP}px`
      g.style.top = `${s.y - PIN_GAP}px`
      this.layer.append(g)
    }
    this.place()
  }

  // ──────────────────────────────────────────────────────── the popover

  private nameRow(): { row: HTMLElement; name: () => string | null } {
    const row = el('div', 'd-cname')
    let input: HTMLInputElement | null = null
    const ask = (): void => {
      input = el('input', 'd-cfield')
      input.type = 'text'
      input.maxLength = AUTHOR_MAX
      input.dir = 'auto'
      input.autocomplete = 'name'
      input.placeholder = t('Your name')
      input.setAttribute('aria-label', t('Your name'))
      input.value = lsGet(AUTHOR_KEY) ?? ''
      row.replaceChildren(input)
    }
    const known = lsGet(AUTHOR_KEY)
    if (known) {
      const said = el('span', 'd-cas')
      said.textContent = t('Commenting as {name}', { name: known })
      said.dir = 'auto'
      row.append(said, btn('d-link', t('Change'), () => { ask(); input?.focus() }))
    } else ask()
    return {
      row,
      name: () => {
        if (!input) return lsGet(AUTHOR_KEY)
        const v = cleanAuthor(input.value)
        if (!v) return null
        lsSet(AUTHOR_KEY, v)
        return v
      },
    }
  }

  private shell(label: string, title: string): { pop: HTMLElement; head: HTMLElement } {
    this.pop?.remove()
    const pop = el('div', 'd-cpop')
    pop.setAttribute('role', 'dialog')
    pop.setAttribute('aria-label', label)
    // (not stopped: ⌘S still saves from in here; the canvas never hears these)
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.close(true) }
    })
    // a drag inside must not reach the canvas under it
    pop.addEventListener('pointerdown', (e) => e.stopPropagation())
    pop.addEventListener('wheel', (e) => e.stopPropagation())
    const head = el('div', 'd-chead')
    const h = el('strong', '', title)
    head.append(h, btn('d-btn d-cx', '×', () => this.close(true), t('Close')))
    pop.append(head)
    this.host.stage.append(pop)
    this.pop = pop
    return { pop, head }
  }

  /** Words begun on a page that is gone, in a new comment on this one. */
  private goOn(words: string): void {
    const { store, canvas, toast } = this.host
    const v = canvas.viewBox()
    const key = `new ${store.pageId} `
    const had = this.drafts.get(key)
    this.drafts.set(key, had ? `${had}\n${words}` : words)
    this.compose({ page: store.pageId, x: round(v.x + v.w / 2), y: round(v.y + v.h / 2) })
    // at once: the next key typed is a letter of it, not a shortcut
    const ta = this.pop?.querySelector('textarea')
    ta?.focus({ preventScroll: true })
    ta?.setSelectionRange(ta.value.length, ta.value.length)
    toast(t('The page you were on was deleted. What you were writing goes on here.'))
  }

  /** Write a new comment at `draft`. */
  compose(draft: { page: string; el?: string; x: number; y: number }): void {
    if (!this.editable) return
    const { store } = this.host
    const { pop } = this.shell(t('New comment'), t('New comment'))
    this.popFor = { draft }
    const about = el('p', 'd-cabout')
    about.textContent = this.aboutText(draft.el, store.page)
    about.dir = 'auto'
    const ta = this.textBox(t('Add a comment…'))
    const key = `new ${draft.page} ${draft.el ?? ''}`
    this.keepDraft(ta, key)
    const who = this.nameRow()
    const err = el('p', 'd-err')
    err.setAttribute('role', 'alert')
    const post = (): void => {
      const text = ta.value.trim()
      if (!text) { ta.focus(); return }
      const author = who.name()
      if (!author) { err.textContent = t('Enter your name first. It is kept by this browser and shown on your comments.'); who.row.querySelector('input')?.focus(); return }
      const id = uid('c')
      let made = false
      store.changeComments(() => {
        made = addThread(store.doc, { id, page: draft.page, el: draft.el, x: draft.x, y: draft.y, author, at: new Date().toISOString(), text })
      })
      if (!made) { err.textContent = t('This drawing holds as many comments as it can.'); return }
      this.drafts.delete(key)
      this.openThread(id)
    }
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); post() } })
    const foot = el('div', 'd-cfoot')
    foot.append(el('span', 'd-grow'), btn('d-btn', t('Cancel'), () => { this.drafts.delete(key); this.close(true) }), btn('d-btn d-primary', t('Comment'), post))
    pop.append(about, ta, who.row, err, foot)
    this.queue()
    this.place()
    requestAnimationFrame(() => ta.focus({ preventScroll: true }))
  }

  /** Words typed and not posted, by what they are for. Escape and × put the
   *  popover away, not the words; Cancel and posting drop them. In memory only:
   *  an unposted comment is in neither the drawing nor the browser. */
  private drafts = new Map<string, string>()

  private keepDraft(ta: HTMLTextAreaElement, key: string): void {
    ta.value = this.drafts.get(key) ?? ''
    ta.addEventListener('input', () => { if (ta.value) this.drafts.set(key, ta.value); else this.drafts.delete(key) })
  }

  private textBox(placeholder: string): HTMLTextAreaElement {
    const ta = el('textarea', 'd-cfield d-ctext')
    ta.rows = 3
    ta.maxLength = TEXT_MAX
    ta.dir = 'auto'
    ta.placeholder = placeholder
    ta.setAttribute('aria-label', placeholder)
    return ta
  }

  /** What a thread is about, in words: a shape by its label or its kind. */
  private aboutText(elId: string | undefined, page: Page | undefined): string {
    if (!elId) return t('On the page')
    const it = page?.shapes.find((s) => s.id === elId)
    if (!it) return t('On something that was deleted')
    const name = it.text?.trim().replace(/\s+/g, ' ').slice(0, 60) || (isEdge(it) ? t('Connector') : t(kindOf(it.kind).name))
    return t('On {name}', { name })
  }

  /** Open a thread's popover by its pin (or, off screen, beside the panel). */
  openThread(id: string): void {
    const { store } = this.host
    const thread = threadsOf(store.doc).find((x) => x.root.id === id)
    if (!thread) { this.close(false); return }
    const n = pageThreads(store.doc, thread.root.page ?? '').find((x) => x.root.id === id)?.n
    const { pop } = this.shell(t('Comment thread'), n ? t('Comment {n}', { n: String(n) }) : t('Comment thread'))
    this.popFor = { thread: id }
    const body = el('div', 'd-cbody')
    pop.append(body)
    if (this.editable) {
      const ta = this.textBox(t('Reply…'))
      this.keepDraft(ta, `reply ${id}`)
      const who = this.nameRow()
      const err = el('p', 'd-err')
      err.setAttribute('role', 'alert')
      const send = (): void => {
        const text = ta.value.trim()
        if (!text) { ta.focus(); return }
        const author = who.name()
        if (!author) { err.textContent = t('Enter your name first. It is kept by this browser and shown on your comments.'); who.row.querySelector('input')?.focus(); return }
        let made = false
        store.changeComments(() => { made = addReply(store.doc, id, { id: uid('c'), author, at: new Date().toISOString(), text }) })
        if (!made) { err.textContent = t('This drawing holds as many comments as it can.'); return }
        this.drafts.delete(`reply ${id}`)
        this.openThread(id)
        requestAnimationFrame(() => this.pop?.querySelector<HTMLTextAreaElement>('.d-ctext')?.focus({ preventScroll: true }))
      }
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() } })
      const foot = el('div', 'd-cfoot')
      const resolve = btn('d-btn d-cresolve', '', () => {
        const live = threadsOf(store.doc).find((x) => x.root.id === id)
        if (!live) return
        const to = !live.root.resolved
        store.changeComments(() => { setResolved(store.doc, id, to) })
        // a thread put away closes; one brought back stays open to answer
        if (to) this.close(true)
      })
      const del = btn('d-btn d-cdel', t('Delete thread'), () => {
        store.changeComments(() => { removeThread(store.doc, id) })
        this.close(true)
      })
      foot.append(resolve, del, el('span', 'd-grow'), btn('d-btn d-primary', t('Reply'), send))
      pop.append(ta, who.row, err, foot)
    }
    this.fill(thread)
    this.queue()
    this.place()
    if (this.editable) requestAnimationFrame(() => this.pop?.querySelector<HTMLTextAreaElement>('.d-ctext')?.focus({ preventScroll: true }))
    else requestAnimationFrame(() => this.pop?.querySelector<HTMLButtonElement>('.d-cx')?.focus({ preventScroll: true }))
  }

  /** The thread's words, into the open popover. TEXT ONLY: every string here
   *  is from the file. */
  private fill(thread: Thread): void {
    const pop = this.pop
    if (!pop) return
    const { store } = this.host
    const body = pop.querySelector('.d-cbody')!
    body.replaceChildren()
    const page = store.doc.pages.find((p) => p.id === thread.root.page)
    const about = el('p', 'd-cabout')
    about.textContent = (page && page.id !== store.pageId ? `${page.name} · ` : '') + this.aboutText(thread.root.el, page)
    about.dir = 'auto'
    body.append(about)
    if (thread.root.resolved) body.append(el('p', 'd-cstate', t('Resolved')))
    const list = el('div', 'd-centries')
    for (const c of [thread.root, ...thread.replies]) {
      const e = el('div', 'd-centry')
      const top = el('div', 'd-cmeta')
      const who = el('b', '', c.author || t('Someone'))
      who.dir = 'auto'
      top.append(who, el('span', 'd-ctime', when(c.at)))
      if (c.parent !== undefined && this.editable) {
        top.append(el('span', 'd-grow'), btn('d-link d-cdel-reply', t('Delete reply'), () => {
          store.changeComments(() => { removeReply(store.doc, c.id) })
        }))
      }
      const p = el('p', 'd-cwords')
      p.textContent = c.text
      p.dir = 'auto'
      e.append(top, p)
      list.append(e)
    }
    body.append(list)
    const resolve = pop.querySelector('.d-cresolve')
    if (resolve) resolve.textContent = thread.root.resolved ? t('Reopen') : t('Resolve')
  }

  /** The drawing changed (an undo, a reply): show the thread as it is now. */
  private refreshPop(): void {
    if (!this.popFor || !('thread' in this.popFor)) return
    const id = this.popFor.thread
    const thread = threadsOf(this.host.store.doc).find((x) => x.root.id === id)
    if (!thread) { this.close(false); return }
    this.fill(thread)
  }

  /** Keep the popover beside its pin, inside the stage. */
  private place(): void {
    const pop = this.pop
    if (!pop || !this.popFor) return
    const { store, canvas, stage } = this.host
    let at: Pt | null = null
    if ('draft' in this.popFor) {
      const d = this.popFor.draft
      if (d.page === store.pageId) at = canvas.toScreen(d.el ? this.anchor({ ...d, id: '', author: '', at: '', text: '' }, store.page) : d)
    } else {
      const id = this.popFor.thread
      const root = store.doc.comments?.[id]
      if (root && root.page === store.pageId) at = canvas.toScreen(this.anchor(root, store.page))
    }
    const W = stage.clientWidth, H = stage.clientHeight
    const w = pop.offsetWidth || 320, h = pop.offsetHeight || 200
    let x: number, y: number
    if (at && at.x > -PIN && at.y > -PIN && at.x < W + PIN && at.y < H + PIN) {
      x = at.x + PIN_GAP + PIN + 8
      y = at.y - PIN_GAP - PIN
      if (x + w > W - 8) x = at.x - w - 8 // no room on the right: the left
    } else {
      // its pin is off screen, or on no page: against the panel's edge
      x = W - w - 12
      y = 12
    }
    pop.style.left = `${Math.round(Math.max(8, Math.min(x, W - w - 8)))}px`
    pop.style.top = `${Math.round(Math.max(8, Math.min(y, H - h - 8)))}px`
  }

  /** Close the popover; `focus` gives the keys back to the canvas. */
  close(focus: boolean): void {
    const had = !!this.pop
    this.pop?.remove()
    this.pop = null
    this.popFor = null
    if (had) this.queue()
    if (focus) this.host.canvas.root.focus({ preventScroll: true })
  }

  /** Camera moved: the pins and the popover go with the drawing. */
  onCamera(): void { this.paint() }

  // ───────────────────────────────────────────────────────────── panel

  get panelOpen(): boolean { return !this.panel.hidden }

  togglePanel(open = this.panel.hidden): void {
    this.panel.hidden = !open
    this.onPanelChange(open)
    if (open) { this.paintPanel(); this.panel.querySelector<HTMLElement>('.d-cfilter .on')?.focus() }
    else this.host.canvas.root.focus({ preventScroll: true })
    this.queue()
  }

  private onPanelChange: (open: boolean) => void = () => {}
  onPanel(fn: (open: boolean) => void): void { this.onPanelChange = fn }

  private queuePanel(): void {
    if (this.panel.hidden || this.panelQueued) return
    this.panelQueued = true
    requestAnimationFrame(() => { this.panelQueued = false; this.paintPanel() })
  }

  /** Every thread in the drawing, by page, filtered. Rows are text. */
  paintPanel(): void {
    if (this.panel.hidden) return
    const { store } = this.host
    const at = document.activeElement
    const hadFocus = at && this.panel.contains(at) ? (at as HTMLElement).dataset.key ?? null : null
    const all = threadsOf(store.doc)
    const counts = { open: all.filter((x) => !x.root.resolved).length, resolved: all.filter((x) => x.root.resolved).length, all: all.length }
    const head = el('div', 'd-cphead')
    head.append(el('h2', '', t('Comments')), btn('d-btn d-cx', '×', () => this.togglePanel(false), t('Close')))
    const filters = el('div', 'd-cfilter')
    filters.setAttribute('role', 'group')
    filters.setAttribute('aria-label', t('Threads to show'))
    const names: Array<[Filter, string]> = [['open', t('Unresolved')], ['resolved', t('Resolved')], ['all', t('All')]]
    for (const [f, name] of names) {
      const b = btn('d-cf' + (this.filter === f ? ' on' : ''), `${name} ${counts[f]}`, () => { this.filter = f; this.paintPanel(); this.queue() })
      b.dataset.key = `f-${f}`
      b.setAttribute('aria-pressed', String(this.filter === f))
      filters.append(b)
    }
    const list = el('div', 'd-clist')
    const shown = all.filter((x) => (this.filter === 'all' ? true : this.filter === 'resolved' ? !!x.root.resolved : !x.root.resolved))
    if (!shown.length) {
      list.append(el('p', 'd-empty', this.filter === 'resolved' ? t('No resolved comments.')
        : all.length ? t('Nothing left to resolve.') : t('No comments yet. Press Alt+Shift+C, then click the drawing.')))
    }
    let group = '\u0000'
    for (const th of shown) {
      const page = store.doc.pages.find((p) => p.id === th.root.page)
      const key = page?.id ?? ''
      if (key !== group) {
        group = key
        const h = el('h3', '', page ? page.name : t('On a page that was deleted'))
        h.dir = 'auto'
        list.append(h)
      }
      const n = page ? pageThreads(store.doc, page.id).find((x) => x.root.id === th.root.id)?.n : undefined
      const row = el('button', 'd-row d-crow' + (th.root.resolved ? ' resolved' : ''))
      row.type = 'button'
      row.dataset.key = `t-${th.root.id}`
      const badge = el('span', 'd-cbadge', n ? String(n) : '·')
      const meta = el('small')
      const who = el('b', '', th.root.author || t('Someone'))
      who.dir = 'auto'
      meta.append(who, document.createTextNode(` · ${when(th.root.at)}${th.replies.length ? ` · ${t('Replies: {n}', { n: String(th.replies.length) })}` : ''}`))
      const words = el('span', 'd-cexcerpt', th.root.text.replace(/\s+/g, ' ').slice(0, 200))
      words.dir = 'auto'
      row.append(badge, words, meta)
      row.addEventListener('click', () => this.jump(th.root.id))
      list.append(row)
    }
    this.panel.replaceChildren(head, filters, list)
    if (hadFocus) ([...this.panel.querySelectorAll<HTMLElement>('[data-key]')].find((x) => x.dataset.key === hadFocus))?.focus()
  }

  /** Go to a thread: its page, its pin in view, its popover open. */
  jump(id: string): void {
    const { store, canvas } = this.host
    const root = store.doc.comments?.[id]
    if (!root) return
    if (root.page && root.page !== store.pageId && store.doc.pages.some((p) => p.id === root.page)) store.openPage(root.page)
    if (root.page === store.pageId) {
      const p = this.anchor(root, store.page)
      const v = canvas.viewBox()
      const m = 60 / canvas.cam.z
      if (p.x < v.x + m || p.y < v.y + m || p.x > v.x + v.w - m || p.y > v.y + v.h - m) {
        canvas.setCamera({ x: p.x - v.w / 2, y: p.y - v.h / 2, z: canvas.cam.z })
      }
      if (root.el && store.page.shapes.some((s) => s.id === root.el)) store.select([root.el])
    }
    this.paint()
    this.openThread(id)
  }
}

const round = (v: number): number => Math.round(v * 100) / 100
