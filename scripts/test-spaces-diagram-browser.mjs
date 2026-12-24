// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The diagram block in the BUILT shell, in Chromium, driven by trusted input.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-diagram-browser.mjs
//
// WHAT THIS PROVES, measured (getBoundingClientRect, getComputedStyle), never
// read back from a style the code just wrote:
//   1. `/` → "Diagram" inserts a diagram after the block holding the caret,
//      with its source open and focused, and a drawing of POSITIONED nodes:
//      each node box is real, inside the svg, and none overlaps another.
//   2. Typing a new source redraws it after a pause, in the direction the
//      source says (TD: each node below the last), and the block's html is
//      the source.
//   3. A half-typed line keeps the last good drawing (dimmed) and the status
//      names the line; finishing it draws again.
//   4. ⌘Z takes the typing back through the store, and enough of them take the
//      insert back too — the page ends exactly as it started.
//   5. Leaving the block closes the source; the reading view draws only the
//      svg, with no source and no button.
//   6. Dark: the same drawing is drawn in the dark palette (computed paints
//      differ, label ink is light), so it is not black on near-black.
//   6b. A source that is no Mermaid kind (a paragraph turned into a diagram)
//      says how to start one; ⌫ in an emptied source makes it a paragraph,
//      and ⌘Z takes that back.
//   7. A hostile label is text: no <img>, no handler ran.
//   8. AN OLDER BUILD: a block of a type this build does not know, holding a
//      diagram's html, renders as its source ONE LINE PER STATEMENT (measured
//      line boxes), and re-serializes byte for byte — which is the path every
//      older build takes for `diagram` (render.ts `default:`).
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const enc = (src) => src.split('\n').map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('<br>')

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'light' })
  await ctx.route(/^https?:/, (r) => r.abort())
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc)
  ok(await page.evaluate(() => document.visibilityState === 'visible'), 'the page under test is visible (rAF and timers run)')

  const blocks = () => page.evaluate(() => {
    const id = document.querySelector('.sp-treelink.sp-here')?.getAttribute('href')?.split('/')[1]
    return window.bento.doc.pages.find((p) => p.id === id).blocks.map((b) => ({ id: b.id, type: b.type, html: b.html }))
  })
  const pristine = await blocks()

  // A drawing's geometry, measured
  const drawing = () => page.evaluate(() => {
    const el = document.querySelector('.sp-main .sp-b-diagram')
    const svg = el?.querySelector('svg.sp-dg-svg')
    const sr = svg?.getBoundingClientRect()
    const nodes = [...(el?.querySelectorAll('.sp-dg-node') ?? [])].map((n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })
    const labels = [...(el?.querySelectorAll('.sp-dg-label') ?? [])].map((n) => ({ text: n.textContent, ...n.getBoundingClientRect().toJSON() }))
    const ta = el?.querySelector('textarea.sp-dg-src')
    return {
      has: !!el, svg: sr ? { x: sr.x, y: sr.y, w: sr.width, h: sr.height } : null, nodes, labels,
      ta: ta ? ta.value : null, focused: !!ta && document.activeElement === ta,
      stale: !!el?.querySelector('.sp-dg-stale'), status: el?.querySelector('.sp-dg-status')?.textContent ?? null,
      bad: !!el?.querySelector('.sp-dg-status.sp-dg-bad'), id: el?.dataset.blockId,
    }
  })
  const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5
  const placed = (d) => !!d.svg && d.svg.w > 100 && d.nodes.length > 0 && d.nodes.every((n) => n.w > 20 && n.h > 20
    && n.x >= d.svg.x - 1 && n.y >= d.svg.y - 1 && n.x + n.w <= d.svg.x + d.svg.w + 1 && n.y + n.h <= d.svg.y + d.svg.h + 1)
    && d.nodes.every((a, i) => d.nodes.slice(i + 1).every((b) => !overlap(a, b)))

  // ——— 1. insert from the / menu ———
  const first = pristine.find((b) => b.type === 'p')
  await page.locator(`.sp-main [data-edit="${first.id}"]`).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  await page.waitForSelector('.sp-pop .sp-find')
  await page.keyboard.type('diagram')
  await page.waitForTimeout(150)
  const row = await page.evaluate(() => [...document.querySelectorAll('.sp-pop .sp-result')].filter((r) => r.getBoundingClientRect().height > 0).map((r) => r.dataset.insert))
  ok(row[0] === 'diagram', `typing "diagram" in the / menu offers the diagram first (${row.join(',')})`)
  await page.keyboard.press('Enter')
  // a build without the block draws nothing: say so and stop, rather than
  // waiting out Playwright's 30 s default for a selector that never comes
  const drew = await page.waitForSelector('.sp-main .sp-b-diagram svg.sp-dg-svg', { timeout: 5000 }).then(() => true, () => false)
  ok(drew, 'choosing it inserts a diagram block with a drawing')
  if (!drew) throw new Error(`no diagram was drawn; nothing further to measure (${checks - failures}/${checks} checks passed)`)
  await page.waitForTimeout(100)
  let d = await drawing()
  const after1 = await blocks()
  const at = after1.findIndex((b) => b.type === 'diagram')
  ok(at > 0 && after1[at - 1].id === first.id, 'the diagram goes right after the block that held the caret')
  ok(d.focused && /^flowchart LR/.test(d.ta ?? ''), `its source is open and focused, holding the starter flowchart (${JSON.stringify(d.ta?.slice(0, 30))})`)
  ok(d.nodes.length === 4 && placed(d), `four nodes, each a real box inside the svg and none overlapping (${JSON.stringify(d.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]))})`)
  ok(d.labels.some((l) => l.text === 'An idea') && d.labels.every((l) => l.width > 0), 'the labels are drawn, with width')
  const lr = d.nodes.slice().sort((a, b) => a.x - b.x)
  ok(lr[lr.length - 1].x - lr[0].x > 200, 'LR: the nodes run left to right')

  // ——— 2. type a new source ———
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.type('flowchart TD\n  X[Alpha] --> Y[Beta]\n  Y --> Z[Gamma]')
  await page.waitForTimeout(450)
  d = await drawing()
  const ys = ['Alpha', 'Beta', 'Gamma'].map((w) => d.labels.find((l) => l.text === w)?.y ?? -1)
  ok(d.nodes.length === 3 && placed(d) && ys[0] >= 0 && ys[0] < ys[1] && ys[1] < ys[2], `the new source is drawn top-down: Alpha above Beta above Gamma (${ys.map(Math.round).join(' < ')})`)
  const stored = (await blocks()).find((b) => b.type === 'diagram')
  ok(stored?.html === enc('flowchart TD\n  X[Alpha] --> Y[Beta]\n  Y --> Z[Gamma]'), 'the block\'s html IS the source (escaped lines joined by <br>)')

  // ——— 3. a half-typed line keeps the last good drawing ———
  await page.keyboard.type('\n  Z --')
  await page.waitForTimeout(450)
  d = await drawing()
  ok(d.nodes.length === 3 && d.stale && d.bad && /Line 4/.test(d.status ?? ''), `an unreadable line keeps the last drawing, dimmed, and names the line (${d.status})`)
  await page.keyboard.type('> W[Delta]')
  await page.waitForTimeout(450)
  d = await drawing()
  ok(d.nodes.length === 4 && !d.stale && !d.bad && placed(d), `finishing the line draws again (${d.nodes.length} nodes, status "${d.status}")`)

  // ——— 4. undo goes through the store ———
  const before = d.ta
  await page.keyboard.press(`${MOD}+z`)
  await page.waitForTimeout(200)
  d = await drawing()
  ok(d.has && d.ta !== null && d.ta !== before, `⌘Z takes typing back and the source stays open across the repaint (${JSON.stringify(d.ta?.slice(-12))})`)
  // the run, then the conversion into a diagram, then the Enter that made
  // the empty line it was typed on — each its own step, as for any block
  let presses = 1
  while (presses < 12 && JSON.stringify(await blocks()) !== JSON.stringify(pristine)) { await page.keyboard.press(`${MOD}+z`); await page.waitForTimeout(120); presses++ }
  ok(JSON.stringify(await blocks()) === JSON.stringify(pristine) && presses <= 4, `⌘Z, step by step, takes the insert back too: the page is exactly as it started (${presses} presses)`)
  while (!(await blocks()).some((b) => b.type === 'diagram') && presses-- > 0) { await page.keyboard.press(`${MOD}+Shift+z`); await page.waitForTimeout(120) }
  ok((await blocks()).some((b) => b.type === 'diagram'), '⌘⇧Z brings the diagram back')

  // ——— 5. closing, and the reading view ———
  // a click in the page's own margin, away from every control
  const main = await page.locator('.sp-main').boundingBox()
  await page.mouse.click(main.x + 12, main.y + main.height - 40)
  await page.waitForTimeout(150)
  d = await drawing()
  ok(d.has && d.ta === null && placed(d), 'leaving the block closes its source; the drawing stays')
  const box = await page.locator('.sp-main .sp-b-diagram .sp-dg-fig').boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(150)
  d = await drawing()
  ok(d.focused, 'clicking the drawing opens its source again')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  d = await drawing()
  ok(d.ta === null && await page.evaluate(() => document.activeElement?.classList.contains('sp-dg-body')), 'Escape closes it and leaves focus on the drawing')
  await page.getByRole('button', { name: 'Reading view' }).click()
  await page.waitForTimeout(250)
  const reading = await page.evaluate(() => {
    const el = document.querySelector('.sp-main .sp-b-diagram')
    return { svg: !!el?.querySelector('svg.sp-dg-svg'), ta: !!el?.querySelector('textarea'), button: !!el?.querySelector('[role=button]'), aria: el?.querySelector('svg')?.getAttribute('aria-label') }
  })
  ok(reading.svg && !reading.ta && !reading.button && /^Diagram: /.test(reading.aria ?? ''), `reading view draws the svg alone, named for a screen reader (${reading.aria})`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)

  // ——— 6. dark ———
  const paints = () => page.evaluate(() => {
    const n = document.querySelector('.sp-main .sp-dg-node'); const l = document.querySelector('.sp-main .sp-dg-label')
    const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 }
    return { fill: getComputedStyle(n).fill, ink: lum(getComputedStyle(l).fill), bg: lum(getComputedStyle(document.querySelector('.sp-main')).backgroundColor) }
  })
  const light = await paints()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(200)
  const dark = await paints()
  ok(light.fill !== dark.fill && light.ink < 0.4 && dark.ink > 0.7 && Math.abs(dark.ink - dark.bg) > 0.5,
    `dark redraws in the dark palette: fill ${light.fill} → ${dark.fill}, label ink ${light.ink.toFixed(2)} → ${dark.ink.toFixed(2)} on ${dark.bg.toFixed(2)}`)
  await page.emulateMedia({ colorScheme: 'light' })

  // ——— 6b. a source that is no diagram yet, and ⌫ out of an empty one ———
  {
    const fig = await page.locator('.sp-main .sp-b-diagram .sp-dg-fig').boundingBox()
    await page.mouse.click(fig.x + fig.width / 2, fig.y + fig.height / 2)
    await page.waitForTimeout(150)
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('Hello world')
    await page.waitForTimeout(450)
    const note = await page.evaluate(() => {
      const el = document.querySelector('.sp-main .sp-b-diagram')
      const n = el.querySelector('.sp-dg-note'); const src = el.querySelector('.sp-dg-source')
      const card = el.getBoundingClientRect(); const r = document.createRange(); if (n) r.selectNodeContents(n); const nr = n ? r.getBoundingClientRect() : null
      return { text: n?.textContent ?? '', inset: nr ? nr.left - card.left : -1, srcH: src ? src.getBoundingClientRect().height : -1 }
    })
    ok(/starts with a line saying what it is/.test(note.text) && !/“Hello”/.test(note.text),
      `a first word that is no Mermaid kind is not called a diagram kind; the note says how to start one (${JSON.stringify(note.text.slice(0, 50))})`)
    ok(note.srcH === 0 && note.inset >= 8, `while the source is open its read-only copy is not repeated under the note, and the note's words sit inside the card (copy ${note.srcH}px, inset ${note.inset}px)`)
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(100)
    const id = await page.evaluate(() => document.querySelector('.sp-main .sp-b-diagram').dataset.blockId)
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(250)
    const turned = await page.evaluate((id) => {
      const b = window.bento.doc.pages.flatMap((p) => p.blocks).find((x) => x.id === id)
      return { type: b?.type, html: b?.html, caret: document.activeElement?.closest?.('[data-edit]')?.getAttribute('data-edit') ?? null }
    }, id)
    ok(turned.type === 'p' && turned.html === '' && turned.caret === id, `⌫ in an emptied source turns the block into an empty paragraph with the caret in it (${JSON.stringify(turned)})`)
    await page.keyboard.press(`${MOD}+z`)
    await page.waitForTimeout(250)
    const back = await page.evaluate((id) => window.bento.doc.pages.flatMap((p) => p.blocks).find((x) => x.id === id)?.type, id)
    ok(back === 'diagram', `…and one ⌘Z makes it a diagram again (${back})`)
  }

  // ——— 7 + 8. hostile labels, and what an older build shows ———
  const SRC = 'flowchart TD\n  A["<img src=x onerror=window.__pwned=1>"] --> B["</svg><script>window.__pwned=2</script>"]\n  B --> C'
  const FUTURE = 'graph TD\n  A[One] --> B[Two]\n  B --> C[<b>Three</b> & more]'
  const older = await page.evaluate(({ html, future }) => {
    const d = window.bento.doc
    const p = d.pages.find((x) => x.blocks.some((b) => b.type === 'diagram'))
    p.blocks.push({ id: 'dg-hostile', type: 'diagram', html }, { id: 'dg-future', type: 'diagram-from-a-newer-build', html: future, kept: { x: 1 } })
    window.bento.loadDoc(JSON.stringify(d))
    return true
  }, { html: enc(SRC), future: enc(FUTURE) })
  await page.waitForTimeout(300)
  const hostile = await page.evaluate(() => {
    const el = document.querySelector('[data-block-id="dg-hostile"]')
    return { imgs: el.querySelectorAll('img, script, foreignObject').length, pwned: window.__pwned ?? null, texts: [...el.querySelectorAll('tspan')].map((t) => t.textContent).join(' ') }
  })
  ok(older && hostile.imgs === 0 && hostile.pwned === null && hostile.texts.includes('<img src=x'), `a hostile label is text: no element made, nothing ran (${hostile.texts.slice(0, 60)})`)
  const fut = await page.evaluate(() => {
    const host = document.querySelector('[data-block-id="dg-future"] .sp-text')
    const r = document.createRange(); r.selectNodeContents(host)
    const tops = new Set([...r.getClientRects()].map((x) => Math.round(x.top)))
    const lh = parseFloat(getComputedStyle(host).lineHeight) || 20
    return { lines: tops.size, h: host.getBoundingClientRect().height, lh, text: host.innerText, tags: host.querySelectorAll(':not(br)').length }
  })
  ok(fut.lines === 3 && fut.text === FUTURE.replace(/\n\s+/g, '\n') && fut.tags === 0,
    `a build that does not know the type shows the source one statement to a line, as text (${fut.lines} line boxes; ${JSON.stringify(fut.text.slice(0, 40))})`)
  const saved = await page.evaluate(() => {
    const m = /<script type="application\/bento\+json" id="bento-doc">([\s\S]*?)<\/script>/.exec(window.bento.serialize())
    return JSON.parse(m[1]).pages.flatMap((p) => p.blocks).find((b) => b.id === 'dg-future')
  })
  ok(saved && saved.html === enc(FUTURE) && saved.type === 'diagram-from-a-newer-build' && saved.kept?.x === 1, 'and saves it back byte for byte, unknown type and field included')

  ok(errors.length === 0, `no runtime errors (${errors.join(' | ')})`)
  await ctx.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
