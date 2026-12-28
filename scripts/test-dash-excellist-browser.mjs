#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT AN EXCEL FILE LOST, AS A LIST (dash/src/excellist.ts). Of an import: what counts otherwise stands in the strip and first in the
// list, never folded, and the list can be opened again later. Before an export it is asked, if something counts otherwise or is left out;
// Cancel writes nothing; "Do not ask again" holds until something else would be lost.
//
//   node scripts/test-dash-excellist-browser.mjs      (needs dash/dist-single)

import { createRequire, registerHooks } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
const { exportXlsx } = await import('../dash/src/xlsx.ts'), { readZip, writeZip } = await import('../dash/src/zip.ts')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const eq = (got, want, m) => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) failures++; console.log(`  ${a === b ? 'ok  ' : 'FAIL'}  ${m}${a === b ? '' : `: got ${a?.slice(0, 400)}, wanted ${b?.slice(0, 300)}`}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-list-'))
const file = (doc) => { const f = join(dir, `${doc.docId}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(doc).replace(/</g, '\\u003c')}\n</script>`)); return `file://${f}` }
const grid = (cells, more = {}) => ({ id: 'g', name: 'Sheet', kind: 'canvas', cells, ...more }), book = (docId, sheets) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), errors = []
try {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1300, height: 850 } }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
  const open = async (url) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); return p }
  const list = (p) => p.evaluate(() => [...document.querySelectorAll('.dxl-group')].map((g) => [g.className.split(' ').at(-1), g.querySelector('h3, summary').textContent, g.tagName === 'DIV' || g.open, g.querySelectorAll('li').length]))
  const strip = (p) => p.evaluate(() => [...document.querySelectorAll('.dx-findings .dx-f')].map((x) => x.innerText.trim()))

  console.log('an import')
  {
    // a rule that points at cells, macros, a hidden sheet, a link into the workbook, two pictures; and a sheet's name with markup in it
    const nasty = 'S <img src=x onerror=window.ran=1>', x = await exportXlsx(book('x', [grid({ A1: { v: 'a' } }, { name: nasty.slice(0, 30) }), { ...grid({ A1: { v: 1 } }, { name: 'Away' }), id: 'h', excelState: 'hidden' }]))
    const z = await readZip(x.bytes), dec = new TextDecoder(), enc = new TextEncoder(), sheet = 'xl/worksheets/sheet1.xml'
    const bytes = await writeZip([...[...z].map(([name, data]) => ({ name, data: name === sheet ? enc.encode(dec.decode(data).replace('</sheetData>', '</sheetData><dataValidations count="1"><dataValidation type="list" sqref="A1:A9"><formula1>$H$1:$H$5</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A1" location="Away!A1"/></hyperlinks>')) : data })), { name: 'xl/vbaProject.bin', data: enc.encode('x') }, { name: 'xl/media/image1.png', data: enc.encode('x') }])
    const p = await open(file(book('imp', [grid({ A1: { v: 1 } })])))
    await p.evaluate(([b64]) => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'Budget.xlsx')); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, [Buffer.from(bytes).toString('base64')])
    await p.waitForFunction(() => window.bento.doc.sheets.length > 1, null, { timeout: 8000 }); await p.waitForTimeout(200)
    const s = await strip(p); eq([s.length, /data validation rule/.test(s[1]), /Different numbers or rules: 1 · Not carried over: 3 · Kept, but changed: \d/.test(s[2])], [3, true, true], `the strip has what checks otherwise, and how many there are of the rest (${s.at(-1)?.slice(0, 90)})`)
    await p.getByRole('button', { name: 'Show the list' }).click(); const l = await list(p); eq(l.map((g) => [g[0], g[2]]), [['dxl-differs', true], ['dxl-gone', true], ['dxl-changed', true]], 'the list: what differs first')
    eq([await p.evaluate(() => window.ran ?? 0), await p.locator('.dxl-list img').count()], [0, 0], 'a name in it is text')
    await p.keyboard.press('Escape'); eq(await p.locator('.dxl-list').count(), 0, 'Escape closes it')
    await p.keyboard.press('ControlOrMeta+k'); await p.keyboard.type('last Excel import', { delay: 15 }); await p.waitForTimeout(150); await p.keyboard.press('Enter'); await p.waitForTimeout(200); eq((await list(p)).length, 3, 'and it opens again from the commands'); await p.close()
  }

  console.log('\nmany of a kind, and the author')
  {
    const x = await exportXlsx({ ...book('m', Array.from({ length: 9 }, (_, i) => ({ ...grid({ A1: { v: i } }, { name: `S${i}` }), id: `s${i}`, ...(i ? { excelState: 'hidden' } : {}) }))), meta: { author: 'Ada <b>Co' } }), drop = (p, b64) => p.evaluate(([b64]) => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'Many.xlsx')); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, [b64]), b64 = Buffer.from(x.bytes).toString('base64')
    const p = await open(file(book('many', [grid({})]))); await drop(p, b64); await p.waitForFunction(() => window.bento.doc.sheets.length > 1, null, { timeout: 8000 }); await p.waitForTimeout(200)
    eq(await p.evaluate(() => window.bento.doc.meta?.author), 'Ada <b>Co', 'an empty workbook takes the author over')
    await p.getByRole('button', { name: 'Show the list' }).click()
    const more = () => p.evaluate(() => { const d = [...document.querySelectorAll('.dxl-changed li details')].find((x) => /hidden in Excel/.test(x.textContent)); return [d?.querySelector('summary').textContent, d?.querySelectorAll('li').length] })
    const g = p.locator('.dxl-changed > summary'); if (!(await p.evaluate(() => document.querySelector('.dxl-changed').open))) await g.click()
    const m = await more(); eq([m[0], m[1]], ['And 5 more of this kind', 5], 'eight hidden sheets: three, and how many more')
    for (const s of await p.locator('.dxl-changed li details summary').all()) await s.click(); eq((await p.evaluate(() => document.querySelector('.dxl-changed').innerText.match(/is hidden in Excel/g).length)), 8, 'and each is there')
    eq(await p.locator('.dxl-list b').count(), 0, 'the author’s name is text'); await p.close()
    const q = await open(file(book('own', [grid({ A1: { v: 1 } })]))); await drop(q, b64); await q.waitForFunction(() => window.bento.doc.sheets.length > 1, null, { timeout: 8000 }); eq(await q.evaluate(() => window.bento.doc.meta?.author ?? null), null, 'one with something in it does not'); await q.close()
  }

  console.log('\nan export')
  {
    const url = file(book('exp', [grid({ A1: { v: 1 } }, { protect: { mode: 'warn' } })])), p = await open(url), got = []; p.on('download', (d) => got.push(d.suggestedFilename()))
    const go = async () => { await p.evaluate(() => document.querySelector('[data-act="export-xlsx"]').click()); await p.waitForTimeout(700) }, asked = () => p.locator('.dxl-go').count()
    await go(); eq([await asked(), got.length, (await list(p)).map((g) => g[0])], [1, 0, ['dxl-gone']], 'something is left out: it is asked first, and nothing is written yet')
    await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(300); await go(); await p.keyboard.press('Escape'); await p.waitForTimeout(300); eq([got.length, await asked()], [0, 0], 'Cancel and Escape: no file')
    await go(); await p.locator('.dxl-go').click(); await p.waitForTimeout(500); eq(got.length, 1, 'Download: the file')
    await go(); eq(await asked(), 1, 'the next time it is asked again'); await p.locator('.dxl-card input[type=checkbox]').check(); await p.locator('.dxl-go').click(); await p.waitForTimeout(500); eq(got.length, 2, 'the file, and do not ask again')
    await go(); eq([await asked(), got.length], [0, 3], 'and it is not')
    await p.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'p', sheet: { id: 'p', name: '2025', kind: 'pivot', pivot: { from: 'g', rows: [], cols: [], values: [] } } })); await go(); eq([await asked(), got.length], [1, 3], 'until something else would be lost'); await p.locator('.dxl-card input[type=checkbox]').check(); await p.locator('.dxl-go').click(); await p.waitForTimeout(500)
    await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'p', props: { name: '2026' } })); await go(); eq([await asked(), got.length], [1, 4], 'also another one whose name is almost the same'); await p.keyboard.press('Escape'); await p.close()
    const q = await open(file(book('fine', [grid({ A1: { v: 1 } })]))), all = []; q.on('download', (d) => all.push(1)); await q.evaluate(() => document.querySelector('[data-act="export-xlsx"]').click()); await q.waitForTimeout(700); eq([await q.locator('.dxl-go').count(), all.length], [0, 1], 'nothing lost, nothing asked'); await q.close()
  }
  eq(errors, [], 'no page errors')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
