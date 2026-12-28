#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// VALUES OF A DOCUMENT ARE SHOWN AS TEXT. A space with every field of the format
// (lib/spaces-full-doc.mjs) is opened again and again, each time with other values replaced: by a text with markup in it, by
// addresses, and by the same text where a list or an object belongs. Every view is gone through (lib/spaces-tour.mjs). No element
// or handler of the document's may appear, nothing may run, nothing may be asked for, and the files it writes are held to the same.
//
// About 40 fields are replaced at once, far apart, and a group in which something goes wrong is split until one field is left.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-values-browser.mjs [part of a path]
//   --all      every kind of value, not only the four that carry text or an address (about 40 minutes)
//   --damaged  also fail when a value keeps the space from opening, a page from being drawn or the file from being saved
//   LIST=1 prints each look, FORMS=text,null looks at these kinds only, SPACES_SHELL=<file> another build
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fullDoc } from './lib/spaces-full-doc.mjs'
import { TEXT, tour } from './lib/spaces-tour.mjs'
import { formsOf, halves, jobsFor, named, places, replaced } from './lib/values-walk.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const shell = readFileSync(process.env.SPACES_SHELL ?? new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const OPEN = 'id="bento-doc">', at = shell.indexOf(OPEN) + OPEN.length, end = shell.indexOf('</' + 'script>', at)
const all = formsOf(TEXT)
const FORMS = Object.fromEntries(Object.entries({ ...all, far: 'http://127.0.0.1:9/g.png', colour: 'rgb(0,0,0) url(http://127.0.0.1:9/f)', runs: 'javascript:window.ran=1//', page: 'data:text/html,<script>top.ran=1</script>' }).filter(([k]) => process.env.FORMS ? process.env.FORMS.split(',').includes(k) : process.argv.includes('--all') || ['text', 'address', 'colour', 'far'].includes(k)))
const DECIDES = /(^|\.)(id|type|key|vt|parent|home|blocks|pages|fields|options|types|layout|source|filter|trashed|archived|journal|page|body|put|order|revisions|sort|has|kind)$|^pages\.\d+$|\.blocks\.\d+$/
const only = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '', AT_ONCE = Number(process.env.AT_ONCE ?? 4), LIMIT = 60_000, DAMAGED = process.argv.includes('--damaged')
let checks = 0, failures = 0, made = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const dir = mkdtempSync(join(tmpdir(), 'spaces-values-'))
const open = new Set()
/** A browser each: a value that freezes the page takes its browser with it, and nobody else's. */
async function worker() {
  let one = await visitor()
  return async (d) => {
    let t
    const late = new Promise((r) => { t = setTimeout(() => r(null), LIMIT) }), r = await Promise.race([one.visit(d), late])
    clearTimeout(t)
    if (r) return r
    one.browser.close().catch(() => {}); open.delete(one.browser)
    one = await visitor()
    return { holes: [], unseen: [], costs: `no answer in ${LIMIT / 1000} s` }
  }
}
async function visitor() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
  open.add(browser)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', timezoneId: 'UTC' }), asked = []
  await ctx.routeWebSocket(/.*/, (s) => { asked.push(s.url()); s.close() })
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(file|data|blob):/.test(u) && !u.endsWith('/x')) return r.continue(); asked.push(u); return r.abort() })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off'); localStorage.setItem('bento-author', 'Me') } catch { /* none */ } })
  const visit = async (d) => {
    asked.length = 0
    const p = await ctx.newPage(), errors = [], f = join(dir, `${++made}.bento.html`)
    writeFileSync(f, shell.slice(0, at) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(end))
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.dismiss().catch(() => {}))
    try {
      await p.goto('file://' + f)
      const opened = await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'), null, { timeout: 6000 }).then(() => true, () => false)
      if (!opened) return { holes: [...await p.evaluate(() => [...(window.ran ? ['ran'] : []), ...(document.querySelector('img[src="x"]') ? ['instead of the file'] : [])]), ...asked], costs: `does not open: ${errors[0] ?? await p.evaluate(() => window.bento?.refused ? 'refused' : 'nothing said')}`, unseen: [] }
      const kept = await p.evaluate(() => JSON.stringify(window.bento.doc))
      const r = await p.evaluate(tour, false)
      return { r, kept, unseen: r.unseen, holes: [...r.bad, ...(r.ran ? [`ran ${r.ran} times`] : []), ...[...new Set(asked)].map((u) => `asked for ${u.slice(0, 60)}`)], costs: errors[0] ?? r.threw[0] ?? (r.saves ? `cannot be saved: ${r.saves}` : r.drawn.includes(0) ? 'a page is not drawn' : '') }
    } catch (e) { return { unseen: [], holes: [...asked], costs: String(e.message).split('\n')[0] } } finally { await p.close({ runBeforeUnload: false }).catch(() => {}); rmSync(f, { force: true }) }
  }
  return { browser, visit }
}

const found = [], costs = [], hides = []
let looked = 0
try {
  const plain = await worker(), base = await plain(fullDoc())
  if (process.env.LIST) console.log(JSON.stringify(base.r, null, 1))
  ok(!base.holes.length && !base.costs, `the space as it is: every page is drawn, and it saves (${base.holes} ${base.costs})`)
  ok(!base.unseen.length, `every step of the tour shows what it is about${base.unseen.length ? `: not ${base.unseen.join(', ')}` : ''}`)
  if (process.env.BASE) throw new Error('only the space as it is')
  const list = places(fullDoc(), ['format', 'version', 'docId']).filter((p) => named(p).includes(only))
  const jobs = jobsFor(list, FORMS, {}, 40, (p) => DECIDES.test(named(p)), 20)
  if (process.env.LIST) console.error(`${list.length} places, ${jobs.length} groups`)
  const next = async () => {
    const visit = await worker()
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const t0 = Date.now(), r = await visit(replaced(fullDoc(), j.list, j.v)); looked++
      if (process.env.LIST) console.error(`${looked}/${looked + jobs.length} ${j.form} x${j.list.length} ${((Date.now() - t0) / 1000).toFixed(1)}s ${j.list.length < 3 ? j.list.map(named).join(' ') : ''} ${r.costs} ${r.holes.slice(0, 2)}`.slice(0, 260))
      if (j.list.length > 1) { if (r.holes.length || (r.costs && DAMAGED)) jobs.unshift(...halves(j)); continue }
      const n = `${j.form} ${named(j.list[0])}`
      if (r.holes.length) found.push(`${n}: ${r.holes.slice(0, 4).join(', ')}`)
      if (r.costs && DAMAGED && !(named(j.list[0]) === 'pages' && /refused$/.test(r.costs))) costs.push(`${n}: ${r.costs}`)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next))
  if (process.env.LIST) { for (const c of costs) console.log(`COST ${c.slice(0, 200)}`); for (const f of found) console.log(`HOLE ${f.slice(0, 260)}`) }
  ok(!found.length, `${list.length} places, ${Object.keys(FORMS).length} kinds of value, ${looked} looks through every view: shown as text everywhere${found.length ? `\n        ${found.slice(0, 20).join('\n        ')}` : ''}`)
  if (DAMAGED) ok(!costs.length, `no value keeps the file from opening, a page from being drawn or the file from being saved${costs.length ? ` (${costs.length} do)\n        ${costs.slice(0, 20).join('\n        ')}` : ''}`)
} catch (e) { ok(false, `the rig stopped: ${String(e?.message ?? e).split('\n')[0]}`) } finally { await Promise.all([...open].map((b) => b.close())); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
