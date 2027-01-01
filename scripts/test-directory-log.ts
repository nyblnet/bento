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
//     directory uses;
//   · the log object (rosterlog.js): the leaf grammar, strict; a genesis leaf
//     written at boot from the configuration; an RFC 6962 tree (the reference
//     vectors, and roots, inclusion and consistency proofs for sizes 1..33
//     against a naive implementation); C2SP checkpoints whose signature an
//     independent Ed25519 verify accepts; a local test witness
//     (scripts/lib/test-witness.mjs) that cosigns, refuses a bad proof,
//     resyncs after a 409, and whose outage never stops an append or the
//     self-signed checkpoint; the time rules (floor, backdating, future); an
//     identical leaf appended once; configuration drift and missing keys
//     answering 500 to every op;
//   · its public routes: GET /v1/log/checkpoint, /v1/log/checkpoint/<size> and
//     /v1/log/info with their headers, and nothing else (no entry, tile,
//     proof or index route; POST answers 404); no answer carries a leaf, an
//     account index or a proof;
//   · the minimum countersign date: floor.js reads MIN_COUNTERSIGN_AT strictly
//     and fails closed; inc. never signs a time before it (rip., rdel. and
//     watt. rows are in the roster, deletion and browsers rigs).

import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { prove, verify, proofToHash, publicKey, accountIndex, addressAlpha, accountAlpha, PI_LEN, ADDR_PREFIX, _internals } from '../server/directory/src/vrf.js'
import { addressKey } from '../server/directory/src/address.js'
import { accountLeaf, RosterLog, MerkleStore, LOG_LIMITS, ZERO_IDX, parseLeaf, buildLeaf, commitOf, leafHash, vkeyOf, checkpointBody } from '../server/directory/src/rosterlog.js'
import { b64uEnc } from '../kernel/src/statements.ts'
// @ts-ignore: a .mjs helper
import { testWitness, verifyConsistency } from './lib/test-witness.mjs'
import nodeCrypto from 'node:crypto'
import { mintLogKeys } from '../server/directory/logkeys.mjs'
import worker, { LOG_ROUTES, LOG_READS } from '../server/directory/src/worker.js'
import { floor, floorOf } from '../server/directory/src/floor.js'
import { signIncident } from '../server/directory/src/obindex.js'

let fails = 0, passes = 0
const ok = (c: unknown, n: string) => { if (c) { passes++; if (process.env.ROWS) console.log('ok   ' + n) } else { fails++; console.log('FAIL ' + n) } }
const hx = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'))
const xh = (b: Uint8Array | null) => (b ? Buffer.from(b).toString('hex') : 'null')
const sha = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const enc = (s: string) => new TextEncoder().encode(s)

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
  const gen = b64uEnc(crypto.getRandomValues(new Uint8Array(32))) // an account's generation: the hash of its first chain link
  const { idx, pi } = await accountIndex(sk, addr, gen)
  ok(xh(addressAlpha(addr)) === xh(enc(ADDR_PREFIX + addr)) && ADDR_PREFIX === 'bento-rlog/1/addr\n' && xh(accountAlpha(addr, gen)) === xh(enc(`${ADDR_PREFIX}${addr}\n${gen}`)),
    'index: alpha = "bento-rlog/1/addr\\n" || address || "\\n" || generation')
  ok(xh(idx) === xh(await verify(pk, enc(`bento-rlog/1/addr\nalice@example.com\n${gen}`), pi)), 'index: idx(alice@, generation) = VRF(alice@ and its generation), and its proof verifies under the public key')
  const again = await accountIndex(sk, addr, gen)
  ok(xh(again.idx) === xh(idx) && xh(again.pi) === xh(pi), 'index: the same account always gets the same idx and proof')
  ok(xh((await accountIndex(sk, 'bob@example.com', gen)).idx) !== xh(idx), 'index: another address gets another idx')
  ok(xh((await accountIndex(sk, addr, b64uEnc(crypto.getRandomValues(new Uint8Array(32))))).idx) !== xh(idx), 'index: a new account at the same address (another generation) gets another idx (#1046 review: a deleted account never links to its successor)')
  let noGen = 0
  for (const g of [undefined, '', 'x', gen + 'A']) { try { await accountIndex(sk, addr, g as never) } catch { noGen++ } }
  ok(noGen === 4, 'index: no index without a well-formed generation')
  const plain = [
    await sha(enc(addr)), await sha(addressAlpha(addr)), await sha(enc(`bento-dir/1/addr\n${addr}`)),
    hx(await addressKey(addr)),
  ]
  ok(plain.every((h) => xh(h) !== xh(idx)), 'index: idx is not SHA-256 of the address, nor of it under the log or the directory prefix (addressKey)')
  const sk2 = sk.slice(); sk2[5] ^= 1
  ok(xh((await accountIndex(sk2, addr, gen)).idx) !== xh(idx), 'index: another VRF key gives another idx (the index needs the secret)')
}

// ---------- the log object (rosterlog.js) ----------
const MINUTE = 60_000, HOUR = 60 * MINUTE
let now = Date.parse('2027-01-10T09:00:00Z')
const realNow = Date.now
Date.now = () => now
const FLOOR = Date.parse('2027-01-01T00:00:00Z')
const SKEW = LOG_LIMITS.SKEW_MS
const ORIGIN = 'id.bento.test/roster-log/v1'

/** A Durable Object's storage, KV API only (the roster rig's shape), with an alarm the rig fires by hand. */
function store() {
  const m = new Map<string, unknown>()
  const st = {
    m, alarm: null as number | null,
    storage: {
      async get(k: string) { return structuredClone(m.get(k)) },
      async put(k: string, v: unknown) { m.set(k, structuredClone(v)) },
      async delete(k: string | string[]) { for (const x of ([] as string[]).concat(k)) m.delete(x) },
      async list(o?: { prefix?: string }) { return new Map([...m].filter(([k]) => !o?.prefix || k.startsWith(o.prefix)).sort(([a], [b]) => (a < b ? -1 : 1))) },
      async setAlarm(t: number) { st.alarm = t },
      async getAlarm() { return st.alarm },
    },
  }
  return st
}
const logKp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair
const logJwk = await crypto.subtle.exportKey('jwk', logKp.privateKey)
const logPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', logKp.publicKey))
const vrfSk = crypto.getRandomValues(new Uint8Array(32)); vrfSk[0] &= 0x7f; vrfSk[31] |= 1
const logVkey = await vkeyOf(ORIGIN, 0x01, logPubRaw)
const W = await testWitness({ name: 'witness.test/w1', origin: ORIGIN, logVkey })
function logEnv(over: Record<string, unknown> = {}) {
  return {
    LOG_ORIGIN: ORIGIN, LOG_KEY_NAME: ORIGIN, LOG_KEY_JWK: JSON.stringify(logJwk), VRF_KEY: b64uEnc(vrfSk),
    MIN_COUNTERSIGN_AT: String(FLOOR), LOG_WITNESSES: JSON.stringify([{ name: W.name, vkey: W.vkey, url: 'https://witness.test/w1' }]),
    LOG_WITNESS_FETCH: (u: string, i: RequestInit) => W.fetch(u, i), DIR_KID: 'dir-1', BACKUP: 'off', ...over,
  } as Record<string, unknown>
}
const st = store()
let log = new RosterLog(st as never, logEnv() as never)
const op = async (body: unknown, l = log) => { const r = await l.fetch(new Request('https://log/', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, j: await r.json() as Record<string, any> } }
/** Fire the alarm the way the runtime does: it is cleared first. */
async function fire(l = log, s = st) { s.alarm = null; await l.alarm() }
const sizeNow = async () => (await st.storage.get('size')) as number
const idxOf = async (a: string) => b64uEnc((await accountIndex(vrfSk, a, b64uEnc(new Uint8Array(32)))).idx)
const zcommit = await commitOf(new Uint8Array(0), 'x')

// ---------- row 3: leaf grammar ----------
{
  const idx = await idxOf('alice@example.com')
  const good: string[] = [
    `rl1.q.${idx}.${FLOOR}.${FLOOR + 72 * HOUR}.${zcommit}`, `rl1.r.${idx}.${FLOOR}.${FLOOR}.${zcommit}`, `rl1.v.${idx}.${FLOOR}..${zcommit}`,
    `rl1.d.${idx}.0.9007199254740991.${zcommit}`, `rl1.i.${ZERO_IDX}.${FLOOR}..${zcommit}`, `rl1.g.${ZERO_IDX}.${FLOOR}..${zcommit}`,
  ]
  ok(good.every((t) => parseLeaf(t) !== null), 'grammar: one leaf of each type (g q r v d i), times at 0 and at 2^53-1, reads')
  ok(parseLeaf(good[1])!.at === FLOOR && parseLeaf(`rl1.r.${idx}.${FLOOR}.${FLOOR + 5}.${zcommit}`)!.at === FLOOR + 5 && parseLeaf(good[0])!.at === FLOOR, 'grammar: at() is t2 for r and d, t1 for the others')
  const bad: [string, string][] = [
    [`rl1.x.${idx}.${FLOOR}..${zcommit}`, 'an unknown type'],
    [`rl1.q.${idx.slice(1)}.${FLOOR}.${FLOOR}.${zcommit}`, 'a 42-char idx'],
    [`rl1.q.${idx}A.${FLOOR}.${FLOOR}.${zcommit}`, 'a 44-char idx'],
    [`rl1.q.${idx}.0${FLOOR}.${FLOOR}.${zcommit}`, 'a leading zero'],
    [`rl1.q.${idx}.${FLOOR}.${FLOOR}.${zcommit}.x`, 'an extra field'],
    [`rl1.q.${idx}.${FLOOR}..${zcommit}`, 'a q without t2'],
    [`rl1.v.${idx}.${FLOOR}.${FLOOR}.${zcommit}`, 'a v with t2'],
    [`rl1.q.${ZERO_IDX}.${FLOOR}.${FLOOR}.${zcommit}`, 'a per-account leaf with the zero idx'],
    [`rl1.i.${idx}.${FLOOR}..${zcommit}`, 'an incident leaf with an account idx'],
    [`rl1.q.${idx}.${FLOOR + 1}.${FLOOR}.${zcommit}`, 't1 > t2'],
    [`rl1.q.${idx.slice(0, 42)}B.${FLOOR}.${FLOOR}.${zcommit}`, 'a non-canonical last idx char'],
    [`rl1.q.${idx}.${FLOOR}.${FLOOR}.${zcommit}\n`, 'a trailing newline'],
    [`RL1.q.${idx}.${FLOOR}.${FLOOR}.${zcommit}`, 'another version tag'],
    [`rl1.q.${idx}.9007199254740992.9007199254740993.${zcommit}`, 'a time past 2^53-1'],
    [`rl1.q.${idx}.${FLOOR}.${FLOOR}.${zcommit.slice(1)}`, 'a short commit'],
  ]
  for (const [t, why] of bad) ok(parseLeaf(t) === null, `grammar: refused, ${why}`)
  let threw = false
  try { buildLeaf({ T: 'q', idx, t1: FLOOR, commit: zcommit }) } catch { threw = true }
  ok(threw, 'grammar: buildLeaf throws on a leaf out of grammar')
  const r = await op({ op: 'append', leaf: good[5] })
  ok(r.status === 400 && r.j.error === 'genesis', 'grammar: a g leaf is refused by append (only boot writes it)')
  const r2 = await op({ op: 'append', leaf: bad[0][0] })
  ok(r2.status === 400 && r2.j.error === 'grammar' && (await sizeNow()) === 1, 'grammar: append refuses an out-of-grammar leaf and stores nothing')
}

// ---------- genesis ----------
{
  const g = parseLeaf((await st.storage.get('leaf:000000000000')) as string)!
  const payload = (await st.storage.get('genesis')) as string
  ok(payload === `rlg.${ORIGIN}.${b64uEnc(publicKey(vrfSk))}.${b64uEnc(logPubRaw)}.dir-1`, 'genesis: the payload names the origin, the VRF key, the log key and the directory kids')
  ok(g.T === 'g' && g.t1 === FLOOR && g.t2 === null && g.idx === ZERO_IDX && g.commit === (await commitOf(new Uint8Array(0), payload)), 'genesis: leaf 0 is g, t1 = MIN_COUNTERSIGN_AT, an unsalted commit to the payload')
  const info = await op({ op: 'info' })
  ok(info.j.genesis === payload && info.j.minCountersignAt === FLOOR && info.j.logKey === logVkey && info.j.vrfPub === b64uEnc(publicKey(vrfSk)) && info.j.witnesses[0] === W.vkey, 'genesis: info carries it, the floor, the log vkey, the VRF key and the witnesses')
}

// ---------- row 4: the Merkle tree ----------
{
  const naiveMth = async (D: Uint8Array[]): Promise<Uint8Array> => {
    if (D.length === 0) return sha(new Uint8Array(0))
    if (D.length === 1) return sha(new Uint8Array([0, ...D[0]]))
    let k = 1; while (k * 2 < D.length) k *= 2
    return sha(new Uint8Array([1, ...(await naiveMth(D.slice(0, k))), ...(await naiveMth(D.slice(k)))]))
  }
  const naivePath = async (m: number, D: Uint8Array[]): Promise<Uint8Array[]> => {
    if (D.length === 1) return []
    let k = 1; while (k * 2 < D.length) k *= 2
    return m < k ? [...(await naivePath(m, D.slice(0, k))), await naiveMth(D.slice(k))] : [...(await naivePath(m - k, D.slice(k))), await naiveMth(D.slice(0, k))]
  }
  const naiveSub = async (m: number, D: Uint8Array[], b: boolean): Promise<Uint8Array[]> => {
    if (m === D.length) return b ? [] : [await naiveMth(D)]
    let k = 1; while (k * 2 < D.length) k *= 2
    return m <= k ? [...(await naiveSub(m, D.slice(0, k), b)), await naiveMth(D.slice(k))] : [...(await naiveSub(m - k, D.slice(k), false)), await naiveMth(D.slice(0, k))]
  }
  const vec = JSON.parse(fs.readFileSync(new URL('../server/directory/fixtures/rfc6962-merkle.json', import.meta.url), 'utf8'))
  const vs = store(), vt = new MerkleStore(vs.storage)
  let vok = xh(await vt.root(0)) === vec.rootHashes[0]
  for (let i = 0; i < vec.leaves.length; i++) {
    await vt.append(i, await leafHash(hx(vec.leaves[i])))
    vok &&= xh(await vt.root(i + 1)) === vec.rootHashes[i + 1]
  }
  for (let l = 0; l < vec.nodeHashes.length; l++) for (let i = 0; i < vec.nodeHashes[l].length; i++) vok &&= xh(await vt.node(l, i)) === vec.nodeHashes[l][i]
  ok(vok && vec.rootHashes.length === 9, 'merkle: the RFC 6962 reference tree (8 leaves): every root 0..8 and every stored node hash')
  const D: Uint8Array[] = [], ms = store(), mt = new MerkleStore(ms.storage)
  let roots = true, incl = true, cons = true, verified = true, tamperedRefused = true
  for (let n = 1; n <= 33; n++) {
    D.push(crypto.getRandomValues(new Uint8Array(1 + (n % 7))))
    await mt.append(n - 1, await leafHash(D[n - 1]))
    const root = await mt.root(n)
    roots &&= xh(root) === xh(await naiveMth(D))
    for (let i = 0; i < n; i++) incl &&= (await mt.inclusion(i, n)).map(xh).join() === (await naivePath(i, D)).map(xh).join()
    for (let m = 1; m <= n; m++) {
      const p = await mt.consistency(m, n)
      cons &&= p.map(xh).join() === (m === n ? '' : (await naiveSub(m, D, true)).map(xh).join())
      verified &&= await verifyConsistency(m, n, await mt.root(m), root, p)
      if (p.length) { const t = p.map((h) => h.slice()); t[0][0] ^= 1; tamperedRefused &&= !(await verifyConsistency(m, n, await mt.root(m), root, t)) }
    }
  }
  ok(roots, 'merkle: roots for sizes 1..33 equal a naive RFC 6962 MTH')
  ok(incl, 'merkle: inclusion paths for every leaf of every size 1..33 equal a naive PATH')
  ok(cons, 'merkle: consistency proofs for every m <= n <= 33 equal a naive PROOF')
  ok(verified && tamperedRefused, 'merkle: every proof verifies under the witness\'s independent RFC 9162 check, and a flipped byte does not')
  const writes = [...ms.m.keys()].filter((k) => k.startsWith('node:')).length
  ok(writes === 33 + 16 + 8 + 4 + 2 + 1, 'merkle: only complete subtrees are stored (64 nodes for 33 leaves)')
}

// ---------- rows 5 and 6: checkpoints and the witness ----------
const nodeVerify = (pub: Uint8Array, msg: string, sig: Uint8Array) =>
  nodeCrypto.verify(null, Buffer.from(msg), nodeCrypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64uEnc(pub) }, format: 'jwk' }), Buffer.from(sig))
/** Read a published checkpoint independently: {body, size, root, logOk, cosigs: [{secs, ok}]}. */
async function readCp(note: string | null) {
  if (typeof note !== 'string') return { body: '', origin: '', size: -1, root: '', logOk: false, cosigs: [] as { secs: number; ok: boolean }[] }
  const at = note.lastIndexOf('\n\n'), body = note.slice(0, at + 1)
  const [o, sz, rt] = body.split('\n')
  const kid = (await sha(new Uint8Array([...enc(ORIGIN), 0x0a, 0x01, ...logPubRaw]))).subarray(0, 4)
  const wraw = Buffer.from(W.vkey.split('+').slice(2).join('+'), 'base64'), wpub = new Uint8Array(wraw.subarray(1))
  const wkid = (await sha(new Uint8Array([...enc(W.name), 0x0a, 0x04, ...wpub]))).subarray(0, 4)
  let logOk = false; const cosigs: { secs: number; ok: boolean }[] = []
  for (const line of note.slice(at + 2).split('\n').filter(Boolean)) {
    const [dash, name, sig] = line.split(' ')
    const raw = new Uint8Array(Buffer.from(sig, 'base64'))
    if (dash !== '—') continue
    if (name === ORIGIN && xh(raw.subarray(0, 4)) === xh(kid)) logOk = raw.length === 68 && nodeVerify(logPubRaw, body, raw.subarray(4))
    if (name === W.name && xh(raw.subarray(0, 4)) === xh(wkid)) {
      const secs = Number(Buffer.from(raw.subarray(4, 12)).readBigUInt64BE())
      cosigs.push({ secs, ok: nodeVerify(wpub, `cosignature/v1\ntime ${secs}\n${body}`, raw.subarray(12)) })
    }
  }
  return { body, origin: o, size: Number(sz), root: rt, logOk, cosigs }
}
async function leavesRoot(n: number) {
  const t = new MerkleStore(store().storage)
  for (let i = 0; i < n; i++) await t.append(i, await sha(new Uint8Array([0, ...enc((await st.storage.get(`leaf:${String(i).padStart(12, '0')}`)) as string)])))
  return Buffer.from(await t.root(n)).toString('base64')
}
const leafAt = async (T: string, a: string, t1: number, t2: number | null = null) => buildLeaf({ T, idx: T === 'i' ? ZERO_IDX : await idxOf(a), t1, t2, commit: await commitOf(crypto.getRandomValues(new Uint8Array(32)), `${T}${t1}${Math.random()}`) })
{
  ok(st.alarm === now, 'checkpoint: boot arms the first checkpoint at once')
  await fire()
  const cp = await readCp((await op({ op: 'checkpoint' })).j.note)
  ok(cp.origin === ORIGIN && cp.size === 1 && cp.root === (await leavesRoot(1)) && cp.body === `${ORIGIN}\n1\n${cp.root}\n`, 'checkpoint: origin, size and root (standard base64) lines, each ending in a newline')
  ok(cp.logOk, 'checkpoint: the log signature verifies under the published vkey with an independent Ed25519 verify, key ID = SHA-256(name || 0x0A || 0x01 || pub)[:4]')
  ok(logVkey.startsWith(`${ORIGIN}+`) && Buffer.from(logVkey.split('+').slice(2).join('+'), 'base64')[0] === 0x01, 'checkpoint: the log vkey is a signed-note Ed25519 (type 0x01) key named for the origin')
  ok(cp.cosigs.length === 1 && cp.cosigs[0].ok && cp.cosigs[0].secs === Math.floor(now / 1000) && W.size === 1, 'witness: the test witness cosigns size 1 (cosignature/v1, timestamped), and the log keeps it')
  ok(st.alarm === now + HOUR, 'checkpoint: a log that grew re-arms the hourly checkpoint')

  for (let i = 0; i < 6; i++) { now += MINUTE; ok((await op({ op: 'append', leaf: await leafAt('r', `u${i}@example.com`, now - 10 * MINUTE, now) })).status === 200, `append: a ripening leaf ${i + 1} is accepted`) }
  now = st.alarm!; await fire()
  const cp2 = await readCp((await op({ op: 'checkpoint' })).j.note)
  ok(cp2.size === 7 && cp2.root === (await leavesRoot(7)) && cp2.logOk && cp2.cosigs.length === 1 && cp2.cosigs[0].ok && W.size === 7, 'witness: cosigns 1 -> 7 over the log\'s consistency proof')
  ok((await op({ op: 'archived', size: 1 })).j.note?.split('\n')[1] === '1' && (await op({ op: 'archived', size: 7 })).j.note === (await op({ op: 'checkpoint' })).j.note && (await op({ op: 'archived', size: 3 })).j.note === null, 'checkpoint: each hourly checkpoint is archived by size, nothing in between')

  // a bad proof, straight at the witness
  const good = `old 7\n\n${(await op({ op: 'checkpoint' })).j.note}`
  const [s1] = await W.handle(good)
  ok(s1 === 200, 'witness: the same size again with no proof cosigns')
  now += MINUTE; await op({ op: 'append', leaf: await leafAt('v', 'x@example.com', now) })
  const t8 = new MerkleStore(st.storage)
  const proof = await t8.consistency(7, 8)
  const body8 = checkpointBody(ORIGIN, 8, await t8.root(8))
  const sig8 = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, logKp.privateKey, enc(body8)))
  const kid = (await sha(new Uint8Array([...enc(ORIGIN), 0x0a, 0x01, ...logPubRaw]))).subarray(0, 4)
  const note8 = `${body8}\n— ${ORIGIN} ${Buffer.from([...kid, ...sig8]).toString('base64')}\n`
  const badProof = proof.map((h) => h.slice()); badProof[0][3] ^= 1
  const [s2] = await W.handle(`old 7\n${badProof.map((h) => Buffer.from(h).toString('base64') + '\n').join('')}\n${note8}`)
  ok(s2 === 422 && W.size === 7, 'witness: a bad consistency proof is refused (422) and moves nothing')
  const [s3, t3] = await W.handle(`old 5\n\n${note8}`)
  ok(s3 === 409 && t3 === '7\n', 'witness: an old size that is not its own answers 409 with its size')
  const forged = note8.replace(/ (\S+)\n$/, (_m, s) => { const b = Buffer.from(s, 'base64'); b[10] ^= 1; return ` ${b.toString('base64')}\n` })
  ok((await W.handle(`old 7\n${proof.map((h) => Buffer.from(h).toString('base64') + '\n').join('')}\n${forged}`))[0] === 403, 'witness: a checkpoint whose log signature fails is refused (403)')

  // a witness restored from an old backup: 409, the log retries once from its size
  const root1 = Buffer.from((await readCp((await op({ op: 'archived', size: 1 })).j.note)).root, 'base64')
  W.restore(1, new Uint8Array(root1))
  now = st.alarm!; await fire()
  const cp3 = await readCp((await op({ op: 'checkpoint' })).j.note)
  ok(cp3.size === 8 && cp3.cosigs.length === 1 && cp3.cosigs[0].ok && W.size === 8, 'witness: after a 409 the log resyncs from the witness\'s size and is cosigned')

  // a witness that is down: appends go on and a self-signed checkpoint is published
  now = st.alarm!; await fire()
  const cpIdle = await readCp((await op({ op: 'checkpoint' })).j.note)
  ok(cpIdle.size === 8 && cpIdle.cosigs.length === 1 && cpIdle.cosigs[0].ok && cpIdle.cosigs[0].secs === Math.floor(now / 1000) && st.alarm === null, 'checkpoint: an hour with no append re-signs the same size (a fresh witness time) and leaves the alarm unarmed')
  W.down = true
  now += 2 * HOUR
  const before = W.calls
  const ra = await op({ op: 'append', leaf: await leafAt('q', 'y@example.com', now, now + 72 * HOUR) })
  ok(ra.status === 200 && ra.j.index === 8 && W.calls === before, 'witness down: an append goes through and never calls a witness')
  ok(st.alarm === now, 'checkpoint: the first append after an idle hour checkpoints at once')
  await fire()
  const cp4 = await readCp((await op({ op: 'checkpoint' })).j.note)
  ok(cp4.size === 9 && cp4.logOk && cp4.cosigs.length === 0 && W.calls === before + 1, 'witness down: the self-signed checkpoint is still published')
  W.down = false

  // a witness answer that does not verify is not kept
  // the right name and key ID, a timestamp, and a signature that is not the witness's
  const liarTs = Buffer.alloc(8); liarTs.writeBigUInt64BE(BigInt(Math.floor(now / 1000)))
  const liarLine = `— ${W.name} ${Buffer.concat([Buffer.from(W.vkey.split('+')[1], 'hex'), liarTs, Buffer.alloc(64, 7)]).toString('base64')}\n`
  const liar = { ...W, fetch: async () => new Response(liarLine, { status: 200 }) }
  const lst = store()
  const llog = new RosterLog(lst as never, logEnv({ LOG_WITNESS_FETCH: liar.fetch }) as never)
  await op({ op: 'info' }, llog); await fire(llog, lst)
  ok(!((await op({ op: 'checkpoint' }, llog)).j.note ?? W.name).includes(W.name), 'witness: a cosignature line that does not verify under the witness key is dropped')
  // a cosignature that verifies but carries a time far from now is not kept: it is the outside time bound
  const cosignedWith = async (skewSecs: number) => {
    const w = await testWitness({ name: 'witness.test/clock', origin: ORIGIN, logVkey })
    w.skewSecs = skewSecs
    const cst = store()
    const clog = new RosterLog(cst as never, logEnv({ LOG_WITNESSES: JSON.stringify([{ name: w.name, vkey: w.vkey, url: 'https://witness.test/clock' }]), LOG_WITNESS_FETCH: w.fetch }) as never)
    await op({ op: 'info' }, clog); await fire(clog, cst)
    return w.calls === 1 && String((await op({ op: 'checkpoint' }, clog)).j.note).includes(w.name)
  }
  const edge = SKEW / 1000
  ok((await cosignedWith(edge)) && (await cosignedWith(-edge)) && !(await cosignedWith(edge + 1)) && !(await cosignedWith(-edge - 1)) && !(await cosignedWith(10 * 365 * 86_400)),
    'witness: a valid cosignature timed SKEW from now is kept; one a second further either way, or ten years on, is dropped')
}

// ---------- row 8: the time rules ----------
{
  now += 10 * MINUTE; await fire()
  const cpAt = (await st.storage.get('cpAt')) as number
  now += MINUTE
  const r1 = await op({ op: 'append', leaf: await leafAt('v', 'z@example.com', cpAt - SKEW - 1) })
  ok(r1.status === 409 && r1.j.error === 'backdated', 'backdating: after a checkpoint at T, a leaf at T - SKEW - 1 is refused')
  const r2 = await op({ op: 'append', leaf: await leafAt('v', 'z@example.com', now - SKEW) })
  ok(r2.status === 200, 'backdating: a leaf at now - SKEW is accepted')
  // an idle log makes no checkpoint: the bar is now - SKEW as well, never only the last checkpoint (#1035 review)
  {
    const quiet = store(), ql = new RosterLog(quiet as never, logEnv() as never)
    await op({ op: 'info' }, ql); await fire(ql, quiet)
    const t0 = (await quiet.storage.get('cpAt')) as number
    now += 6 * HOUR // idle: nothing appended, so no checkpoint since t0
    const stale = await op({ op: 'append', leaf: await leafAt('r', 'z@example.com', t0, t0 + 10 * MINUTE) }, ql)
    const edge = await op({ op: 'append', leaf: await leafAt('r', 'z@example.com', t0, now - SKEW) }, ql)
    ok(stale.status === 409 && stale.j.error === 'backdated' && edge.status === 200 && (await quiet.storage.get('cpAt')) === t0,
      'backdating: after 6 idle hours with no checkpoint, a ripening dated 10 min after the last checkpoint (5 h 50 min ago) is refused; one at now - SKEW is taken')
    // a log clock moved back never lowers the bar below the last checkpoint
    now -= 6 * HOUR + HOUR
    const back = await op({ op: 'append', leaf: await leafAt('v', 'z@example.com', now - MINUTE) }, ql)
    ok(back.status === 409 && back.j.error === 'backdated', 'backdating: with the log clock moved back an hour before its last checkpoint, a leaf before that checkpoint - SKEW is still refused')
    now += 6 * HOUR + HOUR
  }
  const r3 = await op({ op: 'append', leaf: await leafAt('r', 'z@example.com', cpAt - 3 * HOUR, now) })
  ok(r3.status === 200, 'backdating: judged on at() (a ripening\'s t2), not on its request time')
  const sz = await sizeNow()
  const r4 = await op({ op: 'append', leaf: await leafAt('v', 'z@example.com', FLOOR - 1) })
  ok(r4.status === 400 && r4.j.error === 'floor' && (await sizeNow()) === sz, 'floor: a leaf before MIN_COUNTERSIGN_AT is refused')
  const r5 = await op({ op: 'append', leaf: await leafAt('v', 'z@example.com', now + SKEW + 1) })
  ok(r5.status === 400 && r5.j.error === 'future', 'time: a leaf after now + SKEW is refused')
  const r6 = await op({ op: 'append', leaf: await leafAt('q', 'z@example.com', now, now + 72 * HOUR) })
  ok(r6.status === 200, 'time: a queued request\'s t2 (when it ripens) may be in the future')
  const r7 = await op({ op: 'append', leaf: await leafAt('r', 'z@example.com', now + SKEW + 1, now + SKEW + 1) })
  ok(r7.status === 400, 'time: a ripening in the future is refused')
  // an identical leaf: answered with its index, whatever the clock says now
  const same = await leafAt('r', 'w@example.com', now - MINUTE, now)
  const a1 = await op({ op: 'append', leaf: same })
  now += 3 * HOUR; await fire()
  const a2 = await op({ op: 'append', leaf: same })
  ok(a1.status === 200 && a2.status === 200 && a2.j.index === a1.j.index && a2.j.again === true && (await sizeNow()) === a1.j.size, 'retry: an identical leaf is answered with its first index and appended once')
}

// ---------- row 14: configuration drift and fail-closed configuration ----------
{
  const all = async (l: RosterLog) => [await op({ op: 'append', leaf: await leafAt('v', 'q@example.com', now) }, l), await op({ op: 'checkpoint' }, l), await op({ op: 'info' }, l)]
  const sk2 = vrfSk.slice(); sk2[9] ^= 1
  for (const [over, why] of [[{ MIN_COUNTERSIGN_AT: String(FLOOR + 1) }, 'another floor'], [{ VRF_KEY: b64uEnc(sk2) }, 'another VRF key'], [{ LOG_ORIGIN: 'id.bento.test/roster-log/v2' }, 'another origin'], [{ LOG_KEY_NAME: 'id.bento.test/another-name' }, 'another log key name']] as const) {
    const rs = await all(new RosterLog(st as never, logEnv(over) as never))
    ok(rs.every((r) => r.status === 500 && r.j.error === 'drift'), `drift: ${why} than the genesis leaf answers 500 to every op`)
  }
  const kp2 = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair
  const rk = await all(new RosterLog(st as never, logEnv({ LOG_KEY_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', kp2.privateKey)) }) as never))
  ok(rk.every((r) => r.status === 500), 'drift: another log key than the genesis leaf answers 500 to every op')
  const sz = await sizeNow()
  const rr = await all(new RosterLog(st as never, logEnv({ DIR_KID: 'dir-2', DIR_RETIRED_KEYS: '{"dir-1":"x"}' }) as never))
  ok(rr.every((r) => r.status === 200) && (await sizeNow()) === sz + 1, 'drift: a directory key rotation is not drift (the kids are recorded at genesis only)')
  for (const [over, why] of [[{ LOG_KEY_JWK: undefined }, 'LOG_KEY_JWK'], [{ VRF_KEY: undefined }, 'VRF_KEY'], [{ MIN_COUNTERSIGN_AT: undefined }, 'MIN_COUNTERSIGN_AT'], [{ MIN_COUNTERSIGN_AT: '0' + FLOOR }, 'a MIN_COUNTERSIGN_AT that does not read'],
    [{ LOG_ORIGIN: undefined }, 'LOG_ORIGIN'], [{ LOG_WITNESSES: '{' }, 'a LOG_WITNESSES that does not read'], [{ LOG_WITNESSES: JSON.stringify([{ name: W.name, vkey: logVkey, url: 'https://w' }]) }, 'a witness with a non-cosignature key'],
    [{ VRF_KEY: b64uEnc(new Uint8Array(32)) }, 'a zero VRF key']] as const) {
    const fresh = store()
    const rs = await all(new RosterLog(fresh as never, logEnv(over as Record<string, unknown>) as never))
    ok(rs.every((r) => r.status === 500 && r.j.error === 'config') && fresh.m.size === 0, `config: missing or bad ${why} answers 500 and writes nothing`)
  }
  const none = store()
  const rn = await op({ op: 'info' }, new RosterLog(none as never, logEnv({ LOG_WITNESSES: undefined }) as never))
  ok(rn.status === 200 && rn.j.witnesses.length === 0, 'config: no witness configured is allowed (the list is empty; a launch blocker on the ops list, not a refusal)')
  const minted = await mintLogKeys(ORIGIN)
  const mi = await op({ op: 'info' }, new RosterLog(store() as never, logEnv({ ...minted.secrets }) as never))
  ok(mi.status === 200 && mi.j.logKey === minted.vkey && mi.j.vrfPub === minted.vrfPub && !JSON.stringify(mi.j).includes(JSON.parse(minted.secrets.LOG_KEY_JWK).d) && !JSON.stringify(mi.j).includes(minted.secrets.VRF_KEY), 'logkeys.mjs: minted keys configure the log, and info carries only their public halves')
}
// ---------- rows 15 and 16: the public routes, and nothing that reads the log ----------
{
  const ns = { jurisdiction() { return this }, idFromName: (n: string) => n, get: (id: string) => ({ fetch: (u: string, i: RequestInit) => (id === 'log' ? log : (null as never)).fetch(new Request(u, i)) }) }
  let charged = 0, allow = true
  const ledgerNs = { jurisdiction() { return this }, idFromName: (n: string) => n, get: () => ({ fetch: async () => { charged++; return Response.json({ ok: allow }) } }) }
  const wenv = { ROSTER_LOG: ns, LEDGER: ledgerNs } as Record<string, unknown>
  const bodies: string[] = []
  const get = async (path: string, method = 'GET', e = wenv) => {
    const r = await worker.fetch(new Request(`https://id.bento.page${path}`, { method, ...(method === 'POST' ? { body: '{}' } : {}) }), e as never)
    const t = await r.text(); bodies.push(t)
    return { r, t }
  }
  const hdr = (r: Response) => r.headers.get('access-control-allow-origin') === '*' && r.headers.get('x-content-type-options') === 'nosniff' && /default-src 'none'/.test(r.headers.get('content-security-policy') ?? '') && r.headers.get('x-frame-options') === 'DENY'
  const c = await get(LOG_ROUTES.checkpoint)
  const latest = (await op({ op: 'checkpoint' })).j.note
  ok(c.r.status === 200 && c.t === latest && c.r.headers.get('content-type') === 'text/plain; charset=utf-8' && c.r.headers.get('cache-control') === 'max-age=60' && hdr(c.r), 'routes: GET /v1/log/checkpoint is the latest checkpoint with its cosignatures, text/plain, max-age=60, CORS *, nosniff, CSP')
  const sz = Number(latest.split('\n')[1])
  const a = await get(`${LOG_ROUTES.checkpoint}/${sz}`), a1 = await get(`${LOG_ROUTES.checkpoint}/1`)
  ok(a.r.status === 200 && a.t === latest && a1.r.status === 200 && a1.t.split('\n')[1] === '1' && hdr(a.r), 'routes: GET /v1/log/checkpoint/<size> answers an archived checkpoint')
  const miss = await Promise.all(['/2', '/0', '/01', '/x', '/1/', '/9999999999999'].map((s) => get(LOG_ROUTES.checkpoint + s)))
  ok(miss.every((m) => m.r.status === 404), 'routes: a size never checkpointed, zero, a leading zero, not a number or too long answers 404')
  const inf = await get(LOG_ROUTES.info)
  const ij = JSON.parse(inf.t)
  ok(inf.r.status === 200 && hdr(inf.r) && ij.origin === ORIGIN && ij.logKey === logVkey && ij.vrfPub === b64uEnc(publicKey(vrfSk)) && ij.minCountersignAt === FLOOR && Array.isArray(ij.witnesses) && typeof ij.genesis === 'string' &&
    Object.keys(ij).sort().join() === 'genesis,logKey,minCountersignAt,origin,storedIn,vrfPub,witnesses', 'routes: GET /v1/log/info is {origin, logKey, vrfPub, minCountersignAt, witnesses, genesis, storedIn} and nothing more')
  const others = await Promise.all(['/v1/log/', '/v1/log', '/v1/log/entries', '/v1/log/tile/0/000', '/v1/log/proof', '/v1/log/index', '/v1/log/leaf/0', '/v1/log/checkpoint/1/proof', '/v1/log/consistency'].map((pth) => get(pth)))
  ok(others.every((o) => o.r.status === 404 && o.r.headers.get('access-control-allow-origin') === null), 'routes: no other /v1/log path answers, and none with CORS (no entry, tile, proof or index route)')
  const before = await sizeNow()
  const posts = await Promise.all([LOG_ROUTES.checkpoint, LOG_ROUTES.info, `${LOG_ROUTES.checkpoint}/1`, '/v1/log/append'].map((pth) => get(pth, 'POST')))
  ok(posts.every((o) => o.r.status === 404) && (await sizeNow()) === before, 'routes: POST to any /v1/log path answers 404 and appends nothing')
  // a flood of public reads never keeps the log object busy (#1036 review): every write needs that object
  {
    let calls = 0
    const counted = { jurisdiction() { return this }, idFromName: (n: string) => n, get: (id: string) => ({ fetch: (u: string, i: RequestInit) => { calls++; return (id === 'log' ? log : (null as never)).fetch(new Request(u, i)) } }) }
    const fenv = { ROSTER_LOG: counted, LEDGER: ledgerNs } as Record<string, unknown>
    const l00 = charged
    const flood = []
    for (let i = 0; i < 40; i++) flood.push(await get(i % 2 ? LOG_ROUTES.info : LOG_ROUTES.checkpoint, 'GET', fenv))
    const first = calls
    ok(flood.every((f) => f.r.status === 200) && first === 2 && charged - l00 === 2 && flood.filter((_, i) => !(i % 2)).every((f) => f.t === flood[0].t),
      `routes: 40 GETs of the checkpoint and the info reach the log object ${first} times (once each per minute per isolate) and charge the per-IP budget ${charged - l00} times, all answered`)
    now += LOG_READS.ttlMs + 1
    await get(LOG_ROUTES.checkpoint, 'GET', fenv); await get(LOG_ROUTES.info, 'GET', fenv)
    ok(calls === first + 2, 'routes: a minute on, the checkpoint and the info are read from the log object again')
    const c0 = calls, l0 = charged
    for (let i = 0; i < 20; i++) await get(`${LOG_ROUTES.checkpoint}/1`, 'GET', fenv)
    ok(calls - c0 === 1 && charged - l0 === 1, `routes: 20 GETs of one archived checkpoint ask the log object ${calls - c0} time(s) and charge the per-IP budget ${charged - l0} time(s)`)
    // over the per-IP budget: what is kept still answers; anything else is refused before the log object is asked
    const c1 = calls; allow = false
    const kept = await Promise.all([`${LOG_ROUTES.checkpoint}/1`, LOG_ROUTES.info].map((x) => get(x, 'GET', fenv)))
    const over = await get(`${LOG_ROUTES.checkpoint}/7`, 'GET', fenv)
    now += LOG_READS.ttlMs + 1
    const lapsed = await Promise.all([LOG_ROUTES.checkpoint, LOG_ROUTES.info, `${LOG_ROUTES.checkpoint}/1`].map((x) => get(x, 'GET', fenv)))
    ok(kept.every((x) => x.r.status === 200) && over.r.status === 429 && lapsed.every((x) => x.r.status === 429) && calls === c1,
      'routes: over the per-IP budget, a read kept in the isolate still answers and any other (an unkept size, the checkpoint and info once lapsed) is 429 without asking the log object')
    allow = true
    // an archived checkpoint gains its cosignatures after it is first published, so it too is read again a minute on
    const n1 = `cp:${'1'.padStart(12, '0')}`, was = await st.storage.get(n1)
    const a0 = await get(`${LOG_ROUTES.checkpoint}/1`, 'GET', fenv)
    await st.storage.put(n1, `${was}— later cosignature\n`)
    now += LOG_READS.ttlMs + 1
    const a9 = await get(`${LOG_ROUTES.checkpoint}/1`, 'GET', fenv)
    await st.storage.put(n1, was)
    ok(a0.t === was && a9.t === `${was}— later cosignature\n`, 'routes: a cosignature added to an archived checkpoint is served within a minute')
    // a caller that goes away mid-read ends its own call to the log: no other reader may wait on it
    let calls2 = 0
    const hung = { jurisdiction() { return this }, idFromName: (n: string) => n, get: () => ({ fetch: (u: string, i: RequestInit) => (calls2++ ? log.fetch(new Request(u, i)) : new Promise<Response>(() => {})) }) }
    const henv = { ROSTER_LOG: hung, LEDGER: ledgerNs } as Record<string, unknown>
    void get(LOG_ROUTES.checkpoint, 'GET', henv).catch(() => null)
    await new Promise((r) => setTimeout(r, 20))
    const second = await Promise.race([get(LOG_ROUTES.checkpoint, 'GET', henv), new Promise<null>((r) => { setTimeout(() => r(null), 1000) })])
    ok(calls2 >= 1 && second?.r.status === 200, 'routes: a read whose caller never gets its answer holds no other reader up')
  }
  const pre = await worker.fetch(new Request(`https://id.bento.page${LOG_ROUTES.checkpoint}`, { method: 'OPTIONS' }), wenv as never)
  ok(pre.status === 204 && pre.headers.get('access-control-allow-methods') === 'GET, OPTIONS' && pre.headers.get('access-control-allow-origin') === '*', 'routes: a preflight is GET only, CORS *')
  const down = await get(LOG_ROUTES.checkpoint, 'GET', {})
  const drift = { jurisdiction() { return this }, idFromName: (n: string) => n, get: () => ({ fetch: (u: string, i: RequestInit) => new RosterLog(st as never, logEnv({ MIN_COUNTERSIGN_AT: String(FLOOR + 1) }) as never).fetch(new Request(u, i)) }) }
  const dr = await get(LOG_ROUTES.info, 'GET', { ROSTER_LOG: drift, LEDGER: ledgerNs })
  ok(down.r.status === 500 && dr.r.status === 500 && JSON.parse(dr.t).error === 'log' && !dr.t.includes('drift'), 'routes: no log binding, or a log in drift, answers 500 and names nothing inside')
  // write-only: no answer carries a leaf, an account index, or any stored hash but a published root
  const leaves = [...st.m].filter(([k]) => k.startsWith('leaf:')).map(([, v]) => v as string)
  const idxs = leaves.map((l) => l.split('.')[2]).filter((i) => i !== ZERO_IDX)
  const roots = new Set(bodies.flatMap((b) => b.split('\n').filter((_, i, a) => i === 2 && a[0] === ORIGIN)))
  const hashes = [...st.m].filter(([k]) => k.startsWith('node:')).map(([, v]) => v as string).filter((h) => !roots.has(h))
  const all = bodies.join('\n')
  ok(leaves.length > 10 && idxs.length > 5 && hashes.length > 10, 'write-only: the scan has leaves, indexes and hashes to look for')
  ok(!all.includes('rl1.') && leaves.every((l) => !all.includes(l)), 'write-only: no route answer carries a leaf')
  ok(idxs.every((i) => !all.includes(i)), 'write-only: no route answer carries an account index')
  ok(hashes.every((h) => !all.includes(h)), 'write-only: no route answer carries a tree hash other than a published root (no proof)')
}

// ---------- row 7: the minimum countersign date (floor.js) ----------
// The rip., rdel. and watt. rows run on the real objects in test-directory-roster.ts,
// test-directory-deletion.ts and test-directory-browsers.ts; inc. is signed here.
{
  const M = FLOOR
  const reads = [[String(M), M], [undefined, null], ['', null], ['0' + M, null], [String(M) + '.5', null], ['-1', null], [' ' + M, null], ['99999999999999999', null]] as const
  ok(reads.every(([v, want]) => { try { return floorOf({ MIN_COUNTERSIGN_AT: v }) === want } catch { return want === null } }), 'floor: MIN_COUNTERSIGN_AT reads only as a plain positive integer; missing or anything else throws')
  const t = (...xs: number[]) => { try { floor({ MIN_COUNTERSIGN_AT: String(M) }, ...xs); return true } catch { return false } }
  ok(t(M) && t(M, M + 1) && !t(M - 1) && !t(M, M - 1) && !t(M + 1, NaN) && !t(M, null as never), 'floor: every time >= the floor, else it throws (a non-integer included)')
  const dk = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  // the floor is judged before the log is asked: a log that takes anything, for the rows that sign
  const anyLog = { jurisdiction() { return this }, idFromName: (n: string) => n, get: () => ({ fetch: async () => Response.json({ index: 1, size: 2 }) }) }
  const denv = { DIR_KID: 'dir-1', DIR_KEY_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', dk.privateKey)), MIN_COUNTERSIGN_AT: String(M), ROSTER_LOG: anyLog }
  const sign = (x: { from: number; to: number | null; issuedAt: number }) => signIncident(denv, { id: 'inc-floor', ...x }).then((r: { inc: string }) => r.inc, () => null)
  ok((await sign({ from: M - 1, to: null, issuedAt: M })) === null, 'floor: inc. with from at MIN - 1 is never signed')
  ok((await sign({ from: M, to: null, issuedAt: M - 1 })) === null, 'floor: inc. issued at MIN - 1 is never signed')
  ok((await sign({ from: M, to: M - 1, issuedAt: M })) === null, 'floor: inc. with to at MIN - 1 is never signed (from and issuedAt at MIN)')
  ok(/^inc\.inc-floor\./.test(String(await sign({ from: M, to: null, issuedAt: M }))) && /^inc\.inc-floor\./.test(String(await sign({ from: M, to: M, issuedAt: M }))), 'floor: inc. exactly at MIN signs, to null passing as the open sentinel')
  ok((await signIncident({ ...denv, MIN_COUNTERSIGN_AT: undefined }, { id: 'inc-floor', from: M, to: null, issuedAt: M }).then(() => 'signed', () => null)) === null, 'floor: inc. with MIN_COUNTERSIGN_AT missing is never signed (fail closed)')
  // an incident record the lever issues is logged (i) before it is signed; with the log down it is never signed
  let logDown = false
  const ns = { jurisdiction() { return this }, idFromName: (n: string) => n, get: () => ({ fetch: (u: string, i: RequestInit) => { if (logDown) throw new TypeError('down'); return log.fetch(new Request(u, i)) } }) }
  const lenv = { ...denv, ROSTER_LOG: ns }
  now += MINUTE
  const before = await sizeNow()
  logDown = true
  const refused = await signIncident(lenv, { id: 'inc-log', from: now - HOUR, to: null, issuedAt: now }).then(() => 'signed', (e: Error) => e.name)
  logDown = false
  ok(refused === 'LogError' && (await sizeNow()) === before, 'incident: with the log down a lever record is never signed (LogError), nothing appended')
  const signed = await signIncident(lenv, { id: 'inc-log', from: now - HOUR, to: null, issuedAt: now })
  const il = parseLeaf((await st.storage.get(`leaf:${String(before).padStart(12, '0')}`)) as string)
  ok((await sizeNow()) === before + 1 && !!il && il.T === 'i' && il.idx === ZERO_IDX && il.t1 === now && il.commit === (await commitOf(new Uint8Array(0), signed.inc)), 'incident: a lever record appends one public i leaf (unsalted commit to the inc. text, issuedAt) before it is signed')
  // no record is signed without its leaf, whoever asks (#1046 review: the INCIDENTS variable's too); one dated in the past is refused by the log
  const quiet = await sizeNow()
  const past = await signIncident(lenv, { id: 'inc-var', from: now - 2 * HOUR, to: null, issuedAt: now - HOUR }).then(() => 'signed', (e: Error) => e.name)
  ok(past === 'LogError' && (await sizeNow()) === quiet, 'incident: a record issued an hour ago is never signed: the log refuses its leaf (backdated), nothing appended')
  const unbound = await signIncident({ ...denv, ROSTER_LOG: undefined }, { id: 'inc-var', from: now - HOUR, to: null, issuedAt: now }).then(() => 'signed', (e: Error) => e.name)
  ok(unbound === 'LogError', 'incident: with no log bound no record is signed (no signer path skips the log)')
}

// ---------- an account's append: the gate closed around it, bounded, its error kept out of the platform's callback ----------
{
  let inside = false, depth = 0, escaped = false
  const gate = async (f: () => Promise<void>) => { depth++; try { await f() } catch (e) { escaped = true; throw e } finally { depth-- } }
  const acct = store()
  const hungLog = { jurisdiction() { return this }, idFromName: (n: string) => n, get: () => ({ fetch: () => { inside = depth > 0; return new Promise<Response>(() => {}) } }) }
  const aenv = { ...logEnv(), ROSTER_LOG: hungLog }
  const gen = b64uEnc(new Uint8Array(32))
  const leaf = (state: unknown) => accountLeaf(aenv as never, state as never, 'gate@example.com', 'r', now, now, 'x', gen).then(() => null, (e: Error & { unreachable?: boolean }) => e)
  const realTimeout = globalThis.setTimeout
  let waited = -1
  globalThis.setTimeout = ((f: () => void, ms?: number) => { if (ms === LOG_LIMITS.APPEND_TIMEOUT_MS) { waited = ms; return realTimeout(f, 5) } return realTimeout(f, ms) }) as never
  const e1 = await Promise.race([leaf({ storage: acct.storage, blockConcurrencyWhile: gate }), new Promise<null>((r) => { realTimeout(() => r(null), 1500) })])
  globalThis.setTimeout = realTimeout
  ok(inside && !escaped && e1?.name === 'LogError' && e1.unreachable === true && waited > 0 && waited < 30_000,
    'append: the call to the log runs with the account gate closed; a log that never answers ends it as unreachable within the limit, and nothing is thrown inside the gate (it would reset the object)')
  inside = false
  const e2 = await Promise.race([leaf({ storage: acct.storage }), new Promise<null>((r) => { realTimeout(() => r(null), 500) })])
  ok(e2?.name === 'LogError' && !inside, 'append: with no way to close the gate the log is not called at all')
}

Date.now = realNow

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
