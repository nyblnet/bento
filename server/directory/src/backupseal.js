// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// ONE BACKUP OBJECT, as bytes (backup.js says what goes in, backupstore.js
// sends it). Only the holder of the offline key can open it; anybody with the
// signing key's public half can see that it is whole and whose it is.
//
//   <header, one line of JSON>\n<ciphertext><64-byte signature>
//
//   header     {"v":1,"name","n","at","kid","x","k"}: the object's name in the
//              bucket, its number (each write of one name takes a higher one:
//              the highest signed number is the newest, never the last to
//              arrive), when it was made, which key it is for, and the two
//              halves of the key agreement
//   ciphertext AES-256-GCM under HKDF-SHA-256(X25519 secret || ML-KEM-768
//              secret), bound to the header, which is associated data too: hybrid, so either
//              algorithm alone keeps it closed. A fresh key per object, so
//              the nonce is fixed.
//   plaintext  4-byte length, JSON, zeros up to the next size step: a bucket
//              listing shows steps (8 KB, 16 KB, ...), not sizes
//   signature  Ed25519 over a domain line and SHA-256 of everything before it.
//              Half an object, or one that somebody changed, does not verify.
//
// NAMES are HMAC-SHA-256 under a key of their own (BACKUP_NAME_KEY): they say
// nothing of an address, not even to someone who knows it. It is not the
// signing key's: that one may have to be changed one day, and with new names
// every old object would stay the current one under its old name, for good.

import { b64uDec, b64uEnc } from '../../../kernel/src/statements.ts'

const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true })
const SIG_DOMAIN = 'bento-backup/1/sig\n'
const KEM = { name: 'ML-KEM-768' }
const X_LEN = 32, KEM_PUB = 1184, KEM_CT = 1088, KEM_SEED = 64, SIG = 64
const STEP = 8192, HEADER_MAX = 4096
/** The largest object there is; a larger state is an error, never a cut one. */
export const BACKUP_MAX_BYTES = 64 * 1024 * 1024
export const NAME_RE = /^[A-Za-z0-9_-]{43}$/

export function cat(...parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
async function hkdf(ikm, info, usage) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info }, k, { name: 'AES-GCM', length: 256 }, false, [usage])
}

/** BACKUP_KEY, the public half: base64url of X25519 (32 bytes) || ML-KEM-768 (1184 bytes). Throws when it is not that. */
export async function backupKey(text) {
  const raw = typeof text === 'string' ? b64uDec(text) : null
  if (!raw || raw.length !== X_LEN + KEM_PUB) throw new Error('BACKUP_KEY is not a backup key')
  return {
    kid: b64uEnc((await sha256(raw)).subarray(0, 9)),
    x: await crypto.subtle.importKey('raw', raw.subarray(0, X_LEN), { name: 'X25519' }, false, []),
    k: await crypto.subtle.importKey('raw-public', raw.subarray(X_LEN), KEM, false, ['encapsulateBits']),
  }
}

/** BACKUP_SIGN_KEY (an Ed25519 private JWK) and BACKUP_NAME_KEY (32 bytes, base64url): { sign, pub (b64u), name(kind, id) }. Throws when they are not that. */
export async function signingKeys(text, nameText) {
  let j = null
  try { j = JSON.parse(text) } catch { /* below */ }
  const seed = j && j.kty === 'OKP' && j.crv === 'Ed25519' && typeof j.d === 'string' && typeof j.x === 'string' ? b64uDec(j.d) : null
  if (!seed || seed.length !== 32) throw new Error('BACKUP_SIGN_KEY is not an Ed25519 private JWK')
  const key = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', d: j.d, x: j.x }, { name: 'Ed25519' }, false, ['sign'])
  const names = typeof nameText === 'string' ? b64uDec(nameText) : null
  if (!names || names.length !== 32) throw new Error('BACKUP_NAME_KEY is not 32 bytes of base64url')
  const mac = await crypto.subtle.importKey('raw', names, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return {
    pub: j.x,
    sign: async (bytes) => new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, bytes)),
    name: async (kind, id) => b64uEnc(new Uint8Array(await crypto.subtle.sign('HMAC', mac, te.encode(`${kind}\n${id}`)))),
  }
}

function padded(json) {
  const body = te.encode(json)
  let size = STEP
  while (size < body.length + 4) size *= 2
  if (size > BACKUP_MAX_BYTES) throw new Error('a backup object over the size limit')
  const out = new Uint8Array(size)
  new DataView(out.buffer).setUint32(0, body.length)
  out.set(body, 4)
  return out
}

/** Seal `value` (JSON) as the object `name`, number `n`, made at `at`. */
export async function sealObject(key, signer, { name, n, at }, value) {
  if (!NAME_RE.test(name) || !Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(at)) throw new Error('a backup object without its name, number and time')
  const eph = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])
  const sx = new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: key.x }, eph.privateKey, 256))
  const { sharedKey, ciphertext } = await crypto.subtle.encapsulateBits(KEM, key.k)
  const header = te.encode(JSON.stringify({ v: 1, name, n, at, kid: key.kid,
    x: b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))), k: b64uEnc(new Uint8Array(ciphertext)) }) + '\n')
  const aes = await hkdf(cat(sx, new Uint8Array(sharedKey)), cat(te.encode('bento-backup/1/key\n'), await sha256(header)), 'encrypt')
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12), additionalData: header }, aes, padded(JSON.stringify(value))))
  const body = cat(header, ct)
  return cat(body, await signer.sign(cat(te.encode(SIG_DOMAIN), await sha256(body))))
}

/**
 * The header of an object that is whole and signed by one of `signPubs` (b64u,
 * one or a list) under this `name`, with `by`, the one; throws and says what
 * is wrong otherwise. Needs no private key.
 */
export async function readHeader(bytes, signPubs, name) {
  const nl = bytes.subarray(0, HEADER_MAX).indexOf(10)
  if (nl < 0 || bytes.length < nl + 1 + 16 + SIG) throw new Error('not a whole backup object')
  const body = bytes.subarray(0, bytes.length - SIG)
  const said = cat(te.encode(SIG_DOMAIN), await sha256(body))
  let by = null
  for (const p of [].concat(signPubs)) {
    const pub = await crypto.subtle.importKey('raw', b64uDec(p), { name: 'Ed25519' }, false, ['verify'])
    if (await crypto.subtle.verify({ name: 'Ed25519' }, pub, bytes.subarray(bytes.length - SIG), said)) { by = p; break }
  }
  if (by === null) throw new Error('not whole, or not signed by this directory')
  const h = JSON.parse(td.decode(bytes.subarray(0, nl)))
  if (h.v !== 1 || !NAME_RE.test(h.name) || !Number.isSafeInteger(h.n) || h.n < 1 || !Number.isSafeInteger(h.at)) throw new Error('an unknown header')
  if (h.name !== name) throw new Error('stored under another name')
  return { ...h, by, length: nl + 1 }
}

/**
 * An object anybody with the reading key may read, signed as the others are:
 * the list of what there is. Its header says "open".
 */
export async function signOpen(signer, { name, n, at }, value) {
  if (!NAME_RE.test(name) || !Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(at)) throw new Error('a backup object without its name, number and time')
  const body = te.encode(`${JSON.stringify({ v: 1, name, n, at, open: true })}\n${JSON.stringify(value).padEnd(16)}`)
  return cat(body, await signer.sign(cat(te.encode(SIG_DOMAIN), await sha256(body))))
}
/** The content of an open object whose header `h` readHeader gave. */
export const readOpen = (bytes, h) => JSON.parse(td.decode(bytes.subarray(h.length, bytes.length - SIG)))

/** The offline private key from its file's fields { x: PKCS#8, k: 64-byte seed } (both b64u). */
export async function openingKey({ x, k }) {
  const seed = typeof k === 'string' ? b64uDec(k) : null
  if (!seed || seed.length !== KEM_SEED || typeof x !== 'string') throw new Error('not an offline backup key')
  return {
    x: await crypto.subtle.importKey('pkcs8', b64uDec(x), { name: 'X25519' }, false, ['deriveBits']),
    k: await crypto.subtle.importKey('raw-seed', seed, KEM, false, ['decapsulateBits']),
  }
}

/** Open an object: { name, n, at, value }. Verifies it first (readHeader). */
export async function openObject(bytes, signPubs, name, priv) {
  const h = await readHeader(bytes, signPubs, name)
  if (h.open) return { name: h.name, n: h.n, at: h.at, value: readOpen(bytes, h) }
  const header = bytes.subarray(0, h.length)
  const ct = b64uDec(h.k), x = b64uDec(h.x)
  if (!ct || ct.length !== KEM_CT || !x || x.length !== X_LEN) throw new Error('an unknown header')
  const sx = new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: await crypto.subtle.importKey('raw', x, { name: 'X25519' }, false, []) }, priv.x, 256))
  const sk = new Uint8Array(await crypto.subtle.decapsulateBits(KEM, priv.k, ct))
  const aes = await hkdf(cat(sx, sk), cat(te.encode('bento-backup/1/key\n'), await sha256(header)), 'decrypt')
  let plain
  try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12), additionalData: header }, aes, bytes.subarray(h.length, bytes.length - SIG))) } catch { throw new Error('this key does not open it') }
  const len = new DataView(plain.buffer).getUint32(0)
  if (len > plain.length - 4) throw new Error('an unknown content')
  return { name: h.name, n: h.n, at: h.at, value: JSON.parse(td.decode(plain.subarray(4, 4 + len))) }
}
