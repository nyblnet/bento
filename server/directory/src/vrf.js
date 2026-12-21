// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// ECVRF-P256-SHA256-TAI (RFC 9381, suite 0x01): the roster log's account index.
//
// The transparency log names an account by idx = beta = VRF(directory key,
// "bento-rlog/1/addr\n" || address || "\n" || generation), the generation being
// the hash of the account's first chain link (accountAlpha), never by a plain
// hash of the address: a
// hash of an address is a dictionary lookup away from the address, a VRF
// output is not without the directory's secret, and the proof pi still lets
// anyone holding the address check that idx belongs to it. The proof format is
// RFC 9381's, unmodified (peers will verify it), and the vectors in
// fixtures/ecvrf-p256-tai.json are copied from the RFC's Appendix B.1.
//
// Pure BigInt, no dependency (the directory has none). Only SHA-256 and
// HMAC-SHA-256 come from WebCrypto. Not constant time: the directory proves
// over addresses it already holds, and a timing side channel on an index the
// log publishes anyway reveals nothing the log does not; the secret scalar is
// used in exactly one multiplication per proof (Gamma = x*H) and one in s.

// ---- P-256 (SP 800-186 3.2.1.3) ----
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn
const A = P - 3n
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn
const Q = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
const GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n
const GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n

const SUITE = 0x01
const C_LEN = 16, Q_LEN = 32, PT_LEN = 33
/** The proof's length in bytes (ptLen + cLen + qLen). */
export const PI_LEN = PT_LEN + C_LEN + Q_LEN
/** The domain prefix the roster log puts before an address (id-roster-log section 4). */
export const ADDR_PREFIX = 'bento-rlog/1/addr\n'

const mod = (a, m = P) => { const r = a % m; return r < 0n ? r + m : r }
function powmod(b, e, m) {
  let r = 1n; b = mod(b, m)
  while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n }
  return r
}
const inv = (a, m = P) => powmod(a, m - 2n, m)

// Points: null is the identity; otherwise {x, y} affine. Arithmetic in
// Jacobian coordinates [X, Y, Z] (Z = 0n is the identity).
const toJ = (p) => (p ? [p.x, p.y, 1n] : [0n, 1n, 0n])
function fromJ([X, Y, Z]) {
  if (Z === 0n) return null
  const zi = inv(Z), zi2 = (zi * zi) % P
  return { x: (X * zi2) % P, y: (((Y * zi2) % P) * zi) % P }
}
function jdouble([X, Y, Z]) {
  if (Z === 0n || Y === 0n) return [0n, 1n, 0n]
  const YY = (Y * Y) % P, S = (4n * X * YY) % P
  const ZZ = (Z * Z) % P
  const M = mod(3n * (X - ZZ) * (X + ZZ)) // a = -3
  const X3 = mod(M * M - 2n * S)
  const Y3 = mod(M * (S - X3) - 8n * YY * YY)
  const Z3 = (2n * Y * Z) % P
  return [X3, Y3, Z3]
}
function jadd(p1, p2) {
  const [X1, Y1, Z1] = p1, [X2, Y2, Z2] = p2
  if (Z1 === 0n) return p2
  if (Z2 === 0n) return p1
  const Z1Z1 = (Z1 * Z1) % P, Z2Z2 = (Z2 * Z2) % P
  const U1 = (X1 * Z2Z2) % P, U2 = (X2 * Z1Z1) % P
  const S1 = (((Y1 * Z2) % P) * Z2Z2) % P, S2 = (((Y2 * Z1) % P) * Z1Z1) % P
  if (U1 === U2) return S1 === S2 ? jdouble(p1) : [0n, 1n, 0n]
  const H = mod(U2 - U1), R = mod(S2 - S1)
  const HH = (H * H) % P, HHH = (H * HH) % P, V = (U1 * HH) % P
  const X3 = mod(R * R - HHH - 2n * V)
  const Y3 = mod(R * (V - X3) - S1 * HHH)
  const Z3 = (((Z1 * Z2) % P) * H) % P
  return [X3, Y3, Z3]
}
function mul(k, p) {
  k = mod(k, Q)
  let r = [0n, 1n, 0n], a = toJ(p)
  while (k > 0n) { if (k & 1n) r = jadd(r, a); a = jdouble(a); k >>= 1n }
  return fromJ(r)
}
const add = (p1, p2) => fromJ(jadd(toJ(p1), toJ(p2)))
const neg = (p) => (p ? { x: p.x, y: mod(-p.y) } : null)
const G = { x: GX, y: GY }

// ---- encodings ----
function i2os(n, len) {
  const out = new Uint8Array(len)
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(n & 0xffn); n >>= 8n }
  if (n !== 0n) throw new Error('vrf: integer too large')
  return out
}
function os2i(b) { let n = 0n; for (const x of b) n = (n << 8n) | BigInt(x); return n }
function cat(...parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
/** SEC1 2.3.3, compressed (ptLen 33). The identity never reaches here. */
function pointToString(p) { return cat([p.y & 1n ? 0x03 : 0x02], i2os(p.x, 32)) }
/** SEC1 2.3.4 for a compressed 33-byte string; null ("INVALID") when it is not a curve point. */
function stringToPoint(s) {
  if (!(s instanceof Uint8Array) || s.length !== PT_LEN || (s[0] !== 0x02 && s[0] !== 0x03)) return null
  const x = os2i(s.subarray(1))
  if (x >= P) return null
  const rhs = mod(x * x * x + A * x + B)
  const y = powmod(rhs, (P + 1n) / 4n, P) // P = 3 mod 4
  if ((y * y) % P !== rhs) return null
  const odd = (y & 1n) === 1n
  return { x, y: odd === (s[0] === 0x03) ? y : mod(-y) }
}

const subtle = () => globalThis.crypto.subtle
async function sha256(b) { return new Uint8Array(await subtle().digest('SHA-256', b)) }
async function hmac(key, data) {
  const k = await subtle().importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await subtle().sign('HMAC', k, data))
}

// ---- RFC 9381 section 5.4 ----
/** 5.4.1.1 try-and-increment, salt = PK_string, interpret = string_to_point(0x02 || hash). */
async function encodeToCurve(pkString, alpha) {
  for (let ctr = 0; ctr < 256; ctr++) {
    const h = await sha256(cat([SUITE, 0x01], pkString, alpha, [ctr], [0x00]))
    const H = stringToPoint(cat([0x02], h))
    if (H) return H // cofactor 1, and a decoded point is never the identity
  }
  throw new Error('vrf: encode_to_curve exhausted') // probability about 2^-256
}
/** 5.4.2.1: RFC 6979 section 3.2 with m = h_string, Hash = SHA-256, the h.3 check omitted (qlen = hlen = 256). */
async function nonce(x, hString) {
  const h1 = await sha256(hString)
  const bx = i2os(x, 32), bh = i2os(mod(os2i(h1), Q), 32)
  let V = new Uint8Array(32).fill(1), K = new Uint8Array(32)
  K = await hmac(K, cat(V, [0x00], bx, bh)); V = await hmac(K, V)
  K = await hmac(K, cat(V, [0x01], bx, bh)); V = await hmac(K, V)
  for (;;) {
    V = await hmac(K, V)
    const k = os2i(V)
    if (k >= 1n && k < Q) return k
    K = await hmac(K, cat(V, [0x00])); V = await hmac(K, V)
  }
}
/** 5.4.3 */
async function challenge(...pts) {
  const c = await sha256(cat([SUITE, 0x02], ...pts.map(pointToString), [0x00]))
  return os2i(c.subarray(0, C_LEN))
}
/** 5.4.4; null for INVALID. */
function decodeProof(pi) {
  if (!(pi instanceof Uint8Array) || pi.length !== PI_LEN) return null
  const Gamma = stringToPoint(pi.subarray(0, PT_LEN))
  if (!Gamma) return null
  const c = os2i(pi.subarray(PT_LEN, PT_LEN + C_LEN)), s = os2i(pi.subarray(PT_LEN + C_LEN))
  if (s >= Q) return null
  return { Gamma, c, s }
}
async function gammaToHash(Gamma) { return sha256(cat([SUITE, 0x03], pointToString(Gamma), [0x00])) }

// ---- public API ----
function scalarOf(sk) {
  const x = sk instanceof Uint8Array ? os2i(sk) : null
  if (!sk || sk.length !== 32 || x === null || x < 1n || x >= Q) throw new Error('vrf: secret key must be 32 bytes in [1, q-1]')
  return x
}
/** PK_string (33 bytes, compressed) for a 32-byte secret scalar. */
export function publicKey(sk) { return pointToString(mul(scalarOf(sk), G)) }

/** RFC 9381 5.1 ECVRF_prove: pi (81 bytes). */
export async function prove(sk, alpha) {
  const x = scalarOf(sk)
  const Y = mul(x, G), pk = pointToString(Y)
  const H = await encodeToCurve(pk, alpha)
  const Gamma = mul(x, H)
  const k = await nonce(x, pointToString(H))
  const c = await challenge(Y, H, Gamma, mul(k, G), mul(k, H))
  const s = mod(k + c * x, Q)
  return cat(pointToString(Gamma), i2os(c, C_LEN), i2os(s, Q_LEN))
}
/** RFC 9381 5.2 ECVRF_proof_to_hash: beta (32 bytes), or null for INVALID. Run it only on a proof you made or verified. */
export async function proofToHash(pi) {
  const D = decodeProof(pi)
  return D ? gammaToHash(D.Gamma) : null
}

/**
 * RFC 9381 5.3 ECVRF_verify with validate_key = TRUE (P-256's cofactor is 1,
 * so 5.4.5 is: Y is a curve point, never the identity, which string_to_point
 * already guarantees for a 33-byte compressed key). Returns beta, or null.
 */
export async function verify(pk, alpha, pi) {
  const Y = stringToPoint(pk)
  if (!Y) return null
  const D = decodeProof(pi)
  if (!D) return null
  const H = await encodeToCurve(pk, alpha)
  const U = add(mul(D.s, G), neg(mul(D.c, Y)))
  const V = add(mul(D.s, H), neg(mul(D.c, D.Gamma)))
  if (!U || !V) return null // an identity cannot be encoded; such a proof is not valid
  const c2 = await challenge(Y, H, D.Gamma, U, V)
  return c2 === D.c ? gammaToHash(D.Gamma) : null
}

/** The alpha the roster log proves over for an address already in normal form (address.js). */
export function addressAlpha(normalized) {
  if (typeof normalized !== 'string' || !normalized) throw new Error('vrf: address required')
  return new TextEncoder().encode(ADDR_PREFIX + normalized)
}

const GEN = /^[A-Za-z0-9_-]{43}$/
/**
 * The alpha for one ACCOUNT: its address, a newline and its generation, the
 * base64url SHA-256 of the account's first chain link (its setup ros.).
 * Deleting an account deletes its chain, and a new account set up later at the
 * same address starts a new one, so it gets a new index: the deleted account's
 * leaves never link to it (#1046 review). A peer holding the chain has the
 * generation, so the proof pi still verifies from public data.
 */
export function accountAlpha(normalized, gen) {
  if (typeof gen !== 'string' || !GEN.test(gen)) throw new Error('vrf: account generation required')
  return new TextEncoder().encode(ADDR_PREFIX + normalized + '\n' + gen)
}

/** The log's account index for an account: {idx (32 bytes), pi (81 bytes)}; `gen` as accountAlpha. */
export async function accountIndex(sk, normalized, gen) {
  addressAlpha(normalized) // the address checks
  const pi = await prove(sk, accountAlpha(normalized, gen))
  return { idx: await proofToHash(pi), pi }
}

/** For rigs only: the intermediate values RFC 9381's vectors list (H, k, U, V). */
export async function _internals(sk, alpha) {
  const x = scalarOf(sk), pk = pointToString(mul(x, G))
  const H = await encodeToCurve(pk, alpha), k = await nonce(x, pointToString(H))
  return { h: pointToString(H), k: i2os(k, 32), u: pointToString(mul(k, G)), v: pointToString(mul(k, H)) }
}
