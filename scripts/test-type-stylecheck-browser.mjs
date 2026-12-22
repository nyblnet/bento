#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type style check in a real browser.  node scripts/test-type-stylecheck-browser.mjs
//
// prose.ts's findings are pinned by scripts/test-type-prose.ts; this pins what
// only a browser can show:
//
//   1. THE UNDERLINES LAND ON THE WORDS. A highlight is a Range; it is checked
//      by GEOMETRY — its client rects against the rects of the word found
//      independently in the rendered text — not by reading back what was set.
//   2. A SUGGESTION IS ONE UNDO STEP, through the tooltip a person uses (hover
//      the word, press the button), and a tracked document records it as a
//      tracked change.
//   3. NO TRACE in the document: not in the saved JSON, not in the print.
//   4. TYPING STAYS QUICK with it on — input to next frame, measured.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const TEXT = 'This clause is very important. The end result is that the the fee was paid by the client.'

const browser = await chromium.launch({ headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await p.route(/^https?:/, (r) => r.abort())
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.addInitScript(() => { try { localStorage.clear() } catch {} })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF runs)')

  // a document with one known paragraph
  await p.evaluate((text) => {
    const d = structuredClone(window.bento.doc)
    d.body = [{ id: 'sc1', kind: 'para', text }, { id: 'sc2', kind: 'para', text: 'Clean prose here.' }]
    d.comments = {}
    d.footnotes = {}
    window.bento.loadDoc(JSON.stringify(d))
  }, TEXT)
  await p.waitForTimeout(400)

  // ── on, from the menu
  ok(await p.evaluate(() => !!(window.CSS && CSS.highlights)), 'this engine has the CSS Custom Highlight API')
  await p.click('#more')
  const item = p.locator('#moreMenu button', { hasText: 'Turn on style check' })
  const offered = (await item.count()) === 1
  ok(offered, 'the ⋯ menu offers "Turn on style check"')
  if (!offered) throw new Error('no Style check in this build')
  await item.click()
  await p.waitForTimeout(600)
  const kinds = await p.evaluate(() => [...CSS.highlights.keys()].filter((k) => k.startsWith('t-style-')).sort())
  ok(['t-style-filler', 't-style-passive', 't-style-redundancy', 't-style-repeat'].every((k) => kinds.includes(k)),
    `highlights registered: ${kinds.join(', ')}`)

  // geometry: each expected word's own rect is covered by a highlight range of the right kind
  const geo = await p.evaluate(() => {
    const el = document.querySelector('#paper [data-id="sc1"]')
    const rectOf = (word, nth = 0) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let n, seen = 0
      while ((n = w.nextNode())) {
        let i = -1
        while ((i = n.nodeValue.indexOf(word, i + 1)) >= 0) {
          if (seen++ === nth) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + word.length); return r.getBoundingClientRect() }
        }
      }
      return null
    }
    const covered = (kind, word, nth) => {
      const want = rectOf(word, nth)
      const hl = CSS.highlights.get(`t-style-${kind}`)
      if (!want || !hl) return false
      for (const r of hl) {
        for (const rc of r.getClientRects()) {
          if (Math.abs(rc.left - want.left) < 1.5 && Math.abs(rc.right - want.right) < 1.5 && Math.abs(rc.top - want.top) < 1.5) return true
        }
      }
      return false
    }
    return {
      filler: covered('filler', 'very'),
      redundancy: covered('redundancy', 'end result'),
      repeat: covered('repeat', 'the', 1), // "that the the": the second lower-case "the" is the doubled one
      passive: covered('passive', 'was paid'),
      cleanBlock: !(window.__bentoStyleCheck?.findings() ?? []).some((f) => f.block === 'sc2'),
    }
  })
  ok(geo.filler, 'the filler underline sits exactly on "very"')
  ok(geo.redundancy, 'the redundancy underline sits exactly on "end result"')
  ok(geo.repeat, 'the repeat underline sits on the second "the"')
  ok(geo.passive, 'the passive underline sits on "was paid"')
  ok(geo.cleanBlock, 'clean prose gets nothing')

  // ── hover → tooltip → Apply
  const veryBox = await p.evaluate(() => {
    const el = document.querySelector('#paper [data-id="sc1"]')
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let n
    while ((n = w.nextNode())) {
      const i = n.nodeValue.indexOf('very')
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i + 1); r.setEnd(n, i + 3); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } }
    }
    return null
  })
  await p.mouse.move(veryBox.x - 30, veryBox.y)
  await p.mouse.move(veryBox.x, veryBox.y, { steps: 3 })
  await p.waitForSelector('.t-style-tip', { timeout: 2000 }).catch(() => null)
  const tip = await p.evaluate(() => {
    const t = document.querySelector('.t-style-tip')
    if (!t) return null
    const r = t.getBoundingClientRect()
    return { kind: t.dataset.kind, text: t.textContent, inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }
  })
  ok(tip?.kind === 'filler' && /Filler word/.test(tip.text) && tip.inView, `hovering "very" shows its tooltip, on screen (${tip?.kind})`)
  await p.locator('.t-style-tip .t-primary').dispatchEvent('mousedown')
  await p.waitForTimeout(300)
  const after = await p.evaluate(() => window.bento.doc.body.find((b) => b.id === 'sc1').text)
  ok(after === TEXT.replace('very ', ''), `Apply deleted the filler and its space: "${after.slice(0, 30)}…"`)
  // one undo step — the editor's own shortcut
  await p.locator('#paper [data-id="sc2"]').click()
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(300)
  const undone = await p.evaluate(() => window.bento.doc.body.find((b) => b.id === 'sc1').text)
  ok(undone === TEXT, 'one undo restores it exactly')

  // ── a stale fix is refused: the words moved under the painted offsets
  //    (a peer's edit, landing inside the repaint debounce)
  const stale = await p.evaluate(() => {
    const sc = window.__bentoStyleCheck
    sc.paintNow()
    const rows = sc.findings().filter((f) => f.block === 'sc1')
    const i = rows.findIndex((f) => f.kind === 'filler')
    // shift the paragraph by a few characters, as a remote edit would, and
    // apply BEFORE the debounced repaint can refresh the findings
    window.bento.store.commit((d) => { const b = d.body.find((x) => x.id === 'sc1'); b.text = 'Now: ' + b.text })
    const before = window.bento.doc.body.find((x) => x.id === 'sc1').text
    const applied = sc.apply('sc1', i)
    return { applied, same: window.bento.doc.body.find((x) => x.id === 'sc1').text === before }
  })
  ok(!stale.applied && stale.same, 'a fix whose words have moved since linting is refused, and the text is untouched')
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(300)

  // ── a tracked document records the fix as a tracked change
  await p.evaluate(() => {
    const d = structuredClone(window.bento.doc)
    d.track = true
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(500)
  const tracked = await p.evaluate(() => {
    const sc = window.__bentoStyleCheck
    sc.paintNow()
    const rows = sc.findings().filter((f) => f.block === 'sc1')
    const i = rows.findIndex((f) => f.kind === 'redundancy')
    sc.apply('sc1', i)
    const b = window.bento.doc.body.find((x) => x.id === 'sc1')
    return { text: b.text, marks: (b.marks ?? []).map((m) => m.t).sort() }
  })
  // "end result" → "result" is a pure deletion of "end ": the characters stay,
  // struck through and attributed, so the change can still be rejected
  ok(tracked.marks.includes('del') && tracked.text.includes('end result'),
    `in a tracked document the fix is a tracked deletion, text kept (${tracked.marks.join(',')})`)

  // ── no trace in the document or the print
  const traces = await p.evaluate(() => {
    const json = window.bento.serialize()
    const print = window.bento.printHtml()
    return { json: /(^|[^a-z-])t-style-|stylecheck|bento-type-style/.test(json), print: /(^|[^a-z-])t-style-|::highlight/.test(print) }
  })
  ok(!traces.json, 'the saved document JSON carries nothing of style check')
  ok(!traces.print, 'the print document carries nothing of style check')

  // ── settings: turning a kind off removes its highlight
  await p.click('#more')
  await p.locator('#moreMenu button', { hasText: 'Style check settings' }).click()
  await p.waitForSelector('.t-style-dlg')
  await p.locator('.t-style-row[data-kind="passive"] input').uncheck()
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => !CSS.highlights.has('t-style-passive')), 'unticking Passive voice removes its underlines')
  await p.keyboard.press('Escape')
  ok(await p.evaluate(() => !document.querySelector('.t-style-dlg')), 'Escape closes the settings')

  // ── typing stays quick: input → next frame, with style check off vs on
  const measure = async () => p.evaluate(async () => {
    const host = document.querySelector('#paper')
    const times = []
    let t0 = 0
    const onInput = () => { t0 = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => times.push(performance.now() - t0))) }
    host.addEventListener('input', onInput)
    window.__times = times
    window.__stop = () => host.removeEventListener('input', onInput)
  })
  const typeRun = async () => {
    await measure()
    await p.locator('#paper [data-id="sc2"]').click()
    await p.keyboard.press('End')
    for (let i = 0; i < 50; i++) { await p.keyboard.type(i % 7 ? 'a' : ' ', { delay: 0 }); await p.waitForTimeout(25) }
    await p.waitForTimeout(400)
    return p.evaluate(() => { window.__stop(); const t = [...window.__times].sort((a, b) => a - b); return t[Math.floor(t.length / 2)] })
  }
  // Off and on, twice, turn about, the best of each: one reading is good only to
  // a frame, and where the keys fall in it is luck. A real cost is in both.
  const off = [], on = []
  for (let k = 0; k < 2; k++) {
    await p.evaluate(() => window.__bentoStyleCheck.setOn(false))
    await p.waitForTimeout(300)
    off.push(await typeRun())
    await p.evaluate(() => window.__bentoStyleCheck.setOn(true))
    await p.waitForTimeout(300)
    on.push(await typeRun())
  }
  const offMs = Math.min(...off), onMs = Math.min(...on)
  ok(onMs <= offMs * 1.3 + 4, `typing latency (median input→paint): ${offMs.toFixed(1)} ms off, ${onMs.toFixed(1)} ms on`)

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)

  if (process.env.SHOT) {
    await p.evaluate(() => { window.__bentoStyleCheck.setOn(true) })
    await p.mouse.move(10, 10)
    await p.screenshot({ path: process.env.SHOT })
  }
  await p.close()
} catch (e) {
  // a missing feature is a red ROW, not a crash: the rows above say what failed
  ok(false, `the run stopped early: ${e.message}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
