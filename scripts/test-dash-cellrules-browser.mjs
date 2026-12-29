#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CONDITIONAL FORMATS ON A SPREADSHEET in the built shell (dash/src/cellrules.ts): what is drawn, as the page has it; the panel; the
// clipboard, the fill handle and undo; on paper; rules whose texts are somebody else's; and how long 10,000 rows take.
//
//   node scripts/test-dash-cellrules-browser.mjs      (needs dash/dist-single)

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
const dir = mkdtempSync(join(tmpdir(), 'dash-cellrules-'))
const file = (doc) => { const f = join(dir, `${doc.docId}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(doc).replace(/</g, '\\u003c')}\n</script>`)); return `file://${f}` }
const rules = (l) => Object.fromEntries(l.map(([ref, rule], i) => [`cfRule:r${i}`, { n: i + 1, ref, rule }])), column = (c, l, from = 1) => Object.fromEntries(l.map((v, i) => [`${c}${i + from}`, { v }]))
const book = (docId, cells, l = [], more = {}) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets: [{ id: 'g', name: 'Sheet', kind: 'canvas', cells, ...rules(l), ...more }] })
const RED = { bg: '#ff0000' }, R = 'rgb(255, 0, 0)', NONE = 'rgba(0, 0, 0, 0)'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), errors = [], asked = []
try {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1300, height: 850 } }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {}); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => { if (/^(file|data|blob):/.test(r.request().url())) return r.continue(); if (!/^https:\/\/bento\.page\/releases\//.test(r.request().url())) asked.push(r.request().url()); return r.abort() })
  const open = async (d) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.accept().catch(() => {})); await p.goto(file(d)); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A1"]')); await p.waitForTimeout(150); return p }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`).last(), wait = (p) => p.waitForTimeout(90), go = async (p, k, to) => { await cell(p, k).click({ position: { x: 5, y: 5 } }); if (to) await cell(p, to).click({ modifiers: ['Shift'], position: { x: 5, y: 5 } }); await wait(p) }
  const key = async (p, ...l) => { for (const k of l) await p.keyboard.press(k); await wait(p) }, stored = (p) => p.evaluate(() => Object.entries(window.bento.doc.sheets[0]).filter(([k]) => k.startsWith('cfRule:')).map(([, v]) => [v.ref, v.rule.f ?? v.rule.kind]))
  const css = (p, k) => cell(p, k).evaluate((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, ink: s.color, bold: +s.fontWeight >= 600, it: s.fontStyle === 'italic' } })
  /** which of these cells are red */
  const red = (p, ...l) => p.evaluate(([l, R]) => l.filter((k) => { const e = [...document.querySelectorAll(`.dg-cell[data-key="${k}"]`)].pop(); return e && getComputedStyle(e).backgroundColor === R }).join(' '), [l, R])

  console.log('how it looks')
  {
    const p = await open(book('look', { ...column('A', [10, 20, 30, 40]), ...column('B', [0, 50, 100, 'x']), ...column('C', [1, 2, 3, 4]), D1: { v: 5, bg: '#00ff00', color: '#0000ff' }, D3: { v: 9 }, D4: { f: '=A4*2' } }, [
      ['A1:A4', { kind: 'cellValue', op: '>', value: 25, style: { ...RED, color: '#ffffff', bold: true, italic: true } }], ['B1:B4', { kind: 'dataBar', color: '#ff0000' }], ['C1:C4', { kind: 'iconSet', set: '3Arrows' }], ['D:D', { kind: 'cellValue', op: '>=', value: 5, style: RED }]], { merges: [{ r0: 2, c0: 3, r1: 2, c1: 4 }] }))
    eq([await css(p, 'A3'), (await css(p, 'A2')).bg], [{ bg: R, ink: 'rgb(255, 255, 255)', bold: true, it: true }, NONE], 'colours, bold and italic, where the rule is true')
    const bar = (k) => cell(p, k).evaluate((e) => { const b = e.querySelector('.dg-bar'); return b ? Math.round((b.getBoundingClientRect().width / e.getBoundingClientRect().width) * 100) : null })
    const [none, half, all, text] = [await bar('B1'), await bar('B2'), await bar('B3'), await bar('B4')]; eq([none ?? 0, half > 40 && half < 55, all > 85, text], [0, true, true, null], `a bar is as long as its number (${half} and ${all} per cent of the cell)`)
    eq(await p.evaluate(() => ['C1', 'C4'].map((k) => document.querySelector(`.dg-cell[data-key="${k}"] .dg-cfi`)?.dataset.cfi)), ['3Arrows/0', '3Arrows/2'], 'icons'); eq([await red(p, 'D1', 'D2', 'D3', 'D4'), (await css(p, 'D1')).ink], ['D1 D3 D4', 'rgb(0, 0, 255)'], 'a rule wins over the cell’s own colour, and leaves what it says nothing of; a merged cell and a result too')
    await go(p, 'A1'); await p.keyboard.type('90'); await key(p, 'Enter'); eq(await red(p, 'A1', 'A2', 'A3', 'A4'), 'A1 A3 A4', 'at once after an edit'); await go(p, 'A4'); await p.keyboard.type('1'); await key(p, 'Enter'); eq(await red(p, 'A4', 'D4'), '', '…of what a result comes from, too')
    await p.close()
  }

  console.log('in the panel')
  {
    const p = await open(book('panel', { ...column('A', [1, 2, 3, 4, 5, 6]), ...column('C', [1, 200, 3, 400, 5, 6]) })); await go(p, 'A1', 'A6'); if (!await p.locator('.dp-panel').count()) await key(p, 'ControlOrMeta+1')
    const row = (t) => p.locator('.dp-row').filter({ has: p.locator('label, .dp-label, span', { hasText: new RegExp(`^${t}$`) }) }).filter({ has: p.locator('input') }).first(), field = async (t, v) => { const i = row(t).locator('input').first(); await i.fill(v); await i.press('Enter'); await wait(p) }
    await p.evaluate(() => { for (const h of document.querySelectorAll('.dp-panel [aria-expanded="false"]')) if (/Conditional/.test(h.textContent)) h.click() }); await wait(p)
    const rule = p.locator('.dp-row select').filter({ has: p.locator('option[value="topN"]') }); await rule.selectOption('topN'); await wait(p); eq([await stored(p), await red(p, 'A6')], [[['A1:A6', 'topN']], ''], 'a rule for the cells that are selected')
    await rule.selectOption('formula'); await wait(p); eq(await stored(p), [['A1:A6', '=A1>0']], 'a formula starts with one for the first cell'); await field('Formula', '$C1>100'); eq(await stored(p), [['A1:A6', '=$C1>100']], '…without its = too')
    const lit = () => p.evaluate(() => ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B2', 'B4'].filter((k) => getComputedStyle(document.querySelector(`.dg-cell[data-key="${k}"]`)).backgroundColor !== 'rgba(0, 0, 0, 0)' && !document.querySelector(`.dg-cell[data-key="${k}"]`).matches('.is-sel, .dg-sel')).join(' ')); await go(p, 'B6'); eq(await lit(), 'A2 A4', 'each row by its own C')
    await go(p, 'A1'); await field('Applies to', 'nowhere'); eq([await stored(p), /no range/.test(await p.locator('.dp-panel').innerText())], [[['A1:A6', '=$C1>100']], true], 'what is no range is said, and changes nothing'); await field('Applies to', 'a2:b6'); eq(await stored(p), [['A2:B6', '=$C2>100']], 'another range: the formula is about the same cells as before')
    await go(p, 'A2'); await field('Formula', '=SUM('); eq(/problem with this formula/.test(await p.locator('.dp-panel').innerText()), true, 'half a formula is said'); await field('Formula', '=Other!A1>1'); eq(/cells of this sheet only/.test(await p.locator('.dp-panel').innerText()), true, 'and one of another sheet')
    await go(p, 'E9'); for (let i = 0; i < 3; i++) await key(p, 'ControlOrMeta+z'); eq(await stored(p), [['A1:A6', '=$C1>100']], 'undone, one by one'); await go(p, 'A1'); await rule.selectOption('none'); await wait(p); eq(await stored(p), [], 'and taken away'); await p.close()
  }

  {
    const p = await open(book('two', { ...column('A', [1, 2, 3, 4, 5, 2000]), ...column('B', [0.1, 0.6, 0.7]), D1: { v: 3 } }, [['A1:A6', { kind: 'cellValue', op: '>', value: 3, style: RED }]])); await go(p, 'A2', 'A5'); if (!await p.locator('.dp-panel').count()) await key(p, 'ControlOrMeta+1')
    await p.evaluate(() => { for (const h of document.querySelectorAll('.dp-panel [aria-expanded="false"]')) if (/Conditional/.test(h.textContent)) h.click() }); await wait(p)
    const kind = p.locator('.dp-row select').filter({ has: p.locator('option[value="topN"]') }), input = (t) => p.locator('.dp-row').filter({ has: p.locator('label, .dp-label, span', { hasText: new RegExp(`^${t}$`) }) }).filter({ has: p.locator('input') }).first().locator('input').first(), set = async (t, v) => { await input(t).fill(v); await input(t).press('Enter'); await wait(p) }, vals = () => p.evaluate(() => Object.entries(window.bento.doc.sheets[0]).filter(([k]) => k.startsWith('cfRule:')).map(([, v]) => [v.ref, v.rule.value ?? v.rule.f ?? v.rule.kind]))
    await p.getByRole('button', { name: 'Add another rule' }).click(); await wait(p); await set('Value', '99'); eq(await vals(), [['A1:A6', 3], ['A2:A5', 99]], 'another rule: it is the one that is open'); await go(p, 'A3'); await set('Value', '98'); eq(await vals(), [['A1:A6', 3], ['A2:A5', 98]], '…and stays open when another cell is selected')
    await set('Value', '1,000'); const a = (await vals())[1][1]; await set('Value', '50%'); const b = (await vals())[1][1]; await set('Value', '2026-01-15'); const c = (await vals())[1][1]; await set('Value', 'many'); eq([a, b, c, (await vals())[1][1], /compared as a text/.test(await p.locator('.dp-panel').innerText())], [1000, 0.5, '2026-01-15', 'many', true], 'values as they are typed in a cell; and what is none is said')
    await set('Value', '=$D$1'); eq((await vals())[1], ['A2:A5', '=A2>($D$1)'], 'a formula as a value: a formula rule, for its own first cell'); await set('Formula', '=A2>Limit'); eq(/cannot work out Limit/i.test(await p.locator('.dp-panel').innerText()), true, 'a name is no part of a rule, and that is said')
    await kind.selectOption('topN'); await wait(p); await kind.selectOption('formula'); await wait(p); eq((await vals())[1], ['A2:A5', '=A2>0'], 'a new formula begins with the cell of its own rule'); await p.getByRole('button', { name: 'Clear the rules of the selected cells' }).click(); await wait(p); eq((await vals()).map((x) => x[0]), ['A1:A2,A4:A6', 'A2,A4:A5'], 'the rules are taken away from the selected cell only')
    await p.locator('.dg-h[data-ci="1"]').first().click({ position: { x: 20, y: 6 } }); await wait(p); await kind.selectOption('cellValue'); await wait(p); eq((await vals())[2]?.[0], 'B:B', 'a column picked by its letter is the whole column'); await p.close()
  }
  {
    const p = await open(book('table', { A1: { v: 1 } }, [['A1:C9', { kind: 'cellValue', op: '>', value: 1, style: RED }], ['B4:B5', { kind: 'dataBar', color: '#0000ff' }], ['B4:B5', { kind: 'iconSet', set: '3Arrows' }]])); await p.evaluate(() => window.bento.commit({ op: 'setSheet', id: 't', sheet: { id: 't', name: 'T', tableName: 'T', kind: 'table', rids: [[1, 2]], steps: [], placed: { on: 'g', r: 2, c: 1 }, columns: [{ id: 'n', name: 'N', type: 'number' }], data: { n: { enc: 'raw', v: [1, 5] } } } })); await wait(p); eq(await red(p, 'B4', 'B5'), 'B5', 'cells of a table that lies on the sheet have it too, as in Excel')
    eq(await p.evaluate(() => { const e = document.querySelector('.dg-cell[data-key="B5"]'); return [e.querySelector('.dg-bar')?.getBoundingClientRect().width > 50, e.querySelector('.dg-cfi')?.dataset.cfi, e.querySelector('.dg-v').textContent] }), [true, '3Arrows/2', '5'], '…bars and icons as well')
    await go(p, 'B6'); await p.keyboard.type('7'); await key(p, 'Enter'); await go(p, 'F9'); eq([await red(p, 'B4', 'B5', 'B6'), (await stored(p))[0][0]], ['B5 B6', 'A1:C9'], 'a row that the table grows by'); await p.close()
    const w = await open(book('grows', { A1: { v: 'k' } }, [['B4:B5', { kind: 'cellValue', op: '>', value: 1, style: RED }]])); await w.evaluate(() => window.bento.commit({ op: 'setSheet', id: 't', sheet: { id: 't', name: 'T', tableName: 'T', kind: 'table', rids: [[1, 2]], steps: [], placed: { on: 'g', r: 2, c: 1 }, columns: [{ id: 'n', name: 'N', type: 'number' }], data: { n: { enc: 'raw', v: [1, 5] } } } })); await wait(w); await go(w, 'B6'); await w.keyboard.type('7'); await key(w, 'Enter'); await go(w, 'F9'); eq([await red(w, 'B4', 'B5', 'B6'), (await stored(w))[0][0]], ['B5 B6', 'B4:B6'], '…a rule for the whole column of the table grows with it, too'); await key(w, 'ControlOrMeta+z'); eq((await stored(w))[0][0], 'B4:B5', 'one undo takes both'); await w.close()
    const q = await open(book('slow', { A1: { v: 1 } }, [['A1:Z3000', { kind: 'formula', f: '=SUM(SEQUENCE(1000,1000)+A1)>1', style: RED }], ['A1', { kind: 'cellValue', op: '>', value: 0, style: { color: '#00ff00' } }]])); await q.waitForTimeout(3000); eq([(await css(q, 'A1')).ink, await red(q, 'A1', 'B2'), /takes too long/.test(await q.locator('body').innerText())], ['rgb(0, 255, 0)', '', true], 'a rule that would take minutes: the file opens, the other rules are there, and it is said'); await q.close()
  }

  console.log('moved, copied, filled')
  {
    const p = await open(book('move', { ...column('A', [1, 2, 3, 4, 5, 6]), ...column('D', [1, 9, 1, 9]) }, [['A1:A6', { kind: 'cellValue', op: '>', value: 4, style: RED }], ['D1:D4', { kind: 'formula', f: '=D1>$A$3', style: RED }]])); const all = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'B5', 'B6', 'B7']
    await p.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 2, count: 2 })); await wait(p); eq([await red(p, ...all), await stored(p)], ['A7 A8', [['A1:A8', 'cellValue'], ['D1:D6', '=D1>$A$5']]], 'rows put in above'); await go(p, 'F9'); await key(p, 'ControlOrMeta+z')
    await go(p, 'A5', 'A6'); await key(p, 'ControlOrMeta+c'); await go(p, 'B5'); await key(p, 'ControlOrMeta+v'); await p.waitForTimeout(250); await go(p, 'F9'); eq([await red(p, 'B5', 'B6'), (await stored(p))[0]], ['B5 B6', ['A1:A6,B5:B6', 'cellValue']], 'copied cells bring it along'); await key(p, 'ControlOrMeta+z'); eq([await red(p, 'B5', 'B6'), (await stored(p))[0]], ['', ['A1:A6', 'cellValue']], 'one undo takes both')
    await go(p, 'A5', 'A6'); await key(p, 'ControlOrMeta+x'); await go(p, 'B6'); await key(p, 'ControlOrMeta+v'); await p.waitForTimeout(250); await go(p, 'F9'); eq([await red(p, 'A5', 'A6', 'B6', 'B7'), (await stored(p))[0]], ['B6 B7', ['A1:A4,B6:B7', 'cellValue']], 'cut: it goes with them')
    await go(p, 'F2'); await p.keyboard.type('77'); await key(p, 'Enter'); await go(p, 'A4'); await go(p, 'A4'); const h = await p.locator('.dg-handle').first().boundingBox(); if (h) { const to = await cell(p, 'A9').boundingBox(); await p.mouse.move(h.x + 3, h.y + 3); await p.mouse.down(); await p.mouse.move(to.x + 20, to.y + 10, { steps: 5 }); await p.mouse.up(); await wait(p) } await go(p, 'F9'); eq((await stored(p))[0], ['A1:A9,B6:B7', 'cellValue'], 'filled down: it goes along'); await p.close()
  }

  console.log('on paper')
  {
    const p = await open(book('paper', { ...column('A', [1, 9]) }, [['A1:A2', { kind: 'cellValue', op: '>', value: 4, style: { ...RED, bold: true } }]])); await go(p, 'A1'); await p.evaluate(() => { window.print = () => {} }); await key(p, 'ControlOrMeta+p'); await p.locator('.dx-print-card button', { hasText: /^Print/ }).last().click(); await p.waitForTimeout(400); await p.emulateMedia({ media: 'print' })
    eq(await p.evaluate(() => [...document.querySelectorAll('#dx-print .dxpr-cv tbody tr')].slice(0, 2).map((r) => { const s = getComputedStyle(r.querySelectorAll('td')[1]); return [s.backgroundColor === 'rgb(255, 0, 0)', +s.fontWeight >= 600] })), [[false, false], [true, true]], 'as on the screen'); await p.close()
  }

  console.log('rules from somebody else')
  {
    const X = '\'"></style><img src=https://example.com/x onerror="window.hit=1">', U = 'red;background:url(https://example.com/c)', st = { bg: U, color: X, bold: X, italic: { a: 1 } }
    const p = await open(book('evil', column('A', [1, 2, 3, X]), [['A1:A9', { kind: 'cellValue', op: '>', value: 0, to: X, style: st }], ['A1:A9', { kind: 'colorScale', colors: [U, X, X], stops: X }], ['A1:A9', { kind: 'colorScale', colors: X }], ['A1:A9', { kind: 'dataBar', color: U, min: X }], ['A1:A9', { kind: 'iconSet', set: X, thresholds: X }], ['A1:A9', { kind: 'iconSet', set: 'constructor' }], ['A1:A9', { kind: 'formula', f: `=${X}`, style: st }], ['A1:A9', { kind: 'formula', f: { a: 1 }, style: X }], ['A1:A9', { kind: X, style: st }], ['A1:A9', { kind: 'topN', n: X, style: [] }], [X, { kind: 'topN', n: 1, style: st }], ['A1:A9', { kind: 'dateOccurring', period: 'toString', style: st }]], { 'cfRule:zz': X, [`cfRule:${X}`]: { n: X, ref: 'A1:A9', rule: { kind: 'unique', style: st } } }))
    await go(p, 'A1'); if (!await p.locator('.dp-panel').count()) await key(p, 'ControlOrMeta+1'); const n = await p.locator('.dp-cf-list button').count(); for (let i = 0; i < n; i++) { await p.locator('.dp-cf-list button').nth(i).evaluate((e) => e.click()); await wait(p) }
    await key(p, 'ControlOrMeta+p'); await p.waitForTimeout(300); eq([n, await p.evaluate(() => [window.hit ?? 0, document.querySelectorAll('img[src*="example"]').length, [...document.querySelectorAll('[style]')].filter((e) => /url\(/.test(e.getAttribute('style'))).length]), asked], [12, [0, 0, 0], []], 'every one of them can be opened, and none runs, draws or fetches anything'); await p.close()
  }

  console.log('10,000 rows')
  {
    const many = {}; for (let r = 1; r <= 10_000; r++) { many[`A${r}`] = { v: (r * 7919) % 10_007 }; many[`B${r}`] = { v: `k${r % 4000}` }; many[`C${r}`] = { v: r } }
    const L = [['A:A', { kind: 'colorScale', colors: ['#ff0000', '#ffff00', '#00ff00'], stops: [null, { type: 'percentile', value: 50 }, null] }], ['A:A', { kind: 'topPercent', n: 10, style: { bold: true } }], ['B:B', { kind: 'duplicates', style: RED }], ['A:C', { kind: 'formula', f: '=$C1>AVERAGE($C:$C)', style: { italic: true } }], ['C:C', { kind: 'dataBar', color: '#0000ff' }]]
    const time = async (id, l) => {
      const p = await open(book(id, many, l)); const t = await p.evaluate(async () => {
        const next = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r))), mid = (l) => l.sort((a, b) => a - b)[l.length >> 1], edit = [], scroll = [], el = [...document.querySelectorAll('*')].find((e) => e.scrollHeight > 50_000 && /auto|scroll/.test(getComputedStyle(e).overflowY))
        for (let i = 0; i < 9; i++) { const t = performance.now(); window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A3: { v: i } } }); document.body.offsetHeight; edit.push(performance.now() - t); await next() }
        for (let i = 1; i < 16; i++) { const t = performance.now(); el.scrollTop = i * 9000; await next(); document.body.offsetHeight; scroll.push(performance.now() - t) }
        return { edit: Math.round(mid(edit)), scroll: Math.round(mid(scroll)), drawn: document.querySelectorAll('.dg-cell[data-key]').length }
      }); await p.close(); return t
    }
    const a = await time('plain', []), b = await time('ruled', L); eq([b.edit < a.edit + 120, b.scroll < a.scroll + 40, b.drawn > 50], [true, true, true], `five rules over whole columns: an edit takes ${b.edit} ms (${a.edit} without them), a step of scrolling ${b.scroll} ms (${a.scroll})`)
  }
  eq(errors, [], 'no error in the page')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
