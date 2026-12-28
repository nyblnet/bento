// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// "Shrink text on overflow", end to end in the packaged document.
//
//   npm run build:single --prefix slides && node scripts/test-slides-autofit-browser.mjs
//
// WHAT THIS PROVES, through the real canvas, inspector and palette:
//   1. the inspector switch turns it on (autofit.base = the size) as ONE undo step;
//   2. typing eight lines keeps the text inside the box WHILE typing (the DOM
//      preview), the commit shrinks fontSize without growing h, and one ⌘Z
//      takes back text and size together;
//   3. deleting the text returns to the base size;
//   4. resizing with Moveable's handle (real mouse) shrinks narrower, grows
//      back wider, and the rendered text stays inside the box;
//   5. the inspector's size field sets a new base;
//   6. text that cannot fit stops at the floor, says so in the inspector, and
//      validate() still reports the overflow;
//   7. ⌘K "Shrink text on overflow" toggles a two-box selection in one step,
//      and off restores the base;
//   8. opening a deck whose boxes overflow writes nothing, nor does clicking
//      around it;
//   9. present mode draws the same text height as the editor;
//  10. the same deck without the flag (an older build) draws identically;
//  11. a read-only copy cannot switch it, and writes nothing;
//  12. a size that no longer fits its text (a concurrent merge) is said, and
//      Fit now fits it as one undo step.
//
// Geometry is read with getBoundingClientRect (never style read-back), the
// tab's visibility is checked, and selection waits a frame before any drag.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// End does not move the caret in macOS Chromium's contenteditable; ⌘→ does
const LINE_END = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End'
const SHELL = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))
let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const text = (id, html, over = {}) => ({
  id, type: 'text', x: 80, y: 80, w: 520, h: 500, html, fontSize: 40, fontFamily: '', fontWeight: 400,
  color: '#1E2A3A', align: 'left', valign: 'top', lineHeight: 1.2, rotation: 0, opacity: 1, role: 'body', ...over,
})
const AF = { mode: 'shrink', base: 40 }
const LONG = Array.from({ length: 8 }, (_, i) => `<p>Line ${i + 1} of the speaker's argument</p>`).join('')
const HUGE = Array.from({ length: 60 }, (_, i) => `<p>Line ${i + 1} that will never fit here</p>`).join('')

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF runs)')

  const load = (els) => p.evaluate((els) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{ id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: els }]
    window.bento.loadDoc(JSON.stringify(d))
  }, els).then(() => p.waitForTimeout(250))
  const el = (id) => p.evaluate((id) => JSON.parse(JSON.stringify(window.bento.doc.slides[0].elements.find((e) => e.id === id))), id)
  const content = () => p.evaluate(() => { const { modified: _m, ...d } = window.bento.doc; return JSON.stringify(d) })
  const frame = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const select = async (id) => {
    await p.evaluate((id) => document.querySelector(`.ed-layer[data-id="${id}"]`)?.click(), id)
    await frame(); await p.waitForTimeout(120)
  }
  const undo = async () => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(150) }
  const node = (id) => `.ed-stage-scale .bento-el[data-el-id="${id}"]`
  /** the rendered text's bottom vs the box's, in screen px, and the canvas scale */
  const geom = (id) => p.evaluate((sel) => {
    const n = document.querySelector(sel)
    const i = n?.querySelector('.bento-text-inner')
    if (!n || !i) return null
    // the TEXT's extent, not the inner box's: while editing the inner box is a
    // flex item that shrinks to the box (min-height 1em) and the text spills out of it
    const r = document.createRange(); r.selectNodeContents(i)
    const a = n.getBoundingClientRect(), b = r.getBoundingClientRect()
    return { boxH: a.height, boxW: a.width, textH: b.height, overBy: b.bottom - a.bottom, scale: a.width / Number(n.style.width.replace('px', '') || 1) }
  }, node(id))

  console.log('\n1. the inspector switch\n')
  await load([text('a', '<p>Short</p>')])
  await select('a')
  const sw = p.locator('.ed-props .ed-autofit-toggle')
  ok(await sw.count() === 1 && !(await sw.isChecked()), 'Text has a "Shrink text on overflow" switch, off')
  const rowLabel = await p.locator('.ed-props .ed-autofit-row span').first().textContent()
  ok(rowLabel === 'Shrink text on overflow', `its label (${rowLabel})`)
  const before1 = await content()
  await sw.click(); await p.waitForTimeout(200)
  let a = await el('a')
  ok(JSON.stringify(a.autofit) === JSON.stringify(AF) && a.fontSize === 40, `switched on: autofit ${JSON.stringify(a.autofit)}`)
  await undo()
  ok(await content() === before1, 'one undo takes it back')
  await p.evaluate(() => window.bento.redo()); await p.waitForTimeout(150)

  console.log('\n2. typing\n')
  const box = await p.locator(node('a')).boundingBox()
  await p.mouse.dblclick(box.x + box.width / 2, box.y + 20)
  await p.waitForTimeout(150)
  const editing = await p.evaluate(() => !!document.querySelector('.ed-stage-scale .bento-editing'))
  ok(editing, 'double-click opens the text for editing')
  let worst = -Infinity, sawShrink = false
  for (let i = 1; i <= 8; i++) {
    await p.keyboard.type(`Line ${i} of the speaker's argument`)
    if (i < 8) await p.keyboard.press('Enter')
    const g = await geom('a')
    worst = Math.max(worst, g.overBy / g.scale)
    const fs = await p.evaluate((sel) => parseFloat(document.querySelector(sel + ' .bento-text-inner').style.fontSize), node('a'))
    if (fs < 40) sawShrink = true
  }
  ok(sawShrink, 'the text shrinks while it is typed')
  ok(worst <= 1.5, `and stays inside the box at every keystroke (worst ${worst.toFixed(2)} slide px past)`)
  const beforeCommit = await content()
  await p.keyboard.press('Escape'); await p.waitForTimeout(250)
  a = await el('a')
  ok(a.fontSize < 40 && a.autofit.base === 40, `commit: fontSize ${a.fontSize} < base 40`)
  ok(a.h === 500, `the box did not grow (h ${a.h})`)
  let g = await geom('a')
  ok(g.overBy / g.scale <= 1.5, `the committed render fits (${(g.overBy / g.scale).toFixed(2)})`)
  await undo()
  ok(await content() === beforeCommit, 'one undo restores text and size together')
  await p.evaluate(() => window.bento.redo()); await p.waitForTimeout(150)
  const typedSize = (await el('a')).fontSize

  console.log('\n3. deleting text\n')
  const b3 = await p.locator(node('a')).boundingBox()
  await p.mouse.dblclick(b3.x + b3.width / 2, b3.y + 10)
  await p.waitForTimeout(120)
  await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type('Short')
  await p.keyboard.press('Escape'); await p.waitForTimeout(250)
  a = await el('a')
  ok(a.fontSize === 40, `back to the base size (${a.fontSize})`)
  await undo()
  ok((await el('a')).fontSize === typedSize, 'undo brings the long text and its fitted size back')

  console.log('\n4. resizing with the handle\n')
  await select('a')
  const handle = async () => p.locator('.moveable-control.moveable-e').first().boundingBox()
  let hb = await handle()
  ok(!!hb, 'the east resize handle is there')
  const drag = async (dx) => {
    hb = await handle()
    const x = hb.x + hb.width / 2, y = hb.y + hb.height / 2
    await p.mouse.move(x, y); await p.mouse.down()
    for (let k = 1; k <= 8; k++) { await p.mouse.move(x + (dx * k) / 8, y); await frame() }
    const live = await geom('a')
    await p.mouse.up(); await p.waitForTimeout(250)
    return live
  }
  const s0 = (await el('a')).fontSize
  const live = await drag(-100)
  a = await el('a')
  ok(a.w < 520 && a.fontSize < s0, `narrower: w ${a.w}, fontSize ${s0} -> ${a.fontSize}`)
  ok(live.overBy / live.scale <= 1.5, `the text stayed inside DURING the drag (${(live.overBy / live.scale).toFixed(2)})`)
  g = await geom('a')
  ok(g.overBy / g.scale <= 1.5, 'and after it')
  const s1 = a.fontSize
  await drag(260)
  a = await el('a')
  ok(a.fontSize > s1 && a.fontSize <= 40, `wider: grows back toward base (${s1} -> ${a.fontSize})`)

  console.log('\n5. the size field\n')
  await select('a')
  const size = p.locator('.ed-props input[aria-label="Size (pt)"]').first()
  await size.fill('24'); await size.press('Enter')
  await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(250)
  a = await el('a')
  ok(a.autofit.base === 32, `typing 24 pt makes 32 px the new base (${a.autofit.base})`)
  ok(a.fontSize <= 32, `and the box is fitted against it (${a.fontSize})`)

  console.log('\n6. the floor\n')
  await load([text('h', HUGE, { autofit: AF })])
  await select('h')
  const hb6 = await p.locator(node('h')).boundingBox()
  await p.mouse.dblclick(hb6.x + hb6.width / 2, hb6.y + 10)
  await p.waitForTimeout(100)
  await p.keyboard.press(LINE_END); await p.keyboard.type(' and more')
  await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  await select('h')
  const h6 = await el('h')
  ok(h6.fontSize === 24 && h6.h === 500, `stops at the floor, 60% of 40 = 24 (${h6.fontSize}), box unchanged`)
  const over = p.locator('.ed-props .ed-autofit-over')
  ok(await over.count() === 1 && /Still overflows/.test(await over.textContent()), `the inspector says it still overflows (${await over.textContent().catch(() => '')})`)
  ok(await over.isVisible(), 'and the line is shown, not folded behind the section\'s ?')
  const findings = await p.evaluate(() => window.bento.validate().findings.filter((f) => f.code === 'text-overflow').map((f) => f.element))
  ok(findings.includes('h'), 'validate() still reports text-overflow')
  if (process.env.AUTOFIT_SHOTS) await p.locator('.ed-props').screenshot({ path: join(process.env.AUTOFIT_SHOTS, 'inspector-floor.png') })

  console.log('\n7. ⌘K across two boxes\n')
  await load([text('a', LONG), text('b', LONG, { x: 640, w: 520 })])
  await p.evaluate(() => { document.querySelector('.ed-layer[data-id="a"]')?.click() }); await frame()
  await p.evaluate(() => document.querySelector('.ed-layer[data-id="b"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })))
  await frame(); await p.waitForTimeout(120)
  ok((await p.evaluate(() => window.bento.selection)).length === 2, 'two boxes selected')
  const before7 = await content()
  const palette = async () => {
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('ControlOrMeta+k'); await p.waitForTimeout(150)
    await p.keyboard.type('Shrink text'); await p.waitForTimeout(100)
    const item = p.locator('.ed-cmdk-list li[data-cmd="autofit-toggle"]')
    const n = await item.count()
    if (n) await item.click()
    await p.waitForTimeout(250)
    return n
  }
  ok(await palette() === 1, 'the palette offers "Shrink text on overflow"')
  if (process.env.AUTOFIT_SHOTS) {
    await p.evaluate(() => document.querySelector('.ed-layer[data-id="a"]')?.click()); await frame(); await p.waitForTimeout(200)
    await p.screenshot({ path: join(process.env.AUTOFIT_SHOTS, 'editor.png') })
    await p.evaluate(() => { document.querySelector('.ed-layer[data-id="a"]')?.click(); document.querySelector('.ed-layer[data-id="b"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })) }); await frame()
  }
  const [a7, b7] = [await el('a'), await el('b')]
  ok(a7.autofit?.base === 40 && b7.autofit?.base === 40 && a7.fontSize < 40 && b7.fontSize < 40, `both on and fitted (${a7.fontSize}, ${b7.fontSize})`)
  await undo()
  ok(await content() === before7, 'one undo takes back both switches and both sizes')
  await p.evaluate(() => window.bento.redo()); await p.waitForTimeout(150)
  await palette()
  const [a7b, b7b] = [await el('a'), await el('b')]
  ok(!a7b.autofit && !b7b.autofit && a7b.fontSize === 40 && b7b.fontSize === 40, 'run again: off, base restored on both')

  console.log('\n8. opening writes nothing\n')
  const deck = await p.evaluate((els) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{ id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: els }]
    delete d.collab
    // its own identity: two tabs of one docId sync with each other (BroadcastChannel)
    d.docId = crypto.randomUUID()
    return d
  }, [text('a', LONG, { autofit: AF }), text('p', LONG, { x: 640 })])
  const shell = readFileSync(SHELL, 'utf8')
  const open = '<script type="application/bento+json" id="bento-doc">'
  const at = shell.indexOf(open) + open.length
  const dir = mkdtempSync(join(tmpdir(), 'bento-autofit-'))
  const write = (name, d) => {
    const file = join(dir, name)
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
    return file
  }
  const q = await ctx.newPage()
  q.on('pageerror', (e) => errors.push(e.message))
  await q.goto('file://' + write('open.bento.html', deck))
  await q.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
  await q.waitForTimeout(400)
  // key order is the loader's; values are what matter
  const canon = (v) => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x)
  const slidesOf = () => q.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.slides))).then(canon)
  const opened = canon(deck.slides)
  ok(await slidesOf() === opened, 'the overflowing autofit box and the plain box arrive untouched')
  for (const id of ['a', 'p', 'a']) {
    await q.evaluate((id) => document.querySelector(`.ed-layer[data-id="${id}"]`)?.click(), id)
    await q.waitForTimeout(150)
  }
  await q.mouse.click(1300, 900); await q.waitForTimeout(150)
  ok(await slidesOf() === opened, 'selecting and clicking around writes nothing')
  ok(!(await q.evaluate(() => window.bento.undo())), 'and there is nothing to undo')

  console.log('\n9–10. present and an older build draw the same\n')
  // fit the box once in the editor, so it holds a fitted size
  await q.evaluate(() => document.querySelector('.ed-layer[data-id="a"]')?.click()); await q.waitForTimeout(150)
  const qa = await q.locator(node('a')).boundingBox()
  await q.mouse.dblclick(qa.x + qa.width / 2, qa.y + 10); await q.waitForTimeout(100)
  ok(await q.evaluate(() => !!document.querySelector('.ed-stage-scale .bento-editing')), 'editing the box in the opened deck')
  await q.keyboard.press(LINE_END); await q.keyboard.type('!')
  await q.keyboard.press('Escape'); await q.waitForTimeout(300)
  const fitted = await q.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.slides[0].elements.find((e) => e.id === 'a'))))
  ok(fitted.fontSize < 40, `the box is fitted (${fitted.fontSize})`)
  const ratio = (root) => q.evaluate((root) => {
    // every drawing of the box under root (present mode may hold more than one
    // section); the visible one is the widest
    const all = [...document.querySelectorAll(`${root} .bento-el[data-el-id="a"]`)].map((n) => {
      const i = n.querySelector('.bento-text-inner')
      const r = document.createRange(); r.selectNodeContents(i)
      const a = n.getBoundingClientRect(), b = r.getBoundingClientRect()
      return { w: a.width, text: b.height / a.height, font: parseFloat(getComputedStyle(i).fontSize) }
    }).sort((x, y) => y.w - x.w)
    return all
  }, root)
  const ed = (await ratio('.ed-stage-scale'))[0]
  await q.keyboard.press('F5'); await q.waitForTimeout(900)
  const prAll = await ratio('.reveal')
  const pr = prAll[0]
  ok(!!pr && Math.abs(pr.text - ed.text) < 0.02, `present draws the same text height (${ed.text.toFixed(3)} vs ${pr?.text.toFixed(3)})`)
  await q.keyboard.press('Escape'); await q.waitForTimeout(400)
  const stripped = await q.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.docId = crypto.randomUUID(); delete d.collab; for (const e of d.slides[0].elements) delete e.autofit; return d })
  const old = await ctx.newPage()
  old.on('pageerror', (e) => errors.push(e.message))
  await old.goto('file://' + write('old.bento.html', stripped))
  await old.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale .bento-el'))
  await old.waitForTimeout(300)
  const oldRatio = await old.evaluate(() => {
    const n = document.querySelector('.ed-stage-scale .bento-el[data-el-id="a"]')
    const i = n.querySelector('.bento-text-inner')
    const r = document.createRange(); r.selectNodeContents(i)
    return { text: r.getBoundingClientRect().height / n.getBoundingClientRect().height, font: parseFloat(getComputedStyle(i).fontSize) }
  })
  ok(Math.abs(oldRatio.text - ed.text) < 0.005 && oldRatio.font === ed.font, `without the flag the same deck draws identically (${oldRatio.text.toFixed(3)} @ ${oldRatio.font}px)`)
  await old.close()
  await q.close()

  console.log('\n11. a read-only copy\n')
  const ro = { ...deck, docId: crypto.randomUUID(), collab: { role: 'reader', on: false } }
  const r = await ctx.newPage()
  r.on('pageerror', (e) => errors.push(e.message))
  await r.goto('file://' + write('reader.bento.html', ro))
  await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
  ok(await r.evaluate(() => document.body.classList.contains('ed-reader')), 'the reader copy is read-only')
  await r.evaluate(() => document.querySelector('.ed-layer[data-id="p"]')?.click()); await r.waitForTimeout(200)
  const roToggle = r.locator('.ed-props .ed-autofit-toggle')
  const roState = (await roToggle.count()) ? await roToggle.isDisabled() : true
  ok(roState, 'the switch is absent or disabled')
  await r.evaluate(() => document.activeElement?.blur())
  await r.keyboard.press('ControlOrMeta+k'); await r.waitForTimeout(150)
  ok(await r.locator('.ed-cmdk-list li[data-cmd="autofit-toggle"]').count() === 0, 'the palette does not offer it')
  await r.keyboard.press('Escape')
  ok(canon(await r.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.slides)))) === opened, 'nothing was written')
  await r.close()

  console.log('\n12. a size that no longer fits (a merge, or a file that came that way)\n')
  // what two people editing one box at once can leave: the flag on, fontSize
  // the merge's, and text that overflows at it. Nobody refits on arrival.
  await load([text('m', LONG, { autofit: AF, h: 460 })])
  await select('m')
  const m0 = await el('m')
  ok(m0.fontSize === 40, 'arrives as it is (nothing refits on open)')
  const stale = p.locator('.ed-props .ed-autofit-stale')
  ok(await stale.count() === 1 && /no longer fits/.test(await stale.textContent()), `the inspector says the size no longer fits (${await stale.textContent().catch(() => '')})`)
  ok(!(await p.locator('.ed-props .ed-autofit-status').allTextContents()).some((s) => /Shrunk from/.test(s)), 'and never claims it was shrunk to fit')
  const before12 = await content()
  await p.locator('.ed-props .ed-autofit-refit').click(); await p.waitForTimeout(250)
  const m1 = await el('m')
  ok(m1.fontSize < 40 && m1.fontSize > 24 && m1.h === 460 && m1.autofit.base === 40, `Fit now fits it (${m1.fontSize}), box and base unchanged`)
  const g12 = await geom('m')
  ok(!!g12 && g12.overBy <= 2, 'and the rendered text sits inside the box')
  ok(await p.locator('.ed-props .ed-autofit-stale').count() === 0, 'the warning is gone')
  await undo()
  ok(await content() === before12, 'one undo takes it back')

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
