#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A recovery copy that this browser cannot keep, in built apps: what is kept, and what is said.
//
//   npm run build:single --prefix <app>   (all seven), then
//   node scripts/test-recovery-notice-browser.mjs [slides|spaces|type|draw|talk|form|dash …]
//
// Too large, or no room: one quiet sentence, once in a visit, which goes when a later copy is
// kept. A connection that the browser closed: the next edit is kept, and nothing is said.
// Closing it is REAL here (the origin's data are cleared under the open page). The two refusals
// are a STUB: the transaction is ended with the error that Chromium gives. It has to be, for the
// size: Chromium 149, which these rigs use, keeps a value of any size, and 153 and 158 refuse one
// over 127 MiB only where their newer IndexedDB engine is in use (private windows today).
// Every http request but the page itself is refused.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), ORIGIN = 'http://localhost:9753'
const LARGE = 'This document is too large for a recovery copy in this browser.', FULL = 'There is no room for a recovery copy on this device.'
const SAVE = 'Save the file to keep your changes.', WRITTEN = 'Only that copy is missing: your changes are saved in the file.'
const APPS = ['slides', 'spaces', 'type', 'draw', 'talk', 'form', 'dash'], WRITES = ['slides', 'dash'] // these write the open file by themselves and keep a copy as well
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

async function page(app, html, handle) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await c.route(/^https?:/, (r) => (r.request().url().startsWith(ORIGIN) ? r.fulfill({ body: html, contentType: 'text/html' }) : r.abort()))
  await c.routeWebSocket(/.*/, () => {})
  await c.addInitScript((handle) => {
    // how often each sentence came up, and what stands there now
    window.came = { large: 0, full: 0, other: 0 }; const was = {}
    const T = { large: 'too large for a recovery copy', full: 'no room for a recovery copy', other: 'will not keep a local backup' }
    new MutationObserver(() => { const s = document.body?.innerText ?? ''; for (const k in T) { const now = s.includes(T[k]); if (now && !was[k]) window.came[k]++; was[k] = now } }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...a) {
      const q = put.apply(this, a), t = this.transaction, how = window.refuse
      if (how && this.name === 'recovery') {
        const e = how === 'full' ? new DOMException('', 'QuotaExceededError') : new DOMException('The serialized keys and/or value are too large (size=134217787 bytes, max=133169152 bytes).', 'UnknownError')
        Object.defineProperty(t, 'error', { get: () => e }); q.addEventListener('success', () => t.abort())
      }
      return q
    }
    // the store does not open for a while, or does not open at all at first
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (n, v) { if (window.down ??= sessionStorage.down === '1') { if (/^bento-.+-autosave$/.test(n) && !window.looking) throw new DOMException('Internal error opening backing store', 'UnknownError') } return open.call(this, n, v) }
    if (handle) window.showSaveFilePicker = async () => { let file = new File([''], 'x.bento.html'); return { kind: 'file', name: 'x.bento.html', getFile: async () => file, createWritable: async () => { if (window.unwritable) throw new DOMException('no', 'NotAllowedError'); return { write: async (b) => { file = new File([b], 'x.bento.html'); window.wrote = (window.wrote ?? 0) + 1 }, close: async () => {}, abort: async () => {} } }, queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => true } }
    if (handle) { const pick = window.showSaveFilePicker; window.showSaveFilePicker = async () => { const h = await pick(), get = h.getFile; h.getFile = async () => window.foreign ?? get(); return h } }
    else delete window.showSaveFilePicker
  }, handle)
  const p = await c.newPage(); p.app = app; p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message))
  await p.goto(ORIGIN); await p.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p.waitForTimeout(1200)
  return [c, p]
}
const edit = async (p, title) => { await p.evaluate((t) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = t; d.modified = new Date().toISOString(); window.bento.loadDoc(JSON.stringify(d)) }, title); await p.waitForTimeout(3300) }
const filled = (html, doc) => html.replace(/(id="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/, (_, a, _b, z) => a + doc.replace(/</g, '\\u003c') + z)
const serve = async (c, p, file) => { await c.unroute(/^https?:/); await c.route(/^https?:/, (r) => (r.request().url().startsWith(ORIGIN) ? r.fulfill({ body: file, contentType: 'text/html' }) : r.abort())) }
const down = (p, is) => p.evaluate((is) => { sessionStorage.down = is ? '1' : '0'; window.down = is }, is)
// (the browser may still be closing the store that was cleared. Chromium cuts off what is asked just then, or
// does not answer it at all: each try has 2 s, and there are ten)
const kept = (p) => p.evaluate(async (name) => {
  const read = (live) => new Promise((r, no) => {
    setTimeout(no, 2000)
    const q = indexedDB.open(name); let none = false
    q.onupgradeneeded = () => { none = true; q.transaction.abort() } // there is none: it must not be made here
    q.onerror = (e) => { e.preventDefault(); if (none) r(null); else no() }; q.onblocked = no
    q.onsuccess = () => {
      const db = q.result; db.onclose = no; db.onversionchange = () => db.close()
      if (!live() || !db.objectStoreNames.contains('recovery')) { db.close(); return r(null) }
      const t = db.transaction('recovery'), all = t.objectStore('recovery').getAll(); t.onabort = no
      all.onsuccess = () => { db.close(); r(all.result.map((x) => x.title).join() || null) }
    }
  })
  window.looking = true
  try { for (let i = 0; ; i++) { let now = true; try { return await read(() => now) } catch { now = false; if (i === 9) throw new Error('the store could not be read'); await new Promise((r) => setTimeout(r, 100)) } } } finally { window.looking = false }
}, `bento-${p.app}-autosave`)
// the bars that lie over the page, and how many pairs of them share a place
const BARS = { slides: '.ed-recover', type: '.t-recover', dash: '.dxr-bar', draw: '.d-note' }
const bars = (p, name) => p.evaluate((sel) => { const r = [...document.querySelectorAll(sel)].map((b) => b.getBoundingClientRect()).filter((b) => b.height); return [r.length, r.flatMap((a, i) => r.slice(i + 1).filter((b) => a.top < b.bottom && b.top < a.bottom)).length].join() }, BARS[name])
const says = (p) => p.evaluate(() => ({ text: document.body.innerText, ...window.came }))

const want = process.argv.slice(2)
async function app(name) {
  const out = [], row = (c, m) => out.push([c, `${name}: ${m}`])
  const dist = join(root, name, 'dist-single')
  if (!existsSync(dist)) { row(false, 'not built'); return out }
  const html = readFileSync(join(dist, readdirSync(dist).find((f) => f.endsWith('.html'))), 'utf8')
  try {
    const [c, p] = await page(name, html, false)
    await edit(p, 'one'); const one = await kept(p), quiet = await says(p)
    row(one === 'one' && !quiet.large && !quiet.full && !quiet.other, `control: a copy is kept, and nothing is said (${one})`)
    const cdp = await c.newCDPSession(p); await cdp.send('Storage.clearDataForOrigin', { origin: ORIGIN, storageTypes: 'indexeddb' }); await p.waitForTimeout(500)
    const gone = await kept(p); await edit(p, 'two'); const two = await kept(p), after = await says(p)
    row(gone === null && two === 'two' && !after.large && !after.full && !after.other, `the browser closed the store: the next edit is kept, with nothing said (${gone}, ${two})`)
    await p.evaluate(() => { window.refuse = 'large' }); await edit(p, 'three'); const a = await says(p); await edit(p, 'four'); const b = await says(p)
    row(a.text.includes(`${LARGE} ${SAVE}`) && a.large === 1 && b.large === 1 && !b.other && await kept(p) === 'two', `too large: said, once (${a.large} ${b.large}), and the copy from before is still there`)
    await p.evaluate(() => { window.refuse = null }); await edit(p, 'five'); const d = await says(p)
    row(!d.text.includes(LARGE) && await kept(p) === 'five', 'a later copy is kept: it goes by itself')
    await p.evaluate(() => { window.refuse = 'full' }); await edit(p, 'six'); const e = await says(p)
    row(e.full === 0 && !e.other, 'and no other one in the same visit')
    row(!p.errors.length, `no error on the page (${p.errors})`)
    await c.close()
    const [c2, p2] = await page(name, html, false); await p2.evaluate(() => { window.refuse = 'full' }); await edit(p2, 'one'); const f = await says(p2)
    // closed by hand
    const x = await p2.evaluate((full) => { const el = [...document.querySelectorAll('div')].filter((d) => d.innerText?.includes(full) && d.querySelector('button')).pop(), b = [...el.querySelectorAll('button')].pop(); b.click(); return document.body.innerText.includes(full) }, FULL)
    row(f.text.includes(`${FULL} ${SAVE}`) && f.full === 1 && !x, 'no room: said in its own words, and it can be closed'); await c2.close()
    if (WRITES.includes(name)) {
      const [c3, p3] = await page(name, html, true); await p3.keyboard.press('Control+s'); await p3.waitForTimeout(1500); const w0 = await p3.evaluate(() => window.wrote ?? 0)
      await p3.evaluate(() => { window.refuse = 'large' }); await edit(p3, 'one'); const g = await says(p3), w = await p3.evaluate(() => window.wrote ?? 0)
      row(w0 > 0 && w > w0 && g.text.includes(`${LARGE} ${WRITTEN}`), `the file is written by itself: it says that only the copy is missing (${w0} → ${w} writes)`)
      await p3.evaluate(() => { window.unwritable = true }); await edit(p3, 'two'); const h = await says(p3)
      row(!h.text.includes(WRITTEN) && h.text.includes(`${LARGE} ${SAVE}`), 'and no longer says so when the file cannot be written any more')
      if (name === 'slides') {
        await p3.evaluate(() => { window.unwritable = false; window.foreign = new File(['somebody else'], 'x.bento.html', { lastModified: Date.now() + 5000 }) }); await edit(p3, 'three'); const wide = await bars(p3, name)
        await p3.setViewportSize({ width: 420, height: 900 }); await p3.waitForTimeout(300); const narrow = await bars(p3, name)
        row(wide === '2,0' && narrow === '2,0', `the file was changed by another program: that bar and the notice do not cover each other (${wide}; narrow ${narrow})`)
      }
      await c3.close()
    }
    {
      // a copy from an earlier visit, a store that does not open at first, and one word about size
      const [c4, p4] = await page(name, html, false), doc = await p4.evaluate(() => JSON.stringify(window.bento.doc))
      // (spaces writes a link to a website another way when it reads a copy, so that one always counts as different)
      await serve(c4, p4, filled(html, name === 'spaces' ? doc.replace(/<a href=\\"https:[^>]*>(.*?)<\/a>/g, '$1') : doc))
      const load = async () => { await p4.goto(ORIGIN); await p4.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p4.waitForTimeout(1200) }
      const restore = () => p4.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Restore' && x.offsetParent); if (!b) return 'none'; const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return b.contains(at) ? 'there' : 'covered' })
      await load(); await edit(p4, 'EARLIER'); const had = await kept(p4)
      await p4.evaluate(() => { sessionStorage.down = '1' }); await load(); await p4.waitForTimeout(1500); const at0 = await restore()
      await p4.evaluate(() => { sessionStorage.down = '0'; window.down = false }); await p4.waitForTimeout(3000); await edit(p4, 'NOW'); const at1 = await restore(), now = await kept(p4)
      const focus = await p4.evaluate(() => document.activeElement?.tagName === 'BUTTON' ? document.activeElement.textContent.trim() : '')
      row(focus !== 'Restore' && focus !== 'Keep the file', `and does not take the keyboard from somebody who is typing (${focus || 'none of its buttons'})`)
      row(had === 'EARLIER' && at0 === 'none' && at1 === 'there' && now === 'NOW', `the copy of an earlier visit could not be read at first: it is offered once it can, and the new one is kept (${had}, ${at0}, ${at1}, ${now})`)
      await p4.evaluate(() => { window.refuse = 'large' }); await edit(p4, 'BIG'); const both = [await restore(), (await says(p4)).text.includes(LARGE)]
      row(both.join() === 'there,true', `both at once: Restore is not covered (${both})`)
      if (BARS[name]) {
        await p4.setViewportSize({ width: 420, height: 900 }); await p4.waitForTimeout(300); const narrow = await bars(p4, name)
        await p4.setViewportSize({ width: 1440, height: 900 }); await p4.waitForTimeout(300); const wide = await bars(p4, name)
        row(narrow === '2,0' && wide === '2,0', `nor do they cover each other when the window gets narrow, and wide again (${narrow}; ${wide})`)
      }
      await p4.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Restore' && x.offsetParent).click()); await p4.waitForTimeout(800)
      row(await p4.evaluate(() => window.bento.doc.title) === 'EARLIER', 'and brings it back')
      // once more, and discarded: the copy of what is on screen stays (talk and form only close it)
      await p4.evaluate(() => { window.refuse = null }); await edit(p4, 'OLDER'); await p4.evaluate(() => { sessionStorage.down = '1' }); await load(); await p4.waitForTimeout(1500)
      await p4.evaluate(() => { sessionStorage.down = '0'; window.down = false }); await p4.waitForTimeout(3000); await edit(p4, 'NEWER')
      const did = await p4.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Discard' && x.offsetParent); b?.click(); return !!b }); await p4.waitForTimeout(500)
      row(did === !['talk', 'form'].includes(name) && await kept(p4) === 'NEWER', `discarded: what is on screen still has its copy (${did}, ${await kept(p4)})`)
      // the copy is what the file holds: nothing to offer, though the document has been edited by now
      await serve(c4, p4, filled(html, await p4.evaluate(() => JSON.stringify(window.bento.doc)))); await down(p4, true); await load(); await p4.waitForTimeout(1500)
      await down(p4, false); await p4.waitForTimeout(3000); await edit(p4, 'LAST'); const any = await p4.evaluate(() => [...document.querySelectorAll('button')].filter((x) => /^(Restore|Keep the file)/.test(x.textContent.trim()) && x.offsetParent).length), last = await kept(p4)
      row(any === 0 && last === 'LAST', `the copy that could not be read is what the file holds: nothing is offered later (${any}, ${last})`); await c4.close()
    }
    if (name === 'slides') {
      // the file changed on disk, and then the late offer
      const [c6, p6] = await page(name, html, true); await serve(c6, p6, filled(html, await p6.evaluate(() => JSON.stringify(window.bento.doc))))
      const load = async () => { await p6.goto(ORIGIN); await p6.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p6.waitForTimeout(2700) }
      await load(); await edit(p6, 'EARLIER'); await down(p6, true); await load(); await p6.keyboard.press('Control+s'); await p6.waitForTimeout(1500)
      await p6.evaluate(() => { window.foreign = new File(['somebody else'], 'x.bento.html', { lastModified: Date.now() + 5000 }) }); await edit(p6, 'two'); const up = await p6.locator('.ed-disk-changed').count()
      await down(p6, false); await p6.waitForTimeout(3000); await edit(p6, 'three'); const [disk, offer] = [await p6.locator('.ed-disk-changed').count(), await p6.getByRole('button', { name: 'Restore', exact: true }).count()]
      row(up === 1 && disk === 1 && offer === 1 && await bars(p6, name) === '2,0', `a late offer leaves the bar about the changed file where it is (${up}, ${disk}, ${offer})`); await c6.close()
    }
    if (name === 'draw') {
      // a password: the older versions kept here go as well, at once and when the file is opened again
      const [c5, p5] = await page(name, html, false)
      const versions = (add) => p5.evaluate(async (add) => { const db = await new Promise((r) => { const q = indexedDB.open('bento-draw-autosave'); q.onsuccess = () => r(q.result) }), t = db.transaction('versions', 'readwrite'), s = t.objectStore('versions'); if (add) s.add({ docId: add, title: 'OLD', at: Date.now(), json: '{}' }); const all = await new Promise((r) => { const q = s.getAll(); q.onsuccess = () => r(q.result) }); db.close(); return all.length }, add)
      const id = await p5.evaluate(() => window.bento.doc.docId)
      await edit(p5, 'one'); const v0 = await versions(id), r0 = await kept(p5)
      await p5.click('button.bkm-trigger[aria-label="More"]'); await p5.getByRole('menuitem', { name: 'Protect with a password…' }).click()
      for (const l of ['New password', 'Repeat the password']) await p5.fill(`input[aria-label="${l}"]`, 'correct horse 42')
      await p5.getByRole('button', { name: 'Set password' }).click(); await p5.waitForTimeout(500); const v1 = await versions(), r1 = await kept(p5)
      row(v0 > 0 && r0 === 'one' && v1 === 0 && r1 === null, `a password is set: no copy and no older version stays (${v0} ${r0} → ${v1} ${r1})`)
      const file = await p5.evaluate(() => window.bento.file())
      await c5.unroute(/^https?:/); await c5.route(/^https?:/, (r) => (r.request().url().startsWith(ORIGIN) ? r.fulfill({ body: file, contentType: 'text/html' }) : r.abort()))
      const v2 = await versions(id); await p5.goto(ORIGIN); await p5.fill('input[type="password"]', 'correct horse 42'); await p5.keyboard.press('Enter')
      await p5.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p5.waitForTimeout(800); const v3 = await versions()
      row(v2 === 1 && v3 === 0 && await kept(p5) === null, `nor after it is opened again, where one was left from before (${v2} → ${v3})`); await c5.close()
    }
  } catch (e) { row(false, String(e.message).split('\n')[0]) }
  return out
}
try {
  // each app waits for its own pauses: together they take as long as one
  for (const rows of await Promise.all(APPS.filter((a) => !want.length || want.includes(a)).map(app))) { console.log(); for (const [c, m] of rows) ok(c, m) }
} finally { await browser.close() }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
