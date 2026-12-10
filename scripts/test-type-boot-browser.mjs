// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type boots on the shell loader's synchronous path, and the fields
// wiring that used to be lazily imported still works.
//
//   npm run build:single --prefix type && node scripts/test-type-boot-browser.mjs
//
// The loader runs an app's bundle as an inline CLASSIC script first. A bundle
// containing `import.meta` cannot run that way. fields.ts once had two dynamic
// `import()`s (toc.ts for pageOfY, model.ts for spliceText), and in a
// single-file build Vite compiles those to a helper carrying import.meta.url.
// So every type boot failed the inline path and the next one, threw a page
// error, and started from the loader's last resort. The two pieces now live in
// fieldwire.ts, which imports both statically.
//
// WHAT THIS PROVES, in the packaged document:
//   1. the boot takes the loader's inline path, with no page error;
//   2. after pagination a `page` field far down a long document shows the page
//      it is on (not 1), and `pages` shows the page count: the measurement
//      fieldwire.ts hooks up still runs;
//   3. File (the wordmark) → "Turn {{…}} tokens into fields" still binds a
//      {{title}} token;
//   4. the bar, slides' arrangement: the style picker and B in the bar change
//      the MODEL; File ▸ Start from scratch empties the body and one ⌘Z brings
//      it back; ⌘/ opens the shortcut sheet, ⚙ opens Settings with a language
//      picker; Save ▾ offers a copy; and at 1024 and 390px no bar control
//      overlaps another or leaves the screen, with ⋯ naming every row it holds.
//
// Mutation (run, judged by exit code): restore the dynamic import of toc.ts
// in place of fieldwire.ts's measurement → 1 goes red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.TYPE_SHELL || new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  // a control that is not there fails in seconds, not at the runner's limit
  p.setDefaultTimeout(5000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const loader = await p.evaluate(() => window.bento.loader)
  ok(loader?.path === 'inline' && errors.length === 0,
    `the boot takes the loader's inline path with no page error (path ${loader?.path}; tried ${JSON.stringify(loader?.tried)}; errors ${JSON.stringify(errors)})`)

  // 2. a long document: a `page` field near the end, a `pages` field at the top
  await p.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    const para = (i, text) => ({ id: `p${i}`, kind: 'para', text })
    const body = [para(0, 'Pages: ')]
    for (let i = 1; i < 90; i++) body.push(para(i, `Paragraph ${i}. ` + 'The quick brown fox jumps over the lazy dog. '.repeat(4)))
    body.push(para(90, 'This is page '))
    body[0].fields = [{ at: 7, name: 'pages' }]
    body[90].fields = [{ at: 13, name: 'page' }]
    d.body = body; d.footnotes = {}
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForFunction(() => (window.bento.pages?.() ?? window.bento.paginate?.()?.pages?.length ?? 0) && document.querySelector('#paper [data-field="page"]'), null, { timeout: 15000 }).catch(() => {})
  await p.waitForTimeout(1200)
  const f = await p.evaluate(() => ({
    page: document.querySelector('#paper [data-field="page"]')?.textContent?.trim(),
    pages: document.querySelector('#paper [data-field="pages"]')?.textContent?.trim(),
  }))
  ok(Number(f.pages) >= 3, `a "pages" field shows the page count (${f.pages})`)
  ok(Number(f.page) >= 3 && Number(f.page) === Number(f.pages), `a "page" field on the last page shows that page, not 1 (${f.page} of ${f.pages})`)

  // 3. tokens into fields, through the menu
  await p.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.title = 'Quarterly report'
    d.body = [{ id: 't1', kind: 'para', text: 'Title: {{title}}.' }]
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(300)
  const opened = await p.click('#mark').then(async () => {   // the File menu, on the wordmark
    await p.getByRole('button', { name: /Turn \{\{…\}\} tokens into fields/ }).or(p.getByRole('menuitem', { name: /Turn \{\{…\}\} tokens into fields/ })).first().click()
    await p.waitForTimeout(400)
    return true
  }).catch(() => false)
  ok(opened, 'File (the wordmark) lists "Turn {{…}} tokens into fields"')
  const b = await p.evaluate(() => { const b = window.bento.doc.body[0]; return { text: b.text, fields: (b.fields || []).map((x) => x.name) } })
  ok(b.fields.join() === 'title' && !b.text.includes('{{'), `"Turn {{…}} tokens into fields" binds the token (text ${JSON.stringify(b.text)}, fields ${b.fields})`)

  // 4. the bar. Each failure is a ROW: a control missing on an older build
  // fails its row instead of crashing the rig.
  try {
    // 4. the bar
    await p.evaluate(() => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      d.body = [{ id: 'a', kind: 'para', text: 'Alpha line here' }, { id: 'b', kind: 'para', text: 'Beta line here' }]
      window.bento.loadDoc(JSON.stringify(d))
    })
    await p.waitForTimeout(300)
    const clickIn = async (id, at) => {
      await p.evaluate(([id, at]) => {
        const el = document.querySelector(`#paper [data-id="${id}"]`)
        const r = document.createRange(); r.setStart(el.firstChild, at); r.collapse(true)
        el.closest('#paper').focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r)
      }, [id, at])
      await p.waitForTimeout(100)
    }
    await clickIn('a', 3)
    await p.selectOption('#styleSel', 'h2')
    await p.waitForTimeout(200)
    ok(await p.evaluate(() => window.bento.doc.body[0].kind) === 'h2', 'the bar\'s style picker makes the caret\'s paragraph a heading in the model')
    await clickIn('b', 0)
    await p.evaluate(() => { const el = document.querySelector('#paper [data-id="b"]'); const r = document.createRange(); r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, 4); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })
    await p.click('#mark-b')
    await p.waitForTimeout(200)
    const bm = await p.evaluate(() => window.bento.doc.body[1].marks ?? [])
    ok(bm.some((m) => m.t === 'b' && m.from === 0 && m.to === 4), `B in the bar bolds the selection in the model (${JSON.stringify(bm)})`)
    ok(await p.evaluate(() => document.querySelector('#mark-b').classList.contains('on')), 'B shows as on while the selection is bold')
    await p.click('#mark')
    await p.getByRole('menuitem', { name: /Start from scratch/ }).click()
    await p.waitForTimeout(300)
    const blank = await p.evaluate(() => window.bento.doc.body.map((b) => b.text))
    ok(blank.length === 1 && blank[0] === '', `File ▸ Start from scratch leaves one blank paragraph (${JSON.stringify(blank)})`)
    await p.keyboard.press('Meta+z')
    await p.waitForTimeout(300)
    const back = await p.evaluate(() => window.bento.doc.body.map((b) => b.text))
    ok(back.length === 2 && back[1] === 'Beta line here', `…and one ⌘Z brings the text back (${JSON.stringify(back)})`)
    await p.keyboard.press('Meta+/')
    await p.waitForTimeout(200)
    ok(await p.evaluate(() => document.querySelectorAll('.t-keys .t-keys-row').length) >= 10, '⌘/ opens the keyboard-shortcut sheet')
    await p.keyboard.press('Escape')
    await p.click('#prefs')
    await p.waitForTimeout(200)
    ok(await p.evaluate(() => (document.querySelector('#settingsLang')?.options.length ?? 0) > 1), '⚙ opens Settings with a language picker')
    await p.keyboard.press('Escape')
    await p.click('#saveMore')
    ok(await p.getByRole('menuitem', { name: /Save a copy/ }).isVisible(), 'Save ▾ offers "Save a copy…"')
    await p.keyboard.press('Escape')

    for (const [w, h] of [[1024, 768], [390, 844]]) {
      await p.setViewportSize({ width: w, height: h })
      await p.waitForTimeout(400)
      const geo = await p.evaluate(() => {
        const els = [...document.querySelectorAll('.t-bar button, .t-bar select, .t-bar input')]
          .filter((e) => e.offsetParent && !e.closest('.t-menu'))
          .map((e) => ({ id: e.id || e.className, r: e.getBoundingClientRect() }))
          .filter((e) => e.r.width > 0)
        const off = els.filter((e) => e.r.left < -1 || e.r.right > innerWidth + 1).map((e) => e.id)
        const hit = []
        for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
          const a = els[i].r, b = els[j].r
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
              && !els[i].id.includes?.('t-split-caret') && !els[j].id.includes?.('t-split-caret')) hit.push(`${els[i].id}×${els[j].id}`)
        }
        return { off, hit }
      })
      ok(!geo.off.length && !geo.hit.length, `at ${w}px no bar control leaves the screen or overlaps another (off ${JSON.stringify(geo.off)}, overlaps ${JSON.stringify(geo.hit)})`)
    }
    await p.click('#more')
    await p.waitForTimeout(150)
    const rows = await p.evaluate(() => [...document.querySelectorAll('#moreMenu > button')].map((b) => b.textContent.trim()))
    ok(rows.length >= 3 && rows.every(Boolean), `at 390px ⋯ holds the folded controls, each with a visible name (${JSON.stringify(rows)})`)

  } catch (e) { ok(false, `the bar: ${String(e.message).split('\n')[0]}`) }
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
