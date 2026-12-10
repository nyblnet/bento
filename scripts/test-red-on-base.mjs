#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Red on base (scripts/lib/red-on-base.mjs, run by scripts/check.mjs --affected).
//
//   node scripts/test-red-on-base.mjs
//
// The decisions first, on hand-made inputs: which changed files are the rig's
// side, which steps must show red on base, what a base run's output means, and
// the waiver line. Then the whole check, end to end, in small repositories
// built in a temporary folder: check.mjs and its libraries copied in, one
// kernel file, rigs and a CI step list. Each scenario is a change against a
// committed base, and the check's exit code and lines are the rows:
//   - a changed row that reaches the change: red on base, the check passes
//   - a changed row that does NOT reach it: green on base, the check FAILS
//     (the positive control of the whole mechanism: without it, a check that
//     never fails would pass every row here)
//   - the same with a waiver commit: passes, and says it was waived
//   - a waiver in an earlier commit of the change, a plain commit after it:
//     still waived (the check reads every commit of the change)
//   - a waiver only in main, merged in, or in that merge's message: NOT
//     waived, so main's history cannot waive the change's rigs
//   - CI's shape: a depth-2 clone of GitHub's merge commit, the pull request's
//     tip a catch-up merge of main, the waiver two commits below it: waived
//     (the clone is deepened to read it)
//   - a new rig for a new module: red on base, the module being absent there
// (a crash, a rigs-only change and a push to main are rows on the decisions;
// four end-to-end runs at once keep this rig in the fast tier)

import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { candidates, rowsIn, skipHere, testSide, verdict, waiverFor, waivers } from './lib/red-on-base.mjs'
import { run } from './lib/run-step.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

console.log('the sides of a change')
{
  const edges = new Map([
    ['scripts/test-a.ts', new Set(['scripts/lib/rig-helper.mjs', 'kernel/src/a.ts'])],
    ['scripts/build-x.mjs', new Set(['scripts/lib/shared.mjs'])],
    ['scripts/test-b.ts', new Set(['scripts/lib/shared.mjs'])],
  ])
  const s = testSide(['kernel/src/a.ts', 'scripts/test-a.ts', 'scripts/lib/rig-helper.mjs', 'scripts/lib/shared.mjs', 'kernel/fixtures/x.json', '.github/checks/ci-x.yml', 'docs/DECISIONS.md', 'scripts/build-x.mjs'], { edges })
  ok(s.test.join() === 'scripts/test-a.ts,scripts/lib/rig-helper.mjs,kernel/fixtures/x.json,.github/checks/ci-x.yml', `rigs, rig-only helpers, fixtures and CI wiring are the rig's side (${s.test.join(', ')})`)
  ok(s.source.join() === 'kernel/src/a.ts,scripts/lib/shared.mjs,scripts/build-x.mjs', `kernel code, product tooling and a helper product tooling imports are source (${s.source.join(', ')})`)
  ok(!s.test.includes('docs/DECISIONS.md') && !s.source.includes('docs/DECISIONS.md'), 'prose is neither side')
}

console.log('\nwhich steps must show red on base')
{
  const step = (id, reads, extra = {}) => ({ id, scripts: [reads[0]], reads: new Map(reads.map((f, i) => [f, i])), distance: 0, env: {}, run: `node ${reads[0]}`, ...extra })
  const sides = { test: ['scripts/test-a.ts', 'scripts/test-c.ts'], source: ['kernel/src/a.ts'] }
  const list = candidates([
    step('a-webkit', ['scripts/test-a.ts', 'kernel/src/a.ts'], { run: 'BENTO_BROWSER=webkit node scripts/test-a.ts' }),
    step('a', ['scripts/test-a.ts', 'kernel/src/a.ts']),
    step('b', ['scripts/test-b.ts', 'kernel/src/a.ts']),
    step('c', ['scripts/test-c.ts', 'kernel/src/c.ts']),
    step('far', ['scripts/test-a.ts', 'kernel/src/a.ts'], { distance: Infinity, scripts: ['scripts/test-far.ts'] }),
  ], sides)
  ok(list.length === 1 && list[0].step.id === 'a', `one per rig, the plain engine run, only a changed rig that reads changed source (${list.map((c) => c.step.id).join(',')})`)
  ok(candidates([step('a', ['scripts/test-a.ts', 'kernel/src/a.ts'])], { test: ['scripts/test-a.ts'], source: [] }).length === 0, 'a change to rigs only: nothing to show')
  // rows that are not this rig's own: a helper shared two imports down, the CI wiring, another rig read as text
  const graph = { imports: new Map([['scripts/test-d.ts', new Set(['scripts/lib/d-helper.mjs', 'kernel/src/a.ts'])]]) }
  const d = () => step('d', ['scripts/test-d.ts'], { reads: new Map([['scripts/test-d.ts', 0], ['kernel/src/a.ts', 1], ['scripts/lib/d-helper.mjs', 1], ['kernel/fixtures/d.json', 1], ['.github/checks/ci-x.yml', 1], ['scripts/test-other.ts', 1], ['scripts/lib/far-helper.mjs', 2]]) })
  const only = (test) => candidates([d()], { test, source: ['kernel/src/a.ts'] }, graph).length
  ok(only(['scripts/lib/far-helper.mjs', '.github/checks/ci-x.yml', 'scripts/test-other.ts']) === 0, 'a shared helper further down, the CI wiring or another rig changed: not this rig\'s rows')
  ok(only(['scripts/lib/d-helper.mjs']) === 1 && only(['kernel/fixtures/d.json']) === 1, 'a helper the rig imports itself, or a fixture it names: its rows')
}

console.log('\nwhat a base run means')
{
  const red = verdict({ code: 1, out: '  ok    one\n  FAIL  adds two (got 2)\n' })
  ok(red.kind === 'red' && red.rows.join() === 'adds two (got 2)', 'a FAIL row and a non-zero exit: red, naming the row')
  ok(verdict({ code: 0, out: '  ok    one\n' }).kind === 'green', 'exit 0 on base: green (the rows do not reach the change)')
  ok(verdict({ code: 1, out: 'TypeError: x is not a function\n' }).kind === 'inconclusive', 'a crash with no red row: inconclusive, never red')
  ok(verdict({ code: 1, out: '  FAIL  r\n', timedOut: true }).kind === 'inconclusive', 'a timeout: inconclusive')
  const absent = verdict({ code: 1, out: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/t/base/kernel/src/c.ts' imported from /t/base/scripts/test-c.ts\n" }, { added: ['kernel/src/c.ts'], tree: '/t/base' })
  ok(absent.kind === 'red' && /kernel\/src\/c\.ts/.test(absent.why), 'a module the change adds, missing on base: red (the behaviour did not exist)')
  ok(verdict({ code: 1, out: "Error: Cannot find module '/t/base/kernel/src/z.ts'\n" }, { added: ['kernel/src/c.ts'], tree: '/t/base' }).kind === 'inconclusive', 'a missing module the change does not add: inconclusive')
  ok(verdict({ code: 1, out: "SyntaxError: The requested module '../kernel/src/a.ts' does not provide an export named 'twice'\n" }, { source: ['kernel/src/a.ts'] }).kind === 'red', 'an export the base lacks, from changed source: red')
  ok(rowsIn('✓ a\n✗ b\n  [webkit] FAIL c\nnot ok 4 d\n').fail.join() === 'b,c,4 d', 'FAIL, ✗ and not ok rows are read as red')
}

console.log('\na base run is read in full')
{
  // A rig that prints a lot and then calls process.exit(1), its FAIL row last (as
  // test-ci-registered.ts does on base: 140 KB, then exit 1). While the reader is
  // busy, output node had not yet handed to a pipe is dropped at the exit: twice on
  // CI the base run read as "exit 1, no row printed". Base runs write to a file.
  const dir = mkdtempSync(join(tmpdir(), 'bento-rob-capture-'))
  const rig = join(dir, 'loud.mjs')
  writeFileSync(rig, "for (let i = 0; i < 4000; i++) console.log('  ok    row ' + i + ' ' + 'x'.repeat(40))\nconsole.log('  FAIL  the last row')\nprocess.exit(1)\n")
  // the reader is busy for a while, as check.mjs is while it plans or runs other base runs
  const busy = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)
  const viaFile = run(process.execPath, [rig], { cwd: dir, log: join(dir, 'file.log'), capture: 'file', onSpawn: busy })
  const f = await viaFile
  const v = verdict(f)
  ok(f.code === 1 && f.out.includes('row 3999') && v.kind === 'red' && v.rows.join() === 'the last row', `written to a file, the whole output is read: its last row red, so the verdict is red (${v.kind}: ${v.why}; ${f.out.length} bytes)`)
  // the control: the same run through a pipe, with the reader as busy, loses its end
  const p = await run(process.execPath, [rig], { cwd: dir, capture: 'pipe', onSpawn: busy })
  ok(p.code === 1 && !p.out.includes('the last row') && verdict(p).kind === 'inconclusive', `positive control: through a pipe, with the reader busy, the end is lost and the run reads as a crash (${verdict(p).why}; ${p.out.length} bytes)`)
  rmSync(dir, { recursive: true, force: true })
}

console.log('\nwhere it runs')
{
  ok(/not on a push to main/.test(skipHere({ GITHUB_EVENT_NAME: 'push' }) ?? ''), 'a push to main: not run, and says why')
  ok(skipHere({ GITHUB_EVENT_NAME: 'pull_request' }) === null && skipHere({}) === null, 'a pull request and a local run: run')
}

console.log('\nthe waiver line')
{
  const w = waivers('Refactor x\n\nRed-on-base: none — a rename, nothing behaves differently\nRed-on-base: test-b.ts none - the row covers old behaviour\nRed-on-base: none —\n')
  ok(w.length === 2 && w[0].rig === null && /a rename/.test(w[0].reason) && w[1].rig === 'test-b.ts', `a whole-change and a per-rig waiver; one with no reason is not a waiver (${w.length})`)
  ok(!!waiverFor([w[1]], 'scripts/test-b.ts') && !waiverFor([w[1]], 'scripts/test-a.ts'), 'a per-rig waiver covers that rig only')
  ok(waivers('Red-on-base: maybe later\n').length === 0, 'a line that is not "none — <reason>" waives nothing')
}

// ---- end to end: check.mjs in small repositories, a few at once
console.log('\nthe check, end to end')
const work = mkdtempSync(join(tmpdir(), 'bento-red-on-base-'))
const STEPS = (rigs) => `name: CI (x)
jobs:
  rigs:
    runs-on: ubuntu-latest
    steps:
${rigs.map((r) => `      - name: ${r}\n        run: node scripts/${r}\n`).join('')}`
const RIG = (rows) => `let bad = 0
const ok = (c, m) => { if (!c) bad++; console.log(\`  \${c ? 'ok  ' : 'FAIL'}  \${m}\`) }
${rows}
process.exit(bad ? 1 : 0)
`
function repo(name) {
  const dir = join(work, name)
  const put = (f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text) }
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  mkdirSync(dir, { recursive: true })
  git('init', '-q', '-b', 'main')
  for (const f of ['scripts/check.mjs', 'scripts/lib', 'scripts/ci']) cpSync(join(root, f), join(dir, f), { recursive: true })
  // the check sets up an app's node_modules for a step on its runner: present here, and ignored
  put('.gitignore', 'node_modules/\n.cache-check/\n')
  put('slides/package-lock.json', '{}\n')
  put('slides/node_modules/.present', '')
  put('kernel/src/a.ts', 'export const a = (x: number) => x + 1\n')
  put('scripts/test-a.ts', RIG("import { a } from '../kernel/src/a.ts'\nok(a(1) === 2, 'a adds one')"))
  put('.github/checks/ci-x.yml', STEPS(['test-a.ts']))
  const commit = (msg) => { git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg); return git('rev-parse', 'HEAD') }
  const base = commit('base')
  return { dir, put, commit, git, base, ref: base }
}
const check = (r, env = {}) => new Promise((done) => {
  const c = spawn(process.execPath, ['scripts/check.mjs', '--affected', r.ref, '--no-cache'], {
    cwd: r.dir, env: { ...process.env, BENTO_CHECK_CACHE: join(r.dir, '.cache-check'), CI: '', GITHUB_ACTIONS: '', GITHUB_EVENT_NAME: '', ...env },
  })
  let out = ''
  c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
  c.on('close', (code) => done({ code, out }))
})
const scenarios = {
  // the change: a adds two; the rig's row now says so
  reaches(r) {
    r.put('kernel/src/a.ts', 'export const a = (x: number) => x + 2\n')
    r.put('scripts/test-a.ts', RIG("import { a } from '../kernel/src/a.ts'\nok(a(1) === 3, 'a adds two')"))
  },
  // the change is real, but the new row tests what held before
  misses(r) {
    r.put('kernel/src/a.ts', 'export const a = (x: number) => x + 1\nexport const twice = (x: number) => 2 * x\n')
    r.put('scripts/test-a.ts', RIG("import { a } from '../kernel/src/a.ts'\nok(a(1) === 2, 'a adds one')\nok(a(2) === 3, 'a adds one to two')"))
  },
  waived(r) {
    scenarios.misses(r)
    r.commit('Tidy a\n\nRed-on-base: none — the new row covers behaviour that held before')
  },
  // the waiver, then a later commit that carries none
  earlier(r) {
    scenarios.waived(r)
    r.put('docs/notes.md', 'a later commit\n')
    r.commit('A later commit, no waiver')
  },
  // the change on a branch; main gains a commit with a waiver, merged in by a
  // catch-up whose own message carries one too: neither is the change's
  fromMain(r) {
    r.git('checkout', '-qb', 'pr')
    scenarios.misses(r)
    r.commit('Tidy a, no waiver')
    r.git('checkout', '-q', 'main')
    r.put('docs/main.md', 'main moves on\n')
    r.commit('Main moves on\n\nRed-on-base: none — main\'s own commit')
    r.git('checkout', '-q', 'pr')
    r.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-edit', '-m', 'Catch up with main\n\nRed-on-base: none — the catch-up merge', 'main')
  },
  // CI: GitHub's merge commit of the pull request into main, fetched at depth 2
  ci(r) {
    r.git('checkout', '-qb', 'pr')
    scenarios.waived(r)
    r.put('docs/notes.md', 'a later commit\n')
    r.commit('A later commit, no waiver')
    r.git('checkout', '-q', 'main')
    r.put('docs/main.md', 'main moves on\n')
    r.commit('Main moves on')
    r.git('checkout', '-q', 'pr')
    r.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-edit', '-m', 'Catch up with main', 'main')
    r.git('checkout', '-q', 'main')
    r.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', '-m', 'Merge pr into main', 'pr')
    r.git('branch', 'ci')
    r.git('reset', '-q', '--hard', 'HEAD^1')
    const clone = `${r.dir}-ci`
    execFileSync('git', ['clone', '-q', '--depth', '2', '--branch', 'ci', `file://${r.dir}`, clone], { stdio: 'ignore' })
    mkdirSync(join(clone, 'slides/node_modules'), { recursive: true })
    writeFileSync(join(clone, 'slides/node_modules/.present'), '')
    r.dir = clone
    r.ref = 'HEAD^1'
  },
  added(r) {
    r.put('kernel/src/c.ts', 'export const c = 3\n')
    r.put('scripts/test-c.ts', RIG("import { c } from '../kernel/src/c.ts'\nok(c === 3, 'c is three')"))
    r.put('.github/checks/ci-x.yml', STEPS(['test-a.ts', 'test-c.ts']))
  },
}
try {
  const runs = {}
  const names = Object.keys(scenarios)
  for (let i = 0; i < names.length; i += 4) {
    await Promise.all(names.slice(i, i + 4).map(async (n) => {
      const r = repo(n)
      scenarios[n](r)
      runs[n] = await check(r)
    }))
  }
  const said = (n, re) => re.test(runs[n].out)
  if (process.env.BENTO_ROB_SHOW) for (const n of names) console.log(`----- ${n}\n${runs[n].out}`)
  const show = (n) => `exit ${runs[n].code}; ${(runs[n].out.split('\n').find((l) => /red on base|RED |WAIVED/.test(l)) ?? runs[n].out.trim().split('\n').slice(-3).join(' | ')).trim().slice(0, 200)}`
  ok(runs.reaches.code === 0 && said('reaches', /^RED {2}test-a\.ts: 1 row red on base: a adds two/m) && said('reaches', /red on base: 1 shown, 0 waived, 0 not run, 0 failed/), `a changed row that reaches the change: red on base, the check passes (${show('reaches')})`)
  ok(said('reaches', /for the pull request:\n {2}test-a\.ts: base \w+: FAIL a adds two/), 'and it prints the line for the pull request')
  ok(runs.misses.code === 1 && said('misses', /FAIL red on base: test-a\.ts: passed on base/) && said('misses', /Red-on-base: test-a\.ts none — <reason>/), `a changed row that does not reach the change: green on base, the check FAILS and says how to waive (${show('misses')})`)
  ok(runs.waived.code === 0 && said('waived', /WAIVED {2}test-a\.ts: .*the new row covers behaviour that held before/) && said('waived', /0 shown, 1 waived/), `the same with a waiver commit: passes, printed as waived, never as shown (${show('waived')})`)
  ok(runs.earlier.code === 0 && said('earlier', /WAIVED {2}test-a\.ts: .*the new row covers behaviour that held before/), `a waiver in an earlier commit, a plain commit after it: still waived (${show('earlier')})`)
  ok(runs.fromMain.code === 1 && said('fromMain', /FAIL red on base: test-a\.ts: passed on base/) && !said('fromMain', /WAIVED/), `a waiver only in main's commits or the catch-up merge: not waived, the check FAILS (${show('fromMain')})`)
  ok(runs.ci.code === 0 && said('ci', /WAIVED {2}test-a\.ts: .*the new row covers behaviour that held before/), `CI's depth-2 merge commit, a catch-up merge as the tip, the waiver below it: waived (${show('ci')})`)
  ok(runs.added.code === 0 && said('added', /RED {2}test-c\.ts: it needs kernel\/src\/c\.ts, which the change adds/), `a new rig for a new module: red on base (${show('added')})`)
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
