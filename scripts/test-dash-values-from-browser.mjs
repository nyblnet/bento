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

    // values that are not what they should be, sent live: every view is still drawn, and the workbook saves
    const c2 = await context(), e = fullDoc(); e.docId = 'from-odd'; for (const x of e.sheets) { delete x.protect; delete x.protectedRanges }
    const u2 = write(e), p2 = await open(c2, u2), q2 = await open(c2, u2); await p2.waitForTimeout(600)
    await q2.evaluate(() => { const go = (x) => { try { window.bento.commit(x) } catch { /* theirs */ } }
      go({ op: 'setColumn', sheet: 'd', col: 't', patch: { type: 'constructor' } }); go({ op: 'setSheetProps', sheet: 'd', props: { totals: { n: 'constructor', t: 'toString' }, tableViews: 'x', condfmt: 'x' } }); go({ op: 'setTitle', title: { a: 1 } }) })
    await p2.bringToFront(); await p2.waitForFunction(() => { const s = window.bento.doc.sheets.find((x) => x.id === 'd'); return s.columns[0].type === 'constructor' && s.totals?.n === 'constructor' }, null, { timeout: 8000 })
    const r = await p2.evaluate(tour); ok(!r.threw.length && !r.saves && r.drawn.every(Boolean), `a type and a total called "constructor", a title that is an object: all is drawn, and saved (${[...r.threw.slice(0, 2), r.saves].filter(Boolean).join(', ')})`); await c2.close()

    // somebody opens a damaged copy of the same workbook, never edited together so far: what they see without it is no deletion for the others
    const c3 = await context(), g = fullDoc(); g.docId = 'from-copy'; for (const x of g.sheets) { delete x.protect; delete x.protectedRanges }
    const p3 = await open(c3, write(g)), look3 = () => p3.evaluate(() => { const d = window.bento.doc, s = d.sheets.find((x) => x.id === 'd'); return JSON.stringify([d.title, d.chart, d.story, d.views, s.columns, s.totals, s.comments, s.condfmt]) }), was = await look3()
    g.title = { a: 1 }; g.chart.binding.series = 'x'; g.story.steps = 'x'; g.views = 'x'; const gd = g.sheets.find((x) => x.id === 'd'); gd.columns[1] = 'x'; gd.totals = 'x'; gd.comments = 'x'; gd.condfmt = 'x'
    const q3 = await open(c3, write(g)); await q3.waitForTimeout(600); const told = await q3.evaluate(() => document.querySelector('.dx-findings')?.innerText ?? '')
    await q3.evaluate(() => window.bento.commit({ op: 'setCells', sheet: 'd', col: 't', rids: [1], v: ['theirs'] }))
    const came = await p3.waitForFunction(() => { const x = window.bento.doc.sheets.find((s) => s.id === 'd').data.t; return (x.v ?? x.dict).includes('theirs') }, null, { timeout: 8000 }).then(() => true, () => false)
    ok(came && await look3() === was, 'a damaged copy opened beside it: their edit comes, and nothing here is deleted')
    ok(['title', 'chart.binding.series', 'story.steps', 'views', 'sheets.1.columns.1', 'sheets.1.totals', 'sheets.1.comments', 'sheets.1.condfmt'].every((x) => told.includes(x)), 'and they are told what was left out, all of it, before they save'); await c3.close()
  }

  if (part('a repaired file')) {
    console.log('a repaired file')
    // The file on disk is what was opened, and a save into it is counted. (The picker is ours: a real one cannot be pressed from here.)
    const ctx = await context(); await ctx.addInitScript(() => { window.wrote = []; const h = (name) => ({ kind: 'file', name, queryPermission: async () => 'granted', requestPermission: async () => 'granted', getFile: async () => new File([window.wrote.findLast((w) => w[0] === name)?.[1] ?? ''], name, { lastModified: 1 }), createWritable: async () => ({ write: async (t) => { window.wrote.push([name, String(t)]) }, close: async () => {} }), isSameEntry: async () => false }); window.showSaveFilePicker = async () => h(`picked-${window.wrote.length}.bento.html`) })
    const save = (p) => p.keyboard.press('ControlOrMeta+s').then(() => p.waitForTimeout(700)), asks = (p) => p.evaluate(() => [...document.querySelectorAll('.dx-about button')].map((b) => b.textContent)), wrote = (p) => p.evaluate(() => window.wrote.length)
    const d = fullDoc(); d.docId = 'from-repaired'; d.chart.binding.series = 'x'
    const p = await open(ctx, write(d)); await save(p)
    ok((await asks(p)).join('|') === 'Save a copy…|Write over the file|Cancel' && await wrote(p) === 0, `Save asks first, and nothing is written (${await asks(p)}; ${await wrote(p)})`)
    ok(await p.evaluate(() => document.activeElement?.textContent) === 'Save a copy…', 'a copy is what Enter does')
    await p.keyboard.press('Enter'); await p.waitForTimeout(700); ok(await wrote(p) === 1, 'the copy is written')
    await p.evaluate(() => window.bento.commit({ op: 'setCells', sheet: 'd', col: 't', rids: [1], v: ['mine'] })); await p.waitForTimeout(3500)
    ok(await wrote(p) === 1, 'an edit is not saved into the file by itself')
    await save(p); await p.getByRole('button', { name: 'Write over the file' }).click(); await p.waitForTimeout(700); ok(await wrote(p) === 2, 'over the file, when that is what they say'); await save(p); ok(!(await asks(p)).length && await wrote(p) === 3, 'and then it is not asked again')
    const sound = fullDoc(); sound.docId = 'from-sound'; const s = await open(ctx, write(sound)); await save(s); ok(!(await asks(s)).length && await wrote(s) === 1, 'a file without damage is saved as ever')
    // shared, with a sync state: shown, and not a letter of it changed
    const e = fullDoc(); e.docId = 'from-shut'; e.collab = { room: 'r', key: 'k', on: true, sync: { v: 5, h: 'h' } }; e.story.steps = 'x'
    const q = await open(ctx, write(e)), r = await q.evaluate(async () => { try { window.bento.commit({ op: 'setTitle', title: 'no' }) } catch { /* refused */ } const f = await window.bento.serialize(); return { strip: document.querySelector('.dx-findings')?.innerText ?? '', title: window.bento.doc.title, live: window.bento.doc.collab, file: JSON.parse(new DOMParser().parseFromString(f, 'text/html').querySelector('#bento-doc').textContent) } })
    ok(/read-only/.test(r.strip) && r.strip.includes('story.steps') && r.title === e.title && !r.live?.on, `a shared one is only shown, is not live, and says why (${r.title}, ${r.live?.on}, ${r.strip.slice(0, 80)})`)
    const other = [...new Set([...Object.keys(e), ...Object.keys(r.file)])].filter((k) => JSON.stringify(e[k]) !== JSON.stringify(r.file[k]))
    ok(!other.length, `and what is written from it is what the file said${other.length ? `: not ${other}` : ''}`)
    // dropped with leave to write, as the browser hands a file over: the file is written only when somebody says so, whatever comes into the window
    {
      const c = await context(); await c.addInitScript(() => { window.wrote = []; let html = ''; DataTransferItem.prototype.getAsFileSystemHandle = async () => ({ kind: 'file', name: 'in.bento.html', queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => false, getFile: async () => new File([html], 'in.bento.html', { lastModified: 1 }), createWritable: async () => ({ write: async (t) => { window.begun = (window.begun ?? 0) + 1; html = await new Blob([t]).text(); await new Promise((r) => setTimeout(r, window.slow ?? 0)); window.wrote.push(html) }, close: async () => {} }) }); window.held = (t) => { html = t } })
      const w = await open(c, write(small())), put = async (d) => { const f = readFileSync(fileURLToPath(write(d)), 'utf8'); await w.evaluate((f) => window.held(f), f); await drop(w, Buffer.from(f), 'in.bento.html'); await w.waitForFunction((t) => window.bento.doc.title === t, d.title, { timeout: 8000 }); await w.waitForTimeout(200) }
      const edit = (v) => w.evaluate((v) => window.bento.commit({ op: 'setTitle', title: v }), v), wrote = () => w.evaluate(() => window.wrote.length)
      const rows = { format: 'bento/dash', version: 1, docId: 'from-rows', title: 'Rows', sheets: [{ id: 't', name: 'T', kind: 'table', steps: [], rids: [[1, 'two']], columns: [{ id: 'a', name: 'A', type: 'number' }], data: { a: { enc: 'raw', v: [1, 2] } } }] }
      await put(rows); const said = await w.evaluate(() => document.querySelector('.dx-findings')?.innerText ?? ''); await edit('mine'); await w.waitForTimeout(4000)
      ok(await wrote() === 0 && said.includes('sheets.0.rids') && await w.evaluate(() => window.bento.doc.sheets[0].rids.length) === 1, 'rows counted by a word: they are shown, it is said, and nothing is saved by itself')
      await w.evaluate((d) => window.bento.loadDoc(JSON.stringify(d)), { format: 'bento/dash', version: 1, title: 'Sound', sheets: small().sheets }); await edit('mine 2'); await w.waitForTimeout(4000)
      ok(await wrote() === 0, 'nor after sound JSON without an id was put into the window: the file still has the damage')
      const twice = small(); twice.title = 'Twice'; twice.sheets.push({ ...twice.sheets[0], name: 'Other' }); await put(twice); ok(/put right when it was opened/.test(await w.evaluate(() => document.querySelector('.dx-findings')?.innerText ?? '')), 'an id that two sheets had: it is said that the file is not saved by itself')
      await put({ ...small(), title: 'Fine' }); await w.evaluate((s) => window.bento.loadDoc(JSON.stringify({ format: 'bento/dash', version: 1, sheets: [{ ...s, cells: { A1: 'bare' } }] })), small().sheets[0]); await edit('mine 3'); await w.waitForFunction(() => window.wrote.length > 0, null, { timeout: 15_000 }).catch(() => {}); ok(await wrote() > 0, 'a sound file dropped after that is saved by itself, as ever')
      // a slow disk: one write is under way and another waits, when damaged JSON of the same workbook comes in
      const base = await w.evaluate(() => { window.slow = 5000; return [window.wrote.length, window.bento.doc.docId] }); await edit('slow 1'); await w.waitForFunction((n) => window.begun > n, await w.evaluate(() => window.begun), { timeout: 15_000 }).catch(() => {}); await edit('slow 2'); await w.waitForTimeout(2500)
      await w.evaluate((d) => window.bento.loadDoc(JSON.stringify(d)), { ...small(), docId: base[1], title: 'DAMAGED', views: 'x' }); await w.waitForTimeout(9000)
      ok(await w.evaluate(() => window.wrote.length) > base[0] && !(await w.evaluate(() => window.wrote.slice(-3).some((x) => x.includes('DAMAGED')))), 'nor by a save that was waiting when the damage came in'); await c.close()
    }
    // of a later version, and shared: it asks for no connection, and what is copied is what the file has
    {
      const c = await context(), sockets = []; await c.routeWebSocket(/.*/, (x) => { sockets.push(1); x.close() }); await c.addInitScript(() => { navigator.clipboard.writeText = async (t) => { window.copied = t } })
      const l = { ...fullDoc(), docId: 'from-later-live', version: 2, views: 'KEEP ME', collab: { room: 'wss://127.0.0.1:9/d/x', key: 'k', on: true, shared: true } }, w = await open(c, write(l)); await w.waitForTimeout(1500)
      await w.locator('.dxs-caret').click().catch(() => {}); await w.locator('.dxs-menu .dxs-item', { hasText: 'Copy document JSON' }).click({ timeout: 4000 }).catch(() => {}); await w.waitForTimeout(300)
      const copied = await w.evaluate(() => window.copied ?? ''); ok(!sockets.length && copied.includes('KEEP ME'), `one of a later version stays by itself (${sockets.length} connections), and its JSON is copied whole (${copied.length})`); await c.close()
    }
    // the same, and one of a later version, brought into a window with another workbook
    for (const [what, x] of [['a shared and damaged one', e], ['one of a later version', { ...fullDoc(), docId: 'from-later', version: 2, views: 'KEEP ME' }]]) {
      const w = await open(ctx, write(small())), id = await w.evaluate(() => window.bento.doc.docId); await drop(w, readFileSync(fileURLToPath(write(x))), 'in.bento.html'); await w.waitForTimeout(900)
      const now = await w.evaluate((x) => [window.bento.doc.docId, window.bento.loadDoc(JSON.stringify(x)), window.bento.doc.docId, document.body.innerText.includes('can only be shown')], x)
      ok(now[0] === id && now[1] === false && now[2] === id && now[3], `${what}, dropped here: not taken, and said (${now})`)
    }
    await ctx.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
