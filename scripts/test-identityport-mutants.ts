#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for bento/id over a MessagePort and the peer resolver
// (kernel/src/identityport.ts, and the rules it relies on in identity.ts,
// roster.ts and devices.ts).
//
//   node scripts/test-identityport-mutants.ts
//
// Each mutant loosens ONE rule in a COPY of kernel/src; scripts/test-
// identityport.ts must then fail ON THE ROW that guards the rule (a FAIL line
// carrying that row's tag), not merely somewhere. The unmutated copy passes
// first (positive control), every mutant must apply to exactly one place, and
// the mutated text is read back from the copy before the rig runs, so a
// refactor that moves the code turns this rig red instead of vacuous.
//
// The runs use one copy of the sources per worker (BENTO_MUTANT_JOBS, at most
// 4, default 4), reused for every mutant: the mutant's files are written in and
// put back after its run (scripts/lib/mutant-trees.mjs).

import { cpSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

type Mutant = { name: string; row: string; from: string; to: string; file?: string; and?: Array<[string, string]> }
const PORT = 'identityport.ts', ID = 'identity.ts', ROS = 'roster.ts', DEV = 'devices.ts', PQS = 'pqseal.ts'
const MUTANTS: Mutant[] = [
  // K1 wire
  { name: 'extra keys accepted', row: '[K1 wire]',
    from: "!KEYS[op as Op].includes(Object.keys(m).sort().join(','))) return 'keys'", to: "false) return 'keys'" },
  { name: 'symbol keys accepted', row: '[K1 wire]',
    from: "  if (Object.getOwnPropertySymbols(m).length || !KEYS[op as Op]", to: "  if (!KEYS[op as Op]" },
  { name: 'any prototype is plain', row: '[K1 wire]', from: '  return p === Object.prototype || p === null\n', to: '  return true\n' },
  { name: 'getters inside a proof accepted', row: '[K1 wire]',
    from: "  for (const k of keys) { const d = Object.getOwnPropertyDescriptor(m, k); if (!d || !('value' in d)) return false }\n", to: '' },
  { name: 'any op name', row: '[K1 wire]', from: "  if (typeof op !== 'string' || !(OPS as readonly string[]).includes(op)) return 'op'\n",
    to: "  if (typeof op !== 'string' || !(op in KEYS)) return 'op'\n", and: [["  whoami: ['id,op,t,v'],\n", "  whoami: ['id,op,t,v'],\n  unwrap: ['id,op,t,v'],\n  share: ['id,op,t,v'],\n"]] },
  { name: 'any sign purpose', row: '[K1 wire]',
    from: "    if (typeof m.purpose !== 'string' || !(PURPOSES as readonly string[]).includes(m.purpose)) return 'purpose'\n", to: "    if (typeof m.purpose !== 'string') return 'purpose'\n" },
  { name: 'no payload cap', row: '[K1 wire]', from: " || m.payload.length > SIGN_PAYLOAD_MAX) return 'payload'", to: ") return 'payload'" },
  { name: 'a proof may carry extra keys (directoryKeys)', row: '[K1 wire]',
    from: "    if (!exact(p, ['chain', 'device'], ['pq'])) return null\n", to: "    if (!isPlain(p) || !('chain' in p) || !('device' in p)) return null\n" },
  { name: 'a hole in the chain read as a link', row: '[K1 wire]', from: '      if (!exact(l, LINK_REQUIRED, LINK_OPTIONAL)) return null\n', to: '      if (l === undefined) continue\n      if (!exact(l, LINK_REQUIRED, LINK_OPTIONAL)) return null\n' },
  { name: 'ids may repeat', row: '[K1 wire]', from: ' || id <= lastId) return', to: ' || id < lastId) return' },
  { name: 'no in-flight cap', row: '[K3 limits]', from: "    if (inFlight >= L.maxInFlight) return drop('in-flight')\n", to: '' },
  { name: 'no rate cap', row: '[K3 limits]', from: "    if (++inWindow > L.rateMax) return drop('rate')\n", to: '    ++inWindow\n' },
  { name: 'an answer finishing after close counts as served', row: '[K3 limits] close() with an answer in flight',
    from: "  const served = (m: Record<string, unknown>) => { if (closed) return; stats.served++;", to: "  const served = (m: Record<string, unknown>) => { stats.served++;" },
  { name: 'drops never close the session', row: '[K3 limits]', from: '    if (stats.dropped >= L.maxDrops) session.close()\n', to: '' },
  { name: 'closing leaves the port served', row: '[K3 limits]',
    from: '      closed = true\n      port.removeEventListener', to: '      port.addEventListener',
    and: [['  const onMessage = (e: MessageEvent) => {\n    if (closed) return\n', '  const onMessage = (e: MessageEvent) => {\n'],
      ['  const send = (m: Record<string, unknown>) => { if (!closed) port.postMessage', '  const send = (m: Record<string, unknown>) => { port.postMessage'],
      ['chain = chain.then(() => (closed ? undefined : handle(r)))', 'chain = chain.then(() => handle(r))']] },
  { name: 'a host that reads the origin', row: '[K1 wire]',
    from: '  const onMessage = (e: MessageEvent) => {\n    if (closed) return\n', to: "  const onMessage = (e: MessageEvent) => {\n    if (closed || e.origin === 'x') return\n" },
  // K2 binding
  { name: 'the docId read from the request when present', row: '[K2 binding]',
    from: "  whoami: ['id,op,t,v'],\n", to: "  whoami: ['id,op,t,v', 'docId,id,op,t,v'],\n",
    and: [["  if (op === 'whoami') return { id, op }\n", "  if (op === 'whoami') return (typeof m.docId === 'string' ? { id, op, docId: m.docId } : { id, op }) as IdentityRequest\n"],
      ['      try { a = await agent.whoami(ctx) } catch { a = null }\n', '      try { a = await agent.whoami({ ...ctx, docId: (r as { docId?: string }).docId ?? ctx.docId }) } catch { a = null }\n']] },
  { name: 'the entry is the docId', row: '[K2 binding]', from: '    entry: o.entry,\n', to: '    entry: o.docId ?? o.entry,\n' },
  { name: 'the context is not frozen', row: '[K2 binding]', from: '  const ctx: IdentityContext = Object.freeze({', to: '  const ctx: IdentityContext = ({' },
  // K3 consent
  { name: 'sign before consent reaches the agent', row: '[R3 consent]',
    from: "      if (!consented) { gate('before-consent'); return served({ id: r.id, result: { ok: false, reason: 'declined' } }) }\n", to: '' },
  { name: 'resolve before consent reaches the agent', row: '[R3 consent]',
    from: "    if (!consented) { gate('before-consent'); return served({ id: r.id, identity: null }) }\n", to: '' },
  { name: 'a declined whoami is not final', row: '[R3 consent]',
    from: "      if (declined) { gate('declined-final'); return served({ id: r.id, identity: null }) }\n", to: '' },
  { name: 'a whoami that threw counts as consent', row: '[R3 consent]',
    from: '      try { a = await agent.whoami(ctx) } catch { a = null }\n', to: '      try { a = await agent.whoami(ctx) } catch { a = identityOnThrow }\n',
    and: [['export const IDENTITY_T = ', "const identityOnThrow = { name: 'x@example.com', email: 'x@example.com', vouchedBy: 'id.bento.page', accountPub: 'x', devicePub: 'A'.repeat(87) }\nexport const IDENTITY_T = "]] },
  { name: 'consent kept after a null whoami', row: '[R3 consent]',
    from: '      else { declined = true; consented = false }\n', to: '      else declined = true\n' },
  { name: 'an agent resolve that throws is rethrown', row: '[K4 filter]',
    from: '    try { a = await agent.resolve(ctx, r.proof === undefined ? { pub: r.pub } : { pub: r.pub, proof: r.proof }) } catch { a = null }\n',
    to: '    try { a = await agent.resolve(ctx, r.proof === undefined ? { pub: r.pub } : { pub: r.pub, proof: r.proof }) } catch (e) { throw e }\n' },
  { name: 'an agent sign that throws is rethrown', row: '[K4 filter]',
    from: "      try { a = await agent.sign(ctx, r.purpose, r.payload) } catch { a = { ok: false, reason: 'unavailable' } }\n",
    to: '      try { a = await agent.sign(ctx, r.purpose, r.payload) } catch (e) { throw e }\n' },
  { name: 'an agent resolve that throws answers with the last good answer', row: '[K4 filter]',
    from: '    try { a = await agent.resolve(ctx, r.proof === undefined ? { pub: r.pub } : { pub: r.pub, proof: r.proof }) } catch { a = null }\n',
    to: '    try { a = await agent.resolve(ctx, r.proof === undefined ? { pub: r.pub } : { pub: r.pub, proof: r.proof }); lastGood = a } catch { a = lastGood }\n',
    and: [['  let declined = false\n', '  let declined = false\n  let lastGood: unknown = null\n']] },
  { name: 'invite/revoke passed to the agent', row: '[R3 consent]',
    from: "      if (PHASE2_PURPOSES.includes(r.purpose)) { gate('phase-2'); return served({ id: r.id, result: { ok: false, reason: 'unavailable' } }) }\n", to: '' },
  { name: 'the purpose matcher skipped', row: '[R3 consent]',
    from: "      if (!payloadMatchesPurpose(r.purpose, r.payload)) { gate('purpose');", to: "      if (false) { gate('purpose');" },
  // K4 filter
  { name: 'resolve answers forwarded unchecked', row: '[K4 filter]', from: '    const res = a === null ? null : checkResolved(a)\n', to: '    const res = a as ResolvedIdentity | null\n' },
  { name: 'sign answers forwarded unchecked', row: '[K4 filter]', from: '      const res = checkSign(a)\n', to: '      const res = (a ?? null) as SignResult | null\n' },
  { name: 'whoami answers forwarded unchecked', row: '[K4 filter]',
    from: '      const c = a === null ? { identity: null, capped: false } : checkPublic(a)\n', to: '      const c = { identity: a as PublicIdentity | null, capped: false }\n' },
  { name: 'a whoami proof over the cap is kept', row: '[K4 filter]',
    from: "    if (p !== null && p !== 'cap') identity.proof = p\n", to: "    if (p !== null) identity.proof = raw as IdentityProof\n" },
  { name: 'resolve with a proof over the cap reaches the agent', row: '[K4 filter]',
    from: "    if (r.proof === 'cap') { gate('proof-cap'); return served({ id: r.id, identity: null }) }\n", to: '' },
  { name: 'checkResolved drops unconfirmedSince', row: '[K4 filter]', file: ID, from: '    for (const f of RESOLVED_G1_FIELDS) {\n', to: "    for (const f of RESOLVED_G1_FIELDS.filter((x) => x !== 'unconfirmedSince')) {\n" },
  // K5 anchor
  { name: 'an anchor from a pin past seq 0', row: '[K5 anchor]', file: ROS,
    from: '  if (!h || h.seq !== 0 || state.createdAt === null || typeof h.hash', to: '  if (!h || typeof h.hash' },
  { name: 'the anchor is the latest head', row: '[K5 anchor]', file: ROS,
    from: '  const h = state && Array.isArray(state.heads) ? state.heads[0] : undefined\n',
    to: '  const h = state && Array.isArray(state.heads) ? state.heads[state.heads.length - 1] : undefined\n',
    and: [['  if (!h || h.seq !== 0 || state.createdAt === null || typeof h.hash', '  if (!h || state.createdAt === null || typeof h.hash']] },
  { name: 'a reset counted as a roster change', row: '[K5 anchor]', file: ROS, from: "    if (r.value.auth === 'r') continue\n", to: '' },
  { name: 'the not-continuity text removed', row: '[K5 anchor]', file: ID, from: ' * THE ANCHOR IS NOT CONTINUITY OF THE PERSON.', to: ' * The anchor.' },
  // K6 g1
  { name: 'a bad G field keeps the marker', row: '[K6 compose]', file: ID, from: '      else whole = false\n', to: '' },
  { name: 'the marker without the anchor shape', row: '[K6 compose]', file: ID, from: ' && whole && ACCOUNT_ANCHOR_RE.test(accountPub)) out.fields = marker', to: ' && whole) out.fields = marker' },
  { name: 'checkResolved adds a missing marker', row: '[K6 compose]', file: ID,
    from: '    if (marker === RESOLVED_FIELDS && whole && ACCOUNT_ANCHOR_RE.test(accountPub)) out.fields = marker\n',
    to: '    if (whole && ACCOUNT_ANCHOR_RE.test(accountPub)) out.fields = RESOLVED_FIELDS\n' },
  { name: 'the marker read through a getter or the prototype', row: '[K6 compose]', file: ID,
    from: "    const marker = own(r, 'fields')\n", to: "    const marker = (r as Record<string, unknown>).fields\n" },
  { name: 'revoked accepts null', row: '[K6 compose]', file: ID, from: "  revoked: (v: unknown) => v === false || v ===", to: "  revoked: (v: unknown) => v === null || v === false || v ===" },
  { name: 'times may be any number', row: '[K6 compose]', file: ID,
    from: "const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_TIME\n",
    to: "const isTime = (v: unknown): v is number => typeof v === 'number'\n" },
  { name: 'unknown keys forwarded', row: '[K6 compose]', file: ID,
    from: '    const out: ResolvedIdentity = { name, email, vouchedBy, accountPub, firstSeen, changed }\n',
    to: '    const out: ResolvedIdentity = { ...(r as ResolvedIdentity), name, email, vouchedBy, accountPub, firstSeen, changed }\n    delete (out as { fields?: string }).fields\n' },
  { name: 'composeResolved accepts a K2 point', row: '[K6 compose]', file: ID,
    from: "  if (!f || typeof f.address !== 'string' || !ACCOUNT_ANCHOR_RE.test(f.anchor)) return null\n", to: "  if (!f || typeof f.address !== 'string') return null\n",
    and: [['  return c && c.fields === RESOLVED_FIELDS ? c : null\n', '  return c\n']] },
  { name: 'an unknown account age left out and the marker kept', row: '[K7 absent]', file: ID,
    from: '  if (f.accountSince === null) return null\n', to: '',
    and: [['    accountSince: f.accountSince,\n', '    ...(f.accountSince === null ? {} : { accountSince: f.accountSince }),\n']] },
  { name: 'unconfirmedSince omitted', row: '[K6 compose]', file: ID, from: '  if (f.mb !== 0) a.unconfirmedSince = f.mb\n', to: '' },
  { name: 'composeResolved writes unconfirmedSince 0', row: '[K6 compose]', file: ID, from: '  if (f.mb !== 0) a.unconfirmedSince = f.mb\n', to: '  a.unconfirmedSince = f.mb\n' },
  { name: 'a second marker setter in the relay', row: '[K6 compose]', file: PORT,
    from: '    const res = a === null ? null : checkResolved(a)\n', to: "    const res = a === null ? null : checkResolved(a)\n    if (res && res.accountPub.startsWith('g:')) res.fields = 'g1'\n" },
  // K7 resolve
  { name: 'the pub binding removed', row: '[R1b resolve]', file: PORT, from: "    if (dv.value.cert.devicePub !== pub) return miss('pub')\n", to: '' },
  { name: 'a chain from a pin anchors', row: '[R1b resolve]', file: PORT,
    from: '    const ch = await verifyRosterChain(proof.chain, common)\n',
    to: '    const ch = await verifyRosterChain(proof.chain, { ...common, pinned: await sha256b64u(proof.chain[0].ros) })\n',
    and: [["import { payloadMatchesPurpose } from './statements.ts'\n", "import { payloadMatchesPurpose, sha256b64u } from './statements.ts'\n"],
      ['  if (!h || h.seq !== 0 || state.createdAt === null || typeof h.hash', '  if (!h || typeof h.hash'],
      // three guards refuse a chain from a pin (no pin given, accountAnchor's seq 0, a null accountSince failing
      // composeResolved): they are redundant on purpose, so this mutant loosens all three together
      ['accountSince: b.state.createdAt,', 'accountSince: b.state.createdAt ?? b.state.ripenedAt,']] },
  { name: 'the proof\'s own keys trusted (any watt. signer)', row: '[R1b resolve]', file: PORT,
    from: '    const dv = await verifyDevice(proof.device as DeviceProof, { ...common, roster: b.state })\n',
    to: '    const dv = await verifyDevice(proof.device as DeviceProof, { ...common, directoryKeys: { ...common.directoryKeys, [(proof.device.watt.split(".")[6])]: "" }, roster: b.state })\n',
    and: [["  if (!(await verifyStatementSig(opts.directoryKeys[watt.kid], proof.wattSig, proof.watt))) return no('watt-signature')\n",
      "  if (opts.directoryKeys[watt.kid] !== '' && !(await verifyStatementSig(opts.directoryKeys[watt.kid], proof.wattSig, proof.watt))) return no('watt-signature')\n"]] },
  { name: 'no proof cap', row: '[R1b resolve]', file: PORT,
    from: "    if (over || new TextEncoder().encode(JSON.stringify(p)).length > PROOF_MAX_BYTES) return 'cap'\n", to: '',
    and: [['      if (over) return \'cap\'\n', '']] },
  { name: 'the cap counts characters', row: '[R1b resolve]', file: PORT,
    from: '    if (over || new TextEncoder().encode(JSON.stringify(p)).length > PROOF_MAX_BYTES)', to: '    if (over || JSON.stringify(p).length > PROOF_MAX_BYTES)' },
  { name: 'a second cap constant', row: '[R1b resolve]', file: PORT, from: "export const SIGN_PAYLOAD_MAX = 4096\n", to: "export const SIGN_PAYLOAD_MAX = 4096\nexport const PROOF_CAP_COPY = 64 * 1024\n" },
  { name: 'the resolver throws', row: '[R1b resolve]', file: PORT, from: "      try { return await run(q) } catch { return miss('error') }\n", to: '      return await run(q)\n' },
  // A3
  { name: 'judged against the presented chain only', row: '[A3 longest]', file: PORT, from: '{ ...common, roster: b.state })', to: '{ ...common, roster: ch.value })' },
  { name: 'first chain wins (no fork detection)', row: '[A3 fork]', file: PORT,
    from: "      else if (!prefix(hashes, b.hashes)) { b.forked = true; stats.forks++; return miss('fork') }\n", to: '' },
  { name: 'a fork poisons only the forked proof', row: '[A3 fork]', file: PORT, from: "    if (b?.forked) return miss('fork')\n", to: '' },
  // A5
  { name: 'name from the certificate label', row: '[A5 name]', file: PORT,
    from: '      address, anchor, tier: dv.value.tier,', to: '      address: dv.value.cert.label ?? address, anchor, tier: dv.value.tier,' },
  { name: 'vouchedBy not the constant', row: '[A5 name]', file: ID, from: "export const G_VOUCHER = 'id.bento.page'", to: "export const G_VOUCHER = 'bento.page'" },
  // A6
  { name: 'the lever ignores ob', row: '[A6 incident]', file: DEV, from: '  if (watt.ob !== 1) return false\n', to: '' },
  { name: 'the lever takes native keys', row: '[A6 incident]', file: DEV,
    from: "  if (!(cert.kind === 'wdev' || (cert.kind === 'dev2' && cert.via === 'passkey'))) return false\n", to: '' },
  { name: 'the window\'s end exclusive', row: '[A6 incident]', file: DEV, from: '(i.to === null || t <= i.to)', to: '(i.to === null || t < i.to)' },
  { name: 'a renewal logged inside counts too', row: '[A6 incident]', file: DEV, from: '  return inWindow(cert.ceremonyAt)\n', to: '  return inWindow(cert.ceremonyAt) || inWindow((watt as Watt).loggedAt)\n' },
  { name: 'only the log time counts', row: '[A6 incident]', file: DEV, from: '  return inWindow(cert.ceremonyAt)\n', to: '  return inWindow((watt as Watt).loggedAt)\n' },
  { name: 'records taken unverified', row: '[A6 incident]', file: PORT,
    from: '      if (inc.ok && leverCovers(dv.value.cert, dv.value.watt, inc.value as Incident))',
    to: "      const parts = rec.text.split('.'); const raw = { id: parts[1], from: Number(parts[2]), to: parts[3] === '' ? null : Number(parts[3]), issuedAt: 0, kid: '' }\n      if (parts[0] === 'inc' && leverCovers(dv.value.cert, dv.value.watt, inc.ok ? inc.value as Incident : raw))" },
  // A7
  { name: 'own status applied to every anchor', row: '[A7 own]', file: PORT, from: '    if (mine && mine.anchor === anchor && mine.revoked', to: '    if (mine && mine.revoked' },
  // tofu
  { name: 'firstSeen is every resolve', row: '[tofu]', file: PORT, from: '    const firstSeen = prevPub?.firstSeen ?? now\n', to: '    const firstSeen = now\n' },
  { name: 'a new anchor for a pub is not a change', row: '[tofu]', file: PORT,
    from: '    const changed = (prevPub !== undefined && prevPub.anchor !== anchor) || ', to: '    const changed = ' },
  // the reserved post-quantum field: room for a second signature later, ignored today
  { name: 'pq required (proofs without it refused)', row: '[PQ 1.3.1]',
    from: "    if (!exact(p, ['chain', 'device'], ['pq'])) return null\n", to: "    if (!exact(p, ['chain', 'device', 'pq'])) return null\n" },
  { name: 'a pq key holding undefined reads as absent', row: '[PQ absent]', from: "    if (Object.hasOwn(p, 'pq')) {\n", to: '    if (p.pq !== undefined) {\n' },
  { name: 'parseProof hands back a copy', row: '[PQ absent]',
    from: '    return p as unknown as IdentityProof\n', to: '    return { device: p.device, chain: p.chain, pq: p.pq } as unknown as IdentityProof\n' },
  { name: 'pq never judged', row: '[PQ malformed]', from: "    if (Object.hasOwn(p, 'pq')) {\n", to: '    if (false) {\n' },
  { name: 'an empty pq list accepted', row: '[PQ malformed]', from: ' || a.length === 0 || a.length > max) return false', to: ' || a.length > max) return false' },
  { name: 'a pq list with another prototype', row: '[PQ malformed]', from: ' || Object.getPrototypeOf(a) !== Array.prototype', to: '' },
  { name: 'a pq list with a symbol key', row: '[PQ malformed]', from: '  if (Object.getOwnPropertySymbols(a).length) return false\n', to: '' },
  { name: 'a pq list with an extra property', row: '[PQ malformed]', from: '  if (keys.length !== a.length) return false\n', to: '' },
  { name: 'a pq element behind a getter', row: '[PQ malformed]',
    from: "    if (!d || !('value' in d) || keys[i] !== String(i)) return false\n", to: '    if (!d || keys[i] !== String(i)) return false\n' },
  { name: 'a seal may carry other keys', row: '[PQ malformed]', from: '        if (!exact(e, PQ_SEAL_KEYS) || ', to: '        if (!isPlain(e) || ' },
  { name: 'any algorithm name', row: '[PQ malformed]', from: '        if (!PQ_ALG_RE.test(alg) || !PQ_KID_RE.test(kid)', to: '        if (!PQ_KID_RE.test(kid)' },
  { name: 'any seal kid', row: '[PQ malformed]', from: ' || !PQ_KID_RE.test(kid) || !PQ_TEXT_RE.test(text)', to: ' || !PQ_TEXT_RE.test(text)' },
  { name: 'a seal text without a kind label', row: '[PQ malformed]', from: ' || !PQ_TEXT_RE.test(text) || !PQ_SIG_RE.test(sig)) return null', to: ' || !PQ_SIG_RE.test(sig)) return null' },
  { name: 'any signature encoding', row: '[PQ malformed]', from: ' || !PQ_SIG_RE.test(sig)) return null', to: ') return null' },
  { name: 'no limit on the number of seals', row: '[PQ size]', from: ' || a.length === 0 || a.length > max) return false', to: ' || a.length === 0) return false' },
  { name: 'no seal text bound', row: '[PQ size]', from: '        if (text.length > PQ_TEXT_MAX || ', to: '        if (' },
  { name: 'no seal signature bound', row: '[PQ size]', from: ' || sig.length > PQ_SIG_MAX) return null', to: ') return null' },
  { name: 'seals left out of the cap', row: '[PQ size]',
    from: '!PQ_SEAL_KEYS.every((k) => s(e[k]))', to: "!PQ_SEAL_KEYS.every((k) => typeof e[k] === 'string')",
    and: [["    if (over || new TextEncoder().encode(JSON.stringify(p)).length > PROOF_MAX_BYTES) return 'cap'\n",
      "    if (over || new TextEncoder().encode(JSON.stringify({ device: p.device, chain: p.chain })).length > PROOF_MAX_BYTES) return 'cap'\n"]] },
  { name: 'duplicate seals accepted', row: '[PQ duplicate]', from: '        if (slots.has(slot)) return null\n', to: '' },
  { name: 'a seal slot without its algorithm', row: '[PQ duplicate]', from: 'const slot = `${alg} ${kid} ', to: 'const slot = `${kid} ' },
  { name: 'a seal slot without its key', row: '[PQ duplicate]', from: 'const slot = `${alg} ${kid} ', to: 'const slot = `${alg} ' },
  { name: 'a seal slot without its kind', row: '[PQ duplicate]', from: " ${kid} ${text.slice(0, text.indexOf('.'))}`", to: ' ${kid}`' },
  { name: 'a malformed pin set ignored', row: '[PQ pins]',
    from: "  if (pqPins === null) throw new Error('createProofResolver: directoryPqKeys is not {\"<kid>\": {alg, pub}}')\n", to: '',
    and: [["  const pqCheck = { pins: pqPins,", "  const pqCheck = { pins: pqPins ?? {},"]] },
  { name: 'a pin set of any object', row: '[PQ pins]',
    from: '    if (!isPlain(v) || Object.getOwnPropertySymbols(v).length) return null\n', to: "    if (!v || typeof v !== 'object') return null\n" },
  { name: 'any pin kid', row: '[PQ pins]', from: "      if (!d || !('value' in d) || !PQ_KID_RE.test(kid)) return null\n", to: "      if (!d || !('value' in d)) return null\n" },
  { name: 'a pin behind a getter', row: '[PQ pins]',
    from: "      if (!d || !('value' in d) || !PQ_KID_RE.test(kid)) return null\n      const p = d.value\n",
    to: '      if (!PQ_KID_RE.test(kid)) return null\n      const p = (v as Record<string, unknown>)[kid] as Record<string, unknown>\n' },
  { name: 'a pin may carry other keys', row: '[PQ pins]', from: "      if (!exact(p, ['alg', 'pub']) ||", to: '      if (!isPlain(p) ||' },
  { name: 'any pin algorithm name', row: '[PQ pins]', from: " || typeof p.alg !== 'string' || !PQ_ALG_RE.test(p.alg) ||", to: " || typeof p.alg !== 'string' ||" },
  { name: 'no pin size bound', row: '[PQ pins]', from: ' || p.pub.length > PQ_PUB_MAX || ', to: ' || ' },
  // PQ seals: the hybrid's second half (pqseal.ts, and the resolver's step 1b)
  { name: 'seals never required', row: '[PQ seals]',
    from: "    if (!(await checkPqSeals(pqCheck, proof.pq, proof.chain.map((l) => l.rip), proof.device.watt))) return miss('pq')\n", to: '' },
  { name: 'pins never reach the seal check', row: '[PQ seals]', from: '  const pqCheck = { pins: pqPins,', to: '  const pqCheck = { pins: {},' },
  { name: 'seals checked after the longest chain is taken', row: '[PQ seals]',
    from: "    // 1b. the post-quantum seals, required under a pin this code verifies\n    if (!(await checkPqSeals(pqCheck, proof.pq, proof.chain.map((l) => l.rip), proof.device.watt))) return miss('pq')\n",
    to: '    // 1b. (moved below step 2)\n',
    and: [['    // 3. the device, against that chain, for exactly this pub\n', "    if (!(await checkPqSeals(pqCheck, proof.pq, proof.chain.map((l) => l.rip), proof.device.watt))) return miss('pq')\n    // 3. the device, against that chain, for exactly this pub\n"]] },
  { name: 'an unknown-algorithm pin requires seals', row: '[PQ pins]', file: PQS,
    from: '  return Object.entries(pins).filter(([, p]) => Object.hasOwn(PQ_KNOWN_ALGS, p.alg))\n', to: '  return Object.entries(pins)\n' },
  { name: 'the chain seal alone suffices', row: '[PQ seals]', file: PQS,
    from: '    if (!cs || !ws) continue\n', to: '    if (!cs) continue\n',
    and: [[' && await sigOk(c, pin.alg, pin.pub, ws.text, ws.sig)) return true', ') return true']] },
  { name: 'the device seal alone suffices', row: '[PQ seals]', file: PQS,
    from: '    if (!cs || !ws) continue\n', to: '    if (!ws) continue\n',
    and: [['    if (await sigOk(c, pin.alg, pin.pub, cs.text, cs.sig) && await sigOk', '    if (await sigOk']] },
  { name: 'a chain seal over any chain', row: '[PQ seals]', file: PQS, from: 'mine.find((s) => s.text === chainText)', to: "mine.find((s) => s.text.startsWith('pqc.v1.'))" },
  { name: 'a device seal over any watt.', row: '[PQ seals]', file: PQS, from: 'mine.find((s) => s.text === wattText)', to: "mine.find((s) => s.text.startsWith('pqw.v1.'))" },
  { name: 'a seal under any kid label', row: '[PQ seals]', file: PQS, from: 'seals.filter((s) => s.kid === kid && s.alg === pin.alg)', to: 'seals.filter((s) => s.alg === pin.alg)' },
  { name: 'a seal under any algorithm label', row: '[PQ seals]', file: PQS, from: 'seals.filter((s) => s.kid === kid && s.alg === pin.alg)', to: 'seals.filter((s) => s.kid === kid)' },
  { name: 'the chain hash over the texts, not each text\'s hash', row: '[PQ seals]', file: PQS,
    from: "  for (let i = 0; i < rips.length; i++) parts.set(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(rips[i]))), 32 * i)\n  return `pqc.v1.${rips.length}.${b64uEnc(new Uint8Array(await crypto.subtle.digest('SHA-256', parts)))}.${kid}`",
    to: "  return `pqc.v1.${rips.length}.${b64uEnc(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(rips.join('\\n')))))}.${kid}`" },
  { name: 'no signature or key length check', row: '[PQ verifier]', file: PQS,
    from: ' || pub.length !== len.pub || sig.length !== len.sig) return false', to: ') return false' },
  { name: 'native WebCrypto passed over for the injected verifier', row: '[PQ verifier]', file: PQS,
    from: '  const v = (c.native ?? nativeVerifies)(alg) ? nativeVerify : c.verify\n', to: '  const v = c.verify ?? nativeVerify\n' },
  { name: 'no verifier passes the seal', row: '[PQ verifier]', file: PQS, from: '  if (!v) return false\n', to: '  if (!v) return true\n' },
  { name: 'a truthy verifier answer passes', row: '[PQ verifier]', file: PQS,
    from: '(await v(alg, pub, te.encode(text), sig, te.encode(PQ_SEAL_CONTEXT))) === true', to: '!!(await v(alg, pub, te.encode(text), sig, te.encode(PQ_SEAL_CONTEXT)))' },
  { name: 'the injected verifier never reaches the check', row: '[PQ verifier]', from: '  const pqCheck = { pins: pqPins, ...(o.pqVerify ? { verify: o.pqVerify } : {}) }\n', to: '  const pqCheck = { pins: pqPins }\n' },
  { name: 'native trusted on the import check alone', row: '[PQ verifier]', file: PQS,
    from: " === true &&\n      S.supports('verify', { name: alg, context: te.encode(PQ_SEAL_CONTEXT) }) === true", to: ' === true' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-identityport-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: `kernel/src/${m.file ?? PORT}`, from: m.from, to: m.to }, ...((m as any).and ?? []).map(([f, t]: [string, string]) => ({ file: `kernel/src/${m.file ?? PORT}`, from: f, to: t, elsewhere: [PORT, ID, ROS, DEV, PQS].filter((x) => x !== (m.file ?? PORT)).map((x) => `kernel/src/${x}`) }))] })))

const t0 = performance.now()
// @ts-ignore: .mjs helpers
const { guardedKills } = await import('./lib/mutant-guard.mjs')
// @ts-ignore: .mjs helpers
const { mutantTrees, runNode, treeJobs } = await import('./lib/mutant-trees.mjs')
const only = process.env.MUTANT
const list = only ? MUTANTS.filter((m) => m.name.includes(only)) : MUTANTS
const jobs = treeJobs()
const trees = mutantTrees(Math.min(jobs, list.length), 'identityport-mut-', (d: string) => cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true }))
const K = (f: string) => `kernel/src/${f}`

type Run = { status: number | null, tail: string, failLines: string[] }
async function run(d: string): Promise<Run> {
  const r = await runNode([join(root, 'scripts/test-identityport.ts')], { env: { ...process.env, BENTO_KERNEL_SRC: join(d, 'kernel/src') }, timeout: 180_000 })
  const tail = (r.out.match(/\d+\/\d+ checks passed/g) ?? []).pop() ?? `(no count; exit ${r.status}) ${r.err.split('\n').find((l: string) => /Error/.test(l)) ?? ''}`
  return { status: r.status, tail, failLines: r.out.split('\n').filter((l: string) => /^ {2}FAIL/.test(l)) }
}

try {
  console.log('positive control: the unmutated copy passes the rig')
  {
    const r = await trees.withFiles(new Map(), run)
    ok(r.status === 0 && r.failLines.length === 0 && /^(\d+)\/\1 checks passed$/.test(r.tail), `test-identityport.ts: ${r.tail}`)
  }

  console.log(`\n${list.length} mutants, each one loosened rule: every one must turn its own row red (${jobs} at a time)`)
  // every mutant's files first, from the unmutated text (each edit must apply exactly once)
  const ready: Array<{ m: typeof list[number], files: Map<string, string>, applied: boolean }> = []
  for (const m of list) {
    const main = K(m.file ?? PORT)
    const src = trees.pristine(main)
    const n = src.split(m.from).length - 1
    ok(n === 1, `applies exactly once: ${m.name} (found ${n})`)
    if (n !== 1) continue
    const files = new Map<string, string>()
    let out = src.replace(m.from, () => m.to)
    let applied = true
    for (const [f, t] of m.and ?? []) {
      // an extra edit may land in another file of the copy (named by where it is found)
      const k = out.split(f).length - 1
      if (k === 1) { out = out.replace(f, () => t); continue }
      let placed = false
      for (const other of [PORT, ID, ROS, DEV, PQS].filter((x) => x !== (m.file ?? PORT))) {
        const os = files.get(K(other)) ?? trees.pristine(K(other))
        if (os.split(f).length - 1 === 1) { files.set(K(other), os.replace(f, () => t)); placed = true; break }
      }
      ok(placed, `  extra edit applies exactly once: ${m.name}`)
      applied &&= placed
    }
    files.set(main, out)
    ready.push({ m, files, applied })
  }
  // the mutated text is really in the copy the rig reads, on every run
  const readBack = new Map<string, boolean>()
  const look = (d: string, m: typeof list[number]) => {
    const now = readFileSync(join(d, K(m.file ?? PORT)), 'utf8')
    const seen = now.includes(m.to) && (m.to === '' ? !now.includes(m.from) : true)
    readBack.set(m.name, (readBack.get(m.name) ?? true) && seen)
  }
  for (const { m, files, applied } of ready) if (!applied) await trees.withFiles(files, async (d: string) => look(d, m))
  const runs = ready.filter((x) => x.applied)
  const last = new Map<string, Run>()
  // the rig waits on message timers, so a kill side by side is decided by
  // lib/mutant-guard.mjs: red on its row twice, or alone
  const verdicts = await guardedKills(runs, ({ m, files }: (typeof runs)[number]) => trees.withFiles(files, async (d: string) => {
    look(d, m)
    const r = await run(d)
    last.set(m.name, r)
    return { killed: r.status !== 0 && r.failLines.some((l) => l.includes(m.row)), note: r.tail }
  }), { jobs })
  const verdictOf = new Map(runs.map(({ m }, i) => [m.name, verdicts[i]]))
  for (const { m, applied } of ready) {
    ok(readBack.get(m.name) === true, `  mutated text is in the copy: ${m.name}`)
    if (!applied) continue
    const r = last.get(m.name)!, v = verdictOf.get(m.name)
    const onRow = r.failLines.filter((l) => l.includes(m.row))
    ok(v.killed, `killed on ${m.row}: ${m.name} — ${v.killed ? `${v.how}; last run ${onRow.length} FAIL on its row, ${r.failLines.length} in all (${r.tail})${onRow[0] ? ` (${onRow[0].trim().slice(6, 100)})` : ''}` : `GREEN or red elsewhere, ${v.how} (${r.tail})`}`)
  }
  const left = trees.leftovers()
  ok(left.length === 0, `every copy holds the unmutated sources again after the runs${left.length ? `: ${left.join(', ')}` : ''}`)
} finally {
  trees.cleanup()
}

console.log(`\n${checks - failures}/${checks} checks passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`)
process.exit(failures ? 1 : 0)
