#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A deck is only ever written to its OWN file, whatever took its place in the
// window: a dropped deck, a dropped template, a duplicate.
//
//   npm run build:single --prefix slides && node scripts/test-slides-drop-handle-browser.mjs
//
// The packaged editor in Chromium, with REAL files (the origin-private file
// system: the same FileSystemFileHandle a picker or a drop returns), read back
// from disk after each step. Only the two things that need a person are faked:
// the answer to the permission prompt and the choice in the save dialog. Each
// row edits the deck on screen, waits for the automatic save, presses ⌘S, and
// asks which file holds what. `--shell <file>` runs the rows on another build.
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (cond, msg) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
const at = process.argv.indexOf('--shell')
const shell = readFileSync(at > 0 ? process.argv[at + 1] : new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url), 'utf8')
const ORIGIN = 'https://drop.test'
const AUTOSAVE = 3400 // the timer is 2.5 s

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

/** A window on the packaged editor with A.bento.html written, dropped and held. */
async function open({ holdA = true, url = '/slides/', init } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  // everything is answered here or refused: no request leaves the machine
  await ctx.route(/.*/, (r) => r.request().url().startsWith(ORIGIN) && r.request().isNavigationRequest()
    ? r.fulfill({ contentType: 'text/html', body: shell }) : r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.addInitScript(() => {
    const t = window.__t = { refuse: [], picks: [], pick: null, writes: [], gate: null }
    const P = FileSystemFileHandle.prototype
    P.queryPermission = async function () { return t.refuse.includes(this.name) ? 'denied' : 'granted' }
    P.requestPermission = P.queryPermission
    const cw = P.createWritable
    P.createWritable = async function (...a) { t.writes.push(this.name); await t.hold; return cw.apply(this, a) }
    window.showSaveFilePicker = async (o) => {
      t.picks.push({ id: o.id, name: o.suggestedName })
      if (!t.pick) throw new DOMException('cancelled', 'AbortError')
      return (await navigator.storage.getDirectory()).getFileHandle(t.pick, { create: true })
    }
    t.block = (html) => {
      const text = new DOMParser().parseFromString(html, 'text/html').querySelector('#bento-doc')?.textContent
      return text?.trim() ? JSON.parse(text) : null
    }
    t.read = async (name) => {
      try { return t.block(await (await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).text()) }
      catch { return null }
    }
    t.drop = async (name, how) => {
      const h = await (await navigator.storage.getDirectory()).getFileHandle(name)
      DataTransferItem.prototype.getAsFileSystemHandle = async () => how === 'no handle' ? null : h
      t.refuse = how === 'refused' ? [name] : []
      const dt = new DataTransfer()
      dt.items.add(new File([await (await h.getFile()).text()], name, { type: 'text/html' }))
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }
  })
  if (init) await ctx.addInitScript(init)
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.goto(ORIGIN + url)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-title'))
  const w = {
    p, errors, close: () => ctx.close(),
    /** Write a deck file with this title, as an earlier save would have left it. */
    file: (name, title, extra = {}) => p.evaluate(async ([name, title, extra]) => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      delete d.collab
      Object.assign(d, { docId: 'rig-' + name, title }, extra)
      const html = window.bento.serialize()
      const open = 'id="bento-doc">', i = html.indexOf(open) + open.length, j = html.indexOf('</' + 'script>', i)
      const h = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true })
      const s = await h.createWritable()
      await s.write(html.slice(0, i) + JSON.stringify(d).replace(/</g, '\\u003c') + html.slice(j)); await s.close()
      window.__t.writes.length = 0
    }, [name, title, extra]),
    /** Drop it, and wait until its title is the one on screen. */
    async drop(name, title, how = 'writable') {
      await p.evaluate(([n, h]) => window.__t.drop(n, h), [name, how])
      await p.waitForFunction((x) => window.bento.doc.title === x, title)
      await p.waitForTimeout(100)
    },
    edit: async (title) => { await p.locator('.ed-title').fill(title); await p.locator('.ed-title').press('Tab') },
    save: async () => { await p.keyboard.press('ControlOrMeta+s'); await p.waitForTimeout(700) },
    auto: () => p.waitForTimeout(AUTOSAVE),
    menu: async (label) => { // the arrow beside Save
      await p.evaluate(() => document.querySelector('.ed-split-caret').click())
      await p.evaluate((l) => [...document.querySelectorAll('.ed-save-menu .ed-btn')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).startsWith(l)).click(), label)
      await p.waitForTimeout(900)
    },
    hold: () => p.evaluate(() => { window.__t.hold = new Promise((r) => { window.__t.release = r }) }),
    release: async () => { await p.evaluate(() => { window.__t.hold = null; window.__t.release() }); await p.waitForTimeout(700) },
    pick: (name) => p.evaluate((n) => { window.__t.pick = n }, name),
    title: (name) => p.evaluate(async (n) => (await window.__t.read(n))?.title ?? null, name),
    doc: (name) => p.evaluate((n) => window.__t.read(n), name),
    t: () => p.evaluate(() => ({ picks: window.__t.picks, writes: window.__t.writes })),
    said: () => p.evaluate(() => document.querySelector('.ed-autosaved')?.textContent ?? ''),
    chip: () => p.evaluate(() => { const c = document.querySelector('.ed-filechip'); return c && !c.hidden ? c.textContent : null }),
  }
  await w.file('A.bento.html', 'Deck A')
  await w.file('B.bento.html', 'Deck B')
  await w.file('T.bento.html', 'Template T', { template: true, docId: undefined })
  if (holdA) {
    await w.drop('A.bento.html', 'Deck A')
    await w.edit('Deck A, edited')
    await w.auto()
  }
  return w
}

async function row(name, opts, fn) {
  console.log(`\n${name}\n`)
  let w
  try {
    w = await open(opts)
    await fn(w)
    ok(w.errors.length === 0, `no page errors ${w.errors.join('; ')}`)
  } catch (e) { ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) } finally { await w?.close() }
}

try {
  await row('a plain deck, writing allowed (control)', {}, async (w) => {
    ok(await w.title('A.bento.html') === 'Deck A, edited', 'the automatic save writes the edit into the dropped file')
    await w.edit('Deck A, again'); await w.save()
    ok(await w.title('A.bento.html') === 'Deck A, again', 'and so does ⌘S')
    ok((await w.t()).picks.length === 0, 'without a save dialog')
  })

  await row('a template, writing allowed', { holdA: false }, async (w) => {
    const before = JSON.stringify(await w.doc('T.bento.html'))
    await w.drop('T.bento.html', 'Template T')
    ok(await w.said() === 'Opened T.bento.html — ⌘S will save a copy', `it says that ⌘S saves a copy ("${await w.said()}")`)
    await w.edit('My talk'); await w.auto()
    ok(JSON.stringify(await w.doc('T.bento.html')) === before, 'the automatic save leaves the template as it was')
    await w.pick('mine.bento.html'); await w.save()
    const t = await w.t()
    ok(JSON.stringify(await w.doc('T.bento.html')) === before, 'and so does ⌘S')
    ok(t.picks.length === 1 && t.picks[0].name !== 'T.bento.html', `⌘S asks where to save, and does not propose the template (${JSON.stringify(t.picks)})`)
    ok(await w.title('mine.bento.html') === 'My talk', 'the new deck is in the file that was chosen')
    await w.edit('My talk 2'); await w.auto()
    ok(await w.title('mine.bento.html') === 'My talk 2', 'and the automatic save goes on there')
  })

  await row('a template over an open deck', {}, async (w) => {
    await w.drop('T.bento.html', 'Template T')
    await w.edit('My talk'); await w.auto(); await w.save()
    ok(await w.title('A.bento.html') === 'Deck A, edited', 'the deck that was open keeps its file')
    ok((await w.doc('T.bento.html'))?.template === true, 'and the template stays a template')
  })

  for (const how of ['refused', 'no handle']) {
    await row(`a second deck, ${how === 'refused' ? 'writing refused' : 'no handle from the browser'}`, {}, async (w) => {
      await w.drop('B.bento.html', 'Deck B', how)
      ok(await w.said() === 'Opened B.bento.html — ⌘S will save a copy', `it says that ⌘S saves a copy ("${await w.said()}")`)
      ok(await w.chip() === 'B', `the file chip names B (${await w.chip()})`)
      await w.edit('Deck B, edited'); await w.auto()
      ok(await w.title('A.bento.html') === 'Deck A, edited', `the automatic save leaves A's file alone (${await w.title('A.bento.html')})`)
      await w.save()
      ok(await w.title('A.bento.html') === 'Deck A, edited', `⌘S with the dialog cancelled leaves it alone (${await w.title('A.bento.html')})`)
      await w.pick('copy.bento.html'); await w.save()
      ok(await w.title('A.bento.html') === 'Deck A, edited' && await w.title('copy.bento.html') === 'Deck B, edited', '⌘S writes B into the file that was chosen')
      ok(await w.title('B.bento.html') === 'Deck B', 'B itself, which may not be written, is as it was')
      const { picks } = await w.t()
      ok(picks.length === 2 && picks.every((x) => x.id === 'bento-copy' && x.name === 'B.bento.html'), `the dialog is a "copy" one and proposes B's name (${JSON.stringify(picks)})`)
      await w.edit('Deck B, more'); await w.auto()
      ok(await w.title('copy.bento.html') === 'Deck B, more' && await w.title('A.bento.html') === 'Deck A, edited', 'the automatic save goes on in the chosen file')
    })
  }

  // The window was opened with A's file, and nobody holds a handle. A host
  // answers a ⌘S dialog (`bento-doc`) with the window's own file, unasked.
  await row('a deck without a handle in a window opened with a file', { holdA: false, url: '/A.bento.html' }, async (w) => {
    await w.p.evaluate(() => {
      const asked = window.showSaveFilePicker
      window.showSaveFilePicker = async (o) => o.id === 'bento-doc'
        ? (await navigator.storage.getDirectory()).getFileHandle('A.bento.html') : asked(o)
    })
    await w.drop('B.bento.html', 'Deck B', 'refused')
    await w.edit('Deck B, edited'); await w.menu('Save a copy')
    ok((await w.t()).picks.every((x) => x.name === 'B.bento.html'), `"Save a copy…" proposes B's name, not the window's (${JSON.stringify((await w.t()).picks)})`)
    await w.save()
    ok(await w.title('A.bento.html') === 'Deck A', `⌘S does not take the window's file for B's (${await w.title('A.bento.html')})`)
  })

  // The host's part, as home/bridge.js and the extension play it: it hands over
  // the window's own file at launch, and again for a `bento-doc` dialog.
  const host = () => {
    const own = async () => (await navigator.storage.getDirectory()).getFileHandle('own.bento.html')
    Object.defineProperty(window, 'launchQueue', { configurable: true, value: {
      setConsumer: (fn) => { window.__launch = async () => fn({ files: [await own()] }); if (!window.__late) void window.__launch().catch(() => {}) },
    } })
    const asked = window.showSaveFilePicker
    window.showSaveFilePicker = (o) => o.id === 'bento-doc' ? (window.__t.picks.push({ id: o.id }), own()) : asked(o)
  }
  /** Open that file as the window's own document. */
  const openOwn = async (w, name, title) => {
    const html = await w.p.evaluate(async (name) => {
      const root = await navigator.storage.getDirectory()
      const text = await (await (await root.getFileHandle(name)).getFile()).text()
      const s = await (await root.getFileHandle('own.bento.html', { create: true })).createWritable()
      await s.write(text); await s.close()
      return text
    }, name)
    await w.p.route(ORIGIN + '/own.bento.html', (r) => r.fulfill({ contentType: 'text/html', body: html }))
    await w.p.goto(ORIGIN + '/own.bento.html')
    await w.p.waitForFunction((x) => window.bento?.doc?.title === x, title)
    await w.p.waitForTimeout(400)
  }
  await row('a deck opened under a host (control)', { holdA: false, init: host }, async (w) => {
    await openOwn(w, 'A.bento.html', 'Deck A')
    await w.edit('Deck A, edited'); await w.auto()
    ok(await w.title('own.bento.html') === 'Deck A, edited', 'the automatic save writes its own file from the first edit')
    await w.edit('Deck A, again'); await w.save()
    ok(await w.title('own.bento.html') === 'Deck A, again' && (await w.t()).picks.length === 0, 'and so does ⌘S, without asking')
  })
  await row('a template opened under a host', { holdA: false, init: host }, async (w) => {
    await openOwn(w, 'T.bento.html', 'Template T')
    const kept = async () => { const d = await w.doc('own.bento.html'); return d.template === true && d.title === 'Template T' }
    await w.edit('own'); await w.auto()
    ok(await kept(), 'the automatic save leaves the template alone')
    await w.save()
    ok(await kept(), 'and so does ⌘S with the dialog cancelled')
    await w.p.evaluate(() => window.__launch())
    await w.edit('own'); await w.auto()
    ok(await kept(), 'also when the host hands the file over late')
    await w.pick('mine.bento.html'); await w.save()
    const { picks } = await w.t()
    ok(await kept() && await w.title('mine.bento.html') === 'own', '⌘S writes the new deck into the file that was chosen')
    ok(picks.every((x) => x.id === 'bento-copy' && x.name === 'own-copy.bento.html'), `the dialog never proposes the template's own name (${JSON.stringify(picks)})`)
    await w.edit('My talk'); await w.auto(); await w.edit('My talk 2'); await w.save()
    ok(await kept() && await w.title('mine.bento.html') === 'My talk 2' && (await w.t()).picks.length === picks.length, 'and both go on there without asking again')
  })
  await row('Duplicate as new deck under a host', { holdA: false, init: host }, async (w) => {
    await openOwn(w, 'A.bento.html', 'Deck A')
    await w.menu('Duplicate as new deck')
    await w.edit('New deck'); await w.auto(); await w.save()
    ok(await w.title('own.bento.html') === 'Deck A', `with the dialog cancelled, neither save goes into the old file (${await w.title('own.bento.html')})`)
    // the phone apps show their dialog at the first WRITE: cancelled there, the
    // handle was never good for anything, and the automatic save must not ask again
    await w.pick('phantom.bento.html')
    await w.p.evaluate(() => {
      const cw = FileSystemFileHandle.prototype.createWritable
      window.__phantom = 0
      FileSystemFileHandle.prototype.createWritable = async function (...a) {
        if (this.name !== 'phantom.bento.html') return cw.apply(this, a)
        window.__phantom++; throw new Error('cancelled')
      }
    })
    await w.save(); await w.edit('New deck, more'); await w.auto()
    ok(await w.p.evaluate(() => window.__phantom) === 1, 'a dialog cancelled at the write is not opened again by the automatic save')
    await w.pick('new.bento.html'); await w.save()
    await w.edit('New deck 2'); await w.auto()
    ok(await w.title('new.bento.html') === 'New deck 2' && await w.title('own.bento.html') === 'Deck A', 'the new deck goes on in its own file')
  })

  await row('a second deck, writing allowed', {}, async (w) => {
    await w.drop('B.bento.html', 'Deck B')
    ok(await w.said() === 'Opened B.bento.html', `it says that B is open ("${await w.said()}")`)
    await w.edit('Deck B, edited'); await w.auto()
    ok(await w.title('B.bento.html') === 'Deck B, edited' && await w.title('A.bento.html') === 'Deck A, edited', 'the automatic save writes B into B and leaves A')
    await w.edit('Deck B, again'); await w.save()
    ok(await w.title('B.bento.html') === 'Deck B, again' && await w.title('A.bento.html') === 'Deck A, edited', 'and so does ⌘S')
  })

  await row('undo after the second deck was dropped', {}, async (w) => {
    await w.p.evaluate(() => document.activeElement?.blur())
    await w.drop('B.bento.html', 'Deck B')
    for (let i = 0; i < 4; i++) await w.p.keyboard.press('ControlOrMeta+z')
    await w.auto(); await w.save()
    ok(await w.title('B.bento.html') === 'Deck B', `⌘Z does not bring A's work into B's file (${await w.title('B.bento.html')})`)
    await w.edit('Deck B, edited')
    await w.p.evaluate(() => document.activeElement?.blur())
    await w.p.keyboard.press('ControlOrMeta+z')
    ok(await w.p.evaluate(() => window.bento.doc.title) === 'Deck B', 'and still takes back an edit made in B')
  })

  // A's save is held while it seals the deck, B is dropped meanwhile
  await row('a save of the first deck still on its way', { init: () => {
    const enc = SubtleCrypto.prototype.encrypt
    SubtleCrypto.prototype.encrypt = async function (...a) { await window.__t?.gate; return enc.apply(this, a) }
  } }, async (w) => {
    const { p } = w
    await p.evaluate(() => document.querySelector('.ed-split-caret').click())
    await p.evaluate(() => [...document.querySelectorAll('.ed-save-menu .ed-btn')].find((b) => b.textContent.startsWith('Save with password')).click())
    await p.locator('.pw1').fill('pw'); await p.locator('.pw2').fill('pw'); await p.locator('.ed-pwdialog .ok').click()
    await p.waitForTimeout(1200)
    await p.evaluate(() => { let go; window.__t.gate = new Promise((r) => { go = r }); window.__t.go = go; window.__t.writes.length = 0 })
    await w.edit('Deck A, last')
    await p.keyboard.press('ControlOrMeta+s')
    await p.waitForTimeout(300)
    await p.evaluate(() => window.__t.drop('B.bento.html', 'writable'))
    await p.waitForTimeout(1200)
    await p.evaluate(() => { window.__t.go(); window.__t.gate = null })
    await p.waitForFunction(() => window.__t.writes.length > 0)
    ok((await w.t()).writes[0] === 'A.bento.html', `it lands in A's file (${(await w.t()).writes[0]})`)
    await p.waitForFunction(() => window.bento.doc.title === 'Deck B', null, { timeout: 5000 })
    ok(true, 'and then B opens')
  })

  await row('an offer to restore the first deck', { holdA: false }, async (w) => {
    const { p } = w
    // a recovery copy of the starter deck, offered when the page opens again
    const docId = await p.evaluate(async () => {
      const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = 'Recovered work'
      return JSON.stringify(d)
    }).then(async (json) => { const d = JSON.parse(json); await w.file('A.bento.html', 'Deck A', { docId: d.docId }); return d.docId })
    ok(!!docId, 'a deck with an id')
    await p.evaluate(async (docId) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-slides-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = 'Recovered work'
      await new Promise((res, rej) => { const tx = db.transaction('recovery', 'readwrite'); tx.objectStore('recovery').put({ docId, at: Date.now() + 60_000, title: d.title, json: JSON.stringify(d) }); tx.oncomplete = res; tx.onerror = () => rej(tx.error) })
      db.close()
    }, docId)
    // open A's own file as a page
    const html = await p.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('A.bento.html')).getFile()).text())
    await p.route(ORIGIN + '/own', (r) => r.fulfill({ contentType: 'text/html', body: html }))
    await p.goto(ORIGIN + '/own')
    const offer = p.locator('.ed-recover button', { hasText: /^Restore/ })
    await offer.waitFor({ timeout: 8000 })
    ok(true, 'the first deck offers its recovery copy')
    await w.drop('B.bento.html', 'Deck B')
    if (await offer.count()) await offer.click()
    await w.auto()
    ok(await w.title('B.bento.html') === 'Deck B', `it cannot put that copy into B's file (${await w.title('B.bento.html')})`)
  })

  await row('the version on disk of the first deck still waiting for its password', {}, async (w) => {
    const { p } = w
    // another program puts a sealed file in A's place
    await p.evaluate(async () => {
      const b = (n) => btoa(Array.from(n, (x) => String.fromCharCode(x)).join('')), enc = new TextEncoder()
      const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
      const base = await crypto.subtle.importKey('raw', enc.encode('pw'), 'PBKDF2', false, ['deriveKey'])
      const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 1000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
      const d = await window.__t.read('A.bento.html'); d.title = 'A from disk'
      const data = b(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(d)))))
      const h = await (await navigator.storage.getDirectory()).getFileHandle('A.bento.html')
      const s = await h.createWritable()
      await s.write('<!doctype html><script type="application/bento+json" id="bento-doc">' + JSON.stringify({ format: 'bento/enc', v: 1, it: 1000, salt: b(salt), iv: b(iv), data }) + '</' + 'script>'); await s.close()
    })
    await w.edit('Deck A, mine'); await w.auto()
    await p.locator('.ed-disk-load').click()
    await p.locator('.ed-disk-pw input').waitFor()
    ok(true, 'A asks for the password')
    await w.drop('B.bento.html', 'Deck B')
    const pw = p.locator('.ed-disk-pw input')
    if (await pw.count()) { await pw.fill('pw'); await pw.press('Enter'); await p.waitForTimeout(500) }
    // one more edit, so that whatever is on screen is saved
    await p.locator('.ed-title').click(); await p.keyboard.press('End'); await p.keyboard.type(' +'); await p.keyboard.press('Tab')
    await w.auto()
    ok(await w.title('B.bento.html') === 'Deck B +', `it cannot be loaded into B's file (${(await w.title('B.bento.html')) ?? 'sealed with A\'s password'})`)
  })

  // The recovery copy (kernel/src/autosave.ts): refused, with the error Chromium
  // gives; a store that does not open; one that opens late.
  const copies = () => {
    const put = IDBObjectStore.prototype.put, open = IDBFactory.prototype.open
    IDBObjectStore.prototype.put = function (...a) {
      const q = put.apply(this, a), t = this.transaction
      if (window.__tooLarge && this.name === 'recovery') {
        const e = new DOMException('The serialized keys and/or value are too large', 'UnknownError')
        Object.defineProperty(t, 'error', { get: () => e }); q.addEventListener('success', () => t.abort())
      }
      return q
    }
    const store = window.__store = { is: sessionStorage.store ?? 'up', looking: false }
    store.up = new Promise((r) => { store.release = () => { store.is = 'up'; r() } })
    IDBFactory.prototype.open = function (...a) {
      if (store.looking || store.is === 'up') return open.apply(this, a)
      if (store.is === 'down') throw new DOMException('Internal error opening backing store', 'UnknownError')
      const q = {} // late
      void store.up.then(() => {
        const r = open.apply(this, a), pass = (on) => { r[on] = (e) => { q.result = r.readyState === 'done' && !r.error ? r.result : undefined; q.transaction = r.transaction; q[on]?.(e) } }
        for (const on of ['onupgradeneeded', 'onsuccess', 'onerror', 'onblocked']) pass(on)
      })
      return q
    }
  }
  const NO_COPY = /too large for a recovery copy/, IN_FILE = /your changes are saved in the file/
  const notice = (w) => w.p.evaluate(() => document.querySelector('.ed-no-copy')?.innerText ?? '')
  const offers = (w) => w.p.locator('.ed-recover button', { hasText: /^Restore/ }).count()
  /** The title in the recovery copy of a deck, or null. */
  const copyOf = (w, docId, put) => w.p.evaluate(async ([docId, put]) => {
    window.__store.looking = true
    const db = await new Promise((res) => { const r = indexedDB.open('bento-slides-autosave'); r.onsuccess = () => res(r.result) })
    window.__store.looking = false
    const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = put; d.docId = docId
    const t = db.transaction('recovery', put ? 'readwrite' : 'readonly'), s = t.objectStore('recovery')
    if (put) s.put({ docId, at: Date.now() + 60_000, title: put, json: JSON.stringify(d) })
    const snap = await new Promise((res) => { const r = s.get(docId); r.onsuccess = () => res(r.result) })
    db.close()
    return snap?.title ?? null
  }, [docId, put])
  /** Deck A as the page itself, with an earlier recovery copy, in a browser whose store is `store`. */
  const openA = async (w, store) => {
    await copyOf(w, 'rig-A.bento.html', 'Recovered work')
    const html = await w.p.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('A.bento.html')).getFile()).text())
    await w.p.route(ORIGIN + '/own', (r) => r.fulfill({ contentType: 'text/html', body: html }))
    await w.p.evaluate((is) => { sessionStorage.store = is }, store)
    await w.p.goto(ORIGIN + '/own')
    await w.p.waitForFunction(() => window.bento?.doc?.title === 'Deck A' && document.querySelector('.ed-title'))
  }

  await row('no room for a recovery copy, in a deck without a file of its own', { holdA: false, init: `(${host})(); (${copies})()` }, async (w) => {
    await openOwn(w, 'T.bento.html', 'Template T')
    await w.p.evaluate(() => { window.__tooLarge = true })
    await w.edit('My talk'); await w.auto()
    const first = await notice(w)
    await w.p.evaluate(() => window.__launch()); await w.edit('My talk 2'); await w.auto()
    const late = await notice(w)
    ok([first, late].every((x) => NO_COPY.test(x) && !IN_FILE.test(x) && /Save the file/.test(x)), `it says to save the file, never that the changes are in it, also when the host hands over the template (${JSON.stringify([first, late])})`)
    await w.pick('mine.bento.html'); await w.save(); await w.edit('My talk 3'); await w.auto()
    ok(IN_FILE.test(await notice(w)) && await w.title('mine.bento.html') === 'My talk 3', `once it has its file, it says that they are (${JSON.stringify(await notice(w))})`)
  })

  await row('what was said about the first deck’s recovery copy', { init: copies }, async (w) => {
    await w.p.evaluate(() => { window.__tooLarge = true })
    await w.edit('Deck A, large'); await w.auto()
    ok(IN_FILE.test(await notice(w)), 'it is said for the first deck (control)')
    // its automatic save is still writing when the second deck is dropped
    await w.hold(); await w.edit('Deck A, larger'); await w.auto()
    await w.p.evaluate(() => { window.__tooLarge = false; return window.__t.drop('B.bento.html', 'writable') })
    await w.release(); await w.p.waitForFunction(() => window.bento.doc.title === 'Deck B')
    await w.p.waitForTimeout(300); const then = await notice(w)
    await w.auto()
    ok(then === '' && await notice(w) === '', `it is not said for the second (${JSON.stringify([then, await notice(w)])})`)
    ok(await w.title('A.bento.html') === 'Deck A, larger' && await w.title('B.bento.html') === 'Deck B', 'and each is in its own file')
    await w.p.evaluate(() => { window.__tooLarge = true }); await w.edit('Deck B, large'); await w.auto()
    ok(IN_FILE.test(await notice(w)), 'the second gets its own, when it is true of it')
  })

  await row('the first deck’s recovery copy is read when the second is open', { holdA: false, init: copies }, async (w) => {
    await openA(w, 'late')
    await w.drop('B.bento.html', 'Deck B')
    await w.p.evaluate(() => window.__store.release()); await w.p.waitForTimeout(1500)
    ok(await offers(w) === 0, 'it is not offered in the second')
    await w.auto()
    ok(await copyOf(w, 'rig-A.bento.html') === 'Recovered work' && await w.title('B.bento.html') === 'Deck B', 'and stays for the first')
  })

  for (const way of ['Duplicate', 'drop']) {
    await row(`${way}, after an edit, while the first deck’s recovery copy is still being read`, { holdA: false, init: copies }, async (w) => {
      await openA(w, 'late')
      await w.edit('Deck A, just now')
      if (way === 'drop') { await w.auto(); await w.drop('B.bento.html', 'Deck B', 'refused') } else await w.menu('Duplicate as new deck')
      await w.p.evaluate(() => window.__store.release()); await w.p.waitForTimeout(1200)
      ok(await copyOf(w, 'rig-A.bento.html') === 'Recovered work' && await offers(w) === 0, `nobody has seen it, so it stays (${await copyOf(w, 'rig-A.bento.html')})`)
    })
  }

  await row('the first deck’s copy is written, and its versions are read, when the second is open', { holdA: false, init: copies }, async (w) => {
    await openA(w, 'late')
    await w.p.evaluate(() => new Promise((res) => { window.__store.looking = true; const r = indexedDB.open('bento-slides-autosave'); window.__store.looking = false; r.onsuccess = () => { const t = r.result.transaction('recovery', 'readwrite'); t.objectStore('recovery').clear(); t.oncomplete = () => { r.result.close(); res() } } }))
    await w.edit('Deck A, just now'); await w.auto()
    await w.p.keyboard.press('ControlOrMeta+k'); await w.p.keyboard.type('Version history'); await w.p.waitForTimeout(200); await w.p.keyboard.press('Enter')
    await w.drop('B.bento.html', 'Deck B', 'refused')
    await w.p.evaluate(() => window.__store.release()); await w.p.waitForTimeout(900)
    ok(await copyOf(w, 'rig-A.bento.html') === 'Deck A, just now', 'the first has its copy')
    ok(!/Backed up/.test(await w.said()), `the second does not say that it has one ("${await w.said()}")`)
    ok(await w.p.locator('.ed-about-overlay').count() === 0, 'nor does the first deck’s Version history open over it')
  })

  await row('another file of the same document, with no room for a copy', { init: copies }, async (w) => {
    await w.file('A2.bento.html', 'Deck A, elsewhere', { docId: 'rig-A.bento.html' })
    await w.p.evaluate(() => { window.__tooLarge = true })
    await w.edit('Deck A, large'); await w.auto()
    await w.drop('A2.bento.html', 'Deck A, elsewhere', 'refused'); await w.edit('Deck A2'); await w.auto()
    ok(NO_COPY.test(await notice(w)) && !IN_FILE.test(await notice(w)), `it is told to save the file (${JSON.stringify(await notice(w))})`)
  })

  await row('a browser that cannot rewrite files', { holdA: false, init: `(${copies})(); Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, writable: false })` }, async (w) => {
    const dot = () => w.p.evaluate(() => [...document.querySelectorAll('.ed-topbar [title]')].map((e) => e.title).find((x) => /^Unsaved changes/.test(x)) ?? '')
    await w.edit('Deck A, just now'); await w.auto(); const first = await dot()
    await w.p.evaluate(() => { window.__tooLarge = true }); await w.drop('B.bento.html', 'Deck B', 'no handle')
    ok(/kept in this browser/.test(first) && /^Unsaved changes/.test(await dot()) && !/kept in this browser/.test(await dot()), `the dot does not say of the second deck what was true of the first ("${await dot()}")`)
  })

  await row('Duplicate, and the recovery copy of the original', { holdA: false, init: copies }, async (w) => {
    await openA(w, 'down'); await w.p.waitForTimeout(2700)
    await w.p.evaluate(() => window.__store.release()); await w.p.waitForTimeout(1500)
    await w.edit('Deck A, just now'); await w.menu('Duplicate as new deck'); await w.auto()
    ok(await copyOf(w, 'rig-A.bento.html') === 'Recovered work' && await offers(w) === 0, `one that could not be read stays for the original, and is not offered in the duplicate (${await copyOf(w, 'rig-A.bento.html')})`)
    await w.p.evaluate(() => { sessionStorage.store = 'up' }); await w.p.goto(ORIGIN + '/own')
    await w.p.locator('.ed-recover button', { hasText: /^Restore/ }).waitFor({ timeout: 8000 })
    ok(true, 'the original offers it when it is opened again')
    // the ordinary way, and one that is refused
    await w.edit('Deck A, now'); await w.menu('Duplicate as new deck')
    ok(await copyOf(w, 'rig-A.bento.html') === 'Deck A, now', `one written at Duplicate holds the edit made just before (${await copyOf(w, 'rig-A.bento.html')})`)
    await w.p.goto(ORIGIN + '/own'); await w.p.waitForTimeout(1200)
    await w.p.evaluate(() => { window.__tooLarge = true })
    await w.edit('Deck A, large'); await w.menu('Duplicate as new deck')
    const at = await notice(w); await w.auto(); const later = await notice(w)
    ok(at === '' && NO_COPY.test(later) && !IN_FILE.test(later), `refused: nothing is said about the original, and the duplicate is told to save its file (${JSON.stringify([at, later])})`)
  })

  await row('Version history of the first deck left open', {}, async (w) => {
    const { p } = w
    await p.keyboard.press('ControlOrMeta+k')
    await p.keyboard.type('Version history')
    await p.waitForTimeout(200)
    await p.keyboard.press('Enter')
    await p.locator('.ed-version-row').first().waitFor({ timeout: 5000 })
    await w.drop('B.bento.html', 'Deck B')
    const version = p.locator('.ed-version-row').first()
    if (await version.count()) await version.click()
    await w.auto()
    ok(await w.title('B.bento.html') === 'Deck B', `it cannot put a version of A into B's file (${await w.title('B.bento.html')})`)
  })

  await row('Duplicate as new deck', {}, async (w) => {
    const { p } = w
    const dup = () => w.menu('Duplicate as new deck')
    const idA = (await w.doc('A.bento.html')).docId
    await w.edit('Deck A, just now')
    await dup() // the dialog is cancelled
    const recovery = await p.evaluate(async (id) => {
      const db = await new Promise((res) => { const r = indexedDB.open('bento-slides-autosave'); r.onsuccess = () => res(r.result) })
      const snap = await new Promise((res) => { const r = db.transaction('recovery').objectStore('recovery').get(id); r.onsuccess = () => res(r.result) })
      db.close()
      return snap?.title
    }, idA)
    ok(recovery === 'Deck A, just now', `an edit made just before is in the original's recovery copy (${recovery})`)
    await w.edit('New deck'); await w.auto()
    const a = await w.doc('A.bento.html')
    ok(a.title === 'Deck A, edited' && a.docId === idA, `with the dialog cancelled, the original's file is left alone (${a.title})`)
    await w.pick('new.bento.html'); await w.save()
    await w.edit('New deck 2'); await w.auto()
    const n = await w.doc('new.bento.html')
    ok(n?.title === 'New deck 2' && n.docId !== idA, `the new deck is saved, and goes on being saved, in its own file (${n?.title})`)
    ok(await w.title('A.bento.html') === 'Deck A, edited', `never in the original's (${await w.title('A.bento.html')})`)
    // a slow first write (a phone app has its dialog there), with the automatic
    // save falling due and the title changing meanwhile
    await w.pick(null); await dup()
    await w.pick('slow.bento.html'); await w.hold(); await w.save()
    await w.edit('Slow deck'); await w.auto(); await w.release()
    await w.edit('Slow deck 2'); await w.auto()
    ok(await w.title('slow.bento.html') === 'Slow deck 2', `a first save that takes long keeps its file (${await w.title('slow.bento.html')})`)
    // typed while the duplicate waits for the old deck's write
    await w.edit('Slow deck 3'); await w.hold(); await w.save()
    await w.pick(null); await dup(); await w.edit('Typed meanwhile'); await w.release()
    ok(await p.evaluate(() => window.bento.doc.title) === 'Typed meanwhile', 'what is typed while a duplicate waits is in it')
    await w.pick('third.bento.html'); await dup()
    await w.edit('Third deck'); await w.auto()
    ok(await w.title('third.bento.html') === 'Third deck' && await w.title('new.bento.html') === 'New deck 2', 'the same when the dialog is answered at once')
    ok((await w.t()).picks.every((x) => x.id === 'bento-copy'), 'every dialog is a "copy" one')
  })
} finally { await browser.close() }

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
