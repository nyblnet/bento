#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Saving is not sharing, in the built apps: slides, spaces and type.
//
//   npm run build:single --prefix <app>   (all three), then
//   node scripts/test-share-opt-in-browser.mjs [slides|spaces|type …]
//
// Every http request is refused and every WebSocket is answered in the page and
// counted, so nothing reaches a relay. In each app, through its own buttons:
//   - a new document, saved and opened again, opens no socket, and its Share
//     button and panel say it is not shared, and that sending it connects nobody;
//   - every way to share switches it on first: the copy it writes connects when it
//     is opened, and its author is told to save their own file too;
//   - “Save a copy…” is as the document is: on after sharing, off before;
//   - a share cancelled at its file dialog leaves the document off, and a second
//     tab of the same file follows the first;
//   - slides: an invite from someone who is not the owner (a copy of their own file)
//     settles the same way, as does a broadcast they may not start;
//   - copies meant to stay off (present-only, template, duplicate, reading) do;
//   - a file from before (switched on, never shared) connects as it did.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'bento-share-opt-in-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const NOBODY = 'Sending this file as it is connects nobody'
const SAVE_TOO = 'Save this file too'

/** A page with no network at all: `sockets` lists what it tried to open. */
async function page() {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
  return { ...await tab(ctx), ctx, close: () => ctx.close() }
}
async function tab(ctx) {
  const sockets = []
  const p = await ctx.newPage()
  await p.route(/^https?:/, (r) => r.abort())
  await p.routeWebSocket(/^wss?:/, (ws) => { sockets.push(ws.url()) }) // never connectToServer
  await p.addInitScript(() => { delete window.showSaveFilePicker })
  p.on('dialog', (d) => d.accept())
  return { p, sockets }
}
const collabOf = (file) => JSON.parse(readFileSync(file, 'utf8').match(/id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)[1]).collab
/** Click the visible control whose text or title starts so; its label, or null. */
const click = (p, starts) => p.evaluate((starts) => {
  const label = (b) => [(b.textContent || '').trim(), b.title || '', b.getAttribute('aria-label') || '']
  const b = [...document.querySelectorAll('button,[role=menuitem],[role=button]')].filter((b) => b.offsetParent !== null).find((b) => label(b).some((l) => starts.some((s) => l.startsWith(s))))
  b?.click()
  return b ? label(b)[0] : null
}, starts)
const SHARE = ['Share — ', 'Not sharing yet', 'Live — ', 'Connecting', 'Share']
/** Open the panel or menu behind `opener` if need be, then press `label`. */
async function press(p, label, opener = SHARE) {
  for (let i = 0; i < 4; i++) {
    const hit = await click(p, [label])
    if (hit !== null) return hit
    await click(p, opener)
    await p.waitForTimeout(350)
  }
  return null
}
let n = 0
/** The file `act` writes. Some apps first ask for a name. */
async function written(p, act) {
  const got = p.waitForEvent('download', { timeout: 9000 }).catch(() => null)
  await act()
  let d = await Promise.race([got, p.waitForTimeout(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got }
  if (!d) return null
  const file = join(dir, `${++n}.bento.html`)
  await d.saveAs(file)
  return file
}
/** Sockets a file opens in a browser that has never seen it. */
async function opens(file) {
  const x = await page()
  await x.p.goto(pathToFileURL(file).href)
  await x.p.waitForTimeout(1300)
  const k = x.sockets.length
  await x.close()
  return k
}
const start = async (at) => { const x = await page(); await x.p.goto(pathToFileURL(at).href); await x.p.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await x.p.waitForTimeout(700); return x }
const save = (p) => written(p, () => p.keyboard.press('ControlOrMeta+s'))
const text = (p) => p.evaluate(() => document.body.innerText)

const APPS = {
  slides: { copy: ['More ways to save', 'Save options', '▾'], on: [['Invite to edit…'], ['View-only copy…'], ['Audience copy…']], off: [['Present-only file…'], ['Template…'], ['Duplicate as new deck…', ['More ways to save', 'Save options', '▾']]] },
  spaces: { copy: ['▾', 'More ways to save', 'Save options'], on: [['Invite to edit…'], ['View-only copy…']], off: [['Save a reading copy…']] },
  type: { on: [['Invite to edit…'], ['View-only copy…']], off: [] },
}
const want = process.argv.slice(2)
try {
  for (const [app, routes] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single')
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    const shell = join(dist, readdirSync(dist).find((f) => f.endsWith('.html')))
    console.log(`\n${app}`)
    let plain
    {
      const x = await start(shell)
      plain = await save(x.p); await x.p.waitForTimeout(900)
      const c = plain && collabOf(plain)
      ok(plain && x.sockets.length === 0 && c.on === false && c.shared === false, `a new document, saved: ${x.sockets.length} sockets (on ${c?.on})`)
      const again = plain ? await opens(plain) : -1
      ok(again === 0, `opened again by someone else: ${again} sockets`)
      const title = await x.p.evaluate(() => [...document.querySelectorAll('button')].some((b) => (b.title + (b.getAttribute('aria-label') ?? '')).match(/Not sharing yet|Share — invite people/)))
      await press(x.p, 'Go live\u0000', SHARE).catch(() => {}) // opens the panel; there is no such button
      let said = await text(x.p); if (!said.includes(NOBODY)) { await click(x.p, SHARE); await x.p.waitForTimeout(400); said = await text(x.p) }
      ok(title && said.includes('Not live') && said.includes(NOBODY), `its Share button and panel say so (${title}, ${said.includes('Not live')}, ${said.includes(NOBODY)})`)
      await x.close()
    }
    for (const [label, opener] of routes.on) {
      const x = await start(plain)
      const file = await written(x.p, () => press(x.p, label, opener))
      await x.p.waitForTimeout(300)
      const told = (await text(x.p)).includes(SAVE_TOO)
      const k = file ? await opens(file) : -1
      ok(file && k === 1 && collabOf(file).on === true, `“${label}”: the copy connects when it is opened (${k})`)
      const own = await save(x.p)
      ok(told && own && collabOf(own).on === true && await opens(own) === 1, `and its author is told to save their own file, which then connects too (${told})`)
      await x.close()
    }
    {
      // the file dialog of a share action, cancelled
      const x = await start(plain)
      await x.p.evaluate(() => { window.showSaveFilePicker = async () => { window.asked = (window.asked ?? 0) + 1; throw new DOMException('cancelled', 'AbortError') } })
      for (const [label, opener] of routes.on) {
        const n = await x.p.evaluate(() => window.asked ?? 0)
        await press(x.p, label, opener); await x.p.waitForTimeout(700)
        // a document with history first asks whether to include it
        if (await x.p.evaluate((n) => (window.asked ?? 0) === n, n)) { await x.p.keyboard.press('Enter'); await x.p.waitForTimeout(700) }
      }
      const s = await x.p.evaluate(() => { delete window.showSaveFilePicker; return { asked: window.asked, c: window.bento.doc.collab } })
      await x.p.keyboard.press('Escape')
      const own = await save(x.p)
      ok(s.asked === routes.on.length && s.c.on === false && s.c.shared === false && own && await opens(own) === 0, `a share cancelled at its file dialog (${s.asked} of ${routes.on.length}): the document stays off`)
      await x.close()
    }
    {
      // the same file in a second tab
      const x = await start(plain), y = await tab(x.ctx)
      await y.p.goto(pathToFileURL(plain).href); await y.p.waitForTimeout(1200)
      await x.p.bringToFront(); await press(x.p, 'Go live'); await x.p.waitForTimeout(900)
      const c = await y.p.evaluate(() => window.bento.doc.collab)
      await y.p.bringToFront()
      const own = await save(y.p)
      ok(x.sockets.length === 1 && y.sockets.length === 1 && c.on === true && own && collabOf(own).on === true, `shared in one tab: the other follows, and saves a file that connects (${x.sockets.length}, ${y.sockets.length})`)
      await x.close()
    }
    {
      const x = await start(plain)
      const hit = await press(x.p, 'Go live')
      await x.p.waitForTimeout(500)
      const told = (await text(x.p)).includes(SAVE_TOO), own = await save(x.p)
      ok(hit && x.sockets.length === 1 && told && own && await opens(own) === 1, `“Go live”: it connects, and a file saved after it does too (${x.sockets.length}, ${told})`)
      if (routes.copy) {
        const later = await written(x.p, () => press(x.p, 'Save a copy…', routes.copy)), y = await start(plain)
        const before = await written(y.p, () => press(y.p, 'Save a copy…', routes.copy)); await y.close()
        ok(later && before && await opens(later) === 1 && await opens(before) === 0, '“Save a copy…”: connects after sharing, not before')
      }
      const stop = await press(x.p, 'Stop sharing'); await x.p.waitForTimeout(300)
      const off = await save(x.p)
      ok(stop && off && await opens(off) === 0, '“Stop sharing”, then saved: it stays off')
      await x.close()
    }
    if (app === 'slides') {
      // a live show, from the speaker window
      const x = await start(plain)
      await press(x.p, 'Slideshow', ['More ways to present']); await x.p.waitForTimeout(1500)
      const popup = x.p.waitForEvent('popup', { timeout: 6000 }).catch(() => null)
      await x.p.keyboard.press('s')
      const speaker = await popup
      await speaker?.waitForTimeout(800)
      const quiet = x.sockets.length
      await speaker?.evaluate(() => document.querySelector('[data-nav="live"]')?.click())
      await x.p.waitForTimeout(1200)
      const c = await x.p.evaluate(() => window.bento.doc.collab)
      ok(speaker && quiet === 0 && x.sockets.length === 1 && c.on === true && !('shared' in c), `a live show: it connects when the presenter goes live, not before (${quiet}, then ${x.sockets.length})`)
      await x.close()
    }
    if (app === 'slides') {
      // someone who is NOT the owner: their invite is a copy of their own file
      const o = await start(plain), copy = await written(o.p, () => press(o.p, 'Invite to edit…'))
      await o.close()
      const as = (name, collab) => {
        const f = join(dir, `member-${name}.bento.html`)
        writeFileSync(f, readFileSync(copy, 'utf8').replace(/(id="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/, (_, a, d, z) => { const doc = JSON.parse(d); Object.assign(doc.collab, collab); return a + JSON.stringify(doc).replace(/</g, '\\u003c') + z }))
        return f
      }
      const stopped = as('stopped', { on: false }), never = as('never', { on: false, shared: false })
      // how the file dialog of “Invite to edit…” ends; 'none' = a browser that only downloads
      const dialog = (p, how) => p.evaluate((how) => {
        window.asked = 0; window.wrote = null
        if (how === 'none') { delete window.showSaveFilePicker; return }
        window.showSaveFilePicker = async () => {
          window.asked++
          if (how === 'cancel') throw new DOMException('cancelled', 'AbortError')
          if (how === 'hold') await new Promise((_, no) => { window.cancelIt = () => no(new DOMException('cancelled', 'AbortError')) })
          return { name: 'copy.bento.html', kind: 'file', createWritable: async () => {
            if (how === 'error') throw new DOMException('disk full', 'QuotaExceededError')
            const parts = []
            return { write: async (b) => { parts.push(b) }, close: async () => { window.wrote = await new Blob(parts).text() }, abort: async () => {} }
          } }
        }
      }, how)
      const now = (x) => x.p.evaluate(() => ({ on: window.bento.doc.collab.on, shared: window.bento.doc.collab.shared, online: window.bento.sync.transports().includes('online'), asked: window.asked, wrote: window.wrote }))
      const invite = async (file, how) => {
        const x = await start(file), had = x.sockets.length
        await dialog(x.p, how)
        await press(x.p, 'Invite to edit…'); await x.p.waitForTimeout(1200)
        return { x, had, s: await now(x) }
      }
      for (const [how, what] of [['cancel', 'cancelled'], ['error', 'with a write error']]) {
        const { x, had, s } = await invite(stopped, how)
        ok(collabOf(copy).ownerPriv === undefined && had === 0 && s.asked === 1 && s.on === false && !('shared' in s && s.shared === false) && !s.online, `a member who stopped, invite ${what}: stopped again (on ${s.on}, online ${s.online})`)
        await dialog(x.p, 'none')
        const own = await save(x.p)
        ok(own && await opens(own) === 0, '…and so is the file they save next')
        await x.close()
      }
      {
        const { x, s } = await invite(never, 'cancel')
        ok(s.asked === 1 && s.on === false && s.shared === false && !s.online, `one nobody shared, cancelled: never shared, as before (on ${s.on}, shared ${s.shared})`)
        await x.close()
      }
      {
        const { x, had, s } = await invite(copy, 'cancel')
        ok(had === 1 && s.asked === 1 && s.on === true && s.online && x.sockets.length === 1, `a member who is live, cancelled: still live, on the same connection (${had}, ${x.sockets.length})`)
        await x.close()
      }
      {
        const { x, s } = await invite(stopped, 'write'), f = join(dir, 'member-copy.bento.html')
        writeFileSync(f, s.wrote ?? '')
        ok(s.wrote && s.on === true && s.online && collabOf(f).on === true && await opens(f) === 1, `a member who stopped, copy written: live again, and the copy connects (on ${s.on})`)
        await x.close()
      }
      for (const [who, file] of [['a member', stopped], ['an owner', plain]]) {
        // pressed again while its dialog is open: one share at a time, or the first
        // one's cancel would switch off what the second had sent out
        const x = await start(file)
        await dialog(x.p, 'hold')
        await press(x.p, 'Invite to edit…'); await x.p.waitForTimeout(600)
        const held = await now(x)
        await press(x.p, 'Invite to edit…'); await x.p.waitForTimeout(600)
        const twice = await now(x)
        await x.p.evaluate(() => window.cancelIt()); await x.p.waitForTimeout(600)
        const s = await now(x)
        await dialog(x.p, 'write'); await press(x.p, 'Invite to edit…'); await x.p.waitForTimeout(1000)
        const after = await now(x)
        ok(held.asked === 1 && held.on === true && twice.asked === 1 && s.on === false && !s.online && after.wrote && after.on === true, `${who} presses Invite twice: one dialog (${twice.asked}), off when it is cancelled, and it works again after`)
        await x.close()
      }
      for (const [button, waits] of [['View-only copy…', false], ['Invite to edit…', true]]) {
        // another deck is dropped while the dialog waits: its sharing is its own.
        // A member's invite is a save of the deck itself, so there the drop has
        // its turn after that save; beside a view-only copy it opens at once.
        const other = as('other', {}), html = readFileSync(other, 'utf8').replace(/"docId":"[^"]+"/, '"docId":"another-deck-0001"')
        const x = await start(stopped), docId = () => x.p.evaluate(() => window.bento.doc.docId)
        await dialog(x.p, 'hold')
        await press(x.p, button); await x.p.waitForTimeout(600)
        await x.p.evaluate(async (html) => {
          const dt = new DataTransfer(); dt.items.add(new File([html], 'other.bento.html', { type: 'text/html' }))
          const at = document.querySelector('.ed-canvas-wrap')
          for (const k of ['dragover', 'drop']) at.dispatchEvent(new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: dt }))
        }, html)
        await x.p.waitForTimeout(1200)
        const during = await docId(), was = await now(x)
        await x.p.evaluate(() => window.cancelIt()); await x.p.waitForTimeout(1200)
        const id = await docId(), s = await now(x)
        ok((during !== 'another-deck-0001') === waits && was.asked === 1 && was.on === true && id === 'another-deck-0001' && s.on === true,
          `${button} waits, another deck opened meanwhile, then cancelled: that one stays live (${id}, on ${was.on} then ${s.on})`)
        await x.close()
      }
      {
        // no file dialog at all: the download IS the copy, never a cancel
        const x = await start(stopped)
        const f = await written(x.p, () => press(x.p, 'Invite to edit…')); await x.p.waitForTimeout(500)
        const s = await now(x)
        ok(f && s.on === true && s.online && await opens(f) === 1, `…the same where the browser downloads (on ${s.on})`)
        await x.close()
      }
      {
        // only the owner can broadcast: a member's try leaves sharing as it was
        const x = await start(stopped)
        await press(x.p, 'Slideshow', ['More ways to present']); await x.p.waitForTimeout(1500)
        const popup = x.p.waitForEvent('popup', { timeout: 6000 }).catch(() => null)
        await x.p.keyboard.press('s')
        const speaker = await popup
        await speaker?.waitForTimeout(800)
        const pressed = await speaker?.evaluate(() => { const b = document.querySelector('[data-nav="live"]'); b?.click(); return !!b })
        await x.p.waitForTimeout(1200)
        const s = await now(x)
        ok(speaker && pressed && s.on === false && !s.online && x.sockets.length === 0, `a member who stopped, trying to broadcast: still stopped, and never connected (on ${s.on}, ${x.sockets.length} sockets)`)
        await x.close()
      }
    }
    for (const [label, opener] of routes.off) {
      const x = await start(plain)
      const file = await written(x.p, () => press(x.p, label, opener))
      const k = file ? await opens(file) : -1
      ok(file && k === 0 && x.sockets.length === 0, `“${label}”: stays off (${k})`)
      await x.close()
    }
    {
      const html = readFileSync(plain, 'utf8'), old = join(dir, `old-${app}.bento.html`)
      writeFileSync(old, html.replace(/"on":false,"shared":false/, '"on":true'))
      ok(collabOf(old).on === true && await opens(old) === 1, 'a file from before, switched on and never shared: connects as it did')
    }
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
