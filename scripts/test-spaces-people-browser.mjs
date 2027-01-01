#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: what the People list says of somebody, on the built shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-people-browser.mjs
//
// As the OWNER of a shared space, peers arrive on the same-machine channel (the
// network is shut):
//   1. the key a person's presence names: "Key-verified identity" and a remove
//      control only once the session has seen them prove it; before that
//      "Claimed key", and a "?" that points at "Reset access…". A panel that
//      stands open follows. A room that is not v2 says nothing of keys.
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
const shell = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url)
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sp-people-')))
const file = join(dir, `people-${Date.now()}.bento.html`)
writeFileSync(file, readFileSync(shell))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

/** The wire, in the page: peers that beat on the document's own channel. */
const PEER_INIT = () => {
  const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`)
  const roomId = () => window.bento.doc.collab.room.split('/').pop()
  ch.onmessage = (e) => { if (e.data?.pv !== undefined) window.__pv = e.data.pv }
  window.__peer = {
    async key() {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
      return { key: kp.privateKey, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) }
    },
    async beat(actor, name, pub, signWith) {
      const f = { pv: window.__pv, t: 'p', a: actor, p: { name, color: '#8FA3BF', slide: window.bento.doc.pages[0].id, sel: [], pub, role: 'editor' } }
      if (signWith) {
        const t = Date.now()
        const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signWith, new TextEncoder().encode(`pres.v1.${roomId()}.${actor}.${pub}.${t}`)))
        f.kp = { t, g: b64u(sig) }
      }
      ch.postMessage(f)
    },
  }
}
const people = (p) => p.evaluate(() => [...document.querySelectorAll('.sp-plist .sp-pitem')].map((r) => ({
  name: r.querySelector('.sp-pname')?.textContent ?? '', title: r.title, kick: !!r.querySelector('.sp-pkick'), hint: r.querySelector('.sp-pclaimed')?.title ?? '',
})))
/** An open, shared space; the People panel opens and closes by its button. */
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const p = await ctx.newPage(), errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + file)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-live'))
  await p.evaluate(PEER_INIT)
  const isOpen = () => p.evaluate(() => !!document.querySelector('.sp-people'))
  const ensureOpen = async () => { if (!(await isOpen())) await p.click('.sp-live') }
  const closePanel = async () => { if (await isOpen()) await p.keyboard.press('Escape') }
  await ensureOpen()
  await p.getByRole('button', { name: 'Go live', exact: true }).click()
  await p.waitForFunction(() => window.bento.doc.collab?.v === 2 && window.__pv !== undefined, null, { timeout: 10000 })
  await closePanel()
  return { ctx, p, errors, ensureOpen, closePanel }
}

try {
  console.log('\n1. the key a person names, and the key they proved')
  {
    const { ctx, p, errors, ensureOpen, closePanel } = await open()
    ok(await p.evaluate(() => !!window.bento.doc.collab.ownerPriv), 'control: a shared space, and this is its owner')
    await p.evaluate(async () => { window.__k = await window.__peer.key(); await window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key); await window.__peer.beat('rig-claimed', 'Claimed', window.__k.pub, null) })
    await p.waitForTimeout(600); await ensureOpen(); await p.waitForSelector('.sp-plist .sp-pitem')
    let r = await people(p)
    const pro = r.find((x) => x.name === 'Proven'), cl = r.find((x) => x.name === 'Claimed')
    ok(/^Key-verified identity · /.test(pro?.title) && pro.kick && !pro.hint, `control: who proved the key reads "Key-verified identity" and can be removed (${JSON.stringify(pro)})`)
    ok(/^Claimed key · /.test(cl?.title) && !cl.kick && /only claimed, so it cannot be removed here.*Reset access/.test(cl.hint), `who only names the same key reads "Claimed key", cannot be removed by it, and the "?" says what to use (${JSON.stringify(cl)})`)
    // the panel stands open while the proof comes, and while it goes
    await p.evaluate(() => { document.querySelector('.sp-pitem[data-actor="rig-claimed"]').focus(); return window.__peer.beat('rig-claimed', 'Claimed', window.__k.pub, window.__k.key) })
    await p.waitForTimeout(500); r = await people(p)
    ok(/^Key-verified/.test(r.find((x) => x.name === 'Claimed')?.title) && await p.evaluate(() => document.activeElement?.dataset.actor) === 'rig-claimed', 'the open panel follows once the key is proven, and the row in hand keeps the focus')
    await p.evaluate(() => window.__peer.beat('rig-claimed', 'Claimed', window.__k.pub, null))
    await p.waitForTimeout(500); r = await people(p)
    ok(/^Claimed key/.test(r.find((x) => x.name === 'Claimed')?.title) && !r.find((x) => x.name === 'Claimed').kick, 'and a beat without a proof takes it back')
    // typing a name while people come and go
    await p.click('.sp-share-name input'); await p.keyboard.type('Al'); await p.evaluate(() => window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key)); await p.waitForTimeout(300); await p.keyboard.type('ma')
    ok(await p.inputValue('.sp-share-name input') === 'Alma', 'a name being typed is not disturbed by it')
    await closePanel()
    await p.evaluate(async () => { window.bento.doc.collab.v = undefined; await window.__peer.beat('rig-proven', 'Proven', window.__k.pub, window.__k.key) })
    await p.waitForTimeout(400); await ensureOpen(); r = await people(p)
    ok(r.length > 0 && r.every((x) => !x.kick && !x.hint && !/key/i.test(x.title)), 'a room that is not v2: nothing about keys, and nobody is removed by one')
    ok(errors.length === 0, `no page errors ${errors.join('|')}`)
    await ctx.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
