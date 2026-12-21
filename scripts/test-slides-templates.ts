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
import { builtinLayouts, type BentoDoc } from '../slides/src/model.ts'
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
      const extra = l.id === 'tpl-title' ? ['lt-panel'] : []
      return !!b && b.name === l.name && JSON.stringify([...extra, ...b.elements.map((e) => e.id)]) === JSON.stringify(l.elements.map((e) => e.id))
    }), 'each layout keeps its built-in name and element ids (the title adds its panel)')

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
