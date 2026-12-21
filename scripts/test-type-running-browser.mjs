#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type header & footer, in a real browser.
//   npm run build:single --prefix type && node scripts/test-type-running-browser.mjs
//
// The dialog is driven by hand — ⋯ → Header & footer…, typing into the slots,
// a field chip, Apply — and then the RESULT is measured, not the model read
// back:
//   · the head is drawn inside page 1's top MARGIN and the foot inside the last
//     page's bottom margin (rects against the paper's own box);
//   · the printable document carries the resolved text on every page;
//   · one ⌘Z takes it all back;
//   · a file saved through the app's own save path reopens with it;
//   · a double-click in the top margin opens the dialog; Esc closes it and the
//     caret is where it was.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const dir = mkdtempSync(join(tmpdir(), 'bento-type-running-'))

const browser = await chromium.launch({ headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF is not throttled)')

  // make the sample span several pages, so "Page n of N" has something to say
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    const para = d.body.find((b) => b.kind === 'para')
    for (let i = 0; i < 70; i++) d.body.push({ ...para, id: `fill${i}`, notes: undefined })
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(400)
  const pages = await p.evaluate(() => window.bento.paginate().pages.length)
  ok(pages >= 3, `the document spans ${pages} pages`)

  // the caret in the text, where a person is when they open the menu
  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + 6, bb.y + bb.height / 2)
  const caretBefore = await p.evaluate(() => JSON.stringify(window.bento.editor.caret()))

  // ⋯ → Header & footer…
  await p.click('#more')
  const item = p.locator('#moreMenu button', { hasText: 'Header & footer' })
  const hasItem = (await item.count()) === 1
  ok(hasItem, '⋯ offers Header & footer…')
  if (!hasItem) throw new Error('no Header & footer item: nothing further can be measured')
  await item.click()
  await p.waitForSelector('.t-rundlg')
  const dlg = await p.evaluate(() => ({
    role: document.querySelector('.t-rundlg').getAttribute('role'),
    focused: document.activeElement?.closest?.('.t-rundlg') != null,
    head: document.querySelector('.t-rundlg input[data-slot=l]').value,
  }))
  ok(dlg.role === 'dialog' && dlg.focused, 'the dialog opens as a dialog, with focus inside it')
  ok(dlg.head === '{{title}}', 'it starts from what the document prints today (title at the head)')

  const inputs = p.locator('.t-rundlg input[type=text]')
  // head: left = CONFIDENTIAL, centre empty, right = title
  await inputs.nth(0).fill('CONFIDENTIAL')
  await inputs.nth(2).fill('{{title}}')
  // foot: centre = "Page " + chip(page) + " of " + chip(pages)
  await inputs.nth(4).fill('')
  await inputs.nth(4).click()
  await p.keyboard.type('Page ')
  await p.locator('.t-run-chip', { hasText: 'Page number' }).click()
  await p.keyboard.type(' of ')
  await p.locator('.t-run-chip', { hasText: 'Page count' }).click()
  const footVal = await inputs.nth(4).inputValue()
  ok(footVal === 'Page {{page}} of {{pages}}', `field chips insert at the caret ("${footVal}")`)
  const prev = await p.evaluate(() => Array.from(document.querySelectorAll('.t-run-pband')).map((b) => b.textContent))
  ok(prev[0].includes('CONFIDENTIAL') && /Page 2 of \d+/.test(prev[1]), `the live preview resolves the fields (${prev.join(' / ')})`)
  await p.screenshot({ path: join(dir, 'dialog.png') })
  await p.click('.t-rundlg .t-primary')
  await p.waitForTimeout(500)
  ok(!(await p.$('.t-rundlg')), 'Apply closes the dialog')
  const caretAfter = await p.evaluate(() => JSON.stringify(window.bento.editor.caret()))
  ok(caretAfter === caretBefore, `the caret is back where it was (${caretAfter})`)

  // ON SCREEN: the bands are in the paper's real margins
  const geo = await p.evaluate(() => {
    const paper = document.getElementById('paper').getBoundingClientRect()
    const pg = window.bento.doc.page
    const head = document.querySelector('.t-runband.head'), foot = document.querySelector('.t-runband.foot')
    const hr = head?.getBoundingClientRect(), fr = foot?.getBoundingClientRect()
    return {
      head: head?.textContent, foot: foot?.textContent,
      headIn: hr ? hr.top >= paper.top && hr.bottom <= paper.top + pg.marginTop && hr.left >= paper.left && hr.right <= paper.right : false,
      footIn: fr ? fr.top >= paper.bottom - pg.marginBottom && fr.bottom <= paper.bottom : false,
      headH: hr?.height ?? 0,
    }
  })
  ok(geo.head?.includes('CONFIDENTIAL') && geo.head?.includes(await p.evaluate(() => window.bento.doc.title)),
    `page 1's head shows the resolved text ("${geo.head}")`)
  ok(geo.headIn && geo.headH > 0, 'and sits inside page 1\'s top margin, measured')
  ok(new RegExp(`Page ${pages} of ${pages}`).test(geo.foot ?? ''), `the last page's foot says "Page ${pages} of ${pages}" ("${geo.foot}")`)
  ok(geo.footIn, 'and sits inside the bottom margin, measured')
  await p.screenshot({ path: join(dir, 'paper.png'), clip: { x: 0, y: 0, width: 1600, height: 400 } })

  // ON PAPER: every page
  const printed = await p.evaluate(() => {
    const html = window.bento.printHtml()
    const d = new DOMParser().parseFromString(html, 'text/html')
    return Array.from(d.querySelectorAll('.t-page')).map((s) => ({
      head: s.querySelector('.t-run3.head')?.textContent ?? '',
      foot: s.querySelector('.t-run3.foot')?.textContent ?? '',
    }))
  })
  ok(printed.length === pages, `print has ${printed.length} pages`)
  ok(printed.every((pg, i) => pg.head.startsWith('CONFIDENTIAL') && pg.foot === `Page ${i + 1} of ${pages}`),
    `every printed page carries the head and its own "Page n of ${pages}"`)

  // the document records it; ⌘Z takes it back in one press
  const stored = await p.evaluate(() => window.bento.doc.running)
  ok(stored?.head?.l === 'CONFIDENTIAL' && stored?.foot?.c === 'Page {{page}} of {{pages}}', 'the document stores the slots as written')
  const saved = await p.evaluate(() => window.bento.serialize())

  await p.evaluate(() => document.getElementById('paper').focus())
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await p.waitForTimeout(400)
  const undone = await p.evaluate(() => ({
    running: window.bento.doc.running ?? null,
    head: document.querySelector('.t-runband.head')?.textContent ?? '',
  }))
  ok(undone.running === null, 'one ⌘Z removes the running heads from the document')
  ok(!undone.head.includes('CONFIDENTIAL'), `and from the page ("${undone.head}")`)

  // the dialog also opens from a double-click in the top margin; Esc closes it
  const paperBox = await p.locator('#paper').boundingBox()
  await p.mouse.dblclick(paperBox.x + paperBox.width / 2, paperBox.y + 30)
  await p.waitForTimeout(200)
  ok(!!(await p.$('.t-rundlg')), 'double-clicking the top margin opens Header & footer')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  ok(!(await p.$('.t-rundlg')), 'Esc closes it')
  const dblText = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.dblclick(dblText.x + 20, dblText.y + dblText.height / 2)
  await p.waitForTimeout(150)
  ok(!(await p.$('.t-rundlg')), 'a double-click IN the text column selects a word, as always')

  // a peer's junk value (it arrives over sync, never through parseDoc) must not
  // break repagination for anyone: injected straight into the live document
  for (const junk of [{ head: { l: 5 }, foot: { c: {} } }, { head: [1], foot: null }, 42, { foot: { r: 'y'.repeat(100000) } }]) {
    const res = await p.evaluate(async (j) => {
      const errs = []
      const onErr = (e) => errs.push(String(e.message || e))
      window.addEventListener('error', onErr)
      try {
        window.bento.store.commit((d) => { d.running = j })
        await new Promise((r) => setTimeout(r, 400))
        const m = window.bento.paginate()
        const html = window.bento.printHtml()
        const bands = Array.from(document.querySelectorAll('.t-runband')).map((b) => b.textContent)
        const outline = document.querySelectorAll('.t-outline *, #outline *').length
        return { ok: true, pages: m.pages.length, printed: (html.match(/class="t-page"/g) || []).length, bands, outline, errs }
      } catch (e) { return { ok: false, err: String(e), errs } }
      finally { window.removeEventListener('error', onErr) }
    }, junk)
    ok(res.ok && res.errs.length === 0 && res.printed === res.pages,
      `junk running ${JSON.stringify(junk).slice(0, 40)}: repaginates and prints with no exception (${res.err ?? res.errs.join('|') ?? ''})`)
    ok(res.ok && res.bands.every((t) => t.length <= 220 && !/\b5\b|object/.test(t)),
      `  and draws nothing for the bad slots (${JSON.stringify(res.bands).slice(0, 80)})`)
    await p.evaluate(() => window.bento.store.undo())
  }

  // a saved file keeps it: put the redone state back, save through the app, reopen
  await p.evaluate((json) => window.bento.loadDoc(json), saved)
  await p.waitForTimeout(300)
  await p.evaluate(() => { delete window.showSaveFilePicker })   // the download path, as test-type-reopen-browser does
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.bento.save(false))])
  const file = join(dir, 'running.bento.html')
  await dl.saveAs(file)
  const q = await ctx.newPage()
  await q.route(/^https?:/, (r) => r.abort())
  await q.goto(pathToFileURL(file).href)
  await q.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p'))
  await q.waitForTimeout(500)
  const reopened = await q.evaluate(() => ({
    running: window.bento.doc.running,
    head: document.querySelector('.t-runband.head')?.textContent ?? '',
  }))
  ok(reopened.running?.head?.l === 'CONFIDENTIAL' && reopened.head.includes('CONFIDENTIAL'),
    'the saved file reopens with its header, drawn')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
  writeFileSync(join(dir, 'done'), '')
  console.log(`\nscreenshots in ${dir}`)
} catch (e) {
  ok(false, `the run completed (${e.message})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
