// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The theme gallery in Chromium: one click restyles the whole deck, one ⌘Z
// takes it back.
//
//   npm run build:single --prefix slides && node scripts/test-slides-themes-browser.mjs
//
// WHAT THIS PROVES, on the shipped single file and a deck made by the OLD
// built-in layouts (literal colours, no theme refs):
//   1. File ▸ Themes… opens a dialog of eight tiles, each the current slide
//      drawn in its theme (measured: the previews' backgrounds differ, and
//      each preview is a real, visible box).
//   2. A click restyles the canvas — the title's RENDERED colour is the
//      theme's ink — while the author's own colour stays; a toast says so,
//      and the tile reads as the deck's theme.
//   3. ⌘Z after Done restores the deck exactly (one step); ⇧⌘Z re-applies.
//   4. The keyboard drives it: focus starts on the deck's theme, arrows move,
//      Enter applies; the dialog's keys never reach the canvas behind it.
//   5. ⌘K "Themes…" and the slide panel's button open the same dialog.
//   6. A read-only copy offers none of it.
//   7. At 390px, left-to-right and right-to-left, nothing scrolls sideways.
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.SHELL_HTML || fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const run = async (fn) => { try { await fn() } catch (e) { ok(false, `threw: ${String(e.message).split('\n')[0]}`) } }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

// A deck the old built-ins made: their literals (slate greys included), no refs.
const ph = (id, html, extra) => ({
  id, type: 'text', x: 128, y: 300, w: 1000, h: 100, rotation: 0, opacity: 1, html, placeholder: 'Click to add title',
  fontSize: 61, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  fontWeight: 700, color: '#1E2A3A', align: 'left', valign: 'middle', lineHeight: 1.25, ...extra,
})
const bar = (id, extra) => ({ id, type: 'shape', shape: 'rect', x: 128, y: 290, w: 58, h: 6, rotation: 0, opacity: 1, fill: '#F7A600', stroke: 'transparent', strokeWidth: 0, radius: 2, ...extra })
const SLIDES = [
  { id: 's-title', background: '#FFFFFF', transition: 'fade', notes: '', elements: [
    bar('lt-bar'),
    ph('lt-title', 'Quarterly review', { role: 'title' }),
    ph('lt-sub', 'p {{page}}', { y: 420, h: 50, fontSize: 22, fontWeight: 400, color: '#45566B', role: 'subtitle', placeholder: 'Click to add subtitle' }),
    { id: 'mine', type: 'shape', shape: 'ellipse', x: 1000, y: 80, w: 120, h: 120, rotation: 0, opacity: 1, fill: '#12AB34', stroke: 'transparent', strokeWidth: 0, radius: 0 },
  ] },
  { id: 's-sec', background: '#1E2A3A', transition: 'fade', notes: '', elements: [
    bar('lsec-bar', { y: 316 }),
    ph('lsec-title', 'Part one', { y: 336, color: '#FFFFFF', role: 'title', placeholder: 'Section title' }),
  ] },
]

const strip = (d) => { const o = JSON.parse(JSON.stringify(d)); delete o.modified; return JSON.stringify(o) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const fixture = async (p) => p.evaluate((slides) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.theme = { background: '#FFFFFF', color: '#1E2A3A', accent: '#F7A600', fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }
    delete d.fonts
    delete d.layouts
    d.slides = slides
    return d
  }, SLIDES)
  const open = async (width, file) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } })
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    // a missing control fails its row in seconds, not Playwright's 30
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (d) => d.dismiss())
    await p.goto('file://' + (file ?? SHELL))
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
    if (!file) {
      const d = await fixture(p)
      await p.evaluate((d) => window.bento.loadDoc(JSON.stringify(d)), d)
    }
    await p.waitForTimeout(400)
    return { p, ctx }
  }
  const openFromFile = async (p) => {
    await p.click('.ed-logo'); await p.waitForTimeout(150)
    await p.click('.ed-file-menu [data-cmd="themes"]')
    return p.waitForSelector('.ed-themes', { timeout: 3000 }).then(() => true, () => false)
  }
  const closeDialog = async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(150) }

  const { p, ctx } = await open(1440)
  const snap = strip(await p.evaluate(() => window.bento.doc))
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF runs)')

  console.log('\n1. File ▸ Themes… shows every theme on this slide\n')
  await run(async () => {
    ok(await openFromFile(p), 'File ▸ Themes… opens the gallery')
    const n = await p.$$eval('.ed-themes .ed-theme-tile', (t) => t.length)
    ok(n === 8, `eight tiles (${n})`)
    ok(await p.$eval('.bkd-card', (c) => c.getAttribute('role') === 'dialog' && !!c.getAttribute('aria-labelledby')), 'a labelled modal dialog')
    const bgs = await p.$$eval('.ed-theme-thumb > *', (s) => s.map((x) => getComputedStyle(x).backgroundColor))
    ok(new Set(bgs).size >= 6, `the previews are drawn in their themes (${new Set(bgs).size} distinct backgrounds)`)
    const boxes = await p.$$eval('.ed-theme-thumb', (b) => b.map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }))
    ok(boxes.every(([w, h]) => w >= 120 && h >= 60), `every preview is a real box (${boxes[0]})`)
    const inner = await p.$eval('.ed-theme-tile[data-theme="midnight"] .ed-theme-thumb', (b) => {
      const box = b.getBoundingClientRect(), t = b.querySelector('[data-el-id="lt-title"]')?.getBoundingClientRect()
      return t ? t.left >= box.left - 1 && t.right <= box.right + 1 && t.width > 20 : false
    })
    ok(inner, 'the slide is scaled into its tile (the title is inside it, measured)')
    const fields = await p.$eval('.ed-theme-tile[data-theme="midnight"] [data-el-id="lt-sub"]', (e) => e.textContent.trim())
    ok(fields === 'p 1', `fields fill in as on the slide ("${fields}")`)
    const pressed = await p.$$eval('.ed-theme-tile[aria-pressed="true"]', (t) => t.map((x) => x.dataset.theme))
    ok(pressed.join() === 'classic', `a default deck reads as Classic (${pressed})`)
    ok(await p.evaluate(() => document.activeElement?.dataset?.theme) === 'classic', 'focus starts on the deck’s theme')
    const names = await p.$$eval('.ed-theme-name', (n) => n.map((x) => x.textContent))
    ok(names.includes('Midnight') && names.includes('Paper'), `named (${names.join(', ')})`)
  })

  console.log('\n2. one click restyles the deck\n')
  let applied = ''
  await run(async () => {
    await p.click('.ed-theme-tile[data-theme="midnight"]'); await p.waitForTimeout(300)
    const ink = await p.$eval('.ed-stage [data-el-id="lt-title"]', (e) => {
      const inner = e.querySelector('*') ?? e
      return getComputedStyle(inner).color
    })
    ok(ink === 'rgb(232, 237, 245)', `the title on the canvas is drawn in Midnight's ink (${ink})`)
    const doc = await p.evaluate(() => window.bento.doc)
    ok(doc.theme.background === '#0E1525' && doc.slides[1].background === '#1E3A8A', 'the slides take its backgrounds, the section its Background 2')
    const mine = doc.slides[0].elements.find((e) => e.id === 'mine')
    ok(mine.fill === '#12AB34' && !mine.themeRefs, "the author's own green is kept")
    const toast = await p.$eval('.ed-toast', (t) => t.textContent).catch(() => '')
    ok(/Midnight/.test(toast) && /⌘Z/.test(toast), `a toast says what happened (${toast})`)
    const pressed = await p.$$eval('.ed-theme-tile[aria-pressed="true"]', (t) => t.map((x) => x.dataset.theme))
    ok(pressed.join() === 'midnight', `the tile reads as the deck's theme now (${pressed})`)
    ok(!!(await p.$('.ed-themes')), 'the gallery stays open to try another')
    applied = strip(doc)
  })

  console.log('\n3. one undo step\n')
  await run(async () => {
    await p.click('.bkd-actions .ed-btn'); await p.waitForTimeout(150)
    ok(!(await p.$('.ed-themes')), 'Done closes the gallery')
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
    ok(strip(await p.evaluate(() => window.bento.doc)) === snap, '⌘Z restores the deck exactly')
    const ink = await p.$eval('.ed-stage [data-el-id="lt-title"]', (e) => getComputedStyle(e.querySelector('*') ?? e).color)
    ok(ink === 'rgb(30, 42, 58)', `…and the canvas with it (${ink})`)
    await p.keyboard.press(`${MOD}+Shift+z`); await p.waitForTimeout(300)
    ok(strip(await p.evaluate(() => window.bento.doc)) === applied, '⇧⌘Z re-applies it')
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
  })

  console.log('\n4. the keyboard drives it\n')
  await run(async () => {
    ok(await openFromFile(p), 'reopened')
    await p.keyboard.press('ArrowRight'); await p.waitForTimeout(50)
    ok(await p.evaluate(() => document.activeElement?.dataset?.theme) === 'bento', 'an arrow moves to the next theme')
    const sel0 = await p.evaluate(() => JSON.stringify(window.bento.doc.slides[0].elements.map((e) => [e.x, e.y])))
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('x')
    ok(await p.evaluate(() => JSON.stringify(window.bento.doc.slides[0].elements.map((e) => [e.x, e.y]))) === sel0 && await p.evaluate(() => !document.querySelector('[contenteditable="true"]')),
      'keys in the dialog do not reach the canvas')
    await p.keyboard.press('Enter'); await p.waitForTimeout(300)
    ok(await p.evaluate(() => window.bento.doc.theme.background) === '#F2F0EA', 'Enter applies the focused theme')
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
    ok(strip(await p.evaluate(() => window.bento.doc)) === snap, '⌘Z works with the gallery open')
    ok(await p.$eval('.ed-theme-tile[data-theme="classic"]', (t) => t.getAttribute('aria-pressed')) === 'true', '…and the tiles follow it')
    await closeDialog(p)
    ok(!(await p.$('.ed-themes')), 'Escape closes it')
  })

  console.log('\n5. ⌘K and the slide panel\n')
  await run(async () => {
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press(`${MOD}+k`); await p.waitForTimeout(150)
    await p.keyboard.type('Themes'); await p.waitForTimeout(150)
    const hit = await p.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
    ok(hit.includes('themes'), `⌘K finds Themes… (${hit.slice(0, 4).join(' ')})`)
    await p.keyboard.press('Enter')
    ok(await p.waitForSelector('.ed-themes', { timeout: 3000 }).then(() => true, () => false), '…and opens the gallery')
    await closeDialog(p)
    await p.keyboard.press('Escape'); await p.waitForTimeout(100)
    const btn = p.locator('.ed-props .ed-theme-gallery-btn')
    ok(await btn.count() === 1, 'the slide panel has a Themes… button')
    await btn.scrollIntoViewIfNeeded()
    await btn.click()
    ok(await p.waitForSelector('.ed-themes', { timeout: 3000 }).then(() => true, () => false), '…which opens the gallery')
    await p.click('.ed-theme-tile[data-theme="paper"]'); await p.waitForTimeout(300)
    ok(await p.evaluate(() => window.bento.doc.theme.background) === '#FBF7F0', 'and applies from there too')
    await closeDialog(p)
  })
  await ctx.close()

  console.log('\n6. a read-only copy\n')
  await run(async () => {
    const tmp = await open(1280)
    const doc = await fixture(tmp.p)
    await tmp.ctx.close()
    doc.collab = { role: 'reader', on: false }
    const shell = readFileSync(SHELL, 'utf8')
    const tag = '<script type="application/bento+json" id="bento-doc">'
    const at = shell.indexOf(tag) + tag.length
    const file = join(mkdtempSync(join(tmpdir(), 'bento-themes-')), 'reader.bento.html')
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
    const r = await open(1280, file)
    ok(await r.p.evaluate(() => document.body.classList.contains('ed-reader')), 'the copy is in reader mode')
    await r.p.evaluate(() => document.activeElement?.blur())
    await r.p.keyboard.press(`${MOD}+k`); await r.p.waitForTimeout(150)
    const offered = await r.p.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
    ok(offered.length > 0 && !offered.includes("themes"), `⌘K offers no Themes… (${offered.length} commands offered)`)
    await r.p.keyboard.press('Escape'); await r.p.waitForTimeout(100)
    await r.p.click('.ed-logo'); await r.p.waitForTimeout(150)
    ok(await r.p.$$eval('.ed-file-menu [data-cmd="themes"]', (x) => x.length) === 0, 'File has no Themes…')
    ok(await r.p.$$eval('.ed-file-menu [data-cmd="doc-props"]', (x) => x.length) === 1, '…while the menu itself is there')
    await r.p.click('.ed-logo')
    ok(await r.p.$$eval('.ed-theme-gallery-btn', (x) => x.filter((b) => b.getBoundingClientRect().width > 0).length) === 0, 'the slide panel shows no Themes… button')
    await r.p.evaluate(() => document.querySelector('.ed-theme-gallery-btn')?.click()); await r.p.waitForTimeout(150)
    ok(!(await r.p.$('.ed-themes')), 'and the gallery will not open there, however it is asked')
    ok(await r.p.evaluate(() => !window.bento.doc.theme.palette), 'the deck is untouched')
    await r.ctx.close()
  })

  console.log('\n7. a phone, both directions\n')
  for (const dir of ['ltr', 'rtl']) {
    await run(async () => {
      const m = await open(390)
      await m.p.evaluate((dir) => { document.documentElement.dir = dir }, dir)
      await m.p.evaluate(() => document.activeElement?.blur())
      await m.p.keyboard.press(`${MOD}+k`); await m.p.waitForTimeout(150)
      await m.p.keyboard.type('Themes'); await m.p.waitForTimeout(150)
      await m.p.keyboard.press('Enter')
      ok(await m.p.waitForSelector('.ed-themes', { timeout: 3000 }).then(() => true, () => false), `${dir}: the gallery opens at 390px`)
      const fit = await m.p.evaluate(() => {
        const card = document.querySelector('.bkd-card'), grid = document.querySelector('.ed-themes-grid')
        const r = card.getBoundingClientRect()
        const tiles = [...document.querySelectorAll('.ed-theme-tile')].map((t) => t.getBoundingClientRect())
        return {
          page: document.documentElement.scrollWidth <= window.innerWidth,
          card: r.left >= -1 && r.right <= window.innerWidth + 1,
          grid: grid.scrollWidth <= grid.clientWidth + 1,
          tiles: tiles.every((t) => t.left >= r.left - 1 && t.right <= r.right + 1),
          cols: new Set(tiles.map((t) => Math.round(t.top))).size < tiles.length,
        }
      })
      ok(fit.page && fit.card && fit.grid && fit.tiles, `${dir}: nothing scrolls sideways (${JSON.stringify(fit)})`)
      ok(fit.cols, `${dir}: tiles sit side by side, not one long column`)
      await m.ctx.close()
    })
  }

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
