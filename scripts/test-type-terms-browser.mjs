// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Defined terms section of the Review tab, in the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-terms-browser.mjs
//
// The analysis itself is held to a corpus by scripts/test-type-terms.ts; this
// rig proves the CHROME around it does what it says, measured on the rendered
// page rather than read back from state:
//
//   - the section is in the Review tab and lists the terms with their counts
//     and issue badges, and the "possibly undefined" heuristic is labelled so;
//   - choosing a term puts the selection ON the definition's words (the
//     selection rect overlaps the word's own rect) and scrolls it into view;
//   - every use is highlighted (CSS.highlights ranges whose rects overlap the
//     words), and next/previous walk the uses;
//   - it all works from the keyboard (Tab to a row, Enter, Escape);
//   - an edit is picked up after the debounce, and a different document clears
//     what was selected;
//   - nothing reaches serialize() or printHtml().
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

const DOC = {
  format: 'bento/type', version: 1, docId: 'terms-rig-doc', title: 'Mutual NDA',
  page: { w: 816, h: 1056, mt: 96, mr: 96, mb: 96, ml: 96 },
  footnotes: {}, revisions: [], signatures: {},
  body: [
    { id: 't1', kind: 'h1', text: 'Mutual Non-Disclosure Agreement' },
    { id: 't2', kind: 'para', text: 'This Agreement (the "Agreement") is made by Acme Inc. (the "Discloser") and Beta Ltd (the "Recipient").' },
    { id: 't3', kind: 'para', text: '"Confidential Information" means information disclosed by the Discloser to the Recipient.' },
    { id: 't4', kind: 'para', text: '"Purpose" means the evaluation of a possible transaction.' },
    { id: 't5', kind: 'para', text: 'The Recipient shall keep the Confidential Information secret and use the Confidential Information only for the Purpose. The Supplier is not bound, the Supplier has no rights, and the Supplier pays nothing.' },
  ],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p'))
  const vis = await p.evaluate(() => document.visibilityState)
  ok(vis === 'visible', `page is visible (${vis}) — rAF and timers are not throttled`)

  const mounted = await p.evaluate(() => !!document.querySelector('.t-panel[data-panel="review"] #termsHost') && !!window.__bentoTerms)
  ok(mounted, 'the Defined terms section is mounted in the Review tab')
  if (!mounted) {
    // a build without the feature: report it as a failing row, not a timeout
    console.log(`\n${checks - failures}/${checks} checks passed`)
    await browser.close()
    process.exit(1)
  }

  await p.evaluate((d) => window.bento.loadDoc(JSON.stringify(d)), DOC)
  await p.waitForTimeout(400)
  let before = await p.evaluate(() => ({ json: window.bento.serialize(), print: window.bento.printHtml() }))

  // open through the ⋯ menu item's own code path
  await p.evaluate(() => window.__bentoTerms.open())
  await p.waitForTimeout(100)
  const rows = await p.evaluate(() => [...document.querySelectorAll('#termsHost .t-term-row')].map((r) => ({
    name: r.querySelector('.t-term-name')?.textContent, count: r.querySelector('.t-term-count')?.textContent,
    badges: [...r.querySelectorAll('.t-term-badge')].map((b) => b.textContent),
  })))
  const byName = Object.fromEntries(rows.map((r) => [r.name, r]))
  ok(['Agreement', 'Confidential Information', 'Discloser', 'Purpose', 'Recipient'].every((n) => byName[n]),
    `the five terms are listed (${rows.map((r) => r.name).join(', ')})`)
  ok(byName['Confidential Information']?.count === '2 uses', `Confidential Information shows "2 uses" (${byName['Confidential Information']?.count})`)
  ok(byName['Supplier'] && byName['Supplier'].count === '2 uses', 'the heuristic lists "Supplier" (2 uses)')
  ok(await p.evaluate(() => /heuristic/i.test(document.querySelector('#termsHost')?.textContent ?? '')),
    'the undefined list is labelled as a heuristic')
  const shown = await p.evaluate(() => {
    const r = document.querySelector('#termsHost .t-term-row')?.getBoundingClientRect()
    return !!r && r.width > 0 && r.height > 0
  })
  ok(shown, 'the section is on screen after opening')

  // choose a term: the selection lands on the definition's words
  await p.click('#termsHost .t-term-row[data-key="term:Confidential Information"]')
  await p.waitForTimeout(150)
  const def = await p.evaluate(() => {
    const sel = getSelection()
    const r = sel.rangeCount ? sel.getRangeAt(0) : null
    const text = r ? r.toString() : ''
    const block = document.querySelector('#paper [data-id="t3"]')
    const sr = r?.getBoundingClientRect()
    const scroller = document.querySelector('.t-scroll').getBoundingClientRect()
    return { text, inBlock: !!r && block.contains(r.startContainer), visible: !!sr && sr.top >= scroller.top && sr.bottom <= scroller.bottom }
  })
  ok(def.text === 'Confidential Information' && def.inBlock, `the selection is the definition's words in its own paragraph ("${def.text}")`)
  ok(def.visible, 'the definition is scrolled into view')

  const hl = await p.evaluate(() => {
    const h = CSS.highlights?.get('t-term-use')
    if (!h) return null
    const ranges = [...h]
    const words = []
    const block = document.querySelector('#paper [data-id="t5"]')
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    for (let n; (n = walker.nextNode());) {
      let i = -1
      while ((i = n.nodeValue.indexOf('Confidential Information', i + 1)) >= 0) {
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 24); words.push(r.getBoundingClientRect())
      }
    }
    const overl = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    return { n: ranges.length, covered: words.every((w) => ranges.some((r) => overl(r.getBoundingClientRect(), w))), words: words.length }
  })
  ok(hl && hl.n === 2 && hl.words === 2 && hl.covered, `both uses are highlighted over the words themselves (${JSON.stringify(hl)})`)
  ok(await p.evaluate(() => !!CSS.highlights?.get('t-term-def')), 'the definition has its own highlight')

  // next / previous walk the uses
  await p.click('#termsHost .t-term-nav .t-term-next')
  await p.waitForTimeout(100)
  const where1 = await p.evaluate(() => [document.querySelector('.t-term-where')?.textContent, getSelection().toString()])
  await p.click('#termsHost .t-term-nav .t-term-next')
  await p.waitForTimeout(100)
  const where2 = await p.evaluate(() => document.querySelector('.t-term-where')?.textContent)
  await p.click('#termsHost .t-term-nav .t-term-prev')
  await p.waitForTimeout(100)
  const where3 = await p.evaluate(() => document.querySelector('.t-term-where')?.textContent)
  ok(where1[0] === 'Use 1 of 2' && where1[1] === 'Confidential Information' && where2 === 'Use 2 of 2' && where3 === 'Use 1 of 2',
    `next and previous walk the uses (${where1[0]} → ${where2} → ${where3})`)

  // keyboard: Tab to a row, Enter chooses it, Escape clears
  await p.evaluate(() => document.querySelector('#termsHost .t-term-row[data-key="term:Purpose"]').focus())
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  const kb = await p.evaluate(() => ({
    pressed: document.querySelector('#termsHost .t-term-row[data-key="term:Purpose"]')?.getAttribute('aria-pressed'),
    focus: document.activeElement?.dataset?.key, sel: getSelection().toString(),
  }))
  ok(kb.pressed === 'true' && kb.sel === 'Purpose' && kb.focus === 'term:Purpose',
    `Enter on a focused row chooses it, selects the definition and keeps focus in the list (${JSON.stringify(kb)})`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(50)
  ok(await p.evaluate(() => !CSS.highlights?.get('t-term-use') && !document.querySelector('#termsHost .t-term-row.on')),
    'Escape clears the choice and its highlights')

  // a use spelled with a no-break space is still reachable (review of #1271)
  await p.evaluate(() => {
    const d = structuredClone(window.bento.doc)
    d.body.push({ id: 'nb', kind: 'para', text: 'Never disclose the Purpose\u00A0of it or the Confidential\u00A0Information.' })
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(600)
  await p.click('#termsHost .t-term-row[data-key="term:Confidential Information"]')
  await p.waitForTimeout(100)
  for (let i = 0; i < 3; i++) { await p.click('#termsHost .t-term-next'); await p.waitForTimeout(80) }
  const nb = await p.evaluate(() => ({ where: document.querySelector('.t-term-where')?.textContent, sel: getSelection().toString().replace(/\s+/gu, ' '),
    inNb: document.querySelector('#paper [data-id="nb"]')?.contains(getSelection().anchorNode) }))
  ok(nb.where === 'Use 3 of 3' && nb.sel === 'Confidential Information' && nb.inNb,
    `next reaches a use spelled with a no-break space (${JSON.stringify(nb)})`)
  await p.keyboard.press('Escape')

  // an edit is picked up after the debounce
  await p.evaluate(() => {
    const s = window.bento.store
    const d = structuredClone(s.doc)
    d.body.push({ id: 't6', kind: 'para', text: '"Term" means two years.' })
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(600)
  ok(await p.evaluate(() => !!document.querySelector('#termsHost .t-term-row[data-key="term:Term"]')),
    'a new definition appears after an edit')

  // view-only: nothing reached the document, its print or its preview
  await p.evaluate((d) => window.bento.loadDoc(JSON.stringify(d)), DOC)
  // past the 500 ms debounce that writes the sync state into collab.sync, which would
  // otherwise land between the two copies compared below
  await p.waitForTimeout(900)
  before = await p.evaluate(() => ({ json: window.bento.serialize(), print: window.bento.printHtml() }))
  await p.click('#termsHost .t-term-row[data-key="term:Recipient"]')
  await p.click('#termsHost .t-term-next')
  await p.keyboard.press('Escape')
  await p.click('#termsHost .t-term-row[data-key="term:Recipient"]')
  await p.waitForTimeout(150)
  const after = await p.evaluate(() => ({ json: window.bento.serialize(), print: window.bento.printHtml() }))
  const strip = (j) => { const o = JSON.parse(j); delete o.modified; return JSON.stringify(o) }
  ok(strip(after.json) === strip(before.json), 'serialize() is unchanged by using the panel')
  ok(after.print === before.print, 'printHtml() is byte-identical')
  ok(!/t-term/.test(after.print) && !/t-term/.test(after.json), 'no panel class reaches the document or the print')

  // a different document clears the choice
  await p.evaluate(() => {
    const d = structuredClone(window.bento.doc)
    d.docId = 'another-doc'
    d.body = [{ id: 'z1', kind: 'para', text: '"Fee" means money. The Fee is due.' }]
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(600)
  ok(await p.evaluate(() => !document.querySelector('#termsHost .t-term-row.on') && !!document.querySelector('#termsHost .t-term-row[data-key="term:Fee"]')),
    'a different document clears the selection and lists its own terms')

  await p.screenshot({ path: process.env.TERMS_SHOT || '/dev/null' }).catch(() => {})
  ok(!errors.length, `no page errors (${errors.join(' | ')})`)
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
