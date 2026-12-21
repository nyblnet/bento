#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Deck templates (slides/src/decktemplates.ts — "New from template…"): every
// template builds, at 16:9 and 4:3, into a document the untrusted gate keeps
// whole and validate() finds nothing in; its colours are a palette fixed
// point; its ids are fresh; its fonts cost no bytes. esbuild-bundled in CI
// (the loader pulls the gate and validate):
//
//   slides/node_modules/.bin/esbuild scripts/test-slides-templates.ts --bundle --platform=node --format=esm --outfile=/tmp/x.mjs && node /tmp/x.mjs
//
// No DOM here, so validate() runs its unmeasured checks; whether the words
// fit their boxes is measured in Chromium by test-slides-templates-browser.mjs.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TEMPLATE_IDS, buildTemplate, templateSlideCount, themedLayouts, deckTemplate } from '../slides/src/decktemplates.ts'
import { parseDocInputReport } from '../slides/src/compactload.ts'
import { resolveThemeRefs } from '../slides/src/palette.ts'
import { builtinLayouts, type BentoDoc, type Slide, type SlideElement, type TextElement, type TableElement, type ChartElement } from '../slides/src/model.ts'
import { BUILTIN_FONTS } from '../slides/src/fonts.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const root = process.cwd()

// validate.ts's SYSTEM_FAMILIES, the subset templates may name
const SYSTEM = new Set(['-apple-system', 'georgia', 'system-ui', 'serif', 'sans-serif'])
// key order is not content: the gate may rebuild an object in its own order
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x)
const first = (stack: string) => stack.split(',')[0].trim().replace(/^['"]|['"]$/g, '')


// --- accessibility (the a11y review's rules, computed here from the palette;
// this rig does not import the checker, so it holds on main alone) ---------
type RGBA = [number, number, number, number]
function rgbaOf(css: string | undefined): RGBA | null {
  const c = (css ?? '').trim().toLowerCase()
  let m = /^#([0-9a-f]{3,4})$/.exec(c)
  if (m) { const d = [...m[1]].map((h) => parseInt(h + h, 16)); return [d[0], d[1], d[2], d.length > 3 ? d[3] / 255 : 1] }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(c)
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)).concat(m[2] ? parseInt(m[2], 16) / 255 : 1) as RGBA
  m = /^rgba?\(([^)]+)\)$/.exec(c)
  if (m) { const p = m[1].split(',').map((x) => parseFloat(x)); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
  if (c === 'transparent' || c === 'none') return [0, 0, 0, 0]
  return null
}
const over = (top: RGBA, under: RGBA, alpha = 1): RGBA => {
  const a = top[3] * alpha
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) as RGBA
}
const chan = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
const lum = (c: RGBA) => 0.2126 * chan(c[0]) + 0.7152 * chan(c[1]) + 0.0722 * chan(c[2])
const wcag = (a: RGBA, b: RGBA) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
type Box = { x: number; y: number; w: number; h: number }
/** The backdrop at a point: the slide's background, then every visible shape below that covers it. */
function backdrop(slide: Slide, below: SlideElement[], px: number, py: number): RGBA | null {
  const base = rgbaOf(slide.background)
  if (!base) return null
  let bg = over(base, [255, 255, 255, 1])
  for (const e of below) {
    if (e.hidden || e.type !== 'shape' || (e as { shape?: string }).shape === 'line') continue
    if (px < e.x || px > e.x + e.w || py < e.y || py > e.y + e.h) continue
    const f = rgbaOf((e as { fill?: string }).fill)
    if (!f) return null
    bg = over(f, bg, e.opacity ?? 1)
  }
  return bg
}
/** The worst ratio of `ink` (with `alpha`) over a 5x5 grid across `box`, composited WCAG-style. */
function worstContrast(slide: Slide, below: SlideElement[], box: Box, ink: string | undefined, alpha = 1, under?: string): number {
  const fg0 = rgbaOf(ink)
  if (!fg0) return 0
  let worst = Infinity
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
    const px = box.x + ((i + 0.5) / 5) * box.w, py = box.y + ((j + 0.5) / 5) * box.h
    let bg = backdrop(slide, below, px, py)
    if (!bg) return 0
    if (under) { const u = rgbaOf(under); if (!u) return 0; bg = over(u, bg) }
    worst = Math.min(worst, wcag(over(fg0, bg, alpha), bg))
  }
  return worst
}
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, 'x').replace(/\s+/g, ' ').trim()
/** WCAG: large = 24px+, or bold (700+) at 18.66px+; large text needs 3:1, the rest 4.5:1. */
const needFor = (px: number, weight: number) => px >= 24 || (px >= 18.66 && weight >= 700) ? 3 : 4.5

/** Every text a slide shows, with the contrast it gets and needs. */
function contrasts(slide: Slide): Array<{ what: string; ratio: number; need: number }> {
  const out: Array<{ what: string; ratio: number; need: number }> = []
  slide.elements.forEach((e, i) => {
    if (e.hidden) return
    const below = slide.elements.slice(0, i)
    if (e.type === 'text') {
      const t = e as TextElement
      if (!plain(t.html)) return
      const inks = [t.color, ...[...t.html.matchAll(/(?:^|[;"\s])color:\s*([^;"]+)/gi)].map((m) => m[1])]
      for (const ink of inks) out.push({ what: `${e.id} "${plain(t.html).slice(0, 24)}"`, ratio: worstContrast(slide, below, e, ink, e.opacity ?? 1), need: needFor(t.fontSize, t.fontWeight ?? 400) })
    } else if (e.type === 'table') {
      const t = e as TableElement
      const st = t.style
      const px = st.fontSize ?? 16
      const rowH = e.h / t.rows.length
      t.rows.forEach((r, k) => {
        const head = t.header && k === 0
        const band = { x: e.x, y: e.y + k * rowH, w: e.w, h: rowH }
        const fill = head ? st.headerBg : (k % 2 === (t.header ? 0 : 1) ? st.zebra : undefined)
        r.cells.forEach((c, ci) => {
          const ink = c.color ?? (head ? st.headerColor : st.color)
          out.push({ what: `${e.id} row ${k} cell ${ci}`, ratio: worstContrast(slide, below, band, ink, e.opacity ?? 1, c.bg ?? fill), need: needFor(px, head || c.bold ? 700 : 400) })
        })
      })
    } else if (e.type === 'chart') {
      // the chart's own words: axis labels and the legend, drawn at charts-lite's 12px over the slide
      const o = (e as ChartElement).option as Record<string, any>
      const inks: Array<[string, string | undefined]> = []
      for (const [k, ax] of [['x', o.xAxis], ['y', o.yAxis]] as const) for (const a of [ax].flat()) if (a) inks.push([`${k} axis labels`, a.axisLabel?.color ?? o.textStyle?.color])
      if (o.legend) inks.push(['legend', o.legend.textStyle?.color ?? o.textStyle?.color])
      for (const [what, ink] of inks) out.push({ what: `${e.id} ${what}`, ratio: ink ? worstContrast(slide, below, e, ink, e.opacity ?? 1) : 0, need: 4.5 })
    }
  })
  return out
}

/** What a reader is read: text with words, pictures, charts, tables. */
const readable = (e: SlideElement) => !e.hidden && (e.type === 'text' ? !!plain((e as TextElement).html) : ['image', 'svg', 'chart', 'table', 'media', 'embed', 'code'].includes(e.type))
/**
 * Pairs in the wrong reading order: b is read after a (paint order) but sits
 * wholly above a, or wholly before it on the same band (left of it, their
 * vertical extents overlapping). Top-to-bottom, left-to-right.
 */
function misordered(slide: Slide): string[] {
  const els = slide.elements.filter(readable)
  const bad: string[] = []
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j]
    const above = b.y + b.h <= a.y + 1
    const sameBand = b.y < a.y + a.h && a.y < b.y + b.h
    const leftOf = sameBand && b.x + b.w <= a.x + 1
    if (above || leftOf) bad.push(`${b.id} before ${a.id}`)
  }
  return bad
}

function accessibility(doc: BentoDoc) {
  const pics = doc.slides.flatMap((s) => s.elements).filter((e) => ['image', 'svg', 'chart'].includes(e.type))
  const noAlt = pics.filter((e) => !(e.alt ?? '').trim())
  ok(noAlt.length === 0, `a11y: every chart and picture has alt text (${pics.length})${noAlt.length ? ': missing on ' + noAlt.map((e) => e.id).join(', ') : ''}`)
  const charts = pics.filter((e) => e.type === 'chart') as ChartElement[]
  ok(charts.every((c) => {
    const o = c.option as { xAxis?: { data?: string[] }; series?: Array<{ name?: string }> }
    return [...(o.xAxis?.data ?? []), ...(o.series ?? []).map((s) => s.name ?? '')].every((w) => (c.alt ?? '').includes(w))
  }), 'a11y: a chart\'s alt names its series and categories')
  const untitled = doc.slides.map((s, i) => [s, i] as const).filter(([s]) => !s.elements.some((e) => e.type === 'text' && e.role === 'title' && !e.hidden && !!plain((e as TextElement).html)))
  ok(untitled.length === 0, `a11y: every slide has a title-role text${untitled.length ? ': not slide ' + untitled.map(([, i]) => i + 1).join(', ') : ''}`)
  const titles = doc.slides.map((s) => plain((s.elements.find((e) => e.type === 'text' && e.role === 'title') as TextElement | undefined)?.html ?? '').toLowerCase())
  const dups = titles.filter((t, i) => t && titles.indexOf(t) !== i)
  ok(dups.length === 0, `a11y: slide titles are distinct${dups.length ? ': ' + dups.join(', ') : ''}`)
  const low = doc.slides.flatMap((s, i) => contrasts(s).filter((c) => !(c.ratio >= c.need)).map((c) => `slide ${i + 1} ${c.what} ${c.ratio.toFixed(2)}:1 < ${c.need}:1`))
  const n = doc.slides.reduce((k, s) => k + contrasts(s).length, 0)
  ok(n > 0 && low.length === 0, `a11y: text contrast ≥ 4.5:1, large ≥ 3:1, against the composited backdrop (${n} texts)${low.length ? ': ' + low.join('; ') : ''}`)
  const order = doc.slides.flatMap((s, i) => misordered(s).map((m) => `slide ${i + 1}: ${m}`))
  ok(order.length === 0, `a11y: layer order is reading order (top-to-bottom, left-to-right)${order.length ? ': ' + order.join('; ') : ''}`)
}

ok(TEMPLATE_IDS.length === 6, `six templates (${TEMPLATE_IDS.join(', ')})`)
const withData = new Set<string>()
let charts = 0

for (const id of TEMPLATE_IDS) {
  for (const size of [{ width: 1280, height: 720 }, { width: 960, height: 720 }]) {
    console.log(`\n${id} at ${size.width}x${size.height}\n`)
    const doc = buildTemplate(id, size)
    const n = doc.slides.length
    ok(n >= 6 && n <= 10 && n === templateSlideCount(id), `${n} slides, as templateSlideCount says`)
    ok(doc.size.width === size.width && doc.size.height === size.height, 'built at the deck size')
    ok(doc.slides.every((s) => s.notes.trim().length >= 40), 'every slide has speaker notes (≥ 40 chars)')
    ok(doc.slides.every((s) => s.transition === 'fade' && !s.stateOf && !s.hidden), 'fade transitions; no states or hidden slides')
    const els = doc.slides.flatMap((s) => s.elements)
    const nCharts = els.filter((e) => e.type === 'chart').length
    if (size.width === 1280) charts += nCharts
    if (els.some((e) => e.type === 'chart' || e.type === 'table')) withData.add(id)
    const outside = els.filter((e) => e.x < 0 || e.y < 0 || e.x + e.w > size.width || e.y + e.h > size.height)
    ok(outside.length === 0, `every element inside the canvas${outside.length ? ': ' + outside.map((e) => e.id).join(', ') : ''}`)
    ok(els.every((e) => !['image', 'media', 'embed', 'svg'].includes(e.type) && !(e as { component?: unknown }).component), 'no media, images, embeds or components')

    // the untrusted gate keeps it whole, and validate() finds nothing
    const parsed = parseDocInputReport(JSON.stringify(doc), { fit: false })
    ok(!!parsed, 'loads through the document gate')
    if (parsed) {
      const r = parsed.report
      ok(r.dropped.length === 0, `zero dropped keys${r.dropped.length ? ': ' + r.dropped.map((d) => `${d.path} (${d.reason})`).join('; ') : ''}`)
      const c = r.findings.counts
      ok(c.error + c.warning + c.info === 0, `validate(): no findings${r.findings.findings.length ? ': ' + r.findings.findings.map((f) => `${f.code} ${f.slide}/${f.element ?? ''} ${f.message}`).join('; ') : ''}`)
      ok(canon(parsed.doc.slides) === canon(doc.slides) && canon(parsed.doc.layouts) === canon(doc.layouts) && canon(parsed.doc.theme) === canon(doc.theme), 'the gate returns slides, layouts and theme unchanged')
    }

    // a palette fixed point: nothing to re-derive, no stale literal
    ok(resolveThemeRefs(structuredClone(doc)) === false, 'resolveThemeRefs is a fixed point (no stale literal)')
    const bound = doc.slides.filter((s) => s.themeRefs?.background).length
    ok(bound === n, `every slide background follows the palette (${bound}/${n})`)

    // ids: unique, fresh, layouts tpl-* with the built-in element ids
    const sids = doc.slides.map((s) => s.id)
    ok(new Set(sids).size === sids.length, 'slide ids unique')
    ok(doc.slides.every((s) => new Set(s.elements.map((e) => e.id)).size === s.elements.length), 'element ids unique within each slide')
    const again = buildTemplate(id, size)
    ok(again.slides.every((s) => !sids.includes(s.id)) && again.docId !== doc.docId, 'a second build mints fresh slide ids and docId')
    const lys = doc.layouts ?? []
    ok(lys.length === builtinLayouts().length && lys.every((l) => l.id.startsWith('tpl-')), `${lys.length} own layouts, all tpl-*`)
    const builtins = builtinLayouts(size)
    ok(lys.every((l) => {
      const b = builtins.find((x) => x.id === l.id.replace(/^tpl-/, 'layout-'))
      const extra = l.id === 'tpl-title' ? ['lt-panel'] : l.id === 'tpl-quote' ? ['lq-title'] : []
      const ids = (xs: string[]) => JSON.stringify([...xs].sort())
      return !!b && b.name === l.name && ids([...extra, ...b.elements.map((e) => e.id)]) === ids(l.elements.map((e) => e.id))
    }), 'each layout keeps its built-in name and element ids (the title adds its panel, the quote its title)')
    // paint order is reading order: the section's kicker, drawn above its title, comes first
    const sec = lys.find((l) => l.id === 'tpl-section')!.elements.map((e) => e.id)
    ok(sec.indexOf('lsec-kicker') < sec.indexOf('lsec-title'), 'the section divider lists its kicker before its title')
    ok(lys.every((l) => l.id === 'tpl-blank' || l.elements.some((e) => e.type === 'text' && e.role === 'title')), 'every template layout but Blank has a title slot')

    // chart data: plain numbers only
    const badData = els.filter((e) => e.type === 'chart').some((e) => ((e as { option: { series: Array<{ type: string; data: unknown[] }> } }).option.series ?? [])
      .some((s) => (s.type === 'bar' || s.type === 'line') && !s.data.every((v) => typeof v === 'number' && Number.isFinite(v))))
    ok(!badData, 'bar and line series hold plain numbers')

    // fonts: built-in faces or system stacks only
    ok((doc.fonts ?? []).every((f) => f.asset.startsWith('builtin:') && f.asset in BUILTIN_FONTS), `fonts are built-in faces (${(doc.fonts ?? []).map((f) => f.family).join(', ') || 'none'})`)
    const declared = new Set((doc.fonts ?? []).map((f) => f.family.toLowerCase()))
    const fams = [...doc.slides, ...lys].flatMap((s) => s.elements).filter((e) => e.type === 'text').map((e) => first((e as { fontFamily?: string }).fontFamily ?? doc.theme.fontFamily).toLowerCase())
    const unknown = [...new Set(fams)].filter((f) => !declared.has(f) && !SYSTEM.has(f))
    ok(unknown.length === 0, `every text face is declared or a system face${unknown.length ? ': ' + unknown.join(', ') : ''}`)

    accessibility(doc)
  }
}

console.log('\nacross the set\n')
ok(charts >= 4, `charts in the set (${charts})`)
for (const id of ['pitch', 'status', 'launch', 'research', 'retro']) ok(withData.has(id), `${id} has a chart or a table`)
const looks = new Set(TEMPLATE_IDS.map((id) => deckTemplate(id).look.accent1))
ok(looks.size === 6, 'six distinct accents — six looks')

console.log('\nthemed layouts\n')
{
  // a built-in that already carries refs (a theme PR binds them) must not leak
  const look = deckTemplate('pitch').look
  const lys = themedLayouts(look, { width: 1280, height: 720 })
  const sec = lys.find((l) => l.id === 'tpl-section')!
  ok(sec.themeRefs?.background === 'bg2', 'the section divider sits on bg2')
  ok(lys.filter((l) => l.id !== 'tpl-section').every((l) => l.themeRefs?.background === 'bg1'), 'the rest sit on bg1')
  ok(lys.flatMap((l) => l.elements).every((e) => e.type !== 'text' || !!e.themeRefs?.color), 'every layout text colour is bound to the palette')
  ok(lys.flatMap((l) => l.elements).filter((e) => e.type === 'shape').every((e) => !!e.themeRefs?.fill), 'every layout shape fill is bound to the palette')
  const launch = themedLayouts(deckTemplate('launch').look, { width: 1280, height: 720 })
  ok(launch.find((l) => l.id === 'tpl-title')?.themeRefs?.background === 'bg2', 'a dark-title look puts its title layout on bg2')
  const doc = buildTemplate('lesson') as BentoDoc
  const title = doc.slides[0].elements.find((e) => e.id === 'lt-title') as { fontFamily?: string } | undefined
  ok(!!title && first(title.fontFamily!) === 'Fraunces', 'titles take the heading face')
}

console.log('\nsource\n')
{
  const gal = readFileSync(join(root, 'slides/src/editor/templategallery.ts'), 'utf8')
  const code = gal.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  ok(!/innerHTML/.test(code), 'templategallery.ts never writes innerHTML')
  ok(/parseDocInputReport\(JSON\.stringify\(next\), \{ live\b/.test(code), 'Use template goes through the document gate with the live deck (identity kept)')
  ok(/store\.readOnly/.test(code), 'the gallery checks store.readOnly')
  const dt = readFileSync(join(root, 'slides/src/decktemplates.ts'), 'utf8')
  ok(!/\bt\(/.test(dt.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'decktemplates.ts has no t() — content stays English')
  ok(!/https?:/.test(dt), 'decktemplates.ts names no URL')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
