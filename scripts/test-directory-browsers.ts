#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: BROWSER CERTIFICATES (option G, SD3), server/directory/src/browsers.js.
//
//   node scripts/test-directory-browsers.ts        (Node ≥ 23.6 strips types natively)
//
// Drives the REAL worker and its Roster Durable Object (in memory, with the
// input gate, as test-directory-roster.ts does) through the sign-in host's and
// bento/home's routes, with a software authenticator for the passkeys and real
// WebCrypto device keys. What it must prove:
//   · a browser challenge is sealed for its audience and address, lives 60 s,
//     is spent before any other check (reuse, a failed assertion, the other
//     audience each use it up), and a challenge for another address is refused;
//   · asking for one costs a per-IP lookup (both routes answer 404 for no
//     account) and one of that IP's challenges for that address, never a count
//     another caller shares, and nothing is stored when one is issued;
//   · the head an enrolment names is the latest RIPENED one;
//   · an enrolment needs bento/home as its opener, an unquarantined passkey
//     member, an assertion from the sign-in host with a counter that moves
//     forward, the challenge's own time, and a device key never enrolled before;
//   · the countersign lives 24 h, never past 7 days after the ceremony, carries
//     ob = 1 for bento/home's requests, and the kernel's verifyDevice accepts
//     the certificate with the roster the check-in returns;
//   · a renewal is refused for an unknown key, a revoked one (sign out
//     everywhere, a removed or suspended passkey) and past the 7 days, and
//     carries the published incident records; an unreadable list is a 500;
//   · a browser key retires itself (wret., no successor) over a challenge of
//     its own audience: only a browser key this address enrolled, the kernel's
//     signature check before the challenge is spent, single use, logged, never
//     mailed, never a revocation (status: retired), never a gate at a new
//     ceremony, and remembered past the certificates' sweep and a suspension
//     undone;
//   · a member's sign-out everywhere (wout.) is checked by the kernel's verifyWout
//     alone, the directory spending first and keeping the counter and the
//     per-account limit (4b, 4d);
//   · the event log carries ob on every entry; the status route reports the
//     standing; CORS is per route, and a path that is no route gets none;
//   · the post-quantum seals (pqseal.js): none unless PQ_SEALS is exactly
//     "on" (wrangler.toml ships "on" from day 1); while on, a check-in carries an
//     ML-DSA-65 chain seal over every link from seq 0 and a device seal over
//     its own watt., under the context string, that the kernel's proof parser
//     takes; a missing or broken key renews nothing; a chain linked before the
//     switch, and one that grew since, is sealed whole at its next check-in.

import worker, { Roster, Ledger, ObIndex, RosterLog } from '../server/directory/src/worker.js'
import * as workerModule from '../server/directory/src/worker.js'
import { addressKey } from '../server/directory/src/address.js'
import { issueChallenge } from '../server/directory/src/challenge.js'
import { parseResetLink } from '../server/directory/src/links.js'
import { HOME_ORIGIN, SIGNIN_ORIGIN, passkeyOrigins } from '../server/directory/src/passkey.js'
import { parseSetupLink } from '../server/directory/src/links.js'
import { HOW, REQUESTERS } from '../server/directory/src/roster.js'
import { BROWSER_LIMITS, OWN_HOW, incidentsOf } from '../server/directory/src/browsers.js'
import { HOME_ROUTES, WEB_ROUTES, STATUS_ROUTE } from '../server/directory/src/seam.js'
import { b64uDec, b64uEnc, sha256b64u, signStatement } from '../kernel/src/statements.ts'
import { buildRos, buildWout, parseRos, verifyRosterChain, ROSTER_RP_ID, ROSTER_WEB_ORIGINS, ROSTER_WAIT_MS, type Member, type RosterLink } from '../kernel/src/roster.ts'
import { buildDeviceCert, buildWren, buildWret, parseWatt, verifyDevice, verifyInc, CEREMONY_CAP_MS, WATT_MAX_MS } from '../kernel/src/devices.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
// @ts-ignore: a .mjs helper
import { directoryLogEnv } from './lib/directory-log-env.mjs'
import { parseLeaf, commitOf } from '../server/directory/src/rosterlog.js'
import { PQ_ALG, PQ_CONTEXT, chainSealText, deviceSealText } from '../server/directory/src/pqseal.js'
import { parseProof, parsePqPins, createProofResolver } from '../kernel/src/identityport.ts'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { main as pqkeys } from '../server/directory/pqkeys.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { LIMITS } = workerModule

let fails = 0, passes = 0
const ok = (c: unknown, n: string) => { if (c) { passes++; if (process.env.ROWS) console.log('ok   ' + n) } else { fails++; console.log('FAIL ' + n) } }

// ---------- clock ----------
let now = Date.parse('2026-11-09T09:00:00Z')
Date.now = () => now
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR

// ---------- in-memory Durable Object namespaces ----------
// A Durable Object's INPUT GATE: one event at a time, and the gate opens only
// while the object waits on outgoing I/O (here, the mailer). Without it, every
// concurrent request would read storage before any of them wrote, which the
// runtime never allows, and races the runtime does allow (a request arriving
// during a slow send) would look the same as ones it prevents.
class Gate {
  busy = false; q: (() => void)[] = []
  async enter() { if (!this.busy) { this.busy = true; return } await new Promise<void>((r) => this.q.push(r)) }
  leave() { const n = this.q.shift(); if (n) n(); else this.busy = false }
}
const inObject = new AsyncLocalStorage<Gate>()
/** Run outgoing I/O with the current object's gate open, as the runtime does. */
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
  const ns = {
    objs,
    jurisdiction() { return this }, idFromName: (n: string) => n,
    get(id: string) {
      if (!objs.has(id)) {
        const store = new Map<string, unknown>()
        allStores.push(store)
        const rec = { obj: null as unknown as Obj, store, alarm: null as number | null, gate: new Gate() }
        const state = {
          // the gate stays closed: I/O inside `f` does not open it (rig: no current gate)
          id: { toString: () => id },
          blockConcurrencyWhile: <T>(f: () => Promise<T>) => inObject.run(undefined as never, f),
          storage: {
            async get(k: string) { return structuredClone(store.get(k)) },
            async put(k: string, v: unknown) { store.set(k, structuredClone(v)) },
            async delete(k: string | string[]) { for (const x of [].concat(k as never)) store.delete(x) },
            async list(o?: { prefix?: string; limit?: number }) {
              const all = [...store].filter(([k]) => !o?.prefix || k.startsWith(o.prefix)).sort(([a], [b]) => (a < b ? -1 : 1))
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
      return { fetch: (u: string | Request, init?: RequestInit) => obj.fetch(u instanceof Request ? u : new Request(u, init)) }
    },
  }
  return ns
}

// ---------- env + mail capture ----------
type Mail = { to: string; subject: string; body: string; kind: string; code?: string }
const mailbox: Mail[] = []
let mailDown = false
/** when set, the next send goes here instead (a hung or late mailer) */
let mailHook: ((m: Mail) => Promise<void> | void) | null = null
// the directory's online countersign key (dir-1), and its public half as a peer would pin it
const dirKp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const DIR_PUB = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', dirKp.publicKey)))
const env: Record<string, unknown> = {
  ...directoryLogEnv(RosterLog, outgoing), DIR_KID: 'dir-1', CHALLENGE_KEY: 'k'.repeat(48), DIR_KEY_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', dirKp.privateKey)),
  MAILER: { send: (m: Mail) => outgoing(() => { if (mailHook) return mailHook(m); if (mailDown) throw new Error('mailer down'); mailbox.push(m) }) },
}
const ROSTER = namespace(Roster as never)
env.ROSTER = ROSTER
env.LEDGER = namespace(Ledger as never)
env.OBINDEX = namespace(ObIndex as never) // the incident lever's day index and records (obindex.js)
/** Did the request reach the hung send? Bounded, so a request that never gets there fails a row instead of hanging the rig. */
async function reached(h: { called: Promise<void> }) {
  let t: ReturnType<typeof setTimeout> | undefined
  const r = await Promise.race([h.called.then(() => true), new Promise<boolean>((res) => { t = setTimeout(() => res(false), 2000) })])
  clearTimeout(t)
  if (!r) mailHook = null
  return r
}
/** The next send hangs until `release(true)` (delivered) or `release(false)` (fails late). */
function hangNext() {
  let release!: (ok: boolean) => void, called!: () => void
  const calledP = new Promise<void>((r) => { called = r })
  const done = new Promise<boolean>((r) => { release = r })
  mailHook = async (m) => { mailHook = null; called(); if (!(await done)) throw new Error('mailer failed late'); mailbox.push(m) }
  return { called: calledP, release }
}

const S = 'https://signin.id.bento.page'
let ipN = 0
const freshIp = () => `10.1.${Math.floor(++ipN / 250)}.${ipN % 250}`
async function api(method: string, path: string, body?: unknown, o: { ip?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': o.ip ?? freshIp() }
  if (o.origin !== null) headers.origin = o.origin ?? S
  const r = await worker.fetch(new Request('https://id.bento.page' + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body), headers,
  }), env as never)
  const text = await r.text()
  let j: Record<string, unknown> = {}
  try { j = JSON.parse(text) } catch { /* empty */ }
  return { status: r.status, j, h: r.headers, text }
}
const responses: { what: string; status: number; h: Headers; text: string }[] = []
async function seen(what: string, p: Promise<Awaited<ReturnType<typeof api>>>) { const r = await p; responses.push({ what, status: r.status, h: r.h, text: r.text }); return r }

async function rosterObj(email: string) {
  const id = await addressKey(email)
  ROSTER.get(id)
  return ROSTER.objs.get(id)!
}
async function doOp(email: string, op: string, args: Record<string, unknown> = {}) {
  const r = await ROSTER.get(await addressKey(email)).fetch('https://roster/op', { method: 'POST', body: JSON.stringify({ op, ...args }) })
  return { status: r.status, j: await r.json() as Record<string, unknown> }
}

// ---------- a software authenticator ----------
const te = new TextEncoder()
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o }
function rawToDer(raw: Uint8Array) {
  const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0] & 0x80) v = cat(new Uint8Array([0]), v); return cat(new Uint8Array([2, v.length]), v) }
  const body = cat(int(raw.slice(0, 32)), int(raw.slice(32)))
  return cat(new Uint8Array([0x30, body.length]), body)
}
const cdjOf = (o: Record<string, unknown>) => b64uEnc(te.encode(JSON.stringify(o)))

type RegOpts = { origin?: string; rpId?: string; flags?: number; alg?: number; type?: string; cross?: unknown; top?: string; cdj?: string; extraCoseKey?: boolean; trailing?: boolean; noAt?: boolean; dupAlg?: boolean }
type GetOpts = { origin?: string; rpId?: string; flags?: number; count?: number }
class Authn {
  pub = ''; credId = new Uint8Array(32); count = 0; kp!: CryptoKeyPair
  static async make() {
    const a = new Authn()
    a.kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    a.pub = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', a.kp.publicKey)))
    crypto.getRandomValues(a.credId)
    return a
  }
  get cid() { return b64uEnc(this.credId) }
  async register(challenge: Uint8Array, o: RegOpts = {}) {
    const raw = b64uDec(this.pub)!
    const x = raw.slice(1, 33), y = raw.slice(33)
    const alg = o.alg ?? -7
    const algBytes = alg === -7 ? new Uint8Array([0x26]) : alg === -8 ? new Uint8Array([0x27]) : new Uint8Array([0x39, 0x01, 0x00]) // -257
    // dupAlg: label 3 twice, RS256 first and ES256 last, so a reader that keeps the last value sees a good key
    const cose = cat(new Uint8Array([o.extraCoseKey || o.dupAlg ? 0xa6 : 0xa5, 0x01, 0x02]), o.dupAlg ? new Uint8Array([0x03, 0x39, 0x01, 0x00]) : new Uint8Array(0), new Uint8Array([0x03]), algBytes, new Uint8Array([0x20, 0x01, 0x21, 0x58, 0x20]), x,
      new Uint8Array([0x22, 0x58, 0x20]), y, o.extraCoseKey ? new Uint8Array([0x04, 0x01]) : new Uint8Array(0))
    const flags = o.flags ?? (0x45)
    const cnt = new Uint8Array([0, 0, 0, this.count])
    const att = o.noAt ? new Uint8Array(0) : cat(new Uint8Array(16), new Uint8Array([0, this.credId.length]), this.credId, cose)
    const ad = cat(await sha256(te.encode(o.rpId ?? 'id.bento.page')), new Uint8Array([o.noAt ? flags & ~0x40 : flags]), cnt, att, o.trailing ? new Uint8Array([0]) : new Uint8Array(0))
    const cd: Record<string, unknown> = { type: o.type ?? 'webauthn.create', challenge: b64uEnc(challenge ?? new Uint8Array(16)), origin: o.origin ?? S }
    cd.crossOrigin = o.cross ?? false
    if (o.top) cd.topOrigin = o.top
    return { clientDataJSON: o.cdj ?? cdjOf(cd), authenticatorData: b64uEnc(ad) }
  }
  async assert(text: string, o: GetOpts = {}) {
    if (o.count !== undefined) this.count = o.count
    const c = this.count
    const ad = cat(await sha256(te.encode(o.rpId ?? 'id.bento.page')), new Uint8Array([o.flags ?? 0x05, (c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]))
    const cdj = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: b64uEnc(await sha256(te.encode(text))), origin: o.origin ?? S, crossOrigin: false }))
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.kp.privateKey, cat(ad, await sha256(cdj)) as BufferSource))
    return { authenticatorData: b64uEnc(ad), clientDataJSON: b64uEnc(cdj), signature: b64uEnc(rawToDer(sig)) }
  }
}

// ---------- flows ----------
async function challenge(email: string) {
  const r = await seen('challenge', api('POST', '/v1/roster/challenge', { email }))
  return r.j.challenge as string
}
/** Ask for a setup link through the route and read the token out of the mailed link (null: nothing was mailed). */
async function setupToken(email: string, ip?: string) {
  const n = mailbox.length
  const r = await seen('setup-start', api('POST', '/v1/roster/setup/start', { email }, { ip }))
  if (r.status !== 202) return null
  const m = mailbox.slice(n).find((x) => x.to === email && x.kind === 'setup')
  const urls = m?.body.match(/https?:\/\/\S+/g) ?? []
  const l = urls.length === 1 ? parseSetupLink(urls[0]) : null
  return l && l.address === email ? l.token : null
}
async function setup(email: string, a: Authn, o: { token?: string; reg?: RegOpts; origin?: string | null; ch?: string } = {}) {
  const token = o.token ?? (await setupToken(email))!
  const ch = o.ch ?? await challenge(email)
  const reg = await a.register(b64uDec(ch)!, o.reg)
  return seen('setup', api('POST', '/v1/roster/setup', { email, token, dirNonce: ch, reg }, { origin: o.origin }))
}
async function head(email: string) { return seen('head', api('GET', `/v1/roster?e=${encodeURIComponent(email)}`)) }
async function current(email: string) {
  const h = await head(email)
  const p = await parseRos(h.j.ros as string)
  return { text: h.j.ros as string, head: p.ok ? p.value : null, pending: h.j.pending as Record<string, unknown> | null }
}
type ReqOpts = {
  add?: Authn; remove?: string; members?: Member[]; signer?: Authn; credId?: string; rq?: string; created?: number
  seq?: number; prev?: string; reg?: unknown; regOpts?: RegOpts; get?: GetOpts; origin?: string | null; ch?: string; noAssertion?: boolean; sameNonceAs?: string
  address?: string
}
async function request(email: string, signer: Authn, o: ReqOpts) {
  const c = await current(email)
  if (!c.head) return { status: -1, j: { error: 'no-head' } as Record<string, unknown>, h: new Headers(), text: '', ros: '' }
  const ch = o.ch ?? await challenge(email)
  let members = o.members ?? c.head.members.slice()
  if (!o.members) {
    if (o.add) members = [...members, { kind: 'pk', pub: o.add.pub, quarantined: false }]
    if (o.remove) members = members.filter((m) => m.pub !== o.remove)
  }
  const ros = buildRos({ address: o.address ?? email, seq: o.seq ?? c.head.seq + 1, prev: o.prev ?? await sha256b64u(c.text), members, dirNonce: ch, created: o.created ?? now })
  const assertion = o.noAssertion ? undefined : await signer.assert(ros, o.get)
  const reg = o.reg !== undefined ? o.reg : o.add ? await o.add.register(b64uDec(ch)!, o.regOpts) : undefined
  const r = await seen('request', api('POST', '/v1/roster/request', { email, ros, credId: o.credId ?? signer.cid, assertion, reg, rq: o.rq }, { origin: o.origin }))
  return { ...r, ros }
}
const NOMAIL: Mail = { to: '', subject: '', body: '', kind: '' }
const lastMail = (to: string) => [...mailbox].reverse().find((m) => m.to === to)
const mailsTo = (to: string) => mailbox.filter((m) => m.to === to)
async function plant(email: string, mutate: (store: Map<string, unknown>) => void) { mutate((await rosterObj(email)).store) }
/** Run an object's alarm as the platform does: the alarm is cleared, then the handler may set the next one. */
async function fire(o: { obj: Obj; alarm: number | null }) { o.alarm = null; await o.obj.alarm!() }
const when = (t: number) => new Date(t).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
const DIR_KEYS = { 'dir-1': DIR_PUB }
/** The stored chain as a peer would get it, through the kernel's verifier. */
async function chainOf(email: string) {
  const store = (await rosterObj(email)).store
  const links = [...store.entries()].filter(([k]) => k.startsWith('link:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => {
    const l = v as Record<string, unknown>
    const out: Record<string, unknown> = { ros: l.ros, rip: l.rip, ripSig: l.ripSig }
    if (l.kind === 'member') { out.signer = l.signer; out.assertion = l.assertion }
    if (l.voided) out.voided = l.voided
    return out as unknown as RosterLink
  })
  return verifyRosterChain(links, { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now })
}


// ---------- browser flows ----------
const H = HOME_ORIGIN
type R = Awaited<ReturnType<typeof api>>
async function raw(method: string, path: string, body: string | undefined, origin: string | null, ip?: string): Promise<R> {
  const headers: Record<string, string> = { 'content-type': 'text/plain;charset=UTF-8', 'cf-connecting-ip': ip ?? freshIp() }
  if (origin !== null) headers.origin = origin
  let r: Response
  // an exception that escapes the worker is a refused row, never a crashed rig
  try { r = await worker.fetch(new Request('https://id.bento.page' + path, { method, body, headers }), env as never) } catch { return { status: -1, j: {}, h: new Headers(), text: '' } }
  const text = await r.text()
  let j: Record<string, unknown> = {}
  try { j = JSON.parse(text) } catch { /* empty */ }
  responses.push({ what: `${method} ${path}`, status: r.status, h: r.headers, text })
  return { status: r.status, j, h: r.headers, text }
}
const webCh = (address: string, o: { ip?: string; origin?: string | null } = {}) => raw('POST', WEB_ROUTES.challenge, JSON.stringify({ address }), o.origin === undefined ? S : o.origin, o.ip)
const homeCh = (address: string, o: { ip?: string; origin?: string | null } = {}) => raw('POST', HOME_ROUTES.challenge, JSON.stringify({ address }), o.origin === undefined ? H : o.origin, o.ip)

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
  text(address: string, c: { nonce: string; at: number; rosHash: string }, label: string | null = 'Chrome on Mac') {
    return buildDeviceCert({ kind: 'wdev', devicePub: this.pub, consentPub: null, kx: this.kx, address, rosHash: c.rosHash, label, via: 'passkey', ceremonyAt: c.at, dirNonce: c.nonce })
  }
  async wren(address: string, challenge: string, key = this.W.privateKey) {
    const text = buildWren({ devicePub: this.pub, address, challenge })
    return { wren: text, sig: await signStatement(key, text) }
  }
}
type ChOk = { nonce: string; at: number; rosHash: string }
async function chOf(address: string) { return (await webCh(address)).j as unknown as ChOk }
type EnrolOpts = { ch?: ChOk; text?: string; rq?: unknown; signer?: Authn; signText?: string; get?: GetOpts; origin?: string | null; ip?: string; credId?: string }
async function enrol(address: string, b: Browser, a: Authn, o: EnrolOpts = {}) {
  const ch = o.ch ?? await chOf(address)
  const text = o.text ?? b.text(address, ch)
  const as = await (o.signer ?? a).assert(o.signText ?? text, o.get)
  const body = { text, rq: o.rq === undefined ? H : o.rq, assertion: { id: o.credId ?? (o.signer ?? a).cid, userHandle: null, ...as } }
  const r = await raw('POST', WEB_ROUTES.enrol, JSON.stringify(body), o.origin === undefined ? S : o.origin, o.ip)
  return { ...r, text, ch }
}
async function checkin(address: string, b: Browser, o: { nonce?: string; pin?: string; key?: CryptoKey; origin?: string | null; wrenAddress?: string; ip?: string } = {}) {
  const nonce = o.nonce ?? (await homeCh(address)).j.nonce as string
  const w = await b.wren(o.wrenAddress ?? address, nonce, o.key)
  return { ...(await raw('POST', HOME_ROUTES.checkin, JSON.stringify({ ...w, ...(o.pin !== undefined ? { pin: o.pin } : {}) }), o.origin === undefined ? H : o.origin, o.ip)), nonce }
}
const logOf = async (email: string) => ((await doOp(email, 'logQuery', { from: 0, to: now })).j.entries ?? []) as Record<string, unknown>[]
const storeOf = async (email: string) => (await rosterObj(email)).store
const err = (r: { status: number; j: Record<string, unknown> }) => `${r.status} ${r.j.error ?? ''}`

// =====================================================================
// 0. the origins, and an account to work on
// =====================================================================
ok(HOME_ORIGIN === 'https://home.bento.page' && REQUESTERS.length === 1 && REQUESTERS[0] === HOME_ORIGIN, 'bento/home is the one opener, named once (passkey.js)')
ok(!passkeyOrigins().includes(HOME_ORIGIN), 'bento/home is never a ceremony origin')
ok(BROWSER_LIMITS.challengeTtlMs === 60_000 && WATT_MAX_MS === 24 * HOUR && CEREMONY_CAP_MS === 7 * DAY, 'a browser challenge lives 60 s; a countersign 24 h; the cap is 7 days (X4)')
const ana = 'ana@example.com', A1 = await Authn.make()
ok((await setup(ana, A1)).status === 200, 'ana is set up with one passkey')
const anaHead = async () => ((await storeOf(ana)).get('head') ?? { hash: '', seq: -1, ros: '' }) as { hash: string; seq: number; ros: string }

// =====================================================================
// 1. the challenge routes
// =====================================================================
{
  const c = await webCh(ana)
  const head = await anaHead()
  ok(c.status === 200 && /^[A-Za-z0-9_-]{22,86}$/.test(c.j.nonce as string) && c.j.at === now && c.j.rosHash === head.hash && Object.keys(c.j).length === 3,
    `web challenge → 200 {nonce, at = the directory's now, rosHash = the head} (${err(c)})`)
  ok(c.h.get('access-control-allow-origin') === SIGNIN_ORIGIN && /Origin/.test(c.h.get('vary') ?? ''), 'web challenge: CORS to the sign-in host alone, Vary: Origin')
  const hc = await homeCh(ana)
  ok(hc.status === 200 && typeof hc.j.nonce === 'string' && Object.keys(hc.j).length === 1, `home challenge → 200 {nonce} (${err(hc)})`)
  ok(hc.h.get('access-control-allow-origin') === H && /Origin/.test(hc.h.get('vary') ?? ''), 'home challenge: CORS to bento/home alone, Vary: Origin')
  ok((await webCh('nobody@example.com')).status === 404 && (await homeCh('nobody@example.com')).status === 404, 'both answer 404 for an address with no account')
  ok((await webCh(ana, { origin: H })).j.error === 'origin' && (await webCh(ana, { origin: null })).j.error === 'origin' && (await webCh(ana, { origin: 'https://attacker.example' })).status === 403,
    'web challenge from bento/home, another page or no Origin → 403 origin')
  ok((await homeCh(ana, { origin: S })).j.error === 'origin' && (await homeCh(ana, { origin: null })).status === 403, 'home challenge from the sign-in host or no Origin → 403 origin')
  // the audiences are apart from the roster's: a browser challenge is no roster challenge
  const wn = (await webCh(ana)).j.nonce as string
  const rr = await request(ana, A1, { add: await Authn.make(), ch: wn })
  ok(rr.status === 400 && rr.j.error === 'nonce', `a sign-in host challenge in a roster request → 400 nonce (${err(rr)})`)
  const rc = (await api('POST', '/v1/roster/challenge', { email: ana })).j.challenge as string
  const head0 = await anaHead()
  const rb = await enrol(ana, await Browser.make(), A1, { ch: { nonce: rc, at: Number(new DataView(b64uDec(rc)!.buffer).getBigUint64(0)), rosHash: head0.hash } })
  ok(rb.status === 400 && rb.j.error === 'nonce', `a roster challenge in a wdev. → 400 nonce (${err(rb)})`)
  ok((await raw('POST', WEB_ROUTES.challenge, '{"address":"bad"}', S)).j.error === 'bad-address' && (await raw('POST', WEB_ROUTES.challenge, 'nope', S)).j.error === 'bad-request', 'a bad address or body → 400')
  // nothing is stored when one is issued
  const before = JSON.stringify([...(await storeOf(ana)).entries()])
  for (let i = 0; i < 10; i++) { await webCh(ana); await homeCh(ana) }
  ok(JSON.stringify([...(await storeOf(ana)).entries()]) === before, 'twenty challenges store nothing in the address\'s object (nothing to fill, nothing to evict)')
}
{
  // the 404 routes spend the per-IP lookup budget GET /v1/roster spends
  const ip = freshIp()
  for (let i = 0; i < LIMITS.ip.lookup; i++) await api('GET', `/v1/roster?e=n${i}@example.com`, undefined, { ip })
  const r = await webCh(ana, { ip }), r2 = await homeCh(ana, { ip })
  ok(r.status === 429 && r2.status === 429, `after ${LIMITS.ip.lookup} lookups from one IP, both challenge routes → 429 (${r.status}, ${r2.status})`)
  ok((await webCh(ana)).status === 200, 'control: another IP gets one')
}
{
  const ip = freshIp(), st: number[] = []
  for (let i = 0; i <= LIMITS.ip.challengeAddr; i++) st.push((await webCh(ana, { ip })).status)
  ok(LIMITS.ip.challengeAddr === 20 && st.slice(0, -1).every((x) => x === 200) && st[st.length - 1] === 429, `enrolment challenge #${LIMITS.ip.challengeAddr + 1} for one address from one IP → 429 (last ${st[st.length - 1]})`)
  // renewals are counted apart: many tabs renewing never use up a new sign-in, nor the reverse
  const hs: number[] = []
  for (let i = 0; i <= LIMITS.ip.challengeAddrHome; i++) hs.push((await homeCh(ana, { ip })).status)
  ok(LIMITS.ip.challengeAddrHome === 20 && hs.slice(0, -1).every((x) => x === 200) && hs[hs.length - 1] === 429,
    `with the enrolment count used up, that IP still gets ${LIMITS.ip.challengeAddrHome} renewal challenges, then 429 (last ${hs[hs.length - 1]})`)
  ok((await webCh('nobody@example.com', { ip })).status === 404, 'the same IP may still ask about another address')
  ok((await webCh(ana)).status === 200 && (await homeCh(ana)).status === 200, 'and that IP\'s flood leaves every other caller\'s challenges for the address alone (no shared count)')
}

// =====================================================================
// 2. enrolment
// =====================================================================
const B1 = await Browser.make()
let anaWatt = ''
{
  const e = await enrol(ana, B1, A1)
  ok(e.status === 200 && e.j.ok === true && e.j.wdev === e.text && typeof e.j.watt === 'string' && Object.keys(e.j).length === 3, `enrol → 200 {ok, wdev: the text, watt} (${err(e)})`)
  ok(e.h.get('access-control-allow-origin') === SIGNIN_ORIGIN, 'enrol: CORS to the sign-in host')
  const w = parseWatt(e.j.watt as string)
  ok(w.ok && w.value.certHash === await sha256b64u(e.text) && w.value.ob === 1 && w.value.mb === 0 && w.value.loggedAt === now && w.value.expires === now + WATT_MAX_MS && w.value.kid === 'dir-1',
    `the countersign: this certificate, ob 1 (bento/home asked), mb 0 (the address is confirmed), logged now, 24 h, kid dir-1 (${e.j.watt})`)
  anaWatt = e.j.watt as string
  const reuse = await enrol(ana, await Browser.make(), A1, { ch: e.ch })
  ok(reuse.status === 400 && reuse.j.error === 'nonce', `the same challenge again (a new key) → 400 nonce (${err(reuse)})`)
  const log = (await logOf(ana)).filter((x) => x.k === 'wdev')
  ok(log.length === 1 && log[0]?.pub === B1.pub && log[0]?.by === A1.pub && log[0]?.os === S && log[0]?.rq === H && log[0]?.co === S && log[0]?.ob === 1 && log[0]?.at === now,
    'the enrolment is logged: the device key and the passkey in full, the Origin, the opener, the ceremony origin, ob 1, the time')
  const again = await enrol(ana, B1, A1)
  ok(again.status === 409 && again.j.error === 'device-known', `a device key enrols once (a fresh key per ceremony) → 409 device-known (${err(again)})`)
}
{
  // 60 seconds
  const ch = await chOf(ana)
  now += BROWSER_LIMITS.challengeTtlMs + 1
  const late = await enrol(ana, await Browser.make(), A1, { ch })
  ok(late.status === 400 && late.j.error === 'nonce', `a challenge 60 s + 1 ms old → 400 nonce (${err(late)})`)
  const ch2 = await chOf(ana)
  now += BROWSER_LIMITS.challengeTtlMs
  const edge = await enrol(ana, await Browser.make(), A1, { ch: ch2 })
  ok(edge.status === 200, `control: at exactly 60 s it is still good (${err(edge)})`)
  const hn = (await homeCh(ana)).j.nonce as string
  now += BROWSER_LIMITS.challengeTtlMs + 1
  const hl = await checkin(ana, B1, { nonce: hn })
  ok(hl.status === 400 && hl.j.error === 'nonce', `a home challenge 60 s + 1 ms old → 400 nonce (${err(hl)})`)
}
{
  // the audiences: each challenge is spent at the wrong door too
  const hn = (await homeCh(ana)).j.nonce as string
  const head = await anaHead()
  const B = await Browser.make()
  const x = await enrol(ana, B, A1, { ch: { nonce: hn, at: now, rosHash: head.hash } })
  ok(x.status === 400 && x.j.error === 'nonce', `a bento/home challenge in a wdev. → 400 nonce (${err(x)})`)
  const after = await checkin(ana, B1, { nonce: hn })
  ok(after.status === 400 && after.j.error === 'nonce', `and it is used up: the same challenge in a renewal → 400 nonce (${err(after)})`)
  const wn = await chOf(ana)
  const y = await checkin(ana, B1, { nonce: wn.nonce })
  ok(y.status === 400 && y.j.error === 'nonce', `a sign-in host challenge in a wren. → 400 nonce (${err(y)})`)
  const z = await enrol(ana, B, A1, { ch: wn })
  ok(z.status === 400 && z.j.error === 'nonce', `and it is used up: the same challenge in an enrolment → 400 nonce (${err(z)})`)
  const ctl = await enrol(ana, B, A1)
  ok(ctl.status === 200, `control: a fresh challenge enrols the same browser (${err(ctl)})`)
}
{
  // another address's challenge
  const bea = 'bea@example.com', Bp = await Authn.make()
  await setup(bea, Bp)
  const bc = await chOf(bea)
  const head = await anaHead()
  const B = await Browser.make()
  const x = await enrol(ana, B, A1, { ch: { ...bc, rosHash: head.hash } })
  ok(x.status === 400 && x.j.error === 'nonce', `a challenge issued for another address → 400 nonce (${err(x)})`)
  const hb = (await homeCh(bea)).j.nonce as string
  const y = await checkin(ana, B1, { nonce: hb })
  ok(y.status === 400 && y.j.error === 'nonce', `a renewal on another address's challenge → 400 nonce (${err(y)})`)
}
{
  // a failed assertion burns its challenge
  const B = await Browser.make()
  const ch = await chOf(ana)
  const bad = await enrol(ana, B, A1, { ch, signText: 'wdev.something-else' })
  ok(bad.status === 403 && bad.j.error === 'assertion', `an assertion over another text → 403 assertion (${err(bad)})`)
  const good = await enrol(ana, B, A1, { ch })
  ok(good.status === 400 && good.j.error === 'nonce', `then the right assertion on the same challenge → 400 nonce: the failure spent it (${err(good)})`)
  const home = await enrol(ana, B, A1, { get: { origin: H } })
  ok(home.status === 403 && home.j.error === 'assertion', `an assertion made on bento/home's origin → 403 assertion (${err(home)})`)
  const rp = await enrol(ana, B, A1, { get: { rpId: 'bento.page' } })
  ok(rp.status === 403 && rp.j.error === 'assertion', `an assertion for rp bento.page → 403 assertion (${err(rp)})`)
  // the stored counter, on another account (ana's passkey stays at 0)
  const gil = 'gil@example.com', G1 = await Authn.make()
  await setup(gil, G1)
  const c5 = await enrol(gil, await Browser.make(), G1, { get: { count: 5 } })
  ok(c5.status === 200, `an assertion with counter 5 enrols (${err(c5)})`)
  const c3 = await enrol(gil, await Browser.make(), G1, { get: { count: 3 } })
  ok(c3.status === 403 && c3.j.error === 'assertion', `then one with counter 3 → 403 assertion (the stored counter) (${err(c3)})`)
}
{
  // the rest of the order
  const B = await Browser.make()
  const ch = await chOf(ana)
  const t1 = await enrol(ana, B, A1, { ch, text: B.text(ana, { ...ch, at: ch.at + 1 }) })
  ok(t1.status === 400 && t1.j.error === 'ceremony', `a ceremony time that is not the challenge's → 400 ceremony (${err(t1)})`)
  const old = await sha256b64u('ros.not-a-head')
  const t2 = await enrol(ana, B, A1, { text: undefined, ch: { ...(await chOf(ana)), rosHash: old } })
  ok(t2.status === 400 && t2.j.error === 'head', `a rosHash that is not the head → 400 head (${err(t2)})`)
  const rq = await enrol(ana, B, A1, { rq: 'https://attacker.example' })
  ok(rq.status === 400 && rq.j.error === 'rq', `an opener that is not bento/home → 400 rq (${err(rq)})`)
  const stranger = await Authn.make()
  const s1 = await enrol(ana, B, stranger)
  ok(s1.status === 403 && s1.j.error === 'signer', `a passkey that is not on the roster → 403 signer (${err(s1)})`)
  const s2 = await enrol(ana, B, stranger, { credId: A1.cid })
  ok(s2.status === 403 && s2.j.error === 'assertion', `a stranger's assertion under a member's credential id → 403 assertion (${err(s2)})`)
  // a suspended passkey (planted, as the void page's Remove leaves it) certifies nothing
  const hd = ((await storeOf(ana)).get('head') ?? { members: [] }) as { members: Member[] }
  await plant(ana, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members.map((m) => ({ ...m, quarantined: true })) }) })
  const sq = await enrol(ana, B, A1)
  await plant(ana, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members }) })
  ok(sq.status === 403 && sq.j.error === 'signer', `a suspended passkey → 403 signer (${err(sq)})`)
  const o = await enrol(ana, B, A1, { origin: null })
  ok(o.status === 403 && o.j.error === 'origin', 'enrol with no Origin → 403 origin')
  const dv2 = buildDeviceCert({ kind: 'dev2', devicePub: B.pub, consentPub: null, kx: B.kx, address: ana, rosHash: ch.rosHash, label: null, via: 'passkey', ceremonyAt: ch.at, dirNonce: ch.nonce })
  const d2 = await raw('POST', WEB_ROUTES.enrol, JSON.stringify({ text: dv2, rq: H, assertion: { id: A1.cid, ...(await A1.assert(dv2)) } }), S)
  ok(d2.status === 400 && d2.j.error === 'text', `a dev2. on the sign-in host's route → 400 text (${err(d2)})`)
  // no key, nothing stored
  const pk0 = JSON.stringify((await storeOf(ana)).get(`pk:${A1.pub}`))
  const nk = await (async () => { const e0 = env.DIR_KEY_JWK; env.DIR_KEY_JWK = undefined; try { return await enrol(ana, B, A1, { get: { count: 9 } }) } finally { env.DIR_KEY_JWK = e0; A1.count = 0 } })()
  ok(nk.status === 500 && !(await storeOf(ana)).has(`wd:${B.pub}`) && JSON.stringify((await storeOf(ana)).get(`pk:${A1.pub}`)) === pk0,
    `DIR_KEY_JWK unset: 500, no certificate stored and the signature counter untouched (${err(nk)})`)
  // the minimum countersign date (floor.js): a watt. dated before it is never signed (every check-in after this one, at
  // the rig's floor, is the positive control, mb 0 passing as the sentinel)
  const m0 = env.MIN_COUNTERSIGN_AT
  const fl = await (async () => { env.MIN_COUNTERSIGN_AT = String(now + 1); try { return await enrol(ana, B, A1, { get: { count: 9 } }) } finally { env.MIN_COUNTERSIGN_AT = m0; A1.count = 0 } })()
  ok(fl.status === 500 && !(await storeOf(ana)).has(`wd:${B.pub}`) && JSON.stringify((await storeOf(ana)).get(`pk:${A1.pub}`)) === pk0,
    `floor: a check-in at MIN_COUNTERSIGN_AT - 1 → 500, no certificate stored and the signature counter untouched (${err(fl)})`)
}
{
  // the latest RIPENED head
  const A2 = await Authn.make()
  const q = await request(ana, A1, { add: A2, rq: H })
  ok(q.status === 202, `ana queues an add (${err(q)})`)
  const was = await anaHead()
  const c1 = await chOf(ana)
  ok(c1.rosHash === was.hash, 'while it waits, the challenge names the current head, not the waiting one')
  const queued = await enrol(ana, await Browser.make(), A1, { ch: { ...(await chOf(ana)), rosHash: await sha256b64u(q.ros) } })
  ok(queued.status === 400 && queued.j.error === 'head', `a wdev. naming the waiting change → 400 head (${err(queued)})`)
  now += ROSTER_WAIT_MS
  const c2 = await chOf(ana) // no alarm has run: the route ripens what is due
  ok(c2.rosHash === await sha256b64u(q.ros) && c2.rosHash !== was.hash, 'once it is due, the challenge names the ripened head, with no alarm run first')
  const e = await enrol(ana, await Browser.make(), A2, { ch: c2 })
  ok(e.status === 200, `the added passkey enrols a browser on the new head (${err(e)})`)
  const log = await logOf(ana)
  ok(log.every((x) => x.ob === (x.rq === H ? 1 : 0)) && log.some((x) => x.k === 'request' && x.ob === 1) && log.some((x) => x.k === 'setup' && x.ob === 0),
    'every log entry carries ob: 1 exactly where bento/home was the opener (the add), 0 elsewhere (setup)')
}

// =====================================================================
// 3. check-in (renewal) and the 7 days
// =====================================================================
const cara = 'cara@example.com', C1 = await Authn.make(), C2 = await Authn.make()
await setup(cara, C1)
await request(cara, C1, { add: C2 })
now += ROSTER_WAIT_MS
const CB = await Browser.make()
const ce = await enrol(cara, CB, C2)
const ceremony = ce.ch.at ?? now // never NaN into the clock, whatever a mutant did to the enrolment
ok(ce.status === 200, `cara's second passkey enrols a browser (${err(ce)})`)
{
  now += HOUR
  const r = await checkin(cara, CB)
  ok(r.status === 200 && ['watt', 'wattSig', 'signer', 'assertion', 'roster', 'incidents'].every((k) => k in r.j) && Object.keys(r.j).length === 6, `check-in → 200 {watt, wattSig, signer, assertion, roster, incidents} (${err(r)})`)
  ok(r.h.get('access-control-allow-origin') === H, 'check-in: CORS to bento/home alone')
  const w = parseWatt(r.j.watt as string)
  ok(w.ok && w.value.loggedAt === now && w.value.expires === now + WATT_MAX_MS && w.value.ob === 1 && w.value.certHash === await sha256b64u(ce.text), 'a fresh countersign over the SAME certificate, logged now, 24 h')
  ok(JSON.stringify(r.j.incidents) === '[]', 'no incident records published')
  const ch = await verifyRosterChain(r.j.roster as RosterLink[], { directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now })
  ok(ch.ok && (r.j.roster as unknown[] | undefined)?.length === 2, `the roster from setup verifies with the kernel (${ch.ok ? 'ok' : ch.reason})`)
  const v = ch.ok ? await verifyDevice({ cert: ce.text, signer: r.j.signer as string, assertion: r.j.assertion as never, watt: r.j.watt as string, wattSig: r.j.wattSig as string },
    { roster: ch.value, directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now }) : null
  ok(v?.ok && v.value.tier === 'passkey' && r.j.signer === C2.pub, `the kernel's verifyDevice accepts the certificate with what the check-in returned (${v ? (v.ok ? 'ok' : v.reason) : 'no chain'})`)
  const headHash = ((await (await storeOf(cara)).get('head')) as { hash: string } | undefined)?.hash ?? ''
  // mb: once the address goes unconfirmed (the mailbox re-proof, not built), the countersign says since when, and peers still accept it
  await plant(cara, (st) => st.set('mbUnconfirmedSince', now - HOUR))
  const um = await checkin(cara, CB)
  await plant(cara, (st) => st.delete('mbUnconfirmedSince'))
  const umw = parseWatt(um.j.watt as string)
  const umv = ch.ok && um.status === 200 ? await verifyDevice({ cert: ce.text, signer: um.j.signer as string, assertion: um.j.assertion as never, watt: um.j.watt as string, wattSig: um.j.wattSig as string },
    { roster: ch.value, directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now }) : null
  ok(umw.ok && umw.value.mb === now - HOUR && umv?.ok, `an unconfirmed address: the countersign carries mb = when, and verifyDevice accepts it (${umw.ok ? umw.value.mb : 'no watt'}, ${umv ? (umv.ok ? 'ok' : umv.reason) : 'none'})`)
  const cw = parseWatt((await checkin(cara, CB)).j.watt as string)
  ok(cw.ok && cw.value.mb === 0, 'confirmed again: mb 0')
  const pinned = await checkin(cara, CB, { pin: headHash })
  ok(pinned.status === 200 && (pinned.j.roster as RosterLink[] | undefined)?.length === 1 && await sha256b64u((pinned.j.roster as RosterLink[])[0]?.ros ?? '') === headHash, 'pinned at the head: the roster starts at it')
  const other = await checkin(cara, CB, { pin: await sha256b64u('ros.elsewhere') })
  ok(other.status === 200 && (other.j.roster as unknown[] | undefined)?.length === 2, 'a pin that is not a head of this account: the roster from setup')
  const again = await raw('POST', HOME_ROUTES.checkin, JSON.stringify(await CB.wren(cara, r.nonce)), H)
  ok(again.status === 400 && again.j.error === 'nonce', `the same challenge again → 400 nonce (${err(again)})`)
  const hn = (await homeCh(cara)).j.nonce as string
  const forged = await checkin(cara, CB, { nonce: hn, key: (await Browser.make()).W.privateKey })
  ok(forged.status === 400 && forged.j.error === 'wren', `a wren. signed by another key → 400 wren (${err(forged)})`)
  const after = await checkin(cara, CB, { nonce: hn })
  ok(after.status === 200, `the refused signature left the challenge to the browser that asked (${err(after)})`)
  const nobody = await checkin(cara, await Browser.make())
  ok(nobody.status === 403 && nobody.j.error === 'unknown' && Array.isArray(nobody.j.incidents), `a key never enrolled → 403 unknown, with the incidents (${err(nobody)})`)
  ok((await checkin(cara, CB, { origin: S })).j.error === 'origin' && (await checkin(cara, CB, { origin: null })).status === 403, 'check-in from the sign-in host or no Origin → 403 origin')
}
{
  // the 7 days, counted from the ceremony
  now = ceremony + CEREMONY_CAP_MS - 12 * HOUR
  const r = await checkin(cara, CB)
  const w = parseWatt(r.j.watt as string)
  ok(r.status === 200 && w.ok && w.value.expires === ceremony + CEREMONY_CAP_MS, `12 h before the cap: a countersign that ends AT the cap, not 24 h on (${w.ok ? w.value.expires - ceremony : err(r)})`)
  now = ceremony + CEREMONY_CAP_MS - 1
  ok((await checkin(cara, CB)).status === 200, 'a millisecond before the cap: renewed')
  now = ceremony + CEREMONY_CAP_MS
  const cap = await checkin(cara, CB)
  ok(cap.status === 403 && cap.j.error === 'cap' && Array.isArray(cap.j.incidents), `at the cap → 403 cap (${err(cap)})`)
  const st = await api('GET', `${STATUS_ROUTE}?e=${cara}&c=${await sha256b64u(ce.text)}`)
  ok(st.status === 200 && st.j.state === 'cap' && st.h.get('access-control-allow-origin') === '*', `status: cap, CORS * (${st.j.state})`)
  const fresh = await enrol(cara, await Browser.make(), C2)
  ok(fresh.status === 200, 'a new ceremony (a new key) carries on')
  now += BROWSER_LIMITS.keepAfterCapMs + 1
  await enrol(cara, await Browser.make(), C2) // each enrolment sweeps
  ok(!(await storeOf(cara)).has(`wd:${CB.pub}`) && (await logOf(cara)).some((x) => x.k === 'wdev' && x.pub === CB.pub), 'a day past the cap the certificate is deleted; its log entry stays')
  ok((await api('GET', `${STATUS_ROUTE}?e=${cara}&c=${await sha256b64u(ce.text)}`)).j.state === 'unknown', 'status then: unknown')
}

// =====================================================================
// 4. revoked: a passkey removed or suspended, sign out everywhere
// =====================================================================
{
  const dee = 'dee@example.com', D1 = await Authn.make(), D2 = await Authn.make()
  await setup(dee, D1)
  await request(dee, D1, { add: D2 })
  now += ROSTER_WAIT_MS
  const DB = await Browser.make(), DB1 = await Browser.make()
  const e = await enrol(dee, DB, D2)
  await enrol(dee, DB1, D1)
  const hash = await sha256b64u(e.text)
  ok((await api('GET', `${STATUS_ROUTE}?e=${dee}&c=${hash}`)).j.state === 'ok', 'status: ok while it renews')
  ok((await checkin(dee, DB)).status === 200, 'control: it renews')
  const rm = await request(dee, D2, { remove: D2.pub })
  ok(rm.status === 200 && rm.j.inForce === true, 'the passkey that made it removes itself (at once)')
  const r = await checkin(dee, DB)
  ok(r.status === 403 && r.j.error === 'revoked', `a certificate whose passkey was removed → 403 revoked (${err(r)})`)
  ok((await api('GET', `${STATUS_ROUTE}?e=${dee}&c=${hash}`)).j.state === 'revoked', 'status: revoked')
  // suspended (planted, as the void page's Remove leaves it)
  const h = ((await storeOf(dee)).get('head') ?? { members: [] }) as { members: Member[] }
  await plant(dee, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: h.members.map((m) => ({ ...m, quarantined: true })) }) })
  const q = await checkin(dee, DB1)
  ok(q.status === 403 && q.j.error === 'revoked', `a certificate whose passkey is suspended → 403 revoked (${err(q)})`)
  await plant(dee, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: h.members }) })
  ok((await checkin(dee, DB1)).status === 200, 'control: put back, it renews')
  // re-added since the ceremony: the old certificate stays dead
  now += 1
  await plant(dee, (st) => { const x = st.get(`pk:${D1.pub}`) as Record<string, unknown> | undefined; if (x) st.set(`pk:${D1.pub}`, { ...x, addedAt: now }) })
  const re = await checkin(dee, DB1)
  ok(re.status === 403 && re.j.error === 'revoked', `a passkey (re)added after the ceremony → 403 revoked (${err(re)})`)
}
{
  const eve = 'eve@example.com', E1 = await Authn.make()
  await setup(eve, E1)
  const EB = [await Browser.make(), await Browser.make()]
  for (const b of EB) await enrol(eve, b, E1)
  const out = await doOp(eve, 'browserRevokeAll', { by: E1.pub, os: S })
  ok(out.status === 200 && out.j.revoked === 2, `sign out everywhere in browsers: both certificates revoked (${JSON.stringify(out.j)})`)
  const rs = await Promise.all(EB.map((b) => checkin(eve, b)))
  ok(rs.every((r) => r.status === 403 && r.j.error === 'revoked'), `each renewal then → 403 revoked (${rs.map(err).join(', ')})`)
  const log = (await logOf(eve)).find((x) => x.k === 'signout-all')
  ok(log?.n === 2 && log.pub === E1.pub && log.by === E1.pub && log.ob === 0 && log.at === now && log.signedAt === now, 'logged as signout-all: who, how many, signed and applied when, ob 0')
  const st0 = await api('GET', `${STATUS_ROUTE}?e=${eve}&c=${await sha256b64u(buildDeviceCert({ kind: 'wdev', devicePub: EB[0].pub, consentPub: null, kx: EB[0].kx, address: eve, rosHash: '', label: null, via: 'passkey', ceremonyAt: 0, dirNonce: '' }))}`)
  ok(st0.status === 200, 'status answers for an address that signed out')
  const m = lastMail(eve) ?? NOMAIL
  ok(m.kind === 'roster' && m.subject === 'Every browser was signed out of your bento/id account' && m.body.includes(await fingerprintOf(E1.pub)) && /Apps on your devices are not affected/.test(m.body) && /can still be accepted for up to 24 hours/.test(m.body),
    `the address is told, by roster mail, naming the passkey (${m.subject})`)
  // a ceremony whose challenge was issued before the sign-out cannot finish after it
  const early = await chOf(eve)
  await doOp(eve, 'browserRevokeAll', { by: E1.pub, os: S })
  const late = await enrol(eve, await Browser.make(), E1, { ch: early })
  ok(late.status === 403 && late.j.error === 'revoked', `a ceremony begun before a sign-out, finished after it → 403 revoked (${err(late)})`)
  now += 1
  const nb = await Browser.make()
  ok((await enrol(eve, nb, E1)).status === 200 && (await checkin(eve, nb)).status === 200, 'a browser signed in afterwards renews')
  // the cut-off is when the sign-out is ACCEPTED, not the time it was signed (security's D3 on #953)
  const signedAt = now - 1
  now += 30_000
  const between = await chOf(eve) // a ceremony begun after the signing, before the acceptance
  now += 30_000
  const nbHash = (await storeOf(eve)).get(`wd:${nb.pub}`) as { certHash?: string } | undefined
  const late2 = await doOp(eve, 'browserRevokeAll', { by: E1.pub, os: S, signedAt })
  ok(late2.j.revoked === 1 && late2.j.at === now && late2.j.signedAt === signedAt && (await checkin(eve, nb)).j.error === 'revoked',
    `a certificate made between the signing and the acceptance is cut off too (${JSON.stringify(late2.j)})`)
  const lg = (await logOf(eve)).filter((x) => x.k === 'signout-all').pop()
  ok(lg?.signedAt === signedAt && lg?.at === now, 'the log names both: signed at, applied at')
  const btw = await enrol(eve, await Browser.make(), E1, { ch: between })
  ok(btw.status === 403 && btw.j.error === 'revoked', `a ceremony begun between the signing and the acceptance cannot finish after it (${err(btw)})`)
  // W1: the status route says so at once, for peers that check it
  const st1 = await api('GET', `${STATUS_ROUTE}?e=${eve}&c=${nbHash?.certHash ?? 'x'}`)
  ok(st1.j.state === 'revoked', `status: revoked as soon as the sign-out is accepted (${st1.j.state})`)
  now += 1
  const nb2 = await Browser.make()
  ok((await enrol(eve, nb2, E1)).status === 200 && (await checkin(eve, nb2)).status === 200, 'a browser signed in after the cut-off renews')
  ok((await api('GET', `${STATUS_ROUTE}?e=${eve}&c=${await sha256b64u('x')}`)).j.state === 'unknown', 'control: status for a certificate never made is unknown')
}

// =====================================================================
// 4b. the sign-in host's own pages: passkey sign-in, and sign out everywhere
// =====================================================================
/** An assertion over RAW challenge bytes (a sign-in), with a user handle. */
async function assertRaw(a: Authn, bytes: Uint8Array, o: GetOpts & { handle?: Uint8Array | null } = {}) {
  if (o.count !== undefined) a.count = o.count
  const c = a.count
  const ad = cat(await sha256(te.encode(o.rpId ?? 'id.bento.page')), new Uint8Array([o.flags ?? 0x05, (c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]))
  const cdj = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: b64uEnc(bytes), origin: o.origin ?? S, crossOrigin: false }))
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, a.kp.privateKey, cat(ad, await sha256(cdj)) as BufferSource))
  const out: Record<string, unknown> = { id: a.cid, authenticatorData: b64uEnc(ad), clientDataJSON: b64uEnc(cdj), signature: b64uEnc(rawToDer(sig)) }
  if (o.handle !== null) out.userHandle = b64uEnc(o.handle ?? new Uint8Array(48))
  return out
}
const handleFor = async (address: string, len = 48) => { const h = new Uint8Array(len); h.set(b64uDec(b64uEnc(Uint8Array.from((await addressKey(address)).match(/../g)!.map((x) => parseInt(x, 16)))))!.subarray(0, Math.min(32, len))); return h }
async function fingerprintOf(pub: string) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b64uDec(pub)! as BufferSource))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 8) }
const signinCh = async (o: { origin?: string | null } = {}) => raw('POST', WEB_ROUTES.signinChallenge, '{}', o.origin === undefined ? S : o.origin)
async function signin(a: Authn, address: string, o: GetOpts & { nonce?: string; handle?: Uint8Array | null; over?: Uint8Array } = {}) {
  const nonce = o.nonce ?? (await signinCh()).j.nonce as string
  const as = await assertRaw(a, o.over ?? b64uDec(nonce ?? '') ?? new Uint8Array(16), { ...o, handle: o.handle === undefined ? await handleFor(address) : o.handle })
  return { ...(await raw('POST', WEB_ROUTES.signin, JSON.stringify({ nonce, assertion: as }), S)), nonce }
}
/** A sign-out challenge as the route issues it, minted directly (no per-IP lookup spent): the rows that need many. */
const mintSignout = async (address: string) => ({ nonce: await issueChallenge(env.CHALLENGE_KEY as string, 'signout', await addressKey(address), now), at: now })
/** The kernel's own builder: the directory must take its bytes exactly. */
const woutText = (address: string, at: number, nonce: string) => buildWout({ address, at, dirNonce: nonce })
async function signout(a: Authn, address: string, o: GetOpts & { ch?: { nonce: string; at: number }; text?: string; signText?: string } = {}) {
  const ch = o.ch ?? await mintSignout(address)
  const text = o.text ?? woutText(address, ch.at, ch.nonce)
  const as = { id: a.cid, ...(await a.assert(o.signText ?? text, o)) }
  return { ...(await raw('POST', WEB_ROUTES.signout, JSON.stringify({ text, assertion: as }), S)), ch, text }
}
{
  const hal = 'hal@example.com', H1 = await Authn.make(), H2 = await Authn.make()
  await setup(hal, H1)
  await request(hal, H1, { add: H2 })
  now += ROSTER_WAIT_MS
  await chOf(hal) // ripen
  const HB = await Browser.make()
  ok((await enrol(hal, HB, H1)).status === 200, 'hal has two passkeys and a browser')
  const m0 = mailbox.length, l0 = (await logOf(hal)).length

  // sign-in
  const c = await signinCh()
  ok(c.status === 200 && b64uDec(c.j.nonce as string)?.length === 40 && Object.keys(c.j).length === 1 && c.h.get('access-control-allow-origin') === SIGNIN_ORIGIN, 'sign-in challenge → 200 {nonce}: 40 bytes, CORS to the sign-in host')
  ok((await signinCh({ origin: H })).j.error === 'origin' && (await signinCh({ origin: null })).status === 403, 'sign-in challenge from another page or none → 403 origin')
  const ok1 = await signin(H1, hal, { nonce: c.j.nonce as string, count: 3 })
  ok(ok1.status === 200 && ok1.j.address === hal && Object.keys(ok1.j).sort().join() === 'address,passkeys', `sign-in → 200 {address, passkeys} (${err(ok1)})`)
  ok(((await storeOf(hal)).get(`pk:${H1.pub}`) as { signCount?: number } | undefined)?.signCount === 3, 'the passkey\'s signature counter is stored')
  const again = await signin(H1, hal, { nonce: c.j.nonce as string, count: 4 })
  ok(again.status === 400 && again.j.error === 'nonce', `the same challenge again → 400 nonce (${err(again)})`)
  const back = await signin(H1, hal, { count: 2 })
  ok(back.status === 400 && back.j.error === 'assertion-sign-count', `a counter that goes back → 400 assertion-sign-count (${err(back)})`)
  H1.count = 5
  const c5 = (await signinCh()).j.nonce as string
  now += 5 * MIN + 1
  const late = await signin(H1, hal, { nonce: c5, count: 6 })
  ok(late.status === 400 && late.j.error === 'nonce', `a sign-in challenge 5 min + 1 ms old → 400 nonce (${err(late)})`)
  const c6 = (await signinCh()).j.nonce as string
  now += 5 * MIN
  ok((await signin(H1, hal, { nonce: c6, count: 7 })).status === 200, 'control: at exactly 5 minutes it is still good')
  const wn = (await webCh(hal)).j.nonce as string
  const xa = await signin(H1, hal, { nonce: wn, count: 8 })
  ok(xa.status === 400 && xa.j.error === 'nonce', `a sign-in host enrolment challenge used to sign in → 400 nonce (${err(xa)})`)
  const so = (await mintSignout(hal)).nonce
  const xb = await signin(H1, hal, { nonce: so, count: 8 })
  ok(xb.status === 400 && xb.j.error === 'nonce', `a sign-out challenge used to sign in → 400 nonce (${err(xb)})`)
  const h47 = await signin(H1, hal, { handle: (await handleFor(hal)).subarray(0, 47), count: 8 })
  ok(h47.status === 400 && h47.j.error === 'assertion', `a user handle of 47 bytes → 400 assertion (${err(h47)})`)
  const h0 = await signin(H1, hal, { handle: null, count: 8 })
  ok(h0.status === 400 && h0.j.error === 'assertion', `no user handle → 400 assertion (${err(h0)})`)
  const other = await signin(H1, ana, { count: 8 })
  ok(other.status === 403 && other.j.error === 'not-member', `a handle naming another account → 403 not-member (${err(other)})`)
  const stranger = await signin(await Authn.make(), hal)
  ok(stranger.status === 403 && stranger.j.error === 'not-member', `a passkey that is not a member → 403 not-member (${err(stranger)})`)
  const bn = (await signinCh()).j.nonce as string
  const bad = await signin(H1, hal, { nonce: bn, over: crypto.getRandomValues(new Uint8Array(40)), count: 9 })
  ok(bad.status === 400 && /^assertion-/.test(bad.j.error as string), `an assertion over other bytes → 400 assertion-… (${err(bad)})`)
  const burnt = await signin(H1, hal, { nonce: bn, count: 10 })
  ok(burnt.status === 400 && burnt.j.error === 'nonce', `then the right one on that challenge → 400 nonce: the failure spent it (${err(burnt)})`)
  const ho = await signin(H1, hal, { origin: H, count: 11 })
  ok(ho.status === 400 && ho.j.error === 'assertion-origin', `an assertion made on bento/home → 400 assertion-origin (${err(ho)})`)
  const uv = await signin(H1, hal, { flags: 0x01, count: 12 })
  ok(uv.status === 400 && uv.j.error === 'assertion-uv', `no user verification → 400 assertion-uv (${err(uv)})`)
  ok(mailbox.length === m0 && (await logOf(hal)).length === l0, 'signing in logged and mailed nothing')
  // the person's own passkeys, in this answer alone (maintainer, 2026-12-28)
  {
    type Own = { pub: string, credId: string | null, addedAt: number | null, how: string | null }
    const listOf = (r: { j: Record<string, unknown> }) => r.j.passkeys as Own[]
    const st = await storeOf(hal), rec = (a: Authn) => st.get(`pk:${a.pub}`) as { credId: string, addedAt: number, how: string }
    const own = listOf(await signin(H1, hal, { count: 20 }))
    ok(own.length === 2 && [H1, H2].every((a) => { const p = own.find((x) => x.pub === a.pub); return p && p.credId === a.cid && p.addedAt === rec(a).addedAt }) && own.every((p) => Object.keys(p).sort().join() === 'addedAt,credId,how,pub'),
      `it names every passkey of the account: key, credential id, when, from where, and nothing more (${own.map((p) => p.how)})`)
    ok(own.find((p) => p.pub === H1.pub)?.how === 'setup' && own.find((p) => p.pub === H2.pub)?.how === 'browser' && ok1.h.get('cache-control') === 'no-store', 'from where is the mails\' own word (at setup, from a browser), and the answer is not to be cached')
    const pub0 = await api('GET', `/v1/roster?e=${encodeURIComponent(hal)}`)
    ok(Object.keys(pub0.j).sort().join() === 'createdAt,newAccount,pending,ros,seq' && !JSON.stringify(pub0.j).includes(H1.cid) && !JSON.stringify(pub0.j).includes(H2.cid), `the public answer has none of it: the same five fields as before (${Object.keys(pub0.j)})`)
    ok(OWN_HOW.join() === Object.keys(HOW).join(), `the words are exactly the mails' (${OWN_HOW})`)
    // refused sign-ins say nothing; a waiting passkey and a removed one are refused
    for (const [what, r] of [['a stranger', stranger], ['another account\'s handle', other], ['a used challenge', again], ['an assertion over other bytes', bad]] as const)
      ok(r.status >= 400 && !('passkeys' in r.j), `${what}: no list (${Object.keys(r.j)})`)
    const pia = 'pia@example.com', P1 = await Authn.make(), P2 = await Authn.make()
    await setup(pia, P1)
    await request(pia, P1, { add: P2 })
    const waits = await signin(P2, pia, { count: 1 })
    ok(waits.status === 403 && waits.j.error === 'not-member' && !('passkeys' in waits.j), `a passkey that waits: refused, and told nothing (${err(waits)})`)
    ok(listOf(await signin(P1, pia, { count: 20 })).map((p) => p.pub).join() === P1.pub, 'and the list does not count it yet')
    now += ROSTER_WAIT_MS
    ok(listOf(await signin(P1, pia, { count: 21 })).length === 2 && !listOf(await signin(P1, pia, { count: 22 })).some((p) => [H1.pub, H2.pub].includes(p.pub)), 'control: 72 hours on it does; and no other account\'s passkey is ever in it')
    P1.count = 30 // past the counters the sign-ins above stored
    const rmv = await request(pia, P1, { remove: P2.pub })
    ok(rmv.status === 202, `control: the removal is taken (${err(rmv)})`)
    now += ROSTER_WAIT_MS
    const gone = await signin(P2, pia, { count: 2 })
    ok(gone.status === 403 && !('passkeys' in gone.j) && listOf(await signin(P1, pia, { count: 60 })).length === 1, `a removed passkey: refused, told nothing, and out of the list (${err(gone)})`)
    // a record from before dates and origins were kept, or one that does not read
    const ps = await storeOf(pia), was = ps.get(`pk:${P1.pub}`) as Record<string, unknown>
    ps.set(`pk:${P1.pub}`, { credId: was.credId, signCount: was.signCount, how: 'constructor' })
    const bare = listOf(await signin(P1, pia, { count: 61 }))[0]
    ok(bare.addedAt === null && bare.how === null && bare.credId === P1.cid, `a record without a date, or with a word that is none of the mails': null, never a guess (${JSON.stringify([bare.addedAt, bare.how])})`)
    ps.set(`pk:${P1.pub}`, { ...was, signCount: 61 })
  }

  // sign out everywhere (the kernel's wout.)
  const sc = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: hal }), S)
  ok(sc.status === 200 && typeof sc.j.nonce === 'string' && sc.j.at === now && Object.keys(sc.j).length === 2, `sign-out challenge → 200 {nonce, at} (${err(sc)})`)
  ok((await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: 'nobody@example.com' }), S)).status === 404, 'sign-out challenge for no account → 404')
  {
    const ip = freshIp()
    for (let i = 0; i < LIMITS.ip.lookup; i++) await api('GET', `/v1/roster?e=n${i}@example.com`, undefined, { ip })
    ok((await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: hal }), S, ip)).status === 429, 'the sign-out challenge spends the per-IP lookup budget')
  }
  H2.count = 1
  ok((await checkin(hal, HB)).status === 200, 'control: the browser renews before the sign-out')
  const hm0 = mailbox.length
  now += 1000
  const s1 = await signout(H2, hal, { ch: { nonce: sc.j.nonce as string, at: sc.j.at as number }, count: 1 })
  ok(s1.status === 200 && s1.j.ok === true && s1.j.at === now && s1.j.signedAt === sc.j.at, `a member's wout. over the route's challenge → 200 {ok, at: accepted now, signedAt: the text's} (${err(s1)})`)
  const hc = await checkin(hal, HB)
  ok(hc.status === 403 && hc.j.error === 'revoked' && (await storeOf(hal)).get('signoutAt') === now, `every browser is then signed out: its renewal → 403 revoked (${err(hc)})`)
  const hmail = mailbox.slice(hm0).filter((m) => m.to === hal)
  ok(hmail.length === 1 && hmail[0].body.includes(await fingerprintOf(H2.pub)) && !hmail[0].body.includes(await fingerprintOf(H1.pub)),
    `the address is mailed once, naming the passkey that signed (security's D-W2 on #962) (${hmail.length})`)
  const hlog = (await logOf(hal)).filter((x) => x.k === 'signout-all').pop()
  ok(hlog?.by === H2.pub && hlog.signedAt === sc.j.at && hlog.at === now, 'logged: by that passkey, signed at, accepted at')
  ok(((await storeOf(hal)).get(`pk:${H2.pub}`) as { signCount?: number } | undefined)?.signCount === 1, 'its passkey\'s counter is stored')
  const r1 = await signout(H2, hal, { ch: s1.ch, count: 2 })
  ok(r1.status === 400 && r1.j.error === 'nonce', `the same challenge again → 400 nonce (${err(r1)})`)
  const ch2 = await mintSignout(hal)
  const r2 = await signout(H2, hal, { ch: { ...ch2, at: ch2.at - 1 }, count: 3 })
  ok(r2.status === 400 && r2.j.error === 'nonce', `a text whose time is not the challenge's → 400 nonce (${err(r2)})`)
  const r3 = await signout(H2, hal, { ch: ch2, count: 4 })
  ok(r3.status === 400 && r3.j.error === 'nonce', `then the right text → 400 nonce: the mismatch spent it (${err(r3)})`)
  // the mirror (roster-v2 m7's other side): a time LATER than the challenge's is refused as well, and spends it
  const ch2b = await mintSignout(hal)
  const r2b = await signout(H2, hal, { ch: { ...ch2b, at: ch2b.at + 1 }, count: 4 })
  ok(r2b.status === 400 && r2b.j.error === 'nonce', `a text whose time is a millisecond after the challenge's → 400 nonce (${err(r2b)})`)
  const r3b = await signout(H2, hal, { ch: ch2b, count: 4 })
  ok(r3b.status === 400 && r3b.j.error === 'nonce', `then the right text → 400 nonce: the later time spent it (${err(r3b)})`)
  const anaCh = await mintSignout(ana)
  const r4 = await signout(H2, hal, { ch: anaCh, count: 5 })
  ok(r4.status === 400 && r4.j.error === 'nonce', `another address's challenge → 400 nonce (${err(r4)})`)
  const sn = (await signinCh()).j.nonce as string
  const r5 = await signout(H2, hal, { ch: { nonce: sn, at: now }, count: 6 })
  ok(r5.status === 400 && r5.j.error === 'nonce', `a sign-in challenge in a sign-out → 400 nonce (${err(r5)})`)
  for (const [what, t] of [['three fields', `wout.${b64uEnc(te.encode(hal))}.${now}`], ['a time with a leading zero', `wout.${b64uEnc(te.encode(hal))}.0${now}.x`],
    ['an address not in normal form', ['wout', b64uEnc(te.encode('Hal@Example.com')), now, 'x'].join('.')], ['another prefix', `wdev.${b64uEnc(te.encode(hal))}.${now}.x`],
    ['five fields', `${woutText(hal, now, 'x')}.y`]] as const) {
    const r = await raw('POST', WEB_ROUTES.signout, JSON.stringify({ text: t, assertion: {} }), S)
    ok(r.status === 400 && r.j.error === 'text', `a sign-out text with ${what} → 400 text (${err(r)})`)
  }
  const nm = await signout(await Authn.make(), hal)
  ok(nm.status === 403 && nm.j.error === 'not-member', `a sign-out by a passkey that is not a member → 403 not-member (${err(nm)})`)
  const ov = await signout(H2, hal, { signText: 'wout.other', count: 7 })
  ok(ov.status === 400 && /^assertion-/.test(ov.j.error as string), `an assertion over another text → 400 assertion-… (${err(ov)})`)
  const hd = ((await storeOf(hal)).get('head') ?? { members: [] }) as { members: Member[] }
  await plant(hal, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members.map((m) => (m.pub === H2.pub ? { ...m, quarantined: true } : m)) }) })
  const q1 = await signout(H2, hal, { count: 8 })
  const q2 = await signin(H2, hal, { count: 9 })
  await plant(hal, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members }) })
  ok(q1.status === 403 && q1.j.error === 'quarantined' && q2.status === 403 && q2.j.error === 'quarantined', `a suspended passkey: sign-out and sign-in → 403 quarantined (${err(q1)}, ${err(q2)})`)
  ok((await signout(H2, hal, { count: 10 })).status === 200, 'control: put back, it signs out again')
  ok((await raw('POST', WEB_ROUTES.signout, JSON.stringify({ text: woutText(hal, now, 'x'), assertion: {} }), H)).j.error === 'origin', 'a sign-out from bento/home → 403 origin')

  // D1: each purpose's challenge is refused at every other door
  const head = ((await storeOf(hal)).get('head') ?? { hash: '' }) as { hash: string }
  const sgn = (await signinCh()).j.nonce as string
  const d1 = await enrol(hal, await Browser.make(), H1, { ch: { nonce: sgn, at: now, rosHash: head.hash }, count: 20 })
  ok(d1.status === 400 && d1.j.error === 'nonce', `a sign-in challenge in a wdev. → 400 nonce (${err(d1)})`)
  const sot = await mintSignout(hal)
  const d2 = await enrol(hal, await Browser.make(), H1, { ch: { ...sot, rosHash: head.hash }, count: 20 })
  ok(d2.status === 400 && d2.j.error === 'nonce', `a sign-out challenge in a wdev. → 400 nonce (${err(d2)})`)
  const d3 = await checkin(hal, HB, { nonce: (await mintSignout(hal)).nonce })
  ok(d3.status === 400 && d3.j.error === 'nonce', `a sign-out challenge in a wren. → 400 nonce (${err(d3)})`)
  const rc = (await api('POST', '/v1/roster/challenge', { email: hal })).j.challenge as string
  const d4 = await signin(H1, hal, { nonce: rc, count: 20 })
  ok(d4.status === 400 && d4.j.error === 'nonce', `a roster challenge used to sign in → 400 nonce (${err(d4)})`)
  const d5 = await signout(H2, hal, { ch: { nonce: rc, at: Number(new DataView(b64uDec(rc)!.buffer).getBigUint64(0)) }, count: 20 })
  ok(d5.status === 400 && d5.j.error === 'nonce', `a roster challenge in a sign-out → 400 nonce (${err(d5)})`)
  const wch = await chOf(hal)
  const d6 = await signout(H2, hal, { ch: { nonce: wch.nonce, at: wch.at }, count: 21 })
  ok(d6.status === 400 && d6.j.error === 'nonce', `a sign-in host enrolment challenge in a sign-out → 400 nonce (${err(d6)})`)
  const d7 = await request(hal, H1, { remove: H2.pub, ch: (await mintSignout(hal)).nonce, get: { count: 21 } })
  ok(d7.status === 400 && d7.j.error === 'nonce', `a sign-out challenge in a roster request → 400 nonce (${err(d7)})`)

  // D2: a handle naming no account writes nothing anywhere
  const ghost = 'ghost@example.com'
  const g = await signin(H1, ghost, { count: 22 })
  const gs = ROSTER.objs.get(await addressKey(ghost))?.store
  ok(g.status === 403 && g.j.error === 'not-member' && (gs?.size ?? 0) === 0, `a user handle naming no account → 403 not-member, and no storage made for it (${err(g)}, ${gs?.size})`)

  // D5: the sign-in challenge is limited per IP
  {
    const ip = freshIp(), st: number[] = []
    for (let i = 0; i <= LIMITS.ip.challenge; i++) st.push((await raw('POST', WEB_ROUTES.signinChallenge, '{}', S, ip)).status)
    ok(st.slice(0, -1).every((x) => x === 200) && st[st.length - 1] === 429, `sign-in challenge #${LIMITS.ip.challenge + 1} from one IP → 429`)
  }

  // D6: the counter is stored only over the one the assertion was checked against
  {
    const sp = crypto.subtle as unknown as { verify: (...x: unknown[]) => Promise<boolean> }
    const orig = sp.verify.bind(crypto.subtle)
    let once = true
    sp.verify = async (...x: unknown[]) => {
      if (once) { once = false; await plant(hal, (st) => { const r = st.get(`pk:${H1.pub}`) as Record<string, unknown> | undefined; if (r) st.set(`pk:${H1.pub}`, { ...r, signCount: 30 }) }) }
      return orig(...x)
    }
    let race
    try { race = await signin(H1, hal, { count: 30 }) } finally { sp.verify = orig }
    ok(race.status === 400 && race.j.error === 'assertion-sign-count', `another assertion with the same counter landing while this one is checked → 400 assertion-sign-count (${err(race)})`)
    ok((await signin(H1, hal, { count: 31 })).status === 200, 'control: the next counter signs in')
  }
}

// D-W2 on #962: a few sign-outs per account a day, whoever signs and from wherever
{
  const sam = 'sam@example.com', M1 = await Authn.make(), M2 = await Authn.make()
  await setup(sam, M1)
  await request(sam, M1, { add: M2 })
  now += ROSTER_WAIT_MS
  await chOf(sam) // ripen
  // the limit is the maintainer's number: every row reads the constant, so a ruling changes only BROWSER_LIMITS
  const N = BROWSER_LIMITS.signoutsPerDay
  // refused sign-outs (an assertion over another text) never count: the count is taken only once the assertion verified
  for (let i = 0; i < N; i++) {
    const c = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: sam }), S)
    const bad = await signout(M1, sam, { ch: { nonce: c.j.nonce as string, at: c.j.at as number }, signText: 'wout.other', count: 90 + i })
    ok(bad.status === 400 && /^assertion-/.test(bad.j.error as string), `a refused sign-out #${i + 1} (${err(bad)})`)
  }
  const by = Array.from({ length: N + 1 }, (_, i) => (i % 2 ? M2 : M1))
  const st: string[] = []
  let samSB: Browser | null = null
  const sm0 = mailsTo(sam).length
  for (let i = 0; i < by.length; i++) {
    if (i === N) { samSB = await Browser.make(); ok((await enrol(sam, samSB, M1, { get: { count: 1000 + i } })).status === 200, 'a browser to keep through the refused one') } // a browser to keep signed in through the refused one
    const c = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: sam }), S) // a fresh IP each time
    st.push(err(await signout(by[i], sam, { ch: { nonce: c.j.nonce as string, at: c.j.at as number }, count: 100 + i })))
    now += MIN
  }
  ok(N > 0 && st.slice(0, N).every((x) => x === '200 ') && st[N] === '429 rate-limited',
    `sign-out #${N + 1} for one account in a day, by another member from another IP → 429 (${st.join(', ')})`)
  ok((await logOf(sam)).filter((x) => x.k === 'signout-all').length === N, 'the refused one revoked and logged nothing')
  ok(mailsTo(sam).length - sm0 === N && samSB !== null && (await checkin(sam, samSB)).status === 200, 'the refused one mailed nothing, and the browser it would have signed out still renews')
  const SB = await Browser.make()
  ok((await enrol(sam, SB, M1, { get: { count: 1150 } })).status === 200 && (await checkin(sam, SB)).status === 200, 'a browser signed in after the last accepted sign-out renews')
  const rm = await request(sam, M1, { remove: M2.pub, get: { count: 1151 } })
  ok(rm.status === 200 || rm.status === 202, `the owner's roster change in that window is accepted (${rm.status})`)
  // another account is not affected
  const una = 'una@example.com', U1 = await Authn.make()
  await setup(una, U1)
  const uc = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: una }), S)
  ok((await signout(U1, una, { ch: { nonce: uc.j.nonce as string, at: uc.j.at as number }, count: 1 })).status === 200, 'another account signs out as usual')
  // the window rolls
  now += BROWSER_LIMITS.signoutWindowMs
  const c5 = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: sam }), S)
  ok((await signout(M1, sam, { ch: { nonce: c5.j.nonce as string, at: c5.j.at as number }, count: 1160 })).status === 200, 'a day later a sign-out is accepted again')
}

// =====================================================================
// 4d. sign out everywhere through the kernel's verifyWout (W-live)
// =====================================================================
// The op checks a wout. with the kernel's verifyWout and nothing beside it; the
// directory spends the challenge first and keeps the signature counter (the
// kernel's member proof never compares counters) and the per-account limit.
/** The op exactly as the route hands it on, with whatever the row plants past the route's own parse. */
async function signoutOp(address: string, o: { text: string; assertion?: unknown; ch: { nonce: string; at: number } }) {
  const sealed = b64uDec(o.ch.nonce) ?? new Uint8Array(40)
  // an exception that escapes the object (a stored chain that does not verify) is a refused row, never a crashed rig
  try { return await doOp(address, 'browserSignout', { text: o.text, assertion: o.assertion, nonce: b64uEnc(sealed.slice(8, 24)), issued: o.ch.at, challenge: o.ch.nonce }) } catch { return { status: -1, j: {} as Record<string, unknown> } }
}
const pkCount = async (address: string, a: Authn) => ((await storeOf(address)).get(`pk:${a.pub}`) as { signCount?: number } | undefined)?.signCount
const signoutsOf = async (address: string) => JSON.stringify((await storeOf(address)).get('signouts') ?? [])
{
  // R-W2: the kernel decides. An address not in normal form never reaches the op through the route
  // (its routing parse refuses it), so it is planted past the route: the old hand check, an
  // assertion over statementChallenge(text), accepted exactly this; verifyWout refuses it (grammar)
  const wa = 'wl-kernel@example.com', K1 = await Authn.make()
  await setup(wa, K1)
  const KB = await Browser.make()
  ok((await enrol(wa, KB, K1, { get: { count: 1 } })).status === 200, 'W-live: an account with a browser')
  const ch = await mintSignout(wa)
  const odd = ['wout', b64uEnc(te.encode('WL-Kernel@example.com')), ch.at, ch.nonce].join('.')
  const r = await signoutOp(wa, { text: odd, assertion: { id: K1.cid, ...(await K1.assert(odd, { count: 2 })) }, ch })
  ok(r.status === 400 && r.j.error === 'text', `R-W2 a member's assertion over a wout. whose address is not in normal form, planted past the route → 400 text: the kernel's verdict (${err(r)})`)
  ok((await checkin(wa, KB)).status === 200 && (await pkCount(wa, K1)) === 1, 'R-W2 nothing signed out, the counter not moved')
  // positive control: the same op, the same passkey, the normal-form text → accepted
  const ch2 = await mintSignout(wa)
  const good = woutText(wa, ch2.at, ch2.nonce)
  now += 1
  const r2 = await signoutOp(wa, { text: good, assertion: { id: K1.cid, ...(await K1.assert(good, { count: 3 })) }, ch: ch2 })
  ok(r2.status === 200 && r2.j.signedAt === ch2.at && r2.j.at === now && (await checkin(wa, KB)).j.error === 'revoked', `R-W2 control: the op with the normal-form text → 200, and the browser is signed out (${err(r2)})`)

  // R-W13 absent fields
  const ch3 = await mintSignout(wa)
  const t3 = woutText(wa, ch3.at, ch3.nonce)
  const na = await raw('POST', WEB_ROUTES.signout, JSON.stringify({ text: t3 }), S)
  ok(na.status === 400 && na.j.error === 'assertion', `R-W13 no assertion → 400 assertion (${err(na)})`)
  const nt = await raw('POST', WEB_ROUTES.signout, JSON.stringify({ assertion: { id: K1.cid, ...(await K1.assert(t3, { count: 4 })) } }), S)
  ok(nt.status === 400 && nt.j.error === 'text', `R-W13 no text → 400 text (${err(nt)})`)
  const short = { id: K1.cid, ...(await K1.assert(t3, { count: 4 })) }
  short.authenticatorData = b64uEnc((b64uDec(short.authenticatorData) ?? new Uint8Array(0)).slice(0, 36))
  const ch4 = await mintSignout(wa)
  const sh = await signoutOp(wa, { text: woutText(wa, ch4.at, ch4.nonce), assertion: short, ch: ch4 })
  ok(sh.status === 400 && sh.j.error === 'assertion', `R-W13 authenticator data too short to carry a counter → 400 assertion (${err(sh)})`)
  now += 1
  const uh = await signout(K1, wa, { count: 5 }) // the helper's assertion carries no userHandle: allowed
  ok(uh.status === 200 && (await pkCount(wa, K1)) === 5, `R-W13 no user handle → 200 (${err(uh)})`)
}
{
  // R-W5 / R-W6: the counter, which the kernel does not compare
  const wc = 'wl-count@example.com', C1 = await Authn.make()
  await setup(wc, C1)
  const CB = await Browser.make()
  ok((await enrol(wc, CB, C1, { get: { count: 10 } })).status === 200 && (await pkCount(wc, C1)) === 10, 'W-live: the stored counter is 10')
  const so0 = await signoutsOf(wc)
  for (const c of [10, 9]) {
    const r = await signout(C1, wc, { count: c })
    ok(r.status === 400 && r.j.error === 'assertion-sign-count', `R-W5 a sign-out whose counter is ${c} (stored 10) → 400 assertion-sign-count (${err(r)})`)
  }
  ok((await checkin(wc, CB)).status === 200 && (await signoutsOf(wc)) === so0 && (await pkCount(wc, C1)) === 10 &&
    !(await logOf(wc)).some((x) => x.k === 'signout-all'), 'R-W5 nothing revoked, logged or counted against the day, and the counter stays')
  // R-W6: another assertion with the same counter lands while this one is checked
  {
    const sp = crypto.subtle as unknown as { verify: (...x: unknown[]) => Promise<boolean> }
    const orig = sp.verify.bind(crypto.subtle)
    let once = true
    sp.verify = async (...x: unknown[]) => {
      if (once) { once = false; await plant(wc, (st) => { const r = st.get(`pk:${C1.pub}`) as Record<string, unknown> | undefined; if (r) st.set(`pk:${C1.pub}`, { ...r, signCount: 30 }) }) }
      return orig(...x)
    }
    let race
    try { race = await signout(C1, wc, { count: 30 }) } finally { sp.verify = orig }
    ok(race?.status === 400 && race.j.error === 'assertion-sign-count', `R-W6 a sign-out whose counter another assertion stored while it was checked → 400 assertion-sign-count (${race ? err(race) : 'none'})`)
    ok((await checkin(wc, CB)).status === 200 && (await signoutsOf(wc)) === so0, 'R-W6 nothing revoked or counted')
  }
  // a passkey without a counter (0, and 0 stored) signs out
  const wz = 'wl-zero@example.com', Z1 = await Authn.make()
  await setup(wz, Z1)
  const zr = await signout(Z1, wz, { count: 0 })
  ok(zr.status === 200 && (await pkCount(wz, Z1)) === 0, `a passkey that keeps no counter (0 over 0) → 200 (${err(zr)})`)
  // R-W7: the sign-in host is the only origin a sign-out's assertion verifies for
  for (const o of [HOME_ORIGIN, 'https://bento.page', 'https://id.bento.page']) {
    const r = await signout(C1, wc, { origin: o, count: 40 })
    ok(r.status === 400 && r.j.error === 'assertion-origin', `R-W7 an assertion made at ${o} → 400 assertion-origin (${err(r)})`)
  }
  ok((await checkin(wc, CB)).status === 200, 'R-W7 nothing signed out')
  // R-W8: membership words stay liveMember's, and the kernel's are mapped onto them
  const una2 = 'wl-other@example.com', O1 = await Authn.make()
  await setup(una2, O1)
  const om = await signout(O1, wc, { count: 1 })
  ok(om.status === 403 && om.j.error === 'not-member', `R-W8 another account's member → 403 not-member (${err(om)})`)
  // a member the head lists that the verified chain does not (never so in practice: it shows the kernel's `signer` is answered as not-member)
  const G1 = await Authn.make()
  const hd = ((await storeOf(wc)).get('head') ?? { members: [] }) as { members: Member[] }
  await plant(wc, (st) => {
    const x = st.get('head') as Record<string, unknown>
    st.set('head', { ...x, members: [...hd.members, { kind: 'pk', pub: G1.pub, quarantined: false }] })
    st.set(`cid:${G1.cid}`, G1.pub)
    st.set(`pk:${G1.pub}`, { ...(st.get(`pk:${C1.pub}`) as Record<string, unknown>), signCount: 0 })
  })
  const gk = await signout(G1, wc, { count: 1 })
  await plant(wc, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members }); st.delete(`cid:${G1.cid}`); st.delete(`pk:${G1.pub}`) })
  ok(gk.status === 403 && gk.j.error === 'not-member', `R-W8 the kernel's signer refusal → 403 not-member (${err(gk)})`)
  ok((await checkin(wc, CB)).status === 200, 'R-W8 nothing signed out')
}
{
  // R-W9: the sign-out challenge's 404 sits under the per-IP lookup budget, charged before the head is read
  const ip = freshIp(), st: number[] = []
  for (let i = 0; i <= LIMITS.ip.lookup; i++) st.push((await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: `wl-none-${i}@example.com` }), S, ip)).status)
  ok(st.slice(0, -1).every((x) => x === 404) && st[st.length - 1] === 429, `R-W9 sign-out challenge #${LIMITS.ip.lookup + 1} from one IP for addresses with no account → 429, not 404 (${st.slice(-2).join(', ')})`)
  // absent field: no address is refused before anything is charged
  const ip2 = freshIp(), bad: string[] = []
  for (let i = 0; i <= LIMITS.ip.lookup; i++) bad.push(err(await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({}), S, ip2)))
  const after = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: 'wl-none@example.com' }), S, ip2)
  ok(bad.every((x) => x === '400 bad-address') && after.status === 404, `R-W9 no address → 400 bad-address, nothing charged: the same IP still looks up (${bad[0]}, then ${after.status})`)
}
{
  // R-W11 / R-W12 (security's D3/D4 on #953) through POST /v1/web/signout, not the op
  // the browser enrolled in between is another member's: the signer's own passkey would have moved its counter past the sign-out's
  const wd = 'wl-cut@example.com', D1 = await Authn.make(), D2 = await Authn.make()
  await setup(wd, D1)
  await request(wd, D1, { add: D2, get: { count: 1 } })
  now += ROSTER_WAIT_MS
  await chOf(wd) // ripen
  const OLD = await Browser.make()
  ok((await enrol(wd, OLD, D1, { get: { count: 2 } })).status === 200, 'W-live D3: a browser signed in before the sign-out')
  const sc = await raw('POST', WEB_ROUTES.signoutChallenge, JSON.stringify({ address: wd }), S)
  const T = sc.j.at as number
  const text = woutText(wd, T, sc.j.nonce as string)
  const as = { id: D1.cid, ...(await D1.assert(text, { count: 3 })) } // signed at T
  now += 30_000
  const MID = await Browser.make()
  ok((await enrol(wd, MID, D2, { get: { count: 1 } })).status === 200, 'W-live D3: a browser enrolled between the signing and the acceptance')
  const between = await chOf(wd) // a ceremony begun between the signing and the acceptance
  now += 30_000
  const atEdge = await chOf(wd) // issued at exactly the acceptance time
  const sm0 = mailsTo(wd).length
  const r = await raw('POST', WEB_ROUTES.signout, JSON.stringify({ text, assertion: as }), S)
  ok(r.status === 200 && r.j.ok === true && r.j.at === now && r.j.signedAt === T && Object.keys(r.j).length === 3, `R-W11 a sign-out signed at T, accepted at T+60 s → 200 {ok, at: T+60 s, signedAt: T} (${err(r)} ${JSON.stringify(r.j)})`)
  const cuts = await Promise.all([OLD, MID].map((b) => checkin(wd, b)))
  ok(cuts.every((x) => x.status === 403 && x.j.error === 'revoked'), `R-W11 the browser enrolled between them is signed out too, and the one before (${cuts.map(err).join(', ')})`)
  const lg = (await logOf(wd)).filter((x) => x.k === 'signout-all').pop()
  ok(lg?.signedAt === T && lg?.at === now && lg?.by === D1.pub, 'R-W11 the log names both times and the signer')
  const ml = mailsTo(wd).slice(sm0)
  ok(ml.length === 1 && ml[0].body.includes(await fingerprintOf(D1.pub)) && /can still be accepted for up to 24 hours/.test(ml[0].body), `R-W11 one mail, naming the signer's passkey and the 24 hours (${ml.length})`)
  const st = await api('GET', `${STATUS_ROUTE}?e=${wd}&c=${((await storeOf(wd)).get(`wd:${OLD.pub}`) as { certHash?: string } | undefined)?.certHash ?? 'x'}`)
  ok(st.j.state === 'revoked', `R-W12 status: revoked at once (${st.j.state})`)
  const b1 = await enrol(wd, await Browser.make(), D1, { ch: between, get: { count: 4 } })
  ok(b1.status === 403 && b1.j.error === 'revoked', `R-W12 a ceremony whose challenge was issued between the signing and the acceptance → 403 revoked (${err(b1)})`)
  const b2 = await enrol(wd, await Browser.make(), D1, { ch: atEdge, get: { count: 5 } })
  ok(b2.status === 403 && b2.j.error === 'revoked', `R-W12 a ceremony whose challenge was issued at the cut-off itself → 403 revoked (${err(b2)})`)
  now += 1
  const NEW = await Browser.make()
  const n1 = await enrol(wd, NEW, D1, { get: { count: 6 } })
  ok(n1.status === 200 && (await checkin(wd, NEW)).status === 200, `R-W12 a browser enrolled after the cut-off → 200, and renews (${err(n1)})`)
  // D7: the head (and the chain the kernel reads) is the latest RIPENED one: a passkey whose add came due
  // with nothing since to ripen it signs out (the row mints its challenge directly, so no route ripened it first)
  const D3 = await Authn.make()
  ok((await request(wd, D1, { add: D3, get: { count: 7 } })).status === 202, 'W-live D7: a third passkey waits to be added')
  now += ROSTER_WAIT_MS
  const d7 = await signout(D3, wd, { count: 1 })
  ok(d7.status === 200, `D7 a passkey whose add came due signs out at once: the op ripens first (${err(d7)})`)
  // dev2. (an app's device certificate) is untouched by a sign-out, but it is not representable here
  // yet: the directory stores no dev2. and the web enrolment refuses one (400 text), so there is no row.
  // Route-D (a wdev. added by consent, via cns) is not built: the enrolment refuses any via but
  // 'passkey'. TODO: a D4 row for a route-D wdev. once that enrolment exists.
}

// D7: a passkey that a waiting reset would add cannot sign in
{
  const ivy = 'ivy@example.com', I1 = await Authn.make(), R1 = await Authn.make()
  await setup(ivy, I1)
  const n0 = mailbox.length
  await api('POST', '/v1/roster/reset/start', { email: ivy })
  const link = mailbox.slice(n0).find((x) => x.to === ivy && x.kind === 'reset')?.body.match(/https?:\/\/\S+/)?.[0] ?? ''
  const tok = parseResetLink(link)?.token ?? ''
  const ch = (await api('POST', '/v1/roster/challenge', { email: ivy })).j.challenge as string
  const rr = await api('POST', '/v1/roster/reset', { email: ivy, token: tok, dirNonce: ch, reg: await R1.register(b64uDec(ch ?? '') ?? new Uint8Array(16)) })
  ok(rr.status === 202, `ivy's reset waits (${rr.status})`)
  const r = await signin(R1, ivy)
  ok(r.status === 403 && r.j.error === 'not-member', `the waiting reset's new passkey cannot sign in → 403 not-member (${err(r)})`)
  ok((await signin(I1, ivy)).status === 200, 'control: the current passkey can')
}

// =====================================================================
// 4c. retiring a browser key (retire.js; security's R2 on #949, D-W1 on #962, D2/D4/N1 on #957)
// =====================================================================
const retireCh = (address: string, o: { ip?: string; origin?: string | null } = {}) => raw('POST', HOME_ROUTES.retireChallenge, JSON.stringify({ address }), o.origin === undefined ? H : o.origin, o.ip)
/** A wret. signed by `key` (the browser's own W unless given), over a fresh retire challenge unless one is given. */
async function retire(address: string, b: Browser | null, o: { nonce?: string; key?: CryptoKey; oldPub?: string; newPub?: string | null; wretAddress?: string; origin?: string | null; ip?: string; sig?: (t: string) => Promise<string> } = {}) {
  const nonce = o.nonce ?? (await retireCh(address)).j.nonce as string
  const text = buildWret({ oldPub: o.oldPub ?? b!.pub, newPub: o.newPub ?? null, address: o.wretAddress ?? address, dirNonce: nonce ?? '' })
  const sig = o.sig ? await o.sig(text) : await signStatement(o.key ?? b!.W.privateKey, text)
  return { ...(await raw('POST', HOME_ROUTES.retire, JSON.stringify({ wret: text, sig }), o.origin === undefined ? H : o.origin, o.ip)), nonce, text }
}
/** The same signature with s replaced by n − s (high-S): the kernel refuses it. */
const P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551n
function highS(sig: string) {
  const b = b64uDec(sig)!
  const s = BigInt('0x' + [...b.subarray(32)].map((x) => x.toString(16).padStart(2, '0')).join(''))
  const hs = (P256_N - s).toString(16).padStart(64, '0')
  const out = new Uint8Array(64); out.set(b.subarray(0, 32)); for (let i = 0; i < 32; i++) out[32 + i] = parseInt(hs.slice(2 * i, 2 * i + 2), 16)
  return b64uEnc(out)
}
/** A sealed challenge's issue time (0 for none: a refused route must never crash the rig). */
const atOf = (n: string | undefined) => { const b = b64uDec(n ?? ''); return b && b.length === 40 ? Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0)) : 0 }
const statusOf = async (address: string, text: string) => (await api('GET', `${STATUS_ROUTE}?e=${address}&c=${await sha256b64u(text)}`)).j.state
{
  const rita = 'rita@example.com', T1 = await Authn.make(), T2 = await Authn.make()
  await setup(rita, T1)
  await request(rita, T1, { add: T2 })
  now += ROSTER_WAIT_MS
  const RB = await Browser.make(), RB2 = await Browser.make()
  const e1 = await enrol(rita, RB, T1), e2 = await enrol(rita, RB2, T1)
  ok(e1.status === 200 && e2.status === 200, `rita has two passkeys and two browsers (${err(e1)}, ${err(e2)})`)

  // the challenge route
  const c = await retireCh(rita)
  ok(c.status === 200 && typeof c.j.nonce === 'string' && Object.keys(c.j).length === 1 && c.h.get('access-control-allow-origin') === H, `retire challenge → 200 {nonce}, CORS to bento/home alone (${err(c)})`)
  ok((await retireCh('nobody@example.com')).status === 404, 'retire challenge for no account → 404')
  ok((await retireCh(rita, { origin: S })).j.error === 'origin' && (await retireCh(rita, { origin: null })).j.error === 'origin', 'retire challenge from the sign-in host or no Origin → 403 origin')
  const ro = await retire(rita, RB, { origin: S }), rn = await retire(rita, RB, { origin: null })
  ok(ro.j.error === 'origin' && rn.j.error === 'origin' && (await checkin(rita, RB)).status === 200, `a retirement from the sign-in host or no Origin → 403 origin, and nothing retired (${err(ro)}, ${err(rn)})`)
  {
    const ip = freshIp()
    for (let i = 0; i < LIMITS.ip.lookup; i++) await api('GET', `/v1/roster?e=n${i}@example.com`, undefined, { ip })
    ok((await retireCh(rita, { ip })).status === 429, 'the retire challenge spends the per-IP lookup budget')
    const ip2 = freshIp(), st: number[] = []
    for (let i = 0; i <= LIMITS.ip.challengeAddrRetire; i++) st.push((await retireCh(rita, { ip: ip2 })).status)
    ok(LIMITS.ip.challengeAddrRetire === 20 && st.slice(0, -1).every((x) => x === 200) && st[st.length - 1] === 429, `retire challenge #${LIMITS.ip.challengeAddrRetire + 1} for one address from one IP → 429 (last ${st[st.length - 1]})`)
    ok((await homeCh(rita, { ip: ip2 })).status === 200, 'and that IP\'s renewals are counted apart')
    // the retirement itself, counted per IP per address once it verifies
    const ip3 = freshIp(), nobody = await Browser.make(), rs: string[] = []
    for (let i = 0; i <= LIMITS.ip.retire; i++) rs.push(err(await retire(rita, nobody, { ip: ip3 })))
    ok(LIMITS.ip.retire === 20 && rs.slice(0, -1).every((x) => x === '403 unknown') && rs[rs.length - 1] === '429 rate-limited', `retirement #${LIMITS.ip.retire + 1} for one address from one IP → 429 (${rs[0]} … ${rs[rs.length - 1]})`)
  }
  {
    // 957 C2 again: the per-IP-per-address count runs only AFTER the challenge opens. A self-signed wret. over a nonce
    // the directory never issued must not spend the owner's budget at that IP (else anyone can lock an address out).
    const rhea = 'rhea-m1@example.com', RA = await Authn.make(), RX = await Browser.make()
    await setup(rhea, RA)
    const ex = await enrol(rhea, RX, RA)
    const ip = freshIp(), junk: string[] = []
    for (let i = 0; i <= LIMITS.ip.retire; i++) {
      const forged = await Browser.make()
      junk.push(err(await retire(rhea, forged, { ip, nonce: b64uEnc(crypto.getRandomValues(new Uint8Array(40))) })))
    }
    ok(ex.status === 200 && junk.length === LIMITS.ip.retire + 1 && junk.every((x) => x === '400 nonce'), `${junk.length} self-signed retirements over unissued nonces from one IP → 400 nonce each (${junk[0]} … ${junk[junk.length - 1]})`)
    const own = await retire(rhea, RX, { ip })
    ok(own.status === 200 && own.j.ok === true, `then the owner's own retirement from that IP → 200, never 429 (${err(own)})`)
    const after = await checkin(rhea, RX)
    ok(after.status === 403 && after.j.error === 'retired', `positive control: that retirement took (check-in → ${err(after)})`)
  }

  // R7/R8: the kernel's check, before the challenge is spent
  ok((await checkin(rita, RB)).status === 200, 'control: RB renews before it is retired')
  const n1 = (await retireCh(rita)).j.nonce as string
  const byNew = await retire(rita, RB, { nonce: n1, key: RB2.W.privateKey })
  ok(byNew.status === 400 && byNew.j.error === 'wret', `a wret. signed by another key → 400 wret (${err(byNew)})`)
  const hs = await retire(rita, RB, { nonce: n1, sig: async (t) => highS(await signStatement(RB.W.privateKey, t)) })
  ok(hs.status === 400 && hs.j.error === 'wret', `a high-S signature → 400 wret (${err(hs)})`)
  const succ = await retire(rita, RB, { nonce: n1, newPub: RB2.pub })
  ok(succ.status === 400 && succ.j.error === 'successor' && !(await storeOf(rita)).has(`rt:${RB.pub}`), `the form naming a successor → 400 successor, nothing stored (${err(succ)})`)
  ok((await raw('POST', HOME_ROUTES.retire, JSON.stringify({ wret: 'x' }), H)).j.error === 'bad-request', 'no signature → 400 bad-request')

  // R5/R6: only a browser key this address enrolled
  const olga = 'olga@example.com', O1 = await Authn.make()
  await setup(olga, O1)
  const OB = await Browser.make()
  await enrol(olga, OB, O1)
  const other = await retire(rita, OB)
  ok(other.status === 403 && other.j.error === 'unknown' && !(await storeOf(rita)).has(`rt:${OB.pub}`) && !(await storeOf(olga)).has(`rt:${OB.pub}`),
    `another account's browser key, at this address → 403 unknown, nothing written (${err(other)})`)
  ok((await checkin(olga, OB)).status === 200, 'and it still renews at its own account')
  const never = await Browser.make(), nv = await retire(rita, never)
  ok(nv.status === 403 && nv.j.error === 'unknown' && !(await storeOf(rita)).has(`rt:${never.pub}`), `a key never enrolled → 403 unknown, nothing written (${err(nv)})`)
  const pk = await retire(rita, null, { oldPub: T2.pub, key: T2.kp.privateKey })
  ok(pk.status === 403 && pk.j.error === 'unknown' && !(await storeOf(rita)).has(`rt:${T2.pub}`), `a passkey member's own key (logged for the address, but no browser key) → 403 unknown (${err(pk)})`)
  ok((await enrol(rita, await Browser.make(), T2)).status === 200, 'and that passkey still signs browsers in')

  // R1: the 948 measurement, inverted: the copy renews, the retirement lands, the copy is refused
  const mails0 = mailbox.length, log0 = (await logOf(rita)).length
  const okR = await retire(rita, RB, { nonce: n1 })
  ok(okR.status === 200 && okR.j.ok === true && okR.j.retiredAt === now && Object.keys(okR.j).length === 2, `the refused signatures left the challenge: the real wret. → 200 {ok, retiredAt} (${err(okR)})`)
  const after = await checkin(rita, RB)
  ok(after.status === 403 && after.j.error === 'retired' && Array.isArray(after.j.incidents), `the retired key's renewal → 403 retired, with the incidents (${err(after)})`)
  ok(await statusOf(rita, e1.text) === 'retired', 'status: retired, never revoked')
  // R16: logged; R13: not revocation, not mailed
  const lg = (await logOf(rita)).filter((x) => x.k === 'wret')
  ok(lg.length === 1 && lg[0].pub === RB.pub && lg[0].at === now && lg[0].successor === '' && lg[0].ob === 0, `logged once as wret: the key, when, no successor (${JSON.stringify(lg[0] ?? null)})`)
  ok(mailbox.length === mails0, 'nothing is mailed')
  ok(!(await logOf(rita)).some((x) => x.k === 'signout-all') && !(await storeOf(rita)).has('signoutAt') && ((await storeOf(rita)).get(`wd:${RB.pub}`) as { revokedAt?: unknown } | undefined)?.revokedAt === null,
    'no sign-out: no cut-off, no signout-all entry, the certificate itself is not marked revoked')
  ok((await checkin(rita, RB2)).status === 200 && await statusOf(rita, e2.text) === 'ok', 'the other browser still renews; its status is ok')
  ok((await logOf(rita)).length === log0 + 1, 'exactly one log entry was added')
  // R9: single use; a repeat is idempotent
  const replay = await raw('POST', HOME_ROUTES.retire, JSON.stringify({ wret: okR.text, sig: await signStatement(RB.W.privateKey, okR.text) }), H)
  ok(replay.status === 400 && replay.j.error === 'nonce', `the same wret. again → 400 nonce (${err(replay)})`)
  const t0 = now
  now += MIN
  const again = await retire(rita, RB)
  ok(again.status === 200 && again.j.retiredAt === t0 && (await logOf(rita)).filter((x) => x.k === 'wret').length === 1, `retiring it again → 200 with the first time, nothing new logged (${err(again)}, ${again.j.retiredAt})`)

  // R10: the audience matrix, each challenge spent at the wrong door
  {
    const hn = (await homeCh(rita)).j.nonce as string
    const a1 = await retire(rita, RB2, { nonce: hn })
    ok(a1.status === 400 && a1.j.error === 'nonce' && (await checkin(rita, RB2, { nonce: hn })).j.error === 'nonce', `a renewal's challenge in a retirement → 400 nonce, and it is spent (${err(a1)})`)
    const wc = await chOf(rita)
    const a2 = await retire(rita, RB2, { nonce: wc.nonce })
    const a2e = await enrol(rita, await Browser.make(), T1, { ch: wc })
    ok(a2.status === 400 && a2.j.error === 'nonce' && a2e.j.error === 'nonce', `an enrolment's challenge in a retirement → 400 nonce, and it is spent (${err(a2)}, ${err(a2e)})`)
    const rn1 = (await retireCh(rita)).j.nonce as string
    const a3 = await checkin(rita, RB2, { nonce: rn1 })
    const a3r = await retire(rita, RB2, { nonce: rn1 })
    ok(a3.j.error === 'nonce' && a3r.j.error === 'nonce' && !(await storeOf(rita)).has(`rt:${RB2.pub}`), `a retirement's challenge in a renewal → 400 nonce, and it is spent (${err(a3)}, ${err(a3r)})`)
    const rn2 = (await retireCh(rita)).j.nonce as string
    const head = ((await storeOf(rita)).get('head') ?? { hash: '' }) as { hash: string }
    const a4 = await enrol(rita, await Browser.make(), T1, { ch: { nonce: rn2 ?? '', at: atOf(rn2), rosHash: head.hash } })
    const a4r = await retire(rita, RB2, { nonce: rn2 })
    ok(a4.j.error === 'nonce' && a4r.j.error === 'nonce', `a retirement's challenge in an enrolment → 400 nonce, and it is spent (${err(a4)}, ${err(a4r)})`)
    const so = await retire(rita, RB2, { nonce: (await mintSignout(rita)).nonce })
    ok(so.j.error === 'nonce', `a sign-out challenge in a retirement → 400 nonce (${err(so)})`)
    const oc = await retire(rita, RB2, { nonce: (await retireCh(olga)).j.nonce as string })
    ok(oc.j.error === 'nonce' && !(await storeOf(rita)).has(`rt:${RB2.pub}`), `another address's retire challenge → 400 nonce (${err(oc)})`)
    ok((await checkin(rita, RB2)).status === 200, 'control: RB2 was never retired')
  }

  // R11 (D-W1): a retirement is never a gate at a ceremony
  const RB3 = await Browser.make()
  const fresh = await enrol(rita, RB3, T1)
  ok(fresh.status === 200 && (await checkin(rita, RB3)).status === 200, `with a browser's previous key retired, the same passkey signs a new key in, and it renews (${err(fresh)})`)

  // R14 (957 N1): suspended, then the suspension undone: the retired key stays retired
  const hd = ((await storeOf(rita)).get('head') ?? { members: [] }) as { members: Member[] }
  await plant(rita, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members.map((m) => ({ ...m, quarantined: true })) }) })
  const sus = await checkin(rita, RB)
  ok(sus.j.error === 'revoked' && await statusOf(rita, e1.text) === 'revoked', `suspended: the retired key's certificate reads revoked, the stronger fact (${err(sus)})`)
  await plant(rita, (st) => { const x = st.get('head') as Record<string, unknown>; st.set('head', { ...x, members: hd.members }) })
  const und = await checkin(rita, RB)
  ok(und.status === 403 && und.j.error === 'retired' && await statusOf(rita, e1.text) === 'retired', `the suspension undone: still 403 retired (${err(und)})`)
  ok((await checkin(rita, RB2)).status === 200, 'control: the other browser renews again')

  // R12 (957 D4/P11): past the sweep, the certificate is gone and the retirement is not
  const ceremonyRB = e1.ch.at ?? now
  now = ceremonyRB + CEREMONY_CAP_MS + BROWSER_LIMITS.keepAfterCapMs + 1
  const sweeper = await enrol(rita, await Browser.make(), T1) // each enrolment sweeps
  const st = await storeOf(rita)
  ok(sweeper.status === 200 && !st.has(`wd:${RB.pub}`) && st.has(`rt:${RB.pub}`), `a day past the cap: the certificate is swept, the retirement stays (${err(sweeper)})`)
  const reen = await enrol(rita, RB, T1)
  ok(reen.status === 409 && reen.j.error === 'device-known' && !(await storeOf(rita)).has(`wd:${RB.pub}`), `the retired key enrols again after its sweep → 409 device-known (${err(reen)})`)
  const swept = await checkin(rita, RB)
  ok(swept.status === 403 && swept.j.error === 'retired', `its renewal → 403 retired (${err(swept)})`)
  ok(['retired', 'unknown'].includes(await statusOf(rita, e1.text) as string), 'status: never ok')

  // positive control for "nothing is mailed": a sign-out everywhere at the same address mails, and a REVOKED retired certificate reads revoked
  const RB4 = await Browser.make()
  const e4 = await enrol(rita, RB4, T1)
  ok((await retire(rita, RB4)).status === 200 && await statusOf(rita, e4.text) === 'retired', `a fresh browser retired: status retired (${err(e4)})`)
  const m0 = mailbox.length
  try { await doOp(rita, 'browserRevokeAll', { by: T1.pub, os: S }) } catch { /* the object threw: the rows below say so, the rig never crashes */ }
  ok(mailbox.length === m0 + 1, 'control: a sign-out everywhere at the same address does mail')
  const r4 = await checkin(rita, RB4)
  ok(r4.status === 403 && r4.j.error === 'revoked' && await statusOf(rita, e4.text) === 'revoked', `signed out AND retired: renewal and status read revoked (a real revocation is never masked) (${err(r4)})`)
}

// =====================================================================
// 5. incident records
// =====================================================================
{
  const fay = 'fay@example.com', F1 = await Authn.make(), FB = await Browser.make()
  await setup(fay, F1)
  await enrol(fay, FB, F1)
  const inc = [{ id: 'inc-1', from: now - DAY, to: null }, { id: 'inc-0', from: now - 9 * DAY, to: now - 8 * DAY }]
  env.INCIDENTS = JSON.stringify(inc)
  const r = await checkin(fay, FB)
  const plain = (l: unknown) => JSON.stringify(((l ?? []) as Record<string, unknown>[]).map((x) => ({ id: x.id, from: x.from, to: x.to })))
  ok(r.status === 200 && plain(r.j.incidents) === JSON.stringify(inc), `a check-in carries every published record (${plain(r.j.incidents)})`)
  // SD5 (security's 948 item 2): each record carries the kernel's inc. text, signed by the directory key, never issued before its end
  const vs = await Promise.all(((r.j.incidents ?? []) as Record<string, string>[]).map((x) => verifyInc(x.inc, x.sig, { directoryKeys: DIR_KEYS, now })))
  ok(vs.length === 2 && vs.every((v, i) => v.ok && v.value.id === inc[i].id && v.value.from === inc[i].from && v.value.to === inc[i].to && (v.value.to === null || v.value.to <= v.value.issuedAt)),
    `each variable record is served signed (inc. verifies under dir-1 and names the same window) (${vs.map((v) => v.ok ? 'ok' : v.reason).join(', ')})`)
  // #1046 review: a variable record is countersigned only once its i leaf is in the roster log, issued when the
  // directory first signs it, and kept, so it is logged and signed once; an edited window is issued, logged and signed again
  {
    const LOG = env.ROSTER_LOG as { leaves: () => string[]; down: boolean; afterAppend: (() => void | Promise<void>) | null }
    const iLeaves = () => LOG.leaves().map((l) => parseLeaf(l)!).filter((l) => l.T === 'i')
    const incs = ((r.j.incidents ?? []) as { inc: string }[]).map((x) => x.inc)
    const ils = iLeaves()
    const wanted = await Promise.all(incs.map((t) => commitOf(new Uint8Array(0), t)))
    const issued = vs.map((v) => (v.ok ? v.value.issuedAt : -1))
    ok(incs.length === 2 && wanted.every((c) => ils.filter((l) => l.commit === c).length === 1) && issued.every((t) => t === ils.find((l) => l.commit === wanted[issued.indexOf(t)])?.t1),
      'each variable record has exactly one i leaf in the roster log (its inc. text, its issuedAt), appended before it was served')
    const n0 = LOG.leaves().length
    now += 5 * 60_000
    const again = await checkin(fay, FB)
    ok(again.status === 200 && JSON.stringify(((again.j.incidents ?? []) as { inc: string }[]).map((x) => x.inc)) === JSON.stringify(incs) && LOG.leaves().length === n0,
      'a later check-in serves the same signed texts and appends nothing (each record is issued, logged and signed once)')
    LOG.down = true
    env.INCIDENTS = JSON.stringify([...inc, { id: 'inc-2', from: now - DAY, to: null }])
    const dn = await checkin(fay, FB)
    LOG.down = false
    ok(dn.status === 500 && !('watt' in dn.j) && LOG.leaves().length === n0, `with the log down a new variable record is never signed: the check-in answers 500, nothing countersigned (${dn.status})`)
    const closed = [{ id: 'inc-1', from: inc[0].from, to: now }, inc[1]]
    env.INCIDENTS = JSON.stringify(closed)
    const cl = await checkin(fay, FB)
    const c1 = ((cl.j.incidents ?? []) as { id: string; to: number | null; inc: string }[]).find((x) => x.id === 'inc-1')
    ok(cl.status === 200 && c1?.to === now && LOG.leaves().length === n0 + 1 && iLeaves().at(-1)!.commit === (await commitOf(new Uint8Array(0), c1.inc)) && iLeaves().at(-1)!.t1 === now,
      'an edited window (inc-1 closed in the variable) is issued now, logged (one i leaf) and signed again')
    // two first answers at once over a new window: both may be logged, but one record is kept, and it is the one both serve
    env.INCIDENTS = JSON.stringify([{ id: 'inc-1', from: inc[0].from, to: now - 1 }, inc[1]])
    const n2 = LOG.leaves().length
    let second = () => {}, first = () => {}, taken = 0
    const secondIn = new Promise<void>((r) => { second = r }), firstIn = new Promise<void>((r) => { first = r })
    LOG.afterAppend = () => { if (++taken === 1) { first(); return secondIn } second() }
    const soon = (p: Promise<void>) => Promise.race([p, new Promise<void>((r) => { setTimeout(r, 500) })])
    const answer = () => incidentsOf(env as never).catch(() => [])
    const one = answer()
    await soon(firstIn) // the first answer's record is logged, not yet kept; the second comes a millisecond later
    now++
    const two = answer()
    await soon(secondIn)
    second()
    const atOnce = await Promise.all([one, two])
    LOG.afterAppend = null
    const texts = atOnce.map((l) => (l as { id: string; inc: string }[]).find((x) => x.id === 'inc-1')?.inc)
    ok(LOG.leaves().length === n2 + 2 && !!texts[0] && texts[0] === texts[1], `two first answers at once over an edited window serve the same signed text (${LOG.leaves().length - n2} leaves)`)
    env.INCIDENTS = JSON.stringify(inc)
  }
  const st = await api('GET', `${STATUS_ROUTE}?e=${fay}&c=x`)
  ok(st.status === 400, 'status with no certificate hash → 400')
  const st2 = await api('GET', `${STATUS_ROUTE}?e=nobody@example.com&c=${await sha256b64u('x')}`)
  ok(st2.status === 200 && st2.j.state === 'unknown' && plain(st2.j.incidents) === JSON.stringify(inc), 'status for no account: unknown, with the records (no existence oracle)')
  for (const bad of ['nope', '{}', '[{"id":"x","from":1}]', '[{"id":"X!","from":1,"to":null}]', '[{"id":"x","from":5,"to":4}]', '[{"id":"x","from":5,"to":5}]', '[{"id":"x","from":1,"to":null,"more":1}]', '[{"id":"x","from":"1","to":null}]']) {
    env.INCIDENTS = bad
    const hn = (await homeCh(fay)).j.nonce as string
    const b = await checkin(fay, FB, { nonce: hn })
    env.INCIDENTS = '[]'
    const after = await checkin(fay, FB, { nonce: hn })
    ok(b.status === 500 && !('watt' in b.j) && after.status === 200, `INCIDENTS ${bad}: 500, nothing countersigned, the challenge left (${b.status}, then ${after.status})`)
  }
  env.INCIDENTS = undefined
  ok((await checkin(fay, FB)).j.incidents !== undefined, 'INCIDENTS unset reads as none')
  // C1 (security on #957): enrolment reads the list too, before its challenge is opened
  const FB2 = await Browser.make()
  const ech = await chOf(fay)
  env.INCIDENTS = 'nope'
  const bad = await enrol(fay, FB2, F1, { ch: ech })
  env.INCIDENTS = undefined
  ok(bad.status === 500 && !('watt' in bad.j) && !(await storeOf(fay)).has(`wd:${FB2.pub}`), `INCIDENTS unreadable: enrol 500, nothing countersigned or stored (${err(bad)})`)
  const after = await enrol(fay, FB2, F1, { ch: ech })
  ok(after.status === 200, `and the challenge is left: the same enrolment, the list readable again → 200 (${err(after)})`)
}

// =====================================================================
// 5b. per-IP counts that never starve the owner (security's D3 and N3 on #957)
// =====================================================================
{
  const kai = 'kai@example.com', K1 = await Authn.make(), KB = await Browser.make()
  await setup(kai, K1)
  ok((await enrol(kai, KB, K1)).status === 200, 'kai has a browser')
  // junk check-ins (well formed, signed by the wrong key) from the owner's network count for nothing
  const ip = freshIp(), junk: number[] = []
  for (let i = 0; i <= LIMITS.ip.checkin; i++) junk.push((await checkin(kai, KB, { key: (await Browser.make()).W.privateKey, ip })).status)
  ok(junk.every((x) => x === 400), `${junk.length} check-ins with a bad signature from one IP: each 400 wren`)
  // C2: a wren. verifies under the key it names, so anyone can sign one: check-ins naming the owner's
  // address with a challenge the directory never issued count for nothing either, and write no count
  const forged: number[] = []
  const ledgerSize = () => [...(env.LEDGER as { objs: Map<string, { store: Map<string, unknown> }> }).objs.values()].reduce((n, o) => n + o.store.size, 0)
  const l0 = ledgerSize()
  for (let i = 0; i <= LIMITS.ip.checkin; i++) forged.push((await checkin(kai, await Browser.make(), { nonce: b64uEnc(crypto.getRandomValues(new Uint8Array(40))), ip })).status)
  ok(forged.every((x) => x === 400), `${forged.length} self-signed check-ins without a challenge the directory issued, from one IP: each 400 nonce`)
  ok(ledgerSize() === l0, `and they wrote no per-IP count anywhere (${ledgerSize() - l0} keys)`)
  const mine = await checkin(kai, KB, { ip })
  ok(mine.status === 200, `the owner's valid check-in from that IP still → 200 (${err(mine)})`)
  // valid check-ins are counted per IP per address
  const ip2 = freshIp(), good: number[] = []
  for (let i = 0; i < LIMITS.ip.checkin; i++) good.push((await checkin(kai, KB, { ip: ip2 })).status)
  const over = await checkin(kai, KB, { ip: ip2 })
  ok(LIMITS.ip.checkin === 120 && good.every((x) => x === 200) && over.status === 429, `check-in #${LIMITS.ip.checkin + 1} for one address from one IP → 429 (${err(over)})`)
  // N3: the status route spends the per-IP lookup budget
  const ip3 = freshIp()
  for (let i = 0; i < LIMITS.ip.lookup; i++) await api('GET', `/v1/roster?e=n${i}@example.com`, undefined, { ip: ip3 })
  ok((await api('GET', `${STATUS_ROUTE}?e=${kai}&c=${await sha256b64u('x')}`, undefined, { ip: ip3 })).status === 429, 'the status route spends the per-IP lookup budget')
  // N3: the enrolment's counter, too, is stored only over the one its assertion was checked against
  const sp = crypto.subtle as unknown as { verify: (...x: unknown[]) => Promise<boolean> }
  const orig = sp.verify.bind(crypto.subtle)
  let once = true
  sp.verify = async (...x: unknown[]) => {
    if (once) { once = false; await plant(kai, (st) => { const r = st.get(`pk:${K1.pub}`) as Record<string, unknown> | undefined; if (r) st.set(`pk:${K1.pub}`, { ...r, signCount: 40 }) }) }
    return orig(...x)
  }
  const KB2 = await Browser.make()
  let race
  try { race = await enrol(kai, KB2, K1, { get: { count: 40 } }) } finally { sp.verify = orig }
  ok(race.status === 403 && race.j.error === 'assertion' && !(await storeOf(kai)).has(`wd:${KB2.pub}`), `another assertion with the same counter landing while an enrolment is checked → 403 assertion, nothing stored (${err(race)})`)
  ok((await enrol(kai, KB2, K1, { get: { count: 41 } })).status === 200, 'control: the next counter enrols')
}

// =====================================================================
// 5b. A8: a renewal is refused in each state a peer's 24-hour bound rests on
// =====================================================================
// Security's A8 (R1c): a peer stops accepting a browser's certificate within
// one watt. lifetime ONLY if the directory refuses the renewal when the
// certifying passkey is no longer an unquarantined member of the current head,
// after a sign-out everywhere (wout.), after the account is deleted, and for a
// certificate the incident lever marked. Each row renews in its state; the
// lever's own rows are in test-directory-lever.ts (L1, L3), the sign-out's in
// section 4 above. [absent] rows plant a record or field missing: the standing
// fails closed.
{
  const a8 = 'a8-mia@example.com', M1 = await Authn.make(), M2 = await Authn.make()
  await setup(a8, M1)
  await request(a8, M1, { add: M2 })
  now += ROSTER_WAIT_MS
  const MB = await Browser.make(), MB1 = await Browser.make()
  const e = await enrol(a8, MB, M2)
  ok(e.status === 200 && (await checkin(a8, MB)).status === 200, `A8 control: a browser M2 certified renews (${err(e)})`)
  // [member, waiting] another member's removal of M2 waits; until it ripens the head still holds M2
  const rm = await request(a8, M1, { remove: M2.pub })
  const rmAt = now
  ok(rm.status === 202 && rm.j.inForce !== true, `A8 another member's removal of the certifying passkey waits (${err(rm)} inForce=${rm.j.inForce})`)
  ok((await checkin(a8, MB)).status === 200, 'A8 while the removal waits, the certificate still renews (a waiting change is not a head)')
  // the challenge is taken a moment BEFORE the removal is due (the challenge route ripens too): the
  // check-in itself must ripen the head it judges by, with nothing else run in between
  now = rmAt + ROSTER_WAIT_MS - 30_000
  const hn = (await homeCh(a8)).j.nonce as string
  now = rmAt + ROSTER_WAIT_MS + 1
  const due = await checkin(a8, MB, { nonce: hn })
  ok(due.status === 403 && due.j.error === 'revoked' && due.j.by === 'member' && due.j.watt === undefined,
    `A8 [member] the removal comes due with no alarm and no other request: the renewal ripens it first → 403 revoked by member, no watt (${err(due)} ${due.j.by})`)
  ok((await statusOf(a8, e.text)) === 'revoked', 'A8 [member] its status reads revoked')

  // the account with no head, as a deletion leaves it (and as it stands mid-purge, with the certificate and
  // the passkey record not yet removed): nobody is a member, so nothing renews
  const M3 = await Authn.make()
  const dd = 'a8-dov@example.com'
  await setup(dd, M3)
  const DB = await Browser.make()
  const de = await enrol(dd, DB, M3)
  ok(de.status === 200 && (await checkin(dd, DB)).status === 200, `A8 control: dov's browser renews (${err(de)})`)
  const keep = (await storeOf(dd)).get('head')
  // a mutant that breaks setup or enrolment leaves nothing to plant over: fail a row, never throw (a crashed rig is no kill)
  const ready = !!keep && (await storeOf(dd)).has(`pk:${M3.pub}`) && (await storeOf(dd)).has(`wd:${DB.pub}`)
  ok(ready, 'A8 setup: dov has a head, a passkey record and a certificate to plant over')
  if (ready) {
  const dn = (await homeCh(dd)).j.nonce as string // taken while the account stands: the head route answers 404 without one
  await plant(dd, (st) => { st.delete('head') })
  const gone = await checkin(dd, DB, { nonce: dn })
  ok(gone.status === 403 && gone.j.error === 'revoked' && gone.j.watt === undefined && (await storeOf(dd)).has(`wd:${DB.pub}`) && (await storeOf(dd)).has(`pk:${M3.pub}`),
    `A8 [deleted, absent head] no head, the certificate and passkey record still stored → 403 revoked, no watt (${err(gone)})`)
  ok((await statusOf(dd, de.text)) === 'revoked', 'A8 [deleted, absent head] its status reads revoked')
  // [absent] a head with no member list
  await plant(dd, (st) => { const { members: _m, ...rest } = keep as Record<string, unknown>; st.set('head', rest) })
  const nm = await checkin(dd, DB)
  ok(nm.status === 403 && nm.j.error === 'revoked', `A8 [absent] a head without members → 403 revoked, never a crash (${err(nm)})`)
  await plant(dd, (st) => { st.set('head', keep) })
  ok((await checkin(dd, DB)).status === 200, 'A8 control: the head put back, it renews')
  // [absent] the passkey record, its addedAt, the certificate's ceremonyAt, its signer
  const pkRec = (await storeOf(dd)).get(`pk:${M3.pub}`) as Record<string, unknown>
  const wdRec = (await storeOf(dd)).get(`wd:${DB.pub}`) as Record<string, unknown>
  const absent = async (what: string, mutate: (st: Map<string, unknown>) => void) => {
    await plant(dd, mutate)
    const r = await checkin(dd, DB)
    ok(r.status === 403 && r.j.error === 'revoked' && r.j.watt === undefined, `A8 [absent] ${what} → 403 revoked, no watt (${err(r)})`)
    ok((await statusOf(dd, de.text)) === 'revoked', `A8 [absent] ${what}: status revoked`)
    await plant(dd, (st) => { st.set(`pk:${M3.pub}`, pkRec); st.set(`wd:${DB.pub}`, wdRec); st.set('head', keep) })
    ok((await checkin(dd, DB)).status === 200, `A8 control: ${what} put back, it renews`)
  }
  await absent('no passkey record', (st) => { st.delete(`pk:${M3.pub}`) })
  await absent('a passkey record with no addedAt', (st) => { const { addedAt: _a, ...r } = pkRec; st.set(`pk:${M3.pub}`, r) })
  await absent('a passkey record whose addedAt is null', (st) => { st.set(`pk:${M3.pub}`, { ...pkRec, addedAt: null }) })
  await absent('a certificate with no ceremonyAt', (st) => { const { ceremonyAt: _c, ...r } = wdRec; st.set(`wd:${DB.pub}`, r) })
  await absent('a certificate with no signer', (st) => { const { signer: _s, ...r } = wdRec; st.set(`wd:${DB.pub}`, r) })
  // [member, kind] the signer listed, but as something other than a passkey
  await absent('the signer listed as a member of no kind', (st) => {
    const h = st.get('head') as { members: Member[] }
    st.set('head', { ...h, members: h.members.map((m) => m.pub === M3.pub ? { pub: m.pub, quarantined: false } as unknown as Member : m) })
  })
  }
}

// A8 races (security's M1 on #1014, its probes P6 and P7): a ripen that mails opens the input gate; a
// sign-out everywhere or a lever run landing then must stay in force, never be overwritten by the copy of
// the record a check-in read before the mark. The check-in's nonce is taken 30 s before the change is
// due (the challenge route ripens too), so the check-in op itself is what ripens, and mails
{
  const raceSetup = async (a: string) => {
    const A1 = await Authn.make(), A2 = await Authn.make()
    await setup(a, A1)
    const B = await Browser.make()
    const e = await enrol(a, B, A1)
    await request(a, A1, { add: A2 })
    now += ROSTER_WAIT_MS - 30_000
    const nn = (await homeCh(a)).j.nonce as string
    now += 30_000
    return { A1, B, e, nn }
  }
  const wdOf = async (a: string, B: Browser) => (await storeOf(a)).get(`wd:${B.pub}`) as { revokedAt?: number | null; revokedBy?: string } | undefined
  // [wout. race]
  {
    const a = 'a8-race-so@example.com'
    const { A1, B, e, nn } = await raceSetup(a)
    const h = hangNext()
    const cp = checkin(a, B, { nonce: nn })
    const got = await reached(h)
    const so = got ? await doOp(a, 'browserRevokeAll', { by: A1.pub, os: S }) : { status: -1, j: {} as Record<string, unknown> }
    h.release(true)
    const c = await cp
    const mark = (await wdOf(a, B))?.revokedAt
    now += 1000
    const c2 = await checkin(a, B)
    ok(e.status === 200 && got && so.status === 200 && so.j.revoked === 1, `A8 race setup: the check-in is held on its ripen's mail, and a sign-out everywhere lands then (${err(e)} reached=${got} ${err(so)})`)
    ok(!!mark && c.j.watt === undefined && c2.status === 403 && c2.j.error === 'revoked' && c2.j.by === 'signout',
      `A8 [wout., race] the mark stays and the racing and next check-ins renew nothing (mark=${mark}, racing ${err(c)}, next ${err(c2)} ${c2.j.by})`)
  }
  // [lever race]
  {
    const a = 'a8-race-lv@example.com'
    const { B, e, nn } = await raceSetup(a)
    const h = hangNext()
    const cp = checkin(a, B, { nonce: nn })
    const got = await reached(h)
    let lr = { status: -1, j: {} as Record<string, unknown> }
    if (got) {
      const r = await ROSTER.get(await addressKey(a)).fetch('https://roster/lever', { method: 'POST', body: JSON.stringify({ op: 'lever', id: 'inc-a8-race', t0: e.ch.at - 1, t1: e.ch.at + 1, open: false }) })
      lr = { status: r.status, j: await r.json() as Record<string, unknown> }
    }
    h.release(true)
    const c = await cp
    const by = (await wdOf(a, B))?.revokedBy
    now += 1000
    const c2 = await checkin(a, B)
    ok(e.status === 200 && got && lr.status === 200, `A8 race setup: the check-in is held on its ripen's mail, and the lever runs then (${err(e)} reached=${got} ${lr.status})`)
    ok(by === 'incident' && c.j.watt === undefined && c2.status === 403 && c2.j.by === 'incident',
      `A8 [lever, race] the mark stays and the racing and next check-ins renew nothing (revokedBy=${by}, racing ${err(c)}, next ${err(c2)} ${c2.j.by})`)
  }
}

// =====================================================================
// 5b. the post-quantum seals (pqseal.js)
// =====================================================================
{
  const toml = readFileSync(new URL('../server/directory/wrangler.toml', import.meta.url), 'utf8').replace(/^\s*#.*$/gm, '')
  ok(/^compatibility_flags = \["webcrypto_modern_algorithms"\]$/m.test(toml), 'wrangler.toml turns on webcrypto_modern_algorithms (ML-DSA-65 in workerd)')
  ok(/^PQ_SEALS = "on"$/m.test(toml) && /^DIR_PQ_KID = "pq-1"$/m.test(toml), 'wrangler.toml ships the switch ON from day 1, and names the seal key pq-1')
  const te = new TextEncoder()
  const pqKp = (await crypto.subtle.generateKey({ name: 'ML-DSA-65' } as never, true, ['sign', 'verify'])) as CryptoKeyPair
  const SEED = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw-seed' as never, pqKp.privateKey)))
  const PQ_PUB = new Uint8Array(await crypto.subtle.exportKey('raw-public' as never, pqKp.publicKey))
  const other = (await crypto.subtle.generateKey({ name: 'ML-DSA-65' } as never, true, ['sign', 'verify'])) as CryptoKeyPair
  const verifyPq = (pub: CryptoKey, sig: string, text: string, context = PQ_CONTEXT) =>
    crypto.subtle.verify({ name: 'ML-DSA-65', context: te.encode(context) } as never, pub, b64uDec(sig)! as BufferSource, te.encode(text))
  const set = (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) { if (v === undefined) delete env[k]; else env[k] = v } }
  set({ PQ_SEALS: undefined, DIR_PQ_KEY: undefined, DIR_PQ_KID: undefined })

  const quin = 'quin@example.com', Q1 = await Authn.make(), Q2 = await Authn.make()
  await setup(quin, Q1)
  const QB = await Browser.make()
  const qe = await enrol(quin, QB, Q1)
  ok(qe.status === 200, `quin enrols a browser with the switch off (${err(qe)})`)
  const rips = async () => [...(await storeOf(quin)).entries()].filter(([k]) => k.startsWith('link:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => (v as { rip: string }).rip)

  // the switch: only the exact string "on"
  for (const v of [undefined, 'off', '', 'ON', 'true', '1', 'on ', true]) {
    set({ PQ_SEALS: v, DIR_PQ_KEY: SEED, DIR_PQ_KID: 'pq-1' })
    now += MIN
    const r = await checkin(quin, QB)
    ok(r.status === 200 && !('pq' in r.j) && Object.keys(r.j).length === 6, `PQ_SEALS ${JSON.stringify(v)}: a check-in carries no seals (${err(r)}, ${Object.keys(r.j).join(',')})`)
  }

  // on, with no key or a broken one: fail closed, nothing renewed
  const wd = async () => ((await storeOf(quin)).get(`wd:${QB.pub}`) as { renewedAt: number }).renewedAt
  for (const [what, key, kid] of [['no key', undefined, 'pq-1'], ['no kid', SEED, undefined], ['a 16-byte seed', b64uEnc(new Uint8Array(16)), 'pq-1'],
    ['a seed that is not base64url', SEED.slice(0, 42) + '+', 'pq-1'], ['a kid the kernel would refuse', SEED, 'PQ-1']] as const) {
    set({ PQ_SEALS: 'on', DIR_PQ_KEY: key, DIR_PQ_KID: kid })
    const before = await wd()
    now += MIN
    const r = await checkin(quin, QB)
    ok(r.status !== 200 && r.j.watt === undefined && r.j.pq === undefined && (await wd()) === before, `switch on, ${what}: the check-in fails closed and renews nothing (${r.status})`)
  }

  // on, with the key: two seals
  set({ PQ_SEALS: 'on', DIR_PQ_KEY: SEED, DIR_PQ_KID: 'pq-1' })
  now += MIN
  const r = await checkin(quin, QB)
  const pq = r.j.pq as Array<Record<string, string>> | undefined
  ok(r.status === 200 && Array.isArray(pq) && pq.length === 2 && Object.keys(r.j).length === 7, `switch on: a check-in carries pq, two seals (${err(r)})`)
  const [cs, ws] = pq ?? [{}, {}]
  ok(cs.alg === PQ_ALG && ws.alg === PQ_ALG && PQ_ALG === 'ML-DSA-65' && cs.kid === 'pq-1' && ws.kid === 'pq-1' && Object.keys(cs).sort().join() === 'alg,kid,sig,text',
    'each seal is {alg: ML-DSA-65, kid: pq-1, text, sig}')
  const r1 = await rips()
  ok(cs.text === await chainSealText(r1, 'pq-1') && cs.text.startsWith(`pqc.v1.${r1.length}.`) && r1.length === 1, `the chain seal names every link from seq 0 (${cs.text?.slice(0, 20)}…)`)
  const parts = new Uint8Array(32 * r1.length)
  for (let i = 0; i < r1.length; i++) parts.set(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(r1[i]))), 32 * i)
  ok(cs.text === `pqc.v1.1.${b64uEnc(new Uint8Array(await crypto.subtle.digest('SHA-256', parts)))}.pq-1`, 'chainHash = SHA-256 of each rip.\'s own SHA-256, in order (recomputed here)')
  ok(ws.text === `pqw.v1.${await sha256b64u(r.j.watt as string)}.pq-1` && ws.text === await deviceSealText(r.j.watt as string, 'pq-1'), 'the device seal is over THIS check-in\'s watt.')
  ok(await verifyPq(pqKp.publicKey, cs.sig, cs.text) && await verifyPq(pqKp.publicKey, ws.sig, ws.text), 'both verify as ML-DSA-65 under the seal key, with the context string')
  ok(b64uDec(cs.sig)!.length === 3309 && PQ_PUB.length === 1952, 'an ML-DSA-65 signature (3,309 bytes) under a 1,952-byte key')
  ok(!(await verifyPq(pqKp.publicKey, cs.sig, cs.text, '')) && !(await verifyPq(pqKp.publicKey, cs.sig, cs.text, 'bento/id pq seal v2')), 'without the context string, or another one, they do not verify')
  ok(!(await verifyPq(other.publicKey, cs.sig, cs.text)) && !(await verifyPq(pqKp.publicKey, cs.sig, ws.text)), 'not under another key, and a seal never verifies over the other seal\'s text')
  // the kernel's parser takes them, and the proof still resolves (the kernel ignores seals until a pin needs them)
  const proof = { device: { cert: qe.text, signer: r.j.signer, assertion: r.j.assertion, watt: r.j.watt, wattSig: r.j.wattSig }, chain: r.j.roster, pq }
  ok(parseProof(proof) === proof, 'the kernel\'s proof parser takes the seals as they come (no copy, no refusal)')
  const res = await createProofResolver({ directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: [...ROSTER_WEB_ORIGINS], now: () => now }).resolve({ pub: QB.pub, proof })
  ok(res !== null && res.fields === 'g1', 'and the proof with seals resolves')
  // a pinned check-in returns a shorter roster, never a shorter seal
  const pinned = await checkin(quin, QB, { pin: await sha256b64u(((await storeOf(quin)).get('head') as { ros: string }).ros) })
  ok(pinned.status === 200 && (pinned.j.pq as Array<{ text: string }>)[0].text === cs.text, 'a check-in from a pin still seals the whole chain from seq 0')
  // a new seal per check-in: the watt. moves, the chain seal does not
  now += MIN
  const r2 = await checkin(quin, QB)
  const [cs2, ws2] = r2.j.pq as Array<Record<string, string>>
  ok(cs2.text === cs.text && ws2.text !== ws.text && await verifyPq(pqKp.publicKey, ws2.sig, ws2.text), 'the next check-in: the same chain text, a device seal over the new watt.')
  // the chain grows: the next check-in seals the new chain whole (re-attestation at check-in)
  set({ PQ_SEALS: 'off' })
  const add = await request(quin, Q1, { add: Q2 })
  ok(add.status === 202, `a passkey is requested while the switch is off: it waits (${err(add)})`)
  now += ROSTER_WAIT_MS + MIN // the check-in ripens it first
  const r3off = await checkin(quin, QB)
  ok(!('pq' in r3off.j), 'switched off again: no seals')
  set({ PQ_SEALS: 'on' })
  now += MIN
  const r3 = await checkin(quin, QB)
  const r3rips = await rips()
  const cs3 = (r3.j.pq as Array<Record<string, string>>)?.[0]
  ok(r3rips.length === 2 && cs3?.text === await chainSealText(r3rips, 'pq-1') && cs3.text.startsWith('pqc.v1.2.') && await verifyPq(pqKp.publicKey, cs3.sig, cs3.text),
    `a link made while the switch was off is sealed with the whole chain at the next check-in (${cs3?.text?.slice(0, 12)}…)`)
  const proof3 = { device: { cert: qe.text, signer: r3.j.signer, assertion: r3.j.assertion, watt: r3.j.watt, wattSig: r3.j.wattSig }, chain: r3.j.roster, pq: r3.j.pq }
  ok(parseProof(proof3) === proof3, 'the kernel\'s parser takes the new seals')
  // another key rotates in: its kid is in every seal
  const k2 = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw-seed' as never, other.privateKey)))
  set({ DIR_PQ_KEY: k2, DIR_PQ_KID: 'pq-2' })
  now += MIN
  const r4 = await checkin(quin, QB)
  const [cs4] = r4.j.pq as Array<Record<string, string>>
  ok(cs4.kid === 'pq-2' && cs4.text.endsWith('.pq-2') && await verifyPq(other.publicKey, cs4.sig, cs4.text) && !(await verifyPq(pqKp.publicKey, cs4.sig, cs4.text)),
    'a new key and kid: the seals name it and verify under it alone')
  // the offline key tool (pqkeys.mjs): the maintainer's keygen, its pin line, and the secret
  const kd = mkdtempSync(join(tmpdir(), 'pqkeys-'))
  try {
    // in process (no child Node): what it logs and what it writes to stdout, apart
    const tool = async (...a: string[]) => { let stdout = '', out = ''; const status = await pqkeys(a, { log: (l: string) => { stdout += l + '\n' }, out: (x: string) => { out += x } }); return { status, stdout, out } }
    const kf = join(kd, 'pq-key.json')
    const g = await tool('keygen', '--out', kf, '--kid', 'pq-7')
    const file = JSON.parse(readFileSync(kf, 'utf8'))
    ok(g.status === 0 && (statSync(kf).mode & 0o777) === 0o600 && file.alg === 'ML-DSA-65' && file.kid === 'pq-7' && b64uDec(file.seed)!.length === 32,
      `pqkeys keygen writes {kid, alg, seed} with mode 0600 (exit ${g.status})`)
    ok(!g.stdout.includes(file.seed) && g.out === '', 'keygen never prints the seed')
    const pinLine = g.stdout.split('\n').find((l) => l.startsWith('export const DIRECTORY_PQ_KEYS = ')) ?? ''
    const pins = parsePqPins(JSON.parse(pinLine.replace('export const DIRECTORY_PQ_KEYS = ', '') || 'null'))
    ok(pins !== null && pins['pq-7']?.alg === 'ML-DSA-65' && b64uDec(pins['pq-7'].pub)!.length === 1952, 'it prints the kernel pin line, which the kernel\'s parsePqPins takes')
    ok((await tool('keygen', '--out', kf)).status === 2 && JSON.parse(readFileSync(kf, 'utf8')).seed === file.seed, 'keygen refuses to write over an existing key')
    ok((await tool('pin', '--key', kf)).stdout.includes(pinLine) && pinLine !== '', 'pin prints the same pin line from the file')
    const sec = await tool('secret', '--key', kf)
    ok(sec.status === 0 && sec.out === file.seed && sec.stdout === '', 'secret writes the seed alone, for wrangler secret put DIR_PQ_KEY')
    set({ DIR_PQ_KEY: sec.out, DIR_PQ_KID: 'pq-7' })
    now += MIN
    const r5 = await checkin(quin, QB)
    const pubKey = await crypto.subtle.importKey('raw-public' as never, b64uDec(pins!['pq-7'].pub)! as BufferSource, { name: 'ML-DSA-65' } as never, false, ['verify'])
    const [c5, w5] = (r5.j.pq ?? []) as Array<Record<string, string>>
    ok(r5.status === 200 && c5?.kid === 'pq-7' && await verifyPq(pubKey, c5.sig, c5.text) && await verifyPq(pubKey, w5.sig, w5.text), 'the directory, given that secret, seals what the printed public key verifies')
    ok((await tool('keygen', '--out', join(kd, 'x.json'), '--kid', 'PQ-1')).status === 2 && (await tool('secret', '--key', join(kd, 'nope.json'))).status === 1, 'a bad kid or a missing key file is refused')
  } finally { rmSync(kd, { recursive: true, force: true }) }
  // nothing about the seals is stored
  const dump = JSON.stringify([...(await storeOf(quin)).entries()])
  ok(!dump.includes('pqc.v1') && !dump.includes('pqw.v1') && !dump.includes(cs.sig.slice(0, 40)), 'no seal is stored: each is made at its check-in')
  set({ PQ_SEALS: undefined, DIR_PQ_KEY: undefined, DIR_PQ_KID: undefined })
}

// =====================================================================
// 6. CORS per route; a path that is no route gets none
// =====================================================================
{
  const pre = (p: string) => raw('OPTIONS', p, undefined, S)
  const pw = await pre(WEB_ROUTES.enrol), ph = await pre(HOME_ROUTES.checkin), pp = await pre('/v1/roster/request'), pn = await pre('/v1/nope')
  ok(pw.status === 204 && pw.h.get('access-control-allow-origin') === SIGNIN_ORIGIN, 'preflight on a web route: the sign-in host')
  ok(ph.status === 204 && ph.h.get('access-control-allow-origin') === H && ph.h.get('access-control-allow-methods') === 'POST, OPTIONS', 'preflight on a home route: bento/home, POST')
  ok(pp.status === 204 && pp.h.get('access-control-allow-origin') === '*', 'control: a public route keeps *')
  ok(pn.status === 404 && pn.h.get('access-control-allow-origin') === null, `preflight on a path that is no route → 404, no CORS (${pn.status} ${pn.h.get('access-control-allow-origin')})`)
  for (const [m, p] of [['POST', '/v1/nope'], ['GET', '/nope'], ['GET', '/.well-known/webauthn'], ['POST', '/v1/roster/nope']] as const) {
    const r = await raw(m, p, m === 'POST' ? '{}' : undefined, S)
    ok(r.status === 404 && r.h.get('access-control-allow-origin') === null, `${m} ${p} → 404 with no CORS`)
  }
  const homes = responses.filter((x) => x.what.includes(HOME_ROUTES.prefix))
  const webs = responses.filter((x) => x.what.includes(WEB_ROUTES.prefix))
  ok(homes.length > 50 && homes.every((x) => x.h.get('access-control-allow-origin') === H), `every bento/home answer (${homes.length}) has CORS for bento/home alone`)
  ok(webs.length > 50 && webs.every((x) => x.h.get('access-control-allow-origin') === SIGNIN_ORIGIN), `every sign-in host answer (${webs.length}) has CORS for the sign-in host alone`)
  const bad = responses.filter((x) => x.h.get('x-content-type-options') !== 'nosniff' || x.h.get('x-frame-options') !== 'DENY' || !/default-src 'none'/.test(x.h.get('content-security-policy') ?? '') ||
    !/publickey-credentials-get=\(\)/.test(x.h.get('permissions-policy') ?? ''))
  ok(bad.length === 0, `every answer carries the directory's headers (${bad.map((x) => x.what).slice(0, 3).join(', ') || 'all'})`)
}

// =====================================================================
// 7. nothing raw at rest
// =====================================================================
{
  const dump = JSON.stringify(allStores.map((s) => [...s.entries()]))
  ok(!dump.includes('ana@example.com') && !dump.includes('cara@example.com'), 'no raw address at rest')
  ok(!/10\.1\.\d+\.\d+/.test(dump), 'no raw IP at rest')
}

console.log(`${passes} passed, ${fails} failed`)
process.exit(fails)
