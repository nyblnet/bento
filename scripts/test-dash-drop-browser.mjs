#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A WORKBOOK DROPPED ON THE WINDOW, AND WHAT IS SAVED INTO IT. The browser hands over a file that can be written; what is edited is
// saved into it by itself. Not so a template: it is a starting point, and somebody's first letter was written over it. Nor may Save, by
// hand, go into the file that a template or "Save as new workbook" left on screen.
//
//   node scripts/test-dash-drop-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const path = process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), shell = readFileSync(path, 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
try {
  for (const template of [false, true]) {
    const ctx = await browser.newContext({ locale: 'en-US' }); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
    // the file that is dropped, as the browser hands it over: every write into it is kept
    await ctx.addInitScript(() => {
      window.wrote = []; let html = ''
      const handle = { kind: 'file', name: 'in.bento.html', queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => false, getFile: async () => new File([html], 'in.bento.html', { lastModified: 1 }), createWritable: async () => ({ write: async (t) => { html = typeof t === 'string' ? t : await new Blob([t]).text(); window.wrote.push(html) }, close: async () => {} }) }
      DataTransferItem.prototype.getAsFileSystemHandle = async () => handle; window.held = (t) => { html = t }
    })
    const p = await ctx.newPage(); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(`file://${path}`); await p.waitForFunction(() => window.bento?.doc)
    const html = shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify({ format: 'bento/dash', version: 1, docId: 'dropped', title: 'Letter', ...(template ? { template: true } : {}), sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: { A1: { v: 'Dear' } } }] })}\n</script>`)
    await p.evaluate((html) => { window.held(html); const dt = new DataTransfer(); dt.items.add(new File([html], 'in.bento.html', { type: 'text/html' })); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, html)
    await p.waitForFunction(() => window.bento.doc.title === 'Letter', null, { timeout: 8000 })
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A2: { v: 'mine' } } }))
    if (!template) { const wrote = await p.waitForFunction(() => window.wrote.length > 0 && window.wrote.at(-1).includes('mine'), null, { timeout: 15_000 }).then(() => true, () => false); ok(wrote, 'an ordinary workbook: what is typed is saved into it by itself') } else {
      await p.waitForTimeout(8000)
      ok(await p.evaluate(() => window.wrote.length) === 0 && await p.evaluate(() => window.bento.doc.docId) !== 'dropped', 'a template: a workbook of its own, and nothing is written into the template')
    }
    await ctx.close()
  }

  {
    const ctx = await browser.newContext({ locale: 'en-US' }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
    await ctx.addInitScript(() => { DataTransferItem.prototype.getAsFileSystemHandle = async () => { throw new Error('no') }; window.asked = []; window.showSaveFilePicker = async (o) => { window.asked.push([o.id, o.suggestedName]); throw new DOMException('no', 'AbortError') } })
    const p = await ctx.newPage(); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(`file://${path}`); await p.waitForFunction(() => window.bento?.doc)
    const html = shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify({ format: 'bento/dash', version: 1, docId: 'dropped', title: 'Letter', sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: {} }] })}\n</script>`)
    await p.evaluate((html) => { const dt = new DataTransfer(); dt.items.add(new File([html], 'in.bento.html', { type: 'text/html' })); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, html)
    await p.waitForFunction(() => window.bento.doc.title === 'Letter', null, { timeout: 8000 }); await p.waitForTimeout(300); await p.keyboard.press('ControlOrMeta+s'); await p.waitForTimeout(900)
    const asked = await p.evaluate(() => window.asked); ok(JSON.stringify(asked) === '[["bento-copy","Letter.bento.html"]]', `a workbook dropped where its file cannot be written: Save does not ask for the file on screen (${JSON.stringify(asked)})`); await ctx.close()
  }

  // What was offered for the workbook before is not for the one that was dropped: its undo, the way back from a restore, its versions.
  {
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1400, height: 900 } }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
    const p = await ctx.newPage(); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(`file://${path}`); await p.waitForFunction(() => window.bento?.doc)
    const book = (n) => shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify({ format: 'bento/dash', version: 1, docId: `d-${n}`, title: n, sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: { A1: { v: n } } }] })}\n</script>`)
    const drop = async (n) => { await p.evaluate((html) => { const dt = new DataTransfer(); dt.items.add(new File([html], 'in.bento.html', { type: 'text/html' })); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, book(n)); await p.waitForFunction((n) => window.bento.doc.title === n, n, { timeout: 8000 }); await p.waitForTimeout(200) }
    const type = (v) => p.evaluate((v) => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A2: { v } } }), v), history = async () => { await p.locator('.dxs-caret').click(); await p.locator('.dxs-menu .dxs-item', { hasText: 'Version history…' }).click(); await p.locator('.dx-about-ver').first().waitFor({ timeout: 5000 }) }
    const on = () => p.evaluate(() => JSON.stringify([window.bento.doc.docId, window.bento.doc.title, window.bento.doc.sheets[0].cells]))
    await drop('One'); await type('first'); await p.waitForTimeout(4000)
    await drop('Two'); const two = await on(); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(200); ok(await on() === two, 'Undo does not bring the workbook before back into this one')
    await drop('One'); await history(); const list = await p.locator('.dx-about-ver').count(); await drop('Two'); ok(list > 0 && !await p.locator('.dx-about-ver').count() && await on() === two, 'its open version history is closed')
    await drop('One'); await p.keyboard.press('ControlOrMeta+k'); await p.keyboard.type('page setup', { delay: 15 }); await p.waitForTimeout(150); await p.keyboard.press('Enter'); await p.waitForTimeout(200); const setup = await p.locator('.dx-ask-back').count(); await drop('Two'); ok(setup === 1 && !await p.locator('.dx-ask-back').count() && await on() === two, 'its page setup is closed too')
    await drop('One'); await history(); await p.locator('.dx-about-ver').first().click(); await p.waitForTimeout(300); const back = await p.getByRole('button', { name: 'Undo restore' }).count(); await drop('Two'); ok(back === 1 && !await p.getByRole('button', { name: 'Undo restore' }).count() && await on() === two, 'and so is the way back from a restore'); await ctx.close()
  }

  // What is just being typed, in a cell, the bar or a note, is part of the workbook when another takes its place: asked first, and kept.
  {
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1400, height: 900 } }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
    const book = (n) => shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify({ format: 'bento/dash', version: 1, docId: `t-${n}`, title: n, sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: { A1: { v: n } } }] })}\n</script>`)
    const dir = mkdtempSync(join(tmpdir(), 'dash-typing-')), at = join(dir, 'One.bento.html'); writeFileSync(at, book('One'))
    const start = async () => { const p = await ctx.newPage(), asks = []; let yes = false; p.on('dialog', (d) => { asks.push(d.message()); (yes ? d.accept() : d.dismiss()).catch(() => {}) }); await p.goto(`file://${at}`); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A3"]')); await p.locator('.dg-cell[data-key="A3"]').click(); return { p, asks, say: (v) => { yes = v } } }
    const drop = async (p) => { await p.evaluate((html) => { const dt = new DataTransfer(); dt.items.add(new File([html], 'in.bento.html', { type: 'text/html' })); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, book('Two')); await p.waitForTimeout(700) }, cell = (p) => p.evaluate(() => [window.bento.doc.title, window.bento.doc.sheets[0].cells.A3 ?? null])
    for (const [what, go, want] of [['a cell', async (p) => { await p.keyboard.type('half a word') }, { v: 'half a word' }], ['the formula bar', async (p) => { await p.locator('.dx-fx-input').first().click(); await p.keyboard.type('in the bar') }, { v: 'in the bar' }], ['a note', async (p) => { await p.keyboard.press('Shift+F2'); await p.keyboard.type('a note') }, { note: 'a note' }], ['a formula that is not finished', async (p) => { await p.keyboard.type('=A1+') }, null]]) {
      const { p, asks } = await start(); await go(p); await drop(p); const now = await cell(p); ok(asks.length === 1 && now[0] === 'One' && JSON.stringify(now[1]) === JSON.stringify(want), `${what} being typed, another workbook dropped: asked, and with No it is all here (${asks.length} ${JSON.stringify(now)})`)
      if (!want) ok(await p.evaluate(() => [...document.querySelectorAll('.dg-editing')].some((e) => e.textContent.includes('=A1+'))), 'the formula is still open, as it was typed'); await p.close({ runBeforeUnload: false })
    }
    { const { p, asks } = await start(); await drop(p); ok(!asks.length && (await cell(p))[0] === 'Two', 'and nothing is asked where nothing was typed'); await p.close({ runBeforeUnload: false }) }
    { // the version history, and JSON: opened with a click, which enters what is typed
      const { p, asks, say } = await start(); await p.keyboard.type('first'); await p.keyboard.press('Enter'); await p.waitForTimeout(4000); await p.locator('.dg-cell[data-key="A3"]').click(); await p.keyboard.type('second'); await p.locator('.dxs-caret').click(); await p.locator('.dxs-menu .dxs-item', { hasText: 'Version history…' }).click(); await p.locator('.dx-about-ver').first().waitFor({ timeout: 5000 }); say(true); await p.locator('.dx-about-ver').first().click(); await p.waitForTimeout(400); const undo = p.getByRole('button', { name: 'Undo restore' }), was = await cell(p); if (await undo.count()) await undo.first().click(); await p.waitForTimeout(400)
      ok((await cell(p))[1]?.v === 'second', `an older version put in while a cell is typed in: Undo restore has the word (${JSON.stringify(was)}, ${JSON.stringify(await cell(p))})`); say(false); asks.length = 0
      await p.locator('.dg-cell[data-key="A3"]').click(); await p.keyboard.type('third'); await p.locator('.dxs-caret').click(); await p.locator('.dxs-menu .dxs-item', { hasText: 'Replace from JSON…' }).click(); await p.locator('textarea').last().fill(JSON.stringify({ format: 'bento/dash', version: 1, docId: 'j', title: 'J', sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: {} }] })); await p.getByRole('button', { name: 'Replace workbook' }).click(); await p.waitForTimeout(200); ok(asks.length === 1 && (await cell(p))[1]?.v === 'third', `JSON put in: asked, and with No the word is there (${JSON.stringify(await cell(p))})`); await p.close({ runBeforeUnload: false })
    }
    await ctx.close(); rmSync(dir, { recursive: true, force: true })
  }

  // Save, pressed by hand, where the browser itself knows the file on screen (the extension, the apps): it asks for "the document" and
  // is given that file, without a question. A template, and what is split off as a new workbook, must not ask so.
  for (const [what, template, act] of [['a template opened by a double click', true, null], ['a template that an installed app opened, with its file', true, 'launched'], ['"Save as new workbook"', false, 'new'], ['an ordinary workbook', false, null]]) {
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1400, height: 900 } }); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    await ctx.addInitScript(() => {
      window.wrote = []
      window.showSaveFilePicker = async (o) => { const name = o.id === 'bento-doc' ? decodeURIComponent(location.pathname.split('/').pop()) : `${o.suggestedName}`; window.asked = o; return { kind: 'file', name, queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => false, createWritable: async () => ({ write: async (t) => { window.wrote.push([name, o.id, typeof t === 'string' ? t : await new Blob([t]).text()]) }, close: async () => {} }) } }
    })
    await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
    const dir = mkdtempSync(join(tmpdir(), 'dash-drop-')), at = join(dir, 'Letter.bento.html')
    writeFileSync(at, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify({ format: 'bento/dash', version: 1, docId: 'here', title: 'Letter', ...(template ? { template: true } : {}), sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: { A1: { v: 'Dear' } } }] })}\n</script>`))
    if (act === 'launched') await ctx.addInitScript((html) => { const h = { kind: 'file', name: decodeURIComponent(location.pathname.split('/').pop()), queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => false, getFile: async () => new File([html], 'Letter.bento.html', { lastModified: 1 }), createWritable: async () => ({ write: async (t) => { window.wrote.push([h.name, 'launched', await new Blob([t]).text()]) }, close: async () => {} }) }; Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (f) => { void f({ files: [h] }) } }, configurable: true }) }, readFileSync(at, 'utf8'))
    const p = await ctx.newPage(), threw = []; p.on('pageerror', (e) => threw.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(`file://${at}`); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
    const names = () => p.evaluate(() => window.wrote.map((w) => w[0])), type = (v) => p.evaluate((v) => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A2: { v } } }), v), save = async () => { await p.keyboard.press('ControlOrMeta+s'); await p.waitForTimeout(900) }
    if (act === 'new') { await p.locator('.dxs-caret').click(); await p.waitForTimeout(200); await p.locator('.dxs-menu .dxs-item', { hasText: 'Save as new workbook…' }).click({ timeout: 5000 }); await p.waitForTimeout(1200) }
    if (act === 'launched') { await type('early'); await p.waitForTimeout(6000); ok(!(await names()).length, `${what}: nothing is saved into it by itself (${await names()})`) }
    await type('mine'); await save(); const first = await names(); await type('more'); await save(); const all = await names(), last = await p.evaluate(() => window.wrote.at(-1)?.[2].includes('more'))
    if (template || act) ok(first.length > 0 && !all.includes('Letter.bento.html') && new Set(all).size === 1 && last, `${what}: a file of its own, also for the saves after that (${all.join(', ')})`)
    else ok(all.length > 1 && all.every((n) => n === 'Letter.bento.html') && last, `${what}: into its file, as ever (${all.join(', ')})`)
    // Ctrl+S while something is typed: entered, and saved with it and with what was changed before
    if (!template && !act) {
      await p.evaluate(() => window.bento.commit([{ op: 'setSheet', id: 't', sheet: { id: 't', name: 'T', kind: 'table', placed: { on: 'g', r: 5, c: 0 }, rids: [[1, 1]], steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }], data: { a: { enc: 'raw', v: ['x'] } } } }, { op: 'setSheet', id: 'd', sheet: { id: 'd', name: 'D', kind: 'table', rids: [[1, 1]], steps: [], columns: [{ id: 'a', name: 'Col', type: 'text' }], data: { a: { enc: 'raw', v: ['x'] } } } }])); await p.waitForTimeout(150)
      let n = 0; const file = (w) => p.evaluate((w) => w.map((x) => (window.wrote.at(-1)?.[2] ?? '').includes(x)), w), count = () => p.evaluate(() => window.wrote.length), open = () => p.evaluate(() => document.querySelector('.dg-editing')?.textContent ?? null)
      const grid = (k) => async () => { await p.locator('.dx-tab[data-sheet="g"]').click(); await p.locator(`.dg-cell[data-key="${k}"]`).click() }, data = async () => { await p.locator('.dx-tab[data-sheet="d"]').click(); await p.waitForTimeout(100); await p.locator('.dg-row[data-row="0"] .dg-cell[data-col="a"]').click() }
      for (const [where, go] of [['a cell', grid('C3')], ['a table on a sheet', grid('A7')], ['a dataset', data], ['the bar', async () => { await grid('C4')(); await p.locator('.dx-fx-input').click() }], ['the name of a column', async () => { await data(); await p.locator('.dg-h[data-col="a"]').dblclick(); await p.waitForTimeout(80); await p.keyboard.press('ControlOrMeta+a') }]]) for (const keys of ['ControlOrMeta+s', 'ControlOrMeta+Shift+S']) {
        const w = `typed${++n}x`, b = `before${n}x`; await type(b); await go(); await p.keyboard.type(w); const c = await count(); await p.keyboard.press(keys); await p.waitForTimeout(700); ok((await count()) > c && (await file([w, b])).every(Boolean) && await open() === null, `${keys} while ${where} is typed in: it is in the file, and what was changed before (${JSON.stringify([await file([w, b]), await open()])})`)
      }
      // the whole file is searched, and its packed program can hold four letters like "=A1+" by chance: a longer one cannot
      for (const [where, go, left] of [['a cell', grid('C5'), open], ['the bar', async () => { await grid('C6')(); await p.locator('.dx-fx-input').click() }, () => p.evaluate(() => document.querySelector('.dx-fx-input').value)]]) { const b = `rest${++n}x`; await type(b); await go(); await p.keyboard.type('=A1+20418073+'); await p.keyboard.press('ControlOrMeta+s'); await p.waitForTimeout(700); ok((await file([b]))[0] && !(await file(['=A1+20418073+']))[0] && await left() === '=A1+20418073+', `an unfinished formula in ${where}: it stays open, and the rest is saved (${JSON.stringify([await file([b, '=A1+20418073+']), await left()])})`); await p.keyboard.press('Escape'); await p.keyboard.press('Escape') }
      await grid('C7')(); await p.keyboard.type('on paper'); await p.keyboard.press('ControlOrMeta+p'); await p.waitForTimeout(300); ok(await p.evaluate(() => window.bento.doc.sheets[0].cells.C7?.v) === 'on paper' && await p.locator('[role=dialog]').count() > 0, 'Ctrl+P while a cell is typed in: entered, and dash prints, not the browser')
    }
    ok(!threw.length, `${what}: no error in the page (${[...new Set(threw)].join(' | ')})`)
    await ctx.close(); rmSync(dir, { recursive: true, force: true })
  }
} finally { await browser.close() }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
