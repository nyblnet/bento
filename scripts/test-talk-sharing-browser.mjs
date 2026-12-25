#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: who a chat is shared with, in the built file, in a browser.
//
//   cd talk && npm run build:single
//   PLAYWRIGHT_MODULE=… node scripts/test-talk-sharing-browser.mjs
//
// Live sessions run through the real relay code in this process
// (scripts/lib/relay-route.mjs). No socket leaves the machine: any other one is
// closed and counted, and the last row says there was none.
//
//  1. two tabs of one chat file: one goes live, the other, open already or
//     opened later, goes live too; a file saved from either is a live one, and
//     its owner is back in the chat on opening it. So it is for a chat that
//     was stopped and is started again, and for a file from before files said
//     whether they had ever been shared.
//  2. a file an earlier build saved with sharing off while its chat was live:
//     the owner opens it, is told it is not live, and one press brings them
//     back with everything written since.
//  3. stopping: this tab leaves and its file stays off; and when the switch is
//     turned off without a Stop, the tab lets go and tells no other tab.
//  4. a view-only copy still follows and still cannot write.
//  5. the line by the composer says who can see what is written: only you,
//     until the chat is first shared; nobody else, once it was stopped;
//     nothing while it is live. It is on screen on a phone and with a second
//     tab open, a screen reader hears it with the field and not with every
//     message, and a copy that cannot write has none.
//  6. inviting is one step: "Save an invite copy…" says beforehand that it
//     makes the talk live, does it, and writes a copy that joins. The dialog
//     cancelled, or the write failing, the talk is as it was: the same
//     credentials, not live, nothing to save, other tabs untouched. It is not
//     live while the dialog is up either, so what happens meanwhile (a tab
//     opened, a tab going live, a save, a Stop, a message) stands as it was
//     done. Only the owner is offered it, and offline mode is respected.

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const shell = readFileSync(process.env.TALK_SHELL || fileURLToPath(new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url)), 'utf8')
const OPEN = '<script type="application/bento+json" id="bento-doc">', CLOSE = '</scr' + 'ipt>'
const docOf = (html) => { const at = html.indexOf(OPEN) + OPEN.length; return JSON.parse(html.slice(at, html.indexOf(CLOSE, at))) }
const withDoc = (doc) => { const at = shell.indexOf(OPEN) + OPEN.length; return shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(CLOSE, at)) }

const pages = new Map()
const server = createServer((req, res) => {
  const body = pages.get(new URL(req.url, 'http://x').pathname)
  body == null ? res.writeHead(404).end() : res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const ORIGIN = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const world = relayWorld()
const errors = [], outside = []

/** one person: a browser of their own, joined to the one relay */
const person = async (name, init) => {
  const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
  await c.route((u) => u.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
  await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, name)
  if (init) await c.addInitScript(init)
  await world.attach(c, name)
  return c
}
let served = 0
const open = async (c, html) => {
  const path = `/t${++served}.html`
  pages.set(path, html)
  const p = await c.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(ORIGIN + path)
  await p.waitForFunction(() => window.bento?.doc && (window.bento.doc.collab || window.bento.doc.readonly))
  return p
}
const download = async (p, act) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }), act()]); return readFileSync(await d.path(), 'utf8') }
const save = (p) => download(p, () => p.click('#tkSave'))
const menu = async (p, label) => { await p.click('#tkRight .bkm-trigger'); await p.locator('.bkm-item', { hasText: label }).first().click({ timeout: 4000 }) }
const live = (p, ms = 5000) => p.waitForFunction(() => window.bento.live() === 'open', null, { timeout: ms }).then(() => true, () => false)
const goLive = async (p) => { await p.click('#tkLive'); return live(p) }
const says = (p, text) => p.evaluate((x) => window.bento.post(x), text)
const hears = (p, text) => p.waitForFunction((x) => JSON.stringify(window.bento.doc.channels).includes(x), text, { timeout: 5000 }).then(() => true, () => false)
const sharing = (p) => p.evaluate(() => { const c = window.bento.doc.collab; return { on: c.on, shared: c.shared, live: window.bento.live() } })
const J = JSON.stringify

/** a chat nobody has shared, saved once: the file most chats start as */
const savedChat = async (c, words = 'first words') => {
  const p = await open(c, shell)
  await says(p, words)
  const file = await save(p)
  await p.close()
  return file
}

console.log('bento/talk — who a chat is shared with\n')
try {
  // ---- 1. two tabs of one chat ----------------------------------------------------------
  {
    const ana = await person('Ana'), ben = await person('Ben')
    const file = await savedChat(ana)
    ok(docOf(file).collab.on === false && world.log.sockets.length === 0, 'a chat nobody shared is saved off, and asked for no socket')
    const one = await open(ana, file), two = await open(ana, file)
    ok(await goLive(one), 'one tab goes live')
    ok(await live(two), `the other, already open, goes live with it (${J(await sharing(two))})`)
    const later = await open(ana, file)
    ok(await live(later), `and so does one opened later from the file as it was (${J(await sharing(later))})`)
    const invite = await download(one, () => menu(one, 'Save an invite copy…'))
    const b = await open(ben, invite)
    ok(await live(b), 'an invited copy joins')
    const files = {}
    for (const [name, p] of [['the tab that went live', one], ['the tab already open', two], ['the tab opened later', later]]) {
      await says(p, 'said in ' + name)
      files[name] = await save(p)
    }
    ok(Object.values(files).every((f) => docOf(f).collab.on === true && !('shared' in docOf(f).collab)), `a file saved from any of them is a live one (${J(Object.fromEntries(Object.entries(files).map(([k, f]) => [k, docOf(f).collab.on])))})`)
    for (const p of [one, two, later]) await p.close()
    for (const [name, f] of Object.entries(files)) {
      await says(b, 'to whoever opens ' + name)
      const back = await open(ana, f)
      ok(await live(back) && await hears(back, 'to whoever opens ' + name), `saved from ${name} and reopened, its owner is in the chat and hears what was said meanwhile`)
      await back.close()
    }
    await ana.close(); await ben.close()
  }
  {
    const eve = await person('Eve')
    const p = await open(eve, await savedChat(eve))
    await goLive(p)
    await p.click('#tkLive')
    await p.locator('.bkd-card button', { hasText: 'Stop sharing' }).click()
    await p.waitForFunction(() => window.bento.live() === 'off')
    const stopped = await save(p)
    await p.close()
    const early = docOf(await savedChat(eve))
    delete early.collab.shared // as builds wrote it before there was such a field
    for (const [name, file] of [['stopped, then started again', stopped], ['saved by an older build', withDoc(early)]]) {
      const c = docOf(file).collab
      const one = await open(eve, file), two = await open(eve, file)
      await two.waitForTimeout(400)
      const before = [(await sharing(one)).live, (await sharing(two)).live]
      await goLive(one)
      const both = [await live(one), await live(two)]
      const later = await open(eve, file)
      both.push(await live(later))
      const saved = [docOf(await save(two)).collab, docOf(await save(later)).collab]
      ok(c.on === false && !('shared' in c) && J(before) === '["off","off"]' && J(both) === '[true,true,true]' && saved.every((x) => x.on === true && x.room === c.room), `a chat ${name}: going live in one tab takes along the tab already open and one opened later, and each saves a live file (${J({ before, both, saved: saved.map((x) => x.on) })})`)
      for (const x of [one, two, later]) await x.close()
    }
    await eve.close()
  }

  // ---- 2. a file saved off while its chat was live ------------------------------------------
  {
    const ana = await person('Ana'), ben = await person('Ben')
    const a = await open(ana, await savedChat(ana))
    await goLive(a)
    const b = await open(ben, await download(a, () => menu(a, 'Save an invite copy…')))
    await live(b)
    await says(a, 'before the bad save')
    await hears(b, 'before the bad save')
    const bad = docOf(await save(a))
    // as an earlier build's second tab wrote it: off, and with no sync state
    bad.collab.on = false; delete bad.collab.shared; delete bad.collab.sync
    await a.close()
    await says(b, 'while Ana was out')
    const back = await open(ana, withDoc(bad))
    await back.waitForTimeout(600)
    ok((await sharing(back)).live === 'off', 'such a file opens off: nothing is sent for its owner behind their back')
    await says(back, 'written while cut off')
    ok(await goLive(back) && await hears(back, 'while Ana was out') && await hears(b, 'written while cut off'), 'one press of Start live session brings the owner back, and both sides get what they missed')
    const same = (p) => p.evaluate(() => window.bento.doc.channels[0].messages.map((m) => m.text))
    const [ta, tb] = [await same(back), await same(b)]
    ok(J(ta) === J(tb) && new Set(ta).size === ta.length, `with every message once, in one order (${ta.length} and ${tb.length} messages)`)
    ok(docOf(await save(back)).collab.on === true, 'and saving it now saves a live file')
    await ana.close(); await ben.close()
  }

  // ---- 3. stopping ---------------------------------------------------------------------------
  {
    const ana = await person('Ana')
    const a = await open(ana, await savedChat(ana))
    await goLive(a)
    await a.click('#tkLive')
    await a.locator('.bkd-card button', { hasText: 'Stop sharing' }).click()
    await a.waitForTimeout(300)
    ok((await sharing(a)).live === 'off' && docOf(await save(a)).collab.on === false, 'stopped, this copy is off and is saved off')
    const back = await open(ana, await save(a))
    const n = world.log.sockets.length
    await back.waitForTimeout(600)
    ok((await sharing(back)).live === 'off' && world.log.sockets.length === n, 'and opened again it asks for no socket')
    await back.close()
    await goLive(a)
    const other = await open(ana, await save(a))
    await live(other)
    // the switch alone, then 'doc': nobody pressed Stop
    await a.evaluate(() => { window.bento.doc.collab.on = false; window.bento.post('after the switch was turned off') })
    await a.waitForTimeout(400)
    ok((await sharing(a)).live === 'off' && docOf(await save(a)).collab.on === false, `a tab whose switch is turned off from outside lets go of the relay (${J(await sharing(a))})`)
    ok((await sharing(other)).live === 'open', `and nobody having pressed Stop, the other tab stays live (${J(await sharing(other))})`)
    await ana.close()
  }

  // ---- 4. view-only copies -------------------------------------------------------------------------
  {
    const ana = await person('Ana'), cy = await person('Cy')
    const a = await open(ana, await savedChat(ana))
    await goLive(a)
    const v = await open(cy, await download(a, () => menu(a, 'Save a view-only copy…')))
    await says(a, 'for the reader')
    ok(await live(v) && await hears(v, 'for the reader') && await v.evaluate(() => window.bento.post('no')) === null, 'a view-only copy follows the chat and cannot write to it')
    await ana.close(); await cy.close()
  }

  // ---- 5. who can see this ----------------------------------------------------------------------------
  {
    const ALONE = 'Only you can see this. Start a live session to talk with others.'
    const CUT = 'Not live: what you write here reaches nobody else until you start a live session.'
    const ana = await person('Ana'), cy = await person('Cy')
    /** the line as it is on screen, and as the message field is described */
    const line = (p, id = 'tkReach') => p.evaluate((id) => {
      const n = document.getElementById(id), r = n?.getBoundingClientRect()
      const f = document.getElementById('tkInput'), d = f.getAttribute('aria-describedby')
      const at = r && r.width && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return {
        shown: at && n.contains(at) && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight ? n.textContent : '',
        by: r?.width ? Math.round(f.form.getBoundingClientRect().top - r.bottom) : null,
        said: d ? d.split(' ').map((i) => document.getElementById(i)?.textContent ?? '').join(' ').trim() : '',
        loud: !!n?.closest('[aria-live], [role="log"], [role="status"], [role="alert"]'),
      }
    }, id)
    const is = (l, text) => l.shown === text && l.said === text && !l.loud
    const fresh = await open(ana, shell)
    const l0 = await line(fresh)
    ok(is(l0, ALONE) && l0.by >= 0 && l0.by < 40, `a new chat says, right above the message field, that only you can see it (${J(l0)})`)
    const small = await browser.newContext({ viewport: { width: 360, height: 640 } })
    await world.attach(small, 'phone')
    const ph = await open(small, shell)
    ok(is(await line(ph), ALONE), `also on a phone, with no drawer to open (${J(await line(ph))})`)
    await ph.locator('#tkList .tk-msg').first().hover()
    const id = await says(ph, 'a message to answer')
    await ph.evaluate((re) => window.bento.post('an answer', undefined, re), id)
    await ph.locator('#tkList .tk-thread-link').first().click()
    await ph.waitForTimeout(400)
    ok((await line(ph, 'tkThreadReach')).shown === ALONE, `and above a reply, where the thread covers the channel (${J(await line(ph, 'tkThreadReach'))})`)
    await small.close()
    // how often its words change on the page while messages are written
    await fresh.evaluate(() => { window.__said = 0; const n = document.getElementById('tkReach'); if (n) new MutationObserver((m) => { window.__said += m.length }).observe(n, { childList: true, characterData: true, subtree: true, attributes: true }) })
    for (let i = 0; i < 3; i++) await says(fresh, 'message ' + i)
    ok(is(await line(fresh), ALONE) && await fresh.evaluate(() => window.__said) === 0, 'it stays as it is while messages are written, so it is not read out with each')
    const file = await save(fresh)
    await fresh.evaluate(() => { window.bento.addChannel('spare'); window.bento.archive('c-general') })
    ok((await line(fresh)).shown === '', 'an archived channel, where nothing is written, has no such line')
    await fresh.close()
    const one = await open(ana, file), two = await open(ana, file)
    await two.waitForTimeout(500)
    ok(is(await line(one), ALONE) && is(await line(two), ALONE), 'a second tab of it hides nothing: both say so')
    await goLive(one); await live(two)
    ok((await line(one)).said === '' && (await line(one)).shown === '' && (await line(two)).shown === '', `live, neither says it any more (${J([await line(one), await line(two)])})`)
    const liveFile = await save(one)
    const offline = await person('Offline', () => { localStorage.setItem('bento-offline', 'on') })
    const lo = await line(await open(offline, liveFile))
    ok(is(lo, 'Offline mode is on in this browser: what you write here waits in this file until it is off.'), `a live talk opened in offline mode says that, and not that it is not shared (${J(lo)})`)
    await offline.close()
    const v = await open(cy, await download(one, () => menu(one, 'Save a view-only copy…')))
    await two.close()
    await one.click('#tkLive')
    await one.locator('.bkd-card button', { hasText: 'Stop sharing' }).click()
    await one.waitForTimeout(300)
    ok(is(await line(one), CUT), `stopped, it says what is true then, not that only you can see it (${J(await line(one))})`)
    const back = await open(ana, await save(one))
    ok(is(await line(back), CUT), 'and so does the file saved after that')
    ok((await line(v)).shown === '', 'a view-only copy, which writes nothing, has no such line')
    const reading = await open(ana, await download(one, () => menu(one, 'Save a reading copy…')))
    ok((await line(reading)).shown === '', 'nor has a reading copy')
    await ana.close(); await cy.close()
  }

  // ---- 6. inviting in one step -----------------------------------------------------------------------
  {
    // a save dialog that answers as the page is told to: saved, cancelled, or a disk that fails
    const picker = () => {
      window.__picked = []
      window.showSaveFilePicker = async (o) => {
        window.__picked.push({ name: o.suggestedName, live: window.bento.live(), on: window.bento.doc.collab.on })
        await new Promise((r) => setTimeout(r, window.__wait ?? 400))
        if (window.__answer === 'cancel') throw new DOMException('cancelled', 'AbortError')
        let text = '', at = Date.now()
        return { name: o.suggestedName, kind: 'file', queryPermission: async () => 'granted', requestPermission: async () => 'granted',
          getFile: async () => new File([text], o.suggestedName, { lastModified: at }),
          createWritable: async () => ({
            write: async (d) => { if (window.__answer === 'fail') throw new DOMException('disk full', 'QuotaExceededError'); text += typeof d === 'string' ? d : await new Response(d).text() },
            close: async () => { window.__wrote = text; at = Date.now() }, abort: async () => {} }) }
      }
    }
    const ana = await person('Ana', picker), ben = await person('Ben'), plain = await person('Dee')
    const file = await savedChat(plain)
    const a = await open(ana, file), other = await open(ana, file)
    const state = (p) => p.evaluate(() => ({ collab: JSON.stringify(Object.entries(window.bento.doc.collab).sort()), live: window.bento.live(), save: document.getElementById('tkSave').textContent, line: document.getElementById('tkReach')?.textContent }))
    const answer = (p, x) => p.evaluate((v) => { window.__answer = v }, x)
    const offers = async (p) => {
      await p.click('#tkRight .bkm-trigger')
      const it = p.locator('.bkm-item', { hasText: 'Save an invite copy…' }).first()
      const r = { text: await it.textContent(), off: await it.evaluate((n) => n.disabled || n.getAttribute('aria-disabled') === 'true') }
      await p.keyboard.press('Escape')
      return r
    }
    const o = await offers(a)
    ok(!o.off && /makes this talk live/i.test(o.text), `off, the menu offers an invite copy and says that it makes the talk live (${J(o)})`)
    await a.keyboard.press('Control+k')
    await a.fill('#tkPalInput', 'invite')
    const cmd = await a.$$eval('[role="option"]', (ns) => ns.map((n) => n.textContent).join(' | '))
    ok(/go live and save an invite copy/i.test(cmd), `and so does the switcher's command (${J(cmd)})`)
    await a.keyboard.press('Escape')

    const was = await state(a), otherWas = await state(other)
    for (const how of ['cancel', 'fail']) {
      await answer(a, how)
      const n = await a.evaluate(() => window.__picked.length)
      await menu(a, 'Save an invite copy…').catch(() => {})
      await a.waitForFunction((k) => window.__picked.length > k, n, { timeout: 3000 }).catch(() => {})
      const during = await a.evaluate(() => window.__picked.at(-1))
      await a.waitForTimeout(1500)
      const now = await state(a)
      ok(during?.on === false && during.live === 'off' && J(now) === J(was), `${how === 'cancel' ? 'cancelled' : 'the write failed'}: the talk is exactly as it was (${J({ during, live: now.live, save: now.save, line: now.line, credentials: now.collab === was.collab ? 'the same' : 'changed' })})`)
    }
    ok(J(await state(other)) === J(otherWas), 'and its other tab never went live')
    await a.waitForTimeout(3000)
    ok(J(await state(a)) === J(was), 'nor does it change afterwards')

    await answer(a, 'ok')
    await a.evaluate(() => { delete window.__wrote })
    await menu(a, 'Save an invite copy…').catch(() => {})
    await a.waitForFunction(() => window.__wrote, null, { timeout: 5000 }).catch(() => {})
    const wrote = await a.evaluate(() => window.__wrote ?? null)
    ok(!!wrote && docOf(wrote).collab.on === true && !docOf(wrote).collab.ownerPriv && !('shared' in docOf(wrote).collab) && await live(a) && await live(other), 'saved: the talk is live, in its other tab too, and the copy is a live invite')
    const said = await a.evaluate(() => document.getElementById('tkStatus').textContent)
    ok(/save this talk too/i.test(said), `and its owner is told to save their own file as well (${J(said)})`)
    const b = wrote && await open(ben, wrote)
    ok(!!b && await live(b) && (await says(b, 'hello from Ben'), await hears(a, 'hello from Ben')) && (await says(a, 'hello back'), await hears(b, 'hello back')), 'whoever opens it is in the chat, and both hear each other')
    ok(!!b && (await offers(b)).off, 'someone who was invited is not offered to invite: only the owner can')

    const list = (p) => p.evaluate(() => window.bento.doc.channels[0].messages.map((m) => m.id).join())
    ok(!!b && await list(a) === await list(b), 'with the same messages, each once, on both sides')

    // ---- what else happens while the save dialog is up
    const dialog = async (p, how) => {
      await answer(p, how)
      await p.evaluate(() => { window.__wait = 1500 })
      const n = await p.evaluate(() => window.__picked.length)
      await menu(p, 'Save an invite copy…').catch(() => {})
      await p.waitForFunction((k) => window.__picked.length > k, n, { timeout: 2000 }).catch(() => {})
    }
    const stop = async (p) => { await p.click('#tkLive'); await p.locator('.bkd-card button', { hasText: 'Stop sharing' }).click() }
    const unsaved = (p) => p.evaluate(() => document.getElementById('tkSave').textContent.includes('•'))
    {
      const f = await savedChat(plain), p = await open(ana, f), n = world.log.sockets.length
      await dialog(p, 'cancel')
      const q = await open(ana, f)
      await says(q, 'not for anyone else')
      await p.waitForTimeout(2000)
      ok((await sharing(p)).live === 'off' && (await sharing(q)).on === false && (await sharing(q)).live === 'off' && world.log.sockets.length === n, `a tab opened during a cancelled invite does not go live, and nothing reaches the relay (${J([await sharing(p), await sharing(q)])})`)
      await p.close(); await q.close()
    }
    {
      const f = await savedChat(plain), p = await open(ana, f), q = await open(ana, f)
      await dialog(p, 'cancel')
      await goLive(q)
      await p.waitForTimeout(2000)
      ok(await live(p) && await live(q) && (await state(p)).line === '', `another tab going live during a cancelled invite stands, here too (${J([await sharing(p), await sharing(q)])})`)
      await p.close(); await q.close()
    }
    {
      const p = await open(ana, await savedChat(plain))
      await answer(p, 'ok'); await p.evaluate(() => { window.__wait = 0 })
      await says(p, 'to be saved')
      await p.click('#tkSave')
      await p.waitForFunction(() => window.__wrote, null, { timeout: 4000 }).catch(() => {})
      await says(p, 'written before the dialog')
      await dialog(p, 'cancel')
      // into the file this tab holds, while the dialog is up
      await p.evaluate(() => { window.__answer = 'ok'; delete window.__wrote })
      await p.keyboard.press('Control+s')
      await p.waitForFunction(() => window.__wrote, null, { timeout: 1200 }).catch(() => {})
      await p.evaluate(() => { window.__answer = 'cancel' })
      const f = await p.evaluate(() => window.__wrote ?? null)
      await p.waitForTimeout(1800)
      ok(!!f && docOf(f).collab.on === false && f.includes('written before the dialog'), 'a save during it writes the talk as it is: not live')
      await dialog(p, 'cancel')
      await says(p, 'written during the dialog')
      await p.waitForTimeout(1700)
      const kept = await unsaved(p) || await p.evaluate(() => (window.__wrote ?? '').includes('written during the dialog'))
      ok(kept, 'a message written during a cancelled one is still to be saved, or saved')
      await p.close()
    }
    {
      const p = await open(ana, await savedChat(plain))
      await goLive(p)
      await dialog(p, 'cancel')
      await stop(p)
      await p.waitForTimeout(1900)
      ok((await sharing(p)).on === false && await unsaved(p), 'Stop sharing during a cancelled invite holds, and is still to be saved')
      await goLive(p)
      await dialog(p, 'ok')
      await stop(p)
      await p.waitForTimeout(1900)
      const s = await p.evaluate(() => document.getElementById('tkStatus').textContent)
      ok((await sharing(p)).live === 'off' && !/live now/i.test(s), `and during one that is saved: it does not start again, or say that it is live (${J(s)})`)
      await p.close()
    }

    // ---- offline mode switched in another tab of this browser, meanwhile
    {
      const dee = await person('Dee2', picker)
      const f = await savedChat(plain), p = await open(dee, f), elsewhere = await open(dee, f)
      const offline = (v) => elsewhere.evaluate((x) => (x ? localStorage.setItem('bento-offline', 'on') : localStorage.removeItem('bento-offline')), v)
      await dialog(p, 'ok')
      await offline(true)
      await p.waitForTimeout(1900)
      const s = await p.evaluate(() => document.getElementById('tkStatus').textContent)
      ok((await sharing(p)).on === false && /offline mode/i.test(s) && !/live now/i.test(s), `offline mode switched on during it: the talk did not go live, and it says so (${J(s)})`)
      await offline(false)
      await goLive(p)
      const file = docOf(await p.evaluate(() => window.bento.serialize()))
      await p.close(); await offline(true)
      const back = await open(dee, withDoc(file))
      const held = (await state(back)).line
      await offline(false)
      ok(/offline mode/i.test(held) && await live(back) && (await state(back)).line === '', 'offline mode switched off elsewhere: a live talk that waited for it connects, and stops saying so')
      await dee.close()
    }
    {
      const p = await open(ana, await savedChat(plain))
      await dialog(p, 'ok')
      await goLive(p); await stop(p)
      await p.waitForTimeout(1900)
      ok((await sharing(p)).on === false, 'started and stopped during it: the Stop stands')
      await p.close()
    }
    {
      const f = await savedChat(plain), p = await open(ana, f), q = await open(ana, f)
      await dialog(p, 'ok')
      await p.evaluate(() => { delete window.__wrote })
      await goLive(q); await stop(q)
      const early = await p.evaluate(() => !!window.__wrote)
      await p.waitForFunction(() => window.__wrote, null, { timeout: 4000 }).catch(() => {})
      await p.waitForTimeout(400)
      ok(!early && await p.evaluate(() => !!window.__wrote) && (await sharing(p)).on === false && (await sharing(q)).on === false, `and so it does when both were pressed in another tab (${J([await sharing(p), await sharing(q)])})`)
      await p.close(); await q.close()
    }
    {
      // q is live because its file says so; nobody chose that, so p, off, stays off
      const f = await savedChat(plain), was = await open(ana, f)
      await goLive(was)
      const on = docOf(await was.evaluate(() => window.bento.serialize()))
      await was.close()
      const p = await open(ana, f), q = await open(ana, withDoc(on)), before = [await live(q), (await sharing(p)).on]
      await p.evaluate(() => { delete window.__wrote })
      await dialog(p, 'ok'); await stop(q)
      const early = await p.evaluate(() => !!window.__wrote)
      await p.waitForFunction(() => window.__wrote, null, { timeout: 4000 }).catch(() => {})
      await p.waitForTimeout(400)
      const s = await p.evaluate(() => document.getElementById('tkStatus').textContent)
      ok(J(before) === '[true,false]' && !early && await p.evaluate(() => !!window.__wrote) && (await sharing(p)).on === false && (await sharing(q)).on === false && !/live now/i.test(s), `a Stop in another tab stands when this one was off already (${J([await sharing(p), await sharing(q), s])})`)
      await p.close(); await q.close()
    }

    // twice at once
    const c2 = await open(ana, await savedChat(plain))
    await answer(c2, 'cancel')
    await c2.evaluate(() => { window.__wait = 900 })
    await menu(c2, 'Save an invite copy…').catch(() => {})
    await c2.waitForTimeout(150)
    await answer(c2, 'ok').catch(() => {})
    await menu(c2, 'Save an invite copy…').catch(() => {})
    await c2.waitForTimeout(2200)
    const end = await c2.evaluate(() => ({ asked: window.__picked.length, wrote: !!window.__wrote, on: window.bento.doc.collab.on }))
    ok(end.asked === 1 && end.wrote === end.on, `asked for twice at once, it is done once, and the talk is live only if a copy was written (${J(end)})`)

    const off = await person('Off', () => { localStorage.setItem('bento-offline', 'on') })
    const d = await open(off, file)
    let got = null
    await Promise.all([d.waitForEvent('download', { timeout: 1500 }).then((x) => { got = x }, () => {}), menu(d, 'Save an invite copy…').catch(() => {})])
    ok(got === null && (await sharing(d)).on === false && /offline mode/i.test(await d.evaluate(() => document.getElementById('tkStatus').textContent)), 'in offline mode nothing is written and nothing goes live, and it says why')
    for (const x of [ana, ben, plain, off]) await x.close()
  }

  ok(errors.length === 0, `no page error (${J(errors)})`)
  ok(world.log.other.length === 0 && outside.length === 0, `and nothing left this machine (${J([world.log.other, outside])})`)
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
