// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Keys typed in a dialog stay in the dialog, in the packaged document.
//
//   npm run build:single --prefix slides && node scripts/test-slides-dialog-keys-browser.mjs
//
// WHAT THIS PROVES, with trusted keyboard input and focus on a dialog button
// (where Tab puts it — a field already kept its keys) or, for an editor sheet,
// on the page:
//   1. Export slides as images (the kernel's shared dialog) and Document
//      properties (an editor sheet) open over a selected shape: the arrows,
//      Shift+arrow, Delete, Backspace and the tool letters R / T / O change
//      nothing on the slide, arm no tool, and the dialog stays open; nor does
//      ⌘V (a paste event, not a keydown) paste a copied shape behind it;
//   2. with a text box selected, a letter typed in the dialog does not open
//      the box behind it;
//   3. Space on the dialog's focused Cancel presses it (the hand tool used to
//      swallow it) and does not arm the pan;
//   4. Esc on an open File menu closes the menu and keeps the selection;
//   5. CONTROL: with the dialog closed the same keys still work — an arrow
//      nudges, Delete removes and ⌘V pastes, each one ⌘Z away;
//   6. in a read-only (reader) copy, an arrow typed in the dialog does not
//      walk the slides behind it; closed, it does.
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.SHELL_HTML || fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const ELS = [
  { id: 'a', type: 'shape', shape: 'rect', x: 100, y: 100, w: 240, h: 140, fill: '#88aadd', stroke: 'none', strokeWidth: 0, radius: 0 },
  { id: 't', type: 'text', x: 600, y: 120, w: 400, h: 80, html: 'Revenue', fontSize: 40, color: '#1E2A3A' },
]
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale'))
  await p.evaluate(() => document.querySelector('.ed-keys-overlay, .ed-about-overlay')?.remove())
  // the deck under test, put back before each case so one leak cannot hide the next
  const reset = async () => {
    await p.evaluate(() => document.querySelectorAll('.bkd-overlay, .ed-about-overlay').forEach((n) => n.remove()))
    await p.keyboard.press('Escape') // out of any text edit a leaked key opened
    await p.evaluate((els) => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      d.slides = [
        { id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: els },
        { id: 's2', background: '#ffffff', transition: 'none', notes: '', elements: [] },
      ]
      window.bento.loadDoc(JSON.stringify(d))
    }, ELS)
    await p.waitForFunction(() => document.querySelector('.ed-stage-scale [data-el-id="a"]'))
    await p.keyboard.press('v') // back to Move, should a leaked letter have armed a tool
    await p.waitForTimeout(300)
  }
  await reset()
  await p.waitForTimeout(400)
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF runs)')

  const state = () => p.evaluate(() => JSON.stringify(window.bento.doc.slides.map((s) => s.elements.map((e) => [e.id, e.x, e.y, e.html ?? '']))))
  const selected = () => p.evaluate(() => [...document.querySelectorAll('.ed-layer.sel')].map((n) => n.dataset.id).sort().join(','))
  const armed = () => p.evaluate(() => document.querySelector('.ed-btn-armed')?.dataset.cmd ?? (document.querySelector('.ed-btn-armed') ? 'shape' : ''))
  const editing = () => p.evaluate(() => !!document.querySelector('.ed-stage-scale [contenteditable="true"]'))
  const select = async (id) => {
    const b = await p.locator(`.ed-stage-scale [data-el-id="${id}"]`).boundingBox()
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await p.waitForTimeout(250)
  }
  const openFile = async (cmd) => {
    await p.locator('.ed-file > :first-child').click()
    await p.locator(`[data-cmd="${cmd}"]`).click()
    await p.waitForTimeout(200)
  }
  // a dialog button, as Tab reaches it: not a field, so nothing else keeps the keys
  // (an editor sheet with only fields leaves focus where it was: on the page)
  const focusButton = (sel) => p.evaluate((s) => {
    if (!s) { document.activeElement?.blur(); return document.activeElement === document.body }
    const b = document.querySelector(s); b?.focus(); return document.activeElement === b && b?.tagName === 'BUTTON'
  }, sel)

  const DIALOGS = [
    { name: 'Export slides as images', cmd: 'export-images', root: '.bkd-overlay', button: '.bkd-overlay .bkd-actions button' },
    { name: 'Document properties', cmd: 'doc-props', root: '.ed-about-overlay', button: null },
  ]

  console.log('\n1. keys in a dialog over a selected shape\n')
  const start = await state()
  for (const d of DIALOGS) {
    await reset()
    await select('a')
    ok(await selected() === 'a', `[${d.name}] the shape is selected`)
    await p.keyboard.press(`${MOD}+c`) // a shape on the clipboard, for the ⌘V below
    await p.waitForTimeout(200)
    await openFile(d.cmd)
    ok(await p.evaluate((s) => !!document.querySelector(s), d.root), `[${d.name}] the dialog is open`)
    ok(await focusButton(d.button), `[${d.name}] focus is ${d.button ? 'on a dialog button' : 'on the page, not a field'}`)
    for (const k of ['ArrowRight', 'ArrowDown', 'Shift+ArrowLeft', 'ArrowUp']) await p.keyboard.press(k)
    ok(await state() === start, `[${d.name}] the arrows move nothing behind it`)
    for (const k of ['r', 't', 'o']) await p.keyboard.press(k)
    ok(await armed() === 'tool-select', `[${d.name}] R / T / O arm no tool (armed: ${await armed()})`)
    await p.keyboard.press('Delete')
    await p.keyboard.press('Backspace')
    ok(await state() === start, `[${d.name}] Delete and Backspace remove nothing behind it`)
    await p.keyboard.press(`${MOD}+v`)
    await p.waitForTimeout(200)
    ok(await state() === start, `[${d.name}] ⌘V pastes nothing behind it`)
    ok(await p.evaluate((s) => !!document.querySelector(s), d.root), `[${d.name}] the dialog is still open`)
    await p.keyboard.press('Escape')
    await p.waitForTimeout(150)
    ok(await p.evaluate((s) => !document.querySelector(s), d.root), `[${d.name}] Esc closes it`)
  }

  console.log('\n2. a letter in the dialog does not open the text box behind it\n')
  await reset()
  await select('t')
  ok(await selected() === 't', 'the text box is selected')
  await openFile('export-images')
  ok(await focusButton(DIALOGS[0].button), 'focus is on a dialog button')
  await p.keyboard.press('h')
  await p.waitForTimeout(150)
  ok(!(await editing()) && await state() === start, 'H typed in the dialog leaves the text box closed and unchanged')

  console.log('\n3. Space presses the focused dialog button\n')
  await focusButton(DIALOGS[0].button)
  await p.keyboard.down(' ')
  const grab = await p.evaluate(() => document.querySelector('.ed-scroll')?.style.cursor ?? '')
  await p.keyboard.up(' ')
  await p.waitForTimeout(150)
  ok(grab !== 'grab', `Space does not arm the hand tool behind the dialog (cursor: ${grab || 'default'})`)
  ok(await p.evaluate(() => !document.querySelector('.bkd-overlay')), 'Space on Cancel closes the dialog')

  console.log('\n4. Esc on an open menu closes the menu\n')
  await reset()
  await select('a')
  await p.locator('.ed-file > :first-child').click()
  ok(await p.evaluate(() => !!document.querySelector('.ed-dropdown.open')), 'the File menu is open')
  await p.keyboard.press('Escape')
  ok(await p.evaluate(() => !document.querySelector('.ed-dropdown.open')), 'Esc closes it')
  ok(await selected() === 'a', 'and keeps the selection behind it')

  console.log('\n5. control: with no dialog the keys still edit, one undo step each\n')
  await reset()
  await p.evaluate(() => document.activeElement?.blur())
  await select('a')
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(100)
  const nudged = await p.evaluate(() => window.bento.doc.slides[0].elements.find((e) => e.id === 'a')?.x)
  ok(nudged === 101, `an arrow nudges the shape (x ${nudged})`)
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(150)
  ok(await state() === start, 'one ⌘Z takes the nudge back')
  await select('a')
  await p.keyboard.press('Delete')
  await p.waitForTimeout(150)
  ok(await p.evaluate(() => !window.bento.doc.slides[0].elements.some((e) => e.id === 'a')), 'Delete removes the shape')
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(150)
  ok(await state() === start, 'one ⌘Z brings it back')
  await select('a')
  await p.keyboard.press(`${MOD}+c`)
  await p.waitForTimeout(200)
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => window.bento.doc.slides[0].elements.length) === 3, '⌘V pastes a copy of the shape')
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(150)
  ok(await state() === start, 'one ⌘Z takes the paste back')
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)

  console.log('\n6. a read-only copy\n')
  const doc = await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.collab = { role: 'reader', on: false }; return d })
  const shell = readFileSync(SHELL, 'utf8')
  const open = '<script type="application/bento+json" id="bento-doc">'
  const at = shell.indexOf(open) + open.length
  const file = join(mkdtempSync(join(tmpdir(), 'bento-dialog-keys-')), 'reader.bento.html')
  writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
  const r = await ctx.newPage()
  r.on('pageerror', (e) => errors.push(e.message))
  await r.goto('file://' + file)
  await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
  await r.evaluate(() => document.querySelector('.ed-keys-overlay, .ed-about-overlay')?.remove())
  await r.waitForTimeout(300)
  ok(await r.evaluate(() => document.body.classList.contains('ed-reader')), 'the reader copy is in reader mode')
  const current = () => r.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-thumb')].findIndex((n) => n.classList.contains('active')))
  ok(await current() === 0, 'it opens on slide 1')
  await r.locator('.ed-file > :first-child').click()
  await r.locator('[data-cmd="export-images"]').click()
  await r.waitForSelector('.bkd-overlay')
  ok(await r.evaluate(() => { const b = document.querySelector('.bkd-overlay .bkd-actions button'); b.focus(); return document.activeElement === b }), 'Export slides as images is open, a button focused')
  await r.keyboard.press('ArrowRight')
  await r.waitForTimeout(150)
  ok(await current() === 0, 'an arrow typed in the dialog does not walk the slides behind it')
  await r.keyboard.press('Escape')
  await r.evaluate(() => document.activeElement?.blur())
  await r.keyboard.press('ArrowRight')
  await r.waitForTimeout(150)
  ok(await current() === 1, 'closed, the arrow walks to slide 2')
  await r.close()
  ok(errors.length === 0, `no page errors in the reader copy${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
