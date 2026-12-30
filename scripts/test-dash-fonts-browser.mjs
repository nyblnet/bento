#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// FONTS AND SIZES in the built shell (dash/src/fonts.ts): how large the letters are and where they stand, measured on the page; rows that
// grow and go down again; the Cell panel and Ctrl+5; and a font's name from somebody else that asks for nothing.
//
//   node scripts/test-dash-fonts-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const eq = (got, want, m) => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-fonts-'))
const file = (doc) => { const f = join(dir, `${doc.docId}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(doc).replace(/</g, '\\u003c')}\n</script>`)); return `file://${f}` }
const EVIL = ["x';background:url(https://example.com/a)", 'x"onmouseover="window.hit=1"', 'x</style><img src=https://example.com/b onerror=window.hit=1>', 'url(https://example.com/c)', "x'}@import url(https://example.com/d);"]
const book = (docId, cells, more = {}) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets: [{ id: 'g', name: 'Sheet', kind: 'canvas', cells: { A1: { v: 'a' }, ...cells }, ...more },
  { id: 'd', name: 'Data', kind: 'table', rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }], data: { a: { enc: 'raw', v: ['p', 'q'] } }, cells: { 'a:1': { size: 40, font: 'Georgia', strike: true } } }] })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), errors = [], asked = []
try {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1300, height: 850 } }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => { if (/^(file|data|blob):/.test(r.request().url())) return r.continue(); if (!/^https:\/\/bento\.page\/releases\//.test(r.request().url())) asked.push(r.request().url()); return r.abort() })
  const open = async (d) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.accept().catch(() => {})); await p.goto(file(d)); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A1"]')); return p }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`), wait = (p) => p.waitForTimeout(90), go = async (p, k, to) => { await cell(p, k).click({ position: { x: 5, y: 5 } }); if (to) await cell(p, to).click({ modifiers: ['Shift'], position: { x: 5, y: 5 } }); await wait(p) }
  const key = async (p, ...l) => { for (const k of l) await p.keyboard.press(k); await wait(p) }, at = (p, k) => p.evaluate((k) => window.bento.doc.sheets[0].cells[k] ?? null, k), rows = (p) => p.evaluate(() => window.bento.doc.sheets[0].rows ?? {})
  /** the letters themselves: how high the line is, and how far from the top and the bottom of the cell */
  const ink = (p, k) => cell(p, k).evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e.querySelector('.dg-v')); const l = [...r.getClientRects()], c = e.getBoundingClientRect(), t = Math.min(...l.map((x) => x.top)), b = Math.max(...l.map((x) => x.bottom)); return { h: b - t, w: Math.max(...l.map((x) => x.right)) - Math.min(...l.map((x) => x.left)), top: t - c.top, low: c.bottom - b, cell: c.height } })

  console.log('how it looks')
  {
    const p = await open(book('look', { B1: { v: 'Title' }, B2: { v: 'Title', size: 22 }, B3: { v: 'Title', size: 22, font: 'Courier New' }, D5: { v: 'mid' }, E5: { v: 'top', valign: 'top' }, F5: { v: 'low', valign: 'bottom' }, G5: { v: 'one\ntwo', wrap: true }, H5: { v: 'one\ntwo', wrap: true, valign: 'bottom' }, I5: { v: 'one\ntwo', wrap: true, valign: 'middle' }, D7: { v: 'joined', valign: 'bottom' }, B9: { v: 123456789, size: 24 } }, { rows: { 2: 40, 3: 40, 5: 100, 9: 40 }, merges: [{ r0: 6, c0: 3, r1: 9, c1: 4 }], cols: { B: 150 } })); await cell(p, 'B1').waitFor(); await p.waitForTimeout(300)
    const [a, b, c] = [await ink(p, 'B1'), await ink(p, 'B2'), await ink(p, 'B3')]
    eq([Math.abs(b.w / a.w - 2) < 0.1, c.w > b.w * 1.1, b.h <= 41], [true, true, true], `twice the size is twice as wide, another font is another width (${[a, b, c].map((x) => Math.round(x.w))})`)
    const [mid, top, low] = [await ink(p, 'D5'), await ink(p, 'E5'), await ink(p, 'F5')]
    eq([Math.abs(mid.top - mid.low) < 6, top.top < 8 && top.low > 60, low.low < 8 && low.top > 60], [true, true, true], `in the middle, at the top, at the bottom of a high row (${[mid, top, low].map((x) => Math.round(x.top))})`)
    const [g, h, i] = [await ink(p, 'G5'), await ink(p, 'H5'), await ink(p, 'I5')]
    eq([g.top < 8, h.low < 10, Math.abs(i.top - i.low) < 8], [true, true, true], 'several lines too')
    const m = await p.locator('.dg-merge[data-key="D7"]').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e.querySelector('.dg-v')); return e.getBoundingClientRect().bottom - r.getBoundingClientRect().bottom }); eq(m < 8, true, 'and a merged cell')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasSizes', sheet: 'g', cols: { B: 60 } })); await wait(p); eq(/^#+$/.test(await cell(p, 'B9').innerText()), true, 'a large number that does not fit is ####, and never cut')
    await p.locator('.dx-tab', { hasText: 'Data' }).first().click(); await wait(p)
    const d = await p.locator('.dg-row[data-row="0"] .dg-cell[data-col="a"]').evaluate((e) => ({ h: e.getBoundingClientRect().height, px: parseFloat(getComputedStyle(e).fontSize), line: getComputedStyle(e).textDecorationLine })), usual = await p.locator('.dg-row[data-row="1"] .dg-cell[data-col="a"]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize)); eq([d.h, d.px <= usual * 1.3, d.line], [20, true, 'line-through'], 'in a dataset, whose rows are all alike, no larger than the row holds')
    await p.close()
  }

  console.log('chosen in the panel, and by key')
  {
    const p = await open(book('panel', { C3: { v: 'Title' }, D3: { v: 'x', font: 'Zapfino' } })); await go(p, 'C3')
    if (!await p.locator('.dp-row', { hasText: 'Font size' }).count()) await key(p, 'ControlOrMeta+1')
    const row = (t) => p.locator('.dp-row', { hasText: t }).first(), size = row('Font size').locator('input')
    await size.fill('24'); await size.press('Enter'); await wait(p); eq([(await at(p, 'C3')).size, (await ink(p, 'C3')).cell, (await ink(p, 'C3')).h <= 45, await rows(p)], [24, 44, true, {}], 'a size: the row grows with it, and that is no entry in the file')
    await go(p, 'C3'); await key(p, 'ControlOrMeta+z'); eq([(await at(p, 'C3')).size ?? null, (await ink(p, 'C3')).cell], [null, 20], 'one undo takes back both')
    await key(p, 'ControlOrMeta+y'); await go(p, 'C3'); await size.fill('14'); await size.press('Enter'); await wait(p); eq((await ink(p, 'C3')).cell, 26, 'smaller again: the row goes down too')
    await p.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: 1 })); await wait(p); await go(p, 'C4'); await size.fill('28'); await size.press('Enter'); await wait(p); eq([(await ink(p, 'C4')).cell, (await ink(p, 'D4')).cell], [51, 51], 'also after a row was put in above'); await p.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: -1 })); await wait(p)
    await go(p, 'C3'); await size.fill(''); await size.press('Enter'); await wait(p); eq([(await at(p, 'C3')).size ?? null, await rows(p)], [null, {}], 'the usual size is no entry in the file')
    await size.fill('5000'); await size.press('Enter'); await wait(p); eq((await at(p, 'C3')).size, 409, 'no larger than Excel’s largest'); await go(p, 'A1'); await key(p, 'ControlOrMeta+z')
    await go(p, 'C3'); const face = row('Font').locator('select'); await face.focus(); eq((await face.locator('option').allTextContents()).includes('Zapfino'), true, 'the workbook’s own fonts are in the list'); await face.selectOption('Georgia'); await wait(p); eq((await at(p, 'C3')).font, 'Georgia', 'a font')
    await row('Vertical alignment').locator('select').selectOption('top'); await wait(p); eq((await at(p, 'C3')).valign, 'top', 'where it stands')
    await go(p, 'C3', 'D3'); await key(p, 'Control+5'); eq([(await at(p, 'C3')).strike, (await at(p, 'D3')).strike], [true, true], 'Ctrl+5 strikes both out'); await key(p, 'Control+5'); eq([(await at(p, 'C3')).strike ?? null, (await at(p, 'D3')).strike ?? null], [null, null], '…and not any more')
    await go(p, 'F9'); await size.fill('20'); await size.press('Enter'); await wait(p); await go(p, 'F9'); await p.keyboard.type('later'); await key(p, 'Enter'); eq([await at(p, 'F9'), (await ink(p, 'F9')).cell], [{ size: 20, v: 'later' }, 37], 'an empty cell has a size too, and what is typed there has it')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasSizes', sheet: 'g', rows: { 12: 30 } })); await go(p, 'C12'); await size.fill('36'); await size.press('Enter'); await wait(p); eq((await rows(p))['12'], 30, 'a height that somebody has set stays')
    { const g = await p.locator('[data-rgrip="11"]').boundingBox(); await p.mouse.dblclick(g.x + g.width / 2, g.y + g.height / 2); await wait(p); eq([(await rows(p))['12'] ?? null, (await ink(p, 'C12')).cell], [null, 66], '…until the row’s edge is double-clicked: as high as its text again'); await go(p, 'A1'); await key(p, 'ControlOrMeta+z'); eq((await rows(p))['12'], 30, 'and one undo has it back') }
    await p.close()
  }

  console.log('on paper')
  {
    const p = await open(book('paper', { B2: { v: 'Title', size: 22, font: 'Georgia', strike: true, italic: true, valign: 'bottom' }, B3: { v: 'Title' } }, { rows: { 2: 44 } })); await go(p, 'A1'); await p.evaluate(() => { window.print = () => {} }); await key(p, 'ControlOrMeta+p'); await p.locator('.dx-print-card button', { hasText: /^Print/ }).last().click(); await p.waitForTimeout(400); await p.emulateMedia({ media: 'print' })
    const td = await p.evaluate(() => { const l = [...document.querySelectorAll('#dx-print .dxpr-cv td')].filter((e) => e.textContent.startsWith('Title')).slice(0, 2).map((e) => ({ s: getComputedStyle(e), h: e.getBoundingClientRect().height })); return l.map((x) => ({ px: parseFloat(x.s.fontSize), f: x.s.fontFamily.includes('Georgia'), d: x.s.textDecorationLine, i: x.s.fontStyle, v: x.s.verticalAlign })) })
    eq(td.length ? [Math.abs(td[0].px / td[1].px - 2) < 0.05, td[0].f, td[0].d, td[0].i, td[0].v] : td, [true, true, 'line-through', 'italic', 'bottom'], 'as on the screen')
    await p.close()
  }

  {
    const p = await open(book('cut', { B1: { v: 123456789, size: 24 }, B2: { v: 1234567 }, B3: { v: '2026-01-02', format: 'yyyy-mm-dd', size: 20 }, B4: { v: 'a long text that is cut, as ever' }, B5: { v: 'low', size: 48 }, B6: { v: 0.1234567891 } }, { cols: { B: 90 }, rows: { 5: 20 } })); await go(p, 'A1'); await p.evaluate(() => { window.print = () => {} }); await key(p, 'ControlOrMeta+p'); await p.locator('.dx-print-card button', { hasText: /^Print/ }).last().click(); await p.waitForTimeout(400); await p.emulateMedia({ media: 'print' })
    const td = await p.evaluate(() => [...document.querySelectorAll('#dx-print .dxpr-cv tbody tr')].map((r) => { const d = r.querySelectorAll('td')[2]; return { t: d.textContent, cut: d.scrollWidth > d.clientWidth + 1, h: r.getBoundingClientRect().height } }))
    eq([td[0].t, td[1].t, td[2].t, td[5].t.length > 5 && !td[5].cut], ['####', '1234567', '####', true], `a number or a day that does not fit on paper is ####, and never cut short (${td[5].t})`); eq(td[4].h < 24, true, 'and a low row stays low'); await p.close()
  }

  {
    const day = (r, v, size, more) => ({ [`E${r}`]: { v, format: 'yyyy-mm-dd', ...(size ? { size } : {}), ...more } }), at = (r) => ['2026-12-27', '2026-11-11', '2026-10-01'][r % 3]
    const days = Object.assign({}, ...Array.from({ length: 24 }, (_, i) => day(i + 12, at(i), i % 2 ? 18 : 0, i % 4 > 1 ? { bold: true } : {})))
    const p = await open(book('joined', { A1: { v: 'Report', size: 28, bold: true }, A5: { v: 'One row', size: 24 }, A6: { v: 'one\ntwo', wrap: true }, ...days }, { cols: { A: 200, E: 78 }, merges: [{ r0: 0, c0: 0, r1: 2, c1: 1 }, { r0: 4, c0: 0, r1: 4, c1: 2 }, { r0: 5, c0: 0, r1: 5, c1: 2 }] })); await p.waitForTimeout(200)
    const high = (r) => p.locator(`.dg-row[data-row="${r}"]`).first().evaluate((e) => e.getBoundingClientRect().height); eq([await high(0), await high(4), await high(5)], [20, 44, 20], 'a title merged across one row makes it higher; over several rows it has room')
    await go(p, 'D8'); await p.evaluate(() => { window.print = () => {} })
    for (const w of [66, 70, 74, 78, 82, 86, 90, 110, 116, 120, 124, 128]) {
      await p.evaluate((E) => window.bento.commit({ op: 'setCanvasSizes', sheet: 'g', cols: { E } }), w); await go(p, 'D8'); await key(p, 'ControlOrMeta+p'); await p.locator('.dx-print-card button', { hasText: /^Print/ }).last().click(); await p.waitForTimeout(150); await p.emulateMedia({ media: 'print' })
      const got = await p.evaluate(() => { const tr = [...document.querySelectorAll('#dx-print .dxpr-cv tbody tr')], w = (d) => { const r = document.createRange(); r.selectNodeContents(d); return r.getBoundingClientRect() }, of = (t) => { const d = [...document.querySelectorAll('#dx-print .dxpr-cv td')].find((x) => x.textContent === t); return w(d).height <= d.getBoundingClientRect().height + 1 }; return { cut: tr.flatMap((r) => [...r.querySelectorAll('td')].filter((d) => /^\d{4}-/.test(d.textContent) && d.scrollWidth > d.clientWidth)).map((d) => d.textContent), whole: [of('Report'), of('One row')] } })
      if (w === 66) eq(got.whole, [true, true], 'and on paper both are whole'); if (got.cut.length || w === 128) eq([w, got.cut], [w, []], 'no day on paper that only just does not fit is cut short'); await p.emulateMedia({ media: 'screen' }); await p.keyboard.press('Escape'); await wait(p)
    }
    await p.close()
  }

  console.log('a name from somebody else')
  {
    const p = await open(book('evil', Object.fromEntries(EVIL.map((font, i) => [`B${i + 1}`, { v: `t${i}`, font, size: '40;x', valign: '"><b>' }])))); await go(p, 'B2'); await p.locator('.dp-row', { hasText: 'Font' }).first().locator('select').focus().catch(() => {}); await key(p, 'ControlOrMeta+p'); await p.waitForTimeout(300)
    eq([await p.evaluate(() => window.hit ?? 0), asked, await p.evaluate(() => [...document.querySelectorAll('.dg-cell')].filter((e) => /url|@import/.test(e.getAttribute('style') ?? '')).length)], [0, [], 0], 'asks for nothing, runs nothing and draws nothing')
    eq(await p.evaluate(() => Object.values(window.bento.doc.sheets[0].cells).filter((c) => c.font).length), EVIL.length, '…and is still in the workbook'); await p.close()
  }
  eq(errors, [], 'no error in the page')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
