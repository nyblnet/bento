// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The builder's operations on many items at once, and on a whole page.
//
// Each one changes the document it is given in place and is meant to run
// inside ONE store.commit, so each is one undo step however many items it
// touches. No DOM here: the browser rig drives them through the builder, the
// node rig calls them straight.
//
// Ids follow the builder's rule 3: they never change when a label does, and
// only a copy mints new ones, so a copy's answers are never read as the
// original's.

import {
  ITEM_TYPES, MAX_ITEMS, MAX_OPTIONS, MAX_PAGES, OPTION_TYPES, allItems, newItem, uid,
  type Cond, type FormDoc, type Item, type Option, type Page, type ShowIf,
} from './model.ts'
import type { Outline } from './outline.ts'

/** Old id → new id, for the items and options one copy made. */
export type IdMap = Map<string, string>

/** A copy of an item under fresh ids. `ids`, when given, learns each old id's
 *  new one (the item's and its options'), so conditions can follow. */
export function duplicate(item: Item, ids?: IdMap): Item {
  const copy = JSON.parse(JSON.stringify(item)) as Item
  copy.id = uid('q')
  ids?.set(item.id, copy.id)
  if (Array.isArray(copy.options)) {
    const map = new Map<string, string>()
    for (const o of copy.options) {
      const id = uid('o')
      map.set(o.id, id)
      ids?.set(`${item.id}\u0000${o.id}`, id)
      o.id = id
    }
    // only an option type's key names option ids; any other key is text and stays
    if (Array.isArray(copy.correct) && OPTION_TYPES.includes(copy.type)) {
      copy.correct = copy.correct.map((c) => map.get(c)).filter((c): c is string => !!c)
    }
  }
  if (Array.isArray(copy.rows)) for (const r of copy.rows) r.id = uid('r')
  return copy
}

/** Point a copied condition at the copies it was copied with: a question
 *  that depended on one beside it on the same page depends on that one's copy. */
function remapShowIf(s: ShowIf | undefined, ids: IdMap): void {
  if (!s) return
  for (const list of [s.all, s.any]) {
    if (!Array.isArray(list)) continue
    for (const c of list as Cond[]) {
      const q = ids.get(c.q)
      if (!q) continue
      if (typeof c.v === 'string') c.v = ids.get(`${c.q}\u0000${c.v}`) ?? c.v
      c.q = q
    }
  }
}

/** Where `id` sits in the form, as [page, index]. */
const locate = (doc: FormDoc, id: string): [Page, number] | null => {
  for (const p of doc.pages) {
    const i = p.items.findIndex((x) => x.id === id)
    if (i >= 0) return [p, i]
  }
  return null
}

/** `ids` in form order, unknown ids dropped. */
export function inFormOrder(doc: FormDoc, ids: Iterable<string>): string[] {
  const want = new Set(ids)
  return allItems(doc).filter((i) => want.has(i.id)).map((i) => i.id)
}

/**
 * A copy of a page, its items under fresh ids, put right after it. A
 * condition among the copied items that named another copied item names that
 * item's copy. Null when the form has no room for it.
 */
export function duplicatePage(doc: FormDoc, pageId: string): Page | null {
  const at = doc.pages.findIndex((p) => p.id === pageId)
  if (at < 0 || doc.pages.length >= MAX_PAGES) return null
  const page = doc.pages[at]
  if (allItems(doc).length + page.items.length > MAX_ITEMS) return null
  const ids: IdMap = new Map()
  const copy = JSON.parse(JSON.stringify({ ...page, items: [] })) as Page
  copy.id = uid('p')
  copy.items = page.items.map((i) => duplicate(i, ids))
  for (const i of copy.items) remapShowIf(i.showIf, ids)
  doc.pages.splice(at + 1, 0, copy)
  return copy
}

/** Required on or off for every question among `ids` (a text block takes no
 *  answer, and an item of a type this version does not know is kept as it
 *  is, so both are left alone). Returns how many changed. */
export function setRequired(doc: FormDoc, ids: Iterable<string>, on: boolean): number {
  const want = new Set(ids)
  let n = 0
  for (const i of allItems(doc)) {
    if (!want.has(i.id) || i.type === 'note' || !(ITEM_TYPES as readonly string[]).includes(i.type)) continue
    if (on && i.required !== true) { i.required = true; n++ } else if (!on && i.required) { delete i.required; n++ }
  }
  return n
}

/** Move `ids`, in form order, to the end of `pageId`. Returns how many moved. */
export function moveToPage(doc: FormDoc, ids: Iterable<string>, pageId: string): number {
  const to = doc.pages.find((p) => p.id === pageId)
  if (!to) return 0
  const order = inFormOrder(doc, ids)
  const moving: Item[] = []
  for (const id of order) {
    const at = locate(doc, id)
    if (!at) continue
    moving.push(at[0].items.splice(at[1], 1)[0])
  }
  to.items.push(...moving)
  return moving.length
}

/** A copy of each of `ids` right after the last of them, in form order;
 *  conditions among them follow their copies. Returns the copies, or none when
 *  the form has no room for all of them. */
export function duplicateItems(doc: FormDoc, ids: Iterable<string>): Item[] {
  const order = inFormOrder(doc, ids)
  if (!order.length || allItems(doc).length + order.length > MAX_ITEMS) return []
  const map: IdMap = new Map()
  const copies = order.map((id) => {
    const [page, i] = locate(doc, id)!
    return duplicate(page.items[i], map)
  })
  for (const c of copies) remapShowIf(c.showIf, map)
  const [page, i] = locate(doc, order[order.length - 1])!
  page.items.splice(i + 1, 0, ...copies)
  return copies
}

/** Remove `ids`. Returns how many went. */
export function deleteItems(doc: FormDoc, ids: Iterable<string>): number {
  const want = new Set(ids)
  let n = 0
  for (const p of doc.pages) {
    const before = p.items.length
    p.items = p.items.filter((i) => !want.has(i.id))
    n += before - p.items.length
  }
  return n
}

/** Items made from a parsed outline, under fresh ids. */
export function itemsFromOutline(o: Outline): Item[] {
  return o.questions.map((q) => {
    const item = newItem(q.type)
    item.label = q.label
    if (q.required) item.required = true
    if (q.options) item.options = q.options.map((label) => ({ id: uid('o'), label }))
    return item
  })
}

/**
 * Pasted lines into option `at` of `list`. The option pasted into takes the
 * first line when it held nothing of the author's (empty, or still its
 * default name); the rest become options after it. The untouched default
 * options after it go, so pasting five lines into a fresh question leaves five
 * options and not seven; one a condition still names (`keep`) stays. Never
 * past MAX_OPTIONS. Returns the ids of the options the lines landed in.
 */
export function pasteOptions(list: Option[], at: number, lines: string[], isDefault: (label: string, index: number) => boolean,
  keep: (id: string) => boolean, prefix: 'o' | 'r'): string[] {
  if (at < 0 || at >= list.length || !lines.length) return []
  const landed: string[] = []
  let rest = lines
  if (!list[at].label.trim() || isDefault(list[at].label, at)) {
    list[at].label = rest[0]
    landed.push(list[at].id)
    rest = rest.slice(1)
  }
  // the untouched defaults after it, from the end, so indexes hold
  for (let i = list.length - 1; i > at; i--) {
    if (isDefault(list[i].label, i) && !keep(list[i].id)) list.splice(i, 1)
  }
  const room = Math.max(0, MAX_OPTIONS - list.length)
  const made = rest.slice(0, room).map((label) => ({ id: uid(prefix), label }))
  list.splice(at + 1, 0, ...made)
  return [...landed, ...made.map((o) => o.id)]
}
