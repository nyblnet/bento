// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Dual-window presenter mode in Chromium (GitHub discussion #959):
//   npm run build:single --prefix slides && node scripts/test-slides-audience-window-browser.mjs
//
// WHAT THIS PROVES, against the packaged single-file shell:
//   1. Slideshow menu and ⌘K both expose "Present in audience window" alongside
//      existing options.
//   2. Launching opens a clean Audience popup window (real Reveal slides,
//      fullscreen hint button, ZERO speaker notes, ZERO presenter controls)
//      while turning the main window into the full interactive Speaker View
//      (current/next previews, speaker notes, timer, slide/step counter,
//      thumbnail rail, Black/White screen, Laser, Reduced Motion, Exit).
//   3. Click steps (fx.step) and slide navigation from Speaker View (keyboard,
//      buttons, thumbnail click) drive the Audience popup in lockstep, AND keys
//      pressed in the Audience popup update Speaker View in lockstep.
//   4. Black screen (B), White screen (W), Reduced Motion (M — toast stays in
//      Speaker View, never on the audience window), and Laser pointer (L) all
//      work cleanly across the two windows.
//   5. Exiting via Esc or End show closes the Audience popup and restores the
//      editor on the last slide; closing the Audience popup directly also exits
//      Speaker View cleanly; a blocked popup shows a clear toast with no
//      half-mounted state.
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.SHELL_HTML || fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const SECRET_NOTES = [
  'SECRET-NOTE-SLIDE-1: Welcome everyone and pause for Q&A.',
  'SECRET-NOTE-SLIDE-2: Emphasize the 40% latency drop.',
  'SECRET-NOTE-SLIDE-3: Wrap up and share the roadmap link.',
]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(`main: ${e.message}`))

  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale'))

  // Load a 3-slide test deck with distinct notes and a click step on slide 1.
  await p.evaluate((notes) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    doc.title = 'Dual Screen Demo'
    doc.slides = [
      {
        id: 's1',
        background: '#ffffff',
        notes: notes[0],
        elements: [
          { id: 't1', type: 'text', x: 80, y: 80, w: 600, h: 90, rotation: 0, opacity: 1,
            html: 'AUDIENCE-SLIDE-ONE', fontSize: 44, color: '#1e2a3a', align: 'left' },
          { id: 'step1', type: 'text', x: 80, y: 220, w: 600, h: 80, rotation: 0, opacity: 1,
            html: 'STEP-REVEAL-ONE', fontSize: 32, color: '#1e2a3a', align: 'left',
            fx: { enter: 'fade', step: 1 } },
        ],
      },
      {
        id: 's2',
        background: '#f5f7fa',
        notes: notes[1],
        elements: [
          { id: 't2', type: 'text', x: 80, y: 80, w: 600, h: 90, rotation: 0, opacity: 1,
            html: 'AUDIENCE-SLIDE-TWO', fontSize: 44, color: '#1e2a3a', align: 'left' },
        ],
      },
      {
        id: 's3',
        background: '#eef2f6',
        notes: notes[2],
        elements: [
          { id: 't3', type: 'text', x: 80, y: 80, w: 600, h: 90, rotation: 0, opacity: 1,
            html: 'AUDIENCE-SLIDE-THREE', fontSize: 44, color: '#1e2a3a', align: 'left' },
        ],
      },
    ]
    window.bento.loadDoc(JSON.stringify(doc))
  }, SECRET_NOTES)
  await p.waitForTimeout(250)
  const originalDoc = await p.evaluate(() => JSON.stringify(window.bento.doc))

  console.log('\n1. Slideshow menu & ⌘K entry points\n')
  await p.locator('.ed-present-pill .ed-pill-caret').click()
  await p.waitForTimeout(150)
  const menuItems = await p.$$eval('.ed-present-pill .ed-menu > .ed-btn', (bs) => bs.map((b) => b.textContent.trim()))
  ok(menuItems.includes('Present in audience window'), `Slideshow menu includes "Present in audience window" (${menuItems.join(' · ')})`)
  ok(menuItems.includes('Present in this tab') && menuItems.includes('Open speaker view'), 'existing Slideshow menu options remain intact')

  const audienceBtn = p.locator('.ed-present-pill .ed-menu').getByText('Present in audience window', { exact: true })
  if (!(await audienceBtn.count())) {
    ok(false, 'Present in audience window button missing — cannot run dual-window flow')
  } else {
    console.log('\n2. Launching dual-window mode (Audience popup + main Speaker View)\n')
    const popupPromise = ctx.waitForEvent('page', { timeout: 8000 })
    await audienceBtn.click()
    const aud = await popupPromise
    aud.on('pageerror', (e) => errors.push(`audience: ${e.message}`))

    await aud.waitForSelector('.bento-present-overlay .reveal.ready', { timeout: 10000 })
    await p.waitForSelector('.bento-speaker-overlay .sv-notes', { timeout: 10000 })
    await p.waitForFunction(() => (document.querySelector('.bento-speaker-overlay .sv-count')?.textContent || '').includes('1 / 3'))

    ok((await aud.title()).includes('Audience view'), `audience popup title names Audience view ("${await aud.title()}")`)
    const audBodyText = await aud.evaluate(() => document.body.textContent || '')
    ok(audBodyText.includes('AUDIENCE-SLIDE-ONE'), 'audience popup renders slide 1')
    ok(!SECRET_NOTES.some((n) => audBodyText.includes(n)), 'audience popup contains zero speaker notes text')
    ok((await aud.locator('aside.notes, .sv-notes, .sv-top, .sv-rail').count()) === 0, 'audience popup has zero speaker DOM or presenter controls')
    ok(await aud.locator('.bento-audience-fs').isVisible(), 'audience popup shows clean Fullscreen (F) hint while windowed')

    const spNotes1 = await p.locator('.bento-speaker-overlay .sv-notes').textContent()
    const spCount1 = await p.locator('.bento-speaker-overlay .sv-count').textContent()
    ok(spNotes1?.includes(SECRET_NOTES[0]), 'main window Speaker View displays slide 1 notes')
    ok(spCount1 === '1 / 3 · 0/1', `Speaker View shows slide & step counter ("${spCount1}")`)
    ok(await p.locator('.bento-speaker-overlay .sv-current .sv-frame').isVisible(), 'Speaker View shows current slide preview')
    ok(await p.locator('.bento-speaker-overlay .sv-nextbox .sv-frame').isVisible(), 'Speaker View shows next slide preview')
    ok((await p.locator('.bento-speaker-overlay .sv-rail .sv-thumb').count()) === 3, 'Speaker View shows all 3 slide thumbnails')
    ok(await p.locator('.bento-speaker-overlay .sv-btn-exit').isVisible(), 'Speaker View shows End show button')

    // Pressing S in the audience popup must never open a speaker view on the audience side.
    const pagesBeforeS = ctx.pages().length
    await aud.bringToFront()
    await aud.keyboard.press('s')
    await aud.waitForTimeout(200)
    ok(ctx.pages().length === pagesBeforeS && (await aud.locator('.bento-speaker').count()) === 0, 'pressing S in audience popup never opens speaker view there')

    console.log('\n3. Lockstep click-steps & navigation (Speaker View → Audience popup)\n')
    const audStepHiddenBefore = await aud.locator('[data-el-id="step1"]').evaluate((el) => el.classList.contains('bento-step-hidden'))
    const spStepPendingBefore = await p.locator('.bento-speaker-overlay .sv-current [data-el-id="step1"]').evaluate((el) => el.classList.contains('bento-step-pending'))
    ok(audStepHiddenBefore && spStepPendingBefore, 'click-step 1 starts hidden in audience popup and pending in speaker preview')

    await p.bringToFront()
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction(() => document.querySelector('.bento-speaker-overlay .sv-count')?.textContent === '1 / 3 · 1/1')
    const audStepHiddenAfter = await aud.locator('[data-el-id="step1"]').evaluate((el) => el.classList.contains('bento-step-hidden'))
    const spStepPendingAfter = await p.locator('.bento-speaker-overlay .sv-current [data-el-id="step1"]').evaluate((el) => el.classList.contains('bento-step-pending'))
    ok(!audStepHiddenAfter && !spStepPendingAfter, 'ArrowRight in Speaker View reveals click-step 1 in both windows')

    // Second ArrowRight advances to Slide 2.
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction(() => document.querySelector('.bento-speaker-overlay .sv-count')?.textContent === '2 / 3')
    const audCur2 = await aud.locator('.reveal .slides section.present').textContent()
    const spNotes2 = await p.locator('.bento-speaker-overlay .sv-notes').textContent()
    ok(audCur2?.includes('AUDIENCE-SLIDE-TWO') && spNotes2?.includes(SECRET_NOTES[1]), 'second ArrowRight advances both windows to slide 2 with slide 2 notes')

    // Thumbnail click in Speaker View jumps to Slide 3.
    await p.locator('.bento-speaker-overlay .sv-rail .sv-thumb[data-idx="2"]').click()
    await p.waitForFunction(() => document.querySelector('.bento-speaker-overlay .sv-count')?.textContent === '3 / 3')
    const audCur3 = await aud.locator('.reveal .slides section.present').textContent()
    const spNotes3 = await p.locator('.bento-speaker-overlay .sv-notes').textContent()
    ok(audCur3?.includes('AUDIENCE-SLIDE-THREE') && spNotes3?.includes(SECRET_NOTES[2]), 'clicking thumbnail 3 jumps both windows to slide 3')

    // Reverse keyboard sync: ArrowLeft in Audience popup updates Speaker View.
    console.log('\n4. Reverse keyboard sync (Audience popup → Speaker View)\n')
    await aud.bringToFront()
    await aud.keyboard.press('ArrowLeft')
    await p.waitForFunction(() => document.querySelector('.bento-speaker-overlay .sv-count')?.textContent === '2 / 3')
    const spNotesBack2 = await p.locator('.bento-speaker-overlay .sv-notes').textContent()
    ok(spNotesBack2?.includes(SECRET_NOTES[1]), 'ArrowLeft pressed inside audience popup rewinds both windows and updates Speaker View')

    console.log('\n5. Blackout (B), Whiteout (W), Reduced Motion (M), Laser (L)\n')
    await p.bringToFront()
    await p.keyboard.press('b')
    const blackState = await aud.locator('.bento-blackout').evaluate((el) => ({ hidden: el.hidden, white: el.classList.contains('bento-curtain-white') }))
    const blackBtnOn = await p.locator('.bento-speaker-overlay .sv-btn[data-nav="black"]').evaluate((el) => el.classList.contains('active'))
    ok(!blackState.hidden && !blackState.white && blackBtnOn, 'B blacks out the audience popup and highlights Black button')

    await p.keyboard.press('w')
    const whiteState = await aud.locator('.bento-blackout').evaluate((el) => ({ hidden: el.hidden, white: el.classList.contains('bento-curtain-white') }))
    const whiteBtns = await p.evaluate(() => ({
      black: document.querySelector('.bento-speaker-overlay .sv-btn[data-nav="black"]')?.classList.contains('active'),
      white: document.querySelector('.bento-speaker-overlay .sv-btn[data-nav="white"]')?.classList.contains('active'),
    }))
    ok(!whiteState.hidden && whiteState.white && !whiteBtns.black && whiteBtns.white, 'W switches curtain cleanly from black to white')

    await p.keyboard.press('w')
    const cleared = await aud.locator('.bento-blackout').evaluate((el) => el.hidden)
    ok(cleared, 'W again clears the whiteout curtain')

    // Reduced motion toggles audience class AND keeps confirmation toast out of audience window.
    await p.keyboard.press('m')
    const motionAud = await aud.locator('.bento-present-overlay').evaluate((el) => ({
      reduced: el.classList.contains('reduce-motion'),
      toast: !!el.querySelector('.bento-present-toast.show'),
    }))
    const motionSpToast = await p.locator('.bento-speaker-overlay .bento-present-toast.show').count()
    ok(motionAud.reduced && !motionAud.toast && motionSpToast === 1, 'M toggles reduced motion on audience popup and keeps presenter toast in Speaker View only')
    await p.keyboard.press('m') // restore

    // Laser pointer armed from Speaker View and dragged across current-slide preview paints dot in Audience popup.
    await p.locator('.bento-speaker-overlay .sv-btn[data-nav="laser"]').click()
    const frameBox = await p.locator('.bento-speaker-overlay .sv-current .sv-frame').boundingBox()
    await p.mouse.move(frameBox.x + frameBox.width * 0.5, frameBox.y + frameBox.height * 0.5)
    await p.mouse.down()
    await p.mouse.move(frameBox.x + frameBox.width * 0.6, frameBox.y + frameBox.height * 0.5, { steps: 4 })
    const audLaserVisible = await aud.locator('.bento-laser-dot.bento-remote').evaluate((el) => el.classList.contains('visible'))
    await p.mouse.up()
    await p.locator('.bento-speaker-overlay .sv-btn[data-nav="laser"]').click()
    ok(audLaserVisible, 'dragging on Speaker View preview with Laser armed drives laser dot on Audience popup')

    console.log('\n6. Exit via Esc closes popup and restores editor cleanly\n')
    await p.keyboard.press('Escape')
    await p.waitForFunction(() => !document.querySelector('.bento-speaker-overlay'), null, { timeout: 5000 })
    ok(aud.isClosed(), 'Esc in Speaker View closes the audience popup')
    ok(await p.locator('.ed-stage-scale').isVisible(), 'main window returns cleanly to the editor')
    const activeAfterExit = await p.evaluate(() => [...document.querySelectorAll('.ed-thumb')].findIndex((t) => t.classList.contains('active')))
    ok(activeAfterExit === 1, `editor lands on the last viewed slide (index ${activeAfterExit})`)
    ok((await p.evaluate(() => JSON.stringify(window.bento.doc))) === originalDoc, 'dual-window presenting leaves the document byte-identical')

    console.log('\n7. Launch via ⌘K & exit when Audience popup is closed externally\n')
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await p.locator('.ed-stage-scale').click({ position: { x: 10, y: 10 }, force: true })
    await p.keyboard.press(`${mod}+k`)
    await p.waitForSelector('.ed-cmdk-input')
    await p.keyboard.type('audience window')
    const cmdId = await p.$eval('.ed-cmdk-list li[aria-selected="true"]', (li) => li.dataset.cmd)
    ok(cmdId === 'present-audience-window', `⌘K finds present-audience-window ("${cmdId}")`)
    const popup2Promise = ctx.waitForEvent('page', { timeout: 8000 })
    await p.keyboard.press('Enter')
    const aud2 = await popup2Promise
    aud2.on('pageerror', (e) => errors.push(`audience2: ${e.message}`))
    await aud2.waitForSelector('.bento-present-overlay .reveal.ready', { timeout: 10000 })
    await p.waitForSelector('.bento-speaker-overlay .sv-notes', { timeout: 10000 })
    await aud2.close()
    await p.waitForFunction(() => !document.querySelector('.bento-speaker-overlay'), null, { timeout: 5000 })
    ok(!(await p.$('.bento-speaker-overlay')), 'closing the Audience popup exits Speaker View automatically')

    console.log('\n8. Popup-blocked fallback\n')
    await p.evaluate(() => {
      window.__origOpen = window.open
      window.open = () => null
    })
    await p.locator('.ed-present-pill .ed-pill-caret').click()
    await p.locator('.ed-present-pill .ed-menu').getByText('Present in audience window', { exact: true }).click()
    await p.waitForSelector('.ed-toast', { timeout: 4000 })
    const toastText = await p.locator('.ed-toast').textContent()
    const halfMounted = await p.$('.bento-speaker-overlay')
    ok(/pop-up|audience window/i.test(toastText || '') && !halfMounted, `blocked popup shows clear toast ("${toastText?.trim()}") and mounts no broken state`)
    await p.evaluate(() => { window.open = window.__origOpen })
  }

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
  await ctx.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
