// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHERE A DECK HOLDS WORDS IN A VALUE THAT TRAVELS WHOLE. No DOM.
//
// The text of a text box merges letter by letter. These do not: of two written apart one stands. kernel/src/ownwords.ts keeps what
// this copy's own person wrote in them; here is how each is made of places, and how it is written. (scripts/test-slides-ownwords.ts)
import { GridWatch, nameGrid, namesOf } from '../../kernel/src/gridwords.ts'
import { byId, NamedWatch, single, type Parts, type WordsHost } from '../../kernel/src/ownwords.ts'
import { stillGone, type GonePart, type GonePlace } from '../../kernel/src/gonewords.ts'
import { DOC_NODE } from '../../kernel/src/sync/crdt.ts'
import { rebaseText, times } from '../../kernel/src/wordsin.ts'
import type { Missing } from '../../kernel/src/ownletters.ts'
import { plain, wordsOf } from '../../kernel/src/unseen.ts'
import { adoptComponents } from './components'
import { defaultCode, defaultTable, defaultText } from './model'
import type { BentoDoc, Slide, SlideElement, TableCell, TableElement, TableRow } from './model'

type Rec = Record<string, unknown>
const SEP = '\u001f'
/** by who has the value: the deck, a slide, something on it */
const PLACES: Record<'deck' | 'slide' | 'element', Record<string, Parts>> = {
  deck: { title: single },
  slide: { notes: single, name: single, section: single, comments: byId('replies', ['resolved']) },
  // a chart is one value, its numbers and its look together: cell by cell is for later
  element: { content: single, alt: single, name: single, option: { ...single, says: (v) => asText('option', v ?? '').join('\n') } },
}
export const grid = (rows: unknown): string[][] => ((rows ?? []) as TableRow[]).map((r) => r.cells.map((c) => String(c?.html ?? '')))
/** a chart that a table feeds is written by every copy for itself */
const fed = (item: Rec, k: string): boolean => k === 'option' && !!item.source

export function placesOf(doc: () => BentoDoc): WordsHost {
  return {
    keys: new Set(['rows', ...Object.values(PLACES).flatMap((p) => Object.keys(p))]),
    said: new Set(['html', 'rows', 'content', 'alt', 'option', 'notes', 'comments', 'name', 'section']),
    watch(k, item, node) {
      if (k === 'rows') return item.type === 'table' ? (rows, r, names) => new GridWatch(grid(rows), r, names, { id: String(item.id), read: grid }) : undefined
      const parts = PLACES[node === DOC_NODE ? 'deck' : node.includes(SEP) ? 'element' : 'slide'][k]
      return parts && !fed(item, k) ? (value, r) => new NamedWatch(parts, value, r) : undefined
    },
    name: (k, item, before, had, after, gone) => (k === 'rows' && item.type === 'table' ? nameGrid(grid(before), had, grid(after), gone, String(item.id)) : undefined),
    rebase: rebaseText,
    put(k, item, value) {
      if (k === 'rows') putRows(item, value as string[][])
      else if (value === undefined) { if (k === 'title' || k === 'notes' || k === 'content') item[k] = ''; else delete item[k] } else item[k] = value
    },
    gone: {
      text: (item, wrote) => (wrote ? wrote.flatMap((w) => asText(w.k, w.v)) : textsOf(item).filter((x) => !untouched().has(x))),
      all: () => deckTexts(doc()),
      where: (node) => whereIn(doc(), node),
    },
  }
}

/** Where it stands: on which slide, and after what, the nearest first. */
export function whereIn(doc: BentoDoc, node: string): { slide: string; after: string[] } {
  const [s, e] = node.split(SEP), l: Array<{ id: string }> = e ? doc.slides.find((x) => x.id === s)?.elements ?? [] : doc.slides
  return { slide: s, after: l.slice(0, l.findIndex((x) => x.id === (e ?? s))).map((x) => x.id).reverse() }
}

/** The table says this now. A cell keeps its own look wherever its row and its column went; a new column has the width of one. */
function putRows(item: Rec, value: string[][]): void {
  const rows = item.rows as TableRow[], cols = (item.columns ?? []) as TableElement['columns'], was = grid(rows), to = namesOf(value, nameGrid(was, undefined, value, []))
  const at = (names: string[], n: number): number[] => names.map((x) => (/^\d+$/.test(x) && +x < n ? +x : -1)), r = at(to.r, rows.length), c = at(to.c, was[0]?.length ?? 0)
  item.rows = value.map((l, i) => ({ ...rows[r[i]], cells: l.map((html, k): TableCell => ({ ...rows[r[i]]?.cells[c[k]], html })) }))
  if (cols.length !== (value[0]?.length ?? 0)) item.columns = c.map((k) => cols[k] ?? { w: 1 })
}

const flat = (s: string): string => s.replace(/\s+/g, ' ').trim(), some = (l: string[]): string[] => l.filter(Boolean)
/** What a new text box or a new table says before anybody has written in it. */
let fresh: Set<string> | undefined
const untouched = (): Set<string> => (fresh ??= new Set([defaultText(), defaultCode(), defaultTable()].flatMap(textsOf)))
/** A chart: its title, what its axes are called and what is on them, then each series with its numbers. How it looks is not said, as with a table. */
function chartTexts(o: unknown): string[] {
  const { title, xAxis, yAxis, series } = (o ?? {}) as Record<string, unknown>, list = (v: unknown): Rec[] => (Array.isArray(v) ? v : [v]).filter((x): x is Rec => !!x && typeof x === 'object')
  const one = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v) ? [(v as Rec).name, one((v as Rec).value)].filter((x) => x !== undefined && x !== '').join(' ') : Array.isArray(v) ? v.join('/') : String(v ?? ''))
  const row = (v: unknown): string => (Array.isArray(v) ? some(v.map(one)).join(', ') : '')
  return some([...list(title).flatMap((x) => [x.text, x.subtext]).map((x) => String(x ?? '')), ...[...list(xAxis), ...list(yAxis)].flatMap((a) => [String(a.name ?? ''), row(a.data)]), ...list(series).map((x) => some([String(x.name ?? ''), row(x.data)]).join(': '))].map(flat))
}
/** One value of a slide or of what is on it, as it reads. */
const read = (k: string, v: unknown): string[] => (k === 'option' ? chartTexts(v) : typeof v !== 'string' ? textsOf(v) : k === 'html' ? some([plain(v)]) : TEXTS.has(k) ? some([flat(v)]) : [])
const TEXTS = new Set(['notes', 'content', 'text', 'alt', 'name', 'title', 'section'])
/** What somebody reads in it: the deck, a slide, something on it, or one value of it. */
export function textsOf(v: unknown): string[] {
  if (!v || typeof v !== 'object') return []
  return Array.isArray(v) ? v.flatMap(textsOf) : Object.entries(v).flatMap(([k, x]) => read(k, x))
}
/** What is in the deck. (The document has more: what the sync keeps, and the file.) */
export const deckTexts = (doc: BentoDoc): string[] => textsOf({ title: doc.title, slides: doc.slides })
/** …of a value as it is kept (ownwords.ts `single`, `byId`) under `k`; no key, or a cell: letters of a text. */
export function asText(k: string | undefined, v: string): string[] {
  if (!k || k === 'rows') return some([plain(v)])
  if (k !== 'comments' && v[0] !== '\0') return read(k, v)
  try { return read(k, JSON.parse(v.replace(/^\0/, ''))) } catch { return [] }
}

const nodeOf = (doc: BentoDoc, node: string): Slide | SlideElement | undefined => { const [s, e] = node.split(SEP), x = doc.slides.find((y) => y.id === s); return e ? x?.elements.find((y) => y.id === e) : x }
const html = (s: string): string => s.replace(/[&<>]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt' }[c]};`)
/** It is there, and lacks what they wrote: each goes where it was. What has no such place stands in a text box; a remark and speaker notes never do,
 *  as an audience does not see those. */
function sayAgain(doc: BentoDoc, p: GonePart): void {
  const n = nodeOf(doc, p.node) as unknown as Rec | undefined, slide = doc.slides.find((s) => s.id === p.node.split(SEP)[0])
  if (!n || !slide) return
  const loose: string[] = []
  for (const { k, v } of p.wrote ?? []) {
    const has = textsOf(n), lacks = asText(k, v).filter((x) => !times(x, has))
    if (!lacks.length) continue
    if (k === 'comments') { const c = JSON.parse(v) as { id?: string; text?: unknown }, l = (n.comments ?? []) as Array<{ id?: string }>; if (typeof c.text === 'string' && !l.some((x) => x.id === c.id)) n.comments = [...l, c] }
    else if (k === 'notes' || k === 'content') n[k] = n[k] ? `${n[k]}\n${v}` : v
    else if ((k === 'alt' || k === 'name') && !n[k]) n[k] = v
    else if (!k && n.type === 'text') n.html = some([String(n.html ?? ''), html(lacks.join(' '))]).join(' ')
    else loose.push(...lacks)
  }
  if (loose.length) slide.elements.push(defaultText({ html: html(loose.join(' ')) }))
}
/** Those of its places that are still not there, or not as they were: who finds the words where they stood misses nothing, however often the deck had them. */
export const missing = (doc: BentoDoc, g: GonePlace, all = deckTexts(doc)): GonePart[] => stillGone(g, all).filter((p) => {
  const n = (p.where as { there?: true }).there ? undefined : nodeOf(doc, p.node), has = n && textsOf(n)
  return !has || p.words.some((w) => !times(w, has))
})
export const isGone = (doc: BentoDoc, g: GonePlace): boolean => missing(doc, g).length > 0
/** In an order in which each finds what it belongs to: a slide before its states, a frame before what is in it. */
function inOrder<T extends { node: string; item: unknown }>(l: readonly T[]): T[] {
  const left = [...l], out: T[] = [], up = (x: T): string | undefined => { const [s, e] = x.node.split(SEP), i = x.item as { stateOf?: string; parentId?: string }; return e ? i.parentId && `${s}${SEP}${i.parentId}` : i.stateOf }
  while (left.length) { const i = left.findIndex((x) => !left.some((y) => y !== x && (y.node === up(x) || y.node === x.node.split(SEP)[0]))); out.push(...left.splice(Math.max(0, i), 1)) }
  return out
}
/** What was deleted stands where it stood, as it was; where the slide is back without it, on that; and what is back without the words has them again
 *  (`sayAgain`). `here`: the slide for a box whose own is gone as well. Called inside an edit. The slide of the first. */
export function bringBack(doc: BentoDoc, l: readonly GonePlace[], here?: string): string | undefined {
  let first: string | undefined
  for (const g of inOrder(l)) for (const p of (function* () { if (!nodeOf(doc, g.node)) yield g; yield* inOrder(missing(doc, g)) })()) {
    const { slide, after } = p.where as { slide: string; after: string[] }
    const put = <T extends { id: string }>(list: T[], x: T): void => { const n = after.map((id) => list.findIndex((y) => y.id === id)).find((i) => i >= 0) ?? -1; list.splice(n + 1, 0, x) }
    if (!nodeOf(doc, p.node)) {
      const x = JSON.parse(JSON.stringify(p.item)) as Slide & SlideElement, on = doc.slides.find((s) => s.id === slide) ?? doc.slides.find((s) => s.id === here)
      if (!p.node.includes(SEP)) {
        // (a state of a slide that is gone is a slide of its own)
        if (x.stateOf && !doc.slides.some((s) => s.id === x.stateOf)) delete x.stateOf
        adoptComponents(x.elements, doc) // (one main for each component: another copy may be that by now)
        put(doc.slides, x as Slide)
      } else if (on) {
        if (x.parentId && !on.elements.some((e) => e.id === x.parentId)) delete x.parentId
        adoptComponents([x], doc)
        put(on.elements, x as SlideElement)
      }
    }
    if ('wrote' in p) sayAgain(doc, p as GonePart)
    first ??= doc.slides.some((s) => s.id === slide) ? slide : here
  }
  return first
}
/** A text box that somebody put back without letters this person had typed in it: its words, as of one that went. */
export const lettersGone = (doc: BentoDoc, l: readonly Missing[], other: boolean): GonePlace[] => l.flatMap((m) => {
  const wrote = wordsOf(m.letters).map((v) => ({ v })), words = wrote.flatMap((w) => asText(undefined, w.v)), item = nodeOf(doc, m.node) as unknown as Rec | undefined
  if (!words.length || !item) return []
  const all = deckTexts(doc), one: GonePart = { node: m.node, item: JSON.parse(JSON.stringify(item)) as Rec, where: { slide: m.node.split(SEP)[0], after: [], there: true }, words, need: words.map((w) => times(w, all) + 1), wrote }
  return [{ ...one, parts: [one], ...(other && { other: true as const }) }]
})
