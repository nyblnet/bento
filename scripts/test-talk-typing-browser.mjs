#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: writing while other people change the talk, in the built file.
//
//   cd talk && npm run build:single
//   PLAYWRIGHT_MODULE=… node scripts/test-talk-typing-browser.mjs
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

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const J = JSON.stringify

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
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const world = relayWorld()
const errors = [], outside = []

const context = async (tag = 'one') => {
  const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
  await c.route((u) => u.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
  await world.attach(c, tag)
  return c
}
const person = async (c, name, path) => {
  const p = await c.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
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

const DIGEST = () => { const d = window.bento.doc; return JSON.stringify([d.title, d.reacts, d.pins, d.channels.map((c) => [c.id, c.name, c.topic, c.archived, c.messages.map((m) => [m.id, m.text, m.edited])])]) }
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
  {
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
  for (const name of ['the composer', 'the box a message is edited in', 'a thread', 'the box a reply is edited in, in its thread', 'the talk’s title']) {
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
  for (const [name, box, open, on] of [['a channel', '#tkScroll', async () => {}, null], ['a channel, among replies that quote what is edited', '#tkScroll', async () => {}, 'r6'], ['a thread', '#tkThreadScroll', thread, null]]) {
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
  {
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

  ok(errors.length === 0, `no page error (${J(errors)})`)
  ok(world.log.other.length === 0 && outside.length === 0, `and nothing left this machine (${J([world.log.other, outside])})`)
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
