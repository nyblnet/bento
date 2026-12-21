// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Importing Word, web-page and Google Docs files, in Chromium, on the BUILT
// single-file shell.
//
//   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-spaces-word-import-browser.mjs
//
// The packages are generated HERE (a store-and-deflate ZIP writer, a real
// PNG) and dropped on the window as a real `drop` carrying a DataTransfer of
// Files — the gesture a person makes. Then the document model is read back:
//
//  - a .docx becomes ONE page titled by its Title paragraph, with headings,
//    a nested list from numbering.xml, marks, a link, a table with its header
//    row, a quote, a code block, a divider for the page break, a footnote
//    (`[^1]` in the text, its words in doc.footnotes) and its picture stored
//    in the file (an `asset:` the pool holds as a data: PNG); a comment is
//    left out and the report says so;
//  - the whole import is ONE ⌘Z: the page, its footnote and nothing else
//    gone in one step, the space byte-identical to before;
//  - a hostile web page runs nothing, fetches nothing (every request is
//    recorded and none is made), keeps no handler, no script and no
//    `javascript:`, and its web picture arrives as a link;
//  - a Google Docs "web page, zipped" download: class-styled bold, its
//    sibling-list nesting, its redirect links unwrapped, its footnote and
//    comment, and its picture out of images/ embedded;
//  - LibreOffice's and pandoc's html (a `<font face>` monospace run, a list
//    level written as a list inside a list, two footnote dialects, a page
//    footer) and a picture dropped beside the page; an .odt;
//  - a decompression bomb and a traversal-named package are refused by name
//    in the report, and add nothing;
//  - FORMAT ADDITIVITY: every block an import makes is a type and every field
//    one the format already has, so an older build reads it as it reads any
//    paste;
//  - the Import dialog offers documents, and the Save menu row is "Import…".
//
// Never skips: without Chrome this fails.
import assert from 'node:assert/strict'
import { deflateRawSync, deflateSync, crc32 } from 'node:zlib'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shell = join(root, 'spaces/dist-single/Bento_Spaces.bento.html')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failed = 0
const row = (good, msg, detail = '') => {
  checks++
  if (good) console.log(`  ok    ${msg}`)
  else { failed++; console.log(`  FAIL  ${msg}${detail ? `\n        ${detail}` : ''}`) }
}
const ok = (cond, msg, detail) => row(!!cond, msg, detail)
const eq = (a, b, msg) => {
  let same = true
  try { assert.deepEqual(a, b) } catch { same = false }
  row(same, msg, same ? '' : `got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`)
}
const section = async (name, fn) => {
  console.log(`\n${name}`)
  try { await fn() } catch (e) { row(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) }
}

// ---- packages, built here ----------------------------------------------------

const te = new TextEncoder()
function zip(entries) {
  const chunks = []
  const cd = []
  let off = 0
  for (const e of entries) {
    const raw = typeof e.data === 'string' ? te.encode(e.data) : e.data
    const body = e.deflate ? new Uint8Array(deflateRawSync(raw)) : raw
    const name = te.encode(e.name)
    const crc = crc32(raw)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, e.deflate ? 8 : 0, true)
    lh.setUint32(14, crc, true); lh.setUint32(18, body.length, true); lh.setUint32(22, e.declare ?? raw.length, true); lh.setUint16(26, name.length, true)
    chunks.push(new Uint8Array(lh.buffer), name, body)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(10, e.deflate ? 8 : 0, true)
    ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true); ch.setUint32(24, e.declare ?? raw.length, true)
    ch.setUint16(28, name.length, true); ch.setUint32(42, off, true)
    cd.push(new Uint8Array(ch.buffer), name)
    off += 30 + name.length + body.length
  }
  const cdSize = cd.reduce((n, c) => n + c.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true)
  return Buffer.concat([...chunks, ...cd, new Uint8Array(end.buffer)])
}

/** A real PNG, `w`×`h`, one colour. */
function png(w, h, rgb) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const rows = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set(rgb, y * (w * 3 + 1) + 1 + x * 3)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const run = (text, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const para = (text, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${run(text)}</w:p>`
const item = (text, numId, ilvl) => `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>${run(text)}</w:p>`
const cell = (text) => `<w:tc>${para(text)}</w:tc>`

function docx() {
  const body = [
    para('Quarterly report', 'Title'),
    para('Summary', 'Heading1'),
    `<w:p>${run('Revenue was ')}${run('up', '<w:b/>')}${run(' and ')}${run('costs', '<w:i/>')}${run(' were flat')}<w:r><w:footnoteReference w:id="1"/></w:r>${run('.')}<w:commentReference w:id="0"/></w:p>`,
    `<w:p>${run('See ')}<w:hyperlink r:id="rWeb">${run('the dashboard')}</w:hyperlink>${run(' or ')}<w:hyperlink r:id="rJs">${run('this')}</w:hyperlink></w:p>`,
    para('Details', 'Heading2'),
    item('North', 1, 0), item('Cities', 1, 1), item('South', 1, 0),
    item('First step', 2, 0), item('Second step', 2, 0),
    `<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell('Region')}${cell('Sales')}</w:tr><w:tr>${cell('North')}${cell('12')}</w:tr></w:tbl>`,
    para('Numbers are not destiny.', 'Quote'),
    para('total = a + b', 'Code'),
    `<w:p>${run('Chart below')}<w:r><w:br w:type="page"/></w:r>${run('Next page')}</w:p>`,
    `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="A red square"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
  ].join('')
  const styles = [
    ['Title', 'Title'], ['Heading1', 'heading 1'], ['Heading2', 'heading 2'], ['Quote', 'Quote'], ['Code', 'HTML Preformatted'], ['ListParagraph', 'List Paragraph'],
  ].map(([id, name]) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/></w:style>`).join('')
  const numbering = '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>'
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: '_rels/.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>` },
    { name: 'word/document.xml', data: `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`, deflate: true },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rS" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rN" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rF" Type="${REL}/footnotes" Target="footnotes.xml"/><Relationship Id="rC" Type="${REL}/comments" Target="comments.xml"/><Relationship Id="rWeb" Type="${REL}/hyperlink" Target="https://example.com/dash" TargetMode="External"/><Relationship Id="rJs" Type="${REL}/hyperlink" Target="javascript:alert(1)" TargetMode="External"/><Relationship Id="rImg" Type="${REL}/image" Target="media/image1.png"/></Relationships>` },
    { name: 'word/styles.xml', data: `<w:styles ${W}>${styles}</w:styles>` },
    { name: 'word/numbering.xml', data: `<w:numbering ${W}>${numbering}</w:numbering>` },
    { name: 'word/footnotes.xml', data: `<w:footnotes ${W}><w:footnote w:id="1"><w:p><w:r><w:footnoteRef/></w:r>${run(' Audited figures.')}</w:p></w:footnote></w:footnotes>` },
    { name: 'word/comments.xml', data: `<w:comments ${W}><w:comment w:id="0"><w:p>${run('check this')}</w:p></w:comment></w:comments>` },
    { name: 'word/media/image1.png', data: png(40, 30, [220, 30, 30]) },
  ])
}

const HOSTILE_HTML = `<!doctype html><html><head><title>Field notes</title>
<script>window.__pwned = 'script'</script><style>body{background:url(https://tracker.example/bg.png)}</style>
<link rel="stylesheet" href="https://tracker.example/x.css"><meta http-equiv="refresh" content="0;url=https://tracker.example/"></head>
<body onload="window.__pwned='onload'"><h2>Observations</h2>
<p>A <b>bold</b> claim and <a href="javascript:window.__pwned='href'">a trap</a> and <a href="https://example.org/ok">a link</a>.</p>
<img src="https://tracker.example/pixel.png" alt="Remote chart" onerror="window.__pwned='onerror'">
<img src="x" onerror="window.__pwned='onerror2'">
<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>
<iframe src="https://tracker.example/frame"></iframe><object data="https://tracker.example/o"></object>
<svg onload="window.__pwned='svg'"><script>window.__pwned='svgscript'</script></svg>
<p style="background:url(https://tracker.example/p.png)">styled</p>
<table><tr><th>K</th><th>V</th></tr><tr><td>a</td><td>1</td></tr></table>
</body></html>`

const GDOCS_HTML = `<html><head><meta content="text/html; charset=UTF-8" http-equiv="content-type"><style type="text/css">ol{margin:0;padding:0}.c3{font-weight:700}.c4{font-style:italic}.c7{font-family:"Courier New";font-weight:400}.c1{color:#000000;font-weight:400;text-decoration:none;vertical-align:baseline;font-size:11pt;font-family:"Arial";font-style:normal}ul.lst-kix_abc-0{list-style-type:none}.lst-kix_abc-1 > li:before{content:"-"}</style><title>Team plan</title></head>
<body class="c9 doc-content"><p class="c2 title" id="h.t"><span class="c1">Team plan</span></p>
<p class="c2"><span class="c1">We ship </span><span class="c3">on Friday</span><span class="c1">, </span><span class="c4">probably</span><span class="c1"> — see </span><span class="c7">deploy.sh</span><sup><a href="#ftnt1" id="ftnt_ref1">[1]</a></sup><span class="c1">.</span><sup><a href="#cmnt1" id="cmnt_ref1">[a]</a></sup></p>
<p class="c2"><a class="c5" href="https://www.google.com/url?q=https://example.com/roadmap&amp;sa=D&amp;source=editors&amp;ust=1&amp;usg=x">Roadmap</a></p>
<ul class="c8 lst-kix_abc-0 start"><li class="c2 li-bullet-0"><span class="c1">Design</span></li></ul>
<ul class="c8 lst-kix_abc-1 start"><li class="c2 li-bullet-0"><span class="c1">Mockups</span></li></ul>
<ul class="c8 lst-kix_abc-0"><li class="c2 li-bullet-0"><span class="c1">Build</span></li></ul>
<p class="c2"><span style="overflow: hidden; display: inline-block; width: 40px; height: 30px;"><img alt="" src="images/image1.png" style="width: 40px; height: 30px;" title=""></span></p>
<hr class="c6"><div><p class="c2"><a href="#ftnt_ref1" id="ftnt1">[1]</a><span class="c1">&nbsp;Weather permitting.</span></p></div>
<div class="c10"><p class="c2"><a href="#cmnt_ref1" id="cmnt1">[a]</a><span class="c1">Are we sure?</span></p></div>
</body></html>`

// LibreOffice's html export, and pandoc's footnotes: other dialects of the same
const LO_HTML = `<html><head><title>Minutes</title></head><body lang="en-US">
<p align="center"><font face="Arial, sans-serif"><font size="6"><b>Minutes</b></font></font></p>
<p>Run <font face="Courier New, monospace">make all</font> first.<a class="sdfootnoteanc" name="sdfootnote1anc" href="#sdfootnote1sym"><sup>1</sup></a> And then<a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>2</sup></a>.</p>
<ul><li><p>Agenda</p></li></ul><ul><ul><li><p>Budget</p></li></ul></ul><ul><li><p>Close</p></li></ul>
<p><img src="pic.png" name="img1" width="40" height="30"></p>
<div id="sdfootnote1"><p class="sdfootnote"><a class="sdfootnotesym" name="sdfootnote1sym" href="#sdfootnote1anc">1</a>From the build notes.</p></div>
<section id="footnotes" class="footnotes" role="doc-endnotes"><hr><ol><li id="fn1"><p>A pandoc note.<a href="#fnref1" class="footnote-back" role="doc-backlink">↩︎</a></p></li></ol></section>
<div title="footer"><p align="center"><sdfield type=PAGE>1</sdfield></p></div>
</body></html>`

function odt() {
  const ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"'
  return zip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' },
    { name: 'content.xml', deflate: true, data: `<?xml version="1.0"?><office:document-content ${ns}><office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style><text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style></office:automatic-styles><office:body><office:text><text:p text:style-name="Title">Open letter</text:p><text:h text:outline-level="2">Points</text:h><text:p>We <text:span text:style-name="T1">agree</text:span>.</text:p><text:list text:style-name="L1"><text:list-item><text:p>One</text:p></text:list-item><text:list-item><text:p>Two</text:p></text:list-item></text:list><text:p><draw:frame><draw:image xlink:href="Pictures/p.png"/></draw:frame></text:p></office:text></office:body></office:document-content>` },
    { name: 'Pictures/p.png', data: png(20, 20, [0, 160, 0]) },
  ])
}

// ---- the browser ------------------------------------------------------------------

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const requests = []
  await context.route(/^https?:/, (route) => { requests.push(route.request().url()); return route.abort() })
  const errors = []
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.dismiss())
  page.setDefaultTimeout(8000)
  await page.goto(pathToFileURL(shell).href)
  await page.waitForFunction(() => window.bento?.doc)
  await page.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.pages = [{ id: 'pg1', title: 'Home', blocks: [{ id: 'b1', type: 'p', html: 'Start' }] }]
    d.home = 'pg1'
    delete d.footnotes
    window.bento.loadDoc(JSON.stringify(d))
  })
  await page.waitForTimeout(300)

  /** Drop files on the window, as a person does: a real `drop` with Files. */
  const drop = async (files) => {
    await page.evaluate((fs) => {
      const dt = new DataTransfer()
      for (const f of fs) {
        const bin = atob(f.b64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        dt.items.add(new File([bytes], f.name, { type: f.type ?? '' }))
      }
      const target = document.querySelector('.sp-page') ?? document.querySelector('.sp-app')
      target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, files.map((f) => ({ name: f.name, type: f.type, b64: Buffer.from(f.data).toString('base64') })))
  }
  const report = () => page.locator('[role=dialog]').filter({ visible: true }).last()
  const closeReport = async () => {
    await report().getByRole('button', { name: 'Close' }).click()
    await page.waitForTimeout(150)
  }
  const snapshot = () => page.evaluate(() => JSON.stringify({ pages: window.bento.doc.pages, footnotes: window.bento.doc.footnotes ?? null }))
  /** The page an import just made, with parents as indices. */
  const pageNamed = (title) => page.evaluate((t) => {
    const p = window.bento.doc.pages.find((x) => x.title === t)
    if (!p) return null
    return { id: p.id, parent: p.parent, blocks: p.blocks.map((b) => ({ ...b, id: undefined, parent: b.parent ? p.blocks.findIndex((x) => x.id === b.parent) : undefined })) }
  }, title)
  const KNOWN_FIELDS = new Set(['id', 'type', 'html', 'parent', 'done', 'lang', 'src', 'alt', 'w', 'h', 'original', 'rows', 'cols', 'colAlign', 'header', 'caption', 'tone', 'open'])
  const PASTE_TYPES = new Set(['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'quote', 'code', 'divider', 'table', 'image', 'callout', 'toggle'])
  const additive = (blocks) => blocks.every((b) => PASTE_TYPES.has(b.type) && Object.keys(b).every((k) => KNOWN_FIELDS.has(k) || b[k] === undefined))

  await section('a .docx dropped on the window: one page, one ⌘Z', async () => {
    const before = await snapshot()
    await drop([{ name: 'Q3 report.docx', data: docx() }])
    await report().waitFor()
    const pg = await pageNamed('Quarterly report')
    ok(pg, 'a page titled by the document\'s Title paragraph (not the file name)')
    if (!pg) return
    const bl = pg.blocks
    // the app's own link attributes (rel, target) are the sanitizer's, not the file's
    const plainLinks = (h) => (h ?? '').replace(/ rel="noopener noreferrer" target="_blank"/g, '')
    eq(bl.map((b) => [b.type, b.type === 'table' || b.type === 'image' ? '' : plainLinks(b.html), b.parent ?? null]), [
      ['h1', 'Summary', null],
      ['p', 'Revenue was <strong>up</strong> and <em>costs</em> were flat[^1].', null],
      ['p', 'See <a href="https://example.com/dash">the dashboard</a> or this', null],
      ['h2', 'Details', null],
      ['bullet', 'North', null], ['bullet', 'Cities', 4], ['bullet', 'South', null],
      ['number', 'First step', null], ['number', 'Second step', null],
      ['table', '', null],
      ['quote', 'Numbers are not destiny.', null],
      ['code', 'total = a + b', null],
      ['p', 'Chart below', null], ['divider', '', null], ['p', 'Next page', null],
      ['image', '', null],
    ], 'headings, marks, a footnote reference, a safe link and a javascript: one as words, a nested list, a numbered list, a table, a quote, code, a page break and a picture — in order')
    const table = bl.find((b) => b.type === 'table')
    eq([table?.rows, table?.header], [[['Region', 'Sales'], ['North', '12']], undefined], 'the table\'s cells, and its first row a header (the default)')
    const img = bl.find((b) => b.type === 'image')
    const stored = await page.evaluate((src) => (window.bento.doc.assets ?? {})[String(src).slice(6)]?.slice(0, 22), img?.src)
    ok(/^asset:/.test(img?.src ?? '') && stored === 'data:image/png;base64,' && img.w === 40 && img.h === 30 && img.alt === 'A red square',
      `the picture is in the file, content-addressed, with its size and alt text (${JSON.stringify({ src: img?.src, stored, w: img?.w, h: img?.h, alt: img?.alt })})`)
    eq(await page.evaluate(() => window.bento.doc.footnotes), { 1: 'Audited figures.' }, 'the footnote\'s words are in the space\'s footnotes')
    ok(additive(bl), 'every block is a type and field the format already has')
    const text = await report().innerText()
    ok(/1 page\(s\) and 16 block\(s\) added from 1 file\(s\)/.test(text) && /1 table/.test(text) && /1 image\(s\) embedded/.test(text) && /1 footnote/.test(text) && /1 comment/.test(text),
      `the report counts pages, blocks, tables, pictures, footnotes and the comment left out\n        ${text.replace(/\n+/g, ' | ')}`)
    // the page is rendered: the heading and the picture have real boxes
    const geo = await page.evaluate(() => {
      const r = (sel) => document.querySelector(sel)?.getBoundingClientRect()
      const h = r('.sp-b-h1'), im = r('img[src^="data:image/png"], .sp-b-image img')
      return { h: h ? h.height : 0, imgW: im ? im.width : 0 }
    })
    ok(geo.h > 20 && geo.imgW > 20, `the imported page is on screen: a heading and the picture with real boxes (${JSON.stringify(geo)})`)
    await closeReport()
    await page.locator('.sp-mark, body').first().click({ position: { x: 2, y: 2 } }).catch(() => {})
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(300)
    eq(await snapshot(), before, 'ONE ⌘Z removes the page and its footnote: the space is as it was')
    await page.keyboard.press('Control+Shift+z')
    await page.waitForTimeout(300)
    ok(await pageNamed('Quarterly report'), 'and redo brings it back')
  })

  await section('a hostile web page: nothing runs, nothing loads', async () => {
    requests.length = 0
    await drop([{ name: 'notes.html', type: 'text/html', data: te.encode(HOSTILE_HTML) }])
    await report().waitFor()
    await page.waitForTimeout(300)
    const pg = await pageNamed('Field notes')
    ok(pg, 'a page titled by the page\'s <title>')
    if (!pg) return
    const raw = JSON.stringify(pg.blocks)
    eq(await page.evaluate(() => window.__pwned ?? null), null, 'no script, handler, svg or javascript: link ran')
    eq(requests, [], 'nothing was fetched: no stylesheet, picture, frame or object')
    ok(!/javascript:|onerror|onload|<script|<iframe|<svg|tracker\.example\/(bg|x\.css|frame|o|p\.png)/i.test(raw), 'no handler, script, frame or hostile url in the document')
    ok(pg.blocks.some((b) => b.type === 'p' && /^<a href="https:\/\/tracker\.example\/pixel\.png"[^>]*>Remote chart<\/a>$/.test(b.html)) && !pg.blocks.some((b) => b.type === 'image'), 'the web picture is a LINK to it, never an image')
    eq(pg.blocks.filter((b) => b.type === 'bullet').map((b) => [b.html, b.parent ?? null]), [['one', null], ['nested', pg.blocks.findIndex((b) => b.html === 'one')], ['two', null]], 'its nested list')
    ok(pg.blocks.some((b) => b.type === 'table') && pg.blocks.some((b) => b.type === 'h2' && b.html === 'Observations'), 'its heading and table')
    ok(additive(pg.blocks), 'every block is a type and field the format already has')
    ok(/Pictures from the web were kept as links/.test(await report().innerText()), 'the report says the web picture is a link')
    await closeReport()
  })

  await section('a Google Docs "web page, zipped" download', async () => {
    const z = zip([{ name: 'Teamplan.html', data: GDOCS_HTML }, { name: 'images/image1.png', data: png(40, 30, [30, 120, 220]) }])
    await drop([{ name: 'Teamplan.zip', type: 'application/zip', data: z }])
    await report().waitFor()
    const pg = await pageNamed('Team plan')
    ok(pg, 'a page titled by the document\'s Title')
    if (!pg) return
    const bl = pg.blocks
    const first = bl[0]
    // its note is `1` in the file; this space already has a `1` (the .docx
    // above), so the reference is renamed with the note, as a paste does
    const label = /\[\^([\w-]+)\]\.$/.exec(first?.html ?? '')?.[1]
    eq(first?.html, `We ship <strong>on Friday</strong>, <em>probably</em> — see <code>deploy.sh</code>[^${label}].`, 'class-styled bold, italic and a monospace run as code; the footnote reference; the comment marker gone')
    ok(bl.some((b) => /href="https:\/\/example\.com\/roadmap"/.test(b.html ?? '')), 'Google\'s redirect link unwrapped to the real address')
    eq(bl.filter((b) => b.type === 'bullet').map((b) => [b.html, b.parent ?? null]), [['Design', null], ['Mockups', bl.findIndex((b) => b.html === 'Design')], ['Build', null]], 'the sibling-list levels nested')
    const img = bl.find((b) => b.type === 'image')
    ok(/^asset:/.test(img?.src ?? '') && img.w === 40, 'its picture from images/ embedded')
    const notes = await page.evaluate(() => window.bento.doc.footnotes ?? {})
    ok(label && label !== '1' && notes[label] === 'Weather permitting.' && notes['1'] === 'Audited figures.', `its footnote in the space's footnotes, renamed beside the one already there (${JSON.stringify(notes)})`)
    ok(!JSON.stringify(bl).includes('Are we sure') && !bl.some((b) => b.type === 'divider'), 'the comment and the rule above the notes are not imported')
    ok(/1 comment/.test(await report().innerText()), 'the report counts the comment')
    await closeReport()
  })

  await section('a document title wins over its one heading', async () => {
    await drop([{ name: 'export.html', type: 'text/html', data: te.encode('<html><head><title>Doc name</title></head><body class="c1 doc-content"><h1>Only heading</h1><p>Body text</p></body></html>') }])
    await report().waitFor()
    const pg = await pageNamed('Doc name')
    eq(pg?.blocks.map((b) => [b.type, b.html]), [['h1', 'Only heading'], ['p', 'Body text']], 'titled by <title>; the opening heading stays content')
    await closeReport()
  })

  await section('LibreOffice and pandoc html, with its picture dropped beside it', async () => {
    await drop([{ name: 'minutes.html', type: 'text/html', data: te.encode(LO_HTML) }, { name: 'pic.png', type: 'image/png', data: png(40, 30, [90, 90, 90]) }])
    await report().waitFor()
    const pg = await pageNamed('Minutes')
    ok(pg, 'a page titled by <title>')
    if (!pg) return
    const bl = pg.blocks
    ok(bl[0]?.type === 'p' && /^Run <code>make all<\/code> first\.\[\^[\w-]+\] And then\[\^[\w-]+\]\.$/.test(bl[0].html), `the title line that repeats <title> dropped; <font face> monospace as code; both footnote dialects as references (${bl[0]?.html})`)
    eq(bl.filter((b) => b.type === 'bullet').map((b) => [b.html, b.parent ?? null]), [['Agenda', null], ['Budget', bl.findIndex((b) => b.html === 'Agenda')], ['Close', null]], 'a level LibreOffice writes as a list inside a list nests under the item before it')
    const notes = await page.evaluate(() => Object.values(window.bento.doc.footnotes ?? {}))
    ok(notes.includes('From the build notes.') && notes.includes('A pandoc note.'), `both notes' words in the footnotes, their back-links gone (${JSON.stringify(notes)})`)
    ok(!bl.some((b) => b.type === 'divider' || /↩|^1$/.test(b.html ?? '')), 'the notes section, its rule and the page-number footer are not content')
    const img = bl.find((b) => b.type === 'image')
    ok(/^asset:/.test(img?.src ?? '') && img.w === 40, 'the picture dropped beside the page embedded by its name')
    await closeReport()
  })

  await section('an OpenDocument text', async () => {
    await drop([{ name: 'letter.odt', data: odt() }])
    await report().waitFor()
    const pg = await pageNamed('Open letter')
    ok(pg, 'a page titled by its Title paragraph')
    if (!pg) return
    eq(pg.blocks.map((b) => [b.type, b.type === 'image' ? '' : b.html]), [['h2', 'Points'], ['p', 'We <strong>agree</strong>.'], ['number', 'One'], ['number', 'Two'], ['image', '']], 'heading, marks, a numbered list and a picture')
    ok(additive(pg.blocks), 'every block is a type and field the format already has')
    await closeReport()
  })

  await section('edges: a caption, an empty document, a layout table, a scheme-less picture', async () => {
    // a small .docx: a picture and its Caption paragraph, then nothing else
    const mini = (body, styles = '', rels = '', media = []) => zip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
      { name: '_rels/.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>` },
      { name: 'word/document.xml', data: `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>` },
      { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rS" Type="${REL}/styles" Target="styles.xml"/>${rels}</Relationships>` },
      { name: 'word/styles.xml', data: `<w:styles ${W}>${styles}</w:styles>` },
      ...media,
    ])
    const pic = `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="Sales"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    const captioned = mini(`${para('Figures', 'Heading1')}${pic}<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr>${run('Figure 1: ')}${run('sales by region', '<w:i/>')}</w:p>`,
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/></w:style>',
      `<Relationship Id="rImg" Type="${REL}/image" Target="media/image1.png"/>`, [{ name: 'word/media/image1.png', data: png(40, 30, [20, 160, 60]) }])
    await drop([{ name: 'Figures.docx', data: captioned }])
    await report().waitFor()
    const fig = await pageNamed('Figures')
    const img = fig?.blocks.find((b) => b.type === 'image')
    ok(img && /^asset:/.test(img.src) && img.caption === 'Figure 1: <em>sales by region</em>' && img.alt === 'Sales' && fig.blocks.length === 1,
      `Word's Caption under a picture is that image block's caption, its marks kept, not a paragraph after it (${JSON.stringify(fig?.blocks.map((b) => [b.type, b.caption ?? b.html]))})`)
    await closeReport()

    await drop([{ name: 'Blank.docx', data: mini('<w:p/><w:sectPr/>') }])
    await report().waitFor()
    const blank = await pageNamed('Blank')
    eq(blank?.blocks.map((b) => [b.type, b.html]), [['p', '']], 'an empty document is a page with one empty line to write on, not a page with nothing in it')
    const line = await page.evaluate(() => [...document.querySelectorAll('[data-block-id]')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.isContentEditable || !!e.querySelector('[contenteditable="true"]')))
    eq(line, [true], 'and that one line is on screen, with a real box, editable')
    await closeReport()

    await drop([{ name: 'layout.html', type: 'text/html', data: te.encode('<html><head><title>Layout page</title></head><body><table><tr><td><p>Only text in a one-cell table</p></td></tr></table><p><img src="//cdn.example/pic.png" alt="CDN picture"></p></body></html>') }])
    await report().waitFor()
    const lay = await pageNamed('Layout page')
    const text = await report().innerText()
    ok(lay && !lay.blocks.some((b) => b.type === 'table') && !/table\(s\)/.test(text), `a one-cell layout table read as its text is not claimed as a table in the report\n        ${text.replace(/\n+/g, ' | ')}`)
    ok(lay?.blocks.some((b) => /^<a href="https:\/\/cdn\.example\/pic\.png"[^>]*>CDN picture<\/a>$/.test(b.html ?? '')) && !/could not be opened/.test(text) && /Pictures from the web were kept as links/.test(text),
      `a scheme-less //host picture is a web picture: a link, not a missing file (${JSON.stringify(lay?.blocks.map((b) => b.html))})`)
    await closeReport()
  })

  await section('a bomb and a traversal package are refused, and add nothing', async () => {
    const before = await snapshot()
    const bomb = zip([{ name: '[Content_Types].xml', data: '<x/>' }, { name: 'word/document.xml', data: new Uint8Array(24 * 1024 * 1024), deflate: true }])
    const evil = zip([{ name: '[Content_Types].xml', data: '<x/>' }, { name: '../../evil.xml', data: '<x/>' }])
    await drop([{ name: 'bomb.docx', data: bomb }, { name: 'evil.docx', data: evil }])
    await report().waitFor()
    const text = await report().innerText()
    ok(/Nothing was imported/.test(text) && /bomb\.docx — refused/.test(text) && /evil\.docx — refused/.test(text), `the report names each file and why\n        ${text.replace(/\n+/g, ' | ')}`)
    eq(await snapshot(), before, 'the space is untouched')
    await closeReport()
  })

  await section('the Import dialog offers documents', async () => {
    await page.locator('button[aria-label^="Save as"]').filter({ visible: true }).first().click()
    const row = page.locator('.bkm-open .bkm-item').filter({ hasText: /^Import…/ })
    ok(await row.count(), 'the Save menu row reads "Import…"')
    await row.first().click()
    await report().waitFor()
    ok(await report().getByRole('button', { name: 'Choose documents…' }).count(), 'a "Choose documents…" button')
    ok(/Word \(\.docx\)/.test(await report().innerText()), 'and says which documents it takes')
    const fits = await report().evaluate((d) => {
      const card = d.querySelector('.bkd-card, [class*="card"]') ?? d
      const r = card.getBoundingClientRect()
      return [...d.querySelectorAll('button')].every((b) => { const q = b.getBoundingClientRect(); return q.right <= r.right + 1 && q.left >= r.left - 1 })
    })
    ok(fits, 'every button sits inside the dialog')
    await page.keyboard.press('Escape')
  })

  eq(errors, [], 'no page errors')
} finally {
  await browser.close()
}

console.log(`\n${checks - failed}/${checks} checks passed`)
if (failed) process.exit(1)
