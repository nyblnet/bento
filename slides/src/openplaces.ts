// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PLACE SOMEBODY HAS OPEN FOR TYPING, while the others go on writing. No DOM.
//
// A text box, a cell, a field of the panel holds its text from the moment it is opened until it is left. What others did to that
// place meanwhile is not in it. So leaving it says what was typed, not what the place says now: `mergeHeld` makes that one change in
// what stands. Where both replaced one small thing, theirs stands and this person is told; where the place is gone, they are told
// with the words, and can have it back (`leftOut`, editor/wordsbar.ts). (scripts/test-slides-open-places.ts)
import { nameGrid, namesOf, packNames, type Grid } from '../../kernel/src/gridwords.ts'
import type { GonePart, GonePlace, Said } from '../../kernel/src/gonewords.ts'
import type { LostWords, PlaceNow } from '../../kernel/src/ownwords.ts'
import { tokenize } from '../../kernel/src/sync/crdt.ts'
import { wordsOf } from '../../kernel/src/unseen.ts'
import { holds, matchTokens, rebaseText, times } from '../../kernel/src/wordsin.ts'
import type { BentoDoc, Slide } from './model'
import { asText, deckTexts, whereIn } from './ownplaces'

type Rec = Record<string, unknown>
const SEP = '\u001f', copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const kept = (a: readonly string[], b: string): number => matchTokens(a, tokenize(b)).reduce((n, at) => n + Number(at >= 0), 0)
/** (of two numbers made of one, both with more digits, no third may come) */
const number = (v: string): boolean => /^[\s\p{Sc}]*[-+]?[\d.,\s]*\d[\s%\p{Sc}]*$/u.test(v)
const writtenOn = (was: string, now: string): boolean => (was.length > 2 && (now.startsWith(was) || now.endsWith(was))) || holds(was, now)
/**
 * `opened` became `typed` here and `now` elsewhere: the text with both changes. null: both put something else in its place. `sep`: a
 * longer text, of which nothing goes: where hardly anything of it is left, what was typed stands after the new one, with this between them.
 */
export function mergeHeld(opened: string, typed: string, now: string, sep?: string): string | null {
  if (typed === opened || typed === now) return now
  if (now === opened) return typed
  const o = tokenize(opened), left = kept(o, now)
  if (sep !== undefined) return left * 2 > o.length ? rebaseText(opened, typed, now) : [now, ...typedIn(opened, typed)].map((x) => x.trim()).filter(Boolean).join(sep)
  if (!opened || number(opened) || number(now) || number(typed)) return typed && now ? null : typed || now
  return writtenOn(opened, now) || (writtenOn(opened, typed) && o.length > 8 && left * 2 > o.length) ? rebaseText(opened, typed, now) : null
}
/** The same for JSON, key by key. Where both changed one value theirs stands, and `lost` gets it. */
export function mergeJson(opened: unknown, typed: unknown, now: unknown, lost: Array<{ path: Array<string | number>; mine: unknown }>, path: Array<string | number> = []): unknown {
  const J = JSON.stringify, obj = (v: unknown): v is Rec => !!v && typeof v === 'object'
  if (J(typed) === J(opened) || J(typed) === J(now)) return now
  if (J(now) === J(opened)) return typed
  // (series, slices: by what they are called, whatever was put in between)
  const names = (v: unknown): string[] | undefined => { const l = Array.isArray(v) ? v.map((x) => (obj(x) ? x.name : undefined)) : []; return l.length && l.every((x) => typeof x === 'string') && new Set(l).size === l.length ? l as string[] : undefined }
  if (Array.isArray(opened) && Array.isArray(typed) && Array.isArray(now) && opened.length === typed.length && opened.length !== now.length) {
    const a = names(opened), b = names(now)
    if (a && b && a.every((x, i) => b.includes(x) || J(typed[i]) === J(opened[i]))) return now.map((x, k) => { const i = a.indexOf(b[k]); return i < 0 ? x : mergeJson(opened[i], typed[i], x, lost, [...path, k]) })
  }
  if (obj(opened) && obj(typed) && obj(now) && [opened, typed, now].every((v) => Array.isArray(v) === Array.isArray(now)) && (!Array.isArray(now) || [opened, typed].every((v) => v.length === now.length))) {
    const out = (Array.isArray(now) ? [] : {}) as Rec
    for (const k of new Set([...Object.keys(now), ...Object.keys(typed)])) { const v = mergeJson(opened[k], typed[k], now[k], lost, [...path, Array.isArray(now) ? +k : k]); if (v !== undefined) out[k] = v }
    return out
  }
  lost.push({ path, mine: typed })
  return now
}
/** The caret at `at` in `was`, where the text is `now`. */
export function caretIn(was: string, now: string, at: number): number {
  const a = tokenize(was), b = tokenize(now), to = matchTokens(a, b), start = (l: readonly string[], n: number): number => l.slice(0, n).reduce((m, x) => m + x.length, 0)
  for (let i = 0, from = 0, last = 0; ; i++) {
    if (from >= at || i === a.length) return last
    from += a[i].length
    if (to[i] >= 0) last = start(b, to[i] + 1)
  }
}
/** What was typed, place by place. */
export function typedIn(opened: string, typed: string): string[] {
  const t = tokenize(typed), from = new Set<number>()
  for (const j of matchTokens(tokenize(opened), t)) if (j >= 0) from.add(j)
  return wordsOf(t.map((x, i) => ({ t: x, mine: !from.has(i) })))
}

/** A place as it was when it was last there. */
export interface Open { node: string; slide: Slide; at: unknown; on?: unknown }
export function openAt(doc: BentoDoc, slide: string, el?: string): Open | undefined {
  const s = doc.slides.find((x) => x.id === slide), node = el ? `${slide}${SEP}${el}` : slide
  return s && (!el || s.elements.some((e) => e.id === el)) ? { node, slide: copy(s), at: whereIn(doc, slide), ...(el && { on: whereIn(doc, node) }) } : undefined
}
/** It is gone, with what was typed in it: as it was, with that (`put`), for the notice. */
export function leftOut(doc: BentoDoc, o: Open, wrote: Said[], put: (item: Rec) => void): Array<GonePlace & { typed: true }> {
  const words = wrote.flatMap((w) => asText(w.k, w.v)), el = o.node.split(SEP)[1]
  if (!words.length) return []
  const slide = copy(o.slide), item = (el ? slide.elements.find((e) => e.id === el) : slide) as unknown as Rec | undefined, all = deckTexts(doc)
  if (!item) return []
  put(item)
  const there = doc.slides.some((s) => s.id === slide.id && (!el || s.elements.some((e) => e.id === el))) // (a row of it is gone, or what it was)
  const part: GonePart = { node: o.node, item, where: { ...(el ? o.on : o.at) as object, ...(there && { there }) }, words, need: words.map((w) => times(w, all) + 1), wrote }
  return [el && !doc.slides.some((s) => s.id === slide.id) ? { node: slide.id, item: slide as unknown as Rec, where: o.at, words, parts: [part], typed: true } : { ...part, parts: [part], typed: true }]
}

/** Typed in a place that says something else by now, and theirs stands: told as two who wrote at once (ownwords.ts). */
export interface HeldWords extends LostWords { now(): string | undefined; back(): void }
export const isHeld = (l: LostWords): l is HeldWords => 'back' in l
export const heldNow = (l: HeldWords): PlaceNow | undefined => { const says = l.now(); return says === undefined ? undefined : { says, own: false } }

/** The rows and columns of a table that is open, by name: which is which, whatever the others put in, take out or move. */
export class OpenTable {
  private grid: Grid
  private names: { r: string[]; c: string[] }
  constructor(grid: Grid, nm: string[] | undefined) { this.grid = grid; this.names = namesOf(grid, nm) }
  /** It says this now; `nm`: the names that came with it, if it said any. */
  is(grid: Grid, nm: string[] | undefined): void {
    if (JSON.stringify(grid) === JSON.stringify(this.grid)) return
    const said = namesOf(grid, nm), known = said.given && said.r.some((x) => this.names.r.includes(x)) && said.c.some((x) => this.names.c.includes(x))
    this.names = known ? said : namesOf(grid, nameGrid(this.grid, packNames(this.names), grid, [], ''))
    this.grid = grid
  }
  at(r: number, c: number): [row: string, column: string] { return [this.names.r[r], this.names.c[c]] }
  find([r, c]: [row: string, column: string]): { r: number; c: number } | undefined {
    const at = { r: this.names.r.indexOf(r), c: this.names.c.indexOf(c) }
    return at.r >= 0 && at.c >= 0 ? at : undefined
  }
}

