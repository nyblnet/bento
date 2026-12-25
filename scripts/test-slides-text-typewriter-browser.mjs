// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The text typewriter (fx.typeWriter on TextElement): types on entry and
// morphs from the shared leading prefix in the show, and nowhere else (#1111).
//
//   npm run build:single --prefix slides && node scripts/test-slides-text-typewriter-browser.mjs
//
// WHAT THIS PROVES, in the packaged document, on the animation engine's manual
// clock so every reading is at a known moment:
//   1. the editor never shows a typewriter cursor or temporary char spans;
//   2. selecting a text box in the editor's Animate tab shows the Typewriter
//      toggle, enabling it sets fx.typeWriter and reveals the deck-wide
//      Typewriter (s) speed control, and the Morph hint updates accurately
//      for paired text morphs with Typewriter on vs off;
//   3. presenting a slide with a rich TextElement (<b>, <i>) with fx.typeWriter
//      initially hides trailing chars behind one .bento-tw-cursor, reveals them
//      progressively without losing markup or jumping layout, and settles with
//      exact final HTML intact and zero leftover spans or cursor;
//   4. morphing between paired TextElements ("Hello world" → "Hello bento")
//      with fx.typeWriter keeps "Hello " visible immediately from frame 0 while
//      only "bento" types in character by character behind the cursor;
//   5. bulleted list morphs keep unchanged items visible while new items (and
//      their list markers) stay hidden until their first character types;
//   6. text containing MathML ($E=mc^2$) keeps internal math DOM intact (never
//      shattering <math>) and keeps unchanged leading math steady on morph;
//   7. M (reduced motion) mid-run settles immediately — all text shown, exact
//      DOM restored, no cursor, nothing resumes;
//   8. navigating away mid-run settles the outgoing slide cleanly with zero
//      page errors, and a long passage finishes inside the 6 s cap.

import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const shell = readFileSync(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'bento-text-typewriter-'))

const textEl = (id, html, extra = {}) => ({
  id, type: 'text', x: 100, y: 120, w: 960, h: 320,
  fontSize: 36, fontFamily: 'system-ui, sans-serif', fontWeight: 400,
  align: 'left', valign: 'top', lineHeight: 1.35, color: '#1E2A3A',
  html, ...extra,
})
const slide = (id, elements, extra = {}) => ({ id, background: '#ffffff', transition: 'none', notes: '', elements, ...extra })

const LONG_TEXT = '<p>' + Array.from({ length: 18 }, (_, i) => `Sentence ${i + 1} types cleanly inside the six-second cap.`).join(' ') + '</p>'

const doc = {
  format: 'bento/slides', version: 1, docId: 'text-typewriter-rig', title: 'text typewriter',
  size: { width: 1280, height: 720 },
  theme: { background: '#ffffff', color: '#1E2A3A', accent: '#f7a600', fontFamily: 'system-ui, sans-serif' },
  present: { typeWriterSeconds: 0.08 },
  slides: [
    // s1 (idx 0): plain text box for inspector test (starts without typeWriter)
    slide('s1', [textEl('intro', '<p>Plain intro</p>')]),
    // s2 (idx 1): rich HTML entry with bold + italic
    slide('s2', [textEl('rich', '<p>Hello <b>bold</b> <i>world</i>!</p>', { fx: { typeWriter: true } })]),
    // s3 (idx 2) -> s4 (idx 3): morph pair "Hello world" -> "Hello bento" + bulleted list morph + math morph
    slide('s3', [
      textEl('pair', '<p>Hello world</p>', { y: 80, h: 80 }),
      textEl('list', '<ul><li>First point</li></ul>', { y: 200, h: 160 }),
      textEl('math', '<p>Energy is $E=mc^2$</p>', { y: 400, h: 100 }),
    ]),
    slide('s4', [
      textEl('pair', '<p>Hello bento</p>', { x: 160, y: 100, h: 80, fx: { typeWriter: true } }),
      textEl('list', '<ul><li>First point</li><li>Second point</li></ul>', { y: 200, h: 160, fx: { typeWriter: true } }),
      textEl('math', '<p>Energy is $E=mc^2$ always.</p>', { y: 400, h: 100, fx: { typeWriter: true } }),
    ], { transition: 'morph' }),
    // s5 (idx 4): mid-run reduced-motion & early-exit target
    slide('s5', [textEl('mid', '<p>Typing steadily across the slide</p>', { fx: { typeWriter: true } })]),
    // s6 (idx 5): long passage for 6 s cap
    slide('s6', [textEl('long', LONG_TEXT, { fontSize: 18, h: 520, fx: { typeWriter: true } })]),
    // s7 (idx 6): landing slide after leaving s5/s6
    slide('s7', [textEl('end', '<p>Done</p>')]),
  ],
}

const open = '<script type="application/bento+json" id="bento-doc">', close = '</' + 'script>'
const at = shell.indexOf(open) + open.length
const file = join(dir, 'deck.bento.html')
writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(close, at)))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.addInitScript(() => {
    try { localStorage.setItem('bento-slideshow-started', '1'); localStorage.setItem('bento-reduce-motion', 'off') } catch {}
  })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + file)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'), null, { timeout: 20000 })
  await p.waitForTimeout(600)

  console.log('\nthe editor & inspector\n')
  const edClean = await p.evaluate(() => ({
    cursors: document.querySelectorAll('.bento-tw-cursor, .bento-code-cursor').length,
    spans: document.querySelectorAll('.bento-tw-ch').length,
  }))
  ok(edClean.cursors === 0 && edClean.spans === 0, `editor renders no cursor or temp char spans (${edClean.cursors}/${edClean.spans})`)

  // Select text element on s1, switch to Animate tab, verify Typewriter toggle & speed field
  await p.locator('.ed-stage-scale [data-el-id="intro"]').click()
  await p.waitForTimeout(200)
  await p.locator('.ed-props .ed-tabs [role="tab"]', { hasText: 'Animate' }).click()
  await p.waitForTimeout(200)
  const inspBefore = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.ed-props .ed-row')]
    const findRow = (name) => rows.find((r) => r.querySelector('span')?.textContent?.trim() === name)
    const tw = findRow('Typewriter')
    const twS = findRow('Typewriter (s)')
    return {
      hasToggle: !!tw?.querySelector('input[type="checkbox"]'),
      checked: !!tw?.querySelector('input[type="checkbox"]')?.checked,
      hasSpeedBefore: !!twS,
    }
  })
  ok(inspBefore.hasToggle && !inspBefore.checked && !inspBefore.hasSpeedBefore,
    `inspector shows unchecked Typewriter toggle for selected text box without speed row yet (${JSON.stringify(inspBefore)})`)

  // Toggle Typewriter ON for intro -> fx.typeWriter becomes true and Typewriter (s) appears
  await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.ed-props .ed-row')]
    const tw = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Typewriter')
    tw?.querySelector('input[type="checkbox"]')?.click()
  })
  await p.waitForTimeout(200)
  const inspAfter = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.ed-props .ed-row')]
    const findRow = (name) => rows.find((r) => r.querySelector('span')?.textContent?.trim() === name)
    const tw = findRow('Typewriter')
    const twS = findRow('Typewriter (s)')
    const speedInput = twS?.querySelector('input')
    return {
      checked: !!tw?.querySelector('input[type="checkbox"]')?.checked,
      modelFx: window.bento.doc.slides[0].elements[0].fx?.typeWriter === true,
      hasSpeed: !!speedInput,
      speedVal: speedInput?.value,
    }
  })
  ok(inspAfter.checked && inspAfter.modelFx && inspAfter.hasSpeed && inspAfter.speedVal === '0.08',
    `toggling Typewriter on sets fx.typeWriter and reveals Typewriter (s) = 0.08 (${JSON.stringify(inspAfter)})`)

  // Edit Typewriter (s) to 0.2 -> updates doc.present.typeWriterSeconds
  await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.ed-props .ed-row')]
    const twS = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Typewriter (s)')
    const inp = twS?.querySelector('input')
    if (inp) { inp.value = '0.2'; inp.dispatchEvent(new Event('change', { bubbles: true })) }
  })
  await p.waitForTimeout(150)
  const editedSpeed = await p.evaluate(() => window.bento.doc.present?.typeWriterSeconds)
  ok(editedSpeed === 0.2, `editing Typewriter (s) writes doc.present.typeWriterSeconds (${editedSpeed})`)

  // Reset speed back to default 0.08 (deletes typeWriterSeconds) and toggle Typewriter OFF on s1
  await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.ed-props .ed-row')]
    const twS = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Typewriter (s)')
    const inp = twS?.querySelector('input')
    if (inp) { inp.value = '0.08'; inp.dispatchEvent(new Event('change', { bubbles: true })) }
  })
  await p.waitForTimeout(150)
  const resetSpeed = await p.evaluate(() => window.bento.doc.present?.typeWriterSeconds)
  ok(resetSpeed === undefined, `resetting Typewriter (s) to default 0.08 clears doc.present.typeWriterSeconds (${resetSpeed})`)

  // Toggle it back OFF so s1 stays plain for present mode
  await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.ed-props .ed-row')]
    const tw = rows.find((r) => r.querySelector('span')?.textContent?.trim() === 'Typewriter')
    tw?.querySelector('input[type="checkbox"]')?.click()
  })
  await p.waitForTimeout(200)

  // Inspect morph hint on s4's paired text element (Typewriter ON vs OFF)
  await p.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb')[3].click())
  await p.waitForTimeout(300)
  await p.locator('.ed-stage-scale [data-el-id="pair"]').click()
  await p.waitForTimeout(200)
  await p.locator('.ed-props .ed-tabs [role="tab"]', { hasText: 'Animate' }).click()
  await p.waitForTimeout(200)
  const morphHintOn = await p.evaluate(() =>
    [...document.querySelectorAll('.ed-props .ed-status')].map((n) => n.textContent?.trim()))
  ok(
    morphHintOn.some((s) => s.includes('Unchanged text stays steady'))
    && !morphHintOn.some((s) => s.includes('Text changes at once')),
    `paired text morph with Typewriter on hides stale "Text changes at once" hint (${JSON.stringify(morphHintOn)})`,
  )

  console.log('\nthe show\n')
  await p.evaluate(() => { document.querySelectorAll('.ed-sidebar .ed-thumb')[0].click(); window.bento.anim.setManual(true) })
  await p.waitForTimeout(200)
  await p.keyboard.press('F5')
  await p.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section'), null, { timeout: 10000 })
  await p.waitForTimeout(400)

  const tick = (secs) => p.evaluate((s) => { for (let t = 0; t < s; t += 0.05) window.bento.anim.tick(0.05) }, secs)
  const next = async () => { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150) }
  const prev = async () => { await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150) }

  // Read visible characters of a text element in present mode (walking text nodes + <math> atoms)
  const readText = (id) => p.evaluate((elId) => {
    const host = [...document.querySelectorAll(`.bento-present-overlay [data-el-id="${elId}"]`)].find((n) => n.closest('section.present'))
      ?? document.querySelector(`.bento-present-overlay [data-el-id="${elId}"]`)
    const inner = host.querySelector('.bento-text-inner')
    let visible = ''
    let hidden = ''
    const walk = (n) => {
      if (n.nodeType === 3) {
        const parentEl = n.parentElement
        const vis = parentEl ? getComputedStyle(parentEl).visibility !== 'hidden' : true
        if (vis) visible += n.data
        else hidden += n.data
        return
      }
      if (n.nodeType !== 1) return
      const el = n
      if (el.tagName.toUpperCase() === 'MATH') {
        const vis = getComputedStyle(el).visibility !== 'hidden'
        if (vis) visible += `[math:${el.textContent}]`
        else hidden += `[math:${el.textContent}]`
        return
      }
      for (const c of el.childNodes) walk(c)
    }
    walk(inner)
    const lis = [...inner.querySelectorAll('li')].map((li) => ({
      text: li.textContent,
      visible: getComputedStyle(li).visibility !== 'hidden',
    }))
    const mathEl = inner.querySelector('math')
    const curEl = host.querySelector('.bento-tw-cursor')
    const curRect = curEl ? curEl.getBoundingClientRect() : null
    return {
      visible,
      hidden,
      html: inner.innerHTML,
      boldText: inner.querySelector('b')?.textContent ?? null,
      italicText: inner.querySelector('i')?.textContent ?? null,
      tempSpans: inner.querySelectorAll('.bento-tw-ch').length,
      cursors: host.querySelectorAll('.bento-tw-cursor').length,
      cursorX: curRect ? curRect.left : null,
      lis,
      mathIntact: mathEl ? mathEl.querySelectorAll('.bento-tw-ch').length === 0 && mathEl.querySelectorAll('[data-sym]').length > 0 : null,
      boxHeight: inner.getBoundingClientRect().height,
    }
  }, id)

  // --- s2: rich HTML entry (<b>, <i>) ---
  await next() // s2
  const r0 = await readText('rich')
  ok(r0.visible.length === 0 && r0.hidden === 'Hello bold world!' && r0.cursors === 1,
    `s2 entry starts with all chars hidden behind 1 cursor (vis=${JSON.stringify(r0.visible)}, hid=${JSON.stringify(r0.hidden)}, cursors=${r0.cursors})`)
  await tick(0.55)
  const r1 = await readText('rich')
  await tick(0.5)
  const r2 = await readText('rich')
  ok(r1.visible.length > 0 && r2.visible.length > r1.visible.length && r2.visible.length < 'Hello bold world!'.length,
    `s2 reveals progressively char by char (${JSON.stringify(r1.visible)} → ${JSON.stringify(r2.visible)})`)
  ok(r0.cursorX !== null && r2.cursorX !== null && r2.cursorX > r0.cursorX,
    `cursor moves rightward as characters reveal (${r0.cursorX?.toFixed(1)} → ${r2.cursorX?.toFixed(1)})`)
  ok(Math.abs(r0.boxHeight - r2.boxHeight) < 0.5, `layout height stays rock-steady while typing (${r0.boxHeight.toFixed(1)} vs ${r2.boxHeight.toFixed(1)})`)
  ok(r1.boldText === 'bold' && r1.italicText === 'world', 'inline <b> and <i> markup stays intact during typing')
  await tick(4)
  const rEnd = await readText('rich')
  ok(rEnd.visible === 'Hello bold world!' && rEnd.hidden === '' && rEnd.cursors === 0 && rEnd.tempSpans === 0,
    `s2 settles whole with zero cursor and zero temp spans (vis=${JSON.stringify(rEnd.visible)}, cursors=${rEnd.cursors}, spans=${rEnd.tempSpans})`)
  ok(rEnd.html === '<p>Hello <b>bold</b> <i>world</i>!</p>', `exact final HTML restored (${rEnd.html})`)

  // --- s3 -> s4: morph pair ("Hello world" -> "Hello bento"), bullet morph, math morph ---
  await next(); await tick(1) // s3 (plain)
  await next() // s4 (morph arrival!)
  // Right at arrival (before 0.4 * 0.65 = 0.26 s typing delay finishes)
  const m0 = await readText('pair')
  const l0 = await readText('list')
  const math0 = await readText('math')
  ok(m0.visible === 'Hello ' && m0.hidden === 'bento' && m0.cursors === 1,
    `morph keeps "Hello " visible immediately while "bento" waits behind cursor (vis=${JSON.stringify(m0.visible)}, hid=${JSON.stringify(m0.hidden)}, cursors=${m0.cursors})`)
  ok(l0.lis.length === 2 && l0.lis[0].visible === true && l0.lis[1].visible === false,
    `list morph keeps bullet 1 visible and hides bullet 2 + marker before typing (${JSON.stringify(l0.lis)})`)
  ok(math0.mathIntact === true && math0.visible.includes('[math:') && math0.hidden === ' always.',
    `math morph keeps <math> intact and visible immediately while " always." awaits typing (vis=${JSON.stringify(math0.visible)}, hid=${JSON.stringify(math0.hidden)})`)

  await tick(0.45) // past delay, mid-typing of "bento"
  const m1 = await readText('pair')
  ok(m1.visible.startsWith('Hello ') && m1.visible.length > 'Hello '.length && m1.visible.length < 'Hello bento'.length && m1.cursors === 1,
    `morph types only the new suffix "bento" (${JSON.stringify(m1.visible)}, cursors=${m1.cursors})`)

  await tick(4) // finish all morph typewriters
  const mEnd = await readText('pair')
  const lEnd = await readText('list')
  const mathEnd = await readText('math')
  ok(mEnd.visible === 'Hello bento' && mEnd.hidden === '' && mEnd.cursors === 0 && mEnd.tempSpans === 0,
    `morph pair settles cleanly (${JSON.stringify(mEnd.visible)}, cursors=${mEnd.cursors}, spans=${mEnd.tempSpans})`)
  ok(lEnd.lis.every((li) => li.visible) && lEnd.cursors === 0 && lEnd.tempSpans === 0,
    'list morph settles cleanly with both bullets visible')
  ok(mathEnd.mathIntact === true && mathEnd.hidden === '' && mathEnd.cursors === 0 && mathEnd.tempSpans === 0,
    'math morph settles cleanly with <math> intact and no cursor')

  // --- s5: reduced motion (M) mid-run settles immediately ---
  await next() // s5
  await tick(0.6)
  const rm0 = await readText('mid')
  await p.keyboard.press('m')
  await p.waitForTimeout(150)
  const rm1 = await readText('mid')
  await tick(2)
  const rm2 = await readText('mid')
  ok(rm0.visible.length > 0 && rm0.hidden.length > 0 && rm0.cursors === 1,
    `s5 is mid-run before M (vis=${rm0.visible.length}, hid=${rm0.hidden.length})`)
  ok(rm1.hidden === '' && rm1.cursors === 0 && rm1.tempSpans === 0 && rm2.hidden === '' && rm2.cursors === 0,
    `M settles at once — all shown, DOM restored, no cursor, nothing resumes (${rm1.hidden.length}/${rm1.cursors}/${rm1.tempSpans})`)

  // Re-enable motion and check s6 (long passage inside 6 s cap)
  await p.keyboard.press('m')
  await p.waitForTimeout(150)
  await tick(5)

  await next() // s6: long passage
  await tick(0.5)
  const cap0 = await readText('long')
  await tick(7.5)
  const cap1 = await readText('long')
  ok(cap0.hidden.length > 0 && cap1.hidden === '' && cap1.cursors === 0 && cap1.tempSpans === 0,
    `long text (${cap1.visible.length} chars) finishes inside 6 s cap (remaining ${cap0.hidden.length} → ${cap1.hidden.length}, cursors ${cap1.cursors})`)

  // Navigate away from s5 mid-run -> settles cleanly
  await prev() // back to s5, starts typing again
  await tick(0.5)
  const nav0 = await readText('mid')
  await next() // leave s5 mid-run
  await tick(0.2)
  const nav1 = await readText('mid')
  ok(nav0.hidden.length > 0 && nav1.hidden === '' && nav1.cursors === 0 && nav1.tempSpans === 0,
    `leaving slide mid-run settles it cleanly (${nav0.hidden.length} → ${nav1.hidden.length}, cursors ${nav1.cursors}, spans ${nav1.tempSpans})`)

  ok(errors.length === 0, `no page error${errors.length ? ' — ' + errors[0] : ''}`)

  // --- OS prefers-reduced-motion: reduce ---
  console.log('\nprefers-reduced-motion\n')
  const rmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await rmCtx.route(/^https?:/, (r) => r.abort())
  await rmCtx.addInitScript(() => {
    try { localStorage.setItem('bento-slideshow-started', '1'); localStorage.removeItem('bento-reduce-motion') } catch {}
  })
  const rp = await rmCtx.newPage()
  const rmErrors = []
  rp.on('pageerror', (e) => rmErrors.push(e.message))
  await rp.goto('file://' + file)
  await rp.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'), null, { timeout: 20000 })
  await rp.waitForTimeout(400)
  await rp.evaluate(() => { document.querySelectorAll('.ed-sidebar .ed-thumb')[1].click(); window.bento.anim.setManual(true) })
  await rp.waitForTimeout(200)
  await rp.keyboard.press('F5')
  await rp.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section'), null, { timeout: 10000 })
  await rp.waitForTimeout(300)
  const osRm = await rp.evaluate(() => {
    const host = document.querySelector('.bento-present-overlay [data-el-id="rich"]')
    const inner = host?.querySelector('.bento-text-inner')
    return {
      text: inner?.textContent,
      html: inner?.innerHTML,
      cursors: host?.querySelectorAll('.bento-tw-cursor').length ?? -1,
      spans: inner?.querySelectorAll('.bento-tw-ch').length ?? -1,
    }
  })
  ok(osRm.text === 'Hello bold world!' && osRm.html === '<p>Hello <b>bold</b> <i>world</i>!</p>' && osRm.cursors === 0 && osRm.spans === 0,
    `prefers-reduced-motion: reduce shows final text immediately with no cursor (${JSON.stringify(osRm)})`)
  ok(rmErrors.length === 0, `no page error under prefers-reduced-motion${rmErrors.length ? ' — ' + rmErrors[0] : ''}`)
  await rmCtx.close()

  // --- with a text box's own style, and with count up ---
  console.log('\nbeside box padding and count up\n')
  const bx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  await bx.route(/^https?:/, (r) => r.abort())
  await bx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
  const q = await bx.newPage()
  await q.goto('file://' + file)
  await q.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
  await q.evaluate((slides) => {
    window.bento.loadDoc(JSON.stringify({ ...JSON.parse(JSON.stringify(window.bento.doc)), present: { morphSeconds: 2 }, slides }))
  }, [
    slide('b1', [textEl('n', 'Orders rose 42 percent', { boxPadding: 0 })]),
    slide('b2', [textEl('n', 'Orders rose 57 percent', { boxPadding: 60, boxFill: '#dddddd', fx: { typeWriter: true } })], { transition: 'morph' }),
  ])
  await q.waitForTimeout(400)
  await q.keyboard.press('Escape')
  const at = await q.locator('.ed-stage-scale [data-el-id="n"]').first().boundingBox()
  await q.mouse.click(at.x + 40, at.y + 20)
  await q.locator('.ed-props .ed-tabs [role=tab]').nth(1).click()
  const box = (label) => q.locator('.ed-props .ed-row', { has: q.locator(`span:first-child:text-is("${label}")`) }).locator('input[type=checkbox]')
  const fx = () => q.evaluate(() => { const f = window.bento.doc.slides[0].elements[0].fx ?? {}; return `${!!f.countUp}/${!!f.typeWriter}` })
  await box('Count up numbers').click(); await q.waitForTimeout(200)
  await box('Typewriter').click(); await q.waitForTimeout(200)
  ok(await fx() === 'false/true' && !(await box('Count up numbers').isChecked()), 'turning on Typewriter turns off Count up numbers')
  ok(await q.locator('.ed-one-text-effect').isVisible(), 'and the panel says so')
  await box('Count up numbers').click(); await q.waitForTimeout(200)
  ok(await fx() === 'true/false', 'and the other way round')
  await box('Count up numbers').click(); await q.waitForTimeout(200)
  await q.keyboard.press('F5')
  await q.waitForSelector('.bento-present-overlay section.present [data-el-id="n"]'); await q.waitForTimeout(800)
  await q.evaluate(() => window.bento.anim.setManual(true))
  await q.keyboard.press('ArrowRight'); await q.waitForTimeout(400)
  const gap = () => q.evaluate(() => {
    const n = document.querySelector('.bento-present-overlay section.present [data-el-id="n"]'), c = n?.querySelector('.bento-tw-cursor'), w = n?.querySelector('.bento-text-inner')
    if (!c) return null
    const a = c.getBoundingClientRect(), b = w.getBoundingClientRect()
    return Math.abs(a.top + a.height / 2 - (b.top + b.height / 2))
  })
  const gaps = []
  for (let i = 0; i < 5; i++) { gaps.push(await gap()); await q.evaluate(() => window.bento.anim.tick(0.15)) }
  ok(gaps.every((g) => g !== null && g < 4), `the waiting cursor stays in its line while the padding morphs (${gaps.map((g) => g?.toFixed(1)).join(', ')})`)
  // a looping morph types the whole text before it starts again
  await q.evaluate(() => window.bento.anim.setManual(false))
  await q.keyboard.press('Escape'); await q.waitForSelector('.bento-present-overlay', { state: 'detached' })
  const long = 'Tea, then a walk to the lake $x^2$ and back'
  await q.evaluate((slides) => { window.bento.loadDoc(JSON.stringify({ ...JSON.parse(JSON.stringify(window.bento.doc)), present: { typeWriterSeconds: 0.08 }, slides })) }, [
    slide('l1', [textEl('n', 'Tea $x$')]),
    slide('l2', [textEl('n', long, { morph: { infinite: true, duration: 0.6 }, fx: { typeWriter: true } })], { transition: 'morph' }),
  ])
  await q.waitForTimeout(300)
  await q.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb')[0].click())
  await q.keyboard.press('F5'); await q.waitForSelector('.bento-present-overlay section.present'); await q.waitForTimeout(800)
  await q.evaluate(() => window.bento.anim.setManual(true))
  await q.keyboard.press('ArrowRight'); await q.waitForTimeout(400)
  let most = 0, restarted = false, total = 0
  for (let i = 0; i < 60 && !restarted; i++) {
    await q.evaluate(() => window.bento.anim.tick(0.1))
    const [on, all] = await q.evaluate(() => {
      const c = [...document.querySelectorAll('.bento-present-overlay section.present [data-el-id="n"] .bento-tw-ch')]
      return [c.filter((x) => getComputedStyle(x).visibility !== 'hidden').length, c.length]
    })
    total = Math.max(total, all)
    if (all && on < most) restarted = true
    most = Math.max(most, on)
  }
  ok(restarted && total > 20 && most === total, `a looping morph types all of it, then starts again (${most} of ${total}, again ${restarted})`)
  await bx.close()
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
