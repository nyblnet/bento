// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PLACE THAT GOES WITH WORDS OF MINE IN IT, deleted by somebody who may not have seen them. No DOM.
//
// The deletion stands, and whoever wrote there is told, with the words; the app offers to bring the place back as it was. (Which file
// does what: ownwords.ts. Which words may not have been seen: unseen.ts.) The session asks just before what deletes something is
// taken in (`before`), and after it (`after`). An app that wants this says how: WordsHost.gone.
import type { Since } from './unseen.ts'
import { times } from './wordsin.ts'

type Item = Record<string, unknown>
/** Something this person wrote, as it is stored: under which key; none: letters of the text. */
export interface Said { k?: string; v: string }
/** What the app says about its places. */
export interface GoneHost {
  /** how it reads: what they wrote there, or all it has (null: they put it in as a whole) */
  text(item: Item, wrote: Said[] | null): string[]
  /** all texts of the document, as they read */
  all(): string[]
  /** where it stands, for the app itself to find that place again */
  where(node: string): unknown
}
export interface GonePart {
  node: string; item: Item; where: unknown
  /** what of mine was in it, as it reads */
  words: string[]
  /** …how often each stood in the document before: there as often again, wherever, and nothing is lost */
  need: number[]
  wrote: Said[] | null
}
/** One that went: as it was, where it stood. `parts`: the places in it with words of mine, itself or what it had: it may come back without one. */
export interface GonePlace { node: string; item: Item; where: unknown; words: string[]; parts: GonePart[]; /** may have been written in another browser */ other?: true }
/** The document, as the session has it. */
export interface GoneView {
  item(node: string): Item | undefined
  wrote(list: readonly Since[]): Map<string, Said[] | null>
  /** did this person delete it themselves, in this window or an earlier one? */
  mine(node: string): boolean
}

const outer = (node: string): string => node.slice(0, Math.max(0, node.indexOf('\u001f')))

export class GoneWords {
  private readonly host: GoneHost
  private readonly view: GoneView
  private held = new Map<string, { item: Item; where: unknown; wrote: Said[] | null | undefined }>()
  private texts: string[] = []
  constructor(host: GoneHost, view: GoneView) { this.host = host; this.view = view }

  before(list: readonly Since[]): void {
    this.held.clear()
    // as it is now: what arrives with the deletion may write in it first
    const now = (node: string): Item | undefined => { const x = this.view.item(node); return x && JSON.parse(JSON.stringify(x)) as Item }
    for (const [node, wrote] of this.view.wrote(list)) {
      const item = now(node), up = outer(node)
      if (!item || (up && !this.view.item(up))) continue
      this.held.set(node, { item, where: this.host.where(node), wrote })
      // (its slide or its page may go as a whole)
      if (up && !this.held.has(up)) { const all = now(up); if (all) this.held.set(up, { item: all, where: this.host.where(up), wrote: undefined }) }
    }
    this.texts = this.held.size ? this.host.all() : []
  }
  after(): GonePlace[] {
    const out = new Map<string, GonePlace>()
    for (const [node, h] of this.held) {
      const up = outer(node), whole = up && !this.view.item(up) ? up : node // (what stood on a slide that is gone may be kept by the engine)
      if ((whole === node && this.view.item(node)) || this.view.mine(whole)) continue
      const w = this.held.get(whole)!, words = h.wrote === undefined ? [] : this.host.text(h.item, h.wrote)
      if (!words.length) continue
      const g = out.get(whole) ?? { node: whole, item: w.item, where: w.where, words: [], parts: [] }
      g.parts.push({ node, item: h.item, where: h.where, words, need: words.map((x) => Math.max(1, times(x, this.texts))), wrote: h.wrote! })
      g.words.push(...words.filter((x) => !g.words.includes(x)))
      out.set(whole, g)
    }
    this.held.clear(); this.texts = []
    return [...out.values()]
  }
}
/** Those of its places whose words are not all there again. `texts`: the document's, as they read now. */
export const stillGone = (g: GonePlace, texts: readonly string[]): GonePart[] => g.parts.filter((p) => p.words.some((w, i) => times(w, texts) < p.need[i]))
