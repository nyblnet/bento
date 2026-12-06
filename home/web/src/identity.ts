// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The bento/id agent of bento/home in your browser: the browser device key W
// and its key-agreement key kx, the certificate a passkey gave them, and the
// directory's countersign that keeps it in force.
//
// This page runs NO WebAuthn. The passkeys belong to rp id.bento.page, which
// home.bento.page cannot use, and every ceremony happens on the sign-in host
// (server/signin): this page opens it and sends exactly one request,
// { t: 'enrol', W, kx, label }, and the host answers { t: 'enrolled', wdev, watt }.
// Nor does it ever call the WebAuthn Signal API, with any list.
//
// The rules, each with a rig row and a mutant (scripts/test-home-web-identity.mjs):
//
//   - W (ECDSA P-256) and kx (ECDH P-256) are made non-extractable, and made
//     FRESH at every ceremony: a key this page made yesterday is never
//     certified again. A held key that can be exported is not ours: dropped.
//     There is no account scalar, no PRF output, no key blob and no code.
//   - Nothing is believed until the kernel's verifiers accept it: the roster
//     chain (verifyRosterChain) under the directory keys this build pins, and
//     the certificate with its countersign (verifyDevice), which also enforces
//     the 24-hour countersign and the 7-day cap from the original ceremony.
//     Never a key the network offers.
//   - The certificate must be for exactly the keys and label this page sent,
//     and "Confirm it's you" must not switch accounts.
//   - The countersign is renewed by a check-in signed by W itself (`wren.`),
//     on load and every hour, inside the 7-day cap. A day before the cap the
//     page asks the person to confirm it's them: a fresh ceremony, fresh keys.
//   - An incident record that covers this key's ceremony, or the directory
//     saying the key is revoked or retired, ends the sign-in here: the keys are
//     deleted, and only a new ceremony signs this browser in again.
//   - The directory saying the ACCOUNT was deleted (D-A4: 410, or 403 from a
//     check-in, with error 'deleted' and the directory's signed rdel. record)
//     ends it the same way, and the page shows the account as deleted. The
//     record must verify (kernel verifyDeletion) under the pinned keys against
//     the head this browser pinned; a 404, another 403, a bare 410 (a retired
//     route's 'gone') or a 'deleted' without a record that verifies is never
//     read as deleted. Nothing is retried, retired or enrolled after it: the
//     page makes no further request for that sign-in, and only the person's
//     own Sign in starts again.
//   - A key this page stops keeping is RETIRED at the directory (the kernel's
//     `wret.` without a successor, signed by W itself, on a /v1/home route,
//     never through the sign-in host): at a sign-out, when a held key turns
//     out unsound and is dropped, and after a new ceremony replaces it. A copy
//     of W taken earlier then dies with its last countersign (24 hours at
//     most). It is best effort and never waited for: the local forget comes
//     first, and a network failure changes nothing here.
//   - Replies count only from the window this page opened, at the sign-in
//     host's origin; the request goes only to that literal origin.
//
// For documents (an identity-port build only: idport.ts), the agent also
// answers who is signed in (publicIdentity: the address, the account anchor,
// W, and the proof a peer checks offline) and signs a routine statement with W
// (signRoutine), within the routine session's limits (security ruling ID3, A11):
// refused with 'reauth' an hour after the last signature, a day after the
// ceremony, or when this browser's clock reads earlier than it already has, or
// than the directory's last countersign (5 minutes' skew).
// "Confirm it's you" is the re-authentication: a new ceremony, a new W, a new
// session. The person's consent is the library's (consent.ts), never this file's.

import { verifyRosterChain, verifyDeletion, accountAnchor, ROSTER_RP_ID, ROSTER_WEB_ORIGINS, type RosterLink } from '../../../kernel/src/roster.ts'
import { G_VOUCHER, type PqSeal, type PublicIdentity, type SignResult } from '../../../kernel/src/identity.ts'
import { parseProof } from '../../../kernel/src/identityport.ts'
import { verifyDevice, parseDeviceCert, parseWatt, buildWren, buildWret, CEREMONY_CAP_MS, type DeviceProof } from '../../../kernel/src/devices.ts'
import { b64uEnc, sha256b64u, signStatement } from '../../../kernel/src/statements.ts'
import type { Assertion } from '../../../kernel/src/webauthn.ts'
// bento/id's origins, written once (scripts/test-id-origins.mjs pins every other copy to them)
import * as ID_ORIGINS from '../../../scripts/lib/id-origins.mjs'

declare const __DIRECTORY_KEYS__: Record<string, string>

/** The sign-in host: the only web origin that runs ceremonies (a constant, never from a message or the URL). */
export const SIGNIN_ORIGIN: string = ID_ORIGINS.SIGNIN_ORIGIN
/** The directory. */
export const DIRECTORY: string = ID_ORIGINS.DIRECTORY_ORIGIN
/** The directory's signing keys, by kid, pinned in this build. */
const DIR_KEYS: Readonly<Record<string, string>> = Object.freeze({ ...__DIRECTORY_KEYS__ })

const HOUR = 3_600_000
/**
 * The routine session (§2e (B), security ruling ID3 A11): a signature is refused
 * ('reauth') at IDLE ms after the last one (or the ceremony) and at OVERALL ms
 * after the ceremony, until "Confirm it's you". One pair, the AAL2 defaults
 * every host uses (home/desktop agent.rs, home/android RoutineGate.kt).
 */
export const SIGN_LIMITS = Object.freeze({ idleMs: HOUR, overallMs: 24 * HOUR })
/** How far this browser's clock may read behind the directory's before signing stops. */
export const CLOCK_SKEW_MS = 5 * 60_000
/** "Confirm it's you" is asked this long before the 7-day cap, so a sign-in never lapses mid-week. */
export const CONFIRM_BEFORE_MS = 24 * HOUR
/** How often an open page checks in. */
export const CHECKIN_EVERY_MS = HOUR
/** How long a ceremony may take before this page stops waiting for the sign-in window. */
const CEREMONY_MS = 15 * 60_000

export const ROUTES = Object.freeze({
  /** POST { address } → 200 { nonce }: a single-use challenge for a wren. */
  challenge: '/v1/home/challenge',
  /**
   * POST { wren, sig, pin? } → 200 { watt, wattSig, signer, assertion, roster, incidents, pq? },
   * or 403 { error: 'revoked' | 'retired' | 'cap' | 'unknown', incidents },
   * or 403 { error: 'deleted', deleted: { text, sig } } (the account was deleted; the challenge above answers 410 with the same body).
   */
  checkin: '/v1/home/checkin',
  /** POST { address } → 200 { nonce }: a single-use challenge for a wret. */
  retireChallenge: '/v1/home/retire/challenge',
  /** POST { wret, sig } → 200 { ok, retiredAt }: W retires itself; its renewals are refused from then on. */
  retire: '/v1/home/retire',
})

// --- what this page holds -----------------------------------------------------------

/** What is kept in this origin's IndexedDB. The private keys cannot be exported. */
export interface Held {
  v: 1
  address: string
  label: string
  W: CryptoKeyPair
  kx: CryptoKeyPair
  Wpub: string
  kxPub: string
  /** the wdev. text, the passkey that asserted, and its assertion */
  cert: string
  signer: string
  assertion: Assertion
  /** the directory's current countersign and its signature */
  watt: string
  wattSig: string
  ceremonyAt: number
  expires: number
  /** the roster links last verified, and the pin they start from (absent: from setup) */
  roster: RosterLink[]
  pin?: string
  /** the roster chain FROM SEQ 0 (verified), for the proof a peer checks: absent on a record an older page wrote, until a check-in fetches it */
  chain0?: RosterLink[]
  /** the directory's post-quantum seals (kernel pqseal.ts) from the SAME check-in as `watt` and `chain0`: over
   *  that chain and that watt., carried in the proof unchecked (a peer checks them). Absent while the directory
   *  sends none, and dropped whenever a check-in brings none or `chain0` is not renewed with them. */
  pq?: PqSeal[]
}

/** The routine session's clock, kept with the sign-in (one per W): the last signature and the latest time this browser has read. */
export interface SignClock { v: 1; Wpub: string; last: number; mark: number }

/** Why a sign-in ended (what the page then shows). 'deleted': the account itself was deleted. */
export type Ended = 'expired' | 'revoked' | 'incident' | 'invalid' | 'deleted'

/** A record the directory signed, as it sent it. */
export interface SignedRecord { text: string; sig: string }

/**
 * Remembered after a sign-in ends, so "Confirm it's you" knows whose sign-in it
 * was. A deletion keeps the directory's rdel. record it was judged on (verified
 * under the pinned keys before it was written), and the account anchor of the
 * sign-in it ended (from its verified chain from seq 0, when it held one), so
 * the resolver can say the OWN account was deleted (ownAccount).
 */
export interface Last { v: 1; address: string; why: Ended; deleted?: SignedRecord; anchor?: string }

/**
 * Every tab of the library shares this store. A write that follows a check-in
 * names the record it was made from (`expect`, its Wpub): it happens only if
 * that record is still the one stored, checked and written in ONE transaction,
 * and answers false otherwise. Without `expect` (a ceremony's result, a
 * person's Sign out) it writes whatever is there.
 */
export interface Store {
  get(): Promise<{ held: Held | null; last: Last | null }>
  put(held: Held, expect?: string): Promise<boolean>
  end(last: Last | null, expect?: string): Promise<boolean>
  /** the routine session's clock (absent: memory only) */
  getClock?(): Promise<SignClock | null>
  putClock?(c: SignClock): Promise<void>
}

export type Status =
  | { kind: 'none' }
  | { kind: 'signed-in'; address: string; label: string; expires: number; capAt: number; confirm: boolean }
  | { kind: 'ended'; address: string; why: Ended }

export type Outcome = { ok: true } | { ok: false; reason: string }

/** An incident the directory published: every key whose ceremony is not after `to` starts again. */
export interface Incident { id?: unknown; from?: unknown; to?: unknown }

const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): v is string => typeof v === 'string'

/**
 * Does an incident record end a key made at `ceremonyAt`? A key made before the
 * window closed sat in this browser's storage while the hostile code may have
 * run, so it starts again. A record this page cannot read ends it too (fail
 * closed: the cost is one "Confirm it's you").
 */
export function covers(i: unknown, ceremonyAt: number): boolean {
  if (!isObj(i)) return true
  if (i.to === null) return true                      // still open
  if (!Number.isSafeInteger(i.to)) return true
  return ceremonyAt <= (i.to as number)
}

/** A short label for this browser, as the certificate carries it ("Chrome on macOS"). At most 40 characters. */
export function browserLabel(ua = navigator.userAgent): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}

const raw = async (k: CryptoKey) => b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k)))

/** Fresh, non-extractable W and kx. */
async function freshKeys() {
  const W = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) as CryptoKeyPair
  const kx = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as CryptoKeyPair
  return { W, kx, Wpub: await raw(W.publicKey), kxPub: await raw(kx.publicKey) }
}

/** A held record is ours only if its private keys cannot leave this browser and its public halves are what it says. */
async function keysSound(h: Held): Promise<boolean> {
  try {
    const ok = (p: CryptoKeyPair, alg: string, use: string) =>
      p && p.privateKey instanceof CryptoKey && p.publicKey instanceof CryptoKey &&
      p.privateKey.extractable === false && p.privateKey.algorithm.name === alg &&
      (p.privateKey.algorithm as EcKeyAlgorithm).namedCurve === 'P-256' && p.privateKey.usages.length === 1 && p.privateKey.usages[0] === use
    if (!ok(h.W, 'ECDSA', 'sign') || !ok(h.kx, 'ECDH', 'deriveBits')) return false
    return (await raw(h.W.publicKey)) === h.Wpub && (await raw(h.kx.publicKey)) === h.kxPub
  } catch { return false }
}

// --- the network ----------------------------------------------------------------------

type Net = (url: string, init?: RequestInit) => Promise<Response>

async function post(net: Net, route: string, body: unknown): Promise<{ status: number; body: unknown } | null> {
  try {
    const r = await net(DIRECTORY + route, {
      method: 'POST',
      // JSON as text/plain: a simple request, no preflight; the directory parses the body as JSON
      body: JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    let b: unknown = null
    try { b = await r.json() } catch { /* not JSON: no body */ }
    return { status: r.status, body: b }
  } catch { return null }
}

/** What a check-in brought back, before verification. */
interface Answer { watt: string; wattSig: string; signer: string; assertion: Assertion; roster: RosterLink[]; incidents: unknown[]; pq?: unknown }

/**
 * Does this answer SAY the account was deleted (D-A4)? 410 or 403, with error
 * 'deleted'. Saying is not proving: deletionOf then verifies the record. A
 * 404, any other 403, and a retired route's 410 { error: 'gone' } do not say it.
 */
function saysDeleted(r: { status: number; body: unknown }): boolean {
  return (r.status === 410 || r.status === 403) && isObj(r.body) && r.body.error === 'deleted'
}

function answerOf(b: unknown): Answer | null {
  if (!isObj(b) || !str(b.watt) || !str(b.wattSig) || !str(b.signer) || !isObj(b.assertion) || !Array.isArray(b.roster)) return null
  return { watt: b.watt, wattSig: b.wattSig, signer: b.signer, assertion: b.assertion as unknown as Assertion,
    roster: b.roster as RosterLink[], incidents: Array.isArray(b.incidents) ? b.incidents : [], ...(b.pq !== undefined ? { pq: b.pq } : {}) }
}

/**
 * The seals to keep with a proof, or null: only when the proof they would join
 * (this certificate, this countersign, this chain from seq 0) parses with them,
 * so a malformed `pq` from the directory costs the seals, never the proof.
 */
function sealsFor(device: { cert: string; signer: string; assertion: Assertion; watt: string; wattSig: string }, chain0: RosterLink[] | null, pq: unknown): PqSeal[] | null {
  if (pq === undefined || !chain0) return null
  const p = parseProof({ device, chain: chain0, pq })
  return p && p !== 'cap' && p.pq ? p.pq : null
}

// --- the agent --------------------------------------------------------------------------

export class Agent {
  private held: Held | null = null
  private last: Last | null = null
  private busy = false
  /** the directory's incident records from the last check-in, as signed ({text, sig}) */
  private incidentRecs: { text: string; sig: string }[] = []
  private clock: SignClock | null = null

  constructor(private store: Store, private net: Net, private now: () => number = () => Date.now()) {}

  status(): Status {
    const h = this.held
    if (h) {
      if (this.now() >= h.expires) return { kind: 'ended', address: h.address, why: 'expired' }
      const capAt = h.ceremonyAt + CEREMONY_CAP_MS
      return { kind: 'signed-in', address: h.address, label: h.label, expires: h.expires, capAt, confirm: this.now() >= capAt - CONFIRM_BEFORE_MS }
    }
    if (this.last) return { kind: 'ended', address: this.last.address, why: this.last.why }
    return { kind: 'none' }
  }

  /** Read what this browser holds and check it offline. */
  async load(): Promise<Status> {
    const { held, last } = await this.store.get()
    this.last = last
    this.held = null
    if (held) {
      const v = (await keysSound(held)) ? await this.verify(held.cert, held, held.roster, held.pin) : no('keys')
      if (v.ok || v.reason === 'device-expired') this.held = held      // expired: a check-in may still renew it
      else if (!(await this.end(held.address, 'invalid', held.Wpub))) return this.load()   // another tab replaced it meanwhile
      else void this.retire(held)   // a key we no longer trust: a copy of it dies within a day
    }
    return this.status()
  }

  /**
   * Forget this browser's sign-in, then retire its key at the directory (best
   * effort, not waited for: the forget never waits on the network). No Signal
   * API, no WebAuthn.
   */
  async signOut(): Promise<void> {
    for (const k of (await this.leave(null)) ?? []) void this.retire(k)
  }

  /**
   * The one way a sign-in here ends (a person's Sign out, and every end the
   * directory or a check causes): memory first, then the store, then the keys
   * it held are answered ONCE EACH, by Wpub, for the caller to retire or not.
   * The copy in memory and the copy read back from IndexedDB are different
   * objects for one key (a structured clone): counted by object, one sign-out
   * sent two wret. for one key. With `expect`, the store is written only over
   * the record with that Wpub, and null answers that it was not (another tab's
   * sign-out or new sign-in stands; nothing was written).
   */
  private async leave(last: Last | null, expect?: string): Promise<Held[] | null> {
    const h = this.held
    this.held = null
    this.last = last
    const stored = await this.store.get().then((s) => s.held, () => null)
    if (!(await this.store.end(last, expect))) { this.last = null; return null }
    const keys = new Map<string, Held>()
    for (const k of [h, stored]) if (k && (expect === undefined || k.Wpub === expect)) keys.set(k.Wpub, k)
    return [...keys.values()]
  }

  /**
   * Retire a key this page stops keeping: the kernel's wret. WITHOUT a
   * successor, signed by that key, over a retirement challenge. The directory
   * refuses the key's renewals from then on. Never throws, and no caller
   * waits for it. Any answer to the challenge but 200 ends it there, a deleted
   * account's 410 included: nothing is sent again.
   */
  private async retire(h: Pick<Held, 'address' | 'W' | 'Wpub'>): Promise<void> {
    try {
      const ch = await post(this.net, ROUTES.retireChallenge, { address: h.address })
      if (!ch || ch.status !== 200 || !isObj(ch.body) || !str(ch.body.nonce)) return
      const wret = buildWret({ oldPub: h.Wpub, newPub: null, address: h.address, dirNonce: ch.body.nonce })
      await post(this.net, ROUTES.retire, { wret, sig: await signStatement(h.W.privateKey, wret) })
    } catch { /* best effort */ }
  }

  /** End the sign-in whose key is `expect`. False when the stored record is no longer that one: nothing written. */
  private async end(address: string, why: Ended, expect: string): Promise<boolean> {
    return (await this.leave({ v: 1, address, why }, expect)) !== null
  }

  /**
   * The account behind `h` was deleted, if this answer proves it: a deletion
   * record the kernel accepts (verifyDeletion) under the pinned keys, for h's
   * address, chained to the head h pinned. Null for anything else.
   */
  private async deletionOf(r: { status: number; body: unknown }, h: Held): Promise<SignedRecord | null> {
    if (!saysDeleted(r) || !isObj(r.body)) return null
    const d = r.body.deleted
    if (!isObj(d) || !str(d.text) || !str(d.sig) || !h.roster.length) return null
    const v = await verifyDeletion(d.text, d.sig, { directoryKeys: DIR_KEYS, address: h.address, pinnedLink: h.roster[0], now: this.now() })
    return v.ok ? { text: d.text, sig: d.sig } : null
  }

  /**
   * End `h`'s sign-in as deleted: the sign-out's exit, and NOTHING after it (no
   * retirement, no retry, no ceremony). The anchor it held is kept with the
   * record, read before the keys go.
   */
  private async deleted(h: Held, rec: SignedRecord): Promise<boolean> {
    const anchor = await this.anchorOf(h)
    if (this.held !== h) return false
    return (await this.leave({ v: 1, address: h.address, why: 'deleted', deleted: rec, ...(anchor ? { anchor } : {}) }, h.Wpub)) !== null
  }

  /** The kernel's verdict on a certificate, its countersign and the roster it names. */
  private async verify(cert: string, a: Pick<Answer, 'watt' | 'wattSig' | 'signer' | 'assertion'>, roster: RosterLink[], pin: string | undefined) {
    const now = this.now()
    const opts = { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now }
    const chain = await verifyRosterChain(roster, pin === undefined ? opts : { ...opts, pinned: pin })
    if (!chain.ok) return no(`roster-${chain.reason}`)
    const proof: DeviceProof = { cert, signer: a.signer, assertion: a.assertion, watt: a.watt, wattSig: a.wattSig }
    const dv = await verifyDevice(proof, { ...opts, roster: chain.value })
    if (!dv.ok) return no(`device-${dv.reason}`)
    return { ok: true as const, value: dv.value }
  }

  /** A check-in signed by W itself: a fresh countersign, the roster from `pin`, and the incident records. */
  private async checkinWith(address: string, W: CryptoKey, Wpub: string, pin: string | undefined) {
    const ch = await post(this.net, ROUTES.challenge, { address })
    if (ch && saysDeleted(ch)) return { gone: ch }
    if (!ch || ch.status !== 200 || !isObj(ch.body) || !str(ch.body.nonce)) return { net: true as const }
    const wren = buildWren({ devicePub: Wpub, address, challenge: ch.body.nonce })
    const sig = await signStatement(W, wren)
    const r = await post(this.net, ROUTES.checkin, pin === undefined ? { wren, sig } : { wren, sig, pin })
    if (!r) return { net: true as const }
    if (saysDeleted(r)) return { gone: r }
    const incidents = isObj(r.body) && Array.isArray(r.body.incidents) ? r.body.incidents : []
    if (r.status === 200) return { answer: answerOf(r.body), incidents }
    const error = isObj(r.body) && str(r.body.error) ? r.body.error : ''
    return { refused: error, status: r.status, incidents }
  }

  /**
   * Renew the countersign, read the incident records, and re-check the roster.
   * Called on load and every hour. A network failure changes nothing, and
   * neither does a store that fails: the page keeps running and checks in
   * again on the hour.
   */
  async checkIn(): Promise<Status> {
    try { return await this.checkInOnce() } catch { return this.status() }
  }

  /**
   * Another tab may have signed out, or signed in anew, since this one loaded:
   * every write here is made only over the record this check-in started from,
   * and when that record is gone this tab takes what the store now holds.
   */
  private async checkInOnce(): Promise<Status> {
    const h = this.held
    if (!h || this.busy) return this.status()
    // no chain from seq 0 yet (a record an older page wrote): this check-in asks for the whole chain (own account only)
    const pin = h.chain0 ? h.pin : undefined
    const r = await this.checkinWith(h.address, h.W.privateKey, h.Wpub, pin)
    if (this.held !== h) return this.status()                  // a ceremony or sign-out replaced it meanwhile
    if ('net' in r) return this.status()
    if ('gone' in r) {
      // the account was deleted: only on a record that verifies; anything less changes nothing (the countersign runs out)
      const rec = await this.deletionOf(r.gone, h)
      if (!rec || this.held !== h) return this.status()
      return (await this.deleted(h, rec)) ? this.status() : this.load()
    }
    if (r.incidents.some((i) => covers(i, h.ceremonyAt))) return (await this.end(h.address, 'incident', h.Wpub)) ? this.status() : this.load()
    if ('refused' in r) {
      if (r.refused === 'revoked' || r.refused === 'retired' || r.refused === 'unknown') return (await this.end(h.address, 'revoked', h.Wpub)) ? this.status() : this.load()
      // 'cap' and anything else: the countersign held runs out on its own
      return this.status()
    }
    const a = r.answer
    if (!a) return this.status()
    this.incidentRecs = signedIncidents(r.incidents)
    const v = await this.verify(h.cert, a, a.roster, pin)
    // a sign-out or a new ceremony while the verify ran: what it replaced is never written back
    if (this.held !== h) return this.status()
    if (!v.ok) return (await this.end(h.address, 'invalid', h.Wpub)) ? this.status() : this.load()
    const chain0 = await chainFromSeq0(h, a.roster, pin, this.now())
    const roster = pin === undefined && h.pin !== undefined ? a.roster.slice(await indexOfHead(a.roster, h.pin)) : a.roster
    // the seals come from this same answer, so they are over this watt. and the chain the directory holds now
    const pq = sealsFor({ cert: h.cert, signer: a.signer, assertion: a.assertion, watt: a.watt, wattSig: a.wattSig }, chain0, a.pq)
    const next: Held = { ...h, watt: a.watt, wattSig: a.wattSig, signer: a.signer, assertion: a.assertion,
      expires: v.value.watt.expires, roster, ...(chain0 ? { chain0 } : {}), ...(pq ? { pq } : {}) }
    if (!chain0) delete next.chain0
    if (!pq) delete next.pq
    // in memory first: a sign-out during the write then deletes after it (IndexedDB runs them in order)
    this.held = next
    // only over the record this check-in renewed: another tab's sign-out or new sign-in stands
    if (!(await this.store.put(next, h.Wpub)) && this.held === next) return this.load()
    return this.status()
  }

  /**
   * A ceremony on the sign-in host, in `win`: the window the caller opened
   * synchronously inside the person's click (a browser blocks a popup opened
   * after an await). `confirm` asks for the account already signed in here:
   * "Confirm it's you" never switches accounts.
   */
  async signIn(win: Window | null, confirm: boolean): Promise<Outcome> {
    if (!win) return no('blocked')
    if (this.busy) return no('busy')
    this.busy = true
    try {
      const expect = confirm ? (this.held?.address ?? this.last?.address ?? null) : null
      // listen before the first await: the host's 'ready' can arrive at once
      const talk = this.talk(win)
      const k = await freshKeys()
      const label = browserLabel()
      const reply = await talk({ t: 'enrol', W: k.Wpub, kx: k.kxPub, label })
      if (reply.t !== 'enrolled') return no(reply.t)

      // a certificate for exactly what was sent
      const c = await parseDeviceCert(reply.wdev)
      if (!c.ok) return no(`cert-${c.reason}`)
      const cert = c.value
      if (cert.kind !== 'wdev' || cert.via !== 'passkey') return no('cert-kind')
      if (cert.devicePub !== k.Wpub || cert.kx !== k.kxPub || cert.label !== label) return no('not-ours')
      if (expect !== null && cert.address !== expect) return no('account')
      const w = parseWatt(reply.watt)
      if (!w.ok || w.value.certHash !== (await sha256b64u(reply.wdev))) return no('watt')

      // the signed countersign, the passkey's assertion and the roster from setup: verified, never believed
      const r = await this.checkinWith(cert.address, k.W.privateKey, k.Wpub, undefined)
      if ('net' in r) return no('network')
      if ('gone' in r) {
        // deleted while the ceremony ran: the new keys are dropped, and the sign-in this browser held for that account ends with it
        const h = this.held
        const rec = h && h.address === cert.address ? await this.deletionOf(r.gone, h) : null
        if (rec && h && this.held === h && (await this.deleted(h, rec))) return no('deleted')
        return no('directory-deleted')
      }
      if ('refused' in r) return no(`directory-${r.refused}`)
      if (!r.answer) return no('directory-answer')
      const a = r.answer
      const v = await this.verify(reply.wdev, a, a.roster, undefined)
      if (!v.ok) return no(v.reason)
      if (r.incidents.some((i) => covers(i, cert.ceremonyAt))) return no('incident')
      this.incidentRecs = signedIncidents(r.incidents)

      const pq = sealsFor({ cert: reply.wdev, signer: a.signer, assertion: a.assertion, watt: a.watt, wattSig: a.wattSig }, a.roster, a.pq)
      const held: Held = {
        v: 1, address: cert.address, label, W: k.W, kx: k.kx, Wpub: k.Wpub, kxPub: k.kxPub,
        cert: reply.wdev, signer: a.signer, assertion: a.assertion, watt: a.watt, wattSig: a.wattSig,
        ceremonyAt: cert.ceremonyAt, expires: v.value.watt.expires,
        // from now on the roster is read from the head the certificate names
        roster: a.roster.slice(await indexOfHead(a.roster, cert.rosHash)),
        pin: cert.rosHash,
        // the chain from setup, verified above, for the proof a peer checks, and the seals over it
        chain0: a.roster,
        ...(pq ? { pq } : {}),
      }
      const prev = await this.store.get().then((s) => s.held, () => null)
      await this.store.put(held)          // replaces the old record: the old keys are gone with it
      this.held = held
      this.last = null
      // a new ceremony is a new routine session: the re-authentication starts it, at this browser's time
      await this.saveClock({ v: 1, Wpub: held.Wpub, last: Math.max(this.now(), held.ceremonyAt), mark: this.now() })
      // and the old key is retired, so a copy of it dies within a day (never before this point: a failed ceremony retires nothing)
      if (prev && prev.Wpub !== held.Wpub) void this.retire(prev)
      return { ok: true }
    } finally {
      this.busy = false
    }
  }

  // --- for documents (idport.ts) ----------------------------------------------------------

  /**
   * Who is signed in here, as a document is told after the person's consent:
   * the address (as name and email: no display name is signed anywhere, A5),
   * the voucher, the account ANCHOR from the chain from seq 0, W, and the proof
   * (the certificate, its passkey assertion, the current countersign and the
   * chain). Null when no sign-in is in force or no chain from seq 0 is held yet.
   */
  async publicIdentity(): Promise<PublicIdentity | null> {
    const h = this.held
    if (!h || !h.chain0 || this.now() >= h.expires) return null
    const anchor = await this.anchorOf(h)
    if (!anchor) return null
    return {
      name: h.address, email: h.address, vouchedBy: G_VOUCHER, accountPub: anchor, devicePub: h.Wpub,
      proof: { device: { cert: h.cert, signer: h.signer, assertion: h.assertion, watt: h.watt, wattSig: h.wattSig }, chain: h.chain0, ...(h.pq ? { pq: h.pq } : {}) },
    }
  }

  /**
   * This browser's own account, for the resolver (A7): its anchor and its
   * standing. In force: good. Ended by a deletion this page verified: the
   * anchor that sign-in held, as 'deleted' (the kernel applies it to answers
   * for that anchor only, never to a peer's). Any other end holds nothing.
   */
  async ownAccount(): Promise<{ anchor: string; revoked: false | 'deleted' } | null> {
    const h = this.held
    if (!h) {
      const l = this.last
      return l && l.why === 'deleted' && str(l.anchor) && l.anchor ? { anchor: l.anchor, revoked: 'deleted' } : null
    }
    if (this.now() >= h.expires) return null
    const anchor = await this.anchorOf(h)
    return anchor ? { anchor, revoked: false } : null
  }

  /** Whose sign-in this browser holds (its account anchor), in force or not: what consent was given for. */
  async heldAnchor(): Promise<string | null> {
    const h = this.held
    return h ? this.anchorOf(h) : null
  }

  /** The directory's incident records from the last check-in, for the resolver (which verifies each under the pinned keys). */
  incidents(): readonly { text: string; sig: string }[] { return this.incidentRecs }

  private anchors = new WeakMap<RosterLink[], string | null>()
  private async anchorOf(h: Held): Promise<string | null> {
    const c = h.chain0
    if (!c) return null
    if (this.anchors.has(c)) return this.anchors.get(c)!
    const v = await verifyRosterChain(c, { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now: this.now() })
    const a = v.ok ? accountAnchor(v.value) : null
    this.anchors.set(c, a)
    return a
  }

  /**
   * The session clock for `h`, read from the store EVERY time and merged with
   * this tab's: every tab of the library signs with the same W, so the latest
   * signature and the highest time read are the highest any tab recorded (a tab
   * holding an older copy must never write a lower mark over another's). A
   * sign-in without a clock of its own starts from its ceremony.
   */
  private async loadClock(h: Held): Promise<SignClock> {
    const stored = await this.store.getClock?.().catch(() => null) ?? null
    const ok = (x: SignClock | null): x is SignClock => !!x && x.v === 1 && Number.isFinite(x.last) && Number.isFinite(x.mark)
    const lastOf = (x: SignClock | null) => (ok(x) && x.Wpub === h.Wpub ? x.last : h.ceremonyAt)
    this.clock = {
      v: 1, Wpub: h.Wpub,
      last: Math.max(lastOf(stored), lastOf(this.clock)),
      mark: Math.max(ok(stored) ? stored.mark : 0, ok(this.clock) ? this.clock.mark : 0),
    }
    return this.clock
  }
  private async saveClock(c: SignClock) {
    this.clock = c
    try { await this.store.putClock?.(c) } catch { /* memory still holds it */ }
  }

  /**
   * Is the routine session over (A11)? True past either limit, or when this
   * browser's clock reads earlier than the latest time it has read (never
   * below the last signature) or than the directory's last countersign (5
   * minutes' skew, and never before the ceremony): moving the clock back never
   * extends a session, even with the stored clock gone.
   */
  async signLapsed(): Promise<boolean> {
    const h = this.held
    if (!h) return false
    const c = await this.loadClock(h)
    const now = this.now()
    const w = parseWatt(h.watt)
    // (the countersign is logged at or after the ceremony, so its floor also holds the ceremony's; an unreadable one is lapsed)
    if (now < c.mark || !w.ok || now < w.value.loggedAt - CLOCK_SKEW_MS) return true
    return now - c.last >= SIGN_LIMITS.idleMs || now - h.ceremonyAt >= SIGN_LIMITS.overallMs
  }

  /**
   * Sign a routine statement with W. The purpose and payload were checked by
   * the port (kernel identityport.ts payloadMatchesPurpose, phase-2 purposes
   * refused) before this is asked. Raw r‖s, low-S (signStatement).
   */
  async signRoutine(payload: string): Promise<SignResult> {
    const h = this.held
    if (!h) return { ok: false, reason: 'no-identity' }
    const c = await this.loadClock(h)
    // the highest time read: a clock moved back reads below it from now on, even after a reload
    const seen = Math.max(c.mark, this.now())
    if (await this.signLapsed()) {
      if (seen > c.mark) await this.saveClock({ ...c, mark: seen })
      return { ok: false, reason: 'reauth' }
    }
    // a countersign that ran out: the next check-in renews it, without the person
    if (this.now() >= h.expires) return { ok: false, reason: 'unavailable' }
    let sig: string
    try { sig = await signStatement(h.W.privateKey, payload) } catch { return { ok: false, reason: 'unavailable' } }
    if (this.held !== h) return { ok: false, reason: 'unavailable' }
    const now = this.now()
    await this.saveClock({ v: 1, Wpub: h.Wpub, last: now, mark: Math.max(seen, now) })
    return { ok: true, sig, pub: h.Wpub }
  }

  /**
   * The conversation with the sign-in window. Messages count only from that
   * window AND the sign-in host's origin; the request goes to that literal
   * origin, once, after the host says it is ready.
   */
  private talk(win: Window) {
    type Reply = { t: 'enrolled'; wdev: string; watt: string } | { t: 'failed' | 'cancelled' | 'closed' | 'timeout' }
    let ready = false
    let request: unknown = null
    let sent = false
    let done: (r: Reply) => void = () => {}
    const result = new Promise<Reply>((resolve) => { done = resolve })
    const send = () => {
      if (ready && request && !sent) { sent = true; win.postMessage(request, SIGNIN_ORIGIN) }
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== win || e.origin !== SIGNIN_ORIGIN) return
      const d = e.data
      if (!isObj(d)) return
      if (d.t === 'ready') { ready = true; send(); return }
      if (!sent) return
      if (d.t === 'enrolled' && str(d.wdev) && str(d.watt)) finish({ t: 'enrolled', wdev: d.wdev, watt: d.watt })
      else if (d.t === 'failed' || d.t === 'cancelled') finish({ t: d.t })
    }
    const poll = setInterval(() => { if (win.closed) finish({ t: 'closed' }) }, 500)
    const timer = setTimeout(() => finish({ t: 'timeout' }), CEREMONY_MS)
    const finish = (r: Reply) => {
      removeEventListener('message', onMessage)
      clearInterval(poll)
      clearTimeout(timer)
      done(r)
    }
    addEventListener('message', onMessage)
    return (req: unknown) => { request = req; send(); return result }
  }
}

/** The directory's incident records as signed texts ({id, from, to, inc, sig} → {text, sig}). */
function signedIncidents(list: unknown[]): { text: string; sig: string }[] {
  const out: { text: string; sig: string }[] = []
  for (const i of list) if (isObj(i) && str(i.inc) && str(i.sig)) out.push({ text: i.inc, sig: i.sig })
  return out
}

/**
 * The chain from seq 0 after a check-in: the whole chain when the check-in asked
 * for it (no pin), else the held chain up to the pin followed by the links from
 * the pin, verified from seq 0 again. Null when it does not verify: the next
 * check-in asks for the whole chain.
 */
async function chainFromSeq0(h: Held, roster: RosterLink[], pin: string | undefined, now: number): Promise<RosterLink[] | null> {
  let c: RosterLink[]
  if (pin === undefined) c = roster
  else {
    if (!h.chain0 || !roster.length) return null
    const at = await indexOfHead(h.chain0, pin)
    if (at === 0 && (await sha256b64u(h.chain0[0].ros)) !== pin) return null
    c = [...h.chain0.slice(0, at), ...roster]
  }
  const v = await verifyRosterChain(c, { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now })
  return v.ok && accountAnchor(v.value) ? c : null
}

/** Where the head a certificate names sits in a chain (it was verified to be there). */
async function indexOfHead(links: RosterLink[], rosHash: string): Promise<number> {
  for (let i = 0; i < links.length; i++) if ((await sha256b64u(links[i].ros)) === rosHash) return i
  return 0
}

// --- IndexedDB -------------------------------------------------------------------------

const DB = 'bento-id'
const STORE = 'agent'

function open(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = version === undefined ? indexedDB.open(DB) : indexedDB.open(DB, version)
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE) }
    r.onsuccess = () => {
      const db = r.result
      if (db.objectStoreNames.contains(STORE)) return resolve(db)
      // a database made without the store (by an older page, or anything else on this origin): add it
      const v = db.version + 1
      db.close()
      open(v).then(resolve, reject)
    }
    r.onerror = () => reject(r.error)
  })
}
function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const req = f(t.objectStore(STORE))
    t.oncomplete = () => resolve(req ? req.result : undefined)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}

/**
 * One readwrite transaction: `write` runs only if the stored record's Wpub is
 * `expect` (always when it is undefined). The read and the write MUST share it.
 * IndexedDB runs readwrite transactions on a store one at a time, so nothing
 * another tab does can land between this read and this write. Split into a read
 * and a later write, another tab's sign-out could land in the gap, and the write
 * would bring the signed-out sign-in back. It answers true only when it wrote.
 */
async function swap(expect: string | undefined, write: (s: IDBObjectStore) => void): Promise<boolean> {
  const db = await open()
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite')
      const s = t.objectStore(STORE)
      let done = true
      if (expect === undefined) write(s)
      else {
        const g = s.get('held')
        g.onsuccess = () => { if ((g.result as Held | undefined)?.Wpub === expect) write(s); else done = false }
      }
      t.oncomplete = () => resolve(done)
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error)
    })
  } finally { db.close() }
}

/**
 * Every tab of the library is told when this store changes, so a sign-out or
 * a new sign-in in one tab shows in the others at once (identity-ui.ts
 * re-reads the store). The message carries nothing: each tab reads the store
 * itself. One channel object per page, so a tab never hears its own writes.
 */
const CHANGED = 'bento-id-changed'
const changes: BroadcastChannel | null = (() => {
  try {
    if (typeof BroadcastChannel !== 'function') return null
    const c = new BroadcastChannel(CHANGED)
    ;(c as { unref?: () => void }).unref?.()   // node rigs bundle this file: an open channel must not keep them alive
    return c
  } catch { return null }
})()
const changed = () => { try { changes?.postMessage({ t: 'changed' }) } catch { /* no other tab to tell */ } }
/** Call `f` when another tab changes the store. Answers the unsubscribe. */
export function onStoreChanged(f: () => void): () => void {
  if (!changes) return () => {}
  const h = (e: MessageEvent) => { if (isObj(e.data) && e.data.t === 'changed') f() }
  changes.addEventListener('message', h)
  return () => changes.removeEventListener('message', h)
}

/** The agent's store: one record for the sign-in held, one for the sign-in that ended. CryptoKeys are stored as keys, never as bytes. */
export const indexedStore: Store = {
  async get() {
    try {
      const db = await open()
      const held = (await tx(db, 'readonly', (s) => s.get('held'))) as Held | undefined
      const last = (await tx(db, 'readonly', (s) => s.get('last'))) as Last | undefined
      db.close()
      return { held: held && held.v === 1 ? held : null, last: last && last.v === 1 && str(last.address) ? last : null }
    } catch { return { held: null, last: null } }
  },
  async put(held, expect) {
    const wrote = await swap(expect, (s) => { s.put(held, 'held'); s.delete('last') })
    if (wrote) changed()
    return wrote
  },
  async end(last, expect) {
    const wrote = await swap(expect, (s) => { s.delete('held'); if (last) s.put(last, 'last'); else s.delete('last') })
    if (wrote) changed()
    return wrote
  },
  async getClock() {
    try {
      const db = await open()
      try { return ((await tx(db, 'readonly', (s) => s.get('clock'))) as SignClock | undefined) ?? null } finally { db.close() }
    } catch { return null }
  },
  async putClock(c) {
    const db = await open()
    try { await tx(db, 'readwrite', (s) => { s.put(c, 'clock') }) } finally { db.close() }
  },
}
