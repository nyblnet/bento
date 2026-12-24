#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: replacing what is in the window never shares it, and never stops
// sharing it.
//   npm run build:single --prefix type && node scripts/test-type-never-shared-browser.mjs
//
// scripts/test-share-opt-in-browser.mjs holds the rule for a new document and for
// the share actions. This holds it for every OTHER way a document gets into the
// window: a template, Start from scratch, a .docx, Markdown, pasted JSON, an
// earlier version, a password. Each is run twice, through the app's own menus:
//   - from a file nobody shared: no connection, then or when the file it saves is
//     opened in a browser that has never seen it;
//   - from a file that is live: it stays live, with the same room and key. A template
//     and the JSON of another document are new documents: not shared, and out of the room.
// Every request is refused and every WebSocket is answered here and counted, so
// nothing reaches a relay. The answers are the relay's `ready` and `ack`: without
// them an edit waits in the page, and “sends nothing” would be true of anything.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeZip } from '../kernel/src/convert/zip.ts'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const PASS = 'correct horse battery 9'
const dir = mkdtempSync(join(tmpdir(), 'bento-type-never-shared-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
let n = 0
/** what each page's “paste the JSON” prompt is answered with */
const paste = new WeakMap()

async function open(href, ready = true) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
  const p = await ctx.newPage(), sockets = []
  await p.route(/^https?:/, (r) => r.abort())
  await p.routeWebSocket(/^wss?:/, (ws) => { const s = { open: true, sent: 0, q: 0 }; sockets.push(s); ws.onMessage((m) => { if (m === 'ping') return; s.sent++; if (JSON.parse(m).p) ws.send(`{"ctl":"ack","q":${++s.q}}`) }); setTimeout(() => { try { ws.send('{"ctl":"ready","q":0}') } catch { /* closed already */ } }, 50); ws.onClose(() => { s.open = false }) }) // never connectToServer
  await p.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; navigator.clipboard.writeText = async (x) => { window.__clip = x } })
  p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? paste.get(p) : undefined))
  await p.goto(href)
  if (ready) await p.waitForFunction(() => window.bento?.doc?.collab, null, { timeout: 20000 })
  await p.waitForTimeout(500)
  return { p, sockets, close: () => ctx.close() }
}
/** The file `act` downloads, on disk. */
async function written(p, act) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 12000 }), act()])
  const file = join(dir, `${++n}.bento.html`)
  await d.saveAs(file)
  return file
}
const save = (p) => written(p, () => p.keyboard.press('ControlOrMeta+s'))
/** Sockets a saved file opens in a browser that has never seen it. */
async function opens(file, password) {
  const x = await open(pathToFileURL(file).href, !password)
  if (password) {
    await x.p.fill('.t-pwgate input', password); await x.p.keyboard.press('Enter')
    await x.p.waitForFunction(() => window.bento?.doc?.collab, null, { timeout: 20000 })
  }
  await x.p.waitForTimeout(1200)
  const k = x.sockets.length
  await x.close()
  return k
}
const now = (p) => p.evaluate(() => {
  const d = window.bento.doc, c = d.collab ?? {}
  return { docId: d.docId, room: c.room, key: c.key, on: c.on, shared: c.shared, online: window.bento.sync.transports().includes('online'), text: d.body.map((b) => b.text).join('\n') }
})
/** Edit the document in the window: how many frames go out, on any socket. */
async function editSends(x) {
  const count = () => x.sockets.reduce((a, k) => a + k.sent, 0)
  await x.p.waitForTimeout(600) // what was under way is out
  const was = count()
  await x.p.evaluate(() => { const id = window.bento.doc.body[0].id; window.bento.store.commit((d) => { d.body.find((b) => b.id === id).text += ' private' }); window.bento.sync.flush() })
  await x.p.waitForTimeout(500)
  return count() - was
}
const row = async (p, label) => { await p.click('#mark'); await p.locator('#fileMenu button', { hasText: label }).first().click() }
const pick = async (p, label, file) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), row(p, label)]); await c.setFiles(file) }

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const docx = Buffer.from(await writeZip(Object.entries({
  '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
  'word/document.xml': `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>From Word.</w:t></w:r></w:p></w:body></w:document>`,
}).map(([name, s]) => ({ name, data: new TextEncoder().encode(s) })), { store: true }))

/** `fresh`: it is a NEW document afterwards. `password`: what the saved file asks for. */
const ROUTES = {
  'a template': { fresh: true, async run(p) {
    await row(p, 'Start from a template')
    await p.click('.t-tpl-card[data-template="letter"]')
    const go = p.locator('.t-tpl-confirm-foot button').last()
    if (await go.waitFor({ timeout: 1500 }).then(() => true, () => false)) await go.click()
  } },
  'Start from scratch': { run: (p) => row(p, 'Start from scratch') },
  'a Word document': { async run(p) {
    await pick(p, 'Open Word document (.docx)', { name: 'a.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx })
    await p.waitForFunction(() => window.bento.doc.body.some((b) => b.text === 'From Word.'))
    await p.locator('.t-docx .t-primary').click()
  } },
  'a Markdown file': { async run(p) {
    await pick(p, 'Import Markdown', { name: 'a.md', mimeType: 'text/markdown', buffer: Buffer.from('# From Markdown\n\nText.\n') })
    await p.waitForFunction(() => window.bento.doc.body.some((b) => b.text === 'From Markdown'))
  } },
  // what “Copy document JSON” gives an AI to edit: the keys are left out of it
  'JSON without the sharing keys': { run: (p) => p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize()); delete d.collab; d.body = [{ id: 'j1', kind: 'para', text: 'From JSON.' }]
    window.bento.loadDoc(JSON.stringify(d))
  }) },
  'its own JSON, copied and pasted in About': { async run(p) {
    await row(p, 'About')
    await p.getByRole('button', { name: 'Copy document JSON' }).click()
    await p.waitForFunction(() => window.__clip)
    paste.set(p, await p.evaluate(() => { const d = JSON.parse(window.__clip); d.body = [{ id: 'j3', kind: 'para', text: d.collab ? 'KEYS WERE COPIED' : 'From About.' }]; return JSON.stringify(d) }))
    await p.getByRole('button', { name: 'Replace from JSON…' }).click()
    await p.waitForFunction(() => window.bento.doc.body[0].text === 'From About.', null, { timeout: 5000 })
    await p.keyboard.press('Escape')
  } },
  'JSON of another document': { fresh: true, run: (p) => p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize()); delete d.collab; d.docId = 'another-document-0001'; d.body = [{ id: 'j2', kind: 'para', text: 'Somebody else’s.' }]
    window.bento.loadDoc(JSON.stringify(d))
  }) },
  'an earlier version': { async run(p) {
    await row(p, 'Version history')
    await p.getByRole('button', { name: 'Name current version…' }).click()
    await p.keyboard.type('First'); await p.keyboard.press('Enter')
    await p.waitForTimeout(400)
    await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); d.body = [{ id: 'v1', kind: 'para', text: 'Later.' }]; window.bento.loadDoc(JSON.stringify(d)) })
    await p.locator('.t-hist .t-hist-row', { hasText: 'First' }).first().click()
    await p.getByRole('button', { name: 'Restore this version' }).click()
    await p.waitForFunction(() => !window.bento.doc.body.some((b) => b.text === 'Later.'))
  } },
  'a password': { same: true, password: PASS, async run(p) {
    await p.click('#saveMore')
    await p.locator('#saveMenu [role=menuitem]', { hasText: 'Save with password' }).click()
    for (const i of await p.locator('.t-pwdlg input[type=password]').all()) await i.fill(PASS)
    await written(p, () => p.locator('.t-pwdlg button[type=submit]').click())
  } },
}

async function route(name, r, plain) {
  const out = []
  const say = (c, m) => out.push([c, m])
  try {
    {
      const x = await open(pathToFileURL(plain).href)
      const was = await now(x.p)
      await r.run(x.p); await x.p.waitForTimeout(700)
      const s = await now(x.p)
      say(x.sockets.length === 0 && s.on === false && s.shared === false && !s.online, `${name}, from a file nobody shared: 0 connections (${x.sockets.length}, on ${s.on}, shared ${s.shared})`)
      say((r.fresh ? s.docId !== was.docId : s.docId === was.docId) && (r.same || s.text !== was.text || name === 'an earlier version'), '…and it did what it says')
      const k = await opens(await save(x.p), r.password)
      say(k === 0, `…and the file saved after it connects to nobody (${k})`)
      await x.close()
    }
    {
      const x = await open(pathToFileURL(plain).href)
      await x.p.evaluate(() => { window.bento.sync.share() })
      await x.p.waitForFunction(() => window.bento.sync.transports().includes('online'))
      const was = await now(x.p)
      await r.run(x.p); await x.p.waitForTimeout(700)
      if (r.fresh) {
        const sent = await editSends(x)
        say(sent === 0 && (await now(x.p)).text.includes(' private'), `${name}, over a live file: an edit to it sends nothing to the room (${sent} frames)`)
        const b = await x.p.evaluate(() => { const e = document.querySelector('.tc-share-btn'); return e.className + '|' + e.title })
        say(!/connecting|live\b/i.test(b.split('|')[0]) && /Not sharing yet/.test(b), `…and the Share button says it is not shared (${b.split('|')[1]})`)
      }
      const s = await now(x.p), live = x.sockets.filter((k) => k.open).length
      if (r.fresh) say(s.on === false && s.shared === false && s.room !== was.room && s.key !== was.key && !s.online && live === 0, `${name}, from a live file: the new document is not shared, and has left the room (on ${s.on}, ${live} open)`)
      else say(s.on === true && s.room === was.room && s.key === was.key && s.online && live === 1, `${name}, from a live file: still live, in the same room (on ${s.on}, ${live} open)`)
      const k = await opens(await save(x.p), r.password), want = r.fresh ? 0 : 1
      say(k === want, `…and the file saved after it ${want ? 'joins it' : 'connects to nobody'} (${k})`)
      await x.close()
    }
  } catch (e) { say(false, `${name}: could not continue: ${String(e).split('\n')[0]}`) }
  return out
}

try {
  const x = await open(SHELL)
  if (!(await x.p.locator('#fileMenu').count())) ok(false, 'the bar has a File menu')
  else {
    const plain = await save(x.p)
    ok(x.sockets.length === 0 && await opens(plain) === 0, 'a new document, saved and opened again: 0 connections')
    await x.close()
    {
      // the control for “sends nothing”: the same edit, in the live file itself
      const y = await open(pathToFileURL(plain).href)
      await y.p.evaluate(() => { window.bento.sync.share() })
      await y.p.waitForFunction(() => window.bento.sync.online() === 'open')
      const sent = await editSends(y)
      ok(sent > 0, `an edit to a live file does reach its room (${sent} frames)`)
      // a view-only copy follows that document: nothing may be put in its place
      const copy = await written(y.p, async () => { await y.p.click('.tc-share-btn'); await y.p.getByRole('button', { name: 'View-only copy…' }).click() })
      const v = await open(pathToFileURL(copy).href), was = await now(v.p)
      const text = await v.p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); delete d.collab; d.body = [{ id: 'j4', kind: 'para', text: 'Not theirs.' }]; return JSON.stringify(d) })
      paste.set(v.p, text)
      const json = await v.p.evaluate((x) => window.bento.loadDoc(x), text)
      const s1 = await now(v.p)
      await row(v.p, 'About'); await v.p.getByRole('button', { name: 'Replace from JSON…' }).click(); await v.p.waitForTimeout(300)
      const s2 = await now(v.p), locked = await v.p.evaluate(() => window.bento.store.locked)
      ok(locked && json === false && s1.text === was.text && s2.text === was.text && s2.room === was.room, 'a view-only copy takes no pasted JSON, by script or in About')
      await v.close(); await y.close()
    }
    // three at a time: each has a browser profile of its own
    const todo = Object.entries(ROUTES), done = {}
    await Promise.all([0, 1, 2].map(async () => { for (let e; (e = todo.shift());) done[e[0]] = await route(e[0], e[1], plain) }))
    for (const name of Object.keys(ROUTES)) for (const [c, m] of done[name]) ok(c, m)
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
