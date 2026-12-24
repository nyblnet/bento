// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The sealed response envelope: what a respondent's browser makes on Submit
// and only the owner file can open. WebCrypto only.
//
// THE v1 CONSTRUCTION IS FROZEN (forms already handed out keep sealing with
// it; scripts/test-form-seal.ts pins it with a known-answer vector):
//
//   frame = len(4 bytes, big-endian) ‖ UTF-8 JSON ‖ zeros, up to the next
//           bucket (1024, 2048, 4096, ... bytes)
//   e     = a fresh ECDH P-256 key pair per envelope
//   Z     = ECDH(e.priv, recipient.pub), 256 bits
//   K     = HKDF-SHA-256(Z, salt = e.pubRaw ‖ recipientPubRaw,
//                        info = "bento/form/seal/v1") -> AES-GCM-256
//   ct    = AES-GCM(K, iv = 12 random bytes, aad = docId "\n" rev, frame)
//
// Rules this module holds:
//
//   1. open() NEVER THROWS and never says why it failed. An envelope is data
//      from a stranger; every failure is the same null.
//   2. SIZES ARE CHECKED BEFORE ANYTHING IS DECODED OR DECRYPTED, so a huge
//      paste costs a length comparison, not memory.
//   3. THE LENGTH OF AN ANSWER IS NOT ITS CIPHERTEXT'S LENGTH. Padding to a
//      bucket means a short answer and a slightly longer one look the same.
//   4. ONE ENCODING PER VALUE. base64url is decoded strictly (alphabet only,
//      no padding, must re-encode to itself) and a frame must sit in exactly
//      the bucket seal() would have chosen, with zero padding.

// The envelope's SHAPE and its bounds are the format's (model.ts): a collector
// file holds envelopes, so parseDoc judges them with the same isEnvelope.
import {
  MAX_RESPONSE_BYTES, ENVELOPE_TYPE as TYPE, b64len, bucketFor, isEnvelope,
  ENV_MIN_BUCKET as MIN_BUCKET, ENV_PUB_BYTES as PUB_BYTES, ENV_IV_BYTES as IV_BYTES, ENV_TAG_BYTES as TAG_BYTES,
  ENV_MAX_FRAME as MAX_FRAME, ENV_MAX_CT_CHARS as MAX_CT_CHARS, ENV_MAX_FORM_ID as MAX_FORM_ID, ENV_MAX_REV as MAX_REV,
} from './model.ts'
import { CODE_PREFIX } from './contract.ts'
import type { Envelope, SealedPayload } from './contract.ts'

const INFO = 'bento/form/seal/v1'
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const

/** readEnvelopes: the most text it will look through, and the most it returns. */
const MAX_SCAN_CHARS = 64 * 1024 * 1024
const MAX_ENVELOPES = 10_000

const subtle = (): SubtleCrypto => globalThis.crypto.subtle
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)
// TypeScript's BufferSource wants an ArrayBuffer-backed view; ours always are.
const buf = (u: Uint8Array): BufferSource => u as unknown as BufferSource

// ───────────────────────────────────────────────────────────────── base64url

/** Exported for box.ts (the mailbox client), which must encode the same way. */
export function toB64u(bytes: Uint8Array): string {
  let s = ''
  // in slices: one argument per byte overflows the call stack on a large frame
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Strict: the alphabet only, no padding, and it must re-encode to itself (so
 *  two different strings can never mean the same bytes). null otherwise. */
export function fromB64u(s: string): Uint8Array | null {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null
  let bin: string
  try {
    bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
  } catch { return null }
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return toB64u(out) === s ? out : null
}

// ───────────────────────────────────────────────────────────────── keys

/** A new collection key pair. `pub` goes in every copy; `priv` stays in the
 *  owner file. */
export async function mintCollectKey(): Promise<{ pub: string; priv: string }> {
  const pair = await subtle().generateKey(CURVE, true, ['deriveBits'])
  const pub = new Uint8Array(await subtle().exportKey('raw', pair.publicKey))
  const priv = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey))
  return { pub: toB64u(pub), priv: toB64u(priv) }
}

const isPoint = (b: Uint8Array | null): b is Uint8Array => !!b && b.length === PUB_BYTES && b[0] === 4

const importPub = (raw: Uint8Array): Promise<CryptoKey> =>
  subtle().importKey('raw', buf(raw), CURVE, false, [])

async function deriveKey(priv: CryptoKey, pub: CryptoKey, ePub: Uint8Array, toPub: Uint8Array, use: KeyUsage): Promise<CryptoKey> {
  const z = await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  const hk = await subtle().importKey('raw', z, 'HKDF', false, ['deriveKey'])
  const salt = new Uint8Array(PUB_BYTES * 2)
  salt.set(ePub, 0)
  salt.set(toPub, PUB_BYTES)
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(utf8(INFO)) },
    hk, { name: 'AES-GCM', length: 256 }, false, [use],
  )
}

const aad = (docId: string, rev: string): Uint8Array => utf8(`${docId}\n${rev}`)

// ───────────────────────────────────────────────────────────────── seal

/**
 * Seal a response to a form's collection key. Throws when the payload is too
 * large or the form's key is unusable: the respondent must be told, because a
 * response that silently failed to seal is a response lost.
 */
export async function seal(payload: SealedPayload, to: { docId: string; pub: string }): Promise<Envelope> {
  if (typeof to.docId !== 'string' || !to.docId || to.docId.length > MAX_FORM_ID) throw new Error('seal: bad form id')
  if (typeof payload.rev !== 'string' || payload.rev.length > MAX_REV) throw new Error('seal: bad revision')
  const toPub = fromB64u(to.pub)
  if (!isPoint(toPub)) throw new Error('seal: bad collection key')
  const json = utf8(JSON.stringify(payload))
  if (json.length > MAX_RESPONSE_BYTES) throw new Error('seal: response too large')

  const frame = new Uint8Array(bucketFor(4 + json.length))
  new DataView(frame.buffer).setUint32(0, json.length)
  frame.set(json, 4)

  const e = await subtle().generateKey(CURVE, true, ['deriveBits'])
  const ePub = new Uint8Array(await subtle().exportKey('raw', e.publicKey))
  const key = await deriveKey(e.privateKey, await importPub(toPub), ePub, toPub, 'encrypt')
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ct = new Uint8Array(await subtle().encrypt(
    { name: 'AES-GCM', iv: buf(iv), additionalData: buf(aad(to.docId, payload.rev)) }, key, buf(frame),
  ))
  return { t: TYPE, v: 1, form: to.docId, rev: payload.rev, e: toB64u(ePub), iv: toB64u(iv), ct: toB64u(ct) }
}

// ───────────────────────────────────────────────────────────────── open

/** The recipient's raw public point, recovered from the private key (the
 *  salt binds it, and the owner file is trusted to hold only `priv`). */
async function privAndPub(privB64: string): Promise<{ priv: CryptoKey; pubRaw: Uint8Array } | null> {
  const der = fromB64u(privB64)
  if (!der || !der.length) return null
  const priv = await subtle().importKey('pkcs8', buf(der), CURVE, true, ['deriveBits'])
  const jwk = await subtle().exportKey('jwk', priv)
  const x = fromB64u(jwk.x ?? ''), y = fromB64u(jwk.y ?? '')
  if (!x || !y || x.length !== 32 || y.length !== 32) return null
  const pubRaw = new Uint8Array(PUB_BYTES)
  pubRaw[0] = 4
  pubRaw.set(x, 1)
  pubRaw.set(y, 33)
  return { priv, pubRaw }
}

/**
 * Open an envelope with the owner file's key. The parsed payload object, or
 * null for ANY failure: not an envelope, another form's, the wrong key,
 * altered, malformed inside, oversize (rule 1).
 */
export async function open(env: Envelope, key: { docId: string; priv: string }): Promise<unknown | null> {
  try {
    if (!isEnvelope(env) || !key || typeof key.docId !== 'string' || typeof key.priv !== 'string') return null
    if (env.form !== key.docId) return null
    const ePub = fromB64u(env.e), iv = fromB64u(env.iv), ct = fromB64u(env.ct)
    if (!isPoint(ePub) || !iv || iv.length !== IV_BYTES || !ct) return null
    const size = ct.length - TAG_BYTES
    if (size < MIN_BUCKET || size > MAX_FRAME || bucketFor(size) !== size) return null

    const mine = await privAndPub(key.priv)
    if (!mine) return null
    const k = await deriveKey(mine.priv, await importPub(ePub), ePub, mine.pubRaw, 'decrypt')
    const frame = new Uint8Array(await subtle().decrypt(
      { name: 'AES-GCM', iv: buf(iv), additionalData: buf(aad(env.form, env.rev)) }, k, buf(ct),
    ))

    const len = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0)
    // rule 4: the length must be one seal() could have written into this bucket
    if (len > MAX_RESPONSE_BYTES || bucketFor(4 + len) !== frame.length) return null
    for (let i = 4 + len; i < frame.length; i++) if (frame[i] !== 0) return null
    const text = new TextDecoder('utf-8', { fatal: true }).decode(frame.subarray(4, 4 + len))
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

// ───────────────────────────────────────────────────────────────── carrying

/** One line of text a person can paste into a message. */
export function encodeCode(env: Envelope): string {
  return CODE_PREFIX + toB64u(utf8(JSON.stringify(env)))
}

/** The text of a `.bento-response` file. */
export function encodeFile(env: Envelope): string {
  return JSON.stringify(env, null, 1)
}

/** The text of a `.bento-response` file holding many: a JSON array, one
 *  envelope per line (readEnvelopes reads it back). */
export function encodeFileMany(envs: Envelope[]): string {
  return `[\n${envs.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`
}

const B64U_CHAR = /[A-Za-z0-9_-]/

/** The envelope a code's characters (after the prefix) decode to, or null. */
function decodeCode(chars: string): Envelope | null {
  const bytes = fromB64u(chars)
  if (!bytes) return null
  try {
    const v: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return isEnvelope(v) ? v : null
  } catch { return null }
}

// A code inside a whole email (pasted with its headers, or forwarded, or
// quoted in a reply) may be broken across lines:
//   - quoted-printable soft line breaks, `=` CRLF, every 76 characters;
//   - a quote prefix (`> `, `>> `) at the start of each continued line;
//   - a format=flowed trailing space before the break, or a plain hard wrap.
// A soft break always continues the line. A plain break (quoted or not) MAY
// continue the code, or may instead start the next line of prose, so
// codeCandidates offers the longest reading first and then
// shorter ones; the first that decodes to an envelope wins. Bounded: at most
// MAX_CODE_TRIES decodes per code, every one shape-checked as before.
const SOFT_BREAK = /^=\r?\n[ \t]*(?:>[ \t]?)*/
const LINE_BREAK = /^[ \t]?\r?\n[ \t]*(?:>[ \t]?)*/
const MAX_CODE_TRIES = 6

function codeCandidates(text: string, start: number, stop: number, maxCode: number): string[] {
  // runs of code characters, and whether the break before each was a soft one
  const runs: { s: string; soft: boolean }[] = []
  let total = 0, i = start, soft = true
  for (;;) {
    let end = i
    while (end < stop && B64U_CHAR.test(text[end])) end++
    if (end === i && runs.length) break
    runs.push({ s: text.slice(i, end), soft })
    total += end - i
    if (total > maxCode || end >= stop) break
    // a break is only looked at within a short window: never a scan of the rest
    const ahead = text.slice(end, Math.min(stop, end + 32))
    const m = SOFT_BREAK.exec(ahead) ?? LINE_BREAK.exec(ahead)
    if (!m) break
    soft = m[0][0] === '='
    i = end + m[0].length
  }
  const join = (rs: typeof runs): string => rs.map((r) => r.s).join('')
  const out: string[] = []
  const add = (s: string): void => { if (s.length <= maxCode && !out.includes(s) && out.length < MAX_CODE_TRIES) out.push(s) }
  // longest first, then without the last few runs (prose glued on by a quote)
  for (let n = runs.length; n >= Math.max(1, runs.length - 3); n--) add(join(runs.slice(0, n)))
  // only the soft breaks, which always continue the line
  const softOnly: typeof runs = []
  for (const r of runs) { if (softOnly.length && !r.soft) break; softOnly.push(r) }
  add(join(softOnly))
  add(runs[0].s)
  return out
}

/**
 * Every envelope in a file's text or a pasted text: a file's JSON (one
 * envelope, an array of them, or `{ envelopes: [...] }`), or any text holding
 * one or more codes with anything between them. Shape-checked only (opening
 * is open()'s job); junk is skipped, never thrown on.
 */
export function readEnvelopes(text: string): Envelope[] {
  const out: Envelope[] = []
  if (typeof text !== 'string' || text.length > MAX_SCAN_CHARS) return out
  const take = (v: unknown): void => { if (out.length < MAX_ENVELOPES && isEnvelope(v)) out.push(v) }

  const first = text.trimStart()[0]
  if (first === '{' || first === '[') {
    try {
      const raw: unknown = JSON.parse(text)
      const list = Array.isArray(raw) ? raw
        : raw && typeof raw === 'object' && Array.isArray((raw as { envelopes?: unknown }).envelopes)
          ? (raw as { envelopes: unknown[] }).envelopes
          : [raw]
      for (const v of list) take(v)
    } catch { /* not JSON: it may still hold codes */ }
    if (out.length) return out
  }

  // Codes. A code ends at the first character outside the alphabet, or where
  // the next code begins (two codes pasted with nothing between them: the
  // prefix is itself made of alphabet characters up to its first colon).
  const maxCode = b64len(MAX_CT_CHARS + 4096)
  let at = text.indexOf(CODE_PREFIX)
  while (at !== -1 && out.length < MAX_ENVELOPES) {
    const start = at + CODE_PREFIX.length
    const next = text.indexOf(CODE_PREFIX, start)
    // twice the code's length: room for the line breaks an email adds (codeCandidates)
    const stop = Math.min(next === -1 ? text.length : next, start + 2 * maxCode + 2)
    for (const cand of codeCandidates(text, start, stop, maxCode)) {
      const env = decodeCode(cand)
      if (env) { take(env); break }
    }
    at = next
  }
  return out
}

/** A short hash of the collection key for a person to compare by eye, like
 *  "a1b2-c3d4-e5f6-0718". Empty when `pub` is not a key. */
export async function fingerprint(pub: string): Promise<string> {
  const raw = fromB64u(pub)
  if (!isPoint(raw)) return ''
  const h = new Uint8Array(await subtle().digest('SHA-256', buf(raw)))
  let hex = ''
  for (let i = 0; i < 8; i++) hex += h[i].toString(16).padStart(2, '0')
  return hex.match(/.{4}/g)!.join('-')
}
