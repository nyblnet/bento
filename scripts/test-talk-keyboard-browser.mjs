#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: the bar and the messages from the keyboard, in the built file.
//
//   cd talk && npm run build:single
//   PLAYWRIGHT_MODULE=… node scripts/test-talk-keyboard-browser.mjs
//
// Real keys only, and the question is always where the focus is afterwards.
//  1. a dialog opened from a menu of the bar gives the focus back to the menu's
//     button; Ctrl+, and ? open nothing over a dialog that is up; the shortcut
//     sheet lists every key of the command list.
//  2. Share is there on every copy, also a view-only one that is not live.
//  3. a message pinned or reacted to by keyboard keeps the focus, and the list's
//     one tab stop stays at the message the reader was at when messages arrive,
//     when it is drawn again, and next to it when it is deleted. Esc closes an
//     open thread also where there is no composer to go to, and a message taller
//     than the list is read to its end with the arrows.
//  4. one click on Save saves, also when the press itself repaints the bar.
//  5. a phone: a dialog opened from the drawer gives the focus back, Esc in a menu
//     is the menu's alone, and every menu is on the screen, in the longest words.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const J = JSON.stringify
const shell = readFileSync(process.env.TALK_SHELL || fileURLToPath(new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url)), 'utf8')
const OPEN = '<script type="application/bento+json" id="bento-doc">', CLOSE = '</scr' + 'ipt>'
const docOf = (html) => { const at = html.indexOf(OPEN) + OPEN.length; return JSON.parse(html.slice(at, html.indexOf(CLOSE, at))) }
const withDoc = (doc) => { const at = shell.indexOf(OPEN) + OPEN.length; return shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(CLOSE, at)) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = [], outside = []
const files = new Map([['/new', shell]])
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } })
  await ctx.route(/^https?:/, (r) => {
    const u = new URL(r.request().url())
    if (u.hostname === 'localhost' && files.has(u.pathname)) return r.fulfill({ contentType: 'text/html; charset=utf-8', body: files.get(u.pathname) })
    outside.push(u.href)
    return r.abort()
  })
  await ctx.routeWebSocket(/.*/, (ws) => { outside.push(ws.url()); ws.close() })
  await ctx.addInitScript(() => { localStorage.setItem('bento-author', 'Ben'); localStorage.setItem('bento-talk-author-id', 'u-ben') })
  const open = async (path) => {
    const p = await ctx.newPage()
    p.setDefaultTimeout(4000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto('http://localhost' + path)
    await p.waitForFunction(() => window.bento?.doc)
    return p
  }
  /** a part that cannot go on fails, and the next still runs */
  const part = async (name, fn) => { try { await fn() } catch (e) { ok(false, `${name}: ${String(e.message).split('\n')[0]}`) } }
  const on = (p) => p.evaluate(() => { const a = document.activeElement; return a.dataset?.ctl ? `${a.closest('.tk-msg').dataset.id} ${a.dataset.ctl}` : a.classList.contains('tk-msg') ? a.dataset.id : a.id || a.tagName })
  const dialogs = (p) => p.$$eval('.bkd-card', (ns) => ns.map((n) => n.querySelector('.bkd-title')?.textContent ?? ''))

  // ---- 1. the bar -------------------------------------------------------------------------
  await part('the bar', async () => {
    const p = await open('/new')
    /** open a menu by its button, walk to a row and press it, all by keys */
    const choose = async (trigger, label) => {
      await p.focus(trigger)
      await p.keyboard.press('Enter')
      for (let i = 0; i < 12; i++) {
        await p.keyboard.press('ArrowDown')
        if (await p.evaluate((l) => document.activeElement.textContent.trim() === l, label)) break
      }
      await p.keyboard.press('Enter')
      await p.waitForSelector('.bkd-card')
    }
    const back = []
    for (const [trigger, label] of [['#tkMark', 'Export as Markdown…'], ['#tkMark', 'Replace from JSON…'], ['#tkMark', 'About bento/talk'], ['#tkSaveMore', 'Set a password…'], ['#tkHelp', 'Keyboard shortcuts'], ['#tkChMenu', 'Browse channels…']]) {
      await choose(trigger, label)
      await p.keyboard.press('Escape')
      const at = await on(p)
      if ('#' + at !== trigger) back.push(`${label}: ${at}`)
    }
    ok(!back.length, `Esc in a dialog opened from a menu puts the focus back on the menu's button (${J(back)})`)

    await choose('#tkMark', 'About bento/talk')
    await p.keyboard.press('Control+,')
    await p.keyboard.press('?')
    const over = await dialogs(p)
    await p.keyboard.press('Escape')
    await p.focus('#tkMark')
    await p.keyboard.press('Control+,')
    const alone = await dialogs(p)
    await p.keyboard.press('Control+,')
    const twice = await dialogs(p)
    await p.keyboard.press('Escape')
    ok(J([over, alone, twice]) === J([['About'], ['Preferences'], ['Preferences']]), `Ctrl+, and ? open nothing over a dialog, and Ctrl+, alone opens Preferences once (${J([over, alone, twice])})`)

    await p.focus('#tkMark'); await p.keyboard.press('?')
    const keys = await p.$$eval('.tk-keylist kbd', (ns) => ns.map((n) => n.textContent))
    const want = ['Ctrl+K', 'Ctrl+Shift+F', 'Ctrl+S', 'Ctrl+,', 'Alt+↓', 'Alt+Shift+↑', 'Ctrl+B', '↑ ↓', '?'].filter((k) => !keys.includes(k))
    const fits = await p.evaluate(() => { const c = document.querySelector('.bkd-card').getBoundingClientRect(), l = document.querySelector('.tk-keylist').getBoundingClientRect(), d = document.querySelector('.bkd-actions').getBoundingClientRect(); return c.bottom <= innerHeight && l.bottom <= d.top + 1 })
    await p.keyboard.press('Escape')
    ok(!want.length && fits, `? lists the talk's keys, whole on the screen (missing ${J(want)}; ${fits})`)
    const doc = docOf(await p.evaluate(() => window.bento.serialize()))
    files.set('/view-only', withDoc({ ...doc, readonly: true, collab: { ...doc.collab, on: false, role: 'reader', ownerPriv: undefined } }))
    files.set('/reading', withDoc({ ...doc, readonly: true, collab: undefined }))
    await p.close()
  })

  // ---- 2. Share on a copy that cannot write -----------------------------------------------------
  for (const [name, path] of [['a view-only copy that is not live', '/view-only'], ['a reading copy', '/reading']]) await part(name, async () => {
    const p = await open(path)
    await p.focus('#tkLive'); await p.keyboard.press('Enter')
    const rows = await p.$$eval('.bkm-open .bkm-item', (ns) => ns.filter((n) => n.getBoundingClientRect().height).map((n) => [n.textContent.trim(), n.getAttribute('aria-disabled') === 'true']))
    ok(J(rows) === J([['Save an invite copy…', true], ['Save a view-only copy…', true], ['Save a reading copy…', false]]), `${name} has Share, with what it can do (${J(rows)})`)
    await p.close()
  })

  // ---- 3. the messages -----------------------------------------------------------------------------
  await part('the messages', async () => {
    const p = await open('/new')
    const [m, last] = await p.evaluate(() => { const ids = [1, 2, 3, 4, 5, 6].map((i) => window.bento.post('message ' + i)); return [ids[2], ids[5]] })
    await p.focus('#tkSearch')
    for (let i = 0; i < 4 && await on(p) !== last; i++) await p.keyboard.press('Tab')
    const first = await on(p)
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowUp')
    ok(first === last && await on(p) === m, `Tab reaches the newest message and ↑ the ones before (${J([first === last, await on(p) === m])})`)
    /** Tab on, inside the message, to one of its controls */
    const to = async (ctl) => { for (let i = 0; i < 24 && await on(p) !== `${m} ${ctl}`; i++) await p.keyboard.press('Tab'); return on(p) }
    const pin = await to('pin'); await p.keyboard.press('Enter')
    const pinned = [await p.evaluate((m) => !!window.bento.doc.pins?.[m], m), await on(p)]
    ok(pin === `${m} pin` && J(pinned) === J([true, `${m} pin`]), `pinned by keyboard, the focus stays on Pin (${J(pinned)})`)
    await p.evaluate((m) => document.querySelector(`[data-id="${m}"]`).focus(), m)
    await to('react'); await p.keyboard.press('Enter'); await to('pick:👍'); await p.keyboard.press('Enter')
    const reacted = [await p.evaluate((m) => Object.keys(window.bento.doc.reacts ?? {}).some((k) => k.startsWith(m)), m), await on(p)]
    ok(J(reacted) === J([true, `${m} react:👍`]), `a reaction given by keyboard, the focus is on it (${J(reacted)})`)

    // Esc on every control of the message, reached by Tab: to the message, then the composer
    const row = () => p.evaluate((m) => document.querySelector(`[data-id="${m}"]`).focus(), m)
    const seen = [], wrong = []
    for (let i = 1; i < 16; i++) {
      await row()
      for (let j = 0; j < i; j++) await p.keyboard.press('Tab')
      const at = await on(p)
      if (!at.startsWith(m + ' ')) break
      seen.push(at.slice(m.length + 1))
      await p.keyboard.press('Escape'); const one = await on(p)
      await p.keyboard.press('Escape'); const two = await on(p)
      if (one !== m || two !== 'tkInput') wrong.push([at, one, two])
    }
    ok(!wrong.length && ['react', 'reply', 'pin', 'edit', 'delete', 'save', 'later', 'react:👍'].every((c) => seen.includes(c)), `Esc on any control of a message goes to the message, and then to the composer (${J([seen, wrong])})`)
    const steps = []
    await row(); await to('react'); await p.keyboard.press('Enter'); await to('pick:👍')
    const picker = () => p.$$eval('.tk-picker', (ns) => ns.length)
    await p.keyboard.press('Escape'); steps.push([await on(p) === `${m} react`, await picker()])
    await p.keyboard.press('Escape'); steps.push([await on(p) === m])
    await to('later'); await p.keyboard.press('Enter'); const menu = await p.$$eval('.tk-later.bkm-open, .tk-later .bkm-menu', (ns) => ns.length)
    await p.keyboard.press('Escape'); steps.push([menu > 0, await on(p) === `${m} later`])
    await p.keyboard.press('Escape'); steps.push([await on(p) === m])
    await to('later'); await p.keyboard.press('Enter'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter')
    steps.push([await on(p) === `${m} later`])
    ok(J(steps) === '[[true,0],[true],[true,true],[true],[true]]', `open reactions, or an open menu, shut first, and a row chosen in the menu leaves the focus on its button (${J(steps)})`)

    const full = []
    for (const key of ['Escape', 'Enter']) {
      await row(); await to('react'); await p.keyboard.press('Enter'); await to('pick-more'); await p.keyboard.press('Enter')
      await p.waitForSelector('.tk-emoji-search')
      if (key === 'Enter') { await p.keyboard.type('rocket'); await p.waitForTimeout(50) }
      await p.keyboard.press(key); await p.waitForTimeout(50)
      full.push([await p.$$eval('.tk-emoji-pop', (ns) => ns.length), await on(p)])
    }
    ok(J(full) === J([[0, `${m} react`], [0, `${m} react`]]) && await p.evaluate((m) => Object.keys(window.bento.doc.reacts).some((k) => k.startsWith(m) && k.includes('🚀')), m), `the full emoji picker, shut or chosen from, gives the focus back to React (${J(full)})`)

    const stop = () => p.$$eval('#tkList > .tk-msg', (ns) => ns.filter((n) => n.tabIndex === 0).map((n) => n.dataset.id))
    await p.focus('#tkInput')
    const from = await stop()
    await p.evaluate((m) => { window.bento.post('one more'); window.bento.edit(m, 'edited'); window.bento.react(m, '🎉'); window.bento.post('and another') }, m)
    const after = await stop()
    ok(J([from, after]) === J([[m], [m]]), `messages arriving, and the message being drawn again, leave the tab stop where the reader was (${J([from[0] === m, after[0] === m])})`)
    const next = await p.evaluate((m) => { const n = document.querySelector(`#tkList [data-id="${m}"]`).nextElementSibling.dataset.id; window.bento.remove(m); return n }, m)
    ok(J(await stop()) === J([next]), 'deleted, the message after it has the stop')
    await p.focus(`#tkList [data-id="${next}"]`); await p.keyboard.press('Escape')
    ok(await on(p) === 'tkInput', 'Esc on a message goes back to the composer')
    await p.close()
  })
  await part('Esc and the arrows', async () => {
    const p = await open('/new')
    const [root, tall] = await p.evaluate(() => { const r = window.bento.post('the root'); window.bento.post('a reply', undefined, r); return [r, window.bento.post(Array.from({ length: 90 }, (_, i) => 'line ' + i).join('\n'))] })
    await p.evaluate(() => window.bento.post('after it'))
    await p.focus(`#tkList [data-id="${tall}"]`)
    await p.evaluate((id) => document.querySelector(`#tkList [data-id="${id}"]`).scrollIntoView({ block: 'start' }), tall)
    await p.waitForTimeout(80)
    const end = () => p.evaluate((id) => Math.round(document.querySelector(`#tkList [data-id="${id}"]`).getBoundingClientRect().bottom - document.getElementById('tkScroll').getBoundingClientRect().bottom), tall)
    const e0 = await end(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(250)
    const mid = [await on(p) === tall, await end() < e0]
    let n = 0; while (await on(p) === tall && n++ < 90) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(15) }
    ok(e0 > 300 && J(mid) === '[true,true]' && n > 3 && n < 90, `↓ on a message taller than the list scrolls it, and goes on to the next at its end (${J([e0, mid, n])})`)

    // a short one that is off the screen: the next press moves on, it does not crawl
    const near = await p.evaluate(() => { const ids = []; for (let i = 0; i < 60; i++) ids.push(window.bento.post('short ' + i)); return ids })
    await p.focus(`#tkList [data-id="${near[50]}"]`)
    await p.evaluate(() => { document.getElementById('tkScroll').scrollTop = 0 }); await p.waitForTimeout(80)
    await p.keyboard.press('ArrowDown'); const a = await on(p)
    await p.evaluate(() => { document.getElementById('tkScroll').scrollTop = 1e6 }); await p.focus(`#tkList [data-id="${near[10]}"]`)
    await p.evaluate(() => { document.getElementById('tkScroll').scrollTop = 1e6 }); await p.waitForTimeout(80)
    await p.keyboard.press('ArrowUp'); const b = await on(p)
    ok(a === near[51] && b === near[9], `from a message off the screen, one press goes to the next (${J([a === near[51], b === near[9]])})`)

    const shut = () => p.$eval('#tkThread', (n) => n.hidden)
    const thread = async () => { await p.locator(`#tkList [data-id="${root}"] .tk-thread-link`).click(); await p.waitForSelector('#tkThread:not([hidden])') }
    await thread(); await p.focus(`#tkList [data-id="${root}"]`); await p.keyboard.press('Escape')
    const beside = [await shut(), await on(p) === root]; await p.keyboard.press('Escape')
    ok(J(beside) === '[true,true]' && await on(p) === 'tkInput', `beside an open thread, Esc on a message closes the thread, and the next one goes to the composer (${J(beside)})`)
    await p.evaluate(() => { window.bento.addChannel('other'); window.bento.archive('c-general') })
    await thread(); await p.focus(`#tkThreadList [data-id="${root}"]`); await p.keyboard.press('Escape')
    ok(await shut() && await on(p) !== 'BODY', `in an archived channel, Esc on a message of the thread closes it (${J([await shut(), await on(p)])})`)
    await p.close()
  })

  // ---- 4. one click --------------------------------------------------------------------------------
  await part('one click', async () => {
    const p = await open('/new')
    await p.evaluate(() => { delete window.showSaveFilePicker; window.showSaveFilePicker = undefined })
    await p.click('#tkTitle'); await p.keyboard.type(' renamed')
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 2500 }).catch(() => null), p.click('#tkSave .tk-label')])
    const title = d && docOf(readFileSync(await d.path(), 'utf8')).title
    await p.click('#tkTitle'); await p.keyboard.type('!'); await p.click('#tkLive .tk-label')
    const share = await p.$$eval('.bkm-open', (ns) => ns.length)
    ok(/ renamed$/.test(title ?? '') && share === 1, `one click on Save, or on Share, is enough after typing in the title (${J([title, share])})`)
    await p.close()
  })

  // ---- 5. a phone ------------------------------------------------------------------------------------
  await part('a phone', async () => {
    const p = await open('/new')
    await p.setViewportSize({ width: 360, height: 740 })
    const back = []
    for (const id of ['#tkSavedOpen', '#tkPrivate']) {
      await p.focus('#tkSide'); await p.keyboard.press('Enter'); await p.waitForTimeout(220)
      await p.focus(id); await p.keyboard.press('Enter'); await p.waitForSelector('.bkd-card'); await p.waitForTimeout(220)
      await p.keyboard.press('Escape'); back.push(await on(p))
    }
    ok(J(back) === '["tkSide","tkSide"]', `a dialog opened from the drawer gives the focus to the drawer's button (${J(back)})`)
    const drawer = () => p.evaluate(() => document.querySelector('.tk-root').classList.contains('tk-side-open'))
    await p.focus('#tkSide'); await p.keyboard.press('Enter'); await p.waitForTimeout(220)
    await p.focus('#tkMark'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape')
    const one = [await drawer(), await on(p)]
    await p.click('#tkMe'); await p.click('.bkd-card input')
    const two = await drawer()
    await p.keyboard.press('Escape'); await p.focus('#tkSide'); await p.keyboard.press('Escape')
    ok(J([one, two, await drawer()]) === J([[true, 'tkMark'], true, false]), `Esc in a menu, and a tap in a dialog, leave the drawer open; Esc then shuts it (${J([one, two])})`)
    await p.focus('#tkSide'); await p.keyboard.press('Enter'); await p.waitForTimeout(220)
    await p.click('#tkAddCh'); await p.click('.bkd-card input'); await p.keyboard.type('made here'); await p.keyboard.press('Enter'); await p.waitForTimeout(250)
    ok(!await drawer() && await p.$eval('#tkChName', (n) => n.textContent.startsWith('#made')), 'a channel made from the drawer is opened, and the drawer goes')
    const out = []
    for (const width of [360, 1200]) for (const loc of ['en', 'de', 'es', 'fr', 'it', 'pt', 'ja']) {
      await p.setViewportSize({ width, height: 740 })
      await p.evaluate((l) => window.bento.i18n.setLocale(l), loc)
      for (const t of ['#tkMark', '#tkLive', '#tkSaveMore', '#tkChMenu', ...(width > 700 ? ['#tkHelp'] : [])]) {
        await p.focus(t); await p.keyboard.press('Enter')
        const bad = await p.evaluate(() => { const m = document.querySelector('.bkm-open > .bkm-menu').getBoundingClientRect(); return m.left < 0 || m.right > innerWidth || [...document.querySelectorAll('.bkm-open .bkm-text')].some((x) => { const r = x.getBoundingClientRect(); return r.right > m.right - 4 || r.left < m.left }) })
        if (bad) out.push(`${width} ${loc} ${t}`)
        await p.keyboard.press('Escape')
      }
    }
    ok(!out.length, `every menu is on the screen with its words inside it, at 360 and 1200 px in seven languages (${J(out)})`)
    await p.close()
  })
  ok(errors.length === 0 && outside.length === 0, `no page error, and nothing left this machine (${J([errors, outside])})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
