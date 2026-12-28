#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Offline mode switched on in one tab, in every other live tab of the browser: built apps.
//
//   npm run build:single --prefix <app>   (all five), then
//   node --no-warnings scripts/test-offline-tabs-browser.mjs [slides|spaces|type|draw|talk …]
//
// Only slides listened to the switch, so a live tab of any other app stayed connected
// and sent what was typed. The switch is slides' own, in its About dialog; the tab it
// must reach is each app's (slides as the control). Every socket goes to the REAL relay
// code in this process (lib/relay-route.mjs) and every other request is refused.
//   - on: the tab hangs up, opens nothing more and says that it is offline; what is
//     written meanwhile stays here, in the file too;
//   - off: it connects again, and the other person gets it;
//   - stopped sharing: neither connects it;
//   - a live show: the presenter and the audience are told.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-offline-tabs-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const world = relayWorld()
/** the button that says how this tab is connected; how sharing is started and stopped */
const APPS = {
  slides: { says: '.ed-btn-share', start: [['Not sharing yet', 'Share'], ['Go live']], stop: [['Live', 'Share'], ['Stop sharing']] },
  spaces: { says: '.sp-live', start: [['Share', 'Not sharing yet'], ['Go live']], stop: [['Live', 'Share'], ['Stop sharing']] },
  type: { says: '.tc-share-btn', start: [['Share', 'Not sharing yet'], ['Go live']], stop: [['Live', 'Share'], ['Stop sharing']] },
  draw: { says: '.d-share-btn', start: [['Share'], ['Start sharing'], ['Done']], stop: [['Share', 'Live'], ['Stop sharing'], ['Done']] },
  talk: { says: '#tkLive', start: [['Share'], ['Start live session']], stop: [['Share'], ['Stop sharing']] },
}
const shell = (app) => { const d = join(root, app, 'dist-single'); return existsSync(d) && join(d, readdirSync(d).find((f) => f.endsWith('.html'))) }
let n = 0

/** one person's browser */
async function person(name) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  await world.attach(ctx, name)
  await ctx.addInitScript(() => { delete window.showSaveFilePicker })
  return ctx
}
async function tab(ctx, at) {
  const p = await ctx.newPage()
  p.on('dialog', (d) => d.accept())
  await p.goto(pathToFileURL(at).href)
  await p.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p.waitForTimeout(500)
  return p
}
const open = (who) => world.open().filter((s) => s.tag === who).length
const tried = (who) => world.log.sockets.filter((s) => s.tag === who).length
const until = async (f, ms = 6000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await f()) return true; await new Promise((r) => setTimeout(r, 40)) } return !!await f() }
const says = (p, sel) => p.evaluate((sel) => { const b = document.querySelector(sel); return b ? [b.innerText.trim(), b.title].join(' / ') : 'no button' }, sel)
async function press(p, steps) {
  await p.bringToFront()
  for (const [i, names] of steps.entries()) {
    const hit = await p.evaluate(([names, next]) => {
      const all = [...document.querySelectorAll('button,[role=menuitem],[role=button]')].filter((b) => b.offsetParent !== null)
      if (next && all.some((b) => next.some((s) => (b.textContent || '').trim().startsWith(s)))) return true // the panel is open already
      for (const s of names) { const b = all.find((b) => [(b.textContent || '').trim(), b.getAttribute('aria-label') || '', b.title || ''].some((l) => l.startsWith(s))); if (b) { b.click(); return true } }
      return false
    }, [names, i === 0 ? steps[1] : null])
    if (!hit) throw new Error(`no button: ${names.join(' / ')}`)
    await p.waitForTimeout(350)
  }
  await p.keyboard.press('Escape'); await p.waitForTimeout(400)
}
async function save(p) {
  await p.bringToFront()
  const got = p.waitForEvent('download', { timeout: 9000 }).catch(() => null)
  await p.keyboard.press('ControlOrMeta+s')
  let d = await Promise.race([got, p.waitForTimeout(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got }
  if (!d) return null
  const file = join(dir, `${++n}.bento.html`)
  await d.saveAs(file); return file
}
const rename = (p, title) => p.evaluate((title) => { window.bento.loadDoc(JSON.stringify({ ...JSON.parse(JSON.stringify(window.bento.doc)), title })) }, title)
const title = (p) => p.evaluate(() => window.bento.doc.title)

/** the switch, in the About dialog of a slides tab in the same browser */
async function switchIn(ctx) {
  const p = await tab(ctx, shell('slides'))
  return async (on) => {
    await p.bringToFront()
    if (!await p.evaluate(() => !!document.querySelector('.ed-about-overlay'))) {
      await p.evaluate(() => document.querySelector('.ed-topbar [data-cmd="preferences"]').click())
      await p.waitForSelector('.ed-about-auto', { timeout: 4000 })
    }
    const box = p.locator('label.ed-about-auto', { hasText: 'Offline mode' }).locator('input')
    if (await box.isChecked() !== on) await box.click()
    return p
  }
}

const want = process.argv.slice(2)
try {
  for (const [app, how] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    if (!shell(app) || !shell('slides')) { ok(false, `${app}: not built`); continue }
    console.log(`\n${app}`)
    const me = `${app}-me`, you = `${app}-you`
    const mine = await person(me), yours = await person(you)
    try {
      const flip = await switchIn(mine)
      const first = await tab(mine, shell(app)), file0 = await save(first); await first.close()
      const A = await tab(mine, file0); await press(A, how.start); await until(() => open(me) === 1)
      const file = await save(A), B = await tab(yours, file)
      await until(async () => open(you) === 1 && /live/i.test(await says(B, how.says)))
      await rename(A, 'before'); const heard = await until(async () => await title(B) === 'before')
      ok(open(me) === 1 && heard, `live, and heard by the other person (${open(me)})`)

      await flip(true)
      const quick = await until(() => open(me) === 0, 1000), label = await says(A, how.says), k = tried(me)
      ok(quick, `offline mode switched on in a slides tab: hung up (${open(me)} open)`)
      ok(/offline/i.test(label) && !/connecting|\blive\b/i.test(label.replace(/Live session/, '')), `and it says so (“${label}”)`)
      await rename(A, 'written offline'); await A.waitForTimeout(2500)
      const kept = await save(A)
      ok(await title(B) === 'before' && tried(me) === k && open(me) === 0, `what is written then reaches nobody, and nothing is tried (${await title(B)}; ${tried(me) - k})`)
      ok(!!kept && readFileSync(kept, 'utf8').includes('written offline'), 'it is in the file that is saved')
      const label2 = await says(A, how.says)
      ok(/offline/i.test(label2) && !/connecting/i.test(label2), `it goes on saying so (“${label2}”)`)

      await flip(false)
      ok(await until(() => open(me) === 1, 3000) && await until(async () => await title(B) === 'written offline'), 'switched off: connected again, and the other person gets it')
      ok(await until(async () => !/offline|connecting/i.test(await says(A, how.says)), 2000), `and it says that too (“${await says(A, how.says)}”)`)

      // a tab opened meanwhile, from a shared file and from another document that nobody shared
      await A.close(); await until(() => open(me) === 0); const blank = await tab(mine, shell(app)), alone = await save(blank); await blank.close(); await flip(true)
      const late = await tab(mine, kept), own = await tab(mine, alone), was = [await says(late, how.says), await says(own, how.says)], k2 = tried(me)
      ok(tried(me) === k2 && was.every((s) => app === 'talk' || /offline/i.test(s)), `opened while it is on: nothing is tried, and it says so (${was.map((s) => `“${s}”`).join(', ')})`)
      await flip(false)
      ok(await until(() => open(me) === 1, 3000) && await until(async () => !/offline|connecting/i.test(await says(late, how.says)), 3000), `switched off: the shared one connects (${open(me)}; “${await says(late, how.says)}”)`)
      ok(!/offline/i.test(await says(own, how.says)) && !await own.evaluate(() => window.bento.doc.collab.on), `the other one does not, and no longer says offline (“${await says(own, how.says)}”)`)
      await own.close()
      const A2 = late
      if (app === 'slides') {
        // its own switch on, another tab's off
        const box = async (p) => { await p.bringToFront(); if (!await p.evaluate(() => !!document.querySelector('.ed-about-overlay'))) await p.evaluate(() => document.querySelector('.ed-topbar [data-cmd="preferences"]').click()); await p.waitForSelector('.ed-about-auto'); return p.locator('label.ed-about-auto', { hasText: 'Offline mode' }).locator('input') }
        await (await box(A2)).click(); const cut = await until(() => open(me) === 0, 1000); await A2.keyboard.press('Escape'); await A2.waitForTimeout(300)
        const other = await tab(mine, shell('slides')); await (await box(other)).click()
        ok(cut && await until(() => open(me) === 1, 3000) && await until(async () => /live/i.test(await says(A2, how.says))), `switched on in this very tab and off in another: connected again (“${await says(A2, how.says)}”)`)
        await other.close()
      }

      await press(A2, how.stop); await until(() => open(me) === 0)
      const stopped = tried(me)
      await flip(true); await A2.waitForTimeout(300); await flip(false); await A2.waitForTimeout(2000)
      ok(tried(me) === stopped && open(me) === 0, `sharing stopped: switching it on and off connects nothing (${tried(me) - stopped})`)
    } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
    await mine.close(); await yours.close()
  }
  if ((!want.length || want.includes('slides')) && shell('slides')) {
    console.log('\na live show')
    const mine = await person('presenter'), yours = await person('audience')
    try {
      const flipMine = await switchIn(mine), flipYours = await switchIn(yours)
      const p = await tab(mine, shell('slides'))
      const got = p.waitForEvent('download', { timeout: 15000 })
      await p.bringToFront(); await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.title.startsWith('Not sharing yet')).click()); await p.waitForTimeout(300)
      await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Audience copy…')).click())
      const file = join(dir, 'audience.bento.html'); await (await got).saveAs(file)
      await p.keyboard.press('Escape')
      const popup = p.waitForEvent('popup', { timeout: 8000 })
      await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Slideshow/.test(b.textContent.trim() || b.title)).click())
      await p.waitForSelector('.bento-present-overlay'); await p.waitForTimeout(900); await p.keyboard.press('s')
      const speaker = await popup; await speaker.waitForSelector('[data-nav="live"]'); await speaker.waitForTimeout(300)
      const nav = (k) => speaker.evaluate((k) => document.querySelector(`[data-nav="${k}"]`).click(), k)
      const said = () => speaker.evaluate(() => document.querySelector('.sv-bcast-said')?.textContent ?? '')
      const a = await tab(yours, file); await a.waitForSelector('.bento-present-overlay')
      const card = () => a.evaluate(() => { const c = document.querySelector('.bento-show-card'); return c && !c.hidden ? c.textContent : '' })
      const at = () => a.evaluate(() => [...document.querySelectorAll('.bento-present-overlay .slides > section')].findIndex((x) => x.classList.contains('present')))
      await until(async () => /Waiting/.test(await card()))
      await flipYours(true); const w1 = await until(async () => /offline mode/i.test(await card()), 1000); await flipYours(false)
      ok(w1 && await until(async () => /Waiting/.test(await card()), 1500), `an audience waiting for the show: told of both (“${await card()}”)`)
      await nav('live'); await until(async () => await card() === '', 12000)
      await nav('next'); ok(await until(async () => await at() === 1 && await card() === ''), `the audience follows (slide ${await at() + 1})`)

      await flipYours(true)
      ok(await until(() => open('audience') === 0, 1000) && /offline mode/i.test(await card()), `offline mode in the audience's browser: hung up, and it says so (“${await card()}”)`)
      await nav('next'); await a.waitForTimeout(700); const held = await at()
      await flipYours(false)
      ok(held === 1 && await until(async () => await at() === 2 && await card() === ''), `off again: it is where the presenter is, and no longer says so (slide ${await at() + 1}; “${await card()}”)`)

      await flipMine(true)
      ok(await until(() => open('presenter') === 0, 1000) && await until(async () => /offline mode/i.test(await said()), 1000), `in the presenter's browser: hung up, and the speaker view says so (“${await said()}”)`)
      await nav('prev'); await a.waitForTimeout(700); const still = await at()
      await flipMine(false)
      ok(still === 2 && await until(async () => await at() === 1) && await said() === '', `off again: the audience follows (slide ${await at() + 1}; “${await said()}”)`)

      // the network is lost first, then the switch, then the switch is off and the network still lost
      world.unreachable = () => true; for (const s of world.open()) s.cut()
      const l1 = await until(async () => /Connection lost/.test(await said())); await flipMine(true)
      const l2 = await until(async () => /offline mode/i.test(await said()), 1000); await flipMine(false)
      ok(l1 && l2 && await until(async () => /Connection lost/.test(await said()), 1500), `the network lost before the switch, and still after it: it says each (“${await said()}”)`)
      world.unreachable = null
      ok(await until(async () => await said() === '' && open('presenter') === 1, 15000), 'and nothing, once the show is back')
    } catch (e) { ok(false, `the show: ${String(e.message).split('\n')[0]}`) }
    await mine.close(); await yours.close()
  }
  ok(world.log.other.length === 0, 'no socket went anywhere else')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
