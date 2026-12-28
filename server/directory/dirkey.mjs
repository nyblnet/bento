#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The directory's ONLINE countersign key (DIR_KEY_JWK), minted by the
// MAINTAINER on an offline machine, never from the release key:
//
//   node server/directory/dirkey.mjs keygen --out <offline path>/dir-key.json [--kid dir-1] [--next <offline path>/dir-key-2.json]
//
// writes {kid, jwk} to <path> (mode 0600, never over an existing file) and
// prints only what is public: the DIR_KID and DIR_PUBKEYS lines for
// wrangler.toml and the kernel's pin line. preflight.mjs `secrets` puts the
// private half into the first deploy's secrets file.
//
// --next names an earlier keygen's file: the printed lines then carry both
// public keys. The next key is minted and pinned with the first and stays
// offline, so a later rotation needs no new release in anyone's hands first.

import { open, readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { b64uDec, b64uEnc } from '../../kernel/src/statements.ts'

/** The kid shape a production bento/home build accepts (scripts/lib/directory-keys-pin.mjs). */
export const KID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/

/** A fresh key: { jwk: the private JWK, pub: the raw point (base64url) }. */
export async function mintDirKey() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', kp.privateKey)
  return { jwk: { kty, crv, x, y, d }, pub: b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) }
}

export async function main(argv, log = console.log) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const out = opt('--out'), kid = opt('--kid') ?? 'dir-1', next = opt('--next')
  if (argv[0] !== 'keygen' || !out || out.startsWith('--')) { log('usage: dirkey.mjs keygen --out <path> [--kid dir-1] [--next <the next key\'s file>]'); return 2 }
  if (!KID_RE.test(kid)) { log(`--kid must match ${KID_RE}`); return 2 }
  const all = []
  if (argv.includes('--next')) {
    try {
      const n = JSON.parse(await readFile(next, 'utf8')), x = b64uDec(n.jwk.x), y = b64uDec(n.jwk.y)
      if (!KID_RE.test(n.kid) || n.kid === kid || x?.length !== 32 || y?.length !== 32) throw new Error()
      const raw = new Uint8Array(65)
      raw[0] = 4; raw.set(x, 1); raw.set(y, 33)
      all.push({ kid: n.kid, pub: b64uEnc(raw) })
    } catch { log('refused: --next is not a file keygen wrote for another kid'); return 1 }
  }
  const { jwk, pub } = await mintDirKey()
  all.unshift({ kid, pub })
  let fh
  try { fh = await open(out, 'wx', 0o600) } catch { log(`refused: ${out} exists or cannot be created`); return 1 }
  await fh.writeFile(JSON.stringify({ kid, jwk }) + '\n')
  await fh.close()
  log(`wrote the private key to ${out} (mode 0600): keep it offline`)
  log('server/directory/wrangler.toml, [vars] (the single quotes belong to it):')
  log(`DIR_KID = "${kid}"`)
  log(`DIR_PUBKEYS = '${JSON.stringify(all)}'`)
  log('kernel/src/directory-keys.ts:')
  log(`export const DIRECTORY_KEYS = ${JSON.stringify(Object.fromEntries(all.map((k) => [k.kid, k.pub])))}`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2))
