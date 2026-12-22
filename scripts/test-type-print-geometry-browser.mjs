#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: print lays every line exactly where the editor measured it.
//
//   npm run build:single --prefix type && node scripts/test-type-print-geometry-browser.mjs
//
// THE PROMISE. Print does not re-paginate: it shows each page as a window onto
// the SAME flow the editor measured (print.ts header), at the offsets the
// editor's pagination chose. That is only true if the flow has the same
// geometry on paper as on screen — one line 3px taller and every line after it
// prints lower than pagination put it, until one lands on the next sheet and
// "page 7, clause 4.2" stops meaning anything.
//
// It was not true. print.ts carried none of the formula rules (styles.css
// "Mathematics"), so every line holding an inline formula printed ~3px taller,
// and a display equation printed its TeX SOURCE at a height nobody measured.
//
// So this renders one document holding every kind of inline atom and block —
// inline and display maths, code, footnote markers, a cross-reference, a
// citation, a field, headings, a list, a quote, a table and its caption — in
// the editor and in bento.printHtml() at the same page width, and compares:
//   1. every block's top, relative to the first block, within 0.5px;
//   2. every LINE's top inside every block (Range.getClientRects), within 0.5px;
//   3. which blocks start on each page: print's window for page i
//      (its pagination offsets) holds exactly the blocks the editor's page i does;
//   4. a display equation prints typeset, not as TeX source.
// Measured with getBoundingClientRect, never by reading back a style.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const FILE = fileURLToPath(new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url))
if (!existsSync(FILE)) { console.error(`missing ${FILE} — npm run build:single --prefix type`); process.exit(1) }

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto('file://' + FILE)
  await page.waitForFunction(() => window.bento && window.bento.store)
  ok(await page.evaluate(() => document.visibilityState === 'visible'), 'page is visible (rAF is not throttled)')

  const r = await page.evaluate(async () => {
    const d = JSON.parse(bento.serialize())
    const body = []
    const prose = 'the parties agree that the amount owed is computed as stated, and that this sentence runs on long enough to wrap onto a second line of the measure'
    const mathPara = (id, tex) => {
      const text = `Under clause ${id}, ${tex} applies, and ${prose}.`
      const at = text.indexOf(tex)
      return { id, kind: 'para', text, marks: [{ t: 'math', from: at, to: at + tex.length }] }
    }
    body.push({ id: 'h1', kind: 'h1', text: 'Print geometry' })
    body.push({ id: 'toc', kind: 'toc', text: '' })
    body.push({ id: 'h2a', kind: 'h2', text: '1. Formulas' })
    body.push({ id: 'h3a', kind: 'h3', text: '1.1 Inline' })
    for (let i = 0; i < 6; i++) body.push(mathPara('m' + i, i % 2 ? '\\frac{a}{b}' : 'x^2 + y_i'))
    body.push({ id: 'dm1', kind: 'math', text: '\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}' })
    body.push({ id: 'code', kind: 'para', text: `Run the check with ok() before ${prose}.`, marks: [{ t: 'code', from: 19, to: 23 }] })
    body.push({ id: 'h2b', kind: 'h2', text: '2. Atoms' })
    body.push({ id: 'note', kind: 'para', text: `Payment is due in thirty days, ${prose}.`, notes: [{ id: 'n1', at: 30 }] })
    body.push({ id: 'xref', kind: 'para', text: `The figures in  are binding, ${prose}.`, refs: [{ to: 'cap1', at: 15, style: 'label' }] })
    body.push({ id: 'cite', kind: 'para', text: `As shown elsewhere , ${prose}.`, cites: [{ at: 18, keys: ['knuth'] }] })
    body.push({ id: 'field', kind: 'para', text: `This document,  , ${prose}.`, fields: [{ at: 15, name: 'title' }] })
    body.push({ id: 'q1', kind: 'quote', text: `Quoted: ${prose}.` })
    body.push({ id: 'li1', kind: 'ul', text: `First item, ${prose}.` })
    body.push({ id: 'li2', kind: 'ul', text: 'Nested item with x^2 inside.', level: 1, marks: [{ t: 'math', from: 22, to: 25 }] })
    body.push({ id: 'li3', kind: 'ol', text: 'Numbered item.' })
    body.push({ id: 'emb', kind: 'embed', text: '', embed: { app: 'dash', w: 200, h: 140,
      view: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="140" viewBox="0 0 360 140"><rect width="360" height="140" fill="#e8ecf2"/></svg>' } })
    body.push({ id: 'cap1', kind: 'caption', text: 'Fees', caption: { kind: 'table' } })
    const T = 'tbl'
    const cells = [['Item', 'Fee'], ['Setup', '1,000'], ['Monthly x^2', '250']]
    cells.forEach((row, ri) => row.forEach((t, ci) => {
      const c = { id: `c${ri}${ci}`, kind: 'cell', text: t, cell: { table: T, cols: 2, ...(ri === 0 ? { head: true } : {}) } }
      if (t.includes('x^2')) c.marks = [{ t: 'math', from: t.indexOf('x^2'), to: t.indexOf('x^2') + 3 }]
      body.push(c)
    }))
    for (let i = 0; i < 18; i++) body.push(i % 3 ? { id: 'tail' + i, kind: 'para', text: `Closing paragraph ${i}: ${prose}, ${prose}.` } : mathPara('tm' + i, 'a_i + b_i'))
    d.body = body
    d.footnotes = { n1: 'Time runs from receipt of a valid invoice.' }
    d.comments = {}
    d.bibliography = { knuth: { type: 'book', author: 'Knuth, Donald E.', title: 'The Art of Computer Programming', year: '1968' } }
    bento.loadDoc(JSON.stringify(d))
    const metrics = bento.paginate()
    await new Promise(r => setTimeout(r, 50))

    const lines = (el) => {
      const rg = document.createRange(); rg.selectNodeContents(el)
      const tops = []
      for (const rc of rg.getClientRects()) {
        if (rc.height < 4 || rc.width < 1) continue
        const t = Math.round(rc.top * 2) / 2
        if (!tops.some(x => Math.abs(x - t) < 4)) tops.push(t)
      }
      return tops.sort((a, b) => a - b)
    }
    const measure = (root) => {
      const out = {}
      for (const el of root.querySelectorAll('[data-id]')) {
        const id = el.dataset.id
        if (out[id]) continue
        out[id] = { top: el.getBoundingClientRect().top, lines: lines(el) }
      }
      return out
    }
    const host = document.querySelector('[contenteditable]')
    const scr = measure(host)
    const html = bento.printHtml()
    const f = document.createElement('iframe')
    f.style.cssText = 'position:fixed;left:0;top:0;width:1200px;height:20000px;border:0;background:#fff'
    document.body.append(f)
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close()
    await new Promise(r => setTimeout(r, 300))
    const pages = [...f.contentDocument.querySelectorAll('.t-page')]
    // page 1 is a window at offset 0 onto the whole flow: it is the flow
    const body1 = pages[0].querySelector('.t-body')
    // un-clip page 1's window so every block can be measured on it
    body1.parentElement.style.overflow = 'visible'; body1.parentElement.style.height = 'auto'
    const prt = measure(body1)
    // which blocks begin inside each page window, on screen and on paper
    const startsOn = (tops, origin, i) => {
      const pg = metrics.pages[i]
      return Object.keys(tops).filter(id => {
        const y = tops[id].top - origin
        return y >= pg.start - 0.5 && y < (isFinite(pg.end) ? pg.end : 1e9) - 0.5
      }).sort()
    }
    const sOrigin = scr.h1.top, pOrigin = prt.h1.top
    const perPage = metrics.pages.map((_, i) => ({ s: startsOn(scr, sOrigin, i), p: startsOn(prt, pOrigin, i) }))
    const dm = f.contentDocument.querySelector('[data-id="dm1"]')
    const embCap = f.contentDocument.querySelector('[data-id="emb"] figcaption')
    return {
      ids: Object.keys(scr),
      scr, prt, sOrigin, pOrigin, perPage,
      pages: metrics.pages.length,
      printPages: pages.length,
      dmText: dm ? dm.textContent : null,
      dmTypeset: !!(dm && dm.querySelector('.t-math')),
      embCapSize: embCap ? getComputedStyle(embCap).fontSize : null,
      embScreen: !!host.querySelector('[data-id="emb"] svg'),
    }
  })

  ok(r.pages >= 2, `the test document spans more than one page (${r.pages})`)
  ok(r.printPages === r.pages, `print has one sheet per editor page (${r.printPages} vs ${r.pages})`)
  ok(r.embScreen, 'the embed renders on screen (its static view)')
  ok(r.embCapSize === '12px', `an embed's caption keeps its own size on paper, not a caption block's (${r.embCapSize})`)
  ok(r.dmTypeset && !/\\sum|\\frac/.test(r.dmText ?? ''), 'a display equation prints typeset, not as TeX source')

  let worstTop = 0, worstId = '', missing = []
  let worstLine = 0, lineId = '', lineCountBad = []
  for (const id of r.ids) {
    const s = r.scr[id], p = r.prt[id]
    if (!p) { missing.push(id); continue }
    const dTop = Math.abs((p.top - r.pOrigin) - (s.top - r.sOrigin))
    if (dTop > worstTop) { worstTop = dTop; worstId = id }
    if (s.lines.length !== p.lines.length) { lineCountBad.push(`${id} ${s.lines.length}/${p.lines.length}`); continue }
    s.lines.forEach((t, k) => {
      const d = Math.abs((p.lines[k] - r.pOrigin) - (t - r.sOrigin))
      if (d > worstLine) { worstLine = d; lineId = `${id} line ${k + 1}` }
    })
  }
  ok(missing.length === 0, `every block on screen is in print${missing.length ? ` (missing ${missing.join(', ')})` : ''}`)
  ok(worstTop <= 0.5, `every block starts where the editor measured it (worst ${worstTop.toFixed(2)}px${worstId ? ` at ${worstId}` : ''})`)
  ok(lineCountBad.length === 0, `every block has the same number of lines on paper${lineCountBad.length ? ` (${lineCountBad.join('; ')})` : ''}`)
  ok(worstLine <= 0.5, `every line starts where the editor measured it (worst ${worstLine.toFixed(2)}px${lineId ? ` at ${lineId}` : ''})`)
  const pageBad = r.perPage.map((pp, i) => JSON.stringify(pp.s) === JSON.stringify(pp.p) ? null : `page ${i + 1}: screen ${pp.s.join(',')} / print ${pp.p.join(',')}`).filter(Boolean)
  ok(pageBad.length === 0, `each printed page begins the same blocks as the editor's page${pageBad.length ? ` (${pageBad[0]})` : ''}`)
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} passed`)
process.exit(failures ? 1 : 0)
