#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type's inline comment composer, in a real browser.
//   node scripts/test-type-composer-browser.mjs   (after npm run build:single in type/)
//
// A new comment used to be written in window.prompt(). This drives the built
// single file the way an author would and pins what replaced it:
//   · ⌘⇧M and the toolbar button open a card in the margin BESIDE the selected
//     words (measured: its top against the selection's), and prompt() is never
//     called — it is stubbed to throw;
//   · nothing is written until Comment: Esc and Cancel leave the document AND
//     the undo stack unchanged, and an empty card cannot post;
//   · the @-autocomplete works in the card, IME composition is not mistaken
//     for a command, ⌘↩ posts ONE thread with the right anchor, one ⌘Z removes it;
//   · view-only: the entry point refuses, and a copy that turns view-only while
//     the card is open refuses at POST time, keeping the words typed;
//   · at 390px the card is a sheet inside the viewport;
//   · nothing of it reaches serialize() or printHtml().

import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const DOC = {
  format: 'bento/type', version: 1, docId: 'composer-rig-doc', title: 'Composer rig',
  page: { size: 'letter' }, footnotes: {}, revisions: [], signatures: {},
  body: [
    { id: 'b1', kind: 'para', text: 'Payment is due within 30 days of invoice, without set-off.',
      marks: [{ t: 'ins', from: 0, to: 7, by: 'Eve', at: '2026-12-01T10:00:00Z' }] },
    { id: 'b2', kind: 'para', text: 'This agreement is governed by the laws of Sweden.' },
  ],
}

async function boot (browser, viewport, opts = {}) {
  const ctx = await browser.newContext({ viewport, ...(opts.mobile ? { isMobile: true, hasTouch: true } : {}) })
  const p = await ctx.newPage()
  await p.route(/^https?:/, (r) => r.abort())
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.addInitScript(() => {
    window.__prompts = 0
    window.prompt = () => { window.__prompts++; throw new Error('window.prompt must not be called') }
  })
  await p.goto(SHELL)
  if (opts.author !== false) await p.evaluate(() => localStorage.setItem('bento-author', 'Dana'))
  else await p.evaluate(() => localStorage.removeItem('bento-author'))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  await p.evaluate((d) => { window.bento.loadDoc(JSON.stringify(d)) }, DOC)
  await p.waitForFunction(() => document.querySelector('#paper [data-id="b1"]'))
  return { p, ctx, errors }
}

/** Select [from, to) of a block through the editor's own caret API; return its first rect. */
async function select (p, id, from, to) {
  return p.evaluate(({ id, from, to }) => {
    const ed = window.bento.editor
    ed.host.focus()
    ed.setCaret({ id, at: from, to })
    const r = getSelection().getRangeAt(0).getClientRects()[0]
    return r ? { top: r.top, left: r.left } : null
  }, { id, from, to })
}

const state = (p) => p.evaluate(() => ({
  threads: Object.values(window.bento.doc.comments ?? {}),
  depth: window.bento.store.undoDepth,
  open: !!document.querySelector('.t-cmt-composer'),
  prompts: window.__prompts,
}))

const browser = await chromium.launch({ headless: true })
const shot = async (p, label) => { try { await p.screenshot({ path: join(tmpdir(), `composer-${label}.png`) }) } catch { /* ignore */ } }
try {
  // ─────────────────────────────────────────────── desktop
  const { p, errors } = await boot(browser, { width: 1600, height: 1000 })
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'page is visible (rAF not throttled)')

  // ⌘⇧M opens the card beside the selection
  const sel = await select(p, 'b1', 22, 29)
  const before = await state(p)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  const opened = await p.waitForSelector('.t-cmt-composer', { timeout: 3000 }).then(() => true, () => false)
  ok(opened, '⌘⇧M opens the inline composer')
  if (!opened) { await shot(p, 'noopen'); throw new Error('composer did not open') }
  const geo = await p.evaluate(() => {
    const c = document.querySelector('.t-cmt-composer').getBoundingClientRect()
    const paper = document.getElementById('paper').getBoundingClientRect()
    const hl = document.querySelector('.t-cmt-pending')?.getBoundingClientRect()
    return { top: c.top, left: c.left, paperRight: paper.right, hl: hl ? { top: hl.top, w: hl.width } : null,
      focused: document.activeElement?.tagName, inCard: !!document.activeElement?.closest('.t-cmt-composer') }
  })
  ok(Math.abs(geo.top - sel.top) <= 40, `the card's top is beside the selection (card ${geo.top.toFixed(0)}, selection ${sel.top.toFixed(0)})`)
  ok(geo.left >= geo.paperRight - 1, 'the card sits in the margin column, right of the page')
  ok(geo.hl && Math.abs(geo.hl.top - sel.top) <= 3 && geo.hl.w > 10, 'the selected words stay highlighted while composing')
  ok(geo.focused === 'TEXTAREA' && geo.inCard, 'focus is in the card\'s text box')
  ok((await state(p)).prompts === 0, 'window.prompt was never called')
  ok(await p.evaluate(() => document.querySelector('.t-cmt-composer button.primary').disabled), 'an empty comment cannot be posted (Comment is disabled)')
  await p.keyboard.press(`${MOD}+Enter`)
  ok((await state(p)).threads.length === 0 && (await state(p)).open, '⌘↩ on an empty card posts nothing and keeps the card')

  // Esc on a fresh card: nothing written, nothing on the undo stack
  await p.keyboard.press('Escape')
  let s = await state(p)
  ok(!s.open, 'Esc closes the card')
  ok(s.threads.length === before.threads.length && s.depth === before.depth, 'Esc leaves the document and the undo stack unchanged')

  // the toolbar button opens it too; Cancel also writes nothing
  await select(p, 'b1', 22, 29)
  await p.locator('#tool-comment').dispatchEvent('mousedown')
  ok(await p.waitForSelector('.t-cmt-composer', { timeout: 2000 }).then(() => true, () => false), 'the toolbar Comment button opens the composer')
  await p.click('.t-cmt-composer .btns button:not(.primary)')
  s = await state(p)
  ok(!s.open && s.threads.length === 0 && s.depth === before.depth, 'Cancel writes nothing and adds no undo step')

  // write one: @-autocomplete, IME composition, ⌘↩
  await select(p, 'b1', 22, 29)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  await p.waitForSelector('.t-cmt-composer textarea:focus')
  await p.keyboard.type('Agreed, @Ev')
  const pop = await p.waitForSelector('.t-mention-pop .t-mention-opt', { timeout: 2000 }).then(() => true, () => false)
  ok(pop, 'typing "@Ev" in the card opens the mention list')
  await p.keyboard.press('Enter')
  const afterPick = await p.evaluate(() => ({ v: document.querySelector('.t-cmt-composer textarea')?.value, open: !!document.querySelector('.t-cmt-composer') }))
  ok(afterPick.open && /@Eve /.test(afterPick.v ?? ''), 'Enter picks the name into the card and does not post')
  // IME: a composition, with an Enter inside it, must neither post nor close
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  await p.evaluate(() => {
    const ta = document.querySelector('.t-cmt-composer textarea')
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, ctrlKey: true, isComposing: true, keyCode: 229, bubbles: true }))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, keyCode: 229, bubbles: true }))
  })
  await cdp.send('Input.insertText', { text: '日本' })
  s = await state(p)
  ok(s.open && s.threads.length === 0, 'an Enter or Esc during IME composition neither posts nor closes')
  ok(/日本/.test(await p.evaluate(() => document.querySelector('.t-cmt-composer textarea').value)), 'the composed text lands in the card')
  await p.keyboard.press(`${MOD}+Enter`)
  s = await state(p)
  const th = s.threads[0]
  ok(!s.open && s.threads.length === 1, '⌘↩ posts one thread and closes the card')
  ok(th && th.block === 'b1' && th.from === 22 && th.to === 29 && th.quote === '30 days', 'the thread is anchored to the selected words')
  ok(th && th.messages.length === 1 && th.messages[0].author === 'Dana' && /^Agreed, @Eve /.test(th.messages[0].text) && /日本/.test(th.messages[0].text),
    'its first message is what was typed, by the author')
  ok(s.depth === before.depth + 1, 'posting is exactly one undo step')
  ok(await p.evaluate(() => !!document.querySelector('.t-cmt-layer:not(.t-cmt-compose-host) .t-cmt-card .t-mention')),
    'the posted comment shows in the margin, its mention as a chip')
  await p.evaluate(() => window.bento.store.undo())
  s = await state(p)
  ok(s.threads.length === 0 && s.depth === before.depth, 'one undo removes the comment')
  const ser = await p.evaluate(() => window.bento.serialize() + window.bento.printHtml())
  ok(!/t-cmt-composer|t-cmt-compose-host|t-cmt-pending/.test(ser), 'nothing of the composer reaches serialize() or printHtml()')

  // the anchor follows edits made while the card is open (a peer's or the author's)
  await select(p, 'b1', 22, 29)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  await p.waitForSelector('.t-cmt-composer textarea:focus')
  await p.keyboard.type('Moved note')
  // the way a remote edit arrives: the store changes, then the editor re-renders
  await p.evaluate(() => { window.bento.store.commit((d) => { const b = d.body.find((x) => x.id === 'b1'); b.text = 'NEW ' + b.text }); window.bento.editor.render() })
  await p.waitForTimeout(120)
  const hlFollows = await p.evaluate(() => {
    const hl = document.querySelector('.t-cmt-pending')?.getBoundingClientRect()
    const ed = window.bento.editor
    const blk = document.querySelector('#paper [data-id="b1"]')
    // where "30 days" is now drawn
    const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT); let n, r = null
    while ((n = w.nextNode())) { const i = n.data.indexOf('30 days'); if (i >= 0) { const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + 7); r = rg.getBoundingClientRect(); break } }
    void ed
    return hl && r ? Math.abs(hl.left - r.left) < 2 && Math.abs(hl.top - r.top) < 3 : false
  })
  ok(hlFollows, 'an insertion earlier in the paragraph moves the pending highlight with the words')
  await p.keyboard.press(`${MOD}+Enter`)
  s = await state(p)
  const moved = s.threads.find((x) => x.messages[0].text === 'Moved note')
  ok(!!moved && moved.quote === '30 days' && moved.from === 26 && moved.to === 33, 'posting after it lands on the same words, shifted (26–33)')
  const focus = await p.evaluate(() => ({ inPaper: document.activeElement === window.bento.editor.host, caret: window.bento.editor.caret() }))
  ok(focus.inPaper && focus.caret?.id === 'b1' && focus.caret.at === 33, 'after posting, focus and the caret are back in the text, after the commented words')
  await p.evaluate(() => { window.bento.store.undo(); window.bento.store.undo(); window.bento.editor.render() })
  // the anchored words themselves change: refused, words kept
  await select(p, 'b2', 41, 47)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  await p.waitForSelector('.t-cmt-composer textarea:focus')
  await p.keyboard.type('About Sweden')
  await p.evaluate(() => { window.bento.store.commit((d) => { const b = d.body.find((x) => x.id === 'b2'); b.text = b.text.replace('Sweden', 'Norway') }); window.bento.editor.render() })
  await p.waitForTimeout(120)
  await p.click('.t-cmt-composer button.primary')
  s = await state(p)
  ok(s.threads.length === 0 && s.open, 'editing the commented words while the card is open refuses the post')
  ok(/About Sweden/.test(await p.evaluate(() => document.querySelector('.t-cmt-composer textarea')?.value ?? '')), 'and keeps what was typed')
  await p.click('.t-cmt-composer .btns button:not(.primary)')
  await p.evaluate(() => { window.bento.store.undo(); window.bento.editor.render() })
  ok(await p.evaluate(() => window.bento.doc.body.find((x) => x.id === 'b2').text.endsWith('Sweden.') && window.bento.doc.body.find((x) => x.id === 'b1').text.startsWith('Payment')),
    '(the rig\'s edits are undone)')

  // a click elsewhere: closes an empty card, keeps one with words in it
  await select(p, 'b2', 41, 47)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  await p.waitForSelector('.t-cmt-composer textarea:focus')
  await p.keyboard.type('Half a thought')
  await p.mouse.click(5, 500)
  ok((await state(p)).open, 'a stray click keeps a card that has words in it')
  await p.click('.t-cmt-composer .btns button:not(.primary)')

  // turning view-only while the card is open: refused at post time, words kept
  await select(p, 'b2', 41, 47)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  await p.waitForSelector('.t-cmt-composer textarea:focus')
  await p.keyboard.type('Late note')
  await p.evaluate(() => window.bento.store.commit((d) => { d.collab = { room: 'wss://example.invalid/r', key: 'k', role: 'reader' } }))
  ok(await p.evaluate(() => window.bento.store.locked), '(the copy is now view-only)')
  await p.click('.t-cmt-composer button.primary')
  s = await state(p)
  ok(s.threads.length === 0, 'a copy that turned view-only refuses the post at post time')
  ok(!s.open || /Late note/.test(await p.evaluate(() => document.querySelector('.t-cmt-composer textarea')?.value ?? '')),
    'and nothing is silently written')
  // and the entry point itself refuses on a view-only copy
  await select(p, 'b1', 22, 29)
  await p.keyboard.press(`${MOD}+Shift+KeyM`)
  await p.waitForTimeout(150)
  ok(!(await state(p)).open, 'on a view-only copy ⌘⇧M opens no composer')
  ok((await state(p)).prompts === 0, 'and still no window.prompt')
  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
  await p.context().close()

  // ─────────────────────────────────────────────── no name yet: a REPLY asks inline too
  const r = await boot(browser, { width: 1600, height: 1000 }, { author: false })
  await r.p.evaluate(() => window.bento.store.commit((d) => {
    d.comments = { c1: { id: 'c1', block: 'b1', from: 22, to: 29, quote: '30 days',
      messages: [{ id: 'm1', author: 'Eve', at: '2026-12-01T10:00:00Z', text: 'Should this be 45 days?' }] } }
  }))
  const card = await r.p.waitForSelector('.t-cmt-layer:not(.t-cmt-compose-host) .t-cmt-card[data-thread="c1"]', { timeout: 3000 }).catch(() => null)
  ok(!!card, '(the thread shows in the margin)')
  if (card) {
    await r.p.waitForTimeout(200)   // the margin repaints after the commit
    await r.p.locator('.t-cmt-layer:not(.t-cmt-compose-host) .t-cmt-card[data-thread="c1"] .what').click()
    const field = await r.p.waitForSelector('.t-cmt-card[data-thread="c1"] .acts .t-cmt-name', { timeout: 2000 }).then(() => true, () => false)
    ok(field, 'with no name set, an open thread\'s reply box shows an inline name field')
    await r.p.click('.t-cmt-card[data-thread="c1"] .acts .t-cmt-name')
    ok(await r.p.evaluate(() => !!document.querySelector('.t-cmt-card[data-thread="c1"].on')), 'clicking into the name field keeps the thread open')
    await r.p.keyboard.type('Rui')
    await r.p.click('.t-cmt-card[data-thread="c1"] .acts textarea')
    await r.p.keyboard.type('45 is fine')
    await r.p.click('.t-cmt-card[data-thread="c1"] .acts .btns button:first-child')
    const rep = await r.p.evaluate(() => ({ m: window.bento.doc.comments.c1.messages, me: localStorage.getItem('bento-author'), prompts: window.__prompts }))
    ok(rep.m.length === 2 && rep.m[1].author === 'Rui' && rep.m[1].text === '45 is fine', 'posting the reply works, signed with the typed name')
    ok(rep.me === 'Rui', 'and the name is remembered')
    ok(rep.prompts === 0, 'replying with no name set never calls window.prompt')
    ok(await r.p.evaluate(() => !document.querySelector('.t-cmt-card[data-thread="c1"] .acts .t-cmt-name')),
      'once a name is known, the reply box no longer asks')
  }
  ok(r.errors.length === 0, `no page errors on the reply path (${r.errors.join(' | ')})`)
  await r.p.context().close()

  // ─────────────────────────────────────────────── no name yet: asked in the card
  const n = await boot(browser, { width: 1600, height: 1000 }, { author: false })
  await select(n.p, 'b1', 22, 29)
  await n.p.keyboard.press(`${MOD}+Shift+KeyM`)
  ok(await n.p.waitForSelector('.t-cmt-composer .t-cmt-name:focus', { timeout: 2000 }).then(() => true, () => false),
    'with no name set, the card asks for one (focused) instead of a prompt()')
  await n.p.keyboard.type('Rui')
  await n.p.click('.t-cmt-composer textarea')
  await n.p.keyboard.type('Looks fine')
  await n.p.keyboard.press(`${MOD}+Enter`)
  const named = await n.p.evaluate(() => ({ t: Object.values(window.bento.doc.comments ?? {})[0], me: localStorage.getItem('bento-author'), prompts: window.__prompts }))
  ok(named.t?.messages[0].author === 'Rui' && named.me === 'Rui' && named.prompts === 0, 'the comment is signed with that name, which is remembered')
  await n.p.context().close()

  // ─────────────────────────────────────────────── phone: a sheet
  const m = await boot(browser, { width: 390, height: 844 }, { mobile: true })
  await select(m.p, 'b1', 22, 29)
  await m.p.evaluate(() => document.getElementById('tool-comment')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })) ||
    window.bento.editor.host.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true, shiftKey: true, bubbles: true })))
  if (!(await m.p.$('.t-cmt-composer'))) await m.p.keyboard.press(`${MOD}+Shift+KeyM`)
  const sheet = await m.p.waitForSelector('.t-cmt-composer.sheet', { timeout: 2000 }).then(() => true, () => false)
  ok(sheet, 'at 390px the composer is a sheet')
  const sg = await m.p.evaluate(() => {
    const r = document.querySelector('.t-cmt-composer').getBoundingClientRect()
    const b = [...document.querySelectorAll('.t-cmt-composer .btns button')].map((x) => x.getBoundingClientRect().height)
    return { left: r.left, right: r.right, bottom: r.bottom, top: r.top, w: innerWidth, h: innerHeight, minBtn: Math.min(...b) }
  })
  ok(sg.left >= 0 && sg.right <= sg.w + 0.5 && sg.bottom <= sg.h + 0.5 && sg.top > 0, `the sheet lies inside the viewport (${JSON.stringify(sg)})`)
  ok(Math.abs(sg.bottom - sg.h) <= 1, 'pinned to the bottom of the screen')
  ok(sg.minBtn >= 44, 'its buttons are at least 44px tall')
  await shot(m.p, 'sheet')
  await m.p.context().close()
} catch (e) {
  failures++
  console.log(`  FAIL  ${e.message}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
