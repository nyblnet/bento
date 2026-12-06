#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The quick check's own rig: the plan (scripts/lib/check-plan.mjs), the tiers
// (scripts/lib/test-tiers.mjs), the result cache (scripts/lib/check-cache.mjs),
// the sweep's bookkeeping (scripts/sweep.mjs) and release.mjs's sweep gate.
//
//   node scripts/test-check.mjs             every row
//   node scripts/test-check.mjs --clones    only the clone and base rows
//   node scripts/test-check.mjs --mutants   those rows, then their mutants
//
// The clone rows run in clones made under BENTO_TEST_CHECK_CLONES and kept
// there, when it is set; otherwise in this run's temporary folder.
//
// WHY. The quick check decides what runs on every pull request. If its plan
// stops seeing an import, a text read, a built shell or a changed CI step, the
// rigs behind it stop running per change and nothing goes red: the quick check
// passes MORE easily, the failure this repo's gates are built against. So each
// way a step can be reached is held here against a small repository built in a
// temporary folder, with a control beside it that must NOT be reached.

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APPS, keyFiles, releaseShells, planFor, previousTag, setupOf, shellKeyed, treeView, buildGraph, loadCatalog, annotate } from './lib/check-plan.mjs'
import { keyOf, workBlobs } from './lib/check-cache.mjs'
import { matchTier, entryMatches, ENTRIES } from './lib/test-tiers.mjs'
import { bisect, sinceGreen, isGreen, summaryLine } from './sweep.mjs'
import { cloneRows, cloneMutants } from './lib/check-clones.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// This rig runs inside a release check, whose job slots (BENTO_JOB_SLOTS) and mutant
// cache it would otherwise inherit: its own pools then queued for the busy run's
// slots (788 s once, 7 s alone). It tests those mechanisms with its own (and the
// memory ledger's, BENTO_JOB_MEMORY*, the same way).
for (const k of ['BENTO_JOB_MEMORY', 'BENTO_JOB_MEMORY_MB', 'BENTO_JOB_RUN_MB', 'BENTO_JOB_RUNS_FILE', 'BENTO_JOB_SLOTS', 'BENTO_JOB_SLOTS_N', 'BENTO_MUTANT_CACHE', 'BENTO_MUTANT_SINCE', 'BENTO_MUTANT_SINCE_LABEL', 'BENTO_MUTANT_JOBS', 'BENTO_RELEASE_APP']) delete process.env[k]
let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const onlyClones = process.argv.includes('--clones') || process.argv.includes('--mutants')
const tmp = mkdtempSync(join(tmpdir(), 'bento-test-check-'))
const clonesDir = process.env.BENTO_TEST_CHECK_CLONES ? join(process.env.BENTO_TEST_CHECK_CLONES, `run-${process.pid}`) : join(tmp, 'clones')
console.log('a local run never changes the clone, and the base is the right one or none')
try {
  cloneRows(root, clonesDir, ok)
  if (process.argv.includes('--mutants')) cloneMutants(root, clonesDir, ok)
} catch (e) { ok(false, `the clone rows threw: ${e.stack}`) }
if (process.env.BENTO_TEST_CHECK_CLONES) console.log(`  clones kept in ${clonesDir}`)
if (onlyClones) {
  rmSync(tmp, { recursive: true, force: true })
  console.log(`\n${checks - failures}/${checks} checks passed`)
  process.exit(failures ? 1 : 0)
}
console.log('')
const git = (...a) => execFileSync('git', ['-C', tmp, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (f, text) => { mkdirSync(dirname(join(tmp, f)), { recursive: true }); writeFileSync(join(tmp, f), text) }
const commit = (msg) => { git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg); return git('rev-parse', 'HEAD') }

try {
  // ---- a small repository shaped like this one
  put('kernel/src/a.ts', "export const a = 1\n")
  put('kernel/src/b.ts', "export const b = 2\n")
  put('kernel/src/c.ts', "import { a } from './a.ts'\nexport const c = a\n")
  put('slides/src/main.ts', "import { c } from '../../kernel/src/c.ts'\n// why: see 'docs/notes.md'\nconst why = 'docs/notes.md'\nconsole.log(c, why)\n")
  put('slides/package-lock.json', '{}\n')
  put('docs/notes.md', 'notes\n')
  put('scripts/test-imports.ts', "import { a } from '../kernel/src/a.ts'\nconsole.log(a)\n")
  put('scripts/test-far.ts', "import { c } from '../kernel/src/c.ts'\nconsole.log(c)\n")
  put('scripts/test-reads.mjs', "import { readFileSync } from 'node:fs'\nreadFileSync(new URL('../kernel/src/b.ts', import.meta.url))\n")
  put('scripts/test-joined.mjs', "import { join } from 'node:path'\nconst f = join(root, 'kernel', 'src', 'b.ts')\n")
  put('scripts/test-shell.mjs', "const shell = '../slides/dist-single/Bento_Slides.bento.html'\n")
  put('scripts/test-bundled.ts', "import { b } from '../kernel/src/b.ts'\n")
  put('scripts/test-lonely.ts', "// background: 'docs/notes.md'\nconsole.log('reads nothing')\n")
  put('scripts/test-thing-mutants.ts', "import './test-imports.ts'\n")
  put('scripts/test-ui-browser.mjs', "const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')\nconst s = '../slides/dist-single/Bento_Slides.bento.html'\n")
  put('scripts/shell-gate.mjs', "export const gate = 1\n")
  // another app, and another product, that use the same kernel file as slides
  put('dash/src/main.ts', "import { a } from '../../kernel/src/a.ts'\nconsole.log(a)\n")
  put('dash/package-lock.json', '{}\n')
  put('home/web/app.mjs', "export const home = 1\n")
  put('scripts/test-dash-x.ts', "import '../dash/src/main.ts'\n")
  put('scripts/test-home-x.mjs', "import '../home/web/app.mjs'\nimport { a } from '../kernel/src/a.ts'\nconsole.log(a)\n")
  put('scripts/test-gate-user.mjs', "import { gate } from './shell-gate.mjs'\nconst s = '../dash/dist-single/Bento_Dash.bento.html'\n")
  put('.github/actions/validate-shared/action.yml', `name: validate-shared
runs:
  using: composite
  steps:
    - name: Install
      working-directory: slides
      shell: bento-step {0}
      run: npm ci
    - name: Build
      working-directory: slides
      shell: bento-step {0}
      run: npm run build:single
    - name: imports
      shell: bento-step {0}
      run: node scripts/test-imports.ts
    - name: far
      shell: bento-step {0}
      run: node scripts/test-far.ts
    - name: reads
      shell: bento-step {0}
      run: node scripts/test-reads.mjs
    - name: joined
      shell: bento-step {0}
      run: node scripts/test-joined.mjs
    - name: shell
      shell: bento-step {0}
      run: node scripts/test-shell.mjs
    - name: bundled
      shell: bento-step {0}
      run: |
        slides/node_modules/.bin/esbuild scripts/test-bundled.ts --bundle --outfile="$RUNNER_TEMP/b.mjs"
        node "$RUNNER_TEMP/b.mjs"
    - name: lonely
      shell: bento-step {0}
      run: node scripts/test-lonely.ts
    - name: mutants
      shell: bento-step {0}
      run: node scripts/test-thing-mutants.ts
    - name: gate
      shell: bento-step {0}
      run: node scripts/shell-gate.mjs slides/dist-single/Bento_Slides.bento.html
    - name: dash-x
      shell: bento-step {0}
      run: node scripts/test-dash-x.ts
    - name: home-x
      shell: bento-step {0}
      run: node scripts/test-home-x.mjs
    - name: gate-user
      shell: bento-step {0}
      run: node scripts/test-gate-user.mjs
`)
  put('.github/workflows/ci-full.yml', `name: CI (full)
on:
  workflow_dispatch:
jobs:
  validate-builds:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/validate-shared
  x-browser:
    runs-on: ubuntu-latest
    steps:
      - name: browser
        run: |
          npm install --prefix "$RUNNER_TEMP/bento-browser" --no-package-lock --ignore-scripts playwright@1.0.0
          "$RUNNER_TEMP/bento-browser/node_modules/.bin/playwright" install --with-deps chromium
          echo "PLAYWRIGHT_MODULE=$RUNNER_TEMP/bento-browser/node_modules/playwright/index.mjs" >> "$GITHUB_ENV"
      - run: node scripts/test-ui-browser.mjs
`)
  put('scripts/test-zone-x.mjs', "import { a } from '../kernel/src/a.ts'\nconsole.log(a)\n")
  put('.github/actions/validate-home/action.yml', `name: validate-home
runs:
  using: composite
  steps:
    - name: zone-x
      shell: bento-step {0}
      run: node scripts/test-zone-x.mjs
`)
  put('.github/workflows/ci-home.yml', `name: CI (home)
on:
  workflow_dispatch:
jobs:
  validate-home:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/validate-home
`)
  git('init', '-q', '-b', 'main')
  const base = commit('base')

  const planOf = (edit) => {
    git('checkout', '-q', '--detach', base)
    edit()
    const head = commit('change')
    const p = planFor(tmp, base, head)
    git('checkout', '-q', '--detach', base)
    return { p, by: (name) => p.rigs.find((s) => s.name === name) }
  }

  console.log('setup steps are providers, not steps')
  ok(JSON.stringify(setupOf('npm ci', 'dash')) === '["install:dash"]', 'npm ci in a working directory installs that app')
  ok(JSON.stringify(setupOf('npm ci --prefix type\nnpm run build:single --prefix type')) === '["install:type","build:type"]', 'npm ci and build:single with --prefix')
  ok(setupOf('npm run build:sealtest\nnode ../scripts/test-seal-gate.mjs', 'slides') === null, 'a step that builds AND runs a rig is a rig step, run as written')

  console.log('\nwhat a change reaches')
  {
    const { p, by } = planOf(() => put('kernel/src/a.ts', 'export const a = 3\n'))
    ok(by('imports').distance === 1, `a rig importing the changed file is at distance 1 (got ${by('imports').distance})`)
    ok(by('far').distance === 2, `a rig importing it through another file is at distance 2 (got ${by('far').distance})`)
    ok(by('lonely').distance === Infinity, 'control: a rig that reads nothing of it is not reached')
    ok(by('reads').distance === Infinity, 'control: a rig reading kernel/src/b.ts is not reached by a.ts')
    ok(by('shell').distance >= 2 && by('shell').distance !== Infinity, `a rig reading slides' built shell is reached through the build (distance ${by('shell').distance})`)
    ok(by('shell').needs.includes('build:slides'), 'and needs the slides build')
    ok(JSON.stringify(p.wantBuilds) === '["slides"]', `shared code the build reads wants the representative build (${p.wantBuilds})`)
  }
  {
    const { by } = planOf(() => put('kernel/src/b.ts', 'export const b = 9\n'))
    ok(by('reads').distance === 1, `a rig reading the file as text (new URL literal) is at distance 1 (got ${by('reads').distance})`)
    ok(by('joined').distance === 1, `a rig naming it as join(root, 'kernel', 'src', 'b.ts') is at distance 1 (got ${by('joined').distance})`)
    ok(by('bundled').distance === 1, `a rig bundled by esbuild before it runs is read from the bundled file (got ${by('bundled').distance})`)
    ok(by('bundled').scripts.includes('scripts/test-bundled.ts'), 'and the bundled rig counts as the step\'s script (its tier and its needs come from it)')
    ok(by('shell').distance === Infinity, 'control: slides\' build does not read b.ts, so the shell rig is not reached')
  }
  {
    const { p, by } = planOf(() => put('docs/notes.md', 'more notes\n'))
    ok(p.rigs.every((s) => s.distance === Infinity), 'a docs-only change reaches no step')
    ok(by('imports').distance === Infinity && !p.wantBuilds.length, 'and builds nothing, though app source names the doc (it is bundled and reads no file)')
    ok(by('lonely').distance === Infinity, 'a rig naming the doc only in a comment is not reached')
  }
  {
    const { by } = planOf(() => put('scripts/test-lonely.ts', "console.log('changed')\n"))
    ok(by('lonely').distance === 0, 'a changed rig is at distance 0')
  }
  {
    const { by } = planOf(() => {
      const f = join(tmp, '.github/actions/validate-shared/action.yml')
      writeFileSync(f, readFileSync(f, 'utf8').replace('run: node scripts/test-lonely.ts', 'run: node --no-warnings scripts/test-lonely.ts'))
    })
    ok(by('lonely').distance === 0, 'a step whose CI definition changed is at distance 0')
    ok(by('imports').distance === Infinity, 'control: an unchanged step beside it is not reached')
  }

  console.log('\ntiers')
  {
    const { by } = planOf(() => put('kernel/src/a.ts', 'export const a = 4\n'))
    ok(by('imports').tier.tier === 'fast', 'a plain rig is fast')
    ok(by('mutants').tier.tier === 'full', 'a mutant suite is full')
    const step = by('node scripts/test-ui-browser.mjs')
    ok(!!step && step.needs.includes('browser') && step.tier.tier === 'full', 'a rig driving a browser is full unless it is a headless load')
    ok(by('gate').tier.pin === true, 'the splice gate is pinned: run whenever reached, whatever the budget')
  }
  ok(ENTRIES.every((e) => e.why && e.tier), 'every tier entry has a tier and a reason')
  ok(matchTier({ scripts: ['scripts/test-x.ts'], run: 'node scripts/test-x.ts', job: 'home-android-unit', needs: [] }).tier === 'deep', 'a step that needs an Android SDK is deep')
  ok(entryMatches({ rig: '*-mutants.{ts,mjs}' }, { scripts: ['scripts/test-a-mutants.mjs'], run: '', job: '' }) && !entryMatches({ rig: '*-mutants.{ts,mjs}' }, { scripts: ['scripts/test-mutantsx.ts'], run: '', job: '' }), 'tier globs match whole names')

  console.log('\nthe release check\'s scope: since the app\'s previous tag')
  {
    git('checkout', '-q', '--detach', base)
    git('tag', 'v1.0.0', base); git('tag', 'v1.10.0', base); git('tag', 'spaces-v0.1.0', base)
    put('docs/notes.md', 'release notes\n')
    const rel = commit('release')
    git('tag', 'v1.11.0', rel)
    ok(previousTag(tmp, 'slides', rel) === 'v1.10.0', `a release commit's own tag is skipped, and versions sort as numbers (got ${previousTag(tmp, 'slides', rel)})`)
    ok(previousTag(tmp, 'spaces', rel) === 'spaces-v0.1.0', 'an app\'s tags carry its prefix (spaces-v…), and slides\' bare v… are not its')
    ok(previousTag(tmp, 'dash', rel) === null, 'no earlier tag: null, so the release check refuses rather than guessing')
    git('checkout', '-q', '--detach', base)
  }

  console.log('\nthe release check covers only what the app ships (maintainer, 2026-12-05)')
  {
    git('checkout', '-q', '--detach', base)
    put('kernel/src/a.ts', 'export const a = 6\n')
    const head = commit('a kernel change slides bundles')
    const all = planFor(tmp, base, head)
    const rel = planFor(tmp, base, head, { release: 'slides' })
    git('checkout', '-q', '--detach', base)
    const at = (p, name) => p.rigs.find((x) => x.name === name)
    ok(rel.scope.files.has('kernel/src/a.ts') && rel.scope.files.has('slides/src/main.ts') && !rel.scope.files.has('dash/src/main.ts'), 'what slides ships: its build\'s inputs (kernel/src it bundles), not another app\'s source')
    ok(rel.scope.files.has('scripts/shell-gate.mjs'), 'and the release machinery (the shell gate)')
    ok(at(rel, 'imports').distance === 1 && at(rel, 'shell').distance !== Infinity, 'a kernel rig and a slides shell rig the change reaches still run')
    ok(at(all, 'dash-x').distance !== Infinity && at(rel, 'dash-x').distance === Infinity, 'a dash rig reaching the same kernel file through dash/src runs in the full plan (control) but not in slides\' release')
    ok(at(all, 'home-x').distance !== Infinity && at(rel, 'home-x').distance === Infinity, 'a rig of another product (home/web) importing that kernel file directly is that product\'s: not in slides\' release')
    ok(at(rel, 'gate-user').distance === Infinity, 'a rig running the shell gate on another app\'s shell is that app\'s, though the gate is release machinery')
    ok(at(all, 'zone-x').distance !== Infinity && at(rel, 'zone-x').distance === Infinity, 'a rig registered in another product\'s CI file (validate-home), reading only shared kernel code, is that product\'s')
    ok(rel.scope.out.some((x) => x.name === 'dash-x') && rel.scope.out.some((x) => x.name === 'home-x'), 'and the plan says what it left to the other releases')
  }

  console.log('\nprerequisites are checked before the run: NOT RUN, with what is missing')
  {
    const { enginesOf, missingFor } = await import('./lib/prereqs.mjs')
    // (tool names spelt apart: this file's own text must not read as calling them, or the
    // release check would hold test-check.mjs to Xcode, a JDK and an Android device)
    const [XB, GW, AD] = ['xcode|build', './grad|lew', 'ad|b'].map((t) => t.replace('|', ''))
    const texts = { 'scripts/test-w.mjs': "for (const e of ['chromium', 'webkit']) await pw[e].launch()\n", 'scripts/test-c.mjs': 'await pw.chromium.launch()\n', 'scripts/test-sw.mjs': `execFileSync('${XB}', ['test'])\n`, 'scripts/test-dev.mjs': `// needs the debug build (${GW} installDebug in home/android)\nconst adb = (...a) => execFileSync('${AD}', a)\n` }
    const graph = { has: (f) => f in texts, imports: new Map(), read: (f) => texts[f] ?? null }
    const catalog = { jobs: [{ id: 'j', steps: [{ run: '"$RUNNER_TEMP/bento-browser/node_modules/.bin/playwright" install --with-deps chromium webkit' }] }] }
    const step = (id, script, extra = {}) => ({ id, run: `node ${script}`, env: {}, job: 'j', needs: ['browser'], scripts: [script], ...extra })
    const w = step('w', 'scripts/test-w.mjs'), c = step('c', 'scripts/test-c.mjs'), e = step('e', 'scripts/test-c.mjs', { env: { BENTO_BROWSER: 'webkit' }, run: 'BENTO_BROWSER=webkit node scripts/test-c.mjs' })
    const sw = { ...step('sw', 'scripts/test-sw.mjs'), needs: [] }
    ok(enginesOf(w, catalog, graph).join() === 'chromium,webkit' && enginesOf(c, catalog, graph).join() === 'chromium', 'a rig drives the engines its job installs and its own code names (only chromium for one that names no other)')
    const engines = new Map([['chromium', '/x'], ['webkit', null], ['firefox', null]])
    const miss = missingFor([w, c, e, sw], { catalog, graph, engines, version: '1.0.0', probe: (cmd) => ({ status: cmd === XB ? 1 : 0 }) })
    ok(/webkit is not installed/.test(miss.get('w') ?? '') && /webkit/.test(miss.get('e') ?? ''), 'webkit missing: its rigs are NOT RUN, named, with the install command')
    ok(!miss.has('c'), 'control: a chromium-only rig in the same job runs')
    ok(/Xcode is missing/.test(miss.get('sw') ?? ''), 'a toolchain whose check command fails: NOT RUN')
    const dev = { ...step('dev', 'scripts/test-dev.mjs'), needs: [] }
    const noDevice = missingFor([dev], { catalog, graph, engines, probe: (cmd) => (cmd === AD ? { status: 0, stdout: 'List of devices attached\n\n' } : { status: 1 }) })
    ok(/Android device or emulator/.test(noDevice.get('dev') ?? '') && !/JDK/.test(noDevice.get('dev') ?? ''), 'a device rig: adb with no device attached is its missing need; the gradle wrapper named in a comment is not a JDK need')
    ok(!missingFor([dev], { catalog, graph, engines, probe: (cmd) => (cmd === AD ? { status: 0, stdout: 'List of devices attached\nemulator-5554\tdevice\n' } : { status: 1 }) }).has('dev'), 'control: with a device attached it runs')
    ok(missingFor([w], { catalog, graph, engines: null, probe: () => ({ status: 0 }) }).size === 0, 'engines not known yet (Playwright not installed): not judged now (check.mjs judges them once it is, before any step)')
    ok(/NOT RUN 1 for a prerequisite missing here/.test(summaryLine({ sha: 'c7', ok: false, failures: [], counts: {}, notRun: [{ id: 'w', prereq: true }] })), 'a release result with a missing prerequisite is red and says so')
  }

  console.log('\na step\'s time limit is hard: a hang is a named FAIL, never a stall')
  {
    const { run } = await import('./lib/run-step.mjs')
    const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('still waiting'), ms))])
    const deaf = ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"]
    const t0 = Date.now()
    const r = await within(run(process.execPath, deaf, { cwd: tmp, timeout: 300, group: true, killGrace: 700 }), 8000)
    ok(r !== 'still waiting' && r.timedOut && r.code === 124 && /timed out/.test(r.out), `a step that ignores SIGTERM (as Playwright's handler makes a rig) is stopped and named a timeout (${r === 'still waiting' ? r : `${r.code}, ${Date.now() - t0} ms`})`)
    ok(r !== 'still waiting' && r.ms >= 950, 'and it outlived the SIGTERM: the SIGKILL ended it (positive control for the escalation)')
    // control: the same step with SIGTERM alone is still running well after its limit
    const soft = run(process.execPath, deaf, { cwd: tmp, timeout: 300, group: true, killGrace: 60_000 })
    ok(await within(soft, 2000) === 'still waiting', 'control: without the SIGKILL it is still running 2 s on (the stall the limit exists for)')
    const pid = [...(await import('./lib/run-step.mjs')).running].at(-1)
    try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ }
    await soft
    // a process outside the step's group holding its output open
    const holder = ['-e', "const c = require('child_process').spawn('sleep', ['30'], { detached: true, stdio: ['ignore', 1, 2] }); console.log('holder ' + c.pid); c.unref()"]
    const h = await within(run(process.execPath, holder, { cwd: tmp, timeout: 60_000, group: true, pipeGrace: 500 }), 6000)
    const held = Number(/holder (\d+)/.exec(h === 'still waiting' ? '' : h.out)?.[1] ?? 0)
    ok(h !== 'still waiting' && h.code === 0 && held > 0, 'a step that exits while a process outside its group holds its output ends once it has exited, not when that process does')
    if (held) try { process.kill(held, 'SIGKILL') } catch { /* gone */ }
    // (red, a step may still be running: stop its group, ours by id)
    for (const g of (await import('./lib/run-step.mjs')).running) try { process.kill(-g, 'SIGKILL') } catch { /* gone */ }
  }

  console.log('\nonly a step that boots a shell in a browser is keyed on the shell\'s bytes')
  {
    const { p, by } = planOf(() => put('docs/notes.md', 'x\n'))
    const shell = by('shell'), ui = by('node scripts/test-ui-browser.mjs')
    ok(!shellKeyed(shell) && keyFiles(shell).has('slides/src/main.ts'), 'a step that reads a built shell without a browser keeps the build\'s sources in its key')
    ok(shellKeyed(ui) && !keyFiles(ui).has('slides/src/main.ts'), 'a step that boots the shell in a browser is keyed on the shell, not its sources')
    // security's probe (#1009 R1): an unused, unsandboxed iframe appended to slides/src/main.ts
    git('checkout', '-q', '--detach', base)
    const before = keyOf(keyFiles(shell).keys(), workBlobs(tmp), { sig: shell.signature })
    put('slides/src/main.ts', readFileSync(join(tmp, 'slides/src/main.ts'), 'utf8') + 'export function probeUnusedFrame() { return document.createElement("iframe") }\n')
    const after = keyOf(keyFiles(shell).keys(), workBlobs(tmp), { sig: shell.signature })
    ok(before !== after, 'the probe in slides/src/main.ts changes that step\'s key, so it reruns (it is never cached green)')
    git('checkout', '-q', '--', '.')
    void p
  }
  {
    const v = treeView(root), g = buildGraph(v), c = loadCatalog(v); annotate(c, g)
    const fs = c.steps.find((x) => x.scripts?.includes('scripts/test-frame-sandbox.mjs'))
    ok(!!fs && !shellKeyed(fs) && keyFiles(fs).has('slides/src/main.ts') && keyFiles(fs).has('kernel/src/anim.ts'), 'test-frame-sandbox (it scans every app\'s and kernel\'s sources) is keyed on them, slides/src/main.ts and kernel/src included')
  }

  console.log('\na release builds only the shells its steps read')
  {
    const v = treeView(root), g = buildGraph(v), c = loadCatalog(v); annotate(c, g)
    const by = (rig) => c.steps.filter((x) => x.scripts?.includes(`scripts/${rig}`))
    const sealedOf = (s) => s?.needs.filter((n) => n.startsWith('sealtest:')).join() ?? 'none'
    const [title] = by('test-slides-sealed-title-browser.mjs'), [dashSealed] = by('test-dash-sealed-browser.mjs')
    ok(sealedOf(title) === 'sealtest:slides', `a rig that opens slides' test shell through lib/sealed-boot.mjs (whose table lists four) needs slides' alone (got ${sealedOf(title)})`)
    ok(sealedOf(dashSealed) === 'sealtest:dash', `control: dash's sealed rig through the same helper needs dash's (got ${sealedOf(dashSealed)})`)
    const [fs] = by('test-frame-sandbox.mjs'), [nul] = by('test-save-no-nul.mjs')
    ok(fs.builds.length > 1 && releaseShells(fs, 'slides').builds.join() === 'slides' && !releaseShells(fs, 'slides').needs.some((n) => /^build:(?!slides)/.test(n)), `a rig that scans each built shell on its own and notes one not built reads only slides' in its release (CI builds ${fs.builds.join(', ')})`)
    ok(releaseShells(nul, 'slides').builds.join() === nul.builds.join() && nul.builds.includes('spaces'), 'control: a rig that FAILS without spaces\' shell (save-no-nul) keeps it in slides\' release')
    const every = { builds: [...APPS], needs: APPS.map((a) => `build:${a}`) }
    ok(releaseShells(every, 'slides').builds.join() === 'slides' && releaseShells(every, 'slides').needs.join() === 'build:slides', 'a rig whose shell path names no app (every app\'s) reads only this app\'s')
    ok(releaseShells({ builds: ['dash', 'spaces'], needs: [], perShell: true }, 'slides').builds.join() === 'dash,spaces', 'a per-shell rig that does not read this app\'s shell keeps what it reads')

    // ...and that rig's --require-built follows the same scope: in slides' release
    // (check.mjs names the app in BENTO_RELEASE_APP) slides' shell is the one it
    // requires and the one built; in CI every shell is. The real rig, on stand-in
    // shells (type's carries the allow-listed print frame the rig looks for, and
    // text enough after it that the rig's injected mutant frame is not beside it).
    const SHELL = { slides: 'Slides', spaces: 'Spaces', dash: 'Dash', type: 'Type', draw: 'Draw' }
    const sandboxRun = (missing, release) => {
      const dir = mkdtempSync(join(tmpdir(), 'fs-shells-'))
      for (const [a, n] of Object.entries(SHELL)) {
        if (missing.includes(a)) continue
        mkdirSync(join(dir, a, 'dist-single'), { recursive: true })
        writeFileSync(join(dir, a, 'dist-single', `Bento_${n}.bento.html`), a === 'type'
          ? `<!doctype html><script>const f=document.createElement('iframe');f.style.cssText='position:fixed;right:0;bottom:0;width:1px;height:1px'</script><p>${'type stand-in '.repeat(80)}</p>`
          : `<!doctype html><p>${a} stand-in</p>`)
      }
      const env = { ...process.env, BENTO_SHELLS_ROOT: dir }
      delete env.BENTO_RELEASE_APP
      if (release) env.BENTO_RELEASE_APP = release
      const r = spawnSync(process.execPath, [join(root, 'scripts/test-frame-sandbox.mjs'), '--require-built'], { env, encoding: 'utf8', timeout: 60_000 })
      rmSync(dir, { recursive: true, force: true })
      const out = `${r.stdout}${r.stderr}`
      return { code: r.status, out, required: Object.keys(SHELL).filter((a) => out.includes(`${a}/dist-single/Bento_${SHELL[a]}.bento.html is not built, and this run requires it`)) }
    }
    const all = sandboxRun([], null)
    ok(all.code === 0, `control: CI with every shell built passes the frame-sandbox rig (exit ${all.code})`)
    const relSlides = sandboxRun(['slides'], 'slides')
    ok(relSlides.code !== 0 && relSlides.required.join() === 'slides', `slides' release with slides' own shell missing FAILS on it (exit ${relSlides.code}, required ${relSlides.required.join() || 'none'})`)
    const relDash = sandboxRun(['dash'], 'slides')
    ok(relDash.code === 0 && relDash.out.includes('dash shell not built here'), `slides' release with only dash's shell missing passes, dash noted (exit ${relDash.code})`)
    const relAll = sandboxRun(Object.keys(SHELL), 'slides')
    ok(relAll.code !== 0 && relAll.required.join() === 'slides', `slides' release with no shell built requires slides' alone (required ${relAll.required.join() || 'none'})`)
    for (const a of Object.keys(SHELL)) {
      const r = sandboxRun([a], null)
      ok(r.code !== 0 && r.required.join() === a, `CI with only ${a}'s shell missing FAILS on it (exit ${r.code}, required ${r.required.join() || 'none'})`)
    }
    const relKernel = sandboxRun(['dash'], 'kernel')
    ok(relKernel.code !== 0 && relKernel.required.join() === 'dash', `a release naming no shell (kernel) requires every shell: dash missing FAILS (required ${relKernel.required.join() || 'none'})`)
  }

  console.log('\nthe result cache keys on content')
  {
    git('checkout', '-q', '--detach', base)
    const b1 = workBlobs(tmp)
    const k1 = keyOf(['kernel/src/a.ts'], b1, { sig: 's' })
    put('docs/notes.md', 'unrelated edit\n')
    const k2 = keyOf(['kernel/src/a.ts'], workBlobs(tmp), { sig: 's' })
    put('kernel/src/a.ts', 'export const a = 5\n')
    const k3 = keyOf(['kernel/src/a.ts'], workBlobs(tmp), { sig: 's' })
    ok(k1 === k2, 'an edit to a file the step does not read keeps its key')
    ok(k1 !== k3, 'an uncommitted edit to a file it reads changes its key')
    ok(keyOf(['kernel/src/a.ts'], b1, { sig: 't' }) !== k1, 'a changed step definition changes its key')
    git('checkout', '-q', '--', '.')
  }

  console.log('\nthe sweep')
  {
    const dir = mkdtempSync(join(tmpdir(), 'bento-sweeps-'))
    const commits = ['c1', 'c2', 'c3', 'c4', 'c5']
    writeFileSync(join(dir, 'c2.json'), JSON.stringify({ sha: 'c2', ok: true }))
    const s = sinceGreen('c5', { dir, revList: () => [...commits].reverse().join('\n') })
    ok(s.green === 'c2' && s.commits.join() === 'c3,c4,c5', `commits since the last green sweep (${s.commits})`)
    const found = await bisect(['c3', 'c4', 'c5'], async (c) => c >= 'c4')
    ok(found.sha === 'c4', `bisect names the first bad commit (${found.sha})`)
    ok(isGreen('c2', dir) && !isGreen('c5', dir), 'only a commit with a green result is green')
    writeFileSync(join(dir, 'c6.release-slides.json'), JSON.stringify({ sha: 'c6', ok: true }))
    ok(isGreen('c6', dir, 'slides') && !isGreen('c6', dir, 'spaces') && !isGreen('c6', dir), 'a green release check counts for its own app only')
    writeFileSync(join(dir, 'c5.json'), JSON.stringify({ sha: 'c5', ok: false, failures: [{ label: 'test-x.ts' }], counts: {} }))
    ok(!isGreen('c5', dir) && /RED: test-x\.ts/.test(summaryLine(JSON.parse(readFileSync(join(dir, 'c5.json'), 'utf8')))), 'a red sweep names what failed')
    rmSync(dir, { recursive: true, force: true })
  }

  console.log('\nmutant scope: a mutant is rerun unless its kill is cached or nothing it depends on changed')
  {
    const { mutantScope } = await import('./lib/mutant-scope.mjs')
    const { isSkipLine } = await import('./lib/ci-skips.mjs')
    const keep = { c: process.env.BENTO_MUTANT_CACHE, s: process.env.BENTO_MUTANT_SINCE }
    const cache = mkdtempSync(join(tmpdir(), 'bento-mutant-cache-'))
    const probe = join(root, 'scripts', `.mutant-scope-probe-${process.pid}.txt`) // an untracked file: "changed"
    const suite = { suite: 'scripts/test-rk-mutants.ts', rigs: ['scripts/test-recovery.ts'] }
    const quiet = console.log
    try {
      delete process.env.BENTO_MUTANT_CACHE; delete process.env.BENTO_MUTANT_SINCE
      const off = await mutantScope(suite)
      ok(!off.on && !off.decide({ name: 'm' }, ['kernel/src/recovery.ts']).skip, 'off by default: run by hand, every mutant runs')
      process.env.BENTO_MUTANT_CACHE = cache
      const on = await mutantScope(suite)
      const m1 = { name: 'a mutant', file: 'recovery.ts', from: 'x', to: 'y' }
      const d1 = on.decide(m1, ['kernel/src/recovery.ts'])
      ok(!d1.skip, 'a mutant never killed before runs')
      on.record(d1, true)
      const again = on.decide(m1, ['kernel/src/recovery.ts'])
      ok(again.skip && /cached red/.test(again.why), 'killed once under the same content: not rerun, as "cached red"')
      const m2 = { ...m1, name: 'a survivor', to: 'z' }
      const d2 = on.decide(m2, ['kernel/src/recovery.ts']); on.record(d2, false)
      ok(!on.decide(m2, ['kernel/src/recovery.ts']).skip, 'a mutant that survived is never cached: it runs again')
      ok(!on.decide({ ...m1, to: 'w' }, ['kernel/src/recovery.ts']).skip, 'a changed mutation is a new mutant: it runs')
      writeFileSync(probe, 'changed\n')
      process.env.BENTO_MUTANT_SINCE = 'HEAD'
      const since = await mutantScope(suite)
      const u = since.decide({ name: 'fresh', from: 'p', to: 'q' }, ['kernel/src/recovery.ts'])
      ok(u.skip && /unchanged since/.test(u.why), `targets and the rig's reads unchanged since the base: not rerun, as "unchanged since" (${u.why?.slice(0, 40)})`)
      const c = since.decide({ name: 'fresh', from: 'p', to: 'q' }, [`scripts/.mutant-scope-probe-${process.pid}.txt`])
      ok(!c.skip, 'a target changed since the base: it runs')
      const lines = []
      console.log = (l) => lines.push(String(l))
      since.notRerun('fresh', u.why)
      console.log = quiet
      ok(lines.length === 1 && /^\s+NOT RERUN /.test(lines[0]) && !isSkipLine(lines[0]) && !/^\s*ok\b/.test(lines[0]), 'a mutant not rerun prints NOT RERUN: never a pass, and not a rig skip either')
      ok(/NOT RERUN 1: 1 unchanged/.test(since.summary()), 'and the summary counts it apart from kills')
    } finally {
      console.log = quiet
      rmSync(probe, { force: true }); rmSync(cache, { recursive: true, force: true })
      if (keep.c === undefined) delete process.env.BENTO_MUTANT_CACHE; else process.env.BENTO_MUTANT_CACHE = keep.c
      if (keep.s === undefined) delete process.env.BENTO_MUTANT_SINCE; else process.env.BENTO_MUTANT_SINCE = keep.s
    }
  }

  console.log('\nmutants judged in their own section: the map is derived and a wrong one goes red')
  {
    const { rowsOf, sectionsFor, parseOnly } = await import('./lib/row-map.mjs')
    const run = ['=== builds (chromium) {builds}', '  ok    the build refuses a bad origin', '=== [T2] the network {t2}', '  ok    nothing goes anywhere (0)', '  ok    a planted request is seen',
      '=== [S7] the store {s7}', '  ok    the port answers once', '  FAIL  a row red unmutated', '=== an unkeyed tail', '  ok    a row outside every section'].join('\n')
    const rows = rowsOf(run)
    ok(rows.length === 6 && rows[1].key === 't2' && rows[3].key === 's7' && rows[5].key === null, `the rows of a run, each with its section's key (${rows.map((r) => r.key).join(',')})`)
    ok(JSON.stringify(sectionsFor('nothing goes anywhere', rows)) === '["t2"]', 'a judged row maps to the section that printed it')
    const throws = (f) => { try { f(); return '' } catch (e) { return e.message } }
    ok(/no row of the unmutated run matches/.test(throws(() => sectionsFor('a row that does not exist', rows))), 'a judged row the unmutated run never printed is an error (the suite goes red)')
    ok(/red unmutated/.test(throws(() => sectionsFor('a row red unmutated', rows))), 'a judged row that is red unmutated is an error: a mutant turning it red would prove nothing')
    ok(/outside every keyed section/.test(throws(() => sectionsFor('outside every section', rows))), 'a judged row outside every keyed section is an error')
    const sub = rowsOf('=== row {library-byte}\n=== library-byte: the rig\'s own header\n  FAIL  mismatch (got ok)\n=== row {frame-csp}\n  ok    fine', { subheaders: true })
    ok(sub[0].key === 'library-byte' && !sub[0].ok && sub[1].key === 'frame-csp', 'with subheaders, a rig\'s own header inside a keyed row keeps the row\'s key (the tripwire rig)')
    ok(JSON.stringify(parseOnly('t2, nope', ['builds', 't2']).unknown) === '["nope"]', 'a section key the rig does not have is reported')
    const r = spawnSync(process.execPath, [join(root, 'scripts/test-home-web.mjs')], { env: { ...process.env, BENTO_HW_ONLY: 'no-such-section' }, encoding: 'utf8', timeout: 60_000 })
    ok(r.status === 1 && /BENTO_HW_ONLY names no section of this rig: no-such-section/.test(r.stdout), `the rig refuses a section it does not have, before building anything (exit ${r.status})`)
    const suite = readFileSync(join(root, 'scripts/test-home-web-mutants.mjs'), 'utf8')
    ok(/sectionsFor\(m\.expect, rows\)/.test(suite) && /rows = rowsOf\(c\.stdout/.test(suite) && /the unmutated rig passes every row/.test(suite), 'the home/web mutant suite derives each mutant\'s sections from its unmutated run of every row')
  }

  console.log('\nbrowser mutants side by side: the false-kill guard')
  {
    const { guardedKills } = await import('./lib/mutant-guard.mjs')
    // a scripted rig: each mutant's runs answer in turn, and every run records how many were running
    const script = { twice: [true, true], flaky: [true, false, false], late: [false, true], survivor: [false, false] }
    const calls = []
    let active = 0
    const once = async (m) => {
      active++
      const k = calls.filter((c) => c.m === m).length
      calls.push({ m, active })
      await new Promise((r) => setTimeout(r, 5))
      active--
      return { killed: script[m][k] }
    }
    const v = await guardedKills(Object.keys(script), once, { jobs: 4 })
    const by = Object.fromEntries(Object.keys(script).map((m, i) => [m, v[i]]))
    ok(by.twice.killed && by.twice.runs.length === 2 && by.twice.runs.every((r) => !r.alone), 'red on its row twice side by side: a kill, with no run alone')
    ok(!by.flaky.killed && by.flaky.runs.length === 3 && by.flaky.runs[2].alone, 'red once side by side, then not red alone: NOT a kill (the false kill the guard stops)')
    ok(by.late.killed && by.late.runs.length === 2 && by.late.runs[1].alone, 'not red side by side, red alone: a kill, decided alone')
    ok(!by.survivor.killed && by.survivor.runs.at(-1).alone, 'a survivor is decided by a run alone')
    const alone = calls.filter((c, i) => i >= calls.length - 3)
    ok(alone.every((c) => c.active === 1) && calls.slice(0, 4).some((c) => c.active > 1), `runs alone really are alone (in flight: ${calls.map((c) => c.active).join(',')})`)
    const one = await guardedKills(['a'], async () => ({ killed: true }), { jobs: 1 })
    ok(one[0].killed && one[0].runs.length === 1, 'one at a time (BENTO_MUTANT_JOBS=1) needs no guard: one run each')
  }

  console.log('\none machine-wide job budget: steps and the mutants inside them share it')
  {
    const { acquireSlot, makeSlots } = await import('./lib/job-slots.mjs')
    const dir = mkdtempSync(join(tmpdir(), 'bento-slots-'))
    const env = makeSlots(join(dir, 's'), 3)
    const keep = { d: process.env.BENTO_JOB_SLOTS, n: process.env.BENTO_JOB_SLOTS_N }
    Object.assign(process.env, env)
    try {
      const { pool } = await import('./lib/mutant-guard.mjs')
      // two "steps" hold two of the three slots; a suite inside a third step runs 6 mutants with 4 workers
      const stepA = await acquireSlot(), stepB = await acquireSlot()
      let active = 0, peak = 0
      const run = async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 40)); active-- }
      const p1 = pool([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 4, run)
      await new Promise((r) => setTimeout(r, 60))
      const peakWhileFull = peak
      stepA(); stepB()
      await p1
      ok(peakWhileFull === 2, `while the other steps hold the slots, the suite runs its own mutant plus the one free slot (${peakWhileFull} at once)`)
      ok(peak === 4, `when the steps finish, it widens into their slots, up to its workers (${peak} at once: its own run + 3 slots)`)
      // a slot whose owner died is taken back
      mkdirSync(join(env.BENTO_JOB_SLOTS, 'slot-0'), { recursive: true }); writeFileSync(join(env.BENTO_JOB_SLOTS, 'slot-0', 'pid'), '999999')
      mkdirSync(join(env.BENTO_JOB_SLOTS, 'slot-1'), { recursive: true }); writeFileSync(join(env.BENTO_JOB_SLOTS, 'slot-1', 'pid'), String(process.pid))
      mkdirSync(join(env.BENTO_JOB_SLOTS, 'slot-2'), { recursive: true }); writeFileSync(join(env.BENTO_JOB_SLOTS, 'slot-2', 'pid'), String(process.pid))
      const got = await Promise.race([acquireSlot(), new Promise((r) => setTimeout(() => r(null), 2000))])
      ok(typeof got === 'function', 'a slot whose owner died is taken back')
    } finally {
      if (keep.d === undefined) delete process.env.BENTO_JOB_SLOTS; else process.env.BENTO_JOB_SLOTS = keep.d
      if (keep.n === undefined) delete process.env.BENTO_JOB_SLOTS_N; else process.env.BENTO_JOB_SLOTS_N = keep.n
      rmSync(dir, { recursive: true, force: true })
    }
  }

  console.log('\nthe job budget\'s memory half: steps hold their measured peaks')
  {
    const J = await import('./lib/job-memory.mjs')
    // a process tree's resident size, from one ps (children of children counted, others not)
    const ps = '   10     1  1024\n   11    10  2048\n   12    11  1024\n   20     1  9999\n'
    ok(J.treeMb([10, 11, 20], ps).get(10) === 4 && J.treeMb([10], ps).get(10) === 4 && J.treeMb([11], ps).get(11) === 3, 'a tree\'s MB counts its children\'s children and nothing else')
    // and measured for real: a child holding 300 MB is seen holding it
    {
      const smp = J.sampler(100)
      const c = spawn(process.execPath, ['-e', 'const b = Buffer.alloc(300 * 2 ** 20, 1); setTimeout(() => b.length, 700)'], { stdio: 'ignore' })
      const w = smp.watch(c.pid)
      await new Promise((r) => c.on('close', r))
      const peak = w.stop()
      ok(peak >= 290 && peak < 1200, `a step's peak is measured from its process tree (a child holding 300 MB read as ${peak} MB)`)
    }
    ok(J.recordsWeight(0, 900) && !J.recordsWeight(64, 80) && !J.recordsWeight(1, 80) && !J.recordsWeight(null, 80) && !J.recordsWeight(0, 0),
      'only a run that exited 0 sets a step\'s weight: never one that printed its anchors and stopped (64), failed, or timed out')
    const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:      64000.\nPages active:   999999.\nPages inactive:  128000.\nPages speculative: 0.\nPages purgeable:  64000.\n'
    ok(J.availableMb(vm) === 4000 && J.defaultBudgetMb(4000, 131072) === 3000 && J.defaultBudgetMb(400000, 131072) === 65536 && J.defaultBudgetMb(100, 131072) === 2048,
      'the default budget: 3/4 of the free, inactive, speculative and purgeable pages, at most half the machine, at least 2 GB')
    ok(J.weightOf(J.measured(J.measured(null, 2000, 4), 600, 1)) === 600 && J.weightOf(J.measured(null, 2000, 4)) === 500 && J.weightOf(undefined) === null,
      'a step\'s weight is per run (its peak over the runs it had at once), the larger of its last two, null until measured')
    const dir = mkdtempSync(join(tmpdir(), 'bento-mem-'))
    const keep = Object.fromEntries(['BENTO_JOB_MEMORY', 'BENTO_JOB_MEMORY_MB', 'BENTO_JOB_RUN_MB', 'BENTO_JOB_RUNS_FILE', 'BENTO_JOB_SLOTS', 'BENTO_JOB_SLOTS_N'].map((k) => [k, process.env[k]]))
    const soon = (p, ms = 150) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))])
    try {
      const env = J.makeMemory(join(dir, 'm'), 1000)
      const d = env.BENTO_JOB_MEMORY
      const a = await J.acquireMemory(600, d, 1000)
      const pb = J.acquireMemory(600, d, 1000)
      ok(!(await soon(pb)), 'a step that does not fit beside the ones running waits')
      a()
      const b = await Promise.race([pb, new Promise((r) => setTimeout(() => r(null), 2000))])
      ok(typeof b === 'function', 'and runs when they give the memory back')
      b()
      const huge = await Promise.race([J.acquireMemory(5000, d, 1000), new Promise((r) => setTimeout(() => r(null), 2000))])
      ok(typeof huge === 'function', 'a step bigger than the whole budget runs, alone')
      huge()
      // in order: a small step that would fit waits behind a large one that does not
      const h = await J.acquireMemory(600, d, 1000)
      const big = J.acquireMemory(900, d, 1000)
      await new Promise((r) => setTimeout(r, 50))
      const small = J.acquireMemory(100, d, 1000)
      ok(!(await soon(small)), 'waiters are served in order: a small step does not overtake a large one waiting (no starvation)')
      h()
      const gotBig = await Promise.race([big, new Promise((r) => setTimeout(() => r(null), 2000))])
      const gotSmall = await Promise.race([small, new Promise((r) => setTimeout(() => r(null), 2000))])
      ok(typeof gotBig === 'function' && typeof gotSmall === 'function', 'and both run once the first gives its memory back (900 + 100 fit)')
      gotBig(); gotSmall()
      writeFileSync(join(d, 'hold-000000099-999999-900'), '')
      const afterDead = await Promise.race([J.acquireMemory(500, d, 1000), new Promise((r) => setTimeout(() => r(null), 2000))])
      ok(typeof afterDead === 'function', 'memory held by a process that died is taken back')
      afterDead()
      // the pool: a suite's further mutant runs each hold the per-run weight
      const runsFile = join(dir, 'runs')
      Object.assign(process.env, env, (await import('./lib/job-slots.mjs')).makeSlots(join(dir, 's'), 8), { BENTO_JOB_RUN_MB: '400', BENTO_JOB_RUNS_FILE: runsFile })
      const { pool } = await import('./lib/mutant-guard.mjs')
      let active = 0, peak = 0
      await pool([1, 2, 3, 4, 5, 6, 7, 8], 6, async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 60)); active-- })
      ok(peak === 3, `a suite's further runs fit the memory, not just the slots (8 slots, 1000 MB at 400 per run: ${peak} at once, its own + 2)`)
      ok(Number(readFileSync(runsFile, 'utf8')) === 3, 'and the suite reports the runs it had at once, so its peak reads per run')
      // a worker still waiting when the last item is done gives its wait up (security M1)
      {
        const S = (await import('./lib/job-slots.mjs'))
        Object.assign(process.env, S.makeSlots(join(dir, 's1'), 1))
        const step = await S.acquireSlot() // the suite's step holds the one slot (--jobs 1)
        const done = await soon(pool([1, 2, 3], 4, async () => { await new Promise((r) => setTimeout(r, 20)) }), 3000)
        step()
        ok(done, 'one slot, held by the suite\'s own step: a pool of 3 at 4 workers finishes (its idle workers stop waiting for a slot)')
      }
      {
        Object.assign(process.env, (await import('./lib/job-slots.mjs')).makeSlots(join(dir, 's2'), 8), J.makeMemory(join(dir, 'm2'), 1000), { BENTO_JOB_RUN_MB: '600' })
        const d2 = process.env.BENTO_JOB_MEMORY
        const suite = await J.acquireMemory(600, d2, 1000) // the suite's step
        const waiter = J.acquireMemory(500, d2, 1000) // a step queued ahead, larger than what is left beside the suite
        await new Promise((r) => setTimeout(r, 50))
        const p = pool([1, 2, 3, 4], 3, async () => { await new Promise((r) => setTimeout(r, 30)) })
        const finished = await soon(p, 4000)
        suite()
        const ran = await Promise.race([waiter, new Promise((r) => setTimeout(() => r(null), 3000))])
        ok(finished && typeof ran === 'function', `a suite holding memory, a larger step queued: the pool finishes and leaves the queue, and the step runs after it (pool ${finished ? 'finished' : 'HUNG'}, step ${ran ? 'ran' : 'never ran'})`)
        if (ran) ran()
      }
    } finally {
      for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
      rmSync(dir, { recursive: true, force: true })
    }
  }

  console.log('\nrelease.mjs waits for a green sweep')
  {
    const rel = readFileSync(join(root, 'scripts/release.mjs'), 'utf8')
    const gate = rel.indexOf('// RELEASE CHECK GATE')
    ok(gate > 0 && /isGreen\(head, SWEEPS, appKey\)/.test(rel.slice(gate)) && /process\.exit\(1\)/.test(rel.slice(gate, gate + 2000)), 'release.mjs refuses a commit without a green sweep')
    ok(gate > 0 && gate < rel.indexOf("execFileSync('npm', ['run', 'build:single']"), 'and refuses before it builds or signs anything')
    ok(/if \(!args\.includes\('--out'\)\)/.test(rel.slice(gate, gate + 1500)), 'a rehearsal (--out: a throwaway key, nothing published) is not held')
    ok(/--untracked-files=no/.test(rel.slice(gate, gate + 1500)), 'and a tree that differs from the swept commit is refused')
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
