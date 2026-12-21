#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type @mentions, assignment and comment filters, in a real browser.
//   node scripts/test-type-mentions-browser.mjs   (after npm run build:single in type/)
//
// Drives the built single file the way a reviewer would: open a thread, type
// "@E" in the reply box, pick the name from the popover with the keyboard, send,
// see a chip; assign the thread, filter by "Assigned to me", undo once, save
// the file and open the saved copy. Geometry is measured, not read back: the
// popover must sit at the caret, not merely exist.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

const DOC = {
  format: 'bento/type', version: 1, docId: 'mentions-rig-doc', title: 'Mentions rig',
  page: { size: 'letter' }, footnotes: {}, revisions: [], signatures: {},
  body: [
    { id: 'b1', kind: 'para', text: 'Payment is due within 30 days of invoice, without set-off.',
      marks: [{ t: 'ins', from: 0, to: 7, by: 'Eve', at: '2026-12-01T10:00:00Z' }] },
    { id: 'b2', kind: 'para', text: 'This agreement is governed by the laws of Sweden.' },
  ],
  comments: {
    c1: { id: 'c1', block: 'b1', from: 22, to: 29, quote: '30 days',
      messages: [{ id: 'm1', author: 'Eve', at: '2026-12-01T10:00:00Z', text: 'Should this be 45 days, @Dana?' }] },
    c2: { id: 'c2', block: 'b2', from: 41, to: 47, quote: 'Sweden',
      messages: [{ id: 'm2', author: 'Bob', at: '2026-12-01T11:00:00Z', text: 'Fine as is.' }] },
  },
}

const browser = await chromium.launch({ headless: true })
const fail = async (p, label) => {
  try { await p.screenshot({ path: join(tmpdir(), `mentions-${label}.png`) }) } catch { /* ignore */ }
}
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true })
  const p = await ctx.newPage()
  await p.route(/^https?:/, (r) => r.abort())
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(SHELL)
  await p.evaluate(() => localStorage.setItem('bento-author', 'Dana'))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  // loadDoc keeps the LIVE comments (they are history-class: restorerules.ts),
  // so the body comes in through loadDoc and the threads through a commit,
  // the same path a comment written in this tab takes.
  await p.evaluate((d) => {
    const { comments, ...rest } = d
    window.bento.loadDoc(JSON.stringify(rest))
    window.bento.store.commit((doc) => { doc.comments = JSON.parse(JSON.stringify(comments)) })
  }, DOC)
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'page is visible (rAF not throttled)')

  // the Review tab holds the Comments section
  await p.click('.t-tabs button[data-tab="review"]').catch(() => {})
  const hasPanel = await p.waitForSelector('#commentsHost .t-cmt-item', { timeout: 4000 }).then(() => true, () => false)
  ok(hasPanel, 'the Comments panel lists the threads')
  if (!hasPanel) { await fail(p, 'nopanel'); throw new Error('no comments panel') }

  // ── a mention in a stored message is drawn as a chip, and "me" is marked
  const chip = await p.evaluate(() => {
    const c = document.querySelector('#commentsHost .t-mention')
    return c ? { text: c.textContent, me: c.classList.contains('me') } : null
  })
  ok(chip?.text === '@Dana' && chip.me, 'the stored "@Dana" draws as a chip, marked as me')
  ok(await p.evaluate(() => window.bento.doc.comments.c1.messages[0].text === 'Should this be 45 days, @Dana?'),
    'the stored message is still plain text')

  // ── filters: Mentions me shows c1 only
  const filterBtns = await p.evaluate(() => [...document.querySelectorAll('#commentsHost .t-cmt-filter')].map(b => b.dataset.filter))
  ok(['all', 'open', 'resolved', 'mine', 'mentions'].every(f => filterBtns.includes(f)), 'five filters, once you have a name')
  await p.click('#commentsHost .t-cmt-filter[data-filter="mentions"]')
  await p.waitForTimeout(150)
  ok(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('#commentsHost .t-cmt-item .quote')].map(q => q.textContent))) === '["30 days"]',
    '"Mentions me" lists only the thread that mentions me')
  await p.click('#commentsHost .t-cmt-filter[data-filter="all"]')
  await p.waitForTimeout(150)

  // ── open c1 and type a mention in the reply box
  await p.click('#commentsHost .t-cmt-item:has(.quote:text-is("30 days")) .what')
  const ta = await p.waitForSelector('#commentsHost .t-cmt-item.on textarea', { timeout: 3000 }).catch(() => null)
  ok(!!ta, 'opening the thread shows the reply box')
  if (!ta) { await fail(p, 'noreply'); throw new Error('no reply box') }
  await ta.click()
  await p.keyboard.type('Over to @E')
  const pop = await p.waitForSelector('.t-mention-pop', { timeout: 2000 }).catch(() => null)
  ok(!!pop, 'typing "@E" opens the mention popover')
  const geo = await p.evaluate(() => {
    const t = document.querySelector('#commentsHost .t-cmt-item.on textarea').getBoundingClientRect()
    const q = document.querySelector('.t-mention-pop').getBoundingClientRect()
    const opts = [...document.querySelectorAll('.t-mention-pop .t-mention-opt')].map(o => o.textContent)
    return { t: { l: t.left, r: t.right, top: t.top, b: t.bottom }, q: { l: q.left, top: q.top }, opts }
  })
  ok(geo.opts[0] === 'Eve', `the popover suggests Eve first (${geo.opts.join(', ')})`)
  ok(geo.q.l >= geo.t.l - 2 && geo.q.l <= geo.t.r && geo.q.top >= geo.t.top && geo.q.top <= geo.t.b + 40,
    `the popover sits at the caret, inside the box's span (pop ${Math.round(geo.q.l)},${Math.round(geo.q.top)}; box ${Math.round(geo.t.l)}–${Math.round(geo.t.r)}, ${Math.round(geo.t.top)}–${Math.round(geo.t.b)})`)
  await p.keyboard.press('Enter')
  ok(await p.evaluate(() => document.querySelector('#commentsHost .t-cmt-item.on textarea').value) === 'Over to @Eve ',
    'Enter picks the name, replaces "@E", adds a space, and does not send')
  ok(!(await p.$('.t-mention-pop')), 'the popover closes')

  // Escape keeps what was typed
  await p.keyboard.type('and @')
  await p.waitForSelector('.t-mention-pop', { timeout: 2000 }).catch(() => null)
  await p.keyboard.press('Escape')
  ok(!(await p.$('.t-mention-pop')) && (await p.evaluate(() => document.querySelector('#commentsHost .t-cmt-item.on textarea').value)) === 'Over to @Eve and @',
    'Esc closes the popover and keeps the text')
  await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace')

  // IME: no popover while composing, one after it commits
  await p.evaluate(() => {
    const t = document.querySelector('#commentsHost .t-cmt-item.on textarea')
    t.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    t.value += ' @E'
    t.setSelectionRange(t.value.length, t.value.length)
    t.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
  })
  ok(!(await p.$('.t-mention-pop')), 'no popover while an IME composition is open')
  await p.evaluate(() => {
    const t = document.querySelector('#commentsHost .t-cmt-item.on textarea')
    t.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '@E' }))
  })
  ok(!!(await p.$('.t-mention-pop')), 'the popover appears once the composition ends')
  await p.keyboard.press('Escape')
  await p.evaluate(() => {
    const t = document.querySelector('#commentsHost .t-cmt-item.on textarea')
    t.value = 'Over to @Eve'
  })

  // send it
  const depth0 = await p.evaluate(() => window.bento.doc.comments.c1.messages.length)
  await p.click('#commentsHost .t-cmt-item.on .acts button:text-is("Reply")')
  await p.waitForTimeout(250)
  const sent = await p.evaluate(() => {
    const th = window.bento.doc.comments.c1
    const chips = [...document.querySelectorAll('#commentsHost .t-cmt-item.on .reply .t-mention')].map(c => c.textContent)
    return { n: th.messages.length, text: th.messages.at(-1).text, chips }
  })
  ok(sent.n === depth0 + 1 && sent.text === 'Over to @Eve', 'the reply is saved as plain text')
  ok(sent.chips.includes('@Eve'), 'and drawn with an @Eve chip')

  // ── assign
  await p.click('#commentsHost .t-cmt-item.on .t-cmt-assignbtn:text-is("Assign…")')
  const input = await p.waitForSelector('.t-assign-pop input', { timeout: 2000 }).catch(() => null)
  ok(!!input, 'Assign… opens the picker')
  ok(await p.evaluate(() => /anyone can type any name/.test(document.querySelector('.t-assign-pop').textContent)),
    'the picker says names are self-asserted')
  await p.keyboard.type('da')
  ok((await p.evaluate(() => document.querySelector('.t-assign-pop .t-mention-opt.on')?.textContent)) === 'Dana', 'typing filters to Dana')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(250)
  ok(await p.evaluate(() => window.bento.doc.comments.c1.assignee) === 'Dana', 'the thread is assigned to Dana')
  ok(await p.evaluate(() => {
    const c = document.querySelector('#commentsHost .t-cmt-item.on .t-cmt-assignee')
    return !!c && c.classList.contains('me') && c.getBoundingClientRect().height > 0
  }), 'the card shows the assignee chip, marked as me')
  await p.click('#commentsHost .t-cmt-filter[data-filter="mine"]')
  await p.waitForTimeout(150)
  ok(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('#commentsHost .t-cmt-item .quote')].map(q => q.textContent))) === '["30 days"]',
    '"Assigned to me" lists the assigned thread only')
  await p.click('#commentsHost .t-cmt-filter[data-filter="resolved"]')
  await p.waitForTimeout(150)
  ok(await p.evaluate(() => /No comments match/.test(document.querySelector('#commentsHost').textContent)), 'an empty filter says so')
  await p.click('#commentsHost .t-cmt-filter[data-filter="all"]')
  await p.waitForTimeout(150)

  // one undo takes the assignment back, and only it
  await p.dispatchEvent('#undo', 'mousedown')
  await p.waitForTimeout(200)
  const undone = await p.evaluate(() => ({ a: window.bento.doc.comments.c1.assignee, n: window.bento.doc.comments.c1.messages.length }))
  ok(undone.a === undefined && undone.n === sent.n, 'one ⌘Z removes the assignment and keeps the reply')
  await p.evaluate(() => document.querySelector('#redo')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => window.bento.doc.comments.c1.assignee) === 'Dana', 'redo puts it back')

  // previous / next walk the listed threads
  await p.click('#commentsHost .t-cmt-step[aria-label="Next comment"]')
  await p.waitForTimeout(150)
  const sel1 = await p.evaluate(() => document.querySelector('#commentsHost .t-cmt-item.on .quote')?.textContent)
  await p.click('#commentsHost .t-cmt-step[aria-label="Next comment"]')
  await p.waitForTimeout(150)
  const sel2 = await p.evaluate(() => document.querySelector('#commentsHost .t-cmt-item.on .quote')?.textContent)
  ok(sel1 && sel2 && sel1 !== sel2, `next walks from one thread to the other (${sel1} → ${sel2})`)

  // nothing of this UI in the saved document or the print
  const traces = await p.evaluate(() => {
    const s = window.bento.serialize(), h = window.bento.printHtml()
    return /t-mention|t-cmt-assignee|t-cmt-filter/.test(s + h) || /Assigned to Dana/.test(h)
  })
  ok(!traces, 'no chip, filter or assignee markup in the saved JSON or the print')

  // ── save the file and open the saved copy
  const dir = mkdtempSync(join(tmpdir(), 'mentions-'))
  const dl = p.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await p.evaluate(() => window.bento.save(false))
  const download = await dl
  let reopened = null
  if (download) {
    const path = join(dir, 'saved.bento.html')
    await download.saveAs(path)
    const q = await ctx.newPage()
    await q.route(/^https?:/, (r) => r.abort())
    await q.goto(pathToFileURL(path).href)
    await q.waitForFunction(() => window.bento?.doc, null, { timeout: 8000 }).catch(() => {})
    reopened = await q.evaluate(() => window.bento?.doc?.comments?.c1?.assignee)
    await q.close()
  } else {
    // a browser without a download path: the serialized document is what a save writes
    const json = await p.evaluate(() => window.bento.serialize())
    writeFileSync(join(dir, 'doc.json'), json)
    reopened = JSON.parse(json).comments.c1.assignee
  }
  ok(reopened === 'Dana', 'the saved file keeps the assignee')

  // ── the name list is computed once per repaint, not once per message
  {
    const r = await p.evaluate(async () => {
      const doc = window.bento.doc
      const b = doc.body[0]
      const many = {}
      for (let i = 0; i < 200; i++) {
        many['t' + i] = { id: 't' + i, block: b.id, from: 0, to: 7, quote: b.text.slice(0, 7),
          messages: [0, 1, 2].map(k => ({ id: `t${i}m${k}`, author: `Person ${i % 40}`, at: '2026-12-01T10:00:00Z', text: `ping @Person ${(i + k) % 40} and @Dana` })) }
      }
      window.bento.store.commit(d => { d.comments = { ...d.comments, ...many } })
      await new Promise(res => setTimeout(res, 400))
      const before = window.bento.mentions.stats().knownNamesCalls
      const t0 = performance.now()
      // five edits, each followed by the debounced repaint of every card
      for (let k = 0; k < 5; k++) {
        window.bento.store.commit(d => { d.body[1].text += ' x' })
        await new Promise(res => setTimeout(res, 150))
      }
      const calls = window.bento.mentions.stats().knownNamesCalls - before
      const chips = document.querySelectorAll('#commentsHost .t-mention').length
      return { calls, ms: performance.now() - t0 - 5 * 150, chips }
    })
    ok(r.chips > 100, `200 threads × 3 messages render their chips (${r.chips})`)
    ok(r.calls <= 5, `the name list is recomputed at most once per commit (${r.calls} for 5 commits)`)
    ok(r.ms < 2500, `five repaints of 600 messages stay quick (${Math.round(r.ms)} ms over the waits)`)
  }

  // ── a hostile name is characters
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    d.comments.c2.messages[0].author = '<img src=x onerror="window.__pwned=1">'
    d.comments.c2.messages[0].text = 'hi @<img src=x onerror="window.__pwned=1">'
    d.comments.c2.assignee = '<b onmouseover=alert(1)>x</b>'
    window.bento.store.commit((doc) => { doc.comments = d.comments })
  })
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => !window.__pwned && !document.querySelector('#commentsHost img, .t-cmt-layer img, #commentsHost b')),
    'names from the file are drawn as text, never markup')

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await ctx.close()
} catch (e) {
  failures++
  console.log(`  FAIL  ${e?.message || e}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
