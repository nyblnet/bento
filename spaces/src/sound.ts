// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A DAMAGED VALUE COSTS THAT VALUE, NEVER THE SPACE. One line whose text was no
// text, or one comment with a number for its answers, kept the whole file from
// opening. What such a place must be is said here, once; what is something else
// is left out when the file is read, that value alone, and named (`Left`).
//
// Only places more than themselves hang on: scripts/test-spaces-values-browser.mjs
// `--damaged` puts other things in every place and says which. A word this build
// does not know (a type, a layout of a later one) is no damage and stays. A file
// of a later version is read the same way, and never written over (main.ts).

import { t } from './i18n.ts'

/** What was left out: where, and what it was, as text. */
export interface Left { at: string; was: string }

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** text: a string (a number is one, written out). records: a list of objects; others in it go.
 *  kept: as records, but one that is none leaves an empty one, and its place. list: any list. */
type Must = 'text' | 'list' | 'records' | 'kept'
/** `*`: every entry of a list, or every key of an object. Outer places first. */
const RULES: ReadonlyArray<readonly [string, Must]> = [
  ['title', 'text'], ['fonts', 'records'], ['assets.*', 'text'], ['footnotes.*', 'text'],
  ['fields', 'records'], ['fields.*.options', 'records'], ['fields.*.options.*.label', 'text'],
  ['types.*.fields', 'list'],
  ['templates', 'records'], ['templates.*.icon', 'text'], ['templates.*.blocks', 'records'], ['templates.*.blocks.*.html', 'text'],
  ['pages', 'kept'], ['pages.*.title', 'text'], ['pages.*.icon', 'text'], ['pages.*.blocks', 'kept'], ['pages.*.blocks.*.html', 'text'],
  ['pages.*.comments', 'records'], ['pages.*.comments.*.replies', 'records'],
  ['pages.*.blocks.*.comments', 'records'], ['pages.*.blocks.*.comments.*.replies', 'records'],
]
const PATHS = RULES.map(([p, must]) => [p.split('.'), must] as const)

const said = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? ''
  return s.length > 40 ? `${s.slice(0, 40)}…` : s
}

/** The document (parsed, and nobody else's: it is changed) without what cannot be what it says; and what that was. */
export function makeSound(doc: Rec): Left[] {
  const left: Left[] = []
  const out = (o: Rec, k: string, at: string[]): void => { left.push({ at: [...at, k].join('.'), was: said(o[k]) }) }
  const check = (o: Rec, k: string, must: Must, at: string[]): void => {
    const v = o[k]
    if (v === undefined) return
    if (v === null) { delete o[k]; return } // nothing there, said another way
    if (must === 'text') {
      if (typeof v === 'string') return
      if (typeof v === 'number') { o[k] = String(v); return } // nothing is lost by it
    } else if (Array.isArray(v)) {
      if (must === 'list' || v.every(isRec)) return
      v.forEach((x, i) => { if (!isRec(x)) out(v as unknown as Rec, String(i), [...at, k]) })
      o[k] = must === 'kept' ? v.map((x) => (isRec(x) ? x : {})) : v.filter(isRec)
      return
    }
    out(o, k, at)
    delete o[k]
  }
  const walk = (x: unknown, path: readonly string[], i: number, must: Must, at: string[]): void => {
    if (typeof x !== 'object' || x === null) return
    const o = x as Rec
    if (i === path.length - 1 && path[i] !== '*') { check(o, path[i], must, at); return }
    for (const k of path[i] === '*' ? Object.keys(o) : [path[i]]) {
      if (i === path.length - 1) check(o, k, must, at)
      else walk(o[k], path, i + 1, must, [...at, k])
    }
  }
  for (const [path, must] of PATHS) if (path[0] in doc) walk(doc, path, 0, must, [])
  return left
}

/** For content that comes into an open space: how much did not. */
export const leftSaid = (left: readonly Left[]): string =>
  t('{n} damaged value(s) did not come along: {what}', { n: left.length, what: left.slice(0, 5).map((l) => l.at).join(', ') + (left.length > 5 ? ' …' : '') })
