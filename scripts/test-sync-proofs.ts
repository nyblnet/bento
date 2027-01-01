#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Presence proofs: the member-key proof (kernel/src/sync/keyproof.ts), the
// bento/id identity proof (kernel/src/sync/idproof.ts), and their wiring in
// SyncSession (kernel/src/sync/session.ts).
//
//   node scripts/test-sync-proofs.ts
//
// Most rows judge the rules directly: KeyProofs and IdProofs with an injected
// clock, fed beats the rig signs itself (its own proof text and nonce, built
// here, never borrowed from the module under test). A few rows drive real
// SyncSessions for the wiring: frames reach a session through an in-memory
// channel the rig delivers to, and what a session sends is read off that
// channel and judged by the rules above. No frame passes from one session to
// another, and no row waits for time to pass: Date.now is the rig's clock, and
// "until the session is idle" is read off the session's own queues.
//
// Races are made, not hoped for: crypto.subtle.verify and digest are wrapped,
// so a row can act at the exact moment a verdict or a hash is in flight.
//
// Every refusal row has a control beside it that the same path accepts.

// ---- the environment: a clock, timers, a channel, crypto hooks ---------------
let NOW = 1_900_000_000_000
Date.now = () => NOW
const listeners: Record<string, Array<() => void>> = {};
(globalThis as unknown as { window: unknown }).window = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: number) => clearTimeout(h),
  // no heartbeat: a row beats when it means to, and no sweep runs behind it
  setInterval: () => 0,
  clearInterval: () => {},
  addEventListener: (ev: string, fn: () => void) => { (listeners[ev] ??= []).push(fn) },
};
(globalThis as unknown as { document: unknown }).document = { hidden: false, addEventListener: () => {} };
(globalThis as unknown as { WebSocket: unknown }).WebSocket = class {
  readyState = 0; onopen = null; onmessage = null; onclose = null; onerror = null
  addEventListener() {} send() {} close() {}
}
// the session's same-machine transport, in memory: what it posts is recorded, and
// only the rig delivers
type Frame = Record<string, unknown>
const chans = new Map<string, Set<FakeChannel>>()
const posted: Array<{ ch: string; f: Frame }> = []
class FakeChannel {
  onmessage: ((ev: { data: unknown }) => void) | null = null
  readonly name: string
  constructor(name: string) { this.name = name; if (!chans.has(name)) chans.set(name, new Set()); chans.get(name)!.add(this) }
  postMessage(d: unknown) { posted.push({ ch: this.name, f: JSON.parse(JSON.stringify(d)) }) }
  close() { chans.get(this.name)?.delete(this) }
}
(globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel = FakeChannel
// crypto hooks: run something at the moment a verify or a digest starts
const subtle = crypto.subtle
const realVerify = subtle.verify.bind(subtle), realDigest = subtle.digest.bind(subtle)
let onVerify: ((text: string) => void | Promise<void>) | null = null
let onDigest: (() => void) | null = null
const td = new TextDecoder()
const asText = (d: unknown) => td.decode(d instanceof Uint8Array ? d : new Uint8Array(d as ArrayBuffer));
(subtle as unknown as { verify: unknown }).verify = async (...a: Parameters<SubtleCrypto['verify']>) => {
  const h = onVerify
  if (h) await h(asText(a[3]))
  return realVerify(...a)
};
(subtle as unknown as { digest: unknown }).digest = (...a: Parameters<SubtleCrypto['digest']>) => {
  const h = onDigest
  if (h) { onDigest = null; h() }
  return realDigest(...a)
}

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const { Store } = await import('../slides/src/store.ts')
const { SyncSession } = await import('../slides/src/sync/session.ts')
const KS = (await import('../kernel/src/sync/session.ts')).SyncSession as unknown as { ID_SIGN_TIMEOUT_MS: number; ID_ANSWER_COOLDOWN_MS: number; ID_REFRESH_MS: number }
const { newDoc } = await import('../slides/src/model.ts')
const { SYNC_V } = await import('../kernel/src/sync/crdt.ts')
const { mintCollab, mintInvite, deviceIdentity, OnlineTransport, joinFromDoc, disconnectOnline } = await import('../kernel/src/sync/online.ts')
const { signProof, verifyProof, roomIdOf, PROOF_SKEW_MS, KeyProofs } = await import('../kernel/src/sync/keyproof.ts')
const { IdProofs, proofHash, idNonce, idProveText, ID_RESEND_WINDOW_MS, ID_ASK_RETRY_MS, ID_MAX_PROOFS } = await import('../kernel/src/sync/idproof.ts')
const { PROOF_MAX_BYTES } = await import('../kernel/src/identity.ts')
const { setTypedName } = await import('../kernel/src/author.ts')
const RB = await import('./lib/roster-build.ts')
const { sha256b64u, signStatement, payloadMatchesPurpose } = await import('../kernel/src/statements.ts')
const { buildDeviceCert, buildWatt } = await import('../kernel/src/devices.ts')
const { createProofResolver } = await import('../kernel/src/identityport.ts')

let failures = 0, checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const H = (s: string) => console.log(`\n=== ${s} ===`)
const tick = () => new Promise<void>((r) => setImmediate(r))
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// ---- keys, signatures and proof texts, built here ---------------------------
const te = new TextEncoder()
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url')
const ALG = { name: 'ECDSA', hash: 'SHA-256' } as const
type Key = { pub: string; key: CryptoKey }
async function keypair(): Promise<Key> {
  const kp = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  return { key: kp.privateKey, pub: b64u(new Uint8Array(await subtle.exportKey('raw', kp.publicKey))) }
}
const sign = async (k: { key: CryptoKey }, text: string) => b64u(new Uint8Array(await subtle.sign(ALG, k.key, te.encode(text))))
const verifyBy = async (pub: string, text: string, sig: string) => {
  const key = await subtle.importKey('raw', Buffer.from(pub, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  return realVerify(ALG, key, Buffer.from(sig, 'base64url'), te.encode(text))
}
const presText = (room: string, actor: string, pub: string, t: number) => `pres.v1.${room}.${actor}.${pub}.${t}`
const kpBy = async (k: Key, room: string, actor: string, pub: string, t: number) => ({ t, g: await sign(k, presText(room, actor, pub, t)) })
const nonceOf = async (room: string, actor: string, idk: string, idh: string, t: number) =>
  b64u(new Uint8Array(await realDigest('SHA-256', te.encode(`idpres.v1.${room}.${actor}.${idk}.${idh}.${t}`))).slice(0, 16))
const ikText = async (room: string, actor: string, idk: string, idh: string, t: number) => `prove.${await nonceOf(room, actor, idk, idh, t)}.${room}`
const ikBy = async (k: Key, room: string, actor: string, idk: string, idh: string, t: number) => ({ t, g: await sign(k, await ikText(room, actor, idk, idh, t)) })
const junkSig = () => b64u(crypto.getRandomValues(new Uint8Array(64)))

// ---- the room, and the identity proofs --------------------------------------
const collab = await mintCollab()
const room = roomIdOf(collab.room)!
const invite = await mintInvite(collab.ownerPriv, 'writer')
const chainA = await RB.chainOf([{ members: [['pk', 'pk1']], req: RB.T, rip: RB.T }])
const chainB = await RB.chainOf([{ members: [['pk', 'pk3']], req: RB.T, rip: RB.T, address: 'bob@example.com' }])
async function proofFor(chain: unknown[], dev: { pub: string }, signer: string, address: string) {
  const ceremonyAt = RB.NOW - 2 * RB.H
  const cert = buildDeviceCert({ kind: 'wdev', devicePub: dev.pub, consentPub: null, kx: (await RB.ecdsa('device/kx1')).pub,
    address, rosHash: await sha256b64u((chain as Array<{ ros: string }>).at(-1)!.ros), label: 'a browser', via: 'passkey', ceremonyAt, dirNonce: RB.nonce(90) })
  const watt = buildWatt({ certHash: await sha256b64u(cert), ob: 1, mb: 0, loggedAt: ceremonyAt, expires: ceremonyAt + 24 * RB.H, kid: 'dir-1' })
  return { device: { cert, signer: RB.pubOf(signer), watt, wattSig: await signStatement(RB.K.dir1.key, watt), assertion: await RB.assertion(signer, cert) }, chain: JSON.parse(JSON.stringify(chain)) }
}
const WA = await RB.ecdsa('device/w1'), WB = await RB.ecdsa('device/w2'), WC = await RB.ecdsa('device/w3')
const proofA = await proofFor(chainA, WA, 'pk1', RB.ADDRESS)
const proofB = await proofFor(chainB, WB, 'pk3', 'bob@example.com')
const proofC = await proofFor(chainA, WC, 'pk1', RB.ADDRESS)
const hashOf = async (p: unknown) => b64u(new Uint8Array(await realDigest('SHA-256', te.encode(JSON.stringify(p)))))
const hashA = await hashOf(proofA), hashB = await hashOf(proofB), hashC = await hashOf(proofC)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// =============================================================================
H('keyproof: what a proof binds')
{
  ok(room === collab.room.split('/').filter(Boolean).pop() && room.startsWith('w') && roomIdOf(`${collab.room}?x=1`) === room &&
    roomIdOf('wss://h/r/bad.id') === null && roomIdOf(undefined) === null, "kp: the room id is the room's last path segment, and only a plain one")
  const X = await keypair(), Y = await keypair()
  let clock = NOW
  const k = new KeyProofs(() => clock)
  await k.accept('a', room, X.pub, await kpBy(X, room, 'a', X.pub, clock))
  ok(k.proven('a', X.pub), 'kp control: a proof by the key it names, over the documented text, is proven')
  ok(!k.proven('a', Y.pub), 'kp: proven for the key it named, never another')
  ok(!k.proven('nobody', X.pub), 'kp: an actor never seen is not proven')
  const sp = await signProof(X.key, room, 'a', X.pub, 7)
  ok(sp.t === 7 && await verifyBy(X.pub, presText(room, 'a', X.pub, 7), sp.g), 'kp: signProof signs pres.v1.<room>.<actor>.<pub>.<t>')
  await k.accept('bad', room, X.pub, { t: clock, g: junkSig() })
  ok(!k.proven('bad', X.pub), 'kp: a bad signature is not proven')
  await k.accept('other', room, X.pub, await kpBy(X, room, 'a', X.pub, clock + 1))
  ok(!k.proven('other', X.pub), "kp: one actor's proof under another actor is not proven")
  await k.accept('room', room, X.pub, await kpBy(X, 'wAnotherRoom', 'room', X.pub, clock))
  ok(!k.proven('room', X.pub), 'kp: a proof for another room is not proven')
  await k.accept('forge', room, Y.pub, await kpBy(X, room, 'forge', Y.pub, clock))
  ok(!k.proven('forge', Y.pub), "kp: a proof by one key naming another's is not proven")
  await k.accept('noroom', null, X.pub, await kpBy(X, room, 'noroom', X.pub, clock))
  ok(!k.proven('noroom', X.pub), 'kp: no room, nothing proven')
  ok(!(await verifyProof({ t: 0, g: (await kpBy(X, room, 'z', X.pub, 0)).g }, room, 'z', X.pub)) &&
    !(await verifyProof({ t: 1.5, g: junkSig() }, room, 'z', X.pub)) && !(await verifyProof({ t: clock, g: 'AA' }, room, 'z', X.pub)) &&
    !(await verifyProof(await kpBy(X, room, 'z', 'not-a-key', clock), room, 'z', 'not-a-key')) && !(await verifyProof(null, room, 'z', X.pub)),
  'kp: verifyProof refuses a t of 0 or a fraction, a short signature, a malformed key and no proof')
  ok(await verifyProof(await kpBy(X, room, 'z', X.pub, clock), room, 'z', X.pub), 'kp control: verifyProof takes a good one')
}

H('keyproof: freshness and order')
{
  const Y = await keypair(), Z = await keypair()
  let clock = NOW
  const k = new KeyProofs(() => clock)
  const at = async (actor: string, t: number) => { await k.accept(actor, room, Y.pub, await kpBy(Y, room, actor, Y.pub, t)); return k.proven(actor, Y.pub) }
  ok(await at('s1', clock - PROOF_SKEW_MS) && await at('s2', clock + PROOF_SKEW_MS), 'kp control: a timestamp exactly at the skew, either way, is proven')
  ok(!(await at('s3', clock - PROOF_SKEW_MS - 1)), 'kp: a timestamp past the skew behind is not proven')
  ok(!(await at('s4', clock + PROOF_SKEW_MS + 1)), 'kp: a timestamp past the skew ahead is not proven')
  const t0 = clock
  ok(await at('c', t0), 'kp control: proven')
  ok(!(await at('c', t0)), 'kp: the same timestamp again is not proven')
  ok(await at('c', t0 + 2), 'kp control: a later one is')
  ok(!(await at('c', t0 + 1)), 'kp: an earlier timestamp is not proven')
  ok(await at('c', t0 + 3), 'kp control: and back with the next')
  await k.accept('c', room, Y.pub, { t: t0 + 4, g: junkSig() })
  ok(!k.proven('c', Y.pub), 'kp: a beat with a bad proof ends an earlier proof')
  ok(await at('c', t0 + 5), 'kp control: proven again')
  await k.accept('c', room, Y.pub, undefined)
  ok(!k.proven('c', Y.pub), 'kp: a beat with no proof ends an earlier proof')
  ok(await at('c', t0 + 6), 'kp control: proven again')
  await k.accept('c', room, undefined, undefined)
  ok(!k.proven('c', Y.pub), 'kp: a beat that drops the pub ends it')
  ok(await at('c', t0 + 7), 'kp control: proven again')
  await k.accept('c', room, Z.pub, await kpBy(Z, room, 'c', Z.pub, t0 + 8))
  ok(k.proven('c', Z.pub) && !k.proven('c', Y.pub), 'kp: a proven switch of key: only the new key is proven')
  // a beat judged later never overtakes one judged earlier
  const q1 = k.accept('q', room, Y.pub, await kpBy(Y, room, 'q', Y.pub, t0))
  const q2 = k.accept('q', room, Y.pub, undefined)
  await Promise.all([q1, q2])
  ok(!k.proven('q', Y.pub), 'kp: an unsigned beat right behind a signed one is judged after it')
  ok(await at('q', t0 + 1), 'kp control: the next signed beat proves it')
  // leaving
  k.drop('q')
  ok(!k.proven('q', Y.pub), 'kp: a dropped actor is not proven')
  ok(!(await at('q', t0 + 1)), 'kp: its last proof again after the drop is not proven')
  ok(await at('q', t0 + 2), 'kp control: a newer one is')
}

H('keyproof: revocation')
{
  const V = await keypair()
  let clock = NOW
  const k = new KeyProofs(() => clock), other = new KeyProofs(() => clock)
  const beat = async (kk: InstanceType<typeof KeyProofs>, t: number) => { await kk.accept('v', room, V.pub, await kpBy(V, room, 'v', V.pub, t)); return kk.proven('v', V.pub) }
  ok(await beat(k, clock), 'kp control: proven')
  k.revoke(V.pub)
  ok(!k.proven('v', V.pub) && k.isRevoked(V.pub), 'kp: a revocation ends it')
  ok(!(await beat(k, clock + 1)), 'kp: a fresh proof after the revocation is not proven')
  ok(await beat(other, clock + 1), 'kp control: a session that saw no revocation proves it')
  // a revocation that lands while the proof is being verified
  const T = await keypair()
  const judge = async (mid: boolean) => {
    const kk = new KeyProofs(() => clock)
    let fired = false
    if (mid) onVerify = () => { onVerify = null; fired = true; kk.revoke(T.pub) }
    await kk.accept('tv', room, T.pub, await kpBy(T, room, 'tv', T.pub, clock))
    onVerify = null
    return { proven: kk.proven('tv', T.pub), fired }
  }
  ok((await judge(false)).proven, 'kp control: the same beat, nothing revoked, is proven')
  const mid = await judge(true)
  ok(mid.fired && !mid.proven, 'kp: a key revoked while its proof was being verified is not proven')
  // by room
  {
    const r = new KeyProofs(() => clock), in2 = 'wRoomTwo', say = async (where: string, t: number) => { await r.accept('v', where, V.pub, await kpBy(V, where, 'v', V.pub, t)); return r.proven('v', V.pub) }
    ok(await say(room, clock), 'kp control: proven in the first room')
    r.revoke(V.pub, room)
    ok(!r.proven('v', V.pub) && !(await say(room, clock + 1)) && r.isRevoked(V.pub, room) && !r.isRevoked(V.pub, in2), 'kp: revoked in a room: not proven there again')
    ok(await say(in2, clock + 2), 'kp: in another room the same key proves itself')
    r.revoke(V.pub, room)
    ok(r.proven('v', V.pub), 'kp: the revocation said once more for the first room leaves that as it is')
    ok(!(await say(room, clock + 3)), 'kp: and back in the first room it is still revoked')
    r.revoke(V.pub, in2)
    ok(!(await say(in2, clock + 4)), 'kp: revoked in the second as well')
    const all = new KeyProofs(() => clock)
    all.revoke(V.pub); await all.accept('v', in2, V.pub, await kpBy(V, in2, 'v', V.pub, clock))
    ok(!all.proven('v', V.pub) && all.isRevoked(V.pub, in2), 'kp: a revocation that names no room counts in every one')
  }
  // a new document forgets revocations
  k.reset()
  ok(!k.isRevoked(V.pub) && await beat(k, clock + 2), 'kp: reset (another document) forgets the revocation')
}

// =============================================================================
H('idproof: what a possession proof binds')
{
  ok(await proofHash(proofA) === hashA, 'id: idh = base64url(sha256(the proof JSON))')
  const big = JSON.parse(JSON.stringify(proofB))
  big.device.cert += 'x'.repeat(PROOF_MAX_BYTES)
  ok(await proofHash(big) === null && await proofHash({ chain: [] }) === null, 'id: a proof over PROOF_MAX_BYTES, or not proof-shaped, has no hash')
  ok(idProveText(await idNonce(room, 'a', WA.pub, hashA, 5), room) === await ikText(room, 'a', WA.pub, hashA, 5), 'id: the signed text is prove.<nonce(room, actor, idk, idh, t)>.<room>')
  let clock = NOW
  const ids = new IdProofs(() => clock)
  let seen: [boolean, string | null] = [false, 'unset']
  await ids.accept('a', room, { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WA, room, 'a', WA.pub, hashA, clock) }, (c, q) => { seen = [c, q] })
  const p = ids.peer('a')
  ok(ids.proven('a', WA.pub) && !!p && p.pub === WA.pub && same(p.proof, proofA), 'id control: proven, with the key and the proof held')
  ok(seen[0] === true && seen[1] === null, 'id control: the verdict says it changed, and asks nothing (the proof is held)')
  ok(!ids.proven('a', WB.pub), 'id: proven for its own key only')
  const refused = async (actor: string, f: Record<string, unknown>) => { await ids.accept(actor, room, f); return !ids.proven(actor, f.idk as string) && ids.peer(actor) === null }
  ok(await refused('bad', { idk: WA.pub, idh: hashA, idp: proofA, ik: { t: clock, g: junkSig() } }), 'id: a bad signature is unproven')
  ok(await refused('other', { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WA, room, 'a', WA.pub, hashA, clock + 1) }), "id: one actor's ik under another actor is unproven")
  ok(await refused('hash', { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WA, room, 'hash', WA.pub, hashB, clock) }), 'id: an ik made for another proof hash is unproven')
  ok(await refused('room', { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WA, 'wAnotherRoom', 'room', WA.pub, hashA, clock) }), 'id: an ik for another room is unproven')
  ok(await refused('forge', { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WB, room, 'forge', WA.pub, hashA, clock) }), "id: an ik by one key naming another's is unproven")
  ok(await refused('claim', { idk: WA.pub, idh: hashA, idp: proofA }), 'id: a key and a proof with no ik are unproven')
  await ids.accept('noroom', null, { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WA, room, 'noroom', WA.pub, hashA, clock) })
  ok(!ids.proven('noroom', WA.pub), 'id: no room, nothing proven')
  // a proof is kept only under its OWN hash, and only the one the beat names
  let ask: string | null = null
  await ids.accept('mis', room, { idk: WB.pub, idh: hashB, idp: proofA, ik: await ikBy(WB, room, 'mis', WB.pub, hashB, clock) }, (_c, q) => { ask = q })
  ok(ids.proven('mis', WB.pub) && ids.peer('mis') === null, 'id: a proof whose own hash is not the idh is not kept')
  ok(ask === hashB, 'id: …and the verdict asks for the one named')
  await ids.accept('swap', room, { idk: WB.pub, idh: hashA, idp: proofA, ik: await ikBy(WB, room, 'swap', WB.pub, hashA, clock) })
  ok(ids.peer('swap')?.pub === WB.pub && same(ids.peer('swap')!.proof, proofA), "id control: B's own key with Alice's proof is held as given (the resolver binds the key)")
}

H('idproof: freshness, continuity and leaving')
{
  let clock = NOW
  const ids = new IdProofs(() => clock)
  const beat = async (actor: string, f: Record<string, unknown>) => { await ids.accept(actor, room, f); return ids.proven(actor, WB.pub) }
  const ikAt = (actor: string, t: number) => ikBy(WB, room, actor, WB.pub, hashB, t)
  ok(await beat('s1', { idk: WB.pub, idh: hashB, ik: await ikAt('s1', clock - PROOF_SKEW_MS) }) &&
    await beat('s2', { idk: WB.pub, idh: hashB, ik: await ikAt('s2', clock + PROOF_SKEW_MS) }), 'id control: an ik exactly at the skew, either way, is proven')
  ok(!(await beat('s3', { idk: WB.pub, idh: hashB, ik: await ikAt('s3', clock - PROOF_SKEW_MS - 1) })), 'id: an ik past the skew behind is unproven')
  ok(!(await beat('s4', { idk: WB.pub, idh: hashB, ik: await ikAt('s4', clock + PROOF_SKEW_MS + 1) })), 'id: an ik past the skew ahead is unproven')
  const t0 = clock
  const ik0 = await ikAt('c', t0)
  ok(await beat('c', { idk: WB.pub, idh: hashB, idp: proofB, ik: ik0 }), 'id control: proven')
  ok(await beat('c', { idk: WB.pub, idh: hashB, ik: ik0 }) && ids.peer('c') !== null, 'id: the same ik re-sent (hash only) stays proven')
  {
    const ikr = await ikAt('r', t0)
    ok(await beat('r', { idk: WB.pub, idh: hashB, idp: proofB, ik: ikr }), 'id control: proven')
    await ids.accept('r', room, { idk: WB.pub, idh: hashA, ik: ikr })
    const otherHash = ids.proven('r', WB.pub)
    await ids.accept('r', room, { idk: WB.pub, idh: hashB, ik: ikr })
    await ids.accept('r', room, { idk: WA.pub, idh: hashB, ik: ikr })
    ok(!otherHash && !ids.proven('r', WA.pub), 'id: the same ik re-sent naming another proof hash, or another key, is unproven')
  }
  ok(!(await beat('c', { idk: WB.pub, idh: hashB, ik: await ikAt('c', t0) })), 'id: another signature with the same t is unproven')
  ok(!(await beat('c', { idk: WB.pub, idh: hashB, ik: await ikAt('c', t0 - 1000) })), 'id: an older ik is unproven')
  ok(await beat('c', { idk: WB.pub, idh: hashB, ik: await ikAt('c', t0 + 10) }), 'id control: a newer one proves it again')
  ok(!(await beat('c', { idk: WB.pub, idh: hashB })) && ids.peer('c') === null, 'id: a beat without ik ends it, and peer() gives nothing')
  ok(await beat('c', { idk: WB.pub, idh: hashB, ik: await ikAt('c', t0 + 20) }), 'id control: proven again')
  ok(!(await beat('c', {})) && ids.peer('c') === null, 'id: a beat with no identity fields ends it')
  ok(await beat('c', { idk: WB.pub, idh: hashB, ik: await ikAt('c', t0 + 30) }), 'id control: proven again')
  ok(!(await beat('c', { idk: 'not-a-key', idh: hashB, ik: await ikAt('c', t0 + 40) })) && ids.peer('c') === null, 'id: a beat naming a malformed key ends it')
  // the identical ik is taken again only within ID_RESEND_WINDOW_MS of first accepting it
  {
    const rs = new IdProofs(() => clock)
    const ik = await ikAt('rs', clock)
    await rs.accept('rs', room, { idk: WB.pub, idh: hashB, ik, idp: proofB })
    clock += ID_RESEND_WINDOW_MS
    await rs.accept('rs', room, { idk: WB.pub, idh: hashB, ik })
    ok(rs.proven('rs', WB.pub), 'id control: the same ik re-sent at the end of the resend window is proven')
    clock += 1
    await rs.accept('rs', room, { idk: WB.pub, idh: hashB, ik })
    ok(!rs.proven('rs', WB.pub), 'id: the same ik re-sent past the resend window (inside the skew) is unproven')
    clock = NOW
  }
  // leaving: only a strictly newer ik proves it again
  const tg = clock
  const ikg = await ikAt('g', tg)
  ok(await beat('g', { idk: WB.pub, idh: hashB, idp: proofB, ik: ikg }), 'id control: proven')
  await ids.drop('g')
  ok(!ids.proven('g', WB.pub) && ids.peer('g') === null, 'id: dropped: unproven')
  ok(!(await beat('g', { idk: WB.pub, idh: hashB, ik: ikg })), 'id: its last ik replayed after the drop is unproven')
  ok(await beat('g', { idk: WB.pub, idh: hashB, ik: await ikAt('g', tg + 1) }), 'id control: a strictly newer ik proves it again')
  // the drop is queued behind a beat still being verified (bye in the same tick)
  {
    const f2 = { idk: WB.pub, idh: hashB, idp: proofB, ik: await ikAt('f2', clock) }
    await Promise.all([ids.accept('f2', room, f2), ids.drop('f2')])
    ok(!(await beat('f2', f2)), 'id: a beat and its drop in one tick, then the beat replayed: unproven')
    ok(await beat('f2', { ...f2, ik: await ikAt('f2', clock + 1) }), 'id control: a strictly newer ik proves it again')
  }
  // a flood of new actors evicts nothing: a departed actor stays departed
  {
    const fv = { idk: WB.pub, idh: hashB, idp: proofB, ik: await ikAt('f1', clock) }
    ok(await beat('f1', fv), 'id control: the victim is proven')
    await ids.drop('f1')
    ok(!(await beat('f1', fv)), 'id control: its beat replayed after the drop is unproven')
    await Promise.all(Array.from({ length: 300 }, (_, i) => ids.accept(`junk${i}`, room, { idk: i % 2 ? 'x' : WA.pub, idh: hashA })))
    ok(!(await beat('f1', fv)) && ids.peer('f1') === null, 'id: after 300 unproven new actors, the replay still does not prove the departed actor')
  }
}

H('idproof: asks, held proofs, and reset')
{
  let clock = NOW
  const ids = new IdProofs(() => clock)
  const asked = async (actor: string, f: Record<string, unknown>) => { let q: string | null = 'none'; await ids.accept(actor, room, f, (_c, a) => { q = a }); return q }
  const ikAt = (actor: string, t: number) => ikBy(WB, room, actor, WB.pub, hashB, t)
  ok(await asked('q', { idk: WB.pub, idh: hashB, ik: await ikAt('q', clock) }) === hashB, 'id: a proven beat naming an unheld proof asks for it')
  ok(await asked('q', { idk: WB.pub, idh: hashB, ik: await ikAt('q', clock + 1) }) === null, 'id: the next proven beat inside ID_ASK_RETRY_MS asks nothing')
  clock += ID_ASK_RETRY_MS
  ok(await asked('q', { idk: WB.pub, idh: hashB, ik: await ikAt('q', clock) }) === hashB, 'id control: once ID_ASK_RETRY_MS has passed it asks again')
  clock = NOW
  ok(await asked('u1', { idk: WB.pub, idh: hashB }) === null, 'id: a beat with no ik makes no ask')
  ok(await asked('u2', { idk: WB.pub, idh: hashB, ik: { t: clock, g: junkSig() } }) === null, 'id: a beat whose ik fails makes no ask')
  // a proof that came on an unproven beat is not kept
  await ids.accept('n2', room, { idk: WB.pub, idh: hashB, idp: proofB })
  await ids.accept('n2', room, { idk: WB.pub, idh: hashB, ik: await ikAt('n2', clock) })
  ok(ids.proven('n2', WB.pub) && ids.peer('n2') === null, 'id: a proof sent with no possession proof was not kept')
  // proofs held are capped across actors
  const cap = new IdProofs(() => clock)
  for (let i = 0; i < ID_MAX_PROOFS + 6; i++) await cap.accept(`cap${i}`, room, { idk: WB.pub, idh: hashB, idp: proofB, ik: await ikAt(`cap${i}`, clock) })
  ok(cap.peer('cap0') === null && cap.proven('cap0', WB.pub), `id: past ${ID_MAX_PROOFS} proofs the oldest is dropped (the actor stays proven)`)
  ok(cap.peer(`cap${ID_MAX_PROOFS + 5}`) !== null, 'id control: the newest proof is held')
  // a verdict in flight when the open changes lands nowhere
  const judge = async (resetMid: boolean) => {
    const r = new IdProofs(() => clock)
    if (resetMid) onVerify = () => { onVerify = null; r.reset() }
    await r.accept('n1', room, { idk: WB.pub, idh: hashB, ik: await ikAt('n1', clock), idp: proofB })
    onVerify = null
    return r.proven('n1', WB.pub)
  }
  ok(await judge(false), 'id control: proven with no reset')
  ok(!(await judge(true)), 'id: reset while the ik was being verified: not proven in the new open')
}

H('idproof: while a beat is verified, readers see the previous verdict')
{
  let clock = NOW
  const ids = new IdProofs(() => clock)
  const t0 = clock - 1000
  await ids.accept('vw', room, { idk: WB.pub, idh: hashB, idp: proofB, ik: await ikBy(WB, room, 'vw', WB.pub, hashB, t0) })
  ok(ids.peer('vw') !== null, 'verdict control: proven')
  const mid: boolean[] = []
  for (let i = 1; i <= 3; i++) {
    const ik = await ikBy(WB, room, 'vw', WB.pub, hashB, t0 + i)
    onVerify = () => { mid.push(ids.peer('vw') !== null && ids.proven('vw', WB.pub)) }
    await ids.accept('vw', room, { idk: WB.pub, idh: hashB, ik })
    onVerify = null
  }
  ok(mid.length === 3 && mid.every(Boolean), `verdict: while the same key's next beat is verified, the identity stays proven (${mid.join(',')})`)
  const sw: boolean[] = []
  onVerify = () => { sw.push(ids.proven('vw', WA.pub) || ids.peer('vw')?.pub === WA.pub) }
  await ids.accept('vw', room, { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(WA, room, 'vw', WA.pub, hashA, t0 + 10) })
  onVerify = null
  ok(sw.length === 1 && !sw[0], 'verdict: a beat naming another key: that key reads unproven until its verdict')
  ok(ids.proven('vw', WA.pub) && ids.peer('vw')?.pub === WA.pub && !ids.proven('vw', WB.pub), 'verdict control: after its verdict the new key is proven, the old one no longer')
  // a swap to another key whose ik a THIRD key signed
  const forger = await keypair()
  const fx = new IdProofs(() => clock)
  await fx.accept('vf', room, { idk: WB.pub, idh: hashB, idp: proofB, ik: await ikBy(WB, room, 'vf', WB.pub, hashB, t0) })
  ok(fx.peer('vf')?.pub === WB.pub, 'verdict control: the first key is proven')
  const fs: boolean[] = []
  onVerify = () => { fs.push(fx.proven('vf', WA.pub) || fx.peer('vf')?.pub === WA.pub) }
  await fx.accept('vf', room, { idk: WA.pub, idh: hashA, idp: proofA, ik: await ikBy(forger, room, 'vf', WA.pub, hashA, t0 + 1) })
  onVerify = null
  ok(fs.length === 1 && !fs[0], 'verdict: a key swapped in with a forged ik never reads proven while it is verified')
  ok(fx.peer('vf') === null && !fx.proven('vf', WA.pub) && !fx.proven('vf', WB.pub), 'verdict: after a forged swap is judged, nobody is proven (the first key ended too)')
}

// =============================================================================
// SyncSession wiring. A session's channel is `bento-sync-<docId>`; deliver() hands
// it a frame as its transport would, and sent() reads what it posted.
type Session = InstanceType<typeof SyncSession>
const docIdOf = (S: Session) => (S as unknown as { docId: string }).docId
function deliver(S: Session, f: Frame) {
  for (const ch of chans.get(`bento-sync-${docIdOf(S)}`) ?? []) ch.onmessage?.({ data: { pv: SYNC_V, ...f } })
}
const mark = () => posted.length
const sent = (S: Session, from = 0, t?: string) => posted.slice(from).map((x) => x.f).filter((f) => f.a === S.actor && (!t || f.t === t))
const beats = (S: Session, from = 0) => sent(S, from).filter((f) => f.t === 'p' || f.t === 'hello')
const hasId = (f: Frame) => 'idp' in f || 'idh' in f || 'idk' in f || 'ik' in f
const busy = (S: Session) => {
  const x = S as unknown as { presPending: number; proofs: { queues: Map<unknown, unknown> }; ids: { queues: Map<unknown, unknown> } }
  return x.presPending > 0 || x.proofs.queues.size > 0 || x.ids.queues.size > 0
}
/** until `pred` holds; false when `cap` ms pass first */
async function until(pred: () => boolean, cap = 2000): Promise<boolean> {
  const end = performance.now() + cap
  while (!pred()) { if (performance.now() > end) return false; await tick() }
  return true
}
/** until every session named has nothing in flight; false when `cap` ms pass first */
async function idle(ss: Session[], cap = 500): Promise<boolean> {
  const end = performance.now() + cap
  for (;;) {
    await tick()
    if (!ss.some(busy)) { await tick(); if (!ss.some(busy)) return true }
    if (performance.now() > end) return false
  }
}
const pres = (pub?: string, extra: Record<string, unknown> = {}) => ({ name: 'X', color: '#8FA3BF', slide: 's1', sel: [], ...(pub ? { pub } : {}), ...extra })

const base = newDoc()
let docN = 0
const docOf = (collabOf: Record<string, unknown>) => ({ ...JSON.parse(JSON.stringify(base)), docId: `rig-proofs-${++docN}`, collab: collabOf })
const readerCollab = { room: collab.room, key: collab.key, on: true, v: 2, owner: collab.owner, role: 'reader' }
const ownerDoc = docOf({ ...collab })
const memberDoc = docOf({ room: collab.room, key: collab.key, on: true, v: 2, owner: collab.owner, invite, role: 'writer' })
const member = await deviceIdentity(memberDoc.docId)
const readerDoc = docOf(readerCollab)
const so = new Store(ownerDoc), sr = new Store(readerDoc)
const O = new SyncSession(so), M = new SyncSession(new Store(memberDoc)), R = new SyncSession(sr)
await idle([O, M, R])

type Who = 'A' | 'B' | 'C'
const KEYS = { A: WA, B: WB, C: WC }, PROOFS = { A: proofA, B: proofB, C: proofC }
const ACCOUNTS = { A: 'g:' + 'A'.repeat(43), B: 'g:' + 'B'.repeat(43), C: 'g:' + 'A'.repeat(43) }
const EMAILS = { A: RB.ADDRESS, B: 'bob@example.com', C: RB.ADDRESS }
const newResolver = () => createProofResolver({ directoryKeys: RB.DIRECTORY_KEYS, rpId: RB.RP, origins: [RB.ORIGIN], consentRp: RB.CONSENT_RP, now: () => RB.NOW })
/** An agent the rig steers: whoami's answer, the signing key, gates, hooks. */
function mkAgent(who: Who | null = 'A', o: { proof?: boolean } = {}) {
  const st = {
    whoami: 0, sign: 0, resolve: 0, who, signer: who as Who | 'reauth' | 'nopub' | 'hang' | 'throw' | null, next: [] as Array<Who>,
    noAccount: false, whoGate: null as Promise<void> | null, signGate: null as Promise<void> | null,
    /** runs as whoami answers */
    onWhoami: null as (() => void) | null,
    resolver: newResolver(),
  }
  const agent = Object.freeze({
    contract: 1 as const,
    whoami: async () => {
      st.whoami++
      if (st.whoGate) { const g = st.whoGate; st.whoGate = null; await g }
      const w = st.who
      const h = st.onWhoami; st.onWhoami = null; h?.()
      return w ? { name: EMAILS[w], email: EMAILS[w], vouchedBy: 'id.bento.page', ...(st.noAccount ? {} : { accountPub: ACCOUNTS[w] }), devicePub: KEYS[w].pub, ...(o.proof === false ? {} : { proof: PROOFS[w] }) } : null
    },
    sign: async (purpose: string, payload: string) => {
      st.sign++
      if (st.signGate) { const g = st.signGate; st.signGate = null; await g }
      const s = st.next.shift() ?? st.signer
      if (s === 'hang') return new Promise(() => {})
      if (s === 'throw') throw new Error('agent gone')
      if (s === 'reauth') return { ok: false, reason: 'reauth' }
      if (!s || purpose !== 'prove' || !payloadMatchesPurpose('prove', payload)) return { ok: false, reason: 'purpose' }
      const k = KEYS[s === 'nopub' ? 'A' : s]
      const sig = await sign(k, payload)
      return s === 'nopub' ? { ok: true, sig } : { ok: true, sig, pub: k.pub }
    },
    resolve: async (q: unknown) => { st.resolve++; return st.resolver.resolve(q as never) },
  })
  return { agent, st }
}
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r }); return { p, open } }
const watcher = mkAgent('B')

H('session: receiving the member-key proof')
{
  const X = await keypair()
  deliver(R, { t: 'p', a: 'r-own', p: pres(X.pub), kp: await kpBy(X, room, 'r-own', X.pub, NOW) })
  await idle([R])
  ok(R.keyProven('r-own', X.pub), 'rx control: a beat proving its own key is proven')
  deliver(R, { t: 'hello', a: 'r-hello', vv: {}, p: pres(X.pub), kp: await kpBy(X, room, 'r-hello', X.pub, NOW) })
  deliver(R, { t: 'hello', a: 'r-hello-bad', vv: {}, p: pres(X.pub), kp: { t: NOW, g: junkSig() } })
  await idle([R])
  ok(R.keyProven('r-hello', X.pub) && !R.keyProven('r-hello-bad', X.pub), 'rx: a proof on hello is judged as on a beat')
  deliver(R, { t: 'p', a: 'r-nested', p: pres(X.pub, { kp: await kpBy(X, room, 'r-nested', X.pub, NOW) }) })
  await idle([R])
  ok(R.peers().some((p) => p.actor === 'r-nested') && !R.keyProven('r-nested', X.pub), 'rx: a valid proof inside p, none on the frame: present, not proven')
  ok(!R.peers().some((p) => 'kp' in p), 'rx: no peer record carries a proof field')
  deliver(R, { t: 'p', a: 'r-role', p: pres(collab.owner, { role: 'owner' }) })
  await idle([R])
  ok(R.peers().some((p) => p.actor === 'r-role' && p.pub === collab.owner) && !R.keyProven('r-role', collab.owner), "rx: role 'owner' with the owner's pub, unsigned: present (older shells keep working), not proven")
  deliver(R, { t: 'bye', a: 'r-own' })
  await idle([R])
  ok(!R.keyProven('r-own', X.pub) && !R.peers().some((p) => p.actor === 'r-own'), 'rx: after bye: gone and not proven')
  ok(R.keyProven('r-hello', X.pub), 'rx control: another actor with the same key is still proven')
  R.noteRevoked(X.pub)
  ok(!R.keyProven('r-hello', X.pub), 'rx: noteRevoked ends it')
  // the relay's revoked note, through the transport hook and through joinFromDoc's wiring
  const U = await keypair()
  let got = ''
  const tr = new OnlineTransport(collab.room, collab.key, readerDoc.docId, () => {}, {
    onSnap: () => {}, getSnapshot: () => R.snapshot(), onOpen: () => {}, onReady: () => false, onRevoked: (p: string) => { got = p },
  })
  await (tr as unknown as { onEnvelope(t: string): Promise<void> }).onEnvelope(JSON.stringify({ ctl: 'revoked', p: U.pub }))
  tr.close()
  ok(got === U.pub, "rx: the relay's revoked note reaches the transport's onRevoked")
  deliver(R, { t: 'p', a: 'r-u', p: pres(U.pub), kp: await kpBy(U, room, 'r-u', U.pub, NOW) })
  await idle([R])
  ok(R.keyProven('r-u', U.pub), 'rx control: proven')
  const jt = joinFromDoc(R, sr)
  ok(!!jt, 'rx control: joinFromDoc builds an online transport')
  await (jt as unknown as { onEnvelope(t: string): Promise<void> }).onEnvelope(JSON.stringify({ ctl: 'revoked', p: U.pub }))
  disconnectOnline(R)
  ok(!R.keyProven('r-u', U.pub), "rx: the joined transport's revoked note reaches the session")
}

H('session: receiving the identity proof')
{
  const idBeat = async (a: string, k: Key, idk: string, idh: string, t: number, extra: Record<string, unknown> = {}) =>
    ({ t: 'p', a, p: pres(), idk, idh, ik: await ikBy(k, room, a, idk, idh, t), ...extra })
  deliver(R, await idBeat('i-a', WA, WA.pub, hashA, NOW, { idp: proofA }))
  await idle([R])
  const pid = R.peerIdentity('i-a')
  ok(R.identityProven('i-a', WA.pub) && !!pid && pid.pub === WA.pub && same(pid.proof, proofA), 'rx control: proven, and peerIdentity gives the key and the proof')
  const ans = await R.resolvePeer('i-a', watcher.agent) as { email?: string; fields?: string } | null
  ok(!!ans && ans.email === RB.ADDRESS && ans.fields === 'g1', "rx control: resolvePeer resolves it through the reader's own agent")
  const before = watcher.st.resolve
  // the identity verdict itself tells the app: a listener's last read sees it
  {
    let last: unknown = 'none'
    const offv = R.onPeers(() => { last = R.peerIdentity('i-ev') })
    deliver(R, await idBeat('i-ev', WB, WB.pub, hashB, NOW, { idp: proofB }))
    await idle([R])
    offv()
    ok(last !== 'none' && last !== null, 'rx: the identity verdict emits peers, so an app reading on the last event sees the identity')
  }
  // the key and proof claimed, never proven
  deliver(R, { t: 'p', a: 'i-claim', p: pres(), idk: WA.pub, idh: hashA, idp: proofA })
  await idle([R])
  ok(R.peers().some((p) => p.actor === 'i-claim') && !R.identityProven('i-claim', WA.pub) && await R.resolvePeer('i-claim', watcher.agent) === 'unproven',
    "rx: Alice's key and proof with no ik: present, unproven, never resolved")
  // proven, then a beat without ik: the proof is still held, but nothing is resolved
  deliver(R, await idBeat('i-b', WB, WB.pub, hashB, NOW, { idp: proofB }))
  await idle([R])
  ok(R.peerIdentity('i-b') !== null, 'rx control: proven with its proof held')
  deliver(R, { t: 'p', a: 'i-b', p: pres(), idk: WB.pub, idh: hashB })
  await idle([R])
  ok(R.peerIdentity('i-b') === null && await R.resolvePeer('i-b', watcher.agent) === 'unproven', 'rx: after a beat without ik: no identity, and resolvePeer answers unproven')
  ok(watcher.st.resolve === before, 'rx: none of those reached the agent')
  // B presents Alice's proof with its own key: proven, but the resolver binds the key
  deliver(R, await idBeat('i-swap', WB, WB.pub, hashA, NOW, { idp: proofA }))
  await idle([R])
  ok(R.identityProven('i-swap', WB.pub) && await R.resolvePeer('i-swap', watcher.agent) === null, "rx: B's key carrying Alice's proof resolves to null")
  // nested in p
  deliver(R, { t: 'p', a: 'i-nested', p: pres(undefined, await idBeat('i-nested', WB, WB.pub, hashB, NOW, { idp: proofB })) })
  await idle([R])
  ok(R.peers().some((p) => p.actor === 'i-nested') && R.peerIdentity('i-nested') === null && !R.identityProven('i-nested', WB.pub), 'rx: identity fields nested inside p are ignored')
  ok(!R.peers().some((p) => 'idp' in p || 'ik' in p || 'idk' in p || 'idh' in p), 'rx: no peer record carries an identity field')
  // leaving
  const ikg = await idBeat('i-gone', WB, WB.pub, hashB, NOW, { idp: proofB })
  deliver(R, ikg)
  await idle([R])
  ok(R.peerIdentity('i-gone') !== null, 'rx control: proven')
  let atBye: unknown = 'not seen'
  const off = R.onPeers(() => { if (atBye === 'not seen' && !R.peers().some((p) => p.actor === 'i-gone')) atBye = R.peerIdentity('i-gone') })
  deliver(R, { t: 'bye', a: 'i-gone' })
  await idle([R])
  off()
  ok(atBye === null, 'rx: inside the peers event that announces the bye, peerIdentity is already null')
  ok(R.peerIdentity('i-gone') === null && await R.resolvePeer('i-gone', watcher.agent) === 'unproven', 'rx: after bye: no identity, resolvePeer answers unproven')
  deliver(R, ikg)
  await idle([R])
  ok(R.peers().some((p) => p.actor === 'i-gone') && !R.identityProven('i-gone', WB.pub) && R.peerIdentity('i-gone') === null, 'rx: its last beat replayed after bye: present again, unproven')
  // asks go to the actor, once per hash
  const m0 = mark()
  for (let i = 0; i < 3; i++) { deliver(R, await idBeat('i-mute', WB, WB.pub, hashB, NOW + i)); await idle([R]) }
  deliver(R, { t: 'p', a: 'i-mute2', p: pres(), idk: WB.pub, idh: hashB })
  await idle([R])
  const asks = sent(R, m0, 'idq')
  ok(R.identityProven('i-mute', WB.pub) && R.peerIdentity('i-mute') === null, 'rx control: proven, its proof not held')
  ok(asks.length === 1 && asks[0].to === 'i-mute' && asks[0].h === hashB, `rx: three proven beats naming an unheld proof send one ask, to that actor (${asks.length}); an unproven one sends none`)
  // an app reading peerIdentity on every peers event while a proven peer keeps beating:
  // each beat also carries a member-key proof, whose verdict emits peers while the
  // identity verdict is still being verified (held back here until it has)
  const X3 = await keypair()
  const a = 'i-steady'
  const both = async (t: number) => ({ t: 'p', a, p: pres(X3.pub), kp: await kpBy(X3, room, a, X3.pub, t), idk: WB.pub, idh: hashB, idp: proofB, ik: await ikBy(WB, room, a, WB.pub, hashB, t) })
  deliver(R, await both(NOW))
  await idle([R])
  ok(R.peerIdentity(a) !== null && R.keyProven(a, X3.pub), 'rx control: both proofs proven')
  const reads: boolean[] = []
  const off2 = R.onPeers(() => { if (R.peers().some((p) => p.actor === a)) reads.push(R.peerIdentity(a) !== null) })
  for (let i = 1; i <= 3; i++) {
    let kpDone!: () => void
    const kpLanded = new Promise<void>((r) => { kpDone = r })
    const offk = R.onPeers(() => kpDone())
    onVerify = async (text) => { if (text.startsWith('prove.')) await kpLanded }
    deliver(R, await both(NOW + i))
    await idle([R])
    offk()
    onVerify = null
  }
  off2()
  ok(reads.length >= 3 && reads.every(Boolean), `rx: every peers event while a proven peer keeps beating reads its identity (${reads.filter((x) => !x).length} of ${reads.length} read none)`)
}

H('session: sending the member-key proof')
{
  const m0 = mark()
  O.setEditing('e1'); O.setEditing(undefined); O.hello()
  await idle([O])
  const of = beats(O)
  const verified = await Promise.all(of.map(async (f) => { const kp = f.kp as { t: number; g: string } | undefined; return !!kp && await verifyBy(collab.owner, presText(room, O.actor, collab.owner, kp.t), kp.g) }))
  ok(of.length >= 4 && verified.every(Boolean) && (of[0] as { t: string }).t === 'hello', `tx: every owner beat, the hello first, carries a proof of the owner key (${verified.filter(Boolean).length}/${of.length})`)
  const ts = of.map((f) => (f.kp as { t: number }).t)
  ok(ts.every((t, i) => i === 0 || t > ts[i - 1]), 'tx: proof timestamps strictly increase, even on a clock that does not move')
  ok(sent(O, m0).some((f) => f.t === 'hello' && !!f.kp), 'tx: a later hello carries one too')
  const mf = beats(M)
  const mv = await Promise.all(mf.map(async (f) => { const kp = f.kp as { t: number; g: string } | undefined; return !!kp && (f.p as { pub?: string }).pub === member.pub && await verifyBy(member.pub, presText(room, M.actor, member.pub, kp.t), kp.g) }))
  ok(mf.length >= 1 && mv.every(Boolean), `tx: a member copy names its device key and proves it (${mv.filter(Boolean).length}/${mf.length})`)
  const rf = beats(R)
  ok(rf.length >= 1 && rf.every((f) => !f.kp && !(f.p as { pub?: string }).pub), 'tx: a reader sends presence with no pub and no proof')
  // a legacy shared-writer copy proves its writer key
  const kp = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const writerPub = b64u(new Uint8Array(await subtle.exportKey('raw', kp.publicKey)))
  const writerPriv = b64u(new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey)))
  const Lg = new SyncSession(new Store(docOf({ room: collab.room, key: collab.key, on: true, writerPub, writerPriv })))
  await idle([Lg])
  const lf = beats(Lg)
  const lv = await Promise.all(lf.map(async (f) => { const k = f.kp as { t: number; g: string } | undefined; return !!k && await verifyBy(writerPub, presText(room, Lg.actor, writerPub, k.t), k.g) }))
  ok(lf.length >= 1 && lv.every(Boolean), 'tx: a legacy shared-writer copy proves its writer key')
}

/** A receiver for what `S` sent: IdProofs fed its frames in order, under its actor. */
async function judged(S: Session, frames: Frame[]) {
  const rx = new IdProofs(() => NOW)
  for (const f of frames) await rx.accept(S.actor, room, { idk: f.idk, idh: f.idh, ik: f.ik, idp: f.idp })
  return rx
}
/** A fresh reader-copy session for one identity row. */
async function freshSender() { const X = new SyncSession(new Store(docOf(readerCollab))); await idle([X]); return X }
/** `n` beats, one at a time, each after the clock moves `step` ms. */
let beatN = 0
async function drive(X: Session, n: number, step = 0) {
  for (let i = 0; i < n; i++) { NOW += step; X.setEditing(`e${++beatN}`); await idle([X]) }
}
/** A session using `who`'s bento/id, two beats on. */
async function start2(who: Who) { const X = await freshSender(), ag = mkAgent(who); await X.useIdentity(ag.agent); await drive(X, 2); return { X, ag } }
const REF = KS.ID_REFRESH_MS
const windowStep = REF + 1

H('session: sending the identity proof')
{
  // consent: nothing before whoami answers an identity
  ok(beats(O).length > 0 && beats(O).every((f) => !hasId(f)), 'tx: no beat carries an identity field before useIdentity')
  const nobody = mkAgent(null)
  ok(await O.useIdentity(nobody.agent) === null && nobody.st.whoami === 1 && nobody.st.sign === 0, 'tx: whoami answered null: no identity, nothing signed')
  let m = mark(); O.hello(); await idle([O])
  ok(beats(O, m).length >= 1 && beats(O, m).every((f) => !hasId(f)), 'tx: after a null whoami, a hello carries nothing')
  const noProof = mkAgent('A', { proof: false })
  await O.useIdentity(noProof.agent); m = mark(); O.hello(); await idle([O])
  ok(noProof.st.sign === 0 && beats(O, m).every((f) => !hasId(f)), 'tx: an identity without a proof: nothing carried, nothing signed')
  // alice
  const alice = mkAgent('A')
  m = mark()
  const me = await O.useIdentity(alice.agent)
  await idle([O])
  ok(!!me && alice.st.whoami === 1, 'tx: useIdentity asks whoami once')
  const first = beats(O, m)
  ok(first.length >= 1 && !!first[0].idp && first[0].idh === hashA && first[0].idk === WA.pub && !!first[0].ik, 'tx: the first beat after it carries the proof, its hash, the key and an ik')
  ok(!hasId(first[0].p as Frame), 'tx: identity rides beside p, never inside it')
  m = mark()
  await drive(O, 3)
  const later = beats(O, m)
  ok(later.length >= 3 && later.every((f) => f.idh === hashA && !!f.ik && !('idp' in f)), `tx: ordinary beats carry the hash and ik, never the proof (${later.length})`)
  ok(alice.st.sign === 1, `tx: one signature covers beats inside the refresh window (${alice.st.sign})`)
  m = mark(); O.hello(); await idle([O])
  const h = sent(O, m, 'hello')[0]
  ok(!!h && !!h.idp && h.idh === hashA, 'tx: a hello carries the proof')
  const rx = await judged(O, beats(O))
  ok(rx.proven(O.actor, WA.pub) && same(rx.peer(O.actor)?.proof, proofA), "tx: judged by the rules, the owner's beats prove Alice's key and hand over her proof")
  NOW += windowStep
  m = mark(); await drive(O, 1)
  ok(alice.st.sign === 2 && (beats(O, m)[0]?.ik as { t: number } | undefined)?.t === NOW, 'tx: past the refresh window the ik is re-signed, at this clock')
  // answers: one per cooldown, shared by the asks inside it
  KS.ID_ANSWER_COOLDOWN_MS = 40
  const answers = (from: number) => beats(O, from).filter((f) => 'idp' in f).length
  NOW += 100
  m = mark()
  for (const a of ['q1', 'q2', 'q3']) { deliver(O, { t: 'idq', a, to: O.actor, h: hashA }); await idle([O]) }
  ok(answers(m) === 1, `tx: three asks inside the cooldown, one after another: one answer now (${answers(m)})`)
  await sleep(60); await idle([O])
  ok(answers(m) === 2, `tx: …and one more when the cooldown ends (${answers(m)})`)
  NOW += 100
  const m2 = mark()
  deliver(O, { t: 'idq', a: 'qx', to: O.actor, h: hashB }); deliver(O, { t: 'idq', a: 'qy', to: 'someone-else', h: hashA })
  await sleep(60); await idle([O])
  ok(answers(m2) === 0, 'tx: an ask for another hash, or to another actor, is not answered')
  deliver(O, { t: 'idq', a: 'qz', to: O.actor, h: hashA }); await idle([O])
  ok(answers(m2) === 1, 'tx control: the next right ask is answered')
  KS.ID_ANSWER_COOLDOWN_MS = 5_000
  // withdrawn
  await O.useIdentity(null)
  m = mark(); await drive(O, 2)
  ok(beats(O, m).length >= 2 && beats(O, m).every((f) => !hasId(f)), 'tx: useIdentity(null): the next beats carry nothing')
}

H('session: withdrawing while whoami, the hash or a signature is pending')
{
  // whoami pending
  for (const withdraw of [false, true]) {
    const X = await freshSender(), ag = mkAgent('A'), g = gate()
    ag.st.whoGate = g.p
    const u = X.useIdentity(ag.agent)
    if (withdraw) await X.useIdentity(null)
    g.open(); await u
    const m = mark(); await drive(X, 2)
    const c = beats(X, m).filter(hasId).length
    if (withdraw) ok(c === 0, `tx: withdrawn while whoami was pending: no beat carries the identity (${c})`)
    else ok(c >= 2, `tx control: the same whoami, not withdrawn, is carried (${c})`)
  }
  // the proof hash pending: the withdrawal lands as the hash starts
  for (const withdraw of [false, true]) {
    const X = await freshSender(), ag = mkAgent('A')
    let landed = false
    if (withdraw) ag.st.onWhoami = () => { onDigest = () => { landed = true; void X.useIdentity(null) } }
    await X.useIdentity(ag.agent)
    onDigest = null
    const m = mark(); await drive(X, 2)
    const c = beats(X, m).filter(hasId).length
    if (withdraw) ok(landed && c === 0, `tx: withdrawn while the proof was being hashed: no beat carries the identity (${c})`)
    else ok(c >= 2, `tx control: hashed and not withdrawn, it is carried (${c})`)
  }
  // a signature pending
  for (const withdraw of [false, true]) {
    const X = await freshSender(), ag = mkAgent('A'), g = gate()
    ag.st.signGate = g.p
    const m = mark()
    await X.useIdentity(ag.agent)
    if (withdraw) await X.useIdentity(null)
    g.open(); await idle([X]); await drive(X, 2)
    const c = beats(X, m).filter(hasId).length
    if (withdraw) ok(c === 0, `tx: withdrawn while a signature was pending: no beat carries the identity (${c})`)
    else ok(c >= 2, `tx control: the same signature, not withdrawn, is carried (${c})`)
  }
}

H('session: the agent refusing, failing, hanging, or signing with another key')
{
  KS.ID_SIGN_TIMEOUT_MS = 20
  for (const mode of ['reauth', 'another key', 'throw', 'hang', 'nopub'] as const) {
    const X = await freshSender(), ag = mkAgent('A')
    ag.st.signer = mode === 'another key' ? 'B' : mode
    const m = mark()
    await X.useIdentity(ag.agent); await idle([X], 200)
    for (let i = 0; i < 2; i++) { X.setEditing(i % 2 ? undefined : 'q'); await idle([X], 200) }
    const fr = beats(X, m)
    const rx = await judged(X, fr)
    ok(ag.st.sign >= 1 && fr.length >= 3 && fr.every((f) => !('ik' in f)) && !rx.proven(X.actor, WA.pub), `tx: ${mode}: beats still flow (${fr.length}), with no possession proof, never proven`)
  }
  KS.ID_SIGN_TIMEOUT_MS = 3_000
}

H('session: re-authentication ("Confirm it\'s you")')
{
  const start = async (who: Who = 'A', o: { noAccount?: boolean } = {}) => {
    const X = await freshSender(), ag = mkAgent(who)
    ag.st.noAccount = !!o.noAccount
    const m = mark()
    await X.useIdentity(ag.agent); await drive(X, 2)
    return { X, ag, m }
  }
  // 1. the agent now signs with a new device key, and whoami names it
  {
    const { X, ag, m } = await start()
    ok((await judged(X, beats(X, m))).proven(X.actor, WA.pub), 'reauth control: before it, the old key is proven')
    const w0 = ag.st.whoami, n0 = mark()
    ag.st.who = 'C'; ag.st.signer = 'C'
    await drive(X, 3, windowStep)
    const out = beats(X, n0)
    ok(ag.st.whoami === w0 + 1, `reauth: a signature from another key asks whoami again, once (${w0} -> ${ag.st.whoami})`)
    const firstNew = out.find((f) => f.idk === WC.pub)
    ok(!!firstNew && !!firstNew.idp && firstNew.idh === hashC && !!firstNew.ik, 'reauth: the first beat naming the new key carries its proof, its hash and an ik')
    const rx = await judged(X, beats(X, m))
    ok(rx.proven(X.actor, WC.pub) && !rx.proven(X.actor, WA.pub), 'reauth: the new key is proven, the old one no longer')
    const pid = rx.peer(X.actor)
    ok(!!pid && pid.pub === WC.pub && same(pid.proof, proofC), 'reauth: the receiver holds the new proof for the new key')
    const r = await watcher.st.resolver.resolve({ pub: pid!.pub, proof: pid!.proof } as never) as { email?: string } | null
    ok(!!r && r.email === RB.ADDRESS, 'reauth: and resolves the person through it')
  }
  // 2. 'reauth' refused, then the person confirms
  {
    const { X, ag } = await start()
    ag.st.signer = 'reauth'
    const w0 = ag.st.whoami, n0 = mark()
    await drive(X, 2, windowStep)
    const out = beats(X, n0)
    ok(ag.st.whoami > w0, `reauth: a 'reauth' refusal asks whoami again (${w0} -> ${ag.st.whoami})`)
    ok(out.length >= 2 && out.every((f) => !('ik' in f)), 'reauth: while it is pending, beats carry no ik')
    ag.st.who = 'C'; ag.st.signer = 'C'
    const n1 = mark()
    await drive(X, 2, windowStep)
    ok((await judged(X, beats(X, n1))).proven(X.actor, WC.pub), 'reauth: once confirmed, the new key is proven without reopening the file')
  }
  // 3. the agent signs with a key whoami does not name
  {
    const { X, ag } = await start()
    ag.st.signer = 'C'
    const w0 = ag.st.whoami, n0 = mark()
    await drive(X, 3, windowStep)
    await drive(X, 3, 1)
    const rx = await judged(X, beats(X, n0))
    ok(!rx.proven(X.actor, WC.pub) && !rx.proven(X.actor, WA.pub), 'reauth: a key whoami does not name is never proven, nor the old one with it')
    ok(ag.st.whoami - w0 === 3, `reauth: whoami is asked again at most once per refresh window (${ag.st.whoami - w0} over 3 windows and 3 beats inside the last)`)
  }
  // 4. whoami names the new key, but the next signature comes from the old one
  {
    const { X, ag } = await start()
    ag.st.who = 'C'; ag.st.next = ['C', 'A']; ag.st.signer = 'A'
    const n0 = mark()
    await drive(X, 1, windowStep)
    const out = beats(X, n0)
    ok(out.length >= 1 && out.every((f) => f.idk !== WC.pub || !('ik' in f)) && !(await judged(X, out)).proven(X.actor, WC.pub),
      'reauth: the new key must sign for itself: a re-sign by the old key after whoami named the new one proves nothing')
  }
  // 5. whoami answers null on asking again
  {
    const { X, ag } = await start()
    ag.st.signer = 'reauth'; ag.st.who = null
    await drive(X, 1, windowStep)
    ag.st.signer = 'A'; ag.st.who = 'A'
    const n0 = mark(), w0 = ag.st.whoami
    await drive(X, 2, windowStep)
    const out = beats(X, n0)
    ok(out.length >= 2 && out.every((f) => !hasId(f)) && ag.st.whoami === w0, 'reauth: a null whoami on asking again withdraws: nothing carried after it, whoami not asked again')
  }
  // 5a. another account on asking again (another tab signed someone else in)
  for (const noAccount of [false, true]) {
    const { X, ag, m } = await start('A', { noAccount })
    ok((await judged(X, beats(X, m))).proven(X.actor, WA.pub), `reauth control: alice is proven${noAccount ? ' (whoami names no account)' : ''}`)
    ag.st.who = 'B'; ag.st.signer = 'B'
    const n0 = mark()
    await drive(X, 3, windowStep)
    const out = beats(X, n0)
    ok(!out.some((f) => f.idk === WB.pub) && out.slice(-2).every((f) => !hasId(f)) && !(await judged(X, out)).proven(X.actor, WB.pub),
      noAccount ? `reauth: whoami without accountPub on asking again: withdrawn, the other key never announced (${out.filter((f) => f.idk === WB.pub).length})`
        : `reauth: whoami naming another account on asking again: withdrawn, never switched (${out.filter((f) => f.idk === WB.pub).length} frames name it)`)
  }
  // 5c. withdrawn while whoami is asked again, or while its proof is hashed
  for (const when of ['during the re-asked whoami', 'while the new proof is hashed'] as const) {
    const { X, ag } = await start()
    const g = gate()
    let landed = false
    if (when === 'during the re-asked whoami') ag.st.whoGate = g.p
    else ag.st.onWhoami = () => { onDigest = () => { landed = true; void X.useIdentity(null) } }
    ag.st.who = 'C'; ag.st.signer = 'C'
    NOW += windowStep
    X.setEditing('w')
    if (when === 'during the re-asked whoami') { landed = await until(() => ag.st.whoami === 2); await X.useIdentity(null); g.open() }
    await idle([X]); onDigest = null
    const n0 = mark()
    await drive(X, 2, windowStep)
    const out = beats(X, n0)
    ok(landed && out.length >= 2 && out.every((f) => !hasId(f)), `reauth: withdrawn ${when}: nothing is carried again (${out.filter(hasId).length} of ${out.length})`)
  }
  // 5d. a fresh useIdentity while an older re-ask is out, which then answers null
  {
    const { X, ag } = await start()
    const g = gate()
    ag.st.whoGate = g.p; ag.st.signer = 'reauth'
    NOW += windowStep
    X.setEditing('g')
    ok(await until(() => ag.st.whoami === 2), 'reauth control: the re-ask is out, waiting')
    const ag2 = mkAgent('A')
    await X.useIdentity(ag2.agent)
    ag.st.who = null; g.open()
    const n0 = mark()
    await drive(X, 2, 1)
    const out = beats(X, n0)
    ok(out.some((f) => f.idk === WA.pub && !!f.ik) && (await judged(X, out)).proven(X.actor, WA.pub),
      `reauth: a stale re-ask that answers null after a fresh useIdentity leaves the fresh identity standing (${out.filter((f) => f.idk === WA.pub).length})`)
  }
}

H('session: the name the others see (myName)')
{
  const named = (f: Frame) => { const p = f.p as { name?: string; unnamed?: unknown }; return p.name + ('unnamed' in p ? ` ${p.unnamed}` : '') }
  const names = (X: Session, m: number) => beats(X, m).map(named)
  const G = 'Guest', AD = `${RB.ADDRESS} true`
  const X = await freshSender(), ag = mkAgent('A')
  let m = mark(); await drive(X, 2)
  ok(names(X, m).length >= 2 && names(X, m).every((n) => n === G) && X.addressAsName() === null, 'name: nothing typed, no bento/id in use: Guest')
  // whoami is out: nothing of it before it answers
  const g = gate(); ag.st.whoGate = g.p
  m = mark(); const u = X.useIdentity(ag.agent); await drive(X, 1)
  ok(names(X, m).every((n) => n === G), 'name: while the host still asks the person: Guest')
  g.open(); await u; m = mark(); await drive(X, 2)
  ok(names(X, m).length >= 2 && names(X, m).every((n) => n === AD) && X.myName() === RB.ADDRESS, `name: once they use it here: the address, marked as no typed name (${names(X, m).join(', ')})`)
  setTypedName('Alice'); m = mark(); await drive(X, 2); X.hello(); await idle([X])
  ok(names(X, m).every((n) => n === 'Alice') && named(sent(X, m, 'hello')[0]) === 'Alice' && X.myName() === 'Alice', 'name: a typed name wins, and carries no mark')
  setTypedName(''); m = mark(); await drive(X, 1)
  ok(names(X, m).every((n) => n === AD), 'name: cleared again: the address')
  // a computer that slept: the proof is old, nobody refused anything
  NOW += 120_000
  ok(X.ownIdentity()?.beats === 'lapsed' && X.myName() === RB.ADDRESS, 'name: after a sleep the address stands until the host is asked again')
  // the host stops signing: the very beat that meets the refusal says Guest already
  const C2 = await start2('A'), c0 = mark()
  C2.ag.st.signer = null
  await drive(C2.X, 3, windowStep)
  ok(names(C2.X, c0).length >= 3 && names(C2.X, c0).every((n) => n === G) && C2.X.ownIdentity()?.beats === 'lapsed', `name: the host signs no more ("Stop using it"): Guest, from the first beat without a proof on (${names(C2.X, c0).join(', ')})`)
  const R1 = await start2('A'); R1.ag.st.signer = 'reauth'; await drive(R1.X, 1, windowStep); const r0 = mark()
  R1.ag.st.who = 'C'; R1.ag.st.signer = 'C'; await drive(R1.X, 1, windowStep)
  ok(names(R1.X, r0).every((n) => n === AD) && R1.X.ownIdentity()?.beats === 'proven', `name: confirmed again: the address is back (${names(R1.X, r0).join(', ')})`)
  // somebody else signed in meanwhile, and the person withdrew
  const B1 = await start2('A'); B1.ag.st.who = 'B'; B1.ag.st.signer = 'B'; await drive(B1.X, 1, windowStep); const b0 = mark(); await drive(B1.X, 1)
  ok(names(B1.X, b0).every((n) => n === G) && !JSON.stringify(beats(B1.X)).includes('bob@example.com'), 'name: another account signed in: Guest, and never the other address')
  await X.useIdentity(null); m = mark(); await drive(X, 1)
  ok(names(X, m).every((n) => n === G), 'name: withdrawn: Guest')
  for (const [what, a] of [['whoami answered null', mkAgent(null)], ['an identity without a proof', mkAgent('A', { proof: false })]] as const) {
    await X.useIdentity(a.agent); m = mark(); await drive(X, 1)
    ok(names(X, m).every((n) => n === G), `name: ${what}: Guest`)
  }
  // the address never goes without its proof, whatever changes between the two
  const bare = (X2: Session, k: number) => [...beats(X2, k), ...sent(X2, k, 'hello')].filter((f) => JSON.stringify(f.p).includes('@') && !f.ik).length
  const Q = await start2('A'); Q.ag.st.who = 'C'; Q.ag.st.signer = 'C'; await drive(Q.X, 1, windowStep)
  const qd = (Q.X as unknown as { store: { doc: { collab: { room: string } } } }).store.doc, q0 = mark()
  ok(Q.X.ownIdentity()?.beats === 'proven', 'name control: confirmed again, proven')
  qd.collab = { ...qd.collab, room: qd.collab.room.replace(/[^/]+$/, 'rig-other-room') } // a copy: the rig's documents share the block
  ok(Q.X.ownIdentity()?.beats !== 'proven', 'name: another room: the proof for the one before counts for nothing')
  await drive(Q.X, 3)
  ok(bare(Q.X, q0) === 0 && beats(Q.X, q0).at(-1)?.ik !== undefined && Q.X.ownIdentity()?.beats === 'proven', `name: in the new room it signs at once, also right after "Confirm it's you" (${names(Q.X, q0).join(', ')})`)
  const W1 = await freshSender(), wa = mkAgent('A'), wb = mkAgent('B'), wg = gate(); wb.st.signer = null
  await W1.useIdentity(wa.agent); await drive(W1, 1); wa.st.signGate = wg.p; const w0 = mark(), ws = wa.st.sign
  NOW += windowStep; W1.setEditing('w'); ok(await until(() => wa.st.sign > ws), 'name control: a signature is out'); const wu = W1.useIdentity(wb.agent); await wu; wg.open(); await idle([W1]); await drive(W1, 2)
  ok(bare(W1, w0) === 0 && !JSON.stringify(beats(W1, w0)).includes('bob@'), `name: another identity while a signature was out, and its host refuses: no address without a proof (${names(W1, w0).join(', ')})`)
  const N1 = await start2('A'), nd = (N1.X as unknown as { store: { doc: { collab?: unknown } } }).store.doc; delete nd.collab; const n9 = mark(); await drive(N1.X, 2)
  ok(bare(N1.X, n9) === 0, `name: no room, so no proof: no address (${names(N1.X, n9).join(', ')})`)
  // nothing of it in the document, nor in what a file keeps of the session
  const D = await start2('A'); D.X.hello(); await idle([D.X])
  const st = (D.X as unknown as { store: { doc: unknown } }).store.doc
  D.X.stampInto(st as never)
  ok(D.X.myName() === RB.ADDRESS && !JSON.stringify(st).includes(RB.ADDRESS) && !JSON.stringify(D.X.snapshot()).includes(RB.ADDRESS), 'name: the address is not in the document, its sync stamp or a snapshot')
  // received: the mark is true or nothing
  for (const [v, want] of [[true, true], ['yes', undefined], [undefined, undefined]] as const) {
    deliver(R, { t: 'p', a: `n-${v}`, p: pres(undefined, { name: 'x@example.com', ...(v === undefined ? {} : { unnamed: v }) }) }); await idle([R])
    ok(R.peers().find((p) => p.actor === `n-${v}`)?.unnamed === want, `name: a peer's mark ${JSON.stringify(v)} is read as ${want}`)
  }
}

H('session: another document forgets every identity')
{
  // the sender: alice on the owner tab, then the owner opens another document
  const alice = mkAgent('A')
  await O.useIdentity(alice.agent); await drive(O, 1)
  ok(beats(O).at(-1)?.idk === WA.pub, 'open control: the owner tab carries alice')
  so.replaceDoc({ ...JSON.parse(JSON.stringify(ownerDoc)), docId: `${ownerDoc.docId}-next` })
  await idle([O])
  const m = mark(); await drive(O, 2)
  const o2 = beats(O, m)
  ok(o2.length >= 2 && o2.every((f) => !hasId(f)), `open: the new open carries no identity until whoami is asked again (${o2.length} frames)`)
  // the receiver: i-a, proven with its proof held, then the reader opens another document
  ok(R.peerIdentity('i-a') !== null, 'open control: the reader holds i-a')
  sr.replaceDoc({ ...JSON.parse(JSON.stringify(readerDoc)), docId: `${readerDoc.docId}-next` })
  await idle([R])
  const n0 = mark()
  deliver(R, { t: 'p', a: 'i-a', p: pres(), idk: WA.pub, idh: hashA, ik: await ikBy(WA, room, 'i-a', WA.pub, hashA, NOW + 1) })
  await idle([R])
  ok(R.identityProven('i-a', WA.pub), 'open control: in the new document i-a proves its key')
  ok(R.peerIdentity('i-a') === null && sent(R, n0, 'idq').some((f) => f.to === 'i-a'), "open: the first document's copy of its proof is gone, and the reader asks for it")
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
