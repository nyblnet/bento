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
//   a legacy room (no v:2) shows no key wording and no per-key remove at all.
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
const shell = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kp-rig-')))
const file = join(dir, `people-${Date.now()}.bento.html`)
writeFileSync(file, readFileSync(shell))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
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

  const panelOpen = () => p.evaluate(() => !!document.querySelector('.ed-dropdown.open .ed-share-pop'))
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
