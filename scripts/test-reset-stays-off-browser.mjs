#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// After “Reset access”, this browser's other windows and older files stay off, in built apps.
//
//   npm run build:single --prefix <app>   (slides, spaces, type), then
//   node --no-warnings scripts/test-reset-stays-off-browser.mjs [slides|spaces|type …]
//
// Through each app's own buttons, with somebody else in the old session and the REAL relay code
// in this process. A document is shared and saved, access is reset, something is written and
// saved. Then the older file is opened: beside the page that reset, after everything was closed
// and in either order, and as a window that was open all the time. Every connection is counted.
// Once with a browser that stores nothing, where only the page that reset knows. bento/draw and
// bento/talk have no “Reset access”; the rules, for all five, are in test-reset-stays-off.ts.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-reset-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const SAYS = 'This copy has the keys from before access was reset', OTHERS = 'This copy was made before access was reset'
const PANEL = ['Share', 'Not sharing yet', 'Live', 'Connecting']
const collabOf = (file) => JSON.parse(readFileSync(file, 'utf8').match(/id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)[1]).collab
const id = (room) => room.split('/').pop()
let n = 0

async function tab(ctx, at, hash = '') {
  const p = await ctx.newPage(); p.on('dialog', (d) => d.accept())
  await p.addInitScript(([says, others]) => {
    delete window.showSaveFilePicker
    // how often the sentence came up: every time it was not there a moment before
    window.said = 0; window.stopped = false; window.other = false; let there = false
    new MutationObserver(() => { const text = document.body?.innerText ?? '', now = text.includes(says) || text.includes(others); if (text.includes(others)) window.other = true; if (now && !there) window.said++; there = now; if (/Sharing was stopped in another tab/.test(document.body?.innerText ?? '')) window.stopped = true }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  }, [SAYS, OTHERS])
  await p.goto(pathToFileURL(at).href + hash)
  await p.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }); await p.waitForTimeout(1300)
  return p
}
/** would closing this window ask first, as with something unsaved? */
const asks = (p) => p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented })
const state = (p) => p.evaluate(() => ({ on: window.bento.doc.collab?.on !== false, room: window.bento.doc.collab?.room.split('/').pop(), said: window.said, stopped: window.stopped, other: window.other, title: window.bento.doc.title }))
async function press(p, name) {
  await p.bringToFront()
  for (const names of [PANEL, [name]]) {
    const hit = await p.evaluate(([names, next]) => {
      const label = (b) => [(b.textContent || '').trim(), b.getAttribute('aria-label') || '', b.title || '']
      const all = [...document.querySelectorAll('button,[role=menuitem],[role=button]')].filter((b) => b.offsetParent !== null)
      if (next && all.some((b) => (b.textContent || '').trim().startsWith(next))) return true // the panel is open already
      for (const s of names) { const b = all.find((b) => label(b).some((l) => l.startsWith(s))); if (b) { b.click(); return true } }
      return false
    }, [names, names === PANEL ? name : null])
    if (!hit) throw new Error(`no button: ${names.join(' / ')}`)
    await p.waitForTimeout(350)
  }
  await p.waitForTimeout(700)
}
async function written(p, act) {
  const got = p.waitForEvent('download', { timeout: 6000 }).catch(() => null)
  await act()
  let d = await Promise.race([got, p.waitForTimeout(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got } // a question first
  if (!d) return null
  const file = join(dir, `${++n}.bento.html`)
  await d.saveAs(file); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  return file
}
const save = async (p) => { await p.keyboard.press('Escape'); await p.bringToFront(); return written(p, () => p.keyboard.press('ControlOrMeta+s')) }
const write = async (p, title) => { await p.evaluate((title) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = title; window.bento.loadDoc(JSON.stringify(d)) }, title); await p.waitForTimeout(900) }

/** Can the sentence be READ now? It is on screen, opaque, whole, and it is what one sees at its middle and near its ends. */
const readable = (p) => p.evaluate(([says, others]) => {
  const t = [...document.querySelectorAll('.ed-toast')].find((t) => t.textContent.includes(says) || t.textContent.includes(others))
  if (!t || +getComputedStyle(t).opacity < 0.95 || t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1) return false
  const r = t.getBoundingClientRect(), was = [...document.querySelectorAll('.ed-toast')].map((o) => [o, o.style.pointerEvents])
  for (const [o] of was) o.style.pointerEvents = 'auto' // toasts let the mouse through, and so would this look
  const seen = [0.05, 0.25, 0.5, 0.75, 0.95].every((x) => [0.3, 0.7].every((y) => t.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y))))
  for (const [o, v] of was) o.style.pointerEvents = v
  return seen
}, [SAYS, OTHERS])
/** Opens a file and reads the sentence as soon as it can be read, again and again until 6 s after it came up, and
 *  11 s after. `meanwhile` runs after 2 s. How soon depends on how busy this machine is (it fades in, 0.25 s), so 3 s are
 *  allowed. That nothing lies over its place does not: `clear` looks from the first moment on, every 50 ms. */
async function reading(ctx, at, meanwhile) {
  const p = await ctx.newPage(); p.on('dialog', (d) => d.accept())
  await p.addInitScript((says) => { delete window.showSaveFilePicker; new MutationObserver(() => { if (!window.cameUpAt && [...document.querySelectorAll('.ed-toast')].some((t) => says.some((s) => t.textContent.includes(s)))) {
    window.cameUpAt = performance.now(); window.under = 0
    const look = () => {
      const t = [...document.querySelectorAll('.ed-toast')].find((t) => says.some((s) => t.textContent.includes(s))); if (!t) return
      const a = t.getBoundingClientRect()
      if ([...document.querySelectorAll('.ed-recover')].some((n) => { const b = n.getBoundingClientRect(); return a.top < b.bottom && b.top < a.bottom && a.left < b.right && b.left < a.right })) window.under++
      if (performance.now() - window.cameUpAt < 6000) setTimeout(look, 50)
    }
    look()
  } }).observe(document, { subtree: true, childList: true }) }, [SAYS, OTHERS])
  await p.goto(pathToFileURL(at).href); await p.bringToFront(); await p.waitForFunction(() => window.cameUpAt, null, { timeout: 20000 })
  const now = () => p.evaluate(() => performance.now() - window.cameUpAt)
  const after = async (ms) => { await p.waitForTimeout(Math.max(0, ms - await now())); return readable(p) }
  let one = false, six = true
  while (!(one = await readable(p)) && await now() < 3000) await p.waitForTimeout(50)
  const soon = Math.round(await now()), stays = async (ms) => { while (await now() < ms) { six &&= await readable(p); await p.waitForTimeout(250) } }
  await stays(2000); const other = await meanwhile?.(p); await stays(6000)
  const clear = await p.evaluate(() => window.under === 0), gone = !await after(11000); await p.close()
  return { one, six, gone, clear, soon, other }
}

const want = process.argv.slice(2)
try {
  for (const app of ['slides', 'spaces', 'type']) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single')
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    for (const storing of [true, false]) {
      console.log(`\n${app}${storing ? '' : ', in a browser that stores nothing'}`)
      const world = relayWorld()
      const context = async (tag) => {
        const c = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
        await c.route(/^https?:/, (r) => r.abort()); await world.attach(c, tag); await world.attachBlobs(c, tag)
        if (!storing && tag === 'ann') await c.addInitScript(() => { for (const k of ['localStorage', 'indexedDB']) Object.defineProperty(window, k, { configurable: true, get() { throw new DOMException('blocked', 'SecurityError') } }) })
        return c
      }
      const ann = await context('ann'), away = await context('ben')
      try {
        /** Ann's connections to `room` since the last look, also those that were tried and refused */
        let seen = 0
        const tried = (room) => { const all = world.log.sockets.slice(seen).filter((s) => s.tag === 'ann' && s.name === room).length; seen = world.log.sockets.length; return all }
        const A = await tab(ann, join(dist, readdirSync(dist).find((f) => f.endsWith('.html'))))
        await press(A, 'Go live'); const f1 = await save(A), was = id(collabOf(f1).room)
        const invite = await written(A, () => press(A, 'Invite to edit')), viewer = await written(A, () => press(A, 'View-only copy')); await A.keyboard.press('Escape')
        const ben = await tab(away, invite)
        const B = await tab(ann, f1), I = await tab(ann, invite), W = await tab(ann, viewer) // open all the time; the last two as their maker looks at them
        const before = [await state(A), await state(B), await state(I), await state(ben)]
        ok(before.every((s) => s.on && s.room === was) && tried(was) >= 2, 'shared, and open in two windows, with somebody else')
        await press(A, 'Reset access'); await A.waitForTimeout(500)
        const a = await state(A), b = await state(B)
        ok(!b.stopped && a.on && a.room !== was && a.said === 0 && !b.on && b.room === was && b.said === 1 && !world.open().some((s) => s.tag === 'ann' && s.name === was), `reset in one: it goes on in a new room, the other is off, and says so once (${b.on} ${b.said})`)
        const V = await tab(ann, viewer), J = await tab(ann, invite), asked = await asks(W), off = [await state(I), await state(W), await state(J), await state(V)]
        ok(!asked && off.every((s) => !s.on && s.room === was && s.said === 1 && s.other) && !b.other, `an invite and a view-only copy opened in this browser, before the reset and after it: off, with a sentence of their own, and closing the view-only one asks nothing (${asked}: ${off.map((s) => `${s.on} ${s.said} ${s.other}`)})`)
        await write(A, 'ONE'); const f2 = await save(A); await A.waitForTimeout(500)
        ok(tried(was) === 0 && !world.open().some((s) => s.tag === 'ann' && s.name === was) && (await state(I)).title === 'ONE' && (await state(ben)).title !== 'ONE', 'what is written in the new file is in them, too, and goes no further')
        for (const p of [I, W, V, J]) await p.close()
        ok((await state(B)).title === 'ONE' && (await state(ben)).title !== 'ONE', 'what is written then is in the other window here, and not in the old session')
        const C = await tab(ann, f1), c = await state(C)
        ok(!c.on && c.said === 1 && tried(was) === 0 && !c.stopped, `the older file opened beside it: off from the start, said once and nothing else (${c.on} ${c.said} ${c.stopped})`)
        for (const [p, what] of [[B, 'the window that was open'], [C, 'the older file']]) {
          await p.waitForTimeout(500); await press(p, 'Go live'); const s = await state(p), file = await written(p, () => press(p, 'Invite to edit')), view = await written(p, () => press(p, 'View-only copy'))
          ok(!s.on && !file && !view && !(await state(p)).on && tried(was) === 0, `Go live, an invite and a view-only copy in ${what}: none (${s.on} ${!!file} ${!!view})`)
          await p.keyboard.press('Escape')
        }
        if (storing) {
          for (const p of [A, B, C]) await p.close()
          const L = await tab(ann, f1), l = await state(L), mark = await asks(L); await L.close()
          ok(!l.on && l.said === 1 && !mark && tried(was) === 0, `everything closed, then the older file alone: off, said once, and it has nothing to save (${l.on} ${l.said} ${mark})`)
          for (const files of [[f1, f2], [f2, f1]]) {
            const two = [await tab(ann, files[0]), await tab(ann, files[1])], [x, y] = files[0] === f1 ? two : [two[1], two[0]]; await x.waitForTimeout(600)
            const [o, m] = [await state(x), await state(y)]
            ok(!o.on && o.said === 1 && m.on && m.room === a.room && m.said === 0 && tried(was) === 0, `everything closed, then ${files[0] === f1 ? 'the older file and the newer' : 'the newer file and the older'}: only the newer is on`)
            if (files[0] === f2) {
              await press(x, 'Reset access'); await press(x, 'Go live'); await x.waitForTimeout(500); const s = await state(x), z = await state(y)
              ok(s.on && ![was, a.room].includes(s.room) && z.on && z.room === a.room && world.open().some((k) => k.name === s.room), 'Reset access in the older one, then Go live: a room of its own, and the newer stays in its')
            }
            for (const p of two) await p.close()
          }
          for (const [what, file] of [['the invite', invite], ['the view-only copy', viewer]]) {
            const o = await tab(ann, file), y = await tab(ann, f2); await write(y, 'TWO'); const s = await state(o)
            ok(!s.on && s.said === 1 && s.other && (await state(y)).on && tried(was) === 0 && (await state(ben)).title !== 'TWO', `everything closed, then ${what} from before and the newer file: only the newer is on, and what is written there does not reach the old session (${s.on} ${s.said})`)
            await o.close(); await y.close()
          }
          const next = await context('eve'), saved = await tab(next, f2), inv = await written(saved, () => press(saved, 'Invite to edit')), N = await tab(next, inv)
          ok(id(collabOf(inv).room) === a.room && (await state(N)).on && world.open().some((k) => k.name === a.room), 'a new invite joins the new room'); await next.close()
        }
        if (storing) {
          // in windows of another browser: the file dialog of an invite is up in one while the other resets
          const eve = await context('eve'), R = await tab(eve, f1), D = await tab(eve, f1)
          await D.evaluate(() => { window.wrote = 0; window.showSaveFilePicker = () => new Promise((yes) => { window.pick = () => yes({ name: 'x.html', createWritable: async () => ({ write: async () => { window.wrote++ }, close: async () => {} }) }) }) })
          await press(D, 'Invite to edit'); if (!await D.evaluate(() => !!window.pick)) { await D.keyboard.press('Enter'); await D.waitForTimeout(700) } // a question first
          const up = await D.evaluate(() => !!window.pick); await press(R, 'Reset access'); await D.bringToFront(); await D.evaluate(() => window.pick?.()); await D.waitForTimeout(900)
          const text = await D.evaluate(() => document.body.innerText), s = await state(D), good = /recipients join live/.test(text)
          ok(up && await D.evaluate(() => window.wrote) > 0 && !s.on && !good && text.includes(SAYS), `reset while the dialog of an invite is up: the copy is not called good, it says why (${up} ${s.on} ${good})`)
          await eve.close()
        }
        if (app === 'slides' && storing) {
          {
            // long enough to be read, and not only said
            const eve = await context('eve'), R = await tab(eve, f1); await press(R, 'Reset access')
            const beside = [await reading(eve, f1), await reading(eve, invite)]
            const failed = await reading(eve, f1, async (p) => {
              await p.evaluate(() => { window.showSaveFilePicker = async () => ({ name: 'x.html', createWritable: async () => { throw new Error('disk full') } }) })
              await p.keyboard.press('ControlOrMeta+s'); await p.waitForTimeout(700)
              return p.evaluate(() => { const t = [...document.querySelectorAll('.ed-toast')].find((t) => /Save failed/.test(t.textContent)); return !!t && +getComputedStyle(t).opacity > 0.95 })
            })
            await R.close(); const alone = [await reading(eve, f1), await reading(eve, invite)]
            const read = (all) => all.every((r) => r.one && r.six && r.gone && r.clear), show = (all) => all.map((r) => `${r.one} ${r.six} ${r.gone} ${r.clear}, ${r.soon} ms`)
            ok(read(beside), `with another window of the deck open, the sentence can be read soon and stays so for 6 s, with nothing over it from the first moment, then goes: the older file, an invite (${show(beside)})`)
            ok(read(alone), `and with no other window (${show(alone)})`)
            ok(read([failed]) && failed.other, `a save that fails meanwhile is said, too, and does not cover it (${show([failed])}, ${failed.other})`)
            await eve.close()
          }
          {
            // opened right into the show
            const eve = await context('eve'), R = await tab(eve, f1); await press(R, 'Reset access')
            const D = await tab(eve, f1, '#present'), up = await D.evaluate((w) => !!document.querySelector('.bento-present-overlay') && !(document.querySelector('.ed-toast')?.textContent ?? '').includes(w), SAYS)
            await D.evaluate(() => { window.said = 0 }); await D.keyboard.press('Escape'); await D.waitForTimeout(700); const s = await state(D)
            ok(up && !s.on && s.said === 1, `the older file opened right into the show: it says so when the show ends (${up} ${s.said})`); await eve.close()
          }
          const eve = await context('eve'), R = await tab(eve, f1), D = await tab(eve, f1)
          await D.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Slideshow/.test(b.textContent + b.title))?.click())
          await D.waitForSelector('.bento-present-overlay'); await D.waitForTimeout(700)
          await press(R, 'Reset access'); await D.bringToFront(); await D.waitForTimeout(300)
          const over = await D.evaluate((w) => (document.querySelector('.ed-toast')?.textContent ?? '').includes(w), SAYS)
          await D.keyboard.press('Escape'); await D.waitForTimeout(700); const s = await state(D)
          ok(!over && !s.on && s.said === 1, `reset during a slideshow in the other window: nothing is drawn over it, and it says so afterwards (${over} ${s.said})`)
          await eve.close()
        }
        ok(!['ONE', 'TWO'].includes((await state(ben)).title) && (await state(ben)).room === was && (await state(ben)).on, 'and nothing of it reached the old session')
      } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
      await ann.close(); await away.close()
    }
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
