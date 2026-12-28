// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: reading Excalidraw drawings.  node scripts/test-draw-excalidraw.ts
//
// An imported file is untrusted, and an importer's quiet failures are the bad
// ones: an arrow that comes loose, a label that vanishes, a turned shape
// turned the wrong way. This rig holds:
//
//   1. WHAT A DRAWING BECOMES. Every element type: kinds, boxes, turns (exact
//      degrees), bound text as its container's label, arrows glued to what
//      they were bound to (an elbow's or an 'inside' binding's fixed point as
//      a side or fractions; an 'orbit' one, which every newer binding has, is
//      only an aim and rides the outline), waypoints, routes, tips, looks,
//      frames at the back, locks, sticky notes, a label's place on its line.
//   2. WHAT IS LOST IS SAID. Pictures, freehand, embeds, groups, links,
//      fonts, hand-drawn lines, hatching, odd tips, loose ends; deleted
//      elements are skipped and never reported.
//   3. THE CLIPBOARD AND THE LIBRARY. Clipboard JSON is one cluster; a library
//      (version 1 and 2) is one per item; placeRow lays them out in a row
//      around a point without changing what glues to what.
//   4. ONLY DATA COMES OUT. Text stays text; colours are hex or 'none'; links
//      and javascript: never reach an item; numbers are finite and bounded;
//      no id from the file is used; prototype keys do nothing; and the result
//      passes the app's own loader with nothing to repair.
//   5. HOSTILE INPUT IS REFUSED, quickly: too many elements, too large, deep
//      nesting, not JSON, not Excalidraw, nothing in it.
//
// Fixtures are written here by hand from Excalidraw's documented element
// schema. Node 22+; no DOM.

import {
  ExcalidrawError, MAX_ELEMENTS, MAX_FILE, MAX_LABEL, MAX_POINTS, degrees, looksExcalidraw, placeRow, readExcalidraw, readExcalidrawText,
  roughBounds, type ExcalidrawRead, type LostCode,
} from '../draw/src/io/excalidraw.ts'
import { FORMAT, LIMIT, ROUTER, VERSION, isEdge, parseDoc, type Edge, type Item, type Shape } from '../draw/src/model.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

const minter = () => { let n = 0; return (p: string): string => `${p}${++n}` }
type J = Record<string, unknown>
/** An element with Excalidraw's own defaults, as a fresh one is saved. */
const E = (type: string, id: string, over: J = {}): J => ({
  id, type, x: 0, y: 0, width: 100, height: 50, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent',
  fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null,
  roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  ...over,
})
const T = (id: string, text: string, over: J = {}): J => E('text', id, {
  text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null,
  lineHeight: 1.25, autoResize: true, ...over,
})
const L = (type: 'arrow' | 'line', id: string, points: number[][], over: J = {}): J => E(type, id, {
  points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: type === 'arrow' ? 'arrow' : null,
  elbowed: false, lastCommittedPoint: null, ...over,
})
const fileOf = (elements: unknown[], appState: J = { viewBackgroundColor: '#ffffff', gridSize: null }): string =>
  JSON.stringify({ type: 'excalidraw', version: 2, source: 'https://excalidraw.com', elements, appState, files: {} })
const read = (text: string, name = 'Board.excalidraw'): ExcalidrawRead => readExcalidrawText(text, name, minter())
const refusal = (text: string): string => {
  try { read(text); return 'accepted' } catch (e) { return e instanceof ExcalidrawError ? e.code : `threw ${(e as Error).message}` }
}
const lostN = (r: ExcalidrawRead, code: LostCode): number => r.lost.find((l) => l.code === code)?.n ?? 0
const all = (r: ExcalidrawRead): Item[] => r.pages.length ? r.pages[0].shapes : r.groups.flat()
const shapes = (r: ExcalidrawRead): Shape[] => all(r).filter((s): s is Shape => !isEdge(s))
const edges = (r: ExcalidrawRead): Edge[] => all(r).filter(isEdge)
const byText = (r: ExcalidrawRead, text: string): Shape | undefined => shapes(r).find((s) => s.text === text)
/** Through the app's own loader: how many repairs it needed. */
const repairs = (r: ExcalidrawRead): string[] => {
  const pages = r.pages.length ? r.pages : [{ id: 'p', name: 'P', shapes: r.groups.flat() }]
  const p = parseDoc(JSON.stringify({ format: FORMAT, version: VERSION, router: ROUTER, docId: 'd', title: 't', pages }))
  return p.ok ? p.repaired : [`refused: ${p.err}`]
}

// One of everything, bound the way Excalidraw binds: a box with a label, an
// arrow from it to an ellipse, an elbow into a diamond, a frame around them.
const SCENE = [
  E('frame', 'F', { x: -40, y: -60, width: 900, height: 600, name: 'Plan', strokeColor: '#bbb', roughness: 0 }),
  E('rectangle', 'R', { x: 40, y: 20, width: 160, height: 80, backgroundColor: '#a5d8ff', roundness: { type: 3 }, strokeStyle: 'dashed', boundElements: [{ id: 'RT', type: 'text' }, { id: 'A1', type: 'arrow' }], frameId: 'F' }),
  T('RT', 'Order\nreceived', { x: 60, y: 35, width: 120, height: 50, containerId: 'R', textAlign: 'center', verticalAlign: 'middle', fontSize: 16, strokeColor: '#1971c2', frameId: 'F' }),
  E('ellipse', 'O', { x: 400, y: 20, width: 140, height: 90, angle: Math.PI / 6, opacity: 60, strokeWidth: 4, strokeColor: '#e03131', fillStyle: 'hachure', backgroundColor: '#ffc9c9' }),
  E('diamond', 'D', { x: 400, y: 260, width: 140, height: 100, strokeStyle: 'dotted', locked: true }),
  L('arrow', 'A1', [[0, 0], [100, 40], [200, 0]], {
    x: 200, y: 60, width: 200, height: 40, roundness: { type: 2 },
    startBinding: { elementId: 'R', focus: 0.1, gap: 4 }, endBinding: { elementId: 'O', focus: 0, gap: 4 },
    startArrowhead: 'dot', endArrowhead: 'triangle', boundElements: [{ id: 'AT', type: 'text' }],
  }),
  T('AT', 'next', { x: 280, y: 90, width: 40, height: 25, containerId: 'A1', fontSize: 20, textAlign: 'center' }),
  L('arrow', 'A2', [[0, 0], [0, 100], [80, 100]], {
    x: 120, y: 100, elbowed: true,
    startBinding: { elementId: 'R', focus: 0, gap: 1, fixedPoint: [0.5001, 1.0001] },
    endBinding: { elementId: 'D', focus: 0, gap: 1, fixedPoint: [0.25, 0.75] },
  }),
  L('line', 'L1', [[0, 0], [100, 0]], { x: 600, y: 400, startArrowhead: 'bar', strokeColor: 'transparent' }),
  T('FT', 'Notes:\n<b>not bold</b>', { x: 600, y: 200, width: 150, height: 50, fontFamily: 2, textAlign: 'right', strokeColor: '#2f9e44', angle: Math.PI }),
  E('rectangle', 'GONE', { isDeleted: true, x: 9999 }),
]

H('1. what a drawing becomes')
{
  const r = read(fileOf(SCENE, { viewBackgroundColor: '#f8f9fa' }))
  eq([r.source, r.pages.length, r.groups.length, r.pages[0].name, r.pages[0].bg], ['file', 1, 0, 'Board', '#f8f9fa'], 'a file is one page, named after the file, with its canvas colour')
  const box = byText(r, 'Order\nreceived')!
  eq([box?.kind, box?.x, box?.y, box?.w, box?.h, box?.fill, box?.stroke, box?.sw, box?.dash], ['round', 40, 20, 160, 80, '#a5d8ff', '#1e1e1e', 2, 'dashed'], 'a rounded rectangle keeps its box, colours, width and dashes')
  eq([box?.size, box?.color, box?.align], [16, '#1971c2', undefined], 'its bound text is its label, with size and colour; centred is the kind\'s own')
  const oval = shapes(r).find((s) => s.kind === 'ellipse')!
  eq([oval.rot, oval.opacity, oval.sw, oval.stroke, oval.fill], [30, 0.6, 4, '#e03131', '#ffc9c9'], 'an ellipse: π/6 is exactly 30°, opacity 60 is 0.6')
  const dia = shapes(r).find((s) => s.kind === 'diamond')!
  eq([dia.dash, dia.locked, dia.fill], ['dotted', true, 'none'], 'a diamond: dotted, locked, and a transparent background is no fill')
  const frame = shapes(r).find((s) => s.kind === 'frame')!
  eq([frame.text, frame.x, frame.w, r.pages[0].shapes[0] === frame], ['Plan', -40, 900, true], 'a frame keeps its name as its label, and is at the back')
  const [a1, a2, l1] = edges(r)
  eq([a1.from.el, a1.from.side, a1.to.el, a1.route, a1.pts, a1.start, a1.end, a1.text], [box.id, undefined, oval.id, 'curve', [300, 100], 'dot', 'triangle', 'next'],
    'a round arrow: glued at both ends (riding the outline), a curve through its middle point, its tips and label')
  eq([a1.from.x, a1.from.y, a1.to.x, a1.to.y], [200, 60, 400, 60], 'a glued end keeps where it was drawn, to fall back to')
  eq([a2.route, a2.pts, a2.from.side, a2.to.at, a2.to.el], [undefined, undefined, 'bottom', [0.25, 0.75], dia.id], 'an elbow is derived: a fixed point at a side\'s middle is that side, any other a fraction')
  eq([l1.kind, l1.route, l1.start, l1.end, l1.stroke, l1.from.el, l1.to.x], ['edge', 'straight', 'bar', 'none', 'none', undefined, 700], 'a line: no tip at its end, a bar at its start, free ends')
  const free = shapes(r).find((s) => s.kind === 'text')!
  eq([free.text, free.size, free.color, free.align, free.rot, free.x, free.y, free.w, free.h], ['Notes:\n<b>not bold</b>', 20, '#2f9e44', 'right', 180, 596, 196, 158, 58],
    'free text: its words exactly, markup as characters; size, colour, alignment, 180°; the box grown by the text padding only, as it is turned')
  eq([r.items, shapes(r).length, edges(r).length], [8, 5, 3], 'eight items: the two labels went into their holders and the deleted box is skipped')
  ok(!JSON.stringify(r).includes('GONE') && !JSON.stringify(r).includes('9999'), 'nothing of a deleted element comes in')
  eq(repairs(r), [], 'the app\'s own loader has nothing to repair')
}
{
  // unturned free text grows on the side its lines run to
  const r = read(fileOf([
    T('a', 'left', { x: 100, y: 100, width: 100, height: 25, textAlign: 'left' }),
    T('b', 'centre', { x: 100, y: 200, width: 100, height: 25, textAlign: 'center' }),
    T('c', 'right', { x: 100, y: 300, width: 100, height: 25, textAlign: 'right' }),
  ]))
  eq(shapes(r).map((s) => [s.x, s.w, s.align]), [[96, 118, undefined], [91, 118, 'center'], [86, 118, 'right']],
    'free text: its first character stays where it was for every alignment')
}
{
  eq([degrees(Math.PI / 2), degrees(-Math.PI / 2), degrees(2 * Math.PI), degrees(1), degrees(NaN), degrees('1')], [90, 270, 0, 57.3, 0, 0], 'radians to degrees: exact, turned into [0, 360), to two decimals')
  // a turned line turns about the middle of its points
  const r = read(fileOf([L('line', 'l', [[0, 0], [100, 0]], { x: 0, y: 0, angle: Math.PI / 2 })]))
  const [l] = edges(r)
  eq([l.from.x, l.from.y, l.to.x, l.to.y], [50, -50, 50, 50], 'a line turned 90° turns about its middle')
  // negative sizes, as a line or a hand-written file may have
  const n = read(fileOf([E('rectangle', 'r', { x: 100, y: 100, width: -40, height: -20 })]))
  eq([shapes(n)[0].x, shapes(n)[0].y, shapes(n)[0].w, shapes(n)[0].h], [60, 80, 40, 20], 'a negative width or height is measured from the other corner')
}
{
  // Excalidraw since its 2025 binding rework: EVERY binding has a fixedPoint
  // and a mode. 'orbit' (the default) only aims at the point, often the
  // middle; 'inside' runs to it. Only the second, or an elbow, is pinned.
  const B = (mode: string | undefined, fp: number[]): J => ({ elementId: 'P', fixedPoint: fp, ...(mode ? { mode } : {}) })
  const r = read(fileOf([
    E('rectangle', 'P', { x: 0, y: 0, width: 100, height: 100 }),
    E('rectangle', 'Q', { x: 400, y: 0, width: 100, height: 100 }),
    L('arrow', 'o', [[0, 0], [296, 0]], { x: 102, y: 50, startBinding: B('orbit', [0.5001, 0.5001]), endBinding: { elementId: 'Q', fixedPoint: [0.4999, 0.5001], mode: 'orbit' } }),
    L('arrow', 'n', [[0, 0], [296, 0]], { x: 102, y: 50, startBinding: B(undefined, [0.5, 0.5]), endBinding: null }),
    L('arrow', 'i', [[0, 0], [296, 0]], { x: 50, y: 50, startBinding: B('inside', [0.3, 0.4]), endBinding: B('inside', [1.0001, 0.5]) }),
  ]))
  const [o, n, i] = edges(r)
  eq([o.from.at, o.from.side, o.to.at, o.to.side, n.from.at, n.from.side, !!o.from.el && !!o.to.el && !!n.from.el],
    [undefined, undefined, undefined, undefined, undefined, undefined, true],
    'an orbit end (or one with no mode) on a straight arrow is glued and rides the outline: its aim point is not where it starts')
  eq([i.from.at, i.to.side], [[0.3, 0.4], 'right'], 'an end bound inside runs to its exact point: a fraction, or the side whose middle it is')
  eq(repairs(r), [], 'the loader has nothing to repair in them')
}
{
  // newer Excalidraw: sticky notes, a label's place along its arrow, Assistant
  const r = read(fileOf([
    E('stickynote', 'N', { x: 0, y: 0, width: 200, height: 200, baseHeight: 200, backgroundColor: '#ffec99', roughness: 0 }),
    T('NT', 'Remember', { x: 20, y: 90, width: 160, height: 25, containerId: 'N', fontFamily: 10, baseFontSize: 20, verticalAlign: 'middle' }),
    L('arrow', 'W', [[0, 0], [300, 0]], { x: 0, y: 300, roughness: 0, boundElements: [{ id: 'WT', type: 'text' }] }),
    T('WT', 'early', { x: 60, y: 290, width: 40, height: 25, containerId: 'W', labelPosition: 0.25, fontFamily: 10 }),
  ]))
  const note = shapes(r).find((s) => s.kind === 'sticky')
  const [w] = edges(r)
  eq([note?.text, note?.fill, w?.text, w?.labelAt, shapes(r).length, r.lost], ['Remember', '#ffec99', 'early', 0.25, 1, []],
    'a sticky note is a sticky note with its label; an arrow\'s label keeps its place along the line; Assistant is a plain face, not a loss')
  eq(repairs(r), [], 'the loader has nothing to repair in them')
}

H('2. what is lost is said')
{
  const r = read(fileOf([
    E('rectangle', 'r', { x: 0, y: 0, link: 'https://example.test/x', groupIds: ['g1', 'g2'], fillStyle: 'cross-hatch', backgroundColor: '#ffec99' }),
    E('rectangle', 's', { x: 200, y: 0, groupIds: ['g1'], roughness: 0, strokeColor: 'red', backgroundColor: 'url(https://example.test/bg)' }),
    E('image', 'i', { fileId: 'f1', status: 'saved', scale: [1, 1] }),
    E('freedraw', 'f', { points: [[0, 0], [1, 1]], pressures: [], simulatePressure: true }),
    E('embeddable', 'm', { link: 'https://example.test/embed' }),
    E('iframe', 'n', {}),
    E('cloud', 'c', { x: 400, y: 0 }),
    T('t', 'hi', { fontFamily: 1 }),
    T('u', 'code', { fontFamily: 3 }),
    L('arrow', 'a', [[0, 0], [50, 0]], { endArrowhead: 'crowfoot_many', startArrowhead: 'circle_outline', endBinding: { elementId: 'i', focus: 0, gap: 1 }, roughness: 0 }),
    L('arrow', 'b', [[0, 0], [50, 0]], { elbowed: true, fixedSegments: [{ start: [0, 0], end: [10, 0], index: 1 }], roughness: 0 }),
    L('line', 'p', [[0, 0], [50, 0], [50, 50], [0, 0]], { polygon: true, roughness: 0 }),
    T('v', 'boxed', { containerId: 'r', verticalAlign: 'top', fontFamily: 2 }),
  ]))
  const lost = Object.fromEntries(r.lost.map((l) => [l.code, l.n]))
  eq([lost.link, lost.group, lost.hatch, lost.color, lost.picture, lost.ink, lost.embed, lost.shape, lost.font, lost.tip, lost['tip-outline'], lost.end, lost.reroute, lost.closed, lost['label-place'], lost.sketch],
    [1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 1, 1, 1, 1, 1, 2], 'every kind of loss is counted (hand-drawn: the two boxes with roughness 1)')
  eq([r.lost.find((l) => l.code === 'shape')?.names, r.lost.find((l) => l.code === 'font')?.names, r.lost.find((l) => l.code === 'tip')?.names],
    [['cloud'], ['Virgil (hand-drawn)', 'Cascadia (code)'], ['crowfoot_many']], 'and named, as text, where a name helps')
  const red = shapes(r).find((s) => s.x === 200)!
  eq([red.stroke, red.fill], [undefined, 'none'], 'a colour that is not hex or transparent is the default, never the value')
  eq([shapes(r).find((s) => s.text === 'boxed')?.kind, shapes(r).find((s) => s.x === 400)?.kind], ['rect', 'rect'], 'a label in a box is still its label; an unknown type is a rectangle')
  const [a] = edges(r)
  eq([a.end, a.start, a.to.el, a.to.x], [undefined, 'dot', undefined, 50], 'an unknown tip is an arrow (the default, so not stored), a hollow one is filled, an end bound to a picture comes loose')
}

H('3. the clipboard and the library')
{
  const clip = JSON.stringify({ type: 'excalidraw/clipboard', elements: SCENE.slice(1, 8), files: {} })
  ok(looksExcalidraw(clip) && looksExcalidraw(`  ${fileOf([])}`) && !looksExcalidraw('{"type":"other","x":"excalidraw"}') && !looksExcalidraw('hello'), 'looksExcalidraw: the clipboard and a file, never other JSON or text')
  const r = read(clip)
  eq([r.source, r.pages.length, r.groups.length, r.items], ['clipboard', 0, 1, 5], 'clipboard JSON is one cluster of items, no page')
  const { items, box } = placeRow(r.groups, 1000, 500)
  const b = roughBounds(items)!
  ok(Math.abs(b.x + b.w / 2 - 1000) < 0.01 && Math.abs(b.y + b.h / 2 - 500) < 0.01 && JSON.stringify(b) === JSON.stringify(box), `placed: centred on the point (${JSON.stringify(b)})`)
  const rect = items.find((s) => s.kind === 'round') as Shape
  const a1 = items.find((s) => isEdge(s) && s.text === 'next') as Edge
  ok(a1.from.el === rect.id && a1.from.x === rect.x + 160 && a1.pts?.[0] === a1.from.x + 100, 'glue, free points and waypoints moved with their shapes')
  eq(repairs(r), [], 'the app\'s own loader has nothing to repair')

  const lib2 = JSON.stringify({
    type: 'excalidrawlib', version: 2, source: 'https://excalidraw.com',
    libraryItems: [
      { id: 'i1', status: 'published', created: 1, name: 'Server', elements: [E('rectangle', 'x', { x: 500, y: 500, width: 100, height: 100 })] },
      { id: 'i2', status: 'unpublished', created: 1, elements: [E('ellipse', 'x', { x: -300, y: 0, width: 40, height: 40 }), L('arrow', 'y', [[0, 0], [100, 0]], { x: -260, y: 20, startBinding: { elementId: 'x', focus: 0, gap: 1 } })] },
      { id: 'i3', elements: 'nope' },
    ],
  })
  const l = read(lib2)
  eq([l.source, l.groups.length, l.groups.map((g) => g.length), l.items, lostN(l, 'bad')], ['library', 2, [1, 2], 3, 1], 'a library is one cluster per item; a broken item is counted, not fatal')
  ok((l.groups[1][1] as Edge).from.el === l.groups[1][0].id, 'ids are per item: the same id in two items glues within its own')
  const row = placeRow(l.groups, 0, 0, 60)
  const [g0, g1] = [roughBounds(l.groups[0])!, roughBounds(l.groups[1])!]
  ok(Math.abs(g1.x - (g0.x + g0.w + 60)) < 0.01 && Math.abs(g0.y + g0.h / 2) < 0.01 && Math.abs(g1.y + g1.h / 2) < 0.01 && Math.abs(row.box!.x + row.box!.w / 2) < 0.01,
    `a row: side by side, 60 apart, each centred on the row's line (${JSON.stringify([g0, g1])})`)
  const lib1 = read(JSON.stringify({ type: 'excalidrawlib', version: 1, library: [[E('diamond', 'd')], [T('t', 'word')]] }))
  eq([lib1.groups.length, lib1.groups[0][0].kind, lib1.groups[1][0].text], [2, 'diamond', 'word'], 'version 1\'s library reads the same')
}

H('4. only data comes out')
{
  const HOSTILE = '<img src=x onerror=alert(1)><script>alert(2)</script>'
  // JSON's own way to write a number too big for a double: 1e999 reads as Infinity
  const r = read(fileOf([
    E('rectangle', 'r', { x: 'INF', y: '-INF', width: 'INF', height: 'tall', strokeColor: '#12345g', backgroundColor: 'red;background:url(x)', strokeWidth: 9999, opacity: -5, angle: 'INF', link: 'javascript:alert(1)', roughness: 0 }),
    T('t', HOSTILE, { x: 0, y: 0, fontSize: 1e9, strokeColor: 'javascript:alert(1)', roughness: 0 }),
    E('rectangle', '__proto__', { x: 10, roughness: 0 }),
    JSON.parse('{"__proto__":{"type":"rectangle","x":5},"type":"ellipse","id":"constructor","x":20,"roughness":0}'),
    { type: 'rectangle', id: 'toString', x: 30, polluted: 'yes', roughness: 0, customData: { evil: 'javascript:1' } },
    'not an element', null, 42, [1, 2],
    L('arrow', 'a', [[0, 0], ['x', 1], [null, 0], ['INF', 5], [1, 2, 3]], { endBinding: { elementId: '__proto__' }, roughness: 0 }),
  ]).replace(/"(-?)INF"/g, '$11e999'))
  const text = JSON.stringify(r)
  ok(!/javascript|alert\(1\)|url\(|onerror=|polluted|evil|constructor|toString|__proto__/.test(text.replace(HOSTILE.replace(/"/g, '\\"'), '')), 'no link, address, script word, foreign key or file id reaches an item, apart from the text itself')
  ok(byText(r, HOSTILE)?.kind === 'text', 'markup in text is that text, character for character')
  const big = shapes(r)[0]
  eq([big.x, big.y, big.w, big.h, big.sw, big.opacity, big.rot, big.stroke, big.fill], [LIMIT, -LIMIT, LIMIT, 1, 64, 0, undefined, undefined, 'none'], 'huge and infinite numbers are clamped, a non-number is the least, bad colours are defaults')
  ok(byText(r, HOSTILE)?.size === 400 && byText(r, HOSTILE)?.color === undefined, 'a huge font size is clamped; a colour that is a script is dropped')
  eq(lostN(r, 'bad'), 4, 'what is not an element is counted as damaged, never thrown on')
  const [a] = edges(r)
  eq([a.from.x, a.to.x, a.to.y, a.to.el, a.pts], [0, 1, 2, shapes(r).find((s) => s.x === 10)?.id, [LIMIT, 5]], 'points that are not two numbers are skipped, an infinite one is clamped; ids are only keys, __proto__ included')
  ok(shapes(r).every((s) => /^s\d+$/.test(s.id)) && edges(r).every((e) => /^e\d+$/.test(e.id)) && /^p\d+$/.test(r.pages[0].id), 'every id is minted here')
  ok(({} as Record<string, unknown>).type === undefined && ({} as Record<string, unknown>).x === undefined, 'Object.prototype is untouched')
  eq(repairs(r), [], 'the app\'s own loader has nothing to repair')

  const long = read(fileOf([T('t', 'x'.repeat(MAX_LABEL + 5))]))
  eq([shapes(long)[0].text?.length, lostN(long, 'label-long')], [MAX_LABEL, 1], 'a label past the limit is cut and said')
  const many = read(fileOf([L('line', 'l', Array.from({ length: 5000 }, (_, i) => [i, i % 7]))]))
  const ml = edges(many)[0]
  eq([ml.pts?.length, ml.from.x, ml.to.x, lostN(many, 'points')], [(MAX_POINTS - 2) * 2, 0, 4999, 1], 'a line with too many points keeps an even sample, its first and last, and says so')
}

H('5. hostile input is refused, quickly')
{
  const t0 = performance.now()
  const els = Array.from({ length: MAX_ELEMENTS + 1 }, (_, i) => ({ type: 'rectangle', id: `r${i}` }))
  eq(refusal(fileOf(els)), 'too-big', `${MAX_ELEMENTS + 1} elements are refused whole`)
  eq(refusal(JSON.stringify({ type: 'excalidraw/clipboard', elements: Array(100_000).fill(0) })), 'too-big', '100,000 elements on the clipboard are refused by count')
  const libEls = Array.from({ length: 1000 }, () => ({ elements: Array(60).fill({ type: 'rectangle' }) }))
  eq(refusal(JSON.stringify({ type: 'excalidrawlib', version: 2, libraryItems: libEls })), 'too-big', 'a library counts every item\'s elements against one limit')
  ok(performance.now() - t0 < 5000, `counted, not built (${Math.round(performance.now() - t0)} ms)`)
  let tooBig = 'accepted'
  try { readExcalidraw(new Uint8Array(MAX_FILE + 1)) } catch (e) { tooBig = (e as ExcalidrawError).code }
  eq(tooBig, 'too-big', 'a file past 32 MB is refused before it is read')
  const t1 = performance.now()
  const deep = `{"type":"excalidraw","elements":[${'['.repeat(200_000)}${']'.repeat(200_000)}]}`
  const d = refusal(deep)
  ok(d === 'empty' && performance.now() - t1 < 5000, `200,000 levels of nesting: nothing is recursed into (${d}, ${Math.round(performance.now() - t1)} ms)`)
  eq([refusal('not json'), refusal('{"type":"excalidraw",'), refusal('{"type":"excalidraw/clipboard","elements":{}}'), refusal('{"elements":[]}'), refusal('[1]'), refusal(fileOf([])), refusal(fileOf([E('rectangle', 'r', { isDeleted: true })]))],
    ['not-excalidraw', 'damaged', 'damaged', 'not-excalidraw', 'not-excalidraw', 'empty', 'empty'], 'not JSON, broken, wrong shape, not Excalidraw, empty: each refused with its own reason')
  let bin = 'accepted'
  try { readExcalidraw(new Uint8Array([0xff, 0xfe, 0x7b])) } catch (e) { bin = (e as ExcalidrawError).code }
  eq(bin, 'not-excalidraw', 'bytes that are not UTF-8 are not Excalidraw')
  eq(refusal(`\uFEFF${fileOf([E('rectangle', 'r')])}`), 'accepted', 'a byte-order mark is allowed')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
