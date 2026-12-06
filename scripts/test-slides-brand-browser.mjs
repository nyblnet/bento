// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// doc.theme.brand in the packaged editor: the top bar, the inspector's Brand
// rows, undo, and save → reopen.
//
//   npm run build:single --prefix slides && node scripts/test-slides-brand-browser.mjs
//
// A logo is drawn only as an <img> of an image data URI. These rows MEASURE the
// top bar (getBoundingClientRect), they do not read styles back:
//   1. default: the built-in mark and bento/slides;
//   2. a picture logo, a dark logo and a name show in their theme, 20px tall;
//   3. markup never reaches the DOM: an OLD FILE whose brand carries raw <svg>
//      markup (as the value, or in the asset it names, or inside a non-image
//      data: URI) opens on the default mark with its name, no error, nothing
//      run; loadDoc of the same refuses it;
//   4. the inspector's Brand rows set, change and remove the brand, each one
//      undo step that undo takes back exactly; a file that is not a picture is
//      refused with a toast; an SVG file comes in as an <img>, never as markup;
//   5. the brand survives save → reopen.
// The node half (gates, sync merge, schema) is scripts/test-slides-brand.ts.
import { readFileSync, writeFileSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const shell = readFileSync(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url), 'utf8')
const OPEN = '<script type="application/bento+json" id="bento-doc">'
const CLOSE = '</' + 'script>'
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bento-brand-')))
const fileWith = (doc, html = shell) => {
  const a = html.indexOf(OPEN) + OPEN.length
  const f = join(dir, `d${Math.random().toString(36).slice(2)}.bento.html`)
  writeFileSync(f, html.slice(0, a) + JSON.stringify(doc).replace(/</g, '\\u003c') + html.slice(html.indexOf(CLOSE, a)))
  return f
}
const writeHtml = (html) => { const f = join(dir, `s${Math.random().toString(36).slice(2)}.bento.html`); writeFileSync(f, html); return f }

// a real 64×32 PNG and a 32×32 one, made by a browser, so they decode
const SVG_SCRIPT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><script>window.__brandRan=1</script><rect width="32" height="32" fill="#2a9d8f" onload="window.__brandRan=2"/></svg>'
const SVG_URI = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#e76f51"/></svg>')
const MARKUP = '<svg viewBox="0 0 32 32" class="ed-about-overlay"><script>window.__brandRan=3</script><rect width="32" height="32" onload="window.__brandRan=4"/></svg>'

const deck = (brand, assets) => ({
  format: 'bento/slides', version: 1, title: 'brand', docId: 'brand-rig-doc',
  size: { width: 1280, height: 720 },
  theme: { background: '#ffffff', color: '#1E2A3A', accent: '#f7a600', fontFamily: 'system-ui', ...(brand ? { brand } : {}) },
  ...(assets ? { assets } : {}),
  slides: [{ id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: [] }],
})

// what the top bar shows, measured
const bar = (p) => p.evaluate(() => {
  const logo = document.querySelector('.ed-topbar .ed-logo')
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1) } }
  const shown = [...logo.querySelectorAll('.ed-logo-mark')].filter((m) => m.getBoundingClientRect().width > 0)
  return {
    word: logo.querySelector(':scope > b')?.textContent ?? null,
    wordW: box(logo.querySelector(':scope > b'))?.w ?? 0,
    shown: shown.map((m) => ({ tag: m.localName, src: m.getAttribute('src') ?? '', ...box(m) })),
    svgs: logo.querySelectorAll('svg').length,
    defaultRects: logo.querySelectorAll('svg.ed-logo-mark rect').length,
    foreign: logo.querySelectorAll('script, style, [onload], [onclick], .ed-about-overlay, foreignObject').length,
    ran: window.__brandRan ?? null,
    aria: logo.getAttribute('aria-label') ?? '',
  }
})
const isDefault = (b) => b.shown.length === 1 && b.shown[0].tag === 'svg' && b.defaultRects === 4 && b.svgs === 1

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
async function open(file, theme = 'light') {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme })
  await ctx.addInitScript((t) => { try { localStorage.setItem('bento-theme', t); localStorage.setItem('bento-slideshow-started', '1') } catch {} }, theme)
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto('file://' + (file ?? fileWith(deck())))
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar .ed-logo') && !document.getElementById('bento-splash'), null, { timeout: 15000 })
  await p.waitForTimeout(200)
  return { p, ctx, errors }
}
const setTheme = (p, t) => p.evaluate((t) => { document.documentElement.dataset.theme = t }, t)

try {
  // a real PNG, made once
  const made = await open()
  const PNG = await made.p.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#264653'; g.fillRect(0, 0, 64, 32); return c.toDataURL('image/png') })
  const PNG_SQ = await made.p.evaluate(() => { const c = document.createElement('canvas'); c.width = 32; c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#f4a261'; g.fillRect(0, 0, 32, 32); return c.toDataURL('image/png') })

  // --- 1. default -----------------------------------------------------------
  console.log('default\n')
  {
    const b = await bar(made.p)
    ok(isDefault(b) && b.word === 'bento/slides', `no brand: the built-in mark and bento/slides (${b.word}, ${b.defaultRects} rects)`)
    await made.ctx.close()
  }

  // --- 2. a picture brand ---------------------------------------------------
  console.log('\na picture logo, a dark logo and a name\n')
  {
    const { p, ctx, errors } = await open(fileWith(deck({ logo: 'asset:lg', logoDark: SVG_URI, name: 'acme/decks' }, { lg: PNG })))
    await setTheme(p, 'light')
    const light = await bar(p)
    await setTheme(p, 'dark')
    const dark = await bar(p)
    ok(light.word === 'acme/decks' && light.wordW > 0, `the name replaces bento/slides ("${light.word}")`)
    ok(light.shown.length === 1 && light.shown[0].tag === 'img' && light.shown[0].src === PNG && Math.abs(light.shown[0].h - 20) < 0.6 && Math.abs(light.shown[0].w - 40) < 1.5,
      `light: the logo is one <img>, 20px tall, 2:1 kept (${JSON.stringify(light.shown.map((s) => [s.tag, s.w, s.h]))})`)
    ok(dark.shown.length === 1 && dark.shown[0].tag === 'img' && dark.shown[0].src === SVG_URI && Math.abs(dark.shown[0].h - 20) < 0.6,
      `dark: the dark logo shows instead, as an <img> (${JSON.stringify(dark.shown.map((s) => [s.tag, s.w, s.h]))})`)
    ok(light.svgs === 0 && dark.svgs === 0, 'no <svg> element in the logo button: the SVG logo is an image, not markup')
    await setTheme(p, 'light')
    await p.locator('.ed-logo').click()
    await p.locator('.ed-file-menu [data-cmd="about"]').click()
    const about = await p.evaluate(() => document.querySelector('.ed-about-logo b')?.textContent ?? '')
    ok(about === 'bento/slides', `the About dialog stays bento/slides ("${about}")`)
    ok(errors.length === 0, `no page error${errors.length ? ': ' + errors[0] : ''}`)
    await ctx.close()
  }

  // --- 3. markup never reaches the DOM --------------------------------------
  console.log('\nan old file with markup opens on the default mark\n')
  const OLD = {
    'markup as the logo': [{ logo: MARKUP, logoDark: MARKUP, name: 'acme' }, undefined],
    'markup in the asset it names': [{ logo: 'asset:mk', name: 'acme' }, { mk: MARKUP }],
    'markup inside a non-image data: URI': [{ logo: 'data:text/html,' + encodeURIComponent(MARKUP), logoDark: 'asset:x', name: 'acme' }, { x: 'data:application/xml,' + encodeURIComponent(MARKUP) }],
  }
  for (const [name, [brand, assets]] of Object.entries(OLD)) {
    const { p, ctx, errors } = await open(fileWith(deck(brand, assets)))
    for (const t of ['light', 'dark']) {
      await setTheme(p, t)
      const b = await bar(p)
      ok(isDefault(b) && b.word === 'acme' && b.foreign === 0 && b.ran === null && /^File/.test(b.aria),
        `${name} (${t}): default mark, the name, nothing of the markup in the DOM, nothing run`)
    }
    ok(errors.length === 0, `${name}: opens with no page error${errors.length ? ': ' + errors[0] : ''}`)
    // the same through loadDoc: the gate refuses it, the bar stays default
    const r = await p.evaluate((j) => { window.bento.loadDoc(j); return { logo: window.bento.doc.theme.brand?.logo ?? null, ran: window.__brandRan ?? null } }, JSON.stringify(deck(brand, assets)))
    const b = await bar(p)
    ok(isDefault(b) && b.foreign === 0 && r.ran === null && !(typeof r.logo === 'string' && /<svg/i.test(r.logo)), `${name}: loadDoc keeps it out too`)
    await ctx.close()
  }

  // --- 4. the inspector ------------------------------------------------------
  console.log('\nthe inspector: set, change, remove, undo\n')
  {
    const { p, ctx, errors } = await open(fileWith(deck()))
    await p.evaluate(() => window.bento.select?.([]))
    const ensureRows = async () => {
      await p.waitForSelector('.ed-brand-name', { state: 'attached' })
      const vis = await p.evaluate(() => document.querySelector('.ed-brand-name').getBoundingClientRect().height > 0)
      if (!vis) {
        await p.evaluate(() => {
          const head = [...document.querySelectorAll('.ed-props .ed-section')].find((h) => /Deck/.test(h.textContent))
          ;(head.querySelector('button') ?? head).click()
        })
        await p.waitForTimeout(400)
      }
      await p.evaluate(() => document.querySelector('.ed-brand-name').scrollIntoView({ block: 'center' }))
    }
    const state = () => p.evaluate(() => ({ brand: window.bento.doc.theme.brand ?? null, assets: Object.keys(window.bento.doc.assets ?? {}) }))
    const undo = async () => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(150) }
    const pick = async (key, file) => {
      await ensureRows()
      await p.evaluate(() => { document.querySelector('.ed-toast')?.remove(); window.__brandBefore = JSON.stringify(window.bento.doc.theme.brand ?? null) })
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click(`.ed-brand-pick[data-brand="${key}"]`)])
      await chooser.setFiles(file)
      // the shrink path is async: wait for the edit (or the refusal toast), then a frame
      await p.waitForFunction(() => JSON.stringify(window.bento.doc.theme.brand ?? null) !== window.__brandBefore || document.querySelector('.ed-toast'), null, { timeout: 10000 })
      await p.waitForTimeout(200)
    }
    const buf = (uri) => Buffer.from(uri.split(',')[1], 'base64')

    await ensureRows()
    const rows = await p.evaluate(() => [...document.querySelectorAll('.ed-props .ed-row')].filter((r) => r.querySelector('.ed-brand-name, .ed-brand-pick'))
      .map((r) => ({ label: r.querySelector(':scope > span')?.textContent, title: r.title, lines: r.querySelectorAll('.ed-hint').length })))
    ok(rows.length === 3 && rows.every((r) => r.title && r.lines === 0), `three Brand rows, each explained by a tooltip, no second line (${rows.map((r) => r.label).join(', ')})`)
    ok(!(await p.$('.ed-brand-remove')), 'no Remove brand while there is no brand')

    // set the name
    await p.fill('.ed-brand-name', 'Acme Conf')
    await p.press('.ed-brand-name', 'Enter')
    await p.evaluate(() => document.activeElement?.blur())
    await p.waitForTimeout(200)
    let b = await bar(p)
    ok(b.word === 'Acme Conf' && b.wordW > 0 && isDefault(b), `setting the name shows it with the default mark ("${b.word}")`)
    await undo()
    b = await bar(p)
    ok(b.word === 'bento/slides' && (await state()).brand === null, 'undo takes the name back to bento/slides and drops the brand')

    // set a logo
    await pick('logo', { name: 'wide.png', mimeType: 'image/png', buffer: buf(PNG) })
    let s = await state()
    b = await bar(p)
    ok(typeof s.brand?.logo === 'string' && s.brand.logo.startsWith('asset:') && s.brand.name === '', `picking a logo interns it and shows the logo alone (${JSON.stringify(s.brand)})`)
    ok(b.shown.length === 1 && b.shown[0].tag === 'img' && Math.abs(b.shown[0].h - 20) < 0.6 && b.word === null, `the top bar shows the picked picture, 20px tall, no wordmark (${JSON.stringify(b.shown)})`)
    const thumb = await p.evaluate(() => document.querySelector('.ed-brand-pick[data-brand="logo"] img')?.getBoundingClientRect().height ?? 0)
    ok(thumb > 0, `the Logo row shows the picture (${thumb}px)`)
    // change it
    await pick('logo', { name: 'square.png', mimeType: 'image/png', buffer: buf(PNG_SQ) })
    const s2 = await state()
    b = await bar(p)
    ok(s2.brand?.logo !== s.brand?.logo && b.shown[0]?.tag === 'img' && Math.abs(b.shown[0].w - 20) < 1, `picking another logo changes it (${b.shown[0]?.w}×${b.shown[0]?.h})`)
    await undo()
    ok((await state()).brand?.logo === s.brand?.logo, 'undo puts the first logo back')
    // a dark logo
    await pick('logoDark', { name: 'dark.png', mimeType: 'image/png', buffer: buf(PNG_SQ) })
    const s3 = await state()
    await setTheme(p, 'dark')
    b = await bar(p)
    ok(typeof s3.brand?.logoDark === 'string' && b.shown.length === 1 && Math.abs(b.shown[0].w - 20) < 1, `the dark logo shows in dark theme (${JSON.stringify(b.shown)})`)
    await setTheme(p, 'light')
    await undo()
    ok((await state()).brand?.logoDark === undefined, 'undo takes the dark logo away')
    // a file that is not a picture
    const before = JSON.stringify(await state())
    await pick('logo', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('<svg onload="window.__brandRan=5"/>') })
    const toast = await p.evaluate(() => document.querySelector('.ed-toast')?.textContent ?? '')
    ok(JSON.stringify(await state()) === before && /logo/i.test(toast), `a file that is not a picture changes nothing and says so ("${toast}")`)
    // an SVG file with a script: an <img>, never markup
    await pick('logo', { name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG_SCRIPT) })
    const s4 = await state()
    b = await bar(p)
    const stored = await p.evaluate((k) => window.bento.doc.assets[k], s4.brand.logo.slice(6))
    ok(/^data:image\/svg\+xml[;,]/.test(stored) && b.shown[0]?.tag === 'img' && b.svgs === 0 && b.foreign === 0 && b.ran === null,
      `an SVG file is stored as a data:image/svg+xml URI and drawn as an <img>; its script never runs (${stored.slice(0, 26)}…)`)
    await undo()
    // remove
    await ensureRows()
    const pre = await state()
    await p.click('.ed-brand-remove')
    await p.waitForTimeout(200)
    b = await bar(p)
    ok((await state()).brand === null && isDefault(b) && b.word === 'bento/slides', 'Remove brand puts the default mark and name back')
    await undo()
    b = await bar(p)
    ok(JSON.stringify((await state()).brand) === JSON.stringify(pre.brand) && b.shown[0]?.tag === 'img', 'undo of Remove brand brings the brand back')

    // --- 5. save → reopen ----------------------------------------------------
    console.log('\nsave → reopen\n')
    await ensureRows()
    await p.fill('.ed-brand-name', 'Acme Conf')
    await p.press('.ed-brand-name', 'Enter')
    await p.evaluate(() => document.activeElement?.blur())
    await p.waitForTimeout(200)
    const saved = await state()
    const html = await p.evaluate(() => window.bento.serialize())
    ok(errors.length === 0, `the inspector rows ran with no page error${errors.length ? ': ' + errors[0] : ''}`)
    await ctx.close()
    const re = await open(writeHtml(html))
    const back = await re.p.evaluate(() => ({ brand: window.bento.doc.theme.brand ?? null, assets: window.bento.doc.assets ?? {} }))
    b = await bar(re.p)
    ok(JSON.stringify(back.brand) === JSON.stringify(saved.brand) && typeof back.assets[saved.brand.logo.slice(6)] === 'string',
      `the brand and its asset survive save → reopen (${JSON.stringify(back.brand)})`)
    ok(b.word === 'Acme Conf' && b.shown[0]?.tag === 'img' && Math.abs(b.shown[0].h - 20) < 0.6, 'the reopened top bar shows the logo and name')
    ok(re.errors.length === 0, 'the reopened file has no page error')
    await re.ctx.close()
  }
} finally { await browser.close() }

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
