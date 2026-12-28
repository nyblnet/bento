#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Starting and stopping sharing with a file open in two tabs, in built apps.
//
//   npm run build:single --prefix <app>   (all five), then
//   node scripts/test-sharing-tabs-browser.mjs [slides|spaces|type|draw|talk …]
//
// Every http request is refused and every WebSocket is answered in the page and
// counted, so nothing reaches a relay. Through each app's own buttons: started in one
// tab, stopped in the other, started again. Each time the other tab must follow, say
// so, and open or close its connection; and what either saves must open the same way.
// A tab opened from the file as it was, after a stop, must not stay live. The rules are
// in scripts/test-sharing-tabs.ts.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-sharing-tabs-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const STOPPED = 'Sharing was stopped in another tab', STARTED = 'Sharing was started in another tab'
/** what to press, one after the other: the panel, then the button in it */
const APPS = {
  slides: { invite: [['Share', 'Not sharing yet'], ['Invite to edit…']], start: [['Not sharing yet', 'Share'], ['Go live']], stop: [['Live', 'Connecting', 'Share'], ['Stop sharing']] },
  spaces: { invite: [['Share', 'Not sharing yet'], ['Invite to edit…']], start: [['Share', 'Not sharing yet'], ['Go live']], stop: [['Live', 'Connecting', 'Share'], ['Stop sharing']] },
  type: { invite: [['Share', 'Not sharing yet'], ['Invite to edit…']], start: [['Share', 'Not sharing yet'], ['Go live']], stop: [['Live', 'Connecting', 'Share'], ['Stop sharing']] },
  draw: { copy: [['Share', 'Live', 'Connecting'], ['Save an invite copy…']], start: [['Share'], ['Start sharing'], ['Done']], stop: [['Share', 'Live', 'Connecting'], ['Stop sharing'], ['Done']] },
  talk: { copy: [['Share'], ['Save an invite copy…']], start: [['Share'], ['Start live session']], stop: [['Share'], ['Stop sharing']] },
}
const collabOf = (file) => JSON.parse(readFileSync(file, 'utf8').match(/id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)[1]).collab
let n = 0

async function tab(ctx, at) {
  const p = await ctx.newPage(), t = { p, opened: 0, live: 0 }
  await p.route(/^https?:/, (r) => r.abort())
  await p.routeWebSocket(/^wss?:/, (ws) => { t.opened++; t.live++; ws.onClose(() => { t.live-- }) })
  await p.addInitScript(() => {
    delete window.showSaveFilePicker
    window.said = ''
    new MutationObserver(() => { const s = document.body?.innerText ?? ''; for (const w of ['Sharing was stopped in another tab', 'Sharing was started in another tab']) if (s.includes(w) && window.said !== w) window.said = w }).observe(document, { subtree: true, childList: true, characterData: true })
  })
  p.on('dialog', (d) => d.accept())
  await p.goto(pathToFileURL(at).href)
  await p.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p.waitForTimeout(900)
  return t
}
const on = (t) => t.p.evaluate(() => window.bento.doc.collab?.on !== false)
const said = (t) => t.p.evaluate(() => { const s = window.said; window.said = ''; return s })
async function press(t, steps, stay = false) {
  await t.p.bringToFront()
  for (const [i, names] of steps.entries()) {
    const hit = await t.p.evaluate(([names, next]) => {
      const label = (b) => [(b.textContent || '').trim(), b.getAttribute('aria-label') || '', b.title || '']
      const all = [...document.querySelectorAll('button,[role=menuitem],[role=button]')].filter((b) => b.offsetParent !== null)
      if (next && all.some((b) => next.includes((b.textContent || '').trim()))) return true // the panel is open already
      for (const s of names) { const b = all.find((b) => label(b).some((l) => l.startsWith(s))); if (b) { b.click(); return true } }
      return false
    }, [names, i === 0 ? steps[1] : null])
    if (!hit) throw new Error(`no button: ${names.join(' / ')}`)
    await t.p.waitForTimeout(350)
  }
  if (!stay) await t.p.keyboard.press('Escape')
  await t.p.waitForTimeout(700)
}
async function save(t) {
  await t.p.bringToFront()
  const got = t.p.waitForEvent('download', { timeout: 9000 }).catch(() => null)
  await t.p.keyboard.press('ControlOrMeta+s')
  let d = await Promise.race([got, t.p.waitForTimeout(1500).then(() => null)])
  if (!d) { await t.p.keyboard.press('Enter'); d = await got }
  if (!d) return null
  const file = join(dir, `${++n}.bento.html`)
  await d.saveAs(file); await t.p.waitForTimeout(300)
  return file
}
/** would closing this tab ask first? */
const asks = (t) => t.p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented })
const context = () => browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
const opens = async (file) => { const ctx = await context(), t = await tab(ctx, file), k = t.opened; await ctx.close(); return k }

const want = process.argv.slice(2)
try {
  for (const [app, how] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single')
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    console.log(`\n${app}`)
    try {
      const ctx = await context(), first = await tab(ctx, join(dist, readdirSync(dist).find((f) => f.endsWith('.html'))))
      const file = await save(first); await first.p.close()
      const A = await tab(ctx, file), B = await tab(ctx, file)
      await press(A, how.start)
      const b1 = [await on(A), await on(B), A.live, B.live].join(' '), s1 = await said(B)
      ok(b1 === 'true true 1 1' && s1 === STARTED, `started in one: the other is live too, and says so (${b1}; “${s1}”)`)
      const both = await save(A)
      await press(B, how.stop)
      const b2 = [await on(A), await on(B), A.live, B.live].join(' '), s2 = await said(A)
      ok(b2 === 'false false 0 0' && s2 === STOPPED, `stopped in the other: both are off and disconnected, and the first says so (${b2}; “${s2}”)`)
      const files = [await save(A), await save(B)]
      ok(files.every((f) => f && collabOf(f).on === false) && await opens(files[0]) === 0 && await opens(files[1]) === 0, 'what either saves then stays off when it is opened')
      const C = await tab(ctx, both); await C.p.waitForTimeout(400)
      ok(collabOf(both).on === true && !await on(C) && C.live === 0 && !await on(A), 'a tab opened then, from the file saved while it was live, stops too')
      await C.p.close()
      await press(A, how.start)
      const b3 = [await on(A), await on(B), A.live, B.live].join(' ')
      ok(b3 === 'true true 1 1', `started again: both (${b3})`)
      // the panel left open here, stopped there
      {
        const offered = () => A.p.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.offsetParent !== null && b.textContent.trim().startsWith('Stop sharing')))
        if (!await offered()) await press(A, [how.stop[0]], true)
        const open = await offered()
        await press(B, how.stop)
        ok(open && !await offered(), 'a panel left open does not go on offering what no longer holds')
        await A.p.keyboard.press('Escape'); await press(B, how.start)
      }
      const again = await save(B)
      ok(again && collabOf(again).on === true && await opens(again) === 1, 'and what the other one saves connects when it is opened')
      {
        // the first share gave the document its keys: both tabs have them, and a file from before finds them here
        const [was, a, b] = [file, both, again].map(collabOf)
        await A.p.close(); await B.p.close()
        const late = await tab(ctx, file), off = !await on(late); await press(late, how.start)
        const l = collabOf(await save(late))
        // stopped in the saved file, then one press in the one from before beside it
        const S = await tab(ctx, again); await press(S, how.stop); await press(late, how.start)
        const two = [await on(S), await on(late), S.live, late.live].join(' ')
        ok(two === 'true true 1 1', `the saved file and the one from before, side by side: Go live in either holds in both (${two})`); await S.p.close()
        ok(['room', 'key', 'ownerPriv'].every((k) => was[k] !== a[k] && a[k] === b[k] && a[k] === l[k]) && off, 'its keys are new since the first share, the same in both tabs, and in the file from before when that is shared again')
      }
      await ctx.close()
      {
        // the first thing somebody presses is an invite
        const ctx = await context(), D = await tab(ctx, file)
        if (app === 'draw') await press(D, how.start, true) // it offers copies once it is live
        const got = D.p.waitForEvent('download', { timeout: 9000 }).catch(() => null)
        await press(D, how.invite ?? how.copy, true)
        let d = await Promise.race([got, D.p.waitForTimeout(1500).then(() => null)])
        if (!d) { await D.p.keyboard.press('Enter'); d = await got }
        const at = join(dir, `invite-${app}.bento.html`); await d.saveAs(at); await D.p.waitForTimeout(500)
        await D.p.waitForTimeout(3500) // a recovery copy is made by then: it has no keys
        ok(await asks(D), 'closing without saving asks first: this tab may be the only one that has the keys')
        const c = collabOf(at), mine = await D.p.evaluate(() => window.bento.doc.collab?.room ?? null), was = collabOf(file), { pub, role, exp, sig } = c.invite ?? {}
        const key = await crypto.subtle.importKey('raw', Buffer.from(c.owner, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
        const signed = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sig, 'base64url'), new TextEncoder().encode(`inv.${pub}.${role}.${exp ?? 0}`))
        ok(signed && c.room !== was.room && (mine === null || mine === c.room) && !c.ownerPriv && await opens(at) === 1, `an invite as the first share: signed for the new keys, and it connects (${signed}, ${mine === c.room})`)
        await ctx.close()
      }
      if (how.invite) {
        // the file dialog of a share, up while another tab is opened, and then cancelled
        const ctx = await context(), D = await tab(ctx, file)
        await D.p.evaluate(() => { window.showSaveFilePicker = () => new Promise((_, no) => { window.cancel = () => no(new DOMException('cancelled', 'AbortError')) }) })
        await press(D, how.invite, true)
        if (!await D.p.evaluate(() => !!window.cancel)) { await D.p.keyboard.press('Enter'); await D.p.waitForTimeout(700) } // asks about history first
        const up = await D.p.evaluate(() => !!window.cancel), F = await tab(ctx, file)
        await D.p.evaluate(() => window.cancel?.()); await D.p.waitForTimeout(900)
        const s = [up, await on(D), await on(F), D.live, F.opened].join(' ')
        ok(s === 'true false false 0 0', `a tab opened while the dialog of “Invite to edit…” is up, then Cancel: neither is live (${s})`)
        await ctx.close()
      }
      if (app === 'slides') {
        const ctx = await context(), D = await tab(ctx, both), F = await tab(ctx, both)
        await D.p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Slideshow/.test(b.textContent + b.title))?.click())
        await D.p.waitForSelector('.bento-present-overlay'); await D.p.waitForTimeout(700)
        await press(F, how.stop); await D.p.bringToFront()
        const over = await D.p.evaluate((w) => (document.querySelector('.ed-toast')?.textContent ?? '').includes(w), STOPPED)
        await D.p.keyboard.press('Escape'); await D.p.waitForTimeout(600)
        const label = await D.p.evaluate(() => document.querySelector('.ed-btn-share')?.title ?? '')
        ok(!over && !await on(D) && /not sharing|not live|Share —/i.test(label) && !/Connecting|Live/.test(label), `stopped in another tab during a slideshow: nothing is drawn over it, and the Share button is right afterwards (“${label.slice(0, 50)}”)`)
        await ctx.close()
      }
    } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
