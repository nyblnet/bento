#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two people change one line at once, in slides and in spaces: every pair of small edits
// (bold, italic, a link, a letter, a deletion, a paste, two places), in every order of arrival.
//
//   node scripts/test-format-orders-browser.mjs --few    a part of it, in the quick check
//   node scripts/test-format-orders-browser.mjs          all of it (about 20 s)
//
// No letter may go missing, and the copies must agree. (One that is deleted while the other formats
// it can come back.) Formatting cannot always come out as
// both meant it: a mark is two tags in the text, and where both format the same or touching words
// they cross; `parts`, where only some ops of a change have arrived when the other writes, is worse,
// and rare. LIMITS holds how often that was so on 28 December 2026, and no change may make it
// more. Fewer is good: then lower the limit.
//
// Nothing here is timed or random. But in slides the browser itself makes the edits, so another
// version of it can give other numbers with no change of ours (Chromium 149 and 158 give these).
//
// The engine and the browser's own editing, without the apps (scripts/lib/format-orders.ts).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const FEW = process.argv.includes('--few')
const root = fileURLToPath(new URL('..', import.meta.url))
const LIMITS = {
  'slides plain few': { lost: 40 },
  'slides bold few': { returned: 16, twice: 20, lost: 120, spread: 64, back: 16 },
  'slides link few': { returned: 8, twice: 4, lost: 52, spread: 12, back: 12 },
  'spaces plain few': { lost: 40 },
  'spaces bold few': { returned: 16, twice: 20, lost: 120, spread: 76, back: 16 },
  'spaces link few': { returned: 8, twice: 4, lost: 76, spread: 12, back: 12 },
  'slides plain': { lost: 112 },
  'slides bold': { returned: 71, twice: 68, lost: 288, spread: 160, back: 48 },
  'slides link': { returned: 55, twice: 20, lost: 216, spread: 64, back: 20 },
  'spaces plain': { lost: 112 },
  'spaces bold': { returned: 71, twice: 68, lost: 312, spread: 232, back: 80 },
  'spaces link': { returned: 55, twice: 20, lost: 256, spread: 64, back: 20 },
  'slides plain parts': { lost: 254, spread: 736 },
  'slides bold parts': { returned: 83, twice: 76, lost: 544, spread: 2998, back: 50 },
  'slides link parts': { returned: 59, twice: 20, lost: 324, spread: 3025, back: 22 },
  'spaces plain parts': { lost: 344, spread: 1209 },
  'spaces bold parts': { returned: 83, twice: 76, lost: 580, spread: 3150, back: 105 },
  'spaces link parts': { returned: 59, twice: 20, lost: 531, spread: 5326, back: 36 },
}
/** At least so many orders in each row. */
const RUNS = { few: 3700, all: 13500, parts: 25000 }

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'format-orders-'))
execFileSync(join(root, 'slides/node_modules/.bin/esbuild'), [join(root, 'scripts/lib/format-orders.ts'), '--bundle', '--format=iife', '--global-name=orders', '--log-level=error', `--outfile=${join(dir, 'page.js')}`])
const page = readFileSync(join(dir, 'page.js'), 'utf8')
rmSync(dir, { recursive: true, force: true })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true }), version = browser.version()
const jobs = []
for (const parts of FEW ? [false] : [false, true]) for (const app of ['slides', 'spaces']) for (const line of ['plain', 'bold', 'link']) jobs.push({ app, line, parts })
const results = await Promise.all(jobs.map(async ({ app, line, parts }) => {
  const p = await (await browser.newContext()).newPage()
  await p.addScriptTag({ content: page })
  return p.evaluate((a) => window.orders.count(...a), [app, line, parts, FEW])
}))
await browser.close()

for (const [i, { app, line, parts }] of jobs.entries()) {
  const { runs, idle, faults: { apart, whole, ...rest }, first } = results[i], name = `${app} ${line}${parts ? ' parts' : ''}${FEW ? ' few' : ''}`
  if (process.env.SHOW) console.log(JSON.stringify(name), runs, JSON.stringify(rest), first)
  const limit = LIMITS[name] ?? {}, over = Object.keys(rest).filter((k) => !(rest[k] <= (limit[k] ?? 0)))
  ok(!idle && runs >= RUNS[parts ? 'parts' : FEW ? 'few' : 'all'], `${name}: every edit changes the line, and none is left out (${idle} idle, ${runs} runs)`)
  ok(!apart && !whole, `${name}: ${runs} runs, the copies agree and no line went as one value${first.apart ?? first.whole ?? ''}`)
  ok(!over.length, `${name}: no more faults than there were (${Object.entries(rest).map(([k, v]) => `${k} ${v}/${limit[k] ?? 0}`).join(', ')})${over.map((k) => `\n          ${k}: ${first[k]}`).join('')}`)
}
console.log(`\nChromium ${version}\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
