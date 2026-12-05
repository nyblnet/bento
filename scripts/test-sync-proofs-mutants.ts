#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for the presence proofs: kernel/src/sync/keyproof.ts,
// kernel/src/sync/idproof.ts and their wiring in session.ts (and online.ts's
// revocation note).
//
//   node scripts/test-sync-proofs-mutants.ts
//   MUTANT=<part of a name> node scripts/test-sync-proofs-mutants.ts
//
// Each mutant weakens one rule; scripts/test-sync-proofs.ts must then go red ON
// the mutant's row (a FAIL line carrying `row`), not merely somewhere. The
// unmutated sources must pass first (positive control), and every edit must
// apply exactly once.
//
// A few copies of the sources are made once, one per worker (BENTO_MUTANT_JOBS,
// default 4); each mutant is written into a copy, the rig runs there (about a
// second), and the copy's files are put back before the next one.

import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync, existsSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RIG = 'scripts/test-sync-proofs.ts'
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

type Edit = { file: string; from: string; to: string }
const KP = 'kernel/src/sync/keyproof.ts', SS = 'kernel/src/sync/session.ts', ID = 'kernel/src/sync/idproof.ts'
// `row`: the rig must go red ON that row
const MUTANTS: Array<{ name: string; row: string; edits: Edit[] }> = [
  { name: 'the signature is not checked', row: 'kp: a bad signature is not proven', edits: [{ file: KP,
    from: '    return await crypto.subtle.verify(ALG, key,', to: '    return true || await crypto.subtle.verify(ALG, key,' }] },
  { name: 'the proof text leaves out the actor', row: 'kp: signProof signs pres.v1.<room>.<actor>.<pub>.<t>', edits: [{ file: KP,
    from: '  `pres.v1.${roomId}.${actor}.${pub}.${t}`', to: '  `pres.v1.${roomId}.${pub}.${t}`' }] },
  { name: 'the proof text leaves out the room', row: 'kp: signProof signs pres.v1.<room>.<actor>.<pub>.<t>', edits: [{ file: KP,
    from: '  `pres.v1.${roomId}.${actor}.${pub}.${t}`', to: '  `pres.v1.${actor}.${pub}.${t}`' }] },
  { name: 'no freshness window', row: 'kp: a timestamp past the skew behind is not proven', edits: [{ file: KP,
    from: " || Math.abs(this.now() - t) > PROOF_SKEW_MS) return", to: ') return' }] },
  { name: 'timestamps need not increase', row: 'kp: the same timestamp again is not proven', edits: [
    { file: KP, from: "if (typeof t !== 'number' || t <= st.lastT ||", to: "if (typeof t !== 'number' ||" },
    { file: KP, from: ' || st.pub !== pub || t <= st.lastT) return', to: ' || st.pub !== pub) return' }] },
  { name: 'a beat without a valid proof keeps an earlier proof', row: 'kp: a beat with a bad proof ends an earlier proof', edits: [{ file: KP,
    from: '      st.proven = false // until THIS beat proves it\n', to: '' }] },
  { name: 'an unproven beat keeps an earlier proof', row: 'kp: a beat with no proof ends an earlier proof', edits: [{ file: KP,
    from: '      st.proven = false\n      st.pub = typeof pub', to: '      st.pub = typeof pub' }] },
  { name: 'a revocation is not recorded', row: 'kp: a revocation ends it', edits: [{ file: KP,
    from: '    this.revoked.add(pub)\n    for (const st of this.actors.values()) if (st.pub === pub) st.proven = false\n', to: '' }] },
  { name: 'a revoked key can be proven again', row: 'kp: a fresh proof after the revocation is not proven', edits: [
    { file: KP, from: '      if (!roomId || this.revoked.has(pub) || !kp) return', to: '      if (!roomId || !kp) return' },
    { file: KP, from: '      if (this.revoked.has(pub) || st.pub !== pub', to: '      if (st.pub !== pub' },
    { file: KP, from: ' && st.pub === pub && !this.revoked.has(pub)', to: ' && st.pub === pub' }] },
  { name: 'a revocation during verification is not re-checked', row: 'kp: a key revoked while its proof was being verified is not proven', edits: [
    { file: KP, from: '      if (this.revoked.has(pub) || st.pub !== pub', to: '      if (st.pub !== pub' },
    { file: KP, from: ' && st.pub === pub && !this.revoked.has(pub)', to: ' && st.pub === pub' }] },
  { name: 'keyProven ignores which key is asked about', row: 'kp: proven for the key it named, never another', edits: [{ file: KP,
    from: " && typeof pub === 'string' && st.pub === pub && ", to: ' && ' }] },
  { name: 'a peer that left stays proven', row: 'rx: after bye: gone and not proven', edits: [
    { file: SS, from: '    return this.peersMap.has(actor) && this.proofs.proven(actor, pub)', to: '    return this.proofs.proven(actor, pub)' },
    { file: SS, from: '          this.proofs.drop(f.a)\n', to: '' }] },
  { name: 'a proof nested in presence is used', row: 'rx: a valid proof inside p, none on the frame', edits: [{ file: SS,
    from: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp, f)",
    to: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp ?? (f.p as { kp?: unknown }).kp, f)" }] },
  { name: 'the peer record keeps a nested proof field', row: 'rx: no peer record carries a proof field', edits: [{ file: SS,
    from: '    this.peersMap.set(actor, { ...rest, actor, at: Date.now() })', to: '    this.peersMap.set(actor, { ...p, actor, at: Date.now() })' }] },
  { name: 'the relay revoked note is not passed on', row: 'rx: the relay\'s revoked note reaches the transport\'s onRevoked', edits: [{ file: 'kernel/src/sync/online.ts',
    from: "      if (typeof env.p === 'string' && env.p) this.hooks.onRevoked?.(env.p)\n", to: '' }] },
  { name: 'joinFromDoc does not wire revocations to the session', row: 'rx: the joined transport\'s revoked note reaches the session', edits: [{ file: 'kernel/src/sync/online.ts',
    from: '      onRevoked: (pub) => session.noteRevoked(pub),\n', to: '' }] },
  { name: 'the sender never attaches a proof', row: 'tx: every owner beat, the hello first, carries a proof of the owner key', edits: [{ file: SS,
    from: '          out = { ...frame, kp: await signProof(key, room!, this.actor, s!.pub, t) }', to: '          out = frame' }] },
  // ---- K-ID3b: the identity proof in presence (idproof.ts)
  { name: 'A4: resolve unproven pubs (the claimed key and any held proof)', row: 'rx: after a beat without ik: no identity, and resolvePeer answers unproven', edits: [{ file: SS,
    from: "    const id = this.peerIdentity(actor)\n    if (!id) return 'unproven'",
    to: "    const id = this.peerIdentity(actor) ?? (this as any).ids.claimed(actor)\n    if (!id) return 'unproven'" }, { file: ID,
    from: '  /** Has `actor` proven, in this session, that it holds the identity key `pub`? */',
    to: '  claimed(actor: string) { const st = this.actors.get(actor); const pr = st?.idh ? st.proofs.get(st.idh) : undefined; return st?.idk && pr ? { pub: st.idk, proof: pr } : null }\n  /** Has `actor` proven, in this session, that it holds the identity key `pub`? */' }] },
  { name: 'peerIdentity ignores whether the actor proved its key', row: 'id: a beat without ik ends it, and peer() gives nothing', edits: [{ file: ID,
    from: '    if (!st || !st.proven || !st.idk || !st.idh) return null', to: '    if (!st || !st.idk || !st.idh) return null' }] },
  { name: 'the possession proof is not verified', row: 'id: a bad signature is unproven', edits: [{ file: ID,
    from: '    return await crypto.subtle.verify(ALG, key, sig as BufferSource, te.encode(text))', to: '    return true || await crypto.subtle.verify(ALG, key, sig as BufferSource, te.encode(text))' }] },
  { name: 'the nonce leaves out the actor', row: 'id: the signed text is prove.<nonce(room, actor, idk, idh, t)>.<room>', edits: [{ file: ID,
    from: '`idpres.v1.${roomId}.${actor}.${idk}.${idh}.${t}`', to: '`idpres.v1.${roomId}.${idk}.${idh}.${t}`' }] },
  { name: 'the nonce leaves out the proof hash', row: 'id: the signed text is prove.<nonce(room, actor, idk, idh, t)>.<room>', edits: [{ file: ID,
    from: '`idpres.v1.${roomId}.${actor}.${idk}.${idh}.${t}`', to: '`idpres.v1.${roomId}.${actor}.${idk}.${t}`' }] },
  { name: "a proof is kept whatever the frame's idh says", row: 'id: a proof whose own hash is not the idh is not kept', edits: [{ file: ID,
    from: '        if (h !== null && h === idh) this.keep(actor, st, h, f.idp)', to: '        if (h !== null) this.keep(actor, st, idh, f.idp)' }] },
  { name: 'no freshness window for the identity proof', row: 'id: an ik past the skew behind is unproven', edits: [{ file: ID,
    from: "        if (typeof t !== 'number' || Math.abs(now - t) > PROOF_SKEW_MS) return", to: "        if (typeof t !== 'number') return" }] },
  { name: 'an older identity proof is accepted', row: 'id: an older ik is unproven', edits: [{ file: ID,
    from: '        if (t < lastT || (st0?.strict && t === lastT)) return', to: '        if (st0?.strict && t === lastT) return' }] },
  { name: 'the same t with another signature is accepted', row: 'id: another signature with the same t is unproven', edits: [{ file: ID,
    from: '        if (t === lastT && !resent) return\n', to: '' }] },
  { name: 'a beat without ik keeps an earlier identity proof', row: 'id: a beat without ik ends it', edits: [{ file: ID,
    from: '        if (fail && st0) { st0.proven = false; st0.idk = fail.idk; st0.idh = fail.idh }', to: '        if (fail && st0) { st0.idk = fail.idk; st0.idh = fail.idh }' }] },
  // the verdict is recorded in one step at the end (the People panel's transient)
  { name: 'verdict: the actor reads unproven while its next beat is verified', row: 'verdict: while the same key\'s next beat is verified, the identity stays proven', edits: [{ file: ID,
    from: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n',
    to: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n      if (st0) st0.proven = false\n' }] },
  { name: 'verdict: (same edit) seen by an app on a peers event', row: 'rx: every peers event while a proven peer keeps beating reads its identity', edits: [{ file: ID,
    from: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n',
    to: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n      if (st0) st0.proven = false\n' }] },
  { name: "verdict: a beat's key is recorded before it is proven", row: 'verdict: a beat naming another key: that key reads unproven until its verdict', edits: [{ file: ID,
    from: '        fail = { idk, idh }\n', to: '        fail = { idk, idh }\n        if (st0) { st0.idk = idk; st0.idh = idh }\n' }] },
  // #1030 n1: a key swapped in with a forged ik
  { name: "verdict: forged swap: the beat's key is recorded before it is proven", row: 'verdict: a key swapped in with a forged ik never reads proven while it is verified', edits: [{ file: ID,
    from: '        fail = { idk, idh }\n', to: '        fail = { idk, idh }\n        if (st0) { st0.idk = idk; st0.idh = idh }\n' }] },
  { name: 'verdict: forged swap: a failed beat leaves the earlier key proven', row: 'verdict: after a forged swap is judged, nobody is proven', edits: [{ file: ID,
    from: '        if (fail && st0) { st0.proven = false; st0.idk = fail.idk; st0.idh = fail.idh }', to: '        if (fail && st0) { st0.idk = st0.idk }' }] },
  { name: 'a beat with no identity fields keeps an earlier identity proof', row: 'id: a beat with no identity fields ends it', edits: [{ file: ID,
    from: '      if (st) { st.proven = false; st.idk = undefined; st.idh = undefined }', to: '      if (st) { st.idk = st.idk }' }] },
  { name: 'a peer that left keeps its identity (and its last ik replays)', row: 'rx: its last beat replayed after bye: present again, unproven', edits: [
    { file: SS, from: '    return this.peersMap.has(actor) ? this.ids.peer(actor) : null', to: '    return this.ids.peer(actor)' },
    { file: SS, from: '          void this.ids.drop(f.a)\n', to: '' }] },
  { name: 'identity fields nested in presence are used', row: 'rx: identity fields nested inside p are ignored', edits: [{ file: SS,
    from: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp, f)", to: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp, { ...(f.p as object), ...f })" }] },
  { name: 'the peer record keeps nested identity fields', row: 'rx: no peer record carries an identity field', edits: [{ file: SS,
    from: '    const { kp: _kp, idk: _k, idh: _h, ik: _i, idp: _p, ...rest }', to: '    const { kp: _kp, ...rest }' }] },
  { name: 'every beat carries the whole proof', row: 'tx: ordinary beats carry the hash and ik, never the proof', edits: [{ file: SS,
    from: '    if (hello || this.idSendFull) { out.idp = me.proof; this.idSendFull = false }', to: '    { out.idp = me.proof; this.idSendFull = false }' }] },
  { name: 'useIdentity(null) keeps the earlier identity', row: 'tx: useIdentity(null): the next beats carry nothing', edits: [{ file: SS,
    from: '    const gen = ++this.idGen\n    this.clearIdentity(false)\n', to: '    const gen = ++this.idGen\n' }] },
  // a signature from ANOTHER key now asks whoami again ('rekey', above it), so what this
  // check still decides alone is a signature that names no key at all
  { name: 'the signing key is not checked against the certified key', row: 'tx: nopub: beats still flow', edits: [{ file: SS,
    from: '    if (!res || res.ok !== true || res.pub !== me.pub || typeof res.sig', to: '    if (!res || res.ok !== true || typeof res.sig' }] },
  { name: 'a hanging agent signature is not timed out', row: 'tx: hang: beats still flow', edits: [{ file: SS,
    from: '      new Promise<null>((r) => { timer = setTimeout(() => r(null), SyncSession.ID_SIGN_TIMEOUT_MS) }),\n', to: '' }] },
  { name: 'a new document keeps the old open\'s identities', row: 'open: the first document\'s copy of its proof is gone', edits: [{ file: SS,
    from: '    this.ids.reset()\n    this.clearIdentity()\n', to: '' }] },
  { name: 'asks repeat on every beat', row: 'id: the next proven beat inside ID_ASK_RETRY_MS asks nothing', edits: [{ file: ID,
    from: '          if (at === undefined || now - at >= ID_ASK_RETRY_MS) {', to: '          if (true) {' }] },
  { name: 'asks are answered without a cooldown', row: 'tx: three asks inside the cooldown, one after another: one answer now', edits: [{ file: SS,
    from: '    if (wait <= 0) answer()', to: '    if (true) answer()' }] },
  { name: 'an ask for another hash is answered', row: 'tx: an ask for another hash, or to another actor, is not answered', edits: [{ file: SS,
    from: '    if (!me || f.to !== this.actor || f.h !== me.hash) return', to: '    if (!me) return' }] },
  // ---- security-review-1007
  { name: 'F1: a capped actor map evicts the oldest state, and unproven frames create state', row: 'id: after 300 unproven new actors', edits: [{ file: ID,
    from: "      const st0 = this.actors.get(actor)\n      // what an unproven verdict records",
    to: "      if (!this.actors.has(actor)) { if (this.actors.size >= 256) this.actors.delete(this.actors.keys().next().value!); this.actors.set(actor, fresh()) }\n      const st0 = this.actors.get(actor)\n      // what an unproven verdict records" }] },
  { name: 'F2: the drop is applied at once, not behind a beat still verifying', row: 'id: a beat and its drop in one tick', edits: [{ file: ID,
    from: "    return this.enqueue(actor, () => {\n      const st = this.actors.get(actor)\n      if (st) { st.proven = false; st.strict = true }\n    })",
    to: "    const st = this.actors.get(actor)\n    if (st) { st.proven = false; st.strict = true }\n    return Promise.resolve()" }] },
  { name: 'F2: peerIdentity ignores presence', row: 'rx: inside the peers event that announces the bye, peerIdentity is already null', edits: [{ file: SS,
    from: '    return this.peersMap.has(actor) ? this.ids.peer(actor) : null', to: '    return this.ids.peer(actor)' }] },
  { name: 'F3: a stale whoami lands after useIdentity(null)', row: 'tx: withdrawn while whoami was pending', edits: [{ file: SS,
    from: "    try { me = await agent.whoami() } catch { me = null }\n    if (gen !== this.idGen) return me\n", to: "    try { me = await agent.whoami() } catch { me = null }\n" },
    { file: SS, from: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n    if (gen !== this.idGen) return me\n",
      to: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n" }] },
  { name: 'R1: only the check after the proof hash is dropped', row: 'tx: withdrawn while the proof was being hashed', edits: [{ file: SS,
    from: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n    if (gen !== this.idGen) return me\n",
      to: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n" }] },
  { name: 'F3: a signature finishing after withdrawal rides the beat', row: 'tx: withdrawn while a signature was pending', edits: [{ file: SS,
    from: "      let got = await this.signIdKey(me, room)\n      if (gen !== this.idGen) return {}\n", to: "      let got = await this.signIdKey(me, room)\n" }] },
  // re-authentication ("Confirm it's you"): the agent signs with a new device key
  { name: 'reauth: a signature from another key is dropped, never asking whoami again', row: 'reauth: a signature from another key asks whoami again', edits: [{ file: SS,
    from: "    if (res && res.ok === true && typeof res.pub === 'string' && res.pub !== me.pub) return 'rekey'\n", to: '' }] },
  { name: "reauth: a 'reauth' refusal does not ask whoami again", row: 'reauth: a \'reauth\' refusal asks whoami again', edits: [{ file: SS,
    from: "    if (res && res.ok === false && res.reason === 'reauth') return 'rekey'\n", to: '' }] },
  { name: 'reauth: the new key carried with the old proof', row: 'reauth: the receiver holds the new proof for the new key', edits: [{ file: SS,
    from: '    this.idSelf = { agent: me.agent, pub: who.devicePub, proof: who.proof!, hash, account: me.account }\n', to: '    this.idSelf = { agent: me.agent, pub: who.devicePub, proof: me.proof, hash: me.hash, account: me.account }\n' }] },
  { name: 'reauth: a null whoami on asking again keeps the identity', row: 'reauth: a null whoami on asking again withdraws', edits: [{ file: SS,
    from: "    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }\n", to: "    if (who && hash && (typeof who.accountPub !== 'string' || who.accountPub !== me.account)) { this.clearIdentity(); return null }\n    if (!who || !hash) return null\n" }] },
  { name: 'reauth: whoami naming another account is switched to', row: 'reauth: whoami naming another account on asking again', edits: [{ file: SS,
    from: "    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }\n", to: '    if (!who || !hash) { this.clearIdentity(); return null }\n' }] },
  { name: 'reauth: an answer naming no account passes the account check', row: 'reauth: whoami without accountPub on asking again', edits: [{ file: SS,
    from: "    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }\n", to: '    if (!who || !hash || who.accountPub !== me.account) { this.clearIdentity(); return null }\n' }] },
  // reidentify has ONE withdrawal check, after whoami and the hash (a check between
  // them could never decide: nothing changes state there). Red on three rows: during
  // whoami, during the hash, and a stale re-ask after a fresh useIdentity.
  { name: 'reauth: a withdrawal while whoami is re-asked is not seen', row: 'reauth: withdrawn during the re-asked whoami', edits: [{ file: SS,
    from: "    if (gen !== this.idGen || this.idSelf !== me) return null\n    // an answer naming no account", to: "    // an answer naming no account" }] },
  { name: 'reauth: (same edit) judged on the hash window', row: 'reauth: withdrawn while the new proof is hashed', edits: [{ file: SS,
    from: "    if (gen !== this.idGen || this.idSelf !== me) return null\n    // an answer naming no account", to: "    // an answer naming no account" }] },
  { name: 'reauth: (same edit) judged on a stale re-ask', row: 'reauth: a stale re-ask that answers null after a fresh useIdentity', edits: [{ file: SS,
    from: "    if (gen !== this.idGen || this.idSelf !== me) return null\n    // an answer naming no account", to: "    // an answer naming no account" }] },
  { name: 'reauth: whoami asked again with no window', row: 'reauth: whoami is asked again at most once per refresh window', edits: [{ file: SS,
    from: '        this.idRetryAt = Date.now() + SyncSession.ID_REFRESH_MS\n        const next = await this.reidentify(me, gen)\n', to: '        const next = await this.reidentify(me, gen)\n' }] },
  { name: 'F4: an unproven beat makes the receiver ask', row: 'id: a beat with no ik makes no ask', edits: [{ file: ID,
    from: "        if (!roomId || !f.ik || typeof f.ik !== 'object') return\n", to: "        if (!roomId || !f.ik || typeof f.ik !== 'object') { ask = idh; return }\n" }] },
  { name: 'resend: the same ik is taken again however long ago it was first accepted', row: 'id: the same ik re-sent past the resend window', edits: [{ file: ID,
    from: '        if (resent && now - st0!.lastKeyAt > ID_RESEND_WINDOW_MS) return\n', to: '' }] },
  { name: 'n1: a verdict begun before reset lands in the new open', row: 'id: reset while the ik was being verified', edits: [{ file: ID,
    from: "        const h = f.idp === undefined ? null : await proofHash(f.idp)\n        if (ep !== this.epoch) return\n", to: "        const h = f.idp === undefined ? null : await proofHash(f.idp)\n" },
    { file: ID, from: "    const next = (this.queues.get(actor) ?? Promise.resolve()).then(() => (ep === this.epoch ? fn() : undefined))", to: "    const next = (this.queues.get(actor) ?? Promise.resolve()).then(() => fn())" }] },
  { name: 'n2: a proof on an unproven beat is kept', row: 'id: a proof sent with no possession proof was not kept', edits: [{ file: ID,
    from: "        fail = { idk, idh }\n", to: "        fail = { idk, idh }\n        if (f.idp !== undefined && typeof f.idh === 'string') { const hh = await proofHash(f.idp); if (hh === f.idh) { let s2 = this.actors.get(actor); if (!s2) this.actors.set(actor, s2 = fresh()); this.keep(actor, s2, hh, f.idp) } }\n" }] },
  { name: 'n2: no cap on proofs held', row: 'the oldest is dropped (the actor stays proven)', edits: [{ file: ID,
    from: '    while (this.held.length > ID_MAX_PROOFS) {', to: '    while (false) {' }] },
  { name: 'a member copy does not prove its device key', row: 'tx: a member copy names its device key and proves it', edits: [{ file: SS,
    from: '    if (c.v === 2 && c.invite) return cachedMemberIdentity(this.store.doc.docId) ?? null\n', to: '' }] },
  // ---- rules the rebuilt rig pins beyond the earlier suite
  { name: 'kp: an unsigned beat is judged at once, overtaking a signed one still verifying', row: 'kp: an unsigned beat right behind a signed one is judged after it', edits: [{ file: KP,
    from: '    if (!pending && !kp) {', to: '    if (!kp) {' }] },
  { name: 'kp: a dropped actor stays proven', row: 'kp: a dropped actor is not proven', edits: [{ file: KP,
    from: '    const st = this.actors.get(actor)\n    if (st) st.proven = false\n', to: '    const st = this.actors.get(actor)\n' }] },
  { name: 'tx: a proof timestamp repeats when the clock does not move', row: 'tx: proof timestamps strictly increase', edits: [{ file: SS,
    from: '          const t = Math.max(Date.now(), this.lastProofT + 1)', to: '          const t = Date.now()' }] },
  { name: 'id: a re-sent ik is recognised by its t and signature alone', row: 'id: the same ik re-sent naming another proof hash, or another key, is unproven', edits: [{ file: ID,
    from: '        const key = `${t}.${String(g)}.${idk}.${idh}`', to: '        const key = `${t}.${String(g)}`' }] },
  { name: 'id: a drop does not demand a newer ik', row: 'id: its last ik replayed after the drop is unproven', edits: [{ file: ID,
    from: '      if (st) { st.proven = false; st.strict = true }', to: '      if (st) { st.proven = false }' }] },
  { name: 'rx: the receiver never sends its ask', row: 'rx: three proven beats naming an unheld proof send one ask', edits: [{ file: SS,
    from: "      if (ask) this.send({ t: 'idq', a: this.actor, to: actor, h: ask })\n", to: '' }] },
  { name: 'rx: an identity verdict does not tell the app', row: 'rx: the identity verdict emits peers', edits: [{ file: SS,
    from: '      if (changed) this.emitPeers()\n    })\n  }', to: '    })\n  }' }] },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-sync-proofs-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: m.edits })))
// @ts-ignore: a .mjs helper
const { pool, mutantJobs } = await import('./lib/mutant-guard.mjs')

/** A copy of what the rig reads. */
function tree(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'sync-proofs-mutant-')))
  cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true })
  cpSync(join(root, 'slides/src'), join(d, 'slides/src'), { recursive: true })
  for (const f of ['package.json', 'tsconfig.json']) if (existsSync(join(root, 'slides', f))) cpSync(join(root, 'slides', f), join(d, 'slides', f))
  if (existsSync(join(root, 'slides/node_modules'))) symlinkSync(realpathSync(join(root, 'slides/node_modules')), join(d, 'slides/node_modules'))
  mkdirSync(join(d, 'scripts'))
  cpSync(join(root, 'scripts/lib'), join(d, 'scripts/lib'), { recursive: true })
  cpSync(join(root, RIG), join(d, RIG))
  return d
}
function run(d: string): Promise<{ status: number | null; tail: string; failLines: string[] }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ['--no-warnings', join(d, RIG)], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    c.stdout.on('data', (b) => { out += b })
    c.stderr.on('data', () => {})
    const timer = setTimeout(() => c.kill('SIGKILL'), 60_000)
    c.on('close', (status) => {
      clearTimeout(timer)
      const tail = (out.match(/\d+\/\d+ checks passed/g) ?? []).pop() ?? `(no count; exit ${status})`
      resolve({ status, tail, failLines: out.split('\n').filter((l) => /^ {2}FAIL/.test(l)) })
    })
  })
}

/** Apply a mutant's edits to the tree; each must match exactly once. Returns what to put back, or the edit that did not apply. */
function apply(d: string, edits: Edit[]): { restore: Map<string, string> } | { missed: string } {
  const restore = new Map<string, string>()
  const now = new Map<string, string>()
  for (const e of edits) {
    const p = join(d, e.file)
    if (!restore.has(p)) restore.set(p, readFileSync(p, 'utf8'))
    const src = now.get(p) ?? restore.get(p)!
    const n = src.split(e.from).length - 1
    if (n !== 1) return { missed: `${e.file} (found ${n})` }
    now.set(p, src.replace(e.from, () => e.to))
  }
  for (const [p, s] of now) writeFileSync(p, s)
  return { restore }
}

const t0 = performance.now()
const jobs = Math.min(4, mutantJobs(4))
const only = process.env.MUTANT
const list = only ? MUTANTS.filter((m) => m.name.includes(only)) : MUTANTS
const trees = Array.from({ length: Math.min(jobs, list.length) || 1 }, () => tree())
const free = [...trees]

console.log('positive control: the unmutated sources pass the rig')
{
  const r = await run(trees[0])
  ok(r.status === 0 && r.failLines.length === 0 && /^(\d+)\/\1 /.test(r.tail), `${RIG}: ${r.tail}`)
  for (const l of r.failLines) console.log(`        ${l.trim()}`)
}

console.log(`\n${list.length} mutants, each a weaker rule: every one must turn the rig red on its row (${trees.length} at a time)`)
const results = await pool(list, trees.length, async (m: (typeof MUTANTS)[number]) => {
  const d = free.pop()!
  try {
    const a = apply(d, m.edits)
    if ('missed' in a) return { m, line: `applies exactly once: ${m.name} — ${a.missed}`, pass: false }
    try {
      const r = await run(d)
      const onRow = r.failLines.filter((l) => l.includes(m.row)).length
      const pass = r.status !== 0 && onRow > 0
      return { m, pass, line: `killed on its row: ${m.name} — ${r.status === 0 ? 'green' : `${r.failLines.length} FAIL, ${onRow} on "${m.row}"`}${r.status === null ? ' (timed out)' : ''}` }
    } finally {
      for (const [p, s] of a.restore) writeFileSync(p, s)
    }
  } finally { free.push(d) }
})
for (const r of results) ok(r.pass, r.line)
for (const d of trees) rmSync(d, { recursive: true, force: true })

console.log(`\n${checks - failures}/${checks} checks passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`)
process.exit(failures ? 1 : 0)
