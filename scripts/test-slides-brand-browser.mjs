// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// doc.theme.brand in a browser: the top bar's guarantees, the inspector's Brand
// rows, undo, live sync, and save → reopen.
//
//   npm run build:single --prefix slides && node scripts/test-slides-brand-browser.mjs
//   node scripts/test-slides-brand-browser.mjs --mutants   (each mutant red on its row; harness only)
//
// Two layers. Every row MEASURES (getBoundingClientRect), never reads a style back.
//   [harness]  slides/src/editor/brand.ts and slides/src/styles.css, bundled into
//              a blank page (BENTO_SLIDES_SRC points it at a mutated copy): the
//              top bar's guarantees, and the mutation target —
//                · a name is text: markup in it shows literally, makes no element
//                  and fetches nothing;
//                · a name over 200 characters falls back to bento/slides, and a
//                  200-character one is capped on screen (220px);
//                · a very wide logo is capped at 140px, 20px tall;
//                · a logo that is not an inline image (markup, a non-image data:
//                  URI, an asset: ref) and a malformed brand (a name that is not
//                  a string, a brand that is a string or an array) give the
//                  default mark, nothing of them in the DOM, no throw.
//   [real]     the built single-file editor:
//                1. default: the built-in mark and bento/slides;
//                2. a picture logo, a dark logo and a name, in their theme;
//                3. an old file with markup or a malformed brand opens on the
//                   default mark with no error, its Deck rows still work, and
//                   the same values arriving by a live-sync op (BroadcastChannel,
//                   after a positive control op) leave it standing;
//                4. the Brand rows set, change and remove the brand, each one
//                   undo step; a non-picture is refused; an SVG file is an <img>;
//                5. the brand survives save → reopen, inline.
// The node half (gates, sync engine, schema, 1.3.1 round trip) is
// scripts/test-slides-brand.ts.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = process.env.BENTO_SLIDES_SRC || path.join(ROOT, 'slides/src')
const ONLY = process.env.BENTO_BRAND_ONLY || ''

// ---- mutants: each loosens one guarantee in a copy of slides/src ----------------------------
const MUTANTS = [
  { name: '(a) the name is written as markup', row: '[harness] a name is text',
    edits: [{ file: 'editor/brand.ts', from: '    label.textContent = brand.name', to: '    label.innerHTML = brand.name' }] },
  { name: '(b) the 140px logo cap is removed', row: '[harness] a very wide logo',
    edits: [{ file: 'styles.css', from: ' max-width: 140px;', to: '' }] },
  { name: '(c) the 200-character name cap is removed', row: '[harness] a 201-character name',
    edits: [{ file: 'brand.ts', from: "  return typeof v === 'string' && v.length <= BRAND_NAME_MAX", to: "  return typeof v === 'string'" }] },
  { name: '(d) the wordmark width cap is removed', row: '[harness] a 200-character name',
    edits: [{ file: 'styles.css', from: '.ed-logo > b { max-width: 220px;', to: '.ed-logo > b {' }] },
  { name: '(e) any string is a logo', row: '[harness] not an inline image',
    edits: [{ file: 'brand.ts', from: '  return isBrandImage(ref) ? ref : undefined', to: "  return typeof ref === 'string' ? ref : undefined" }] },
  { name: '(f) a non-image logo is drawn as markup', row: '[harness] not an inline image',
    edits: [
      { file: 'brand.ts', from: '  return isBrandImage(ref) ? ref : undefined', to: "  return typeof ref === 'string' ? ref : undefined" },
      { file: 'editor/brand.ts', from: '  return src ? buildImgMark(src, extraClass) : undefined', to: "  if (src && !src.startsWith('data:image/')) { const sp = document.createElement('span'); sp.className = 'ed-logo-mark'; sp.innerHTML = src; return sp }\n  return src ? buildImgMark(src, extraClass) : undefined" },
    ] },
  { name: '(g) a brand that is not an object is read as one', row: '[harness] malformed',
    edits: [{ file: 'editor/brand.ts', from: '  const brand = isBrandObject(doc.theme?.brand) ? doc.theme.brand : undefined', to: '  const brand = doc.theme?.brand as any' },
      { file: 'editor/brand.ts', from: "    name: isValidName(brand?.name) ? brand.name.trim() : undefined,", to: "    name: brand?.name === undefined ? undefined : String(brand.name).trim()," }] },
]
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-slides-brand-browser.mjs', MUTANTS.map((m) => ({ name: m.name, edits: m.edits.map((e) => ({ file: `slides/src/${e.file}`, from: e.from, to: e.to })) })))

if (process.argv.includes('--mutants')) {
  let killed = 0, n = 0
  const run = (env) => spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { encoding: 'utf8', env: { ...process.env, BENTO_BRAND_ONLY: 'harness', ...env }, timeout: 300_000 })
  const control = run({})
  const cOk = control.status === 0 && /checks passed/.test(control.stdout)
  console.log(`${cOk ? 'ok  ' : 'FAIL'}  positive control: the unmutated harness passes (${(control.stdout.match(/\d+\/\d+ checks passed/) ?? ['no count'])[0]})`)
  for (const m of MUTANTS) {
    n++
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'slides-brand-mut-'))
    fs.cpSync(path.join(ROOT, 'slides/src'), path.join(d, 'src'), { recursive: true })
    let applied = true
    for (const e of m.edits) {
      const f = path.join(d, 'src', e.file)
      const src = fs.readFileSync(f, 'utf8')
      const c = src.split(e.from).length - 1
      if (c !== 1) { console.log(`FAIL  ${m.name}: its anchor in ${e.file} occurs ${c} times (exactly one expected)`); applied = false; break }
      fs.writeFileSync(f, src.replace(e.from, () => e.to))
    }
    if (!applied) { fs.rmSync(d, { recursive: true, force: true }); continue }
    const r = run({ BENTO_SLIDES_SRC: path.join(d, 'src') })
    fs.rmSync(d, { recursive: true, force: true })
    const red = r.stdout.split('\n').filter((l) => l.includes('FAIL') && l.includes(m.row))
    const dead = r.status !== 0 && red.length > 0 && /checks passed/.test(r.stdout)
    if (dead) killed++
    console.log(`${dead ? 'killed  ' : 'SURVIVED'}  ${m.name}: ${red[0]?.trim() ?? `(exit ${r.status}, no FAIL on "${m.row}")${r.stderr ? ' ' + r.stderr.slice(0, 200) : ''}`}`)
  }
  console.log(`\n${killed}/${n} mutants killed`)
  process.exit(cOk && killed === n ? 0 : 1)
}

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-brand-')))

const SVG_SCRIPT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><script>window.__brandRan=1</script><rect width="32" height="32" fill="#2a9d8f" onload="window.__brandRan=2"/></svg>'
const SVG_URI = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#e76f51"/></svg>')
const MARKUP = '<svg viewBox="0 0 32 32" class="ed-about-overlay"><script>window.__brandRan=3</script><rect width="32" height="32" onload="window.__brandRan=4"/></svg>'
const NAME_MARKUP = '<img src="http://127.0.0.1:9/beacon.png" onerror="window.__brandRan=9"><b>x</b>'
const MALFORMED = {
  'a name that is an object': { name: { toString: 1 } },
  'a brand that is a string': 'acme',
  'a brand that is an array': ['data:image/png;base64,iVBORw0KGgo=', 'acme'],
}
const NOT_IMAGE = {
  'markup as the logo': MARKUP,
  'markup inside a non-image data: URI': 'data:text/html,' + encodeURIComponent(MARKUP),
  'an asset: ref': 'asset:mk',
}

// what the top bar shows, measured
const barIn = (root) => {
  const logo = document.querySelector(root)
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1) } }
  const shown = [...logo.querySelectorAll('.ed-logo-mark')].filter((m) => m.getBoundingClientRect().width > 0)
  const word = logo.querySelector(':scope > b')
  return {
    word: word?.textContent ?? null,
    wordW: box(word)?.w ?? 0,
    wordKids: word ? word.querySelectorAll('*').length : 0,
    shown: shown.map((m) => ({ tag: m.localName, src: m.getAttribute('src') ?? '', ...box(m) })),
    svgs: logo.querySelectorAll('svg').length,
    defaultRects: logo.querySelectorAll('svg.ed-logo-mark rect').length,
    foreign: logo.querySelectorAll('script, style, [onload], [onerror], [onclick], .ed-about-overlay, foreignObject, span.ed-logo-mark').length,
    ran: window.__brandRan ?? null,
    aria: logo.getAttribute('aria-label') ?? '',
  }
}
const isDefault = (b) => b.shown.length === 1 && b.shown[0].tag === 'svg' && b.defaultRects === 4 && b.svgs === 1

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const pngOf = (p, w, h, fill) => p.evaluate(([w, h, fill]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, w, h); return c.toDataURL('image/png') }, [w, h, fill])

try {
  // ===== [harness] ==========================================================================
  if (!ONLY || ONLY === 'harness') {
    console.log('\n=== [harness] editor/brand.ts + styles.css in a blank page\n')
    const out = path.join(dir, 'brand-harness.js')
    fs.writeFileSync(path.join(dir, 'entry.ts'), `export { renderTopbarBrand, resolveBrand } from ${JSON.stringify(path.join(SRC, 'editor/brand.ts'))}\n`)
    execFileSync(path.join(ROOT, 'slides/node_modules/.bin/esbuild'), [path.join(dir, 'entry.ts'), '--bundle', '--format=iife', '--global-name=__brand', `--outfile=${out}`, '--log-level=error'])
    const css = fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8')
    const p = await browser.newPage({ viewport: { width: 1440, height: 400 } })
    const errors = []
    const requests = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => { if (!r.url().startsWith('data:')) requests.push(r.url()) })
    await p.route(/^https?:/, (r) => r.abort())
    await p.setContent(`<!doctype html><html data-theme="light"><head><style>${css.replace(/<\/style/gi, '')}</style></head><body><div class="ed-root"><header class="ed-topbar"><button class="ed-logo" type="button" aria-label="File"></button></header></div></body></html>`)
    await p.addScriptTag({ path: out })
    const show = (doc) => p.evaluate(([doc, barSrc]) => {
      const button = document.querySelector('.ed-logo')
      let threw = null
      try { window.__brand.renderTopbarBrand(button, window.__brand.resolveBrand(doc)) } catch (e) { threw = String(e) }
      return new Promise((res) => requestAnimationFrame(() => res({ threw, ...new Function('return ' + barSrc)()('.ed-logo') })))
    }, [doc, barIn.toString()])
    const docOf = (brand) => ({ theme: brand === undefined ? {} : { brand } })
    const PNG = await pngOf(p, 64, 32, '#264653')
    const WIDE = await pngOf(p, 2000, 20, '#2a9d8f')

    let b = await show(docOf({ logo: PNG, name: 'acme' }))
    ok(!b.threw && b.shown[0]?.tag === 'img' && Math.abs(b.shown[0].h - 20) < 0.6 && Math.abs(b.shown[0].w - 40) < 1.5 && b.word === 'acme',
      `[harness] control: a picture logo is one <img>, 20px tall, 2:1 kept, with its name (${JSON.stringify(b.shown.map((x) => [x.tag, x.w, x.h]))})`)

    const before = requests.length
    b = await show(docOf({ name: NAME_MARKUP }))
    await p.waitForTimeout(300)
    ok(!b.threw && b.word === NAME_MARKUP && b.wordKids === 0 && b.foreign === 0 && b.ran === null && requests.length === before,
      `[harness] a name is text: markup in it shows literally, makes no element, fetches nothing (${b.wordKids} elements, ${requests.length - before} requests)`)

    b = await show(docOf({ name: 'n'.repeat(201) }))
    ok(!b.threw && b.word === 'bento/slides', `[harness] a 201-character name falls back to bento/slides ("${String(b.word).slice(0, 20)}…")`)

    b = await show(docOf({ name: 'W'.repeat(200) }))
    ok(!b.threw && b.word === 'W'.repeat(200) && b.wordW > 100 && b.wordW <= 220.5, `[harness] a 200-character name is capped on screen at 220px (${b.wordW}px)`)

    b = await show(docOf({ logo: WIDE, name: 'acme' }))
    ok(!b.threw && b.shown[0]?.tag === 'img' && b.shown[0].w <= 140.5 && b.shown[0].w > 100 && Math.abs(b.shown[0].h - 20) < 0.6,
      `[harness] a very wide logo (2000×20) is capped at 140px, 20px tall (${b.shown[0]?.w}×${b.shown[0]?.h})`)

    for (const [name, logo] of Object.entries(NOT_IMAGE)) {
      b = await show({ theme: { brand: { logo, logoDark: logo, name: 'acme' } }, assets: { mk: PNG } })
      ok(!b.threw && isDefault(b) && b.foreign === 0 && b.ran === null && b.word === 'acme', `[harness] not an inline image, ${name}: the default mark, nothing of it in the DOM`)
    }
    for (const [name, brand] of Object.entries(MALFORMED)) {
      b = await show(docOf(brand))
      ok(!b.threw && isDefault(b) && b.word === 'bento/slides', `[harness] malformed, ${name}: no throw, the default mark and name${b.threw ? ' — ' + b.threw : ''}`)
    }
    ok(errors.length === 0, `[harness] no page error${errors.length ? ': ' + errors[0] : ''}`)
    await p.close()
  }

  // ===== [real] =============================================================================
  if (!ONLY || ONLY === 'real') {
    console.log('\n=== [real] the built editor\n')
    const shell = fs.readFileSync(path.join(ROOT, 'slides/dist-single/Bento_Slides.bento.html'), 'utf8')
    const OPEN = '<script type="application/bento+json" id="bento-doc">'
    const CLOSE = '</' + 'script>'
    const fileWith = (doc) => {
      const a = shell.indexOf(OPEN) + OPEN.length
      const f = path.join(dir, `d${Math.random().toString(36).slice(2)}.bento.html`)
      fs.writeFileSync(f, shell.slice(0, a) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(CLOSE, a)))
      return f
    }
    const writeHtml = (html) => { const f = path.join(dir, `s${Math.random().toString(36).slice(2)}.bento.html`); fs.writeFileSync(f, html); return f }
    const deck = (brand, assets) => ({
      format: 'bento/slides', version: 1, title: 'brand', docId: 'brand-rig-doc',
      size: { width: 1280, height: 720 },
      theme: { background: '#ffffff', color: '#1E2A3A', accent: '#f7a600', fontFamily: 'system-ui', ...(brand !== undefined ? { brand } : {}) },
      ...(assets ? { assets } : {}),
      slides: [{ id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: [] }],
    })
    async function open(file) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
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
    const bar = (p) => p.evaluate((src) => new Function('return ' + src)()('.ed-topbar .ed-logo'), barIn.toString())
    const setTheme = (p, t) => p.evaluate((t) => { document.documentElement.dataset.theme = t }, t)
    const ensureRows = async (p) => {
      await p.waitForSelector('.ed-brand-name', { state: 'attached', timeout: 5000 })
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
    const setName = async (p, v) => {
      await ensureRows(p)
      await p.fill('.ed-brand-name', v)
      await p.press('.ed-brand-name', 'Enter')
      await p.evaluate(() => document.activeElement?.blur())
      await p.waitForTimeout(200)
    }

    const made = await open()
    const PNG = await pngOf(made.p, 64, 32, '#264653')
    const PNG_SQ = await pngOf(made.p, 32, 32, '#f4a261')

    // --- 1. default
    console.log('default\n')
    {
      const b = await bar(made.p)
      ok(isDefault(b) && b.word === 'bento/slides', `no brand: the built-in mark and bento/slides (${b.word}, ${b.defaultRects} rects)`)
      await made.ctx.close()
    }

    // --- 2. a picture brand
    console.log('\na picture logo, a dark logo and a name\n')
    {
      const { p, ctx, errors } = await open(fileWith(deck({ logo: PNG, logoDark: SVG_URI, name: 'acme/decks' })))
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

    // --- 3. old files: markup, non-images, malformed brands; and by sync
    console.log('\nan old file with markup or a malformed brand opens on the default mark\n')
    const OLD = {
      ...Object.fromEntries(Object.entries(NOT_IMAGE).map(([k, v]) => [k, [{ logo: v, logoDark: v, name: 'acme' }, { mk: PNG }, 'acme']])),
      ...Object.fromEntries(Object.entries(MALFORMED).map(([k, v]) => [k, [v, undefined, 'bento/slides']])),
    }
    // a file that never finishes opening is a FAIL row, not a crash of the rig
    const tryOpen = async (name, file) => {
      try { return await open(file) } catch (e) { ok(false, `${name}: the file finishes opening (${String(e.message).split('\n')[0]})`); return null }
    }
    for (const [name, [brand, assets, word]] of Object.entries(OLD)) {
      const o = await tryOpen(name, fileWith(deck(brand, assets)))
      if (!o) continue
      const { p, ctx, errors } = o
      for (const t of ['light', 'dark']) {
        await setTheme(p, t)
        const b = await bar(p)
        ok(isDefault(b) && b.word === word && b.foreign === 0 && b.ran === null && /^File/.test(b.aria),
          `${name} (${t}): opens on the default mark ("${b.word}"), nothing of it in the DOM, nothing run`)
      }
      await setTheme(p, 'light')
      let rowsOk = false
      try { await ensureRows(p); rowsOk = true } catch {}
      ok(rowsOk && errors.length === 0, `${name}: opens with no page error and its Deck rows are built${errors.length ? ': ' + errors[0] : ''}`)
      if (rowsOk) {
        await setName(p, 'Fixed')
        const s = await p.evaluate(() => window.bento.doc.theme.brand)
        ok((await bar(p)).word === 'Fixed' && s && typeof s === 'object' && !Array.isArray(s) && s.name === 'Fixed' && Object.keys(s).every((k) => ['logo', 'logoDark', 'name'].includes(k)) && errors.length === 0,
          `${name}: setting a name from the Deck rows replaces it with a clean brand (${JSON.stringify(s).slice(0, 60)})`)
      }
      // the same values through loadDoc: the gate refuses them
      const r = await p.evaluate((j) => { window.bento.loadDoc(j); return { logo: window.bento.doc.theme.brand?.logo ?? null, ran: window.__brandRan ?? null } }, JSON.stringify(deck(brand, assets)))
      const b = await bar(p)
      ok(isDefault(b) && b.foreign === 0 && r.ran === null && !(typeof r.logo === 'string' && !r.logo.startsWith('data:image/')) && errors.length === 0, `${name}: loadDoc keeps it out too`)
      await ctx.close()
    }

    console.log('\nthe same values arriving by a live-sync op (BroadcastChannel)\n')
    for (const [name, brand] of Object.entries({ ...Object.fromEntries(Object.entries(NOT_IMAGE).map(([k, v]) => [k, { logo: v, name: 'acme' }])), ...MALFORMED })) {
      const { p, ctx, errors } = await open(fileWith(deck()))
      await ensureRows(p)
      const send = (brand, l) => p.evaluate(([brand, l]) => {
        const theme = { ...window.bento.doc.theme, brand }
        const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`)
        ch.postMessage({ t: 'ops', a: 'peer-' + l, ops: [{ a: 'peer-' + l, s: 1, l, op: 'set', k: 'theme', v: theme }], pv: 2 })
        ch.close()
      }, [brand, l])
      // positive control: a good brand by the same path reaches the bar
      await send({ name: 'via-sync' }, 900001)
      await p.waitForFunction(() => document.querySelector('.ed-logo > b')?.textContent === 'via-sync', null, { timeout: 5000 }).catch(() => {})
      const ctl = await bar(p)
      await send(brand, 900002)
      await p.waitForFunction((b) => JSON.stringify(window.bento.doc.theme.brand) === JSON.stringify(b), brand, { timeout: 5000 }).catch(() => {})
      await p.waitForTimeout(300)
      const got = await p.evaluate(() => JSON.stringify(window.bento.doc.theme.brand))
      const b = await bar(p)
      const rows = await p.evaluate(() => !!document.querySelector('.ed-brand-name'))
      ok(ctl.word === 'via-sync' && got === JSON.stringify(brand) && isDefault(b) && b.foreign === 0 && b.ran === null && rows && errors.length === 0,
        `${name} by a sync op: applied (control reached the bar first), the default mark, the Deck rows still built, no page error${errors.length ? ': ' + errors[0] : ''}`)
      await ctx.close()
    }

    // --- 4. the inspector
    console.log('\nthe inspector: set, change, remove, undo\n')
    {
      const { p, ctx, errors } = await open(fileWith(deck()))
      const state = () => p.evaluate(() => ({ brand: window.bento.doc.theme.brand ?? null, assets: Object.keys(window.bento.doc.assets ?? {}) }))
      const undo = async () => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(150) }
      const pick = async (key, file) => {
        await ensureRows(p)
        await p.evaluate(() => { document.querySelector('.ed-toast')?.remove(); window.__brandBefore = JSON.stringify(window.bento.doc.theme.brand ?? null) })
        const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click(`.ed-brand-pick[data-brand="${key}"]`)])
        await chooser.setFiles(file)
        // the shrink path is async: wait for the edit (or the refusal toast), then a frame
        await p.waitForFunction(() => JSON.stringify(window.bento.doc.theme.brand ?? null) !== window.__brandBefore || document.querySelector('.ed-toast'), null, { timeout: 10000 })
        await p.waitForTimeout(200)
      }
      const buf = (uri) => Buffer.from(uri.split(',')[1], 'base64')

      await ensureRows(p)
      const rows = await p.evaluate(() => [...document.querySelectorAll('.ed-props .ed-row')].filter((r) => r.querySelector('.ed-brand-name, .ed-brand-pick'))
        .map((r) => ({ label: r.querySelector(':scope > span')?.textContent, title: r.title, lines: r.querySelectorAll('.ed-hint').length })))
      ok(rows.length === 3 && rows.every((r) => r.title && r.lines === 0), `three Brand rows, each explained by a tooltip, no second line (${rows.map((r) => r.label).join(', ')})`)
      ok(!(await p.$('.ed-brand-remove')), 'no Remove brand while there is no brand')

      await setName(p, 'Acme Conf')
      let b = await bar(p)
      ok(b.word === 'Acme Conf' && b.wordW > 0 && isDefault(b), `setting the name shows it with the default mark ("${b.word}")`)
      await undo()
      b = await bar(p)
      ok(b.word === 'bento/slides' && (await state()).brand === null, 'undo takes the name back to bento/slides and drops the brand')

      await pick('logo', { name: 'wide.png', mimeType: 'image/png', buffer: buf(PNG) })
      const s = await state()
      b = await bar(p)
      ok(typeof s.brand?.logo === 'string' && s.brand.logo.startsWith('data:image/png') && s.brand.name === '' && s.assets.length === 0,
        `picking a logo stores it inline (not in doc.assets) and shows the logo alone (${JSON.stringify(s.brand).slice(0, 60)}…)`)
      ok(b.shown.length === 1 && b.shown[0].tag === 'img' && Math.abs(b.shown[0].h - 20) < 0.6 && b.word === null, `the top bar shows the picked picture, 20px tall, no wordmark (${JSON.stringify(b.shown.map((x) => [x.tag, x.w, x.h]))})`)
      const thumb = await p.evaluate(() => document.querySelector('.ed-brand-pick[data-brand="logo"] img')?.getBoundingClientRect().height ?? 0)
      ok(thumb > 0, `the Logo row shows the picture (${thumb}px)`)
      await pick('logo', { name: 'square.png', mimeType: 'image/png', buffer: buf(PNG_SQ) })
      const s2 = await state()
      b = await bar(p)
      ok(s2.brand?.logo !== s.brand?.logo && b.shown[0]?.tag === 'img' && Math.abs(b.shown[0].w - 20) < 1, `picking another logo changes it (${b.shown[0]?.w}×${b.shown[0]?.h})`)
      await undo()
      ok((await state()).brand?.logo === s.brand?.logo, 'undo puts the first logo back')
      await pick('logoDark', { name: 'dark.png', mimeType: 'image/png', buffer: buf(PNG_SQ) })
      const s3 = await state()
      await setTheme(p, 'dark')
      b = await bar(p)
      ok(typeof s3.brand?.logoDark === 'string' && b.shown.length === 1 && Math.abs(b.shown[0].w - 20) < 1, `the dark logo shows in dark theme (${JSON.stringify(b.shown.map((x) => [x.tag, x.w, x.h]))})`)
      await setTheme(p, 'light')
      await undo()
      ok((await state()).brand?.logoDark === undefined, 'undo takes the dark logo away')
      const before = JSON.stringify(await state())
      await pick('logo', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('<svg onload="window.__brandRan=5"/>') })
      const toast = await p.evaluate(() => document.querySelector('.ed-toast')?.textContent ?? '')
      ok(JSON.stringify(await state()) === before && /logo/i.test(toast), `a file that is not a picture changes nothing and says so ("${toast}")`)
      await pick('logo', { name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG_SCRIPT) })
      const s4 = await state()
      b = await bar(p)
      ok(/^data:image\/svg\+xml[;,]/.test(s4.brand?.logo ?? '') && b.shown[0]?.tag === 'img' && b.svgs === 0 && b.foreign === 0 && b.ran === null,
        `an SVG file is stored as a data:image/svg+xml URI and drawn as an <img>; its script never runs (${(s4.brand?.logo ?? '').slice(0, 26)}…)`)
      await undo()
      await ensureRows(p)
      const pre = await state()
      await p.click('.ed-brand-remove')
      await p.waitForTimeout(200)
      b = await bar(p)
      ok((await state()).brand === null && isDefault(b) && b.word === 'bento/slides', 'Remove brand puts the default mark and name back')
      await undo()
      b = await bar(p)
      ok(JSON.stringify((await state()).brand) === JSON.stringify(pre.brand) && b.shown[0]?.tag === 'img', 'undo of Remove brand brings the brand back')

      // --- 5. save → reopen
      console.log('\nsave → reopen\n')
      await setName(p, 'Acme Conf')
      const saved = await state()
      const html = await p.evaluate(() => window.bento.serialize())
      ok(errors.length === 0, `the inspector rows ran with no page error${errors.length ? ': ' + errors[0] : ''}`)
      await ctx.close()
      const re = await open(writeHtml(html))
      const back = await re.p.evaluate(() => ({ brand: window.bento.doc.theme.brand ?? null, assets: Object.keys(window.bento.doc.assets ?? {}) }))
      b = await bar(re.p)
      ok(JSON.stringify(back.brand) === JSON.stringify(saved.brand) && back.brand.logo.startsWith('data:image/') && back.assets.length === 0,
        `the brand survives save → reopen, the logo inline (${JSON.stringify(back.brand).slice(0, 60)}…)`)
      ok(b.word === 'Acme Conf' && b.shown[0]?.tag === 'img' && Math.abs(b.shown[0].h - 20) < 0.6, 'the reopened top bar shows the logo and name')
      ok(re.errors.length === 0, 'the reopened file has no page error')
      await re.ctx.close()
    }
  }
} finally { await browser.close() }

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
