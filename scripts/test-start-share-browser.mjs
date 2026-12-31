#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// How a new user begins, and the top bar they meet: the same in slides, spaces
// and dash.
//
//   npm run build:single --prefix slides   (and spaces, dash)
//   node scripts/test-start-share-browser.mjs [slides|spaces|dash …]
//
// 1. The untouched example says that it is one, in a line that covers nothing,
//    and "Start empty" gives one blank slide / page / spreadsheet without a
//    question; one ⌘Z brings the example back. The line goes with the first
//    change and is never in a file that somebody saved.
// 2. Share and Save carry their words where there is room, only their signs
//    where there is not, and no width or language pushes a button out.
// 3. The list under Share has one order and one set of signs.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let checks = 0, failures = 0
const ok = (cond, msg) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
const APPS = {
  slides: { search: 'ControlOrMeta+k', x: 'ed', file: 'Bento_Slides', bar: '.ed-topbar', title: '.ed-title', share: '.ed-btn-share', save: '.ed-split > .ed-btn', more: '.ed-topbar > .ed-dropdown:last-child > .ed-btn',
    rows: '.ed-share-pop .ed-share-btn', menu: '.ed-file > .ed-btn, .ed-file > button', item: '[data-cmd="start-scratch"]',
    list: ['Invite to edit…', 'View-only copy…', 'Present-only file…', 'Audience copy…', 'Template…', 'Go live'] },
  spaces: { search: 'ControlOrMeta+Shift+p', x: 'sp', file: 'Bento_Spaces', bar: '.sp-bar', title: '.sp-doctitle', share: '.sp-live', save: '.sp-primary', more: '.sp-more',
    rows: '.sp-people .sp-paction', menu: '.sp-savemenu', item: 'text="Start empty"',
    list: ['Invite to edit…', 'View-only copy…', 'Save a reading copy…', 'Go live'] },
  dash: { search: 'ControlOrMeta+Shift+p', x: 'dx', file: 'Bento_Dash', bar: '.dx-bar', title: '.dx-title', share: '.dx-share', save: '.dx-btn-save', more: '.dx-more-trig',
    rows: '.dx-share-pop .dx-paction', menu: '.dxs-caret', item: '.dxs-item:has-text("Start empty")',
    list: ['Invite to edit…', 'View-only copy…', 'Save a reading copy…', 'Go live'] },
}
const want = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), 'start-share-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const signs = {}

async function open(path, { w = 1280, h = 800, locale = 'en' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const p = await ctx.newPage(), errors = [], asked = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.answer = true
  p.on('dialog', (d) => { asked.push(d.message()); return p.answer ? d.accept() : d.dismiss() })
  await p.goto('file://' + path)
  await p.waitForFunction(() => window.bento?.doc)
  await p.waitForTimeout(500)
  return { p, errors, asked, close: () => ctx.close() }
}
/** What of the document is content, keys in one order: not who it is, when, or
 *  spaces' day log. (A dataset that comes back names its columns in a formula
 *  as they are called, not by id: the same formula.) */
const content = (p) => p.evaluate(() => {
  const { modified, collab, trail, ...d } = JSON.parse(JSON.stringify(window.bento.doc))
  const col = d.sheets?.[0].columns?.find((c) => c.formula)
  if (col) for (const c of d.sheets[0].columns) col.formula = col.formula.replace(new RegExp(`\\b${c.id}\\b`, 'g'), c.name)
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v
  return JSON.stringify(sorted(d))
})
const parts = (p) => p.evaluate(() => { const d = window.bento.doc; return (d.slides ?? d.pages ?? d.sheets).map((x) => ({ kind: x.kind, title: x.title ?? x.name, n: (x.elements ?? x.blocks ?? Object.keys(x.cells ?? { some: 1 })).length })) })
const who = (p) => p.evaluate(() => { const d = window.bento.doc; return JSON.stringify([d.docId, d.theme, d.collab?.room]) })
const named = (p) => p.evaluate(() => window.bento.doc.title)

try {
  for (const [app, a] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const shell = join(root, app, 'dist-single', `${a.file}.bento.html`), line = `.${a.x}-startline`
    const row = async (name, fn) => {
      console.log(`\n${app}: ${name}\n`)
      try { await fn() } catch (e) { ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) }
    }

    await row('the untouched example', async () => {
      const { p, errors, asked, close } = await open(shell)
      await p.waitForTimeout(3500) // whatever the app does by itself after opening is no change
      ok(await p.locator(line).count() === 1, 'the line is there, and stays while nobody changes anything')
      ok(await p.locator(line).evaluate((e) => e.innerText.replace(/\s+/g, ' ').trim()) === 'This is an example to play with. Start empty Keep it', 'in the words of all three')
      ok(await p.locator(line).evaluate((e) => {
        const r = e.getBoundingClientRect()
        return Math.abs(r.bottom - innerHeight) < 1 && [...e.parentElement.children].every((s) => s === e || !s.getBoundingClientRect().height || s.getBoundingClientRect().bottom <= r.top + 0.5)
      }), 'at the foot of the window, over nothing')
      const before = await content(p), id = await who(p)
      await p.locator(`${line} [data-start="empty"]`).click()
      await p.waitForTimeout(400)
      const now = await parts(p)
      ok(asked.length === 0, `Start empty asks nothing (${asked})`)
      ok(now.length === 1 && (app !== 'dash' || (now[0].kind === 'canvas' && now[0].n === 0)) && (app !== 'slides' || now[0].n === 0), `and leaves one blank ${{ slides: 'slide', spaces: 'page', dash: 'spreadsheet' }[app]} (${JSON.stringify(now)})`)
      ok(await who(p) === id, 'theme, identity and keys are as they were')
      const name = app === 'dash' ? 'Untitled workbook' : 'Untitled'
      ok(await named(p) === name && await p.locator(a.title).inputValue() === name && (await p.title()).startsWith(name), `the example's name is gone with it: "${await named(p)}"`)
      if (app === 'slides') ok(await p.evaluate(() => { const [r, g, b] = getComputedStyle(document.querySelector('.ed-canvas-wrap .bento-slide')).backgroundColor.match(/\d+/g).map(Number); return Math.min(r, g, b) > 220 }), 'a light slide, not one in the dark dress of the example')
      ok(await p.locator(line).count() === 0, 'the line is gone')
      if (app === 'spaces') {
        await p.keyboard.type('My first page')
        ok((await p.locator('[data-page-title]').innerText()).trim() === 'My first page', 'the caret is in the title')
        await p.keyboard.press('ControlOrMeta+z')
      }
      if (app === 'dash') {
        await p.keyboard.type('7'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
        ok((await parts(p))[0].n === 1, 'the next key types into A1')
        await p.keyboard.press('ControlOrMeta+z')
      }
      await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(400)
      ok(await content(p) === before && await p.locator(a.title).inputValue() === await named(p), `one ⌘Z brings the example back, its name in the bar too (${await p.locator(a.title).inputValue()})`)
      ok(errors.length === 0, `no page errors ${errors}`)
      await close()
    })

    await row('Keep it, a first change, and a saved file', async () => {
      let s = await open(shell)
      const before = await content(s.p)
      await s.p.locator(`${line} [data-start="keep"]`).click()
      ok(await s.p.locator(line).count() === 0 && await content(s.p) === before, 'Keep it takes the line away and nothing else')
      await s.close()
      s = await open(shell)
      await s.p.locator(a.title).fill('Mine'); await s.p.locator(a.title).press('Tab'); await s.p.waitForTimeout(900)
      ok(await s.p.locator(line).count() === 0, 'the first change takes it away')
      const html = await s.p.evaluate(() => window.bento.serialize())
      await s.close()
      const saved = join(dir, `${app}-saved.bento.html`), template = join(dir, `${app}-template.bento.html`)
      writeFileSync(saved, html)
      writeFileSync(template, html.replace(/("docId":"[^"]*")/, '$1,"template":true'))
      ok(!html.includes(`<div class="${a.x}-startline`) && !/"example"|"starter":/.test(html.slice(html.indexOf('id="bento-doc"'), html.indexOf('id="bento-doc"') + 400)), 'nothing about it is in the file')
      for (const [what, f] of [['a saved file', saved], ['a template', template]]) {
        s = await open(f)
        ok(await s.p.locator(line).count() === 0, `${what} has no such line`)
        if (f === saved) {
          // somebody's work: the same command, which asks first here
          const had = await content(s.p)
          for (const answer of [false, true]) {
            s.p.answer = answer
            await s.p.locator(a.menu).first().click(); await s.p.waitForTimeout(200)
            const item = s.p.locator(a.item).last()
            if (!answer) { const name = (await item.innerText()).trim(); ok(name.startsWith('Start empty') && !name.startsWith('Start empty…'), `its menu has "Start empty" (${name.slice(0, 40).replace(/\s+/g, ' ')})`) }
            await item.click(); await s.p.waitForTimeout(400)
            if (!answer) ok(s.asked.length === 1 && await content(s.p) === had, `it asks before it replaces somebody's work, and No changes nothing (${s.asked})`)
            else ok((await parts(s.p)).length === 1 && await named(s.p) === 'Mine', `Yes leaves one, and somebody's name for it stays (${await named(s.p)})`)
          }
        }
        await s.close()
      }
      s = await open(shell)
      await s.p.keyboard.press(a.search); await s.p.waitForTimeout(300)
      await s.p.keyboard.type('Start empty'); await s.p.waitForTimeout(300)
      ok(await s.p.evaluate(() => [...document.querySelectorAll('[role=option], .sp-pal-row, .ed-pal-row')].some((e) => e.getBoundingClientRect().height && e.textContent.includes('Start empty'))), `the command search (${a.search}) finds it by this name`)
      await s.p.keyboard.press('Enter'); await s.p.waitForTimeout(500)
      ok((await parts(s.p)).length === 1 && s.asked.length === 0, 'and runs it')
      await s.close()
    })

    // Each was red before its mend: the line stood over a deck that could not be read (slides);
    // the panel opened beneath the menu (slides); a formula that cannot be entered went unasked (dash).
    if (app === 'slides') await row('no example, and no panel out of sight', async () => {
      const bad = join(dir, 'damaged.html')
      writeFileSync(bad, readFileSync(shell, 'utf8').replace(/(<script[^>]*id="bento-doc"[^>]*>)[^<]*/, (_, tag) => tag + '{"format":"bento/slides","slides":[{'))
      let s = await open(bad)
      ok(await s.p.locator('.ed-startline').count() === 0, 'a deck that cannot be read is not called an example')
      await s.close()
      s = await open(shell, { w: 390 })
      await s.p.locator(a.more).first().click(); await s.p.waitForTimeout(200)
      await s.p.locator('.ed-menu button:visible', { hasText: 'Format' }).first().click(); await s.p.waitForTimeout(500)
      ok(await s.p.locator('.ed-dropdown.ed-phone-only.open').count() === 0, 'Format in ⋯ closes the menu')
      ok(await s.p.evaluate(() => { const r = document.querySelector('.ed-props').getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + 60); return !!e?.closest('.ed-props') }), 'and the panel is on top')
      await s.close()
    })
    if (app === 'dash') await row('what is being typed is asked about', async () => {
      const s = await open(shell)
      s.p.answer = false
      await s.p.evaluate(() => { window.had = JSON.stringify(window.bento.doc.sheets.length) })
      await s.p.locator('.dx-tab', { hasText: 'Welcome' }).first().click(); await s.p.waitForTimeout(300)
      await s.p.locator('.dg-table').first().click({ position: { x: 300, y: 300 } }); await s.p.waitForTimeout(150)
      await s.p.keyboard.type('=A11+'); await s.p.waitForTimeout(150)
      await s.p.locator('[data-start=empty]').click(); await s.p.waitForTimeout(400)
      ok(s.asked.length === 1, `a formula that cannot be entered yet: it asks (${s.asked})`)
      ok(await s.p.evaluate(() => window.had === JSON.stringify(window.bento.doc.sheets.length)), 'and No keeps the workbook')
      await s.close()
    })

    // Each was red before: the focus was nowhere, and the description said the name is kept.
    await row('Keep it with the keyboard, and what the menu says of Start empty', async () => {
      const s = await open(shell), before = await content(s.p)
      await s.p.locator('[data-start=keep]').focus(); await s.p.keyboard.press('Enter'); await s.p.waitForTimeout(300)
      const at = await s.p.evaluate((sel) => { const e = document.activeElement; return { in: e !== document.body && !!e.closest(sel), what: `${e.tagName} ${e.className}` } }, { slides: '.ed-stage', spaces: '[data-page-title]', dash: '.dg-table' }[app])
      ok(at.in, `Keep it: the focus is on the ${{ slides: 'slide', spaces: 'page', dash: 'sheet' }[app]} (${at.what})`)
      ok(await content(s.p) === before, 'and the example is as it was')
      await s.p.locator(a.menu).first().click(); await s.p.waitForTimeout(200)
      const says = await s.p.locator(a.item).last().evaluate((e) => (e.closest('button') ?? e).title)
      ok(/^Replace every \w+ with one \w+ \w+\. ⌘Z brings everything back\.$/.test(says), `and Start empty says what is true of every document (${says})`)
      await s.close()
    })

    // Red on the base: three apps, three names for each of these two.
    await row('one name each for a password and for a new file', async () => {
      const fresh = `Save as new ${{ slides: 'deck', spaces: 'space', dash: 'workbook' }[app]}…`, lock = 'Set a password…'
      const shown = (p) => p.evaluate(() => [...document.querySelectorAll('[role=option], .sp-pal-row, .ed-pal-row')].filter((e) => e.getBoundingClientRect().height).map((e) => e.textContent.trim()))
      const s = await open(shell)
      s.p.answer = false
      await s.p.locator(app === 'slides' ? '.ed-split-caret' : a.menu).first().click(); await s.p.waitForTimeout(200)
      const menu = await s.p.evaluate((x) => [...document.querySelectorAll(`.${x}-menu button, .dxs-menu button, .bkm-menu button`)].filter((e) => e.getBoundingClientRect().height).map((e) => e.innerText.trim().split('\n')[0]), a.x)
      ok(menu.includes(fresh) && menu.includes(lock), `Save ▾ has "${fresh}" and "${lock}" (${menu.join(' | ')})`)
      await s.p.keyboard.press('Escape'); await s.p.waitForTimeout(200)
      const kind = fresh.split(' ').pop().slice(0, -1)
      for (const [typed, want] of [[fresh.slice(0, -1), fresh], [`duplicate as new ${kind}`, fresh], ['save with password', lock], ['encrypt with password', lock]]) {
        await s.p.keyboard.press(a.search); await s.p.waitForTimeout(250)
        await s.p.keyboard.type(typed); await s.p.waitForTimeout(250)
        const first = (await shown(s.p))[0] ?? ''
        ok(first.includes(want), `"${typed}" finds it first (${first})`)
        if (typed.startsWith('encrypt')) {
          await s.p.keyboard.press('Enter'); await s.p.waitForTimeout(400)
          ok(s.asked.length === 1 || await s.p.locator('input[type=password]:visible').count() === 2, 'and Enter asks for the password')
        } else { await s.p.keyboard.press('Escape'); await s.p.waitForTimeout(150) }
      }
      ok(!s.errors.length, `no page error (${s.errors})`)
      await s.close()
    })

    await row('the bar at every width, in three languages', async () => {
      for (const locale of ['en', 'de', 'ja']) for (const w of [1440, 1280, 1024, 820, 390]) {
        const { p, close } = await open(shell, { w, locale })
        const m = await p.evaluate((a) => {
          const bar = document.querySelector(a.bar), box = (e) => e.getBoundingClientRect()
          const seen = [...bar.querySelectorAll('button')].filter((b) => box(b).width > 0 && !b.closest('.ed-menu, .dx-menu, .bkm-list'))
          const word = (sel) => { const b = seen.find((x) => x.matches(sel)); return b && b.innerText.replace(/[^\p{L}]/gu, '') }
          return { ends: Math.round(box(seen.find((x) => x.matches(a.save))).width), dots: getComputedStyle(bar.querySelector(a.title)).textOverflow, share: word(a.share), save: word(a.save), title: Math.round(box(bar.querySelector(a.title)).width),
            out: seen.filter((b) => box(b).right > innerWidth + 1 || box(b).left < -1).map((b) => b.title || b.className),
            rows: new Set(seen.map((b) => Math.round((box(b).top + box(b).bottom) / 8))).size, height: box(bar).height,
            line: box(document.querySelector(`.${a.x}-startline`)).height, page: document.documentElement.scrollWidth <= innerWidth }
        }, a)
        const words = m.save !== '' && m.save !== undefined
        ok(!m.out.length && m.height < 60 && m.page && m.line < 60, `${locale} ${w}: every button on the screen, one row, the line too (${m.out.join(', ') || 'none out'}; ${Math.round(m.height)}, ${Math.round(m.line)} px)`)
        ok(m.share === undefined || (m.share !== '') === words, `${locale} ${w}: Share and Save both with their word, or neither (${m.share ?? 'in ⋯'} / ${m.save || 'sign'})`)
        if (words) ok(m.title >= 120, `${locale} ${w}: and the title keeps its room (${m.title})`)
        if (locale === 'en' && w === 1280) ok(words, 'at 1280 both have their word')
        if (w === 390) ok(!words && m.title >= 80 && m.dots === 'ellipsis' && m.ends === 44, `${locale} 390: only the signs, Save 44 px wide, and ${m.title} px for the title, cut with dots`)
        await close()
      }
    })

    await row('the list under Share', async () => {
      const { p, close } = await open(shell)
      const tip = await p.locator(a.share).first().getAttribute('title')
      ok(tip === 'Share — invite people to edit, send view-only copies, see who’s here', `the tooltip of all three (${tip})`)
      ok(/^Save — (rewrite this file in place|download an updated copy)/.test(await p.locator(a.save).first().getAttribute('title')), 'and Save’s')
      await p.locator(a.share).first().click(); await p.waitForTimeout(400)
      const word = await p.locator(a.share).first().evaluate((b) => b.innerText.trim())
      ok(/Share/.test(word), 'the word stays while its list is open')
      const said = await p.evaluate(() => document.querySelector('.ed-share-pop, .sp-people, .dx-share-pop').innerText)
      ok(said.includes('Sending this file as it is connects nobody. To work together, send a copy from “Invite to edit…”.\n') && said.includes('Nothing leaves this file until you share it.') && !/start a session/.test(said), 'one text says what holds until it is shared')
      const list = () => p.locator(a.rows).evaluateAll((bs) => bs.filter((b) => b.offsetWidth).map((b) => [(b.getAttribute('aria-label') || b.querySelector('.ed-mi-name, .dx-mi-name, .sp-paction-name')?.textContent || b.innerText).split('\n')[0].trim(), b.querySelector('svg')?.innerHTML]))
      const l = await list()
      ok(JSON.stringify(l.map((r) => r[0])) === JSON.stringify(a.list), `never shared: ${l.map((r) => r[0]).join(' · ')}`)
      for (const [name, sign] of l) {
        const had = signs[name] ??= { sign, app }
        // spaces draws its eye and its book in its own icon set everywhere
        if (had.app !== app && name !== 'View-only copy…') ok(had.sign === sign, `${name} has the sign it has in ${had.app}`)
      }
      await close()
      // shared once, then stopped: only now is there access to reset
      const s = await open(shell)
      await s.p.evaluate(() => { const c = window.bento.doc.collab; if (c) { c.on = false; delete c.shared } })
      await s.p.locator(a.share).first().click(); await s.p.waitForTimeout(400)
      const after = await s.p.locator(a.rows).evaluateAll((bs) => bs.filter((b) => b.offsetWidth).map((b) => b.innerText.split('\n')[0].trim()))
      ok(after.at(-1) === 'Reset access…', `once shared, Reset access… is last (${after.join(' · ')})`)
      await s.close()
    })
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
