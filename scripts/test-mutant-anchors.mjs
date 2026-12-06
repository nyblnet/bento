#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Every text mutant's anchor is still in its target, exactly once.
//
//   node scripts/test-mutant-anchors.mjs
//
// WHY. Mutant suites are full tier: the quick check never runs them. A change
// that rewrites a mutant's target text leaves the mutant unable to apply, and
// its suite goes red (NOT APPLIED) only at the next release check. That
// happened (2026-11-28): #998 rewrote home/web/src/library.ts and
// test-home-web-host's store-entry-by-docid mutant lost its anchor, on main,
// unseen. This rig runs no mutant: it asks each suite for its edits
// (scripts/lib/mutant-anchors.mjs: the suite prints them and exits before
// running anything) and checks each `from` occurs exactly once in the working
// tree's file, applying a mutant's edits in order as its suite does. A mutant
// whose anchor is not there exactly once is a FAIL here, per change.
//
// Every rig that defines MUTANTS must be listed in SUITES and call anchors(),
// or be named in NOT_COVERED with why: a rig added without either fails here.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANCHORS_EXIT, TARGETS } from './lib/mutant-anchors.mjs'
import { pool } from './lib/mutant-guard.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

/** The suites (named here, so a change to one plans this rig). Their targets: TARGETS. */
const SUITES = [
  'scripts/test-devices-mutants.ts', 'scripts/test-directory-deletion-mutants.ts', 'scripts/test-directory-mutants.ts', 'scripts/test-directory-ses-mutants.ts',
  'scripts/test-docstore-port-mutants.ts', 'scripts/test-gate1-mutants.ts', 'scripts/test-identityport-mutants.ts',
  'scripts/test-kx-mode-mutants.ts', 'scripts/test-link-mutants.ts', 'scripts/test-rk-mutants.ts',
  'scripts/test-roster-mutants.ts', 'scripts/test-sync-proofs-mutants.ts', 'scripts/test-webauthn-mutants.ts',
  'scripts/test-home-web-build-mutants.mjs', 'scripts/test-home-web-mutants.mjs', 'scripts/test-home-web-offline.mjs',
  'scripts/test-webext-tripwire-mutants.mjs', 'scripts/test-home-web-host.mjs', 'scripts/test-home-web-live.mjs',
  'scripts/test-home-web-writeback.mjs', 'scripts/test-home-status-sign.mjs', 'scripts/test-home-web-404.mjs',
  'scripts/test-home-web-apex-crawl.mjs', 'scripts/test-well-known.ts', 'scripts/test-directory-g-rows-mutants.ts',
  'scripts/test-home-web-identity.mjs',
  'scripts/test-net-hostrelay-mutants.ts', 'scripts/test-save-no-nul.mjs', 'scripts/test-slides-host-relay.mjs',
  'scripts/test-slides-morph-tray-browser.mjs',
  'scripts/test-slides-brand-browser.mjs',
]

/**
 * Rigs that define MUTANTS and are NOT checked here, each with why. A rig
 * defining MUTANTS must call anchors() or be listed: the gap is named, not hidden.
 * Their anchors still fail loudly when their own suite runs (at release).
 */
const NOT_COVERED = {
  // behaviour mutants: no text anchor to check
  'scripts/test-check-id-hosting.mjs': 'mutants are functions over a fake host table, not text edits',
  'scripts/test-home-web-kill-drill.mjs': 'mutants are named host behaviours the rig switches on, not text edits',
  // tuple-shaped text mutants, not yet handing their anchors over
  'scripts/test-identity.ts': 'tuple-shaped ([file, from, to]), applied to files it reads in a block',
  'scripts/test-signin-host-pages.mjs': 'tuple-shaped ([file, from, to]) under server/signin/',
  'scripts/test-signin-host-browser.mjs': 'tuple-shaped ([file, from, to]) under server/signin/',
  'scripts/test-signin-host-engines.mjs': 'tuple-shaped ([file, from, to]) under server/signin/',
  'scripts/test-signin-host.mjs': 'tuple-shaped, defined inside a block',
  'scripts/test-disk-change.ts': 'tuple-shaped ([name, from, to])',
  'scripts/test-slides-people-tiers.ts': 'tuple-shaped ([name, from, to])',
  'scripts/test-slides-people-tiers-browser.mjs': 'tuple-shaped ([file, from, to]) under slides/src/',
  'scripts/test-slides-share-pop-phone-browser.mjs': 'edits held in named constants',
  'scripts/test-directory-void-page.mjs': 'tuple-shaped ([from, to]) on the worker',
  'scripts/test-home-id-bridge.mjs': 'tuple-shaped, on the Swift bridge',
  'scripts/test-id-origins.mjs': 'built by a helper (E), defined inside a block',
}

console.log('every rig that defines mutants hands its anchors over, or is listed as not covered')
const rigs = readdirSync(join(root, 'scripts')).filter((f) => /^test-.*\.(ts|mjs)$/.test(f)).map((f) => `scripts/${f}`)
for (const f of rigs) {
  const t = readFileSync(join(root, f), 'utf8')
  if (f === 'scripts/test-mutant-anchors.mjs' || f === 'scripts/test-check.mjs') continue
  if (!/\bconst MUTANTS\b/.test(t)) continue
  const calls = /\banchors\(/.test(t)
  if (NOT_COVERED[f]) ok(!calls && !SUITES.includes(f), `${f} is listed as not covered, and still is (${NOT_COVERED[f]})`)
  else ok(SUITES.includes(f) && calls, `${f} defines mutants and hands its anchors over`)
}
for (const f of Object.keys(NOT_COVERED)) ok(existsSync(join(root, f)), `${f}, listed as not covered, exists`)
console.log(`  note  ${Object.keys(NOT_COVERED).length} rigs with mutants are not covered here (listed in NOT_COVERED, each with why)`)

const ask = (suite) => new Promise((resolve) => {
  const c = spawn(process.execPath, [join(root, suite)], { env: { ...process.env, BENTO_MUTANT_ANCHORS: '1', NODE_NO_WARNINGS: '1' } })
  let out = '', err = ''
  c.stdout.on('data', (x) => { out += x }); c.stderr.on('data', (x) => { err += x })
  const t = setTimeout(() => c.kill('SIGKILL'), 60_000)
  c.on('close', (status) => { clearTimeout(t); resolve({ status, out, err }) })
})
const count = (text, from) => {
  if (from && typeof from === 'object') return [...text.matchAll(new RegExp(from.regex, from.flags.includes('g') ? from.flags : from.flags + 'g'))].length
  return text.split(from).length - 1
}
const replaceOnce = (text, from, to) => (from && typeof from === 'object' ? text.replace(new RegExp(from.regex, from.flags.replace('g', '')), () => to) : text.replace(from, () => to))

console.log('\neach mutant\'s anchor occurs exactly once in its target')
// only a suite that has the call is asked: one without it would run its mutants (red above already)
const asked = SUITES.filter((s) => existsSync(join(root, s)) && /\banchors\(/.test(readFileSync(join(root, s), 'utf8')))
ok(asked.length === SUITES.length, `every listed suite exists and has the call (${SUITES.length - asked.length} not: ${SUITES.filter((s) => !asked.includes(s)).join(', ')})`)
// at most 4 at once (under check.mjs, within its shared slots)
const answers = await pool(asked, 4, (s) => ask(s))
let mutants = 0
const derived = []
asked.forEach((suite, i) => {
  const r = answers[i]
  const line = r.out.split('\n').find((l) => l.startsWith('BENTO_MUTANT_ANCHORS '))
  if (!line || r.status !== ANCHORS_EXIT) { ok(false, `${suite} printed its anchors and exited ${ANCHORS_EXIT} (exit ${r.status}: ${(r.err || r.out).trim().split('\n').slice(-2).join(' | ').slice(0, 200)})`); return }
  const { mutants: list } = JSON.parse(line.slice('BENTO_MUTANT_ANCHORS '.length))
  const bad = []
  for (const m of list) {
    mutants++
    const texts = new Map()
    for (const e of m.edits) {
      if (e.from === null || e.from === undefined) continue // an append: no anchor
      if (e.derived) { derived.push(`${suite}: ${m.name} (${e.file})`); continue }
      const unlisted = [e.file, ...(e.elsewhere ?? [])].filter((f) => !TARGETS.some((x) => (x.endsWith('/') ? f.startsWith(x) : f === x)))
      if (unlisted.length) { bad.push(`${m.name}: target ${unlisted.join(', ')} is not in mutant-anchors.mjs TARGETS (so a change to it would not plan this check)`); continue }
      const read = (f) => { if (!texts.has(f)) texts.set(f, existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : null); return texts.get(f) }
      let file = e.file, t = read(file)
      if (t === null) { bad.push(`${m.name}: no file ${e.file}`); continue }
      let n = count(t, e.from)
      if (n !== 1 && e.elsewhere) {
        // its suite places it in another file it is found in: exactly one of them
        const hits = e.elsewhere.filter((f) => read(f) !== null && count(read(f), e.from) === 1)
        if (n === 0 && hits.length === 1) { file = hits[0]; t = read(file); n = 1 }
      }
      if (n !== 1) { bad.push(`${m.name}: "${String(e.from.regex ?? e.from).slice(0, 60).replace(/\n/g, '\\n')}" occurs ${n} times in ${e.file}${e.elsewhere ? ' (nor once in exactly one of the others)' : ''}`); continue }
      texts.set(file, replaceOnce(t, e.from, e.to))
    }
  }
  ok(list.length > 0 && bad.length === 0, `${suite}: ${list.length} mutants, every anchor exactly once${bad.length ? `; ${bad.length} not: ${bad.slice(0, 4).join('; ')}` : ''}`)
})
if (derived.length) console.log(`  note  ${derived.length} edit(s) anchor in a copy their rig rewrites first, not checked here: ${derived.join('; ')}`)
// the variable leaked into a real run (not this check's protocol): the suite stops before
// any mutant and must say so by failing, never by passing with none run (and being cached)
{
  const leak = spawnSync(process.execPath, [join(root, 'scripts/test-rk-mutants.ts')], { env: { ...process.env, BENTO_MUTANT_ANCHORS: '1', NODE_NO_WARNINGS: '1' }, encoding: 'utf8', timeout: 60_000 })
  ok(leak.status !== 0 && leak.status === ANCHORS_EXIT && !/checks passed/.test(leak.stdout), `a suite run with BENTO_MUTANT_ANCHORS leaked into its environment fails red (exit ${leak.status}), running no mutant`)
}
ok(mutants > 500, `the anchors are read (${mutants} mutants; this check is what stops a vacuous green)`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
