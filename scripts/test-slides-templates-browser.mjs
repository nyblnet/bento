// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// "New from template…" (slides/src/editor/templategallery.ts) in Chromium,
// on the shipped single file.
//
//   npm run build:single --prefix slides && node scripts/test-slides-templates-browser.mjs
//
// WHAT THIS PROVES.
//   1. File ▸ New from template…, ⌘K and the New-slide picker's footer all
//      open the gallery: six cards with real covers, a strip of the chosen
//      template's slides, arrow keys moving the choice; it fits a phone.
//   2. Use template, for EVERY template: the deck's docId, title and live
//      session stay; the slides and the template's own tpl-* layouts arrive;
//      validate() — measured, fonts loaded — finds no overflowing text or
//      table and nothing off the canvas; ONE undo brings the old deck back.
//   3. Add its slides: lands after the current slide's unit (a state stays
//      beside its parent) or at the picker's gap, in this deck's colours,
//      leaves the deck's palette alone, fits a 4:3 deck, one undo removes it.
//   4. A read-only deck offers none of it. Nothing leaves the page.
// Geometry is read with getBoundingClientRect, never from style values.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))
const COUNTS = { pitch: 9, status: 7, lesson: 8, launch: 8, research: 8, retro: 7 }
const IDS = Object.keys(COUNTS)
const shots = process.env.TEMPLATE_SHOTS // a folder: write screenshots there for review

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  const requests = []
  await ctx.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]') && !document.getElementById('bento-splash'))
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const frame = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const gallery = '.bkd-card.ed-tplgal'

  // a known deck: a title to keep, a state slide to keep beside its parent
  await p.evaluate(() => {
    const d = window.bento.read()
    d.title = 'Quarterly review'
    d.slides = d.slides.filter((s) => !s.stateOf).slice(0, 3)
    d.slides.splice(1, 0, { ...JSON.parse(JSON.stringify(d.slides[0])), id: 'rig-state', stateOf: d.slides[0].id, name: 'state' })
    window.bento.loadDoc(JSON.stringify(d))
  })
  await frame()
  const before = await p.evaluate(() => ({ docId: window.bento.doc.docId, title: window.bento.doc.title, collab: JSON.stringify(window.bento.doc.collab ?? null), ids: window.bento.doc.slides.map((s) => s.id) }))

  const openFromFile = async () => {
    await p.click('.ed-topbar .ed-logo')
    await frame()
    const item = await p.$('.ed-file-menu [data-cmd="new-from-template"]')
    if (!item) return false
    await item.click()
    await p.waitForSelector(gallery)
    await frame()
    return true
  }

  console.log('\n1. the gallery\n')
  ok(await openFromFile(), 'File ▸ New from template… opens the gallery')
  const cards = await p.$$eval(`${gallery} [role="option"]`, (cs) => cs.map((c) => {
    const r = c.querySelector('.ed-tplgal-cover').getBoundingClientRect()
    return { id: c.dataset.template, w: r.width, h: r.height, kids: c.querySelector('.bento-slide')?.children.length ?? 0, name: c.querySelector('.ed-tplgal-name').textContent, sel: c.getAttribute('aria-selected') }
  }))
  ok(cards.length === 6, `six templates (${cards.map((c) => c.id).join(', ')})`)
  ok(cards.every((c) => c.w > 150 && c.h > 80), `every cover is drawn at a real size (${cards.map((c) => Math.round(c.w)).join(', ')} px)`)
  ok(cards.every((c) => c.kids > 0), 'every cover renders its slide')
  ok(cards.every((c) => c.name.trim().length > 0), 'every card is named')
  ok(cards[0].sel === 'true' && cards.slice(1).every((c) => c.sel === 'false'), 'the first is chosen')
  const fitsCard = await p.$eval(gallery, (c) => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 700 })
  ok(fitsCard, 'the dialog fits the window, wide enough for three columns')
  const stripN = () => p.$$eval('.ed-tplgal-strip .ed-tplgal-slide', (s) => s.filter((x) => x.getBoundingClientRect().width > 100 && x.querySelector('.bento-slide')).length)
  ok(await stripN() === COUNTS.pitch, `the strip shows every slide of the chosen template (${await stripN()})`)
  ok(await p.evaluate(() => document.activeElement?.getAttribute('role') === 'option'), 'the chosen card has focus')
  await p.keyboard.press('ArrowRight'); await frame()
  const chosen = await p.$eval(`${gallery} [aria-selected="true"]`, (c) => c.dataset.template)
  ok(chosen === 'status', `→ chooses the next template (${chosen})`)
  ok(await stripN() === COUNTS.status, `the strip follows the choice (${await stripN()})`)
  await p.click(`${gallery} [data-template="research"]`); await frame()
  ok(await p.$eval(`${gallery} [data-template="research"]`, (c) => c.getAttribute('aria-selected')) === 'true', 'a click chooses a card')
  ok(await stripN() === COUNTS.research, 'and the strip shows its slides')
  if (shots) await p.screenshot({ path: join(shots, 'gallery.png') })
  await p.keyboard.press('Escape')
  ok(!(await p.$(gallery)), 'Esc closes it, nothing changed')
  ok(await p.evaluate(() => window.bento.doc.slides.length) === before.ids.length, 'the deck is untouched')

  console.log('\n2. the other ways in\n')
  await p.mouse.click(700, 60); await p.keyboard.press('Escape')
  await p.evaluate(() => document.activeElement?.blur())
  await p.keyboard.press(`${mod}+k`)
  await p.keyboard.type('template')
  const top = await p.$eval('.ed-cmdk-list li[aria-selected="true"]', (li) => li.dataset.cmd).catch(() => '')
  ok(top === 'new-from-template', `⌘K "template" finds it first (${top})`)
  await p.keyboard.press('Enter')
  await p.waitForSelector(gallery, { timeout: 3000 }).catch(() => {})
  ok(!!(await p.$(gallery)), 'Enter opens the gallery')
  await p.keyboard.press('Escape')

  await p.click('.ed-add-slide'); await frame()
  ok(!!(await p.$('.ed-layoutpick .ed-layoutpick-more')), 'the New-slide picker offers New from template…')
  await p.keyboard.press('Escape')
  await p.mouse.click(700, 60); await frame()

  console.log('\n3. Use template, every template\n')
  const measured = async () => p.evaluate(async () => {
    await document.fonts.ready
    const r = window.bento.validate()
    return r.findings.filter((f) => ['text-overflow', 'table-overflow', 'out-of-canvas', 'past-margin'].includes(f.code)).map((f) => `${f.code} ${f.element} ${f.message.slice(0, 90)}`)
  })
  for (const id of IDS) {
    const prev = await p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
    await openFromFile()
    await p.click(`${gallery} [data-template="${id}"]`); await frame()
    await p.click(`${gallery} [data-action="use"]`); await frame()
    const after = await p.evaluate(() => ({ docId: window.bento.doc.docId, title: window.bento.doc.title, collab: JSON.stringify(window.bento.doc.collab ?? null), n: window.bento.doc.slides.length, layouts: (window.bento.doc.layouts ?? []).map((l) => l.id), notes: window.bento.doc.slides.every((s) => s.notes.length > 40) }))
    ok(!(await p.$(gallery)), `${id}: Use template closes the gallery`)
    ok(after.n === COUNTS[id] && after.notes, `${id}: its ${COUNTS[id]} slides arrive, with notes (${after.n})`)
    ok(after.docId === before.docId && after.title === before.title && after.collab === before.collab, `${id}: docId, title and live session are the deck's own`)
    ok(after.layouts.length > 0 && after.layouts.every((l) => l.startsWith('tpl-')), `${id}: the template's layouts come along (${after.layouts.length})`)
    const bad = await measured()
    ok(bad.length === 0, `${id}: nothing overflows or leaves the canvas, measured${bad.length ? ': ' + bad.join(' | ') : ''}`)
    if (shots) {
      for (let i = 0; i < after.n; i++) {
        await p.evaluate((i) => document.querySelectorAll('.ed-thumb')[i]?.dispatchEvent(new MouseEvent('click', { bubbles: true })), i)
        await frame()
        await (await p.$('.ed-stage-scale')).screenshot({ path: join(shots, `${id}-${i + 1}.png`) })
      }
    }
    await p.evaluate(() => window.bento.undo()); await frame()
    const back = await p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
    ok(JSON.stringify(back) === JSON.stringify(prev), `${id}: one undo restores the deck exactly (${back.length} slides)`)
  }

  console.log('\n4. Add its slides\n')
  {
    // current = the parent of the state slide
    await p.evaluate(() => document.querySelectorAll('.ed-thumb')[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await frame()
    const d0 = await p.evaluate(() => ({ ids: window.bento.doc.slides.map((s) => s.id), theme: JSON.stringify(window.bento.doc.theme), color: window.bento.doc.theme.color, bg: window.bento.doc.theme.background }))
    await openFromFile()
    await p.click(`${gallery} [data-template="retro"]`); await frame()
    await p.click(`${gallery} [data-action="add"]`); await frame()
    const d1 = await p.evaluate(() => {
      const d = window.bento.doc
      const fresh = d.slides.filter((s) => !s.stateOf && !s.id.startsWith('rig') )
      return {
        ids: d.slides.map((s) => s.id),
        states: d.slides.map((s, i) => s.stateOf ? { i, parent: d.slides.findIndex((x) => x.id === s.stateOf) } : null).filter(Boolean),
        theme: JSON.stringify(d.theme),
        boundInk: d.slides.flatMap((s) => s.elements).filter((e) => e.themeRefs?.color === 'tx1').map((e) => e.color),
        bgs: d.slides.filter((s) => s.themeRefs?.background === 'bg1').map((s) => s.background),
        fresh: fresh.length,
        current: [...document.querySelectorAll('.ed-thumb')].findIndex((t) => t.classList.contains('active')),
      }
    })
    const added = d1.ids.filter((x) => !d0.ids.includes(x))
    ok(added.length === COUNTS.retro && d1.ids.length === d0.ids.length + COUNTS.retro, `${added.length} slides added`)
    ok(d1.ids.indexOf(added[0]) === 2, `they land after the current slide's unit — parent and state first (at ${d1.ids.indexOf(added[0])})`)
    ok(d1.states.every((s) => s.i === s.parent + 1), 'the state slide still sits beside its parent')
    ok(d1.theme === d0.theme, "the deck's own theme and palette are unchanged")
    ok(d1.boundInk.length > 0 && d1.boundInk.every((c) => c.toLowerCase() === d0.color.toLowerCase()), `the new text follows this deck's ink (${d0.color})`)
    ok(d1.bgs.length > 0 && d1.bgs.every((c) => c.toLowerCase() === d0.bg.toLowerCase()), "the new slides sit on this deck's background")
    ok(d1.current === 2 + COUNTS.retro - 1, `the editor shows the last added slide, so a second Add follows the block (${d1.current})`)
    await p.evaluate(() => window.bento.undo()); await frame()
    const d2 = await p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
    ok(JSON.stringify(d2) === JSON.stringify(d0.ids), 'one undo removes exactly those slides')
  }

  console.log('\n5. Add its slides on a 4:3 deck\n')
  {
    await p.evaluate(() => {
      const d = window.bento.read()
      d.size = { width: 960, height: 720 }
      d.slides = [{ id: 'one', background: '#FFFFFF', transition: 'fade', notes: '', elements: [] }]
      delete d.layouts
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frame()
    const blocks = []
    for (const id of IDS) {
      const was = await p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
      await openFromFile()
      await p.click(`${gallery} [data-template="${id}"]`); await frame()
      await p.click(`${gallery} [data-action="add"]`); await frame()
      blocks.push(await p.evaluate((was) => window.bento.doc.slides.map((s) => s.id).filter((x) => !was.includes(x)), was))
    }
    const n = await p.evaluate(() => window.bento.doc.slides.length)
    ok(n === 1 + IDS.reduce((a, id) => a + COUNTS[id], 0), `all six added to a 4:3 deck (${n} slides)`)
    const order = await p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
    ok(JSON.stringify(order) === JSON.stringify(['one', ...blocks.flat()]), 'Add after Add: each template lands whole, after the one before (no block is split)')
    const bad = await measured()
    ok(bad.length === 0, `at 960x720 nothing overflows or leaves the canvas, measured${bad.length ? ': ' + bad.join(' | ') : ''}`)
    if (shots) await (await p.$('.ed-stage-scale')).screenshot({ path: join(shots, 'fourthree.png') })
  }

  console.log('\n5b. Add its slides on a dark deck\n')
  {
    await p.evaluate(() => {
      const d = window.bento.read()
      d.size = { width: 1280, height: 720 }
      d.theme = { ...d.theme, background: '#0B0F19', color: '#F4F4F5' }
      if (d.theme.palette) { delete d.theme.palette.bg1; delete d.theme.palette.tx1 }
      d.slides = [{ id: 'dark', background: '#0B0F19', transition: 'fade', notes: '', elements: [] }]
      delete d.layouts
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frame()
    for (const id of ['pitch', 'status']) {
      await openFromFile()
      await p.click(`${gallery} [data-template="${id}"]`); await frame()
      await p.click(`${gallery} [data-action="add"]`); await frame()
    }
    const ink = await p.evaluate(() => {
      const els = window.bento.doc.slides.flatMap((s) => s.elements)
      const charts = els.filter((e) => e.type === 'chart').map((e) => e.option)
      const tables = els.filter((e) => e.type === 'table').map((e) => e.style)
      return {
        charts: charts.length, tables: tables.length,
        axis: charts.flatMap((o) => [o.xAxis, o.yAxis].flat().filter(Boolean).flatMap((a) => [a.axisLabel?.color, a.splitLine?.lineStyle?.color, a.axisLine?.lineStyle?.color]).filter(Boolean)),
        legends: charts.map((o) => o.legend?.textStyle?.color).filter(Boolean),
        rules: tables.flatMap((st) => [st.zebra, st.borderColor]),
      }
    })
    const light = (c) => /^rgba\(244,244,245,/.test(c)
    ok(ink.charts > 0 && ink.axis.length > 0 && ink.axis.every(light), `chart axes and grid follow the dark deck's ink (${ink.charts} charts, ${[...new Set(ink.axis)].join(' ')})`)
    ok(ink.legends.every(light), 'chart legends follow the dark deck\'s ink')
    ok(ink.tables > 0 && ink.rules.every(light), `table stripes and rules follow the dark deck's ink (${ink.tables} tables)`)
  }

  console.log('\n6. from the layout picker\n')
  {
    await p.evaluate(() => {
      const d = window.bento.read()
      d.size = { width: 1280, height: 720 }
      d.slides = ['a', 'b', 'c'].map((id) => ({ id, background: '#FFFFFF', transition: 'fade', notes: '', elements: [] }))
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frame()
    // the gap between the first and the second slide
    await p.evaluate(() => document.querySelector('.ed-insertgap[data-at="1"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await frame()
    const more = await p.$('.ed-layoutpick .ed-layoutpick-more')
    ok(!!more, 'an insert gap offers New from template…')
    if (shots) await p.screenshot({ path: join(shots, 'picker.png') })
    await more?.click()
    await p.waitForSelector(gallery, { timeout: 3000 }).catch(() => {})
    ok(!!(await p.$(gallery)), 'which opens the gallery')
    await p.click(`${gallery} [data-template="lesson"]`); await frame()
    await p.click(`${gallery} [data-action="add"]`); await frame()
    const ids = await p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
    ok(ids[0] === 'a' && ids[1 + COUNTS.lesson] === 'b' && ids.length === 3 + COUNTS.lesson, `its slides land at the clicked gap (${ids.indexOf('b')})`)

    // the gap under a section's header puts them IN that section
    await p.evaluate(() => {
      const d = window.bento.read()
      d.slides = ['a', 'b', 'c'].map((id) => ({ id, background: '#FFFFFF', transition: 'fade', notes: '', elements: [], ...(id === 'a' ? { section: 'Intro' } : id === 'b' ? { section: 'Part two' } : {}) }))
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frame()
    await p.evaluate(() => document.querySelector('.ed-insertgap[data-at="1"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await frame()
    await p.click('.ed-layoutpick .ed-layoutpick-more')
    await p.waitForSelector(gallery, { timeout: 3000 })
    await p.click(`${gallery} [data-template="lesson"]`); await frame()
    await p.click(`${gallery} [data-action="add"]`); await frame()
    const secs = await p.evaluate(() => window.bento.doc.slides.map((s) => s.section ?? ''))
    ok(secs[1] === 'Part two' && secs.filter(Boolean).length === 2 && secs.length === 3 + COUNTS.lesson, `from the gap under a section's header they join that section (${secs.join('|')})`)
    await p.evaluate(() => window.bento.undo())
    ok((await p.evaluate(() => window.bento.doc.slides.map((s) => s.section ?? '').join('|'))) === 'Intro|Part two|', 'and one undo puts the section back')
  }

  console.log('\n7. a phone\n')
  {
    await p.setViewportSize({ width: 390, height: 800 })
    await frame()
    await p.evaluate(() => window.bento.anim && document.activeElement?.blur())
    // the File menu folds into ⋯ on a phone; the command is the same
    await p.keyboard.press(`${mod}+k`)
    await p.keyboard.type('new from template')
    await p.keyboard.press('Enter')
    await p.waitForSelector(gallery, { timeout: 3000 }).catch(() => {})
    const m = await p.evaluate((sel) => {
      const c = document.querySelector(sel)
      if (!c) return null
      const r = c.getBoundingClientRect()
      const covers = [...c.querySelectorAll('.ed-tplgal-grid .ed-tplgal-cover')].map((x) => x.getBoundingClientRect())
      return { left: r.left, right: r.right, sw: c.scrollWidth, cw: c.clientWidth, docSw: document.documentElement.scrollWidth, vw: innerWidth, cols: new Set(covers.map((x) => Math.round(x.left))).size, cw0: covers[0]?.width ?? 0 }
    }, gallery)
    ok(!!m, 'the gallery opens on a phone')
    if (m) {
      ok(m.left >= 0 && m.right <= m.vw && m.sw <= m.cw && m.docSw <= m.vw, `no sideways scroll (card ${Math.round(m.left)}–${Math.round(m.right)}, scrollWidth ${m.sw}/${m.cw})`)
      ok(m.cols === 2 && m.cw0 > 120, `two columns of covers (${m.cols}, ${Math.round(m.cw0)} px)`)
    }
    if (shots) await p.screenshot({ path: join(shots, 'phone.png') })
    await p.keyboard.press('Escape')
    await p.setViewportSize({ width: 1440, height: 900 })
  }

  console.log('\n8. a read-only deck\n')
  {
    const doc = await p.evaluate(() => { const d = window.bento.read(); d.collab = { role: 'reader', on: false }; return d })
    const shell = readFileSync(SHELL, 'utf8')
    const open = '<script type="application/bento+json" id="bento-doc">'
    const at = shell.indexOf(open) + open.length
    const file = join(mkdtempSync(join(tmpdir(), 'bento-templates-')), 'reader.bento.html')
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
    const r = await ctx.newPage()
    r.on('pageerror', (e) => errors.push(e.message))
    await r.goto('file://' + file)
    await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
    ok(await r.evaluate(() => document.body.classList.contains('ed-reader')), 'the reader copy is read-only')
    await r.click('.ed-topbar .ed-logo')
    await r.waitForTimeout(100)
    ok(await r.$$eval('.ed-file-menu button', (b) => b.length > 0) && !(await r.$('.ed-file-menu [data-cmd="new-from-template"]')), 'the File menu does not offer New from template…')
    await r.keyboard.press('Escape')
    await r.evaluate(() => document.activeElement?.blur())
    await r.keyboard.press(`${mod}+k`); await r.waitForTimeout(100)
    await r.keyboard.type('template')
    const offered = await r.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
    ok(!offered.includes('new-from-template'), '⌘K does not offer it')
    await r.keyboard.press('Escape')
    const add = await r.$('.ed-add-slide')
    if (add && await add.isVisible()) { await add.click(); await r.waitForTimeout(100) }
    ok(!(await r.$('.ed-layoutpick-more')), 'no picker footer either')
    await r.close()
  }

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  // the shell's own update check (kernel update.ts) is not this feature's, and was aborted
  const ours = requests.filter((u) => !/\/releases\/[^/]+\/manifest\.json$/.test(u))
  ok(ours.length === 0, `no request left the page${ours.length ? ': ' + ours.join(' ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
