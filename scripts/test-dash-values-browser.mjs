#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// VALUES OF A DOCUMENT ARE SHOWN AS TEXT. A workbook with every field of the format (lib/dash-full-doc.mjs) is opened again and
// again, each time with other values replaced: by a text with markup in it, by a style's address, and by the same text where a list, a
// list of lists or an object belongs. The views and what opens from them are gone through (lib/dash-tour.mjs says which; not page setup, share,
// protection, a cell's history, the list of formulas and the languages). No element or handler of the document's may
// appear, nothing may run, nothing may be fetched, and the saved file is held to the same.
//
// About 40 fields are replaced at once, far apart, and a group in which something goes wrong is split until one field is left.
// A value that keeps the file from opening, a tab from being drawn, or the file from being saved, hides what else is wrong there: it has to be in COSTS,
// and is then looked at by itself. That list is for getting shorter: one that costs nothing any more fails too, until it is taken out.
//
//   node scripts/test-dash-values-browser.mjs [part of a path]     (needs dash/dist-single; LIST=1 prints what costs)
// ALL=1 looks at every known cost again. Without it only those are looked at that carry a text, once for each kind of place it can be in
// (text, style, object, list): the others could only tell that the list is too long, and that is asked before the list is changed.

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fullDoc } from './lib/dash-full-doc.mjs'
import { COSTS } from './lib/dash-costs.mjs'
import { TEXT, tour } from './lib/dash-tour.mjs'
import { formsOf, halves, jobsFor, named, places, replaced } from './lib/values-walk.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
const FORMS = formsOf(TEXT), DECIDES = /(^|\.)(id|sheet|kind|from|rids|data|columns|cells|steps|views|tiles|bind|story|comments|tableViews|chartData:c1|chartAt:c1|placed|pivot|binding|anchor|enc)$|^sheets\.\d+$|\.columns\.\d+$/, AT_ONCE = Number(process.env.AT_ONCE ?? 4), only = process.argv[2] ?? ''
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'dash-values-'))
let made = 0
const write = (d) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + JSON.stringify(d).replace(/</g, '\\u003c') + '\n</scr' + 'ipt>')); return f }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const worker = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' }), fetched = []
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(file|data|blob):/.test(u) && !u.endsWith('/x')) return r.continue(); fetched.push(u); return r.abort() })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* no storage */ } })
  /** `holes`: what must never be; `costs`: what does not open, is not drawn or cannot be saved */
  const asked = () => [...new Set(fetched)].filter((u) => !/:9\/h$/.test(u)).map((u) => `asked for ${u.slice(-30)}`) // (that one is the link of the example itself)
  const visit = async (d) => {
    fetched.length = 0
    const p = await ctx.newPage(), errors = [], f = write(d); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.dismiss().catch(() => {}))
    try {
      await p.goto('file://' + f)
      const opened = await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dx-tab'), null, { timeout: 6000 }).then(() => true, () => false)
      await p.waitForTimeout(60)
      const r = opened ? await Promise.race([p.evaluate(tour), new Promise((_, no) => setTimeout(() => no(new Error('no answer in 40 s')), 40_000))]) : await p.evaluate(() => ({ bad: document.querySelector('img[src="x"]') ? ['instead of the file'] : [], ran: window.ran || 0, threw: [], saves: '', tabs: 0 }))
      return { unseen: r.unseen ?? [], holes: [...r.bad, ...(r.ran ? [`ran ${r.ran} times`] : []), ...asked()], costs: !opened ? 'does not open' : errors[0] ?? r.threw[0] ?? (r.saves ? `cannot be saved: ${r.saves}` : r.tabs < 3 ? `${r.tabs} tabs` : r.drawn.some((n) => !n) ? 'a sheet is not drawn' : '') }
    } catch (e) { return { unseen: [], holes: asked(), costs: String(e.message).split('\n')[0] } } finally { await p.close({ runBeforeUnload: false }).catch(() => {}); rmSync(f, { force: true }) }
  }
  return visit
}

const all = places(fullDoc(), ['format', 'version', 'docId', 'sheets']), jobs = jobsFor(all.filter((p) => named(p).includes(only)), FORMS, COSTS, 40, (p) => DECIDES.test(named(p)), 10).filter((j) => process.env.ALL || !(COSTS[j.form] ?? []).includes(named(j.list[0])) || ['text', 'style', 'object', 'list'].includes(j.form)), found = [], hides = [], done = [], costs = new Map()
let looked = 0
try {
  const plain = await worker(), base = await plain(fullDoc())
  ok(!base.holes.length && !base.costs, `the document as it is: every view is drawn, and it saves (${base.holes} ${base.costs})`)
  ok(!base.unseen.length, `every step of the look shows what it is about${base.unseen.length ? `: not ${base.unseen.join(', ')}` : ''}`)
  if (!jobs.length) throw new Error(`no place has "${only}" in its name`)
  if (base.costs || base.unseen.length) throw new Error('nothing to compare with')
  // A file of a later version is not repaired, and keeps its own ids: all places once more with the text, 60 in one.
  // (It is read only, and is saved as it is.)
  const later = places(fullDoc(), ['format', 'version', 'docId', 'sheets', 'policy']).filter((p) => named(p).includes(only))
  for (const j of jobsFor(later, { text: TEXT }, { text: COSTS.later ?? [] }, 60, (p) => DECIDES.test(named(p)) && !/\.id$/.test(named(p)))) jobs.push({ ...j, form: 'text, later version', later: true })
  const next = async () => {
    const visit = await worker()
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const d = replaced(fullDoc(), j.list, j.v); if (j.later) d.policy = 'later'
      const r = await visit(d); looked++
      if (process.env.LIST && looked % 50 === 0) console.error(`${looked} looks, ${jobs.length} to go`)
      if (j.list.length > 1) { if (r.holes.length || r.costs) jobs.unshift(...halves(j)); continue }
      const at = named(j.list[0]); done.push(`${j.later ? 'later' : j.form} ${at}`)
      if (r.holes.length) found.push(`${at}, ${j.form}: ${r.holes.slice(0, 4).join(', ')}`)
      if (r.costs) costs.set(`${j.later ? 'later' : j.form} ${at}`, r.costs)
      else if (r.unseen.length && !j.later) hides.push(`${j.form} ${at}: ${r.unseen.join(', ')}`)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next))
  ok(!found.length, `${all.length} places, ${Object.keys(FORMS).length} kinds of value, ${looked} looks through every view: shown as text everywhere${found.length ? `\n        ${found.slice(0, 20).join('\n        ')}` : ''}`)
  const seen = new Set(done), known = new Set(Object.entries(COSTS).flatMap(([f, l]) => l.map((p) => `${f} ${p}`))), fresh = [...costs].filter(([k]) => !known.has(k)), better = [...known].filter((k) => k.includes(only) && seen.has(k) && !costs.has(k))
  if (process.env.LIST) for (const [k, why] of costs) console.log(`COST ${k} :: ${why.slice(0, 110)}`)
  if (process.env.LIST) for (const h of hides) console.log(`NOT SEEN ${h.slice(0, 200)}`)
  ok(!fresh.length, `no other value keeps the file from opening, a view from being drawn or the file from being saved (${known.size} known)${fresh.length ? `\n        ${fresh.slice(0, 20).map((x) => x.join(': ')).join('\n        ')}` : ''}`)
  ok(!better.length, `the list of those is as short as it can be${better.length ? `\n        ${better.slice(0, 20).join('\n        ')}` : ''}`)
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
