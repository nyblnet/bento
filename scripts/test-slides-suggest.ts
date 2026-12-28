#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Suggest layouts (slides/src/suggest.ts): the rule-based, offline designer.
//
//   node scripts/test-slides-suggest.ts
//
// WHAT THIS PROVES. The census reads a slide's content the way a person
// would (roles first, then: a number is a stat, a “…” is a quote, a short line
// under a chart is its caption, the one big line up top is the title); each
// kind of slide gets the arrangement it calls for first; and EVERY candidate on
// EVERY fixture keeps the promises the feature rests on — the same elements in
// the same order with the same content, only geometry and slot typography
// written (colour and shadow on the full-bleed one only), the background
// untouched, everything inside the slide, nothing overlapping, pinned things
// byte-identical, groups and frames moved as one, no text overflowing its box
// (by the injected measure), and no "no change" offered. Output is
// deterministic, apply equals preview, and canSuggest says no where there is
// nothing to arrange. A text measure stub stands in for the renderer.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  builtinLayouts, defaultChart, defaultCode, defaultImage, defaultShape, defaultTable, defaultText, emptySlide, instantiateLayout,
  type BentoDoc, type Slide, type SlideElement, type TextElement,
} from '../slides/src/model.ts'
import { applyArrangement, canSuggest, census, PATCH_KEYS, previewSlide, suggestArrangements, type Arrangement, type Measure } from '../slides/src/suggest.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// ---- the stub measure: roughly a proportional face, wrapped at the box width
const plain = (html: string) => html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')
const listCount = (html: string) => (html.match(/<li\b/gi) ?? []).length
const measure: Measure = (els: TextElement[]) => els.map((e) => {
  const chars = plain(e.html).length
  const lines = Math.max(1, Math.ceil(((chars + 2 * listCount(e.html)) * 0.55 * e.fontSize) / Math.max(1, e.w)))
  return Math.ceil(lines * e.fontSize * e.lineHeight)
})

function mkDoc(width: number, height: number): BentoDoc {
  return {
    format: 'bento/slides', version: 1, docId: 'doc-suggest', title: 'Suggest',
    size: { width, height },
    theme: { background: '#FFFFFF', color: '#1E2A3A', accent: '#F7A600', fontFamily: 'system-ui' },
    slides: [],
  } as unknown as BentoDoc
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const LOREM = 'Rule-based suggestions read the content on the slide and propose arrangements that fit it, measured, without sending anything anywhere.'

let n = 0
const id = (p: string) => `${p}${++n}`
const txt = (html: string, p: Partial<TextElement> = {}) => defaultText({ id: id('t'), html, align: 'left', valign: 'top', ...p })
const sl = (els: SlideElement[], p: Partial<Slide> = {}): Slide => emptySlide({ id: id('slide'), elements: els, ...p })

/** Fixtures for one page size, scaled from a 1280×720 sketch. */
function fixtures(doc: BentoDoc): Record<string, Slide> {
  const W = doc.size.width, H = doc.size.height
  const X = (v: number) => Math.round((v * W) / 1280), Y = (v: number) => Math.round((v * H) / 720)
  const title = (html = 'Quarterly results') => txt(html, { x: X(80), y: Y(40), w: X(1000), h: Y(80), fontSize: 44, fontWeight: 700 })
  const body = (html: string, x = 80, y = 160, w = 1000, h = 200) => txt(html, { x: X(x), y: Y(y), w: X(w), h: Y(h), fontSize: 24 })
  const img = () => defaultImage(PNG, { id: id('i'), x: X(700), y: Y(380), w: X(400), h: Y(300) })
  return {
    stat: sl([txt('42%', { x: X(100), y: Y(100), w: X(300), h: Y(100), fontSize: 48 }), body('of decks are made the night before', 100, 400, 600, 80)]),
    titleOnly: sl([title('A short title')]),
    quote: sl([body('“Simplicity is the ultimate sophistication, said nobody in a meeting.”', 100, 100, 900, 200), body('— Leonardo, probably', 100, 400, 600, 60)]),
    chartCaption: sl([defaultChart({ series: [] }, { id: id('c'), x: X(100), y: Y(100), w: X(500), h: Y(300) }), body('Revenue by quarter', 100, 410, 500, 40)]),
    titleBodyImage: sl([img(), title(), body('Short point about growth.', 80, 160, 500, 200)]),
    titleBulletsImage: sl([title(), body('<ul><li>One thing</li><li>Another thing</li><li>A third thing</li></ul>', 80, 160, 500, 300), img()]),
    titleThree: sl([title('Three ideas'), body('First idea, said simply.', 80, 140, 1000, 80), body('Second idea, said simply.', 80, 240, 1000, 80), body('Third idea, said simply too.', 80, 340, 1000, 80)]),
    longBody: sl([title('A lot to say'), body(`${Array(W === H ? 29 : 16).fill(LOREM).join(' ')}`, 80, 140, 1000, 300)]),
    impossible: sl([title('Too much'), body('x'.repeat(3000), 80, 140, 500, 300), body('y'.repeat(3000), 640, 140, 500, 300)]),
    pinned: (() => {
      const locked = defaultShape('ellipse', { id: id('s'), x: X(1180), y: Y(20), w: X(60), h: Y(60), locked: true })
      const rotated = defaultShape('rect', { id: id('s'), x: X(1180), y: Y(640), w: X(60), h: Y(40), rotation: 20 })
      const comp = defaultShape('rect', { id: id('s'), x: X(20), y: Y(650), w: X(40), h: Y(40), component: { id: 'k1', key: 'a', main: true } })
      return sl([title(), body('Short point about growth.', 80, 300, 500, 200), img(), locked, rotated, comp])
    })(),
    groups: (() => {
      // three cards from the built-in layout, pushed out of place
      const ly = builtinLayouts(doc.size).find((l) => l.id === 'layout-three-cards')!
      const s = instantiateLayout(ly)
      s.id = id('slide')
      for (const e of s.elements) {
        if (e.type === 'text' && e.role === 'title') e.html = 'Three cards'
        else if (e.type === 'text') e.html = `Card text for ${e.role}`
        if (e.groupId === 'l3c-g2') e.y += Y(40)
        if (e.groupId === 'l3c-g3') { e.x -= X(40); e.y -= Y(30) }
      }
      return s
    })(),
    frame: (() => {
      const f = defaultShape('rect', { id: id('frame'), x: X(600), y: Y(300), w: X(300), h: Y(200), layout: { dir: 'col', gap: 8, pad: [8, 8, 8, 8] } })
      const a = txt('In a frame', { x: X(608), y: Y(308), w: X(284), h: Y(60), fontSize: 20, parentId: f.id })
      const b = txt('Also in it', { x: X(608), y: Y(376), w: X(284), h: Y(60), fontSize: 20, parentId: f.id })
      const f2 = defaultShape('rect', { id: id('frame'), x: X(100), y: Y(300), w: X(300), h: Y(200), layout: { dir: 'col', gap: 8, pad: [8, 8, 8, 8] } })
      const c = txt('Second frame', { x: X(108), y: Y(308), w: X(284), h: Y(60), fontSize: 20, parentId: f2.id })
      return sl([title('Two frames'), f, a, b, f2, c])
    })(),
    fullBleedish: sl([defaultImage(PNG, { id: id('i'), x: X(100), y: Y(100), w: X(500), h: Y(400) }), title('Into the wild'), body('A short line', 700, 300, 400, 60)]),
    themed: (() => {
      // starter-deck text is theme-bound: colour from a palette slot, size from a token
      const t = title('Into the wild')
      t.themeRefs = { color: 'tx1', fontSize: '$type.title' }
      const b = body('A short line', 700, 300, 400, 60)
      b.themeRefs = { color: 'tx1' }
      return sl([defaultImage(PNG, { id: id('i'), x: X(100), y: Y(100), w: X(500), h: Y(400) }), t, b])
    })(),
    rtl: sl([
      img(),
      title('النتائج الفصلية'),
      body('نما الإيراد في كل المناطق هذا الربع.', 80, 160, 500, 200),
    ].map((e) => (e.type === 'text' ? { ...e, align: 'right' as const } : e))),
    wideCode: sl([title('Install'), defaultCode({ id: id('code'), x: X(80), y: Y(140), w: X(900), h: Y(300), fontSize: 22, content: 'npx bento init my-deck --template quarterly-review --force' })]),
    wideTable: sl([title('Regional results'), defaultTable({ id: id('tbl'), x: X(80), y: Y(160), w: X(1100), h: Y(200) })]),
    layoutList: (() => {
      // a built-in Title + content slide, filled in, with a picture added
      const s = instantiateLayout(builtinLayouts(doc.size).find((l) => l.id === 'layout-title-content')!)
      s.id = id('slide')
      for (const e of s.elements) {
        if (e.type !== 'text') continue
        if (e.role === 'title') e.html = 'What we learned'
        if (e.role === 'body') e.html = '<ul><li>Ship smaller</li><li>Measure first</li><li>Ask the users</li></ul>'
      }
      s.elements.push(defaultImage(PNG, { id: id('i'), x: X(860), y: Y(420), w: X(300), h: Y(200) }))
      return s
    })(),
    dark: sl([title('On dark'), body('Kept colours.', 80, 160, 600, 100)], { background: '#101820' }),
    placeholder: (() => {
      const ly = builtinLayouts(doc.size).find((l) => l.id === 'layout-title')!
      const s = instantiateLayout(ly)
      s.id = id('slide')
      ;(s.elements.find((e) => e.id === 'lt-title') as TextElement).html = 'Hello'
      s.elements.forEach((e) => { if (e.type !== 'text') return; e.x += 30; e.y -= 200 })
      return s
    })(),
  }
}

const docs = [mkDoc(1280, 720), mkDoc(1600, 900), mkDoc(1080, 1080)]

console.log('\ncensus\n')
{
  const doc = docs[0]
  const f = fixtures(doc)
  const kinds = (s: Slide) => census(s, doc).items.map((i) => i.kind).join(',')
  ok(kinds(f.titleBulletsImage) === 'title,bullets,picture', `title + bullets + picture (${kinds(f.titleBulletsImage)})`)
  ok(kinds(f.stat) === 'stat,body', `a number is a stat (${kinds(f.stat)})`)
  ok(kinds(f.quote) === 'quote,attribution', `“…” is a quote, — its attribution (${kinds(f.quote)})`)
  ok(kinds(f.chartCaption) === 'figure,caption', `a short line under a chart is its caption (${kinds(f.chartCaption)})`)
  const roled = sl([txt('Big words', { x: 80, y: 40, w: 600, h: 80, fontSize: 60 }), txt('42', { x: 80, y: 300, w: 400, h: 80, fontSize: 20, role: 'title' })])
  ok(kinds(roled) === 'body,title', `a role wins over every heuristic (${kinds(roled)})`)
  ok(kinds(f.placeholder) === 'title,subtitle', `an empty placeholder counts by its role (${kinds(f.placeholder)})`)
  const c = census(f.pinned, doc)
  ok(c.pinned.length === 3, `locked, rotated and component elements are pinned (${c.pinned.length})`)
  const g = census(f.groups, doc)
  ok(g.items.filter((i) => i.kind === 'block' && i.move === 'translate').length === 3, 'each card group is one translate-only block')
  const fr = census(f.frame, doc)
  ok(fr.items.filter((i) => i.kind === 'block').map((i) => i.ids.length).join(',') === '3,2', 'a frame and its children are one block')
  const ruled = instantiateLayout(builtinLayouts(doc.size).find((l) => l.id === 'layout-title-content')!)
  ok(census(ruled, doc).chrome.join() === 'ltc-rule', 'a known layout rule is chrome')
}

/** The invariants every candidate keeps. */
function invariants(label: string, s: Slide, doc: BentoDoc, list: Arrangement[]) {
  const W = doc.size.width, H = doc.size.height
  const before = JSON.parse(JSON.stringify(s)) as Slide
  const c = census(s, doc)
  const pinnedIds = new Set(c.pinned.flatMap((p) => p.ids))
  let bad: string[] = []
  for (const a of list) {
    const after = previewSlide(s, a)
    const why = (m: string) => bad.push(`${a.id}: ${m}`)
    if (JSON.stringify(s) !== JSON.stringify(before)) why('previewSlide mutated the slide')
    if (after.elements.map((e) => e.id).join() !== s.elements.map((e) => e.id).join()) why('ids or order changed')
    if (after.background !== s.background || after.id !== s.id) why('slide fields changed')
    for (const k of Object.keys(after) as Array<keyof Slide>) if (k !== 'elements' && JSON.stringify(after[k]) !== JSON.stringify(s[k])) why(`slide.${k} changed`)
    for (const [i, e] of after.elements.entries()) {
      const o = s.elements[i] as unknown as Record<string, unknown>
      const r = e as unknown as Record<string, unknown>
      for (const k of new Set([...Object.keys(o), ...Object.keys(r)])) {
        if (PATCH_KEYS.includes(k)) continue
        if (k === 'themeRefs') {
          // a link may only go where its path was written
          const was = (o.themeRefs ?? {}) as Record<string, string>, now = (r.themeRefs ?? {}) as Record<string, string>
          const written = Object.keys(a.patch[e.id] ?? {})
          for (const path of new Set([...Object.keys(was), ...Object.keys(now)])) {
            const cut = written.some((w) => path === w || path.startsWith(`${w}.`))
            if (cut ? path in now : was[path] !== now[path]) why(`${e.id}.themeRefs.${path} ${cut ? 'kept on a written path' : 'changed'}`)
          }
          continue
        }
        if (JSON.stringify(o[k]) !== JSON.stringify(r[k])) why(`${e.id}.${k} changed`)
      }
      if (a.id !== 'full-bleed' && (JSON.stringify(o.color) !== JSON.stringify(r.color) || JSON.stringify(o.shadow) !== JSON.stringify(r.shadow))) why(`${e.id} colour/shadow changed`)
      if (pinnedIds.has(e.id) && JSON.stringify(o) !== JSON.stringify(r)) why(`pinned ${e.id} changed`)
    }
    for (const k of Object.keys(a.patch)) for (const pk of Object.keys(a.patch[k])) if (!PATCH_KEYS.includes(pk)) why(`patch writes ${pk}`)
    // geometry: placed boxes are inside the slide and do not overlap
    const placed = after.elements.filter((e) => a.patch[e.id])
    for (const e of placed) if (e.x < -0.5 || e.y < -0.5 || e.x + e.w > W + 0.5 || e.y + e.h > H + 0.5) why(`${e.id} leaves the slide`)
    const blocks = new Map<string, string>()
    for (const it of c.items) for (const i of it.ids) blocks.set(i, it.ids[0])
    const fullBleedImg = a.id === 'full-bleed' ? placed.find((e) => e.type === 'image')?.id : undefined
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const p = placed[i], q = placed[j]
      if (blocks.get(p.id) && blocks.get(p.id) === blocks.get(q.id)) continue
      if (p.id === fullBleedImg || q.id === fullBleedImg) continue
      const ow = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), oh = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)
      if (ow > 2 && oh > 2) why(`${p.id} overlaps ${q.id}`)
    }
    // blocks: members keep offsets and sizes
    for (const it of c.items.filter((i) => i.move === 'translate')) {
      const ds = it.ids.map((i) => {
        const o = s.elements.find((e) => e.id === i)!, r = after.elements.find((e) => e.id === i)!
        if (o.w !== r.w || o.h !== r.h) why(`block member ${i} resized`)
        return `${r.x - o.x},${r.y - o.y}`
      })
      if (new Set(ds).size !== 1) why(`block ${it.ids[0]} members moved apart (${ds.join(' ')})`)
    }
    // no overflow by the measure
    for (const e of placed) if (e.type === 'text' && a.patch[e.id] && measure([e])[0] > e.h + 0.5) why(`${e.id} overflows (${measure([e])[0]} > ${e.h})`)
    // apply == preview
    const applied = JSON.parse(JSON.stringify(s)) as Slide
    applyArrangement(applied, a)
    if (JSON.stringify(applied.elements) !== JSON.stringify(after.elements)) why('applyArrangement differs from previewSlide')
  }
  if (bad.length > 6) bad = [...bad.slice(0, 6), `… ${bad.length - 6} more`]
  ok(bad.length === 0, `${label}: ${list.length} candidates keep every invariant${bad.length ? ' — ' + bad.join('; ') : ''}`)
}

for (const doc of docs) {
  console.log(`\n${doc.size.width}×${doc.size.height}\n`)
  const f = fixtures(doc)
  const ids = (s: Slide) => suggestArrangements(s, doc, measure).map((a) => a.id)
  const top = (s: Slide) => ids(s)[0]
  ok(top(f.stat) === 'big-number', `a stat and its label → Big number first (${ids(f.stat).join(', ')})`)
  ok(top(f.titleOnly) === 'centred-title', `a title alone → Centred title (${ids(f.titleOnly).join(', ')})`)
  ok(top(f.quote) === 'quote', `a quote and its attribution → Quote (${ids(f.quote).join(', ')})`)
  ok(top(f.chartCaption) === 'figure-caption', `a chart and its caption → Figure and caption (${ids(f.chartCaption).join(', ')})`)
  const tbi = ids(f.titleBodyImage)
  ok(['image-left', 'image-right'].includes(tbi[0]) && ['image-left', 'image-right'].includes(tbi[1]), `title + text + picture → image left/right first (${tbi.join(', ')})`)
  ok(tbi.includes('full-bleed'), 'short text over a photo is offered full-bleed')
  ok(!ids(f.titleBulletsImage).includes('full-bleed'), 'bullets are never put over a photo')
  const three = suggestArrangements(f.titleThree, doc, measure)
  const col = three[0]
  ok(col?.id === 'columns', `a title and three parallel texts → Columns (${three.map((a) => a.id).join(', ')})`)
  if (col) {
    const ws = f.titleThree.elements.slice(1).map((e) => col.patch[e.id]?.w)
    ok(ws.every((w) => typeof w === 'number' && w === ws[0]), `three equal widths (${ws.join(', ')})`)
  }
  const g = suggestArrangements(f.groups, doc, measure)
  ok(g[0]?.id === 'columns', `three card groups → Columns (${g.map((a) => a.id).join(', ')})`)
  if (g[0]) {
    const touched = Object.values(g[0].patch).filter((p) => 'w' in p || 'h' in p || 'fontSize' in p)
    const titleId = f.groups.elements.find((e) => e.role === 'title')!.id
    ok(touched.length === 0 || (touched.length === 1 && !!g[0].patch[titleId]), 'card groups are only translated')
  }
  const lb = suggestArrangements(f.longBody, doc, measure).find((a) => a.id === 'title-text')
  const lbEl = f.longBody.elements[1] as TextElement
  const slot = builtinLayouts(doc.size).find((l) => l.id === 'layout-title-content')!.elements.find((e) => e.id === 'ltc-body') as TextElement
  const fs = lb?.patch[lbEl.id]?.fontSize as number | undefined
  ok(!!lb && typeof fs === 'number' && fs < slot.fontSize && fs >= Math.max(14, 0.75 * slot.fontSize) - 1, `a long body shrinks, not below the floor (${fs} of ${slot.fontSize})`)
  ok(!ids(f.impossible).includes('columns'), 'two 3000-character texts are not offered as columns (they cannot fit)')
  ok(!ids(f.fullBleedish).includes('full-bleed') === false, 'a photo below its title is offered full-bleed')
  const fb = suggestArrangements(f.fullBleedish, doc, measure).find((a) => a.id === 'full-bleed')!
  const boxed = structuredClone(f.fullBleedish)
  for (const e of boxed.elements) if (e.type === 'text') { e.boxFill = '#FFFFFF'; e.color = '#111111' }
  const onBox = suggestArrangements(boxed, doc, measure).find((a) => a.id === 'full-bleed')!
  ok(previewSlide(boxed, onBox).elements.every((e) => e.type !== 'text' || e.color === '#111111'), 'text on a background of its own keeps its colour over the photo')
  const fbImg = f.fullBleedish.elements[0]
  ok(!!fb && fb.patch[fbImg.id]?.fit === 'cover' && fb.patch[fbImg.id]?.w === doc.size.width, 'full-bleed covers the slide with the photo')
  const reorder = sl([f.fullBleedish.elements[1], f.fullBleedish.elements[2], f.fullBleedish.elements[0]])
  ok(!ids(reorder).includes('full-bleed'), 'a photo painted over its text is never made full-bleed (order is not changed)')
  for (const [k, s] of Object.entries(f)) invariants(k, s, doc, suggestArrangements(s, doc, measure))
  // theme links: a written colour (or size) is the arrangement's own from then on
  const tfb = suggestArrangements(f.themed, doc, measure).find((a) => a.id === 'full-bleed')
  if (!tfb) ok(false, 'a theme-bound title over a photo is offered full-bleed')
  else {
    const after = previewSlide(f.themed, tfb)
    const [, t, b] = after.elements
    ok(t.type === 'text' && t.color === '#FFFFFF' && !t.themeRefs?.color && !b.themeRefs?.color,
      `full-bleed cuts the palette link on the colour it writes (${JSON.stringify(t.themeRefs)} / ${JSON.stringify(b.themeRefs)})`)
    ok(!('fontSize' in (tfb.patch[t.id] ?? {})) || !t.themeRefs?.fontSize, 'a token-bound size that is rewritten loses its token link')
  }
  // right-to-left text keeps reading from the right
  const rtlIds = new Set(f.rtl.elements.filter((e) => e.type === 'text').map((e) => e.id))
  const rtlAligns = suggestArrangements(f.rtl, doc, measure).flatMap((a) =>
    Object.entries(a.patch).filter(([i, p]) => rtlIds.has(i) && 'align' in p).map(([, p]) => `${a.id}:${p.align}`))
  ok(rtlAligns.length > 0 && rtlAligns.every((x) => !x.endsWith(':left')), `Arabic text is never set align:left (${rtlAligns.join(' ')})`)
  // code and tables are not measured, so they are never narrowed
  for (const k of ['wideCode', 'wideTable'] as const) {
    const el = f[k].elements[1]
    const bad = suggestArrangements(f[k], doc, measure).filter((a) => {
      const p = a.patch[el.id] ?? {}
      return (typeof p.w === 'number' && p.w < el.w) || (typeof p.h === 'number' && p.h !== el.h)
    })
    ok(bad.length === 0, `${k}: no arrangement narrows it or changes its height (${bad.map((a) => `${a.id} w=${a.patch[el.id].w} h=${a.patch[el.id].h}`).join(', ')})`)
  }
  // a list is never made the centred caption under a picture
  const listId = f.layoutList.elements.find((e) => e.type === 'text' && e.role === 'body')!.id
  const asCaption = suggestArrangements(f.layoutList, doc, measure).filter((a) => a.patch[listId]?.align === 'center')
  ok(asCaption.length === 0, `a bulleted body is never centred as a caption (${asCaption.map((a) => a.id).join(', ')})`)
  ok(suggestArrangements(f.dark, doc, measure).every((a) => Object.values(a.patch).every((p) => !('color' in p))), 'a dark slide keeps its colours')
}

console.log('\ndeterminism and no-change\n')
{
  const doc = docs[0]
  const f = fixtures(doc)
  for (const k of ['titleBodyImage', 'stat', 'titleThree', 'groups'] as const) {
    ok(JSON.stringify(suggestArrangements(f[k], doc, measure)) === JSON.stringify(suggestArrangements(f[k], doc, measure)), `${k}: two runs give the same output`)
  }
  for (const k of ['titleBodyImage', 'stat', 'titleThree', 'quote'] as const) {
    const s = JSON.parse(JSON.stringify(f[k])) as Slide
    const first = suggestArrangements(s, doc, measure)[0]
    applyArrangement(s, first)
    const again = suggestArrangements(s, doc, measure).map((a) => a.id)
    ok(!again.includes(first.id), `${k}: once applied, ${first.id} is not offered again (${again.join(', ')})`)
  }
  ok(suggestArrangements(f.titleBodyImage, doc, measure, 2).length === 2, 'limit caps the list')
}

console.log('\ncanSuggest\n')
{
  const doc = docs[0]
  const f = fixtures(doc)
  ok(!canSuggest(sl([]), doc), 'an empty slide: no')
  ok(!canSuggest({ ...f.titleOnly, hover: { type: 'reveal' } }, doc), 'a hover-reveal slide: no')
  const locked = JSON.parse(JSON.stringify(f.titleBodyImage)) as Slide
  locked.elements.forEach((e) => { e.locked = true })
  ok(!canSuggest(locked, doc), 'an all-locked slide: no')
  ok(canSuggest(f.titleBodyImage, doc) && canSuggest(f.stat, doc), 'a slide with content: yes')
  const many = sl([0, 1, 2, 3, 4, 5].map((i) => txt('<ul><li>a</li><li>b</li></ul>', { x: 20 + i * 200, y: 300, w: 180, h: 100 })))
  ok(!canSuggest(many, doc), 'content no arrangement takes (six lists): no')
  const table = sl([defaultTable({ id: id('tbl'), x: 100, y: 100, w: 600, h: 200 }), txt('Table caption', { x: 100, y: 310, w: 600, h: 40, fontSize: 18 })])
  ok(suggestArrangements(table, doc, measure).some((a) => a.id === 'figure-caption'), 'a table with a caption gets Figure and caption')
}

console.log('\nthe editor wiring (source)\n')
{
  const editor = readFileSync(join(root, 'slides/src/editor/editor.ts'), 'utf8')
  const cmd = /\{ id: 'suggest-layouts'[^\n]*/.exec(editor)?.[0] ?? ''
  ok(/when: \(\) => toolFree\(\) && canSuggest\(/.test(cmd), "the 'suggest-layouts' command waits for toolFree (writable, no path edit)")
  ok(!/keys:|match:/.test(cmd), 'it is palette-only (no chord to collide with)')
  const ui = readFileSync(join(root, 'slides/src/editor/suggestui.ts'), 'utf8')
  const calls = [...ui.matchAll(/applyArrangement\(/g)].length
  ok(calls === 1 && /store\.commit\(\(\) => applyArrangement\(/.test(ui), 'suggestui applies only inside one store.commit')
  ok(!/innerHTML/.test(ui), 'suggestui never writes innerHTML')
  ok(/readOnly/.test(ui), 'suggestui refuses a read-only store')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
