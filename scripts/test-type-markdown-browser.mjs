// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Markdown in and out, driven through the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-markdown-browser.mjs
//
// The conversion is proved in node (test-type-markdown.ts). What only a browser
// can show is the wiring, and every row here is something a person does:
//
//   1. Import Markdown… from the menu, through the real file chooser, into a
//      document that already has text: the blocks land after the caret's
//      paragraph, render with their kinds, and ONE ⌘Z takes the whole import
//      back (the model returns to exactly what it was).
//   2. Import into an EMPTY document replaces the body and takes the title from
//      the file's first heading; it never touches the docId.
//   3. A .md or .txt file DROPPED on the page imports (the picker's list); any
//      other file's drop is not consumed, so other handlers still get it.
//   4. Export as Markdown (.md)… downloads a .md named after the title, whose
//      text is the document (heading, the bold run, the footnote).
//   5. Copy as Markdown puts the same text on the clipboard.
//   6. A hostile file: a javascript: link imports as text, raw <script> stays
//      text, and nothing executes.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const MD = [
  '## Imported heading',
  '',
  'A paragraph with **strong** words and a [link](https://example.com/).',
  '',
  '- first',
  '- second',
  '    - nested',
  '',
  '| Item | Price |',
  '| --- | --- |',
  '| Widget | 10 |',
  '',
].join('\n')

const menu = async (p, label) => {
  if (await p.locator('#fileMenu').isHidden()) await p.click('#mark')   // its rows are built as it opens
  // the item may live in the ⋯ menu (or a File menu): open whichever holds it
  const item = p.locator('button', { hasText: label }).first()
  if (!(await item.isVisible())) {
    const opener = await p.evaluate((label) => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === label)
      const m = b?.closest('[id]'); return m ? m.id : null
    }, label)
    if (opener === 'moreMenu') await p.click('#mark')
  }
  await item.click()
}
const body = (p) => p.evaluate(() => window.bento.doc.body.map(b => ({ kind: b.kind, text: b.text, level: b.level ?? 0 })))
// ⌘Z is the editor's: put the caret back in the document first, as a person would
const undo = async (p) => {
  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + 4, bb.y + bb.height / 2)
  await p.keyboard.press('Control+z')
}

const browser = await chromium.launch({ headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', e => errors.push(String(e)))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  // every row below opens the File menu; without it, say so rather than time out
  if (!(await p.locator('#fileMenu').count())) { ok(false, 'the bar has a File menu'); process.exit(1) }
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')
  await p.click('#mark')
  // the three rows exist before anything is driven through them (on a build
  // without the feature this is the red row, not a 30 s click timeout)
  const labels = await p.evaluate(() => [...document.querySelectorAll('button')].map(b => b.textContent.trim()))
  const have = ['Import Markdown…', 'Export as Markdown (.md)…', 'Copy as Markdown'].filter(l => labels.includes(l))
  ok(have.length === 3, `the menu offers Import, Export and Copy as Markdown (${have.length}/3)`)
  await p.click('#mark')
  if (have.length < 3) throw new Error('no Markdown rows in the menu')

  // ── 1. import into a document with text
  const before = await p.evaluate(() => JSON.stringify(window.bento.doc.body))
  const docId = await p.evaluate(() => window.bento.doc.docId)
  const firstPara = p.locator('#paper p[data-kind=para]').first()
  const bb = await firstPara.boundingBox()
  await p.mouse.click(bb.x + 4, bb.y + bb.height / 2)
  const caretId = await p.evaluate(() => window.bento.editor.caret()?.id)
  const chooser = p.waitForEvent('filechooser')
  await menu(p, 'Import Markdown…')
  await (await chooser).setFiles({ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from(MD) })
  await p.waitForFunction((n) => window.bento.doc.body.length > n, JSON.parse(before).length)
  const after = await body(p)
  const at = after.findIndex(b => b.text === 'Imported heading')
  const caretAt = (await p.evaluate(() => window.bento.doc.body.map(b => b.id))).indexOf(caretId)
  ok(at === caretAt + 1 && after[at].kind === 'h2', `imported blocks land right after the caret's paragraph (at ${at}, caret ${caretAt})`)
  ok(after.slice(at, at + 4).map(b => b.kind).join() === 'h2,para,ul,ul' && after[at + 4].kind === 'ul' && after[at + 4].level === 1,
    'heading, paragraph and a nested list keep their kinds and level')
  ok(after.slice(at + 5, at + 9).every(b => b.kind === 'cell'), 'the table arrives as four cells')
  await p.waitForTimeout(300)
  const rendered = await p.evaluate(() => {
    const h = [...document.querySelectorAll('#paper [data-kind=h2]')].find(e => e.textContent.includes('Imported heading'))
    const strong = [...document.querySelectorAll('#paper strong')].some(e => e.textContent === 'strong')
    const r = h?.getBoundingClientRect()
    return { h: !!h && r.height > 0, strong, table: !!document.querySelector('#paper table') }
  })
  ok(rendered.h && rendered.strong && rendered.table, `rendered on the page: heading ${rendered.h}, bold ${rendered.strong}, table ${rendered.table}`)
  await undo(p)
  await p.waitForTimeout(100)
  ok(await p.evaluate(() => JSON.stringify(window.bento.doc.body)) === before, 'one ⌘Z takes the whole import back')
  ok(await p.evaluate(() => window.bento.doc.docId) === docId, 'the docId is untouched')

  // ── 4. export
  const dl = p.waitForEvent('download')
  await menu(p, 'Export as Markdown (.md)…')
  const d = await dl
  const path = await d.path()
  const { readFileSync } = await import('node:fs')
  const text = readFileSync(path, 'utf8')
  ok(d.suggestedFilename() === 'Master Services Agreement.md', `the download is named after the title (${d.suggestedFilename()})`)
  ok(text.startsWith('# Master Services Agreement\n') && text.includes('**30 days**') && /\[\^1\]: /.test(text),
    'the exported text has the heading, the bold run and the footnote')
  const toast = await p.evaluate(() => [...document.querySelectorAll('body > div')].map(e => e.textContent ?? '').find(t => t.startsWith('Saved as Markdown')) ?? '')
  ok(/Saved as Markdown/.test(toast), `a toast says it was saved ("${toast.slice(0, 60)}")`)

  // ── 5. copy
  await menu(p, 'Copy as Markdown')
  await p.waitForTimeout(200)
  const clip = await p.evaluate(() => navigator.clipboard.readText().catch(() => null))
  ok(clip === text, 'Copy as Markdown puts exactly the exported text on the clipboard')

  // ── 3. drop
  const n0 = (await body(p)).length
  await p.evaluate((md) => {
    const target = document.querySelector('#paper p[data-kind=para]')
    const dt = new DataTransfer()
    dt.items.add(new File([md], 'dropped.md', { type: 'text/markdown' }))
    const r = target.getBoundingClientRect()
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 5, clientY: r.top + 5 }
    target.dispatchEvent(new DragEvent('dragover', opts))
    target.dispatchEvent(new DragEvent('drop', opts))
  }, MD)
  await p.waitForFunction((n) => window.bento.doc.body.length > n, n0)
  ok((await body(p)).some(b => b.text === 'Imported heading'), 'a dropped .md file imports')
  await undo(p)
  const refused = await p.evaluate(() => {
    const target = document.querySelector('#paper p[data-kind=para]')
    const dt = new DataTransfer()
    dt.items.add(new File(['x'], 'photo.bin', { type: 'application/octet-stream' }))
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt }
    const over = target.dispatchEvent(new DragEvent('dragover', opts))
    const drop = target.dispatchEvent(new DragEvent('drop', opts))
    return { overPrevented: !over, dropPrevented: !drop, n: window.bento.doc.body.length }
  })
  ok(refused.overPrevented && !refused.dropPrevented && refused.n === n0,
    'a dropped non-Markdown file is not imported and is left to other handlers (its drop is not consumed)')
  const n1 = (await body(p)).length
  await p.evaluate(() => {
    const target = document.querySelector('#paper p[data-kind=para]')
    const dt = new DataTransfer()
    dt.items.add(new File(['# From a txt\n\nPlain words.\n'], 'notes.txt', { type: 'text/plain' }))
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt }
    target.dispatchEvent(new DragEvent('dragover', opts))
    target.dispatchEvent(new DragEvent('drop', opts))
  })
  await p.waitForFunction((n) => window.bento.doc.body.length > n, n1)
  ok((await body(p)).some(b => b.text === 'From a txt'), 'a dropped .txt imports, as the picker accepts it')
  await undo(p)

  // ── 2. into an empty document
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    d.body = [{ id: 'e1', kind: 'para', text: '' }]; d.title = 'Untitled'; d.footnotes = {}
    window.bento.loadDoc(JSON.stringify(d))
  })
  const id2 = await p.evaluate(() => window.bento.doc.docId)
  const ch2 = p.waitForEvent('filechooser')
  await menu(p, 'Import Markdown…')
  await (await ch2).setFiles({ name: 'essay.md', mimeType: 'text/markdown', buffer: Buffer.from('# My Essay\n\nIt begins here.\n') })
  await p.waitForFunction(() => window.bento.doc.body.length === 2)
  const st = await p.evaluate(() => ({ title: window.bento.doc.title, kinds: window.bento.doc.body.map(b => b.kind).join(), id: window.bento.doc.docId }))
  ok(st.kinds === 'h1,para' && st.title === 'My Essay' && st.id === id2, `an empty document is replaced, titled from the file (${st.title}), same docId`)

  // ── 6. hostile
  const ch3 = p.waitForEvent('filechooser')
  await menu(p, 'Import Markdown…')
  await (await ch3).setFiles({ name: 'evil.md', mimeType: 'text/markdown',
    buffer: Buffer.from('[x](javascript:window.__pwned=1)\n\n<script>window.__pwned=2</script>\n\n<img src=x onerror="window.__pwned=3">\n') })
  await p.waitForFunction(() => window.bento.doc.body.some(b => b.text.includes('<script>')))
  await p.waitForTimeout(300)
  const evil = await p.evaluate(() => ({
    pwned: window.__pwned ?? null,
    link: window.bento.doc.body.some(b => (b.marks ?? []).some(m => m.t === 'link')),
    scripts: document.querySelectorAll('#paper script, #paper img[onerror]').length,
  }))
  ok(evil.pwned === null && !evil.link && evil.scripts === 0, 'a hostile file imports as text: no link, no element, nothing runs')
  ok(errors.length === 0, `no page errors (${errors.join('; ')})`)

  // a tracked document refuses: imported paragraphs could not be reviewed
  const tr = await p.evaluate(() => {
    window.bento.store.commit((d) => { d.track = true })
    const before = window.bento.doc.body.length
    const dt = new DataTransfer()
    dt.items.add(new File(['# Added\n\nquietly'], 'x.md', { type: 'text/markdown' }))
    document.querySelector('#paper').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    return new Promise((r) => setTimeout(() => r({ before, after: window.bento.doc.body.length }), 400))
  })
  ok(tr.after === tr.before, `with Track changes on, an import adds nothing unrecorded (${tr.before} → ${tr.after} paragraphs)`)

  if (process.env.SHOT) {
    await p.click('#mark')
    await p.screenshot({ path: process.env.SHOT })
  }
} catch (e) {
  if (!failures) throw e
  console.log(`  stopped: ${e.message}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
