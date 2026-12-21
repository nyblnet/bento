// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// BLOCK SELECTION — Notion's fluid editor, on the keyboard and the mouse.
//
// Esc in a block selects that block; Esc again lets go. ↑ ↓ step a single
// selection, Shift+↑ ↓ and a shift-click extend it from its anchor, a drag that
// starts in the margin draws a marquee, and ⌘A pressed twice in a block takes
// the whole page. Whatever is selected is then one thing: ⌫ deletes it, ⌘C and
// ⌘X copy it out as Markdown (and plain html), ⌘D duplicates it, Tab and
// Shift+Tab nest it, ⌘⇧↑ ↓ move it and ⌘⌥0–8 turn it into another type. Each
// of those is ONE store.commit, so each is one ⌘Z — and, through the kernel
// CRDT, one batch for everyone else in the room.
//
// The same moves work on the ONE block holding the caret, without selecting it
// first: ⌘⇧↑ ↓ (the caret stays where it was), ⌘D and ⌘⌥digit.
//
// THE SHAPE OF THE SPLIT. The arithmetic — what a range is, what a group move
// does to a pre-order array — is blockops.ts, pure and rigged in node. This
// file is the keyboard, the pointer, the paint and the clipboard, and it is
// wired into editor.ts with a handful of lines (a key hook, a paint hook, a
// block-menu hook, the help sheet), because editor.ts is the file every other
// branch is also editing.
//
// THE TURN-INTO TABLE is Notion's own, so nobody's hands have to relearn it:
//
//   ⌘⌥0 text   ⌘⌥1 heading 1   ⌘⌥2 heading 2   ⌘⌥3 heading 3   ⌘⌥4 to-do
//   ⌘⌥5 bullet ⌘⌥6 numbered    ⌘⌥7 toggle      ⌘⌥8 code
//
// (Ctrl+Alt elsewhere.) Nothing in spaces used a ⌘⌥digit before; ⌘⌥N is the
// one ⌘⌥ chord it has. Keys are read by `code`, so a layout where ⌥1 types
// "¡" still turns a block into a heading — but on Windows and Linux the chord
// must ALSO produce the digit itself: Ctrl+Alt is AltGr there, and AltGr+7 on
// a German keyboard is how a `{` is typed. A chord that ate it would make a
// brace untypeable.
//
// NOTHING HERE IS A FORMAT CHANGE. The selection is view state (store.selection,
// already reported as presence), the operations write the fields that already
// exist (`type`, `parent`, the block array's order), and an older build opens
// everything this writes.

import type { Store } from './store'
import type { Block } from './model'
import { newBlock, tableOf } from './model.ts'
import { SPEC } from './blocks'
import { t } from './i18n'
import { row, caption, extra, keys, type Menu } from './menus.ts'
import { ICONS } from './icons'
import { blockFormatRow } from './blockbar'
import { sanitizeInline, textOf } from './sanitize'
import { blocksToMd, markdownCtx } from './about'
import {
  selectRange, rootsOf, withSubtrees, removeGroup, duplicateGroup, moveGroup,
  indentGroup, outdentGroup,
} from './blockops.ts'
import './blocksel.css'

/** What the selection needs from the editor around it. */
export interface BlockSelHost {
  store: Store
  /** the page scroller: blocks, margins, the marquee's ground */
  main: HTMLElement
  /** where the transient pieces (the marquee, the live region) are mounted */
  root: HTMLElement
  /** false in a read-only file and in the reading view: no block ops there */
  editable(): boolean
  /** a menu, popover or dialog has the keyboard */
  overlayOpen(): boolean
  repaint(): void
  /** put the caret into a block's text — at the end, or at the start */
  focusBlock(id: string, atEnd?: boolean): void
  /** the block the caret is in: its text host, or a table cell */
  caretBlock(): { id: string; host: HTMLElement } | null
  status(msg: string): void
  nudge(id: string): void
  menuAt(anchor: HTMLElement, label: string, fill: (m: Menu) => void): Menu
  /** one block's own options menu (editor.openBlockMenu) — ⌘/ on a selection of one */
  blockMenu(id: string, anchor: HTMLElement): void
}

const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform)

/** ⌘⌥digit → type. Notion's map, see the header. */
const TURN: Record<string, string> = {
  Digit0: 'p', Digit1: 'h1', Digit2: 'h2', Digit3: 'h3', Digit4: 'todo',
  Digit5: 'bullet', Digit6: 'number', Digit7: 'toggle', Digit8: 'code',
}

/** Pixels a press has to travel in the margin before it is a marquee, not a click. */
const DRAG_SLOP = 4

export class BlockSel {
  /** the selected blocks you can see, in page order — a RANGE (blockops.ts) */
  private ids: string[] = []
  private anchor: string | null = null
  private focusId: string | null = null
  private pageId = ''
  /** focusable, visually hidden, `role=status`: it holds the keyboard and the
   *  DOM selection while blocks are selected, and says how many */
  private sink: HTMLElement
  private said = ''

  constructor(private readonly h: BlockSelHost) {
    const sink = document.createElement('div')
    sink.className = 'sp-vh sp-bsel-sink'
    sink.tabIndex = -1
    sink.setAttribute('role', 'status')
    sink.setAttribute('aria-live', 'polite')
    // runtime chrome, never part of a saved file (PLATFORM §4)
    sink.setAttribute('data-bento-transient', '')
    h.root.append(sink)
    this.sink = sink

    h.main.addEventListener('mousedown', (e) => this.onDown(e), true)
    // A press anywhere else — the page list, the top bar, the panel — is the
    // end of the selection too, or the next ⌫ would delete blocks from a page
    // the reader has turned away from. Not while a menu or a popover is open:
    // that press is choosing what to do WITH the selection.
    document.addEventListener('mousedown', (e) => {
      if (!this.ids.length || h.main.contains(e.target as Node) || h.overlayOpen()) return
      this.clear()
    }, true)
    // the caret arriving in any text — a click, Tab from the title, the editor
    // placing it — is the end of a block selection
    h.main.addEventListener('focusin', (e) => {
      if (!this.ids.length) return
      const n = e.target as HTMLElement | null
      if (n?.closest?.('[data-edit], [data-cell], input, textarea, select, [contenteditable="true"]')) this.clear()
    })
    document.addEventListener('copy', (e) => this.onCopy(e, false))
    document.addEventListener('cut', (e) => this.onCopy(e, true))
  }

  /** The roots of the selection (blockops.ts rule 2), in page order. */
  roots(): string[] {
    const page = this.h.store.page
    return page ? rootsOf(page.blocks, this.ids) : []
  }

  // ---- the model of the selection ------------------------------------------

  /** The page's own node for every block drawn — never a header-strip field
   *  or a copy drawn somewhere else (an embed strips its ids; render.ts).
   *  One query for the page, not one per block: a marquee asks per mousemove. */
  private nodes(): Map<string, HTMLElement> {
    const out = new Map<string, HTMLElement>()
    for (const n of this.h.main.querySelectorAll<HTMLElement>('[data-block-id]')) {
      const id = n.dataset.blockId!
      if (!out.has(id) && !n.closest('.sp-props')) out.set(id, n)
    }
    return out
  }

  private node(id: string): HTMLElement | null {
    for (const n of this.h.main.querySelectorAll<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`)) {
      if (!n.closest('.sp-props')) return n
    }
    return null
  }

  /** The blocks you can see on this page, in page order. */
  private order(nodes = this.nodes()): string[] {
    const page = this.h.store.page
    if (!page) return []
    return page.blocks.filter((b) => nodes.get(b.id)?.getClientRects().length).map((b) => b.id)
  }

  private blockAt(target: EventTarget | null): string | null {
    const page = this.h.store.page
    let n = target instanceof Element ? target.closest<HTMLElement>('[data-block-id]') : null
    while (n) {
      const id = n.dataset.blockId!
      if (page?.blocks.some((b) => b.id === id) && !n.closest('.sp-props')) return id
      n = n.parentElement?.closest<HTMLElement>('[data-block-id]') ?? null
    }
    return null
  }

  /** Select `ids` (a range from `anchor` to `focus`) and take the keyboard. */
  private set(ids: string[], anchor = ids[0] ?? null, focus = ids[ids.length - 1] ?? null): void {
    this.ids = ids
    this.anchor = ids.length ? anchor : null
    this.focusId = ids.length ? focus : null
    this.pageId = this.h.store.pageId
    this.h.store.select(this.roots())
    this.paint()
    // after the paint, which drops anything not drawn (a header-strip field)
    if (this.ids.length) this.grab()
  }

  /** Let go. Leaves the focus alone: whatever took it (a click) keeps it. */
  clear(): void {
    if (!this.ids.length && !this.anchor) return
    this.ids = []
    this.anchor = this.focusId = null
    this.h.store.select([])
    this.paint()
  }

  /** The keyboard and the DOM selection go to the sink, so keys reach the
   *  editor and ⌘C fires a copy event in every engine. */
  private grab(): void {
    const a = document.activeElement as HTMLElement | null
    if (a && a !== this.sink && a !== document.body) a.blur?.()
    this.sink.focus({ preventScroll: true })
    const r = document.createRange()
    r.selectNodeContents(this.sink)
    const sel = getSelection()
    sel?.removeAllRanges()
    sel?.addRange(r)
  }

  /**
   * Draw the selection. Called after every page paint (editor.paintPage), so a
   * re-render, an undo or a collaborator's edit never leaves a highlight on a
   * node that is gone — or keeps an id that is: blocks someone else deleted
   * leave the selection here, as they leave store.selection (sync/session.ts).
   */
  paint(): void {
    const main = this.h.main
    for (const n of main.querySelectorAll<HTMLElement>('.sp-bsel')) {
      n.classList.remove('sp-bsel')
      n.removeAttribute('aria-selected')
    }
    if (this.ids.length && (!this.h.editable() || this.h.store.pageId !== this.pageId)) {
      this.ids = []
      this.anchor = this.focusId = null
      this.h.store.select([])
    }
    if (this.ids.length) {
      const live = new Set(this.order())
      const kept = this.ids.filter((id) => live.has(id))
      if (kept.length !== this.ids.length) {
        this.ids = kept
        if (!this.anchor || !live.has(this.anchor)) this.anchor = kept[0] ?? null
        if (!this.focusId || !live.has(this.focusId)) this.focusId = kept[kept.length - 1] ?? null
        this.h.store.select(this.roots())
      }
    }
    const roots = this.roots()
    const nodes = roots.length ? this.nodes() : new Map<string, HTMLElement>()
    for (const id of roots) {
      const n = nodes.get(id)
      if (!n) continue
      n.classList.add('sp-bsel')
      n.setAttribute('aria-selected', 'true')
    }
    main.classList.toggle('sp-bsel-on', roots.length > 0)
    this.say(roots.length)
    if (!roots.length && document.activeElement === this.sink) this.sink.blur()
  }

  private say(n: number): void {
    const text = n === 0 ? '' : n === 1 ? t('1 block selected') : t('{n} blocks selected', { n })
    if (text === this.said) return
    this.said = text
    this.sink.textContent = text
  }

  // ---- keys ------------------------------------------------------------------

  /** The editor's keydown hook. True when the key was spent here. */
  key(e: KeyboardEvent): boolean {
    if (!this.h.editable()) { if (this.ids.length) this.clear(); return false }
    if (this.h.overlayOpen() || e.isComposing) return false
    const mod = MAC ? e.metaKey : e.ctrlKey
    return this.ids.length ? this.groupKey(e, mod) : this.caretKey(e, mod)
  }

  /** Keys while blocks are selected. */
  private groupKey(e: KeyboardEvent, mod: boolean): boolean {
    // the keyboard went somewhere you type (the title, a panel field): that is
    // the end of the selection, and the key belongs to where it went
    const a = document.activeElement as HTMLElement | null
    if (a && a !== this.sink && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) {
      this.clear()
      return false
    }
    const k = e.key
    const go = (fn: () => void): true => { e.preventDefault(); fn(); return true }
    if (k === 'Escape') return go(() => this.clear())
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      const dir = k === 'ArrowUp' ? -1 : 1
      if (mod && e.shiftKey) return go(() => this.move(dir))
      if (e.altKey || mod) return false
      if (e.shiftKey) return go(() => this.extend(dir))
      return go(() => this.step(dir))
    }
    if (k === 'Enter' && !mod && !e.shiftKey && !e.altKey) return go(() => this.edit())
    if ((k === 'Backspace' || k === 'Delete') && !mod && !e.altKey) return go(() => this.remove())
    if (k === 'Tab' && !mod && !e.altKey) return go(() => this.nest(!e.shiftKey))
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyD') return go(() => this.duplicate())
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyA') return go(() => this.selectAll())
    const type = this.turnKey(e, mod)
    if (type) return go(() => this.turnInto(type))
    if (mod && e.key === '/') {
      const first = this.roots()[0]
      const grip = first ? this.node(first)?.querySelector<HTMLElement>(':scope > .sp-gutter > .sp-ghost[draggable]') : null
      const anchor = grip ?? (first ? this.node(first) : null)
      // a selection of several gets the group's menu; a selection of one, that
      // block's own — the editor's ⌘/ asks for a caret, and a selection has none
      if (anchor) return go(() => { if (!this.menu(first!, anchor)) this.h.blockMenu(first!, anchor) })
    }
    // ⌘C / ⌘X go through to the browser so the copy event fires; make sure the
    // DOM selection is still the sink's (a click on a grip can move it)
    if (mod && (e.code === 'KeyC' || e.code === 'KeyX') && !e.altKey) this.grab()
    return false
  }

  /** Keys with the caret in one block. */
  private caretKey(e: KeyboardEvent, mod: boolean): boolean {
    const cur = this.h.caretBlock()
    if (!cur) return false
    const page = this.h.store.page
    if (!page?.blocks.some((b) => b.id === cur.id)) return false
    const inCell = cur.host.hasAttribute('data-cell')
    if (e.key === 'Escape' && !mod && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.set([cur.id])
      return true
    }
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyA') {
      // the FIRST ⌘A is the browser's: it selects this block's text, which is
      // what it means inside one block in every editor. The second — the text
      // is already all selected, or there is none — takes every block.
      if (!wholeHostSelected(cur.host)) return false
      e.preventDefault()
      this.selectAll()
      return true
    }
    if (inCell) return false
    if (mod && e.shiftKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const at = caretOffset(cur.host)
      if (this.moveIds([cur.id], e.key === 'ArrowUp' ? -1 : 1)) this.restoreCaret(cur.id, at)
      return true
    }
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyD') {
      e.preventDefault()
      const copies = this.duplicateIds([cur.id])
      if (copies[0]) this.h.focusBlock(copies[0])
      return true
    }
    const type = this.turnKey(e, mod)
    if (type) {
      e.preventDefault()
      const at = caretOffset(cur.host)
      if (this.turnIds([cur.id], type)) this.restoreCaret(cur.id, at)
      return true
    }
    return false
  }

  private turnKey(e: KeyboardEvent, mod: boolean): string | null {
    if (!mod || !e.altKey || e.shiftKey) return null
    const type = TURN[e.code]
    if (!type) return null
    // AltGr: see the header. On a Mac ⌥ is never AltGr, and the key it types
    // (⌥1 = ¡) is not the digit, so only the code is asked there.
    if (!MAC && (!/^[0-9]$/.test(e.key) || e.getModifierState?.('AltGraph'))) return null
    return type
  }

  // ---- moving the selection --------------------------------------------------

  private step(dir: -1 | 1): void {
    const order = this.order()
    const from = dir < 0 ? this.ids[0] : this.ids[this.ids.length - 1]
    const i = order.indexOf(from)
    const j = i < 0 ? 0 : Math.max(0, Math.min(order.length - 1, i + dir))
    const id = order[j]
    if (!id) return
    this.set([id])
    this.reveal(id)
  }

  private extend(dir: -1 | 1): void {
    const order = this.order()
    const anchor = this.anchor ?? this.ids[0]
    const i = order.indexOf(this.focusId ?? anchor)
    const j = Math.max(0, Math.min(order.length - 1, i + dir))
    const focus = order[j]
    this.set(selectRange(order, anchor, focus), anchor, focus)
    this.reveal(focus)
  }

  selectAll(): void {
    const order = this.order()
    if (order.length) this.set(order)
  }

  private reveal(id: string): void {
    this.node(id)?.scrollIntoView({ block: 'nearest' })
  }

  /** Enter: the caret back into the first selected block. */
  private edit(): void {
    const first = this.roots()[0]
    if (!first) return
    this.clear()
    // now, not after a paint: nothing was repainted, and a key typed straight
    // after Enter must land in the block rather than nowhere
    const host = this.h.main.querySelector<HTMLElement>(`[data-edit="${CSS.escape(first)}"]`)
    if (!host) { this.h.focusBlock(first, true); return }
    host.focus()
    caretTo(host, Infinity)
  }

  // ---- group operations: ONE commit each ------------------------------------

  /** Page scope: every operation here changes the page in view and nothing
   *  else, which is exactly when a page checkpoint is correct (store.ts). */
  private commit(mutate: () => void): void {
    this.h.store.commit(mutate, { scope: 'page' })
    this.h.repaint()
  }

  private remove(): void {
    const page = this.h.store.page
    const roots = this.roots()
    if (!page || !roots.length) return
    const res = removeGroup(page.blocks, roots)
    this.ids = []
    this.anchor = this.focusId = null
    this.commit(() => {
      page.blocks = res.blocks
      // a page is never left with nothing to type into (editor deleteBlock)
      if (!page.blocks.length) page.blocks.push(newBlock('p'))
    })
    this.h.store.select([])
    const to = res.before ?? res.after ?? page.blocks[0]?.id
    if (to) this.h.focusBlock(to, res.before !== undefined)
  }

  private duplicate(): void {
    const copies = this.duplicateIds(this.roots())
    if (copies.length) this.set(copies)
  }

  private duplicateIds(roots: string[]): string[] {
    const page = this.h.store.page
    if (!page || !roots.length) return []
    const res = duplicateGroup(page.blocks, roots, (b) => newBlock(b.type).id)
    if (!res.copies.length) return []
    this.commit(() => { page.blocks = res.blocks })
    return res.copies
  }

  private move(dir: -1 | 1): void {
    const roots = this.roots()
    if (this.moveIds(roots, dir)) {
      this.paint()
      this.grab()
      this.reveal(dir < 0 ? roots[0] : roots[roots.length - 1])
    }
  }

  private moveIds(roots: string[], dir: -1 | 1): boolean {
    const page = this.h.store.page
    if (!page || !roots.length) return false
    const res = moveGroup(page.blocks, roots, dir)
    if (!res.ok) {
      if (res.why === 'mixed') this.h.status(t('Only blocks at the same level move together'))
      else if (res.why === 'edge') this.h.status(dir < 0 ? t('Nothing above to move past') : t('Nothing below to move past'))
      this.h.nudge(roots[dir < 0 ? 0 : roots.length - 1])
      return false
    }
    this.commit(() => { page.blocks = res.blocks })
    return true
  }

  private nest(deeper: boolean): void {
    const page = this.h.store.page
    const roots = this.roots()
    if (!page || !roots.length) return
    const res = deeper ? indentGroup(page.blocks, roots) : outdentGroup(page.blocks, roots)
    if (!res.ok) {
      if (res.why === 'first') this.h.status(t('A block nests under the one above it — this one has nothing above it'))
      else if (res.why === 'top') this.h.status(roots.length > 1 ? t('None of these blocks is nested') : t('This block is not nested'))
      this.h.nudge(roots[0])
      return
    }
    this.commit(() => {
      page.blocks = res.blocks
      // nesting under a FOLDED toggle would hide what you just moved, and the
      // selection with it — the fold opens, in the same step
      if (deeper) {
        for (const b of page.blocks) {
          if (!roots.includes(b.id) || !b.parent) continue
          const owner = page.blocks.find((x) => x.id === b.parent)
          if (owner && SPEC.get(owner.type)?.container === 'fold' && !owner.open) owner.open = true
        }
      }
    })
    this.paint()
    this.grab()
  }

  /** Turn into, for the menu's format row and ⌘⌥digit. */
  turnInto(type: string): void {
    if (this.turnIds(this.roots(), type)) { this.paint(); this.grab() }
  }

  /**
   * Every TEXT block among `roots` becomes `type`, through the registry's
   * `init` exactly as editor.setType converts one — so a to-do keeps a `done`
   * it already had. A table, an image or a view is not text and is left as it
   * is: turning a picture into a heading is not a thing anybody means.
   */
  private turnIds(roots: string[], type: string): boolean {
    const s = this.h.store
    // a TEXT type the / menu offers — never `prop`, a field, which is not a
    // thing a paragraph can become
    const to = SPEC.get(type)
    if (!to?.text || to.unlisted) return false
    const targets = roots.map((id) => s.block(id)).filter((b): b is Block => !!b && !!SPEC.get(b.type)?.text && b.type !== 'prop')
    if (!targets.length) {
      this.h.status(t('Only text blocks can be turned into another type'))
      if (roots[0]) this.h.nudge(roots[0])
      return false
    }
    if (targets.every((b) => b.type === type)) return true
    this.commit(() => {
      for (const b of targets) {
        b.type = type
        SPEC.get(type)?.init?.(b)
      }
    })
    return true
  }

  // ---- the block menu, for a selection ----------------------------------------

  /**
   * The grip's menu when the block is part of a selection of several: the
   * same format row and moves as one block's menu, acting on all of them.
   * False when this is not a group's menu, and the editor shows its own.
   */
  menu(id: string, anchor: HTMLElement): boolean {
    if (!this.ids.length) return false
    const roots = this.roots()
    const mine = this.h.store.page ? withSubtrees(this.h.store.page.blocks, roots).has(id) : false
    if (!mine) { this.clear(); return false }
    if (roots.length < 2) return false
    const page = this.h.store.page!
    const types = new Set(roots.map((r) => this.h.store.block(r)?.type ?? ''))
    this.h.menuAt(anchor, t('Block options'), (m) => {
      caption(m, t('{n} blocks selected', { n: roots.length }))
      extra(m, blockFormatRow({
        type: types.size === 1 ? [...types][0] : '',
        canIndent: indentGroup(page.blocks, roots).ok,
        canOutdent: outdentGroup(page.blocks, roots).ok,
        indentRefusal: t('a block nests under the one above it'),
        setType: (type) => { m.close(); this.turnInto(type) },
        indent: (deeper) => { m.close(); this.nest(deeper) },
      }))
      row(m, { icon: ICONS.up, label: t('Move up'), kbd: keys('shift', 'mod', '↑'),
        off: !moveGroup(page.blocks, roots, -1).ok, run: () => this.move(-1) })
      row(m, { icon: ICONS.down, label: t('Move down'), kbd: keys('shift', 'mod', '↓'),
        off: !moveGroup(page.blocks, roots, 1).ok, run: () => this.move(1) })
      row(m, { icon: ICONS.copy, label: t('Duplicate'), kbd: keys('mod', 'D'), run: () => this.duplicate() })
      row(m, { icon: ICONS.trash, label: t('Delete'), kbd: '⌫', run: () => this.remove() })
    })
    return true
  }

  // ---- the caret, kept across a single-block move -------------------------

  private restoreCaret(id: string, at: number | null): void {
    // synchronously: the commit repainted synchronously, so the new host is
    // already there — and a key typed straight after must land in it
    const host = this.h.main.querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)
    if (!host) return
    host.focus()
    caretTo(host, at ?? Infinity)
  }

  // ---- the mouse ---------------------------------------------------------------

  private onDown(e: MouseEvent): void {
    if (e.button !== 0 || !this.h.editable() || this.h.overlayOpen()) return
    const target = e.target as HTMLElement | null
    if (!target) return
    // A press on the page's SCROLLBAR is the page's own target too. It is not
    // a margin: taking it as one blurred the caret (and cleared a selection)
    // every time somebody grabbed the scrollbar on Windows or Linux, where the
    // bar takes room. Outside the client box is the bar.
    if (target === this.h.main) {
      const m = this.h.main
      const r = m.getBoundingClientRect()
      const x = e.clientX - r.left - m.clientLeft
      const y = e.clientY - r.top - m.clientTop
      if (x < 0 || y < 0 || x >= m.clientWidth || y >= m.clientHeight) return
    }

    if (e.shiftKey) {
      const to = this.blockAt(target)
      const from = this.anchor ?? this.h.caretBlock()?.id ?? null
      if (to && from && to !== from) {
        // a RANGE from the anchor, the way a shift-click extends everywhere;
        // preventDefault, or the browser extends a text selection across both
        e.preventDefault()
        this.set(selectRange(this.order(), from, to), from, to)
        return
      }
      if (to && this.ids.length) { e.preventDefault(); this.set([to]); return }
    }

    // a grip of a selected block keeps the selection: its menu acts on it
    const gutter = target.closest('.sp-gutter')
    if (gutter && this.ids.length && target !== gutter) {
      const id = this.blockAt(gutter)
      const page = this.h.store.page
      if (id && page && withSubtrees(page.blocks, this.roots()).has(id)) return
    }

    if (this.marginAt(target)) { this.marquee(e); return }
    if (this.ids.length) this.clear()
  }

  /**
   * Is this press in the MARGIN — outside every block? The page's padding, the
   * column's blank space between and below blocks, a list's indent, the
   * gutter's empty strip (never its buttons). A press on a block itself is
   * never a marquee's start: in text it places the caret, and a board, a
   * canvas or a table has drags of its own.
   */
  private marginAt(n: HTMLElement): boolean {
    return n === this.h.main || n.matches('.sp-page, .sp-page-inner, .sp-gutter, ul.sp-list, ol.sp-list')
  }

  /** A rubber band from the margin: every block it touches is selected. */
  private marquee(down: MouseEvent): void {
    down.preventDefault()
    const main = this.h.main
    const a = document.activeElement as HTMLElement | null
    if (a && main.contains(a)) a.blur()
    this.clear()
    const x0 = down.clientX
    const y0 = down.clientY + main.scrollTop
    let box: HTMLElement | null = null

    let last: MouseEvent | null = null
    let raf = 0
    const move = (e: MouseEvent) => {
      // the button came up where no mouseup reached us (outside the window,
      // a native dialog): the drag is over, not a band that follows the mouse
      if (!(e.buttons & 1)) { up(); return }
      last = e
      update(e)
      // held still near an edge, the page keeps scrolling under the band
      if (!raf) raf = requestAnimationFrame(tick)
    }
    const edge = (y: number): number => {
      const mr = main.getBoundingClientRect()
      return y < mr.top + 28 ? -14 : y > mr.bottom - 28 ? 14 : 0
    }
    const tick = () => {
      raf = 0
      if (!last || !box) return
      const dy = edge(last.clientY)
      if (!dy) return
      const before = main.scrollTop
      main.scrollTop += dy
      if (main.scrollTop === before) return // the end of the page: nothing left to scroll
      update(last)
      raf = requestAnimationFrame(tick)
    }
    const update = (e: MouseEvent) => {
      const y0now = y0 - main.scrollTop
      if (!box) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0now) < DRAG_SLOP) return
        box = document.createElement('div')
        box.className = 'sp-marquee'
        box.setAttribute('data-bento-transient', '')
        box.setAttribute('aria-hidden', 'true')
        this.h.root.append(box)
      }
      const top = Math.min(y0 - main.scrollTop, e.clientY)
      const bottom = Math.max(y0 - main.scrollTop, e.clientY)
      const left = Math.min(x0, e.clientX)
      const right = Math.max(x0, e.clientX)
      // DRAWN inside the page's own box — a band whose start has scrolled away
      // is cut at the page's edge, never laid over the top bar — while the hit
      // test below uses the whole band, scrolled-away part included
      const mr = main.getBoundingClientRect()
      const vTop = Math.max(top, mr.top)
      const vBottom = Math.min(bottom, mr.bottom)
      const vLeft = Math.max(left, mr.left)
      const vRight = Math.min(right, mr.right)
      Object.assign(box.style, {
        left: `${vLeft}px`, top: `${vTop}px`,
        width: `${Math.max(0, vRight - vLeft)}px`, height: `${Math.max(0, vBottom - vTop)}px`,
      })
      const nodes = this.nodes()
      const hits = this.order(nodes).filter((id) => {
        const r = this.ownRect(id, nodes.get(id))
        return !!r && r.right > left && r.left < right && r.bottom > top && r.top < bottom
      })
      const same = hits.length === this.ids.length && hits.every((id, i) => id === this.ids[i])
      if (!same) this.set(hits)
    }
    const up = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      last = null
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('mouseup', up, true)
      box?.remove()
    }
    window.addEventListener('mousemove', move, true)
    window.addEventListener('mouseup', up, true)
  }

  /**
   * A block's OWN box — its line, not its subtree. A list item's or a toggle's
   * node holds its children, so a band crossing only a child would otherwise
   * select the parent too; the text host is the line the block itself owns.
   */
  private ownRect(id: string, n: HTMLElement | null | undefined = this.node(id)): DOMRect | null {
    if (!n) return null
    const r = n.getBoundingClientRect()
    const host = n.querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)
    if (!host) return r
    const hr = host.getBoundingClientRect()
    return new DOMRect(r.left, hr.top, r.width, hr.height)
  }

  // ---- the clipboard ---------------------------------------------------------

  /**
   * ⌘C / ⌘X on a selection: Markdown as text/plain — what every notes app,
   * every chat box and every code editor reads — and plain html for the
   * places that take formatting, built from the model through the inline
   * sanitizer, never from the page's own DOM.
   */
  private onCopy(e: ClipboardEvent, cut: boolean): void {
    if (!this.ids.length || !e.clipboardData) return
    const a = document.activeElement as HTMLElement | null
    if (a && a !== this.sink && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.tagName))) return
    const page = this.h.store.page
    if (!page) return
    const group = withSubtrees(page.blocks, this.roots())
    const blocks = page.blocks.filter((b) => group.has(b.id))
    if (!blocks.length) return
    e.preventDefault()
    const md = blocksToMd(blocks, markdownCtx(this.h.store)).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
    e.clipboardData.setData('text/plain', md)
    e.clipboardData.setData('text/html', blocksHtml(blocks))
    if (cut && this.h.editable()) this.remove()
  }
}

// ---- helpers ---------------------------------------------------------------------

/** Is all of the host's text selected — or is there none to select? */
function wholeHostSelected(host: HTMLElement): boolean {
  const text = host.textContent ?? ''
  if (!text.trim()) return true
  const sel = getSelection()
  if (!sel || !sel.rangeCount) return false
  const r = sel.getRangeAt(0)
  if (!host.contains(r.commonAncestorContainer) && r.commonAncestorContainer !== host) {
    // a range that spans the host from outside it covers it too
    return r.intersectsNode(host) && r.toString().length >= text.length
  }
  return r.toString().length >= text.length
}

/** The caret's offset in the host's text, or null when it is not in it. */
function caretOffset(host: HTMLElement): number | null {
  const sel = getSelection()
  if (!sel || !sel.rangeCount) return null
  const r = sel.getRangeAt(0)
  if (!host.contains(r.startContainer)) return null
  const pre = document.createRange()
  pre.selectNodeContents(host)
  pre.setEnd(r.startContainer, r.startOffset)
  return pre.toString().length
}

/** Put the caret `offset` characters into the host's text. */
function caretTo(host: HTMLElement, offset: number): void {
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  let seen = 0
  const r = document.createRange()
  let node: Node | null
  let placed = false
  while ((node = walker.nextNode())) {
    const len = node.textContent?.length ?? 0
    if (seen + len >= offset) { r.setStart(node, offset - seen); placed = true; break }
    seen += len
  }
  if (!placed) { r.selectNodeContents(host); r.collapse(false) } else r.collapse(true)
  const sel = getSelection()
  sel?.removeAllRanges()
  sel?.addRange(r)
}

/**
 * The selection as html: semantic tags only, built with createElement in an
 * INERT document, and every run of text through the inline allowlist
 * (sanitize.ts) — the same one a file's html passes on load. Nothing from the
 * page's DOM is serialised: that carries editor chrome, and it is not where
 * the content's truth is.
 */
export function blocksHtml(blocks: Block[]): string {
  const doc = document.implementation.createHTMLDocument('')
  const out = doc.createElement('div')
  const ids = new Set(blocks.map((b) => b.id))
  // the open hosts, innermost last: [blockId, element children go into]
  const stack: Array<[string, HTMLElement]> = []
  // the open list of each host: adjacent items of one kind share it, and a
  // nested list closing does not end the one it sits in
  const lists = new Map<HTMLElement, { el: HTMLElement; tag: string }>()
  const inline = (el: HTMLElement, html: string | undefined) => {
    const tmp = doc.createElement('template')
    tmp.innerHTML = sanitizeInline(String(html ?? ''))
    el.append(tmp.content)
  }
  for (const b of blocks) {
    const parent = b.parent && ids.has(b.parent) ? b.parent : ''
    while (stack.length && stack[stack.length - 1][0] !== parent) stack.pop()
    const host = stack.length ? stack[stack.length - 1][1] : out
    const listTag = b.type === 'number' ? 'ol' : b.type === 'bullet' || b.type === 'todo' ? 'ul' : ''
    let into: HTMLElement = host
    if (listTag) {
      let l = lists.get(host)
      if (!l || l.tag !== listTag || host.lastElementChild !== l.el) {
        l = { el: doc.createElement(listTag), tag: listTag }
        host.append(l.el)
        lists.set(host, l)
      }
      into = l.el
    }
    let el: HTMLElement
    let kids: HTMLElement
    switch (b.type) {
      case 'h1': case 'h2': case 'h3':
        el = doc.createElement(b.type); inline(el, b.html); kids = el; break
      case 'bullet': case 'number':
        el = doc.createElement('li'); inline(el, b.html); kids = el; break
      case 'todo':
        el = doc.createElement('li')
        el.append(doc.createTextNode(b.done ? '\u2611 ' : '\u2610 '))
        inline(el, b.html); kids = el; break
      case 'quote': case 'callout':
        el = doc.createElement('blockquote')
        { const p = doc.createElement('p'); inline(p, b.html); el.append(p) }
        kids = el; break
      case 'toggle': {
        el = doc.createElement('details')
        const s = doc.createElement('summary'); inline(s, b.html); el.append(s)
        kids = el; break
      }
      case 'code': {
        el = doc.createElement('pre')
        const c = doc.createElement('code')
        c.textContent = textOf(b.html)
        el.append(c); kids = el; break
      }
      case 'divider':
        el = doc.createElement('hr'); kids = out; break
      case 'table': {
        el = doc.createElement('table')
        const shape = tableOf(b)
        const body = doc.createElement('tbody')
        shape.rows.forEach((r, i) => {
          const tr = doc.createElement('tr')
          for (const cell of r) {
            const td = doc.createElement(shape.header && i === 0 ? 'th' : 'td')
            inline(td, cell)
            tr.append(td)
          }
          body.append(tr)
        })
        el.append(body); kids = out; break
      }
      default:
        el = doc.createElement('p'); inline(el, b.html); kids = el
    }
    into.append(el)
    if (kids !== out) stack.push([b.id, kids])
  }
  return out.innerHTML
}
