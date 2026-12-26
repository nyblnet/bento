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
    P.createWritable = async function (...a) { t.writes.push(this.name); return cw.apply(this, a) }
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
    await w.edit('Deck B, edited'); await w.save()
    ok(await w.title('A.bento.html') === 'Deck A', `⌘S does not take the window's file for B's (${await w.title('A.bento.html')})`)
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
    const dup = async () => {
      await p.evaluate(() => document.querySelector('.ed-split-caret').click())
      await p.evaluate(() => [...document.querySelectorAll('.ed-save-menu .ed-btn')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).startsWith('Duplicate as new deck')).click())
      await p.waitForTimeout(900)
    }
    const idA = (await w.doc('A.bento.html')).docId
    await dup() // the dialog is cancelled
    await w.edit('New deck'); await w.auto()
    const a = await w.doc('A.bento.html')
    ok(a.title === 'Deck A, edited' && a.docId === idA, `with the dialog cancelled, the original's file is left alone (${a.title})`)
    await w.pick('new.bento.html'); await w.save()
    await w.edit('New deck 2'); await w.auto()
    const n = await w.doc('new.bento.html')
    ok(n?.title === 'New deck 2' && n.docId !== idA, `the new deck is saved, and goes on being saved, in its own file (${n?.title})`)
    ok(await w.title('A.bento.html') === 'Deck A, edited', `never in the original's (${await w.title('A.bento.html')})`)
    await w.pick('third.bento.html'); await dup()
    await w.edit('Third deck'); await w.auto()
    ok(await w.title('third.bento.html') === 'Third deck' && await w.title('new.bento.html') === 'New deck 2', 'the same when the dialog is answered at once')
    ok((await w.t()).picks.every((x) => x.id === 'bento-copy'), 'every dialog is a "copy" one')
  })
} finally { await browser.close() }

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
