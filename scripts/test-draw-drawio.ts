// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: reading draw.io files.  node scripts/test-draw-drawio.ts
//
// An imported file is untrusted, and an importer's quiet failures are the bad
// ones: a connector that comes loose, a label that vanishes, a shape measured
// from the wrong corner. This rig holds:
//
//   1. WHAT A DRAWING BECOMES. Kinds, boxes (a child's place is measured from
//      its parent), glued ends, waypoints, labels on lines, looks.
//   2. THE SAME DRAWING FROM EVERY CONTAINER: plain, compressed, a bare model,
//      the .svg export and the .png export (tEXt and zTXt).
//   3. WHAT IS LOST IS SAID. Unknown shapes, pictures, links, hidden layers.
//   4. ONLY DATA COMES OUT. Labels become text; colours and numbers are
//      checked; no id, URL or style string from the file reaches an item; and
//      the result passes the app's own loader with nothing to repair.
//   5. HOSTILE FILES ARE REFUSED, quickly: entity declarations, deep nesting,
//      too many cells, a body that inflates past the budget, loops of parents.
//
// Fixtures are written here by hand in draw.io's format. Node 22+; no DOM.

import { constants, deflateRawSync, deflateSync } from 'node:zlib'
import { ImportError, INFLATE_STEP, MAX_CELLS, MAX_INFLATED, MAX_LABEL, MAX_PAGES, plainText, readDrawio, type Imported, type LostCode } from '../draw/src/io/drawio.ts'
import { MAX_DEPTH, parseXml, XmlError } from '../draw/src/io/xml.ts'
import { FORMAT, ROUTER, VERSION, isEdge, parseDoc, type Edge, type Shape } from '../draw/src/model.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#xa;')
const minter = () => { let n = 0; return (p: string): string => `${p}${++n}` }
const model = (cells: string, extra = ''): string => `<mxGraphModel ${extra}><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`
const file = (...models: string[]): string => `<?xml version="1.0"?>\n<mxfile host="x"><!-- c -->${models.map((m, i) => `<diagram id="d${i}" name="Tab ${i + 1}">${m}</diagram>`).join('')}</mxfile>`
const box = (id: string, style: string, value = '', geo = 'x="0" y="0" width="100" height="50"', parent = '1'): string =>
  `<mxCell id="${id}" value="${attr(value)}" style="${attr(style)}" vertex="1" parent="${parent}"><mxGeometry ${geo} as="geometry"/></mxCell>`
const line = (id: string, style: string, from: string, to: string, inner = '', value = ''): string =>
  `<mxCell id="${id}" value="${attr(value)}" style="${attr(style)}" edge="1" parent="1" ${from && `source="${from}"`} ${to && `target="${to}"`}><mxGeometry relative="1" as="geometry">${inner}</mxGeometry></mxCell>`
const read = (xml: string | Uint8Array): Promise<Imported> => readDrawio(typeof xml === 'string' ? enc(xml) : xml, minter())
const refusal = async (xml: string | Uint8Array): Promise<string> => {
  try { await read(xml); return 'accepted' } catch (e) { return e instanceof ImportError ? e.code : `threw ${(e as Error).message}` }
}
const lostN = (r: Imported, code: LostCode): number => r.lost.find((l) => l.code === code)?.n ?? 0
const shapes = (r: Imported, p = 0): Shape[] => r.pages[p].shapes.filter((s): s is Shape => !isEdge(s))
const edges = (r: Imported, p = 0): Edge[] => r.pages[p].shapes.filter(isEdge)
const byText = (r: Imported, text: string): Shape | undefined => shapes(r).find((s) => s.text === text)
/** Through the app's own loader: how many repairs it needed. */
const repairs = (r: Imported): string[] => {
  const p = parseDoc(JSON.stringify({ format: FORMAT, version: VERSION, router: ROUTER, docId: 'd', title: 't', pages: r.pages }))
  return p.ok ? p.repaired : [`refused: ${p.err}`]
}

const FLOW = model([
  box('a', 'ellipse;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;', 'Start', 'x="40" y="20" width="120" height="60"'),
  box('b', 'rhombus;whiteSpace=wrap;html=1;', '<div><b>In</b> stock&nbsp;?</div><div>check</div>', 'x="40" y="160" width="120" height="80"'),
  box('c', 'rounded=1;html=1;dashed=1;fontStyle=1;fontSize=18;align=left;rotation=30;opacity=50;strokeWidth=3', 'Ship', 'x="300" y="160" width="120" height="60"'),
  line('e1', 'edgeStyle=orthogonalEdgeStyle;exitX=0.5;exitY=1;entryX=0.333;entryY=0;', 'a', 'b'),
  line('e2', 'endArrow=block;startArrow=oval;', 'b', 'c', '<Array as="points"><mxPoint x="200" y="120"/><mxPoint x="260" y="130"/></Array>', 'yes'),
  line('e3', 'curved=1;endArrow=none;', 'c', '', '<mxPoint x="500" y="300" as="targetPoint"/>'),
].join(''), 'background="#FAFAFA"')

H('1. what a drawing becomes')
{
  const r = await read(file(FLOW))
  const start = byText(r, 'Start'), check = byText(r, 'In stock ?\ncheck'), ship = byText(r, 'Ship')
  eq([start?.kind, start?.x, start?.y, start?.w, start?.h, start?.fill, start?.stroke], ['ellipse', 40, 20, 120, 60, '#dae8fc', '#6c8ebf'], 'an ellipse keeps its box and colours')
  eq(check?.kind, 'diamond', 'a rhombus is a diamond, and its HTML label is two lines of text')
  eq([ship?.kind, ship?.dash, ship?.bold, ship?.size, ship?.align, ship?.rot, ship?.opacity, ship?.sw], ['round', 'dashed', true, 18, 'left', 30, 0.5, 3], 'rounded, dashed, bold, size, alignment, rotation, opacity, width')
  const [e1, e2, e3] = edges(r)
  eq([e1.from.el, e1.from.side, e1.to.el, e1.to.at, e1.route], [start?.id, 'bottom', check?.id, [0.333, 0], undefined], 'glued ends: a side midpoint is a side, any other point keeps its fraction; orthogonal is the default route')
  eq([e2.route, e2.start, e2.end, e2.text, e2.pts], ['straight', 'dot', 'triangle', 'yes', [200, 120, 260, 130]], 'tips, label and waypoints')
  eq([e3.route, e3.end, e3.to.el, e3.to.x, e3.to.y], ['curve', 'none', undefined, 500, 300], 'a loose end is a free point')
  eq([r.pages[0].name, r.pages[0].bg], ['Tab 1', '#FAFAFA'], 'the page keeps its name and background')
  eq([r.items, lostN(r, 'label-format')], [6, 1], 'six items, and the bold word inside a label is reported')
  eq(repairs(r), [], 'the app\'s own loader has nothing to repair')
}
{
  const r = await read(file(model([
    box('lane', 'swimlane;', 'Lane', 'x="100" y="200" width="400" height="300"'),
    box('g', 'group', '', 'x="10" y="20" width="200" height="200"', 'lane'),
    box('in', '', 'inner', 'x="5" y="7" width="80" height="40"', 'g'),
    box('port', '', 'port', 'x="0.5" y="1" width="10" height="10" relative="1"', 'in').replace('as="geometry"/>', 'as="geometry"><mxPoint x="-5" y="-5" as="offset"/></mxGeometry>'),
    `<mxCell id="k" edge="1" parent="lane" style=""><mxGeometry as="geometry"><mxPoint x="1" y="2" as="sourcePoint"/><mxPoint x="3" y="4" as="targetPoint"/></mxGeometry></mxCell>`,
  ].join(''))))
  const inner = byText(r, 'inner'), port = byText(r, 'port')
  eq([inner?.x, inner?.y], [115, 227], 'a shape two parents down is placed from both of them')
  eq([port?.x, port?.y], [150, 262], 'a relative child is a fraction of its parent plus its offset')
  eq([edges(r)[0].from.x, edges(r)[0].to.y], [101, 204], 'a connector\'s free points are measured from its parent too')
  eq([shapes(r).map((s) => s.kind), lostN(r, 'swimlane')], [['frame', 'rect', 'rect'], 1], 'a swimlane is a frame under what it holds (and that is reported); a group draws nothing')
  const g = await read(file(model(box('g', 'group', '', 'x="10" y="20" width="200" height="100"') + box('b', '', 'B') + line('e', '', 'g', 'b'))))
  const held = shapes(g).find((s) => s.id === edges(g)[0].from.el)
  eq([held?.fill, held?.stroke, held?.w], ['none', 'none', 200], 'a group a connector is glued to is an unpainted box, so the line stays attached')
}
{
  const label = (id: string, x: string, text: string): string => box(id, 'edgeLabel;html=1;', text, `x="${x}" y="0" relative="1"`, 'e')
  const r = await read(file(model(box('a', '', 'A') + box('b', '', 'B') + line('e', '', 'a', 'b') + label('l1', '-0.5', 'near') + label('l2', '0.5', 'far'))))
  eq([edges(r)[0].text, edges(r)[0].labelAt, shapes(r).length, lostN(r, 'label-place')], ['near\nfar', 0.25, 2, 1], 'labels riding a connector become its label: every word kept, the first one\'s place kept, the rest reported')
}

{
  const want: Array<[string, string]> = [['cloud', 'cloud'], ['umlActor', 'actor'], ['cube', 'node'], ['folder', 'package'], ['note', 'note'], ['trapezoid', 'trapezoid'],
    ['callout', 'callout'], ['singleArrow', 'blockarrow'], ['endState', 'endstate'], ['component', 'component'], ['dataStorage', 'storeddata'], ['offPageConnector', 'offpage'],
    ['mxgraph.flowchart.multi-document', 'documents'], ['mxgraph.flowchart.preparation', 'preparation'], ['mxgraph.flowchart.manual_operation', 'manualop'], ['mxgraph.basic.star', 'star']]
  const r = await read(file(model(want.map(([name], i) => box(`k${i}`, `shape=${name};`, name)).join(''))))
  eq(want.map(([name]) => byText(r, name)?.kind), want.map(([, kind]) => kind), 'a shape this app draws too arrives as itself')
  eq([lostN(r, 'shape'), repairs(r)], [0, []], 'and is not reported as lost')
}

H('2. the same drawing from every container')
{
  const want = JSON.stringify((await read(file(FLOW))).pages[0].shapes)
  const packed = deflateRawSync(Buffer.from(encodeURIComponent(FLOW))).toString('base64')
  const chunk = (type: string, data: Buffer): Buffer => {
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length)
    return Buffer.concat([size, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)])
  }
  const png = (type: string, data: Buffer): Uint8Array => new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)), chunk(type, data), chunk('IEND', Buffer.alloc(0))]))
  const pct = encodeURIComponent(file(FLOW))
  const ways: Array<[string, string | Uint8Array]> = [
    ['compressed', file(packed)],
    ['a bare mxGraphModel', FLOW],
    ['an .svg export, whose own markup is never read', `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://example.test/x.dtd"><svg content="${attr(file(packed))}"><script>1</script><br></svg>`],
    ['a .png export (tEXt)', png('tEXt', Buffer.from(`mxfile\0${pct}`, 'latin1'))],
    ['a .png export (zTXt)', png('zTXt', Buffer.concat([Buffer.from('mxfile\0\0', 'latin1'), deflateSync(Buffer.from(pct))]))],
  ]
  for (const [name, bytes] of ways) {
    let got = ''
    try { got = JSON.stringify((await read(bytes)).pages[0].shapes) } catch (e) { got = (e as Error).message }
    ok(got === want, `${name} gives the same items${got === want ? '' : ` (${got.slice(0, 120)})`}`)
  }
  const two = await read(file(FLOW, packed))
  eq([two.pages.length, two.pages[1].name, new Set(two.pages.flatMap((p) => [p.id, ...p.shapes.map((s) => s.id)])).size], [2, 'Tab 2', 14], 'every page comes, plain and compressed together, and no id is used twice')
}

H('3. what is lost is said')
{
  const r = await read(file(model([
    box('1a', 'shape=mxgraph.aws4.lambda;', 'fn'), box('1b', 'shape=tape;', ''), box('1c', 'shape=image;image=https://example.test/x.png;', 'pic'),
    `<object id="o" label="wrapped" link="https://example.test/" owner="me"><mxCell style="" vertex="1" parent="1"><mxGeometry width="10" height="10" as="geometry"/></mxCell></object>`,
    `<mxCell id="layer2" parent="0" visible="0"/>`, box('h', '', 'hidden words', undefined, 'layer2'),
    box('v', '', 'gone', undefined, 'nowhere'), line('e', 'endArrow=ERmany;', '1a', 'h'),
  ].join(''))))
  eq(r.lost.find((l) => l.code === 'shape'), { code: 'shape', n: 2, names: ['mxgraph.aws4.lambda', 'tape'] }, 'unknown shapes are counted and named, and kept as rectangles')
  eq([lostN(r, 'picture'), lostN(r, 'link'), lostN(r, 'data'), lostN(r, 'hidden'), lostN(r, 'unreachable'), lostN(r, 'end'), lostN(r, 'tip')], [1, 1, 1, 1, 1, 1, 1], 'a picture, a link, data fields, a hidden layer, a stray shape, a loose end and an unknown tip are each reported')
  eq([byText(r, 'wrapped')?.kind, byText(r, 'hidden words')], ['rect', undefined], 'a wrapped shape takes its wrapper\'s label; a hidden one is not brought in')
  ok(edges(r)[0].from.el && !edges(r)[0].to.el, 'a connector to something left behind keeps its other end glued')
}

H('4. only data comes out')
{
  eq(plainText('a<br>b<div>c</div><script>alert(1)</script>d &amp; &lt;img&gt; 1 < 2'), 'a\nb\nc\nd & <img> 1 < 2', 'an HTML label is flattened; script bodies go; what was escaped stays text')
  const evil = '"><img src=x onerror=alert(1)>'
  const r = await read(file(model([
    box(attr('__proto__'), `html=1;fillColor=url(https://example.test/a);strokeColor=red" onload="x;fontColor=var(--x);constructor=1;strokeWidth=1e999;fontSize=NaN;rotation=Infinity`, `<b onclick=x>hi</b><img src=https://example.test/p.png>`, 'x="1e308" y="-Infinity" width="-5" height="NaN"'),
    box(attr(evil), '', evil), line('e', '', attr('__proto__'), attr(evil)),
  ].join(''), `background="${attr(evil)}"`)))
  const out = JSON.stringify(r.pages)
  const hi = byText(r, 'hi')!
  ok(!/example\.test|onload|onclick|var\(|url\(|__proto__|constructor/.test(out), 'no URL, handler, style string or id from the file reaches an item')
  eq([hi.fill, hi.stroke, hi.color, hi.sw, hi.size, hi.rot], ['#FFFFFF', '#000000', '#000000', 1, 12, undefined], 'a colour or number that is not one becomes the default')
  ok([hi.x, hi.y, hi.w, hi.h].every(Number.isFinite) && hi.w >= 1 && hi.h >= 1, `its box is finite and has a size (${[hi.x, hi.y, hi.w, hi.h]})`)
  ok(byText(r, evil), 'a label that is not HTML is kept as it was written, as text')
  ok(r.pages[0].bg === undefined && edges(r)[0].from.el === hi.id && ({} as Record<string, unknown>).x === undefined, 'a background that is not a colour is dropped; an id named __proto__ is only a name')
  eq(repairs(r), [], 'and the loader still has nothing to repair')
  // every place the format keeps an address, each one a way to fetch or to run
  const urls = await read(file(model([
    `<UserObject id="w" label="wrapped" link="javascript:alert(1)" tooltip="https://example.test/t"><mxCell style="link=https://example.test/l" vertex="1" parent="1"><mxGeometry width="9" height="9" as="geometry"/></mxCell></UserObject>`,
    box('s', 'shape=image;image=https://example.test/i.png;imageBackground=url(//example.test/b);fillColor=url(https://example.test/f);fontFamily=x;fontSource=https%3A%2F%2Fexample.test%2Ff.css', 'img'),
    box('c', 'shape=stencil(https://example.test/s);link=javascript:alert(2);strokeColor=url(data:image/svg+xml,x)', '<a href="javascript:alert(3)">go</a><svg><image href="https://example.test/v"/></svg><iframe src="https://example.test/n"></iframe><link rel="stylesheet" href="https://example.test/c">', 'x="1" y="1" width="9" height="9"').replace('style="', 'style="html=1;'),
    line('e', 'strokeColor=url(https://example.test/g);link=https://example.test/h;startArrow=url(https://example.test/m)', 's', 'c'),
  ].join(''), 'backgroundImage="{&quot;src&quot;:&quot;https://example.test/bg.png&quot;}" background="url(https://example.test/bg2)"')))
  ok(!/example\.test|javascript:|url\(|data:|href|<[a-z]/i.test(JSON.stringify(urls.pages)), 'no link, picture, stencil, font, background or address inside a label reaches an item')
  eq([byText(urls, 'go') !== undefined, lostN(urls, 'link') >= 3, lostN(urls, 'picture') >= 1], [true, true, true], 'a link keeps its words, and links and pictures are reported')
  const long = await read(file(model(box('a', 'html=1', 'x'.repeat(MAX_LABEL + 5)))))
  eq([shapes(long)[0].text?.length, lostN(long, 'label-long')], [MAX_LABEL, 1], 'an over-long label is cut, and that is reported')
}

H('5. hostile files are refused, quickly')
{
  const quick = async (name: string, want: string, make: () => string | Uint8Array): Promise<void> => {
    const bytes = make()
    const t0 = performance.now()
    const got = await refusal(bytes)
    const ms = performance.now() - t0
    ok(got === want && ms < 5000, `${name}: ${got} (want ${want}; ${Math.round(ms)} ms)`)
  }
  await quick('entity declarations', 'damaged', () => `<!DOCTYPE mxfile [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]>${file(FLOW)}`)
  // no '>' inside the subset: only the subset guard can refuse this one
  await quick('a DTD subset of any kind', 'damaged', () => `<!DOCTYPE mxfile [ %x; ]>${file(FLOW)}`)
  await quick('a body that inflates past the budget', 'too-big', () => file(deflateRawSync(Buffer.alloc(MAX_INFLATED + 1024, 0x20)).toString('base64')))
  await quick('pages that only together pass it', 'too-big', () => {
    const part = deflateRawSync(Buffer.from(encodeURIComponent(model(box('a', '', 'A'))) + ' '.repeat(MAX_INFLATED / 4))).toString('base64')
    return file(part, part, part, part, part)
  })
  {
    // 1 GB of spaces in about 1 MB: one flushed block, repeated. What the
    // refusal says is not enough; this counts what was actually inflated.
    const block = deflateRawSync(Buffer.alloc(1 << 20, 0x20), { finishFlush: constants.Z_FULL_FLUSH })
    const bomb = Buffer.concat([...Array<Buffer>(1024).fill(block), deflateRawSync(Buffer.alloc(0))])
    const Real = globalThis.DecompressionStream
    let fed = 0, most = 0, made = 0
    globalThis.DecompressionStream = class {
      readable: ReadableStream<Uint8Array>
      writable: WritableStream<Uint8Array>
      constructor(how: 'deflate' | 'deflate-raw') {
        const real = new Real(how)
        const w = real.writable.getWriter()
        this.writable = new WritableStream<Uint8Array>({
          write(c) { fed += c.length; most = Math.max(most, c.length); return w.write(c as Uint8Array<ArrayBuffer>) },
          close: () => w.close(), abort: (why) => w.abort(why),
        })
        const r = real.readable.getReader()
        this.readable = new ReadableStream<Uint8Array>({
          async pull(c) { const { done, value } = await r.read(); if (done) c.close(); else { made += value.length; c.enqueue(value) } },
          cancel: (why) => r.cancel(why),
        }, { highWaterMark: 0 })
      }
    } as unknown as typeof DecompressionStream
    let said = ''
    try { said = await refusal(file(bomb.toString('base64'))) } finally { globalThis.DecompressionStream = Real }
    const step = INFLATE_STEP * 1032
    ok(said === 'too-big' && made > MAX_INFLATED && made <= MAX_INFLATED + step,
      `a body that would inflate to 1 GB is stopped at the budget, not after (${said}; ${(made / 2 ** 20).toFixed(1)} MB came out of ${bomb.length} bytes)`)
    ok(INFLATE_STEP === 4096 && most === INFLATE_STEP && fed < bomb.length / 4,
      `and it was fed a little at a time (${fed} of ${bomb.length} bytes, at most ${most} at once)`)
  }
  await quick('nesting past the limit', 'damaged', () => `<mxfile>${'<a>'.repeat(MAX_DEPTH + 1)}${'</a>'.repeat(MAX_DEPTH + 1)}</mxfile>`)
  await quick('too many cells', 'too-big', () => file(model('<mxCell id="q"/>'.repeat(MAX_CELLS))))
  await quick('too many pages', 'too-big', () => file(...Array<string>(MAX_PAGES + 1).fill('')))
  await quick('a compressed body that is not one', 'damaged', () => file('!!!not base64!!!'))
  await quick('a file cut short', 'damaged', () => file(FLOW).slice(0, 900))
  await quick('something else entirely', 'not-drawio', () => '<html><body>hi</body></html>')
  await quick('not XML', 'not-drawio', () => 'hello')
  await quick('a PNG with no drawing in it', 'not-drawio', () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 255, 255, 255, 255, 1, 1, 1, 1, 0, 0, 0, 0]))
  await quick('a drawing with nothing in it', 'empty', () => file(model('')))
  await quick('a loop of parents', 'empty', () => file(model(box('a', '', 'A', undefined, 'b') + box('b', '', 'B', undefined, 'a') + box('c', '', 'C', undefined, 'c'))))

  const t0 = performance.now()
  plainText('<script>'.repeat(40_000))
  // upper case, so lowering the label again at every tag would show
  plainText('<SCRIPT></SCRIPT>'.repeat(6_000))
  plainText('<'.repeat(200_000))
  const deep = Array.from({ length: 20_000 }, (_, i) => box(`n${i}`, '', i ? '' : 'top', 'x="1" y="1" width="9" height="9"', i ? `n${i - 1}` : '1')).join('')
  const chain = await read(file(model(deep)))
  const ms = performance.now() - t0
  ok(ms < 5000 && shapes(chain).at(-1)?.x === 20_000, `labels made of tags, and 20,000 shapes each inside the last, are read in one pass (${Math.round(ms)} ms)`)
  let msg = ''
  try { parseXml('<a b="x') } catch (e) { msg = e instanceof XmlError ? 'XmlError' : String(e) }
  eq(msg, 'XmlError', 'an unfinished attribute is an error, not a hang')
}

console.log(`\ntest-draw-drawio: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
