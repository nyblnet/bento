#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TextElement box styling (#571: boxFill, boxStroke, boxStrokeWidth, boxRadius,
// boxPadding) — untrusted gate, palette & token binding, schema, compact
// round-trip, CRDT sync and WCAG contrast, DOM-free:
//
//   node scripts/test-slides-text-box-style.ts

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const { sanitizeElement, checkElementProp, withDropReport, TOKEN_KEYS } = await import('../slides/src/untrusted.ts')
const { bindToken, syncTokenRefs, colorUses, adoptColor } = await import('../slides/src/tokens.ts')
const { resolveThemeRefs } = await import('../slides/src/palette.ts')
const { compactDoc, expandDoc } = await import('../slides/src/compact.ts')
const { buildSchema } = await import('../slides/src/schema.ts')
const { SyncState } = await import('../slides/src/sync/crdt.ts')
const { measureContrast } = await import('../slides/src/editor/inspector/contrast.ts')
import type { BentoDoc, TextElement } from '../slides/src/model.ts'

let checks = 0
let failures = 0
const ok = (cond: boolean, msg: string) => {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const baseText = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 't1', type: 'text', x: 100, y: 120, w: 400, h: 120, rotation: 0, opacity: 1,
  html: 'Hello box', fontSize: 28, fontFamily: 'system-ui, sans-serif', fontWeight: 400,
  color: '#111111', align: 'left', valign: 'top', lineHeight: 1.25,
  ...extra,
})

const makeDoc = (elements: unknown[], slideBg = '#ffffff'): BentoDoc => ({
  format: 'bento/slides', version: 1, docId: 'd-box', title: 'Box style test',
  size: { width: 1280, height: 720 },
  theme: {
    background: '#ffffff', color: '#111111', accent: '#f7a600', fontFamily: 'system-ui, sans-serif',
    tokens: {
      modes: ['light', 'dark'], mode: 'light',
      set: {
        'color.box': { type: 'color', values: { light: '#F3F0EA', dark: '#23232A' } },
        'color.border': { type: 'color', values: { light: '#111111', dark: '#F5F5F7' } },
        'space.pad': { type: 'number', values: { light: 14, dark: 20 } },
        'radius.box': { type: 'number', values: { light: 8, dark: 16 } },
        'border.w': { type: 'number', values: { light: 2, dark: 4 } },
      },
    },
  },
  slides: [{ id: 's1', background: slideBg, transition: 'none', notes: '', elements: elements as never }],
} as unknown as BentoDoc)

console.log('\nuntrusted gate\n')
{
  const styled = sanitizeElement(baseText({
    boxFill: '#F3F0EA',
    boxStroke: 'rgba(17, 17, 17, 0.5)',
    boxStrokeWidth: 2,
    boxRadius: 10,
    boxPadding: 16,
    themeRefs: {
      boxFill: 'accent1 /a',
      boxStroke: '$color.border',
      boxStrokeWidth: '$border.w',
      boxRadius: '$radius.box',
      boxPadding: '$space.pad',
    },
  })) as TextElement | null
  ok(!!styled && styled.boxFill === '#F3F0EA', 'valid boxFill accepted')
  ok(!!styled && styled.boxStroke === 'rgba(17, 17, 17, 0.5)', 'valid rgba boxStroke accepted')
  ok(!!styled && styled.boxStrokeWidth === 2 && styled.boxRadius === 10 && styled.boxPadding === 16, 'valid boxStrokeWidth, boxRadius and boxPadding accepted')
  ok(!!styled && styled.themeRefs?.boxFill === 'accent1 /a' && styled.themeRefs?.boxStroke === '$color.border' && styled.themeRefs?.boxPadding === '$space.pad', 'themeRefs for all box keys survive the gate')

  const plain = sanitizeElement(baseText()) as TextElement | null
  ok(!!plain && !('boxFill' in plain) && !('boxStroke' in plain) && !('boxStrokeWidth' in plain) && !('boxRadius' in plain) && !('boxPadding' in plain), 'unstyled text element stays free of box keys')

  const hostileColors = [
    'url(http://h.t/x)',
    'url("https://evil.example/a")',
    '\\75rl(http://h.t/x)',
    'image-set(url(http://h.t/x) 1x)',
    'red; background-image: url(http://h.t/x)',
    'red} body{background:url(http://h.t/x)',
    'expression(alert(1))',
  ]
  for (const bad of hostileColors) {
    const r = withDropReport(() => sanitizeElement(baseText({ boxFill: bad, boxStroke: bad })) as TextElement | null)
    ok(!!r.result && r.result.boxFill === undefined && r.result.boxStroke === undefined, `hostile colour dropped from boxFill & boxStroke: ${bad}`)
  }

  ok(!checkElementProp('text', 'boxStrokeWidth', -1).ok && !checkElementProp('text', 'boxStrokeWidth', 1001).ok && !checkElementProp('text', 'boxStrokeWidth', '2px').ok, 'out-of-range / non-numeric boxStrokeWidth rejected')
  ok(!checkElementProp('text', 'boxRadius', -5).ok && !checkElementProp('text', 'boxRadius', 1e6).ok, 'out-of-range boxRadius rejected')
  ok(!checkElementProp('text', 'boxPadding', -1).ok && !checkElementProp('text', 'boxPadding', 1001).ok, 'out-of-range boxPadding rejected')
  ok(checkElementProp('text', 'boxStrokeWidth', 0).value === 0 && checkElementProp('text', 'boxRadius', 0).value === 0 && checkElementProp('text', 'boxPadding', 0).value === 0, 'zero values allowed for boxStrokeWidth, boxRadius and boxPadding')
  ok(!checkElementProp('shape', 'boxFill', '#F3F0EA').ok && !checkElementProp('shape', 'boxPadding', 12).ok, 'box keys are refused on non-text elements')
}

console.log('\npalette & design tokens\n')
{
  for (const k of ['boxFill', 'boxStroke', 'boxStrokeWidth', 'boxRadius', 'boxPadding']) {
    ok(TOKEN_KEYS.has(k), `TOKEN_KEYS allows ${k}`)
  }

  const d = makeDoc([baseText({
    boxFill: 'rgba(0, 0, 0, 0.5)',
    boxStroke: '#000000',
    boxStrokeWidth: 2,
    boxRadius: 4,
    boxPadding: 8,
    themeRefs: { boxFill: 'accent1 /a', boxStroke: 'accent1' },
  })])
  resolveThemeRefs(d)
  const tx = d.slides[0].elements[0] as TextElement
  ok(tx.boxStroke?.toLowerCase() === '#f7a600', `palette slot resolves boxStroke (${tx.boxStroke})`)
  ok(!!tx.boxFill && tx.boxFill.toLowerCase() !== 'rgba(0, 0, 0, 0.5)' && /80$|0\.5\)$/.test(tx.boxFill), `palette slot resolves boxFill keeping alpha (${tx.boxFill})`)

  const d2 = makeDoc([baseText({ boxFill: '#F3F0EA', boxStroke: '#111111', boxStrokeWidth: 2, boxRadius: 8, boxPadding: 14 })])
  const tx2 = d2.slides[0].elements[0] as TextElement
  ok(bindToken(d2, tx2, 'boxFill', 'color.box'), 'bindToken binds boxFill')
  ok(bindToken(d2, tx2, 'boxStroke', 'color.border'), 'bindToken binds boxStroke')
  ok(bindToken(d2, tx2, 'boxStrokeWidth', 'border.w'), 'bindToken binds boxStrokeWidth')
  ok(bindToken(d2, tx2, 'boxRadius', 'radius.box'), 'bindToken binds boxRadius')
  ok(bindToken(d2, tx2, 'boxPadding', 'space.pad'), 'bindToken binds boxPadding')
  d2.theme.tokens!.mode = 'dark'
  syncTokenRefs(d2, true)
  ok(tx2.boxFill === '#23232A' && tx2.boxStroke === '#F5F5F7', `mode switch updates bound box colours (${tx2.boxFill}, ${tx2.boxStroke})`)
  ok(tx2.boxStrokeWidth === 4 && tx2.boxRadius === 16 && tx2.boxPadding === 20, `mode switch updates bound box numbers (${tx2.boxStrokeWidth}, ${tx2.boxRadius}, ${tx2.boxPadding})`)

  const d3 = makeDoc([baseText({ boxFill: '#123456', boxStroke: '#654321', boxStrokeWidth: 2 })])
  const usesFill = colorUses(d3, '#123456')
  const usesStroke = colorUses(d3, '#654321')
  ok(usesFill.some((u) => u.path === 'boxFill'), 'colorUses finds boxFill')
  ok(usesStroke.some((u) => u.path === 'boxStroke'), 'colorUses finds boxStroke')
  const adopted = adoptColor(d3, '#123456', 'color.adoptedBox')
  ok(adopted === 1 && (d3.slides[0].elements[0] as TextElement).themeRefs?.boxFill === '$color.adoptedBox', 'adoptColor binds boxFill')
}

console.log('\nschema\n')
{
  const root = process.cwd()
  const pkg = JSON.parse(readFileSync(join(root, 'slides/package.json'), 'utf8'))
  const disk = JSON.parse(readFileSync(join(root, 'schema/slides.json'), 'utf8'))
  const built = buildSchema(pkg.version) as Record<string, any>
  const textProps = (disk.$defs?.text?.properties ?? {}) as Record<string, any>
  const builtProps = (built.$defs?.text?.properties ?? {}) as Record<string, any>
  for (const k of ['boxFill', 'boxStroke', 'boxStrokeWidth', 'boxRadius', 'boxPadding']) {
    ok(k in textProps && k in builtProps, `schema/slides.json and buildSchema define text.${k}`)
  }
  ok(textProps.boxStrokeWidth?.minimum === 0 && textProps.boxStrokeWidth?.maximum === 1000, 'schema bounds boxStrokeWidth to [0, 1000]')
  ok(textProps.boxRadius?.minimum === 0 && textProps.boxRadius?.maximum === 1e5, 'schema bounds boxRadius to [0, 100000]')
  ok(textProps.boxPadding?.minimum === 0 && textProps.boxPadding?.maximum === 1000, 'schema bounds boxPadding to [0, 1000]')
}

console.log('\ncompact round-trip\n')
{
  const d = makeDoc([
    baseText({ id: 'styled', boxFill: '#F3F0EA', boxStroke: '#333333', boxStrokeWidth: 2, boxRadius: 12, boxPadding: 16 }),
    baseText({ id: 'plain' }),
  ])
  const compacted = compactDoc(d)
  const cStyled = ((compacted.slides as any[])[0].elements as any[]).find((e) => e.id === 'styled')
  const cPlain = ((compacted.slides as any[])[0].elements as any[]).find((e) => e.id === 'plain')
  ok(cStyled.boxFill === '#F3F0EA' && cStyled.boxStroke === '#333333' && cStyled.boxStrokeWidth === 2 && cStyled.boxRadius === 12 && cStyled.boxPadding === 16, 'compactDoc preserves all 5 box fields on styled text')
  ok(!('boxFill' in cPlain) && !('boxStroke' in cPlain) && !('boxPadding' in cPlain), 'compactDoc omits box fields on unstyled text')
  const expanded = expandDoc(compacted)
  const eStyled = expanded.slides[0].elements.find((e) => e.id === 'styled') as TextElement
  ok(eStyled.boxFill === '#F3F0EA' && eStyled.boxStroke === '#333333' && eStyled.boxStrokeWidth === 2 && eStyled.boxRadius === 12 && eStyled.boxPadding === 16, 'expandDoc restores all 5 box fields')
}

console.log('\nCRDT sync\n')
{
  const init = makeDoc([baseText()])
  const aDoc = structuredClone(init)
  const bDoc = structuredClone(init)
  const a = new SyncState('peer-a')
  const b = new SyncState('peer-b')
  a.adopt(aDoc)
  b.adopt(bDoc)

  const next = structuredClone(aDoc)
  const tx = next.slides[0].elements[0] as TextElement
  tx.boxFill = '#E8F0FE'
  tx.boxStroke = '#1A73E8'
  tx.boxStrokeWidth = 2
  tx.boxRadius = 10
  tx.boxPadding = 14
  const ops1 = a.diff(aDoc, next)
  b.apply(bDoc, ops1)
  const bTx = bDoc.slides[0].elements[0] as TextElement
  ok(bTx.boxFill === '#E8F0FE' && bTx.boxStroke === '#1A73E8' && bTx.boxStrokeWidth === 2 && bTx.boxRadius === 10 && bTx.boxPadding === 14, 'CRDT sync replicates all 5 box fields to peer')

  const cleared = structuredClone(next)
  const txClear = cleared.slides[0].elements[0] as TextElement
  delete txClear.boxFill; delete txClear.boxStroke; delete txClear.boxStrokeWidth; delete txClear.boxRadius; delete txClear.boxPadding
  const ops2 = a.diff(next, cleared)
  b.apply(bDoc, ops2)
  const bCleared = bDoc.slides[0].elements[0] as TextElement
  ok(bCleared.boxFill === undefined && bCleared.boxStroke === undefined && bCleared.boxStrokeWidth === undefined && bCleared.boxRadius === undefined && bCleared.boxPadding === undefined, 'CRDT sync clears deleted box fields on peer')
}

console.log('\nWCAG contrast\n')
{
  const darkSlide = makeDoc([baseText({ color: '#111111' })], '#111111').slides[0]
  const noBox = measureContrast(darkSlide.elements[0], darkSlide)
  ok(!!noBox && noBox.ratio < 1.05, `dark text on dark slide without boxFill reads ~1:1 (${noBox?.ratio.toFixed(2)})`)

  const withBoxSlide = makeDoc([baseText({ color: '#111111', boxFill: '#F3F0EA' })], '#111111').slides[0]
  const withBox = measureContrast(withBoxSlide.elements[0], withBoxSlide)
  ok(!!withBox && withBox.ratio > 15, `dark text on light boxFill over dark slide reads high contrast (${withBox?.ratio.toFixed(2)})`)

  const semiSlide = makeDoc([baseText({ color: '#111111', boxFill: 'rgba(255, 255, 255, 0.5)' })], '#000000').slides[0]
  const semi = measureContrast(semiSlide.elements[0], semiSlide)
  ok(!!semi && semi.ratio > 3 && semi.ratio < 7, `translucent boxFill composites over slide background (${semi?.ratio.toFixed(2)})`)
}

console.log('\nwith themes, shrink-to-fit and Suggest layouts\n')
{
  const { applyTheme, BUILTIN_THEMES } = await import('../slides/src/themes.ts')
  const { fitSignature } = await import('../slides/src/autofit.ts')
  const midnight = BUILTIN_THEMES.find((t) => t.id === 'midnight')!
  const slot = makeDoc([baseText({ boxFill: '#f7a600', boxStroke: '#111111', boxStrokeWidth: 2 })])
  applyTheme(slot, midnight)
  const refs = slot.slides[0].elements[0].themeRefs ?? {}
  ok(!!refs.boxFill && !!refs.boxStroke, 'a box in the deck\'s own colours follows a new theme')
  const own = makeDoc([baseText({ boxFill: '#fdfbf0' })])
  applyTheme(own, midnight)
  const r = measureContrast(own.slides[0].elements[0], own.slides[0])
  ok((own.slides[0].elements[0] as TextElement).boxFill === '#fdfbf0', 'a box colour the author picked stays')
  ok(!!r && r.ratio >= 4.5, `text on it stays readable under a dark theme (${r?.ratio.toFixed(2)})`)

  const doc = makeDoc([])
  const sig = (x: Record<string, unknown>) => fitSignature(baseText(x) as unknown as TextElement, doc)
  ok(sig({ boxPadding: 4 }) !== sig({ boxPadding: 40 }) && sig({ boxStrokeWidth: 1, boxStroke: '#000' }) !== sig({ boxStrokeWidth: 9, boxStroke: '#000' }), 'shrink-to-fit refits when padding or border changes')
  ok(sig({ boxFill: '#fff' }) === sig({ boxFill: '#000' }) && sig({ boxRadius: 1 }) === sig({ boxRadius: 9 }), 'and not when only the paint does')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
