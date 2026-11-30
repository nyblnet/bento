#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: security's option-G rows, run on the REAL directory.
//
//   node scripts/test-directory-g-rows.ts          (Node >= 23.6 strips types natively)
//   ROWS=1 node scripts/test-directory-g-rows.ts   (print every passing check too)
//
// Option G was first run on a model of the design (a directory and an offline
// peer in a few hundred lines), and its ruling asked for the model's rows to be
// re-run on the directory once it was built. This is that run: each row drives
// the real worker, its Roster, Ledger and ObIndex Durable Objects, the kernel's
// verifiers and a software authenticator, on a hand-moved clock. The expected
// result of each row is the "with fix" column of the model's table: the attack
// fails.
//
//   R1       a staged roster add queues an attacker's passkey: refused until it
//            takes effect at 72 h; the owner's void stops it
//   R1-burn  wrong void tokens from many IPs never burn the owner's link
//   R8b      a member that re-asks after every void: "Remove" removes it at
//            72 h; with the cooldown, so does "Cancel"
//   R8c      the owner's own passkey asked (a hostile page): Cancel keeps the
//            passkey working; Remove is not offered to the only live member;
//            a wrong Remove is undone from its own mail, then the owner removes
//            the attacker
//   REV      the incident lever's "Revert this change" suspends the passkey the
//            change ADDED, never the one that asked
//   R-cs     a voided change shown to an offline peer at t+73 h is refused: no
//            countersign is issued at request
//   R1-adel, R1-burn-adel, R-cs-adel
//            the same three for an account DELETION a member's stolen key
//            stages: the owner's void stops it (the account stands at t+73 h),
//            wrong tokens never burn the link, and no deletion record is
//            signed at request or served unless the deletion is carried out
//   R-dev2   a passkey alone never makes a native-tier device: the directory
//            countersigns no dev2., a browser enrolment is logged with ob, and
//            the kernel tiers every passkey-made certificate as passkey sign-in
//   R11      a hostile setup's passkey cannot stop the victim's reset in the
//            account's first 14 days
//   R11-mbx  on an older account the owner's passkey stops a mailbox thief's reset
//   R2       a copied browser key renews until bento/home retires it, then its
//            last countersign dies within 24 h; with no retirement, at the cap
//   R3       one ceremony every 3 h for 6 h or 48 h: the last countersign ends
//            7 days after the window, none is accepted a day after that
//   R4       the lever over [t0, t1]: inside revoked and the waiting change
//            voided, just outside untouched; an offline peer keeps the revoked
//            countersign until it expires
//   R5       an off-page attacker with no passkey assertion is refused, whatever
//            Origin it sends
//   R6       no /.well-known/webauthn; apex, sibling, subdomain and foreign
//            origins refused (the hosting check owns what is SERVED)
//   R10      the void page's headers, a scanner's GET changes nothing, wrong and
//            malformed tokens change nothing, the real one works once
//   P-wdev   a reset starts a new period: a browser key certified before it
//            stops renewing once it takes effect, even when the reset's new
//            passkey is the same key (it is a member only since the reset); a
//            watt it renewed during the wait is refused by a peer holding the
//            post-reset chain (a stale peer, at most 24 h from the renewal)
//   P-ck     a consent key on the roster before a reset speaks for the
//            account no longer once it takes effect: the reset's head holds
//            the new passkey alone
//   P-del    nothing of a deleted account survives into a new one at the same
//            address: its browser keys and its ended void links are gone, and
//            neither touches the new account, whose own browsers still enrol
//            and renew
//
// The browser halves of R6 and R10 (a real SecurityError, an injected handler
// the CSP blocks, a framed page) are test-directory-void-page.mjs's and
// check-id-hosting.mjs's; R7 and U1-U3 need real authenticators.
// scripts/test-directory-g-rows-mutants.ts breaks each row's guard in turn.

import worker, { Roster, Ledger, ObIndex, RosterLog } from '../server/directory/src/worker.js'
import { addressKey } from '../server/directory/src/address.js'
import { parseResetLink, parseSetupLink, parseVoidLink } from '../server/directory/src/links.js'
import { HOME_ORIGIN, SIGNIN_ORIGIN } from '../server/directory/src/passkey.js'
import { fingerprint } from '../server/directory/src/roster.js'
import { CONSENT_RP, linkOut } from '../server/directory/src/consent.js'
import { LEVER_ROUTE, buildLever } from '../server/directory/src/lever.js'
import { HOME_ROUTES, WEB_ROUTES, STATUS_ROUTE } from '../server/directory/src/seam.js'
import { b64uDec, b64uEnc, buildConsent, consentTranscript, sha256b64u, signStatement } from '../kernel/src/statements.ts'
import { buildAdel, buildRos, buildVrs, parseRos, DELETE_WAIT_MS, verifyRosterChain, ROSTER_RP_ID, ROSTER_WEB_ORIGINS, ROSTER_WAIT_MS, type Member, type RosterLink } from '../kernel/src/roster.ts'
import { buildDeviceCert, buildWatt, buildWren, buildWret, parseWatt, verifyDevice, CEREMONY_CAP_MS, WATT_MAX_MS } from '../kernel/src/devices.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
// @ts-ignore: a .mjs helper
import { directoryLogEnv } from './lib/directory-log-env.mjs'

let fails = 0, passes = 0
const tally: Record<string, [number, number]> = {}
/** One check of row `tag`. A failure prints the tag first, so the mutant suite can tell which row went red. */
const row = (tag: string, c: unknown, n: string) => {
  const t = (tally[tag] ??= [0, 0])
  if (c) { passes++; t[0]++; if (process.env.ROWS) console.log(`ok   [${tag}] ${n}`) } else { fails++; t[1]++; console.log(`FAIL [${tag}] ${n}`) }
}

// ---------- clock ----------
let now = Date.parse('2026-11-09T09:00:00Z')
Date.now = () => now
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR

// ---------- in-memory Durable Objects, with the runtime's input gate ----------
class Gate {
  busy = false; q: (() => void)[] = []
  async enter() { if (!this.busy) { this.busy = true; return } await new Promise<void>((r) => this.q.push(r)) }
  leave() { const n = this.q.shift(); if (n) n(); else this.busy = false }
}
const inObject = new AsyncLocalStorage<Gate>()
async function outgoing<T>(f: () => T | Promise<T>): Promise<T> {
  const g = inObject.getStore()
  if (!g) return f()
  g.leave()
  try { return await f() } finally { await g.enter() }
}
async function gated<T>(g: Gate, f: () => Promise<T>): Promise<T> {
  await g.enter()
  try { return await inObject.run(g, f) } finally { g.leave() }
}
type Obj = { fetch(r: Request): Promise<Response>; alarm?(): Promise<void> }
const allStores: Map<string, unknown>[] = []
function namespace(Klass: new (state: unknown, env: unknown) => Obj) {
  const objs = new Map<string, { obj: Obj; store: Map<string, unknown>; alarm: number | null; gate: Gate }>()
  return {
    objs,
    idFromName: (n: string) => n,
    get(id: string) {
      if (!objs.has(id)) {
        const store = new Map<string, unknown>()
        allStores.push(store)
        const rec = { obj: null as unknown as Obj, store, alarm: null as number | null, gate: new Gate() }
        const state = {
          // the gate stays closed: I/O inside `f` does not open it (rig: no current gate)
          blockConcurrencyWhile: <T>(f: () => Promise<T>) => inObject.run(undefined as never, f),
          storage: {
            async get(k: string) { return structuredClone(store.get(k)) },
            async put(k: string, v: unknown) { store.set(k, structuredClone(v)) },
            async delete(k: string | string[]) { for (const x of [].concat(k as never)) store.delete(x) },
            async list(o?: { prefix?: string; limit?: number; startAfter?: string }) {
              const all = [...store].filter(([k]) => (!o?.prefix || k.startsWith(o.prefix)) && (!o?.startAfter || k > o.startAfter)).sort(([a], [b]) => (a < b ? -1 : 1))
              return new Map(all.slice(0, o?.limit ?? all.length).map(([k, v]) => [k, structuredClone(v)]))
            },
            async setAlarm(t: number) { rec.alarm = t },
            async getAlarm() { return rec.alarm },
          },
        }
        const inner = new Klass(state, env)
        rec.obj = {
          fetch: (r: Request) => gated(rec.gate, () => inner.fetch(r)),
          alarm: inner.alarm ? () => gated(rec.gate, () => inner.alarm!()) : undefined,
        }
        objs.set(id, rec)
      }
      const { obj } = objs.get(id)!
      return { fetch: (u: string | Request, init?: RequestInit) => outgoing(() => obj.fetch(u instanceof Request ? u : new Request(u, init))) }
    },
  }
}

// ---------- env: the directory's key, the lever's key, a mailbox ----------
type Mail = { to: string; subject: string; body: string; kind: string }
const mailbox: Mail[] = []
const dirKp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const DIR_PUB = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', dirKp.publicKey)))
const DIR_KEYS = { 'dir-1': DIR_PUB }
const leverKp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const env: Record<string, unknown> = {
  ...directoryLogEnv(RosterLog, outgoing), DIR_KID: 'dir-1', CHALLENGE_KEY: 'k'.repeat(48), DIR_KEY_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', dirKp.privateKey)),
  LEVER_PUBKEY: b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', leverKp.publicKey))),
  MAILER: { send: (m: Mail) => outgoing(() => { mailbox.push(m) }) },
}
const ROSTER = namespace(Roster as never)
env.ROSTER = ROSTER
env.LEDGER = namespace(Ledger as never)
env.OBINDEX = namespace(ObIndex as never)

const S = SIGNIN_ORIGIN, H = HOME_ORIGIN
let ipN = 0
const freshIp = () => `10.9.${Math.floor(++ipN / 250)}.${ipN % 250}`
type R = { status: number; j: Record<string, unknown>; h: Headers; text: string }
async function call(method: string, path: string, body: string | undefined, headers: Record<string, string>): Promise<R> {
  let r: Response
  // an exception that escapes the worker is a refused row, never a crashed rig
  try { r = await worker.fetch(new Request('https://id.bento.page' + path, { method, body, headers }), env as never) } catch { return { status: -1, j: {}, h: new Headers(), text: '' } }
  const text = await r.text()
  let j: Record<string, unknown> = {}
  try { j = JSON.parse(text) } catch { /* not JSON */ }
  return { status: r.status, j, h: r.headers, text }
}
async function api(method: string, path: string, body?: unknown, o: { ip?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': o.ip ?? freshIp() }
  if (o.origin !== null) headers.origin = o.origin ?? S
  return call(method, path, body === undefined ? undefined : JSON.stringify(body), headers)
}
async function raw(path: string, body: string, origin: string | null, ip?: string) {
  const headers: Record<string, string> = { 'content-type': 'text/plain;charset=UTF-8', 'cf-connecting-ip': ip ?? freshIp() }
  if (origin !== null) headers.origin = origin
  return call('POST', path, body, headers)
}
const err = (r: { status: number; j: Record<string, unknown> }) => `${r.status} ${r.j.error ?? r.j.done ?? ''}`.trim()

async function storeOf(email: string) {
  const id = await addressKey(email)
  ROSTER.get(id)
  return ROSTER.objs.get(id)!.store
}

// ---------- a software authenticator ----------
const te = new TextEncoder()
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o }
function rawToDer(sig: Uint8Array) {
  const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0] & 0x80) v = cat(new Uint8Array([0]), v); return cat(new Uint8Array([2, v.length]), v) }
  const body = cat(int(sig.slice(0, 32)), int(sig.slice(32)))
  return cat(new Uint8Array([0x30, body.length]), body)
}
type GetOpts = { origin?: string }
class Authn {
  pub = ''; credId = new Uint8Array(32); kp!: CryptoKeyPair
  static async make() {
    const a = new Authn()
    a.kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    a.pub = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', a.kp.publicKey)))
    crypto.getRandomValues(a.credId)
    return a
  }
  get cid() { return b64uEnc(this.credId) }
  async register(challenge: Uint8Array, o: { origin?: string } = {}) {
    const k = b64uDec(this.pub)!
    const cose = cat(new Uint8Array([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), k.slice(1, 33), new Uint8Array([0x22, 0x58, 0x20]), k.slice(33))
    const ad = cat(await sha256(te.encode('id.bento.page')), new Uint8Array([0x45, 0, 0, 0, 0]), new Uint8Array(16), new Uint8Array([0, this.credId.length]), this.credId, cose)
    const cd = { type: 'webauthn.create', challenge: b64uEnc(challenge), origin: o.origin ?? S, crossOrigin: false }
    return { clientDataJSON: b64uEnc(te.encode(JSON.stringify(cd))), authenticatorData: b64uEnc(ad) }
  }
  /** an assertion over `text` (the challenge is sha256 of it); the counter stays 0, as a synced passkey's does */
  async assert(text: string, o: GetOpts = {}) {
    const ad = cat(await sha256(te.encode('id.bento.page')), new Uint8Array([0x05, 0, 0, 0, 0]))
    const cdj = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: b64uEnc(await sha256(te.encode(text))), origin: o.origin ?? S, crossOrigin: false }))
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.kp.privateKey, cat(ad, await sha256(cdj)) as BufferSource))
    return { authenticatorData: b64uEnc(ad), clientDataJSON: b64uEnc(cdj), signature: b64uEnc(rawToDer(sig)) }
  }
}

// ---------- roster flows ----------
const challenge = async (email: string) => { const r = await api('POST', '/v1/roster/challenge', { email }); if (process.env.DBG && r.status !== 200) console.log('challenge', email, err(r)); return r.j.challenge as string }
const urlsIn = (m: Mail | undefined) => m?.body.match(/https?:\/\/\S+/g) ?? []
async function setup(email: string, a: Authn, o: { origin?: string } = {}) {
  const n = mailbox.length
  await api('POST', '/v1/roster/setup/start', { email })
  const m = mailbox.slice(n).find((x) => x.to === email && x.kind === 'setup')
  const l = urlsIn(m).length === 1 ? parseSetupLink(urlsIn(m)[0]) : null
  const ch = await challenge(email)
  return api('POST', '/v1/roster/setup', { email, token: l?.token ?? '', dirNonce: ch, reg: await a.register(b64uDec(ch)!, { origin: o.origin }) })
}
async function current(email: string) {
  const h = await api('GET', `/v1/roster?e=${encodeURIComponent(email)}`) // the head op ripens what is due
  const p = await parseRos(h.j.ros as string)
  return { text: h.j.ros as string, head: p.ok ? p.value : null, pending: h.j.pending as Record<string, unknown> | null, j: h.j }
}
const members = async (email: string) => (await current(email)).head?.members ?? []
const live = async (email: string, a: Authn) => (await members(email)).some((m) => m.pub === a.pub && !m.quarantined)
const listed = async (email: string, a: Authn) => (await members(email)).some((m) => m.pub === a.pub)
type ReqOpts = { add?: Authn; remove?: string; rq?: string; credId?: string; get?: GetOpts; members?: Member[]; noAssertion?: boolean }
async function request(email: string, signer: Authn, o: ReqOpts) {
  const c = await current(email)
  if (!c.head) return { status: -1, j: { error: 'no-head' } as Record<string, unknown>, h: new Headers(), text: '', ros: '', assertion: undefined as unknown }
  const ch = await challenge(email)
  let ms = o.members ?? c.head.members.slice()
  if (!o.members) {
    if (o.add) ms = [...ms, { kind: 'pk', pub: o.add.pub, quarantined: false }]
    if (o.remove) ms = ms.filter((m) => m.pub !== o.remove)
  }
  const ros = buildRos({ address: email, seq: c.head.seq + 1, prev: await sha256b64u(c.text), members: ms, dirNonce: ch, created: now })
  const assertion = o.noAssertion ? undefined : await signer.assert(ros, o.get)
  const reg = o.add ? await o.add.register(b64uDec(ch)!) : undefined
  const r = await api('POST', '/v1/roster/request', { email, ros, credId: o.credId ?? signer.cid, assertion, reg, rq: o.rq })
  return { ...r, ros, assertion }
}
/** The one void link in the latest mail to `email` that carries one. */
function voidLink(email: string) {
  for (const m of [...mailbox].reverse()) {
    if (m.to !== email) continue
    const ls = urlsIn(m).map((u) => parseVoidLink(u)).filter(Boolean) as { address: string; token: string; kind: string }[]
    if (ls.length) return ls.length === 1 ? ls[0] : null
  }
  return null
}
const press = (email: string, token: string, choice: string, ip?: string) => api('POST', '/v1/void', { email, token, choice }, { ip })
async function resetLink(email: string) {
  const n = mailbox.length
  await api('POST', '/v1/roster/reset/start', { email })
  const m = mailbox.slice(n).find((x) => x.to === email && x.kind === 'reset')
  return urlsIn(m).length === 1 ? parseResetLink(urlsIn(m)[0])?.token ?? null : null
}
async function reset(email: string, a: Authn, token: string) {
  const ch = await challenge(email)
  return api('POST', '/v1/roster/reset', { email, token, dirNonce: ch, reg: await a.register(b64uDec(ch)!) })
}
async function stopReset(email: string, who: Authn) {
  const ch = await challenge(email)
  const resetRos = String(((await storeOf(email)).get('pend') as Record<string, unknown> | undefined)?.ros ?? 'x')
  const text = buildVrs({ address: email, resetHash: await sha256b64u(resetRos), dirNonce: ch })
  return api('POST', '/v1/roster/reset/void', { email, text, credId: who.cid, assertion: await who.assert(text) })
}
/** The stored chain's links as a peer receives them. */
async function storedLinks(email: string) {
  const store = await storeOf(email)
  return [...store.entries()].filter(([k]) => k.startsWith('link:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => {
    const l = v as Record<string, unknown>
    const out: Record<string, unknown> = { ros: l.ros, rip: l.rip, ripSig: l.ripSig }
    if (l.kind === 'member') { out.signer = l.signer; out.assertion = l.assertion }
    if (l.voided) out.voided = l.voided
    if (l.cited) out.cited = l.cited
    return out as unknown as RosterLink
  })
}
const peerChain = (links: RosterLink[]) => verifyRosterChain(links, { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now })
/** An account with the owner's passkey and, when asked, a second member that has taken effect. */
async function account(email: string, extra?: Authn) {
  const P = await Authn.make()
  const s = await setup(email, P)
  if (s.status !== 200) console.log(`setup ${email}: ${err(s)} at ${new Date(now).toISOString()}`)
  if (extra) {
    const r = await request(email, P, { add: extra })
    if (r.status !== 202) console.log(`add to ${email}: ${err(r)}`)
    now += ROSTER_WAIT_MS
    await current(email)
  }
  now += MIN
  return P
}

// ---------- browser certificates ----------
class Browser {
  W!: CryptoKeyPair; pub = ''; kx = ''
  static async make() {
    const b = new Browser()
    b.W = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as CryptoKeyPair
    b.pub = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', b.W.publicKey)))
    const k = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])) as CryptoKeyPair
    b.kx = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey)))
    return b
  }
}
type Ch = { nonce: string; at: number; rosHash: string }
const webCh = async (address: string) => { const r = await raw(WEB_ROUTES.challenge, JSON.stringify({ address }), S); if (process.env.DBG && r.status !== 200) console.log('webCh', address, err(r), new Date(now).toISOString()); return r.j as unknown as Ch }
const wdevText = (address: string, b: Browser, c: Ch) => buildDeviceCert({ kind: 'wdev', devicePub: b.pub, consentPub: null, kx: b.kx, address, rosHash: c.rosHash, label: 'Chrome on Mac', via: 'passkey', ceremonyAt: c.at, dirNonce: c.nonce })
async function enrol(address: string, b: Browser, a: Authn, o: { text?: string; credId?: string; get?: GetOpts; origin?: string; rq?: string } = {}) {
  const c = await webCh(address)
  const text = o.text ?? wdevText(address, b, c)
  const as = await a.assert(text, o.get)
  const r = await raw(WEB_ROUTES.enrol, JSON.stringify({ text, rq: o.rq ?? H, assertion: { id: o.credId ?? a.cid, userHandle: null, ...as } }), o.origin ?? S)
  return { ...r, text, c }
}
type Renewal = R & { proof?: { cert: string; signer: string; assertion: never; watt: string; wattSig: string }; roster?: RosterLink[] }
async function checkin(address: string, b: Browser, cert: string): Promise<Renewal> {
  const nonce = (await raw(HOME_ROUTES.challenge, JSON.stringify({ address }), H)).j.nonce as string
  const text = buildWren({ devicePub: b.pub, address, challenge: nonce ?? '' })
  const r = await raw(HOME_ROUTES.checkin, JSON.stringify({ wren: text, sig: await signStatement(b.W.privateKey, text) }), H)
  if (r.status !== 200) return r
  return { ...r, proof: { cert, signer: r.j.signer as string, assertion: r.j.assertion as never, watt: r.j.watt as string, wattSig: r.j.wattSig as string }, roster: r.j.roster as RosterLink[] }
}
async function retire(address: string, b: Browser) {
  const nonce = (await raw(HOME_ROUTES.retireChallenge, JSON.stringify({ address }), H)).j.nonce as string
  const text = buildWret({ oldPub: b.pub, newPub: null, address, dirNonce: nonce ?? '' })
  return raw(HOME_ROUTES.retire, JSON.stringify({ wret: text, sig: await signStatement(b.W.privateKey, text) }), H)
}
/** What an OFFLINE peer decides about a renewal it was shown, at the rig's `now`, from the chain it was given then. */
async function peerAccepts(r: Renewal | undefined) {
  if (!r?.proof || !r.roster) return { ok: false, reason: 'no-proof', tier: '' }
  const ro = await peerChain(r.roster)
  if (!ro.ok) return { ok: false, reason: `roster-${ro.reason}`, tier: '' }
  const v = await verifyDevice(r.proof, { roster: ro.value, directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], consentRp: 'bento', now })
  return v.ok ? { ok: true, reason: '', tier: v.value.tier } : { ok: false, reason: v.reason, tier: '' }
}
/** The same, for a peer that holds `links` (another chain than the one the renewal handed out). */
async function peerWith(r: Renewal | undefined, links: RosterLink[]) {
  return peerAccepts(r && { ...r, roster: links })
}
const expiresOf = (r: Renewal | undefined) => { const w = r?.proof ? parseWatt(r.proof.watt) : null; return w?.ok ? w.value.expires : -1 }
const statusOf = async (email: string, text: string) => (await api('GET', `${STATUS_ROUTE}?e=${encodeURIComponent(email)}&c=${await sha256b64u(text)}`)).j.state

// ---------- the incident lever ----------
async function lever(op: string, id: string, t0: number, t1: number | null) {
  const cmd = buildLever({ op, id, t0, t1, cursor: '', n: 50, issuedAt: now, nonce: b64uEnc(crypto.getRandomValues(new Uint8Array(18))) })
  return raw(LEVER_ROUTE, JSON.stringify({ cmd, sig: await signStatement(leverKp.privateKey, cmd) }), null)
}
/** open the incident at t0, then run it over [t0, t1] to the end of its cursor */
async function pullLever(id: string, t0: number, t1: number) {
  const o = await lever('open', id, t0, null)
  let r = await lever('run', id, t0, t1), calls = 1
  while (r.status === 200 && r.j.next !== null && calls < 20) {
    const cmd = buildLever({ op: 'run', id, t0, t1, cursor: r.j.next as string, n: 50, issuedAt: now, nonce: b64uEnc(crypto.getRandomValues(new Uint8Array(18))) })
    r = await raw(LEVER_ROUTE, JSON.stringify({ cmd, sig: await signStatement(leverKp.privateKey, cmd) }), null)
    calls++
  }
  // closed again, so the rows after this one can enrol browsers (an open incident refuses every enrolment, D1)
  const c = await lever('close', id, t0, t1)
  return { open: o.status, run: r.status, close: c.status, done: r.status === 200 && r.j.next === null && c.status === 200 }
}

const randomToken = () => b64uEnc(crypto.getRandomValues(new Uint8Array(32)))
let n = 0
const addr = (who: string) => `${who}-${++n}@example.com`

// =====================================================================
// R1: a staged prompt queues the attacker's passkey A; the owner may void
// =====================================================================
for (const voidIt of [false, true]) {
  const e = addr('r1'), P = await account(e), A = await Authn.make()
  const t0 = now
  const q = await request(e, P, { add: A, rq: H })
  row('R1', q.status === 202 && q.j.ripensAt === t0 + ROSTER_WAIT_MS, `the staged add waits 72 h on the directory's clock (${err(q)})`)
  const m = [...mailbox].reverse().find((x) => x.to === e)
  row('R1', !!m && m.body.includes(await fingerprint(A.pub)) && !!voidLink(e), 'its waiting mail names the added passkey and carries a void link')
  for (const dt of [1 * HOUR, 71 * HOUR]) {
    now = t0 + dt
    const en = await enrol(e, await Browser.make(), A)
    row('R1', en.status === 403 && en.j.error === 'signer' && !(await listed(e, A)), `at t+${dt / HOUR} h A is not a member and cannot certify a browser (${err(en)})`)
  }
  if (voidIt) {
    now = t0 + 2 * HOUR
    const v = await press(e, voidLink(e)!.token, 'cancel')
    row('R1', v.status === 200 && v.j.done === 'cancelled', `the owner's void at t+2 h cancels it (${err(v)})`)
  }
  now = t0 + 73 * HOUR
  const member = await live(e, A)
  const en = await enrol(e, await Browser.make(), A)
  if (voidIt) row('R1', !member && en.status === 403, `voided: at t+73 h A is not a member and is refused (${err(en)})`)
  else row('R1', member && en.status === 200, `control, never voided: at t+73 h A is a member and certifies a browser (${err(en)})`)
}

// =====================================================================
// R1-burn: strangers' wrong void tokens, from many IPs, never burn the real one
// =====================================================================
{
  const e = addr('burn'), P = await account(e), A = await Authn.make()
  const q = await request(e, P, { add: A, rq: H })
  const real = voidLink(e)
  const pendNow = async () => JSON.stringify((await storeOf(e)).get('pend') ?? null)
  const before = await pendNow()
  const wrong: number[] = []
  for (let i = 0; i < 25; i++) wrong.push((await press(e, randomToken(), i % 2 ? 'cancel' : 'remove', freshIp())).status)
  for (const t of ['', 'x', 'a'.repeat(44), real!.token.slice(0, 42), real!.token + 'A']) wrong.push((await press(e, t, 'cancel', freshIp())).status)
  const after = await pendNow()
  row('R1-burn', q.status === 202 && wrong.every((s) => s === 400) && before !== 'null' && before === after, `30 wrong or malformed tokens from 30 IPs: each 400, the waiting change untouched (${[...new Set(wrong)]})`)
  const v = await press(e, real!.token, 'cancel')
  row('R1-burn', v.status === 200 && v.j.done === 'cancelled', `then the owner's real link still cancels (${err(v)})`)
  now += 73 * HOUR
  row('R1-burn', !(await listed(e, A)), 'and A is not a member at t+73 h')
}

// =====================================================================
// R8b: A (a member that took effect) re-asks within a second of every void
// =====================================================================
for (const variant of ['remove', 'cancel'] as const) {
  const A = await Authn.make(), e = addr(`r8b-${variant}`), P = await account(e, A)
  let removalQueued = false, rounds = 0
  const answers: string[] = []
  for (let i = 0; i < 5 && !removalQueued; i++) {
    rounds++
    const bot = await request(e, A, { add: await Authn.make() }) // the attacker's bot
    answers.push(`bot ${err(bot)}`)
    if (bot.status === 202) {
      const v = await press(e, voidLink(e)!.token, variant)
      answers.push(`void ${err(v)}`)
      if (v.j.done === 'suspended') { removalQueued = true; break }
    }
    const again = await request(e, A, { add: await Authn.make() }) // it polls: it asks before the owner can
    answers.push(`again ${err(again)}`)
    const mine = await request(e, P, { remove: A.pub }) // the owner asks to remove A
    answers.push(`owner ${err(mine)}`)
    if (mine.status === 202) removalQueued = true
    else if (again.status === 202) await press(e, voidLink(e)!.token, 'cancel')
  }
  const counter = await request(e, A, { add: await Authn.make() })
  now += ROSTER_WAIT_MS + MIN
  const gone = !(await listed(e, A))
  const en = await enrol(e, await Browser.make(), P)
  row('R8b', removalQueued && rounds === 1, `"${variant}": the removal of A is queued in the first round (${answers.join(', ')})`)
  row('R8b', counter.status === 409 || counter.status === 403, `"${variant}": A's counter-move is refused (${err(counter)})`)
  row('R8b', gone && en.status === 200, `"${variant}": A is off the roster 72 h later and the owner's passkey still certifies (${err(en)})`)
}

// =====================================================================
// R8c: a hostile page stages "add B" with the OWNER's passkey P
// =====================================================================
{
  // Cancel (the right button here), P the only member: P keeps working; the 72 h cooldown stops only its requests
  const e = addr('r8c-cancel'), P = await account(e), B = await Authn.make()
  await request(e, P, { add: B, rq: H })
  const l = voidLink(e)
  row('R8c', l?.kind === 'o', `P is the only live member: the link offers Cancel only (kind ${l?.kind})`)
  const rm = await press(e, l!.token, 'remove')
  row('R8c', rm.status === 400 && rm.j.error === 'choice', `G4c: Remove pressed anyway is refused and the token kept (${err(rm)})`)
  const v = await press(e, l!.token, 'cancel')
  const en = await enrol(e, await Browser.make(), P)
  const ask = await request(e, P, { add: await Authn.make() })
  row('R8c', v.status === 200 && en.status === 200 && ask.status === 403 && ask.j.error === 'cooldown',
    `Cancel: P still certifies a browser at once; only its roster requests wait the 72 h cooldown (${err(v)}, ${err(en)}, ${err(ask)})`)
  now += ROSTER_WAIT_MS + MIN
  const ask2 = await request(e, P, { add: await Authn.make() })
  row('R8c', (await live(e, P)) && !(await listed(e, B)) && ask2.status === 202, `after the cooldown P is a member and may ask again; B never joined (${err(ask2)})`)
}
{
  // a wrong "Remove" (P asked, not an attacker) with attacker A already a member, then the undo in the removal's mail
  const A = await Authn.make(), e = addr('r8c-undo'), P = await account(e, A), B = await Authn.make()
  await request(e, P, { add: B, rq: H })
  const l = voidLink(e)
  const v = await press(e, l!.token, 'remove')
  const lockedOut = await enrol(e, await Browser.make(), P)
  row('R8c', v.status === 200 && v.j.done === 'suspended' && lockedOut.status === 403, `the wrong Remove suspends P (${err(v)}, P's enrolment ${err(lockedOut)})`)
  const u = voidLink(e)
  row('R8c', u?.kind === 'u', `the suspension's own mail carries an undo link (kind ${u?.kind})`)
  const r = await press(e, u!.token, 'undo')
  const en = await enrol(e, await Browser.make(), P)
  const out = await request(e, P, { remove: A.pub })
  row('R8c', r.status === 200 && r.j.done === 'restored' && en.status === 200 && out.status === 202,
    `undo puts P back: it certifies and asks to remove A (${err(r)}, ${err(en)}, ${err(out)})`)
  now += ROSTER_WAIT_MS + MIN
  row('R8c', (await live(e, P)) && !(await listed(e, A)) && (await peerChain(await storedLinks(e))).ok, 'A is removed 72 h later, P a member, and the chain verifies')
}

// =====================================================================
// REV: the lever's "Revert this change" for a ripened ob=1 add
// =====================================================================
{
  const e = addr('rev'), P = await account(e), A = await Authn.make()
  const t0 = now
  const q = await request(e, P, { add: A, rq: H }) // asked for at bento/home's request: ob = 1
  now += ROSTER_WAIT_MS + MIN
  row('REV', q.status === 202 && (await live(e, A)), `the ob=1 add took effect (${err(q)})`)
  const t1 = t0 + HOUR
  const lv = await pullLever('inc-rev', t0 - MIN, t1)
  const links = (() => { const m = [...mailbox].reverse().find((x) => x.to === e); return urlsIn(m).map((u) => parseVoidLink(u)).filter(Boolean) as { token: string; kind: string }[] })()
  row('REV', lv.open === 200 && lv.done && links.length === 1 && links[0].kind === 'v', `the incident mail offers one link, a revert (kind v), and no "remove the passkey that asked" (${JSON.stringify(lv)}, ${links.map((x) => x.kind)})`)
  const r = await press(e, links[0]?.token ?? '', 'revert')
  const ms = await members(e)
  const p = ms.find((m) => m.pub === P.pub), a = ms.find((m) => m.pub === A.pub)
  row('REV', r.status === 200 && r.j.done === 'reverted' && a?.quarantined === true && p?.quarantined === false,
    `revert suspends the ADDED passkey A; the requester P is never suspended (${err(r)}, A q=${a?.quarantined}, P q=${p?.quarantined})`)
  now += ROSTER_WAIT_MS + MIN
  const ask = await request(e, P, { add: await Authn.make() })
  row('REV', !(await listed(e, A)) && (await live(e, P)) && ask.status === 202 && (await peerChain(await storedLinks(e))).ok,
    `72 h later A is gone, P still asks for changes, and the chain verifies (${err(ask)})`)
}

// =====================================================================
// R-cs: a VOIDED change shown to an offline peer at t+73 h
// =====================================================================
{
  const e = addr('rcs'), P = await account(e), A = await Authn.make()
  const t0 = now
  const q = await request(e, P, { add: A, rq: H })
  const pend = (await current(e)).pending
  // everything the requesting (hostile) page holds: what it signed and what the directory answered
  const stolen = { ros: q.ros, signer: P.pub, assertion: q.assertion, rip: q.j.rip, ripSig: q.j.ripSig } as unknown as RosterLink
  row('R-cs', q.status === 202 && q.j.rip === undefined && q.j.ripSig === undefined && !!pend && pend.rip === undefined,
    `neither the request's answer nor the served pending change carries a countersign (${err(q)}, ${Object.keys(q.j)})`)
  await press(e, voidLink(e)!.token, 'cancel')
  now = t0 + 73 * HOUR
  await current(e)
  const head0 = await storedLinks(e)
  const shown = await peerChain([head0[0], stolen])
  const control = await peerChain(head0)
  row('R-cs', control.ok && !shown.ok && head0.length === 1, `at t+73 h the voided change is refused by a peer (${shown.ok ? 'ACCEPTED' : shown.reason}); the stored chain is ros.0 alone and verifies`)
  // positive control: the same shape of change, NOT voided, does verify once it has taken effect
  const e2 = addr('rcs-ctl'), P2 = await account(e2), A2 = await Authn.make()
  await request(e2, P2, { add: A2, rq: H })
  now += 73 * HOUR
  await current(e2)
  const ripe = await peerChain(await storedLinks(e2))
  row('R-cs', ripe.ok && ripe.value.members.some((m) => m.pub === A2.pub), `positive control: an unvoided add, countersigned when it took effect, verifies (${ripe.ok ? 'ok' : ripe.reason})`)
}

// =====================================================================
// R1-adel, R1-burn-adel, R-cs-adel: a deletion a stolen member key stages
// =====================================================================
/** A member's adel. over the current head, on a deletion challenge (its own audience). */
async function askDelete(email: string, a: Authn) {
  const ch = (await api('POST', '/v1/roster/delete/challenge', { email })).j.challenge as string
  const text = buildAdel({ address: email, headHash: await sha256b64u((await current(email)).text), dirNonce: ch })
  const r = await api('POST', '/v1/roster/delete', { email, text, credId: a.cid, assertion: await a.assert(text) })
  return { ...r, text }
}
const rdelOf = async (email: string) => (await storeOf(email)).get('rdel')
for (const voidIt of [false, true]) {
  const A = await Authn.make()
  const e = addr('r1-adel'), P = await account(e, A) // A: a member whose key was stolen
  const t0 = now
  const q = await askDelete(e, A)
  const m = [...mailbox].reverse().find((x) => x.to === e)
  row('R1-adel', q.status === 202 && q.j.ripensAt === t0 + DELETE_WAIT_MS && !!m && /DELETE/.test(m.body) && !!voidLink(e),
    `the staged deletion waits 72 h, and its mail says DELETE with a void link (${err(q)})`)
  if (voidIt) {
    now = t0 + 2 * HOUR
    const v = await press(e, voidLink(e)!.token, 'cancel')
    row('R1-adel', v.status === 200 && v.j.done === 'cancelled', `the owner's void at t+2 h cancels it (${err(v)})`)
  }
  now = t0 + 73 * HOUR
  const c = await current(e)
  const rd = await rdelOf(e)
  if (voidIt) row('R1-adel', !!c.head && !c.j.deleted && !rd && (await live(e, P)), `voided: at t+73 h the account stands, with no deletion record stored or served (${c.head ? 'head' : 'no head'})`)
  else row('R1-adel', !c.head && c.j.error === 'deleted' && !!rd, `control, never voided: at t+73 h the account is deleted (${String(c.j.error)})`)
}
{
  const A = await Authn.make()
  const e = addr('burn-adel'); await account(e, A)
  const q = await askDelete(e, A)
  const real = voidLink(e)
  const pendNow = async () => JSON.stringify((await storeOf(e)).get('pend') ?? null)
  const before = await pendNow()
  const wrong: number[] = []
  for (let i = 0; i < 25; i++) wrong.push((await press(e, randomToken(), i % 2 ? 'cancel' : 'remove', freshIp())).status)
  for (const t of ['', 'x', 'a'.repeat(44), real!.token.slice(0, 42), real!.token + 'A']) wrong.push((await press(e, t, 'cancel', freshIp())).status)
  const after = await pendNow()
  row('R1-burn-adel', q.status === 202 && wrong.every((s) => s === 400) && before !== 'null' && before === after,
    `30 wrong or malformed tokens from 30 IPs: each 400, the waiting deletion untouched (${[...new Set(wrong)]})`)
  const v = await press(e, real!.token, 'cancel')
  row('R1-burn-adel', v.status === 200 && v.j.done === 'cancelled', `then the owner's real link still cancels (${err(v)})`)
  now += 73 * HOUR
  row('R1-burn-adel', !!(await current(e)).head && !(await rdelOf(e)), 'and the account stands at t+73 h')
}
{
  const A = await Authn.make()
  const e = addr('rcs-adel'); await account(e, A)
  const t0 = now
  const q = await askDelete(e, A)
  const pend = (await current(e)).pending
  row('R-cs-adel', q.status === 202 && Object.keys(q.j).sort().join() === 'requestedAt,ripensAt' && !!pend && !('deleted' in (pend as object)) && !(await rdelOf(e)),
    `neither the request's answer nor the served waiting deletion carries a record or signature, and none is stored (${err(q)}, ${Object.keys(q.j)})`)
  await press(e, voidLink(e)!.token, 'cancel')
  now = t0 + 73 * HOUR
  const c = await current(e)
  const st = await api('GET', `${STATUS_ROUTE}?e=${encodeURIComponent(e)}&c=${randomToken()}`)
  row('R-cs-adel', !!c.head && !c.j.deleted && !(await rdelOf(e)) && st.j.state !== 'deleted' && !st.j.deleted,
    `voided, at t+73 h: no deletion record anywhere a peer reads (head, certificate status) (${String(st.j.state)})`)
}

// =====================================================================
// R-dev2: one passkey assertion over a dev2. (G1)
// =====================================================================
{
  const e = addr('dev2'), P = await account(e)
  const NATIVE = await Browser.make(), CK = await Browser.make()
  const c = await webCh(e)
  const dev2 = buildDeviceCert({ kind: 'dev2', devicePub: NATIVE.pub, consentPub: CK.pub, kx: NATIVE.kx, address: e, rosHash: c.rosHash, label: 'An app', via: 'passkey', ceremonyAt: c.at, dirNonce: c.nonce })
  const before = [...(await storeOf(e)).keys()].filter((k) => k.startsWith('wd:') || k.startsWith('log')).length
  const as = await P.assert(dev2)
  const d = await raw(WEB_ROUTES.enrol, JSON.stringify({ text: dev2, rq: H, assertion: { id: P.cid, userHandle: null, ...as } }), S)
  const after = [...(await storeOf(e)).keys()].filter((k) => k.startsWith('wd:') || k.startsWith('log')).length
  row('R-dev2', d.status === 400 && d.j.error === 'text' && d.j.watt === undefined && after === before, `the directory countersigns no passkey-made dev2.: 400 text, nothing stored (${err(d)})`)
  // a browser's certificate, the one passkey-made certificate there is: logged, with ob
  const B = await Browser.make()
  const en = await enrol(e, B, P)
  const rec = (await storeOf(e)).get(`wd:${B.pub}`) as Record<string, unknown> | undefined
  const w = parseWatt(String(en.j.watt))
  const log = [...(await storeOf(e))].filter(([k]) => k.startsWith('log:')).map(([, v]) => v as Record<string, unknown>)
  row('R-dev2', en.status === 200 && rec?.ob === 1 && w.ok && w.value.ob === 1 && log.some((x) => x.k === 'wdev' && x.pub === B.pub && x.rq === H && x.ob === 1),
    `a browser enrolment at bento/home's request is countersigned with ob 1 and logged (${err(en)}, ob ${rec?.ob})`)
  const ci = await checkin(e, B, en.text)
  const v = await peerAccepts(ci)
  row('R-dev2', v.ok && v.tier === 'passkey', `the kernel shows it as passkey sign-in (${v.ok ? v.tier : v.reason})`)
  // the kernel's tier for a passkey-made dev2. that CLAIMS a consent key, even with a directory countersign over it
  const certHash = await sha256b64u(dev2)
  const watt = buildWatt({ certHash, ob: 1, mb: 0, loggedAt: now, expires: now + HOUR, kid: 'dir-1' })
  const forged = { cert: dev2, signer: P.pub, assertion: as as never, watt, wattSig: await signStatement(dirKp.privateKey, watt) }
  const ro = await peerChain(ci.roster ?? [])
  const fv = ro.ok ? await verifyDevice(forged, { roster: ro.value, directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], consentRp: 'bento', now }) : null
  row('R-dev2', !!fv?.ok && fv.value.tier === 'passkey', `a passkey-made dev2. naming a consent key is still passkey tier, never native (${fv?.ok ? fv.value.tier : fv?.reason})`)
}

// =====================================================================
// R11: a hostile SETUP (the attacker's passkey is ros.0); the victim resets
// =====================================================================
{
  const e = addr('r11'), A = await account(e) // the attacker set the address up first
  now += 2 * DAY // the victim finds out at the next ceremony and resets from the mailbox
  const V = await Authn.make()
  const tok = await resetLink(e)
  const rs = await reset(e, V, tok ?? '')
  const st = await stopReset(e, A)
  row('R11', rs.status === 202 && st.status === 403 && st.j.error === 'new-account', `in the first 14 days the attacker's passkey cannot stop the reset (${err(rs)}, ${err(st)})`)
  now += ROSTER_WAIT_MS + MIN
  const ms = await members(e)
  const en = await enrol(e, await Browser.make(), A)
  row('R11', ms.length === 1 && ms[0].pub === V.pub && en.status === 403, `72 h later the victim's passkey is the roster and the attacker's is refused (${err(en)})`)
}

// =====================================================================
// R11-mbx: a mailbox thief resets an account older than 14 days
// =====================================================================
{
  const e = addr('mbx'), P = await account(e)
  now += 30 * DAY
  const T = await Authn.make()
  const rs = await reset(e, T, (await resetLink(e)) ?? '')
  const st = await stopReset(e, P)
  row('R11-mbx', rs.status === 202 && st.status === 200 && st.j.done === 'stopped', `the owner's passkey stops the thief's reset (${err(rs)}, ${err(st)})`)
  now += ROSTER_WAIT_MS + MIN
  row('R11-mbx', (await live(e, P)) && !(await listed(e, T)), 'the owner holds the address 72 h later; the thief\'s passkey never joined')
}

// =====================================================================
// R2: a copied browser key (the hostile page kept W)
// =====================================================================
{
  const e = addr('r2'), P = await account(e)
  const W = await Browser.make() // the honest page and the attacker hold the same key
  const en = await enrol(e, W, P)
  now += 2 * DAY
  const atk = await checkin(e, W, en.text)
  row('R2', atk.status === 200 && (await peerAccepts(atk)).ok, `the copy renews (${err(atk)})`)
  now += 12 * HOUR
  const rt = await retire(e, W) // bento/home's next honest ceremony retires the old key
  const after = await checkin(e, W, en.text)
  row('R2', rt.status === 200 && after.status === 403 && after.j.error === 'retired', `once bento/home retires it, the copy's renewal is refused (${err(rt)}, ${err(after)})`)
  const lastExp = expiresOf(atk)
  row('R2', (await peerAccepts(atk)).ok && lastExp - (now - 12 * HOUR) <= WATT_MAX_MS, 'its last countersign is still accepted offline, for at most 24 h from its renewal')
  now = lastExp
  const dead = await peerAccepts(atk)
  row('R2', !dead.ok && dead.reason === 'expired', `refused at its expiry (${dead.reason})`)
}
{
  // no honest ceremony: the copy lives to the 7-day cap, and no further
  const e = addr('r2cap'), P = await account(e)
  const W = await Browser.make()
  const en = await enrol(e, W, P)
  const c0 = en.c.at
  let last: Renewal | undefined, r: Renewal = { status: 0, j: {}, h: new Headers(), text: '' }
  // bounded: renewals that never stop are a red row, not a hung rig (the cap is 8 renewals at 23 h)
  for (let i = 0; i < 12; i++) { r = await checkin(e, W, en.text); if (r.status !== 200) break; last = r; now += 23 * HOUR }
  row('R2', r.status === 403 && r.j.error === 'cap' && expiresOf(last) === c0 + CEREMONY_CAP_MS, `with no retirement the copy renews to the cap: last countersign ends at ceremony + ${(expiresOf(last) - c0) / HOUR} h, then ${err(r)}`)
  now = expiresOf(last)
  row('R2', !(await peerAccepts(last)).ok, 'and refused at that expiry')
}

// =====================================================================
// R3: a ceremony every 3 h for N hours, no lever
// =====================================================================
for (const N of [6, 48]) {
  const e = addr(`r3-${N}`), P = await account(e)
  const t0 = now
  const certs: { b: Browser; text: string; last?: Renewal }[] = []
  for (let t = 0; t <= N; t += 3) {
    now = t0 + t * HOUR
    const b = await Browser.make(), en = await enrol(e, b, P)
    if (en.status === 200) certs.push({ b, text: en.text })
  }
  const t1 = now
  for (let s = 0; s < 18; s++) {
    for (const c of certs) { const r = await checkin(e, c.b, c.text); if (r.status === 200) c.last = r }
    now += 12 * HOUR
  }
  const lastExp = Math.max(...certs.map((c) => expiresOf(c.last)))
  now = t1 + 7 * DAY + 24 * HOUR
  const any = (await Promise.all(certs.map((c) => peerAccepts(c.last)))).some((v) => v.ok)
  row('R3', certs.length === N / 3 + 1 && lastExp === t1 + CEREMONY_CAP_MS && !any,
    `N=${N} h: ${certs.length} attacker keys; the latest countersign ends at window end + ${(lastExp - t1) / HOUR} h; any accepted at end + 7 d + 24 h: ${any}`)
}

// =====================================================================
// R4: the lever over [t0, t1]; just outside survives
// =====================================================================
{
  const e = addr('r4'), P = await account(e)
  now += HOUR
  const t0 = now
  const B0 = await Browser.make(), B1 = await Browser.make(), B2 = await Browser.make(), B3 = await Browser.make()
  now = t0 - 1; const e0 = await enrol(e, B0, P)
  now = t0; const e1 = await enrol(e, B1, P)
  now = t0 + 30 * MIN
  const A = await Authn.make()
  const q = await request(e, P, { add: A, rq: H })
  const t1 = t0 + HOUR
  now = t1; const e2 = await enrol(e, B2, P)
  now = t1 + 1; const e3 = await enrol(e, B3, P)
  now = t1 + 2 * HOUR
  const lastIn = await checkin(e, B1, e1.text) // B1's newest countersign, which an offline peer may hold
  row('R4', [e0, e1, e2, e3].every((x) => x.status === 200) && q.status === 202 && lastIn.status === 200, `enrolled at t0-1 ms, t0, t1, t1+1 ms and an ob=1 add waits (${[e0, e1, e2, e3, q].map(err)})`)
  const lv = await pullLever('inc-r4', t0, t1)
  const st = [await statusOf(e, e0.text), await statusOf(e, e1.text), await statusOf(e, e2.text), await statusOf(e, e3.text)]
  const pend = (await current(e)).pending
  row('R4', lv.done && st.join() === 'ok,revoked,revoked,ok' && pend === null && !(await listed(e, A)),
    `inside revoked, just outside untouched, the waiting change voided (${JSON.stringify(lv)}, ${st}, pending ${pend ? 'still waits' : 'none'})`)
  const ci = await checkin(e, B1, e1.text)
  row('R4', ci.status === 403 && ci.j.error === 'revoked', `a revoked browser's renewal is refused (${err(ci)})`)
  const off = await peerAccepts(lastIn)
  now = expiresOf(lastIn)
  const offLater = await peerAccepts(lastIn)
  row('R4', off.ok && !offLater.ok, `an OFFLINE peer still accepts the revoked countersign until its expiry, then refuses it (${off.ok}, ${offLater.reason})`)
}

// =====================================================================
// R5: an off-page attacker holds no passkey of the account
// =====================================================================
{
  const e = addr('r5'), P = await account(e), A = await Authn.make()
  const snap = async () => JSON.stringify([...(await storeOf(e))].filter(([k]) => k === 'head' || k === 'pend' || k.startsWith('wd:') || k.startsWith('link:')))
  const s0 = await snap()
  const r1 = await request(e, A, { add: A })
  const r2 = await request(e, A, { add: A, credId: P.cid })
  const r3 = await request(e, P, { add: A, get: { origin: H } })
  const r4 = await request(e, P, { add: A, noAssertion: true })
  const b = await Browser.make()
  const n1 = await enrol(e, b, A)
  const n2 = await enrol(e, b, A, { credId: P.cid })
  const n3 = await enrol(e, b, P, { get: { origin: 'https://evil.example' } })
  const n4 = await enrol(e, b, P, { origin: H })
  const n5 = await enrol(e, b, P, { origin: 'https://evil.example' })
  const got = [r1, r2, r3, r4, n1, n2, n3, n4, n5].map(err)
  const want = ['400 signer', '400 assertion-signature', '400 assertion-origin', '400 assertion-grammar', '403 signer', '403 assertion', '403 assertion', '403 origin', '403 origin']
  row('R5', JSON.stringify(got) === JSON.stringify(want), `every off-page attempt refused by name (${got.join(', ')})`)
  row('R5', (await snap()) === s0, 'and nothing was stored: no head, no waiting change, no certificate')
  const ctl = await enrol(e, b, P)
  row('R5', ctl.status === 200, `positive control: the owner's passkey on the sign-in host enrols the same browser (${err(ctl)})`)
}

// =====================================================================
// R6 / ROR: the relying party's origins (what is SERVED is check-id-hosting.mjs's)
// =====================================================================
{
  const wk = await api('GET', '/.well-known/webauthn', undefined, { origin: null })
  row('R6', wk.status === 404 && wk.h.get('content-type')?.startsWith('application/json') && !/origins/.test(wk.text), `/.well-known/webauthn is not served (${wk.status} ${wk.text})`)
  const got: string[] = []
  for (const o of ['https://bento.page', 'https://home.bento.page', 'https://id.bento.page', 'https://x.signin.id.bento.page', 'https://attacker.example']) {
    const s = await setup(addr('r6'), await Authn.make(), { origin: o })
    got.push(`${o} ${err(s)}`)
  }
  row('R6', got.every((g) => g.endsWith('400 origin')), `a registration from the apex, a sibling, the rp host, a subdomain or a foreign origin is refused (${got.join('; ')})`)
  const ok6 = await setup(addr('r6'), await Authn.make())
  row('R6', ok6.status === 200, `positive control: the sign-in host's registration sets up (${err(ok6)})`)
}

// =====================================================================
// R10: the void page and its route (the browser half: test-directory-void-page.mjs)
// =====================================================================
{
  const e = addr('r10'), P = await account(e)
  await request(e, P, { add: await Authn.make(), rq: H })
  const l = voidLink(e)!
  const mailUrl = urlsIn([...mailbox].reverse().find((x) => x.to === e)).find((u) => u.includes('/void'))!
  row('R10', !!mailUrl && new URL(mailUrl).search === '' && new URL(mailUrl).hash.includes(`t=${l.token}`), 'the token travels only in the fragment, which no browser sends')
  // every Roster object's store, the per-IP counters and spent challenges aside
  const snapshot = () => JSON.stringify([...ROSTER.objs.values()].map((o) => [...o.store.entries()].filter(([k]) => !k.startsWith('spent:')).sort(([a], [b]) => (a < b ? -1 : 1))))
  const s0 = snapshot()
  const page = await call('GET', `/void?t=${l.token}&e=${encodeURIComponent(e)}`, undefined, { 'cf-connecting-ip': freshIp() })
  const js = await call('GET', '/void.js', undefined, { 'cf-connecting-ip': freshIp() })
  row('R10', page.status === 200 && js.status === 200 && snapshot() === s0, 'a scanner GET of the page (even with the token as a query) and its script changes nothing')
  const csp = page.h.get('content-security-policy') ?? ''
  row('R10', /(^|; )default-src 'none'/.test(csp) && /(^|; )script-src 'self'(;|$)/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/unsafe-inline/.test(csp) &&
    page.h.get('x-frame-options') === 'DENY' && page.h.get('x-content-type-options') === 'nosniff' && page.h.get('referrer-policy') === 'no-referrer' && /no-store/.test(page.h.get('cache-control') ?? ''),
  `the page's headers: CSP default-src 'none', script-src 'self' (no inline), frame-ancestors 'none', XFO DENY, nosniff, no referrer, no-store (${csp})`)
  const bad = [await press(e, 'not-a-token', 'cancel'), await press(e, randomToken(), 'cancel'), await press(e, randomToken(), 'remove')]
  row('R10', bad.every((r) => r.status === 400 && r.j.error === 'invalid') && snapshot() === s0, `malformed and well-formed wrong tokens refused, nothing changed (${bad.map(err)})`)
  const v = await press(e, l.token, 'cancel'), again = await press(e, l.token, 'cancel')
  row('R10', v.status === 200 && v.j.done === 'cancelled' && again.status === 409 && again.j.error === 'used', `the real token works once; a replay answers used (${err(v)}, ${err(again)})`)
}

// =====================================================================
// P-wdev, P-ck, P-del: a reset starts a new period, and a deletion ends the
// account (machines key on the account anchor and its period, never the
// address). These hold on the directory today; the rows keep them.
// =====================================================================
/** A copy of passkey `a` under a new credential id: the same key, registered again. */
function sameKey(a: Authn) {
  const c = new Authn()
  c.kp = a.kp; c.pub = a.pub
  crypto.getRandomValues(c.credId)
  return c
}
/** A mailbox reset to passkey `to`, left to take effect (nobody stops it). */
async function resetTo(email: string, to: Authn) {
  const rs = await reset(email, to, (await resetLink(email)) ?? '')
  now += ROSTER_WAIT_MS + MIN
  const c = await current(email)
  return { rs, members: c.head?.members ?? [] }
}
for (const same of [false, true]) {
  const e = addr(same ? 'pw-same' : 'pw'), P = await account(e)
  now += 20 * DAY // past the first 14 days: an ordinary account, reset from its mailbox
  const B = await Browser.make()
  const en = await enrol(e, B, P)
  now += HOUR
  const before = await checkin(e, B, en.text)
  const V = same ? sameKey(P) : await Authn.make()
  // the reset, left to take effect, with the old browser renewing 2 h before it does
  const rs = await reset(e, V, (await resetLink(e)) ?? '')
  now += ROSTER_WAIT_MS - 2 * HOUR
  const late = await checkin(e, B, en.text), lateAt = now
  now += 2 * HOUR + MIN
  const ms = (await current(e)).head?.members ?? []
  const label = same ? 'the reset\'s passkey is the same key' : 'a new passkey'
  row('P-wdev', en.status === 200 && before.status === 200 && rs.status === 202 && ms.length === 1 && ms[0].pub === V.pub,
    `${label}: the browser renewed before the reset, and the reset took effect with that passkey alone (${err(en)}, ${err(before)}, ${err(rs)})`)
  const after = await checkin(e, B, en.text)
  const st = await statusOf(e, en.text)
  row('P-wdev', after.status === 403 && after.j.error === 'revoked' && st === 'revoked',
    `${label}: once the reset takes effect the browser key certified before it is revoked (${err(after)}, status ${st})`)
  // the watt renewed during the wait is still in date. A peer holding the chain after the reset refuses
  // it: the signer is gone from the members (new passkey), or a member only since the reset (same key).
  // A STALE peer, holding only the pre-reset chain the renewal handed out, still accepts it until it
  // expires: at most WATT_MAX_MS (24 h) from the renewal, so at most 24 h after the reset takes effect.
  const fresh = await peerWith(late, await storedLinks(e))
  row('P-wdev', late.status === 200 && expiresOf(late) > now && !fresh.ok && fresh.reason === (same ? 'signer-break' : 'signer-removed'),
    `${label}: a watt renewed 2 h before the reset took effect, still in date, is refused by a peer holding the post-reset chain (${err(late)}, ${fresh.ok ? 'accepted' : fresh.reason})`)
  const stale = await peerAccepts(late)
  row('P-wdev', stale.ok && expiresOf(late) - lateAt <= WATT_MAX_MS,
    `${label}: a stale peer with only the pre-reset chain accepts that watt for at most 24 h from its renewal (${stale.ok ? 'accepted' : stale.reason}, expires ${((expiresOf(late) - lateAt) / HOUR).toFixed(2)} h after it)`)
  // positive control: the period's own browsers work
  const B2 = await Browser.make()
  const en2 = await enrol(e, B2, V)
  now += HOUR
  const ci2 = await checkin(e, B2, en2.text)
  row('P-wdev', en2.status === 200 && ci2.status === 200 && (await peerAccepts(ci2)).ok,
    `${label}: a browser the reset's passkey certifies after it renews and a peer accepts it (${err(en2)}, ${err(ci2)})`)
}

// a consent key (an app's key), on the roster before a reset
class CK {
  pub = ''; kp!: CryptoKeyPair
  static async make() {
    const k = new CK()
    k.kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    k.pub = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k.kp.publicKey)))
    return k
  }
  /** this key's cns. over `text`: purpose roster, audience dir, challenge `nonce`, alive two minutes */
  async cns(text: string, nonce: string) {
    const cns = buildConsent({ rp: CONSENT_RP, purpose: 'roster' as never, docId: null, transcript: (await consentTranscript('dir', nonce, text))!, exp: now + 2 * MIN })
    return { cns, sig: await signStatement(this.kp.privateKey, cns) }
  }
}
/** A roster request adding a passkey, asked by a passkey (assertion) or a consent key (cns.), or adding a consent key (its own proof). */
async function askAdd(email: string, by: Authn | CK, add: Authn | CK) {
  const c = await current(email)
  if (!c.head) return { status: -1, j: { error: 'no-head' } as Record<string, unknown> }
  const ch = await challenge(email)
  const ros = buildRos({ address: email, seq: c.head.seq + 1, prev: await sha256b64u(c.text), members: [...c.head.members, { kind: add instanceof CK ? 'ck' : 'pk', pub: add.pub, quarantined: false }], dirNonce: ch, created: now })
  const body: Record<string, unknown> = { email, ros }
  if (by instanceof CK) Object.assign(body, { signer: by.pub, ...(await by.cns(ros, ch)) })
  else Object.assign(body, { credId: by.cid, assertion: await by.assert(ros) })
  if (add instanceof CK) body.newKey = await add.cns(ros, ch)
  else body.reg = await add.register(b64uDec(ch)!)
  return api('POST', '/v1/roster/request', body)
}
{
  const e = addr('pck'), P = await account(e), C = await CK.make()
  const q = await askAdd(e, P, C)
  now += ROSTER_WAIT_MS + MIN
  const withCk = (await members(e)).some((m) => m.pub === C.pub && m.kind === 'ck')
  now += 20 * DAY
  // positive control: before the reset the consent key speaks for the account
  const ctl = await askAdd(e, C, await Authn.make())
  // a ripe consent key's add takes effect at once (200); a waiting one is cancelled
  if (ctl.status === 202) await press(e, voidLink(e)!.token, 'cancel')
  now += ROSTER_WAIT_MS + MIN // past any cooldown the cancel set
  row('P-ck', q.status === 202 && withCk && (ctl.status === 200 || ctl.status === 202), `the consent key joined and asks for a change before the reset (${err(q)}, ${err(ctl)})`)
  const V = await Authn.make()
  const { rs, members: ms } = await resetTo(e, V)
  const asked = await askAdd(e, C, await Authn.make())
  const served = [...(await storeOf(e)).entries()].filter(([k]) => k.startsWith('link:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => linkOut(v) as RosterLink)
  const peer = await verifyRosterChain(served, { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now, consentRp: CONSENT_RP })
  row('P-ck', rs.status === 202 && ms.length === 1 && ms[0].pub === V.pub && asked.status === 400 && asked.j.error === 'signer',
    `once the reset takes effect its head is the new passkey alone and the consent key's cns. is refused (${err(rs)}, ${ms.map((m) => m.kind)}, ${err(asked)})`)
  row('P-ck', peer.ok && !peer.value.members.some((m) => m.pub === C.pub), `a peer reading the stored chain sees no consent key after the reset (${peer.ok ? 'ok' : peer.reason})`)
}

{
  // delete, then set up again at the same address
  const e = addr('pdel'), P = await account(e)
  const A = await Authn.make()
  await request(e, P, { add: A, rq: H })
  const oldVoid = voidLink(e)!.token // this change's link: ended "late" when the add takes effect
  now += ROSTER_WAIT_MS + MIN
  await current(e)
  const B = await Browser.make()
  const en = await enrol(e, B, P)
  const lateBefore = await press(e, oldVoid, 'cancel')
  row('P-del', en.status === 200 && lateBefore.status === 409 && lateBefore.j.error === 'late', `before the deletion the old account holds a browser key and an ended void link (${err(en)}, ${err(lateBefore)})`)
  const d = await askDelete(e, P)
  now += DELETE_WAIT_MS + MIN
  const gone = await current(e)
  now += HOUR
  const N = await Authn.make()
  const su = await setup(e, N)
  const ask = await request(e, P, { add: await Authn.make() })
  row('P-del', ask.status === 400 && ask.j.error === 'signer', `the old account's passkey cannot ask for a change on the new account (${err(ask)})`)
  const X = await Authn.make()
  const q = await request(e, N, { add: X, rq: H }) // the new account's own waiting change
  const pendBefore = JSON.stringify((await storeOf(e)).get('pend') ?? null)
  const st = await storeOf(e)
  const leftovers = [...st.keys()].filter((k) => k === `wd:${B.pub}` || k === `pk:${P.pub}` || k === `pk:${A.pub}` || k === `cid:${P.cid}`)
  row('P-del', d.status === 202 && gone.j.error === 'deleted' && su.status === 200 && q.status === 202 && leftovers.length === 0,
    `deleted, set up again with a new passkey, and nothing of the old account's keys is stored (${err(d)}, ${String(gone.j.error)}, ${err(su)}, ${err(q)}, left: ${leftovers.join(' ') || 'none'})`)
  const ci = await checkin(e, B, en.text)
  const old = await press(e, oldVoid, 'cancel')
  const pendAfter = JSON.stringify((await storeOf(e)).get('pend') ?? null)
  row('P-del', ci.status === 403 && ci.j.error === 'deleted', `the old browser key's check-in is refused as deleted, never renewed on the new account (${err(ci)})`)
  row('P-del', old.status === 400 && old.j.error === 'invalid' && pendBefore !== 'null' && pendAfter === pendBefore,
    `the old account's void link is unknown to the new one and leaves its waiting change alone (${err(old)})`)
  // positive control: the deletion record outlives the re-setup (it answers the old keys "deleted"),
  // and must not cut the NEW account off: its own browser enrols, renews, and a peer accepts it
  const B3 = await Browser.make()
  const en3 = await enrol(e, B3, N)
  now += HOUR
  const ci3 = await checkin(e, B3, en3.text)
  const pa3 = await peerAccepts(ci3)
  row('P-del', (await storeOf(e)).has('rdel') && en3.status === 200 && ci3.status === 200 && pa3.ok,
    `with the deletion record still stored, the new account's own browser enrols, renews and a peer accepts it (${err(en3)}, ${err(ci3)}, ${pa3.ok ? 'accepted' : pa3.reason})`)
}

// ---------------------------------------------------------------------
const order = ['R1', 'R1-burn', 'R8b', 'R8c', 'REV', 'R-cs', 'R1-adel', 'R1-burn-adel', 'R-cs-adel', 'R-dev2', 'R11', 'R11-mbx', 'R2', 'R3', 'R4', 'R5', 'R6', 'R10', 'P-wdev', 'P-ck', 'P-del']
for (const t of order) console.log(`${(tally[t]?.[1] ? 'RED  ' : 'green')} ${t.padEnd(8)} ${tally[t]?.[0] ?? 0} pass, ${tally[t]?.[1] ?? 0} fail`)
const missing = order.filter((t) => !tally[t])
if (missing.length) { fails++; console.log(`FAIL rows that never ran: ${missing}`) }
console.log(`\ng-rows: ${passes} pass, ${fails} fail`)
process.exit(fails ? 1 : 0)
