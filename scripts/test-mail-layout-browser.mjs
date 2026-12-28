// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail's layout choices, measured in the built shell: where the reading
// pane sits (right, bottom, off), the splitter between list and reader (drag
// and arrow keys), density, and preview lines.
//
//   npm run build:single --prefix mail && node scripts/test-mail-layout-browser.mjs
//
// Everything is judged by drawn geometry (getBoundingClientRect), never by
// reading back an attribute or a style the app wrote. Each choice is made in
// Preferences with a real click, and keys are real key presses.
//
//   1. Bottom: the reader's top is at or below the list's bottom, and both
//      span the same width. The splitter is a separator with a value; a
//      mouse drag and the arrow keys change the list's height (and the
//      arrows do not also move the list's cursor). Right: the same splitter
//      changes the list's width, and the width is remembered.
//   2. Off: the list takes the width; j, j, Enter opens a conversation in its
//      place, the list is gone; Esc brings it back with the same row under the
//      cursor and that row on screen. A folder picked while a conversation is
//      open closes it, so the keys act on the list again.
//   3. 5,000 conversations: in Comfortable, Compact, and with two preview
//      lines, rows at row 2,000 (reached by scrolling) are contiguous: no
//      overlap, no gap. Compact rows are shorter. Two preview lines make rows
//      taller and the snippet two lines high; none makes them shorter.
//      j and k keep the cursor row inside the visible list.
//   4. A phone-width window ignores the reading pane: one pane at a time.
//   5. The choices survive a reload, and none is written into the document:
//      serialize() is the same before and after each change, and none is an
//      undo step.
//
//   6. In a second window: Off, 60 rows down, Esc, u and e all return to the
//      list's place; / from a conversation reaches the search field; a choice
//      or a phone width that hides an open conversation closes it, and one made
//      in the calendar leaves it open; Right, Esc does not scroll the list. The
//      splitter's value is the drawn share at its limits, a click fixes no
//      width, pointercancel ends a drag. Blocked storage still honours a choice
//      for the visit, and junk in any key is the default layout.
//
// Every http(s) request is aborted and recorded; any is a failure.
//
// Red on the base (origin/main before the layout preferences): the run fails
// at the first choice, since Preferences offers no reading pane.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
async function step(name, fn) {
  try { await fn() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e?.message ?? e).split('\n')[0]}`) }
}

const N = 5000
const big = []
for (let i = 0; i < N; i++) {
  const raw = buildMessage({
    from: { name: `Sender ${i % 40}`, addr: `sender${i % 40}@example.org` }, to: [{ name: '', addr: 'you@example.com' }],
    subject: `Conversation ${i}`,
    text: `Message number ${i}. This first line runs on long enough that a list row has to wrap it, and the second line of the preview `
      + 'carries on with more words about the agenda, the budget and the venue for next week.\n',
    date: Date.UTC(2026, 0, 1) + (N - i) * 600_000, messageId: `layout-${i}@example.org`,
  })
  big.push({ id: `m-${i}`, raw, sum: summarize(raw), flags: { seen: i % 3 === 0 }, labels: [], added: 1 })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(4000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  await p.evaluate(() => localStorage.clear())

  const load = () => p.evaluate((messages) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.labels = []
    d.folders.find((f) => f.role === 'inbox').messages = messages
    window.bento.loadDoc(JSON.stringify(d))
  }, big)
  await load()
  await p.waitForFunction(() => document.querySelectorAll('.mv-row').length >= 200)

  const rect = (sel) => p.evaluate((s) => {
    const n = document.querySelector(s)
    if (!n) return null
    const r = n.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
  }, sel)
  // every choice is made around a serialize(): none may change the document
  let changedDoc = 0, choices = 0
  async function choose(group, label) {
    const before = await p.evaluate(() => window.bento.serialize())
    await p.keyboard.press('Control+Comma')
    await p.locator(`.m-prefs [role="radiogroup"][aria-label="${group}"] button`, { hasText: label }).click()
    const checked = await p.locator(`.m-prefs [role="radiogroup"][aria-label="${group}"] [aria-checked="true"]`).textContent()
    await p.keyboard.press('Escape')
    await p.waitForFunction(() => !document.querySelector('.m-prefs'))
    choices++
    if (await p.evaluate(() => window.bento.serialize()) !== before) changedDoc++
    return checked
  }

  // ── 0. the default is today's: the reader beside the list
  await step('right by default', async () => {
    const l = await rect('.mv-list'), r = await rect('.mv-read')
    ok(r.left >= l.right - 1 && Math.abs(r.top - l.top) < 1, `by default the reader is right of the list (list right ${l.right}, reader left ${r.left})`)
  })

  // Without the choices nothing below can run: fail now, not one timeout at a time.
  await p.keyboard.press('Control+Comma')
  await p.locator('.m-prefs').waitFor()
  const offered = await p.locator('.m-prefs [role="radiogroup"][aria-label="Reading pane"]').count()
  await p.keyboard.press('Escape')
  if (!offered) {
    console.log('  FAIL  Preferences offers no Reading pane choice')
    await browser.close()
    process.exit(1)
  }

  // ── 1. bottom, and the splitter
  await step('bottom', async () => {
    ok(await choose('Reading pane', 'Bottom') === 'Bottom', 'Preferences offers Reading pane: Bottom, and checks it')
    const l = await rect('.mv-list'), r = await rect('.mv-read')
    ok(r.top >= l.bottom - 1 && r.height > 150 && l.height > 150, `Bottom: the reader's top (${r.top.toFixed(0)}) is below the list's bottom (${l.bottom.toFixed(0)}), both on screen`)
    ok(Math.abs(r.left - l.left) < 1 && Math.abs(r.width - l.width) < 1, `and they share one column (list ${l.left}+${l.width}, reader ${r.left}+${r.width})`)
  })
  await step('bottom splitter', async () => {
    const s = p.locator('.mv-divider')
    ok(await s.getAttribute('role') === 'separator' && await s.getAttribute('aria-orientation') === 'horizontal', 'the splitter is a horizontal separator')
    const v0 = Number(await s.getAttribute('aria-valuenow'))
    const l0 = await rect('.mv-list')
    const b = await s.boundingBox()
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await p.mouse.down()
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 60, { steps: 4 })
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 120, { steps: 4 })
    await p.mouse.up()
    const l1 = await rect('.mv-list'), r1 = await rect('.mv-read')
    const v1 = Number(await s.getAttribute('aria-valuenow'))
    ok(Math.abs(l1.height - l0.height - 120) < 3 && r1.top >= l1.bottom - 1, `dragging the splitter 120px down makes the list 120px taller (${l0.height.toFixed(0)} → ${l1.height.toFixed(0)}), the reader still under it`)
    ok(v1 > v0, `and its value follows (${v0} → ${v1})`)
    const cursor0 = await p.locator('.mv-row.mv-cursor').count()
    await s.focus()
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowUp')
    const l2 = await rect('.mv-list')
    const v2 = Number(await s.getAttribute('aria-valuenow'))
    ok(l2.height < l1.height - 20 && v2 < v1, `focused, ↑ three times shrinks the list (${l1.height.toFixed(0)} → ${l2.height.toFixed(0)}, value ${v1} → ${v2})`)
    ok(await p.locator('.mv-row.mv-cursor').count() === cursor0, 'and the arrows did not also move the list cursor')
    await p.keyboard.press('ArrowDown')
    const l3 = await rect('.mv-list')
    ok(l3.height > l2.height, `↓ grows it back a step (${l2.height.toFixed(0)} → ${l3.height.toFixed(0)})`)
  })
  await step('right splitter', async () => {
    await choose('Reading pane', 'Right')
    const s = p.locator('.mv-divider')
    ok(await s.getAttribute('aria-orientation') === 'vertical', 'Right: the splitter is a vertical separator')
    const l0 = await rect('.mv-list')
    const b = await s.boundingBox()
    await p.mouse.move(b.x + b.width / 2, b.y + 300)
    await p.mouse.down()
    await p.mouse.move(b.x + b.width / 2 + 100, b.y + 300, { steps: 6 })
    await p.mouse.up()
    const l1 = await rect('.mv-list'), r1 = await rect('.mv-read')
    ok(Math.abs(l1.width - l0.width - 100) < 3 && r1.left >= l1.right - 1, `dragging it 100px right widens the list by 100px (${l0.width.toFixed(0)} → ${l1.width.toFixed(0)}), the reader beside it`)
    await s.focus()
    await p.keyboard.press('ArrowLeft')
    await p.keyboard.press('ArrowLeft')
    const l2 = await rect('.mv-list')
    ok(Math.abs(l2.width - (l1.width - 32)) < 2, `← twice narrows it by two steps (${l1.width.toFixed(0)} → ${l2.width.toFixed(0)})`)
  })

  // ── 2. off
  await step('off', async () => {
    await choose('Reading pane', 'Off')
    const side = await rect('.mv-side'), v = await rect('.mv'), l = await rect('.mv-list')
    ok(Math.abs(l.right - v.right) < 2 && Math.abs(l.left - side.right) < 2, `Off: the list takes the width (${l.width.toFixed(0)} of ${(v.width - side.width).toFixed(0)})`)
    ok(await rect('.mv-read').then((r) => r.width === 0), 'and no reader is drawn')
    await p.locator('.mv-rows').focus()
    await p.keyboard.press('j')
    await p.keyboard.press('j')
    await p.keyboard.press('j')
    const key = await p.locator('.mv-row.mv-cursor').getAttribute('data-key')
    await p.keyboard.press('Enter')
    const l2 = await rect('.mv-list'), r2 = await rect('.mv-read')
    ok(l2.width === 0 && r2.width > 900 && Math.abs(r2.left - side.right) < 2, `j j j Enter opens the conversation in the list's place (list ${l2.width}, reader ${r2.width.toFixed(0)} wide)`)
    ok(await p.locator('.mv-subject').textContent() === 'Conversation 2', 'the one under the cursor')
    ok(await p.locator('.mv-toolbar button[aria-label="Back to the list"]').isVisible(), 'with a Back button in the toolbar')
    await p.keyboard.press('Escape')
    const l3 = await rect('.mv-list')
    ok(l3.width > 900 && await rect('.mv-read').then((r) => r.width === 0), 'Esc brings the list back')
    ok(await p.locator('.mv-row.mv-cursor').getAttribute('data-key') === key, 'with the same row under the cursor')
    const row = await rect('.mv-row.mv-cursor'), box = await rect('.mv-rows')
    ok(row.top >= box.top - 1 && row.bottom <= box.bottom + 1, 'and that row on screen')
    // a folder picked while a conversation is open: the list takes its place,
    // and the keys act on the list again, not on the hidden conversation
    await p.keyboard.press('Enter')
    await p.locator('.mv-side').getByText('Inbox').first().click()
    await p.locator('.mv-rows').focus()
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('ArrowDown')
    ok(await p.locator('.mv-row.mv-cursor .mv-row-subject').textContent().catch(() => null) === 'Conversation 1'
      && await p.locator('.mv-row.mv-open').count() === 0,
    'Off: a folder picked while a conversation is open closes it; ↓ ↓ moves the cursor to the second row')
    await choose('Reading pane', 'Right')
  })

  // ── 3. density and preview lines, at 5,000 conversations
  async function rowsAt(index) {
    // scroll as a person does: the list grows its window as the end comes near
    await p.evaluate(async (want) => {
      const b = document.querySelector('.mv-rows')
      b.scrollTop = 0
      for (let k = 0; k < 400 && document.querySelectorAll('.mv-row').length <= want + 10; k++) {
        b.scrollTop = b.scrollHeight
        b.dispatchEvent(new Event('scroll'))
        await new Promise((r) => requestAnimationFrame(r))
      }
      document.querySelectorAll('.mv-row')[want].scrollIntoView({ block: 'center' })
    }, index)
    return p.evaluate((want) => {
      const rows = [...document.querySelectorAll('.mv-row')]
      const box = document.querySelector('.mv-rows').getBoundingClientRect()
      const out = []
      for (let i = want - 5; i <= want + 5; i++) {
        const r = rows[i].getBoundingClientRect()
        out.push({ top: r.top, bottom: r.bottom, h: r.height })
      }
      let worst = 0
      for (let i = 1; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i].top - out[i - 1].bottom))
      const seen = rows[want].getBoundingClientRect()
      return { n: rows.length, worst, h: out[5].h, heights: [...new Set(out.map((o) => o.h.toFixed(2)))], visible: seen.top >= box.top && seen.bottom <= box.bottom }
    }, index)
  }
  async function jkVisible(presses) {
    await p.evaluate(() => { document.querySelector('.mv-rows').scrollTop = 0 })
    await p.locator('.mv-rows').focus()
    let bad = 0
    for (let i = 0; i < presses; i++) {
      await p.keyboard.press(i % 7 === 6 ? 'k' : 'j')
      const off = await p.evaluate(() => {
        const r = document.querySelector('.mv-row.mv-cursor').getBoundingClientRect(), b = document.querySelector('.mv-rows').getBoundingClientRect()
        return r.top < b.top - 1 || r.bottom > b.bottom + 1
      })
      if (off) bad++
    }
    return bad
  }
  let comfortable
  await step('comfortable', async () => {
    comfortable = await rowsAt(2000)
    ok(comfortable.n > 2000 && comfortable.worst < 0.5 && comfortable.heights.length === 1 && comfortable.visible,
      `Comfortable, 5,000 conversations: rows around row 2,000 are contiguous (worst seam ${comfortable.worst.toFixed(2)}px, one height ${comfortable.heights}, ${comfortable.n} rows drawn)`)
  })
  let compact
  await step('compact', async () => {
    ok(await choose('Density', 'Compact') === 'Compact', 'Preferences offers Density: Compact')
    compact = await rowsAt(2000)
    ok(compact.h < comfortable.h - 6, `Compact rows are shorter (${comfortable.h.toFixed(1)} → ${compact.h.toFixed(1)} px)`)
    ok(compact.worst < 0.5 && compact.heights.length === 1 && compact.visible, `and contiguous at row 2,000 after scrolling (worst seam ${compact.worst.toFixed(2)}px, heights ${compact.heights})`)
    const bad = await jkVisible(45)
    ok(bad === 0, `j and k keep the cursor row inside the list (${bad} of 45 presses left it off screen)`)
  })
  await step('preview lines', async () => {
    ok(await choose('Preview lines', '2') === '2', 'Preferences offers Preview lines: 2')
    const two = await rowsAt(2000)
    ok(two.h > compact.h + 10 && two.worst < 0.5 && two.heights.length === 1, `two preview lines make rows taller (${compact.h.toFixed(1)} → ${two.h.toFixed(1)} px), still contiguous (seam ${two.worst.toFixed(2)}px)`)
    const snip = await p.evaluate(() => {
      const n = document.querySelector('.mv-row-sniptext'), cs = getComputedStyle(n)
      return { h: n.getBoundingClientRect().height, lh: parseFloat(cs.lineHeight), full: n.scrollHeight }
    })
    ok(Math.abs(snip.h - 2 * snip.lh) < 1.5 && snip.full >= snip.h, `the snippet shows two lines (${snip.h.toFixed(1)} px at a ${snip.lh.toFixed(1)} px line)`)
    const bad = await jkVisible(30)
    ok(bad === 0, `j and k keep the cursor row on screen with two lines too (${bad} off)`)
    await choose('Preview lines', 'None')
    const none = await rowsAt(2000)
    const shown = await p.locator('.mv-row-sniptext').first().isVisible()
    ok(none.h < compact.h - 8 && !shown && none.worst < 0.5, `no preview lines: no snippet, shorter rows (${none.h.toFixed(1)} px), contiguous`)
  })

  // ── 4. phone width
  await step('phone', async () => {
    await choose('Reading pane', 'Bottom')
    await p.setViewportSize({ width: 600, height: 900 })
    const l = await rect('.mv-list'), r = await rect('.mv-read')
    ok(l.width > 590 && r.width === 0 && !(await p.locator('.mv-divider').isVisible()), `a phone-width window ignores Bottom: the list alone, full width (${l.width}), no splitter`)
    await p.setViewportSize({ width: 1400, height: 900 })
  })

  // ── 5. kept on the device, never in the file
  await step('not in the file', async () => {
    const now = await p.evaluate(() => window.bento.serialize())
    ok(choices >= 8 && changedDoc === 0, `serialize() is unchanged by every layout choice (${changedDoc} of ${choices} changed it)`)
    ok(await p.evaluate(() => window.bento.store.undoLabel) === 'Mark read', `and none is an undo step: the last is opening a conversation (${await p.evaluate(() => window.bento.store.undoLabel)})`)
    ok(!/reading-pane|density|preview-lines|list-width/i.test(now), 'and names none of them')
  })
  await step('reload', async () => {
    const h0 = (await rect('.mv-list')).height
    await p.reload()
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    const l = await rect('.mv-list'), r = await rect('.mv-read')
    ok(r.top >= l.bottom - 1, 'after a reload the reader is still below the list')
    ok(Math.abs(l.height - h0) < 2, `at the same height (${h0.toFixed(0)} → ${l.height.toFixed(0)})`)
    await p.keyboard.press('Control+Comma')
    const checked = await p.locator('.m-prefs [aria-checked="true"]').allTextContents()
    ok(checked.includes('Compact') && checked.includes('None') && checked.includes('Bottom'), `and Preferences still shows Bottom, Compact, no preview (${JSON.stringify(checked)})`)
    await p.keyboard.press('Escape')
  })

  // ── 6. a second window: what the choices do to a conversation already open,
  //      to the list's place, and to a device that will not keep them
  async function open(opts = {}, init) {
    const c = await browser.newContext({ viewport: { width: 1400, height: 900 }, ...opts })
    await c.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
    const q = await c.newPage()
    q.setDefaultTimeout(4000)
    q.on('pageerror', (e) => errors.push(e.message))
    if (init) await q.addInitScript(init)
    await q.goto(SHELL)
    await q.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    await q.evaluate((messages) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.labels = [{ id: 'l-1', name: 'Work', color: '#3E63DD' }]
      d.folders.find((f) => f.role === 'inbox').messages = messages
      window.bento.loadDoc(JSON.stringify(d))
    }, big.slice(0, 1200))
    await q.waitForFunction(() => document.querySelectorAll('.mv-row').length >= 200)
    const box = (sel) => q.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } }, sel)
    return {
      q, box, close: () => c.close(),
      cursor: () => q.evaluate(() => document.querySelector('.mv-row.mv-cursor .mv-row-subject')?.textContent ?? ''),
      onScreen: () => q.evaluate(() => {
        const n = document.querySelector('.mv-row.mv-cursor')
        if (!n) return false
        const r = n.getBoundingClientRect(), b = document.querySelector('.mv-rows').getBoundingClientRect()
        return r.height > 0 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1
      }),
      pick: async (group, label) => {
        await q.keyboard.press('Control+Comma')
        await q.locator(`.m-prefs [role="radiogroup"][aria-label="${group}"] button`, { hasText: label }).click()
        await q.keyboard.press('Escape')
        await q.waitForFunction(() => !document.querySelector('.m-prefs'))
      },
      share: () => q.evaluate(() => {
        const v = document.querySelector('.mv').getBoundingClientRect(), l = document.querySelector('.mv-list').getBoundingClientRect()
        return Math.round(l.height / v.height * 100)
      }),
      value: async () => Number(await q.locator('.mv-divider').getAttribute('aria-valuenow')),
    }
  }
  const scrollTop = (q) => q.evaluate(() => document.querySelector('.mv-rows').scrollTop)

  await step('off, far down the list', async () => {
    const w = await open()
    await w.pick('Reading pane', 'Off')
    await w.q.locator('.mv-rows').focus()
    for (let i = 0; i < 60; i++) await w.q.keyboard.press('j')
    const top = await scrollTop(w.q)
    for (const [key, name] of [['Escape', 'Esc'], ['u', 'u'], ['e', 'e']]) {
      const was = await w.cursor()
      await w.q.keyboard.press('Enter')
      await w.q.keyboard.press(key)
      // e opens the next conversation in its place (auto-advance): Esc leaves that one
      if (key === 'e') await w.q.keyboard.press('Escape')
      const now = await w.cursor(), want = key === 'e' ? 'Conversation 60' : was
      ok(now === want && await w.onScreen() && Math.abs(await scrollTop(w.q) - top) < 100,
        `Off, 60 rows down: Enter then ${name} returns the list to its place, cursor on ${want} and on screen (${now}, scroll ${top.toFixed(0)} → ${(await scrollTop(w.q)).toFixed(0)})`)
    }
    await w.q.keyboard.press('Enter')
    const rows0 = await w.q.locator('.mv-row').count()
    await w.pick('Density', 'Compact')
    const rows1 = await w.q.locator('.mv-row').count()
    ok(rows1 === rows0, `Off: a density change while a conversation covers the list draws no more rows (${rows0} → ${rows1})`)
    await w.q.keyboard.press('/')
    await w.q.keyboard.type('zzz')
    ok(await w.q.locator('.mv-search-input').inputValue() === 'zzz' && await w.q.locator('.mv-search-input').isVisible(), 'Off: / from a conversation shows the list with the search field focused')
    await w.close()
  })
  await step('a conversation that a choice hides', async () => {
    for (const how of ['Off', 'phone width']) {
      const w = await open()
      await w.q.locator('.mv-row').nth(0).click()
      await w.q.keyboard.press('/')
      await w.q.keyboard.press('Escape')
      ok((await w.box('.mv-read')).width > 0 && await w.q.locator('.mv-subject').isVisible(), 'Right: / keeps the open conversation beside the list')
      if (how === 'Off') await w.pick('Reading pane', 'Off')
      else await w.q.setViewportSize({ width: 600, height: 900 })
      await w.q.waitForTimeout(50)
      await w.q.locator('.mv-rows').focus()
      await w.q.keyboard.press('ArrowDown')
      ok(await w.cursor() === 'Conversation 1' && await w.q.locator('.mv-row.mv-open').count() === 0, `${how}: the conversation it hides is closed, so ↓ moves the cursor (${await w.cursor()})`)
      await w.close()
    }
    const w = await open()
    await w.q.locator('.mv-row').nth(0).click()
    await w.q.evaluate(() => window.bento.show('calendar'))
    await w.pick('Density', 'Compact')
    const drawn = await w.q.locator('.mv-row').count()
    await w.q.evaluate(() => window.bento.show('mail'))
    ok(drawn === 200 && await w.q.locator('.mv-subject').isVisible(), `a choice made in the calendar draws no more rows (${drawn}) and leaves the open conversation open`)
    await w.close()
  })
  await step('right: Esc leaves the list where it was scrolled', async () => {
    const w = await open()
    await w.q.evaluate(() => { document.querySelector('.mv-rows').scrollTop = 2000 })
    await w.q.evaluate(() => { const b = document.querySelector('.mv-rows').getBoundingClientRect(); document.elementFromPoint(b.left + 100, b.top + 200).closest('.mv-row').click() })
    await w.q.evaluate(() => { document.querySelector('.mv-rows').scrollTop = 0 })
    await w.q.keyboard.press('Escape')
    ok(await scrollTop(w.q) === 0, `Right: Esc closes the conversation and does not scroll the list beside it (${await scrollTop(w.q)})`)
    await w.close()
  })
  await step('splitter limits and interruptions', async () => {
    const w = await open({ viewport: { width: 1400, height: 520 } })
    await w.pick('Reading pane', 'Bottom')
    await w.q.locator('.mv-divider').focus()
    for (const [to, back] of [['End', 'ArrowUp'], ['Home', 'ArrowDown']]) {
      await w.q.keyboard.press(to)
      const h0 = (await w.box('.mv-list')).height, v = await w.value(), s = await w.share()
      await w.q.keyboard.press(back)
      const h1 = (await w.box('.mv-list')).height
      ok(Math.abs(v - s) <= 1 && Math.abs(h1 - h0) > 5, `a short window: ${to} gives the drawn share as its value (${v}, drawn ${s}), and one ${back} moves it (${h0.toFixed(0)} → ${h1.toFixed(0)})`)
    }
    await w.q.setViewportSize({ width: 1400, height: 900 })
    await w.pick('Reading pane', 'Right')
    const at = async () => { const b = await w.q.locator('.mv-divider').boundingBox(); return [b.x + b.width / 2, b.y + 300] }
    let [x, y] = await at()
    await w.q.mouse.move(x, y); await w.q.mouse.down(); await w.q.mouse.up()
    ok(await w.q.evaluate(() => localStorage.getItem('bento-mail-list-width')) === null, 'a click on the splitter that moves nothing fixes no width')
    const w0 = (await w.box('.mv-list')).width
    await w.q.mouse.down()
    await w.q.mouse.move(x + 60, y, { steps: 3 })
    await w.q.evaluate(() => document.querySelector('.mv-divider').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })))
    await w.q.mouse.move(x + 200, y, { steps: 3 })
    const w1 = (await w.box('.mv-list')).width
    await w.q.mouse.up()
    ok(Math.abs(w1 - w0 - 60) < 3 && await w.q.locator('.mv-divider-drag').count() === 0, `pointercancel ends the drag where it was (${w0.toFixed(0)} → ${w1.toFixed(0)}), later moves do nothing`)
    ;[x, y] = await at()
    await w.q.mouse.dblclick(x, y)
    ok(Math.abs((await w.box('.mv-list')).width - w0) < 1, 'a double-click puts the first width back')
    await w.close()
  })
  await step('storage that throws, storage full of junk', async () => {
    let w = await open({}, () => {
      for (const k of ['getItem', 'setItem', 'removeItem']) Storage.prototype[k] = () => { throw new DOMException('blocked', 'SecurityError') }
    })
    await w.pick('Reading pane', 'Bottom')
    await w.pick('Density', 'Compact')
    const l = await w.box('.mv-list'), r = await w.box('.mv-read'), row = await w.box('.mv-row')
    ok(r.top >= l.bottom - 1 && row.height < comfortable.h - 6, `with storage blocked, Bottom and Compact still hold for this visit (reader ${r.top.toFixed(0)}, list bottom ${l.bottom.toFixed(0)}, row ${row.height.toFixed(1)})`)
    await w.close()
    for (const junk of ['', '-1', 'constructor']) {
      w = await open({}, `for (const k of ['reading-pane', 'density', 'preview-lines', 'list-width', 'list-height']) localStorage.setItem('bento-mail-' + k, ${JSON.stringify(junk)})`)
      const l = await w.box('.mv-list'), r = await w.box('.mv-read'), row = await w.box('.mv-row')
      const fits = Math.abs(l.width - 384) < 1 && r.left >= l.right - 1 && Math.abs(row.height - comfortable.h) < 0.5
      await w.pick('Reading pane', 'Bottom')
      ok(fits, `every key holding ${JSON.stringify(junk)}: the default layout (list ${l.width}, row ${row.height.toFixed(1)})`)
      const s = await w.share()
      ok(s === 42, `and Bottom gives the list its default share (${s}%)`)
      await w.close()
    }
  })
  await step('labels and empty previews', async () => {
    const w = await open()
    await w.q.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.folders.find((f) => f.role === 'inbox').messages.slice(0, 40).forEach((m, i) => { if (i % 2) m.labels = ['l-1']; if (i % 3 === 0) m.sum.snippet = '' })
      window.bento.loadDoc(JSON.stringify(d))
    })
    for (const density of ['Comfortable', 'Compact']) for (const lines of ['None', '1', '2']) {
      await w.pick('Density', density)
      await w.pick('Preview lines', lines)
      const m = await w.q.evaluate(() => {
        const rs = [...document.querySelectorAll('.mv-row')].slice(0, 40)
        let seam = 0, spill = 0
        rs.forEach((n, i) => {
          const r = n.getBoundingClientRect()
          if (i) seam = Math.max(seam, Math.abs(r.top - rs[i - 1].getBoundingClientRect().bottom))
          for (const c of n.querySelectorAll('.mv-chip, .mv-row-sniptext, .mv-star')) { const b = c.getBoundingClientRect(); if (b.height) spill = Math.max(spill, b.bottom - r.bottom, r.top - b.top) }
        })
        return { seam, spill, heights: [...new Set(rs.map((n) => n.getBoundingClientRect().height.toFixed(1)))] }
      })
      ok(m.seam < 0.5 && m.spill <= 0.5, `${density}, ${lines} preview lines, some rows labelled or without text: contiguous, nothing spills out of its row (heights ${m.heights})`)
    }
    await w.close()
  })

  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
