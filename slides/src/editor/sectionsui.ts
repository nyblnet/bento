// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Section headers: the rows that name a run of slides, in the sidebar and in
// the slide sorter (sorter.ts). The model is sections.ts; this file draws a
// header, renames it in place, opens its menu, and folds the sidebar's
// thumbnails under a collapsed one. Every change goes through the host, which
// commits it as one undo step.
//
// Document text (a section's name) is only ever set as textContent or an
// input's value, never as markup: a deck is untrusted input.

import type { Store } from '../store'
import { t } from '../i18n'
import { ICONS } from '../icons'
import { openCtxMenu, type CtxItem } from './ctxmenu'
import { openText } from './openfield'
import { planMoveSection, sectionsOf, type Section } from '../sections'

export interface SectionHost {
  store: Store
  readOnly(): boolean
  /** select these parents (the editor's slide selection) */
  select(parents: number[]): void
  rename(key: string, name: string): void
  remove(key: string): void
  moveSection(key: string, dir: -1 | 1): void
  isCollapsed(key: string): boolean
  setCollapsed(key: string, v: boolean): void
  /** the collapse state changed: repaint whatever shows sections */
  refold(): void
}

/** The section's display name. */
export function sectionName(sec: Section): string {
  return sec.name ?? t('Untitled section')
}

/** The header row for one section. `cls` adds the surface's own class. */
export function sectionHeader(sec: Section, host: SectionHost, cls: string): HTMLElement {
  const head = document.createElement('div')
  head.className = `ed-sec-head ${cls}`
  head.dataset.key = sec.key
  head.dataset.start = String(sec.start)
  head.setAttribute('role', 'group')
  const collapsed = host.isCollapsed(sec.key)
  head.classList.toggle('ed-sec-folded', collapsed)

  const caret = document.createElement('button')
  caret.type = 'button'
  caret.className = 'ed-sec-caret'
  caret.innerHTML = ICONS.chevron
  caret.setAttribute('aria-expanded', String(!collapsed))
  caret.title = collapsed ? t('Expand') : t('Collapse')
  caret.addEventListener('click', (ev) => {
    ev.stopPropagation()
    host.setCollapsed(sec.key, !host.isCollapsed(sec.key))
    host.refold()
  })

  const name = document.createElement('span')
  name.className = 'ed-sec-name'
  name.textContent = sectionName(sec)
  if (!sec.name) name.classList.add('ed-sec-untitled')
  head.setAttribute('aria-label', sectionName(sec))
  caret.setAttribute('aria-label', sectionName(sec))

  const count = document.createElement('span')
  count.className = 'ed-sec-count'
  count.textContent = String(sec.parents.length)

  head.append(caret, name, count)
  // a press on the name selects the section's slides: that is how a section
  // is dragged, deleted, duplicated or hidden as a block
  name.addEventListener('click', (ev) => { ev.stopPropagation(); host.select(sec.parents) })
  if (!host.readOnly()) {
    name.addEventListener('dblclick', (ev) => { ev.stopPropagation(); renameSection(head, sec, host) })
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'ed-sec-more'
    more.innerHTML = ICONS.more
    more.title = t('More actions')
    more.setAttribute('aria-label', t('More actions'))
    more.setAttribute('aria-haspopup', 'menu')
    more.addEventListener('click', (ev) => {
      ev.stopPropagation()
      const r = more.getBoundingClientRect()
      openCtxMenu(r.left, r.bottom + 2, sectionMenuItems(sec, host, head))
    })
    head.appendChild(more)
  }
  return head
}

/** Rename a header in place; Enter keeps, Esc cancels, an empty name cancels. */
export function renameSection(head: HTMLElement, sec: Section, host: SectionHost) {
  if (host.readOnly()) return
  const label = head.querySelector<HTMLElement>('.ed-sec-name')
  if (!label) return
  const store = host.store, opened = sec.name ?? '', slide = sec.key || store.doc.slides[0]?.id, write = (v: string) => host.rename(sec.key, v)
  const end = openText({ store, slide, k: 'section', write, read: () => { const s = store.slideById(slide); return s && (s.section ?? '') } }, opened)
  startRename(label, opened, (name) => { const v = name === null ? undefined : end(name); if (v !== undefined) write(v) })
}

/**
 * Swap `target` for a text field holding `initial` and report what was typed:
 * the trimmed name on Enter (or on leaving the field with a change), null on
 * Esc, on leaving it unchanged, or for an empty name.
 */
export function startRename(target: HTMLElement, initial: string, done: (name: string | null) => void, placeholder?: string) {
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'ed-sec-rename'
  input.value = initial
  input.maxLength = 200
  if (placeholder) input.placeholder = placeholder
  input.setAttribute('aria-label', t('Rename'))
  target.replaceWith(input)
  input.focus()
  input.select()
  let finished = false
  const finish = (keep: boolean) => {
    if (finished) return
    finished = true
    const name = input.value.trim()
    if (input.isConnected) input.replaceWith(target)
    done(keep && name ? name : null)
  }
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation() // the sorter's and the editor's keys are not this field's
    if (ev.key === 'Enter') { ev.preventDefault(); finish(true) }
    if (ev.key === 'Escape') { ev.preventDefault(); finish(false) }
  })
  input.addEventListener('blur', () => finish(input.value.trim() !== initial.trim()))
  for (const type of ['click', 'mousedown', 'dblclick', 'dragstart'] as const) input.addEventListener(type, (ev) => ev.stopPropagation())
}

/**
 * A temporary header with a name field, before `before` in `list`: the
 * "Add section" flow. One call to `commit` with the name on Enter; nothing
 * on Esc, so adding a section is a single undo step or none.
 */
export function promptNewSection(list: HTMLElement, before: Element | null, cls: string, commit: (name: string) => void) {
  list.querySelector('.ed-sec-new')?.remove()
  const head = document.createElement('div')
  head.className = `ed-sec-head ed-sec-new ${cls}`
  const label = document.createElement('span')
  label.className = 'ed-sec-name'
  head.appendChild(label)
  list.insertBefore(head, before)
  head.scrollIntoView({ block: 'nearest' })
  const initial = t('New section')
  // Enter adds it, even with the suggested name untouched; Esc, or leaving
  // the field untouched, adds nothing
  startRename(label, initial, (name) => {
    head.remove()
    if (name !== null) commit(name)
  })
}

/** The header's menu: rename, move, remove (the label only, never slides). */
export function sectionMenuItems(sec: Section, host: SectionHost, head: HTMLElement | null): CtxItem[] {
  const slides = host.store.doc.slides
  return [
    { label: t('Rename'), run: () => { if (head) renameSection(head, sec, host) } },
    { label: t('Move section up'), disabled: !planMoveSection(slides, sec.key, -1), run: () => host.moveSection(sec.key, -1) },
    { label: t('Move section down'), disabled: !planMoveSection(slides, sec.key, 1), run: () => host.moveSection(sec.key, 1) },
    'sep',
    { label: t('Remove section'), danger: true, disabled: !sec.key, run: () => host.remove(sec.key) },
  ]
}

/**
 * Put the headers into the sidebar's slide list (built by editor.ts
 * rebuildSidebar: an insert gap before every parent, then its thumbnail and
 * its states). Each header goes before the gap at its section's start, so
 * the gap under a header inserts INTO that section. A collapsed section's
 * thumbnails stay in the DOM — every index-based query keeps working — and
 * are only hidden.
 */
export function decorateSidebarSections(list: HTMLElement, host: SectionHost) {
  list.querySelectorAll('.ed-sec-head').forEach((n) => n.remove())
  const secs = sectionsOf(host.store.doc.slides)
  list.classList.toggle('ed-has-sections', secs.length > 0)
  for (const sec of secs) {
    const gap = list.querySelector(`.ed-insertgap[data-at="${sec.start}"]`)
    list.insertBefore(sectionHeader(sec, host, 'ed-side-sec'), gap)
  }
  foldSidebar(list, host)
}

/** Hide the thumbnails (and gaps) of collapsed sections; show the rest. */
export function foldSidebar(list: HTMLElement, host: SectionHost) {
  const secs = sectionsOf(host.store.doc.slides)
  const hidden = new Set<number>()
  for (const sec of secs) if (host.isCollapsed(sec.key)) for (let i = sec.start; i < sec.end; i++) hidden.add(i)
  list.querySelectorAll<HTMLElement>('.ed-thumb').forEach((n) => n.classList.toggle('ed-sec-collapsed', hidden.has(Number(n.dataset.index))))
  list.querySelectorAll<HTMLElement>('.ed-insertgap').forEach((n) => n.classList.toggle('ed-sec-collapsed', hidden.has(Number(n.dataset.at))))
  for (const head of list.querySelectorAll<HTMLElement>('.ed-sec-head')) {
    const folded = host.isCollapsed(head.dataset.key ?? '')
    head.classList.toggle('ed-sec-folded', folded)
    const caret = head.querySelector('.ed-sec-caret')
    caret?.setAttribute('aria-expanded', String(!folded))
    if (caret instanceof HTMLElement) caret.title = folded ? t('Expand') : t('Collapse')
  }
}

/** The current slide went into a collapsed section: open it. */
export function revealCurrent(host: SectionHost): boolean {
  const slides = host.store.doc.slides
  const secs = sectionsOf(slides)
  const sec = secs.find((s) => host.store.currentIndex >= s.start && host.store.currentIndex < s.end)
  if (!sec || !host.isCollapsed(sec.key)) return false
  host.setCollapsed(sec.key, false)
  host.refold()
  return true
}
