#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A picture that is not in this copy says so, and appears when somebody has it.
//
//   npm run build:single --prefix <app>   (slides, spaces, draw), then
//   node --no-warnings scripts/test-missing-pictures-browser.mjs [slides|spaces|draw …]
//
// Two browsers open one shared file through the REAL relay code. Ann's copy names a picture
// that it lacks: a sentence stands in its place. Ben opens a copy that has it, and the picture
// is drawn in hers. The rules are in scripts/test-missing-pictures.ts.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-missing-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const KEY = `sha256-${'a'.repeat(64)}`, PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const SAYS = 'This picture is not in this copy.'
const APPS = {
  slides: { put: (d) => { d.slides = [{ id: 's1', background: '#fff', transition: 'fade', notes: '', elements: [{ id: 'p', type: 'image', src: `asset:${KEY}`, x: 80, y: 60, w: 420, h: 240, rotation: 0, opacity: 1 }] }] }, there: 'img', at: '[data-missing-picture]' },
  spaces: { put: (d) => { d.home = 'p1'; d.pages = [{ id: 'p1', title: 'Home', blocks: [{ id: 'b', type: 'image', src: `asset:${KEY}`, alt: 'A map', width: 60, w: 300, h: 200 }] }] }, there: 'figure img', at: '[data-missing-picture]' },
  draw: { put: (d) => { d.pages = [{ id: 'p1', name: 'P', shapes: [{ id: 'a', kind: 'image', src: KEY, x: 60, y: 60, w: 200, h: 120 }] }] }, there: 'image', at: 'svg title' },
}
const OPEN = '<script type="application/bento+json" id="bento-doc">', CLOSE = '</scr' + 'ipt>'
const want = process.argv.slice(2)
try {
  for (const [app, a] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single')
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    console.log(`\n${app}`)
    const shell = join(dist, readdirSync(dist).find((f) => f.endsWith('.html'))), html = readFileSync(shell, 'utf8'), world = relayWorld()
    const file = (doc) => { const i = html.indexOf(OPEN) + OPEN.length, f = join(dir, `${Math.random().toString(36).slice(2)}.html`); writeFileSync(f, html.slice(0, i) + JSON.stringify(doc).replace(/</g, '\\u003c') + html.slice(html.indexOf(CLOSE, i))); return f }
    const open = async (path) => {
      const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
      await ctx.route(/^https?:/, (r) => r.abort()); await world.attach(ctx); await world.attachBlobs(ctx)
      const p = await ctx.newPage(); p.on('dialog', (d) => d.accept())
      await p.goto(pathToFileURL(path).href); await p.waitForFunction(() => window.bento?.doc?.collab); await p.waitForTimeout(500)
      return p
    }
    try {
      const first = await open(shell), doc = await first.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))); await first.context().close()
      doc.docId = `doc-${app}`; doc.collab.on = true; delete doc.collab.shared; delete doc.collab.sync; a.put(doc); delete doc.assets
      const ann = await open(file(doc))
      const box = await ann.evaluate(([at, says, app]) => {
        const e = [...document.querySelectorAll(at)].find((e) => e.textContent.startsWith(says)), r = (app === 'draw' ? e?.parentElement : e)?.getBoundingClientRect()
        return r ? [Math.round(r.width), Math.round(r.height)] : null
      }, [a.at, SAYS, app])
      if (process.env.SHOTS) await ann.screenshot({ path: join(process.env.SHOTS, `missing-${app}.png`) })
      ok(box && box[0] > 60 && box[1] > 20, `a picture this copy lacks: the sentence is in its place (${box?.join(' × ') ?? 'nothing'})`)
      if (app === 'spaces') {
        // the preview in the file is for whoever has no app: it must not say it, in the language of the one who saved
        const saved = await ann.evaluate(() => window.bento.serialize())
        ok(!saved.replace(/<script[\s\S]*?<\/script>/g, '').includes(SAYS), 'the preview in the saved file leaves the place empty')
      }
      const ben = await open(file({ ...doc, assets: { [KEY]: PNG } }))
      // his copy has it, and hers asks: it is there as the app draws it, not only in the document
      const drawn = await ann.waitForFunction(([sel]) => [...document.querySelectorAll(sel)].some((e) => { const src = e.src || e.getAttribute('href') || ''; const r = e.getBoundingClientRect(); return /^(data|blob):/.test(src) && r.width > 60 && (e.tagName !== 'IMG' || e.naturalWidth > 0) }), [a.there], { timeout: 9000 }).then(() => true, () => false)
      const left = await ann.evaluate(([at, says]) => [...document.querySelectorAll(at)].filter((e) => e.textContent.startsWith(says)).length, [a.at, SAYS])
      if (process.env.SHOTS) await ann.screenshot({ path: join(process.env.SHOTS, `there-${app}.png`) })
      ok(drawn && left === 0, `somebody who has it opens the document: it is drawn, and the sentence is gone (${left} left)`)
      await ann.context().close(); await ben.context().close()
    } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
