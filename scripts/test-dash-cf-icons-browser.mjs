// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Conditional-format icon sets and top-N% — in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-cf-icons-browser.mjs
//
// node scripts/test-dash-cf-icons.ts pins the thresholds; this proves the real
// grid draws them. The built file is opened with a 3-arrows icon set and a
// top-10% rule on a number column of the starter workbook, and the rig asserts
// what is ON SCREEN, measured rather than read back:
//
//   • every numeric cell carries exactly ONE <svg>, built from the fixed set
//     (its data-icon is the icon the engine's own thresholds give that value),
//     and that svg is a real box inside its cell's left edge — not a node of
//     zero size, not drawn over the neighbour;
//   • "Show icon only" leaves the icon and draws no value text;
//   • top 10% fills exactly INT(n × 10%) cells (at least one) — the largest —
//     and no other cell in the column;
//   • a set name that is not one of ours (document data) draws no svg, adds no
//     handler, runs nothing and fetches nothing;
//   • a FORMULA rule that names ANOTHER column (`[Other] = x`, what an Excel
//     `=$B2="x"` imports as) paints exactly the rows where that column holds
//     x — the grid binds the sheet's columns by name, row by row.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const NUMERIC = ['number', 'money', 'int', 'percent']
const dir = mkdtempSync(join(tmpdir(), 'dash-cf-icons-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx0 = await browser.newContext()
  await ctx0.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  await ctx0.routeWebSocket(/.*/, (ws) => ws.close())
  const p0 = await ctx0.newPage()
  await p0.goto('file://' + SHELL)
  await p0.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  const doc = await p0.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await ctx0.close()
  const si = doc.sheets.findIndex((s) => s.kind === 'table' && s.columns.some((c) => NUMERIC.includes(c.type) && !c.formula))
  ok(si >= 0, 'the starter workbook has a table with a stored number column')
  const sheet = doc.sheets[si]
  const col = sheet.columns.find((c) => NUMERIC.includes(c.type) && !c.formula)

  const shell = readFileSync(SHELL, 'utf8')
  const open = async (name, rules) => {
    const d = structuredClone(doc)
    delete d.collab
    d.docId = `zq-cf-icons-${name}`
    d.sheets[si].condfmt = { [col.id]: rules }
    const json = JSON.stringify(d).replace(/</g, '\\u003c')
    const out = shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + json + '\n</scr' + 'ipt>')
    if (out === shell) throw new Error('splice failed')
    const f = join(dir, `${name}.bento.html`)
    writeFileSync(f, out)
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const fetched = []
    await ctx.routeWebSocket(/.*/, (ws) => { fetched.push('WS ' + ws.url()); ws.close() })
    await ctx.route('**/*', (route) => {
      const u = route.request().url()
      if (/^(file|data|blob):/.test(u)) return route.continue()
      fetched.push(u); return route.abort()
    })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('file://' + f)
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
    await page.locator('.dx-tab', { hasText: sheet.name }).first().click()
    await page.waitForFunction((cid) => document.querySelector(`.dg-row[data-rid] .dg-cell[data-col="${CSS.escape(cid)}"]`), col.id)
    const visibility = await page.evaluate(() => document.visibilityState)
    const cells = await page.evaluate((cid) => [...document.querySelectorAll(`.dg-row[data-rid] .dg-cell[data-col="${CSS.escape(cid)}"]`)]
      .map((e) => {
        const r = e.getBoundingClientRect()
        const svgs = [...e.querySelectorAll('svg')]
        const s = svgs[0]?.getBoundingClientRect()
        return {
          row: Number(e.closest('.dg-row').dataset.row),
          text: e.querySelector('.dg-v')?.textContent ?? '',
          bg: getComputedStyle(e).backgroundColor,
          svgs: svgs.length,
          icon: svgs[0]?.dataset.icon ?? null,
          shapes: svgs[0] ? svgs[0].children.length : 0,
          inside: s ? s.width >= 10 && s.height >= 10 && s.left >= r.left && s.right <= r.left + 24 && s.top >= r.top && s.bottom <= r.bottom : false,
        }
      }), col.id)
    // the stored values of those rows, through the app's own data
    const values = await page.evaluate(({ si, cid }) => {
      const s = window.bento.doc.sheets[si]
      const d = s.data[cid]
      const n = s.rids.reduce((a, [, c]) => a + c, 0)
      const out = []
      for (let i = 0; i < n; i++) out.push(d.enc === 'raw' ? d.v[i] : null)
      return out
    }, { si, cid: col.id })
    const handlers = await page.evaluate(() => [...document.querySelectorAll('*')]
      .filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length)
    const ran = await page.evaluate(() => window.__zqRan ?? 0)
    await ctx.close()
    return { cells, values, handlers, ran, fetched, errors, visibility }
  }

  // --- the icon set ----------------------------------------------------------
  const r = await open('arrows', [{ kind: 'iconSet', set: '3Arrows' }])
  ok(r.visibility === 'visible', `the page is visible, so paint is real (${r.visibility})`)
  ok(r.cells.length >= 3, `the formatted column is on screen (${r.cells.length} cells)`)
  ok(r.values.every((v) => v === null || typeof v === 'number'), 'the column stores raw numbers (the expected icons below are computed from them)')
  const nums = r.values.filter((v) => typeof v === 'number')
  const lo = Math.min(...nums), hi = Math.max(...nums)
  const expect = (v) => {
    if (typeof v !== 'number') return null
    const a = lo + (hi - lo) * 0.33, b = lo + (hi - lo) * 0.67
    return `3Arrows/${v >= b ? 2 : v >= a ? 1 : 0}`
  }
  const numeric = r.cells.filter((c) => typeof r.values[c.row] === 'number')
  ok(numeric.length >= 3 && numeric.every((c) => c.svgs === 1),
    `every numeric cell draws exactly ONE svg (${numeric.map((c) => c.svgs).join(',')})`)
  ok(r.cells.filter((c) => typeof r.values[c.row] !== 'number').every((c) => c.svgs === 0),
    'a cell with no number draws none')
  const wrong = numeric.filter((c) => c.icon !== expect(r.values[c.row]))
  ok(wrong.length === 0, `each svg is the icon Excel's 33/67% cut-offs give its value (${wrong.map((c) => `${r.values[c.row]}→${c.icon}`).join(' ') || 'all right'})`)
  ok(new Set(numeric.map((c) => c.icon)).size >= 2, `the column spans more than one icon (${[...new Set(numeric.map((c) => c.icon))].join(' ')})`)
  ok(numeric.every((c) => c.inside && c.shapes >= 1),
    'each svg is a real 14px box with a shape in it, inside its own cell\'s left edge (measured)')
  ok(numeric.every((c) => c.text.trim() !== ''), 'without Show Icon Only the value is still drawn')
  ok(r.errors.length === 0, `no page errors (${r.errors.join('; ')})`)

  const only = await open('only', [{ kind: 'iconSet', set: '5Quarters', iconOnly: true }])
  const onlyNum = only.cells.filter((c) => typeof only.values[c.row] === 'number')
  ok(onlyNum.length >= 3 && onlyNum.every((c) => c.svgs === 1 && c.text === '' && /^5Quarters\/[0-4]$/.test(c.icon)),
    'Show Icon Only: the quarter icon is drawn and the value text is not')

  // --- top 10% ---------------------------------------------------------------
  const t = await open('top', [{ kind: 'topPercent', n: 10, style: { bg: '#ff0000' } }])
  const tn = t.values.filter((v) => typeof v === 'number').sort((a, b) => b - a)
  const k = Math.max(1, Math.floor(tn.length * 0.1))
  const cut = tn[k - 1]
  const shouldHit = t.cells.filter((c) => typeof t.values[c.row] === 'number' && t.values[c.row] >= cut)
  const did = t.cells.filter((c) => c.bg === 'rgb(255, 0, 0)')
  ok(did.length >= 1 && did.length === shouldHit.length && did.every((c) => shouldHit.some((h) => h.row === c.row)),
    `top 10% of ${tn.length} values fills the ${shouldHit.length} cell(s) at or above ${cut} (INT(${tn.length}×10%) = ${k}) and no other (${did.map((c) => t.values[c.row]).join(', ')})`)
  ok(t.cells.length - did.length > 0, 'and leaves the rest of the column unfilled')

  // --- a formula rule that reads another column -------------------------------
  const other = sheet.columns.find((c) => c.id !== col.id && !c.formula && !c.hidden && c.type !== 'date' &&
    !c.name.includes(']') && c.name.toLowerCase() !== 'value' &&
    sheet.columns.filter((x) => x.name.toLowerCase() === c.name.toLowerCase()).length === 1 &&
    sheet.data[c.id]?.enc === 'raw' && sheet.data[c.id].v.some((v) => v !== null && v !== ''))
  ok(!!other, `the sheet has a second stored column to compare with (${other?.name})`)
  if (other) {
    const ov = sheet.data[other.id].v
    const x = ov.find((v) => v !== null && v !== '')
    const lit = typeof x === 'number' ? String(x) : `"${String(x).replace(/"/g, '""')}"`
    const f = await open('formula', [{ kind: 'formula', expr: `[${other.name}] = ${lit}`, style: { bg: '#00ff00' } }])
    const eq = (v) => (typeof x === 'number' ? v === x : typeof v === 'string' && v.trim().toLowerCase() === String(x).trim().toLowerCase())
    const want = f.cells.filter((c) => eq(ov[c.row])).map((c) => c.row)
    const got = f.cells.filter((c) => c.bg === 'rgb(0, 255, 0)').map((c) => c.row)
    ok(want.length >= 1 && want.length < f.cells.length,
      `some rows on screen hold ${lit} in ${other.name}, and some do not (${want.length} of ${f.cells.length})`)
    ok(got.length === want.length && got.every((r, i) => r === want[i]),
      `the rule fills exactly the rows where ${other.name} = ${lit}: [${got.join(',')}] vs [${want.join(',')}]`)
    ok(f.errors.length === 0, `no page errors (${f.errors.join('; ')})`)
  }

  // --- a set name that is not ours --------------------------------------------
  const MARK = 'window.__zqRan=(window.__zqRan||0)+1'
  const h = await open('hostile', [
    { kind: 'iconSet', set: `3Arrows"><img src=x onerror="${MARK}">` },
    { kind: 'cellValue', op: 'notBlank', style: { bold: true } },
  ])
  ok(h.cells.length === r.cells.length, `the column still paints (${h.cells.length} cells)`)
  ok(h.cells.every((c) => c.svgs === 0), 'a set name that is not one of ours draws no svg')
  ok(h.handlers === 0 && h.ran === 0, `no handler attribute exists and nothing ran (${h.handlers}, ${h.ran})`)
  ok(h.fetched.length === 0, `nothing was fetched (${h.fetched.join(' ')})`)
  ok(h.errors.length === 0, `no page errors (${h.errors.join('; ')})`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
