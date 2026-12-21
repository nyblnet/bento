// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A stand-in for the bento/id directory's browser routes, for the rigs, built
// on the kernel's own builders and verifiers. It is the CONTRACT the
// directory's routes must match (server/directory), until they exist:
//
// The sign-in host's routes (CORS to https://signin.id.bento.page alone; the
// request's Origin must be that host):
//
//   POST /v1/web/challenge { address }
//     → 200 { nonce, at, rosHash }: a single-use challenge (16-64 bytes,
//       base64url) bound to the account and to the web audience; `at` is the
//       directory's time for it, which the certificate names as its ceremony
//       time; rosHash is sha256 of the account's current roster head.
//     → 404 { error: 'not-found' } for an address with no account.
//   POST /v1/web/enrol { text, rq, assertion{ id, userHandle?, authenticatorData, clientDataJSON, signature } }
//     → 200 { ok: true, wdev: text, watt }. In this order: `text` parses as the
//       kernel's wdev. via passkey; its dirNonce is SPENT first (a known,
//       unspent web challenge under 60 s old); its address is the challenge's;
//       its ceremonyAt is exactly the challenge's `at`; its rosHash is the
//       current head; rq is https://home.bento.page; the credential id names a
//       passkey that is an unquarantined member of that head; the assertion
//       verifies (kernel verifyAssertion: rp id.bento.page, origins exactly the
//       sign-in host). Then it logs { os: the request's Origin, rq, devicePub },
//       stores the certificate with its signer and assertion, and answers a
//       watt.: loggedAt now, expires min(now + 24 h, ceremonyAt + 7 days), and
//       ob = 1 exactly when the enrolment was made at bento/home's request
//       (the logged rq is https://home.bento.page, as the sign-in host
//       reported it). Every web enrolment's Origin is the sign-in host, so ob
//       is never read from Origin. No verifier decides anything on ob.
//       mb is the account's mailbox state at that moment: 0 while the address
//       is confirmed, else the time it went unconfirmed (≤ loggedAt). Read
//       from the account, never defaulted: here `mailbox` (address → mb),
//       where an account not listed is confirmed.
//     → 503 { error: 'incident' } (the real directory, SD5) while any incident
//       record is open: browser sign-ins are paused, and the challenge route
//       above answers the same. Nothing is stored and the challenge is left.
//       (INCIDENT_ENROL in server/directory/src/browsers.js; the maintainer's
//       call, D1.) This stub does not model it.
//
// bento/home's routes (CORS to https://home.bento.page alone; Origin must be it):
//
//   POST /v1/home/challenge { address } → 200 { nonce }: single use, home audience.
//   POST /v1/home/checkin { wren, sig, pin? }
//     wren. verified by the kernel (verifyWren) under the device key it names;
//     its challenge spent first (home audience, the same address). Then:
//     → 403 { error: 'unknown', incidents } no certificate for that key;
//     → 403 { error: 'revoked', incidents } the key was revoked (the lever,
//       or "sign out everywhere");
//     → 403 { error: 'retired', incidents } the key retired itself (below);
//     → 403 { error: 'cap', incidents } at or past ceremonyAt + 7 days;
//     → 200 { watt, wattSig, signer, assertion, roster, incidents }: a fresh
//       watt. (as above) and the directory's signature over it, the certificate's
//       signer and assertion as stored, and the roster as kernel RosterLink
//       objects starting AT the pinned head (or at setup without a pin, or
//       with a pin that is not a head of this account). With `pq` set, also
//       `pq`: the post-quantum seals the REAL directory makes at a check-in
//       (server/directory/src/pqseal.js checkinSeals: over the account's
//       whole chain from seq 0 and this watt.), under pq.env.
//   POST /v1/home/retire/challenge { address } → 200 { nonce }: single use, retire audience.
//   POST /v1/home/retire { wret, sig }
//     wret. WITHOUT a successor, verified by the kernel (verifyWret) under the
//     OLD key it names, before its challenge is spent (retire audience, the
//     same address); a successor form → 400 successor. Then:
//     → 403 { error: 'unknown' } not a browser key enrolled for that address;
//     → 200 { ok: true, retiredAt }: every later check-in by that key is
//       403 retired (a key already retired: the first time).
//   A DELETED account (D-A4, server/directory/src/deletion.js deletedAnswer):
//   both challenges answer 410 { error: 'deleted', deleted: { text, sig } },
//   a check-in whose challenge was issued before the deletion answers 403
//   with the same body (its nonce spent first), and a retirement 403 unknown
//   (the certificates are gone). `deleted` is the kernel's rdel. text
//   (kernel/src/roster.ts buildRdel / verifyDeletion) under a directory key.
//   Never 404 or 'unknown' for the challenges: those are an address that never
//   had an account. Here: deleteAccount(address) / restoreAccount(address).
//   `incidents` is every published incident record, [{ id, from, to }]
//   (directory clock, ms; `to` null while open). bento/home honours them.
//   The real directory (SD5) adds `inc` and `sig` to each: the kernel's inc.
//   text (kernel/src/devices.ts verifyInc) under a directory key, for judging
//   other people's statements; {id, from, to} keep their meaning. A 403
//   'revoked' also carries `by` ('incident' with `incident`: the id, 'signout'
//   or 'member'), as does the status route's 'revoked'.
//
// Every body is JSON sent as text/plain (a simple request, no preflight).
//
// `hostile` switches make it misbehave the ways a rig row must catch.

import { parseDeviceCert, buildWatt, verifyWren, verifyWret, CEREMONY_CAP_MS, WATT_MAX_MS } from '../../kernel/src/devices.ts'
import { b64uEnc, sha256b64u, signStatement } from '../../kernel/src/statements.ts'
import { parseRos, buildRdel, accountNameOf, DELETE_WAIT_MS } from '../../kernel/src/roster.ts'
import { verifyAssertion, statementChallenge } from '../../kernel/src/webauthn.ts'
import { checkinSeals } from '../../server/directory/src/pqseal.js'

export const HOME = 'https://home.bento.page'
export const SIGNIN = 'https://signin.id.bento.page'
const CHALLENGE_MS = 60_000

/**
 * accounts: Map address → RosterLink[] (from setup); credentials: Map
 * credential id (base64url) → passkey pub; key: { kid, key } signs watts;
 * now(): the directory's clock; pq: { env } with the directory's PQ_SEALS,
 * DIR_PQ_KEY and DIR_PQ_KID (a row may set pq.env to null: no seals).
 */
export function directoryStub({ accounts, credentials, key, now, pq = { env: null } }) {
  const nonces = new Map()
  const certs = new Map()          // devicePub → { cert, signer, assertion, ceremonyAt, address }
  const revoked = new Set()
  const retired = new Map()        // devicePub → retiredAt
  const mailbox = new Map()        // address → mb: absent = confirmed (0), else when it went unconfirmed
  const incidents = []
  const log = []
  const hostile = {}               // { watt48h, rogue: { kid, key, links } }
  const deleted = new Map()        // address → { text, sig }: the account's rdel. record; its chain no longer answers

  const fresh = () => b64uEnc(crypto.getRandomValues(new Uint8Array(24)))
  const head = async (address) => {
    if (deleted.has(address)) return null
    const links = accounts.get(address)
    if (!links) return null
    const last = links[links.length - 1]
    const h = await parseRos(last.ros)
    return { links, hash: await sha256b64u(last.ros), members: h.ok ? h.value.members : [] }
  }
  const spend = (n, aud, address) => {
    const c = nonces.get(n)
    if (!c || c.spent) return false
    c.spent = true
    return c.aud === aud && c.address === address && now() - c.at <= CHALLENGE_MS && c
  }
  const watt = async (c, signer = key) => {
    const t = now()
    const expires = hostile.watt48h ? t + 2 * WATT_MAX_MS : Math.min(t + WATT_MAX_MS, c.ceremonyAt + CEREMONY_CAP_MS)
    const text = buildWatt({ certHash: await sha256b64u(c.cert), ob: c.rq === HOME ? 1 : 0, mb: mailbox.get(c.address) ?? 0, loggedAt: t, expires, kid: signer.kid })
    return { text, sig: await signStatement(signer.key, text) }
  }

  async function handle({ method, path, origin, body }) {
    const web = path.startsWith('/v1/web/'), home = path.startsWith('/v1/home/')
    const headers = { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', vary: 'Origin',
      'access-control-allow-origin': web ? SIGNIN : home ? HOME : '*' }
    const out = (status, b) => ({ status, headers, body: JSON.stringify(b) })
    if (method !== 'POST') return out(404, { error: 'not-found' })
    if ((web && origin !== SIGNIN) || (home && origin !== HOME)) return out(403, { error: 'origin' })
    let b
    try { b = JSON.parse(body || '{}') } catch { return out(400, { error: 'bad-request' }) }
    if (!b || typeof b !== 'object') return out(400, { error: 'bad-request' })

    if (path === '/v1/web/challenge' || path === '/v1/home/challenge' || path === '/v1/home/retire/challenge') {
      if (deleted.has(b.address)) return out(410, { error: 'deleted', deleted: deleted.get(b.address) })
      const h = await head(b.address)
      if (!h) return out(404, { error: 'not-found' })
      const nonce = fresh(), at = now()
      const aud = web ? 'web' : path === '/v1/home/challenge' ? 'home' : 'retire'
      nonces.set(nonce, { aud, address: b.address, at, spent: false })
      log.push({ k: `${aud}-challenge`, address: b.address, origin })
      return out(200, web ? { nonce, at, rosHash: h.hash } : { nonce })
    }

    if (path === '/v1/web/enrol') {
      const p = await parseDeviceCert(b.text)
      if (!p.ok || p.value.kind !== 'wdev' || p.value.via !== 'passkey') return out(400, { error: 'text' })
      const c = p.value
      const n = spend(c.dirNonce, 'web', c.address)
      if (!n) return out(400, { error: 'nonce' })
      if (c.ceremonyAt !== n.at) return out(400, { error: 'ceremony' })
      const h = await head(c.address)
      if (!h || c.rosHash !== h.hash) return out(400, { error: 'head' })
      if (b.rq !== HOME) return out(400, { error: 'rq' })
      const a = b.assertion
      const signer = a && credentials.get(a.id)
      if (!signer || !h.members.some((m) => m.kind === 'pk' && m.pub === signer && !m.quarantined)) return out(403, { error: 'signer' })
      const assertion = { authenticatorData: a.authenticatorData, clientDataJSON: a.clientDataJSON, signature: a.signature }
      const v = await verifyAssertion(assertion, { publicKey: signer, challenge: await statementChallenge(b.text), rpId: 'id.bento.page', origins: [SIGNIN] })
      if (!v.ok) return out(403, { error: 'assertion' })
      const rec = { cert: b.text, signer, assertion, ceremonyAt: c.ceremonyAt, address: c.address, rq: b.rq }
      certs.set(c.devicePub, rec)
      log.push({ k: 'enrol', os: origin, rq: b.rq, W: c.devicePub, kx: c.kx, label: c.label, address: c.address, at: now() })
      return out(200, { ok: true, wdev: b.text, watt: (await watt(rec)).text })
    }

    if (path === '/v1/home/checkin') {
      const v = await verifyWren(b.wren, b.sig)
      if (!v.ok) return out(400, { error: 'wren' })
      if (!spend(v.value.challenge, 'home', v.value.address)) return out(400, { error: 'nonce' })
      if (deleted.has(v.value.address)) {
        log.push({ k: 'checkin', W: v.value.devicePub, pin: b.pin ?? null, at: now(), known: false, deleted: true })
        return out(403, { error: 'deleted', deleted: deleted.get(v.value.address) })
      }
      const rec = certs.get(v.value.devicePub)
      log.push({ k: 'checkin', W: v.value.devicePub, pin: b.pin ?? null, at: now(), known: !!rec })
      if (!rec || rec.address !== v.value.address) return out(403, { error: 'unknown', incidents })
      if (revoked.has(v.value.devicePub)) return out(403, { error: 'revoked', incidents })
      if (retired.has(v.value.devicePub)) return out(403, { error: 'retired', incidents })
      if (now() >= rec.ceremonyAt + CEREMONY_CAP_MS) return out(403, { error: 'cap', incidents })
      const r = hostile.rogue
      const links = r ? r.links : accounts.get(rec.address)
      let from = 0
      if (typeof b.pin === 'string') for (let i = 0; i < links.length; i++) if ((await sha256b64u(links[i].ros)) === b.pin) from = i
      const w = await watt(rec, r ? { kid: r.kid, key: r.key } : key)
      const seals = pq.env ? await checkinSeals(pq.env, links.map((l) => l.rip), w.text) : null
      return out(200, { watt: w.text, wattSig: w.sig, signer: rec.signer, assertion: rec.assertion, roster: links.slice(from), incidents,
        ...(r ? { keys: { [r.kid]: r.pub } } : {}), ...(seals ? { pq: seals } : {}) })
    }
    if (path === '/v1/home/retire') {
      const v = await verifyWret(b.wret, b.sig)
      log.push({ k: 'retire', W: v.ok ? v.value.oldPub : null, ok: v.ok, successor: v.ok ? v.value.newPub : null, at: now() })
      if (!v.ok) return out(400, { error: 'wret' })
      if (v.value.newPub !== null) return out(400, { error: 'successor' })
      if (!spend(v.value.dirNonce, 'retire', v.value.address)) return out(400, { error: 'nonce' })
      const rec = certs.get(v.value.oldPub)
      if (!rec || rec.address !== v.value.address || deleted.has(v.value.address)) return out(403, { error: 'unknown' })
      if (!retired.has(v.value.oldPub)) retired.set(v.value.oldPub, now())
      return out(200, { ok: true, retiredAt: retired.get(v.value.oldPub) })
    }
    return out(404, { error: 'not-found' })
  }

  /**
   * Delete an account, as the directory carries out a member's deletion: the
   * rdel. record names its last head, asked for DELETE_WAIT_MS before now,
   * signed by `signer` (default: the stub's own key). Answers the record.
   */
  async function deleteAccount(address, { signer = key, requestedAt, deletedAt } = {}) {
    const links = accounts.get(address)
    const last = links[links.length - 1]
    const h = await parseRos(last.ros)
    const t = deletedAt ?? now()
    const text = buildRdel({ accountName: b64uEnc(await accountNameOf(address)), lastHeadHash: await sha256b64u(last.ros), lastSeq: h.value.seq,
      requestedAt: requestedAt ?? t - DELETE_WAIT_MS, deletedAt: t, by: 'm', kid: signer.kid })
    const rec = { text, sig: await signStatement(signer.key, text) }
    deleted.set(address, rec)
    log.push({ k: 'deleted', address, at: t })
    return rec
  }
  const restoreAccount = (address) => { deleted.delete(address) }

  return { handle, certs, revoked, retired, incidents, log, hostile, nonces, mailbox, deleted, deleteAccount, restoreAccount, pq }
}
