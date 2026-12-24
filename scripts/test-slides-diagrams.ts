#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Insert diagram (slides/src/diagrams.ts): SmartArt-style generators that
// emit ordinary grouped shapes, text and connectors.
//
//   esbuild scripts/test-slides-diagrams.ts --bundle --platform=node --format=esm --outfile=… && node …
//
// WHAT THIS PROVES, for every kind at every count it allows.
//   1. Shape: one group (groupId = base, a groupName), ids unique and all
//      `${base}-…`, the member count each kind promises, every box inside the
//      diagram's box and the slide, no NaN anywhere.
//      On 16:9, 4:3, A4 portrait, 9:16 and square slides no two nodes
//      collide (chevrons and Venn circles overlap by design), every member
//      stays in the box and no label drops below 12px.
//   2. Ids are the design: the same options give the same output; one more
//      item keeps every id it had; node i and label i keep their ids across a
//      change of kind; a duplicated slide regenerated with one more item
//      still holds every morph key of the first (so Morph pairs them).
//   3. Colour: every colour literal carries a palette ref and IS what that
//      ref resolves to; a new accent restyles the nodes and the labels keep
//      their ink; label ink beats 3:1 on light, dark and mid-tone palettes
//      and is the better of Text 1 / Background 1.
//   4. Inserted, the document is a fixed point: resolveThemeRefs,
//      canonicalAlphaRefs, routeConnectors and derive change nothing.
//   5. It is additive: the paste gate (sanitizeElement) keeps every element
//      byte for byte and validateDoc finds nothing new.
//   6. A hostile label lands as escaped text.
//   7. Right-to-left puts item 0 on the right.
//   8. Through the Store: one commit, the selection is the diagram, one undo
//      restores the exact prior document and redo brings it back; a
//      read-only store is inert.

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { morphKey, newDoc, type BentoDoc, type ShapeElement, type Slide, type SlideElement, type TextElement } from '../slides/src/model.ts'
import { canonicalAlphaRefs, paletteOf, resolveRef, resolveThemeRefs } from '../slides/src/palette.ts'
import { routeConnectors } from '../slides/src/connectors.ts'
import { derive, deriveMemory } from '../slides/src/derive.ts'
import { validateDoc } from '../slides/src/validate.ts'
import { sanitizeElement, withDropReport } from '../slides/src/untrusted.ts'
import { Store } from '../slides/src/store.ts'

// diagrams.ts is loaded as it stands in the tree, at run time: on a tree
// without it the rig fails on the missing file by name, not at bundle time.
const mod: typeof import('../slides/src/diagrams.ts') =
  await import(pathToFileURL(resolve(process.cwd(), 'slides/src/diagrams.ts')).href)
const { DIAGRAM_KINDS, clampCount, diagramBox, generateDiagram, insertDiagram, contrast, over, VENN_OPACITY } = mod
type Kind = (typeof DIAGRAM_KINDS)[number]['kind']

let checks = 0
let failures = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }
const json = (v: unknown) => JSON.stringify(v)
/** JSON with sorted keys and undefined dropped: equal values, whatever order their keys were written in */
const canon = (v: unknown): string => {
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  const o = v as Record<string, unknown>
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}'
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
/** a document's content: canon without `modified`, which every commit (and
 *  so every undo) restamps to the current millisecond */
const content = (d: BentoDoc): string => canon({ ...d, modified: undefined })

function deck(theme?: Partial<BentoDoc['theme']>, palette?: BentoDoc['theme']['palette']): BentoDoc {
  const d = newDoc()
  d.theme = { ...d.theme, background: '#FFFFFF', color: '#1E2A3A', accent: '#F7A600', ...theme }
  if (palette) d.theme.palette = palette
  else delete d.theme.palette
  d.slides = [{ id: 's1', background: d.theme.background, transition: 'fade', elements: [], notes: '' }]
  return d
}

/** how many members each kind promises for n items */
const expected = (kind: Kind, n: number): number => ({
  process: 2 * n, cycle: 3 * n, timeline: 2 * n + 1, pyramid: 2 * n, matrix: 8,
  columns: 3 * n, funnel: 2 * n, org: 3 * n - 1, venn: 2 * n,
})[kind]

const gen = (doc: BentoDoc, kind: Kind, count: number, extra: Partial<Parameters<typeof generateDiagram>[0]> = {}) =>
  generateDiagram({ kind, count, base: 'dg-test-1', box: diagramBox(doc.size), doc, background: doc.slides[0].background, ...extra })

/** every colour field an element carries (fill/stroke/color), path → value */
function colours(el: SlideElement): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const e = el as unknown as Record<string, unknown>
  for (const k of ['fill', 'stroke', 'color']) if (typeof e[k] === 'string') out.push([k, e[k] as string])
  return out
}

const numbersOk = (v: unknown): boolean => {
  if (typeof v === 'number') return Number.isFinite(v)
  if (Array.isArray(v)) return v.every(numbersOk)
  if (v && typeof v === 'object') return Object.values(v).every(numbersOk)
  return true
}

console.log('\n1. every kind at every count is one well-formed group\n')
{
  const doc = deck()
  const box = diagramBox(doc.size)
  const bad: string[] = []
  let shapes = 0
  for (const { kind, min, max } of DIAGRAM_KINDS) {
    for (let n = min; n <= max; n++) {
      const els = gen(doc, kind, n, { name: 'Name' })
      shapes++
      const ids = els.map((e) => e.id)
      if (new Set(ids).size !== ids.length) bad.push(`${kind}/${n}: duplicate ids`)
      if (!ids.every((id) => id.startsWith('dg-test-1-'))) bad.push(`${kind}/${n}: an id outside the base`)
      if (!els.every((e) => e.groupId === 'dg-test-1' && e.groupName === 'Name')) bad.push(`${kind}/${n}: a member outside the group`)
      if (els.length !== expected(kind, n)) bad.push(`${kind}/${n}: ${els.length} members, expected ${expected(kind, n)}`)
      if (!els.every(numbersOk)) bad.push(`${kind}/${n}: a NaN`)
      for (const e of els) {
        const s = e as ShapeElement
        // a line is drawn between its endpoints, not across its unrotated box
        if (e.type === 'shape' && s.shape === 'line') {
          const rad = (s.rotation * Math.PI) / 180, cx = s.x + s.w / 2, cy = s.y + s.h / 2
          const ends = [-1, 1].map((k) => ({ x: cx + (k * Math.cos(rad) * s.w) / 2, y: cy + (k * Math.sin(rad) * s.w) / 2 }))
          if (!ends.every((p) => p.x >= box.x - 1 && p.x <= box.x + box.w + 1 && p.y >= box.y - 1 && p.y <= box.y + box.h + 1)) bad.push(`${kind}/${n}: ${e.id} ends outside the box`)
          continue
        }
        if (e.x < box.x - 1 || e.y < box.y - 1 || e.x + e.w > box.x + box.w + 1 || e.y + e.h > box.y + box.h + 1) {
          bad.push(`${kind}/${n}: ${e.id} outside the box (${Math.round(e.x)},${Math.round(e.y)} ${Math.round(e.w)}×${Math.round(e.h)})`)
        }
        if (e.w <= 0 || e.h <= 0) bad.push(`${kind}/${n}: ${e.id} is empty`)
      }
      // paint order: shapes, then connectors, then labels
      const rank = (e: SlideElement) => (e.type === 'text' ? 2 : (e as ShapeElement).from ? 1 : 0)
      if (!els.every((e, i) => i === 0 || rank(els[i - 1]) <= rank(e))) bad.push(`${kind}/${n}: paint order`)
    }
  }
  ok(bad.length === 0, `${shapes} diagrams: unique ids in one group, the promised members, inside the box${bad.length ? ' — ' + bad.slice(0, 6).join('; ') : ''}`)
  ok(box.x >= 96 && box.x + box.w <= 1280 - 96 && box.y > 0 && box.y + box.h < 720, `the box keeps a 96px side margin on a 1280×720 slide (${json(box)})`)
  const wide = diagramBox({ width: 1920, height: 1080 })
  ok(wide.x === 144 && wide.w === 1632, `and scales with the slide (${json(wide)})`)
  ok(clampCount('matrix', 7) === 4 && clampCount('venn', 8) === 3 && clampCount('process', 1) === 2 && clampCount('cycle', NaN) === 4, 'counts clamp into each kind’s range')
  const proc = gen(doc, 'process', 4)
  ok(proc.filter((e) => e.type === 'shape').every((e) => (e as ShapeElement).shape === 'path' && /^[MmLlZz0-9\s,.+\-eE]*$/.test((e as ShapeElement).d!)), 'process chevrons are closed paths of plain path data')
  const cyc = gen(doc, 'cycle', 5)
  const links = cyc.filter((e) => (e as ShapeElement).from) as ShapeElement[]
  ok(links.length === 5 && links.every((l, i) => l.from!.el === `dg-test-1-n${i}` && l.to!.el === `dg-test-1-n${(i + 1) % 5}` && l.lineEnd === 'arrow'), 'a cycle’s arrows run node to node and the last wraps to the first')
  const org = gen(doc, 'org', 4)
  const ol = org.filter((e) => (e as ShapeElement).from) as ShapeElement[]
  ok(ol.length === 3 && ol.every((l) => l.shape === 'line' && l.from!.el === 'dg-test-1-n0' && l.from!.side === 'bottom' && l.to!.side === 'top'), 'an org chart’s lines run from the root’s bottom to each child’s top')
}

console.log('\n1b. on every slide shape, nodes never collide and labels stay readable\n')
{
  // process chevrons nest into each other and Venn circles overlap by design
  const separate = (kind: Kind) => kind !== 'process' && kind !== 'venn'
  for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 794, height: 1123 }, { width: 720, height: 1280 }, { width: 1080, height: 1080 }]) {
    const doc = deck()
    doc.size = size
    const box = diagramBox(size)
    const hits: string[] = []
    const out: string[] = []
    const small: string[] = []
    for (const { kind, min, max } of DIAGRAM_KINDS) {
      for (let n = min; n <= max; n++) {
        const els = gen(doc, kind, n)
        const nodes = els.filter((e) => /-n\d+$/.test(e.id))
        if (separate(kind)) for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j]
          if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) hits.push(`${kind}/${n} ${a.id.slice(-2)}×${b.id.slice(-2)}`)
        }
        for (const e of els) {
          if (e.type === 'shape' && (e as ShapeElement).shape === 'line') continue
          if (e.x < box.x - 1 || e.y < box.y - 1 || e.x + e.w > box.x + box.w + 1 || e.y + e.h > box.y + box.h + 1) out.push(`${kind}/${n} ${e.id}`)
          if (e.type === 'text' && (e as TextElement).fontSize! < 12) small.push(`${kind}/${n} ${(e as TextElement).fontSize}px`)
        }
      }
    }
    const tag = `${size.width}×${size.height}`
    ok(hits.length === 0, `${tag}: no two nodes overlap${hits.length ? ' — ' + hits.slice(0, 5).join('; ') : ''}`)
    ok(out.length === 0, `${tag}: every member inside the diagram's box${out.length ? ' — ' + out.slice(0, 5).join('; ') : ''}`)
    ok(small.length === 0, `${tag}: no label below 12px${small.length ? ' — ' + small.slice(0, 5).join('; ') : ''}`)
  }
}

console.log('\n2. ids are stable, so a diagram morphs\n')
{
  const doc = deck()
  const a = gen(doc, 'process', 4), b = gen(doc, 'process', 4)
  ok(json(a) === json(b), 'the same options give the same diagram')
  let grows = true
  for (const { kind, min, max } of DIAGRAM_KINDS) {
    for (let n = min; n < max; n++) {
      const more = new Set(gen(doc, kind, n + 1).map((e) => e.id))
      if (!gen(doc, kind, n).every((e) => more.has(e.id))) { grows = false; console.log(`    ${kind} ${n} → ${n + 1} loses an id`) }
    }
  }
  ok(grows, 'one more item keeps every id (every kind, every count)')
  const kinds = DIAGRAM_KINDS.map((k) => k.kind)
  let across = true
  for (const k1 of kinds) for (const k2 of kinds) {
    const n = Math.max(clampCount(k1, 3), clampCount(k2, 3)) === 3 ? 3 : Math.min(clampCount(k1, 3), clampCount(k2, 3))
    const ids2 = new Set(gen(doc, k2, n).map((e) => e.id))
    for (let i = 0; i < Math.min(clampCount(k1, n), clampCount(k2, n)); i++) {
      if (!ids2.has(`dg-test-1-n${i}`) || !ids2.has(`dg-test-1-t${i}`)) across = false
    }
  }
  ok(across, 'node i and label i keep their ids across a change of kind')
  // duplicate the slide, regenerate the copy with one more item
  doc.slides[0].elements = gen(doc, 'cycle', 4)
  const dup = clone(doc.slides[0])
  dup.id = 's2'
  dup.elements = gen(doc, 'cycle', 5)
  const keys2 = new Set(dup.elements.map(morphKey))
  ok(doc.slides[0].elements.every((e) => keys2.has(morphKey(e))), 'every morph key of the slide survives on its duplicate with one more item')
}

console.log('\n3. colours are the palette’s\n')
{
  const palettes: Array<[string, BentoDoc]> = [
    ['light', deck()],
    ['dark', deck({ background: '#0E1525', color: '#E8EDF5', accent: '#4F8CFF' })],
    ['mid-tone', deck({ background: '#7A8794', color: '#10151C', accent: '#8A9A5B' })],
    ['six accents', deck({}, { accent2: '#2E86AB', accent3: '#A23B72', accent4: '#3B1F2B', accent5: '#F18F01', accent6: '#C73E1D' })],
    ['pale accent', deck({ accent: '#FFF6D5' })],
  ]
  for (const [name, doc] of palettes) {
    const pal = paletteOf(doc)
    const bad: string[] = []
    const weak: string[] = []
    for (const { kind, min, max } of DIAGRAM_KINDS) {
      for (let n = min; n <= max; n++) {
        const els = gen(doc, kind, n)
        const byId = new Map(els.map((e) => [e.id, e]))
        for (const e of els) {
          for (const [path, lit] of colours(e)) {
            if (lit === 'transparent') continue
            const token = e.themeRefs?.[path]
            if (!token || resolveRef(token, pal) !== lit) bad.push(`${kind}/${n} ${e.id}.${path}=${lit} (${token})`)
            if (/^#[0-9a-f]{8}$/i.test(lit)) bad.push(`${kind}/${n} ${e.id}.${path} carries an alpha`)
          }
          if (e.type !== 'text') continue
          const t = e as TextElement
          // the label's ground: its node, or the slide for labels beside the shape
          const node = byId.get(e.id.replace(/-t(\d+)$/, '-n$1')) as ShapeElement | undefined
          // (a translucent node is composited over the slide: that is what the label sits on)
          const ground = kind === 'timeline' || !node ? doc.slides[0].background
            : node.opacity < 1 ? over(node.fill, doc.slides[0].background, node.opacity) : node.fill
          const best = Math.max(contrast(pal.tx1, ground), contrast(pal.bg1, ground))
          const c = contrast(t.color, ground)
          if (c + 1e-9 < best) bad.push(`${kind}/${n} ${e.id}: ink ${t.color} is not the better of Text 1 / Background 1 on ${ground}`)
          if (c < 3) weak.push(`${kind}/${n} ${e.id}: ${c.toFixed(2)}:1 on ${ground}`)
        }
      }
    }
    ok(bad.length === 0, `${name}: every literal is its ref’s colour, and ink is the better of Text 1 / Background 1${bad.length ? ' — ' + bad.slice(0, 4).join('; ') : ''}`)
    ok(weak.length === 0, `${name}: every label reads at 3:1 or better${weak.length ? ' — ' + weak.slice(0, 4).join('; ') : ''}`)
  }
  for (const [name, doc] of [palettes[0], palettes[1]]) {
    const cols = gen(doc, 'columns', 4)
    const panels = cols.filter((e) => /-p\d+$/.test(e.id))
    ok(panels.length === 4 && panels.every((p) => {
      const head = cols.find((e) => e.id === p.id.replace(/-p(\d+)$/, '-n$1'))!
      return p.themeRefs?.fill === head.themeRefs?.fill && p.opacity > 0 && p.opacity <= 0.25
    }), `${name}: comparison panels are a faint wash of their column's own colour (${panels.map((p) => p.opacity)})`)
  }
  const six = palettes[3][1]
  const fills = gen(six, 'process', 6).filter((e) => e.type === 'shape').map((e) => e.themeRefs!.fill)
  ok(json(fills) === json(['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']), `a deck with its own accents uses them in turn (${fills})`)
  const one = gen(palettes[0][1], 'pyramid', 4).filter((e) => e.type === 'shape').map((e) => e.themeRefs!.fill)
  ok(json(one) === json(['accent1 -20%', 'accent1', 'accent1 +20%', 'accent1 +40%']), `a one-accent deck ramps accent 1 dark to light (${one})`)
  // a new accent restyles the diagram; labels keep their ink
  const doc = deck()
  doc.slides[0].elements = gen(doc, 'matrix', 4)
  const inkBefore = doc.slides[0].elements.filter((e) => e.type === 'text').map((e) => (e as TextElement).color)
  doc.theme.accent = '#2E86AB'
  ok(resolveThemeRefs(doc), 'a new accent is a palette change the diagram follows')
  const pal = paletteOf(doc)
  ok(doc.slides[0].elements.filter((e) => e.type === 'shape').every((e) => (e as ShapeElement).fill === resolveRef(e.themeRefs!.fill, pal)), 'every node now wears the new accent')
  ok(json(doc.slides[0].elements.filter((e) => e.type === 'text').map((e) => (e as TextElement).color)) === json(inkBefore), 'and the labels keep their ink')
}

console.log('\n4. an inserted diagram is a fixed point\n')
{
  for (const kind of DIAGRAM_KINDS.map((k) => k.kind)) {
    const doc = deck()
    doc.slides[0].elements = gen(doc, kind, clampCount(kind, 5))
    const before = json(doc)
    const r = [resolveThemeRefs(doc), canonicalAlphaRefs(doc), routeConnectors(doc.slides[0]), derive(doc, deriveMemory(doc))]
    ok(r.every((x) => x === false) && json(doc) === before, `${kind}: resolveThemeRefs, canonicalAlphaRefs, routeConnectors and derive change nothing (${r})`)
  }
}

console.log('\n5. the format already holds it\n')
{
  const doc = deck()
  const plain = clone(doc)
  const dropped: string[] = []
  for (const { kind, max } of DIAGRAM_KINDS) {
    const els = gen(doc, kind, max)
    for (const el of els) {
      const { result, dropped: d } = withDropReport(() => sanitizeElement(clone(el)))
      if (d.length || canon(result) !== canon(el)) dropped.push(`${kind} ${el.id}: ${json(d)}`)
    }
    doc.slides[0].elements.push(...els.map((e) => ({ ...e, id: e.id.replace('dg-test-1', `dg-${kind}`), groupId: `dg-${kind}`, ...((e as ShapeElement).from ? { from: { ...(e as ShapeElement).from!, el: (e as ShapeElement).from!.el.replace('dg-test-1', `dg-${kind}`) }, to: { ...(e as ShapeElement).to!, el: (e as ShapeElement).to!.el.replace('dg-test-1', `dg-${kind}`) } } : {}) })) as SlideElement[])
  }
  ok(dropped.length === 0, `the paste gate keeps every member byte for byte${dropped.length ? ' — ' + dropped.slice(0, 3).join('; ') : ''}`)
  const base = new Set(validateDoc(plain, { measure: false }).findings.map((f) => f.code))
  const extra = validateDoc(doc, { measure: false }).findings.filter((f) => !base.has(f.code))
  ok(extra.length === 0, `validateDoc finds nothing new on a slide of every kind${extra.length ? ' — ' + extra.slice(0, 3).map((f) => `${f.code}: ${f.message}`).join('; ') : ''}`)
}

console.log('\n6. labels are text\n')
{
  const doc = deck()
  const els = gen(doc, 'process', 2, { labels: ['<img src=x onerror=alert(1)>', 'R&D "plan"'] })
  const t0 = els.find((e) => e.id === 'dg-test-1-t0') as TextElement
  const t1 = els.find((e) => e.id === 'dg-test-1-t1') as TextElement
  ok(t0.html === '&lt;img src=x onerror=alert(1)&gt;', `a hostile label lands escaped (${t0.html})`)
  ok(t1.html === 'R&amp;D &quot;plan&quot;', `ampersands and quotes too (${t1.html})`)
  const blank = gen(doc, 'process', 3, { labels: ['A'] }).filter((e) => e.type === 'text').map((e) => (e as TextElement).html)
  ok(json(blank) === json(['A', '2', '3']), `missing labels are numbered (${blank})`)
}

console.log('\n7. right-to-left\n')
{
  const doc = deck()
  for (const kind of ['process', 'timeline', 'columns'] as Kind[]) {
    const nodes = gen(doc, kind, 4, { mirror: true }).filter((e) => /-n\d+$/.test(e.id))
    const xs = nodes.map((e) => e.x)
    ok(xs.every((x, i) => i === 0 || x < xs[i - 1]), `${kind}: item 0 is the rightmost and items run leftward (${xs.map(Math.round)})`)
  }
  const ltr = gen(doc, 'process', 3).filter((e) => /-n\d+$/.test(e.id)).map((e) => e.x)
  ok(ltr.every((x, i) => i === 0 || x > ltr[i - 1]), 'left-to-right runs rightward')
  const chev = gen(doc, 'process', 3, { mirror: true })
  ok(chev.filter((e) => e.type === 'shape').every((e) => e.flipX === true) && chev.filter((e) => e.type === 'text').every((e) => !e.flipX), 'mirrored chevrons point left; their text is never flipped')
}

console.log('\n7b. labels are layered in reading order\n')
{
  // A screen reader reads layer order; the eye reads top to bottom, then from
  // the start side (left, or right on a right-to-left slide). Every kind's
  // labels are emitted in that order, so a cycle or an alternating timeline
  // is not flagged 'Read in a different order than shown'; ids stay t{i}.
  const bad: string[] = []
  let runs = 0
  for (const size of [{ width: 1280, height: 720 }, { width: 720, height: 1280 }, { width: 1024, height: 768 }, { width: 1080, height: 1080 }, { width: 794, height: 1123 }]) {
    const doc = deck()
    doc.size = size
    for (const { kind, min, max } of DIAGRAM_KINDS) for (let n = min; n <= max; n++) for (const mirror of [false, true]) {
      runs++
      const labels = gen(doc, kind, n, { mirror }).filter((e) => e.type === 'text')
      // every pair: a label wholly above another in the same column comes
      // first, and one wholly on the start side of another in the same row
      const over = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1
      const end = (e: SlideElement) => (mirror ? -e.x : e.x + e.w)
      const start = (e: SlideElement) => (mirror ? -(e.x + e.w) : e.x)
      outer: for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i], b = labels[j]
        const above = b.y + b.h <= a.y && over(a.x, a.x + a.w, b.x, b.x + b.w)
        const before = end(b) <= start(a) && over(a.y, a.y + a.h, b.y, b.y + b.h)
        if (above || before) { bad.push(`${size.width}×${size.height} ${kind}/${n}${mirror ? ' rtl' : ''}: ${labels.map((e) => e.id.slice(10)).join(',')}`); break outer }
      }
      const ids = new Set(labels.map((e) => e.id))
      for (let i = 0; i < labels.length; i++) if (!ids.has(`dg-test-1-t${i}`)) { bad.push(`${kind}/${n}: t${i} missing`); break }
    }
  }
  ok(bad.length === 0, `${runs} diagrams: labels top to bottom, then from the start side, ids kept${bad.length ? ' — ' + bad.slice(0, 4).join('; ') : ''}`)
}

console.log('\n8. through the Store\n')
{
  const doc = deck()
  doc.slides[0].elements.push({ id: 'keep', type: 'shape', shape: 'rect', x: 10, y: 10, w: 50, h: 50, rotation: 0, opacity: 1, fill: '#123456', stroke: 'transparent', strokeWidth: 0, radius: 0 })
  const store = new Store(doc)
  const before = content(store.doc)
  const depth = (store as unknown as { undoStack: unknown[] }).undoStack.length
  const els = insertDiagram(store, { kind: 'process', count: 4, labels: ['a', 'b', 'c', 'd'], name: 'Process' })
  ok(!!els && els.length === 8 && store.slide.elements.length === 9, `insert adds the diagram (${els?.length} members)`)
  ok(!!els && /^dg-/.test(els[0].groupId!) && els.every((e) => e.groupId === els[0].groupId && e.id.startsWith(els[0].groupId + '-')), `one dg- group (${els?.[0].groupId})`)
  ok(json(store.selection) === json(els?.map((e) => e.id)), 'the selection is the diagram')
  ok((store as unknown as { undoStack: unknown[] }).undoStack.length === depth + 1, 'one undo step')
  store.undo()
  ok(content(store.doc) === before, 'one undo restores the exact prior document')
  store.redo()
  ok(store.slide.elements.length === 9 && store.slide.elements.slice(1).every((e) => e.groupId === els![0].groupId), 'redo brings it back')
  const again = insertDiagram(store, { kind: 'process', count: 4 })
  ok(!!again && again[0].groupId !== els![0].groupId, 'a second diagram on the slide gets its own base')
  // hover-reveal preview: a new diagram joins the previewed set, as canvas.insert does
  store.slide.hover = { type: 'reveal', default: 'a' }
  store.hoverPreview = 'b'
  const hov = insertDiagram(store, { kind: 'venn', count: 2 })
  ok(!!hov && hov.every((e) => e.showOnHover === 'b'), 'while previewing a hover set, the diagram joins it')
  store.hoverPreview = null

  const ro = new Store(deck())
  ro.readOnly = true
  const roBefore = json(ro.doc)
  ok(insertDiagram(ro, { kind: 'cycle', count: 4 }) === null && json(ro.doc) === roBefore, 'a read-only store returns null and changes nothing')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
