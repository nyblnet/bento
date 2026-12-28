// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The shape library's FORMAT: what a drawing keeps under `doc.library`, and
// how it is cleaned when a file, a paste or this browser's storage hands one
// over. (library.ts has the actions, libpanel.ts the panel.)
//
//   "library": {
//     "<id>": { "name": "Approval step", "created": "2026-12-21T…", "items": [ … ] }
//   }
//
// - A doc-level key, ADDITIVE: an older build keeps it as an unknown key and
//   never shows it. It is content, like the pages: it travels with the file,
//   is replaced by Replace from JSON and is never part of the file's identity.
// - An entry's `items` are page items (model.ts), normalised so the top left
//   of what they draw is (0, 0). Connectors among them are glued to each
//   other; an end glued to anything not in the entry is a free point.
// - ENTRIES ARE HOSTILE. They are read by the very loop that reads a page
//   (model.ts parseDoc, through `cleanItems`), so every rule a page item obeys
//   holds here, today's and any a later build adds to that loop. On top of it:
//   bounded counts, a plain-text name, a key that cannot reach a prototype.
//   Repairs are deterministic and reported, as parseDoc's are.
//
// "My library" (the reader's own, kept in this browser) has the same shape
// and goes through the same cleaning: on file:// every local file shares one
// origin, so what is in storage may have been written by any of them.
//
// Type-only imports from model.ts: model.ts imports THIS file, and a value
// import back would be a cycle.

import type { Item } from './model.ts'

export interface LibEntry {
  /** plain text; never markup */
  name: string
  items: Item[]
  /** ISO time it was added; orders the panel */
  created?: string
  [extra: string]: unknown
}

export type Library = Record<string, LibEntry>

/** Entries one library keeps. */
export const LIB_ENTRIES = 500
/** Items one entry may hold. */
export const LIB_ITEMS = 2000
/** Items a whole library may hold. */
export const LIB_TOTAL = 20000
/** Characters of a name. */
export const LIB_NAME = 120

/** An entry's key: letters and digits first, so never `__proto__`. */
const KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** A name as the panel shows and stores it: one line of plain text, at most
 *  LIB_NAME characters (whole characters, never half a pair). */
export function cleanName(v: unknown): string {
  if (typeof v !== 'string') return ''
  const one = v.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
  const chars = Array.from(one)
  return chars.length > LIB_NAME ? chars.slice(0, LIB_NAME).join('').trim() : one
}

/** Clean a list of items exactly as a page's are (model.ts cleanItemList). */
export type CleanItems = (items: unknown[]) => { items: Item[]; repaired: string[] }

/** Make the free points of every end glued to an item the list does not hold.
 *  True if one was. */
export function unglueOutside(items: Item[]): boolean {
  const ids = new Set(items.map((s) => s.id))
  let changed = false
  for (const it of items) {
    if (it.kind !== 'edge') continue
    const e = it as Item & { from: { el?: string; x?: number; y?: number }; to: { el?: string; x?: number; y?: number } }
    for (const k of ['from', 'to'] as const) {
      const end = e[k]
      if (end.el && (!ids.has(end.el) || end.el === it.id)) {
        e[k] = { x: end.x ?? 0, y: end.y ?? 0 }
        changed = true
      }
    }
  }
  return changed
}

/**
 * A library read from somewhere: cleaned, or undefined when there is none.
 * `raw` is not trusted in any way; what is wrong with it is said in
 * `repaired`. Entries past a limit are dropped whole, never cut short.
 */
export function cleanLibrary(raw: unknown, repaired: string[], cleanItems: CleanItems): Library | undefined {
  if (raw === undefined) return undefined
  if (!isObj(raw)) { repaired.push('the library was not an object and was dropped'); return undefined }
  const out: Library = {}
  let total = 0
  let kept = 0
  let i = -1
  for (const [key, v] of Object.entries(raw)) {
    i++
    const where = `library entry ${i}`
    if (kept >= LIB_ENTRIES) { repaired.push(`library entries past ${LIB_ENTRIES} were dropped`); break }
    if (!isObj(v)) { repaired.push(`${where} was not an object and was dropped`); continue }
    const e = v as LibEntry
    if (!Array.isArray(e.items) || !e.items.length) { repaired.push(`${where} had no items and was dropped`); continue }
    if (e.items.length > LIB_ITEMS || total + e.items.length > LIB_TOTAL) { repaired.push(`${where} was too large and was dropped`); continue }
    const got = cleanItems(e.items)
    if (!got.items.length) { repaired.push(`${where} had no readable items and was dropped`); continue }
    for (const r of got.repaired) repaired.push(`${where}: ${r}`)
    e.items = got.items
    if (unglueOutside(e.items)) repaired.push(`${where}: a connector glued outside it`)
    const name = cleanName(e.name)
    if (name !== e.name) { e.name = name; repaired.push(`${where} name`) }
    if (e.created !== undefined && !(typeof e.created === 'string' && e.created.length <= 40)) { delete e.created; repaired.push(`${where} created`) }
    let id = KEY.test(key) && !Object.hasOwn(out, key) ? key : ''
    if (!id) {
      id = `lib-r${i}`
      while (Object.hasOwn(out, id) || Object.hasOwn(raw, id)) id += 'x'
      repaired.push(`${where} id`)
    }
    out[id] = e
    total += e.items.length
    kept++
  }
  return out
}

/** Items in an entry, counted the way the limits count them. */
export const libItems = (lib: Library | undefined): number =>
  lib ? Object.values(lib).reduce((n, e) => n + e.items.length, 0) : 0
