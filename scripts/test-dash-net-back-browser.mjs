#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash, the built file in Chromium: a shared workbook loses its network for a while, and is connected again as soon
// as the browser says that it is back, not at the end of the pause before the next try. The browser says so itself
// (setOffline, a trusted `online` event); the relay is the real one's code, in this process. The rest: test-dash-net-back.ts.
//
//   npm run build:single --prefix dash && node scripts/test-dash-net-back-browser.mjs
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
const dir = mkdtempSync(join(tmpdir(), 'dash-net-')), relay = relayWorld(), away = new Set(), errors = []
let refused = 0
relay.unreachable = (tag) => { if (!away.has(tag)) return false; refused++; return true }
const until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 20))) if (await f()) return true; return !!await f() }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const open = async (tag, doc) => {
    const file = join(dir, `${tag}.bento.html`), ctx = await browser.newContext({ locale: 'en-US' })
    writeFileSync(file, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c))
    await ctx.route(/^https?:/, (r) => r.abort()); await relay.attach(ctx, tag)
    const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(pathToFileURL(file).href); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dx-share')); return { p, ctx }
  }
  const sockets = (tag) => relay.log.sockets.filter((s) => s.tag === tag), on = (tag) => sockets(tag).filter((s) => s.open).length
  const put = (w, k, v) => w.p.evaluate(([k, v]) => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: { v } } }), [k, v])
  const has = (w, k, v) => until(() => w.p.evaluate(([k, v]) => window.bento.doc.sheets[0].cells[k]?.v === v, [k, v]), 3000)
  const A = await open('a', { format: 'bento/dash', version: 1, docId: `net-${process.pid}`, title: 'Net', sheets: [{ id: 'g', name: 'Sheet', kind: 'canvas', cells: { A1: { v: 'base' } } }] })
  await A.p.click('.dx-share'); await A.p.click('[data-share="golive"]'); await until(() => on('a') === 1, 8000)
  const B = await open('b', await A.p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))))
  await until(() => on('b') === 1, 8000); await put(A, 'A2', 'hello')
  ok(on('a') === 1 && on('b') === 1 && await has(B, 'A2', 'hello'), 'control: two people are in one workbook')

  away.add('a'); await A.ctx.setOffline(true); sockets('a').at(-1).cut()
  await until(() => refused >= 4, 15_000) // (after 0.8, 1.4, 2.6 and 4.7 s: the next pause is 8.4)
  await put(A, 'A3', 'typed without a network'); await put(B, 'A4', 'theirs')
  const before = sockets('a').length; await new Promise((r) => setTimeout(r, 500))
  ok(refused === 4 && on('a') === 0, `control: the network is gone, four tries have failed, and it waits for the next (${refused})`)
  away.delete('a'); const t = Date.now(); await A.ctx.setOffline(false)
  const came = await until(() => on('a') === 1, 8000), ms = Date.now() - t
  ok(came && ms < 2000, `the browser says the network is back: connected after ${ms} ms, where about 7,900 of the pause were left`)
  ok(await has(B, 'A3', 'typed without a network') && await has(A, 'A4', 'theirs'), 'what both typed meanwhile is there and here')
  const quiet = sockets('a').length; await A.ctx.setOffline(true); await A.ctx.setOffline(false); await new Promise((r) => setTimeout(r, 400))
  ok(quiet === before + 1 && sockets('a').length === quiet && on('a') === 1, 'one connection was made, and the same event while connected makes no other')
  ok(errors.length === 0 && relay.log.other.length === 0, `no error in the page, no other address asked for ${errors.join('; ')}`)
} catch (e) { checks++; failures++; console.log(`  FAIL  ${String(e.message).split('\n').slice(0, 3).join(' ')}`) } finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
