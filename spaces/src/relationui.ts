// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// How relations and rollups LOOK, and the picker that edits a relation.
//
// The decisions — which pages a value names, what links back, what a rollup
// adds up to — are relations.ts's and are pure. This file only builds DOM from
// their answers, with createElement and textContent: a page title is the
// author's text out of a file somebody mailed you, and none of it is ever
// parsed as markup or put into an attribute other than as a property value.
// The one innerHTML here is the icon set, which is markup this app wrote.
//
// A RELATED PAGE IS A CHIP THAT NAVIGATES — an `<a href="#p/<id>">`, which the
// editor's one link listener already follows (and the reading view and a
// sealed copy follow as plain hash links). The chip is built from the id and
// the title; the id is checked against the document first, so a value naming
// a page that is gone draws nothing rather than a dead link.

import { livePages } from './trash.ts'
import type { SpacesDoc, Page } from './model'
import { fieldsOf, type FieldSpec } from './fields'
import {
  relCtx, pagesOf, targetsOf, computedOf, backLabel, relationFields, rollupFnsFor, rollupFnLabel,
  ROLLUP_FNS, type RelCtx, type RollupValue, type RollupFn, type RollupSpec,
} from './relations.ts'
import { relIds, isDerived } from './fieldkinds.ts'
import { buildTagIndex, tagList } from './tags.ts'
import { namesOf } from './mentions.ts'
import { ICONS } from './icons'
import { t } from './i18n'
import { typesOf } from './collections.ts'

/** How many chips a value draws before "+N more". A hub page linked from 400
 *  tasks must not become a header strip 400 chips tall. */
const MAX_CHIPS = 12

const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** One page as a chip: its mark and its title. A link unless `link` is false. */
export function pageChip(page: Page, link: boolean): HTMLElement {
  const chip = link ? mk('a', 'sp-relchip') : mk('span', 'sp-relchip')
  if (chip instanceof HTMLAnchorElement) {
    chip.href = `#p/${page.id}`
    // a chip on a card must not start a native link drag over the card's own
    chip.draggable = false
  }
  chip.dataset.page = page.id
  const ico = mk('span', 'sp-relchip-ico')
  ico.setAttribute('aria-hidden', 'true')
  ico.innerHTML = ICONS.page
  chip.append(ico, mk('span', 'sp-relchip-txt', page.title || t('Untitled')))
  if (page.archived) chip.classList.add('sp-relchip-arch')
  return chip
}

/** Pages as a row of chips, capped. */
export function chipRow(pages: Page[], link: boolean, cls = ''): HTMLElement {
  const row = mk('span', `sp-relchips${cls ? ' ' + cls : ''}`)
  for (const p of pages.slice(0, MAX_CHIPS)) row.append(pageChip(p, link))
  if (pages.length > MAX_CHIPS) {
    const more = mk('span', 'sp-relmore', t('+{n} more', { n: String(pages.length - MAX_CHIPS) }))
    more.title = pages.slice(MAX_CHIPS).map((p) => p.title || t('Untitled')).join(', ')
    row.append(more)
  }
  return row
}

/** A rollup's figure: a bar and a percentage for `percent`, words otherwise. */
export function rollupNode(v: RollupValue): HTMLElement {
  const out = mk('span', 'sp-rollup')
  out.dataset.fn = v.fn
  if (v.fn === 'percent' && !v.empty && v.n !== undefined) {
    const bar = mk('span', 'sp-rollup-bar')
    bar.setAttribute('role', 'progressbar')
    bar.setAttribute('aria-valuemin', '0')
    bar.setAttribute('aria-valuemax', '100')
    bar.setAttribute('aria-valuenow', String(Math.round(v.n * 100)))
    const fill = mk('span', 'sp-rollup-fill')
    // a number this file computed, written as a style PROPERTY
    fill.style.width = `${Math.max(0, Math.min(100, v.n * 100))}%`
    bar.append(fill)
    out.append(bar)
  }
  const text = mk('span', 'sp-rollup-txt', v.text)
  if (v.empty) out.classList.add('sp-view-empty')
  out.append(text)
  return out
}

/**
 * A relation in the HEADER STRIP: its pages as chips that navigate, and —
 * where there is an editor — the button that opens the picker, which carries
 * the same `data-edit-field` every other field's value button does, so the
 * editor's one wiring opens it.
 */
export function relationProp(el: HTMLElement, f: FieldSpec, value: unknown, doc: SpacesDoc, editable: boolean): void {
  const pages = pagesOf(relCtx(doc), value)
  if (pages.length) el.append(chipRow(pages, true))
  if (editable) {
    const b = mk('button', 'sp-prop-val sp-rel-edit')
    b.type = 'button'
    b.dataset.editField = String(f.key)
    const name = t('Change {field}', { field: String(f.label ?? f.key) })
    b.title = name
    b.setAttribute('aria-label', name)
    if (pages.length) b.innerHTML = ICONS.plus
    else b.append(mk('span', '', '—'))
    el.append(b)
  } else if (!pages.length) {
    el.append(mk('span', 'sp-prop-val', '—'))
  }
}

/**
 * The lines of a page's header strip that are WORKED OUT, not stored: the way
 * back of each relation that points here, and each rollup that applies. Not
 * blocks — they carry no block id, take no caret and are not in the undo
 * stack, because there is nothing in the file to edit. Read-only by
 * construction: what you change is the relation on the OTHER page.
 */
export function computedRows(page: Page, doc: SpacesDoc, ctx: RelCtx = relCtx(doc)): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const c of computedOf(ctx, page)) {
    const row = mk('div', 'sp-prop sp-prop-computed')
    row.dataset.computed = c.kind
    row.dataset.field = String(c.field.key)
    const key = mk('span', 'sp-prop-key', c.label)
    const ico = mk('span', 'sp-prop-auto')
    ico.setAttribute('aria-hidden', 'true')
    ico.innerHTML = c.kind === 'back' ? ICONS.link : ICONS.chart
    key.prepend(ico)
    row.title = c.kind === 'back'
      ? t('Linked from {field} on those pages', { field: String(c.field.label ?? c.field.key) })
      : t('Worked out from {field}', { field: relationName(doc, c.field) })
    row.append(key, c.kind === 'back' ? chipRow(c.pages, true) : rollupNode(c.value))
    out.push(row)
  }
  return out
}

/** The name of the relation a rollup reads — the way back's name if it goes back. */
function relationName(doc: SpacesDoc, f: FieldSpec): string {
  const r = f.rollup as RollupSpec | undefined
  const rel = relationFields(doc).find((x) => x.key === r?.rel)
  if (!rel) return String(r?.rel ?? '')
  return r?.back ? backLabel(rel) : String(rel.label ?? rel.key)
}

// ---------------------------------------------------------------------------
// the picker
// ---------------------------------------------------------------------------

export interface PickerHost {
  doc(): SpacesDoc
  field: FieldSpec
  /** the value as it is NOW — re-read after every write, so a peer's change
   *  made while the picker is open is built on, never overwritten */
  read(): unknown
  /** ONE commit: the whole new list */
  write(ids: string[]): void
  /** the page the value is on, which is not offered as a target of itself */
  self?: string
}

/**
 * The relation picker: the pages it points at, each removable, and a search
 * over the pages it may point at — the `[[` picker's search (titles and
 * aliases), the `[[` picker's rows and keys (arrows move, Enter takes).
 *
 * It STAYS OPEN: adding three tasks to a project is three picks, not three
 * trips. Each pick and each removal is its own commit and its own undo step.
 */
export function relationPicker(host: PickerHost): { el: HTMLElement; focus: () => void } {
  const pop = mk('div', 'sp-pop sp-relpick')
  const head = mk('div', 'sp-relpick-head', String(host.field.label ?? host.field.key))
  const current = mk('div', 'sp-relpick-cur')
  const input = mk('input', 'sp-find')
  input.type = 'text'
  input.placeholder = t('Find a page…')
  input.setAttribute('aria-label', t('Find a page…'))
  input.autocomplete = 'off'
  const list = mk('ul', 'sp-results')
  list.setAttribute('role', 'listbox')
  pop.append(head, current, input, list)

  let at = 0
  const rows = () => [...list.querySelectorAll<HTMLElement>('.sp-result')]
  const mark = () => rows().forEach((r, i) => {
    r.classList.toggle('sp-sel', i === at)
    r.setAttribute('aria-selected', String(i === at))
    if (i === at) r.scrollIntoView({ block: 'nearest' })
  })

  const ids = () => relIds(host.read())
  const write = (next: string[]) => {
    host.write(next)
    paint()
    // the page repainted under the popover; the typing stays here
    input.focus()
  }

  const paint = () => {
    const doc = host.doc()
    const ctx = relCtx(doc)
    const have = ids()
    current.textContent = ''
    const pages = pagesOf(ctx, have)
    for (const p of pages) {
      const chip = mk('span', 'sp-relpick-chip')
      chip.append(pageChip(p, false))
      const x = mk('button', 'sp-relpick-x')
      x.type = 'button'
      const name = t('Remove {page}', { page: p.title || t('Untitled') })
      x.title = name
      x.setAttribute('aria-label', name)
      x.innerHTML = ICONS.close
      // the id from the DOCUMENT, never from the DOM: a click removes exactly
      // the page this chip was drawn for
      x.addEventListener('click', () => write(ids().filter((id) => id !== p.id)))
      chip.append(x)
      current.append(chip)
    }
    current.hidden = !pages.length

    const q = input.value.trim().toLowerCase()
    list.textContent = ''
    let n = 0
    for (const p of targetsOf(doc, host.field)) {
      if (p.id === host.self || have.includes(p.id)) continue
      const names = namesOf(p)
      const alias = q ? names.slice(1).find((nm) => nm.toLowerCase().includes(q)) : undefined
      if (q && !(p.title || '').toLowerCase().includes(q) && !alias) continue
      const li = document.createElement('li')
      const b = mk('button', 'sp-result')
      b.type = 'button'
      b.setAttribute('role', 'option')
      b.dataset.page = p.id
      const ico = mk('span', 'sp-result-ico')
      ico.innerHTML = ICONS.page
      const txt = mk('span', 'sp-result-txt')
      txt.append(mk('strong', '', p.title || t('Untitled')))
      if (alias) txt.append(mk('span', '', t('also called “{name}”', { name: alias })))
      b.append(ico, txt)
      b.addEventListener('click', () => {
        const now = ids()
        if (!now.includes(p.id)) write([...now, p.id])
        input.value = ''
        paint()
      })
      li.append(b)
      list.append(li)
      if (++n >= 30) break
    }
    if (!n) list.append(mk('li', 'sp-noresult', t('Nothing found')))
    at = Math.min(at, Math.max(0, rows().length - 1))
    mark()
  }

  input.addEventListener('input', () => { at = 0; paint() })
  input.addEventListener('keydown', (e) => {
    const n = rows().length
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); at = (at + 1) % n; mark() }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); at = (at - 1 + n) % n; mark() }
    else if (e.key === 'Enter' && n) { e.preventDefault(); rows()[at]?.click() }
    // Backspace in an empty search takes the LAST page off — the tag-input
    // gesture, and the only keyboard path to a removal that is not a Tab trip
    else if (e.key === 'Backspace' && !input.value) {
      // the last page SHOWN, not the last id: an id whose page was deleted is
      // drawn nowhere, and taking it off would be a keypress (and an undo
      // step) that visibly does nothing
      const now = ids()
      const live = pagesOf(relCtx(host.doc()), now)
      const last = live[live.length - 1]
      if (last) { e.preventDefault(); write(now.filter((id) => id !== last.id)) }
    }
  })
  paint()
  return { el: pop, focus: () => input.focus() }
}

// ---------------------------------------------------------------------------
// "New property": what a relation points at, what a rollup adds up
// ---------------------------------------------------------------------------

const opt = (sel: HTMLSelectElement | HTMLOptGroupElement, value: string, label: string): void => {
  const o = document.createElement('option')
  o.value = value
  o.textContent = label
  sel.append(o)
}

const labelled = (text: string, control: HTMLElement): HTMLElement => {
  const row = mk('label', 'sp-field sp-newprop-more')
  row.append(mk('span', 'sp-field-lbl', text), control)
  return row
}

/**
 * The extra controls "New property" shows for a relation or a rollup — hidden
 * for every other type. `spec()` is what they add to the field entry, or
 * null when a rollup has nothing to roll up yet.
 */
export function fieldExtras(doc: SpacesDoc, name: () => string): {
  el: HTMLElement; show: (vt: string) => void; spec: (vt: string) => Partial<FieldSpec> | null
} {
  const box = mk('div', 'sp-newprop-extra')
  box.hidden = true

  // ---- relation: which pages, and what they call the way back ----
  const rel = mk('div', 'sp-newprop-rel')
  const scope = mk('select', 'sp-input')
  opt(scope, '', t('Any page'))
  // a TYPE first: "a Project" is what a relation usually means (collections.ts)
  const types = typesOf(doc)
  if (types.length) {
    const g = document.createElement('optgroup')
    g.label = t('Pages of type')
    for (const ty of types) opt(g, `type:${ty.id}`, ty.name)
    scope.append(g)
  }
  const live = livePages(doc)
  const parents = live.filter((p) => !p.archived && live.some((c) => c.parent === p.id))
  if (parents.length) {
    const g = document.createElement('optgroup')
    g.label = t('Pages under')
    for (const p of parents.slice(0, 60)) opt(g, `under:${p.id}`, p.title || t('Untitled'))
    scope.append(g)
  }
  const tags = tagList(buildTagIndex(doc))
  if (tags.length) {
    const g = document.createElement('optgroup')
    g.label = t('Pages tagged')
    for (const e of tags.slice(0, 60)) opt(g, `tag:${e.key}`, `#${e.label}`)
    scope.append(g)
  }
  const back = mk('input', 'sp-input')
  back.type = 'text'
  const hint = () => { back.placeholder = t('Linked from {field}', { field: name() || t('Relation') }) }
  hint()
  back.addEventListener('focus', hint)
  rel.append(labelled(t('Pages from'), scope), labelled(t('On those pages, call it'), back))

  // ---- rollup: over which relation, of which property, how ----
  const roll = mk('div', 'sp-newprop-roll')
  const over = mk('select', 'sp-input')
  for (const f of relationFields(doc)) {
    opt(over, `fwd:${f.key}`, String(f.label ?? f.key))
    opt(over, `back:${f.key}`, backLabel(f))
  }
  const prop = mk('select', 'sp-input')
  opt(prop, '', t('None'))
  for (const f of fieldsOf(doc)) if (!isDerived(f) && typeof f?.key === 'string') opt(prop, f.key, String(f.label ?? f.key))
  const fn = mk('select', 'sp-input')
  const fillFns = () => {
    const was = fn.value
    fn.textContent = ''
    const of = fieldsOf(doc).find((f) => f.key === prop.value)
    for (const x of rollupFnsFor(of)) opt(fn, x, rollupFnLabel(x))
    if ([...fn.options].some((o) => o.value === was)) fn.value = was
  }
  prop.addEventListener('change', fillFns)
  fillFns()
  const none = mk('p', 'sp-newprop-note', t('Add a relation property first'))
  if (over.options.length) roll.append(labelled(t('Relation'), over), labelled(t('Property'), prop), labelled(t('Calculate'), fn))
  else roll.append(none)

  box.append(rel, roll)

  return {
    el: box,
    show(vt) {
      box.hidden = vt !== 'relation' && vt !== 'rollup'
      rel.hidden = vt !== 'relation'
      roll.hidden = vt !== 'rollup'
      hint()
      // the settings appear BELOW the type grid, in a menu capped to the
      // room it has: bring them, and the Add button after them, into view
      if (!box.hidden) requestAnimationFrame(() => (box.nextElementSibling ?? box).scrollIntoView({ block: 'nearest' }))
    },
    spec(vt) {
      if (vt === 'relation') {
        const out: Partial<FieldSpec> = {}
        const [kind, id] = [scope.value.slice(0, scope.value.indexOf(':')), scope.value.slice(scope.value.indexOf(':') + 1)]
        if (scope.value && (kind === 'under' || kind === 'tag' || kind === 'type')) out.to = { [kind]: id }
        if (back.value.trim()) out.back = back.value.trim()
        return out
      }
      if (vt === 'rollup') {
        if (!over.value) return null
        const [dir, key] = [over.value.slice(0, over.value.indexOf(':')), over.value.slice(over.value.indexOf(':') + 1)]
        const f = (ROLLUP_FNS as readonly string[]).includes(fn.value) ? fn.value as RollupFn : 'count'
        const r: RollupSpec = { rel: key, fn: f }
        if (dir === 'back') r.back = true
        if (prop.value && f !== 'count') r.of = prop.value
        return { rollup: r }
      }
      return {}
    },
  }
}

/** The value box a filter condition on a relation offers: a page to look for. */
export function relationValueSelect(doc: SpacesDoc, f: FieldSpec): HTMLSelectElement {
  const sel = mk('select', 'sp-input')
  for (const p of targetsOf(doc, f)) opt(sel, p.id, p.title || t('Untitled'))
  return sel
}
