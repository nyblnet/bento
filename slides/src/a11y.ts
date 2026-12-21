// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Check accessibility: the deck-level rules, DOM-free. editor/a11ycheck.ts is
 * the pane that lists what this finds; scripts/test-slides-a11y.ts holds the
 * rules row by row.
 *
 * Every slide is checked, states and hidden slides included (a link reaches
 * them); the title rules only look at slides in the linear walk, since a
 * state shares its parent's title by design. Hidden elements are skipped.
 *
 * What this never does: write to the document. A fix is the pane's, one
 * store.commit each. Nothing is remembered about a finding either: there is
 * no "dismissed" key, so a deck carries no checker state.
 *
 * ALT TEXT has three states (model.ts ElementBase.alt): absent = nobody said
 * yet, "" = reviewed and decorative (HTML's own alt=""), text = described.
 * Only the first is a finding. Every older shell draws "" as it draws absent.
 */
import { inLinearFlow, paginates, type BentoDoc, type Slide, type SlideElement, type TextElement } from './model'
import { measureContrast, type Area } from './editor/inspector/contrast'
import { excerpt } from './editor/layerrows'
import { flagged } from './layout'

export type Rule = 'alt' | 'contrast' | 'title' | 'dup-title' | 'small' | 'order' | 'empty' | 'color-only' | 'motion' | 'autoplay'
export type FixKind = 'alt-field' | 'decorative' | 'use-title' | 'order' | 'legend' | 'controls' | 'delete'
/** 0 = error (a reader loses content), 1 = warning, 2 = tip */
export type Level = 0 | 1 | 2

export interface Finding {
  /** `${rule}:${slideId}:${elId ?? ''}` — stable across refreshes, so the pane keeps focus by it */
  key: string
  rule: Rule
  level: Level
  slideId: string
  /** the slide's index in doc.slides, at the time of the check */
  slideIndex: number
  elId?: string
  /** what one click can do about it, best first */
  fixes: FixKind[]
  /** contrast: the weakest reading, and what this text needs */
  ratio?: number
  need?: number
  /** dup-title: the index of the slide that has the title first */
  other?: number
  /** title: the text element 'Use as title' would promote (or the empty title to fill in) */
  candidate?: string
  /** alt: every member of the element's group that has no alt (one finding per group: Mark decorative marks them all) */
  ids?: string[]
  /** motion, small: how many elements on the slide it covers (motion is one finding per slide) */
  count?: number
}

export interface Env {
  /** A text's html with its {{fields}} resolved for this slide. Default: as stored. */
  text?(html: string, slide: Slide): string
  /** The boxes a text's glyphs fill, in slide px. null = no glyphs (skip); undefined = judge the whole box. */
  areas?(el: TextElement, slide: Slide): Area[] | null | undefined
}

/** Below this, in px at a 1280-wide slide (9pt on a 16:9 slide), text does not read in a room. */
export const SMALL_PX = 12

const ALT_RULE_TYPES = new Set<SlideElement['type']>(['image', 'svg', 'chart'])
/** What contrast.ts cannot sample: text above any of these is not judged (no false pass, no false fail). */
const PICTURE_TYPES = new Set<SlideElement['type']>(['image', 'svg', 'chart', 'media', 'embed', 'table', 'code'])
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const STRONG = /[\p{L}]/u

/** A text's words: markup out, entities read, invisible spaces gone. */
export function plainText(html: string): string {
  return excerpt(html, Infinity).replace(/[\u200B\u200C\u200D\u2060\uFEFF\u00A0]/g, ' ').replace(/\s+/g, ' ').trim()
}

const raw = (html: string) => html
const words = (el: TextElement, slide: Slide, env: Env) => plainText((env.text ?? raw)(el.html, slide))
const emptyText = (el: TextElement, slide: Slide, env: Env) => !words(el, slide, env) && !el.html.includes('<img')

/** The deck's reading direction: whichever direction most texts start in. */
export function deckDir(doc: BentoDoc): 'ltr' | 'rtl' {
  let rtl = 0, ltr = 0
  for (const s of doc.slides) for (const e of s.elements) {
    if (e.type !== 'text') continue
    const first = [...plainText(e.html)].find((c) => STRONG.test(c))
    if (!first) continue
    if (RTL.test(first)) rtl++
    else ltr++
  }
  return rtl > ltr ? 'rtl' : 'ltr'
}

/**
 * The slide's number as the sidebar shows it (editor.ts makeThumb): its place
 * among the slides that count (paginates) — so states, unnumbered and hidden
 * slides never shift the numbers after them; a state is `⤷ n` (its parent's
 * number) or its name, an unnumbered slide `n·`, a hidden uncounted slide `—`.
 */
export function slideNumber(doc: BentoDoc, i: number): string {
  const linear = (k: number) => doc.slides.slice(0, k + 1).filter((s) => paginates(s, doc)).length
  const slide = doc.slides[i]
  if (!slide) return String(i + 1)
  if (slide.stateOf) {
    const p = doc.slides.findIndex((s) => s.id === slide.stateOf)
    return slide.name ?? `⤷ ${p >= 0 ? linear(p) : '?'}`
  }
  if (slide.hidden && !paginates(slide, doc)) return '—'
  if (slide.unnumbered) return `${linear(i)}·`
  return String(linear(i))
}

const titleEl = (slide: Slide): TextElement | undefined =>
  slide.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title' && !e.hidden)

/** The slide's title as a reader hears it: its role-'title' text, fields resolved. '' = none. */
export function titleOf(slide: Slide, text: (html: string, slide: Slide) => string = raw): string {
  const t = titleEl(slide)
  return t ? plainText(text(t.html, slide)) : ''
}

/**
 * What 'Use as title' promotes on a slide without one: an empty role-title
 * itself (the fix then only takes you there), else the biggest text whose top
 * sits in the upper 40% of the slide — ties to the one higher up.
 */
export function titleCandidate(slide: Slide, text: (html: string, slide: Slide) => string = raw, height = 720): string | undefined {
  const own = titleEl(slide)
  if (own) return own.id
  const hidden = flagged(slide, 'hidden')
  let best: TextElement | undefined
  for (const e of slide.elements) {
    if (e.type !== 'text' || hidden.has(e.id) || e.role === 'body' || e.y > height * 0.4) continue
    if (!plainText(text(e.html, slide))) continue
    if (!best || e.fontSize > best.fontSize || (e.fontSize === best.fontSize && e.y < best.y)) best = e
  }
  return best?.id
}

const readable = (e: SlideElement, slide: Slide, env: Env): boolean => {
  if (e.type === 'text') return !emptyText(e, slide, env)
  if (ALT_RULE_TYPES.has(e.type)) return !!e.alt
  return e.type === 'table' || e.type === 'code' || e.type === 'media' || e.type === 'embed'
}

/**
 * The eye's order, by recursive XY-cut (how document layout is read): split
 * the boxes at a band of empty space that runs right across them — a column
 * gutter reads start side before end side, a horizontal band top before
 * bottom — and recurse. The widest band of the kind wins. Boxes no band
 * separates form a leaf: their order is ambiguous (a caption tucked beside a
 * picture), so it never counts against the deck.
 *
 * Which kind of band is cut first is itself a reading choice, and both are
 * right somewhere: `prefer: 'x'` (gutters first) reads a row of cards card
 * by card and a comparison column by column; `prefer: 'y'` (bands first)
 * reads a grid of label/value boxes row by row, each label with its value.
 * A title or a footer that spans the slide reads in its place either way.
 * The rules accept whichever of the two the deck already follows (disorder).
 */
type Prefer = 'x' | 'y'
function layoutOf(els: SlideElement[], dir: 'ltr' | 'rtl', prefer: Prefer = 'x'): Map<string, { leaf: number; rank: number }> {
  const out = new Map<string, { leaf: number; rank: number }>()
  let leaf = 0, rank = 0
  type Cut = { size: number; at: number; axis: 'x' | 'y' }
  const widest = (set: SlideElement[], axis: 'x' | 'y'): Cut | null => {
    const lo = (e: SlideElement) => axis === 'y' ? e.y : e.x
    const hi = (e: SlideElement) => axis === 'y' ? e.y + e.h : e.x + e.w
    const sorted = [...set].sort((a, b) => lo(a) - lo(b))
    let reach = hi(sorted[0]), best: Cut | null = null
    for (let i = 1; i < sorted.length; i++) {
      const size = lo(sorted[i]) - reach
      // rows may touch or overlap by a hair (4px); a gutter is real space (8px), not two boxes meeting
      if (size >= (axis === 'x' ? 8 : -4) && (!best || size > best.size)) best = { size, at: (reach + lo(sorted[i])) / 2, axis }
      reach = Math.max(reach, hi(sorted[i]))
    }
    return best
  }
  const visit = (set: SlideElement[], depth: number) => {
    const y = set.length > 1 && depth < 64 ? widest(set, 'y') : null
    const x = set.length > 1 && depth < 64 ? widest(set, 'x') : null
    const cut = prefer === 'x' ? x ?? y : y ?? x
    if (!cut) {
      const l = leaf++
      for (const e of [...set].sort((a, b) => a.y - b.y || (dir === 'rtl' ? (b.x + b.w) - (a.x + a.w) : a.x - b.x))) out.set(e.id, { leaf: l, rank: rank++ })
      return
    }
    const mid = (e: SlideElement) => cut.axis === 'y' ? e.y + e.h / 2 : e.x + e.w / 2
    const before = set.filter((e) => mid(e) < cut.at), after = set.filter((e) => mid(e) >= cut.at)
    const [first, second] = cut.axis === 'x' && dir === 'rtl' ? [after, before] : [before, after]
    visit(first, depth + 1)
    visit(second, depth + 1)
  }
  if (els.length) visit(els, 0)
  return out
}

/** The order a sighted reader takes the elements in: ids, first first. */
export function visualOrder(els: SlideElement[], dir: 'ltr' | 'rtl', prefer: Prefer = 'x'): string[] {
  return [...layoutOf(els, dir, prefer)].sort((a, b) => a[1].rank - b[1].rank).map(([id]) => id)
}

/**
 * How far paint (= screen reader) order is from what the eye reads: pairs
 * that empty space separates (different XY-cut leaves) coming in the wrong
 * order — measured against both readings (gutters first, bands first) and
 * the nearer one kept, since either is a sound way to read a grid.
 */
function disorderBy(slide: Slide, dir: 'ltr' | 'rtl', env: Env): { n: number; prefer: Prefer } {
  const hidden = flagged(slide, 'hidden')
  const els = slide.elements.filter((e) => !hidden.has(e.id) && readable(e, slide, env))
  if (els.length < 2) return { n: 0, prefer: 'x' }
  const count = (prefer: Prefer) => {
    const at = layoutOf(els, dir, prefer)
    let n = 0
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const a = at.get(els[i].id)!, b = at.get(els[j].id)!
      if (a.leaf !== b.leaf && a.rank > b.rank) n++
    }
    return n
  }
  const x = count('x')
  if (!x) return { n: 0, prefer: 'x' }
  const y = count('y')
  return y < x ? { n: y, prefer: 'y' } : { n: x, prefer: 'x' }
}
const disorder = (slide: Slide, dir: 'ltr' | 'rtl', env: Env) => disorderBy(slide, dir, env).n

/**
 * A box grown by everything that paints outside it: shadow, blur, backdrop
 * blur, stroke; turned boxes by their bounds — and by where it travels while
 * presenting: an entrance's offset (slide-* 120px, fade-* 16px, as
 * present.ts enterSpec) and a ken-burns zoom. (A motion-path loop can go
 * anywhere: `roams`, which touches everything.)
 */
function influence(e: SlideElement): { x0: number; y0: number; x1: number; y1: number } {
  const a = ((e.rotation || 0) * Math.PI) / 180
  const hw = (Math.abs(Math.cos(a)) * e.w + Math.abs(Math.sin(a)) * e.h) / 2
  const hh = (Math.abs(Math.sin(a)) * e.w + Math.abs(Math.cos(a)) * e.h) / 2
  let pad = 0
  for (const s of Array.isArray(e.shadow) ? e.shadow : e.shadow ? [e.shadow] : []) {
    pad = Math.max(pad, Math.max(Math.abs(s.x ?? 0), Math.abs(s.y ?? 0)) + 3 * (s.blur || 0) + Math.abs((s as { spread?: number }).spread ?? 0))
  }
  pad += 3 * (e.blur || 0) + 3 * (e.backdropFilter || 0)
  if (e.type === 'shape') pad += 2 * Math.max(e.strokeWidth || 0, ...(e.strokes ?? []).map((x) => x.width || 0))
  const enter = e.fx?.enter
  if (enter) pad += enter.startsWith('slide-') ? 120 : enter === 'fade' ? 0 : 16
  if (e.fx?.ambient === 'kenburns') pad += (Math.max(1.2, e.fx.ken?.scale ?? 1.2) - 1) * Math.max(hw, hh)
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2
  return { x0: cx - hw - pad - 1, y0: cy - hh - pad - 1, x1: cx + hw + pad + 1, y1: cy + hh + pad + 1 }
}
type Box = ReturnType<typeof influence>
const meets = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
const animated = (e: SlideElement) => !!(e.fx && (e.fx.enter || e.fx.countUp || e.fx.typeWriter || e.fx.step))
/** An element on a motion path crosses whatever lies along it: it keeps its place against everything. */
const roams = (e: SlideElement) => e.fx?.loop?.type === 'motion-path'

/**
 * Paint order that reads in visual order and DRAWS THE SAME: units (a group,
 * a frame with everything inside it, else one element) only pass each other
 * where their painted boxes do not touch, and entrance animations keep their
 * sequence (an un-ordered entrance staggers by list position). A morph slide
 * is left alone: what enters on it staggers by position too. null = nothing
 * better is possible without changing how the slide looks or plays.
 */
export function readingOrderFix(slide: Slide, dir: 'ltr' | 'rtl', env: Env = {}): SlideElement[] | null {
  if (slide.transition === 'morph') return null
  const els = slide.elements
  const byId = new Map(els.map((e) => [e.id, e]))
  const rootOf = (e: SlideElement) => {
    let r = e
    for (let i = 0; i < 32 && r.parentId && byId.has(r.parentId); i++) r = byId.get(r.parentId)!
    return r
  }
  const unitKey = (e: SlideElement) => { const r = rootOf(e); return r.groupId ? `g:${r.groupId}` : `e:${r.id}` }
  const units: { key: string; els: SlideElement[]; first: number; last: number }[] = []
  const idx = new Map<string, number>()
  els.forEach((e, i) => {
    const k = unitKey(e)
    let u = idx.get(k)
    if (u === undefined) { u = units.length; idx.set(k, u); units.push({ key: k, els: [], first: i, last: i }) }
    units[u].els.push(e)
    units[u].last = i
  })
  // a unit interleaved with others cannot be moved as one without changing what paints over what
  for (const u of units) if (u.last - u.first + 1 !== u.els.length) return null
  const { n: before, prefer } = disorderBy(slide, dir, env)
  if (!before) return null
  const hidden = flagged(slide, 'hidden')
  const read = els.filter((e) => !hidden.has(e.id) && readable(e, slide, env))
  const at = layoutOf(read, dir, prefer)
  // a leaf's members share a rank: their order is ambiguous, so the current one stands
  const rankOf = (u: typeof units[number]) => Math.min(Infinity, ...u.els.map((e) => at.get(e.id)?.leaf ?? Infinity))
  const boxes = units.map((u) => u.els.map(influence))
  const moves = units.map((u) => u.els.some(animated))
  const roaming = units.map((u) => u.els.some(roams))
  const n = units.length
  const preds = units.map(() => 0)
  const succ: number[][] = units.map(() => [])
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const touch = (moves[i] && moves[j]) || roaming[i] || roaming[j] || boxes[i].some((a) => boxes[j].some((b) => meets(a, b)))
    if (touch) { succ[i].push(j); preds[j]++ }
  }
  const ranks = units.map((u) => { const r = rankOf(u); return r === Infinity ? -Infinity : r }) // unread units (backgrounds) sink
  const order: number[] = []
  const ready = new Set(units.map((_, i) => i).filter((i) => !preds[i]))
  while (ready.size) {
    let pick = -1
    for (const i of ready) if (pick < 0 || ranks[i] < ranks[pick] || (ranks[i] === ranks[pick] && i < pick)) pick = i
    ready.delete(pick)
    order.push(pick)
    for (const j of succ[pick]) if (!--preds[j]) ready.add(j)
  }
  const next = order.flatMap((i) => units[i].els)
  if (next.length !== els.length || next.every((e, i) => e === els[i])) return null
  return disorder({ ...slide, elements: next }, dir, env) < before ? next : null
}

/** The smallest font size in px a text, table or code element draws. */
function smallestPx(e: SlideElement): number {
  const inline = (html: string) => [...html.matchAll(/font-size:\s*([\d.]+)px/gi)].map((m) => Number(m[1])).filter((v) => v > 0)
  if (e.type === 'text') return Math.min(e.fontSize, ...inline(e.html))
  if (e.type === 'table') return Math.min(e.style.fontSize, ...e.rows.flatMap((r) => r.cells.flatMap((c) => inline(c.html))))
  if (e.type === 'code') return e.fontSize
  return Infinity
}

const normTitle = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** Every finding in the deck, by slide, then most severe, then paint order. */
export function checkDeck(doc: BentoDoc, env: Env = {}): Finding[] {
  const out: (Finding & { paint: number })[] = []
  const text = env.text ?? raw
  const scale = 1280 / (doc.size.width || 1280)
  const W = doc.size.width, H = doc.size.height
  const dir = deckDir(doc)
  const firstWithTitle = new Map<string, number>()
  doc.slides.forEach((slide, slideIndex) => {
    const add = (rule: Rule, level: Level, el: SlideElement | undefined, fixes: FixKind[], more: Partial<Finding> = {}) =>
      out.push({ key: `${rule}:${slide.id}:${el?.id ?? ''}`, rule, level, slideId: slide.id, slideIndex, elId: el?.id, fixes, ...more, paint: el ? slide.elements.indexOf(el) : -1 })
    const hidden = flagged(slide, 'hidden')
    const plainBg = !/gradient|url\(/i.test(slide.background ?? '')

    if (inLinearFlow(slide)) {
      const title = titleOf(slide, text)
      if (!title) {
        const candidate = titleCandidate(slide, text, H)
        add('title', 0, undefined, candidate && !titleEl(slide) ? ['use-title'] : [], candidate ? { candidate } : {})
      } else {
        const k = normTitle(title)
        const first = firstWithTitle.get(k)
        if (first === undefined) firstWithTitle.set(k, slideIndex)
        else add('dup-title', 1, titleEl(slide), [], { other: first })
      }
    }

    // a group is one picture to a reader: one finding, its first member speaking for the rest
    const altByGroup = new Map<string, Finding>()
    let motion: Finding | undefined
    slide.elements.forEach((el, i) => {
      if (hidden.has(el.id)) return
      if (ALT_RULE_TYPES.has(el.type) && el.alt === undefined) {
        const seen = el.groupId ? altByGroup.get(el.groupId) : undefined
        if (seen) {
          seen.ids!.push(el.id)
          seen.fixes = ['decorative'] // several pictures: Add alt text is one at a time, from the canvas
        } else {
          const bleed = el.w * el.h >= 0.9 * W * H
          add('alt', 0, el, bleed ? ['decorative', 'alt-field'] : ['alt-field', 'decorative'], { ids: [el.id] })
          if (el.groupId) altByGroup.set(el.groupId, out[out.length - 1])
        }
      }
      if (el.type === 'text') {
        const empty = emptyText(el, slide, env)
        if (empty) {
          // a placeholder is hidden in the show; a frame child or component part may be a spacer; an empty title is the title rule's
          if (!el.placeholder && !el.component && !el.parentId && el.role !== 'title') add('empty', 1, el, el.locked ? [] : ['delete'])
        } else {
          const below = slide.elements.slice(0, i)
          const box = influence({ ...el, shadow: undefined, blur: undefined } as SlideElement)
          const overPicture = below.some((b) => !hidden.has(b.id) && PICTURE_TYPES.has(b.type) && meets(influence(b), box))
          if (plainBg && !overPicture) {
            const areas = env.areas ? env.areas(el, slide) : undefined
            if (areas !== null) {
              const r = measureContrast(el, slide, 5, areas)
              const large = el.fontSize >= 24 || (el.fontSize >= 18.66 && el.fontWeight >= 700)
              const need = large ? 3 : 4.5
              if (r && r.ratio < need) add('contrast', 0, el, [], { ratio: Math.floor(r.ratio * 100) / 100, need })
            }
          }
        }
        if (!empty && smallestPx(el) * scale < SMALL_PX) add('small', 1, el, [])
      } else if ((el.type === 'table' || el.type === 'code') && smallestPx(el) * scale < SMALL_PX) {
        add('small', 1, el, [])
      }
      if (el.type === 'chart') {
        const o = el.option ?? {}
        const series = Array.isArray(o.series) ? o.series : o.series ? [o.series] : []
        const pie = series.some((s) => (s as { type?: string })?.type === 'pie')
        if (series.length >= 2 && !pie && !o.legend) add('color-only', 1, el, ['legend'])
      }
      const fx = el.fx
      if (fx && (fx.loop || (fx.ambient === 'kenburns' && (fx.ken?.dir ?? 'drift') === 'drift'))) {
        // one per slide: the show's M key (and reduced motion) stills them all at once
        if (motion) motion.count!++
        else { add('motion', 2, el, [], { count: 1 }); motion = out[out.length - 1] }
      }
      if (el.type === 'media' && el.autoplay && !el.controls) add('autoplay', 2, el, ['controls'])
    })

    if (disorder(slide, dir, env)) add('order', 2, undefined, readingOrderFix(slide, dir, env) ? ['order'] : [])
  })
  return out
    .sort((a, b) => a.slideIndex - b.slideIndex || a.level - b.level || a.paint - b.paint || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ paint: _paint, ...f }) => f)
}
