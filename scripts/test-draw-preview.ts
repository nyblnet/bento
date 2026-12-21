// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: what the still in a saved file shows.  node scripts/test-draw-preview.ts
//
// Every unencrypted save carries a picture of the first page, for thumbnails
// and preview panes that run no script. This rig holds what is drawn:
//
//   1. THE FIRST PAGE, with its words and connectors, and no other page.
//   2. A FIXED BUDGET. Past it the words go, then the picture, and what is
//      left is the title. Nothing is drawn for a drawing too large to fit.
//   3. ONLY DRAWING. Hostile words and colours make no element, attribute or
//      address.
//
// Where it goes in the file, and that an encrypted file has none, is the
// kernel's (test-preview.ts) and is checked in the built app by
// test-draw-boot-browser.mjs. Node 22+; no DOM.
//
// Mutations, each judged by exit code:
//   1. return the first tier whatever its size -> 2 goes red.
//   2. draw doc.pages[doc.pages.length - 1] -> 1 goes red.
//   3. drop the PREVIEW_ITEMS check -> 2 goes red (too many boxes are drawn).

import { PREVIEW_BUDGET, PREVIEW_ITEMS, previewOf } from '../draw/src/preview.ts'
import { starterDoc } from '../draw/src/starter.ts'
import type { DrawDoc, Item } from '../draw/src/model.ts'
import { pageSvg, type Measure } from '../draw/src/svg.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const size = (s: string): number => new TextEncoder().encode(s).length
let measured = 0
const measure: Measure = (text, px) => { measured++; return text.length * px * 0.55 }
const docOf = (shapes: Item[], over: Partial<DrawDoc> = {}): DrawDoc => {
  const d = starterDoc()
  d.pages[0].shapes = shapes
  return { ...d, ...over }
}
const many = (n: number, text: string): Item[] =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: 'rect', x: (i % 40) * 160, y: Math.floor(i / 40) * 100, w: 120, h: 60, text: text && `${text} ${i}` }))
const svgOf = (d: DrawDoc): string => { const p = previewOf(d, measure); return p.tier === 'card' ? '' : p.svg }

H('1. the first page')
{
  const d = starterDoc()
  d.pages.push({ id: 'p-2', name: 'Two', shapes: [{ id: 'z', kind: 'rect', x: 0, y: 0, w: 100, h: 60, text: 'second page only' }] })
  const got = previewOf(d, measure)
  const svg = got.tier === 'card' ? '' : got.svg
  const text = svg.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
  ok(got.tier === 'page' && ['Validate', 'Charge', 'yes'].every((w) => text.includes(w)), `the page is drawn with its words and connectors (${got.tier}, ${size(svg)} bytes)`)
  ok(!text.includes('second'), 'no other page is in it')
  ok((svg.match(/<svg/g) ?? []).length === 1 && svg.startsWith('<svg') && !/<title|<desc/.test(svg), 'it is one svg, with no title element')
}

H('2. a fixed budget')
{
  const boxes = previewOf(docOf(many(300, 'a fairly long label on every one of these shapes')), measure)
  ok(boxes.tier === 'boxes' && size(boxes.svg) <= PREVIEW_BUDGET && !/<text/.test(boxes.svg) && /<(rect|path)/.test(boxes.svg),
    `too large with its words: the shapes are drawn without them (${boxes.tier}, ${boxes.tier === 'card' ? 0 : size(boxes.svg)} bytes)`)
  const card = previewOf(docOf(many(PREVIEW_ITEMS, 'word'), { title: 'Big plan' }), measure)
  ok(card.tier === 'card' && card.title === 'Big plan', `too large even so: the title (${card.tier})`)
  measured = 0
  const huge = previewOf(docOf(many(PREVIEW_ITEMS + 1, 'word')), measure)
  ok(huge.tier === 'card' && measured === 0, `a drawing past ${PREVIEW_ITEMS} items is not drawn at all (${huge.tier}, ${measured} words measured)`)
  ok(previewOf(docOf([]), measure).tier === 'card', 'an empty first page is the title')
  const wide = docOf(Array.from({ length: 20 }, (_, i) => ({ id: `w${i}`, kind: 'rect', x: i * 900, y: 0, w: 800, h: 800, text: '漢'.repeat(1200) })))
  const drawn = pageSvg(wide.pages[0], () => { throw new Error('no edges') }, measure, { pad: 40 }).svg
  ok(drawn.length < PREVIEW_BUDGET && size(drawn) > PREVIEW_BUDGET && previewOf(wide, measure).tier === 'boxes',
    `the budget counts bytes, not characters (${drawn.length} characters, ${size(drawn)} bytes: ${previewOf(wide, measure).tier})`)
}

H('3. only drawing')
{
  const evil = '"><script>x</script><img src=https://example.test/a onerror=x>'
  const d = docOf([
    { id: evil, kind: evil, x: 0, y: 0, w: 100, h: 60, text: evil, fill: 'url(https://example.test/f)', stroke: evil },
    { id: 'e', kind: 'edge', from: { el: evil }, to: { x: 400, y: 10 }, text: evil, stroke: 'url(https://example.test/s)' },
  ])
  d.pages[0].bg = 'red;background:url(https://example.test/b)'
  const svg = svgOf(d)
  const tags = new Set([...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]))
  ok(svg.length > 0 && [...tags].every((x) => ['svg', 'g', 'path', 'rect', 'text', 'tspan'].includes(x)), `only drawing elements (${[...tags]})`)
  ok(!/<[^>]*(\son|href|style=|url\(|example)/i.test(svg) && previewOf(d, measure).bg === '#F7F8FA', 'no handler, link, style or address in any tag, and the paper is a colour')
}

console.log(`\ntest-draw-preview: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
