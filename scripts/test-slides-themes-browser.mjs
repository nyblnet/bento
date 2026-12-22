// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The theme gallery in Chromium: one click restyles the whole deck, one ⌘Z
// takes it back.
//
//   npm run build:single --prefix slides && node scripts/test-slides-themes-browser.mjs
//
// WHAT THIS PROVES, on the shipped single file and a deck made by the OLD
// built-in layouts (literal colours, no theme refs):
//   1. File ▸ Themes… opens a dialog of twelve tiles, each the current slide
//      drawn in its theme (measured: the previews' backgrounds differ, and
//      each preview is a real, visible box).
//   2. A click restyles the canvas — the title's RENDERED colour is the
//      theme's ink — while the author's own colour stays; a toast says so,
//      and the tile reads as the deck's theme.
//   3. ⌘Z after Done restores the deck exactly (one step); ⇧⌘Z re-applies.
//   4. The keyboard drives it: focus starts on the deck's theme, arrows move,
//      Enter applies; the dialog's keys never reach the canvas behind it —
//      ⌘Z / ⇧⌘Z / ⌘Y included: the gallery runs them on the store itself.
//   5. ⌘K "Themes…" and the slide panel's button open the same dialog.
//   6. A read-only copy offers none of it.
//   7. At 390px, left-to-right and right-to-left, nothing scrolls sideways.
//   8. On the starter deck (its slides sit on its ink, so a theme goes in
//      the other way round) a tile shows the slide exactly as the click then
//      draws it on the canvas — measured, not read from the model — and a
//      second click on the same tile is no undo step. No theme leaves text
//      that fitted overflowing its box (validate(), measured).
//   9. LIVE PREVIEW (themes part 2): hovering a tile, or arrowing to it,
//      draws the current slide in that theme over the canvas — the same box,
//      the theme's ink and backdrop, measured — while the document, the
//      sync channel, IndexedDB, the unsaved dot and a second tab on the same
//      file see nothing at all; leaving the grid, Esc or a click put it away;
//      the deck's own theme shows nothing; ⌘Z in the dialog recomputes it.
//      The card docks beside the slide over a clear scrim (a phone's sheet
//      leaves the slide's top in view). An applied backdrop is on the
//      canvas, locked: a click on it selects nothing. The input that moved
//      last wins: arrows under a resting pointer preview the focused tile.
//  10. ON A DRESSED SLIDE, by the pixel: a theme colour chosen as the slide's
//      background shows; Send to back and Send backward keep the element
//      above the backdrop, in view.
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
/** the same document, whatever order its keys were written in (an undo can restore a key in another place) */
const canon = (v) => {
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined && k !== 'modified').sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
}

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
    // a build without the command fails the row now, not after a click's timeout
    const item = await p.$('.ed-file-menu [data-cmd="themes"]')
    if (!item) { await p.keyboard.press('Escape'); return false }
    await item.click()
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
    ok(n === 12, `twelve tiles (${n})`)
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
    // a second click on the deck's own theme is no edit (and no undo step:
    // section 3's single ⌘Z must still land on the original)
    await p.click('.ed-theme-tile[data-theme="midnight"]'); await p.waitForTimeout(300)
    ok(strip(await p.evaluate(() => window.bento.doc)) === applied, 'clicking the same theme again changes nothing')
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
    // the editor's own undo command waits while a dialog is up, so the
    // gallery runs ⌘Z itself: it must never ALSO reach the document (one
    // press, one step — not none once the dialog is modal, not two today)
    await p.evaluate(() => {
      window.__undoKeys = 0
      document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && /^[zy]$/i.test(e.key)) window.__undoKeys++ })
    })
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
    ok(strip(await p.evaluate(() => window.bento.doc)) === snap, '⌘Z works with the gallery open')
    ok(await p.evaluate(() => window.__undoKeys) === 0, '…handled by the gallery, never also by the editor behind it')
    await p.keyboard.press(`${MOD}+Shift+z`); await p.waitForTimeout(300)
    ok(await p.evaluate(() => window.bento.doc.theme.background) === '#F2F0EA', '⇧⌘Z re-applies it with the gallery open')
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
    await p.keyboard.press(`${MOD}+y`); await p.waitForTimeout(300)
    ok(await p.evaluate(() => window.bento.doc.theme.background) === '#F2F0EA', `${MOD === 'Meta' ? '⌘' : 'Ctrl+'}Y redoes too`)
    ok(await p.$eval('.ed-theme-tile[data-theme="bento"]', (t) => t.getAttribute('aria-pressed')) === 'true', '…and the tile of the redone theme reads as the deck\'s')
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
    ok(strip(await p.evaluate(() => window.bento.doc)) === snap && await p.evaluate(() => window.__undoKeys) === 0, 'one step per press, all of them the gallery\'s')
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
      ok(!(await m.p.$('.ed-theme-preview')), `${dir}: opened from the keyboard, its first focus previews nothing (only a move does)`)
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
      const above = await m.p.evaluate(() => {
        const card = document.querySelector('.bkd-card').getBoundingClientRect()
        const slide = document.querySelector('.ed-stage-scale > .bento-slide').getBoundingClientRect()
        return { card: Math.round(card.top), slide: Math.round(slide.top), h: Math.round(slide.height) }
      })
      ok(above.card >= above.slide + Math.min(40, above.h / 2), `${dir}: the sheet leaves the slide's top in view, for the preview (sheet at ${above.card}, slide at ${above.slide})`)
      await m.ctx.close()
    })
  }

  console.log('\n8. the starter deck: the tile is the click\n')
  await run(async () => {
    const st = await open(1440, SHELL) // no fixture: the shipped starter deck
    const sp = st.p
    const orig = canon(await sp.evaluate(() => window.bento.doc))
    await sp.evaluate(() => document.activeElement?.blur())
    await sp.keyboard.press('ArrowRight'); await sp.waitForTimeout(300) // slide 2
    const drawn = async (sel) => sp.$eval(sel, (e) => getComputedStyle(e).backgroundColor)
    if (!(await openFromFile(sp))) { ok(false, 'the gallery opens on the starter'); await st.ctx.close(); return }
    ok(true, 'the gallery opens on the starter')
    const shown = {}
    for (const id of ['midnight', 'paper', 'swiss']) shown[id] = await drawn(`.ed-theme-tile[data-theme="${id}"] .ed-theme-thumb > *`)
    for (const id of ['midnight', 'paper', 'swiss']) {
      await sp.click(`.ed-theme-tile[data-theme="${id}"]`); await sp.waitForTimeout(300)
      const canvas = await drawn('.ed-stage-scale .bento-slide')
      ok(canvas === shown[id], `${id}: the canvas slide is drawn as its tile showed it (tile ${shown[id]}, canvas ${canvas})`)
    }
    const swiss = strip(await sp.evaluate(() => window.bento.doc))
    await sp.click('.ed-theme-tile[data-theme="swiss"]'); await sp.waitForTimeout(300)
    ok(strip(await sp.evaluate(() => window.bento.doc)) === swiss, 'swiss again changes nothing')
    const back = []
    for (let i = 0; i < 3; i++) {
      await sp.keyboard.press(`${MOD}+z`); await sp.waitForTimeout(300)
      back.push(canon(await sp.evaluate(() => window.bento.doc)) === orig)
    }
    ok(back.join() === 'false,false,true', `three clicks that changed the deck are three ⌘Z back to the starter (${back})`)
    // every theme leaves the starter's text in its boxes: a heading face that
    // sets wider (Classic, Swiss, Terminal wrapped slide 3's 130px "100%")
    // must not leave text overflowing that fitted — measured by validate()
    const overflowing = () => sp.evaluate(async () => {
      await document.fonts.ready
      return window.bento.validate().findings.filter((f) => f.code === 'text-overflow').map((f) => f.element).sort()
    })
    const before = await overflowing()
    for (const id of ['classic', 'bento', 'paper', 'swiss', 'mint', 'midnight', 'ember', 'terminal', 'aurora', 'dune', 'blueprint', 'bloom']) {
      await sp.click(`.ed-theme-tile[data-theme="${id}"]`); await sp.waitForTimeout(300)
      const now = await overflowing()
      const added = now.filter((x) => !before.includes(x))
      ok(added.length === 0, `${id}: no text that fitted the starter overflows (measured${added.length ? ': ' + added.join(' ') : ''})`)
    }
    await st.ctx.close()
  })


  console.log('\n9. the live preview: on the canvas, and nowhere else\n')
  await run(async () => {
    // the fixture as a FILE with a fixed docId, opened twice: two tabs on one
    // deck sync over BroadcastChannel, so the second shows what reaches peers
    const tmp = await open(1280)
    const doc = await fixture(tmp.p)
    await tmp.ctx.close()
    doc.docId = 'themes-preview-' + process.pid
    const shell = readFileSync(SHELL, 'utf8')
    const tag = '<script type="application/bento+json" id="bento-doc">'
    const at = shell.indexOf(tag) + tag.length
    const file = join(mkdtempSync(join(tmpdir(), 'bento-themes-')), 'two.bento.html')
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await ctx2.addInitScript(() => {
      try { localStorage.setItem('bento-slideshow-started', '1') } catch {}
      // what leaves this tab: ops on the sync channel (presence is not an
      // edit and runs on its own clock), and every IndexedDB write
      window.__ops = 0
      const post = BroadcastChannel.prototype.postMessage
      BroadcastChannel.prototype.postMessage = function (m) { if (m && m.t === 'ops') window.__ops++; return post.call(this, m) }
      window.__idb = 0
      for (const k of ['put', 'add']) {
        const f = IDBObjectStore.prototype[k]
        IDBObjectStore.prototype[k] = function (...a) { window.__idb++; return f.apply(this, a) }
      }
    })
    await ctx2.route(/^https?:/, (r) => r.abort())
    const tab = async () => {
      const q = await ctx2.newPage()
      q.setDefaultTimeout(5000)
      q.on('pageerror', (e) => errors.push(e.message))
      q.on('dialog', (d) => d.dismiss())
      await q.goto('file://' + file)
      await q.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
      await q.waitForTimeout(400)
      return q
    }
    const a = await tab(), peer = await tab()
    await a.bringToFront()
    ok(await a.evaluate(() => document.visibilityState) === 'visible', 'the previewing tab is visible')
    const inkOf = (q, sel) => q.$eval(sel, (e) => getComputedStyle(e.querySelector('*') ?? e).color).catch(() => null)
    const CANVAS_TITLE = '.ed-stage-scale > .bento-slide [data-el-id="lt-title"]'
    const PREVIEW = '.ed-stage-scale > .ed-theme-preview'
    const peerInk0 = await inkOf(peer, CANVAS_TITLE)
    const canvasInk0 = await inkOf(a, CANVAS_TITLE)
    if (!(await openFromFile(a))) { ok(false, 'the gallery opens'); await ctx2.close(); return }
    await a.waitForTimeout(300)
    const before = await a.evaluate(() => ({ doc: JSON.stringify(window.bento.doc), ops: window.__ops, idb: window.__idb }))

    // 1. hover shows it, in the canvas slide's own box
    await a.hover('.ed-theme-tile[data-theme="aurora"]'); await a.waitForTimeout(200)
    const shown = await a.$(PREVIEW)
    ok(!!shown, 'hovering Aurora draws the slide in Aurora on the canvas')
    if (!shown) { await ctx2.close(); return }
    const geo = await a.evaluate(() => {
      const r = (x) => { const b = x?.getBoundingClientRect(); return b ? [b.left, b.top, b.width, b.height] : null }
      const slide = document.querySelector('.ed-stage-scale > .bento-slide')
      const pv = document.querySelector('.ed-stage-scale > .ed-theme-preview')
      const bd = pv.querySelector('[data-el-id="theme-backdrop"]')
      return { slide: r(slide), pv: r(pv), bd: r(bd) }
    })
    const near = (x, y) => !!x && !!y && x.every((v, i) => Math.abs(v - y[i]) <= 1)
    ok(near(geo.pv, geo.slide), `…over the canvas slide, box for box (${geo.pv?.map(Math.round)} vs ${geo.slide?.map(Math.round)})`)
    ok(near(geo.bd, geo.slide), `…with Aurora's backdrop filling it (${geo.bd?.map(Math.round)})`)
    const pvInk = await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`)
    ok(pvInk === 'rgb(234, 240, 255)', `…its title in Aurora's ink (${pvInk})`)
    ok(await inkOf(a, CANVAS_TITLE) === canvasInk0, '…while the slide under it is unchanged')

    // 2. nothing else sees it
    await a.waitForTimeout(3000) // past the autosave debounce
    const during = await a.evaluate(() => ({ doc: JSON.stringify(window.bento.doc), ops: window.__ops, idb: window.__idb, dirty: document.querySelector('.ed-dirty')?.classList.contains('on') }))
    ok(during.doc === before.doc, 'the document is byte for byte what it was (modified included)')
    ok(during.ops === before.ops && during.idb === before.idb && !during.dirty, `no op on the sync channel, no IndexedDB write, no unsaved dot (ops ${before.ops}→${during.ops}, idb ${before.idb}→${during.idb})`)
    ok(await inkOf(peer, CANVAS_TITLE) === peerInk0, `the other tab on the deck sees nothing (${peerInk0})`)

    // 3. leaving the grid puts it away
    await a.mouse.move(400, 400); await a.waitForTimeout(150)
    ok(!(await a.$(PREVIEW)) && await inkOf(a, CANVAS_TITLE) === canvasInk0, `moving off the tiles takes it away; the canvas is the deck's again (${await inkOf(a, CANVAS_TITLE)})`)

    // 8. docked beside the slide over a clear scrim
    const dock = await a.evaluate(() => {
      const card = document.querySelector('.bkd-card').getBoundingClientRect(), s = document.querySelector('.ed-stage-scale > .bento-slide').getBoundingClientRect()
      const cx = s.left + s.width / 2, cy = s.top + s.height / 2
      const bg = getComputedStyle(document.querySelector('.bkd-overlay')).backgroundColor
      const alpha = /rgba?\([^)]*?,\s*([\d.]+)\)$/.exec(bg)?.[1]
      return { centre: cx >= card.left && cx <= card.right && cy >= card.top && cy <= card.bottom, overlap: Math.max(0, s.right - card.left) / s.width, alpha: bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent' ? 0 : alpha === undefined ? 1 : Number(alpha) }
    })
    ok(!dock.centre && dock.alpha <= 0.05, `the card docks clear of the slide's centre over a clear scrim (scrim alpha ${dock.alpha}, ${Math.round(dock.overlap * 100)}% of the slide under the card)`)

    // 4. the keyboard: an arrow previews, Esc puts it away and changes nothing
    await a.focus('.ed-theme-tile[data-theme="classic"]')
    await a.keyboard.press('ArrowRight'); await a.waitForTimeout(150)
    ok(await a.evaluate(() => document.activeElement?.dataset?.theme) === 'bento' && await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`) === 'rgb(13, 27, 46)',
      `an arrow to Bento previews Bento (${await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`)})`)
    await a.keyboard.press('Escape'); await a.waitForTimeout(150)
    ok(!(await a.$('.ed-themes')) && !(await a.$(PREVIEW)), 'Esc closes the gallery and takes the preview with it')
    ok(await a.evaluate(() => JSON.stringify(window.bento.doc)) === before.doc, '…and the document is untouched')

    // …with the pointer still resting on another tile: the keys moved last
    await openFromFile(a); await a.waitForTimeout(200)
    await a.hover('.ed-theme-tile[data-theme="aurora"]'); await a.waitForTimeout(150)
    await a.focus('.ed-theme-tile[data-theme="classic"]')
    await a.keyboard.press('ArrowRight'); await a.waitForTimeout(250)
    ok(await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`) === 'rgb(13, 27, 46)', `an arrow with the pointer resting on Aurora previews the focused Bento (${await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`)})`)
    await a.keyboard.press('Enter'); await a.waitForTimeout(400)
    ok(!(await a.$(PREVIEW)) && await inkOf(a, CANVAS_TITLE) === 'rgb(13, 27, 46)', `…and Enter shows the slide itself in Bento, no preview left over it (${await inkOf(a, CANVAS_TITLE)})`)
    await a.hover('.ed-theme-tile[data-theme="aurora"]', { position: { x: 20, y: 20 } }); await a.waitForTimeout(250)
    ok(await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`) === 'rgb(234, 240, 255)', '…until the pointer moves again')
    await a.keyboard.press(`${MOD}+z`); await a.waitForTimeout(200)
    await a.keyboard.press('Escape'); await a.waitForTimeout(150)

    // 5. Enter commits: the theme, no overlay, one ⌘Z back
    await openFromFile(a); await a.waitForTimeout(200)
    await a.focus('.ed-theme-tile[data-theme="classic"]')
    await a.keyboard.press('ArrowRight'); await a.waitForTimeout(100)
    await a.keyboard.press('Enter'); await a.waitForTimeout(400)
    const entered = { bg: await a.evaluate(() => window.bento.doc.theme.background), pv: !!(await a.$(PREVIEW)) }
    ok(entered.bg === '#F2F0EA' && !entered.pv, `Enter applies Bento and the preview gives way to the real slide (${JSON.stringify(entered)})`)
    await a.waitForTimeout(600)
    ok(await inkOf(peer, CANVAS_TITLE) === 'rgb(13, 27, 46)', '…which the other tab does see (the channel works: the silence above was real)')
    await a.keyboard.press(`${MOD}+z`); await a.waitForTimeout(300)
    ok(canon(await a.evaluate(() => window.bento.doc)) === canon(JSON.parse(before.doc)), 'one ⌘Z restores the deck exactly')

    // 6. the deck's own theme previews nothing
    await a.click('.ed-theme-tile[data-theme="bento"]'); await a.waitForTimeout(300)
    await a.mouse.move(400, 400); await a.waitForTimeout(100)
    await a.hover('.ed-theme-tile[data-theme="bento"]'); await a.waitForTimeout(150)
    const own = !!(await a.$(PREVIEW))
    await a.hover('.ed-theme-tile[data-theme="paper"]'); await a.waitForTimeout(150)
    ok(!own && !!(await a.$(PREVIEW)), "hovering the deck's own theme shows nothing (and the next tile does)")
    await a.keyboard.press(`${MOD}+z`); await a.waitForTimeout(300)

    // 7. an undo under the pointer recomputes it
    await a.click('.ed-theme-tile[data-theme="aurora"]'); await a.waitForTimeout(400)
    ok(!(await a.$(PREVIEW)), 'once applied, the hovered Aurora previews nothing (the deck wears it)')
    await a.keyboard.press(`${MOD}+z`); await a.waitForTimeout(300)
    ok(!!(await a.$(PREVIEW)) && await inkOf(a, `${PREVIEW} [data-el-id="lt-title"]`) === 'rgb(234, 240, 255)', '⌘Z with the pointer on Aurora: the preview comes back, computed afresh')
    await a.click('.ed-theme-tile[data-theme="aurora"]'); await a.waitForTimeout(400)
    await a.click('.bkd-actions .ed-btn'); await a.waitForTimeout(200)
    ok(!(await a.$('.ed-themes')) && !(await a.$(PREVIEW)), 'Done closes it, nothing left on the canvas')

    // 9. the applied backdrop: on the canvas and the thumbnails, locked
    const bd = await a.evaluate(() => {
      const s = document.querySelector('.ed-stage-scale > .bento-slide'), b = s.querySelector('[data-el-id="theme-backdrop"]')
      const r = (x) => { const q = x.getBoundingClientRect(); return [q.left, q.top, q.width, q.height] }
      return b ? { locked: b.dataset.locked === '1', b: r(b), s: r(s), thumb: !!document.querySelector('.ed-thumb [data-el-id="theme-backdrop"]') } : null
    })
    ok(!!bd && bd.locked && near(bd.b, bd.s), `Aurora's backdrop is on the canvas, locked, filling the slide${bd ? '' : ' (missing)'}`)
    ok(!!bd?.thumb, '…and in the slide thumbnails')
    await a.evaluate(() => document.activeElement?.blur())
    const box = await a.$eval('.ed-stage-scale > .bento-slide', (s) => { const r = s.getBoundingClientRect(); return { x: r.left + r.width * 0.9, y: r.top + r.height * 0.9 } })
    await a.mouse.click(box.x, box.y); await a.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())))
    await a.waitForTimeout(100)
    ok((await a.evaluate(() => window.bento.selection)).length === 0, 'a click on it selects nothing')
    await ctx2.close()
  })

  console.log('\n10. a dressed slide, by the pixel\n')
  await run(async () => {
    const { p, ctx } = await open(1440)
    await openFromFile(p)
    await p.click('.ed-theme-tile[data-theme="aurora"]'); await p.waitForTimeout(300)
    await p.keyboard.press('Escape'); await p.waitForTimeout(250)
    const S = '.ed-stage-scale > .bento-slide'
    const pixel = async (sel, dx, dy) => {
      const r = await p.locator(sel).boundingBox()
      const png = (await p.screenshot({ clip: { x: r.x + r.width * dx, y: r.y + r.height * dy, width: 1, height: 1 } })).toString('base64')
      return p.evaluate(async (u) => {
        const img = new Image(); img.src = u; await img.decode()
        const c = document.createElement('canvas'); c.width = c.height = 1
        const g = c.getContext('2d'); g.drawImage(img, 0, 0)
        return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      }, 'data:image/png;base64,' + png)
    }
    const off = (a, hex) => Math.max(...a.map((v, i) => Math.abs(v - parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16))))
    const ids = () => p.evaluate(() => window.bento.doc.slides[0].elements.map((e) => e.id))
    const pick = async (name) => {
      await p.locator('.ed-props .ed-colorref').first().locator('.ed-color-token-name').click(); await p.waitForTimeout(250)
      await p.locator('[role=menuitem],[role=option],[role=menuitemradio]').filter({ hasText: name }).first().click(); await p.waitForTimeout(300)
    }
    const pal = await p.evaluate(() => window.bento.doc.theme.palette)
    const was = await ids(), page = await pixel(S, 0.02, 0.98)
    await pick('Accent 2')
    const acc = await pixel(S, 0.02, 0.98)
    ok(off(acc, pal.accent2) <= 2, `Accent 2 as the slide's background is what the canvas shows (${page} → ${acc}, ${pal.accent2})`)
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
    ok((await ids()).join() === was.join() && was[0] === 'theme-backdrop' && String(await pixel(S, 0.02, 0.98)) === String(page), '…one ⌘Z brings the colour and the backdrop back together')
    await pick('Background 2')
    const em = await p.evaluate(() => { const s = window.bento.doc.slides[0]; return { bg: s.background, first: s.elements[0].id, fill: s.elements[0].fill } })
    const emPx = await pixel(S, 0.02, 0.98)
    ok(em.bg === pal.bg2 && em.first === 'theme-backdrop' && em.fill === pal.bg2 && String(emPx) !== String(page), `Background 2 shows, in the theme's backdrop for it (${page} → ${emPx})`)
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)

    // Order: "back" is above the backdrop
    const MINE = `${S} [data-el-id="mine"]`
    const centre = async () => { const r = await p.locator(MINE).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2] }
    const bds = was.filter((id) => id.startsWith('theme-backdrop'))
    const c = await centre()
    await p.mouse.click(...c); await p.waitForTimeout(150)
    await p.mouse.click(...c, { button: 'right' }); await p.waitForTimeout(200)
    await p.getByText('Send to back', { exact: true }).click(); await p.waitForTimeout(300)
    ok((await ids()).join() === [...bds, 'mine', ...was.filter((id) => id !== 'mine' && !bds.includes(id))].join(), `Send to back puts it just above the backdrop (${(await ids()).join()})`)
    const low = (await ids()).join()
    await p.locator('[title="Stacking order"]').filter({ visible: true }).first().click(); await p.waitForTimeout(150)
    await p.getByText('Send backward', { exact: true }).click(); await p.waitForTimeout(300)
    ok((await ids()).join() === low, '…and Send backward from there leaves it there')
    await p.keyboard.press('Escape'); await p.mouse.move(5, 5); await p.waitForTimeout(200)
    ok(off(await pixel(MINE, 0.5, 0.25), '#12AB34') <= 2, `…still painted on the canvas (${await pixel(MINE, 0.5, 0.25)})`)
    await ctx.close()
  })

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
