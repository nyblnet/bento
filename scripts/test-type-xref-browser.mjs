// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A cross-reference set to "Page" or "Both" shows the page its caption is on.
//
//   npm run build:single --prefix type && node scripts/test-type-xref-browser.mjs
//
// WHY. The reference picker offers three styles — Label ("Table 2"), Page
// ("page 7") and Both ("Table 2 (page 7)") — and refText honours them only when
// it is handed `pageOf`. Nothing ever handed it one: the screen pass
// (render.ts → numberXrefs) and the print pass (print.ts → fillXrefsHtml) both
// called it without, so a Page reference silently printed "Table 1", on
// screen and on paper. A node rig cannot see that, because the page is a
// MEASUREMENT taken after pagination; this one paginates the packaged editor.
//
// WHAT THIS PROVES: after pagination a Page reference reads "page N" where N is
// the page the caption's own box sits on (measured here independently from the
// page boxes), Both reads "Table 1 (page N)", Label is untouched, the printed
// document says the same words, and moving the caption to another page moves
// the number.
//
// Mutation (run, judged by exit code): drop the measureRefPages call from
// fieldwire.ts → every page row goes red ("Table 1").
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (a hidden tab throttles the hooks this waits on)')

  // Load a document whose caption lands well after page 1, settle, and read
  // back what the screen and the print say — plus the caption's real page.
  const load = (fillers) => p.evaluate(async (fillers) => {
    const d = JSON.parse(window.bento.serialize())
    const body = [{ id: 'r1', kind: 'para', text: 'See  and  and .',
      refs: [{ to: 'cap1', at: 4, style: 'page' }, { to: 'cap1', at: 9, style: 'both' }, { to: 'cap1', at: 14 }] }]
    for (let i = 0; i < fillers; i++) body.push({ id: 'p' + i, kind: 'para',
      text: 'Filler paragraph number ' + i + ' with enough words to take up a line or two of the page so that the table lands later.' })
    body.push({ id: 'cap1', kind: 'caption', text: 'Fees', caption: { kind: 'table' } })
    d.body = body; d.footnotes = {}
    window.bento.loadDoc(JSON.stringify(d))
    window.bento.paginate()
    await new Promise(r => setTimeout(r, 400))
    const m = window.bento.paginate()
    await new Promise(r => setTimeout(r, 100))
    // the caption's page, measured here from the page boxes, not asked of the app
    const paper = document.getElementById('paper')
    const top0 = paper.getBoundingClientRect().top + (window.bento.doc.page?.marginTop ?? 0)
    const y = paper.querySelector('[data-id="cap1"]').getBoundingClientRect().top - top0
    const page = m.pages.find(pg => y >= pg.start - 0.5 && (!isFinite(pg.end) || y < pg.end - 0.5))?.n
    const screen = [...paper.querySelectorAll('span.t-xref')].map(e => e.textContent)
    const html = window.bento.printHtml()
    const print = [...new Set([...html.matchAll(/<span class="t-xref[^"]*"[^>]*>([^<]*)<\/span>/g)].map(x => x[1]))]
    return { page, pages: m.pages.length, screen, print }
  }, fillers)

  const far = await load(60)
  ok(far.pages > 1 && far.page > 1, `the caption lands past page 1 (page ${far.page} of ${far.pages})`)
  ok(far.screen[0] === `page ${far.page}`, `a Page reference reads "page ${far.page}" on screen (got "${far.screen[0]}")`)
  ok(far.screen[1] === `Table 1 (page ${far.page})`, `a Both reference reads "Table 1 (page ${far.page})" (got "${far.screen[1]}")`)
  ok(far.screen[2] === 'Table 1', 'a Label reference is untouched')
  ok(far.print.includes(`page ${far.page}`) && far.print.includes(`Table 1 (page ${far.page})`),
     `the printed document says the same words (${JSON.stringify(far.print)})`)
  ok(!far.print.some(s => /^page /.test(s) && s !== `page ${far.page}`), 'and no other page number')

  const near = await load(3)
  ok(near.page === 1, 'with the filler removed the caption is on page 1')
  ok(near.screen[0] === 'page 1' && near.screen[1] === 'Table 1 (page 1)',
     `the references follow it there (${JSON.stringify(near.screen)})`)
  ok(near.print.includes('page 1'), 'and so does the print')
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
