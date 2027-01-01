#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The roster transparency log's two keys (src/rosterlog.js, src/vrf.js). The
// MAINTAINER mints them, offline, never from the release key and never from
// DIR_KEY_JWK:
//
//   node server/directory/logkeys.mjs keygen --out <path> [--name id.bento.page/roster-log/v1]
//
// writes {"LOG_KEY_JWK": <Ed25519 private JWK>, "VRF_KEY": <32-byte P-256
// scalar, base64url>} to <path> (refusing an existing file, mode 0600) and
// prints only the PUBLIC halves: the log's signed-note verifier key (vkey) and
// the VRF public key. preflight.mjs `secrets` puts the two private values into
// the first deploy's secrets file. They are PERMANENT: another key is another log.

import { open } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { b64uEnc } from '../../kernel/src/statements.ts'
import { publicKey } from './src/vrf.js'
import { vkeyOf } from './src/rosterlog.js'

/** Fresh keys: { secrets: {LOG_KEY_JWK, VRF_KEY}, vkey, vrfPub }. */
export async function mintLogKeys(name = 'id.bento.page/roster-log/v1') {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey)
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))
  let sk
  for (;;) {
    sk = crypto.getRandomValues(new Uint8Array(32))
    try { publicKey(sk); break } catch { /* outside [1, q-1]: draw again (probability about 2^-32) */ }
  }
  return {
    secrets: { LOG_KEY_JWK: JSON.stringify({ kty: 'OKP', crv: 'Ed25519', d: jwk.d, x: jwk.x }), VRF_KEY: b64uEnc(sk) },
    vkey: await vkeyOf(name, 0x01, pub),
    vrfPub: b64uEnc(publicKey(sk)),
  }
}

async function main(argv) {
  const out = argv[argv.indexOf('--out') + 1]
  const ni = argv.indexOf('--name')
  if (argv[0] !== 'keygen' || argv.indexOf('--out') < 0 || !out || out.startsWith('--')) {
    console.log('usage: node server/directory/logkeys.mjs keygen --out <path> [--name <log origin>]')
    return 2
  }
  const k = await mintLogKeys(ni > 0 ? argv[ni + 1] : undefined)
  let fh
  try { fh = await open(out, 'wx', 0o600) } catch { console.log(`refused: ${out} exists or cannot be created`); return 1 }
  await fh.writeFile(JSON.stringify(k.secrets, null, 2) + '\n')
  await fh.close()
  console.log(`wrote the two private keys to ${out} (keep it offline)`)
  console.log(`log vkey: ${k.vkey}`)
  console.log(`VRF public key: ${k.vrfPub}`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2))
