#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WORDS IN A LINE SOMEBODY ELSE DELETED WITHOUT HAVING SEEN THEM ARE NEVER GONE IN SILENCE (spaces/src/lostwords.ts).
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-lost-words-browser.mjs
//
// The built shell in two browsers that share only the real relay code, in this process. One is cut off and writes in a line, then
// goes on to another; the other deletes that line or joins it to the one above. When both are together again, the writer is
// shown the words and puts them back, or lets them go. Real keys; the lines and the screen are read on both sides.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0, n = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const shell = readFileSync(process.env.SPACES_SHELL ?? new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const OPEN = 'id="bento-doc">', at = shell.indexOf(OPEN) + OPEN.length, end = shell.indexOf('</' + 'script>', at)
const dir = mkdtempSync(join(tmpdir(), 'spaces-words-')), away = new Set(), world = relayWorld()
world.unreachable = (tag) => away.has(tag)
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
const file = (d) => { const f = join(dir, `${++n}.bento.html`); writeFileSync(f, shell.slice(0, at) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(end)); return pathToFileURL(f).href }
async function context(tag) {
  const c = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await c.route(/^https?:/, (r) => r.abort())
  await world.attach(c, tag)
  await c.addInitScript(() => { try { localStorage.setItem('bento-auto-check', 'off') } catch { /* none */ } })
  return c
}
async function open(c, url) {
  const p = await c.newPage()
  p.errors = []
  p.on('pageerror', (e) => p.errors.push(e.message)); p.on('dialog', (d) => d.accept())
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'))
  return p
}
const now = (p) => p.evaluate(() => JSON.parse(new DOMParser().parseFromString(window.bento.serialize(), 'text/html').querySelector('#bento-doc').textContent))
const html = (p) => p.evaluate(() => window.bento.doc.pages.flatMap((x) => x.blocks.map((b) => (b.rows ? b.rows.flat().join(',') : b.html ?? '').replace(/&nbsp;/g, ' '))))
const bar = (p) => p.evaluate(() => document.querySelector('.sp-lostwords')?.textContent ?? '')
/** the notice, as soon as it is there */
const barSoon = async (p) => { for (const t = Date.now(); Date.now() - t < 45_000 && !(await bar(p));) await wait(100); return bar(p) }
const press = (p, t) => p.locator('.sp-lostwords button', { hasText: t }).click()
const cut = (t) => { away.add(t); for (const s of world.log.sockets) if (s.open && s.tag === t) s.cut() }
const body = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
async function together(a, b) {
  away.clear()
  for (const p of [a, b]) await p.evaluate(() => dispatchEvent(new Event('online')))
  const t = Date.now()
  await wait(1200)
  // (a connection that was lost for long waits up to 30 s before it tries again)
  while (Date.now() - t < 45_000 && await body(a) !== await body(b)) await wait(100)
  await wait(1200)
}
const write = async (p, id, w) => { await p.locator(`[data-edit="${id}"]`).click(); await p.keyboard.press('End'); await p.keyboard.type(w); await wait(750) }
const joinUp = async (p, id) => { await p.locator(`[data-edit="${id}"]`).click(); await p.keyboard.press('Home'); await p.keyboard.press('Backspace'); await wait(750) }
const del = async (p, ...ids) => { await p.evaluate((ids) => window.bento.removeBlocks(ids), ids); await wait(750) }

/** two people in one shared space of their own */
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''
async function pair(more = []) {
  const doc = { format: 'bento/spaces', version: 1, docId: `words-${process.pid}-${++n}`, title: 'Two', home: 'pg', theme: {}, pages: [
    { id: 'pg', title: 'Page', blocks: [...[0, 1, 2, 3, 4].map((i) => ({ id: `b${i}`, type: 'p', html: `line ${i}` })), { id: 'tb', type: 'table', rows: [['x', 'y'], ['1', '2']], html: 'x y' }, ...more] }, { id: 'q', title: 'Other', blocks: [{ id: 'q1', type: 'p', html: 'other' }] }] }
  const c0 = await context('first'), first = await open(c0, file(doc))
  await first.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /^(Share|Not sharing yet)/.test(b.textContent.trim() || b.getAttribute('aria-label') || b.title))?.click() }); await wait(300)
  await first.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim().startsWith('Go live'))?.click() }); await wait(600)
  const url = file(await now(first))
  await c0.close()
  const [ca, cb] = [await context('a'), await context('b')], A = await open(ca, url), B = await open(cb, url)
  await wait(1000)
  return { A, B, cb, url, close: async () => { await ca.close(); await cb.close() } }
}
async function row(name, fn, more) {
  if (ONLY && !name.includes(ONLY)) return
  console.log(`\n${name}\n`)
  let w
  try { w = await pair(more); await fn(w); const e = [...w.A.errors, ...w.B.errors]; if (e.length) ok(false, e[0]) } catch (e) { ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) } finally { away.clear(); await w?.close() }
}

try {
  await row('the writer offline, the line deleted, the caret elsewhere', async ({ A, B }) => {
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    await del(A, 'b2'); await together(A, B)
    ok(/1 line\(s\).*MINE/.test(await bar(B)) && !(await bar(A)), `the writer is told, with the words, and nobody else (${(await bar(B)).slice(0, 110)})`)
    ok(!(await html(B)).some((h) => /MINE/.test(h)), 'until they say so the deletion stands')
    await press(B, 'Put my words back'); await wait(1300)
    const [a, b] = [await html(A), await html(B)]
    ok(a.join('|') === b.join('|') && b[2] === 'MINE' && b[1] === 'line 1' && b[3] === 'line 3' && !(await bar(B)), `one click puts them back in their place, for both (${b.slice(0, 5).join(' | ')})`)
    ok(await B.evaluate(() => [...document.querySelectorAll('.sp-page-inner [data-edit]')].some((e) => e.textContent.trim() === 'MINE')), 'and on the screen')
    await B.keyboard.press('Escape'); await B.evaluate(() => window.bento.undo()); await wait(900)
    ok(!(await html(B)).some((h) => /MINE/.test(h)) && (await html(A)).join('|') === (await html(B)).join('|'), '⌘Z takes that back again')
    await B.evaluate(() => window.bento.redo()); await wait(900)
    ok((await html(A)).filter((h) => h === 'MINE').length === 1, 'and redo brings them, once')
  })
  await row('joined to the line above (⌫), the caret elsewhere', async ({ A, B }) => {
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    await joinUp(A, 'b2'); await together(A, B)
    ok(/MINE/.test(await bar(B)), 'the writer is told')
    await press(B, 'Put my words back'); await wait(1300)
    const b = await html(B)
    ok(b[1] === 'line 1line 2' && b[2] === 'MINE' && (await html(A)).join('|') === b.join('|'), `their words come after the joined line, and nothing is there twice (${b.slice(0, 4).join(' | ')})`)
  })
  await row('several lines and a table', async ({ A, B }) => {
    cut('b'); await write(B, 'b1', ' ONE'); await write(B, 'b3', ' TWO')
    await B.locator('[data-cell="tb"]').nth(3).click(); await B.keyboard.press('End'); await B.keyboard.type('CELL'); await wait(750)
    await write(B, 'b0', '')
    await del(A, 'b1', 'b3', 'tb'); await together(A, B)
    const said = await bar(B)
    ok(/3 line\(s\)/.test(said) && /ONE/.test(said) && /TWO/.test(said) && /CELL/.test(said), `all of them are named (${said.slice(0, 130)})`)
    await press(B, 'Put my words back'); await wait(1300)
    const b = await html(B)
    ok(b[1] === 'ONE' && b[3] === 'TWO' && b.some((h) => /2CELL/.test(h)) && (await html(A)).join('|') === b.join('|'), `each where it was, the table whole (${b.join(' | ')})`)
    await B.evaluate(() => window.bento.undo()); await wait(900)
    ok(!(await html(B)).some((h) => /ONE|TWO|CELL/.test(h)), 'one ⌘Z for all of it')
  })
  await row('saved, closed and opened again before the connection is back', async (w) => {
    const { A, B, cb } = w
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    const saved = file(await now(B)); await B.close({ runBeforeUnload: false })
    const again = await open(cb, saved); w.B = again
    await wait(600); await write(again, 'b4', ' MORE'); await write(again, 'b0', '')
    await del(A, 'b2', 'b4'); await together(A, again)
    const said = await bar(again)
    ok(/MINE/.test(said) && /MORE/.test(said), `what the earlier window wrote is known, too (${said.slice(0, 120)})`)
    await press(again, 'Put my words back'); await wait(1300)
    ok((await html(A)).join('|') === (await html(again)).join('|') && (await html(A)).includes('MINE') && (await html(A)).includes('MORE'), 'and comes back')
    const left = (await now(again)).collab.away
    ok(Array.isArray(left) && left.length === 2 && !/MINE|MORE/.test(JSON.stringify(left)), `a file saved now still says who wrote here offline, and no word (${JSON.stringify(left)})`)
  })
  await row('the one who deletes was offline', async ({ A, B }) => {
    cut('a'); await del(A, 'b2'); await wait(300)
    await write(B, 'b2', ' MINE'); await write(B, 'b0', ''); await together(A, B)
    ok(/MINE/.test(await bar(B)) && !(await bar(A)), 'the writer, who never was offline, is told as well')
    await press(B, 'Let them go'); await wait(300)
    ok(!(await bar(B)) && !(await html(B)).some((h) => /MINE/.test(h)), 'and may let them go')
  })
  await row('a whole page deleted for good', async ({ A, B }) => {
    const go = (p, id) => p.evaluate((id) => { location.hash = `#p/${id}` }, id)
    await go(B, 'q'); await wait(400); cut('b')
    await write(B, 'q1', ' MINE'); await go(B, 'pg'); await wait(400); await write(B, 'b0', '')
    await A.evaluate(() => { window.bento.trashPage('q'); window.bento.purgePage('q') }); await wait(750)
    ok(!(await html(A)).includes('other'), 'the page is gone for the one who deleted it')
    await together(A, B)
    ok(/MINE/.test(await bar(B)), `the writer is told (${(await bar(B)).slice(0, 100)})`)
    await press(B, 'Put my words back'); await wait(1300)
    const page = await A.evaluate(() => window.bento.doc.pages.find((x) => x.blocks.some((b) => /MINE/.test(b.html ?? '')))?.title)
    ok(page === 'Other' && (await html(A)).join('|') === (await html(B)).join('|'), `they come back on a page of that name, for both (${page})`)
  })
  await row('three people: one deletes, two had written in it', async ({ A, B, url }) => {
    const cc = await context('c'), C = await open(cc, url); await wait(1200)
    cut('b'); cut('c')
    await write(B, 'b2', ' BEA'); await write(B, 'b0', ''); await write(C, 'b2', ' CLEO'); await write(C, 'b0', '')
    await del(A, 'b2'); await together(A, B); await C.evaluate(() => dispatchEvent(new Event('online'))); await together(B, C)
    const [b, c] = [await bar(B), await bar(C)]
    ok(/BEA/.test(b) && !/CLEO/.test(b) && /CLEO/.test(c) && !/BEA/.test(c) && !(await bar(A)), 'each is shown their own words, and nobody the other\'s')
    await press(B, 'Put my words back'); await press(C, 'Put my words back'); await wait(1800); await together(A, C)
    const all = await Promise.all([A, B, C].map(html))
    ok(all[0].filter((h) => h === 'BEA').length === 1 && all[0].filter((h) => h === 'CLEO').length === 1 && all.every((x) => x.join('|') === all[0].join('|')), `both are back, once, for all three (${all[0].slice(0, 5).join(' | ')})`)
    if (C.errors.length) ok(false, C.errors[0])
    await cc.close()
  })
  await row('short words that stand elsewhere, too, a caption, a card and a remark', async ({ A, B }) => {
    cut('b'); await write(B, 'b1', ' yes'); await write(B, 'b3', ' 25')
    await B.evaluate(() => { window.bento.updateBlock('im', { caption: 'CAP' }); window.bento.updateBlock('lk', { desc: 'ABOUT' }); const d = window.bento.doc.pages[0].blocks.find((b) => b.id === 'b4'); d.comments = [{ id: 'c1', author: 'B', at: '2026-12-28T00:00:00Z', text: 'a < REMARK' }]; window.bento.updateBlock('b0', { done: true }) }); await wait(750)
    await write(B, 'b0', '')
    await del(A, 'b1', 'b3', 'b4', 'im', 'lk'); await together(A, B)
    const said = await bar(B)
    ok(['“yes”', '“25”', 'CAP', 'ABOUT', 'a < REMARK'].every((x) => said.includes(x)), `all are offered (${said.slice(0, 260)})`)
    await press(B, 'Put my words back'); await wait(1300)
    const l = await A.evaluate(() => window.bento.doc.pages[0].blocks)
    ok(l.some((b) => b.html === 'yes') && l.some((b) => b.html === '25') && l.some((b) => b.caption === 'CAP' && b.src) && l.some((b) => b.desc === 'ABOUT' && b.url) && l.some((b) => b.comments?.[0].text === 'a < REMARK'), 'and all come back, for the other one as well')
  }, [{ id: 'el', type: 'p', html: 'we met yesterday in 2025' }, { id: 'im', type: 'image', src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }, { id: 'lk', type: 'link', url: 'https://example.com/', title: 'A card', html: 'A card' }])
  await row('a list inside a toggle', async ({ A, B }) => {
    cut('b'); await write(B, 't0', ' T'); await write(B, 't1', ' ONE'); await write(B, 't2', ' TWO'); await write(B, 'b0', '')
    await del(A, 't0'); await together(A, B); await press(B, 'Put my words back'); await wait(1300)
    const l = await A.evaluate(() => window.bento.doc.pages[0].blocks.filter((b) => /^(T|ONE|TWO)$/.test(b.html)))
    ok(l.length === 3 && !l[0].parent && l[1].parent === l[0].id && l[2].parent === l[1].id, `each is inside what it was inside (${l.map((b) => b.html)})`)
  }, [{ id: 't0', type: 'toggle', html: 'fold', open: true }, { id: 't1', type: 'bullet', parent: 't0', html: 'one' }, { id: 't2', type: 'bullet', parent: 't1', html: 'two' }])
  await row('the other one takes the deletion back while I am asked', async ({ A, B }) => {
    await write(B, 'b2', ' MINE'); await write(B, 'b0', ''); await wait(1200)
    await del(A, 'b2'); await wait(1500)
    ok(/MINE/.test(await bar(B)), 'asked, seconds after it was written')
    await A.evaluate(() => window.bento.undo()); await wait(1500)
    ok(!(await bar(B)) && (await html(B)).filter((h) => /MINE/.test(h)).length === 1, 'the line is back: the question goes, and the words are there once')
  })
  // a line deleted and put back by somebody who had not seen the words: they go in again (kernel/src/ownletters.ts)
  await row('written apart, the line deleted and that taken back', async ({ A, B }) => {
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    await del(A, 'b2'); await A.evaluate(() => window.bento.undo()); await wait(700); await together(A, B); await wait(800)
    const [a, b] = [await html(A), await html(B)]
    ok(b[2] === 'line 2 MINE' && a.join('|') === b.join('|') && !(await bar(B)), `the words are in the line, for both, and nobody is asked (${b.slice(0, 4).join(' | ')})`)
    ok(await A.evaluate(() => [...document.querySelectorAll('.sp-page-inner [data-edit]')].some((e) => e.textContent.trim() === 'line 2 MINE')), 'and on the screen')
  })
  await row('the same with a file saved, closed and opened again', async (w) => {
    const { A, B, cb } = w
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    const saved = file(await now(B)); await B.close({ runBeforeUnload: false }); const again = await open(cb, saved); w.B = again
    await del(A, 'b2'); await A.evaluate(() => window.bento.undo()); await wait(700); await together(A, again); await wait(3000)
    ok((await html(A))[2] === 'line 2 MINE' && (await html(again))[2] === 'line 2 MINE' && !(await bar(again)), `the words are in it again, and nobody is asked (${(await html(A)).slice(0, 4).join(" | ")}) ${await bar(again)}`)
    ok(await again.evaluate(() => [...document.querySelectorAll('.sp-page-inner [data-edit]')].some((e) => e.textContent.trim() === 'line 2 MINE')), 'and on the screen')
  })
  await row('put back otherwise than it was', async ({ A, B }) => {
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    await del(A, 'b2'); await A.evaluate(() => window.bento.undo()); await wait(300); await write(A, 'b2', ' THEIRS'); await together(A, B); await wait(1200)
    const b = await html(B), said = await bar(B)
    ok((/MINE/.test(b[2]) && /THEIRS/.test(b[2])) || /MINE/.test(said), `the words are there, or their writer is told (${b.slice(0, 4).join(' | ')}; ${said.slice(0, 90)})`)
  })
  await row('both here: the line goes while words are typed in it, and comes back', async ({ A, B }) => {
    await write(B, 'b2', ''); await B.keyboard.type(' MINE'); await wait(100); await del(A, 'b2'); await wait(1200)
    ok((await html(B)).includes('MINE'), `the words are kept as a line of their own (${(await html(B)).slice(0, 4).join(' | ')})`)
    await B.keyboard.type(' MORE'); await wait(500)
    await A.evaluate(() => window.bento.undo()); await wait(1500)
    const b = await html(B)
    ok(b.filter((h) => /MINE/.test(h)).length === 1 && b[2] === 'line 2 MINE MORE' && (await html(A)).join('|') === b.join('|'), `that taken back, they are in it again, with what came after, and only there (${b.slice(0, 4).join(' | ')})`)
    await B.keyboard.type('!'); await wait(700)
    ok((await html(B))[2] === 'line 2 MINE MORE!', `and the caret is where it was (${(await html(B)).slice(0, 4).join(' | ')})`)
  })
  await row('put back by hand, and then the line comes back', async ({ A, B }) => {
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', ''); await del(A, 'b2'); await together(A, B)
    await press(B, 'Put my words back'); await wait(1000)
    await A.evaluate(() => window.bento.undo()); await wait(1500)
    const b = await html(B)
    ok(b.filter((h) => /MINE/.test(h)).length === 1 && (await html(A)).join('|') === b.join('|'), `the words are there once (${b.slice(0, 5).join(' | ')})`)
  })
  // two write in one place, neither having seen the other: one stands, the other is told (spaces/src/clashui.ts)
  const clash = (p) => p.evaluate(() => document.querySelector('.sp-clash')?.textContent ?? '')
  const answer = (p, t) => p.locator('.sp-clash button', { hasText: t }).click()
  const cellOf = async (p, i, w) => { await p.locator('[data-cell="tb"]').nth(i).click(); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type(w); await wait(750); await write(p, 'b0', '') }
  await row('two people in one cell, apart', async ({ A, B }) => {
    cut('b'); await cellOf(B, 3, 'HERS');
    await cellOf(A, 3, 'his'); await write(A, 'b1', ' more'); await write(A, 'b1', ' and more'); await together(A, B); await wait(900)
    const say = [await clash(A), await clash(B)], who = say[0] ? A : B, other = say[0] ? B : A, [mine, theirs] = say[0] ? ['his', 'HERS'] : ['HERS', 'his'], text = say[0] || say[1]
    ok(!!say[0] !== !!say[1] && text.includes(`theirs stands: “${theirs}”. You had written: “${mine}”.`), `one of them is told, with both (${text})`)
    ok(/Show.*Put mine back.*OK/.test(text), 'and may look, put theirs back, or leave it')
    await write(who, 'b3', ' going on'); await wait(600)
    ok((await clash(who)).includes(mine), 'it stays until it is answered')
    await answer(who, 'Put mine back'); await wait(1200)
    ok((await html(A)).some((h) => h.endsWith(`,${mine}`)) && (await html(A)).join('|') === (await html(B)).join('|') && !(await clash(who)) && !(await clash(other)), `put back, it stands for both, and nobody is told again (${(await html(A)).find((h) => h.includes(',') )})`)
    await who.keyboard.press('Escape'); await who.evaluate(() => window.bento.undo()); await wait(1000)
    ok((await html(A)).some((h) => h.endsWith(`,${theirs}`)) && (await html(A)).join('|') === (await html(B)).join('|'), 'one ⌘Z takes that back')
  })
  await row('the file is opened in another browser', async (w) => {
    const { A, B } = w
    cut('b'); await cellOf(B, 3, 'HERS'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    const saved = file(await now(B)); await B.close({ runBeforeUnload: false })
    cut('d'); const c = await context('d'), D = await open(c, saved); w.B = D
    for (const x of ['q', 'r', 'his']) await cellOf(A, 3, x)
    await del(A, 'b2'); await together(A, D); await wait(900)
    ok((await clash(D)).startsWith('This copy had: “HERS”; now it says: “his”.') && /Show.*Put mine back.*OK/.test(await clash(D)), `whoever sits there is told what the copy had, not what they had written (${await clash(D)})`)
    ok(/1 line\(s\) that had been written in here/.test(await bar(D)) && /MINE/.test(await bar(D)), `and so of a line that was deleted (${(await bar(D)).slice(0, 120)})`)
    await answer(D, 'Put mine back'); await wait(1200)
    ok((await html(A)).some((h) => h.endsWith(',HERS')) && !(await clash(D)), 'put back, it stands for both')
    await c.close()
  })
  await row('many places, one notice', async ({ A, B }) => {
    for (const [p, w] of [[A, 'his'], [B, 'HERS']]) { if (p === A) { cut('a'); cut('b') } for (const i of [0, 1, 2, 3]) await cellOf(p, i, `${w}${i}`) }
    await write(A, 'b1', ' m'); await together(A, B); await wait(900)
    const say = [await clash(A), await clash(B)], who = say[0] ? A : B, text = say[0] || say[1], n = await who.locator('.sp-clash').count()
    ok(n === 1 && /Places: 4/.test(text) && / …\./.test(text), `one notice names them (${text})`)
    await who.evaluate(() => scrollTo(0, 0)); await answer(who, 'Show'); await wait(300)
    ok(await who.evaluate(() => !!document.querySelector('[data-block-id="tb"].sp-hit')), 'Show goes to the table')
    await answer(who, 'OK'); await wait(300)
    ok(!(await clash(who)) && (await html(A)).join('|') === (await html(B)).join('|'), 'OK: it goes, and nothing else changes')
  })
  await row('a row deleted that somebody had just written in', async ({ A, B }) => {
    cut('b'); await cellOf(B, 2, 'HERS')
    for (const w of 'many') await write(A, 'b1', w); await A.evaluate(() => window.bento.updateBlock('tb', { rows: [['x', 'y']] })); await wait(750)
    await together(A, B); await wait(900)
    const said = await clash(B)
    ok(/stands: \(deleted\)/.test(said) && /HERS/.test(said) && !(await clash(A)), `its writer is told (${said})`)
    await answer(B, 'Put mine back'); await wait(1200)
    ok((await html(A)).some((h) => /^x,y,HERS/.test(h)) && (await html(A)).join('|') === (await html(B)).join('|') && !(await clash(B)), `it comes as a row again (${(await html(A)).find((h) => h.startsWith('x,y'))})`)
  })
  await row('a break of a few seconds, and then a line goes whose words had been seen', async ({ A, B }) => {
    await write(B, 'b2', ' MINE'); await write(B, 'b0', ''); await wait(30_000)
    const seen = (await html(A)).some((h) => /MINE/.test(h))
    cut('b'); await wait(3000); away.delete('b'); await write(A, 'b1', ' x')
    for (let i = 0; i < 100 && !(await html(B)).some((h) => /line 1 x/.test(h)); i++) await wait(100)
    await del(A, 'b2'); for (let i = 0; i < 100 && (await html(B)).some((h) => /MINE/.test(h)); i++) await wait(100)
    await wait(2500)
    ok(seen && !(await html(B)).some((h) => /MINE/.test(h)) && !(await bar(B)), `it goes, and nobody is told that it was perhaps not seen (${await bar(B)})`)
  })
  await row('written, saved and closed while the one who deleted was away', async (w) => {
    const { A, B, cb } = w
    cut('a'); await del(A, 'b2'); await wait(9000)
    await write(B, 'b2', ' MINE'); await write(B, 'b0', ''); await wait(21_000)
    const saved = file(await now(B)); await B.close({ runBeforeUnload: false }); await wait(500)
    const again = await open(cb, saved); w.B = again; await wait(1500); await together(A, again)
    const said = await barSoon(again)
    ok(/MINE/.test(said), `the next window of the writer is told (${said.slice(0, 90)})`)
  })
  await row('three people: a whole copy comes from one, after an edit of another', async ({ A, B, url }) => {
    const cc = await context('c'), first = await open(cc, url); await wait(1500)
    const saved = file(await now(first)); away.add('c'); cut('c'); await first.close({ runBeforeUnload: false })
    const C = await open(cc, saved); await wait(500); await del(C, 'b2')
    const D = file(await now(C)); await C.close({ runBeforeUnload: false }); const again = await open(cc, D)
    await write(B, 'b2', ' MINE'); await write(B, 'b0', ''); await wait(21_000); await write(A, 'b4', ' x'); await wait(1500)
    await again.evaluate(() => 1); away.delete('c'); await again.evaluate(() => dispatchEvent(new Event('online'))); await together(A, B)
    for (let i = 0; i < 40 && (await html(B)).some((h) => /MINE/.test(h)); i++) await wait(500)
    await wait(1200)
    ok(!(await html(B)).some((h) => /MINE/.test(h)) && /MINE/.test(await bar(B)), 'the writer is told')
    await cc.close()
  })
  await row('two places in one line, and a letter put right', async ({ A, B }) => {
    const home = async (p, id, w) => { await p.locator(`[data-edit="${id}"]`).click(); await p.keyboard.press('Home'); await p.keyboard.type(w); await wait(750) }
    cut('b'); await home(B, 'b2', 'FIRST '); await write(B, 'b2', ' LAST')
    await B.locator('[data-edit="ty"]').click(); await B.keyboard.press('Home'); for (let i = 0; i < 2; i++) await B.keyboard.press('ArrowRight'); await B.keyboard.type('l'); await wait(900); await write(B, 'ty', ' MORE'); await write(B, 'b0', '')
    await del(A, 'b2', 'ty'); await together(A, B)
    const said = await bar(B)
    ok(/2 line\(s\)/.test(said) && ['FIRST', 'LAST', 'hello', 'MORE'].every((x) => said.includes(x)), `the writer is told, with all of it (${said.slice(0, 150)})`)
    await press(B, 'Put my words back'); await wait(1300)
    const b = await html(B)
    ok(b.includes('FIRST … LAST') && b.includes('hello … MORE') && (await html(A)).join('|') === b.join('|'), `and it comes back readable, for both (${b.join(' | ')})`)
  }, [{ id: 'ty', type: 'p', html: 'helo there' }])
  await row('two places in one line, nobody offline, deleted at once', async ({ A, B }) => {
    await wait(9000)
    await B.locator('[data-edit="b2"]').click(); await B.keyboard.press('Home'); await B.keyboard.type('FIRST '); await write(B, 'b2', ' LAST'); await write(B, 'b0', '')
    await del(A, 'b2'); await wait(1800)
    ok(/FIRST … LAST/.test(await bar(B)), `told as well (${(await bar(B)).slice(0, 110)})`)
  })
  await row('a short word, and somebody writes it elsewhere while I am asked', async ({ A, B }) => {
    cut('b'); await write(B, 'b2', ' ok'); await write(B, 'b0', ''); await del(A, 'b2'); await together(A, B)
    ok(/“ok”/.test(await bar(B)), 'asked')
    await write(A, 'b3', ' book'); await wait(1300); const one = await bar(B)
    await write(A, 'b4', ' ok'); await wait(1300)
    ok(/“ok”/.test(one) && /“ok”/.test(await bar(B)), 'neither their "book" nor their "ok" answers for me')
    await write(B, 'b1', ' ok'); await wait(900)
    ok(!(await bar(B)), 'written again by the writer: the question goes')
  })
  await row('one brings the changes of several people', async ({ A, B, url }) => {
    const cc = await context('c'), C = await open(cc, url); await wait(1500)
    cut('b'); await write(B, 'b2', ' MINE'); await write(B, 'b0', '')
    await write(A, 'b4', ' x'); await del(C, 'b2'); await write(A, 'b4', ' y'); await wait(1200)
    await together(A, B)
    ok(/MINE/.test(await bar(B)), 'the writer is told, whoever brought it')
    await cc.close()
  })
  await row('what needs no question', async ({ A, B }) => {
    await write(B, 'b2', ' SEEN'); await write(B, 'b0', ''); await wait(24_000)
    ok((await html(A))[2] === 'line 2 SEEN', 'both here, the words were seen')
    await del(A, 'b2'); await wait(1500)
    ok(!(await bar(B)) && !(await html(B)).some((h) => /SEEN/.test(h)), 'deleted long after: it is deleted, and nobody is asked')
    const two = await open(await context('solo'), file({ format: 'bento/spaces', version: 1, docId: `solo-${n}`, title: 'S', home: 'p', theme: {}, pages: [{ id: 'p', title: 'P', blocks: ['s0', 's1', 's2'].map((id) => ({ id, type: 'p', html: id })) }] })), url2 = two.url(), other = await two.context().newPage()
    await other.goto(url2); await other.waitForFunction(() => window.bento?.doc); await wait(1000)
    await write(two, 's1', ' HERE'); await write(two, 's0', ''); await wait(12_000); await del(other, 's1'); await wait(1500)
    ok(!(await html(two)).some((h) => /HERE/.test(h)) && !(await bar(two)), 'two windows of a file nobody shared: nothing asked')
    await two.context().close()
    cut('b'); await write(B, 'b3', ' KEPT'); await del(A, 'b3'); await together(A, B)
    ok((await html(A)).filter((h) => /KEPT/.test(h)).length === 1 && !(await bar(B)), 'the caret still in the line: kept as before, without a question')
    cut('b'); await write(B, 'b4', ' STAYS'); await write(B, 'b0', ''); await together(A, B)
    ok((await html(A)).some((h) => h === 'line 4 STAYS') && !(await bar(B)), 'nothing deleted: nothing asked')
  })
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
