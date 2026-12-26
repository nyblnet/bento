#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// DELETED TEXT IS IN NO FILE THE BUILT APP WRITES, NOR IN THE BACKUP IT KEEPS.
//
//   npm run build:single --prefix dash && node scripts/test-dash-words-browser.mjs
//
// Every button that writes a file is pressed and the file is read whole, as text.
// The rules are scripts/test-dash-words.ts. NO NETWORK: sockets are replaced
// before the page's code runs. DASH_SHELL=<path> runs another build.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { inflateRawSync } from 'node:zlib'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const has = (t) => [...new Set(t.match(/SECRET[a-z-]*/g) ?? [])].join(', ')
/** every part of a zip, as text */
const unzip = (b) => { const out = {}, n = b.readUInt16LE(b.length - 12); let at = b.readUInt32LE(b.length - 6)
  for (let i = 0; i < n; i++) {
    const name = b.toString('utf8', at + 46, at + 46 + b.readUInt16LE(at + 28)), size = b.readUInt32LE(at + 20), l = b.readUInt32LE(at + 42), from = l + 30 + b.readUInt16LE(l + 26) + b.readUInt16LE(l + 28), raw = b.subarray(from, from + size)
    out[name] = (b.readUInt16LE(at + 10) ? inflateRawSync(raw) : raw).toString('utf8')
    at += 46 + b.readUInt16LE(at + 28) + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32)
  }
  return out }
const dir = mkdtempSync(join(tmpdir(), 'dash-words-'))
const f = join(dir, 'w.bento.html')
const doc = {
  format: 'bento/dash', version: 1, docId: 'words-1', title: 'Words',
  sheets: [{ id: 't', name: 'T', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'b', name: 'B', type: 'text' }],
    data: { a: { enc: 'dict', dict: ['one', 'SECRET-row', 'three'], idx: [0, 1, 2] }, b: { enc: 'dict', dict: ['SECRET-typed-over', 'x'], idx: [0, 1, 1] } } },
    { id: 'before', name: 'SECRET-tab-before', kind: 'canvas', cells: { A1: { v: 'SECRET-cell-before' } } }, { id: 'after', name: 'Later', kind: 'canvas', cells: { A1: { v: 'SECRET-cell-after' } } }],
}
writeFileSync(f, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc) + c))

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.addInitScript(() => {
    window.WebSocket = Object.assign(class extends EventTarget { constructor() { super(); this.readyState = 0 } send() {} close() { this.readyState = 3 } }, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
    delete window.showSaveFilePicker
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t } } })
  })
  const p = await ctx.newPage(), errors = []
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
  await p.goto(pathToFileURL(f).href)
  await p.waitForFunction(() => window.bento?.doc?.collab?.room)
  await p.evaluate(() => {
    window.bento.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: ['kept'] })
    window.bento.commit({ op: 'deleteRows', sheet: 't', rids: [2] })
    window.bento.commit({ op: 'setSheet', id: 'before' })
    window.bento.commit({ op: 'setCanvasCells', sheet: 'after', cells: { A1: { v: 'fine' } } })
  })
  ok(!!has(await p.evaluate(() => JSON.stringify(window.bento.doc))), 'control: the open workbook has the deleted text, for undo')
  const caught = async (act) => { const [d] = await Promise.all([p.waitForEvent('download'), act()]); return readFileSync(await d.path(), 'utf8') }
  const menu = (name) => async () => { await p.locator('.dxs-caret').click(); await p.locator('.dxs-item', { hasText: name }).click() }
  const share = (act) => async () => { await p.locator('[data-act="share"]').click(); await p.locator(`[data-share="${act}"]`).click() }
  const read = (html) => { const d = JSON.parse(BLOCK.exec(html)[2]); const sync = d.collab?.sync; if (sync) delete d.collab.sync; return { d, sync, rest: html.replace(BLOCK, '') + JSON.stringify(d) } }
  const clean = (name, html, { sync = false } = {}) => {
    const r = read(html)
    ok(!has(r.rest) && r.d.sheets[0].data.a.dict.includes('three') && (sync || !r.sync), `${name} (${has(r.rest) || 'none'}${!sync && r.sync ? ', and it carries a sync state' : ''})`)
  }
  clean('⌘S', await caught(() => p.keyboard.press('ControlOrMeta+s')))
  clean('Save a copy…', await caught(menu('Save a copy…')))
  clean('Save as template…', await caught(menu('Save as template…')))
  clean('a reading copy', await caught(share('reading')))
  clean('bento.serialize()', await p.evaluate(() => window.bento.serialize()))
  await menu('Copy document JSON')()
  await p.waitForFunction(() => window.__clip)
  ok(!has(await p.evaluate(() => window.__clip)), 'Copy document JSON')
  const invite = await caught(share('invite'))
  clean('an invite, beside its sync state', invite, { sync: true })
  ok(!has(JSON.stringify(read(invite).sync)), `…which has nothing of a tab that was deleted before the workbook was shared (${has(JSON.stringify(read(invite).sync)) || 'none'})`)
  // a tab deleted in a shared workbook: kept for an undo in the copies that people work in, and nowhere else
  await p.evaluate(() => { window.bento.commit({ op: 'setCanvasCells', sheet: 'after', cells: { A2: { v: 'SECRET-salaries' } } }); window.bento.commit({ op: 'setSheet', id: 'after' }) })
  clean('a view-only copy, with no sync state', await caught(share('viewonly')))
  { const [x] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-act="export-xlsx"]').click()).then(() => p.locator('.dxl-go').click({ timeout: 4000 }).catch(() => {}))])
    const parts = Object.values(unzip(readFileSync(await x.path()))).join('')
    ok(parts.includes('three') && !has(parts), `Export Excel, unpacked (${has(parts) || 'none'})`) }
  await p.evaluate(() => { window.__printed = ''; window.print = () => { const c = document.documentElement.cloneNode(true); for (const s of c.querySelectorAll('script')) s.remove(); window.__printed += c.outerHTML } })
  await p.keyboard.press('ControlOrMeta+p'); await p.waitForTimeout(400)
  await p.locator('button', { hasText: /^Print/ }).last().click(); await p.waitForFunction(() => window.__printed)
  { const page = await p.evaluate(() => window.__printed); ok(page.includes('three') && !has(page), `print (${has(page) || 'none'})`) }
  await p.keyboard.press('Escape')
  clean('⌘S once shared, beside its sync state', await caught(() => p.keyboard.press('ControlOrMeta+s')), { sync: true })

  await p.evaluate(() => window.bento.commit({ op: 'setTitle', title: 'Words, edited' }))
  await p.waitForTimeout(3200) // the automatic backup's own delay
  const kept = await p.evaluate(async () => {
    const out = []
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((r, j) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error) })
      for (const s of db.objectStoreNames) out.push(...await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); q.onerror = () => r([]) }))
      db.close()
    }
    return out.map((x) => { try { return JSON.stringify(x) } catch { return '' } })
  })
  const backups = kept.filter((x) => x.includes('Words, edited'))
  ok(backups.length >= 1, `control: the browser kept a backup (${kept.length} records)`)
  ok(!has(kept.join('')), `neither the crash backup nor the version history has it (${has(kept.join('')) || 'none'})`)

  for (let i = 0; i < 6; i++) await p.evaluate(() => window.bento.undo())
  ok(await p.evaluate(() => window.bento.doc.sheets.length === 3 && JSON.stringify(window.bento.doc.sheets).includes('SECRET-cell-before')), 'both tabs come back')
  await p.evaluate(() => window.bento.undo())
  ok(await p.evaluate(() => { const t = window.bento.doc.sheets[0]; return t.rids.reduce((n, r) => n + r[1], 0) === 3 && t.data.a.idx.map((k) => t.data.a.dict[k]).includes('SECRET-row') }), 'undo after all of those saves brings the deleted row back')
  clean('“Save as new workbook…”', await caught(async () => { await p.evaluate(() => { for (let i = 0; i < 7; i++) window.bento.redo() }); await menu('Save as new workbook…')() }))
  ok(errors.length === 0, `no page errors (${errors[0] ?? 'none'})`)
} catch (e) { ok(false, `could not run: ${String(e.message).split('\n')[0]}`) } finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
