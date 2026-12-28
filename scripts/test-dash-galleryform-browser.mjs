// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Gallery and form views in the packaged document, driven with the real mouse
// and keyboard.
//
//   npm run build:single --prefix dash && node scripts/test-dash-galleryform-browser.mjs
//
// WHAT THIS PROVES, on the starter workbook's Pipeline table:
//   1. New view ▸ Gallery draws one card per row, MEASURED: several cards share
//      a row of the layout, each at least the medium width; Small fits more
//      per row; the card's title is the record's primary field;
//   2. Customize cards hides a field from every card (and the file holds it);
//      a cover picked from a column draws the document's own image;
//   3. a card opens the record beside the cards; Open in grid shows the grid
//      with that record's row selected;
//   4. New view ▸ Form asks for every stored field (never the calculated one);
//      Edit form makes Region required and gives Value help text, written to
//      the file; Preview shows them;
//   5. Submit with Region empty refuses with "This field is required." and
//      writes nothing; filled in, Submit appends ONE row typed as the grid
//      types (£1,500 → 1500, 40% → 0.4), the form resets, and one ⌘Z takes
//      the row away;
//   6. a collaborator's edit landing while a field is being typed in does not
//      lose the typing, the caret's field or the other fields' values;
//   7. Enter in a field submits and EVERY field resets, the focused one too
//      (it used to keep text Submit no longer sent, then add a blank row);
//   8. in Edit form, a click straight after typing (the text commits on
//      blur, i.e. on that click's mousedown) is not lost: Required, ↑ and ✕
//      all take on the first click, and the typed text is kept.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
import { NO_NET } from './lib/dash-no-net.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = process.env.DASH_SHELL
  ? new URL(`file://${process.env.DASH_SHELL}`).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
// a 2×2 red PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEJMDKgCwAAvGMEAbS2GLQAAAAASUVORK5CYII='

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: NO_NET })
const errors = []

async function fresh() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForSelector('.dg-h[data-col]')
  await page.waitForTimeout(300)
  return { ctx, page }
}
const pipeline = (page) => page.evaluate(() => {
  const s = window.bento.doc.sheets.find((x) => x.id === 'sheet-pipeline')
  const read = (d, i) => d.enc === 'dict' ? (d.idx[i] === null ? null : d.dict[d.idx[i]]) : d.v[i]
  const n = s.rids.reduce((k, [, c]) => k + c, 0)
  const col = (id) => Array.from({ length: n }, (_, i) => read(s.data[id], i))
  return { n, region: col('region'), owner: col('owner'), stage: col('stage'), value: col('value'), closed: col('closed'), prob: col('prob'), views: s.tableViews ?? null }
})
const newView = async (page, kind) => {
  await page.locator('.dxv-new').click()
  await page.locator(`.dxv-pop [data-kind="${kind}"]`).click()
  await page.waitForTimeout(150)
}
/** card boxes, measured */
const cardBoxes = (page) => page.$$eval('.dxv-gcard', (els) => els.map((e) => {
  const r = e.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}))
const perRow = (boxes) => boxes.filter((b) => Math.abs(b.y - boxes[0].y) < 1).length

try {
  {
    const { ctx, page } = await fresh()
    const data = await pipeline(page)
    console.log('\ngallery')
    await newView(page, 'gallery')
    ok(await page.locator('.dxv-board').isVisible(), 'the gallery covers the grid')
    const boxes = await cardBoxes(page)
    ok(boxes.length === data.n, `one card per row (${boxes.length} cards, ${data.n} rows)`)
    const medium = perRow(boxes)
    ok(medium >= 2, `cards sit side by side, measured (${medium} in the first row)`)
    ok(boxes.every((b) => b.w >= 240 - 0.5 && b.h > 30), `each card is at least the medium width (${Math.round(Math.min(...boxes.map((b) => b.w)))}px)`)
    const titles = await page.$$eval('.dxv-gcard .dxv-card-title', (els) => els.map((e) => e.textContent))
    ok(JSON.stringify(titles) === JSON.stringify(data.region.map((r) => r || 'Untitled record')), 'every card is titled by the record\'s Region, in row order')
    await page.locator('.dxv-size-sel').selectOption('small')
    await page.waitForTimeout(150)
    const small = await cardBoxes(page)
    ok(perRow(small) > medium && small[0].w < boxes[0].w, `Small fits more per row (${perRow(small)} vs ${medium})`)
    ok((await pipeline(page)).views[0].cardSize === 'small', 'and the file holds the size')

    console.log('\ncustomize cards and a cover')
    const hasOwner = () => page.$$eval('.dxv-gcard .dxv-card-k', (els) => els.some((e) => e.textContent === 'Owner'))
    ok(await hasOwner(), 'cards show Owner')
    await page.locator('.dxv-hide').click()
    await page.locator('.dxv-pop input[data-col="owner"]').click()
    await page.waitForTimeout(150)
    await page.keyboard.press('Escape')
    ok(!(await hasOwner()), 'Customize cards ▸ untick Owner takes it off every card')
    ok(JSON.stringify((await pipeline(page)).views[0].hidden) === '["owner"]', 'and the gallery view holds it')
    // the document's own image, keyed by a Region value; picked as the cover
    await page.evaluate((png) => { window.bento.doc.assets = { ...(window.bento.doc.assets || {}), [window.bento.doc.sheets.find((x) => x.id === 'sheet-pipeline').data.region.dict?.[0] ?? 'x']: png } }, PNG)
    await page.locator('.dxv-cover-sel').selectOption('region')
    await page.waitForTimeout(200)
    const covers = await page.$$eval('.dxv-gcard', (els) => els.map((e) => {
      const img = e.querySelector('img.dxv-cover')
      return img ? { w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, nat: img.naturalWidth } : (e.querySelector('.dxv-nocover') ? 'blank' : null)
    }))
    const imgs = covers.filter((c) => c && c !== 'blank')
    ok(imgs.length >= 1 && imgs.every((c) => c.nat === 2 && c.w > 100 && c.h > 50), `a card whose Region names an image draws it across the card (${JSON.stringify(imgs[0])})`)
    ok(covers.every((c) => c !== null), 'every other card keeps a blank cover, so the cards line up')

    console.log('\na card opens its record')
    const third = page.locator('.dxv-gcard').nth(2)
    await third.click()
    await page.waitForTimeout(120)
    ok(await page.locator('.dxv-detail').isVisible(), 'the record opens beside the cards')
    const dts = await page.$$eval('.dxv-detail dt', (els) => els.map((e) => e.textContent))
    ok(dts.includes('Owner') && dts.includes('Weighted'), 'with every field, hidden and calculated ones too')
    ok(await page.locator('.dxv-detail-title').textContent() === data.region[2], 'titled by the record')
    await page.locator('.dxv-detail-open').click()
    await page.waitForTimeout(200)
    ok(!(await page.locator('.dxv-board').isVisible()), 'Open in grid shows the grid')
    ok(await page.locator('.dxv-chip[data-view=""]').getAttribute('aria-pressed') === 'true', 'on All rows')
    const sel = await page.evaluate(() => {
      const c = document.querySelector('.dg-row .dg-cell.dg-cursor, .dg-cursor')
      return c ? c.closest('[data-rid]')?.getAttribute('data-rid') : null
    })
    ok(sel === '3', `with that record's row selected (rid ${sel})`)
    await ctx.close()
  }

  {
    const { ctx, page } = await fresh()
    const before = await pipeline(page)
    console.log('\nform')
    await newView(page, 'form')
    const fields = await page.$$eval('.dxv-ff', (els) => els.map((e) => e.dataset.col))
    ok(JSON.stringify(fields) === '["region","owner","stage","value","closed","prob"]', `every stored field, never the calculated Weighted (${fields.join(',')})`)
    ok(await page.locator('.dxv-ff[data-col="stage"] select').count() === 1, 'Stage, a list, is a choice')
    ok(await page.locator('.dxv-ff[data-col="closed"] input[type="date"]').count() === 1, 'Closed is a date picker')

    console.log('\nedit form')
    await page.locator('.dxv-design-toggle').click()
    await page.waitForTimeout(120)
    await page.locator('.dxv-dfield[data-col="region"] .dxv-dreq input').check()
    await page.waitForTimeout(120)
    await page.locator('.dxv-dfield[data-col="value"] .dxv-dhelp').fill('In pounds')
    await page.locator('.dxv-dfield[data-col="value"] .dxv-dhelp').press('Enter')
    await page.waitForTimeout(120)
    await page.locator('.dxv-design-title').fill('New deal')
    await page.locator('.dxv-design-title').press('Enter')
    await page.waitForTimeout(120)
    const fv = (await pipeline(page)).views[0]
    ok(fv.formTitle === 'New deal', 'the title is written to the view')
    ok(JSON.stringify(fv.formFields?.find((f) => f.col === 'region')) === '{"col":"region","required":true}', 'Region is required')
    ok(fv.formFields?.find((f) => f.col === 'value')?.help === 'In pounds', 'Value has its help text')
    await page.locator('.dxv-design-toggle').click()
    await page.waitForTimeout(120)
    ok(await page.locator('.dxv-form-title').textContent() === 'New deal', 'Preview shows the title')
    ok(await page.locator('.dxv-ff[data-col="region"] .dxv-req').count() === 1, 'and marks Region required')
    ok(await page.locator('.dxv-ff[data-col="value"] .dxv-ff-help').textContent() === 'In pounds', 'and Value\'s help')

    console.log('\nsubmit')
    await page.locator('.dxv-ff[data-col="owner"] input').fill('Quinn')
    await page.locator('.dxv-submit').click()
    await page.waitForTimeout(150)
    ok((await page.locator('.dxv-ff[data-col="region"] .dxv-ff-err').textContent()) === 'This field is required.', 'an empty required field refuses, with the reason')
    ok((await pipeline(page)).n === before.n, 'and nothing is written')
    ok(await page.locator('.dxv-ff[data-col="owner"] input').inputValue() === 'Quinn', 'what was typed is kept')
    ok(await page.evaluate(() => document.activeElement?.closest('.dxv-ff')?.dataset.col) === 'region', 'focus goes to the field to fix')

    // typing survives a collaborator's edit landing mid-word
    await page.keyboard.type('Rig')
    await page.evaluate(() => window.bento.commit({ op: 'setCells', sheet: 'sheet-pipeline', col: 'owner', rids: [1], v: ['Peer'] }))
    await page.waitForTimeout(120)
    await page.keyboard.type(' Bay')
    const rv = await page.locator('.dxv-ff[data-col="region"] input').inputValue()
    ok(rv === 'Rig Bay', 'a peer\'s edit mid-typing loses no keystroke and keeps the caret\'s field')
    ok(await page.locator('.dxv-ff[data-col="owner"] input').inputValue() === 'Quinn', 'nor any other field\'s value')

    await page.locator('.dxv-ff[data-col="stage"] select').selectOption('Won')
    await page.locator('.dxv-ff[data-col="value"] input').fill('£1,500')
    await page.locator('.dxv-ff[data-col="closed"] input').fill('2026-12-21')
    await page.locator('.dxv-ff[data-col="prob"] input').fill('40%')
    await page.locator('.dxv-submit').click()
    await page.waitForTimeout(200)
    const after = await pipeline(page)
    ok(after.n === before.n + 1, `Submit appends one row (${before.n} → ${after.n})`)
    const i = after.n - 1
    ok(after.region[i] === 'Rig Bay' && after.owner[i] === 'Quinn' && after.stage[i] === 'Won', 'with the text and the choice')
    ok(after.value[i] === 1500 && after.prob[i] === 0.4 && after.closed[i] === '2026-12-21',
      `typed as the grid types: £1,500 → ${after.value[i]}, 40% → ${after.prob[i]}, ${after.closed[i]}`)
    const empty = await page.$$eval('.dxv-ff input, .dxv-ff select', (els) => els.every((e) => e.value === ''))
    ok(empty, 'the form resets after submit')
    ok(await page.locator('.dxv-form-done').isVisible(), 'and says the record was added')
    await page.mouse.click(5, 890) // off the form: the keys are the app's
    await page.keyboard.press(`${MOD}+z`)
    await page.waitForTimeout(150)
    ok((await pipeline(page)).n === before.n, 'one ⌘Z takes the whole row away')
    await ctx.close()
  }

  {
    // Enter in a field submits; the reset must hold in the field that had focus
    const { ctx, page } = await fresh()
    const before = await pipeline(page)
    console.log('\nsubmit with Enter')
    await newView(page, 'form')
    await page.locator('.dxv-ff[data-col="region"] input').fill('Alpha')
    await page.locator('.dxv-ff[data-col="owner"] input').fill('Bob')
    await page.locator('.dxv-ff[data-col="owner"] input').press('Enter')
    await page.waitForTimeout(200)
    const a1 = await pipeline(page)
    ok(a1.n === before.n + 1 && a1.region[a1.n - 1] === 'Alpha' && a1.owner[a1.n - 1] === 'Bob', `Enter in a field submits the row (${before.n} → ${a1.n})`)
    const vals = await page.$$eval('.dxv-ff input, .dxv-ff select', (els) => els.map((e) => e.value))
    ok(vals.every((x) => x === ''), `every field is empty after, the focused one too (${JSON.stringify(vals)})`)
    await page.locator('.dxv-ff[data-col="stage"] select').selectOption('Won')
    await page.locator('.dxv-submit').click()
    await page.waitForTimeout(150)
    const a2 = await pipeline(page)
    const j = a2.n - 1
    ok(a2.n === a1.n + 1 && a2.stage[j] === 'Won' && a2.owner[j] == null && a2.region[j] == null,
      `so the next Submit sends what the form shows, no stale Owner (${JSON.stringify([a2.region[j], a2.owner[j], a2.stage[j]])})`)

    // Edit form: a click right after typing (the text commits on blur) lands
    console.log('\nedit form, click straight after typing')
    await page.locator('.dxv-design-toggle').click()
    await page.waitForTimeout(120)
    await page.locator('.dxv-design-title').click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('My title')
    await page.locator('.dxv-dfield[data-col="region"] .dxv-dreq input').click()
    await page.waitForTimeout(150)
    let fv = (await pipeline(page)).views[0]
    ok(fv.formTitle === 'My title', 'the title typed is kept')
    ok(fv.formFields?.find((f) => f.col === 'region')?.required === true, 'and the Required clicked straight after it took (one click)')
    await page.locator('.dxv-dfield[data-col="owner"] .dxv-dhelp').click()
    await page.keyboard.type('Who runs it')
    await page.locator('.dxv-dfield[data-col="stage"] .dxv-dbtn').first().click()
    await page.waitForTimeout(150)
    fv = (await pipeline(page)).views[0]
    ok(fv.formFields?.find((f) => f.col === 'owner')?.help === 'Who runs it', 'the help text typed is kept')
    ok(JSON.stringify(fv.formFields?.map((f) => f.col).slice(0, 3)) === '["region","stage","owner"]', `and Stage's ↑ clicked straight after it moved it (${fv.formFields?.map((f) => f.col).join(',')})`)
    ok(fv.formFields?.find((f) => f.col === 'region')?.required === true && fv.formTitle === 'My title', 'nothing earlier is lost')
    await page.locator('.dxv-dfield[data-col="value"] .dxv-dhelp').click()
    await page.keyboard.type('In pounds')
    await page.locator('.dxv-dfield[data-col="prob"] .dxv-dhide').click()
    await page.waitForTimeout(150)
    fv = (await pipeline(page)).views[0]
    ok(fv.formFields?.find((f) => f.col === 'value')?.help === 'In pounds' && !fv.formFields?.some((f) => f.col === 'prob'), 'remove clicked straight after typing help takes too')
    await ctx.close()
  }

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
} catch (e) {
  // (a build without these views stops here: a row, not a crash)
  ok(false, `the rig ran to its end: ${String(e.message ?? e).split('\n')[0]}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
