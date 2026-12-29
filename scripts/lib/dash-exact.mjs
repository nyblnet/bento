// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT IS ON SCREEN IS WHAT A FULL CALCULATION GIVES, after every step of a browser rig.
//
//   const browser = await chromium.launch(…)
//   await watchScreen(browser)                    before the first page; closing the browser says what was found
//
// After each click and each key on a watched page (a row put in, deleted, hidden; undo, redo; what a colleague
// did meanwhile), when the workbook is another than at the last look, the same workbook is opened from nothing
// in a page of its own and the text of every formula cell that both show is compared. A page may take a moment
// to calculate; what is still wrong after three seconds is wrong.

import { fileURLToPath, pathToFileURL } from 'node:url'

const READ = () => {
  const doc = window.bento?.doc
  if (!doc || document.querySelector('.dg-editing') || !(localStorage.getItem('bento-lang') ?? 'en').startsWith('en') || navigator.language !== 'en-US') return null // (another language writes a number another way)
  const tab = document.querySelector('.dx-tab[aria-selected="true"]')?.dataset.sheet, s = doc.sheets.find((x) => x.id === tab) ?? doc.sheets[0]
  const at = document.querySelector('.dg-scroll'), out = {}
  if (s?.kind !== 'canvas') return null
  for (const e of document.querySelectorAll('.dg-sizer .dg-cell[data-key]')) { const f = s.cells?.[e.dataset.key]?.f; if (typeof f === 'string' && !/\b(NOW|TODAY|RAND\w*)\s*\(/i.test(f)) out[e.dataset.key] = e.innerText.trim() }
  return { tab: s.id, top: at?.scrollTop ?? 0, left: at?.scrollLeft ?? 0, out }
}
let patched = false
const looks = new Map() // page → what to do after a step

export async function watchScreen(browser) {
  const url = pathToFileURL(process.env.DASH_SHELL ?? fileURLToPath(new URL('../../dash/dist-single/Bento_Dash.bento.html', import.meta.url))).href
  const exact = await exactly(browser, url), make = browser.newContext.bind(browser), close = browser.close.bind(browser)
  browser.newContext = async (...x) => { const ctx = await make(...x); await ctx.addInitScript(() => { window.bentoCalcCheck = true }); ctx.on('page', (p) => exact.watch(p)); return ctx }
  browser.close = async (...x) => {
    const bad = await exact.wrong().catch((e) => [String(e)])
    console.log(`  ${bad.length ? 'FAIL ' : 'ok   '} ${exact.said()}${bad.length ? `\n        ${bad.slice(0, 8).join('\n        ')}` : ''}`)
    if (bad.length) { process.exitCode = 1; const exit = process.exit; process.exit = () => exit.call(process, 1) }
    return close(...x)
  }
  return exact
}

async function exactly(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 }, locale: 'en-US' })
  await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const fresh = await ctx.newPage(), bad = []
  let n = 0, cells = 0, busy = Promise.resolve()
  await fresh.goto(url); await fresh.waitForFunction(() => window.bento?.doc)
  const look = async (page) => {
    if (page.isClosed()) return
    const json = await page.evaluate(() => { const d = window.bento?.doc, j = d && JSON.stringify(d.sheets) + JSON.stringify(d.names ?? null); if (!j || j === window.__lookedAt) return null; window.__lookedAt = j; const { collab: _c, ...rest } = d; return JSON.stringify({ ...rest, docId: 'fresh' }) }).catch(() => null)
    if (!json) return
    const shown = await page.evaluate(READ).catch(() => null)
    if (!shown || !Object.keys(shown.out).length) return
    await fresh.evaluate((j) => window.bento.loadDoc(j), json)
    await fresh.locator(`.dx-tab[data-sheet="${shown.tab}"]`).click()
    await fresh.evaluate(([t, l]) => { const e = document.querySelector('.dg-scroll'); if (e) { e.scrollTop = t; e.scrollLeft = l } }, [shown.top, shown.left])
    n++
    let off = []
    for (const until = Date.now() + 3000; ;) {
      const a = await page.evaluate(READ).catch(() => null), b = await fresh.evaluate(READ)
      if (!a || !b || a.tab !== shown.tab) return // (it has gone on: the next step looks again)
      const keys = Object.keys(a.out).filter((k) => k in b.out)
      off = keys.filter((k) => a.out[k] !== b.out[k]).map((k) => `${k} shows “${a.out[k]}”, calculated from nothing “${b.out[k]}”`)
      if (!off.length) { cells += keys.length; return }
      if (Date.now() > until || await page.evaluate(() => JSON.stringify(window.bento.doc.sheets) + JSON.stringify(window.bento.doc.names ?? null) !== window.__lookedAt).catch(() => true)) break
      await page.waitForTimeout(60)
    }
    if (await page.evaluate(() => JSON.stringify(window.bento.doc.sheets) + JSON.stringify(window.bento.doc.names ?? null) === window.__lookedAt).catch(() => false)) bad.push(...off)
  }
  return {
    watch(page) {
      looks.set(page, () => (busy = busy.then(() => look(page)).catch((e) => { bad.push(`could not look: ${String(e.message).split('\n')[0]}`) })))
      if (!patched) { // every click and key, through whatever locator it is made
        patched = true
        const after = (proto, name, page_) => { const was = proto[name]; proto[name] = async function (...x) { const r = await was.apply(this, x); const f = looks.get(page_(this)); if (f) await f(); return r } }
        const loc = page.locator('body')
        after(Object.getPrototypeOf(loc), 'click', (l) => l.page())
        const kb = page.keyboard, press = Object.getPrototypeOf(kb).press
        Object.getPrototypeOf(kb).press = async function (...x) { const r = await press.apply(this, x); for (const [p, f] of looks) if (!p.isClosed() && p.keyboard === this) await f(); return r }
      }
    },
    /** look now (after something the rig did by script) */
    async look(page) { await looks.get(page)?.() },
    /** what was wrong so far, and no longer counts (a control) */
    async take() { await busy; return bad.splice(0) },
    async wrong() { for (const [p, f] of looks) if (!p.isClosed()) await f(); await busy; return n ? bad : ['it never looked'] },
    said: () => `every formula on screen is what a calculation from nothing gives (${n} looks, ${cells} cells)`,
  }
}
