// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A MOCK of a PROPOSED relay route, for tests. THE RELAY HAS NO SUCH ROUTE:
// nothing here is deployed, nothing here is the server, and a rig passing
// against this file says the CLIENT keeps the wire, not that a relay does.
//
// The wire is written out at the top of form/src/box.ts (mailbox, "form"
// profile). This file answers it in process: `createMockMailbox()` returns a
// `fetch` with fetch's signature that takes a URL or Request and resolves to a
// real Response. No sockets, no ports, no timers.
//
// Rules this mock holds:
//
//   1. STRICT, BECAUSE A LENIENT MOCK PROVES NOTHING. Every refusal the wire
//      names is enforced here: the address commitment, signatures (WebCrypto
//      verify, lower-half s only), config monotonicity, the stamp and its
//      minimum bits, closed and closesAt, itemMax, cap, single-use nonces,
//      since and paging. A rig's negative row means something only against
//      that.
//   2. INDEPENDENT OF THE CLIENT. It imports nothing from form/src: the hash
//      is node's, the base64url and the canonical JSON are written again
//      here. A mistake shared with the client would otherwise pass unseen.
//   3. BLIND, LIKE THE RELAY. An appended body is stored as text and never
//      parsed: the relay is not to learn what a response is.

import { createHash, webcrypto } from 'node:crypto'

const MAX_BITS = 28
const MAX_ITEM = 64 * 1024
const MAX_CAP = 100_000
const PAGE = 200
const NONCE_TTL_MS = 60_000
const MAX_NONCES = 64
const MAX_CTL = 4096

const ADDR = /^f[A-Za-z0-9_-]{43}$/
const NUM = /^(0|[1-9]\d{0,15})$/
const STAMP = /^1\.(0|[1-9]\d?)\.([A-Za-z0-9_-]{1,32})$/
/** the P-256 group order, halved: a signature's s must not be above it */
const HALF_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n >> 1n

const b64u = (bytes) => Buffer.from(bytes).toString('base64url')
/** Strict: the alphabet, no padding, and it re-encodes to itself. */
function unb64u(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) return null
  const out = Buffer.from(s, 'base64url')
  return out.toString('base64url') === s ? new Uint8Array(out) : null
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest()
const count = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

function leadingZeroBits(digest) {
  let n = 0
  for (const byte of digest) {
    if (byte === 0) { n += 8; continue }
    let mask = 0x80
    while (!(byte & mask)) { n++; mask >>= 1 }
    break
  }
  return n
}

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } })
const refuse = (status, err) => json(status, { err })

const exactKeys = (v, keys) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const have = Object.keys(v).sort()
  return have.length === keys.length && have.every((k, i) => k === keys[i])
}

const canonical = (c) =>
  `{"at":${c.at},"bits":${c.bits},"cap":${c.cap},"closed":${c.closed},"closesAt":${c.closesAt},"itemMax":${c.itemMax}}`

function parseConfig(text) {
  let c
  try { c = JSON.parse(text) } catch { return null }
  if (!exactKeys(c, ['at', 'bits', 'cap', 'closed', 'closesAt', 'itemMax'])) return null
  const good = count(c.at) && c.at > 0 && count(c.bits) && c.bits <= MAX_BITS &&
    count(c.cap) && c.cap >= 1 && c.cap <= MAX_CAP && typeof c.closed === 'boolean' &&
    count(c.closesAt) && count(c.itemMax) && c.itemMax >= 1 && c.itemMax <= MAX_ITEM
  // one encoding per config: what was signed must be the canonical text
  return good && canonical(c) === text ? c : null
}

async function verify(pubRaw, sigB64, text) {
  const sig = unb64u(sigB64)
  if (!sig || sig.length !== 64) return false
  let s = 0n
  for (let i = 32; i < 64; i++) s = (s << 8n) | BigInt(sig[i])
  if (s === 0n || s > HALF_N) return false
  try {
    const key = await webcrypto.subtle.importKey('raw', pubRaw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(text))
  } catch {
    return false
  }
}

/**
 * @param {{ now?: () => number }} [opts] `now` is the mock's clock (ms); the
 *   rig moves time by changing what it returns. Default: Date.now.
 */
export function createMockMailbox(opts = {}) {
  const now = opts.now ?? (() => Date.now())
  /** addr -> { pub: Uint8Array, cfg, seq, items: [{n, body, at}], nonces: Map<nonce, expiresAt> } */
  const boxes = new Map()
  /** every request seen, as "METHOD /path" (no query) */
  const log = []
  let appendsLeft = null
  let forced = []

  const closedNow = (box) => box.cfg.closed || (box.cfg.closesAt !== 0 && now() >= box.cfg.closesAt)

  async function append(box, addr, req) {
    const body = new Uint8Array(await req.arrayBuffer())
    if (body.length > MAX_ITEM || body.length > box.cfg.itemMax) return refuse(413, 'too-large')
    if (closedNow(box)) return refuse(410, 'closed')
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(body) } catch { return refuse(400, 'not-utf8') }
    const m = STAMP.exec(req.headers.get('x-bento-stamp') ?? '')
    if (!m) return refuse(400, 'stamp')
    const bits = Number(m[1])
    if (bits > MAX_BITS || bits < box.cfg.bits) return refuse(400, 'stamp-bits')
    const digest = sha256(`mstamp.${addr}.${b64u(sha256(body))}.${m[2]}`)
    if (leadingZeroBits(digest) < bits) return refuse(400, 'stamp')
    if (appendsLeft !== null) {
      if (appendsLeft <= 0) return refuse(429, 'rate')
      appendsLeft--
    }
    if (box.items.length >= box.cfg.cap) return refuse(507, 'full')
    const n = ++box.seq
    box.items.push({ n, body: text, at: now() })
    return json(201, { n })
  }

  async function ctl(addr, req) {
    const raw = new Uint8Array(await req.arrayBuffer())
    if (raw.length > MAX_CTL) return refuse(400, 'too-large')
    let b
    try { b = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) } catch { return refuse(400, 'json') }
    if (!exactKeys(b, ['pub', 'sig', 'text']) || typeof b.pub !== 'string' || typeof b.sig !== 'string' || typeof b.text !== 'string') {
      return refuse(400, 'shape')
    }
    const pub = unb64u(b.pub)
    if (!pub || pub.length !== 65 || pub[0] !== 4) return refuse(400, 'pub')

    // what is being asked, before who is asking: a malformed text is 400
    let cfg = null, purge = null
    if (b.text.startsWith(`mcfg.${addr}.`)) {
      cfg = parseConfig(b.text.slice(`mcfg.${addr}.`.length))
      if (!cfg) return refuse(400, 'config')
    } else if (b.text.startsWith(`mpurge.${addr}.`)) {
      const parts = b.text.slice(`mpurge.${addr}.`.length).split('.')
      if (parts.length !== 2 || !NUM.test(parts[0]) || !NUM.test(parts[1]) || !count(Number(parts[0])) || !count(Number(parts[1]))) {
        return refuse(400, 'purge')
      }
      purge = Number(parts[0])
    } else {
      // also a text written for ANOTHER address: it does not start with ours
      return refuse(400, 'text')
    }

    // the address commits to the key
    if ('f' + b64u(sha256(pub)) !== addr) return refuse(403, 'address')
    if (!(await verify(pub, b.sig, b.text))) return refuse(403, 'signature')

    const box = boxes.get(addr)
    if (purge !== null) {
      if (!box) return refuse(404, 'no-box')
      box.items = box.items.filter((it) => it.n > purge)
      return json(200, { ok: true })
    }
    if (box) {
      if (cfg.at <= box.cfg.at) return refuse(409, 'stale')
      box.cfg = cfg
    } else {
      boxes.set(addr, { pub, cfg, seq: 0, items: [], nonces: new Map() })
    }
    return json(200, { ok: true })
  }

  function challenge(box) {
    for (const [n, until] of box.nonces) if (until <= now()) box.nonces.delete(n)
    // bounded: the oldest outstanding challenge gives way
    while (box.nonces.size >= MAX_NONCES) box.nonces.delete(box.nonces.keys().next().value)
    const nonce = b64u(webcrypto.getRandomValues(new Uint8Array(16)))
    box.nonces.set(nonce, now() + NONCE_TTL_MS)
    return json(200, { nonce })
  }

  async function poll(box, addr, url) {
    const keys = [...url.searchParams.keys()].sort()
    if (keys.length !== 3 || keys[0] !== 'nonce' || keys[1] !== 'sig' || keys[2] !== 'since') return refuse(400, 'query')
    const since = url.searchParams.get('since'), nonce = url.searchParams.get('nonce'), sig = url.searchParams.get('sig')
    if (!NUM.test(since) || !count(Number(since))) return refuse(400, 'since')
    // single use: the nonce is spent by the attempt, good signature or not
    const until = box.nonces.get(nonce)
    box.nonces.delete(nonce)
    if (until === undefined || until <= now()) return refuse(403, 'nonce')
    if (!(await verify(box.pub, sig, `mpoll.${addr}.${nonce}.${since}`))) return refuse(403, 'signature')
    const after = box.items.filter((it) => it.n > Number(since))
    const page = after.slice(0, PAGE)
    return json(200, {
      items: page.map((it) => ({ n: it.n, body: it.body, at: it.at })),
      next: page.length ? page[page.length - 1].n : Number(since),
      more: after.length > page.length,
    })
  }

  async function route(req) {
    const url = new URL(req.url)
    const parts = url.pathname.split('/')
    log.push(`${req.method} ${url.pathname}`)
    if (forced.length) return refuse(forced.shift(), 'forced')
    // ['', 'm', addr] or ['', 'm', addr, verb]
    if (parts[0] !== '' || parts[1] !== 'm' || parts.length < 3 || parts.length > 4) return refuse(404, 'route')
    const addr = parts[2], verb = parts[3]
    if (!ADDR.test(addr)) return refuse(404, 'no-box')

    if (verb === 'ctl') return req.method === 'POST' ? ctl(addr, req) : refuse(405, 'method')

    const box = boxes.get(addr)
    if (!box) return refuse(404, 'no-box')
    if (verb === undefined) {
      if (req.method === 'POST') return append(box, addr, req)
      if (req.method === 'GET') return poll(box, addr, url)
      return refuse(405, 'method')
    }
    if (req.method !== 'GET') return refuse(405, 'method')
    if (verb === 'challenge') return challenge(box)
    if (verb === 'info') {
      // the difficulty and whether it is open; never a count
      return json(200, { bits: box.cfg.bits, closed: closedNow(box), closesAt: box.cfg.closesAt, itemMax: box.cfg.itemMax })
    }
    return refuse(404, 'route')
  }

  return {
    /** fetch's signature; resolves to a real Response. */
    async fetch(input, init) {
      const req = input instanceof Request ? input : new Request(String(input), init)
      if (req.signal?.aborted) throw new DOMException('aborted', 'AbortError')
      return route(req)
    },

    // ---- inspection, for the rig
    /** items held now, or -1 when there is no such box */
    count: (addr) => boxes.get(addr)?.items.length ?? -1,
    /** the stored items as the relay holds them: [{ n, body, at }] */
    items: (addr) => (boxes.get(addr)?.items ?? []).map((it) => ({ ...it })),
    config: (addr) => (boxes.has(addr) ? { ...boxes.get(addr).cfg } : null),
    log,

    // ---- knobs
    /** Accept `n` more appends, then answer 429; null turns the limit off. */
    rateAfter(n) { appendsLeft = n },
    /** Answer the next `times` requests with `status`, whatever they are. */
    failNext(status, times = 1) { for (let i = 0; i < times; i++) forced.push(status) },
  }
}
