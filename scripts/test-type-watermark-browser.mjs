#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type page watermarks, in a real browser.
//   npm run build:single --prefix type && node scripts/test-type-watermark-browser.mjs
//
// The dialog is driven by hand — ⋯ → Watermark…, a preset chosen with the
// KEYBOARD, the direction switched, Apply — and the result is MEASURED:
//   · every page has its mark, centred in that page's stretch of the paper
//     (rects against the page rules drawPages put down), behind no pointer;
//   · the page count does not move (a watermark is never in the flow);
//   · the printable document carries the mark on every page;
//   · one ⌘Z takes it back; a peer's junk value draws nothing and throws nothing;
//   · a file saved through the app's own save path reopens with it.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const dir = mkdtempSync(join(tmpdir(), 'bento-type-watermark-'))
const UNDO = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'

// each mark's rect against its page's stretch: page n runs from its rule (page 1:
// the paper's top) to the next rule (the last page: the paper's bottom)
const measure = () => {
  const paper = document.getElementById('paper').getBoundingClientRect()
  const pg = window.bento.doc.page
  const pages = window.bento.pages
  const rule = (i) => paper.top + (i === 0 ? 0 : pages[i].start + pg.marginTop)
  return Array.from(document.querySelectorAll('.t-wmark')).map((m, i) => {
    const s = m.querySelector('span').getBoundingClientRect()
    const y0 = rule(i), y1 = i + 1 < pages.length ? rule(i + 1) : paper.bottom
    return {
      page: Number(m.dataset.page), text: m.textContent,
      dx: (s.left + s.right) / 2 - (paper.left + paper.right) / 2,
      dy: (s.top + s.bottom) / 2 - (y0 + y1) / 2,
      inside: s.width > 0 && s.height > 0 && s.top >= y0 - 1 && s.bottom <= y1 + 1 && s.left >= paper.left && s.right <= paper.right,
      w: s.width, h: s.height,
      pe: getComputedStyle(m).pointerEvents,
    }
  })
}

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

  // several pages, so "every page" means something
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    const para = d.body.find((b) => b.kind === 'para')
    for (let i = 0; i < 70; i++) d.body.push({ ...para, id: `fill${i}`, notes: undefined })
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(400)
  const pages = await p.evaluate(() => window.bento.paginate().pages.length)
  ok(pages >= 3, `the document spans ${pages} pages`)
  ok(await p.evaluate(() => document.querySelectorAll('.t-wmark').length === 0), 'no watermark by default')
  const printedBefore = await p.evaluate(() => window.bento.printHtml())

  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + 6, bb.y + bb.height / 2)
  const caretBefore = await p.evaluate(() => JSON.stringify(window.bento.editor.caret()))

  // ⋯ → Watermark…
  await p.click('#more')
  const item = p.locator('#moreMenu button', { hasText: 'Watermark' })
  const hasItem = (await item.count()) === 1
  ok(hasItem, '⋯ offers Watermark…')
  if (!hasItem) throw new Error('no Watermark item: nothing further can be measured')
  await item.click()
  await p.waitForSelector('.t-wmdlg')
  const dlg = await p.evaluate(() => ({
    role: document.querySelector('.t-wmdlg').getAttribute('role'),
    focused: document.activeElement?.closest?.('.t-wmdlg') != null,
    radios: document.querySelectorAll('.t-wmdlg [role=radio]').length,
    checked: document.querySelector('.t-wm-presets [aria-checked=true]')?.textContent,
  }))
  ok(dlg.role === 'dialog' && dlg.focused, 'the dialog opens as a dialog, with focus inside it')
  ok(dlg.radios === 7 && dlg.checked === 'None', `presets and direction are radio groups, starting at None (${dlg.radios}, ${dlg.checked})`)

  // keyboard only: Shift+Tab from the text box reaches the preset group's one
  // Tab stop; → moves to DRAFT and chooses it
  await p.keyboard.press('Shift+Tab')
  const onRadio = await p.evaluate(() => document.activeElement?.getAttribute('role') === 'radio' && document.activeElement.textContent)
  ok(onRadio === 'None', `Shift+Tab reaches the preset group at its checked chip ("${onRadio}")`)
  await p.keyboard.press('ArrowRight')
  const chosen = await p.evaluate(() => ({
    checked: document.querySelector('.t-wm-presets [aria-checked=true]')?.textContent,
    input: document.querySelector('.t-wmdlg input').value,
    preview: document.querySelector('.t-wm-pmark').textContent,
  }))
  ok(chosen.checked === 'DRAFT' && chosen.input === 'DRAFT' && chosen.preview === 'DRAFT', `→ chooses DRAFT, the text box and the preview follow (${JSON.stringify(chosen)})`)
  await p.screenshot({ path: join(dir, 'dialog.png') })
  // Enter on a focused chip-radio presses it (a button); then Apply from the keyboard
  await p.focus('.t-wmdlg .t-primary')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(500)
  ok(!(await p.$('.t-wmdlg')), 'Apply (Enter on the button) closes the dialog')
  const caretAfter = await p.evaluate(() => JSON.stringify(window.bento.editor.caret()))
  ok(caretAfter === caretBefore, `the caret is back where it was (${caretAfter})`)

  // ON SCREEN — measured
  const m = await p.evaluate(measure)
  const pagesAfter = await p.evaluate(() => window.bento.pages.length)
  ok(pagesAfter === pages, `the page count does not move (${pages} → ${pagesAfter})`)
  ok(m.length === pages && m.every((x, i) => x.page === i + 1 && x.text === 'DRAFT'), `one mark per page (${m.length} of ${pages})`)
  ok(m.every((x) => x.inside), 'each mark sits inside its own page, measured')
  ok(m.every((x) => Math.abs(x.dx) <= 10 && Math.abs(x.dy) <= 10), `and is centred on it ±10px (worst ${Math.max(...m.map((x) => Math.max(Math.abs(x.dx), Math.abs(x.dy)))).toFixed(1)}px)`)
  ok(m.every((x) => x.h > 200 && x.w > 200), `diagonal: its box is tall and wide (${Math.round(m[0].w)}×${Math.round(m[0].h)})`)
  ok(m.every((x) => x.pe === 'none'), 'it takes no pointer events')
  // a click on the mark's centre still lands in the text
  const hit = await p.evaluate(() => {
    const s = document.querySelector('.t-wmark span').getBoundingClientRect()
    const el = document.elementFromPoint((s.left + s.right) / 2, (s.top + s.bottom) / 2)
    return !!el?.closest('#paper')
  })
  ok(hit, 'what is under the mark is the text, not the mark (elementFromPoint)')
  await p.screenshot({ path: join(dir, 'paper.png'), clip: { x: 0, y: 0, width: 1600, height: 1000 } })

  // ON PAPER — every page
  const printed = await p.evaluate(() => {
    const html = window.bento.printHtml()
    const d = new DOMParser().parseFromString(html, 'text/html')
    return { pages: Array.from(d.querySelectorAll('.t-page')).map((s) => s.querySelector('.t-wm')?.textContent ?? ''), html }
  })
  ok(printed.pages.length === pages && printed.pages.every((t) => t === 'DRAFT'), `every printed page carries the mark (${printed.pages.length})`)
  ok(!printedBefore.includes('t-wm'), 'and print without a watermark carried none')

  ok(await p.evaluate(() => JSON.stringify(window.bento.doc.watermark)) === '{"text":"DRAFT"}', 'the document stores { text: "DRAFT" } (diagonal is the default, not written)')
  const saved = await p.evaluate(() => window.bento.serialize())
  ok(!saved.includes('t-wmark'), 'no screen markup in the saved document')

  // horizontal, from the dialog
  await p.click('#more')
  await p.locator('#moreMenu button', { hasText: 'Watermark' }).click()
  await p.waitForSelector('.t-wmdlg')
  await p.locator('.t-wm-angles [role=radio]', { hasText: 'Horizontal' }).click()
  await p.click('.t-wmdlg .t-primary')
  await p.waitForTimeout(500)
  const h = await p.evaluate(measure)
  ok(h.length === pages && h.every((x) => x.h < 200 && x.w > 200 && Math.abs(x.dy) <= 10), `horizontal: a wide, short band, still centred (${Math.round(h[0].w)}×${Math.round(h[0].h)})`)
  ok(await p.evaluate(() => window.bento.doc.watermark?.angle === 'horizontal'), 'stored as horizontal')

  // ⌘Z takes back one Apply at a time
  await p.evaluate(() => document.getElementById('paper').focus())
  await p.keyboard.press(UNDO)
  await p.waitForTimeout(400)
  ok(await p.evaluate(() => JSON.stringify(window.bento.doc.watermark)) === '{"text":"DRAFT"}', 'one ⌘Z puts the diagonal DRAFT back')
  await p.keyboard.press(UNDO)
  await p.waitForTimeout(400)
  const undone = await p.evaluate(() => ({ wm: window.bento.doc.watermark ?? null, marks: document.querySelectorAll('.t-wmark').length }))
  ok(undone.wm === null && undone.marks === 0, 'a second ⌘Z removes it from the document and the page')

  // IME: Enter that CONFIRMS a conversion belongs to the input method — it must
  // not apply and close the dialog (a Japanese author typing 「下書き」)
  await p.click('#more')
  await p.locator('#moreMenu button', { hasText: 'Watermark' }).click()
  await p.waitForSelector('.t-wmdlg')
  await p.fill('.t-wmdlg input', '')
  await p.focus('.t-wmdlg input')
  const cdp = await ctx.newCDPSession(p)
  await cdp.send('Input.imeSetComposition', { text: 'したがき', selectionStart: 4, selectionEnd: 4 })
  const composing = await p.evaluate(() => {
    const i = document.querySelector('.t-wmdlg input')
    // the Enter an IME sends to confirm: keydown with isComposing / keyCode 229
    const ev = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })
    i.dispatchEvent(ev)
    return { open: !!document.querySelector('.t-wmdlg'), prevented: ev.defaultPrevented }
  })
  await cdp.send('Input.insertText', { text: '下書き' })
  await p.waitForTimeout(150)
  const afterIme = await p.evaluate(() => ({
    open: !!document.querySelector('.t-wmdlg'), value: document.querySelector('.t-wmdlg input')?.value,
    wm: window.bento.doc.watermark ?? null, preview: document.querySelector('.t-wm-pmark')?.textContent,
  }))
  ok(composing.open && !composing.prevented && afterIme.open && afterIme.wm === null,
    `Enter while composing leaves the dialog open and applies nothing (${JSON.stringify({ ...composing, wm: afterIme.wm })})`)
  ok(afterIme.value === '下書き' && afterIme.preview === '下書き', `the conversion lands in the box and the preview ("${afterIme.value}")`)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  ok(!(await p.$('.t-wmdlg')) && (await p.evaluate(() => window.bento.doc.watermark?.text)) === '下書き', 'a plain Enter afterwards applies it')
  await p.evaluate(() => document.getElementById('paper').focus())
  await p.keyboard.press(UNDO)
  await p.waitForTimeout(400)
  ok((await p.evaluate(() => window.bento.doc.watermark ?? null)) === null, '…and one ⌘Z takes it back')

  // Esc closes without changing anything
  await p.click('#more')
  await p.locator('#moreMenu button', { hasText: 'Watermark' }).click()
  await p.waitForSelector('.t-wmdlg')
  await p.fill('.t-wmdlg input', 'SHOULD NOT STICK')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(150)
  ok(!(await p.$('.t-wmdlg')) && (await p.evaluate(() => window.bento.doc.watermark ?? null)) === null, 'Esc closes and changes nothing')

  // a peer's junk value (over sync, never through parseDoc) must not break
  // repagination: injected straight into the live document
  for (const junk of [{ text: 5 }, 42, [1, 2], { text: '</div><script>x</script>' }, { text: 'y'.repeat(100000) }]) {
    const res = await p.evaluate(async (j) => {
      const errs = []
      const onErr = (e) => errs.push(String(e.message || e))
      window.addEventListener('error', onErr)
      try {
        window.bento.store.commit((d) => { d.watermark = j })
        await new Promise((r) => setTimeout(r, 400))
        const m = window.bento.paginate()
        const html = window.bento.printHtml()
        const marks = Array.from(document.querySelectorAll('.t-wmark')).map((b) => b.textContent)
        return { ok: true, pages: m.pages.length, printed: (html.match(/class="t-page"/g) || []).length, marks, script: /<script>x/.test(html) || !!document.querySelector('.t-wmark script'), errs }
      } catch (e) { return { ok: false, err: String(e), errs } }
      finally { window.removeEventListener('error', onErr) }
    }, junk)
    ok(res.ok && res.errs.length === 0 && res.printed === res.pages && !res.script,
      `junk ${JSON.stringify(junk).slice(0, 36)}: repaginates and prints, no exception, no markup (${res.err ?? res.errs.join('|')})`)
    ok(res.ok && res.marks.every((t) => t.length <= 60 && !/^5$/.test(t)), `  and draws at most a clean one-line mark (${JSON.stringify(res.marks[0] ?? '').slice(0, 40)})`)
    await p.evaluate(() => window.bento.store.undo())
  }

  // a saved file keeps it
  await p.evaluate((json) => window.bento.loadDoc(json), saved)
  await p.waitForTimeout(300)
  await p.evaluate(() => { delete window.showSaveFilePicker })   // the download path, as test-type-reopen-browser does
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.bento.save(false))])
  const file = join(dir, 'watermark.bento.html')
  await dl.saveAs(file)
  const q = await ctx.newPage()
  await q.route(/^https?:/, (r) => r.abort())
  await q.goto(pathToFileURL(file).href)
  await q.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p'))
  await q.waitForTimeout(600)
  const reopened = await q.evaluate(() => ({ wm: window.bento.doc.watermark, marks: document.querySelectorAll('.t-wmark').length, pages: window.bento.pages.length }))
  ok(reopened.wm?.text === 'DRAFT' && reopened.marks === reopened.pages && reopened.marks > 0, `the saved file reopens with its watermark, drawn on all ${reopened.pages} pages`)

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
