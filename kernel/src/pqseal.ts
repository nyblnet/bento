// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The directory's POST-QUANTUM SEALS, checked by a peer: the second half of a
// hybrid countersign. The directory signs every roster link and every watt.
// with P-256 (roster.ts, devices.ts) and, beside them, hands each browser two
// ML-DSA-65 seals at its check-in (server/directory/src/pqseal.js), which the
// agent carries in its identity proof's `pq` (identity.ts IdentityProof):
//
//   chain seal   pqc.v1.<n>.<chainHash>.<kid>
//                chainHash = b64u(SHA-256(SHA-256(rip_0) ‖ … ‖ SHA-256(rip_{n-1})))
//                over the proof's WHOLE chain, every link from seq 0
//   device seal  pqw.v1.<b64u(SHA-256(watt))>.<kid>
//                over the proof's watt.
//
// Each is ML-DSA-65 (pure), with the context string PQ_SEAL_CONTEXT.
//
// THE RULE (checkPqSeals): when the agent pins at least one post-quantum key
// whose algorithm this code verifies (PQ_KNOWN_ALGS), a proof passes only if,
// under ONE such pinned kid, both seals are there, name that kid and algorithm,
// are over exactly this proof's chain and watt., and verify. Both halves of
// the hybrid are then required: the P-256 checks run as before, and this is an
// AND beside them. A pin whose algorithm this code does not know is never
// trusted and requires nothing; a seal under an algorithm or kid that is not
// pinned is ignored. With no known pin, seals are not read at all.
//
// THE VERIFIER: native WebCrypto when the runtime says it verifies ML-DSA-65
// (SubtleCrypto.supports), else the one the host injects (a pure-JS ML-DSA,
// bundled by the host; the kernel carries none). With neither, a required
// seal cannot be checked and the proof FAILS: never a fallback to P-256 alone.

import { b64uDec, b64uEnc, sha256b64u } from './statements.ts'

/** The ML-DSA context string every seal is signed under (both ends). */
export const PQ_SEAL_CONTEXT = 'bento/id pq seal v1'
export const ML_DSA_65 = 'ML-DSA-65'
/** The algorithms this code verifies, with their exact public key and signature lengths in bytes. */
export const PQ_KNOWN_ALGS: Readonly<Record<string, { pub: number; sig: number }>> = Object.freeze({ [ML_DSA_65]: Object.freeze({ pub: 1952, sig: 3309 }) })

const te = new TextEncoder()

/** The chain seal's text over the rip. texts of a chain from seq 0. */
export async function chainSealText(rips: readonly string[], kid: string): Promise<string> {
  if (rips.length === 0) throw new Error('a chain seal needs the chain')
  const parts = new Uint8Array(32 * rips.length)
  for (let i = 0; i < rips.length; i++) parts.set(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(rips[i]))), 32 * i)
  return `pqc.v1.${rips.length}.${b64uEnc(new Uint8Array(await crypto.subtle.digest('SHA-256', parts)))}.${kid}`
}

/** The device seal's text over a watt. text. */
export async function deviceSealText(watt: string, kid: string): Promise<string> {
  return `pqw.v1.${await sha256b64u(watt)}.${kid}`
}

/**
 * A post-quantum signature check the host supplies (a pure-JS ML-DSA where
 * the runtime has none): true only when `sig` verifies over `msg` under `pub`
 * with `context`, for algorithm `alg`. Anything else (false, a throw) fails.
 */
export type PqVerify = (alg: string, pub: Uint8Array, msg: Uint8Array, sig: Uint8Array, context: Uint8Array) => boolean | Promise<boolean>

/** Does this runtime's WebCrypto verify `alg` with a context? Asked through SubtleCrypto.supports; no answer is no. */
export function nativeVerifies(alg: string): boolean {
  try {
    const S = (globalThis as { SubtleCrypto?: { supports?: (op: string, a: unknown, b?: unknown) => boolean } }).SubtleCrypto
    return typeof S?.supports === 'function' &&
      S.supports('importKey', { name: alg }, 'raw-public') === true &&
      S.supports('verify', { name: alg, context: te.encode(PQ_SEAL_CONTEXT) }) === true
  } catch {
    return false
  }
}

/** The runtime's own WebCrypto, used when nativeVerifies says it can. */
export const nativeVerify: PqVerify = async (alg, pub, msg, sig, context) => {
  const key = await crypto.subtle.importKey('raw-public' as never, pub as BufferSource, { name: alg } as never, false, ['verify'])
  return await crypto.subtle.verify({ name: alg, context } as never, key, sig as BufferSource, msg as BufferSource)
}

export interface PqSealCheck {
  /** the pinned post-quantum keys, already parsed (identityport.ts parsePqPins) */
  pins: Readonly<Record<string, { alg: string; pub: string }>>
  /** the host's verifier, used when the runtime's WebCrypto has none for the algorithm */
  verify?: PqVerify
  /** whether the runtime verifies natively (default: nativeVerifies); a seam for rigs */
  native?: (alg: string) => boolean
}

/** The pins this code can verify, by kid: the ones that make seals required. */
export function knownPins(pins: PqSealCheck['pins']): [string, { alg: string; pub: string }][] {
  return Object.entries(pins).filter(([, p]) => Object.hasOwn(PQ_KNOWN_ALGS, p.alg))
}

async function sigOk(c: PqSealCheck, alg: string, pubB64: string, text: string, sigB64: string): Promise<boolean> {
  const len = PQ_KNOWN_ALGS[alg]
  const pub = b64uDec(pubB64), sig = b64uDec(sigB64)
  if (!len || !pub || !sig || pub.length !== len.pub || sig.length !== len.sig) return false
  const v = (c.native ?? nativeVerifies)(alg) ? nativeVerify : c.verify
  if (!v) return false
  try {
    return (await v(alg, pub, te.encode(text), sig, te.encode(PQ_SEAL_CONTEXT))) === true
  } catch {
    return false
  }
}

/**
 * Do the proof's seals satisfy the pins? `seals` is the proof's `pq` as
 * parseProof accepted it (or undefined), `rips` its chain's rip. texts from
 * seq 0, `watt` its device's watt. text. True when no pin is one this code
 * verifies (nothing is required); otherwise true only when, under one known
 * pinned kid, a chain seal and a device seal both match and verify.
 */
export async function checkPqSeals(c: PqSealCheck, seals: readonly { alg: string; kid: string; text: string; sig: string }[] | undefined, rips: readonly string[], watt: string): Promise<boolean> {
  const known = knownPins(c.pins)
  if (known.length === 0) return true
  if (!seals || rips.length === 0) return false
  for (const [kid, pin] of known) {
    const mine = seals.filter((s) => s.kid === kid && s.alg === pin.alg)
    const chainText = await chainSealText(rips, kid), wattText = await deviceSealText(watt, kid)
    const cs = mine.find((s) => s.text === chainText), ws = mine.find((s) => s.text === wattText)
    if (!cs || !ws) continue
    if (await sigOk(c, pin.alg, pin.pub, cs.text, cs.sig) && await sigOk(c, pin.alg, pin.pub, ws.text, ws.sig)) return true
  }
  return false
}
