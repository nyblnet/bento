// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: writing draw.io files.  node scripts/test-draw-drawio-out.ts
//
// An export is a promise that the drawing can leave and come back. This rig
// holds draw/src/io/drawio-out.ts to the app's own reader (io/drawio.ts):
//
//   1. THE ROUND TRIP. A drawing with every built-in kind, an unknown kind,
//      turned, dashed, dotted, bold, faded and recoloured shapes, frames, text
//      and notes, and connectors of every route, end and tip, with waypoints,
//      pins and moved labels, is written and read back as the same drawing:
//      kinds, boxes, labels, looks, glue, pins, tips, waypoints, pages.
//   2. KINDS DRAW.IO HAS NO SHAPE FOR come back by their `bentoKind` hint, and
//      only while the shape is still the one written: a shape changed in
//      draw.io is read as what it became. The table's `back` column is what
//      the reader really gives without the hint.
//   3. THE FILE IS WELL-FORMED AND HOLDS ONLY DATA. Hostile labels (quotes,
//      <, &, ]]>, entities, control characters, half surrogate pairs, line
//      breaks), ids, kinds, colours and page names: the output parses, every
//      label comes back as the same text (less what XML cannot hold at all),
//      every label is html=0, and nothing from the drawing becomes a tag, an
//      attribute, a style key or an address.
//   4. IT IS PURE AND STEADY. The same drawing gives the same bytes; the
//      drawing is not changed; numbers that are not numbers are written as 0.
//
// Node 22+; no DOM.

import { DRAWIO_KINDS, drawioColor, writeDrawio, xmlAttr } from '../draw/src/io/drawio-out.ts'
import { readDrawio, type Imported } from '../draw/src/io/drawio.ts'
import { parseXml, type XmlNode } from '../draw/src/io/xml.ts'
import { KINDS, lookOf } from '../draw/src/kinds.ts'
import { FORMAT, ROUTER, VERSION, isEdge, parseDoc, type DrawDoc, type Edge, type Item, type Page, type Shape } from '../draw/src/model.ts'
import { starterDoc } from '../draw/src/starter.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const minter = () => { let n = 0; return (p: string): string => `${p}${++n}` }
const back = (xml: string): Promise<Imported> => readDrawio(enc(xml), minter())
const doc = (pages: Page[]): DrawDoc => ({ format: FORMAT, version: VERSION, docId: 'd', title: 't', router: ROUTER, pages })
const walk = (n: XmlNode, f: (n: XmlNode) => void): void => { f(n); for (const k of n.kids) walk(k, f) }
const cellsOf = (xml: string): XmlNode[] => { const out: XmlNode[] = []; walk(parseXml(xml), (n) => { if (n.tag === 'mxCell') out.push(n) }); return out }
const styleMap = (s: string): Map<string, string> => new Map(s.split(';').filter(Boolean).map((p) => { const i = p.indexOf('='); return i < 0 ? ['', p] : [p.slice(0, i), p.slice(i + 1)] }))

// ───────────────────────────────────────────────────── 1. the round trip
H('1. the round trip')

const kinds = Object.keys(KINDS)
const all: Item[] = []
kinds.forEach((kind, i) => {
  const s: Shape = { id: `k-${kind}`, kind, x: (i % 8) * 200, y: Math.floor(i / 8) * 160, w: 140 + (i % 3) * 10, h: 80 + (i % 4) * 5, text: `${KINDS[kind].name} ${i}` }
  // a different look on every third, so defaults and overrides both travel
  if (i % 3 === 0) Object.assign(s, { fill: '#DAE8FC', stroke: '#6C8EBF', sw: 3, color: '#123456', size: 18, bold: true, align: 'left' })
  if (i % 5 === 1) s.dash = 'dashed'
  if (i % 5 === 2) s.dash = 'dotted'
  if (i % 7 === 3) s.opacity = 0.5
  if (i % 4 === 2 && kind !== 'frame') s.rot = 30
  all.push(s)
})
all.push({ id: 'future', kind: 'hologram', x: 0, y: 1400, w: 100, h: 50, text: 'from a newer build' })
const E = (id: string, extra: Partial<Edge>): Edge => ({ id, kind: 'edge', from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, ...extra } as Edge)
all.push(
  E('e-plain', { from: { el: 'k-rect', x: 70, y: 40 }, to: { el: 'k-ellipse', x: 470, y: 40 } }),
  E('e-sides', { from: { el: 'k-rect', side: 'right', x: 140, y: 40 }, to: { el: 'k-diamond', side: 'top', x: 670, y: 0 }, route: 'straight', start: 'dot', end: 'triangle', text: 'yes', labelAt: 0.25 }),
  E('e-at', { from: { el: 'k-process', at: [0.25, 1], x: 1, y: 2 }, to: { el: 'k-decision', at: [0.75, 0], x: 3, y: 4 }, route: 'curve', start: 'diamond', end: 'bar', stroke: '#AA0000', sw: 2, dash: 'dashed', color: '#00AA00', size: 16, bold: true }),
  E('e-free', { from: { x: -40, y: -50 }, to: { x: 300.5, y: -20.25 }, end: 'none', text: 'loose\nends', pts: [100, -50, 100, -20] }),
  E('e-half', { from: { el: 'k-sticky', x: 5, y: 6 }, to: { x: 900, y: 900 }, route: 'elbow', pts: [10, 20, 30, 40, 50, 60], start: 'arrow', end: 'arrow', labelAt: 1, text: 'end' }),
  E('e-gone', { from: { el: 'nothing-here', x: 7, y: 8 }, to: { el: 'e-plain', x: 9, y: 10 } }),
  E('e-frame', { from: { el: 'k-frame', side: 'bottom', x: 0, y: 0 }, to: { el: 'future', side: 'left', x: 0, y: 0 }, opacity: 0.4 }),
)
const source = doc([
  { id: 'p-1', name: 'Everything', bg: '#FAFAF0', shapes: all },
  { id: 'p-2', name: 'Second', shapes: [{ id: 'only', kind: 'text', x: 1, y: 2, w: 200, h: 40, text: 'Just text' } as Shape] },
  { id: 'p-3', name: 'Empty', shapes: [] },
])
const snapshot = JSON.stringify(source)
const xml = writeDrawio(source)
ok(JSON.stringify(source) === snapshot, 'writing does not change the drawing')
ok(writeDrawio(JSON.parse(snapshot)) === xml, 'the same drawing gives the same bytes')
let parsed: XmlNode | null = null
try { parsed = parseXml(xml) } catch (e) { ok(false, `the file parses (${(e as Error).message})`) }
ok(parsed?.tag === 'mxfile' && parsed.kids.filter((k) => k.tag === 'diagram').length === 3, 'one <mxfile> with a <diagram> per page')

const got = await back(xml)
eq(got.pages.map((p) => p.name), ['Everything', 'Second', 'Empty'], 'every page comes back, in order, with its name')
eq(got.pages[0].bg, '#FAFAF0', 'the page colour comes back')
eq(got.lost, [], 'nothing is reported lost')

const g = got.pages[0].shapes
eq(g.length, all.length, 'every item comes back, edges included, in z-order')
const idOf = new Map<string, string>()
all.forEach((it, i) => idOf.set(it.id, g[i]?.id))
const num2 = (v: number): number => Math.round(v * 100) / 100

let kindsOk = 0, boxesOk = 0, looksOk = 0, labelsOk = 0
const bad: string[] = []
all.forEach((it, i) => {
  const b = g[i]
  if (!b || isEdge(it)) return
  const s = it as Shape, r = b as Shape
  const want = Object.hasOwn(KINDS, s.kind) ? s.kind : 'rect'
  if (r.kind === want) kindsOk++; else bad.push(`${s.kind} came back as ${r.kind}`)
  if (r.x === s.x && r.y === s.y && r.w === s.w && r.h === s.h && (r.rot ?? 0) === (s.rot ?? 0)) boxesOk++; else bad.push(`${s.kind} box ${JSON.stringify([r.x, r.y, r.w, r.h, r.rot])}`)
  const la = lookOf(s), lb = lookOf(r)
  const same = ['fill', 'stroke', 'color'].every((k) => (drawioColor(la[k as 'fill']) ?? '') === (drawioColor(lb[k as 'fill']) ?? ''))
    && la.sw === lb.sw && la.size === lb.size && la.bold === lb.bold && la.dash === lb.dash && la.align === lb.align && num2(la.opacity) === num2(lb.opacity)
  if (same) looksOk++; else bad.push(`${s.kind} look ${JSON.stringify(la)} → ${JSON.stringify(lb)}`)
  if (r.text === s.text) labelsOk++; else bad.push(`${s.kind} label ${JSON.stringify(r.text)}`)
})
const nShapes = all.filter((x) => !isEdge(x)).length
ok(kindsOk === nShapes, `every kind comes back as itself, an unknown one as a rectangle (${kindsOk}/${nShapes}) ${bad.filter((x) => x.includes('came back')).join('; ')}`)
ok(boxesOk === nShapes, `every box and turn comes back exactly (${boxesOk}/${nShapes}) ${bad.filter((x) => x.includes(' box ')).join('; ')}`)
ok(looksOk === nShapes, `every look comes back: fill, line, width, dash, text colour, size, bold, alignment, opacity (${looksOk}/${nShapes}) ${bad.filter((x) => x.includes(' look ')).slice(0, 3).join('; ')}`)
ok(labelsOk === nShapes, `every label comes back (${labelsOk}/${nShapes})`)

const edgeBack = (id: string): Edge => g[all.findIndex((x) => x.id === id)] as Edge
const endShape = (e: Edge['from']): unknown => ({ el: e.el, side: e.side, at: e.at, x: e.x, y: e.y })
{
  const e = edgeBack('e-plain')
  eq([e.from.el, e.to.el, e.route ?? 'elbow', e.start ?? 'none', e.end ?? 'arrow'], [idOf.get('k-rect'), idOf.get('k-ellipse'), 'elbow', 'none', 'arrow'], 'a plain connector: glued at both ends, elbow, default tips')
  ok(e.from.side === undefined && e.from.at === undefined && e.to.side === undefined, 'an end glued with no pin rides the outline, as it did')
}
{
  const e = edgeBack('e-sides')
  eq([e.from.side, e.to.side, e.route, e.start, e.end, e.text, e.labelAt], ['right', 'top', 'straight', 'dot', 'triangle', 'yes', 0.25], 'side pins, a straight route, a dot and a triangle, and a moved label come back')
}
{
  const e = edgeBack('e-at')
  eq([e.from.at, e.to.at, e.route, e.start, e.end], [[0.25, 1], [0.75, 0], 'curve', 'diamond', 'bar'], 'pins at a point, a curve, a diamond and a bar come back')
  const la = lookOf(all.find((x) => x.id === 'e-at')!), lb = lookOf(e)
  eq([lb.stroke, lb.sw, lb.dash, lb.color, lb.size, lb.bold], [la.stroke, la.sw, la.dash, la.color, la.size, la.bold], 'a connector\'s own look comes back')
}
{
  const e = edgeBack('e-free')
  eq([endShape(e.from), endShape(e.to), e.pts, e.end, e.text], [{ x: -40, y: -50 }, { x: 300.5, y: -20.25 }, [100, -50, 100, -20], 'none', 'loose\nends'].map((v) => JSON.parse(JSON.stringify(v))), 'free ends, waypoints, no tip and a two-line label come back')
}
{
  const e = edgeBack('e-half')
  eq([e.from.el, endShape(e.to), e.pts, e.start, e.end, e.labelAt], [idOf.get('k-sticky'), { x: 900, y: 900 }, [10, 20, 30, 40, 50, 60], 'arrow', undefined, 1], 'one end glued and one free, three waypoints, arrows both ways, the label at the end')
}
{
  const e = edgeBack('e-gone')
  eq([endShape(e.from), endShape(e.to)], [{ x: 7, y: 8 }, { x: 9, y: 10 }], 'an end glued to nothing on the page, or to another connector, is written as the free point it falls back to')
}
{
  const e = edgeBack('e-frame')
  eq([e.from.el, e.from.side, e.to.el, e.to.side, e.opacity], [idOf.get('k-frame'), 'bottom', idOf.get('future'), 'left', 0.4], 'a connector to a frame and to an unknown kind stays glued, and keeps its fade')
}
eq((got.pages[1].shapes[0] as Shape).kind, 'text', 'the second page\'s text comes back as text')
ok(got.pages[2].shapes.length === 0, 'an empty page comes back empty')
{
  const p = parseDoc(JSON.stringify(doc(got.pages)))
  ok(p.ok && p.repaired.length === 0, `what comes back passes the app's own loader with nothing to repair (${p.ok ? p.repaired.join(', ') : p.err})`)
}

// The welcome drawing: what a person would really export first.
{
  const start = starterDoc()
  const again = await back(writeDrawio(start))
  const a = start.pages[0].shapes, b = again.pages[0].shapes
  const sameKinds = a.every((x, i) => b[i]?.kind === x.kind)
  const sameText = a.every((x, i) => (b[i]?.text ?? '') === (x.text ?? ''))
  const glue = a.every((x, i) => !isEdge(x) || (((x.from.el ? a.findIndex((y) => y.id === x.from.el) : -1) === (( b[i] as Edge).from.el ? b.findIndex((y) => y.id === (b[i] as Edge).from.el) : -1))
    && ((x.to.el ? a.findIndex((y) => y.id === x.to.el) : -1) === ((b[i] as Edge).to.el ? b.findIndex((y) => y.id === (b[i] as Edge).to.el) : -1))))
  ok(b.length === a.length && sameKinds && sameText && glue && again.lost.length === 0, `the welcome drawing comes back with the same kinds, labels and glue, nothing lost (${b.length}/${a.length} items)`)
}

// ─────────────────────────────────────────────── 2. kinds and their hints
H('2. kinds draw.io has no shape for')

const one = (s: Shape): string => writeDrawio(doc([{ id: 'p', name: 'p', shapes: [s] }]))
const vertex = (x: string): XmlNode => cellsOf(x).find((c) => c.attrs.get('vertex') === '1')!
const kindBack = async (x: string): Promise<string> => ((await back(x)).pages[0].shapes[0] as Shape).kind
ok(kinds.every((k) => Object.hasOwn(DRAWIO_KINDS, k)), `the table names every built-in kind (missing: ${kinds.filter((k) => !Object.hasOwn(DRAWIO_KINDS, k)).join(', ') || 'none'})`)
{
  const wrong: string[] = []
  const hinted: string[] = []
  for (const k of kinds) {
    const x = one({ id: 's', kind: k, x: 0, y: 0, w: 100, h: 60, text: 'x' })
    const st = styleMap(vertex(x).attrs.get('style')!)
    if (st.has('bentoKind')) hinted.push(k)
    // without the hint the reader gives the table's `back`
    const bare = x.replace(/bentoKind=[^;"]*;/, '')
    const b = await kindBack(bare)
    if (b !== DRAWIO_KINDS[k].back) wrong.push(`${k}: ${b}, table says ${DRAWIO_KINDS[k].back}`)
    if (st.has('bentoKind') !== (DRAWIO_KINDS[k].back !== k)) wrong.push(`${k}: hint ${st.get('bentoKind')}`)
    if (st.get('html') !== '0') wrong.push(`${k}: html=${st.get('html')}`)
  }
  ok(!wrong.length, `each kind's style reads back as the table says, a hint is written exactly where one is needed, and html=0 everywhere (${wrong.join('; ') || 'all'})`)
  console.log(`        hinted: ${hinted.join(', ')}`)
}
{
  const x = one({ id: 's', kind: 'sticky', x: 0, y: 0, w: 160, h: 160, text: 'n' })
  ok(await kindBack(x) === 'sticky', 'a sticky note comes back as a sticky note')
  // draw.io changed it to an ellipse; the hint stays in the style
  ok(await kindBack(x.replace('rounded=0;', 'ellipse;')) === 'ellipse', 'a shape changed in draw.io is read as what it became, whatever its hint says')
  ok(await kindBack(x.replace('bentoKind=sticky', 'bentoKind=__proto__')) === 'rect' && await kindBack(x.replace('bentoKind=sticky', 'bentoKind=hologram')) === 'rect',
    'a hint that names no kind of this build, or an object key, gives the shape\'s own kind')
  ok(await kindBack(x.replace('bentoKind=sticky', 'bentoKind=ellipse')) === 'rect', 'a hint that disagrees with the shape is not taken')
  const actor = await back(one({ id: 'a', kind: 'actor', x: 0, y: 0, w: 90, h: 140, text: 'User' }))
  eq(actor.lost, [], 'an actor\'s label under the figure is where draw.io puts it too, so nothing is reported moved')
}
{
  // an edge's own label placed by its geometry, as draw.io writes it when moved
  const x = writeDrawio(doc([{ id: 'p', name: 'p', shapes: [E('e', { text: 'w', labelAt: 0.8 })] }]))
  ok(/<mxGeometry x="0.6" relative="1"/.test(x), 'a moved label is written where draw.io keeps it: geometry x from -1 to 1')
  eq((await back(x)).pages[0].shapes[0].labelAt, 0.8, 'and read back from there')
}

// ───────────────────────────────── 3. well-formed, and only data goes out
H('3. well-formed, and only data')

const NASTY = [
  'He said "hi" & left',
  "it's <b>bold</b> & <script>alert(1)</script>",
  'cdata ]]> end ]]&gt; and &amp; &lt; &#60; &#x3c; &quot;',
  '"/><mxCell id="x" value="pwn" vertex="1" parent="1"/><mxCell value="',
  "'/><img src=x onerror=alert(1)>",
  'line one\nline two\r\nline three\ttabbed',
  'ctrl \u0000\u0001\u0008\u000b\u000c\u001f\u007f end',
  'half \ud800 pair \udc00 and a whole one 😀 \ufffe\uffff',
  '<!DOCTYPE x [<!ENTITY a "b">]>&a;',
  '<?xml-stylesheet href="https://example.test/x.css"?>',
  '   spaced   ',
  'bentoKind=frame;shape=image;image=https://example.test/i.png;',
]
const strip = (s: string): string => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
{
  const shapes: Item[] = NASTY.map((text, i) => ({ id: `n${i}`, kind: 'rect', x: i * 10, y: 0, w: 50, h: 50, text }))
  shapes.push(E('ne', { from: { el: 'n0', x: 0, y: 0 }, to: { el: 'n1', x: 0, y: 0 }, text: NASTY[3] }))
  const x = writeDrawio(doc([{ id: 'p', name: NASTY[3], shapes }]))
  let fine = true
  try { parseXml(x) } catch { fine = false }
  ok(fine, 'a drawing of hostile labels gives a file the strict reader parses')
  const cells = cellsOf(x)
  ok(cells.length === 2 + shapes.length, `no label made a cell of its own (${cells.length} cells for ${shapes.length} items)`)
  ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(x) && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(x), 'nothing XML cannot hold is in the file')
  ok(!/<(?:b|script|img|!DOCTYPE|\?xml-stylesheet)\b/.test(x.replace(/^<\?xml version="1.0" encoding="UTF-8"\?>/, '')), 'no label became a tag, a declaration or an instruction')
  const r = await back(x)
  const texts = r.pages[0].shapes.map((s) => s.text ?? '')
  const want = [...NASTY.map(strip), strip(NASTY[3])]
  const diff = want.map((w, i) => (texts[i] === w ? '' : `${i}: ${JSON.stringify(texts[i])}`)).filter(Boolean)
  ok(!diff.length, `every hostile label comes back as the same text, less what XML cannot hold (${diff.join('; ') || 'all'})`)
  eq(r.pages[0].name, NASTY[3], 'a page name full of markup comes back as text')
  ok(cells.every((c) => !c.attrs.has('style') || styleMap(c.attrs.get('style')!).get('html') === '0' || c.attrs.get('id') === '0' || c.attrs.get('id') === '1'), 'every label is html=0, so draw.io never reads one as markup')
  ok(r.pages[0].shapes.filter((s) => s.kind === 'frame').length === 0 && !r.lost.some((l) => l.code === 'picture'), 'a label that looks like a style is a label, not a style')
}
{
  const hostile: Item[] = [
    { id: '"><script>x</script>', kind: 'a;shape=image;image=https://example.test/k.png', x: 0, y: 0, w: 50, h: 50, fill: 'url(https://example.test/f)', stroke: 'red;image=https://example.test/s', color: 'javascript:alert(1)', text: 'A' } as Shape,
    { id: '1', kind: 'rect', x: 100, y: 0, w: 50, h: 50, fill: '#12345678', stroke: '#abc', text: 'B' } as Shape,
    { id: '0', kind: 'rect', x: 200, y: 0, w: 50, h: 50, text: 'C' } as Shape,
    { id: 'b1', kind: 'rect', x: 300, y: 0, w: 50, h: 50, text: 'D' } as Shape,
    { id: 'b1', kind: 'rect', x: 400, y: 0, w: 50, h: 50, text: 'dup' } as Shape,
    { id: 'x', kind: 'rect', x: NaN, y: Infinity, w: -5, h: 'big' as unknown as number, rot: NaN, size: NaN, sw: -1, opacity: NaN, text: 'E' } as Shape,
    E('he', { from: { el: '"><script>x</script>', side: 'nowhere' as 'top', at: ['a', 1] as unknown as [number, number], x: NaN, y: 1 }, to: { el: '1', x: 0, y: 0 }, pts: [1, NaN, 'x' as unknown as number], start: 'constructor' as 'none', end: 'url(x)' as 'arrow', route: 'zigzag' as 'elbow' }),
  ]
  const x = writeDrawio(doc([{ id: '"p<', name: 'P', bg: 'url(https://example.test/bg)', shapes: hostile }]))
  let fine = true
  try { parseXml(x) } catch { fine = false }
  ok(fine && !/https:|javascript:|<script|url\(/.test(x), `hostile ids, kinds, colours and a page colour leave no address, script or url() in the file`)
  ok(!/NaN|Infinity/.test(x) && !/(?:width|height)="(?:-|0")/.test(x), 'numbers that are not numbers are written as 0, and a side that is not at least 1 as 1')
  const cells = cellsOf(x)
  const ids = cells.map((c) => c.attrs.get('id'))
  ok(new Set(ids).size === ids.length && ids.every((i) => /^[A-Za-z0-9_.:-]+$/.test(i ?? '')), `cell ids are plain words and all different, whatever the drawing called its items (${ids.join(' ')})`)
  const st = styleMap(vertex(x).attrs.get('style')!)
  ok(!st.has('image') && !st.has('bentoKind') && st.get('fillColor') === lookOf({ id: '', kind: 'rect' }).fill && st.get('strokeColor') === lookOf({ id: '', kind: 'rect' }).stroke,
    'a kind that is not a plain word is not hinted, and colours that are not colours are written as the kind\'s own')
  const b = styleMap(cells.find((c) => c.attrs.get('value') === 'B')!.attrs.get('style')!)
  eq([b.get('fillColor'), b.get('strokeColor')], ['#123456', '#abc'], 'a colour with alpha keeps its colour; a short hex stays as it is')
  const r = await back(x)
  const e = r.pages[0].shapes.find(isEdge)!
  ok(e.from.el === r.pages[0].shapes[0].id && e.to.el === r.pages[0].shapes[1].id, 'a connector stays glued to shapes whose ids had to be replaced')
  eq([e.from.side, e.from.at, e.pts, e.start, e.end, e.route], [undefined, undefined, [1, 0], undefined, undefined, undefined], 'a broken pin, waypoint, tip or route is written as the default, never as itself')
  eq(r.pages[0].shapes.length, hostile.length, 'two items with one id both come back')
}
eq(xmlAttr('a\n"b\'<&>\t\r'), 'a&#xa;&quot;b&apos;&lt;&amp;&gt;&#x9;&#xd;', 'xmlAttr escapes all five and the three whitespace characters an attribute flattens')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
