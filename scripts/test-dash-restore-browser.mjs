#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// RESTORE, BY ITS BUTTONS, IN THE BUILT APP: after a crash the work comes back, goes
// to the room when the workbook is shared, and to nobody when it is not.
//
//   npm run build:single --prefix dash && node scripts/test-dash-restore-browser.mjs
//
// The rules are scripts/test-dash-restore.ts. NO NETWORK: sockets are replaced before
// the page's code runs by a room that takes frames and keeps none. A crash is a page
// closed with its work in the backup store only. DASH_SHELL=<path> runs another build.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-restore-'))
const write = (name, doc) => { const f = join(dir, name); writeFileSync(f, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c)); return pathToFileURL(f).href }
const read = (html) => JSON.parse(BLOCK.exec(html)[2])
const book = (docId, x = {}) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: { A1: { v: 'base' } } }], ...x })

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.addInitScript(() => {
    window.__sent = []; window.__opened = 0
    window.WebSocket = Object.assign(class extends EventTarget {
      constructor() {
        super(); this.readyState = 0; window.__opened++
        setTimeout(() => { this.readyState = 1; this.on('open', {}); this.say({ ctl: 'ready' }) }, 20)
      }
      on(t, x) { this[`on${t}`]?.(x) }
      say(o) { setTimeout(() => this.on('message', { data: JSON.stringify(o) }), 0) }
      send(t) { window.__sent.push(t); try { const m = JSON.parse(t); if (m.p && m.k) this.say({ ctl: 'ack', k: m.k }) } catch { /* a ping */ } }
      close() { this.readyState = 3 }
    }, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
    delete window.showSaveFilePicker
  })
  const errors = []
  const open = async (url) => {
    const p = await ctx.newPage(); p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
    await p.goto(url); await p.waitForFunction(() => window.bento?.doc?.collab?.room); return p
  }
  const set = (p, cells) => p.evaluate((c) => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: c }), cells)
  const cells = (p) => p.evaluate(() => Object.fromEntries(Object.entries(window.bento.doc.sheets.find((s) => s.id === 'g').cells).map(([k, c]) => [k, c.v])))
  const save = async (p) => { const [d] = await Promise.all([p.waitForEvent('download'), p.keyboard.press('ControlOrMeta+s')]); return read(readFileSync(await d.path(), 'utf8')) }
  const crash = async (p) => { await p.waitForTimeout(3300); await p.close({ runBeforeUnload: false }) } // the backup's own delay
  const bar = (p) => p.locator('.dxr-bar')
  const press = async (p, name) => { await bar(p).getByRole('button', { name, exact: true }).click(); await p.waitForTimeout(400) }
  const stored = (p) => p.evaluate(async () => {
    const out = []
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) })
      if (db.objectStoreNames.contains('recovery')) out.push(...await new Promise((r) => { const q = db.transaction('recovery').objectStore('recovery').getAll(); q.onsuccess = () => r(q.result) }))
      db.close()
    }
    return JSON.stringify([out, { ...localStorage }])
  })

  console.log('a workbook nobody shared')
  let p = await open(write('plain.bento.html', book('plain-1')))
  const file = await save(p) // with its own keys, switched off
  await p.close()
  const plain = write('plain2.bento.html', file)
  p = await open(plain); await set(p, { A2: { v: 'typed' } }); await crash(p)
  p = await open(plain); await bar(p).waitFor()
  await set(p, { B1: { v: 'typed since' } })
  await press(p, 'Restore')
  ok(JSON.stringify(await cells(p)) === JSON.stringify({ A1: 'base', B1: 'typed since', A2: 'typed' }), 'Restore puts the work back and keeps what was typed since opening')
  const f1 = await save(p)
  ok(f1.sheets[0].cells.A2?.v === 'typed' && !f1.collab?.sync && !('backupOf' in f1), 'the saved file has it, no sync state, and nothing of the backup’s own')
  await press(p, 'Undo restore')
  ok(JSON.stringify(await cells(p)) === JSON.stringify({ A1: 'base', B1: 'typed since' }), 'Undo restore takes back the restore only')
  ok(await p.evaluate(() => window.__opened) === 0, 'it opened no connection')
  await p.close()

  console.log('a shared workbook')
  const on = { ...file, docId: 'shared-1', collab: { ...file.collab, on: true } }
  const shared = write('shared.bento.html', on)
  p = await open(shared); await p.waitForFunction(() => window.__opened > 0)
  await set(p, { A2: { v: 'typed' }, A3: { v: '<img src=x onerror=alert(1)>' } }); await crash(p)
  p = await open(shared); await bar(p).waitFor()
  const idb = await stored(p)
  ok(/typed/.test(idb), 'control: the backup is in the browser’s store')
  ok(!/lamport|"sync|ownerPriv|writerPriv/.test(idb) && !idb.includes(file.collab.key), '…with no sync state and no keys')
  await p.waitForFunction(() => window.__sent.length > 0)
  await set(p, { A3: { v: 'later' } })
  await p.waitForTimeout(300)
  const stored0 = await p.evaluate(() => window.__sent.filter((t) => /"p":1/.test(t.slice(0, 80))).length)
  await press(p, 'Restore')
  await p.waitForFunction((n) => window.__sent.filter((t) => /"p":1/.test(t.slice(0, 80))).length > n, stored0).catch(() => {})
  ok(await p.evaluate(() => window.__sent.filter((t) => /"p":1/.test(t.slice(0, 80))).length) > stored0, 'Restore sends the work to the room')
  ok((await cells(p)).A2 === 'typed' && (await cells(p)).A3 === 'later', 'the later value of a cell stays')
  const said = await bar(p).textContent()
  ok(said.includes('Grid!A3') && said.includes('<img src=x') && await bar(p).locator('img').count() === 0, `…and the bar says which cell and what was restored, as text (${said.slice(0, 160)})`)
  const f2 = await save(p)
  ok(f2.collab?.sync && f2.sheets[0].cells.A2?.v === 'typed', 'the saved file has the work and a sync state that knows it')
  await p.waitForTimeout(500) // well inside the backup's own delay
  await p.close()
  p = await open(write('shared3.bento.html', f2)); await p.waitForTimeout(500)
  ok((await cells(p)).A2 === 'typed' && await bar(p).count() === 0, 'opened again it is all there, and nothing more is offered')
  await p.close()

  console.log('the file was saved by somebody else since')
  const other = write('other.bento.html', { ...on, sheets: [{ ...on.sheets[0], cells: { A1: { v: 'base' }, B9: { v: 'theirs' } } }] })
  p = await open(other); await bar(p).waitFor()
  ok(/another version of this file/.test(await bar(p).textContent()) && await bar(p).getByRole('button', { name: /^Restore/ }).count() === 0, 'it says so, and does not offer to put the work in')
  await press(p, 'Open separately').catch(() => {})
  await p.waitForFunction(() => window.bento.doc.docId !== 'shared-1', null, { timeout: 3000 }).catch(() => {})
  const now = await p.evaluate(() => ({ id: window.bento.doc.docId, on: window.bento.doc.collab?.on, room: window.bento.doc.collab?.room }))
  ok(now.id !== 'shared-1' && now.on === false && now.room !== file.collab.room, 'Open separately makes it a workbook of its own, with its own keys, not shared')
  ok((await cells(p)).A2 === 'typed' && !(await cells(p)).B9, '…holding the work from before the crash')
  const n = await p.evaluate(() => window.__sent.length); await set(p, { C1: { v: 'private' } }); await p.waitForTimeout(400)
  ok(await p.evaluate(() => window.__sent.length) === n, '…and what is typed in it goes to nobody')
  await p.close()

  console.log('an earlier version is put back')
  for (const [name, doc] of [['shared', { ...on, docId: 'ver-1' }], ['not shared', { ...file, docId: 'ver-2', collab: { ...file.collab, on: false } }]]) {
    const live = name === 'shared', at = write(`version-${doc.docId}.bento.html`, doc); p = await open(at); const q = live ? await p.context().newPage() : null
    // (the second window is another person's: this browser has told of nothing yet)
    if (q) { await q.addInitScript(() => { const get = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return k === 'bento-dash-versions-told' ? null : get.call(this, k) } }); await q.goto(at); await q.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')) }
    await set(p, { A2: { v: 'kept' } }); await p.waitForTimeout(4000); await set(p, { A2: { v: 'later' } }); await p.waitForTimeout(300)
    await p.locator('.dxs-caret').click(); await p.locator('.dxs-menu .dxs-item', { hasText: 'Version history…' }).click(); await p.locator('.dx-about-verline > button').first().waitFor(); const before = /shared: the others get this too/.test(await p.locator('.dx-about-card, .dx-about-back').first().textContent())
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/version-ask-${doc.docId}.png` })
    await p.locator('.dx-about-verline > button').first().click(); await bar(p).waitFor(); const text = await bar(p).textContent(), back = (await cells(p)).A2
    if (q) await q.waitForFunction(() => window.bento.doc.sheets[0].cells.A2?.v === 'kept', null, { timeout: 4000 }).catch(() => {}); const there = q && (await cells(q)).A2, told = q && await q.locator('.dxs-toast').first().textContent().catch(() => ''); if (q && process.env.SHOT) await q.screenshot({ path: `${process.env.SHOT}/version-other.png` })
    ok(back === 'kept' && /^Restored the version from/.test(text) && before === live, `${name}: it is there, and before the click it is said ${live ? 'that the others get it' : 'nothing of others'}`)
    if (q) ok(there === 'kept' && /put back the version from/.test(told), `…the others have it, and are told who did it (${there}; ${told})`)
    await press(p, 'Undo restore'); await p.waitForTimeout(400); ok((await cells(p)).A2 === 'later' && (!q || (await cells(q)).A2 === 'later'), '…and Undo restore takes it back, for everybody')
    if (q) { await p.waitForTimeout(3200); ok(/undid that: the earlier content is back/.test(await q.locator('.dxs-toast').allTextContents().then((l) => l.join(' '))), '…and they are told that, too')
      await p.evaluate(() => { window.__json = JSON.stringify({ ...window.bento.doc, collab: undefined }).replace('later', 'pasted') }); await p.locator('.dxs-caret').click(); await p.locator('.dxs-menu .dxs-item', { hasText: 'Replace from JSON…' }).click(); const box = p.locator('.dx-about-card textarea, .dx-about-back textarea').first(); await box.fill(await p.evaluate(() => window.__json)); const says = /shared: the others get this too/.test(await p.locator('.dx-about-card, .dx-about-back').first().textContent()); if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/json-ask.png` })
      await p.getByRole('button', { name: 'Replace workbook', exact: true }).click(); await q.waitForFunction(() => window.bento.doc.sheets[0].cells.A2?.v === 'pasted', null, { timeout: 4000 }).catch(() => {}); await q.waitForTimeout(3200); const heard = (await q.locator('.dxs-toast').allTextContents()).join(' '); if (process.env.SHOT) await q.screenshot({ path: `${process.env.SHOT}/json-other.png` }); ok(says && (await cells(q)).A2 === 'pasted' && /replaced the content of this workbook/.test(heard), `Replace from JSON: the others get it, and it is said before the click and to them (${heard})`) }
    await q?.close(); await p.close()
  }

  console.log('the offer is not answered')
  const wait = write('wait.bento.html', { ...on, docId: 'wait-1' })
  const inStore = (p) => p.evaluate(async () => {
    const out = {}
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) })
      for (const s of db.objectStoreNames) out[s] = JSON.stringify((await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result) })).filter((x) => x.docId === 'wait-1'))
      db.close()
    }
    return out
  })
  p = await open(wait); await set(p, { A2: { v: 'an hour of work' } }); await crash(p)
  p = await open(wait); await bar(p).waitFor()
  await p.evaluate(() => {
    const c = new BroadcastChannel('bento-sync-wait-1')
    c.postMessage({ t: 'ops', a: 'someone', pv: 8, ops: [{ a: 'someone', s: 1, l: 5, op: 'cvc', sh: 'g', keys: ['B1'], v: [{ v: 'theirs' }], m: [3] }] })
  })
  await p.waitForTimeout(3300)
  ok((await cells(p)).B1 === 'theirs' && (await inStore(p)).recovery.includes('an hour of work'), 'a colleague’s edit does not write over the backup that is on offer')
  await set(p, { C1: { v: 'mine now' } }); await p.waitForTimeout(3300)
  const st = await inStore(p)
  ok(st.recovery.includes('mine now') && st.versions.includes('an hour of work'), 'one’s own next edit is backed up, and the earlier work goes to the version history')
  await p.close()

  ok(!errors.length, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
