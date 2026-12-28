// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The deck with two colleagues in it, and the People panel as bento/slides shows it when the app
// it is opened in has bento/id. The peers are real sessions' frames on the same-machine channel,
// made the way scripts/test-slides-people-tiers-browser.mjs makes them (its comments say how);
// the agent that vouches for them is a stand-in, the interface is the app's own.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire('/')('playwright')
const D = new URL('../../working/site-pictures/', import.meta.url).pathname; fs.mkdirSync(D + 'cap', { recursive: true })
const PEOPLE = [['ingrid', 'Ingrid', '#5E7699', 'ingrid@vesper.example', 'title', 3], ['jonas', 'Jonas', '#D9604A', 'jonas@vesper.example', 'q', 3], ['guest', 'Guest', '#7A6A9A', null, null, 1]]
// the same deck one change earlier: the title before Ingrid's edit
fs.writeFileSync(D + 'out/deck-before.html', fs.readFileSync(D + 'out/deck.html', 'utf8').replace('them in Venice.', () => 'them in Milan.'))
const b = await chromium.launch()
await Promise.all([['light', 1440, 800, 2, 'deck'], ['dark', 1440, 800, 2, 'deck'], ['light', 1440, 800, 2, 'deck-before'], ['dark', 1440, 800, 2, 'deck-before'], ['light', 390, 700, 4, 'deck']].map(async ([theme, w, h, dpr, name]) => {
  const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, colorScheme: theme, locale: 'en-US', isMobile: w < 500, hasTouch: w < 500 })
  await c.route(/^https?:/, (r) => r.abort()); await c.routeWebSocket(/.*/, (ws) => ws.close())
  await c.addInitScript((t) => { localStorage.setItem('bento-theme', t) }, theme)
  await c.addInitScript(() => {
    window.__answers = {}
    Object.defineProperty(globalThis, '__bentoIdentity', { writable: false, configurable: false, value: Object.freeze({ contract: 1,
      whoami: async () => ({ name: 'mette@vesper.example', email: 'mette@vesper.example', vouchedBy: 'id.bento.page', accountPub: 'g:' + 'A'.repeat(43), devicePub: 'B'.repeat(87) }),
      sign: async () => ({ ok: false, reason: 'unavailable' }), resolve: async (q) => (q.proof?.device?.devicePub !== q.pub ? null : window.__answers[q.pub] ?? null) }) })
  })
  const p = await c.newPage(); p.on('pageerror', (e) => console.log('page:', e.message))
  await p.goto(`file://${D}out/${name}.html`); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-title')); await p.waitForTimeout(900); if (w > 500) await p.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb')[4].click())
  const share = () => p.evaluate(() => { const s = document.querySelector('.ed-btn-share'), m = s.parentElement.parentElement.closest('.ed-dropdown'); if (m && !m.classList.contains('open')) m.querySelector(':scope > button').click(); s.click() })
  const open = () => p.evaluate(() => !!document.querySelector('.ed-btn-share')?.parentElement?.classList.contains('open'))
  await p.evaluate(() => { const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`); window.__ch = ch; ch.onmessage = (e) => { if (e.data?.pv !== undefined) window.__pv = e.data.pv } })
  for (let i = 0; i < 12 && !(await p.evaluate(() => window.__pv !== undefined)); i++) {
    if (!(await open())) await share()
    await p.evaluate(() => [...document.querySelectorAll('.ed-share-pop button')].find((x) => /Go live/.test(x.getAttribute('aria-label') || x.textContent))?.click())
    await p.waitForFunction(() => window.__pv !== undefined, null, { timeout: 1000 }).catch(() => {})
  }
  await p.evaluate(async (people) => {
    const u = (a) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), room = () => window.bento.doc.collab.room.split('/').pop(), enc = (s) => new TextEncoder().encode(s), sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc(s)))
    const key = async () => { const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']); return { key: k.privateKey, pub: u(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))) } }, sign = async (k, s) => u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc(s))))
    const now = Date.now(), DAY = 864e5, all = []
    for (const [actor, name, color, email, sel, slides] of people) {
      const k = await key(), id = email ? await key() : null, proof = id && { device: { devicePub: id.pub, rig: true }, chain: [] }, idh = id && u(await sha(JSON.stringify(proof)))
      if (id) window.__answers[id.pub] = { name: 'device', email, vouchedBy: 'id.bento.page', accountPub: actor, firstSeen: 1, changed: false, fields: 'g1', tier: 'native', accountSince: now - 200 * DAY, rosterChangedAt: now - 200 * DAY }
      all.push({ actor, name, color, sel, slides, k, id, proof, idh })
    }
    let last = 0
    window.__beat = async () => { for (const q of all) {
      const t = (last = Math.max(Date.now(), last + 1)), f = { pv: window.__pv, t: 'p', a: q.actor, p: { name: q.name, color: q.color, slide: window.bento.doc.slides[q.actor === 'guest' ? 2 : 4].id, sel: q.sel ? [q.sel] : [], pub: q.k.pub, role: 'editor' } }
      if (q.id) { const n = (await sha(`idpres.v1.${room()}.${q.actor}.${q.id.pub}.${q.idh}.${t}`)).slice(0, 16); Object.assign(f, { idk: q.id.pub, idh: q.idh, ik: { t, g: await sign(q.id.key, `prove.${u(n)}.${room()}`) }, idp: q.proof }) }
      f.kp = { t, g: await sign(q.k.key, `pres.v1.${room()}.${q.actor}.${q.k.pub}.${t}`) }
      window.__ch.postMessage(f) } }
    await window.__beat()
  }, PEOPLE)
  if (await open()) await share()
  await share(); await p.evaluate(() => { const i = document.querySelector('.ed-share-pop input'); i.value = 'Mette'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); i.blur() }); await p.waitForTimeout(300); if (await open()) await share()
  for (let i = 0; i < 3; i++) { await p.evaluate(() => window.__beat()); await p.waitForTimeout(700) }
  await p.mouse.move(5, h - 5); await p.waitForTimeout(2500); await p.evaluate(() => window.__beat()); await p.waitForTimeout(400)
  const n = w < 500 ? 'm-' : '', last = name === 'deck' ? '' : '-before'
  await p.screenshot({ path: `${D}cap/${n}together-${theme}${last}.png` }); if (last) return c.close()
  await share(); for (let i = 0; i < 3; i++) { await p.evaluate(() => window.__beat()); await p.waitForTimeout(600) }
  await p.screenshot({ path: `${D}cap/${n}people-${theme}.png` })
  if (w < 500) {
    const r = await p.evaluate(() => { const l = document.querySelector('.ed-share-peers'), a = l.getBoundingClientRect(), rows = [...l.children].map((e) => e.getBoundingClientRect()), you = [...document.querySelectorAll('.ed-share-pop *')].find((e) => /\(you\)/.test(e.textContent) && e.children.length < 4)?.getBoundingClientRect(); return { x: a.left, w: a.width, top: Math.min(a.top, you?.top ?? a.top, rows[0]?.top ?? a.top), bottom: Math.max(...rows.map((q) => q.bottom)), you: you && [you.top, you.bottom] } })
    console.log(JSON.stringify(r)); await p.screenshot({ path: `${D}cap/people-list.png`, clip: { x: r.x - 8, y: r.top - 8, width: r.w + 16, height: r.bottom - r.top + 16 } })
  }
  console.log(theme, w, await p.evaluate(() => [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].map((r) => r.textContent)))
}))
await b.close()
