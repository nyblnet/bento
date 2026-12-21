// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Replace fonts in the packaged editor (Chromium):
//
//   npm run build:single --prefix slides && node scripts/test-slides-fontswap-browser.mjs
//
// The rules (which sites, the fallback, tokens, components, collab) are fast
// rows in test-slides-fontswap.ts. WHAT THIS PROVES, through the real UI:
//   1. ⌘K "Replace fonts" opens the dialog: one row per family, the Lato row
//      says Not embedded and names slides 1, 3;
//   2. choosing Georgia and confirming rewrites every site, keeps the token
//      binding, and the canvas really redraws — the rendered text's measured
//      width changes (geometry, not a style read-back);
//   3. it is ONE undo step: one undo restores the deck, redo reapplies it;
//   4. File ▸ Replace fonts… opens the same dialog; Esc closes it unchanged;
//   5. "Use an embedded font" + Replace adds the built-in Instrument Sans to
//      doc.fonts, the face loads, and a saved file reopens with it;
//   6. a read-only copy offers the command nowhere and its deck is unchanged.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href
const LATO = "'Lato', Helvetica, sans-serif"
const box = { x: 80, y: 80, w: 1100, h: 140, rotation: 0, opacity: 1 }
const text = (id, fontFamily, extra = {}) => ({ type: 'text', id, ...box, html: 'Hamburgefonstiv', fontSize: 72, fontFamily, color: '#1e2a3a', align: 'left', valign: 'top', lineHeight: 1.2, ...extra })
const slide = (id, elements, extra = {}) => ({ id, background: '#ffffff', transition: 'none', notes: '', elements, ...extra })
const fixture = (withFonts) => ({
  theme: { fontFamily: LATO, tokens: { set: { 'font.body': { type: 'fontFamily', values: { default: "'Lato', sans-serif" } } } } },
  slides: [
    slide('s1', [text('t1', LATO), text('bound', "'Lato', sans-serif", { y: 300, themeRefs: { fontFamily: '$font.body' } })]),
    slide('s2', [text('t2', "'Helvetica Neue', Helvetica, sans-serif")]),
    slide('s3', [text('t3', 'Lato')]),
  ],
  fonts: withFonts ? [{ family: 'Instrument Sans', asset: 'builtin:instrument-sans', weight: '400 700' }] : [],
})

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
async function open(url = SHELL) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.dismiss())
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale'))
  return p
}
async function load(p, fx) {
  await p.evaluate((fx) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    Object.assign(d.theme, fx.theme)
    d.slides = fx.slides
    d.fonts = fx.fonts
    delete d.layouts
    window.bento.loadDoc(JSON.stringify(d))
  }, fx)
  await p.waitForTimeout(300)
}
const snap = (p) => p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; return JSON.stringify(d) })
// the drawn text's own width: a Range over the text, not the element's box
const inkWidth = (p, id) => p.evaluate((id) => {
  const el = document.querySelector(`.ed-stage-scale [data-el-id="${id}"]`)
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node, last = null, w = 0
  while ((node = tw.nextNode())) { const r = document.createRange(); r.selectNodeContents(node); w += r.getBoundingClientRect().width; last = node }
  return { w, font: getComputedStyle(last?.parentElement ?? el).fontFamily }
}, id)
async function palette(p, query) {
  await p.locator('.ed-stage-scale').click({ position: { x: 5, y: 5 } }).catch(() => {})
  await p.keyboard.press('Escape')
  await p.keyboard.press('ControlOrMeta+k')
  await p.waitForSelector('.ed-cmdk-input', { timeout: 3000 })
  await p.keyboard.type(query)
  await p.waitForTimeout(100)
}

try {
  const p = await open()
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF runs)')
  await load(p, fixture(true))

  console.log('\n⌘K opens the dialog\n')
  const base = await snap(p)
  const before = await inkWidth(p, 't1')
  await palette(p, 'Replace fonts')
  ok(await p.locator('.ed-cmdk-list [data-cmd="replace-fonts"]').count() === 1, 'the palette finds Replace fonts…')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.bkd-overlay .ed-fontswap-row', { timeout: 3000 })
  const rows = await p.evaluate(() => [...document.querySelectorAll('.ed-fontswap-row')].map((r) => ({ key: r.dataset.family, text: r.textContent })))
  ok(rows.map((r) => r.key).join('|') === 'lato|helvetica neue|ui-monospace', `one row per family, the theme's code font included (${rows.map((r) => r.key)})`)
  const lato = rows.find((r) => r.key === 'lato')?.text ?? ''
  ok(lato.includes('Not embedded') && lato.includes('Slides 1, 3') && lato.includes('5 uses'), `the Lato row: not embedded, slides 1, 3, five uses (${lato})`)
  ok(await p.locator('.bkd-actions .ed-primary').isDisabled(), 'Replace fonts waits for a choice')
  await p.locator('.ed-fontswap-row[data-family="lato"] select').selectOption({ label: 'Georgia' })
  ok(!(await p.locator('.bkd-actions .ed-primary').isDisabled()), 'a choice enables it')
  // FONTSWAP_SHOTS=<dir>: a picture of the dialog, for looking at the UI
  if (process.env.FONTSWAP_SHOTS) await p.screenshot({ path: join(process.env.FONTSWAP_SHOTS, 'dialog.png') })
  await p.locator('.bkd-actions .ed-primary').click()
  await p.waitForTimeout(300)

  console.log('\nreplaced everywhere\n')
  const d = await p.evaluate(() => window.bento.doc)
  const els = d.slides.flatMap((s) => s.elements)
  const G = "Georgia, 'Times New Roman', serif"
  ok(d.theme.fontFamily === G && d.theme.tokens.set['font.body'].values.default === G, 'the theme font and the token are Georgia')
  ok(['t1', 't3', 'bound'].every((id) => els.find((e) => e.id === id).fontFamily === G), 'every Lato text is Georgia')
  ok(els.find((e) => e.id === 'bound').themeRefs?.fontFamily === '$font.body', 'the token binding survives the derive pass')
  ok(els.find((e) => e.id === 't2').fontFamily.startsWith("'Helvetica Neue'"), 'the family left on Keep is untouched')
  ok(await p.locator('.bkd-overlay').count() === 0, 'the dialog closed')
  ok(/places now use the new fonts/.test(await p.locator('.ed-toast').textContent().catch(() => '')), 'a toast says what happened')
  const after = await inkWidth(p, 't1')
  ok(/^Georgia/.test(after.font), `the canvas draws Georgia first (${after.font})`)
  ok(Math.abs(after.w - before.w) > 4, `the drawn text really changed width (${before.w.toFixed(1)} → ${after.w.toFixed(1)})`)

  console.log('\none undo step\n')
  const replaced = await snap(p)
  await p.evaluate(() => window.bento.undo())
  await p.waitForTimeout(200)
  ok(await snap(p) === base, 'one undo restores the whole deck')
  await p.evaluate(() => window.bento.redo())
  await p.waitForTimeout(200)
  ok(await snap(p) === replaced, 'redo reapplies it')

  console.log('\nFile menu, Esc\n')
  await p.evaluate(() => window.bento.undo())
  await p.waitForTimeout(200)
  await p.locator('.ed-logo').click()
  await p.locator('.ed-file-menu [data-cmd="replace-fonts"]').click({ timeout: 3000 })
  await p.waitForSelector('.bkd-overlay .ed-fontswap-row', { timeout: 3000 })
  ok(true, 'File ▸ Replace fonts… opens the dialog')
  await p.locator('.ed-fontswap-row[data-family="lato"] select').selectOption({ label: 'Verdana' })
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  ok(await p.locator('.bkd-overlay').count() === 0 && await snap(p) === base, 'Esc closes it and writes nothing')
  await p.close()

  console.log('\none-click embedded font\n')
  const q = await open()
  await load(q, fixture(false))
  await palette(q, 'Replace fonts')
  await q.keyboard.press('Enter')
  await q.waitForSelector('.ed-fontswap-row[data-family="lato"] .ed-fontswap-quick', { timeout: 3000 })
  await q.locator('.ed-fontswap-row[data-family="lato"] .ed-fontswap-quick').click()
  ok(await q.locator('.ed-fontswap-row[data-family="lato"] select').inputValue() === "'Instrument Sans'", 'the button picks the built-in face, without committing')
  ok(await q.evaluate(() => !window.bento.doc.fonts?.length), 'nothing written yet')
  await q.locator('.bkd-actions .ed-primary').click()
  await q.waitForTimeout(300)
  const fonts = await q.evaluate(() => window.bento.doc.fonts)
  ok(fonts?.length === 1 && fonts[0].asset === 'builtin:instrument-sans', 'doc.fonts gains the built-in Instrument Sans')
  const loaded = async (pg) => pg.evaluate(async () => {
    await document.fonts.ready
    await document.fonts.load('72px "Instrument Sans"')
    return [...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Instrument Sans' && f.status === 'loaded')
  })
  ok(await loaded(q), 'the embedded face loads')
  ok(/^'?"?Instrument Sans/.test((await inkWidth(q, 't1')).font), 'the canvas draws it')
  const html = await q.evaluate(() => window.bento.serialize())
  const file = join(mkdtempSync(join(tmpdir(), 'bento-fontswap-')), 'deck.bento.html')
  writeFileSync(file, html)
  await q.close()
  const r = await open(pathToFileURL(file).href)
  ok(await r.evaluate(() => window.bento.doc.fonts?.[0]?.asset) === 'builtin:instrument-sans' && await loaded(r), 'saved and reopened, the face is still there and loads')
  await r.close()

  console.log('\nread-only copy\n')
  const ro = await open()
  await ro.waitForSelector('.ed-btn-share')
  await ro.evaluate(async (fx) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    Object.assign(d.theme, fx.theme); d.slides = fx.slides; d.fonts = fx.fonts
    d.collab = { v: 2, on: false, room: 'wROOM', key: 'room-key', owner: 'OWNERPUB', role: 'reader' }
    const html = `<!doctype html><html><body><script type="application/bento+json" id="bento-doc">${JSON.stringify(d).replace(/</g, '\\u003c')}<` + `/script></body></html>`
    const dt = new DataTransfer()
    dt.items.add(new File([html], 'copy.bento.html', { type: 'text/html' }))
    const target = document.querySelector('.ed-canvas-wrap') ?? document.body
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    await new Promise((r) => setTimeout(r, 600))
  }, fixture(true))
  await ro.waitForTimeout(300)
  ok(await ro.evaluate(() => document.body.classList.contains('ed-reader') && window.bento.doc.slides.length === 3), 'the reader copy is open and locked')
  const roBase = await snap(ro)
  await ro.locator('.ed-logo').click()
  await ro.waitForSelector('.ed-file-menu [data-cmd]', { timeout: 3000 })
  ok(await ro.locator('.ed-file-menu [data-cmd="replace-fonts"]').count() === 0, 'the File menu does not offer it')
  await ro.keyboard.press('Escape')
  await ro.locator('.ed-logo').click()
  await palette(ro, 'Replace fonts')
  ok(await ro.locator('.ed-cmdk-list [data-cmd="replace-fonts"]').count() === 0, '⌘K does not offer it')
  await ro.keyboard.press('Escape')
  ok(await snap(ro) === roBase, 'the deck is unchanged')
  await ro.close()
} finally {
  await browser.close()
}

ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
