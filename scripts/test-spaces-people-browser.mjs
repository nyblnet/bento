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
//   2. with a host that has an identity agent (a test one): the check mark and
//      its tags on a peer's row and on one's own, by the kernel's shared module
//      (every state of it is in test-slides-people-tiers-browser.mjs); a peer
//      who proves no identity is never asked about; a role nobody proved says
//      so; whoami is asked once, and only while the space is live; the host
//      refuses: "not verified", and no address.
//   3. the address that stands in for a name nobody typed: shown in the field,
//      the page tree and the list, and never written: not offered among the
//      people of the @ list (nor for a person property, which reads the same
//      list), not the author of a comment, which still asks, not who put a page
//      in the Trash, not in the file, the copies or what the browser keeps.
//   4. without an agent: no mark, and nobody is asked.
//   5. at 1440 and at 390 wide: ✕, "?" and "!" are there without a mouse, each a
//      button that Tab reaches and that has a name; "?" and "!" pressed say their
//      words in the panel; a typed name is cleaned wherever it is shown (joined,
//      left, the page tree, "is presenting", following); a tag stays whole; the
//      bar's message covers no button.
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
  ch.onmessage = (e) => { if (e.data?.pv !== undefined) window.__pv = e.data.pv; if (e.data?.t === 'p') window.__sent = { proof: !!e.data.ik, name: e.data.p.name, unnamed: e.data.p.unnamed === true } }
  window.__peer = {
    async key() {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
      return { key: kp.privateKey, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) }
    },
    async idKey() {
      const k = await this.key(), proof = { device: { devicePub: k.pub, rig: true }, chain: [] }
      return { ...k, proof, idh: b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(proof))))) }
    },
    async beat(actor, name, pub, signWith, { id, role = 'editor', unnamed } = {}) {
      const f = { pv: window.__pv, t: 'p', a: actor, p: { name, color: '#8FA3BF', slide: window.bento.doc.pages[0].id, sel: [], ...(pub ? { pub } : {}), role, ...(unnamed ? { unnamed: true } : {}) } }
      if (id) {
        const t = Date.now(), n = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`idpres.v1.${roomId()}.${actor}.${id.pub}.${id.idh}.${t}`))).slice(0, 16)
        Object.assign(f, { idk: id.pub, idh: id.idh, idp: id.proof, ik: { t, g: b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, id.key, new TextEncoder().encode(`prove.${b64u(n)}.${roomId()}`)))) } })
      }
      if (signWith) {
        const t = Date.now()
        const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signWith, new TextEncoder().encode(`pres.v1.${roomId()}.${actor}.${pub}.${t}`)))
        f.kp = { t, g: b64u(sig) }
      }
      ch.postMessage(f)
    },
  }
}
const people = (p) => p.evaluate(() => [...document.querySelectorAll('.sp-plist .sp-prow')].map((r) => ({
  name: r.querySelector('.sp-pname')?.textContent ?? '', title: r.querySelector('.sp-pitem').title, kick: !!r.querySelector('.sp-pkick'), hint: r.querySelector('.sp-pclaimed')?.title ?? '',
})))
/** A host's agent, as the host must define it. It answers by the key asked about (`__answers`) and signs with its own. */
const AGENT_INIT = () => {
  const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  Object.assign(window, { __answers: {}, __calls: [], __whoami: 0, __refuse: null })
  const own = crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']).then(async (kp) => ({ key: kp.privateKey, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) }))
  window.__answer = (email, extra = {}) => ({ name: email, email, vouchedBy: 'id.bento.page', accountPub: 'g', firstSeen: 1, changed: false, fields: 'g1', accountSince: 1, tier: 'passkey', ...extra })
  Object.defineProperty(globalThis, '__bentoIdentity', { writable: false, configurable: false, value: Object.freeze({
    contract: 1,
    whoami: async () => { window.__whoami++; await window.__gate; const k = await own; window.__answers[k.pub] = window.__answer('me@example.com'); return { name: 'me@example.com', email: 'me@example.com', vouchedBy: 'id.bento.page', accountPub: 'g:' + 'A'.repeat(43), devicePub: k.pub, proof: { device: { devicePub: k.pub, rig: true }, chain: [] } } },
    sign: async (_p, payload) => {
      await new Promise((d) => setTimeout(d, 30))
      if (window.__refuse) return { ok: false, reason: window.__refuse }
      const k = await own
      return { ok: true, pub: k.pub, sig: b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.key, new TextEncoder().encode(payload)))) }
    },
    resolve: async (q) => { window.__calls.push(q.pub); return q.proof?.device?.devicePub === q.pub ? window.__answers[q.pub] ?? null : null },
  }) })
}
const row = (p, sel) => p.evaluate((sel) => { const r = document.querySelector(sel), v = r?.querySelector('.vouch'); return r && { name: (r.querySelector('.vouch-name') ?? r.querySelector('.sp-pname')).textContent, mark: v?.textContent ?? null, state: v?.dataset.vouch ?? null, tags: [...r.querySelectorAll('.vouch-tag')].map((x) => x.textContent).join(), where: r.querySelector('.sp-ppage')?.textContent ?? '' } }, sel)
const until = async (f, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await f(); if (v) return v; await new Promise((d) => setTimeout(d, 100)) } return v }

/** An open, shared space; the People panel opens and closes by its button. */
async function open({ touch = false, agent = false, gate = false, viewport = { width: 1440, height: 900 }, live = true } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, locale: 'en-US' })
  if (gate) await ctx.addInitScript(() => { window.__gate = new Promise((r) => { window.__open = r }) })
  if (agent) await ctx.addInitScript(AGENT_INIT)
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
  const goLive = async () => {
  await ensureOpen()
  await p.getByRole('button', { name: 'Go live', exact: true }).click()
  await p.waitForFunction(() => window.bento.doc.collab?.v === 2 && window.__pv !== undefined, null, { timeout: 10000 })
  await closePanel()
  }
  if (live) await goLive()
  return { ctx, p, errors, ensureOpen, closePanel, goLive }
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
    await p.evaluate(() => { document.querySelector('[data-actor="rig-claimed"] .sp-pitem').focus(); return window.__peer.beat('rig-claimed', 'Claimed', window.__k.pub, window.__k.key) })
    await p.waitForTimeout(500); r = await people(p)
    ok(/^Key-verified/.test(r.find((x) => x.name === 'Claimed')?.title) && await p.evaluate(() => document.activeElement?.closest('.sp-prow')?.dataset.actor) === 'rig-claimed', 'the open panel follows once the key is proven, and the row in hand keeps the focus')
    await p.evaluate(() => window.__peer.beat('rig-claimed', 'Claimed', window.__k.pub, null))
    await p.waitForTimeout(500); r = await people(p)
    ok(/^Claimed key/.test(r.find((x) => x.name === 'Claimed')?.title) && !r.find((x) => x.name === 'Claimed').kick, 'and a beat without a proof takes it back')
    // ✕: the question names the row's name and the key, and it is that key that goes
    const asked = []; p.on('dialog', (d) => { asked.push(d.message()); void d.dismiss() })
    await p.evaluate(() => { const k = document.querySelector('[data-actor="rig-proven"] .sp-pkick'); window.__fp = k.closest('.sp-prow').querySelector('.sp-pitem').title.split(' · ')[1]; k.click() })
    ok(asked.length === 1 && asked[0].includes(`Remove Proven (${await p.evaluate(() => window.__fp)}) from this space?`), `\u2715 asks with the name and the key of the row (${asked})`)
    // a list longer than its box, and somebody beats
    await p.evaluate(async () => { for (let i = 0; i < 20; i++) await window.__peer.beat(`rig-n${String(i).padStart(2, '0')}`, `N${i}`, null, null) }); await p.waitForTimeout(600)
    const top = (v) => p.evaluate((v) => { const l = document.querySelector('.sp-plist'); if (v !== undefined) l.scrollTop = v; return Math.round(l.scrollTop) }, v)
    const at = await top(150); await p.evaluate(() => { window.__row = document.querySelector('[data-actor="rig-n01"]'); return window.__peer.beat('rig-n03', 'N3', null, null) }); await p.waitForTimeout(300)
    ok(at > 100 && await top() === at && await p.evaluate(() => window.__row.isConnected), `a beat that changes nothing paints nothing: the list stays where it was (${at} -> ${await top()})`)
    await p.evaluate(() => { document.querySelector('[data-actor="rig-n00"] .sp-pitem').focus({ preventScroll: true }); return window.__peer.beat('rig-n03', 'N three', null, null) }); await p.waitForTimeout(300)
    ok(await top() === at && await p.evaluate(() => !window.__row.isConnected && document.activeElement?.closest('.sp-prow')?.dataset.actor === 'rig-n00' && /N three/.test(document.querySelector('.sp-plist').textContent)), `one that changes a name paints it, and neither list nor focus moves (${await top()})`)
    ok(/^● Live|Connecting/.test(await p.evaluate(() => document.querySelector('.sp-pstatus').textContent)), 'and the line beneath says what holds now')
    // the hand is on a row while somebody's name changes
    const b = await p.evaluate(() => { const l = document.querySelector('.sp-plist').getBoundingClientRect(), r = [...document.querySelectorAll('.sp-prow .sp-pitem')].map((x) => x.getBoundingClientRect()).find((x) => x.top > l.top + 30); return [r.left + 60, r.top + r.height / 2] })
    await p.mouse.move(...b); await p.mouse.down(); await p.evaluate(() => window.__peer.beat('rig-n03', 'N 3', null, null)); await p.waitForTimeout(300)
    const during = await p.evaluate(() => /N three/.test(document.querySelector('.sp-plist').textContent)); await p.mouse.up(); await p.waitForTimeout(200)
    ok(during && !(await p.evaluate(() => !!document.querySelector('.sp-people'))), 'a press on a person while that happens still goes to them')
    await ensureOpen()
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

  console.log('\n2. who vouches for a person')
  {
    const { ctx, p, errors, ensureOpen, closePanel, goLive } = await open({ agent: true, live: false })
    await ensureOpen(); await p.waitForTimeout(300)
    ok(await p.evaluate(() => window.__whoami + window.__calls.length) === 0, 'a space that is not live: nobody is asked who this is')
    await closePanel(); await goLive(); await ensureOpen()
    let me = await until(async () => { const r = await row(p, '.sp-pme'); return r?.state === 'verified' && r })
    ok(me && me.name === 'me@example.com (you)' && me.mark === '\u2713 via id.bento.page' && me.tags === '(passkey sign-in)' && /^Owner · .{4}·.{4}·.{4}$/.test(me.where), `one's own row: the address, the \u2713 and its tag, role and key beneath (${JSON.stringify(me)})`)
    await p.evaluate(async () => {
      window.__a = await window.__peer.idKey(); window.__b = await window.__peer.idKey(); window.__m = await window.__peer.key()
      window.__answers[window.__a.pub] = window.__answer('ann@example.com', { unconfirmedSince: Date.now() - 9e9 }); window.__answers[window.__b.pub] = window.__answer('ben@example.com', { revoked: 'incident' })
      window.__beat = async () => { await window.__peer.beat('rig-ann', 'Ann', window.__m.pub, null, { id: window.__a }); await window.__peer.beat('rig-ben', 'Ben', window.__m.pub, window.__m.key, { id: window.__b }); await window.__peer.beat('rig-cy', 'Cy \u2713', null, null) }
      await window.__beat()
    })
    const ann = await until(async () => { const r = await row(p, '[data-actor="rig-ann"]'); return r?.state === 'verified' && r }), ben = await row(p, '[data-actor="rig-ben"]'), cy = await row(p, '[data-actor="rig-cy"]')
    ok(ann && ann.name === 'ann@example.com' && /^unconfirmed since /.test(ann.tags) && /\(passkey sign-in\)/.test(ann.tags), `a peer's row, in a panel that stood open: the address, the \u2713 and its tags (${JSON.stringify(ann)})`)
    ok(/^Editor \(unconfirmed\)/.test(ann?.where) && /^Editor ·/.test(ben?.where), `beside a \u2713 a role nobody proved says so, a proven one does not (${ann?.where} | ${ben?.where})`)
    const flag = await p.evaluate(() => { const r = document.querySelector('[data-actor="rig-ben"]'), f = r.querySelector('.vouch-flag'); return f && [f.title, f.nextElementSibling?.className] })
    ok(ben?.state === 'revoked' && ben.name === 'Ben' && /in this space may not have been them/.test(flag?.[0]) && /kick/.test(flag?.[1]), `revoked after an incident: no \u2713, the typed name, and a flag for the owner beside \u2715 (${JSON.stringify(ben)}, ${flag})`)
    ok(cy?.state === 'unproven' && cy.name === 'Cy' && await p.evaluate(() => { const known = new Set([window.__a.pub, window.__b.pub]); return window.__calls.filter((x) => !known.has(x)).every((x, _, l) => x === l[0]) }), `who proves no identity reads "not verified", draws no \u2713 of their own, and is not asked about (${JSON.stringify(cy)})`)
    ok(await p.evaluate(() => window.__whoami) === 1, 'whoami was asked once')
    const cut = () => p.evaluate(() => { const pop = document.querySelector('.sp-people').getBoundingClientRect(); return [...document.querySelectorAll('.sp-people :is(.vouch, .vouch-tag, .vouch-name, .sp-pme .sp-ppage)')].map((e) => [e.className, e.getBoundingClientRect(), e.scrollWidth <= e.clientWidth + 1 || e.className === 'vouch-name']).filter(([, r, whole]) => !whole || !(r.width > 0 && r.left >= pop.left && r.right <= pop.right)).map(([c]) => c) })
    let box = await cut()
    ok(box.length === 0, `every mark, tag and the key stand whole inside the panel (${box})`)
    await closePanel(); await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300)
    await p.evaluate(() => { const b = document.querySelector('.sp-live'); b.click() }); await p.waitForTimeout(400); await p.evaluate(() => window.__beat()); await p.waitForTimeout(400)
    box = await cut()
    ok(box.length === 0 && (await row(p, '[data-actor="rig-ann"]'))?.state === 'verified', `and on a phone, 390 wide (${box})`)
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '-390.png' })
    await p.evaluate(() => { window.__refuse = 'declined'; const d = Date.now; Date.now = () => d() + 40_000 })
    me = await until(async () => { const r = await row(p, '.sp-pme'); return r?.state === 'unproven' && r.name.startsWith('Guest') && r }, 12000)
    ok(me?.name === 'Guest (you)' && me.mark === 'not verified' && await p.evaluate(() => !window.__sent.proof && window.__sent.name === 'Guest'), `the host signs no more: "not verified", no address, in the open panel and in what is sent (${JSON.stringify(me)})`)
    ok(errors.length === 0, `no page errors ${errors.join('|')}`)
    await ctx.close()
  }

  console.log('\n3. the address stands in for a name that was not typed')
  {
    const { ctx, p, errors, ensureOpen, closePanel } = await open({ agent: true })
    const ME = 'me@example.com'
    await until(() => p.evaluate((m) => window.__sent?.name === m, ME))
    await p.evaluate(async () => { window.__beat = () => Promise.all([window.__peer.beat('rig-typed', 'Tina Typed', null, null), window.__peer.beat('rig-address', 'somebody@example.com', null, null, { unnamed: true })]); await window.__beat(); window.__i = setInterval(window.__beat, 400) })
    await ensureOpen(); await p.waitForTimeout(500)
    const f = await p.evaluate(() => { const i = document.querySelector('.sp-share-name input'); return [i.value, i.placeholder, localStorage.getItem('bento-author')] })
    ok(JSON.stringify(f) === JSON.stringify(['', ME, null]) && await p.evaluate(() => window.__sent.unnamed), `"Your name" is empty and says by what name the others see this person (${f})`)
    ok(await p.evaluate(() => [...document.querySelectorAll('.sp-presence .sp-dot')].some((d) => d.title === 'somebody@example.com')), 'the page tree shows who is there, by the address too')
    await closePanel()
    // the @ list, in a line of its own
    await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.pages = [{ id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'x' }] }, { id: 'two', title: 'Two', blocks: [{ id: 't1', type: 'p', html: 'y' }] }]; window.bento.loadDoc(JSON.stringify(d)); location.hash = '#p/home' })
    await p.locator('.sp-main [data-edit="h1"]').click(); await p.keyboard.press('End'); await p.keyboard.type(' @'); await p.waitForTimeout(500)
    const all = await p.evaluate(() => document.body.innerText)
    const pick = await p.evaluate(() => [...document.querySelectorAll('.bkm-item, [role=option], .sp-at-item')].map((x) => x.textContent))
    ok(pick.some((x) => x.includes('Tina Typed')) && !pick.some((x) => /@example\.com/.test(x)), `the @ list offers who typed a name, and no address (${pick.join(' | ').slice(0, 200)}${pick.length ? '' : all.slice(0, 200)})`)
    await p.keyboard.type('some'); await p.waitForTimeout(300)
    ok(!(await p.evaluate(() => [...document.querySelectorAll('.bkm-item, [role=option], .sp-at-item')].map((x) => x.textContent).join())).includes('somebody@'), 'nor when its beginning is typed')
    await p.keyboard.press('Escape')
    // the Trash notes who, and a comment asks
    await p.evaluate(() => window.bento.trashPage('two')); await p.waitForTimeout(200)
    const asks = []; p.on('dialog', (d) => { if (d.type() !== 'prompt') return void d.accept(); asks.push([d.message(), d.defaultValue()]); void d.accept(/Your name/.test(d.message()) ? 'Alma' : 'hello') })
    await p.locator('.sp-main [data-block-id="h1"]').hover(); await p.locator('.sp-main [data-block-id="h1"] > .sp-gutter button[aria-label="Block options"]').click()
    await p.getByRole('menuitem', { name: /^Comment/ }).first().click(); await p.waitForTimeout(500)
    const made = await p.evaluate(() => window.bento.doc.pages.flatMap((x) => [...(x.comments ?? []), ...x.blocks.flatMap((b) => b.comments ?? [])]).map((c) => c.author))
    ok(/Your name/.test(asks[0]?.[0]) && asks[0][1] === '', `a first comment asks for the name and suggests no address (${JSON.stringify(asks)}; authors ${made})`)
    const texts = await p.evaluate(async () => { clearInterval(window.__i); const out = [JSON.stringify(window.bento.doc), await window.bento.serialize(), JSON.stringify(localStorage)]; for (const { name } of await indexedDB.databases()) { const db = await new Promise((ok) => { const q = indexedDB.open(name); q.onsuccess = () => ok(q.result) }); for (const st of db.objectStoreNames) out.push(await new Promise((ok) => { const q = db.transaction(st).objectStore(st).getAll(); q.onsuccess = () => ok(JSON.stringify(q.result)); q.onerror = () => ok('') })); db.close() } return out })
    ok(texts.length >= 3 && texts[1].length > 1000 && !texts.some((x) => x.includes('@example.com')), `the document, a saved file and what the browser keeps hold no address, a page in the Trash included (${texts.length} places)`)
    ok(errors.length === 0, `no page errors ${errors.join('|')}`)
    await ctx.close()
  }

  console.log('\n   the panel stood open while the host asked')
  {
    const { ctx, p, ensureOpen } = await open({ agent: true, gate: true })
    await ensureOpen(); const ph = () => p.evaluate(() => document.querySelector('.sp-share-name input').placeholder), was = await ph()
    await p.evaluate(() => window.__open())
    ok(was === 'Guest' && await until(async () => (await ph()) === 'me@example.com'), `"Your name" says "${was}", and once the person agreed the address, in the same panel (${await ph()})`)
    // somebody who typed no name and proves no address
    await p.evaluate(() => window.__peer.beat('rig-bare', 'bare@example.com', null, null, { unnamed: true })); await p.waitForTimeout(400)
    const tip = await p.evaluate(() => document.querySelector('[data-actor="rig-bare"] .vouch')?.title)
    ok(tip === 'Nothing here confirms this address. It is only what their copy says.', `an address nobody confirmed does not say it was typed (${tip})`)
    await p.getByRole('button', { name: 'Stop sharing', exact: true }).click()
    ok(await until(() => p.evaluate(() => window.__sent.name === 'Guest' && !window.__sent.proof)), 'sharing stopped: no proof and no address goes out any more')
    await ctx.close()
  }

  console.log('\n   an embedded view')
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'en-US' }); let sockets = 0
    await ctx.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() }); await ctx.addInitScript(AGENT_INIT)
    await ctx.addInitScript(() => { const m = /relay=([^&]+)/.exec(location.search); if (m) Object.defineProperty(globalThis, '__bentoHostNet', { writable: false, configurable: false, value: Object.freeze({ v: 1, relay: decodeURIComponent(m[1]) }) }) })
    const live = await ctx.newPage(); await ctx.route('https://rig.example/**', (r) => r.fulfill({ contentType: 'text/html', body: r.request().url().includes('/host') ? `<!doctype html><iframe sandbox="allow-scripts allow-modals" src="/space.html${new URL(r.request().url()).search}" style="width:1150px;height:760px"></iframe>` : html }))
    let html = readFileSync(shell, 'utf8')
    await live.goto('https://rig.example/space.html'); await live.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-live'))
    await live.click('.sp-live'); await live.getByRole('button', { name: 'Go live', exact: true }).click(); await until(() => live.evaluate(() => window.bento.doc.collab?.on !== false && !!window.bento.doc.collab?.room))
    html = await live.evaluate(() => window.bento.serialize()); await live.close()
    const room = JSON.parse(/<script[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]).collab.room
    for (const [what, relay, joins] of [['no relay', null, false], ['another relay than its own', 'wss://other.example', false], ['its relay', new URL(room).origin, true]]) {
      const p = await ctx.newPage(), n0 = sockets
      await p.goto('https://rig.example/host' + (relay ? `?relay=${encodeURIComponent(relay)}` : ''))
      const f = await until(async () => { const f = p.frames()[1]; return f && await f.evaluate(() => !!window.bento?.doc && !!document.querySelector('.sp-live')).catch(() => false) && f }, 15000)
      await p.waitForTimeout(900); await f.evaluate(() => document.querySelector('.sp-live').click()); await p.waitForTimeout(300)
      const s = await f.evaluate(() => ({ text: document.querySelector('.sp-people').innerText, whoami: window.__whoami, online: window.bento.sync.online() }))
      if (joins) ok(sockets > n0 && s.whoami === 1 && /Invite to edit/.test(s.text), `control: ${what}: it goes there, and the host is asked once (${sockets - n0} sockets, ${s.online})`)
      else ok(sockets === n0 && s.whoami === 0 && s.online === 'off' && /This view can\u2019t connect to anyone/.test(s.text) && !/Go live|Invite to edit|Connecting|View-only/.test(s.text) && /reading copy/.test(s.text), `${what}: no connection, nobody is asked who this is, and the panel says so and offers no more than it can do (${JSON.stringify(s)})`)
      await p.close()
    }
    await ctx.close()
  }

  console.log('\n4. without an agent')
  {
    const { ctx, p, errors, ensureOpen } = await open()
    await p.evaluate(async () => { window.__a = await window.__peer.idKey(); await window.__peer.beat('rig-ann', 'Ann', null, null, { id: window.__a }) })
    await ensureOpen(); await p.waitForTimeout(500)
    ok(await p.evaluate(() => document.querySelectorAll('.vouch, .vouched').length) === 0 && (await row(p, '[data-actor="rig-ann"]'))?.where.startsWith('Editor') && (await row(p, '.sp-pme'))?.name === 'Guest (you)', 'the list is as ever: no mark, no address')
    ok(errors.length === 0, `no page errors ${errors.join('|')}`)
    await ctx.close()
  }

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    console.log(`\n5. without a mouse, ${width} wide`)
    const phone = width < 600
    const { ctx, p, errors, ensureOpen, closePanel } = await open({ agent: true, touch: phone, viewport: { width, height } })
    await p.evaluate(() => {
      window.__said = []; const st = document.querySelector('.sp-status'); new MutationObserver(() => { if (st.textContent) window.__said.push(st.textContent) }).observe(st, { childList: true, characterData: true, subtree: true })
    })
    await p.evaluate(async () => {
      window.__a = await window.__peer.idKey(); window.__b = await window.__peer.idKey(); window.__m = await window.__peer.key()
      window.__answers[window.__a.pub] = window.__answer('ann@example.com', { unconfirmedSince: new Date(2026, 8, 19).getTime() }); window.__answers[window.__b.pub] = window.__answer('ben@example.com', { revoked: 'incident' })
      await window.__peer.beat('rig-ann', 'Ann', window.__m.pub, null, { id: window.__a }); await window.__peer.beat('rig-ben', 'Ben', window.__m.pub, window.__m.key, { id: window.__b })
    })
    await p.waitForTimeout(500)
    await p.evaluate(() => window.__peer.beat('rig-cy', 'Cy \u2713', null, null))
    await until(() => p.evaluate(() => window.__said.some((x) => /Cy/.test(x))))
    // (at 390 it lies between the icons and the bar's edge: over no icon, and nowhere on Save, which is a filled box)
    const over = () => p.evaluate(() => {
      const st = document.querySelector('.sp-status'), a = st.getBoundingClientRect(), hit = (e) => { const r = e.getBoundingClientRect(); return r.width && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top }
      const save = [...document.querySelectorAll('.sp-bar button')].find((b) => /^Save/.test(b.title))
      return { text: st.textContent, save: save ? !!hit(save) : 'none', icons: [...document.querySelectorAll('.sp-bar button svg')].filter(hit).length }
    })
    let o = await over(); ok(/joined/.test(o.text) && o.save === false && o.icons === 0, `the bar's message is not on Save, nor on an icon (${JSON.stringify(o)})`)
    await p.evaluate(() => window.__peer.beat('rig-long', 'Somebody With A Rather Long Name Indeed', null, null)); await until(() => p.evaluate(() => /Somebody/.test(document.querySelector('.sp-status').textContent)))
    o = await over(); ok(/Somebody/.test(o.text) && o.save === false && o.icons === 0, `nor is one with a long name (${JSON.stringify(o)})`)
    ok(await p.evaluate(() => window.__said.includes('Cy joined')), `"joined" says the name without a tick of its own (${await p.evaluate(() => window.__said.join(' | '))})`)
    const dots = await p.evaluate(() => [...document.querySelectorAll('.sp-presence .sp-dot')].map((d) => d.title).filter(Boolean))
    ok(dots.includes('Cy') && !dots.some((x) => /\u2713/.test(x)), `nor does the page tree (${dots})`)

    await ensureOpen(); await until(async () => (await row(p, '[data-actor="rig-ben"]'))?.state === 'revoked' && (await row(p, '[data-actor="rig-ann"]'))?.state === 'verified')
    await p.mouse.move(5, height - 5); await p.waitForTimeout(450)
    const ctl = await p.evaluate(() => ['rig-ben .sp-pkick', 'rig-ben .vouch-flag', 'rig-ann .sp-pclaimed'].map((s) => {
      const [a, c] = s.split(' '), e = document.querySelector(`[data-actor="${a}"] ${c}`), r = e.getBoundingClientRect(); let o = 1
      for (let x = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity)
      return { c, tag: e.tagName, inButton: !!e.parentElement.closest('button'), seen: o > 0.9 && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), name: e.getAttribute('aria-label') ?? '', w: Math.round(r.width), h: Math.round(r.height) }
    }))
    ok(ctl.every((c) => c.tag === 'BUTTON' && !c.inButton && c.seen && c.name.length > 10), `\u2715, "!" and "?" are seen with no mouse near, each a button with a name (${JSON.stringify(ctl)})`)
    ok(ctl.every((c) => phone ? c.w >= 44 && c.h >= 44 : c.w >= 24 && c.h >= 24), `and large enough for ${phone ? 'a finger' : 'a pointer'}`)
    await p.evaluate(() => document.querySelector('[data-actor="rig-ann"] .sp-pitem')?.focus()); const tabbed = []
    for (let i = 0; i < 5; i++) { tabbed.push(await p.evaluate(() => `${document.activeElement?.closest('[data-actor]')?.dataset.actor}:${document.activeElement?.className}`)); await p.keyboard.press('Tab') }
    ok(tabbed.join() === 'rig-ann:sp-pitem,rig-ann:sp-pclaimed,rig-ben:sp-pitem,rig-ben:vouch-flag,rig-ben:sp-pkick kick', `Tab goes through them in the order they stand (${tabbed})`)
    const says = () => p.evaluate(() => document.querySelector('.sp-psays')?.textContent ?? ''), whole = () => p.evaluate(() => { const e = document.querySelector('.sp-psays'), r = e?.getBoundingClientRect(); return !!e && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && e.scrollWidth <= e.clientWidth + 1 })
    await p.click('[data-actor="rig-ann"] .sp-pclaimed').catch(() => {}); await p.waitForTimeout(150)
    ok(/only claimed, so it cannot be removed here/.test(await says()) && await whole(), `"?" pressed says its words in the panel (${await says()})`)
    await p.evaluate(() => window.__peer.beat('rig-cy', 'Cyd \u2713', null, null)); await p.waitForTimeout(300)
    ok(/only claimed/.test(await says()) && /Cyd/.test((await row(p, '[data-actor="rig-cy"]')).name), 'and they stay while the list is painted anew')
    await p.keyboard.press('Enter'); await p.waitForTimeout(150)
    ok(await says() === '', 'pressed again, by key, they go')
    await p.click('[data-actor="rig-ben"] .vouch-flag'); await p.waitForTimeout(150)
    ok(/revoked after a security incident.*remove this device with \u2715/.test(await says()) && await whole(), `"!" pressed says what happened (${(await says()).slice(0, 60)}\u2026)`)
    const asked = [], dlg = (d) => { asked.push(d.message()); void d.dismiss() }; p.on('dialog', dlg)
    await p.focus('[data-actor="rig-ben"] .sp-pkick'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); p.off('dialog', dlg)
    ok(asked.length === 1 && /^Remove Ben \(.+\) from this space\?/.test(asked[0]), `\u2715 by key asks, and does not go to the person (${asked})`)
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-5-${width}.png` })
    if (phone) {
      // a finger on ✕ while somebody who stands before them arrives: the click comes after the finger has left
      await p.locator('[data-actor="rig-ben"] .sp-pkick').scrollIntoViewIfNeeded()
      const c = await ctx.newCDPSession(p), at = await p.evaluate(() => { const r = document.querySelector('[data-actor="rig-ben"] .sp-pkick').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
      await p.evaluate(() => { window.__went = []; window.confirm = (m) => { window.__went.push(m); return false } })
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
      await p.evaluate(() => Promise.all([0, 1, 2].map((i) => window.__peer.beat(`rig-a${i}`, `A${i}`, window.__m.pub, window.__m.key)))); await p.waitForTimeout(150)
      await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(700)
      const went = await p.evaluate(() => [window.__went, !!document.querySelector('[data-actor="rig-a0"]')])
      ok(went[0].length === 1 && /^Remove Ben /.test(went[0][0]) && went[1], `a finger on \u2715 while others arrive reaches the one it was put on, and they are listed after (${JSON.stringify(went)})`)
    }
    const tags = await p.evaluate(() => [...document.querySelectorAll('.sp-people .vouch-tag')].map((e) => [e.textContent, new Set([...(() => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects() })()].map((r) => Math.round(r.top))).size]))
    const box = await p.evaluate(() => { const r = document.querySelector('.sp-people').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.width)] })
    ok(tags.some(([x]) => /^unconfirmed since Sep 19, 2026/.test(x)) && tags.every(([, n]) => n === 1), `every tag stands on one line (${JSON.stringify(tags)})`)
    ok(box[0] >= 0 && box[1] <= width && (phone || box[2] <= 340), `and the panel inside the window (${box})`)
    await closePanel()
    // somebody gives a show
    await p.evaluate(() => { const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`); ch.postMessage({ pv: window.__pv, t: 'p', a: 'rig-cy', p: { name: 'Cy \u2713', color: '#8FA3BF', slide: window.bento.doc.pages[0].id, sel: ['\u0001present:0/1'], role: 'editor' } }) })
    const inv = await until(() => p.evaluate(() => document.querySelector('.sp-pres-invite-txt')?.textContent), 3000)
    ok(inv === 'Cy is presenting', `"is presenting" says it without a tick too (${inv})`)
    await p.click('.sp-pres-invite-go').catch(() => {})
    const fol = await until(() => p.evaluate(() => /Following [^\n]*/.exec(document.body.innerText)?.[0]), 3000)
    ok(/^Following Cy(?! ?\u2713)/.test(fol), `so does following (${fol})`)
    await p.keyboard.press('Escape'); await p.waitForTimeout(300)
    await p.evaluate(() => { const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`); ch.postMessage({ pv: window.__pv, t: 'bye', a: 'rig-cy' }) })
    ok(await until(() => p.evaluate(() => window.__said.includes('Cy left'))), 'and so does "left"')
    ok(errors.length === 0, `no page errors ${errors.join('|')}`)
    await ctx.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
