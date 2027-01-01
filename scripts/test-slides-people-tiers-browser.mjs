// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The People panel's identity tiers in the packaged editor (bento/id P1, option G).
//
//   npm run build:single --prefix slides && node scripts/test-slides-people-tiers-browser.mjs
//
// The tiers are ON wherever the host exposes an identity agent; localStorage
// `bento-people-vouch` = 'off' is the viewer's kill switch. As the OWNER of a v2
// room, with a TEST identity agent defined exactly as a host must define it
// (frozen, non-writable, non-configurable global), peers arrive on the
// same-machine channel and PROVE their keys with real presence key proofs (the
// session's own keyProven decides, nothing is stubbed). The network is closed:
// http(s) aborted, every WebSocket closed through context.routeWebSocket (and
// the rig asserts it closed at least one).
//   1. 1440px, kill switch unset: a complete answer (the `fields` marker) with
//      no tier fields -> "\u2713 via id.bento.page", "(passkey sign-in)", "new
//      account"; native + old + a change -> "account changed on <date>";
//      unconfirmedSince -> "unconfirmed since <date>" beside the \u2713, next to a
//      hostile 78-character name; revoked (incident flag for the owner, none
//      for signout; "account deleted" for 'deleted'); an answer with only the six original fields (what
//      home/bridge.js relays today) and one whose vouchedBy carries a
//      qualifier -> "couldn't check", no \u2713; six fields with changed: true ->
//      "\u26A0 changed" all the same (it only takes the \u2713 away); the
//      unconfirmed tag painted in the warning colour, not the tier tags' grey;
//      a right-to-left 80-character name (Hebrew, RLO, Braille blanks, U+FDFD);
//      an unproven peer is never looked up. Peers carry a bento/id identity in
//      presence (idk/idh/ik/idp, idproof.ts) and the panel asks only through
//      session.resolvePeer: an identity named with an ik another key signed is
//      "not verified" (unproven) and never asked about; the name shown is the
//      address (email), never the answer's `name` (a device label, A5); a
//      reader (role viewer, no member key) shows its \u2713; a \u2713 with a claimed
//      member key gets the "?" and never \u2715; whoami once per open; the last
//      peer to beat keeps its \u2713 while that beat is verified (the session
//      holds the previous verdict; the panel has no grace of its own).
//   1c. our own whoami declined: a proven peer reads "couldn't check" (why
//      consent), the agent is asked about nobody.
//   1b. a peer whose later beat stops proving reads "not verified" within 300 ms;
//      a fork (a second device, the resolver now null for both) drops the
//      first device's cached \u2713 and reads "not verified". Every mark and tag is measured
//      visible (getBoundingClientRect inside each clipping ancestor, no
//      ellipsis) at 1440, 1000 and 760.
//   1d. this person's OWN row: once whoami answered an identity with a proof, it
//      shows the address and the same mark and tags a peer's row does for the
//      same answer, with "(you)"; the host is asked with our own key and proof,
//      once, and by the new key after "Confirm it's you" in
//      the same open; while the host does not sign for us (the others read "not
//      verified") so does our row, watched against the beats that go out, and it
//      follows by itself in an open panel; whoami is never asked to paint it; a host that no longer vouches reads
//      "not verified"; declined, or no proof to carry: "Guest (you)" as ever.
//      The address is in no saved file and no copy for others, nor in what the
//      browser keeps. It stands in for a name nobody typed (the field's
//      placeholder, presence), but is offered in no list a person is picked
//      from, and a first comment still asks for the name.
//   2. phone widths 390x844 and 320x568 (ed-bar-fold, Share inside ⋯): every
//      mark and tag ("unconfirmed since", "(passkey sign-in)", "new account",
//      "account changed on", "couldn't check", revoked) inside the viewport and
//      hit by elementFromPoint, beside a name of 30 U+FDFD.
//   3. kill switch 'off' with an agent: rows unchanged, 0 resolve calls, 0 reads
//      of the agent's global. The old QA value 'on' still shows the tiers.
//   4. kill switch unset, NO agent (file://, bento.page): rows unchanged and
//      their HTML identical to the kill-switch run, 0 `.vouch` nodes; the agent
//      global WAS probed (the positive control that the default-on path ran).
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
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tiers-rig-')))
const file = join(dir, `tiers-${Date.now()}.bento.html`)
writeFileSync(file, readFileSync(shell))

const DAY = 86_400_000

// counts every read of the agent's global, before any page script runs
const DESC_INIT = () => {
  window.__desc = 0
  for (const o of [Object, Reflect]) {
    const f = o.getOwnPropertyDescriptor
    o.getOwnPropertyDescriptor = function (t, k) { if (k === '__bentoIdentity') window.__desc++; return f.apply(this, arguments) }
  }
}
// the test agent answers from window.__answers, keyed by the identity pub,
// filled in once keys exist. Like the kernel's resolver it answers only for a
// proof that certifies the queried pub (createProofResolver's binding, A4).
const AGENT_INIT = () => {
  window.__answers = {}
  window.__calls = []
  window.__whoami = 0
  window.__b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  // our own key; `__mineAnswer` is what the host says of the present one, and null of any before it
  let own = null
  window.__newKey = async () => {
    const old = own // before the first wait: the caller below sets 'own' to this very promise
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    if (old) delete window.__answers[(await old).pub]
    const k = { key: kp.privateKey, pub: window.__b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) }
    if (window.__mineAnswer) window.__answers[k.pub] = window.__mineAnswer
    own = Promise.resolve(k)
    return k
  }
  window.__key = () => (own ??= window.__newKey())
  const agent = Object.freeze({
    contract: 1,
    // consent given unless the rig declines it (no proof: nothing to carry, but
    // the host now resolves peers); declined = null, as after "Not here"
    whoami: async () => {
      window.__whoami++
      const key = window.__mine ? (await window.__key()).pub : 'B'.repeat(87)
      return window.__declined ? null : { name: 'me@example.com', email: 'me@example.com', vouchedBy: 'id.bento.page', accountPub: 'g:' + 'A'.repeat(43), devicePub: key, ...(window.__mine ? { proof: { device: { devicePub: key, rig: true }, chain: [] } } : {}) }
    },
    // a key of our own (`mine`): it signs as a host's does; `__reauth`: the host wants "Confirm it's you" first
    sign: async (_purpose, payload) => {
      if (!window.__mine) return { ok: false, reason: 'unavailable' }
      await new Promise((d) => window.__hang ? 0 : setTimeout(d, 60)) // a host reads its store and crosses a port; `__hang`: it never answers
      if (window.__reauth) return { ok: false, reason: window.__reauth }
      const k = await window.__key()
      return { ok: true, pub: k.pub, sig: window.__b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.key, new TextEncoder().encode(payload)))) }
    },
    resolve: async (q) => {
      window.__calls.push(q.pub)
      if (q.proof?.device?.devicePub !== q.pub) return null
      return window.__answers[q.pub] ?? null
    },
  })
  Object.defineProperty(globalThis, '__bentoIdentity', { value: agent, writable: false, configurable: false })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
let sockets = 0
async function open({ flag, agent, declined, mine, hang, viewport = { width: 1440, height: 900 } }) {
  const ctx = await browser.newContext({ viewport, locale: 'en-US' })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(DESC_INIT)
  if (flag !== undefined) await p.addInitScript((v) => { try { localStorage.setItem('bento-people-vouch', v) } catch {} }, flag)
  if (agent) await p.addInitScript(AGENT_INIT)
  if (mine) await p.addInitScript((m) => { window.__mine = true; if (m !== 'null') window.__mineAnswer = m }, mine)
  if (hang) await p.addInitScript(() => { window.__hang = true })
  if (declined) await p.addInitScript(() => { window.__declined = true })
  await p.goto('file://' + file)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-title'))
  const info = await p.evaluate(() => ({ v: window.bento.doc.collab?.v, hasPriv: !!window.bento.doc.collab?.ownerPriv, room: window.bento.doc.collab?.room, docId: window.bento.doc.docId }))
  // listen for the editor's first frame BEFORE going live: its hello carries the
  // wire version, and a listener added after it waits for the next beat (seconds)
  await p.evaluate((docId) => {
    window.__pvch = new BroadcastChannel(`bento-sync-${docId}`)
    window.__pvch.onmessage = (e) => { if (e.data?.pv !== undefined) window.__pv = e.data.pv; if (e.data?.t === 'p' && !window.__k?.[e.data.a]) window.__sent = { proof: !!e.data.ik, at: Date.now(), name: e.data.p.name + (e.data.p.unnamed ? ' true' : '') } }
  }, info.docId)

  const panelOpen = () => p.evaluate(() => !!document.querySelector('.ed-btn-share')?.parentElement?.classList.contains('open'))
  // on a phone Share lives inside ⋯: open that first
  const toggle = () => p.evaluate(() => {
    const sb = document.querySelector('.ed-btn-share')
    const more = sb.parentElement.parentElement.closest('.ed-dropdown')
    if (more && !more.classList.contains('open')) more.querySelector(':scope > button').click()
    sb.click()
  })
  const ensureOpen = async () => { if (!(await panelOpen())) await toggle() }
  const closePanel = async () => { if (await panelOpen()) await toggle() }
  await ensureOpen()
  // a DOM click: the panel rebuilds as the session starts, and Playwright's
  // actionability wait on a button being replaced timed out (1 run in 6)
  const goLive = () => p.evaluate(() => [...document.querySelectorAll('.ed-share-pop button')].find((b) => /Go live/.test(b.getAttribute('aria-label') || b.textContent))?.click())
  await goLive()
  await p.waitForTimeout(500)
  await closePanel()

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
      // a bento/id identity: the device key and the public proof that certifies it
      async idKey() {
        const k = await this.key()
        const proof = { device: { devicePub: k.pub, rig: true }, chain: [] }
        const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(proof))))
        return { ...k, proof, idh: b64u(h) }
      },
      // idproof.ts: ik = the identity key's signature over prove.<nonce>.<room>
      async idFields(actor, id, signWith) {
        const last = (window.__idT ??= {})
        const t = Math.max(Date.now(), (last[actor] ?? 0) + 1)
        last[actor] = t
        const n = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`idpres.v1.${roomId()}.${actor}.${id.pub}.${id.idh}.${t}`))).slice(0, 16)
        const text = `prove.${b64u(n)}.${roomId()}`
        const g = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signWith, new TextEncoder().encode(text)))
        return { idk: id.pub, idh: id.idh, ik: { t, g: b64u(g) }, idp: id.proof }
      },
      async beat(actor, name, pub, signWith, id, role = 'editor') {
        const f = { pv: window.__pv, t: 'p', a: actor, p: { name, color: '#8FA3BF', slide: window.bento.doc.slides[0].id, sel: [], pub, role } }
        if (id) Object.assign(f, await this.idFields(actor, id.id, id.signWith))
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
  // the editor's first frame gives the wire version. If "Go live" was clicked
  // while the panel was still rendering, nothing is sent: click it again
  for (let i = 0; i < 15 && !(await p.evaluate(() => window.__pv !== undefined)); i++) {
    await ensureOpen()
    await goLive()
    // up to a second for the frame, as before, but no longer than it takes to come
    await p.waitForFunction(() => window.__pv !== undefined, null, { timeout: 1000 }).catch(() => {})
  }
  await closePanel()
  await p.waitForFunction(() => window.__pv !== undefined, null, { timeout: 8000 })
  const rows = () => p.evaluate(() => [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].map((r) => {
    const who = r.querySelector('.who'); const v = who.querySelector('.vouch')
    return {
      text: who.textContent, state: v?.dataset.vouch ?? null, mark: v?.textContent ?? null, tip: v?.title ?? '', color: v ? getComputedStyle(v).color : null,
      vouched: who.classList.contains('vouched'),
      where: r.querySelector('.where')?.textContent ?? '',
      tags: [...who.querySelectorAll('.vouch-tag')].map((s) => ({ tag: s.dataset.tag, text: s.textContent, tip: s.title, color: getComputedStyle(s).color })),
      flag: r.querySelector(':scope > .vouch-flag')?.title ?? null,
      flagBeforeKick: !!r.querySelector(':scope > .vouch-flag + .kick'),
    }
  }))
  return { ctx, p, errors, info, ensureOpen, closePanel, rows }
}

const HOSTILE78 = 'Ulla ' + 'Unconfirmed-'.repeat(6).slice(0, 73)
const FDFD = '\uFDFD'.repeat(30)
// right-to-left, at the 80-character name limit once cleaned: Hebrew, then an RLO, Braille blanks
// and U+FDFD (the RLO and the blanks are stripped; the rest must not push the
// mark or the tags out of sight)
const RTL80 = ('\u05E8\u05D7\u05DC ' + '\u202E\u2800\uFDFD\u05E9\u05DC\u05D5\u05DD '.repeat(20)).slice(0, 110)

/** Make the peers, set the agent's answers, open the panel. A peer is
 *  [actor, typed name, answer kind, member key proven, identity, role]:
 *  identity 'proven' (default) carries a bento/id identity with a valid ik,
 *  'none' carries none, 'forged' names an identity it cannot sign for (its ik
 *  is signed by another key); role 'viewer' (a reader copy) sends no member key. */
async function seat(s, peers) {
  await s.p.evaluate(async (peers) => {
    window.__k ??= {}
    window.__id ??= {}
    window.__peers ??= []
    for (const [actor, , , , id = 'proven'] of peers) {
      window.__k[actor] = await window.__peer.key()
      if (id !== 'none') window.__id[actor] = { id: await window.__peer.idKey(), mode: id }
      if (id === 'forged') window.__id[actor].signWith = (await window.__peer.key()).key
      else if (id !== 'none') window.__id[actor].signWith = window.__id[actor].id.key
    }
    window.__peers.push(...peers)
  }, peers)
  await s.p.evaluate(async ({ peers, DAY, HOSTILE78, FDFD, RTL80 }) => {
    const now = Date.now()
    // the shown name is the address (A5): `email`; `name` holds a label nobody may see
    const six = (addr, extra = {}) => ({ name: 'Label ' + addr.slice(0, 3), email: addr, vouchedBy: 'id.bento.page', accountPub: addr.slice(0, 1), firstSeen: 1, changed: false, ...extra })
    const g1 = (name, extra = {}) => six(name, { fields: 'g1', ...extra })
    const answer = {
      plain: g1('Alice Real'),
      native: g1('Nate Native', { tier: 'native', accountSince: now - 90 * DAY, rosterChangedAt: now - 2 * DAY }),
      incident: g1('Ivy Incident', { revoked: 'incident' }),
      signout: g1('Sam Signout', { revoked: 'signout' }),
      deleted: g1('Dee Deleted', { revoked: 'deleted' }),
      unconf: g1(HOSTILE78, { accountSince: now - 90 * DAY, unconfirmedSince: now - 40 * DAY }),
      fdfd: g1(FDFD, { unconfirmedSince: now - 40 * DAY }),
      legacy: six('Leo Legacy'),
      legchanged: six('Lena Legacy', { changed: true }),
      rtl: g1(RTL80, { accountSince: now - 90 * DAY, unconfirmedSince: now - 40 * DAY }),
      qualvia: g1('Quinn Qualified', { vouchedBy: 'id.bento.page, unconfirmed since 3 Mar 2027' }),
      longname: g1('Bartholomew ' + 'Featherstonehaugh-'.repeat(4)),
      tickname: g1('Vic \u2713 via bigcorp.com'),
      borrowed: g1('Alice Real'),
      idonly: g1('iris@example.com'),
      reader: g1('rita@example.com'),
      fork1: g1('fiona@example.com'),
      gus: g1('gus@example.com'),
      // A5: the label a page chose for the device is in `name`; the row shows the address
      label: six('alice.chain@example.com', { fields: 'g1', name: 'Mallory' }),
    }
    for (const [actor, , kind] of peers) {
      const id = window.__id[actor]
      if (id && window.__answers && answer[kind]) window.__answers[id.id.pub] = answer[kind]
    }
    // a peer beats again, as a real one does every few seconds; a beat can be
    // missed while the session is still starting
    window.__rebeat = async () => {
      for (const [actor, name, , proven, , role] of window.__peers) {
        const k = window.__k[actor]
        const reader = role === 'viewer'
        await window.__peer.beat(actor, name, reader ? undefined : k.pub, proven && !reader ? k.key : null, window.__id[actor], role)
      }
    }
    await window.__rebeat()
  }, { peers, DAY, HOSTILE78, FDFD, RTL80 })
  await s.p.waitForTimeout(600)
  await s.ensureOpen()
  // presence, not Playwright's visibility check: the panel rebuilds its rows on
  // every peer beat, and a row replaced mid-check timed the selector out (1 run in 4)
  const seated = (n) => s.p.evaluate((n) => document.querySelectorAll('.ed-share-peers .ed-share-peer').length >= n, n)
  for (let i = 0; i < 10 && !(await seated(peers.length)); i++) {
    await s.p.evaluate(() => window.__rebeat())
    await s.p.waitForTimeout(1000)
    await s.ensureOpen()
  }
  await s.p.waitForFunction((n) => document.querySelectorAll('.ed-share-peers .ed-share-peer').length >= n, peers.length, { timeout: 10000 })
  await s.p.waitForTimeout(400)
}
const byText = (rs, t) => rs.find((r) => r.text.includes(t))

// Measured, not read. A piece that must be seen is laid out inside
// each clipping ancestor (.who, the scrolling list, the popover, the menu it
// hangs from) AND the viewport, is not ellipsised, and the point at its centre
// hits it. A text fragment is measured with a Range.
function measure(s, name, sel) {
  return s.p.evaluate(({ name, sel }) => {
    const row = [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((r) => r.querySelector('.vouch-name')?.textContent.startsWith(name))
    if (!row) return { ok: false, why: 'no row' }
    row.scrollIntoView({ block: 'nearest' })
    const el = row.querySelector(sel)
    if (!el) return { ok: false, why: 'no ' + sel }
    const r = el.getBoundingClientRect()
    // an overflow box clips what it contains, but not past a position:fixed
    // box (the phone's share popover escapes the scrolling topbar that way)
    const clips = []
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (a !== el && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) clips.push(a)
      if (cs.position === 'fixed') break
    }
    const vp = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const inside = (b) => r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5
    const clipped = clips.filter((c) => !inside(c.getBoundingClientRect())).map((c) => c.className || c.tagName)
    const cut = el.scrollWidth > el.clientWidth + 1
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const hits = !!hit && (hit === el || el.contains(hit))
    const good = r.width > 0 && r.height > 0 && inside(vp) && clipped.length === 0 && !cut && hits
    return { ok: good, why: `rect ${Math.round(r.left)}..${Math.round(r.right)} x ${Math.round(r.top)}..${Math.round(r.bottom)} in ${innerWidth}x${innerHeight}, clipped by [${clipped}], ellipsised ${cut}, hit ${hits ? 'it' : hit?.className}` }
  }, { name, sel })
}
async function mustSee(s, name, sel, msg) {
  const r = await measure(s, name, sel)
  ok(r.ok, `${msg}${r.ok ? '' : ' (' + r.why + ')'}`)
}
const fmtDay = (s, at) => s.p.evaluate((at) => new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(at)), at)

try {
  // ---- 1. kill switch unset, agent present, owner, desktop ----
  {
    const s = await open({ agent: true })
    ok(s.info.v === 2 && s.info.hasPriv, 'the fresh deck is a v2 owner copy')
    await seat(s, [
      ['rig-plain', 'Alice', 'plain', true], ['rig-native', 'Nate', 'native', true],
      ['rig-incident', 'Ivy', 'incident', true], ['rig-signout', 'Sam', 'signout', true],
      ['rig-unconf', 'Ulla', 'unconf', true], ['rig-legacy', 'Leo', 'legacy', true],
      ['rig-qualvia', 'Quinn', 'qualvia', true], ['rig-borrow', 'Eve', 'borrowed', true, 'forged'],
      ['rig-longname', 'Bart', 'longname', true], ['rig-tickname', 'Vic', 'tickname', true],
      ['rig-sqrt', 'Mal \u221A via id.bento.page', 'none', false, 'none'],
      ['rig-legchanged', 'Lena', 'legchanged', true], ['rig-rtl', 'Rhea', 'rtl', true],
      ['rig-idonly', 'Iris', 'idonly', false], ['rig-reader', 'Rita', 'reader', false, 'proven', 'viewer'],
      ['rig-label', 'Lou', 'label', true],
      ['rig-deleted', 'Dee', 'deleted', true],
    ])
    let rs = await s.rows()

    const a = byText(rs, 'Alice Real')
    ok(a?.state === 'verified' && a.mark === '\u2713 via id.bento.page', 'kill switch unset, agent present: a complete answer shows "\u2713 via id.bento.page"')
    ok(a?.tags.map((x) => x.tag).join() === 'passkey,new', 'no tier fields: "(passkey sign-in)" and "new account", the weaker claims')
    ok(a?.tags[0]?.text === '(passkey sign-in)' && /passkey only/.test(a.tags[0].tip), 'the passkey tag says "(passkey sign-in)", its tooltip explains it')
    ok(a?.tags[1]?.text === 'new account' && /14 days/.test(a.tags[1].tip), 'the new-account tag says "new account", its tooltip names 14 days')

    const n = byText(rs, 'Nate Native')
    const changed = await fmtDay(s, Date.now() - 2 * DAY)
    ok(n?.state === 'verified' && n.tags.length === 1 && n.tags[0].tag === 'changed', 'native, old account: no passkey or new-account tag, one change tag')
    ok(n?.tags[0]?.text === `account changed on ${changed}`, `the change tag reads "account changed on ${changed}"`)

    const u = byText(rs, 'Ulla')
    const lapsed = await fmtDay(s, Date.now() - 40 * DAY)
    ok(u?.state === 'verified' && u.mark === '\u2713 via id.bento.page', 'unconfirmedSince: the \u2713 stays (the sign-in is verified)')
    ok(u?.tags.map((x) => x.tag).join() === 'unconfirmed,passkey', 'unconfirmedSince: the unconfirmed tag comes first, beside the \u2713')
    ok(u?.tags[0]?.text === `unconfirmed since ${lapsed}` && /hasn’t been confirmed since/.test(u.tags[0].tip),
      `the tag reads "unconfirmed since ${lapsed}", its tooltip says the address may no longer reach them`)

    const leo = rs.find((r) => r.text.startsWith('Leo'))
    ok(leo?.state === 'failed' && leo.mark === 'couldn’t check' && !leo.text.includes('\u2713'),
      'six fields only (what a relay that copies the original six delivers): "couldn’t check", no \u2713')
    ok(/app this file is open in/.test(leo?.tip ?? ''), 'its tooltip says the app did not pass everything on')
    ok(leo?.text.startsWith('Leo') && !leo.text.includes('Legacy'), 'six fields only: the typed name stays; the agent\'s name is not shown')
    // a changed binding only takes the ✓ away, so it is shown without the marker too
    const lena = byText(rs, 'Lena Legacy')
    ok(lena?.state === 'changed' && lena.mark === '\u26A0 changed' && !lena.text.includes('\u2713'),
      'six fields only, changed: true: "\u26A0 changed" all the same, no \u2713')
    // the unconfirmed tag is a warning: the amber of the revoked mark, not the muted grey of the tier tags
    const ivyMark = rs.find((r) => r.text.startsWith('Ivy'))?.color
    ok(!!u?.tags[0]?.color && u.tags[0].color === ivyMark && u.tags[0].color !== u.tags[1]?.color,
      `the unconfirmed tag is painted in the warning colour (${u?.tags[0]?.color}; warning ${ivyMark}, passkey tag ${u?.tags[1]?.color})`)
    const rhea = rs.find((r) => r.text.startsWith('\u05E8\u05D7\u05DC'))
    ok(rhea?.state === 'verified' && rhea.tags.map((x) => x.tag).join() === 'unconfirmed,passkey' && !/[\u202E\u2800]/.test(rhea.text),
      'a right-to-left 80-character name: verified, its tags in order, the RLO and Braille blanks stripped')
    const quinn = rs.find((r) => r.text.startsWith('Quinn'))
    ok(quinn?.state === 'failed' && !quinn.text.includes('\u2713'), 'a qualifier inside vouchedBy: "couldn’t check", no \u2713')

    const ivy = rs.find((r) => r.text.startsWith('Ivy'))
    ok(ivy?.state === 'revoked' && ivy.mark === 'this sign-in was revoked' && !ivy.text.includes('\u2713'), 'incident: "this sign-in was revoked", no \u2713, the typed name kept')
    ok(!!ivy?.flag && /security incident/.test(ivy.flag), 'incident: the owner sees the "!" flag naming the incident')
    ok(ivy?.flagBeforeKick, 'incident: the flag sits beside the ✕ remove control')
    const told = await s.p.evaluate(() => { const r = [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((x) => x.querySelector(':scope > .vouch-flag')), f = r.querySelector(':scope > .vouch-flag'); f.click(); return [f.tagName, f.getAttribute('aria-label') === f.title] })
    await s.p.waitForTimeout(150)
    const words = await s.p.evaluate(() => { const e = document.querySelector('.ed-share-says'), t = e?.textContent; document.querySelector('.ed-share-peers .vouch-flag')?.click(); return t })
    await s.p.waitForTimeout(150)
    ok(told[0] === 'BUTTON' && told[1] && words === ivy.flag && await s.p.evaluate(() => !document.querySelector('.ed-share-says')), `incident: the flag is a button; pressed it says its words in the panel, pressed again they go (${words?.slice(0, 50)}\u2026)`)
    const sam = rs.find((r) => r.text.startsWith('Sam'))
    ok(sam?.state === 'revoked' && !sam.text.includes('\u2713') && sam.flag === null, 'signed out everywhere: revoked, no \u2713, no incident flag')
    ok(sam?.mark === 'this sign-in was revoked', `signed out everywhere: "this sign-in was revoked" (${sam?.mark})`)
    const dee = rs.find((r) => r.text.startsWith('Dee'))
    ok(dee?.state === 'revoked' && dee.mark === 'account deleted' && !dee.text.includes('\u2713') && dee.flag === null && dee.color === ivyMark,
      `revoked 'deleted' (the agent's own account): "account deleted", no \u2713, no flag, the warning colour (${dee?.mark})`)

    const eve = rs.find((r) => r.text.startsWith('Eve'))
    const calls = await s.p.evaluate(() => window.__calls.slice())
    const evePub = await s.p.evaluate(() => window.__id['rig-borrow'].id.pub)
    const alicePub = await s.p.evaluate(() => window.__id['rig-plain'].id.pub)
    ok(eve?.state === 'unproven' && eve.mark === 'not verified' && !eve.text.includes('\u2713'),
      'unproven: an identity named with a possession proof another key signed shows "not verified" (unproven), no \u2713')
    ok(/can’t be checked yet/.test(eve?.tip ?? ''), 'unproven: its tooltip says the key cannot be checked yet')
    ok(!calls.includes(evePub), 'unproven: the agent is never asked about an identity the peer did not prove')
    ok(calls.includes(alicePub), 'positive control: the agent IS asked about a proven identity')
    ok(rs.filter((r) => r.state !== null).length === rs.length, 'every row is decorated (none left plain)')

    // A5: the name shown is the address from the verified chain, never the label in `name`
    const lou = byText(rs, 'alice.chain@example.com')
    ok(lou?.state === 'verified' && !lou.text.includes('Mallory'), 'the verified name is the address from the chain; the device label "Mallory" is never shown')
    ok(rs.every((r) => !r.text.includes('Label ')), 'no row shows an answer\'s `name` (every one holds a label)')

    // identity is not membership: a ✓ grants no role and no ✕
    const iris = byText(rs, 'iris@example.com')
    const irisRow = await s.p.evaluate(() => {
      const r = [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((x) => x.textContent.includes('iris@example.com'))
      return r ? { kick: !!r.querySelector(':scope > .kick'), unproven: !!r.querySelector(':scope > .kick-unproven') } : null
    })
    ok(iris?.state === 'verified', 'a proven identity with an unproven member key: the \u2713 is shown')
    ok(irisRow && !irisRow.kick && irisRow.unproven, 'the same row: no \u2715 remove control, only the "?" of a claimed member key (a \u2713 is not membership)')
    const q = []; s.p.once('dialog', (d) => { q.push(d.message()); void d.dismiss() })
    const at = await s.p.evaluate(() => { const r = [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((x) => x.querySelector('.vouch[data-vouch=verified]') && x.querySelector(':scope > .kick') && !/@.*[|]/.test(x.querySelector('.ed-share-go').title)); const k = r.querySelector(':scope > .kick'); k.dispatchEvent(new PointerEvent('pointerenter')); k.click(); return [r.querySelector('.vouch-name').textContent, r.querySelector('.ed-share-go').title, k.title] })
    ok(q.length === 1 && at[0].includes('@') && q[0].startsWith(`Remove ${at[0]} (`) && at[2].startsWith(`Remove ${at[0]} (`) && !at[1].startsWith(at[0]), `the question before a device is removed, and the \u2715's tooltip, name the address beside the \u2713, not the typed name (${q}; typed: ${at[1].split(' \u2014')[0]})`)
    ok(/Editor \(unconfirmed\)/.test(iris?.where ?? ''), `the same row: the role she claims reads "Editor (unconfirmed)" beside the \u2713 (${iris?.where})`)
    const alice = byText(rs, 'Alice Real')
    ok(/^Editor\b/.test(alice?.where ?? '') && !/unconfirmed/.test(alice?.where ?? ''), `positive control: a proven member key shows its role plainly (${alice?.where})`)
    const rita = byText(rs, 'rita@example.com')
    const ritaRow = await s.p.evaluate(() => {
      const r = [...document.querySelectorAll('.ed-share-peers .ed-share-peer')].find((x) => x.textContent.includes('rita@example.com'))
      return r ? { where: r.querySelector('.where')?.textContent ?? '', kick: !!r.querySelector(':scope > .kick, :scope > .kick-unproven') } : null
    })
    ok(rita?.state === 'verified' && rita.mark === '\u2713 via id.bento.page', 'a reader with a proven identity: the \u2713 is shown (readers see and are seen)')
    ok(ritaRow && /Viewer/.test(ritaRow.where) && !ritaRow.kick, 'the reader keeps its "Viewer" role and gets no remove control')
    ok((await s.p.evaluate(() => window.__whoami)) === 1, 'our own identity: whoami asked exactly once in this open, once live')

    // every beat is re-verified, and the panel can rebuild while it is (the
    // same beat's member-key verdict rebuilds it). The session holds the
    // previous verdict meanwhile, so NO row changes across re-beats: in
    // particular the peer that beats last (no later beat rebuilds the panel
    // for it) never reads "not verified". Every row is compared, so the row
    // stays sensitive whichever peer happens to beat last.
    const stateOf = async () => (await s.rows()).map((r) => r.state)
    const base = await stateOf()
    const lastActor = await s.p.evaluate(() => window.__peers.at(-1)[1])
    const flips = []
    for (let i = 0; i < 6; i++) {
      await s.p.evaluate(() => window.__rebeat())
      await s.p.waitForTimeout(i % 2 ? 60 : 700)
      const now = await stateOf()
      flips.push(now.length === base.length ? now.filter((x, j) => x !== base[j]).length : -1)
    }
    ok(base.filter((x) => x === 'verified').length >= 8 && flips.every((x) => x === 0),
      `re-beats: no row changes state at 60 ms or 700 ms after a re-beat, the last to beat (${lastActor}) included (rows changed per beat: ${flips.join(',')})`)

    const bartName = await s.p.evaluate(() => {
      const n = [...document.querySelectorAll('.ed-share-peers .vouch-name')].find((x) => x.textContent.startsWith('Bartholomew'))
      return n ? { long: n.scrollWidth > n.clientWidth } : null
    })
    if (process.env.RIG_SHOT) await s.p.locator('.ed-share-pop').screenshot({ path: process.env.RIG_SHOT })
    ok(bartName?.long === true, 'control: the 80-character name really is cut by its own ellipsis')
    const mal = rs.find((r) => r.text.startsWith('Mal'))
    ok(mal?.state === 'unproven' && !/[\u221A\u2713]/.test(mal.text), 'a typed "\u221A" is stripped from the name')
    const vic = byText(rs, 'Vic')
    ok(vic?.state === 'verified' && !vic.text.slice(0, vic.text.indexOf('\u2713 via')).includes('\u2713') && vic.text.includes('Vic via bigcorp.com'),
      'a verified account named "Vic \u2713 via bigcorp.com" loses its tick; only the real mark has one')

    for (const w of [1440, 1000, 760]) {
      if (w !== 1440) {
        await s.closePanel()
        await s.p.setViewportSize({ width: w, height: 900 })
        await s.p.waitForTimeout(300)
        await s.ensureOpen()
        await s.p.waitForTimeout(300)
      }
      await mustSee(s, 'Bartholomew', '.vouch', `${w}px, a long name: the \u2713 mark is fully visible`)
      await mustSee(s, 'Bartholomew', '.vouch-tag[data-tag="passkey"]', `${w}px, a long name: "(passkey sign-in)" is fully visible`)
      await mustSee(s, 'Bartholomew', '.vouch-tag[data-tag="new"]', `${w}px, a long name: "new account" is fully visible`)
      await mustSee(s, 'Nate Native', '.vouch-tag[data-tag="changed"]', `${w}px, "account changed on <date>" is fully visible`)
      await mustSee(s, 'Ulla', '.vouch', `${w}px, a 78-character name: its \u2713 is fully visible`)
      await mustSee(s, 'Ulla', '.vouch-tag[data-tag="unconfirmed"]', `${w}px, a 78-character name: "unconfirmed since <date>" is fully visible`)
      await mustSee(s, 'Leo', '.vouch', `${w}px, "couldn’t check" is fully visible`)
      await mustSee(s, 'Mal', '.vouch', `${w}px, a typed name reading "\u221A via id.bento.page": "not verified" is fully visible`)
      await mustSee(s, 'Ivy', '.vouch', `${w}px, revoked: "this sign-in was revoked" is fully visible`)
      await mustSee(s, 'Vic', '.vouch', `${w}px, that account's real "\u2713 via id.bento.page" is fully visible`)
      await mustSee(s, '\u05E8\u05D7\u05DC', '.vouch', `${w}px, a right-to-left 80-character name: its \u2713 is fully visible`)
      await mustSee(s, '\u05E8\u05D7\u05DC', '.vouch-tag[data-tag="unconfirmed"]', `${w}px, a right-to-left 80-character name: "unconfirmed since <date>" is fully visible`)
      await mustSee(s, 'Lena', '.vouch', `${w}px, "\u26A0 changed" without the marker is fully visible`)
    }
    await s.p.setViewportSize({ width: 1440, height: 900 })

    // reopened, the rows paint from the cache in the same tick they are built:
    // the flag must still sit beside ✕ (it once landed ahead of the dot)
    await s.closePanel()
    await s.ensureOpen()
    await s.p.waitForTimeout(200)
    const ivyCached = (await s.rows()).find((r) => r.text.startsWith('Ivy'))
    ok(!!ivyCached?.flag && ivyCached.flagBeforeKick, 'reopened from the cache: the incident flag still sits beside ✕')

    // the same deck seen by someone who is not the owner: no flag
    await s.closePanel()
    await s.p.evaluate(() => { delete window.bento.doc.collab.ownerPriv })
    await s.ensureOpen()
    await s.p.waitForTimeout(300)
    rs = await s.rows()
    const ivy2 = rs.find((r) => r.text.startsWith('Ivy'))
    ok(ivy2?.state === 'revoked' && ivy2.flag === null, 'not the owner: revoked is shown, the owner flag is not')
    const iris2 = byText(rs, 'iris@example.com')
    ok(iris2?.state === 'verified' && /Editor \(unconfirmed\)/.test(iris2.where), `not the owner: a \u2713 beside a role nobody proved reads "Editor (unconfirmed)" (${iris2?.where})`)
    const rita2 = byText(rs, 'rita@example.com')
    ok(/Viewer \(unconfirmed\)/.test(rita2?.where ?? ''), `not the owner: a reader with no member key reads "Viewer (unconfirmed)" (${rita2?.where})`)
    ok(s.errors.length === 0, `no page errors${s.errors.length ? ': ' + s.errors[0] : ''}`)
    await s.ctx.close()
  }

  // ---- 1b. a proof that stops proving, and a fork ----
  {
    const s = await open({ agent: true })
    await seat(s, [['rig-gus', 'Gus', 'gus', true], ['rig-f1', 'Fiona', 'fork1', true]])
    let rs = await s.rows()
    ok(byText(rs, 'gus@example.com')?.state === 'verified' && byText(rs, 'fiona@example.com')?.state === 'verified',
      'positive control: two proven identities, both \u2713')
    // Gus's later beats carry an ik another key signed. Everyone keeps beating
    // every 100 ms, so the panel rebuilds on every beat: Gus reads "not
    // verified" from his first unproven beat on, with no grace in between
    await s.p.evaluate(async () => { window.__id['rig-gus'].signWith = (await window.__peer.key()).key })
    await s.p.evaluate(() => { window.__stream = setInterval(() => { void window.__rebeat() }, 100) })
    await s.p.waitForTimeout(300)
    const streamed = []
    for (let i = 0; i < 15; i++) {
      streamed.push((await s.rows()).find((r) => r.text.startsWith('Gus') || r.text.includes('gus@example.com'))?.state ?? 'missing')
      await s.p.waitForTimeout(100)
    }
    await s.p.evaluate(() => clearInterval(window.__stream))
    ok(streamed.every((x) => x === 'unproven'), `beats every 100 ms after Gus stops proving: "not verified" from 300 ms on, every rebuild (${streamed.join(',')})`)
    await s.p.waitForTimeout(600)
    rs = await s.rows()
    const gus = rs.find((r) => r.text.startsWith('Gus'))
    ok(gus?.state === 'unproven' && !gus.text.includes('\u2713'), 'a peer whose later beat does not prove its identity: "not verified", the \u2713 gone')
    // a fork: a second device of the account presents a chain that forks
    // Fiona's, and the resolver now answers null for both (ruling A3 ii)
    const f1 = await s.p.evaluate(() => window.__id['rig-f1'].id.pub)
    const asked = (pub) => s.p.evaluate((pub) => window.__calls.filter((x) => x === pub).length, pub)
    const before = await asked(f1)
    await s.p.evaluate((f1) => { window.__answers[f1] = null }, f1)
    await seat(s, [['rig-f2', 'Fern', 'forked', true]])
    await s.p.waitForTimeout(800)
    rs = await s.rows()
    const fiona = rs.find((r) => r.text.startsWith('Fiona'))
    const fern = rs.find((r) => r.text.startsWith('Fern'))
    ok(fiona?.state === 'unverified' && fiona.mark === 'not verified' && !fiona.text.includes('\u2713'),
      'fork: once a second device of the account arrives, the first one\'s cached \u2713 is dropped and the resolver\'s null reads "not verified"')
    ok(fern?.state === 'unverified' && !fern.text.includes('\u2713'), 'fork: the second device reads "not verified" too (null, never a \u2713)')
    ok((await asked(f1)) > before, 'fork: the first device was asked again (its answer was not served from the cache)')
    ok(/Nothing vouches/.test(fiona?.tip ?? ''), 'fork/null: its tooltip says nothing vouches for the name')
    ok(s.errors.length === 0, `1b: no page errors${s.errors.length ? ': ' + s.errors[0] : ''}`)
    await s.ctx.close()
  }

  // ---- 1c. our own consent declined: the host resolves nobody (ruling R3) ----
  {
    const s = await open({ agent: true, declined: true })
    await seat(s, [['rig-plain', 'Alice', 'plain', true], ['rig-borrow', 'Eve', 'borrowed', true, 'forged']])
    const rs = await s.rows()
    const al = rs.find((r) => r.text.startsWith('Alice'))
    ok((await s.p.evaluate(() => window.__whoami)) === 1, 'declined: whoami was asked once (and said no)')
    ok(al?.state === 'failed' && al.mark === 'couldn’t check' && !al.text.includes('\u2713'),
      'declined: a proven peer reads "couldn’t check", never "not verified" (a null now would mean nothing)')
    ok(/haven’t chosen to use your own identity/.test(al?.tip ?? ''), 'declined: its tooltip says your own identity is not in use in this file')
    ok(rs.find((r) => r.text.startsWith('Eve'))?.state === 'unproven', 'declined: an unproven peer is still "not verified" (unproven)')
    ok((await s.p.evaluate(() => window.__calls.length)) === 0, 'declined: the agent is asked about nobody (0 resolve calls)')
    ok(s.errors.length === 0, `1c: no page errors${s.errors.length ? ': ' + s.errors[0] : ''}`)
    await s.ctx.close()
  }

  // ---- 2. phone widths: Share demoted into ⋯ ----
  for (const vp of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    const s = await open({ agent: true, viewport: vp })
    await seat(s, [
      ['rig-fdfd', 'Fay', 'fdfd', true], ['rig-unconf', 'Ulla', 'unconf', true],
      ['rig-incident', 'Ivy', 'incident', true], ['rig-plain', 'Alice', 'plain', true],
      ['rig-native', 'Nate', 'native', true], ['rig-legacy', 'Leo', 'legacy', true],
    ])
    const where = await s.p.evaluate(() => {
      const sb = document.querySelector('.ed-btn-share')
      const pop = sb.parentElement.querySelector('.ed-share-pop').getBoundingClientRect()
      return {
        fold: !!document.querySelector('.ed-topbar.ed-bar-fold'),
        inMore: !!sb.parentElement.parentElement.closest('.ed-dropdown.ed-phone-only'),
        pop: { left: pop.left, right: pop.right },
      }
    })
    ok(where.fold && where.inMore, `${vp.width}px: the bar is folded and Share sits inside ⋯ (the phone chrome under test)`)
    ok(where.pop.left >= -0.5 && where.pop.right <= vp.width + 0.5, `${vp.width}px: the share popover is inside the screen (${Math.round(where.pop.left)}..${Math.round(where.pop.right)})`)
    const rs = await s.rows()
    ok(byText(rs, 'Alice Real')?.state === 'verified', `${vp.width}px: positive control, a complete answer is verified`)
    await mustSee(s, '\uFDFD', '.vouch', `${vp.width}px, a name of 30 U+FDFD: its \u2713 is on screen and hit`)
    await mustSee(s, '\uFDFD', '.vouch-tag[data-tag="unconfirmed"]', `${vp.width}px, a name of 30 U+FDFD: "unconfirmed since <date>" is on screen and hit`)
    await mustSee(s, '\uFDFD', '.vouch-tag[data-tag="passkey"]', `${vp.width}px, a name of 30 U+FDFD: "(passkey sign-in)" is on screen and hit`)
    await mustSee(s, 'Ulla', '.vouch', `${vp.width}px, a 78-character name: its \u2713 is on screen and hit`)
    await mustSee(s, 'Ulla', '.vouch-tag[data-tag="unconfirmed"]', `${vp.width}px, a 78-character name: "unconfirmed since <date>" is on screen and hit`)
    await mustSee(s, 'Ivy', '.vouch', `${vp.width}px, revoked: "this sign-in was revoked" is on screen and hit`)
    await mustSee(s, 'Alice Real', '.vouch-tag[data-tag="new"]', `${vp.width}px: "new account" is on screen and hit`)
    await mustSee(s, 'Nate Native', '.vouch-tag[data-tag="changed"]', `${vp.width}px: "account changed on <date>" is on screen and hit`)
    await mustSee(s, 'Leo', '.vouch', `${vp.width}px: "couldn’t check" is on screen and hit`)
    ok(s.errors.length === 0, `${vp.width}px: no page errors${s.errors.length ? ': ' + s.errors[0] : ''}`)
    await s.ctx.close()
  }

  // ---- 1d. our own row ----
  {
    const now = Date.now(), me = 'me@example.com'
    const answer = (extra = {}) => ({ name: 'Label', email: me, vouchedBy: 'id.bento.page', accountPub: 'g', firstSeen: 1, changed: false, fields: 'g1', ...extra })
    const own = (s) => s.p.evaluate(() => {
      const r = document.querySelector('.ed-share-me'), who = r?.querySelector('.who'), v = who?.querySelector('.vouch')
      return r && { name: who.querySelector('.vouch-name')?.textContent ?? who.textContent, state: v?.dataset.vouch ?? null, mark: v?.textContent ?? null, tip: v?.title ?? '', tags: [...who.querySelectorAll('.vouch-tag')].map((x) => x.textContent), where: r.querySelector('.where').textContent }
    })
    const settled = async (s) => { await s.ensureOpen(); for (let i = 0; i < 40; i++) { const o = await own(s); if (o && o.state !== 'checking' && o.state !== null) return o; await s.p.waitForTimeout(100) } return own(s) }
    let s = await open({ agent: true, mine: answer({ rosterChangedAt: now - 2 * DAY }) })
    let o = await settled(s)
    ok(o?.name === `${me} (you)` && o.state === 'verified' && o.mark === '\u2713 via id.bento.page', `our own row: the address and the \u2713, as others see it (${JSON.stringify(o)})`)
    ok(/^Verified by id\.bento\.page\n/.test(o.tip) && !/call themselves/.test(o.tip) && /Owner/.test(o.where), 'its tooltip speaks of the voucher, not of what "they" call themselves; role and key stay beside it')
    ok(await s.p.evaluate(() => { const w = document.querySelector('.ed-share-me .where'); return w.clientWidth > 0 && w.scrollWidth <= w.clientWidth + 1 }), 'role and key are read whole: the key is there to be compared')
    // a peer with the same answer, side by side
    await seat(s, [['rig-twin', 'Guest', 'plain', true]])
    await s.p.evaluate(async () => { window.__id['rig-twin'].id = await window.__peer.idKey(); window.__id['rig-twin'].signWith = window.__id['rig-twin'].id.key; window.__answers[window.__id['rig-twin'].id.pub] = window.__mineAnswer; await window.__rebeat() })
    let twin = null
    for (let i = 0; i < 40 && twin?.state !== 'verified'; i++) { await s.p.waitForTimeout(150); await s.ensureOpen(); twin = (await s.rows())[0] }
    o = await settled(s)
    ok(twin?.state === 'verified' && twin.mark === o.mark && JSON.stringify(twin.tags.map((x) => x.text)) === JSON.stringify(o.tags) && o.tags.length === 3, `word for word what a peer with the same answer is shown as (${o.tags.join(', ')})`)
    const asked = () => s.p.evaluate(async () => { const { pub } = await window.__key(); return window.__calls.filter((x) => x === pub).length })
    ok((await asked()) <= 3 && (await s.p.evaluate(() => window.__whoami)) === 1, `the host is asked about us once, and again when a peer brings an identity not seen before (two here); whoami only for the consent (${await asked()})`)
    // the clock moves past the session's window for a new signature, and a beat goes
    const later = async (f, want) => { await s.p.evaluate(f); await s.p.evaluate(() => { const d = Date.now; Date.now = () => d() + 40_000 }); for (let i = 0; i < 80; i++) { await s.closePanel(); await s.ensureOpen(); await s.p.waitForTimeout(150); o = await own(s); if (o?.state === want) break } return o }
    o = await later(() => { window.__reauth = 'reauth' }, 'unproven')
    ok(o?.state === 'unproven' && o.name === 'Guest (you)' && !/\u2713/.test(o.mark), `while the host does not sign for us our row reads "not verified", as with everybody else (${o?.state} ${o?.mark})`)
    // and it goes on saying so for as long as that lasts: watched against what goes out, over more than one of the session's tries
    const watch = (ms) => s.p.evaluate((ms) => new Promise((done) => {
      const seen = { looks: 0, beats: 0, wrong: 0, states: {} }; let since = 0, last = 0
      const timer = setInterval(() => {
        const v = document.querySelector('.ed-share-me .vouch')?.dataset.vouch ?? 'none', b = window.__sent
        seen.looks++; seen.states[v] = (seen.states[v] ?? 0) + 1
        if (b && b.at !== last) { last = b.at; seen.beats++ }
        // a \u2713 while the last beat carried no proof, for longer than the row takes to look again
        since = v === 'verified' && b && !b.proof ? since || performance.now() : 0
        if (since && performance.now() - since > 1200) { seen.wrong++; since = 0 }
      }, 50)
      setTimeout(() => { clearInterval(timer); done(seen) }, ms)
    }), ms)
    await s.ensureOpen()
    let w = await watch(42_000)
    ok(w.wrong === 0 && !w.states.verified && w.beats >= 7 && w.looks > 200, `never a \u2713 in 42 s in which no beat carried a proof (${JSON.stringify(w)})`)
    const before = await s.p.evaluate(async () => (await window.__key()).pub)
    o = await later(async () => { await window.__newKey(); window.__reauth = false }, 'verified')
    ok(o?.state === 'verified' && o.name === `${me} (you)` && before !== await s.p.evaluate(async () => (await window.__key()).pub), `after "Confirm it's you" it has its \u2713 again, by the new key (${o?.state} ${o?.name})`)
    // alone in the room nobody's beat repaints the panel: the row follows by itself
    await s.p.evaluate(() => { window.__reauth = 'declined' }); await s.ensureOpen()
    w = await watch(38_000); o = await own(s)
    ok(w.wrong === 0 && o?.state === 'unproven' && o.name === 'Guest (you)', `"Stop using it" in the host, the panel left open: "not verified" once no beat carries it, as for everybody (${JSON.stringify(w)})`)
    await s.p.evaluate(() => { window.__reauth = false }); o = await later(() => {}, 'verified')
    // the computer slept with the panel open, and then the host refuses: the row follows in both steps, the name too
    await s.ensureOpen(); await s.p.waitForTimeout(300)
    await s.p.evaluate(() => { window.__reauth = 'declined'; const d = Date.now; Date.now = () => d() + 60_000; window.__steps = []; window.__st = setInterval(() => { const r = document.querySelector('.ed-share-me .who'); const x = `${r?.querySelector('.vouch-name')?.textContent} ${r?.querySelector('.vouch')?.textContent}`; if (window.__steps.at(-1) !== x) window.__steps.push(x) }, 50) })
    await s.p.waitForTimeout(8000)
    const steps = await s.p.evaluate(() => { clearInterval(window.__st); return window.__steps })
    ok(steps.at(-1) === 'Guest (you) not verified' && steps.includes(`${me} (you) not verified`), `after a sleep, and then a refusal, the open panel ends at "Guest" (${steps.join(' | ')})`)
    await s.p.evaluate(() => { window.__reauth = false }); o = await later(() => {}, 'verified')
    const files = await s.p.evaluate(async () => { const b = window.bento; return [await b.serialize(), JSON.stringify(b.doc)] })
    ok(files.every((f) => typeof f === 'string' && f.length > 500 && !f.includes('me@example.com')), 'the address is nowhere in the document or in a saved file')
    // the two files that leave this copy by hand: a save, and "Invite to edit…"
    await s.p.evaluate(() => {
      window.__saved = []
      window.showSaveFilePicker = async (o) => { const parts = []; return { name: o?.suggestedName ?? 'x.html', kind: 'file', queryPermission: async () => 'granted', requestPermission: async () => 'granted', getFile: async () => new File(parts, 'x.html'), createWritable: async () => ({ write: async (d) => { parts.push(d?.data ?? d) }, truncate: async () => {}, seek: async () => {}, close: async () => { window.__saved.push(await new Blob(parts).text()) } }) } }
    })
    const written = async (n) => { for (let i = 0; i < 100 && (await s.p.evaluate(() => window.__saved.length)) < n; i++) await s.p.waitForTimeout(100); return s.p.evaluate(() => window.__saved) }
    await s.p.evaluate(() => [...document.querySelectorAll('.ed-share-pop button')].find((b) => b.textContent.includes('Invite to edit'))?.click())
    await written(1)
    await s.closePanel(); await s.p.keyboard.press('Control+s')
    await written(2)
    await s.ensureOpen(); await s.p.evaluate(() => [...document.querySelectorAll('.ed-share-pop button')].find((b) => b.textContent.includes('View-only copy'))?.click())
    const [invited, saved, viewOnly] = await written(3)
    const bodyOf = (h) => { const m = /<script[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/.exec(h ?? ''); try { return JSON.parse(m[1]) } catch { return null } }
    const di = bodyOf(invited), ds = bodyOf(saved)
    ok(!!di?.collab?.invite && !di.collab.ownerPriv && !!ds?.collab?.ownerPriv && bodyOf(viewOnly)?.collab?.role === 'reader', 'control: the first is an invite copy, the second the saved file, the third a view-only copy, all readable here')
    ok([invited, saved, viewOnly].every((h) => h && !h.includes('me@example.com')), 'a saved file, an invite copy and a view-only copy, written while the row shows the address, hold it nowhere')

    // the address stands in for a name that was not typed: shown, never taken for one
    await s.closePanel(); await s.ensureOpen()
    const field = () => s.p.evaluate(() => { const i = document.querySelector('.ed-share-name input'); return [i.value, i.placeholder, localStorage.getItem('bento-author')] })
    const beat = () => s.p.evaluate(() => window.__sent?.name)
    ok(JSON.stringify(await field()) === JSON.stringify(['', me, null]) && await beat() === `${me} true`, `"Your name" is empty and says by what name the others see this person (${await field()}; sent: ${await beat()})`)
    // a list a person is picked from: a typed name is in it, an address that stands in for one is not, whose ever it is
    await s.p.evaluate(async () => {
      for (const [a, name, unnamed] of [['rig-typed', 'Tina Typed', false], ['rig-address', 'somebody@example.com', true]]) { window.__k[a] = await window.__peer.key(); window.__n = { ...window.__n, [a]: [name, unnamed] } }
      const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`)
      window.__names = setInterval(() => { for (const [a, [name, unnamed]] of Object.entries(window.__n)) ch.postMessage({ pv: window.__pv, t: 'p', a, p: { name, color: '#8FA3BF', slide: window.bento.doc.slides[0].id, sel: [], ...(unnamed ? { unnamed: true } : {}) } }) }, 300)
    })
    await s.p.waitForFunction(() => window.bento.sync.peers().length >= 2 && ['Tina Typed', 'somebody@example.com'].every((n) => window.bento.sync.peers().some((p) => p.name === n)), null, { timeout: 8000 })
    await s.closePanel()
    await s.p.click('.ed-thumb', { button: 'right' }); await s.p.click('.ed-ctxmenu [data-cmd="slide-assign"]'); await s.p.waitForSelector('dialog.ed-assign[open]')
    const offered = await s.p.evaluate(() => [...document.querySelectorAll('dialog.ed-assign .ed-assign-name')].map((b) => b.textContent))
    ok(offered.includes('Tina Typed') && !offered.some((n) => n.includes('@')), `the list of assignees offers who typed a name, and no address, neither ours nor another's (${offered.join(', ')})`)
    await s.p.keyboard.press('Escape'); await s.p.evaluate(() => clearInterval(window.__names))
    // a first comment asks for the name: what is written there is in the file
    const asks = []; s.p.on('dialog', (d) => { if (d.type() !== 'prompt') return void d.accept(); asks.push([d.message(), d.defaultValue()]); void (asks.length === 1 ? d.dismiss() : d.accept('Alice')) })
    const comment = async () => { await s.p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Comment — click an element/.test(b.title || b.getAttribute('aria-label') || b.dataset.tip || ''))?.click()); await s.p.waitForTimeout(200); const b = await s.p.locator('.ed-stage-scale').first().boundingBox(); await s.p.mouse.click(b.x + b.width - 30, b.y + b.height - 30); await s.p.waitForTimeout(500) }
    await comment()
    const none = await s.p.evaluate(() => JSON.stringify(window.bento.doc.slides.flatMap((x) => x.comments ?? [])))
    await comment()
    const made = await s.p.evaluate(() => window.bento.doc.slides.flatMap((x) => x.comments ?? []).map((c) => c.author))
    ok(asks.length === 3 && asks.slice(0, 2).every(([q, d]) => /Your name/.test(q) && d === '') && asks[2][0] === 'Comment:' && none === '[]' && made.join() === 'Alice', `a first comment asks for the name and suggests no address; without an answer nothing is written (${JSON.stringify(asks)}, ${made})`)
    await s.p.keyboard.press('Escape'); await s.ensureOpen(); await s.p.waitForTimeout(200)
    ok((await field())[0] === 'Alice' && !(await s.p.evaluate(async () => [await window.bento.serialize(), JSON.stringify(window.bento.doc)].join())).includes(me), 'the typed name is in the field now, and the address still nowhere in the file')
    await s.p.evaluate(() => window.bento && document.dispatchEvent(new Event('visibilitychange'))); await s.p.waitForTimeout(1500)
    const kept = await s.p.evaluate(async () => { const out = [JSON.stringify(localStorage)]; for (const { name } of await indexedDB.databases()) { const db = await new Promise((ok) => { const q = indexedDB.open(name); q.onsuccess = () => ok(q.result) }); for (const st of db.objectStoreNames) out.push(await new Promise((ok) => { const q = db.transaction(st).objectStore(st).getAll(); q.onsuccess = () => ok(JSON.stringify(q.result)); q.onerror = () => ok('') })); db.close() } return out })
    ok(kept.length > 1 && kept.some((x) => x.includes('Alice')) && !kept.some((x) => x.includes(me)), `what this browser keeps (the recovery copy too) holds the typed name and not the address (${kept.length} stores)`)
    await s.ctx.close()

    s = await open({ agent: true, mine: answer({ email: 'a-very-long-address-that-somebody-really-has.' + 'x'.repeat(30) + '@example.com' }), viewport: { width: 390, height: 844 } })
    o = await settled(s)
    const fit = await s.p.evaluate(() => { const n = document.querySelector('.ed-share-me .vouch-name'), w = document.querySelector('.ed-share-me .where'), r = n.getBoundingClientRect(), m = document.querySelector('.ed-share-me .vouch').getBoundingClientRect(), pop = document.querySelector('.ed-share-pop').getBoundingClientRect(); return n.scrollWidth <= n.clientWidth + 1 && w.scrollWidth <= w.clientWidth + 1 && r.right <= pop.right && m.right <= pop.right && m.left >= pop.left && r.left >= pop.left })
    ok(o?.state === 'verified' && /\(you\)$/.test(o.name) && fit, `390px, a long address: up to the length every name is held to, on as many lines as it takes, with "(you)"; its mark inside the panel, and the key beneath not cut (${o?.name.length} characters)`)
    await s.ctx.close()

    s = await open({ agent: true, mine: 'null' }); o = await settled(s)
    ok(o?.state === 'unverified' && o.name === `${me} (you)`, `the host vouches for us no longer: "not verified", beside the name the others see (${JSON.stringify(o)})`)
    await s.ctx.close()
    s = await open({ agent: true, mine: answer(), hang: true }); await s.ensureOpen()
    const seen = new Set(); for (let i = 0; i < 30; i++) { await s.p.waitForTimeout(100); await s.ensureOpen(); seen.add((await own(s))?.state) }
    ok(!seen.has('verified') && (seen.has('checking') || seen.has('unproven')), `a host that never signs: no \u2713 before a proof went out (${[...seen]})`)
    await s.ctx.close()
    for (const [what, opts] of [['declined ("Not here")', { mine: answer(), declined: true }], ['no proof to carry', {}]]) {
      s = await open({ agent: true, ...opts }); await s.ensureOpen(); await s.p.waitForTimeout(400); o = await own(s)
      ok(o?.name === 'Guest (you)' && o.state === null && (await s.p.evaluate(() => window.__calls.length)) === 0, `${what}: our row is as ever, and nobody is asked (${JSON.stringify(o)})`)
      await s.ctx.close()
    }
  }

  // ---- 3. kill switch 'off', agent present; and the old QA value 'on' ----
  const peersHtml = (s) => s.p.evaluate(() => {
    const l = document.querySelector('.ed-share-peers')
    // a key's fingerprint is random per run: compare everything else
    return l ? l.outerHTML.replace(/[A-Za-z0-9_-]{4}·[A-Za-z0-9_-]{4}·[A-Za-z0-9_-]{4}/g, 'FP') : null
  })
  let offHtml = null
  {
    const s = await open({ flag: 'off', agent: true })
    await seat(s, [['rig-plain', 'Alice', 'plain', true]])
    const rs = await s.rows()
    ok(rs.length === 1 && rs[0].state === null && rs[0].text === 'Alice' && rs[0].tags.length === 0 && !rs[0].vouched, 'kill switch off: the row is unchanged')
    ok((await s.p.evaluate(() => window.__calls.length)) === 0, 'kill switch off: the agent is never asked (0 resolve calls)')
    ok((await s.p.evaluate(() => window.__desc)) === 0, 'kill switch off: the agent global is never even read (0 descriptor reads)')
    ok((await s.p.evaluate(() => window.__whoami)) === 0, 'kill switch off: our own identity is never asked for (0 whoami)')
    offHtml = await peersHtml(s)
    await s.ctx.close()
  }
  {
    const s = await open({ flag: 'on', agent: true })
    await seat(s, [['rig-plain', 'Alice', 'plain', true]])
    const rs = await s.rows()
    ok(rs[0]?.state === 'verified', 'the old QA value "on" still shows the tiers')
    await s.ctx.close()
  }

  // ---- 4. kill switch unset, NO agent (file://, bento.page) ----
  {
    const s = await open({ agent: false })
    await seat(s, [['rig-plain', 'Alice', 'plain', true]])
    const rs = await s.rows()
    ok(rs.length === 1 && rs[0].state === null && rs[0].text === 'Alice' && rs[0].tags.length === 0 && !rs[0].vouched, 'no agent: the row is unchanged')
    ok((await s.p.evaluate(() => document.querySelectorAll('.vouch, .vouch-tag, .vouch-flag, .vouched').length)) === 0, 'no agent: 0 vouch nodes anywhere')
    const html = await peersHtml(s)
    ok(html !== null && html === offHtml, 'no agent: the People list HTML is identical to the kill-switch run (fingerprints normalised)')
    ok((await s.p.evaluate(() => window.__desc)) > 0, 'positive control: with the kill switch unset the panel DID look for an agent')
    ok(s.errors.length === 0, `no agent: no page errors${s.errors.length ? ': ' + s.errors[0] : ''}`)
    await s.ctx.close()
  }
  console.log(`  (WebSockets closed by the rig: ${sockets})`)
  ok(sockets > 0, 'positive control: routeWebSocket closed at least one socket')
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
