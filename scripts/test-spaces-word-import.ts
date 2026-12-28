#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Word (.docx), OpenDocument (.odt) and zipped web-page import
// (spaces/src/docpkg.ts, spaces/src/docread.ts): the parts that are pure,
// asserted in node on packages BUILT HERE — the XML written out and stored in
// a ZIP by the little writer below, so there is no binary fixture to trust.
//
//   node scripts/test-spaces-word-import.ts
//
// What a document turns into is decided by XML a word processor wrote and a
// stranger sent, so this pins both halves:
//
//  - MEANING: a heading in a LOCALISED style id (`berschrift1`, named
//    "heading 1"), a Title paragraph that is the page's title, lists nested
//    from numbering.xml (bullet vs decimal per level, a level with no marker
//    is not a list), run marks (bold, italic, underline, strike,
//    superscript, highlight, a monospace face as code — and a heading's own
//    bold NOT carried, hidden text dropped), links through the relationships
//    (http, mailto, a HYPERLINK field) and NOT through a `javascript:` or
//    `data:` target, a table with its header row, spans and merged cells, an
//    embedded picture as a placeholder with its bytes, a web picture as a
//    LINK, page breaks as dividers, footnotes as `[^n]` with their text, and
//    comments counted rather than imported;
//  - HOSTILITY: a decompression bomb by ratio, one that lies about its size,
//    too many entries, a package that inflates past the ceiling, traversal
//    and duplicate part names, a DOCTYPE entity bomb, a picture relationship
//    that points out of the package, an encrypted entry, and a file that is
//    not a ZIP — each refused with the reason the report will say.
//
// The tree → blocks half is paste.ts's html walker, which needs a DOM: it
// runs in Chromium, in scripts/test-spaces-word-import-browser.mjs, on the
// built shell.

import { deflateRawSync } from 'node:zlib'
import { crc32 } from '../kernel/src/convert/zip.ts'
import {
  openPackage, preflight, parseXml, resolvePart, safePartName, PkgError, PKG_LIMITS, textIn, kids,
} from '../spaces/src/docpkg.ts'
import { readDocx, readOdt, packageKind, MEDIA, TAGS, ATTRS, type H } from '../spaces/src/docread.ts'

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
}
const eq = (a: unknown, b: unknown, msg: string) => {
  const ja = JSON.stringify(a), jb = JSON.stringify(b)
  ok(ja === jb, `${msg}\n        got      ${ja}\n        expected ${jb}`)
}
async function refused(p: Promise<unknown> | (() => unknown), reason: string, msg: string) {
  try {
    await (typeof p === 'function' ? p() : p)
    ok(false, `${msg} — it was accepted`)
  } catch (e) {
    ok(e instanceof PkgError && e.reason === reason, `${msg} — refused as ${e instanceof PkgError ? e.reason : String(e)}, expected ${reason}`)
  }
}

// ---- a ZIP writer, store and deflate, with room to lie --------------------------

interface Entry { name: string; data: Uint8Array | string; deflate?: boolean; declare?: number; flags?: number; shareWith?: number }
const te = new TextEncoder()
/** the crc and deflated bytes of an array the rig reuses across entries */
const packed = new WeakMap<Uint8Array, { crc: number; deflated: Uint8Array }>()
function pack(raw: Uint8Array): { crc: number; deflated: Uint8Array } {
  let got = packed.get(raw)
  if (!got) { got = { crc: crc32(raw), deflated: new Uint8Array(deflateRawSync(raw)) }; packed.set(raw, got) }
  return got
}
function zip(entries: Entry[]): Uint8Array {
  const chunks: Uint8Array[] = []
  const cd: Uint8Array[] = []
  let off = 0
  const made: Array<{ off: number; crc: number; csize: number; usize: number; deflate: boolean }> = []
  for (const e of entries) {
    // an entry that SHARES another's bytes: a directory record only, pointing
    // at the earlier entry's local header (the overlapping-entry bomb)
    if (e.shareWith !== undefined) {
      const src = made[e.shareWith]
      const name = te.encode(e.name)
      const ch = new DataView(new ArrayBuffer(46))
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true)
      ch.setUint16(10, src.deflate ? 8 : 0, true); ch.setUint32(16, src.crc, true); ch.setUint32(20, src.csize, true)
      ch.setUint32(24, src.usize, true); ch.setUint16(28, name.length, true); ch.setUint32(42, src.off, true)
      cd.push(new Uint8Array(ch.buffer), name)
      made.push(src)
      continue
    }
    const raw = typeof e.data === 'string' ? te.encode(e.data) : e.data
    const body = e.deflate ? pack(raw).deflated : raw
    const name = te.encode(e.name)
    const usize = e.declare ?? raw.length
    const crc = e.deflate ? pack(raw).crc : crc32(raw)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, e.flags ?? 0, true)
    lh.setUint16(8, e.deflate ? 8 : 0, true); lh.setUint32(14, crc, true)
    lh.setUint32(18, body.length, true); lh.setUint32(22, usize, true); lh.setUint16(26, name.length, true)
    chunks.push(new Uint8Array(lh.buffer), name, body)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, e.flags ?? 0, true)
    ch.setUint16(10, e.deflate ? 8 : 0, true); ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true)
    ch.setUint32(24, usize, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true)
    cd.push(new Uint8Array(ch.buffer), name)
    made.push({ off, crc, csize: body.length, usize, deflate: !!e.deflate })
    off += 30 + name.length + body.length
  }
  const cdSize = cd.reduce((n, c) => n + c.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true)
  const all = [...chunks, ...cd, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of all) { out.set(c, at); at += c.length }
  return out
}

// ---- a .docx, written out --------------------------------------------------------

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
interface DocxParts {
  body: string
  styles?: string
  numbering?: string
  rels?: string
  footnotes?: string
  comments?: string
  title?: string
  media?: Record<string, Uint8Array>
  extra?: Entry[]
}
function docx(p: DocxParts): Uint8Array {
  const rels = [
    `<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/>`,
    p.numbering ? `<Relationship Id="rIdNum" Type="${REL}/numbering" Target="numbering.xml"/>` : '',
    p.footnotes ? `<Relationship Id="rIdFn" Type="${REL}/footnotes" Target="footnotes.xml"/>` : '',
    p.comments ? `<Relationship Id="rIdCm" Type="${REL}/comments" Target="comments.xml"/>` : '',
    p.rels ?? '',
  ].join('')
  const entries: Entry[] = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: '_rels/.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0"?><cp:coreProperties xmlns:cp="x" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${p.title ?? ''}</dc:title></cp:coreProperties>` },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${p.body}<w:sectPr/></w:body></w:document>` },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>` },
    { name: 'word/styles.xml', data: `<?xml version="1.0"?><w:styles ${W}>${p.styles ?? STYLES}</w:styles>` },
  ]
  if (p.numbering) entries.push({ name: 'word/numbering.xml', data: `<?xml version="1.0"?><w:numbering ${W}>${p.numbering}</w:numbering>` })
  if (p.footnotes) entries.push({ name: 'word/footnotes.xml', data: `<?xml version="1.0"?><w:footnotes ${W}>${p.footnotes}</w:footnotes>` })
  if (p.comments) entries.push({ name: 'word/comments.xml', data: `<?xml version="1.0"?><w:comments ${W}>${p.comments}</w:comments>` })
  for (const [name, data] of Object.entries(p.media ?? {})) entries.push({ name: `word/media/${name}`, data })
  entries.push(...(p.extra ?? []))
  return zip(entries)
}

const STYLES = [
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Courier New"/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/></w:style>',
  // a GERMAN Word: the ids are localised, the names are not
  '<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:rPr><w:b/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/></w:style>',
  '<w:style w:type="paragraph" w:styleId="MyHeading"><w:name w:val="My Section Heading"/><w:basedOn w:val="berschrift2"/></w:style>',
  '<w:style w:type="paragraph" w:styleId="Zitat"><w:name w:val="Quote"/></w:style>',
  '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/></w:style>',
  '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="HTML Preformatted"/></w:style>',
  '<w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style>',
  '<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Inline code"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/></w:rPr></w:style>',
  // a style loop must not hang the reader
  '<w:style w:type="paragraph" w:styleId="LoopA"><w:name w:val="Loop A"/><w:basedOn w:val="LoopB"/></w:style>',
  '<w:style w:type="paragraph" w:styleId="LoopB"><w:name w:val="Loop B"/><w:basedOn w:val="LoopA"/></w:style>',
].join('')

const para = (text: string, style = '', extra = '') =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const run = (text: string, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const item = (text: string, numId: number, ilvl = 0) =>
  `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>${run(text)}</w:p>`

/** The tree as compact html, for a shape comparison. */
function html(node: H | string): string {
  if (typeof node === 'string') return node.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const attrs = Object.entries(node.attrs ?? {}).map(([k, v]) => ` ${k}="${v}"`).join('')
  if (node.tag === 'br' || node.tag === 'hr' || node.tag === 'img') return `<${node.tag}${attrs}>`
  return `<${node.tag}${attrs}>${node.kids.map(html).join('')}</${node.tag}>`
}
const bodyHtml = (d: { body: H }) => d.body.kids.map(html).join('')
/** every tag and attribute in a tree is one the importer allows */
function allowed(node: H | string): boolean {
  if (typeof node === 'string') return true
  return TAGS.has(node.tag) && Object.keys(node.attrs ?? {}).every((a) => ATTRS.has(a)) && node.kids.every(allowed)
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])

// =================================================================================
console.log('xml')
{
  const x = parseXml('<?xml version="1.0"?><!-- c --><a b="x &gt; y" c=\'q"q\'><t>1 &lt; 2 &amp; &#x41;&#66;&bogus;</t><![CDATA[<raw>]]><e/></a>')
  eq([x.name, x.attrs.get('b'), x.attrs.get('c')], ['a', 'x > y', 'q"q'], 'attributes: entities decoded, either quote')
  eq(textIn(x), '1 < 2 & AB&bogus;<raw>', 'text: the five entities and character references, CDATA as is, an unknown entity kept as written')
  eq(kids(x).map((k) => k.name), ['t', 'e'], 'children in order, a self-closing one included')
  eq(textIn(parseXml('<a>&#0;&#xD800;&#x110000;ok</a>')), 'ok', 'a NUL, a lone surrogate and a code point past Unicode are dropped')
}
await refused(() => parseXml('<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]><a>&lol2;</a>'), 'unsafe', 'a billion-laughs DOCTYPE is refused before any entity is read')
await refused(() => parseXml('<!DOCTYPE a SYSTEM "file:///etc/passwd"><a/>'), 'unsafe', 'an external entity DOCTYPE is refused')
await refused(() => parseXml(`${'<a>'.repeat(PKG_LIMITS.depth + 2)}`), 'unsafe', 'XML nested past the depth ceiling is refused')
await refused(() => parseXml('<a b="unclosed></a>'), 'damaged', 'an unclosed attribute is damage, not a hang')
{
  const t0 = performance.now()
  parseXml(`<a>${'<b x="1">t</b>'.repeat(200_000)}</a>`)
  const ms = performance.now() - t0
  ok(ms < 1500, `200,000 elements parse in linear time (${ms.toFixed(0)} ms)`)
}
{
  // stray end tags under a deep stack: each used to be searched for down the
  // whole stack, so 7 million of them under 255 open elements took seconds.
  // Timed against the same tags under ONE open element, so the row measures
  // the shape of the cost, not this machine's speed.
  const strays = '</b>'.repeat(2_000_000)
  const time = (depth: number) => { const t0 = performance.now(); const x = parseXml(`${'<a>'.repeat(depth)}${strays}<c/>`); return { x, ms: performance.now() - t0 } }
  time(1)
  const shallow = time(1)
  const deep = time(255)
  const x = deep.x
  ok(deep.ms < shallow.ms * 2 + 30, `2,000,000 stray end tags cost the same under 255 open elements as under one (${deep.ms.toFixed(0)} ms vs ${shallow.ms.toFixed(0)} ms)`)
  let deepest = x
  for (let k = 0; k < 300 && kids(deepest)[0]; k++) deepest = kids(deepest)[0]
  eq(deepest.name, 'c', 'a stray end tag closes nothing: what follows is still inside the open elements')
  eq(kids(parseXml('<a><b><c></b><d/></a>')).map((k) => [k.name, kids(k).map((q) => q.name)]), [['b', ['c']], ['d', []]], 'an end tag closes the elements left open inside it, as before')
}

console.log('part names')
{
  for (const bad of ['../evil.xml', 'word/../../x', '/etc/passwd', 'C:/x', 'word\\..\\x', 'a/./b', 'a//b', 'a\0b']) ok(!safePartName(bad), `refused: ${JSON.stringify(bad)}`)
  for (const good of ['word/document.xml', '[Content_Types].xml', 'word/media/image 1.png', 'folder/']) ok(safePartName(good), `allowed: ${good}`)
  eq(resolvePart('word/document.xml', 'media/image1.png'), 'word/media/image1.png', 'a relationship target resolves against its part')
  eq(resolvePart('word/document.xml', '../customXml/item1.xml'), 'customXml/item1.xml', 'a target may climb inside the package')
  eq(resolvePart('word/document.xml', '/word/media/a.png'), 'word/media/a.png', 'an absolute target is from the package root')
  eq(resolvePart('word/document.xml', '../../../etc/passwd'), null, 'a target that climbs out of the package resolves to nothing')
  eq(resolvePart('word/document.xml', 'file:///etc/passwd'), null, 'a target with a scheme is not a part')
}

console.log('package bounds')
{
  await refused(openPackage(te.encode('not a zip at all, just some words that go on long enough')), 'not-zip', 'a file that is not a ZIP')
  await refused(openPackage(zip([{ name: 'word/document.xml', data: 'x', flags: 1 }])), 'encrypted', 'an encrypted entry')
  for (const name of ['../../evil.xml', '/abs.xml', 'word\\document.xml']) {
    await refused(openPackage(zip([{ name: '[Content_Types].xml', data: '<x/>' }, { name, data: '<x/>' }])), 'unsafe', `a traversal part name ${JSON.stringify(name)}`)
  }
  await refused(openPackage(zip([{ name: 'word/document.xml', data: '<a/>' }, { name: 'WORD/document.xml', data: '<b/>' }])), 'unsafe', 'two parts with one name')
  // a ratio bomb: 32 MB of zeros, stored in about 32 KB
  const zeros = new Uint8Array(32 * 1024 * 1024)
  const bomb = zip([{ name: '[Content_Types].xml', data: '<x/>' }, { name: 'word/document.xml', data: zeros, deflate: true }])
  ok(bomb.length < 100_000, `the bomb is small on disk (${bomb.length} bytes)`)
  await refused(openPackage(bomb), 'unsafe', 'an entry that inflates a thousandfold is refused before it is inflated')
  // one that LIES: declares 1 KB, inflates to 4 MB — stopped at the lie by readZip's cap
  const liar = zip([{ name: 'word/document.xml', data: new Uint8Array(4 * 1024 * 1024), deflate: true, declare: 1024 }])
  await refused(openPackage(liar), 'unsafe', 'an entry that inflates past its declared size is refused at the declared size')
  // too many entries
  await refused(openPackage(zip(Array.from({ length: PKG_LIMITS.entries + 1 }, (_, i) => ({ name: `p/${i}.xml`, data: '' })))), 'unsafe', `more than ${PKG_LIMITS.entries} entries`)
  // a directory that DECLARES more than the whole-package ceiling
  const fat = zip(Array.from({ length: 5 }, (_, i) => ({ name: `big${i}.bin`, data: new Uint8Array(1024 * 1024), declare: 60 * 1024 * 1024 })))
  let threw: unknown = null
  try { preflight(fat) } catch (e) { threw = e }
  ok(threw instanceof PkgError && threw.reason === 'too-large', 'entries that together declare 300 MB are refused before reading')
  await refused(openPackage(zip([{ name: 'a.bin', data: 'x', declare: PKG_LIMITS.entry + 1 }])), 'too-large', 'one entry that declares more than an import takes')
  // OVERLAPPING entries: many directory records, one deflate stream
  const mb = new Uint8Array(1024 * 1024)
  const overlap = zip([{ name: 'word/document.xml', data: mb, deflate: true }, ...Array.from({ length: 150 }, (_, i) => ({ name: `word/media/x${i}.bin`, data: '', shareWith: 0 }))])
  ok(overlap.length < 20_000, `the overlapping bomb is small on disk (${overlap.length} bytes)`)
  await refused(openPackage(overlap), 'unsafe', 'entries that share one stream of bytes are refused before any is inflated')
  // many SMALL entries, each under the per-entry ratio floor, a bomb together
  const swarm = zip(Array.from({ length: 200 }, (_, i) => ({ name: `p/${i}.xml`, data: mb, deflate: true })))
  ok(swarm.length < 1_000_000, `200 MB declared in a ${(swarm.length / 1024).toFixed(0)} KB file`)
  await refused(openPackage(swarm), 'unsafe', 'a package that inflates past the ratio as a whole is refused, though no entry does alone')
  const truncated = docx({ body: para('x') }).slice(0, 200)
  await refused(openPackage(truncated), 'not-zip', 'a truncated download (no central directory)')
}

console.log('docx: headings, title, quote, code')
{
  const d = readDocx(await openPackage(docx({
    title: 'Core title (loses to the Title paragraph)',
    body: [
      para('The real title', 'Titel'),
      para('One', 'berschrift1'),
      para('Two', 'berschrift2'),
      para('Four is three', 'Heading4'),
      para('Custom, based on heading 2', 'MyHeading'),
      para('By outline level', '', '<w:outlineLvl w:val="0"/>'),
      para('Loop styles end', 'LoopA'),
      para('Said by someone', 'Zitat'),
      para('let a = 1', 'Code'),
      para('let b = 2', 'Code'),
      `<w:p>${run('Plain ')}${run('then', '<w:rStyle w:val="Strong"/>')}</w:p>`,
      `<w:p>${run('all mono', '<w:rFonts w:ascii="Menlo"/>')}</w:p>`,
    ].join(''),
  })))
  eq(d.title, 'The real title', 'a Title paragraph that opens the document is the page title')
  eq(bodyHtml(d), [
    '<h1>One</h1><h2>Two</h2><h3>Four is three</h3><h2>Custom, based on heading 2</h2><h1>By outline level</h1>',
    '<p>Loop styles end</p><blockquote>Said by someone</blockquote><pre>let a = 1\nlet b = 2</pre>',
    '<p>Plain <strong>then</strong></p><pre>all mono</pre>',
  ].join(''), 'headings by style NAME through localised ids and basedOn, outline level, a quote, code lines as one block — and a heading\'s own bold not carried as a mark')
  ok(allowed(d.body), 'every tag and attribute is on the allowlist')
  const noTitle = readDocx(await openPackage(docx({ title: 'From the properties', body: para('Body') })))
  eq(noTitle.title, 'From the properties', 'without a Title paragraph, the core properties title')
}

console.log('docx: lists from numbering.xml')
{
  const numbering = [
    '<w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="2"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>',
    '<w:abstractNum w:abstractNumId="11"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>',
    '<w:abstractNum w:abstractNumId="12"><w:lvl w:ilvl="0"><w:numFmt w:val="none"/></w:lvl></w:abstractNum>',
    '<w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>',
    '<w:num w:numId="2"><w:abstractNumId w:val="11"/></w:num>',
    '<w:num w:numId="3"><w:abstractNumId w:val="12"/></w:num>',
  ].join('')
  const d = readDocx(await openPackage(docx({
    numbering,
    body: [
      item('a', 1), item('a.1', 1, 1), item('a.1.x', 1, 2), item('a.2', 1, 1), item('b', 1),
      para('between'),
      item('one', 2), item('two', 2),
      item('not a list: no marker', 3),
      item('numId 0 is no list', 0),
    ].join(''),
  })))
  eq(bodyHtml(d), [
    '<ul><li>a<ol><li>a.1<ul><li>a.1.x</li></ul></li><li>a.2</li></ol></li><li>b</li></ul>',
    '<p>between</p><ol><li>one</li><li>two</li></ol><p>not a list: no marker</p><p>numId 0 is no list</p>',
  ].join(''), 'nesting by ilvl, bullet or number per LEVEL, a list restarted by a paragraph, a marker-less level and numId 0 as paragraphs')
}

console.log('docx: runs, links, fields')
{
  const rels = [
    `<Relationship Id="rWeb" Type="${REL}/hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/>`,
    `<Relationship Id="rMail" Type="${REL}/hyperlink" Target="mailto:x@example.com" TargetMode="External"/>`,
    `<Relationship Id="rJs" Type="${REL}/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>`,
    `<Relationship Id="rData" Type="${REL}/hyperlink" Target="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;" TargetMode="External"/>`,
    `<Relationship Id="rCtl" Type="${REL}/hyperlink" Target="https://ex&#x0a;ample.com" TargetMode="External"/>`,
  ].join('')
  const d = readDocx(await openPackage(docx({
    rels,
    body: [
      `<w:p>${run('B', '<w:b/>')}${run('I', '<w:i/>')}${run('U', '<w:u w:val="single"/>')}${run('S', '<w:strike/>')}${run('2', '<w:vertAlign w:val="superscript"/>')}${run('H', '<w:highlight w:val="yellow"/>')}${run('C', '<w:rStyle w:val="CodeChar"/>')}${run('notbold', '<w:b w:val="0"/>')}${run('hidden', '<w:vanish/>')}${run('nounderline', '<w:u w:val="none"/>')}</w:p>`,
      `<w:p><w:hyperlink r:id="rWeb">${run('web')}</w:hyperlink> <w:hyperlink r:id="rMail">${run('mail')}</w:hyperlink> <w:hyperlink r:id="rJs">${run('js')}</w:hyperlink> <w:hyperlink r:id="rData">${run('data')}</w:hyperlink> <w:hyperlink r:id="rCtl">${run('ctl')}</w:hyperlink> <w:hyperlink w:anchor="_Toc1">${run('anchor')}</w:hyperlink></w:p>`,
      `<w:p><w:fldSimple w:instr=' HYPERLINK "https://simple.example/" '>${run('simple')}</w:fldSimple></w:p>`,
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://complex.example/" \\o "tip"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run('complex')}<w:r><w:fldChar w:fldCharType="end"/></w:r>${run(' after')}</w:p>`,
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "javascript:alert(1)"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run('jsfield')}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>${run('no result')}</w:p>`,
      `<w:p>${run('line')}<w:r><w:br/></w:r>${run('break')}<w:r><w:tab/></w:r>${run('tab')}<w:del><w:r><w:delText>deleted</w:delText></w:r></w:del><w:ins>${run(' inserted')}</w:ins></w:p>`,
    ].join(''),
  })))
  const out = bodyHtml(d)
  eq(out.split('</p>')[0] + '</p>', '<p><strong>B</strong><em>I</em><u>U</u><s>S</s><sup>2</sup><mark>H</mark><code>C</code>notbold' + 'nounderline</p>',
    'bold, italic, underline, strike, superscript, highlight, a monospace character style as code; w:val="0" and "none" turn a mark off; hidden text is dropped')
  ok(out.includes('<a href="https://example.com/a?b=1&c=2">web</a>'), 'an external http link through the relationships')
  ok(out.includes('<a href="mailto:x@example.com">mail</a>'), 'a mailto link')
  ok(!/javascript:|data:text/i.test(out) && out.includes('js') && out.includes('data'), 'a javascript: or data: target is no link — its words are kept')
  ok(!out.includes('\n') && out.includes('ctl'), 'a target with a control character is no link')
  ok(out.includes('anchor') && !out.includes('_Toc1'), 'an internal bookmark link keeps its words and no href')
  ok(out.includes('<a href="https://simple.example/">simple</a>'), 'a simple HYPERLINK field')
  ok(out.includes('<a href="https://complex.example/">complex</a> after'), 'a complex HYPERLINK field: its result linked, its instruction text not shown, text after it not linked')
  ok(out.includes('<p>jsfield</p>'), 'a javascript: HYPERLINK field is no link')
  ok(out.includes('<p>no result</p>') && !out.includes('PAGE'), 'a field with no result shows nothing of its instruction')
  ok(out.includes('<p>line<br>break tab inserted</p>'), 'a line break, a tab, a deletion dropped and an insertion kept')
}

console.log('docx: tables, pictures, page breaks, footnotes, comments')
{
  const rels = [
    `<Relationship Id="rImg" Type="${REL}/image" Target="media/image1.png"/>`,
    `<Relationship Id="rEmf" Type="${REL}/image" Target="media/image2.emf"/>`,
    `<Relationship Id="rOut" Type="${REL}/image" Target="../../../../etc/passwd"/>`,
    `<Relationship Id="rWebImg" Type="${REL}/image" Target="https://tracker.example/pixel.png" TargetMode="External"/>`,
    `<Relationship Id="rJsImg" Type="${REL}/image" Target="javascript:alert(1)" TargetMode="External"/>`,
  ].join('')
  const drawing = (attr: string, descr = '') => `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="${descr}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip ${attr}/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  const cell = (text: string, tcPr = '') => `<w:tc>${tcPr ? `<w:tcPr>${tcPr}</w:tcPr>` : ''}${para(text)}</w:tc>`
  const d = readDocx(await openPackage(docx({
    rels,
    media: { 'image1.png': PNG, 'image2.emf': new Uint8Array([1, 2, 3]) },
    body: [
      `<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell('Name')}${cell('Qty')}${cell('Note')}</w:tr>`,
      `<w:tr>${cell('Wide', '<w:gridSpan w:val="2"/>')}${cell('x', '<w:vMerge w:val="restart"/>')}</w:tr>`,
      `<w:tr>${cell('a')}${cell('1')}${cell('', '<w:vMerge/>')}</w:tr>`,
      `<w:tr><w:tc><w:p>${run('pic in cell')}${drawing('r:embed="rImg"')}</w:p></w:tc>${cell('2')}${cell('3')}</w:tr></w:tbl>`,
      `<w:p>${run('Picture: ')}${drawing('r:embed="rImg"', 'A chart of sales')}</w:p>`,
      `<w:p>${drawing('r:embed="rEmf"')}</w:p>`,
      `<w:p>${run('escape:')}${drawing('r:embed="rOut"')}</w:p>`,
      `<w:p>${drawing('r:link="rWebImg"', 'remote')}</w:p>`,
      `<w:p>${drawing('r:link="rJsImg"', 'evil')}</w:p>`,
      `<w:p>${run('before')}<w:r><w:br w:type="page"/></w:r>${run('after')}</w:p>`,
      para('New page', '', '<w:pageBreakBefore/>'),
      `<w:p>${run('Claim')}<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="2"/></w:r>${run(' and more')}<w:commentReference w:id="0"/></w:p>`,
    ].join(''),
    footnotes: '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r>' + run(' The source, ') + run('bold', '<w:b/>') + '</w:p></w:footnote><w:footnote w:id="3"><w:p>' + run('never referenced') + '</w:p></w:footnote>',
    comments: '<w:comment w:id="0"><w:p>' + run('a reviewer said') + '</w:p></w:comment><w:comment w:id="1"><w:p>' + run('another') + '</w:p></w:comment>',
  })))
  const out = bodyHtml(d)
  ok(out.startsWith('<table><thead><tr><th><p>Name</p></th><th><p>Qty</p></th><th><p>Note</p></th></tr></thead><tbody><tr><td colspan="2"><p>Wide</p></td><td><p>x</p></td></tr><tr><td><p>a</p></td><td><p>1</p></td><td></td></tr><tr><td><p>pic in cell</p></td><td><p>2</p></td><td><p>3</p></td></tr></tbody></table>'),
    `a table: its header row, a span, a merged cell left empty, a picture lifted out of its cell\n        ${out.slice(0, 400)}`)
  ok(out.includes(`</table><p><img src="${MEDIA}0"></p>`), 'the picture from the cell follows the table')
  ok(out.includes(`<p>Picture: <img src="${MEDIA}0" alt="A chart of sales"></p>`), 'an embedded picture is a placeholder with its alt text, and one part is one placeholder')
  eq(d.media.map((m) => [m.name, m.mime ?? null, m.data.length]), [['word/media/image1.png', 'image/png', PNG.length], ['word/media/image2.emf', null, 3]],
    'the pictures carry their bytes; an EMF has no type a browser shows')
  ok(out.includes('<p>escape:</p>'), 'a picture relationship that points out of the package is nothing')
  ok(out.includes('<p><a href="https://tracker.example/pixel.png">remote</a></p>') && d.stats.remoteImages === 1, 'a LINKED web picture is a link to it, never an image')
  ok(!out.includes('javascript') && !out.includes('evil'), 'a javascript: picture link is nothing')
  ok(out.includes('<p>before</p><hr><p>after</p><hr><p>New page</p>'), 'a page break inside a paragraph splits it around a divider; page-break-before is a divider')
  ok(out.includes('<p>Claim[^1] and more</p>'), 'a footnote reference is the text [^1], not superscripted')
  eq(d.notes.map((n) => [n.label, html(n.body)]), [['1', '<div><p> The source, <strong>bold</strong></p></div>']], 'the note body, its own reference mark dropped; an unreferenced note not taken')
  eq([d.stats.tables, d.stats.pageBreaks, d.stats.comments, d.stats.footnotes], [1, 2, 2, 1], 'counted: one table, two page breaks, two comments left out, one footnote')
  ok(!out.includes('reviewer'), 'a comment\'s text is not imported')
  ok(allowed(d.body), 'every tag and attribute is on the allowlist')
}

console.log('docx: charts, equations, text boxes')
{
  const d = readDocx(await openPackage(docx({
    body: [
      `<w:p>${run('Chart:')}<w:r><w:drawing><wp:inline><wp:docPr id="2" name="Chart 1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
      `<w:p>${run('E = ')}<m:oMath xmlns:m="m"><m:r><m:t>mc2</m:t></m:r></m:oMath></w:p>`,
      `<w:p>${run('Anchor')}<w:r><w:drawing><wp:anchor><wp:docPr id="3" name="Text Box 1"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp xmlns:wps="x"><wps:txbx><w:txbxContent>${para('Inside the box')}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`,
    ].join(''),
  })))
  eq(bodyHtml(d), '<p>Chart:</p><p>E = </p><p>Anchor</p><p>Inside the box</p>', 'a chart and an equation are left out (counted), a text box\'s words follow its paragraph')
  eq([d.stats.charts, d.stats.equations], [1, 1], 'counted for the report')
}

console.log('docx: captions')
{
  const styles = STYLES + '<w:style w:type="paragraph" w:styleId="Beschriftung"><w:name w:val="caption"/></w:style><w:style w:type="paragraph" w:styleId="ImageCaption"><w:name w:val="Image Caption"/></w:style>'
  const pic = `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="alt"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  const d = readDocx(await openPackage(docx({
    styles,
    rels: `<Relationship Id="rImg" Type="${REL}/image" Target="media/image1.png"/>`,
    media: { 'image1.png': PNG },
    body: [pic, `<w:p><w:pPr><w:pStyle w:val="Beschriftung"/></w:pPr>${run('Figure 1: ')}${run('sales', '<w:i/>')}</w:p>`, para('Body'), para('Table 1: a caption with no picture above it', 'Beschriftung'), pic, para('Pandoc caption', 'ImageCaption')].join(''),
  })))
  eq(bodyHtml(d), `<figure><img src="${MEDIA}0" alt="alt"><figcaption>Figure 1: <em>sales</em></figcaption></figure><p>Body</p><p>Table 1: a caption with no picture above it</p><figure><img src="${MEDIA}0" alt="alt"><figcaption>Pandoc caption</figcaption></figure>`,
    'a Caption paragraph (by style NAME) right after a picture is its caption, marks kept; one anywhere else is a paragraph; pandoc\'s Image Caption too')
  ok(allowed(d.body), 'figure and figcaption are on the allowlist')
}

await refused(async () => readDocx(await openPackage(zip([{ name: 'hello.txt', data: 'hi' }]))), 'not-document', 'a ZIP with no Word document in it')
await refused(async () => readDocx(await openPackage(docx({ body: '' , extra: [] }).slice(0)).then((p) => { p.set('word/document.xml', te.encode('<!DOCTYPE x [<!ENTITY a "aaaaaaaa">]><w:document/>')); return p })), 'unsafe', 'a document.xml carrying a DOCTYPE')

console.log('odt')
{
  const ns = 'xmlns:office="o" xmlns:text="t" xmlns:style="s" xmlns:fo="f" xmlns:table="tb" xmlns:draw="d" xmlns:xlink="x" xmlns:svg="v" xmlns:dc="http://purl.org/dc/elements/1.1/"'
  const content = `<?xml version="1.0"?><office:document-content ${ns}>
    <office:font-face-decls><style:font-face style:name="Liberation Mono" svg:font-family="'Liberation Mono'" style:font-pitch="fixed"/></office:font-face-decls>
    <office:automatic-styles>
      <style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
      <style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic" style:text-underline-style="solid"/></style:style>
      <style:style style:name="T3" style:family="text"><style:text-properties style:font-name="Liberation Mono"/></style:style>
      <style:style style:name="T4" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>
      <style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style>
      <style:style style:name="P2" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-weight="bold"/></style:style>
      <style:style style:name="P3" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties style:font-name="Liberation Mono"/></style:style>
      <text:list-style style:name="L1"><text:list-level-style-bullet text:level="1"/><text:list-level-style-number text:level="2"/></text:list-style>
    </office:automatic-styles>
    <office:body><office:text>
      <text:sequence-decls/>
      <text:p text:style-name="Title">ODT title</text:p>
      <text:h text:outline-level="1">Heading one</text:h>
      <text:h text:outline-level="4">Deep</text:h>
      <text:p>Plain <text:span text:style-name="T1">bold</text:span> <text:span text:style-name="T2">iu</text:span> <text:span text:style-name="T3">code</text:span> x<text:span text:style-name="T4">2</text:span><text:s text:c="3"/>gap<text:tab/>t<text:line-break/>next <text:a xlink:href="https://example.org/">link</text:a> <text:a xlink:href="javascript:alert(1)">bad</text:a><office:annotation><text:p>a comment</text:p></office:annotation></text:p>
      <text:p text:style-name="P2">Whole paragraph bold by direct formatting</text:p>
      <text:list text:style-name="L1"><text:list-item><text:p>b1</text:p><text:list><text:list-item><text:p>n1</text:p></text:list-item><text:list-item><text:p>n2</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>b2</text:p></text:list-item></text:list>
      <table:table><table:table-header-rows><table:table-row><table:table-cell><text:p>H1</text:p></table:table-cell><table:table-cell><text:p>H2</text:p></table:table-cell></table:table-row></table:table-header-rows><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>span</text:p></table:table-cell><table:covered-table-cell/></table:table-row></table:table>
      <text:p text:style-name="P1">After a page break<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>The note</text:p></text:note-body></text:note></text:p>
      <text:p><draw:frame draw:name="Image1"><draw:image xlink:href="Pictures/pic.png"/><svg:desc>Alt words</svg:desc></draw:frame></text:p>
      <text:p><draw:frame><draw:image xlink:href="https://example.org/remote.png"/></draw:frame></text:p>
      <text:p><draw:frame><draw:image xlink:href="../../outside.png"/></draw:frame>end</text:p>
      <text:p text:style-name="Preformatted_20_Text">pre line</text:p>
      <text:p text:style-name="Quotations">quoted</text:p>
      <text:p text:style-name="FigureWithCaption"><draw:frame><draw:image xlink:href="Pictures/pic.png"/></draw:frame></text:p>
      <text:p text:style-name="FigureCaption">A pandoc caption</text:p>
      <text:p text:style-name="Caption">A caption under no picture</text:p>
      <text:p text:style-name="P3">npm run build</text:p>
    </office:text></office:body></office:document-content>`
  const styles = `<?xml version="1.0"?><office:document-styles ${ns}><office:styles>
      <style:style style:name="Standard" style:family="paragraph"/>
      <style:style style:name="Title" style:family="paragraph" style:display-name="Title"><style:text-properties fo:font-weight="bold"/></style:style>
      <style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph"/>
      <style:style style:name="Quotations" style:family="paragraph"/>
    </office:styles></office:document-styles>`
  const parts = await openPackage(zip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' },
    { name: 'content.xml', data: content },
    { name: 'styles.xml', data: styles },
    { name: 'meta.xml', data: `<office:document-meta ${ns}><office:meta><dc:title>Meta title</dc:title></office:meta></office:document-meta>` },
    { name: 'Pictures/pic.png', data: PNG },
  ]))
  eq(packageKind(parts), 'odt', 'recognised as OpenDocument text')
  const d = readOdt(parts)
  eq(d.title, 'ODT title', 'a Title paragraph opening the document is the title')
  const out = bodyHtml(d)
  ok(out.startsWith('<h1>Heading one</h1><h3>Deep</h3>'), `headings by outline level\n        ${out.slice(0, 200)}`)
  ok(out.includes('<p>Plain <strong>bold</strong> <em><u>iu</u></em> <code>code</code> x<sup>2</sup>   gap t<br>next <a href="https://example.org/">link</a> bad</p>'), `spans by automatic style, spaces, tab, line break, a link, a javascript: link as words, an annotation left out\n        ${out}`)
  ok(out.includes('<p><strong>Whole paragraph bold by direct formatting</strong></p>'), 'an automatic paragraph style\'s bold is the author\'s formatting')
  ok(out.includes('<ul><li>b1<ol><li>n1</li><li>n2</li></ol></li><li>b2</li></ul>'), 'nested lists, bullet or number per level from the list style')
  ok(out.includes('<table><thead><tr><th><p>H1</p></th><th><p>H2</p></th></tr></thead><tbody><tr><td colspan="2"><p>span</p></td></tr></tbody></table>'), 'a table with header rows, a span, the covered cell not repeated')
  ok(out.includes('<hr><p>After a page break[^1]</p>'), 'a page break before, and a footnote reference')
  eq(d.notes.map((n) => [n.label, html(n.body)]), [['1', '<div><p>The note</p></div>']], 'the footnote body')
  ok(out.includes(`<p><img src="${MEDIA}0" alt="Alt words"></p>`) && d.media[0]?.name === 'Pictures/pic.png', 'an embedded picture and its description')
  ok(out.includes('<p><a href="https://example.org/remote.png">https://example.org/remote.png</a></p>'), 'a web picture is a link')
  ok(out.includes('<p>end</p>'), 'a picture path out of the package is nothing')
  ok(out.includes('<pre>pre line</pre><blockquote>quoted</blockquote>'), 'preformatted and quotation styles')
  ok(out.includes(`<figure><img src="${MEDIA}0"><figcaption>A pandoc caption</figcaption></figure><p>A caption under no picture</p>`), `a caption paragraph after a picture is its caption; one under no picture a paragraph\n        ${out.slice(-300)}`)
  ok(out.endsWith('<pre>npm run build</pre>'), 'a paragraph set entirely in a monospace face is code, as in a .docx')
  eq(d.stats.comments, 1, 'the annotation is counted, not imported')
  ok(allowed(d.body), 'every tag and attribute is on the allowlist')
  await refused(async () => readOdt(await openPackage(zip([{ name: 'mimetype', data: 'application/vnd.oasis.opendocument.spreadsheet' }, { name: 'content.xml', data: '<x/>' }]))), 'not-document', 'an OpenDocument spreadsheet is not a text document')
}

console.log('package kinds')
{
  eq(packageKind(await openPackage(zip([{ name: 'Report.html', data: '<p>x</p>' }, { name: 'images/image1.png', data: PNG }]))), 'html', 'a Google Docs "web page, zipped" download')
  eq(packageKind(await openPackage(zip([{ name: 'Notes/a.md', data: '# a' }, { name: 'Notes/b.html', data: '' }]))), 'notes', 'a zip of notes is not a document')
  eq(packageKind(await openPackage(docx({ body: para('x') }))), 'docx', 'a .docx')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
