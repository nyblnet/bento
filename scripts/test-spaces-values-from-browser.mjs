#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// VALUES THAT COME FROM SOMEBODY, OR OUT OF ANOTHER PROGRAM'S FILE, ARE SHOWN AS TEXT TOO.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-values-from-browser.mjs
//
// The other half of test-spaces-values-browser.mjs, where the values are in the file from the start. Here a colleague's edit
// puts them into a space that is open (60 places in one, two windows of one file), and a drop brings them in: Markdown with
// frontmatter, a table (.csv), a Notion export, a Word document, a web page, another space. After each, the same look through every view.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fullDoc } from './lib/spaces-full-doc.mjs'
import { TEXT, tour } from './lib/spaces-tour.mjs'
import { jobsFor, named, places, replaced } from './lib/values-walk.mjs'
import { writeZip } from '../kernel/src/convert/zip.ts'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const shell = readFileSync(process.env.SPACES_SHELL ?? new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const OPEN = 'id="bento-doc">', at = shell.indexOf(OPEN) + OPEN.length, end = shell.indexOf('</' + 'script>', at)
let checks = 0, failures = 0, made = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const dir = mkdtempSync(join(tmpdir(), 'spaces-values-from-'))
const file = (d) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.slice(0, at) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(end)); return 'file://' + f }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })

/** Windows of one file: `two` for a colleague in the second. */
async function windows(doc, two) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' }), asked = [], errors = []
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(file|data|blob):/.test(u) && !u.endsWith('/x')) return r.continue(); asked.push(u); return r.abort() })
  await ctx.routeWebSocket(/.*/, (s) => { asked.push(s.url()); s.close() })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off'); localStorage.setItem('bento-author', 'Me') } catch { /* none */ } })
  const f = file(doc), out = []
  for (let i = 0; i < (two ? 2 : 1); i++) {
    const p = await ctx.newPage()
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.dismiss().catch(() => {}))
    await p.goto(f); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner')); out.push(p)
  }
  await out[0].waitForTimeout(300)
  return { p: out[0], q: out[1], asked, errors, close: () => ctx.close() }
}
async function look(w, name) {
  const r = await w.p.evaluate(tour, false).catch((e) => ({ bad: [], ran: 0, threw: [String(e.message).split('\n')[0]] }))
  const asked = [...new Set(w.asked)]
  ok(!r.bad.length && !r.ran && !asked.length, `${name}: shown as text, nothing runs and nothing is asked for${r.bad.length || r.ran || asked.length ? ` (${[...r.bad.slice(0, 5), r.ran ? `ran ${r.ran}` : '', ...asked.slice(0, 3)].filter(Boolean).join('; ')})` : ''}`)
  if (r.threw.length || w.errors.length) ok(false, `${name}: ${[...r.threw, ...w.errors].slice(0, 2).join('; ')}`)
}

try {
  console.log('\na colleague puts them in\n')
  const HANGS = /(^|\.)(id|type|key|vt|parent|home|blocks|pages|fields|options|types|layout|source|filter|trashed|archived|journal|page|body|put|order|revisions|sort|has|kind|fonts|assets|designs|footnotes)$|^pages\.\d+$|\.blocks\.\d+$|^(readonly|template|revisions|trail|modified)/
  const texts = places(fullDoc(), ['format', 'version', 'docId']).filter((p) => { let v = fullDoc(); for (const k of p) v = v[k]; return !HANGS.test(named(p)) && (typeof v === 'string' || typeof v === 'number') })
  for (const [kind, value] of Object.entries({ 'markup in it': TEXT, 'an address': 'url(http://127.0.0.1:9/f)', 'an address behind a colour': 'rgb(0,0,0) url(http://127.0.0.1:9/f)', 'the address of a picture': 'http://127.0.0.1:9/g.png' })) {
    for (const j of jobsFor(texts, { x: value }, {}, 60)) {
      const w = await windows(fullDoc(), true), want = replaced(fullDoc(), j.list, value)
      // the second window's own document is changed, and sent by the next step it takes
      await w.q.evaluate((d) => { for (const k of ['pages', 'fields', 'types', 'templates', 'designs', 'theme', 'title', 'footnotes', 'fonts', 'assets', 'periods', 'design', 'home', 'journalTemplate']) window.bento.doc[k] = d[k]; window.bento.updateBlock('d1', { done: true }) }, want)
      const there = await w.p.waitForFunction((v) => JSON.stringify(window.bento.doc.pages).split(JSON.stringify(v).slice(1, -1)).length > 5, value, { timeout: 5000 }).then(() => true, () => false)
      ok(there, `${j.list.length} values with ${kind} arrive`)
      await look(w, `a colleague's edit, ${kind}`)
      await w.close()
    }
  }

  console.log('\nanother program brings them\n')
  const X = TEXT.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), LINK = 'javascript:window.ran=1//', NAME = `x' onmouseover=ran=1 `
  const md = `---\ntitle: ${JSON.stringify(TEXT)}\ntags: [${JSON.stringify(TEXT)}]\naliases: [${JSON.stringify(TEXT)}]\n${JSON.stringify(TEXT)}: ${JSON.stringify(TEXT)}\nstatus: ${JSON.stringify(TEXT)}\ndue: 2026-12-24\n---\n# ${TEXT}\n\n${TEXT}\n\n[${TEXT}](${LINK}) [b](<${LINK}>) [[${TEXT}]] [[A|${TEXT}]] ![${TEXT}](http://127.0.0.1:9/g.png) ![${TEXT}](${LINK})\n\n<a href="${LINK}" onclick="ran=1">x</a><iframe src="${LINK}"></iframe><svg onload="window.ran=1"></svg>\n\n- [ ] ${TEXT}\n\n> [!warning] ${TEXT}\n> ${TEXT}\n\n| ${TEXT.replaceAll('|', '')} | b |\n| --- | --- |\n| ${TEXT} | <b onclick=ran=1>c</b> |\n\n\`\`\`${NAME}\n${TEXT}\n\`\`\`\n\n\`\`\`mermaid\ngraph TD\nA["${TEXT.replaceAll('"', "'")}"]-->|${TEXT}|B\nclick A "${LINK}"\n\`\`\`\n\n$$\n\\text{${TEXT}} \\href{${LINK}}{x}\n$$\n\ntext[^1]\n\n[^1]: ${TEXT}\n`
  const csv = `Name,${JSON.stringify(TEXT).replaceAll('\\"', '""')},Status\n${JSON.stringify(TEXT).replaceAll('\\"', '""')},${LINK},${JSON.stringify(TEXT).replaceAll('\\"', '""')}\n`
  const html = `<!doctype html><title>${X}</title><style>body{background:url(http://127.0.0.1:9/f)}</style><h1 onclick="ran=1">${X}</h1><script>window.ran=1</script><p style="background:url(http://127.0.0.1:9/f)">${X} <a href="${LINK}">x</a> <a href="java&#9;script:window.ran=1">y</a></p><img src=x onerror="window.ran=1" alt="${X}"><img src="http://127.0.0.1:9/g.png"><table><tr><td>${X}<td onclick="ran=1">c</table><pre><code class="language-${X}">${X}</code></pre><details open ontoggle="window.ran=1"><summary>${X}</summary>x</details><iframe srcdoc="<script>top.ran=1</script>"></iframe><math><annotation-xml encoding="text/html"><img src=x onerror="window.ran=1"></annotation-xml></math>`
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const para = (t, s = '') => `<w:p>${s ? `<w:pPr><w:pStyle w:val="${s}"/></w:pPr>` : ''}<w:r><w:rPr><w:color w:val="${X}"/><w:highlight w:val="${X}"/></w:rPr><w:t>${t}</w:t></w:r></w:p>`
  const enc = new TextEncoder(), entry = ([name, data]) => ({ name, data: enc.encode(data) })
  const docx = await writeZip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rJs" Type="${R}/hyperlink" Target="${LINK}" TargetMode="External"/><Relationship Id="rImg" Type="${R}/image" Target="http://127.0.0.1:9/g.png" TargetMode="External"/></Relationships>`],
    ['word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${para(X, 'Title')}${para(X, 'Heading1')}${para(X)}<w:p><w:hyperlink r:id="rJs"><w:r><w:t>${X}</w:t></w:r></w:hyperlink></w:p><w:tbl><w:tr><w:tc>${para(X)}</w:tc><w:tc>${para(X)}</w:tc></w:tr></w:tbl>${para(X, 'Quote')}${para(X, 'Code')}</w:body></w:document>`],
  ].map(entry))
  const notion = await writeZip([
    [`Export/${NAME.replaceAll('/', '')} 0123456789abcdef0123456789abcdef.md`, `# ${TEXT}\n\n${TEXT}\n\nStatus: ${TEXT}\nDue: December 24, 2026\n\n[x](${LINK})\n`],
    ['Export/Tasks 1123456789abcdef0123456789abcdef.csv', csv], ['Export/Tasks 1123456789abcdef0123456789abcdef/One 2123456789abcdef0123456789abcdef.md', `# ${TEXT}\n\nStatus: ${TEXT}\n\n${md.split('---\n')[2]}`],
  ].map(entry))
  const other = await (async () => { const f = file(replaced(fullDoc(), texts.filter((_, i) => i % 1 === 0), TEXT)); return readFileSync(f.slice(7)) })()
  for (const [name, files] of [
    ['Markdown', [[`${NAME}.md`, enc.encode(md)]]], ['a table', [[`${NAME}.csv`, enc.encode(csv)]]], ['a Notion export', [['Export.zip', notion]]],
    ['a Word document', [[`${NAME}.docx`, docx]]], ['a web page', [[`${NAME}.html`, enc.encode(html)]]], ['another space', [['Other.bento.html', other]]],
  ]) {
    const d = fullDoc(); d.pages = [{ id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'x' }] }]; delete d.revisions
    const w = await windows(d, false)
    await w.p.evaluate((files) => {
      const dt = new DataTransfer()
      for (const [n, b] of files) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n))
      DataTransferItem.prototype.webkitGetAsEntry = () => null
      document.querySelector('.sp-main').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, files.map(([n, b]) => [n, Buffer.from(b).toString('base64')]))
    const n = await w.p.waitForFunction(() => window.bento.doc.pages.length > 1, null, { timeout: 8000 }).then(() => w.p.evaluate(() => window.bento.doc.pages.length), () => 0)
    ok(n > 1, `${name} comes in (${n} pages)`)
    await w.p.waitForTimeout(400)
    const where = await w.p.evaluate(() => { const hit = [...document.querySelectorAll('img[src="x"]')].length; return hit })
    ok(!where, `${name}: nothing of it in the report`)
    await w.p.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await look(w, name)
    await w.close()
  }
} catch (e) { ok(false, `the rig stopped: ${String(e?.message ?? e).split('\n')[0]}`) } finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
