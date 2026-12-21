// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Replace fonts: every font family a deck uses, and one deck-wide swap.
// DOM-free (scripts/test-slides-fontswap.ts); the dialog is editor/fontswap.ts.
//
// WHERE A FONT LIVES. theme.fontFamily / codeFontFamily / headingFamily /
// table.fontFamily, fontFamily design tokens (every mode), and on elements in
// slides AND doc.layouts: text and code `fontFamily`, table `style.fontFamily`,
// chart `option.textStyle.fontFamily` (the only font key charts-lite reads).
// Rich text `html` is not a site: the sanitizer strips every attribute, so no
// inline font-family survives there. svg markup and math are not sites either.
//
// MATCHING is by first family (fonts.ts firstFamily: case- and quote-blind),
// so "'Lato', sans-serif" and "Lato, Helvetica" are one row.
//
// THE SWAP replaces the first family and keeps the old stack's fallbacks
// (swapFirst), unless the target is already a complete stack (ends in a
// generic). It is one pass against the ORIGINAL first families, so a map
// A→B, B→C never chains A into C, and running it again writes nothing.
//
// TOKENS stay bound: a token's mode values are swapped, and a bound literal is
// written to exactly what syncTokenRefs would write for the moved token, so
// derive reads it as "the tokens moved" and never as a hand edit that drops
// the binding. An inheriting element ('' fontFamily) is never given a literal;
// it follows theme.fontFamily. Component mains and copies change in the same
// commit, so a copy gains no override (an existing fontFamily override is
// swapped with the rest).

import type { BentoDoc, ChartElement, CodeElement, Slide, SlideElement, TableElement, TextElement } from './model.ts'
import { BUILTIN_FONTS, FONT_CHOICES, embeddedFontSrc, firstFamily, resolveFontSrc } from './fonts.ts'
import { LIMITS, checkElementProp } from './untrusted.ts'
import { tokenName, tokenValue } from './tokens.ts'
import { familyStatus } from './validate.ts'

export type FontSiteKind = 'theme' | 'token' | 'text' | 'code' | 'table' | 'chart'

export interface FontSite {
  kind: FontSiteKind
  /** set for slide elements */
  slideId?: string
  /** set for doc.layouts elements */
  layoutId?: string
  elementId?: string
  /** 'fontFamily' | 'style.fontFamily' | 'option.textStyle.fontFamily' |
   *  'theme.fontFamily' | 'theme.codeFontFamily' | 'theme.headingFamily' |
   *  'theme.table.fontFamily' | 'tokens.<name>.<mode>' */
  path: string
  /** the effective stack at this site */
  stack: string
  /** the site is bound (`$name`) to a fontFamily token */
  token?: string
  /** '' / absent: the element draws the theme font */
  inherited?: boolean
}

export interface FontUse {
  /** firstFamily(stack): the group key */
  key: string
  /** the first family as written (unquoted), from the first site in deck order */
  name: string
  /** the most frequent full stack in the group (tie: first in deck order) */
  stack: string
  /** sites, inherited ones included */
  count: number
  sites: FontSite[]
  /** distinct, in deck order */
  slideIds: string[]
  /** sites inside doc.layouts */
  layouts: number
  /** a theme.* or token site */
  theme: boolean
  status: 'embedded' | 'system' | 'not-embedded'
}

export interface FontTarget {
  /** a font name; the dialog adds "(embedded)" for kind 'embedded' */
  label: string
  stack: string
  kind: 'embedded' | 'choice' | 'deck' | 'builtin'
  /** a doc.fonts entry to add when this target is applied ('builtin') */
  font?: { family: string; asset: string; weight?: string }
}

/** CSS generic families: a target naming one is a complete stack. */
const GENERIC = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong',
])

/** The faces the shell carries, exactly the entries the starter deck writes;
 *  the first is the body face a not-embedded family can switch to. */
export const BUILTIN_FACES: ReadonlyArray<{ family: string; asset: string; weight: string }> = [
  { family: 'Instrument Sans', asset: 'builtin:instrument-sans', weight: '400 700' },
  { family: 'Fraunces', asset: 'builtin:fraunces-900', weight: '900' },
]
const builtinTarget = (f: { family: string; asset: string; weight: string }): FontTarget =>
  ({ label: f.family, stack: `'${f.family}'`, kind: 'builtin', font: { ...f } })

const unquote = (f: string) => f.trim().replace(/^['"]|['"]$/g, '').trim()

/** A stack's families, split on the commas OUTSIDE quotes ("'Foo, Bar',
 *  serif" is two families). Null when a quote is left open: rewriting such a
 *  stack could only produce an invalid declaration. */
function splitStack(stack: string): string[] | null {
  const out: string[] = []
  let cur = ''
  let q = ''
  for (const ch of stack) {
    if (q) { cur += ch; if (ch === q) q = ''; continue }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue }
    if (ch === ',') { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (q) return null
  out.push(cur)
  return out.map((p) => p.trim()).filter(Boolean)
}
const isGeneric = (f: string) => GENERIC.has(unquote(f).toLowerCase())
const okStack = (s: string) => checkElementProp('text', 'fontFamily', s).ok

/** One family, quoted when CSS needs it; null when it cannot be written. */
function quoteFamily(f: string): string | null {
  const t = f.trim()
  if (!t) return null
  if (/^(['"]).*\1$/.test(t)) return t // already quoted
  if (GENERIC.has(t.toLowerCase()) || /^-?[A-Za-z_][\w-]*$/.test(t)) return t
  if (!t.includes("'")) return `'${t}'`
  return t.includes('"') ? null : `"${t}"`
}

/** The first family of a stack as written, unquoted. */
export const familyName = (stack: string): string => unquote(stack.split(',')[0] ?? '')

/**
 * `stack` with its first family replaced by `to`, keeping a sensible fallback:
 * a `to` that names a generic is complete and returned as written; otherwise
 * `to`'s families come first and the old stack's tail follows, minus any
 * family `to` already names, trimmed from the end to the stack limit. Null
 * when no result passes the font-stack gate.
 */
export function swapFirst(stack: string, to: string): string | null {
  // a bare name may hold an apostrophe ("Jo's Sans"): one family, quoted below
  const head = splitStack(to) ?? (to.includes(',') ? null : [to.trim()])
  if (!head?.length || !head[0]) return null
  if (head.length === 1) {
    const q = quoteFamily(head[0])
    if (!q) return null
    head[0] = q
  }
  const alone = head.join(', ')
  let out = alone
  if (!head.some(isGeneric)) {
    const old = splitStack(stack)
    if (old === null) return null // an open quote: write nothing
    const seen = new Set(head.map((p) => unquote(p).toLowerCase()))
    const tail: string[] = []
    // a bare generic first ('sans-serif') stays as the fallback, not dropped
    for (const p of old.length && isGeneric(old[0]) ? old : old.slice(1)) {
      const k = unquote(p).toLowerCase()
      if (!k || seen.has(k)) continue
      seen.add(k)
      tail.push(p)
    }
    const all = [...head, ...tail]
    while (all.length > head.length && all.join(', ').length > LIMITS.fontStack) all.pop()
    out = all.join(', ')
  }
  if (okStack(out)) return out
  return okStack(alone) ? alone : null
}

const fontTokens = (doc: BentoDoc): Array<[string, Record<string, unknown>]> => {
  const set = doc.theme?.tokens?.set
  if (!set || typeof set !== 'object') return []
  return Object.entries(set)
    .filter(([, tok]) => tok && tok.type === 'fontFamily' && tok.values && typeof tok.values === 'object')
    .map(([name, tok]) => [name, tok.values as Record<string, unknown>])
}

/** The fontFamily token a holder's `path` is bound to, if any. */
function boundToken(doc: BentoDoc, el: SlideElement, path: string): string | undefined {
  const name = tokenName((el as { themeRefs?: Record<string, string> }).themeRefs?.[path])
  if (!name) return undefined
  const set = doc.theme?.tokens?.set
  return set && Object.hasOwn(set, name) && set[name]?.type === 'fontFamily' ? name : undefined
}

type Holder = Slide & { id: string }
const holders = (doc: BentoDoc): Array<{ s: Holder; layout: boolean }> => [
  ...doc.slides.map((s) => ({ s: s as Holder, layout: false })),
  ...(doc.layouts ?? []).map((s) => ({ s: s as Holder, layout: true })),
]

const chartFont = (el: ChartElement): unknown =>
  (el.option?.textStyle as { fontFamily?: unknown } | undefined)?.fontFamily

/** Every font site in the deck, grouped by first family. Read-only. */
export function fontsInDeck(doc: BentoDoc): FontUse[] {
  const sites: FontSite[] = []
  const th = doc.theme ?? ({} as BentoDoc['theme'])
  const themeFont = typeof th.fontFamily === 'string' ? th.fontFamily : ''
  const codeFont = (typeof th.codeFontFamily === 'string' && th.codeFontFamily) || themeFont
  const themeSite = (path: string, v: unknown) => { if (typeof v === 'string' && v) sites.push({ kind: 'theme', path, stack: v }) }
  themeSite('theme.fontFamily', th.fontFamily)
  themeSite('theme.codeFontFamily', th.codeFontFamily)
  themeSite('theme.headingFamily', th.headingFamily)
  themeSite('theme.table.fontFamily', th.table?.fontFamily)
  for (const [name, values] of fontTokens(doc)) {
    for (const [mode, v] of Object.entries(values)) if (typeof v === 'string' && v) sites.push({ kind: 'token', path: `tokens.${name}.${mode}`, stack: v })
  }
  for (const { s, layout } of holders(doc)) {
    const at = layout ? { layoutId: s.id } : { slideId: s.id }
    for (const el of s.elements ?? []) {
      const push = (kind: FontSiteKind, path: string, own: unknown, inherit: string) => {
        const lit = typeof own === 'string' ? own : ''
        const stack = lit || inherit
        if (!stack) return
        const token = lit ? boundToken(doc, el, path) : undefined
        sites.push({ kind, ...at, elementId: el.id, path, stack, ...(token ? { token } : {}), ...(lit ? {} : { inherited: true }) })
      }
      if (el.type === 'text') push('text', 'fontFamily', (el as TextElement).fontFamily, themeFont)
      else if (el.type === 'code') push('code', 'fontFamily', (el as CodeElement).fontFamily, codeFont)
      else if (el.type === 'table') push('table', 'style.fontFamily', (el as TableElement).style?.fontFamily, themeFont)
      else if (el.type === 'chart') { const f = chartFont(el as ChartElement); if (typeof f === 'string' && f) push('chart', 'option.textStyle.fontFamily', f, '') }
    }
  }
  const order = new Map(doc.slides.map((s, i) => [s.id, i]))
  const groups = new Map<string, FontUse>()
  for (const site of sites) {
    const key = firstFamily(site.stack)
    if (!key) continue
    let g = groups.get(key)
    if (!g) {
      g = { key, name: familyName(site.stack), stack: site.stack, count: 0, sites: [], slideIds: [], layouts: 0, theme: false, status: familyStatus(doc, key) }
      groups.set(key, g)
    }
    g.count++
    g.sites.push(site)
    if (site.slideId && !g.slideIds.includes(site.slideId)) g.slideIds.push(site.slideId)
    if (site.layoutId) g.layouts++
    if (site.kind === 'theme' || site.kind === 'token') g.theme = true
  }
  for (const g of groups.values()) {
    g.slideIds.sort((a, b) => order.get(a)! - order.get(b)!)
    const n = new Map<string, number>()
    for (const s of g.sites) n.set(s.stack, (n.get(s.stack) ?? 0) + 1)
    let best = g.sites[0].stack
    for (const [stack, c] of n) if (c > n.get(best)!) best = stack // Map keeps first-seen order: a tie stays first
    g.stack = best
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** The picker list: embedded families, the curated stacks, then the deck's other families. */
export function fontTargets(doc: BentoDoc, uses: readonly FontUse[]): FontTarget[] {
  const out: FontTarget[] = []
  const seen = new Set<string>()
  const add = (t: FontTarget) => {
    const k = firstFamily(t.stack)
    if (!k || seen.has(k) || !okStack(t.stack)) return
    seen.add(k)
    out.push(t)
  }
  for (const f of doc.fonts ?? []) {
    if (typeof f?.family !== 'string') continue
    const q = quoteFamily(f.family)
    if (q) add({ label: f.family.trim(), stack: q, kind: 'embedded' })
  }
  for (const c of FONT_CHOICES) add({ label: c.label, stack: c.stack, kind: 'choice' })
  for (const u of uses) add({ label: u.name, stack: u.stack, kind: 'deck' })
  return out
}

/** The family sets code: a code element, theme.codeFontFamily, or a stack
 *  that falls back to a monospace generic. */
const isMonoUse = (use: FontUse): boolean =>
  use.sites.some((x) => (x.kind === 'code' && !x.inherited) || x.path === 'theme.codeFontFamily' ||
    (splitStack(x.stack) ?? []).some((f) => /^(ui-)?monospace$/i.test(unquote(f))))

/**
 * The one-click choice for a family that is not embedded: the face itself
 * when the shell carries it (a deck naming Instrument Sans without declaring
 * it just gains the entry), else the first embedded family whose bytes this
 * shell can draw, else the built-in body face. A built-in face is added to
 * doc.fonts on apply, with no bytes in the file. Null when nothing fits, and
 * for a code (monospace) family: no offered face is monospace.
 */
export function embeddedTarget(doc: BentoDoc, use: FontUse): FontTarget | null {
  const usable = BUILTIN_FACES.filter((f) => BUILTIN_FONTS[f.asset])
  const same = usable.find((f) => f.family.toLowerCase() === use.key)
  if (same) return builtinTarget(same)
  // a code font: none of the offered faces is monospace, and switching would
  // break column alignment, so there is no one-click choice
  if (isMonoUse(use)) return null
  for (const f of doc.fonts ?? []) {
    if (typeof f?.family !== 'string' || typeof f.asset !== 'string') continue
    const q = quoteFamily(f.family)
    if (!q || firstFamily(q) === use.key) continue
    if (embeddedFontSrc(resolveFontSrc(doc, f.asset))) return { label: f.family.trim(), stack: q, kind: 'embedded' }
  }
  return usable.length ? builtinTarget(usable[0]) : null
}

/**
 * Swap fonts deck-wide, in place: `map` takes a first family (lowercase key)
 * to a target stack. Returns how many sites were written (0 = nothing to do).
 * Deterministic, one pass, no chaining. `add` is one or more doc.fonts
 * entries to append, each only when the deck does not declare that family
 * yet (counted as a write). The caller wraps this in ONE store.commit; derive
 * runs after it and settles nothing new.
 */
export function replaceFonts(doc: BentoDoc, map: ReadonlyMap<string, string>, add?: FontTarget['font'] | ReadonlyArray<NonNullable<FontTarget['font']>>): number {
  const to = new Map([...map].map(([k, v]) => [k.trim().toLowerCase(), v]))
  let n = 0
  const swap = (v: unknown): string | null => {
    if (typeof v !== 'string' || !v) return null
    const target = to.get(firstFamily(v))
    if (target === undefined) return null
    const next = swapFirst(v, target)
    return next !== null && next !== v ? next : null
  }

  for (const f of add === undefined ? [] : Array.isArray(add) ? add : [add as NonNullable<FontTarget['font']>]) {
    if (!f || typeof f.family !== 'string' || typeof f.asset !== 'string' || !okStack(f.family)) continue
    if ((doc.fonts ?? []).some((x) => typeof x?.family === 'string' && x.family.trim().toLowerCase() === f.family.trim().toLowerCase())) continue
    doc.fonts = [...(doc.fonts ?? []), { ...f }]
    n++
  }

  // tokens first: bound literals below read the moved values
  const movedTokens = new Set<string>()
  for (const [name, values] of fontTokens(doc)) {
    for (const mode of Object.keys(values)) {
      const next = swap(values[mode])
      if (next === null) continue
      values[mode] = next
      movedTokens.add(name)
      n++
    }
  }

  const th = doc.theme
  for (const k of ['fontFamily', 'codeFontFamily', 'headingFamily'] as const) {
    const next = swap(th[k])
    if (next !== null) { th[k] = next; n++ }
  }
  if (th.table) {
    const next = swap(th.table.fontFamily)
    if (next !== null) { th.table = { ...th.table, fontFamily: next }; n++ }
  }

  for (const { s } of holders(doc)) {
    for (const el of s.elements ?? []) {
      if (el.type === 'text' || el.type === 'code') {
        const e = el as TextElement | CodeElement
        if (typeof e.fontFamily !== 'string' || !e.fontFamily) continue // inherits: follows the theme
        const tok = boundToken(doc, el, 'fontFamily')
        const next = tok !== undefined ? followToken(doc, tok, movedTokens, e.fontFamily) : swap(e.fontFamily)
        if (next !== null) { e.fontFamily = next; n++ }
      } else if (el.type === 'table') {
        const e = el as TableElement
        const cur = e.style?.fontFamily
        if (typeof cur !== 'string' || !cur) continue
        const tok = boundToken(doc, el, 'style.fontFamily')
        const next = tok !== undefined ? followToken(doc, tok, movedTokens, cur) : swap(cur)
        if (next !== null) { e.style = { ...e.style, fontFamily: next }; n++ }
      } else if (el.type === 'chart') {
        const e = el as ChartElement
        const next = swap(chartFont(e))
        if (next === null) continue
        const option = structuredClone(e.option)
        ;(option.textStyle as { fontFamily: string }).fontFamily = next
        e.option = option
        n++
      }
    }
  }
  return n
}

/** A bound literal: what syncTokenRefs writes for a moved token, or null. */
function followToken(doc: BentoDoc, name: string, moved: ReadonlySet<string>, cur: string): string | null {
  if (!moved.has(name)) return null
  const v = tokenValue(doc, name)
  return typeof v === 'string' && v !== cur && okStack(v) ? v : null
}
