// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A colour from the document draws only as a colour — in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-colours-browser.mjs
//
// node scripts/test-dash-colours.ts holds every paint function's table; this
// proves the real grid reaches them. The built file is opened with
// conditional formats whose colours are a CONTROL (a real colour, which must
// paint: a background, a text colour and a data bar) and then values that are
// not colours (a quote that would end the style attribute, a declaration that
// would fetch). Every formatted cell and bar is hovered; no handler may exist,
// nothing may run, nothing may be fetched — and the bars must still draw.
// Then the same texts in every field a cell has for its look, its format and
// its note, in all four places a cell is drawn: from a file, and written by a
// colleague in a live session (two windows of one browser), copied and pasted.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'dash-colours-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // the starter workbook, as the shell boots it
  const ctx0 = await browser.newContext()
  await ctx0.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  await ctx0.routeWebSocket(/.*/, (ws) => ws.close())
  const p0 = await ctx0.newPage()
  await p0.goto('file://' + SHELL)
  await p0.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  const doc = await p0.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await ctx0.close()
  const si = doc.sheets.findIndex((s) => s.kind === 'table' &&
    s.columns.some((c) => ['number', 'money', 'int', 'percent'].includes(c.type)))
  ok(si >= 0, 'the starter workbook has a table with a number column')
  const sheet = doc.sheets[si]
  const col = sheet.columns.find((c) => ['number', 'money', 'int', 'percent'].includes(c.type))

  const shell = readFileSync(SHELL, 'utf8')
  const open = async (name, colour) => {
    // Its own docId and NO collab block: the starter carries live
    // credentials, and files sharing them are one room on the relay — the
    // runs would merge into each other, and a rig must not reach the network.
    const d = structuredClone(doc)
    delete d.collab
    d.docId = `zq-colours-${name}`
    d.sheets[si].condfmt = {
      [col.id]: [
        { kind: 'colorScale', colors: [colour, '#00ff00'] },
        { kind: 'cellValue', op: 'notBlank', style: { color: colour } },
        { kind: 'dataBar', color: colour },
      ],
    }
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
      if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue()
      fetched.push(u); return route.abort()
    })
    // (the check for updates at launch is no part of this: off, as in Settings)
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* no storage */ } })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('file://' + f)
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
    await page.locator('.dx-tab', { hasText: sheet.name }).first().click()
    await page.waitForTimeout(400)
    const cells = await page.evaluate((cid) => [...document.querySelectorAll(`.dg-row[data-rid] .dg-cell[data-col="${CSS.escape(cid)}"]`)]
      .slice(0, 15).map((e) => {
        const r = e.getBoundingClientRect()
        const bar = e.querySelector('.dg-bar')
        return {
          x: r.x + r.width / 2, y: r.y + r.height / 2,
          bg: getComputedStyle(e).backgroundColor, fg: getComputedStyle(e).color,
          bar: bar ? getComputedStyle(bar).backgroundColor : null,
          barW: bar ? bar.getBoundingClientRect().width : 0,
        }
      }), col.id)
    // every element in the grid, attributes and all: not one handler
    const handlers = await page.evaluate(() => [...document.querySelectorAll('*')]
      .filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length)
    for (const c of cells) { await page.mouse.move(c.x, c.y); await page.waitForTimeout(20) }
    for (const c of cells) { await page.mouse.move(c.x - 30, c.y); await page.waitForTimeout(10) }
    const ran = await page.evaluate(() => window.__zqRan ?? 0)
    await ctx.close()
    return { cells, handlers, ran, fetched, errors }
  }

  // ---- the control: a real colour paints all three ways
  const ctrl = await open('control', '#ff0000')
  ok(ctrl.cells.length >= 3, `control: the formatted column is on screen (${ctrl.cells.length} cells)`)
  ok(ctrl.cells.some((c) => c.bg === 'rgb(255, 0, 0)'), `control: the colour scale paints its red stop (${[...new Set(ctrl.cells.map((c) => c.bg))].slice(0, 4).join(' | ')})`)
  ok(ctrl.cells.every((c) => c.fg === 'rgb(255, 0, 0)'), 'control: the cell-value rule paints the text red')
  ok(ctrl.cells.some((c) => c.bar === 'rgb(255, 0, 0)' && c.barW > 0), 'control: the data bars draw red')
  ok(ctrl.errors.length === 0, `control: no page errors (${ctrl.errors.join('; ')})`)

  // ---- values that are not colours
  const MARK = 'window.__zqRan=(window.__zqRan||0)+1'
  const hostile = {
    'quote': `x" onmouseover="${MARK}`,
    'quote-hex': `#f00" onmouseover="${MARK}" x="`,
    'single': `x' onmouseover='${MARK}`,
    'fetch': 'red;background:url(http://127.0.0.1:9/zq-fetch)',
    'img': `red"><img src=x onerror="${MARK}">`,
  }
  for (const [name, colour] of Object.entries(hostile)) {
    const r = await open(name, colour)
    ok(r.cells.length === ctrl.cells.length, `${name}: the column still paints (${r.cells.length} cells)`)
    ok(r.handlers === 0, `${name}: no element carries an event-handler attribute (${r.handlers})`)
    ok(r.ran === 0, `${name}: hovering every cell runs nothing (${r.ran})`)
    ok(r.fetched.length === 0, `${name}: nothing is fetched (${r.fetched.join(', ')})`)
    ok(r.cells.some((c) => c.barW > 0), `${name}: the data bars still draw, in the default colour`)
    ok(r.cells.some((c) => c.bg === 'rgb(0, 255, 0)'), `${name}: the colour scale's good stop still paints`)
    ok(r.errors.length === 0, `${name}: no page errors (${r.errors.join('; ')})`)
  }

  // ---- a cell's own fields
  const FIELDS = ['align', 'bold', 'italic', 'underline', 'wrap', 'color', 'bg', 'border', 'borderColor', 'borderStyle', 'format', 'note']
  const texts = [`"><img src=x onerror="${MARK}">`, `left" onmouseover="${MARK}`, 'left;background:url(http://127.0.0.1:9/zq-fetch)']
  // one cell for each field and text: a spreadsheet's, a merged one's, a dataset's, one of a table placed on the sheet
  const cells = {}, merges = [], over = {}, n = FIELDS.length * texts.length
  FIELDS.forEach((f, i) => texts.forEach((x, j) => {
    const r = i * texts.length + j + 1
    cells[`A${r}`] = { v: r, [f]: x }; cells[`C${r}`] = { v: r, [f]: x }; merges.push(`C${r}:D${r}`); over[`k:${r}`] = { [f]: x }
  }))
  cells.F1 = { v: 'mid', align: 'center' }; cells.F2 = { v: 5, align: 'left' }
  const tableOf = (id, extra) => ({ id, name: id, kind: 'table', rids: [[1, n]], nextRid: n + 1, steps: [], columns: [{ id: 'k', name: 'K', type: 'number' }], data: { k: { enc: 'raw', v: Array.from({ length: n }, (_, i) => i + 1) } }, cells: over, ...extra })
  const look = async (name, sheets, before) => {
    const f = join(dir, `${name}.bento.html`), d = { format: 'bento/dash', version: 1, docId: `zq-cells-${name}`, title: 'T', sheets }
    writeFileSync(f, shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + JSON.stringify(d).replace(/</g, '\\u003c') + '\n</scr' + 'ipt>'))
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1300 }, permissions: ['clipboard-read', 'clipboard-write'] }), fetched = [], errors = []
    await ctx.routeWebSocket(/.*/, (ws) => { fetched.push('WS ' + ws.url()); ws.close() })
    await ctx.route('**/*', (route) => { const u = route.request().url(); if (/^(file|data|blob):/.test(u)) return route.continue(); fetched.push(u); return route.abort() })
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* no storage */ } })
    const window1 = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto('file://' + f); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); return p }
    const p = await window1()
    if (before) await before(p, window1)
    for (const tab of await p.locator('.dx-tab').all()) {
      await tab.click(); await p.waitForTimeout(250)
      for (const key of await p.locator('.dg-row .dg-cell:not(.dg-gutter)').all().then((l) => l.slice(0, 60))) { await key.hover({ timeout: 300, force: true }).catch(() => {}) }
      const r = await p.evaluate(() => [window.__zqRan ?? 0, [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length, document.querySelectorAll('.dg-scroll img').length])
      ok(JSON.stringify(r) === '[0,0,0]' && !fetched.length && !errors.length, `${name}, ${await tab.innerText().then((t) => t.split('\n')[0])}: nothing runs, no handler, no element of the document's, nothing fetched (${r} ${fetched} ${errors})`)
    }
    return [p, ctx]
  }
  const all = () => [{ id: 'g', name: 'Cells', kind: 'canvas', cells, merges }, tableOf('Data', {}), { id: 'h', name: 'Host', kind: 'canvas', cells: {} }, tableOf('Placed', { placed: { on: 'h', r: 1, c: 1 } })]
  {
    const [p, ctx] = await look('from-a-file', all())
    await p.locator('.dx-tab', { hasText: 'Cells' }).click(); await p.waitForTimeout(200)
    const at = (k) => p.evaluate((k) => getComputedStyle(document.querySelector(`.dg-cell[data-key="${k}"]`)).textAlign, k)
    ok(await at('F1') === 'center' && await at('F2') === 'left' && await at('A1') === 'right', `an alignment is one of three, and anything else is none (${await at('F1')}, ${await at('F2')}, ${await at('A1')})`)
    ok(await p.evaluate(() => window.bento.doc.sheets[0].cells.A1.align.startsWith('">')), 'and the file keeps what it holds')
    await ctx.close()
  }
  {
    const empty = [{ id: 'g', name: 'Cells', kind: 'canvas', cells: { A1: { v: 1 } } }, tableOf('Data', { cells: {} })]
    const [p, ctx] = await look('from-a-colleague', empty, async (p, another) => {
      const q = await another(); await q.waitForTimeout(400)
      await q.evaluate(([cells, over]) => { window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells }); window.bento.commit({ op: 'setOverrides', sheet: 'Data', keys: Object.keys(over), v: Object.values(over) }) }, [cells, over])
      await p.bringToFront(); await p.waitForFunction(() => window.bento.doc.sheets[0].cells.A2 && window.bento.doc.sheets[1].cells?.['k:1'], null, { timeout: 8000 })
    })
    await ctx.close(); void p
  }
  // ---- the steps of a story, in its panel: a list is counted, and what is no list is not one
  for (const how of ['from-a-file', 'from-a-colleague']) {
    const steps = texts.flatMap((x, i) => [{ length: x }, x, [x], { 0: x }].flatMap((v, j) => ['filters', 'sorts', 'caption', 'notes', 'chart', 'viz', 'id', 'sheet'].map((k) => ({ id: `s${i}${j}${k}`, sheet: 'Data', caption: 'c', [k]: k === 'chart' || k === 'viz' ? { kind: v } : v }))))
    steps.unshift({ id: 'good', sheet: 'Data', caption: 'c', filters: ['a', 'b'].map((v) => ({ col: 'c', pred: { op: 'contains', value: v } })), sorts: [{ col: 'c', dir: 'asc' }] })
    const story = { steps }, sheets = [tableOf('Data', { cells: {} })], f = join(dir, `story-${how}.bento.html`)
    writeFileSync(f, shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + JSON.stringify({ format: 'bento/dash', version: 1, docId: `zq-story-${how}`, title: 'T', sheets, ...(how === 'from-a-file' ? { story } : {}) }).replace(/</g, '\\u003c') + '\n</scr' + 'ipt>'))
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), fetched = []
    await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    await ctx.route('**/*', (route) => { const u = route.request().url(); if (/^(file|data|blob):/.test(u) && !/\/x$/.test(u)) return route.continue(); fetched.push(u); return route.abort() })
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* no storage */ } })
    const show = async () => { const p = await ctx.newPage(); await p.goto('file://' + f); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); return p }
    const p = await show()
    if (how === 'from-a-colleague') { const q = await show(); await q.waitForTimeout(400); await q.evaluate((story) => window.bento.commit({ op: 'setDocProps', props: { story } }), story); await p.bringToFront(); await p.waitForFunction(() => window.bento.doc.story?.steps?.length > 9, null, { timeout: 8000 }) }
    await p.evaluate(() => document.querySelector('[data-act="story"]').click()); await p.waitForSelector('.ds-editor .ds-step'); await p.waitForTimeout(300)
    const r = await p.evaluate(() => [window.__zqRan ?? 0, [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length, document.querySelectorAll('.ds-editor img').length])
    ok(JSON.stringify(r) === '[0,0,0]' && !fetched.length, `a story ${how}: nothing runs, no handler, no element of the document's, nothing fetched (${r} ${fetched.slice(0, 2)})`)
    ok(/2f · 1↕/.test(await p.locator('.ds-editor .ds-meta').first().innerText()), 'and a real one says how many filters and sorts it has')
    await ctx.close()
  }
  {
    const [, ctx] = await look('copied-and-pasted', [...all(), { id: 'to', name: 'To', kind: 'canvas', cells: {} }], async (p) => {
      for (const [from, sel, to] of [['Cells', '.dg-cell[data-key="A1"]', 'A1'], ['Data', '.dg-row[data-row="0"] .dg-cell[data-col="k"]', 'C1']]) {
        await p.locator('.dx-tab', { hasText: from }).first().click(); await p.locator(sel).first().click()
        for (let i = 0; i < 30; i++) await p.keyboard.press('Shift+ArrowDown')
        await p.keyboard.press('Control+c'); await p.locator('.dx-tab', { hasText: 'To' }).click(); await p.locator(`.dg-cell[data-key="${to}"]`).click(); await p.keyboard.press('Control+v'); await p.waitForTimeout(200)
      }
      ok(await p.evaluate(() => Object.keys(window.bento.doc.sheets.find((s) => s.id === 'to').cells).length) === 62, 'both were pasted')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
