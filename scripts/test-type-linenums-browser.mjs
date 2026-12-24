// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Line numbers, in the packaged editor and its print.
//
//   npm run build:single --prefix type && node scripts/test-type-linenums-browser.mjs
//
// WHY. A line number is an ADDRESS — "page 7, line 14" — so the only thing
// that matters is that it sits beside the line it names, counts the way the
// setting says, and is the same number on paper as on screen. None of that is
// visible to a node rig: it is all geometry. Measured here with real rects.
//
// WHAT THIS PROVES
//   · the dialog, driven by keyboard alone, turns numbering on, as ONE undo step
//   · each sampled number's vertical centre is within ±2px of its line's centre
//   · restart-each-page restarts at 1 on every page; continuous carries on
//   · counting by 5 shows only multiples of 5
//   · printHtml carries the same numbers per page, as the screen
//   · numbering does not change the page count or move a break
//   · a peer's junk value draws nothing and breaks nothing (no exception,
//     pagination still completes)
//   · nothing of the numbering reaches the saved file except the setting
//
// Mutation (judged by exit code): drop the `import './linenums.ts'` line from
// registry.ts → the menu row is missing and every row goes red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

// A long document: enough paragraphs for several pages, with a heading, a list,
// a table (not numbered) and a bold run (one line, several text nodes).
const longDoc = () => {
  const words = 'The Supplier shall deliver the Services in accordance with the Specification and the Service Levels, and shall promptly notify the Customer of any anticipated delay.'
  const body = [{ id: 'h', kind: 'h1', text: 'Master Services Agreement' }]
  for (let i = 0; i < 40; i++) {
    body.push({ id: `p${i}`, kind: 'para', text: `${i + 1}. ${words} ${words}`, ...(i === 3 ? { marks: [{ t: 'b', from: 4, to: 16 }] } : {}) })
    // a blank line, and a line holding only a formula: pleading paper numbers
    // both. The formula goes on the LAST page on purpose: an inline formula's
    // line is about 3px taller in print than on screen (print.ts carries no
    // math line metrics — a pre-existing print/screen drift, reported, not
    // this PR's), which would shift page 2's print geometry this rig measures.
    if (i === 5) body.push({ id: 'blank', kind: 'para', text: '' })
    if (i === 38) body.push({ id: 'mathonly', kind: 'para', text: 'E=mc^2', marks: [{ t: 'math', from: 0, to: 6 }] })
    if (i === 10) {
      body.push({ id: 'l1', kind: 'ul', text: 'First list item, which is short.' })
      body.push({ id: 'l2', kind: 'ul', text: 'Second list item.' })
      for (const [k, txt] of [['c1', 'Fee'], ['c2', 'Due'], ['c3', '100'], ['c4', '30 days']]) {
        body.push({ id: k, kind: 'cell', text: txt, cell: { table: 'tb', cols: 2, ...(k < 'c3' ? { head: true } : {}) } })
      }
    }
  }
  return body
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p'))
  // every row below opens the File menu; without it, say so rather than time out
  if (!(await p.locator('#fileMenu').count())) { ok(false, 'the bar has a File menu'); process.exit(1) }
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF is not throttled)')

  await p.evaluate((body) => {
    const d = JSON.parse(window.bento.serialize())
    d.body = body
    window.bento.loadDoc(JSON.stringify(d))
  }, longDoc())
  await p.waitForTimeout(400)
  const before = await p.evaluate(() => window.bento.paginate().pages.map((pg) => [pg.start, pg.end]))
  ok(before.length >= 3, `the fixture paginates to several pages (${before.length})`)
  ok(await p.evaluate(() => !document.querySelector('#deco .t-ln')), 'no numbers while the document has none')

  // ── the dialog, by keyboard alone
  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + 4, bb.y + bb.height / 2)
  await p.click('#mark')
  const row = p.locator('#fileMenu button', { hasText: 'Line numbers' })
  ok(await row.count() === 1, 'the ⋯ menu offers Line numbers…')
  await row.click()
  await p.waitForSelector('.t-lndlg')
  ok(await p.evaluate(() => document.activeElement?.matches('.t-lndlg input[type=radio][value=off]')), 'the dialog opens with focus on the current choice (Off)')
  await p.keyboard.press('ArrowDown')            // native radio group: Off → Restart each page
  ok(await p.evaluate(() => document.querySelector('.t-lndlg input[value=page]').checked), 'arrow keys move through the choices')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  ok(await p.evaluate(() => !document.querySelector('.t-lndlg')), 'Enter applies and closes the dialog')
  const setting = await p.evaluate(() => window.bento.doc.lineNumbers)
  ok(setting && typeof setting === 'object' && !setting.restart && !setting.every, `the document now carries the default setting (${JSON.stringify(setting)})`)

  const after = await p.evaluate(() => window.bento.paginate().pages.map((pg) => [pg.start, pg.end]))
  ok(JSON.stringify(after) === JSON.stringify(before), 'numbering moved no page break')

  // ── geometry: each number beside its line
  const geo = await p.evaluate(() => {
    const paper = document.querySelector('#paper')
    const nums = Array.from(document.querySelectorAll('#deco .t-ln'))
    // the line boxes, measured independently: each number's own centre must
    // land inside one, and that line's centre must be within 2px
    const r = document.createRange()
    const lines = []
    const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT)
    let n
    while ((n = walker.nextNode())) {
      if (!n.nodeValue.trim() || n.parentElement.closest('table, [data-atomic]')) continue
      r.selectNodeContents(n)
      for (const rc of r.getClientRects()) if (rc.height > 8) lines.push(rc)
    }
    for (const b of paper.querySelectorAll('[data-id]')) {
      if (b.closest('table, [data-atomic]') || b.querySelector('[data-id]') || b.textContent.trim()) continue
      r.selectNodeContents(b)
      for (const rc of r.getClientRects()) if (rc.height > 8) lines.push(rc)
    }
    const textLeft = paper.getBoundingClientRect().left + parseFloat(getComputedStyle(paper).paddingLeft)
    let worst = 0, unmatched = 0, leftOfText = true
    for (const d of nums) {
      const b = d.getBoundingClientRect()
      const cy = b.top + b.height / 2
      // the tallest rect containing cy: a real text line, not a raised marker
      const hit = lines.filter((l) => l.top <= cy && cy <= l.bottom).sort((a, b) => b.height - a.height)[0]
      if (!hit) { unmatched++; continue }
      worst = Math.max(worst, Math.abs((hit.top + hit.bottom) / 2 - cy))
      if (b.right > textLeft - 4) leftOfText = false
    }
    const tableTop = document.querySelector('#paper table')?.getBoundingClientRect()
    const inTable = tableTop ? nums.filter((d) => { const b = d.getBoundingClientRect(); return b.top >= tableTop.top - 1 && b.bottom <= tableTop.bottom + 1 }).length : -1
    return { count: nums.length, worst, unmatched, leftOfText, inTable,
      perPage: nums.reduce((m, d) => { (m[d.dataset.page] ??= []).push(Number(d.textContent)); return m }, {}) }
  })
  ok(geo.count > 40, `numbers are drawn (${geo.count})`)
  ok(geo.unmatched === 0 && geo.worst <= 2, `every number is centred on a line of text, within ±2px (worst ${geo.worst.toFixed(2)}px, ${geo.unmatched} unmatched)`)
  ok(geo.leftOfText, 'every number sits in the left margin, clear of the text')
  ok(geo.inTable === 0, `no number is drawn beside the table (${geo.inTable})`)
  const pages = Object.keys(geo.perPage)
  ok(pages.length === before.length && pages.every((k) => geo.perPage[k][0] === 1 && geo.perPage[k].every((v, i) => v === i + 1)),
    `restart each page: every page counts 1, 2, 3… (${pages.map((k) => `p${k}:1–${geo.perPage[k].at(-1)}`).join(' ')})`)

  // ── blank and formula-only lines are numbered (as Word and pleading paper do)
  const special = await p.evaluate(() => {
    const nums = Array.from(document.querySelectorAll('#deco .t-ln')).map((d) => { const b = d.getBoundingClientRect(); return b.top + b.height / 2 })
    const hit = (id) => { const el = document.querySelector(`#paper [data-id="${id}"]`); if (!el) return -1; const b = el.getBoundingClientRect(); return nums.filter((y) => y >= b.top && y <= b.bottom).length }
    return { blank: hit('blank'), math: hit('mathonly'), mathText: document.querySelector('#paper [data-id="mathonly"]')?.textContent ?? '' }
  })
  ok(special.blank === 1, `an empty paragraph is numbered as one line (${special.blank})`)
  ok(special.math === 1, `a line holding only a formula is numbered (${special.math})`)

  // ── print carries the same numbers per page
  const printed = await p.evaluate(() => {
    const html = window.bento.printHtml()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return Array.from(doc.querySelectorAll('section.t-page')).map((s) => Array.from(s.querySelectorAll('.t-ln')).map((d) => Number(d.textContent)))
  })
  const screen = pages.map((k) => geo.perPage[k])
  ok(JSON.stringify(printed) === JSON.stringify(screen), 'printHtml numbers each page exactly as the screen does')

  // print geometry: a number's top within its page box equals the line's top there
  const printGeo = await p.evaluate(async () => {
    const html = window.bento.printHtml()
    const f = document.createElement('iframe')
    f.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:900px;opacity:0;border:0'
    document.body.append(f)
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close()
    await new Promise((r) => setTimeout(r, 300))
    const d = f.contentDocument
    const sec = d.querySelectorAll('section.t-page')[1]
    const nums = Array.from(sec.querySelectorAll('.t-ln')).slice(0, 8)
    const flow = sec.querySelector('.t-flow')
    const fb = flow.getBoundingClientRect()
    const r = d.createRange()
    const lines = []
    const walker = d.createTreeWalker(sec.querySelector('.t-body'), NodeFilter.SHOW_TEXT)
    let n
    while ((n = walker.nextNode())) {
      if (!n.nodeValue.trim() || n.parentElement.closest('table')) continue
      r.selectNodeContents(n)
      for (const rc of r.getClientRects()) if (rc.height > 8 && rc.top >= fb.top - 1 && rc.bottom <= fb.bottom + 1) lines.push(rc)
    }
    let worst = 0, unmatched = 0
    for (const x of nums) {
      const b = x.getBoundingClientRect(), cy = b.top + b.height / 2
      const hit = lines.filter((l) => l.top <= cy && cy <= l.bottom).sort((a, b) => b.height - a.height)[0]
      if (!hit) { unmatched++; continue }
      worst = Math.max(worst, Math.abs((hit.top + hit.bottom) / 2 - cy))
    }
    f.remove()
    return { n: nums.length, worst, unmatched }
  })
  ok(printGeo.n > 0 && printGeo.unmatched === 0 && printGeo.worst <= 2,
    `on paper too, page 2's numbers sit on their lines (worst ${printGeo.worst.toFixed(2)}px over ${printGeo.n}, ${printGeo.unmatched} unmatched)`)

  // ── one undo step
  await p.evaluate(() => window.bento.editor.host.focus())
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await p.waitForTimeout(400)
  ok(await p.evaluate(() => window.bento.doc.lineNumbers === undefined), 'one ⌘Z turns numbering off again')
  ok(await p.evaluate(() => !document.querySelector('#deco .t-ln')), '…and the numbers are gone from the margin')

  // ── continuous, counting by 5 (set through the store, as a peer's edit lands)
  await p.evaluate(() => {
    window.bento.store.commit((d) => { d.lineNumbers = { restart: 'continuous', every: 5 } })
  })
  await p.waitForTimeout(400)
  const cont = await p.evaluate(() => {
    window.bento.paginate()
    return Array.from(document.querySelectorAll('#deco .t-ln')).map((d) => [Number(d.dataset.page), Number(d.textContent)])
  })
  ok(cont.length > 5 && cont.every(([, n]) => n % 5 === 0), `counting by 5 shows only multiples of 5 (${cont.slice(0, 4).map((x) => x[1]).join(', ')}…)`)
  ok(cont.every(([, n], i) => n === (i + 1) * 5), 'continuous numbering carries on across pages (5, 10, 15, … with no restart)')
  ok(new Set(cont.map(([pg]) => pg)).size >= 2, 'and does span several pages')

  // ── a peer's junk: nothing drawn, nothing thrown, pagination completes
  for (const junk of [5, 'page', [], { restart: { x: 1 }, every: 'lots' }, { every: 1e9 }, null]) {
    errors.length = 0
    const res = await p.evaluate((j) => {
      window.bento.store.commit((d) => { d.lineNumbers = j })
      try {
        const m = window.bento.paginate()
        const html = window.bento.printHtml()
        return { pages: m.pages.length, nums: document.querySelectorAll('#deco .t-ln').length, printNums: (html.match(/class="t-ln"/g) || []).length, ok: true }
      } catch (e) { return { ok: false, err: String(e) } }
    }, junk)
    await p.waitForTimeout(250)
    const shape = JSON.stringify(junk)
    const objectish = junk && typeof junk === 'object' && !Array.isArray(junk)
    ok(res.ok && res.pages >= 3 && errors.length === 0 && (objectish ? res.nums > 0 && res.nums === res.printNums : res.nums === 0 && res.printNums === 0),
      `a peer's lineNumbers = ${shape}: pagination and print complete (${res.pages} pages), ${objectish ? 'read as the default' : 'nothing drawn'} (${res.nums} on screen, ${res.printNums} printed), no exception`)
  }

  // ── what the file carries: the setting, never the numbers
  await p.evaluate(() => window.bento.store.commit((d) => { d.lineNumbers = { restart: 'continuous' } }))
  await p.waitForTimeout(300)
  const saved = await p.evaluate(() => window.bento.serialize())
  ok(saved.includes('"lineNumbers":{"restart":"continuous"}') && !saved.includes('t-ln'), 'the saved document carries the setting and nothing drawn')
  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
