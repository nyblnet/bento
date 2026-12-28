// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Slides from an outline or Markdown, in the packaged editor.
//
//   npm run build:single --prefix slides && node scripts/test-slides-outline-browser.mjs
//
// The user flow end to end, on dist-single:
//   1. ⌘K → "Slides from outline…" opens the dialog, focus in its field.
//   2. Apply a Markdown deck: the slides land after the current slide's
//      STATES (a parent is never parted from them), the first new one is
//      current, and nothing overflows — by validate()'s text-overflow rule
//      AND by the rendered geometry of every new text box on the canvas
//      (getBoundingClientRect of the text against its box, not a style read).
//      The 30-bullet slide was split onto a continuation with the same title.
//      On the starter deck's theme, an outline slide RENDERS with the deck's
//      ground, ink and face (computed style on the canvas), not white.
//   3. One ⌘Z removes every added slide (the deck's ids exactly as before);
//      ⇧⌘Z puts them back.
//   4. Pasting an outline after clicking in the SLIDE LIST adds slides; the
//      same paste after clicking the canvas adds one text box and no slides.
//   5. Text with no slides in it: the button says so, the dialog stays open,
//      the deck is unchanged.
//   6. ⌘/Ctrl+Enter applies from the field; the File menu has the row.
//   7. A long paste stays fast and fitted: 400 bullets under one heading
//      land within a time bound (the split's measuring was cubic: 10 s for
//      this, 93 s for 800), with no text-overflow; a title too long even at
//      its floor is cut with … (no overflow, its text in the notes); a single
//      line too long for an empty slide is reported in the toast.
//   9. Rich blocks: a ```js fence becomes a Code element beside its text, a
//      $$ formula a maths text box (MathML inside its box), a pipe table a
//      Table (alignment kept, rows inside the box, no validate() overflow),
//      an embedded picture an Image interned into doc.assets that decodes,
//      a linked picture nothing but a notes line and a toast — and no request
//      ever leaves for it; a 30-line wide fence shrinks onto two slides, every
//      code block fitting its box on BOTH axes (scrollWidth and the rendered
//      rects). One ⌘Z removes the slides (the picture's bytes stay parked in
//      doc.assets, unreferenced: undo never drops a picture's bytes);
//      ⇧⌘Z brings them back and the picture renders again.
//   8. A read-only (reader) copy: no command, no File menu row, and a paste
//      into its slide list adds nothing. (Runs last: it opens another page.)
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHELL = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

const DECK = [
  '# Quarterly review',
  'Where we are, and what is next',
  '',
  '## Short',
  '- One',
  '- Two',
  '- Three',
  'Notes: keep this one brief',
  '',
  '## Long',
  ...Array.from({ length: 30 }, (_, i) => `- Bullet ${i + 1}: a line with enough words to wrap a little`),
].join('\n')

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  // every request the page makes, aborted or not: a linked picture must never be fetched
  const requests = []
  ctx.on('request', (r) => requests.push(r.url()))
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale'))
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'precondition: the tab is visible')
  await p.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    const s = (id, extra = {}) => ({ id, background: '#ffffff', transition: 'fade', notes: '', elements: [], ...extra })
    d.slides = [s('a'), s('b'), s('b1', { stateOf: 'b' }), s('c')]
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(400)
  const ids = () => p.evaluate(() => window.bento.doc.slides.map((s) => s.id))
  const before = await ids()
  const thumb = async (i) => {
    const b = await p.locator(`.ed-sidebar .ed-thumb[data-index="${i}"]`).boundingBox()
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await p.waitForTimeout(250)
  }
  const current = () => p.evaluate(() => {
    const cur = document.querySelector('.ed-sidebar .ed-thumb.active, .ed-sidebar .ed-thumb[aria-current="true"]')
    return cur ? Number(cur.dataset.index) : -1
  })

  console.log('1. the command opens the dialog\n')
  await thumb(1) // b, the parent of state b1
  await p.keyboard.press(`${MOD}+k`)
  await p.waitForSelector('.ed-cmdk')
  await p.keyboard.type('Slides from outline')
  await p.waitForTimeout(100)
  const found = await p.$eval('.ed-cmdk-list li[aria-selected="true"]', (li) => li.dataset.cmd).catch(() => null)
  ok(found === 'slides-from-outline', `⌘K finds "Slides from outline…" (${found})`)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.bkd-card .ed-outline-text', { timeout: 3000 })
  ok(await p.evaluate(() => document.activeElement?.classList.contains('ed-outline-text')), 'the dialog opens with its field focused')
  ok(await p.evaluate(() => document.querySelector('.bkd-card')?.getAttribute('role') === 'dialog' && !!document.querySelector('.bkd-title')?.textContent), 'it is a labelled modal dialog')
  const taBox = await p.locator('.ed-outline-text').boundingBox()
  ok(taBox && taBox.width >= 400 && taBox.height >= 200, `the field is roomy enough to paste into (${Math.round(taBox?.width)}×${Math.round(taBox?.height)})`)

  console.log('\n2. apply a Markdown deck\n')
  await p.fill('.ed-outline-text', DECK)
  await p.click('.bkd-actions .ed-btn-primary')
  await p.waitForFunction(() => !document.querySelector('.bkd-card'), null, { timeout: 5000 })
  await p.waitForTimeout(300)
  const after = await ids()
  const added = after.filter((id) => !before.includes(id))
  ok(added.length >= 4, `the outline added its slides, the long one split (${added.length} slides)`)
  ok(after.slice(0, 3).join() === 'a,b,b1' && after.slice(3, 3 + added.length).every((id) => added.includes(id)) && after.at(-1) === 'c',
    `they land after the current slide's state (${after.join(' ')})`)
  ok(await current() === 3 && (await p.evaluate(() => window.bento.doc.slides[3].elements.some((e) => e.id === 'lt-title'))), 'the first new slide (the title slide) is current')
  const newSlides = await p.evaluate((added) => window.bento.doc.slides.filter((s) => added.includes(s.id)), added)
  const titles = newSlides.map((s) => s.elements.find((e) => /title$/.test(e.id))?.html)
  ok(titles.filter((t) => t === 'Long').length >= 2, `the long slide continues on a slide with the same title (${titles.join(' | ')})`)
  ok(newSlides[1].notes === 'keep this one brief' && !JSON.stringify(newSlides[1].elements).includes('keep this'), 'Notes: went to the speaker notes')
  const report = await p.evaluate((added) => window.bento.validate().findings.filter((f) => added.includes(f.slide)), added)
  ok(!report.some((f) => f.code === 'text-overflow'), `validate(): no text overflows on the new slides (${report.map((f) => f.code).join(' ') || 'none'})`)
  ok(!report.some((f) => f.code === 'duplicate-id' || f.code === 'morph-key-collision'), 'validate(): no duplicate id or morph-key collision')
  // real geometry: every new text box's rendered text fits inside its box
  const geo = []
  for (let i = 0; i < added.length; i++) {
    await thumb(3 + i)
    geo.push(...await p.evaluate(() => [...document.querySelectorAll('.ed-stage-scale [data-el-id]')].flatMap((el) => {
      const inner = el.querySelector('.bento-text-inner')
      if (!inner || !inner.textContent.trim()) return []
      const box = el.getBoundingClientRect(), txt = inner.getBoundingClientRect()
      return [{ id: el.dataset.elId, over: Math.round(txt.height - box.height), h: Math.round(box.height) }]
    })))
  }
  const worst = geo.reduce((m, g) => Math.max(m, g.over), -Infinity)
  ok(geo.length >= added.length && geo.every((g) => g.over <= 1), `rendered: every new text box holds its text (${geo.length} boxes, worst ${worst}px)`)
  // the deck's theme (the starter's: paper ground, navy ink, Instrument Sans),
  // as RENDERED on the canvas — not the built-in layouts' white / #1E2A3A /
  // system face
  await thumb(4)
  const look = await p.evaluate(() => {
    const d = window.bento.doc
    const rgb = (hex) => { const n = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return `rgb(${n.join(', ')})` }
    const surf = document.querySelector('.ed-stage-scale .bento-slide')
    const title = document.querySelector('.ed-stage-scale [data-el-id="ltc-title"] .bento-text-inner')
    const cs = title && getComputedStyle(title)
    return { want: { bg: rgb(d.theme.background), ink: rgb(d.theme.color), font: d.theme.fontFamily.split(',')[0].replace(/['"]/g, '').trim() },
      bg: surf && getComputedStyle(surf).backgroundColor, ink: cs?.color, font: cs?.fontFamily ?? '' }
  })
  ok(look.want.font === 'Instrument Sans' && look.want.bg !== 'rgb(255, 255, 255)', `precondition: the starter deck's theme (${JSON.stringify(look.want)})`)
  ok(look.bg === look.want.bg, `rendered: an outline slide's ground is the deck's (${look.bg}, want ${look.want.bg})`)
  ok(look.ink === look.want.ink, `rendered: its title is the deck's ink (${look.ink}, want ${look.want.ink})`)
  ok(look.font.replace(/['"]/g, '').startsWith(look.want.font), `rendered: in the deck's face (${look.font.slice(0, 40)})`)

  console.log('\n3. one undo step\n')
  await p.evaluate(() => document.activeElement?.blur())
  await p.locator('.ed-stage-scale').click({ position: { x: 5, y: 5 } })
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(300)
  ok((await ids()).join() === before.join(), `one ⌘Z removes every added slide (${(await ids()).join(' ')})`)
  await p.keyboard.press(`${MOD}+Shift+z`)
  await p.waitForTimeout(300)
  ok((await ids()).join() === after.join(), 'and ⇧⌘Z puts them all back')
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(300)

  console.log('\n4. paste: slide list vs canvas\n')
  const paste = (text) => p.evaluate((text) => {
    const dt = new DataTransfer(); dt.setData('text/plain', text)
    document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  }, text).then(() => p.waitForTimeout(500))
  const OUTLINE = '## Pasted one\n- x\n## Pasted two\n- y'
  await thumb(0)
  const n0 = (await ids()).length
  await paste(OUTLINE)
  ok((await ids()).length === n0 + 2, `an outline pasted into the slide list adds its 2 slides (${n0} → ${(await ids()).length})`)
  ok((await ids())[1] !== 'b' && await current() === 1, 'right after the current slide, and the first is current')
  await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
  ok((await ids()).length === n0, 'one ⌘Z takes the pasted slides back')
  await thumb(0)
  await p.locator('.ed-stage-scale').click({ position: { x: 5, y: 5 } })
  await p.waitForTimeout(150)
  const els0 = await p.evaluate(() => window.bento.doc.slides[0].elements.length)
  await paste(OUTLINE)
  ok((await ids()).length === n0, 'the same paste with the canvas focused adds no slides')
  ok(await p.evaluate(() => window.bento.doc.slides[0].elements.length) === els0 + 1, 'it adds one text box, as before')
  await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)

  console.log('\n5. no slides in the text\n')
  const n1 = (await ids()).length
  await p.keyboard.press(`${MOD}+k`); await p.waitForSelector('.ed-cmdk')
  await p.keyboard.type('Slides from outline'); await p.keyboard.press('Enter')
  await p.waitForSelector('.ed-outline-text')
  await p.fill('.ed-outline-text', '   ')
  const label0 = await p.textContent('.bkd-actions .ed-btn-primary')
  await p.click('.bkd-actions .ed-btn-primary')
  await p.waitForTimeout(200)
  const label1 = await p.textContent('.bkd-actions .ed-btn-primary')
  ok(label1 !== label0 && /slides/i.test(label1), `the button says no slides were found ("${label1}")`)
  ok(!!(await p.$('.bkd-card')) && (await ids()).length === n1, 'the dialog stays open and the deck is unchanged')

  console.log('\n6. ⌘/Ctrl+Enter, Escape, the File menu\n')
  await p.fill('.ed-outline-text', '## Keyboard\n- applied')
  await p.focus('.ed-outline-text')
  await p.keyboard.press(`${MOD}+Enter`)
  await p.waitForFunction(() => !document.querySelector('.bkd-card'), null, { timeout: 5000 })
  ok((await ids()).length === n1 + 1, '⌘/Ctrl+Enter applies from the field')
  await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
  await p.locator('.ed-logo').click()
  ok(await p.locator('.ed-file-menu [data-cmd="slides-from-outline"]').count() === 1, 'the File menu has the row')
  await p.locator('.ed-file-menu [data-cmd="slides-from-outline"]').click()
  await p.waitForSelector('.ed-outline-text')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(150)
  ok(!(await p.$('.bkd-card')) && (await ids()).length === n1, 'Escape closes it, nothing added')

  console.log('\n7. a long paste\n')
  const pasteTimed = async (text) => {
    await thumb(0)
    const n = (await ids()).length
    const t0 = Date.now()
    await p.evaluate((text) => {
      const dt = new DataTransfer(); dt.setData('text/plain', text)
      document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
    }, text)
    await p.waitForFunction((n) => window.bento.doc.slides.length > n, n, { timeout: 60000 })
    const ms = Date.now() - t0
    await p.waitForTimeout(200)
    const now = await ids()
    const added = now.slice(1, 1 + now.length - n)
    const toast = await p.evaluate(() => [...document.querySelectorAll('.ed-toast')].map((x) => x.textContent).join(' | '))
    const overflow = await p.evaluate((added) => window.bento.validate().findings.filter((f) => added.includes(f.slide) && f.code === 'text-overflow').length, added)
    return { ms, added, toast, overflow }
  }
  const big = await pasteTimed('## Huge\n' + Array.from({ length: 400 }, (_, i) => `- item ${i} with some words`).join('\n'))
  ok(big.ms < 4000, `400 bullets under one heading are fitted in ${big.ms} ms (bound 4000; it was ~10 s)`)
  ok(big.added.length >= 10 && big.overflow === 0 && !/too long/.test(big.toast), `${big.added.length} slides, none overflowing, no warning ("${big.toast}")`)
  await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
  const titleText = 'Supercalifragilisticexpialidocious '.repeat(12).trim()
  const lt = await pasteTimed('## ' + titleText + '\n- ' + 'word '.repeat(60))
  const ltSlide = await p.evaluate((id) => window.bento.doc.slides.find((s) => s.id === id), lt.added[0])
  const ltTitle = ltSlide.elements.find((e) => e.id === 'ltc-title')?.html ?? ''
  ok(lt.overflow === 0 && ltTitle.endsWith('…') && ltSlide.notes.includes(titleText), `a title too long at its floor is cut with …, nothing overflows, its text is in the notes (${lt.overflow} overflowing)`)
  await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)
  const one = await pasteTimed('## One line\n' + 'word '.repeat(1500))
  ok(/too long/.test(one.toast), `a line too long for an empty slide is reported ("${one.toast}")`)
  await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)

  console.log('\n9. rich blocks: code, maths, tables, pictures\n')
  {
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg=='
    const CODE = 'function double(x) {\n  return x * 2\n}'
    const WIDE = Array.from({ length: 30 }, (_, i) => `v${String(i).padStart(2, '0')} = "${'abcdefghij'.repeat(8)}"`)
    const RICH = [
      '## Code', 'Short intro', '```js', CODE, '```',
      '## Formula', '$$', 'x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}', '$$',
      '## Table', '| Item | Price | Note |', '|:--|--:|:-:|', '| Apples | 1.20 | fresh |', '| Pears | 2.00 | ripe |',
      '## Picture', `![A red square](data:image/png;base64,${PNG})`, '- caption',
      '## Linked', '![Logo](https://example.com/logo.png)', '- text',
      '## Wide', '```py', ...WIDE, '```',
    ].join('\n')
    await thumb(0)
    const ids0 = await ids()
    const assets0 = await p.evaluate(() => Object.keys(window.bento.doc.assets ?? {}).sort().join())
    await p.keyboard.press(`${MOD}+k`); await p.waitForSelector('.ed-cmdk')
    await p.keyboard.type('Slides from outline'); await p.waitForTimeout(100); await p.keyboard.press('Enter')
    await p.waitForSelector('.ed-outline-text')
    await p.fill('.ed-outline-text', RICH)
    await p.focus('.ed-outline-text')
    await p.keyboard.press(`${MOD}+Enter`)
    await p.waitForFunction(() => !document.querySelector('.bkd-card'), null, { timeout: 10000 })
    await p.waitForTimeout(300)
    const toast = await p.evaluate(() => [...document.querySelectorAll('.ed-toast')].map((x) => x.textContent).join(' | '))
    const ids1 = await ids()
    const added = ids1.filter((id) => !ids0.includes(id))
    const slides = await p.evaluate((added) => window.bento.doc.slides.filter((s) => added.includes(s.id)), added)
    const titleOf = (s) => s.elements.find((e) => e.id === 'ltc-title')?.html
    const by = (t) => slides.filter((s) => titleOf(s) === t)
    const el = (s, id) => s?.elements.find((e) => e.id === id)
    ok(slides.map(titleOf).join(',') === 'Code,Formula,Table,Picture,Linked,Wide,Wide', `the six outline slides, Wide in two parts (${slides.map(titleOf).join(',')})`)
    // visit a slide on the canvas and read the rendered geometry of its elements
    const visit = async (id) => {
      const i = (await ids()).indexOf(id)
      await p.locator(`.ed-sidebar .ed-thumb[data-index="${i}"]`).scrollIntoViewIfNeeded()
      await thumb(i)
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      return p.evaluate(() => {
        const out = {}
        for (const n of document.querySelectorAll('.ed-stage-scale [data-el-id]')) {
          const r = n.getBoundingClientRect()
          const pre = n.querySelector('pre.bento-code'), math = n.querySelector('math'), table = n.querySelector('.bento-table'), img = n.querySelector('img')
          const rect = (x) => { const b = x.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height } }
          out[n.dataset.elId] = {
            box: rect(n),
            scale: r.width / n.offsetWidth,
            ...(pre ? { pre: rect(pre), preScrollW: pre.scrollWidth, preClientW: n.offsetWidth } : {}),
            ...(math ? { math: rect(math) } : {}),
            ...(table ? { table: rect(table) } : {}),
            ...(img ? { img: rect(img), natural: img.naturalWidth, imgSrc: img.src.slice(0, 30) } : {}),
          }
        }
        return out
      })
    }
    const codeFits = (g) => !!g?.pre && g.preScrollW <= g.preClientW + 1 && g.pre.h <= g.box.h + 1
    // R1
    const sCode = by('Code')[0]
    const g1 = await visit(sCode.id)
    ok(el(sCode, 'ol-code')?.type === 'code' && el(sCode, 'ol-code').grammarName === 'js' && el(sCode, 'ol-code').content === CODE, 'R1 the Code slide has ol-code, language js, the exact code')
    ok(!!g1['ltc-body'] && !!g1['ol-code'] && g1['ltc-body'].box.r <= g1['ol-code'].box.l, `R1 rendered in two columns: text right edge ${Math.round(g1['ltc-body']?.box.r)} ≤ code left ${Math.round(g1['ol-code']?.box.l)}`)
    ok(codeFits(g1['ol-code']), `R2 the code fits its box: scrollWidth ${g1['ol-code']?.preScrollW} ≤ ${g1['ol-code']?.preClientW}, height ${Math.round(g1['ol-code']?.pre?.h)} ≤ ${Math.round(g1['ol-code']?.box.h)}`)
    // R3
    const sF = by('Formula')[0]
    const g3 = await visit(sF.id)
    const m = g3['ol-math']
    ok(el(sF, 'ol-math')?.type === 'text' && /^\$\$.*\$\$$/.test(el(sF, 'ol-math').html) && !el(sF, 'ltc-body'), 'R3 the Formula slide has ol-math ($$…$$) and no empty ltc-body')
    ok(!!m?.math && m.math.l >= m.box.l - 1 && m.math.r <= m.box.r + 1 && m.math.t >= m.box.t - 1 && m.math.b <= m.box.b + 1,
      `R3 the formula renders as MathML inside its box (${m?.math ? Math.round(m.math.w) + '×' + Math.round(m.math.h) : 'no <math>'})`)
    // R4
    const sT = by('Table')[0]
    const g4 = await visit(sT.id)
    const tbl = el(sT, 'ol-table')
    ok(tbl?.type === 'table' && tbl.columns.length === 3 && tbl.rows.length === 3 && tbl.rows.every((r) => r.cells[1].align === 'right'), 'R4 ol-table: 3 columns, 3 rows, the Price column right-aligned')
    ok(!!g4['ol-table']?.table && g4['ol-table'].table.h <= g4['ol-table'].box.h + 1, `R4 the rendered table fits its box (${Math.round(g4['ol-table']?.table?.h)} ≤ ${Math.round(g4['ol-table']?.box.h)})`)
    const findings = await p.evaluate((added) => window.bento.validate().findings.filter((f) => added.includes(f.slide)), added)
    ok(!findings.some((f) => ['table-overflow', 'text-overflow', 'duplicate-id', 'morph-key-collision'].includes(f.code)), `validate(): no overflow, duplicate id or morph-key collision on the new slides (${findings.map((f) => f.code).join(' ') || 'none'})`)
    // R5
    const sP = by('Picture')[0]
    const img = el(sP, 'ol-image')
    const key = img?.src?.startsWith('asset:') ? img.src.slice(6) : null
    const stored = await p.evaluate((key) => (window.bento.doc.assets ?? {})[key]?.slice(0, 22) ?? null, key)
    ok(!!key && stored === 'data:image/png;base64,' && img.alt === 'A red square', `R5 ol-image: src asset:<key>, the bytes in doc.assets, alt kept (${img?.src?.slice(0, 20)})`)
    await visit(sP.id)
    await p.evaluate(() => document.querySelector('.ed-stage-scale [data-el-id="ol-image"] img')?.decode?.().catch(() => {}))
    const g5 = await visit(sP.id)
    ok(g5['ol-image']?.natural > 0 && g5['ol-image'].box.l < g5['ltc-body'].box.l, `R5 the picture renders (naturalWidth ${g5['ol-image']?.natural}), left of the text`)
    // R6
    const sL = by('Linked')[0]
    const everySrc = JSON.stringify(await p.evaluate(() => window.bento.doc.slides.flatMap((s) => s.elements.map((e) => e.src ?? ''))))
    ok(!everySrc.includes('example.com') && sL.notes.includes('Logo <https://example.com/logo.png>'), 'R6 a linked picture makes no element; its link is in the notes')
    ok(/speaker notes/i.test(toast), `R6 the toast says where the link went ("${toast}")`)
    ok(requests.filter((u) => u.includes('example.com')).length === 0, `R6 nothing was requested from example.com (${requests.filter((u) => u.includes('example.com')).length})`)
    // R7
    const wides = by('Wide')
    const gw = []
    for (const s of wides) gw.push((await visit(s.id))['ol-code'])
    ok(wides.length === 2 && wides.every((s) => el(s, 'ol-code')?.grammarName === 'py'), 'R7 30 lines → two Wide slides, each with ol-code')
    ok(el(wides[0], 'ol-code')?.fontSize < el(sCode, 'ol-code')?.fontSize, `R7 the wide code shrank (${el(wides[0], 'ol-code')?.fontSize} < ${el(sCode, 'ol-code')?.fontSize})`)
    ok(gw.every(codeFits), `R2/R7 every new code block fits its box on both axes (${gw.map((g) => g?.preScrollW + '/' + g?.preClientW).join(' ')})`)
    // R8
    await p.evaluate(() => document.activeElement?.blur())
    await p.locator('.ed-stage-scale').click({ position: { x: 5, y: 5 } })
    await p.keyboard.press(`${MOD}+z`)
    await p.waitForTimeout(300)
    const assetsUndone = await p.evaluate(() => Object.keys(window.bento.doc.assets ?? {}).sort().join())
    const refs = await p.evaluate((key) => JSON.stringify(window.bento.doc.slides).includes('asset:' + key), key)
    // undodelta.ts never drops a picture's bytes on undo (another step, or a
    // collaborator, may point at them): the interned picture stays parked,
    // unreferenced, and the store is otherwise exactly as before
    ok((await ids()).join() === ids0.join() && !refs && assetsUndone === [...assets0.split(',').filter(Boolean), key].sort().join(),
      `R8 one ⌘Z removes every added slide; nothing refers to the picture, whose bytes stay parked as undo keeps every picture (${(await ids()).length} slides)`)
    await p.keyboard.press(`${MOD}+Shift+z`)
    await p.waitForTimeout(300)
    const back = await p.evaluate((key) => !!(window.bento.doc.assets ?? {})[key], key)
    ok((await ids()).join() === ids1.join() && back, 'R8 ⇧⌘Z puts back the slides and the picture')
    await p.evaluate(() => document.querySelector('.ed-stage-scale [data-el-id="ol-image"] img')?.decode?.().catch(() => {}))
    const g8 = await visit(sP.id)
    ok(g8['ol-image']?.natural > 0, `R8 the picture renders again after redo (naturalWidth ${g8['ol-image']?.natural})`)
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(300)

    // R9: a malformed embedded picture (a truncated copy of a Markdown file)
    // must never reach doc.assets — the blob offload pass decodes EVERY asset
    // after every edit and would throw from then on — and is said, not silent
    const errs9 = errors.length
    const assets9 = await p.evaluate(() => Object.keys(window.bento.doc.assets ?? {}).sort().join())
    const ids9 = await ids()
    await p.keyboard.press(`${MOD}+k`); await p.waitForSelector('.ed-cmdk')
    await p.keyboard.type('Slides from outline'); await p.waitForTimeout(100); await p.keyboard.press('Enter')
    await p.waitForSelector('.ed-outline-text')
    await p.fill('.ed-outline-text', '## Bad picture\n![bad](data:image/png;base64,abcde)\n- still here')
    await p.focus('.ed-outline-text')
    await p.keyboard.press(`${MOD}+Enter`)
    await p.waitForFunction(() => !document.querySelector('.bkd-card'), null, { timeout: 10000 })
    await p.waitForTimeout(300)
    const toast9 = await p.evaluate(() => [...document.querySelectorAll('.ed-toast')].map((x) => x.textContent).join(' | '))
    const added9 = (await ids()).filter((id) => !ids9.includes(id))
    const assetsAfter9 = await p.evaluate(() => Object.keys(window.bento.doc.assets ?? {}).sort().join())
    ok(added9.length === 1 && assetsAfter9 === assets9, `R9 a malformed picture adds its slide but nothing to doc.assets (${added9.length} slide)`)
    ok(/left out/i.test(toast9), `R9 the toast says a picture was left out ("${toast9}")`)
    // edit the deck twice more (each commit runs the offload pass)
    await p.evaluate(() => document.activeElement?.blur())
    await p.locator('.ed-stage-scale').click({ position: { x: 5, y: 5 } })
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(400)
    await p.keyboard.press(`${MOD}+Shift+z`); await p.waitForTimeout(400)
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(400)
    ok(errors.length === errs9 && (await ids()).join() === ids9.join(),
      `R9 no page errors from editing after a malformed picture was pasted${errors.length > errs9 ? ': ' + errors.slice(errs9).join(' | ') : ''}`)
  }

  console.log('\n8. a read-only deck\n')
  const doc = await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.collab = { role: 'reader', on: false }; return d })
  const shell = readFileSync(SHELL, 'utf8')
  const open = '<script type="application/bento+json" id="bento-doc">'
  const at = shell.indexOf(open) + open.length
  const file = join(mkdtempSync(join(tmpdir(), 'bento-outline-')), 'reader.bento.html')
  writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
  const r = await ctx.newPage()
  r.on('pageerror', (e) => errors.push(e.message))
  await r.goto('file://' + file)
  await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
  ok(await r.evaluate(() => document.body.classList.contains('ed-reader')), 'precondition: the reader copy is read-only')
  await r.evaluate(() => document.activeElement?.blur())
  await r.keyboard.press(`${MOD}+k`); await r.waitForTimeout(150)
  const offered = await r.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
  ok(offered.length > 0 && !offered.includes('slides-from-outline'), 'the palette does not offer it')
  await r.keyboard.press('Escape')
  await r.locator('.ed-logo').click()
  ok(await r.locator('.ed-file-menu [data-cmd="about"]').count() === 1 && await r.locator('.ed-file-menu [data-cmd="slides-from-outline"]').count() === 0, 'the File menu has no row for it')
  await r.keyboard.press('Escape')
  const rn = await r.evaluate(() => window.bento.doc.slides.length)
  const rb = await r.locator('.ed-sidebar .ed-thumb[data-index="0"]').boundingBox()
  await r.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2); await r.waitForTimeout(250)
  await r.evaluate((text) => {
    const dt = new DataTransfer(); dt.setData('text/plain', text)
    document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  }, OUTLINE)
  await r.waitForTimeout(500)
  ok(await r.evaluate(() => window.bento.doc.slides.length) === rn, 'a paste into its slide list adds no slides')
  await r.close()

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} catch (e) {
  ok(false, `the flow ran to its end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
