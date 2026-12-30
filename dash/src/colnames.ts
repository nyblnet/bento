// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT A FORMULA CALLS A COLUMN, and a dataset.
//
// A formula says `Price` or `Sales[Price]`, and what it means is one column of one dataset. Whatever
// reads such a word asks here, and whatever writes one: so a word that is written is the column it was
// written for, also when two have the same name, or one is called like the id of another.

import { isNameLike, mapAll } from './a1.ts'
import { bindingSpans } from './xlfn.ts'

/** Of two columns with one name the first is meant by it; the next is `Total2`, as Excel would call it. */
export function formulaNames(cols: ReadonlyArray<{ name: string }>): string[] {
  const low = cols.map((c) => String(c.name).trim().toLowerCase()), first = new Map<string, number>()
  low.forEach((n, i) => { if (!first.has(n)) first.set(n, i) })
  if (first.size === cols.length) return cols.map((c) => String(c.name).trim())
  const taken = new Set(first.keys())
  return cols.map((c, i) => {
    const name = String(c.name).trim()
    if (first.get(low[i]) === i) return name
    let k = 2
    while (taken.has(`${low[i]}${k}`)) k++
    taken.add(`${low[i]}${k}`)
    return `${name}${k}`
  })
}

/** Which column a word means, by its place, or undefined: by name, and else by id; and by `#id`, which
 *  is said where the id is the name of another. */
export function columnWords(cols: ReadonlyArray<{ id: string; name: string }>): Map<string, number> {
  const at = new Map<string, number>()
  formulaNames(cols).forEach((n, i) => { if (n) at.set(n.toLowerCase(), i) })
  cols.forEach((c, i) => { const k = String(c.id).toLowerCase(); if (!at.has(k)) at.set(k, i) })
  cols.forEach((c, i) => { let k = `#${String(c.id).toLowerCase()}`; while (at.has(k)) k = `#${k}`; at.set(k, i) })
  return at
}

/** (they read as something else) */
const NOT_BARE = /^(?:true|false)$/i
/** The word for column `id` in a formula of its own dataset: its name, or what else means it there and nothing
 *  else does. `busy`: words that mean something else in that formula. */
export function columnWord(id: string, cols: { at(word: string): string | undefined; name(id: string): string | undefined }, busy?: ReadonlySet<string>): string {
  const n = (cols.name(id) ?? '').trim()
  if (n && !n.includes(']') && !n.includes('[') && !NOT_BARE.test(n) && !busy?.has(n.toLowerCase())) return isNameLike(n) ? n : `[${n}]`
  let w = id
  for (let k = 0; k < 99 && (NOT_BARE.test(w) || busy?.has(w.toLowerCase()) || cols.at(w) !== id); k++) w = `#${w}`
  return `[${w}]`
}
/** …and between the brackets of `Sales[…]`: with a `'` before what Excel puts one before. After an `@` a name
 *  that is not one word has brackets of its own. */
export function columnInTable(id: string, cols: { at(word: string): string | undefined; name(id: string): string | undefined }, where: '' | '@' | '['): string {
  const n = cols.name(id)?.trim() || columnWord(id, cols).slice(1, -1), text = n.replace(/['[\]#@]/g, "'$&")
  return where === '@' && !/^[\p{L}\p{N}_.]+$/u.test(n) ? `[${text}]` : text
}
/** The word for a dataset before `[…]`: quoted, as a sheet is, when it is not one word. */
export const tableWord = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`)

/** A formula in one cell of a dataset, with `to(place)` for each word that means a column of it (all of the column).
 *  What LET calls something is no column. */
export function ownColumns(src: string, cols: ReadonlyArray<{ id: string; name: string }>, to: (at: number, text: string) => string): string {
  const words = columnWords(cols), bound = bindingSpans(src)
  return mapAll(src, { ref: (u) => u.text, err: (e) => e, struct: (_t, _s, text) => text, word: (w, text, at) => {
    const k = w.toLowerCase(), c = words.get(k)
    return c === undefined || /^(?:true|false)$/.test(k) || bound.some((b) => b.name === k && b.from <= at && at < b.to) ? text : to(c, text)
  } })
}
