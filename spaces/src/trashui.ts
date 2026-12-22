// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The surfaces of the Trash: the sidebar row, the panel it opens, the band on a
// deleted page, Delete itself, and how a link to a deleted page looks.
//
// SEPARATE FROM editor.ts for templateui.ts's reason: editor.ts is edited by
// several branches at once, and a feature that can live behind a narrow host
// should. `TrashHost` is the whole contract. Every rule is in trash.ts, pure;
// this file only draws them and turns a press into exactly one store.commit,
// so each action is one ⌘Z.
//
// UNTRUSTED TEXT. Titles and names come out of a file somebody mailed you, so
// every one of them is written with textContent; the only markup set here is
// the app's own icons.

import { relationRefsTo } from './relations.ts'
import type { Store } from './store.ts'
import { t, locale } from './i18n.ts'
import { ICONS } from './icons.ts'
import { humanBytes } from './assets.ts'
import { lsGet } from '../../kernel/src/storage.ts'
import {
  trashPage, restorePage, purgePage, emptyTrash, trashEntries, trashMark, type TrashEntry,
} from './trash.ts'

/** What this module needs from the editor, and all it may have. */
export interface TrashHost {
  readonly store: Store
  /** a reading view or a read-only file: the Trash is shown, never changed */
  readonly locked: boolean
  /** the editor's kernel dialog; `close` is how a row closes it */
  dialog(title: string, build: (body: HTMLElement, close: () => void) => void): void
  notice(msg: string): void
  repaint(): void
  /** is a live session on? Only then is a name recorded on a deleted page */
  sharing(): boolean
  /** a page icon as SVG markup (editor.ts pageIcon, which escapes) */
  pageIcon(icon: string | undefined): string
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function button(label: string, run: () => void, cls = 'sp-btn'): HTMLButtonElement {
  const b = el('button', cls, label)
  b.type = 'button'
  b.addEventListener('click', run)
  return b
}

const titleOf = (title: string | undefined): string => (title && title.trim()) || t('Untitled')

/**
 * "Delete" — to the Trash, with everything under it.
 *
 * No confirmation, and that is the point of having a Trash: the step is one ⌘Z
 * and the page is one click away in the panel, so a dialog would only teach
 * people to press Enter through it. The notice says where the page went.
 */
export function moveToTrash(host: TrashHost, pageId: string): void {
  const s = host.store
  if (host.locked) return
  const page = s.index.page.get(pageId)
  if (!page) return
  // WHO, only in a live session, and only the name already on your cursor and
  // your comments (`bento-author`, collabui.ts). Never asked for: a private
  // file has one author, and writing a name into it unprompted would be news
  // to them.
  const by = host.sharing() ? (lsGet('bento-author') ?? '').trim() || undefined : undefined
  const mark = { at: new Date().toISOString(), ...(by ? { by } : {}) }
  const dry = trashPage(s.doc, pageId, mark, true)
  if (!dry.ok) {
    host.notice(dry.err === 'last-page' ? t('A space needs at least one page') : t('That page is already in the Trash'))
    return
  }
  // Where the reader goes if they were ON what just left: the old parent if it
  // stays, else wherever the space opens.
  const wasHere = s.index.page.has(s.pageId) && isUnder(s, s.pageId, pageId)
  s.commit(() => { trashPage(s.doc, pageId, mark) })
  if (wasHere) {
    const up = page.parent && s.index.page.has(page.parent) && !s.index.trashed.has(page.parent) ? page.parent : ''
    const next = up || s.live()[0]?.id
    if (next) s.goToPage(next)
  }
  host.repaint()
  const name = titleOf(page.title)
  host.notice(dry.pages > 1
    ? t('Moved “{name}” and {n} page(s) inside it to the Trash', { name, n: dry.pages - 1 })
    : t('Moved “{name}” to the Trash', { name }))
}

/** Is `id` the page `root`, or anywhere under it? Cycle-safe. */
function isUnder(s: Store, id: string, root: string): boolean {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at && !seen.has(at); at = s.index.page.get(at)?.parent) {
    if (at === root) return true
    seen.add(at)
  }
  return false
}

/** The Trash entry a page in the Trash belongs to: itself, or the deleted page above it. */
function entryOf(s: Store, id: string): string {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at && !seen.has(at); at = s.index.page.get(at)?.parent) {
    if (trashMark(s.index.page.get(at))) return at
    seen.add(at)
  }
  return id
}

function restore(host: TrashHost, id: string): boolean {
  const s = host.store
  const dry = restorePage(s.doc, id, true)
  if (!dry.ok) return false
  s.commit(() => { restorePage(s.doc, id) })
  host.repaint()
  const name = titleOf(s.index.page.get(id)?.title)
  host.notice(dry.parent
    ? t('Restored “{name}” to “{parent}”', { name, parent: titleOf(s.index.page.get(dry.parent)?.title) })
    : t('Restored “{name}” to the top of the page list', { name }))
  return true
}

/**
 * Delete forever. The one destructive step, so it asks — and says what the
 * question costs: how many pages go, and how many links stop working.
 */
function purge(host: TrashHost, id: string): boolean {
  const s = host.store
  const dry = purgePage(s.doc, id, true)
  if (!dry.ok) return false
  const name = titleOf(s.index.page.get(id)?.title)
  const gone = new Set(dry.removed)
  // a relation naming one stops showing it, which is a link going dead too
  let links = relationRefsTo(s.doc, gone)
  for (const g of gone) for (const ref of s.index.backlinks.get(g) ?? []) if (!gone.has(ref.pageId)) links++
  const parts = [t('Delete “{name}” forever?', { name })]
  if (gone.size > 1) parts.push(t('{n} page(s) inside it go with it.', { n: gone.size - 1 }))
  if (links) parts.push(t('{n} link(s) to it will stop working.', { n: links }))
  parts.push(t('Undo can still bring it back until you close this space.'))
  if (!confirm(parts.join('\n'))) return false
  const viewing = gone.has(s.pageId)
  s.commit(() => { purgePage(s.doc, id) })
  if (viewing) { const next = s.live()[0]?.id; if (next) s.goToPage(next) }
  host.repaint()
  host.notice(t('Deleted “{name}” forever', { name }))
  return true
}

function empty(host: TrashHost): boolean {
  const s = host.store
  const dry = emptyTrash(s.doc, true)
  if (!dry.ok || !dry.removed.length) return false
  const bytes = trashEntries(s.doc).reduce((n, e) => n + e.bytes, 0)
  if (!confirm(t('Empty the Trash? {n} page(s) and about {size} leave this file for good.',
    { n: dry.removed.length, size: humanBytes(bytes) }))) return false
  const viewing = dry.removed.includes(s.pageId)
  s.commit(() => { emptyTrash(s.doc) })
  if (viewing) { const next = s.live()[0]?.id; if (next) s.goToPage(next) }
  host.repaint()
  host.notice(t('The Trash is empty'))
  return true
}

// ---- when ------------------------------------------------------------------

/** "3 days ago", in the reader's language; '' when the file gives no time. */
export function whenLabel(iso: string, now = Date.now()): string {
  const at = Date.parse(iso)
  if (!iso || !Number.isFinite(at)) return ''
  const secs = Math.round((at - now) / 1000)
  if (Math.abs(secs) < 45) return t('just now')
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['second', 60], ['minute', 60], ['hour', 24], ['day', 7], ['week', 4.35], ['month', 12], ['year', Infinity],
  ]
  let v = secs
  try {
    const fmt = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })
    for (const [unit, size] of steps) {
      if (Math.abs(v) < size) return fmt.format(Math.round(v), unit)
      v /= size
    }
  } catch { /* an engine without RelativeTimeFormat: the date itself */ }
  return new Date(at).toLocaleDateString()
}

/** The second line of a Trash row: when, who, what went with it. */
function metaOf(host: TrashHost, e: TrashEntry): string {
  const bits: string[] = []
  const when = whenLabel(e.at)
  bits.push(when ? t('Deleted {when}', { when }) : t('Deleted'))
  if (e.by) bits.push(t('by {name}', { name: e.by }))
  if (e.subpages) bits.push(t('{n} subpage(s)', { n: e.subpages }))
  const under = e.restoresUnder ? host.store.index.page.get(e.restoresUnder)?.title : ''
  bits.push(e.restoresUnder ? t('from “{parent}”', { parent: titleOf(under) }) : t('restores to the top level'))
  return bits.join(' · ')
}

// ---- the sidebar row -------------------------------------------------------

/**
 * "Trash", at the foot of the page list — where Notion and Finder keep it.
 *
 * Always there while the space can be edited, empty or not, so the way back is
 * where people look for it before they need it. A reader with nothing in the
 * Trash is not shown an empty bin they cannot use.
 */
export function trashSideRow(host: TrashHost, onOpen: () => void): HTMLElement | null {
  // the entries are the deleted pages themselves — counted, not measured: this
  // runs on every repaint of the page list
  let n = 0
  for (const p of host.store.doc.pages) if (trashMark(p)) n++
  if (host.locked && !n) return null
  const wrap = el('div', 'sp-trash-side')
  const b = el('button', 'sp-treelink sp-trash-open')
  b.type = 'button'
  const ico = el('span', 'sp-tree-ico')
  ico.innerHTML = ICONS.trash
  b.append(ico, el('span', '', t('Trash')))
  if (n) {
    const c = el('span', 'sp-trash-count', String(n))
    c.setAttribute('aria-hidden', 'true')
    b.append(c)
  }
  b.setAttribute('aria-label', n ? t('Trash, {n} page(s)', { n }) : t('Trash, empty'))
  b.addEventListener('click', () => { onOpen(); openTrash(host) })
  // A PAGE DRAGGED ONTO THE TRASH GOES THERE — Finder's bin and Notion's
  // sidebar both take a drop, and the row used to swallow it silently (the
  // sidebar's own drop ignores anything landing on a row). Same verb as the
  // menu: one commit, one ⌘Z, the notice says what went.
  if (!host.locked) {
    const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes('text/bento-page')
    b.addEventListener('dragover', (e) => {
      if (!carries(e)) return
      e.preventDefault(); b.classList.add('sp-drop')
    })
    b.addEventListener('dragleave', () => b.classList.remove('sp-drop'))
    b.addEventListener('drop', (e) => {
      b.classList.remove('sp-drop')
      const id = e.dataTransfer?.getData('text/bento-page')
      if (!id) return
      e.preventDefault(); e.stopPropagation()
      moveToTrash(host, id)
    })
  }
  wrap.append(b)
  return wrap
}

// ---- the panel -------------------------------------------------------------

/**
 * Every deleted page, newest first: title, when, by whom when a live session
 * knew, how many subpages, and where Restore would put it — searchable, with
 * Restore and Delete forever on each row and Empty trash at the foot.
 *
 * NOTHING IS PURGED BY AGE. There is no server with a thirty-day policy, and
 * the file is the person's; the foot says what the Trash weighs so that
 * emptying it is a decision rather than a chore done for them.
 */
export function openTrash(host: TrashHost): void {
  host.dialog(t('Trash'), (box, close) => {
    box.classList.add('sp-trash')
    const s = host.store
    let q = ''
    const input = el('input', 'sp-find')
    input.type = 'search'
    input.placeholder = t('Search the Trash…')
    input.setAttribute('aria-label', t('Search the Trash…'))
    const list = el('ul', 'sp-results sp-trash-list')
    const foot = el('div', 'sp-trash-foot')

    const paint = () => {
      const all = trashEntries(s.doc)
      list.replaceChildren()
      foot.replaceChildren()
      input.hidden = all.length < 2
      const needle = q.trim().toLowerCase()
      const shown = needle
        ? all.filter((e) => (e.page.title || '').toLowerCase().includes(needle) || (e.by ?? '').toLowerCase().includes(needle))
        : all
      if (!all.length) {
        list.append(el('li', 'sp-noresult', t('The Trash is empty. Deleted pages wait here until you empty it.')))
      } else if (!shown.length) {
        list.append(el('li', 'sp-noresult', t('Nothing found')))
      }
      for (const e of shown) {
        const li = el('li', 'sp-trash-row')
        li.dataset.pageId = e.page.id
        const open = el('button', 'sp-result sp-trash-item')
        open.type = 'button'
        open.title = t('Open it — it stays in the Trash')
        const ico = el('span', 'sp-result-ico')
        ico.innerHTML = host.pageIcon(e.page.icon)
        const txt = el('span', 'sp-result-txt')
        txt.append(el('strong', '', titleOf(e.page.title)), el('span', '', metaOf(host, e)))
        open.append(ico, txt)
        open.addEventListener('click', () => { close(); s.goToPage(e.page.id) })
        li.append(open)
        if (!host.locked) {
          const acts = el('span', 'sp-trash-acts')
          acts.append(button(t('Restore'), () => { if (restore(host, e.page.id)) paint() }, 'sp-btn sp-trash-restore'))
          const del = el('button', 'sp-btn sp-trash-del')
          del.type = 'button'
          del.innerHTML = ICONS.trash
          del.title = t('Delete forever…')
          del.setAttribute('aria-label', t('Delete “{name}” forever…', { name: titleOf(e.page.title) }))
          del.addEventListener('click', () => { if (purge(host, e.page.id)) paint() })
          acts.append(del)
          li.append(acts)
        }
        list.append(li)
      }
      if (all.length) {
        const pages = all.reduce((n, e) => n + 1 + e.subpages, 0)
        const bytes = all.reduce((n, e) => n + e.bytes, 0)
        foot.append(el('span', 'sp-trash-size', t('{n} page(s) · about {size} of this file', { n: pages, size: humanBytes(bytes) })))
        if (!host.locked) {
          foot.append(button(t('Empty trash…'), () => { if (empty(host)) paint() }, 'sp-btn sp-trash-empty'))
        }
      }
    }
    input.addEventListener('input', () => { q = input.value; paint() })
    box.append(
      el('p', 'sp-note', t('Deleted pages stay in this file until you empty the Trash. They are left out of search, views, the graph, exports and reading copies.')),
      input, list, foot,
    )
    const actions = el('div', 'sp-dlg-actions')
    actions.append(button(t('Close'), close))
    box.append(actions)
    paint()
    queueMicrotask(() => { if (!input.hidden) input.focus() })
  })
}

// ---- the band on a deleted page --------------------------------------------

/**
 * "This page is in the Trash", across the top of a deleted page somebody
 * opened from the panel or from a link. The page is shown read-only — editing
 * a page while it is deleted is how work gets lost to Empty trash — with
 * Restore one click away.
 */
export function trashBanner(host: TrashHost, pageId: string): HTMLElement | null {
  const s = host.store
  if (!s.index.trashed.has(pageId)) return null
  const root = entryOf(s, pageId)
  const bar = el('div', 'sp-trash-band')
  bar.setAttribute('role', 'status')
  const ico = el('span', 'sp-trash-band-ico')
  ico.innerHTML = ICONS.trash
  const mark = trashMark(s.index.page.get(root))
  const when = mark ? whenLabel(mark.at) : ''
  const said = root === pageId
    ? (when ? t('This page is in the Trash — deleted {when}.', { when }) : t('This page is in the Trash.'))
    : t('This page is in the Trash with “{name}”.', { name: titleOf(s.index.page.get(root)?.title) })
  bar.append(ico, el('span', 'sp-trash-band-txt', said))
  if (!host.locked) {
    const acts = el('span', 'sp-trash-acts')
    acts.append(
      button(root === pageId ? t('Restore') : t('Restore “{name}”', { name: titleOf(s.index.page.get(root)?.title) }),
        () => { restore(host, root) }, 'sp-btn sp-primary sp-trash-restore'),
      button(t('Delete forever…'), () => { purge(host, root) }, 'sp-btn sp-trash-del-text'),
    )
    bar.append(acts)
  }
  return bar
}

/**
 * The controls the renderer draws even on a page nobody can edit. A to-do's
 * box is a real <input> in every view (a reader may tick a list), and its
 * change handler commits — on a deleted page that is an edit to a page the
 * band says is read-only. Disabled, it fires nothing and says so to a screen
 * reader. Everything else is locked by the editor's `reading` gate.
 */
export function lockDeletedPage(view: HTMLElement): void {
  for (const box of view.querySelectorAll<HTMLInputElement>('input.sp-check')) box.disabled = true
}

// ---- links to a deleted page -----------------------------------------------

/**
 * How an inline link to a deleted page looks: struck through, muted, with
 * "in Trash" after it.
 *
 * A STYLESHEET, not a class on the <a>. The link lives inside the editable host
 * whose markup IS the model — a class added to it would ride into the
 * document on the next keystroke (tags.ts keeps its chips out of the model with
 * a dedicated reader for the same reason). An attribute selector touches no
 * node: one rule per deleted page, rebuilt whenever the Trash changes, and
 * every surface that draws a link — the page, an embed, a table cell, print —
 * gets it for free. Ids come from the file, so each one goes through
 * CSS.escape inside a quoted selector.
 */
export function watchTrashLinks(store: Store): { refresh(): void; stop(): void } {
  const style = document.createElement('style')
  // runtime-injected: never written into a saved shell (PLATFORM §4)
  style.setAttribute('data-bento-transient', '')
  style.id = 'sp-trash-links'
  document.head.append(style)
  let last = ''
  const paint = () => {
    const ids = [...store.index.trashed].sort()
    const key = ids.join('\u0000')
    if (key === last) return
    last = key
    if (!ids.length) { style.textContent = ''; return }
    const esc = (id: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/[^A-Za-z0-9_-]/g, ''))
    // a page card and an embed's source line are drawn by render.ts, which
    // already marks them (and says "in Trash" itself); this is for prose
    const a = ':not(.sp-pagecard):not(.sp-embed-src)'
    const sel = ids.map((id) => `.sp-page a[href="#p/${esc(id)}"]${a}, .sp-page a[href^="#p/${esc(id)}/"]${a}`).join(',\n')
    const tag = JSON.stringify(t('in Trash'))
    style.textContent =
      `${sel} { color: var(--muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--muted) 70%, transparent); }\n` +
      ids.map((id) => `.sp-page a[href="#p/${esc(id)}"]${a}::after, .sp-page a[href^="#p/${esc(id)}/"]${a}::after`).join(',\n') +
      ` { content: ${tag}; display: inline-block; margin-inline-start: .35em; padding: 0 .4em; border-radius: 4px;` +
      ` font-size: .72em; line-height: 1.5; vertical-align: .12em; text-decoration: none; font-weight: 500;` +
      ` color: var(--muted); background: var(--chrome-2); }`
  }
  paint()
  // a commit, an undo and a restore emit these; a colleague's change arrives
  // without them, so the editor also calls refresh() whenever it repaints
  const offs = [store.on('doc', paint), store.on('tree', paint)]
  return { refresh: paint, stop: () => { for (const off of offs) off(); style.remove() } }
}
