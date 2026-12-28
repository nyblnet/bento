#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type "Start from a template…" in a real browser, against the built shell.
//   node scripts/test-type-templates-browser.mjs     (after npm run build:single in type/)
//
// The node rig (test-type-templates.ts) proves each template is a valid, new,
// dormant document. This proves the gallery does what it says in the app:
//
//   1. it opens from the ⋯ menu as a dialog, one card per template, each with
//      a miniature page that is really drawn (measured, not read back);
//   2. arrow keys move between cards and Escape leaves everything as it was;
//   3. choosing a template opens it with a NEW identity every time — a new
//      docId, no collab — and it paginates, typesets its maths and citations,
//      and serializes back to the same body;
//   4. replacing a document with words in it asks first, and Cancel keeps it;
//   5. UNDO DOES NOT CROSS a template. Opening one is a new document, not an
//      edit: an undo step reaching back used to revive the old text under the
//      template's docId, without its signatures, revisions or room — a detached
//      copy autosave filed under the wrong id. ⌘Z and the Undo button after
//      choosing a template change neither identity nor content.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const SHOT = process.env.SHOT_DIR

const IDS = ['blank', 'letter', 'memo', 'nda', 'services', 'resume', 'report', 'paper', 'notes', 'invoice']

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  // every row below opens the File menu; without it, say so rather than time out
  if (!(await p.locator('#fileMenu').count())) { ok(false, 'the bar has a File menu'); process.exit(1) }
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF runs)')

  const openGallery = async () => {
    await p.click('#mark')
    await p.locator('#fileMenu button', { hasText: 'Start from a template' }).click()
    await p.waitForSelector('.t-tpl-dlg')
  }

  // ── 1. the gallery
  const sampleDocId = await p.evaluate(() => window.bento.doc.docId)
  const sampleText = await p.evaluate(() => window.bento.doc.body.map((b) => b.text).join(' '))
  await openGallery()
  const g = await p.evaluate(() => {
    const dlg = document.querySelector('.t-tpl-dlg')
    const cards = [...dlg.querySelectorAll('.t-tpl-card')]
    return {
      role: dlg.getAttribute('role'), modal: dlg.getAttribute('aria-modal'),
      labelled: !!document.getElementById(dlg.getAttribute('aria-labelledby') ?? '')?.textContent,
      ids: cards.map((c) => c.dataset.template),
      focusedFirst: document.activeElement === cards[0],
      pages: cards.map((c) => {
        const page = c.querySelector('.t-tpl-page'), r = page.getBoundingClientRect()
        // is the miniature really drawn INSIDE the card's page? the first text
        // line's box must sit within the page box and be scaled down
        const first = page.querySelector('.t-tpl-sheet > *')?.getBoundingClientRect()
        return { w: r.width, h: r.height, hidden: page.getAttribute('aria-hidden'),
                 inside: !!first && first.left >= r.left - 1 && first.top >= r.top - 1 && first.right <= r.right + 1 && first.height > 0 && first.height < 20 }
      }),
    }
  })
  ok(g.role === 'dialog' && g.modal === 'true' && g.labelled, 'the gallery is a labelled modal dialog')
  ok(JSON.stringify(g.ids) === JSON.stringify(IDS), `one card per template, in order (${g.ids.join(', ')})`)
  ok(g.focusedFirst, 'focus starts on the first card')
  ok(g.pages.every((x) => x.w > 100 && Math.abs(x.h / x.w - 1056 / 816) < 0.03), 'every miniature has the page\'s proportions')
  ok(g.pages.every((x) => x.inside), 'every miniature draws its text inside the page, scaled down')
  ok(g.pages.every((x) => x.hidden === 'true'), 'miniatures are hidden from assistive technology (the card is labelled)')
  if (SHOT) await p.screenshot({ path: `${SHOT}/templates-gallery.png` })

  // ── 2. keys
  await p.keyboard.press('ArrowRight')
  ok(await p.evaluate(() => document.activeElement?.dataset?.template === 'letter'), '→ moves to the next card')
  await p.keyboard.press('ArrowDown')
  const down = await p.evaluate(() => document.activeElement?.dataset?.template)
  ok(down && down !== 'letter' && IDS.indexOf(down) > 1, `↓ moves down a row (to ${down})`)
  await p.keyboard.press('End')
  ok(await p.evaluate(() => document.activeElement?.dataset?.template === 'invoice'), 'End reaches the last card')
  await p.keyboard.press('Tab')
  ok(await p.evaluate(() => document.activeElement?.textContent === 'Cancel'), 'Tab goes to Cancel')
  await p.keyboard.press('Tab')
  ok(await p.evaluate(() => !!document.activeElement?.closest('.t-tpl-dlg')), 'and Tab stays inside the dialog')
  await p.keyboard.press('Escape')
  ok(await p.evaluate(() => !document.querySelector('.t-tpl-dlg')), 'Escape closes the gallery')
  ok(await p.evaluate((id) => window.bento.doc.docId === id, sampleDocId), 'and leaves the document as it was')

  // ── 3. every template, in turn
  const seen = new Set([sampleDocId])
  const rooms = new Set([await p.evaluate(() => window.bento.doc.collab?.room)].filter(Boolean))
  for (const id of IDS) {
    await openGallery()
    const hadWords = await p.evaluate(() => window.bento.doc.body.some((b) => b.text.trim()))
    await p.click(`.t-tpl-card[data-template="${id}"]`)
    await p.waitForFunction(() => !document.querySelector('.t-tpl-dlg'))
    // a document with words in it is replaced only once confirmed; the blank
    // template's empty page is replaced without a question
    const asked = await p.evaluate(() => !!document.querySelector('.t-tpl-confirm'))
    ok(asked === hadWords, `${id}: ${hadWords ? 'asked first, over a document with words' : 'no question over an empty document'}`)
    if (asked) await p.click('.t-tpl-confirm .t-cite-go')
    await p.waitForFunction(() => !document.querySelector('.t-tpl-confirm'))
    await p.waitForTimeout(260)   // the paginate debounce
    const r = await p.evaluate(() => {
      const d = window.bento.doc
      const m = window.bento.paginate()
      const saved = JSON.parse(window.bento.serialize())
      return {
        docId: d.docId, room: d.collab?.room ?? null,
        online: window.bento.sync?.online?.() ?? 'off', transports: window.bento.sync?.transports?.() ?? [], pages: m.pages.length, words: d.body.length,
        title: d.title, bodySame: JSON.stringify(saved.body) === JSON.stringify(d.body),
        rendered: document.querySelectorAll('#paper [data-id]').length, blocks: d.body.length,
        math: document.querySelectorAll('#paper [data-kind=math]').length,
        cites: [...document.querySelectorAll('#paper .t-cite')].map((c) => c.textContent),
        status: document.getElementById('status')?.textContent ?? '',
      }
    })
    ok(!seen.has(r.docId), `${id}: a new docId`)
    seen.add(r.docId)
    // The template arrives with NO collab; the session mints fresh, dormant
    // credentials for any new document (kernel session.attach). What matters:
    // a room no earlier document had, and nothing connected to a relay.
    ok(!r.room || !rooms.has(r.room), `${id}: a fresh room, never an earlier document's`)
    if (r.room) rooms.add(r.room)
    ok(r.online === 'off' && !r.transports.includes('online'), `${id}: not connected to any relay — dormant (${r.transports.join(',')})`)
    ok(r.pages >= 1 && r.rendered >= r.blocks * 0.9, `${id}: paginated into ${r.pages} page(s), ${r.rendered} of ${r.blocks} blocks on the paper`)
    ok(r.bodySame, `${id}: serializes back to the same body`)
    ok(!/repaired/.test(r.status), `${id}: opened without repairs`)
    if (id === 'paper') {
      ok(r.math >= 1, 'paper: its display equation is typeset')
      ok(r.cites.length >= 3 && r.cites.every((c) => /^\[\d\]$/.test(c)), `paper: citations resolve to numbers (${r.cites.join(' ')})`)
    }
    if (id === 'services') ok(await p.evaluate(() => !!document.querySelector('#paper table')), 'services: the payment table renders as a table')
  }

  // ── 4. a document with words in it is replaced only after a confirmation
  await p.evaluate(() => window.bento.loadDoc(JSON.stringify({ ...window.bento.doc, body: [{ id: 'mine', kind: 'para', text: 'My own words, not a template.' }] })))
  const before = await p.evaluate(() => ({ docId: window.bento.doc.docId, text: window.bento.doc.body.map((b) => b.text).join(' ') }))
  await openGallery()
  await p.click('.t-tpl-card[data-template="letter"]')
  const conf = await p.evaluate(() => {
    const d = document.querySelector('.t-tpl-confirm')
    return d && { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'),
                  described: !!document.getElementById(d.getAttribute('aria-describedby') ?? '')?.textContent,
                  focusCancel: document.activeElement?.textContent === 'Cancel',
                  r: d.getBoundingClientRect().width }
  })
  ok(!!conf && conf.role === 'alertdialog' && conf.modal === 'true' && conf.described && conf.r > 200,
     'choosing a template over a document with words asks first, in a labelled alert dialog')
  ok(conf?.focusCancel, 'with Cancel focused, so Enter is never the destructive choice')
  // The layout pass a document loaded a moment ago is still due. It mends the selection
  // the load left between two paragraphs, and setting one takes the focus in Chrome.
  ok(await p.evaluate(() => { window.bento.paginate(); return document.activeElement?.textContent }) === 'Cancel', 'and it stays there when the page is laid out behind the dialog')
  await p.keyboard.press('Escape')
  ok(await p.evaluate((b) => !document.querySelector('.t-tpl-confirm') && window.bento.doc.docId === b.docId
      && window.bento.doc.body.map((x) => x.text).join(' ') === b.text, before),
     'Escape cancels: same document, same text')
  await openGallery()
  await p.click('.t-tpl-card[data-template="letter"]')
  await p.click('.t-tpl-confirm .t-cite-btn:not(.t-cite-go)')
  ok(await p.evaluate((b) => window.bento.doc.docId === b.docId, before), 'and so does Cancel')

  // ── 5. undo does not cross the identity change
  await openGallery()
  await p.click('.t-tpl-card[data-template="letter"]')
  await p.click('.t-tpl-confirm .t-cite-go')
  await p.waitForFunction(() => window.bento.doc.title === 'Letter')
  const after = await p.evaluate(() => ({ docId: window.bento.doc.docId, body: JSON.stringify(window.bento.doc.body),
                                          undoDisabled: !window.bento.store.canUndo }))
  ok(after.docId !== before.docId, 'the letter is open under a new docId')
  ok(after.undoDisabled, 'with nothing to undo')
  await p.click('#paper')
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Meta+z')
  await p.click('#undo')
  await p.waitForTimeout(100)
  const undone = await p.evaluate(() => ({ docId: window.bento.doc.docId, body: JSON.stringify(window.bento.doc.body),
                                           text: window.bento.doc.body.map((b) => b.text).join(' ') }))
  ok(undone.docId === after.docId && undone.body === after.body,
     '⌘Z and the Undo button change neither identity nor content')
  ok(!undone.text.includes('My own words'), 'the previous document\'s text does not come back under the new identity')
  void sampleText

  ok(errors.length === 0, `no errors in the console${errors.length ? ` — ${errors.join(' | ')}` : ''}`)
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
