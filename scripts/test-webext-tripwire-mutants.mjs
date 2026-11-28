#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Mutants for the bento/home tripwire: each turns ONE rule off in a copy of
 * the extension and runs the browser rig's row that guards it. Every mutant
 * must turn that row red; a mutant that leaves it green means the row does not
 * test the rule it claims to.
 *
 *   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-webext-tripwire-mutants.mjs
 *
 * The rows run unmutated first (the control): a mutant run means nothing if
 * its row is already red.
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mutantScope } from './lib/mutant-scope.mjs'
import { guardedKills, mutantJobs } from './lib/mutant-guard.mjs'
import { rowsOf } from './lib/row-map.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RIG = path.join(ROOT, 'scripts/test-webext-tripwire-browser.mjs')
const J = 'src/tripwire-judge.js', W = 'src/tripwire.js', O = 'src/tripwire-observe.js', P = 'src/tripwire-page.js', M = 'manifest.json'

const MUTANTS = [
  { name: 'bytes rule off', row: 'library-byte', file: J, from: 'if (obs.bytes && obs.bytes.sha256 !== e.sha256)', to: 'if (false)' },
  { name: 'size rule off', row: 'sw-size', file: J, from: 'if (obs.size > 0 && obs.size !== e.bytes)', to: 'if (false)' },
  { name: 'scripts rule off', row: 'sw-navigation-only', file: J, from: 'if (!scriptsMatch(obs.scripts, e.scripts, site.files))', to: 'if (false)' },
  { name: 'scripts rule off (frame)', row: 'frame-byte', file: J, from: 'if (!scriptsMatch(obs.scripts, e.scripts, site.files))', to: 'if (false)' },
  { name: 'csp rule off', row: 'library-csp', file: J, from: "if (obs.csp != null && join(obs.csp) !== (e.csp ?? ''))", to: 'if (false)' },
  { name: 'navigation headers ignored (webRequest)', row: 'frame-csp', file: W, from: 'const fresh = h && h.url === url', to: 'const fresh = false && h.url === url' },
  { name: 'markup rule off', row: 'sw-markup', file: J, from: "return (obs.flags ?? []).length ? [{ rule: 'markup', got: obs.flags }] : []", to: 'return []' },
  { name: 'self-rewriting script not flagged', row: 'script-rewrite', file: O, from: "if (!text.startsWith(e.text)) flag('script-rewritten')", to: '' },
  { name: 'worker URL rule off', row: 'sw-custom-path', file: J, from: 'if (!listed.length) {', to: 'if (listed.length < 0) {' },
  { name: 'worker bytes rule off', row: 'sw-script-bytes', file: J, from: 'if (w.sha256 != null && !listed.some(', to: 'if (false && !listed.some(' },
  { name: 'cache rule off', row: 'sw-cache-extra', file: J, from: 'if (!ok) out.push(', to: 'if (false) out.push(' },
  { name: 'signature not checked', row: 'bad-signature', file: J, from: "const p = await verifySigned(raw, 'bento/home release list', jwk)", to: 'const p = JSON.parse(JSON.parse(raw).payload)' },
  { name: 'type not checked', row: 'wrong-type', file: J, from: "if (p.type !== SERVED_TYPE) return `type is not ${SERVED_TYPE}`", to: '' },
  { name: 'rollback accepted', row: 'rollback', file: J, from: "if (payload.serial < held.serial) return { status: 'rollback', serial: payload.serial }", to: '' },
  { name: 'serial reuse accepted', row: 'conflict', file: J, from: "return held.payload === env.payload ? { status: 'same' } : { status: 'conflict', serial: payload.serial }", to: "return { status: 'same' }" },
  { name: 'no refresh before warning', row: 'stale-held', file: W, from: "if (current && v.verdict !== 'ok' && v.verdict !== 'unlisted' && !refresh) {", to: 'if (false) {' },
  { name: 'only the newest release counts', row: 'rollback', file: J, from: 'const index = perRelease.findIndex((f) => f.length === 0)', to: 'const index = perRelease[0].length === 0 ? 0 : -1' },
  { name: 'older release announced at once', row: 'rollback', file: J, from: 'notify: now - newest > GRACE_MS', to: 'notify: true' },
  { name: 'older release never announced', row: 'outdated-late', file: J, from: 'notify: now - newest > GRACE_MS', to: 'notify: false' },
  { name: 'a mismatch is not announced', row: 'library-byte', file: W, from: "if (v?.verdict === 'mismatch') event.warned.push(", to: 'if (false) event.warned.push(' },
  { name: 'a bad list is not announced', row: 'bad-signature', file: W, from: "if (refresh?.status === 'invalid' || refresh?.status === 'conflict') {", to: 'if (false) {' },
  { name: 'the tripwire "fixes" the page (reloads it)', row: 'sw-cache-poisoned', file: W, from: "      warned.push('badge')", to: "      warned.push('badge'); await chrome.tabs.reload(tab.id)" },
  // security ruling #956, C1-C5, R1-R3
  { name: 'no early report (C1)', row: 'held-then-leave', file: O, from: "chrome.runtime.sendMessage({ op: 'tripwire.early', payload })", to: "chrome.runtime.sendMessage({ op: 'tripwire.none', payload })" },
  { name: 'unsettled early reports never judged (C1)', row: 'held-then-leave', file: W, from: 'for (const p of due) {', to: 'for (const p of []) {' },
  { name: 'a blob: document of the library origin not flagged (C1)', row: 'blob-escape', file: O, from: "if (!/^https?:$/.test(location.protocol)) { flag(", to: 'if (false) { flag(' },
  { name: 'unread bytes pass (C2)', row: 'no-store', file: J, from: "if (obs.role === 'library' && !obs.viaWorker && !obs.bytes && !obs.crossSite) out.push", to: 'if (false) out.push' },
  { name: 'an unfinished parse passes (C2)', row: 'held-open', file: J, from: "if (obs.complete === false) out.push", to: 'if (false) out.push' },
  { name: 'size 0 passes (C2)', row: 'held-open', file: J, from: "if (!(obs.size > 0)) out.push", to: 'if (false) out.push' },
  { name: 'a script-free unlisted page is loud (C3)', row: 'unlisted-404', file: J, from: 'if (!obs.scripts?.length && !obs.flags?.length && !listedPath(list, origin, obs.url)) {', to: 'if (false) {' },
  { name: 'loud once per URL, not per origin (C3)', row: 'unlisted-spa', file: W, from: '`loud:${event.origin}`', to: '`loud:${event.url}`' },
  { name: 'the library judged in frames (C3)', row: 'framed', edits: [
    { file: M, from: '"http://127.0.0.1/*"\n      ],\n      "all_frames": false', to: '"http://127.0.0.1/*"\n      ],\n      "all_frames": true' },
    { file: O, from: 'if (!opaque && window !== window.top) return', to: '' },
    { file: W, from: "if (role === 'library' && sender.frameId !== 0) return null", to: '' }] },
  { name: 'storage writes not serialized (C4)', row: 'concurrent', file: W, from: 'const serial = (fn) => { const r = chain.then(fn, fn); chain = r.then(() => {}, () => {}); return r }', to: 'const serial = (fn) => fn()' },
  { name: 'no caps, no compact record (C4)', row: 'oversized', edits: [
    { file: O, from: 'const MAX_SCRIPTS = 64, MAX_FLAGS = 64, MAX_CACHE = 200, MAX_STR = 512', to: 'const MAX_SCRIPTS = 1e9, MAX_FLAGS = 1e9, MAX_CACHE = 1e9, MAX_STR = 1e9' },
    { file: W, from: 'const MAX_SCRIPTS = 64, MAX_FLAGS = 64, MAX_CACHE = 200, MAX_WORKERS = 16, MAX_STR = 512', to: 'const MAX_SCRIPTS = 1e9, MAX_FLAGS = 1e9, MAX_CACHE = 1e9, MAX_WORKERS = 16, MAX_STR = 1e9' },
    { file: W, from: '    } catch {\n      const { page, ...compact } = event', to: '    } catch (e) { throw e\n      const { page, ...compact } = event' }] },
  { name: 'the report page falls back to the last check (C4)', row: 'report-not-found', file: P, from: 'const ev = want ? (log.find((e) => e.id === want) ?? null) : (log[0] ?? null)', to: 'const ev = (want && log.find((e) => e.id === want)) || log[0] || null' },
  { name: 'shadow roots not flagged (C5)', row: 'shadow-root', edits: [
    { file: O, from: "if (name === 'template' && (el.hasAttribute('shadowrootmode') || el.hasAttribute('shadowroot'))) flag('shadow-root')", to: '' },
    { file: O, from: "    if (shadowOf(el)) flag('shadow-root')\n", to: '\n' },
    { file: O, from: "for (const el of recent) if (shadowOf(el)) flag('shadow-root')", to: '' },
    { file: O, from: "if (shadowOf(el)) { flag('shadow-root'); break }", to: 'if (false) break' }] },
  // security re-check, N2 and N3
  { name: 'about: senders judged by their URL (N2)', row: 'about-popup', file: W, from: "if (scheme === 'about:' || scheme === 'blob:') origin = sender.origin", to: '' },
  { name: 'only the live document checked for shadow roots (N3)', row: 'shadow-root-removed', file: O, from: "for (const el of [...document.querySelectorAll('*'), ...walked]) if (shadowOf(el))", to: "for (const el of document.querySelectorAll('*')) if (shadowOf(el))" },
  // a navigation another site started
  { name: 'a cross-site navigation must have readable bytes', row: 'cross-site-link', file: J, from: "&& !obs.crossSite) out.push({ rule: 'bytes-unread' })", to: ") out.push({ rule: 'bytes-unread' })" },
  { name: 'a cross-site navigation judged on stale cached bytes', row: 'cross-site-link', file: W, from: "role === 'library' && !crossSite && HEX.test(obs.bytes?.sha256 ?? '')", to: "role === 'library' && HEX.test(obs.bytes?.sha256 ?? '')" },
  { name: 'Cache-Control not pinned', row: 'cross-site-no-store', file: J, from: 'if (obs.cacheControl != null && e.cacheControl !== undefined && join(obs.cacheControl) !== e.cacheControl) f.push', to: 'if (false) f.push' },
  { name: 'a withdrawn release is quiet (R1)', row: 'withdrawn', file: J, from: 'if (list.releases[index].withdrawn) return', to: 'if (false) return' },
  { name: 'a list carrying app is taken (R2)', row: 'carries-app', file: J, from: "if ('app' in p) return", to: 'if (false) return' },
  { name: 'never checked is never said (R3)', row: 'never-checked', file: W, from: 'if (now - since > NEVER_MS) event.warned.push(', to: 'if (false) event.warned.push(' },
  // the build's own 404 page (security ruling #956 D1)
  { name: 'a script-free unlisted page is loud (the build\'s 404 page)', row: 'unlisted-404-build', file: J, from: 'if (!obs.scripts?.length && !obs.flags?.length && !listedPath(list, origin, obs.url)) {', to: 'if (false) {' },
  { name: 'an unlisted page is quiet even with a script', row: 'unlisted-404-build-script', file: J, from: 'if (!obs.scripts?.length && !obs.flags?.length && !listedPath(list, origin, obs.url)) {', to: 'if (!obs.flags?.length && !listedPath(list, origin, obs.url)) {' },
]

// A run that never reached the browser (a local port taken between freePorts and listen) is
// run again, at most twice: it judged nothing, so it is neither red nor green.
const run1 = (env) => spawnSync(process.execPath, [RIG], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 600000 })
const started = (r) => /^extension \S+ v/m.test(r.stdout)
const run = (env) => { let r = run1(env); for (let i = 0; i < 2 && !started(r); i++) { console.log('  note  the rig did not start (retrying): ' + (r.stdout + r.stderr).trim().split('\n').slice(-2).join(' | ').slice(0, 160)); r = run1(env) } return r }
const PICK = process.env.TW_ONLY_MUTANT // a substring of a mutant's name, to re-run one
// the release check reruns only what changed (scripts/lib/mutant-scope.mjs; off by hand)
const scope = await mutantScope({ suite: 'scripts/test-webext-tripwire-mutants.mjs', rigs: ['scripts/test-webext-tripwire-browser.mjs'] })
const plan = MUTANTS.filter((x) => !PICK || x.name.includes(PICK)).map((m) => ({ m, d: scope.decide(m, [m.edits ?? { file: m.file }].flat().map((e) => `home/webext/${e.file}`)) }))
for (const { m, d } of plan) if (d.skip) scope.notRerun(m.name, d.why)
if (plan.every((p) => p.d.skip)) { console.log(scope.summary()); process.exit(0) }
const rows = [...new Set(plan.filter((p) => !p.d.skip).map((p) => p.m.row))]
// (the control runs beside the mutants' first round: its verdict still gates the
// whole suite below, and under load it can only fail, never pass a mutant)
console.log(`control: rows ${rows.join(', ')} unmutated, beside the first round`)
// One mutant run, asynchronously (the guard runs several at once), with the
// same retry as run() for a rig that never started.
const runAsync1 = (env) => new Promise((resolve) => {
  const c = spawn(process.execPath, [RIG], { env: { ...process.env, ...env } })
  let stdout = '', stderr = ''
  c.stdout.on('data', (x) => { stdout += x }); c.stderr.on('data', (x) => { stderr += x })
  const t = setTimeout(() => c.kill('SIGKILL'), 600000)
  c.on('close', (status, signal) => { clearTimeout(t); resolve({ status, signal, stdout, stderr }) })
})
async function runAsync(env) { let r = await runAsync1(env); for (let i = 0; i < 2 && !started(r); i++) r = await runAsync1(env); return r }
// a kill is the mutant applied, the run red, and a FAIL in the mutant's own row
async function once(m) {
  const r = await runAsync({ TW_ROWS: m.row, TW_MUTANT: JSON.stringify(m.edits ?? { file: m.file, from: m.from, to: m.to }) })
  const applied = /mutant applied to/.test(r.stdout)
  const onRow = rowsOf(r.stdout, { subheaders: true }).filter((x) => x.key === m.row && !x.ok)
  return { killed: applied && r.status === 1 && onRow.length > 0, applied, status: r.status, signal: r.signal, fail: onRow[0]?.text ?? '', tail: (r.stdout + r.stderr).trim().split('\n').slice(-4).join(' | ').slice(0, 400) }
}
let failures = 0
const todo = plan.filter((p) => !p.d.skip)
const ran = todo.length
const jobs = mutantJobs(4)
const t0 = Date.now()
// (run1 is synchronous: the control goes through the async runner)
const controlRun = runAsync({ TW_ROWS: rows.join(',') })
const verdicts = await guardedKills(todo.map((p) => p.m), once, { jobs })
const control = await controlRun
if (control.status !== 0) {
  console.log(control.stdout.split('\n').filter((l) => /FAIL|checks passed/.test(l)).join('\n'))
  console.error('FAIL: the rows are red without a mutant, so no mutant result means anything')
  process.exit(1)
}
console.log(`  ok    ${control.stdout.trim().split('\n').at(-1)}`)
todo.forEach(({ m, d }, i) => {
  const v = verdicts[i]
  scope.record(d, v.killed)
  if (!v.killed) failures++
  const last = v.runs.at(-1)
  const flaky = v.runs.filter((r) => r.killed).length && v.runs.some((r) => !r.killed) ? ` (runs: ${v.runs.map((r) => `${r.killed ? 'red' : 'not red'}${r.alone ? ' alone' : ''}`).join(', ')})` : ''
  console.log(`  ${v.killed ? 'ok  ' : 'FAIL'}  ${m.name} → row ${m.row} ${!last.applied ? 'NOT APPLIED' : v.killed ? `red: ${v.how}` : `not red on its row: ${v.how}`}${last.fail ? `: ${last.fail.slice(0, 110)}` : ''}${flaky}`)
  if (!v.killed) console.log(`        exit ${last.status} ${last.signal ?? ''} | ${last.tail}`)
})
console.log(`  note  ${ran} mutants, ${jobs} at a time, with the false-kill guard: ${((Date.now() - t0) / 1000).toFixed(0)} s, ${verdicts.reduce((n, v) => n + v.runs.length, 0)} runs`)
console.log(`\n${ran - failures}/${ran} mutants red on their row`)
if (scope.summary()) console.log(scope.summary())
process.exit(failures ? 1 : 0)
