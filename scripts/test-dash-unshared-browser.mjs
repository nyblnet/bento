#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A NEW WORKBOOK CONTACTS NOBODY UNTIL SOMEBODY SHARES IT.
//
// Its credentials used to be minted switched on, so saving was enough: every
// later open of the file joined a room on the relay, shared or not.
//
//   npm run build:single --prefix dash && node scripts/test-dash-unshared-browser.mjs
//
//   1. every way to make a workbook: made, edited, saved, reopened, edited and
//      saved again, reopened — not one socket, and the Share button says so
//   2. every way to share one turns it on BEFORE the copy is written, so the
//      copy that is sent joins the same room
//   3. files from before: on, or older than the switch, join as they did;
//      stopped stays stopped
//
// NO NETWORK: WebSocket is replaced by a recorder before the page's own code
// runs, real sockets and http(s) are refused behind it. DASH_SHELL=<path> runs
// another build (the fails-on-old-code check).

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = process.env.DASH_SHELL
  ? pathToFileURL(process.env.DASH_SHELL).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m, why) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}${why === undefined ? '' : ` ${JSON.stringify(why)}`}`) } else console.log(`  ok    ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'dash-unshared-'))
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
const shell = readFileSync(fileURLToPath(SHELL), 'utf8')
if (!BLOCK.test(shell)) throw new Error('#bento-doc not found in the built shell')
let made = 0
/** A saved file's HTML on disk; its URL. */
const file = (html) => { const f = join(dir, `f${++made}.bento.html`); writeFileSync(f, html); return pathToFileURL(f).href }
const docIn = (html) => { const t = BLOCK.exec(html)[2].trim(); return t ? JSON.parse(t) : null }
const withDoc = (doc) => shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c)

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(browser)
const errors = []
/** Each file is opened by somebody else: a new context, nothing remembered. */
async function open(url) {
  return openIn(await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }), url)
}
/** …unless it is a second window of the same person's: pass the first one's context. */
async function openIn(ctx, url, more) {
  if (more) await ctx.addInitScript(more)
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.addInitScript(() => {
    window.__ws = []; window.__sent = []; window.__open = []
    const Fake = window.WebSocket = class extends EventTarget {
      constructor(u) {
        super(); window.__ws.push(String(u)); window.__open.push(this); this.readyState = 0
        setTimeout(() => { if (this.readyState === 3) return; this.readyState = 1; const e = new Event('open'); this.onopen?.(e); this.dispatchEvent(e); const m = new MessageEvent('message', { data: '{"ctl":"ready","q":0}' }); this.onmessage?.(m); this.dispatchEvent(m) }, 5)
      }
      send(m) {
        window.__sent.push(String(m))
        // the relay answers every stored edit, and the next one waits for that
        if (/^.{0,40}"p":1/.test(m)) setTimeout(() => { if (this.readyState === 1) this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ ctl: 'ack', q: this.q = (this.q ?? 0) + 1 }) })) }, 1)
      }
      close() { this.readyState = 3; window.__open = window.__open.filter((x) => x !== this) }
    }
    Object.assign(Fake, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
    delete window.showSaveFilePicker // a save is a download, which the rig can read
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept().catch(() => {}))
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.doc?.collab?.room && document.querySelector('.dg-cell'))
  await p.waitForTimeout(400)
  return p
}
const sockets = (p) => p.evaluate(() => window.__ws)
const collab = (p) => p.evaluate(() => { const c = window.bento.doc.collab; return { room: c?.room, on: c?.on } })
/** what the button's name says to a screen reader: 'Live', or 'Share' when it is not. (The word on it is Share either way.) */
const WORD = `(() => { const b = document.querySelector('.dx-share'); return b.querySelector('.dx-share-lab').textContent === 'Share' && /^Share — (Live|Connecting|View-only)/.test(b.getAttribute('aria-label')) ? 'Live' : b.getAttribute('aria-label').split(' — ')[0] })()`
const word = (p) => p.evaluate(WORD)
const status = (p) => p.evaluate(async () => {
  const w = document.querySelector('.dx-share-dd')
  if (!w.classList.contains('open')) document.querySelector('[data-act="share"]').click()
  const s = document.querySelector('.dx-pstatus')?.textContent ?? ''
  document.querySelector('[data-act="share"]').click()
  return s
})
/** the menu's claim that nothing is sent */
const NOTHING = 'Nothing leaves this file until you share it.'
const claims = (p) => p.evaluate((s) => {
  document.querySelector('[data-act="share"]').click()
  const w = document.querySelector('.dx-share-dd'), said = w.innerText.includes(s)
  document.querySelector('[data-act="share"]').click()
  return said
}, NOTHING)
const edit = async (p, text) => {
  await p.evaluate((v) => {
    const d = window.bento.doc, s = d.sheets.find((x) => x.kind === 'canvas')
    if (s) window.bento.commit({ op: 'setCanvasCells', sheet: s.id, cells: { H9: { v } } })
    else window.bento.commit({ op: 'setTitle', title: v })
  }, text)
  await p.waitForTimeout(150)
}
const caught = async (p, act) => {
  const [dl] = await Promise.all([p.waitForEvent('download'), act()])
  return readFileSync(await dl.path(), 'utf8')
}
const save = (p) => caught(p, () => p.keyboard.press('ControlOrMeta+s'))
const saveMenu = async (p, name) => {
  await p.locator('.dxs-caret').click()
  return caught(p, () => p.locator('.dxs-item', { hasText: name }).click())
}
// (a window behind another draws no frames in Chrome, and a click waits for them)
const share = async (p, act) => { await p.bringToFront(); await p.locator('[data-act="share"]').click(); await p.locator(`[data-share="${act}"]`).click() }

/** A workbook whose sharing was stopped has the state in its file, so that what is done meanwhile can reach the others later, and no edits (docs/dash-collab.md §6.5c). One that nobody shared has nothing. */
const STATE = 'its file carries the state and no edits', stateOnly = (f) => docIn(f).collab.on === false && docIn(f).collab.sync?.v === 8 && docIn(f).collab.sync.log === undefined
/** Made → edited → saved → reopened → edited → saved → reopened. */
async function staysHome(name, p, stopped = false) {
  let n = (await sockets(p)).length
  await edit(p, 'one')
  const first = await save(p)
  await edit(p, 'after the save')
  await p.waitForTimeout(200)
  const said = [await word(p), await status(p)]
  const nothing = [await claims(p)]
  n += (await sockets(p)).length
  await p.context().close()
  const q = await open(file(first))
  await edit(q, 'two')
  const second = await save(q)
  n += (await sockets(q)).length
  await q.context().close()
  const r = await open(file(second))
  await edit(r, 'three')
  n += (await sockets(r)).length
  said.push(await word(r), await status(r))
  nothing.push(await claims(r))
  const on = [docIn(first).collab?.on, docIn(second).collab?.on]
  ok([first, second].every((f) => (stopped ? stateOnly(f) : docIn(f).collab?.sync === undefined)), `${name}: ${stopped ? STATE : 'its file carries no sync state'}`)
  await r.context().close()
  ok(n === 0 && on.every((x) => x !== true), `${name}: no socket through two saves and two reopens (${n} opened, saved with on: ${on.join(', ')})`)
  ok(said[0] === 'Share' && said[2] === 'Share' && /Not live/.test(said[1]) && /Not live/.test(said[3]), `  and it says so, after saving and after reopening (${said.join(' | ')})`)
  ok(nothing.every((x) => x === !stopped), stopped ? `  it was shared once, so the words for a file nobody shared are not shown (${nothing.join(', ')})` : `  “${NOTHING}” is shown, and is true (${nothing.join(', ')})`)
}
/** The copy joins `room`, in one socket, with nothing clicked — and never says it sends nothing. */
async function joins(name, html, room) {
  const p = await open(file(html))
  const ws = await sockets(p)
  ok(ws.length === 1 && ws[0].startsWith(room), `${name} (${ws.length} socket${ws.length === 1 ? '' : 's'}${ws.length && !ws[0].startsWith(room) ? ', to another room' : ''})`)
  ok(!(await claims(p)), '  and does not say that nothing leaves the file')
  await p.context().close()
}

const G = (cells = { A1: { v: 'x' } }) => ({ id: 'g', name: 'Grid', kind: 'canvas', cells })
const book = (x = {}) => ({ format: 'bento/dash', version: 1, docId: `d-${Math.random().toString(36).slice(2)}`, title: 'Book', sheets: [G()], ...x })

async function section(name, fn) {
  console.log(name)
  try { await fn() } catch (e) { ok(false, `${name}: could not run — ${String(e.message).split('\n')[0]}`) }
}

try {
  await section('\nevery way to make a workbook', async () => {
    await staysHome('a new workbook (the sample)', await open(SHELL))
    {
      const p = await open(SHELL)
      await p.locator('.dxs-caret').click()
      await p.locator('.dxs-item', { hasText: 'Start empty' }).click()
      await p.waitForTimeout(200)
      await staysHome('started empty', p)
    }
    {
      const p = await open(SHELL)
      const t = await saveMenu(p, 'Save as template…')
      ok((await sockets(p)).length === 0 && docIn(t).collab === undefined, 'saving a template contacts nobody, and it carries no room')
      await p.context().close()
      await staysHome('a workbook made from a template', await open(file(t)))
    }
    {
      const p = await open(SHELL)
      const room = (await collab(p)).room
      const f = await saveMenu(p, 'Save as new workbook…')
      await p.waitForFunction(() => window.bento.doc.collab?.room)
      ok((await collab(p)).room !== room, 'control: “Save as new workbook…” has a room of its own')
      await p.context().close()
      await staysHome('a duplicate', await open(file(f)))
    }
    {
      const p = await open(SHELL)
      await p.evaluate(() => window.bento.importCsv('a,b\n1,2\n3,4', 'data.csv'))
      await p.waitForTimeout(200)
      await staysHome('one with a CSV imported into it', p)
    }
    {
      const p = await open(SHELL)
      await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(book()))
      await p.waitForFunction(() => window.bento.doc.collab?.room)
      await p.waitForTimeout(200)
      await staysHome('one whose content a script replaced', p)
    }
    {
      const p = await open(SHELL)
      await p.evaluate((html) => {
        const dt = new DataTransfer()
        dt.items.add(new File([html], 'Dropped.bento.html', { type: 'text/html' }))
        for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
      }, withDoc(book({ title: 'Dropped' })))
      await p.waitForFunction(() => window.bento.doc.title === 'Dropped' && window.bento.doc.collab?.room)
      await p.waitForTimeout(200)
      await staysHome('a file with no room of its own, dropped onto the window', p)
    }
  })

  await section('\nevery way to share one', async () => {
    for (const [act, name] of [['invite', '“Invite to edit…”'], ['viewonly', '“View-only copy…”']]) {
      const p = await open(SHELL)
      const { room: first, on } = await collab(p)
      const copy = await caught(p, () => share(p, act)), { room } = await collab(p)
      ok(on === false && first && room && room !== first && docIn(copy).collab.room === room, `${name} gives it its keys, the same in the copy and here`)
      ok(on === false && docIn(copy).collab.on === true && (await collab(p)).on === true, `${name} turns sharing on, in the copy and here`)
      await p.waitForTimeout(200)
      const here = await sockets(p)
      ok(here.length === 1 && here[0].startsWith(room), `  this window joins the room it was sent to (${here.length})`)
      await joins('  and the copy joins it on opening', copy, room)
      ok(await p.evaluate(() => !document.querySelector('.dx-dirty').hidden), '  this file is marked unsaved: it has to learn it is shared')
      const stamped = docIn(copy).collab.sync
      ok(act === 'invite' ? stamped?.v === 8 && stamped.log === undefined : stamped === undefined, act === 'invite' ? '  the copy carries the sync state, so it can be edited away and come back' : '  the copy carries no sync state')
      {
        await edit(p, 'kept'); await p.waitForTimeout(200)
        const own = docIn(await save(p)), api = docIn(await p.evaluate(() => window.bento.serialize()))
        ok(own.collab.sync?.v === 8 && JSON.stringify(own.collab.sync) === JSON.stringify(api.collab.sync), '  this file carries it once saved, the same however it is written')
        ok(!(await p.evaluate(() => 'sync' in window.bento.doc.collab)), '  and the open workbook does not')
        ok(docIn(await saveMenu(p, 'Save as template…')).collab === undefined, '  a template made from it carries nothing')
        ok(docIn(await saveMenu(p, 'Save a copy…')).collab.sync?.v === 8, '  “Save a copy…” writes what a save does')
      }
      await joins('  and once saved it joins too', await save(p), room)
      await p.context().close()
    }
    for (const [name, go] of [
      ['“Go live”', (p) => share(p, 'golive')],
      ['“Go live” in the command palette', async (p) => { await p.keyboard.press('ControlOrMeta+k'); await p.keyboard.type('go live'); await p.waitForTimeout(150); await p.keyboard.press('Enter') }],
    ]) {
      const p = await open(SHELL)
      const { room: first } = await collab(p)
      await go(p)
      await p.waitForTimeout(300)
      const ws = await sockets(p), { room } = await collab(p)
      ok(ws.length === 1 && ws[0].startsWith(room) && room !== first, `${name} joins a room that it got just now (${ws.length})`)
      ok(await p.evaluate(() => /save this workbook, then send/.test(document.body.innerText)), '  and says to save before sending the file')
      await joins('  the file saved after it joins on opening', await save(p), room)
      await p.context().close()
    }
    {
      const p = await open(SHELL)
      const copy = await caught(p, () => share(p, 'reading'))
      ok((await sockets(p)).length === 0 && (await collab(p)).on === false && docIn(copy).collab === undefined, 'control: a reading copy shares nothing, and turns nothing on')
      await p.context().close()
    }
  })

  await section('\nanother workbook in a live window', async () => {
    const live = async () => {
      const p = await open(SHELL)
      await share(p, 'golive')
      await p.waitForTimeout(300)
      return p
    }
    let said = 0 // a different text each time: the same one again is no edit
    /** what left for the relay since; sockets still open; what the button says */
    const after = async (p) => {
      await p.waitForTimeout(200)
      const from = await p.evaluate(() => window.__sent.length)
      await edit(p, `private ${++said}`)
      await p.waitForTimeout(400)
      return { ...await p.evaluate((n) => ({ sent: window.__sent.length - n, open: window.__open.length }), from), word: await word(p) }
    }
    {
      const p = await live()
      const s = await after(p)
      ok(s.open === 1 && s.sent > 0 && s.word === 'Live', `control: an edit in a live workbook does leave for its room (${JSON.stringify(s)})`)
      {
        const n = await p.evaluate(() => [window.__sent.length, window.bento.doc.sheets.length])
        await p.evaluate(() => window.bento.importCsv('a,b\n1,2', 'data.csv'))
        await p.waitForTimeout(300)
        const m = await p.evaluate(() => [window.__sent.filter((x) => /"p":1/.test(x)).length, window.__sent.length, window.bento.doc.sheets.length])
        await p.evaluate(() => window.bento.undo())
        const back = await p.evaluate(() => window.bento.doc.sheets.length)
        ok(m[1] > n[0] && m[2] === n[1] + 1 && back === n[1], `an imported file is sent to the others, and undo takes it back (${n[0]} → ${m[1]} frames; sheets ${n[1]} → ${m[2]} → ${back})`)
      }
      {
        const n = await p.evaluate(() => window.__sent.filter((x) => /"p":1/.test(x)).length)
        await p.locator('.dx-mark').first().click()
        await p.locator('.dx-about-in').first().fill('Somebody'); await p.keyboard.press('Tab'); await p.waitForTimeout(250)
        const m = await p.evaluate(() => window.__sent.filter((x) => /"p":1/.test(x)).length)
        await p.keyboard.press('Escape')
        ok(m > n && (await p.evaluate(() => window.bento.doc.meta?.author)) === 'Somebody', `a property typed in About is sent too (${n} → ${m})`)
      }
      const f = await saveMenu(p, 'Save as new workbook…')
      const t = await after(p)
      ok(t.sent === 0 && t.open === 0 && t.word === 'Share', `“Save as new workbook…” leaves the room: its edits go nowhere, and the button is right (${JSON.stringify(t)})`)
      const room = (await collab(p)).room
      await share(p, 'golive')
      await p.waitForTimeout(300)
      const ws = await sockets(p), now = (await collab(p)).room
      ok(ws.length === 2 && ws[1].startsWith(now) && now !== room && !ws[0].startsWith(now), '  and sharing it joins a room of its own')
      await p.context().close()
      await staysHome('  the file it was saved to', await open(file(f)))
    }
    const drop = (p, doc) => p.evaluate((html) => {
      const dt = new DataTransfer()
      dt.items.add(new File([html], 'Dropped.bento.html', { type: 'text/html' }))
      for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, withDoc(doc)).then(() => p.waitForFunction(() => window.bento.doc.title === 'Dropped' && window.bento.doc.collab?.room))
    {
      const p = await live()
      await drop(p, book({ title: 'Dropped' }))
      const t = await after(p)
      ok(t.sent === 0 && t.open === 0 && t.word === 'Share', `an unshared file dropped onto it leaves the room too (${JSON.stringify(t)})`)
      await p.context().close()
    }
    {
      const seed = await open(SHELL), c = await seed.evaluate(() => window.bento.doc.collab)
      await seed.context().close()
      const p = await open(SHELL)
      await drop(p, book({ title: 'Dropped', collab: { ...c, on: true } }))
      await p.waitForTimeout(300)
      const ws = await sockets(p)
      ok(ws.length === 1 && ws[0].startsWith(c.room) && (await word(p)) === 'Live', `a SHARED file dropped onto a window joins its own room, as on opening it (${ws.length})`)
      await p.context().close()
    }
    {
      const p = await live()
      const before = await collab(p)
      await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.collab; d.title = 'Edited elsewhere'; window.bento.loadDoc(JSON.stringify(d)) })
      const t = await after(p), c = await collab(p)
      ok(c.room === before.room && c.on === true && t.open === 1 && t.word === 'Live' && t.sent > 0, `the same workbook handed back by a script keeps its room and its session (${JSON.stringify(t)})`)
      await p.context().close()
    }
  })

  await section('\none workbook, and copies or windows of it that disagree', async () => {
    const persisted = (p) => p.evaluate(() => window.__sent.filter((m) => /"p":1/.test(m)).length)
    const toast = (p) => p.evaluate(() => document.body.innerText)
    const drop = (p, html) => p.evaluate((h) => {
      const dt = new DataTransfer()
      dt.items.add(new File([h], 'Dropped.bento.html', { type: 'text/html' }))
      for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, html).then(() => p.waitForTimeout(400))
    const agrees = async (p, name) => {
      const n = await persisted(p)
      await edit(p, `sent ${n}`)
      await p.waitForTimeout(300)
      const s = { open: await p.evaluate(() => window.__open.length), on: (await collab(p)).on, word: await word(p), sent: (await persisted(p)) - n }
      ok(s.open === 1 && s.on === true && s.word === 'Live' && s.sent > 0, `${name}: still live, and says so (${JSON.stringify(s)})`)
      ok(docIn(await save(p)).collab.on === true, '  and the file it saves is shared')
    }
    {
      const p = await open(SHELL)
      await edit(p, 'v1')
      const earlier = await save(p)
      await share(p, 'golive')
      await p.waitForTimeout(300)
      await drop(p, earlier)
      await agrees(p, 'its own file from before it was shared, dropped onto a live window')
      await p.context().close()
    }
    {
      const p = await open(SHELL)
      const json = await p.evaluate(() => JSON.stringify(window.bento.doc))
      await share(p, 'golive')
      await p.waitForTimeout(300)
      await p.evaluate((j) => window.bento.loadDoc(j), json)
      await agrees(p, 'JSON taken before it was shared, loaded by a script')
      await share(p, 'stop')
      await p.evaluate((j) => { const d = JSON.parse(j); d.collab.on = true; window.bento.loadDoc(JSON.stringify(d)) }, json)
      await p.waitForTimeout(300)
      ok(await p.evaluate(() => window.__open.length) === 0 && (await collab(p)).on === false && (await word(p)) === 'Share', '“Stop sharing” outlasts a copy that says it is shared')
      await share(p, 'golive')
      await p.waitForTimeout(300)
      await agrees(p, 'going live again after that')
      await p.context().close()
    }
    {
      // not from `replaceWorkbook`'s two steps: the same sheet ids, so ONE replace
      const p = await open(SHELL)
      const d = await p.evaluate(() => { const x = JSON.parse(JSON.stringify(window.bento.doc)); x.collab.on = true; x.title = 'Shared since'; return x })
      await drop(p, withDoc(d))
      const ws = await sockets(p)
      ok(ws.length === 1 && ws[0].startsWith(d.collab.room) && (await word(p)) === 'Live', `its own file, shared since, dropped onto a window that was not: joins (${ws.length}, ${await word(p)})`)
      await p.context().close()
    }
    {
      const s = await open(SHELL)
      await edit(s, 'base')
      const f = file(await save(s))
      await s.context().close()
      const A = await open(f), B = await openIn(A.context(), f), C = await openIn(A.context(), f)
      await share(C, 'golive'); await C.waitForTimeout(300)
      ok((await sockets(A)).length === 1 && (await sockets(B)).length === 1, 'going live in one window takes the workbook’s other windows live')
      await agrees(B, 'the second window')
      await share(B, 'stop'); await B.waitForTimeout(200)
      ok((await word(A)) === 'Live' && (await word(B)) === 'Share', 'stopping is one window’s own')
      await share(A, 'stop'); await share(A, 'golive'); await A.waitForTimeout(400)
      ok((await word(A)) === 'Live' && (await word(B)) === 'Share', '  and another going live does not undo it')
      const other = await openIn(A.context(), SHELL)
      ok((await sockets(other)).length === 0 && (await word(other)) === 'Share', 'control: a different workbook in the next window is left alone')
      await A.context().close()
    }
    {
      // offline mode switched on (elsewhere) while the menu is open: no copy that nobody can meet
      const p = await open(SHELL); let copies = 0; p.on('download', () => copies++)
      await p.locator('.dx-share').first().click(); await p.evaluate(() => localStorage.setItem('bento-offline', 'on')); await p.locator('[data-share="invite"]').click(); await p.waitForTimeout(500)
      const c = await p.evaluate(() => window.bento.doc.collab); ok(copies === 0 && c.on === false && c.shared === false && /Offline mode is on/.test(await toast(p)), 'an invite asked for when offline mode has just been switched on: none is written, and it says why')
      await p.context().close()
    }
    {
      // the first share gives new keys: the other windows, the file as it was, and closing without saving
      const s = await open(SHELL)
      await edit(s, 'base')
      const f = file(await save(s)), first = await collab(s)
      await s.context().close()
      const A = await open(f), B = await openIn(A.context(), f), asks = async (p) => { let n = 0; p.on('dialog', (d) => { n++; void d.dismiss().catch(() => {}) }); await p.mouse.click(5, 5); await p.close({ runBeforeUnload: true }); await new Promise((r) => setTimeout(r, 600)); return n > 0 }
      await edit(B, 'only here'); await B.waitForTimeout(200)
      await share(A, 'golive'); await A.waitForTimeout(400)
      const C = await openIn(A.context(), f); await C.waitForTimeout(500)
      const l = [await collab(A), await collab(B), await collab(C)]
      ok(l.every((c) => c.on === true && c.room !== first.room && c.room === l[0].room && c.key === l[0].key), 'going live: the other window, and one opened later from the file as it was, have the new keys')
      ok(!(await A.evaluate((c) => JSON.stringify({ ...localStorage }).includes(c.key) || JSON.stringify({ ...localStorage }).includes(c.ownerPriv), l[0])), '  which are not in the browser’s storage as they are')
      await agrees(C, 'the one opened later')
      ok(await asks(B), 'closing a window whose file does not have its keys asks first')
      const g = file(await save(A)); ok(docIn(readFileSync(fileURLToPath(g), 'utf8')).collab.room === l[0].room, 'control: saved, the file has them')
      const D = await openIn(A.context(), g); await D.waitForTimeout(400); ok(!(await asks(D)), '  and closing it asks nothing')
      const before = file(await save(A))
      await share(A, 'reset'); await A.waitForTimeout(400)
      ok((await collab(A)).room !== l[0].room && (await collab(C)).on === false && (await word(C)) === 'Share' && /has the keys from before access was reset/.test(await toast(C)), 'access reset in one window: the others switch off, and say so')
      const O = await openIn(A.context(), before), on = async (p) => (await p.evaluate(() => window.__open.length)); await O.waitForTimeout(2200)
      ok((await on(O)) === 0 && (await word(O)) === 'Share' && /has the keys from before access was reset.*“Reset access…” here/.test(await toast(O)), 'a file saved before the reset, opened now: it stays off, and says why')
      await share(O, 'golive'); await O.waitForTimeout(300); ok((await on(O)) === 0 && !/send someone the file/.test(await toast(O)), '  nor by Go live')
      await A.context().close()
    }
    const said = (p) => p.evaluate(() => [...document.querySelectorAll('.dxs-toast')].map((e) => e.textContent))
    /** Can the sentence be read: on the screen, whole, over everything and under no other message? */
    const reads = (p, words) => p.evaluate((words) => {
      const l = [...document.querySelectorAll('.dxs-toast')], el = l.find((e) => e.textContent.includes(words)), r = el?.getBoundingClientRect()
      if (!r) return false
      el.style.pointerEvents = 'auto'
      const at = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9]].every(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y) === el)
      el.style.pointerEvents = ''
      return at && getComputedStyle(el).opacity === '1' && l.every((e) => e === el || e.getBoundingClientRect().bottom <= r.top)
    }, words)
    for (const [what, words, copy] of [['one’s own older file', 'has the keys from before access was reset', (p) => save(p)], ['a copy for others', 'was made before access was reset', (p) => caught(p, () => share(p, 'invite'))]]) for (const first of [false, true]) {
      // …and it can be read: 8 s in a window that somebody sees, whatever else is said
      const s = await open(SHELL); await share(s, 'golive'); await s.waitForTimeout(300); const before = file(await copy(s)); await share(s, 'reset'); await s.waitForTimeout(400); const after = file(await save(s))
      const O = await openIn(s.context(), before, () => {
        let seen = 'visible'; Object.defineProperty(document, 'visibilityState', { get: () => seen }); window.__see = (v) => { seen = v; document.dispatchEvent(new Event('visibilitychange')) }
      }), t0 = Date.now(), at = async (ms) => { await O.waitForTimeout(Math.max(0, t0 + ms - Date.now())); return reads(O, words) }
      if (first) await openIn(s.context(), after)
      const l = [await at(1000)]; await O.bringToFront(); await O.locator('.dxs-caret').click(); await caught(O, () => O.locator('.dxs-item', { hasText: 'Save a copy' }).click())
      await O.waitForTimeout(200); l.push((await said(O)).length === 2 && await reads(O, words), await at(6000)); ok(l.every(Boolean), `${what} ${first ? 'opened, and the newer one right after' : 'opened beside the newer one'}: the sentence can be read after 1 and 6 seconds, and beside another message`, l)
      if (!first) {
        await O.evaluate(() => window.__see('hidden')); await O.waitForTimeout(5000); const back = await reads(O, words); await O.evaluate(() => window.__see('visible'))
        const still = await reads(O, words); await O.waitForTimeout(2600); ok(back && still && !(await said(O)).some((x) => x.includes(words)), '  time in the background does not count, and it goes in the end', [back, still, await said(O)])
      }
      await s.context().close()
    }
    {
      // access reset in another window while the file dialog of a copy is up
      const A = await open(SHELL); await share(A, 'golive'); await A.waitForTimeout(300); const f = file(await save(A)), B = await openIn(A.context(), f); await B.waitForTimeout(500)
      await A.evaluate(() => { window.showSaveFilePicker = () => new Promise((done) => { window.__pick = () => done({ name: 'copy.bento.html', kind: 'file', queryPermission: async () => 'granted', requestPermission: async () => 'granted', createWritable: async () => ({ write: async () => { window.__wrote = true }, close: async () => {}, abort: async () => {} }), getFile: async () => new File([], 'copy.bento.html') }) }) })
      await share(A, 'invite'); await A.waitForTimeout(600)
      const up = await A.evaluate(() => !!window.__pick); await share(B, 'reset'); await B.waitForTimeout(500); await A.bringToFront(); await A.evaluate(() => window.__pick?.()); await A.waitForTimeout(600)
      ok(up && (await A.evaluate(() => window.__wrote === true)) && (await said(A)).join('|').match(/^[^|]*has the keys from before access was reset[^|]*$/), 'access reset while a copy’s file dialog is up: that is all that is said, and not that the copy is saved', await said(A))
      await A.context().close()
    }
    {
      // …where the browser stores nothing: only the window that did it knows
      const s = await open(SHELL); await share(s, 'golive'); await s.waitForTimeout(300); const f = file(await save(s)), room = (await collab(s)).room; await s.context().close()
      const A = await open(f); await A.context().addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('blocked') } })
      await A.goto('about:blank'); await A.goto(f); await A.waitForFunction(() => window.bento?.doc); await A.waitForTimeout(700)
      ok((await A.evaluate(() => window.__ws.length)) > 0, 'nothing can be stored: a shared workbook still connects')
      await share(A, 'reset'); await A.waitForTimeout(400)
      await A.evaluate(() => { const post = BroadcastChannel.prototype.postMessage; BroadcastChannel.prototype.postMessage = function (m) { setTimeout(() => post.call(this, m), 150) } }) // (a window that is busy)
      const O = await openIn(A.context(), f); await O.waitForTimeout(1800)
      ok(!(await O.evaluate((r) => window.__ws.some((u) => u.startsWith(r)), room)) && (await collab(O)).on === false && /has the keys from before access was reset/.test(await toast(O)), '  and an older file opened after a reset never connects', await O.evaluate(() => window.__ws))
      await A.context().close()
    }
    {
      const p = await open(SHELL)
      await p.locator('[data-act="share"]').click()
      ok(await p.locator('[data-share="golive"]').count() === 1 && await p.locator('[data-share="reset"]').count() === 0, '“Reset access…” is not offered on a workbook nobody shared: there is no copy to cut off')
      await p.context().close()
      const q = await open(SHELL)
      await share(q, 'golive'); await q.waitForTimeout(200)
      await save(q)
      await share(q, 'reset'); await q.waitForTimeout(300)
      ok((await collab(q)).on === true && (await word(q)) === 'Share' && !(await claims(q)) && /Not connected/.test(await status(q)), `access reset on a SHARED workbook: this window is out, and the menu does not say nothing leaves the file (${await status(q)})`)
      await share(q, 'golive'); await q.waitForTimeout(200)
      const said = async (x) => /save this workbook, then send/.test(await toast(x))
      ok(await said(q), 'going live with the file behind says to save first')
      await q.context().close()
    }
    {
      const p = await open(SHELL)
      const f = await saveMenu(p, 'Save as new workbook…')
      await p.waitForTimeout(400)
      ok(docIn(f).collab?.room === (await collab(p)).room && docIn(f).collab.on === false, 'a fork’s file has the room its window has')
      ok(await p.evaluate(() => document.querySelector('.dx-dirty').hidden), '  and is not marked unsaved the moment it is saved')
      await p.context().close()
    }
    {
      // a real file handle, so the automatic save runs
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await ctx.addInitScript(() => { window.__disk = [] })
      const p = await openIn(ctx, SHELL)
      await p.evaluate(() => {
        window.showSaveFilePicker = async () => ({
          name: 'Book.bento.html', kind: 'file', queryPermission: async () => 'granted', requestPermission: async () => 'granted',
          createWritable: async () => { let t = ''; return { write: async (x) => { t += typeof x === 'string' ? x : await new Blob([x]).text() }, close: async () => { window.__disk.push(t) } } },
          getFile: async () => new File([window.__disk.at(-1) ?? ''], 'Book.bento.html', { lastModified: 1000 + window.__disk.length }), // a moving date reads as somebody else's write
        })
      })
      await edit(p, 'v1')
      await p.keyboard.press('ControlOrMeta+s')
      await p.waitForFunction(() => window.__disk.length > 0)
      const last = async () => docIn(await p.evaluate(() => window.__disk.at(-1))).collab.on
      const was = await last()
      await share(p, 'golive')
      await p.waitForTimeout(4000)
      ok(was === false && (await last()) === true, `the automatic save writes that it is shared, with nothing else edited (${was} → ${await last()})`)
      await ctx.close()
    }
  })

  await section('\nfiles from before, and the switch turned off', async () => {
    const seed = await open(SHELL)
    const c = await seed.evaluate(() => window.bento.doc.collab)
    await seed.context().close()
    const older = { ...c }
    delete older.on
    await joins('a file that says on: true joins, as it did', withDoc(book({ collab: { ...c, on: true } })), c.room)
    await joins('one older than the switch joins, as it did', withDoc(book({ collab: older })), c.room)
    {
      const p = await open(file(withDoc(book({ collab: { ...c, on: true } }))))
      await share(p, 'stop')
      await p.waitForTimeout(150)
      await staysHomeAfterStop(p)
    }
    {
      const p = await open(SHELL)
      await share(p, 'golive'); await p.waitForTimeout(300)
      await share(p, 'stop'); await p.waitForTimeout(150)
      const { room } = await collab(p)
      await share(p, 'reset')
      await p.waitForFunction((r) => window.bento.doc.collab.room !== r, room)
      await p.waitForTimeout(300)
      ok(/It is not shared/.test(await p.evaluate(() => document.body.innerText)), '“Reset access…” after sharing was stopped says it is not shared')
      const f = file(await save(p)); await p.context().close()
      await staysHome('new keys (“Reset access…”) on a workbook whose sharing was stopped', await open(f), true)
    }
  })
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
async function staysHomeAfterStop(p) {
  const before = (await sockets(p)).length
  const saved = await save(p)
  await edit(p, 'after stopping')
  await p.waitForTimeout(200)
  ok((await sockets(p)).length === before && (await word(p)) === 'Share', 'after “Stop sharing”, saving and editing open nothing new')
  ok(stateOnly(saved), `and ${STATE}`)
  await p.context().close()
  await staysHome('  the stopped file', await open(file(saved)), true)
}
ok(errors.length === 0, `no page errors (${errors.slice(0, 2).join(' | ') || 'none'})`)
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
