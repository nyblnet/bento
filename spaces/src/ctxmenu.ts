// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// RIGHT-CLICK, AND THE PAGE TREE AS A REAL TREE.
//
// Two things a keyboard and a screen reader were missing, kept out of
// editor.ts (a 7k-line file every sibling branch edits) and wired in with a
// handful of lines through `CtxHost`.
//
// ONE — CONTEXT MENUS. Slides has had one since its first editor
// (slides/src/editor/ctxmenu.ts); spaces had none, so "what can I do to this"
// meant finding a hover-only grip or a ⋯ that is invisible until hovered.
// Right-click, Shift+F10 or the ContextMenu key now open, at the pointer (or
// under the caret, or under the focused row):
//
//   a block      THE block menu — the same menu the gutter grip opens, built by
//                the editor's own openBlockMenu, so the two cannot drift — plus
//                the two things only a pointer-anchored menu wants: Colour
//                (the whole block's text, through the format bar's own marks,
//                so no format change).
//   a tree row   open, add a page inside, rename in place, duplicate, move to,
//                copy link, archive, the page's full options, delete
//   a card or a table row   open, set status, copy link, delete
//   a canvas     add a card here (where you clicked), a page card, paste
//
// Every menu is the kernel menu through menus.ts's `row()`, exactly as the
// block menu is — arrow keys, Escape with focus return, role=menu/menuitem,
// one outside-press listener — and every action is one store commit, so one
// ⌘Z takes it back. WHEN the browser's own menu wins instead (selected text,
// a link in prose, Shift held) is decided in ctxrules.ts.
//
// On touch, Android turns a long press into `contextmenu`, which lands here and
// opens the same menu as a bottom sheet (menuAt does that below the drawer
// width). iOS sends no contextmenu at all; there the long press stays touch.ts's
// drag, and the block grip, the row ⋯ and the card's status chip are the
// routes — all three open the same menus.
//
// TWO — THE TREE. role=tree/treeitem with aria-level, aria-setsize and
// aria-posinset (a FLAT tree — treenav.ts says why the sidebar is not nested),
// aria-expanded on rows that own pages, aria-selected on the page in view, a
// roving tabindex so the tree is ONE tab stop, and the WAI-ARIA keys: ↑ ↓ → ←
// Home End, type-ahead, Enter opens, F2 renames in place, Delete asks to
// delete. Collapsing a branch is new with it (the twisty, or ←): a VIEWER
// preference in localStorage, never the file.

import { isBodySealed } from '../../kernel/src/save.ts'
import { lsDel } from '../../kernel/src/storage.ts'
import { isSource } from './paste.ts'
import { t } from './i18n'
import { ICONS } from './icons'
import { row, caption, type Menu } from './menus.ts'
import type { Store } from './store'
import { newBlock, uid, type Page } from './model.ts'
import { applyMark, colourAttrs, colourOf, parseRuns, textLength, PALETTE, type MarkTag } from './marks.ts'
import { windowRows, type TreeWindow } from './treeview.ts'
import { treeKey, typeAhead, visibleRows, hasKids, parentsOf, siblingPositions, type TreeRow } from './treenav.ts'
import { wantsNative, isMenuKey, type CtxKind } from './ctxrules.ts'
import { duplicatePages, duplicateIndex, moveTargets } from './pageops.ts'
import { addCard } from './canvas.ts'
import { fieldByKey } from './fields.ts'

/** What this module needs from the editor around it, and nothing more. */
export interface CtxHost {
  store: Store
  root: HTMLElement
  main(): HTMLElement
  /** writes are possible: not a read-only file, not reading view */
  editable(): boolean
  /** a modal or another overlay owns input right now */
  busy(): boolean
  menuAt(
    anchor: HTMLElement | DOMRect, label: string, fill: (m: Menu) => void,
    o?: { returnFocus?: HTMLElement | null; onClose?: () => void },
  ): Menu
  /** the editor's own block menu; `extra` rows go in just above Delete */
  blockMenu(id: string, anchor: HTMLElement | DOMRect,
    o: { returnFocus?: HTMLElement | null; extra?: (m: Menu) => void }): Menu | null
  /** the page's full ⋯ menu (width, design, template…), under its row */
  pageMenu(id: string, anchor: HTMLElement): void
  newPage(parent?: string): void
  deletePage(id: string): void
  reparentPage(id: string, parent: string): void
  pickCell(pageId: string, key: string, anchor: HTMLElement): void
  pickPage(then: (pageId: string) => void): void
  /** repaint the tree and the page */
  repaint(): void
  notice(msg: string): void
  pageLabel(p: Page): string
  /** a page's icon as the sidebar draws it: trusted markup, an emoji escaped */
  pageIcon(icon: string | undefined): string
}

/** A page list with too many rows to draw them all. */
export interface BigTree {
  rows: ReadonlyArray<{ page: Page; depth: number }>
  scroller: HTMLElement
  draw(i: number): HTMLLIElement
}

export interface CtxApi {
  /** Make a freshly painted page list a tree. Called at the end of paintTree.
   *  `big`: the rows of a list too long to draw whole, which this draws a
   *  window of (treeview.ts) — `list` is then empty. */
  tree(list: HTMLElement, big?: BigTree): void
  /** Duplicate a page and its subpages — the palette's command is this one. */
  duplicatePage(id: string): void
}

interface Target {
  kind: CtxKind
  /** block id, page id, or canvas block id */
  id: string
  el: HTMLElement
}

const ROW_SEL = 'a.sp-treelink[data-tree-page]'

// ---- where the viewer's folds live --------------------------------------------

export const foldKey = (docId: string): string => `bento-sp-folded:${docId}`
function readFolds(docId: string): Set<string> {
  // a sealed space's page ids are not left in the open: memory only
  if (isBodySealed()) { lsDel(foldKey(docId)); return new Set() }
  try {
    const raw = localStorage.getItem(foldKey(docId))
    const v = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
  } catch { return new Set() }
}
function writeFolds(docId: string, s: Set<string>): void {
  if (isBodySealed()) { lsDel(foldKey(docId)); return }
  try {
    if (s.size) localStorage.setItem(foldKey(docId), JSON.stringify([...s]))
    else localStorage.removeItem(foldKey(docId))
  } catch { /* private window: folds last for the session */ }
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Copy text, through the async clipboard where it is allowed, else the old way. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
    document.body.append(ta)
    ta.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    ta.remove()
    return ok
  }
}

/** The address of a page (and optionally a block) in THIS file. */
function linkTo(pageId: string, blockId?: string): string {
  const base = location.href.split('#')[0]
  return `${base}#p/${pageId}${blockId ? '/' + blockId : ''}`
}

/** A point, as the zero-size rect anchoredMenu places against. */
const at = (x: number, y: number): DOMRect => new DOMRect(x, y, 0, 0)

export function installContextMenus(host: CtxHost): CtxApi {
  const s = host.store
  let pressOnSelection = false
  let keyOpenedAt = -1e9

  // ---- what is under the pointer --------------------------------------------
  const targetOf = (node: EventTarget | null): Target | null => {
    const el = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
    if (!el || !host.root.contains(el)) return null
    const tree = el.closest<HTMLElement>(ROW_SEL)
    if (tree) return { kind: 'page', id: tree.dataset.treePage!, el: tree }
    const main = host.main()
    if (!main.contains(el)) return null
    const card = el.closest<HTMLElement>('.sp-issue[data-issue], .sp-gcard[data-issue]')
    if (card) return { kind: 'card', id: card.dataset.issue!, el: card }
    const tr = el.closest<HTMLElement>('.sp-view tr')
    const cell = tr?.querySelector<HTMLElement>('a.sp-view-cellink[data-page]')
    if (tr && cell) return { kind: 'row', id: cell.dataset.page!, el: tr }
    const body = el.closest<HTMLElement>('.sp-canvas-body')
    if (body && !el.closest('.sp-cv-card')) {
      const cv = body.closest<HTMLElement>('.sp-canvas[data-block-id]')
      if (cv) return { kind: 'canvas', id: cv.dataset.blockId!, el: body }
    }
    if (el.closest('[data-page-title]')) return null
    const blk = el.closest<HTMLElement>('[data-block-id]')
    const id = blk?.dataset.blockId
    // a block of THIS page — a transclusion shows another page's blocks, and
    // their menu would act on a page that is not the one in view
    if (blk && id && s.page?.blocks.some((b) => b.id === id)) return { kind: 'block', id, el: blk }
    return null
  }

  // The rectangles alone are not enough. A click on the far half of a word's
  // last letter belongs to the boundary AFTER that letter, so a double-click
  // there selects the space beside it and the pointer is a few pixels outside
  // what it just selected. Near a selected rectangle, ask the browser's own hit
  // test which boundary the pointer is on, and count it when the selection
  // holds that boundary. "Near" is under a letter's width: without it, the empty
  // end of a line whose last word is selected would count too.
  const selectionUnder = (x: number, y: number): boolean => {
    const sel = getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false
    const range = sel.getRangeAt(0)
    let near = false
    for (const r of range.getClientRects()) {
      if (y < r.top - 2 || y > r.bottom + 2) continue
      if (x >= r.left - 2 && x <= r.right + 2) return true
      if (x >= r.left - r.height * 0.6 && x <= r.right + r.height * 0.6) near = true
    }
    if (!near) return false
    const at = caretAt(x, y)
    return !!at && range.isPointInRange(at.node, at.offset)
  }

  // Measured at the PRESS: macOS selects the word under a right-click before
  // `contextmenu` fires, so by then every word looks selected (ctxrules.ts).
  host.root.addEventListener('mousedown', (e) => {
    // a real press is never the keyboard's echo, however soon it follows
    keyOpenedAt = -1e9
    if (e.button === 2) pressOnSelection = selectionUnder(e.clientX, e.clientY)
  }, true)

  host.root.addEventListener('contextmenu', (e) => {
    // the keyboard already opened ours; this is the browser's echo of the key
    if (performance.now() - keyOpenedAt < 600) { keyOpenedAt = -1e9; e.preventDefault(); return }
    // a right-click inside an open menu, or under a dialog
    if (host.busy()) {
      if ((e.target as Element | null)?.closest?.('.bkm-menu')) e.preventDefault()
      return
    }
    // a long press that has already become a touch drag (touch.ts)
    if (document.querySelector('.sp-dragging')) return
    const tgt = targetOf(e.target)
    const el = e.target instanceof Element ? e.target : null
    const link = el?.closest('a[href]')
    const native = wantsNative({
      kind: tgt && allowed(tgt) ? tgt.kind : null,
      shift: e.shiftKey,
      inField: !!el?.closest('input, textarea, select'),
      onTextLink: !!link && !link.matches(ROW_SEL) && !link.closest('.sp-issue, .sp-gcard, .sp-view tr'),
      onSelection: pressOnSelection || selectionUnder(e.clientX, e.clientY),
    })
    pressOnSelection = false
    if (native || !tgt) return
    e.preventDefault()
    open(tgt, at(e.clientX, e.clientY))
  })

  // Shift+F10 and the ContextMenu key: the focused thing, under the caret or
  // under its row. Bubble phase, after the editor's capture-phase keymap.
  host.root.addEventListener('keydown', (e) => {
    if (!isMenuKey(e) || host.busy()) return
    const active = document.activeElement
    if (active?.closest('input, textarea, select')) return
    const tgt = targetOf(active)
    if (!tgt || !allowed(tgt)) return
    e.preventDefault()
    e.stopPropagation()
    keyOpenedAt = performance.now()
    open(tgt, keyAnchor(tgt))
  })

  /** Under the caret when there is one in the target, else under the thing itself. */
  const keyAnchor = (tgt: Target): DOMRect => {
    const sel = getSelection()
    if (tgt.kind === 'block' && sel?.rangeCount && tgt.el.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0).getBoundingClientRect()
      if (r.height) return new DOMRect(r.left, r.top, 0, r.height)
    }
    const r = (document.activeElement instanceof HTMLElement && tgt.el.contains(document.activeElement)
      ? document.activeElement : tgt.el).getBoundingClientRect()
    return new DOMRect(r.left + 12, r.top, 0, Math.min(r.height, 32))
  }

  /** Is there anything to offer for this target in the current mode? */
  const allowed = (tgt: Target): boolean => {
    if (tgt.kind === 'block' || tgt.kind === 'canvas') return host.editable()
    return true
  }

  const firstRow = (m: Menu | null) => {
    m?.menu.querySelector<HTMLElement>('.bkm-item:not([aria-disabled="true"])')?.focus()
  }

  function open(tgt: Target, anchor: DOMRect): void {
    let m: Menu | null = null
    if (tgt.kind === 'block') m = blockMenu(tgt, anchor)
    else if (tgt.kind === 'page') m = pageMenu(tgt.id, anchor)
    else if (tgt.kind === 'card' || tgt.kind === 'row') m = cardMenu(tgt, anchor)
    else if (tgt.kind === 'canvas') m = canvasMenu(tgt, anchor)
    // Focus INTO the menu either way, so arrows work at once and Escape has
    // somewhere to come back from (the kernel returns focus to returnFocus
    // only when focus was inside the menu). A pointer never sees the ring:
    // :focus-visible stays off after a mouse press.
    if (m) firstRow(m)
  }

  // ---- a block ----------------------------------------------------------------
  function blockMenu(tgt: Target, anchor: DOMRect): Menu | null {
    const id = tgt.id
    const text = tgt.el.querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)
    const back = text ?? tgt.el.querySelector<HTMLElement>('button, [tabindex]') ?? null
    // the caret, kept: the menu takes focus and Escape gives it back, so the
    // writer lands where they were, not at the start of the block
    const sel = getSelection()
    const saved = text && sel?.rangeCount && text.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null
    const m = host.blockMenu(id, anchor, {
      returnFocus: back,
      extra: (mm) => {
        // Colour only where there is prose to colour: a code block's host holds
        // TEXT (formatbar.ts markable refuses it for the same reason), and an
        // empty block has nothing for the mark to cover
        const blk = s.block(id)
        if (text && !isSource(blk?.type ?? '') && textLength(parseRuns(String(blk?.html ?? '')))) {
          const c = row(mm, { icon: ICONS.palette, label: t('Colour'), run: () => {
            queueMicrotask(() => firstRow(colourMenu(id, anchor, back)))
          } })
          c.setAttribute('aria-haspopup', 'menu')
        }
        // Copy link to block is a row of the block menu itself (blockrefsui.ts)
      },
    })
    if (m && saved && text) {
      // when focus has come back to the block's text, put the caret back too
      const done = () => {
        if (document.activeElement === text && text.isConnected) {
          const sl = getSelection()
          sl?.removeAllRanges()
          sl?.addRange(saved)
        }
      }
      const mo = new MutationObserver(() => {
        if (m.root.isConnected) return
        mo.disconnect()
        setTimeout(done, 0)
      })
      mo.observe(document.body, { childList: true })
    }
    return m
  }

  /**
   * The whole block in one colour: the format bar's own marks over all of the
   * block's text, so it is the same `sp-fg-*` / `sp-bg-*` span an author could
   * have made by selecting everything — no new field, nothing an older build
   * cannot read. "Default" removes, as in the bar.
   */
  function colourMenu(id: string, anchor: DOMRect, back: HTMLElement | null): Menu {
    const b = s.block(id)
    const html = String(b?.html ?? '')
    const names: Record<string, string> = {
      '': t('Default'), gray: t('Gray'), brown: t('Brown'), orange: t('Orange'),
      yellow: t('Yellow'), green: t('Green'), blue: t('Blue'), purple: t('Purple'),
      pink: t('Pink'), red: t('Red'),
    }
    return host.menuAt(anchor, t('Colour'), (m) => {
      const group = (role: 'fg' | 'bg', heading: string, tag: MarkTag) => {
        caption(m, heading)
        const cur = uniformColour(html, tag)
        for (const name of ['', ...PALETTE]) {
          // trusted markup: a class from our own palette list, never document text
          const sw = `<span class="sp-fmt-sw sp-ctx-sw sp-${role}-${name || 'default'}" aria-hidden="true">A</span>`
          const r = row(m, {
            icon: sw, label: names[name], selected: cur === name,
            run: () => paintBlock(id, tag, role, name),
          })
          r.setAttribute('aria-label', `${heading} · ${names[name]}`)
        }
      }
      group('fg', t('Text'), 'span')
      group('bg', t('Background'), 'mark')
    }, { returnFocus: back })
  }

  function paintBlock(id: string, tag: MarkTag, role: 'fg' | 'bg', name: string): void {
    const b = s.block(id)
    if (!b) return
    const html = String(b.html ?? '')
    const len = textLength(parseRuns(html))
    if (!len) return
    const next = applyMark(html, 0, len, tag, name ? { op: 'on', attrs: colourAttrs(role, name) } : { op: 'off' })
    if (next === html) return
    s.commit(() => { b.html = next }, { structure: false, scope: 'page' })
    host.repaint()
    refocusBlock(id)
  }

  /** The repaint replaced the block's text host; a keyboard user lands back in it. */
  function refocusBlock(id: string): void {
    setTimeout(() => {
      const ae = document.activeElement
      if (ae && ae !== document.body) return
      host.main().querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)?.focus()
    }, 0)
  }

  // ---- a page in the tree -----------------------------------------------------
  function pageMenu(pageId: string, anchor: DOMRect): Menu | null {
    const page = s.index.page.get(pageId)
    if (!page) return null
    const can = host.editable()
    const back = () => host.root.querySelector<HTMLElement>(`${ROW_SEL}[data-tree-page="${CSS.escape(pageId)}"]`)
    return host.menuAt(anchor, t('Page options'), (m) => {
      if (pageId !== s.pageId) row(m, { icon: ICONS.page, label: t('Open'), kbd: '↵', run: () => s.goToPage(pageId) })
      if (can) {
        row(m, { icon: ICONS.plus, label: t('New page inside'), run: () => host.newPage(pageId) })
        row(m, { icon: ICONS.edit, label: t('Rename'), kbd: 'F2', run: () => {
          setTimeout(() => { const a = back(); if (a) rename(a, pageId) }, 0)
        } })
        row(m, { icon: ICONS.copy, label: t('Duplicate'), run: () => duplicate(pageId) })
        const mv = row(m, { icon: ICONS.folder, label: t('Move to…'), run: () => {
          queueMicrotask(() => firstRow(moveMenu(pageId, anchor, back())))
        } })
        mv.setAttribute('aria-haspopup', 'menu')
      }
      row(m, { icon: ICONS.link, label: t('Copy link'), run: () => {
        void copyText(linkTo(pageId)).then((ok) => host.notice(ok ? t('Link copied') : t('Could not copy the link')))
      } })
      if (can) {
        row(m, { icon: ICONS.archive, label: t('Archive'), desc: t('Out of the sidebar, still searchable and linkable'), run: () => {
          s.commit(() => { const p = s.index.page.get(pageId); if (p) p.archived = true })
        } })
        const more = row(m, { icon: ICONS.more, label: t('Page options…'), run: () => {
          queueMicrotask(() => { const r = back(); if (r) host.pageMenu(pageId, r) })
        } })
        more.setAttribute('aria-haspopup', 'menu')
        m.separator()
        row(m, { icon: ICONS.trash, label: t('Move to Trash'), kbd: '⌫', desc: t('Restore it from the Trash at the foot of the page list'),
          run: () => host.deletePage(pageId) })
      }
    }, { returnFocus: back(), onClose: () => refocusRow(pageId) })
  }

  function duplicate(pageId: string): void {
    const pages = s.doc.pages
    const copies = duplicatePages(pages, pageId, {
      pageId: () => uid('p'), blockId: () => uid('b'),
      title: (x) => t('{title} (copy)', { title: x || t('Untitled') }),
    })
    if (!copies.length) return
    const i = duplicateIndex(pages, pageId)
    s.commit(() => { s.doc.pages.splice(i, 0, ...copies) })
    s.goToPage(copies[0].id)
  }

  function moveMenu(pageId: string, anchor: DOMRect, back: HTMLElement | null): Menu {
    const page = s.index.page.get(pageId)
    const targets = moveTargets(s.tree(), s.doc.pages, pageId)
    return host.menuAt(anchor, t('Move to…'), (m) => {
      if (page?.parent) {
        row(m, { icon: ICONS.up, label: t('Top level'), run: () => host.reparentPage(pageId, '') })
        if (targets.length) m.separator()
      }
      for (const r of targets) {
        const b = row(m, { icon: host.pageIcon(r.page.icon), label: host.pageLabel(r.page) || t('Untitled'),
          run: () => host.reparentPage(pageId, r.page.id) })
        b.style.paddingInlineStart = `${8 + Math.min(r.depth, 6) * 12}px`
      }
      if (!targets.length && !page?.parent) {
        row(m, { label: t('No other pages'), off: true, run: () => {} })
      }
    }, { returnFocus: back })
  }

  // ---- a card or a row of a view ------------------------------------------------
  function cardMenu(tgt: Target, anchor: DOMRect): Menu | null {
    const pageId = tgt.id
    const page = s.index.page.get(pageId)
    if (!page) return null
    const can = host.editable()
    const status = fieldByKey(s.doc, 'status')
    const back = tgt.el.querySelector<HTMLElement>('a[href], button') ?? tgt.el
    return host.menuAt(anchor, t('Page options'), (m) => {
      row(m, { icon: ICONS.page, label: t('Open'), run: () => s.goToPage(pageId) })
      if (can && status) {
        const r = row(m, { icon: ICONS.tag, label: t('Change {field}', { field: status.label }), run: () => {
          queueMicrotask(() => host.pickCell(pageId, 'status', tgt.el.isConnected ? tgt.el : back))
        } })
        r.setAttribute('aria-haspopup', 'dialog')
      }
      row(m, { icon: ICONS.link, label: t('Copy link'), run: () => {
        void copyText(linkTo(pageId)).then((ok) => host.notice(ok ? t('Link copied') : t('Could not copy the link')))
      } })
      if (can) {
        m.separator()
        row(m, { icon: ICONS.trash, label: t('Move to Trash'), desc: t('Restore it from the Trash at the foot of the page list'),
          run: () => host.deletePage(pageId) })
      }
    }, { returnFocus: back })
  }

  // ---- a canvas -----------------------------------------------------------------
  function canvasMenu(tgt: Target, anchor: DOMRect): Menu | null {
    const canvasId = tgt.id
    // where the card goes: the pointer, as a percentage of the surface, so the
    // top-left of the new card is under it (canvas.ts: x across, y down)
    const box = tgt.el.getBoundingClientRect()
    const pos = box.width && box.height
      ? { x: ((anchor.left - box.left) / box.width) * 100, y: ((anchor.top - box.top) / box.height) * 100 }
      : undefined
    const hooks = { page: () => s.page, commit: (fn: () => void) => s.commit(fn), repaint: () => host.repaint() }
    return host.menuAt(anchor, t('Canvas'), (m) => {
      row(m, { icon: ICONS.plus, label: t('Add a card here'), run: () => addCard(hooks, canvasId, newBlock('p'), pos) })
      row(m, { icon: ICONS.page, label: t('Add a page card here'), run: () => {
        host.pickPage((pageId) => addCard(hooks, canvasId, newBlock('pagelink', { page: pageId }), pos))
      } })
      if (navigator.clipboard?.readText) {
        row(m, { icon: ICONS.copy, label: t('Paste as a card'), run: () => {
          navigator.clipboard.readText().then((text) => {
            const v = text.trim()
            if (!v) { host.notice(t('The clipboard has no text')); return }
            addCard(hooks, canvasId, newBlock('p', { html: esc(v).replace(/\r?\n/g, '<br>') }), pos)
          }, () => host.notice(t('The browser did not allow reading the clipboard')))
        } })
      }
    }, { returnFocus: tgt.el.closest<HTMLElement>('.sp-canvas')?.querySelector<HTMLElement>('button') ?? null })
  }

  // ---- the tree -----------------------------------------------------------------
  let folds: Set<string> | null = null
  let foldsFor = ''
  const foldSet = (): Set<string> => {
    const docId = String((s.doc as { docId?: unknown }).docId ?? '')
    if (!folds || foldsFor !== docId) { folds = readFolds(docId); foldsFor = docId }
    return folds
  }
  /** the row focus was on, so a repaint can put it back (index for a deleted row) */
  let focusId: string | null = null
  let focusIdx = 0
  let inTree = false
  let typed = ''
  let typedAt = 0

  /**
   * A WINDOWED LIST (treeview.ts): the rows are the model's, not the DOM's, so
   * the arrows, type-ahead, folds and "3 of 40" are those of the whole list
   * whatever happens to be drawn. The one tab stop is always drawn.
   */
  let big: (BigTree & { list: HTMLElement; all: TreeRow[]; shown: number[]; stop: number; win: TreeWindow }) | null = null

  /** the rows of a list, and the links that are drawn */
  const rowsOf = (list: HTMLElement): { links: HTMLAnchorElement[]; rows: TreeRow[] } => {
    const links = [...list.querySelectorAll<HTMLAnchorElement>(ROW_SEL)]
    if (big?.list === list) return { links, rows: big.all }
    return {
      links,
      rows: links.map((a) => ({
        id: a.dataset.treePage!,
        depth: Number(a.dataset.depth) || 0,
        label: a.querySelector('.sp-tree-label')?.textContent ?? a.textContent ?? '',
      })),
    }
  }

  /** After a repaint, focus the row the tree was on — when the repaint took it. */
  function refocusRow(pageId: string): void {
    setTimeout(() => {
      const ae = document.activeElement
      if (ae && ae !== document.body) return
      const i = big ? big.all.findIndex((r) => r.id === pageId) : -1
      if (big && i >= 0) { focusRow(big.list, i); return }
      host.root.querySelector<HTMLElement>(`${ROW_SEL}[data-tree-page="${CSS.escape(pageId)}"]`)?.focus()
    }, 0)
  }

  function paint(list: HTMLElement): void {
    const { links, rows } = rowsOf(list)
    const fs = foldSet()
    // the page in view is never folded away
    const par = parentsOf(rows)
    const here = rows.findIndex((r) => r.id === s.pageId)
    for (let p = here >= 0 ? par[here] : -1; p >= 0; p = par[p]) {
      if (fs.delete(rows[p].id)) writeFolds(foldsFor, fs)
    }
    const vis = visibleRows(rows, fs)
    const pos = siblingPositions(rows)
    const mark = (a: HTMLAnchorElement, i: number, stop: number): void => {
      a.parentElement?.setAttribute('role', 'none')
      a.setAttribute('role', 'treeitem')
      a.setAttribute('aria-level', String(rows[i].depth + 1))
      a.setAttribute('aria-setsize', String(pos[i].size))
      a.setAttribute('aria-posinset', String(pos[i].pos))
      a.setAttribute('aria-selected', String(rows[i].id === s.pageId))
      a.tabIndex = i === stop ? 0 : -1
      const kids = hasKids(rows, i)
      if (kids) a.setAttribute('aria-expanded', String(!fs.has(rows[i].id)))
      else a.removeAttribute('aria-expanded')
      a.classList.toggle('sp-folded', kids && fs.has(rows[i].id))
      a.classList.toggle('sp-haskids', kids)
    }
    const active = document.activeElement
    if (big?.list === list) {
      const b = big
      b.win?.destroy()
      const had = active instanceof HTMLElement && list.contains(active) ? active.closest<HTMLElement>(ROW_SEL)?.dataset.treePage : undefined
      b.shown = rows.map((_, i) => i).filter((i) => vis[i])
      const at = had ? rows.findIndex((r) => r.id === had) : -1
      b.stop = at >= 0 && vis[at] ? at : here >= 0 && vis[here] ? here : b.shown[0] ?? -1
      list.replaceChildren()
      b.win = windowRows(list, b.scroller, b.shown.length, (k) => {
        const i = b.shown[k]
        const li = b.draw(i)
        const a = li.querySelector<HTMLAnchorElement>(ROW_SEL)!
        dress(list, a)
        mark(a, i, b.stop)
        return li
      }, () => b.shown.indexOf(b.stop))
      if (had) focusRow(list, b.stop)
      return
    }
    let stop = links.findIndex((a) => a === active)
    if (stop < 0 || !vis[stop]) stop = here >= 0 && vis[here] ? here : vis.indexOf(true)
    links.forEach((a, i) => {
      if (a.parentElement) a.parentElement.hidden = !vis[i]
      mark(a, i, stop)
    })
  }

  function setFold(list: HTMLElement, id: string, fold: boolean): void {
    const fs = foldSet()
    if (fold === fs.has(id)) return
    if (fold) fs.add(id)
    else fs.delete(id)
    writeFolds(foldsFor, fs)
    paint(list)
  }

  function focusRow(list: HTMLElement, i: number): void {
    let a: HTMLElement | null | undefined
    if (big?.list === list) {
      big.stop = i
      a = big.win.reveal(big.shown.indexOf(i))?.querySelector<HTMLElement>(ROW_SEL)
    } else a = rowsOf(list).links[i]
    if (!a) return
    for (const x of rowsOf(list).links) x.tabIndex = -1
    a.tabIndex = 0
    a.focus({ preventScroll: big?.list === list })
    a.scrollIntoView({ block: 'nearest' })
  }

  /** F2: the row's title becomes a field; Enter or leaving it renames, Escape does not. */
  function rename(a: HTMLAnchorElement | HTMLElement, pageId: string): void {
    if (!host.editable()) return
    const page = s.index.page.get(pageId)
    const label = a.querySelector<HTMLElement>('.sp-tree-label')
    if (!page || !label || a.querySelector('.sp-tree-rename')) return
    const input = document.createElement('input')
    input.className = 'sp-tree-rename'
    input.value = page.title
    input.setAttribute('aria-label', t('Rename page'))
    const wasDrag = (a as HTMLAnchorElement).draggable
    ;(a as HTMLAnchorElement).draggable = false
    label.replaceWith(input)
    input.focus()
    input.select()
    let done = false
    // `back`: Enter and Escape hand focus back to the row. Leaving the field
    // by a click elsewhere (blur) must NOT — focus already went where the
    // reader clicked, and pulling it back to the tree would lose that caret.
    const finish = (keep: boolean, back: boolean) => {
      if (done) return
      done = true
      const v = input.value.trim()
      input.replaceWith(label)
      ;(a as HTMLAnchorElement).draggable = wasDrag
      if (back) a.focus()
      // blur runs BEFORE focusout, so the tree still thinks it has focus; the
      // repaint below would then hand focus to the repainted row (tree())
      else inTree = false
      if (keep && v && v !== page.title) {
        s.commit(() => { const p = s.index.page.get(pageId); if (p) p.title = v })
        if (back) { host.repaint(); refocusRow(pageId) }
        else {
          // Clicked away into the page. The page repaints too (its title, a
          // breadcrumb or a link block may show the name), and that replaces
          // the text the click is putting a caret in — so a turn later, once
          // the press has landed, carry the caret across: block and offset.
          setTimeout(() => {
            const kept = caretIn(host.main())
            host.repaint()
            if (kept) restoreCaret(host.main(), kept)
          }, 0)
        }
      }
    }
    // the field is inside the row's link: its clicks must not open the page
    input.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation() })
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') { e.preventDefault(); finish(true, true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false, true) }
    })
    input.addEventListener('blur', () => finish(true, false))
  }

  /** One drawn row's own parts: its label, its name for a screen reader, its twisty. */
  function dress(list: HTMLElement, a: HTMLAnchorElement): void {
    // the label is what type-ahead and rename read and replace
    const ico = a.querySelector('.sp-tree-ico')
    ico?.setAttribute('aria-hidden', 'true')
    const label = ico?.nextElementSibling
    label?.classList.add('sp-tree-label')
    // ⋯ stays for the pointer, out of the tab order: a keyboard reaches the
    // same page menu with Shift+F10, and a treeitem holding a second tab
    // stop is two widgets in one
    const more = a.querySelector<HTMLElement>('.sp-rowmore')
    if (more) more.tabIndex = -1
    // THE ROW'S NAME, said once and in order: the title, who else is on the
    // page, the unresolved threads. From content it would also read the ⋯
    // button's label on every row.
    const who = [...a.querySelectorAll<HTMLElement>('.sp-presence .sp-dot[title]')].map((d) => d.title)
    const badge = a.querySelector<HTMLElement>('.sp-cm-badge')?.title
    a.setAttribute('aria-label', [label?.textContent ?? '', who.join(', '), badge ?? ''].filter(Boolean).join(', '))
    // THE TWISTY, over the icon: shown on hover and focus, and always on a
    // folded row so a folded branch never looks like a leaf
    if (ico) {
      const tw = document.createElement('span')
      tw.className = 'sp-tree-tw'
      tw.setAttribute('aria-hidden', 'true')
      tw.innerHTML = ICONS.chevronRight
      tw.addEventListener('mousedown', (e) => e.stopPropagation())
      tw.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const id = a.dataset.treePage!
        setFold(list, id, !foldSet().has(id))
      })
      ico.append(tw)
    }
  }

  function tree(list: HTMLElement, whole?: BigTree): void {
    list.setAttribute('role', 'tree')
    list.setAttribute('aria-label', t('Pages'))
    big?.win.destroy()
    big = whole ? {
      ...whole, list, shown: [], stop: -1, win: null as unknown as TreeWindow,
      all: whole.rows.map((r) => ({ id: r.page.id, depth: r.depth, label: host.pageLabel(r.page) })),
    } : null
    if (!whole) for (const a of rowsOf(list).links) dress(list, a)
    paint(list)

    list.addEventListener('focusin', (e) => {
      const a = (e.target as Element).closest<HTMLElement>(ROW_SEL)
      if (!a) return
      inTree = true
      const { links: ls, rows } = rowsOf(list)
      focusId = a.dataset.treePage ?? null
      focusIdx = Math.max(0, rows.findIndex((r) => r.id === focusId))
      if (big?.list === list) big.stop = focusIdx
      for (const x of ls) x.tabIndex = x === a ? 0 : -1
    })
    list.addEventListener('focusout', (e) => {
      // Focus that LEFT for somewhere else — not focus lost to a repaint.
      // Chromium fires focusout while removing the focused row, with the row
      // still connected and no relatedTarget, so a repaint and a click on
      // blank page look alike HERE; a turn later they do not (the repaint's
      // row is gone, and tree() has already put focus on its successor).
      const to = (e as FocusEvent).relatedTarget as Node | null
      if (to) { if (!list.contains(to)) inTree = false; return }
      const from = e.target as Node
      setTimeout(() => {
        const ae = document.activeElement
        if (from.isConnected && !(ae && ae.closest?.('[role="tree"]'))) inTree = false
      }, 0)
    })
    list.addEventListener('keydown', (e) => onTreeKey(list, e))

    // A repaint replaced the row that had focus: put focus on its successor.
    const ae = document.activeElement
    if (inTree && (!ae || ae === document.body)) {
      const { rows } = rowsOf(list)
      const vis = visibleRows(rows, foldSet())
      let i = focusId ? rows.findIndex((r) => r.id === focusId) : -1
      if (i < 0 || !vis[i]) {
        i = Math.min(focusIdx, rows.length - 1)
        while (i > 0 && !vis[i]) i--
      }
      if (rows[i]) focusRow(list, i)
    }
  }

  function onTreeKey(list: HTMLElement, e: KeyboardEvent): void {
    const a = (e.target as Element).closest<HTMLAnchorElement>(ROW_SEL)
    if (!a || (e.target as Element).closest('input')) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const { rows } = rowsOf(list)
    const i = rows.findIndex((r) => r.id === a.dataset.treePage)
    if (i < 0) return
    const id = rows[i].id
    if (e.key === 'F2') { e.preventDefault(); rename(a, id); return }
    if ((e.key === 'Delete' || e.key === 'Backspace') && host.editable()) {
      e.preventDefault()
      host.deletePage(id)
      return
    }
    if (e.key === 'Enter') {
      // the row's own click: it opens the page AND shuts the drawer on a phone
      e.preventDefault()
      a.click()
      return
    }
    const rtl = getComputedStyle(list).direction === 'rtl'
    const mv = treeKey(rows, foldSet(), i, e.key, { rtl })
    if (mv) {
      e.preventDefault()
      typed = ''
      if ('focus' in mv && mv.focus !== undefined && !('collapse' in mv)) focusRow(list, mv.focus)
      else if ('expand' in mv) setFold(list, rows[mv.expand].id, false)
      else if ('collapse' in mv) setFold(list, rows[mv.collapse].id, true)
      return
    }
    // TYPE-AHEAD: a printable key, and Space only once a word has started
    if (e.key.length === 1 && (e.key !== ' ' || typed)) {
      const now = performance.now()
      typed = now - typedAt > 700 ? e.key : typed + e.key
      typedAt = now
      const j = typeAhead(rows, foldSet(), i, typed)
      if (j >= 0) { e.preventDefault(); e.stopPropagation(); focusRow(list, j) }
    }
  }

  // ---- landmarks ----------------------------------------------------------------
  // The page region is named for the page in it, so "main landmark, Roadmap"
  // is what a screen reader's landmark list says rather than an anonymous one.
  const labelMain = () => {
    const p = s.page
    host.main().setAttribute('aria-label', p ? host.pageLabel(p) || t('Untitled') : t('Page'))
  }
  s.on('page', labelMain)
  s.on('doc', labelMain)
  s.on('tree', labelMain)

  return { tree: (list, whole) => { tree(list, whole); labelMain() }, duplicatePage: duplicate }
}

/** Where the caret is inside `scope`'s editable text: the host's id and a character offset. */
function caretIn(scope: HTMLElement): { id: string; off: number } | null {
  const sel = getSelection()
  const ae = document.activeElement
  if (!sel?.rangeCount || !(ae instanceof HTMLElement) || !scope.contains(ae)) return null
  const id = ae.dataset.edit
  if (!id || !ae.contains(sel.anchorNode)) return null
  const r = document.createRange()
  r.selectNodeContents(ae)
  r.setEnd(sel.anchorNode!, sel.anchorOffset)
  return { id, off: r.toString().length }
}

/** The text boundary the browser puts a click at (Safari before 18.4 has only the older call). */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  if (document.caretPositionFromPoint) {
    const c = document.caretPositionFromPoint(x, y)
    return c && { node: c.offsetNode, offset: c.offset }
  }
  const r = document.caretRangeFromPoint?.(x, y)
  return r ? { node: r.startContainer, offset: r.startOffset } : null
}

/** Put the caret back at a character offset in the repainted host of that id. */
function restoreCaret(scope: HTMLElement, at: { id: string; off: number }): void {
  const host = scope.querySelector<HTMLElement>(`[data-edit="${CSS.escape(at.id)}"]`)
  if (!host) return
  host.focus()
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  let left = at.off
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const len = n.textContent?.length ?? 0
    if (left <= len) {
      const sel = getSelection()
      sel?.collapse(n, left)
      return
    }
    left -= len
  }
}

/** The palette name the WHOLE block's text carries under `tag`, '' for none, null when mixed. */
function uniformColour(html: string, tag: MarkTag): string | null {
  const runs = parseRuns(html).filter((r) => r.text)
  if (!runs.length) return ''
  let seen: string | null = null
  for (const r of runs) {
    const m = r.marks.find((x) => x.tag === tag)
    const c = m ? colourOf(m.attrs) : ''
    if (seen === null) seen = c
    else if (seen !== c) return null
  }
  return seen ?? ''
}
