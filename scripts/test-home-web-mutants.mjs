#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Mutants for scripts/test-home-web.mjs: each one breaks a single rule of
 * bento/home in your browser, and the rig must go red ON THE ROW THAT GUARDS
 * IT. A mutant whose text is not found exactly once fails the run (the build
 * refuses it), so a mutant can never quietly stop being applied.
 *
 *   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-home-web-mutants.mjs [name…]
 *
 * `src` mutates home/web/src before the build; `dist` mutates the built files
 * (headers) after it. Runs the rig in Chromium.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mutantScope } from './lib/mutant-scope.mjs'
import { rowsOf, sectionsFor } from './lib/row-map.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const MUTANTS = [
  {
    name: 'run-unverified', why: '[T4] skip the check: anything runs as the newest held release',
    src: { file: 'verify.ts', from: "  if (v.verdict !== 'genuine') return { verdict: 'unknown', reason: v.reason }\n",
      to: "  if (v.verdict !== 'genuine') return { verdict: 'genuine', appId: held[0].app, release: held[0].releases[0], plan: executableScripts(scanBlocks(html)).map((b) => ({ tagStart: b.tagStart, start: b.start, end: b.end, text: b.text, module: false })) }\n" },
    expect: 'one byte flipped in its compressed runtime: never runs',
  },
  {
    name: 'newest-only', why: '[T4] verify against the newest release only, not the history',
    src: { file: 'verify.ts', from: 'list(): History[] { return [...this.held.values()] }', to: 'list(): History[] { return [...this.held.values()].map((h) => ({ ...h, releases: h.releases.slice(0, 1) })) }' },
    expect: 'an older file still runs in its OWN release',
  },
  {
    name: 'key-from-envelope', why: '[T4] take the verification key from what the channel sent',
    src: { file: 'verify.ts', from: "verifySigned(raw, 'release history', this.key)", to: "verifySigned(raw, 'release history', JSON.parse(raw).key ?? this.key)" },
    expect: 'a newer history signed with another key does not make the newer file run',
  },
  {
    name: 'refresh-every-open', why: '[B5] the history refresh is not once per visit',
    src: { file: 'verify.ts', from: 'this.refreshing ??= (async () => {', to: 'this.refreshing = (async () => {' },
    expect: '[B5] the history refresh is made once per visit',
  },
  {
    name: 'floor-run-marked', why: '[B5] a genuine file of a marked release runs its own code',
    // the verdict's own mark and every later check (openFile, serve): all of them, or the next one stops it
    src: [{ file: 'library.ts', from: "let mark = v.verdict === 'genuine' ? v.unsafe : null", to: 'let mark: UnsafeMark | null = null' },
      { file: 'library.ts', from: 'const markNow = (r: { appId: string; version: string }): UnsafeMark | null => { const h = histories.get(r.appId); return h ? markOf(h, r.version) : null }', to: 'const markNow = (r: { appId: string; version: string }): UnsafeMark | null => null' }],
    expect: '[B5 H1] a genuine 1.2.10 file, its release marked',
  },
  {
    name: 'floor-newest-marked', why: '[B5] newestShell takes a marked release as the newest',
    src: { file: 'verify.ts', from: '  if (v.unsafe !== null) return { refuse: `the newest release', to: '  if (false) return { refuse: `the newest release' },
    expect: '[B5] a newest release that is itself marked is refused',
  },
  {
    name: 'newest-replayed', why: '[B5] newestShell takes an older release from a replayed manifest',
    src: { file: 'verify.ts', from: '  if (!isNewest(hs, appId, v.release.version)) return', to: '  if (false) return' },
    expect: '[B5] a replayed manifest naming an older release',
  },
  {
    name: 'post-the-file', why: '[T2] send the file somewhere the CSP still allows',
    src: { file: 'library.ts', from: "  await bundled\n", to: "  await bundled\n  void fetch(RELEASE_BASE + 'log', { method: 'POST', body: html.slice(0, 20000) }).catch(() => {})\n" },
    expect: 'every request the browser made is on the allow-list',
  },
  {
    name: 'frame-trusts-any-origin', why: '[B2] the frame script boots without checking it is opaque',
    src: { file: 'frame.ts', from: "  if (win.origin !== 'null') { refuse('(not sandboxed)'); return }\n", to: '' },
    expect: 'its header without the sandbox directive, framed unsandboxed',
  },
  {
    name: 'frame-no-ancestors', why: '[B2] the frame header loses frame-ancestors',
    dist: [{ file: 'frame/_headers', from: '; frame-ancestors ', to: '; x-frame-ancestors ', all: true }],
    expect: 'a foreign page cannot frame it',
  },
  {
    name: 'frame-no-header-sandbox', why: '[B2] the frame header loses its sandbox directive',
    dist: [{ file: 'frame/_headers', from: 'sandbox allow-scripts allow-popups allow-modals; ', to: '', all: true }],
    expect: 'navigated to directly, the frame page is still an opaque origin',
  },
  {
    name: 'frame-may-download', why: '[B3] the frame gets allow-downloads (attribute and header)',
    src: { file: 'library.ts', from: "'allow-scripts allow-popups allow-modals'", to: "'allow-scripts allow-popups allow-modals allow-downloads'" },
    dist: [{ file: 'frame/_headers', from: 'sandbox allow-scripts allow-popups allow-modals;', to: 'sandbox allow-scripts allow-popups allow-modals allow-downloads;', all: true }],
    expect: '[B3] a download started inside the frame produces no file',
  },
  {
    name: 'frame-may-navigate', why: '[B4] a frame that navigates away is kept',
    src: { file: 'library.ts', from: '      if (session !== s || s.pong >= n) return\n', to: '      return\n' },
    expect: '[B4] a document that navigates its frame away is closed',
  },
  {
    name: 'download-unverified', why: '[T4] Download offered for a file shown read-only',
    src: { file: 'library.ts', from: 'dl.hidden = !opts.download', to: 'dl.hidden = false' },
    expect: 'read-only: no Download is offered',
  },
  {
    name: 'frame-trusts-the-attribute', why: '[B2] the frame boots without checking a script policy is in force',
    src: { file: 'frame.ts', from: "  try { Function('')(); refuse('(no script policy)'); return } catch { /* a policy is in force */ }\n", to: '' },
    expect: 'without its header, framed by the library, the frame refuses and nothing boots',
  },
  {
    name: 'library-frame-src-any', why: "[B4] the library's frame-src widened to any site (meta and header)",
    dist: [
      { file: 'library/index.html', from: '; frame-src ', to: '; frame-src *; x-was-frame-src ' },
      { file: 'library/_headers', from: '; frame-src ', to: '; frame-src *; x-was-frame-src ', all: true },
    ],
    expect: 'a document navigating its frame to another site makes no request',
  },
  {
    name: 'bom-dropped', why: '[B3] the byte-order mark is dropped when the file is read',
    src: { file: 'verify.ts', from: 'ignoreBOM: true', to: 'ignoreBOM: false' },
    expect: 'a file starting with a byte-order mark boots and downloads byte for byte',
  },
  {
    name: 'store-unbound', why: '[S7] the library binds the store to no verified docId',
    src: { file: 'library.ts', from: 'docId: docIdOf(html), backend: memory', to: 'docId: null, backend: memory' },
    expect: "[S7] positive control: the kernel's client stores, reads, lists and deletes through the library",
  },
  {
    name: 'store-take-twice', why: '[S7] the frame hands the store port to every caller',
    src: { file: 'frame.ts', from: 'const p = store; store = null; return p', to: 'return store' },
    expect: '[S7] the port is taken once',
  },
  {
    name: 'store-outlives-close', why: '[S7] closing a document leaves its store session answering',
    src: { file: 'library.ts', from: '  session.store?.close()\n', to: '' },
    expect: '[S7] port reuse: after the library closed that open, the stashed port is answered nothing',
  },
  {
    name: 'store-entry-by-docid', why: '[S7] the library hands the same file the same entry, member key and all, past close',
    src: [{ file: 'library.ts', from: "  mem.delete(entryKey(session.entry, 'memberkey'))\n", to: '' },
      { file: 'library.ts', from: '  if (!mem.has(entryKey(session.entry, RECOVERY)) || session.kept.noRetain) memory.dropEntry(session.entry)\n', to: '' },
      { file: 'library.ts', from: 'k.opened === opened && mem.has(entryKey(k.entry, RECOVERY))', to: 'k.opened === opened' }],
    expect: '[S7] the same file, so the same docId, opened again: a new entry that holds nothing of the last open',
  },
  {
    name: 'store-for-envelopes', why: '[S7] the store is bound to a docId read from any JSON, an encrypted envelope included',
    src: { file: 'library.ts', from: '  if (!APPS.some((a) => a.format === d.format)) return null\n', to: '' },
    expect: '[S7] an encrypted file whose envelope also carries a docId answers unavailable',
  },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
const { anchors, homeWebSrc } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-home-web-mutants.mjs', MUTANTS.filter((m) => m.src).map((m) => ({ name: m.name, edits: homeWebSrc(m.src) })))

const only = process.argv.slice(2)
// the release check reruns only what changed (scripts/lib/mutant-scope.mjs; off by hand)
const scope = await mutantScope({ suite: 'scripts/test-home-web-mutants.mjs', rigs: ['scripts/test-home-web.mjs'] })
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const RIG = path.join(ROOT, 'scripts/test-home-web.mjs')
const base = { ...process.env, BENTO_BROWSER: 'chromium', NODE_NO_WARNINGS: '1' }
delete base.BENTO_HOME_WEB_MUTANT; delete base.BENTO_HOME_WEB_DIST_MUTANT; delete base.BENTO_HW_ONLY

const plan = MUTANTS.filter((x) => !only.length || only.includes(x.name)).map((m) => ({ m, d: scope.decide(m, [m.src ?? []].flat().map((e) => `home/web/src/${e.file}`)) }))
for (const { m, d } of plan) if (d.skip) scope.notRerun(m.name, d.why)

// THE CONTROL: the rig unmutated, every section. It must pass, and it is where
// each mutant's judged row is found: a mutant runs only the section(s) that
// printed its row (scripts/lib/row-map.mjs), so the map is derived, not written.
// HW_MUTANTS_FORCE_ONLY overrides it (every mutant runs those sections): the
// negative control for the map, which must turn this suite red.
let rows = []
if (plan.some((p) => !p.d.skip)) {
  console.log('control: the rig unmutated, every section')
  const c = spawnSync(process.execPath, [RIG], { env: base, encoding: 'utf8', timeout: 600_000 })
  rows = rowsOf(c.stdout ?? '')
  ok(c.status === 0 && rows.length > 0 && rows.every((r) => r.ok), `the unmutated rig passes every row (${rows.filter((r) => r.ok).length}/${rows.length}${c.status ? `; exit ${c.status}` : ''})`)
}
const force = process.env.HW_MUTANTS_FORCE_ONLY
// each mutant's sections, from the control
const sectionsOf = new Map()
for (const { m, d } of plan) {
  if (d.skip) continue
  try { sectionsOf.set(m.name, force ? force.split(',') : sectionsFor(m.expect, rows)) } catch (e) { ok(false, `${m.name}: its judged row is not in the unmutated run: ${e.message}`) }
}
// EACH SECTION SET ALONE, UNMUTATED. A mutant runs its section(s) alone, while the
// control ran them all together; if a section ever depended on an earlier one, a
// row red only when run alone would count as a kill. So every set the plan uses
// runs once alone, unmutated, and must pass every row.
for (const set of new Set([...sectionsOf.values()].map((x) => x.join(',')))) {
  const r = spawnSync(process.execPath, [RIG], { env: { ...base, BENTO_HW_ONLY: set }, encoding: 'utf8', timeout: 600_000 })
  const rs = rowsOf(r.stdout ?? '')
  ok(r.status === 0 && rs.length > 0 && rs.every((x) => x.ok), `sections ${set} alone, unmutated: every row passes (${rs.filter((x) => x.ok).length}/${rs.length}${r.status ? `; exit ${r.status}` : ''})`)
}
for (const { m, d } of plan) {
  if (d.skip) continue
  const sections = sectionsOf.get(m.name)
  if (!sections) continue
  const env = { ...base, BENTO_HW_ONLY: sections.join(',') }
  if (m.src) env.BENTO_HOME_WEB_MUTANT = JSON.stringify(m.src)
  if (m.dist) env.BENTO_HOME_WEB_DIST_MUTANT = JSON.stringify(m.dist)
  const r = spawnSync(process.execPath, [RIG], { env, encoding: 'utf8', timeout: 600_000 })
  const out = (r.stdout ?? '') + (r.stderr ?? '')
  const applied = (m.src ? /mutant applied to a source/.test(out) && /mutant applied to b source/.test(out) : true) &&
    (m.dist ? m.dist.every((d) => out.includes(`mutant applied to a/${d.file}`) && out.includes(`mutant applied to b/${d.file}`)) : true)
  const caught = out.split('\n').some((l) => l.includes('FAIL') && l.includes(m.expect))
  scope.record(d, applied && r.status !== 0 && caught)
  ok(applied && r.status !== 0 && caught, `${m.name}: ${m.why} — ${!applied ? 'NOT APPLIED' : caught ? `red on its row (sections ${sections.join(', ')})` : r.status === 0 ? `SURVIVED (sections ${sections.join(', ')})` : 'red, but not on its row'}`)
  if (!(applied && caught)) console.log(out.split('\n').filter((l) => /FAIL|Error|mutant/.test(l)).slice(0, 8).map((l) => '        ' + l).join('\n'))
}
console.log(`\n${checks - failures}/${checks} mutants killed`)
if (scope.summary()) console.log(scope.summary())
process.exit(failures ? 1 : 0)
