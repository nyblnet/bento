#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TWO PEOPLE, REAL KEYS, AT RANDOM, AND ONE OF THEM OFFLINE NOW AND THEN.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-live-random-browser.mjs [--steps N] [--seed N]
//
// The browser half of test-spaces-live-random.ts: the built shell in two browsers that share only the real relay code (in this
// process, no network). Typing, ⏎, ⌫, ⌘Z and ⇧⌘Z, bold on a word, another line; the connection of one is cut, both go on, and it
// comes back. Every letter is a character of its own. At each stop: the same space on both sides, the screen shows what the
// document says, and no letter is gone that nobody took away.
// (Known, and left out: what somebody wrote offline in a line that the other one deleted or joined meanwhile. It is kept only
// while the writer's caret is still in that line: docs/DECISIONS.md 2026-12-28. And words that are there TWICE are counted, not
// failed, without `--twice`: a line is a node, so of two people who move the same words between lines, ⏎ and ⌫, each writes them
// anew; and two changes in one line in one batch do it too, see test-spaces-live-random.ts.)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d }
const STEPS = arg('--steps', 240)
let seed = arg('--seed', 5) * 7919 + 3, next = 0x4e00
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const shell = readFileSync(process.env.SPACES_SHELL ?? new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const OPEN = 'id="bento-doc">', at = shell.indexOf(OPEN) + OPEN.length, end = shell.indexOf('</' + 'script>', at)
const dir = mkdtempSync(join(tmpdir(), 'spaces-live-')), away = new Set()
const world = relayWorld()
world.unreachable = (tag) => away.has(tag)
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
const file = (d) => { const f = join(dir, 'space.bento.html'); writeFileSync(f, shell.slice(0, at) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(end)); return pathToFileURL(f).href }
async function person(tag, url) {
  const c = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await c.route(/^https?:/, (r) => r.abort())
  await world.attach(c, tag)
  await c.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* none */ } })
  const p = await c.newPage()
  p.errors = []
  p.on('pageerror', (e) => p.errors.push(e.message)); p.on('dialog', (d) => d.accept())
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'))
  return p
}
const LETTERS = /[\u4e00-\u9fff]/g
const letters = (p) => p.evaluate(() => window.bento.doc.pages.flatMap((x) => x.blocks.flatMap((b) => String(b.html ?? '').match(/[\u4e00-\u9fff]/g) ?? [])))
const body = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages))

try {
  const doc = { format: 'bento/spaces', version: 1, docId: `live-${process.pid}`, title: 'Two', home: 'pg', theme: {}, pages: [{ id: 'pg', title: 'Page', blocks: [0, 1, 2, 3].map((i) => ({ id: `b${i}`, type: 'p', html: `line ${i}:` })) }] }
  const first = await person('0', file(doc))
  await first.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /^(Share|Not sharing yet)/.test(b.textContent.trim() || b.getAttribute('aria-label') || b.title))?.click() })
  await wait(300)
  await first.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim().startsWith('Go live'))?.click() })
  await wait(700)
  const shared = await first.evaluate(() => JSON.parse(new DOMParser().parseFromString(window.bento.serialize(), 'text/html').querySelector('#bento-doc').textContent))
  ok(!!shared.collab?.room, 'the space is shared')
  await first.context().close()
  const url = file(shared), people = [await person('a', url), await person('b', url)]
  await wait(1200)
  const story = [], born = new Map(), gone = new Set(), did = {}
  const sit = async (p) => { const n = await p.locator('[data-edit]').count(); await p.locator('[data-edit]').nth(rnd(n)).click({ timeout: 3000 }).catch(() => {}); await p.keyboard.press(rnd(2) ? 'End' : 'Home'); for (let i = rnd(5); i > 0; i--) await p.keyboard.press(rnd(2) ? 'ArrowLeft' : 'ArrowRight') }
  // which letter is in which line, and the lines there are
  const lines = (p) => p.evaluate(() => window.bento.doc.pages.flatMap((x) => x.blocks.map((b) => [b.id, String(b.html ?? '').match(/[\u4e00-\u9fff]/g) ?? []])))
  const home = new Map(), deleted = new Set()
  const act = async (w) => {
    const p = people[w], was = new Set(await letters(p)), before = await lines(p), k = rnd(100)
    const typed = []
    let what = 'type'
    if (k < 25) await sit(p)
    if (k < 60) { for (let i = 1 + rnd(5); i > 0; i--) { const l = String.fromCharCode(next++); typed.push(l); await p.keyboard.insertText(l) } }
    else if (k < 68) { what = 'enter'; await p.keyboard.press('Enter') }
    else if (k < 78) { what = 'backspace'; for (let i = 1 + rnd(3); i > 0; i--) await p.keyboard.press('Backspace') }
    else if (k < 90) { what = 'undo'; for (let i = 1 + rnd(3); i > 0; i--) await p.keyboard.press('ControlOrMeta+z') }
    else if (k < 95) { what = 'redo'; await p.keyboard.press('ControlOrMeta+Shift+z') }
    else { what = 'another line'; await sit(p) }
    did[what] = (did[what] ?? 0) + 1
    story.push(`${w} ${what} @${await p.evaluate(() => document.activeElement?.closest?.('[data-edit]')?.dataset.edit?.slice(0, 5) ?? '-')}`)
    // (both windows run meanwhile: a letter that was here and is not, right after this key)
    const now = new Set(await letters(p))
    for (const l of was) if (!now.has(l)) gone.add(l)
    const after = await lines(p), ids = new Set(after.map((x) => x[0]))
    for (const [id] of before) if (!ids.has(id)) deleted.add(id)
    for (const [id, ls] of after) for (const l of ls) if (typed.includes(l)) home.set(l, id)
    for (const l of typed) if (now.has(l)) born.set(l, w) // (with a line selected or no caret, a key writes nothing)
  }
  for (const p of people) await sit(p)
  let bad = '', most = 0
  for (let i = 1; i <= STEPS && !bad; i++) {
    await act(rnd(2))
    if (rnd(4) === 0) await wait(rnd(300))
    if (i % 30 === 10) { const t = rnd(2) ? 'a' : 'b'; away.add(t); did.offline = (did.offline ?? 0) + 1; for (const s of world.log.sockets) if (s.open && s.tag === t) s.cut() }
    if (i % 30 === 0) {
      away.clear()
      await Promise.all(people.map((p) => p.evaluate(() => dispatchEvent(new Event('online')))))
      const t0 = Date.now()
      while (Date.now() - t0 < 30_000 && await body(people[0]) !== await body(people[1])) await wait(100)
      const [a, b] = [await body(people[0]), await body(people[1])]
      if (a !== b) { bad = `step ${i}: not the same: ${a.slice(0, 900)} ## ${b.slice(0, 900)}`; break }
      await wait(500)
      const have = await letters(people[0]), once = new Set(have), lost = [...born.keys()].filter((l) => !once.has(l) && !gone.has(l) && !deleted.has(home.get(l)))
      if (lost.length) bad = `step ${i}: ${lost.length} letters gone that nobody took away: ${lost.join('')} of ${[...new Set(lost.map((l) => born.get(l)))]}`
      const twice = have.length - once.size
      if (twice > most) most = twice
      if (twice && process.argv.includes('--twice')) bad ||= `step ${i}: ${twice} letters twice, in ${JSON.stringify((await lines(people[0])).filter(([, ls]) => ls.some((l) => have.indexOf(l) !== have.lastIndexOf(l))).map(([id, ls]) => `${id}: ${ls.join('')}`))}; ${story.slice(-45).join(', ')}`
      for (const p of people) {
        const off = await p.evaluate(() => window.bento.doc.pages[0].blocks.filter((b) => { const h = document.querySelector(`[data-edit="${b.id}"]`), d = document.createElement('div'); d.innerHTML = b.html ?? ''; return h && h.textContent !== d.textContent }).map((b) => b.id))
        if (off.length) bad ||= `step ${i}: the screen shows something else in ${off}`
        if (p.errors.length) bad ||= `step ${i}: ${p.errors[0]}`
      }
    }
  }
  console.log(`        ${JSON.stringify(did)}, ${born.size} letters, ${world.log.sockets.length} connections${most ? `; ${most} letters were there twice at one time` : ''}`)
  ok(!bad, `${STEPS} steps of two people, one offline ${did.offline} times: the same on both sides, on the screen too, and every letter nobody took away${bad ? `\n        ${bad}` : ''}`)
  ok(born.size > STEPS / 2 && !world.log.other.length, `and it was a real run (${born.size} letters; no socket but the relay's)`)
} catch (e) { ok(false, `the rig stopped: ${String(e?.message ?? e).split('\n')[0]}`) } finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
