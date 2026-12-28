// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// bento/id directory — id.bento.page. It holds each address's passkey roster
// (roster.js, option G).
//
// It never holds a private key, a document, an access list, a share, or a
// "who looked up whom" log. No listing exists anywhere: storage is one Durable
// Object per address, named by a hash of the address, and nothing iterates
// them.
//
// It serves ONE page, the void page (voidpage.js), which a mailed void link
// opens: everything else is JSON.
//
// The first design bound an account key to an address with a TYPED code mailed
// to the address (`bind.`, /v1/bind/start and /v1/bind/complete), and removed
// one with a holder-signed `del.` or another typed code (/v1/delete,
// /v1/delete/start, /v1/delete/complete), with /v1/lookup serving the binding.
// Option G replaces all of it: an account is a roster of passkeys, and every
// mailed confirmation is a link that completes only on the sign-in host (G13).
// A typed code on the same host contradicts that, and nothing could make a
// binding for the others to serve, so every one of those routes answers 410
// and the object that held bindings is gone. Account deletion is back as a
// member's request at /v1/roster/delete (deletion.js), on new paths.

import { addressKey, normalize } from './address.js'
import { SNS_PATH, snsRoute } from './sns.js'
import { issueChallenge, openChallenge } from './challenge.js'
import { Roster } from './roster.js'
import { HOME_ORIGIN, SIGNIN_ORIGIN } from './passkey.js'
import { STATUS_ROUTE } from './seam.js'
import { browserOrigin, browserRoute, deviceStatus } from './browsers.js'
import { PAGE_HEADERS, VOID_CSS, VOID_HTML, VOID_JS, VOID_PATHS } from './voidpage.js'
import { ObIndex } from './obindex.js'
import { LEVER_ROUTE, leverRoute } from './lever.js'
import { DEV_ROUTE, devRoute } from './devdrill.js'
import { devClock } from './devclock.js'
import { Backup, backupStatus } from './backup.js'
import { restoreRoute } from './restore.js'
import { isClosed } from './closed.js'
import { RosterLog } from './rosterlog.js'
import { objectIn } from './stores.js'

/**
 * The roster transparency log's public routes (rosterlog.js), GET only. The log
 * is WRITE-ONLY at launch: these publish its checkpoints and its public
 * configuration, and nothing else. No route returns a leaf, an index or a
 * proof; any other /v1/log/ path, and any other method, answers 404.
 */
export const LOG_ROUTES = Object.freeze({ checkpoint: '/v1/log/checkpoint', info: '/v1/log/info', prefix: '/v1/log/' })
const LOG_ARCHIVED = /^\/v1\/log\/checkpoint\/([1-9][0-9]{0,11})$/

export const LIMITS = {
  // per IP per hour. challengeAddr (an enrolment's challenge), challengeAddrHome
  // (a renewal's), checkin, challengeAddrRetire and retire (a retirement's,
  // retire.js) are per IP per hour FOR ONE ADDRESS (browsers.js):
  // never a count shared by every caller, which a stranger could fill to starve
  // the owner's browsers. A check-in is counted only once its signature verifies
  // logRead: a public roster-log read this isolate has not kept (each is a call to the log object)
  ip: { complete: 60, lookup: 300, challenge: 120, request: 60, setup: 10, enrol: 60, void: 60, reset: 10, checkin: 120, challengeAddr: 20, challengeAddrHome: 20, challengeAddrRetire: 20, retire: 20, logRead: 120 },
}
const DAY = 86_400_000

const BASE = {
  'content-type': 'application/json',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  // id.bento.page is the passkeys' relying party and never runs a ceremony.
  // The Permissions-Policy stops WebAuthn create and get on any page it
  // serves; it does NOT stop the WebAuthn Signal API (measured), so nothing
  // here may run script either: every answer is JSON, and the CSP below makes
  // any document it could be read as inert and unframeable. Only the void
  // page runs script, under its own CSP (voidpage.js PAGE_HEADERS).
  'permissions-policy': 'publickey-credentials-get=(), publickey-credentials-create=()',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-frame-options': 'DENY',
}
/**
 * CORS. The routes below that are not a browser page's answer `*`: their
 * callers are the bento/home agents (extension, apps) and the sign-in host,
 * and nothing here is authorised by origin or cookies (every write is a
 * signature, a passkey assertion or a mailed secret), so any origin may call.
 * The /v1/web/* routes are the sign-in host's and the /v1/home/* routes
 * bento/home's (browsers.js): each answers CORS to that origin alone, never
 * `*`. A path that is no route answers with no CORS at all.
 */
const ANY = { ...BASE, 'access-control-allow-origin': '*' }
const only = (origin) => Object.freeze({ ...BASE, 'access-control-allow-origin': origin, vary: 'Origin' })
const WEB = only(SIGNIN_ORIGIN), HOME = only(HOME_ORIGIN)
const headersFor = (path) => {
  const o = browserOrigin(path)
  return o === SIGNIN_ORIGIN ? WEB : o === HOME_ORIGIN ? HOME : PUBLIC.includes(path) || LOG_ARCHIVED.test(path) ? ANY : BASE
}
const json = (status, body, headers = ANY) => new Response(JSON.stringify(body), { status, headers })
const page = (text, type) => new Response(text, { status: 200, headers: { ...PAGE_HEADERS, 'content-type': type } })
/** The void page's three files, for GET (and HEAD) only. */
const PAGE_FILES = Object.freeze({
  [VOID_PATHS.page]: [VOID_HTML, 'text/html; charset=utf-8'],
  [VOID_PATHS.script]: [VOID_JS, 'text/javascript; charset=utf-8'],
  [VOID_PATHS.style]: [VOID_CSS, 'text/css; charset=utf-8'],
})
const TOKEN = /^[A-Za-z0-9_-]{43}$/

// --- routes ----------------------------------------------------------------------

async function ledger(env, ip, kind) {
  const stub = objectIn(env, 'LEDGER', 'ledger')
  const r = await (await stub.fetch('https://ledger/check', { method: 'POST', body: JSON.stringify({ ip, kind }) })).json()
  return r.ok
}

async function rosterStub(env, email) {
  return objectIn(env, 'ROSTER', await addressKey(email))
}
const call = async (stub, op, args) => {
  const r = await stub.fetch('https://address/op', { method: 'POST', body: JSON.stringify({ op, ...args }) })
  return { status: r.status, body: await r.json() }
}

/** setup/start's one answer, whatever happened (it is frozen: nothing may add to it). */
const SETUP_STARTED = Object.freeze({ ok: true })

async function body(req) {
  try { const j = await req.json(); return j && typeof j === 'object' ? j : null } catch { return null }
}

/**
 * The first design's routes, retired under G13 (see the top of this file):
 * 410 for any method (OPTIONS too) and body, before anything is read.
 */
export const RETIRED = Object.freeze([
  '/v1/bind/start', '/v1/bind/complete', '/v1/lookup', '/v1/delete', '/v1/delete/start', '/v1/delete/complete',
])
const statusReads = new WeakMap() // env -> { until, b }: the backup's status, as logReads below
/** The backup's state, GET. */
const BACKUP_STATUS = '/v1/backup/status'
/** Every route anyone's page may call (CORS `*`): the ones below, and the retired ones' 410. */
const PUBLIC = Object.freeze([
  LOG_ROUTES.checkpoint, LOG_ROUTES.info, BACKUP_STATUS,
  '/v1/keys', '/v1/roster', '/v1/roster/challenge', '/v1/roster/setup/start', '/v1/roster/setup', '/v1/roster/request', '/v1/void',
  '/v1/roster/reset/start', '/v1/roster/reset', '/v1/roster/reset/void', '/v1/roster/delete/challenge', '/v1/roster/delete', STATUS_ROUTE, ...RETIRED,
])

export default {
  /**
   * Every answer carries the full header set, an unexpected failure included:
   * an exception that escaped would otherwise reach the platform, which serves
   * its own error page on id.bento.page without them (security's D3).
   */
  async fetch(req, env) {
    devClock(env) // local development only (devclock.js)
    try {
      return await route(req, env)
    } catch (e) {
      console.log(`directory error: ${e && e.message}`)
      let path = ''
      try { path = new URL(req.url).pathname } catch { /* the base headers */ }
      return json(500, { error: 'internal' }, headersFor(path))
    }
  },
}

async function route(req, env) {
  const url = new URL(req.url)
  // closed (closed.js): nothing but a restore is answered, so nothing starts in an empty directory
  if (isClosed(env) && req.method !== 'OPTIONS') return restoreRoute(req, env, url.pathname, (status, b) => json(status, b, headersFor(url.pathname)))
  // before anything else, a preflight included: a retired route answers nothing but 410
  if (RETIRED.includes(url.pathname)) return json(410, { error: 'gone' })
  if (req.method === 'OPTIONS') {
    const h = headersFor(url.pathname)
    if (h === BASE) return json(404, { error: 'not-found' }, BASE) // no route, no CORS
    const browser = browserOrigin(url.pathname) !== null
    const log = url.pathname.startsWith(LOG_ROUTES.prefix)
    return new Response(null, {
      status: 204,
      headers: { ...h, 'access-control-allow-methods': browser ? 'POST, OPTIONS' : log ? 'GET, OPTIONS' : 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' },
    })
  }
  const ip = req.headers.get('cf-connecting-ip') || '0.0.0.0'
  const p = url.pathname

  // the browser routes' helpers (browsers.js)
  const k = {
    json: (status, b) => json(status, b, headersFor(p)),
    ledger: (key, kind) => ledger(env, key, kind),
    // by address, or (the passkey sign-in) by the storage name a user handle carries
    roster: async (email, op, args, key) => call(key ? objectIn(env, 'ROSTER', key) : await rosterStub(env, email), op, args),
    body,
  }

  // SES's bounce and complaint events, from Amazon SNS (sns.js): no CORS, any method answered
  if (p === SNS_PATH) {
    return snsRoute(req, env, {
      json: (status, b) => json(status, b, BASE),
      stop: async (email, rec) => { const r = await call(await rosterStub(env, email), 'mailStop', { ...rec, key: await addressKey(email) }); if (r.status !== 200) throw new Error('mail stop not stored') },
    })
  }

  if (p === STATUS_ROUTE && req.method === 'GET') return deviceStatus(env, ip, url, k)

  if (p.startsWith(LOG_ROUTES.prefix)) return logRoute(req, env, p, ip)

  if (p === '/v1/keys' && req.method === 'GET') {
    return json(200, { keys: JSON.parse(env.DIR_PUBKEYS || '[]') })
  }

  if (p === BACKUP_STATUS && req.method === 'GET') {
    // for where.mjs: on or off, since when something is owed, when something was last written; never how much
    // the object behind it is the one every change waits for: an answer is kept for a minute, as the log's are (LOG_READS)
    let hit = statusReads.get(env)
    if (!hit || hit.until <= Date.now()) {
      if (!(await ledger(env, ip, 'logRead'))) return json(429, { error: 'rate-limited' })
      hit = { until: Date.now() + LOG_READS.ttlMs, b: await backupStatus(env) }
      statusReads.set(env, hit)
    }
    return json(200, hit.b)
  }

  if (p === '/v1/roster' && req.method === 'GET') {
    // the roster head and any waiting change, for the sign-in host to build a request on
    const email = normalize(url.searchParams.get('e') ?? '')
    if (!email) return json(400, { error: 'bad-address' })
    if (!(await ledger(env, ip, 'lookup'))) return json(429, { error: 'rate-limited' })
    const r = await call(await rosterStub(env, email), 'head', {})
    return json(r.status, r.body)
  }

  // The void page: the same fixed bytes for every GET, whatever the query or
  // fragment. Reading it changes nothing (a mail scanner may fetch it).
  if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(PAGE_FILES, p)) {
    const [text, type] = PAGE_FILES[p]
    return page(req.method === 'HEAD' ? null : text, type)
  }

  // Nothing else is served for GET: in particular no /.well-known/webauthn,
  // which would let the origins it lists use these passkeys, and no route
  // that reads a mailed link (links complete only on the sign-in host).
  if (req.method !== 'POST') return json(404, { error: 'not-found' }, headersFor(p))

  if (browserOrigin(p) !== null) return browserRoute(req, env, ip, p, k)
  // the incident lever (lever.js): a command signed by the maintainer's offline key; no CORS, in no public list
  if (p === LEVER_ROUTE) return leverRoute(req, env, (status, b) => json(status, b, BASE))
  const b = await body(req)
  if (!b) return json(400, { error: 'bad-request' }, headersFor(p))
  // local development only (devdrill.js): the lever drill's mail read-back, signed by the drill key; after the body is
  // read, so every refusal is the unknown route's answer to the same body
  if (p === DEV_ROUTE) return devRoute(b, req, env, (status, j) => json(status, j, headersFor(p)))

  // --- the passkey roster (option G) ---
  const origin = req.headers.get('origin') || ''

  if (p === '/v1/roster/challenge') {
    const email = normalize(b.email ?? '')
    if (!email) return json(400, { error: 'bad-address' })
    if (!(await ledger(env, ip, 'challenge'))) return json(429, { error: 'rate-limited' })
    return json(200, { challenge: await issueChallenge(env.CHALLENGE_KEY, 'roster', await addressKey(email), Date.now()) })
  }

  if (p === '/v1/roster/setup/start') {
    // Mails the address a setup link (links.js). ALWAYS the same 202 once the
    // address is well formed: the answer never says whether the address has an
    // account, was mailed, or hit a limit, so the object's answer is never
    // passed on (the rig compares the bytes across every state).
    const email = normalize(b.email ?? '')
    if (!email) return json(400, { error: 'bad-address' })
    if (!(await ledger(env, ip, 'setup'))) return json(202, SETUP_STARTED)
    await call(await rosterStub(env, email), 'setupStart', { address: email })
    return json(202, SETUP_STARTED)
  }

  if (p === '/v1/roster/setup') {
    // completes a setup from its mailed token; the mail itself comes with the setup links
    const email = normalize(b.email ?? '')
    if (!email || typeof b.token !== 'string' || typeof b.dirNonce !== 'string') return json(400, { error: 'invalid' })
    if (!(await ledger(env, ip, 'complete'))) return json(429, { error: 'rate-limited' })
    const c = await openChallenge(env.CHALLENGE_KEY, 'roster', await addressKey(email), b.dirNonce, Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const r = await call(await rosterStub(env, email), 'setup', {
      address: email, token: b.token, dirNonce: b.dirNonce, reg: b.reg, nonce: c.nonce, issued: c.issued, os: origin,
    })
    return json(r.status, r.body)
  }

  if (p === '/v1/roster/request') {
    const email = normalize(b.email ?? '')
    if (!email || typeof b.ros !== 'string') return json(400, { error: 'invalid' })
    if (!(await ledger(env, ip, 'request'))) return json(429, { error: 'rate-limited' })
    const dirNonce = b.ros.split('.')[5]
    const c = await openChallenge(env.CHALLENGE_KEY, 'roster', await addressKey(email), dirNonce, Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const r = await call(await rosterStub(env, email), 'request', {
      ros: b.ros, credId: b.credId, assertion: b.assertion, reg: b.reg, rq: b.rq, nonce: c.nonce, issued: c.issued, os: origin,
      // a consent key's request (consent.js): its key, its cns. and signature; any member's co-sign; an added consent key's own proof
      signer: b.signer, cns: b.cns, sig: b.sig, cosign: b.cosign, newKey: b.newKey,
    })
    return json(r.status, r.body)
  }

  if (p === '/v1/void') {
    // The void page's button (G3, G4). The token is the authority; it is
    // checked in the address's object, which keeps no count of wrong ones.
    // Per-IP limits are the only brake, and they never touch the real token.
    const email = normalize(b.email ?? '')
    if (!email || typeof b.token !== 'string' || !TOKEN.test(b.token) || typeof b.choice !== 'string') return json(400, { error: 'invalid' })
    if (!(await ledger(env, ip, 'void'))) return json(429, { error: 'rate-limited' })
    const r = await call(await rosterStub(env, email), 'void', { token: b.token, choice: b.choice, os: origin })
    return json(r.status, r.body)
  }

  if (p === '/v1/roster/reset/start') {
    // Mails a reset link to an address that has an account (G5). The same 202
    // in every state, as setup/start: it never says whether the address has an
    // account or was mailed. No budget holds a reset mail back (S2).
    const email = normalize(b.email ?? '')
    if (!email) return json(400, { error: 'bad-address' })
    if (!(await ledger(env, ip, 'reset'))) return json(202, SETUP_STARTED)
    await call(await rosterStub(env, email), 'resetStart', { address: email })
    return json(202, SETUP_STARTED)
  }

  if (p === '/v1/roster/reset') {
    // completes a reset from its mailed token with a new passkey; the reset then waits 72 hours
    const email = normalize(b.email ?? '')
    if (!email || typeof b.token !== 'string' || typeof b.dirNonce !== 'string') return json(400, { error: 'invalid' })
    if (!(await ledger(env, ip, 'complete'))) return json(429, { error: 'rate-limited' })
    const c = await openChallenge(env.CHALLENGE_KEY, 'roster', await addressKey(email), b.dirNonce, Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const r = await call(await rosterStub(env, email), 'reset', {
      address: email, token: b.token, dirNonce: b.dirNonce, reg: b.reg, nonce: c.nonce, issued: c.issued, os: origin,
    })
    return json(r.status, r.body)
  }

  if (p === '/v1/roster/reset/void') {
    // a member stopping a reset with its passkey (G5): the kernel's vrs.<b64u(address)>.<reset hash>.<dirNonce>
    const email = normalize(b.email ?? '')
    if (!email || typeof b.text !== 'string' || b.text.length > 4096) return json(400, { error: 'invalid' })
    if (!(await ledger(env, ip, 'request'))) return json(429, { error: 'rate-limited' })
    const dirNonce = b.text.split('.')[3]
    const c = await openChallenge(env.CHALLENGE_KEY, 'roster', await addressKey(email), dirNonce, Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const r = await call(await rosterStub(env, email), 'resetVoid', { text: b.text, dirNonce, credId: b.credId, assertion: b.assertion, nonce: c.nonce, issued: c.issued, os: origin })
    return json(r.status, r.body)
  }

  if (p === '/v1/roster/delete/challenge') {
    // a deletion request's challenge: its own audience, so no other request's challenge can carry one
    const email = normalize(b.email ?? '')
    if (!email) return json(400, { error: 'bad-address' })
    if (!(await ledger(env, ip, 'challenge'))) return json(429, { error: 'rate-limited' })
    return json(200, { challenge: await issueChallenge(env.CHALLENGE_KEY, DELETE_AUDIENCE, await addressKey(email), Date.now()) })
  }

  if (p === '/v1/roster/delete') {
    // a member asks to delete the account (deletion.js): queued 72 hours, with a void link mailed to the address
    const email = normalize(b.email ?? '')
    if (!email || typeof b.text !== 'string') return json(400, { error: 'invalid' })
    if (!(await ledger(env, ip, 'request'))) return json(429, { error: 'rate-limited' })
    const dirNonce = b.text.split('.')[3]
    const c = await openChallenge(env.CHALLENGE_KEY, DELETE_AUDIENCE, await addressKey(email), dirNonce, Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const r = await call(await rosterStub(env, email), 'deleteRequest', {
      text: b.text, credId: b.credId, assertion: b.assertion, signer: b.signer, sig: b.sig, cns: b.cns, rq: b.rq,
      challenge: dirNonce, nonce: c.nonce, issued: c.issued, os: origin,
    })
    return json(r.status, r.body)
  }

  return json(404, { error: 'not-found' }, headersFor(p))
}

/**
 * How often the public log routes may reach the log object. That one object
 * also takes every leaf, and every setup, request, ripening, deletion and
 * lever record fails closed without it, so an anonymous GET must never be a
 * way to keep it busy. Each answer is kept in the isolate for its own max-age
 * (an archived checkpoint's too: it gains its cosignatures, and is signed again
 * at the same size after an idle hour), and a read that is not kept costs the
 * caller's per-IP logRead budget before the object is asked. Only
 * finished answers are kept, never a call in flight: a request must not wait on
 * another request's call, which ends if that caller goes away.
 */
export const LOG_READS = Object.freeze({ ttlMs: 60_000, max: 256 })
const logReads = new WeakMap() // env -> Map(route key -> { until, b })

/** The roster log's three GET routes (LOG_ROUTES); everything else under the prefix is 404. */
async function logRoute(req, env, p, ip) {
  const archived = LOG_ARCHIVED.exec(p)
  if (req.method !== 'GET' || (p !== LOG_ROUTES.checkpoint && p !== LOG_ROUTES.info && !archived)) return json(404, { error: 'not-found' }, headersFor(p))
  if (!env.ROSTER_LOG) return json(500, { error: 'log' })
  const ask = archived ? { op: 'archived', size: Number(archived[1]) } : { op: p === LOG_ROUTES.info ? 'info' : 'checkpoint' }
  let reads = logReads.get(env)
  if (!reads) logReads.set(env, (reads = new Map()))
  const key = archived ? `archived:${ask.size}` : ask.op, now = Date.now()
  let hit = reads.get(key)
  if (!hit || hit.until <= now) {
    if (!(await ledger(env, ip, 'logRead'))) return json(429, { error: 'rate-limited' })
    const r = await objectIn(env, 'ROSTER_LOG', 'log').fetch('https://log/op', { method: 'POST', body: JSON.stringify(ask) })
    if (r.status !== 200) return json(500, { error: 'log' }) // a failure is never kept
    hit = { until: now + LOG_READS.ttlMs, b: await r.json() }
    if (reads.size >= LOG_READS.max) reads.clear()
    reads.set(key, hit)
  }
  const b = hit.b
  if (ask.op === 'info') return json(200, b)
  if (typeof b.note !== 'string') return json(404, { error: 'not-found' })
  return new Response(b.note, { status: 200, headers: { ...ANY, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'max-age=60' } })
}

/** The sealed audience of a deletion request's challenge (challenge.js). */
const DELETE_AUDIENCE = 'adel'

export { Roster, ObIndex, RosterLog, Backup }

// --- the per-IP ledger ----------------------------------------------------------------
// Keys on HMAC(daySalt, ip); the salt is minted in storage per UTC day and
// yesterday's is deleted with its counters, so no raw IP is ever stored and
// one day's hashes cannot be linked to the next. RETENTION: a day's salt and
// counters are deleted a minute after that day ends (UTC). Minting a day's
// salt only ever brings the alarm FORWARD (a later setAlarm would replace the
// pending purge of the day before, and keep it a whole day longer), and each
// purge re-arms for the newest day still held.

const dayOf = (t) => new Date(t).toISOString().slice(0, 10)
const hourOf = (t) => new Date(t).toISOString().slice(0, 13)
/** When a day's salt and counters are deleted: a minute after the day ends (UTC). */
const purgeAt = (day) => Date.parse(day) + DAY + 60_000

export class Ledger {
  constructor(state) { this.state = state }

  async fetch(req) {
    const { ip, kind } = await req.json()
    const now = Date.now()
    const day = dayOf(now), hour = hourOf(now)
    const s = this.state.storage
    let salt = await s.get(`salt:${day}`)
    if (!salt) {
      salt = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
      await s.put(`salt:${day}`, salt)
      await this.schedule(purgeAt(day))
    }
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const h = [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(String(ip))))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('')
    const cap = LIMITS.ip[kind] ?? 0
    const key = `${kind}:${hour}:${h}`
    const n = ((await s.get(key)) || 0) + 1
    if (n > cap) return Response.json({ ok: false })
    await s.put(key, n)
    return Response.json({ ok: true })
  }

  /** Bring the alarm forward to `t` if it is set later or not at all; never push it back. */
  async schedule(t) {
    const at = await this.state.storage.getAlarm()
    if (at === null || at === undefined || at > t) await this.state.storage.setAlarm(t)
  }

  async alarm() {
    const today = dayOf(Date.now())
    const dead = [], held = []
    for (const k of (await this.state.storage.list()).keys()) {
      const stamp = k.startsWith('salt:') ? k.slice(5) : k.split(':')[1]?.slice(0, 10)
      if (stamp && stamp < today) dead.push(k)
      else if (k.startsWith('salt:')) held.push(stamp)
    }
    for (let i = 0; i < dead.length; i += 128) await this.state.storage.delete(dead.slice(i, i + 128))
    // the days still held (today's): their purge, a minute after each ends
    for (const day of held) await this.schedule(purgeAt(day))
  }
}
