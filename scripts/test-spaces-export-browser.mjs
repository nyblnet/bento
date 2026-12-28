// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces EXPORTS in the built shell — triggered from the app's own menus
// with trusted input, the downloads captured and OPENED.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-export-browser.mjs
//
// The writers are proved in node (scripts/test-spaces-export.ts). What only a
// browser can show is everything around them, and each check here is a
// measurement of a downloaded file, never a read-back of what the code meant:
//
//   · a board's ⋯ → "Export as PNG" downloads a PNG whose pixel size is twice
//     the board's FULL width (every lane, including the ones scrolled out of
//     view on screen) and whose pixels are not blank;
//   · a timeline's ⋯ → "Export as SVG" downloads native vectors (no
//     foreignObject) that parse as SVG, carry the issue titles as text and
//     reference nothing on the network;
//   · Save ▾ → "Export page as HTML…" downloads a page that, opened in its own
//     tab, runs no script, makes no request, has the right headings, shows
//     every picture decoded, and resolves every internal link to an element;
//   · Save ▾ → "Export page as Word (.docx)…" downloads a ZIP python's zipfile
//     tests clean, whose XML parts all parse, with Heading styles and pictures;
//   · in a DARK app the block picture is dark (what the reader sees) while a
//     page export's drawing is light (a document is printed and mailed).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const tmp = mkdtempSync(join(tmpdir(), 'bento-export-browser-'))
const SHOTS = process.env.SHOT_DIR || ''

// a 6×4 orange PNG (the same picture the node rig builds byte by byte)
const PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAECAIAAAAiZtkUAAAAEklEQVR4nGP4vowBDaHziRYCANcPJrkYviKlAAAAAElFTkSuQmCC'

/** The space under test: the starter, plus one page made to exercise every export. */
function testDoc(base) {
  const b = (id, type, extra = {}) => ({ id, type, html: '', ...extra })
  const issue = (id, title, status, start, due) => ({
    id, title, parent: 'xt',
    blocks: [
      b(`${id}-s`, 'prop', { key: 'status', value: status, html: `Status: ${status}` }),
      b(`${id}-a`, 'prop', { key: 'start', value: start, html: `Start: ${start}` }),
      b(`${id}-d`, 'prop', { key: 'due', value: due, html: `Due: ${due}` }),
      b(`${id}-p`, 'p', { html: `Body of ${title}` }),
    ],
  })
  const doc = structuredClone(base)
  doc.assets = { ...(doc.assets ?? {}), xtpic: PNG_URI }
  doc.pages.unshift(
    {
      id: 'xt', title: 'Export test',
      blocks: [
        b('x1', 'p', { html: 'Intro with <b>bold</b>, <a href="#p/xt-a">a link to Alpha</a> and <a href="https://example.com/">the web</a>.' }),
        b('x2', 'h1', { html: 'Section one' }),
        b('x3', 'bullet', { html: 'outer' }),
        b('x4', 'bullet', { html: 'inner', parent: 'x3' }),
        b('x5', 'number', { html: 'first' }),
        b('x6', 'number', { html: 'second' }),
        b('x7', 'todo', { html: 'done thing', done: true }),
        b('x8', 'h2', { html: 'Section two' }),
        b('x9', 'table', { rows: [['Name', 'Value'], ['a', '1'], ['b', '2']], html: 'Name · Value<br>a · 1<br>b · 2' }),
        b('x10', 'image', { src: 'asset:xtpic', alt: 'orange', caption: 'A picture' }),
        b('x11', 'h3', { html: 'Section three' }),
        b('xv', 'view', { html: 'Work', layout: 'board', source: { under: 'xt' } }),
        b('xg', 'view', { html: 'Plan', layout: 'gantt', source: { under: 'xt' } }),
      ],
    },
    // a separate page, so the page exports above keep their own count of drawings
    {
      id: 'xp', title: 'Pictures test',
      blocks: [
        b('xy', 'view', { html: 'Shelf', layout: 'gallery', source: { under: 'xt' } }),
        b('xc', 'view', { html: 'Dates', layout: 'calendar', source: { under: 'xt' } }),
      ],
    },
    issue('xt-a', 'Alpha task', 'todo', '2026-03-02', '2026-03-09'),
    issue('xt-b', 'Beta task', 'doing', '2026-03-05', '2026-03-20'),
    issue('xt-c', 'Gamma task', 'done', '2026-03-01', '2026-03-04'),
  )
  doc.home = 'xt'
  return doc
}

/** Open the .docx the way any zip reader would, and parse every XML part. */
const DOCX_PY = `
import sys, zipfile, xml.dom.minidom
z = zipfile.ZipFile(sys.argv[1])
bad = z.testzip()
names = z.namelist()
xmlbad = []
for n in names:
    if n.endswith('.xml') or n.endswith('.rels'):
        try: xml.dom.minidom.parseString(z.read(n))
        except Exception as e: xmlbad.append(n)
d = z.read('word/document.xml').decode('utf-8')
heads = all(('w:val="Heading%d"' % i) in d for i in (1, 2, 3))
media = len([n for n in names if n.startswith('word/media/')])
print('|'.join([str(bad), names[0], str(len(xmlbad)), str(d.count('<w:drawing>')), str(heads), str(media), str('Alpha task' in d)]))
`

const pngSize = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) })

/** Open a downloaded picture in the page and count what it paints. */
async function pixels(page, buf, mime) {
  return page.evaluate(async ({ b64, mime }) => {
    const img = new Image()
    img.src = `data:${mime};base64,${b64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth; c.height = img.naturalHeight
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const corner = [d[0], d[1], d[2]]
    let differ = 0
    const colours = new Set()
    for (let i = 0; i < d.length; i += 4 * 7) {
      if (Math.abs(d[i] - corner[0]) + Math.abs(d[i + 1] - corner[1]) + Math.abs(d[i + 2] - corner[2]) > 24) differ++
      colours.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4))
    }
    return { w: c.width, h: c.height, differ, colours: colours.size, corner, luma: 0.2126 * corner[0] + 0.7152 * corner[1] + 0.0722 * corner[2] }
  }, { b64: buf.toString('base64'), mime })
}

async function openBlockMenu(page, blockId) {
  const blk = page.locator(`.sp-main [data-block-id="${blockId}"]`).first()
  await blk.scrollIntoViewIfNeeded()
  await blk.hover()
  const grip = blk.locator(':scope > .sp-gutter button[aria-label="Block options"]')
  await grip.waitFor({ state: 'visible' })
  await grip.click()
  await page.locator('.bkm-open .bkm-menu').last().waitFor({ state: 'visible' })
}

/** A menu row by name — present (a row of its own) or the section stops. */
async function menuRow(page, name, where) {
  const row = page.getByRole('menuitem', { name, exact: true })
  const there = await row.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)
  ok(there, `${where} offers "${name}"`)
  if (!there) throw new Error(`no "${name}" row`)
  return row
}

/** One part of the rig: whatever goes wrong inside it is a FAIL row, never a crash. */
async function section(name, fn) {
  try { await fn() } catch (e) {
    failures++; checks++
    console.log(`  FAIL  ${name}: ${String(e?.message ?? e).split('\n')[0]}`)
    await page0?.keyboard.press('Escape').catch(() => {})
  }
}
let page0 = null

async function download(page, trigger) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), trigger()])
  const file = join(tmp, `${checks}-${dl.suggestedFilename()}`)
  await dl.saveAs(file)
  return { name: dl.suggestedFilename(), file, buf: readFileSync(file) }
}

async function saveMenuRow(page, label) {
  await page.locator('.sp-bar button[aria-label="Save as… — copy, new space, password"]').click()
  const row = await menuRow(page, label, 'Save ▾')
  await row.click()
  await page.locator('[aria-modal="true"]').last().waitFor({ state: 'visible' })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const scheme of ['light', 'dark']) {
    console.log(`\n${scheme}\n`)
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: scheme, acceptDownloads: true })
    await context.route(/^https?:/, (r) => r.abort())
    const page = await context.newPage()
    page0 = page
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(SHELL)
    await page.waitForFunction(() => window.bento?.doc)
    ok(await page.evaluate(() => document.visibilityState === 'visible'), 'the page under test is visible (rAF and layout run)')
    const base = await page.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
    ok(await page.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(testDoc(base))), 'the test space loads')
    await page.locator('.sp-treelink', { hasText: 'Export test' }).first().click()
    await page.locator('.sp-main [data-block-id="xv"] .sp-col').first().waitFor({ state: 'visible' })
    const before = await page.evaluate(() => JSON.stringify(window.bento.doc))

    // ——— a board as a PNG ———
    await section('a board as PNG', async () => {
      const live = await page.evaluate(() => {
        const bl = document.querySelector('.sp-main [data-block-id="xv"]')
        const board = bl.querySelector('.sp-board')
        const lanes = [...board.querySelectorAll('.sp-col')]
        const l = lanes[0].getBoundingClientRect(), r = lanes[lanes.length - 1].getBoundingClientRect()
        return { lanes: lanes.length, extent: Math.round(r.right - l.left), shown: Math.round(board.clientWidth), h: Math.round(bl.getBoundingClientRect().height) }
      })
      await openBlockMenu(page, 'xv')
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `export-menu-${scheme}.png`) })
      const pngRow = await menuRow(page, 'Export as PNG', 'a board\'s ⋯')
      const png = await download(page, () => pngRow.click())
      const sz = pngSize(png.buf)
      ok(png.name === 'Work.png' && png.buf.subarray(1, 4).toString() === 'PNG', `a board's ⋯ → Export as PNG downloads a PNG named for the view (${png.name})`)
      // + 32: the 16px margin a picture keeps on each side (exportimage.ts PAD)
      ok(live.extent > live.shown && sz.w / 2 >= live.extent + 32 && sz.w / 2 <= live.extent + 32 + 8,
        `the picture is 2× and holds EVERY lane, the ones scrolled out of view too, plus its margin (${sz.w}px = 2 × ${sz.w / 2}; lanes span ${live.extent}px, ${live.shown}px shown on screen)`)
      ok(sz.h / 2 > live.h * 0.6 && sz.h / 2 < live.h * 1.6, `its height is the board's (${sz.h / 2}px vs ${live.h}px on screen)`)
      const px = await pixels(page, png.buf, 'image/png')
      ok(px.differ > 500 && px.colours > 12, `it is not blank: ${px.differ} sampled pixels off the ground, ${px.colours} colours`)
      ok(scheme === 'dark' ? px.luma < 80 : px.luma > 200, `a block picture keeps the reader's theme (${scheme}: ground luma ${Math.round(px.luma)})`)
      if (SHOTS) writeFileSync(join(SHOTS, `export-board-${scheme}.png`), png.buf)
    })

    // ——— a timeline as SVG (native vectors) and as PNG — once: vectors have no theme to test ———
    if (scheme === 'light') await section('a timeline as SVG and PNG', async () => {
      await openBlockMenu(page, 'xg')
      const svgRow = await menuRow(page, 'Export as SVG', 'a timeline\'s ⋯')
      const svg = await download(page, () => svgRow.click())
      const text = svg.buf.toString('utf8')
      const parsed = await page.evaluate((s) => {
        const d = new DOMParser().parseFromString(s, 'image/svg+xml')
        return { err: !!d.querySelector('parsererror'), root: d.documentElement.localName, w: d.documentElement.getAttribute('width'), texts: [...d.querySelectorAll('text')].map((t) => t.textContent).join('|') }
      }, text)
      ok(svg.name === 'Plan.svg' && !parsed.err && parsed.root === 'svg' && +parsed.w > 100, `a timeline's ⋯ → Export as SVG is a well-formed SVG (${svg.name}, ${parsed.w}px wide)`)
      ok(!/foreignObject/.test(text) && /<rect/.test(text) && /Alpha task/.test(parsed.texts) && /Beta task/.test(parsed.texts), 'native vectors: bars as <rect>, the issue titles as <text>, no foreignObject')
      ok(!/<script|\son\w+=|url\(\s*["']?https?:|href="https?:/i.test(text), 'no script, no handler, nothing on the network')
      await openBlockMenu(page, 'xg')
      const gRow = await menuRow(page, 'Export as PNG', 'a timeline\'s ⋯')
      const gpng = await download(page, () => gRow.click())
      const gpx = await pixels(page, gpng.buf, 'image/png')
      ok(gpx.w > 400 && gpx.differ > 200, `the timeline as PNG: ${gpx.w}×${gpx.h}, ${gpx.differ} sampled pixels drawn`)
    })

    // ——— a gallery and a calendar as SVG, the copy measured where it lands ———
    if (scheme === 'light') await section('a gallery and a calendar as SVG', async () => {
      await page.locator('.sp-treelink', { hasText: 'Pictures test' }).first().click()
      await page.locator('.sp-main [data-block-id="xy"] .sp-gcard').first().waitFor({ state: 'visible' })
      await openBlockMenu(page, 'xy')
      const gal = await download(page, async () => (await menuRow(page, 'Export as SVG', 'a gallery\'s ⋯')).click())
      await openBlockMenu(page, 'xc')
      const cal = await download(page, async () => (await menuRow(page, 'Export as SVG', 'a calendar\'s ⋯')).click())
      const viewer = await context.newPage()
      // a gallery card with no cover draws its own figure UNDER the page's
      // letter: in the picture the figure must fill the card's picture slot and
      // the letter sit at its centre, as on screen — read from the laid-out SVG
      await viewer.goto(pathToFileURL(gal.file).href)
      const cards = await viewer.evaluate(() => {
        const out = []
        for (const svg of document.querySelectorAll('foreignObject svg')) {
          const shot = svg.parentElement
          const s = shot.getBoundingClientRect(), g = svg.getBoundingClientRect()
          const letter = [...shot.children].find((n) => n !== svg && /^\S{1,2}$/.test(n.textContent.trim()))
          const l = letter?.getBoundingClientRect()
          out.push({ fill: Math.abs(g.width - s.width) <= 2 && Math.abs(g.height - s.height) <= 2, centred: !!l && Math.abs((l.left + l.width / 2) - (s.left + s.width / 2)) <= 4 })
        }
        return out
      })
      ok(cards.length === 3 && cards.every((c) => c.fill && c.centred),
        `a gallery's SVG: each generated cover fills its card's picture slot with the letter centred over it (${cards.map((c) => `${c.fill ? 'fills' : 'SHRUNK'}/${c.centred ? 'centred' : 'OFF-CENTRE'}`).join(', ')})`)
      // what paper does not carry a picture does not: the month arrows and the
      // Today button are print-hidden controls, and they stay out
      await viewer.goto(pathToFileURL(cal.file).href)
      const calText = await viewer.evaluate(() => document.querySelector('foreignObject')?.textContent ?? '')
      ok(/2026/.test(calText) && !/[‹›]/.test(calText) && !/Today/.test(calText),
        `a calendar's SVG keeps its month and drops the controls paper drops (arrows: ${/[‹›]/.test(calText) ? 'PRESENT' : 'none'}, Today button: ${/Today/.test(calText) ? 'PRESENT' : 'none'})`)
      await viewer.close()
      await page.locator('.sp-treelink', { hasText: 'Export test' }).first().click()
      await page.locator('.sp-main [data-block-id="xv"] .sp-col').first().waitFor({ state: 'visible' })
    })

    // ——— the page as HTML ———
    await section('the page as HTML', async () => {
      await saveMenuRow(page, 'Export page as HTML…')
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `export-dialog-${scheme}.png`) })
      await page.locator('[aria-modal="true"] .sp-export-kids').check()
      ok(/4 page\(s\)/.test(await page.locator('[aria-modal="true"] .sp-export-summary').textContent()), 'the dialog counts the page and its three sub-pages')
      const html = await download(page, () => page.locator('[aria-modal="true"] button', { hasText: /^Export$/ }).click())
      ok(html.name === 'Export-test.html', `Save ▾ → Export page as HTML… downloads ${html.name}`)
      const reader = await context.newPage()
      const requests = []
      reader.on('request', (r) => { if (!r.url().startsWith('data:') && r.url() !== pathToFileURL(html.file).href) requests.push(r.url()) })
      const ranScript = []
      reader.on('console', (m) => ranScript.push(m.text()))
      await reader.goto(pathToFileURL(html.file).href)
      await reader.waitForLoadState('load')
      const shown = await reader.evaluate(async () => {
        await Promise.all([...document.images].map((i) => i.decode().catch(() => null)))
        return {
          scripts: document.scripts.length,
          handlers: [...document.querySelectorAll('*')].flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name)).map((a) => a.name)).length,
          title: document.querySelector('h1.title')?.textContent,
          heads: [...document.querySelectorAll('article h1:not(.title), article h2, article h3')].map((h) => `${h.localName}:${h.textContent}`),
          titles: [...document.querySelectorAll('h1.title')].map((h) => h.textContent),
          images: [...document.images].map((i) => ({ ok: i.complete && i.naturalWidth > 0, data: i.src.startsWith('data:'), drawn: i.classList.contains('drawn'), w: i.naturalWidth })),
          internal: [...document.querySelectorAll('a[href^="#"]')].map((a) => !!document.getElementById(a.getAttribute('href').slice(1))),
          alpha: !!document.querySelector('a[href="#p2"]') && document.getElementById('p2')?.querySelector('h1.title')?.textContent,
          nested: !!document.querySelector('ul > li > ul > li'),
          table: document.querySelectorAll('table tr').length,
        }
      })
      ok(shown.scripts === 0 && shown.handlers === 0 && ranScript.length === 0, `the HTML runs nothing: ${shown.scripts} scripts, ${shown.handlers} handlers, ${ranScript.length} console lines`)
      ok(requests.length === 0, `opening it makes no request (${requests.join(' ') || 'none'})`)
      ok(shown.title === 'Export test' && shown.titles.length === 4, `the page and its sub-pages, each titled (${shown.titles.join(' · ')})`)
      ok(shown.heads.join('|') === 'h1:Section one|h2:Section two|h3:Section three', `the right headings, in order (${shown.heads.join(' · ')})`)
      ok(shown.images.length >= 3 && shown.images.every((i) => i.ok && i.data), `every picture is a data: URI and decodes (${shown.images.length}: the photo, the board, the timeline)`)
      ok(shown.images.filter((i) => i.drawn).length === 2, 'the board and the timeline came across as drawings')
      ok(shown.internal.length >= 4 && shown.internal.every(Boolean), `every internal link resolves to an element in the file (${shown.internal.length})`)
      ok(shown.alpha === 'Alpha task', 'the link to a sub-page lands on that sub-page')
      ok(shown.nested && shown.table === 3, 'nested list and table')
      // the page export's drawing is LIGHT, whatever the app shows
      const fig = await reader.evaluate(() => document.querySelector('img.drawn')?.src ?? '')
      const figBuf = Buffer.from(fig.slice(fig.indexOf(',') + 1), 'base64')
      const figPx = await pixels(page, figBuf, fig.slice(5, fig.indexOf(';')))
      ok(figPx.luma > 200 && figPx.differ > 100, `a page export draws its board in the light palette even in a ${scheme} app (ground luma ${Math.round(figPx.luma)})`)
      // a drawing wider than the column keeps its own size on screen and
      // scrolls, as the board does in the app; on paper it is fitted to the page
      const fit = async () => reader.evaluate(() => {
        const img = document.querySelector('[id] img.drawn, .fig img.drawn')
        const fig = img.closest('.fig'), col = img.closest('article').getBoundingClientRect().width
        return { shown: Math.round(img.getBoundingClientRect().width), own: +img.getAttribute('width'), col: Math.round(col), scrolls: fig.scrollWidth > fig.clientWidth + 1 }
      })
      const scr = await fit()
      ok(scr.own > scr.col && Math.abs(scr.shown - scr.own) <= 1 && scr.scrolls,
        `on screen the wide board is drawn at its own size and scrolls (${scr.shown}px of its ${scr.own}px in a ${scr.col}px column)`)
      await reader.emulateMedia({ media: 'print' })
      const prn = await fit()
      ok(prn.shown <= prn.col + 1 && !prn.scrolls, `on paper it is fitted to the page (${prn.shown}px in ${prn.col}px)`)
      await reader.emulateMedia({ media: 'screen' })
      if (SHOTS) {
        await reader.setViewportSize({ width: 1100, height: 1400 })
        await reader.screenshot({ path: join(SHOTS, `export-html-${scheme}.png`) })
      }
      await reader.close()
    })

    // ——— the page as Word — once: a .docx has no theme ———
    if (scheme === 'light') await section('the page as Word', async () => {
      await saveMenuRow(page, 'Export page as Word (.docx)…')
      await page.locator('[aria-modal="true"] .sp-export-kids').check()
      const docx = await download(page, () => page.locator('[aria-modal="true"] button', { hasText: /^Export$/ }).click())
      ok(docx.name === 'Export-test.docx' && docx.buf.subarray(0, 2).toString() === 'PK', `Save ▾ → Export page as Word (.docx)… downloads a ZIP (${docx.name}, ${docx.buf.length} bytes)`)
      const py = spawnSync('python3', ['-I', '-c', DOCX_PY, docx.file], { encoding: 'utf8' })
      const f = py.stdout.trim().split('|')
      ok(py.status === 0 && f[0] === 'None', `python's zipfile tests it clean (${py.status === 0 ? f[0] : `exit ${py.status}: ${(py.stderr || String(py.error ?? '')).trim().slice(-200)}`})`)
      ok(f[1] === '[Content_Types].xml' && f[2] === '0', `content types first, every XML part parses (${f[2]} bad)`)
      ok(+f[3] >= 3 && +f[5] >= 3 && f[4] === 'True' && f[6] === 'True', `Heading 1–3, the sub-pages, and ${f[3]} pictures (photo, board, timeline) with ${f[5]} media parts`)
    })

    ok(await page.evaluate(() => JSON.stringify(window.bento.doc)) === before, 'exporting changed nothing in the space')
    ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
    await context.close()
  }
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
