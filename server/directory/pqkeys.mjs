#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The directory's POST-QUANTUM SEAL KEY (src/pqseal.js), minted OFFLINE by the
// MAINTAINER. Needs a Node with ML-DSA-65 in WebCrypto (Node 24.7 or later).
//
//   node server/directory/pqkeys.mjs keygen --out <offline path>/pq-key.json [--kid pq-1]
//       a fresh ML-DSA-65 key. Writes {kid, alg, seed} (mode 0600, never over
//       an existing file), checks that the seed signs and the public key
//       verifies, and prints the kid, the public key and the kernel's pin line.
//       It never prints the seed.
//   node server/directory/pqkeys.mjs pin --key <offline path>/pq-key.json
//       prints the kid, the public key and the pin line again, from the file
//   node server/directory/pqkeys.mjs secret --key <offline path>/pq-key.json | npx wrangler secret put DIR_PQ_KEY
//       writes the seed alone to stdout, for the directory's secret (a later
//       replacement; the first deploy takes the file itself: preflight.mjs)
//
// The seed is the whole private key: 32 bytes, base64url. Never the release
// key, never DIR_KEY_JWK, never kept online anywhere but the directory's
// secret.

import { access, readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { b64uDec, b64uEnc } from '../../kernel/src/statements.ts'
import { PQ_ALG, PQ_CONTEXT } from './src/pqseal.js'

const KID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/
const te = new TextEncoder()

/** The public key of a seed, and proof that the pair signs and verifies under the seal context. */
async function check(seed) {
  const raw = b64uDec(seed)
  if (!raw || raw.length !== 32) throw new Error('the seed is not 32 bytes of base64url')
  // extractable only to read the public half off the private JWK; the directory imports it non-extractable
  const priv = await crypto.subtle.importKey('raw-seed', raw, { name: PQ_ALG }, true, ['sign'])
  const pub = (await crypto.subtle.exportKey('jwk', priv)).pub
  const pubKey = await crypto.subtle.importKey('raw-public', b64uDec(pub), { name: PQ_ALG }, false, ['verify'])
  const msg = te.encode('pqkeys.check')
  const sig = await crypto.subtle.sign({ name: PQ_ALG, context: te.encode(PQ_CONTEXT) }, priv, msg)
  if (!(await crypto.subtle.verify({ name: PQ_ALG, context: te.encode(PQ_CONTEXT) }, pubKey, sig, msg))) throw new Error('the key does not verify its own signature')
  if (b64uDec(pub).length !== 1952) throw new Error('not an ML-DSA-65 public key')
  return pub
}

/** The lines a keygen or pin prints: never the seed. */
const pinLines = (kid, pub) => [
  `DIR_PQ_KID = "${kid}"   (server/directory/wrangler.toml)`,
  `public key (${PQ_ALG}, raw, base64url): ${pub}`,
  'kernel/src/directory-keys.ts, LATER: pinning it makes seals REQUIRED (README, "The post-quantum seals"):',
  `export const DIRECTORY_PQ_KEYS = ${JSON.stringify({ [kid]: { alg: PQ_ALG, pub } })}`,
]

async function readKey(path, io) {
  const k = JSON.parse(await io.readFile(path, 'utf8'))
  if (!k || k.alg !== PQ_ALG || typeof k.kid !== 'string' || !KID_RE.test(k.kid) || typeof k.seed !== 'string') throw new Error(`${path} is not a ${PQ_ALG} seal key file`)
  return k
}

export async function main(argv, io = {}) {
  io = { log: console.log, out: (s) => process.stdout.write(s), readFile, writeFile, exists: (p) => access(p).then(() => true, () => false), ...io }
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const cmd = argv[0]
  try {
    if (cmd === 'keygen') {
      const out = opt('--out'), kid = opt('--kid') ?? 'pq-1'
      if (!out) { io.log('keygen needs --out <path>'); return 2 }
      if (!KID_RE.test(kid)) { io.log(`--kid must match ${KID_RE}`); return 2 }
      if (await io.exists(out)) { io.log(`${out} exists: refusing to write over a key`); return 2 }
      const kp = await crypto.subtle.generateKey({ name: PQ_ALG }, true, ['sign', 'verify'])
      const seed = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw-seed', kp.privateKey)))
      const pub = await check(seed)
      if (pub !== b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw-public', kp.publicKey)))) throw new Error('the seed does not give the key it was exported from')
      await io.writeFile(out, JSON.stringify({ kid, alg: PQ_ALG, seed }) + '\n', { mode: 0o600, flag: 'wx' })
      io.log(`wrote ${out} (mode 0600): keep it offline`)
      for (const l of pinLines(kid, pub)) io.log(l)
      return 0
    }
    if (cmd === 'pin' || cmd === 'secret') {
      const path = opt('--key')
      if (!path) { io.log(`${cmd} needs --key <path>`); return 2 }
      const k = await readKey(path, io)
      const pub = await check(k.seed)
      if (cmd === 'secret') { io.out(k.seed); return 0 }
      for (const l of pinLines(k.kid, pub)) io.log(l)
      return 0
    }
    io.log('usage: pqkeys.mjs keygen --out <path> [--kid pq-1] | pin --key <path> | secret --key <path>')
    return 2
  } catch (e) {
    io.log(`pqkeys: ${e.message}`)
    return 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main(process.argv.slice(2)))
