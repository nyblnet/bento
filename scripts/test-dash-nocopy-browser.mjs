#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The sentence about a missing recovery copy, and the copy that is offered late, where dash has more
// to look after than one sound file: a workbook with damage, one without a file of its own, another
// one dropped on the window, and one that is only shown. The rest of both is in
// test-recovery-notice-browser.mjs, for every app.
//
//   npm run build:single --prefix dash && node scripts/test-dash-nocopy-browser.mjs
//
// The refusal ("too large") and the store that does not open are stubs, as there. No request leaves.
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const ORIGIN = 'http://localhost:9754', shell = readFileSync(process.env.DASH_SHELL ?? new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
const book = (id, title, more = {}) => ({ format: 'bento/dash', version: 1, docId: id, title, modified: '2026-01-01T00:00:00.000Z', sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells: { A1: { v: title } } }], ...more })
const fileOf = (doc) => shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">${JSON.stringify(doc).replace(/</g, '\\u003c')}</script>`)
const LARGE = 'This document is too large for a recovery copy', WRITTEN = 'your changes are saved in the file', SAVE = 'Save the file to keep your changes.'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--proxy-server=http://127.0.0.1:9'] })
const wait = (p, ms) => p.waitForTimeout(ms)

async function window_(served) {
  const c = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' }), on = { doc: served }
  await c.route(/^https?:/, (r) => (r.request().url().startsWith(ORIGIN) ? r.fulfill({ body: fileOf(on.doc), contentType: 'text/html' }) : r.abort()))
  await c.routeWebSocket(/.*/, (w) => w.close())
  await c.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...a) {
      const q = put.apply(this, a), t = this.transaction
      if (window.refuse && this.name === 'recovery') { Object.defineProperty(t, 'error', { get: () => new DOMException('The serialized keys and/or value are too large', 'UnknownError') }); q.addEventListener('success', () => t.abort()) }
      return q
    }
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (n, v) { if ((window.down ??= sessionStorage.down === '1') && /^bento-.+-autosave$/.test(n) && !window.looking) throw new DOMException('Internal error opening backing store', 'UnknownError'); return open.call(this, n, v) }
    window.handle = (name, html) => { let file = new File([html], name, { lastModified: 1 }); return { kind: 'file', name, getFile: async () => file, queryPermission: async () => 'granted', requestPermission: async () => window.leave ?? 'granted', isSameEntry: async () => true, createWritable: async () => ({ write: async (b) => { file = new File([b], name); (window.wrote ??= []).push(name) }, close: async () => {}, abort: async () => {} }) } }
    window.showSaveFilePicker = async () => window.handle('own.bento.html', '')
    DataTransferItem.prototype.getAsFileSystemHandle = async function () { return window.handle('in.bento.html', window.html) }
  })
  const p = await c.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
  const load = async () => { await p.goto(ORIGIN); await p.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await wait(p, 1200) }
  await load()
  return { c, p, on, load }
}
const type = async (p, key, v, ms = 3400) => { await p.evaluate(([k, v]) => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: { v } } }), [key, v]); await wait(p, ms) }
const drop = async (p, doc) => { await p.evaluate((html) => { window.html = html; const dt = new DataTransfer(); dt.items.add(new File([html], 'in.bento.html', { type: 'text/html' })); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })) }, fileOf(doc)); await p.waitForFunction((t) => window.bento.doc.title === t, doc.title, { timeout: 8000 }); await wait(p, 300) }
const says = (p) => p.evaluate(() => [...document.querySelectorAll('.dxr-bar')].map((b) => b.querySelector('.dxr-msg')?.textContent ?? '').join(' | '))
const stored = (p) => p.evaluate(async () => { window.looking = true; const n = (await indexedDB.databases()).map((d) => d.name).find((x) => /^bento-.+-autosave$/.test(x)); if (!n) return {}; const db = await new Promise((r) => { const q = indexedDB.open(n); q.onsuccess = () => r(q.result) }), out = {}; for (const s of ['recovery', 'versions']) out[s] = db.objectStoreNames.contains(s) ? await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result) }) : []; db.close(); window.looking = false; return { copies: out.recovery.map((x) => [x.docId, x.json]), versions: out.versions.map((x) => [x.docId, x.json]) } })
const row = async (name, f) => { console.log(name); try { await f() } catch (e) { ok(false, `${name}: ${String(e.message).split('\n')[0]}`) } }

await row('whether the changes are in the file', async () => {
  // damage: the sheet's name is no text
  const bad = book('bad', 'Bad'); bad.sheets[0].name = { no: 1 }; bad.sheets[0].colW = 'x'; bad.sheets.push({ id: 't', name: 'T', kind: 'table', rids: [[1, 1]], nextRid: 2, columns: [{ id: 'a', name: 'A', type: 7 }], data: { a: { enc: 'raw', v: ['x'] } } })
  { const { c, p } = await window_(book('good', 'Good')); await p.evaluate(() => { window.refuse = true }); await p.keyboard.press('ControlOrMeta+s'); await wait(p, 1200); await type(p, 'A2', 'mine')
    const s = await says(p); ok(s.includes(LARGE) && s.includes(WRITTEN), `control: a sound file that is written by itself: ${s}`)
    await drop(p, bad); await type(p, 'A2', 'mine'); const b = await says(p), wrote = await p.evaluate(() => window.wrote.filter((n) => n === 'in.bento.html').length)
    ok(b.includes(LARGE) && b.includes(SAVE) && !b.includes(WRITTEN) && wrote === 0, `a file that was changed when it was read is not written by itself, and nobody is told that it was (${wrote}; ${b})`); ok(!p.errors.length, `no error (${p.errors})`); await c.close() }
  { const { c, p } = await window_(book('good', 'Good')); await p.evaluate(() => { window.refuse = true; window.leave = 'denied' }); await drop(p, book('other', 'Other')); await type(p, 'A2', 'mine')
    const s = await says(p); ok(s.includes(SAVE) && !s.includes(WRITTEN), `dropped without leave to write, it has no file of its own (${s})`); await c.close() }
})

await row('another workbook in the window', async () => {
  { const { c, p } = await window_(book('one', 'One')); await p.evaluate(() => { window.refuse = true }); await type(p, 'A2', 'x'); const a = await says(p)
    await p.evaluate(() => { window.refuse = false }); await drop(p, book('two', 'Two')); const b = await says(p); await type(p, 'A2', 'y'); const d = await says(p)
    ok(a.includes(LARGE) && b === '' && d === '', `what was said of the first is gone with it (${a.slice(0, 40)}… → "${b}", "${d}")`)
    // …while its automatic save is still under way
    await p.evaluate(() => { window.refuse = true }); await type(p, 'A3', 'z', 2450); await p.evaluate(() => { window.refuse = false }); await drop(p, book('three', 'Three')); await wait(p, 1500); const e = await says(p)
    ok(e === '', `nor does it come up after it ("${e}")`); await c.close() }
  { // a copy that cannot be read at first, and another workbook before it can
    const { c, p, load } = await window_(book('one', 'One')); await type(p, 'A2', 'EARLIER'); await p.evaluate(() => { sessionStorage.down = '1' }); await load(); await wait(p, 1200)
    await drop(p, book('two', 'Two')); await p.evaluate(() => { sessionStorage.down = '0'; window.down = false }); await wait(p, 2500); await type(p, 'A2', 'of two'); await type(p, 'A3', 'more')
    const s = await says(p), k = await stored(p), one = k.copies.find(([id]) => id === 'one'), two = k.copies.find(([id]) => id === 'two')
    ok(s === '' && one?.[1].includes('EARLIER') && two?.[1].includes('of two'), `a late copy of the first is not offered in the second, and is still there for its own next opening ("${s}", ${!!one}, ${!!two})`)
    await load(); const again = await says(p); ok(/Unsaved changes|looks older/.test(again), `…where it is offered (${again})`); await c.close() }
})

await row('a late copy', async () => {
  const bad = book('bad', 'Bad'); bad.sheets[0].cells.B1 = { v: 'kept' }; bad.sheets.push({ id: 't', name: 'T', kind: 'table', rids: [[1, 1]], nextRid: 2, columns: [{ id: 'a', name: 'A', type: 7 }], data: { a: { enc: 'raw', v: ['x'] } } })
  const { c, p, load, on } = await window_(bad)
  const open = async () => { await p.evaluate(() => { sessionStorage.down = '1' }); await load(); await wait(p, 1200) }, able = async () => { await p.evaluate(() => { sessionStorage.down = '0'; window.down = false }); await wait(p, 2500) }
  // the copy says what the file says once both were read: the damage is no difference
  await type(p, 'A2', 'x'); await p.evaluate(() => window.bento.undo()); await wait(p, 3400); await open(); await able(); await type(p, 'A5', 'now'); const none = await says(p)
  ok(!/Unsaved changes|looks older/.test(none), `the same as the file, but for what is damaged in it: nothing is offered ("${none}")`)
  on.doc = bad; await load(); await p.locator('.dxr-bar button', { hasText: 'Discard' }).click({ timeout: 1500 }).catch(() => {}); await type(p, 'A2', 'EARLIER'); await open(); await able(); await type(p, 'A3', 'NOW'); const s = await says(p), k = await stored(p)
  ok(/Unsaved changes|looks older/.test(s) && k.copies.some(([, j]) => j.includes('NOW')) && k.versions.some(([, j]) => j.includes('EARLIER')), `offered once it can be read; it is in the version history as well, since the new copy has its place (${s})`)
  await p.locator('.dxr-offer button', { hasText: /^Restore/ }).click(); await wait(p, 600); const cells = await p.evaluate(() => window.bento.doc.sheets[0].cells)
  ok(cells.A2?.v === 'EARLIER' && await p.evaluate(() => window.bento.doc.docId) === 'bad' && !p.errors.length, `and Restore brings it back (${JSON.stringify(cells.A2)}; ${p.errors})`); await c.close()
})

await row('a workbook that is only shown', async () => {
  const { c, p } = await window_(book('later', 'Later', { version: 99 })), ro = await p.evaluate(() => window.bento.doc.title)
  await p.evaluate(() => { window.refuse = false; document.title = 'x' }); await p.evaluate(() => { try { window.__sync.store.emit('doc') } catch { /* it has no such call */ } }); await wait(p, 3500)
  const k = await stored(p); ok(ro === 'Later' && !(k.copies ?? []).length && !(k.versions ?? []).length, `of a later version, as nobody could be offered it: no copy and no version is kept (${JSON.stringify(k).slice(0, 80)})`); await c.close()
})

await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
