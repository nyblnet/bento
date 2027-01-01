#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash: what the People list says of somebody, on the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-people-browser.mjs
//
// As the OWNER of a shared workbook, peers arrive on the same-machine channel
// (the network is shut): the key a person's presence names reads "Key-verified
// identity", and can be removed by it, only once the session has seen them
// prove it; before that "Claimed key", and a "?" that points at "Reset
// access…". The question before a removal names the key. An open panel follows,
// and stays still under the hand: a name being typed, the focus and a press
// survive somebody else's beat. A name in the address's place is not offered in
// the @ list of a comment. (The session's half: test-dash-presence.ts.)
import { readFileSync, writeFileSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const shell = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dx-people-')))
const file = join(dir, `people-${Date.now()}.bento.html`)
writeFileSync(file, readFileSync(shell))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const PEER_INIT = () => {
  const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`), room = () => window.bento.doc.collab.room.split('/').pop()
  ch.onmessage = (e) => { if (e.data?.pv !== undefined) window.__pv = e.data.pv }
  window.__key = async () => { const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']); return { key: kp.privateKey, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) } }
  window.__beat = async (a, name, pub, signWith, more = {}) => {
    const f = { pv: window.__pv, t: 'p', a, p: { name, color: '#8FA3BF', sheet: window.bento.doc.sheets[0].id, ...(pub ? { pub } : {}), role: 'editor', ...more } }
    if (signWith) { const t = Date.now(); f.kp = { t, g: b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signWith, new TextEncoder().encode(`pres.v1.${room()}.${a}.${pub}.${t}`)))) } }
    ch.postMessage(f)
  }
}
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true, locale: 'en-US' })
  await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const p = await ctx.newPage(), errors = [], asked = []
  p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => { asked.push(d.message()); void d.dismiss() })
  await p.goto('file://' + file); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dx-share'))
  await p.evaluate(PEER_INIT)
  const isOpen = () => p.evaluate(() => document.querySelector('.dx-share-dd').classList.contains('open'))
  const ensureOpen = async () => { if (!(await isOpen())) await p.click('.dx-share') }
  const closePanel = async () => { if (await isOpen()) await p.click('.dx-share') }
  await ensureOpen(); await p.click('[data-share="golive"]')
  await p.waitForFunction(() => window.bento.doc.collab?.v === 2 && window.__pv !== undefined, null, { timeout: 10000 })
  ok(await p.evaluate(() => !!window.bento.doc.collab.ownerPriv), 'control: a shared workbook, and this is its owner')
  const rows = () => p.evaluate(() => [...document.querySelectorAll('.dx-plist .dx-prow')].map((r) => ({ name: r.querySelector('.dx-pname').textContent, title: r.querySelector('.dx-pitem').title, kick: !!r.querySelector('.dx-pkick'), hint: r.querySelector('.dx-pclaimed')?.title ?? '' })))
  await p.evaluate(async () => { window.__k = await window.__key(); await window.__beat('rig-proven', 'Proven', window.__k.pub, window.__k.key); await window.__beat('rig-claimed', 'Claimed', window.__k.pub, null) })
  await p.waitForTimeout(600); await ensureOpen()
  let r = await rows(); const of = (n) => r.find((x) => x.name === n)
  ok(/^Key-verified identity · /.test(of('Proven')?.title) && of('Proven').kick && !of('Proven').hint, `control: who proved the key reads "Key-verified identity" and can be removed (${JSON.stringify(of('Proven'))})`)
  ok(/^Claimed key · /.test(of('Claimed')?.title) && !of('Claimed').kick && /cannot be removed here.*Reset access/.test(of('Claimed').hint), `who only names the same key reads "Claimed key" and cannot be removed by it (${JSON.stringify(of('Claimed'))})`)
  await p.evaluate(() => document.querySelector('.dx-prow[data-actor="rig-proven"] .dx-pkick').click())
  ok(asked.length === 1 && asked[0].startsWith(`Remove Proven (${of('Proven').title.split(' · ')[1]}) from this workbook?`), `the question names the key too (${asked})`)
  await ensureOpen()
  await p.evaluate(() => { document.querySelector('[data-actor="rig-claimed"] .dx-pitem').focus(); return window.__beat('rig-claimed', 'Claimed', window.__k.pub, window.__k.key) }); await p.waitForTimeout(400); r = await rows()
  ok(/^Key-verified/.test(of('Claimed').title) && of('Claimed').kick && await p.evaluate(() => document.activeElement?.closest('.dx-prow')?.dataset.actor) === 'rig-claimed', 'the open panel follows once the key is proven, and the row in hand keeps the focus')
  await p.evaluate(() => window.__beat('rig-claimed', 'Claimed', window.__k.pub, null)); await p.waitForTimeout(400); r = await rows()
  ok(/^Claimed key/.test(of('Claimed').title) && !of('Claimed').kick, 'and a beat without a proof takes it back')
  // the hand
  await p.click('.dx-share-name input'); await p.keyboard.type('Al'); await p.evaluate(() => window.__beat('rig-claimed', 'Cleo', window.__k.pub, null)); await p.waitForTimeout(300); await p.keyboard.type('ma')
  ok(await p.inputValue('.dx-share-name input') === 'Alma' && await p.evaluate(() => document.activeElement?.closest('.dx-share-name') !== null && localStorage.getItem('bento-author') === 'Alma'), `a name being typed is not disturbed by somebody else's beat (${await p.inputValue('.dx-share-name input')})`)
  await p.evaluate(() => window.__beat('rig-claimed', 'Cleo', window.__k.pub, null)); await p.waitForTimeout(300)
  ok(await p.evaluate(() => document.querySelector('.dx-pme .dx-pname').textContent) === 'Alma (you)', 'and one\'s own row takes it up')
  await p.evaluate(() => { window.__row = document.querySelector('[data-actor="rig-claimed"] .dx-pitem'); return window.__beat('rig-claimed', 'Cleo', window.__k.pub, null) }); await p.waitForTimeout(300)
  ok(await p.evaluate(() => window.__row.isConnected), 'a beat that changes nothing paints nothing')
  const b = await p.locator('[data-actor="rig-claimed"] .dx-pitem').boundingBox(); await p.mouse.move(b.x + 50, b.y + b.height / 2); await p.mouse.down(); await p.evaluate(() => window.__beat('rig-claimed', 'Cleopatra', window.__k.pub, null)); await p.waitForTimeout(300); await p.mouse.up(); await p.waitForTimeout(200)
  ok(!(await isOpen()), 'a press on a person while their name changes still goes to them')
  // a finger on \u2715 while somebody who stands before them arrives: the click comes after the finger has left
  await p.evaluate(() => window.__beat('rig-proven', 'Proven', window.__k.pub, window.__k.key)); await p.waitForTimeout(300); await ensureOpen(); await p.waitForTimeout(200)
  {
    const c = await ctx.newCDPSession(p), at = await p.evaluate(() => { const r = document.querySelector('[data-actor="rig-proven"] .dx-pkick').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }); asked.length = 0
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    await p.evaluate(() => Promise.all([0, 1, 2].map((i) => window.__beat(`rig-a${i}`, `A${i}`, window.__k.pub, window.__k.key)))); await p.waitForTimeout(150)
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(700)
    ok(asked.length === 1 && /^Remove Proven /.test(asked[0]), `a finger on \u2715 while others arrive reaches the one it was put on (${asked})`)
    await ensureOpen(); ok((await rows()).some((x) => x.name === 'A0'), 'and they are listed after')
  }
  // the line goes while a row is pressed
  { const b = await p.locator('[data-actor="rig-claimed"] .dx-pitem').boundingBox(); await p.mouse.move(b.x + 50, b.y + b.height / 2); await p.mouse.down() }
  await p.evaluate(() => { window.__row = document.querySelector('[data-actor="rig-claimed"] .dx-pitem'); window.bento.doc.collab.on = false; return window.__beat('rig-a0', 'A zero', null, null) }); await p.waitForTimeout(300)
  const stood = await p.evaluate(() => window.__row.isConnected); await p.mouse.up(); await p.waitForTimeout(300)
  await p.evaluate(() => { window.bento.doc.collab.on = true }); ok(stood && !(await isOpen()), 'a change of state waits for the hand as well')
  // without a mouse, at both widths; and a typed name with a tick of its own
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await closePanel(); await p.setViewportSize({ width, height }); await p.waitForTimeout(400)
    await p.evaluate(async () => { await window.__beat('rig-proven', 'Proven', window.__k.pub, window.__k.key); await window.__beat('rig-claimed', 'Cy \u2713', window.__k.pub, null) }); await p.waitForTimeout(300)
    if (!(await p.locator('.dx-share').isVisible())) await p.click('.dx-more-trig') // on a phone Share is in \u22EF
    await ensureOpen(); await p.waitForTimeout(300); await p.mouse.move(3, height - 3)
    const ctl = await p.evaluate(() => [['rig-proven', '.dx-pkick'], ['rig-claimed', '.dx-pclaimed']].map(([a, c]) => {
      const e = document.querySelector(`[data-actor="${a}"] ${c}`); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect()
      return { tag: e.tagName, inButton: !!e.parentElement.closest('button'), seen: e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), name: (e.getAttribute('aria-label') ?? '').slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }
    }))
    ok(ctl.every((c) => c.tag === 'BUTTON' && !c.inButton && c.seen && c.name.length > 10 && Math.min(c.w, c.h) >= (width < 600 ? 44 : 24)), `${width} wide: \u2715 and "?" are buttons of their own, seen, named and large enough (${JSON.stringify(ctl)})`)
    await p.evaluate(() => document.querySelector('[data-actor="rig-claimed"] .dx-pitem').focus()); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    const says = () => p.evaluate(() => [document.querySelector('.dx-psays')?.textContent ?? '', document.activeElement?.className])
    let w = await says(); ok(/only claimed, so it cannot be removed here/.test(w[0]) && w[1] === 'dx-pclaimed', `Tab reaches "?", and Enter says its words in the panel (${w})`)
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${width}.png` })
    await p.click('[data-actor="rig-claimed"] .dx-pclaimed', { timeout: 2000 }).catch(() => {}); await p.waitForTimeout(200); w = await says()
    ok(w[0] === '', 'pressed again they go')
    asked.length = 0; await p.focus('[data-actor="rig-proven"] .dx-pkick'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    ok(asked.length === 1 && /^Remove Proven \(/.test(asked[0]), `\u2715 by key asks (${asked})`)
  }
  await closePanel(); await p.keyboard.press('Escape'); await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(400); await ensureOpen()
  const shownAs = await p.evaluate(() => [document.querySelector('.dx-plist').textContent, ...[...document.querySelectorAll('.dx-peer-av')].map((b) => `${b.textContent}:${b.title}`), ...[...document.querySelectorAll('.dx-tab-peers')].map((d) => d.title)])
  ok(shownAs.some((x) => x === 'C:Follow Cy') && !/\u2713/.test(shownAs.join()), `a typed name draws no tick: not in the list, on the avatar or at the sheet's tab (${shownAs.join(' | ').slice(0, 260)})`)
  await p.evaluate(() => { const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`); for (const i of [0, 1, 2]) ch.postMessage({ pv: window.__pv, t: 'bye', a: `rig-a${i}` }) })
  // a name that is an address's place-holder is not offered where a person is picked
  await p.evaluate(async () => { await window.__beat('rig-typed', 'Tina Typed', null, null); await window.__beat('rig-bare', 'bare@example.com', null, null, { unnamed: true }); await window.__beat('rig-proven', 'Proven', window.__k.pub, window.__k.key) }); await p.waitForTimeout(300)
  await ensureOpen(); ok((await rows()).some((x) => x.name === 'bare@example.com'), 'control: the address is shown among the people'); await closePanel()
  await p.click('.dg-cell'); await p.keyboard.press('Shift+F2'); await p.waitForTimeout(400)
  const area = p.locator('textarea').last(); await area.fill(''); await area.pressSequentially('@'); await p.waitForTimeout(300)
  const pick = await p.evaluate(() => [...document.querySelectorAll('[class*="dxc-"] button, [class*="dxc-"] [role=option], [role=listbox] *')].map((x) => x.textContent))
  ok(pick.some((x) => x.includes('Tina Typed')) && !pick.some((x) => x.includes('@example.com')), `a comment's @ list offers who typed a name, and no address (${[...new Set(pick)].join(' | ').slice(0, 160)})`)
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape')
  await p.evaluate(async () => { window.bento.doc.collab.v = undefined; await window.__beat('rig-proven', 'Proven', window.__k.pub, window.__k.key) }); await p.waitForTimeout(300); await ensureOpen(); r = await rows()
  ok(r.length > 0 && r.every((x) => !x.kick && !x.hint && !/key/i.test(x.title)), 'a room that is not v2: nothing about keys, and nobody is removed by one')
  ok(errors.length === 0, `no page errors ${errors.join('|')}`)
} finally { await browser.close() }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
