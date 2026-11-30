#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for the directory (server/directory/src): the retired routes
// of the first design, the top-level error answer, and the passkey roster store (the rp and origin
// constant, registration checks, the 72-hour queue, one change at a time,
// self-removal, the signature counter, setup tokens, the waiting notice that
// gates a change, spent challenges, the log, roster mail, and the headers
// id.bento.page sends).
//
//   node scripts/test-directory-mutants.ts [name filter]
//   node scripts/test-directory-mutants.ts --shard 2/3   # every third mutant, from the second (CI runs the shards side by side)
//
// Each mutant below reopens one path into a COPY of the tree, and the directory
// rig must then report a failed row. The unmutated copy must pass first
// (positive control), every mutant must apply to exactly one place, so a refactor
// that moves the code turns this rig red rather than letting it pass vacuously, and
// a rig that crashes prints no count, which is not a kill.

import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { join, dirname, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RIGS = ['test-directory.ts', 'test-directory-roster.ts', 'test-directory-browsers.ts', 'test-directory-consent.ts', 'test-directory-lever.ts', 'test-directory-log.ts']
/**
 * Every file under scripts/ the rigs reach through relative imports (the roster
 * rig runs the hosting check, which imports scripts/lib/), found by walking the
 * import graph so a new import cannot leave the copy short. Imports outside
 * scripts/ are TREE's.
 */
function scriptImports(entries: string[]): string[] {
  const scripts = join(root, 'scripts')
  const seen = new Set<string>()
  const walk = (rel: string) => {
    if (seen.has(rel)) return
    seen.add(rel)
    const file = join(scripts, rel)
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(file), m[1])
      if (!target.startsWith(scripts + sep)) continue
      if (!existsSync(target)) throw new Error(`${rel} imports ${m[1]}, which does not exist`)
      walk(relative(scripts, target))
    }
  }
  for (const e of entries) walk(e)
  return [...seen].filter((f) => !entries.includes(f))
}
const RIG_IMPORTS = scriptImports(RIGS)
// server/signin/public: the roster rig cross-checks the sign-in host's seam and FAILS without it (security's seam-row note on #952);
// the lever rig also runs the maintainer's script (server/directory/lever.mjs) and reads home/web's covers();
// the log rig runs logkeys.mjs
const TREE = ['kernel/src', 'kernel/fixtures', 'server/directory/src', 'server/directory/fixtures', 'server/directory/wrangler.toml', 'server/signin/public', 'server/directory/lever.mjs', 'server/directory/drill.mjs', 'server/directory/logkeys.mjs', 'home/web/src/identity.ts']
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

type Edit = { from: string; to: string }
/** `also`: further edits in the same file, for a rule held at two doors */
type Mutant = Edit & { name: string; file: 'worker.js' | 'roster.js' | 'passkey.js' | 'links.js' | 'mail.js' | 'voidpage.js' | 'browsers.js' | 'challenge.js' | 'retire.js' | 'consent.js' | 'lever.js' | 'obindex.js' | 'devdrill.js' | 'vrf.js' | 'rosterlog.js' | 'floor.js' | '../lever.mjs' | '../drill.mjs'; also?: Edit[] }
const MUTANTS: Mutant[] = [
  // --- the first design's routes, retired ---
  { name: 'retired routes served again (fall through)', file: 'worker.js',
    from: "  if (RETIRED.includes(url.pathname)) return json(410, { error: 'gone' })\n", to: '' },
  { name: 'retired: a preflight still answers 204', file: 'worker.js',
    from: "  if (RETIRED.includes(url.pathname)) return json(410, { error: 'gone' })\n", to: "  if (req.method !== 'OPTIONS' && RETIRED.includes(url.pathname)) return json(410, { error: 'gone' })\n" },
  { name: 'retired: /v1/lookup left out of the list', file: 'worker.js', from: "'/v1/bind/complete', '/v1/lookup', ", to: "'/v1/bind/complete', " },
  { name: 'retired: /v1/delete/start left out of the list', file: 'worker.js', from: "'/v1/delete', '/v1/delete/start', ", to: "'/v1/delete', " },
  { name: 'D3: no top-level catch', file: 'worker.js',
    from: "    try {\n      return await route(req, env)\n    } catch (e) {\n      console.log(`directory error: ${e && e.message}`)\n      let path = ''\n      try { path = new URL(req.url).pathname } catch { /* the base headers */ }\n      return json(500, { error: 'internal' }, headersFor(path))\n    }",
    to: '    return await route(req, env)' },

  // --- a member stops a reset (vrs.; security's C4, C4′ and C5 on #944/#952) ---
  { name: 'C5: the kernel\'s verdict on the vrs. ignored', file: 'roster.js',
    from: "      if (!v.ok) return out(v.reason === 'new-account' || v.reason === 'quarantined' ? 403 : 400, { error: v.reason })\n", to: '' },
  { name: 'C5: a member stop answers 501 again', file: 'roster.js',
    from: "      if (!(await spend())) return out(400, { error: 'nonce' })\n      await this.ripen(now)\n      const p = await s.get('pend')\n      if (!p || p.kind !== 'reset') return out(409, { error: 'no-reset' })",
    to: "      if (!(await spend())) return out(400, { error: 'nonce' })\n      return out(501, { error: 'not-implemented' })\n      await this.ripen(now)\n      const p = await s.get('pend')\n      if (!p || p.kind !== 'reset') return out(409, { error: 'no-reset' })" },
  { name: 'C5: no member-kind check (an rk reaches the kernel)', file: 'roster.js',
    from: "      if (who.kind !== 'pk') return out(400, { error: 'signer-kind' })\n", to: '' },
  { name: 'C5 (D6): the stop\'s signature counter not compared', file: 'roster.js',
    from: "      if ((count !== 0 || rec.signCount !== 0) && count <= rec.signCount) return out(400, { error: 'assertion-sign-count' })\n", to: '' },
  { name: 'C5: the stop does not store the counter', file: 'roster.js',
    from: '      await s.put(`pk:${who.pub}`, { ...rec, signCount: count })\n', to: '' },
  { name: 'C5 (M1): the stop stores the raw counter before the kernel\'s verdict', file: 'roster.js',
    from: "      })\n      if (!v.ok) return out(v.reason === 'new-account' || v.reason === 'quarantined' ? 403 : 400, { error: v.reason })\n",
    to: "      })\n      if (count > rec.signCount) await s.put(`pk:${who.pub}`, { ...rec, signCount: count })\n      if (!v.ok) return out(v.reason === 'new-account' || v.reason === 'quarantined' ? 403 : 400, { error: v.reason })\n" },
  { name: 'C5/C3: a member\'s stop drops the set-aside removal', file: 'roster.js',
    from: "    if (back) {\n      await s.put('pend', back)\n      await this.schedule(back.ripensAt)\n    }\n", to: '' },
  { name: 'C5: the stopped reset\'s link does not say so', file: 'roster.js', from: "const back = await this.stopReset(p, now, 'stopped')", to: "const back = await this.stopReset(p, now, null)" },
  { name: 'C4′: age judged by the re-asked request', file: 'roster.js',
    from: '      const first = p.firstRequestedAt ?? p.requestedAt\n', to: '      const first = p.requestedAt\n' },
  { name: 'C4′: the undo\'s re-ask overwrites the first request time', file: 'roster.js',
    from: 'firstRequestedAt: p.firstRequestedAt ?? p.requestedAt })', to: 'firstRequestedAt: now })' },
  { name: 'C4′: the kernel is given the first request time (its order rule)', file: 'roster.js',
    from: 'resetRequestedAt: p.requestedAt, challenge: a.dirNonce,', to: 'resetRequestedAt: first, challenge: a.dirNonce,' },

  // --- retention (the privacy notice's keeps): the Roster's purge, the Ledger's day salt ---
  { name: 'R1: the alarm purges nothing', file: 'roster.js', from: '    const kept = await this.purge(now)\n    if (kept !== null) next.push(kept)\n', to: '' },
  { name: 'R1: setup send times purged only by the budget (main before)', file: 'roster.js',
    from: '    const oldest = await this.pruneSetupTimes(now)\n    if (oldest !== null) due.push(oldest + ROSTER_LIMITS.setupTimesKeepMs)\n', to: '' },
  { name: 'R1: the send-time purge keeps twice the window', file: 'roster.js',
    from: '    const left = times.filter((t) => now - t < ROSTER_LIMITS.setupTimesKeepMs)', to: '    const left = times.filter((t) => now - t < 2 * ROSTER_LIMITS.setupTimesKeepMs)' },
  { name: 'R1: expired setup link hashes kept', file: 'roster.js', from: "    await keep('setupTok', (t) => t.exp > now, (t) => t.exp)\n", to: '' },
  { name: 'R1: expired reset link hashes kept', file: 'roster.js', from: "    await keep('resetTok', (t) => t.exp > now, (t) => t.exp)\n", to: '' },
  { name: 'R1: ended void links kept forever', file: 'roster.js',
    from: "    await keep('ended', (e) => now - e.at < ROSTER_LIMITS.endedKeepMs, (e) => e.at + ROSTER_LIMITS.endedKeepMs)\n", to: '' },
  { name: 'R1: an ended link still answers past its keep', file: 'roster.js',
    from: 'same(x.h, th) && now - x.at < ROSTER_LIMITS.endedKeepMs', to: 'same(x.h, th)' },
  { name: 'R1: a setup link\'s write does not bring its purge forward', file: 'roster.js',
    from: "      await this.schedule(exp) // retention: an unused link's hash goes at its expiry\n", to: '' },
  { name: 'R1: a reset link\'s write does not bring its purge forward', file: 'roster.js',
    from: "      await this.schedule(rexp) // retention: an unused link's hash goes at its expiry\n", to: '' },
  { name: 'R1: the budget\'s write pushes the alarm back (setAlarm for schedule)', file: 'roster.js',
    from: '    await this.schedule((times[0] ?? now) + ROSTER_LIMITS.setupTimesKeepMs)', to: '    await this.state.storage.setAlarm((times[0] ?? now) + ROSTER_LIMITS.setupTimesKeepMs)' },
  { name: 'R2: the Ledger\'s new salt pushes the purge back (main before)', file: 'worker.js',
    from: '      await this.schedule(purgeAt(day))\n    }', to: '      await this.state.storage.setAlarm(purgeAt(day))\n    }' },
  { name: 'R2: the Ledger\'s purge does not re-arm for the day it keeps', file: 'worker.js',
    from: '    for (const day of held) await this.schedule(purgeAt(day))\n', to: '' },

  // --- SD3: browser certificates (browsers.js; rows in test-directory-browsers.ts) ---
  { name: 'SD3 challenge: a browser challenge lives 5 minutes', file: 'browsers.js', from: '  challengeTtlMs: 60_000,', to: '  challengeTtlMs: 5 * 60_000,' },
  { name: 'SD3 challenge: the ttl argument ignored', file: 'challenge.js', from: 'now - issued > ttl) return null', to: 'now - issued > CHALLENGE_TTL_MS) return null' },
  { name: 'SD3 challenge: sealed for no address', file: 'browsers.js',
    from: "    const nonce = await issueChallenge(env.CHALLENGE_KEY, web ? 'web' : 'home', scope, at)", to: "    const nonce = await issueChallenge(env.CHALLENGE_KEY, web ? 'web' : 'home', 'browser', at)",
    also: [{ from: '    const c = await openChallenge(env.CHALLENGE_KEY, aud, scope, challenge, now, BROWSER_LIMITS.challengeTtlMs)', to: "    const c = await openChallenge(env.CHALLENGE_KEY, aud, 'browser', challenge, now, BROWSER_LIMITS.challengeTtlMs)" }] },
  { name: 'SD3 challenge: no per-IP lookup charge (the 404 oracle)', file: 'browsers.js', from: "    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n    const scope", to: '    const scope' },
  { name: 'SD3 challenge: no per-address limit', file: 'browsers.js', from: "    if (!(await ledger(`${ip}\\n${scope}`, web ? 'challengeAddr' : 'challengeAddrHome'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'SD3 challenge: the per-address limit shared by every caller', file: 'browsers.js', from: "ledger(`${ip}\\n${scope}`, web ? 'challengeAddr' : 'challengeAddrHome')", to: "ledger(scope, web ? 'challengeAddr' : 'challengeAddrHome')" },
  { name: 'D3 (#957): enrolment and renewal challenges share one count', file: 'browsers.js', from: "web ? 'challengeAddr' : 'challengeAddrHome')", to: "'challengeAddr')" },
  { name: 'D3 (#957): check-ins not counted', file: 'browsers.js', from: "    if (!(await ledger(`${ip}\\n${scope}`, 'checkin'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'D3 (#957): check-ins counted per IP before the signature', file: 'browsers.js',
    from: "!(b.pin === undefined || (typeof b.pin === 'string' && b.pin.length <= 64))) return json(400, { error: 'bad-request' })\n", to: "!(b.pin === undefined || (typeof b.pin === 'string' && b.pin.length <= 64))) return json(400, { error: 'bad-request' })\n    if (!(await ledger(ip, 'checkin'))) return json(429, { error: 'rate-limited' })\n",
    also: [{ from: "    if (!(await ledger(`${ip}\\n${scope}`, 'checkin'))) return json(429, { error: 'rate-limited' })\n", to: '' }] },
  { name: 'C2 (#957): check-ins counted before the challenge is opened', file: 'browsers.js',
    from: "    const ch = await openBrowser(env, scope, v.value.challenge, Date.now())\n    if (!ch) return json(400, { error: 'nonce' })\n    if (!(await ledger(`${ip}\\n${scope}`, 'checkin'))) return json(429, { error: 'rate-limited' })\n",
    to: "    if (!(await ledger(`${ip}\\n${scope}`, 'checkin'))) return json(429, { error: 'rate-limited' })\n    const ch = await openBrowser(env, scope, v.value.challenge, Date.now())\n    if (!ch) return json(400, { error: 'nonce' })\n" },
  { name: 'mb: the countersign always says confirmed', file: 'browsers.js', from: '  return Number.isSafeInteger(since) && since > 0 ? since : 0', to: '  return 0' },
  { name: 'mb: the countersign always says unconfirmed', file: 'browsers.js', from: '  const m = Math.min(mb, now)\n', to: '  const m = now\n' },
  { name: 'C1 (#957): enrolment never reads the incident list', file: 'browsers.js', from: "    const incidents = await incidentsOf(env) // before the challenge is opened", to: "    const incidents = [] // before the challenge is opened" },
  { name: 'N3 (#957): the status route not charged per IP', file: 'browsers.js',
    from: "  if (!email || !/^[A-Za-z0-9_-]{43}$/.test(c)) return json(400, { error: 'invalid' })\n  if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n",
    to: "  if (!email || !/^[A-Za-z0-9_-]{43}$/.test(c)) return json(400, { error: 'invalid' })\n" },
  { name: 'SD3 challenge: the head read without ripening', file: 'browsers.js',
    from: "    await obj.ripen(now)\n    const head = await s.get('head')\n    // D-A4", to: "    const head = await s.get('head')\n    // D-A4" },
  { name: 'SD3 challenge: no Origin required', file: 'browsers.js', from: "  if (req.headers.get('origin') !== browserOrigin(p)) return json(403, { error: 'origin' })\n", to: '' },
  { name: 'SD3 enrol: the challenge not spent', file: 'browsers.js',
    from: "  if (a.op === 'browserEnrol') {\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: "  if (a.op === 'browserEnrol') {\n" },
  { name: 'SD3 enrol: spent only once the assertion verified', file: 'browsers.js',
    from: "  if (a.op === 'browserEnrol') {\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: "  if (a.op === 'browserEnrol') {\n",
    also: [{ from: "    if (!v.ok) return out(403, { error: 'assertion' })\n    const certHash", to: "    if (!v.ok) return out(403, { error: 'assertion' })\n    if (!(await spend())) return out(400, { error: 'nonce' })\n    const certHash" }] },
  { name: 'SD3 enrol: a home challenge accepted', file: 'browsers.js', from: "    if (a.aud !== 'web') return out(400, { error: 'nonce' }) // a renewal's challenge, used up here\n", to: '' },
  { name: 'SD3 enrol: the other audience refused before it is spent', file: 'browsers.js',
    from: "    if (!(await spend())) return out(400, { error: 'nonce' })\n    if (a.aud !== 'web') return out(400, { error: 'nonce' }) // a renewal's challenge, used up here\n",
    to: "    if (a.aud !== 'web') return out(400, { error: 'nonce' })\n    if (!(await spend())) return out(400, { error: 'nonce' })\n" },
  { name: 'SD3 checkin: the other audience refused before it is spent', file: 'browsers.js',
    from: "    if (!(await spend())) return out(400, { error: 'nonce' })\n    if (a.aud !== 'home') return out(400, { error: 'nonce' }) // an enrolment's challenge, used up here\n",
    to: "    if (a.aud !== 'home') return out(400, { error: 'nonce' })\n    if (!(await spend())) return out(400, { error: 'nonce' })\n" },
  { name: 'SD3 enrol: any ceremony time', file: 'browsers.js', from: "    if (c.ceremonyAt !== a.issued) return out(400, { error: 'ceremony' })\n", to: '' },
  { name: 'SD3 enrol: any head', file: 'browsers.js', from: "    if (c.rosHash !== head.hash) return out(400, { error: 'head' })\n", to: '' },
  { name: 'SD3 enrol: any opener', file: 'browsers.js', from: "    if (b.rq !== HOME_ORIGIN) return json(400, { error: 'rq' })\n", to: '' },
  { name: 'SD3 enrol: a quarantined passkey may certify', file: 'browsers.js', from: "    if (!m || m.kind !== 'pk' || m.quarantined) return out(403, { error: 'signer' })", to: "    if (!m || m.kind !== 'pk') return out(403, { error: 'signer' })" },
  { name: 'SD3 enrol: the assertion not verified', file: 'browsers.js', from: "    if (!v.ok) return out(403, { error: 'assertion' })\n", to: '' },
  { name: 'SD3 enrol: every listed passkey origin accepted', file: 'browsers.js', from: 'rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: rec?.signCount,', to: 'rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN, HOME_ORIGIN], storedSignCount: rec?.signCount,' },
  { name: 'SD3 enrol: no stored signature counter', file: 'browsers.js', from: 'storedSignCount: rec?.signCount,', to: 'storedSignCount: undefined,' },
  { name: 'SD3 enrol: a device key enrols twice', file: 'browsers.js', from: "    if ((await s.get(`wd:${c.devicePub}`)) || (await retiredAt(s, c.devicePub)) !== null) return out(409, { error: 'device-known' })\n", to: '' },
  { name: 'SD3 enrol: the counter stored before the countersign', file: 'browsers.js',
    from: "    const w = await countersign(obj.env, { certHash, ob, mb: await mailbox(s), ceremonyAt: c.ceremonyAt, now })\n    if (!rec || !(await storeCount(s, pub, rec.signCount, v.value.signCount))) return out(403, { error: 'assertion' })\n",
    to: "    if (!rec || !(await storeCount(s, pub, rec.signCount, v.value.signCount))) return out(403, { error: 'assertion' })\n    const w = await countersign(obj.env, { certHash, ob, mb: await mailbox(s), ceremonyAt: c.ceremonyAt, now })\n" },
  { name: 'SD3 enrol: a dev2. accepted', file: 'browsers.js', from: "    if (!c.ok || c.value.kind !== 'wdev' || c.value.via !== 'passkey') return json(400, { error: 'text' })", to: "    if (!c.ok || c.value.via !== 'passkey') return json(400, { error: 'text' })",
    also: [{ from: "    if (!p.ok || p.value.kind !== 'wdev' || p.value.via !== 'passkey') return out(400, { error: 'text' })", to: "    if (!p.ok || p.value.via !== 'passkey') return out(400, { error: 'text' })" },
      { from: "    if (typeof b.text !== 'string' || !b.text.startsWith('wdev.') || b.text.length > TEXT_MAX)", to: "    if (typeof b.text !== 'string' || b.text.length > TEXT_MAX)" }] },
  { name: 'SD3 enrol: not logged', file: 'browsers.js', from: "    await obj.log({ k: 'wdev',", to: "    if (0) await obj.log({ k: 'wdev'," },
  { name: 'SD3 watt: 48 hours', file: 'browsers.js', from: 'Math.min(now + WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)', to: 'Math.min(now + 2 * WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)' },
  { name: 'SD3 watt: past the 7-day cap', file: 'browsers.js', from: 'Math.min(now + WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)', to: 'now + WATT_MAX_MS' },
  { name: 'SD3 watt: ob read from the Origin', file: 'browsers.js', from: '    const ob = a.rq === HOME_ORIGIN ? 1 : 0\n', to: '    const ob = h.origin === HOME_ORIGIN ? 1 : 0\n' },
  { name: 'SD3 log: ob never set', file: 'roster.js', from: "{ ...entry, ob: entry.rq === HOME_ORIGIN ? 1 : 0 }", to: 'entry' },
  { name: 'SD3 checkin: the challenge not spent', file: 'browsers.js',
    from: "  if (a.op === 'browserCheckin') {\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: "  if (a.op === 'browserCheckin') {\n" },
  { name: 'SD3 checkin: a web challenge accepted', file: 'browsers.js', from: "    if (a.aud !== 'home') return out(400, { error: 'nonce' }) // an enrolment's challenge, used up here\n", to: '' },
  { name: 'SD3 checkin: the wren. signature not checked', file: 'browsers.js', from: "    if (!v.ok) return json(400, { error: 'wren' })", to: "    if (!v.ok && v.reason !== 'signature') return json(400, { error: 'wren' })" },
  { name: 'SD3 checkin: past the cap renewed', file: 'browsers.js', from: "  if (now >= rec.ceremonyAt + CEREMONY_CAP_MS) return 'cap'\n", to: '' },
  { name: 'SD3 checkin: a revoked key renewed', file: 'browsers.js', from: "  if (rec.revokedAt) return 'revoked'\n", to: '' },
  // a removed passkey is refused at two doors (not a member of the head; no record): loosen both
  { name: 'SD3 checkin: a removed passkey\'s certificate renewed', file: 'browsers.js', from: "  if (!m || m.kind !== 'pk' || m.quarantined) return 'revoked'", to: "  if (m && m.quarantined) return 'revoked'",
    also: [{ from: "  if (!pk || !Number.isSafeInteger(pk.addedAt) || !Number.isSafeInteger(rec.ceremonyAt) || pk.addedAt > rec.ceremonyAt) return 'revoked'", to: "  if (pk && pk.addedAt > rec.ceremonyAt) return 'revoked'" }] },
  { name: 'SD3 checkin: a suspended passkey\'s certificate renewed', file: 'browsers.js', from: "  if (!m || m.kind !== 'pk' || m.quarantined) return 'revoked'", to: "  if (!m || m.kind !== 'pk') return 'revoked'" },
  { name: 'SD3 checkin: a passkey re-added since the ceremony', file: 'browsers.js', from: "  if (!pk || !Number.isSafeInteger(pk.addedAt) || !Number.isSafeInteger(rec.ceremonyAt) || pk.addedAt > rec.ceremonyAt) return 'revoked'", to: "  if (!pk || !Number.isSafeInteger(pk.addedAt) || !Number.isSafeInteger(rec.ceremonyAt)) return 'revoked'" },
  // --- A8 (security's ruling on R1c): one per renewal refusal a peer's 24-hour bound rests on; rows in
  // test-directory-browsers.ts section 5b, the sign-out's in its section 4, the lever's L1/L3 in test-directory-lever.ts ---
  { name: 'A8 member: the check-in judges a head it did not ripen', file: 'browsers.js',
    from: "    await obj.ripen(now)\n    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined\n", to: "    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined\n" },
  { name: 'A8 M1 (#1014): the check-in reads its record before it ripens', file: 'browsers.js',
    from: "    await obj.ripen(now)\n    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined\n",
    to: "    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined\n    await obj.ripen(now)\n" },
  { name: 'A8 wout: a signed-out certificate renewed', file: 'browsers.js', from: "  if (rec.revokedAt) return 'revoked'\n", to: "  if (rec.revokedAt && rec.revokedBy === 'incident') return 'revoked'\n" },
  { name: 'A8 lever: a lever-marked certificate renewed', file: 'browsers.js', from: "  if (rec.revokedAt) return 'revoked'\n", to: "  if (rec.revokedAt && rec.revokedBy !== 'incident') return 'revoked'\n" },
  { name: 'A8 adel: an account with no head renews its certificates', file: 'browsers.js', from: "  if (!m || m.kind !== 'pk' || m.quarantined) return 'revoked'", to: "  if (head && (!m || m.kind !== 'pk' || m.quarantined)) return 'revoked'" },
  { name: 'A8 [absent]: a head without members crashes the check-in', file: 'browsers.js',
    from: '  const m = Array.isArray(head?.members) ? head.members.find((x) => x.pub === rec.signer) : undefined', to: '  const m = head?.members.find((x) => x.pub === rec.signer)' },
  { name: 'A8 [absent]: a passkey record with no addedAt renews', file: 'browsers.js', from: '!pk || !Number.isSafeInteger(pk.addedAt) || ', to: '!pk || ' },
  { name: 'A8 [absent]: a certificate with no ceremonyAt renews', file: 'browsers.js', from: ' || !Number.isSafeInteger(rec.ceremonyAt) || ', to: ' || ' },
  { name: 'SD3 checkin: the pin ignored', file: 'browsers.js', from: '  return links.slice(from)', to: '  return links' },
  { name: 'SD3 checkin: no incident records', file: 'browsers.js', from: "r.status === 200 || r.status === 403 ? { ...r.body, incidents } : r.body)", to: "r.status === 200 || r.status === 403 ? { ...r.body, incidents: [] } : r.body)" },
  { name: 'SD3 incidents: a record that does not read is skipped', file: 'browsers.js', from: "    if (!ok) throw new Error('INCIDENTS holds a record that does not read')\n", to: '' },
  { name: 'SD3 incidents: read after the challenge is spent', file: 'browsers.js',
    from: "    const incidents = await incidentsOf(env)\n    const r = await roster(v.value.address, 'browserCheckin',", to: "    const r = await roster(v.value.address, 'browserCheckin',",
    also: [{ from: "    return json(r.status, r.status === 200 || r.status === 403 ? { ...r.body, incidents } : r.body)\n  }\n\n  return json(404", to: "    const incidents = await incidentsOf(env)\n    return json(r.status, r.status === 200 || r.status === 403 ? { ...r.body, incidents } : r.body)\n  }\n\n  return json(404" }] },
  { name: 'SD3 revoke: sign out everywhere marks nothing', file: 'browsers.js', from: "    await s.put(key, { ...rec, revokedAt: now, revokedBy: 'signout' })\n", to: '',
    also: [{ from: "  await s.put('signoutAt', Math.max(at, (await s.get('signoutAt')) ?? 0))\n", to: '' }] },
  { name: 'SD3 revoke: a ceremony begun before the sign-out finishes after it', file: 'browsers.js',
    from: "    if (so !== undefined && a.issued <= so) return out(403, { error: 'revoked' })\n", to: '' },
  { name: 'SD3 sweep: certificates never deleted', file: 'browsers.js', from: '  if (dead.length) await s.delete(dead)\n}', to: '}' },
  { name: 'SD3 status: always ok', file: 'browsers.js', from: "    const st = await standingOf(s, pub, rec, now)\n    return out(200, st === 'revoked'", to: "    const st = 'ok'\n    return out(200, st === 'revoked'" },
  { name: 'SD3 CORS: home routes answer *', file: 'browsers.js', from: '  if (path.startsWith(HOME_ROUTES.prefix)) return HOME_ORIGIN\n', to: '' },
  { name: 'SD3 CORS: a path that is no route answers *', file: 'worker.js', from: "PUBLIC.includes(path) || LOG_ARCHIVED.test(path) ? ANY : BASE", to: 'ANY' },
  { name: 'SD3 CORS: a preflight on no route answers 204', file: 'worker.js', from: "    if (h === BASE) return json(404, { error: 'not-found' }, BASE) // no route, no CORS\n", to: '' },

  // --- the sign-in host's own pages: sign-in and sign out everywhere (browsers.js) ---
  { name: 'signin: no Origin required', file: 'browsers.js', from: "  if (req.headers.get('origin') !== browserOrigin(p)) return json(403, { error: 'origin' })\n", to: "  if (p !== WEB_ROUTES.signinChallenge && req.headers.get('origin') !== browserOrigin(p)) return json(403, { error: 'origin' })\n" },
  { name: 'signin: the challenge not spent', file: 'browsers.js',
    from: "    // the challenge is spent first, in the object the user handle names\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: '' },
  { name: 'signin: spent only once the assertion verified', file: 'browsers.js',
    from: "    // the challenge is spent first, in the object the user handle names\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: '',
    also: [{ from: "    if (!(await storeCount(s, who.pub, who.rec.signCount, v.value.signCount))) return out(400, { error: 'assertion-sign-count' })\n    return out(200, { address:", to: "    if (!(await spend())) return out(400, { error: 'nonce' })\n    if (!(await storeCount(s, who.pub, who.rec.signCount, v.value.signCount))) return out(400, { error: 'assertion-sign-count' })\n    return out(200, { address:" }] },
  { name: 'signin: the challenge lives a day', file: 'browsers.js', from: "openChallenge(env.CHALLENGE_KEY, 'signin', SIGNIN_SCOPE, b.nonce, Date.now())", to: "openChallenge(env.CHALLENGE_KEY, 'signin', SIGNIN_SCOPE, b.nonce, Date.now(), 86_400_000)" },
  { name: 'challenge: the seal names no audience', file: 'challenge.js', from: '`${LABEL}\\n${audience}\\n${scope}', to: '`${LABEL}\\n${scope}' },
  { name: 'signin: any user handle length', file: 'browsers.js', from: "    if (!h || h.length !== 48) return json(400, { error: 'assertion' })", to: "    if (!h || h.length < 32) return json(400, { error: 'assertion' })" },
  { name: 'signin: a suspended passkey signs in (and signs out)', file: 'browsers.js', from: "  if (m.quarantined) return { error: 'quarantined' }\n", to: '' },
  // (a credential the account stores is always on its head: a removal and a reset delete it, so the one door is the whole line)
  { name: 'signin: no membership check', file: 'browsers.js', from: "  if (!m || m.kind !== 'pk' || !rec) return { error: 'not-member' }\n", to: '' },
  { name: 'signin: the counter not stored', file: 'browsers.js', from: "    if (!(await storeCount(s, who.pub, who.rec.signCount, v.value.signCount))) return out(400, { error: 'assertion-sign-count' })\n    return out(200, { address:", to: "    return out(200, { address:" },
  { name: 'D6: the counter stored over whatever is there', file: 'browsers.js', from: "  if (!rec || rec.signCount !== before) return false", to: '  if (!rec) return false' },
  { name: 'D2: a handle naming no account spends (and so stores) first', file: 'browsers.js',
    from: "    if (!(await s.get('head'))) return out(403, { error: 'not-member' })\n    // the challenge is spent first, in the object the user handle names\n    if (!(await spend())) return out(400, { error: 'nonce' })\n",
    to: "    // the challenge is spent first, in the object the user handle names\n    if (!(await spend())) return out(400, { error: 'nonce' })\n    if (!(await s.get('head'))) return out(403, { error: 'not-member' })\n" },
  { name: 'D3: the cut-off at the signed time', file: 'browsers.js', from: '  const at = now // the cut-off', to: '  const at = signedAt ?? now // the cut-off' },
  { name: 'D5: the sign-in challenge not limited per IP', file: 'browsers.js', from: "  if (p === WEB_ROUTES.signinChallenge) {\n    if (!(await ledger(ip, 'challenge'))) return json(429, { error: 'rate-limited' })\n", to: "  if (p === WEB_ROUTES.signinChallenge) {\n" },
  { name: 'D1: the sign-out challenge opened as an enrolment\'s', file: 'browsers.js', from: "    const c = await openChallenge(env.CHALLENGE_KEY, 'signout', await addressKey(address), parts[3], Date.now())", to: "    const c = await openChallenge(env.CHALLENGE_KEY, 'web', await addressKey(address), parts[3], Date.now())" },
  { name: 'W1: the sign-out mail promises too much', file: 'browsers.js', from: "    'From now on no browser can renew its sign-in. Anything a browser already signed can still be accepted for up to 24 hours.',\n", to: '' },
  { name: 'signin: no stored counter', file: 'browsers.js', from: "rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: who.rec.signCount,\n    })\n    if (!v.ok) return out(400, { error: `assertion-${v.reason}` })\n    if (!(await storeCount(s, who.pub, who.rec.signCount, v.value.signCount))) return out(400, { error: 'assertion-sign-count' })\n    return out(200",
    to: "rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: undefined,\n    })\n    if (!v.ok) return out(400, { error: `assertion-${v.reason}` })\n    if (!(await storeCount(s, who.pub, who.rec.signCount, v.value.signCount))) return out(400, { error: 'assertion-sign-count' })\n    return out(200" },
  { name: 'signin: bento/home a ceremony origin', file: 'browsers.js', from: "challenge: b64uDec(a.challenge) ?? new Uint8Array(0), rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN],", to: "challenge: b64uDec(a.challenge) ?? new Uint8Array(0), rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN, HOME_ORIGIN]," },
  { name: 'signin: logs the sign-in', file: 'browsers.js', from: "    return out(200, { address: (await parseRos(head.ros)).value.address })", to: "    await obj.log({ k: 'signin', at: now, pub: who.pub })\n    return out(200, { address: (await parseRos(head.ros)).value.address })" },
  { name: 'signout: no per-IP lookup charge on its challenge', file: 'browsers.js',
    from: "    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n    const r = await roster(email, 'browserHead', {})\n    if (r.status !== 200) return json(r.status, r.body)\n    const at = Date.now()\n    return json(200, { nonce: await issueChallenge(env.CHALLENGE_KEY, 'signout'",
    to: "    const r = await roster(email, 'browserHead', {})\n    if (r.status !== 200) return json(r.status, r.body)\n    const at = Date.now()\n    return json(200, { nonce: await issueChallenge(env.CHALLENGE_KEY, 'signout'" },
  { name: 'signout: an address not in normal form', file: 'browsers.js', from: "    if (!address || normalize(address) !== address) return json(400, { error: 'text' })", to: "    if (!address) return json(400, { error: 'text' })" },
  { name: 'signout: a leading zero in the time', file: 'browsers.js', from: "/^[1-9][0-9]{0,15}$/.test(parts[2])", to: "/^[0-9]{1,16}$/.test(parts[2])" },
  { name: 'signout: no mail', file: 'browsers.js', from: "  await h.notify(address, 'Every browser was signed out of your bento/id account', [", to: "  if (0) await h.notify(address, 'Every browser was signed out of your bento/id account', [" },
  { name: 'N3 (#957): the enrolment counter stored over whatever is there', file: 'browsers.js',
    from: "    if (!rec || !(await storeCount(s, pub, rec.signCount, v.value.signCount))) return out(403, { error: 'assertion' })\n    await s.put(`wd:",
    to: "    if (rec) await s.put(`pk:${pub}`, { ...rec, signCount: v.value.signCount })\n    await s.put(`wd:" },

  // --- the passkey roster ---
  ...['https://bento.page', 'https://home.bento.page', 'https://id.bento.page'].map((o): Mutant => ({
    name: `origins: ${o} accepted`, file: 'passkey.js',
    from: "    [SIGNIN_ORIGIN]: 'browser',\n", to: `    [SIGNIN_ORIGIN]: 'browser',\n    '${o}': 'browser',\n` })),
  { name: 'rp id: the parent bento.page', file: 'passkey.js', from: "  rpId: 'id.bento.page',", to: "  rpId: 'bento.page'," },
  { name: 'registration: any algorithm', file: 'passkey.js', from: "  if (key.get(3) !== ES256) return no('alg')\n", to: '' },
  { name: 'registration: UV not required', file: 'passkey.js', from: "  if (!(flags & FLAG_UV)) return no('uv')\n  if (!(flags & FLAG_AT))", to: "  if (!(flags & FLAG_AT))" },
  { name: 'registration: cross-origin accepted', file: 'passkey.js',
    from: "  if (cd.has('crossOrigin') && cd.get('crossOrigin') !== false) return no('cross-origin')\n  if (cd.has('topOrigin')) return no('cross-origin')\n\n  if (!same(ad.subarray(0, 32)",
    to: "\n  if (!same(ad.subarray(0, 32)" },
  { name: 'registration: JSON.parse (duplicate keys pass)', file: 'passkey.js',
    from: "  const cd = parseStrictJson(text)\n  if (cd === 'duplicate') return no('duplicate-key')\n  if (!(cd instanceof Map)) return no('grammar')\n  if (cd.get('type') !== 'webauthn.create')",
    to: "  const cd = new Map(Object.entries(JSON.parse(text)))\n  if (cd.get('type') !== 'webauthn.create')" },
  { name: 'registration: challenge not compared', file: 'passkey.js',
    from: "  if (!chBytes || !same(chBytes, challenge)) return no('challenge')\n  const origin = cd.get('origin')\n  if (typeof origin !== 'string' || !Object.hasOwn(PASSKEY.origins",
    to: "  if (!chBytes) return no('challenge')\n  const origin = cd.get('origin')\n  if (typeof origin !== 'string' || !Object.hasOwn(PASSKEY.origins" },
  { name: 'request: no stored signature counter', file: 'roster.js', from: 'storedSignCount: rec.signCount', to: 'storedSignCount: undefined' },
  { name: 'request: a second change while one waits', file: 'roster.js', from: "      if (await s.get('pend')) return out(409, { error: 'pending' })\n", to: '' },
  { name: 'request: wait from the requester\'s created', file: 'roster.js', from: 'ripensAt: now + (x5 ? X5_WAIT_MS : ROSTER_WAIT_MS)', to: 'ripensAt: next.created + (x5 ? X5_WAIT_MS : ROSTER_WAIT_MS)' },
  { name: 'request: self-removal immediate while any member stays', file: 'roster.js',
    from: "next.members.some((m) => m.kind === 'pk' && !m.quarantined)", to: 'next.members.length > 0' },
  { name: 'request: a quarantined member may ask', file: 'roster.js', from: "      if (signer.quarantined) return out(403, { error: 'quarantined' })\n", to: '' },
  { name: 'request: the requester may set quarantine marks', file: 'roster.js',
    from: "        if (w ? w.quarantined !== m.quarantined : m.quarantined) return out(400, { error: 'quarantine' })\n", to: '' },
  { name: 'request: an add and a removal in one', file: 'roster.js', from: 'if (added.length + removed.length !== 1)', to: 'if (added.length + removed.length === 0)' },
  { name: 'request: any opener accepted', file: 'roster.js', from: "      if (a.rq !== undefined && a.rq !== '' && !REQUESTERS.includes(a.rq)) return out(400, { error: 'rq' })\n", to: '' },
  { name: 'challenge: never recorded as spent', file: 'roster.js', from: '      await s.put(key, 1)\n', to: '' },
  { name: 'D2: spent challenges never swept by a spend', file: 'roster.js', from: '      if (dead.length) await s.delete(dead)\n      await this.schedule', to: '      await this.schedule' },
  { name: 'D2: spent challenges kept in one growing value', file: 'roster.js',
    from: "      const key = `spent:${String(a.issued).padStart(16, '0')}:${a.nonce}`\n      if (await s.get(key)) return false\n      await s.put(key, 1)\n      const oldest = await s.list({ prefix: 'spent:', limit: ROSTER_LIMITS.spentSweep })\n      const dead = [...oldest.keys()].filter((k) => spentUntil(k) <= now)\n      if (dead.length) await s.delete(dead)\n      await this.schedule(spentUntil(key)) // and the alarm sweeps whatever later spends leave behind\n",
    to: "      const list = ((await s.get('spent')) || []).filter((x) => x.exp > now)\n      if (list.some((x) => x.n === a.nonce)) return false\n      list.push({ n: a.nonce, exp: a.issued + ROSTER_LIMITS.spentKeepMs })\n      await s.put('spent', list)\n" },
  { name: 'D1: the waiting mail\'s failure ignored (202 anyway)', file: 'roster.js',
    from: "      if (!sent) {\n        if (await ours()) await s.delete('pend')\n        return out(503, { error: 'mail' })\n      }\n", to: '' },
  // D1a: what follows a send touches the stored change only if it is still this request's
  { name: 'D1a: the success write is unconditional', file: 'roster.js', from: "      if (!(await ours())) return out(409, { error: 'superseded' })\n", to: '' },
  { name: 'D1a: the failure clean-up is unconditional', file: 'roster.js', from: "        if (await ours()) await s.delete('pend')", to: "        await s.delete('pend')" },
  { name: 'D1a: any stored change counts as ours', file: 'roster.js',
    from: "        return !!q && q.mailed === false && q.ros === p.ros && q.requestedAt === p.requestedAt", to: '        return !!q' },
  { name: 'D1a: no mailer timeout', file: 'mail.js', from: '  return timed(send(env, msg))', to: '  return send(env, msg)' },
  { name: 'D1a: a 10-minute mailer timeout', file: 'mail.js', from: 'export const MAIL_TIMEOUT_MS = 30_000', to: 'export const MAIL_TIMEOUT_MS = 10 * 60_000' },
  // the alarm sweeps spent challenges
  { name: 'sweep: a spend arms no alarm', file: 'roster.js', from: '      await this.schedule(spentUntil(key)) // and the alarm', to: '      // and the alarm' },
  { name: 'sweep: the alarm sweeps nothing', file: 'roster.js', from: '    await this.ripen(now, true)\n    await this.sweepSpent(now)\n', to: '    await this.ripen(now, true)\n' },
  { name: 'sweep: one batch only', file: 'roster.js', from: '      if (dead.length < keys.length || keys.length < 128) return', to: '      return' },
  { name: 'Z13: a sooner spend never brings the alarm forward', file: 'roster.js',
    from: '    if (at === null || at === undefined || at > t) await s.setAlarm(t)', to: '    if (at === null || at === undefined) await s.setAlarm(t)' },
  { name: 'alarm: a later time pushes an earlier alarm back', file: 'roster.js', from: '    if (at === null || at === undefined || at > t) await s.setAlarm(t)', to: '    await s.setAlarm(t)' },
  { name: 'D1: an unnotified change ripens', file: 'roster.js',
    from: "    if (p.mailed !== true) {\n      if (now - p.requestedAt >= ROSTER_LIMITS.unsentDropMs) await s.delete('pend')\n      return\n    }\n", to: '' },
  { name: 'D1: an unnotified change never frees its slot', file: 'roster.js',
    from: "      if (now - p.requestedAt >= ROSTER_LIMITS.unsentDropMs) await s.delete('pend')\n", to: '' },
  { name: 'log: the 8-hex fingerprint instead of the full key', file: 'roster.js',
    from: "      await this.log({ k: 'request', at: now, seq: next.seq, op: change.op, pub: change.pub, by: signer.pub,",
    to: "      await this.log({ k: 'request', at: now, seq: next.seq, op: change.op, fp: await fingerprint(change.pub), pub: undefined, by: signer.pub," },
  // setup links (G13), S1, S2
  { name: 'X35 setup start: mails a link while a roster exists', file: 'roster.js',
    from: "      if (await s.get('head')) return out(202, { mailed: false }) // taken", to: '      // taken' },
  { name: 'S1: a full budget holds the mail back with no live link', file: 'roster.js',
    from: "      if (!spent && live.some(holds)) return out(202, { mailed: false })", to: "      if (!spent) return out(202, { mailed: false })" },
  { name: 'S1: an unsent link is not withdrawn', file: 'roster.js', from: ' : after.filter((t) => t.h !== h))', to: ' : after)' },
  // S1′ and the pinned link lives (Y35)
  { name: 'S1′: a link beyond the budget lives 20 minutes', file: 'roster.js',
    from: '      const exp = now + (spent ? ROSTER_LIMITS.setupTtlMs : ROSTER_LIMITS.setupBeyondTtlMs)', to: '      const exp = now + ROSTER_LIMITS.setupTtlMs' },
  { name: 'S1′: every link lives a day', file: 'roster.js',
    from: '      const exp = now + (spent ? ROSTER_LIMITS.setupTtlMs : ROSTER_LIMITS.setupBeyondTtlMs)', to: '      const exp = now + ROSTER_LIMITS.setupBeyondTtlMs' },
  { name: 'S1″: a link still being mailed holds nothing back', file: 'roster.js',
    from: '      const holds = (t) => t.mailed || now - (t.at ?? 0) < ROSTER_LIMITS.setupInFlightMs', to: '      const holds = (t) => t.mailed' },
  { name: 'S1″: any live link holds the next back, even one that never went out', file: 'roster.js',
    from: '      const holds = (t) => t.mailed || now - (t.at ?? 0) < ROSTER_LIMITS.setupInFlightMs', to: '      const holds = () => true' },
  { name: 'S1″: a token minted without its time', file: 'roster.js', from: '{ h, exp, at: now, mailed: false }', to: '{ h, exp, mailed: false }' },
  { name: 'S1″: the in-flight window is 5 minutes', file: 'roster.js', from: '  setupInFlightMs: MAIL_TIMEOUT_MS + 5_000,', to: '  setupInFlightMs: 5 * MIN,' },
  { name: 'Y35: the setup link lives 31 days', file: 'roster.js', from: '  setupTtlMs: 20 * MIN,', to: '  setupTtlMs: 31 * DAY,' },
  { name: 'Y35: the beyond-budget link lives 31 days', file: 'roster.js', from: '  setupBeyondTtlMs: DAY,', to: '  setupBeyondTtlMs: 31 * DAY,' },
  { name: 'S1′: the mail states another expiry', file: 'roster.js', from: '    `The link works once, until ${when(exp)}.`,', to: '    `The link works once, until ${when(now + ROSTER_LIMITS.setupTtlMs)}.`,' },
  // Y16: setup/start's answer says nothing
  { name: 'Y16: setup start passes on the object\'s answer', file: 'worker.js',
    from: "    await call(await rosterStub(env, email), 'setupStart', { address: email })\n    return json(202, SETUP_STARTED)",
    to: "    const r = await call(await rosterStub(env, email), 'setupStart', { address: email })\n    return json(202, { ...SETUP_STARTED, ...r.body })" },
  { name: 'Y16: the per-IP limit answers differently', file: 'worker.js',
    from: "    if (!(await ledger(env, ip, 'setup'))) return json(202, SETUP_STARTED)", to: "    if (!(await ledger(env, ip, 'setup'))) return json(202, { ok: true, limited: true })" },
  { name: 'setup start: no per-IP limit', file: 'worker.js', from: "    if (!(await ledger(env, ip, 'setup'))) return json(202, SETUP_STARTED)\n", to: '' },
  { name: 'link: the token in the query', file: 'links.js',
    from: "  return `${SIGNIN_ORIGIN}${SIGNIN_PATHS.setup}#${f.toString()}`", to: "  return `${SIGNIN_ORIGIN}${SIGNIN_PATHS.setup}?${f.toString()}`" },
  { name: 'link: pointed at the directory', file: 'links.js',
    from: "  return `${SIGNIN_ORIGIN}${SIGNIN_PATHS.setup}#${f.toString()}`", to: "  return `https://id.bento.page${SIGNIN_PATHS.setup}#${f.toString()}`" },
  { name: 'link: parse accepts an extra key', file: 'links.js', from: 'if (keys.length !== names.length || ', to: 'if (' },
  { name: 'S2: the queued-change mail reads the setup budget', file: 'roster.js',
    from: "      const sent = await notify(this.env, next.address, 'A change to your bento/id passkeys is waiting', [",
    to: "      const sent = (await this.spendSetupBudget(now), true) && await notify(this.env, next.address, 'A change to your bento/id passkeys is waiting', [" },
  { name: 'S2: reset mail classed as budgeted', file: 'mail.js', from: "  reset: 'never',", to: "  reset: 'budget'," },
  { name: 'S2: an undeclared mail kind delivered', file: 'mail.js',
    from: "  if (!msg || !Object.hasOwn(MAIL_KINDS, msg.kind)) throw new Error(`undeclared mail kind: ${msg && msg.kind}`)\n", to: '' },
  // the sign-in host's routes
  { name: 'worker.js exports a string (the runtime refuses to start)', file: 'worker.js',
    from: 'export const RETIRED = Object.freeze([\n', to: "export const WEB_PREFIX = '/v1/web/'\nexport const RETIRED = Object.freeze([\n" },
  { name: 'Y26: a web-route 500 answers *', file: 'worker.js',
    from: "      return json(500, { error: 'internal' }, headersFor(path))", to: "      return json(500, { error: 'internal' })" },
  { name: 'Y31: enrol not limited per IP', file: 'browsers.js', from: "    if (!(await ledger(ip, 'enrol'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'web: CORS * on the web routes', file: 'worker.js', from: 'const WEB = only(SIGNIN_ORIGIN), HOME', to: 'const WEB = ANY, HOME' },
  { name: 'web: any text accepted before the count', file: 'browsers.js', from: "typeof b.text !== 'string' || !b.text.startsWith('wdev.') || b.text.length > TEXT_MAX", to: "typeof b.text !== 'string'" },
  { name: 'web: assertion fields not checked', file: 'browsers.js',
    from: "!['id', 'authenticatorData', 'clientDataJSON', 'signature'].every((f) => field(as[f]))", to: 'false' },
  { name: 'web: the challenge shares the roster audience', file: 'browsers.js',
    from: "issueChallenge(env.CHALLENGE_KEY, web ? 'web' : 'home', scope, at)", to: "issueChallenge(env.CHALLENGE_KEY, web ? 'roster' : 'home', scope, at)",
    also: [{ from: "const AUDIENCES = Object.freeze(['web', 'home', 'retire'])", to: "const AUDIENCES = Object.freeze(['roster', 'home', 'retire'])" },
      { from: "    if (a.aud !== 'web') return out(400, { error: 'nonce' }) // a renewal's", to: "    if (a.aud !== 'roster') return out(400, { error: 'nonce' }) // a renewal's" }] },
  // security's C1 (#926 X1, X13, X22, X31)
  { name: 'X1 CBOR: a repeated map key allowed', file: 'passkey.js', from: "        if (out.has(key)) throw new Bad()\n", to: '' },
  { name: 'X13 registration: origin matched by prefix', file: 'passkey.js',
    from: "!Object.hasOwn(PASSKEY.origins, origin)", to: "!Object.keys(PASSKEY.origins).some((o) => origin.startsWith(o))" },
  { name: 'X22 request: the address not checked', file: 'roster.js',
    from: "      if (next.address !== before.value.address) return out(400, { error: 'address' })\n", to: '' },
  { name: 'X31 setup: expired tokens accepted', file: 'roster.js',
    from: "      const live = ((await s.get('setupTok')) || []).filter((t) => t.exp > now)\n      // no attempt",
    to: "      const live = ((await s.get('setupTok')) || [])\n      // no attempt" },
  { name: 'setup: wrong tokens counted and the tokens burned at 5', file: 'roster.js',
    from: "      if (!live.some((t) => same(t.h, h))) return out(400, { error: 'token' })",
    to: "      if (!live.some((t) => same(t.h, h))) { const n = ((await s.get('tokFail')) || 0) + 1; await s.put('tokFail', n); if (n >= 5) await s.delete('setupTok'); return out(400, { error: 'token' }) }" },
  { name: 'setup start: a new token replaces the live ones', file: 'roster.js', from: "await s.put('setupTok', [...live, {", to: "await s.put('setupTok', [{" },
  { name: 'mail: the setup notice spends the stranger budget', file: 'roster.js',
    from: "      await notify(this.env, a.address, 'Your bento/id account was set up', [",
    to: "      await s.put('mail', [...((await s.get('mail')) || []), now])\n      await notify(this.env, a.address, 'Your bento/id account was set up', [" },
  { name: 'mail: a full stranger budget holds back the queued-change mail', file: 'roster.js',
    from: "      const sent = await notify(this.env, next.address, 'A change to your bento/id passkeys is waiting', [",
    to: "      const sent = ((await s.get('mail')) || []).length >= ROSTER_LIMITS.mailPerDay || await notify(this.env, next.address, 'A change to your bento/id passkeys is waiting', [" },
  { name: 'mail: the roster is left out', file: 'roster.js', from: '  const out = []\n  for (const m of members) {', to: '  const out = []\n  for (const m of []) {' },
  { name: 'headers: no Permissions-Policy', file: 'worker.js', from: "  'permissions-policy': 'publickey-credentials-get=(), publickey-credentials-create=()',\n", to: '' },
  { name: 'headers: no CSP', file: 'worker.js', from: "  'content-security-policy': \"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\",\n", to: '' },
  { name: 'headers: /.well-known/webauthn served', file: 'worker.js',
    from: "  if (req.method !== 'POST') return json(404, { error: 'not-found' }, headersFor(p))",
    to: "  if (p === '/.well-known/webauthn') return json(200, { origins: ['https://home.bento.page'] })\n  if (req.method !== 'POST') return json(404, { error: 'not-found' }, headersFor(p))" },

  // --- SD2: the countersign (G2, the authority words) ---
  { name: 'rip: the setup head countersigned as a reset', file: 'roster.js',
    from: "      await this.link(ros, { auth: 'm', requestedAt: now, now, kind: 'setup' })", to: "      await this.link(ros, { auth: 'r', requestedAt: now, now, kind: 'setup' })" },
  { name: 'rip: a member change ripens under the reset word', file: 'roster.js',
    from: "      head = await this.link(p.ros, { auth: 'm', requestedAt: p.requestedAt, now, kind: 'member',", to: "      head = await this.link(p.ros, { auth: 'r', requestedAt: p.requestedAt, now, kind: 'member'," },
  { name: 'rip: requestedAt is the ripening time', file: 'roster.js',
    from: "    const rip = ripText(this.env, { rosHash: hash, requestedAt, ripenedAt, auth, cause })",
    to: "    const rip = ripText(this.env, { rosHash: hash, requestedAt: ripenedAt, ripenedAt, auth, cause })" },
  { name: 'rip: no countersign stored with the link', file: 'roster.js',
    from: '    await s.put(`link:${String(head.seq).padStart(8, \'0\')}`, { ros, rip, ripSig, kind, requestedAt, ripenedAt, ...extra })',
    to: '    await s.put(`link:${String(head.seq).padStart(8, \'0\')}`, { ros, kind, requestedAt, ripenedAt, ...extra })' },

  // --- SD2: the void (G3, G4, G4a-c) ---
  { name: 'G3 void: wrong tokens counted and the change burned at 5', file: 'roster.js',
    from: "      if (!parked && (!p || typeof p.voidTok !== 'string' || !same(p.voidTok, th))) {\n",
    to: "      if (!parked && (!p || typeof p.voidTok !== 'string' || !same(p.voidTok, th))) {\n        { const n = ((await s.get('voidFail')) || 0) + 1; await s.put('voidFail', n); if (n >= 5 && p) await s.put('pend', { ...p, voidTok: 'burned' }) }\n" },
  { name: 'G3 void: no per-IP limit', file: 'worker.js', from: "    if (!(await ledger(env, ip, 'void'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'G3 void: a wrong choice spends the token', file: 'roster.js',
    from: "      if (!choices.includes(a.choice)) return out(400, { error: 'choice' })",
    to: "      if (!choices.includes(a.choice)) { await s.put('pend', { ...p, voidTok: 'spent' }); return out(400, { error: 'choice' }) }" },
  { name: 'G3 void: a change already in effect can still be voided', file: 'roster.js',
    from: "      await this.ripen(now) // a change already in effect can no longer be stopped\n", to: '' },
  { name: 'G3 link: the void token in the query', file: 'links.js',
    from: '  return `${DIRECTORY_ORIGIN}${VOID_PATH}#${f.toString()}`', to: '  return `${DIRECTORY_ORIGIN}${VOID_PATH}?${f.toString()}`' },
  { name: 'G3 link: the void link on the sign-in host', file: 'links.js',
    from: '  return `${DIRECTORY_ORIGIN}${VOID_PATH}#${f.toString()}`', to: '  return `${SIGNIN_ORIGIN}${VOID_PATH}#${f.toString()}`' },
  { name: 'G3 mail: the waiting notice carries no void link', file: 'roster.js',
    from: "        '',\n        ...voidLines(next.address, vt.token, vk, p.ripensAt),\n", to: '' },
  { name: 'G4b cancel: no cooldown', file: 'roster.js', from: "        if (until) await s.put(`cool:${p.signer}`, until)\n", to: '' },
  { name: 'G4b request: the cooldown not read', file: 'roster.js', from: "      if (coolUntil && coolUntil > now) return out(403, { error: 'cooldown', until: coolUntil })\n", to: '' },
  { name: 'G4b: the cooldown is an hour', file: 'roster.js', from: '  voidCooldownMs: 72 * 60 * MIN,', to: '  voidCooldownMs: 60 * MIN,' },
  { name: 'G4b: a reset\'s cancel sets a cooldown too', file: 'roster.js',
    from: "        const until = kind === 'member' || kind === 'deletion' ? now + ROSTER_LIMITS.voidCooldownMs : null", to: '        const until = now + ROSTER_LIMITS.voidCooldownMs' },
  { name: 'G4 cancel: waits on the mailer', file: 'roster.js',
    from: "        await s.delete('pend')\n        // C3: a stopped reset",
    to: "        if (!(await notify(this.env, address, 'x', [], 'void'))) return out(503, { error: 'mail' })\n        await s.delete('pend')\n        // C3: a stopped reset" },
  { name: 'G4 remove: suspends without queuing the removal', file: 'roster.js',
    from: "      await this.schedule(removesAt)\n", to: "      await s.delete('pend')\n" },
  { name: 'G4 remove: the suspension under the member word', file: 'roster.js',
    from: "      await this.link(qRos, { auth: 'q', cause: p.hash,", to: "      await this.link(qRos, { auth: 'm', cause: p.hash," },
  { name: 'G4 remove: the suspension cites the head, not the voided request', file: 'roster.js',
    from: "      await this.link(qRos, { auth: 'q', cause: p.hash,", to: "      await this.link(qRos, { auth: 'q', cause: cur.hash," },
  { name: 'G4 remove: the voided request left out of the link', file: 'roster.js',
    from: "        extra: { voided: { ros: p.ros, signer: target, ...(p.proof ?? (p.sk === 'ck' ? { sig: p.sig, cns: p.cns } : { assertion: p.assertion })) } } })", to: '        })' },
  { name: 'G4 remove: acts though its notice was not sent', file: 'roster.js',
    from: "      if (sent !== 'sent') {\n        await this.dropHold(hold)\n        // C8: a send that timed out may still arrive, so the page must not say it was not sent\n        return out(503, { error: sent === 'timeout' ? 'mail-timeout' : 'mail' })\n      }\n", to: '' },
  { name: 'G4 remove: the removal requested at ripening, not at the suspension', file: 'roster.js',
    from: "      head = await this.link(p.ros, { auth: 'x', cause: p.cause, requestedAt: p.requestedAt, now, kind: 'removal' })",
    to: "      head = await this.link(p.ros, { auth: 'x', cause: p.cause, requestedAt: now, now, kind: 'removal' })" },
  { name: 'G4 remove: the removal waits an hour', file: 'roster.js', from: '      const removesAt = now + ROSTER_WAIT_MS', to: '      const removesAt = now + 60 * MIN' },
  { name: 'G4a: the removal notice carries no undo link', file: 'roster.js',
    from: "        '',\n        ...voidLines(address, ut.token, 'u', removesAt),\n", to: '' },
  { name: 'G4a undo: the removal still ripens', file: 'roster.js',
    from: "        } else {\n          await s.delete('pend')\n        }\n", to: '        }\n' },
  { name: 'G4a undo: under the member word', file: 'roster.js',
    from: "await this.link(uRos, { auth: 'u', cause: cur.hash,", to: "await this.link(uRos, { auth: 'm', cause: cur.hash," },
  { name: 'G4c: Remove offered to the only live member', file: 'roster.js',
    from: "      const vk = cur.members.some((m) => !m.quarantined && m.pub !== signer.pub) ? 'c' : 'o'", to: "      const vk = 'c'",
    also: [{ from: "      if (!cur.members.some((m) => !m.quarantined && m.pub !== target)) return out(400, { error: 'choice' }) // never lock the person out (G4c)\n", to: '' }] },
  { name: 'G4c, C6: the waiting notice calls an unasked change benign again', file: 'roster.js',
    from: "      ? ['The page offers two choices. If you did not ask for this, your passkey was used for something you did not intend. Choose Cancel: it is always safe. Choose Remove only if you do not recognise the passkey that asked (named above).']",
    to: "      ? ['The page offers two choices. If you did not ask for this, the usual cause is a page that used your own passkey: choose Cancel. Choose Remove only if you do not recognise the passkey that asked.']" },
  { name: 'G4c: a reset\'s link offers Remove', file: 'roster.js',
    from: "      const choices = kind === 'reset' ? ['cancel'] :", to: "      const choices = kind === 'reset' ? ['cancel', 'remove'] :" },

  // --- SD2: the reset (G5) ---
  { name: 'G5 reset: does not preempt a waiting change', file: 'roster.js',
    from: "      if (waiting && waiting.kind === 'reset') return out(409, { error: 'pending' })", to: "      if (waiting) return out(409, { error: 'pending' })" },
  { name: 'G5 reset: a member may stop it in the first 14 days', file: 'roster.js',
    from: "      if (first - createdAt < ROSTER_LIMITS.newAccountMs) return out(403, { error: 'new-account' })\n", to: '' },
  { name: 'G5: the new-account window is a day', file: 'roster.js', from: '  newAccountMs: 14 * DAY,', to: '  newAccountMs: DAY,' },
  { name: 'G5: the account\'s age restarts at a reset', file: 'roster.js',
    from: "createdAt: prev?.createdAt ?? ripenedAt }", to: "createdAt: auth === 'r' ? ripenedAt : prev?.createdAt ?? ripenedAt }" },
  { name: 'G5 reset: under the member word', file: 'roster.js',
    from: "      head = await this.link(p.ros, { auth: 'r', requestedAt: p.requestedAt, now, kind: 'reset' })", to: "      head = await this.link(p.ros, { auth: 'm', requestedAt: p.requestedAt, now, kind: 'reset' })" },
  { name: 'G5 reset: the old members\' credentials kept', file: 'roster.js',
    from: "        await s.delete([`pk:${m.pub}`, `cool:${m.pub}`, ...(r ? [`cid:${r.credId}`] : [])])\n      }", to: '      }' },
  { name: 'G5 reset: queued though its notice was not sent', file: 'roster.js',
    from: "      if (!sent) {\n        await this.dropHold(hold)\n        return out(503, { error: 'mail' }) // no notice, no reset: the notice is how it is stopped (D1)\n      }\n", to: '' },
  { name: 'G5 reset: wrong tokens counted and the links burned at 5', file: 'roster.js',
    from: "      if (!rlive.some((t) => same(t.h, rh))) return out(400, { error: 'token' })",
    to: "      if (!rlive.some((t) => same(t.h, rh))) { const n = ((await s.get('rsFail')) || 0) + 1; await s.put('rsFail', n); if (n >= 5) await s.delete('resetTok'); return out(400, { error: 'token' }) }" },
  { name: 'G5 reset: the reset notice carries no void link', file: 'roster.js',
    from: "        '',\n        ...voidLines(a.address, vt.token, 'r', resetAt, waiting ? [] : ['Stopping it changes nothing else: your passkeys stay as they are.']),\n", to: '' },
  { name: 'G5 reset notice: does not say the account is too new for its passkeys', file: 'roster.js',
    from: "        ...(young ? [`This account was set up less than 14 days ago", to: "        ...(false ? [`This account was set up less than 14 days ago" },
  { name: 'S2 reset start: reads the setup budget', file: 'roster.js',
    from: "      if (rlive.some(resetHolds)) return out(202, { mailed: false })", to: "      if (rlive.some(resetHolds) || !(await this.spendSetupBudget(now))) return out(202, { mailed: false })" },
  { name: 'S1 reset start: a live link holds nothing back', file: 'roster.js',
    from: "      if (rlive.some(resetHolds)) return out(202, { mailed: false })\n", to: '' },
  { name: 'S1″ reset start: a link still being mailed holds nothing back', file: 'roster.js',
    from: '      const resetHolds = (t) => t.mailed || now - (t.at ?? 0) < ROSTER_LIMITS.setupInFlightMs', to: '      const resetHolds = (t) => t.mailed' },
  { name: 'reset start: answers differently for an account', file: 'worker.js',
    from: "    await call(await rosterStub(env, email), 'resetStart', { address: email })\n    return json(202, SETUP_STARTED)",
    to: "    const r = await call(await rosterStub(env, email), 'resetStart', { address: email })\n    return json(202, { ...SETUP_STARTED, ...r.body })" },
  { name: 'reset start: the link lives 31 days', file: 'roster.js', from: '  resetTtlMs: DAY,', to: '  resetTtlMs: 31 * DAY,' },

  // --- #944's conditions. F1: the hold before a void's or a reset's mail ---
  { name: 'F1 hold: the alarm ripens a held change', file: 'roster.js',
    from: "    if (await this.held(now)) return\n    // The roster log takes the ripening leaf", to: "    // The roster log takes the ripening leaf" },
  { name: 'F1 hold: a void during a hold goes ahead', file: 'roster.js',
    from: "      if (await this.held(now)) return out(409, { error: 'busy' })\n      const cur = await s.get('head')", to: "      const cur = await s.get('head')" },
  { name: 'F1 hold: a reset during a hold goes ahead', file: 'roster.js',
    from: "      if (await this.held(now)) return out(409, { error: 'busy' })\n      const reg = await verifyRegistration", to: '      const reg = await verifyRegistration' },
  { name: 'F1 hold: a member request during a hold goes ahead', file: 'roster.js',
    from: "      if (await this.held(now)) return out(409, { error: 'pending' })\n", to: '' },
  { name: 'F1 hold: lapses after a second', file: 'roster.js', from: '  holdMs: MAIL_TIMEOUT_MS + 5_000,', to: '  holdMs: 1_000,' },
  { name: 'F1 hold: kept after the Remove\'s mail fails', file: 'roster.js',
    from: "        await this.dropHold(hold)\n        // C8: a send that timed out may still arrive, so the page must not say it was not sent\n        return out(503, { error: sent === 'timeout' ? 'mail-timeout' : 'mail' })\n      }", to: "        // C8: a send that timed out may still arrive, so the page must not say it was not sent\n        return out(503, { error: sent === 'timeout' ? 'mail-timeout' : 'mail' })\n      }" },
  { name: 'F1 hold: kept after the reset\'s mail fails', file: 'roster.js',
    from: "        await this.dropHold(hold)\n        return out(503, { error: 'mail' }) // no notice", to: "        return out(503, { error: 'mail' }) // no notice" },
  { name: 'F1 hold: the alarm does not wait out a hold', file: 'roster.js',
    from: ': Math.max(p.ripensAt, h ? h.until : 0, this.logRetry ?? 0))', to: ': Math.max(p.ripensAt, this.logRetry ?? 0))' },
  { name: 'F1 hold: anyone may take it off', file: 'roster.js',
    from: "    if (h && h.id === id) await this.state.storage.delete('hold')", to: "    if (h) await this.state.storage.delete('hold')" },
  { name: 'F1 whose hold: a stalled Remove ignores another\'s', file: 'roster.js', from: "      if (!mine) return out(409, { error: 'busy' })\n", to: '' },
  { name: 'F1 whose hold: a stalled reset ignores another\'s', file: 'roster.js',
    from: "      if ((await s.get('hold'))?.id !== hold) return out(409, { error: 'busy' })\n", to: '' },
  // F1b: the post-send re-checks and the single-use reset link
  { name: 'F1b: Remove\'s post-send re-check gone', file: 'roster.js',
    from: "      if (!still || still.voidTok !== p.voidTok || atHead.hash !== cur.hash) { await this.dropHold(hold); return out(409, (await this.endedAnswer(th, now)) ?? { error: 'superseded' }) }\n", to: '' },
  { name: 'F1b: the reset\'s post-send re-check gone', file: 'roster.js',
    from: "      if ((there?.voidTok ?? null) !== (waiting?.voidTok ?? null) || atHead.hash !== cur.hash) { await this.dropHold(hold); return out(409, { error: 'superseded' }) }\n", to: '' },
  { name: 'F1b: the reset link kept once its reset is queued', file: 'roster.js',
    from: "      await s.delete('resetTok') // a reset under way", to: '      // a reset under way' },
  // F2: an ended link says how it ended
  { name: 'F2: a link whose change took effect is not remembered', file: 'roster.js', from: "      await this.ended(p.voidTok, 'late', now)\n", to: '' },
  { name: 'F2: a set-aside removal\'s link is not remembered at the reset', file: 'roster.js',
    from: "      if (p.parked) await this.ended(p.parked.voidTok, 'late', now, 'reset')\n", to: '' },
  { name: 'F2: a cancel does not mark its link used', file: 'roster.js',
    from: "        await this.ended(p.voidTok, 'used', now)\n        // G4b; for a deletion whatever the asker's kind (D-A1)\n        const until", to: "        // G4b; for a deletion whatever the asker's kind (D-A1)\n        const until" },
  { name: 'F2: a Remove does not mark its link used', file: 'roster.js',
    from: "      await this.ended(p.voidTok, 'used', now)\n      await this.dropHold(hold)", to: '      await this.dropHold(hold)' },
  { name: 'F2: an undo does not mark its link used', file: 'roster.js', from: "        await this.ended(r.voidTok, 'used', now)\n", to: '' },
  { name: 'F2: a reset does not mark the change it cancelled', file: 'roster.js', from: "        await this.ended(there.voidTok, 'preempted', now)\n", to: '' },
  { name: 'F2: every ended link kept', file: 'roster.js', from: "    await s.put('ended', list.slice(-ROSTER_LIMITS.endedKeep))", to: "    await s.put('ended', list)" },
  { name: 'F2: an ended link answers unknown', file: 'roster.js',
    from: "        return e ? out(409, e) : out(400, { error: 'invalid' })", to: "        return out(400, { error: 'invalid' })" },
  // C3: G4a survives a reset
  { name: 'C3: a reset cancels a waiting removal', file: 'roster.js',
    from: "      const setAside = waiting && waiting.kind === 'removal' ? waiting : null", to: '      const setAside = null' },
  { name: 'C3: the undo link ignores a set-aside removal', file: 'roster.js',
    from: "      const parked = p && p.kind === 'reset' && p.parked && typeof p.parked.voidTok === 'string' && same(p.parked.voidTok, th) ? p.parked : null",
    to: '      const parked = null' },
  { name: 'C3: the reset not asked again after an undo', file: 'roster.js',
    from: "          await s.put('pend', { ...reset, ros: again.ros, hash: again.hash, requestedAt: now, ripensAt: resetAt, firstRequestedAt: p.firstRequestedAt ?? p.requestedAt })",
    to: "          await s.put('pend', reset)" },
  { name: 'C3: a stopped reset drops the set-aside removal', file: 'roster.js',
    from: "        if (back) {\n          await s.put('pend', back)\n          await this.schedule(back.ripensAt)\n        }\n", to: '' },
  { name: 'C3: a stopped reset gives the removal a new time', file: 'roster.js',
    from: "          await s.put('pend', back)", to: "          await s.put('pend', { ...back, ripensAt: now + ROSTER_WAIT_MS })" },
  // the wording security asked for
  { name: 'ruling 1: the stop mail is silent on the change the reset cancelled', file: 'roster.js',
    from: "          ...(kind === 'reset' && p.preempted ? [", to: '          ...(false ? [' },
  { name: 'ruling 1: the reset notice says stopping it changes nothing, whatever it cancelled', file: 'roster.js',
    from: "waiting ? [] : ['Stopping it changes nothing else: your passkeys stay as they are.']", to: "['Stopping it changes nothing else: your passkeys stay as they are.']" },
  { name: 'C6: the k=o notice says "lock you out"', file: 'roster.js',
    from: "so removing it would leave the account with no usable passkey (only a reset gets back in).'", to: "so removing it would lock you out.'" },

  // --- SD5: the incident lever (lever.js, obindex.js, lever.mjs; rows in test-directory-lever.ts) ---
  { name: 'SD5 L1: the window exclusive at t0', file: 'lever.js', from: 'const inWin = (t) => Number.isSafeInteger(t) && t >= a.t0 && t <= a.t1', to: 'const inWin = (t) => Number.isSafeInteger(t) && t > a.t0 && t <= a.t1' },
  { name: 'SD5 L1: the window exclusive at t0 for certificates', file: 'lever.js', from: 'const incident = { from: a.t0, to:', to: 'const incident = { from: a.t0 + 1, to:' },
  { name: 'SD5 L1: the window filter dropped (every ob=1 certificate)', file: 'lever.js', from: "    if (leverCovers({ kind: 'wdev', via: 'passkey', ceremonyAt: rec.ceremonyAt }, { ob: rec.ob }, incident)) hits.push([key, rec])", to: '    if (rec.ob === 1) hits.push([key, rec])' },
  { name: 'SD5 L2: an absent ob revoked (ob !== 0)', file: 'lever.js', from: '{ ob: rec.ob }, incident)', to: '{ ob: rec.ob === 0 ? 0 : 1 }, incident)' },
  { name: 'SD5 LV (1001 F2, A6): the lever keys on the enrolment loggedAt again', file: 'lever.js', from: "ceremonyAt: rec.ceremonyAt }, { ob: rec.ob }", to: "ceremonyAt: rec.loggedAt }, { ob: rec.ob }" },
  { name: 'SD5 984-M1: the enrolment indexed by the directory\'s clock again, not its issue time', file: 'browsers.js', from: '    if (ak) await indexOb(obj.env, a.issued, ak)\n', to: '    if (ak) await indexOb(obj.env, now, ak)\n' },
  { name: 'SD5 L3 (957 N1): standing reads membership only', file: 'browsers.js', from: "  if (rec.revokedAt) return 'revoked'\n", to: '' },
  { name: 'SD5 L4: the lever void suspends the requester (the q path)', file: 'lever.js',
    from: "    await obj.ended(voidable.voidTok, 'incident', now)\n",
    to: "    await obj.ended(voidable.voidTok, 'incident', now)\n    await s.put('head', { ...head, members: head.members.map((m) => (m.pub === voidable.signer ? { ...m, quarantined: true } : m)) })\n" },
  { name: 'SD5 L4: the lever void sets the G4b cooldown', file: 'lever.js',
    from: "    await obj.ended(voidable.voidTok, 'incident', now)\n", to: "    await obj.ended(voidable.voidTok, 'incident', now)\n    await s.put(`cool:${voidable.signer}`, now + 72 * 3_600_000)\n" },
  { name: 'SD5 L4: the rq filter dropped (a reset or an ordinary change voided)', file: 'lever.js', from: "p.rq === HOME_ORIGIN && inWin(p.requestedAt)", to: 'inWin(p.requestedAt)' },
  { name: 'SD5 L5: the revert targets the requester', file: 'lever.js', from: 'target: o.pub, exp:', to: 'target: o.signer, exp:' },
  { name: 'SD5 L5: the cited change left out of the l link', file: 'lever.js',
    from: 'extra: { cited: { prevRos: before.ros, ros: cited.ros, rip: cited.rip, ripSig: cited.ripSig }, incident: rv.id } })', to: 'extra: { incident: rv.id } })' },
  { name: 'SD5 L6: a wrong revert guess burns the real token', file: 'lever.js',
    from: "  const rv = await s.get(`rv:${th}`)\n  if (!rv) {\n", to: "  const rv = await s.get(`rv:${th}`)\n  if (!rv) {\n    for (const k of (await s.list({ prefix: 'rv:' })).keys()) await s.delete(k)\n" },
  { name: 'SD5 L7 (944 F1): the lever void ignores the hold', file: 'lever.js', from: 'const held = voidable ? await obj.held(now) : null', to: 'const held = null' },
  { name: 'SD5 L8: the enrolment indexed after it is stored', file: 'browsers.js',
    from: '    if (ak) await indexOb(obj.env, a.issued, ak)\n', to: '',
    also: [{ from: '    await s.put(`wh:${certHash}`, c.devicePub)\n', to: '    await s.put(`wh:${certHash}`, c.devicePub)\n    if (ak) await indexOb(obj.env, a.issued, ak)\n' }] },
  { name: 'SD5 L8: a failed index write swallowed', file: 'obindex.js', from: "  if (!r.ok) throw new Error(`obindex ${op}: ${r.status}`)\n", to: '' },
  { name: 'SD5 L9: the cursor ignored', file: 'lever.js', from: "let day = m ? m[1] : dayOf(c.t0), after = m?.[2] ?? ''", to: "let day = dayOf(c.t0), after = ''" },
  { name: 'SD5 L9: no done marker (a re-run mails again)', file: 'lever.js', from: '  await s.put(markKey, { certs: [...mailedCerts, ...revoked.map(([k]) => k)], seqs: [...mailedSeqs, ...offers.map((o) => o.seq), ...words.map((w) => w.seq)], at: now })\n', to: '' },
  { name: 'SD5 L10: the nonce not stored', file: 'lever.js',
    from: "  if (c.op !== 'plan' && !(await spendLeverNonce(env, c.nonce, now + LEVER_LIMITS.nonceKeepMs))) return json(403, { error: 'replay' })\n", to: '' },
  { name: 'SD5 L10: an empty LEVER_PUBKEY accepts', file: 'lever.js',
    from: "  if (typeof pub !== 'string' || pub.length === 0) return json(403, { error: 'lever-off' })\n", to: '',
    also: [{ from: 'if (!(await verifyStatementSig(pub, b.sig, b.cmd)))', to: 'if (pub && !(await verifyStatementSig(pub, b.sig, b.cmd)))' }] },
  { name: 'SD5 L10: the Roster takes op lever from the generic call', file: 'roster.js',
    from: "if (new URL(req.url).pathname === '/lever') return", to: "if (new URL(req.url).pathname === '/lever' || a.op === 'lever') return" },
  { name: 'SD5 L11: inc. signed over another from', file: 'obindex.js', from: 'const inc = buildInc({ id, from, to, issuedAt, kid: env.DIR_KID })', to: 'const inc = buildInc({ id, from: from + 1, to, issuedAt, kid: env.DIR_KID })' },
  { name: 'SD5 L11: a closed record issued before its end', file: 'lever.js', from: 'to: c.t1, issuedAt: now })', to: 'to: c.t1, issuedAt: c.t1 - 1 })' },
  { name: 'SD5 L12 (957 C1): an unreadable store read as none', file: 'browsers.js', from: '  const { records: all, vars: signed } = await incidentRecords(env)\n', to: '  const { records: all, vars: signed } = await incidentRecords(env).catch(() => ({ records: [], vars: [] }))\n' },
  { name: 'SD5 D1: the INCIDENT_ENROL refusal removed', file: 'browsers.js', from: "    if (INCIDENT_ENROL === 'refuse' && anyOpen(incidents)) return json(503, { error: 'incident' })\n", to: '' },
  { name: 'SD5 D1: refused on any record, closed ones too', file: 'browsers.js', from: 'const anyOpen = (incidents) => incidents.some((i) => i.to === null)', to: 'const anyOpen = (incidents) => incidents.some(() => true)' },
  { name: "SD5 D1: 'allow' still refuses", file: 'browsers.js', from: "if (INCIDENT_ENROL === 'refuse' && anyOpen(incidents))", to: 'if (anyOpen(incidents))' },
  { name: 'SD5 D1: the challenge not refused', file: 'browsers.js', from: "    if (web && INCIDENT_ENROL === 'refuse' && anyOpen(await incidentsOf(env))) return json(503, { error: 'incident' })\n", to: '' },
  { name: 'SD5 S1: the status gives no reason', file: 'browsers.js', from: "return out(200, st === 'revoked' ? { state: st, ...revokedWhy(rec) } : { state: st })", to: 'return out(200, { state: st })' },
  { name: "SD5 S1: the reason is always 'revoked'", file: 'browsers.js',
    from: "  if (!rec.revokedAt) return { by: 'member' }\n", to: "  return { by: 'revoked' }\n" },
  { name: 'SD5 M1: the incident mail spends the stranger-fillable budget', file: 'lever.js',
    from: "  const sent = await notify(obj.env, address, 'Security incident", to: "  const sent = (await obj.spendSetupBudget(now)) && await notify(obj.env, address, 'Security incident" },
  { name: 'SD5 DR1: the drill touches any host', file: '../lever.mjs', from: '  if (o.drill && !loopback(o.directory)) {', to: '  if (false) {' },
  { name: 'SD5 DR2: apply by default', file: '../lever.mjs', from: '    if (!o.apply) { say(', to: '    if (false) { say(' },
  // --- SD5, security round 1 on #984: rows L13-L16 ---
  { name: 'SD5 984-M1: the done marker by incident id only (a wider re-run skips the account)', file: 'lever.js',
    from: '  const mark = (await s.get(markKey)) ?? null\n', to: '  const mark = (await s.get(markKey)) ?? null\n  if (mark) return out(200, { ...counts, already: 1 })\n' },
  { name: 'SD5 984-M2: a certificate revoked before the lever is skipped', file: 'lever.js',
    from: "    if (rec.revokedBy === 'incident' || !Number.isSafeInteger(rec.ceremonyAt)) continue", to: "    if (rec.revokedBy === 'incident' || rec.revokedAt || !Number.isSafeInteger(rec.ceremonyAt)) continue" },
  { name: 'SD5 984-M2: an earlier revocation loses its time', file: 'lever.js', from: 'revokedAt: rec.revokedAt || now,', to: 'revokedAt: now,' },
  { name: 'SD5 984-M3: check-in reads the incident records before any check', file: 'browsers.js',
    from: "    const incidents = await incidentsOf(env)\n    const r = await roster(v.value.address, 'browserCheckin',", to: "    const r = await roster(v.value.address, 'browserCheckin',",
    also: [{ from: "!(b.pin === undefined || (typeof b.pin === 'string' && b.pin.length <= 64))) return json(400, { error: 'bad-request' })\n",
      to: "!(b.pin === undefined || (typeof b.pin === 'string' && b.pin.length <= 64))) return json(400, { error: 'bad-request' })\n    const incidents = await incidentsOf(env)\n" }] },
  { name: 'SD5 984-S1: the revert last-live guard removed (G4c)', file: 'lever.js', from: "if (!cur.members.some((x) => !x.quarantined && x.pub !== rv.target)) return out(409, { error: 'last-live' })", to: '' },
  { name: 'SD5 984-S2: a revert while another change waits', file: 'lever.js', from: "if (await s.get('pend')) return out(409, { error: 'pending' })", to: '' },
  { name: "SD5 984-S3: a revert ignores another press's hold (F1)", file: 'lever.js', from: "if (await obj.held(now)) return out(409, { error: 'busy' })", to: '' },
  { name: 'SD5 984-S4: the revert link outlives its 30 days', file: 'lever.js', from: 'if (now >= rv.exp) {', to: 'if (false) {' },
  { name: "SD5 984-S7: the lever void writes no F2 'incident' end", file: 'lever.js', from: "await obj.ended(voidable.voidTok, 'incident', now)", to: '' },
  { name: 'SD5 984-S6: an id both stored and in INCIDENTS accepted', file: 'browsers.js', from: "if (all.some((r) => r.id === v.id)) throw new Error('an incident id is published twice')", to: '' },
  { name: "SD5 984-S8: a run from before the record's from", file: 'lever.js', from: 'if (c.t0 < rec.from || c.t1 > now)', to: 'if (c.t1 > now)' },
  { name: 'SD5 984-S9: open with a future t0', file: 'lever.js', from: "if (c.t0 > now) return json(400, { error: 'future' })", to: '' },
  { name: 'SD5 984-S17: signIncident signs a record that ends after it is issued', file: 'obindex.js', from: "if (to !== null && to > issuedAt) throw new Error('an incident record may not end after it is issued')", to: '' },
  { name: 'SD5 984-N3: the mail while open says nothing of the pause', file: 'lever.js', from: "if (a.open === true && INCIDENT_ENROL === 'refuse') {", to: 'if (false) {' },
  { name: 'SD5 984-N4: a void owed to a failed mail forgotten', file: 'lever.js', from: 'const owe = (await s.get(oweKey)) ?? { voids: [] }', to: 'const owe = { voids: [] }' },
  { name: 'SD5 984-N5: the script exits 0 with accounts left', file: '../lever.mjs', from: '(left > 0 ? 3 : 0)', to: '0' },
  // security round 2 on #984: the rows that now hold these lines
  { name: 'SD5 984r2-T10: the mark omits the changes mailed in words', file: 'lever.js', from: ', ...words.map((w) => w.seq)]', to: ']' },
  { name: "SD5 984r2-T8: another incident's mark taken over", file: 'lever.js', from: "    if (rec.revokedBy === 'incident' || !Number.isSafeInteger", to: "    if ((rec.revokedBy === 'incident' && rec.incident === a.id) || !Number.isSafeInteger" },
  { name: 'SD5 984r2-T9: a failed mail keeps the revert tokens it minted', file: 'lever.js', from: '    if (minted.length) await s.delete(minted)\n', to: '' },
  { name: 'SD5 984r2-S11: the revert does not re-check after its mail', file: 'lever.js', from: "if (atHead.hash !== cur.hash || (await s.get('pend')) || !(await s.get(`rv:${th}`))) { await obj.dropHold(hold); return out(409, (await obj.endedAnswer(th, now)) ?? { error: 'superseded' }) }", to: '' },
  { name: 'SD5 984r2-S12: the revert does not check its own hold after its mail', file: 'lever.js', from: "if ((await s.get('hold'))?.id !== hold) return out(409, { error: 'busy' })", to: '' },
  // security round 4 on #984 (N6a): the loopback drill seeds a victim and fails unless the lever acted on it
  { name: 'SD5 984r4-N6a: the drill seeds nothing', file: '../lever.mjs', from: '  const seed = await seedVictim({ fetch: io.fetch, base, now: io.now, key })', to: "  const seed = { ok: true, victim: { address: 'nobody@example.invalid', certHash: 'A'.repeat(43) } }" },
  { name: 'SD5 984r4-N6a: no check that the run revoked and mailed', file: '../lever.mjs', from: '  check(run.totals.accounts >= 1 && run.totals.certificates >= 1 && run.totals.mails >= 1,', to: '  check(true,' },
  { name: 'SD5 984r4-N6a: no voids >= 1 check', file: '../lever.mjs', from: '  check(run.totals.voids >= 1,', to: '  check(true,' },
  { name: "SD5 984r4-N6a: the victim's browser not read back", file: '../lever.mjs', from: "  check(back.cert.state === 'revoked' && back.cert.by === 'incident' && back.cert.incident === id,", to: '  check(true,' },
  { name: "SD5 984r4-N6a: the victim's waiting change not read back", file: '../lever.mjs', from: '  check(back.pending === null,', to: '  check(true,' },
  { name: "SD5 984r4-N6a: the victim's incident mail not read back", file: '../lever.mjs', from: '  check(back.incidentMails === 1,', to: '  check(true,' },
  { name: 'SD5 984r4-N6a: the seeded browser not at bento/home (ob 0)', file: '../drill.mjs', from: '{ text, rq: HOME_ORIGIN, assertion:', to: "{ text, rq: '', assertion:" },
  { name: 'SD5 984r4-N6a: the seeded change not at bento/home (ob 0)', file: '../drill.mjs', from: 'reg: second.register(ch.j.challenge), rq: HOME_ORIGIN }', to: "reg: second.register(ch.j.challenge), rq: '' }" },
  { name: 'SD5 984r4-N6a: the read-back on without DEV', file: 'devdrill.js', from: "  return env.DEV === '1' && env.MAILER === 'log' &&", to: "  return env.MAILER === 'log' &&" },
  { name: 'SD5 984r4-N6a: the read-back on with a real mailer', file: 'devdrill.js', from: "  return env.DEV === '1' && env.MAILER === 'log' &&", to: "  return env.DEV === '1' &&" },
  { name: 'SD5 984r4-N6a: the read-back on for any caller', file: 'devdrill.js', from: " && LOOPBACK_IP.has(req.headers.get('cf-connecting-ip') ?? '')", to: '' },
  { name: 'SD5 984r4-N6a: a logged mail not kept for the read-back', file: 'mail.js', from: '    DEV_MAILS.push({ to: msg.to, kind: msg.kind, body: msg.body })\n', to: '' },
  { name: 'SD5 984r4-N6a: the read-back route not wired', file: 'worker.js', from: '  if (p === DEV_ROUTE) return devRoute(', to: '  if (false) return devRoute(' },
  { name: 'SD5 984r5-M1: the read-back signature not checked', file: 'devdrill.js', from: '  if (!(await verifyStatementSig(pub, b.sig, b.cmd))) return unknown()\n', to: '' },
  { name: 'SD5 984r5-M1: a stale read-back accepted', file: 'devdrill.js', from: '  if (Math.abs(now - c.issuedAt) > SKEW_MS) return unknown()\n', to: '' },
  { name: 'SD5 984r5-M1: a replayed read-back accepted', file: 'devdrill.js', from: '  if (SPENT.has(c.nonce)) return unknown()\n', to: '' },
  { name: 'SD5 984r5-M1: the drill sends its read-back unsigned', file: '../drill.mjs', from: "body: JSON.stringify({ cmd, sig: await signStatement(key, cmd) }) })\n  let j = {}", to: "body: JSON.stringify({ cmd }) })\n  let j = {}" },
  { name: 'SD5 984r5-n1 A1: no cf-connecting-ip read as loopback', file: 'devdrill.js', from: "LOOPBACK_IP.has(req.headers.get('cf-connecting-ip') ?? '')", to: "LOOPBACK_IP.has(req.headers.get('cf-connecting-ip') ?? '127.0.0.1')" },
  { name: 'SD5 984r5-n3: the read-back refuses a missing body as 404', file: 'worker.js', from: "  if (!b) return json(400, { error: 'bad-request' }, headersFor(p))\n  // local development only", to: "  if (!b) return json(p === DEV_ROUTE ? 404 : 400, { error: p === DEV_ROUTE ? 'not-found' : 'bad-request' }, headersFor(p))\n  // local development only" },
  { name: 'SD5 984r5-n1 A4: any incident accepted for the victim', file: '../lever.mjs', from: " && back.cert.incident === id,", to: ',' },
  { name: 'SD5 984r5-n1 A5: a failed roster read is no waiting change', file: '../drill.mjs', from: "    pending: h.status === 200 && has(h.j, 'pending') ? h.j.pending : `unread (status ${h.status})`,", to: '    pending: h.status === 200 ? h.j.pending ?? null : null,' },
  { name: 'SD5 984r5-n1: an answer without pending is no waiting change', file: '../drill.mjs', from: "h.status === 200 && has(h.j, 'pending') ? h.j.pending :", to: 'h.status === 200 ? h.j.pending ?? null :' },
  { name: 'SD5 984r5-n1 A10: a failed status read is read as an answer', file: '../drill.mjs', from: '    cert: st.status === 200 ?', to: '    cert: true ?' },
  { name: 'SD5 984r5-n1: a failed mail read-back counts as one mail', file: '../drill.mjs', from: "filter((x) => x && x.kind === 'incident').length : -1,", to: "filter((x) => x && x.kind === 'incident').length : 1," },
  { name: 'SD5 984r5-n1 A6: the second run may void', file: '../lever.mjs', from: ' && again.totals.voids === 0,', to: ',' },
  { name: 'SD5 984r5-n1 A11: more than one incident mail accepted', file: '../lever.mjs', from: '  check(back.incidentMails === 1,', to: '  check(back.incidentMails >= 1,' },
  { name: 'SD5 984r5-n2 A9: devvars does not check before writing', file: '../lever.mjs', from: '    if (taken.length) {', to: '    if (false) {' },
  { name: 'SD5 984r5-n2: devvars leaves an orphan key', file: '../lever.mjs', from: "      if (wroteKey) await io.unlink(o.key).catch(() => {})", to: '      if (false) await io.unlink(o.key).catch(() => {})' },
  { name: "SD5 984r5-n2: devvars writes .dev.vars over a file", file: '../lever.mjs', from: "join(''), { mode: 0o600, flag: 'wx' })", to: "join(''), { mode: 0o600 })" },
  { name: 'SD5 984r5-n2: devvars writes the drill key over a file', file: '../lever.mjs', from: "JSON.stringify(await crypto.subtle.exportKey('jwk', lev.privateKey)), { mode: 0o600, flag: 'wx' })", to: "JSON.stringify(await crypto.subtle.exportKey('jwk', lev.privateKey)), { mode: 0o600 })" },
  // --- C7 (security's re-run on #952): the post-send re-checks past the hold, and the stopped reset's alarm ---
  { name: 'C7-X13: Remove\'s post-send re-check without its voidTok half', file: 'roster.js',
    from: 'if (!still || still.voidTok !== p.voidTok || atHead.hash !== cur.hash)', to: 'if (!still || atHead.hash !== cur.hash)' },
  { name: 'C7-X3: the reset\'s post-send re-check reverted to its first form', file: 'roster.js',
    from: 'if ((there?.voidTok ?? null) !== (waiting?.voidTok ?? null) || atHead.hash !== cur.hash)', to: "if ((there && there.kind === 'reset') || atHead.hash !== cur.hash)" },
  { name: 'C7-X12: a stopped reset does not bring the restored removal\'s alarm forward', file: 'roster.js',
    from: "          await s.put('pend', back)\n          await this.schedule(back.ripensAt)\n", to: "          await s.put('pend', back)\n" },
  // --- C8: a mailer timeout is not a refusal ---
  { name: 'C8: Remove reports a timed-out send as refused', file: 'roster.js',
    from: "return out(503, { error: sent === 'timeout' ? 'mail-timeout' : 'mail' })", to: "return out(503, { error: 'mail' })" },
  { name: 'C8: the mailer\'s timeout carries no code', file: 'mail.js',
    from: "reject(Object.assign(new Error('mailer timed out'), { code: 'timeout' }))", to: "reject(new Error('mailer timed out'))" },

  // --- SD2: the void page (its own headers; the browser rig has the rest) ---
  { name: 'page: inline script allowed', file: 'voidpage.js', from: `  "script-src 'self'",`, to: `  "script-src 'self' 'unsafe-inline'",` },
  { name: 'page: framing allowed', file: 'voidpage.js', from: `  "frame-ancestors 'none'",\n`, to: '', also: [{ from: "  'x-frame-options': 'DENY',\n", to: '' }] },
  { name: 'page: WebAuthn not turned off', file: 'voidpage.js', from: "  'permissions-policy': 'publickey-credentials-get=(), publickey-credentials-create=()',\n", to: '' },
  { name: 'page: cached', file: 'voidpage.js', from: "  'cache-control': 'no-store',\n", to: "  'cache-control': 'max-age=3600',\n" },
  { name: 'page: Trusted Types not required', file: 'voidpage.js', from: `  "require-trusted-types-for 'script'",\n`, to: '' },
  // --- SD4a: the consent route (consent.js, and the request op's consent-key paths; test-directory-consent.ts) ---
  { name: 'SD4a: ripe means MORE than 72 h (the boundary)', file: 'consent.js', from: 'return t !== undefined && at - t >= ROSTER_WAIT_MS', to: 'return t !== undefined && at - t > ROSTER_WAIT_MS' },
  { name: 'SD4a: any consent key that asks skips the wait', file: 'roster.js', from: 'const waived = !!cosign || (ckAsk && ripeAt(since, signer.pub, now))', to: 'const waived = !!cosign || ckAsk' },
  { name: 'SD4a: the asker\'s ripeness read from its created', file: 'roster.js', from: 'const waived = !!cosign || (ckAsk && ripeAt(since, signer.pub, now))', to: 'const waived = !!cosign || (ckAsk && ripeAt(since, signer.pub, 2 * now - next.created))' },
  { name: 'SD4a: the co-signer\'s ripeness measured at the ripening, not the request', file: 'consent.js', from: "if (!ripeAt(since, co.pub, at)) return no('cosign-unripe')", to: "if (!ripeAt(since, co.pub, at + ROSTER_WAIT_MS)) return no('cosign-unripe')" },
  { name: 'SD4a: the co-sign is not stored in the link', file: 'roster.js', from: '...(p.cosign ? { cosign: p.cosign } : {}), rq: p.rq', to: 'rq: p.rq' },
  { name: 'SD4a: a consent key\'s proof is not stored in the link', file: 'roster.js', from: "...(p.sk === 'ck' ? { sig: p.sig, cns: p.cns } : { credId: p.credId, assertion: p.assertion })", to: '...({ credId: p.credId, assertion: p.assertion })' },
  { name: 'SD4a: the served link drops the co-sign', file: 'consent.js', from: '    if (l.cosign !== undefined) out.cosign = l.cosign\n', to: '' },
  { name: 'SD4a: a void\'s evidence keeps only an assertion', file: 'roster.js', from: "voided: { ros: p.ros, signer: target, ...(p.proof ?? (p.sk === 'ck' ? { sig: p.sig, cns: p.cns } : { assertion: p.assertion })) }", to: 'voided: { ros: p.ros, signer: target, ...(p.proof ?? { assertion: p.assertion }) }' },
  { name: 'SD4a: the requester may co-sign its own change', file: 'consent.js', from: "  if (c.signer === requester) return no('cosign')\n", to: '' },
  { name: 'SD4a: a passkey may co-sign', file: 'consent.js', from: "  if (co.kind !== 'ck') return no('cosign-kind')\n", to: '' },
  { name: 'SD4a: a quarantined key may co-sign', file: 'consent.js', from: "  if (co.quarantined) return no('cosign-quarantined')\n", to: '' },
  { name: 'SD4a: the co-signer looked up in the NEW head', file: 'roster.js', from: 'checkCosign(a.cosign, { head: cur,', to: 'checkCosign(a.cosign, { head: next,' },
  { name: 'SD4a: a co-sign that does not count falls back to the wait', file: 'roster.js', from: "        if (!c.ok) return out(400, { error: c.reason })\n        cosign = c.value", to: '        cosign = c.ok ? c.value : null' },
  { name: 'SD4a: a falsy co-sign is taken as absent', file: 'roster.js', from: '      if (a.cosign !== undefined) {\n        const c = await checkCosign', to: '      if (a.cosign) {\n        const c = await checkCosign' },
  { name: 'SD4a: a co-sign with extra fields accepted', file: 'consent.js', from: "  if (Object.keys(c).some((k) => !['signer', 'cns', 'sig'].includes(k))) return no('cosign')\n", to: '' },
  { name: 'SD4a: the consent is untimed (live and peer checks both)', file: 'consent.js', from: "payloadText: text, docId: null, now: at,", to: "payloadText: text, docId: null, now: 0,",
    also: [{ from: '}, text, nonce, at, { rpId', to: '}, text, nonce, null, { rpId' }] },
  { name: 'SD4a: a quarantined consent key may ask', file: 'roster.js', from: "      if (signer.quarantined) return out(403, { error: 'quarantined' })\n      if (signer.kind !== (ckAsk", to: "      if (signer.quarantined && !ckAsk) return out(403, { error: 'quarantined' })\n      if (signer.kind !== (ckAsk" },
  { name: 'SD4a: cooldown looked up by credential, not key', file: 'roster.js', from: 'const coolUntil = await s.get(`cool:${signer.pub}`)', to: 'const coolUntil = await s.get(`cool:${a.credId}`)' },
  { name: 'SD4a: a co-signed change skips the one-at-a-time rule', file: 'roster.js', from: "      if (await s.get('pend')) return out(409, { error: 'pending' })", to: "      if (await s.get('pend') && a.cosign === undefined) return out(409, { error: 'pending' })" },
  { name: 'SD4a: an immediate change acts on a failed notice', file: 'roster.js', from: '        if (!sent || !mine || atHead.hash', to: '        if (!mine || atHead.hash' },
  { name: 'SD4a: an immediate change takes no hold', file: 'roster.js', from: "const hold = await this.takeHold(now, 'consent')", to: 'const hold = ownNonce()',
    also: [{ from: '        const mine = (await s.get(\'hold\'))?.id === hold\n', to: '        const mine = true\n' }] },
  { name: 'SD4a: the in-effect mail leaves out the roster', file: 'roster.js', from: "          'The passkeys on this account now:',\n          ...(await rosterLines(next.members, records, null)),\n          '',\n          'If you did not ask", to: "          '',\n          'If you did not ask" },
  { name: 'SD4a: the in-effect mail leaves out the co-signer', file: 'roster.js', from: '`It took effect at once because the app key ${await fingerprint(cosign.signer)}, on this account', to: '`It took effect at once because an app key, on this account' },
  { name: 'SD4a X5: never 7 days', file: 'roster.js', from: 'const x5 = !waived &&', to: 'const x5 = false &&' },
  { name: 'SD4a X5: 7 days with or without a consent key', file: 'roster.js', from: "        cur.members.some((m) => m.kind === 'ck' && !m.quarantined && ripeAt(since, m.pub, now))", to: '        true' },
  { name: 'SD4a X5: an unripe consent key stretches the wait', file: 'roster.js', from: "m.kind === 'ck' && !m.quarantined && ripeAt(since, m.pub, now))", to: "m.kind === 'ck' && !m.quarantined)" },
  { name: 'SD4a: the log drops the consent fields', file: 'roster.js', from: "const consentLog = (p) => (p.sk === 'ck' || p.cosign || p.x5", to: 'const consentLog = (p) => (false' },
  { name: 'SD4a: a consent key joins without proving its key', file: 'roster.js', from: "const c = await ckConsent(added[0], a.newKey, a.ros, next.dirNonce, 'roster', now)", to: 'const c = { ok: true }' },
  { name: 'SD4a: a consent key asks with no proof checked', file: 'roster.js', from: "const c = await ckConsent(signer, { cns: a.cns, sig: a.sig }, a.ros, next.dirNonce, 'roster', now)", to: 'const c = { ok: true }' },
  { name: 'SD4a: both kinds of proof at once', file: 'roster.js', from: "      if (ckAsk ? a.assertion !== undefined : a.signer !== undefined || a.cns !== undefined || a.sig !== undefined) return out(400, { error: 'proof' })\n", to: '' },
  { name: 'SD4a: ripeness not read from the chain (every member ripe)', file: 'consent.js', from: '  return new Map(v.value.members.map((m) => [m.pub, m.since]))', to: '  return new Map(v.value.members.map((m) => [m.pub, 0]))' },
  // --- SD4a fix round (security 987): X5 for consent keys, the asker's newKey, the post-mail rechecks, the ck record, key rotation ---
  { name: 'SD4a 987-M1 X5: a consent key added from a browser waits only 72 h', file: 'roster.js',
    from: "const x5 = !waived && change.op === 'add' && how === 'browser' &&", to: "const x5 = !waived && change.op === 'add' && change.kind !== 'ck' && how === 'browser' &&" },
  { name: 'SD4a 987-M2: the added key\'s proof checked against the asking consent key', file: 'roster.js',
    from: 'const c = await ckConsent(added[0], a.newKey,', to: 'const c = await ckConsent(ckAsk ? signer : added[0], a.newKey,' },
  { name: 'SD4a 987-M3: after the notice, neither the hold nor the head rechecked', file: 'roster.js',
    from: "if (!sent || !mine || atHead.hash !== cur.hash || (await s.get('pend'))) {", to: "if (!sent || (await s.get('pend'))) {" },
  { name: 'SD4a 987-M3: after the notice, the head not rechecked', file: 'roster.js',
    from: "if (!sent || !mine || atHead.hash !== cur.hash || (await s.get('pend'))) {", to: "if (!sent || !mine || (await s.get('pend'))) {" },
  { name: 'SD4a 987-M3: after the notice, the hold not rechecked', file: 'roster.js',
    from: "if (!sent || !mine || atHead.hash !== cur.hash || (await s.get('pend'))) {", to: "if (!sent || atHead.hash !== cur.hash || (await s.get('pend'))) {" },
  { name: 'SD4a 987-M3: after the notice, a change queued meanwhile not rechecked', file: 'roster.js',
    from: "if (!sent || !mine || atHead.hash !== cur.hash || (await s.get('pend'))) {", to: "if (!sent || !mine || atHead.hash !== cur.hash) {" },
  { name: 'SD4a 987-N1: a consent key added keeps no record', file: 'roster.js',
    from: "await s.put(`pk:${p.change.pub}`, { kind: 'ck', addedAt: now, how: p.how })", to: 'void 0' },
  { name: 'SD4a 987-M4: the retired directory keys ignored', file: 'consent.js', from: '      keys[kid] = v\n', to: '' },
  { name: 'SD4a 987-M4: the retired keys may name the current kid', file: 'consent.js',
    from: "      if (kid === env.DIR_KID) throw new Error('DIR_RETIRED_KEYS names the current DIR_KID')\n", to: '' },
  { name: 'SD4a 987-M4: a retired key need not be a point', file: 'consent.js',
    from: "      if (!point(v)) throw new Error(`DIR_RETIRED_KEYS ${kid} is not a P-256 point`)\n", to: '' },
  { name: 'SD4a 987-M4: the retired keys need not be an object', file: 'consent.js',
    from: "    if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('DIR_RETIRED_KEYS is not a { kid: key } object')\n", to: '' },
  // --- sign out everywhere (wout.) enabled; security's D-W2 on #962 ---
  { name: 'wout D-W2: no per-account limit', file: 'browsers.js',
    from: "    if (recent.length >= BROWSER_LIMITS.signoutsPerDay) return out(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'wout D-W2: the per-account count never written', file: 'browsers.js',
    from: "    await s.put('signouts', [...recent, now])\n", to: '' },
  { name: 'wout S4: an extra field accepted', file: 'browsers.js',
    from: "parts.length === 4 && parts[0] === 'wout'", to: "parts.length >= 4 && parts[0] === 'wout'" },

  // --- W-live: sign out everywhere through the kernel's verifyWout (browsers.js; rows in test-directory-browsers.ts 4b, 4d) ---
  { name: 'wout S1: refused at the last step again', file: 'browsers.js',
    from: "    await signOutAll(obj, head, { signedAt: v.value.at, now, by: who.pub, origin: h.origin, co: SIGNIN_ORIGIN }, h)\n",
    to: "    return out(501, { error: 'not-implemented' })\n" },
  { name: 'R-W1: answers ok without signing anything out', file: 'browsers.js',
    from: "    await signOutAll(obj, head, { signedAt: v.value.at, now, by: who.pub, origin: h.origin, co: SIGNIN_ORIGIN }, h)\n", to: '' },
  { name: 'wout D-W2: the mail does not name the signer', file: 'browsers.js',
    from: "{ signedAt: v.value.at, now, by: who.pub, origin: h.origin, co: SIGNIN_ORIGIN }", to: "{ signedAt: v.value.at, now, by: '', origin: h.origin, co: SIGNIN_ORIGIN }" },
  { name: 'R-W2: the old hand check instead of the kernel', file: 'browsers.js',
    from: "    const v = await verifyWout(a.text, who.pub, { assertion: { authenticatorData: as.authenticatorData, clientDataJSON: as.clientDataJSON, signature: as.signature } }, {\n      roster: chain.value, challenge: a.challenge, challengeAt: a.issued, spend: () => true, rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], now,\n    })\n    if (!v.ok) return out(...woutRefusal(v.reason))\n",
    to: "    if (Number(a.text.split('.')[2]) !== a.issued) return out(400, { error: 'nonce' })\n    const v = await verifyAssertion({ authenticatorData: as.authenticatorData, clientDataJSON: as.clientDataJSON, signature: as.signature }, {\n      publicKey: who.pub, challenge: await statementChallenge(a.text), rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: who.rec.signCount,\n    })\n    if (!v.ok) return out(400, { error: `assertion-${v.reason}` })\n    v.value.at = a.issued\n" },
  { name: 'R-W3: the challenge not spent (the kernel is told it spends)', file: 'browsers.js',
    from: "    // spent here, first: the kernel is then told it spends (one verifier, no second check beside it)\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: '' },
  { name: 'R-W3: the kernel handed the async spend (a Promise is always truthy)', file: 'browsers.js',
    from: "    // spent here, first: the kernel is then told it spends (one verifier, no second check beside it)\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: '',
    also: [{ from: 'challengeAt: a.issued, spend: () => true,', to: 'challengeAt: a.issued, spend: () => spend(),' }] },
  { name: 'R-W3: spent only once the kernel accepted it', file: 'browsers.js',
    from: "    // spent here, first: the kernel is then told it spends (one verifier, no second check beside it)\n    if (!(await spend())) return out(400, { error: 'nonce' })\n", to: '',
    also: [{ from: "    if (!v.ok) return out(...woutRefusal(v.reason))\n", to: "    if (!v.ok) return out(...woutRefusal(v.reason))\n    if (!(await spend())) return out(400, { error: 'nonce' })\n" }] },
  { name: 'R-W4: the text\'s own time trusted', file: 'browsers.js', from: 'challengeAt: a.issued, spend', to: "challengeAt: Number(a.text.split('.')[2]), spend" },
  { name: 'R-W4: the time checked before the challenge is spent', file: 'browsers.js',
    from: "    // spent here, first: the kernel is then told it spends (one verifier, no second check beside it)\n    if (!(await spend())) return out(400, { error: 'nonce' })\n",
    to: "    if (Number(a.text.split('.')[2]) !== a.issued) return out(400, { error: 'nonce' })\n    if (!(await spend())) return out(400, { error: 'nonce' })\n" },
  { name: 'R-W5: no monotonic counter check (the kernel compares none)', file: 'browsers.js',
    from: "    if ((count !== 0 || who.rec.signCount !== 0) && count <= who.rec.signCount) return out(400, { error: 'assertion-sign-count' })\n", to: '' },
  { name: 'R-W5: a counter of 0 refused even over 0', file: 'browsers.js',
    from: "(count !== 0 || who.rec.signCount !== 0) && count <= who.rec.signCount", to: 'count <= who.rec.signCount' },
  { name: 'R-W5: the counter never stored', file: 'browsers.js',
    from: "    if (!(await storeCount(s, who.pub, who.rec.signCount, count))) return out(400, { error: 'assertion-sign-count' })\n", to: '' },
  { name: 'R-W6: the counter put over whatever is there', file: 'browsers.js',
    from: "    if (!(await storeCount(s, who.pub, who.rec.signCount, count))) return out(400, { error: 'assertion-sign-count' })\n",
    to: "    await s.put(`pk:${who.pub}`, { ...who.rec, signCount: count })\n" },
  { name: 'R-W7: bento/home an origin for a sign-out', file: 'browsers.js', from: 'rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], now,', to: 'rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN, HOME_ORIGIN], now,' },
  { name: 'R-W8: the kernel\'s signer answered 400', file: 'browsers.js', from: "  if (reason === 'signer') return [403, { error: 'not-member' }]", to: "  if (reason === 'signer') return [400, { error: 'signer' }]" },
  { name: 'R-W8: the kernel\'s time refusal not answered nonce', file: 'browsers.js', from: "reason === 'challenge' || reason === 'at') return", to: "reason === 'challenge') return" },
  { name: 'R-W8: the kernel\'s address refusal not answered text', file: 'browsers.js', from: "  if (reason === 'grammar' || reason === 'address') return", to: "  if (reason === 'address') return" },
  { name: 'R-W8: an assertion reason renamed', file: 'browsers.js', from: "reason.startsWith('assertion-')) return [400, { error: reason }]", to: "reason.startsWith('assertion-')) return [400, { error: 'assertion' }]" },
  { name: 'R-W9: the lookup charged after the 404', file: 'browsers.js',
    from: "    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n    const r = await roster(email, 'browserHead', {})\n    if (r.status !== 200) return json(r.status, r.body)\n    const at = Date.now()\n    return json(200, { nonce: await issueChallenge(env.CHALLENGE_KEY, 'signout'",
    to: "    const r = await roster(email, 'browserHead', {})\n    if (r.status !== 200) return json(r.status, r.body)\n    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n    const at = Date.now()\n    return json(200, { nonce: await issueChallenge(env.CHALLENGE_KEY, 'signout'" },
  { name: 'R-W9: a missing address charged', file: 'browsers.js',
    from: "  if (p === WEB_ROUTES.signoutChallenge) {\n    const email = normalize(b.address)\n    if (!email) return json(400, { error: 'bad-address' })\n    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n",
    to: "  if (p === WEB_ROUTES.signoutChallenge) {\n    const email = normalize(b.address)\n    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n    if (!email) return json(400, { error: 'bad-address' })\n" },
  { name: 'R-W10 D-W2: counted before the assertion', file: 'browsers.js',
    from: "    const recent = ((await s.get('signouts')) ?? []).filter((t) => Number.isSafeInteger(t) && t > now - BROWSER_LIMITS.signoutWindowMs)\n    if (recent.length >= BROWSER_LIMITS.signoutsPerDay) return out(429, { error: 'rate-limited' })\n    await s.put('signouts', [...recent, now])\n", to: '',
    also: [{ from: "    const count = signCountOf(as)\n", to: "    const recent = ((await s.get('signouts')) ?? []).filter((t) => Number.isSafeInteger(t) && t > now - BROWSER_LIMITS.signoutWindowMs)\n    if (recent.length >= BROWSER_LIMITS.signoutsPerDay) return out(429, { error: 'rate-limited' })\n    await s.put('signouts', [...recent, now])\n    const count = signCountOf(as)\n" }] },
  { name: 'R-W10 D-W2: one more a day (> for >=)', file: 'browsers.js', from: 'recent.length >= BROWSER_LIMITS.signoutsPerDay', to: 'recent.length > BROWSER_LIMITS.signoutsPerDay' },
  { name: 'R-W10 D-W2: the limit checked after the sign-out', file: 'browsers.js',
    from: "    if (recent.length >= BROWSER_LIMITS.signoutsPerDay) return out(429, { error: 'rate-limited' })\n    await s.put('signouts', [...recent, now])\n    await signOutAll(obj, head, { signedAt: v.value.at, now, by: who.pub, origin: h.origin, co: SIGNIN_ORIGIN }, h)\n",
    to: "    await signOutAll(obj, head, { signedAt: v.value.at, now, by: who.pub, origin: h.origin, co: SIGNIN_ORIGIN }, h)\n    if (recent.length >= BROWSER_LIMITS.signoutsPerDay) return out(429, { error: 'rate-limited' })\n    await s.put('signouts', [...recent, now])\n" },
  { name: 'R-W11: the answer\'s signedAt is the acceptance time', file: 'browsers.js', from: "    return out(200, { ok: true, at: now, signedAt: v.value.at })", to: "    return out(200, { ok: true, at: now, signedAt: now })" },
  { name: 'R-W12: a ceremony issued at the cut-off itself finishes', file: 'browsers.js', from: '    if (so !== undefined && a.issued <= so) return out(403', to: '    if (so !== undefined && a.issued < so) return out(403' },
  { name: 'R-W13: no assertion shape check', file: 'browsers.js',
    from: "    const as = a.assertion\n    if (!assertionShape(as)) return out(400, { error: 'assertion' })\n    const who = await liveMember(s, head, as.id)\n    if (who.error) return out(403, { error: who.error })\n    const count",
    to: "    const as = a.assertion\n    const who = await liveMember(s, head, as?.id)\n    if (who.error) return out(403, { error: who.error })\n    const count" },
  { name: 'R-W13: a counter that does not read let through', file: 'browsers.js', from: "    if (count === null) return out(400, { error: 'assertion' })\n", to: '' },
  { name: 'D7: the sign-out reads the head without ripening', file: 'browsers.js',
    from: "    if (!(await spend())) return out(400, { error: 'nonce' })\n    await obj.ripen(now)\n    const head = await s.get('head')\n    if (!head) return out(404, { error: 'not-found' })\n    const as = a.assertion\n    if (!assertionShape(as)) return out(400, { error: 'assertion' })\n    const who",
    to: "    if (!(await spend())) return out(400, { error: 'nonce' })\n    const head = await s.get('head')\n    if (!head) return out(404, { error: 'not-found' })\n    const as = a.assertion\n    if (!assertionShape(as)) return out(400, { error: 'assertion' })\n    const who" },

  // --- retiring a browser key (retire.js + its hooks in browsers.js; rows in test-directory-browsers.ts 4c) ---
  { name: 'wret R1: a renewal never looks at the retirement', file: 'browsers.js',
    from: "  return st !== 'revoked' && (await retiredAt(s, pub)) !== null ? 'retired' : st", to: '  return st' },
  { name: 'wret R13: status reports a retirement as revoked', file: 'browsers.js',
    from: "(await retiredAt(s, pub)) !== null ? 'retired' : st", to: "(await retiredAt(s, pub)) !== null ? 'revoked' : st" },
  { name: 'wret P1: a retirement masks a revocation', file: 'browsers.js',
    from: "  return st !== 'revoked' && (await retiredAt(s, pub)) !== null ? 'retired' : st", to: "  return (await retiredAt(s, pub)) !== null ? 'retired' : st" },
  { name: 'wret R12: enrolment checks only the certificate, not the retirement', file: 'browsers.js',
    from: "if ((await s.get(`wd:${c.devicePub}`)) || (await retiredAt(s, c.devicePub)) !== null) return", to: 'if (await s.get(`wd:${c.devicePub}`)) return' },
  { name: 'wret R12: the sweep deletes the retirement too', file: 'browsers.js',
    from: "dead.push(key, `wh:${rec.certHash}`)", to: "dead.push(key, `wh:${rec.certHash}`, `rt:${key.slice(3)}`)" },
  { name: 'wret R12: a swept retired key reads unknown', file: 'browsers.js',
    from: "error: (await retiredAt(s, a.devicePub)) !== null ? 'retired' : 'unknown'", to: "error: 'unknown'" },
  { name: 'wret R11 (D-W1): any retirement at the address refuses a ceremony', file: 'browsers.js',
    from: "if ((await s.get(`wd:${c.devicePub}`)) || (await retiredAt(s, c.devicePub)) !== null) return", to: "if ((await s.get(`wd:${c.devicePub}`)) || (await s.list({ prefix: 'rt:' })).size) return" },
  { name: 'wret R10: a retirement challenge accepted at a renewal', file: 'browsers.js',
    from: "    if (a.aud !== 'home') return out(400, { error: 'nonce' }) // an enrolment's challenge, used up here", to: "    if (a.aud === 'web') return out(400, { error: 'nonce' })" },
  { name: 'wret R10: no audience of its own (opened as any)', file: 'retire.js',
    from: "  if (a.aud !== 'retire') return out(400, { error: 'nonce' })", to: '' },
  { name: 'wret R10: the challenge sealed for a renewal', file: 'retire.js',
    from: "issueChallenge(env.CHALLENGE_KEY, 'retire', scope, Date.now())", to: "issueChallenge(env.CHALLENGE_KEY, 'home', scope, Date.now())",
    also: [{ from: "  if (a.aud !== 'retire') return out(400, { error: 'nonce' })", to: "  if (a.aud !== 'home') return out(400, { error: 'nonce' })" }] },
  { name: 'wret R7: the signature not checked (a grammar-only split)', file: 'retire.js',
    from: '  const v = await verifyWret(b.wret, b.sig)',
    to: "  const [, oldPub, nf, af, dirNonce] = b.wret.split('.'); const v = { ok: b.wret.startsWith('wret.'), value: { oldPub, newPub: nf || null, address: Buffer.from(af ?? '', 'base64url').toString(), dirNonce } }" },
  { name: 'wret R8: a refused signature spends the challenge', file: 'retire.js',
    from: "  if (!v.ok) return json(400, { error: 'wret' })",
    to: "  if (!v.ok) { const [, , , af, n] = b.wret.split('.'); const ad = Buffer.from(af ?? '', 'base64url').toString(); const c = await openBrowser(await addressKey(ad), n); if (c) await roster(ad, 'browserRetire', { oldPub: '', nonce: c.nonce, issued: c.issued, aud: c.aud }); return json(400, { error: 'wret' }) }" },
  { name: 'wret: the successor form accepted', file: 'retire.js', from: "  if (v.value.newPub !== null) return json(400, { error: 'successor' })\n", to: '' },
  { name: 'wret R9: the op never spends', file: 'retire.js', from: "  if (!(await spend())) return out(400, { error: 'nonce' })\n", to: '' },
  { name: 'wret R5/R6: any key retired (no enrolled-browser check)', file: 'retire.js',
    from: "  if (typeof a.oldPub !== 'string' || !(await s.get(`wd:${a.oldPub}`))) return out(403, { error: 'unknown' })\n", to: '' },
  { name: 'wret R5: written before the check', file: 'retire.js',
    from: "  if (typeof a.oldPub !== 'string' || !(await s.get(`wd:${a.oldPub}`))) return out(403, { error: 'unknown' })\n  await s.put(`rt:${a.oldPub}`, { retiredAt: now })\n",
    to: "  await s.put(`rt:${a.oldPub}`, { retiredAt: now })\n  if (typeof a.oldPub !== 'string' || !(await s.get(`wd:${a.oldPub}`))) return out(403, { error: 'unknown' })\n" },
  { name: 'wret: a repeat retirement writes again', file: 'retire.js', from: '  if (was !== null) return out(200, { ok: true, retiredAt: was })\n', to: '' },
  { name: 'wret R16: not logged', file: 'retire.js', from: "  await obj.log({ k: 'wret', at: now, pub: a.oldPub, successor: '', os: h.origin, rq: '' })\n", to: '' },
  { name: 'wret R13: the certificate marked revoked too', file: 'retire.js',
    from: '  await s.put(`rt:${a.oldPub}`, { retiredAt: now })\n', to: '  await s.put(`rt:${a.oldPub}`, { retiredAt: now })\n  await s.put(`wd:${a.oldPub}`, { ...(await s.get(`wd:${a.oldPub}`)), revokedAt: now })\n' },
  { name: 'wret R13: the address is mailed', file: 'retire.js',
    from: "  return out(200, { ok: true, retiredAt: now })\n}", to: "  await h.notify((await s.get('head')) ? 'x@example.com' : '', 'A browser key was retired', ['x'])\n  return out(200, { ok: true, retiredAt: now })\n}" },
  { name: 'wret R15: the routes answer CORS to the sign-in host', file: 'browsers.js',
    from: '  if (path.startsWith(WEB_ROUTES.prefix)) return SIGNIN_ORIGIN', to: "  if (path.startsWith(WEB_ROUTES.prefix) || path.startsWith('/v1/home/retire')) return SIGNIN_ORIGIN" },
  { name: 'wret R15: the challenge not charged a lookup', file: 'retire.js',
    from: "    if (!(await ledger(ip, 'lookup'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'wret R15: the challenge not limited per address', file: 'retire.js',
    from: "    if (!(await ledger(`${ip}\\n${scope}`, 'challengeAddrRetire'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'wret M1 (957 C2): the retirement counted before the challenge opens', file: 'retire.js',
    from: "  const ch = await openBrowser(scope, v.value.dirNonce)\n  if (!ch) return json(400, { error: 'nonce' })\n  // counted once the signature verifies and the challenge is ours, per IP per address (as a check-in is)\n  if (!(await ledger(`${ip}\\n${scope}`, 'retire'))) return json(429, { error: 'rate-limited' })\n",
    to: "  if (!(await ledger(`${ip}\\n${scope}`, 'retire'))) return json(429, { error: 'rate-limited' })\n  const ch = await openBrowser(scope, v.value.dirNonce)\n  if (!ch) return json(400, { error: 'nonce' })\n" },
  { name: 'wret R15: the retirement not limited per address', file: 'retire.js',
    from: "  if (!(await ledger(`${ip}\\n${scope}`, 'retire'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  // --- every chain check reads the chain as a peer does (consent.js chainOpts, linkOut), so a consent-key account signs out and stops a reset ---
  { name: 'chain-reads: the sign-out reads the chain without the consent rp', file: 'browsers.js',
    from: "verifyRosterChain(await chainFrom(s), chainOpts(obj.env, now))", to: "verifyRosterChain(await chainFrom(s), { ...chainOpts(obj.env, now), consentRp: undefined })" },
  { name: 'chain-reads: the reset stop reads the chain without the consent rp', file: 'roster.js',
    from: "verifyRosterChain(await this.storedChain(), chainOpts(this.env, now))", to: "verifyRosterChain(await this.storedChain(), { ...chainOpts(this.env, now), consentRp: undefined })" },
  { name: 'chain-reads: the reset stop\'s chain drops a consent key\'s proof', file: 'roster.js',
    from: "    return [...(await this.state.storage.list({ prefix: 'link:' })).values()].map(linkOut)\n",
    to: "    return [...(await this.state.storage.list({ prefix: 'link:' })).values()].map((l) => ({ ...linkOut(l), cns: undefined, sig: undefined }))\n" },  // --- the roster log's account index (vrf.js, ECVRF-P256-SHA256-TAI) ---
  { name: 'rlog idx: a plain hash of the address, not the VRF output', file: 'vrf.js',
    from: '  return { idx: await proofToHash(pi), pi }', to: '  return { idx: await sha256(addressAlpha(normalized)), pi }' },
  { name: 'vrf: s >= q accepted (decode_proof step 8)', file: 'vrf.js', from: '  if (s >= Q) return null\n', to: '' },
  { name: 'vrf: the challenge never compared', file: 'vrf.js',
    from: '  return c2 === D.c ? gammaToHash(D.Gamma) : null', to: '  return gammaToHash(D.Gamma)' },
  { name: 'vrf: the RFC 6979 nonce takes h_string unhashed', file: 'vrf.js',
    from: '  const h1 = await sha256(hString)', to: '  const h1 = hString.subarray(1)' },  // --- the roster log object (rosterlog.js) ---
  { name: 'rlog grammar: an unknown leaf type accepted', file: 'rosterlog.js', from: "export const LEAF_TYPES = 'gqrvdi'", to: "export const LEAF_TYPES = 'gqrvdix'" },
  { name: 'rlog grammar: t1 > t2 accepted', file: 'rosterlog.js', from: '  if (t2 !== null && t1 > t2) return null\n', to: '' },
  { name: 'rlog: append writes a g leaf', file: 'rosterlog.js', from: "  if (L.T === 'g') return json(400, { error: 'genesis' })\n", to: '' },
  { name: 'rlog: the backdating check removed', file: 'rosterlog.js', from: "    if (L.at < Math.max(cpAt, now) - LOG_LIMITS.SKEW_MS) return json(409, { error: 'backdated' })\n", to: '' },
  { name: 'rlog: backdating judged against the last checkpoint only (an idle log takes any time since)', file: 'rosterlog.js', from: 'if (L.at < Math.max(cpAt, now) - LOG_LIMITS.SKEW_MS)', to: 'if (L.at < cpAt - LOG_LIMITS.SKEW_MS)' },
  { name: 'rlog: backdating judged against now only (a clock moved back lowers the bar)', file: 'rosterlog.js', from: 'if (L.at < Math.max(cpAt, now) - LOG_LIMITS.SKEW_MS)', to: 'if (L.at < now - LOG_LIMITS.SKEW_MS)' },
  { name: 'rlog: the floor check removed from append', file: 'rosterlog.js', from: "  if (L.t1 < cfg.floor || (L.t2 !== null && L.t2 < cfg.floor)) return json(400, { error: 'floor' })\n", to: '' },
  { name: 'rlog: the future check removed', file: 'rosterlog.js', from: "  if (L.at > now + LOG_LIMITS.SKEW_MS || L.t1 > now + LOG_LIMITS.SKEW_MS) return json(400, { error: 'future' })\n", to: '' },
  { name: 'rlog: the genesis drift check removed', file: 'rosterlog.js', from: "    if (!ok) { console.log('roster log: the configuration no longer matches the genesis leaf'); return false }\n", to: '' },
  { name: 'rlog: node hashes without the 0x01 prefix', file: 'rosterlog.js', from: 'export async function nodeHash(l, r) { return sha256(cat([0x01], l, r)) }', to: 'export async function nodeHash(l, r) { return sha256(cat(l, r)) }' },
  { name: 'rlog: a witness outage holds back the self-signed checkpoint', file: 'rosterlog.js', from: "    await s.put('cp:latest', note)\n", to: '' },
  { name: 'rlog: witness cosignatures kept unverified', file: 'rosterlog.js',
    from: "      if (await crypto.subtle.verify({ name: 'Ed25519' }, key, raw.subarray(12), enc.encode(cosignedMessage(secs, body)))) out += line + '\\n'",
    to: "      out += line + '\\n'" },
  { name: 'rlog: no retry after a witness 409', file: 'rosterlog.js', from: '{ old = Number(text.trim()); continue }', to: '{ return \'\' }' },
  { name: 'rlog: a missing witness list refused (it must be allowed)', file: 'rosterlog.js', from: "JSON.parse(env.LOG_WITNESSES ?? '[]')", to: 'JSON.parse(env.LOG_WITNESSES)' },
  { name: 'rlog routes: a POST reaches the log route', file: 'worker.js', from: "  if (req.method !== 'GET' || (p !== LOG_ROUTES.checkpoint", to: "  if ((req.method !== 'GET' && req.method !== 'POST') || (p !== LOG_ROUTES.checkpoint" },
  { name: 'rlog routes: any /v1/log path answers the latest checkpoint', file: 'worker.js', from: "(p !== LOG_ROUTES.checkpoint && p !== LOG_ROUTES.info && !archived)", to: "(p !== LOG_ROUTES.info && !archived && !p.startsWith(LOG_ROUTES.prefix))" },
  { name: 'rlog routes: the checkpoint served without CORS', file: 'worker.js', from: "headers: { ...ANY, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'max-age=60' }", to: "headers: { ...BASE, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'max-age=60' }" },
  { name: 'rlog routes: an info op that lists the leaves', file: 'rosterlog.js', from: "genesis: await this.state.storage.get('genesis') })", to: "genesis: await this.state.storage.get('genesis'), leaves: [...(await this.state.storage.list({ prefix: 'leaf:' })).values()] })" },
  { name: 'rlog routes: a log failure passed through with its reason', file: 'worker.js', from: "    if (r.status !== 200) return json(500, { error: 'log' }) // a failure is never kept\n", to: "    if (r.status !== 200) return json(500, await r.json())\n" },
  { name: 'rlog routes: every public read reaches the log object (no read kept)', file: 'worker.js', from: '  if (!hit || hit.until <= now) {\n    if (!(await ledger(', to: '  if (true) {\n    if (!(await ledger(' },
  { name: 'rlog routes: a kept read never lapses', file: 'worker.js', from: '  if (!hit || hit.until <= now) {\n    if (!(await ledger(', to: '  if (!hit) {\n    if (!(await ledger(' },
  { name: 'rlog routes: a read that is not kept is not charged per IP', file: 'worker.js', from: "    if (!(await ledger(env, ip, 'logRead'))) return json(429, { error: 'rate-limited' })\n", to: '' },
  { name: 'rlog routes: only an archived size is charged per IP', file: 'worker.js', from: "    if (!(await ledger(env, ip, 'logRead')))", to: "    if (archived && !(await ledger(env, ip, 'logRead')))" },
  { name: 'rlog routes: readers share one call in flight', file: 'worker.js', from: "    const r = await env.ROSTER_LOG.get(env.ROSTER_LOG.idFromName('log')).fetch('https://log/op', { method: 'POST', body: JSON.stringify(ask) })\n",
    to: "    env.sharedRead ??= env.ROSTER_LOG.get(env.ROSTER_LOG.idFromName('log')).fetch('https://log/op', { method: 'POST', body: JSON.stringify(ask) }).finally(() => { delete env.sharedRead })\n    const r = (await env.sharedRead).clone()\n" },
  { name: 'rlog routes: an archived checkpoint kept a day (its later cosignatures missing)', file: 'worker.js', from: '    hit = { until: now + LOG_READS.ttlMs, b: await r.json() }\n', to: '    hit = { until: now + (archived ? DAY : LOG_READS.ttlMs), b: await r.json() }\n' },
  // --- the minimum countersign date (floor.js; the rdel. signer's mutant is in test-directory-deletion-mutants.ts) ---
  { name: 'floor: > where >= (a time exactly at the floor refused)', file: 'floor.js', from: 'if (!Number.isSafeInteger(t) || t < f)', to: 'if (!Number.isSafeInteger(t) || t <= f)' },
  { name: 'floor: never throws', file: 'floor.js', from: "  for (const t of times) if (!Number.isSafeInteger(t) || t < f) throw new Error('a countersigned time before MIN_COUNTERSIGN_AT')\n", to: '' },
  { name: 'floor: a missing MIN_COUNTERSIGN_AT reads as 0 (fail open)', file: 'floor.js', from: "  if (!Number.isSafeInteger(n)) throw new Error('MIN_COUNTERSIGN_AT is not configured')\n", to: '  if (!Number.isSafeInteger(n)) return 0\n' },
  { name: 'floor: the rip. countersign skips it', file: 'roster.js', from: '  floor(env, r.requestedAt, r.ripenedAt)\n', to: '' },
  { name: 'floor: the watt. countersign skips it', file: 'browsers.js', from: '  floor(env, now, expires, ...(m === 0 ? [] : [m]))\n', to: '' },
  { name: 'floor: the inc. signer skips it', file: 'obindex.js', from: '  floor(env, from, issuedAt, ...(to === null ? [] : [to]))\n', to: '' },
  { name: 'floor: the inc. signer skips its end', file: 'obindex.js', from: '  floor(env, from, issuedAt, ...(to === null ? [] : [to]))\n', to: '  floor(env, from, issuedAt)\n' },
  // --- log before countersign; request, void and incident leaves (rosterlog.js accountLeaf, roster.js, lever.js, obindex.js) ---
  { name: 'rlog: a ripening leaf\'s failure swallowed (countersigned without the log)', file: 'roster.js',
    from: "      await accountLeaf(this.env, this.state, h.value.address, 'r', requestedAt, ripenedAt, rip, first)\n", to: "      await accountLeaf(this.env, this.state, h.value.address, 'r', requestedAt, ripenedAt, rip, first).catch(() => null)\n" },
  { name: 'rlog: the leaf salt omitted', file: 'rosterlog.js', from: '  const salt = await leafSalt(b64uDec(ls), payload)\n', to: '  const salt = new Uint8Array(0)\n' },
  { name: 'rlog: a retry makes a second ripening time', file: 'roster.js',
    from: '    const ripenedAt = reuse ? kept.ripenedAt : now\n', to: '    const ripenedAt = now\n' },
  { name: 'rlog: a log outage at ripening takes the op down', file: 'roster.js',
    from: "      if (!(e instanceof LogError)) throw e\n      this.logRetry = now + 60_000", to: "      throw e\n      this.logRetry = now + 60_000" },
  { name: 'rlog: a log outage at ripening retries in a tight loop', file: 'roster.js', from: 'h ? h.until : 0, this.logRetry ?? 0))', to: 'h ? h.until : 0))' },
  { name: 'rlog: a member request logged after its notice', file: 'roster.js',
    from: "      try {\n        await this.logLeaf('q', next.address, p.requestedAt, p.ripensAt, `member.${await sha256b64u(p.ros)}`)\n      } catch (e) {",
    to: "      if (false) try {\n        await this.logLeaf('q', next.address, p.requestedAt, p.ripensAt, `member.${await sha256b64u(p.ros)}`)\n      } catch (e) {",
    also: [{ from: "      await s.put('pend', { ...p, mailed: true })\n      await this.schedule(p.ripensAt)\n", to: "      await s.put('pend', { ...p, mailed: true })\n      await this.logLeaf('q', next.address, p.requestedAt, p.ripensAt, `member.${await sha256b64u(p.ros)}`)\n      await this.schedule(p.ripensAt)\n" }] },
  { name: 'rlog: a reset request not logged', file: 'roster.js', from: "        await this.logLeaf('q', a.address, now, resetAt, `reset.${await sha256b64u(ros)}`)\n", to: '' },
  { name: 'rlog: Remove\'s queued removal not logged', file: 'roster.js', from: "        await this.logLeaf('q', address, now, removesAt, `removal.${await sha256b64u(xRos)}`)\n", to: '' },
  { name: 'rlog: a cancel not logged', file: 'roster.js', from: "        await this.tryLogLeaf('v', address, now, null, `cancel.${p.hash ?? await sha256b64u(p.ros)}`)\n", to: '' },
  { name: 'rlog: an incident record signed without its i leaf', file: 'obindex.js', from: "  await publicLeaf(env, 'i', issuedAt, inc)\n", to: '' },
  // --- the fix round on #1035/#1036/#1046 (security's review of the roster log) ---
  { name: 'rlog fix: countersign before append (a rip. signed the log never took)', file: 'roster.js',
    from: "    await s.put('logged', { hash, ripenedAt })\n", to: "    await s.put('logged', { hash, ripenedAt })\n    await countersign(this.env, rip)\n" },
  { name: 'rlog fix: a refused ripening keeps its time for the retry', file: 'roster.js', from: "      if (e instanceof LogError && !e.unreachable) await s.delete('logged')\n", to: '' },
  { name: 'rlog fix: a kept ripening time reused whatever its age', file: 'roster.js', from: ' && now - kept.ripenedAt <= LOG_LIMITS.SKEW_MS\n', to: '\n' },
  { name: 'rlog fix: the kept ripening time outlives a stopped change', file: 'roster.js', from: "    await s.delete('logged') // the change is over, so the ripening time kept for its retry (link) is too\n", to: '' },
  { name: 'rlog fix: the append leaves the account gate open', file: 'rosterlog.js', from: 'await closed(state, () => appendLeaf(env, leaf))', to: 'await appendLeaf(env, leaf)' },
  { name: 'rlog fix: the append runs ungated when the gate cannot be closed', file: 'rosterlog.js', from: "throw new LogError('no blockConcurrencyWhile')", to: 'return f()' },
  { name: 'rlog fix: a log that never answers keeps the gate closed', file: 'rosterlog.js', from: 'await Promise.race([f(), late])', to: 'await Promise.race([f(), late.catch(() => new Promise(() => {}))])' },
  { name: 'rlog fix: the append error thrown inside the gate (resets the object)', file: 'rosterlog.js', from: ' catch (e) { r = { e } } finally { clearTimeout(t) }', to: ' finally { clearTimeout(t) }' },
  { name: 'rlog fix: another log key name is not drift', file: 'rosterlog.js', from: " && (await s.get('vkey')) === cfg.vkey", to: '' },
  { name: 'rlog fix: a witness time is unbounded', file: 'rosterlog.js', from: 'if (Math.abs(Number(secs) * 1000 - Date.now()) > LOG_LIMITS.SKEW_MS) continue', to: 'if (false) continue' },
  { name: 'rlog fix: a witness time is bounded ahead of now only', file: 'rosterlog.js', from: 'if (Math.abs(Number(secs) * 1000 - Date.now()) > LOG_LIMITS.SKEW_MS) continue', to: 'if (Number(secs) * 1000 - Date.now() > LOG_LIMITS.SKEW_MS) continue' },
  { name: 'rlog fix: a second first answer replaces a variable record', file: 'obindex.js', from: '      if (had && had.from === a.rec.from && had.to === a.rec.to && had.kid === a.rec.kid) return out(200, { rec: had })\n', to: '' },
  { name: 'rlog fix: an undo while the log is down answers 500', file: 'roster.js',
    from: "          head = await this.link(uRos, { auth: 'u', cause: cur.hash, requestedAt: now, now, kind: 'undo' })\n        } catch (e) {\n          if (!(e instanceof LogError)) throw e\n          return out(503, { error: 'mail' })",
    to: "          head = await this.link(uRos, { auth: 'u', cause: cur.hash, requestedAt: now, now, kind: 'undo' })\n        } catch (e) {\n          throw e" },
  { name: 'rlog fix: the reset an undo queues again logged best effort', file: 'roster.js', from: "          if (again) await this.logLeaf('q', address, now, again.resetAt, `reset.${again.hash}`)", to: "          if (again) await this.tryLogLeaf('q', address, now, again.resetAt, `reset.${again.hash}`)" },
  { name: 'rlog fix: a reset request logged after its notice', file: 'roster.js',
    from: "      try {\n        await this.logLeaf('q', a.address, now, resetAt, `reset.${await sha256b64u(ros)}`)\n      } catch (e) {",
    to: "      if (false) try {\n        await this.logLeaf('q', a.address, now, resetAt, `reset.${await sha256b64u(ros)}`)\n      } catch (e) {",
    also: [{ from: "        return out(503, { error: 'mail' }) // no notice, no reset: the notice is how it is stopped (D1)\n      }\n", to: "        return out(503, { error: 'mail' }) // no notice, no reset: the notice is how it is stopped (D1)\n      }\n      await this.logLeaf('q', a.address, now, resetAt, `reset.${await sha256b64u(ros)}`)\n" }] },
  { name: 'rlog fix: a revert\'s queued removal not logged', file: 'lever.js', from: "    await obj.logLeaf('q', address, now, removesAt, `revert.${await sha256b64u(xRos)}`)\n", to: '' },
  { name: 'rlog fix: a revert\'s queued removal logged after its notice', file: 'lever.js',
    from: "  try {\n    await obj.logLeaf('q', address, now, removesAt, `revert.${await sha256b64u(xRos)}`)\n  } catch (e) {",
    to: "  if (false) try {\n    await obj.logLeaf('q', address, now, removesAt, `revert.${await sha256b64u(xRos)}`)\n  } catch (e) {",
    also: [{ from: "  if (!sent) {\n    await obj.dropHold(hold)\n    return out(503, { error: 'mail' })\n  }\n", to: "  if (!sent) {\n    await obj.dropHold(hold)\n    return out(503, { error: 'mail' })\n  }\n  await obj.logLeaf('q', address, now, removesAt, `revert.${await sha256b64u(xRos)}`)\n" }] },
  { name: 'rlog fix: the index ignores the account generation (a new account at the address relinks)', file: 'vrf.js', from: "  return new TextEncoder().encode(ADDR_PREFIX + normalized + '\\n' + gen)", to: '  return new TextEncoder().encode(ADDR_PREFIX + normalized)' },
  { name: 'rlog fix: a cached index kept across a new chain', file: 'rosterlog.js', from: "  if (!v || v.pub !== k.pub || (first && v.gen !== first)) {", to: '  if (!v || v.pub !== k.pub) {' },
  { name: 'rlog fix: a variable incident record re-issued on every answer', file: 'browsers.js', from: '  if (kept && kept.from === x.from && kept.to === x.to && kept.kid === env.DIR_KID) return kept\n', to: '' },
  { name: 'rlog fix: an edited variable window served from its old copy', file: 'browsers.js', from: 'if (kept && kept.from === x.from && kept.to === x.to && kept.kid === env.DIR_KID) return kept', to: 'if (kept) return kept' },
  { name: 'rlog fix: a variable record issued at its own past times again', file: 'browsers.js', from: '  const rec = await signIncident(env, { ...x, issuedAt: now })\n', to: '  const rec = await signIncident(env, { ...x, issuedAt: x.to ?? x.from })\n' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
// @ts-ignore: a .mjs helper
const { pool } = await import('./lib/mutant-guard.mjs')
anchors('scripts/test-directory-mutants.ts', MUTANTS.flatMap((m) => [m, ...(m.also ?? [])].map((e, i) => ({ name: i ? `${m.name} (also ${i})` : m.name, edits: [{ file: `server/directory/src/${m.file}`, from: e.from, to: e.to }] }))))

function tree(): string {
  const d = mkdtempSync(join(tmpdir(), 'directory-mutant-'))
  for (const p of TREE) cpSync(join(root, p), join(d, p), { recursive: true })
  for (const f of [...RIGS, ...RIG_IMPORTS]) { mkdirSync(dirname(join(d, 'scripts', f)), { recursive: true }); cpSync(join(root, 'scripts', f), join(d, 'scripts', f)) }
  return d
}
/** One rig in a tree, to its end or 120 s (then killed: no count line, so a crash). */
function rig(d: string, f: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [join(d, 'scripts', f)])
    let stdout = '', stderr = ''
    c.stdout.on('data', (x) => { stdout += x })
    c.stderr.on('data', (x) => { stderr += x })
    const t = setTimeout(() => c.kill('SIGKILL'), 120_000)
    c.on('close', () => { clearTimeout(t); resolve({ stdout, stderr }) })
  })
}
/**
 * Run the rigs in a tree, side by side (each its own process and copy of the
 * clock, so they cannot disturb each other: the job outgrew 30 minutes run one
 * after another). A rig with no count line crashed, and proves nothing.
 */
async function run(d: string, rigs: string[] = RIGS) {
  // side by side, but within check.mjs's shared limit: each rig beyond the first holds a slot
  const rs = await pool(rigs, rigs.length, (f: string) => rig(d, f))
  return rigs.map((f, i) => {
    const r = rs[i]
    const m = /^(\d+) passed, (\d+) failed$/m.exec(r.stdout)
    // a crash proves nothing, so say where it happened
    if (!m) console.log(`        ${f} crashed: ${(r.stderr || '').split('\n').filter((l) => /Error|at file:/.test(l)).slice(0, 2).join(' | ').slice(0, 300)}`)
    return { f, passed: m ? Number(m[1]) : null, failed: m ? Number(m[2]) : null }
  })
}

// Which rig to try FIRST for a mutant, by the file it edits. A mutant is killed
// when any row of any rig goes red; when the first rig does not kill it, the
// others run too, so the verdict is the same as running all three, and a mutant
// killed by its own file's rig skips the rest. (A file map alone was measured
// and is not enough: four browsers.js mutants are caught only by
// test-directory-roster.ts and one roster.js mutant only by
// test-directory-browsers.ts.) test-directory-roster.ts (2.4 s, 672 rows) is
// most of a mutant's time; files not listed try every rig at once.
const JUDGED_BY: Record<string, string[]> = {
  'roster.js': ['test-directory-roster.ts'],
  'browsers.js': ['test-directory-browsers.ts'],
  'retire.js': ['test-directory-browsers.ts'],
  'vrf.js': ['test-directory-log.ts'],
  'rosterlog.js': ['test-directory-log.ts'],
  'floor.js': ['test-directory-log.ts', 'test-directory-roster.ts'],
}
for (const rs of Object.values(JUDGED_BY)) for (const f of rs) if (!RIGS.includes(f)) throw new Error(`JUDGED_BY names ${f}, which is not one of this suite's rigs`)

// --shard k/n runs the mutants whose index is k-1 modulo n, so n shards together run every one exactly once
const args = process.argv.slice(2)
const si = args.indexOf('--shard')
const shard = si >= 0 ? /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(args[si + 1] ?? '') : null
if (si >= 0 && (!shard || Number(shard[1]) > Number(shard[2]))) { console.log(`--shard wants k/n with 1 <= k <= n, not ${args[si + 1]}`); process.exit(1) }
const only = args.filter((a, i) => si < 0 || (i !== si && i !== si + 1))[0] // without --shard, si + 1 is 0: never drop the name
const named = only ? MUTANTS.filter((m) => m.name.includes(only)) : MUTANTS
const chosen = shard ? named.filter((_, i) => i % Number(shard[2]) === Number(shard[1]) - 1) : named
console.log(`\n${chosen.length} mutants${shard ? ` (shard ${shard[1]} of ${shard[2]}, of ${named.length})` : ''}: every one must fail a row`)
// the release check reruns only what changed (scripts/lib/mutant-scope.mjs; off by hand)
// @ts-ignore: a .mjs helper
const { mutantScope } = await import('./lib/mutant-scope.mjs')
const scope = await mutantScope({ suite: 'scripts/test-directory-mutants.ts', rigs: RIGS.map((f) => `scripts/${f}`) })
const plan = chosen.map((m) => ({ m, d: scope.decide(m, [`server/directory/src/${m.file}`]) }))
for (const { m, d } of plan) if (d.skip) scope.notRerun(m.name, d.why)
if (plan.some((p) => !p.d.skip)) {
  console.log('positive control: the unmutated copy passes the rig')
  ok(RIG_IMPORTS.includes('check-id-hosting.mjs') && RIG_IMPORTS.includes(join('lib', 'id-hosting-rules.mjs')), `the copy carries the rigs' script imports, found by walking them (${RIG_IMPORTS.join(', ')})`)
  {
    const d = tree()
    for (const r of await run(d)) ok(r.failed === 0 && (r.passed ?? 0) > 0, `${r.f}: ${r.passed} passed, ${r.failed} failed`)
    rmSync(d, { recursive: true, force: true })
  }
}
for (const { m, d: dec } of plan) {
  if (dec.skip) continue
  const d = tree()
  const p = join(d, 'server/directory/src', m.file)
  const src = readFileSync(p, 'utf8')
  const edits: Edit[] = [m, ...(m.also ?? [])]
  const ns = edits.map((e) => src.split(e.from).length - 1)
  const n = ns.every((x) => x === 1) ? 1 : 0
  ok(n === 1, `applies exactly once: ${m.name} (found ${ns.join(', ')})`)
  if (n === 1) {
    writeFileSync(p, edits.reduce((t, e) => t.replace(e.from, () => e.to), src))
    const first = JUDGED_BY[m.file] ?? RIGS
    let rs = await run(d, first)
    // not killed by its own file's rig: the other rigs judge it too
    if (!(rs.every((r) => r.failed !== null) && rs.some((r) => r.failed! > 0)) && first.length < RIGS.length) rs = [...rs, ...await run(d, RIGS.filter((f) => !first.includes(f)))]
    scope.record(dec, rs.every((r) => r.failed !== null) && rs.some((r) => r.failed! > 0))
    ok(rs.every((r) => r.failed !== null) && rs.some((r) => r.failed! > 0), `killed: ${m.name} (${rs.map((r) => `${r.f} ${r.failed === null ? 'CRASHED' : `${r.failed} failed`}`).join(', ')})`)
  }
  rmSync(d, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (scope.summary()) console.log(scope.summary())
process.exit(failures ? 1 : 0)
