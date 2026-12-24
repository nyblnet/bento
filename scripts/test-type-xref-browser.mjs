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
// Also: ONE load with no explicit paginate settles to a fresh pass's page
// boxes (filling a reference reflows its paragraph, so the app must paginate
// again by itself), printHtml straight after is laid out from a settled pass,
// and a newly loaded document never shows the previous document's pages.
//
// Headings are targets too: picked by keyboard from the picker's Headings
// group, "Section 2 (page N)" on screen and on paper, renumbered when a clause
// is inserted before it, and undone by ⌘Z.
//
// Mutation (run, judged by exit code): drop the measureRefPages call from
// fieldwire.ts → every page row goes red ("Table 1"); drop the 't-relayout'
// request → the settle row goes red; drop the store listener → the borrowed
// row goes red.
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

  // ---- a different document must not borrow the last one's pages. The
  // caption id below COLLIDES with the one above (page > 1); before its first
  // pass the new document's reference may say its label, never "page 5".
  const borrowed = await p.evaluate((oldPage) => {
    const d = JSON.parse(window.bento.serialize())
    d.body = [{ id: 'r1', kind: 'para', text: 'See .', refs: [{ to: 'cap1', at: 4, style: 'page' }] },
              { id: 'cap1', kind: 'caption', text: 'Fees', caption: { kind: 'table' } }]
    d.footnotes = {}
    window.bento.loadDoc(JSON.stringify(d))
    // synchronously: render has run, no pagination pass yet
    return { text: document.querySelector('#paper span.t-xref')?.textContent, oldPage }
  }, far.page)
  ok(borrowed.text !== `page ${borrowed.oldPage}`,
     `a newly loaded document does not show the previous document's page (${borrowed.text})`)

  // ---- convergence: ONE load, no explicit paginate. Filling "Table 1" →
  // "Table 1 (page 5)" reflows the paragraph after the pass measured it, so
  // the app must paginate again by itself; what the screen settles on must be
  // what a fresh pass computes. (The rows above paginate twice, which would
  // hide a missing second pass.)
  const settled = await p.evaluate(async () => {
    const d = JSON.parse(window.bento.serialize())
    const long = 'Filler paragraph with enough words to take up a line or two of the page so that the table lands later and the reference '
    const body = []
    for (let i = 0; i < 40; i++) body.push({ id: 'q' + i, kind: 'para', text: long + i })
    // a page reference near the foot of a page, many times over, so a longer
    // filled text really does push a line across the boundary
    for (let i = 0; i < 30; i++) body.push({ id: 'r' + i, kind: 'para',
      text: 'See  and also  for the figures that matter in clause ' + i + ' of this agreement.',
      refs: [{ to: 'capz', at: 4, style: 'both' }, { to: 'capz', at: 14, style: 'both' }] })
    body.push({ id: 'capz', kind: 'caption', text: 'Fees', caption: { kind: 'table' } })
    d.body = body; d.footnotes = {}
    window.bento.loadDoc(JSON.stringify(d))
    await new Promise(r => setTimeout(r, 1500))
    const screen = window.bento.pages.map(pg => [pg.start, pg.end])
    const refs = [...document.querySelectorAll('#paper span.t-xref')].map(e => e.textContent)
    const fresh = window.bento.paginate().pages.map(pg => [pg.start, pg.end])
    return { screen, fresh, refs: [...new Set(refs)] }
  })
  ok(settled.refs.length === 1 && /\(page \d+\)$/.test(settled.refs[0]),
     `the references filled in by themselves (${JSON.stringify(settled.refs)})`)
  ok(JSON.stringify(settled.screen) === JSON.stringify(settled.fresh),
     `with no explicit paginate, the page boxes on screen are a fresh pass's (${JSON.stringify(settled.screen.slice(0, 3))} vs ${JSON.stringify(settled.fresh.slice(0, 3))})`)

  // ---- print converges too: load, then printHtml AT ONCE, before the app's
  // own re-pass has run. That print must equal the one taken once everything
  // has settled — not one laid out from geometry its references no longer have.
  const printed = await p.evaluate(async () => {
    const json = window.bento.serialize()
    window.bento.loadDoc(json.replace(/"text":"Fees"/, '"text":"Fees and charges"'))
    const at_once = window.bento.printHtml()
    await new Promise(r => setTimeout(r, 1500))
    const later = window.bento.printHtml()
    return { same: at_once === later, a: at_once.length, b: later.length }
  })
  ok(printed.same, `printHtml straight after a load is the settled print (${printed.a} vs ${printed.b} bytes)`)

  const near = await load(3)
  ok(near.page === 1, 'with the filler removed the caption is on page 1')
  ok(near.screen[0] === 'page 1' && near.screen[1] === 'Table 1 (page 1)',
     `the references follow it there (${JSON.stringify(near.screen)})`)
  ok(near.print.includes('page 1'), 'and so does the print')

  // ---- HEADINGS as targets: "see Section 2", picked from the picker by
  // keyboard, renumbering when a clause is inserted before it, with its page.
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    const long = 'Filler paragraph with enough words to take up a line or two of the page so that the heading lands later. '
    const body = [
      { id: 'title', kind: 'h1', text: 'Master Services Agreement', role: 'title' },
      { id: 'hs1', kind: 'h2', text: 'Scope' },
      { id: 'rp', kind: 'para', text: 'The fees are set out in  of this agreement.' },
    ]
    for (let i = 0; i < 45; i++) body.push({ id: 'f' + i, kind: 'para', text: long + i })
    body.push({ id: 'hs2', kind: 'h2', text: 'Payment' })
    body.push({ id: 'pp', kind: 'para', text: 'Invoices are due in thirty days.' })
    d.body = body; d.footnotes = {}; d.sections = { numbered: true }
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(600)
  // caret after "set out in " — a model position, set through the editor
  await p.evaluate(() => {
    const t = 'The fees are set out in '
    document.getElementById('paper').focus()
    window.bento.editor.setCaret({ id: 'rp', at: t.length })
  })
  await p.keyboard.press('Control+Alt+r')
  const pick = await p.waitForSelector('.t-xref-pick', { timeout: 3000 }).then(() => true, () => false)
  ok(pick, 'Insert ▸ Cross-reference opens the picker (⌥⌘R)')
  if (pick) {
    const groups = await p.$$eval('.t-xref-group', els => els.map(e => e.textContent))
    ok(groups[0] === 'Headings', `the picker lists Headings first (${JSON.stringify(groups)})`)
    ok(await p.evaluate(() => document.activeElement?.classList.contains('t-xref-filter')), 'focus starts in the filter')
    await p.keyboard.type('pay')
    const shown = await p.$$eval('.t-xref-list button', els => els.filter(e => !e.hidden).map(e => e.textContent))
    ok(shown.length === 1 && shown[0].includes('Payment'), `typing filters to the heading (${JSON.stringify(shown)})`)
    await p.selectOption('.t-xref-style select', 'both')
    await p.focus('.t-xref-filter')
    await p.keyboard.press('ArrowDown')
    ok(await p.evaluate(() => document.activeElement?.dataset?.target === 'hs2'), 'ArrowDown moves onto the heading row')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(1200)
  }
  const head = await p.evaluate(() => {
    const blk = window.bento.doc.body.find(b => b.id === 'rp')
    const paper = document.getElementById('paper')
    const top0 = paper.getBoundingClientRect().top + (window.bento.doc.page?.marginTop ?? 0)
    const y = paper.querySelector('[data-id="hs2"]').getBoundingClientRect().top - top0
    const page = window.bento.pages.find(pg => y >= pg.start - 0.5 && (!isFinite(pg.end) || y < pg.end - 0.5))?.n
    const screen = paper.querySelector('[data-id="rp"] span.t-xref')?.textContent
    const num = paper.querySelector('[data-id="hs2"]')?.textContent
    const html = window.bento.printHtml()
    const print = [...html.matchAll(/<span class="t-xref[^"]*"[^>]*>([^<]*)<\/span>/g)].map(x => x[1])
    return { refs: blk.refs, page, screen, num, print }
  })
  ok(head.refs?.length === 1 && head.refs[0].to === 'hs2' && head.refs[0].style === 'both' && head.refs[0].at === 'The fees are set out in '.length,
     `the reference is stored as an id at the caret, nothing else (${JSON.stringify(head.refs)})`)
  ok(head.page > 1 && head.screen === `Section 2 (page ${head.page})`,
     `on screen it reads "Section 2 (page ${head.page})" (got "${head.screen}")`)
  ok(/^2(?![\d.])/.test(head.num ?? ''), `and agrees with the number printed on the heading itself ("${head.num?.slice(0, 12)}")`)
  ok(head.print.includes(head.screen), `the print says the same (${JSON.stringify(head.print)})`)

  // insert a clause BEFORE it → "Section 3", with no edit to the reference
  const renum = await p.evaluate(async () => {
    window.bento.store.commit(d => {
      const i = d.body.findIndex(b => b.id === 'hs1')
      d.body.splice(i, 0, { id: 'hs0', kind: 'h2', text: 'Definitions' })
    })
    window.bento.editor.render()
    await new Promise(r => setTimeout(r, 1200))
    return document.querySelector('#paper [data-id="rp"] span.t-xref')?.textContent
  })
  ok(/^Section 3 \(page \d+\)$/.test(renum ?? ''), `inserting a clause before it renumbers the reference (${renum})`)

  // ⌘Z twice: first the inserted clause, then the reference itself
  await p.evaluate(() => document.getElementById('paper').focus())
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(400)
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(400)
  const undone = await p.evaluate(() => window.bento.doc.body.find(b => b.id === 'rp')?.refs ?? [])
  ok(undone.length === 0, `undo takes the reference back out (${JSON.stringify(undone)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
