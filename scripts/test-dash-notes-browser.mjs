#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// NOTES ON CELLS in the built shell (dash/src/notes.ts): written with Shift+F2 or from the menu, read by pointing at the cell or going to
// it, copied and cut with it, not with its values or its look alone; what is typed is kept however one leaves, and where it cannot be the
// box stays open. A note from a file is text.
//
//   node scripts/test-dash-notes-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const eq = (got, want, m) => { checks++; const flat = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([m], [n]) => (m < n ? -1 : 1))) : x)), [a, b] = [flat(got), flat(want)]; if (a !== b) failures++; console.log(`  ${a === b ? 'ok  ' : 'FAIL'}  ${m}${a === b ? '' : `: got ${a?.slice(0, 400)}, wanted ${b?.slice(0, 300)}`}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-notes-'))
const file = (doc) => { const f = join(dir, `${doc.docId}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(doc).replace(/</g, '\\u003c')}\n</script>`)); return `file://${f}` }
const NASTY = '<img src=x onerror="window.ran=1">\nsecond line'
const book = (docId, more = {}, over = {}) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets: [
  { id: 'g', name: 'Sheet', kind: 'canvas', cells: { A1: { v: 5 }, B1: { v: 7, note: NASTY, bold: true }, C1: { v: 8, note: 'mine' }, ...more }, ...over },
  { id: 't', name: 'Tab', kind: 'table', placed: { on: 'g', r: 6, c: 0 }, rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'number' }], data: { a: { enc: 'raw', v: [1, 2] } }, cells: { 'a:2': { note: 'in a table' } } },
  { id: 'd', name: 'Data', kind: 'table', rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'number' }], data: { a: { enc: 'raw', v: [1, 2] } }, cells: { 'a:1': { note: 'of a dataset' } } }] })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), errors = []
try {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1300, height: 850 }, permissions: ['clipboard-read', 'clipboard-write'] }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
  const open = async (d) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.accept().catch(() => {})); await p.goto(file(d)); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A1"]')); return p }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`), go = async (p, k) => { await cell(p, k).click(); await p.waitForTimeout(60) }
  const at = (p, k) => p.evaluate((k) => window.bento.doc.sheets[0].cells[k] ?? null, k), card = (p) => p.evaluate(() => { const c = document.querySelector('.dn-card'); return c.hidden ? null : c.textContent })
  const mark = (p, k) => cell(p, k).evaluate((e) => getComputedStyle(e, '::after').content !== 'none' && e.classList.contains('dg-noted')), box = (p) => p.locator('.dn-box').count()

  console.log('writing and reading')
  {
    const p = await open(book('w'))
    await go(p, 'A1'); eq([await card(p), await mark(p, 'A1')], [null, false], 'a cell without a note has no mark and no card')
    await p.keyboard.press('Shift+F2'); await p.keyboard.type('from the March list'); await p.keyboard.press('ControlOrMeta+Enter'); await p.waitForTimeout(80)
    eq([await at(p, 'A1'), await box(p), await mark(p, 'A1'), await card(p)], [{ v: 5, note: 'from the March list' }, 0, true, 'from the March list'], 'Shift+F2, text, Ctrl+Enter: it is there, marked and shown')
    await p.keyboard.type('6'); await p.keyboard.press('Enter'); await p.waitForTimeout(60); eq(await at(p, 'A1'), { v: 6, note: 'from the March list' }, 'the keys are the grid’s again, and a new value leaves the note')
    await go(p, 'B1'); eq([await card(p), await p.evaluate(() => [document.querySelectorAll('.dn-card *').length, window.ran ?? 0])], [NASTY, [0, 0]], 'a note from a file is text, line by line')
    await go(p, 'A3'); await cell(p, 'C1').hover(); await p.waitForTimeout(40); eq(await card(p), 'mine', 'pointing at the cell shows it'); await cell(p, 'D3').hover(); await p.waitForTimeout(40); eq(await card(p), null, 'and away, no more')
    await go(p, 'A1'); await p.keyboard.press('Shift+F2'); await p.keyboard.type(' (old)'); await p.keyboard.press('Escape'); await p.waitForTimeout(60); eq((await at(p, 'A1')).note, 'from the March list (old)', 'Escape keeps what was typed')
    await p.keyboard.press('Shift+F2'); await p.keyboard.type('!'); await cell(p, 'F14').click(); await p.waitForTimeout(60); eq([(await at(p, 'A1')).note, await box(p)], ['from the March list (old)!', 0], 'so does a click elsewhere')
    await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(60); eq((await at(p, 'A1')).note, 'from the March list (old)', 'undo takes back that step')
    await cell(p, 'A1').click({ button: 'right' }); await p.locator('.dx-pop [data-a="note-del"]').click(); await p.waitForTimeout(60); eq([await at(p, 'A1'), await mark(p, 'A1')], [{ v: 6 }, false], 'Delete note from the menu')
    await cell(p, 'A1').click({ button: 'right' }); eq(await p.locator('.dx-pop [data-a="note"]').innerText(), 'New note', 'and the menu offers a new one'); await p.locator('.dx-pop [data-a="note"]').click(); await p.keyboard.type('   '); await p.keyboard.press('Escape'); await p.waitForTimeout(60); eq(await at(p, 'A1'), { v: 6 }, 'only spaces are no note')
    await go(p, 'E9'); await p.keyboard.press('Shift+F2'); await p.keyboard.type('empty'); await p.locator('.dn-done').click(); await p.waitForTimeout(60); eq(await at(p, 'E9'), { note: 'empty' }, 'an empty cell can have one'); await p.keyboard.press('Delete'); await p.waitForTimeout(60); eq(await at(p, 'E9'), { note: 'empty' }, 'which Delete leaves, as in Excel')
    await go(p, 'A9'); eq(await card(p), 'in a table', 'a value of a table on the sheet shows its note'); await go(p, 'A8'); await p.keyboard.press('Shift+F2'); await p.keyboard.type('row one'); await p.keyboard.press('Escape'); await p.waitForTimeout(60); eq(await p.evaluate(() => window.bento.doc.sheets[1].cells['a:1']), { note: 'row one' }, 'and can be given one')
    await go(p, 'A7'); await p.keyboard.press('Shift+F2'); await p.waitForTimeout(60); eq([await box(p), await p.evaluate(() => document.body.innerText.includes('has no note'))], [0, true], 'a heading of it cannot, and that is said')
    await p.locator('.dx-tab[data-sheet="d"]').click(); await p.waitForTimeout(100); await p.locator('.dg-row[data-row="0"] .dg-cell[data-col="a"]').click(); await p.waitForTimeout(60); eq(await card(p), 'of a dataset', 'a note that a dataset has is shown there, too'); await p.close()
  }

  console.log('\ncopying')
  {
    const p = await open(book('c')), copy = async (from, to, keys = 'ControlOrMeta+c') => { await go(p, from); await p.keyboard.press(keys); await p.waitForTimeout(80); await go(p, to); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150) }
    await copy('B1', 'E1'); eq(await at(p, 'E1'), { v: 7, bold: true, note: NASTY }, 'a copied cell brings its note')
    await copy('A1', 'C1'); eq(await at(p, 'C1'), { v: 5, note: 'mine' }, 'one without a note leaves the note that is there')
    await copy('B1', 'A8'); eq(await p.evaluate(() => window.bento.doc.sheets[1].cells['a:1']?.note), NASTY, 'into a table on the sheet as well')
    await copy('B1', 'E2', 'ControlOrMeta+x'); eq([await at(p, 'E2'), await at(p, 'B1')], [{ v: 7, bold: true, note: NASTY }, null], 'a cut takes it along, and nothing stays')
    await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(80)
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { F1: { v: 3, note: 'cut' }, F2: { v: 4, note: 'stays' } } })); await copy('F1', 'A9', 'ControlOrMeta+x'); eq([await p.evaluate(() => window.bento.doc.sheets[1].cells['a:2']?.note), await at(p, 'F1')], ['cut', null], 'cut into a table: with the value')
    await copy('F2', 'A7', 'ControlOrMeta+x'); eq((await at(p, 'F2'))?.note, 'stays', 'cut onto its heading, which has no note: the note stays where it was')
    for (const what of ['values', 'formats']) {
      await go(p, 'E1'); await p.keyboard.press('ControlOrMeta+c'); await p.waitForTimeout(80); const to = what === 'values' ? 'F3' : 'F4'; await cell(p, to).click({ button: 'right' }); await p.locator('.dx-pop [data-a="paste-special"]').click(); await p.waitForTimeout(80)
      await p.locator(`[data-ps="${what}"], [data-a="${what}"], [data-paste="${what}"]`).first().click({ timeout: 3000 }); await p.waitForTimeout(120); eq((await at(p, to))?.note, undefined, `${what} only: no note`)
    }
    await go(p, 'E1'); await p.keyboard.press('Shift+ArrowDown'); await p.keyboard.press('Shift+ArrowDown'); await p.keyboard.press('ControlOrMeta+d'); await p.waitForTimeout(100); eq((await at(p, 'E3'))?.note, undefined, 'nor does filling down copy it'); await p.close()
  }

  console.log('\nwhere it cannot be kept')
  {
    const p = await open(book('k'))
    await go(p, 'C1'); await p.keyboard.press('Shift+F2'); await p.keyboard.type(' and more'); await p.evaluate(() => { const s = window.bento.doc.sheets[0]; window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C1: { ...s.cells.C1, note: 'theirs', v: 99 } } }) })
    await p.keyboard.press('Escape'); await p.waitForTimeout(80); eq(await at(p, 'C1'), { v: 99, note: 'mine and more\n\ntheirs' }, 'somebody else wrote in it meanwhile: both texts, and their value')
    await go(p, 'A9'); await p.keyboard.press('Shift+F2'); await p.keyboard.type(' x'); await p.evaluate(() => window.bento.commit({ op: 'setSheet', id: 't' })); await p.keyboard.press('Escape'); await p.waitForTimeout(80)
    eq([await box(p), await p.locator('.dn-box textarea').inputValue(), /gone/.test(await p.locator('.dn-why').innerText())], [1, 'in a table x', true], 'its cell is gone: the box stays, with the text'); await p.keyboard.press('Escape'); await p.waitForTimeout(60); eq(await box(p), 0, 'and closes the second time')
    await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: { protect: { mode: 'block' } } })); await go(p, 'C1'); await p.keyboard.press('Shift+F2'); await p.keyboard.type(' no'); await p.keyboard.press('Escape'); await p.waitForTimeout(100); eq([await box(p), (await at(p, 'C1')).note], [1, 'mine and more\n\ntheirs'], 'a protected sheet: the same'); await p.close()
  }

  console.log('\nleaving in every way')
  {
    const p = await open(book('l')), type = async (k, s) => { await go(p, k); await p.keyboard.press('Shift+F2'); await p.keyboard.type(s) }, note = async (k) => (await at(p, k))?.note ?? null
    const asked = () => p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented })
    await type('A1', 'closing'); eq([await asked(), await note('A1')], [true, 'closing'], 'closing the tab: it is kept, and asked')
    await type('A3', 'saved'); const s = await p.evaluate(() => { const a = document.querySelector('.dn-box textarea'), e = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }); window.showSaveFilePicker = undefined; a.dispatchEvent(e); return e.defaultPrevented }); eq([s, await note('A3'), await box(p)], [true, 'saved', 0], 'Ctrl+S: kept, and the app saves, not the browser')
    await p.keyboard.press('Escape'); await p.waitForTimeout(100); await p.evaluate(() => document.querySelectorAll('[class*=back]').forEach((e) => e.remove()))
    await type('A4', 'by F6'); await p.keyboard.press('F6'); await p.waitForTimeout(80); eq([await note('A4'), await box(p)], ['by F6', 0], 'F6'); await type('A5', 'by Tab'); await p.locator('.dn-done').focus(); await p.keyboard.press('Tab'); await p.waitForTimeout(80); eq([await note('A5'), await box(p)], ['by Tab', 0], 'Tab')
    await type('C1', ' and mine'); await p.evaluate(() => { const c = window.bento.doc.sheets[0].cells.C1; window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C1: { ...c, note: 'a long new text' } } }) }); await p.locator('.dn-box button', { hasText: 'Delete note' }).click(); await p.waitForTimeout(60)
    eq([await note('C1'), await p.locator('.dn-box textarea').inputValue(), /Somebody else/.test(await p.locator('.dn-why').innerText())], ['a long new text', 'a long new text', true], 'Delete, when somebody else has rewritten it: their text is shown first'); await p.locator('.dn-box button', { hasText: 'Delete note' }).click(); await p.waitForTimeout(60); eq([await note('C1'), await box(p)], [null, 0], 'and then it goes')
    // it cannot be kept, and then it can
    await type('A1', ' 2'); await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: { protect: { mode: 'block' } } })); await p.keyboard.press('Escape'); await p.waitForTimeout(150); await p.evaluate(() => { document.querySelectorAll('[class*=ask-back],[class*=about-back]').forEach((e) => e.remove()); window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: {}, drop: ['protect'] }) }); await p.locator('.dn-done').click(); await p.waitForTimeout(80); eq([await note('A1'), await box(p)], ['closing 2', 0], 'protected, tried, and open again: Save keeps it')
    await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: { protect: { mode: 'block' } } })); await type('A1', ' 3'); await p.keyboard.press('Escape'); await p.waitForTimeout(150); const dialogs = () => p.locator('[role=dialog]:not(.dn-box)').count(); eq(await dialogs() > 0, true, 'a protected sheet says so in a window'); await p.locator('[role=dialog]:not(.dn-box) button').last().click(); await p.waitForTimeout(250)
    eq([await dialogs(), await box(p), await p.evaluate(() => document.activeElement?.tagName)], [0, 1, 'TEXTAREA'], 'which its button closes, once, and one is back in the note'); await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: {}, drop: ['protect'] })); await p.locator('.dn-done').click(); await p.waitForTimeout(80); eq(await note('A1'), 'closing 2 3', 'and it can be kept later')
    // the box of a cell that is gone, and another note
    await type('A9', ' lost?'); await p.evaluate(() => window.bento.commit({ op: 'setSheet', id: 't' })); await p.waitForTimeout(60); await p.evaluate(() => window.bento.editNote()); eq([await box(p), await p.locator('.dn-box textarea').inputValue()], [1, 'in a table lost?'], 'another note does not take its place'); eq(await p.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'and one is in the open one'); await p.locator('.dn-done', { hasText: 'Close' }).click(); await p.waitForTimeout(60)
    await go(p, 'E3'); await go(p, 'B2'); eq([await box(p), await p.evaluate(() => document.querySelector('.dg-cell.dg-cursor')?.dataset.key)], [0, 'B2'], 'and afterwards the grid takes clicks')
    await type('A1', ' of book one'); await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(book('l2'))); await p.waitForTimeout(150); await p.keyboard.press('Escape'); await p.waitForTimeout(60); eq([await note('A1'), await box(p)], [null, 0], 'another workbook in its place: it is not in that one'); await p.close()
    const q = await ctx.newPage(), asks = []; q.on('dialog', (d) => { asks.push(d.message()); d.dismiss().catch(() => {}) }); await q.goto(file(book('q'))); await q.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A1"]')); await go(q, 'A1'); await q.keyboard.press('Shift+F2'); await q.keyboard.type('secret')
    const html = shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(book('other')).replace(/</g, '\\u003c')}\n</script>`); await q.evaluate((h) => { const dt = new DataTransfer(); dt.items.add(new File([h], 'Other.bento.html', { type: 'text/html' })); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, html); await q.waitForTimeout(700)
    eq([await q.evaluate(() => window.bento.doc.docId), await at(q, 'A1'), asks.length + await q.locator('[role=dialog]:not(.dn-box)').count() > 0], ['q', { v: 5, note: 'secret' }, true], 'another workbook dropped: it is asked first, and the note is kept'); await q.close()
  }

  console.log('\nwhat a colleague does meanwhile')
  {
    const p = await open(book('m')), strip = () => p.evaluate(() => document.querySelector('.dx-findings')?.innerText ?? ''), block = (mode) => p.evaluate((mode) => window.bento.commit(mode ? { op: 'setSheetProps', sheet: 'g', props: { protect: { mode } } } : { op: 'setSheetProps', sheet: 'g', props: {}, drop: ['protect'] }), mode), shut = async () => { await p.locator('[role=dialog]:not(.dn-box) button').first().click(); await p.waitForTimeout(150) }
    await go(p, 'D3'); await p.keyboard.type('long words'); await block('block'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); eq([await at(p, 'D3'), /long words/.test(await strip())], [null, true], 'the sheet is protected while a cell is typed in: what was typed is said'); await shut(); await block('')
    await go(p, 'D4'); await p.locator('.dx-fx-input').click(); await p.keyboard.type('bar words'); await block('block'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); eq(/bar words/.test(await strip()), true, 'and in the bar'); await shut(); await block('')
    await go(p, 'A8'); await p.keyboard.type('4711'); await block('block'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); eq(/4711/.test(await strip()), true, 'and in a table on it'); await shut(); await block('')
    await go(p, 'D3'); await p.keyboard.press('Shift+F2'); await p.keyboard.type('seen'); await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: { merges: [{ r0: 2, c0: 2, r1: 2, c1: 3 }] } })); await p.keyboard.press('Escape'); await p.waitForTimeout(80); eq([(await at(p, 'C3'))?.note, await at(p, 'D3')], ['seen', null], 'its cell is merged: the note is on the cell that shows')
    await block('warn'); await go(p, 'E5'); await p.keyboard.press('Shift+F2'); await p.keyboard.type('first'); await p.keyboard.press('Escape'); await p.waitForTimeout(150); await p.getByRole('button', { name: 'Edit anyway' }).click(); await p.waitForTimeout(150); eq([(await at(p, 'E5'))?.note, await box(p)], ['first', 0], 'a sheet that warns, Edit anyway: kept, and the box is closed')
    await go(p, 'E6'); await p.keyboard.type('warned'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); await p.keyboard.press('Escape'); await p.waitForTimeout(150); eq([await at(p, 'E6'), /warned/.test(await strip())], [null, true], 'Escape there: what was typed is said'); await p.close()
  }

  console.log('\nwhere a note has no place')
  {
    const p = await open(book('w2')), cut = async (from, to, k = 'x') => { await go(p, from); await p.keyboard.press(`ControlOrMeta+${k}`); await p.waitForTimeout(80); await go(p, to); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150) }
    await cut('C1', 'A10'); eq([await at(p, 'A10'), await at(p, 'C1')], [{ v: 8, note: 'mine' }, null], 'right below a table: a cell with its note, and no row of the table')
    await cut('A9', 'E3'); eq([(await at(p, 'E3'))?.note, await p.evaluate(() => window.bento.doc.sheets[1].cells?.['a:2']?.note ?? null)], ['in a table', null], 'out of a table on the sheet: it is moved, not copied')
    await go(p, 'B1'); await p.evaluate(() => window.bento.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { F1: { v: 1 }, F2: { v: 2, note: 'of two' } } }, { op: 'setOverrides', sheet: 't', keys: ['a:1'], v: [{ note: 'of one' }] }]))
    await go(p, 'F1'); await p.keyboard.press('Shift+ArrowDown'); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80); await go(p, 'F2'); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150); eq([await at(p, 'F1'), await at(p, 'F2'), await at(p, 'F3')], [null, { v: 1 }, { v: 2, note: 'of two' }], 'cut and pasted over a part of itself: each note is with its value')
    await go(p, 'A8'); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(80); await go(p, 'E4'); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150); eq(await p.evaluate(() => window.bento.doc.sheets[1].cells?.['a:1']?.note), 'of one', 'a cut that was undone takes no note away')
    const tab = () => p.evaluate(() => [window.bento.doc.sheets[1].data.a.v, Object.fromEntries(Object.entries(window.bento.doc.sheets[1].cells ?? {}).map(([k, c]) => [k, c.note]))]), range = async (from, to) => { await go(p, from); await cell(p, to).click({ modifiers: ['Shift'] }) }
    await p.evaluate(() => window.bento.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { E1: { v: 1, note: 'keeps' }, E2: { v: 2 }, F1: { v: 3 }, F2: { v: 4 }, F3: null } }, { op: 'setSheet', id: 't2', sheet: { id: 't2', name: 'T2', kind: 'table', placed: { on: 'g', r: 1, c: 7 }, rids: [[1, 3]], steps: [], columns: [{ id: 'a', name: 'A', type: 'number' }], data: { a: { enc: 'raw', v: [10, 20, 30] } }, cells: { 'a:2': { note: 'of 20' } } } }])); await p.waitForTimeout(100)
    const t2 = () => p.evaluate(() => { const t = window.bento.doc.sheets.find((s) => s.id === 't2'); return [t.data.a.v, Object.fromEntries(Object.entries(t.cells ?? {}).flatMap(([k, c]) => (c?.note ? [[k, c.note]] : [])))] })
    await range('H4', 'H5'); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80); await go(p, 'H3'); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150); eq(await t2(), [[20, 30, null], { 'a:1': 'of 20' }], 'cut in a table and pasted over a part of it: the note is with its value, once'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(80); eq(await t2(), [[10, 20, 30], { 'a:2': 'of 20' }], 'one undo: as it was')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { I2: { v: 7, note: 'nowhere' }, J2: { v: 8 } } })); await range('I2', 'J3'); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80); await go(p, 'H2'); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150); eq((await at(p, 'I2'))?.note, 'nowhere', 'pasted so that the note would be on a heading: it stays, also when its cell is pasted on')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { H7: { v: 1, note: 'stays' }, H8: { v: 2, note: 'comes' } } })); await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 't2', props: { totals: { a: 'sum' } } })); await p.waitForTimeout(80); await range('H7', 'H8'); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80); await go(p, 'H6'); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150); eq([(await at(p, 'H7'))?.note, (await at(p, 'H8'))?.note, await p.evaluate(() => document.body.innerText.includes('have no place there'))], ['stays', 'comes', true], 'cut, and pasted on the totals of a table: nothing is pasted, that is said, and both notes are where they were')
    await p.evaluate(() => window.bento.commit([{ op: 'setCells', sheet: 't2', col: 'a', rids: [1, 2, 3], v: [10, null, 30] }])); await range('H3', 'H4'); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(80); await go(p, 'E7'); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150); eq((await t2())[1], { 'a:2': 'of 20' }, 'a cut that was undone leaves the note of an empty cell, too')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { D3: { note: 'by menu' } } })); for (const [k, a] of [['D3', 'cut'], ['E9', 'paste']]) { await go(p, k); await cell(p, k).click({ button: 'right' }); await p.locator(`.dx-pop [data-a="${a}"]`).click(); await p.waitForTimeout(250) } eq([await at(p, 'D3'), await at(p, 'E9')], [null, { note: 'by menu' }], 'cut and paste from the menu')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { E5: { note: 'alone' } } })); await cut('E5', 'F5', 'c'); eq(await at(p, 'F5'), { note: 'alone' }, 'an empty cell with a note can be copied')
    await go(p, 'B1'); await p.keyboard.press('Shift+ArrowRight'); await p.keyboard.press('ControlOrMeta+c'); await p.waitForTimeout(80); await p.keyboard.press('ControlOrMeta+x'); await p.waitForTimeout(80)
    await p.locator('.dx-tab[data-sheet="d"]').click(); await p.waitForTimeout(100); await p.locator('.dg-row[data-row="1"] .dg-cell[data-col="a"]').click(); await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C1: { note: 'mine too' } } })); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(150)
    eq(await p.evaluate(() => [window.bento.doc.sheets[2].cells['a:2']?.note?.length > 5, window.bento.doc.sheets[0].cells.C1?.note]), [true, 'mine too'], 'into a dataset that is too narrow: what has a place has its note, the other stays'); eq(await p.evaluate(() => window.bento.doc.sheets[0].cells.B1?.note ?? null), null, 'and the one that went is not there twice')
    await p.locator('.dg-row[data-row="0"] .dg-cell[data-col="a"]').click({ button: 'right' }); await p.locator('.dx-pop [data-a="note-del"]').click(); await p.waitForTimeout(60); eq(await p.evaluate(() => window.bento.doc.sheets[2].cells['a:1'] ?? null), null, 'a note of a dataset can be taken away'); await p.close()
  }
  eq(errors, [], 'no page errors')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
