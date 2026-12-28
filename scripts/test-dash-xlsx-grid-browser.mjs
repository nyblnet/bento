// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// An Excel model opened through the REAL import door of the built shell lands
// as a SPREADSHEET: a bold header where Excel had it, and a live =SUM that
// recomputes when a cell it reads is edited — then goes back out as .xlsx with
// the formula still a formula.
//
//   npm run build:single --prefix dash && node scripts/test-dash-xlsx-grid-browser.mjs
//
// node scripts/test-dash-xlsx-grid.ts holds the full import/export table; this
// rig proves the toolbar's Import Excel button, the grid's paint and the
// editor reach it. Before the change the same file arrived as a DATASET: the
// title became a column name, B6's =SUM a data row, and nothing was bold.
import { NO_NET } from './lib/dash-no-net.mjs'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeZip, readZip } from '../dash/src/zip.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

// ---- a small Excel model, as real .xlsx bytes
const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const enc = new TextEncoder()
const shared = ['Budget 2026', 'Item', 'Amount', 'Rent', 'Food', 'Total']
const s = (ref, i, st) => `<c r="${ref}"${st ? ` s="${st}"` : ''} t="s"><v>${i}</v></c>`
const n = (ref, v, st) => `<c r="${ref}"${st ? ` s="${st}"` : ''}><v>${v}</v></c>`
const parts = [
  ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/></Types>'],
  ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
  ['xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="Model" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `<Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="${R}/sharedStrings" Target="sharedStrings.xml"/>` +
    `<Relationship Id="rId3" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
  ['xl/sharedStrings.xml', `<?xml version="1.0"?><sst xmlns="${M}">${shared.map((x) => `<si><t>${x}</t></si>`).join('')}</sst>`],
  ['xl/styles.xml', `<?xml version="1.0"?><styleSheet xmlns="${M}"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>` +
    '<fonts><font><sz val="11"/></font><font><b/><sz val="11"/></font></fonts>' +
    '<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders><border/></borders><cellXfs><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>'],
  ['xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="${M}"><sheetData>` +
    `<row r="1">${s('A1', 0, 1)}</row>` +
    `<row r="3">${s('A3', 1, 1)}${s('B3', 2, 1)}</row>` +
    `<row r="4">${s('A4', 3)}${n('B4', 1200, 2)}</row>` +
    `<row r="5">${s('A5', 4)}${n('B5', 300.5, 2)}</row>` +
    `<row r="6">${s('A6', 5, 1)}<c r="B6" s="2"><f>SUM(B4:B5)</f><v>1500.5</v></c></row>` +
    '</sheetData></worksheet>'],
]
const dir = mkdtempSync(join(tmpdir(), 'dash-xlsx-grid-'))
const file = join(dir, 'model.xlsx')
writeFileSync(file, await writeZip(parts.map(([name, x]) => ({ name, data: enc.encode(x) }))))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', acceptDownloads: true })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))

  // ---- the real door: the toolbar's Import Excel, through the file chooser
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.evaluate(() => document.querySelector('[data-act="import-xlsx"]').click()),
  ])
  await fc.setFiles(file)
  await page.waitForFunction(() => window.bento.doc.sheets.some((x) => x.name === 'Model'))
  await page.waitForTimeout(300)
  const sheet = await page.evaluate(() => window.bento.doc.sheets.find((x) => x.name === 'Model'))
  ok(sheet.kind === 'canvas', `the worksheet arrived as a SPREADSHEET (kind ${sheet.kind}), not a dataset`)
  ok(sheet.cells.B6?.f === '=SUM(B4:B5)', `B6 holds the live formula at its own address (${JSON.stringify(sheet.cells.B6)})`)
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF is not throttled)')

  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const textAt = (row, col) => cellAt(row, col).evaluate((el) => el.textContent.trim())
  ok(await textAt(0, 0) === 'Budget 2026', `A1 shows the title (${await textAt(0, 0)})`)
  const weight = await cellAt(2, 1).evaluate((el) => Number(getComputedStyle(el).fontWeight))
  ok(await textAt(2, 1) === 'Amount' && weight >= 600, `the header B3 "Amount" is painted BOLD (font-weight ${weight})`)
  const plain = await cellAt(3, 0).evaluate((el) => Number(getComputedStyle(el).fontWeight))
  ok(plain < 600, `…and an ordinary cell is not (control: font-weight ${plain})`)
  ok(await textAt(5, 1) === '$1,500.50', `=SUM shows Excel's total in Excel's format (${await textAt(5, 1)})`)

  // ---- edit an input: the total follows
  await cellAt(4, 1).click()
  await page.keyboard.type('800')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  ok(await textAt(5, 1) === '$2,000.00', `typing 800 into B5 recomputes the =SUM to $2,000.00 (got ${await textAt(5, 1)})`)

  // ---- and out again as .xlsx, the formula still a formula
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => document.querySelector('[data-act="export-xlsx"]').click()).then(() => page.locator('.dxl-go').click({ timeout: 4000 }).catch(() => {})) /* (the list of what Excel does not have, if there is one) */,
  ])
  const zip = await readZip(new Uint8Array(await (await import('node:fs/promises')).readFile(await dl.path())))
  const names = [...zip.keys()].filter((k) => k.startsWith('xl/worksheets/sheet'))
  const sheets = names.map((k) => new TextDecoder().decode(zip.get(k)))
  ok(sheets.some((x) => x.includes('<f>SUM(B4:B5)</f>') && x.includes('<c r="A1"')),
    `the .xlsx export writes the spreadsheet as a worksheet with B6's =SUM (${names.length} worksheets)`)
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
