// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The inspector fits its column, in the longest languages, across the whole showcase deck.
//
//   npm run build:single --prefix slides && node scripts/test-slides-inspector-look-browser.mjs
//
// WHAT THIS PROVES, at the panel's default width (264px), in en, pt and de,
// for every element of every showcase slide and each slide itself, on all
// three tabs:
//   1. no visible control reaches past the panel's edge (the first audit
//      measured the bullet buttons 75px past it);
//   2. no dropdown cuts off its chosen value while a wider layout was there:
//      a row too narrow for it gives the dropdown the full width, caption
//      above (a value longer than the whole panel may then ellipsise);
//   3. align and order are ONE toolbar of icon buttons on top, each with a
//      hint; match-size and group join for two or more, even gaps for three;
//   4. a numeric pair carries its label inside the field (X 96), Penpot-style;
//   5. colours: swatch · hex · %, a typed hex is the colour; Stroke comes and
//      goes from its header's + and −; the theme's colours sit behind a
//      palette button, NAMED, and a colour taken from them shows its name in
//      the field (it follows the theme) until it is detached;
//   6. page sizes are tiles drawn at their proportions, one click each;
//      Custom opens W and H, held to 320–4000; its caption reads in full in
//      every catalog's language.
import { readFileSync, readdirSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { refusePointerLock } from './lib/rig-no-pointer-lock.mjs'
import { cases, visible } from './lib/rig-parallel.mjs'
// every catalog's word for Custom, as the tile shows it (no ellipsis)
const I18N = new URL('../slides/src/i18n/', import.meta.url)
const CUSTOM_WORDS = [...readdirSync(I18N).filter((f) => f.endsWith('.ts') && f !== 'packed.ts').map((f) => new URL(f, I18N)), ...readdirSync(new URL('packs/', I18N)).map((f) => new URL(`packs/${f}`, I18N))]
  .map((u) => /"Custom…":\s*"([^"]*)"/.exec(readFileSync(u, 'utf8'))?.[1]).filter(Boolean).map((w) => w.replace(/…$/, ''))

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // each locale is its own context, and most of its time is waiting on frames,
  // so the locales run side by side (lib/rig-parallel.mjs)
  await cases(['en-US', 'pt-BR', 'de-DE'], async (locale, ok) => {
    const tag = `[${locale}]`
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale })
    await ctx.route(/^https?:/, (r) => r.abort())
    await refusePointerLock(ctx) // see scripts/lib/rig-no-pointer-lock.mjs
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
    const width = await p.evaluate(() => Math.round(document.querySelector('.ed-props').getBoundingClientRect().width))

    const over = new Set(), cut = new Set(), lap = new Set()
    // the walk runs inside the page: a click on a layer row or a tab rebuilds the
    // inspector synchronously (store events, panels.ts rebuild); two animation
    // frames then let what settles after layout (ResizeObserver, fitTabNames) run
    // before each measurement
    ok(await visible(p), `${tag} the page is visible: its animation frames run`)
    const walk = (ids) => p.evaluate(async (ids) => {
      const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const measure = () => {
        const h = document.querySelector('.ed-props'), pr = h.getBoundingClientRect()
        const name = (c) => (c.closest('.ed-row')?.firstElementChild?.textContent || c.textContent || c.tagName).trim().slice(0, 32)
        const o = [...h.querySelectorAll('button, select, input, span, label, p')].filter((c) => c.offsetParent && c.getBoundingClientRect().right > pr.right - 1).map(name)
        const m = document.createElement('canvas').getContext('2d')
        // a value longer than the whole panel may ellipsise — once it HAS the full width
        const t = [...h.querySelectorAll('select')].filter((s) => s.offsetParent && !s.parentElement.classList.contains('ed-row-stack')).filter((s) => {
          m.font = getComputedStyle(s).font
          return m.measureText(s.options[s.selectedIndex]?.text ?? '').width > s.clientWidth - 20
        }).map((s) => `${name(s)}: ${s.options[s.selectedIndex]?.text}`)
        // an in-field label must end before its value starts (pt 'Desfoque atrás' once ran into its 0)
        const lap = [...h.querySelectorAll('.ed-mini')].filter((x) => x.offsetParent).filter((x) => {
          const sp = x.querySelector(':scope > span'), inp = x.querySelector('input')
          if (!sp || !inp) return false
          const l = sp.getBoundingClientRect(), f = inp.getBoundingClientRect()
          return l.right > f.left + parseFloat(getComputedStyle(inp).paddingLeft) + 0.5
        }).map((x) => x.querySelector(':scope > span').textContent)
        return { o, t, lap }
      }
      const out = { o: [], t: [], lap: [], missing: 0, measured: 0 }
      for (const id of ids) {
        if (id) {
          const row = document.querySelector(`.ed-layer[data-id="${id}"]`)
          if (!row) { out.missing++; continue }
          row.click()
        }
        await frames()
        for (const tab of document.querySelectorAll('.ed-props .ed-tabs [role=tab]')) {
          tab.click()
          await frames()
          const r = measure()
          out.o.push(...r.o); out.t.push(...r.t); out.lap.push(...r.lap); out.measured++
        }
      }
      return out
    }, ids)
    const n = await p.evaluate(() => window.bento.doc.slides.length)
    let missing = 0, measured = 0
    for (let s = 0; s < n; s++) {
      await p.locator('.ed-sidebar .ed-thumb').nth(s).evaluate((x) => x.click()); await p.waitForTimeout(120)
      const ids = await p.evaluate((s) => window.bento.doc.slides[s].elements.map((e) => e.id), s)
      // the slide itself (Escape: nothing selected), then each element
      await p.keyboard.press('Escape')
      const r = await walk([null, ...ids])
      r.o.forEach((x) => over.add(x)); r.t.forEach((x) => cut.add(x)); r.lap.forEach((x) => lap.add(x))
      missing += r.missing; measured += r.measured
    }
    ok(missing === 0 && measured > 300, `${tag} every element's layer row was there to click, every tab measured (${measured} measurements)`)
    ok(width <= 270, `${tag} measured at the default width (${width}px)`)
    ok(over.size === 0, `${tag} nothing reaches past the panel's edge${over.size ? ': ' + [...over].join(' | ') : ''}`)
    ok(cut.size === 0, `${tag} no dropdown cuts off its value${cut.size ? ': ' + [...cut].join(' | ') : ''}`)
    ok(lap.size === 0, `${tag} no in-field label runs into its value${lap.size ? ': ' + [...lap].join(' | ') : ''}`)

    if (locale === 'en-US') {
      // a fresh slide with three boxes, for the Arrange kit and the numeric fields
      await p.evaluate(() => {
        const d = JSON.parse(JSON.stringify(window.bento.doc))
        const box = (id, x) => ({ id, type: 'shape', shape: 'rect', x, y: 200, w: 160, h: 100, rotation: 0, opacity: 1, fill: '#5E7699' })
        d.slides = [{ id: 's1', background: '#ffffff', notes: '', elements: [box('a', 100), box('b', 500), box('c', 900)] }]
        window.bento.loadDoc(JSON.stringify(d))
      })
      await p.waitForTimeout(400)
      const pick = (ids) => p.evaluate((ids) => { for (const [i, id] of ids.entries()) document.querySelector(`.ed-layer[data-id="${id}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: i > 0 })) }, ids)
      await p.locator('.ed-props .ed-tabs [role=tab]').first().click()
      const kit = () => p.$$eval('.ed-props .ed-layer-block .ed-toolbar .ed-tool', (bs) => ({
        n: bs.length, icons: bs.every((b) => b.querySelector('svg') && !b.textContent.trim() && b.title && b.getAttribute('aria-label')),
        rows: new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size,
        // every tool reachable: inside the panel's content box and clear of every other
        clear: (() => {
          const host = document.querySelector('.ed-props').getBoundingClientRect()
          const rs = bs.map((b) => b.getBoundingClientRect())
          return rs.every((r, i) => r.left >= host.left && r.right <= host.right &&
            rs.every((o, j) => j === i || r.right <= o.left + 0.5 || o.right <= r.left + 0.5 || r.bottom <= o.top + 0.5 || o.bottom <= r.top + 0.5))
        })(),
      }))
      await pick(['a']); await p.waitForTimeout(200)
      let k = await kit()
      ok(k.icons, 'every toolbar button is an icon with a hint and a name')
      ok(k.n === 9 && k.rows === 1 && k.clear, `one element: align, flip and the order menu on ONE line, none covered (${k.n} tools, ${k.rows} lines)`)
      await pick(['a', 'b']); await p.waitForTimeout(200)
      k = await kit()
      // a, b and c are shapes, so the four vector booleans join too (vector-bool.ts)
      ok(k.n === 16 && k.clear, `two: match width/height, Group and the four booleans join, none covered (${k.n})`)
      await pick(['a', 'b', 'c']); await p.waitForTimeout(200)
      k = await kit()
      ok(k.n === 18 && k.clear, `three: even gaps join them, none covered or out of the panel (${k.n})`)
      await pick(['a']); await p.waitForTimeout(200)
      const inside = await p.evaluate(() => {
        const m = [...document.querySelectorAll('.ed-props .ed-mini')].find((x) => x.querySelector('span')?.textContent === 'X')
        if (!m) return false
        // inside the INPUT's own box (which keeps THE FIELD's look, #729), and
        // clear of the value, which starts after the label
        const inp = m.querySelector('input'), f = inp.getBoundingClientRect(), l = m.querySelector('span').getBoundingClientRect()
        return l.left >= f.left && l.right <= f.right && l.top >= f.top && l.bottom <= f.bottom &&
          parseFloat(getComputedStyle(inp).paddingLeft) >= l.right - f.left
      })
      ok(inside, 'a numeric pair carries its label inside the field')

      // the colour field: swatch · hex · % — a typed hex is the colour
      await p.locator('.ed-props .ed-tabs [role=tab]').first().click()
      const fill = () => p.evaluate(() => window.bento.doc.slides[0].elements[0].fill)
      const row = p.locator('.ed-props .ed-section[data-key="Fill"] + .ed-section-body')
      const hex = row.locator('.ed-color-hex')
      ok(await hex.count() === 1 && /^[0-9a-f]{6}$/.test(await hex.inputValue()), `the Fill section shows its hex value (${await hex.inputValue()})`)
      await hex.fill('ff0000'); await hex.press('Enter'); await p.waitForTimeout(200)
      ok((await fill()).toLowerCase() === '#ff0000', `typing a hex sets the colour (${await fill()})`)
      await hex.fill('0f0'); await hex.press('Enter'); await p.waitForTimeout(200)
      ok((await fill()).toLowerCase() === '#00ff00', 'a three-digit hex is understood')
      await hex.fill('nope'); await hex.press('Enter'); await p.waitForTimeout(200)
      ok((await fill()).toLowerCase() === '#00ff00' && await row.locator('.ed-color-hex').inputValue() === '00ff00', 'nonsense is refused and the field shows the colour again')
      // Stroke is added from its header's +, and removed from its row's − (Figma's)
      const strokeHead = p.locator('.ed-props .ed-section[data-key="Stroke"]')
      ok(await strokeHead.locator('.ed-sec-act:not(.ed-sec-cat)').getAttribute('aria-label') === 'Add stroke', 'a box with no stroke offers + Add stroke on the header')
      await strokeHead.locator('.ed-sec-act:not(.ed-sec-cat)').click(); await p.waitForTimeout(250)
      ok((await p.evaluate(() => window.bento.doc.slides[0].elements[0].strokeWidth)) > 0, 'and + adds one')
      const stroke = p.locator('.ed-props .ed-section[data-key="Stroke"] + .ed-section-body')
      const pct = stroke.locator('.ed-color-alpha .ed-unit')
      const before = await stroke.locator('.ed-color-alpha input').inputValue()
      const b = await pct.boundingBox()
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x - 40, b.y + b.height / 2, { steps: 6 }); await p.mouse.up()
      await p.waitForTimeout(250)
      const after = await p.locator('.ed-props .ed-section[data-key="Stroke"] + .ed-section-body .ed-color-alpha input').inputValue()
      ok(+after < +before, `the % inside the field scrubs the opacity (${before} → ${after})`)
      // 0% is still a stroke. It used to read as "no stroke": the row went and
      // only "+ Add stroke" was left. A scrub reaches 0 easily (on CI's Chromium
      // this drag does, under pointer lock), which is how this was found: the
      // read of `after` above timed out on a field that was no longer there.
      {
        const alpha = p.locator('.ed-props .ed-section[data-key="Stroke"] + .ed-section-body .ed-color-alpha input')
        await alpha.fill('0'); await alpha.press('Enter'); await p.waitForTimeout(250)
        const at0 = await p.evaluate(() => ({ field: document.querySelector('.ed-props .ed-section[data-key="Stroke"] + .ed-section-body .ed-color-alpha input')?.value ?? null, width: window.bento.doc.slides[0].elements[0].strokeWidth }))
        ok(at0.field === '0' && at0.width > 0, `a stroke at 0% opacity keeps its row and its weight (${JSON.stringify(at0)})`)
        ok(await strokeHead.locator('.ed-sec-act:not(.ed-sec-cat)').getAttribute('aria-label') !== 'Add stroke', 'and the header does not offer to add a first stroke over it')
      }
      await p.locator('.ed-props .ed-section[data-key="Stroke"] + .ed-section-body .ed-paint-remove').click(); await p.waitForTimeout(250)
      ok((await p.evaluate(() => window.bento.doc.slides[0].elements[0].strokeWidth)) === 0, 'the row’s − takes the stroke away')

      // theme colours
      const fillBody = p.locator('.ed-props .ed-section[data-key="Fill"] + .ed-section-body')
      ok(await fillBody.locator('.ed-swatch').count() === 0 || !(await fillBody.locator('.ed-palette').isVisible()), 'the theme colours are not strewn above the field')
      // the Fill header's ⠿ (Figma's catalog) — the field carries no button of its own
      await p.locator('.ed-props .ed-section[data-key="Fill"] .ed-sec-cat').click(); await p.waitForTimeout(150)
      const items = p.locator('.ed-tokpick-opt')
      ok(await items.count() >= 3 && (await items.first().textContent()).trim().length > 0, `the Fill ⠿ opens the theme's colours, named (${await items.count()})`)
      await items.nth(2).click(); await p.waitForTimeout(250)
      const linked = await p.evaluate(() => JSON.stringify(window.bento.doc.slides[0].elements[0].themeRefs ?? null))
      const token = p.locator('.ed-props .ed-section[data-key="Fill"] + .ed-section-body .ed-color-token')
      ok(linked !== 'null' && await token.count() === 1, `a theme colour is recorded as one, and the field shows its name (${await token.textContent().catch(() => '')})`)
      await token.locator('.ed-color-detach').click(); await p.waitForTimeout(250)
      ok(await p.evaluate(() => !window.bento.doc.slides[0].elements[0].themeRefs?.fill) && await p.locator('.ed-props .ed-section[data-key="Fill"] + .ed-section-body .ed-color-hex').count() === 1, 'detaching makes it a plain colour again, hex and all')

      // page sizes
      await p.keyboard.press('Escape'); await p.mouse.click(5, 500); await p.waitForTimeout(250)
      const tiles = p.locator('.ed-props .ed-page-tile')
      const shapes = await tiles.evaluateAll((bs) => bs.map((b) => { const r = b.querySelector('.ed-page-shape').getBoundingClientRect(); return Math.round(r.width / r.height * 100) / 100 }))
      ok(await tiles.count() === 7 && shapes[0] > 1.7 && shapes[3] < 0.6, `seven tiles, each drawn at its proportions (${shapes.join(' ')})`)
      await tiles.nth(1).click(); await p.waitForTimeout(250)
      ok(await p.evaluate(() => `${window.bento.doc.size.width}x${window.bento.doc.size.height}`) === '960x720', 'one click sets 4:3')
      ok(await p.locator('.ed-props .ed-page-tile[aria-checked="true"]').getAttribute('aria-label') === 'Classic 4:3', 'and the tile shows it is chosen')
      await tiles.last().click(); await p.waitForTimeout(150)
      const wField = p.locator('.ed-props .ed-page-tiles + .ed-grid2 .ed-mini').first()
      ok(await wField.isVisible(), 'Custom opens W and H')
      const wb = await wField.locator('span').boundingBox()
      await p.mouse.move(wb.x + 3, wb.y + wb.height / 2); await p.mouse.down(); await p.mouse.move(wb.x - 2000, wb.y + wb.height / 2, { steps: 40 })
      ok(+(await wField.locator('input').inputValue()) === 320, `a width drag stops at 320 (${await wField.locator('input').inputValue()})`)
      await p.mouse.up(); await p.waitForTimeout(250)
      ok(await p.evaluate(() => window.bento.doc.size.width) === 320, 'and the deck agrees')
    }
    if (locale === 'de-DE') {
      // the Custom tile reads in full in every language the app carries (de
      // 'Benutzerdefiniert' was cut to 'Ben…'): each catalog's word put in it
      await p.keyboard.press('Escape'); await p.mouse.click(5, 500); await p.waitForTimeout(250)
      await p.locator('.ed-props .ed-tabs [role=tab]').first().click(); await p.waitForTimeout(150)
      const cut = await p.evaluate((words) => {
        const cap = document.querySelector('.ed-props .ed-page-tile:last-child > span:last-child')
        if (!cap?.clientWidth) return ['(the tile is not showing)']
        const keep = cap.textContent
        const bad = words.filter((w) => { cap.textContent = w; return cap.scrollWidth > cap.clientWidth + 0.5 })
        cap.textContent = keep
        return bad
      }, CUSTOM_WORDS)
      ok(CUSTOM_WORDS.length > 20 && !cut.length, `the Custom tile reads in full in all ${CUSTOM_WORDS.length} languages${cut.length ? ` (cut: ${cut.join(', ')})` : ''}`)
    }
    ok(errors.length === 0, `${tag} no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  }, { jobs: 3, ok })
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
