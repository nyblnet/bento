// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Smart quotes, dashes and the ellipsis, typed for real into the built editor.
//
//   npm run build:single --prefix type && node scripts/test-type-smartype-browser.mjs
//
// WHAT THIS PROVES, with real keystrokes against the packaged single file:
//   · the model (not just the screen) gets “ ” ’ — … as a sentence is typed;
//   · ONE ⌘Z right after a substitution takes back only the substitution,
//     leaving the straight character that was typed (Word's behaviour), and a
//     second ⌘Z undoes the typing;
//   · the caret stays right after the substituted character (typing goes on
//     in the right place);
//   · inside a code mark nothing is substituted;
//   · an IME composition of a quote is not rewritten;
//   · in a tracked document the substitution stays inside the author's own
//     insertion, so rejecting every change gives back the empty paragraph;
//   · the switch in ⋯ turns it off, and the preference is not in the file.
//
// The node rig (test-type-smartype.ts) pins the rules themselves.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

const docJson = (blocks, extra = {}) => JSON.stringify({
  format: 'bento/type', version: 1, docId: 'smartype-rig', title: 'Typing rig',
  page: { size: 'letter' }, footnotes: {}, revisions: [], signatures: {},
  body: blocks, ...extra,
})

async function open(browser, blocks, extra) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await p.route(/^https?:/, (r) => r.abort())
  await p.addInitScript(() => { try { localStorage.setItem('bento-author', 'Rig') } catch {} })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper [data-id]'))
  const smart = await p.evaluate(() => typeof window.bento.store?.commit === 'function')
  if (!smart) throw new Error('no store on window.bento')
  await p.evaluate((j) => window.bento.loadDoc(j), docJson(blocks, extra))
  await p.waitForTimeout(300)
  return p
}
const text = (p, id = 'b1') => p.evaluate((id) => window.bento.doc.body.find((b) => b.id === id)?.text ?? null, id)
async function caretInto(p, id, at) {
  await p.evaluate(({ id, at }) => {
    document.getElementById('paper').querySelector(`[data-id="${id}"]`)?.closest('[contenteditable]')?.focus()
    window.bento.editor.setCaret({ id, at })
  }, { id, at })
  await p.waitForTimeout(50)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // ── a sentence, typed
  {
    const p = await open(browser, [{ id: 'b1', kind: 'para', text: '' }])
    const visible = await p.evaluate(() => document.visibilityState)
    ok(visible === 'visible', `the page is visible (${visible}); a hidden tab would throttle the editor's frames`)
    await caretInto(p, 'b1', 0)
    await p.keyboard.type('"Hello," she said -- it\'s done...', { delay: 5 })
    await p.waitForTimeout(100)
    const got = await text(p)
    const want = '\u201cHello,\u201d she said \u2014 it\u2019s done\u2026'
    ok(got === want, `the model holds curly quotes, an em dash, an apostrophe and an ellipsis (${JSON.stringify(got)})`)
    const shown = await p.evaluate(() => document.querySelector('#paper [data-id="b1"]').textContent)
    ok(shown === want, 'the page shows the same text')

    await p.keyboard.press('Control+z')
    await p.waitForTimeout(100)
    ok(await text(p) === '\u201cHello,\u201d she said \u2014 it\u2019s done...', 'one ⌘Z takes back only the last substitution: the three dots come back')
    await p.keyboard.press('Control+z')
    await p.waitForTimeout(100)
    const second = await text(p)
    ok(second !== null && second.length < want.length && !second.endsWith('...'), `a second ⌘Z undoes typing, not just another character (${JSON.stringify(second)})`)

    // the caret stays after the substitution: type straight on
    await p.evaluate(() => window.bento.loadDoc(JSON.stringify({ ...window.bento.doc, body: [{ id: 'b1', kind: 'para', text: '' }] })))
    await p.waitForTimeout(200)
    await caretInto(p, 'b1', 0)
    await p.keyboard.type('a--b', { delay: 5 })
    await p.waitForTimeout(50)
    ok(await text(p) === 'a\u2014b', `typing goes on right after the substituted dash (${JSON.stringify(await text(p))})`)
    const saved = await p.evaluate(() => window.bento.serialize())
    ok(!saved.includes('bento-type-smartype') && !/smart ?quotes/i.test(saved), 'the preference never reaches the saved document')
    await p.close()
  }

  // ── inside a code mark, nothing changes
  {
    const p = await open(browser, [{ id: 'b1', kind: 'para', text: 'run x now', marks: [{ t: 'code', from: 4, to: 5 }] }])
    await caretInto(p, 'b1', 5)
    await p.keyboard.type('--"', { delay: 5 })
    await p.waitForTimeout(50)
    const t = await text(p)
    ok(!/[\u2014\u201c\u201d]/.test(t ?? '') && /--"/.test(t ?? ''), `inside code the typed characters stay straight (${JSON.stringify(t)})`)
    await p.close()
  }

  // ── a substitution repaints its block with the document's numbering intact
  {
    const p = await open(browser, [
      { id: 'n1', kind: 'para', text: 'First note here.', notes: [{ id: 'fa', at: 5 }] },
      { id: 'c1', kind: 'caption', text: 'Prices', caption: { kind: 'table' } },
      { id: 'b1', kind: 'para', text: 'See and more', refs: [{ to: 'c1', at: 4 }], notes: [{ id: 'fb', at: 12 }] },
    ], { footnotes: { fa: 'One.', fb: 'Two.' } })
    const read = () => p.evaluate(() => {
      const paper = document.getElementById('paper')
      const b = paper.querySelector('[data-id="b1"]')
      return {
        xref: b.querySelector('.t-xref')?.textContent ?? null,
        note: b.querySelector('sup.t-note')?.textContent ?? null,
        cap: paper.querySelector('[data-id="c1"] .t-cap-num')?.textContent ?? null,
      }
    })
    const before = await read()
    // click into the paragraph and go to its end, as a person would
    const bb = await p.locator('#paper [data-id="b1"]').boundingBox()
    await p.mouse.click(bb.x + 2, bb.y + bb.height / 2)
    await p.keyboard.press('End')
    await p.keyboard.type(' "x" -- y', { delay: 5 })
    await p.waitForTimeout(100)
    const after = await read()
    ok((await text(p, 'b1'))?.replace(/\u00a0/g, ' ') === 'See and more \u201cx\u201d \u2014 y', `the paragraph was substituted (${JSON.stringify(await text(p, 'b1'))})`)
    ok(before.xref && after.xref === before.xref && !/\?\?/.test(after.xref), `its cross-reference still reads ${JSON.stringify(before.xref)} (now ${JSON.stringify(after.xref)})`)
    ok(before.note === '2' && after.note === '2', `its footnote is still numbered 2, not renumbered from 1 (${before.note} → ${after.note})`)
    ok(before.cap && after.cap === before.cap, `the caption number is intact (${JSON.stringify(before.cap)} → ${JSON.stringify(after.cap)})`)
    // and a quote typed INTO the caption keeps the caption's own number
    const cb = await p.locator('#paper [data-id="c1"]').boundingBox()
    await p.mouse.click(cb.x + cb.width - 2, cb.y + cb.height / 2)
    await p.keyboard.press('End')
    await p.keyboard.type(' "net"', { delay: 5 })
    await p.waitForTimeout(100)
    const capText = (await text(p, 'c1'))?.replace(/\u00a0/g, ' ')
    const capAfter = (await read()).cap
    ok(capText === 'Prices \u201cnet\u201d', `the caption was substituted (${JSON.stringify(capText)})`)
    ok(capAfter === before.cap, `typing a quote into the caption keeps its number (${JSON.stringify(capAfter)})`)
    await p.close()
  }

  // ── IME composition is not rewritten
  {
    const p = await open(browser, [{ id: 'b1', kind: 'para', text: 'ab' }])
    await caretInto(p, 'b1', 2)
    const cdp = await p.context().newCDPSession(p)
    await cdp.send('Input.imeSetComposition', { text: '"', selectionStart: 1, selectionEnd: 1 })
    await cdp.send('Input.imeSetComposition', { text: '"x', selectionStart: 2, selectionEnd: 2 })
    await cdp.send('Input.insertText', { text: '"x' })
    await p.waitForTimeout(150)
    const t = await text(p)
    ok(t === 'ab"x', `a composed quote is committed as composed (${JSON.stringify(t)})`)
    await p.close()
  }

  // ── tracked document: reject-all gives back the empty paragraph
  {
    const p = await open(browser, [{ id: 'b1', kind: 'para', text: '' }], { track: true })
    await caretInto(p, 'b1', 0)
    // No spaces: a space typed at the end of a block in a TRACKED document is
    // recorded as a deleted space plus a new one today (the fuzz rig's
    // 'spaces' class, which #1148 fixes) — a separate bug this rig must not
    // depend on.
    await p.keyboard.type('"Yes"--it\'s...', { delay: 5 })
    await p.waitForTimeout(100)
    const r = await p.evaluate(() => {
      const b = window.bento.doc.body.find((x) => x.id === 'b1')
      // reject every change by hand: drop inserted text, keep deleted text
      let out = ''
      for (let i = 0; i < b.text.length; i++) {
        if (!(b.marks ?? []).some((m) => m.t === 'ins' && m.from <= i && i < m.to)) out += b.text[i]
      }
      return { text: b.text, rejected: out, marks: b.marks ?? [] }
    })
    ok(r.text === '\u201cYes\u201d\u2014it\u2019s\u2026', `tracked typing is substituted too (${JSON.stringify(r.text)})`)
    ok(r.marks.every((m) => m.t === 'ins' && m.by === 'Rig'), 'every mark is the author\'s own insertion — no stray deletions')
    ok(r.rejected === '', `rejecting every change gives back the empty paragraph (${JSON.stringify(r.rejected)})`)
    await p.close()
  }

  // ── the switch
  {
    const p = await open(browser, [{ id: 'b1', kind: 'para', text: '' }])
    await p.click('#mark')
    const label = await p.evaluate(() => {
      const row = [...document.querySelectorAll('button, [role=menuitem]')].find((e) => /smart quotes/i.test(e.textContent ?? ''))
      row?.click()
      return row?.textContent?.trim() ?? ''
    })
    ok(/Turn off smart quotes/i.test(label), `⋯ offers "Turn off smart quotes and dashes" (${JSON.stringify(label)})`)
    await caretInto(p, 'b1', 0)
    await p.keyboard.type('"a" -- b...', { delay: 5 })
    await p.waitForTimeout(50)
    ok(await text(p) === '"a" -- b...', `switched off, nothing is substituted (${JSON.stringify(await text(p))})`)
    await p.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
