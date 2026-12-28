// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces maths in the BUILT shell, in Chromium, with trusted input.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-math-browser.mjs
//   SHOTS=/some/dir node scripts/test-spaces-math-browser.mjs   (also screenshots, light and dark)
//
// WHAT THIS PROVES — every assertion about drawing is a MEASUREMENT
// (getBoundingClientRect), never a read-back of a style or a class:
//   1. a `math` block draws its formula with a real size, and an inline `$…$`
//      in a paragraph draws as a chip whose light text is still the source,
//      while "costs $5 and $10" stays prose;
//   2. the / menu inserts an Equation; typing TeX goes into the model as
//      escaped text and the formula redraws; a broken formula shows its source
//      and a "Not rendered" hint and throws nothing; ⌘Z takes the typing back
//      in ONE step and the insert in one more;
//   3. ⏎ leaves the source for a new line; typing `$x^2$` draws the chip on
//      the closing `$` with the model unchanged; a price never becomes maths;
//   4. ⇧⌘E turns a selection into `$…$` in one undo step;
//   5. clicking a chip unfolds it back to text; leaving the block redraws it;
//      ⌫ at the start of an equation's source never merges it into the line above;
//   6. the reading view draws only the maths (no source field anywhere), and
//      a save writes the source and never a chip.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg, detail) {
  checks++
  if (cond) { console.log(`  ok    ${msg}`); return }
  failures++
  console.log(`  FAIL  ${msg}${detail !== undefined ? `\n          ${JSON.stringify(detail)}` : ''}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const SHOTS = process.env.SHOTS || ''
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const FIXTURE = {
  format: 'bento/spaces', version: 1, docId: 'math-browser-rig', title: 'Maths', home: 'p1',
  pages: [{ id: 'p1', title: 'Maths', blocks: [
    { id: 'b1', type: 'p', html: 'Euler wrote $e^{i\\pi} + 1 = 0$ and it costs $5 and $10.' },
    { id: 'b2', type: 'math', html: '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}' },
    { id: 'b3', type: 'p', html: 'Let y = mx + b here' },
    { id: 'b4', type: 'math', html: '\\begin{aligned} a &amp;= b + c \\\\ &amp;&lt; d \\end{aligned}' },
    { id: 'b5', type: 'p', html: 'Last line' },
    { id: 'bt', type: 'table', html: '', rows: [['area', '$\\pi r^2$'], ['price', '$5 and $10']], cols: [1, 1], colAlign: ['', ''], header: false },
  ] }],
}

const blocks = (page) => page.evaluate(() => window.bento.doc.pages[0].blocks.map((b) => ({ id: b.id, type: b.type, html: b.html })))
const box = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { w: r.width, h: r.height, x: r.x, y: r.y }
}, sel)
const settle = (page, ms = 150) => page.waitForTimeout(ms)
/** caret to the end of a block's text host, by a real click and End */
async function caretToEnd(page, id) {
  await page.click(`[data-edit="${id}"]`)
  await page.keyboard.press('End')
  await settle(page, 80)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const scheme of ['light', 'dark']) {
    console.log(`\n=== ${scheme} ===`)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: scheme, locale: 'en-US' })
    await ctx.route(/^https?:/, (r) => r.abort())
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.accept())
    await page.goto(SHELL)
    await page.waitForFunction(() => window.bento?.doc)
    ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (animation frames run)')
    assert(await page.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(FIXTURE)), 'fixture loads')
    await settle(page, 300)

    // ---- 1. drawn, measured
    const disp = await box(page, '[data-block-id="b2"] .sp-math-view math')
    ok(!!disp && disp.w > 60 && disp.h > 20, 'a math block draws its formula with a real size', disp)
    const aligned = await box(page, '[data-block-id="b4"] .sp-math-view math')
    ok(!!aligned && aligned.h > 30, 'an aligned environment draws on two rows', aligned)
    const chips = await page.evaluate(() => [...document.querySelectorAll('[data-edit="b1"] .sp-imath')].map((c) => {
      const r = c.getBoundingClientRect()
      return { text: c.textContent, w: r.width, h: r.height, shadow: !!c.shadowRoot?.querySelector('math') }
    }))
    ok(chips.length === 1 && chips[0].text === '$e^{i\\pi} + 1 = 0$' && chips[0].shadow && chips[0].w > 30,
      'one inline chip: its light text is the source, its drawing is in the shadow root', chips)
    ok(await page.evaluate(() => document.querySelector('[data-edit="b1"]').textContent.includes('costs $5 and $10.')),
      '"costs $5 and $10" stays prose')
    const cell = await page.evaluate(() => [...document.querySelectorAll('[data-block-id="bt"] td')].map((td) => ({
      chips: [...td.querySelectorAll('.sp-imath')].map((c) => c.getBoundingClientRect().width), text: td.textContent })))
    ok(cell[1]?.chips.length === 1 && cell[1].chips[0] > 10 && cell[3]?.chips.length === 0 && cell[3].text === '$5 and $10',
      'a table cell draws its formula, and its price stays prose', cell)
    const src2 = await box(page, '[data-block-id="b2"] .sp-math-edit')
    ok(!!src2 && src2.w <= 1 && src2.h <= 1, 'the source field is collapsed while the block does not have focus', src2)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `math-1-${scheme}.png`) })

    // ---- 2. the / menu, typing, a broken formula, undo
    await caretToEnd(page, 'b5')
    await page.keyboard.press('Enter')
    await settle(page, 250)
    await page.keyboard.type('/')
    await page.waitForSelector('.sp-pop .sp-find')
    await page.keyboard.type('equation')
    await settle(page, 100)
    ok(await page.evaluate(() => !!document.querySelector('.sp-pop [data-insert="math"]')), 'the / menu lists Equation')
    await page.keyboard.press('Enter')
    await settle(page, 250)
    let bs = await blocks(page)
    const fresh = bs[bs.findIndex((b) => b.id === 'b5') + 1]
    ok(fresh.type === 'math' && fresh.html === '', 'Enter in the / menu makes an empty Equation', fresh)
    const edit = await box(page, `[data-block-id="${fresh.id}"] .sp-math-edit`)
    ok(!!edit && edit.h > 30 && edit.w > 200, 'its source field is open, with the focus in it', edit)
    ok(await page.evaluate((id) => document.activeElement?.dataset.edit === id, fresh.id), 'the caret is in the source')
    await page.keyboard.type('\\frac{a}{b} < c')
    await settle(page, 200)
    bs = await blocks(page)
    ok(bs.find((b) => b.id === fresh.id).html === '\\frac{a}{b} &lt; c', 'the model holds the source as escaped text', bs.find((b) => b.id === fresh.id))
    const drawn = await box(page, `[data-block-id="${fresh.id}"] .sp-math-view math`)
    ok(!!drawn && drawn.w > 20 && drawn.h > 20, 'the formula redraws as it is typed (a fraction is tall)', drawn)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `math-2-${scheme}.png`) })
    await page.keyboard.type(' + \\frac{')
    await settle(page, 200)
    const bad = await page.evaluate((id) => {
      const v = document.querySelector(`[data-block-id="${id}"] .sp-math-view`)
      const h = document.querySelector(`[data-block-id="${id}"] .sp-math-hint`)
      return { bad: v.classList.contains('sp-math-bad'), shown: v.textContent, hint: h.hidden ? '' : h.textContent, math: !!v.querySelector('math') }
    }, fresh.id)
    ok(bad.bad && !bad.math && bad.shown === '\\frac{a}{b} < c + \\frac{' && /^Not rendered: /.test(bad.hint),
      'a broken formula shows its source as typed and says why', bad)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `math-3-${scheme}.png`) })
    await page.keyboard.press('ControlOrMeta+z')
    await settle(page, 250)
    bs = await blocks(page)
    ok(bs.find((b) => b.id === fresh.id)?.html === '' && bs.find((b) => b.id === fresh.id)?.type === 'math', '⌘Z takes the typing back in one step', bs.find((b) => b.id === fresh.id))
    await page.keyboard.press('ControlOrMeta+z')
    await settle(page, 250)
    bs = await blocks(page)
    ok(bs.find((b) => b.id === fresh.id)?.type === 'p', '…and ⌘Z again takes the insert back', bs.find((b) => b.id === fresh.id))
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await settle(page, 250)

    // ---- 3. ⏎ leaves; a typed formula draws on its closing `$`; a price does not
    await page.click(`[data-block-id="${fresh.id}"] .sp-math-view`)
    await settle(page)
    await page.keyboard.type('E = mc^2')
    await page.keyboard.press('Enter')
    await settle(page, 250)
    bs = await blocks(page)
    const after = bs[bs.findIndex((b) => b.id === fresh.id) + 1]
    ok(after && after.type === 'p' && await page.evaluate((id) => document.activeElement?.dataset.edit === id, after.id),
      '⏎ in the source goes on to a new line after the equation', after)
    const closed = await box(page, `[data-block-id="${fresh.id}"] .sp-math-edit`)
    ok(!!closed && closed.h <= 1, '…and the source field closes behind it', closed)
    await page.keyboard.type('So $x^2$')
    await settle(page, 120)
    const live = await page.evaluate((id) => {
      const c = document.querySelector(`[data-edit="${id}"] .sp-imath`)
      return c ? { w: c.getBoundingClientRect().width, text: c.textContent, shadow: !!c.shadowRoot } : null
    }, after.id)
    ok(!!live && live.w > 5 && live.text === '$x^2$' && live.shadow, 'the closing `$` draws the formula at once', live)
    await page.keyboard.type(' grows, and it costs $5-$10.')
    await settle(page, 150)
    bs = await blocks(page)
    const typed = bs.find((b) => b.id === after.id).html.replace(/&nbsp;/g, ' ')
    ok(typed === 'So $x^2$ grows, and it costs $5-$10.', 'the model holds the typed text, no chip markup', typed)
    ok(await page.evaluate((id) => document.querySelectorAll(`[data-edit="${id}"] .sp-imath`).length, after.id) === 1,
      'a price typed after it ("$5-$10") never became maths')

    // ---- 4. ⇧⌘E on a selection
    await page.click('[data-edit="b3"]')
    await page.keyboard.press('Home')
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
    for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight')
    await settle(page, 80)
    ok(await page.evaluate(() => getSelection().toString()) === 'y = mx + b', 'selected "y = mx + b"')
    await page.keyboard.press('ControlOrMeta+Shift+e')
    await settle(page, 200)
    bs = await blocks(page)
    ok(bs.find((b) => b.id === 'b3').html === 'Let $y = mx + b$ here', '⇧⌘E wraps the selection as `$…$`', bs.find((b) => b.id === 'b3'))
    const wrapped = await box(page, '[data-edit="b3"] .sp-imath')
    ok(!!wrapped && wrapped.w > 30, '…and draws it', wrapped)
    await page.keyboard.press('ControlOrMeta+z')
    await settle(page, 250)
    bs = await blocks(page)
    ok(bs.find((b) => b.id === 'b3').html === 'Let y = mx + b here', '⌘Z undoes it in one step', bs.find((b) => b.id === 'b3'))
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await settle(page, 250)

    // ---- 5. unfold and redraw
    await page.click('[data-edit="b1"] .sp-imath')
    await settle(page, 120)
    const unfolded = await page.evaluate(() => ({
      chips: document.querySelectorAll('[data-edit="b1"] .sp-imath').length,
      focus: document.activeElement?.dataset.edit,
      text: document.querySelector('[data-edit="b1"]').textContent,
    }))
    ok(unfolded.chips === 0 && unfolded.focus === 'b1' && unfolded.text.includes('$e^{i\\pi} + 1 = 0$'), 'a click unfolds the chip into its text, caret in it', unfolded)
    await page.keyboard.type(' - 1')
    await settle(page, 120)
    await page.click('[data-edit="b5"]')
    await settle(page, 150)
    bs = await blocks(page)
    ok(bs.find((b) => b.id === 'b1').html.startsWith('Euler wrote $e^{i\\pi} + 1 = 0 - 1$'), 'editing inside it edits the source', bs.find((b) => b.id === 'b1'))
    const redrawn = await box(page, '[data-edit="b1"] .sp-imath')
    ok(!!redrawn && redrawn.w > 30, 'leaving the block draws it again', redrawn)

    // ---- 5b. ⌫ at the start of a formula's source keeps the formula
    // (it used to merge the TeX into the paragraph above, like any text block)
    const beforeBs = JSON.stringify(await blocks(page))
    await page.click('[data-block-id="b2"] .sp-math-view')
    await settle(page, 120)
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await settle(page, 250)
    ok(JSON.stringify(await blocks(page)) === beforeBs && await page.evaluate(() => document.activeElement?.dataset.edit) === 'b2',
      '⌫ at the start of an equation\'s source leaves the page as it was, caret still in the source')
    await page.click('[data-edit="b5"]')
    await settle(page, 150)

    // ---- 5b. a line with a formula, cut and pasted back
    const line = await page.evaluate(() => document.querySelector('[data-edit="b1"]').textContent.replace(/\u00a0/g, ' '))
    await page.click('[data-edit="b1"]', { position: { x: 4, y: 6 } })
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+x')
    await settle(page, 120)
    const gone = (await blocks(page)).find((b) => b.id === 'b1').html.replace('<br>', '')
    await page.keyboard.press('ControlOrMeta+v')
    await settle(page, 150)
    const back = await page.evaluate(() => document.querySelector('[data-edit="b1"]').textContent.replace(/\u00a0/g, ' '))
    ok(gone === '' && back === line && back.includes('$e^{i\\pi}'), 'a line cut and pasted back keeps its formula', { gone, line, back })

    // ---- 6. reading view and the saved file
    const saved = await page.evaluate(() => window.bento.serialize())
    const json = saved.match(/<script\b[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)[1]
    ok(!/sp-imath|<math|shadow/i.test(json), 'the saved document carries no chip and no MathML')
    ok(json.includes('\\\\int_0^\\\\infty e^{-x^2}'), 'the saved document carries the TeX source')
    await page.click('.sp-readfab')
    await settle(page, 300)
    const reading = await page.evaluate(() => ({
      on: !!document.querySelector('.sp-reading'),
      edit: document.querySelectorAll('.sp-math-edit, .sp-math-src').length,
      math: [...document.querySelectorAll('.sp-page math')].map((m) => m.getBoundingClientRect().width),
      shadow: [...document.querySelectorAll('.sp-imath')].some((c) => !!c.shadowRoot),
    }))
    ok(reading.on && reading.edit === 0 && reading.math.length >= 4 && reading.math.every((w) => w > 5) && !reading.shadow,
      'the reading view draws only the maths, every formula with a size', reading)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `math-4-${scheme}.png`) })

    ok(errors.length === 0, 'no page errors', errors)
    await ctx.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
