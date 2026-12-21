// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Page setup on real paper — the built shell, printed to PDF by Chromium.
//
//   npm run build:single --prefix dash && node scripts/test-dash-pagesetup-browser.mjs
//
// node scripts/test-dash-pagesetup.ts pins the model, the markup and the xlsx
// mapping. This proves what only a print engine can: that the setup reaches
// PAPER. Each job goes through the real Print dialog (window.print is stubbed;
// the printout it mounts is printed with page.pdf, which honours the same
// `@page` rules), and the PDF is read back PAGE BY PAGE — page size from the
// MediaBox, page text from the content streams through each font's ToUnicode
// map (a small reader below: no pdf.js is installed anywhere in this repo).
//
// What is measured, not read back from a style:
//   - Page setup is reachable from the Print dialog and commits to the sheet;
//   - landscape gives a page wider than tall; Legal gives 8.5 x 14 in;
//   - ROWS TO REPEAT AT TOP: the title row's text is on page 2 (and is NOT
//     there without the setting — the control);
//   - "Page &P of &N" prints the right numbers on every page;
//   - FIT ALL COLUMNS: the last column's heading is on page 1 (and is not,
//     without it); FIT SHEET ON ONE PAGE: one page holding the last row;
//   - PRINT AREA set from the selection: rows and columns outside it are not
//     on the paper; headings off removes the letters and row numbers;
//   - a hostile header is printed as text and breaks nothing.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/

/** Thrown to end the run after a FAIL row that leaves nothing else to test. */
class Stop extends Error {}

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

// --- a minimal PDF text reader (Skia/Chromium output) ------------------------
// Objects by regex, Flate streams inflated, pages in /Kids order, text from
// Tj/TJ strings mapped through the font's ToUnicode CMap. Enough for Skia's
// output; not a general PDF parser.
function pdfPages(buf) {
  const s = buf.toString('latin1')
  const objs = new Map()
  const re = /(\d+)\s+0\s+obj\b/g
  let m
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length
    const end = s.indexOf('endobj', start)
    const body = s.slice(start, end)
    const si = body.indexOf('stream')
    let dict = body, stream = null
    if (si >= 0 && /^\s*<</.test(body)) {
      dict = body.slice(0, si)
      let off = start + si + 6
      if (s[off] === '\r') off++
      if (s[off] === '\n') off++
      const es = s.lastIndexOf('endstream', end)
      let raw = buf.subarray(off, es)
      if (/\/FlateDecode/.test(dict)) { try { raw = inflateSync(raw) } catch { try { raw = inflateSync(raw.subarray(0, raw.length - 1)) } catch {} } }
      stream = raw.toString('latin1')
    }
    objs.set(Number(m[1]), { dict, stream })
    re.lastIndex = end
  }
  const ref = (txt, key) => { const r = new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`).exec(txt); return r ? Number(r[1]) : null }
  const root = ref(s.slice(s.lastIndexOf('trailer')), 'Root') ?? [...objs].find(([, o]) => /\/Type\s*\/Catalog/.test(o.dict))[0]
  const pagesRoot = ref(objs.get(root).dict, 'Pages')
  const pages = []
  const walk = (n) => {
    const o = objs.get(n)
    if (/\/Type\s*\/Pages/.test(o.dict)) {
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o.dict)[1]
      for (const k of kids.matchAll(/(\d+)\s+0\s+R/g)) walk(Number(k[1]))
    } else pages.push(n)
  }
  walk(pagesRoot)
  const dictOf = (txt, key) => {
    // inline << >> or ref
    const i = txt.indexOf(`/${key}`)
    if (i < 0) return ''
    const rest = txt.slice(i + key.length + 1).trimStart()
    if (rest.startsWith('<<')) {
      let depth = 0, j = 0
      for (; j < rest.length; j++) {
        if (rest.startsWith('<<', j)) { depth++; j++ } else if (rest.startsWith('>>', j)) { depth--; j++; if (!depth) break }
      }
      return rest.slice(0, j + 1)
    }
    const r = /^(\d+)\s+0\s+R/.exec(rest)
    return r ? objs.get(Number(r[1]))?.dict ?? '' : ''
  }
  const cmaps = new Map()
  const cmapOf = (fontObj) => {
    if (cmaps.has(fontObj)) return cmaps.get(fontObj)
    const f = objs.get(fontObj)
    const tu = ref(f.dict, 'ToUnicode')
    const map = new Map(); let bytes = 1
    const hex2s = (h) => { let o = ''; for (let i = 0; i < h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return o }
    if (tu) {
      const c = objs.get(tu).stream
      for (const b of c.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const e of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) { bytes = e[1].length / 2; map.set(parseInt(e[1], 16), hex2s(e[2])) }
      for (const b of c.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const e of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
        bytes = e[1].length / 2
        const lo = parseInt(e[1], 16), hi = parseInt(e[2], 16)
        if (e[4]) { const base = parseInt(e[4], 16); for (let k = lo; k <= hi; k++) map.set(k, String.fromCodePoint(base + k - lo)) }
        else { const arr = [...e[5].matchAll(/<([0-9A-Fa-f]+)>/g)]; for (let k = lo; k <= hi; k++) if (arr[k - lo]) map.set(k, hex2s(arr[k - lo][1])) }
      }
    }
    const r = { map, bytes }
    cmaps.set(fontObj, r)
    return r
  }
  return pages.map((pn) => {
    const p = objs.get(pn)
    const box = /\/MediaBox\s*\[\s*([\d.\s-]+)\]/.exec(p.dict)[1].trim().split(/\s+/).map(Number)
    const res = dictOf(p.dict, 'Resources')
    const fonts = dictOf(res, 'Font')
    const fontRefs = new Map([...fonts.matchAll(/\/([\w.+-]+)\s+(\d+)\s+0\s+R/g)].map((x) => [x[1], Number(x[2])]))
    const cm = /\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/.exec(p.dict)
    const contents = cm ? [...cm[1].matchAll(/(\d+)\s+0\s+R/g)].map((x) => objs.get(Number(x[1])).stream).join('\n') : ''
    let font = null, out = ''
    const tok = /\/([\w.+-]+)\s+[-\d.]+\s+Tf|<([0-9A-Fa-f\s]*)>|\(((?:\\.|[^\\)])*)\)|\b(ET|Td|TD|Tm|T\*)\b/g
    let t
    while ((t = tok.exec(contents))) {
      if (t[1]) { font = fontRefs.has(t[1]) ? cmapOf(fontRefs.get(t[1])) : null; continue }
      if (t[4]) { out += '\n'; continue }
      if (t[2] !== undefined && font) {
        const h = t[2].replace(/\s/g, ''); const step = font.bytes * 2
        for (let i = 0; i < h.length; i += step) out += font.map.get(parseInt(h.slice(i, i + step), 16)) ?? ''
      } else if (t[3] !== undefined && font) {
        for (const ch of t[3].replace(/\\(.)/g, '$1')) out += font.map.get(ch.charCodeAt(0)) ?? ch
      }
    }
    return { width: box[2] - box[0], height: box[3] - box[1], text: out }
  })
}

// Skia positions glyphs one at a time in places (tabular figures) and emits a
// private-use code for some spacing glyphs, so text is compared with both gone.
// Every value the checks look for ends in "z", so no concatenation of two
// neighbouring cells can fake one.
const norm = (s) => s.replace(/[\s\uE000-\uF8FF]+/g, '')

// --- the workbook --------------------------------------------------------------
const COLS = 14
const ROWS = 120
const head = ['Region', 'Amount', 'Notes']
while (head.length < COLS - 1) head.push(`Col${head.length + 1}`)
head.push('LastCol')
const cells = {}
const L = (c) => String.fromCharCode(65 + c)
head.forEach((h, c) => { cells[`${L(c)}1`] = { v: h, bold: true } })
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    cells[`${L(c)}${r + 2}`] = { v: c === 0 ? `R${String(r + 1).padStart(3, '0')}z` : (r + 1) * 10 + c }
  }
}
const cols = {}
for (let c = 0; c < COLS; c++) cols[L(c)] = 160

const dir = mkdtempSync(join(tmpdir(), 'dash-pagesetup-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx0 = await browser.newContext()
  await ctx0.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  await ctx0.routeWebSocket(/.*/, (ws) => ws.close())
  const p0 = await ctx0.newPage()
  await p0.goto('file://' + SHELL)
  await p0.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  const base = await p0.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await ctx0.close()

  const d = structuredClone(base)
  delete d.collab
  d.docId = 'zq-pagesetup-rig'
  d.title = 'Budget'
  d.sheets.push({ id: 'zq-ledger', name: 'Ledger', kind: 'canvas', cells, cols })
  const shell = readFileSync(SHELL, 'utf8')
  const json = JSON.stringify(d).replace(/</g, '\\u003c')
  const out = shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + json + '\n</scr' + 'ipt>')
  if (out === shell) throw new Error('splice failed')
  const f = join(dir, 'pagesetup.bento.html')
  writeFileSync(f, out)

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const fetched = []
  await ctx.routeWebSocket(/.*/, (ws) => { fetched.push('WS ' + ws.url()); ws.close() })
  await ctx.route('**/*', (route) => {
    const u = route.request().url()
    if (/^(file|data|blob):/.test(u)) return route.continue()
    fetched.push(u); return route.abort()
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('file://' + f)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await page.evaluate(() => { localStorage.removeItem('bento-dash-print'); window.print = () => { window.__zqPrinted = (window.__zqPrinted || 0) + 1 } })
  await page.locator('.dx-tab', { hasText: 'Ledger' }).first().click()
  await page.waitForSelector('.dg-cell[data-key="A1"]')

  const setup = () => page.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 'zq-ledger').pageSetup ?? null)
  const commitSetup = (ps) => page.evaluate((ps) => window.bento.commit(ps
    ? { op: 'setSheetProps', sheet: 'zq-ledger', props: { pageSetup: ps } }
    : { op: 'setSheetProps', sheet: 'zq-ledger', props: {}, drop: ['pageSetup'] }), ps)

  let jobs = 0
  /** The Print dialog, as a reader reaches it: Data ▸ Print… */
  const openPrint = async () => {
    await page.click('[data-dd="data"]')
    await page.click('[data-act="print"]')
    await page.waitForSelector('.dx-print-card')
  }

  /** Print through the real dialog and read the PDF back. */
  const printPdf = async () => {
    await page.evaluate(() => document.getElementById('dx-print')?.remove())
    await openPrint()
    const before = await page.evaluate(() => window.__zqPrinted || 0)
    await page.locator('.dx-print-card .dx-ask-go').click()
    await page.waitForFunction((n) => (window.__zqPrinted || 0) > n, before)
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
    const pages = pdfPages(pdf)
    if (process.env.ZQ_DUMP) writeFileSync(join(process.env.ZQ_DUMP, `job${++jobs}.pdf`), pdf)
    if (process.env.ZQ_DUMP) pages.forEach((p, i) => console.log(`--- page ${i + 1}`, Math.round(p.width), Math.round(p.height), norm(p.text).length))
    return pages
  }

  // ---- the control: no page setup
  const plain = await printPdf()
  ok(plain.length >= 2, `control: the sheet prints on several pages (${plain.length})`)
  ok(plain.length >= 2 && !norm(plain[1].text).includes('Region'),
    'control: without print titles, the header row is NOT on page 2')
  ok(!norm(plain[0].text).includes('LastCol'),
    'control: without fitting, the last column is NOT on page 1 (it continues on a later page)')

  // ---- the dialog: Print → Page setup… → landscape, rows 1:1, a footer
  await openPrint()
  // A FAIL row, not a crash, when the button is missing: this is the row an
  // older build fails, and it must say so rather than time out.
  const hasSetup = await page.waitForSelector('.dx-print-card .dx-print-setup', { timeout: 3000 }).then(() => true, () => false)
  ok(hasSetup, 'the Print dialog offers Page setup…')
  if (!hasSetup) throw new Stop()
  await page.click('.dx-print-card .dx-print-setup')
  await page.waitForSelector('.dx-pgs-card')
  ok(await page.locator('.dx-pgs-card [data-pgs="printArea"]').count() === 1, 'Page setup opens from the Print dialog, with a print area for a spreadsheet')
  await page.selectOption('.dx-pgs-card [data-pgs="orientation"]', 'landscape')
  await page.fill('.dx-pgs-card [data-pgs="titleRows"]', '1:1')
  await page.selectOption('.dx-pgs-card [data-pgs="footer"]', '&CPage &P of &N')
  await page.click('.dx-pgs-card [data-pgs="ok"]')
  await page.waitForSelector('.dx-print-card')
  ok(await page.locator('.dx-print-card [data-pgs="own"]').count() === 1, 'back in the Print dialog, it says the sheet has its own setup')
  await page.locator('.dx-print-card button', { hasText: 'Cancel' }).click()
  const ps1 = await setup()
  ok(ps1 && ps1.orientation === 'landscape' && ps1.titleRows === '1:1' && ps1.footer === '&CPage &P of &N',
    `OK commits the setup to the sheet (${JSON.stringify(ps1)})`)

  const land = await printPdf()
  ok(land.length >= 2 && land.every((p) => p.width > p.height), `landscape: every page is wider than tall (${land.map((p) => `${Math.round(p.width)}x${Math.round(p.height)}`).join(', ')})`)
  ok(land.length >= 2 && norm(land[1].text).includes('Region') && norm(land[1].text).includes('LastCol') === norm(land[0].text).includes('LastCol'),
    'print titles: the header row prints again on page 2')
  ok(land.length >= 3 && norm(land[2].text).includes('Region'), 'print titles: …and on page 3')
  const n = land.length
  ok(land.every((p, i) => norm(p.text).includes(`Page${i + 1}of${n}`)),
    `footer: every page reads "Page i of ${n}"`)
  ok(norm(land[0].text).includes('R001z') && !norm(land[1].text).includes('R001z'),
    'the first data row prints once, on page 1')

  // ---- undo takes the whole setup back in one step
  await page.evaluate(() => window.bento.undo())
  ok(await setup() === null, 'one undo removes the whole page setup')
  await page.evaluate(() => window.bento.redo())

  // ---- fit all columns on one page, through the dialog
  await openPrint()
  await page.click('.dx-print-card .dx-print-setup')
  await page.waitForSelector('.dx-pgs-card')
  const scaleH = () => page.evaluate(() => document.querySelector('.dx-pgs-card [data-pgs="scale"]').getBoundingClientRect().height)
  const hiddenH = await scaleH()
  await page.selectOption('.dx-pgs-card [data-pgs="scaling"]', 'custom')
  const shownH = await scaleH()
  ok(hiddenH === 0 && shownH > 0, `the custom % field shows only for Custom scale (${hiddenH}px, then ${shownH}px)`)
  await page.selectOption('.dx-pgs-card [data-pgs="scaling"]', 'fitCols')
  await page.click('.dx-pgs-card [data-pgs="ok"]')
  await page.waitForSelector('.dx-print-card')
  await page.locator('.dx-print-card button', { hasText: 'Cancel' }).click()
  const fitc = await printPdf()
  ok(norm(fitc[0].text).includes('LastCol') && norm(fitc[0].text).includes('Region'),
    'fit all columns: the first AND the last column are on page 1')
  ok(fitc.length >= 1 && fitc.every((p) => !norm(p.text).includes('Columns')),
    'fit all columns: no continuation block ("Columns x–y of z")')

  // ---- fit sheet on one page
  await commitSetup({ fitWidth: 1, fitHeight: 1 })
  const one = await printPdf()
  ok(one.length === 1, `fit sheet on one page: exactly one page (${one.length})`)
  ok(one.length && norm(one[0].text).includes('R120z') && norm(one[0].text).includes('LastCol'),
    'fit sheet on one page: the last row and the last column are on it')

  // ---- Legal paper, portrait
  await commitSetup({ paper: 'legal', orientation: 'portrait', scale: 50 })
  const legal = await printPdf()
  ok(legal.length && Math.abs(legal[0].width - 612) < 2 && Math.abs(legal[0].height - 1008) < 2,
    `Legal portrait is 8.5 x 14 in (${Math.round(legal[0].width)}x${Math.round(legal[0].height)}pt)`)

  // ---- print area from the selection
  await commitSetup(null)
  await page.click('.dg-cell[data-key="A1"]')
  await page.click('.dg-cell[data-key="B10"]', { modifiers: ['Shift'] })
  await openPrint()
  await page.click('.dx-print-card .dx-print-setup')
  await page.waitForSelector('.dx-pgs-card')
  await page.click('.dx-pgs-card [data-pgs="printArea-sel"]')
  const areaText = await page.inputValue('.dx-pgs-card [data-pgs="printArea"]')
  ok(areaText === 'A1:B10', `"Use selection" fills the print area from the selection (${areaText})`)
  await page.uncheck('.dx-pgs-card [data-pgs="headings"]')
  await page.click('.dx-pgs-card [data-pgs="ok"]')
  await page.waitForSelector('.dx-print-card')
  await page.locator('.dx-print-card button', { hasText: 'Cancel' }).click()
  const area = await printPdf()
  const at = norm(area.map((p) => p.text).join(''))
  ok(area.length === 1 && at.includes('R009z') && !at.includes('R010z'), 'print area: row 10 is the last row printed')
  ok(at.includes('Amount') && !at.includes('Notes'), 'print area: column B is the last column printed')
  const heads = await page.evaluate(() => document.querySelectorAll('#dx-print .dxpr-g').length)
  ok(heads === 0, `headings off: no row numbers or column letters in the printout (${heads})`)

  // ---- a header from the file is text, never CSS
  await commitSetup({ header: '&C"}body{display:none}@page{size:1mm 1mm' })
  const hostile = await printPdf()
  ok(hostile.length >= 2 && hostile.every((p) => p.width > 500), 'a hostile header cannot resize the page')
  ok(norm(hostile[0].text).includes('R001z') && norm(hostile[0].text).includes(norm('"}body{display:none}')),
    'a hostile header prints as its own text, and the sheet still prints')

  ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
  // The app's own update check (kernel/src/update.ts, on a timer) is not the
  // document's doing; everything else — a header, a footer — must fetch nothing.
  const docFetched = fetched.filter((u) => u !== 'https://bento.page/releases/dash/manifest.json')
  ok(docFetched.length === 0, `nothing the document holds reached the network (${docFetched.join(', ')})`)
  await ctx.close()
} catch (e) {
  if (!(e instanceof Stop)) throw e
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILURE(S)`); process.exit(1) }
