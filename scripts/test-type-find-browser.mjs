// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and replace opens from the toolbar button, ⌘F and Ctrl+F.
//
//   npm run build:single --prefix type && node scripts/test-type-find-browser.mjs
//
// WHY. The find box lives in the Navigate tab's Results view. find.ts opened
// it by clicking `.t-tabs button[data-tab="find"]`, a tab that no longer
// existed: the selector matched nothing, nothing threw, and the button and ⌘F
// did nothing at all. Find was reachable only by opening Navigate → Results
// by hand. A node rig cannot see that, so this one uses the packaged editor
// and real input.
//
// WHAT THIS PROVES, for each way of opening find, from each starting state
// (side panel hidden, the Review tab showing, the Pages view showing): the
// find box ends up on screen, it has the keyboard focus, and typing in it
// really searches (the count reports matches).
//
// Mutation (run, judged by exit code): restore the old `data-tab="find"`
// selector in find.ts showPanel → every opening row goes red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const OPENERS = {
  'the toolbar button': (p) => p.click('#tool-find'),
  '⌘F': (p) => p.keyboard.press('Meta+f'),
  'Ctrl+F': (p) => p.keyboard.press('Control+f'),
}
const STARTS = {
  'the editor as it opens': async () => {},
  'the side panel hidden': async (p) => {
    await p.click('#sidebar')
    await p.waitForFunction(() => document.querySelector('.t-main').classList.contains('t-side-off'))
  },
  'the Review tab showing': (p) => p.click('.t-tabs button[data-tab="review"]'),
  'the Pages view showing': (p) => p.click('#navSeg button[data-view="pages"]'),
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const [startName, start] of Object.entries(STARTS)) {
    for (const [openName, open] of Object.entries(OPENERS)) {
      const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      await p.route(/^https?:/, (r) => r.abort())
      await p.goto(SHELL)
      await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
      // the caret in the document, where a person is when they reach for ⌘F
      const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
      await p.mouse.click(bb.x + 4, bb.y + bb.height / 2)
      await start(p)
      const hiddenBefore = await p.evaluate(() => !document.querySelector('.t-find-q').getBoundingClientRect().width)
      await open(p)
      await p.waitForTimeout(200)
      const s = await p.evaluate(() => {
        const q = document.querySelector('.t-find-q'), r = q.getBoundingClientRect()
        return { shown: r.width > 0 && r.height > 0, focused: document.activeElement === q }
      })
      await p.keyboard.type('Payment')
      await p.waitForTimeout(300)
      const count = await p.evaluate(() => document.querySelector('.t-find-count')?.textContent?.trim() ?? '')
      ok(hiddenBefore && s.shown && s.focused && /[1-9]/.test(count),
        `from ${startName}, ${openName} opens find: the box was hidden, is now on screen (${s.shown}) and focused (${s.focused}), and typing searches ("${count}")`)
      await p.close()
    }
  }

  // TRACKED REPLACE ALL. With Track changes on, Replace all must be recorded:
  // every replaced word struck (del) and the new one inserted (ins), drawn as
  // such on the page, and the whole sweep ONE ⌘Z. Before, find.ts spliced the
  // text directly — an untracked edit inside a tracked contract.
  {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await p.route(/^https?:/, (r) => r.abort())
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
    await p.evaluate(() => { window.bento.store.commit((d) => { d.track = true }); window.bento.store.breakRun?.() })
    const before = await p.evaluate(() => window.bento.serialize())
    const hits = await p.evaluate(() => window.bento.doc.body.reduce((n, b) => n + (b.text.toLowerCase().split('payment').length - 1), 0))
    const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
    await p.mouse.click(bb.x + 4, bb.y + bb.height / 2)
    await p.keyboard.press('Control+f')
    await p.waitForTimeout(200)
    await p.keyboard.type('Payment')
    await p.fill('.t-find-r', 'Settlement')
    await p.dispatchEvent('.t-find-r', 'input')
    await p.waitForTimeout(300)
    await p.getByRole('button', { name: 'Replace all', exact: true }).click()
    await p.waitForTimeout(500)
    const after = await p.evaluate(() => {
      const marks = window.bento.doc.body.flatMap((b) => (b.marks ?? []).filter((m) => m.t === 'ins' || m.t === 'del').map((m) => ({ t: m.t, s: b.text.slice(m.from, m.to) })))
      const ins = [...document.querySelectorAll('#paper ins.t-trk')].map((e) => e.textContent)
      const del = [...document.querySelectorAll('#paper del.t-trk')].map((e) => e.textContent)
      return { marks, ins, del }
    })
    ok(hits > 0 && after.marks.filter((m) => m.t === 'del' && m.s.toLowerCase() === 'payment').length === hits &&
       after.marks.filter((m) => m.t === 'ins' && m.s === 'Settlement').length === hits,
      `tracked Replace all records ${hits} deletions of "payment" (any case) and ${hits} insertions of "Settlement" in the model`)
    ok(after.ins.filter((x) => x === 'Settlement').length === hits && after.del.filter((x) => x.toLowerCase() === 'payment').length === hits,
      `the page draws them as tracked changes (ins ${after.ins.length}, del ${after.del.length})`)
    await p.click('#paper')
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await p.waitForTimeout(300)
    const undone = await p.evaluate(() => window.bento.serialize())
    ok(JSON.parse(undone).body.length && JSON.stringify(JSON.parse(undone).body) === JSON.stringify(JSON.parse(before).body),
      'one ⌘Z undoes the whole tracked Replace all')

    // Replace, pressed repeatedly, with a replacement that CONTAINS the query:
    // each original is replaced once and the cursor never lands inside its own
    // tracked insertion ("Payment terms terms terms…").
    await p.fill('.t-find-r', 'Payment terms')
    await p.dispatchEvent('.t-find-r', 'input')
    await p.fill('.t-find-q', 'Payment')
    await p.dispatchEvent('.t-find-q', 'input')
    await p.waitForTimeout(200)
    for (let i = 0; i < hits + 2; i++) {
      await p.getByRole('button', { name: 'Replace', exact: true }).click()
      await p.waitForTimeout(150)
    }
    const reader = await p.evaluate(() => window.bento.doc.body.map((b) => {
      const del = (b.marks ?? []).filter((m) => m.t === 'del').sort((a, z) => z.from - a.from)
      let t = b.text
      for (const m of del) t = t.slice(0, m.from) + t.slice(m.to)
      return t
    }).join('\n'))
    const terms = (reader.match(/Payment terms/gi) ?? []).length
    ok(terms === hits && !/terms terms/i.test(reader),
      `pressing Replace ${hits + 2} times replaces each of the ${hits} originals once (${terms} "Payment terms", no "terms terms")`)
    await p.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
