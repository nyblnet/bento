// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Opening a redlined Word document in the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-docximport-browser.mjs
//
// The mapping itself is pinned by scripts/test-type-docximport.ts in node.
// This rig proves the part a node rig cannot see: ⋯ → "Open Word document
// (.docx)…" really opens a file chooser, the imported document really reaches
// the paper — headings, a nested list, a table, the other side's insertions
// and deletions as <ins>/<del>, and a comment highlight — the report dialog
// says what came across, ONE undo puts the previous document back, and a .docx
// dropped on the window opens the same way while any other drop is left alone.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { writeZip } = await import('../kernel/src/convert/zip.ts')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NSS = `xmlns:w="${W}" xmlns:r="${RT}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"`
const enc = new TextEncoder()
const p = (inner, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`
const r = (t, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`
const tc = (t) => `<w:tc>${p(r(t))}</w:tc>`

const body =
  p(r('Master Services Agreement'), '<w:pStyle w:val="Title"/>') +
  p(r('1. Fees'), '<w:pStyle w:val="Heading1"/>') +
  p(r('The fee is ') +
    `<w:del w:id="1" w:author="Opposing Counsel" w:date="2026-12-01T10:00:00Z"><w:r><w:delText>$5,000</w:delText></w:r></w:del>` +
    `<w:ins w:id="2" w:author="Opposing Counsel" w:date="2026-12-01T10:00:00Z">${r('$7,500')}</w:ins>` +
    r(' per month, ') + '<w:commentRangeStart w:id="0"/>' + r('payable in advance', '<w:b/>') + '<w:commentRangeEnd w:id="0"/>' +
    '<w:r><w:commentReference w:id="0"/></w:r>' + r('.')) +
  p(r('Deliverables'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') +
  p(r('Reports'), '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>') +
  `<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr>${tc('Item')}${tc('Price')}</w:tr><w:tr>${tc('Support')}${tc('$7,500')}</w:tr></w:tbl>` +
  p(r('Signed below.'))

async function docx() {
  const e = (name, s) => ({ name, data: enc.encode(s) })
  return writeZip([
    e('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    e('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${RT}/officeDocument" Target="word/document.xml"/></Relationships>`),
    e('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rN" Type="${RT}/numbering" Target="numbering.xml"/><Relationship Id="rC" Type="${RT}/comments" Target="comments.xml"/></Relationships>`),
    e('word/document.xml', `<w:document ${NSS}><w:body>${body}</w:body></w:document>`),
    e('word/numbering.xml', `<w:numbering ${NSS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
    e('word/comments.xml', `<w:comments ${NSS}><w:comment w:id="0" w:author="Alex" w:date="2026-12-01T09:00:00Z"><w:p><w:r><w:t>Monthly in advance is new — push back?</w:t></w:r></w:p></w:comment></w:comments>`),
  ], { store: true })
}

const bytes = Buffer.from(await docx())
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  pg.on('pageerror', (e) => errors.push(String(e)))
  await pg.route(/^https?:/, (rt) => rt.abort())
  await pg.goto(SHELL)
  await pg.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  // every row below opens the File menu; without it, say so rather than time out
  if (!(await pg.locator('#fileMenu').count())) { ok(false, 'the bar has a File menu'); process.exit(1) }
  const before = await pg.evaluate(() => ({ text: window.bento.doc.body.map((b) => b.text).join('\n'), docId: window.bento.doc.docId, collab: window.bento.doc.collab }))

  // ---- ⋯ → Open Word document (.docx)…
  await pg.click('#mark')
  const row = pg.locator('#fileMenu button', { hasText: 'Open Word document (.docx)' })
  ok(await row.count() === 1, 'the ⋯ menu has an "Open Word document (.docx)…" row')
  const [chooser] = await Promise.all([pg.waitForEvent('filechooser'), row.click()])
  ok(/\.docx/.test(await chooser.element().getAttribute('accept')), 'the file chooser asks for .docx')
  await chooser.setFiles({ name: 'MSA redline.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: bytes })
  await pg.waitForSelector('.t-docx', { timeout: 5000 })
  await pg.waitForTimeout(400)

  const dlg = await pg.evaluate(() => {
    const d = document.querySelector('.t-docx'), r = d.getBoundingClientRect()
    return { h: d.querySelector('h3').textContent, text: d.textContent, w: r.width, h2: r.height, focus: document.activeElement?.textContent }
  })
  ok(dlg.h === 'Opened “MSA redline.docx”' && dlg.w > 200 && dlg.h2 > 80, `the report dialog is on screen (${dlg.h}, ${Math.round(dlg.w)}×${Math.round(dlg.h2)})`)
  ok(/2 tracked changes/.test(dlg.text) && /1 comment\b/.test(dlg.text), `it says what came across (${dlg.text.slice(0, 120)}…)`)
  ok(dlg.focus === 'OK', 'and its OK button has the focus')
  await pg.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {})

  const seen = await pg.evaluate(() => {
    const paper = document.querySelector('#paper')
    const q = (s) => [...paper.querySelectorAll(s)]
    const box = (el) => { const r = el?.getBoundingClientRect(); return r ? r.width * r.height : 0 }
    const del = q('del').find((e) => e.textContent.includes('$5,000'))
    const ins = q('ins').find((e) => e.textContent.includes('$7,500'))
    return {
      h1: q('h1').map((e) => e.textContent.trim()),
      li: q('ul li').length, nested: q('ul ul li').length,
      th: q('th').length + q('td[data-kind=cell]').length, tdText: q('table td, table th').map((e) => e.textContent.trim()).join('|'),
      del: box(del), ins: box(ins),
      hl: document.querySelectorAll('.t-cmt-hl').length,
      doc: window.bento.doc,
    }
  })
  ok(seen.h1.join('|') === 'Master Services Agreement|1. Fees', `headings on the paper (${seen.h1.join('|')})`)
  ok(seen.li === 2 && seen.nested === 1, `a nested bulleted list (${seen.li} items, ${seen.nested} nested)`)
  ok(seen.tdText === 'Item|Price|Support|$7,500', `a two-by-two table (${seen.tdText})`)
  ok(seen.del > 0 && seen.ins > 0, `the deletion and the insertion are drawn, with real boxes (del ${Math.round(seen.del)}px², ins ${Math.round(seen.ins)}px²)`)
  ok(seen.hl >= 1, `the comment is highlighted on the paper (${seen.hl})`)
  ok(seen.doc.title === 'Master Services Agreement', 'the document is the Word file, with its own title')
  // REPLACE IN PLACE: this tab's ⌘S writes back to the file it came from, so
  // the import must not change who the document is or drop its sharing keys
  ok(seen.doc.docId === before.docId, `the docId is unchanged (${seen.doc.docId})`)
  // `collab.sync` is not a credential: it is the saved sync STATE, which
  // collab.ts stamps 500 ms after an edit — whether it has landed yet is timing.
  const creds = ({ sync, ...c } = {}) => JSON.stringify(c)
  ok(!!before.collab?.key && creds(seen.doc.collab) === creds(before.collab), 'the live collab credentials are kept, byte for byte')
  const cm = Object.values(seen.doc.comments ?? {})
  ok(cm.length === 1 && cm[0].quote === 'payable in advance' && cm[0].messages[0].author === 'Alex', 'its comment thread, anchored to the commented words')

  // ---- close, then ONE undo brings the previous document back
  await pg.keyboard.press('Enter')
  ok(await pg.locator('.t-docx').count() === 0, 'Enter closes the report')
  const bb = await pg.locator('#paper p[data-kind=para]').last().boundingBox()
  await pg.mouse.click(bb.x + 4, bb.y + bb.height / 2)
  await pg.keyboard.press('Control+z')
  await pg.waitForTimeout(400)
  const after = await pg.evaluate(() => window.bento.doc.body.map((b) => b.text).join('\n'))
  ok(after === before.text, 'one ⌘Z restores the document that was open')
  const id2 = await pg.evaluate(() => ({ docId: window.bento.doc.docId, collab: window.bento.doc.collab }))
  ok(id2.docId === before.docId && !!before.collab?.key && creds(id2.collab) === creds(before.collab), 'and after the undo it is still the same document with the same keys')

  // ---- a dropped .docx opens; a dropped text file is left alone
  const drop = (name, type, b64) => pg.evaluate(async ({ name, type, b64 }) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([bin], name, { type }))
    const target = document.querySelector('#paper')
    const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })
    target.dispatchEvent(over)
    if (!over.defaultPrevented) return 'dragover-not-prevented'
    const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
    target.dispatchEvent(ev)
    return ev.defaultPrevented
  }, { name, type, b64 })
  // A file type no feature takes: this row asserts only what is the Word
  // import's (no dialog, no replace) — other features (Markdown) may take
  // their own drops, and that is not this rig's business.
  const titleBefore = await pg.evaluate(() => window.bento.doc.title + '\n' + window.bento.doc.body.map((b) => b.text).join('\n'))
  await drop('data.xyz', 'application/octet-stream', Buffer.from('hello').toString('base64'))
  await pg.waitForTimeout(300)
  ok(await pg.locator('.t-docx').count() === 0 &&
     await pg.evaluate(() => window.bento.doc.title + '\n' + window.bento.doc.body.map((b) => b.text).join('\n')) === titleBefore,
     'a dropped non-.docx file is not taken by the Word import: no report, document unchanged')
  const took = await drop('Counter.docx', '', bytes.toString('base64'))   // empty MIME, as an OS may report
  await pg.waitForSelector('.t-docx', { timeout: 5000 })
  ok(took === true && await pg.evaluate(() => window.bento.doc.title) === 'Master Services Agreement', `a dropped .docx with an empty MIME type is allowed over and opens (${took})`)
  await pg.keyboard.press('Escape')

  // ---- a file that is not a .docx is refused with a sentence, nothing replaced
  const titleNow = await pg.evaluate(() => window.bento.doc.title)
  await drop('broken.docx', '', Buffer.from('this is not a zip').toString('base64'))
  await pg.waitForTimeout(400)
  ok(await pg.evaluate(() => window.bento.doc.title) === titleNow && await pg.locator('.t-docx').count() === 0, 'a damaged .docx replaces nothing')
  // the kernel's zip reader refuses in its own words; the person reads type's
  const said = () => pg.evaluate(() => document.body.innerText)
  const kernelWords = /central directory|ZIP|overlaps|decompression|entries/
  let words = await said()
  ok(words.includes('This is not a Word document (.docx), or it is damaged.') && !kernelWords.test(words), 'and says so in a sentence, not in the zip reader\u2019s words')
  const many = await writeZip(Array.from({ length: 5001 }, (_, i) => ({ name: `e${i}`, data: new Uint8Array(0) })), { store: true })
  await drop('many.docx', '', Buffer.from(many).toString('base64'))
  await pg.waitForTimeout(400)
  words = await said()
  ok(words.includes('This Word document is too large to open.') && !kernelWords.test(words) && await pg.evaluate(() => window.bento.doc.title) === titleNow, 'one past the limits is refused as too large, and replaces nothing')
  ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
