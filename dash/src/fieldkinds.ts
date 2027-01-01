// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Field kinds on a table sheet — the Airtable layer's UI (docs/dash-unified.md).
//
// Four things, each called from one small hook in grid.ts or main.ts:
//
//   appendKindItems   the "Field kind" half of the header's type menu
//   withDerived       link, lookup and rollup values joined into the grid's
//                     computed vectors (links.ts does the work)
//   decorateKinds     after a paint, the visible cells of a kind column are
//                     rebuilt as chips, stars or links
//   kindEdit          Enter / double-click / typing on a link or multi cell
//                     opens a picker instead of a text editor
//
// UNTRUSTED. Every label here is a cell of the document — a row's primary
// field, an option, a URL. Nothing of the document is ever parsed as HTML:
// nodes are built with createElement and filled with textContent, and an href
// is set only from `safeHref` (http, https, mailto, tel). Chip colours come
// from a FIXED palette indexed by the option's position, never from the file.

import './fieldkinds.css'
import { t } from './i18n.ts'
import type { Column, ColumnKind, DashDoc, RollupAgg, TableSheet } from './model.ts'
import { applyPatch, readCell, type Patch, type Store } from './store.ts'
import type { Vec } from './formula.ts'
import { linkCells, linkRids, linkTarget, ridAt, rowOf, rowLabel, setLinkPatches } from './links.ts'
import {
  OFFERED_KINDS, ROLLUP_AGGS, derivedFor, gateKindWrites, isDerivedKind, kindPatches, optionSlot, optionsIn,
  parseDuration, formatDuration, ratingClick, ratingValue, safeHref, type Derived, type KindSettings,
} from './kinds.ts'

export { parseDuration, formatDuration, derivedFor }

/** A kind's name as the menu and the header chip show it. Literal t() calls,
 *  so the i18n sweep sees every one. Null for a kind this build does not know. */
export function kindName(k: unknown): string | null {
  switch (k) {
    case 'link': return t('Link to another record')
    case 'lookup': return t('Lookup')
    case 'rollup': return t('Rollup')
    case 'multi': return t('Multiple select')
    case 'url': return t('URL')
    case 'email': return t('Email')
    case 'phone': return t('Phone number')
    case 'rating': return t('Rating')
    case 'duration': return t('Duration')
    case 'attachment': return t('Attachment')
  }
  return null
}

function aggName(a: RollupAgg): string {
  switch (a) {
    case 'sum': return t('Sum')
    case 'avg': return t('Average')
    case 'min': return t('Minimum')
    case 'max': return t('Maximum')
    case 'count': return t('Count')
    case 'counta': return t('Count values')
    case 'concat': return t('Join as text')
    case 'and': return t('All true')
    case 'or': return t('Any true')
  }
  return a
}

const tables = (doc: DashDoc): TableSheet[] => doc.sheets.filter((s) => s.kind === 'table') as TableSheet[]
const sheetById = (doc: DashDoc, id: string): TableSheet | undefined => tables(doc).find((s) => s.id === id)
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

// ------------------------------------------------------------ grid values

/**
 * The grid's computed vectors plus this layer's: a link shows its rows'
 * names, a lookup the values it reads, a rollup its fold. The same map the
 * formula columns use, so totals, find and copy read what the cell shows.
 */
export function withDerived(d: Derived | null, computed: Map<string, Vec>): Map<string, Vec> {
  if (!d || !d.vectors.size) return computed
  const m = new Map(computed)
  for (const [k, v] of d.vectors) m.set(k, v)
  return m
}

// ------------------------------------------------------------ committing

/**
 * Commit, or report and change nothing.
 *
 * `store.commit` applies its patches one by one, so a refusal from the third
 * (a base-type change that cannot convert) would leave the first two applied
 * with no undo entry. The patches are therefore tried first on a copy of the
 * sheets they touch, and only a list that applies cleanly is committed.
 */
function commitChecked(store: Store, patches: Patch[], report: (m: string) => void): boolean {
  if (!patches.length) return true
  const ids = new Set(patches.map((p) => (p as { sheet?: string }).sheet).filter(Boolean))
  const trial = { ...store.doc, sheets: store.doc.sheets.filter((s) => ids.has(s.id)).map((s) => JSON.parse(JSON.stringify(s))) } as DashDoc
  try { for (const p of patches) applyPatch(trial, p) } catch (e) {
    report(e instanceof Error ? e.message : String(e))
    return false
  }
  store.commit(patches)
  return true
}

// ------------------------------------------------------------ the kind menu

function dismissOnOutside(pop: HTMLElement): void {
  const close = (): void => {
    pop.remove()
    document.removeEventListener('mousedown', off, true)
    document.removeEventListener('keydown', key, true)
  }
  const off = (e: MouseEvent): void => { if (!pop.isConnected || !pop.contains(e.target as Node)) close() }
  const key = (e: KeyboardEvent): void => {
    if (!pop.isConnected) { close(); return }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
  }
  document.addEventListener('keydown', key, true)
  setTimeout(() => document.addEventListener('mousedown', off, true), 0)
}

function floating(x: number, y: number, cls: string): HTMLElement {
  document.querySelectorAll('.dk-float').forEach((n) => n.remove())
  const pop = el('div', `dx-pop dk-float ${cls}`)
  pop.style.left = `${Math.max(4, Math.min(x, innerWidth - 300))}px`
  pop.style.top = `${Math.max(4, Math.min(y, innerHeight - 320))}px`
  document.body.append(pop)
  dismissOnOutside(pop)
  return pop
}

/**
 * The "Field kind" section of the header's type menu. Appended to the popover
 * main.ts's `retype` builds, so a column's type and its kind are one click
 * from the same chip.
 */
export function appendKindItems(menu: HTMLElement, store: Store, sheetId: string, colId: string, x: number, y: number, report: (m: string) => void): void {
  const sheet = tables(store.doc).find((s) => s.id === sheetId)
  const col = sheet?.columns.find((c) => c.id === colId)
  if (!sheet || !col || col.formula) return
  // A kind column's base type belongs to its kind (KIND_BASE): picking
  // "Number" under a link would turn its rid lists into decimals. So a kind
  // column offers only kinds — "Plain field" first leaves the kind, then the
  // base types are back.
  if (col.kind) menu.querySelectorAll('button[data-t]').forEach((b) => b.remove())
  else menu.append(el('div', 'dx-pop-sep'))
  menu.append(el('div', 'dk-head', t('Field kind')))
  const choices: Array<ColumnKind | null> = [...OFFERED_KINDS, null]
  for (const k of choices) {
    const on = (col.kind ?? null) === k
    const b = el('button', on ? 'dx-pop-on' : '', `${k ? kindName(k) : t('Plain field')}${on ? ' ✓' : ''}`)
    b.dataset.kind = k ?? ''
    b.onclick = () => {
      menu.remove()
      if (on && k !== 'lookup' && k !== 'rollup') return
      chooseKind(store, sheet.id, col.id, k, x, y, report)
    }
    menu.append(b)
  }
}

/** Make a column a kind, asking for its settings first when it has any. */
export function chooseKind(store: Store, sheetId: string, colId: string, k: ColumnKind | null, x: number, y: number, report: (m: string) => void): void {
  const doc = store.doc
  const sheet = sheetById(doc, sheetId)
  const col = sheet?.columns.find((c) => c.id === colId)
  if (!sheet || !col) return
  const go = (opts: KindSettings = {}): boolean => {
    const was = col.type, done = commitChecked(store, kindPatches(store.doc, sheet, col, k, opts), report)
    const is = done && k === 'link' ? sheetById(store.doc, sheetId) : undefined, now = is?.columns.find((c) => c.id === colId)
    const n = is && now ? linkCells(store.doc, is, now).filter((c) => c.text !== undefined).length : 0
    if (n) report(standText(n))
    if (done && !k && was !== 'text' && was !== 'enum' && sheetById(store.doc, sheetId)?.columns.find((c) => c.id === colId)?.type === 'text') report(t('“{column}” is a text column now. If its values are numbers, choose their type in the same menu.', { column: col.name }))
    return done
  }
  if (k === 'link') {
    const others = tables(doc).filter((s) => s.id !== sheet.id)
    const pop = floating(x, y, 'dk-setup')
    pop.append(el('div', 'dk-head', t('Link to which table?')))
    if (!others.length) pop.append(el('div', 'dk-note', t('There is no other table to link to. Add a dataset first.')))
    for (const s of others) {
      const b = el('button', '', s.name || s.id)
      b.dataset.to = s.id
      b.onclick = () => { pop.remove(); go({ to: s.id }) }
      pop.append(b)
    }
    return
  }
  if (k === 'lookup' || k === 'rollup') { derivedSetup(store, sheet, col, k, x, y, go); return }
  go()
}

/** The settings form for a lookup or rollup: which link, which field, how to fold. */
function derivedSetup(store: Store, sheet: TableSheet, col: Column, k: 'lookup' | 'rollup', x: number, y: number,
  go: (o: KindSettings) => boolean): void {
  const links = sheet.columns.filter((c) => c.kind === 'link' && c.id !== col.id)
  const pop = floating(x, y, 'dk-setup')
  pop.append(el('div', 'dk-head', kindName(k)!))
  if (!links.length) { pop.append(el('div', 'dk-note', t('This table has no link column. Make one first.'))); return }
  const row = (label: string, control: HTMLElement): void => {
    const l = el('label', 'dk-row')
    l.append(el('span', '', label), control)
    pop.append(l)
  }
  const via = el('select', 'dk-via')
  for (const c of links) { const o = el('option', '', c.name); o.value = c.id; via.append(o) }
  if (col.via && links.some((c) => c.id === col.via)) via.value = col.via
  const field = el('select', 'dk-field')
  const fill = (): void => {
    const target = linkTarget(store.doc, sheet, links.find((c) => c.id === via.value)!)
    field.replaceChildren()
    for (const c of target?.columns ?? []) {
      if (c.kind === 'link' && c.inverseOf?.table === sheet.id) continue
      const o = el('option', '', c.name); o.value = c.id; field.append(o)
    }
    if (col.field && [...field.options].some((o) => o.value === col.field)) field.value = col.field
  }
  via.onchange = fill
  fill()
  row(t('Follow which link?'), via)
  row(t('Read which field?'), field)
  let agg: HTMLSelectElement | null = null
  if (k === 'rollup') {
    agg = el('select', 'dk-agg')
    for (const a of ROLLUP_AGGS) { const o = el('option', '', aggName(a)); o.value = a; agg.append(o) }
    agg.value = col.agg ?? 'sum'
    row(t('Combine with'), agg)
  }
  const ok = el('button', 'dk-apply', t('Apply'))
  ok.onclick = () => {
    if (!field.value) return
    if (go({ via: via.value, field: field.value, agg: (agg?.value as RollupAgg) ?? undefined })) pop.remove()
  }
  pop.append(ok)
}

// ------------------------------------------------------------ pickers

/**
 * The link picker: search the linked table, toggle records. Each toggle is
 * one commit — one undo — written through `setLinkPatches`, so on a MIRROR
 * column it writes the owner rows, the only stored side.
 */
export function openLinkPicker(store: Store, sheetId: string, colId: string, rid: number, anchor: HTMLElement, seed = ''): void {
  const r = anchor.getBoundingClientRect()
  const pop = floating(r.left, r.bottom + 2, 'dk-pick')
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', t('Add a linked record'))
  const q = el('input', 'dk-q')
  q.type = 'search'
  q.placeholder = t('Find a record')
  q.value = seed
  const list = el('div', 'dk-list')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-multiselectable', 'true')
  pop.append(q, list)

  const resolve = () => {
    const sheet = sheetById(store.doc, sheetId)
    const col = sheet?.columns.find((c) => c.id === colId)
    const target = sheet && col ? linkTarget(store.doc, sheet, col) : undefined
    return sheet && col && target ? { sheet, col, target } : null
  }
  const current = (): number[] => {
    const c = resolve()
    return c ? linkRids(store.doc, c.sheet, c.col)[rowOf(c.sheet, rid)] ?? [] : []
  }
  const toggle = (trid: number): void => {
    const c = resolve()
    if (!c || store.readOnly) return
    const have = current()
    const next = have.includes(trid) ? have.filter((x) => x !== trid) : [...have, trid]
    try { store.commit(setLinkPatches(store.doc, c.sheet, c.col, rid, next, (n) => store.say(heldText(n)))) } catch { /* a vanished row: nothing to write */ }
    render()
  }
  const matches = (): number[] => {
    const c = resolve()
    if (!c) return []
    const needle = q.value.trim().toLowerCase()
    const out: number[] = []
    const n = c.target.rids.reduce((a, [, k]) => a + k, 0)
    for (let i = 0; i < n && out.length < 200; i++) {
      const trid = ridAt(c.target, i)
      if (!needle || rowLabel(c.target, trid).toLowerCase().includes(needle)) out.push(trid)
    }
    return out
  }
  function render(): void {
    const c = resolve()
    list.replaceChildren()
    if (!c) return
    const have = current()
    const found = matches()
    if (!found.length) list.append(el('div', 'dk-note', t('No matching records')))
    for (const trid of found) {
      const on = have.includes(trid)
      const b = el('button', `dk-item${on ? ' dk-on' : ''}`)
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(on))
      b.dataset.rid = String(trid)
      b.append(el('span', 'dk-tick', on ? '✓' : ''), el('span', 'dk-chip', rowLabel(c.target, trid) || t('(unnamed record)')))
      b.onmousedown = (e) => e.preventDefault()   // keep the caret in the search box
      b.onclick = () => toggle(trid)
      list.append(b)
    }
  }
  q.oninput = render
  q.onkeydown = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const first = matches()[0]
    if (first !== undefined) toggle(first)
  }
  render()
  q.focus()
}

/** The multi-select picker: toggle options, or type a new one and press Enter. */
export function openMultiPicker(store: Store, sheetId: string, colId: string, rid: number, anchor: HTMLElement, seed = ''): void {
  const r = anchor.getBoundingClientRect()
  const pop = floating(r.left, r.bottom + 2, 'dk-pick')
  const q = el('input', 'dk-q')
  q.type = 'search'
  q.placeholder = t('Find or add an option')
  q.value = seed
  const list = el('div', 'dk-list')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-multiselectable', 'true')
  pop.append(q, list)
  const resolve = () => {
    const sheet = sheetById(store.doc, sheetId)
    const col = sheet?.columns.find((c) => c.id === colId)
    return sheet && col ? { sheet, col } : null
  }
  const current = (): string[] => {
    const c = resolve()
    return c ? optionsIn(readCell(c.sheet.data[c.col.id], rowOf(c.sheet, rid))) : []
  }
  const write = (next: string[], addOption?: string): void => {
    const c = resolve()
    if (!c || store.readOnly || !c.sheet.data[c.col.id]) return
    const patches: Patch[] = []
    if (addOption) patches.push({ op: 'setColumn', sheet: c.sheet.id, col: c.col.id, patch: { options: [...(c.col.options ?? []), addOption] } })
    patches.push({ op: 'setCells', sheet: c.sheet.id, col: c.col.id, rids: [rid], v: [next.length ? next : null] })
    try { store.commit(patches) } catch { /* nothing to write */ }
    render()
  }
  function render(): void {
    const c = resolve()
    list.replaceChildren()
    if (!c) return
    const have = current()
    const needle = q.value.trim().toLowerCase()
    const opts = (c.col.options ?? []).filter((o) => typeof o === 'string' && (!needle || o.toLowerCase().includes(needle)))
    for (const o of opts) {
      const on = have.includes(o)
      const b = el('button', `dk-item${on ? ' dk-on' : ''}`)
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(on))
      const slot = optionSlot(c.col, o)
      b.append(el('span', 'dk-tick', on ? '✓' : ''), el('span', `dk-chip${slot >= 0 ? ` dk-c${slot}` : ''}`, o))
      b.onmousedown = (e) => e.preventDefault()
      b.onclick = () => write(on ? have.filter((x) => x !== o) : [...have, o])
      list.append(b)
    }
    const typed = q.value.trim().replace(/,/g, ' ')
    if (typed && !(c.col.options ?? []).includes(typed)) {
      const add = el('button', 'dk-item dk-add-opt', t('Add option “{name}”', { name: typed }))
      add.onmousedown = (e) => e.preventDefault()
      add.onclick = () => { write([...have, typed], typed); q.value = ''; render() }
      list.append(add)
    }
  }
  q.oninput = render
  q.onkeydown = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    ;(list.querySelector('.dk-item:not(.dk-on)') as HTMLElement | null)?.click()
  }
  render()
  q.focus()
}

/**
 * Editing a kind cell. True when the kind took it (a picker opened, or the
 * cell is computed and has nothing to edit); false for the plain text editor.
 */
export function kindEdit(store: Store, s: TableSheet, col: Column, rid: number, cell: HTMLElement, seed?: string): boolean {
  if (col.kind === 'link') { openLinkPicker(store, s.id, col.id, rid, cell, seed ?? ''); return true }
  if (col.kind === 'multi') { openMultiPicker(store, s.id, col.id, rid, cell, seed ?? ''); return true }
  return isDerivedKind(col.kind)
}

// ------------------------------------------------------------ painting

const DECORATED = new Set(['link', 'multi', 'rating', 'url', 'email', 'phone'])

/**
 * Rebuild the visible cells of kind columns: link and multi as chips, rating
 * as stars, url/email/phone as links when `safeHref` allows. Runs after each
 * paint over the painted window only, so a 100k-row table costs ~40 rows.
 */
/**
 * Install the write gate (kinds.ts `gateKindWrites`) on a store. Call it
 * right after the store is made, BEFORE collaboration hooks in, so a peer is
 * sent the links that were written and not the text that was pasted.
 */
export function gateKinds(store: Store): void {
  store.beforePatch((patches) => gateKindWrites(store.doc, patches, () =>
    store.say(t('A lookup or rollup is computed from the linked records, so it cannot be typed over.')),
  { text: (n) => store.say(standText(n)), out: (n) => store.say(t('Cells left as they were, because the text names no record, or more than one: {n}.', { n })), held: (n) => store.say(heldText(n)) }))
}
const standText = (n: number): string => t('Cells that keep their text, because it names no record, or more than one: {n}.', { n })
const heldText = (n: number): string => t('Links not made, because the cell in the other table already holds a text that is no record: {n}.', { n })

export function decorateKinds(root: HTMLElement, store: Store, s: TableSheet): void {
  const cols = s.columns.filter((c) => typeof c.kind === 'string' && DECORATED.has(c.kind))
  if (!cols.length) return
  const doc = store.doc
  for (const c of cols) {
    const cells = root.querySelectorAll<HTMLElement>(`.dg-row[data-rid] > .dg-cell[data-col="${CSS.escape(c.id)}"]`)
    if (!cells.length) continue
    const links = c.kind === 'link' ? (derivedFor(store, s)?.links.get(c.id) ?? linkRids(doc, s, c)) : null
    const target = c.kind === 'link' ? linkTarget(doc, s, c) : undefined
    cells.forEach((cell) => {
      const rid = Number((cell.parentElement as HTMLElement).dataset.rid)
      const row = rowOf(s, rid)
      const v = cell.querySelector<HTMLElement>('.dg-v')
      if (row < 0 || !v) return
      cell.classList.add('dk-cell', `dk-k-${c.kind}`)
      const raw = readCell(s.data[c.id], row)
      if (c.kind === 'link') {
        const box = el('span', 'dk-chips')
        for (const trid of links![row] ?? []) {
          const chip = el('span', 'dk-chip', (target && rowLabel(target, trid)) || t('(unnamed record)'))
          chip.dataset.rid = String(trid)
          box.append(chip)
        }
        // (text that is no record's name, or more than one's)
        if (!links![row]?.length) { const text = derivedFor(store, s)?.vectors.get(c.id)?.[row]; if (typeof text === 'string') box.append(el('span', 'dk-text', text)) }
        if (!store.readOnly && target) {
          const add = el('span', 'dk-plus', '+')
          add.setAttribute('role', 'button')
          add.title = t('Add a linked record')
          box.append(add)
          box.onmousedown = (e) => {
            if (e.button !== 0) return
            e.preventDefault(); e.stopPropagation()
            openLinkPicker(store, s.id, c.id, rid, cell)
          }
        }
        v.replaceChildren(box)
      } else if (c.kind === 'multi') {
        const box = el('span', 'dk-chips')
        for (const o of optionsIn(raw)) {
          const slot = optionSlot(c, o)
          box.append(el('span', `dk-chip${slot >= 0 ? ` dk-c${slot}` : ''}`, o))
        }
        v.replaceChildren(box)
      } else if (c.kind === 'rating') {
        const max = typeof c.max === 'number' && c.max >= 1 && c.max <= 10 ? Math.round(c.max) : 5
        const cur = ratingValue(raw, max)
        const box = el('span', 'dk-stars')
        for (let i = 1; i <= max; i++) {
          const star = el('span', `dk-star${i <= cur ? ' dk-on' : ''}`, '★')
          star.dataset.n = String(i)
          if (!store.readOnly && s.data[c.id]) {
            star.setAttribute('role', 'button')
            star.title = t('Set rating to {n}').replace('{n}', String(i))
            star.onmousedown = (e) => {
              if (e.button !== 0) return
              e.preventDefault(); e.stopPropagation()
              try { store.commit({ op: 'setCells', sheet: s.id, col: c.id, rids: [rid], v: [ratingClick(cur, i)] }) } catch { /* packed column */ }
            }
          }
          box.append(star)
        }
        v.replaceChildren(box)
      } else {
        const href = safeHref(c.kind, raw)
        if (!href) return   // shown as the text it is
        const a = el('a', 'dk-link', String(raw))
        a.href = href
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.onmousedown = (e) => e.stopPropagation()
        v.replaceChildren(a)
      }
    })
  }
}
