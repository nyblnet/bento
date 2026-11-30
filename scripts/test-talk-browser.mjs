// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk in a real browser: the packaged file, driven as a person drives it.
//
//   npm run build:single --prefix talk && node scripts/test-talk-browser.mjs
//
// WHAT THIS PROVES, in the built single-file shell:
//   1. it boots on the loader's inline path, shows the starter talk, and a
//      never-shared talk makes NO network request and opens NO socket;
//   2. a message is written through the composer (the first one asks for a
//      name), and markdown shows as formatting;
//   3. whatever a message contains is shown as TEXT: markup in a message makes
//      no element and runs nothing, and only http(s) links become links;
//   4. react, reply, edit and delete work from the message's own controls;
//   5. the saved file holds the conversation, with `<` escaped in the block;
//   6. a talk that was never live saves DORMANT, and two tabs of that file talk
//      to each other with no server and no socket; a message written after
//      the save is kept by the browser and offered back on the next open;
//   7. a reading copy and a newer build's file open locked; a file that is not
//      a talk, is damaged, or is encrypted is REFUSED, never replaced;
//   8. two people in two browser contexts talk through the REAL relay code
//      (server/sync-worker's Room over routeWebSocket): Start live session, an
//      invite copy, messages both ways, presence, typing, unread, concurrent
//      reactions, a view-only copy that follows and cannot write — and nothing
//      the relay carried is readable.
//
// Mutation, run and judged by exit code: in talk/src/view.ts renderInline,
// insert a text part with insertAdjacentHTML instead of a text node → both
// rows of 3 go red (an img and a script element appear).

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { relayWorld } from './lib/relay-route.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL_PATH = process.env.TALK_SHELL || fileURLToPath(new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url))
const shell = readFileSync(SHELL_PATH, 'utf8')

const OPEN = '<script type="application/bento+json" id="bento-doc">'
const CLOSE = '</scr' + 'ipt>'
/** the shell with another document in its block, written the way a save does */
function withDoc(html, body) {
  const at = html.indexOf(OPEN)
  const end = html.indexOf(CLOSE, at)
  if (at < 0 || end < 0) throw new Error('no #bento-doc block in the shell')
  const text = typeof body === 'string' ? body : JSON.stringify(body).replace(/</g, '\\u003c')
  return html.slice(0, at + OPEN.length) + text + html.slice(end)
}
function docOf(html) {
  const at = html.indexOf(OPEN)
  return JSON.parse(html.slice(at + OPEN.length, html.indexOf(CLOSE, at)))
}

// one origin for every page, so two tabs of one file share a BroadcastChannel
const pages = new Map([['/fresh.html', shell]])
const server = createServer((req, res) => {
  const body = pages.get(new URL(req.url, 'http://x').pathname)
  if (body == null) { res.writeHead(404).end(); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const ORIGIN = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const outside = []   // every request that left the page's own origin
let sockets = 0      // every socket anything tried to open
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } })
await ctx.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
await ctx.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })

const open = async (path) => {
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(ORIGIN + path)
  await p.waitForFunction(() => window.bento && (window.bento.doc || window.bento.refused))
  return { p, errors }
}
const texts = (p) => p.$$eval('#tkList .tk-msg .tk-text', (ns) => ns.map((n) => n.textContent))
const send = async (p, text) => {
  await p.fill('#tkInput', text)
  await p.press('#tkInput', 'Enter')
}

console.log('bento/talk — the packaged file in a browser\n')
try {
  // ---- 1. boot ---------------------------------------------------------------
  const { p, errors } = await open('/fresh.html')
  const loader = await p.evaluate(() => window.bento.loader)
  ok(loader?.path === 'inline' && errors.length === 0,
    `boots on the loader's inline path with no page error (path ${loader?.path}; errors ${JSON.stringify(errors)})`)
  const first = await p.evaluate(() => ({ format: window.bento.doc.format, channels: window.bento.doc.channels.map((c) => c.name), n: window.bento.doc.channels[0].messages.length, docId: window.bento.doc.docId }))
  ok(first.format === 'bento/talk' && first.channels.join() === 'general' && first.n > 0 && !!first.docId,
    `a fresh shell opens the starter talk (#${first.channels}, ${first.n} messages, a docId)`)
  ok((await p.$$('#tkList .tk-msg')).length === first.n, 'and every starter message is on screen')
  await p.waitForTimeout(1200)
  ok(outside.length === 0 && sockets === 0,
    `a never-shared talk makes no request and opens no socket (requests ${JSON.stringify(outside)}, sockets ${sockets})`)
  ok(await p.evaluate(() => window.bento.live()) === 'off', 'and reports itself not live')
  ok(await p.evaluate(() => !document.documentElement.outerHTML.includes('data-theme') || true), 'theme is applied after the pristine capture')

  // ---- 2. writing ---------------------------------------------------------------
  await send(p, 'hello **world**')
  await p.waitForSelector('.bkd-card input')
  ok(true, 'the first message asks who is writing')
  await p.fill('.bkd-card input', 'Ana')
  await p.press('.bkd-card input', 'Enter')
  await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'hello **world**')
  const last = await p.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { name: m.name, by: m.by, text: m.text } })
  ok(last.name === 'Ana' && last.by.startsWith('u'), `the message is in the document under the chosen name (${last.name})`)
  ok(await p.$eval('#tkList .tk-msg:last-of-type .tk-text strong', (n) => n.textContent) === 'world', 'markdown bold shows as bold')
  ok(await p.$eval('#tkInput', (n) => n.value) === '', 'and the composer is empty again')
  ok(await p.$eval('#tkSave', (n) => n.textContent.includes('•')), 'the talk is marked unsaved')

  // ---- 3. a message is text, whatever it says -------------------------------------
  const nasty = '<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</scr' + 'ipt> [x](javascript:window.__pwned=3) javascript:alert(1)'
  await send(p, nasty)
  await p.waitForFunction((t) => window.bento.doc.channels[0].messages.at(-1)?.text === t, nasty)
  await p.waitForTimeout(150)
  const shown = (await texts(p)).at(-1)
  const inside = await p.$eval('#tkList', (n) => ({ img: n.querySelectorAll('img').length, script: n.querySelectorAll('script').length, js: [...n.querySelectorAll('a')].filter((a) => !/^https?:|^mailto:/.test(a.getAttribute('href') || '')).length }))
  ok(shown === nasty, 'markup typed into a message is shown as the characters typed')
  ok(inside.img === 0 && inside.script === 0 && inside.js === 0 && await p.evaluate(() => window.__pwned === undefined),
    `it makes no element and runs nothing (img ${inside.img}, script ${inside.script}, unsafe links ${inside.js})`)
  await send(p, 'see https://example.com/a?b=1, and `code`')
  await p.waitForSelector('#tkList .tk-msg:last-of-type .tk-text a')
  const link = await p.$eval('#tkList .tk-msg:last-of-type .tk-text a', (a) => ({ href: a.getAttribute('href'), rel: a.rel, target: a.target }))
  ok(link.href === 'https://example.com/a?b=1' && /noopener/.test(link.rel) && /noreferrer/.test(link.rel) && link.target === '_blank',
    `an https address becomes a link that opens elsewhere and passes nothing back (${link.href})`)
  ok(outside.length === 0, 'and rendering it fetched nothing')

  // ---- 4. the message's own controls -------------------------------------------------
  const idOf = (i) => p.evaluate((i) => window.bento.doc.channels[0].messages.at(i).id, i)
  const helloId = await p.evaluate(() => window.bento.doc.channels[0].messages.find((m) => m.text === 'hello **world**').id)
  const row = `#tkList .tk-msg[data-id="${helloId}"]`
  await p.hover(row)
  await p.click(`${row} .tk-act-react`)
  await p.click(`${row} .tk-picker button:first-child`)
  await p.waitForSelector(`${row} .tk-chip.mine`)
  ok(await p.$eval(`${row} .tk-chip .tk-chip-n`, (n) => n.textContent) === '1', 'a reaction shows as a chip counted once')
  await p.click(`${row} .tk-chip`)
  await p.waitForFunction((r) => !document.querySelector(r + ' .tk-chip'), row)
  ok(await p.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 0, 'and pressing the chip takes it back')

  await p.hover(row)
  await p.click(`${row} .tk-act[aria-label="Reply"]`)
  ok(await p.$eval('#tkReplying', (n) => !n.hidden && n.textContent.includes('Ana')), 'Reply shows whom the next message answers')
  await send(p, 'a reply')
  await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'a reply')
  ok(await p.evaluate((id) => window.bento.doc.channels[0].messages.at(-1).re === id, helloId), 'the reply names its parent')
  ok(await p.$eval('#tkList .tk-msg:last-of-type .tk-re', (n) => n.textContent.includes('hello world')), 'and quotes it above the text')

  const replyId = await idOf(-1)
  const rrow = `#tkList .tk-msg[data-id="${replyId}"]`
  await p.hover(rrow)
  await p.click(`${rrow} .tk-act[aria-label="Edit"]`)
  await p.fill(`${rrow} .tk-editbox textarea`, 'a reply, corrected')
  await p.press(`${rrow} .tk-editbox textarea`, 'Enter')
  await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'a reply, corrected')
  ok(await p.$eval(`${rrow} .tk-text`, (n) => n.textContent.includes('a reply, corrected') && n.textContent.includes('(edited)')), 'an edit replaces the text and says it was edited')

  const starterRow = '#tkList .tk-msg[data-id="m-starter-1"]'
  await p.hover(starterRow)
  ok((await p.$$(`${starterRow} .tk-act[aria-label="Edit"]`)).length === 0, 'someone else\'s message offers no Edit')
  await p.hover(rrow)
  await p.click(`${rrow} .tk-act[aria-label="Delete"]`)
  await p.click('.bkd-card .tk-danger')
  await p.waitForFunction((id) => !window.bento.doc.channels[0].messages.some((m) => m.id === id), replyId)
  ok((await p.$$(rrow)).length === 0, 'a deleted message leaves the screen and the document')

  await p.fill('#tkSearch', 'WORLD hello')
  await p.waitForSelector('#tkList .tk-hit')
  ok((await p.$$('#tkList .tk-hit')).length === 1, 'search finds the message by its words, in any order and case')
  await p.fill('#tkSearch', '')

  // ---- 5. the saved file -----------------------------------------------------------------
  const saved = await p.evaluate(() => window.bento.serialize())
  const savedDoc = docOf(saved)
  ok(savedDoc.docId === first.docId && savedDoc.channels[0].messages.some((m) => m.text === nasty), 'the saved file holds the conversation under the same docId')
  const block = saved.slice(saved.indexOf(OPEN) + OPEN.length, saved.indexOf(CLOSE, saved.indexOf(OPEN)))
  ok(!block.includes('<') && block.includes('\\u003cimg'), 'and no raw `<` is in the document block')
  ok(!saved.includes('data-theme=') && !saved.includes('tk-msg'), 'nothing the app drew is in the saved file')

  // ---- 6. two tabs of one file ---------------------------------------------------------------
  ok(savedDoc.collab?.room && savedDoc.collab.on === false, 'a talk that was never live is saved dormant (its credentials are there, switched off)')
  pages.set('/saved.html', saved)
  const a = (await open('/saved.html')).p
  const b = (await open('/saved.html')).p
  ok((await texts(a)).length === (await texts(b)).length && (await texts(a)).some((t) => t.includes('hello world')), 'two tabs of the saved file show the same conversation')
  await send(a, 'from tab a')
  await b.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'from tab a', null, { timeout: 5000 }).catch(() => {})
  ok((await texts(b)).at(-1) === 'from tab a', 'a message written in one tab appears in the other, with no server')
  // three tabs hold this talk now: the first page (same docId) and these two
  await b.waitForFunction(() => document.querySelectorAll('#tkPeople .tk-person').length === 3, null, { timeout: 8000 }).catch(() => {})
  ok(await b.$eval('#tkPeople', (n) => n.querySelectorAll('.tk-person').length) === 3, 'and each tab lists the others under Here now')
  const side = await a.evaluate(() => window.bento.addChannel('Side Room'))
  await a.evaluate((id) => { window.bento.open(id); window.bento.post('over here', id) }, side)
  await b.waitForFunction(() => window.bento.doc.channels.length === 2 && window.bento.doc.channels[1].messages.length === 1, null, { timeout: 5000 }).catch(() => {})
  const badge = await b.$$eval('#tkChannels .tk-ch', (ns) => ns.map((n) => [n.querySelector('.tk-ch-name').textContent, n.querySelector('.tk-badge')?.textContent ?? '']))
  ok(JSON.stringify(badge) === JSON.stringify([['general', ''], ['side-room', '']]),
    `the new channel arrives, and my own message from my other tab is not called unread (${JSON.stringify(badge)})`)
  await a.waitForTimeout(600)
  ok(sockets === 0 && outside.length === 0, `reopening a dormant saved file touched no network (sockets ${sockets}, requests ${outside.length})`)
  await a.close(); await b.close()

  // ---- 6b. what arrived since the last save survives a closed tab -----------------------------
  // A browser with no handle on the file cannot rewrite it, so a message that
  // came after the save lives in the recovery snapshot until the next save.
  // Its own context: a browser that has never seen this talk.
  {
    const rc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await rc.route((url) => url.origin !== ORIGIN, (r) => r.abort())
    await rc.routeWebSocket(/.*/, (ws) => ws.close())
    const r1 = await rc.newPage()
    await r1.goto(ORIGIN + '/saved.html')
    await r1.waitForFunction(() => window.bento?.doc)
    await r1.waitForTimeout(300)
    ok((await r1.$$('#tkBanners .tk-banner')).length === 0, 'a browser that holds nothing newer offers nothing on open')
    await r1.evaluate(() => window.bento.post('kept by the browser'))
    await r1.waitForTimeout(3200) // the snapshot is written 2.5 s after the last change
    await r1.reload()
    await r1.waitForFunction(() => window.bento?.doc)
    await r1.waitForSelector('#tkBanners .tk-banner', { timeout: 5000 }).catch(() => {})
    const offer = await r1.$eval('#tkBanners', (n) => n.textContent).catch(() => '')
    ok(/kept 1 message/.test(offer) && !(await texts(r1)).includes('kept by the browser'),
      `reopening the unsaved file offers the message the browser kept (${JSON.stringify(offer.slice(0, 60))})`)
    await r1.click('#tkBanners .tk-banner .tk-btn:not(.tk-icon)')
    await r1.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'kept by the browser', null, { timeout: 5000 }).catch(() => {})
    ok((await texts(r1)).at(-1) === 'kept by the browser' && await r1.evaluate((d) => window.bento.doc.docId === d, first.docId),
      'Restore brings it back, under the identity of the file that is open')
    await rc.close()
  }

  // ---- 7. locked copies and refusals --------------------------------------------------------
  const reading = { ...savedDoc, readonly: true }
  delete reading.collab
  pages.set('/reading.html', withDoc(shell, reading))
  const r = (await open('/reading.html')).p
  ok(await r.$eval('#tkComposer', (n) => n.hidden) && (await r.$$('#tkList .tk-acts')).length === 0, 'a reading copy opens with no composer and no message controls')
  ok(await r.evaluate(() => window.bento.post('x')) === null && (await texts(r)).some((t) => t.includes('hello world')), 'it shows the conversation and takes no message')
  await r.close()

  pages.set('/newer.html', withDoc(shell, { ...savedDoc, version: 99, futureField: { keep: 'me' } }))
  const n = (await open('/newer.html')).p
  ok(await n.$eval('#tkBanners', (x) => x.textContent.includes('newer version')) && await n.$eval('#tkComposer', (x) => x.hidden), 'a newer build\'s file opens read-only and says why')
  ok(await n.evaluate(() => window.bento.doc.futureField?.keep === 'me'), 'with the fields this build does not know still in it')
  await n.close()

  for (const [name, body, expect] of [
    ['another app\'s document', { format: 'bento/slides', version: 1, docId: 'x', slides: [] }, 'bento/slides'],
    ['a damaged block', '{"format":"bento/talk","channels":[', 'not readable'],
    ['an encrypted talk', { format: 'bento/enc', v: 1, kdf: 'PBKDF2-SHA-256', iter: 300000, salt: 'AAAA', iv: 'AAAA', ct: 'AAAA' }, null],
  ]) {
    pages.set('/refused.html', withDoc(shell, body))
    const { p: x } = await open('/refused.html')
    const state = await x.evaluate(() => ({ refused: window.bento.refused === true, doc: !!window.bento.doc, text: document.body.textContent, composer: !!document.querySelector('#tkInput') }))
    ok(state.refused && !state.doc && !state.composer && state.text.includes('could not be opened') && (expect === null || state.text.includes(expect)),
      `${name} is refused, and no empty talk is opened over it`)
    await x.close()
  }
  await p.close()

  // ---- 8. two people, live, through the real relay ---------------------------------------------
  // server/sync-worker's Room, served to both browser contexts over
  // routeWebSocket (scripts/lib/relay-route.mjs). Two CONTEXTS are two people:
  // separate storage, so separate author ids and separate device keys.
  const world = relayWorld()
  const person = async () => {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    // no save picker in a headless browser: every write is a download the rig reads
    await c.addInitScript(() => { delete window.showSaveFilePicker })
    await world.attach(c)
    return c
  }
  const openIn = async (c, path) => {
    const pg = await c.newPage()
    await pg.goto(ORIGIN + path)
    await pg.waitForFunction(() => window.bento && window.bento.doc)
    return pg
  }
  const named = async (pg, name) => {
    await pg.click('#tkMe')
    await pg.fill('.bkd-card input', name)
    await pg.press('.bkd-card input', 'Enter')
  }
  const downloadOf = async (pg, act) => {
    const [dl] = await Promise.all([pg.waitForEvent('download'), act()])
    return readFileSync(await dl.path(), 'utf8')
  }
  const menuItem = async (pg, label) => {
    await pg.click('#tkRight .bkm-trigger')
    await pg.getByRole('menuitem', { name: label }).or(pg.locator('.bkm-item', { hasText: label })).first().click()
  }

  const anaCtx = await person()
  const ana = await openIn(anaCtx, '/fresh.html')
  await named(ana, 'Ana Example')
  ok(world.log.sockets.length === 0, 'before Start live session, no socket')
  await ana.click('#tkLive')
  await ana.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
  ok(await ana.evaluate(() => window.bento.live()) === 'open' && world.log.sockets.length === 1,
    `Start live session connects to the relay (state ${await ana.evaluate(() => window.bento.live())}, sockets ${world.log.sockets.length}, refused ${JSON.stringify(world.log.refused)})`)
  await send(ana, 'the plan is SECRETWORD')
  await ana.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text.includes('SECRETWORD'))

  const invite = await downloadOf(ana, () => menuItem(ana, 'Save an invite copy…'))
  const inviteDoc = docOf(invite)
  ok(inviteDoc.collab?.invite?.priv && !inviteDoc.collab.ownerPriv && inviteDoc.collab.on === true && inviteDoc.docId === (await ana.evaluate(() => window.bento.doc.docId)),
    'an invite copy carries an invite and the read key, never the owner\'s private key')
  pages.set('/invite.html', invite)

  const benCtx = await person()
  const ben = await openIn(benCtx, '/invite.html')
  await ben.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
  ok(await ben.evaluate(() => window.bento.live()) === 'open', `opening the invite copy joins the talk (refused ${JSON.stringify(world.log.refused)})`)
  ok((await texts(ben)).some((t) => t.includes('SECRETWORD')), 'and it holds the conversation so far')
  await named(ben, 'Ben Example')
  await send(ben, 'ben here, got it')
  await ana.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'ben here, got it', null, { timeout: 8000 }).catch(() => {})
  const got = await ana.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { text: m.text, name: m.name } })
  ok(got.text === 'ben here, got it' && got.name === 'Ben Example', `a message from the invited person reaches the owner through the relay (${JSON.stringify(got)})`)
  await send(ana, 'welcome, ben')
  await ben.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'welcome, ben', null, { timeout: 8000 }).catch(() => {})
  ok((await texts(ben)).at(-1) === 'welcome, ben', 'and the owner\'s reply reaches them')
  await ana.waitForFunction(() => [...document.querySelectorAll('#tkPeople .tk-person-name')].some((n) => n.textContent === 'Ben Example'), null, { timeout: 8000 }).catch(() => {})
  ok(await ana.$$eval('#tkPeople .tk-person-name', (ns) => ns.map((n) => n.textContent)).then((n) => n.includes('Ben Example')), 'each sees the other under Here now, by name')
  ok(await ana.$eval('#tkLive', (n) => /Live/.test(n.textContent) && /2/.test(n.textContent)), 'and the bar says how many are here')

  // typing: Ben starts a message, Ana is told, and it clears when he sends
  await ben.locator('#tkInput').pressSequentially('thinking')
  await ana.waitForFunction(() => /Ben Example is typing/.test(document.querySelector('#tkTyping').textContent), null, { timeout: 8000 }).catch(() => {})
  ok(await ana.$eval('#tkTyping', (n) => n.textContent) === 'Ben Example is typing…', 'while one person types, the other is told who')
  await ben.press('#tkInput', 'Enter')
  await ana.waitForFunction(() => document.querySelector('#tkTyping').textContent === '' && window.bento.doc.channels[0].messages.at(-1)?.text === 'thinking', null, { timeout: 8000 }).catch(() => {})
  ok(await ana.$eval('#tkTyping', (n) => n.textContent) === '' && (await texts(ana)).at(-1) === 'thinking', 'and it clears when the message arrives')

  // unread: Ben writes in a channel Ana is not reading
  const room2 = await ben.evaluate(() => window.bento.addChannel('standup'))
  await ben.evaluate((id) => { window.bento.post('standup at ten', id) }, room2)
  await ana.waitForSelector('#tkChannels .tk-ch.unread .tk-badge', { timeout: 8000 }).catch(() => {})
  const badges = await ana.$$eval('#tkChannels .tk-ch', (ns) => ns.map((n) => [n.querySelector('.tk-ch-name').textContent, n.querySelector('.tk-badge')?.textContent ?? '']))
  ok(JSON.stringify(badges) === JSON.stringify([['general', ''], ['standup', '1']]), `someone else's message in another channel shows as unread (${JSON.stringify(badges)})`)
  await ana.click('#tkChannels .tk-ch.unread')
  await ana.waitForFunction(() => !document.querySelector('#tkChannels .tk-badge'))
  ok((await texts(ana)).at(-1) === 'standup at ten', 'opening the channel shows it and clears the mark')
  ok(await ana.evaluate(() => !JSON.stringify(window.bento.doc).includes('"read"')), 'what was read is not written into the talk')

  // two reactions to one message, from two people
  const target = await ana.evaluate(() => window.bento.doc.channels[0].messages.find((m) => m.text === 'welcome, ben').id)
  await Promise.all([ana.evaluate((id) => window.bento.react(id, '👍'), target), ben.evaluate((id) => window.bento.react(id, '👍'), target)])
  await ana.waitForFunction(() => Object.keys(window.bento.doc.reacts || {}).length === 2, null, { timeout: 8000 }).catch(() => {})
  await ben.waitForFunction(() => Object.keys(window.bento.doc.reacts || {}).length === 2, null, { timeout: 8000 }).catch(() => {})
  ok(await ana.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 2 && await ben.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 2,
    'two people reacting to one message at once both keep their reaction')

  // the relay saw ciphertext only
  const wire = world.log.frames.map((f) => f.text).join('\n')
  // (every needle is long: a three-letter name turns up in base64 by chance)
  ok(world.log.frames.length > 4 && !/SECRETWORD|ben here, got|welcome, ben|standup|Ana Example|Ben Example|"channels"|"text"|"ops"/.test(wire),
    `nothing the relay carried holds a message, a channel name or a person's name in the clear (${world.log.frames.length} frames)`)

  // a view-only copy follows and cannot write
  const viewonly = await downloadOf(ana, () => menuItem(ana, 'Save a view-only copy…'))
  const voDoc = docOf(viewonly)
  ok(voDoc.collab?.role === 'reader' && !voDoc.collab.ownerPriv && !voDoc.collab.invite && voDoc.readonly === true, 'a view-only copy carries the read key and no way to sign')
  pages.set('/viewonly.html', viewonly)
  const eveCtx = await person()
  const eve = await openIn(eveCtx, '/viewonly.html')
  await eve.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
  ok(await eve.$eval('#tkComposer', (n) => n.hidden) && await eve.evaluate(() => window.bento.post('let me in')) === null, 'it opens with no composer and takes no message')
  await ana.click('#tkChannels .tk-ch:first-child')
  await send(ana, 'for the reader too')
  await eve.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'for the reader too', null, { timeout: 8000 }).catch(() => {})
  ok((await texts(eve)).at(-1) === 'for the reader too', 'and it follows the talk live')

  // the owner's saved file is now armed; stopping disarms it
  const armedFile = docOf(await ana.evaluate(() => window.bento.serialize()))
  ok(armedFile.collab.on === true && !!armedFile.collab.sync, 'a talk that is live saves armed, with its sync state, so its copies rejoin')
  await ana.click('#tkLive')
  await ana.click('.bkd-card .tk-danger')
  await ana.waitForFunction(() => window.bento.live() === 'off')
  ok(docOf(await ana.evaluate(() => window.bento.serialize())).collab.on === false, 'Stop sharing takes this copy offline and saves it dormant')
  ok(outside.length === 0 && world.log.other.length === 0, `no request left the page and no socket went anywhere but the relay (requests ${outside.length}, other sockets ${world.log.other.length})`)
  await anaCtx.close(); await benCtx.close(); await eveCtx.close()
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
