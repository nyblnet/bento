// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: reading Visio .vsdx files.  node scripts/test-draw-vsdx.ts
//
// A .vsdx is a ZIP of XML parts and is untrusted. This rig holds
// draw/src/io/vsdx.ts and its ZIP reader (io/zip.ts) to:
//
//   1. WHAT A DRAWING BECOMES (golden). Kinds from master names, boxes from
//      inches with y up (pins, local pins, turns, groups, a drawing scale),
//      text, plain colours, lines, glued connectors with their pins, routes
//      and tips, pages in order.
//   2. WHAT IS LOST IS SAID. Unknown masters by name, pictures, data, links,
//      layers, themes, theme colours, fields, groups, background pages,
//      macros, loose ends.
//   3. ONLY DATA COMES OUT. Markup in text is text; a colour that is not
//      #rrggbb never reaches an item; ids are ours; the result passes the
//      app's own loader with nothing to repair.
//   4. HOSTILE FILES ARE REFUSED, quickly and whole: not a ZIP, an old binary
//      .vsd, a truncated archive, an encrypted entry, ZIP64, too many entries,
//      an entry that lies about its size, one that claims more than deflate
//      can give, a body past the budget, 100,000 shapes, entity declarations,
//      groups nested too deep, too many pages or masters. Path names that
//      climb out are only names: nothing is written anywhere.
//
// Fixtures are built here (scripts/lib/draw-vsdx-fixture.mjs) with node:zlib.
// Node 22+; no DOM.

import { deflateRawSync } from 'node:zlib'
import { existsSync } from 'node:fs'
import { connect, connections, flowchart, line, shape, vsdx, zip } from './lib/draw-vsdx-fixture.mjs'
import { MAX_INFLATED, MAX_LABEL, MAX_SHAPES, readVsdx, VsdxError, type VsdxImported, type VsdxLostCode } from '../draw/src/io/vsdx.ts'
import { ZIP_MAX_ENTRIES } from '../draw/src/io/zip.ts'
import { FORMAT, ROUTER, VERSION, isEdge, parseDoc, type Edge, type Shape } from '../draw/src/model.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

const minter = () => { let n = 0; return (p: string): string => `${p}${++n}` }
const read = (b: Uint8Array): Promise<VsdxImported> => readVsdx(new Uint8Array(b), minter())
const refusal = async (b: Uint8Array): Promise<string> => {
  try { await read(b); return 'accepted' } catch (e) { return e instanceof VsdxError ? e.code : `threw ${(e as Error).message}` }
}
const timed = async (b: Uint8Array): Promise<[string, number]> => { const t = performance.now(); const r = await refusal(b); return [r, Math.round(performance.now() - t)] }
const lostN = (r: VsdxImported, code: VsdxLostCode): number => r.lost.find((l) => l.code === code)?.n ?? 0
const shapes = (r: VsdxImported, p = 0): Shape[] => r.pages[p].shapes.filter((s): s is Shape => !isEdge(s))
const edges = (r: VsdxImported, p = 0): Edge[] => r.pages[p].shapes.filter(isEdge)
const byText = (r: VsdxImported, t: string, p = 0): Shape | undefined => shapes(r, p).find((s) => s.text === t)
const box = (s: Shape | undefined): number[] => (s ? [s.x, s.y, s.w, s.h] : [])
const repairs = (r: VsdxImported): string[] => {
  const p = parseDoc(JSON.stringify({ format: FORMAT, version: VERSION, router: ROUTER, docId: 'd', title: 't', pages: r.pages }))
  return p.ok ? p.repaired : [`refused: ${p.err}`]
}
const one = (shapesXml: string, more: Record<string, unknown> = {}) => vsdx({ pages: [{ name: 'P', shapes: shapesXml, ...more }] })

// ───────────────────────────────────────────────────── 1. golden mapping
H('1. what a drawing becomes')
{
  const r = await read(flowchart())
  eq(r.pages.map((p) => p.name), ['Order flow', 'Notes'], 'the pages, in order, by name')
  eq(r.pages[0].shapes.map((s) => s.kind), ['process', 'decision', 'process', 'rect', 'edge', 'edge'], 'kinds come from the masters\' names; a picture holds its place as a rectangle')
  // 96 px to the inch, y down from the top of an 11 inch page
  eq(box(byText(r, 'Take order')), [120, 156, 144, 72], 'a box: pin (2, 9), 1.5 × 0.75 in → (120, 156) 144 × 72 px')
  eq(box(byText(r, 'In stock?')), [120, 336, 144, 96], 'a decision of 1.5 × 1 in at (2, 7)')
  const ship = byText(r, 'Ship <now> & bill')
  ok(ship && ship.fill === '#DAE8FC', `text is plain, entities decoded and marks dropped; a plain fill is kept (${JSON.stringify(ship)})`)
  const [e1, e2] = edges(r)
  const ids = shapes(r).map((s) => s.id)
  eq([e1.from.el, e1.to.el, e2.from.el, e2.to.el], [ids[0], ids[1], ids[1], ids[2]], 'both connectors are glued at both ends, to the right shapes')
  eq([e1.route, e1.end, e1.start, e2.text], [undefined, 'triangle', undefined, 'yes'], 'a dynamic connector is an elbow; its master\'s filled arrowhead is a triangle; its text is its label')
  eq([e1.from.x, e1.from.y, e1.to.x, e1.to.y], [192, 228, 192, 336], 'a glued end keeps where Visio drew it, as its fallback')
  eq((r.pages[1].shapes[0] as Shape).text, 'Second page', 'the second page has its shape')
  ok(lostN(r, 'picture') === 1 && lostN(r, 'theme') === 1, `the picture and the theme are listed (${JSON.stringify(r.lost)})`)
  eq(repairs(r), [], 'it passes the app\'s own loader with nothing to repair')
  const again = await read(flowchart())
  ok(JSON.stringify(again) === JSON.stringify(r), 'the same file reads the same way twice')
  ok(r.pages[0].shapes.every((s) => /^[se]\d+$/.test(s.id)) && /^p\d+$/.test(r.pages[0].id), 'every id is minted here, none is the file\'s')
}
{
  // every master name in the table, and what is not
  const names: Array<[string, string]> = [
    ['Rectangle', 'rect'], ['Rounded rectangle', 'round'], ['Ellipse', 'ellipse'], ['Circle', 'ellipse'], ['Diamond', 'diamond'],
    ['Triangle', 'triangle'], ['Hexagon', 'hexagon'], ['Parallelogram', 'parallelogram'], ['Trapezoid', 'trapezoid'], ['5-Point Star', 'star'],
    ['Cylinder', 'cylinder'], ['Cloud', 'cloud'], ['Process', 'process'], ['Decision', 'decision'], ['Start/End', 'terminator'],
    ['Terminator', 'terminator'], ['Data', 'data'], ['Document', 'document'], ['Multiple documents', 'documents'], ['Subprocess', 'predefined'],
    ['Predefined process', 'predefined'], ['Manual input', 'manual'], ['Manual operation', 'manualop'], ['Preparation', 'preparation'],
    ['Delay', 'delay'], ['Database', 'database'], ['Stored data', 'storeddata'], ['Internal storage', 'internal'], ['Display', 'display'],
    ['On-page reference', 'onpage'], ['Off-page reference', 'offpage'], ['Note', 'note'], ['Class', 'umlclass'], ['Actor', 'actor'],
    ['Use Case', 'usecase'], ['Server', 'server'], ['PC', 'computer'], ['Firewall', 'firewall'], ['Container', 'frame'], ['Process.12', 'process'],
  ]
  const masters = names.map(([n], i) => ({ id: String(100 + i), nameU: n, shapes: shape({ id: '5' }) }))
  masters.push({ id: '99', nameU: 'Widget <b>', shapes: shape({ id: '5' }) })
  const xml = names.map((_, i) => shape({ id: String(i + 1), master: String(100 + i), pinX: i, pinY: 1 })).join('')
    + shape({ id: '500', master: '99', text: 'w' })
    + shape({ id: '501', nameU: 'Sheet.7', sections: '<Section N="Geometry" IX="0"><Row T="MoveTo" IX="1"/><Row T="Ellipse" IX="2"/></Section>' })
    + shape({ id: '502', nameU: 'Sheet.8', text: 'only words', noGeo: true })
    + shape({ id: '503', nameU: 'Sheet.9', text: 'boxless', sections: '<Section N="Geometry" IX="0"><Cell N="NoFill" V="1"/><Cell N="NoLine" V="1"/><Row T="MoveTo" IX="1"/></Section>' })
    + shape({ id: '504', nameU: 'Sheet.10', cells: { Rounding: 0.1 } })
  const r = await read(vsdx({ masters, pages: [{ name: 'Kinds', shapes: xml }] }))
  const got = shapes(r).map((s) => s.kind)
  const want = [...names.map(([, k]) => k), 'rect', 'ellipse', 'text', 'text', 'round']
  const wrong = want.map((k, i) => (got[i] === k ? '' : `${names[i]?.[0] ?? i}: ${got[i]}`)).filter(Boolean)
  ok(!wrong.length, `every known master becomes its kind; an unknown one a rectangle; a drawn ellipse an ellipse; words alone are text (${wrong.join(', ') || 'all'})`)
  eq(r.lost.find((l) => l.code === 'shape'), { code: 'shape', n: 1, names: ['Widget <b>'] }, 'an unknown master is listed by its own name, as text; a plain "Sheet" is not')
}
{
  // turns and local pins: Visio turns counter-clockwise about the pin
  const r = await read(one(
    shape({ id: '1', pinX: 4, pinY: 4, w: 2, h: 1, angle: Math.PI / 2, cells: { LocPinX: 0, LocPinY: 0 }, text: 'turned' })
    + shape({ id: '2', pinX: 1, pinY: 1, w: 1, h: 1, angle: -Math.PI / 6, text: 'thirty' })
    + shape({ id: '3', pinX: 1, pinY: 3, w: 1, h: 1, angle: Math.PI, text: 'half' }),
  ))
  const t = byText(r, 'turned')!
  eq([...box(t), t.rot], [240, 528, 192, 96, -90], 'a quarter turn about a corner pin: the box is centred where Visio draws it and turned clockwise -90')
  eq([byText(r, 'thirty')!.rot, byText(r, 'half')!.rot], [30, 180], 'a clockwise turn is a positive one here; half a turn is 180')
}
{
  // groups: children in the group's own inches, turned with it
  const kids = shape({ id: '11', pinX: 0.5, pinY: 0.5, w: 0.5, h: 0.5, text: 'child' }) + shape({ id: '12', pinX: 1.5, pinY: 1.5, w: 0.5, h: 0.5, text: 'other' })
  const r = await read(one(
    shape({ id: '10', type: 'Group', pinX: 4, pinY: 4, w: 2, h: 2, kids, text: 'Group title' })
    + shape({ id: '20', type: 'Group', pinX: 4, pinY: 8, w: 2, h: 2, angle: Math.PI / 2, kids: shape({ id: '21', pinX: 0.5, pinY: 0.5, w: 0.5, h: 0.5, text: 'turned child' }) })
    + line({ id: '30', bx: 0, by: 0, ex: 1, ey: 1 }),
    { connects: connect('30', 'BeginX', '11') + connect('30', 'EndX', '21') },
  ))
  eq(box(byText(r, 'child')), [312, 696, 48, 48], 'a group\'s child is placed from the group\'s corner')
  const tc = byText(r, 'turned child')!
  eq([...box(tc), tc.rot], [408, 312, 48, 48, -90], 'a turned group turns its children with it, about its pin')
  ok(byText(r, 'Group title')?.kind === 'text', 'a group\'s own words are kept as text')
  const e = edges(r)[0]
  ok(e.from.el === byText(r, 'child')!.id && e.to.el === tc.id, 'a connector glued to shapes inside groups stays glued')
  eq(lostN(r, 'group'), 2, 'each group flattened is listed')
}
{
  // a stencil shape that is a group of parts (Visio's server, class, actor)
  // is that one shape: the kind of its master, with the words of its parts,
  // and a connector glued to it holds; a group with no known master is still
  // taken apart
  const parts = (a: string, b: string) => shape({ id: a, pinX: 0.5, pinY: 0.5, w: 0.8, h: 0.8 }) + shape({ id: b, pinX: 0.5, pinY: 0.2, w: 0.6, h: 0.1 })
  const r = await read(vsdx({
    masters: [{ id: '2', nameU: 'Server', shapes: shape({ id: '5', type: 'Group', w: 1, h: 1, kids: parts('6', '7') }) }],
    pages: [{
      name: 'Net',
      shapes: shape({ id: '1', master: '2', type: 'Group', pinX: 2, pinY: 9, w: 1, h: 1, text: 'Web', kids: parts('8', '9') })
        + shape({ id: '2', master: '2', type: 'Group', pinX: 5, pinY: 9, w: 1, h: 1, kids: shape({ id: '10', masterShape: '6', pinX: 0.5, pinY: 0.5, w: 0.8, h: 0.8, text: 'db01' }) + shape({ id: '11', masterShape: '7', pinX: 0.5, pinY: 0.2, w: 0.6, h: 0.1 }) })
        + line({ id: '3', bx: 2.5, by: 9, ex: 4.5, ey: 9 }),
      connects: connect('3', 'BeginX', '1') + connect('3', 'EndX', '2'),
    }],
  }))
  const got = shapes(r)
  eq(got.map((s) => [s.kind, s.text ?? '']), [['server', 'Web'], ['server', 'db01']], 'a group from a known master is one shape of its kind, its words its own or its parts\'')
  eq(box(got[0]), [144, 144, 96, 96], 'and has the group\'s box')
  const e = edges(r)[0]
  ok(e.from.el === got[0].id && e.to.el === got[1].id, 'a connector glued to such a group stays glued')
  eq(lostN(r, 'group') + lostN(r, 'end'), 0, 'nothing is listed as taken apart or come loose')
}
{
  // connection points, sides, loose ends
  const pts = connections([[0.75, 0.75], [1.5, 0.375], [0.3, 0]])
  const r = await read(one(
    shape({ id: '1', pinX: 2, pinY: 9, w: 1.5, h: 0.75, sections: pts, text: 'A' })
    + shape({ id: '2', pinX: 5, pinY: 9, w: 1.5, h: 0.75, sections: pts, text: 'B' })
    + line({ id: '3', bx: 2, by: 9.375, ex: 4.25, ey: 9 })
    + line({ id: '4', bx: 2.3, by: 8.625, ex: 7, ey: 2 })
    + line({ id: '5', bx: 1, by: 1, ex: 2, ey: 2 }),
    { connects: connect('3', 'BeginX', '1', 'Connections.X1') + connect('3', 'EndX', '2', 'Connections.X2') + connect('4', 'BeginX', '1', 'Connections.X3') + connect('4', 'EndX', '99') + connect('5', 'BeginX', '3') },
  ))
  const [a, b, c] = edges(r)
  eq([a.from.side, a.to.side, b.from.at, b.to.el], ['top', 'right', [0.2, 1], undefined], 'connection points on a side\'s middle are sides; others are points; a shape that is not there leaves a free end')
  eq([b.to.x, b.to.y, c.from.el], [672, 864, undefined], 'a free end is where Visio drew it; an end glued to another connector comes loose')
  eq(lostN(r, 'end'), 2, 'the ends that came loose are listed')
}
{
  // routes and tips
  const r = await read(vsdx({
    masters: [{ id: '7', nameU: 'Dynamic connector', shapes: line({ id: '5', bx: 0, by: 0, ex: 1, ey: 0 }) }, { id: '8', nameU: 'Curved connector', shapes: line({ id: '5', bx: 0, by: 0, ex: 1, ey: 0 }) }],
    pages: [{
      name: 'R', shapes: line({ id: '1', master: '7', bx: 0, by: 0, ex: 1, ey: 0 }) + line({ id: '2', master: '7', bx: 0, by: 0, ex: 1, ey: 0, cells: { ConLineRouteExt: 2 } })
        + line({ id: '3', master: '7', bx: 0, by: 0, ex: 1, ey: 0, cells: { ConLineRouteExt: 1 } }) + line({ id: '4', master: '8', bx: 0, by: 0, ex: 1, ey: 0 })
        + line({ id: '5', bx: 0, by: 0, ex: 1, ey: 0, cells: { BeginArrow: 20, EndArrow: 1 } }) + line({ id: '6', bx: 0, by: 0, ex: 1, ey: 0, cells: { BeginArrow: 22, EndArrow: 0 } }),
    }],
  }))
  eq(edges(r).map((e) => [e.route ?? 'elbow', e.start ?? 'none', e.end ?? 'arrow']), [
    ['elbow', 'none', 'none'], ['curve', 'none', 'none'], ['straight', 'none', 'none'], ['curve', 'none', 'none'], ['straight', 'dot', 'arrow'], ['straight', 'diamond', 'none'],
  ], 'dynamic connectors are elbows, curved ones curves, drawn lines straight; arrowheads become tips, none is none')
}
{
  // looks
  const r = await read(one(
    shape({ id: '1', text: 'red', cells: { FillForegnd: '#ff0000', LineColor: '#00ff00', LineWeight: 0.0208333333, LinePattern: 2 } })
    + shape({ id: '2', text: 'bare', cells: { FillPattern: 0, LinePattern: 0 } })
    + shape({ id: '3', text: 'themed', cells: { FillForegnd: 'Themed', LineColor: '4', LinePattern: 3 } })
    + shape({ id: '4', text: 'styled', sections: '<Section N="Character"><Row IX="0"><Cell N="Size" V="0.25"/><Cell N="Color" V="#123456"/><Cell N="Style" V="3"/></Row></Section><Section N="Paragraph"><Row IX="0"><Cell N="HorzAlign" V="0"/></Row></Section>' })
    + shape({ id: '5', text: 'url', cells: { FillForegnd: 'url(https://example.test/f)', LineColor: 'javascript:x' } }),
  ))
  const red = byText(r, 'red')!, bare = byText(r, 'bare')!, themed = byText(r, 'themed')!, styled = byText(r, 'styled')!, url = byText(r, 'url')!
  eq([red.fill, red.stroke, red.sw, red.dash], ['#FF0000', '#00FF00', 2, 'dashed'], 'plain fill and line colours, a line weight in points, a dashed line')
  eq([bare.fill, bare.stroke], ['none', 'none'], 'no fill pattern is no fill; no line pattern is no line')
  eq([themed.fill, themed.stroke, themed.dash], [undefined, undefined, 'dotted'], 'a theme or palette colour is the kind\'s own colour')
  eq([styled.size, styled.color, styled.bold, styled.align], [24, '#123456', true, 'left'], 'text size, colour, bold and alignment')
  ok(url.fill === undefined && url.stroke === undefined && !JSON.stringify(r).includes('example.test') && !JSON.stringify(r).includes('javascript'), 'a colour that is an address or a script never reaches an item')
  ok(lostN(r, 'theme-color') === 2 && lostN(r, 'text-format') === 1, `theme colours and italic are listed (${JSON.stringify(r.lost)})`)
}
{
  // text: fields, marks, long, markup
  const r = await read(one(
    shape({ id: '1', text: 'Due <fld IX="0">21/12/2026</fld>soon' })
    + shape({ id: '2', text: 'one\u2028two\r\nthree\u0001\u0007' })
    + shape({ id: '3', text: 'x'.repeat(MAX_LABEL + 50) })
    + shape({ id: '4', text: '&lt;script&gt;alert(1)&lt;/script&gt;<![CDATA[<img src=x>]]>' }),
  ))
  const t = shapes(r).map((s) => s.text)
  eq([t[0], t[1], t[2]?.length], ['Due soon', 'one\ntwo\nthree', MAX_LABEL], 'fields are left out, line marks are line breaks, control characters go, a long label is cut')
  eq(t[3], '<script>alert(1)</script><img src=x>', 'markup in a shape\'s text is its text')
  ok(lostN(r, 'field') === 1 && lostN(r, 'label-long') === 1, 'the field and the cut label are listed')
}
{
  // what is lost, and what is skipped
  const r = await read(vsdx({
    pages: [
      { name: 'Fore', shapes: shape({ id: '1', text: 'a', sections: '<Section N="Property"><Row N="Cost"><Cell N="Value" V="12"/></Row></Section><Section N="Hyperlink"><Row N="H"><Cell N="Address" V="https://example.test"/></Row></Section>', cells: { LayerMember: '0' } }), sheetXml: '<Section N="Layer"><Row IX="0"/></Section>' },
      { name: 'Back', background: true, shapes: shape({ id: '1', text: 'b' }) },
      { name: 'Scaled', sheet: { DrawingScale: 100, PageScale: 1, PageHeight: 1100 }, shapes: shape({ id: '1', pinX: 200, pinY: 900, w: 150, h: 75, text: 'scaled' }) },
    ],
    extra: [{ name: 'visio/vbaProject.bin', data: 'x' }],
  }))
  eq(r.pages.map((p) => p.name), ['Fore', 'Scaled'], 'a background page is not brought in')
  for (const code of ['data', 'link', 'layer', 'background', 'macro'] as const) ok(lostN(r, code) >= 1, `${code} is listed`)
  ok(!JSON.stringify(r.pages).includes('example.test'), 'a link\'s address is not in the drawing')
  eq(box(byText(r, 'scaled', 1)), [120, 156, 144, 72], 'a drawing at 1:100 is read on its paper: 200 in at that scale is 2 in, and PageHeight is in drawing units as the pins are')
}
{
  // no page list: the page parts in order
  const b = vsdx({ noPageList: true, pages: [{ name: 'x', shapes: shape({ id: '1', text: 'first' }) }, { name: 'y', shapes: shape({ id: '1', text: 'second' }) }] })
  const r = await read(b)
  eq(r.pages.map((p) => (p.shapes[0] as Shape).text), ['first', 'second'], 'without a page list the page parts are read in order')
}
{
  // stored, not deflated
  const r = await read(vsdx({ store: true, pages: [{ name: 'S', shapes: shape({ id: '1', text: 'stored' }) }] }))
  eq((r.pages[0].shapes[0] as Shape).text, 'stored', 'stored entries are read as well as deflated ones')
}

// ───────────────────────────────────────────────────── 4. hostile files
H('4. hostile files')
const good = flowchart()
eq(await refusal(new TextEncoder().encode('hello')), 'not-vsdx', 'text is not a .vsdx')
eq(await refusal(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])), 'old-visio', 'an old binary .vsd (or a protected file) is named as such')
eq(await refusal(zip([{ name: 'word/document.xml', data: '<w/>' }])), 'not-vsdx', 'another Office file is not a .vsdx')
eq(await refusal(good.subarray(0, good.length - 30)), 'damaged', 'a truncated archive is damaged')
{
  const enc = zip([{ name: 'visio/document.xml', data: '<VisioDocument/>' }, { name: 'visio/pages/page1.xml', data: '<PageContents><Shapes><Shape ID="1"/></Shapes></PageContents>', flags: 0x0801 }])
  eq(await refusal(enc), 'damaged', 'an encrypted entry is refused')
}
{
  const b = Buffer.from(good)
  const end = b.length - 22
  b.writeUInt16LE(0xffff, end + 10)
  b.writeUInt16LE(0xffff, end + 8)
  eq(await refusal(b), 'too-big', 'a ZIP64 archive is refused')
  const many = zip(Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({ name: `f${i}`, data: '', store: true })))
  eq(await refusal(many), 'too-big', `more than ${ZIP_MAX_ENTRIES} entries are refused`)
}
{
  // inflate counting: wrap the decompressor and see what came out
  const Real = globalThis.DecompressionStream
  const seen = { made: 0, most: 0 }
  globalThis.DecompressionStream = function (how: CompressionFormat) {
    const real = new Real(how)
    const w = real.writable.getWriter(), r = real.readable.getReader()
    return {
      writable: new WritableStream({ write(c: Uint8Array) { seen.most = Math.max(seen.most, c.length); return w.write(c) }, close: () => w.close(), abort: (why: unknown) => w.abort(why) }),
      readable: new ReadableStream({ async pull(c) { const { done, value } = await r.read(); if (done) c.close(); else { seen.made += value.length; c.enqueue(value) } }, cancel: (why) => r.cancel(why) }, { highWaterMark: 0 }),
    }
  } as unknown as typeof DecompressionStream
  const page = (pad: number) => `<PageContents><Shapes><Shape ID="1"><Text>x</Text></Shape></Shapes>${' '.repeat(pad)}</PageContents>`
  // 8 MB of spaces that says it is 2 KB
  const liarZip = zip([{ name: 'visio/document.xml', data: '<VisioDocument/>' }, { name: 'visio/pages/page1.xml', data: page(8 << 20), lie: 2048 }])
  seen.made = 0
  const [lr, lt] = await timed(liarZip)
  ok(lr === 'too-big' && seen.made > 2048 && seen.made < 6 << 20, `an entry that gives more than it says is stopped there (${lr}, ${(seen.made / 1024).toFixed(0)} KB of 8 MB came out, ${lt} ms)`)
  // claims 10 MB from 100 bytes: not even started
  const ratio = zip([{ name: 'visio/document.xml', data: '<VisioDocument/>' }, { name: 'visio/pages/page1.xml', body: Buffer.alloc(100), data: 'x', lie: 10 << 20 }])
  seen.made = 0
  eq([await refusal(ratio), seen.made], ['too-big', 0], 'an entry that claims more than deflate can give is refused before it is inflated')
  // 1 GB of spaces that says so: over the part limit before a byte
  const huge = zip([{ name: 'visio/document.xml', data: '<VisioDocument/>' }, { name: 'visio/pages/page1.xml', body: deflateRawSync(Buffer.alloc(1)), data: 'x', lie: 1 << 30 }])
  seen.made = 0
  eq([await refusal(huge), seen.made], ['too-big', 0], 'an entry larger than a part may be is refused before it is inflated')
  // five honest pages of 15 MB each: past the 64 MB budget
  const body = deflateRawSync(Buffer.from(page(15 << 20)))
  const entries = [{ name: 'visio/document.xml', data: '<VisioDocument/>' }]
  const pageList = { name: 'visio/pages/pages.xml', data: `<Pages xmlns:r="r">${[1, 2, 3, 4, 5].map((i) => `<Page ID="${i}" Name="p${i}"><Rel r:id="r${i}"/></Page>`).join('')}</Pages>` }
  const rels = { name: 'visio/pages/_rels/pages.xml.rels', data: `<Relationships>${[1, 2, 3, 4, 5].map((i) => `<Relationship Id="r${i}" Target="page${i}.xml"/>`).join('')}</Relationships>` }
  const pages5 = [1, 2, 3, 4, 5].map((i) => ({ name: `visio/pages/page${i}.xml`, body, data: page(15 << 20) }))
  seen.made = 0
  const [br, bt] = await timed(zip([...entries, pageList, rels, ...pages5]))
  ok(br === 'too-big' && seen.made <= MAX_INFLATED + (5 << 20) && seen.most <= 4096, `five honest 15 MB pages pass the 64 MB budget and are refused, fed 4 KB at a time (${br}, ${(seen.made / 1048576).toFixed(1)} MB, at most ${seen.most} B fed, ${bt} ms)`)
  globalThis.DecompressionStream = Real
}
{
  const many = '<Shape ID="1"/>'.repeat(MAX_SHAPES * 2)
  const [r, ms] = await timed(one(many))
  ok(r === 'too-big' && ms < 5000, `100,000 shapes are refused, quickly (${r}, ${ms} ms)`)
  const [e, ems] = await timed(zip([{ name: 'visio/document.xml', data: '<VisioDocument/>' }, { name: 'visio/pages/page1.xml', data: `<!DOCTYPE PageContents [<!ENTITY a "${'a'.repeat(1000)}"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]><PageContents><Shapes><Shape ID="1"><Text>&c;&c;&c;</Text></Shape></Shapes></PageContents>` }]))
  ok(e === 'damaged' && ems < 2000, `a page that declares its own entities is refused, nothing expanded (${e}, ${ems} ms)`)
  let deep = shape({ id: '99', text: 'bottom' })
  for (let i = 0; i < 20; i++) deep = shape({ id: String(200 + i), type: 'Group', kids: deep })
  eq(await refusal(one(deep)), 'too-big', 'groups nested past the limit are refused')
  {
    // a page under the shape limit whose shapes carry many cells passes the
    // XML reader's element limit first: that is a large file, not a damaged one
    let page = ''
    for (let i = 0; i < 20_000; i++) page += shape({ id: String(i + 1), pinX: i % 100, pinY: i / 100, text: 'n' })
    eq(await refusal(one(page)), 'too-big', 'a page past the XML element limit is refused as too large, not as damaged')
  }
  const pages = Array.from({ length: 201 }, (_, i) => ({ name: `p${i}`, shapes: shape({ id: '1', text: 'x' }) }))
  eq(await refusal(vsdx({ pages })), 'too-big', 'more than 200 pages are refused')
  const masters = Array.from({ length: 2001 }, (_, i) => ({ id: String(i + 1), nameU: 'M', shapes: '' }))
  eq(await refusal(vsdx({ masters, pages: [{ name: 'p', shapes: shape({ id: '1', text: 'x' }) }] })), 'too-big', 'more than 2,000 masters are refused')
  eq(await refusal(one('')), 'empty', 'a file with nothing on its pages is empty')
}
{
  // names that climb out of the archive are only names
  const b = zip([
    { name: 'visio/document.xml', data: '<VisioDocument/>' },
    { name: 'visio/pages/pages.xml', data: '<Pages xmlns:r="r"><Page ID="1" Name="Climb"><Rel r:id="a"/></Page><Page ID="2" Name="Home &lt;b&gt;"><Rel r:id="b"/></Page></Pages>' },
    { name: 'visio/pages/_rels/pages.xml.rels', data: '<Relationships><Relationship Id="a" Target="../../../../../../tmp/bento-vsdx-escape.xml"/><Relationship Id="b" Target="/visio/pages/page2.xml"/></Relationships>' },
    { name: '../../../../../../tmp/bento-vsdx-escape.xml', data: '<PageContents><Shapes><Shape ID="1"><Text>escaped</Text></Shape></Shapes></PageContents>' },
    { name: 'visio/pages/page2.xml', data: '<PageContents><Shapes><Shape ID="1"><Text>home</Text></Shape></Shapes></PageContents>' },
    { name: 'visio/pages/page2.xml', data: '<PageContents><Shapes><Shape ID="1"><Text>second copy</Text></Shape></Shapes></PageContents>' },
    { name: 'C:\\Windows\\evil.xml', data: 'x' },
  ])
  const r = await read(b)
  eq(r.pages.map((p) => [p.name, (p.shapes[0] as Shape).text]), [['Home <b>', 'home']], 'a target that climbs out of the archive names nothing; an absolute one is a name in it; of two entries with one name the first is read')
  ok(!existsSync('/tmp/bento-vsdx-escape.xml'), 'nothing was written where the name points')
}

console.log(`\ntest-draw-vsdx: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
