// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The directory's POST-QUANTUM SEALS: a second signature, ML-DSA-65, beside
// its P-256 countersigns, so that a peer can require both (hybrid: a proof is
// good only when the P-256 half AND the seal verify). Two seals go with every
// browser check-in, the only answer that hands an agent what it puts in its
// identity proof (kernel identity.ts IdentityProof, its `pq` list):
//
//   chain seal   pqc.v1.<n>.<chainHash>.<kid>
//                chainHash = b64u(SHA-256(SHA-256(rip_0) ‖ … ‖ SHA-256(rip_{n-1})))
//                over EVERY link the account's chain holds, from seq 0. Each
//                rip. commits to its ros. by hash, and each ros. to the one
//                before it, so one seal binds the whole chain; each rip. is
//                hashed alone first, so no split of the texts is ambiguous.
//   device seal  pqw.v1.<b64u(SHA-256(watt))>.<kid>
//                over the watt. this same check-in countersigned, which
//                commits to the certificate by hash.
//
// Each is signed with ML-DSA-65 (pure, not pre-hashed) under the context
// string PQ_CONTEXT, and handed out as {alg, kid, text, sig} (sig base64url).
//
// Sealing at check-in, not at link(), is what re-attests: every live browser
// renews its watt. at least every 24 hours, so within 24 hours of the switch
// going on, every live chain and every live certificate carries seals made by
// the directory as it stands then. A chain linked before the switch is sealed
// at its next check-in. Nothing is stored: a seal is made from what the
// object already holds (every link in the chain was logged before its
// countersign, roster.js link()).
//
// THE SWITCH (PQ_SEALS, a [vars] value, default "off"): seals are made and
// sent only while it is exactly "on". An identity proof carrying `pq` is
// refused outright by any agent built before the kernel reserved the field,
// so the switch stays off until every host that resolves proofs runs that
// kernel. While it is on, a key that is missing or does not import fails the
// check-in CLOSED (nothing renewed), exactly as a missing DIR_KEY_JWK does.
//
// THE KEY: DIR_PQ_KEY, a secret, the 32-byte ML-DSA-65 seed (base64url),
// minted OFFLINE by the maintainer; DIR_PQ_KID names it. It needs the
// Workers compatibility flag webcrypto_modern_algorithms (wrangler.toml).
// The key is imported non-extractable. Never the release key, never
// DIR_KEY_JWK.

import { b64uDec, b64uEnc, sha256b64u } from '../../../kernel/src/statements.ts'

export const PQ_ALG = 'ML-DSA-65'
/** The ML-DSA context string every seal is signed under. */
export const PQ_CONTEXT = 'bento/id pq seal v1'
/** The kid shape the kernel's parser accepts (identityport.ts). */
const KID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/
const te = new TextEncoder()

/** Is the switch on? Only the exact string "on" turns it on. */
export const sealsOn = (env) => !!env && env.PQ_SEALS === 'on'

/** The chain seal's text over the rip. texts of a chain from seq 0. */
export async function chainSealText(rips, kid) {
  if (!Array.isArray(rips) || rips.length === 0 || !rips.every((r) => typeof r === 'string')) throw new Error('a chain seal needs the chain\'s rip. texts')
  const parts = new Uint8Array(32 * rips.length)
  for (let i = 0; i < rips.length; i++) parts.set(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(rips[i]))), 32 * i)
  const h = b64uEnc(new Uint8Array(await crypto.subtle.digest('SHA-256', parts)))
  return `pqc.v1.${rips.length}.${h}.${kid}`
}

/** The device seal's text over a watt. text. */
export async function deviceSealText(watt, kid) {
  if (typeof watt !== 'string' || !watt) throw new Error('a device seal needs a watt. text')
  return `pqw.v1.${await sha256b64u(watt)}.${kid}`
}

let signer = null
/** The seal key, imported once per value; throws when the switch is on and it is not configured. */
async function sealKey(env) {
  const seed = env.DIR_PQ_KEY, kid = env.DIR_PQ_KID
  if (typeof seed !== 'string' || typeof kid !== 'string' || !KID_RE.test(kid)) throw new Error('DIR_PQ_KEY and DIR_PQ_KID are not configured')
  if (!signer || signer.seed !== seed) {
    const raw = b64uDec(seed)
    if (!raw || raw.length !== 32) throw new Error('DIR_PQ_KEY is not a 32-byte ML-DSA-65 seed (base64url)')
    signer = { seed, key: await crypto.subtle.importKey('raw-seed', raw, { name: PQ_ALG }, false, ['sign']) }
  }
  return { key: signer.key, kid }
}

async function seal(key, kid, text) {
  const sig = new Uint8Array(await crypto.subtle.sign({ name: PQ_ALG, context: te.encode(PQ_CONTEXT) }, key, te.encode(text)))
  return { alg: PQ_ALG, kid, text, sig: b64uEnc(sig) }
}

/**
 * The seals for one check-in: [chain seal, device seal], or null while the
 * switch is off. `rips` is every link's rip. text from seq 0; `watt` the
 * countersign this check-in made. Throws (fail closed) when the switch is on
 * and the key is missing or does not import.
 */
export async function checkinSeals(env, rips, watt) {
  if (!sealsOn(env)) return null
  const { key, kid } = await sealKey(env)
  return [await seal(key, kid, await chainSealText(rips, kid)), await seal(key, kid, await deviceSealText(watt, kid))]
}
