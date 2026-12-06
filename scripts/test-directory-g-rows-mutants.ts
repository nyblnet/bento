#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for scripts/test-directory-g-rows.ts: security's option-G rows
// on the real directory.
//
//   node scripts/test-directory-g-rows-mutants.ts [name filter]
//
// Each mutant breaks the guard one row depends on, in a COPY of the tree, and
// the rig must then report that ROW red (a failure in some other row is not a
// kill: the row named is the one that claims the guard). The unmutated copy
// must pass first (positive control, its count printed); every edit must apply
// to exactly one place, so a refactor that moves the code turns this rig red
// instead of passing vacuously; and a rig that crashes or prints no count is
// not a kill. Two mutants run side by side.

import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RIG = 'test-directory-g-rows.ts'
const TREE = ['kernel/src', 'server/directory/src']
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

type Edit = { file: string; from: string; to: string }
type Mutant = { name: string; rows: string[]; edits: Edit[] }
const ROSTER = 'server/directory/src/roster.js', BROWSERS = 'server/directory/src/browsers.js', LEVER = 'server/directory/src/lever.js'
const DELETION = 'server/directory/src/deletion.js'
const WORKER = 'server/directory/src/worker.js', PASSKEY = 'server/directory/src/passkey.js', VOIDPAGE = 'server/directory/src/voidpage.js'
const KROSTER = 'kernel/src/roster.ts', KDEVICES = 'kernel/src/devices.ts'
const m = (name: string, rows: string[], ...edits: Edit[]): Mutant => ({ name, rows, edits })

const MUTANTS: Mutant[] = [
  // R1: the wait, and the void that stops it
  m('R1 a change takes effect at once (no 72 h wait)', ['R1'],
    { file: ROSTER, from: 'ripensAt: now + (x5 ? X5_WAIT_MS : ROSTER_WAIT_MS)', to: 'ripensAt: now + 1' }),
  m('R1 Cancel answers done but leaves the change waiting', ['R1'],
    { file: ROSTER, from: "        await s.delete('pend')\n        // C3: a stopped reset puts back", to: "        // C3: a stopped reset puts back" }),
  // R1-burn: today's freeze route counted wrong tokens and killed the real one at five
  m('R1-burn five wrong tokens burn the real void link', ['R1-burn'],
    { file: ROSTER, from: "        const e = await this.endedAnswer(th, now)\n        return e ? out(409, e) : out(400, { error: 'invalid' })\n      }\n      const kind = parked",
      to: "        if (p && typeof p.voidTok === 'string') { const w = (p.wrong ?? 0) + 1; await s.put('pend', { ...p, wrong: w, ...(w >= 5 ? { voidTok: 'burnt' } : {}) }) }\n        const e = await this.endedAnswer(th, now)\n        return e ? out(409, e) : out(400, { error: 'invalid' })\n      }\n      const kind = parked" }),
  // R8b: G4 (Remove queues the requester's removal) and G4b (Cancel's cooldown)
  m('R8b Remove suspends the requester but queues no removal', ['R8b'],
    { file: ROSTER, from: "      await s.put('pend', {\n        kind: 'removal', ros: xRos, hash: await sha256b64u(xRos), change: { op: 'remove', pub: target }, cause: qHash,\n        requestedAt: now, ripensAt: removesAt, mailed: true, voidTok: ut.h, voidKind: 'u',\n      })\n", to: '' }),
  m('R8b no cooldown after a Cancel', ['R8b'],
    { file: ROSTER, from: "      if (coolUntil && coolUntil > now) return out(403, { error: 'cooldown', until: coolUntil })\n", to: '' }),
  // R8c: G4c, G4a, and a cooldown that stops only requests
  m('R8c Remove offered and accepted for the only live member', ['R8c'],
    { file: ROSTER, from: "const vk = cur.members.some((m) => !m.quarantined && m.pub !== signer.pub) ? 'c' : 'o'", to: "const vk = 'c'" },
    { file: ROSTER, from: "      if (!cur.members.some((m) => !m.quarantined && m.pub !== target)) return out(400, { error: 'choice' }) // never lock the person out (G4c)\n", to: '' }),
  m('R8c the suspension offers no undo', ['R8c'], { file: ROSTER, from: "kind === 'removal' ? ['undo']", to: "kind === 'removal' ? []" }),
  m('R8c a cooldown also stops the passkey certifying a browser', ['R8c'],
    { file: BROWSERS, from: "    if (!m || m.kind !== 'pk' || m.quarantined) return out(403, { error: 'signer' })\n", to: "    if (!m || m.kind !== 'pk' || m.quarantined || ((await s.get(`cool:${pub}`)) ?? 0) > now) return out(403, { error: 'signer' })\n" }),
  // REV: the lever's revert names the ADDED passkey
  m('REV the revert suspends the passkey that asked', ['REV'], { file: LEVER, from: 'target: o.pub, exp:', to: 'target: o.signer, exp:' }),
  // R-cs: G2, countersign only at ripening
  m('R-cs the request is countersigned at once (as the model\'s design first read)', ['R-cs'],
    { file: ROSTER, from: 'return out(202, { ros: a.ros, requestedAt: now, ripensAt: p.ripensAt })',
      to: "return out(202, { ros: a.ros, requestedAt: now, ripensAt: p.ripensAt, ...(await (async (rip) => ({ rip, ripSig: await countersign(this.env, rip) }))(ripText(this.env, { rosHash: p.hash, requestedAt: now, ripenedAt: p.ripensAt, auth: 'm', cause: null }))) })" }),
  // R1-adel, R1-burn-adel, R-cs-adel: the same three for a staged deletion (deletion.js and the shared void op)
  m('R1-adel a deletion is carried out at once (no 72 h wait)', ['R1-adel'],
    { file: DELETION, from: 'requestedAt: now, ripensAt: now + DELETE_WAIT_MS,', to: 'requestedAt: now, ripensAt: now + 1,' },
    { file: DELETION, from: ' || now < p.ripensAt || now - p.requestedAt < DELETE_WAIT_MS) return false', to: ') return false' }),
  m('R1-adel Cancel answers done but leaves the deletion waiting', ['R1-adel'],
    { file: ROSTER, from: "        await s.delete('pend')\n        // C3: a stopped reset puts back", to: "        if (kind !== 'deletion') await s.delete('pend')\n        // C3: a stopped reset puts back" }),
  m('R1-burn-adel five wrong tokens burn a deletion\'s void link', ['R1-burn-adel'],
    { file: ROSTER, from: "        const e = await this.endedAnswer(th, now)\n        return e ? out(409, e) : out(400, { error: 'invalid' })\n      }\n      const kind = parked",
      to: "        if (p && p.kind === 'deletion' && typeof p.voidTok === 'string') { const w = (p.wrong ?? 0) + 1; await s.put('pend', { ...p, wrong: w, ...(w >= 5 ? { voidTok: 'burnt' } : {}) }) }\n        const e = await this.endedAnswer(th, now)\n        return e ? out(409, e) : out(400, { error: 'invalid' })\n      }\n      const kind = parked" }),
  m('R-cs-adel the deletion record is signed and stored at request', ['R-cs-adel'],
    { file: DELETION, from: '    return out(202, { requestedAt: now, ripensAt: p.ripensAt })',
      to: "    await s.put('rdel', await signRecord(obj.env, { accountName: b64uEnc(await accountNameOf(address)), lastHeadHash: cur.hash, lastSeq: cur.seq, requestedAt: now, deletedAt: p.ripensAt, by: 'm' }))\n    return out(202, { requestedAt: now, ripensAt: p.ripensAt })" }),
  // R-dev2: G1
  m('R-dev2 a passkey-made dev2. is countersigned', ['R-dev2'],
    { file: BROWSERS, from: "!b.text.startsWith('wdev.')", to: "!/^(wdev|dev2)\\./.test(b.text)" },
    { file: BROWSERS, from: "    if (!c.ok || c.value.kind !== 'wdev' || c.value.via !== 'passkey') return json(400, { error: 'text' })", to: "    if (!c.ok || c.value.via !== 'passkey') return json(400, { error: 'text' })" },
    { file: BROWSERS, from: "    if (!p.ok || p.value.kind !== 'wdev' || p.value.via !== 'passkey') return out(400, { error: 'text' })", to: "    if (!p.ok || p.value.via !== 'passkey') return out(400, { error: 'text' })" }),
  m('R-dev2 a browser enrolment at bento/home\'s request is countersigned ob 0', ['R-dev2'],
    { file: BROWSERS, from: '    const ob = a.rq === HOME_ORIGIN ? 1 : 0\n', to: '    const ob = 0\n' }),
  m('R-dev2 the kernel tiers a passkey-made dev2. native', ['R-dev2'],
    { file: KDEVICES, from: "return cert.kind === 'dev2' && cert.via === 'ck' ? 'native' : 'passkey'", to: "return cert.kind === 'dev2' ? 'native' : 'passkey'" }),
  // R11 / R11-mbx: G5, one rule seen from both sides; the kernel's vrs. verifier holds the same rule as a second door
  m('R11 a member may stop a reset in the account\'s first 14 days (both doors)', ['R11'],
    { file: ROSTER, from: "      if (first - createdAt < ROSTER_LIMITS.newAccountMs) return out(403, { error: 'new-account' })\n", to: '' },
    { file: KROSTER, from: "  if (opts.resetRequestedAt - ro.createdAt < NEW_ACCOUNT_MS) return no('new-account')\n", to: '' }),
  m('R11-mbx no member may stop a reset at all', ['R11-mbx'],
    { file: ROSTER, from: 'if (first - createdAt < ROSTER_LIMITS.newAccountMs)', to: 'if (true)' }),
  // R2 / R3: retirement and the 7-day cap
  m('R2 a retired key still renews', ['R2'],
    { file: BROWSERS, from: 'const st = await standingOf(s, a.devicePub, rec, now)', to: 'const st = await standing(s, rec, now)' }),
  m('R2 no 7-day cap on renewals', ['R2', 'R3'],
    { file: BROWSERS, from: "  if (now >= rec.ceremonyAt + CEREMONY_CAP_MS) return 'cap'\n", to: '' },
    { file: BROWSERS, from: 'const expires = Math.min(now + WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)', to: 'const expires = now + WATT_MAX_MS' }),
  // R4: the lever's window
  m('R4 the lever revokes every certificate, in its window or not', ['R4'],
    { file: LEVER, from: "    if (leverCovers({ kind: 'wdev', via: 'passkey', ceremonyAt: rec.ceremonyAt }, { ob: rec.ob }, incident)) hits.push([key, rec])", to: '    hits.push([key, rec])' }),
  m('R4 the lever leaves the waiting change', ['R4'],
    { file: LEVER, from: "const voidable = p && (p.kind ?? 'member') === 'member' && p.rq === HOME_ORIGIN && inWin(p.requestedAt) ? p : null", to: 'const voidable = null' }),
  // R5: the assertion is the whole authority
  m('R5 an enrolment\'s assertion accepted from another origin', ['R5'],
    { file: BROWSERS, from: 'rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN], storedSignCount: rec?.signCount,', to: "rpId: PASSKEY.rpId, origins: [SIGNIN_ORIGIN, 'https://evil.example'], storedSignCount: rec?.signCount," }),
  m('R5 a roster request\'s failed assertion is not refused', ['R5'],
    { file: ROSTER, from: '        if (!v.ok) return out(400, { error: `assertion-${v.reason}` })\n', to: '' }),
  // R6: the closed origin list, and nothing at /.well-known/webauthn
  m('R6 bento/home becomes a ceremony origin', ['R6'],
    { file: PASSKEY, from: "    [SIGNIN_ORIGIN]: 'browser',\n", to: "    [SIGNIN_ORIGIN]: 'browser',\n    'https://home.bento.page': 'browser',\n" }),
  m('R6 /.well-known/webauthn served', ['R6'],
    { file: WORKER, from: "  if (req.method !== 'POST') return json(404, { error: 'not-found' }, headersFor(p))",
      to: "  if (p === '/.well-known/webauthn') return json(200, { origins: ['https://home.bento.page'] }, headersFor(p))\n  if (req.method !== 'POST') return json(404, { error: 'not-found' }, headersFor(p))" }),
  // R10: the void page's headers, and a link that works once
  m('R10 the void page allows inline script', ['R10'], { file: VOIDPAGE, from: `  "script-src 'self'",`, to: `  "script-src 'self' 'unsafe-inline'",` }),
  m('R10 the void page may be framed', ['R10'],
    { file: VOIDPAGE, from: `  "frame-ancestors 'none'",\n`, to: '' },
    { file: VOIDPAGE, from: "  'x-frame-options': 'DENY',\n", to: '' }),
  m('R10 a used link is forgotten (a replay reads as unknown)', ['R10'],
    { file: ROSTER, from: "        await this.ended(p.voidTok, 'used', now)\n        // G4b; for a deletion whatever the asker's kind (D-A1)\n        const until = kind === 'member'", to: "        // G4b; for a deletion whatever the asker's kind (D-A1)\n        const until = kind === 'member'" }),
  // P-wdev, P-ck, P-del: a reset starts a new period; a deletion leaves nothing for a new account at the address
  m('P-wdev a key re-added by a reset keeps the certificates it made before (no member-since check)', ['P-wdev'],
    { file: BROWSERS, from: " || pk.addedAt > rec.ceremonyAt) return 'revoked'", to: ") return 'revoked'" }),
  m('P-wdev a reset keeps the old passkeys\' records and a check-in reads the record, not the head', ['P-wdev'],
    { file: ROSTER, from: '      // every member before the reset is gone, and with them their cooldowns\n      for (const m of was.members) {', to: '      // every member before the reset is gone, and with them their cooldowns\n      for (const m of []) {' },
    { file: BROWSERS, from: "  if (!m || m.kind !== 'pk' || m.quarantined) return 'revoked'", to: "  if (m && (m.kind !== 'pk' || m.quarantined)) return 'revoked'" }),
  m('P-wdev a peer judges the signer by the head the certificate names, not the members after the reset', ['P-wdev'],
    { file: KDEVICES, from: '  const cur = ro.members.find((m) => m.pub === proof.signer)\n', to: '  const cur = inH as typeof ro.members[number]\n' }),
  m('P-wdev a watt renewed during the wait lives past 24 h', ['P-wdev'],
    { file: BROWSERS, from: 'const expires = Math.min(now + WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)', to: 'const expires = Math.min(now + 2 * WATT_MAX_MS, ceremonyAt + CEREMONY_CAP_MS)' }),
  m('P-ck a reset\'s head carries the consent keys over', ['P-ck'],
    { file: ROSTER, from: "const fresh = [{ kind: 'pk', pub: reg.value.pub, quarantined: false }]", to: "const fresh = [...cur.members.filter((x) => x.kind === 'ck'), { kind: 'pk', pub: reg.value.pub, quarantined: false }]" }),
  m('P-del a deletion keeps the browser keys and the ended void links', ['P-del'],
    { file: DELETION, from: '.filter((k) => !keep.has(k))', to: ".filter((k) => !keep.has(k) && !k.startsWith('wd:') && k !== 'ended')" }),
  m('P-del a deletion record left at the address refuses the new account\'s browser check-ins', ['P-del'],
    { file: BROWSERS, from: "    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined\n    if (!rec) {\n      // D-A4",
      to: "    { const dd = await deletionRecord(s); if (dd) return out(403, { error: 'deleted', deleted: dd }) }\n    const rec = typeof a.devicePub === 'string' ? await s.get(`wd:${a.devicePub}`) : undefined\n    if (!rec) {\n      // D-A4" }),
]

// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-directory-g-rows-mutants.ts', MUTANTS.map((x) => ({ name: x.name, edits: x.edits })))

function tree(): string {
  const d = mkdtempSync(join(tmpdir(), 'directory-g-rows-mutant-'))
  for (const p of TREE) cpSync(join(root, p), join(d, p), { recursive: true })
  mkdirSync(join(d, 'scripts'), { recursive: true })
  cpSync(join(root, 'scripts', RIG), join(d, 'scripts', RIG))
  // the roster-log env every directory rig spreads in (scripts/lib/directory-log-env.mjs)
  mkdirSync(join(d, 'scripts', 'lib'), { recursive: true }); cpSync(join(root, 'scripts/lib/directory-log-env.mjs'), join(d, 'scripts/lib/directory-log-env.mjs'))
  return d
}
type Run = { passed: number; failed: number; red: Set<string> }
/** The rig in a tree, to its end or 120 s (then killed: no count line, so a crash). */
function run(d: string): Promise<Run | null> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [join(d, 'scripts', RIG)])
    let out = '', err = ''
    c.stdout.on('data', (x) => { out += x })
    c.stderr.on('data', (x) => { err += x })
    const t = setTimeout(() => c.kill('SIGKILL'), 120_000)
    c.on('close', () => {
      clearTimeout(t)
      const mm = /^g-rows: (\d+) pass, (\d+) fail$/m.exec(out)
      if (!mm) console.log(`    (crash) ${err.split('\n').filter((l) => /Error|at /.test(l)).slice(0, 4).join(' | ')}`)
      const red = new Set([...out.matchAll(/^FAIL \[([A-Za-z0-9-]+)\]/gm)].map((x) => x[1]))
      resolve(mm ? { passed: Number(mm[1]), failed: Number(mm[2]), red } : null)
    })
  })
}
/** Apply a mutant's edits to a fresh tree: null when an edit does not apply exactly once. */
function mutate(mu: Mutant): string | null {
  const d = tree()
  for (const e of mu.edits) {
    const f = join(d, e.file)
    const src = readFileSync(f, 'utf8')
    const n = src.split(e.from).length - 1
    if (n !== 1) { ok(false, `${mu.name}: an edit applies exactly once in ${e.file} (found ${n})`); rmSync(d, { recursive: true, force: true }); return null }
    writeFileSync(f, src.replace(e.from, () => e.to))
  }
  return d
}

const filter = process.argv[2]
// a name that came out empty (an unset variable) must not select every mutant
if (filter !== undefined && !filter.trim()) { console.log('an empty mutant name: give a name, or no argument at all for every mutant'); process.exit(1) }
const chosen = filter ? MUTANTS.filter((x) => x.name.includes(filter)) : MUTANTS
if (filter && !chosen.length) { console.log(`no mutant matches "${filter}"`); process.exit(1) }
ok(new Set(MUTANTS.map((x) => x.name)).size === MUTANTS.length, `mutant names are unique (${MUTANTS.length})`)
{
  // every row the rig runs has at least one mutant here
  const rigRows = [...readFileSync(join(root, 'scripts', RIG), 'utf8').matchAll(/row\('([A-Za-z0-9-]+)'/g)].map((x) => x[1])
  const covered = new Set(MUTANTS.flatMap((x) => x.rows))
  const bare = [...new Set(rigRows)].filter((r) => !covered.has(r))
  ok(bare.length === 0, `every row of the rig has a mutant (${bare.length ? `none for ${bare}` : `${new Set(rigRows).size} rows`})`)
}

// positive control: the unmutated copy passes, with its count
{
  const d = tree()
  const r = await run(d)
  rmSync(d, { recursive: true, force: true })
  ok(!!r && r.failed === 0 && r.passed > 50, `positive control: the unmutated copy passes (${r ? `${r.passed} pass, ${r.failed} fail` : 'no count'})`)
}

console.log(`\n${chosen.length} mutants: each must turn its own row red`)
let killed = 0
const queue = [...chosen]
async function worker() {
  for (let mu = queue.shift(); mu; mu = queue.shift()) {
    const d = mutate(mu)
    if (!d) continue
    const r = await run(d)
    rmSync(d, { recursive: true, force: true })
    const kill = !!r && mu.rows.every((x) => r.red.has(x))
    if (kill) killed++
    ok(kill, `${mu.name}: ${mu.rows.join(' + ')} red (${r ? `red rows: ${[...r.red].join(', ') || 'none'}; ${r.failed} checks failed` : 'the rig crashed: no count, not a kill'})`)
  }
}
await Promise.all([worker(), worker()])
console.log(`\n${killed}/${chosen.length} mutants killed; ${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
