#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// VALUES ARE SHOWN AS TEXT, WHEREVER THEY COME FROM: from an .xlsx and a .csv, from the backup of a browser that was closed and
// from the version history, from a colleague's window, and in the window that an audience sees. The same text, the same look at
// every view as test-dash-values-browser.mjs, which replaces every field of a file.
//
// Of the .xlsx every attribute and every text of every part is replaced, 30 at a time. A file that dash refuses is a good answer.
//
//   node scripts/test-dash-values-from-browser.mjs [part of a heading]     (needs dash/dist-single)

import { createRequire, registerHooks } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fullDoc } from './lib/dash-full-doc.mjs'
import { TEXT, tour } from './lib/dash-tour.mjs'

registerHooks({ load: (u, c, n) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) })
const part = (n) => !process.argv[2] || n.includes(process.argv[2])
const { exportXlsx } = await import('../dash/src/xlsx.ts'), { readZip, writeZip } = await import('../dash/src/zip.ts')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-from-'))
let made = 0
const write = (d) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + JSON.stringify(d).replace(/</g, '\\u003c') + '\n</scr' + 'ipt>')); return 'file://' + f }
/** the texts that people write, each with TEXT behind it */
const FREE = new Set(['name', 'title', 'text', 'author', 'note', 'desc', 'unit', 'caption', 'notes', 'label', 'message', 'help', 'formTitle', 'formNote', 'why', 'company', 'subject', 'event', 'keywords', 'as', 'owner', 'header', 'footer', 'v'])
const texted = (x, k) => (Array.isArray(x) ? x.map((y) => (typeof y === 'string' && ['v', 'dict', 'options', 'list'].includes(k) ? y + TEXT : texted(y, k)))
  : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([q, y]) => [q, typeof y === 'string' && FREE.has(q) ? y + TEXT : texted(y, q)])) : x)

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const context = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' }); ctx.asked = []
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(file|data|blob|about):/.test(u) && !u.endsWith('/x')) return r.continue(); ctx.asked.push(u); return r.abort() })
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* no storage */ } })
  return ctx
}
const open = async (ctx, url) => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dx-tab')); return p }
const holes = async (p, ctx, f = tour) => { const r = await Promise.race([p.evaluate(f), new Promise((y) => setTimeout(() => y({ bad: [], late: true }), 40_000))]).catch((e) => ({ bad: [], late: String(e.message).split('\n')[0] })); return { list: [...r.bad, ...(r.ran ? [`ran ${r.ran} times`] : []), ...ctx.asked.filter((u) => !/:9\/h$/.test(u)).map((u) => `asked for ${u.slice(-30)}`)], late: r.late } }
const LOOK = () => ({ bad: [...document.querySelectorAll('*')].some((e) => e.getAttribute('src') === 'x' || [...e.attributes].some((a) => /^on/i.test(a.name))) ? ['the page'] : [], ran: window.ran || 0 })
const said = (h) => `(${h.list.slice(0, 5).join(', ')}${h.late ? ` no answer: ${h.late}` : ''})`

const drop = (p, bytes, name) => p.evaluate(([b64, name]) => {
  const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name))
  const el = document.querySelector('.dg-scroll') ?? document.body
  for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
}, [Buffer.from(bytes).toString('base64'), name])
const small = () => ({ format: 'bento/dash', version: 1, docId: `from-${++made}`, title: 'T', sheets: [{ id: 'g0', name: 'Start', kind: 'canvas', cells: { A1: { v: 1 } } }] })
/** what came of a file: another sheet, or a sentence */
const taken = (p) => p.waitForFunction(() => window.bento.doc.sheets.length > 1 || /could not be|cannot be|not a |damaged|nothing/i.test(document.querySelector('.dx-findings, [class*=finding]')?.innerText ?? ''), null, { timeout: 8000 }).then(() => p.evaluate(() => window.bento.doc.sheets.length > 1), () => null)

try {
  if (part('an .xlsx')) {
    console.log('an .xlsx')
    const parts = await readZip((await exportXlsx(texted(fullDoc()))).bytes), names = [...parts.keys()], dec = new TextDecoder(), enc = new TextEncoder()
    const xml = new Map(names.filter((n) => /\.(xml|rels|vml)$/.test(n)).map((n) => [n, dec.decode(parts.get(n))]))
    const SAFE = TEXT.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // every attribute and every text, up to twice for the same element and name in a part
    const at = []
    for (const [n, t] of xml) {
      const seen = new Map()
      for (const tag of t.matchAll(/<([\w:]+)((?:\s+[\w:.-]+="[^"]*")*)\s*\/?>([^<]*)/g)) {
        const once = (what, from, to) => { const k = `${tag[1]} ${what}`, c = seen.get(k) ?? 0; if (c < 2) { seen.set(k, c + 1); at.push({ n, from, to, k: `${n} ${k}` }) } }
        const head = tag.index + 1 + tag[1].length
        for (const a of tag[2].matchAll(/([\w:.-]+)="([^"]*)"/g)) if (!/^xmlns/.test(a[1])) once(a[1], head + a.index + a[1].length + 2, head + a.index + a[1].length + 2 + a[2].length)
        if (tag[3].trim()) { const s = tag.index + tag[0].length - tag[3].length; once('text', s, s + tag[3].length) }
      }
    }
    const build = (list) => { const by = new Map(); for (const x of list) by.set(x.n, [...(by.get(x.n) ?? []), x]); return writeZip(names.map((name) => ({ name, data: !by.has(name) ? parts.get(name) : enc.encode(by.get(name).sort((a, b) => b.from - a.from).reduce((t, x) => t.slice(0, x.from) + SAFE + t.slice(x.to), xml.get(name))) }))) }
    // (these hold the package together: together they would only be refused, so few go into each file)
    const bone = (x) => /\b(Id|Target|Type|ContentType|PartName|Extension|r:id|sheetId|r|t|s|ref|cellXfs|xfId|numFmtId)$/.test(x.k), soft = at.filter((x) => !bone(x)), hard = at.filter(bone)
    const jobs = []; for (const [list, size] of [[soft, 30], [hard, 6]]) { const n = Math.ceil(list.length / size); for (let i = 0; i < n; i++) jobs.push(list.filter((_, k) => k % n === i)) }
    const total = jobs.length, bad = []; const late = [], silent = []; let opened = 0, refused = 0
    await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 4) }, async () => {
      const ctx = await context()
      for (let list = jobs.shift(); list; list = jobs.shift()) {
        ctx.asked.length = 0
        const p = await open(ctx, write(small())); await drop(p, await build(list), 'a.xlsx')
        const got = await taken(p); if (got) opened++; else if (got === false) refused++; else silent.push(list.map((x) => x.k).slice(0, 3).join(', '))
        const h = await holes(p, ctx, got ? tour : LOOK); await p.close({ runBeforeUnload: false })
        if (h.late) late.push(`${list.map((x) => x.k).slice(0, 2).join(', ')}: ${h.late}`)
        if (h.list.length) { if (list.length > 1) { jobs.push(list.slice(0, list.length >> 1), list.slice(list.length >> 1)) } else bad.push(`${list[0].k}: ${h.list.slice(0, 3)}`) }
      }
      await ctx.close()
    }))
    ok(!bad.length && opened > 5 && !silent.length && !late.length, `${at.length} attributes and texts of ${xml.size} parts, in ${total} files: ${opened} opened, ${refused} refused, nothing of theirs in the page${late.length ? `; NO ANSWER ${late.slice(0, 3).join(' | ')}` : ''}${silent.length ? `; NOTHING SAID OF ${silent.slice(0, 3).join(' | ')}` : ''}${bad.length ? `\n        ${bad.slice(0, 12).join('\n        ')}` : ''}`)
    const ctx = await context(), p = await open(ctx, write(small())); await drop(p, await build([]), `a${TEXT.replace(/\//g, '')}.xlsx`); ok(await taken(p), 'the whole file as it is opens'); const h = await holes(p, ctx); ok(!h.list.length && !h.late, `with texts in every name, note and cell ${said(h)}`); await ctx.close()
  }

  if (part('a .csv')) {
    console.log('a .csv')
    const q = (s) => `"${s.replace(/"/g, '""')}"`, ctx = await context()
    for (const [name, text] of [['cells', `${q('Name' + TEXT)},${q('N' + TEXT)},Day\n${q(TEXT)},1,2026-01-01\n${q('=HYPERLINK("javascript:window.ran=1","x")')},2,${q(TEXT)}\n`], ['no header', Array.from({ length: 5 }, () => [TEXT, TEXT, TEXT].map(q).join(';')).join('\n')], ['one line', q(TEXT)]]) {
      const p = await open(ctx, write(small())); await drop(p, Buffer.from(text), `a${TEXT.replace(/\//g, '')}.csv`); await p.waitForTimeout(500)
      for (let i = 0; i < 3; i++) { const go = p.locator('.dx-ask button, .dx-pop button').filter({ hasText: /import|ok|open|continue/i }).first(); if (await go.count()) { await go.click().catch(() => {}); await p.waitForTimeout(200) } }
      const n = await p.evaluate(() => window.bento.doc.sheets.length), h = await holes(p, ctx); ok(n > 1 && !h.list.length && !h.late, `${name}: ${n - 1} sheet ${said(h)}`); await p.close({ runBeforeUnload: false })
    }
    await ctx.close()
  }

  if (part('a backup, and the version history')) {
    console.log('a backup, and the version history')
    const ctx = await context(), d = { ...texted(fullDoc()), docId: 'from-back' }
    let p = await open(ctx, write(d)); const own = join(dir, 'own.bento.html'), url = 'file://' + own; writeFileSync(own, await p.evaluate(() => window.bento.serialize())); await p.close({ runBeforeUnload: false }) // (as dash saves it, with its own keys)
    // (the backup is written a few seconds after the last edit)
    const kept = async (p, n) => { for (let i = 0; i < 60; i++) { const have = await p.evaluate(async () => { let n = 0; for (const { name } of await indexedDB.databases()) { const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) }); if (db.objectStoreNames.contains('recovery')) n += await new Promise((r) => { const q = db.transaction('recovery').objectStore('recovery').count(); q.onsuccess = () => r(q.result) }); db.close() } return n }); if (have >= n) return true; await p.waitForTimeout(250) } return false }
    p = await open(ctx, url); const edit = (p, v) => p.evaluate((v) => window.bento.commit({ op: 'setTitle', title: v }), v)
    await edit(p, 'one' + TEXT); await kept(p, 1); await p.close({ runBeforeUnload: false })
    p = await open(ctx, url); await p.locator('.dxr-bar').waitFor(); let h = await holes(p, ctx, LOOK); ok(!h.list.length, `the bar that offers the backup ${said(h)}`)
    await p.locator('.dxr-bar').getByRole('button', { name: /^Restore/ }).first().click(); await p.waitForTimeout(500); h = await holes(p, ctx); ok((await p.evaluate(() => window.bento.doc.title)).startsWith('one') && !h.list.length && !h.late, `put back ${said(h)}`); await p.close({ runBeforeUnload: false })
    p = await open(ctx, url); await edit(p, 'two' + TEXT); await kept(p, 1)
    await p.locator('[data-act="about"]').click(); await p.waitForTimeout(500); h = await holes(p, ctx, LOOK); ok(!h.list.length, `About ${said(h)}`)
    const about = async () => { await p.close({ runBeforeUnload: false }); p = await open(ctx, url); await p.evaluate(() => { document.querySelector('.dxs-caret').click(); [...document.querySelectorAll('.dxs-menu .dx-mi-name')].find((e) => /Version history/.test(e.textContent)).click() }); await p.locator('.dx-about-ver').first().waitFor() }
    await about(); await p.locator('.dx-about-vershow').first().click(); await p.waitForTimeout(200); h = await holes(p, ctx); ok(!h.list.length && !h.late, `the changes since a version ${said(h)}`)
    await about(); await p.locator('.dx-about-ver').first().click(); await p.locator('.dxr-bar').waitFor(); h = await holes(p, ctx, LOOK); ok(!h.list.length, `a version put back, and the bar that takes it back ${said(h)}`); await ctx.close()
  }

  if (part('the window of an audience')) {
    console.log('the window of an audience')
    const ctx = await context(), d = texted(fullDoc()); d.docId = 'from-show'
    const p = await open(ctx, write(d)); await p.locator('.dx-tab[data-sheet="d"]').click(); await p.locator('[data-act="story"]').click(); const [q] = await Promise.all([ctx.waitForEvent('page'), p.locator('.ds-editor [data-act="presenter"]').click()]); await q.waitForTimeout(500)
    const list = []; for (let i = 0; i < 3; i++) { for (const x of [p, q]) list.push(...(await holes(x, ctx, LOOK)).list); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(300) }
    ok((await q.evaluate(() => document.body.innerText)).includes('<img src=x') && !list.length, `both windows, every step: the caption is a text (${list.slice(0, 3)})`); await ctx.close()
  }

  if (part('a colleague')) {
    console.log('a colleague')
    // (nothing protected at the start, or their edits are refused and prove nothing: it comes last)
    const ctx = await context(), d = fullDoc(); d.docId = 'from-live'; for (const x of d.sheets) { delete x.protect; delete x.protectedRanges }
    const url = write(d), p = await open(ctx, url), q = await open(ctx, url); await p.waitForTimeout(600)
    const t = texted(fullDoc())
    await q.evaluate((t) => { const go = (x) => { try { window.bento.commit(x) } catch { /* not taken: seen below */ } }
      const [g, s] = t.sheets; go({ op: 'setTitle', title: t.title }); go({ op: 'setCanvasCells', sheet: 'g', cells: g.cells }); go({ op: 'setOverrides', sheet: 'd', keys: Object.keys(s.cells), v: Object.values(s.cells) })
      for (const [col, c] of Object.entries(s.data)) { const v = c.dict ? c.idx.map((i) => (i === null || i < 0 ? null : c.dict[i])) : c.v; go({ op: 'setCells', sheet: 'd', col, rids: [1, 2, 3, 4], v }) }
      for (const c of s.columns) { const { id, type: _t, ...patch } = c; go({ op: 'setColumn', sheet: 'd', col: id, patch }) }
      const last = ['protect', 'protectedRanges'], keys = (x, but) => Object.keys(x).filter((k) => !but.includes(k)).sort((a, b) => last.includes(a) - last.includes(b))
      for (const k of keys(s, ['id', 'kind', 'cells', 'columns', 'data', 'rids', 'nextRid', 'name'])) go({ op: 'setSheetProps', sheet: 'd', props: { [k]: s[k] } })
      for (const k of keys(g, ['id', 'kind', 'cells', 'name'])) go({ op: 'setSheetProps', sheet: 'g', props: { [k]: g[k] } })
      for (const k of ['meta', 'names', 'chart', 'theme', 'story', 'views']) go({ op: 'setDocProps', props: { [k]: t[k] } })
      go({ op: 'setSheet', id: 'new', sheet: { ...g, id: 'new' } }) }, t)
    await p.bringToFront(); await p.waitForFunction(() => window.bento.doc.sheets.length > 4, null, { timeout: 8000 }); await p.waitForTimeout(400)
    // WHAT ARRIVED, not what was sent: every text of theirs, by its place
    const [got, mine] = [await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))), t].map((doc) => { const o = new Set(), walk = (x, at) => { if (typeof x === 'string') { if (x.includes('onerror')) o.add(at.join('.')) } else if (x && typeof x === 'object') for (const k of Object.keys(x)) walk(x[k], [...at, k]) }; const [g, s] = ['g', 'd'].map((id) => doc.sheets.find((x) => x.id === id)); walk({ g, s, title: doc.title, meta: doc.meta, names: doc.names, chart: doc.chart, theme: doc.theme, story: doc.story, views: doc.views }, []); return o })
    // (a sheet's name has an op of its own; a list of equal words comes back as the words themselves)
    const away = [...mine].filter((k) => !got.has(k) && !/^[gs]\.name$/.test(k) && !(/^s\.data\.e\.dict/.test(k) && [...got].some((g) => g.startsWith('s.data.e.'))))
    ok(mine.size > 60 && !away.length, `${mine.size} texts of theirs, and all are here${away.length ? `: not ${away.slice(0, 12).join(', ')}` : ''}`)
    const h = await holes(p, ctx); ok(!h.list.length && !h.late, `shown as text ${said(h)}`); await ctx.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
