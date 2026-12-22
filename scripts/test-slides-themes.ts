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

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DeckTheme } from '../slides/src/themes.ts'
import {
  applyChartPalette, builtinLayouts, defaultChart, defaultShape, defaultTable, defaultText, instantiateLayout, newDoc, parseDoc,
  type BentoDoc, type Slide, type SlideElement,
} from '../slides/src/model.ts'
import { paletteOf, parseThemeRef, resolveRef } from '../slides/src/palette.ts'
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
  ok(BUILTIN_THEMES.length === 8, `eight themes (${BUILTIN_THEMES.length})`)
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
      for (const b of BUILTIN_THEMES) {
        if (b === a) continue
        const e = JSON.parse(json(d)) as BentoDoc
        applyTheme(e, b)
        applyTheme(e, a)
        if (canon(e) !== A) bad.push(`${a.id}→${b.id}`)
      }
    }
    ok(bad.length === 0, `${name}: A → B → A is A for every pair of themes${bad.length ? ' — not for ' + bad.slice(0, 8).join(', ') : ''}`)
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
        const pv = previewDoc(d, s, th)
        const want = real.slides[i]
        const els = (x: Slide) => x.elements.map((e) => [(e as { color?: unknown }).color, (e as { fill?: unknown }).fill])
        if (pv.slides[0].background !== want.background || json(els(pv.slides[0])) !== json(els(want))) off.push(`${th.id}#${i + 1}`)
      })
    }
    ok(off.length === 0, `${name}: every tile shows each slide exactly as the click colours it${off.length ? ' — not ' + off.slice(0, 8).join(', ') + ` (${off.length})` : ''}`)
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
    for (const b of BUILTIN_THEMES) {
      if (b === a) continue
      const d = starterCopy()
      applyTheme(d, a)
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

// type-only use, so the import is checked
const _t: DeckTheme | undefined = BUILTIN_THEMES[0]
void _t

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
