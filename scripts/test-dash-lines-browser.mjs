#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ROWS AND COLUMNS COME AND GO UNDER SOMEBODY'S HANDS. Two windows of one workbook, in the
// built app: one inserts and deletes through the menus, the other is typing, has something
// selected or copied, or deletes the same row. Then the file: saved, opened again, and as
// an unshared copy. And the menu without a right click, on a phone.
//
//   node scripts/test-dash-lines-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { watchScreen } from './lib/dash-exact.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const eq = (a, b, m) => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) failures++; console.log(`  ${x === y ? 'ok  ' : 'FAIL'}  ${m}${x === y ? '' : `: got ${x}, wanted ${y}`}`) }
const part = async (name, f) => { console.log(name); try { await f() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e.message).split('\n')[0]}`) } }
const dir = mkdtempSync(join(tmpdir(), 'dash-li-'))
let made = 0
const put = (html) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, html); return pathToFileURL(f).href }
const write = (sheets, more = {}) => put(shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `li-${made}-${process.pid}`, title: 'Lines', sheets, ...more }).replace(/</g, '\\u003c') + c))
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const exact = await watchScreen(b)
const errors = []
const cells = () => ({ A1: { v: 'Item' }, B1: { v: 'Cost' }, A2: { v: 'Rent' }, B2: { v: 1200 }, A3: { v: 'Food' }, B3: { v: 400 }, A4: { v: 'Travel' }, B4: { v: 150 }, A6: { v: 'Total' }, B6: { f: '=SUM(B2:B4)' }, D2: { f: '=B4*2' } })
const book = () => [{ id: 'g', name: 'Budget', kind: 'canvas', cells: cells() }, { id: 'o', name: 'Other', kind: 'canvas', cells: { A1: { f: '=Budget!B4' } } }]
try {
  const context = async (opts = {}) => { const ctx = await b.newContext({ viewport: { width: 1300, height: 800 }, locale: 'en-US', ...opts }); await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); return ctx }
  const open = async (ctx, url) => { const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p }
  const pair = async (sheets, more) => { const ctx = await context(), url = write(sheets, more), A = await open(ctx, url), B = await open(ctx, url); await A.waitForTimeout(300); return [A, B, ctx] }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`)
  const held = (p, k, id = 'g') => p.evaluate(([k, id]) => { const c = window.bento.doc.sheets.find((s) => s.id === id).cells[k]; return c ? c.f ?? c.v ?? null : null }, [k, id])
  const until = async (p, k, v, id) => { for (let i = 0; i < 80; i++) { if (JSON.stringify(await held(p, k, id)) === JSON.stringify(v)) return true; await p.waitForTimeout(50) } return held(p, k, id) }
  const all = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.sheets.map((s) => [s.id, Object.entries(s.cells ?? {}).sort(), s.lines ?? null])))
  const same = async (A, B) => { for (let i = 0; i < 80; i++) { if (await all(A) === await all(B)) return true; await A.waitForTimeout(50) } return false }
  const menu = async (p, row, what) => { await p.locator(`[data-rowhead="${row - 1}"]`).click({ button: 'right' }); await p.locator(`.dx-pop [data-a="${what}"]`).click() }
  const editor = (p) => p.evaluate(() => { const e = document.querySelector('.dg-editing'); return e ? [e.textContent, e.dataset.key ?? null, document.activeElement === e] : null })
  const said = (p) => p.evaluate(() => document.body.innerText)

  await part('one inserts a row while the other types below it', async () => {
    const [A, B, ctx] = await pair(book())
    await B.bringToFront(); await cell(B, 'C4').click(); await B.keyboard.type('half a wo', { delay: 25 })
    await menu(A, 3, 'row-above')
    eq(await until(B, 'A5', 'Travel'), true, 'the row reached the other window')
    eq(await editor(B), ['half a wo', 'C5', true], 'the open editor went down with its cell, with what was typed')
    await B.keyboard.type('rd', { delay: 25 }); await B.keyboard.press('Enter')
    eq([await until(A, 'C5', 'half a word'), await held(A, 'A5')], [true, 'Travel'], 'and it lands beside Travel on both')
    eq([await held(B, 'B7'), await held(B, 'D2'), await held(B, 'A1', 'o')], ['=SUM(B2:B5)', '=B5*2', '=Budget!B5'], 'every formula follows, on the other sheet too')
    eq(await same(A, B), true, 'both windows hold the same')
    await cell(B, 'E2').click(); await B.keyboard.type('=B5+', { delay: 25 })
    await menu(A, 2, 'row-above'); await until(B, 'A6', 'Travel')
    eq((await editor(B))?.slice(0, 2), ['=B6+', 'E3'], 'a formula being typed points at the same cell')
    await B.keyboard.type('1', { delay: 25 }); await B.keyboard.press('Enter')
    eq(await until(A, 'E3', '=B6+1'), true, 'and is written so')
    await ctx.close()
  })

  await part('one deletes the row the other is typing in, or has just typed in', async () => {
    const [A, B, ctx] = await pair(book())
    await cell(B, 'C3').click(); await B.keyboard.type('Lidl', { delay: 25 }); await B.keyboard.press('Enter'); await until(A, 'C3', 'Lidl')
    await cell(B, 'D3').click(); await B.keyboard.type('and more', { delay: 25 })
    await menu(A, 3, 'row-del')
    eq(await until(B, 'A3', 'Travel'), true, 'the row is gone in the other window')
    eq(await editor(B), null, 'the editor is closed, and nothing is written elsewhere')
    const text = await said(B)
    eq([/typing in\. You had typed: “and more”/.test(text), /deleted a row you had just typed in: “Lidl”/.test(text) || /You had typed/.test(text)], [true, true], 'its author is told, with the text')
    eq(await held(B, 'B5'), '=SUM(B2:B3)', 'the total shrinks')
    await A.keyboard.press('ControlOrMeta+z')
    eq([await until(B, 'C3', 'Lidl'), await held(B, 'B6'), await held(A, 'C3')], [true, '=SUM(B2:B4)', 'Lidl'], 'undoing the delete brings back what the other had typed, and the total')
    eq(await same(A, B), true, 'both windows hold the same')
    await ctx.close()
  })

  await part('undo after somebody else’s insert', async () => {
    const [A, B, ctx] = await pair(book())
    await cell(A, 'B4').click(); await A.keyboard.type('999', { delay: 25 }); await A.keyboard.press('Enter'); await until(B, 'B4', 999)
    await menu(B, 2, 'row-above'); await until(A, 'B5', 999)
    await A.locator('.dg-scroll').click({ position: { x: 700, y: 400 } }); await A.keyboard.press('ControlOrMeta+z')
    eq([await until(A, 'B5', 150), await held(A, 'B4')], [true, 400], 'it takes back its own cell, one row further down')
    eq(await until(B, 'B5', 150), true, 'for both')
    // an insert somebody has filled
    await menu(A, 3, 'row-above'); await until(B, 'A4', 'Rent') // (Rent is in row 3 since B's insert)
    await cell(B, 'A3').click(); await B.keyboard.type('Mine', { delay: 25 }); await B.keyboard.press('Enter'); await until(A, 'A3', 'Mine')
    await A.locator('.dg-scroll').click({ position: { x: 700, y: 400 } }); await A.keyboard.press('ControlOrMeta+z')
    await A.waitForTimeout(200)
    eq([await held(A, 'A3'), /Rows kept because somebody else has filled them in: 1/.test(await said(A))], ['Mine', true], 'undoing an insert keeps the row that somebody else has filled, and says so')
    eq(await same(A, B), true, 'both windows hold the same')
    await ctx.close()
  })

  await part('the selection, the copy and the other’s cursor', async () => {
    const [A, B, ctx] = await pair(book())
    await cell(B, 'B3').click(); await B.waitForTimeout(250)
    await cell(A, 'D2').click(); await A.keyboard.press('ControlOrMeta+c')
    await menu(B, 2, 'row-above'); await until(A, 'A4', 'Food')
    await A.waitForTimeout(400)
    const box = await A.evaluate(() => { const r = (q) => { const e = document.querySelector(q)?.getBoundingClientRect(); return e ? Math.round(e.top) : null }; return { ants: r('.dg-ants'), d3: r('.dg-cell[data-key="D3"]'), cursor: document.querySelector('.dg-cursor')?.dataset.key ?? null } })
    eq([Math.abs(box.ants - box.d3) <= 2, box.cursor], [true, 'D3'], 'the marching ants and the selection stay on their cell')
    await ctx.close()
  })

  await part('the file: unshared, saved and opened again, by copies that began apart', async () => {
    const ctx = await context(), url = write(book()), A = await open(ctx, url)
    await menu(A, 3, 'row-above'); await A.waitForTimeout(100)
    const doc = await A.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
    eq([!!doc.sheets[0].lines?.r?.ins, JSON.stringify(doc.sheets[0].lines).length < 80], [true, true], `the sheet says which rows were put in (${JSON.stringify(doc.sheets[0].lines)})`)
    await A.close()
    const later = put(shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c))
    // the older file and the newer one, open side by side: they meet as two windows do
    const B = await open(ctx, later), C = await open(ctx, url); await C.waitForTimeout(300)
    await cell(C, 'C4').click(); await C.keyboard.type('beside Travel', { delay: 20 }); await C.keyboard.press('Enter')
    eq([await until(B, 'C5', 'beside Travel'), await held(B, 'A5')], [true, 'Travel'], 'what is typed in the older copy lands in the same row of the newer one')
    await ctx.close()
  })

  await part('without a right click: a phone, and the keyboard', async () => {
    const ctx = await context({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }), p = await open(ctx, write(book()))
    await cell(p, 'A3').tap()
    await p.locator('.dx-more-dd .dx-dd-trig').first().tap(); await p.waitForTimeout(100)
    const data = p.locator('.dx-data-dd .dx-dd-trig'); if (await data.isVisible()) await data.tap()
    await p.locator('[data-act="lines"]').tap()
    const box = await p.locator('.dx-pop').boundingBox()
    eq([box.x >= 0, box.x + box.width <= 390, box.y + box.height <= 800], [true, true, true], 'the menu is all on the screen')
    await p.locator('.dx-pop [data-a="row-above"]').tap()
    eq(await until(p, 'A4', 'Food'), true, 'Data ▸ Insert or delete puts a row in')
    await ctx.close()
    const k = await context(), q = await open(k, write(book()))
    await cell(q, 'B3').click(); await q.keyboard.press('ControlOrMeta+k'); await q.keyboard.type('insert row', { delay: 15 }); await q.keyboard.press('Enter')
    await q.locator('.dx-pop [data-a="row-below"]').focus(); await q.keyboard.press('Enter')
    eq([await until(q, 'A5', 'Travel'), await held(q, 'A3')], [true, 'Food'], 'and so does the command palette, with keys alone')
    await k.close()
  })

  await part('protected, view-only, and a table in the way', async () => {
    const ctx = await context()
    const p = await open(ctx, write([{ ...book()[0], protect: {} }]))
    await menu(p, 3, 'row-above'); await p.waitForTimeout(150)
    eq(await held(p, 'A3'), 'Food', 'a protected sheet does not move')
    const t = await open(ctx, write([{ ...book()[0] }, { id: 't', name: 'Sales', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], placed: { on: 'g', r: 8, c: 0 }, columns: [{ id: 'x', name: 'X', type: 'number' }], data: { x: { enc: 'raw', v: [7, 9] } } }]))
    await menu(t, 11, 'row-above'); await t.waitForTimeout(150)
    eq(await t.evaluate(() => window.bento.doc.sheets[1].data.x.v), [7, null, 9], 'a row put in through a placed table is a row of the table')
    await menu(t, 9, 'row-del')
    eq(/heading of the table “Sales”/.test(await said(t)), true, 'deleting only its heading is refused, with the reason')
    await ctx.close()
  })

  await part('the formula bar, a reconnect, and a copied formula', async () => {
    const [A, B, ctx] = await pair(book())
    await B.bringToFront(); await cell(B, 'B3').click(); await B.locator('.dx-fx-input').click(); await B.locator('.dx-fx-input').fill('999')
    await menu(A, 3, 'row-del'); await until(B, 'A3', 'Travel')
    await B.bringToFront(); await B.keyboard.press('Enter'); await B.waitForTimeout(150)
    eq([await held(B, 'B3'), (await said(B)).includes('999')], [150, true], 'the row in the bar is deleted: Enter does not write into the next one, and what was typed is said')
    await ctx.close()
    const [E, F, ctx1] = await pair(book())
    await ctx1.grantPermissions(['clipboard-read', 'clipboard-write']); await F.bringToFront()
    await F.locator('.dx-tab', { hasText: 'Other' }).first().click(); await cell(F, 'A1').click(); await F.keyboard.press('ControlOrMeta+c'); await F.waitForTimeout(150)
    await menu(E, 3, 'row-above'); await until(F, 'A1', '=Budget!B5', 'o')
    await F.bringToFront(); await cell(F, 'C1').click(); await F.keyboard.press('ControlOrMeta+v')
    eq(await until(F, 'C1', '=Budget!D5', 'o'), true, 'a formula copied before somebody else’s insert is pasted for the rows as they are now')
    await ctx1.close()
    const [C, D, ctx2] = await pair(book())
    await cell(D, 'C4').click(); await D.keyboard.type('half', { delay: 20 })
    await D.evaluate(() => { window.__sync.onFrame = () => {} }) // it hears nothing for a while
    const snap = await C.evaluate(() => { window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 1, count: 1 }); return JSON.parse(JSON.stringify(window.__sync.snapshot())) })
    await D.evaluate((s) => window.__sync.applySnapshot(s.doc, s.state), snap); await D.waitForTimeout(200)
    await D.keyboard.press('Enter')
    eq([await until(D, 'C5', 'half'), await held(D, 'A5')], [true, 'Travel'], 'back after a while without the others: what is being typed stays beside its row')
    await ctx2.close()
  })

  await part('three rows deleted and brought back while the other was away', async () => {
    const list = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [[`A${i + 1}`, { v: `row ${i + 1}` }], [`B${i + 1}`, { v: i + 1 }]]).flat())
    const [A, B, ctx] = await pair([{ id: 'g', name: 'List', kind: 'canvas', cells: { ...list, D1: { f: '=SUM(B1:B14)' } } }])
    await A.evaluate(() => { window.__sync.onFrame = () => {} }) // Ann hears nothing
    await B.bringToFront(); await cell(B, 'A9').click(); await B.keyboard.press('Shift+ArrowDown'); await B.keyboard.press('Shift+ArrowDown')
    await cell(B, 'A10').click({ button: 'right' }); await B.locator('.dx-pop [data-a="row-del"]').click()
    await A.bringToFront(); await menu(A, 10, 'row-above') // between the rows that Bob deletes
    await until(B, 'A10', 'row 12')
    await B.bringToFront(); await B.keyboard.press('ControlOrMeta+z'); await until(B, 'A12', 'row 11')
    const snap = await B.evaluate(() => JSON.parse(JSON.stringify(window.__sync.snapshot())))
    // …having begun from another version of the file than he did (what makes the two merge, and not play the edits again)
    await A.evaluate((s) => { window.__sync.state.origin = 'another'; window.__sync.applySnapshot(s.doc, s.state) }, snap); await A.waitForTimeout(200)
    const names = (p) => Promise.all([9, 10, 11, 12, 13].map((r) => held(p, `A${r}`)))
    eq([await names(B), await names(A)], [['row 9', null, 'row 10', 'row 11', 'row 12'], ['row 9', null, 'row 10', 'row 11', 'row 12']], 'she catches up by a snapshot: the rows are back with their text')
    eq([await cell(A, 'D1').innerText(), await same(A, B)], ['105', true], 'and the total is right')
    await ctx.close()
  })

  await part('rows put in at two places in one step, taken back, and made again', async () => {
    const list = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [[`A${i + 1}`, { v: `row ${i + 1}` }], [`B${i + 1}`, { v: (i + 1) * 10 }]]).flat())
    const [A, B, ctx] = await pair([{ id: 'g', name: 'List', kind: 'canvas', cells: { ...list, D1: { f: '=SUM(B1:B8)' } } }])
    await A.bringToFront()
    await A.locator('[data-rowhead="1"]').click(); await A.locator('[data-rowhead="4"]').click({ modifiers: ['ControlOrMeta'] }); await A.locator('[data-rowhead="4"]').click({ button: 'right' }); await A.locator('.dx-pop [data-a="row-above"]').click()
    const names = (p) => Promise.all(Array.from({ length: 10 }, (_, i) => held(p, `A${i + 1}`))), end = ['row 1', null, 'row 2', 'row 3', 'row 4', null, 'row 5', 'row 6', 'row 7', 'row 8']
    await until(A, 'A10', 'row 8')
    eq([await names(A), await cell(A, 'D1').innerText()], [end, '360'], 'put in above both')
    await A.keyboard.press('ControlOrMeta+z'); await until(A, 'A8', 'row 8')
    eq([(await names(A)).slice(0, 8), await cell(A, 'D1').innerText()], [end.filter(Boolean), '360'], 'taken back')
    await A.keyboard.press('ControlOrMeta+Shift+z'); await until(A, 'A10', 'row 8')
    eq([await names(A), await cell(A, 'D1').innerText(), await same(A, B)], [end, '360', true], 'and made again: no row twice, the total as before, and the other window the same')
    await ctx.close()
  })

  await part('a tab deleted while the other window types in it', async () => {
    const [A, B, ctx] = await pair(book())
    await B.evaluate(() => { const s = window.__sync, f = s.onFrame; window.__late = []; s.onFrame = (...x) => window.__late.push(x); window.__hear = () => { s.onFrame = f; for (const x of window.__late) f.apply(s, x) } }) // Bob hears nothing for now
    await A.bringToFront(); await A.locator('.dx-tab', { hasText: 'Budget' }).first().click({ button: 'right' }); await A.locator('.dx-tab-menu').getByText('Delete', { exact: true }).click(); await A.waitForTimeout(200)
    await B.bringToFront(); await cell(B, 'C4').click(); await B.keyboard.type('typed meanwhile', { delay: 10 }); await B.keyboard.press('Enter'); await B.waitForTimeout(150)
    await B.evaluate(() => window.__hear()); await B.waitForTimeout(200)
    const tabs = (p) => p.evaluate(() => window.bento.doc.sheets.map((s) => s.id))
    eq([await tabs(A), await tabs(B)], [['o'], ['o']], 'it is gone in both')
    await A.bringToFront(); await A.keyboard.press('ControlOrMeta+z'); await A.waitForTimeout(300)
    eq([await tabs(A), await tabs(B)], [['g', 'o'], ['g', 'o']], 'undoing that shows it again in both')
    eq([await held(A, 'C4'), await held(B, 'C4'), await tabs(A), await same(A, B)], ['typed meanwhile', 'typed meanwhile', ['g', 'o'], true], 'with what was typed')
    await ctx.close()
  })

  await part('a tab deleted while the other window has a cell open in it, or the formula bar', async () => {
    const [A, B, ctx] = await pair(book())
    const drop = async () => { await A.locator('.dx-tab', { hasText: 'Budget' }).first().click({ button: 'right' }); await A.locator('.dx-tab-menu').getByText('Delete', { exact: true }).click(); await B.waitForTimeout(400) }
    await B.bringToFront(); await cell(B, 'C2').click(); await B.keyboard.type('just now', { delay: 10 }); await B.keyboard.press('Enter'); await until(A, 'C2', 'just now')
    await cell(B, 'D3').click(); await B.keyboard.type('half a sent', { delay: 15 })
    await A.bringToFront(); await drop()
    const text = await said(B)
    eq([/sheet you were typing in\. You had typed: “half a sent”/.test(text), await editor(B)], [true, null], 'who was typing is told, with the text')
    eq(await cell(B, 'A1').innerText(), '#REF!', 'a formula on another sheet that names it says #REF!')
    eq(await B.evaluate(() => JSON.stringify(window.bento.doc.sheets).includes('Travel')), false, 'and it is nowhere in the workbook on screen')
    await A.keyboard.press('ControlOrMeta+z'); await A.waitForTimeout(400)
    eq(await cell(B, 'A1').innerText(), '150', 'brought back, the formula reads it again')
    await B.bringToFront(); await B.locator('.dx-tab', { hasText: 'Budget' }).first().click(); await cell(B, 'C4').click(); await B.locator('.dx-fx-input, #dx-fx, .dx-fx input').first().click(); await B.keyboard.type('in the bar', { delay: 15 })
    await A.bringToFront(); await drop()
    eq([/You had typed: “in the bar”/.test(await said(B)), await held(B, 'A1', 'o')], [true, '=#REF!'], 'from the formula bar too, and nothing is written elsewhere')
    await ctx.close()
  })

  await part('Ctrl+Z when a colleague has written there', async () => {
    const [A, B, ctx] = await pair(book()), z = async (p) => { await p.bringToFront(); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(350) }, no = /That was not undone: what it was about has been changed, replaced or deleted since\./
    const type = async (p, k, v) => { await p.bringToFront(); await cell(p, k).click(); await p.keyboard.type(v, { delay: 10 }); await p.keyboard.press('Enter') }
    await type(A, 'B3', '500'); await until(B, 'B3', 500); await type(B, 'B3', '600'); await until(A, 'B3', 600)
    await z(A); eq([await held(A, 'B3'), await held(B, 'B3'), no.test(await said(A)), no.test(await said(B)), await cell(A, 'B6').innerText()], [600, 600, true, false, '1950'], 'typed over: it stays for both, and only who pressed is told')
    await type(A, 'C2', 'mine'); await until(B, 'C2', 'mine'); await type(B, 'C3', 'theirs'); await until(A, 'C3', 'theirs')
    await z(A); eq([await until(B, 'C2', null), await held(A, 'C2'), await held(A, 'C3')], [true, null, 'theirs'], 'the next cell: hers goes, the other’s stays')
    await menu(A, 3, 'row-above'); await until(B, 'B4', 600); await type(B, 'A3', 'Bob here'); await until(A, 'A3', 'Bob here')
    await z(A); eq([await held(A, 'A3'), await held(B, 'A3'), await held(B, 'B4'), /Rows kept because somebody else has filled them in: 1/.test(await said(A))], ['Bob here', 'Bob here', 600, true], 'a row put in, and filled by the other: it stays, and that is said')
    eq(await same(A, B), true, 'both windows hold the same'); await ctx.close()
  })

  await part('paste, fill and duplicate, with the keys: copies say what they show', async () => {
    // (paste reads the clipboard)
    const [A, B, ctx] = await pair(book()), press = async (p, ...keys) => { for (const k of keys) await p.keyboard.press(k) }; await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    await A.bringToFront(); await cell(A, 'F1').click(); await A.keyboard.type('=SUM(Other!B2:B5)', { delay: 5 }); await press(A, 'Enter')
    await A.locator('.dx-tab', { hasText: 'Other' }).first().click(); await cell(A, 'B2').click(); for (const v of ['1', '10', '100', '1000']) { await A.keyboard.type(v); await press(A, 'Enter') }
    await until(B, 'B5', 1000, 'o'); await B.bringToFront(); await B.locator('.dx-tab', { hasText: 'Other' }).first().click(); await menu(B, 5, 'row-del'); await until(A, 'F1', '=SUM(Other!B2:B4)')
    await A.bringToFront(); await A.locator('.dx-tab', { hasText: 'Budget' }).first().click(); await cell(A, 'F1').click(); await press(A, 'ControlOrMeta+c'); await cell(A, 'H1').click(); await press(A, 'ControlOrMeta+v'); await until(B, 'H1', '=SUM(Other!D2:D4)')
    await cell(A, 'F1').click(); await press(A, 'Shift+ArrowDown', 'Shift+ArrowDown', 'ControlOrMeta+d'); await until(B, 'F3', '=SUM(Other!B4:B6)')
    await A.locator('.dx-tab', { hasText: 'Budget' }).first().click({ button: 'right' }); await A.locator('.dx-tab-menu').getByText('Duplicate', { exact: true }).click(); await A.waitForTimeout(400)
    const texts = (p) => p.evaluate(() => window.bento.doc.sheets.filter((s) => /Budget/.test(s.name)).map((s) => ['F1', 'F2', 'F3', 'H1'].map((k) => s.cells[k]?.f)))
    const cut = ['=SUM(Other!B2:B4)', '=SUM(Other!B3:B5)', '=SUM(Other!B4:B6)', '=SUM(Other!D2:D4)']
    eq([await texts(A), await texts(B)], [[cut, cut], [cut, cut]], 'pasted, filled down and on the copy of the tab: what they show')
    await B.bringToFront(); await press(B, 'ControlOrMeta+z'); await until(A, 'F1', '=SUM(Other!B2:B5)')
    const back = [['=SUM(Other!B2:B5)', '=SUM(Other!B3:B6)', '=SUM(Other!B4:B7)', '=SUM(Other!D2:D4)'], ['=SUM(Other!B2:B4)', '=SUM(Other!B3:B6)', '=SUM(Other!B4:B7)', '=SUM(Other!D2:D4)']]
    eq([await texts(A), await texts(B)], [back, back], 'the row is back: only the formula it was taken from has it again, the copies go on as copies')
    await A.bringToFront(); await A.locator('.dx-tab', { hasText: 'Budget' }).first().click(); eq([await cell(A, 'F1').innerText(), await same(A, B)], ['1111', true], 'and the total is right, in both windows')
    await ctx.close()
  })

  await part('a whole column but its heading, filled along, and a row deleted', async () => {
    const [A, B, ctx] = await pair(book()), press = async (p, ...keys) => { for (const k of keys) await p.keyboard.press(k) }; await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    await A.bringToFront(); await cell(A, 'F1').click(); await A.keyboard.type('=SUM(B2:B1048576)-SUM(B6:B1048576)', { delay: 5 }); await press(A, 'Enter'); await cell(A, 'F1').click(); await press(A, 'Shift+ArrowDown', 'ControlOrMeta+d'); await until(B, 'F2', '=SUM(B3:B1048576)-SUM(B7:B1048576)')
    await B.bringToFront(); await menu(B, 8, 'row-del'); await A.waitForTimeout(400)
    eq([await held(A, 'F2'), await cell(A, 'F1').innerText(), await cell(A, 'F2').innerText(), await cell(B, 'F2').innerText()], ['=SUM(B3:B1048575)-SUM(B7:B1048575)', '1750', '2300', '2300'], 'numbers, and the right ones')
    await ctx.close()
  })

  await part('a file nobody shares: delete, undo, save, open, delete again', async () => {
    const ctx = await context(), p = await open(ctx, write(book()))
    await cell(p, 'E1').click(); await p.keyboard.type('x'); await p.keyboard.press('Enter')
    await menu(p, 4, 'row-del'); await p.keyboard.press('ControlOrMeta+z'); await until(p, 'A4', 'Travel')
    const doc = await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))), q = await open(ctx, put(shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ ...doc, docId: `${doc.docId}-2` }).replace(/</g, '\\u003c') + c)))
    await menu(q, 4, 'row-del'); await cell(q, 'E2').click(); await q.keyboard.type('y'); await q.keyboard.press('Enter')
    eq([await held(q, 'B5'), await cell(q, 'B5').innerText()], ['=SUM(B2:B3)', '1600'], 'the total ends above the deleted row and is right')
    await ctx.close()
  })

  await part('a file with what this build cannot read still opens', async () => {
    const table = { id: 't', name: 'T', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'k', name: 'K', type: 'of-a-later-build' }], data: { k: { enc: 'raw', v: ['a', 'b'] } } }, canvas = { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'here', format: {} }, B1: { v: 7, format: 5 } } }
    for (const [what, sheets, sel] of [['a column of a type it does not know', [table, canvas], '.dg-row .dg-cell[data-col="k"]'], ['a cell whose pattern is no text', [canvas, table], '.dg-cell[data-key="A1"]']]) { const ctx = await context(), p = await open(ctx, write(sheets)); eq(await p.locator(sel).first().textContent(), what.startsWith('a col') ? 'a' : 'here', what); await ctx.close() }
  })
  await part('CONTROL: a screen that is wrong is noticed', async () => {
    const ctx = await context(), p = await open(ctx, write(book()))
    await p.evaluate(() => { window.bento.doc.sheets[0].cells.B2.v = 1 /* past the app: nothing is calculated */ })
    await exact.look(p); eq((await exact.take()).map((x) => x.replace(/ shows.*/, '')), ['B6'], 'a total that is not what the workbook says')
    await ctx.close()
  })
  eq(errors, [], 'no errors on the way')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
