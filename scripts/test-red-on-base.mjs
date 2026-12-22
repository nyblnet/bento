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
//   - the same with a waiver commit: passes, and says it was waived; a waiver
//     that names no rig waives nothing, and the check says so
//   - a waiver in main, merged in, or in that merge's message: NOT read, so
//     main's history cannot waive the change's rigs (on the first scenario)
//   - CI's shape: a depth-2 clone of GitHub's merge commit; the pull request
//     has the waiver, then a plain commit, then a catch-up merge of main as its
//     tip: waived (the check reads every commit of the change, and deepens the
//     clone to reach them)
//   - a new rig for a new module: red on base, the module being absent there
//   - histories cloned as CI does, main far ahead: only the change's own waiver
//     is read, and none when the clone cannot show which commits are its own
// (a crash, a rigs-only change and a push to main are rows on the decisions;
// four end-to-end runs at once keep this rig in the fast tier: a fifth
// scenario is a second round, so fold a new row into one of the four)

import { execFile, execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import * as rob from './lib/red-on-base.mjs'
import { run } from './lib/run-step.mjs'

const { candidates, rowsIn, skipHere, testSide, verdict, waiverFor, waiverMessages, waivers } = rob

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

// ---- end to end: check.mjs in small repositories, a few at once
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
const exec = promisify(execFile)
let first = null // the first one built; the others are copies of its base
async function repo(name) {
  const dir = join(work, name)
  const put = (f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text) }
  const git = async (...a) => (await exec('git', ['-C', dir, ...a])).stdout.trim()
  const commit = async (msg) => { await git('add', '-A'); await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg); return git('rev-parse', 'HEAD') }
  if (first) {
    cpSync(first.at, dir, { recursive: true })
    return { dir, put, commit, git, base: first.base, ref: first.base }
  }
  mkdirSync(dir, { recursive: true })
  await git('init', '-q', '-b', 'main')
  for (const f of ['scripts/check.mjs', 'scripts/lib', 'scripts/ci']) cpSync(join(root, f), join(dir, f), { recursive: true })
  // the check sets up an app's node_modules for a step on its runner: present here, and ignored
  put('.gitignore', 'node_modules/\n.cache-check/\n')
  put('slides/package-lock.json', '{}\n')
  put('slides/node_modules/.present', '')
  put('kernel/src/a.ts', 'export const a = (x: number) => x + 1\n')
  put('scripts/test-a.ts', RIG("import { a } from '../kernel/src/a.ts'\nok(a(1) === 2, 'a adds one')"))
  put('.github/checks/ci-x.yml', STEPS(['test-a.ts']))
  const base = await commit('base')
  first = { at: `${dir}-base`, base }
  cpSync(dir, first.at, { recursive: true })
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
  // the change: a adds two, and the rig's row now says so; a new rig for a
  // new module c. On a branch: main meanwhile gains a commit carrying a
  // waiver, merged in by a catch-up whose own message carries one too
  async reaches(r) {
    await r.git('checkout', '-qb', 'pr')
    r.put('kernel/src/a.ts', 'export const a = (x: number) => x + 2\n')
    r.put('scripts/test-a.ts', RIG("import { a } from '../kernel/src/a.ts'\nok(a(1) === 3, 'a adds two')"))
    r.put('kernel/src/c.ts', 'export const c = 3\n')
    r.put('scripts/test-c.ts', RIG("import { c } from '../kernel/src/c.ts'\nok(c === 3, 'c is three')"))
    r.put('.github/checks/ci-x.yml', STEPS(['test-a.ts', 'test-c.ts']))
    await r.commit('a adds two; c')
    await r.git('checkout', '-q', 'main')
    r.put('docs/main.md', 'main moves on\n')
    await r.commit('Main moves on\n\nRed-on-base: test-a.ts none — main\'s own commit')
    await r.git('checkout', '-q', 'pr')
    await r.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-edit', '-m', 'Catch up with main\n\nRed-on-base: test-a.ts none — the catch-up merge', 'main')
  },
  // the change is real, but the new row tests what held before: not committed yet, after a commit with a waiver that names no rig
  async misses(r, unnamed = true) {
    if (unnamed) { r.put('docs/notes.md', 'x\n'); await r.commit('Notes\n\nRed-on-base: none — true of one row') }
    r.put('kernel/src/a.ts', 'export const a = (x: number) => x + 1\nexport const twice = (x: number) => 2 * x\n')
    r.put('scripts/test-a.ts', RIG("import { a } from '../kernel/src/a.ts'\nok(a(1) === 2, 'a adds one')\nok(a(2) === 3, 'a adds one to two')"))
  },
  async waived(r) {
    await scenarios.misses(r, false)
    await r.commit('Tidy a\n\nRed-on-base: test-a.ts none — the new row covers behaviour that held before')
  },
  // CI: GitHub's merge commit of the pull request into main, fetched at depth 2
  async ci(r) {
    await r.git('checkout', '-qb', 'pr')
    await scenarios.waived(r)
    r.put('docs/notes.md', 'a later commit\n')
    await r.commit('A later commit, no waiver')
    await r.git('checkout', '-q', 'main')
    r.put('docs/main.md', 'main moves on\n')
    await r.commit('Main moves on')
    await r.git('checkout', '-q', 'pr')
    await r.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-edit', '-m', 'Catch up with main', 'main')
    await r.git('checkout', '-q', 'main')
    await r.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', '-m', 'Merge pr into main', 'pr')
    await r.git('branch', 'ci')
    await r.git('reset', '-q', '--hard', 'HEAD^1')
    const clone = `${r.dir}-ci`
    await exec('git', ['clone', '-q', '--depth', '2', '--branch', 'ci', `file://${r.dir}`, clone])
    mkdirSync(join(clone, 'slides/node_modules'), { recursive: true })
    writeFileSync(join(clone, 'slides/node_modules/.present'), '')
    r.dir = clone
    r.ref = 'HEAD^1'
  },
}
// Set up together, then started here and read at the end: the checks run in
// processes of their own while this one waits below.
const runs = {}
const names = Object.keys(scenarios)
await repo('first')
const ready = await Promise.all(names.map(async (n) => { const r = await repo(n); await scenarios[n](r); return [n, r] }))
const started = (async () => {
  for (let i = 0; i < ready.length; i += 4) await Promise.all(ready.slice(i, i + 4).map(async ([n, r]) => { runs[n] = await check(r) }))
})()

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
  const viaFile = run(process.execPath, [rig], { cwd: dir, log: join(dir, 'file.log'), capture: 'file' })
  // the control: the same run through a pipe. One wait, with both of them running
  const viaPipe = run(process.execPath, [rig], { cwd: dir, capture: 'pipe', onSpawn: busy })
  const f = await viaFile, p = await viaPipe
  const v = verdict(f)
  ok(f.code === 1 && f.out.includes('row 3999') && v.kind === 'red' && v.rows.join() === 'the last row', `written to a file, the whole output is read: its last row red, so the verdict is red (${v.kind}: ${v.why}; ${f.out.length} bytes)`)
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
  ok(w.length === 2 && w[0].rig === null && /a rename/.test(w[0].reason) && w[1].rig === 'test-b.ts', `an unnamed line and a per-rig waiver; one with no reason is not a waiver (${w.length})`)
  ok(!waiverFor([w[0]], 'scripts/test-a.ts') && !waiverFor(waivers('Red-on-base: none none — x\n'), 'scripts/test-a.ts') && waiverFor(w, 'scripts/test-b.ts') === w[1], 'a line that names no rig waives none, also beside one that does')
  const idle = (text) => rob.idleLines?.(text, (rig) => /^(scripts\/)?test-[ab]\.ts$/.test(rig)) ?? null
  const bad = ['none — x', 'none because x', 'none', 'none —', 'none none — x', 'test-a.ts test-b.ts none — x', 'test-a.ts, test-b.ts none — x', 'test-a.ts,test-b.ts none — x', 'all none — x', '* none — x', 'test-a none — x', '`test-a.ts` none — x', 'test-a.ts none — <reason>'].map((l) => `Red-on-base: ${l}`)
  const silent = bad.filter((l) => waivers(l).some((x) => ['scripts/test-a.ts', 'scripts/test-b.ts'].some((rig) => waiverFor([x], rig))) || idle(l)?.length !== 1)
  ok(!silent.length, `${bad.length} lines that name no rig, several or none there is: each waives nothing, and the check says so (${silent.join(' | ') || 'all'})`)
  ok(idle('Red-on-base: test-a.ts none — x\r\nRed-on-base: scripts/test-b.ts NONE - y\n`Red-on-base:` lines, none of them\nRed-on-base: test-a.ts shown (section 12)\n')?.length === 0 && waivers('Red-on-base: test-a.ts none — x\r\n').length === 1, 'a line that names its rig, with a Windows line ending too, and a note on what was shown: not reported')
  ok(idle(`${bad[0]}\n${bad[0]}\n`)?.length === 1, 'the same line in two commits is reported once')
  ok(!!waiverFor([w[1]], 'scripts/test-b.ts') && !waiverFor([w[1]], 'scripts/test-a.ts'), 'a per-rig waiver covers that rig only')
  const named = (n) => [{ rig: n, reason: 'x' }]
  ok(!waiverFor(named('a.ts'), 'scripts/test-a.ts') && !waiverFor(named('st-b.ts'), 'scripts/test-b.ts'), 'the end of a rig\'s name is not its name: "a.ts none" does not waive test-a.ts')
  ok(!!waiverFor(named('scripts/test-a.ts'), 'scripts/test-a.ts') && !waiverFor(named('other/test-a.ts'), 'scripts/test-a.ts'), 'its full path is, and another folder\'s file of that name is not')
  ok(waivers('Red-on-base: maybe later\n').length === 0, 'a line that is not "none — <reason>" waives nothing')
}

console.log("\nwhose waiver it is, in CI's shape: GitHub's merge commit, cloned at depth 2")
{
  // Histories of empty commits, made in one git call: [name, parents, message, date].
  const clone = async (name, commits) => {
    const dir = join(work, `h-${name}`)
    await exec('git', ['init', '-q', '--bare', dir])
    const mark = new Map(commits.map(([n], i) => [n, i + 1]))
    const stream = commits.map(([n, parents, msg = n, at], i) => `commit refs/heads/c${i}\nmark :${i + 1}\ncommitter t <t@t> ${at ?? 1700000000 + i} +0000\ndata ${Buffer.byteLength(msg)}\n${msg}\n${parents.map((p, k) => `${k ? 'merge' : 'from'} :${mark.get(p)}\n`).join('')}\n`).join('')
    execFileSync('git', ['-C', dir, 'fast-import', '--quiet'], { input: `${stream}reset refs/heads/ci\nfrom :${commits.length}\n\n` })
    await exec('git', ['clone', '-q', '--depth', '2', '--branch', 'ci', `file://${dir}`, `${dir}-ci`])
    return `${dir}-ci`
  }
  const row = (tag, n, from) => Array.from({ length: n }, (_, i) => [`${tag}${i + 1}`, i ? [`${tag}${i}`] : from ? [from] : []])
  // main: twenty commits, one with a waiver, then the fork point
  const old = [...row('old', 20), ['waiver', ['old20'], 'Old work\n\nRed-on-base: test-a.ts none — main\'s old commit'], ['fork', ['waiver']]]
  const mine = ['mine', ['fork'], 'My change']
  const mineWaived = ['mine', ['fork'], 'My change\n\nRed-on-base: test-a.ts none — my own reason']
  const histories = {
    far: [...old, ...row('m', 60, 'fork'), mine, ['ci', ['m60', 'mine']]],
    // main merged a side branch that forked below the waiver. Its short path
    // shows the waiver's parent to be base's, while main's own path is still cut
    side: [...old, ...row('m', 90, 'fork'), ['side', ['old20']], ['merged', ['m90', 'side'], 'Merge side'], mine, ['ci', ['merged', 'mine']]],
    early: [...old, ...row('m', 60, 'fork'), mineWaived, ['later', ['mine']], ['catchup', ['later', 'm30'], 'Merge main\n\nRed-on-base: test-a.ts none — the merge'], ['last', ['catchup']], ['ci', ['m60', 'last']]],
    // read as a full clone: main's old commits carry later dates than its new ones
    skew: [...old.map(([n, p, m], i) => [n, p, m, 1900000000 + i]), ...row('m', 20, 'fork'), mine, ['ci', ['m20', 'mine']]],
    cut: [...old, ...row('m', 60, 'fork'), mineWaived, ['ci', ['m60', 'mine']]],
  }
  const at = Object.fromEntries(await Promise.all(Object.entries(histories).map(async ([n, commits]) => [n, await clone(n, commits)])))
  const read = (dir, more = {}) => { const info = {}; const w = waivers(waiverMessages(dir, 'HEAD^1', 'HEAD', { info, ...more })); return { w, info, say: `${w.map((x) => x.reason).join('; ') || 'none'}; ${JSON.stringify(info)}` } }

  const far = read(at.far)
  ok(!far.w.length && far.info.commits === 1, `main 60 commits past the fork point, an old commit of main's with a waiver: not read (${far.say})`)
  const side = read(at.side)
  ok(!side.w.length && side.info.commits === 1, `the same with a side branch merged into main: not read (${side.say})`)
  const early = read(at.early)
  ok(early.w.map((x) => x.reason).join() === 'my own reason' && early.info.commits === 3, `the change's own waiver, in its first commit, main 60 ahead: still read, from its 3 commits (${early.say})`)

  const skew = {}
  const late = waivers(waiverMessages(join(work, 'h-skew'), 'ci^1', 'ci', { info: skew }))
  ok(!late.length && skew.commits === 1, `a full clone, main's old commits dated by a clock that ran ahead: not read (${late.length}; ${JSON.stringify(skew)})`)

  const cut = at.cut
  let asked = 0
  const never = read(cut, { fetch: () => { asked++ } })
  ok(!never.w.length && never.info.unproven === true && asked === 6, `a history that stays cut however often it is asked for: no waivers, after 6 tries (${never.say})`)
  execFileSync('git', ['-C', cut, 'remote', 'remove', 'origin'])
  const gone = read(cut)
  ok(!gone.w.length && /NO waivers read/.test(rob.waiversLine?.(gone.info) ?? ''), `a history that cannot be fetched: no waivers, and the check says so (${rob.waiversLine?.(gone.info) ?? gone.say})`)
}

try {
  await started
  console.log('\nthe check, end to end')
  const said = (n, re) => re.test(runs[n].out)
  if (process.env.BENTO_ROB_SHOW) for (const n of names) console.log(`----- ${n}\n${runs[n].out}`)
  const show = (n) => `exit ${runs[n].code}; ${(runs[n].out.split('\n').find((l) => /red on base|RED |WAIVED/.test(l) && !/waivers read|NOT A WAIVER/.test(l)) ?? runs[n].out.trim().split('\n').slice(-3).join(' | ')).trim().slice(0, 200)}`
  ok(runs.reaches.code === 0 && said('reaches', /^RED {2}test-a\.ts: 1 row red on base: a adds two/m) && said('reaches', /red on base: 2 shown, 0 waived, 0 not run, 0 failed/), `a changed row that reaches the change: red on base, the check passes (${show('reaches')})`)
  ok(said('reaches', /for the pull request:\n {2}test-a\.ts: base \w+: FAIL a adds two/), 'and it prints the line for the pull request')
  ok(runs.misses.code === 1 && said('misses', /^FAIL red on base: test-a\.ts: passed on base.*Red-on-base: test-a\.ts none — <reason>/m), `a changed row that does not reach the change: green on base, the check FAILS and says how to waive (${show('misses')})`)
  ok(said('misses', /^NOT A WAIVER .*none — true of one row" waives nothing: a waiver names one rig/m) && !said('misses', /WAIVED/) && said('misses', /0 waived, 0 not run, 1 failed/), 'a commit before it has a waiver that names no rig: it waives nothing, and the check says so')
  ok(runs.waived.code === 0 && said('waived', /WAIVED {2}test-a\.ts: .*the new row covers behaviour that held before/) && said('waived', /0 shown, 1 waived/), `the same with a waiver commit: passes, printed as waived, never as shown (${show('waived')})`)
  ok(!said('reaches', /WAIVED/) && !said('reaches', /main's own commit|the catch-up merge/), `a waiver only in main's commits or in the catch-up merge's message: not read, the rigs are shown red on base (${show('reaches')})`)
  ok(runs.ci.code === 0 && said('ci', /WAIVED {2}test-a\.ts: .*the new row covers behaviour that held before/) && !said('ci', /FAIL red on base/), `a waiver in an earlier commit, then a plain commit, then a catch-up merge of main as the tip, on CI's depth-2 merge commit: waived (${show('ci')})`)
  ok(said('ci', /waivers read from the change's 2 commits \(the shallow clone deepened 1×\)/), `and it says it deepened the clone to read them, counting the commits it read and not the merge (${runs.ci.out.split('\n').find((l) => /waivers read/.test(l))?.trim()})`)
  ok(runs.reaches.code === 0 && said('reaches', /RED {2}test-c\.ts: it needs kernel\/src\/c\.ts, which the change adds/), `a new rig for a new module: red on base (${show('reaches')})`)
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
