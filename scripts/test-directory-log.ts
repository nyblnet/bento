#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: the ROSTER TRANSPARENCY LOG, launch slice (write-only).
//
//   node scripts/test-directory-log.ts      (ROWS=1 prints every row)
//
// What it must prove so far:
//   · the account index is ECVRF-P256-SHA256-TAI (RFC 9381 suite 0x01): every
//     Appendix B.1 vector (fixtures/ecvrf-p256-tai.json, copied from the RFC
//     text) proves and verifies byte for byte, intermediates included, and a
//     flipped proof byte, a wrong key, a wrong input, an out-of-range s and a
//     point off the curve are each refused;
//   · the index of an address is that VRF over "bento-rlog/1/addr\n" + the
//     address, and is never a plain hash of the address under any prefix the
//     directory uses.

import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { prove, verify, proofToHash, publicKey, accountIndex, addressAlpha, PI_LEN, ADDR_PREFIX, _internals } from '../server/directory/src/vrf.js'
import { addressKey } from '../server/directory/src/address.js'

let fails = 0, passes = 0
const ok = (c: unknown, n: string) => { if (c) { passes++; if (process.env.ROWS) console.log('ok   ' + n) } else { fails++; console.log('FAIL ' + n) } }
const hx = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'))
const xh = (b: Uint8Array | null) => (b ? Buffer.from(b).toString('hex') : 'null')
const enc = (s: string) => new TextEncoder().encode(s)
const sha = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))

// ---------- row 1: RFC 9381 B.1 vectors ----------
const fixture = JSON.parse(fs.readFileSync(new URL('../server/directory/fixtures/ecvrf-p256-tai.json', import.meta.url), 'utf8'))
ok(fixture.suite === 'ECVRF-P256-SHA256-TAI' && fixture.vectors.length === 3, 'vrf: the fixture holds the three B.1 vectors')
for (const v of fixture.vectors) {
  const sk = hx(v.sk), alpha = hx(v.alpha), pk = hx(v.pk), pi = hx(v.pi)
  const tag = `vrf: RFC 9381 example ${v.example}`
  ok(xh(publicKey(sk)) === v.pk, `${tag}: PK from SK`)
  const i = await _internals(sk, alpha)
  ok(xh(i.h) === v.h && xh(i.k) === v.k && xh(i.u) === v.u && xh(i.v) === v.v, `${tag}: H, k (RFC 6979), U, V`)
  const mine = await prove(sk, alpha)
  ok(mine.length === PI_LEN && xh(mine) === v.pi, `${tag}: pi byte for byte`)
  ok(xh(await proofToHash(pi)) === v.beta, `${tag}: proof_to_hash gives beta`)
  ok(xh(await verify(pk, alpha, pi)) === v.beta, `${tag}: verify gives beta`)
  // refusals
  let flips = 0
  for (const at of [0, 1, 20, 33, 40, 48, 49, 70, 80]) {
    const bad = pi.slice(); bad[at] ^= 0x01
    if ((await verify(pk, alpha, bad)) === null) flips++
  }
  ok(flips === 9, `${tag}: a flipped byte anywhere in pi (Gamma, c, s) is refused`)
  const other = fixture.vectors.find((w: { pk: string }) => w.pk !== v.pk)
  ok((await verify(hx(other.pk), alpha, pi)) === null, `${tag}: another key is refused`)
  const a2 = alpha.slice(); a2[0] ^= 0x01
  ok((await verify(pk, a2, pi)) === null && (await verify(pk, new Uint8Array(0), pi)) === null, `${tag}: another input is refused`)
  ok((await verify(pk, alpha, pi.subarray(0, PI_LEN - 1))) === null && (await verify(pk, alpha, new Uint8Array([...pi, 0]))) === null, `${tag}: a proof of the wrong length is refused`)
}
{
  const v = fixture.vectors[0], pk = hx(v.pk), alpha = hx(v.alpha), pi = hx(v.pi)
  const sMax = pi.slice(); sMax.fill(0xff, 49)
  ok((await verify(pk, alpha, sMax)) === null && (await proofToHash(sMax)) === null, 'vrf: s >= q is refused (decode_proof step 8)')
  const offCurve = pi.slice(); offCurve.fill(0x00, 1, 33); offCurve[32] = 0x05 // x = 5: no P-256 point has it
  ok((await verify(pk, alpha, offCurve)) === null, 'vrf: a Gamma that is no curve point is refused')
  const badTag = pi.slice(); badTag[0] = 0x04
  ok((await verify(pk, alpha, badTag)) === null, 'vrf: an uncompressed or unknown point tag is refused')
  const pkBad = pk.slice(); pkBad[0] = 0x04
  ok((await verify(pkBad, alpha, pi)) === null && (await verify(pk.subarray(1), alpha, pi)) === null, 'vrf: a malformed public key is refused')
  let threw = 0
  for (const sk of [new Uint8Array(32), new Uint8Array(31).fill(1), hx('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')]) {
    try { publicKey(sk) } catch { threw++ }
  }
  ok(threw === 3, 'vrf: a zero, short or >= q secret key is refused')
}

// ---------- row 2: the account index ----------
{
  const sk = crypto.getRandomValues(new Uint8Array(32)); sk[0] &= 0x7f; sk[31] |= 1
  const pk = publicKey(sk)
  const addr = 'alice@example.com'
  const { idx, pi } = await accountIndex(sk, addr)
  ok(xh(addressAlpha(addr)) === xh(enc(ADDR_PREFIX + addr)) && ADDR_PREFIX === 'bento-rlog/1/addr\n', 'index: alpha = "bento-rlog/1/addr\\n" || address')
  ok(xh(idx) === xh(await verify(pk, enc('bento-rlog/1/addr\nalice@example.com'), pi)), 'index: idx(alice@) = VRF(alice@), and its proof verifies under the public key')
  const again = await accountIndex(sk, addr)
  ok(xh(again.idx) === xh(idx) && xh(again.pi) === xh(pi), 'index: the same address always gets the same idx and proof')
  ok(xh((await accountIndex(sk, 'bob@example.com')).idx) !== xh(idx), 'index: another address gets another idx')
  const plain = [
    await sha(enc(addr)), await sha(addressAlpha(addr)), await sha(enc(`bento-dir/1/addr\n${addr}`)),
    hx(await addressKey(addr)),
  ]
  ok(plain.every((h) => xh(h) !== xh(idx)), 'index: idx is not SHA-256 of the address, nor of it under the log or the directory prefix (addressKey)')
  const sk2 = sk.slice(); sk2[5] ^= 1
  ok(xh((await accountIndex(sk2, addr)).idx) !== xh(idx), 'index: another VRF key gives another idx (the index needs the secret)')
}

// ---------- paths: the roster log never reaches a shipped surface ----------
// Runs when the branch changes the log's own files; asserts nothing under the
// shipped surfaces (kernel/src, server/sync-worker, slides/) or bento/home is
// in the same diff. Base: origin/main's merge base locally, the merge
// commit's first parent in CI.
{
  const git = (...a: string[]) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return null } }
  let base = git('merge-base', 'origin/main', 'HEAD')
  if (!base && git('rev-parse', '--verify', '-q', 'HEAD^2')) base = git('rev-parse', 'HEAD^1')
  if (!base) {
    if (process.env.CI) ok(false, 'paths: no base to diff against in CI')
    else console.log('note paths: not run, no base to diff against (fetch origin main)')
  } else {
    const files = (git('diff', '--name-only', `${base}...HEAD`) ?? git('diff', '--name-only', base, 'HEAD') ?? '').split('\n').filter(Boolean)
    const ours = /^(server\/directory\/src\/(vrf|rosterlog|floor)\.js|scripts\/test-directory-log\.ts)$/
    if (files.some((f) => ours.test(f))) {
      const shipped = files.filter((f) => /^(kernel\/src\/|server\/sync-worker\/|slides\/|home\/)/.test(f))
      ok(shipped.length === 0, `paths: a roster-log change touches no shipped surface${shipped.length ? ' (' + shipped.join(', ') + ')' : ''}`)
    } else if (process.env.ROWS) console.log('note paths: this diff does not change the roster log')
  }
}

console.log(`\n${passes} passed, ${fails} failed`)
process.exit(fails ? 1 : 0)
