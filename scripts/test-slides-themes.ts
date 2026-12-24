#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The theme gallery's restyle (slides/src/themes.ts) and the built-in layouts
// that follow the deck theme (model.ts builtinLayouts).
//
//   esbuild scripts/test-slides-themes.ts --bundle --platform=node --format=esm --outfile=… && node …
//
// WHAT THIS PROVES.
//   1. Every built-in theme is legible: body ink ≥ 7:1, the emphasis pair
//      (Background 2 dark, Text 2 light) ≥ 4.5:1, accent 1 visible on a
//      section slide, the first chart colour visible on the page, and every
//      face one a viewer has (a system family or a face the shell carries).
//   2. The built-in layouts carry a ref on every colour, keep every literal
//      an older shell reads, and given the deck palette paint in it; their
//      greys (now the ink at an opacity) stay within 16 RGB of the old ones.
//   3. A deck made from the OLD layouts (literals only, no refs) restyles
//      completely: every layout colour and slide background follows the
//      theme, while the author's own colour, face and words stay, a chart on
//      the deck palette moves and a chart with its own colours does not, and a
//      component copy is left to follow its main.
//   4. It is deterministic: twice is once on every deck and every theme (the
//      starter deck included — a second click is no edit), A → B → A is A
//      wherever no text had to be rescued, and where it was (the starter)
//      the deck is still A's fixed point and everything that read still
//      reads; the editor's derive pass after it is a fixed point; a tile's
//      preview is what the click gives that slide (light or dark included);
//      a translucent colour the author picked is never bound.
//   5. The starter deck's display token takes the new heading face.
//   6. It is additive: the result round-trips parseDoc and validateDoc finds
//      nothing new; previewDoc leaves its input alone.
//   7. Through the Store it is ONE undo step, and redo brings it back.
//   8. A read-only store does not apply it.
//   (A → B → A is tried on three partners per theme, and the starter's tiles
//      on a third of its slides; `--every` tries them all, the sweep's step.)
//   9. BACKDROPS: a theme with one lays its locked, full-bleed layers at the
//      bottom of every slide on its page or emphasis colour (the inverted
//      starter's ink slides included) and nowhere else; every colour is a
//      ref whose literal is the palette's, so a palette edit recolours them;
//      another theme replaces or removes them and nothing else; a dressed
//      layout carries one through applyLayout and an undressed one drops it;
//      a page-size change refits them; the element ceiling is respected; the
//      paste sanitiser keeps them byte for byte; two collaborators applying
//      the same theme at once converge on one backdrop per slide.

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DeckTheme } from '../slides/src/themes.ts'
import {
  applyChartPalette, builtinLayouts, defaultChart, defaultShape, defaultTable, defaultText, instantiateLayout, newDoc, parseDoc,
  type BentoDoc, type Slide, type SlideElement,
} from '../slides/src/model.ts'
import { keepAlpha, paletteOf, parseThemeRef, resolveRef } from '../slides/src/palette.ts'
import { applyLayout, layoutElementIds } from '../slides/src/model.ts'
import { LIMITS, sanitizeSlide } from '../slides/src/untrusted.ts'
import { MODEL_KEYS } from '../slides/src/modelkeys.generated.ts'
import { SyncState } from '../slides/src/sync/crdt.ts'
import { BUILTIN_FONTS } from '../slides/src/fonts.ts'
import { derive, deriveMemory } from '../slides/src/derive.ts'
import { validateDoc } from '../slides/src/validate.ts'
import { starterDoc } from '../slides/src/starterdeck.ts'
import { Store } from '../slides/src/store.ts'

// themes.ts is loaded as it stands in the tree, at run time, not bundled: it
// and everything it imports resolve in plain node, so on a tree without it
// the rig fails on the missing file by name rather than at bundle time.
const themesModule: typeof import('../slides/src/themes.ts') =
  await import(pathToFileURL(resolve(process.cwd(), 'slides/src/themes.ts')).href)
const { BUILTIN_THEMES, LEGACY_LAYOUT_LITERALS, applyTheme, previewDoc, themeMatches, firstFamily, galleryStyled } = themesModule
// part 2 (backdrops): read off the module, so a tree without them fails its rows, not the bundle
const { dressLayouts, fitBackdrops, redressSlide, tryTheme } = themesModule as unknown as {
  dressLayouts?: (doc: BentoDoc, layouts: Slide[]) => Slide[]
  fitBackdrops?: (doc: BentoDoc) => boolean
  redressSlide?: (doc: BentoDoc, s: Slide) => number
  tryTheme?: (doc: BentoDoc, slide: Slide, th: DeckTheme) => { changed: boolean; preview: BentoDoc }
}

let checks = 0
let failures = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }
const json = (v: unknown) => JSON.stringify(v)
/** JSON with sorted keys and undefined dropped: equal documents, whatever order their keys were written in */
const canon = (v: unknown): string => {
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  const o = v as Record<string, unknown>
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}'
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const theme = (id: string) => BUILTIN_THEMES.find((t) => t.id === id)!
/** the themes `a` is round-tripped through: all of them with --every, else three (a different three each) */
const EVERY = process.argv.includes('--every')
const partners = (a: DeckTheme) => {
  const i = BUILTIN_THEMES.indexOf(a), n = BUILTIN_THEMES.length
  return BUILTIN_THEMES.filter((b, j) => b !== a && (EVERY || [1, 4, 9].includes((j - i + n) % n)))
}
// the starter is built once (it is slow to build) and copied per use
const STARTER = starterDoc()
const starterCopy = (): BentoDoc => clone(STARTER)

// --- colour maths, independent of the app's ----------------------------------
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
/** #RRGGBB[AA] composited on white */
const onWhite = (hex: string) => {
  const a = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1
  return rgb(hex).map((c) => Math.round(255 - a * (255 - c)))
}
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

// validate.ts's system families (a face a viewer has without embedding)
const SYSTEM = new Set(['-apple-system', 'helvetica', 'helvetica neue', 'georgia', 'palatino', 'ui-monospace', 'arial', 'times new roman'])

console.log('\n1. every theme is legible\n')
{
  ok(BUILTIN_THEMES.length === 12, `twelve themes (${BUILTIN_THEMES.length})`)
  ok(new Set(BUILTIN_THEMES.map((t) => t.id)).size === BUILTIN_THEMES.length, 'ids are unique')
  for (const th of BUILTIN_THEMES) {
    const p = th.palette
    const c = (a: string, b: string) => contrast(a, b).toFixed(2)
    ok(contrast(p.tx1, p.bg1) >= 7, `${th.id}: ink on background ≥ 7 (${c(p.tx1, p.bg1)})`)
    ok(contrast(p.tx2, p.bg2) >= 4.5 && contrast('#FFFFFF', p.bg2) >= 4.5, `${th.id}: Text 2 and white on Background 2 ≥ 4.5 (${c(p.tx2, p.bg2)}, ${c('#FFFFFF', p.bg2)})`)
    ok(lum(p.tx2) >= 0.6 && lum(p.bg2) <= 0.2, `${th.id}: Background 2 is dark and Text 2 light (${lum(p.bg2).toFixed(2)} / ${lum(p.tx2).toFixed(2)})`)
    ok(contrast(p.accent1, p.bg2) >= 3, `${th.id}: accent 1 on Background 2 ≥ 3 (${c(p.accent1, p.bg2)})`)
    // Classic IS a new deck's look (amber on white); the rule is for the rest
    if (th.id !== 'classic') ok(contrast(th.chart[0], p.bg1) >= 3, `${th.id}: first chart colour on the background ≥ 3 (${c(th.chart[0], p.bg1)})`)
    ok(th.chart.length === 6 && th.chart[0] === p.accent1, `${th.id}: six chart colours, the first accent 1`)
    ok((['accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const).every((k) => /^#[0-9A-F]{6}$/i.test(p[k])), `${th.id}: all six accents set`)
    for (const stack of [th.heading, th.body]) {
      const fam = firstFamily(stack)
      const face = th.faces?.find((f) => f.family.toLowerCase() === fam)
      ok(SYSTEM.has(fam) || (!!face && face.asset in BUILTIN_FONTS), `${th.id}: "${fam}" is a system family or a face the shell carries`)
    }
    for (const f of th.faces ?? []) ok(f.asset in BUILTIN_FONTS, `${th.id}: face ${f.asset} is built in`)
  }
  ok(themeMatches(newDoc(), theme('classic')), 'a new deck is Classic')
  // which theme a deck wears is read from its look: no two may look alike
  const alike: string[] = []
  for (const a of BUILTIN_THEMES) {
    const d = newDoc()
    applyTheme(d, a)
    for (const b of BUILTIN_THEMES) if (b !== a && themeMatches(d, b)) alike.push(`${a.id}~${b.id}`)
  }
  ok(alike.length === 0, `no two themes share a fingerprint${alike.length ? ': ' + alike.join(', ') : ''}`)

  // the backdrops: every stop, with the glow and the pattern over it at their
  // strongest, held to the same rules as the flat colour (independent maths)
  type Layer = { base: { angle: number; shift: number }; glow?: { alpha: string }; motif?: { ink: string; alpha: string } }
  const withBackdrop = BUILTIN_THEMES.filter((t) => (t as { backdrop?: unknown }).backdrop)
  ok(withBackdrop.length >= 3, `at least three themes carry a backdrop (${withBackdrop.map((t) => t.id).join(', ')})`)
  /** HSL lightness shift, as the palette defines it, re-derived here */
  const shift = (hex: string, k: number) => {
    const [r, g, b] = rgb(hex).map((v) => v / 255)
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
    let h = 0, sat = 0
    if (d) {
      sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
      h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : mx === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6
    }
    const t = k / 100
    const nl = Math.max(0, Math.min(1, t > 0 ? l + (1 - l) * t : l + l * t))
    const q = nl < 0.5 ? nl * (1 + sat) : nl + sat - nl * sat, pp = 2 * nl - q
    const hue = (x: number) => { if (x < 0) x += 1; if (x > 1) x -= 1; return x < 1 / 6 ? pp + (q - pp) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? pp + (q - pp) * (2 / 3 - x) * 6 : pp }
    const out = sat ? [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)] : [nl, nl, nl]
    return '#' + out.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
  }
  const over = (top: string, alpha: string, under: string) => {
    const a = parseInt(alpha, 16) / 255
    const [t, u] = [rgb(top), rgb(under)]
    return '#' + t.map((c, i) => Math.round(a * c + (1 - a) * u[i]).toString(16).padStart(2, '0')).join('')
  }
  /** every surface a word can sit on: each stop, alone and under the glow and the pattern */
  const surfaces = (slot: string, layer: Layer, ink: string, accent: string) => {
    const out: string[] = []
    for (const stop of [slot, shift(slot, layer.base.shift)]) {
      out.push(stop)
      if (layer.glow) out.push(over(accent, layer.glow.alpha, stop))
      if (layer.motif) out.push(over(layer.motif.ink === 'ink' ? ink : accent, layer.motif.alpha, stop))
    }
    return out
  }
  for (const th of withBackdrop) {
    const p = th.palette
    const bd = (th as unknown as { backdrop: { page: Layer; emphasis?: Layer } }).backdrop
    const min = (fg: string, bgs: string[]) => Math.min(...bgs.map((b) => contrast(fg, b)))
    const page = surfaces(p.bg1, bd.page, p.tx1, p.accent1)
    ok(min(p.tx1, page) >= 7, `${th.id}: ink ≥ 7 on every stop of the page backdrop (${min(p.tx1, page).toFixed(2)})`)
    ok(min(th.chart[0], page) >= 3, `${th.id}: the first chart colour ≥ 3 on every page stop (${min(th.chart[0], page).toFixed(2)})`)
    const emph = surfaces(p.bg2, bd.emphasis ?? { base: { angle: 0, shift: 0 } }, p.tx2, p.accent1)
    ok(min(p.tx2, emph) >= 4.5 && min('#FFFFFF', emph) >= 4.5, `${th.id}: Text 2 and white ≥ 4.5 on every emphasis stop (${min(p.tx2, emph).toFixed(2)}, ${min('#FFFFFF', emph).toFixed(2)})`)
    ok(min(p.accent1, emph) >= 3, `${th.id}: accent 1 ≥ 3 on every emphasis stop (${min(p.accent1, emph).toFixed(2)})`)
  }
}

console.log('\n2. built-in layouts carry refs and follow the palette\n')
const OLD_GREYS: Record<string, string> = { '#1E2A3ACA': '#45566B', '#1E2A3AB3': '#586A80', '#1E2A3A7A': '#8A98AB', '#1E2A3A13': '#F3F0EA' }
{
  const size = { width: 1280, height: 720 }
  const plain = builtinLayouts(size)
  const def = builtinLayouts(size, paletteOf(newDoc()))
  ok(json(plain) === json(def), 'with the default palette the layouts are exactly what they are without one')
  let leaves = 0, bad: string[] = []
  for (const ly of plain) {
    if (!parseThemeRef(ly.themeRefs?.background ?? '')) bad.push(`${ly.id}.background`)
    for (const el of ly.elements) {
      for (const k of ['color', 'fill'] as const) {
        const v = (el as unknown as Record<string, unknown>)[k]
        if (typeof v !== 'string' || v === 'transparent') continue
        leaves++
        if (!parseThemeRef(el.themeRefs?.[k] ?? '')) bad.push(`${el.id}.${k}`)
      }
    }
  }
  ok(leaves > 20 && bad.length === 0, `every colour on a built-in carries a ref (${leaves} leaves${bad.length ? '; missing: ' + bad.join(', ') : ''})`)
  let greys = 0, far = 0
  for (const ly of plain) for (const el of ly.elements) for (const k of ['color', 'fill'] as const) {
    const v = (el as unknown as Record<string, unknown>)[k]
    if (typeof v === 'string' && OLD_GREYS[v]) { greys++; if (dist(onWhite(v), rgb(OLD_GREYS[v])) > 16) far++ }
  }
  ok(greys >= 8 && far === 0, `${greys} greys, each within 16 RGB of the literal it replaced on white`)
  const mid = theme('midnight').palette
  const pal = { ...paletteOf(newDoc()), ...mid }
  const dark = builtinLayouts(size, pal)
  ok(dark.every((ly, i) => ly.id === plain[i].id && ly.elements.every((e, j) => e.id === plain[i].elements[j].id && e.x === plain[i].elements[j].x && e.w === plain[i].elements[j].w && e.role === plain[i].elements[j].role)),
    'ids, frames and roles do not depend on the palette')
  const sec = dark.find((l) => l.id === 'layout-section')!
  ok(sec.background === mid.bg2 && dark.find((l) => l.id === 'layout-title')!.background === mid.bg1, 'given a palette, backgrounds are Background 1 and (section) Background 2')
  const title = dark.find((l) => l.id === 'layout-title')!.elements.find((e) => e.id === 'lt-title') as { color: string }
  ok(title.color === mid.tx1, `a title is the deck's ink (${title.color})`)
  const sub = dark.find((l) => l.id === 'layout-title')!.elements.find((e) => e.id === 'lt-sub') as { color: string }
  ok(sub.color.toUpperCase() === mid.tx1.toUpperCase() + 'CA', `a subtitle is the deck's ink, dimmed (${sub.color})`)
}

/** A deck as the OLD built-ins made it: the literals, old greys, no refs. */
function legacySlide(id: string, fill: Record<string, string> = {}): Slide {
  const ly = builtinLayouts({ width: 1280, height: 720 }).find((l) => l.id === id)!
  const s = instantiateLayout(ly)
  delete s.themeRefs
  for (const el of s.elements) {
    const e = el as unknown as Record<string, unknown>
    delete e.themeRefs
    for (const k of ['color', 'fill']) if (typeof e[k] === 'string' && OLD_GREYS[e[k] as string]) e[k] = OLD_GREYS[e[k] as string]
    if (el.type === 'text' && fill[el.id]) el.html = fill[el.id]
  }
  return s
}

function legacyDeck(): BentoDoc {
  const doc = newDoc()
  doc.docId = 'legacy'
  doc.modified = '2026-01-01T00:00:00.000Z'
  const title = legacySlide('layout-title', { 'lt-title': 'Quarterly review', 'lt-sub': 'p {{page}}' })
  title.id = 's-title'
  const state = clone(title)
  state.id = 's-title-state'
  state.stateOf = 's-title'
  const sec = legacySlide('layout-section', { 'lsec-title': 'Part one' })
  sec.id = 's-sec'
  const cards = legacySlide('layout-three-cards', { 'l3c-title': 'Three things' })
  cards.id = 's-cards'
  const body = legacySlide('layout-title-content', { 'ltc-title': 'Numbers' })
  body.id = 's-body'
  body.elements.push(
    defaultShape('rect', { id: 'mine', fill: '#12AB34' }),
    defaultText({ id: 'comic', y: 560, html: 'hand-set', fontFamily: "'Comic Sans MS', cursive", color: '#1E2A3A' }),
    { ...defaultChart(applyChartPalette({ xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' }, series: [{ type: 'bar', data: [1, 2] }] }, doc.theme)), id: 'chart-default' },
    { ...defaultChart({ color: ['#123456', '#654321'], series: [{ type: 'bar', data: [1, 2] }] }), id: 'chart-custom' },
    defaultTable({ id: 'tbl' }, doc.theme),
    defaultShape('rect', { id: 'main', fill: '#F7A600', groupId: 'gm', component: { id: 'cmp', key: 'k1', main: true } }),
    defaultShape('rect', { id: 'copy', fill: '#F7A600', x: 900, groupId: 'gc', component: { id: 'cmp', key: 'k1' } }),
  )
  doc.slides = [title, state, sec, cards, body]
  return doc
}

const el = (d: BentoDoc, sid: string, id: string) => d.slides.find((s) => s.id === sid)!.elements.find((e) => e.id === id) as unknown as Record<string, any>

console.log('\n3. a deck from the old layouts restyles completely\n')
{
  const doc = legacyDeck()
  const html0 = doc.slides.map((s) => s.elements.map((e) => (e as { html?: string }).html ?? '')).join('|')
  const mid = theme('midnight')
  const res = applyTheme(doc, mid)
  ok(res.upgraded > 0 && res.bound > 0, `old layout colours upgraded (${res.upgraded}) and deck colours adopted (${res.bound})`)
  const pal = paletteOf(doc)
  let unbound: string[] = [], wrong: string[] = []
  const known = new Set(builtinLayouts().flatMap((l) => l.elements.map((e) => e.id)))
  for (const s of doc.slides) {
    if (!s.themeRefs?.background) unbound.push(`${s.id}.background`)
    else if (resolveRef(s.themeRefs.background, pal)!.toLowerCase() !== s.background.toLowerCase()) wrong.push(`${s.id}.background`)
    for (const e of s.elements) {
      if (!known.has(e.id)) continue
      for (const k of ['color', 'fill'] as const) {
        const v = (e as unknown as Record<string, unknown>)[k]
        if (typeof v !== 'string' || v === 'transparent') continue
        const ref = e.themeRefs?.[k]
        if (!ref) { unbound.push(`${s.id}/${e.id}.${k}`); continue }
        const want = resolveRef(ref, pal)!.slice(0, 7).toLowerCase()
        if (v.slice(0, 7).toLowerCase() !== want) wrong.push(`${s.id}/${e.id}.${k}=${v}≠${want}`)
      }
    }
  }
  ok(unbound.length === 0, `every layout-owned colour and slide background is bound${unbound.length ? ': ' + unbound.join(', ') : ''}`)
  ok(wrong.length === 0, `…and resolved in the new palette${wrong.length ? ': ' + wrong.join(', ') : ''}`)
  ok(doc.slides.find((s) => s.id === 's-sec')!.background === mid.palette.bg2, 'the section slide is Background 2')
  ok(el(doc, 's-title', 'lt-title').color === mid.palette.tx1, 'the title is the new ink')
  ok(el(doc, 's-title', 'lt-sub').color.toUpperCase() === mid.palette.tx1.toUpperCase() + 'CA' && el(doc, 's-title', 'lt-sub').themeRefs.color === 'tx1 /a',
    `the old slate subtitle is the new ink, dimmed (${el(doc, 's-title', 'lt-sub').color})`)
  ok(el(doc, 's-title-state', 'lt-title').color === mid.palette.tx1, 'an interactive state restyles with its parent')
  ok(el(doc, 's-body', 'mine').fill === '#12AB34' && !el(doc, 's-body', 'mine').themeRefs, "the author's own green is kept and unbound")
  ok(el(doc, 's-body', 'comic').fontFamily === "'Comic Sans MS', cursive", "the author's own face is kept")
  ok(el(doc, 's-body', 'comic').color === mid.palette.tx1, '…while its default ink follows the theme')
  ok(doc.slides.map((s) => s.elements.map((e) => (e as { html?: string }).html ?? '')).join('|') === html0, 'no words change (fields included)')
  ok(json(el(doc, 's-body', 'chart-default').option.color) === json(mid.chart), 'a chart on the deck palette takes the new one')
  ok(json(el(doc, 's-body', 'chart-custom').option.color) === json(['#123456', '#654321']), 'a chart with its own colours keeps them')
  ok(!el(doc, 's-body', 'copy').themeRefs && el(doc, 's-body', 'main').themeRefs?.fill === 'accent1', 'a main is bound; its copy gets no refs of its own (it follows the main)')
  const tbl = el(doc, 's-body', 'tbl')
  ok(tbl.style.headerBg === mid.palette.bg2 && tbl.style.headerColor === mid.palette.tx2, 'a table header is the emphasis pair')
  ok(el(doc, 's-title', 'lt-title').fontFamily === mid.heading && el(doc, 's-cards', 'l3c-card1').fontFamily === mid.body, 'titles take the heading face, body text the body face')
  ok(doc.theme.chartPalette?.[0] === mid.chart[0] && doc.theme.table?.headerBg === mid.palette.bg2, 'new charts and tables will use the theme')
  ok(doc.fonts?.some((f) => f.asset === 'builtin:instrument-sans') === true, "the theme's face is declared (a built-in, no bytes)")
}

console.log('\n4. deterministic\n')
{
  const a = legacyDeck()
  applyTheme(a, theme('midnight'))
  const once = json(a)
  applyTheme(a, theme('midnight'))
  ok(json(a) === once, 'applying a theme twice is applying it once')
  applyTheme(a, theme('paper'))
  ok(json(a) !== once, '…another theme changes the deck')
  ok(!a.fonts?.some((f) => f.asset === 'builtin:instrument-sans'), "a built-in face nothing names any more is not declared")
  applyTheme(a, theme('midnight'))
  ok(json(a) === once, 'midnight → paper → midnight is midnight')
  for (const th of BUILTIN_THEMES) {
    const d = legacyDeck()
    applyTheme(d, th)
    const mem = deriveMemory(d)
    derive(d, mem)
    ok(derive(d, deriveMemory(d)) === false, `${th.id}: the derive pass after it is a fixed point`)
  }
}

console.log('\n4b. deterministic on every deck, and the tile shows the click\n')
{
  const decks: Array<[string, () => BentoDoc]> = [['starter', starterCopy], ['new', newDoc], ['legacy', legacyDeck]]
  for (const [name, mk] of decks) {
    const twice: string[] = []
    for (const th of BUILTIN_THEMES) {
      const d = mk()
      applyTheme(d, th)
      const once = json(d)
      applyTheme(d, th)
      if (json(d) !== once) twice.push(th.id)
    }
    ok(twice.length === 0, `${name}: applying any theme twice is applying it once${twice.length ? ' — not for ' + twice.join(', ') : ''}`)
  }
  for (const [name, mk] of decks.filter(([n]) => n !== 'starter')) {
    const bad: string[] = []
    for (const a of BUILTIN_THEMES) {
      const d = mk()
      applyTheme(d, a)
      const A = canon(d)
      for (const b of partners(a)) {
        const e = JSON.parse(json(d)) as BentoDoc
        applyTheme(e, b)
        applyTheme(e, a)
        if (canon(e) !== A) bad.push(`${a.id}→${b.id}`)
      }
    }
    ok(bad.length === 0, `${name}: A → B → A is A for ${EVERY ? 'every pair' : 'a sample of pairs'} of themes${bad.length ? ' — not for ' + bad.slice(0, 8).join(', ') : ''}`)
  }
  // the gallery's fingerprint: a deck wears a theme once it has been applied
  ok(galleryStyled(newDoc()) === null && galleryStyled(starterCopy()) === null, 'a new deck and the starter wear no gallery theme yet')
  for (const th of BUILTIN_THEMES) {
    const d = starterCopy()
    applyTheme(d, th)
    if (galleryStyled(d)?.id !== th.id) ok(false, `${th.id}: the restyled deck reads as wearing it (${galleryStyled(d)?.id})`)
  }
  ok(true, 'every restyled starter deck reads as wearing its theme')
  // the tile is the click: which way round the theme goes is the deck's call
  for (const [name, mk] of decks) {
    const off: string[] = []
    for (const th of BUILTIN_THEMES) {
      const d = mk()
      const real = JSON.parse(json(d)) as BentoDoc
      applyTheme(real, th)
      d.slides.forEach((s, i) => {
        // without --every a third of the starter's slides per theme (every slide is tried in some theme)
        if (!EVERY && name === 'starter' && (i + BUILTIN_THEMES.indexOf(th)) % 3) return
        const pv = previewDoc(d, s, th)
        const want = real.slides[i]
        const els = (x: Slide) => x.elements.map((e) => [(e as { color?: unknown }).color, (e as { fill?: unknown }).fill])
        if (pv.slides[0].background !== want.background || json(els(pv.slides[0])) !== json(els(want))) off.push(`${th.id}#${i + 1}`)
      })
    }
    ok(off.length === 0, `${name}: every tile shows ${EVERY || name !== 'starter' ? 'each slide' : 'the slide (sampled)'} exactly as the click colours it${off.length ? ' — not ' + off.slice(0, 8).join(', ') + ` (${off.length})` : ''}`)
  }
  // a colour the author picked with its own alpha is theirs, even when its
  // RGB is a palette colour (a white veil stays white, a navy wash navy)
  {
    const d = newDoc()
    const picks = ['rgba(255,255,255,0.5)', '#1E2A3A66', '#FFFFFF80', 'rgba(247, 166, 0, 0.3)']
    picks.forEach((fill, i) => d.slides[0].elements.push(defaultShape('rect', { id: `veil${i}`, fill })))
    applyTheme(d, theme('midnight'))
    const moved = picks.filter((fill, i) => {
      const e = d.slides[0].elements.find((x) => x.id === `veil${i}`) as unknown as { fill: string; themeRefs?: Record<string, string> }
      return e.fill !== fill || !!e.themeRefs?.fill
    })
    ok(moved.length === 0, `translucent colours the author picked are kept and unbound${moved.length ? ' — moved: ' + moved.join(', ') : ''}`)
  }
}

console.log("\n5. the starter deck's type follows\n")
{
  const d = starterDoc()
  const paper = theme('paper')
  const r = applyTheme(d, paper)
  const tok = d.theme.tokens!.set
  ok(tok['font.display'].values.default === paper.heading, `the display token is the heading face (${tok['font.display'].values.default})`)
  ok(tok['font.body'].values.default === paper.body, 'the body token is the body face')
  const bound = d.slides.flatMap((s) => s.elements).filter((e) => e.themeRefs?.fontFamily === '$font.display')
  ok(bound.length > 0 && bound.every((e) => (e as { fontFamily?: string }).fontFamily === paper.heading), `${bound.length} elements bound to it follow`)
  ok(r.charts > 0, `the starter's charts restyle (${r.charts})`)
  ok(!d.fonts?.some((f) => f.family === 'Fraunces'), 'Fraunces is no longer declared once nothing names it')
  // the starter's slides sit on its ink: a dark theme makes them dark, a light one light
  for (const th of BUILTIN_THEMES) {
    const s = starterDoc()
    applyTheme(s, th)
    const dark = s.slides.filter((x) => /^#[0-9a-f]{6}$/i.test(x.background) && lum(x.background) < 0.2).length
    const share = dark / s.slides.length
    ok(th.dark ? share > 0.5 : share < 0.5, `${th.id}: the starter deck comes out ${th.dark ? 'dark' : 'light'}, as the tile shows (${Math.round(share * 100)}% dark slides)`)
    ok(themeMatches(s, th), `${th.id}: …and reads as that theme`)
  }
}

console.log('\n5b. text that read well still reads\n')
{
  // what a text box reads against: the topmost opaque shape under its
  // centre, else the slide (the rule the restyle keeps legible)
  const hex6 = (c: unknown): string | null => {
    if (typeof c !== 'string') return null
    const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c.trim())
    if (m) return m[2] && m[2].toLowerCase() !== 'ff' ? null : '#' + m[1]
    const r = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:[, /]+([\d.]+))?\)$/i.exec(c.trim())
    return r ? '#' + [r[1], r[2], r[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : null
  }
  const ink = (c: unknown) => hex6(typeof c === 'string' ? c.replace(/^(#[0-9a-f]{6})[0-9a-f]{2}$/i, '$1').replace(/^rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)$/i, 'rgb($1,$2,$3)') : c)
  const under = (s: Slide, i: number): string | null => {
    const e = s.elements[i]
    const cx = e.x + e.w / 2, cy = e.y + e.h / 2
    for (let j = i - 1; j >= 0; j--) {
      const b = s.elements[j] as unknown as { type: string; fill?: string; opacity?: number; x: number; y: number; w: number; h: number }
      if (b.type !== 'shape' || (b.opacity ?? 1) < 0.9 || cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h) continue
      const f = hex6(b.fill)
      if (f) return f
    }
    return hex6(s.background)
  }
  const readable = (d: BentoDoc) => {
    const out = new Map<string, boolean>()
    for (const s of d.slides) s.elements.forEach((e, i) => {
      if (e.type !== 'text') return
      const a = ink(e.color), b = under(s, i)
      if (a && b) out.set(`${s.id}/${e.id}`, contrast(a, b) >= 3)
    })
    return out
  }
  const before = readable(starterDoc())
  for (const th of BUILTIN_THEMES) {
    const d = starterDoc()
    // the starter's ids are made fresh per call: compare by position
    const ids = d.slides.map((s) => s.id)
    const b0 = [...readable(d).entries()]
    applyTheme(d, th)
    derive(d, deriveMemory(d))
    const after = readable(d)
    const lost = b0.filter(([k, v]) => v && after.get(k) === false).map(([k]) => k)
    ok(lost.length === 0, `${th.id}: every starter text that read ≥ 3:1 still does${lost.length ? ' — lost: ' + lost.slice(0, 6).join(', ') : ''}`)
    void ids
  }
  // …and after a round trip through every other theme. The starter rescues
  // text a theme would make unreadable, so a round trip can leave that text
  // on the colour it was rescued to; the deck is then still A's own fixed
  // point (another click on A is no edit) and what read still reads.
  const b0 = [...readable(STARTER).entries()]
  for (const a of BUILTIN_THEMES) {
    const lost: string[] = [], notFixed: string[] = []
    // the starter in A, built once per A and copied per B (the starter is slow to restyle)
    const inA = starterCopy()
    applyTheme(inA, a)
    const inAJson = json(inA)
    for (const b of partners(a)) {
      const d = JSON.parse(inAJson) as BentoDoc
      applyTheme(d, b)
      applyTheme(d, a)
      const back = json(d)
      applyTheme(d, a)
      if (json(d) !== back || !themeMatches(d, a)) notFixed.push(b.id)
      derive(d, deriveMemory(d))
      const after = readable(d)
      for (const [k, v] of b0) if (v && after.get(k) === false) lost.push(`${b.id}:${k}`)
    }
    ok(notFixed.length === 0, `${a.id} → any → ${a.id}: another ${a.id} is no edit${notFixed.length ? ' — not via ' + notFixed.join(', ') : ''}`)
    ok(lost.length === 0, `${a.id} → any → ${a.id}: every starter text that read ≥ 3:1 still does${lost.length ? ' — lost: ' + lost.slice(0, 4).join(', ') : ''}`)
  }
  ok(before.size > 50, `the check sees the starter's text (${before.size} boxes)`)
}

console.log('\n6. additive\n')
{
  for (const th of BUILTIN_THEMES) {
    const d = legacyDeck()
    const before = new Set(validateDoc(clone(d)).findings.map((f) => `${f.code}|${f.path ?? ''}`))
    applyTheme(d, th)
    derive(d, deriveMemory(d))
    const back = parseDoc(json(d))
    ok(!!back && json(back) === json(d), `${th.id}: round-trips parseDoc unchanged`)
    const added = validateDoc(clone(d)).findings
      .filter((f) => !before.has(`${f.code}|${f.path ?? ''}`))
      .filter((f) => f.severity !== 'info' || f.code === 'font-not-embedded')
    ok(added.length === 0, `${th.id}: validateDoc finds nothing new${added.length ? ': ' + added.map((f) => f.code + ' ' + f.message).join(' / ') : ''}`)
  }
  const d = legacyDeck()
  const snap = json(d)
  const pv = previewDoc(d, d.slides[2], theme('ember'))
  ok(json(d) === snap, 'previewDoc leaves its input untouched')
  ok(pv.slides.length === 1 && pv.slides[0].background === theme('ember').palette.bg2, 'the preview is the slide, restyled')
  // a theme field is one the format already has
  const keys = (o: object) => Object.keys(o).sort().join(',')
  ok(keys(newDoc().theme) !== '' && Object.keys(d.theme).every((k) => ['background', 'color', 'accent', 'fontFamily', 'codeFontFamily'].includes(k)), 'the input theme had only the newDoc fields')
  const legal = new Set(['background', 'color', 'accent', 'fontFamily', 'codeFontFamily', 'headingFamily', 'palette', 'chartPalette', 'table', 'tokens', 'codePalette'])
  ok(Object.keys(pv.theme).every((k) => legal.has(k)), `the restyle writes only existing theme fields (${keys(pv.theme)})`)
  ok(LEGACY_LAYOUT_LITERALS.size === 7, 'the legacy literal set is the seven the old layouts wrote')
}

console.log('\n7. one undo step\n')
{
  const store = new Store(legacyDeck())
  const steps = () => (store as unknown as { undoStack: unknown[] }).undoStack.length
  const snap = json(store.doc)
  const n = steps()
  store.commit(() => applyTheme(store.doc, theme('terminal')))
  const applied = json(store.doc)
  ok(steps() === n + 1, `one commit is one undo step (${n} → ${steps()})`)
  store.undo()
  const strip = (s: string) => { const o = JSON.parse(s); delete o.modified; return JSON.stringify(o) }
  ok(strip(json(store.doc)) === strip(snap), 'undo restores the deck exactly')
  store.redo()
  ok(strip(json(store.doc)) === strip(applied), 'redo brings the theme back')
}

console.log('\n8. read-only\n')
{
  const store = new Store(legacyDeck())
  store.readOnly = true
  const snap = json(store.doc)
  store.commit(() => applyTheme(store.doc, theme('ember')))
  ok(json(store.doc) === snap, 'a read-only store does not restyle')
}


console.log('\n9. backdrops\n')
{
  const AURORA = theme('aurora'), DUNE = theme('dune')
  const W = 1280, H = 720
  // the reserved ids, written out here: a rename is a format break this rig should see
  const BACKDROP_IDS = ['theme-backdrop', 'theme-backdrop-glow', 'theme-backdrop-motif'] as const
  ok(BACKDROP_IDS.every((id) => layoutElementIds(newDoc()).has(id)), 'the backdrop ids count as layout-owned (an undressed layout drops them)')
  const isBd = (e: SlideElement) => e.role === 'backdrop' && (BACKDROP_IDS as readonly string[]).includes(e.id)
  const slotOf = (s: Slide) => parseThemeRef(s.themeRefs?.background ?? '')
  /** the colour leaves of a backdrop layer: [path, value] */
  const leaves = (e: SlideElement): Array<[string, string]> => {
    const x = e as unknown as { fill?: string; stroke?: string; fillGradient?: { stops: Array<{ color: string }> } }
    const out: Array<[string, string]> = []
    if (x.fill && x.fill !== 'transparent') out.push(['fill', x.fill])
    if (x.stroke && x.stroke !== 'transparent') out.push(['stroke', x.stroke])
    x.fillGradient?.stops.forEach((st, i) => out.push([`fillGradient.stops.${i}.color`, st.color]))
    return out
  }
  /** every leaf bound, its literal what its ref resolves to now */
  const refsTrue = (d: BentoDoc) => {
    const pal = paletteOf(d), bad: string[] = []
    let n = 0
    for (const s of d.slides) for (const e of s.elements.filter(isBd)) for (const [path, v] of leaves(e)) {
      n++
      const ref = e.themeRefs?.[path]
      const want = ref && parseThemeRef(ref) ? keepAlpha(v, resolveRef(ref, pal)!) : null
      if (!want || want.toLowerCase() !== v.toLowerCase()) bad.push(`${s.id}/${e.id}.${path}=${v} (${ref})`)
    }
    return { n, bad }
  }

  // the legacy deck, Aurora on
  const d = legacyDeck()
  const before = clone(d)
  const res = applyTheme(d, AURORA) as { backdrops?: number }
  const dressed = d.slides.filter((s) => s.elements[0]?.id === 'theme-backdrop')
  const want = d.slides.filter((s) => ['bg1', 'bg2'].includes(slotOf(s)?.slot ?? '') && !slotOf(s)?.shift)
  ok(want.length === 5 && dressed.length === want.length, `every slide on Background 1 or 2 starts with the backdrop (${dressed.length}/${want.length})`)
  ok((res.backdrops ?? 0) > 0, `applyTheme counts the layers it laid (${res.backdrops})`)
  const geomOk = dressed.every((s) => s.elements.filter(isBd).every((e) => e.locked === true && e.x === 0 && e.y === 0 && e.w === W && e.h === H && e.rotation === 0 && e.opacity === 1))
  ok(dressed.length > 0 && geomOk, 'each layer is locked, role backdrop, and covers the slide exactly')
  const bdIdx = dressed.map((s) => s.elements.map((e, i) => (isBd(e) ? i : -1)).filter((i) => i >= 0).join())
  ok(dressed.length > 0 && bdIdx.every((x, i) => x === (dressed[i].elements.filter(isBd).length === 2 ? '0,1' : '0')), `the layers are at the bottom, in order (${[...new Set(bdIdx)].join(' / ')})`)
  const sec = d.slides.find((s) => s.id === 's-sec')!
  ok(sec.elements.some((e) => e.id === 'theme-backdrop-glow') && (sec.elements[0] as { fill?: string }).fill === AURORA.palette.bg2, 'the section slide wears the emphasis backdrop, on Background 2')
  const rt = refsTrue(d)
  ok(rt.n >= 15 && rt.bad.length === 0, `every colour of every layer carries a ref and is its literal (${rt.n} leaves${rt.bad.length ? '; ' + rt.bad.slice(0, 4).join(', ') : ''})`)
  const authors = (x: BentoDoc) => x.slides.map((s) => s.elements.filter((e) => !isBd(e)).map((e) => e.id).join())
  ok(json(authors(d)) === json(authors(before)), "the author's elements keep their order")
  {
    const e2 = clone(d)
    for (const s of e2.slides) s.elements = s.elements.filter((e) => !isBd(e))
    const plain = legacyDeck()
    applyTheme(plain, theme('midnight'))
    applyTheme(plain, AURORA)
    ok(canon(e2.slides.map((s) => s.elements.map((e) => e.id))) === canon(plain.slides.map((s) => s.elements.filter((e) => !isBd(e)).map((e) => e.id))), '…and nothing else is added')
  }
  // unbound and author-coloured slides get none
  {
    const x = legacyDeck()
    x.slides[0].background = '#12AB34'
    x.slides[4].background = 'linear-gradient(90deg, #000000, #ffffff)'
    applyTheme(x, AURORA)
    ok(!x.slides[0].elements.some(isBd) && !x.slides[4].elements.some(isBd), "a slide in the author's own colour or gradient gets no backdrop")
  }
  // the inverted starter: its ink slides are its pages
  {
    const st = starterCopy()
    applyTheme(st, AURORA)
    const ink = st.slides.filter((s) => slotOf(s)?.slot === 'tx1' && !slotOf(s)?.shift)
    const ok1 = ink.length > 0 && ink.every((s) => s.elements[0]?.id === 'theme-backdrop')
    const dark = ink.every((s) => lum(((s.elements[0] as { fill?: string }).fill ?? '#ffffff').slice(0, 7)) < 0.2)
    ok(ok1 && dark, `the inverted starter: its ${ink.length} ink slides wear the page backdrop, dark`)
    const paper = st.slides.filter((s) => slotOf(s)?.slot === 'bg1')
    ok(paper.every((s) => !s.elements.some(isBd)), `…and its ${paper.length} paper slides (the minority) stay flat`)
    const r2 = refsTrue(st)
    ok(r2.n > 0 && r2.bad.length === 0, `…every layer's colour bound and resolved (${r2.n} leaves)`)
  }
  // a palette edit afterwards recolours them: they are bound, not painted
  {
    const x = clone(d)
    x.theme.accent = '#FF0066'
    x.theme.background = '#101010'
    derive(x, deriveMemory(x))
    const r3 = refsTrue(x)
    const page = x.slides.find((s) => s.id === 's-title')!
    const glow = page.elements.find((e) => e.id === 'theme-backdrop-glow') as unknown as { fillGradient: { stops: Array<{ color: string }> } }
    ok(r3.n > 0 && r3.bad.length === 0 && (page.elements[0] as { fill?: string }).fill?.toLowerCase() === '#101010' && glow.fillGradient.stops[0].color.toLowerCase() === '#ff006640',
      `a palette edit re-resolves every stop, alpha kept (${glow?.fillGradient.stops[0].color})`)
  }
  // swaps
  {
    const x = clone(d)
    applyTheme(x, theme('classic'))
    const y = legacyDeck()
    applyTheme(y, theme('classic'))
    ok(!x.slides.some((s) => s.elements.some(isBd)) && canon(x) === canon(y), 'Aurora → Classic removes every backdrop, and nothing else differs from Classic alone')
    const z = clone(d)
    const once = json(z)
    applyTheme(z, AURORA)
    ok(json(z) === once, 'Aurora twice is Aurora once')
    applyTheme(z, DUNE)
    ok(z.slides.filter((s) => s.elements[0]?.id === 'theme-backdrop').length === 5 && z.slides.every((s) => s.elements.filter(isBd).length <= 2), 'Aurora → Dune replaces the backdrop on the same slides')
    applyTheme(z, AURORA)
    ok(canon(z) === canon(d), 'Aurora → Dune → Aurora is Aurora')
  }
  // layouts
  {
    if (!dressLayouts) ok(false, 'themes.ts exports dressLayouts')
    else {
      const lys = dressLayouts(d, builtinLayouts(d.size, paletteOf(d)))
      const title = lys.find((l) => l.id === 'layout-title')!, section = lys.find((l) => l.id === 'layout-section')!
      ok(title.elements[0]?.id === 'theme-backdrop' && section.elements[0]?.id === 'theme-backdrop', 'dressLayouts gives the built-ins the deck\'s backdrop')
      ok(json(builtinLayouts(d.size, paletteOf(d))) === json(builtinLayouts(d.size, paletteOf(d))) && !builtinLayouts(d.size).some((l) => l.elements.some(isBd)), '…as copies: the built-ins themselves stay plain')
      // a page slide re-laid on the section layout: one backdrop, the section's
      const x = clone(d)
      const s = x.slides[0]
      s.elements = applyLayout(s, section, layoutElementIds(x))
      const bds = s.elements.filter(isBd)
      ok(bds.length === section.elements.filter(isBd).length && s.elements[0].id === 'theme-backdrop' && (s.elements[0] as { fill?: string }).fill === AURORA.palette.bg2,
        'a dressed layout applied: exactly its backdrop, at the bottom, in its colours')
      // an undressed one (other callers of applyLayout) drops it: never left above the content
      const y = clone(d)
      const s2 = y.slides[0]
      s2.elements = applyLayout(s2, builtinLayouts(y.size, paletteOf(y)).find((l) => l.id === 'layout-title')!, layoutElementIds(y))
      ok(!s2.elements.some(isBd), 'an undressed layout applied drops the backdrop rather than paint it over the content')
      const ins = clone(d)
      ins.slides.push(instantiateLayout(title))
      // (its backdrop: the built-ins' faces are another matter, #1245's)
      const layers = () => json(ins.slides.map((q) => q.elements.filter(isBd)))
      const was = layers()
      applyTheme(ins, AURORA)
      ok(ins.slides.at(-1)!.elements[0]?.id === 'theme-backdrop' && layers() === was, "a slide inserted from a dressed layout already wears the theme's backdrop")
      ok(dressLayouts(legacyDeck(), builtinLayouts()).every((l, i) => json(l) === json(builtinLayouts()[i])), 'on a deck with no backdrop theme the layouts are untouched')
    }
  }
  // page size
  {
    if (!fitBackdrops) ok(false, 'themes.ts exports fitBackdrops')
    else {
      const x = clone(d)
      x.size = { width: 1080, height: 1080 }
      const changed = fitBackdrops(x)
      const all = x.slides.flatMap((s) => s.elements.filter(isBd))
      ok(changed && all.length > 0 && all.every((e) => e.w === 1080 && e.h === 1080), 'a page-size change refits every backdrop to the new page')
      ok(fitBackdrops(x) === false, '…and refitting again changes nothing')
      const y = legacyDeck()
      y.size = { width: 1080, height: 1080 }
      ok(fitBackdrops(y) === false, 'a deck without backdrops is left alone')
    }
  }
  // the element ceiling
  {
    const x = legacyDeck()
    const full = x.slides[0]
    while (full.elements.length < LIMITS.elements) full.elements.push(defaultShape('rect', { id: `f${full.elements.length}` }))
    applyTheme(x, AURORA)
    ok(!full.elements.some(isBd) && full.elements.length === LIMITS.elements, `a slide at the element ceiling (${LIMITS.elements}) gets no backdrop`)
  }
  // the paste path keeps them byte for byte
  {
    const s = d.slides.find((q) => q.id === 's-title')!
    const back = sanitizeSlide(clone(s))
    ok(!!back && canon(back.elements.filter(isBd)) === canon(s.elements.filter(isBd)) && s.elements.filter(isBd).length === 2, 'sanitizeSlide (the paste path) keeps every backdrop layer, every value')
    const m = d.slides.find((q) => q.id === 's-title')!
    const dune = clone(legacyDeck())
    applyTheme(dune, DUNE)
    const motif = dune.slides[0].elements.find((e) => e.id === 'theme-backdrop-motif')
    const back2 = sanitizeSlide(clone(dune.slides[0]))
    ok(!!motif && canon(back2?.elements.find((e) => e.id === 'theme-backdrop-motif')) === canon(motif), '…the pattern path included')
    void m
  }
  // two collaborators apply it at once
  {
    const base = legacyDeck()
    const mk = (actor: string) => {
      const doc = clone(base)
      const st = new SyncState(actor)
      st.adopt(doc as never)
      return { doc, st, shadow: json(doc) }
    }
    const a = mk('aaaa'), b = mk('bbbb')
    const flush = (r: ReturnType<typeof mk>) => { const ops = r.st.diff(JSON.parse(r.shadow), r.doc as never, { text: true }); r.shadow = json(r.doc); return ops }
    applyTheme(a.doc, AURORA)
    applyTheme(b.doc, AURORA)
    const oa = flush(a), ob = flush(b)
    a.st.apply(a.doc as never, ob)
    b.st.apply(b.doc as never, oa)
    const one = a.doc.slides.every((s) => BACKDROP_IDS.every((id) => s.elements.filter((e) => e.id === id).length <= 1))
    ok(canon(a.doc) === canon(b.doc), 'two copies applying Aurora at once converge')
    ok(one && a.doc.slides.filter((s) => s.elements[0]?.id === 'theme-backdrop').length === 5, '…with exactly one of each layer per slide, at the bottom')
    // then one swaps to Dune while the other is still on Aurora: field sets, one backdrop
    applyTheme(a.doc, DUNE)
    const oc = flush(a)
    b.st.apply(b.doc as never, oc)
    ok(canon(a.doc) === canon(b.doc) && b.doc.slides.every((s) => s.elements.filter((e) => e.id === 'theme-backdrop').length <= 1), 'a swap to Dune reaches the other copy as one backdrop per slide')
  }
  // …and two different themes at once: field by field the later write wins, so
  // the backdrop can be a mix; it is the SAME mix on both, and the next theme
  // click is that theme's exactly
  {
    const base = legacyDeck()
    const mk = (actor: string) => {
      const doc = clone(base)
      const st = new SyncState(actor)
      st.adopt(doc as never)
      return { doc, st, shadow: json(doc) }
    }
    const a = mk('aaaa'), b = mk('bbbb')
    const flush = (r: ReturnType<typeof mk>) => { const ops = r.st.diff(JSON.parse(r.shadow), r.doc as never, { text: true }); r.shadow = json(r.doc); return ops }
    applyTheme(a.doc, AURORA)
    applyTheme(b.doc, DUNE)
    const oa = flush(a), ob = flush(b)
    a.st.apply(a.doc as never, ob)
    b.st.apply(b.doc as never, oa)
    ok(canon(a.doc) === canon(b.doc), 'Aurora against Dune at once: the two copies converge')
    applyTheme(a.doc, DUNE)
    const plain = legacyDeck()
    applyTheme(plain, DUNE)
    const layers = (x: BentoDoc) => canon(x.slides.map((s) => s.elements.filter(isBd)))
    ok(layers(a.doc) === layers(plain) && a.doc.slides.some((s) => s.elements.some(isBd)), '…and choosing Dune again leaves exactly Dune\'s backdrop')
  }
  // a background set by hand (every path ends in redressSlide)
  {
    if (!redressSlide) ok(false, 'themes.ts exports redressSlide')
    else {
      const x = clone(d)
      const s = x.slides.find((q) => q.id === 's-title')!
      const set = (v: string, ref?: string) => { s.background = v; s.themeRefs = { ...s.themeRefs }; if (ref) s.themeRefs.background = ref; else delete s.themeRefs.background; return redressSlide(x, s) }
      set(AURORA.palette.bg2, 'bg2')
      ok((s.elements[0] as { fill?: string }).fill === AURORA.palette.bg2 && isBd(s.elements[0]), 'Background 2 chosen: the backdrop is the one for Background 2')
      set(AURORA.palette.accent2, 'accent2')
      ok(!s.elements.some(isBd), 'an accent chosen: no backdrop over it')
      set('#12AB34')
      ok(!s.elements.some(isBd), "a colour of the author's own: no backdrop over it")
      set(AURORA.palette.bg1, 'bg1')
      ok(canon(s.elements) === canon(d.slides.find((q) => q.id === 's-title')!.elements), 'Background 1 again: the backdrop is back as it was')
      // one slide sitting on Background 2 or an accent must not tip which way round the deck goes
      const one = clone(d)
      one.slides = [one.slides[0]]
      one.slides[0].background = AURORA.palette.tx1
      one.slides[0].themeRefs = { background: 'tx1' }
      redressSlide(one, one.slides[0])
      ok(!one.slides[0].elements.some(isBd), 'Text 1 on a one-slide deck is a flat colour, not the page of an inverted deck')
    }
  }
  // an element of the author's holding a reserved id, without the role
  {
    const x = legacyDeck()
    x.slides[0].elements.push(defaultShape('rect', { id: 'theme-backdrop', x: 300, y: 300 }))
    applyTheme(x, AURORA)
    const ids = x.slides[0].elements.map((e) => e.id)
    ok(new Set(ids).size === ids.length && ids.includes('theme-backdrop') && !x.slides[0].elements.some(isBd) && x.slides[1].elements.some(isBd), "an author's element already named theme-backdrop is kept, and its slide gets no second one")
  }
  // the preview and "would it change anything" off one copy
  ok(!!tryTheme && tryTheme(d, d.slides[0], AURORA).changed === false && tryTheme(d, d.slides[0], DUNE).changed === true
    && json(tryTheme(d, d.slides[0], DUNE).preview) === json(previewDoc(d, d.slides[0], DUNE)), 'tryTheme: no change for the theme worn, a change for another, and the same preview')
  // every key a layer carries is one the format defines
  {
    const keys = MODEL_KEYS.element.shape as readonly string[]
    const odd = d.slides.flatMap((s) => s.elements.filter(isBd)).flatMap((e) => Object.keys(e).filter((k) => !keys.includes(k)))
    ok(odd.length === 0 && d.slides.some((s) => s.elements.some(isBd)), `every key on a layer is a shape key of the format${odd.length ? ': ' + [...new Set(odd)].join(', ') : ''}`)
  }
}

console.log('\n10. a backdrop theme is one undo step\n')
{
  const store = new Store(legacyDeck())
  const snap = json(store.doc)
  store.commit(() => applyTheme(store.doc, theme('aurora')))
  const laid = store.doc.slides.filter((s) => s.elements.some((e) => e.role === 'backdrop')).length
  store.undo()
  const strip = (s: string) => { const o = JSON.parse(s); delete o.modified; return JSON.stringify(o) }
  ok(laid === 5 && strip(json(store.doc)) === strip(snap), `undo after Aurora restores the deck exactly, backdrops gone (${laid} slides had one)`)
}

console.log('\n11. the layout that older builds need\n')
{
  const RID = 'layout-theme-backdrop'
  const IDS = ['theme-backdrop', 'theme-backdrop-glow', 'theme-backdrop-motif']
  const ours = (d: BentoDoc) => (d.layouts ?? []).filter((l) => l.id === RID)
  const styled = (id: string, d = legacyDeck()) => { applyTheme(d, theme(id)); return d }
  // what a build released before backdrops knows: only ids some layout holds
  const released = (d: BentoDoc) => new Set([...builtinLayouts(), ...(d.layouts ?? [])].flatMap((l) => l.elements.map((e) => e.id)))
  const relaid = (d: BentoDoc, i: number) => applyLayout(d.slides[i], builtinLayouts(d.size).find((l) => l.id === 'layout-title-content')!, released(d))
  const over = (els: SlideElement[]) => els.some((e) => e.role === 'backdrop')
  for (const id of ['aurora', 'dune', 'blueprint', 'bloom']) {
    const d = styled(id)
    const worn = d.slides.map((s, i) => i).filter((i) => d.slides[i].elements.some((e) => e.role === 'backdrop'))
    const bare = clone(d)
    bare.layouts = (bare.layouts ?? []).filter((l) => l.id !== RID)
    ok(worn.length === 5 && worn.every((i) => !over(relaid(d, i))) && worn.every((i) => over(relaid(bare, i))),
      `${id}: Apply layout in a released build drops the backdrop on all ${worn.length} slides (without the layout it covers them)`)
    ok(json(ours(d)[0]?.elements.map((e) => e.id)) === json(IDS), `${id}: one layout, holding every backdrop id`)
  }
  // never piles up, never touches the author's own
  const d = legacyDeck()
  const mine = instantiateLayout(builtinLayouts(d.size)[1])
  d.layouts = [{ ...mine, id: 'mine', name: 'Mine' }]
  const seen: string[] = []
  for (const id of ['aurora', 'dune', 'aurora', 'classic', 'bloom', 'blueprint', 'blueprint', 'swiss', 'dune']) { applyTheme(d, theme(id)); seen.push((d.layouts ?? []).map((l) => (l.id === RID ? '+' : l.id)).join('')) }
  ok(seen.join(' ') === 'mine+ mine+ mine+ mine mine+ mine+ mine+ mine mine+', `switching themes keeps one, last, and a flat theme takes it away (${seen.join(' ')})`)
  const e = styled('classic', styled('aurora'))
  ok(!('layouts' in e) && !('layouts' in styled('classic')), 'a deck with no layouts of its own is left with none')
  const f = legacyDeck(); f.layouts = []
  ok(json(styled('classic', f).layouts) === '[]', 'a flat theme does not touch an empty list')
  // a deck themed before this, or whose layout was deleted in an older build
  const old = styled('aurora')
  delete old.layouts
  ok(tryTheme!(old, old.slides[0], theme('aurora')).changed, 'without it, a click on the theme worn is a change…')
  const again = styled('aurora', clone(old))
  ok(ours(again).length === 1 && !tryTheme!(again, again.slides[0], theme('aurora')).changed, '…that adds it, once')
  const hand = clone(old)
  redressSlide!(hand, hand.slides.find((s) => s.elements.some((x) => x.role === 'backdrop'))!)
  const sized = clone(old)
  sized.size = { width: 1080, height: 1080 }
  fitBackdrops!(sized)
  ok(ours(hand).length === 1 && canon(ours(hand)) === canon(ours(again)) && ours(sized).length === 1 && ours(sized)[0].elements.every((x) => x.w === 1080 && x.h === 1080),
    'so does dressing one slide, or a page-size change, at the new size')
  // the format: gate, schema keys, one undo step
  const l = ours(again)[0]
  ok(canon(sanitizeSlide(clone(l))) === canon(l), 'the untrusted gate keeps it whole')
  const errs = validateDoc(again).findings.filter((x) => x.severity !== 'info' && json(x).includes('layout-theme'))
  ok(errs.length === 0, `validate() has nothing to say about it${errs.length ? ': ' + json(errs[0]) : ''}`)
  const store = new Store(legacyDeck())
  store.commit(() => applyTheme(store.doc, theme('aurora')))
  const had = ours(store.doc).length
  store.undo()
  const gone = ours(store.doc).length
  store.redo()
  ok(had === 1 && gone === 0 && ours(store.doc).length === 1, 'undo takes it back with the theme, redo returns it')
  // two people at once
  for (const [x, y] of [['aurora', 'aurora'], ['aurora', 'dune'], ['aurora', 'classic'], ['classic', 'blueprint']]) {
    const mk = (actor: string) => { const doc = legacyDeck(); const st = new SyncState(actor); st.adopt(doc as never); return { doc, st, was: json(doc) } }
    const a = mk('aaaa'), b = mk('zzzz')
    const flush = (r: ReturnType<typeof mk>) => { const ops = r.st.diff(JSON.parse(r.was), r.doc as never, { text: true }); r.was = json(r.doc); return ops }
    applyTheme(a.doc, theme(x)); applyTheme(b.doc, theme(y))
    const oa = flush(a), ob = flush(b)
    a.st.apply(a.doc as never, ob); b.st.apply(b.doc as never, oa)
    const covered = a.doc.slides.some((s, i) => s.elements.some((q) => q.role === 'backdrop') && over(relaid(a.doc, i)))
    ok(canon(a.doc) === canon(b.doc) && ours(a.doc).length <= 1, `${x} against ${y} at once: both copies agree, at most one layout`)
    if (x !== 'classic' && y !== 'classic') ok(!covered, '…and a released build still covers nothing, whatever the mix')
    applyTheme(a.doc, theme(y))
    b.st.apply(b.doc as never, flush(a))
    ok(canon(a.doc) === canon(b.doc) && ours(a.doc).length === (y === 'classic' ? 0 : 1), '…and the next theme click settles it')
  }
}

// type-only use, so the import is checked
const _t: DeckTheme | undefined = BUILTIN_THEMES[0]
void _t

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
