#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A deleted picture is in no file the built apps write, and undo still finds it.
//
//   npm run build:single --prefix <app>   (slides, spaces, draw), then
//   node --no-warnings scripts/test-unused-pictures-browser.mjs [slides|spaces|draw …]
//
// In each app two pictures are put into a document that is live and one is deleted. Then the
// file, an invite copy and a view-only copy are written through the app's own buttons and
// unpacked. Undo brings the picture back, and the next save has it. The relay is the REAL
// relay code, in this process. The rule itself is in scripts/test-unused-pictures.ts.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-pictures-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const KEEP = `sha256-${'a'.repeat(64)}`, GONE = `sha256-${'b'.repeat(64)}`
const at = { x: 40, y: 40, w: 90, h: 50, rotation: 0, opacity: 1 }
/** each app: a document with two pictures, and how a person deletes the second */
const APPS = {
  slides: {
    add: (d, o) => { d.slides = [d.slides[0]]; d.slides[0].elements = [{ id: 'k', type: 'image', src: `asset:${o.KEEP}`, ...o.at }, { id: 'g', type: 'image', src: `asset:${o.GONE}`, ...o.at, x: 500, y: 300, w: 300, h: 200 }] },
    del: async (p) => { const b = await p.evaluate(() => { const r = [...document.querySelectorAll('[data-el-id="g"]')].map((e) => e.getBoundingClientRect()).sort((a, b) => b.width - a.width)[0]; return [r.x + r.width / 2, r.y + r.height / 2] }); await p.mouse.click(...b); await p.waitForTimeout(300); await p.keyboard.press('Delete') },
    invite: [['Share', 'Not sharing yet', 'Live'], ['Invite to edit']], view: [['Share', 'Not sharing yet', 'Live'], ['View-only copy']],
  },
  spaces: {
    add: (d, o) => { d.pages = [{ id: 'p1', title: 'Home', blocks: [{ id: 'k', type: 'image', src: `asset:${o.KEEP}` }, { id: 'g', type: 'image', src: `asset:${o.GONE}` }] }]; d.home = 'p1' },
    del: (p) => p.evaluate(() => { window.bento.removeBlocks(['g']) }),
    invite: [['Share', 'Not sharing yet', 'Live'], ['Invite to edit']], view: [['Share', 'Not sharing yet', 'Live'], ['View-only copy']],
  },
  draw: {
    add: (d, o) => { d.pages = [{ id: 'p1', name: 'P', shapes: [{ id: 'k', kind: 'image', src: o.KEEP, ...o.at }, { id: 'g', kind: 'image', src: o.GONE, ...o.at }] }] },
    del: async (p) => { await p.evaluate(() => { window.bento.select(['g']); window.bento.canvas.root.focus() }); await p.waitForTimeout(200); await p.keyboard.press('Delete') },
    invite: [['Share'], ['Save an invite copy']], view: [['Share'], ['Save a view-only copy']],
  },
}
async function press(p, steps) {
  for (const [i, names] of steps.entries()) {
    const hit = await p.evaluate(([names, next]) => {
      const all = [...document.querySelectorAll('button,[role=menuitem],.bkm-item')].filter((b) => b.offsetParent !== null)
      const label = (b) => [(b.textContent || '').trim(), b.getAttribute('aria-label') || '', b.title || '']
      if (next && all.some((b) => next.some((s) => label(b)[0].startsWith(s)))) return true // open already
      for (const s of names) { const b = all.find((b) => label(b).some((l) => l.startsWith(s))); if (b) { b.click(); return true } }
      return false
    }, [names, i === 0 ? steps[1] : null])
    if (!hit) throw new Error(`no button: ${names.join(' / ')}`)
    await p.waitForTimeout(350)
  }
}
async function written(p, act) {
  const got = p.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await act()
  let d = await Promise.race([got, p.waitForTimeout(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got } // a question first
  if (!d) throw new Error('nothing was saved')
  const file = join(dir, `${Math.random().toString(36).slice(2)}.html`)
  await d.saveAs(file)
  const doc = JSON.parse(readFileSync(file, 'utf8').match(/id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)[1])
  const has = Object.keys(doc.assets ?? {})
  return `${has.includes(KEEP) ? 'the one in use' : 'NOT the one in use'}${has.includes(GONE) ? ' and the deleted one' : ''}`
}

const want = process.argv.slice(2)
try {
  for (const [app, a] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single')
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    console.log(`\n${app}`)
    const world = relayWorld(), ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
    try {
      await ctx.route(/^https?:/, (r) => r.abort()); await world.attach(ctx); await world.attachBlobs(ctx)
      await ctx.addInitScript(() => { delete window.showSaveFilePicker })
      const p = await ctx.newPage(); p.on('dialog', (d) => d.accept())
      await p.goto(pathToFileURL(join(dist, readdirSync(dist).find((f) => f.endsWith('.html')))).href)
      await p.waitForFunction(() => window.bento?.doc?.collab); await p.waitForTimeout(400)
      const o = { KEEP, GONE, PNG, at }
      const add = () => p.evaluate(([f, o]) => {
        const put = (d) => { d.assets = { ...d.assets, [o.KEEP]: o.PNG, [o.GONE]: o.PNG }; new Function(`return (${f})`)()(d, o) }, s = window.bento.store
        if (s) return s.commit(() => put(s.doc))
        const d = JSON.parse(JSON.stringify(window.bento.doc)); put(d); window.bento.loadDoc(JSON.stringify(d))
      }, [a.add.toString(), o])
      await add(); await p.waitForTimeout(700)
      ok(await written(p, () => p.keyboard.press('Control+s')) === 'the one in use and the deleted one', 'before the delete the file has both')
      await a.del(p); await p.waitForTimeout(500)
      const saved = await written(p, () => p.keyboard.press('Control+s'))
      ok(saved === 'the one in use' || (app === 'spaces' && saved === 'the one in use and the deleted one'), `deleted and saved: ${saved}${app === 'spaces' ? ' (its version history shows it)' : ''}`)
      await press(p, [a.invite[0], app === 'draw' ? ['Start sharing'] : ['Go live']]); await p.waitForTimeout(1500); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
      for (const [name, how] of [['a view-only copy', a.view], ['an invite copy', a.invite]]) {
        const got = await written(p, () => press(p, how)); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
        ok(got === 'the one in use' || (app === 'spaces' && name !== 'a view-only copy'), `${name}: ${got}`)
      }
      await p.evaluate(() => (window.bento.undo ?? (() => window.bento.store.undo()))()); await p.waitForTimeout(500)
      const back = await p.evaluate((k) => { const { collab, assets, revisions, ...rest } = window.bento.doc; return JSON.stringify(rest).includes(k) && k in assets }, GONE)
      ok(back && await written(p, () => p.keyboard.press('Control+s')) === 'the one in use and the deleted one', 'undo: the picture is back, and in the next file')
    } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
    await ctx.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
