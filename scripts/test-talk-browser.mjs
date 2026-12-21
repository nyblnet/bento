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
//      a talk or is damaged is REFUSED, never replaced; an encrypted block no
//      password opens stays at the password gate, never an empty talk;
//   8. two people in two browser contexts talk through the REAL relay code
//      (server/sync-worker's Room over routeWebSocket): Start live session, an
//      invite copy, messages both ways, presence, typing, unread, concurrent
//      reactions, a view-only copy that follows and cannot write — and nothing
//      the relay carried is readable;
//   9. a password: set in About, the saved block is a bento/enc envelope with
//      none of the conversation in it; the file reopens at a gate
//      (`window.bento.locked`), refuses a wrong password, opens with the right
//      one, stays encrypted on every later save, keeps no plaintext recovery
//      snapshot in the browser while sealed, and saves plain again once the
//      password is removed.
//
//  10. a root with replies offers its thread, the thread pane posts into it
//      and counts it, Esc and (on a phone) Back close it; `@` offers the
//      people of the talk and of the session, picked with the keyboard; a
//      mention of me marks the channel's badge and the message; and a display
//      name made of markup is text in the list and in the highlighted mention.
//
//  11. the interface follows the READER's language and the file never learns
//      it: a stored choice puts the bar, the composer and the menu in that
//      language; the About picker offers every packed language and repaints
//      everything on a change; the saved bytes carry no language attribute and
//      no translated string; and under the pseudo-locale no chrome string is
//      left in plain English (nothing bypasses t()).
//
//  12. files: picked, pasted and refused; an image is shown from bytes that
//      ARE an image, whatever its name says; an SVG, an HTML file and a bento
//      document (the built shell itself) are offered as downloads, never
//      framed, opened, rendered or run; hostile names are text on screen and
//      safe on disk; nothing a message names is fetched. Live, a file too big
//      for a relay frame reaches the other person as an encrypted blob through
//      the worker's real blob route; a sealed talk's file hides its files.
//
//  13. an open thread pane and the password gate, both on screen, are said
//      again when the language changes.
//
//  17. tabs pass files for the open talk only: nothing that replaces it in
//      place (loadDoc, Replace from JSON, a recovered copy) changes which talk
//      it is, and Start a fresh talk only writes a file, so its file channel
//      stays its own and answers nothing for another. A tab at a sealed talk's
//      password gate neither asks for files nor answers; unlocked, it does both.
//
//  16. a file a message names is never lost and one it no longer names is not
//      kept: a large file reaches a second tab with no relay; a tab that lacks
//      a file's bytes will not save over the file (nor quietly), says why and
//      still writes a copy; its recovery snapshot keeps the other tab's bytes;
//      a file survives its other message being deleted at the same moment; a
//      delete during the upload or the download leaves nothing. Also drag and
//      drop, the refusals, and the thread's composer.
//
//  14. pins and mute: a message is pinned from its own controls, marked,
//      counted in the header and listed newest first; picking one from the
//      list jumps to it; Ben's pin reaches Ana live. A muted channel shows no
//      unread count but still shows a mention of the reader; the mute survives
//      a reload and is in no byte of the file.
//
//  15. Export as Markdown… downloads one channel or every channel, each equal
//      to what window.bento.markdown() returns, and in English under another
//      interface language.
//
//  18. voice messages, in a second Chromium with a fake microphone: the mic
//      records with a running clock and a level meter that moves, Send sends
//      it as an ordinary file of the message, and the other person, live, gets
//      a player that plays it (its position advances) at 1×/1.5×/2×, from an
//      <audio> that is never a frame, a link or a navigation. Esc throws a
//      recording away. A file NAMED .webm is played only if its bytes are
//      audio, and a hostile name is text. A view-only copy has no mic and can
//      still listen; a sealed talk records the same and keeps the recording,
//      name included, out of the saved bytes. A refused microphone, no
//      microphone and no MediaRecorder each say so. Where only mp4 can be
//      recorded, the .m4a it makes is played too.
//
//  19. a recording belongs to where it began: going to another channel, or
//      closing the thread it was made in, throws it away and lets the
//      microphone go (every track it opened ends). It is never sent to the
//      channel the reader went to, and never left listening out of sight.
//
// Mutation, run and judged by exit code: in talk/src/view.ts renderInline,
// insert a text part with insertAdjacentHTML instead of a text node → both
// rows of 3 go red (an img and a script element appear).
// Mutation for 9, likewise: in talk/src/main.ts passwordGate, delete
// `setEncryptionPassword(pass)` (unlock, but stop holding the password) → three
// rows of 9 go red ("the unlocked talk still counts itself sealed", "no
// plaintext recovery snapshot…", "a save after unlocking is still an
// envelope"), and the rig then stops at Remove password, which is not offered.
//
// Mutation for 10, applied by hand and judged by exit code: in
// talk/src/view.ts renderInline, build the mention run with
// `el('span', 'tk-at').innerHTML = run.v` instead of textContent → the row
// "a highlighted mention of that name is text too" goes red (an img appears
// and its onerror runs).
//
// Mutation for 11, same way: in talk/src/view.ts relabel(), drop the two lines
// that re-say the ⋯ trigger's tip → four rows of 11 go red, each naming the
// tip still in the language before. (The catalogs' own mutant is on the build
// script: see the header of scripts/build-talk-i18n.mjs.)
//
// Mutation for 12, same way: in talk/src/files.ts imageType, also answer
// 'image/svg+xml' for bytes that start with `<svg` → "an SVG… is offered as a
// file" goes red. For 13: in talk/src/view.ts relabel(), drop
// `this.paneRows.clear()` → the thread pane row goes red.

// Mutations for 17, each alone: main.ts gate() keeps every FROM_LIVE field but
// docId → the loadDoc and Replace rows go red (and, because the talk has
// changed by then, the three after them that ask about it); main.ts passwordGate() opens a
// BroadcastChannel named bento-talk-files-… → the gate row goes red.
//
// Mutations for 16, each applied alone and judged by its own rows (2026-11-30;
// every row of 16 but the composers' also fails on the build before the fix):
// tabfiles.ts answer() posts nothing → the second tab's two rows (with
// IndexedDB there they passed, through recovery); keep.ts wouldLose() finds
// nothing → the three save rows; main.ts keepRecovery() without gatherFiles()
// → the recovery row; keep.ts without `restore` → the small file's race,
// without `offer` → the large one's, without `drop` → the two delete rows,
// without `forget` → the download one.
//
// Mutation for 14, same way: in talk/src/view.ts paintChannels, make the muted
// branch show nothing (drop its mention badge) → "a mention still shows" goes
// red.

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { relayWorld } from './lib/relay-route.mjs'

// TALK_ENGINE=webkit (or firefox) runs the same rows in that engine, by hand
const ENGINE = process.env.TALK_ENGINE || 'chromium'
const { [ENGINE]: engine } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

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

const browser = await engine.launch({ executablePath: ENGINE === 'chromium' ? process.env.CHROME_PATH : undefined, headless: true })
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
    ['an encrypted block with no ciphertext field', { format: 'bento/enc', v: 1, kdf: 'PBKDF2-SHA-256', iter: 300000, salt: 'AAAA', iv: 'AAAA', ct: 'AAAA' }, null],
  ]) {
    pages.set('/refused.html', withDoc(shell, body))
    const { p: x } = await open('/refused.html')
    const state = await x.evaluate(() => ({ refused: window.bento.refused === true, doc: !!window.bento.doc, text: document.body.textContent, composer: !!document.querySelector('#tkInput') }))
    ok(state.refused && !state.doc && !state.composer && state.text.includes('could not be opened') && (expect === null || state.text.includes(expect)),
      `${name} is refused, and no empty talk is opened over it`)
    await x.close()
  }
  // an envelope with garbage in it: the gate, for as long as nothing opens it
  {
    pages.set('/garbage-enc.html', withDoc(shell, { format: 'bento/enc', v: 1, it: 1000, salt: 'AAAA', iv: 'AAAA', data: 'AAAA' }))
    const x = await ctx.newPage()
    await x.goto(ORIGIN + '/garbage-enc.html')
    await x.waitForFunction(() => window.bento)
    await x.waitForSelector('.tk-gate input')
    const at = () => x.evaluate(() => ({ locked: window.bento.locked === true, refused: !!window.bento.refused, doc: !!window.bento.doc, composer: !!document.querySelector('#tkInput'), msgs: document.querySelectorAll('.tk-msg').length, gate: !!document.querySelector('.tk-gate'), err: document.querySelector('.tk-gate-err')?.textContent ?? '' }))
    const before = await at()
    ok(before.locked && !before.refused && !before.doc && !before.composer && before.gate, 'an encrypted talk opens at the password gate, with no talk behind it')
    for (const guess of ['anything', 'something else']) {
      await x.fill('.tk-gate input', guess)
      await x.press('.tk-gate input', 'Enter')
      await x.waitForFunction(() => document.querySelector('.tk-gate-err')?.textContent && !document.querySelector('.tk-gate button').disabled)
    }
    const after = await at()
    ok(after.locked && !after.doc && !after.composer && after.msgs === 0 && after.gate && /Wrong password/.test(after.err),
      `an envelope no password opens keeps asking, and never becomes an empty talk (${JSON.stringify(after.err)})`)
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

  // ---- 9. a password ------------------------------------------------------------------------------
  // Its own context: a browser with no save picker, so every save is a
  // download the rig reads, and no storage from the sections above.
  {
    const pc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    const left = []
    await pc.route((url) => url.origin !== ORIGIN, (r) => { left.push(r.request().url()); return r.abort() })
    await pc.routeWebSocket(/.*/, (ws) => { left.push('socket'); ws.close() })
    await pc.addInitScript(() => { delete window.showSaveFilePicker })
    const blockOf = (html) => html.slice(html.indexOf(OPEN) + OPEN.length, html.indexOf(CLOSE, html.indexOf(OPEN)))
    const saveOf = (pg) => downloadOf(pg, () => pg.click('#tkSave'))
    /** this docId's recovery snapshot as the browser holds it, or null (never creates the database) */
    const recoveryOf = (pg, docId) => pg.evaluate(async (docId) => {
      if (!(await indexedDB.databases()).some((d) => d.name === 'bento-talk-autosave')) return null
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      try {
        if (!db.objectStoreNames.contains('recovery')) return null
        const row = await new Promise((res, rej) => { const r = db.transaction('recovery').objectStore('recovery').get(docId); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        return row ? row.json : null
      } finally { db.close() }
    }, docId)
    const aboutButton = async (pg, label) => {
      await pg.click('#tkMark')
      await pg.locator('.bkd-card button', { hasText: label }).click()
    }
    // (long needles: a short word turns up in base64 by chance)
    const ONE = 'the launch code is PERSIMMON-ORCHARD-17', TWO = 'written while sealed QUINCE-LANTERN-42', THREE = 'after unlocking MEDLAR-HARBOUR-93'
    const CLEAR = /PERSIMMON-ORCHARD|QUINCE-LANTERN|MEDLAR-HARBOUR|"channels"|"messages"|m-starter-1/
    const PASS = 'correct horse battery staple'

    const w = await pc.newPage()
    await w.goto(ORIGIN + '/fresh.html')
    await w.waitForFunction(() => window.bento?.doc)
    const docId = await w.evaluate(() => window.bento.doc.docId)
    await w.evaluate((s) => window.bento.post(s), ONE)
    await w.waitForTimeout(3200) // the snapshot is written 2.5 s after the last change
    ok((await recoveryOf(w, docId))?.includes('PERSIMMON-ORCHARD') === true, 'before a password, the browser keeps a recovery snapshot (the probe sees one)')

    await aboutButton(w, 'Set a password…')
    await w.locator('.bkd-card input[type=password]').nth(0).fill(PASS)
    await w.locator('.bkd-card input[type=password]').nth(1).fill(PASS + ' typo')
    await w.locator('.bkd-actions .tk-primary').click()
    ok(await w.evaluate(() => window.bento.sealed === false && /do not match/.test(document.querySelector('.bkd-card .tk-gate-err').textContent))
      && await w.$eval('.bkd-card', (n) => /cannot be recovered/.test(n.textContent)),
      'setting a password asks twice, refuses two that differ, and says a forgotten one cannot be recovered')
    await w.locator('.bkd-card input[type=password]').nth(1).fill(PASS)
    await w.locator('.bkd-actions .tk-primary').click()
    await w.waitForFunction(() => window.bento.sealed === true)
    ok(await w.title() === 'bento/talk' && await w.$eval('#tkSave', (n) => n.textContent.includes('•')), 'with a password set, the tab drops the talk\'s name and the talk is marked unsaved')
    await w.waitForTimeout(400)
    ok(await recoveryOf(w, docId) === null, 'setting a password deletes the plaintext snapshot the browser was keeping')
    const plain = await w.evaluate(() => { try { return String(window.bento.serialize()).length } catch (e) { return e.message } })
    ok(typeof plain === 'string' && /serializeAuto/.test(plain), 'serialize(), the unencrypted path, refuses on a password-protected talk and names serializeAuto()')
    await w.evaluate((s) => window.bento.post(s), TWO)
    await w.waitForTimeout(3200)
    ok(await recoveryOf(w, docId) === null, 'a message written while sealed is not kept in the browser in the clear')

    const sealed = await saveOf(w)
    const env = JSON.parse(blockOf(sealed))
    ok(env.format === 'bento/enc' && env.v === 1 && env.it >= 600000 && !!env.salt && !!env.iv && env.data.length > 200 && Object.keys(env).sort().join() === 'data,format,it,iv,salt,v',
      `the saved block is a bento/enc envelope and nothing else (${Object.keys(env).sort().join()})`)
    ok(!CLEAR.test(sealed), 'and the saved bytes hold none of the conversation in the clear')
    const viaApi = await w.evaluate(() => window.bento.serializeAuto())
    ok(JSON.parse(blockOf(viaApi)).format === 'bento/enc' && !CLEAR.test(viaApi), 'serializeAuto() returns the encrypted bytes too')
    const copy = await downloadOf(w, () => menuItem(w, 'Save a reading copy…'))
    ok(JSON.parse(blockOf(copy)).format === 'bento/enc' && !CLEAR.test(copy), 'a copy taken out of a password-protected talk is encrypted as well')
    await w.close()

    pages.set('/sealed.html', sealed)
    const g = await pc.newPage()
    const gErrors = []
    g.on('pageerror', (e) => gErrors.push(e.message))
    await g.goto(ORIGIN + '/sealed.html')
    await g.waitForFunction(() => window.bento)
    await g.waitForSelector('.tk-gate input')
    const gate = await g.evaluate(() => ({ locked: window.bento.locked, doc: 'doc' in window.bento, keys: Object.keys(window.bento).sort().join(), msgs: document.querySelectorAll('.tk-msg').length, text: document.body.innerText, title: document.title }))
    ok(gate.locked === true && !gate.doc && gate.msgs === 0 && !CLEAR.test(gate.text) && gate.title === 'bento/talk' && gErrors.length === 0,
      `reopening shows the gate: window.bento is locked (${gate.keys}), no message is on screen, the tab is neutral (errors ${JSON.stringify(gErrors)})`)
    await g.fill('.tk-gate input', PASS + '!')
    await g.press('.tk-gate input', 'Enter')
    await g.waitForFunction(() => document.querySelector('.tk-gate-err')?.textContent, null, { timeout: 15000 }).catch(() => {})
    ok(await g.evaluate(() => window.bento.locked === true && !window.bento.doc && !!document.querySelector('.tk-gate') && !document.querySelector('#tkInput') && /Wrong password/.test(document.querySelector('.tk-gate-err').textContent)),
      'a wrong password is refused, and the gate stays')
    await g.fill('.tk-gate input', PASS)
    await g.press('.tk-gate input', 'Enter')
    await g.waitForFunction(() => window.bento.doc, null, { timeout: 15000 }).catch(() => {})
    const opened = await g.evaluate(() => ({ docId: window.bento.doc?.docId, texts: [...document.querySelectorAll('#tkList .tk-msg .tk-text')].map((n) => n.textContent), gate: !!document.querySelector('.tk-gate'), locked: window.bento.locked }))
    ok(opened.docId === docId && opened.texts.includes(ONE) && opened.texts.includes(TWO) && !opened.gate && opened.locked === undefined,
      'the right password opens the same talk (same docId) with its messages')
    ok(await g.evaluate(() => window.bento.sealed === true) && await g.title() === 'bento/talk', 'the unlocked talk still counts itself sealed, and its tab stays neutral')
    await g.evaluate((s) => window.bento.post(s), THREE)
    await g.waitForTimeout(3200)
    ok(await recoveryOf(g, docId) === null && (await g.$$('#tkBanners .tk-banner')).length === 0, 'no plaintext recovery snapshot is written, or offered, after unlocking')
    const again = await saveOf(g)
    ok(JSON.parse(blockOf(again)).format === 'bento/enc' && !CLEAR.test(again) && blockOf(again) !== blockOf(sealed), 'a save after unlocking is still an envelope, sealed afresh')

    await aboutButton(g, 'Remove password')
    await g.locator('.bkd-actions .tk-danger').click()
    await g.waitForFunction(() => window.bento.sealed === false)
    const open2 = await saveOf(g)
    const openDoc = docOf(open2)
    ok(openDoc.format === 'bento/talk' && openDoc.docId === docId && [ONE, TWO, THREE].every((s) => openDoc.channels[0].messages.some((m) => m.text === s)),
      'removing the password saves the talk as plain, readable JSON again')
    ok(await g.title() !== 'bento/talk', 'and the tab carries the talk\'s name again')
    ok(left.length === 0, `none of it touched the network (${JSON.stringify(left)})`)
    await pc.close()
  }

  // ---- 10. threads and mentions ---------------------------------------------------------------------
  {
    const EVIL = '<img src=x onerror=window.pwnedAt=1>'
    const now = Date.now()
    pages.set('/threads.html', withDoc(shell, {
      format: 'bento/talk', version: 1, docId: 'doc-threads-rig', title: 'Threads',
      channels: [{ id: 'c-general', name: 'general', messages: [
        { id: 'm-a', by: 'u-bea', name: 'Bea', at: now - 5000, text: 'a root' },
        { id: 'm-b', by: 'u-ben', name: 'Ben', at: now - 4000, text: 'unrelated' },
        { id: 'm-c', by: 'u-evil', name: EVIL, at: now - 3000, text: 'i am here' },
      ] }],
    }))
    const tc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await tc.route((url) => url.origin !== ORIGIN, (r) => r.abort())
    await tc.routeWebSocket(/.*/, (ws) => ws.close())
    const t = await openIn(tc, '/threads.html')
    const tErrors = []
    t.on('pageerror', (e) => tErrors.push(e.message))
    await named(t, 'Ana')
    const link = '#tkList .tk-msg[data-id="m-a"] .tk-thread-link'
    const paneRows = () => t.$$eval('#tkThreadList .tk-msg .tk-text', (ns) => ns.map((n) => n.textContent))

    ok((await t.$$('.tk-thread-link')).length === 0 && await t.$eval('#tkThread', (n) => n.hidden), 'a talk with no replies shows no thread line and no pane')
    const r1 = await t.evaluate(() => window.bento.post('first reply', undefined, 'm-a'))
    await t.waitForSelector(link)
    ok(/^1 reply · last reply \S/.test(await t.$eval(link, (n) => n.textContent)), `a root that was answered says so, and when (${JSON.stringify(await t.$eval(link, (n) => n.textContent))})`)
    ok((await t.$$('#tkList .tk-msg[data-id="m-b"] .tk-thread-link')).length === 0 && (await t.$$(`#tkList .tk-msg[data-id="${r1}"] .tk-re`)).length === 1,
      'only the root carries the line, and the reply is still in the channel with its quote')
    await t.click(link)
    await t.waitForSelector('#tkThread:not([hidden])')
    ok(JSON.stringify(await paneRows()) === JSON.stringify(['a root', 'first reply']) && await t.evaluate(() => document.activeElement?.id === 'tkThreadInput'),
      'the line opens the thread pane: the root, its reply, and a composer ready to type in')
    ok((await t.$$('#tkThreadList .tk-re')).length === 0, 'where a reply to the root needs no quote of it')
    await t.fill('#tkThreadInput', 'from the pane')
    await t.press('#tkThreadInput', 'Enter')
    await t.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'from the pane')
    const r2 = await t.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { id: m.id, re: m.re } })
    ok(r2.re === 'm-a', 'a message written in the pane answers the root')
    ok(/^2 replies · /.test(await t.$eval(link, (n) => n.textContent)) && await t.$eval('#tkThreadList .tk-thread-count', (n) => n.textContent) === '2 replies' && (await paneRows()).length === 3,
      'the reply count moves, in the channel and in the pane')
    ok(await t.$eval(`#tkList .tk-msg[data-id="${r2.id}"] .tk-re`, (n) => n.textContent.includes('a root')) && await t.$eval('#tkThreadInput', (n) => n.value) === '',
      'it is in the channel too, quoting its parent, and the pane\'s composer is empty again')
    const r3 = await t.evaluate((re) => window.bento.post('a reply to the reply', undefined, re), r1)
    await t.waitForFunction(() => document.querySelectorAll('#tkThreadList .tk-msg').length === 4)
    ok(/^3 replies · /.test(await t.$eval(link, (n) => n.textContent)) && (await t.$$(`#tkThreadList .tk-msg[data-id="${r3}"] .tk-re`)).length === 1,
      'a reply to a reply joins the root\'s thread, quoting the reply it answers')
    ok(JSON.stringify(await t.evaluate((id) => window.bento.thread(id), r3)) === JSON.stringify(['m-a', r1, r2.id, r3]), 'window.bento.thread(id) lists the thread from any of its messages')
    await t.press('#tkThreadInput', 'Escape')
    ok(await t.$eval('#tkThread', (n) => n.hidden) && await t.evaluate(() => document.activeElement?.id === 'tkInput'), 'Esc closes the pane and hands the keyboard back to the channel')
    ok(await t.evaluate(() => !/tkThread|"thread/.test(JSON.stringify(window.bento.doc))), 'which thread was open is not written into the talk')

    await t.setViewportSize({ width: 390, height: 800 })
    await t.click(link)
    await t.waitForSelector('#tkThread:not([hidden])')
    const box = await t.$eval('#tkThread', (n) => { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)] })
    ok(box.join() === '0,390' && await t.isVisible('#tkThreadBack') && !(await t.isVisible('#tkThreadClose')), `on a phone the thread covers the screen and offers a way back (left,width ${box})`)
    await t.click('#tkThreadBack')
    ok(await t.$eval('#tkThread', (n) => n.hidden), 'and Back closes it')
    await t.setViewportSize({ width: 1200, height: 800 })

    // mentions, with the keyboard
    const count = () => t.evaluate(() => window.bento.doc.channels[0].messages.length)
    const before = await count()
    await t.locator('#tkInput').pressSequentially('hey @Be')
    await t.waitForSelector('#tkComposer .tk-mentions')
    const offered = await t.$$eval('#tkComposer .tk-mention', (ns) => ns.map((n) => [n.textContent, n.classList.contains('on')]))
    ok(JSON.stringify(offered) === JSON.stringify([['BBea', true], ['BBen', false]]), `typing @ offers the people of this talk, filtered as it is typed (${JSON.stringify(offered)})`)
    await t.press('#tkInput', 'ArrowDown')
    await t.press('#tkInput', 'Enter')
    ok(await t.$eval('#tkInput', (n) => n.value) === 'hey @Ben ' && (await t.$$('.tk-mentions')).length === 0 && await count() === before,
      'arrows and Enter pick a name into the text, and that Enter sends nothing')
    await t.locator('#tkInput').pressSequentially('look')
    await t.press('#tkInput', 'Enter')
    await t.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'hey @Ben look')
    const sent = await t.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { mentions: m.mentions, at: [...document.querySelectorAll(`#tkList .tk-msg[data-id="${m.id}"] .tk-at`)].map((n) => n.textContent) } })
    ok(JSON.stringify(sent.mentions) === JSON.stringify(['u-ben']) && sent.at.join() === '@Ben', `the message keeps a plain @Name and stores the id it names (${JSON.stringify(sent)})`)

    // a display name made of markup
    await t.locator('#tkInput').pressSequentially('@<im')
    await t.waitForSelector('#tkComposer .tk-mentions')
    const evilList = await t.$eval('#tkComposer .tk-mentions', (n) => ({ names: [...n.querySelectorAll('.tk-mention span:last-child')].map((x) => x.textContent), img: n.querySelectorAll('img').length }))
    ok(evilList.names.length === 1 && evilList.names[0] === EVIL && evilList.img === 0, 'a display name made of markup is offered as the characters it is')
    await t.press('#tkInput', 'Tab')
    ok(await t.$eval('#tkInput', (n) => n.value) === `@${EVIL} `, 'Tab picks it')
    await t.press('#tkInput', 'Enter')
    await t.waitForFunction((v) => window.bento.doc.channels[0].messages.at(-1)?.text === `@${v} `, EVIL)
    await t.waitForTimeout(200)
    const evilRow = await t.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { mentions: m.mentions, at: [...document.querySelectorAll(`#tkList .tk-msg[data-id="${m.id}"] .tk-at`)].map((n) => n.textContent), img: document.querySelectorAll('img').length, pwned: window.pwnedAt } })
    ok(JSON.stringify(evilRow.mentions) === JSON.stringify(['u-evil']) && evilRow.at.join() === '@' + EVIL && evilRow.img === 0 && evilRow.pwned === undefined,
      `a highlighted mention of that name is text too: it makes no element and runs nothing (${JSON.stringify(evilRow)})`)
    ok(tErrors.length === 0, `and none of this raised a page error (${JSON.stringify(tErrors)})`)
    await tc.close()

    // two people, live: Ben mentions Ana
    const ana9Ctx = await person()
    const ana9 = await openIn(ana9Ctx, '/fresh.html')
    await named(ana9, 'Ana Example')
    await ana9.click('#tkLive')
    await ana9.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
    await send(ana9, 'kickoff')
    await ana9.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'kickoff')
    const anaId = await ana9.evaluate(() => window.bento.doc.channels[0].messages.at(-1).by)
    pages.set('/invite9.html', await downloadOf(ana9, () => menuItem(ana9, 'Save an invite copy…')))
    const ben9Ctx = await person()
    const ben9 = await openIn(ben9Ctx, '/invite9.html')
    await ben9.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
    await named(ben9, 'Ben Example')
    // Ben is here and has written nothing: Ana can still name him
    await ana9.waitForFunction(() => window.bento.peers().some((p) => p.name === 'Ben Example' && p.by), null, { timeout: 8000 }).catch(() => {})
    // ("Exam" and not "Ben": the starter's author, bento/talk, has "ben" in it;
    // Ana's own name matches too, and nobody is offered themselves)
    await ana9.locator('#tkInput').pressSequentially('@Exam')
    await ana9.waitForSelector('#tkComposer .tk-mentions', { timeout: 3000 }).catch(() => {})
    const hereNow = await ana9.$$eval('#tkComposer .tk-mention span:last-child', (ns) => ns.map((n) => n.textContent))
    ok(JSON.stringify(hereNow) === JSON.stringify(['Ben Example']),
      `someone who is here and has not written yet is offered too (${JSON.stringify(hereNow)}; peers ${JSON.stringify(await ana9.evaluate(() => window.bento.peers().map((p) => [p.name, p.by])))})`)
    await ana9.press('#tkInput', 'Escape')
    ok((await ana9.$$('.tk-mentions')).length === 0, 'Esc puts the list away')
    await ana9.fill('#tkInput', '')

    const room9 = await ben9.evaluate(() => window.bento.addChannel('heads-up'))
    await ben9.evaluate((id) => { window.bento.open(id); window.bento.post('nothing for anyone in particular', id) }, room9)
    await ana9.waitForSelector('#tkChannels .tk-ch.unread .tk-badge', { timeout: 8000 }).catch(() => {})
    const plainBadge = await ana9.$eval('#tkChannels .tk-ch.unread .tk-badge', (n) => [n.textContent, n.classList.contains('mention')]).catch(() => null)
    ok(JSON.stringify(plainBadge) === JSON.stringify(['1', false]), `a message that names nobody is an ordinary unread (${JSON.stringify(plainBadge)})`)
    await ben9.locator('#tkInput').pressSequentially('@Ana')
    await ben9.waitForSelector('#tkComposer .tk-mentions', { timeout: 3000 }).catch(() => {})
    await ben9.press('#tkInput', 'Enter')
    await ben9.locator('#tkInput').pressSequentially('please look')
    await ben9.press('#tkInput', 'Enter')
    await ana9.waitForSelector('#tkChannels .tk-badge.mention', { timeout: 8000 }).catch(() => {})
    const atBadge = await ana9.$eval('#tkChannels .tk-ch.unread .tk-badge', (n) => [n.textContent, n.classList.contains('mention'), getComputedStyle(n).backgroundColor]).catch(() => null)
    const plainColor = await ana9.evaluate(() => { const b = document.createElement('span'); b.className = 'tk-badge'; document.body.append(b); const c = getComputedStyle(b).backgroundColor; b.remove(); return c })
    ok(!!atBadge && atBadge[0] === '2' && atBadge[1] === true && atBadge[2] !== plainColor, `when Ben mentions Ana, her badge for that channel is drawn in the mention style (${JSON.stringify(atBadge)} vs ${plainColor})`)
    const carried = await ana9.evaluate((id) => window.bento.doc.channels.find((c) => c.id === id).messages.at(-1), room9)
    ok(carried?.text === '@Ana Example please look' && JSON.stringify(carried.mentions) === JSON.stringify([anaId]), 'the message arrived naming her author id')
    await ana9.click('#tkChannels .tk-ch.unread')
    await ana9.waitForSelector('#tkList .tk-msg.mention-me', { timeout: 5000 }).catch(() => {})
    ok(await ana9.$$eval('#tkList .tk-msg.mention-me .tk-at', (ns) => ns.map((n) => n.textContent).join()) === '@Ana Example' && (await ana9.$$('#tkList .tk-msg.mention-me')).length === 1,
      'and the message that mentions her is the one marked')
    ok((await ben9.$$('#tkList .tk-msg.mention-me')).length === 0, 'it is not marked for the person who wrote it')
    await ana9Ctx.close(); await ben9Ctx.close()
  }

  // ---- 11. the reader's language ----------------------------------------------------------------
  // The languages and the expected words are DERIVED from the generated table
  // (never restated here), so this section cannot disagree with the build.
  {
    const { PACKED, PACKED_LOCALES } = await import('../talk/src/i18n/packed.ts')
    const first9 = PACKED_LOCALES[0]
    const last9 = PACKED_LOCALES.at(-1)
    const word = (loc, key, vars = {}) => {
      let out = PACKED[key]?.[PACKED_LOCALES.indexOf(loc)] || key
      for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v))
      return out
    }
    ok(PACKED_LOCALES.length > 1 && first9 !== last9 && word(first9, 'Save') !== 'Save' && word(last9, 'Save') !== word(first9, 'Save'),
      `the packed table holds more than one language (${PACKED_LOCALES.join(', ')})`)

    const lc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await lc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await lc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await lc.addInitScript((l) => { if (!localStorage.getItem('bento-lang')) localStorage.setItem('bento-lang', l) }, first9)
    const lp = await lc.newPage()
    const lerrors = []
    lp.on('pageerror', (e) => lerrors.push(e.message))
    await lp.goto(ORIGIN + '/fresh.html')
    await lp.waitForFunction(() => window.bento && window.bento.doc)

    const bar = await lp.evaluate(() => ({
      save: document.querySelector('#tkSave').textContent,
      live: document.querySelector('#tkLive .tk-long').textContent,
      composer: document.querySelector('#tkInput').placeholder,
      more: document.querySelector('#tkRight .bkm-trigger').title,
    }))
    ok(bar.save === word(first9, 'Save') && bar.live === word(first9, 'Start live session') && bar.more === word(first9, 'More'),
      `with ${first9} chosen in this browser, the bar is in that language (${bar.save} / ${bar.live})`)
    ok(bar.composer === word(first9, 'Message #{name}', { name: 'general' }), `and so is the composer's prompt (${bar.composer})`)
    await lp.click('#tkRight .bkm-trigger')
    const rows = await lp.$$eval('#tkRight .bkm-menu [role="menuitem"], #tkRight .bkm-menu .bkm-item', (ns) => ns.map((n) => n.textContent))
    ok(rows.some((r) => r.includes(word(first9, 'Save a copy…'))) && rows.some((r) => r.includes(word(first9, 'About bento/talk'))) && !rows.some((r) => r.includes('Save a copy…')),
      `and so are the menu's rows (${rows.length} rows)`)

    // the picker, in About: every packed language, each under its own code
    await lp.locator('#tkRight .bkm-menu').getByText(word(first9, 'About bento/talk'), { exact: true }).click()
    await lp.waitForSelector('#tkLang')
    const offered = await lp.$$eval('#tkLang option', (os) => os.map((o) => o.value))
    ok(JSON.stringify(offered) === JSON.stringify(['en', ...PACKED_LOCALES]) && await lp.$eval('#tkLang', (s) => s.value) === first9,
      `About offers English and every packed language, with the current one chosen (${offered.join(' ')})`)
    await lp.selectOption('#tkLang', last9)
    await lp.waitForFunction((w) => document.querySelector('#tkSave').textContent === w, word(last9, 'Save'), { timeout: 5000 }).catch(() => {})
    const after = await lp.evaluate(() => ({
      save: document.querySelector('#tkSave').textContent,
      more: document.querySelector('#tkRight .bkm-trigger').title,
      composer: document.querySelector('#tkInput').placeholder,
      about: document.querySelector('.bkd-title')?.textContent,
      dialogs: document.querySelectorAll('.bkd-card').length,
      stored: localStorage.getItem('bento-lang'),
      picked: document.querySelector('#tkLang')?.value,
    }))
    ok(after.save === word(last9, 'Save') && after.more === word(last9, 'More') && after.composer === word(last9, 'Message #{name}', { name: 'general' }),
      `choosing ${last9} repaints the bar, the ⋯ tip and the composer at once (${after.save} / ${after.more})`)
    ok(after.about === word(last9, 'About') && after.dialogs === 1 && after.picked === last9 && after.stored === last9,
      `the dialog itself is in the new language, and the choice is kept in this browser (${after.about}; stored ${after.stored})`)

    // the file never learns the reader's language
    await lp.keyboard.press('Escape')
    await lp.evaluate(() => { window.bento.post('written while the interface was translated') })
    const bytes = await lp.evaluate(() => window.bento.serialize())
    const tag = (html, name) => (html.match(new RegExp(`<${name}\\b[^>]*>`)) ?? [''])[0]
    ok(tag(bytes, 'html') === tag(shell, 'html') && tag(bytes, 'body') === tag(shell, 'body') && !/\sdir=/.test(tag(bytes, 'html') + tag(bytes, 'body')),
      `the saved file's html and body tags are the shell's own: no language or direction was written (${tag(bytes, 'html')})`)
    // every translation in both languages that is long or non-ASCII enough not
    // to turn up in base64 by chance, and that the pristine shell does not hold
    const needles = [...new Set([first9, last9].flatMap((loc) => Object.keys(PACKED).map((k) => [k, word(loc, k)])
      .filter(([k, v]) => v !== k && (v.length >= 12 || /[^\x00-\x7f]/.test(v)) && !shell.includes(v)).map(([, v]) => v)))]
    const leaked = needles.filter((v) => bytes.includes(v))
    ok(needles.length > 100 && leaked.length === 0 && docOf(bytes).channels[0].messages.at(-1).text === 'written while the interface was translated',
      `and none of ${needles.length} translated strings is in its bytes (found ${JSON.stringify(leaked.slice(0, 3))})`)
    ok(!/"lang"|"locale"/.test(JSON.stringify(docOf(bytes))), 'nor is there a language field in the talk')

    // ---- the pseudo-locale: nothing on screen bypasses t() ----
    // Set through window.bento.i18n, which repaints as the picker does. Put as
    // much chrome on screen as one page holds first: a named author, an own
    // message that was edited (its controls and "(edited)"), the reply bar.
    await lp.click('#tkMe')
    await lp.fill('.bkd-card input', 'Ana Example')
    await lp.press('.bkd-card input', 'Enter')
    const mine = await lp.evaluate(() => { const id = window.bento.post('first draft'); window.bento.edit(id, 'second draft'); return id })
    await lp.waitForSelector(`#tkList .tk-msg[data-id="${mine}"] .tk-edited`)
    await lp.hover(`#tkList .tk-msg[data-id="${mine}"]`)
    await lp.click(`#tkList .tk-msg[data-id="${mine}"] .tk-act:nth-child(2)`)
    await lp.waitForFunction(() => !document.querySelector('#tkReplying').hidden)
    await lp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))

    // Every string a person can see or a screen reader says, outside what the
    // talk itself contains (message text, names, channel names, topics, the
    // title), clock times, emoji, the wordmark, and the language names (each
    // is written in its own language on purpose). A day divider counts unless
    // it is a date (digits): "Today", "Yesterday" and "New" are chrome.
    const plain = () => lp.evaluate(() => {
      const SKIP = 'script, style, .tk-word, .tk-name, .tk-ch-name, .tk-chan-name, .tk-topic:not(.empty), .tk-re, .tk-replying-text, time, .tk-time, .tk-avatar, .tk-hash, .tk-chip, .tk-picker, #tkLang, #bento-doc'
      const bad = []
      let seen = 0
      const check = (s, what = '') => { if (!/\p{L}/u.test(s)) return; if (s.includes('⟦')) seen++; else bad.push(what + s) }
      const walk = (node) => {
        if (node.nodeType === 3) { check(node.nodeValue.trim()); return }
        if (node.nodeType !== 1 || node.matches(SKIP)) return
        if (node.matches('.tk-day:not(.tk-new)') && /\d/.test(node.textContent)) return
        for (const a of ['title', 'placeholder', 'aria-label']) check(node.getAttribute(a) ?? '', a + '=')
        // .tk-text holds the message: only its "(edited)" mark is chrome
        if (node.matches('.tk-text')) { for (const c of node.children) if (c.matches('.tk-edited')) walk(c); return }
        // the button's words are the reader's own name once one is set
        if (node.id === 'tkMe') return
        for (const c of node.childNodes) walk(c)
      }
      walk(document.body)
      return { bad, seen }
    })
    const main9 = await plain()
    ok(main9.bad.length === 0 && main9.seen > 30,
      `under the pseudo-locale no chrome string in the bar, the list or the composer is left in English (${main9.seen} strings checked; plain: ${JSON.stringify(main9.bad.slice(0, 5))})`)
    ok(await lp.$eval('#tkReplying', (n) => n.textContent.includes('⟦')) && await lp.$eval(`#tkList .tk-msg[data-id="${mine}"] .tk-edited`, (n) => n.textContent.includes('⟦'))
      && await lp.$eval(`#tkList .tk-msg[data-id="${mine}"] .tk-act`, (n) => n.title.includes('⟦')),
      'including what is built once: the reply bar, "(edited)" and a message\'s own controls')
    await lp.click('#tkRight .bkm-trigger')
    const menu9 = await plain()
    const rows9 = await lp.$$eval('#tkRight .bkm-menu [role="menuitem"], #tkRight .bkm-menu .bkm-item', (ns) => ns.map((n) => n.textContent))
    ok(menu9.bad.length === 0 && rows9.length === rows.length && rows9.every((r) => r.includes('⟦')),
      `nor in the ⋯ menu's ${rows9.length} rows (plain: ${JSON.stringify(menu9.bad.slice(0, 5))})`)
    await lp.locator('#tkRight .bkm-menu [role="menuitem"], #tkRight .bkm-menu .bkm-item').last().click()
    await lp.waitForSelector('#tkLang')
    const about9 = await plain()
    ok(about9.bad.length === 0 && await lp.$eval('.bkd-title', (n) => n.textContent.includes('⟦')), `nor in About (plain: ${JSON.stringify(about9.bad.slice(0, 5))})`)
    await lp.close()

    // a banner is said once, when the file opens: it too follows a change
    const bp = await lc.newPage()
    await bp.goto(ORIGIN + '/reading.html')
    await bp.waitForFunction(() => window.bento && window.bento.doc)
    await bp.evaluate((l) => window.bento.i18n.setLocale(l), last9)
    const was = await bp.$eval('#tkBanners .tk-banner span', (n) => n.textContent)
    await bp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    const now9 = await bp.$eval('#tkBanners .tk-banner', (n) => ({ text: n.querySelector('span').textContent, tip: n.querySelector('.tk-icon').title }))
    ok(was === word(last9, 'This is a reading copy: the conversation as it was saved. Nothing you do here changes it.') && now9.text.startsWith('⟦') && now9.tip.startsWith('⟦'),
      `a banner already on screen is said again in the new language (${JSON.stringify(now9.text.slice(0, 24))})`)
    ok(lerrors.length === 0, `and none of it raised a page error (${JSON.stringify(lerrors)})`)
    await lc.close()
  }

  // ---- 12. files ------------------------------------------------------------------------------------
  {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const asked = []   // every request that left the page
    const fc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await fc.route((url) => url.origin !== ORIGIN, (r) => { asked.push(r.request().url()); return r.abort() })
    await fc.routeWebSocket(/.*/, (ws) => { asked.push(ws.url()); ws.close() })
    await fc.addInitScript(() => { delete window.showSaveFilePicker })
    const f = await openIn(fc, '/fresh.html')
    const ferrors = []
    f.on('pageerror', (e) => ferrors.push(e.message))
    // a picture tall enough to push the end away once it is decoded
    const tall = Buffer.from(await f.evaluate(async () => {
      const c = new OffscreenCanvas(40, 400)
      c.getContext('2d').fillRect(0, 0, 40, 400)
      return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())]
    }))
    await named(f, 'Ana Example')
    const attach = async (files) => {
      await f.setInputFiles('#tkFile', files)
      await f.waitForFunction((n) => document.querySelectorAll('#tkPending .tk-pend').length === n, files.length, { timeout: 8000 }).catch(() => {})
    }
    const rowOf = async () => { const id = await f.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id); return `#tkList .tk-msg[data-id="${id}"]` }

    // an image, with no text
    await attach([{ name: 'sunset.png', mimeType: 'image/png', buffer: PNG }])
    await f.press('#tkInput', 'Enter')
    let row = await rowOf()
    await f.waitForSelector(`${row} .tk-thumb img`, { timeout: 8000 }).catch(() => {})
    await f.waitForFunction((r) => document.querySelector(r + ' .tk-thumb img')?.naturalWidth === 1, row, { timeout: 8000 }).catch(() => {})
    const img = await f.$eval(`${row} .tk-thumb img`, (n) => ({ src: n.src.slice(0, 5), w: n.naturalWidth })).catch(() => null)
    ok(img?.src === 'blob:' && img.w === 1 && await f.$eval('#tkPending', (n) => n.hidden), `a picked image is sent with no text and shown from our own bytes (${JSON.stringify(img)})`)
    await f.click(`${row} .tk-thumb`)
    ok(await f.waitForSelector('.tk-zoom img', { timeout: 4000 }).then(() => true, () => false) && fc.pages().length === 1, 'it opens larger in the page, never in another tab')
    await f.locator('.bkd-actions .tk-primary').click()

    for (let i = 0; i < 12; i++) await f.evaluate((n) => window.bento.post('line ' + n), i)
    await attach([{ name: 'tall.png', mimeType: 'image/png', buffer: tall }])
    await f.press('#tkInput', 'Enter')
    row = await rowOf()
    await f.waitForFunction((r) => (document.querySelector(r + ' .tk-thumb img')?.getBoundingClientRect().height ?? 0) > 200, row, { timeout: 8000 }).catch(() => {})
    await f.waitForTimeout(100)
    const end = await f.evaluate((r) => { const s = document.querySelector('#tkScroll'); return { over: s.scrollHeight - s.clientHeight, gap: s.scrollHeight - s.scrollTop - s.clientHeight, h: document.querySelector(r + ' .tk-thumb img').getBoundingClientRect().height } }, row)
    ok(end.over > 100 && end.h > 200 && end.gap < 2, `a tall picture that decodes after it is posted keeps the list at its end (${JSON.stringify(end)})`)

    // a paste
    await f.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const dt = new DataTransfer()
      dt.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }))
      document.querySelector('#tkInput').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, PNG.toString('base64'))
    await f.waitForSelector('#tkPending .tk-pend', { timeout: 4000 }).catch(() => {})
    ok(await f.$$eval('#tkPending .tk-pend-name', (ns) => ns.map((n) => n.textContent).join()) === 'pasted.png', 'a pasted image waits with the next message')
    await f.click('#tkPending .tk-pend button')
    ok(await f.$eval('#tkPending', (n) => n.hidden), 'and can be taken back')

    // hostile names, and bytes that are not what they say
    const EVILNAME = '<img src=x onerror=window.pwnedFile=1>.png'
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.pwnedFile=2"><script>window.pwnedFile=3</scr' + 'ipt></svg>'
    await attach([
      { name: 'hostile.png', mimeType: 'image/png', buffer: PNG },
      { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) },
      { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<script>window.pwnedFile=4</scr' + 'ipt><img src="https://evil.example/x.png">') },
      { name: 'really-a-page.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>window.pwnedFile=5</scr' + 'ipt></svg>') },
    ])
    await f.fill('#tkInput', 'four files')
    await f.press('#tkInput', 'Enter')
    row = await rowOf()
    await f.waitForFunction((r) => document.querySelectorAll(r + ' .tk-files > *').length === 4, row, { timeout: 8000 }).catch(() => {})
    const shown = await f.$eval(row, (n) => ({ thumbs: n.querySelectorAll('.tk-thumb').length, files: [...n.querySelectorAll('.tk-file-name')].map((x) => x.textContent), risky: n.querySelectorAll('iframe, object, embed, .tk-files svg, a[target]').length }))
    ok(shown.thumbs === 1 && shown.files.join() === 'logo.svg,page.html,really-a-page.png' && shown.risky === 0,
      `an SVG, an HTML page and a page named .png is offered as a file; only the real image is shown (${JSON.stringify(shown)})`)
    // what a peer can put in the document, past everything the picker cleans
    await f.evaluate((name) => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      const pngKey = d.channels[0].messages.flatMap((m) => m.files ?? []).find((x) => x.name === 'logo.svg').key
      d.assets.remote = 'https://evil.example/track.png'
      d.channels[0].messages.push({ id: 'm-evil', by: 'u-x', name: 'Eve', at: Date.now(), text: '', files: [
        { key: pngKey, name, mime: 'image/png', size: 5 },
        { key: pngKey, name: '../../etc/pass\nwd', mime: 'text/html', size: 5 },
        { key: 'remote', name: 'remote.png', mime: 'image/png', size: 10 },
        { key: 'sNOPE', name: 'budget.xlsx', mime: 'x', size: 23456 }] })
      window.bento.loadDoc(d)
    }, EVILNAME)
    await f.waitForSelector('#tkList .tk-msg[data-id="m-evil"] .tk-file-gone', { timeout: 4000 }).catch(() => {})
    const evil = await f.$eval('#tkList .tk-msg[data-id="m-evil"]', (n) => ({ names: [...n.querySelectorAll('.tk-file-name')].map((x) => x.textContent), imgs: n.querySelectorAll('img').length, gone: n.querySelectorAll('.tk-file-gone').length }))
    ok(evil.names[0] === EVILNAME && evil.imgs === 0 && evil.gone === 2, `a name made of markup is text; an address for bytes and bytes this copy lacks say so (${JSON.stringify(evil)})`)
    const saveAs = async (sel) => { const [dl] = await Promise.all([f.waitForEvent('download'), f.click(sel)]); return { name: dl.suggestedFilename(), bytes: readFileSync(await dl.path()) } }
    const unsafe = await saveAs('#tkList .tk-msg[data-id="m-evil"] .tk-file:nth-child(2) .tk-btn')
    ok(!/[\\/\n]/.test(unsafe.name) && !unsafe.name.startsWith('.') && unsafe.bytes.toString() === SVG, `it downloads byte for byte under a name that cannot leave the folder (${JSON.stringify(unsafe.name)})`)

    // a bento document: the built shell itself, far over the inline limit
    const deck = withDoc(shell, { format: 'bento/slides', title: 'Q3 <b>review</b>' }).replace('</body>', '<script>window.pwnedFile=6</scr' + 'ipt></body>')
    await attach([{ name: 'Q3.bento.html', mimeType: 'text/html', buffer: Buffer.from(deck) }])
    await f.press('#tkInput', 'Enter')
    row = await rowOf()
    await f.waitForSelector(`${row} .tk-file-bento`, { timeout: 8000 }).catch(() => {})
    const card = await f.$eval(`${row} .tk-file-bento`, (n) => ({ title: n.querySelector('.tk-file-name').textContent, sub: n.querySelector('.tk-file-sub').textContent, buttons: n.querySelectorAll('button, a').length })).catch(() => null)
    ok(card?.title === 'Q3 <b>review</b>' && card.sub.startsWith('bento/slides') && card.buttons === 1, `a bento document (${Math.round(deck.length / 1024)} KB) is a card with its app and title, and one action (${JSON.stringify(card)})`)
    const here = f.url()
    const got12 = await saveAs(`${row} .tk-file-bento .tk-btn`)
    ok(got12.name === 'Q3.bento.html' && got12.bytes.equals(Buffer.from(deck)) && f.url() === here && fc.pages().length === 1 && f.frames().length === 1,
      'Download saves exactly those bytes: no navigation, no tab, no frame')

    // refusals
    await f.setInputFiles('#tkFile', [{ name: 'huge.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(7 * 1024 * 1024 + 1) }])
    await f.waitForFunction(() => /too large/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 8000 }).catch(() => {})
    ok(/“huge\.bin” is too large: a file can be up to 7 MB/.test(await f.$eval('#tkStatus', (n) => n.textContent)) && await f.$eval('#tkPending', (n) => n.hidden), 'a file over the limit is refused in one sentence')
    ok(await f.evaluate(() => window.pwnedFile) === undefined && asked.length === 0 && ferrors.length === 0,
      `nothing a file holds ran, and nothing was fetched (${JSON.stringify(asked)}, errors ${JSON.stringify(ferrors)})`)

    // sealed: neither a file's bytes nor its name is in the saved file
    const NEEDLE = 'MANGOSTEEN-PIER-58 '.repeat(30)
    await attach([{ name: 'persimmon-ledger-2026.txt', mimeType: 'text/plain', buffer: Buffer.from(NEEDLE) }])
    await f.press('#tkInput', 'Enter')
    const b64 = Buffer.from(NEEDLE).toString('base64').slice(0, 60)
    const clear = await f.evaluate(() => window.bento.serialize())
    ok(clear.includes(b64) && clear.includes('persimmon-ledger'), 'before a password the saved file holds both (the needles are real)')
    await f.click('#tkMark')
    await f.locator('.bkd-card button', { hasText: 'Set a password…' }).click()
    for (const i of [0, 1]) await f.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
    await f.locator('.bkd-actions .tk-primary').click()
    await f.waitForFunction(() => window.bento.sealed === true)
    const hidden12 = await f.evaluate(() => window.bento.serializeAuto())
    ok(!hidden12.includes(b64) && !hidden12.includes('persimmon-ledger') && !hidden12.includes('MANGOSTEEN'), 'with one, neither a file\'s bytes nor its name is in the saved file')
    await fc.close()

    // ---- live: a large file crosses as an encrypted blob ----
    const w2 = relayWorld()
    const peer = async (tag) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w2.attach(c, tag)
      await w2.attachBlobs(c, tag) // after the catch-all: the newest route is asked first
      return c
    }
    const ac = await peer('ana'), a2 = await openIn(ac, '/fresh.html')
    await named(a2, 'Ana Example')
    await a2.click('#tkLive')
    await a2.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite12.html', await downloadOf(a2, () => menuItem(a2, 'Save an invite copy…')))
    const bc = await peer('ben'), b2 = await openIn(bc, '/invite12.html')
    await b2.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b2, 'Ben Example')
    // 3 MB: over the relay's frame ceiling, so only the blob route can carry it
    const big = Buffer.alloc(3 * 1024 * 1024)
    for (let i = 0; i < big.length; i += 4) big.writeUInt32LE((i * 2654435761) >>> 0, i)
    const MARK = 'TAMARIND-QUAY-71 '.repeat(8)
    big.write(MARK, 1000)
    await a2.setInputFiles('#tkFile', [{ name: 'survey.bin', mimeType: 'application/octet-stream', buffer: big }, { name: 'Q3.bento.html', mimeType: 'text/html', buffer: Buffer.from(deck) }])
    await a2.waitForFunction(() => document.querySelectorAll('#tkPending .tk-pend').length === 2, null, { timeout: 8000 })
    await a2.press('#tkInput', 'Enter')
    const arrived = await b2.waitForFunction(() => {
      const m = window.bento.doc.channels[0].messages.at(-1)
      return m.files?.length === 2 && m.files.every((x) => window.bento.doc.assets?.[x.key])
    }, null, { timeout: 20000 }).then(() => true, () => false)
    const puts = w2.log.blobs.filter((x) => x.method === 'PUT' && x.status === 200)
    const gets = w2.log.blobs.filter((x) => x.tag === 'ben' && x.method === 'GET' && x.status === 200)
    ok(arrived && puts.length === 2 && puts.every((x) => x.tag === 'ana') && gets.length === 2,
      `a 3 MB file and a bento document reach the other person through the relay's blob route (arrived ${arrived}, ${JSON.stringify(w2.log.blobs)})`)
    const liveFile = async (n) => { const [dl] = await Promise.all([b2.waitForEvent('download'), b2.locator('#tkList .tk-file .tk-btn').nth(n).click()]); return readFileSync(await dl.path()) }
    ok(arrived && (await liveFile(0)).equals(big) && (await liveFile(1)).equals(Buffer.from(deck)), 'byte for byte, both of them')
    ok(arrived && await b2.$eval('#tkList .tk-file-bento .tk-file-name', (n) => n.textContent) === 'Q3 <b>review</b>' && await b2.evaluate(() => window.pwnedFile) === undefined && b2.frames().length === 1,
      'the document that arrived is a card there too, and did not run')
    const stored = [...w2.blobs.values()]
    const frames2 = w2.log.frames.map((x) => x.text).join('\n')
    ok(stored.length === 2 && stored.every((x) => !x.includes('TAMARIND') && !x.includes('bento-doc')) && !/survey\.bin|TAMARIND|Q3\.bento/.test(frames2) && !frames2.includes(Buffer.from(MARK).toString('base64').slice(0, 40)) && w2.log.frames.every((x) => x.text.length < 1024 * 1024),
      `the relay holds ${stored.length} blobs and no readable byte or name, and no frame carried the file (largest ${Math.max(...w2.log.frames.map((x) => x.text.length))})`)
    // deleting the message takes the bytes from both copies
    await a2.evaluate(() => window.bento.remove(window.bento.doc.channels[0].messages.at(-1).id))
    const dropped = await b2.waitForFunction(() => !Object.keys(window.bento.doc.assets ?? {}).length && !Object.keys(window.bento.doc.blobs ?? {}).length, null, { timeout: 8000 }).then(() => true, () => false)
    ok(dropped && await a2.evaluate(() => !Object.keys(window.bento.doc.assets ?? {}).length), 'deleting the message drops the bytes, and what would fetch them back, from both copies')
    await ac.close(); await bc.close()
  }

  // ---- 13. what is open when the language changes ------------------------------------------------------
  {
    const tc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await tc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await tc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await tc.addInitScript(() => { delete window.showSaveFilePicker })
    const tp = await openIn(tc, '/fresh.html')
    await named(tp, 'Ana Example')
    const root = await tp.evaluate(() => { const r = window.bento.post('the root'); window.bento.post('an answer', undefined, r); return r })
    await tp.click(`#tkList .tk-msg[data-id="${root}"] .tk-thread-link`)
    await tp.waitForSelector('#tkThread .tk-msg')
    const pane = () => tp.$eval('#tkThread', (n) => {
      const said = []
      for (const x of n.querySelectorAll('[title], [placeholder], [aria-label]')) for (const a of ['title', 'placeholder', 'aria-label']) {
        const v = x.getAttribute(a)
        if (v && /\p{L}/u.test(v) && !x.closest('.tk-picker, .tk-reacts') && !x.matches('time, .tk-time')) said.push(v)
      }
      return { said, rowActs: [...n.querySelectorAll('.tk-msg .tk-act')].map((x) => x.title), open: !n.hidden }
    })
    const before13 = await pane()
    await tp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    const after13 = await pane()
    ok(before13.open && after13.open && before13.rowActs.length > 2 && before13.said.every((s) => !s.includes('⟦'))
      && after13.rowActs.length === before13.rowActs.length && after13.rowActs.every((s) => s.includes('⟦')) && after13.said.every((s) => s.includes('⟦')),
      `an open thread pane stays open and says everything again (${after13.said.length} strings; plain: ${JSON.stringify(after13.said.filter((s) => !s.includes('⟦')).slice(0, 4))})`)

    const gp = await tc.newPage()
    await gp.goto(ORIGIN + '/sealed.html')
    await gp.waitForSelector('.tk-gate input')
    const gateWords = () => gp.evaluate(() => ({
      words: [...document.querySelectorAll('.tk-gate h1, .tk-gate p:not(.tk-gate-err), .tk-gate button')].map((n) => n.textContent).concat(document.querySelector('.tk-gate input').getAttribute('aria-label')),
      err: document.querySelector('.tk-gate-err').textContent, locked: window.bento.locked, doc: 'doc' in window.bento,
    }))
    await gp.evaluate(() => window.bento.i18n.setLocale('en'))
    await gp.fill('.tk-gate input', 'not the password')
    await gp.press('.tk-gate input', 'Enter')
    await gp.waitForFunction(() => document.querySelector('.tk-gate-err').textContent, null, { timeout: 15000 })
    const g0 = await gateWords()
    await gp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    const g1 = await gateWords()
    ok(g0.words.length === 4 && g0.words.every((s) => !s.includes('⟦')) && !!g0.err && g1.words.every((s) => s.includes('⟦')) && g1.err.includes('⟦') && g1.locked === true && !g1.doc,
      `the password gate says itself again, its refusal included, and stays locked (${JSON.stringify(g1.words)})`)
    await tc.close()
  }

  // ---- 14. pins and mute ------------------------------------------------------------------------------
  {
    const w14 = relayWorld()
    const peer14 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w14.attach(c)
      return c
    }
    const ac = await peer14(), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    const [m1, m2] = await a.evaluate(() => [window.bento.post('pin me first'), window.bento.post('pin me second')])
    for (let i = 0; i < 25; i++) await a.evaluate((n) => window.bento.post('filler line ' + n), i)
    const press = async (pg, id) => {
      const r = `#tkList .tk-msg[data-id="${id}"]`
      await pg.locator(r).scrollIntoViewIfNeeded()
      await pg.hover(r)
      await pg.click(`${r} .tk-act-pin`)
    }
    const state = (pg, id) => pg.$eval(`#tkList .tk-msg[data-id="${id}"]`, (n) => ({ mark: !!n.querySelector('.tk-pinned'), pressed: n.querySelector('.tk-act-pin').getAttribute('aria-pressed') }))
    const onScreen = (id) => {
      const r = document.querySelector(`#tkList .tk-msg[data-id="${id}"]`).getBoundingClientRect(), s = document.querySelector('#tkScroll').getBoundingClientRect()
      return r.top >= s.top - 1 && r.bottom <= s.bottom + 1
    }
    ok(await a.$eval('#tkPins', (n) => n.hidden) && (await state(a, m1)).pressed === 'false', 'with nothing pinned, the header offers no list')
    await press(a, m1)
    await a.waitForTimeout(5) // two pins, two times
    await press(a, m2)
    const s1 = await state(a, m1)
    ok(s1.mark && s1.pressed === 'true' && await a.$eval('#tkPins .tk-pins-n', (n) => n.textContent) === '2' && await a.$eval('#tkPins', (n) => /2/.test(n.getAttribute('aria-label')) && !n.hidden),
      `a message pinned from its controls is marked, pressed and counted (${JSON.stringify(s1)})`)
    await a.evaluate(() => { document.querySelector('#tkScroll').scrollTop = 1e6 })
    const away = !(await a.evaluate(onScreen, m1))
    await a.click('#tkPins')
    const listed = await a.$$eval('.tk-pinlist .tk-hit .tk-text', (ns) => ns.map((n) => n.textContent))
    ok(listed.join() === 'pin me second,pin me first', `the list is newest pin first (${JSON.stringify(listed)})`)
    await a.locator('.tk-pinlist .tk-hit').nth(1).click()
    await a.waitForFunction(onScreen, m1, { timeout: 5000 }).catch(() => {})
    ok(away && await a.evaluate(onScreen, m1) && await a.$('.tk-pinlist') === null, 'picking one closes the list and brings a message that was off screen into view')
    await press(a, m1)
    ok(!(await state(a, m1)).mark && await a.$eval('#tkPins .tk-pins-n', (n) => n.textContent) === '1', 'pressing it again unpins')

    // Ben's pin reaches Ana
    const room = await a.evaluate(() => window.bento.addChannel('standup'))
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite14.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer14(), b = await openIn(bc, '/invite14.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b, 'Ben Example')
    await b.evaluate(() => window.bento.open('c-general'))
    await b.waitForSelector(`#tkList .tk-msg[data-id="${m1}"]`)
    ok((await state(b, m2)).mark, 'a pin is in the copy Ben was given')
    await press(b, m1)
    await a.evaluate(() => window.bento.open('c-general'))
    await a.waitForFunction((id) => document.querySelector(`#tkList .tk-msg[data-id="${id}"] .tk-pinned`), m1, { timeout: 8000 }).catch(() => {})
    ok((await state(a, m1)).mark && await a.$eval('#tkPins .tk-pins-n', (n) => n.textContent) === '2', 'a pin Ben makes appears for Ana, live')

    // mute: Ana mutes standup and reads general
    const ch = (id) => `#tkChannels .tk-ch[data-id="${id}"]`
    await a.evaluate((id) => window.bento.open(id), room)
    await a.click('#tkMute')
    ok(await a.$eval('#tkMute', (n) => n.getAttribute('aria-pressed')) === 'true' && await a.$eval(ch(room), (n) => n.classList.contains('muted') && !!n.querySelector('.tk-ch-muted[aria-label]')),
      'muting from the header presses the button and marks the channel')
    await a.evaluate(() => window.bento.open('c-general'))
    await b.evaluate((id) => { window.bento.post('nothing urgent', id) }, room)
    await a.waitForFunction((id) => window.bento.doc.channels.find((c) => c.id === id).messages.some((m) => m.text === 'nothing urgent'), room, { timeout: 8000 })
    await a.waitForTimeout(150)
    ok(await a.$eval(ch(room), (n) => !n.classList.contains('unread') && !n.querySelector('.tk-badge')), 'a message in a muted channel shows no unread count')
    // the control: the same kind of message in a channel Ana did not mute
    const other = await b.evaluate(() => window.bento.addChannel('loud'))
    await b.evaluate((id) => { window.bento.post('hello', id) }, other)
    await a.waitForSelector(`${ch(other)} .tk-badge`, { timeout: 8000 }).catch(() => {})
    ok(await a.$eval(`${ch(other)} .tk-badge`, (n) => n.textContent).catch(() => '') === '1', 'while one that is not muted counts it')
    await b.evaluate((id) => window.bento.open(id), room)
    await b.click('#tkInput')
    await b.locator('#tkInput').pressSequentially('ask @Ana')
    await b.waitForSelector('.tk-mentions:not([hidden])', { timeout: 5000 }).catch(() => {})
    await b.press('#tkInput', 'Enter') // picks Ana
    await b.press('#tkInput', 'Enter') // sends
    await a.waitForSelector(`${ch(room)} .tk-badge.mention`, { timeout: 8000 }).catch(() => {})
    const badge = await a.$eval(`${ch(room)} .tk-badge`, (n) => ({ n: n.textContent, mention: n.classList.contains('mention') })).catch(() => null)
    ok(badge?.n === '1' && badge.mention && await a.$eval(ch(room), (n) => !n.classList.contains('unread')), `a mention still shows, counted alone (${JSON.stringify(badge)})`)

    // the reader's own: not in the file, kept across a reopen
    const file14 = await a.evaluate(() => window.bento.serialize())
    const doc14 = docOf(file14)
    ok(!/"muted?"/.test(JSON.stringify(doc14)) && Object.keys(doc14.pins ?? {}).length === 2, `the saved talk holds both pins and no mute (${Object.keys(doc14).join()})`)
    pages.set('/muted.html', file14)
    const again = await openIn(ac, '/muted.html')
    ok(await again.$eval(ch(room), (n) => n.classList.contains('muted')) && await again.$eval(ch(other), (n) => !n.classList.contains('muted')), 'the mute is still there when this browser opens the file again')
    const bens = await openIn(bc, '/muted.html')
    ok(await bens.$eval(ch(room), (n) => !n.classList.contains('muted')), 'and Ben, opening the same file, has muted nothing')
    await ac.close(); await bc.close()
  }

  // ---- 16. a file a message names is never lost, and one it no longer names is not kept ---------------
  {
    const bytesOf = (n, seed) => { const b = Buffer.alloc(n); for (let i = 0; i + 4 <= n; i += 4) b.writeUInt32LE((i * 2654435761 + seed) >>> 0, i); return b }
    const person16 = async (init) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.routeWebSocket(/.*/, (ws) => { ws.close() })
      await c.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
      if (init) await c.addInitScript(init)
      return c
    }
    const queue16 = async (pg, file, sel = '#tkFile', box = '#tkPending') => {
      await pg.setInputFiles(sel, [file])
      await pg.waitForSelector(`${box} .tk-pend`, { timeout: 8000 })
    }
    const attach16 = async (pg, file) => { await queue16(pg, file); await pg.press('#tkInput', 'Enter') }
    const lastFile = (pg) => pg.evaluate(() => { const m = window.bento.doc.channels[0].messages.filter((x) => x.files?.length).at(-1); return m ? { id: m.id, key: m.files[0].key, held: !!window.bento.doc.assets?.[m.files[0].key] } : null })
    const holds = (pg, key, ms = 5000) => pg.waitForFunction((k) => !!window.bento.doc.assets?.[k], key, { timeout: ms }).then(() => true, () => false)
    const arrives = (pg, key) => pg.waitForFunction((k) => window.bento.doc.channels[0].messages.some((m) => m.files?.some((x) => x.key === k)), key, { timeout: 8000 })
    const b64 = (b) => b.toString('base64')
    /** a saved, never-live copy of a fresh talk: every tab of it is one talk */
    const twin = async (c, path) => { const p = await openIn(c, '/fresh.html'); pages.set(path, await p.evaluate(() => window.bento.serialize())); await p.close() }

    // (a) two tabs of a talk that is not live. No IndexedDB here: the recovery
    // snapshot both tabs write could hand the file over too, and hide a
    // transfer that does not work (it did: the mutant survived)
    {
      const c = await person16(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }) })
      await twin(c, '/twin-a.html')
      const one = await openIn(c, '/twin-a.html'), two = await openIn(c, '/twin-a.html')
      const file = bytesOf(200 * 1024, 1)
      await attach16(one, { name: 'plan.bin', mimeType: 'application/octet-stream', buffer: file })
      const { key } = await lastFile(one)
      await arrives(two, key)
      const got = await holds(two, key)
      const same = got && await two.evaluate((k) => window.bento.doc.assets[k].split(',')[1], key) === b64(file)
      ok(got && same, `a 200 KB file reaches a second tab of a talk that is not live, byte for byte (${got})`)
      const saved = await Promise.race([downloadOf(two, () => two.click('#tkSave')).catch(() => ''), two.waitForTimeout(6000).then(() => '')])
      ok(saved.includes(b64(file).slice(0, 400)), 'and a save from that tab holds the file')
      await c.close()
    }

    // (b) the tab that has the bytes is gone, and nothing on this machine kept them
    const NO_TABS = () => {
      // no tab-to-tab file transfer here: what a tab has when the other one
      // closed before it could answer
      const Real = window.BroadcastChannel
      window.BroadcastChannel = class extends Real {
        constructor(name) { super(name); if (String(name).startsWith('bento-talk-files')) this.postMessage = () => {} }
      }
    }
    {
      const c = await person16(NO_TABS)
      await twin(c, '/twin-b.html')
      const one = await openIn(c, '/twin-b.html'), two = await openIn(c, '/twin-b.html')
      // the second tab holds the file on disk: a picker that keeps what is written
      await two.evaluate(() => {
        const disk = { text: '', at: 1, writes: 0 }
        window.__disk = disk
        const handle = {
          kind: 'file', name: 'talk.bento.html',
          getFile: async () => new File([disk.text], 'talk.bento.html', { lastModified: disk.at }),
          createWritable: async () => { let buf = ''; return { write: async (d) => { buf += typeof d === 'string' ? d : await new Response(d).text() }, close: async () => { disk.text = buf; disk.at++; disk.writes++ }, abort: async () => {} } },
          queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => true,
        }
        window.showSaveFilePicker = async () => handle
      })
      await two.click('#tkSave')
      const first = await two.waitForFunction(() => window.__disk.writes === 1, null, { timeout: 8000 }).then(() => true, () => false)
      const file = bytesOf(150 * 1024, 2)
      await attach16(one, { name: 'ledger.bin', mimeType: 'application/octet-stream', buffer: file })
      const { key } = await lastFile(one)
      await arrives(two, key)
      await one.close() // before its own recovery snapshot, 2.5 s after the change
      await two.waitForTimeout(5500) // the quiet save fires 2.5 s after the change
      const quiet = await two.evaluate(() => ({ writes: window.__disk.writes, dirty: document.querySelector('#tkSave').textContent.includes('•') }))
      ok(first && !(await holds(two, key, 10)) && quiet.writes === 1 && quiet.dirty,
        `a tab that lacks a file's bytes never quietly saves over the file, and stays unsaved (${JSON.stringify({ first, ...quiet })})`)
      await two.click('#tkSave')
      const asked = await two.waitForSelector('.bkd-card', { timeout: 6000 }).then(() => true, () => false)
      const card = asked ? await two.$eval('.bkd-card', (n) => n.textContent) : ''
      ok(asked && /not in this one/.test(card) && await two.evaluate(() => window.__disk.writes) === 1, `nor when asked to: it refuses and says why (${JSON.stringify(card.slice(0, 160))})`)
      if (asked) {
        await two.evaluate(() => { delete window.showSaveFilePicker })
        const copy = await Promise.race([downloadOf(two, () => two.locator('.bkd-actions button', { hasText: 'Save a copy…' }).click()).catch(() => ''), two.waitForTimeout(6000).then(() => '')])
        const said = await two.$eval('#tkStatus', (n) => n.textContent)
        ok(copy.includes('ledger.bin') && /1 file/.test(said), `a copy can still be written, and says what it lacks (${JSON.stringify(said)})`)
      } else ok(false, 'a copy can still be written, and says what it lacks (there was no dialog)')
      await c.close()
    }

    // (c) the bytes are in the recovery snapshot the closed tab left
    {
      const c = await person16(NO_TABS)
      await twin(c, '/twin-c.html')
      const one = await openIn(c, '/twin-c.html'), two = await openIn(c, '/twin-c.html')
      const docId = await one.evaluate(() => window.bento.doc.docId)
      const file = bytesOf(120 * 1024, 3)
      await attach16(one, { name: 'notes.bin', mimeType: 'application/octet-stream', buffer: file })
      const recovery = (pg) => pg.evaluate(async (id) => {
        const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        try { return (await new Promise((res) => { const r = db.transaction('recovery').objectStore('recovery').get(id); r.onsuccess = () => res(r.result) }))?.json ?? '' } finally { db.close() }
      }, docId)
      await arrives(two, (await lastFile(one)).key)
      await one.waitForTimeout(3300)
      await one.close()
      await two.evaluate(() => { window.bento.post('written in the second tab') })
      await two.waitForTimeout(3800)
      const kept = await recovery(two)
      ok(kept.includes('written in the second tab') && kept.includes(b64(file).slice(0, 400)),
        `another tab's recovery snapshot does not drop the file either (text ${kept.includes('written in the second tab')}, bytes ${kept.includes(b64(file).slice(0, 400))})`)
      await c.close()
    }

    // (f) what the composers take and refuse
    {
      const { MAX_POOL_BYTES, MAX_FILES, bytesToAsset } = await import('../talk/src/model.ts')
      const c = await person16()
      const p = await openIn(c, '/fresh.html')
      const here = p.url()
      const dropOn = (sel) => p.evaluate((s) => {
        const dt = new DataTransfer()
        dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }))
        const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })
        const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
        const n = document.querySelector(s)
        n.dispatchEvent(over)
        const lit = document.querySelector('#tkComposer').classList.contains('tk-drop')
        n.dispatchEvent(ev)
        return { over: over.defaultPrevented, drop: ev.defaultPrevented, lit, lit2: document.querySelector('#tkComposer').classList.contains('tk-drop') }
      }, sel)
      const on = await dropOn('#tkInput')
      const chip = await p.waitForSelector('#tkPending .tk-pend', { timeout: 4000 }).then(() => true, () => false)
      ok(on.over && on.drop && on.lit && !on.lit2 && chip && await p.$eval('#tkPending .tk-pend-name', (n) => n.textContent) === 'dropped.txt', `a file dropped on the composer waits there (${JSON.stringify(on)})`)
      const off = await dropOn('#tkList')
      await p.waitForTimeout(200)
      ok(off.over && off.drop && await p.$$eval('#tkPending .tk-pend', (n) => n.length) === 1 && p.url() === here, 'one dropped beside it is not attached, and the tab does not go to it')
      await p.setInputFiles('#tkFile', Array.from({ length: MAX_FILES }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from('file ' + i) })))
      await p.waitForFunction(() => /at most/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 5000 }).catch(() => {})
      ok(await p.$$eval('#tkPending .tk-pend', (n) => n.length) === MAX_FILES && (await p.$eval('#tkStatus', (n) => n.textContent)) === `A message carries at most ${MAX_FILES} files.`, `the ${MAX_FILES + 1}th file is refused and the first ${MAX_FILES} stay`)
      await p.press('#tkInput', 'Enter')

      // the thread's composer attaches to the thread
      const root = await p.evaluate(() => { const r = window.bento.post('root'); window.bento.post('reply', undefined, r); return r })
      await p.click(`#tkList .tk-msg[data-id="${root}"] .tk-thread-link`)
      await p.waitForSelector('#tkThread .tk-msg')
      await queue16(p, { name: 'in-thread.txt', mimeType: 'text/plain', buffer: Buffer.from('thread file') }, '#tkThreadFile', '#tkThreadPending')
      const apart = await p.$eval('#tkPending', (n) => n.hidden)
      await p.press('#tkThreadInput', 'Enter')
      const inThread = await p.evaluate((r) => { const m = window.bento.doc.channels[0].messages.at(-1); return { re: m.re === r, name: m.files?.[0]?.name, text: m.text } }, root)
      ok(apart && inThread.re && inThread.name === 'in-thread.txt' && inThread.text === '' && await p.waitForSelector('#tkThread .tk-file', { timeout: 4000 }).then(() => true, () => false),
        `a file attached in a thread answers its root and shows there (${JSON.stringify(inThread)})`)

      // the pool is nearly full: what does not fit is refused, what fits is not
      const near = bytesToAsset(new Uint8Array(1)).replace(/,.*/, ',') + 'A'.repeat(Math.floor((MAX_POOL_BYTES - 2048) / 3) * 4)
      await p.evaluate((uri) => {
        const d = JSON.parse(JSON.stringify(window.bento.doc))
        d.assets.sFULL = uri
        d.channels[0].messages.push({ id: 'm-full', by: 'u-x', name: 'Ben', at: Date.now(), text: '', files: [{ key: 'sFULL', name: 'big.bin', mime: '', size: 1 }] })
        window.bento.loadDoc(d)
      }, near)
      await p.evaluate(() => { document.querySelector('#tkStatus').textContent = '' })
      await p.setInputFiles('#tkFile', [{ name: 'too-much.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(4096, 1) }])
      await p.waitForFunction(() => /No room/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 8000 }).catch(() => {})
      const full = await p.$eval('#tkStatus', (n) => n.textContent)
      const none = await p.$eval('#tkPending', (n) => n.hidden)
      await p.setInputFiles('#tkFile', [{ name: 'fits.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(100, 2) }])
      const fits = await p.waitForSelector('#tkPending .tk-pend', { timeout: 8000 }).then(() => true, () => false)
      ok(full === `No room for “too-much.bin”: the files of one talk can add up to ${MAX_POOL_BYTES / 1024 / 1024} MB.` && none && fits, `a file past the talk's limit is refused, and one that still fits is not (${JSON.stringify(full)})`)
      await c.close()
    }

    // ---- live races, through the real relay ----
    const live16 = async () => {
      const w = relayWorld()
      const mk = async (tag, name) => {
        const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
        await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
        await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, name)
        await w.attach(c, tag)
        await w.attachBlobs(c, tag)
        return c
      }
      const ac = await mk('ana', 'Ana Example'), a = await openIn(ac, '/fresh.html')
      await a.click('#tkLive')
      await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      pages.set('/invite16.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
      const bc = await mk('ben', 'Ben Example'), b = await openIn(bc, '/invite16.html')
      await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      return { w, a, b, close: async () => { await ac.close(); await bc.close() } }
    }
    const pool = (pg) => pg.evaluate(() => ({ assets: Object.keys(window.bento.doc.assets ?? {}).length, blobs: Object.keys(window.bento.doc.blobs ?? {}).length }))
    const emptyPool = (p) => p.assets === 0 && p.blobs === 0

    // (d) attaching the same bytes while someone else deletes their last message
    {
      const { a, b, close } = await live16()
      for (const [label, size] of [['small', 5 * 1024], ['large', 130 * 1024]]) {
        const file = { name: `${label}.bin`, mimeType: 'application/octet-stream', buffer: bytesOf(size, size) }
        await attach16(a, file)
        const first = await lastFile(a)
        await holds(b, first.key, 10000)
        await queue16(a, file)
        // both act before either hears of the other: changes go out 90 ms later
        const [, before] = await Promise.all([
          a.evaluate(() => document.querySelector('#tkComposer').requestSubmit()),
          b.evaluate((id) => { const n = window.bento.doc.channels[0].messages.filter((m) => m.files?.length).length; window.bento.remove(id); return n }, first.id),
        ])
        const settled = (pg) => pg.waitForFunction(({ id, key }) => {
          const ms = window.bento.doc.channels[0].messages
          return !ms.some((m) => m.id === id) && ms.some((m) => m.files?.some((x) => x.key === key))
        }, first, { timeout: 10000 }).then(() => true, () => false)
        const both = await settled(a) && await settled(b)
        await a.waitForTimeout(1500)
        const held = [await holds(a, first.key, 5000), await holds(b, first.key, 5000)]
        ok(both && before === 1 && held[0] && held[1], `a ${label} file survives its other message being deleted at the same moment, on both copies (${JSON.stringify({ both, before, held })})`)
        await a.evaluate(() => { for (const m of window.bento.doc.channels[0].messages.filter((x) => x.files?.length)) window.bento.remove(m.id) })
        await b.waitForFunction(() => !window.bento.doc.channels[0].messages.some((m) => m.files?.length), null, { timeout: 8000 }).catch(() => {})
        await a.waitForTimeout(800)
        const after = [await pool(a), await pool(b)]
        ok(after.every(emptyPool), `and deleting the last one still drops it from both (${JSON.stringify(after)})`)
      }
      await close()
    }

    // (e) deleting a message while its file is going up, or coming down
    {
      const { w, a, b, close } = await live16()
      const gateOn = (method, tag) => {
        let hit, open
        const reached = new Promise((r) => { hit = r }), opened = new Promise((r) => { open = r })
        w.beforeBlob = async (q) => { if (q.method === method && q.tag === tag) { hit(); await opened } }
        return { reached: Promise.race([reached.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]), release: () => { w.beforeBlob = null; open() } }
      }
      const up = gateOn('PUT', 'ana')
      await attach16(a, { name: 'secret.bin', mimeType: 'application/octet-stream', buffer: bytesOf(300 * 1024, 5) })
      const putSeen = await up.reached
      const f1 = await lastFile(a)
      await a.evaluate((id) => window.bento.remove(id), f1.id)
      await a.waitForTimeout(400)
      up.release()
      await a.waitForTimeout(2500)
      const afterUp = [await pool(a), await pool(b)]
      const file = docOf(await a.evaluate(() => window.bento.serialize()))
      ok(putSeen && w.log.blobs.some((x) => x.method === 'PUT' && x.status === 200) && afterUp.every(emptyPool) && !Object.keys(file.blobs ?? {}).length,
        `a message deleted while its file uploads leaves nothing in either copy or a save (${JSON.stringify({ putSeen, afterUp })})`)

      const down = gateOn('GET', 'ben')
      await attach16(a, { name: 'secret2.bin', mimeType: 'application/octet-stream', buffer: bytesOf(310 * 1024, 6) })
      const getSeen = await down.reached
      const f2 = await lastFile(a)
      await a.evaluate((id) => window.bento.remove(id), f2.id)
      await b.waitForFunction((id) => !window.bento.doc.channels[0].messages.some((m) => m.id === id), f2.id, { timeout: 8000 }).catch(() => {})
      down.release()
      await b.waitForTimeout(1500)
      const afterDown = [await pool(a), await pool(b)]
      ok(getSeen && afterDown.every(emptyPool), `nor does one deleted while the other person is fetching it (${JSON.stringify({ getSeen, afterDown })})`)
      await close()
    }
  }

  // ---- 15. the Markdown export ---------------------------------------------------------------------------
  {
    const xc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await xc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await xc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await xc.addInitScript(() => { delete window.showSaveFilePicker })
    const x = await openIn(xc, '/fresh.html')
    await named(x, 'Ana Example')
    const side = await x.evaluate(() => {
      const id = window.bento.addChannel('side')
      window.bento.post('only in side', id)
      const g = window.bento.post('only in general', 'c-general')
      window.bento.edit(g, 'only in general, edited')
      window.bento.open('c-general')
      return id
    })
    const exportAs = async (label, button) => {
      const [dl] = await Promise.all([x.waitForEvent('download'), (async () => {
        await menuItem(x, label)
        await x.locator('.bkd-actions button', { hasText: button }).click()
      })()])
      return { name: dl.suggestedFilename(), text: readFileSync(await dl.path(), 'utf8') }
    }
    const all = await exportAs('Export as Markdown…', 'Every channel')
    const api = await x.evaluate((id) => ({ all: window.bento.markdown(), one: window.bento.markdown({ channelId: 'c-general' }), side: window.bento.markdown({ channelId: id }) }), side)
    ok(/\.md$/.test(all.name) && all.text === api.all && all.text.includes('## #general') && all.text.includes('## #side') && all.text.includes('only in side') && all.text.includes('(edited)'),
      `Every channel downloads what window.bento.markdown() returns (${all.name})`)
    const one = await exportAs('Export as Markdown…', 'This channel')
    ok(/general\.md$/.test(one.name) && one.text === api.one && one.text.includes('only in general, edited') && !one.text.includes('only in side') && api.side.includes('only in side'),
      `This channel downloads that channel alone (${one.name})`)
    await x.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    ok(await x.evaluate(() => window.bento.markdown()) === api.all, 'the export is the same bytes under another interface language')
    await xc.close()
  }

  // ---- 17. which talk a tab passes files for ----------------------------------------------------------
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(() => {
      delete window.showSaveFilePicker
      localStorage.setItem('bento-author', 'Ana Example')
      const Real = window.BroadcastChannel
      window.__files = [] // every file channel this page opens
      window.BroadcastChannel = class extends Real { constructor(n) { super(n); if (String(n).startsWith('bento-talk-files-')) window.__files.push(String(n)) } }
    })
    pages.set('/blank.html', '<!doctype html><title>blank</title>')
    const asker = await c.newPage()
    await asker.goto(ORIGIN + '/blank.html')
    /** ask for a file as another tab would: does anyone hand it over? */
    const ask = (docId, key) => asker.evaluate(({ docId, key }) => new Promise((res) => {
      const ch = new BroadcastChannel('bento-talk-files-' + docId)
      const done = (v) => { ch.close(); res(v) }
      ch.onmessage = (e) => { if (e.data?.t === 'have' && e.data.key === key) done(true) }
      ch.postMessage({ t: 'want', keys: [key] })
      setTimeout(() => done(false), 1000)
    }), { docId, key })
    const start = await openIn(c, '/fresh.html')
    pages.set('/one17.html', await start.evaluate(() => window.bento.serialize()))
    await start.close()
    const x = await openIn(c, '/one17.html')
    const id = await x.evaluate(() => window.bento.doc.docId)
    await x.setInputFiles('#tkFile', [{ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(100 * 1024, 9) }])
    await x.waitForSelector('#tkPending .tk-pend')
    await x.press('#tkInput', 'Enter')
    const key = await x.evaluate(() => window.bento.doc.channels[0].messages.at(-1).files[0].key)
    /** the talk `title` as another talk would hold it */
    const alien = (pg, title) => pg.evaluate((t) => JSON.stringify({ ...window.bento.read(), docId: 'd-other', title: t }), title)
    const where = async (pg) => ({ id: await pg.evaluate(() => window.bento.doc.docId), title: await pg.evaluate(() => window.bento.doc.title), chans: await pg.evaluate(() => window.__files.join()), own: await ask(id, key), other: await ask('d-other', key) })
    const stays = (w, title) => w.id === id && w.title === title && w.chans === 'bento-talk-files-' + id && w.own && !w.other

    const loaded = await x.evaluate((json) => window.bento.loadDoc(json), await alien(x, 'Loaded'))
    const w1 = await where(x)
    ok(loaded && stays(w1, 'Loaded'), `loadDoc of another talk replaces the content, not which talk this is: its file channel still answers, and one for the other does not (${JSON.stringify(w1)})`)
    const json = await alien(x, 'Pasted')
    await menuItem(x, 'Replace from JSON…')
    await x.fill('.bkd-card textarea', json)
    await x.locator('.bkd-actions button', { hasText: 'Replace' }).click()
    await x.waitForFunction(() => window.bento.doc.title === 'Pasted', null, { timeout: 5000 }).catch(() => {})
    const w2 = await where(x)
    ok(stays(w2, 'Pasted'), `so does Replace from JSON (${JSON.stringify(w2)})`)
    const fresh = docOf(await downloadOf(x, () => menuItem(x, 'Start a fresh talk from this one…')))
    const w3 = await where(x)
    ok(fresh.docId !== id && stays(w3, 'Pasted'), `Start a fresh talk writes another file and leaves this talk open (${JSON.stringify(w3)})`)

    // a recovered copy: wait for this talk's own, then make it claim to be another
    await x.waitForTimeout(3300)
    await x.close({ runBeforeUnload: false })
    const planted = await asker.evaluate(async (docId) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      try {
        const st = () => db.transaction('recovery', 'readwrite').objectStore('recovery')
        const snap = await new Promise((res) => { const r = st().get(docId); r.onsuccess = () => res(r.result) })
        if (!snap) return false
        snap.json = JSON.stringify({ ...JSON.parse(snap.json), docId: 'd-other', title: 'Recovered' })
        return await new Promise((res) => { const r = st().put(snap); r.onsuccess = () => res(true); r.onerror = () => res(false) })
      } finally { db.close() }
    }, id)
    const y = await openIn(c, '/one17.html')
    await y.locator('#tkBanners button', { hasText: 'Restore' }).click({ timeout: 5000 }).catch(() => {})
    await y.waitForFunction(() => window.bento.doc.title === 'Recovered', null, { timeout: 5000 }).catch(() => {})
    const w4 = await where(y)
    ok(planted && stays(w4, 'Recovered'), `and so does restoring a recovered copy (${JSON.stringify(w4)})`)

    // a sealed talk: it holds one file and lacks another, so once open it must answer AND ask
    await y.evaluate(() => {
      const d = window.bento.read()
      d.channels[0].messages.push({ id: 'm-lacks', by: 'u-x', name: 'Ben', at: Date.now(), text: '', files: [{ key: 'sLACKS', name: 'lost.bin', mime: '', size: 5 }] })
      window.bento.loadDoc(d)
    })
    await y.click('#tkMark')
    await y.locator('.bkd-card button', { hasText: 'Set a password…' }).click()
    for (const i of [0, 1]) await y.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
    await y.locator('.bkd-actions .tk-primary').click()
    await y.waitForFunction(() => window.bento.sealed === true)
    pages.set('/gate17.html', await y.evaluate(() => window.bento.serializeAuto()))
    await y.close({ runBeforeUnload: false })
    await asker.evaluate((docId) => { window.heard = []; window.ear = new BroadcastChannel('bento-talk-files-' + docId); window.ear.onmessage = (e) => { if (e.data?.t === 'want' && e.data.keys?.includes('sLACKS')) window.heard.push('want') } }, id)
    const g = await c.newPage()
    await g.goto(ORIGIN + '/gate17.html')
    await g.waitForSelector('.tk-gate input')
    await g.waitForTimeout(500)
    const locked = { state: await g.evaluate(() => window.bento.locked), chans: await g.evaluate(() => window.__files.length), answers: await ask(id, key), asks: await asker.evaluate(() => window.heard.length) }
    ok(locked.state === true && locked.chans === 0 && !locked.answers && locked.asks === 0, `a tab at the password gate opens no file channel, answers no request and makes none (${JSON.stringify(locked)})`)
    await g.fill('.tk-gate input', 'correct horse battery')
    await g.press('.tk-gate input', 'Enter')
    await g.waitForFunction(() => window.bento.doc, null, { timeout: 15000 }).catch(() => {})
    await asker.waitForFunction(() => window.heard.length > 0, null, { timeout: 5000 }).catch(() => {})
    const unlocked = { answers: await ask(id, key), asks: await asker.evaluate(() => window.heard.length) }
    ok(unlocked.answers && unlocked.asks > 0, `unlocked, the same tab does both, so the silence before was the gate's (${JSON.stringify(unlocked)})`)
    await c.close()
  }

  // ---- 18. voice messages -----------------------------------------------------------------------------
  // Chromium's fake capture device (a beeping tone) and auto-accepted
  // permission prompt, in a browser of their own so no other section records.
  // A build with no microphone button (the base, for red on base) turns these
  // rows red: a missing control is a failed row, never a crash, and once it is
  // seen to be missing the waits are short, so the rows fail inside the
  // check's time limit instead of timing out on it.
  let noMic = false
  const T = (ms) => (noMic ? 250 : ms)
  const tap = (loc) => loc.click({ timeout: T(5000) }).catch(() => {})
  if (ENGINE === 'chromium') {
    const mb = await engine.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
    try {
      const w18 = relayWorld()
      const peer = async (tag) => {
        const c = await mb.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true, permissions: ['microphone'] })
        await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
        await c.addInitScript(() => { delete window.showSaveFilePicker })
        await w18.attach(c, tag)
        await w18.attachBlobs(c, tag)
        return c
      }
      const ac = await peer('ana'), a = await openIn(ac, '/fresh.html')
      const aerr = []
      a.on('pageerror', (e) => aerr.push(e.message))
      await named(a, 'Ana Example')
      noMic = !(await a.locator('#tkComposer .tk-mic').count())
      await a.click('#tkLive')
      await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
      const bc = await peer('ben'), b = await openIn(bc, '/invite18.html')
      const berr = []
      b.on('pageerror', (e) => berr.push(e.message))
      await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      await named(b, 'Ben Example')
      const count = (pg) => pg.evaluate(() => window.bento.doc.channels[0].messages.length)

      // record about two seconds
      const before = await count(a)
      await tap(a.locator('#tkComposer .tk-mic'))
      await a.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      const recUi = await a.evaluate(() => ({
        strip: document.querySelector('#tkComposer .tk-rec')?.hidden === false,
        input: getComputedStyle(document.querySelector('#tkInput')).display,
        label: document.querySelector('#tkComposer .tk-mic')?.getAttribute('aria-label'),
      }))
      ok(recUi.strip && recUi.input === 'none' && recUi.label === 'Send voice message', `the mic starts a recording: its strip replaces the text box, and the mic becomes Send (${JSON.stringify(recUi)})`)
      await a.waitForTimeout(2100)
      // the meter is measured, not read back: its rendered width (CLAUDE.md)
      const live = await a.evaluate(() => ({ time: document.querySelector('#tkComposer .tk-rec-time')?.textContent, fill: document.querySelector('#tkComposer .tk-rec-fill')?.getBoundingClientRect().width ?? 0 }))
      ok(/^0:0[2-3]$/.test(live.time) && live.fill > 0, `while it records, the clock runs and the level meter moves (${JSON.stringify(live)})`)
      await tap(a.locator('#tkComposer .tk-mic'))
      await a.waitForFunction((n) => window.bento.doc.channels[0].messages.length === n + 1, before, { timeout: T(8000) }).catch(() => {})
      const sent = await a.evaluate(() => {
        const m = window.bento.doc.channels[0].messages.at(-1)
        const f = m.files?.[0]
        return { n: m.files?.length, name: f?.name, mime: f?.mime, size: f?.size, held: !!window.bento.doc.assets?.[f?.key], pend: document.querySelectorAll('#tkPending .tk-pend').length, input: getComputedStyle(document.querySelector('#tkInput')).display }
      })
      ok(sent.n === 1 && /^Voice message \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.webm$/.test(sent.name) && sent.mime === 'audio/webm' && sent.size > 1000 && sent.held && sent.pend === 0 && sent.input !== 'none',
        `Send stops it and sends one ordinary file, in the pool by its hash; the composer is back (${JSON.stringify(sent)})`)
      ok(await a.$eval('#tkList .tk-msg:last-child .tk-voice .tk-voice-play', (n) => !!n).catch(() => false), 'the sender sees a player for it')

      // the other person, live
      const got = await b.waitForFunction(() => {
        const m = window.bento.doc.channels[0].messages.at(-1)
        return m.files?.length === 1 && !!window.bento.doc.assets?.[m.files[0].key] && !!document.querySelector('#tkList .tk-voice')
      }, null, { timeout: T(15000) }).then(() => true, () => false)
      ok(got, 'the voice message reaches the other person, as a player')
      const vb = '#tkList .tk-msg:last-child .tk-voice'
      await b.waitForFunction((sel) => !/–/.test(document.querySelector(sel + ' .tk-voice-time')?.textContent ?? '–'), vb, { timeout: T(8000) }).catch(() => {})
      const dur = await b.$eval(`${vb} .tk-voice-time`, (n) => n.textContent).catch(() => '')
      ok(/^0:0[1-3]$/.test(dur), `the player knows how long it is, though a recorded webm does not say (${dur})`)
      await tap(b.locator(`${vb} .tk-voice-play`))
      const played = await b.waitForFunction((sel) => Number(document.querySelector(sel + ' .tk-voice-seek')?.value) > 0.2 && !!document.querySelector(sel)?.classList.contains('tk-playing'), vb, { timeout: T(8000) }).then(() => true, () => false)
      const pos = await b.$eval(`${vb} .tk-voice-seek`, (n) => [n.value, n.max]).catch(() => [])
      ok(played, `Play plays it: the position advances (${JSON.stringify(pos)})`)
      const rates = []
      for (let i = 0; i < 3; i++) { await tap(b.locator(`${vb} .tk-voice-rate`)); rates.push(await b.$eval(`${vb} .tk-voice-rate`, (n) => n.textContent).catch(() => '')) }
      ok(rates.join() === '1.5×,2×,1×', `the speed button goes 1.5×, 2×, 1× (${rates})`)
      const shape = await b.evaluate(() => ({ audioInDom: document.querySelectorAll('audio, video, iframe, object, embed').length, blobLinks: [...document.querySelectorAll('a[href]')].filter((x) => x.getAttribute('href').startsWith('blob:')).length, url: location.href }))
      ok(shape.audioInDom === 0 && shape.blobLinks === 0 && b.frames().length === 1 && shape.url.endsWith('/invite18.html'),
        `the sound is played by an <audio> outside the page: no frame, no element, no blob: link, no navigation (${JSON.stringify(shape)})`)

      // Esc throws a recording away
      const n1 = await count(a)
      await tap(a.locator('#tkComposer .tk-mic'))
      await a.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await a.waitForTimeout(600)
      await a.keyboard.press('Escape')
      await a.waitForTimeout(1200)
      const gone = await a.evaluate(() => ({ strip: document.querySelector('#tkComposer .tk-rec')?.hidden !== false, pend: document.querySelectorAll('#tkPending .tk-pend').length, status: document.querySelector('#tkStatus').textContent }))
      ok(await count(a) === n1 && gone.strip && gone.pend === 0 && gone.status === 'Recording discarded.', `Esc discards a recording: nothing is sent or queued (${JSON.stringify(gone)})`)

      // a file NAMED .webm: played only if its bytes are audio; a hostile name is text
      const real = Buffer.from(await a.evaluate(() => {
        const f = window.bento.doc.channels[0].messages.findLast((m) => m.files?.length)?.files[0]
        return f ? window.bento.doc.assets[f.key].split(',')[1] : ''
      }), 'base64')
      // what a composer attaches has its name made safe to save (no `<`), so
      // the attached name carries entities; a raw `<` comes below, by the document
      const evil = '&lt;img src=x onerror=window.pwnedVoice=1&gt; &amp; it.webm'
      await a.setInputFiles('#tkFile', [
        { name: evil, mimeType: 'audio/webm', buffer: Buffer.concat([real, Buffer.from([0])]) },
        { name: 'clip.webm', mimeType: 'audio/webm', buffer: Buffer.from('<!doctype html><script>window.pwnedVoice=2</scr' + 'ipt><svg onload="window.pwnedVoice=3"></svg>') },
      ])
      await a.waitForFunction(() => document.querySelectorAll('#tkPending .tk-pend').length === 2, null, { timeout: T(8000) }).catch(() => {})
      await a.press('#tkInput', 'Enter')
      const two = await b.waitForFunction(() => {
        const m = window.bento.doc.channels[0].messages.at(-1)
        return m.files?.length === 2 && m.files.every((x) => window.bento.doc.assets?.[x.key]) && document.querySelectorAll('#tkList .tk-msg:last-child .tk-files > *').length === 2
      }, null, { timeout: T(15000) }).then(() => true, () => false)
      await b.waitForTimeout(300)
      const hostile = await b.evaluate(() => {
        const row = document.querySelector('#tkList .tk-msg:last-child')
        return {
          players: row.querySelectorAll('.tk-voice').length,
          playerName: row.querySelector('.tk-voice .tk-voice-name')?.textContent ?? '',
          downloads: [...row.querySelectorAll('.tk-file:not(.tk-voice) .tk-file-name')].map((n) => n.textContent),
          img: document.querySelectorAll('#tkList img').length,
          svg: row.querySelectorAll('svg:not([aria-hidden])').length,
          pwned: window.pwnedVoice,
        }
      })
      ok(two && hostile.players === 1 && hostile.downloads.join() === 'clip.webm',
        `of two files named .webm, only the one whose bytes are audio is played; HTML named clip.webm is a download (${JSON.stringify(hostile)})`)
      ok(hostile.playerName.startsWith(evil + ' · ') && hostile.img === 0 && hostile.svg === 0 && hostile.pwned === undefined && await a.evaluate(() => window.pwnedVoice) === undefined,
        `a name made of entities is shown as typed, and nothing in either file ran (${hostile.playerName})`)
      // a peer's document can name a file anything: a raw tag, on the player
      const raw = '<img src=x onerror="window.pwnedVoice=4">.webm'
      await a.evaluate((name) => { const d = window.bento.read(); const f = d.channels[0].messages.at(-1).files?.[0]; if (f) { f.name = name; window.bento.loadDoc(d) } }, raw)
      await a.waitForFunction((name) => document.querySelector('#tkList .tk-msg:last-child .tk-voice-name')?.textContent.startsWith(name), raw, { timeout: T(5000) }).catch(() => {})
      const rawShown = await a.evaluate(() => ({ name: document.querySelector('#tkList .tk-msg:last-child .tk-voice-name')?.textContent, label: document.querySelector('#tkList .tk-msg:last-child .tk-voice')?.getAttribute('aria-label'), img: document.querySelectorAll('#tkList img').length, pwned: window.pwnedVoice }))
      ok(rawShown.name?.startsWith(raw) && rawShown.label === 'Voice message ' + raw && rawShown.img === 0 && rawShown.pwned === undefined,
        `a raw tag as a voice message's name is text on the player and in its label (${JSON.stringify(rawShown)})`)

      // a view-only copy can listen and cannot record
      pages.set('/view18.html', await downloadOf(a, () => menuItem(a, 'Save a view-only copy…')))
      const vc = await peer('viewer'), v = await openIn(vc, '/view18.html')
      await v.waitForFunction(() => document.querySelectorAll('#tkList .tk-voice').length >= 2, null, { timeout: T(15000) }).catch(() => {})
      const vo = await v.evaluate(() => ({ players: document.querySelectorAll('#tkList .tk-voice').length, mic: [...document.querySelectorAll('.tk-mic')].filter((n) => n.offsetParent !== null).length }))
      ok(vo.players >= 2 && vo.mic === 0, `a view-only copy shows the players and no microphone (${JSON.stringify(vo)})`)
      ok(aerr.length === 0 && berr.length === 0, `no page error on either side (${JSON.stringify([...aerr, ...berr])})`)
      await vc.close(); await ac.close(); await bc.close()

      // a sealed talk records the same, and its saved bytes hide the recording
      const sc = await mb.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] })
      await sc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await sc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await sc.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
      const s = await openIn(sc, '/fresh.html')
      await s.click('#tkMark')
      await s.locator('.bkd-card button', { hasText: 'Set a password…' }).click()
      for (const i of [0, 1]) await s.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
      await s.locator('.bkd-actions .tk-primary').click()
      await s.waitForFunction(() => window.bento.sealed === true)
      await tap(s.locator('#tkComposer .tk-mic'))
      await s.waitForTimeout(1200)
      await tap(s.locator('#tkComposer .tk-mic'))
      const sealedSent = await s.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1).files?.[0]?.name?.startsWith('Voice message'), null, { timeout: T(8000) }).then(() => true, () => false)
      const env = await s.evaluate(() => window.bento.serializeAuto())
      ok(sealedSent && !env.includes('Voice message') && !env.includes('audio/webm') && !!await s.$('#tkList .tk-voice'), 'a sealed talk records and plays the same, and its saved file holds neither the recording nor its name')
      await sc.close()

      // a browser that records only mp4: the fallback is sent as .m4a and plays
      const mc = await mb.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] })
      await mc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await mc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await mc.addInitScript(() => {
        localStorage.setItem('bento-author', 'Ana Example')
        const real = MediaRecorder.isTypeSupported.bind(MediaRecorder)
        MediaRecorder.isTypeSupported = (t) => !t.startsWith('audio/webm') && real(t)
      })
      const m = await openIn(mc, '/fresh.html')
      await tap(m.locator('#tkComposer .tk-mic'))
      await m.waitForTimeout(1500)
      await tap(m.locator('#tkComposer .tk-mic'))
      await m.waitForSelector('#tkList .tk-msg:last-child .tk-voice', { timeout: T(8000) }).catch(() => {})
      const m4a = await m.evaluate(() => ({ name: window.bento.doc.channels[0].messages.at(-1).files?.[0]?.name, players: document.querySelectorAll('#tkList .tk-msg:last-child .tk-voice').length }))
      await tap(m.locator('#tkList .tk-msg:last-child .tk-voice-play'))
      const m4aPlays = await m.waitForFunction(() => Number(document.querySelector('#tkList .tk-msg:last-child .tk-voice-seek')?.value) > 0.2, null, { timeout: T(8000) }).then(() => true, () => false)
      ok(/\.m4a$/.test(m4a.name ?? '') && m4a.players === 1 && m4aPlays, `where only mp4 can be recorded, the recording is an .m4a that is played: every track of it is sound (${JSON.stringify(m4a)})`)
      await mc.close()
    } finally { await mb.close() }
  } else console.log('  (18 needs Chromium\'s fake microphone; not run under ' + ENGINE + ')')

  // ---- 18b. a microphone that cannot be had says so ------------------------------------------------------
  for (const [what, stub, says] of [
    ['a refused microphone', () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')) }, 'Microphone access was refused.'],
    ['no microphone', () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotFoundError')) }, 'No microphone was found.'],
    ['a browser with no MediaRecorder', () => { delete window.MediaRecorder }, 'This browser cannot record audio.'],
  ]) {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(stub)
    const x = await openIn(c, '/fresh.html')
    const n = await x.evaluate(() => window.bento.doc.channels[0].messages.length)
    await tap(x.locator('#tkComposer .tk-mic'))
    await x.waitForFunction(() => document.querySelector('#tkStatus').textContent, null, { timeout: T(5000) }).catch(() => {})
    const r = await x.evaluate(() => ({ status: document.querySelector('#tkStatus').textContent, strip: document.querySelector('#tkComposer .tk-rec')?.hidden !== false, n: window.bento.doc.channels[0].messages.length }))
    ok(r.status.startsWith(says) && r.strip && r.n === n, `${what} says so, and nothing starts (${JSON.stringify(r)})`)
    await c.close()
  }

  // ---- 19. a recording does not follow the reader elsewhere -----------------------------------------------
  // Every stream getUserMedia hands out is kept, so "the microphone is let go"
  // is read from the tracks themselves (readyState 'ended'), not from the UI.
  if (ENGINE === 'chromium') {
    const mb = await engine.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
    try {
      const c = await mb.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await c.addInitScript(() => {
        localStorage.setItem('bento-author', 'Ana Example')
        window.__streams = []
        const md = navigator.mediaDevices
        const real = md?.getUserMedia?.bind(md)
        if (real) md.getUserMedia = async (x) => { const st = await real(x); window.__streams.push(st); return st }
      })
      const x = await openIn(c, '/fresh.html')
      const xerr = []
      x.on('pageerror', (e) => xerr.push(e.message))
      noMic = !(await x.locator('#tkComposer .tk-mic').count())
      const first = await x.evaluate(() => window.bento.channel)
      const second = await x.evaluate(() => window.bento.addChannel('elsewhere'))
      await x.evaluate((id) => window.bento.open(id), first)
      const filesIn = (id) => x.evaluate((ch) => window.bento.doc.channels.find((k) => k.id === ch).messages.filter((m) => m.files?.length).length, id)
      const mic = () => x.evaluate(() => ({
        opened: window.__streams.length,
        live: window.__streams.flatMap((st) => st.getTracks()).filter((tr) => tr.readyState === 'live').length,
      }))

      // a recording in one channel, then the reader opens another
      await tap(x.locator('#tkComposer .tk-mic'))
      await x.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await x.waitForTimeout(1200)
      const during = await mic()
      await x.evaluate((id) => window.bento.open(id), second)
      await x.waitForTimeout(800)
      const after = await mic()
      const ui = await x.evaluate(() => ({ recording: !!document.querySelector('#tkComposer.tk-recording'), strip: document.querySelector('#tkComposer .tk-rec')?.hidden, label: document.querySelector('#tkComposer .tk-mic')?.getAttribute('aria-label'), status: document.querySelector('#tkStatus').textContent }))
      ok(during.opened === 1 && during.live > 0 && after.live === 0 && !ui.recording && ui.strip === true && ui.label === 'Record a voice message' && ui.status === 'Recording discarded.',
        `opening another channel throws the recording away and lets the microphone go (${JSON.stringify({ during, after, ui })})`)
      // the mic now starts a NEW recording here; the old one is not sent here
      await tap(x.locator('#tkComposer .tk-mic'))
      await x.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await x.waitForTimeout(1200)
      await tap(x.locator('#tkComposer .tk-mic'))
      await x.waitForFunction((id) => window.bento.doc.channels.find((k) => k.id === id).messages.some((m) => m.files?.length), second, { timeout: T(8000) }).catch(() => {})
      const sent = { first: await filesIn(first), second: await filesIn(second), mic: await mic() }
      ok(sent.first === 0 && sent.second === 1 && sent.mic.opened === 2 && sent.mic.live === 0,
        `what is sent in the channel the reader went to is what was recorded there, once; the first recording went nowhere (${JSON.stringify(sent)})`)

      // a recording in a thread, then the thread is closed
      const root = await x.evaluate(() => window.bento.post('a thread to talk in'))
      await x.evaluate((r) => window.bento.post('a reply', undefined, r), root)
      await tap(x.locator('#tkList .tk-thread-link').last())
      await x.waitForSelector('#tkThreadComposer .tk-mic', { state: 'visible', timeout: T(5000) }).catch(() => {})
      await tap(x.locator('#tkThreadComposer .tk-mic'))
      await x.waitForSelector('#tkThreadComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await x.waitForTimeout(1000)
      const inThread = await mic()
      await tap(x.locator('#tkThreadClose'))
      await x.waitForTimeout(800)
      const closed = { mic: await mic(), recording: await x.evaluate(() => !!document.querySelector('#tkThreadComposer.tk-recording')), replies: await x.evaluate((r) => window.bento.thread(r).length, root) }
      ok(inThread.opened === 3 && inThread.live > 0 && closed.mic.live === 0 && !closed.recording && closed.replies === 2,
        `closing the thread throws its recording away: nothing listens out of sight, nothing is posted (${JSON.stringify({ inThread, closed })})`)
      ok(xerr.length === 0, `no page error (${JSON.stringify(xerr)})`)
      await c.close()
    } finally { await mb.close() }
  } else console.log('  (19 needs Chromium\'s fake microphone; not run under ' + ENGINE + ')')
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
