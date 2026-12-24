// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Check accessibility, end to end on the packaged shell.
//
//   npm run build:single --prefix slides && node scripts/test-slides-a11ycheck-browser.mjs
//
// WHAT THIS PROVES (editor/a11ycheck.ts over a11y.ts):
//   1. File ▸ Check accessibility and ⌘K both open the pane — a labelled,
//      non-modal dialog — with the crafted deck's issues counted.
//   2. Contrast is measured on the rendered glyphs (grey text fails, the
//      same text in ink does not).
//   3. A row takes you there: its slide becomes current, its element selected.
//   4. Add alt text opens the collapsed panel on the Format tab, unfolds
//      Export and focuses the field.
//   5. Every fix is ONE undo step, and the list follows the deck live: Mark
//      decorative (alt "", no role=img, the field says Decorative, saved as
//      ""), Use as title, Fix order (pixel-identical slide), Delete, Add
//      legend, Show controls.
//   6. Keys in the pane stay in the pane (an arrow never nudges the
//      selection); Esc closes it and gives focus back.
//   7. A screen reader hears the slide and the selection.
//   8. German chrome is German; a read-only copy lists and navigates, with no
//      fix buttons.
//   9. Not a modal: with the pane open, a click on the canvas gives the
//      canvas its keys back (an arrow nudges, Delete deletes).
//  10. Slides are numbered as the sidebar numbers them: a state is ⤷ n and
//      never shifts the numbers after it.
//  11. A row whose element sits under the pane moves the pane aside.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const SHELL = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwnwEIGBgAHu8D/YQm3LAAAAAASUVORK5CYII='
const base = { rotation: 0, opacity: 1 }
const text = (id, html, o = {}) => ({ id, type: 'text', x: 100, y: 300, w: 600, h: 60, ...base, html, fontSize: 24, fontFamily: 'Inter', fontWeight: 400, color: '#111111', align: 'left', valign: 'top', lineHeight: 1.2, ...o })
const title = (id, html, o = {}) => text(id, html, { y: 40, h: 70, fontSize: 44, role: 'title', ...o })
const slide = (id, elements, o = {}) => ({ id, background: '#ffffff', transition: 'none', notes: '', elements, ...o })
const SLIDES = [
  slide('s1', [title('t1', 'Welcome'), { id: 'im', type: 'image', x: 800, y: 300, w: 200, h: 150, ...base, src: PNG, fit: 'cover', radius: 0 }, text('grey', 'Grey words on white', { color: '#777777', fontSize: 20, y: 500 })]),
  slide('s1b', [title('t1b', 'Welcome, zoomed'), text('es', '', { y: 500 })], { stateOf: 's1' }),
  slide('s2', [text('cand', 'Our plan', { y: 60, h: 60, fontSize: 40 }), text('b2', 'Details follow', { role: 'body', y: 300 })]),
  slide('s3', [{ id: 'card', type: 'shape', shape: 'rect', x: 80, y: 270, w: 700, h: 140, ...base, fill: '#eef3ff', stroke: '#9db4e8', strokeWidth: 2, radius: 12, shadow: { x: 0, y: 8, blur: 12, color: 'rgba(0,0,0,0.25)' } },
    text('ob', 'The body, painted first', { y: 300 }), title('ot', 'Order')]),
  slide('s4', [title('t4', 'Misc'), text('em', ''),
    { id: 'ch', type: 'chart', x: 100, y: 400, w: 400, h: 250, ...base, alt: 'Sales by quarter', option: { xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' }, series: [{ type: 'bar', data: [1, 2] }, { type: 'bar', data: [2, 1] }] } },
    { id: 'md', type: 'media', kind: 'audio', src: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=', x: 700, y: 400, w: 300, h: 60, ...base, autoplay: true }]),
]
const EXPECTED = ['alt:s1:im', 'contrast:s1:grey', 'empty:s1b:es', 'title:s2:', 'order:s3:', 'empty:s4:em', 'color-only:s4:ch', 'autoplay:s4:md']

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  // the Export section folded and the Animate tab chosen: Add alt text must undo both
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-panel-open', JSON.stringify({ Export: false })); localStorage.setItem('bento-panel-tab', JSON.stringify('animate')) } catch {} })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
  await p.evaluate((slides) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = slides
    window.bento.loadDoc(JSON.stringify(d))
  }, SLIDES)
  await p.waitForTimeout(400)
  const keys = () => p.$$eval('.ed-a11y-pane .ed-a11y-row', (rows) => rows.map((r) => r.dataset.key))
  const settle = () => p.waitForTimeout(450) // the pane refreshes 250ms after a change
  const doc = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  const elOf = async (sid, id) => (await doc()).slides.find((s) => s.id === sid).elements.find((e) => e.id === id)
  const undo = async () => { await p.keyboard.press('Control+z'); await settle() }
  const fixBtn = (key, part) => `.ed-a11y-row[data-key="${key}"] [data-part="${part}"]`

  console.log('\n1. opening it\n')
  await p.click('.ed-logo')
  const item = await p.waitForSelector('.ed-file-menu [data-cmd="a11y-check"]', { state: 'visible', timeout: 5000 }).catch(() => null)
  ok(!!item, 'the File menu has Check accessibility')
  if (!item) throw new Error('no Check accessibility in the File menu: nothing further to drive')
  await item.click()
  await p.waitForSelector('.ed-a11y-pane')
  const pane = await p.evaluate(() => {
    const el = document.querySelector('.ed-a11y-pane')
    const h = document.getElementById(el.getAttribute('aria-labelledby'))
    return { role: el.getAttribute('role'), modal: el.getAttribute('aria-modal'), heading: h?.textContent, count: el.querySelector('.ed-a11y-count')?.textContent, inCanvas: !!el.closest('.ed-canvas-wrap'), w: el.getBoundingClientRect().width, focus: el.contains(document.activeElement) }
  })
  ok(pane.role === 'dialog' && pane.modal === 'false' && pane.heading === 'Check accessibility', `File ▸ Check accessibility opens a labelled, non-modal dialog (${JSON.stringify(pane)})`)
  ok(pane.inCanvas && pane.w > 200 && pane.focus, 'it sits over the canvas and takes focus')
  const k1 = await keys()
  ok(JSON.stringify(k1) === JSON.stringify(EXPECTED), `the crafted deck's issues, by slide then severity (${k1.join(' ')})`)
  ok(pane.count === `Issues: ${EXPECTED.length}`, `the count reads "Issues: ${EXPECTED.length}" (${pane.count})`)
  const ratio = await p.$eval('[data-key="contrast:s1:grey"] .ed-a11y-msg', (n) => n.textContent)
  ok(/^Contrast 4\.4\d:1 · Fails$/.test(ratio), `contrast measured on the rendered glyphs: #777 on white (${ratio})`)
  const groups = await p.$$eval('.ed-a11y-slide', (b) => b.map((x) => x.textContent))
  ok(groups.join('|') === 'Slide 1 · Welcome|⤷ 1 · Welcome, zoomed|Slide 2|Slide 3 · Order|Slide 4 · Misc', `grouped under each slide, with its title (${groups.join('|')})`)

  if (process.env.A11Y_SHOTS) writeFileSync(join(process.env.A11Y_SHOTS, 'pane.png'), await p.locator('.ed-a11y-pane').screenshot())
  console.log('\n2. a row takes you there\n')
  await p.click('[data-key="alt:s1:im"] [data-part="go"]')
  await p.waitForTimeout(150)
  await p.click('[data-key="order:s3:"] [data-part="go"]')
  await p.waitForTimeout(150)
  ok((await p.evaluate(() => window.bento.selection)).length === 0 && (await p.evaluate(() => document.querySelector('.ed-stage-scale .bento-slide')?.dataset.slideId)) === 's3', 'a slide-level row shows its slide')
  const liveS3 = await p.$eval('.ed-sr-live', (n) => n.textContent)
  ok(/^Slide 3 — Order/.test(liveS3), `the announcer numbers slides as the sidebar does: the state before it does not count (${liveS3})`)
  await p.click('[data-key="alt:s1:im"] [data-part="go"]')
  await p.waitForTimeout(200)
  const nav = await p.evaluate(() => ({ sel: window.bento.selection, slide: document.querySelector('.ed-stage-scale .bento-slide')?.dataset.slideId, focusInPane: !!document.activeElement?.closest('.ed-a11y-pane') }))
  ok(nav.slide === 's1' && nav.sel.join() === 'im' && nav.focusInPane, `the alt row shows slide 1 with the picture selected, focus kept in the pane (${JSON.stringify(nav)})`)
  const live = await p.$eval('.ed-sr-live', (n) => n.textContent)
  ok(/Slide 1 — Welcome/.test(live) && /Image/.test(live), `a screen reader hears the slide and the selection (${live})`)
  // keys inside the pane stay there: an arrow moves focus, never the picture
  const x0 = (await elOf('s1', 'im')).x
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150)
  ok((await elOf('s1', 'im')).x === x0 && (await p.evaluate(() => !!document.activeElement?.closest('.ed-a11y-pane'))), 'arrow keys in the pane never nudge the selected element')

  console.log('\n2b. not a modal: the canvas keeps its keys\n')
  // a real click on the grey text, the pane still open and focused
  // (the pane may have moved aside to the start corner for the picture: click the text where the pane is not)
  const gb = await p.$eval('.ed-stage-scale [data-el-id="grey"]', (n) => {
    const r = n.getBoundingClientRect(), q = document.querySelector('.ed-a11y-pane').getBoundingClientRect()
    const y = r.top + r.height / 2
    for (let x = r.right - 10; x > r.left; x -= 20) if (x < q.left || x > q.right || y < q.top || y > q.bottom) return { x, y }
    return { x: r.right - 10, y }
  })
  await p.mouse.click(gb.x, gb.y); await p.waitForTimeout(200)
  const gx0 = (await elOf('s1', 'grey')).x
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150)
  const canvasKeys = await p.evaluate(() => ({ sel: window.bento.selection.join(), pane: !!document.querySelector('.ed-a11y-pane'), focusInPane: !!document.activeElement?.closest('.ed-a11y-pane') }))
  ok(canvasKeys.sel === 'grey' && canvasKeys.pane && !canvasKeys.focusInPane && (await elOf('s1', 'grey')).x === gx0 + 1, `after a click on the canvas, ArrowRight nudges the element with the pane open (${gx0} → ${(await elOf('s1', 'grey')).x}, ${JSON.stringify(canvasKeys)})`)
  await p.keyboard.press('Delete'); await p.waitForTimeout(200)
  ok(!(await doc()).slides[0].elements.some((e) => e.id === 'grey'), 'and Delete deletes it')
  await p.keyboard.press('Control+z'); await p.waitForTimeout(100); await p.keyboard.press('Control+z'); await settle()
  ok((await elOf('s1', 'grey'))?.x === gx0 && JSON.stringify(await keys()) === JSON.stringify(EXPECTED), 'two ⌘Z put it back where it was, the list with it')
  await p.click('[data-key="alt:s1:im"] [data-part="go"]'); await p.waitForTimeout(200)

  console.log('\n3. Add alt text\n')
  await p.keyboard.press('Escape'); await p.waitForTimeout(100) // close the pane, collapse the panel, open the pane again
  await p.evaluate(() => document.activeElement?.blur())
  if (!(await p.evaluate(() => document.querySelector('.ed-props').classList.contains('ed-collapsed')))) await p.keyboard.press(']')
  ok(await p.evaluate(() => document.querySelector('.ed-props').classList.contains('ed-collapsed') && !document.querySelector('.ed-a11y-pane')), 'the panel is collapsed and the pane closed')
  await p.keyboard.press('Control+k'); await p.waitForSelector('.ed-cmdk-input')
  await p.keyboard.type('accessib'); await p.waitForTimeout(100)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.ed-a11y-pane')
  ok(true, '⌘K "accessib" Enter opens it too')
  await p.click(fixBtn('alt:s1:im', 'alt-field'))
  await p.waitForTimeout(600)
  const field = await p.evaluate(() => {
    const a = document.activeElement
    const props = document.querySelector('.ed-props')
    const body = a?.closest('.ed-section-body')
    return { focused: !!a?.matches('.ed-a11y-alt'), w: a?.getBoundingClientRect().width ?? 0, tab: props.dataset.tab, open: !props.classList.contains('ed-collapsed'), bodyShown: !!body && getComputedStyle(body).display !== 'none' }
  })
  ok(field.focused && field.w > 0 && field.tab === 'format' && field.open && field.bodyShown, `the panel opens on Format, Export unfolds, the field has focus (${JSON.stringify(field)})`)

  console.log('\n4. Mark decorative — one undo step, live list\n')
  await p.click(fixBtn('alt:s1:im', 'decorative'))
  await settle()
  const dec = await p.evaluate(() => ({ alt: window.bento.doc.slides[0].elements.find((e) => e.id === 'im').alt, role: document.querySelector('.ed-stage-scale [data-el-id="im"]')?.getAttribute('role'), focus: !!document.activeElement?.closest('.ed-a11y-pane'), ph: document.querySelector('.ed-a11y-alt')?.placeholder }))
  ok(dec.alt === '', `alt is "" (${JSON.stringify(dec.alt)})`)
  ok(!(await keys()).includes('alt:s1:im'), 'the row is gone without reopening')
  ok(dec.role === null && dec.focus, 'the canvas picture is not role=img, focus stayed in the pane')
  ok(dec.ph === 'Decorative', `the alt field says Decorative (${dec.ph})`)
  const saved = await p.evaluate(() => {
    const html = window.bento.serialize()
    const m = new DOMParser().parseFromString(html, 'text/html').getElementById('bento-doc')
    return JSON.parse(m.textContent).slides[0].elements.find((e) => e.id === 'im').alt
  })
  ok(saved === '', `the saved file keeps alt "" (${JSON.stringify(saved)})`)
  await undo()
  ok((await elOf('s1', 'im')).alt === undefined && (await keys()).includes('alt:s1:im'), 'ONE ⌘Z: alt is absent again and the row is back')

  console.log('\n5. Use as title\n')
  await p.click(fixBtn('title:s2:', 'use-title'))
  await settle()
  ok((await elOf('s2', 'cand')).role === 'title' && !(await keys()).includes('title:s2:'), 'the candidate becomes the title, the row goes')
  await undo()
  ok((await elOf('s2', 'cand')).role === undefined && (await keys()).includes('title:s2:'), 'one ⌘Z restores it')

  console.log('\n6. Fix order — the slide draws the same\n')
  await p.click('[data-key="order:s3:"] [data-part="go"]')
  await p.waitForTimeout(300)
  await p.evaluate(() => document.activeElement?.blur())
  // the pane floats over the canvas corner: out of the picture while it is taken
  const shot = async () => {
    await p.evaluate(() => { document.querySelector('.ed-a11y-pane').style.visibility = 'hidden' })
    const png = await p.locator('.ed-stage-scale .bento-slide').screenshot({ animations: 'disabled' })
    await p.evaluate(() => { document.querySelector('.ed-a11y-pane').style.visibility = '' })
    if (process.env.A11Y_SHOTS) writeFileSync(join(process.env.A11Y_SHOTS, `order-${Date.now()}.png`), png)
    return png
  }
  const before = await shot()
  await p.click(fixBtn('order:s3:', 'order'))
  await settle()
  await p.evaluate(() => document.activeElement?.blur())
  await p.mouse.move(5, 995); await p.waitForTimeout(200)
  const after = await shot()
  const ids = (await doc()).slides[3].elements.map((e) => e.id).join()
  const order = ids.split(',')
  ok(order.indexOf('ot') < order.indexOf('ob') && order.indexOf('card') < order.indexOf('ob') && !(await keys()).includes('order:s3:'), `the title is read first now, the card still under the body (${ids})`)
  ok(before.equals(after), `the slide is pixel-identical (${before.length} / ${after.length} bytes)`)
  await undo()
  ok((await doc()).slides[3].elements.map((e) => e.id).join() === 'card,ob,ot', 'one ⌘Z restores the old order')

  console.log('\n7. Delete, Add legend, Show controls\n')
  await p.click(fixBtn('empty:s4:em', 'delete')); await settle()
  ok(!(await doc()).slides[4].elements.some((e) => e.id === 'em') && !(await keys()).includes('empty:s4:em'), 'Delete removes the empty text box')
  await p.click(fixBtn('color-only:s4:ch', 'legend')); await settle()
  ok(!!(await elOf('s4', 'ch')).option.legend && !(await keys()).includes('color-only:s4:ch'), 'Add legend gives the chart its legend')
  await p.click(fixBtn('autoplay:s4:md', 'controls')); await settle()
  ok((await elOf('s4', 'md')).controls === true && !(await keys()).includes('autoplay:s4:md'), 'Show controls gives the clip its controls')
  await undo()
  ok((await elOf('s4', 'md')).controls === undefined && !!(await elOf('s4', 'ch')).option.legend, 'one ⌘Z takes back exactly the last fix')
  await undo(); await undo()
  ok(JSON.stringify(await keys()) === JSON.stringify(EXPECTED), 'undoing every fix brings every row back')

  console.log('\n8. Esc gives focus back\n')
  await p.evaluate(() => document.querySelector('.ed-a11y-pane .ed-a11y-x')?.click())
  await p.focus('.ed-logo')
  await p.keyboard.press('Control+k'); await p.waitForSelector('.ed-cmdk-input'); await p.keyboard.type('accessib'); await p.waitForTimeout(100); await p.keyboard.press('Enter')
  await p.waitForSelector('.ed-a11y-pane')
  const sel0 = await p.evaluate(() => window.bento.selection.join())
  await p.keyboard.press('Escape'); await p.waitForTimeout(150)
  const esc = await p.evaluate(() => ({ gone: !document.querySelector('.ed-a11y-pane'), focus: document.activeElement?.className ?? '', sel: window.bento.selection.join() }))
  ok(esc.gone && esc.sel === sel0 && esc.focus.includes('ed-logo'), `Esc closes the pane, gives focus back to where it was and leaves the selection alone (${JSON.stringify(esc)})`)

  console.log('\n8b. the pane moves aside from what a row selects\n')
  // narrow the window until the picture on slide 1 sits under the pane's corner
  await p.setViewportSize({ width: 1100, height: 760 }); await p.waitForTimeout(300)
  await p.evaluate(() => document.activeElement?.blur())
  await p.keyboard.press('Control+k'); await p.waitForSelector('.ed-cmdk-input'); await p.keyboard.type('accessib'); await p.waitForTimeout(100); await p.keyboard.press('Enter')
  await p.waitForSelector('.ed-a11y-pane')
  const overlap = () => p.evaluate(() => {
    const a = document.querySelector('.ed-a11y-pane').getBoundingClientRect(), b = document.querySelector('.ed-stage-scale [data-el-id="im"]').getBoundingClientRect()
    return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  })
  await p.click('[data-key="contrast:s1:grey"] [data-part="go"]'); await p.waitForTimeout(250)
  const under = await overlap()
  await p.click('[data-key="alt:s1:im"] [data-part="go"]'); await p.waitForTimeout(250)
  const clear = await overlap()
  ok(under > 0 && clear === 0, `the picture sat under the pane (${Math.round(under)}px²); going to it moves the pane aside (${Math.round(clear)}px²)`)
  await p.keyboard.press('Escape'); await p.waitForTimeout(100)
  await p.setViewportSize({ width: 1600, height: 1000 }); await p.waitForTimeout(200)

  console.log('\n9. German\n')
  const de = await ctx.newPage()
  de.on('pageerror', (e) => errors.push(e.message))
  await de.addInitScript(() => { try { localStorage.setItem('bento-lang', JSON.stringify('de')) } catch {} })
  await de.goto('file://' + SHELL)
  await de.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
  if (await de.evaluate(() => window.bento.i18n.locale() !== 'de')) await de.evaluate(() => window.bento.i18n.setLocale('de'))
  await de.waitForTimeout(300)
  await de.evaluate(() => document.activeElement?.blur())
  await de.keyboard.press('Control+k'); await de.waitForSelector('.ed-cmdk-input'); await de.keyboard.type('barriere'); await de.waitForTimeout(100); await de.keyboard.press('Enter')
  await de.waitForSelector('.ed-a11y-pane')
  const head = await de.$eval('.ed-a11y-pane h2', (h) => h.textContent)
  ok(head === 'Barrierefreiheit überprüfen', `the pane speaks German (${head})`)
  await de.close()

  console.log('\n10. a read-only copy\n')
  const live0 = await p.evaluate((slides) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.slides = slides; d.collab = { role: 'reader', on: false }; return d }, SLIDES)
  const shell = readFileSync(SHELL, 'utf8')
  const open = '<script type="application/bento+json" id="bento-doc">'
  const at = shell.indexOf(open) + open.length
  const file = join(mkdtempSync(join(tmpdir(), 'bento-a11y-')), 'reader.bento.html')
  writeFileSync(file, shell.slice(0, at) + JSON.stringify(live0).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
  const r = await ctx.newPage()
  r.on('pageerror', (e) => errors.push(e.message))
  await r.goto('file://' + file)
  await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
  ok(await r.evaluate(() => document.body.classList.contains('ed-reader')), 'the reader copy is in reader mode')
  await r.evaluate(() => document.activeElement?.blur())
  await r.keyboard.press('Control+k'); await r.waitForSelector('.ed-cmdk-input'); await r.keyboard.type('accessib'); await r.waitForTimeout(100); await r.keyboard.press('Enter')
  await r.waitForSelector('.ed-a11y-pane')
  const ro = await r.evaluate(() => ({ rows: document.querySelectorAll('.ed-a11y-row').length, fixes: document.querySelectorAll('.ed-a11y-fix').length }))
  ok(ro.rows === EXPECTED.length && ro.fixes === 0, `the reader sees every row and no fix button (${JSON.stringify(ro)})`)
  await r.click('[data-key="alt:s1:im"] [data-part="go"]'); await r.waitForTimeout(200)
  ok((await r.evaluate(() => window.bento.selection.join())) === 'im', 'and can still go to each one')
  await r.close()

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} catch (e) {
  // a flow that stops part way is a failed row, never a silent crash
  ok(false, `the flow ran to its end (${String(e?.message ?? e).split('\n')[0]})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
