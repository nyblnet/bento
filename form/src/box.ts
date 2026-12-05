// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The client of a form's online collection box: a write-only drop on the relay
// that a respondent's browser posts one sealed envelope to and only the owner
// file can read. WebCrypto and the kernel's netFetch only.
//
// DORMANT. Nothing in the app imports this module, and THE RELAY HAS NO SUCH
// ROUTE YET. The wire below is a proposal the server is to be built to; until
// then this client is proven against scripts/lib/mock-mailbox.mjs by
// scripts/test-form-box.ts.
//
// ─────────────────────────────────────────────── THE WIRE (mailbox, "form" profile)
//
// Every value named b64u is base64url without padding, decoded strictly (the
// alphabet only, and it must re-encode to itself). Every number is a
// non-negative safe integer written in decimal with no leading zero. Every
// body, request and response, is UTF-8 JSON.
//
// BOX KEY AND ADDRESS
//   The box key is ECDSA P-256. With boxPubRaw the raw uncompressed point
//   (65 bytes, first byte 0x04):
//
//       addr = "f" + b64u(SHA-256(boxPubRaw))          44 characters
//
//   The address commits to the only key that may read or configure the box,
//   so the relay needs no account and cannot be talked into another owner.
//   Signatures are ECDSA-P256-SHA256 over the UTF-8 of a text, in IEEE P1363
//   form (r‖s, 64 bytes) with s in the lower half of the group order (the
//   suite's rule: one encoding per signature); a relay refuses a high s.
//
// APPEND        POST {relay}/m/{addr}
//   body     the UTF-8 JSON of ONE sealed Envelope (seal.ts), at most 64 KB
//            and at most the box's itemMax. The relay stores it as text and
//            does not read it.
//   header   x-bento-stamp: 1.{bits}.{nonce}
//            a proof of work. nonce is 1 to 32 base64url characters. The
//            SHA-256 of the UTF-8 text
//                mstamp.{addr}.{b64u(SHA-256(body bytes))}.{nonce}
//            must begin with at least {bits} zero bits, and {bits} must be at
//            least the box's configured difficulty (and at most 28).
//   answers  201 {"n": <sequence number, from 1, never reused>}
//            400 bad request or stamp     404 no such box
//            410 closed (also once closesAt has passed)
//            413 too large                429 rate          507 full
//
// CONFIG        POST {relay}/m/{addr}/ctl      (creates the box on first use)
//   body     {"pub": b64u(boxPubRaw), "text": "mcfg.{addr}.{json}", "sig": b64u}
//            json is the canonical JSON (keys sorted, no spaces) of
//                {"at": ms, "bits": 0..28, "cap": max items held,
//                 "closed": bool, "closesAt": ms or 0, "itemMax": bytes}
//            and sig is by the box key over the UTF-8 of text.
//   checks   SHA-256(pub) is addr; sig verifies; json is exactly those six
//            keys and re-encodes to itself; `at` is GREATER than the stored
//            config's (an older config cannot be replayed).
//   PURGE    the same route with text "mpurge.{addr}.{n}.{at}" deletes every
//            item with sequence <= n. Replaying one is harmless (sequence
//            numbers are never reused, so it deletes nothing new), so `at` is
//            not compared; a purge frees room under `cap`.
//   answers  200 {"ok": true}             400 bad request
//            403 bad signature or address 404 purge of a box that is not there
//            409 stale config
//
// READ          GET {relay}/m/{addr}/challenge
//   answers  200 {"nonce": b64u}  single use, short-lived, for this box
//            404 no such box
//               GET {relay}/m/{addr}?since={n}&nonce={nonce}&sig={b64u}
//            sig is by the box key over "mpoll.{addr}.{nonce}.{since}". The
//            nonce is spent by the attempt, whether or not the signature holds.
//   answers  200 {"items": [{"n", "body", "at"}], "next": n, "more": bool}
//                items with sequence > since, oldest first, at most 200 a
//                page; body is the text that was appended; next is what to
//                pass as `since` for the following page.
//            403 bad signature or nonce   404 no such box
//
// INFO          GET {relay}/m/{addr}/info      (no auth)
//   answers  200 {"bits", "closed", "closesAt", "itemMax"} and NOTHING else:
//            a poster learns the difficulty and whether the box is open,
//            never a count. `closed` is true once closesAt has passed.
//            404 no such box
//
// ─────────────────────────────────────────────── rules this module holds
//
//   1. ONE WAY OUT. Every relay call goes through the kernel's netFetch
//      chokepoint (kernel/src/net.ts), so the offline switch and the sandbox
//      guard hold here as everywhere. The relay URL is passed in, never read
//      from storage; importing the module touches nothing.
//   2. EVERY RELAY ANSWER IS UNTRUSTED. Sizes are bounded before a body is
//      parsed, shapes are exact, numbers must be safe non-negative integers,
//      `next` never goes backwards, and no answer makes a function throw or
//      loop: the worst a hostile relay gets is a refusal.
//   3. A REFUSAL IS A CLOSED SET OF WORDS, so a caller can tell "try again
//      later" from "this will never be accepted".
//   4. THE RELAY NEVER SEES AN ANSWER. Only sealed envelopes are posted, and
//      what comes back is shape-checked here and opened by seal.ts open().

import { toB64u, fromB64u, readEnvelopes } from './seal.ts'
import type { Envelope } from './contract.ts'
import { netFetch } from '../../kernel/src/net.ts'

// ───────────────────────────────────────────────────────────────── limits

/** The most a stamp may be asked for (2^28 hashes on average). */
export const MAX_BITS = 28
/** The most one appended item may weigh, whatever a box's itemMax says. */
export const MAX_ITEM_BYTES = 64 * 1024
/** The most items a box may be configured to hold. */
export const MAX_CAP = 100_000
/** The most items one page of a poll may carry. */
export const PAGE_ITEMS = 200
/** drain() stops after this many pages however often the relay says "more". */
export const MAX_DRAIN_PAGES = 100

/** What post() will grind for unless told otherwise: about four million
 *  hashes. A relay naming more is refused rather than obeyed, because the
 *  difficulty comes from the relay and the electricity from the respondent. */
const DEFAULT_MAX_BITS = 22
const DEFAULT_TIMEOUT_MS = 15_000
const SMALL_REPLY = 4096
/** A full page: 200 bodies of 64 KB, with room for the JSON around them. */
const POLL_REPLY = PAGE_ITEMS * (MAX_ITEM_BYTES + 256) + SMALL_REPLY

const PUB_BYTES = 65
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const
const ADDR = /^f[A-Za-z0-9_-]{43}$/
const NONCE = /^[A-Za-z0-9_-]{1,32}$/
const CHALLENGE = /^[A-Za-z0-9_-]{16,64}$/
const DECIMAL = /^(0|[1-9]\d{0,15})$/

const subtle = (): SubtleCrypto => globalThis.crypto.subtle
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)
// TypeScript's BufferSource wants an ArrayBuffer-backed view; ours always are.
const buf = (u: Uint8Array): BufferSource => u as unknown as BufferSource
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

// ───────────────────────────────────────────────────────────────── types

/** Where the relay is. Passed in, never stored (rule 1); the request itself
 *  always goes through netFetch. */
export interface Net {
  /** the relay's origin, like "https://relay.example" */
  relay: string
  /** per request, body included; default 15 s */
  timeoutMs?: number
}

/** `pub` is the raw P-256 point and `priv` PKCS#8, both base64url. */
export interface BoxKey { pub: string; priv: string }

export interface BoxConfig {
  /** when this config was made (ms); the relay keeps only a newer one */
  at: number
  bits: number
  cap: number
  closed: boolean
  /** ms, or 0 for "does not close by itself" */
  closesAt: number
  itemMax: number
}

/** What /info tells a poster. */
export interface BoxInfo { bits: number; closed: boolean; closesAt: number; itemMax: number }

export type PostWhy = 'closed' | 'full' | 'too-large' | 'rate' | 'stamp' | 'no-box' | 'network' | 'bad-response'
export type PostResult = { ok: true; n: number } | { ok: false; why: PostWhy }

/** 'bad-request': the relay said 400, or the arguments could not be used
 *  (not a key, not a count) and nothing was sent. */
export type OwnerWhy = 'refused' | 'stale' | 'no-box' | 'rate' | 'bad-request' | 'network' | 'bad-response'
export type CtlResult = { ok: true } | { ok: false; why: OwnerWhy }
export type InfoResult = { ok: true; info: BoxInfo } | { ok: false; why: 'no-box' | 'rate' | 'network' | 'bad-response' }
export type PollResult =
  | { ok: true; items: Envelope[]; junk: number; next: number; more: boolean }
  | { ok: false; why: OwnerWhy }
/** `next` is how far the drain got either way, so a caller can resume from it.
 *  `more` is true when the page limit stopped it with items still waiting. */
export type DrainResult =
  | { ok: true; count: number; junk: number; next: number; more: boolean }
  | { ok: false; why: OwnerWhy; next: number }

// ───────────────────────────────────────────────────────────────── SHA-256
//
// In plain code, for the stamp loop only: a stamp is thousands to millions of
// hashes of a hundred bytes, and WebCrypto's digest is a promise per call,
// which costs several times the hash itself. The rig holds this to
// crypto.subtle on every length that changes the padding.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))

/** SHA-256 of `msg`, synchronously. */
export function sha256(msg: Uint8Array): Uint8Array {
  const len = msg.length
  const total = ((len + 9 + 63) >> 6) << 6
  const m = new Uint8Array(total)
  m.set(msg)
  m[len] = 0x80
  const dv = new DataView(m.buffer)
  dv.setUint32(total - 8, Math.floor(len / 0x20000000))
  dv.setUint32(total - 4, (len << 3) >>> 0)

  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2]
      w[i] = (w[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7] + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))) | 0
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7]
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      hh = g; g = f; f = e; e = (d + t1) | 0
      d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh
  }
  const out = new Uint8Array(32)
  const ov = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i])
  return out
}

/** How many zero bits a digest begins with. */
function zeroBits(d: Uint8Array): number {
  let n = 0
  for (const byte of d) {
    if (byte === 0) { n += 8; continue }
    return n + Math.clz32(byte) - 24
  }
  return n
}

// ───────────────────────────────────────────────────────────────── keys

/** A new box key pair. `priv` stays in the owner file; the address made from
 *  `pub` is what a form copy carries. */
export async function mintBoxKey(): Promise<BoxKey> {
  const pair = await subtle().generateKey(SIGN, true, ['sign', 'verify'])
  const pub = new Uint8Array(await subtle().exportKey('raw', pair.publicKey))
  const priv = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey))
  return { pub: toB64u(pub), priv: toB64u(priv) }
}

/** The box's address, or null when `pub` is not a raw P-256 point. */
export async function boxAddress(pub: string): Promise<string | null> {
  const raw = fromB64u(pub)
  if (!raw || raw.length !== PUB_BYTES || raw[0] !== 4) return null
  return 'f' + toB64u(new Uint8Array(await subtle().digest('SHA-256', buf(raw))))
}

/** the P-256 group order */
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n

/** Sign `text` with a PKCS#8 key: raw r‖s with s in the lower half, base64url.
 *  null when the key cannot be used. */
export async function sign(priv: string, text: string): Promise<string | null> {
  try {
    const der = fromB64u(priv)
    if (!der || !der.length) return null
    const key = await subtle().importKey('pkcs8', buf(der), SIGN, false, ['sign'])
    const sig = new Uint8Array(await subtle().sign(SIGN_ALG, key, buf(utf8(text))))
    if (sig.length !== 64) return null
    let s = 0n
    for (let i = 32; i < 64; i++) s = (s << 8n) | BigInt(sig[i])
    if (s > N >> 1n) {
      // WebCrypto may emit either s; the wire takes only the lower one
      s = N - s
      for (let i = 63; i >= 32; i--) { sig[i] = Number(s & 0xffn); s >>= 8n }
    }
    return toB64u(sig)
  } catch {
    return null
  }
}

// ───────────────────────────────────────────────────────────────── the stamp

const stampText = (addr: string, bodyHash: string, nonce: string): Uint8Array => utf8(`mstamp.${addr}.${bodyHash}.${nonce}`)

/**
 * Make the `x-bento-stamp` value for appending `body` to `addr`. null when
 * `bits` is out of range (more than 28 is refused, never attempted), the
 * address is not one, or `signal` aborts. Yields to the event loop every
 * `yieldEvery` hashes so the page it runs in stays responsive.
 */
export async function stamp(
  addr: string, body: Uint8Array, bits: number,
  opts: { signal?: AbortSignal; yieldEvery?: number } = {},
): Promise<string | null> {
  if (!ADDR.test(addr) || !isCount(bits) || bits > MAX_BITS) return null
  const every = isCount(opts.yieldEvery) && opts.yieldEvery > 0 ? opts.yieldEvery : 4096
  const bodyHash = toB64u(sha256(body))
  // a random start, so two tabs stamping the same body do not walk one path
  const salt = toB64u(globalThis.crypto.getRandomValues(new Uint8Array(9)))
  for (let i = 0; ; i++) {
    if (i % every === 0) {
      if (opts.signal?.aborted) return null
      if (i) await new Promise<void>((r) => setTimeout(r, 0))
    }
    const nonce = salt + i.toString(36)
    if (zeroBits(sha256(stampText(addr, bodyHash, nonce))) >= bits) return `1.${bits}.${nonce}`
  }
}

/** True when `header` is a stamp for exactly this address and body, claiming
 *  at least `minBits` and honouring its claim. Never throws. */
export function verifyStamp(addr: string, body: Uint8Array, header: unknown, minBits: number): boolean {
  if (typeof header !== 'string' || header.length > 64 || !ADDR.test(addr)) return false
  const parts = header.split('.')
  if (parts.length !== 3 || parts[0] !== '1' || !DECIMAL.test(parts[1]) || !NONCE.test(parts[2])) return false
  const bits = Number(parts[1])
  if (bits > MAX_BITS || !isCount(minBits) || bits < minBits) return false
  return zeroBits(sha256(stampText(addr, toB64u(sha256(body)), parts[2]))) >= bits
}

// ───────────────────────────────────────────────────────────────── config

/** A whole, valid config from the fields given, or null. `at` is required:
 *  the relay orders configs by it. */
export function buildConfig(c: { at: number } & Partial<BoxConfig>): BoxConfig | null {
  const cfg: BoxConfig = {
    at: c.at, bits: c.bits ?? 12, cap: c.cap ?? 10_000, closed: c.closed ?? false,
    closesAt: c.closesAt ?? 0, itemMax: c.itemMax ?? MAX_ITEM_BYTES,
  }
  const good = isCount(cfg.at) && cfg.at > 0 && isCount(cfg.bits) && cfg.bits <= MAX_BITS &&
    isCount(cfg.cap) && cfg.cap >= 1 && cfg.cap <= MAX_CAP && typeof cfg.closed === 'boolean' &&
    isCount(cfg.closesAt) && isCount(cfg.itemMax) && cfg.itemMax >= 1 && cfg.itemMax <= MAX_ITEM_BYTES
  return good ? cfg : null
}

/** The canonical JSON the relay compares byte for byte: keys sorted, no spaces. */
const canonical = (c: BoxConfig): string =>
  `{"at":${c.at},"bits":${c.bits},"cap":${c.cap},"closed":${c.closed},"closesAt":${c.closesAt},"itemMax":${c.itemMax}}`

export interface Signed { pub: string; text: string; sig: string }

async function signed(key: BoxKey, text: (addr: string) => string): Promise<Signed | null> {
  const addr = await boxAddress(key.pub)
  if (!addr) return null
  const t = text(addr)
  const sig = await sign(key.priv, t)
  return sig ? { pub: key.pub, text: t, sig } : null
}

/** The signed body of a config request, or null when the config or the key
 *  cannot be used. */
export async function signConfig(key: BoxKey, cfg: BoxConfig): Promise<Signed | null> {
  const whole = buildConfig(cfg)
  return whole ? signed(key, (addr) => `mcfg.${addr}.${canonical(whole)}`) : null
}

// ───────────────────────────────────────────────────────────────── the network

interface Reply { status: number; text: string | null }

/** The body as text, or null when it is larger than `max` or not UTF-8. Read
 *  in pieces, so an endless body costs `max` bytes and no more. */
async function readText(res: Response, max: number): Promise<string | null> {
  const declared = res.headers.get('content-length')
  if (declared !== null && (!/^\d{1,12}$/.test(declared) || Number(declared) > max)) return null
  if (!res.body) return ''
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) { void reader.cancel().catch(() => {}); return null }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(all) } catch { return null }
}

/**
 * One request. null = it never answered (refused connection, timeout, abort);
 * otherwise the status and the bounded body. Never throws. The timeout is a
 * race as well as an abort, because a fetch that ignores its signal must not
 * be able to hold a caller forever.
 */
async function call(net: Net, path: string, init: RequestInit, max: number, signal?: AbortSignal): Promise<Reply | null> {
  if (signal?.aborted) return null
  const ac = new AbortController()
  let give!: (v: null) => void
  const stopped = new Promise<null>((r) => { give = r })
  const stop = (): void => { ac.abort(); give(null) }
  const ms = isCount(net.timeoutMs) && net.timeoutMs > 0 ? net.timeoutMs : DEFAULT_TIMEOUT_MS
  const timer = setTimeout(stop, ms)
  signal?.addEventListener('abort', stop, { once: true })
  const work = (async (): Promise<Reply | null> => {
    try {
      const res = await netFetch(String(net.relay).replace(/\/+$/, '') + path, {
        ...init, signal: ac.signal,
        // a relay is not a site: no cookies, no cache, no referrer, and a
        // redirect is an answer from somewhere this client was not sent
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      })
      const status: unknown = res.status
      if (!isCount(status)) return { status: 0, text: null }
      return { status, text: await readText(res, max) }
    } catch {
      return null
    }
  })()
  try {
    return await Promise.race([work, stopped])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

const BAD = Symbol('bad')

/** The reply's JSON when it is an object with exactly `keys`; BAD otherwise. */
function shaped(r: Reply, keys: string[]): Record<string, unknown> | typeof BAD {
  if (r.text === null) return BAD
  let v: unknown
  try { v = JSON.parse(r.text) } catch { return BAD }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return BAD
  const have = Object.keys(v).sort()
  if (have.length !== keys.length || have.some((k, i) => k !== keys[i])) return BAD
  return v as Record<string, unknown>
}

// ───────────────────────────────────────────────────────────────── posting

/** What the box says about itself: its difficulty and whether it is open. */
export async function info(net: Net, addr: string, opts: { signal?: AbortSignal } = {}): Promise<InfoResult> {
  if (!ADDR.test(addr)) return { ok: false, why: 'no-box' }
  const r = await call(net, `/m/${addr}/info`, { method: 'GET' }, SMALL_REPLY, opts.signal)
  if (!r) return { ok: false, why: 'network' }
  if (r.status === 404) return { ok: false, why: 'no-box' }
  if (r.status === 429) return { ok: false, why: 'rate' }
  if (r.status !== 200) return { ok: false, why: 'bad-response' }
  const o = shaped(r, ['bits', 'closed', 'closesAt', 'itemMax'])
  if (o === BAD || !isCount(o.bits) || o.bits > MAX_BITS || typeof o.closed !== 'boolean' ||
    !isCount(o.closesAt) || !isCount(o.itemMax) || o.itemMax < 1 || o.itemMax > MAX_ITEM_BYTES) {
    return { ok: false, why: 'bad-response' }
  }
  return { ok: true, info: { bits: o.bits, closed: o.closed, closesAt: o.closesAt, itemMax: o.itemMax } }
}

/**
 * Post one sealed envelope to a box: ask the box its difficulty, make the
 * stamp, append. When the relay answers 400 and the difficulty has risen
 * since it was asked, the stamp is made again ONCE; a second 400 is 'stamp'.
 * `maxBits` (default 22) is the most this call will grind for.
 */
export async function post(
  net: Net, addr: string, envelope: Envelope,
  opts: { signal?: AbortSignal; maxBits?: number; yieldEvery?: number } = {},
): Promise<PostResult> {
  const no = (why: PostWhy): PostResult => ({ ok: false, why })
  try {
    if (!ADDR.test(addr)) return no('no-box')
    const text = JSON.stringify(envelope)
    const body = utf8(text)
    if (body.length > MAX_ITEM_BYTES) return no('too-large')
    const most = Math.min(isCount(opts.maxBits) ? opts.maxBits : DEFAULT_MAX_BITS, MAX_BITS)

    let tried = -1
    for (let attempt = 0; attempt < 2; attempt++) {
      const i = await info(net, addr, opts)
      if (!i.ok) return no(i.why)
      if (i.info.closed) return no('closed')
      if (body.length > i.info.itemMax) return no('too-large')
      // asked again after a 400: only a difficulty that ROSE explains it
      if (i.info.bits <= tried || i.info.bits > most) return no('stamp')
      tried = i.info.bits
      const mark = await stamp(addr, body, tried, opts)
      if (!mark) return no(opts.signal?.aborted ? 'network' : 'stamp')

      const r = await call(net, `/m/${addr}`, {
        method: 'POST', body: text, headers: { 'content-type': 'application/json', 'x-bento-stamp': mark },
      }, SMALL_REPLY, opts.signal)
      if (!r) return no('network')
      switch (r.status) {
        case 201: {
          const o = shaped(r, ['n'])
          return o !== BAD && isCount(o.n) && o.n >= 1 ? { ok: true, n: o.n } : no('bad-response')
        }
        case 400: continue
        case 404: return no('no-box')
        case 410: return no('closed')
        case 413: return no('too-large')
        case 429: return no('rate')
        case 507: return no('full')
        default: return no('bad-response')
      }
    }
    return no('stamp')
  } catch {
    return no('bad-response')
  }
}

// ───────────────────────────────────────────────────────────────── owning

async function ctl(net: Net, key: BoxKey, text: (addr: string) => string, signal?: AbortSignal): Promise<CtlResult> {
  const no = (why: OwnerWhy): CtlResult => ({ ok: false, why })
  try {
    const body = await signed(key, text)
    if (!body) return no('bad-request')
    const addr = (await boxAddress(key.pub))!
    const r = await call(net, `/m/${addr}/ctl`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    }, SMALL_REPLY, signal)
    if (!r) return no('network')
    switch (r.status) {
      case 200: {
        const o = shaped(r, ['ok'])
        return o !== BAD && o.ok === true ? { ok: true } : no('bad-response')
      }
      case 400: return no('bad-request')
      case 403: return no('refused')
      case 404: return no('no-box')
      case 409: return no('stale')
      case 429: return no('rate')
      default: return no('bad-response')
    }
  } catch {
    return no('bad-response')
  }
}

/** Create the box, or replace its config with a newer one (`cfg.at` decides). */
export async function configure(net: Net, key: BoxKey, cfg: BoxConfig, opts: { signal?: AbortSignal } = {}): Promise<CtlResult> {
  const whole = buildConfig(cfg)
  if (!whole) return { ok: false, why: 'bad-request' }
  return ctl(net, key, (addr) => `mcfg.${addr}.${canonical(whole)}`, opts.signal)
}

/** Delete every item with sequence <= n: what the owner file has taken in. */
export async function purge(net: Net, key: BoxKey, n: number, opts: { signal?: AbortSignal; at?: number } = {}): Promise<CtlResult> {
  const at = opts.at ?? Date.now()
  if (!isCount(n) || !isCount(at)) return { ok: false, why: 'bad-request' }
  return ctl(net, key, (addr) => `mpurge.${addr}.${n}.${at}`, opts.signal)
}

/**
 * One page of what was appended after sequence `since`. Each item's body is
 * read with seal.ts readEnvelopes and must be exactly one envelope; anything
 * else is counted in `junk` (anyone may append to a box, so junk is expected,
 * not an error). Whether an envelope OPENS is seal.ts open()'s business.
 */
export async function poll(net: Net, key: BoxKey, since: number, opts: { signal?: AbortSignal } = {}): Promise<PollResult> {
  const no = (why: OwnerWhy): PollResult => ({ ok: false, why })
  try {
    const addr = await boxAddress(key.pub)
    if (!addr || !isCount(since)) return no('bad-request')

    const c = await call(net, `/m/${addr}/challenge`, { method: 'GET' }, SMALL_REPLY, opts.signal)
    if (!c) return no('network')
    if (c.status === 404) return no('no-box')
    if (c.status === 429) return no('rate')
    if (c.status !== 200) return no('bad-response')
    const ch = shaped(c, ['nonce'])
    if (ch === BAD || typeof ch.nonce !== 'string' || !CHALLENGE.test(ch.nonce)) return no('bad-response')

    const sig = await sign(key.priv, `mpoll.${addr}.${ch.nonce}.${since}`)
    if (!sig) return no('bad-request')
    const r = await call(net, `/m/${addr}?since=${since}&nonce=${ch.nonce}&sig=${sig}`, { method: 'GET' }, POLL_REPLY, opts.signal)
    if (!r) return no('network')
    if (r.status === 403) return no('refused')
    if (r.status === 404) return no('no-box')
    if (r.status === 429) return no('rate')
    if (r.status !== 200) return no('bad-response')

    const o = shaped(r, ['items', 'more', 'next'])
    if (o === BAD || !Array.isArray(o.items) || o.items.length > PAGE_ITEMS ||
      typeof o.more !== 'boolean' || !isCount(o.next) || o.next < since) return no('bad-response')
    // "more" with no progress would have a caller ask the same page forever
    if (o.more && o.next <= since) return no('bad-response')

    const items: Envelope[] = []
    let junk = 0, last = since
    for (const raw of o.items as unknown[]) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return no('bad-response')
      const keys = Object.keys(raw).sort()
      const it = raw as Record<string, unknown>
      if (keys.length !== 3 || keys[0] !== 'at' || keys[1] !== 'body' || keys[2] !== 'n' ||
        !isCount(it.n) || !isCount(it.at) || typeof it.body !== 'string') return no('bad-response')
      // strictly after `since`, strictly rising, and not past what `next` claims
      if (it.n <= last || it.n > o.next) return no('bad-response')
      last = it.n
      const found = it.body.length <= MAX_ITEM_BYTES && it.body[0] === '{' ? readEnvelopes(it.body) : []
      if (found.length === 1) items.push(found[0])
      else junk++
    }
    return { ok: true, items, junk, next: o.next, more: o.more }
  } catch {
    return no('bad-response')
  }
}

/**
 * Every page from `since` until the relay says there is no more, handing each
 * page's envelopes to `onItems` (with the `next` they bring the caller up
 * to). Stops after MAX_DRAIN_PAGES pages whatever the relay says, reporting
 * `more: true`. An error thrown by `onItems` is the caller's and passes through.
 */
export async function drain(
  net: Net, key: BoxKey, since: number,
  onItems: (items: Envelope[], next: number) => void | Promise<void>,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): Promise<DrainResult> {
  const pages = Math.min(isCount(opts.maxPages) && opts.maxPages > 0 ? opts.maxPages : MAX_DRAIN_PAGES, MAX_DRAIN_PAGES)
  let next = since, count = 0, junk = 0
  for (let page = 0; page < pages; page++) {
    const p = await poll(net, key, next, opts)
    if (!p.ok) return { ok: false, why: p.why, next }
    await onItems(p.items, p.next)
    next = p.next
    count += p.items.length
    junk += p.junk
    if (!p.more) return { ok: true, count, junk, next, more: false }
  }
  return { ok: true, count, junk, next, more: true }
}
