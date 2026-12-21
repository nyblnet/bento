// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Slide status and assignee in the editor: the chip on each sidebar thumbnail,
// the rows in the thumbnail's context menu, the assign dialog and the ⌘K
// commands. The data rules live in ../slidestatus.ts (pure, rig-tested).
//
// The chips are a pure VIEW of the document. They are painted from a
// MutationObserver on the slide list (every sidebar rebuild) and the store's
// 'doc' event (every local or remote change), and painting never commits —
// so a remote status change re-labels a chip without minting an op, and two
// replicas can never trade writes about it. Every write here is one explicit
// store.commit = one undo step = one batch of plain slide-property sets.
//
// Document content (an assignee's name, a status word from a newer build)
// only ever reaches the DOM through textContent and input.value.

import type { Store } from '../store'
import type { CtxItem } from './ctxmenu'
import { openCtxMenu } from './ctxmenu'
import type { Command } from './commands'
import { t } from '../i18n'
import { lsGet } from '../../../kernel/src/storage.ts'
import {
  OWNER_MAX, STATUSES, applyOwner, applyStatus, commonOwner, commonStatus, displayText, normalizeOwner,
  ownerChanges, ownerSuggestions, statusChanges, statusKind, type KnownStatus, type StatusKind,
} from '../slidestatus'

export interface StatusHost {
  store: Store
  /** the slide list (`editor.thumbs`) — a getter: build() replaces it */
  readonly thumbs: HTMLElement
  /** aborts when the editor rebuilds (locale switch) */
  readonly signal: AbortSignal
  /** display names of the people in the live session (untrusted strings) */
  peerNames: () => string[]
  /** the ids a sidebar action on thumb `index` acts on (the selection when it
   *  holds that thumb, else that slide) */
  targetsFor: (index: number) => string[]
}

/** The UI word for a status. Raw words a newer build wrote are model data,
 *  shown as they are. */
export function statusLabel(kind: StatusKind, raw?: string): string {
  if (kind === 'draft') return t('Draft')
  if (kind === 'review') return t('In review')
  if (kind === 'done') return t('Done')
  if (kind === 'other') return displayText(raw, STATUS_SHOWN)
  return t('No status')
}

/** How many characters of a status word a newer build wrote the chip shows
 *  (the gate allows 32; an ungated file can carry more). */
const STATUS_SHOWN = 24

const writable = (h: StatusHost) => !h.store.readOnly

// --- chips ------------------------------------------------------------------

function chipFor(kind: StatusKind, raw: string | undefined, owner: string | undefined): HTMLElement {
  const chip = document.createElement('span')
  chip.className = 'ed-thumb-status'
  chip.dataset.status = kind
  const said: string[] = []
  if (kind !== 'none') {
    const dot = document.createElement('i')
    dot.className = 'ed-status-dot'
    const label = document.createElement('span')
    label.className = 'ed-status-label'
    label.textContent = statusLabel(kind, raw)
    chip.append(dot, label)
    said.push(t('Status: {status}', { status: statusLabel(kind, raw) }))
  }
  const name = displayText(owner)
  if (name) {
    // the separator is its own element, outside the dir=auto name, so it stays
    // between label and name when the name runs the other way from the UI
    if (kind !== 'none') {
      const sep = document.createElement('span')
      sep.className = 'ed-status-sep'
      sep.setAttribute('aria-hidden', 'true')
      sep.textContent = '·'
      chip.appendChild(sep)
    }
    const who = document.createElement('bdi')
    who.className = 'ed-status-owner'
    who.dir = 'auto'
    who.textContent = name
    chip.appendChild(who)
    // FSI…PDI isolates the name inside the sentence, as <bdi> does in the chip
    said.push(t('Assigned to {name}', { name: `\u2068${name}\u2069` }))
  }
  chip.title = said.join(' · ')
  chip.setAttribute('aria-label', chip.title)
  return chip
}

/** Paint every thumbnail's chip from the document. Idempotent and cheap: a
 *  thumb whose status and owner did not change is not touched. */
function decorate(h: StatusHost) {
  const slides = h.store.doc.slides
  const items = h.thumbs.querySelectorAll<HTMLElement>('.ed-thumb')
  // a rebuild is on its way (the same guard scheduleThumbs uses)
  if (items.length !== slides.length) return
  items.forEach((item) => {
    const slide = slides[Number(item.dataset.index)]
    if (!slide) return
    const kind = statusKind(slide)
    const owner = displayText(slide.owner) || undefined
    const raw = typeof slide.status === 'string' ? slide.status : undefined
    const sig = `${kind}|${raw ?? ''}|${owner ?? ''}`
    if (item.dataset.statusSig === sig) return
    item.dataset.statusSig = sig
    item.dataset.status = kind
    item.querySelector(':scope > .ed-thumb-status')?.remove()
    if (kind === 'none' && !owner) return
    const chip = chipFor(kind, raw, owner)
    // the chip opens the status menu for its slide (or the selection holding
    // it); for a reader it is part of the thumbnail and the click goes there
    chip.addEventListener('mousedown', (ev) => { if (writable(h) && ev.button === 0) ev.stopPropagation() })
    chip.addEventListener('click', (ev) => {
      if (!writable(h) || ev.metaKey || ev.ctrlKey || ev.shiftKey) return // modified clicks select, as on the thumb
      ev.stopPropagation()
      const r = chip.getBoundingClientRect()
      openStatusMenu(h, h.targetsFor(Number(item.dataset.index)), r.left, r.bottom + 4)
    })
    item.appendChild(chip)
  })
}

/** Keep the sidebar's chips in step with the document until `signal` aborts. */
export function mountStatusChips(h: StatusHost): void {
  const thumbs = h.thumbs
  const paint = () => decorate(h)
  // childList only: every rebuildSidebar replaces the thumbs (fires), while
  // the chip appended INSIDE a thumb is a subtree change (does not)
  const mo = new MutationObserver(paint)
  mo.observe(thumbs, { childList: true })
  const off = h.store.on('doc', paint)
  h.signal.addEventListener('abort', () => { mo.disconnect(); off() }, { once: true })
  paint()
}

// --- menu -------------------------------------------------------------------

/** A dot glyph for the menu rows: fixed markup, no document content. */
const dot = (kind: KnownStatus | 'none') => `<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" class="ed-status-ico" data-status="${kind}"><circle cx="6" cy="6" r="4"/></svg>`

/** Commit a status on `ids` (re-read at click time); nothing when nothing would change. */
function setStatus(h: StatusHost, ids: string[], v: KnownStatus | null) {
  if (!writable(h)) return
  const ch = statusChanges(h.store.doc.slides, ids, v)
  if (!ch.length) return // re-picking the current value is not an undo step
  // 'doc', never 'slides': the slides event clears the sidebar's selection
  h.store.commit(() => applyStatus(h.store.doc.slides, ch, v))
}

function setOwner(h: StatusHost, ids: string[], raw: string) {
  if (!writable(h)) return
  const v = normalizeOwner(raw) || null
  const ch = ownerChanges(h.store.doc.slides, ids, v)
  if (!ch.length) return
  h.store.commit(() => applyOwner(h.store.doc.slides, ch, v))
}

/** The status rows for a menu on `ids`: No status, Draft, In review, Done,
 *  then Assign slide…, then a separator. */
export function slideStatusRows(h: StatusHost, ids: string[]): CtxItem[] {
  if (!ids.length) return []
  const cur = commonStatus(h.store.doc.slides, ids)
  const rows: CtxItem[] = [
    { label: t('No status'), cmd: 'slide-status-none', icon: dot('none'), checked: cur === 'none', run: () => setStatus(h, ids, null) },
    ...STATUSES.map((s): CtxItem => ({
      label: statusLabel(s), cmd: `slide-status-${s}`, icon: dot(s), checked: cur === s, run: () => setStatus(h, ids, s),
    })),
    { label: t('Assign slide…'), cmd: 'slide-assign', run: () => openAssignDialog(h, ids) },
    'sep',
  ]
  return rows
}

/** The status rows on their own, as a menu at (x, y). */
export function openStatusMenu(h: StatusHost, ids: string[], x: number, y: number): void {
  if (!writable(h)) return
  openCtxMenu(x, y, slideStatusRows(h, ids))
}

// --- assign dialog ----------------------------------------------------------

export function openAssignDialog(h: StatusHost, ids: string[]): void {
  if (!writable(h) || !ids.length) return
  const slides = h.store.doc.slides
  const dlg = document.createElement('dialog')
  dlg.className = 'ed-dialog ed-assign'
  const head = document.createElement('h2')
  head.textContent = t('Assign slide…').replace(/…$/, '')
  const label = document.createElement('label')
  label.textContent = t('Assignee')
  const input = document.createElement('input')
  input.type = 'text'
  input.maxLength = OWNER_MAX
  input.autocomplete = 'off'
  input.spellcheck = false
  input.dir = 'auto'
  const cur = commonOwner(slides, ids)
  input.value = cur.value
  label.appendChild(input)
  dlg.append(head, label)

  const names = ownerSuggestions({
    peers: h.peerNames(),
    self: lsGet('bento-author'),
    author: h.store.doc.meta?.author,
    slides,
  })
  const done = () => { dlg.close(); dlg.remove() }
  const apply = (v: string) => { done(); setOwner(h, ids, v) }
  // Apply / Enter on the untouched field keeps what is stored: a name pasted
  // from another deck may be longer than OWNER_MAX, and re-applying it must
  // not silently cut it
  const applyField = () => { if (!cur.mixed && input.value === cur.value) done(); else apply(input.value) }
  if (names.length) {
    const list = document.createElement('div')
    list.className = 'ed-assign-names'
    for (const n of names) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'ed-assign-name'
      b.dir = 'auto'
      b.textContent = n
      if (!cur.mixed && n === cur.value) b.setAttribute('aria-pressed', 'true')
      b.addEventListener('click', () => apply(n))
      list.appendChild(b)
    }
    dlg.appendChild(list)
  }

  const actions = document.createElement('div')
  actions.className = 'ed-dialog-actions'
  const button = (text: string, fn: () => void, cls = '') => {
    const b = document.createElement('button')
    b.type = 'button'
    if (cls) b.className = cls
    b.textContent = text
    b.addEventListener('click', fn)
    return b
  }
  if (ids.some((id) => slides.find((s) => s.id === id)?.owner)) {
    const un = button(t('Unassign'), () => apply(''), 'ed-assign-clear')
    actions.appendChild(un)
  }
  actions.append(button(t('Cancel'), done), button(t('Apply'), applyField, 'ed-primary'))
  dlg.appendChild(actions)
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); applyField() }
  })
  dlg.addEventListener('cancel', done) // Esc
  // a rebuild (locale switch) takes the dialog with it
  h.signal.addEventListener('abort', () => { if (dlg.isConnected) done() }, { once: true })
  document.body.appendChild(dlg)
  dlg.showModal()
  input.focus()
  input.select()
}

// --- commands ---------------------------------------------------------------

/** Where a palette-opened menu appears: under the current slide's thumbnail
 *  when the list shows it, else the middle of the window. */
function menuPoint(h: StatusHost): { x: number; y: number } {
  const i = h.store.currentIndex
  const thumb = h.thumbs.querySelector<HTMLElement>(`:scope > .ed-thumb[data-index="${i}"]`)
  const r = thumb?.getBoundingClientRect()
  if (r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight) return { x: r.left + 12, y: Math.min(r.bottom - 8, innerHeight - 8) }
  return { x: Math.round(innerWidth / 2 - 90), y: Math.round(innerHeight / 3) }
}

/** ⌘K entries (palette only, no keys). */
export function statusCommands(h: StatusHost, targets: () => string[], ok: () => boolean): Command[] {
  return [
    {
      id: 'slide-status', label: 'Set slide status…', scope: 'always', when: ok,
      run: () => { const p = menuPoint(h); openStatusMenu(h, targets(), p.x, p.y) },
    },
    { id: 'slide-assign', label: 'Assign slide…', scope: 'always', when: ok, run: () => openAssignDialog(h, targets()) },
  ]
}
