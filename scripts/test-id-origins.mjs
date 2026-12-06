#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * bento/id's origins are ONE set: scripts/lib/id-origins.mjs. This rig pins
 * every other copy to it, and to the kernel's roster rules (ROSTER_RP_ID,
 * ROSTER_WEB_ORIGINS).
 *
 *   node scripts/test-id-origins.mjs              # the checkout
 *   node scripts/test-id-origins.mjs --root DIR   # another tree
 *
 * Two kinds of copy:
 *   - IMPORTERS (bento/home's library: home/web/src/identity.ts and
 *     home/web/build.mjs) must import the module and write no origin of their
 *     own.
 *   - PINNED literals, where importing is not possible or not wanted: the
 *     sign-in host's static files and worker, the directory worker (AGPL,
 *     deployed alone), the kernel, the release tooling, the hosting rules and
 *     the rigs' stubs. Each named constant must equal the canonical value.
 * Then a sweep: any quoted string in those files that is, in its entirety, an
 * id.bento.page or home.bento.page host or URL must be one of the canonical
 * values (a new constant that drifts is caught even before it has a rule).
 *
 * A copy that is missing, or whose constant cannot be found exactly once, is a
 * FAIL, never a skip: a rule that cannot see its copy has stopped guarding it.
 *
 * Last, the bad inputs: each rule is run once more on a planted bad copy (one
 * file's text changed in memory, or a fake kernel module) and must report it.
 * They are the rules' positive controls: a rule that stopped looking passes the
 * checkout and fails here.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const HERE_ROOT = path.resolve(path.dirname(SELF), '..')
const args = process.argv.slice(2)
const ROOT = args.includes('--root') ? path.resolve(args[args.indexOf('--root') + 1]) : HERE_ROOT
const CANON = 'scripts/lib/id-origins.mjs'

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
/** Each rule below returns its rows as [pass, label]: the checkout's run prints them, a bad input must turn one red. */
const report = (rows) => { for (const [c, m] of rows) ok(c, m) }

// ---- the rules -------------------------------------------------------------------------
// [file, label, regex with ONE capture, canonical key or a function of the canon]
const host = (o) => new URL(o).host
const q = `['"\`]`
const lit = (name) => new RegExp(`(?:export\\s+)?const\\s+${name}(?::[^=]+)?\\s*=\\s*${q}([^'"\`]*)${q}`, 'g')
const PINNED = [
  ['kernel/src/roster.ts', 'ROSTER_RP_ID', lit('ROSTER_RP_ID'), 'RP_ID'],
  ['kernel/src/roster.ts', 'ROSTER_WEB_ORIGINS', /ROSTER_WEB_ORIGINS[^=]*=\s*Object\.freeze\(\[\s*'([^']*)'\s*\]\)/g, 'SIGNIN_ORIGIN'],
  ['scripts/home-web-release.mjs', 'LIBRARY_ORIGIN', lit('LIBRARY_ORIGIN'), 'HOME_ORIGIN'],
  ['scripts/sign-home-web-served.mjs', 'the release library origin', /info\.libraryOrigin !== '([^']*)'/g, 'HOME_ORIGIN'],
  ['scripts/lib/id-hosting-rules.mjs', 'RP', lit('RP'), 'RP_ID'],
  ['scripts/lib/id-hosting-rules.mjs', 'SIGNIN', /export const SIGNIN = (`signin\.\$\{RP\}`)/g, (c) => `\`${host(c.SIGNIN_ORIGIN).replace(`.${c.RP_ID}`, '')}.\${RP}\``],
  ['scripts/lib/id-hosting-rules.mjs', 'HOME', lit('HOME'), (c) => host(c.HOME_ORIGIN)],
  ['scripts/lib/id-hosting-rules.mjs', 'APEX', lit('APEX'), 'APEX'],
  ['scripts/lib/id-web-directory-stub.mjs', 'HOME', lit('HOME'), 'HOME_ORIGIN'],
  ['scripts/lib/id-web-directory-stub.mjs', 'SIGNIN', lit('SIGNIN'), 'SIGNIN_ORIGIN'],
  ['scripts/lib/id-web-directory-stub.mjs', 'the enrol rpId', /rpId: '([^']*)'/g, 'RP_ID'],
  ['scripts/lib/id-signin-directory-stub.mjs', 'SIGNIN_ORIGIN', lit('SIGNIN_ORIGIN'), 'SIGNIN_ORIGIN'],
  ['scripts/lib/id-signin-directory-stub.mjs', 'RP_ID', lit('RP_ID'), 'RP_ID'],
  ['server/signin/public/signin.js', 'HOME', lit('HOME'), 'HOME_ORIGIN'],
  ['server/signin/public/signin.js', 'RP_ID', lit('RP_ID'), 'RP_ID'],
  ['server/signin/public/directory-client.js', 'DIRECTORY', lit('DIRECTORY'), 'DIRECTORY_ORIGIN'],
  ['server/signin/public/account-client.js', 'RP_ID', lit('RP_ID'), 'RP_ID'],
  ['server/signin/src/worker.js', 'DIRECTORY_ORIGIN', lit('DIRECTORY_ORIGIN'), 'DIRECTORY_ORIGIN'],
  ['server/signin/check-hosting.mjs', 'SIGNIN_ORIGIN', lit('SIGNIN_ORIGIN'), 'SIGNIN_ORIGIN'],
  ['server/signin/check-hosting.mjs', 'RP_ORIGIN', lit('RP_ORIGIN'), 'DIRECTORY_ORIGIN'],
  ['server/signin/check-hosting.mjs', 'CONNECT', /export const CONNECT = \[\s*'([^']*)'\s*\]/g, 'DIRECTORY_ORIGIN'],
  ['server/directory/src/passkey.js', 'SIGNIN_ORIGIN', lit('SIGNIN_ORIGIN'), 'SIGNIN_ORIGIN'],
  ['server/directory/src/passkey.js', 'DIRECTORY_ORIGIN', lit('DIRECTORY_ORIGIN'), 'DIRECTORY_ORIGIN'],
  ['server/directory/src/passkey.js', 'HOME_ORIGIN', lit('HOME_ORIGIN'), 'HOME_ORIGIN'],
  ['server/directory/src/passkey.js', 'PASSKEY.rpId', /rpId: '([^']*)'/g, 'RP_ID'],
]
// importers: the module, by these names, and no origin literal of their own
const IMPORTERS = [
  ['home/web/src/identity.ts', /import \* as ID_ORIGINS from '\.\.\/\.\.\/\.\.\/scripts\/lib\/id-origins\.mjs'/,
    [/export const SIGNIN_ORIGIN: string = ID_ORIGINS\.SIGNIN_ORIGIN\n/, /export const DIRECTORY: string = ID_ORIGINS\.DIRECTORY_ORIGIN\n/]],
  ['home/web/build.mjs', /import \{ DIRECTORY_ORIGIN, HOME_ORIGIN \} from '\.\.\/\.\.\/scripts\/lib\/id-origins\.mjs'/,
    [/opt\('library-origin', HOME_ORIGIN\)/, /connect-src \$\{releaseBase\}\$\{identity \? ' ' \+ DIRECTORY_ORIGIN : ''\}/]],
]

const readFrom = (root) => (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8') } catch { return null } }
const read = readFrom(ROOT)
const files = [...new Set([...PINNED.map((r) => r[0]), ...IMPORTERS.map((r) => r[0])])]

// ---- the rules ----------------------------------------------------------------------------
const CANON_KEYS = ['APEX', 'RP_ID', 'DIRECTORY_ORIGIN', 'SIGNIN_ORIGIN', 'HOME_ORIGIN']
function canonRows(C) {
  const isOrigin = (o) => { try { return new URL(o).origin === o && o.startsWith('https://') } catch { return false } }
  return [
    [CANON_KEYS.every((k) => typeof C[k] === 'string' && C[k]) && Object.keys(C).sort().join() === [...CANON_KEYS].sort().join(), `exactly ${CANON_KEYS.join(', ')}, each a string`],
    [['DIRECTORY_ORIGIN', 'SIGNIN_ORIGIN', 'HOME_ORIGIN'].every((k) => isOrigin(C[k])), 'the three origins are https origins (no path, no trailing slash)'],
    [C.DIRECTORY_ORIGIN === `https://${C.RP_ID}`, `the directory is the rp id's own origin (${C.DIRECTORY_ORIGIN})`],
    [host(C.SIGNIN_ORIGIN).endsWith(`.${C.RP_ID}`) && host(C.SIGNIN_ORIGIN) !== C.RP_ID, `the sign-in host is a subdomain of the rp id (${C.SIGNIN_ORIGIN})`],
    [[C.RP_ID, host(C.HOME_ORIGIN)].every((h) => h.endsWith(`.${C.APEX}`)) && !host(C.HOME_ORIGIN).endsWith(`.${C.RP_ID}`),
      `every host sits under ${C.APEX}; home is not under the rp id (it runs no ceremony)`],
  ]
}
function pinnedRows(read, C) {
  const rows = []
  for (const [file, label, re, want] of PINNED) {
    const text = read(file)
    if (text === null) { rows.push([false, `${file} ${label}: the file is MISSING (a copy that cannot be read is a failure, not a skip)`]); continue }
    const m = [...text.matchAll(re)]
    if (m.length !== 1) { rows.push([false, `${file} ${label}: found ${m.length} times (exactly one required)`]); continue }
    const expect = !C ? undefined : typeof want === 'function' ? want(C) : C[want]
    rows.push([m[0][1] === expect, `${file} ${label} = ${m[0][1]}${m[0][1] === expect ? '' : ` (canonical: ${expect})`}`])
  }
  return rows
}
function importerRows(read) {
  const rows = []
  for (const [file, imp, uses] of IMPORTERS) {
    const text = read(file)
    if (text === null) { rows.push([false, `${file}: the file is MISSING (a failure, not a skip)`]); continue }
    rows.push([imp.test(text), `${file} imports ${CANON}`])
    for (const u of uses) rows.push([(text.match(new RegExp(u.source, 'g')) ?? []).length === 1, `${file} uses the module's value: ${u.source.replace(/\\/g, '').slice(0, 70)}`])
    // any id/home host in CODE (comment lines aside), inside a string or not
    const own = text.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).flatMap((l) => l.match(/[a-z0-9.-]*\b(?:id|home)\.bento\.page\S*/g) ?? [])
    rows.push([own.length === 0, `${file} writes no id/home origin literal of its own${own.length ? ` (found ${own.join(', ')})` : ''}`])
  }
  return rows
}
function kernelRows(k, C) {
  return [
    [!!C && k.ROSTER_RP_ID === C.RP_ID, `ROSTER_RP_ID = ${k.ROSTER_RP_ID}`],
    [!!C && Array.isArray(k.ROSTER_WEB_ORIGINS) && k.ROSTER_WEB_ORIGINS.length === 1 && k.ROSTER_WEB_ORIGINS[0] === C.SIGNIN_ORIGIN && Object.isFrozen(k.ROSTER_WEB_ORIGINS),
      `ROSTER_WEB_ORIGINS = ${JSON.stringify(k.ROSTER_WEB_ORIGINS)} (the sign-in host alone, frozen)`],
  ]
}
function sweepRows(read, C) {
  const rows = []
  const allowed = new Set([C.RP_ID, C.DIRECTORY_ORIGIN, C.SIGNIN_ORIGIN, C.HOME_ORIGIN, host(C.SIGNIN_ORIGIN), host(C.HOME_ORIGIN)])
  for (const file of files) {
    const text = read(file)
    if (text === null) continue // already a failure above
    const bad = []
    for (const m of text.matchAll(/(['"`])((?:https:\/\/)?[a-z0-9.-]*(?:id|home)\.bento\.page[a-z0-9.\-:/]*)\1/g)) {
      const v = m[2]
      if (allowed.has(v)) continue
      // a URL on an allowed origin with a path (a route) is fine; anything else is a drift
      try { const u = new URL(v); if (allowed.has(u.origin) && u.pathname !== '/') continue } catch { /* not a URL */ }
      bad.push(v)
    }
    rows.push([bad.length === 0, `${file}${bad.length ? `: ${bad.join(', ')} is not a canonical value` : ''}`])
  }
  return rows
}

// ---- the canonical set ------------------------------------------------------------------
console.log(`=== the canonical set (${CANON})`)
let C = null
try { C = { ...(await import(pathToFileURL(path.join(ROOT, CANON)).href)) } } catch (e) { ok(false, `${CANON} cannot be loaded (${e.message})`) }
if (C) report(canonRows(C))

// ---- the pinned literals ----------------------------------------------------------------
console.log('\n=== pinned copies equal the canonical set')
report(pinnedRows(read, C))

console.log('\n=== importers take the module and write no origin of their own')
report(importerRows(read))

console.log('\n=== the kernel: ROSTER_RP_ID and ROSTER_WEB_ORIGINS (imported, not read as text)')
try {
  report(kernelRows(await import(pathToFileURL(path.join(ROOT, 'kernel/src/roster.ts')).href), C))
} catch (e) { ok(false, `kernel/src/roster.ts cannot be loaded (${e.message.split('\n')[0]})`) }

console.log('\n=== sweep: every whole id/home host or URL literal in these files is a canonical value')
if (C) report(sweepRows(read, C))

// ---- bad inputs: each rule, given one planted bad copy, must report it ---------------------
console.log('\n=== bad inputs: each rule reports a planted bad copy')
if (C) {
  /** The checkout's files, with `file` read as `edit(text)` (null: the file is gone). */
  const planted = (file, edit) => (f) => { const t = read(f); return f === file ? (edit ? edit(t) : null) : t }
  const swap = (from, to) => (t) => { if (t.split(from).length !== 2) throw new Error(`the bad input's anchor "${from}" is not in the file exactly once: update this row`); return t.replace(from, () => to) }
  const red = (rows, expect) => rows.some(([c, m]) => !c && m.includes(expect))
  const bad = (name, fn) => { let r = false, why = ''; try { r = fn() } catch (e) { why = ` (${e.message})` } ok(r, `bad input reported: ${name}${why}`) }
  bad('the canonical set with an extra key', () => red(canonRows({ ...C, EXTRA: 'x' }), 'exactly'))
  bad('the canonical home under the rp id', () => red(canonRows({ ...C, HOME_ORIGIN: `https://home.${C.RP_ID}` }), 'home is not under the rp id'))
  bad('a pinned copy that drifted (signin.js RP_ID)', () => red(pinnedRows(planted('server/signin/public/signin.js', swap(`const RP_ID = '${C.RP_ID}'`, "const RP_ID = 'id2.bento.page'")), C), 'signin.js RP_ID = id2.bento.page'))
  bad('a pinned constant written twice', () => red(pinnedRows(planted('server/signin/src/worker.js', (t) => `${t}\nexport const DIRECTORY_ORIGIN = '${C.DIRECTORY_ORIGIN}'\n`), C), 'found 2 times'))
  bad('a pinned copy that went missing', () => red(pinnedRows(planted('server/signin/src/worker.js', null), C), 'worker.js DIRECTORY_ORIGIN: the file is MISSING'))
  bad('an importer that writes its own origin', () => red(importerRows(planted('home/web/src/identity.ts', swap('export const SIGNIN_ORIGIN: string = ID_ORIGINS.SIGNIN_ORIGIN', `export const SIGNIN_ORIGIN: string = '${C.SIGNIN_ORIGIN}'`))), 'identity.ts writes no id/home origin literal'))
  bad('an importer that no longer uses the module (build.mjs)', () => red(importerRows(planted('home/web/build.mjs', swap("opt('library-origin', HOME_ORIGIN)", "opt('library-origin', 'x')"))), "build.mjs uses the module's value"))
  bad('a kernel whose rp id drifted', () => red(kernelRows({ ROSTER_RP_ID: 'id2.bento.page', ROSTER_WEB_ORIGINS: Object.freeze([C.SIGNIN_ORIGIN]) }, C), 'ROSTER_RP_ID = id2.bento.page'))
  bad('a kernel whose web origins are not frozen', () => red(kernelRows({ ROSTER_RP_ID: C.RP_ID, ROSTER_WEB_ORIGINS: [C.SIGNIN_ORIGIN] }, C), 'ROSTER_WEB_ORIGINS'))
  bad('a new constant that drifts before any rule names it (the sweep)', () => red(sweepRows(planted('server/signin/public/signin.js', (t) => `${t}\nconst HOME2 = 'https://home.bento.page.evil'\n`), C), 'https://home.bento.page.evil is not a canonical value'))
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
