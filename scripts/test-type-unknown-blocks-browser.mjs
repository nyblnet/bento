// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A block of a KIND a newer build wrote: kept, shown read-only, printed as words.
//
//   npm run build:single --prefix type && node scripts/test-type-unknown-blocks-browser.mjs
//
// WHY. bento/type is unreleased; the day it ships, this build's parseDoc is
// frozen in every file it saves, and a LATER build will add block kinds
// ('callout', 'h4', 'columns' …). Before this, parseDoc rewrote such a block as
// a paragraph: its kind was lost on the next save, and every signature over the
// document broke merely by opening it (docs/DECISIONS.md 2026-12-21, "parse
// keeps, render sanitizes"). The node rig (test-type-forward.ts §7) proves the
// model keeps it; this one proves the EDITOR can live with it:
//
//   1. it is drawn as a read-only box carrying its words, with a margin label;
//   2. its box is exactly a paragraph's box (print prints a <p>, pagination
//      measures its lines) — so screen and paper cannot disagree;
//   3. typing elsewhere works and never touches it; clicking into it and
//      typing changes nothing in it; arrow keys travel across it;
//   4. it can be deleted whole, and one ⌘Z restores it byte for byte;
//   5. print carries its words, never its kind as a tag;
//   6. no page error anywhere.
//
// Mutation (judged by exit code): drop the `isKnownKind` branch in
// render.ts renderBlock → the page throws on createElement(undefined) and every
// row goes red; drop `contentEditable = 'false'` in renderUnknown → the
// "it is not editable" row goes red (measured; the editor already refuses to
// write into a non-text kind, so typing inside stays harmless either way).
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

const FUTURE = {
  format: 'bento/type', version: 1, docId: 'doc-unknown-kinds', title: 'Future kinds',
  page: { size: 'letter' }, revisions: [], signatures: {},
  footnotes: { n1: 'Before.', n2: 'Inside the callout.', n3: 'After.' },
  body: [
    { id: 'a', kind: 'para', text: 'Opening words of the agreement.', notes: [{ id: 'n1', at: 31 }] },
    { id: 'k1', kind: 'callout', text: 'Heads up: the fee changes in 2027 and the notice period is thirty days.',
      marks: [{ t: 'b', from: 0, to: 8 }, { t: 'glow', from: 10, to: 13, hue: 30 }],
      notes: [{ id: 'n2', at: 71 }], tone: 'warning', icon: 'alert' },
    { id: 'k2', kind: 'h4', text: 'Sub-sub-heading', numbered: true },
    { id: 'z', kind: 'para', text: 'Closing words.', notes: [{ id: 'n3', at: 14 }] },
  ],
}
const asPara = () => {
  const d = JSON.parse(JSON.stringify(FUTURE))
  for (const b of d.body) if (b.kind !== 'para') { b.kind = 'para'; delete b.tone; delete b.icon; delete b.numbered }
  return d
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper [data-id]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF is not throttled)')

  const load = async (doc) => {
    await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(doc))
    await p.evaluate(() => window.bento.paginate())
    await p.waitForTimeout(250)
  }
  const blockJson = (id) => p.evaluate((id) => JSON.stringify(window.bento.doc.body.find((b) => b.id === id)), id)

  H('1. drawn read-only, with its words and a label')
  await load(asPara())
  const paraGeom = await p.evaluate(() => Object.fromEntries(['a', 'k1', 'k2', 'z'].map((id) => {
    const r = document.querySelector(`#paper [data-id="${id}"]`).getBoundingClientRect()
    return [id, { top: Math.round(r.top * 100) / 100, h: Math.round(r.height * 100) / 100 }]
  })))
  const paraPages = await p.evaluate(() => window.bento.pages.map((pg) => [pg.start, pg.end]))
  await load(FUTURE)
  const want = JSON.stringify(FUTURE.body.find((b) => b.id === 'k1'))
  ok(await blockJson('k1') === want, 'the model holds the callout block verbatim after loading')
  const el = await p.evaluate(() => {
    const e = document.querySelector('#paper [data-id="k1"]')
    if (!e) return null
    const before = getComputedStyle(e, '::before')
    return {
      tag: e.tagName, kind: e.dataset.kind, ce: e.contentEditable, text: e.textContent,
      label: before.content, labelPos: before.position, title: e.title,
      bold: !!e.querySelector('b, strong'), note: !!e.querySelector('sup.t-note'),
    }
  })
  ok(!!el, 'the callout block is on the page')
  if (el) {
    ok(el.tag === 'P' && el.kind === 'callout', `it is a <p> carrying data-kind="callout" (${el.tag}, ${el.kind})`)
    ok(el.ce === 'false', 'it is not editable')
    ok(el.text.includes('Heads up: the fee changes in 2027'), 'its words are shown')
    ok(el.bold && el.note, 'its bold run and its footnote marker are drawn')
    ok(el.label !== 'none' && el.label !== 'normal' && el.labelPos === 'absolute', `a margin label, out of the flow (${el.label})`)
    ok(/newer version/i.test(el.title), 'it says why it cannot be edited')
  }

  H('2. its box is a paragraph\'s box — pagination and print cannot drift')
  const geom = await p.evaluate(() => Object.fromEntries(['a', 'k1', 'k2', 'z'].map((id) => {
    const r = document.querySelector(`#paper [data-id="${id}"]`).getBoundingClientRect()
    return [id, { top: Math.round(r.top * 100) / 100, h: Math.round(r.height * 100) / 100 }]
  })))
  ok(JSON.stringify(geom) === JSON.stringify(paraGeom), `every block sits exactly where it would as a paragraph\n          para ${JSON.stringify(paraGeom)}\n          here ${JSON.stringify(geom)}`)
  const pages = await p.evaluate(() => window.bento.pages.map((pg) => [pg.start, pg.end]))
  ok(JSON.stringify(pages) === JSON.stringify(paraPages), 'the page breaks are the paragraph version\'s')

  H('3. typing elsewhere works; typing into it changes nothing; arrows cross it')
  // type at the end of the closing paragraph
  const z = await p.locator('#paper [data-id="z"]').boundingBox()
  await p.mouse.click(z.x + z.width - 2, z.y + z.height / 2)
  await p.keyboard.press('End')
  await p.keyboard.type(' More.')
  await p.waitForTimeout(150)
  ok(await p.evaluate(() => window.bento.doc.body.find((b) => b.id === 'z').text.endsWith('More.')), 'typing in a paragraph after it works')
  ok(await blockJson('k1') === want, 'the callout is untouched by it')
  // click into the callout and type
  const k = await p.locator('#paper [data-id="k1"]').boundingBox()
  await p.mouse.click(k.x + 60, k.y + 8)
  await p.keyboard.type('XYZ')
  await p.keyboard.press('Backspace')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  ok(await blockJson('k1') === want, 'clicking into it and typing, Backspace and Enter change nothing in it')
  ok(await p.evaluate(() => window.bento.doc.body.filter((b) => b.kind === 'callout').length === 1), 'it is still one block')
  // arrows from the opening paragraph across both unknown blocks
  const a = await p.locator('#paper [data-id="a"]').boundingBox()
  await p.mouse.click(a.x + 4, a.y + a.height / 2)
  for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowDown')
  for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowUp')
  for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowDown')
  await p.keyboard.type('Q')
  await p.waitForTimeout(150)
  const where = await p.evaluate(() => window.bento.doc.body.filter((b) => b.text.includes('Q')).map((b) => b.kind))
  ok(where.length === 1 && ['para'].includes(where[0]), `arrows travel across it and typing lands in a paragraph (${where.join(',')})`)
  ok(await blockJson('k1') === want && await p.evaluate(() => window.bento.doc.body.find((b) => b.id === 'k2').kind === 'h4'),
     'both unknown blocks are untouched after arrowing across them')

  H('4. deleted whole, restored whole by one ⌘Z')
  await load(FUTURE)
  const before = await p.evaluate(() => JSON.stringify(window.bento.doc.body))
  // the caret in the document first (the selection below is only an edit
  // while the editor has focus), then a selection from the end of the opening
  // paragraph to the start of the closing one
  const a2 = await p.locator('#paper [data-id="a"]').boundingBox()
  await p.mouse.click(a2.x + 4, a2.y + a2.height / 2)
  await p.evaluate(() => {
    const a = document.querySelector('#paper [data-id="a"]'), z = document.querySelector('#paper [data-id="z"]')
    // the last text node of the PROSE — not the footnote marker's number
    const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.parentElement.closest('[contenteditable="false"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
    let last = null; while (w.nextNode()) last = w.currentNode
    const first = document.createTreeWalker(z, NodeFilter.SHOW_TEXT).nextNode()
    getSelection().setBaseAndExtent(last, last.length, first, 0)
  })
  await p.waitForTimeout(80)
  await p.keyboard.press('Backspace')
  await p.waitForTimeout(200)
  const after = await p.evaluate(() => window.bento.doc.body.map((b) => `${b.id}:${b.kind}`))
  ok(!after.some((s) => s.startsWith('k1:') || s.startsWith('k2:')), `the selection across them deletes both, whole (${after.join(' ')})`)
  ok(await p.evaluate(() => window.bento.doc.body.some((b) => b.text.startsWith('Opening words') && b.text.includes('Closing words'))),
     'the paragraphs on either side join, as they do across a picture')
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => JSON.stringify(window.bento.doc.body)) === before, 'one ⌘Z restores the body byte for byte, unknown kinds and all')
  ok(await p.evaluate(() => !!document.querySelector('#paper [data-id="k1"].t-unknown')), 'and it is drawn again')

  H('4b. Find & replace does not edit it')
  await load(FUTURE)
  await p.click('#paper [data-id="a"]')
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f')
  await p.waitForTimeout(150)
  await p.fill('.t-find-q', 'the')
  await p.fill('.t-find-r', 'THE')
  await p.waitForTimeout(150)
  await p.locator('button', { hasText: /^Replace all$/ }).first().click()
  await p.waitForTimeout(250)
  ok(await blockJson('k1') === want, 'Replace all leaves the callout untouched')
  ok(await p.evaluate(() => window.bento.doc.body.find((b) => b.id === 'a').text.includes('THE')), 'while it replaces in the paragraph around it')

  H('5. print: its words as a paragraph, never its kind as a tag')
  const html = await p.evaluate(() => window.bento.printHtml())
  ok(html.includes('fee changes in 2027 and the notice period') && html.includes('Sub-sub-heading'), 'print carries the words of both blocks')
  ok(!/<callout|<h4[\s>]|<undefined/i.test(html), 'print never writes an unknown kind as a tag')
  ok(!/t-unknown|newer version/i.test(html), 'the on-screen label and tint stay off paper')

  H('6. a save keeps them verbatim')
  const saved = await p.evaluate(() => window.bento.serialize())
  const sd = JSON.parse(saved)
  ok(JSON.stringify(sd.body.find((b) => b.id === 'k1')) === want, 'serialize() writes the callout back exactly as it came')
  ok(JSON.stringify(sd.body.find((b) => b.id === 'k2')) === JSON.stringify(FUTURE.body[2]), 'and the h4')

  H('7. formatting commands do not change it')
  const kb = await p.locator('#paper [data-id=k1]').boundingBox()
  await p.mouse.dblclick(kb.x + 60, kb.y + 8)
  ok(await p.evaluate(() => !getSelection().isCollapsed), 'a word of it is selected (so the shortcuts below act on something)')
  await p.keyboard.press('ControlOrMeta+b')
  await p.keyboard.press('ControlOrMeta+Shift+e')
  ok(await p.evaluate(() => JSON.stringify(window.bento.doc.body.find((b) => b.id === 'k1'))) === want, 'bold and centre leave it byte for byte')

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`)
  await p.close()
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
