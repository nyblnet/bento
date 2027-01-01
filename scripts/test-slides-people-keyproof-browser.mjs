// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// People panel: a presence key is shown as proven only when the session says so.
//
//   npm run build:single --prefix slides && node scripts/test-slides-people-keyproof-browser.mjs
//
// In the packaged editor, as the OWNER of a v2 room, rows are sent on the
// same-machine channel:
//   proven   - a peer that proves its own key: "Key-verified identity" and a
//              remove control;
//   unproven - a peer naming that same key without a proof: "Claimed key", no
//              remove control, a hint pointing at "Reset access…";
//   a typed name with a tick of its own: shown without it at the selection, on
//              the avatar, in the list and in "joined";
//   a device that was removed and, after "Reset access", let in again: verified,
//              with the deck still open;
//   a legacy room (no v:2) shows no key wording and no per-key remove at all.
import { readFileSync, writeFileSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const shell = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kp-rig-')))
const file = join(dir, `people-${Date.now()}.bento.html`)
writeFileSync(file, readFileSync(shell))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  await ctx.route(/^https?:/, (r) => r.abort())
  await relayWorld().attach(ctx, 'owner') // the relay's own code, in this process: a removal goes through it
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + file)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-title'))
  const info = await p.evaluate(() => {
    const c = window.bento.doc.collab
    return { v: c?.v, hasPriv: !!c?.ownerPriv, room: c?.room, docId: window.bento.doc.docId }
  })
  ok(info.v === 2 && info.hasPriv, 'the fresh deck is a v2 owner copy')

  const panelOpen = () => p.evaluate(() => document.querySelector('.ed-btn-share').closest('.ed-dropdown').classList.contains('open'))
  const toggle = () => p.evaluate(() => document.querySelector('.ed-btn-share').click())
  const ensureOpen = async () => { if (!(await panelOpen())) await toggle() }
  const closePanel = async () => { if (await panelOpen()) await toggle() }

  // go live: same-machine channel only (the network is blocked)
  await ensureOpen()
  const gl = p.getByRole('button', { name: /Go live/ })
  if (await gl.count()) await gl.click({ timeout: 5000 })
  await p.waitForTimeout(500)
  await closePanel()

  // a raw sender on the document's channel; the wire version comes from a frame the editor sent
  await p.evaluate(({ docId }) => {
    const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const ch = new BroadcastChannel(`bento-sync-${docId}`)
    // read when it is signed: the first share gives the deck a room of its own (#1430)
    const roomId = () => window.bento.doc.collab.room.split('/').pop()
    ch.onmessage = (e) => { if (e.data?.pv !== undefined) window.__pv = e.data.pv }
    window.__peer = {
      async key() {
        const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
        return { key: kp.privateKey, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) }
      },
      async beat(actor, name, pub, signWith) {
        const f = { pv: window.__pv, t: 'p', a: actor, p: { name, color: '#8FA3BF', slide: window.bento.doc.slides[0].id, sel: [], pub, role: 'editor' } }
        if (signWith) {
          const t = Date.now()
          const text = `pres.v1.${roomId()}.${actor}.${pub}.${t}`
          const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signWith, new TextEncoder().encode(text)))
          f.kp = { t, g: b64u(sig) }
        }
        ch.postMessage(f)
      },
    }
  }, info)
  await p.waitForFunction(() => window.__pv !== undefined, null, { timeout: 8000 })

  const rows = () => p.evaluate(() => [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].map((r) => ({
    name: r.querySelector('.who')?.textContent || '', who: r.querySelector('.who')?.title || '',
    kick: !!r.querySelector('.kick'), hint: r.querySelector('.kick-unproven')?.title || '',
  })))

  await p.evaluate(async () => { window.__k = await window.__peer.key() })
  const kpub = await p.evaluate(() => window.__k.pub)
  await p.evaluate(async () => {
    await window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key)
    await window.__peer.beat('rig-unproven', 'Unproven', window.__k.pub, null)
  })
  await p.waitForTimeout(600)
  await ensureOpen()
  await p.waitForSelector('.ed-share-peers .ed-share-peer', { timeout: 5000 })
  let r = await rows()
  const pro = r.find((x) => x.name.startsWith('Proven'))
  const unp = r.find((x) => x.name.startsWith('Unproven'))
  ok(!!pro && !!unp, 'both rows are listed')
  ok(pro?.who.startsWith('Key-verified identity'), 'control: the peer that proved its key reads "Key-verified identity"')
  ok(pro?.kick, 'control: the proven peer offers a remove control')
  const asked = []; p.on('dialog', (d) => { asked.push(d.message()); void d.dismiss() })
  await p.evaluate(() => [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((r) => r.querySelector('.kick')).querySelector('.kick').click())
  ok(asked.length === 1 && asked[0].startsWith(`Remove Proven (${kpub.slice(0, 4)}·${kpub.slice(4, 8)}·${kpub.slice(8, 12)}) from this deck?`), `the question names who the row names, and the key (${asked})`)
  ok(unp?.who.startsWith('Claimed key') && !/verified/i.test(unp.who), 'the unproven row reads "Claimed key", never "verified"')
  ok(unp && !unp.kick, 'the unproven row offers no remove control')
  ok(/Reset access/.test(unp?.hint || ''), 'the unproven row points at "Reset access…"')

  // without a mouse, at both widths
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await closePanel(); await p.setViewportSize({ width, height }); await p.waitForTimeout(400)
    await p.evaluate(async () => { await window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key); await window.__peer.beat('rig-unproven', 'Unproven', window.__k.pub, null) })
    // on a phone Share is folded into \u22EF
    await p.evaluate(() => { for (let a = document.querySelector('.ed-btn-share').closest('.ed-dropdown').parentElement; a; a = a.parentElement) if (a.classList?.contains('ed-dropdown') && !a.classList.contains('open')) a.firstElementChild.click() })
    await ensureOpen(); await p.waitForTimeout(300); await p.mouse.move(3, height - 3)
    const of = (n, c) => `.ed-share-peers .ed-share-peer[data-actor="${n}"] ${c}`
    const ctl = await p.evaluate((sel) => sel.map((q) => {
      const e = document.querySelector(q) ?? document.createElement('i'); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect()
      return { tag: e.tagName, inButton: !!e.parentElement?.closest('button'), seen: e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), name: (e.getAttribute('aria-label') ?? '').slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }
    }), [of('rig-proven', '.kick'), of('rig-unproven', '.kick-unproven')])
    ok(ctl.every((c) => c.tag === 'BUTTON' && !c.inButton && c.seen && c.name.length > 10 && Math.min(c.w, c.h) >= (width < 600 ? 44 : 24)), `${width} wide: \u2715 and "?" are buttons of their own, seen, named and large enough (${JSON.stringify(ctl)})`)
    await p.evaluate((q) => document.querySelector(q)?.focus(), of('rig-unproven', '.ed-share-go')); await p.keyboard.press('Tab')
    await p.evaluate(() => window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key)); await p.waitForTimeout(300)
    await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    const says = () => p.evaluate(() => [document.querySelector('.ed-share-says')?.textContent ?? '', document.activeElement?.className])
    let w = await says(); ok(/only claimed, so it cannot be removed here/.test(w[0]) && w[1] === 'kick-unproven', `Tab reaches "?", somebody else's beat leaves it there, and Enter says its words in the panel (${w})`)
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${width}.png` })
    await p.click(of('rig-unproven', '.kick-unproven'), { timeout: 2000 }).catch(() => {}); await p.waitForTimeout(200); w = await says(); ok(w[0] === '', 'pressed again they go')
    const q = [], dlg = (d) => q.push(d.message()); p.on('dialog', dlg)
    await p.evaluate((s) => document.querySelector(s)?.focus(), of('rig-proven', '.kick')); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    ok(q.length === 1 && /^Remove Proven \(/.test(q[0]), `\u2715 by key asks (${q})`)
    // a press on \u2715, by mouse and by finger, while somebody who stands before them arrives
    const at = () => p.evaluate(() => { const r = [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((x) => /^Proven/.test(x.querySelector('.who').textContent)).querySelector('.kick').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    const come = async (k) => { await p.evaluate((k) => window.__peer.beat(`rig-a${k}`, `A${k}`, window.__k.pub, window.__k.key), k); await p.waitForTimeout(200) }
    await ensureOpen(); q.length = 0; let c = await at(); await p.mouse.move(c.x, c.y); await p.mouse.down(); await come(`m${width}`); await p.mouse.up(); await p.waitForTimeout(600)
    ok(q.length === 1 && /^Remove Proven \(/.test(q[0]), `a mouse on \u2715 while somebody arrives reaches the one it was put on (${q})`)
    await ensureOpen(); await p.waitForTimeout(200); q.length = 0; c = await at(); const cdp = await ctx.newCDPSession(p)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] }); await come(`f${width}`); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(800)
    ok(q.length === 1 && /^Remove Proven \(/.test(q[0]), `and so does a finger (${q})`)
    ok((await rows()).some((x) => x.name === `Af${width}`), 'who came meanwhile is listed after')
    p.off('dialog', dlg); await p.evaluate(() => { const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`); for (const x of document.querySelectorAll('.ed-share-peers [data-actor^="rig-a"]')) ch.postMessage({ pv: window.__pv, t: 'bye', a: x.dataset.actor }) }); await p.waitForTimeout(200)
  }
  await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(300)

  // "Your name" while somebody beats: real keys, at both widths
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await closePanel(); await p.setViewportSize({ width, height }); await p.waitForTimeout(400)
    await p.evaluate(() => { localStorage.removeItem('bento-author') })
    await p.evaluate(() => { for (let a = document.querySelector('.ed-btn-share').closest('.ed-dropdown').parentElement; a; a = a.parentElement) if (a.classList?.contains('ed-dropdown') && !a.classList.contains('open')) a.firstElementChild.click() })
    await ensureOpen(); await p.waitForTimeout(200)
    const beat = async (n) => { await p.evaluate((n) => window.__peer.beat('rig-proven', n, window.__k.pub, window.__k.key), n); await p.waitForTimeout(250) }
    const field = () => p.evaluate(() => { const i = document.querySelector('.ed-share-name input'); return { value: i.value, focus: document.activeElement === i, caret: [i.selectionStart, i.selectionEnd].join() } })
    const deck = () => p.evaluate(() => JSON.stringify(window.bento.doc.slides)), was = await deck()
    await p.click('.ed-share-name input'); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type('Ama'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft')
    await beat('Proven B'); await p.keyboard.type('l'); let f = await field()
    ok(f.value === 'Alma' && f.focus && f.caret === '2,2', `${width} wide: a name being typed goes on where the caret was, whoever beats (${JSON.stringify(f)})`)
    ok((await rows()).some((x) => x.name === 'Proven B'), 'and the list beneath is painted meanwhile')
    for (const k of ['Backspace', 'Delete', 'ControlOrMeta+a', 'Backspace', 't', 'r']) { await beat(`Proven ${k.length}`); await p.keyboard.press(k) }
    f = await field(); const same = await deck() === was; ok(f.value === 'tr' && same, `every key goes to the field, Backspace and letters included (${JSON.stringify(f)}, deck ${same ? 'as it was' : 'changed'})`)
    // a word an input method is at work on
    const ime = await ctx.newCDPSession(p); await p.keyboard.press('ControlOrMeta+a')
    await p.evaluate(() => { window.__ends = 0; document.querySelector('.ed-share-name input').addEventListener('compositionend', () => window.__ends++) })
    await ime.send('Input.imeSetComposition', { text: '\u306B', selectionStart: 1, selectionEnd: 1 }); await beat('Proven C')
    const ends = await p.evaluate(() => window.__ends)
    await ime.send('Input.imeSetComposition', { text: '\u306B\u307B', selectionStart: 2, selectionEnd: 2 }); await beat('Proven D')
    await ime.send('Input.insertText', { text: '\u65E5\u672C' }); f = await field()
    ok(f.value === '\u65E5\u672C' && f.focus && ends === 0, `a word an input method is at work on is finished as it was begun (${JSON.stringify(f)}, ended early ${ends})`)
    await p.keyboard.press('Tab'); ok(await p.evaluate(() => localStorage.getItem('bento-author')) === '\u65E5\u672C', 'and the name is kept once the field is left')
    await beat('Proven'); await closePanel()
  }
  await p.evaluate(() => localStorage.removeItem('bento-author')); await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(300)

  // a typed name that ends in a tick of its own, in every place that says who somebody is
  await closePanel()
  await p.evaluate(() => {
    window.__toasts = []; new MutationObserver(() => { for (const x of document.querySelectorAll('.ed-toast')) if (!window.__toasts.includes(x.textContent)) window.__toasts.push(x.textContent) }).observe(document.body, { childList: true })
    const s = window.bento.doc.slides[0], ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`), el = s.elements[0].id
    window.__raw = (f) => ch.postMessage({ pv: window.__pv, a: 'rig-a-tick', ...f })
    window.__tick = () => window.__raw({ t: 'p', p: { name: '\u2713 Cy \u2713', color: '#8FA3BF', slide: s.id, sel: [el], editing: el, role: 'editor' } })
    window.__tick()
  })
  await p.waitForTimeout(900)
  const said = await p.evaluate(() => ({ tags: [...document.querySelectorAll('.ed-remote-tag')].map((x) => x.textContent), chips: [...document.querySelectorAll('.ed-avatar')].map((x) => `${x.textContent}:${x.title}`) }))
  ok(said.tags.includes('\u270F\uFE0F Cy') && said.chips.some((x) => /^C:Cy( |$)/.test(x)) && !/\u2713/.test(JSON.stringify(said)), `a typed name draws no tick at the selection, nor on the avatar and its tooltip (${JSON.stringify(said)})`)
  await ensureOpen(); r = await rows()
  ok(r.some((x) => x.name === 'Cy \u270F\uFE0F'), `nor in the People list (${r.map((x) => x.name)})`)
  await closePanel()
  // ("left" is said by the same line, after a long grace: see test-slides-presence-toasts.ts)
  const toasts = await p.evaluate(() => window.__toasts)
  ok(toasts.includes('Cy joined') && !/\u2713/.test(toasts.join()), `nor where it says who joined (${toasts.join(' | ')})`)

  // removed, then "Reset access", and let in again: with the deck still open (over the relay: test-keyproof-room.ts)
  {
    const room = () => p.evaluate(() => window.bento.doc.collab.room), label = async (n) => (await rows()).find((x) => x.name === n)?.who.split(' \u00B7 ')[0]
    const both = async () => { await p.evaluate(async () => { await window.__peer.beat('rig-again', 'Again', window.__k2.pub, window.__k2.key); await window.__peer.beat('rig-stays', 'Stays', window.__k.pub, window.__k.key) }); await p.waitForTimeout(400); await ensureOpen() }
    await p.evaluate(async () => { window.__k2 = await window.__peer.key() }); await both()
    const first = await label('Again')
    p.removeAllListeners('dialog'); p.on('dialog', (d) => void d.accept())
    await p.evaluate(() => [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((r) => r.querySelector('.who').textContent === 'Again').querySelector('.kick').click())
    await p.waitForTimeout(500); await both()
    ok(first === 'Key-verified identity' && await label('Again') === 'Claimed key' && await label('Stays') === 'Key-verified identity', `a device that was removed reads "Claimed key", the other as before (${first}, ${await label('Again')}, ${await label('Stays')})`)
    const was = await room()
    await ensureOpen(); await p.getByRole('button', { name: /^Reset access/ }).click(); await p.waitForFunction((r) => window.bento.doc.collab.room !== r, was, { timeout: 5000 }); await p.waitForTimeout(300)
    await both()
    ok(await label('Again') === 'Key-verified identity', `after "Reset access" the same device, let in again, reads "Key-verified identity" (${await label('Again')})`)
  }

  // legacy room: no v:2 -> no key wording, no per-key remove
  await closePanel()
  await p.evaluate(() => { window.bento.doc.collab.v = undefined })
  await p.evaluate(async () => { await window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key) })
  await p.waitForTimeout(400)
  await ensureOpen()
  r = await rows()
  ok(r.length > 0 && r.every((x) => !x.kick && !x.hint && !/key/i.test(x.who)), 'legacy room: no identity wording and no per-key remove')
  ok(errors.length === 0, `no page errors ${errors.join('|')}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
