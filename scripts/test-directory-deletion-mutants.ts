#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for account deletion in the directory (server/directory/src
// deletion.js and its hooks in roster.js and worker.js), against
// scripts/test-directory-deletion.ts.
//
//   node scripts/test-directory-deletion-mutants.ts [name filter]
//
// Each mutant reopens one rule in a COPY of the tree; the deletion rig must then
// report a failed row. The unmutated copy passes first (positive control), every
// mutant applies to exactly one place, and a rig that crashes prints no count,
// which is not a kill. Its own file and CI step: the shared directory mutant job
// is near its time limit.

import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { join, dirname, posix } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RIG = 'test-directory-deletion.ts'
const TREE = ['kernel/src', 'kernel/fixtures', 'server/directory/src', 'server/directory/fixtures', 'server/signin/public']
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

type Edit = { from: string; to: string }
type File = 'deletion.js' | 'roster.js' | 'worker.js' | 'browsers.js' | 'lever.js' | 'obindex.js' | '../../signin/public/account-client.js'
type Mutant = Edit & { name: string; file: File; also?: Array<Edit & { file?: File }> }
const MUTANTS: Mutant[] = [
  // the wait and the execution
  { name: 'no wait: the deletion ripens at once', file: 'deletion.js', from: 'requestedAt: now, ripensAt: now + DELETE_WAIT_MS,', to: 'requestedAt: now, ripensAt: now,',
    also: [{ from: ' || now < p.ripensAt || now - p.requestedAt < DELETE_WAIT_MS) return false', to: ') return false' }] },
  { name: 'floor: the rdel. signer skips the minimum countersign date', file: 'deletion.js', from: '  floor(env, rec.requestedAt, rec.deletedAt)\n', to: '' },
  { name: 'rlog: the deletion record signed without its d leaf', file: 'deletion.js', from: "  const { salt } = await accountLeaf(env, state, address, 'd', rec.requestedAt, rec.deletedAt, text)\n", to: "  const salt = ''\n" },
  { name: 'rlog: a deletion request not logged', file: 'deletion.js', from: "      await accountLeaf(obj.env, obj.state, address, 'q', p.requestedAt, p.ripensAt, `deletion.${p.headHash}`)\n", to: '' },
  { name: 'rlog fix: a deletion request logged after its notice', file: 'deletion.js',
    from: "    try {\n      await accountLeaf(obj.env, obj.state, address, 'q', p.requestedAt, p.ripensAt, `deletion.${p.headHash}`)\n    } catch (e) {",
    to: "    if (false) try {\n      await accountLeaf(obj.env, obj.state, address, 'q', p.requestedAt, p.ripensAt, `deletion.${p.headHash}`)\n    } catch (e) {",
    also: [{ from: "    await s.put('pend', { ...p, mailed: true })\n    await obj.schedule(p.ripensAt)\n", to: "    await s.put('pend', { ...p, mailed: true })\n    await accountLeaf(obj.env, obj.state, address, 'q', p.requestedAt, p.ripensAt, `deletion.${p.headHash}`)\n    await obj.schedule(p.ripensAt)\n" }] },
  { name: 'rlog fix: the cached index purged before a retried d leaf', file: 'deletion.js', from: "  const keep = new Set(['rdel', 'pend', 'head', 'vrf'])", to: "  const keep = new Set(['rdel', 'pend', 'head'])" },
  { name: 'rlog: logSalt kept on deletion (no erasure)', file: 'deletion.js', from: "  const keep = new Set(['rdel', 'pend', 'head', 'vrf'])", to: "  const keep = new Set(['rdel', 'pend', 'head', 'vrf', 'logSalt'])" },
  { name: 'executed without storing the record', file: 'deletion.js', from: "  await s.put('rdel', { ...rec, deletedAt: now })\n", to: '' },
  { name: 'executed without purging the account', file: 'deletion.js', from: "    const keys = [...(await s.list({ limit: 128 })).keys()].filter((k) => !keep.has(k))\n", to: '    const keys = []\n' },
  { name: 'the head is not re-checked at execution', file: 'deletion.js', from: '  if (!cur || cur.hash !== p.headHash) {', to: '  if (!cur) {' },
  { name: 'a deletion with no time is executed (Number(undefined) clock)', file: 'deletion.js',
    from: '  if (!Number.isSafeInteger(p.ripensAt) || !Number.isSafeInteger(p.requestedAt) || now < p.ripensAt || now - p.requestedAt < DELETE_WAIT_MS) return false\n', to: '' },
  { name: 'the deletion record is signed AFTER the purge (nothing is kept when the key is missing)', file: 'deletion.js',
    from: '  const rec = await signRecord(obj.env, obj.state, address, {', to: "  for (const k of [...(await s.list({ limit: 128 })).keys()].filter((k) => k !== 'rdel')) await s.delete(k)\n  const rec = await signRecord(obj.env, obj.state, address, {" },
  // D-A1
  { name: "D-A1: Cancel's cooldown for member changes only (main's rule)", file: 'roster.js',
    from: "        const until = kind === 'member' || kind === 'deletion' ? now + ROSTER_LIMITS.voidCooldownMs : null", to: "        const until = kind === 'member' ? now + ROSTER_LIMITS.voidCooldownMs : null" },
  { name: 'D-A1: the cooldown is not checked on a deletion request', file: 'deletion.js', from: "    if (coolUntil && coolUntil > now) return out(403, { error: 'cooldown', until: coolUntil })\n", to: '' },
  { name: 'D-A1: Remove offered to the only live member (link kind)', file: 'deletion.js',
    from: '    const vk = others ? DELETION_VOID_KINDS.remove : DELETION_VOID_KINDS.cancelOnly', to: '    const vk = DELETION_VOID_KINDS.remove' },
  { name: 'D-A1: Remove accepted for a cancel-only deletion link', file: 'roster.js',
    from: "p.voidKind === 'c' || p.voidKind === DELETION_VOID_KINDS.remove ? ['cancel', 'remove'] : ['cancel']", to: "p.voidKind === 'c' || p.voidKind === DELETION_VOID_KINDS.remove || p.voidKind === DELETION_VOID_KINDS.cancelOnly ? ['cancel', 'remove'] : ['cancel']",
    also: [{ from: "      if (!cur.members.some((m) => !m.quarantined && m.pub !== target)) return out(400, { error: 'choice' }) // never lock the person out (G4c)\n", to: '' }] },
  { name: 'D-A1: the q link stored without the voided adel.', file: 'roster.js',
    from: "        extra: { voided: { ros: p.ros, signer: target, ...(p.proof ?? (p.sk === 'ck' ? { sig: p.sig, cns: p.cns } : { assertion: p.assertion })) } } })", to: '        extra: {} })' },
  // D-A2
  { name: 'D-A2: a reset sets a waiting deletion aside (a stopped reset revives it)', file: 'roster.js',
    from: "      const setAside = waiting && waiting.kind === 'removal' ? waiting : null", to: "      const setAside = waiting && (waiting.kind === 'removal' || waiting.kind === 'deletion') ? waiting : null" },
  // D-A3 and the request
  { name: 'D-A3: a deletion may be filed while a change (an undo window) waits', file: 'deletion.js', from: "    if (await s.get('pend')) return out(409, { error: 'pending' })\n", to: '' },
  { name: 'the challenge is spent before the grammar is read', file: 'deletion.js',
    from: "    if (typeof a.text !== 'string' || !parseAdel(a.text)) return out(400, { error: 'grammar' })\n    if (!(await spend())) return out(400, { error: 'nonce' })",
    to: "    if (!(await spend())) return out(400, { error: 'nonce' })\n    if (typeof a.text !== 'string' || !parseAdel(a.text)) return out(400, { error: 'grammar' })" },
  { name: 'an opener may cause a deletion (rq accepted)', file: 'deletion.js', from: "    if (a.rq !== undefined && a.rq !== '') return out(400, { error: 'rq' }) // an opener never causes a deletion\n", to: '' },
  { name: 'the counter is not checked', file: 'deletion.js', from: "      if ((count !== 0 || rec.signCount !== 0) && count <= rec.signCount) return out(400, { error: 'assertion-sign-count' })\n", to: '' },
  { name: 'the deletion challenge shares the roster audience', file: 'worker.js', from: "const DELETE_AUDIENCE = 'adel'", to: "const DELETE_AUDIENCE = 'roster'" },
  // the notice
  { name: 'queued before the notice was accepted (mailer down still queues)', file: 'deletion.js', from: "    await s.put('pend', { ...p, mailed: false })", to: "    await s.put('pend', { ...p, mailed: true })" },
  { name: 'G10: the notice spends the setup-mail budget', file: 'deletion.js',
    from: "    const sent = await h.notify(address, 'Your bento/id account is about to be DELETED', [", to: "    if (!(await obj.spendSetupBudget(now))) { await s.delete('pend'); return out(503, { error: 'mail' }) }\n    const sent = await h.notify(address, 'Your bento/id account is about to be DELETED', [" },
  // D-A4: what peers read after
  { name: 'D-A4: GET /v1/roster answers a bare 404 after a deletion', file: 'roster.js',
    from: "      if (!head) return deleted ? out(410, { error: 'deleted', deleted }) : out(404, { error: 'not-found' })", to: "      if (!head) return out(404, { error: 'not-found' })" },
  { name: "D-A4: a certificate's status after a deletion falls through to unknown", file: 'browsers.js',
    from: "return out(200, deleted ? { state: 'deleted', deleted } : { state: 'unknown' })", to: "return out(200, { state: 'unknown' })" },
  { name: 'D-A4: a check-in after a deletion falls through to unknown', file: 'browsers.js',
    from: "      if (deleted) return out(403, { error: 'deleted', deleted })\n", to: '' },
  { name: 'D-A4: the browser head after a deletion answers a bare 404', file: 'browsers.js',
    from: "return deleted ? out(410, { error: 'deleted', deleted }) : out(404, { error: 'not-found' })", to: "return out(404, { error: 'not-found' })" },
  { name: 'D-A4 (security-check-1014 n2): the check-in judges the deletion BEFORE its ripen', file: 'browsers.js',
    from: "    await obj.ripen(now)\n    const rec = typeof a.devicePub === 'string'", to: "    const early = await deletionRecord(s)\n    await obj.ripen(now)\n    const rec = typeof a.devicePub === 'string'",
    also: [{ from: "      const deleted = await deletionRecord(s)\n      if (deleted) return out(403", to: "      const deleted = early\n      if (deleted) return out(403" }] },
  { name: "the sign-in host's adel. text drifts from the kernel's (address not base64url)", file: '../../signin/public/account-client.js',
    from: "  return ['adel', b64u(new TextEncoder().encode(address)), headHash, nonce].join('.')", to: "  return ['adel', address, headHash, nonce].join('.')" },
  { name: "F2: the deletion's void link answers unknown afterwards", file: 'deletion.js', from: "  await obj.ended(p.voidTok, 'deleted', now)\n", to: '' },
  // security's round 1 on the route (M1, M2, N1-N4)
  { name: 'M1: the record is stored AFTER the purge', file: 'deletion.js',
    from: "  await s.put('rdel', { ...rec, deletedAt: now })\n  await obj.schedule(", to: '  await obj.schedule(',
    also: [{ from: "  await s.delete(['pend', 'head', 'vrf'])\n", to: "  await s.delete(['pend', 'head', 'vrf'])\n  await s.put('rdel', { ...rec, deletedAt: now })\n" }] },
  { name: 'M1: the waiting change and the head go in the first batch (a failed purge is never retried)', file: 'deletion.js',
    from: "  const keep = new Set(['rdel', 'pend', 'head', 'vrf'])", to: "  const keep = new Set(['rdel', 'vrf'])" },
  { name: 'M1: no alarm to retry a purge that failed part way', file: 'deletion.js', from: '  await obj.schedule(now + 60_000)', to: '  void 0' },
  { name: 'M2: a deletion may be asked under a hold', file: 'deletion.js', from: "    if (await obj.held(now)) return out(409, { error: 'pending' })\n", to: '' },
  { name: 'N2: an unsent waiting change does not block a deletion', file: 'deletion.js',
    from: "    if (await s.get('pend')) return out(409, { error: 'pending' })\n", to: "    if ((await s.get('pend'))?.mailed === true) return out(409, { error: 'pending' })\n" },
  { name: 'N3: an equal passkey counter is accepted', file: 'deletion.js', from: '&& count <= rec.signCount) return', to: '&& count < rec.signCount) return' },
  { name: 'N3: a check-in for a deleted account does not spend its nonce', file: 'browsers.js',
    from: "  if (a.op === 'browserCheckin') {\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: "  if (a.op === 'browserCheckin') {\n" },
  { name: "N1: Remove for a recovery-key asker stores main's assertion-only evidence", file: 'roster.js',
    from: "signer: target, ...(p.proof ?? (p.sk === 'ck' ? { sig: p.sig, cns: p.cns } : { assertion: p.assertion })) } } })", to: 'signer: target, assertion: p.assertion } } })' },
  // security's check of #1018: a consent key's deletion (M1; its X21-X23)
  { name: 'M1 X21: a consent key asker is checked as a recovery key (cns dropped)', file: 'deletion.js',
    from: "member.kind === 'rk' ? { sig: a.sig } : { cns: a.cns, sig: a.sig }", to: '{ sig: a.sig }' },
  { name: 'M1 X22: a consent key deletion stores its proof without the cns. (Remove then breaks the chain)', file: 'deletion.js',
    from: "signer: member.pub, signerKind: member.kind, credId: byCred ? a.credId : null, assertion: proof.assertion, proof,",
    to: "signer: member.pub, signerKind: member.kind, credId: byCred ? a.credId : null, assertion: proof.assertion, proof: member.kind === 'ck' ? { sig: a.sig } : proof," },
  { name: 'M1 X23: Cancel does not bar a consent key asker', file: 'roster.js',
    from: "const until = kind === 'member' || kind === 'deletion' ? now", to: "const until = kind === 'member' || (kind === 'deletion' && p.signerKind !== 'ck') ? now" },
  // M2: the lever's incident mail straddling a deletion
  { name: 'M2: the lever records its mark and log though the account changed during its mail', file: 'lever.js',
    from: "  if ((await s.get('head'))?.hash !== head.hash) return out(200, counts)\n", to: '' },
  // M3: the lever's day index after a deletion
  { name: 'M3: the deletion leaves the account in the lever\'s day index', file: 'deletion.js',
    from: "    for (const k of days) { await unindexOb(obj.env, k.slice(6), ak); done.add(k) }", to: '    for (const k of days) done.add(k)' },
  // security's re-check of #1018: the removal's scope (M5: Y1-Y3) and one run at a time (M4)
  { name: 'M5 Y1: a browser enrolment at bento/home\'s request notes no index day', file: 'browsers.js',
    from: "    if (ak) await s.put(obDayKey(a.issued), 1) // noted first", to: "    if (false) await s.put(obDayKey(a.issued), 1) // noted first" },
  { name: 'M5 Y2: the index remove clears the whole day (every account in it)', file: 'obindex.js',
    from: "      await s.delete(`a:${a.key}`)\n", to: "      await s.delete([...(await s.list({ prefix: 'a:' })).keys()])\n" },
  { name: 'M5 Y3: only the first noted day is taken out', file: 'deletion.js',
    from: "    for (const k of days) { await unindexOb(obj.env, k.slice(6), ak); done.add(k) }", to: '    for (const k of days.slice(0, 1)) await unindexOb(obj.env, k.slice(6), ak)\n    break',
    also: [{ from: "    if (!days.length) break\n", to: '' }] },
  { name: 'M4/M7: the run never marks itself running (a request during an index call acts on the deletion)', file: 'deletion.js',
    from: "  obj.deleting = true\n", to: '' },
  { name: 'M6: the run holds no hold (a Cancel or Remove during it is accepted, then overridden)', file: 'deletion.js',
    from: "  await obj.takeHold(now, 'delete')\n", to: '' },
  { name: 'M7: the alarm during a run is set at the run\'s endless hold', file: 'roster.js',
    from: "next.push(this.deleting ? now + 60_000 : Math.max(p.ripensAt, h ? h.until : 0, this.logRetry ?? 0))", to: 'next.push(Math.max(p.ripensAt, h ? h.until : 0, this.logRetry ?? 0))' },
  { name: 'n5: an index call is not bounded in time (a call that never settles holds the run open)', file: 'obindex.js',
    from: "reject(Object.assign(new Error(`obindex ${op} timed out`), { code: 'timeout' })) }, OB_TIMEOUT_MS)", to: "reject(Object.assign(new Error(`obindex ${op} timed out`), { code: 'timeout' })) }, OB_TIMEOUT_MS * 1000)" },
  { name: 'n5: the bound outlasts the hold', file: 'obindex.js', from: 'export const OB_TIMEOUT_MS = MAIL_TIMEOUT_MS', to: 'export const OB_TIMEOUT_MS = MAIL_TIMEOUT_MS + 10_000' },
  { name: 'M7: held() ends with the stored hold, not with the run (a Cancel, Remove or reset after it lapses is accepted)', file: 'roster.js',
    from: "    if (this.deleting) return { id: null, what: 'delete', until: Number.MAX_SAFE_INTEGER }\n", to: '' },
  { name: 'M3: the index\'s remove removes nothing', file: 'obindex.js',
    from: "      await s.delete(`a:${a.key}`)\n", to: '' },
  { name: 'M3: a change at bento/home\'s request notes no index day', file: 'roster.js',
    from: "      if (ak) await s.put(obDayKey(now), 1) // noted first", to: "      if (false) await s.put(obDayKey(now), 1) // noted first" },
  // n1, n2
  { name: 'n1: a link minted before a deletion answers invalid', file: 'roster.js',
    from: "        if (gone) return out(409, (await this.endedAnswer(th, now)) ?? { error: 'deleted', at: gone.deletedAt })\n", to: '' },
  { name: 'n2: the deletion writes its ended entry with no retention alarm', file: 'deletion.js',
    from: "  await obj.ended(p.voidTok, 'deleted', now)\n", to: "  await s.put('ended', [{ h: p.voidTok, why: 'deleted', at: now }])\n" },
  // the incident lever (#984) under a queued deletion (ruling-989's carry: row in whichever lands second)
  { name: 'lever: a run voids whatever waits, a deletion included', file: 'lever.js',
    from: "const voidable = p && (p.kind ?? 'member') === 'member' && p.rq === HOME_ORIGIN && inWin(p.requestedAt) ? p : null", to: 'const voidable = p ?? null' },
  { name: 'lever: a revert pressed while a deletion waits goes through', file: 'lever.js',
    from: "if (await s.get('pend')) return out(409, { error: 'pending' })", to: '' },
  { name: 'N4: the suspension notice calls every asker a passkey', file: 'roster.js',
    from: "        `That ${kind === 'deletion' && p.signerKind && p.signerKind !== 'pk' ? 'key' : 'passkey'} can no longer be used.", to: '        `That passkey can no longer be used.' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-directory-deletion-mutants.ts', MUTANTS.map((m) => ({
  name: m.name,
  edits: [{ ...m }, ...(m.also ?? []).map((e) => ({ ...e, file: e.file ?? m.file }))].map((e) => ({ file: posix.normalize(`server/directory/src/${e.file}`), from: e.from, to: e.to })),
})))

function tree(): string {
  const d = mkdtempSync(join(tmpdir(), 'dir-deletion-mutant-'))
  for (const t of TREE) cpSync(join(root, t), join(d, t), { recursive: true })
  mkdirSync(join(d, 'scripts'))
  cpSync(join(root, 'scripts', RIG), join(d, 'scripts', RIG))
  // the roster-log env every directory rig spreads in (scripts/lib/directory-log-env.mjs)
  mkdirSync(join(d, 'scripts', 'lib'), { recursive: true }); cpSync(join(root, 'scripts/lib/directory-log-env.mjs'), join(d, 'scripts/lib/directory-log-env.mjs'))
  return d
}
function run(d: string): Promise<{ passed: number | null; failed: number | null }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [join(d, 'scripts', RIG)])
    let out = ''
    c.stdout.on('data', (x) => { out += x })
    c.stderr.on('data', () => { /* a crash shows as no count */ })
    const t = setTimeout(() => c.kill('SIGKILL'), 120_000)
    c.on('close', () => {
      clearTimeout(t)
      const m = /^(\d+) passed, (\d+) failed$/m.exec(out)
      resolve({ passed: m ? Number(m[1]) : null, failed: m ? Number(m[2]) : null })
    })
  })
}

console.log('positive control: the unmutated copy passes the rig')
{
  const d = tree()
  const r = await run(d)
  ok(r.failed === 0 && (r.passed ?? 0) > 0, `${RIG}: ${r.passed} passed, ${r.failed} failed`)
  rmSync(d, { recursive: true, force: true })
}

const only = process.argv[2]
const chosen = only ? MUTANTS.filter((m) => m.name.includes(only)) : MUTANTS
console.log(`\n${chosen.length} mutants: every one must fail a row`)
for (const m of chosen) {
  const d = tree()
  const edits = [{ ...m }, ...(m.also ?? []).map((e) => ({ ...e, file: e.file ?? m.file }))]
  const srcs = new Map<string, string>()
  for (const e of edits) { const p = join(d, 'server/directory/src', e.file); if (!srcs.has(p)) srcs.set(p, readFileSync(p, 'utf8')) }
  const counts = edits.map((e) => srcs.get(join(d, 'server/directory/src', e.file))!.split(e.from).length - 1)
  ok(counts.every((n) => n === 1), `applies exactly once: ${m.name} (found ${counts.join(', ')})`)
  if (counts.every((n) => n === 1)) {
    for (const e of edits) { const p = join(d, 'server/directory/src', e.file); srcs.set(p, srcs.get(p)!.replace(e.from, () => e.to)) }
    for (const [p, t] of srcs) writeFileSync(p, t)
    const r = await run(d)
    ok(r.failed !== null && r.failed > 0, `killed: ${m.name} (${r.failed === null ? 'CRASHED' : `${r.failed} failed`})`)
  }
  rmSync(d, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
