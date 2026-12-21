// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: a drawing carried inside a picture of it.  node scripts/test-draw-embed.ts
//
// A PNG or SVG that draw exports holds the items it shows, so the picture can
// be opened, dropped or pasted back as shapes (draw/src/io/embed.ts). Both
// halves are a format: a picture made today must open in a later build, and a
// picture from anywhere is somebody else's data. This rig holds:
//
//   1. THE PNG CHUNK. CRC-32 as PNG defines it; the iTXt chunk sits before
//      IEND (pHYs before the first IDAT) with a correct CRC; an independent
//      inflate (node's zlib) reads the same text; exporting an export keeps
//      one chunk; plain iTXt and tEXt are read too; a text chunk whose
//      keyword runs past 79 bytes is passed over, not spread into a call.
//   2. DAMAGE AND BOMBS. A wrong CRC, a cut file or a bad flag is damaged,
//      never half-read; a chunk that inflates past the budget is refused
//      while it inflates.
//   3. THE SVG METADATA. Hostile text (]]>, </metadata>, <script>, the
//      element's own end tag, entities, U+FFFE, a lone surrogate) stays text:
//      the document is still well-formed, has exactly the elements it had
//      plus the two this writes, and gives back the same JSON.
//   4. WHAT COMES BACK. Through parseDoc, as a loaded file: another app's
//      document, a newer build's, too many items and nothing at all are each
//      refused whole; ids are repaired; no docId travels.
//   5. PIXEL BUDGET. A picture is never larger than MAX_SIDE or MAX_PIXELS,
//      and is exactly the size asked for when it fits.
//   6. THE DIALOG'S STYLES STAY IN IT. Every selector in exportimage.css is
//      under .d-xp, so a class another draw control also uses (the Format
//      panel's .d-seg, say) is never restyled by it.
//
// Node 22+; no DOM.

import { readFileSync } from 'node:fs'
import { deflateSync, inflateSync } from 'node:zlib'
import {
  MAX_ITEMS, MAX_PIXELS, MAX_SCENE, MAX_SIDE, SCENE_KEY, asciiJson, chunk, crc32, gluedEdges, isPng, itxt, looksSvg,
  pictureScene, pixelSize, pngChunks, pngText, pngWith, pngWithScene, sceneDoc, sceneItems, svgScene, svgWithScene,
} from '../draw/src/io/embed.ts'
import { parseXml, type XmlNode } from '../draw/src/io/xml.ts'
import { FORMAT, ROUTER, VERSION, emptyDoc, type DrawDoc, type Item } from '../draw/src/model.ts'
import { pageSvg, estimate } from '../draw/src/svg.ts'
import { routerFor } from '../draw/src/scene.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const dec = (b: Uint8Array): string => new TextDecoder().decode(b)

/** A real 4x3 RGBA PNG, made here from its parts. */
function tinyPng(): Uint8Array {
  const ihdr = new Uint8Array(13)
  const v = new DataView(ihdr.buffer)
  v.setUint32(0, 4); v.setUint32(4, 3)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const rows = new Uint8Array(3 * (1 + 16)).fill(200)
  for (let r = 0; r < 3; r++) rows[r * 17] = 0
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(rows))), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

const HOSTILE = 'a]]>b</metadata><script>alert(1)</script></bento:scene>&amp;&lt;"\'<![CDATA[x]]><!-- -->\uFFFE\uD800 é 漢字 😀 \u202Eevil'

function drawing(): DrawDoc {
  const d = emptyDoc('Plan')
  d.pages[0].shapes = [
    { id: 'a', kind: 'process', x: 0, y: 0, w: 120, h: 60, text: HOSTILE },
    { id: 'b', kind: 'decision', x: 300, y: 0, w: 120, h: 80, text: 'Yes?', fill: '#FFEEAA' },
    { id: 'c', kind: 'sticky', x: 0, y: 200, w: 160, h: 160, text: 'note', zz: { future: true } } as Item,
    { id: 'e1', kind: 'edge', from: { el: 'a', side: 'right', x: 120, y: 30 }, to: { el: 'b', x: 300, y: 40 }, text: 'go' },
    { id: 'e2', kind: 'edge', from: { el: 'b', x: 360, y: 80 }, to: { el: 'c', x: 80, y: 200 } },
  ]
  return d
}

H('1. the PNG chunk')
{
  ok(crc32(enc('123456789')) === 0xcbf43926, 'CRC-32 of "123456789" is the check value cbf43926')
  ok(crc32(enc('IEND')) === 0xae426082, 'CRC-32 of an empty IEND is ae426082')
  const png = tinyPng()
  ok(pngChunks(png)?.every((c) => c.crcOk), 'the fixture is a well-formed PNG')
  const doc = drawing()
  const json = asciiJson(sceneDoc(doc, doc.pages[0]))
  const out = await pngWithScene(png, json, 2)
  const chunks = out && pngChunks(out)
  ok(!!chunks && chunks.every((c) => c.crcOk), `every chunk of the result has a correct CRC (${chunks?.map((c) => c.type).join(' ')})`)
  const types = chunks?.map((c) => c.type) ?? []
  ok(types.at(-1) === 'IEND' && types.at(-2) === 'iTXt' && types.indexOf('pHYs') === types.indexOf('IDAT') - 1,
    `iTXt sits just before IEND and pHYs just before the first IDAT (${types.join(' ')})`)
  const it = chunks?.find((c) => c.type === 'iTXt')
  const nul = it ? it.data.indexOf(0) : -1
  const key = it ? dec(it.data.subarray(0, nul)) : ''
  ok(key === SCENE_KEY && it!.data[nul + 1] === 1 && it!.data[nul + 2] === 0, `keyword ${JSON.stringify(key)}, compressed with zlib (flag ${it?.data[nul + 1]})`)
  const zlibText = it ? dec(new Uint8Array(inflateSync(it.data.subarray(nul + 5)))) : ''
  ok(zlibText === json, 'node\'s own zlib inflates the chunk to the very JSON written')
  const phys = chunks?.find((c) => c.type === 'pHYs')
  const ppm = phys ? new DataView(phys.data.buffer, phys.data.byteOffset).getUint32(0) : 0
  ok(ppm === 5669 && phys?.data[8] === 1, `pHYs says 144 dpi for a 2x picture (${ppm} per metre)`)
  const back = await pictureScene(out!)
  ok('json' in back && back.json === json, 'the picture gives the JSON back')
  const again = await pngWithScene(out!, '{"format":"bento/draw","pages":[]}', 2)
  const n = pngChunks(again!)?.filter((c) => c.type === 'iTXt' || c.type === 'pHYs').length
  ok(n === 2, `exporting an export keeps one chunk of each (${n})`)
  const plainOut = pngWith(png, [{ type: 'iTXt', data: itxt(SCENE_KEY, enc(json), false) }])!
  const plain = await pictureScene(plainOut)
  ok('json' in plain && plain.json === json, 'an uncompressed iTXt is read')
  const text = pngWith(png, [{ type: 'tEXt', data: Uint8Array.from([...enc(SCENE_KEY), 0, ...enc('{"x":1}')]) }])!
  const t2 = await pictureScene(text)
  ok('json' in t2 && t2.json === '{"x":1}', 'a tEXt chunk with the keyword is read')
  const other = pngWith(png, [{ type: 'tEXt', data: Uint8Array.from([...enc('Comment'), 0, ...enc('{"x":1}')]) }])!
  const t3 = await pictureScene(other)
  ok('why' in t3 && t3.why === 'none', 'another keyword is not ours: a picture with no drawing')
  ok(pngWith(enc('not a png'), []) === null && !isPng(enc('GIF89a')), 'a file that is not a PNG is not written into')
  // a text chunk whose "keyword" runs a megabyte before its nul, ahead of ours:
  // never read as a keyword, and ours is still found
  const junk = new Uint8Array(2 * 1024 * 1024).fill(0x41)
  junk[junk.length - 1] = 0
  const ihdrEnd = 8 + 12 + pngChunks(plainOut)![0].size
  const withJunk = Uint8Array.from([...plainOut.subarray(0, ihdrEnd), ...chunk('tEXt', junk), ...plainOut.subarray(ihdrEnd)])
  let afterJunk: Awaited<ReturnType<typeof pictureScene>> | string
  try { afterJunk = await pictureScene(withJunk) } catch (e) { afterJunk = String(e) }
  let rewritten: string
  try { rewritten = pngChunks(pngWith(withJunk, [{ type: 'iTXt', data: itxt(SCENE_KEY, enc('{}'), false) }])!)!.map((c) => c.type).join(' ') } catch (e) { rewritten = String(e) }
  ok(typeof afterJunk === 'object' && 'json' in afterJunk && afterJunk.json === json && rewritten === 'IHDR tEXt IDAT iTXt IEND',
    `a megabyte-long text keyword before ours is passed over, read and rewritten alike (${typeof afterJunk === 'string' ? afterJunk : 'read'}; ${rewritten.slice(0, 60)})`)
}

H('2. damage and bombs')
{
  const png = tinyPng()
  const out = (await pngWithScene(png, '{"format":"bento/draw","pages":[]}'))!
  const it = pngChunks(out)!.find((c) => c.type === 'iTXt')!
  const flipped = out.slice()
  flipped[it.at + 8 + 14] ^= 0xff
  const a = await pictureScene(flipped)
  ok('why' in a && a.why === 'damaged', `a chunk whose CRC is wrong is damaged, not read (${JSON.stringify(a)})`)
  const cut = await pictureScene(out.subarray(0, out.length - 20))
  ok('why' in cut && cut.why === 'damaged', `a cut PNG is damaged (${JSON.stringify(cut)})`)
  const bad = pngWith(png, [{ type: 'iTXt', data: Uint8Array.from([...enc(SCENE_KEY), 0, 7, 0, 0, 0, 1, 2]) }])!
  const b = await pictureScene(bad)
  ok('why' in b && b.why === 'damaged', 'an unknown compression flag is damaged')
  const garbage = pngWith(png, [{ type: 'iTXt', data: itxt(SCENE_KEY, Uint8Array.from([1, 2, 3, 4, 5]), true) }])!
  const g = await pictureScene(garbage)
  ok('why' in g && g.why === 'damaged', 'a compressed body that is not zlib is damaged')
  const bomb = new Uint8Array(deflateSync(Buffer.alloc(MAX_SCENE + 4 * 1024 * 1024, 0x20), { level: 9 }))
  const t0 = performance.now()
  const big = await pictureScene(pngWith(png, [{ type: 'iTXt', data: itxt(SCENE_KEY, bomb, true) }])!)
  const ms = performance.now() - t0
  ok('why' in big && big.why === 'too-big', `a ${(bomb.length / 1024).toFixed(0)} KB chunk that inflates past ${MAX_SCENE >> 20} MB is refused (${Math.round(ms)} ms)`)
  const plainBig = await pictureScene(pngWith(png, [{ type: 'tEXt', data: Uint8Array.from([...enc(SCENE_KEY), 0]) }])!)
  ok('json' in plainBig && plainBig.json === '', 'an empty tEXt is read as empty, for sceneItems to refuse')
}

H('3. the SVG metadata')
{
  const doc = drawing()
  const route = routerFor(doc.pages[0].shapes, doc.router)
  const svg = pageSvg(doc.pages[0], route, estimate, { title: HOSTILE }).svg
  const json = asciiJson(sceneDoc(doc, doc.pages[0]))
  ok(/^[\x20-\x7e]*$/.test(json) && JSON.stringify(JSON.parse(json)) === JSON.stringify(sceneDoc(doc, doc.pages[0])), 'the JSON is printable ASCII and reads back as the same value, U+FFFE and a lone surrogate included')
  const out = svgWithScene(svg, json)
  const meta = out.slice(out.indexOf('<metadata>'), out.lastIndexOf('</svg>'))
  const inner = meta.slice(meta.indexOf('>', meta.indexOf('<bento:scene')) + 1, meta.indexOf('</bento:scene>'))
  ok(!/[<>]/.test(inner) && !inner.includes(']]>'), 'the element\'s text holds no < or > and no ]]>')
  const count = (s: string): Record<string, number> => {
    const c: Record<string, number> = {}
    const walk = (n: XmlNode): void => { c[n.tag] = (c[n.tag] ?? 0) + 1; n.kids.forEach(walk) }
    try { walk(parseXml(s)) } catch { c['not well-formed'] = 1 }
    return c
  }
  const before = count(svg), after = count(out)
  ok(after.metadata === 1 && after['bento:scene'] === 1 && !after.script && Object.keys(after).length === Object.keys(before).length + 2
    && Object.entries(before).every(([k, v]) => after[k] === v),
  `the result parses, with exactly the two elements added and no script (${JSON.stringify(after)})`)
  const back = svgScene(out)
  ok(back === json, 'the SVG gives the JSON back')
  const items = back === null ? { ok: false as const, why: "none" as const } : sceneItems(back)
  ok(items.ok && (items.items[0] as Item).text === HOSTILE, 'the hostile label comes back as the same characters')
  ok(svgScene(svg) === null, 'an SVG without it has none')
  ok(svgScene(out.replace(inner, '<![CDATA[{}]]>')) === null && svgScene(out.replace(inner, '<x/>')) === null, 'a body with a tag or CDATA in it is not read')
  ok(looksSvg(out) && looksSvg('\uFEFF<?xml version="1.0"?>\n<!-- x -->\n<!DOCTYPE svg>\n<svg>') && !looksSvg('hello <svg>') && !looksSvg('{"__bento":"draw-clip"}'),
    'looksSvg knows an SVG document from text that mentions one')
  const notPic = await pictureScene(enc('just words'))
  ok('why' in notPic && notPic.why === 'not-picture', 'text that is not a picture is said to be so')
}

H('4. what comes back')
{
  const doc = drawing()
  const mini = sceneDoc(doc, doc.pages[0], new Set(['a', 'b', 'e1', 'e2']))
  ok(!('docId' in mini) && mini.format === FORMAT && mini.router === doc.router && (mini.pages as Array<{ shapes: Item[] }>)[0].shapes.length === 4,
    'the scene holds only the items asked for, and no docId')
  const got = sceneItems(asciiJson(mini))
  ok(got.ok && got.items.length === 4 && got.repaired === 0 && gluedEdges(got.items) === 1,
    `the items come back, one connector glued at both ends among them (${got.ok ? gluedEdges(got.items) : got.why})`)
  const full = sceneItems(asciiJson(sceneDoc(doc, doc.pages[0])))
  ok(full.ok && (full.items.find((i) => i.id === 'c') as Record<string, unknown>).zz !== undefined, 'a key this build does not know is kept')
  const why = (s: string): string => { const r = sceneItems(s); return r.ok ? 'ok' : r.why }
  ok(why('{"format":"bento/slides","pages":[]}') === 'damaged', 'another app\'s document is refused')
  ok(why('{') === 'damaged' && why('[1,2]') === 'damaged', 'unreadable JSON is refused')
  ok(why(JSON.stringify({ format: FORMAT, version: VERSION + 1, router: 1, pages: [{ id: 'p', name: 'p', shapes: [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 1, h: 1 }] }] })) === 'newer', 'a newer version\'s drawing is refused')
  ok(why(JSON.stringify({ format: FORMAT, version: VERSION, router: ROUTER + 1, pages: [{ id: 'p', name: 'p', shapes: [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 1, h: 1 }] }] })) === 'newer', 'newer connector rules are refused')
  ok(why(JSON.stringify({ format: FORMAT, pages: [] })) === 'empty' && why('  ') === 'empty', 'nothing to add is said to be so')
  const many = { format: FORMAT, version: VERSION, router: 2, pages: [{ id: 'p', name: 'p', shapes: Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ id: `s${i}`, kind: 'rect', x: i, y: 0, w: 1, h: 1 })) }] }
  ok(why(JSON.stringify(many)) === 'too-big', `more than ${MAX_ITEMS} items are refused whole`)
  const dup = sceneItems(JSON.stringify({ format: FORMAT, version: VERSION, router: 2, pages: [{ id: 'p', name: 'p', shapes: [
    { id: 'x', kind: 'rect', x: 'NaN', y: 0, w: -5, h: 1 }, { id: 'x', kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, 'junk',
  ] }] }))
  ok(dup.ok && dup.items.length === 2 && new Set(dup.items.map((i) => i.id)).size === 2 && dup.repaired > 0 && (dup.items[0] as { w: number }).w > 0,
    `a damaged item is repaired as a loaded file is, and junk dropped (${dup.ok ? dup.repaired : dup.why} fixes)`)
}

H('5. pixel budget')
{
  const a = pixelSize(1232, 590, 2)
  ok(a.width === 2464 && a.height === 1180 && a.scale === 2, `a picture that fits is exactly the size asked for (${JSON.stringify(a)})`)
  const b = pixelSize(100.4, 50.6, 3)
  ok(b.width === 301 && b.height === 152, `sizes round to whole pixels (${JSON.stringify(b)})`)
  for (const [w, h, s] of [[20000, 300, 1], [9000, 9000, 3], [1e7, 1e7, 3], [5000, 4000, 2], [1, 1e7, 1], [0, Number.NaN, 2]] as const) {
    const p = pixelSize(w, h, s)
    ok(p.width <= MAX_SIDE && p.height <= MAX_SIDE && p.width * p.height <= MAX_PIXELS && p.width >= 1 && p.height >= 1 && p.scale <= s,
      `${w} × ${h} at ${s}x stays inside the budget (${p.width} × ${p.height} at ${p.scale.toFixed(3)}x)`)
  }
  ok(pixelSize(9000, 9000, 3).scale < 1, 'a picture too large is made smaller, and says so by its scale')
}

{
  // 6. every selector of the dialog's stylesheet is scoped to the dialog
  const css = readFileSync(new URL('../draw/src/exportimage.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{]*\{/g, '')
  const selectors: string[] = []
  for (const m of css.matchAll(/([^{}@;]+)\{/g)) for (const sel of m[1].split(',')) if (sel.trim()) selectors.push(sel.trim())
  const loose = selectors.filter((sel) => !/^\.d-xp(?:-[a-z]+)*(?![\w-])/.test(sel))
  ok(selectors.length > 5 && loose.length === 0, `every rule of exportimage.css is under .d-xp, so none restyles another control (${selectors.length} selectors; loose: ${JSON.stringify(loose)})`)
}

console.log(`\ntest-draw-embed: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
