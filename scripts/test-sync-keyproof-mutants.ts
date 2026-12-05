#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for the presence key proof (kernel/src/sync/keyproof.ts and
// its use in session.ts).
//
//   node scripts/test-sync-keyproof-mutants.ts
//
// Each mutant weakens one rule in a COPY of the sources; scripts/
// test-sync-keyproof.ts must then fail. The unmutated copy must pass first
// (positive control), and every edit must apply exactly once.
//
// SIDE BY SIDE, IN ONE PROCESS. The rig takes ~27 s and spends ~1 s of it on
// the CPU: the rest is real-time waits (refresh windows, cooldowns, beats). So
// the mutants run as worker threads of this one process, BENTO_MUTANT_THREADS
// at a time (default 24; 1 runs them one after another), each its own isolate
// with its own copy of the tree; their BroadcastChannels are named by a random
// docId per run, so they never hear each other. Load is not a kill: unmutated
// copies run in the same batch, and if any of them goes red every kill of that
// batch is decided again alone; a mutant that survives is always decided alone.
// The release check reruns only what changed (scripts/lib/mutant-scope.mjs).

import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync, existsSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

type Edit = { file: string; from: string; to: string }
const KP = 'kernel/src/sync/keyproof.ts', SS = 'kernel/src/sync/session.ts', ID = 'kernel/src/sync/idproof.ts'
// `row`, when given: the rig must go red ON that row (a FAIL line carrying it), not merely somewhere
const MUTANTS: Array<{ name: string; edits: Edit[]; row?: string }> = [
  { name: 'the signature is not checked', edits: [{ file: KP,
    from: '    return await crypto.subtle.verify(ALG, key,', to: '    return true || await crypto.subtle.verify(ALG, key,' }] },
  { name: 'the proof text leaves out the actor', edits: [{ file: KP,
    from: '  `pres.v1.${roomId}.${actor}.${pub}.${t}`', to: '  `pres.v1.${roomId}.${pub}.${t}`' }] },
  { name: 'the proof text leaves out the room', edits: [{ file: KP,
    from: '  `pres.v1.${roomId}.${actor}.${pub}.${t}`', to: '  `pres.v1.${actor}.${pub}.${t}`' }] },
  { name: 'no freshness window', edits: [{ file: KP,
    from: " || Math.abs(this.now() - t) > PROOF_SKEW_MS) return", to: ') return' }] },
  { name: 'timestamps need not increase', edits: [
    { file: KP, from: "if (typeof t !== 'number' || t <= st.lastT ||", to: "if (typeof t !== 'number' ||" },
    { file: KP, from: ' || st.pub !== pub || t <= st.lastT) return', to: ' || st.pub !== pub) return' }] },
  { name: 'a beat without a valid proof keeps an earlier proof', edits: [{ file: KP,
    from: '      st.proven = false // until THIS beat proves it\n', to: '' }] },
  { name: 'an unproven beat keeps an earlier proof', edits: [{ file: KP,
    from: '      st.proven = false\n      st.pub = typeof pub', to: '      st.pub = typeof pub' }] },
  { name: 'a revocation is not recorded', edits: [{ file: KP,
    from: '    this.revoked.add(pub)\n    for (const st of this.actors.values()) if (st.pub === pub) st.proven = false\n', to: '' }] },
  { name: 'a revoked key can be proven again', edits: [
    { file: KP, from: '      if (!roomId || this.revoked.has(pub) || !kp) return', to: '      if (!roomId || !kp) return' },
    { file: KP, from: '      if (this.revoked.has(pub) || st.pub !== pub', to: '      if (st.pub !== pub' },
    { file: KP, from: ' && st.pub === pub && !this.revoked.has(pub)', to: ' && st.pub === pub' }] },
  { name: 'a revocation during verification is not re-checked', edits: [
    { file: KP, from: '      if (this.revoked.has(pub) || st.pub !== pub', to: '      if (st.pub !== pub' },
    { file: KP, from: ' && st.pub === pub && !this.revoked.has(pub)', to: ' && st.pub === pub' }] },
  { name: 'keyProven ignores which key is asked about', edits: [{ file: KP,
    from: " && typeof pub === 'string' && st.pub === pub && ", to: ' && ' }] },
  { name: 'a peer that left stays proven', edits: [
    { file: SS, from: '    return this.peersMap.has(actor) && this.proofs.proven(actor, pub)', to: '    return this.proofs.proven(actor, pub)' },
    { file: SS, from: '          this.proofs.drop(f.a)\n', to: '' }] },
  { name: 'a proof nested in presence is used', edits: [{ file: SS,
    from: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp, f)",
    to: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp ?? (f.p as { kp?: unknown }).kp, f)" }] },
  { name: 'the peer record keeps a nested proof field', edits: [{ file: SS,
    from: '    this.peersMap.set(actor, { ...rest, actor, at: Date.now() })', to: '    this.peersMap.set(actor, { ...p, actor, at: Date.now() })' }] },
  { name: 'the relay revoked note is not passed on', edits: [{ file: 'kernel/src/sync/online.ts',
    from: "      if (typeof env.p === 'string' && env.p) this.hooks.onRevoked?.(env.p)\n", to: '' }] },
  { name: 'joinFromDoc does not wire revocations to the session', edits: [{ file: 'kernel/src/sync/online.ts',
    from: '      onRevoked: (pub) => session.noteRevoked(pub),\n', to: '' }] },
  { name: 'the sender never attaches a proof', edits: [{ file: SS,
    from: '          out = { ...frame, kp: await signProof(key, room!, this.actor, s!.pub, t) }', to: '          out = frame' }] },
  // ---- K-ID3b: the identity proof in presence (idproof.ts)
  { name: 'A4: resolve unproven pubs (the claimed key and any held proof)', edits: [{ file: SS,
    from: "    const id = this.peerIdentity(actor)\n    if (!id) return 'unproven'",
    to: "    const id = this.peerIdentity(actor) ?? (this as any).ids.claimed(actor)\n    if (!id) return 'unproven'" }, { file: ID,
    from: '  /** Has `actor` proven, in this session, that it holds the identity key `pub`? */',
    to: '  claimed(actor: string) { const st = this.actors.get(actor); const pr = st?.idh ? st.proofs.get(st.idh) : undefined; return st?.idk && pr ? { pub: st.idk, proof: pr } : null }\n  /** Has `actor` proven, in this session, that it holds the identity key `pub`? */' }] },
  { name: 'peerIdentity ignores whether the actor proved its key', edits: [{ file: ID,
    from: '    if (!st || !st.proven || !st.idk || !st.idh) return null', to: '    if (!st || !st.idk || !st.idh) return null' }] },
  { name: 'the possession proof is not verified', edits: [{ file: ID,
    from: '    return await crypto.subtle.verify(ALG, key, sig as BufferSource, te.encode(text))', to: '    return true || await crypto.subtle.verify(ALG, key, sig as BufferSource, te.encode(text))' }] },
  { name: 'the nonce leaves out the actor', edits: [{ file: ID,
    from: '`idpres.v1.${roomId}.${actor}.${idk}.${idh}.${t}`', to: '`idpres.v1.${roomId}.${idk}.${idh}.${t}`' }] },
  { name: 'the nonce leaves out the proof hash', edits: [{ file: ID,
    from: '`idpres.v1.${roomId}.${actor}.${idk}.${idh}.${t}`', to: '`idpres.v1.${roomId}.${actor}.${idk}.${t}`' }] },
  { name: "a proof is kept whatever the frame's idh says", edits: [{ file: ID,
    from: '        if (h !== null && h === idh) this.keep(actor, st, h, f.idp)', to: '        if (h !== null) this.keep(actor, st, idh, f.idp)' }] },
  { name: 'no freshness window for the identity proof', edits: [{ file: ID,
    from: "        if (typeof t !== 'number' || Math.abs(now - t) > PROOF_SKEW_MS) return", to: "        if (typeof t !== 'number') return" }] },
  { name: 'an older identity proof is accepted', edits: [{ file: ID,
    from: '        if (t < lastT || (st0?.strict && t === lastT)) return', to: '        if (st0?.strict && t === lastT) return' }] },
  { name: 'the same t with another signature is accepted', edits: [{ file: ID,
    from: '        if (t === lastT && !resent) return\n', to: '' }] },
  { name: 'a beat without ik keeps an earlier identity proof', edits: [{ file: ID,
    from: '        if (fail && st0) { st0.proven = false; st0.idk = fail.idk; st0.idh = fail.idh }', to: '        if (fail && st0) { st0.idk = fail.idk; st0.idh = fail.idh }' }] },
  // the verdict is recorded in one step at the end (the People panel's transient)
  { name: 'verdict: the actor reads unproven while its next beat is verified', row: 'the identity stays proven', edits: [{ file: ID,
    from: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n',
    to: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n      if (st0) st0.proven = false\n' }] },
  { name: 'verdict: (same edit) seen by an app on a peers event', row: 'every peers event while a proven peer keeps beating', edits: [{ file: ID,
    from: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n',
    to: '      let fail: { idk?: string; idh?: string } | null = { idk: st0?.idk, idh: st0?.idh }\n      if (st0) st0.proven = false\n' }] },
  { name: "verdict: a beat's key is recorded before it is proven", row: 'that key reads unproven until its verdict', edits: [{ file: ID,
    from: '        fail = { idk, idh }\n', to: '        fail = { idk, idh }\n        if (st0) { st0.idk = idk; st0.idh = idh }\n' }] },
  // #1030 n1: a key swapped in with a forged ik
  { name: "verdict: forged swap: the beat's key is recorded before it is proven", row: 'a key swapped in with a forged ik never reads proven', edits: [{ file: ID,
    from: '        fail = { idk, idh }\n', to: '        fail = { idk, idh }\n        if (st0) { st0.idk = idk; st0.idh = idh }\n' }] },
  { name: 'verdict: forged swap: a failed beat leaves the earlier key proven', row: 'once judged nobody is proven', edits: [{ file: ID,
    from: '        if (fail && st0) { st0.proven = false; st0.idk = fail.idk; st0.idh = fail.idh }', to: '        if (fail && st0) { st0.idk = st0.idk }' }] },
  { name: 'a beat with no identity fields keeps an earlier identity proof', edits: [{ file: ID,
    from: '      if (st) { st.proven = false; st.idk = undefined; st.idh = undefined }', to: '      if (st) { st.idk = st.idk }' }] },
  { name: 'a peer that left keeps its identity (and its last ik replays)', edits: [
    { file: SS, from: '    return this.peersMap.has(actor) ? this.ids.peer(actor) : null', to: '    return this.ids.peer(actor)' },
    { file: SS, from: '          void this.ids.drop(f.a)\n', to: '' }] },
  { name: 'identity fields nested in presence are used', edits: [{ file: SS,
    from: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp, f)", to: "      case 'p':\n        this.notePresence(f.a, f.p, f.kp, { ...(f.p as object), ...f })" }] },
  { name: 'the peer record keeps nested identity fields', edits: [{ file: SS,
    from: '    const { kp: _kp, idk: _k, idh: _h, ik: _i, idp: _p, ...rest }', to: '    const { kp: _kp, ...rest }' }] },
  { name: 'every beat carries the whole proof', edits: [{ file: SS,
    from: '    if (hello || this.idSendFull) { out.idp = me.proof; this.idSendFull = false }', to: '    { out.idp = me.proof; this.idSendFull = false }' }] },
  { name: 'useIdentity(null) keeps the earlier identity', edits: [{ file: SS,
    from: '    const gen = ++this.idGen\n    this.clearIdentity(false)\n', to: '    const gen = ++this.idGen\n' }] },
  // a signature from ANOTHER key now asks whoami again ('rekey', above it), so what this
  // check still decides alone is a signature that names no key at all
  { name: 'the signing key is not checked against the certified key', row: 'a signature that does not name its key is not used', edits: [{ file: SS,
    from: '    if (!res || res.ok !== true || res.pub !== me.pub || typeof res.sig', to: '    if (!res || res.ok !== true || typeof res.sig' }] },
  { name: 'a hanging agent signature is not timed out', edits: [{ file: SS,
    from: '      new Promise<null>((r) => { timer = setTimeout(() => r(null), SyncSession.ID_SIGN_TIMEOUT_MS) }),\n', to: '' }] },
  { name: 'a new document keeps the old open\'s identities', edits: [{ file: SS,
    from: '    this.ids.reset()\n    this.clearIdentity()\n', to: '' }] },
  { name: 'asks repeat on every beat', edits: [{ file: ID,
    from: '          if (at === undefined || now - at >= ID_ASK_RETRY_MS) {', to: '          if (true) {' }] },
  { name: 'asks are answered without a cooldown', edits: [{ file: SS,
    from: '    if (wait <= 0) answer()', to: '    if (true) answer()' }] },
  { name: 'an ask for another hash is answered', edits: [{ file: SS,
    from: '    if (!me || f.to !== this.actor || f.h !== me.hash) return', to: '    if (!me) return' }] },
  // ---- security-review-1007
  { name: 'F1: a capped actor map evicts the oldest state, and unproven frames create state', edits: [{ file: ID,
    from: "      const st0 = this.actors.get(actor)\n      // what an unproven verdict records",
    to: "      if (!this.actors.has(actor)) { if (this.actors.size >= 256) this.actors.delete(this.actors.keys().next().value!); this.actors.set(actor, fresh()) }\n      const st0 = this.actors.get(actor)\n      // what an unproven verdict records" }] },
  { name: 'F2: the drop is applied at once, not behind a beat still verifying', edits: [{ file: ID,
    from: "    return this.enqueue(actor, () => {\n      const st = this.actors.get(actor)\n      if (st) { st.proven = false; st.strict = true }\n    })",
    to: "    const st = this.actors.get(actor)\n    if (st) { st.proven = false; st.strict = true }\n    return Promise.resolve()" }] },
  { name: 'F2: peerIdentity ignores presence', edits: [{ file: SS,
    from: '    return this.peersMap.has(actor) ? this.ids.peer(actor) : null', to: '    return this.ids.peer(actor)' }] },
  { name: 'F3: a stale whoami lands after useIdentity(null)', edits: [{ file: SS,
    from: "    try { me = await agent.whoami() } catch { me = null }\n    if (gen !== this.idGen) return me\n", to: "    try { me = await agent.whoami() } catch { me = null }\n" },
    { file: SS, from: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n    if (gen !== this.idGen) return me\n",
      to: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n" }] },
  { name: 'R1: only the check after the proof hash is dropped', edits: [{ file: SS,
    from: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n    if (gen !== this.idGen) return me\n",
      to: "    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null\n" }] },
  { name: 'F3: a signature finishing after withdrawal rides the beat', edits: [{ file: SS,
    from: "      let got = await this.signIdKey(me, room)\n      if (gen !== this.idGen) return {}\n", to: "      let got = await this.signIdKey(me, room)\n" }] },
  // re-authentication ("Confirm it's you"): the agent signs with a new device key
  { name: 'reauth: a signature from another key is dropped, never asking whoami again', row: 'a signature from another key asks whoami again', edits: [{ file: SS,
    from: "    if (res && res.ok === true && typeof res.pub === 'string' && res.pub !== me.pub) return 'rekey'\n", to: '' }] },
  { name: "reauth: a 'reauth' refusal does not ask whoami again", row: "a 'reauth' refusal asks whoami again", edits: [{ file: SS,
    from: "    if (res && res.ok === false && res.reason === 'reauth') return 'rekey'\n", to: '' }] },
  { name: 'reauth: the new key carried with the old proof', row: 'the peer holds the new proof for the new key', edits: [{ file: SS,
    from: '    this.idSelf = { agent: me.agent, pub: who.devicePub, proof: who.proof!, hash, account: me.account }\n', to: '    this.idSelf = { agent: me.agent, pub: who.devicePub, proof: me.proof, hash: me.hash, account: me.account }\n' }] },
  { name: 'reauth: a null whoami on asking again keeps the identity', row: 'a null whoami on asking again withdraws', edits: [{ file: SS,
    from: "    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }\n", to: "    if (who && hash && (typeof who.accountPub !== 'string' || who.accountPub !== me.account)) { this.clearIdentity(); return null }\n    if (!who || !hash) return null\n" }] },
  { name: 'reauth: whoami naming another account is switched to', row: 'whoami naming another account on asking again', edits: [{ file: SS,
    from: "    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }\n", to: '    if (!who || !hash) { this.clearIdentity(); return null }\n' }] },
  { name: 'reauth: an answer naming no account passes the account check', row: 'whoami without accountPub on asking again', edits: [{ file: SS,
    from: "    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }\n", to: '    if (!who || !hash || who.accountPub !== me.account) { this.clearIdentity(); return null }\n' }] },
  // reidentify has ONE withdrawal check, after whoami and the hash (a check between
  // them could never decide: nothing changes state there). Red on three rows: during
  // whoami, during the hash, and a stale re-ask after a fresh useIdentity.
  { name: 'reauth: a withdrawal while whoami is re-asked is not seen', row: 'withdrawn during the re-asked whoami', edits: [{ file: SS,
    from: "    if (gen !== this.idGen || this.idSelf !== me) return null\n    // an answer naming no account", to: "    // an answer naming no account" }] },
  { name: 'reauth: (same edit) judged on the hash window', row: 'withdrawn while the new proof is hashed', edits: [{ file: SS,
    from: "    if (gen !== this.idGen || this.idSelf !== me) return null\n    // an answer naming no account", to: "    // an answer naming no account" }] },
  { name: 'reauth: (same edit) judged on a stale re-ask', row: 'a stale re-ask that answers null after a fresh useIdentity', edits: [{ file: SS,
    from: "    if (gen !== this.idGen || this.idSelf !== me) return null\n    // an answer naming no account", to: "    // an answer naming no account" }] },
  { name: 'reauth: whoami asked again with no window', row: 'whoami is asked again at most once per refresh window', edits: [{ file: SS,
    from: '        this.idRetryAt = Date.now() + SyncSession.ID_REFRESH_MS\n        const next = await this.reidentify(me, gen)\n', to: '        const next = await this.reidentify(me, gen)\n' }] },
  { name: 'F4: an unproven beat makes the receiver ask', edits: [{ file: ID,
    from: "        if (!roomId || !f.ik || typeof f.ik !== 'object') return\n", to: "        if (!roomId || !f.ik || typeof f.ik !== 'object') { ask = idh; return }\n" }] },
  { name: 'resend: the same ik is taken again however long ago it was first accepted', edits: [{ file: ID,
    from: '        if (resent && now - st0!.lastKeyAt > ID_RESEND_WINDOW_MS) return\n', to: '' }] },
  { name: 'n1: a verdict begun before reset lands in the new open', edits: [{ file: ID,
    from: "        const h = f.idp === undefined ? null : await proofHash(f.idp)\n        if (ep !== this.epoch) return\n", to: "        const h = f.idp === undefined ? null : await proofHash(f.idp)\n" },
    { file: ID, from: "    const next = (this.queues.get(actor) ?? Promise.resolve()).then(() => (ep === this.epoch ? fn() : undefined))", to: "    const next = (this.queues.get(actor) ?? Promise.resolve()).then(() => fn())" }] },
  { name: 'n2: a proof on an unproven beat is kept', edits: [{ file: ID,
    from: "        fail = { idk, idh }\n", to: "        fail = { idk, idh }\n        if (f.idp !== undefined && typeof f.idh === 'string') { const hh = await proofHash(f.idp); if (hh === f.idh) { let s2 = this.actors.get(actor); if (!s2) this.actors.set(actor, s2 = fresh()); this.keep(actor, s2, hh, f.idp) } }\n" }] },
  { name: 'n2: no cap on proofs held', edits: [{ file: ID,
    from: '    while (this.held.length > ID_MAX_PROOFS) {', to: '    while (false) {' }] },
  { name: 'a member copy does not prove its device key', edits: [{ file: SS,
    from: '    if (c.v === 2 && c.invite) return cachedMemberIdentity(this.store.doc.docId) ?? null\n', to: '' }] },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-sync-keyproof-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: m.edits })))

function tree(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'keyproof-mutant-')))
  cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true })
  cpSync(join(root, 'slides/src'), join(d, 'slides/src'), { recursive: true })
  for (const f of ['package.json', 'tsconfig.json']) if (existsSync(join(root, 'slides', f))) cpSync(join(root, 'slides', f), join(d, 'slides', f))
  if (existsSync(join(root, 'slides/node_modules'))) symlinkSync(realpathSync(join(root, 'slides/node_modules')), join(d, 'slides/node_modules'))
  mkdirSync(join(d, 'scripts'))
  cpSync(join(root, 'scripts/lib'), join(d, 'scripts/lib'), { recursive: true })
  cpSync(join(root, 'scripts/test-sync-keyproof.ts'), join(d, 'scripts/test-sync-keyproof.ts'))
  return d
}
type Run = { status: number; tail: string; fails: number; failLines: string[] }
/** The rig in a worker thread over the copy `d`; stopped after 120 s like the old child process. */
function run(d: string): Promise<Run> {
  return new Promise((done) => {
    const w = new Worker(pathToFileURL(join(d, 'scripts/test-sync-keyproof.ts')), { stdout: true, stderr: true })
    let out = '', ended = false, status: number | null = null
    const finish = () => {
      if (!ended || status === null) return
      clearTimeout(timer)
      const tail = (out.match(/\d+\/\d+ checks passed/g) ?? []).pop() ?? `(no count; exit ${status})`
      const failLines = out.split('\n').filter((l) => /^ {2}FAIL/.test(l))
      done({ status, tail, fails: failLines.length, failLines })
    }
    const timer = setTimeout(() => { out += '\n(timed out after 120 s)'; void w.terminate() }, 120_000)
    w.stdout.on('data', (c) => { out += c })
    w.stdout.on('end', () => { ended = true; finish() })
    w.stderr.resume()
    w.on('error', (e) => { out += `\n(thread error: ${e.message})` })
    w.on('exit', (code) => { status = code; finish() })
  })
}
async function inPool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]) }
  }))
  return out
}

// the release check reruns only what changed (scripts/lib/mutant-scope.mjs; off by hand)
// @ts-ignore: a .mjs helper
const { mutantScope } = await import('./lib/mutant-scope.mjs')
const scope = await mutantScope({ suite: 'scripts/test-sync-keyproof-mutants.ts', rigs: ['scripts/test-sync-keyproof.ts'] })
// MUTANT=<part of a name> runs only the matching mutants (a fix round re-runs what it changed)
const only = process.env.MUTANT
const list = (only ? MUTANTS.filter((m) => m.name.includes(only)) : MUTANTS).map((m) => ({ m, dec: scope.decide(m, [...new Set(m.edits.map((e) => e.file))]) }))
for (const { m, dec } of list) if (dec.skip) scope.notRerun(m.name, dec.why)
const THREADS = Math.max(1, Number(process.env.BENTO_MUTANT_THREADS) || 24)
const CONTROLS = THREADS > 1 ? 3 : 0

console.log('positive control: the unmutated copy passes the rig')
if (list.some((x) => !x.dec.skip)) {
  const d = tree()
  const r = await run(d)
  ok(r.status === 0 && r.fails === 0 && /^(\d+)\/\1 /.test(r.tail), `test-sync-keyproof.ts: ${r.tail}`)
  rmSync(d, { recursive: true, force: true })
}

/** One job: a mutant applied to a fresh copy (or the unmutated copy, a control), then the rig. */
type Job = { m: (typeof MUTANTS)[number] | null }
async function judge(j: Job): Promise<{ applied: boolean; r: Run | null; why: string }> {
  const d = tree()
  try {
    let why = ''
    for (const e of j.m?.edits ?? []) {
      const p = join(d, e.file)
      const src = readFileSync(p, 'utf8')
      const n = src.split(e.from).length - 1
      if (n !== 1) { why = `${e.file} (found ${n})`; break }
      writeFileSync(p, src.replace(e.from, () => e.to))
    }
    if (why) return { applied: false, r: null, why }
    return { applied: true, r: await run(d), why: '' }
  } finally { rmSync(d, { recursive: true, force: true }) }
}
const killedBy = (m: (typeof MUTANTS)[number], r: Run) => {
  const onRow = m.row ? r.failLines.filter((l) => l.includes(m.row!)).length : r.fails
  return { killed: r.status !== 0 && r.fails > 0 && onRow > 0, onRow }
}

const todo = list.filter((x) => !x.dec.skip)
console.log(`\n${todo.length} mutants, each a weaker rule: every one must turn the rig red (${THREADS > 1 ? `${THREADS} at a time, threads of one process, with ${CONTROLS} unmutated copies among them` : 'one at a time'})`)
const jobs: Job[] = todo.map((x) => ({ m: x.m }))
// the controls spread through the batch, so they share its load
for (let k = 0; k < CONTROLS; k++) jobs.splice(Math.floor(((k + 1) * jobs.length) / (CONTROLS + 1)) + k, 0, { m: null })
const t0 = Date.now()
const first = await inPool(jobs, THREADS, judge)
const controls = first.filter((_, i) => jobs[i].m === null)
const loadRed = controls.some((c) => !c.r || c.r.status !== 0 || c.r.fails > 0)
if (CONTROLS) console.log(`  side by side: ${controls.length} unmutated copies in the batch ${loadRed ? 'went RED under its load: every kill is decided again alone' : 'all passed: a red run in the batch is the mutant, not the load'} (${controls.map((c) => c.r?.tail ?? 'no run').join(', ')})`)
for (let i = 0, k = 0; i < jobs.length; i++) {
  const m = jobs[i].m
  if (!m) continue
  const x = todo[k++]
  let res = first[i]
  if (!res.applied) { ok(false, `applies exactly once: ${m.name} — ${res.why}`); continue }
  let v = killedBy(m, res.r!)
  let how = ''
  // a survivor, or any kill when the batch's own controls went red: decided alone
  if (THREADS > 1 && (!v.killed || loadRed)) { res = await judge({ m }); v = killedBy(m, res.r!); how = ', decided alone' }
  scope.record(x.dec, v.killed)
  ok(v.killed, `killed${m.row ? ' on its row' : ''}: ${m.name} — ${res.r!.status === 0 ? 'green' : `${res.r!.fails} FAIL${m.row ? `, ${v.onRow} on "${m.row}"` : ''}`}${how}`)
}
console.log(`  (${todo.length} mutants in ${((Date.now() - t0) / 1000).toFixed(0)} s)`)

console.log(`\n${checks - failures}/${checks} checks passed`)
if (scope.summary()) console.log(scope.summary())
process.exit(failures ? 1 : 0)
