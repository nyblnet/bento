#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces EXPORT rig — a page as standalone HTML and as a Word document.
//
//   node scripts/test-spaces-export.ts      # or: node scripts/test-spaces.mjs export
//
// (App source imports without extensions; scripts/lib/ts-resolve-hooks.mjs
// resolves it as the build does, so the rig runs under plain node.)
//
// WHAT THIS PROVES, over the BYTES the two writers return — never over "the
// escape function was called":
//
//   HTML — a document built to attack its own export (script in a title, in a
//   paragraph, in a code block and in a caption; `javascript:`, `data:` and
//   whitespace-smuggled hrefs; attribute breakouts through an href, an alt, a
//   field label and a callout icon; a remote picture hiding behind an asset
//   key) comes out with NO script element and NO on* attribute anywhere, every
//   tag and attribute from a closed list, every href https:/mailto:/an anchor
//   this file mints, every src a data: picture, and every hostile string
//   present as escaped TEXT. Then the ordinary half: headings, nesting lists,
//   a table, a picture inlined from the asset table, internal links turned
//   into anchors to exported pages and into words for pages left behind.
//
//   DOCX — the package's structure: `[Content_Types].xml` first, every part
//   well-formed XML (python3's own parser, the stdlib one CI has), every r:id
//   resolving, every numbering reference defined, every picture a part with a
//   content type; Heading 1–3, nested numbering that restarts, footnotes,
//   hyperlinks, a table with a repeating header. The ZIP read back two ways —
//   the kernel's reader, which verifies CRC-32 per part, and an independent
//   walk of the central directory against node's own zlib.crc32. A hostile
//   text and a forbidden control character are escaped/dropped. Where
//   python-docx and LibreOffice are installed they OPEN the file too; CI has
//   neither and says so (scripts/lib/ci-skips.mjs allows those two lines).
//
//   AND THE EXPORTS ARE READ-ONLY: the document is byte-identical after both.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, crc32 as zcrc32 } from 'node:zlib'
import type { Picture } from '../spaces/src/exportcommon.ts'
import type { SpacesDoc, Block } from '../spaces/src/model.ts'

// App source imports without extensions (it is written for Vite); the shared
// hooks resolve it the way the build does, so this runs under plain node.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { pageToHtml, escText, escAttr } = await import('../spaces/src/exporthtml.ts')
const { docxParts, pageToDocx, x: xmlEsc, wordTarget } = await import('../spaces/src/exportdocx.ts')
const { exportPages, inlineSegs, imageSize, parseDataUri, pictureOf, linkTarget, drawnInExports, toBase64, fileStem } = await import('../spaces/src/exportcommon.ts')
const { readZip, crc32, writeZip } = await import('../kernel/src/convert/zip.ts')
const { starterDoc } = await import('../spaces/src/starter.ts')

let checks = 0
let failures = 0
const ok = (cond: unknown, msg: string): void => {
  checks++
  if (cond) console.log(`  ok    ${msg}`)
  else { failures++; console.log(`  FAIL  ${msg}`) }
}

// ---- a real PNG, built here ---------------------------------------------------------

function png(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const v = new DataView(out.buffer)
    v.setUint32(0, data.length)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  const iv = new DataView(ihdr.buffer)
  iv.setUint32(0, w); iv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2
  const raw = new Uint8Array(h * (1 + w * 3))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (1 + w * 3) + 1 + x * 3)
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]
  const n = parts.reduce((a, p) => a + p.length, 0)
  const out = new Uint8Array(n)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const PNG = png(6, 4, [247, 166, 0])
const PNG_URI = `data:image/png;base64,${toBase64(PNG)}`

// ---- the hostile document -------------------------------------------------------------

const SCRIPT = '<script>alert(1)</script>'
/** the same, as it sits in a block's html: TYPED text is stored escaped */
const TYPED = '&lt;script&gt;alert(1)&lt;/script&gt;'
const b = (id: string, type: string, extra: Partial<Block> = {}): Block => ({ id, type, html: '', ...extra })

function hostileDoc(): SpacesDoc {
  const doc = starterDoc()
  doc.assets = {
    ...(doc.assets ?? {}),
    pic: PNG_URI,
    tracker: 'http://tracker.example/pixel.png',
    htmlimg: 'data:text/html,<script>alert(1)</script>',
  }
  ;(doc as { fields?: unknown }).fields = [
    { key: 'status', label: 'Status"><script>alert(2)</script>', vt: 'select', options: [{ id: 'todo', label: '<b onmouseover=alert(3)>Todo</b>' }] },
  ]
  doc.footnotes = { n1: 'A note with <img src=x onerror=alert(4)> in it' }
  doc.pages = [
    {
      id: 'ph', title: `Hostile ${SCRIPT}`, icon: '<svg onload=alert(5)>',
      blocks: [
        b('b1', 'p', { html: `Plain &lt;script&gt; text, <b>bold</b>, <i>it</i>, <u>u</u>, <s>s</s>, <code>c&lt;/code&gt;</code> and a note[^n1].` }),
        b('b2', 'p', { html: '<a href="javascript:alert(6)">js</a> <a href=" javascript:alert(7)">sp</a> <a href="data:text/html,x">data</a> <a href="vbscript:x">vb</a> <a href="https://ok.example/?a=1&amp;b=&quot;2&quot;">ok</a> <a href="mailto:me@example.com">mail</a>' }),
        b('b3', 'p', { html: '<a href="https://x.example/&quot; onmouseover=&quot;alert(8)">breakout</a>' }),
        b('b3b', 'p', { html: '<a href="https://exa mple.example/">spaced host</a> and <a href="https://x.example/a b">spaced path</a>' }),
        b('b4', 'p', { html: '<a href="#p/pk">kept page</a>, <a href="#p/gone">gone page</a>, <a href="#p/pk/k2">a block</a>' }),
        b('b5', 'h1', { html: `Heading ${TYPED}` }),
        b('b5b', 'p', { html: `raw tags ${SCRIPT} are markup, and are dropped` }),
        b('b6', 'h2', { html: 'Second' }),
        b('b7', 'h3', { html: 'Third' }),
        b('b8', 'bullet', { html: 'one' }),
        b('b9', 'bullet', { html: 'nested', parent: 'b8' }),
        b('b10', 'number', { html: 'first' }),
        b('b11', 'number', { html: 'second' }),
        b('b12', 'todo', { html: 'done', done: true }),
        b('b13', 'todo', { html: 'open' }),
        b('b14', 'code', { html: '&lt;/code&gt;&lt;/pre&gt;&lt;script&gt;alert(9)&lt;/script&gt;', lang: 'js"><script>' }),
        b('b15', 'quote', { html: 'quoted' }),
        b('b16', 'callout', { html: 'careful', tone: 'warning', icon: '<img src=x onerror=alert(10)>' }),
        b('b17', 'table', { rows: [['H1', `H2 ${TYPED}`], ['<a href="javascript:alert(11)">c</a>', 'd']], html: 'x' }),
        b('b18', 'image', { src: 'asset:pic', alt: '"><script>alert(12)</script>', caption: `Cap ${TYPED}` }),
        b('b19', 'image', { src: 'asset:tracker', alt: 'remote' }),
        b('b20', 'image', { src: 'asset:htmlimg', alt: 'html as image' }),
        b('b21', 'link', { url: 'javascript:alert(13)', title: 'bad card' }),
        b('b22', 'link', { url: 'https://ok.example/card', title: '<i>card</i>', desc: SCRIPT }),
        b('b23', 'divider'),
        b('b24', 'prop', { key: 'status', value: 'todo' }),
        b('b25', 'toggle', { html: 'fold' }),
        b('b26', 'p', { html: 'inside the fold', parent: 'b25' }),
        b('b27', 'mystery-future-type', { html: 'unknown type keeps its <b>text</b>' }),
        b('b28', 'p', { html: 'ctl\u0001char and \uFFFE' }),
        b('b29', 'view', { html: 'Board', layout: 'board' }),
      ],
    },
    { id: 'pk', title: 'Kept child', parent: 'ph', blocks: [b('k1', 'p', { html: 'child text' }), b('k2', 'p', { html: 'target block' })] },
    { id: 'pa', title: 'Archived child', parent: 'ph', archived: true, blocks: [b('a1', 'p', { html: 'archived' })] },
    // a cycle: neither reachable from the root, and the walk must not hang
    { id: 'c1', title: 'cyc1', parent: 'c2', blocks: [] },
    { id: 'c2', title: 'cyc2', parent: 'c1', blocks: [] },
  ]
  doc.home = 'ph'
  return doc
}

// ---- a small HTML tokenizer: every `<` must open a tag we allow ---------------------

const HTML_TAGS = new Set(['html', 'head', 'meta', 'title', 'style', 'body', 'nav', 'h1', 'h2', 'h3', 'h4', 'ol', 'ul', 'li', 'a', 'article',
  'p', 'span', 'strong', 'em', 'u', 's', 'code', 'sub', 'sup', 'mark', 'br', 'blockquote', 'pre', 'hr', 'aside', 'details', 'summary',
  'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption', 'img', 'section',
  // the icon set's own markup (icons.ts)
  'svg', 'path', 'circle', 'line', 'polyline', 'polygon', 'rect', 'ellipse', 'g'])
const HTML_ATTRS = new Set(['class', 'id', 'href', 'rel', 'src', 'alt', 'width', 'height', 'style', 'dir', 'charset', 'name', 'content',
  'http-equiv', 'open', 'aria-hidden', 'aria-label',
  'xmlns', 'viewbox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'rx', 'ry', 'transform'])

interface Tag { name: string; attrs: Array<[string, string]> }
function tags(html: string): { tags: Tag[]; stray: string[] } {
  const out: Tag[] = []
  const stray: string[] = []
  const body = html.replace(/<style>[\s\S]*?<\/style>/, '<style></style>').replace(/^<!doctype html>/i, '')
  let at = 0
  while ((at = body.indexOf('<', at)) >= 0) {
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z][\w:-]*(?:="[^"<]*")?)*)\s*\/?>/.exec(body.slice(at))
    if (!m) { stray.push(body.slice(at, at + 40)); at++; continue }
    const attrs: Array<[string, string]> = []
    for (const a of m[3].matchAll(/([a-zA-Z][\w:-]*)(?:="([^"]*)")?/g)) attrs.push([a[1].toLowerCase(), a[2] ?? ''])
    out.push({ name: m[2].toLowerCase(), attrs })
    at += m[0].length
  }
  return { tags: out, stray }
}

// ---- 1. the pure pieces ------------------------------------------------------------------

console.log('\nthe pieces\n')
{
  const doc = hostileDoc()
  const ids = exportPages(doc, 'ph', true).map((e) => e.page.id)
  ok(ids.join(',') === 'ph,pk', `a page and its sub-pages, archived ones left behind, a cycle elsewhere not walked (${ids.join(',')})`)
  ok(exportPages(doc, 'ph', false).length === 1 && exportPages(doc, 'nope', true).length === 0, 'the page alone, and nothing for a page that does not exist')
  ok(exportPages(doc, 'c1', true).map((e) => e.page.id).join(',') === 'c1,c2', 'a parent cycle ends where it started (c1 → c2, not forever)')

  for (const [href, want] of [
    ['javascript:alert(1)', null], [' javascript:x', null], ['JaVaScRiPt:x', null], ['data:text/html,x', null], ['vbscript:x', null],
    ['//evil.example/x', null], ['#top', null], ['https://ok.example', 'https://ok.example'], ['mailto:a@b.c', 'mailto:a@b.c'],
  ] as Array<[string, string | null]>) {
    const t = linkTarget(href)
    ok(want === null ? t === null : (t && 'href' in t && t.href === want), `linkTarget(${JSON.stringify(href)}) → ${want ?? 'no link'}`)
  }
  const pl = linkTarget('#p/abc/def')
  ok(pl && 'page' in pl && pl.page === 'abc' && pl.block === 'def', 'a #p/<page>/<block> link is a page and a block, nothing else')

  const segs = inlineSegs('<b>x</b><a href="javascript:alert(1)">y</a><span class="sp-fg-red">z</span><mark class="sp-bg-blue">w</mark>')
  ok(segs[0].strong && segs[1].href === undefined && segs[1].page === undefined && segs[2].ink === 'red' && segs[3].mark === 'blue',
    'inline runs: bold kept, a javascript: link becomes words, palette ink and band kept by name')

  const s = imageSize(PNG, 'image/png')
  ok(s?.w === 6 && s?.h === 4, `PNG size read from its header (${JSON.stringify(s)})`)
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 7, 0])
  ok(JSON.stringify(imageSize(gif, 'image/gif')) === '{"w":10,"h":7}', 'GIF size')
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 33, 0, 44, 3, 1, 0x22, 0])
  ok(JSON.stringify(imageSize(jpeg, 'image/jpeg')) === '{"w":44,"h":33}', 'JPEG size from its SOF0 segment')
  ok(JSON.stringify(imageSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 30">'), 'image/svg+xml')) === '{"w":120,"h":30}', 'SVG size from its viewBox')
  ok(parseDataUri('data:text/html,<script>') !== null && pictureOf('asset:htmlimg', doc) === null, 'a data:text/html under an image src is not a picture')
  ok(pictureOf('asset:tracker', doc) === null && pictureOf('https://x.example/a.png', doc) === null, 'a remote src, direct or one asset key away, is not a picture (nothing is fetched)')
  ok(pictureOf('asset:toString', doc) === null && pictureOf('asset:__proto__', doc) === null, 'an asset key that names a prototype member resolves to nothing')
  ok(drawnInExports({ id: 'v', type: 'view', layout: 'board' } as Block) && !drawnInExports({ id: 'v', type: 'view', layout: 'list' } as Block)
    && drawnInExports({ id: 'c', type: 'chart' } as Block) && !drawnInExports({ id: 'p', type: 'p' } as Block),
  'a board, a chart and a canvas are drawn; a list view goes as a table, a paragraph as text')
  ok(escText('<&>"') === '&lt;&amp;&gt;"' && escAttr('<&>"') === '&lt;&amp;&gt;&quot;', 'text and attribute escaping')
  // a file is named for its page in the page's own script — 議事録.docx, not
  // page.docx — and nothing a file system refuses survives
  const stems: Array<[string, string]> = [
    [fileStem('議事録 2026', 'x'), '議事録-2026'], [fileStem('Протокол встречи', 'x'), 'Протокол-встречи'],
    [fileStem('Café: Q3/Q4 "plan"?', 'x'), 'Café-Q3-Q4-plan'], [fileStem('../../etc', 'x'), 'etc'],
    [fileStem('', 'Sans titre'), 'Sans-titre'], [fileStem('😀'.repeat(90), 'x'), 'x'],
    [fileStem('é'.repeat(100), 'x'), 'é'.repeat(80)],
  ]
  ok(stems.every(([got, want]) => got === want), `file names keep every script's letters (${stems.map(([g]) => g.slice(0, 12)).join(' · ')})`)
}

// ---- 2. HTML ---------------------------------------------------------------------------------

console.log('\nHTML\n')
{
  const doc = hostileDoc()
  const before = JSON.stringify(doc)
  const fig: Picture = { mime: 'image/svg+xml', bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'), w: 10, h: 10 }
  const out = pageToHtml(doc, 'ph', { subtree: true, figures: new Map([['b29', fig]]) })
  const html = out.html
  ok(JSON.stringify(doc) === before, 'the export leaves the document byte-identical')
  ok(!/<script/i.test(html), 'no <script anywhere in the file')
  const { tags: all, stray } = tags(html)
  ok(stray.length === 0, `every "<" opens a well-formed tag — no markup made of document text (${stray.length} stray${stray.length ? ': ' + JSON.stringify(stray.slice(0, 3)) : ''})`)
  const badTag = all.filter((t) => !HTML_TAGS.has(t.name))
  ok(badTag.length === 0, `every element is one the writer emits (${badTag.map((t) => t.name).join(', ') || 'none foreign'})`)
  const badAttr = all.flatMap((t) => t.attrs.filter(([n]) => !HTML_ATTRS.has(n) || n.startsWith('on')).map(([n]) => `${t.name}@${n}`))
  ok(badAttr.length === 0, `no on* and no unknown attribute on any element (${badAttr.join(', ') || 'none'})`)
  const hrefs = all.flatMap((t) => t.attrs.filter(([n]) => n === 'href').map(([, v]) => v))
  const badHref = hrefs.filter((h) => !/^(https?:|mailto:|#[a-z]\d+$|#[rn]-p\d+-\d+$)/.test(h.replace(/&amp;/g, '&')))
  ok(hrefs.length > 5 && badHref.length === 0, `every href is https/http/mailto or an anchor this file minted (${hrefs.length} hrefs${badHref.length ? '; bad: ' + badHref.join(' ') : ''})`)
  const srcs = all.filter((t) => t.name === 'img').flatMap((t) => t.attrs.filter(([n]) => n === 'src').map(([, v]) => v))
  ok(srcs.length >= 2 && srcs.every((s) => /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s)), `every img src is a base64 data: picture (${srcs.length})`)
  ok(!/tracker\.example\/pixel/.test(html.replace(/Image from tracker\.example/g, '')), 'the remote picture is not referenced — only its host, named in words')
  ok(/Image from tracker\.example/.test(html) && out.remote === 1, `the remote picture is a line that names its host (${out.remote} left behind)`)
  ok(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:;/.test(html), 'a CSP forbids script and network, as the second guard')
  for (const [needle, what] of [
    [`Hostile ${escText(SCRIPT)}`, 'the page title'],
    [`Heading ${escText(SCRIPT)}`, 'a heading'],
    ['raw tags alert(1) are markup', 'a raw <script> in html (its tags dropped, its words kept)'],
    ['&lt;/code&gt;&lt;/pre&gt;&lt;script&gt;alert(9)&lt;/script&gt;', 'a code block'],
    [`Cap ${escText(SCRIPT)}`, 'a caption'],
    [`H2 ${escText(SCRIPT)}`, 'a table cell'],
    ['alt="&quot;&gt;&lt;script&gt;alert(12)&lt;/script&gt;"', 'an alt attribute'],
    ['Status"&gt;&lt;script&gt;alert(2)&lt;/script&gt;', 'a field label'],
    ['&lt;b onmouseover=alert(3)&gt;Todo&lt;/b&gt;', 'a field option'],
    ['<p class="label">&lt;img<span>', 'a callout icon (as text, capped at four characters)'],
    ['A note with  in it', 'a footnote (its markup dropped by the inline parse)'],
  ] as Array<[string, string]>) ok(html.includes(needle), `hostile ${what} is present as escaped text`)
  ok(html.includes('href="https://x.example/&quot; onmouseover=&quot;alert(8)"'), 'an href that tries to break out of its attribute stays inside it, escaped')
  ok(/<p>js sp data vb <a href="https:\/\/ok\.example/.test(html), 'javascript:, data: and vbscript: links keep their words and lose the link')
  ok(!/href="[^"]*javascript/i.test(html) && !/href="\s*data:/i.test(html), 'no javascript: or data: href survives')

  // the ordinary half
  ok(/<h1 class="title">Hostile/.test(html) && /<h1>Heading/.test(html) && /<h2>Second<\/h2>/.test(html) && /<h3>Third<\/h3>/.test(html), 'the page title and the three heading levels')
  ok(/<ul><li>one<ul><li>nested<\/li><\/ul><\/li><\/ul>/.test(html), 'a nested bullet is a list inside its item')
  ok(/<ol><li>first<\/li><li>second<\/li><\/ol>/.test(html), 'numbered items are one <ol>')
  ok(/<ul class="todo"><li class="done"><span class="box" aria-hidden="true">☑<\/span>/.test(html) && html.includes('☐'), 'to-dos as ☑ and ☐')
  ok(/<details open><summary>fold<\/summary><div class="body"><p>inside the fold<\/p>/.test(html), 'a toggle is open, its child inside it')
  ok(/<table><thead><tr><th>H1<\/th><th>H2 &lt;script&gt;/.test(html), 'a table with its header row')
  // a native SVG drawing is the plot alone, so the block's name is written above it
  ok(/<div class="fig"><p class="figtitle">Board<\/p><img class="drawn" src="data:image\/svg\+xml;base64,/.test(html), 'a handed-in drawing is used for its block, under the block\'s name')
  ok(/<a href="#p2">kept page<\/a>/.test(html), 'a link to an exported page is an anchor to it')
  ok(/gone page/.test(html) && !/#p\/gone/.test(html), 'a link to a page left behind is words')
  ok(/<a href="#b1">a block<\/a>/.test(html) && /<p id="b1">target block<\/p>/.test(html), 'a link to a block lands on that block')
  ok(/<article class="page" id="p2"/.test(html) && /<nav class="toc"/.test(html), 'the sub-page is its own article, with a contents list')
  ok(/<sup class="fn" id="r-p1-1"><a href="#n-p1-1">1<\/a><\/sup>/.test(html) && /<li id="n-p1-1">/.test(html), 'a footnote reference and its note, linked both ways')
  ok(/<p>unknown type keeps its <strong>text<\/strong><\/p>/.test(html), 'an unknown block type is exported as its text')
  ok(!/\u0001/.test(html), 'a control character is not carried into the page')
  ok(/@media print/.test(html) && /prefers-color-scheme:dark/.test(html), 'it prints (a print sheet) and follows a dark reader')

  // the starter space, page by page — every page exports, and none of them scripts
  const starter = starterDoc()
  let n = 0
  for (const p of starter.pages) {
    const r = pageToHtml(starter, p.id, {})
    if (!/<script/i.test(r.html) && tags(r.html).stray.length === 0 && r.html.includes('<h1 class="title">')) n++
  }
  ok(n === starter.pages.length, `every page of the starter space exports clean (${n}/${starter.pages.length})`)
}

// ---- 3. DOCX ------------------------------------------------------------------------------------

console.log('\nWord\n')
const tmp = mkdtempSync(join(tmpdir(), 'bento-export-'))
try {
  const doc = hostileDoc()
  const before = JSON.stringify(doc)
  const fig: Picture = { mime: 'image/png', bytes: PNG, w: 300, h: 200 }
  const now = new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
  const { parts, stats } = docxParts(doc, 'ph', { subtree: true, figures: new Map([['b29', fig]]), now })
  ok(JSON.stringify(doc) === before, 'the export leaves the document byte-identical')
  const byName = new Map(parts.map((p) => [p.name, new TextDecoder().decode(p.data)]))
  ok(parts[0].name === '[Content_Types].xml', '[Content_Types].xml is the first part')
  for (const want of ['_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/settings.xml', 'word/footnotes.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']) {
    ok(byName.has(want), `the package has ${want}`)
  }
  const docXml = byName.get('word/document.xml')!
  const rels = byName.get('word/_rels/document.xml.rels')!
  const types = byName.get('[Content_Types].xml')!
  const numbering = byName.get('word/numbering.xml')!

  // well-formed, by a real XML parser (python3's stdlib — present on CI's runner)
  const xmlParts = parts.filter((p) => /\.(xml|rels)$/.test(p.name))
  for (const p of xmlParts) writeFileSync(join(tmp, p.name.replace(/[/[\]]/g, '_')), p.data)
  const py = spawnSync('python3', ['-I', '-c', `
import sys, xml.dom.minidom
bad = []
for f in sys.argv[1:]:
    try: xml.dom.minidom.parse(f)
    except Exception as e: bad.append(f + ': ' + str(e))
print('\\n'.join(bad) if bad else 'ALL-WELL-FORMED')
`, ...xmlParts.map((p) => join(tmp, p.name.replace(/[/[\]]/g, '_')))], { encoding: 'utf8' })
  ok(py.status === 0 && py.stdout.trim() === 'ALL-WELL-FORMED', `every XML part parses (${xmlParts.length} parts${py.stdout.trim() !== 'ALL-WELL-FORMED' ? ': ' + (py.stdout + py.stderr).trim().slice(0, 300) : ''})`)

  const relIds = new Set([...rels.matchAll(/Id="(rId\d+)"/g)].map((m) => m[1]))
  const used = [...docXml.matchAll(/r:(?:id|embed)="(rId\d+)"/g)].map((m) => m[1])
  ok(used.length > 3 && used.every((id) => relIds.has(id)), `every r:id in the document resolves (${used.length} uses, ${relIds.size} relationships)`)
  const targets = [...rels.matchAll(/Target="(media\/[^"]+)"/g)].map((m) => `word/${m[1]}`)
  ok(targets.length === stats.pictures && targets.every((t) => byName.has(t) || parts.some((p) => p.name === t)), `every picture relationship has its part (${targets.length})`)
  ok(/Extension="png" ContentType="image\/png"/.test(types) && /Extension="jpeg"/.test(types), 'pictures have content types')
  ok(!/javascript|vbscript|data:text/i.test(rels) && /Target="https:\/\/ok\.example\/\?a=1&amp;b=%222%22" TargetMode="External"/.test(rels),
    'external links are relationships, https/mailto only, their targets XML-escaped and percent-encoded')
  // Word parses every external target as a URI on open and calls the whole
  // document unreadable over one that is not: each must parse AND already be
  // in its normal form, and one that cannot be made a URI keeps only its words
  const ext = [...rels.matchAll(/Target="([^"]*)" TargetMode="External"/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"'))
  const valid = ext.filter((u) => { try { return new URL(u).href === u && !/\s/.test(u) } catch { return false } })
  ok(ext.length >= 3 && valid.length === ext.length, `every external target is a URI in normal form (${valid.length}/${ext.length})`)
  ok(ext.includes('https://x.example/a%20b') && !ext.some((u) => /exa(\s|%20)+mple/.test(u)) && docXml.includes('spaced host'),
    'a space in a path is percent-encoded; a space in a host is no link at all, its words kept')
  ok(wordTarget('https://exa mple.example/') === '' && wordTarget('javascript:alert(1)') === '' && wordTarget('mailto:a b@c.d') === 'mailto:a%20b@c.d',
    'wordTarget: no URI, no target; a mailto is encoded too')
  ok(/<w:pStyle w:val="Heading1"\/>/.test(docXml) && /<w:pStyle w:val="Heading2"\/>/.test(docXml) && /<w:pStyle w:val="Heading3"\/>/.test(docXml) && /<w:pStyle w:val="Title"\/>/.test(docXml),
    'Title and Heading 1–3 are Word\'s own styles')
  const numIds = [...docXml.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => +m[1])
  const defined = new Set([...numbering.matchAll(/<w:num w:numId="(\d+)">/g)].map((m) => +m[1]))
  ok(numIds.length >= 4 && numIds.every((n) => defined.has(n)), `every list paragraph names a numbering that exists (${numIds.length} items, ${defined.size} numberings)`)
  ok(/<w:ilvl w:val="1"\/><w:numId w:val="1"\/>/.test(docXml), 'the nested bullet is at level 1 of the bullet numbering')
  ok(/<w:startOverride w:val="1"\/>/.test(numbering) && /w:numFmt w:val="decimal"/.test(numbering), 'a numbered list restarts at 1, in decimal')
  ok(docXml.includes('☑') && docXml.includes('☐'), 'to-dos as ☑ and ☐')
  ok(/<w:pStyle w:val="Code"\/>/.test(docXml) && /<w:pStyle w:val="Quote"\/>/.test(docXml), 'code and quote paragraphs')
  ok(/<w:tbl>/.test(docXml) && /<w:tblHeader\/>/.test(docXml), 'a table whose header row repeats')
  ok(/<w:drawing><wp:inline/.test(docXml) && stats.pictures >= 2, `pictures are inline drawings (${stats.pictures})`)
  ok(/<w:footnoteReference w:id="1"\/>/.test(docXml) && /<w:footnote w:id="1">/.test(byName.get('word/footnotes.xml')!), 'a footnote is a Word footnote')
  ok(/<w:hyperlink w:anchor="p2">/.test(docXml) && /<w:bookmarkStart w:id="\d+" w:name="p2"\/>/.test(docXml), 'a link to an exported page is a hyperlink to its bookmark')
  ok(/<w:hyperlink w:anchor="b1">/.test(docXml) && /<w:bookmarkStart w:id="\d+" w:name="b1"\/>/.test(docXml), 'a link to a block lands on that block')
  ok(docXml.includes(`Hostile ${xmlEsc(SCRIPT)}`) && docXml.includes(`Heading ${xmlEsc(SCRIPT)}`) && !docXml.includes('<script'), 'hostile text is escaped in the XML')
  ok(!docXml.includes('\u0001') && !docXml.includes('\uFFFE') && docXml.includes('ctlchar and '), 'a character XML forbids is dropped, the words around it kept')
  ok(/<w:pageBreakBefore\/>/.test(docXml), 'each sub-page starts on a new page')
  ok(byName.get('docProps/core.xml')!.includes('<dc:title>Hostile &lt;script&gt;'), 'the title in the document properties, escaped')

  // the ZIP, read back two ways
  const zipped = await pageToDocx(doc, 'ph', { subtree: true, figures: new Map([['b29', fig]]), now })
  const stored = writeZip(parts, { store: true, at: now })
  for (const [label, bytes] of [['deflated', zipped.bytes], ['stored', await stored]] as Array<[string, Uint8Array]>) {
    const read = await readZip(bytes)
    ok(read.size === parts.length && parts.every((p) => {
      const got = read.get(p.name)
      return !!got && got.length === p.data.length && got.every((v, i) => v === p.data[i])
    }), `${label}: the kernel reader (CRC-checked) gets every part back byte for byte (${read.size})`)
    // an independent walk of the central directory against node's own CRC-32
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let eocd = bytes.length - 22
    while (eocd > 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--
    const count = v.getUint16(eocd + 10, true)
    let at = v.getUint32(eocd + 16, true)
    let good = 0
    let first = ''
    for (let i = 0; i < count; i++) {
      const crc = v.getUint32(at + 16, true)
      const nlen = v.getUint16(at + 28, true), elen = v.getUint16(at + 30, true), clen = v.getUint16(at + 32, true)
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nlen))
      if (i === 0) first = name
      const part = parts.find((p) => p.name === name)
      if (part && (zcrc32(part.data) >>> 0) === crc) good++
      at += 46 + nlen + elen + clen
    }
    ok(count === parts.length && good === count && first === '[Content_Types].xml', `${label}: every central-directory CRC matches zlib's own CRC-32 of the part, content types first (${good}/${count})`)
  }
  const file = join(tmp, 'hostile.docx')
  writeFileSync(file, zipped.bytes)
  const unz = spawnSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip() or "ZIP-OK")', file], { encoding: 'utf8' })
  ok(unz.stdout.trim() === 'ZIP-OK', `python's zipfile tests the archive clean (${unz.stdout.trim() || unz.stderr.trim().slice(0, 120)})`)

  // the starter, every page
  const starter = starterDoc()
  let n = 0
  for (const p of starter.pages) {
    const r = docxParts(starter, p.id, { now })
    const d = new TextDecoder().decode(r.parts.find((q) => q.name === 'word/document.xml')!.data)
    if (d.includes('<w:pStyle w:val="Title"/>')) n++
  }
  ok(n === starter.pages.length, `every page of the starter space writes a document (${n}/${starter.pages.length})`)

  // Word's own readers, where this machine has them
  const hasDocx = spawnSync('python3', ['-I', '-c', 'import docx'], { encoding: 'utf8' }).status === 0
  if (!hasDocx) console.log('  SKIP  python-docx is not installed — the package checks above still gate')
  else {
    const r = spawnSync('python3', ['-I', '-c', `
import sys, docx
d = docx.Document(sys.argv[1])
styles = [p.style.name for p in d.paragraphs]
print('|'.join([str('Title' in styles), str('Heading 1' in styles), str('Heading 2' in styles), str('Heading 3' in styles), str(len(d.tables)), str(len(d.inline_shapes)), d.paragraphs[0].text[:40] if d.paragraphs[0].text else d.paragraphs[1].text[:40]]))
`, file], { encoding: 'utf8' })
    const f = r.stdout.trim().split('|')
    ok(r.status === 0 && f[0] === 'True' && f[1] === 'True' && f[2] === 'True' && f[3] === 'True' && +f[4] >= 1 && +f[5] >= 2,
      `python-docx opens it: Title, Heading 1–3, ${f[4]} table(s), ${f[5]} picture(s)${r.status ? ' — ' + r.stderr.trim().slice(-200) : ''}`)
  }
  const soffice = ['soffice', 'libreoffice'].find((c) => spawnSync('which', [c]).status === 0)
  if (!soffice) console.log('  SKIP  LibreOffice is not installed — the package checks above still gate')
  else {
    const r = spawnSync(soffice, ['--headless', '--convert-to', 'txt:Text', '--outdir', tmp, file], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, HOME: tmp } })
    const txt = existsSync(join(tmp, 'hostile.txt')) ? readFileSync(join(tmp, 'hostile.txt'), 'utf8') : ''
    ok(txt.includes('Hostile <script>alert(1)</script>') && txt.includes('inside the fold') && txt.includes('child text'),
      `LibreOffice opens it and reads the words back (${txt.length} chars${r.status ? ', exit ' + r.status : ''})`)
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

// ---- the features that came beside this one (integration) ---------------------
{
  const d = {
    format: 'bento/spaces', version: 1, title: 'S', docId: 'd',
    fields: [
      { key: 'due', label: 'Due', vt: 'date' }, { key: 'project', label: 'Project', vt: 'relation', back: 'Tasks' }, { key: 'est', label: 'Estimate', vt: 'number' },
      { key: 'twice', label: 'Twice', vt: 'formula', formula: 'prop("Estimate") * 2' }, { key: 'sum', label: 'Total', vt: 'rollup', rollup: { rel: 'project', back: true, of: 'est', fn: 'sum' } },
    ],
    pages: [
      { id: 'web', title: 'Website', blocks: [
        { id: 'c0', type: 'toc', html: 'Contents' }, { id: 'hh', type: 'h1', html: 'Plan & more' },
        { id: 'L', type: 'columns' }, { id: 'A', type: 'column', parent: 'L', weight: 3 }, { id: 'a', type: 'p', html: 'left $x^2$ for $5 and $10', parent: 'A' }, { id: 'B', type: 'column', parent: 'L' }, { id: 'b', type: 'p', html: 'right', parent: 'B' },
        { id: 'm', type: 'math', html: '\\frac{a}{b} &lt; <script>1</script>' }, { id: 'dg', type: 'diagram', html: 'flowchart LR<br>  A[&quot;&lt;img src=x&gt;&quot;] --&gt; B' },
        { id: 'th', type: 'h2', html: 'Folded', toggle: true, open: false }, { id: 'ti', type: 'p', html: 'inside the fold', parent: 'th' },
        { id: 'lk', type: 'pagelink', page: 'gone', html: 'x' }, { id: 'em', type: 'embed', page: 'gone', html: 'x' },
        { id: 'one', type: 'embed', page: 't1', block: 'body', html: 'x' },
        { id: 'v', type: 'view', layout: 'table', html: 'Tasks', source: { has: 'project' } },
      ] },
      { id: 't1', title: 'Write copy', blocks: [{ id: 'p1', type: 'prop', key: 'project', value: ['web'], html: 'Project: [[Website]]' }, { id: 'p2', type: 'prop', key: 'est', value: 3, html: 'Estimate: 3' }, { id: 'body', type: 'p', html: 'one block' }] },
      { id: 'kid', title: 'Kept child', parent: 'web', blocks: [{ id: 'k', type: 'p', html: 'kept words' }] },
      { id: 'gone', title: 'Deleted child', parent: 'web', trashed: { at: '2026-12-21T00:00:00Z' }, blocks: [{ id: 'g', type: 'p', html: 'secret words' }] },
      { id: 'under', title: 'Under deleted', parent: 'gone', blocks: [{ id: 'u', type: 'p', html: 'also secret' }] },
    ],
  } as unknown as SpacesDoc
  const html = pageToHtml(d, 'web', { subtree: true }).html
  const word = new TextDecoder().decode(docxParts(d, 'web', { subtree: true, now: new Date(0) }).parts.find((p) => p.name === 'word/document.xml')!.data)
  const task = pageToHtml(d, 't1', {}).html
  for (const [name, out] of [['HTML', html], ['Word', word]] as const) {
    ok(out.includes('kept words') && !/secret|Deleted child|Under deleted/.test(out), `${name}: a subpage in the Trash, what is under it and its name stay out of the file`)
    ok(out.includes('Tasks') && out.includes('Write copy') && /Total(?:<[^>]*>|: |\s)*3/.test(out), `${name}: the header says what is worked out — the way back and the rollup`)
    ok(!/>[^<]*\bweb\b[^<]*</.test(out), `${name}: a relation reads as its page's title, never its id`)
    ok(/Twice/.test(out) && />6</.test(out), `${name}: a table view has the formula's column, computed`)
    ok(out.includes('one block') && !out.includes('Estimate: 3'), `${name}: an embed of one block is that block`)
    ok(out.includes('inside the fold'), `${name}: what a toggle heading folds is there`)
  }
  ok(/<div class="cols">\s*<div class="col" style="flex-grow:[\d.]+"><p>left/.test(html), 'HTML: columns side by side, with their widths')
  ok((html.match(/<math/g) ?? []).length === 2 && html.includes('for $5 and $10'), 'HTML: the equation and the inline formula are MathML, and prices are prose')
  ok(!/<script|<img src=x/i.test(html), 'HTML: nothing in a formula or a diagram label is markup')
  ok(/<ul class="contents"><li class="l1"><a href="#(b\d+)">Plan &amp; more<\/a>/.test(html) && new RegExp(`id="${/class="contents"><li class="l1"><a href="#(b\d+)"/.exec(html)?.[1]}"`).test(html), 'HTML: a table of contents links its headings')
  ok(word.includes('A[&quot;&lt;img src=x&gt;&quot;] --&gt; B'), 'Word: a diagram that could not be drawn is its source, as code')
  ok(/w:anchor="b\d+"/.test(word), 'Word: a table of contents links its headings')
  ok(/Project<\/span><span class="v">Website</.test(task) && /Twice<\/span><span class="v">6</.test(task), 'a page\'s own properties: the relation by title, the formula computed')
  ok(drawnInExports({ id: 'x', type: 'diagram', html: 'flowchart LR' } as Block) && !drawnInExports({ id: 'x', type: 'diagram', html: 'sequenceDiagram' } as Block) && !drawnInExports({ id: 'x', type: 'math' } as Block) && drawnInExports({ id: 'x', type: 'math' } as Block, 'docx'), 'a diagram is drawn; a formula only for Word')
}

// ---- dates an export has no chip for
{
  const said = inlineSegs('Ship @2026-12-24 by <code>@2026-12-24</code> or <a href="https://a.example/">@2026-12-24</a>').map((x) => x.text)
  ok(said[0] === 'Ship Thursday, December 24, 2026 by ' && said.filter((x) => x === '@2026-12-24').length === 2,
    `a date mention is said in words; one in code or a link's text is left (${JSON.stringify(said)})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
