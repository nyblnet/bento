// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Folding, on screen: the section chevron on a heading, the "{n} more" line
// under a folded one, ⌘⏎, Fold all / Unfold all, and the reveal that opens a
// fold for a find hit or a followed link. The rules are sections.ts (pure);
// this file is only the DOM and the reader's memory of what they folded.
//
// A SECTION FOLD IS THE READER'S, NEVER THE DOCUMENT'S. It lives in this
// browser's localStorage, keyed by docId and page, beside the pane width and
// the other viewer preferences (editor.ts) — not in the file, not through the
// store, not on the undo stack, and not in anything a collaborator receives.
// A toggle heading's twist is the opposite, the author's fold: `open` is
// document data and changes by one commit (render.ts twistFor, editor wire).
//
// THE PAGE IS NOT REPAINTED to fold a section. Hiding is a class on blocks
// that are already drawn, applied after every paint and re-applied on a
// toggle, so the caret in the heading you folded stays exactly where it was.

import type { Block, Page } from './model'
import type { Store } from './store'
import { isBodySealed } from '../../kernel/src/save.ts'
import { lsDel } from '../../kernel/src/storage.ts'
import { headingLevel, isToggleHeading, containerOf } from './blocks.ts'
import { foldableHeadings, foldedAway, foldsHiding } from './sections.ts'
import { ICONS, type IconName } from './icons'
import { row, type Menu } from './menus.ts'
import { t } from './i18n'

export interface FoldHost {
  store: Store
}

const KEY = 'bento-sp-folds:'
/** where a space's folds are kept — deleted when it gets a password (doccmds.ts) */
export const foldsKey = (docId: string): string => KEY + docId

export class Folds {
  private docId = ''
  /** pageId → the headings this reader has folded on it */
  private state = new Map<string, Set<string>>()
  /** the page view the last apply() decorated, and its page */
  /** the pages drawn now, and which page each is: two, in a split (split.ts) */
  private views = new Map<HTMLElement, string>()

  constructor(private host: FoldHost) {}

  // ---- the reader's memory ---------------------------------------------------

  private load(): void {
    const id = this.host.store.doc.docId
    if (id === this.docId) return
    this.docId = id
    this.state = new Map()
    // a sealed space's page and heading ids are not left in the open
    if (isBodySealed()) { lsDel(foldsKey(id)); return }
    try {
      const raw = JSON.parse(localStorage.getItem(KEY + id) ?? '{}') as unknown
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [page, ids] of Object.entries(raw as Record<string, unknown>)) {
          if (Array.isArray(ids)) this.state.set(page, new Set(ids.filter((x): x is string => typeof x === 'string')))
        }
      }
    } catch { /* no storage, or not ours to read: nothing is folded */ }
  }

  private save(): void {
    const out: Record<string, string[]> = {}
    for (const [page, ids] of this.state) if (ids.size) out[page] = [...ids]
    if (isBodySealed()) { lsDel(foldsKey(this.docId)); return }
    try {
      if (Object.keys(out).length) localStorage.setItem(KEY + this.docId, JSON.stringify(out))
      else localStorage.removeItem(KEY + this.docId)
    } catch { /* a locked-down origin: the fold lasts until the tab closes */ }
  }

  /** The headings folded on a page (live set — copy before mutating elsewhere). */
  folded(pageId: string): Set<string> {
    this.load()
    let s = this.state.get(pageId)
    if (!s) { s = new Set(); this.state.set(pageId, s) }
    return s
  }

  isFolded(pageId: string, id: string): boolean {
    return this.folded(pageId).has(id)
  }

  /** Fold or unfold one section. `force` sets rather than flips. */
  setSection(pageId: string, id: string, force?: boolean): void {
    const s = this.folded(pageId)
    const shut = force ?? !s.has(id)
    if (shut) s.add(id)
    else s.delete(id)
    this.save()
    this.refresh(pageId)
  }

  /** Every section on the page, folded or open — Fold all / Unfold all. */
  setAll(pageId: string, shut: boolean): void {
    const page = this.host.store.index.page.get(pageId)
    if (!page) return
    const s = this.folded(pageId)
    s.clear()
    if (shut) for (const id of foldableHeadings(page)) s.add(id)
    this.save()
    this.refresh(pageId)
  }

  /**
   * Open whatever section fold hides `blockId` — a ⌘F hit, a followed
   * `#p/<page>/<block>` link. True when something opened, so the caller knows
   * a repaint is owed. View state, like everything here: never a commit.
   */
  reveal(pageId: string, blockId: string): boolean {
    const page = this.host.store.index.page.get(pageId)
    if (!page) return false
    const s = this.folded(pageId)
    const open = foldsHiding(page, s, blockId)
    if (!open.length) return false
    for (const id of open) s.delete(id)
    this.save()
    return true
  }

  // ---- on screen ---------------------------------------------------------------

  /** Re-apply to the page in view, if it is the one that changed. */
  private refresh(pageId: string): void {
    const page = this.host.store.index.page.get(pageId)
    if (page) for (const [view, id] of [...this.views]) if (view.isConnected && id === pageId) this.apply(view, page)
  }

  /**
   * Decorate a freshly painted page: a chevron on every heading with a section,
   * and this reader's folds applied. Idempotent — it clears what it added
   * before, so a toggle re-applies rather than repaints.
   */
  apply(view: HTMLElement, page: Page): void {
    for (const v of this.views.keys()) if (!v.isConnected) this.views.delete(v)
    this.views.set(view, page.id)
    for (const x of view.querySelectorAll('.sp-fold, .sp-fold-more')) x.remove()
    for (const x of view.querySelectorAll('.sp-foldable, .sp-sec-shut, .sp-fold-away')) {
      x.classList.remove('sp-foldable', 'sp-sec-shut', 'sp-fold-away')
    }

    const s = this.folded(page.id)
    const can = foldableHeadings(page)
    // A fold on a heading that no longer has a section — deleted, emptied,
    // made a toggle heading by a collaborator — is forgotten rather than kept
    // to spring shut on something else later.
    const live = new Set(can)
    let pruned = false
    for (const id of [...s]) if (!live.has(id)) { s.delete(id); pruned = true }
    if (pruned) this.save()

    // ONE walk of the page, not one per heading and per folded block
    let at: Map<string, HTMLElement> | null = null
    const node = (id: string): HTMLElement | undefined => {
      if (!at) {
        at = new Map()
        for (const x of view.querySelectorAll<HTMLElement>('[data-block-id]')) if (!at.has(x.dataset.blockId!)) at.set(x.dataset.blockId!, x)
      }
      return at.get(id)
    }
    for (const id of can) {
      const h = node(id)
      if (!h) continue
      const shut = s.has(id)
      h.classList.add('sp-foldable')
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'sp-fold'
      b.contentEditable = 'false'
      b.innerHTML = ICONS.chevronDown
      const label = shut ? t('Unfold this section') : t('Fold this section')
      b.title = label
      b.setAttribute('aria-label', label)
      b.setAttribute('aria-expanded', String(!shut))
      // the caret stays in whatever block it was in: a pointer press on the
      // chevron is not a click into the heading's text
      b.addEventListener('mousedown', (e) => e.preventDefault())
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.setSection(page.id, id) })
      h.append(b)
    }

    const { hidden, counts } = foldedAway(page, s)
    for (const id of hidden) {
      node(id)?.classList.add('sp-fold-away')
      // a toggle heading's body is its sibling, not its child (render.ts)
      view.querySelector(`[data-fold-of="${CSS.escape(id)}"]`)?.classList.add('sp-fold-away')
    }
    // a list whose every item is folded away would leave its margins behind
    for (const list of view.querySelectorAll<HTMLElement>('.sp-list')) {
      const items = [...list.children]
      if (items.length && items.every((li) => li.classList.contains('sp-fold-away'))) list.classList.add('sp-fold-away')
    }
    for (const [id, n] of counts) {
      const h = node(id)
      if (!h) continue
      h.classList.add('sp-sec-shut')
      // WHAT IS FOLDED IS SAID, under the heading: a folded section must not
      // read as an empty one, and this line is also how a phone — which has
      // no hover to find the chevron — unfolds it
      const more = document.createElement('button')
      more.type = 'button'
      more.className = 'sp-fold-more'
      more.textContent = t('{n} more in this section', { n })
      more.title = t('Unfold this section')
      more.addEventListener('click', () => this.setSection(page.id, id, false))
      h.after(more)
    }
  }

  /**
   * ⌘⏎ on the block holding the caret. A toggle or a toggle heading flips its
   * `open` — the author's fold, so ONE commit, as its twist does; an ordinary
   * heading folds its section for this reader. Anything else is not ours and
   * the key goes on to do what it did before. True when handled.
   *
   * The page is not repainted for either: the twist and the body are updated
   * where they stand, so the caret does not move.
   */
  modEnter(b: Block): boolean {
    const s = this.host.store
    const pageId = s.pageId
    if (containerOf(b) === 'fold') {
      if (s.readOnly) return false
      s.commit(() => { b.open = !b.open }, { structure: false })
      // the drawing the caret is in, of the two a split can hold
      const all = [...this.views.keys()].filter((v) => v.isConnected)
      const view = all.find((v) => v.contains(document.activeElement)) ?? all[0]
      const el = view?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(b.id)}"]`)
      if (view && el) {
        el.querySelector(':scope > .sp-twist')?.setAttribute('aria-expanded', String(!!b.open))
        const body = isToggleHeading(b)
          ? view.querySelector<HTMLElement>(`[data-fold-of="${CSS.escape(b.id)}"]`)
          : el.querySelector<HTMLElement>(`:scope > .sp-${b.type}-body`)
        if (body) body.hidden = !b.open
      }
      return true
    }
    const page = s.index.page.get(pageId)
    if (page && headingLevel(b) && foldableHeadings(page).includes(b.id)) {
      this.setSection(pageId, b.id)
      return true
    }
    return false
  }

  /** The block menu's fold row, for a heading with a section (the touch path). */
  blockRows(id: string): Array<{ icon: IconName; label: string; run: () => void }> {
    const s = this.host.store
    const page = s.page
    if (!page || !foldableHeadings(page).includes(id)) return []
    const shut = this.isFolded(page.id, id)
    return [{
      icon: shut ? 'chevron' : 'chevronDown',
      label: shut ? t('Unfold this section') : t('Fold this section'),
      run: () => this.setSection(page.id, id),
    }]
  }

  /** Fold all / Unfold all, in a page's ⋯ menu — only where there is a section. */
  pageRows(m: Menu, pageId: string): void {
    const page = this.host.store.index.page.get(pageId)
    if (!page) return
    const can = foldableHeadings(page)
    if (!can.length) return
    const s = this.folded(pageId)
    // said once, on the first of the pair: both are this reader's view
    row(m, { icon: ICONS.foldAll, label: t('Fold all sections'), hint: t('On this screen only — it is not saved in the file'), off: can.every((id) => s.has(id)),
      run: () => this.setAll(pageId, true) })
    row(m, { icon: ICONS.unfoldAll, label: t('Unfold all sections'), off: !s.size,
      run: () => this.setAll(pageId, false) })
  }
}
