// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Auto-advancing standalone slideshow in Chromium (discussion #822).
//
//   npm run build:single --prefix slides && node scripts/test-slides-autoadvance-browser.mjs
//
// WHAT THIS PROVES, in the packaged single-file shell:
//   1. Inspector controls: Deck "Auto-advance (s)" & "Loop slideshow", Slide
//      per-slide override ("Slide timing": Deck default / Off (manual) / Custom
//      + "Advance after (s)"), clearing back to defaults removes `doc.present`
//      and `slide.autoAdvance`, and `de-DE` 1280px layout fits with zero
//      overflow, cut dropdowns, or unscrubbable numeric fields.
//   2. Presentation playback: advances reveal steps (`fx.step: 1`, `fx.step: 2`)
//      before leaving the slide, honors per-slide override duration and explicit
//      `slide.autoAdvance: 0` manual hold, wraps back to slide 1 at step 0 when
//      `doc.present.loop = true`, stops on the last slide when `loop` is false.
//   3. Controls & suspension: `A` pauses and resumes with toast feedback, `B`
//      blackout suspends and un-blacking resumes, speaker view shows the
//      auto-advance toggle only on decks with auto-advance and toggles cleanly,
//      `readonly: true` standalone player decks boot straight into
//      auto-advancing playback, and `Esc` leaves no orphan timers in the editor.

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const shellPath = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)
const shell = readFileSync(shellPath, 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'bento-autoadvance-'))

function spliceDeck(name, doc) {
  const open = '<script type="application/bento+json" id="bento-doc">'
  const close = '</' + 'script>'
  const at = shell.indexOf(open) + open.length
  const end = shell.indexOf(close, at)
  const file = join(dir, name)
  writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(end))
  return 'file://' + file
}

const txt = (id, html, extra = {}) => ({
  id, type: 'text', x: 120, y: 120, w: 960, h: 100, rotation: 0, opacity: 1,
  html, fontSize: 36, fontFamily: 'system-ui', fontWeight: 600, color: '#1E2A3A',
  align: 'left', valign: 'top', lineHeight: 1.25, ...extra,
})

const slide = (id, elements, extra = {}) => ({
  id, background: '#ffffff', transition: 'none', notes: '', elements, ...extra,
})

const baseDoc = (slides, extra = {}) => ({
  format: 'bento/slides', version: 1, docId: `aa-${Math.random().toString(36).slice(2, 8)}`,
  title: 'Auto-advance test',
  size: { width: 1280, height: 720 },
  theme: { background: '#ffffff', color: '#1E2A3A', accent: '#f7a600', fontFamily: 'system-ui' },
  slides,
  modified: new Date().toISOString(),
  ...extra,
})

const activeSlideIdx = (p) => p.evaluate(() => {
  const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
  return sections.findIndex((s) => s.classList.contains('present'))
})

const stepHiddenStates = (p) => p.evaluate(() => {
  const cur = document.querySelector('.bento-present-overlay .reveal .slides > section.present')
  if (!cur) return null
  const h = (id) => cur.querySelector(`[data-el-id="${id}"]`)?.classList.contains('bento-step-hidden') ?? null
  return { step1: h('s1-step1'), step2: h('s1-step2') }
})

const waitOk = (p, fn, arg = null, timeout = 2500) =>
  p.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // -------------------------------------------------------------------------
  // 1. Inspector controls (en-US) + de-DE 1280px layout fit
  // -------------------------------------------------------------------------
  console.log('\n1. Inspector controls & de-DE 1280px fit\n')
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'en-US' })
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(shellPath.href)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
    // Select nothing -> slide panel on Format tab
    await p.keyboard.press('Escape')
    await p.locator('.ed-props .ed-tabs [role="tab"]').first().click()
    await p.waitForTimeout(200)

    const rowInput = (label) => p.locator('.ed-props .ed-row').filter({
      has: p.locator(':scope > span:first-child', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }),
    })

    const deckAutoIn = rowInput('Auto-advance (s)').locator('input')
    const deckLoopCb = rowInput('Loop slideshow').locator('input[type="checkbox"]')
    const slideAfterIn = rowInput('Advance after (s)').locator('input')

    const hasControls = (await deckAutoIn.count()) === 1 && (await deckLoopCb.count()) === 1 && (await slideAfterIn.count()) === 1
    ok(hasControls, 'Deck Auto-advance (s), Loop slideshow, and Slide Advance after (s) controls are present')

    if (hasControls) {
      ok(await deckAutoIn.inputValue() === '0', 'Deck Auto-advance (s) starts at 0')
      ok(!(await deckLoopCb.isChecked()), 'Deck Loop slideshow starts unchecked')
      ok(await slideAfterIn.inputValue() === '0', 'Slide Advance after (s) starts at 0 when deck auto-advance is off')
      ok(await rowInput('Slide timing').count() === 0, 'Slide timing dropdown is omitted when deck auto-advance is off')

      // Enable deck auto-advance (5s) + loop
      await deckAutoIn.fill('5')
      await deckAutoIn.press('Enter')
      await p.waitForTimeout(200)
      await rowInput('Loop slideshow').locator('input[type="checkbox"]').check()
      await p.waitForTimeout(200)

      const afterDeck = await p.evaluate(() => window.bento.doc.present)
      ok(afterDeck?.autoAdvance === 5 && afterDeck?.loop === true, `Deck controls write doc.present ({autoAdvance:5, loop:true}), got ${JSON.stringify(afterDeck)}`)

      // Slide timing dropdown now appears in Slide section
      const timingSel = rowInput('Slide timing').locator('select')
      const hasTimingSel = (await timingSel.count()) === 1
      ok(hasTimingSel && (await timingSel.inputValue()) === 'deck', 'Slide timing dropdown appears with Deck default selected')

      if (hasTimingSel) {
        // Switch slide 0 to Off (manual) -> slide.autoAdvance === 0
        await timingSel.selectOption('off')
        await p.waitForTimeout(200)
        ok(await p.evaluate(() => window.bento.doc.slides[0].autoAdvance) === 0, 'Selecting Off (manual) sets slide.autoAdvance = 0')

        // Switch slide 0 to Custom -> Advance after (s) appears at 5, edit to 12
        await rowInput('Slide timing').locator('select').selectOption('custom')
        await p.waitForTimeout(200)
        const customIn = rowInput('Advance after (s)').locator('input')
        ok(await customIn.count() === 1 && (await customIn.inputValue()) === '5', 'Selecting Custom reveals Advance after (s) seeded with deck default')
        await customIn.fill('12')
        await customIn.press('Enter')
        await p.waitForTimeout(200)
        ok(await p.evaluate(() => window.bento.doc.slides[0].autoAdvance) === 12, 'Editing custom Advance after (s) writes slide.autoAdvance = 12')

        // Switch slide 0 back to Deck default -> deletes slide.autoAdvance
        await rowInput('Slide timing').locator('select').selectOption('deck')
        await p.waitForTimeout(200)
        ok(await p.evaluate(() => !('autoAdvance' in window.bento.doc.slides[0])), 'Selecting Deck default removes slide.autoAdvance')
      }

      // Clear Deck controls back to defaults -> removes doc.present
      await rowInput('Loop slideshow').locator('input[type="checkbox"]').uncheck()
      await p.waitForTimeout(200)
      const deckAutoAgain = rowInput('Auto-advance (s)').locator('input')
      await deckAutoAgain.fill('0')
      await deckAutoAgain.press('Enter')
      await p.waitForTimeout(200)
      ok(await p.evaluate(() => window.bento.doc.present === undefined), 'Clearing deck auto-advance and loop removes doc.present cleanly')
    }
    ok(errors.length === 0, `inspector (en-US): no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  }

  // de-DE 1280px layout fit (auto-advance OFF, ON deck, ON off, ON custom)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'de-DE' })
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(shellPath.href)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
    await p.keyboard.press('Escape')
    await p.locator('.ed-props .ed-tabs [role="tab"]').first().click()
    await p.waitForTimeout(250)

    const measurePanel = () => p.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const h = document.querySelector('.ed-props')
      const pr = h.getBoundingClientRect()
      const overflow = [...h.querySelectorAll('button, select, input, span, label, p')]
        .filter((c) => c.offsetParent && c.getBoundingClientRect().right > pr.right - 1)
        .map((c) => (c.closest('.ed-row')?.firstElementChild?.textContent || c.textContent || c.tagName).trim())
      const m = document.createElement('canvas').getContext('2d')
      const cutSelect = [...h.querySelectorAll('select')]
        .filter((s) => s.offsetParent && !s.parentElement.classList.contains('ed-row-stack'))
        .filter((s) => {
          m.font = getComputedStyle(s).font
          return m.measureText(s.options[s.selectedIndex]?.text ?? '').width > s.clientWidth - 20
        })
        .map((s) => s.options[s.selectedIndex]?.text)
      const orphanNum = [...h.querySelectorAll('input.ed-num')]
        .filter((i) => i.offsetParent !== null)
        .filter((i) => !i.closest('.ed-row, .ed-mini')?.querySelector(':scope > .ed-scrub'))
        .map((i) => i.closest('.ed-row')?.firstElementChild?.textContent || '(num)')
      return { overflow, cutSelect, orphanNum }
    })

    const mOff = await measurePanel()
    ok(!mOff.overflow.length && !mOff.cutSelect.length && !mOff.orphanNum.length,
      `de-DE 1280px (deck auto-advance OFF): clean fit (${JSON.stringify(mOff)})`)

    // Load deck with autoAdvance ON and check all 3 slide timing modes
    for (const [label, slideAA] of [['deck', undefined], ['off', 0], ['custom', 8]]) {
      await p.evaluate((aa) => {
        const d = JSON.parse(JSON.stringify(window.bento.doc))
        d.present = { autoAdvance: 5, loop: true }
        if (aa === undefined) delete d.slides[0].autoAdvance
        else d.slides[0].autoAdvance = aa
        window.bento.loadDoc(JSON.stringify(d))
      }, slideAA)
      await p.waitForTimeout(250)
      await p.keyboard.press('Escape')
      await p.waitForTimeout(150)
      const m = await measurePanel()
      ok(!m.overflow.length && !m.cutSelect.length && !m.orphanNum.length,
        `de-DE 1280px (deck auto-advance ON, slide=${label}): clean fit (${JSON.stringify(m)})`)
    }
    ok(errors.length === 0, `de-DE 1280px: no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  // 2. Presentation playback: steps, override, 0-hold, loop, A pause, B blackout, Esc exit
  // -------------------------------------------------------------------------
  console.log('\n2. Presentation playback (steps, override, 0-hold, loop, A, B, Esc)\n')
  {
    const loopingUrl = spliceDeck('looping.bento.html', baseDoc([
      slide('s1', [
        txt('s1-title', 'Slide 1'),
        txt('s1-step1', 'Step 1', { y: 240, fx: { step: 1 } }),
        txt('s1-step2', 'Step 2', { y: 360, fx: { step: 2 } }),
      ]),
      slide('s2', [txt('s2-title', 'Slide 2 (slow)')], { autoAdvance: 0.7 }),
      slide('s3', [txt('s3-title', 'Slide 3 (hold)')], { autoAdvance: 0 }),
      slide('s4', [txt('s4-title', 'Slide 4 (last)')]),
    ], { present: { autoAdvance: 0.25, loop: true } }))

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('bento-slideshow-started', '1')
        localStorage.setItem('bento-reduce-motion', 'on')
      } catch {}
    })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(loopingUrl)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'))
    await p.waitForTimeout(400)

    // Must NEVER auto-advance in the editor!
    const editorStart = await p.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-thumb')].findIndex((n) => n.classList.contains('active')))
    await p.waitForTimeout(500)
    const editorAfter = await p.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-thumb')].findIndex((n) => n.classList.contains('active')))
    ok(editorStart === 0 && editorAfter === 0, `editor never auto-advances (${editorStart} → ${editorAfter})`)

    // Enter present mode
    await p.keyboard.press('F5')
    await p.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section.present'), null, { timeout: 10000 })

    // Step 0 -> Step 1 -> Step 2 on slide 0, then advance to slide 1
    const gotStep1 = await waitOk(p, () => {
      const cur = document.querySelector('.bento-present-overlay .reveal .slides > section.present')
      const idx = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')].indexOf(cur)
      const s1 = cur?.querySelector('[data-el-id="s1-step1"]')?.classList.contains('bento-step-hidden')
      const s2 = cur?.querySelector('[data-el-id="s1-step2"]')?.classList.contains('bento-step-hidden')
      return idx === 0 && s1 === false && s2 === true
    }, null, 1500)
    ok(gotStep1, 'auto-advance reveals fx.step 1 before leaving slide 1')

    const gotStep2 = gotStep1 && await waitOk(p, () => {
      const cur = document.querySelector('.bento-present-overlay .reveal .slides > section.present')
      const idx = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')].indexOf(cur)
      const s2 = cur?.querySelector('[data-el-id="s1-step2"]')?.classList.contains('bento-step-hidden')
      return idx === 0 && s2 === false
    }, null, 1500)
    ok(gotStep2, 'auto-advance reveals fx.step 2 before leaving slide 1')

    // Advances to slide 1 (index 1, override 0.7s)
    const gotS2 = gotStep2 && await waitOk(p, () => {
      const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
      return sections.findIndex((s) => s.classList.contains('present')) === 1
    }, null, 1500)
    let stillS2 = false, gotS3 = false, elapsedS2 = 0
    if (gotS2) {
      const tEnteredS2 = Date.now()
      // After 350ms (past deck default 250ms, well below 700ms override), must STILL be on slide 1
      await p.waitForTimeout(350)
      stillS2 = (await activeSlideIdx(p)) === 1
      gotS3 = await waitOk(p, () => {
        const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
        return sections.findIndex((s) => s.classList.contains('present')) === 2
      }, null, 1500)
      elapsedS2 = Date.now() - tEnteredS2
    }
    ok(gotS2 && stillS2 && gotS3 && elapsedS2 >= 550, `per-slide override (0.7s) holds past deck 0.25s then advances (${elapsedS2}ms)`)

    // Slide 2 (index 2) has autoAdvance: 0 -> must hold indefinitely
    if (gotS3) {
      await p.waitForTimeout(650)
      ok((await activeSlideIdx(p)) === 2, 'per-slide autoAdvance: 0 holds manually without advancing')

      // Manual ArrowRight leaves the hold slide -> enters Slide 3 (last linear slide, 0.25s) -> loops to Slide 0!
      await p.keyboard.press('ArrowRight')
      const gotS4 = await waitOk(p, () => {
        const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
        return sections.findIndex((s) => s.classList.contains('present')) === 3
      }, null, 1500)
      const wrapped = gotS4 && await waitOk(p, () => {
        const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
        return sections.findIndex((s) => s.classList.contains('present')) === 0
      }, null, 1500)
      // Pause right away on Slide 0 to inspect step reset and test A pause!
      await p.keyboard.press('a')
      const toastPaused = await p.locator('.bento-present-toast').textContent().catch(() => null)
      const afterWrapSteps = await stepHiddenStates(p)
      ok(wrapped && afterWrapSteps?.step1 === true && afterWrapSteps?.step2 === true,
        `loop: true wraps from last slide to slide 1 at step 0 (${JSON.stringify(afterWrapSteps)})`)
      ok(toastPaused === 'Auto-advance: paused', `pressing A flashes "${toastPaused}"`)

      // While paused via A, stay on Slide 0 step 0 well past 250ms
      await p.waitForTimeout(600)
      const whilePaused = { idx: await activeSlideIdx(p), steps: await stepHiddenStates(p) }
      ok(whilePaused.idx === 0 && whilePaused.steps?.step1 === true,
        `stays paused on slide 1 step 0 past interval (${JSON.stringify(whilePaused)})`)

      // Press A again to resume -> toast + advances to step 1!
      await p.keyboard.press('a')
      const toastPlaying = await p.locator('.bento-present-toast').textContent().catch(() => null)
      ok(toastPlaying === 'Auto-advance: playing', `pressing A again flashes "${toastPlaying}"`)
      const resumed = await waitOk(p, () => {
        const cur = document.querySelector('.bento-present-overlay .reveal .slides > section.present')
        return cur?.querySelector('[data-el-id="s1-step1"]')?.classList.contains('bento-step-hidden') === false
      }, null, 1500)
      ok(resumed, 'resuming with A advances again')

      // Blackout (B) suspends auto-advance, un-blacking resumes
      await p.keyboard.press('b')
      await p.waitForFunction(() => !document.querySelector('.bento-blackout')?.hidden, null, { timeout: 1000 })
      const beforeBlack = { idx: await activeSlideIdx(p), steps: await stepHiddenStates(p) }
      await p.waitForTimeout(600)
      const duringBlack = { idx: await activeSlideIdx(p), steps: await stepHiddenStates(p) }
      ok(
        beforeBlack.idx === duringBlack.idx &&
        beforeBlack.steps?.step1 === duringBlack.steps?.step1 &&
        beforeBlack.steps?.step2 === duringBlack.steps?.step2,
        `blackout (B) suspends auto-advance (${JSON.stringify(beforeBlack)} === ${JSON.stringify(duringBlack)})`,
      )
      await p.keyboard.press('b')
      const afterUnblack = await waitOk(p, (prev) => {
        const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
        const idx = sections.findIndex((s) => s.classList.contains('present'))
        const s2 = sections[0]?.querySelector('[data-el-id="s1-step2"]')?.classList.contains('bento-step-hidden')
        return idx !== prev.idx || s2 !== prev.steps?.step2
      }, beforeBlack, 1500)
      ok(afterUnblack, 'un-blacking (B) resumes auto-advance')
    }

    // Exit (Esc) cleans up timer and never advances editor slides
    await p.keyboard.press('Escape')
    await p.waitForFunction(() => !document.querySelector('.bento-present-overlay'), null, { timeout: 3000 })
    const edIdx0 = await p.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-thumb')].findIndex((n) => n.classList.contains('active')))
    await p.waitForTimeout(600)
    const edIdx1 = await p.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-thumb')].findIndex((n) => n.classList.contains('active')))
    ok(edIdx0 === edIdx1 && !(await p.locator('.bento-present-overlay').count()),
      `exiting with Esc leaves no running timer in the editor (slide ${edIdx0} → ${edIdx1})`)
    ok(errors.length === 0, `looping playback: no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  // 3. Non-looping deck stops on the last slide
  // -------------------------------------------------------------------------
  console.log('\n3. Non-looping deck stops at the end\n')
  {
    const noLoopUrl = spliceDeck('noloop.bento.html', baseDoc([
      slide('a1', [txt('a1-t', 'One')]),
      slide('a2', [txt('a2-t', 'Two')]),
    ], { present: { autoAdvance: 0.2 } }))

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(noLoopUrl)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'))
    await p.keyboard.press('F5')
    const reachedEnd = await waitOk(p, () => {
      const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
      return sections.findIndex((s) => s.classList.contains('present')) === 1
    }, null, 1500)
    await p.waitForTimeout(550)
    ok(reachedEnd && (await activeSlideIdx(p)) === 1, 'non-looping deck advances to last slide and stops there')
    ok(errors.length === 0, `non-looping: no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  // 4. Standalone readonly player deck boots straight into auto-advancing show
  // -------------------------------------------------------------------------
  console.log('\n4. Readonly standalone player deck\n')
  {
    const playerUrl = spliceDeck('player.bento.html', baseDoc([
      slide('p1', [txt('p1-t', 'Player 1')]),
      slide('p2', [txt('p2-t', 'Player 2')]),
    ], { readonly: true, present: { autoAdvance: 0.2, loop: true } }))

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(playerUrl)
    await p.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section.present'), null, { timeout: 10000 })
    ok(await p.locator('.ed-sidebar').count() === 0, 'readonly player deck boots straight into presentation without editor')
    const pGot2 = await waitOk(p, () => {
      const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
      return sections.findIndex((s) => s.classList.contains('present')) === 1
    }, null, 1500)
    const pLooped = pGot2 && await waitOk(p, () => {
      const sections = [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')]
      return sections.findIndex((s) => s.classList.contains('present')) === 0
    }, null, 1500)
    ok(pGot2 && pLooped, 'readonly player deck auto-advances and loops automatically on open')
    ok(errors.length === 0, `readonly player: no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  // 4b. A hidden slide reached by a link holds; a covered window says so
  // -------------------------------------------------------------------------
  console.log('\n4b. Hidden slide, covered window\n')
  {
    const url = spliceDeck('hidden.bento.html', baseDoc([
      slide('h1', [txt('h1-t', 'Ask me', { link: 'h2' })], { autoAdvance: 30 }),
      slide('h2', [txt('h2-t', 'The answer')], { hidden: true }),
      slide('h3', [txt('h3-t', 'Next')]),
      slide('h4', [txt('h4-t', 'Last')]),
    ], { present: { autoAdvance: 0.3, loop: true } }))
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'))
    await p.keyboard.press('Escape')
    await p.locator('.ed-props .ed-tabs [role="tab"]').first().click()
    ok(await p.locator('.ed-auto-wait').count() === 1, 'the panel says that a covered window makes auto-advance wait')
    const rows = () => p.locator('.ed-props .ed-row > span:first-child').allTextContents()
    ok((await rows()).includes('Slide timing'), 'a slide in the show may follow the deck')
    await p.locator('.ed-sidebar .ed-thumb').nth(1).click()
    await p.waitForTimeout(250)
    const r2 = await rows()
    ok(!r2.includes('Slide timing') && r2.includes('Advance after (s)'), 'a hidden slide only offers a time of its own')
    await p.locator('.ed-sidebar .ed-thumb').nth(0).click()
    await p.keyboard.press('F5')
    await p.waitForSelector('.bento-present-overlay section.present [data-el-id="h1-t"]')
    await p.waitForTimeout(400)
    const at = await p.locator('.bento-present-overlay section.present [data-el-id="h1-t"]').boundingBox()
    await p.mouse.click(at.x + 40, at.y + at.height / 2)
    const there = await waitOk(p, () => !!document.querySelector('.bento-present-overlay section.present [data-el-id="h2-t"]'))
    await p.waitForTimeout(1200)
    ok(there && await activeSlideIdx(p) === 1, 'a hidden slide opened by its link stays while the deck runs at 0.3 s')
    const cover = (state) => p.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    const toast = () => p.evaluate(() => { const t = document.querySelector('.bento-present-toast.show'); return t ? t.textContent : '' })
    await cover('hidden'); await cover('visible')
    ok(await toast() === '', 'nothing is said where the slide holds anyway')
    await p.keyboard.press('ArrowRight')
    await waitOk(p, () => !!document.querySelector('.bento-present-overlay section.present [data-el-id="h3-t"]'))
    await cover('hidden')
    const held = await activeSlideIdx(p)
    await p.waitForTimeout(900)
    ok(await activeSlideIdx(p) === held, 'a covered window makes the loop wait')
    await cover('visible')
    ok(/waits while the show/.test(await toast()), `and it says why when it is back (${await toast()})`)
    ok(await waitOk(p, (i) => [...document.querySelectorAll('.bento-present-overlay .reveal .slides > section')].findIndex((s) => s.classList.contains('present')) !== i, held), 'and goes on')
    ok(errors.length === 0, `no page errors ${errors.join(' | ')}`)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  // 5. Speaker View auto-advance toolbar button
  // -------------------------------------------------------------------------
  console.log('\n5. Speaker View toolbar button\n')
  {
    const openSpeakerFor = async (url) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
      await ctx.route(/^https?:/, (r) => r.abort())
      await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
      const p = await ctx.newPage()
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(url)
      await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-present-pill'))
      const popup = ctx.waitForEvent('page')
      await p.locator('.ed-present-pill .ed-pill-caret').click()
      await p.locator('.ed-present-pill .ed-menu').getByText('Open speaker view', { exact: true }).click()
      const sp = await popup
      await sp.waitForLoadState()
      await p.locator('.ed-present-pill .ed-pill-caret').click()
      await p.locator('.ed-present-pill .ed-menu').getByText('Present in this tab', { exact: true }).click()
      await sp.waitForSelector('.sv-btn[data-nav]', { timeout: 15000 })
      await p.waitForTimeout(400)
      return { ctx, p, sp, errors }
    }

    // Deck WITH auto-advance: button visible, active, toggles pause/resume
    const autoUrl = spliceDeck('sv-auto.bento.html', baseDoc([
      slide('v1', [txt('v1-t', 'One')]),
      slide('v2', [txt('v2-t', 'Two')]),
    ], { present: { autoAdvance: 10, loop: true } }))
    const a = await openSpeakerFor(autoUrl)
    const st0 = await a.sp.evaluate(() => {
      const b = document.querySelector('.sv-btn[data-nav="auto"]')
      return b && { hidden: b.hidden, vis: b.offsetParent !== null, active: b.classList.contains('active'), pressed: b.getAttribute('aria-pressed'), title: b.title }
    })
    ok(st0?.hidden === false && st0.vis && st0.active && st0.pressed === 'true' && st0.title === 'Pause auto-advance (A)',
      `speaker view shows active Pause auto-advance (A) button when enabled (${JSON.stringify(st0)})`)
    const cover = (state) => a.p.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    const said = () => a.sp.evaluate(() => { const e = document.querySelector('.sv-bcast-said'); return e && e.offsetParent !== null ? e.textContent : '' })
    await cover('hidden')
    ok(/waits while the show/.test(await said()), `the speaker view says that a covered show waits (${await said()})`)
    await cover('visible')
    ok(await said() === '', 'and stops saying it')
    if (st0) {
      await a.sp.locator('.sv-btn[data-nav="auto"]').click()
      await a.p.waitForTimeout(150)
      const st1 = await a.sp.evaluate(() => {
        const b = document.querySelector('.sv-btn[data-nav="auto"]')
        return b && { active: b.classList.contains('active'), pressed: b.getAttribute('aria-pressed'), title: b.title }
      })
      ok(st1?.active === false && st1.pressed === 'false' && st1.title === 'Resume auto-advance (A)',
        `clicking speaker auto-advance button pauses and updates label/state (${JSON.stringify(st1)})`)
    }
    ok(a.errors.length === 0, `speaker view (auto): no page errors`)
    await a.ctx.close()

    // Deck WITHOUT auto-advance: button hidden
    const manualUrl = spliceDeck('sv-manual.bento.html', baseDoc([
      slide('m1', [txt('m1-t', 'Manual 1')]),
      slide('m2', [txt('m2-t', 'Manual 2')]),
    ]))
    const m = await openSpeakerFor(manualUrl)
    const stM = await m.sp.evaluate(() => {
      const b = document.querySelector('.sv-btn[data-nav="auto"]')
      return b && { hidden: b.hidden, vis: b.offsetParent !== null }
    })
    ok(stM?.hidden === true && stM.vis === false, `speaker view hides auto-advance button on manual decks (${JSON.stringify(stM)})`)
    ok(m.errors.length === 0, `speaker view (manual): no page errors`)
    await m.ctx.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
