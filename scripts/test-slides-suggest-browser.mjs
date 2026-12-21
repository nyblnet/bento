// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Suggest layouts in the built editor (slides/src/editor/suggestui.ts).
//
//   npm run build:single --prefix slides && node scripts/test-slides-suggest-browser.mjs
//
// WHAT THIS PROVES, on dist-single in Chromium.
//   1. ⌘K → "Suggest layouts" opens the Apply-layout picker led by a
//      "Suggested for this slide" strip of live thumbnails (before Built-in),
//      with the first suggestion focused; arrows move focus, a bare letter
//      arms no tool.
//   2. Enter rearranges the slide's OWN elements: same ids, same content, the
//      picture really moves on the canvas (measured with getBoundingClientRect,
//      not read back from a style), no text overflows its box, the selection
//      is kept, and the picker closes.
//   3. It is ONE undo step: ⌘Z gives back the exact slide, ⇧⌘Z re-applies it.
//   4. Ids are kept, so on a duplicated slide set to Morph every element still
//      pairs with the slide before it.
//   5. The slide inspector's "⧉ Apply layout…" opens the same picker with the
//      suggestions first; Esc closes it and arms nothing.
//   6. At a 320px-wide window the picker stays on screen.
//   7. Read-only: no command, no suggestions.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const text = (id, html, x, y, w, h, fontSize) => ({
  id, type: 'text', x, y, w, h, rotation: 0, opacity: 1, html, fontSize, fontFamily: 'system-ui, sans-serif',
  fontWeight: fontSize > 36 ? 700 : 400, color: '#1E2A3A', align: 'left', valign: 'top', lineHeight: 1.3,
})
const elements = [
  text('ttl', 'Our growth in 2026', 60, 40, 900, 80, 44),
  text('bdy', 'Revenue doubled while costs stayed flat, thanks to the new self-serve plan.', 60, 150, 560, 160, 24),
  { id: 'pic', type: 'image', x: 700, y: 380, w: 400, h: 300, rotation: 0, opacity: 1, src: PNG, fit: 'contain', radius: 0 },
]
const DOC = {
  format: 'bento/slides', version: 1, title: 'Suggest', size: { width: 1280, height: 720 },
  theme: { background: '#FFFFFF', color: '#1E2A3A', accent: '#F7A600', fontFamily: 'system-ui, sans-serif' },
  slides: [
    { id: 's1', background: '#FFFFFF', transition: 'fade', notes: '', elements },
    { id: 's2', background: '#FFFFFF', transition: 'morph', notes: '', elements: JSON.parse(JSON.stringify(elements)) },
  ],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (frames are not throttled)')
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  ok(await p.evaluate((j) => !!window.bento.loadDoc(j), JSON.stringify(DOC)), 'the two-slide deck loads')
  await p.waitForTimeout(250)
  await p.mouse.click(700, 880) // the page, not a field
  await p.keyboard.press('Escape')
  await p.keyboard.press('PageDown')
  await p.waitForTimeout(250)
  const cur = () => p.evaluate(() => [...document.querySelectorAll('.ed-thumb')].findIndex((t) => t.classList.contains('active')))
  ok(await cur() === 1, 'on slide 2, the duplicate set to Morph')
  const slideJson = () => p.evaluate(() => JSON.stringify(window.bento.doc.slides[1]))
  const armed = () => p.evaluate(() => [...document.querySelectorAll('.ed-topbar .ed-btn-armed')].map((b) => b.dataset.cmd).join())
  const picRect = () => p.$eval('.ed-stage-scale [data-el-id="pic"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })

  console.log('\n⌘K → Suggest layouts\n')
  // select the body first: the selection must survive the change
  { const b = await p.locator('.ed-stage-scale [data-el-id="bdy"]').boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + 8) }
  await p.waitForTimeout(150)
  ok(JSON.stringify(await p.evaluate(() => window.bento.selection)) === '["bdy"]', 'the body text is selected')
  await p.keyboard.press(`${mod}+k`)
  await p.keyboard.type('suggest lay')
  ok(await p.$eval('.ed-cmdk-list li[aria-selected="true"]', (li) => li.dataset.cmd).catch(() => '') === 'suggest-layouts', 'the palette finds "Suggest layouts"')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(await p.isVisible('.ed-layoutpick'), 'it opens the layout picker')
  const items = await p.$$eval('.ed-suggest-item', (b) => b.map((x) => ({ id: x.dataset.arr, thumb: !!x.querySelector('.bento-thumb-surface'), name: x.querySelector('.ed-layoutpick-name')?.textContent, label: x.getAttribute('aria-label'), tag: x.tagName })))
  ok(items.length >= 2, `with at least two suggestions (${items.map((i) => i.id).join(', ')})`)
  ok(items.every((i) => i.thumb && i.name && i.label === i.name && i.tag === 'BUTTON'), 'each is a button with a live thumbnail and a name')
  ok(await p.evaluate(() => document.activeElement?.classList.contains('ed-suggest-item') && document.activeElement === document.querySelector('.ed-suggest-item')), 'the first suggestion has focus')
  ok(await p.evaluate(() => {
    const hs = [...document.querySelectorAll('.ed-layoutpick-h')]
    const sug = document.querySelector('.ed-suggest-h'), built = hs.find((h) => h.textContent === 'Built-in')
    return !!sug && !!built && hs.indexOf(sug) === 0 && !!(sug.compareDocumentPosition(built) & Node.DOCUMENT_POSITION_FOLLOWING)
  }), 'the suggestions come before Built-in')
  await p.keyboard.press('ArrowRight')
  ok(await p.evaluate(() => document.activeElement === document.querySelectorAll('.ed-suggest-item')[1]), '→ moves focus to the next suggestion')
  await p.keyboard.press('ArrowLeft')
  const armed0 = await armed()
  await p.keyboard.press('r')
  ok(await armed() === armed0 && await p.isVisible('.ed-layoutpick'), `a bare letter in the picker arms no tool (${armed0})`)

  const before = await slideJson()
  const rect0 = await picRect()
  const chosen = await p.evaluate(() => document.activeElement?.dataset.arr)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  ok(!(await p.$('.ed-layoutpick')), `Enter applies "${chosen}" and closes the picker`)
  const after = await slideJson()
  const A = JSON.parse(before), B = JSON.parse(after)
  ok(A.elements.map((e) => e.id).join() === B.elements.map((e) => e.id).join(), 'the same elements, in the same order')
  ok(A.elements.every((e, i) => e.html === B.elements[i].html && e.src === B.elements[i].src), 'text and picture unchanged')
  ok(A.background === B.background && A.transition === B.transition, 'background and transition unchanged')
  ok(A.elements.some((e, i) => ['x', 'y', 'w'].some((k) => e[k] !== B.elements[i][k])), 'geometry changed')
  const rect1 = await picRect()
  const moved = Math.hypot(rect1.x - rect0.x, rect1.y - rect0.y) + Math.abs(rect1.w - rect0.w)
  ok(moved > 20, `the picture moved on the canvas (${Math.round(moved)}px, measured)`)
  const overflow = await p.$$eval('.ed-stage-scale [data-el-id]', (els) => els.flatMap((e) => {
    const inner = e.querySelector('.bento-text-inner')
    if (!inner) return []
    const box = e.getBoundingClientRect().height, need = inner.getBoundingClientRect().height
    return need > box + 1 ? [`${e.dataset.elId} ${Math.round(need)} > ${Math.round(box)}`] : []
  }))
  ok(overflow.length === 0, `no text overflows its box${overflow.length ? ': ' + overflow.join(', ') : ''}`)
  ok(JSON.stringify(await p.evaluate(() => window.bento.selection)) === '["bdy"]', 'the selection is kept')
  ok(await p.$$eval('.ed-stage-scale [data-flip-id]', (els) => els.length > 0 && els.every((e) => ['ttl', 'bdy', 'pic'].includes(e.dataset.flipId))), 'every element still pairs with slide 1 (Morph)')

  console.log('\none undo step\n')
  await p.mouse.click(700, 880)
  await p.keyboard.press(`${mod}+z`)
  await p.waitForTimeout(250)
  ok(await slideJson() === before, '⌘Z gives back the exact slide')
  await p.keyboard.press(`${mod}+Shift+z`)
  await p.waitForTimeout(250)
  ok(await slideJson() === after, '⇧⌘Z re-applies it')
  await p.keyboard.press(`${mod}+z`)
  await p.waitForTimeout(250)

  console.log('\nfrom the inspector\n')
  await p.mouse.click(700, 880)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  const opened = await p.evaluate(() => {
    const find = () => [...document.querySelectorAll('button')].find((b) => b.textContent === '⧉ Apply layout…')
    if (!find()) {
      const sec = [...document.querySelectorAll('*')].find((e) => e.children.length <= 2 && /^layout$/i.test(e.textContent?.trim() ?? '') && e.closest('.ed-props, .ed-panel, aside, [class*="inspector"], [class*="panel"]'))
      sec?.click()
    }
    const b = find()
    b?.click()
    return !!b
  })
  ok(opened, 'the Slide panel\'s "⧉ Apply layout…" is there')
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => {
    const pick = document.querySelector('.ed-layoutpick')
    const first = pick?.querySelector('.ed-layoutpick-h')
    return !!first?.classList.contains('ed-suggest-h') && pick.querySelectorAll('.ed-suggest-item').length >= 2
  }), 'it opens the picker with the suggestions first')
  const armed1 = await armed()
  await p.keyboard.press('Escape')
  await p.waitForTimeout(150)
  ok(!(await p.$('.ed-layoutpick')), 'Esc closes it')
  ok(await armed() === armed1, 'and arms no tool')

  console.log('\nnarrow window\n')
  await p.setViewportSize({ width: 320, height: 720 })
  await p.waitForTimeout(300)
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('bento:apply-layout', { detail: { anchor: document.querySelector('.ed-stage-scale') ?? document.body } })))
  await p.waitForTimeout(300)
  const pr = await p.$eval('.ed-layoutpick', (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right } })
  ok(pr.l >= 0 && pr.r <= 320, `at 320px the picker stays on screen (${Math.round(pr.l)}–${Math.round(pr.r)})`)
  await p.keyboard.press('Escape')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.waitForTimeout(300)

  console.log('\nread-only\n')
  await p.evaluate((j) => { window.bento.doc.collab = { role: 'reader' }; window.bento.loadDoc(j) }, JSON.stringify(DOC))
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => document.body.classList.contains('ed-reader')), 'the deck is read-only')
  await p.mouse.click(700, 880)
  await p.keyboard.press(`${mod}+k`)
  await p.keyboard.type('suggest lay')
  ok(!(await p.$('.ed-cmdk-list li[data-cmd="suggest-layouts"]')), 'no "Suggest layouts" command')
  await p.keyboard.press('Escape')
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('bento:apply-layout', { detail: { anchor: document.body } })))
  await p.waitForTimeout(200)
  ok(await p.$$eval('.ed-suggest-item', (b) => b.length) === 0, 'no suggestions in the picker')

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
