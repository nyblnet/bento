#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: writing while other people change the talk, in the built file.
//
//   cd talk && npm run build:single
//   PLAYWRIGHT_MODULE=… node scripts/test-talk-typing-browser.mjs [--full]
//
// Ben types with real keys. After EVERY letter somebody else changes the talk,
// and the next letter waits until Ben's copy has that change: a letter lost, a
// caret moved or a menu shut then belongs to one known change. The people are
// tabs of one saved file, each given a storage of its own, so that they are
// different authors; a row that needs a connection uses the real relay code in
// this process (scripts/lib/relay-route.mjs). No socket leaves the machine.
//
//  1. every field takes every letter once, in order, with the caret in place,
//     through twelve kinds of change: also the box a message is edited in, in
//     the channel, in a thread, and in a channel longer than is drawn.
//  2. an input-method composition is not cut off.
//  3. whoever reads in the middle of a channel or a thread stays there.
//  4. the quick reactions stay open when somebody reacts to that message.
//  5. what is being written in goes away: the channel is deleted or archived, the
//     thread's first message or the message being edited is deleted, by somebody
//     else or by one's own other tab, also with a third person there and across
//     a lost connection. The field keeps every letter and the cursor, says what
//     happened, and sends nothing anywhere; when the channel comes back it goes
//     on. Nobody who was not writing gets a cursor in a channel they did not
//     choose.
//  6. one's own name, set or changed, takes nothing away of what is being
//     written: the text, a waiting file, whom it answers, an open thread or edit.
//
// Without `--full`, only the worst cases (a few seconds, the fast tier); every
// row is in the release check.

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const J = JSON.stringify
const QUICK = !process.argv.includes('--full')

const shell = readFileSync(process.env.TALK_SHELL || fileURLToPath(new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url)), 'utf8')
const OPEN = '<script type="application/bento+json" id="bento-doc">', CLOSE = '</scr' + 'ipt>'
const docOf = (html) => { const at = html.indexOf(OPEN) + OPEN.length; return JSON.parse(html.slice(at, html.indexOf(CLOSE, at))) }
const withDoc = (doc) => { const at = shell.indexOf(OPEN) + OPEN.length; return shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(CLOSE, at)) }

const pages = new Map([['/new', shell]])
const server = createServer((req, res) => {
  const body = pages.get(new URL(req.url, 'http://x').pathname)
  body == null ? res.writeHead(404).end() : res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const ORIGIN = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
const world = relayWorld()
const errors = [], outside = []

const context = async (tag = 'one') => {
  const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['clipboard-read', 'clipboard-write', 'microphone'] })
  await c.route((u) => u.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
  await world.attach(c, tag)
  return c
}
const person = async (c, name, path) => {
  const p = await c.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(8000)
  await p.addInitScript((name) => {
    const P = Storage.prototype, g = P.getItem, s = P.setItem, d = P.removeItem, pre = name + ':'
    P.getItem = function (k) { return g.call(this, pre + k) }
    P.setItem = function (k, v) { return s.call(this, pre + k, v) }
    P.removeItem = function (k) { return d.call(this, pre + k) }
    localStorage.setItem('bento-talk-author-id', 'u-' + name.toLowerCase())
    localStorage.setItem('bento-author', name)
  }, name)
  await p.goto(ORIGIN + path)
  await p.waitForFunction(() => window.bento?.doc?.collab)
  return p
}
/** the people of one file, in one browser; the last named has the screen */
const people = async (path, ...names) => {
  const c = await context(), out = []
  for (const n of names) out.push(await person(c, n, path))
  for (const p of out) await p.waitForFunction((n) => window.bento.peers().length === n, names.length - 1)
  await out.at(-1).bringToFront()
  return { all: out, close: () => c.close() }
}

/** #general, Ann and Ben in turn, one thread (m40) in the middle of it; two more channels */
{
  const c = await context(), p = await person(c, 'Seed', '/new')
  await p.evaluate(() => { window.bento.addChannel('second'); window.bento.addChannel('third') })
  const doc = docOf(await p.evaluate(() => window.bento.serialize()))
  await c.close()
  delete doc.collab.sync
  const t0 = Date.now() - 7200e3
  const by = (i) => (i % 2 ? { by: 'u-ben', name: 'Ben' } : { by: 'u-ann', name: 'Ann' })
  const main = (i) => ({ id: 'm' + i, ...by(i), at: t0 + i * 20e3, text: `message ${i}, said by ${by(i).name}` })
  const ms = [...Array(60).keys()].map(main)
  for (let i = 0; i < 24; i++) ms.push({ id: 'r' + i, ...by(i), at: t0 + (60 + i) * 20e3, text: `reply ${i}`, re: 'm40' })
  ms.push({ id: 's0', ...by(0), at: t0 + 85 * 20e3, text: 'a reply elsewhere', re: 'm44' })
  for (let i = 60; i < 72; i++) ms.push({ ...main(i), at: t0 + (30 + i) * 20e3 })
  doc.channels[0].messages = ms
  pages.set('/talk', withDoc(doc))
  // more than a channel draws at once (view.ts WINDOW)
  doc.channels[0].messages = [...[...Array(300).keys()].map((i) => ({ id: 'o' + i, ...by(i), at: t0 - (301 - i) * 20e3, text: 'older ' + i })), ...ms]
  pages.set('/long', withDoc(doc))
}

const DIGEST = () => { const d = window.bento.doc; return JSON.stringify([d.title, d.reacts ?? {}, d.pins ?? {}, d.channels.map((c) => [c.id, c.name, c.topic, c.archived, c.messages.map((m) => [m.id, m.text, m.edited])])]) }
/** everyone's copy is the same */
const settled = async (all) => {
  for (let i = 0; i < 400; i++) {
    const ds = await Promise.all(all.map((p) => p.evaluate(DIGEST)))
    if (ds.every((d) => d === ds[0])) return true
    await new Promise((r) => setTimeout(r, 5))
  }
  return false
}
const frames = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))

/** a channel's name or topic, changed through its own dialog */
const viaDialog = (p, open, value) => p.evaluate(([open, value]) => {
  const at = document.getElementById(open)
  open === 'tkChName' ? at.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) : at.click()
  const card = document.querySelector('.bkd-card')
  card.querySelector('input').value = value
  ;[...card.querySelectorAll('.bkd-actions button')].at(-1).click()
}, [open, value])
const CHANGES = {
  'a message sent': (p, k) => p.evaluate((k) => window.bento.post('new ' + k), k),
  'a reaction above': (p, k) => p.evaluate((k) => window.bento.react('m' + (47 - (k % 6)), '👍'), k),
  'a reaction below': (p, k) => p.evaluate((k) => window.bento.react('m' + (66 + (k % 4)), '👍'), k),
  'a reaction to this message': (p, k) => p.evaluate((k) => { window.bento.react('m61', ['👍', '🎉', '❤️'][k % 3]); window.bento.react('r19', ['👍', '🎉', '❤️'][k % 3]) }, k),
  'a reaction in the thread': (p, k) => p.evaluate((k) => window.bento.react('r' + (18 - (k % 6)), '👍'), k),
  'an edit above': (p, k) => p.evaluate((k) => { window.bento.edit('m46', 'rewritten ' + k); window.bento.edit('m40', 'the first message, rewritten ' + k) }, k),
  'a delete above': (p, k) => p.evaluate((k) => { window.bento.remove('m' + 2 * (k % 20)); window.bento.remove('r' + (k % 12)) }, k),
  'a channel renamed': (p, k) => viaDialog(p, 'tkChName', 'named-' + k),
  'a channel made': (p, k) => p.evaluate((k) => window.bento.addChannel('extra ' + k), k),
  'a topic set': (p, k) => viaDialog(p, 'tkTopic', 'topic ' + k),
  'a reply in the thread': (p, k) => p.evaluate((k) => window.bento.post('one more reply ' + k, undefined, 'm40'), k),
  'the talk renamed': (p, k) => p.evaluate((k) => { const t = document.getElementById('tkTitle'); t.value = 'Talk ' + k; t.dispatchEvent(new Event('change')) }, k),
}
const KINDS = Object.keys(CHANGES)

const act = async (p, list, id, label) => {
  const row = `${list} .tk-msg[data-id="${id}"]`
  await p.locator(row).scrollIntoViewIfNeeded()
  await p.hover(row)
  await p.click(`${row} .tk-act[aria-label="${label}"]`)
}
const thread = async (p, id = 'm40') => { await p.locator(`#tkList .tk-msg[data-id="${id}"] .tk-thread-link`).click(); await p.waitForSelector('#tkThreadInput') }
const FIELDS = {
  'the composer': [(p) => p.click('#tkInput'), '#tkInput'],
  'the middle of what is written there': [async (p) => { await p.click('#tkInput'); await p.keyboard.type('start end'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft') }, '#tkInput'],
  'a reply': [(p) => act(p, '#tkList', 'm64', 'Reply'), '#tkInput'],
  'the box a message is edited in': [async (p) => { await act(p, '#tkList', 'm61', 'Edit'); await p.waitForSelector('#tkList .tk-editbox textarea') }, '#tkList .tk-editbox textarea'],
  'a thread': [thread, '#tkThreadInput'],
  'the box a reply is edited in, in its thread': [async (p) => { await thread(p); await act(p, '#tkThreadList', 'r19', 'Edit'); await p.waitForSelector('#tkThreadList .tk-editbox textarea') }, '#tkThreadList .tk-editbox textarea'],
  'a topic': [(p) => p.click('#tkTopic'), '.bkd-card input'],
  'a channel’s name': [(p) => p.dblclick('#tkChName'), '.bkd-card input'],
  'a new channel’s name': [(p) => p.click('#tkAddCh'), '.bkd-card input'],
  'the talk’s title': [async (p) => { await p.click('#tkTitle'); await p.keyboard.press('End') }, '#tkTitle'],
  'the search': [(p) => p.click('#tkSearch'), '#tkSearch'],
  'the channel filter': [(p) => p.click('#tkBrowse'), '.tk-browse-filter'],
  'the emoji search': [(p) => p.click('#tkEmoji'), '.tk-emoji-search'],
  'a forward’s comment': [async (p) => { await act(p, '#tkList', 'm64', 'Forward…'); await p.click('.tk-fwd-form textarea') }, '.tk-fwd-form textarea'],
}
const field = (p, sel) => p.evaluate((sel) => {
  const f = document.querySelector(sel)
  return f ? { value: f.value, focus: document.activeElement === f, from: f.selectionStart, to: f.selectionEnd } : { value: null, focus: false }
}, sel)
const type = async (p, text) => { for (const c of text) await p.keyboard.press(c === ' ' ? 'Space' : c) }

/** `letters` typed into a field, one change by somebody else after each */
const typed = async (path, name, letters, ...others) => {
  const { all, close } = await people(path, ...others, 'Ben'), ben = all.at(-1)
  const [open, sel] = FIELDS[name]
  await open(ben)
  const s0 = await field(ben, sel)
  let lost = '', late = 0
  for (let i = 0; i < letters.length; i++) {
    await ben.keyboard.press(letters[i])
    await Promise.all(others.map((_, k) => CHANGES[KINDS[(i + k * 5) % KINDS.length]](all[k], i + k * 100)))
    if (!await settled(all)) late++
    if (!lost && !(await field(ben, sel)).focus) lost = `after letter ${i + 1}, ${others.map((_, k) => KINDS[(i + k * 5) % KINDS.length]).join(' and ')}`
  }
  const s = await field(ben, sel)
  const want = s0.value.slice(0, s0.from) + letters + s0.value.slice(s0.to)
  await close()
  return { good: s0.focus && s.value === want && s.focus && s.from === s0.from + letters.length && !late, why: J({ lost: lost || undefined, value: s.value, late: late || undefined }) }
}

console.log('bento/talk — writing while others change the talk\n')
try {
  // ---- 1. every letter ------------------------------------------------------------------
  if (!QUICK) {
    const LETTERS = 'abcdefghijklmnopqrstuvwx' // twice round the twelve changes
    for (const name of Object.keys(FIELDS)) {
      const r = await typed('/talk', name, LETTERS, 'Ann')
      ok(r.good, `${name}: every letter, in order, the caret in place${r.good ? '' : ' ' + r.why}`)
    }
    for (const [path, name] of [['/long', 'the box a message is edited in'], ['/long', 'the composer']]) {
      const r = await typed(path, name, LETTERS.slice(0, 12), 'Ann')
      ok(r.good, `${name}, in a channel longer than is drawn: the same${r.good ? '' : ' ' + r.why}`)
    }
    for (const name of ['the composer', 'the box a message is edited in', 'the box a reply is edited in, in its thread']) {
      const r = await typed('/talk', name, LETTERS.slice(0, 12), 'Ann', 'Cal')
      ok(r.good, `${name}, with two others changing the talk at once: the same${r.good ? '' : ' ' + r.why}`)
    }
  }

  // ---- 2. an input method -------------------------------------------------------------------
  if (!QUICK) for (const name of ['the composer', 'the box a message is edited in', 'a thread', 'the box a reply is edited in, in its thread', 'the talk’s title']) {
    const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
    const [open, sel] = FIELDS[name]
    await open(ben)
    const was = (await field(ben, sel)).value
    const cdp = await ben.context().newCDPSession(ben)
    await ben.evaluate(() => { window.__c = []; for (const e of ['compositionstart', 'compositionend']) document.addEventListener(e, () => window.__c.push(e.slice(11)), true) })
    const kana = 'にほんごです'
    let k = 0
    for (const kind of KINDS) {
      const text = kana.slice(0, 1 + (k % kana.length))
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
      await CHANGES[kind](ann, k++)
      await settled([ann, ben])
    }
    await cdp.send('Input.insertText', { text: '日本語' })
    const now = await field(ben, sel), said = await ben.evaluate(() => window.__c)
    ok(now.value === was + '日本語' && J(said) === '["start","end"]', `${name}: a word being composed is not cut off (${J([now.value, said])})`)
    await close()
  }

  // ---- 3. the place somebody is reading ---------------------------------------------------------
  if (!QUICK) for (const [name, box, open, on] of [['a channel', '#tkScroll', async () => {}, null], ['a channel, among replies that quote what is edited', '#tkScroll', async () => {}, 'r6'], ['a thread', '#tkThreadScroll', thread, null]]) {
    const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
    await open(ben)
    await ben.evaluate(([box, on]) => { const s = document.querySelector(box); if (on) s.querySelector(`[data-id="${on}"]`).scrollIntoView({ block: 'center' }); else s.scrollTop = (s.scrollHeight - s.clientHeight) / 2 }, [box, on])
    await ben.waitForTimeout(150)
    const middle = (id) => ben.evaluate(([box, id]) => {
      const s = document.querySelector(box), r = s.getBoundingClientRect(), rows = [...s.querySelectorAll('.tk-msg')]
      const n = id ? rows.find((x) => x.dataset.id === id) : rows.find((x) => x.getBoundingClientRect().top >= r.top + r.height / 2)
      return n ? { id: n.dataset.id, top: Math.round(n.getBoundingClientRect().top - r.top) } : null
    }, [box, id])
    const moved = []
    const all = on ? { 'an edit above': CHANGES['an edit above'] } : { ...CHANGES, 'a long edit above': (p, k) => p.evaluate((k) => { window.bento.edit('m' + (30 + 2 * (k % 5)), 'much longer now '.repeat(20 + k)); window.bento.edit('m40', 'the first message, longer '.repeat(10 + k)) }, k) }
    for (const [kind, change] of Object.entries(all)) for (let k = 0; k < 3; k++) {
      const a = await middle()
      if (/delete/.test(kind) && a?.id === 'r' + k) continue
      await change(ann, k); await settled([ann, ben]); await frames(ben)
      const b = a && await middle(a.id)
      if (a && b && Math.abs(b.top - a.top) > 1) moved.push(`${kind}: ${b.top - a.top}px`)
    }
    ok(!moved.length, `reading in the middle of ${name}, nothing moves under the reader (${J(moved)})`)
    await close()
  }

  // ---- 4. quick reactions ------------------------------------------------------------------------
  if (!QUICK) {
    const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
    const row = '#tkList .tk-msg[data-id="m64"]', st = () => ben.evaluate((row) => { const p = document.querySelector(row + ' .tk-picker'); return { open: !!p?.getBoundingClientRect().width, on: document.activeElement?.dataset?.ctl ?? null } }, row)
    await act(ben, '#tkList', 'm64', 'React')
    await ben.focus(`${row} .tk-picker button`)
    const s0 = await st()
    for (const e of ['🎉', '😄', '❤️']) { await ann.evaluate((e) => window.bento.react('m64', e), e); await settled([ann, ben]) }
    const s1 = await st()
    ok(s0.open && J(s0) === J(s1), `the quick reactions of a message stay open, the focus on the same one, while somebody reacts to it (${J([s0, s1])})`)
    await ben.keyboard.press('Enter')
    await ben.waitForTimeout(100)
    const s2 = await st(), n = await ben.evaluate((e) => Object.keys(window.bento.doc.reacts).filter((k) => k.startsWith('m64 ') && k.includes('u-ben')).length)
    ok(!s2.open && n === 1, `and choosing one gives it, and closes them (${J([s2, n])})`)
    await close()
    const l = await people('/long', 'Ann', 'Ben'), [a2, b2] = l.all
    const first = () => b2.evaluate(() => [document.querySelectorAll('#tkList .tk-msg').length, document.querySelector('.tk-earlier') === window.__more])
    await b2.evaluate(() => { window.__more = document.querySelector('.tk-earlier') })
    await CHANGES['a message sent'](a2, 1); await settled(l.all)
    const f0 = await first()
    await b2.click('.tk-earlier')
    const f1 = await first()
    ok(f0[0] === 300 && f0[1] && f1[0] > 390, `“Show earlier messages” is the same button through a change, and shows them (${J([f0, f1])})`)
    await l.close()
  }

  // ---- 5. what is being written in goes away -----------------------------------------------------
  five: {
    /** a part of its own: one that cannot go on fails, and the next still runs */
    const part = async (name, fn) => { try { await fn() } catch (e) { ok(false, `${name}: ${String(e.message).split('\n')[0]}`) } }
    const A = 'abcdefghij', B = 'klmnopqrst'
    const look = (p) => p.evaluate(() => {
      const seen = (n) => !!n && !!n.getBoundingClientRect().height
      const notice = (id) => { const n = document.getElementById(id); return seen(n) ? { said: n.querySelector('[role="alert"]')?.textContent ?? null, buttons: [...n.querySelectorAll('button')].map((b) => b.textContent) } : null }
      const f = (n) => (seen(n) ? n.value : null), on = document.activeElement
      return {
        composer: f(document.getElementById('tkInput')), thread: f(document.getElementById('tkThreadInput')), edit: f(document.querySelector('.tk-editbox textarea')),
        on: on.closest('.tk-editbox') ? 'edit' : on.id || on.closest('.bkd-card') && 'dialog' || on.tagName,
        main: notice('tkGone'), pane: notice('tkThreadGone'), box: notice('tkEditGone'),
        send: ['tkSend', 'tkThreadSend'].filter((id) => seen(document.getElementById(id))),
        channel: window.bento.doc.channels.find((c) => c.id === window.bento.channel)?.name ?? null, name: document.getElementById('tkChName').textContent,
        status: document.getElementById('tkStatus').textContent,
      }
    })
    /** every message anywhere that has some of what Ben typed */
    const posted = (p) => p.evaluate(() => window.bento.doc.channels.flatMap((c) => c.messages.filter((m) => /abcde|klmno/.test(m.text)).map((m) => `${c.name}: ${m.text}`)))
    const press = (p, id, label) => p.click(`#${id} button:text-is("${label}")`, { timeout: 2000 }).catch(() => {})
    const DELETED = 'This channel was deleted.', ARCHIVED = 'This channel was archived.', KEPT = ' What you wrote is kept here and cannot be sent.'
    const deleteChannel = (p) => p.evaluate(() => {
      const b = (re) => [...document.querySelectorAll('.bkd-card button')].find((x) => re.test(x.textContent))
      document.getElementById('tkChName').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      b(/^Delete this channel/).click(); b(/^Delete channel$/).click()
    })
    const snap = (p) => p.evaluate(() => { window.__snap = window.bento.read() })
    const bringBack = (p) => p.evaluate(() => window.bento.loadDoc(window.__snap))
    const archive = (p) => p.evaluate(() => window.bento.archive('c-general'))
    /** where Ben writes: [open it, what look() calls the field, its notice, the text it starts with] */
    const EDITED = 'message 61, said by Ben'
    const PLACES = {
      'the composer': [FIELDS['the composer'][0], 'composer', 'main', '', 'tkInput'],
      'a thread': [thread, 'thread', 'pane', '', 'tkThreadInput'],
      'the edit box': [FIELDS['the box a message is edited in'][0], 'edit', 'box', EDITED, 'edit'],
    }
    const NOTICE = { main: 'tkGone', pane: 'tkThreadGone', box: 'tkEditGone' }

    // ---- 6. one's own name
    const setName = async (p, name) => { await p.fill('.bkd-card input', name); await p.keyboard.press('Enter') }
    const noName = (p) => p.evaluate(() => localStorage.removeItem('bento-author'))
    const attach = async (p, input = '#tkFile', box = '#tkPending') => { await p.setInputFiles(input, { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('the plan') }); await p.waitForSelector(`${box} .tk-pend`) }
    const sent = (p, text) => p.evaluate((text) => { const m = window.bento.doc.channels.flatMap((c) => c.messages).find((m) => m.text === text); return m ? { name: m.name, re: m.re, files: m.files?.map((f) => f.name) } : null }, text)
    const firstReply = () => part('a first message', async () => {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await noName(ben)
      await act(ben, '#tkList', 'm64', 'Reply'); await type(ben, A); await attach(ben); await ben.focus('#tkInput')
      await ben.keyboard.press('Enter'); await setName(ben, 'Benny'); await settled([ann, ben])
      const m = await sent(ann, A)
      ok(J(m) === J({ name: 'Benny', re: 'm64', files: ['plan.txt'] }) && (await look(ben)).composer === '', `the first message of somebody with no name yet, a reply with a file, is sent whole once they have given one (${J(m)})`)
      await close()
    })
    if (!QUICK) {
      await firstReply()
      await part('a first reply', async () => {
        const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
        await noName(ben)
        await thread(ben); await type(ben, A); await attach(ben, '#tkThreadFile', '#tkThreadPending'); await ben.focus('#tkThreadInput')
        await ben.keyboard.press('Enter'); await setName(ben, 'Benny'); await settled([ann, ben])
        const m = await sent(ann, A), s = await look(ben)
        ok(J(m) === J({ name: 'Benny', re: 'm40', files: ['plan.txt'] }) && s.thread === '' && s.on === 'tkThreadInput', `and so is a first reply in a thread, which stays open (${J([m, s.thread, s.on])})`)
        await close()
      })
      for (const [how, was] of [['set', false], ['changed', true]]) for (const [place, [open, key,, before]] of Object.entries(PLACES)) await part(`a name ${how} in ${place}`, async () => {
        const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
        if (!was) await noName(ben)
        if (place === 'the composer') { await act(ben, '#tkList', 'm64', 'Reply'); await attach(ben) } else await open(ben)
        await type(ben, A); await ben.keyboard.press('ArrowLeft')
        await ben.click('#tkMe'); await setName(ben, 'Benny')
        const seen = await ann.waitForFunction(() => window.bento.peers()[0]?.name === 'Benny', null, { timeout: 3000 }).then(() => true, () => false)
        const s = await look(ben)
        const extra = place !== 'the composer' || await ben.evaluate(() => !document.getElementById('tkReplying').hidden && document.querySelectorAll('#tkPending .tk-pend').length === 1)
        const caret = await ben.evaluate((k) => document.querySelector({ composer: '#tkInput', thread: '#tkThreadInput', edit: '.tk-editbox textarea' }[k])?.selectionStart, key)
        ok(s[key] === before + A && extra && caret === before.length + A.length - 1 && seen, `one's name ${how} while writing in ${place}: nothing of it goes, and the others see the name (${J([s[key], extra, caret, seen])})`)
        await close()
      })
    }

    // ---- 5, the cases
    const nextThread = () => part('the next thread', async () => {
      const { all: [ben], close } = await people('/talk', 'Ben')
      await thread(ben); await type(ben, A)
      await ben.click('#tkThreadClose')
      await thread(ben, 'm44')
      const other = (await look(ben)).thread
      await ben.click('#tkThreadClose'); await thread(ben)
      ok(other === '' && (await look(ben)).thread === A, `a reply begun in one thread is not in the next one opened; it is there again in its own (${J([other, (await look(ben)).thread])})`)
      await close()
    })
    if (QUICK) {
      const r = await typed('/talk', 'the box a message is edited in', 'abcd', 'Ann')
      ok(r.good, `the box a message is edited in, with changes above it: every letter, in order, the caret in place${r.good ? '' : ' ' + r.why}`)
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await ben.click('#tkInput'); await type(ben, A)
      await deleteChannel(ann); await settled([ann, ben])
      await type(ben, B); await ben.keyboard.press('Enter')
      const s = await look(ben)
      ok(s.composer === A + B + '\n' && s.on === 'tkInput' && s.main?.said === DELETED + KEPT && !(await posted(ben)).length, `the channel deleted while Ben writes in it: the rest goes on into that field, and is sent nowhere (${J([s.composer, s.main?.said, await posted(ben)])})`)
      await close()
      await nextThread()
      await firstReply()
      break five
    }

    for (const [what, words, change, other] of [['deleted', DELETED, deleteChannel, 'Ann'], ['deleted in Ben’s other tab', DELETED, deleteChannel, 'Ben'], ['archived', ARCHIVED, archive, 'Ann']])
      for (const [place, [open, key, where, was, id]] of Object.entries(PLACES)) {
        const { all: [ann, ben], close } = await people('/talk', other, 'Ben')
        await open(ben); await type(ben, A); await settled([ann, ben])
        await snap(ann); await change(ann); const same = await settled([ann, ben])
        await type(ben, B); await ben.keyboard.press('Enter'); await type(ben, 'uv')
        const s = await look(ben), text = was + A + B + '\nuv'
        ok(same && s[key] === text && s.on === id && !s.send.length && !(await posted(ben)).length && s.name === '#general',
          `the channel ${what} while Ben writes in ${place}: every letter goes on into that field, Enter too, and nothing is sent anywhere (${J([s[key], s.on, s.send, await posted(ben)])})`)
        ok(s[where]?.said === words + KEPT && s.main?.said.startsWith(words) && s.main.buttons.includes('Go to another channel'), `… it says so, aloud, and offers another channel (${J([s.main, s[where]])})`)
        await press(ben, NOTICE[where], 'Copy text')
        await ben.waitForTimeout(60)
        ok(await ben.evaluate(() => navigator.clipboard.readText()) === text && (await look(ben)).on === id, '… and “Copy text” copies all of it, the cursor staying there')
        if (place === 'the composer') {
          await press(ben, 'tkGone', 'Go to another channel')
          const t = await look(ben)
          ok(t.channel === 'second' && t.composer === '' && !t.main && t.send.length === 1, `… “Go to another channel” goes there, with an empty composer (${J([t.channel, t.composer])})`)
          await bringBack(ann); if (what === 'archived') await ann.evaluate(() => window.bento.unarchive('c-general')); await settled([ann, ben])
          await ben.evaluate(() => window.bento.open('c-general'))
          ok((await look(ben)).composer === text, '… and once the channel is back, so is the draft in it')
        } else if (what === 'archived') {
          await press(ben, 'tkGone', 'Unarchive')
          await ben.focus(place === 'the edit box' ? '.tk-editbox textarea' : '#tkThreadInput', { timeout: 2000 }).catch(() => {})
          await ben.keyboard.press('Enter'); await settled([ann, ben])
          ok(!(await look(ben)).main && J(await posted(ann)) === J(['general: ' + text]), `… and unarchived again, it can be sent (${J(await posted(ann))})`)
        } else {
          // it comes back while the notice is open
          await bringBack(ann); await settled([ann, ben])
          const t = await look(ben)
          ok(t[key] === text && t.on === id && !t.main && !t[where] && t.send.length > 0, `… the channel coming back takes the notice away and leaves text and cursor (${J([t[key], t.on, t.main])})`)
          await type(ben, 'wx'); await ben.keyboard.press('Enter'); await settled([ann, ben])
          ok(J(await posted(ann)) === J(['general: ' + text + 'wx']), `… and it is sent there when Ben sends it (${J(await posted(ann))})`)
        }
        await close()
      }

    // a word being composed, through a delete
    for (const [name, open, sel, change, want] of [
      ['the channel is deleted', FIELDS['the composer'][0], '#tkInput', deleteChannel, '日本語'],
      ['the message being edited is deleted', FIELDS['the box a message is edited in'][0], '#tkInput', (p) => p.evaluate(() => window.bento.remove('m61')), EDITED + '日本語'],
    ]) {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await open(ben)
      const cdp = await ben.context().newCDPSession(ben)
      await ben.evaluate(() => { window.__c = []; for (const e of ['compositionstart', 'compositionend']) document.addEventListener(e, () => window.__c.push(e.slice(11)), true) })
      await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
      await change(ann); await settled([ann, ben])
      await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
      await cdp.send('Input.insertText', { text: '日本語' })
      await ben.waitForTimeout(100)
      const f = await field(ben, sel), c = await ben.evaluate(() => window.__c)
      ok(f.value === want && f.focus && J(c) === '["start","end"]', `a word being composed while ${name} is finished, in one piece (${J([f.value, f.focus, c])})`)
      await close()
    }

    // nobody writing
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await ben.click('#tkInput')
      await deleteChannel(ann); await settled([ann, ben])
      const s = await look(ben)
      await type(ben, A); await ben.keyboard.press('Enter')
      const t = await look(ben)
      ok(s.channel === 'second' && s.status === '#general was deleted. You are now in #second.' && !s.main && t.composer === '' && !(await posted(ben)).length, `with nothing written, Ben is taken to another channel and told, and what is typed next is not put into its composer (${J([s.channel, s.status, t.on, t.composer])})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await ben.click('#tkTopic'); await type(ben, A)
      await deleteChannel(ann); await settled([ann, ben])
      await type(ben, B)
      const v = await field(ben, '.bkd-card input')
      await ben.keyboard.press('Enter')
      const s = await look(ben)
      ok(v.value === A + B && v.focus && s.status === DELETED && s.composer === '', `nor does it take the cursor out of an open dialog (${J([v.value, s.status, s.composer])})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ben], close } = await people('/talk', 'Ben')
      await deleteChannel(ben)
      const s = await look(ben)
      ok(s.channel === 'second' && s.name === '#second' && /You are now in #second/.test(s.status), `one's own delete, here, leads to another channel as well (${J([s.channel, s.name, s.status])})`)
      await close()
    })

    // the message being edited
    for (const [name, list, id, open, to, was] of [
      ['a message', '#tkList', 'm61', FIELDS['the box a message is edited in'][0], 'composer', EDITED],
      ['a reply, in its thread', '#tkThreadList', 'r19', FIELDS['the box a reply is edited in, in its thread'][0], 'thread', 'reply 19'],
    ]) for (const full of [false, true]) await part(name, async () => {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      const input = to === 'composer' ? '#tkInput' : '#tkThreadInput'
      if (to === 'thread') await thread(ben)
      if (full) { await ben.click(input); await type(ben, 'mine') }
      if (to === 'thread') { await act(ben, list, id, 'Edit'); await ben.waitForSelector('.tk-editbox textarea') } else await open(ben)
      await type(ben, A); await ben.keyboard.press('ArrowLeft')
      await ann.evaluate((id) => window.bento.remove(id), id); await settled([ann, ben])
      await type(ben, B)
      const s = await look(ben), text = was + 'abcdefghi' + B + 'j'
      if (!full) ok(s[to] === text && s.edit === null && s.on === input.slice(1) && !(await posted(ben)).length && /Your text is in the message box/.test(s.status),
        `${name} deleted while Ben edits it: the text goes on in the empty composer of the same conversation, the caret where it was, unsent (${J([s[to], s.on, s.status])})`)
      else {
        await ben.keyboard.press('Enter')
        const t = await look(ben)
        ok(s.edit === text && t.edit === was + 'abcdefghi' + B + '\nj' && s.on === 'edit' && s[to] === 'mine' && s.box?.said === 'This message was deleted.' + KEPT && s.box.buttons.includes('Copy text') && !(await posted(ben)).length,
          `… and stays in its box when something is in that composer, saying so (${J([s.edit, s[to], s.box])})`)
        await ben.click(input); await ben.keyboard.press('Enter'); await settled([ann, ben])
        ok((await look(ben)).edit === t.edit && (await look(ben))[to] === '', '… also after that composer is sent')
        await press(ben, 'tkEditGone', 'Cancel')
        ok((await look(ben)).edit === null, '… until Ben cancels it')
      }
      await close()
    })

    // the thread's first message
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await thread(ben); await type(ben, A)
      await ann.evaluate(() => window.bento.remove('m40')); await settled([ann, ben])
      await type(ben, B); await ben.keyboard.press('Enter'); await type(ben, 'uv')
      const s = await look(ben)
      ok(s.thread === A + B + '\nuv' && s.on === 'tkThreadInput' && s.pane?.said === 'The first message of this thread was deleted.' + KEPT && !s.main && s.composer === '' && !(await posted(ben)).length,
        `a thread's first message deleted while Ben replies: the reply stays in the pane with every letter, and it says so (${J([s.thread, s.on, s.pane])})`)
      await press(ben, 'tkThreadGone', 'Close thread')
      await thread(ben, 'm44')
      const t = await look(ben)
      ok(t.thread === '' && !t.pane, `… and it is not in the next thread opened (${J(t.thread)})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await people('/talk', 'Ann', 'Ben')
      await thread(ben)
      await ann.evaluate(() => window.bento.remove('m40')); await settled([ann, ben])
      await type(ben, B); await ben.keyboard.press('Enter')
      const s = await look(ben)
      ok(s.thread === null && s.composer === '' && !(await posted(ben)).length && /first message of this thread was deleted/.test(s.status), `with nothing written the pane closes, and what is typed next does not go to the channel (${J([s.on, s.composer, s.status])})`)
      await close()
    })
    await nextThread()

    // everything else that is held, or leads somewhere, across the going away
    const ANN_BEN = () => people('/talk', 'Ann', 'Ben')
    const remove = (p, id) => p.evaluate((id) => window.bento.remove(id), id)
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await ben.click('#tkInput'); await type(ben, A)
      await act(ben, '#tkList', 'm64', 'Reply')
      await deleteChannel(ann); await settled([ann, ben])
      await ben.click('#tkMark'); await ben.locator('.bkm-item', { hasText: 'Export as Markdown…' }).click()
      const file = ben.waitForEvent('download', { timeout: 800 }).then(() => 'a file', () => null)
      await ben.click('.bkd-card button:text-is("This channel")')
      const got = await file
      ok(got === null && (await look(ben)).status === DELETED, `“This channel” exports nothing when it was deleted, and not the whole talk (${J([got, (await look(ben)).status])})`)
      await ann.evaluate(() => window.bento.remove('nothing')); await deleteChannel(ann); await settled([ann, ben])
      await press(ben, 'tkGone', 'Go to another channel')
      ok((await look(ben)).channel === 'third', `“Go to another channel” goes to one that is there, also when the next one was deleted since (${J((await look(ben)).channel)})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await snap(ann)
      await act(ben, '#tkList', 'm64', 'Reply'); await type(ben, A)
      await deleteChannel(ann); await settled([ann, ben]); await bringBack(ann); await settled([ann, ben])
      await ben.keyboard.press('Enter'); await settled([ann, ben])
      const re = await ann.evaluate((t) => window.bento.doc.channels.flatMap((c) => c.messages).find((m) => m.text === t)?.re, A)
      ok(re === 'm64', `a reply is still one to its message when the channel has been away (${J(re)})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await FIELDS['the box a reply is edited in, in its thread'][0](ben); await type(ben, A)
      await thread(ben, 'm44')
      const s = await look(ben)
      await thread(ben); await act(ben, '#tkThreadList', 'r19', 'Edit'); await ben.waitForSelector('.tk-editbox textarea')
      ok(!/deleted/.test(s.status) && (await look(ben)).edit === 'reply 19' + A, `opening another thread keeps an edit for its message, and says nothing false (${J([s.status, (await look(ben)).edit])})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await ben.click('#tkInput'); await type(ben, 'mine')
      await FIELDS['the box a message is edited in'][0](ben); await type(ben, A)
      await remove(ann, 'm61'); await settled([ann, ben])
      await ben.evaluate(() => window.bento.i18n.setLocale('de'))
      const de = await look(ben)
      await ben.evaluate(() => window.bento.i18n.setLocale('en'))
      await act(ben, '#tkList', 'm63', 'Edit')
      const s = await look(ben)
      ok(de.edit === EDITED + A && /gelöscht/.test(de.box?.said) && s.edit === EDITED + A && s.on === 'edit' && s.box?.said === 'This message was deleted.' + KEPT, `text kept in a box stays through a change of language, and when Edit is pressed on another message (${J([de.edit, de.box?.said, s.edit])})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await snap(ann)
      await ben.setInputFiles('#tkFile', { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('the plan') })
      await ben.waitForSelector('#tkPending .tk-pend')
      await deleteChannel(ann); await settled([ann, ben])
      const [d] = await Promise.all([ben.waitForEvent('download', { timeout: 2000 }).catch(() => null), press(ben, 'tkGone', 'Download')])
      const bytes = d && readFileSync(await d.path(), 'utf8')
      await press(ben, 'tkGone', 'Go to another channel')
      const there = await ben.locator('#tkPending .tk-pend').count()
      await bringBack(ann); await settled([ann, ben]); await ben.evaluate(() => window.bento.open('c-general'))
      ok(bytes === 'the plan' && there === 0 && await ben.locator('#tkPending .tk-pend').count() === 1, `a file waiting to be sent can be saved, does not go along to another channel, and is there when the channel is (${J([bytes, there])})`)
      await close()
    })
    await part('a voice message', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await ben.click('#tkComposer .tk-mic'); await ben.waitForSelector('#tkComposer.tk-recording'); await ben.waitForTimeout(500)
      await deleteChannel(ann); await settled([ann, ben])
      await ben.click('#tkComposer .tk-mic', { timeout: 1500 }); await ben.waitForSelector('#tkPending .tk-pend', { timeout: 3000 })
      const s = await look(ben)
      const [d] = await Promise.all([ben.waitForEvent('download', { timeout: 2000 }).catch(() => null), press(ben, 'tkGone', 'Download')])
      ok(s.main?.buttons.includes('Download') && !!d && !s.send.length, `a voice message being recorded can be finished and saved, not sent (${J([s.main, d?.suggestedFilename()])})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      const [chooser] = await Promise.all([ben.waitForEvent('filechooser'), ben.click('#tkClip')])
      await deleteChannel(ann); await settled([ann, ben])
      await chooser.setFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('the plan') })
      await ben.waitForTimeout(150)
      const s = await look(ben)
      ok(await ben.locator('#tkPending .tk-pend').count() === 0 && s.on !== 'tkInput' && /^Nothing was attached/.test(s.status), `a file chosen for a channel deleted meanwhile is not put into another one (${J([s.on, s.status])})`)
      await close()
    })
    for (const [name, open, shut] of [
      ['the switcher', (p) => p.keyboard.press('Control+k'), (p) => p.keyboard.press('Escape')],
      ['a dialog', (p) => p.keyboard.press('Control+k').then(() => p.keyboard.type('>about')).then(() => p.keyboard.press('Enter')), (p) => p.keyboard.press('Escape')],
      ['the emoji picker', (p) => p.click('#tkEmoji'), async () => {}],
    ]) await part(name, async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await ben.click('#tkInput'); await open(ben); await ben.waitForTimeout(80)
      const up = await ben.evaluate(() => !!document.querySelector('.bkd-overlay, .tk-emoji-pop'))
      await deleteChannel(ann); await settled([ann, ben])
      await shut(ben); await type(ben, A); await ben.keyboard.press('Enter'); await settled([ann, ben])
      const s = await look(ben)
      await ben.click('#tkInput'); await type(ben, 'xy')
      ok(up && s.composer === '' && !(await posted(ben)).length && (await look(ben)).composer === 'xy', `closing ${name} opened before the delete does not put the cursor into the other channel; a click there does (${J([up, s.on, s.composer, (await look(ben)).composer])})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await ben.click('.tk-composer .tk-poll-btn, #tkComposer button[aria-label*="poll" i]')
      await ben.fill('#tkPollQ', 'Lunch?'); await ben.fill('#tkPollOptions', 'yes\nno')
      await deleteChannel(ann); await settled([ann, ben])
      await ben.click('#tkPollPost')
      const s = await ben.evaluate(() => ({ q: document.getElementById('tkPollQ')?.value, says: document.querySelector('.bkd-card')?.textContent.includes('This channel was deleted.'), n: window.bento.doc.channels.flatMap((c) => c.messages).length }))
      ok(s.q === 'Lunch?' && s.says && s.n === 0, `a poll for a channel deleted meanwhile is not posted in another one, nor lost (${J(s)})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await thread(ben); await type(ben, A); await ben.click('#tkThreadClose')
      await thread(ben); await ben.keyboard.press('Enter'); await settled([ann, ben])
      await snap(ann); await remove(ann, 'm40'); await settled([ann, ben]); await bringBack(ann); await settled([ann, ben])
      await thread(ben)
      ok((await look(ben)).thread === '', `a reply that was sent is not in the field again when its thread has been away (${J((await look(ben)).thread)})`)
      await close()
    })
    await part('a part of 5', async () => {
      const { all: [ann, ben], close } = await ANN_BEN()
      await ben.click('#tkInput'); await ben.keyboard.type('hey @An'); await ben.keyboard.press('Enter'); await ben.keyboard.type('look'); await ben.keyboard.press('Enter')
      const last = () => ben.evaluate(() => window.bento.doc.channels[0].messages.at(-1))
      const m = await last()
      await ben.keyboard.press('ArrowUp'); await ben.waitForSelector('.tk-editbox textarea'); await type(ben, A)
      await settled([ann, ben]); await remove(ann, m.id); await settled([ann, ben])
      await ben.keyboard.press('Enter')
      const n = await last()
      ok(J(m.mentions) === '["u-ann"]' && J(n.mentions) === '["u-ann"]' && n.text === m.text + A, `an edit that went on in the composer still mentions whom it did (${J([m.mentions, n.mentions, n.text])})`)
      await close()
    })

    // a third person, at the same moment
    await part('a part of 5', async () => {
      const { all: [ann, cal, ben], close } = await people('/talk', 'Ann', 'Cal', 'Ben')
      await ben.click('#tkInput'); await type(ben, A)
      await Promise.all([deleteChannel(ann), ...[1, 2, 3, 4].map((k) => cal.evaluate((k) => { window.bento.post('from Cal ' + k); window.bento.react('m64', '👍') }, k)), type(ben, B)])
      const same = await settled([ann, cal, ben])
      await ben.keyboard.press('Enter')
      const s = await look(ben)
      ok(same && s.composer === A + B + '\n' && s.on === 'tkInput' && s.main?.said === DELETED + KEPT && !(await posted(ben)).length, `the same with a third person writing there as it is deleted (${J([same, s.composer, s.main?.said, s.channel])})`)
      await close()
    })

    // deleted while Ben has no connection, over the relay
    await part('a part of 5', async () => {
      const one = await context('ann'), ann = await person(one, 'Ann', '/talk')
      await ann.click('#tkLive'); await ann.locator('.bkm-item', { hasText: 'Start live session' }).click(); await ann.waitForFunction(() => window.bento.live() === 'open')
      const invite = await ann.evaluate(() => { const c = window.bento.doc.collab; return c.on })
      pages.set('/live', await ann.evaluate(() => window.bento.serialize()))
      // Ben's sockets, which this row can cut and refuse
      const two = await browser.newContext({ viewport: { width: 1200, height: 800 } })
      await two.route((u) => u.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      let down = false; const socks = []
      await world.attach({ routeWebSocket: (re, h) => two.routeWebSocket(re, (ws) => { if (down) { ws.close(); return } socks.push(ws); return h(ws) }) }, 'ben')
      const ben = await person(two, 'Ben', '/live')
      await ben.waitForFunction(() => window.bento.live() === 'open'); await settled([ann, ben])
      await ben.click('#tkInput'); await type(ben, A)
      down = true; for (const w of socks) await w.close()
      await ben.waitForFunction(() => window.bento.live() !== 'open')
      await deleteChannel(ann)
      await type(ben, 'kl')
      const cut = await look(ben)
      down = false
      const back = await ben.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 20000 }).then(() => true, () => false)
      const same = await settled([ann, ben])
      await type(ben, 'mnopqrst'); await ben.keyboard.press('Enter')
      const s = await look(ben)
      ok(invite && !cut.main && cut.channel === 'general' && back && same && s.composer === A + B + '\n' && s.on === 'tkInput' && s.main?.said === DELETED + KEPT && !(await posted(ben)).length && !(await posted(ann)).length,
        `deleted while Ben had no connection: nothing changes until they are back, then the same (${J([cut.channel, back, same, s.composer, s.main?.said])})`)
      await one.close(); await two.close()
    })
  }

  ok(errors.length === 0, `no page error (${J(errors)})`)
  ok(world.log.other.length === 0 && outside.length === 0, `and nothing left this machine (${J([world.log.other, outside])})`)
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
