// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT A FORMULA CALLS A COLUMN, and a dataset.
//
// A formula says `Price` or `Sales[Price]`, and what it means is one column of one dataset. Whatever
// reads such a word asks here, and whatever writes one: so a word that is written is the column it was
// written for, also when two have the same name, or one is called like the id of another.

import { isNameLike } from './a1.ts'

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

/** Which column a word means, by its place, or undefined: by name, and else by id. */
export function columnWords(cols: ReadonlyArray<{ id: string; name: string }>): Map<string, number> {
  const at = new Map<string, number>()
  formulaNames(cols).forEach((n, i) => { if (n) at.set(n.toLowerCase(), i) })
  cols.forEach((c, i) => { const k = String(c.id).toLowerCase(); if (!at.has(k)) at.set(k, i) })
  return at
}

/** (they read as something else: a value, or the column a rule is on) */
const NOT_BARE = /^(?:true|false|value)$/i
/** The word for a column in a formula of its own dataset. `busy`: words that mean something else there. */
export function columnWord(name: string, id: string, busy?: ReadonlySet<string>): string {
  const n = name.trim()
  if (!n || n.includes(']') || n.includes('[') || NOT_BARE.test(n) || busy?.has(n.toLowerCase())) return `[${id}]`
  return isNameLike(n) ? n : `[${n}]`
}
/** …and between the brackets of `Sales[…]`: with a `'` before what Excel puts one before. After an `@` a name
 *  that is not one word has brackets of its own. */
export function columnInTable(name: string, id: string, where: '' | '@' | '['): string {
  const n = name.trim() || id, text = n.replace(/['[\]#@]/g, "'$&")
  return where === '@' && !/^[\p{L}\p{N}_.]+$/u.test(n) ? `[${text}]` : text
}
/** The word for a dataset before `[…]`: quoted, as a sheet is, when it is not one word. */
export const tableWord = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`)
