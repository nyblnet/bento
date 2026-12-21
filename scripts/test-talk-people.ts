#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's People panel, as data: who may be shown with a ✓, a role, and
// when "Ana joined" / "Ana left" is said.
//
//   node scripts/test-talk-people.ts
//
// WHAT THIS PROVES, under plain node with a fake session and a fake identity
// agent (no browser has an agent, so this is the only place a ✓ can be made):
//   1. talk's copies of the kernel's two pure identity bindings (the marker
//      value and the voucher shape) equal the kernel's own, so the copy
//      (talk/src/vouchstate.ts) cannot drift from what agents send;
//   2. the decision copied from slides keeps slides' rules: no ✓ without the
//      marker (as an own data property), a revocation and a changed binding
//      take it away with or without it, malformed times and qualifier text in
//      the voucher are "couldn't check", the shown name is the address, never
//      `name`, and a name cannot draw its own tick;
//   3. the resolver (talk/src/vouch.ts Vouches) asks only through the
//      session: an actor with no proven identity is 'unproven' and the agent
//      is never asked; with no agent a proven one is "couldn't check"
//      ('noagent'), never a ✓; before our own consent, 'consent'; an answer
//      is cached, a new proof forgets every answer, a late answer of an older
//      set is dropped, a rejection and a timeout are failures;
//   4. a role is shown only when the member key is proven in a v2 room, never
//      from the presence claim alone;
//   5. a message row gets a ✓ only while someone verified is here under its
//      author, and only for a message that arrived while they are: never on
//      history, never when two people here claim one author and disagree,
//      never when another session created it under that author id, never
//      on an edited message;
//   6. joined / left: nobody already here is announced on opening or when the
//      link reopens, a real arrival is, a departure waits out the grace, a
//      throttled tab's flap is silent, and no more than the cap is said in
//      its window.
//
// Mutants, applied by hand and judged by exit code (2026-12-21):
//   · talk/src/vouchstate.ts decide(): drop the `ownMarker` line → the
//     "no marker, no ✓" row goes red;
//   · talk/src/vouch.ts stateOf(): drop the `!this.agent` line → the
//     "no agent" row goes red (the rig's agent-less resolver is never asked,
//     so it would read 'checking');
//   · talk/src/presence.ts provenRole(): return `peer.role` without
//     keyProven → the "a claimed role is not shown" row goes red;
//   · talk/src/presence.ts LiveRows.isLive(): drop `!b.ids.has(msg.id)` → the
//     "never on history" row goes red;
//   · talk/src/presence.ts rowTick(): drop the `writer` checks → the "another
//     session posted under her author id" and "creator unknown" rows go red;
//     drop the `edited` check → the "edited message" row goes red;
//   · talk/src/presence.ts Announcer.update(): drop the quiet branch → the
//     "nobody already here is announced" row goes red.

import * as kernelId from '../kernel/src/identity.ts'
import * as vs from '../talk/src/vouchstate.ts'
import { Vouches } from '../talk/src/vouch.ts'
import { Announcer, LiveRows, provenRole, rowTick, QUIET_MS, TOAST_CAP } from '../talk/src/presence.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const tick = () => new Promise((r) => setTimeout(r, 0))

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 21, 12)
const answer = (extra: Record<string, unknown> = {}) => ({
  name: 'Label Mallory', email: 'ana@example.com', vouchedBy: 'id.bento.page', accountPub: 'A', firstSeen: 1, changed: false,
  fields: 'g1', accountSince: NOW - 100 * DAY, tier: 'native', ...extra,
})

console.log('\n1. the kernel bindings talk copies')
{
  ok(vs.RESOLVED_FIELDS === kernelId.RESOLVED_FIELDS, `the marker is the kernel's (${vs.RESOLVED_FIELDS})`)
  const samples: unknown[] = ['id.bento.page', 'a', 'acme.com', 'vault:1', 'ID.bento.page', 'id.bento.page (passkey)', 'a b', '', '-a', 'a-', 'x'.repeat(80), 'x'.repeat(81), 7, null, 'id.bento.page, unconfirmed']
  const differ = samples.filter((v) => vs.isVoucher(v) !== kernelId.isVoucher(v))
  ok(differ.length === 0, `isVoucher answers as the kernel's does on ${samples.length} samples (differ: ${JSON.stringify(differ)})`)
}

console.log('\n2. what may be said, from an answer')
{
  const st = (a: unknown) => vs.stateFromAnswer(a, NOW)
  const v = st(answer())
  ok(v.kind === 'verified' && v.name === 'ana@example.com' && v.via === 'id.bento.page', `a complete answer is verified, shown as the address (${JSON.stringify(v)})`)
  const { fields: _f, ...unmarked } = answer()
  ok(st(unmarked).kind === 'failed' && (st(unmarked) as { why?: string }).why === 'incomplete', 'no marker, no ✓: "couldn\'t check"')
  ok(st(Object.create({ fields: 'g1' }, Object.getOwnPropertyDescriptors(unmarked))).kind === 'failed', 'an inherited marker does not count')
  ok(st(answer({ revoked: true })).kind === 'revoked' && st({ ...unmarked, revoked: 'incident' }).kind === 'revoked', 'a revocation takes the ✓ away, with or without the marker')
  ok(st({ ...unmarked, changed: true }).kind === 'changed', 'a changed binding is shown without the marker')
  ok(st(answer({ changed: 'yes' })).kind === 'failed', 'a changed field that is not a boolean is "couldn\'t check"')
  ok(st(answer({ resetAt: 'yesterday' })).kind === 'failed' && st(answer({ unconfirmedSince: 0 })).kind === 'failed', 'a malformed time is "couldn\'t check", never read as absent')
  ok(st(answer({ vouchedBy: 'id.bento.page (passkey)' })).kind === 'failed', 'qualifier text in the voucher is "couldn\'t check"')
  ok(st(null).kind === 'unverified' && vs.stateFromResolve('unproven', NOW).kind === 'unproven', 'null is "not verified"; unproven is its own state')
  const ticked = st(answer({ email: 'ana\u2713@example.com\u202e' }))
  ok(ticked.kind === 'verified' && !/[\u2713\u202e]/.test(ticked.name), `a name cannot draw its own tick or reorder text (${JSON.stringify((ticked as { name?: string }).name)})`)
  const fresh = st(answer({ accountSince: NOW - 2 * DAY, tier: 'passkey' }))
  ok(fresh.kind === 'verified' && fresh.newAccount && fresh.tier === 'passkey', 'a new passkey account is said to be one')
}

console.log('\n3. asking only through the session')
{
  type Id = { pub: string; proof: { device: string } }
  const ids = new Map<string, Id>()
  const asked: string[] = []
  let reply: (actor: string) => Promise<unknown> = async () => answer()
  const session = {
    peerIdentity: (a: string) => ids.get(a) ?? null,
    async resolvePeer(a: string, _agent: unknown) {
      if (!ids.has(a)) return 'unproven' as const
      asked.push(a)
      return (await reply(a)) as never
    },
  }
  const agent = { contract: 1 } as never
  const v = new Vouches(() => NOW)
  v.open(session, 'doc1', agent, ['a1'], true)
  ok(v.stateOf('a1').kind === 'unproven' && asked.length === 0, 'an actor that proved no identity is "not verified", and the agent is not asked')

  ids.set('a1', { pub: 'P1', proof: { device: 'd1' } })
  const none = new Vouches(() => NOW)
  none.open(session, 'doc1', null, ['a1'], true)
  const noAgent = none.stateOf('a1')
  ok(noAgent.kind === 'failed' && (noAgent as { why?: string }).why === 'noagent' && asked.length === 0, `with no agent, a proven identity is "couldn't check", never a ✓ (${JSON.stringify(noAgent)})`)

  const noConsent = new Vouches(() => NOW)
  noConsent.open(session, 'doc1', agent, ['a1'], false)
  ok((noConsent.stateOf('a1') as { why?: string }).why === 'consent' && asked.length === 0, 'before our own consent nobody is asked')

  v.open(session, 'doc1', agent, ['a1'], true)
  let later: string | null = null
  ok(v.stateOf('a1', (s) => { later = s.kind }).kind === 'checking', 'a proven identity reads "checking" while the agent is asked')
  await tick(); await tick()
  ok(later === 'verified' && v.stateOf('a1').kind === 'verified' && asked.length === 1, 'then verified, from the cache, asked once')

  ids.set('a1', { pub: 'P1', proof: { device: 'd2' } })
  reply = async () => answer({ revoked: true })
  v.open(session, 'doc1', agent, ['a1'], true)
  ok(v.stateOf('a1').kind === 'checking', 'a new proof forgets every answer')
  await tick(); await tick()
  ok(v.stateOf('a1').kind === 'revoked' && asked.length === 2, 'and the new answer is the one shown')

  // a late answer of an older set is dropped
  let release!: () => void
  reply = () => new Promise((r) => { release = () => r(answer()) })
  ids.set('a2', { pub: 'P2', proof: { device: 'x' } })
  v.open(session, 'doc1', agent, ['a1', 'a2'], true)
  v.stateOf('a2')
  ids.set('a2', { pub: 'P2', proof: { device: 'y' } })
  reply = async () => answer({ changed: true })
  v.open(session, 'doc1', agent, ['a1', 'a2'], true)
  release()
  await tick(); await tick()
  ok(v.stateOf('a2').kind === 'checking', 'an answer that arrives after the proofs changed is not kept')
  await tick(); await tick()
  ok(v.stateOf('a2').kind === 'changed', 'the answer for the proof now held is')

  reply = async () => { throw new Error('host down') }
  ids.set('a3', { pub: 'P3', proof: { device: 'z' } })
  v.open(session, 'doc1', agent, ['a3'], true)
  v.stateOf('a3')
  await tick(); await tick()
  ok(v.stateOf('a3').kind === 'failed', 'an agent that rejects is "couldn\'t check"')

  const other = new Vouches(() => NOW)
  other.open(session, 'doc1', agent, ['a1'], true)
  other.open(session, 'doc2', agent, ['a1'], true)
  ok(other.stateOf('a1').kind === 'checking', 'another document starts afresh')
}

console.log('\n4. a role only where the member key proves it')
{
  const proven = new Set(['a1\u001fK1'])
  const kp = (a: string, p: string) => proven.has(`${a}\u001f${p}`)
  ok(provenRole({ actor: 'a1', pub: 'K1', role: 'editor' }, 2, kp) === 'editor', 'a proven member key shows its role')
  ok(provenRole({ actor: 'a2', pub: 'K2', role: 'owner' }, 2, kp) === null, 'a claimed role is not shown')
  ok(provenRole({ actor: 'a1', pub: 'K1', role: 'editor' }, 1, kp) === null && provenRole({ actor: 'a1', pub: 'K1', role: 'editor' }, undefined, kp) === null, 'a room that is not v2 shows no role')
  ok(provenRole({ actor: 'a1', pub: 'K1', role: 'admin' }, 2, kp) === null, 'a role that is not one of the three is not shown')
  ok(provenRole({ actor: 'a1', pub: 'K1', role: 'owner' }, 2, () => { throw new Error('x') }) === null, 'a check that throws shows none')
}

console.log('\n5. the ✓ on a message row')
{
  const live = new LiveRows()
  const verified = (name: string) => ({ kind: 'verified', name, via: 'id.bento.page', tier: 'native', newAccount: false, changedOn: null, unconfirmedOn: null }) as const
  const states = new Map<string, ReturnType<typeof verified> | { kind: 'unproven' }>([['a1', verified('ana@example.com')]])
  const stateOf = (a: string) => (states.get(a) ?? { kind: 'unproven' }) as never
  live.arrived('a1', ['old'], 1000)
  const peers = [{ actor: 'a1', by: 'uAna' }]
  ok(rowTick({ id: 'old', by: 'uAna', at: 2000 }, peers, stateOf, live, 'a1') === null, 'never on history: a message already here when they arrived')
  ok(rowTick({ id: 'back', by: 'uAna', at: 500 }, peers, stateOf, live, 'a1') === null, 'nor on one that says it was written before they arrived')
  const t1 = rowTick({ id: 'new', by: 'uAna', at: 2000 }, peers, stateOf, live, 'a1')
  ok(t1?.name === 'ana@example.com' && t1.via === 'id.bento.page', 'a message that came while they are here carries the ✓ of their verified address')
  ok(rowTick({ id: 'new', by: 'uBen', at: 2000 }, peers, stateOf, live, 'a1') === null, 'another author\'s message does not')
  // `by` is a claim anyone who can write can make: the ✓ needs the message to
  // have been created by the verified session itself (the sync engine's birth)
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, peers, stateOf, live, 'mallory') === null, 'a message another session posted under her author id while she is here: no ✓')
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, peers, stateOf, live, undefined) === null, 'a message whose creator is unknown: no ✓')
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000, edited: 2500 }, peers, stateOf, live, 'a1') === null, 'an edited message (anyone may have changed its text): no ✓')
  states.set('a1', { kind: 'unproven' })
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, peers, stateOf, live, 'a1') === null, 'an author whose identity is not verified now gets none')
  states.set('a1', verified('ana@example.com'))
  states.set('a2', verified('mallory@example.com'))
  live.arrived('a2', [], 1000)
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, [...peers, { actor: 'a2', by: 'uAna' }], stateOf, live, 'a1') === null, 'two people here claiming one author, verified as different people: no ✓ for either')
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, [...peers, { actor: 'a3', by: 'uAna' }], stateOf, live, 'a1') === null, 'one verified and one not claiming the same author: no ✓')
  live.left('a1')
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, peers, stateOf, live, 'a1') === null, 'gone, the ✓ goes with them')
  live.arrived('a1', ['old', 'new'], 3000)
  ok(rowTick({ id: 'new', by: 'uAna', at: 2000 }, peers, stateOf, live, 'a1') === null, 'and back, what came before is history for the return')
}

console.log('\n6. joined and left')
{
  let now = 1_000_000
  const timers: Array<{ at: number; fn: () => void; id: number }> = []
  let seq = 0
  const setTimer = (fn: () => void, ms: number) => { const id = ++seq; timers.push({ at: now + ms, fn, id }); return id }
  const clearTimer = (id: unknown) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1) }
  const advance = (ms: number) => { now += ms; for (const x of timers.splice(0).sort((a, b) => a.at - b.at)) { if (x.at <= now) x.fn(); else timers.push(x) } }
  const said: string[] = []
  const mk = () => new Announcer({ say: (k, n) => said.push(`${n} ${k}`), now: () => now, setTimer, clearTimer, leaveGraceMs: 45_000, rejoinQuietMs: 300_000 })
  const A = { actor: 'a', name: 'Ana' }, B = { actor: 'b', name: 'Ben' }, C = { actor: 'c', name: 'Cy' }

  const p = mk()
  p.update([A]); advance(1000); p.update([A, B])
  ok(said.length === 0, 'nobody already here is announced on opening')
  advance(QUIET_MS)
  p.update([A, B, C])
  ok(said.join() === 'Cy joined', `a real arrival is (${said.join()})`)
  p.update([A, B])
  advance(20_000); p.update([A, B, C]); advance(60_000)
  ok(said.join() === 'Cy joined', 'a throttled tab\'s flap says nothing')
  p.update([A, C]); advance(44_000)
  ok(said.join() === 'Cy joined', 'a departure waits out the grace')
  advance(2000)
  ok(said.join() === 'Cy joined,Ben left', 'then is said once')

  said.length = 0
  p.quiet()
  p.update([A, C, { actor: 'd', name: 'Dee' }])
  advance(QUIET_MS + 1)
  p.update([A, C, { actor: 'd', name: 'Dee' }])
  ok(said.length === 0, 'when the live link reopens, who is there was there: nothing said')

  said.length = 0
  const q = mk()
  advance(QUIET_MS + 1)
  const crowd = Array.from({ length: 6 }, (_, i) => ({ actor: 'x' + i, name: 'P' + i }))
  for (let i = 1; i <= crowd.length; i++) { q.update(crowd.slice(0, i)); advance(100) }
  ok(said.length === TOAST_CAP, `six arrivals in a moment: only ${TOAST_CAP} are said (${said.length})`)
  advance(30_000)
  q.update([...crowd, { actor: 'y', name: 'Late' }])
  ok(said.at(-1) === 'Late joined', 'and after the window, the next one is')
  q.dispose(); p.dispose()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
