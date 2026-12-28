// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ⋯ → Export to Word (.docx)… in the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-docxout-browser.mjs
//
// WHY A BROWSER RIG. scripts/test-type-docxout.ts proves the bytes; it cannot
// prove the item is in the menu, that a click really produces a download with
// a .docx name, or that the report a person reads is a real modal: on screen,
// holding the focus, trapping Tab, closed by Escape with the focus handed back.
// A report that opens behind the page or that the keyboard cannot leave is a
// report that is not read — and its one job is to be read before the file is
// mailed to a counterparty believing it is complete.
//
// Rows, each from a fresh page:
//   1. the sample (it has a footnote): click → a .docx download that unzips to
//      a Word document with the text, and the report dialog listing the
//      footnote; focus in the dialog, Tab trapped, Escape closes, focus back.
//   2. a tracked, commented document: the .docx carries w:ins / w:del with the
//      authors, and the report names the comments.
//   3. a plain document: a download and a toast, NO dialog.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { readZip } = await import('../kernel/src/convert/zip.ts')
import { readFileSync } from 'node:fs'

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const AT = '2026-12-01T10:00:00.000Z'
const dec = new TextDecoder()

async function open(browser) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  return p
}

/** Open ⋯ and click the item, as a person does; return the download's name and parts. */
async function exportFromMenu(p) {
  await p.click('#mark')
  const item = p.locator('#fileMenu button', { hasText: 'Export to Word (.docx)' })
  ok(await item.isVisible(), 'the ⋯ menu shows "Export to Word (.docx)…"')
  const [dl] = await Promise.all([p.waitForEvent('download'), item.click()])
  const name = dl.suggestedFilename()
  const parts = await readZip(new Uint8Array(readFileSync(await dl.path())))
  return { name, parts }
}

const browser = await chromium.launch({ headless: true })
try {
  // ---- 1. the sample: download + the report as a real modal --------------------
  {
    const p = await open(browser)
    const { name, parts } = await exportFromMenu(p)
    ok(name === 'Master Services Agreement.docx', `the download is named from the title (${name})`)
    const xml = dec.decode(parts.get('word/document.xml') ?? new Uint8Array())
    ok(xml.includes('Limitation of Liability') && xml.includes('Time for payment is of the essence'),
      'the .docx holds the document\'s text')
    await p.waitForSelector('.t-docx[role=dialog]')
    const s = await p.evaluate(() => {
      const d = document.querySelector('.t-docx[role=dialog]'), r = d.getBoundingClientRect()
      const codes = [...d.querySelectorAll('.t-docx-row')].map((li) => li.dataset.code)
      return {
        onScreen: r.width > 200 && r.height > 80 && r.top >= 0 && r.bottom <= innerHeight,
        modal: d.getAttribute('aria-modal') === 'true' && !!document.getElementById(d.getAttribute('aria-labelledby'))?.textContent,
        focusIn: d.contains(document.activeElement),
        topmost: document.elementFromPoint(r.left + r.width / 2, r.top + 20)?.closest('.t-docx') === d,
        codes,
      }
    })
    ok(s.onScreen && s.topmost, 'the report is on screen and on top (measured, elementFromPoint)')
    ok(s.modal, 'it is an aria-modal dialog with a labelled title')
    ok(s.focusIn, 'it holds the keyboard focus')
    ok(s.codes.includes('footnote-not-yet'), `it names the footnote Word did not get (${s.codes.join(', ')})`)
    for (let i = 0; i < 4; i++) await p.keyboard.press('Tab')
    ok(await p.evaluate(() => document.querySelector('.t-docx').contains(document.activeElement)), 'Tab cannot leave it')
    await p.keyboard.press('Escape')
    ok(await p.evaluate(() => !document.querySelector('.t-docx')), 'Escape closes it')
    ok(await p.evaluate(() => { const a = document.activeElement; return a?.id === 'more' || a?.id === 'paper' || !!a?.closest?.('#paper') }),
      'and hands the focus back — to the menu button, or to the document when the menu has closed (never to <body>)')
    await p.close()
  }

  // ---- 2. a redline and a comment ---------------------------------------------
  {
    const p = await open(browser)
    await p.evaluate((AT) => {
      const d = JSON.parse(window.bento.serialize())
      d.title = 'Redlined MSA'
      d.body = [
        { id: 'p1', kind: 'para', text: 'Payment is due in 30 45 days.',
          marks: [{ t: 'del', from: 18, to: 21, by: 'Ada Counsel', at: AT }, { t: 'ins', from: 21, to: 24, by: 'Ben Buyer', at: AT }] },
      ]
      d.footnotes = {}
      d.track = true
      d.comments = { c1: { id: 'c1', block: 'p1', from: 0, to: 7, quote: 'Payment',
        messages: [{ id: 'm1', author: 'Ada Counsel', at: AT, text: 'Can we live with 45?' }] } }
      // NOT loadDoc: comments are history-class, and loadDoc (like Replace
      // from JSON) keeps the LIVE history. The store's own replace takes them.
      window.bento.store.replace(d)
      window.bento.editor.render()
    }, AT)
    await p.waitForTimeout(250)
    const { name, parts } = await exportFromMenu(p)
    const xml = dec.decode(parts.get('word/document.xml') ?? new Uint8Array())
    ok(name === 'Redlined MSA.docx', `named from the new title (${name})`)
    ok(/<w:del\b[^>]*w:author="Ada Counsel"/.test(xml) && /<w:ins\b[^>]*w:author="Ben Buyer"/.test(xml),
      'the tracked deletion and insertion arrive as w:del / w:ins with their authors')
    await p.waitForSelector('.t-docx[role=dialog]')
    const codes = await p.evaluate(() => [...document.querySelectorAll('.t-docx-row')].map((li) => li.dataset.code))
    ok(codes.includes('comments-not-yet'), 'the report says the comments did not make it')
    await p.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {})
    await p.click('.t-docx .t-dlg-foot button')
    ok(await p.evaluate(() => !document.querySelector('.t-docx')), 'Done closes it')
    await p.close()
  }

  // ---- 3. a plain document: toast, no dialog -----------------------------------
  {
    const p = await open(browser)
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.title = 'Memo'
      d.body = [{ id: 'p1', kind: 'para', text: 'Just words.' }]
      d.footnotes = {}
      window.bento.loadDoc(JSON.stringify(d))
    })
    await p.waitForTimeout(250)
    const { name } = await exportFromMenu(p)
    ok(name === 'Memo.docx', `downloads ${name}`)
    await p.waitForTimeout(150)
    const r = await p.evaluate(() => ({
      dialog: !!document.querySelector('.t-docx'),
      toast: [...document.querySelectorAll('body > div')].some((d) => d.textContent === 'Exported Memo.docx' && getComputedStyle(d).opacity !== '0'),
    }))
    ok(!r.dialog && r.toast, `nothing lost: a toast, not a dialog (dialog ${r.dialog}, toast ${r.toast})`)
    await p.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
