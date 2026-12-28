// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and replace across the deck, in the packaged editor, with real keys.
//
//   npm run build:single --prefix slides && node scripts/test-slides-find-browser.mjs
//
// WHAT THIS PROVES.
//   1. ⌘F (Ctrl+F) on the canvas opens the bar, focused, and the browser's
//      own find never sees the key; ⌘F again just refocuses it.
//   2. Typing counts without moving; Enter walks to the first hit at or after
//      the slide in view, selects its element and says where it is; ⇧Enter
//      walks back; stepping wraps. The current match is painted on the
//      canvas (CSS highlight) INSIDE its element's box — measured with
//      getBoundingClientRect, not read back.
//   3. ⌘G with focus in the bar walks; with focus on the canvas ⌘G is still
//      Group (the editor's chord is not stolen).
//   4. ⌘F while a text box is being edited opens the bar seeded with the
//      selected word, and the edit is committed.
//   5. A hit in the speaker notes opens the folded notes pane and selects the
//      match in it.
//   6. The toggles: Match case narrows, Whole words narrows, Regex with
//      groups, an invalid pattern says so (aria-invalid).
//   7. Replace all: text, notes, a table cell and a chart title change on
//      every slide, a {{page}} token survives, the comment does not change,
//      a component copy follows its main — and ONE undo restores the whole
//      deck, one redo reapplies it.
//   8. Replace: the first press only shows the hit; the next replaces exactly
//      that one and moves on.
//   9. A second window on the same deck receives the replacement (real ops).
//  10. A read-only viewer gets Find without the Replace row.
//  11. Neither the query nor the replacement is ever written to storage.
//  12. RTL: the bar sits at the inline end (the left); at a 320px phone it
//      fits the canvas and the page does not scroll sideways.
//  13. ⌘Z in the bar right after Replace all undoes the deck, not the field;
//      a notes hit after CRLF line breaks selects the match itself.
//  14. At tablet widths (744–900px, both panels open) the fields keep room
//      and the buttons wrap as clusters, never one at a time.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const REPLACE_CHORD = process.platform === 'darwin' ? 'Meta+Alt+KeyF' : 'Control+h'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const shell = fs.readFileSync(path.join(ROOT, 'slides/dist-single/Bento_Slides.bento.html'), 'utf8')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-find-'))
const OPEN = '<script type="application/bento+json" id="bento-doc">'
const CLOSE = '</' + 'script>'
const fileWith = (doc) => {
  const a = shell.indexOf(OPEN) + OPEN.length
  const f = path.join(dir, `d${Math.random().toString(36).slice(2)}.bento.html`)
  fs.writeFileSync(f, shell.slice(0, a) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(CLOSE, a)))
  return f
}
const txt = (id, html, x, y, extra = {}) => ({ type: 'text', id, x, y, w: 520, h: 80, rotation: 0, opacity: 1, html, fontSize: 32, fontFamily: 'system-ui', fontWeight: 400, color: '#111111', align: 'left', valign: 'top', lineHeight: 1.2, ...extra })
const deck = () => ({
  format: 'bento/slides', version: 1, title: 'find', docId: `find-rig-${Math.random().toString(36).slice(2)}`,
  size: { width: 1280, height: 720 },
  theme: { background: '#ffffff', color: '#111111', accent: '#f7a600', fontFamily: 'system-ui' },
  slides: [
    { id: 's1', background: '#ffffff', transition: 'none', notes: 'Thank the Acme team', elements: [
      txt('t1', 'Welcome to Acme — page {{page}}', 80, 80),
      txt('m1', 'Acme Corp', 80, 300, { component: { id: 'cmp', key: 'k', main: true } }),
      txt('c1', 'Acme Corp', 700, 300, { component: { id: 'cmp', key: 'k' } }),
      txt('o1', 'Other words', 80, 500),
    ], comments: [{ id: 'cm1', elementId: 'o1', author: 'Ann', text: 'is acme right?', at: '2026-01-01T00:00:00.000Z' }] },
    { id: 's2', background: '#ffffff', transition: 'none', notes: '', elements: [
      { type: 'table', id: 'tb', x: 80, y: 80, w: 500, h: 160, rotation: 0, opacity: 1, columns: [{ w: 1 }, { w: 1 }], header: true,
        rows: [{ cells: [{ html: 'Name' }, { html: 'Acme' }] }, { cells: [{ html: 'Q1' }, { html: '3' }] }],
        style: { headerBg: '#eeeeee', headerColor: '#111111', borderColor: '#cccccc', borderWidth: 1, cellPadX: 8, cellPadY: 6, fontSize: 20, color: '#111111', radius: 0 } },
      { type: 'chart', id: 'ch', x: 640, y: 80, w: 500, h: 400, rotation: 0, opacity: 1, preset: 'bar', option: {
        title: { text: 'Acme sales' }, xAxis: { type: 'category', data: ['Q1', 'Q2'] }, yAxis: { type: 'value' }, series: [{ name: 'Sales', type: 'bar', data: [1, 2] }] } },
    ] },
    { id: 's3', background: '#ffffff', transition: 'none', notes: '', stateOf: 's2', name: 'Detail', elements: [txt('st', 'state acme', 80, 400)] },
    { id: 's4', background: '#ffffff', transition: 'none', notes: '', elements: [txt('t4', 'ann@example and bob@example', 80, 80), txt('t5', 'ACME beta', 80, 300)] },
  ],
})

async function open(file, ctx) {
  const own = !ctx
  ctx ??= await browser.newContext({ viewport: { width: 1440, height: 900 } })
  if (own) {
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    await ctx.route(/^https?:/, (r) => r.abort())
  }
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.goto('file://' + file)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]') && !document.getElementById('bento-splash'), null, { timeout: 15000 })
  await p.waitForTimeout(300)
  return { p, ctx, errors }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const allErrors = []
try {
  const file = fileWith(deck())
  const { p, ctx, errors } = await open(file)
  allErrors.push(errors)
  const state = () => p.evaluate(() => ({
    open: !document.querySelector('.ed-find')?.hidden,
    focused: document.activeElement?.className ?? '',
    count: document.querySelector('.ed-find-count')?.textContent ?? '',
    where: document.querySelector('.ed-find-where')?.textContent ?? '',
    slide: [...document.querySelectorAll('.ed-thumb')].findIndex((t) => t.classList.contains('active')),
    sel: window.bento.selection,
  }))
  const docJson = () => p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; return JSON.stringify(d) })
  const typeQuery = async (s) => { await p.fill('.ed-find-q', s); await p.waitForTimeout(250) }
  // an empty spot of the canvas, beside the slide
  const canvasClick = async (pg = p) => {
    const w = await pg.locator('.ed-canvas-wrap').boundingBox()
    await pg.mouse.click(w.x + 12, w.y + w.height / 2)
  }

  console.log('\nopening\n')
  await canvasClick()
  await p.keyboard.press('Escape')
  // read defaultPrevented from a listener registered before the press
  await p.evaluate(() => { window.__findPrevented = null; window.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f') setTimeout(() => { window.__findPrevented = e.defaultPrevented }, 0) }) })
  await p.keyboard.press(`${MOD}+f`)
  await p.waitForTimeout(100)
  let s = await state()
  ok(s.open && s.focused.includes('ed-find-q'), `${MOD}+F opens the bar with the query focused`)
  ok(await p.evaluate(() => window.__findPrevented) === true, 'the browser never sees the key (defaultPrevented)')
  ok(await p.evaluate(() => document.querySelector('.ed-find').getAttribute('role') === 'search' && !!document.querySelector('.ed-find').getAttribute('aria-label')), 'the bar is a named search landmark')
  ok(await p.isHidden('.ed-find-rrow'), 'Find alone: the Replace row stays folded')

  console.log('\nwalking\n')
  await typeQuery('acme')
  s = await state()
  ok(s.count === '1 of 9' && s.slide === 0 && s.sel.length === 0, `typing counts without moving (${s.count}, slide ${s.slide + 1})`)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.count === '1 of 9' && JSON.stringify(s.sel) === '["t1"]' && s.focused.includes('ed-find-q'), `Enter shows the first hit: t1 selected, focus stays in the bar (${JSON.stringify(s.sel)})`)
  ok(s.where === 'Slide 1', `the location line says where (${s.where})`)
  ok(!(await p.evaluate(() => window.CSS?.highlights?.get('bento-find-current')?.size)), 'a box with a field token is not range-painted (its canvas text differs); the selection is the cue')
  await p.keyboard.press('Shift+Enter')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.count === '9 of 9' && s.slide === 3 && JSON.stringify(s.sel) === '["t5"]', `⇧Enter walks back, wrapping to the last hit (${s.count}, slide ${s.slide + 1}, ${JSON.stringify(s.sel)})`)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.count === '1 of 9' && s.slide === 0, `Enter from the last wraps to the first (${s.count})`)
  await p.keyboard.press(`${MOD}+g`)
  await p.waitForTimeout(150)
  s = await state()
  ok(s.count === '2 of 9' && JSON.stringify(s.sel) === '["m1"]', `⌘G in the bar walks (${s.count}, ${JSON.stringify(s.sel)})`)
  const hl = await p.evaluate(() => {
    if (!(window.CSS && CSS.highlights)) return { supported: false }
    const cur = CSS.highlights.get('bento-find-current')
    const r = cur && [...cur][0]?.getBoundingClientRect()
    const box = document.querySelector('.ed-stage-scale [data-el-id="m1"]').getBoundingClientRect()
    return { supported: true, size: cur?.size ?? 0, all: CSS.highlights.get('bento-find')?.size ?? 0, inside: !!r && r.width > 4 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1, text: cur && [...cur][0]?.toString() }
  })
  ok(!hl.supported || (hl.size === 1 && hl.inside && hl.text === 'Acme'), `the current match is painted inside its box, measured (${JSON.stringify(hl)})`)
  ok(!hl.supported || hl.all === 1, `the other match on the slide is painted too (${hl.all}: the copy)`)
  await p.keyboard.press('F3'); await p.keyboard.press('F3')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.count === '4 of 9' && s.where.includes('Speaker notes'), `F3 walks into the speaker notes (${s.count}, ${s.where})`)
  const notes = await p.evaluate(() => {
    const a = document.querySelector('.ed-notespane-text')
    return { open: !document.querySelector('.ed-notespane').classList.contains('closed'), s: a.selectionStart, e: a.selectionEnd, v: a.value }
  })
  ok(notes.open && notes.v.slice(notes.s, notes.e) === 'Acme', `a notes hit opens the folded pane and selects the match (${JSON.stringify(notes)})`)
  ok(await p.evaluate(() => localStorage.getItem('bento-notes-open')) !== '1', 'opening the pane for a hit is not remembered as the viewer\'s choice')
  await p.keyboard.press('F3')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.count === '5 of 9' && s.where === 'Slide 1 · Comments' && JSON.stringify(s.sel) === '["o1"]', `a comment hit selects its anchor (${s.where})`)
  await p.keyboard.press('F3')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.slide === 1 && s.where === 'Slide 2 · Table' && JSON.stringify(s.sel) === '["tb"]', `on to the next slide: a table cell (${s.where})`)
  await p.keyboard.press('F3'); await p.keyboard.press('F3')
  await p.waitForTimeout(150)
  s = await state()
  ok(s.slide === 2 && s.where === 'Slide 2 · Detail', `a state slide carries its parent's number and its name (${s.where})`)

  console.log('\n⌘G on the canvas is still Group\n')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  ok(await p.isHidden('.ed-find'), 'Esc closes the bar')
  await p.evaluate(() => { document.querySelectorAll('.ed-thumb')[0].click() })
  await p.waitForTimeout(200)
  await canvasClick()
  await p.keyboard.press(`${MOD}+a`)
  await p.waitForTimeout(100)
  await p.keyboard.press(`${MOD}+g`)
  await p.waitForTimeout(200)
  const grouped = await p.evaluate(() => window.bento.doc.slides[0].elements.filter((e) => e.groupId).length)
  ok(grouped >= 2, `with focus on the canvas, ⌘G groups (${grouped} grouped)`)
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(150)

  console.log('\n⌘F while editing a text box\n')
  ok(await p.evaluate(() => window.bento.doc.slides[0].elements.every((e) => !e.groupId)), 'fixture: undone')
  await p.keyboard.press('Escape')
  await canvasClick()
  await p.waitForTimeout(150)
  const box = await p.locator('.ed-stage-scale [data-el-id="o1"]').boundingBox()
  await p.mouse.dblclick(box.x + 20, box.y + 15)
  await p.waitForTimeout(250)
  const editing = await p.evaluate(() => !!document.querySelector('.ed-stage-scale [contenteditable="true"]'))
  await p.keyboard.press(`${MOD}+a`)
  await p.keyboard.type('Other Initech words')
  // select "Initech" inside the box
  await p.evaluate(() => {
    const ed = document.querySelector('.ed-stage-scale [contenteditable="true"]')
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.data.indexOf('Initech')
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 7); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); break }
    }
  })
  await p.keyboard.press(`${MOD}+f`)
  await p.waitForTimeout(250)
  s = await state()
  const o1 = await p.evaluate(() => window.bento.doc.slides[0].elements.find((e) => e.id === 'o1').html)
  ok(editing && s.open && s.focused.includes('ed-find-q') && await p.inputValue('.ed-find-q') === 'Initech', `the bar opens seeded with the selected word (${await p.inputValue('.ed-find-q')})`)
  ok(/Other Initech words/.test(o1), `the edit was committed (${o1})`)
  await p.keyboard.press(`${MOD}+f`)
  ok(await p.evaluate(() => document.activeElement?.classList.contains('ed-find-q') && document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === 7), '⌘F again refocuses and selects the query')

  console.log('\ntoggles\n')
  await typeQuery('acme')
  const total = (await state()).count
  await p.click('.ed-find-case')
  await p.waitForTimeout(200)
  ok((await state()).count === '1 of 2' && await p.getAttribute('.ed-find-case', 'aria-pressed') === 'true', `Match case narrows "acme" (${total} → ${(await state()).count})`)
  await typeQuery('Acme')
  ok((await state()).count.endsWith('of 6'), `"Acme" with match case: ${(await state()).count}`)
  await p.click('.ed-find-case')
  await typeQuery('Acm')
  ok((await state()).count.endsWith('of 9'), `"Acm" is found inside words (${(await state()).count})`)
  await p.click('.ed-find-word')
  await p.waitForTimeout(200)
  ok((await state()).count === 'No results', `…and not with Whole words (${(await state()).count})`)
  await p.click('.ed-find-word')
  await p.click('.ed-find-re')
  await typeQuery('(\\w+)@')
  ok((await state()).count === '1 of 2', `Regex: (\\w+)@ finds two (${(await state()).count})`)
  await typeQuery('(')
  ok((await state()).count === 'Not a valid pattern' && await p.getAttribute('.ed-find-q', 'aria-invalid') === 'true', 'an invalid pattern says so, with aria-invalid')

  console.log('\nReplace all\n')
  await p.keyboard.press(REPLACE_CHORD)
  await p.waitForTimeout(150)
  ok(await p.isVisible('.ed-find-rrow') && await p.getAttribute('.ed-find-expand', 'aria-expanded') === 'true', `${REPLACE_CHORD} opens the Replace row`)
  await typeQuery('(\\w+)@example')
  await p.fill('.ed-find-r', '$1 at example')
  await p.click('.ed-find-all')
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => window.bento.doc.slides[3].elements[0].html) === 'ann at example and bob at example', 'regex Replace all expands $1')
  await p.click('.ed-find-re') // back to literal
  await typeQuery('acme')
  await p.fill('.ed-find-r', 'Globex')
  const before = await docJson()
  const stored0 = await p.evaluate(() => Object.keys(localStorage).length)
  await p.press('.ed-find-r', `${MOD}+Enter`)
  await p.waitForTimeout(400)
  const d = await p.evaluate(() => window.bento.doc)
  const el = (si, id) => d.slides[si].elements.find((e) => e.id === id)
  ok(el(0, 't1').html === 'Welcome to Globex — page {{page}}', `text, with its {{page}} token intact (${el(0, 't1').html})`)
  ok(d.slides[0].notes === 'Thank the Globex team', 'speaker notes')
  ok(el(1, 'tb').rows[0].cells[1].html === 'Globex' && el(1, 'ch').option.title.text === 'Globex sales', 'a table cell and a chart title')
  ok(el(2, 'st').html === 'state Globex' && el(3, 't5').html === 'Globex beta', 'a state slide and the last slide')
  ok(d.slides[0].comments[0].text === 'is acme right?', 'the comment is not changed')
  ok(el(0, 'm1').html === 'Globex Corp' && el(0, 'c1').html === 'Globex Corp' && !(el(0, 'c1').component.over ?? []).includes('html'), 'the component copy agrees with its main, with no override')
  const toast = await p.evaluate(() => document.querySelector('.ed-toast')?.textContent ?? '')
  ok(toast === 'Replaced: 8', `a toast says how many (${toast})`)
  ok((await state()).count === '1 of 1', `afterwards only the comment is found (${(await state()).count})`)
  await p.evaluate(() => window.bento.undo())
  await p.waitForTimeout(300)
  ok(await docJson() === before, 'ONE undo restores the whole deck')
  await p.evaluate(() => window.bento.redo())
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => window.bento.doc.slides[0].notes) === 'Thank the Globex team' && await p.evaluate(() => window.bento.doc.slides[1].elements[0].rows[0].cells[1].html) === 'Globex', 'one redo reapplies it')

  console.log('\nReplace one\n')
  await typeQuery('Globex')
  await p.fill('.ed-find-r', 'Hooli')
  await p.evaluate(() => { document.querySelectorAll('.ed-thumb')[0].click() })
  await p.waitForTimeout(250)
  await p.focus('.ed-find-r')
  const snap1 = await docJson()
  await p.press('.ed-find-r', 'Enter')
  await p.waitForTimeout(200)
  s = await state()
  ok(await docJson() === snap1 && JSON.stringify(s.sel) === '["t1"]', `the first press only shows the hit (${JSON.stringify(s.sel)})`)
  await p.press('.ed-find-r', 'Enter')
  await p.waitForTimeout(250)
  const after1 = await p.evaluate(() => window.bento.doc)
  const changed = JSON.stringify(after1).split('Hooli').length - 1
  s = await state()
  ok(after1.slides[0].elements[0].html === 'Welcome to Hooli — page {{page}}' && changed === 1, `the second replaces exactly that one (${changed} change)`)
  ok(JSON.stringify(s.sel) === '["m1"]' && s.count.startsWith('1 of'), `…and moves on to the next (${s.count}, ${JSON.stringify(s.sel)})`)
  await p.evaluate(() => window.bento.undo())
  await p.waitForTimeout(200)
  ok(await docJson() === snap1, 'one undo takes the single replace back')

  console.log('\nnothing is stored\n')
  const leaked = await p.evaluate(() => Object.entries(localStorage).filter(([k, v]) => /acme|globex|hooli|initech/i.test(k + v)).map(([k]) => k))
  ok(leaked.length === 0, `no localStorage key holds the query or the replacement (${leaked.join(', ')}; ${stored0} keys)`)

  console.log('\na second window\n')
  {
    const b = await open(file, ctx)
    allErrors.push(b.errors)
    await b.p.waitForTimeout(500)
    await p.bringToFront()
    await typeQuery('Q1')
    await p.fill('.ed-find-r', 'Spring')
    await p.click('.ed-find-all')
    await b.p.waitForFunction(() => window.bento.doc.slides[1].elements[0].rows[1].cells[0].html === 'Spring', null, { timeout: 5000 }).catch(() => {})
    ok(await b.p.evaluate(() => window.bento.doc.slides[1].elements[0].rows[1].cells[0].html) === 'Spring', 'the other window receives the replacement as ops')
    await b.p.close()
  }

  console.log('\nread-only\n')
  {
    const r = await open(fileWith(deck()))
    allErrors.push(r.errors)
    await r.p.evaluate(() => {
      window.bento.doc.collab = { ...(window.bento.doc.collab ?? {}), role: 'reader' }
      window.bento.loadDoc(JSON.stringify(window.bento.doc))
    })
    await r.p.waitForTimeout(300)
    ok(await r.p.evaluate(() => document.body.classList.contains('ed-reader')), 'fixture: reader mode is on')
    await canvasClick(r.p)
    await r.p.keyboard.press(REPLACE_CHORD)
    await r.p.waitForTimeout(150)
    await r.p.fill('.ed-find-q', 'acme')
    await r.p.waitForTimeout(250)
    const ro = await r.p.evaluate(() => ({
      open: !document.querySelector('.ed-find').hidden,
      count: document.querySelector('.ed-find-count').textContent,
      row: document.querySelector('.ed-find-rrow').getBoundingClientRect().height,
      chevron: document.querySelector('.ed-find-expand').getBoundingClientRect().width,
      disabled: document.querySelector('.ed-find-all').disabled && document.querySelector('.ed-find-one').disabled,
    }))
    ok(ro.open && ro.count === '1 of 9' && ro.row === 0 && ro.chevron === 0 && ro.disabled, `find works, no Replace row, no chevron, buttons disabled (${JSON.stringify(ro)})`)
    const was = await r.p.evaluate(() => JSON.stringify(window.bento.doc.slides))
    await r.p.evaluate(() => document.querySelector('.ed-find-all').click())
    ok(await r.p.evaluate(() => JSON.stringify(window.bento.doc.slides)) === was, 'and the deck cannot change')
    await r.ctx.close()
  }

  console.log('\nundo from the bar, CRLF notes\n')
  {
    const dk = deck()
    dk.slides[3].notes = 'line one\r\nline two\r\nsay acme here'
    const u = await open(fileWith(dk))
    allErrors.push(u.errors)
    const uj = () => u.p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; return JSON.stringify(d) })
    await canvasClick(u.p)
    await u.p.keyboard.press(REPLACE_CHORD)
    await u.p.waitForTimeout(150)
    await u.p.fill('.ed-find-q', 'acme')
    await u.p.waitForTimeout(250)
    // walk to the notes hit on slide 4: its selection must land on "acme", not two characters early
    let sel = null
    for (let i = 0; i < 12 && !sel; i++) {
      await u.p.press('.ed-find-q', 'Enter')
      await u.p.waitForTimeout(120)
      sel = await u.p.evaluate(() => {
        const a = document.querySelector('.ed-notespane-text')
        // the fourth slide reads "Slide 3": a state slide has no number
        return /Speaker notes/.test(document.querySelector('.ed-find-where').textContent) && a.value.includes('say') ? a.value.slice(a.selectionStart, a.selectionEnd) : null
      })
    }
    ok(sel === 'acme', `a notes hit after CRLF line breaks selects the match itself (${JSON.stringify(sel)})`)
    const pre = await uj()
    await u.p.fill('.ed-find-r', 'Globex')
    await u.p.press('.ed-find-r', `${MOD}+Enter`)
    await u.p.waitForTimeout(300)
    ok(await uj() !== pre, 'Replace all from the field changed the deck')
    await u.p.press('.ed-find-r', `${MOD}+z`)
    await u.p.waitForTimeout(300)
    ok(await uj() === pre && await u.p.inputValue('.ed-find-r') === 'Globex', `${MOD}+Z in the bar right after it undoes the deck, not the field`)
    await u.p.press('.ed-find-r', `${MOD}+Shift+z`)
    await u.p.waitForTimeout(300)
    ok(await uj() !== pre, `${MOD}+Shift+Z redoes it`)
    await u.ctx.close()
  }

  console.log('\ntablet widths, panels open\n')
  for (const [w, h] of [[744, 1133], [768, 1024], [834, 1194], [900, 800]]) {
    const c = await browser.newContext({ viewport: { width: w, height: h } })
    await c.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    await c.route(/^https?:/, (r) => r.abort())
    const t = await open(fileWith(deck()), c)
    allErrors.push(t.errors)
    await canvasClick(t.p)
    await t.p.keyboard.press(REPLACE_CHORD)
    await t.p.waitForTimeout(250)
    const g = await t.p.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect()
      const b = r('.ed-find'), wr = r('.ed-canvas-wrap')
      return { q: Math.round(r('.ed-find-q').width), rep: Math.round(r('.ed-find-r').width),
        inside: b.left >= wr.left - 0.5 && b.right <= wr.right + 0.5,
        // the buttons move as one cluster: the arrows, the toggles and × share a line
        cluster: new Set(['.ed-find-prev', '.ed-find-next', '.ed-find-case', '.ed-find-close'].map((s) => Math.round(r(s).top))).size === 1,
        acts: Math.round(r('.ed-find-one').top) === Math.round(r('.ed-find-all').top) }
    })
    ok(g.inside && g.q >= 120 && g.rep >= 120 && g.cluster && g.acts, `at ${w}px both fields keep room and the buttons wrap as a cluster (${JSON.stringify(g)})`)
    await c.close()
  }

  console.log('\nRTL and a phone\n')
  for (const [w, h] of [[1440, 900], [320, 640]]) {
    const c = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 700, isMobile: w < 700 })
    // German words (the RTL languages are packs, downloaded; offline here), a right-to-left page
    await c.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1'); localStorage.setItem('bento-lang', 'de') } catch {} })
    await c.route(/^https?:/, (r) => r.abort())
    const q = await open(fileWith(deck()), c)
    allErrors.push(q.errors)
    await q.p.evaluate(() => { document.documentElement.dir = 'rtl'; document.activeElement?.blur?.() })
    await q.p.keyboard.press(`${MOD}+f`)
    await q.p.waitForTimeout(250)
    const g = await q.p.evaluate(() => {
      const b = document.querySelector('.ed-find').getBoundingClientRect()
      const wr = document.querySelector('.ed-canvas-wrap').getBoundingClientRect()
      return { open: b.width > 0, left: Math.round(b.left - wr.left), right: Math.round(wr.right - b.right), inside: b.left >= wr.left - 0.5 && b.right <= wr.right + 0.5,
        page: document.documentElement.scrollWidth <= document.documentElement.clientWidth, label: document.querySelector('.ed-find-q').placeholder,
        query: Math.round(document.querySelector('.ed-find-q').getBoundingClientRect().width) }
    })
    if (w > 700) {
      ok(g.open && g.left < g.right, `right to left, the bar sits at the inline end, the left (${JSON.stringify(g)})`)
      ok(g.label === 'Suchen', `its words are translated (${g.label})`)
    } else ok(g.open && g.inside && g.page && g.query >= 120, `at 320px the bar fits the canvas, the query keeps room, the page does not scroll sideways (${JSON.stringify(g)})`)
    await c.close()
  }
} finally {
  await browser.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
const errs = allErrors.flat()
ok(errs.length === 0, `no page errors${errs.length ? ': ' + errs[0] : ''}`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
