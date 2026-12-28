// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and replace across the deck. DOM-free, so scripts/test-slides-find.ts
// drives this exact code; the bar (editor/findbar.ts) is only the chrome.
//
// WHAT IS SEARCHED, in deck order: every slide (states and hidden slides too,
// never the layouts), then on each slide its elements in array order — a text
// box's html, a table's cells, a code block's content, a chart's own strings
// (title, axis categories, legend, series names, pie slice names) — then the
// slide's speaker notes, then its comments. Comments are found but never
// replaced: they are other people's words. The `html` an element of another
// type carries (a shape's hidden layer text) is not drawn, so it is not
// searched. A chart linked to a table takes its categories and series names
// from that table on every change, so those are skipped there: the table is
// the truth, and it is searched through its cells.
//
// RICH TEXT. A text box holds sanitized inline HTML. It is read as the text a
// person sees: tags vanish, entities decode, and a block tag (`<br>`, a
// paragraph, a list item) is a line break no match may cross. A match may run
// across inline tags (`Hel<b>lo</b>`); replacing it writes the new text where
// the match STARTS, so the first character's formatting wins (Word and
// PowerPoint do the same), and removes the rest. The replacement is escaped,
// so it can never make a tag. Bytes outside a match are never touched.
//
// PROTECTED. Field tokens (`{{page}}`, `{{date:M/D/YY}}`) and formulas
// (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`) are code, not prose: a blind "a" → "b"
// would break `\frac`. A match that touches one is dropped. Over-protecting is
// acceptable; under-protecting is not.

import type { BentoDoc, ChartElement, Slide, TableElement } from './model.ts'

export interface FindOpts { matchCase: boolean; wholeWord: boolean; regex: boolean }

export type FindField =
  | { kind: 'text'; slideId: string; elId: string }
  | { kind: 'cell'; slideId: string; elId: string; r: number; c: number }
  | { kind: 'code'; slideId: string; elId: string }
  | { kind: 'chart'; slideId: string; elId: string; path: Array<string | number> }
  | { kind: 'notes'; slideId: string }
  | { kind: 'comment'; slideId: string; commentId: string; replyId?: string; elId?: string }

export interface FindHit {
  field: FindField
  /** offsets in the field's searchable text (for notes: the textarea's value) */
  start: number
  end: number
  match: string
  /** nth kept match in this field */
  ord: number
  replaceable: boolean
}

export interface Match { start: number; end: number; match: string; m: RegExpExecArray }

/** the field-token pattern render.ts resolveFields uses (the rig cross-checks it) */
export const FIELD_RE = /\{\{\s*(page|pages|title|date|time|author|company|subject|event)(?::([^}]*))?\s*\}\}/gi

/** most hits the bar lists; past this it says "5000+" */
export const HIT_CAP = 5000

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The query as a RegExp, or null for an empty query or (error) an invalid pattern. */
export function compileQuery(q: string, o: FindOpts): { re: RegExp | null; error: boolean } {
  q = q.normalize('NFC')
  if (!q) return { re: null, error: false }
  // contentEditable leaves NBSPs in the html, so a typed space matches one
  let src = o.regex ? q : escRe(q).replace(/ /g, '[ \\u00a0]')
  if (o.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`
  try {
    // m: ^ and $ anchor at each line or paragraph, the separator no match crosses
    return { re: new RegExp(src, o.matchCase ? 'gmu' : 'gimu'), error: false }
  } catch {
    return { re: null, error: true }
  }
}

/** A replacement as it should read for one match: verbatim, or with $1, $<name>, $& and $$ in regex mode. */
export function expandReplacement(repl: string, m: RegExpExecArray, o: FindOpts): string {
  if (!o.regex) return repl
  return repl.replace(/\$(\$|&|<([^>]*)>|(\d{1,2}))/g, (all, what: string, name?: string, num?: string) => {
    if (what === '$') return '$'
    if (what === '&') return m[0]
    if (name !== undefined) return m.groups?.[name] ?? ''
    if (num !== undefined) {
      // $12 with only one group reads as $1 then "2", as String.replace does
      let n = Number(num)
      if (n >= m.length && num.length === 2) { n = Number(num[0]); return n > 0 && n < m.length ? (m[n] ?? '') + num[1] : all }
      return n > 0 && n < m.length ? (m[n] ?? '') : all
    }
    return all
  })
}

// --- the searchable text of an html string ----------------------------------

const BLOCK = /^<\/?(?:br|div|p|li|ul|ol|h[1-6])\b/i
const ENTITY = /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi
/** The named character references a deck realistically carries (typography,
 *  currency, Latin-1). Any other name the browser may still decode, so it is
 *  kept as ONE opaque character (OPAQUE) that no match may touch: it is never
 *  found as its letters and never split by a replace. */
const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', minus: '\u2212',
  lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201a', ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e',
  laquo: '\u00ab', raquo: '\u00bb', lsaquo: '\u2039', rsaquo: '\u203a', prime: '\u2032', Prime: '\u2033',
  bull: '\u2022', middot: '\u00b7', dagger: '\u2020', Dagger: '\u2021', permil: '\u2030',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', sect: '\u00a7', para: '\u00b6', deg: '\u00b0',
  euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', curren: '\u00a4',
  times: '\u00d7', divide: '\u00f7', plusmn: '\u00b1', frac12: '\u00bd', frac14: '\u00bc', frac34: '\u00be',
  sup1: '\u00b9', sup2: '\u00b2', sup3: '\u00b3', micro: '\u00b5', ordf: '\u00aa', ordm: '\u00ba',
  iexcl: '\u00a1', iquest: '\u00bf', shy: '\u00ad', not: '\u00ac', brvbar: '\u00a6', uml: '\u00a8', acute: '\u00b4', cedil: '\u00b8', macr: '\u00af',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f',
  larr: '\u2190', rarr: '\u2192', uarr: '\u2191', darr: '\u2193', harr: '\u2194', rArr: '\u21d2', lArr: '\u21d0', hArr: '\u21d4',
  le: '\u2264', ge: '\u2265', ne: '\u2260', asymp: '\u2248', infin: '\u221e', check: '\u2713', hearts: '\u2665', star: '\u2606',
  szlig: '\u00df',
}
// Latin-1 letters by their regular names: &Agrave; … &yuml;
{
  const marks: Array<[string, string, string]> = [
    ['grave', 'AEIOUaeiou', '\u00c0\u00c8\u00cc\u00d2\u00d9\u00e0\u00e8\u00ec\u00f2\u00f9'],
    ['acute', 'AEIOUYaeiouy', '\u00c1\u00c9\u00cd\u00d3\u00da\u00dd\u00e1\u00e9\u00ed\u00f3\u00fa\u00fd'],
    ['circ', 'AEIOUaeiou', '\u00c2\u00ca\u00ce\u00d4\u00db\u00e2\u00ea\u00ee\u00f4\u00fb'],
    ['tilde', 'ANOano', '\u00c3\u00d1\u00d5\u00e3\u00f1\u00f5'],
    ['uml', 'AEIOUaeiouy', '\u00c4\u00cb\u00cf\u00d6\u00dc\u00e4\u00eb\u00ef\u00f6\u00fc\u00ff'],
    ['ring', 'Aa', '\u00c5\u00e5'], ['cedil', 'Cc', '\u00c7\u00e7'], ['slash', 'Oo', '\u00d8\u00f8'],
  ]
  for (const [m, base, out] of marks) for (let i = 0; i < base.length; i++) NAMED[base[i] + m] = out[i]
  Object.assign(NAMED, { AElig: '\u00c6', aelig: '\u00e6', ETH: '\u00d0', eth: '\u00f0', THORN: '\u00de', thorn: '\u00fe', OElig: '\u0152', oelig: '\u0153' })
}
/** an entity we cannot decode: one character no match may include */
const OPAQUE = '\ufffc'

/** A tag as the HTML tokenizer sees one: '<' then a letter, '/', '!' or '?'.
 *  A '<' before anything else ('3 < 5') is text, and a '>' inside a quoted
 *  attribute value does not end the tag. */
const TAG = /(<!--[\s\S]*?-->|<[!?][^>]*>|<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^>"'])*>)/

/** The visible text of an html string, each character mapped back to its raw
 *  span. A separator (a block tag) maps to no raw characters: rs = -1. */
interface Plain { text: string; rs: number[]; re: number[] }

function plainOfHtml(html: string): Plain {
  const parts = html.split(TAG) // even = text, odd = tag
  let text = ''
  const rs: number[] = [], re: number[] = []
  let at = 0
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (i % 2) {
      if (BLOCK.test(p) && text && rs[rs.length - 1] !== -1) { text += '\n'; rs.push(-1); re.push(-1) }
    } else {
      let k = 0
      ENTITY.lastIndex = 0
      for (let e = ENTITY.exec(p); e; e = ENTITY.exec(p)) {
        for (; k < e.index; k++) { text += p[k]; rs.push(at + k); re.push(at + k + 1) }
        const cp = e[1] ? Number(e[1]) : e[2] ? parseInt(e[2], 16) : -1
        // names are case-sensitive (&rArr; is not &rarr;); &AMP; and kin are accepted as browsers do
        const ch = cp >= 0 ? (cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '\ufffd')
          : NAMED[e[3]!] ?? (/^(?:amp|lt|gt|quot)$/i.test(e[3]!) ? NAMED[e[3]!.toLowerCase()] : OPAQUE)
        // an astral code point is two UTF-16 units; both map to the whole entity
        for (const u of ch.split('')) { text += u; rs.push(at + e.index); re.push(at + e.index + e[0].length) }
        k = e.index + e[0].length
      }
      for (; k < p.length; k++) { text += p[k]; rs.push(at + k); re.push(at + k + 1) }
    }
    at += p.length
  }
  return { text, rs, re }
}

/** Spans of field tokens and formulas in visible text, never to be matched. */
function protectedSpans(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = []
  if (text.indexOf('{{') >= 0) for (const m of text.matchAll(FIELD_RE)) out.push([m.index!, m.index! + m[0].length])
  if (text.indexOf('$') < 0 && text.indexOf('\\(') < 0 && text.indexOf('\\[') < 0) return out
  // the four rules of maths/delimiters.ts, each run over the whole text (a
  // display formula may span lines there too); a pre-group is kept out of the span
  const rules = [
    /(^|[^\\])\$\$((?:[^$\\]|\\[\s\S])+?)\$\$/g,
    /(?<!\\)()\\\[([\s\S]+?)\\\]/g,
    /(?<!\\)()\\\(([\s\S]+?)\\\)/g,
    /(^|[^\\$])\$((?:[^$\\\s]|\\[^\n])(?:(?:[^$\\\n]|\\[^\n])*?(?:[^$\\\s]|\\[^\n]))?)\$(?!\d)/g,
  ]
  for (const r of rules) for (const m of text.matchAll(r)) out.push([m.index! + m[1].length, m.index! + m[0].length])
  return out
}

function matchesIn(text: string, re: RegExp, guard: (s: number, e: number) => boolean): Match[] {
  const out: Match[] = []
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
  for (let m = r.exec(text); m; m = r.exec(text)) {
    if (m[0].length === 0) { r.lastIndex += 1; continue }
    const s = m.index, e = s + m[0].length
    if (guard(s, e)) out.push({ start: s, end: e, match: m[0], m })
  }
  return out
}

function htmlMatches(html: string, re: RegExp): { plain: Plain; hits: Match[] } {
  const plain = plainOfHtml(html)
  const prot = protectedSpans(plain.text)
  const hits = matchesIn(plain.text, re, (s, e) => {
    for (let i = s; i < e; i++) if (plain.rs[i] < 0 || plain.text[i] === OPAQUE) return false // never across a line, never into an entity we cannot read
    return !prot.some(([a, b]) => s < b && a < e)
  })
  return { plain, hits }
}

/** Matches in rich text, as offsets in its visible text. */
export function findInHtml(html: string, re: RegExp): Match[] {
  return htmlMatches(html, re).hits
}

const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Replace every kept match (or only the `only`th) in rich text. */
export function replaceInHtml(html: string, re: RegExp, repl: string, o: FindOpts, only?: number): { html: string; count: number } {
  const { plain, hits } = htmlMatches(html, re)
  const chosen = only === undefined ? hits : hits[only] ? [hits[only]] : []
  // raw edits, collected then applied right to left so earlier offsets hold
  const edits: Array<{ from: number; to: number; put: string }> = []
  for (const h of chosen) {
    // the match's characters, grouped into runs of contiguous raw text
    const runs: Array<[number, number]> = []
    for (let i = h.start; i < h.end; i++) {
      const last = runs[runs.length - 1]
      if (last && last[1] === plain.rs[i]) last[1] = plain.re[i]
      else if (last && last[1] >= plain.re[i]) continue // the second unit of an astral entity
      else runs.push([plain.rs[i], plain.re[i]])
    }
    runs.forEach(([from, to], k) => edits.push({ from, to, put: k === 0 ? escText(expandReplacement(repl, h.m, o)) : '' }))
  }
  edits.sort((a, b) => b.from - a.from)
  let out = html
  for (const e of edits) out = out.slice(0, e.from) + e.put + out.slice(e.to)
  return { html: out, count: chosen.length }
}

/** Matches in plain text (code, notes, chart strings, comments). */
export function findInPlain(text: string, re: RegExp): Match[] {
  return matchesIn(text, re, () => true)
}

export function replaceInPlain(text: string, re: RegExp, repl: string, o: FindOpts, only?: number): { text: string; count: number } {
  const hits = findInPlain(text, re)
  const chosen = only === undefined ? hits : hits[only] ? [hits[only]] : []
  let out = text
  for (const h of [...chosen].reverse()) out = out.slice(0, h.start) + expandReplacement(repl, h.m, o) + out.slice(h.end)
  return { text: out, count: chosen.length }
}

// --- the fields of a deck ---------------------------------------------------

interface Site { field: FindField; rich: boolean; replaceable: boolean; get(): string; set(v: string): void }

const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The searchable strings of a chart's option, as paths. Untrusted: every step is checked. */
function chartSites(slide: Slide, el: ChartElement): Site[] {
  const out: Site[] = []
  const opt = el.option
  if (!rec(opt)) return out
  const at = (path: Array<string | number>) => {
    // a path from findAll always ends at a string; anything else reads as ''
    let o: unknown = opt
    for (const k of path.slice(0, -1)) o = (o as Record<string | number, unknown> | undefined)?.[k]
    const last = path[path.length - 1]
    const holder = o as Record<string | number, unknown> | undefined
    out.push({
      field: { kind: 'chart', slideId: slide.id, elId: el.id, path },
      rich: false, replaceable: true,
      get: () => (typeof holder?.[last] === 'string' ? holder[last] as string : ''),
      set: (v) => { if (holder && typeof holder[last] === 'string') holder[last] = v },
    })
  }
  const str = (o: unknown, k: string | number) => rec(o) || Array.isArray(o) ? typeof (o as Record<string | number, unknown>)[k] === 'string' : false
  const many = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v])
  const key = (k: string, v: unknown, i: number): Array<string | number> => (Array.isArray(v) ? [k, i] : [k])
  // title
  many(opt.title).forEach((t, i) => { if (rec(t) && typeof t.text === 'string') at([...key('title', opt.title, i), 'text']) })
  const linked = !!el.source?.tableId
  if (!linked) {
    for (const ax of ['xAxis', 'yAxis']) {
      many(opt[ax]).forEach((a, i) => {
        if (!rec(a) || !Array.isArray(a.data)) return
        a.data.forEach((d, j) => {
          if (typeof d === 'string') at([...key(ax, opt[ax], i), 'data', j])
          else if (rec(d) && typeof d.value === 'string') at([...key(ax, opt[ax], i), 'data', j, 'value'])
        })
      })
    }
    many(opt.legend).forEach((l, i) => {
      if (!rec(l) || !Array.isArray(l.data)) return
      l.data.forEach((d, j) => {
        if (typeof d === 'string') at([...key('legend', opt.legend, i), 'data', j])
        else if (rec(d) && typeof d.name === 'string') at([...key('legend', opt.legend, i), 'data', j, 'name'])
      })
    })
    many(opt.series).forEach((s, i) => {
      if (!rec(s)) return
      if (str(s, 'name')) at([...key('series', opt.series, i), 'name'])
      if (Array.isArray(s.data)) s.data.forEach((d, j) => { if (rec(d) && typeof d.name === 'string') at([...key('series', opt.series, i), 'data', j, 'name']) })
    })
  }
  return out
}

function sitesOf(slide: Slide): Site[] {
  const out: Site[] = []
  for (const el of slide.elements) {
    if (el.type === 'text') {
      if (typeof el.html === 'string') out.push({ field: { kind: 'text', slideId: slide.id, elId: el.id }, rich: true, replaceable: true, get: () => el.html, set: (v) => { el.html = v } })
    } else if (el.type === 'table') {
      const t = el as TableElement
      if (!Array.isArray(t.rows)) continue
      t.rows.forEach((row, r) => {
        if (!Array.isArray(row?.cells)) return
        row.cells.forEach((cell, c) => {
          if (cell && typeof cell.html === 'string') out.push({ field: { kind: 'cell', slideId: slide.id, elId: el.id, r, c }, rich: true, replaceable: true, get: () => cell.html, set: (v) => { cell.html = v } })
        })
      })
    } else if (el.type === 'code') {
      if (typeof el.content === 'string') out.push({ field: { kind: 'code', slideId: slide.id, elId: el.id }, rich: false, replaceable: true, get: () => el.content, set: (v) => { el.content = v } })
    } else if (el.type === 'chart') {
      out.push(...chartSites(slide, el))
    }
  }
  if (typeof slide.notes === 'string') out.push({ field: { kind: 'notes', slideId: slide.id }, rich: false, replaceable: true, get: () => slide.notes, set: (v) => { slide.notes = v } })
  for (const c of Array.isArray(slide.comments) ? slide.comments : []) {
    if (!c) continue
    const anchor = typeof c.elementId === 'string' ? { elId: c.elementId } : {}
    if (typeof c.text === 'string') out.push({ field: { kind: 'comment', slideId: slide.id, commentId: c.id, ...anchor }, rich: false, replaceable: false, get: () => c.text, set: () => {} })
    for (const r of Array.isArray(c.replies) ? c.replies : []) {
      if (r && typeof r.text === 'string') out.push({ field: { kind: 'comment', slideId: slide.id, commentId: c.id, replyId: r.id, ...anchor }, rich: false, replaceable: false, get: () => r.text, set: () => {} })
    }
  }
  return out
}

/** A field's identity, for keeping the current hit across a refresh. */
export const fieldKey = (f: FindField): string => JSON.stringify(f)

/** Every hit in the deck, in deck order, at most `cap`. */
export function findAll(doc: BentoDoc, re: RegExp, cap = HIT_CAP): FindHit[] {
  const out: FindHit[] = []
  for (const slide of doc.slides) {
    for (const site of sitesOf(slide)) {
      const v = site.get()
      if (!v) continue
      const ms = site.rich ? findInHtml(v, re) : findInPlain(v, re)
      for (let i = 0; i < ms.length; i++) {
        out.push({ field: site.field, start: ms[i].start, end: ms[i].end, match: ms[i].match, ord: i, replaceable: site.replaceable })
        if (out.length >= cap) return out
      }
    }
  }
  return out
}

function siteOf(doc: BentoDoc, f: FindField): Site | undefined {
  const slide = doc.slides.find((s) => s.id === f.slideId)
  if (!slide) return undefined
  const k = fieldKey(f)
  return sitesOf(slide).find((s) => fieldKey(s.field) === k)
}

/** Replace one hit, if it is still where it was found. Mutates; call inside
 *  store.commit. Returns the length of the text put in its place (in the
 *  field's visible text), or null when the hit is stale and nothing changed. */
export function replaceHit(doc: BentoDoc, hit: FindHit, re: RegExp, repl: string, o: FindOpts): number | null {
  if (!hit.replaceable) return null
  const site = siteOf(doc, hit.field)
  if (!site?.replaceable) return null
  const v = site.get()
  const ms = site.rich ? findInHtml(v, re) : findInPlain(v, re)
  const now = ms[hit.ord]
  if (!now || now.start !== hit.start || now.match !== hit.match) return null // the text moved: refresh, never a wrong edit
  if (site.rich) site.set(replaceInHtml(v, re, repl, o, hit.ord).html)
  else site.set(replaceInPlain(v, re, repl, o, hit.ord).text)
  return expandReplacement(repl, now.m, o).length
}

/** Replace every replaceable hit in the deck. Mutates; call inside ONE store.commit. Returns the count. */
export function replaceAll(doc: BentoDoc, re: RegExp, repl: string, o: FindOpts): number {
  let n = 0
  for (const slide of doc.slides) {
    for (const site of sitesOf(slide)) {
      if (!site.replaceable) continue
      const v = site.get()
      if (!v) continue
      if (site.rich) {
        const r = replaceInHtml(v, re, repl, o)
        if (r.count) { site.set(r.html); n += r.count }
      } else {
        const r = replaceInPlain(v, re, repl, o)
        if (r.count) { site.set(r.text); n += r.count }
      }
    }
  }
  return n
}
