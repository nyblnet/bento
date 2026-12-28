// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// BROWSER CERTIFICATES and their countersign (option G, SD3).
//
// A browser holds a fresh, non-extractable device key W for each ceremony. A
// roster passkey certifies it on the sign-in host by an assertion over the
// kernel's `wdev.` text (kernel/src/devices.ts); this directory checks that
// assertion, logs the enrolment and answers a `watt.`: its countersign, good
// for at most 24 hours and never past 7 days after the ceremony (X4). A peer
// accepts the certificate only beside a current `watt.`, so a browser renews
// it by a `wren.` its device key signs, and once the 7 days are up only a new
// ceremony (a new key) carries on.
//
// The routes (the contract both callers build on):
//
// The sign-in host's, CORS to it alone, and its Origin is required:
//   POST /v1/web/challenge {address} → 200 {nonce, at, rosHash}; 404 no account
//   POST /v1/web/enrol {text, rq, assertion} → 200 {ok: true, wdev: text, watt}
// bento/home's, CORS to it alone, and its Origin is required:
//   POST /v1/home/challenge {address} → 200 {nonce}; 404 no account
//   POST /v1/home/checkin {wren, sig, pin?}
//     → 200 {watt, wattSig, signer, assertion, roster, incidents, pq?}
//       pq: the post-quantum seals over the whole chain and this watt.
//       (pqseal.js), present only while PQ_SEALS is "on"
//     → 403 {error: unknown | revoked | retired | cap, incidents}
//   POST /v1/home/retire/challenge {address}, POST /v1/home/retire {wret, sig}:
//     retiring a browser key (retire.js)
// The sign-in host's own pages (CORS to it alone, its Origin required):
//   POST /v1/web/signin/challenge {} → 200 {nonce}: audience signin, 5 minutes
//   POST /v1/web/signin {nonce, assertion} → 200 {address}: the account a
//     discoverable passkey belongs to, named by the first 32 bytes of its
//     48-byte user handle (the account's storage name). Nothing is logged,
//     mailed or changed but the passkey's signature counter.
//   POST /v1/web/signout/challenge {address} → 200 {nonce, at}; 404 no account
//   POST /v1/web/signout {text, assertion}: text = the kernel's
//     wout.<b64u(address)>.<at>.<nonce> (kernel/src/roster.ts buildWout)
//     → 200 {ok, at, signedAt}; 429 past the account's sign-outs for the day.
//     It signs every browser out as of the moment it is ACCEPTED (`at`), not
//     the time in the signed text (`signedAt`), so a sign-in that finished
//     between the two is caught too. The text and its assertion are the
//     kernel's verifyWout's to check (over the latest ripened head's stored
//     chain, the sign-in host the only origin); the directory spends the
//     challenge before it, and keeps the passkey's signature counter and the
//     per-account limit itself.
//   A sign-in challenge has no account when it is issued, so it is spent in
//   the object of the account the passkey's user handle names: once per
//   account, not once for everyone (an assertion verifies only under its own
//   account). A handle naming no account is refused before anything is
//   written, so a stranger's 32 bytes never create storage.
// Anyone's (CORS *), for a peer holding a certificate:
//   GET /v1/device/status?e=<address>&c=<sha256 of the certificate text>
//     → 200 {state: ok | revoked | retired | cap | unknown, incidents}
//
// The rules, in the order they are applied:
// - A challenge is sealed (challenge.js) for an AUDIENCE (web: an enrolment;
//   home: a renewal; retire: a retirement, retire.js) and for the address, lives 60 seconds, and is spent in
//   the address's object BEFORE any other check, so a failed assertion, a
//   challenge of the other audience, a wrong ceremony time or an unknown key
//   each use it up. Nothing is stored when one is issued, so a stranger who
//   asks for many fills nothing and can push out nobody's challenge; a spent
//   one is kept only for its sweep window (roster.js spentKeepMs). A challenge
//   for another address does not open at all (the seal names the address).
// - Asking for a challenge costs one of the per-IP lookups (the same budget
//   as GET /v1/roster: both answer 404 for an address with no account) and one
//   of that IP's challenges FOR THAT ADDRESS. No limit is shared by everyone
//   who asks about an address: a shared one would let a stranger starve the
//   owner's browsers of renewals.
// - An enrolment names the challenge's own time as its ceremony time (the cap
//   counts from the directory's clock), the LATEST RIPENED roster head (a
//   change still waiting is not a head), and bento/home as the page that
//   asked (rq). Its passkey is an unquarantined member of that head, and the
//   assertion verifies for this rp with the sign-in host as its only origin,
//   with that credential's stored signature counter. The device key must be
//   new: a key enrols once (a fresh key per ceremony).
// - A renewal's `wren.` is verified (the device key signed it) BEFORE its
//   challenge is spent: only the browser that asked knows the challenge, so a
//   refused signature leaves it for that browser. The certificate must be
//   known, unrevoked, made by a passkey that is still an unquarantined member
//   and has been one since the ceremony, and inside its 7 days.
// - `ob` (in the countersign and in the log) is 1 exactly when the enrolment
//   was asked for at bento/home's request: the `rq` the sign-in host reported
//   is bento/home. Every web enrolment's Origin is the sign-in host, so `ob` is
//   never read from Origin. Nothing decides on it; the incident lever filters
//   by it.
// - Revoking (sign out everywhere in browsers; the incident lever) marks
//   every certificate the address holds: its renewals are refused at once, and
//   a peer stops accepting its last countersign when that expires (24 hours at
//   most). A member's sign-out (wout.) is mailed to the address naming that
//   member's passkey, and at most `signoutsPerDay` are accepted per account in
//   any `signoutWindowMs`, whoever signs them and from wherever (security's
//   D-W2 on #962): a stolen member key cannot keep every browser signed out
//   until it is removed. The incident lever is not counted.
// - `incidents` is every published incident record [{id, from, to, inc, sig}]
//   (the directory's clock, ms; `to` null while open): the ones the incident
//   lever stored (lever.js, obindex.js) and any in the INCIDENTS variable (a
//   break-glass for when the lever is off). `inc` is the kernel's signed
//   `inc.` text for the record under the directory's online key, `sig` its
//   signature: apps judge other people's statements by it. A list or a store
//   that does not read is an error: nothing is countersigned under it.
// - While an incident record is OPEN, a new browser enrolment is refused
//   (503 incident), and so is the challenge for one, so nobody is asked for a
//   passkey that cannot work: INCIDENT_ENROL below (D1).
// - A revoked certificate's status says why (`by`): `incident` (the lever,
//   with the incident's id), `signout` (sign out everywhere) or `member` (its
//   passkey was removed, suspended or re-added since the ceremony).
//
// NOT HERE (each its own change): a `dev2.` made by a passkey alone (no native
// origin is measured yet, so no native assertion verifies); retiring the old
// key in the same request as a new ceremony (bento/home retires it by its own
// request instead, retire.js); the mail for a new browser.

import { COUNT_ONLY, oweFirst } from './backup.js'
import { parseDeviceCert, buildWatt, verifyWren, CEREMONY_CAP_MS, WATT_MAX_MS } from '../../../kernel/src/devices.ts'
import { b64uDec, sha256b64u, signStatement } from '../../../kernel/src/statements.ts'
import { parseRos, verifyRosterChain, verifyWout } from '../../../kernel/src/roster.ts'
import { verifyAssertion, statementChallenge } from '../../../kernel/src/webauthn.ts'
import { HOME_ORIGIN, PASSKEY, SIGNIN_ORIGIN } from './passkey.js'
import { signCountOf } from './dirkeys.js'
import { issueChallenge, openChallenge } from './challenge.js'
import { addressKey, normalize } from './address.js'
import { chainOpts, linkOut } from './consent.js'
import { HOME_ROUTES, WEB_ROUTES } from './seam.js'
import { incidentRecords, indexOb, obDayKey, putVarIncident, signIncident } from './obindex.js'
import { retiredAt, retireOp, retireRoute } from './retire.js'
import { deletionRecord } from './deletion.js'
import { floor } from './floor.js'
import { checkinSeals } from './pqseal.js'

/**
 * D1 (security's ruling on #957): while any incident
 * record is open, is a new browser enrolment refused? 'refuse' (the
 * maintainer's ruling, confirmed 2026-12-28) answers 503 {error: 'incident'}
 * to the enrolment and to its challenge, before the challenge is opened, so nothing is stored or countersigned and the
 * challenge is left. 'allow' enrols as before the lever existed.
 */
export const INCIDENT_ENROL = 'refuse' // 'refuse' | 'allow'

const DAY = 86_400_000

export const BROWSER_LIMITS = Object.freeze({
  /** a browser challenge's life: one ceremony or one renewal */
  challengeTtlMs: 60_000,
  /** a certificate past its 7 days is kept this much longer (status answers `cap`), then deleted; its log entry stays */
  keepAfterCapMs: DAY,
  /** at most this many certificates are looked at by each enrolment's sweep */
  sweep: 128,
  /** the most incident records the directory publishes */
  incidentsMax: 256,
  /** a member's sign-outs accepted per account in any window, across every member and IP (security's D-W2 on #962).
   *  The final number is the maintainer's call: the rig reads this constant, so a ruling changes only this line. */
  signoutsPerDay: 3,
  signoutWindowMs: DAY,
})

/** The audiences a browser challenge is sealed for: an enrolment, a renewal, a retirement (retire.js). */
const AUDIENCES = Object.freeze(['web', 'home', 'retire'])
/** The sign-in host's own challenges: a passkey sign-in (no account yet: sealed for everyone) and a sign-out (sealed for the address). 5 minutes, like a roster challenge. */
const SIGNIN_SCOPE = 'signin'

/** The origin a browser route answers CORS to, or null for a route of anyone's. */
export function browserOrigin(path) {
  if (path.startsWith(WEB_ROUTES.prefix)) return SIGNIN_ORIGIN
  if (path.startsWith(HOME_ROUTES.prefix)) return HOME_ORIGIN
  return null
}

/**
 * Open a browser challenge for the address stored under `scope`, whichever
 * audience it was sealed for: the address's object spends it first and only
 * then compares the audience, so a challenge used at the wrong door is gone.
 */
async function openBrowser(env, scope, challenge, now) {
  for (const aud of AUDIENCES) {
    const c = await openChallenge(env.CHALLENGE_KEY, aud, scope, challenge, now, BROWSER_LIMITS.challengeTtlMs)
    if (c) return { ...c, aud }
  }
  return null
}

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/
/** The INCIDENTS variable's records. Throws on anything that does not read. */
function varIncidents(env) {
  const list = JSON.parse(env.INCIDENTS ?? '[]')
  if (!Array.isArray(list) || list.length > BROWSER_LIMITS.incidentsMax) throw new Error('INCIDENTS is not a list')
  return list.map((x) => {
    const ok = x && typeof x === 'object' && Object.keys(x).length === 3 && typeof x.id === 'string' && ID.test(x.id) &&
      Number.isSafeInteger(x.from) && x.from > 0 && (x.to === null || (Number.isSafeInteger(x.to) && x.to > x.from))
    if (!ok) throw new Error('INCIDENTS holds a record that does not read')
    return { id: x.id, from: x.from, to: x.to }
  })
}
/**
 * A variable record is countersigned like the lever's (#1046 review: no
 * countersigned inc. the roster log lacks): issued NOW, the first time the
 * directory signs that window, its i leaf in the log before it is signed, and
 * the signed copy kept in the incidents object (var:<id>), so every later
 * answer serves the same text and the log takes it once. An edited window, or
 * another directory key, is a new record: issued, logged and signed again.
 * A window that ends in the future cannot be issued (its end would follow its
 * issue) and throws, like any record that does not read.
 */
async function signVar(env, x, vars, now) {
  const kept = vars.find((r) => r.id === x.id)
  if (kept && kept.from === x.from && kept.to === x.to && kept.kid === env.DIR_KID) return kept
  const rec = await signIncident(env, { ...x, issuedAt: now })
  return putVarIncident(env, rec)
}
/**
 * The published incident records: the lever's stored ones and the
 * variable's, each with its signed inc. text. Throws on anything that does not
 * read (the store unreachable included, an id in both, and the log refusing a
 * variable record's leaf): an answer is never built on half a list.
 */
export async function incidentsOf(env) {
  const vars = varIncidents(env)
  const { records: all, vars: signed } = await incidentRecords(env)
  const now = Date.now()
  for (const v of vars) {
    if (all.some((r) => r.id === v.id)) throw new Error('an incident id is published twice')
    all.push(await signVar(env, v, signed, now))
  }
  if (all.length > BROWSER_LIMITS.incidentsMax) throw new Error('too many incident records')
  return all.map((r) => ({ id: r.id, from: r.from, to: r.to, inc: r.inc, sig: r.sig }))
}
/** Is any record still open? (D1) */
const anyOpen = (incidents) => incidents.some((i) => i.to === null)

const B64U = /^[A-Za-z0-9_-]+$/
const TEXT_MAX = 2048
const FIELD_MAX = 4096
const field = (v) => typeof v === 'string' && v.length > 0 && v.length <= FIELD_MAX && B64U.test(v)
const hexOf = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const ASSERTION_KEYS = Object.freeze(['authenticatorData', 'clientDataJSON', 'id', 'signature', 'userHandle'])
/** An assertion as the sign-in host sends it: these keys only, base64url fields, the user handle optional. */
const assertionShape = (a) => !!a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).every((f) => ASSERTION_KEYS.includes(f)) &&
  ['id', 'authenticatorData', 'clientDataJSON', 'signature'].every((f) => field(a[f])) &&
  (a.userHandle === undefined || a.userHandle === null || field(a.userHandle))
const when = (t) => new Date(t).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')

/**
 * The browser routes, from the worker. `k` carries the worker's helpers:
 * json(status, body) with this route's headers, ledger(key, kind), roster(email,
 * op, args) and body(req).
 */
export async function browserRoute(req, env, ip, p, k) {
  const { json, ledger, roster, body } = k
  // Origin is hygiene, not the gate (every write is a signature): a call from
  // any other page, or with none, is refused before anything is read
  if (req.headers.get('origin') !== browserOrigin(p)) return json(403, { error: 'origin' })
  const b = await body(req)
  if (!b) return json(400, { error: 'bad-request' })

  if (p === WEB_ROUTES.challenge || p === HOME_ROUTES.challenge) {
    const email = normalize(b.address)
    if (!email) return json(400, { error: 'bad-address' })
    // both answer 404 for an address with no account: the per-IP lookup budget
    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })
    const scope = await addressKey(email)
    // one IP's challenges for one address, enrolments and renewals counted apart
    // (many tabs renewing never use up a new sign-in); never a limit shared by every caller
    const web = p === WEB_ROUTES.challenge
    if (!(await ledger(`${ip}\n${scope}`, web ? 'challengeAddr' : 'challengeAddrHome'))) return json(429, { error: 'rate-limited' })
    const r = await roster(email, 'browserHead', {})
    if (r.status !== 200) return json(r.status, r.body)
    // D1: no passkey is asked for an enrolment that would be refused
    if (web && INCIDENT_ENROL === 'refuse' && anyOpen(await incidentsOf(env))) return json(503, { error: 'incident' })
    const at = Date.now()
    const nonce = await issueChallenge(env.CHALLENGE_KEY, web ? 'web' : 'home', scope, at)
    return json(200, web ? { nonce, at, rosHash: r.body.rosHash } : { nonce })
  }

  if (p === WEB_ROUTES.signinChallenge) {
    if (!(await ledger(ip, 'challenge'))) return json(429, { error: 'rate-limited' })
    return json(200, { nonce: await issueChallenge(env.CHALLENGE_KEY, 'signin', SIGNIN_SCOPE, Date.now()) })
  }

  if (p === WEB_ROUTES.signin) {
    if (!(await ledger(ip, 'complete'))) return json(429, { error: 'rate-limited' })
    const c = await openChallenge(env.CHALLENGE_KEY, 'signin', SIGNIN_SCOPE, b.nonce, Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const as = b.assertion
    const h = as && typeof as === 'object' && field(as.userHandle) ? b64uDec(as.userHandle) : null
    // the handle only ROUTES the request (its first 32 bytes are the account's storage name): membership is the account's own record
    if (!h || h.length !== 48) return json(400, { error: 'assertion' })
    const r = await roster(null, 'browserSignin', { assertion: as, nonce: c.nonce, issued: c.issued, challenge: b.nonce }, hexOf(h.subarray(0, 32)))
    return json(r.status, r.body)
  }

  if (p === WEB_ROUTES.signoutChallenge) {
    const email = normalize(b.address)
    if (!email) return json(400, { error: 'bad-address' })
    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })
    const r = await roster(email, 'browserHead', {})
    if (r.status !== 200) return json(r.status, r.body)
    const at = Date.now()
    return json(200, { nonce: await issueChallenge(env.CHALLENGE_KEY, 'signout', await addressKey(email), at), at })
  }

  if (p === WEB_ROUTES.signout) {
    const parts = typeof b.text === 'string' && b.text.length <= TEXT_MAX ? b.text.split('.') : []
    const raw = parts.length === 4 && parts[0] === 'wout' && /^[1-9][0-9]{0,15}$/.test(parts[2]) ? b64uDec(parts[1]) : null
    let address = null
    try { address = raw ? new TextDecoder('utf-8', { fatal: true }).decode(raw) : null } catch { /* refused below */ }
    if (!address || normalize(address) !== address) return json(400, { error: 'text' })
    if (!(await ledger(ip, 'request'))) return json(429, { error: 'rate-limited' })
    const c = await openChallenge(env.CHALLENGE_KEY, 'signout', await addressKey(address), parts[3], Date.now())
    if (!c) return json(400, { error: 'nonce' })
    const r = await roster(address, 'browserSignout', { text: b.text, assertion: b.assertion, nonce: c.nonce, issued: c.issued, challenge: parts[3], os: req.headers.get('origin') })
    return json(r.status, r.body)
  }

  if (p === WEB_ROUTES.enrol) {
    if (typeof b.text !== 'string' || !b.text.startsWith('wdev.') || b.text.length > TEXT_MAX) return json(400, { error: 'text' })
    // the opener the sign-in host read from the message event: only bento/home may ask
    if (b.rq !== HOME_ORIGIN) return json(400, { error: 'rq' })
    const as = b.assertion
    if (!as || typeof as !== 'object' || Array.isArray(as) ||
      !['id', 'authenticatorData', 'clientDataJSON', 'signature'].every((f) => field(as[f])) ||
      !(as.userHandle === null || as.userHandle === undefined || field(as.userHandle))) return json(400, { error: 'assertion' })
    if (!(await ledger(ip, 'enrol'))) return json(429, { error: 'rate-limited' })
    const c = await parseDeviceCert(b.text)
    if (!c.ok || c.value.kind !== 'wdev' || c.value.via !== 'passkey') return json(400, { error: 'text' })
    const incidents = await incidentsOf(env) // before the challenge is opened: an unreadable list countersigns nothing, and leaves the challenge
    // D1: while an incident is open, no new browser enrolment (before the challenge is opened: nothing stored, the challenge left)
    if (INCIDENT_ENROL === 'refuse' && anyOpen(incidents)) return json(503, { error: 'incident' })
    const ch = await openBrowser(env, await addressKey(c.value.address), c.value.dirNonce, Date.now())
    if (!ch) return json(400, { error: 'nonce' })
    const r = await roster(c.value.address, 'browserEnrol', {
      text: b.text, rq: b.rq, assertion: { id: as.id, authenticatorData: as.authenticatorData, clientDataJSON: as.clientDataJSON, signature: as.signature },
      nonce: ch.nonce, issued: ch.issued, aud: ch.aud, os: req.headers.get('origin'),
    })
    return json(r.status, r.body)
  }

  if (p === HOME_ROUTES.retireChallenge || p === HOME_ROUTES.retire) {
    return retireRoute(p, b, ip, env, k, (scope, challenge) => openBrowser(env, scope, challenge, Date.now()))
  }

  if (p === HOME_ROUTES.checkin) {
    if (typeof b.wren !== 'string' || typeof b.sig !== 'string' || b.wren.length > TEXT_MAX || b.sig.length > FIELD_MAX ||
      !(b.pin === undefined || (typeof b.pin === 'string' && b.pin.length <= 64))) return json(400, { error: 'bad-request' })
    // signed by the device key it names; checked before the challenge is spent
    // (only the browser that asked knows it, so a refused signature leaves it)
    const v = await verifyWren(b.wren, b.sig)
    if (!v.ok) return json(400, { error: 'wren' })
    const scope = await addressKey(v.value.address)
    // Opening the seal stores and spends nothing. Anyone can make a wren. that
    // verifies (its key is its own), so only a check-in carrying a challenge
    // the directory issued for this address is counted, per IP per address: a
    // check-in without one, from someone on the owner's network, never uses up
    // the owner's renewals, and never writes a count at all
    const ch = await openBrowser(env, scope, v.value.challenge, Date.now())
    if (!ch) return json(400, { error: 'nonce' })
    if (!(await ledger(`${ip}\n${scope}`, 'checkin'))) return json(429, { error: 'rate-limited' })
    // after the signature, the challenge and the charge: the records are one
    // global object, which a junk check-in must never reach (security's M3 on
    // #984); before the Roster, where the countersign and the spend are, so an
    // unreadable list still countersigns nothing and leaves the challenge
    const incidents = await incidentsOf(env)
    const r = await roster(v.value.address, 'browserCheckin', { devicePub: v.value.devicePub, pin: b.pin, nonce: ch.nonce, issued: ch.issued, aud: ch.aud })
    return json(r.status, r.status === 200 || r.status === 403 ? { ...r.body, incidents } : r.body)
  }

  return json(404, { error: 'not-found' })
}

/** GET /v1/device/status?e=&c=: a certificate's standing, for any peer. */
export async function deviceStatus(env, ip, url, k) {
  const { json, ledger, roster } = k
  const email = normalize(url.searchParams.get('e') ?? '')
  const c = url.searchParams.get('c') ?? ''
  if (!email || !/^[A-Za-z0-9_-]{43}$/.test(c)) return json(400, { error: 'invalid' })
  if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })
  const incidents = await incidentsOf(env)
  const r = await roster(email, 'browserStatus', { certHash: c })
  return json(r.status, r.status === 200 ? { ...r.body, incidents } : r.body)
}

// --- in the address's object (roster.js hands these ops here) ---------------------

export const BROWSER_OPS = Object.freeze(['browserHead', 'browserEnrol', 'browserCheckin', 'browserStatus', 'browserRevokeAll', 'browserSignin', 'browserSignout', 'browserRetire'])

let signer = null
/**
 * The countersign: a watt. over the certificate, signed with the directory's
 * online key, good for 24 hours and never past 7 days after the ceremony.
 * Throws when the key is not configured, before anything is stored.
 */
/**
 * The account's MAILBOX state, as the countersign carries it (`mb`): 0 while
 * the address is confirmed, else when it went unconfirmed. Every account is
 * confirmed today: the address is proved at setup and nothing yet asks it to
 * be proved again (the mailbox re-proof is its own change, and will store the
 * time here).
 */
async function mailbox(s) {
  const since = await s.get('mbUnconfirmedSince')
  return Number.isSafeInteger(since) && since > 0 ? since : 0
}

async function countersign(env, { certHash, ob, mb, ceremonyAt, now }) {
  if (typeof env.DIR_KEY_JWK !== 'string' || typeof env.DIR_KID !== 'string') throw new Error('DIR_KEY_JWK and DIR_KID are not configured')
  if (!signer || signer.jwk !== env.DIR_KEY_JWK) {
    signer = { jwk: env.DIR_KEY_JWK, key: await crypto.subtle.importKey('jwk', JSON.parse(env.DIR_KEY_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) }
  }
  const expires = Math.min(now + WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)
  const m = Math.min(mb, now)
  floor(env, now, expires, ...(m === 0 ? [] : [m]))
  const text = buildWatt({ certHash, ob, mb: m, loggedAt: now, expires, kid: env.DIR_KID })
  return { text, sig: await signStatement(signer.key, text) }
}

/**
 * A stored certificate's standing: revoked (signed out, the lever, or its
 * passkey removed, suspended or re-added since the ceremony), cap (its 7 days
 * are up) or ok.
 *
 * Every renewal and every status answer reads this, so each case a peer's
 * 24-hour bound depends on (security's A8: the passkey no longer an
 * unquarantined member of the current head, a sign-out everywhere, the
 * account deleted, the lever) refuses here. It fails CLOSED: a head, member
 * list, passkey record or time that is missing or does not read is revoked,
 * never ok. An account with no head (deleted, or never set up) has no member
 * to have certified anything.
 */
async function standing(s, rec, now) {
  // a sign-out (signOutAll) and the lever (lever.js) each mark every
  // certificate they cover, and a sign-out refuses any ceremony begun before
  // it, so the mark is the whole record of either
  if (rec.revokedAt) return 'revoked'
  const head = await s.get('head')
  const m = Array.isArray(head?.members) ? head.members.find((x) => x.pub === rec.signer) : undefined
  if (!m || m.kind !== 'pk' || m.quarantined) return 'revoked'
  const pk = await s.get(`pk:${rec.signer}`)
  // a member since the ceremony: an addedAt or ceremonyAt that is not a time is not proof of it
  if (!pk || !Number.isSafeInteger(pk.addedAt) || !Number.isSafeInteger(rec.ceremonyAt) || pk.addedAt > rec.ceremonyAt) return 'revoked'
  if (now >= rec.ceremonyAt + CEREMONY_CAP_MS) return 'cap'
  return 'ok'
}

/**
 * Why a revoked certificate is revoked, for status and check-in: the lever
 * (with the incident's id), a sign-out everywhere, or its passkey's standing.
 * A mark made before revokedBy existed was a sign-out (nothing else marked).
 */
function revokedWhy(rec) {
  if (!rec.revokedAt) return { by: 'member' }
  return rec.revokedBy === 'incident' ? { by: 'incident', incident: rec.incident } : { by: 'signout' }
}

/**
 * A certificate's standing with its key's retirement (retire.js) in: a
 * retired key reads `retired` unless the certificate is REVOKED, which is
 * the stronger fact for a peer. Nothing that changes `standing` (a suspension
 * undone, the lever) un-retires a key.
 */
async function standingOf(s, pub, rec, now) {
  const st = await standing(s, rec, now)
  return st !== 'revoked' && (await retiredAt(s, pub)) !== null ? 'retired' : st
}

/** The chain as kernel RosterLink objects, from the pinned head (or from setup). */
async function chainFrom(s, pin) {
  // a consent key's proof and a co-sign travel too (consent.js linkOut), so a peer reproduces the wait they skipped
  const links = [...(await s.list({ prefix: 'link:' })).values()].map(linkOut)
  let from = 0
  if (typeof pin === 'string') for (let i = 0; i < links.length; i++) if ((await sha256b64u(links[i].ros)) === pin) from = i
  return links.slice(from)
}

/**
 * Store a passkey's new signature counter, only if the stored one is still
 * the one the assertion was checked against: two assertions with the same
 * counter, checked side by side, can never both be accepted (security's D6 on
 * #953). False when another got there first.
 */
async function storeCount(s, pub, before, count) {
  const rec = await s.get(`pk:${pub}`)
  if (!rec || rec.signCount !== before) return false
  await s.put(`pk:${pub}`, { ...rec, signCount: count }, COUNT_ONLY)
  return true
}

/**
 * What a person is told about their own passkeys, and only in the answer to a
 * sign-in one of them just proved (maintainer, 2026-12-28): every passkey on the
 * account now, with its credential id (so a new one is not offered to a device
 * that has one), when it was added and from where, in the three words the mails
 * use. A record without a date or a word answers null, never a guess. The
 * public roster answer has none of this.
 */
export const OWN_HOW = Object.freeze(['setup', 'browser', 'app']) // the keys of roster.js HOW, which the mails read
async function ownPasskeys(s, head) {
  const list = []
  for (const m of head.members) {
    if (m.kind !== 'pk') continue
    const r = await s.get(`pk:${m.pub}`)
    list.push({
      pub: m.pub, credId: typeof r?.credId === 'string' ? r.credId : null,
      addedAt: Number.isSafeInteger(r?.addedAt) ? r.addedAt : null, how: OWN_HOW.includes(r?.how) ? r.how : null,
    })
  }
  return list
}

/** The credential `credId` as a live, unsuspended passkey member of `head`, with its record; or the refusal. */
async function liveMember(s, head, credId) {
  const pub = head && typeof credId === 'string' ? await s.get(`cid:${credId}`) : undefined
  const m = pub ? head.members.find((x) => x.pub === pub) : undefined
  const rec = pub ? await s.get(`pk:${pub}`) : undefined
  if (!m || m.kind !== 'pk' || !rec) return { error: 'not-member' }
  if (m.quarantined) return { error: 'quarantined' }
  return { pub, rec }
}

/**
 * Sign every browser out as of `at`: each browser certificate made at or
 * before it stops renewing at once, and a ceremony whose challenge was issued
 * by then can no longer finish. A device certificate of an app (dev2.) is not
 * a browser's and is untouched. Logged, and the address is told (roster mail,
 * which no budget holds back). Returns how many certificates it revoked.
 */
async function signOutAll(obj, head, { signedAt, now, by, origin, co }, h) {
  const s = obj.state.storage
  const at = now // the cut-off is when the sign-out is accepted (security's D3 on #953)
  await oweFirst(obj)
  await s.put('signoutAt', Math.max(at, (await s.get('signoutAt')) ?? 0))
  let n = 0
  for (const [key, rec] of await s.list({ prefix: 'wd:' })) {
    if (rec.revokedAt) continue // the cut-off is now: every certificate the address holds was made by then
    await s.put(key, { ...rec, revokedAt: now, revokedBy: 'signout' })
    n++
  }
  await obj.log({ k: 'signout-all', at: now, signedAt: signedAt ?? now, seq: head.seq, pub: by, by, os: origin, rq: '', co, n })
  const address = (await parseRos(head.ros)).value.address
  await h.notify(address, 'Every browser was signed out of your bento/id account', [
    `At ${when(now)} every browser signed in to this bento/id account was signed out${by ? `, by the passkey ${await h.fingerprint(by)}` : ''}.`,
    'From now on no browser can renew its sign-in. Anything a browser already signed can still be accepted for up to 24 hours.',
    'Each browser can sign in again with one of your passkeys. Apps on your devices are not affected.',
  ])
  return n
}

/** Delete the certificates past their 7 days and the keep after it (their log entries stay). */
async function sweep(s, now) {
  const dead = []
  for (const [key, rec] of await s.list({ prefix: 'wd:', limit: BROWSER_LIMITS.sweep })) {
    if (rec.ceremonyAt + CEREMONY_CAP_MS + BROWSER_LIMITS.keepAfterCapMs <= now) dead.push(key, `wh:${rec.certHash}`)
  }
  if (dead.length) await s.delete(dead)
}

/**
 * The answer for a wout. the kernel refused (verifyWout), in the words the
 * sign-in host already reads: a challenge or time that is not this one's is
 * `nonce`; a text that does not read or names another account is `text`; a
 * signer that is not a member, or is suspended, is 403 as liveMember answers
 * it; an assertion's own reason keeps its name; any other proof is `assertion`.
 */
function woutRefusal(reason) {
  if (reason === 'replay' || reason === 'challenge' || reason === 'at') return [400, { error: 'nonce' }]
  if (reason === 'grammar' || reason === 'address') return [400, { error: 'text' }]
  if (reason === 'signer') return [403, { error: 'not-member' }]
  if (reason === 'quarantined') return [403, { error: 'quarantined' }]
  if (typeof reason === 'string' && reason.startsWith('assertion-')) return [400, { error: reason }]
  return [400, { error: 'assertion' }]
}

/**
 * One browser op on the Roster object `obj`. `h.spend` is the object's own
 * spend (roster.js), `h.out` its answer, `h.origin` the request's Origin as
 * logged, `h.notify` its roster mail.
 */
export async function browserOp(obj, a, now, h) {
  const s = obj.state.storage
  const { spend, out } = h

  if (a.op === 'browserHead') {
    // the latest RIPENED head: a change that is due takes effect first, and a waiting one is never a head
    await obj.ripen(now)
    const head = await s.get('head')
    // D-A4: judged after the ripen, so a deletion that came due with no alarm is carried out first and answers deleted
    if (!head) { const deleted = await deletionRecord(s); return deleted ? out(410, { error: 'deleted', deleted }) : out(404, { error: 'not-found' }) }
    return out(200, { rosHash: head.hash })
  }

  if (a.op === 'browserEnrol') {
    if (!(await spend())) return out(400, { error: 'nonce' })
    if (a.aud !== 'web') return out(400, { error: 'nonce' }) // a renewal's challenge, used up here
    // ob = 1 (every web enrolment is asked for at bento/home's request, checked below): indexed for the incident
    // lever before anything is read for it, stored or countersigned, so a failed write fails the enrolment
    // (over-include, never under-include), and every check below reads afresh. Filed under the ISSUE
    // time (a.issued, which spend() checked and which becomes ceremonyAt, or the enrolment is refused),
    // the time the lever judges it by: never this object's clock, which an issuer up to SKEW_MS ahead or
    // a slow delivery can put on another day
    const ak = a.rq === HOME_ORIGIN ? await obj.addressKey() : null
    if (ak) await s.put(obDayKey(a.issued), 1) // noted first, so a deletion takes the account out of this day (deletion.js)
    if (ak) await indexOb(obj.env, a.issued, ak)
    // a ceremony begun before a sign-out everywhere cannot finish after it
    const so = await s.get('signoutAt')
    if (so !== undefined && a.issued <= so) return out(403, { error: 'revoked' })
    const p = await parseDeviceCert(a.text)
    if (!p.ok || p.value.kind !== 'wdev' || p.value.via !== 'passkey') return out(400, { error: 'text' })
    const c = p.value
    if (c.ceremonyAt !== a.issued) return out(400, { error: 'ceremony' })
    await obj.ripen(now)
    const head = await s.get('head')
    if (!head) return out(404, { error: 'not-found' })
    if (c.rosHash !== head.hash) return out(400, { error: 'head' })
    if (a.rq !== HOME_ORIGIN) return out(400, { error: 'rq' })
    const as = a.assertion
    const pub = as && typeof as.id === 'string' ? await s.get(`cid:${as.id}`) : undefined
    const m = pub ? head.members.find((x) => x.pub === pub) : undefined
    if (!m || m.kind !== 'pk' || m.quarantined) return out(403, { error: 'signer' })
    // a fresh key per ceremony; a retired key's certificate may be swept, its retirement never is
    if ((await s.get(`wd:${c.devicePub}`)) || (await retiredAt(s, c.devicePub)) !== null) return out(409, { error: 'device-known' })
    const rec = await s.get(`pk:${pub}`)
    const assertion = { authenticatorData: as.authenticatorData, clientDataJSON: as.clientDataJSON, signature: as.signature }
    const v = await verifyAssertion(assertion, {
      publicKey: pub, challenge: await statementChallenge(a.text), rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: rec?.signCount,
    })
    if (!v.ok) return out(403, { error: 'assertion' })
    const certHash = await sha256b64u(a.text)
    const ob = a.rq === HOME_ORIGIN ? 1 : 0
    await oweFirst(obj) // the backup's list, best effort: a sign-in never waits for it
    // the countersign first: without the key nothing is stored, the counter included
    const w = await countersign(obj.env, { certHash, ob, mb: await mailbox(s), ceremonyAt: c.ceremonyAt, now })
    if (!rec || !(await storeCount(s, pub, rec.signCount, v.value.signCount))) return out(403, { error: 'assertion' })
    await s.put(`wd:${c.devicePub}`, { certHash, signer: pub, assertion, ceremonyAt: c.ceremonyAt, rq: a.rq, ob, loggedAt: now, renewedAt: now, revokedAt: null })
    await s.put(`wh:${certHash}`, c.devicePub)
    await obj.log({ k: 'wdev', at: now, seq: head.seq, pub: c.devicePub, by: pub, os: h.origin, rq: a.rq, co: SIGNIN_ORIGIN })
    await sweep(s, now)
    return out(200, { ok: true, wdev: a.text, watt: w.text })
  }

  if (a.op === 'browserCheckin') {
    if (!(await spend())) return out(400, { error: 'nonce' })
    if (a.aud !== 'home') return out(400, { error: 'nonce' }) // an enrolment's challenge, used up here
    // ripen BEFORE the record is read: a ripen that mails opens the input gate, and a sign-out everywhere
    // or a lever run landing then marks the record; a copy read before it would be written back below
    // over the mark (security's M1 on #1014), and the certificate would renew until its 7 days are up
    await obj.ripen(now)
    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined
    if (!rec) {
      // D-A4: a certificate the account's deletion removed answers deleted, with the record, never unknown;
      // judged after the ripen, which carries out a deletion that came due with no alarm
      const deleted = await deletionRecord(s)
      if (deleted) return out(403, { error: 'deleted', deleted })
      return out(403, { error: (await retiredAt(s, a.devicePub)) !== null ? 'retired' : 'unknown' })
    }
    const st = await standingOf(s, a.devicePub, rec, now)
    if (st !== 'ok') return out(403, { error: st, ...(st === 'revoked' ? revokedWhy(rec) : {}) })
    const w = await countersign(obj.env, { certHash: rec.certHash, ob: rec.ob, mb: await mailbox(s), ceremonyAt: rec.ceremonyAt, now })
    // the post-quantum seals (pqseal.js), only while PQ_SEALS is on: over the WHOLE chain from seq 0 and this watt.,
    // made before anything is stored, so a seal key that is missing or broken renews nothing
    const pq = await checkinSeals(obj.env, [...(await s.list({ prefix: 'link:' })).values()].map((l) => l.rip), w.text)
    await s.put(`wd:${a.devicePub}`, { ...rec, renewedAt: now }, COUNT_ONLY)
    return out(200, { watt: w.text, wattSig: w.sig, signer: rec.signer, assertion: rec.assertion, roster: await chainFrom(s, a.pin), ...(pq ? { pq } : {}) })
  }

  if (a.op === 'browserStatus') {
    await obj.ripen(now) // before the record is read, as at check-in: a mark made during the ripen's mail is seen
    const pub = typeof a.certHash === 'string' ? await s.get(`wh:${a.certHash}`) : undefined
    const rec = pub ? await s.get(`wd:${pub}`) : undefined
    if (!rec) { const deleted = await deletionRecord(s); return out(200, deleted ? { state: 'deleted', deleted } : { state: 'unknown' }) } // D-A4, after the ripen
    const st = await standingOf(s, pub, rec, now)
    return out(200, st === 'revoked' ? { state: st, ...revokedWhy(rec) } : { state: st })
  }

  if (a.op === 'browserRevokeAll') {
    // what a member's sign-out does once its statement exists (browserSignout), and the incident lever for one address
    const head = await s.get('head')
    if (!head) return out(404, { error: 'not-found' })
    const signedAt = Number.isSafeInteger(a.signedAt) && a.signedAt > 0 ? a.signedAt : now
    return out(200, { at: now, signedAt, revoked: await signOutAll(obj, head, { signedAt, now, by: typeof a.by === 'string' ? a.by : '', origin: h.origin, co: '' }, h) })
  }

  if (a.op === 'browserRetire') return retireOp(obj, a, now, h)

  if (a.op === 'browserSignin') {
    // a handle naming no account: refused before anything is written (no storage for a stranger's 32 bytes)
    if (!(await s.get('head'))) return out(403, { error: 'not-member' })
    // the challenge is spent first, in the object the user handle names
    if (!(await spend())) return out(400, { error: 'nonce' })
    const as = a.assertion
    if (!assertionShape(as)) return out(400, { error: 'assertion' })
    await obj.ripen(now)
    const head = await s.get('head')
    const who = await liveMember(s, head, as.id)
    if (who.error) return out(403, { error: who.error })
    const v = await verifyAssertion({ authenticatorData: as.authenticatorData, clientDataJSON: as.clientDataJSON, signature: as.signature }, {
      publicKey: who.pub, challenge: b64uDec(a.challenge) ?? new Uint8Array(0), rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: who.rec.signCount,
    })
    if (!v.ok) return out(400, { error: `assertion-${v.reason}` })
    if (!(await storeCount(s, who.pub, who.rec.signCount, v.value.signCount))) return out(400, { error: 'assertion-sign-count' })
    return out(200, { address: (await parseRos(head.ros)).value.address, passkeys: await ownPasskeys(s, head) })
  }

  if (a.op === 'browserSignout') {
    // spent here, first: the kernel is then told it spends (one verifier, no second check beside it)
    if (!(await spend())) return out(400, { error: 'nonce' })
    await obj.ripen(now)
    const head = await s.get('head')
    if (!head) return out(404, { error: 'not-found' })
    const as = a.assertion
    if (!assertionShape(as)) return out(400, { error: 'assertion' })
    const who = await liveMember(s, head, as.id)
    if (who.error) return out(403, { error: who.error })
    const count = signCountOf(as)
    if (count === null) return out(400, { error: 'assertion' })
    const chain = await verifyRosterChain(await chainFrom(s), chainOpts(obj.env, now)) // the chain as a peer verifies it, consent keys included
    if (!chain.ok) throw new Error(`the stored chain does not verify: ${chain.reason}`) // never: the directory countersigned every link
    const v = await verifyWout(a.text, who.pub, { assertion: { authenticatorData: as.authenticatorData, clientDataJSON: as.clientDataJSON, signature: as.signature } }, {
      roster: chain.value, challenge: a.challenge, challengeAt: a.issued, spend: () => true, rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], now,
    })
    if (!v.ok) return out(...woutRefusal(v.reason))
    // D6: the kernel's proof does not compare signature counters; the directory does, and stores it over the one it read
    if ((count !== 0 || who.rec.signCount !== 0) && count <= who.rec.signCount) return out(400, { error: 'assertion-sign-count' })
    if (!(await storeCount(s, who.pub, who.rec.signCount, count))) return out(400, { error: 'assertion-sign-count' })
    // a few per account a day, whoever signs and from wherever: counted only once a member's assertion verified
    const recent = ((await s.get('signouts')) ?? []).filter((t) => Number.isSafeInteger(t) && t > now - BROWSER_LIMITS.signoutWindowMs)
    if (recent.length >= BROWSER_LIMITS.signoutsPerDay) return out(429, { error: 'rate-limited' })
    await s.put('signouts', [...recent, now])
    await signOutAll(obj, head, { signedAt: v.value.at, now, by: who.pub, origin: h.origin, co: SIGNIN_ORIGIN }, h)
    return out(200, { ok: true, at: now, signedAt: v.value.at })
  }

  return out(400, { error: 'bad-op' })
}
