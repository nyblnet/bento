#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw pictures rig.  node scripts/test-draw-images.ts
//
// draw/src/images.ts decides what a picture in a drawing may be, and svg.ts
// is where one becomes markup. Everything here is pure, so node runs it:
//
//   1. WHAT MAY BE DRAWN. Only a data: URL of PNG, JPEG, WebP or GIF, base64
//      and nothing else, whose bytes really are that format, under the cap.
//      An SVG, text/html, an address, a quote, whitespace: refused.
//   2. THE KEY IS THE CONTENT. The written-out SHA-256 gives the bytes node's
//      own gives, on lengths around every block edge; the same bytes are kept
//      once; a pasted picture is taken only when its bytes hash to its key,
//      and never replaces one already kept.
//   3. THE FILE. A hostile `src` (javascript:, http:, a quote) is removed when
//      the file is read and reported; a valid one is kept; an assets map
//      entry this build does not own is kept; one that is not a string is not.
//   4. THE MARKUP. A picture is one <image> whose href is the checked data:
//      URL (or a blob: URL of this page's form), covering and cut to its box;
//      every hostile value draws the empty frame with no href at all, and no
//      attribute anywhere starts with "on".
//   5. PRUNING. A save drops only `sha256-` keys that neither the drawing nor
//      undo or redo names, wherever in an item the name is.
//   6. GEOMETRY. A resize keeps a picture's proportions from every handle,
//      and new pictures are placed in a row around a point; a caption's band
//      turns with its picture.
//   7. PLACEMENT. Something added without a place lands on the middle of the
//      view when that is clear, else on the nearest clear spot (with a
//      margin), the same one every time; never on the drawing. Its grid is
//      fine enough to find the gap beside a diagram in a bounded view.
//   Also: a moving picture (GIF, animated PNG or WebP) is told from a still
//   one, and a clip of any number of pictures brings exactly those its items
//   name.
//
// Mutations, each turns this rig red: drop the sniff() comparison from
// isImageDataUrl; let ASSET_KEY accept any string; skip the hash check in
// adoptAssets; write the href without safeImageHref; prune without `keep`;
// make lockAspect return the free box; have mayMove answer false; let
// adoptAssets ignore `wanted`, or cap how many it looks at; leave the
// rotation out of captionBounds; have freeSpot return the middle always, or
// try its spots in an order that is not nearest first, or step by half the
// size (too coarse for a bounded view).

import { createHash, randomBytes } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import {
  ASSET_KEY, MAX_ASSET_BYTES, adoptAssets, assetKeyOf, assetRefs, assetsWeight, captionBounds, dataUrlBytes, fromBase64, isImageDataUrl,
  keysIn, lockAspect, mayMove, placeSize, pruneAssets, putAsset, rowOf, sha256, sniff, toBase64, toDataUrl,
} from '../draw/src/images.ts'
import { parseDoc, type DrawDoc, type Shape } from '../draw/src/model.ts'
import { estimate, pageSvg, safeImageHref, shapeMarkup } from '../draw/src/svg.ts'
import { Store } from '../draw/src/store.ts'
import { POINTER_FRESH_MS, freeSpot, overlaps } from '../draw/src/place.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)

// a real 1x1 PNG, and the first bytes of the other three formats
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const png = `data:image/png;base64,${PNG}`
const pngBytes = fromBase64(PNG)!
const head = (b: number[]): Uint8Array => { const u = new Uint8Array(48); u.set(b); return u }
const JPG = head([0xff, 0xd8, 0xff, 0xe0])
const GIF = head([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
const WEBP = head([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50])
/** A PNG with `frames` animation frames (an acTL chunk before IDAT), or a still one for 0. */
function apngOf(frames: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])
  const actl = Buffer.alloc(8); actl.writeUInt32BE(frames)
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    ...(frames ? [chunk('acTL', actl)] : []), chunk('IDAT', deflateSync(Buffer.from([0, 0]))), chunk('IEND', Buffer.alloc(0))]))
}
const nodeKey = (b: Uint8Array): string => `sha256-${createHash('sha256').update(b).digest('hex')}`

H('1. what may be drawn')
{
  ok(isImageDataUrl(png), 'a PNG data: URL may be drawn')
  ok(isImageDataUrl(toDataUrl('image/jpeg', JPG)) && isImageDataUrl(toDataUrl('image/gif', GIF)) && isImageDataUrl(toDataUrl('image/webp', WEBP)), 'so may JPEG, GIF and WebP whose bytes are those')
  ok(sniff(pngBytes) === 'image/png' && sniff(JPG) === 'image/jpeg' && sniff(GIF) === 'image/gif' && sniff(WEBP) === 'image/webp' && sniff(new Uint8Array(8)) === null, 'the first bytes say the format')
  // a moving picture is not flattened to its first frame to be made smaller
  const apng = apngOf(2)
  const vp8x = (flags: number) => { const b = head([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, flags]); return b }
  ok(mayMove(apng, 'image/png') && !mayMove(apngOf(0), 'image/png') && !mayMove(pngBytes, 'image/png') && mayMove(GIF, 'image/gif')
    && mayMove(vp8x(0x02), 'image/webp') && !mayMove(vp8x(0x10), 'image/webp') && !mayMove(WEBP, 'image/webp') && !mayMove(JPG, 'image/jpeg')
    && !mayMove(pngBytes.slice(0, 20), 'image/png'),
    'an animated PNG, an animated WebP and any GIF may move; a still PNG, WebP or JPEG, and a cut-off file, do not')
  const svg = `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'))}`
  const refused: Array<[string, unknown]> = [
    ['an SVG', svg],
    ['an SVG typed as PNG', `data:image/png;base64,${svg.split(',')[1]}`],
    ['text/html', `data:text/html;base64,${toBase64(new TextEncoder().encode('<script>alert(1)</script>'))}`],
    ['a JPEG typed as PNG', toDataUrl('image/jpeg', JPG).replace('jpeg', 'png')],
    ['not base64', `data:image/png,${PNG}`],
    ['a parameter', `data:image/png;charset=utf-8;base64,${PNG}`],
    ['whitespace', `data:image/png;base64, ${PNG}`],
    ['a newline', `data:image/png;base64,${PNG.slice(0, 8)}\n${PNG.slice(8)}`],
    ['percent-encoding', `data:image/png;base64,${PNG.replace('+', '%2B')}`],
    ['a quote', `data:image/png;base64,${PNG}"onload="x`],
    ['bad padding', `data:image/png;base64,${PNG.slice(0, -1)}`],
    ['upper-case type', `data:IMAGE/PNG;base64,${PNG}`],
    ['empty', 'data:image/png;base64,'],
    ['http', 'http://example.com/a.png'],
    ['https', 'https://example.com/a.png'],
    ['javascript', 'javascript:alert(1)'],
    ['blob', 'blob:null/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f'],
    ['a number', 42], ['an object', { toString: () => png }], ['null', null],
  ]
  const let_ = refused.filter(([, v]) => isImageDataUrl(v)).map(([w]) => w)
  ok(let_.length === 0, `${refused.length} hostile or wrong values are refused (let through: ${JSON.stringify(let_)})`)
  const big = new Uint8Array(MAX_ASSET_BYTES + 3); big.set(pngBytes.subarray(0, 8))
  const fits = new Uint8Array(MAX_ASSET_BYTES); fits.set(pngBytes.subarray(0, 8))
  ok(!isImageDataUrl(toDataUrl('image/png', big)) && isImageDataUrl(toDataUrl('image/png', fits)), 'the cap holds: 8 MB of bytes may be drawn, a few bytes more may not')
  const back = dataUrlBytes(png)
  ok(!!back && back.mime === 'image/png' && Buffer.from(back.bytes).equals(Buffer.from(pngBytes)) && dataUrlBytes(svg) === null, 'dataUrlBytes gives the bytes and type of what may be drawn, and nothing else')
}

H('2. the key is the content')
{
  let same = 0
  const lens = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 4096, 100_003]
  for (const n of lens) { const b = new Uint8Array(randomBytes(n)); if (`sha256-${Buffer.from(sha256(b)).toString('hex')}` === nodeKey(b)) same++ }
  ok(same === lens.length, `the written-out SHA-256 equals node's on ${lens.length} lengths around every block edge (${same})`)
  const k = await assetKeyOf(pngBytes)
  ok(k === nodeKey(pngBytes) && ASSET_KEY.test(k), `a key is sha256- and 64 hex digits of the bytes (${k.slice(0, 20)}…)`)
  const subtle = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true })
  const k2 = await assetKeyOf(pngBytes)
  Object.defineProperty(globalThis, 'crypto', subtle!)
  ok(k2 === k, 'without crypto.subtle the key is the same')
  ok(!ASSET_KEY.test(`${k}x`) && !ASSET_KEY.test(k.toUpperCase()) && !ASSET_KEY.test('sha256-' + 'g'.repeat(64)) && !ASSET_KEY.test(`javascript:${k}`), 'nothing else is a key')

  const doc: { assets?: Record<string, string> } = {}
  putAsset(doc, k, png)
  putAsset(doc, k, png)
  ok(Object.keys(doc.assets!).length === 1 && doc.assets![k] === png, 'the same picture put twice is kept once')
  let threw = 0
  for (const [key, url] of [['nope', png], [k, 'javascript:alert(1)'], [k, 'data:image/svg+xml;base64,PHN2Zz4=']]) { try { putAsset(doc, key, url) } catch { threw++ } }
  ok(threw === 3 && doc.assets![k] === png, 'putAsset refuses a value that is not a key and a picture')

  // a paste from another drawing
  const jk = nodeKey(JPG)
  const jpg = toDataUrl('image/jpeg', JPG)
  const target: { assets?: Record<string, string> } = { assets: { [k]: png } }
  const forged = toDataUrl('image/gif', GIF)
  const n = await adoptAssets(target, { [jk]: jpg, [nodeKey(WEBP)]: forged, [k]: jpg, 'sha256-x': png, [nodeKey(new Uint8Array(4))]: 'javascript:1' })
  ok(n === 1 && target.assets![jk] === jpg && target.assets![k] === png && !(nodeKey(WEBP) in target.assets!) && Object.keys(target.assets!).length === 2,
    `a pasted picture is taken only when its bytes hash to its key, and never replaces one kept (${n} taken)`)
  ok(await adoptAssets(target, 'x') === 0 && await adoptAssets(target, [png]) === 0 && await adoptAssets(target, null) === 0, 'anything but a map adds nothing')

  // a copy of many pictures loses none of them; a clip brings only what its items show
  const many: Record<string, string> = {}
  for (let i = 0; i < 100; i++) { const b = new Uint8Array(JPG); b[40] = i; many[nodeKey(b)] = toDataUrl('image/jpeg', b) }
  const wantAll = new Set(Object.keys(many))
  const into: { assets?: Record<string, string> } = {}
  ok(await adoptAssets(into, many, wantAll) === 100 && Object.keys(into.assets!).length === 100, `a paste of 100 pictures takes all 100 (${Object.keys(into.assets ?? {}).length})`)
  const only: { assets?: Record<string, string> } = {}
  const named = new Set(Object.keys(many).slice(0, 3))
  ok(await adoptAssets(only, many, named) === 3 && Object.keys(only.assets!).every((k) => named.has(k)), 'with the keys its items name, a clip brings only those pictures')
}

const KEY = nodeKey(pngBytes)
const baseDoc = (shapes: unknown[], assets?: unknown): string => JSON.stringify({ format: 'bento/draw', version: 1, docId: 'd', title: 't', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }], ...(assets === undefined ? {} : { assets }) })
const img = (id: string, src: unknown, more = {}) => ({ id, kind: 'image', x: 0, y: 0, w: 200, h: 100, src, ...more })

H('3. the file')
{
  const r = parseDoc(baseDoc([
    img('ok', KEY), img('js', 'javascript:alert(1)'), img('http', 'http://example.com/a.png'), img('q', `${KEY}"onload="x`),
    img('num', 7), img('none', undefined), { id: 'r', kind: 'rect', x: 0, y: 0, w: 10, h: 10, src: 'http://x' },
  ], { [KEY]: png, 'font-later': 'kept by a later build', 'sha256-bad': 'data:text/html,x', bad: 5 }))
  ok(r.ok, 'a drawing with pictures opens')
  if (r.ok) {
    const s = Object.fromEntries(r.doc.pages[0].shapes.map((x) => [x.id, x]))
    ok(s.ok.src === KEY, 'a picture whose src is a key keeps it')
    ok(['js', 'http', 'q', 'num'].every((id) => !('src' in s[id])), 'a src that is javascript:, an address, has a quote or is not a string is removed')
    ok(r.repaired.filter((x) => x.startsWith('image ')).length === 4 && r.repaired.includes('asset bad'), `and each is reported (${JSON.stringify(r.repaired)})`)
    ok(s.r.src === 'http://x', 'a src on another kind is not this rule\'s: it is kept as an unknown key')
    ok(r.doc.assets![KEY] === png && r.doc.assets!['font-later'] === 'kept by a later build' && r.doc.assets!['sha256-bad'] === 'data:text/html,x' && !('bad' in r.doc.assets!),
      'an assets entry this build would not draw is kept (a later build may own it); one that is not a string is not')
  }
  const r4 = parseDoc(baseDoc([], { 'sha256-b64': 'data:image/png;base64,@@not base64@@', 'sha256-pct': 'data:text/plain,100%', 'sha256-nocomma': 'data:image/png', [KEY]: png, 'sha256-plain': 'data:text/plain,a%20b' }))
  ok(r4.ok && !('sha256-b64' in r4.doc.assets!) && !('sha256-pct' in r4.doc.assets!) && !('sha256-nocomma' in r4.doc.assets!) &&
    r4.doc.assets![KEY] === png && r4.doc.assets!['sha256-plain'] === 'data:text/plain,a%20b' && r4.repaired.includes('asset sha256-b64'),
    'a data: asset that cannot be decoded (bad base64, a stray %, no comma) is removed and reported; a decodable one is kept')
  const r2 = parseDoc(baseDoc([], 'not a map'))
  const r3 = parseDoc(baseDoc([], [png]))
  ok(r2.ok && !('assets' in r2.doc) && r2.repaired.includes('assets') && r3.ok && !('assets' in r3.doc), 'an assets value that is not a map is removed, and reported')
}

H('4. the markup')
{
  const pic = (src: unknown, more = {}): Shape => ({ id: 'i', kind: 'image', x: 0, y: 0, w: 200, h: 100, src, ...more }) as Shape
  const look = (xml: string) => ({
    images: (xml.match(/<image\b/g) ?? []).length,
    hrefs: [...xml.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]),
    on: /\son[a-z]+=/i.test(xml),
    bad: /<script|<foreignObject|javascript:|https?:|url\(|<a\b|xlink/i.test(xml.replace(' xmlns="http://www.w3.org/2000/svg"', '')),
  })
  const good = shapeMarkup(pic(KEY), estimate, (k) => (k === KEY ? png : undefined))
  const g = look(good)
  ok(g.images === 1 && g.hrefs.length === 1 && g.hrefs[0] === png && /preserveAspectRatio="xMidYMid slice"/.test(good) && /width="200" height="100"/.test(good) && !g.on && !g.bad,
    'a picture is one <image> of its checked data: URL, covering its box and cut to it')
  const blob = 'blob:null/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f'
  ok(look(shapeMarkup(pic(KEY), estimate, () => blob)).hrefs[0] === blob && look(shapeMarkup(pic(KEY), estimate, () => 'blob:http://localhost:5173/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f')).images === 1,
    'on the canvas, a blob: URL of this page\'s own form is drawn')
  const hostile: Array<[string, unknown, (k: string) => string | undefined]> = [
    ['src javascript:', 'javascript:alert(1)', () => png],
    ['src http:', 'http://example.com/a.png', () => png],
    ['src a key with a quote', `${KEY}"onload="x`, () => png],
    ['asset an SVG', KEY, () => 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+'],
    ['asset text/html', KEY, () => 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='],
    ['asset http:', KEY, () => 'https://example.com/track.png'],
    ['asset javascript:', KEY, () => 'javascript:alert(1)'],
    ['asset a forged blob:', KEY, () => 'blob:http://evil.example/x"onload="alert(1)'],
    ['asset a blob: with a path', KEY, () => 'blob:null/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f/../x'],
    ['asset a quote', KEY, () => `${png}"onload="alert(1)`],
    ['asset missing', KEY, () => undefined],
    ['a lookup that throws', KEY, () => { throw new Error('x') }],
    ['no lookup', KEY, undefined as unknown as () => undefined],
  ]
  const leaked = hostile.filter(([, src, a]) => { const l = look(shapeMarkup(pic(src), estimate, a)); return l.images || l.hrefs.length || l.on || l.bad })
  ok(leaked.length === 0, `${hostile.length} hostile pictures draw the empty frame: no <image>, no href, no handler, no address (leaked: ${JSON.stringify(leaked.map(([w]) => w))})`)
  const ph = shapeMarkup(pic('javascript:1', { text: '<img src=x onerror=alert(1)>' }), estimate)
  ok((ph.match(/<path\b/g) ?? []).length === 3 && ph.includes('&lt;img src=x onerror=alert(1)&gt;') && !/<img/.test(ph), 'the empty frame is three paths; a caption is escaped text')
  ok(!safeImageHref('blob:null/x') && safeImageHref(png) && !safeImageHref(`${png} `), 'safeImageHref: only the checked forms')
  const styled = shapeMarkup(pic(KEY, { fill: '#FFFFFF', stroke: '#C0392B', sw: 3, opacity: 0.5 }), estimate, () => png)
  ok(/<g opacity="0.5"><path d="M0 0H200V100H0Z" fill="#FFFFFF"\/><image[^>]*\/><path d="M0 0H200V100H0Z" fill="none" stroke="#C0392B" stroke-width="3"/.test(styled), 'a fill goes behind the picture, an outline over it, and fading fades both')

  const page = { id: 'p', name: 'P', shapes: [pic(KEY, { x: 10, y: 20 }), pic('javascript:1', { id: 'j', x: 300, y: 20 })] }
  const out = pageSvg(page, () => { throw new Error('no edges') }, estimate, { assets: (k) => (k === KEY ? png : undefined) }).svg
  const still = pageSvg(page, () => { throw new Error('no edges') }, estimate).svg
  const o = look(out), st = look(still)
  ok(o.images === 1 && o.hrefs.length === 1 && o.hrefs[0] === png && !o.on && !o.bad && /<g transform="translate\(10 20\)"><image/.test(out), 'an exported page holds the picture whole, as a data: URL: it refers to nothing outside it')
  ok(st.images === 0 && st.hrefs.length === 0 && !/data:/.test(still), 'with no lookup (the still in a saved file) pictures are empty frames: no bytes, no href')
}

H('5. pruning')
{
  const other = nodeKey(JPG), gone = nodeKey(GIF), undone = nodeKey(WEBP)
  const doc = JSON.parse(baseDoc([img('a', KEY), { id: 'b', kind: 'later-video', x: 0, y: 0, w: 1, h: 1, poster: { at: `asset:${other}` } }], {
    [KEY]: png, [other]: toDataUrl('image/jpeg', JPG), [gone]: toDataUrl('image/gif', GIF), [undone]: toDataUrl('image/webp', WEBP), 'font-later': 'x',
  })) as DrawDoc
  const refs = assetRefs(doc)
  ok(refs.has(KEY) && refs.has(other) && !refs.has(gone) && !refs.has(undone), 'a key named anywhere in an item, at any depth or inside another string, counts; the assets map itself does not')
  const dropped = pruneAssets(doc, new Set([undone]))
  ok(JSON.stringify(dropped) === JSON.stringify([gone]) && Object.keys(doc.assets!).sort().join() === [KEY, other, undone, 'font-later'].sort().join(),
    `only a sha256- key that nothing and no undo step names is dropped; a key this build does not own is kept (${JSON.stringify(dropped)})`)
  const empty = { assets: { [gone]: png } } as unknown as DrawDoc
  pruneAssets(empty)
  ok(!('assets' in empty), 'an emptied map is removed, so a drawing without pictures has no assets key')
  ok(assetsWeight({ assets: { a: 'x'.repeat(4000) } }) === 3000, 'weight is the bytes, near enough')

  // undo and redo hold the names a save must keep
  const p = parseDoc(baseDoc([img('a', KEY)], { [KEY]: png }))
  if (!p.ok) throw new Error('no doc')
  const store = new Store(p.doc)
  store.change(() => { store.page.shapes = [] })
  const kept = new Set<string>()
  store.eachInHistory((j) => keysIn(j, kept))
  pruneAssets(store.doc, kept)
  ok(store.doc.assets?.[KEY] === png, 'a picture deleted and not yet saved keeps its bytes while undo can bring it back')
  store.undo()
  const after = new Set<string>()
  store.eachInHistory((j) => keysIn(j, after))
  ok(after.has(KEY) && store.page.shapes.length === 1, 'undone, it is back, and redo still names it')
  const fresh = new Store(JSON.parse(JSON.stringify(store.doc)))
  fresh.change(() => { fresh.page.shapes = [] })
  const none = new Set<string>()
  fresh.eachInHistory((j) => keysIn(j, none))
  ok(none.has(KEY), 'a removal is itself a step that names the picture')
}

H('6. geometry')
{
  const o = { x: 100, y: 100, w: 200, h: 100 }
  const se = lockAspect(o, 'se', 100, 100, 400, 140)
  const nw = lockAspect(o, 'nw', 50, 90, 300, 200)
  const e = lockAspect(o, 'e', 100, 100, 500, 200)
  const n = lockAspect(o, 'n', 100, 0, 300, 200)
  const w = lockAspect(o, 'w', 280, 100, 300, 200, 8)
  const ratio = (b: { x0: number; y0: number; x1: number; y1: number }) => (b.x1 - b.x0) / (b.y1 - b.y0)
  ok([se, nw, e, n, w].every((b) => Math.abs(ratio(b) - 2) < 0.01), `every handle keeps 2:1 (${[se, nw, e, n, w].map((b) => ratio(b).toFixed(3)).join(', ')})`)
  ok(se.x0 === 100 && se.y0 === 100 && se.x1 === 400 && se.y1 === 250, `a corner follows the side that moved further and keeps the opposite corner (${JSON.stringify(se)})`)
  ok(nw.x1 === 300 && nw.y1 === 200, 'the north-west corner keeps the south-east one')
  ok(e.x0 === 100 && e.y0 === 50 && e.y1 === 250, `a side keeps the middle of the sides next to it (${JSON.stringify(e)})`)
  ok(n.y1 === 200 && n.x0 === 0 && Math.abs((n.x0 + n.x1) / 2 - 200) < 0.01, `the top side keeps the bottom and the middle (${JSON.stringify(n)})`)
  ok(w.x1 - w.x0 >= 8 && w.y1 - w.y0 >= 8 && w.x1 === 300, 'a picture never shrinks under the least size')
  ok(JSON.stringify(placeSize(4000, 2000)) === '{"w":640,"h":320}' && JSON.stringify(placeSize(100, 50)) === '{"w":100,"h":50}' && JSON.stringify(placeSize(0, NaN)) === '{"w":320,"h":240}' && placeSize(3000, 2).h === 8,
    'a new picture is placed at its size, its longest side at most 640, never under 8')
  // the caption band, turned with its picture: under it upright, over it upside down, left of it a quarter turn on
  const cb = (rot: number) => { const b = captionBounds({ x: 0, y: 0, w: 200, h: 100, rot }, 30); return [b.x, b.y, b.w, b.h].map((v) => Math.round(v)) }
  ok(JSON.stringify(cb(0)) === '[0,100,200,30]' && JSON.stringify(cb(180)) === '[0,-30,200,30]' && JSON.stringify(cb(90)) === '[20,-50,30,200]',
    `a caption is found where it is drawn, turned with its picture (${JSON.stringify([cb(0), cb(180), cb(90)])})`)
  const row = rowOf([{ w: 100, h: 50 }, { w: 200, h: 100 }], 0, 0, 20)
  ok(JSON.stringify(row) === '[{"x":-160,"y":-25,"w":100,"h":50},{"x":-40,"y":-50,"w":200,"h":100}]', `several pictures are a row centred on the point (${JSON.stringify(row)})`)
}

H('7. where an addition lands (place.ts)')
{
  // the drawing: a 400 x 300 diagram in the middle of the view
  const shapes = [{ x: -200, y: -150, w: 400, h: 300 }]
  const taken = (b: { x: number; y: number; w: number; h: number }): boolean => shapes.some((s) => overlaps(s, b))
  const clear = (c: { x: number; y: number }, w: number, h: number) => !taken({ x: c.x - w / 2 - 16, y: c.y - h / 2 - 16, w: w + 32, h: h + 32 })
  const none = freeSpot({ x: 10, y: 20 }, 300, 200, () => false)
  ok(none.x === 10 && none.y === 20, `on empty paper it is the middle itself (${JSON.stringify(none)})`)
  const spot = freeSpot({ x: 0, y: 0 }, 300, 200, taken)
  ok(clear(spot, 300, 200), `with the middle taken, a 300 x 200 picture lands where it covers nothing, with a margin (${JSON.stringify(spot)})`)
  // nothing clear is nearer: every grid spot closer to the middle is taken
  const step = 160, d = Math.hypot(spot.x, spot.y)
  let nearer = 0
  for (let j = -16; j <= 16; j++) for (let i = -16; i <= 16; i++) if (Math.hypot(i * step, j * step) < d - 1e-9 && clear({ x: i * step, y: j * step }, 300, 200)) nearer++
  ok(nearer === 0 && d <= 600, `it is the nearest clear spot to the middle (${Math.round(d)} away, ${nearer} nearer)`)
  const again = freeSpot({ x: 0, y: 0 }, 300, 200, taken)
  ok(again.x === spot.x && again.y === spot.y, 'the same drawing gives the same spot, every time')
  // equally near on both sides: the fixed turn decides, not chance
  const wide = [{ x: -1000, y: -150, w: 2000, h: 300 }]
  const below = freeSpot({ x: 0, y: 0 }, 100, 100, (b) => wide.some((s) => overlaps(s, b)))
  ok(below.x === 0 && below.y > 0, `with room above and below alike, it takes the same one each time (below: ${JSON.stringify(below)})`)
  const all = freeSpot({ x: 5, y: 5 }, 100, 100, () => true)
  ok(all.x === 5 && all.y === 5, 'with no room anywhere within reach, the middle')
  const odd = freeSpot({ x: 0, y: 0 }, Number.NaN, 0, taken)
  ok(Number.isFinite(odd.x) && Number.isFinite(odd.y), `a size that is not a number still gives a finite spot (${JSON.stringify(odd)})`)
  // a bounded view (the canvas counts a spot off screen as taken): the gap
  // beside a diagram in a 1440 x 855 view is found for a 360 x 360 group
  const view = { x: -720, y: -420, w: 1440, h: 855 }
  const inner = [{ x: -250, y: -150, w: 500, h: 300 }]
  const out = (b: { x: number; y: number; w: number; h: number }): boolean => b.x < view.x || b.y < view.y || b.x + b.w > view.x + view.w || b.y + b.h > view.y + view.h
  const gap = freeSpot({ x: 0, y: 7 }, 360, 360, (b) => out(b) || inner.some((s) => overlaps(s, b)))
  const gb = { x: gap.x - 196, y: gap.y - 196, w: 392, h: 392 }
  ok(!out(gb) && !inner.some((s) => overlaps(s, gb)), `in a bounded view the gap beside the diagram is found, not missed for the middle (${JSON.stringify(gap)})`)
  ok(!overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }) && overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 }), 'boxes that only touch do not overlap; ones that share area do')
  ok(POINTER_FRESH_MS >= 10_000, 'the pointer counts for a while after it last moved')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
