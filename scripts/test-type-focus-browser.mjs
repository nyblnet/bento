// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The writing mode — focus, typewriter scrolling, the word chip — in the
// packaged editor, measured by what reaches the screen.
//
//   npm run build:single --prefix type && node scripts/test-type-focus-browser.mjs
//
// WHY A BROWSER. Every claim here is about rendering: a dimmed paragraph is
// one whose PIXELS are lighter, a centred caret is one whose line box sits in
// the middle of the scroller. Reading back a class or a style this code set
// would pass whether or not anything moved (CLAUDE.md, testing gotcha), so the
// rows sample a screenshot's pixels and range geometry instead.
//
// WHAT IT PROVES
//   - ⌘⇧D dims every block but the caret's, in real pixels, and the lit block
//     follows the caret through a re-render (Enter makes a new block).
//   - Sentence focus lights the caret's sentence and fades the rest of the
//     same paragraph, again in pixels.
//   - Typewriter scrolling keeps the caret line within ±40px of the
//     scroller's middle after 40 typed lines, and does not move for a caret
//     step that stays on the same line.
//   - The chip counts words by the document's own rule, counts a selection,
//     and takes a goal through its popover (the bar fills).
//   - IME composition under focus mode commits its text.
//   - None of it is document state: serialize() is byte-identical before and
//     after, print HTML carries no focus class, and the preference comes back
//     from this browser after a reload.
//   - prefers-reduced-motion turns the fade off.
//
// Mutation (run, judged by exit code): drop the registry import of focus.ts
// → every row goes red; make paintFocus key the rule by a stale id → the
// "follows the caret" row goes red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

async function open(ctx) {
  const p = await ctx.newPage()
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelectorAll('#paper [data-kind=para]').length >= 2)
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (a hidden tab throttles frames)')
  return p
}

/** Darkest pixel (0–255 luminance) inside a viewport rect, from a real screenshot. */
async function darkest(p, r) {
  const clip = { x: Math.max(0, r.x), y: Math.max(0, r.y), width: Math.max(1, r.width), height: Math.max(1, r.height) }
  const png = await p.screenshot({ clip })
  return p.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth; c.height = img.naturalHeight
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let min = 255
    for (let i = 0; i < d.length; i += 4) min = Math.min(min, 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])
    return Math.round(min)
  }, png.toString('base64'))
}

const blockRect = (p, i) => p.evaluate((i) => {
  const r = document.querySelectorAll('#paper [data-kind=para]')[i].getBoundingClientRect()
  return { x: r.x, y: r.y, width: Math.min(r.width, 500), height: Math.min(r.height, 60) }
}, i)

const clickBlock = async (p, i) => {
  const r = await blockRect(p, i)
  await p.mouse.click(r.x + 6, r.y + 8)
  await p.waitForTimeout(50)
}

const menuRows = (p) => p.evaluate(() => [...document.querySelectorAll('#moreMenu button span')].map((s) => s.textContent))

try {
  // ───────────────────────────────────────────── focus, paragraph granularity
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p = await open(ctx)

    await p.click('#more')
    const rows = await menuRows(p)
    ok(['Focus on the current paragraph', 'Typewriter scrolling', 'Set word goal…'].every((r) => rows.includes(r)),
      `the ⋯ menu offers focus, typewriter and a word goal (${rows.filter((r) => /ocus|ypew|goal/.test(r)).join(' | ')})`)
    await p.keyboard.press('Escape')
    await p.mouse.click(5, 300)

    await clickBlock(p, 1)
    const lit0 = await darkest(p, await blockRect(p, 0))
    const lit1 = await darkest(p, await blockRect(p, 1))
    await p.keyboard.press(`${MOD}+Shift+D`)
    await p.waitForTimeout(450)
    const dim0 = await darkest(p, await blockRect(p, 0))
    const cur1 = await darkest(p, await blockRect(p, 1))
    ok(lit0 < 90 && dim0 > 150, `⌘⇧D fades the paragraph the caret is not in: its darkest ink went ${lit0} → ${dim0}`)
    ok(Math.abs(cur1 - lit1) < 20, `…and leaves the caret's paragraph at full ink (${lit1} → ${cur1})`)
    const op = await p.evaluate(() => [...document.querySelectorAll('#paper [data-kind=para]')].slice(0, 3).map((e) => +getComputedStyle(e).opacity))
    ok(op[0] < 0.5 && op[1] === 1 && op[2] < 0.5, `computed opacity agrees: ${op.join(', ')}`)

    // the editor re-renders on Enter: the lit block must follow the caret
    await p.evaluate(() => {   // the end of the paragraph (End is the end of the LINE)
      const b = document.querySelectorAll('#paper [data-kind=para]')[1]
      const r = document.createRange(); r.selectNodeContents(b); r.collapse(false)
      getSelection().removeAllRanges(); getSelection().addRange(r)
    })
    await p.keyboard.press('Enter')
    await p.keyboard.type('A fresh line.')
    await p.waitForTimeout(450)
    const after = await p.evaluate(() => {
      const sel = getSelection(), b = sel.anchorNode.parentElement.closest('[data-id]')
      const all = [...document.querySelectorAll('#paper [data-kind=para]')]
      const i = all.indexOf(b)
      return { cur: +getComputedStyle(b).opacity, prev: +getComputedStyle(all[i - 1]).opacity, text: b.textContent }
    })
    ok(after.text === 'A fresh line.' && after.cur === 1 && after.prev < 0.5,
      `the lit block follows the caret into a block the editor just made (new ${after.cur}, previous ${after.prev}, text ${JSON.stringify(after.text)})`)

    // IME composition under focus mode commits its text
    const cdp = await ctx.newCDPSession(p)
    await cdp.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 })
    await cdp.send('Input.imeSetComposition', { text: 'にほんご', selectionStart: 4, selectionEnd: 4 })
    await cdp.send('Input.insertText', { text: '日本語' })
    await p.waitForTimeout(300)
    const composed = await p.evaluate(() => window.bento.doc.body.some((b) => b.text === 'A fresh line.日本語'))
    ok(composed, `IME composition in a focused paragraph commits into the model (${await p.evaluate(() => JSON.stringify(window.bento.doc.body.map((b) => b.text).filter((t) => /fresh|日本/.test(t))))})`)
    await p.keyboard.press(`${MOD}+z`)
    await p.keyboard.press(`${MOD}+z`)
    await p.keyboard.press(`${MOD}+z`)

    // ───────────────────────────────────────────────── sentence granularity
    await p.evaluate(() => {
      const b = document.querySelectorAll('#paper [data-kind=para]')[0]
      const id = b.dataset.id
      const doc = structuredClone(window.bento.doc)
      doc.body.find((x) => x.id === id).text = 'The first sentence is here. The second sentence is lit now. A third one follows.'
      window.bento.loadDoc(JSON.stringify(doc))
    })
    await p.waitForTimeout(300)
    await p.click('#more')
    await p.click('#moreMenu button:has-text("Focus on the sentence, not the paragraph")')
    // caret into the middle of "second"
    await p.evaluate(() => {
      const b = document.querySelectorAll('#paper [data-kind=para]')[0]
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); const n = w.nextNode()
      const i = n.data.indexOf('second') + 3
      getSelection().collapse(n, i); b.closest('[contenteditable]')?.focus()
      getSelection().collapse(n, i)
    })
    await p.waitForTimeout(450)
    const sent = await p.evaluate(() => {
      const h = CSS.highlights.get('t-focus-dim')
      const parts = h ? [...h].map((r) => r.toString()) : []
      const b = document.querySelectorAll('#paper [data-kind=para]')[0]
      const n = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode()
      const rectOf = (s) => { const i = n.data.indexOf(s); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + s.length); const q = r.getClientRects()[0]; return { x: q.x, y: q.y, width: q.width, height: q.height } }
      return { parts, first: rectOf('first sentence'), second: rectOf('second sentence'), op: +getComputedStyle(b).opacity }
    })
    ok(sent.parts.length === 2 && sent.parts[0].startsWith('The first') && sent.parts[1].startsWith('A third'),
      `sentence focus fades the rest of the paragraph and not the caret's sentence (${JSON.stringify(sent.parts)})`)
    const dFirst = await darkest(p, sent.first), dSecond = await darkest(p, sent.second)
    ok(sent.op === 1 && dSecond < 90 && dFirst > 140, `…in pixels: the caret's sentence ${dSecond}, the one before it ${dFirst}`)

    // ───────────────────────────────────────────────────────── not document state
    await p.keyboard.press(`${MOD}+Shift+D`)       // off
    await p.waitForTimeout(100)
    await p.keyboard.press(`${MOD}+Shift+D`)       // on again
    await p.waitForTimeout(100)
    const print = await p.evaluate(() => window.bento.printHtml())
    ok(!/t-focus|t-wchip|t-focus-dim/.test(print), 'print HTML carries no focus class, rule or chip')
    const now = await p.evaluate(() => window.bento.serialize())
    ok(!/focus|typewriter|goal/i.test(now.replace(/"text":"[^"]*"/g, '')), 'the document JSON names no focus, typewriter or goal state')
    await ctx.close()
  }

  // ───────────────────────────────────────────── typewriter + chip + persistence
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const p = await open(ctx)
    const json0 = await p.evaluate(() => window.bento.serialize())
    await p.click('#more')
    await p.click('#moreMenu button:has-text("Typewriter scrolling")')
    const jsonT = await p.evaluate(() => window.bento.serialize())
    ok(json0 === jsonT, 'turning typewriter scrolling on leaves the document byte-identical')
    // caret at the end of the last paragraph
    await p.evaluate(() => {
      const all = document.querySelectorAll('#paper [data-kind=para]'); const b = all[all.length - 1]
      const r = document.createRange(); r.selectNodeContents(b); r.collapse(false)
      getSelection().removeAllRanges(); getSelection().addRange(r)
    })
    await p.keyboard.press('End')
    for (let i = 0; i < 40; i++) { await p.keyboard.press('Enter'); await p.keyboard.type(`Line ${i} of the draft.`) }
    await p.waitForTimeout(600)      // past the 180 ms repagination, which moves text
    const geo = await p.evaluate(() => {
      const sel = getSelection(); const r = document.createRange(); r.setStart(sel.focusNode, sel.focusOffset); r.collapse(true)
      const c = r.getClientRects()[0] ?? sel.focusNode.parentElement.getBoundingClientRect()
      const sc = document.querySelector('.t-scroll').getBoundingClientRect()
      return { caret: c.top + c.height / 2, mid: sc.top + sc.height / 2, scrollTop: document.querySelector('.t-scroll').scrollTop }
    })
    ok(Math.abs(geo.caret - geo.mid) <= 40 && geo.scrollTop > 200,
      `after 40 typed lines the caret line sits at the scroller's middle (caret ${geo.caret.toFixed(0)}, middle ${geo.mid.toFixed(0)}, scrolled ${geo.scrollTop})`)
    await p.keyboard.press('ArrowLeft')
    await p.waitForTimeout(150)
    const st2 = await p.evaluate(() => document.querySelector('.t-scroll').scrollTop)
    ok(st2 === geo.scrollTop, `a caret step on the same line does not scroll (${geo.scrollTop} → ${st2})`)

    // chip: words by the document's rule
    const chip = await p.evaluate(() => {
      const c = document.querySelector('.t-wchip'); const r = c.getBoundingClientRect()
      const sc = document.querySelector('.t-scroll').getBoundingClientRect()
      return { text: c.textContent, shown: r.width > 0, inside: r.right <= sc.right && r.bottom <= sc.bottom && r.left >= sc.left, words: window.bento.doc.body.reduce((n, b) => n + (b.text.trim() ? b.text.trim().split(/\s+/).length : 0), 0) }
    })
    ok(chip.shown && chip.inside && chip.text.includes(`${chip.words.toLocaleString('en-US')} words`) && /min read/.test(chip.text),
      `the chip sits in the writing area's corner and counts ${chip.words} words with a reading time ("${chip.text}")`)

    // a selection counts itself
    await p.evaluate(() => {
      const b = document.querySelectorAll('#paper [data-kind=para]')[0]
      const r = document.createRange(); r.selectNodeContents(b); getSelection().removeAllRanges(); getSelection().addRange(r)
    })
    await p.waitForTimeout(150)
    const selText = await p.evaluate(() => {
      const b = window.bento.doc.body.filter((x) => x.kind === 'para')[0]
      return { chip: document.querySelector('.t-wchip-count').textContent, n: b.text.trim().split(/\s+/).length }
    })
    ok(selText.chip.startsWith(`${selText.n} of `), `a selection counts its own words ("${selText.chip}", block has ${selText.n})`)

    // a goal, through the popover
    await p.click('.t-wchip')
    await p.waitForSelector('.t-wpop:not([hidden]) input')
    await p.keyboard.type('5,000')
    await p.keyboard.press('Enter')
    await p.evaluate(() => getSelection().collapseToEnd())
    await p.waitForTimeout(400)
    const goal = await p.evaluate(() => {
      const bar = document.querySelector('.t-wchip-bar > i').getBoundingClientRect()
      const track = document.querySelector('.t-wchip-bar').getBoundingClientRect()
      return { text: document.querySelector('.t-wchip-count').textContent, fill: bar.width, track: track.width, pop: document.querySelector('.t-wpop').hidden }
    })
    ok(/\/ 5,000 words/.test(goal.text) && goal.fill > 0 && goal.fill < goal.track && goal.pop,
      `a goal typed as "5,000" shows as progress (${goal.text}; bar ${goal.fill.toFixed(1)}/${goal.track.toFixed(1)}px)`)
    ok(!/5000|goal/i.test(await p.evaluate(() => JSON.stringify({ ...window.bento.doc, body: [] }))), 'the goal is not written into the document')

    const docId = await p.evaluate(() => window.bento.doc.docId)
    // persistence: this browser remembers the mode and this document's goal
    await p.reload()
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.t-wchip'))
    await p.waitForTimeout(200)
    const back = await p.evaluate((id) => ({
      stored: localStorage.getItem(`bento-type-goal:${id}`),
      tw: document.querySelector('.t-scroll').classList.contains('t-typewriter'),
      chip: document.querySelector('.t-wchip-count')?.textContent ?? '',
    }), docId)
    // the sample document mints a new docId on every load, so it is a NEW
    // document: the mode comes back, the old document's goal does not
    ok(back.tw && !/\//.test(back.chip) && back.stored === '5000',
      `after a reload the mode comes back from this browser, and the goal stays keyed to its own document (${JSON.stringify(back)})`)
    await p.screenshot({ path: process.env.FOCUS_SHOT || '/dev/null' }).catch(() => {})
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────── reduced motion
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
    const p = await open(ctx)
    const dur = await p.evaluate(() => getComputedStyle(document.querySelector('#paper [data-kind=para]')).transitionDuration)
    ok(dur === '0s', `prefers-reduced-motion: the fade is off (transition ${dur})`)
    await ctx.close()
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const p2 = await open(ctx2)
    const dur2 = await p2.evaluate(() => getComputedStyle(document.querySelector('#paper [data-kind=para]')).transitionDuration)
    ok(dur2 !== '0s', `…and on without it (transition ${dur2})`)
    await ctx2.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
