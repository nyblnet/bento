// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A data story presents on two screens: a presenter view with notes, and an
// audience window that shows only the current step.
//
//   npm run build:single --prefix dash && node scripts/test-dash-storypresent-browser.mjs
//   (DASH_SHELL=/path/to/Bento_Dash.bento.html to point it at another build)
//
// Run against the packaged single file, opened from file:// — the way a
// workbook someone emailed you is opened. Measured, in the real build:
//   1. Speaker notes are edited in the story panel and land in the document.
//   2. "Presenter view" opens the AUDIENCE as a pop-up on about:blank from
//      file:// (same-origin, no fetch), and THIS window becomes the presenter:
//      step counter, elapsed timer, current step, next-step preview, notes.
//   3. PageDown (what a clicker sends) on the presenter moves the AUDIENCE to
//      step 2 — its caption and its chart — and the audience document carries
//      NO notes text at any point, while the presenter shows step 2's notes.
//   4. B / W cover the audience screen (measured with getBoundingClientRect,
//      not a class read back), and the same key again uncovers it.
//   5. Keys pressed in the AUDIENCE window drive the same show; Home/End and
//      PageUp work; the last step's preview says the story ends.
//   6. prefers-reduced-motion is honoured on both screens.
//   7. Escape ends the show, closes the audience window, and the workbook is
//      byte-identical to before presenting (presenting mutates nothing).
//   6b. Keys the show does not map (Delete, typing, Enter, Ctrl+Z, Ctrl+V, Tab)
//      never reach the grid behind the presenter: focus stays in the show and
//      the workbook is unchanged.
//   8. Negative control: the single-screen "Present ▸" also blanks on B, and
//      swallows stray keys the same way.
import { NO_NET } from './lib/dash-no-net.mjs'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const SHELL = process.env.DASH_SHELL || fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/

const N1 = 'NOTE-ONE-7c1e speak to the north region first'
const N2 = 'NOTE-TWO-93ab then the gap in the west'
const N3 = 'NOTE-THREE-55d0 close'
const NOTES_ALL = [N1, N2, N3, 'NOTE-ONE-EDITED-4f2a']

const BAR = { x: 'region', series: ['amount'], kind: 'bar', aggregate: 'sum' }
const DOC = {
  format: 'bento/dash', version: 1, docId: 'story-presenter-rig', title: 'Story rig',
  sheets: [{
    id: 'sales', name: 'Sales', kind: 'table', rids: [[1, 6]], nextRid: 7,
    columns: [
      { id: 'region', name: 'Region', type: 'text' },
      { id: 'amount', name: 'Amount', type: 'number' },
    ],
    data: {
      region: { enc: 'raw', v: ['North', 'South', 'East', 'North', 'South', 'West'] },
      amount: { enc: 'raw', v: [10, 20, 30, 40, 50, 60] },
    },
    steps: [],
  }],
  story: {
    steps: [
      { id: 's1', sheet: 'sales', caption: 'CAP-ONE all regions', chart: BAR, notes: N1 },
      { id: 's2', sheet: 'sales', caption: 'CAP-TWO north only', chart: BAR, notes: N2,
        filters: [{ col: 'region', pred: { op: 'isOneOf', values: ['North'] } }] },
      { id: 's3', sheet: 'sales', caption: 'CAP-THREE sorted', chart: BAR, notes: N3,
        sorts: [{ col: 'amount', dir: 'desc' }] },
    ],
  },
}

// The workbook is a real FILE carrying the story, spliced the way a save writes it.
const dir = mkdtempSync(join(tmpdir(), 'dash-storypresent-'))
const shell = readFileSync(SHELL, 'utf8')
const spliced = shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' +
  JSON.stringify(DOC).replace(/</g, '\\u003c') + '\n</scr' + 'ipt>')
if (spliced === shell) throw new Error('splice failed')
const FILE = join(dir, 'story.bento.html')
writeFileSync(FILE, spliced)

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, reducedMotion: 'reduce' })
  // Short waits: a missing surface is a FAIL in seconds, not a 30 s hang.
  ctx.setDefaultTimeout(6000)
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.dismiss().catch(() => {}))
  await page.goto(pathToFileURL(FILE).href)
  await page.waitForFunction(() => window.bento && window.bento.doc, null, { timeout: 20000 })
  ok(page.url().startsWith('file://'), 'the workbook is opened from file://')
  ok(await page.evaluate(() => window.bento.doc.story?.steps?.length) === 3, 'the story workbook opens with its three steps')
  await page.waitForTimeout(300)

  // ---- 1. notes in the editor
  console.log('\n1. speaker notes in the story panel')
  await page.locator('[data-act="story"]').first().click()
  await page.waitForSelector('.ds-editor .ds-notes-in')
  const shown = await page.$$eval('.ds-editor .ds-notes-in', (els) => els.map((e) => e.value))
  ok(shown.length === 3 && shown[0] === N1 && shown[2] === N3, 'each step shows its notes in the panel')
  const ta = page.locator('.ds-editor .ds-notes-in').first()
  await ta.fill('NOTE-ONE-EDITED-4f2a\nsecond line')
  await ta.dispatchEvent('change')
  await page.waitForTimeout(100)
  const stored = await page.evaluate(() => window.bento.doc.story.steps[0].notes)
  ok(stored === 'NOTE-ONE-EDITED-4f2a\nsecond line', `an edited note is written to the document, line break kept (${JSON.stringify(stored)})`)
  const saved = await page.evaluate(() => window.bento.serialize())
  ok(saved.includes('NOTE-ONE-EDITED-4f2a'), 'and it is in the saved file')
  // let the notes edit's own debounced bookkeeping (the `modified` stamp) land first
  await page.waitForTimeout(600)
  const before = await page.evaluate(() => JSON.stringify({ ...window.bento.doc, modified: undefined }))

  // ---- 2. presenter view + audience pop-up
  console.log('\n2. presenter view opens the audience window')
  const [aud] = await Promise.all([
    ctx.waitForEvent('page', { timeout: 5000 }),
    page.locator('.ds-editor [data-act="presenter"]').click(),
  ])
  await aud.waitForSelector('.ds-aud .ds-stage svg', { timeout: 5000 })
  ok(aud.url() === 'about:blank', `the audience window is about:blank (${aud.url()})`)
  const sameOrigin = await page.evaluate(() => { try { return !!window.open('', 'bento-dash-story-audience').document.body } catch { return false } })
  ok(sameOrigin, 'from file:// the presenter can reach the audience document (same origin)')
  ok(await page.locator('.ds-pv').count() === 1, 'this window is now the presenter view')
  const pv = () => page.evaluate(() => ({
    count: document.querySelector('.ds-pv-count')?.textContent,
    timer: document.querySelector('.ds-pv-timer')?.textContent,
    notes: document.querySelector('.ds-pv-notes')?.textContent,
    cap: document.querySelector('.ds-pv-cur .ds-cap-text')?.textContent,
    nextCap: document.querySelector('.ds-pv-nextcap')?.textContent,
    nextSvg: !!document.querySelector('.ds-pv-nextstage svg'),
    nextEnd: document.querySelector('.ds-pv-next')?.classList.contains('end'),
    curSvg: !!document.querySelector('.ds-pv-cur .ds-stage svg'),
    reduce: document.querySelector('.ds-pv')?.classList.contains('reduce-motion'),
  }))
  const audState = () => aud.evaluate(() => {
    const blank = document.querySelector('.ds-blank')
    const r = blank && !blank.hidden ? blank.getBoundingClientRect() : null
    return {
      cap: document.querySelector('.ds-cap-text')?.textContent,
      bars: [...document.querySelectorAll('.ds-stage svg rect')].length,
      labels: [...document.querySelectorAll('.ds-stage svg text')].map((t) => t.textContent),
      html: document.documentElement.outerHTML,
      text: document.body.innerText,
      blankCover: r ? r.width >= innerWidth - 1 && r.height >= innerHeight - 1 : false,
      blankBg: blank && !blank.hidden ? getComputedStyle(blank).backgroundColor : '',
      reduce: document.querySelector('.ds-aud')?.classList.contains('reduce-motion'),
    }
  })
  const noNotes = (s, when) => {
    const leaked = NOTES_ALL.filter((n) => s.html.includes(n.slice(0, 14)))
    ok(leaked.length === 0, `${when}: the audience document carries no notes text (${leaked.join(', ') || 'none'})`)
  }
  let p = await pv()
  ok(p.count === 'Step 1 of 3', `the counter reads "${p.count}"`)
  ok(/^\d\d:\d\d$/.test(p.timer || ''), `an elapsed timer is shown (${p.timer})`)
  ok(p.notes?.includes('NOTE-ONE-EDITED-4f2a'), 'step 1 notes are visible in the presenter')
  ok(p.curSvg && p.cap === 'CAP-ONE all regions', 'the current step is drawn in the presenter')
  ok(p.nextSvg && p.nextCap === 'CAP-TWO north only', 'the next step is previewed')
  let a = await audState()
  ok(a.cap === 'CAP-ONE all regions', `the audience shows step 1 (${a.cap})`)
  noNotes(a, 'at step 1')
  ok(!/Step 1 of 3|\d\d:\d\d/.test(a.text), 'the audience sees no counter and no timer')

  // ---- 3. PageDown
  console.log('\n3. PageDown on the presenter advances the audience')
  await page.bringToFront()
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(250)
  a = await audState()
  ok(a.cap === 'CAP-TWO north only', `the audience shows step 2 (${a.cap})`)
  ok(a.labels.includes('North') && !a.labels.includes('South'), `the audience chart is step 2's — North only (${a.labels.filter((x) => /^[A-Z][a-z]+$/.test(x)).join(',')})`)
  noNotes(a, 'at step 2')
  p = await pv()
  ok(p.count === 'Step 2 of 3', `the presenter counter reads "${p.count}"`)
  ok(p.notes === N2, 'step 2 notes are visible in the presenter')
  ok(p.nextCap === 'CAP-THREE sorted', 'the preview moves to step 3')

  // ---- 4. blank screens
  console.log('\n4. B and W blank the audience')
  await page.keyboard.press('b')
  a = await audState()
  ok(a.blankCover && a.blankBg === 'rgb(0, 0, 0)', `B covers the whole audience screen in black (${a.blankBg})`)
  ok(await page.locator('.ds-pv-blanked:not([hidden])').count() === 1, 'the presenter is told the audience is blanked')
  await page.keyboard.press('w')
  a = await audState()
  ok(a.blankCover && a.blankBg === 'rgb(255, 255, 255)', `W switches it to white (${a.blankBg})`)
  await page.keyboard.press('w')
  a = await audState()
  ok(!a.blankCover, 'W again uncovers it')

  // ---- 5. keys in the audience window, Home/End/PageUp
  console.log('\n5. the rest of the keys')
  await page.keyboard.press('End')
  p = await pv()
  ok(p.count === 'Step 3 of 3' && p.nextEnd && !p.nextSvg, 'End jumps to the last step; the preview says the story ends')
  await page.keyboard.press('PageUp')
  ok((await audState()).cap === 'CAP-TWO north only', 'PageUp goes back a step')
  await page.keyboard.press('Home')
  ok((await audState()).cap === 'CAP-ONE all regions', 'Home goes to the first step')
  await aud.bringToFront()
  await aud.keyboard.press('ArrowRight')
  p = await pv()
  ok(p.count === 'Step 2 of 3', 'a key pressed in the AUDIENCE window drives the show too')
  noNotes(await audState(), 'after every key')

  // ---- 6. reduced motion
  console.log('\n6. reduced motion')
  ok(p.reduce && (await audState()).reduce, 'prefers-reduced-motion puts both screens in reduce-motion')

  // ---- 6b. stray keys never reach the workbook behind the presenter
  console.log('\n6b. unmapped keys stay in the show')
  await page.bringToFront()
  await page.evaluate(() => document.querySelector('.ds-pv')?.focus())
  for (const k of ['Delete', 'Backspace', 'x', 'Enter', '1', 'Enter', 'Control+z', 'Control+v', 'F2', '=', 'Enter']) await page.keyboard.press(k)
  await page.waitForTimeout(150)
  let focusIn = await page.evaluate(() => !!document.activeElement?.closest('.ds-pv'))
  ok(focusIn, 'after Delete/Backspace/typing/Enter/Ctrl+Z/Ctrl+V the focus is still in the presenter, not a grid cell')
  ok(await page.locator('.dg-editing').count() === 0, 'no grid cell went into edit mode behind the presenter')
  ok((await pv()).count === 'Step 2 of 3', 'the stray keys did not move the show')
  for (let i = 0; i < 25; i++) await page.keyboard.press('Tab')
  focusIn = await page.evaluate(() => !document.activeElement || document.activeElement === document.body || !!document.activeElement.closest('.ds-pv'))
  ok(focusIn, 'Tab cannot walk focus out of the presenter onto the toolbar behind it')
  const mid = await page.evaluate(() => JSON.stringify({ ...window.bento.doc, modified: undefined }))
  ok(mid === before, 'the workbook is unchanged by the stray keys')

  // ---- 7. Escape
  console.log('\n7. Escape ends the show')
  await page.bringToFront()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  ok(await page.locator('.ds-pv').count() === 0, 'the presenter view is gone')
  ok(aud.isClosed(), 'the audience window was closed with it')
  const after = await page.evaluate(() => JSON.stringify({ ...window.bento.doc, modified: undefined }))
  if (after !== before) {
    let i = 0; while (i < after.length && after[i] === before[i]) i++
    console.log('    before: ' + before.slice(Math.max(0, i - 80), i + 120) + '\n    after:  ' + after.slice(Math.max(0, i - 80), i + 120))
  }
  ok(after === before, 'the workbook is byte-identical to before presenting (save stamp aside)')

  // ---- 8. single-screen show also blanks
  console.log('\n8. the single-screen show has the same keys')
  await page.locator('[data-act="story"]').first().click()
  await page.locator('.ds-editor [data-act="present"]').click()
  await page.waitForSelector('.ds-overlay')
  await page.keyboard.press('PageDown')
  ok(await page.locator('.ds-overlay .ds-count').textContent() === '2 / 3', 'PageDown advances the single-screen show')
  await page.keyboard.press('b')
  const cover = await page.evaluate(() => { const r = document.querySelector('.ds-overlay .ds-blank:not([hidden])')?.getBoundingClientRect(); return r ? r.width >= innerWidth - 1 && r.height >= innerHeight - 1 : false })
  ok(cover, 'B blanks the single-screen show')
  const noNotesHere = await page.evaluate((ns) => !ns.some((n) => document.querySelector('.ds-overlay').outerHTML.includes(n.slice(0, 14))), NOTES_ALL)
  ok(noNotesHere, 'the single-screen show (the projected one) carries no notes')
  for (const k of ['Delete', 'x', 'Enter', 'Control+z']) await page.keyboard.press(k)
  ok(await page.locator('.ds-overlay').count() === 1 && await page.locator('.dg-editing').count() === 0, 'stray keys stay in the single-screen show')
  await page.keyboard.press('Escape')
  ok(await page.locator('.ds-overlay').count() === 0, 'Escape ends it')
  const end = await page.evaluate(() => JSON.stringify({ ...window.bento.doc, modified: undefined }))
  ok(end === before, 'the single-screen show left the workbook unchanged too')

  ok(errors.length === 0, `no page errors${errors.length ? ' — ' + errors.join('; ') : ''}`)
} catch (e) {
  ok(false, `the rig could not continue: ${String(e?.message || e).split('\n')[0]}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks} checks, ${failures} failed`)
if (failures) process.exit(1)
console.log('story presenter (browser): ok')
