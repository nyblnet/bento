#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two people format, type and undo in ONE text box of bento/slides at once, in the built app.
//
//   npm run build:single --prefix slides, then
//   node --no-warnings scripts/test-two-places-browser.mjs [--with <a shipped Bento_Slides.bento.html> …] [--rounds N]
//
// Through the editor's own text editing: a double click, a selection, ⌘B and ⌘I, letters, ⌘Z, each person in a browser of
// their own over the REAL relay code in this process. `--with` puts the second person into an older file as it was shipped
// (a release asset; nothing is fetched here): the two must agree and lose nothing. Every typed letter is a character of its
// own. The rules are in test-sync-two-places.ts.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const args = process.argv.slice(2), olds = args.flatMap((a, i) => (a === '--with' ? [args[i + 1]] : [])), ROUNDS = Number(args[args.indexOf('--rounds') + 1] && args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 24)
const NEW = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-places-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const TEXT = 'the quick brown fox jumps over the lazy dog', BLOCK = /(id="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/
const plain = (h) => h.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')
const put = (shell, doc) => { const f = join(dir, `${Math.random().toString(36).slice(2)}.bento.html`); writeFileSync(f, readFileSync(shell, 'utf8').replace(BLOCK, (_, a, _b, z) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + z)); return f }

for (const old of [null, ...olds]) {
  const name = old ? `the second person in ${basename(old)}` : 'both in the new version'
  console.log(`\n${name}\n`)
  const world = relayWorld(), away = new Set(); world.unreachable = (t) => away.has(t)
  const person = async (tag, file) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    await c.route(/^https?:/, (r) => r.abort()); await world.attach(c, tag); await world.attachBlobs(c, tag)
    await c.addInitScript(() => { delete window.showSaveFilePicker })
    const p = await c.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message)); p.on('dialog', (d) => d.accept())
    await p.goto(pathToFileURL(file).href); await p.waitForFunction(() => window.bento?.doc?.collab && document.querySelector('.ed-title')); await p.waitForTimeout(900)
    return p
  }
  const html = (p) => p.evaluate(() => window.bento.doc.slides[0].elements.find((e) => e.id === 'line')?.html ?? '')
  try {
    // a deck with one line, shared by its owner; the second person has an invite
    const maker = await person('maker', NEW)
    const made = await maker.evaluate((text) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = 'Two places'; d.slides = [{ ...d.slides[0], elements: [{ id: 'line', type: 'text', x: 160, y: 300, w: 1200, h: 120, rotation: 0, opacity: 1, html: text, fontSize: 48, color: '#111111', align: 'left', valign: 'top' }] }]; return d }, TEXT)
    made.collab = { ...made.collab, on: true, shared: true }; await maker.context().close()
    const A = await person('a', put(NEW, made)), B = await person('b', put(old ?? NEW, made)), both = [A, B]
    /** the line's own editor is open, with the letters from..to selected (counted in the text, tags aside) */
    const select = async (p, from, to = from) => {
      if (!await p.evaluate(() => !!document.querySelector('[contenteditable="true"]')?.closest('.ed-scroll'))) {
        const box = await p.evaluate(() => {
          const line = document.querySelector('.ed-scroll [data-el-id="line"]') // (in the canvas, not in the list of slides)
          for (const w = document.createTreeWalker(line ?? document.body, NodeFilter.SHOW_TEXT); w.nextNode();) { const r = document.createRange(); r.selectNodeContents(w.currentNode); const b = r.getClientRects()[0]; if (b?.width > 4) return [b.left + Math.min(8, b.width / 2), b.top + b.height / 2] }
          return null
        })
        if (!box) throw new Error('the line is not on screen')
        await p.mouse.dblclick(...box); await p.waitForTimeout(150)
      }
      const did = await p.evaluate(([from, to]) => {
        const root = [...document.querySelectorAll('[contenteditable="true"]')].find((e) => e.closest('.ed-scroll')); if (!root) return false
        root.focus(); const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), r = document.createRange(); let n, at = 0, s = false
        while ((n = w.nextNode())) { if (!s && from <= at + n.length) { r.setStart(n, from - at); s = true } if (s && to <= at + n.length) { r.setEnd(n, to - at); const g = getSelection(); g.removeAllRanges(); g.addRange(r); return true } at += n.length }
        if (!s) return false // (the other one has just made it shorter)
        r.setEnd(root, root.childNodes.length); const g = getSelection(); g.removeAllRanges(); g.addRange(r); return true
      }, [from, to])
      return did
    }
    const mark = async (p, from, to, key) => { if (await select(p, from, to)) await p.keyboard.press(`ControlOrMeta+${key}`) }
    const type = async (p, at, text) => { const can = await select(p, at); if (can) await p.keyboard.insertText(text); return can }
    const done = async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(80) }
    const go = async (tag) => { away.add(tag); for (const s of world.open()) if (s.tag === tag) s.cut(); await A.waitForTimeout(150) }
    const back = async (tag) => { away.delete(tag); await both[tag === 'a' ? 0 : 1].evaluate(() => dispatchEvent(new Event('online'))) }
    const settled = async (ms = 20000) => { for (const p of both) await done(p); const until = Date.now() + ms; let last = ''; while (Date.now() < until) { const [x, y] = [await html(A), await html(B)]; if (x === y && x === last && world.open().length >= 2) return x; last = x === y ? x : ''; await A.waitForTimeout(500) } return null }

    // at the same moment: neither has heard of the other
    await select(A, 4, 25); await select(B, 10, 34)
    await go('b'); await mark(A, 4, 25, 'b'); await mark(B, 10, 34, 'i'); await back('b')
    let now = await settled()
    ok(now !== null && plain(now) === TEXT && /<(b|strong)\b/.test(now) && (old || /<(i|em)\b/.test(now)), `one makes words bold, the other makes some of the same italic: ${now ?? `apart: ${await html(A)} ## ${await html(B)}`}`)
    await go('b'); await mark(A, 0, TEXT.length, 'u'); await type(B, 19, 'XY'); await back('b'); now = await settled()
    ok(now !== null && plain(now).replace('XY', '') === TEXT && (old || plain(now) === `${TEXT.slice(0, 19)}XY${TEXT.slice(19)}`), `one underlines the whole line, the other types inside it: ${now && plain(now)}`)
    // each takes back their own
    await A.evaluate(() => document.activeElement?.blur()); await A.keyboard.press('ControlOrMeta+z'); now = await settled()
    ok(now !== null && plain(now).replace('XY', '') === TEXT, `the first takes the underline back: ${now && plain(now)}`)

    // and at random, with either of them away for a while
    let seed = 7, next = 0x4e00; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
    const typed = [], did = {}, out = new Set(), undid = new Set(), others = []
    for (let r = 0; r < ROUNDS; r++) {
      for (const [i, p] of both.entries()) {
        const n = plain(await html(p)).length, k = rnd(10), from = rnd(n - 8), to = from + 2 + rnd(n - from - 2), what = k < 5 ? 'format' : k < 9 ? 'type' : 'undo'
        did[what] = (did[what] ?? 0) + 1
        const before = plain(await html(p))
        if (what === 'format') await mark(p, from, to, 'biu'[rnd(3)])
        else if (what === 'type') { const w = String.fromCharCode(next++, next++); if (await type(p, from, w)) typed.push([w, i]) }
        else { undid.add(i); await done(p); await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('ControlOrMeta+z') }
        if (rnd(3) === 0) await done(p)
        if (what === 'undo' && away.has('ab'[i])) { const then = plain(await html(p)); for (const [w, who] of typed) for (const l of w) if (who !== i && before.includes(l) && !then.includes(l)) others.push(`${what} of ${'ab'[i]} took ${l} of ${'ab'[who]}`) }
      }
      const t = 'ab'[rnd(2)]
      if (out.size) { for (const x of out) await back(x); out.clear() } else if (rnd(3) === 0) { out.add(t); await go(t); did.away = (did.away ?? 0) + 1 }
    }
    for (const x of out) await back(x)
    now = await settled(30000)
    const line = now && plain(now), gone = typed.filter(([w]) => [...w].some((l) => !line?.includes(l))), twice = typed.filter(([w]) => line && line.split(w[0]).length > 2).length
    const words = [...TEXT].filter((ch) => line && !line.includes(ch))
    ok(now !== null, `${ROUNDS} rounds at random (${JSON.stringify(did)}): the same for both${now === null ? `: ${await html(A)} ## ${await html(B)}` : ''}`)
    ok(gone.every(([, who]) => undid.has(who)) && !words.length && !others.length, `no letter is gone but of somebody who took something back (${gone.length} of ${typed.length}), and nobody's undo takes the other's (${others.slice(0, 3).join('; ') || 'none'})`)
    if (old) console.log(`        there twice, by the older one's edits: ${twice} of ${typed.length}`); else ok(twice * 10 <= typed.length, `and next to none is there twice (${twice} of ${typed.length})`)
    ok(!A.errors.length && !B.errors.length, `no error on either page (${[...A.errors, ...B.errors].slice(0, 2)})`)
    for (const p of both) await p.context().close()
  } catch (e) { ok(false, `${name}: ${String(e.message).split('\n')[0]}`) }
}
await browser.close(); rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
