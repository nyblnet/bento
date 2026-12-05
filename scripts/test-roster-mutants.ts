#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for the roster chain verifier (kernel/src/roster.ts).
//
//   node scripts/test-roster-mutants.ts
//
// Each mutant below removes or loosens ONE rule in a COPY of kernel/src, and
// scripts/test-roster.ts must then fail. The unmutated copy must pass first
// (positive control), and every mutant must apply to exactly one place in the
// source, so a refactor that moves the code makes this rig fail rather than
// pass vacuously.
//
// The runs use one copy of the sources per worker (BENTO_MUTANT_JOBS, at most
// 4, default 4), reused for every mutant: the mutant's files are written in and
// put back after its run (scripts/lib/mutant-trees.mjs).

import { cpSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

type Mutant = { name: string; from: string; to: string; file?: string; and?: Array<[string, string]> }
const del = (name: string, from: string, file?: string): Mutant => ({ name, from, to: '', file })
const MUTANTS: Mutant[] = [
  // the chain
  del('the prevHash link is not checked (chain break)', "    if (head.prev !== prev.hash) return no('chain')\n"),
  del('seq is not checked', "    if (head.seq !== prev.head.seq + 1) return no('seq')\n"),
  del('the address may change along the chain', "    if (head.address !== prev.head.address) return no('address')\n"),
  del('a change may be requested before the previous one ripened', "    if (rip.requestedAt < prev.rip.ripenedAt) return no('order')\n"),
  del('a chain need not start at setup', "        if (head.seq !== 0) return no('anchor')\n"),
  del('the pin is not compared', "        if (hash !== opts.pinned) return no('pin')\n"),
  { name: "the pinned head's countersign is not re-verified", from: '    const r = await verifyRip(l.rip, l.ripSig, { rosText: l.ros, directoryKeys: opts.directoryKeys, now: opts.now })\n',
    to: '    const r = i === 0 && opts.pinned !== undefined ? parseRip(l.rip) : await verifyRip(l.rip, l.ripSig, { rosText: l.ros, directoryKeys: opts.directoryKeys, now: opts.now })\n' },
  // the wait (G2: directory time, ripened only)
  { name: "the wait is measured from the REQUESTER's created", from: '    const waited = rip.ripenedAt - rip.requestedAt\n', to: '    const waited = rip.ripenedAt - head.created\n' },
  del('an unripened member change is accepted', "    if (!selfRemoval && !waived && waited < ROSTER_WAIT_MS) return no('unripe')\n"),
  { name: 'exactly 72 h is not enough (off by one)', from: "    if (!selfRemoval && !waived && waited < ROSTER_WAIT_MS) return no('unripe')\n", to: "    if (!selfRemoval && !waived && waited <= ROSTER_WAIT_MS) return no('unripe')\n" },
  // KG3: a consent key as the requester, and the co-sign (security's ruling on #917, item 4)
  del("a ck's cns. is not verified", "    if (!c.ok) return no(`consent-${c.reason}`)\n"),
  { name: "a ck's cns. is checked with no time (as evidence is)", from: '    const pr = await memberProof(signer, l, l.ros, head.dirNonce, rip.requestedAt, opts)\n', to: '    const pr = await memberProof(signer, l, l.ros, head.dirNonce, null, opts)\n' },
  { name: 'a ck may also carry an assertion', from: "    if (!str(p.cns) || !str(p.sig) || p.assertion !== undefined) return no('proof')\n", to: "    if (!str(p.cns) || !str(p.sig)) return no('proof')\n" },
  { name: 'a ck requester skips the wait whether ripe or not', from: "    const waived = coSigned || (signer.kind === 'ck' && ripe(signer.pub))\n", to: "    const waived = coSigned || signer.kind === 'ck'\n" },
  { name: 'ripeness is measured from the REQUESTER\'s created', from: ' return t !== undefined && rip.requestedAt - t >= ROSTER_WAIT_MS }\n', to: ' return t !== undefined && head.created - t >= ROSTER_WAIT_MS }\n' },
  { name: 'ripe at exactly 72 h is refused (off by one)', from: ' return t !== undefined && rip.requestedAt - t >= ROSTER_WAIT_MS }\n', to: ' return t !== undefined && rip.requestedAt - t > ROSTER_WAIT_MS }\n' },
  del('an unripe co-signer counts', "      if (!ripe(co.pub)) return no('cosign-unripe')\n"),
  del('a quarantined co-signer counts', "      if (co.quarantined) return no('cosign-quarantined')\n"),
  del('a passkey (or recovery key) may co-sign', "      if (co.kind !== 'ck') return no('cosign-kind')\n"),
  { name: 'the co-signer is looked up in the NEW head, not the previous one', from: '      const co = prev.head.members.find((m) => m.pub === c.signer)\n', to: '      const co = head.members.find((m) => m.pub === c.signer)\n' },
  del('the requester may co-sign its own request', "      if (c.signer === signer.pub) return no('cosign')\n"),
  del("the co-sign's cns. is not verified", "      if (!cp.ok) return no(cp.reason === 'grammar' ? 'grammar' : `cosign-${cp.reason}`)   // grammar: no consent rp from the caller\n".replace('consent rp', 'consentRp')),
  { name: 'a co-sign rides on a directory act (q l x u r)', from: "const hasProof = (l: RosterLink) => l.signer !== undefined || l.assertion !== undefined || l.sig !== undefined ||\n  l.cns !== undefined || l.cosign !== undefined",
    to: "const hasProof = (l: RosterLink) => l.signer !== undefined || l.assertion !== undefined || l.sig !== undefined ||\n  l.cns !== undefined" },
  // statements.ts verifyCoSign, read through the roster
  { name: 'verifyCoSign: any purpose', file: 'statements.ts', from: "  if (purposeF !== opts.purpose) return no('purpose')\n", to: '' },
  { name: 'verifyCoSign: the transcript is not checked (another text, audience or challenge)', file: 'statements.ts',
    from: "  const expected = await consentTranscript('dir', opts.challenge, opts.payloadText)\n  if (expected === null || transcript !== expected) return no('transcript')\n", to: '' },
  { name: 'verifyCoSign: an expired co-sign counts', file: 'statements.ts', from: "    if (exp <= opts.at) return no('expired')\n", to: '' },
  { name: 'verifyCoSign: no life limit', file: 'statements.ts', from: "    if (exp - opts.at > CONSENT_MAX_TTL_MS + SKEW_MS) return no('lifetime')\n", to: '' },
  { name: 'verifyCoSign: the rp is not compared', file: 'statements.ts', from: "  if (typeof opts.rp !== 'string' || rp !== opts.rp) return no('rp')\n", to: '' },
  { name: 'verifyCoSign: the signature is not verified', file: 'statements.ts', from: "  if (!(await verifyStatementSig(opts.consentPub, sig, text))) return no('signature')\n  return { ok: true, value: { rp, purpose, docId: null, transcript, exp } }\n",
    to: "  return { ok: true, value: { rp, purpose, docId: null, transcript, exp } }\n" },
  { name: 'verifyCoSign: a document-scoped co-sign counts', file: 'statements.ts', from: '  if (exp === null || docIdF !== \'\') return no(\'grammar\')\n', to: "  if (exp === null) return no('grammar')\n" },
  { name: 'verifyCoSign: reserved purposes are only grammar', file: 'statements.ts', from: "  if (RESERVED_PURPOSES.has(purposeF)) return no('reserved-purpose')\n  if (!Object.hasOwn(CONSENT_FAMILY, purposeF)) return no('grammar')\n  const exp = ms(expF)\n  if (exp === null || docIdF",
    to: "  if (!Object.hasOwn(CONSENT_FAMILY, purposeF)) return no('grammar')\n  const exp = ms(expF)\n  if (exp === null || docIdF" },
  // vrs.: a member stops a reset (C4/C5 on #944)
  { name: "C4: the account's age is judged at the stop, not at the reset's request", from: '  if (opts.resetRequestedAt - ro.createdAt < NEW_ACCOUNT_MS) return no(\'new-account\')\n',
    to: "  if (opts.now - ro.createdAt < NEW_ACCOUNT_MS) return no('new-account')\n" },
  del('a stop is allowed in the first 14 days', "  if (opts.resetRequestedAt - ro.createdAt < NEW_ACCOUNT_MS) return no('new-account')\n"),
  { name: 'new for 13 days', from: 'export const NEW_ACCOUNT_MS = 14 * 24 * 3_600_000\n', to: 'export const NEW_ACCOUNT_MS = 13 * 24 * 3_600_000\n' },
  { name: 'an unknown age (a pin) counts as old', from: "  if (ro.createdAt === null) return no('age-unknown')\n", to: '' },
  { name: 'a quarantined member may stop a reset', from: "  if (m.quarantined) return no('quarantined')\n  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, resetHash, dirNonce } }", to: "  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, resetHash, dirNonce } }" },
  { name: "the stop's proof is not verified", from: '  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, resetHash, dirNonce } }', to: '  return { ok: true, value: { address, resetHash, dirNonce } }' },
  del('the vrs. may name another reset', "  if (resetHash !== (await sha256b64u(opts.resetRos))) return no('reset-mismatch')\n"),
  { name: 'what it stops need not be a reset of this head', from: "  if (!rh.ok || rh.value.address !== ro.address || rh.value.seq !== ro.seq + 1 || rh.value.prev !== ro.headHash ||\n    !soleLivePk(rh.value.members)) return no('reset')\n", to: '' },
  { name: 'the vrs. challenge is not compared', from: "  if (dirNonce !== opts.challenge) return no('challenge')\n  if (address !== ro.address) return no('address')\n  if (resetHash", to: "  if (address !== ro.address) return no('address')\n  if (resetHash" },
  { name: 'the challenge is not spent', from: "  if (!opts.spend(opts.challenge)) return no('replay')\n  if (dirNonce !== opts.challenge) return no('challenge')\n  if (address !== ro.address) return no('address')\n  if (resetHash", to: "  if (dirNonce !== opts.challenge) return no('challenge')\n  if (address !== ro.address) return no('address')\n  if (resetHash" },
  del('a reset requested before the head ripened may be stopped', "  if (opts.resetRequestedAt < ro.ripenedAt) return no('order')\n"),
  { name: 'the vrs. may name another account', from: "  if (address !== ro.address) return no('address')\n  if (resetHash", to: "  if (resetHash" },
  { name: 'the wait is 71 hours', from: 'export const ROSTER_WAIT_MS = 72 * 3_600_000\n', to: 'export const ROSTER_WAIT_MS = 71 * 3_600_000\n' },
  { name: 'a reset need not wait', from: "      if (!soleLivePk(head.members)) return no('reset-members')\n      if (waited < ROSTER_WAIT_MS) return no('unripe')\n",
    to: "      if (!soleLivePk(head.members)) return no('reset-members')\n" },
  { name: 'any single removal is immediate (not only of oneself)', from: '    const selfRemoval = added.length === 0 && removed[0].pub === signer.pub && ', to: '    const selfRemoval = added.length === 0 && ' },
  { name: 'the last unquarantined member may leave at once', from: ' && head.members.some((m) => !m.quarantined)\n', to: '\n' },
  // the countersign
  del('the countersign may name another head', "  if (r.value.rosHash !== (await sha256b64u(opts.rosText))) return no('rip-mismatch')\n"),
  del('the countersign signature is not verified', "  if (!(await verifyStatementSig(opts.directoryKeys[r.value.kid], sig, text))) return no('rip-signature')\n"),
  del('a countersign from the future is accepted', "  if (r.value.ripenedAt > opts.now + SKEW_MS) return no('not-yet-valid')\n"),
  { name: 'ripenedAt may precede requestedAt', from: ' || ripenedAt < requestedAt) return no', to: ') return no' },
  { name: 'any authority word', from: ' || !AUTHORITIES.includes(auth)) return no', to: ') return no' },
  del('the cause field is not checked against the word', "  if (CAUSELESS.includes(auth) ? causeF !== '' : !isHash(causeF)) return no('rip-grammar')\n"),
  // setup and reset
  del('setup may be countersigned under any word', "        if (rip.auth !== 'm') return no('auth')\n"),
  del('setup may carry a member proof', "        if (hasProof(l) || carries(l)) return no('proof')\n"),
  del('setup may have any members', "        if (!soleLivePk(head.members)) return no('setup-members')\n"),
  { name: 'a reset may carry a member proof', from: "      if (hasProof(l) || carries(l)) return no('proof')\n      if (!soleLivePk(head.members)) return no('reset-members')\n",
    to: "      if (!soleLivePk(head.members)) return no('reset-members')\n" },
  del('a reset may install any members', "      if (!soleLivePk(head.members)) return no('reset-members')\n"),
  { name: 'a sole member may be any kind', from: "list.length === 1 && list[0].kind === 'pk' && !list[0].quarantined", to: "list.length === 1 && !list[0].quarantined" },
  // the signer and its proof
  { name: 'the signer is looked up in the NEW head', from: '    const signer = prev.head.members.find((m) => m.pub === l.signer)\n', to: '    const signer = head.members.find((m) => m.pub === l.signer)\n' },
  del('a quarantined member may sign', "    if (signer.quarantined) return no('quarantined')\n"),
  del('a member change may lack a signer', "    if (typeof l.signer !== 'string') return no('proof')\n"),
  del('the passkey assertion is not verified', "    if (!a.ok) return no(`assertion-${a.reason}`)\n"),
  { name: 'the member proof covers the countersign, not the head', from: '    const pr = await memberProof(signer, l, l.ros, head.dirNonce, rip.requestedAt, opts)\n', to: '    const pr = await memberProof(signer, l, l.rip, head.dirNonce, rip.requestedAt, opts)\n' },
  { name: 'a passkey may carry two proofs', from: "    if (p.assertion === undefined || p.sig !== undefined || p.cns !== undefined) return no('proof')\n", to: "    if (p.assertion === undefined) return no('proof')\n" },
  del('the recovery-key signature is not verified', "    if (!(await verifyStatementSig(signer.pub, p.sig, text))) return no('signature')\n"),
  { name: 'a recovery key may sign by assertion', from: "    if (!str(p.sig) || p.assertion !== undefined || p.cns !== undefined) return no('proof')\n", to: "    if (!str(p.sig)) return no('proof')\n" },
  { name: 'a consent key may sign by a bare signature over the text (no cns.)', from: "    if (!str(p.cns) || !str(p.sig) || p.assertion !== undefined) return no('proof')\n",
    to: "    if (!p.cns && str(p.sig) && await verifyStatementSig(signer.pub, p.sig, text)) return { ok: true }\n    if (!str(p.cns) || !str(p.sig) || p.assertion !== undefined) return no('proof')\n" },
  // security's mutants from the review of the first roster change (C1)
  { name: 'X5 the countersign kid is ignored: any pinned key verifies',
    from: "  if (!Object.hasOwn(opts.directoryKeys, r.value.kid)) return no('unknown-kid')\n  if (!(await verifyStatementSig(opts.directoryKeys[r.value.kid], sig, text))) return no('rip-signature')\n",
    to: "  let any = false\n  for (const k of Object.values(opts.directoryKeys)) if (await verifyStatementSig(k, sig, text)) any = true\n  if (!any) return no('rip-signature')\n" },
  { name: 'X7 a re-added member keeps its OLD since', from: '    const next = new Map<string, number>()\n', to: '    const next = new Map<string, number>(since)\n' },
  { name: 'X8 a change requested exactly when the previous one ripened is refused', from: 'if (rip.requestedAt < prev.rip.ripenedAt)', to: 'if (rip.requestedAt <= prev.rip.ripenedAt)' },
  { name: "X15 a reset's prevHash is not checked", from: "    if (head.prev !== prev.hash) return no('chain')\n", to: "    if (head.prev !== prev.hash && rip.auth !== 'r') return no('chain')\n" },
  { name: 'X16b sign counts tracked per signer along the chain',
    from: '    const a = await verifyAssertion(p.assertion, { publicKey: signer.pub,',
    to: '    const a = await verifyAssertion(p.assertion, { storedSignCount: (globalThis as any).__c.get(signer.pub), publicKey: signer.pub,',
    and: [["    if (!a.ok) return no(`assertion-${a.reason}`)\n", "    if (!a.ok) return no(`assertion-${a.reason}`)\n    ;(globalThis as any).__c.set(signer.pub, a.value.signCount)\n"],
      ['  let sinceExact = true\n', '  let sinceExact = true\n  ;(globalThis as any).__c = new Map()\n']] },
  // the directory's acts: q l x u (C2)
  { name: 'a directory word is read as a member change', from: "    if (rip.auth !== 'm') {\n", to: '    if (false) {\n' },
  { name: 'a directory act may carry a member proof', from: "      if (hasProof(l)) return no('proof')\n      const d = diffOf", to: '      const d = diffOf' },
  del('a directory act may change a kind', "      if (d.kindChanged) return no('members')\n"),
  del('a quarantine may carry a citation', "        if (l.cited !== undefined) return no('proof')\n"),
  del('a quarantine need not cite the voided request', "        if (rip.cause !== (await sha256b64u(v.ros))) return no('cause')\n"),
  del('the voided request may name any previous head', "        if (vh.value.prev !== prev.hash) return no('voided-prev')   // asked against this link's previous head\n"),
  { name: 'the voided signer is looked up in the NEW head', from: 'const asker = prev.head.members.find((m) => m.pub === v.signer)', to: 'const asker = head.members.find((m) => m.pub === v.signer)' },
  del('a quarantined member may have asked', "        if (asker.quarantined) return no('voided-quarantined')\n"),
  del("the voided request's proof is not verified", "        if (!pr.ok) return no(`voided-${pr.reason}`)\n"),
  del('a quarantine may mark any member', "        if (!onlyMarked(d, asker.pub)) return no('target')\n"),
  del('a quarantine may leave no unquarantined member', "        if (!head.members.some((m) => !m.quarantined)) return no('last-live')\n"),
  { name: 'a quarantine may add or remove besides the mark', from: '  d.added.length === 0 && d.removed.length === 0 && d.cleared.length === 0 && d.marked.length === 1', to: '  d.marked.length === 1' },
  del('a revert may carry a voided request', "        if (l.voided !== undefined) return no('proof')\n"),
  del('a revert need not cite the change it reverts', "        if (rip.cause !== (await sha256b64u(c.ros))) return no('cause')\n"),
  { name: "the cited change's countersign is not verified", from: '        const cr = await verifyRip(c.rip, c.ripSig, { rosText: c.ros, directoryKeys: opts.directoryKeys, now: opts.now })\n', to: '        const cr = parseRip(c.rip)\n' },
  del('the cited change may be on another account', "        if (ch.value.address !== head.address) return no('cited-address')\n"),
  del('the cited change need not chain to its previous head', "        if (ch.value.prev !== (await sha256b64u(c.prevRos))) return no('cited-chain')\n"),
  del('the cited change may be any change', "        if (cd.added.length !== 1 || cd.removed.length + cd.marked.length + cd.cleared.length !== 0) return no('cited-change')\n"),
  del('a revert may mark any member', "        if (!onlyMarked(d, cd.added[0].pub)) return no('target')\n"),
  del('a removal or undo may carry a voided request or citation', "        if (carries(l)) return no('proof')\n"),
  del('a removal or undo may follow any link', "        if (prev.rip.auth !== 'q' && prev.rip.auth !== 'l') return no('auth')\n"),
  del('a removal or undo need not cite the previous head', "        if (rip.cause !== prev.hash) return no('cause')\n"),
  del('a removal need not be queued with the quarantine', "          if (rip.requestedAt !== prev.rip.ripenedAt) return no('order')   // queued in the same step\n"),
  { name: 'a removal may take an unquarantined member', from: ' || !d.removed[0].quarantined) return no', to: ') return no' },
  { name: 'a removal may also add', from: "          if (d.added.length + d.marked.length + d.cleared.length !== 0 || d.removed.length !== 1", to: "          if (d.marked.length + d.cleared.length !== 0 || d.removed.length !== 1" },
  del('a removal need not wait', "          if (waited < ROSTER_WAIT_MS) return no('unripe')\n"),
  { name: 'an undo may also add or remove', from: "          if (d.added.length + d.removed.length + d.marked.length !== 0 || d.cleared.length !== 1) return no('target')\n", to: "          if (d.cleared.length !== 1) return no('target')\n" },
  { name: "a directory act restarts the members' ages", from: '      for (const m of head.members) kept.set(m.pub, since.get(m.pub)!)\n', to: '      for (const m of head.members) kept.set(m.pub, rip.ripenedAt)\n' },
  del('a member change may carry a voided request', "    // a member's change\n    if (carries(l)) return no('proof')\n"),
  // security's mutants from the review of the authority word (#925 C1′), each red on its own row
  { name: 'Y2 a cited change under an UNPINNED kid is tolerated', from: "        if (!cr.ok) return no(`cited-${cr.reason}`)\n", to: "        if (!cr.ok && cr.reason !== 'unknown-kid') return no(`cited-${cr.reason}`)\n" },
  { name: 'Y16 a cited change from the future', from: '        const cr = await verifyRip(c.rip, c.ripSig, { rosText: c.ros, directoryKeys: opts.directoryKeys, now: opts.now })\n',
    to: '        const cr = await verifyRip(c.rip, c.ripSig, { rosText: c.ros, directoryKeys: opts.directoryKeys, now: Number.MAX_SAFE_INTEGER })\n' },
  { name: 'Y19 a removal may also clear a mark', from: 'if (d.added.length + d.marked.length + d.cleared.length !== 0 || d.removed.length !== 1', to: 'if (d.added.length + d.marked.length !== 0 || d.removed.length !== 1' },
  { name: 'Y20 an undo may also set a mark', from: 'if (d.added.length + d.removed.length + d.marked.length !== 0 || d.cleared.length !== 1)', to: 'if (d.added.length + d.removed.length !== 0 || d.cleared.length !== 1)' },
  { name: 'Y21 a removal may also set a mark', from: 'if (d.added.length + d.marked.length + d.cleared.length !== 0 || d.removed.length !== 1', to: 'if (d.added.length + d.cleared.length !== 0 || d.removed.length !== 1' },
  { name: 'Y22 the cited change may also mark or clear', from: "cd.removed.length + cd.marked.length + cd.cleared.length !== 0) return no('cited-change')", to: "cd.removed.length !== 0) return no('cited-change')" },
  { name: 'Y24 an undo may carry a member proof', from: "      if (hasProof(l)) return no('proof')\n      const d = diffOf", to: "      if (hasProof(l) && rip.auth !== 'u') return no('proof')\n      const d = diffOf" },
  { name: 'Y32 the cited address is read from the cited PREVIOUS head', from: "if (ch.value.address !== head.address) return no('cited-address')", to: "if (cp.value.address !== head.address) return no('cited-address')" },
  // the nits: evidence that does not say what the word claims
  del('the cited change may be a directory act', "        if (cr.value.auth !== 'm') return no('cited-auth')   // a member's change, never a directory act\n"),
  del('the cited change may also change a kind', "        if (cd.kindChanged) return no('cited-change')\n"),
  del('the voided request may name another address', "        if (vh.value.address !== head.address) return no('voided-address')\n"),
  del('the voided request may name any seq', "        if (vh.value.seq !== null && vh.value.seq !== prev.head.seq + 1) return no('voided-seq')\n"),
  // C4: x and u name exactly the member the previous q or l marked
  del('C4 a removal may take any quarantined member (target from the diff ignored)', "          if (d.removed[0].pub !== marked) return no('target')\n"),
  del('C4 an undo may clear any mark (target from the diff ignored)', "          if (d.cleared[0].pub !== marked) return no('target')\n"),
  { name: "C4 from a pin, the target is the head's first quarantined member (the evidence ignored)", from: '        target = await pinnedTarget(l, rip, head, opts)\n',
    to: '        target = head.members.find((m) => m.quarantined)?.pub ?? null\n' },
  { name: 'C4 a pin without its evidence falls back to any quarantined member', from: '        target = await pinnedTarget(l, rip, head, opts)\n',
    to: '        target = (await pinnedTarget(l, rip, head, opts)) ?? head.members.find((m) => m.quarantined)?.pub ?? null\n' },
  del("C4 a pinned q link's evidence is read without the cause check", "    if (rip.cause !== (await sha256b64u(v.ros))) return null\n"),
  { name: "C4′ a pinned q link's signer is read without its proof", from: '    if (!asker || !(await memberProof(asker, v, v.ros, vh.value.dirNonce, null, opts)).ok) return null\n', to: '    if (!asker) return null\n' },
  del("C4′ a pinned l link's prevRos is read without the chain check", "    if (ch.value.prev !== (await sha256b64u(c.prevRos))) return null\n"),
  del("C4 a pinned l link's evidence is read without the cause check", "    if (rip.cause !== (await sha256b64u(c.ros))) return null\n"),
  { name: 'C4 a q link records no target (in-run)', from: '        target = asker.pub\n', to: "        target = prev.head.members.find((m) => m.quarantined)?.pub ?? asker.pub\n" },
  { name: 'C4 an l link records no target (in-run)', from: '        target = cd.added[0].pub\n', to: "        target = prev.head.members.find((m) => m.quarantined)?.pub ?? cd.added[0].pub\n" },
  // one change per link
  del('a member may change kind', "      if (was && was.kind !== m.kind) return no('members')\n"),
  del('quarantine marks may change', "      if (was ? was.quarantined !== m.quarantined : m.quarantined) return no('quarantine')\n"),
  { name: 'a member link may LIFT a quarantine', from: '      if (was ? was.quarantined !== m.quarantined : m.quarantined)', to: '      if (was ? (!was.quarantined && m.quarantined) : m.quarantined)' },
  del('a link may change nothing', "    if (added.length + removed.length === 0) return no('no-change')\n"),
  del('a link may make several changes', "    if (added.length > 1 || removed.length > 1) return no('multi-change')\n"),
  del('any key may be swapped in one link', "    if (added.length === 1 && removed.length === 1 && !(added[0].kind === 'rk' && removed[0].kind === 'rk')) return no('multi-change')\n"),
  // the ros. grammar
  del('members need not be sorted', "    if (i > 0 && cmp(tokens[i - 1], tokens[i]) >= 0) return no('members')   // strictly ascending\n"),
  del('a key may appear twice', "    if (pubs.has(t[1])) return no('members')\n"),
  del('several recovery keys', "  if (rk > 1) return no('members')\n"),
  { name: '17 members', from: 'export const MAX_MEMBERS = 16\n', to: 'export const MAX_MEMBERS = 17\n' },
  del('member keys are not checked', "  for (const m of members) if (!(await isSigningKey(m.pub))) return no('key')\n"),
  del('any kind word', "    if (!KINDS.includes(t[0])) return no('members')\n"),
  { name: 'any third field is a quarantine mark', from: "!(t.length === 3 && t[2] === 'q')", to: '!(t.length === 3)' },
  del('the directory nonce is not checked', "  if (!isNonce(dirNonce)) return no('grammar')\n"),
  del('seq 0 may carry a prevHash', "  if ((seq === 0) !== (prevF === '')) return no('prev')\n"),
  { name: 'the address need not be normal', from: '  if (address === null || !isNormalAddress(address)) return no(\'address\')\n', to: "  if (address === null) return no('address')\n" },
  // the outcome
  { name: "a continuing member's age restarts at every link", from: '    for (const m of head.members) next.set(m.pub, since.get(m.pub) ?? rip.ripenedAt)\n', to: '    for (const m of head.members) next.set(m.pub, rip.ripenedAt)\n' },
  { name: 'a reset keeps the old ages', from: '      lastResetAt = rip.ripenedAt\n      since = new Map(head.members.map((m) => [m.pub, rip.ripenedAt]))\n', to: '      lastResetAt = rip.ripenedAt\n' },
  del('a reset is not reported', '      lastResetAt = rip.ripenedAt\n'),
  del('a pin past setup still claims exact ages', '        else sinceExact = false\n'),
  // security-ruling-949 C2: a change ripened later than it was asked is judged at requestedAt
  { name: 'R1 a consent key\'s ripeness is measured at ripenedAt', from: '    const ripe = (pub: string) => { const t = since.get(pub); return t !== undefined && rip.requestedAt - t >= ROSTER_WAIT_MS }\n',
    to: '    const ripe = (pub: string) => { const t = since.get(pub); return t !== undefined && rip.ripenedAt - t >= ROSTER_WAIT_MS }\n' },
  { name: 'R3 the co-sign is timed against ripenedAt', from: '      const cp = await memberProof(co, { cns: c.cns, sig: c.sig }, l.ros, head.dirNonce, rip.requestedAt, opts)\n',
    to: '      const cp = await memberProof(co, { cns: c.cns, sig: c.sig }, l.ros, head.dirNonce, rip.ripenedAt, opts)\n' },
  { name: 'the requesting consent key\'s cns. is timed against ripenedAt', from: '    const pr = await memberProof(signer, l, l.ros, head.dirNonce, rip.requestedAt, opts)\n',
    to: '    const pr = await memberProof(signer, l, l.ros, head.dirNonce, rip.ripenedAt, opts)\n' },
  // wout.
  { name: 'wout. may name an address not in normal form (security-ruling-953 D8)', from: "  const [, addressF, atF, dirNonce] = p\n  const address = freeText(addressF)\n  if (address === null || !isNormalAddress(address)) return no('grammar')\n",
    to: "  const [, addressF, atF, dirNonce] = p\n  const address = freeText(addressF)\n  if (address === null) return no('grammar')\n" },
  del('wout. at need not be the challenge time', "  if (at !== opts.challengeAt) return no('at')\n"),
  { name: 'wout. challenge is not compared', from: "  if (dirNonce !== opts.challenge) return no('challenge')\n  if (at !== opts.challengeAt)", to: "  if (at !== opts.challengeAt)" },
  { name: 'wout. does not spend the challenge', from: "  if (!opts.spend(opts.challenge)) return no('replay')\n  if (dirNonce !== opts.challenge) return no('challenge')\n  if (at !==", to: "  if (dirNonce !== opts.challenge) return no('challenge')\n  if (at !==" },
  { name: 'wout. may name another account', from: "  if (at !== opts.challengeAt) return no('at')\n  if (address !== ro.address) return no('address')\n", to: "  if (at !== opts.challengeAt) return no('at')\n" },
  { name: 'a quarantined member signs every browser out', from: "  if (m.quarantined) return no('quarantined')\n  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, at, dirNonce } }",
    to: "  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, at, dirNonce } }" },
  { name: 'wout. proof is not verified', from: "  if (!pr.ok) return pr\n  return { ok: true, value: { address, at, dirNonce } }", to: "  return { ok: true, value: { address, at, dirNonce } }" },
  // security-ruling-962: C3 (the co-sign over wout./adel. is timed) and its nits
  { name: 'wout. co-sign is not timed (m1)', from: "  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, at, dirNonce } }", to: "  const pr = await memberProof(m, proof, text, dirNonce, null, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, at, dirNonce } }" },
  { name: 'adel. co-sign is not timed (m2)', from: "  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, headHash, dirNonce } }", to: "  const pr = await memberProof(m, proof, text, dirNonce, null, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, headHash, dirNonce } }" },
  { name: 'adel. spends before its grammar is checked (m3)', from: "  const d = parseAdel(text)\n  if (!d) return no('grammar')\n", to: "  if (opts && typeof opts.spend === 'function') opts.spend(opts.challenge)\n  const d = parseAdel(text)\n  if (!d) return no('grammar')\n" },
  { name: 'wout. at may be earlier than the challenge (m7)', from: "  if (at !== opts.challengeAt) return no('at')\n", to: "  if (at > opts.challengeAt) return no('at')\n" },
  // adel.
  del('adel. may name a head that is not the current one', "  if (headHash !== ro.headHash) return no('roster-head')\n"),
  { name: 'adel. challenge is not compared', from: "  if (dirNonce !== opts.challenge) return no('challenge')\n  if (address !== ro.address) return no('address')\n  if (headHash", to: "  if (address !== ro.address) return no('address')\n  if (headHash" },
  { name: 'adel. may name an address not in normal form', from: "  const [, addressF, headHash, dirNonce] = p\n  const address = freeText(addressF)\n  if (address === null || !isNormalAddress(address)) return null\n",
    to: "  const [, addressF, headHash, dirNonce] = p\n  const address = freeText(addressF)\n  if (address === null) return null\n" },
  { name: 'a quarantined member asks to delete the account', from: "  if (m.quarantined) return no('quarantined')\n  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, headHash, dirNonce } }",
    to: "  const pr = await memberProof(m, proof, text, dirNonce, opts.now, opts)\n  if (!pr.ok) return pr\n  return { ok: true, value: { address, headHash, dirNonce } }" },
  { name: 'adel. proof is not verified', from: "  if (!pr.ok) return pr\n  return { ok: true, value: { address, headHash, dirNonce } }", to: "  return { ok: true, value: { address, headHash, dirNonce } }" },
  // security-ruling-962 D-A1: a q link may carry a voided adel. (the asker of a deletion is quarantined)
  { name: 'the q link reads its voided request as a ros. only (main before D-A1)', from: "        const vh = await parseVoided(v.ros)\n        if (!vh.ok) return no('voided')\n",
    to: "        const vh = await parseRos(v.ros)\n        if (!vh.ok) return no('voided')\n" },
  { name: "a pinned q link's voided adel. names no target (targetOf ignores adel.)", from: "    const vh = await parseVoided(v.ros)\n    if (!vh.ok || vh.value.address !== head.address) return null\n",
    to: "    const vh = await parseRos(v.ros)\n    if (!vh.ok || vh.value.address !== head.address) return null\n" },
  { name: "a pinned q link's adel. may name any head", from: "    if (vh.value.seq !== null ? vh.value.seq !== head.seq : vh.value.prev !== head.prev) return null\n",
    to: "    if (vh.value.seq !== null && vh.value.seq !== head.seq) return null\n" },
  { name: "a voided adel.'s head is not read (prev taken as this link's)", from: "    return d ? { ok: true, value: { address: d.address, seq: null, prev: d.headHash, dirNonce: d.dirNonce } } : no('voided')\n",
    to: "    return d ? { ok: true, value: { address: d.address, seq: null, prev: null, dirNonce: d.dirNonce } } : no('voided')\n",
    and: [["        if (vh.value.prev !== prev.hash) return no('voided-prev')", "        if (vh.value.prev !== null && vh.value.prev !== prev.hash) return no('voided-prev')"]] },
  { name: "a pinned q link's voided adel. is read without its proof", from: "    if (!asker || !(await memberProof(asker, v, v.ros, vh.value.dirNonce, null, opts)).ok) return null\n",
    to: "    if (!asker || (!v.ros.startsWith('adel.') && !(await memberProof(asker, v, v.ros, vh.value.dirNonce, null, opts)).ok)) return null\n" },
  // security-ruling-962 D-A4: rdel., the deletion record
  { name: 'rdel.: the signature is not checked', from: "  if (!(await verifyStatementSig(opts.directoryKeys[rec.kid], sig, text))) return no('signature')\n  const name", to: "  const name" },
  del('rdel.: any kid is accepted (no pin check)', "  if (!Object.hasOwn(opts.directoryKeys, rec.kid)) return no('unknown-kid')\n"),
  del('rdel.: a record from the future is accepted', "  if (rec.deletedAt > opts.now + SKEW_MS) return no('not-yet-valid')\n"),
  del('rdel.: the storage name is not compared with the address', "  if (!name || b64uEnc(name) !== rec.accountName) return no('address')\n"),
  { name: 'rdel.: a member deletion need not wait', from: "  if (by !== 'o' && deletedAt - requestedAt < DELETE_WAIT_MS) return no('unripe')\n", to: "  if (by === 'e' && deletedAt - requestedAt < DELETE_WAIT_MS) return no('unripe')\n" },
  { name: 'rdel.: an empty seq field reads as 0 (a missing field accepted)', from: "  const lastSeq = int(seqF), requestedAt", to: "  const lastSeq = seqF === '' ? 0 : int(seqF), requestedAt" },
  { name: 'rdel.: an empty cause word is accepted (a missing field)', from: "!DELETED_BY.includes(by) || !KID_RE.test(kid)) return no('grammar')", to: "!(by === '' || DELETED_BY.includes(by)) || !KID_RE.test(kid)) return no('grammar')" },
  { name: "rdel.: the chain is not checked (any record of the address deletes the pinned account)", from: "  if (rec.lastSeq <= ph.value.seq || rec.requestedAt < pr.value.ripenedAt) return no('unchained')\n", to: '' },
  { name: 'rdel.: an old account\'s record is accepted (requestedAt not compared with the pin)', from: "  if (rec.lastSeq <= ph.value.seq || rec.requestedAt < pr.value.ripenedAt) return no('unchained')\n", to: "  if (rec.lastSeq <= ph.value.seq) return no('unchained')\n" },
  { name: 'rdel.: a record naming the pin need not have its seq', from: "    if (rec.lastSeq !== ph.value.seq || rec.requestedAt < pr.value.ripenedAt) return no('unchained')\n", to: "    if (rec.requestedAt < pr.value.ripenedAt) return no('unchained')\n" },
  { name: "rdel.: the pinned link's countersign is not re-verified", from: "  if (!pr.ok) return no('pin')\n  const pinHash", to: "  const pinHash" },
  { name: "rdel.: the pinned link may be another account's", from: "  if (!ph.ok || ph.value.address !== opts.address) return no('pin')\n", to: "  if (!ph.ok) return no('pin')\n" },
  { name: 'after a deletion, a new setup reads as the pinned account continuing', from: "  return { ok: true, value: { state: 'new-account', changed: true, createdAt: next.createdAt } }\n", to: "  return { ok: true, value: { state: 'new-account', changed: false as true, createdAt: next.createdAt } }\n" },
  del('after a deletion, a chain created before it may follow it', "  if (next.createdAt < rec.deletedAt) return no('order')\n"),
  { name: 'after a deletion, a chain read from a pin is accepted', from: "  if (!next || next.createdAt === null || !Number.isSafeInteger(next.createdAt)) return no('anchor')\n", to: "  if (!next) return no('anchor')\n" },
  // security's review of the layout (#988 N1-N3)
  { name: "a pinned q link's voided adel. may be for another account (#988 N1)", from: "    if (!vh.ok || vh.value.address !== head.address) return null\n", to: "    if (!vh.ok || (vh.value.seq !== null && vh.value.address !== head.address)) return null\n" },
  { name: "a pinned q link's adel. proof is not bound to the adel.'s nonce (#988 N2)", from: "    if (!asker || !(await memberProof(asker, v, v.ros, vh.value.dirNonce, null, opts)).ok) return null\n",
    to: "    if (!asker || !(await memberProof(asker, v, v.ros, v.ros.startsWith('adel.') ? null : vh.value.dirNonce, null, opts)).ok) return null\n" },
  { name: 'rdel.: any kid word is grammatical (#988 N3)', from: "!DELETED_BY.includes(by) || !KID_RE.test(kid)) return no('grammar')", to: "!DELETED_BY.includes(by) || !kid) return no('grammar')" },
  { name: 'the rdel. prefix is the retired tomb.', from: "Object.freeze(['ros', 'rip', 'vrs', 'wout', 'adel', 'rdel'])", to: "Object.freeze(['ros', 'rip', 'vrs', 'wout', 'adel', 'tomb'])" },
  { name: 'a deletion waits 24 h', from: 'export const DELETE_WAIT_MS = ROSTER_WAIT_MS\n', to: 'export const DELETE_WAIT_MS = 24 * 3_600_000\n' },
  { name: 'the roster consent purpose no longer covers wout. and adel.', file: 'statements.ts', from: "roster: ['ros.', 'dev2.', 'vrs.', 'wout.', 'adel.'],", to: "roster: ['ros.', 'dev2.', 'vrs.']," },
  // the passkey user handle
  { name: 'the user-handle label has no line feed', from: "export const USER_HANDLE_LABEL = 'bento-dir/1/addr\\n'\n", to: "export const USER_HANDLE_LABEL = 'bento-dir/1/addr'\n" },
  { name: 'the user handle hashes the address as typed', from: "  if (typeof address !== 'string' || !isNormalAddress(address)) return null\n  return new Uint8Array", to: "  if (typeof address !== 'string') return null\n  return new Uint8Array" },
  { name: 'a handle of any length over 32 bytes routes', from: '  if (!(handle instanceof Uint8Array) || handle.length !== USER_HANDLE_BYTES) return null\n', to: '  if (!(handle instanceof Uint8Array) || handle.length < 32) return null\n' },
  del('the tail may be any length', '  if (!(tail instanceof Uint8Array) || tail.length !== USER_HANDLE_TAIL) return null\n'),
  { name: 'a handle routes by its last 32 bytes', from: '  return handle.slice(0, USER_HANDLE_BYTES - USER_HANDLE_TAIL)\n', to: '  return handle.slice(USER_HANDLE_TAIL)\n' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-roster-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: `kernel/src/${m.file ?? 'roster.ts'}`, from: m.from, to: m.to }, ...((m as any).and ?? []).map(([f, t]: [string, string]) => ({ file: `kernel/src/${m.file ?? 'roster.ts'}`, from: f, to: t }))] })))

const t0 = performance.now()
// @ts-ignore: .mjs helpers
const { pool } = await import('./lib/mutant-guard.mjs')
// @ts-ignore: .mjs helpers
const { mutantTrees, runNode, treeJobs } = await import('./lib/mutant-trees.mjs')
async function run(d: string) {
  const r = await runNode([join(d, 'scripts/test-roster.ts')])
  const tail = (r.out.match(/\d+\/\d+ checks passed/g) ?? []).pop() ?? `(no count; exit ${r.status})`
  return { status: r.status, tail, fails: (r.out.match(/^ {2}FAIL/gm) ?? []).length }
}

// the release check reruns only what changed (scripts/lib/mutant-scope.mjs; off by hand)
// @ts-ignore: a .mjs helper
const { mutantScope } = await import('./lib/mutant-scope.mjs')
const scope = await mutantScope({ suite: 'scripts/test-roster-mutants.ts', rigs: ['scripts/test-roster.ts'] })
const plan = MUTANTS.map((m) => ({ m, d: scope.decide(m, [`kernel/src/${m.file ?? 'roster.ts'}`]) }))
for (const { m, d } of plan) if (d.skip) scope.notRerun(m.name, d.why)
const todo = plan.filter((p) => !p.d.skip)
const jobs = treeJobs()
// the rig is deterministic (no timers, no clock), so runs side by side decide alone
const trees = todo.length ? mutantTrees(Math.min(jobs, todo.length), 'roster-mutant-', (d: string) => {
  cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true })
  cpSync(join(root, 'kernel/fixtures'), join(d, 'kernel/fixtures'), { recursive: true })
  mkdirSync(join(d, 'scripts'))
  cpSync(join(root, 'scripts/test-roster.ts'), join(d, 'scripts/test-roster.ts'))
}) : null
try {
  if (trees) {
    console.log('positive control: the unmutated copy passes the rig')
    const r = await trees.withFiles(new Map(), run)
    ok(r.status === 0 && r.fails === 0, `test-roster.ts: ${r.tail}`)
  }

  console.log(`\n${MUTANTS.length} mutants, each one loosened rule: every one must turn the rig red (${jobs} at a time)`)
  // every mutant's file first, from the unmutated text (each edit must apply exactly once)
  const ready: Array<{ m: Mutant, dec: (typeof plan)[number]['d'], files: Map<string, string> }> = []
  for (const { m, d: dec } of todo) {
    const rel = `kernel/src/${m.file ?? 'roster.ts'}`
    const src = trees!.pristine(rel)
    const n = src.split(m.from).length - 1
    ok(n === 1, `applies exactly once: ${m.name} (found ${n})`)
    if (n !== 1) continue
    let out = src.replace(m.from, () => m.to)
    for (const [f, t] of m.and ?? []) {
      const k = out.split(f).length - 1
      ok(k === 1, `  extra edit applies exactly once: ${m.name} (found ${k})`)
      out = out.replace(f, () => t)
    }
    ready.push({ m, dec, files: new Map([[rel, out]]) })
  }
  const results = await pool(ready, jobs, ({ files }: (typeof ready)[number]) => trees!.withFiles(files, run))
  ready.forEach(({ m, dec }, i) => {
    const r = results[i]
    scope.record(dec, r.status !== 0 && r.fails > 0)
    ok(r.status !== 0 && r.fails > 0, `killed: ${m.name} — ${r.status === 0 ? 'green' : `${r.fails} FAIL`}`)
  })
  const left = trees?.leftovers() ?? []
  ok(left.length === 0, `every copy holds the unmutated sources again after the runs${left.length ? `: ${left.join(', ')}` : ''}`)
} finally {
  trees?.cleanup()
}

console.log(`\n${checks - failures}/${checks} checks passed (${((performance.now() - t0) / 1000).toFixed(1)} s)`)
if (scope.summary()) console.log(scope.summary())
process.exit(failures ? 1 : 0)
