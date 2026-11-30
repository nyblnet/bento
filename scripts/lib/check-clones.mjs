// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The clone rows of scripts/test-check.mjs: a check run locally never changes
// the clone it runs in, a CI checkout still gets what its rigs compare with,
// and the quick check's base is the right commit or it stops.
//
// Every row makes its own clones of a small repository over file://. Git may
// use no other protocol here, and reads no user or system configuration.
// The code under test is copied in, so a mutant is the same row run on an
// edited copy, never an edit to this checkout.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadCatalog, treeView } from './check-plan.mjs'

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT|GITHUB|BENTO|RUNNER)(_|$)/.test(k) && k !== 'CI'))
const ENV = { ...clean, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
// what check.mjs itself sets on any machine, with the CI=1 people set
const LOCAL = { CI: '1', GITHUB_WORKSPACE: '/w', RUNNER_TEMP: '/t' }
const ACTIONS = { ...LOCAL, GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123' }
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const short = (s) => String(s).slice(0, 10)

const FILES = { fetch: 'scripts/lib/ci-fetch.mjs', plan: 'scripts/lib/check-plan.mjs', check: 'scripts/check.mjs', dash: 'scripts/test-dash-dates-oldshell.ts' }

/** The clone's shared state: the shallow file, every ref, the config, and how much of main's history is there. */
function state(dir) {
  const common = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 8)
  const shallow = existsSync(join(common, 'shallow')) ? hash(readFileSync(join(common, 'shallow'))) : 'none'
  let main = 0
  try { main = git(dir, 'rev-list', '--count', 'refs/remotes/origin/main') } catch { /* no origin/main */ }
  return `shallow ${shallow}, refs ${hash(git(dir, 'for-each-ref'))}, config ${hash(readFileSync(join(common, 'config')))}, origin/main ${main} commits`
}

/** The rows, over `src` (this checkout's files, or a mutant's). Each returns { ok, got }. */
function rowsOver(root, dir, src) {
  let n = 0
  const code = join(dir, 'code')
  const upstream = join(dir, 'upstream')
  mkdirSync(join(code, 'scripts/lib'), { recursive: true })
  for (const f of readdirSync(join(root, 'scripts/lib')).filter((x) => x.endsWith('.mjs'))) cpSync(join(root, 'scripts/lib', f), join(code, 'scripts/lib', f))
  for (const k of ['fetch', 'plan', 'check']) writeFileSync(join(code, FILES[k]), src[k])
  // the dash rig's own extract(), run by itself on a given clone and commit
  const from = src.dash.indexOf('const git = (...args')
  const to = src.dash.indexOf('// ------------------------------------------------- the file THIS build writes')
  if (from < 0 || to < from) throw new Error('check-clones: the dash rig\'s extract() moved')
  writeFileSync(join(code, 'scripts/extract.ts'), `import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { shallowFetch } from './lib/ci-fetch.mjs'
const [ROOT, sha] = process.argv.slice(2)
const tmpdir = () => process.env.EXTRACT_TO!
const REFS = [{ name: 'old', ref: sha, fetch: [sha] }]
${src.dash.slice(from, to)}
console.log('RESULT ' + (extract(REFS[0]) ? 'extracted' : 'null'))
`)

  // upstream: six commits on main, a branch off the fifth, and an unrelated root
  mkdirSync(upstream)
  git(upstream, 'init', '-q', '-b', 'main')
  cpSync(join(code, 'scripts'), join(upstream, 'scripts'), { recursive: true })
  mkdirSync(join(upstream, '.github/actions/validate-x'), { recursive: true })
  writeFileSync(join(upstream, 'scripts/test-x.mjs'), 'console.log(1)\n')
  writeFileSync(join(upstream, '.github/actions/validate-x/action.yml'), 'name: x\nruns:\n  using: composite\n  steps:\n    - name: x\n      shell: bento-step {0}\n      run: node scripts/test-x.mjs\n')
  for (const d of ['dash', 'kernel']) { mkdirSync(join(upstream, d, 'src'), { recursive: true }); writeFileSync(join(upstream, d, 'src/a.ts'), 'a\n') }
  const main = []
  for (let i = 0; i < 6; i++) {
    writeFileSync(join(upstream, `main-${i}.md`), `${i}\n`)
    git(upstream, 'add', '-A'); git(upstream, 'commit', '-qm', `main ${i}`)
    main.push(git(upstream, 'rev-parse', 'HEAD'))
  }
  git(upstream, 'checkout', '-q', '-b', 'pr', main[4])
  writeFileSync(join(upstream, 'scripts/test-x.mjs'), 'console.log(2)\n')
  git(upstream, 'commit', '-qam', 'the change')
  const orphan = git(upstream, 'commit-tree', '-m', 'unrelated', `${main[0]}^{tree}`)
  git(upstream, 'update-ref', 'refs/heads/unrelated', orphan)
  git(upstream, 'checkout', '-q', 'main')
  const tip = main[5]
  const url = pathToFileURL(upstream).href

  /** A clone like a person's: full, a stale local main, and the change in a linked worktree (its path, or the clone's own). */
  const person = ({ worktree = true } = {}) => {
    const c = join(dir, `clone-${++n}`)
    execFileSync('git', ['clone', '-q', url, c], { env: ENV, stdio: 'pipe' })
    git(c, 'checkout', '-q', '--detach', 'origin/pr')
    git(c, 'update-ref', 'refs/heads/main', main[1])
    if (!worktree) return c
    git(c, 'worktree', 'add', '-q', '--detach', `${c}-wt`, 'origin/pr')
    return `${c}-wt`
  }
  /** A checkout like actions/checkout's: two commits of the branch, origin/main absent. */
  const ci = () => {
    const c = join(dir, `clone-${++n}`)
    execFileSync('git', ['clone', '-q', '--depth=2', '--single-branch', '--branch', 'pr', url, c], { env: ENV, stdio: 'pipe' })
    git(c, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
    return c
  }
  const node = (args, env = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 30_000, cwd: dir, env: { ...ENV, ...env } })
  /** mainCommit(clone): the commit, or the error. */
  const mainOf = (c, env) => {
    const r = node(['--input-type=module', '-e', `import { mainCommit } from ${JSON.stringify(pathToFileURL(join(code, FILES.fetch)).href)}\ntry { console.log(mainCommit(${JSON.stringify(c)})) } catch (e) { console.log('threw: ' + e.message) }`], env)
    return (r.stdout + r.stderr).trim()
  }
  const extract = (c, sha, env) => {
    const out = join(dir, `extracted-${++n}`)
    mkdirSync(out)
    return (/RESULT (\w+)/.exec(node([join(code, 'scripts/extract.ts'), c, sha], { ...env, EXTRACT_TO: out }).stdout) ?? [])[1] ?? 'crashed'
  }
  /** `check.mjs --affected … --dry-run` in a clone, from the clone's own copy. */
  const plan = (c, ...args) => {
    const r = node([join(c, 'scripts/check.mjs'), '--affected', ...args, '--dry-run'], { BENTO_CHECK_CACHE: join(dir, 'cache') })
    const base = /^ {2}base ([0-9a-f]{40}) \((.*)\): (\d+) changed files?$/m.exec(r.stdout)
    return { code: r.status, base: base?.[1] ?? null, files: Number(base?.[3] ?? -1), shallowNote: /clone is SHALLOW/.test(r.stdout), out: r.stdout, err: r.stderr.trim().replace(/\n\s*/g, ' | ') }
  }
  const stopped = (p, re) => p.code === 2 && /^check: STOPPED/.test(p.err) && re.test(p.err) && !/runs/.test(p.out)
  const saw = (p) => `exit ${p.code}, base ${p.base && short(p.base)}, ${p.files} files; stderr "${p.err.slice(0, 420)}"`
  /** Runs `f` on the clone and compares its state before and after. */
  const untouched = (c, f, want) => {
    const before = state(c), got = f(c), after = state(c)
    return { ok: before === after && want(got), got: `got "${String(got).slice(0, 130)}"; before [${before}]; after [${after}]` }
  }
  const threw = (g) => /^threw: origin\/main is not in this clone/.test(g)
  /** A shallow clone marked the way the incident did it: main's history cut under a person's clone. */
  const cut = () => { const c = person(); git(c, 'fetch', '-q', '--no-tags', '--depth=1', 'origin', 'main'); return c }

  return {
    'local: the Gate parity step\'s own commands change nothing': () => untouched(person(), (c) => {
      const lines = src.step.split('\n').filter((l) => l.trim() && !/^\s*node /.test(l)).join('\n')
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', lines || ':'], { cwd: c, env: { ...ENV, ...LOCAL }, encoding: 'utf8' })
      return `exit ${r.status} from [${lines}]`
    }, (g) => /^exit 0 /.test(g)),
    'local: main comes from the clone as it is': () => untouched(person(), (c) => mainOf(c, LOCAL), (g) => g === tip),
    'local: an old commit the dash rig lacks is not fetched, and is a failure': () => {
      const c = person()
      git(upstream, 'checkout', '-q', '--detach', main[2]); git(upstream, 'commit', '-q', '--allow-empty', '-m', 'late')
      const late = git(upstream, 'rev-parse', 'HEAD')
      git(upstream, 'update-ref', 'refs/heads/late', late); git(upstream, 'checkout', '-q', 'main')
      return untouched(c, () => extract(c, late, LOCAL), (g) => g === 'null')
    },
    'local: CI=1, GITHUB_WORKSPACE and RUNNER_TEMP do not make a shallow clone CI': () => untouched(ci(), (c) => mainOf(c, LOCAL), threw),
    'full clone: not even the runner\'s variables make it fetch': () => untouched(person({ worktree: false }), (c) => mainOf(c, ACTIONS), (g) => g === tip),
    'shallow clone with a worktree: not even the runner\'s variables make it fetch': () => {
      const c = ci()
      git(c, 'worktree', 'add', '-q', '--detach', `${c}-wt`)
      return untouched(`${c}-wt`, (w) => mainOf(w, ACTIONS), threw)
    },
    'no origin/main: an error, never local main': () => {
      const c = person()
      git(c, 'update-ref', '-d', 'refs/remotes/origin/main')
      return untouched(c, (w) => mainOf(w, LOCAL), threw)
    },
    'CI: a two-commit checkout gets main, and the commit the dash rig needs': () => {
      const c = ci()
      const had = git(c, 'for-each-ref', 'refs/remotes/origin/main')
      const m = mainOf(c, ACTIONS), x = extract(c, main[0], ACTIONS)
      return { ok: !had && m === tip && x === 'extracted', got: `origin/main before [${had}], after ${short(m)} (want ${short(tip)}); ${short(main[0])}: ${x}` }
    },
    'base: the merge-base with origin/main, though local main is older': () => {
      const p = plan(person())
      return { ok: p.code === 0 && p.base === main[4] && p.files === 1, got: `${saw(p)} (want ${short(main[4])}, 1 file; local main is ${short(main[1])})` }
    },
    'base: no common ancestor stops, though local main has one': () => {
      const c = person()
      git(c, 'update-ref', 'refs/remotes/origin/main', orphan)
      const p = plan(c)
      return { ok: stopped(p, /no common ancestor/) && !/SHALLOW/.test(p.err), got: saw(p) }
    },
    'base: a clone cut by a depth-1 fetch stops, and says how to fix it': () => {
      const c = cut()
      const before = state(c)
      const p = plan(c)
      return { ok: stopped(p, /no common ancestor.*SHALLOW.*\| git fetch --unshallow origin main \|.*EVERY.*worktree.*not run for you/) && state(c) === before, got: saw(p) }
    },
    'base: a shallow clone computes no base, though one is in sight': () => {
      const c = person()
      git(c, 'fetch', '-q', '--no-tags', '--depth=3', 'origin', 'main')
      const seen = git(c, 'merge-base', 'HEAD', 'origin/main')
      const p = plan(c)
      return { ok: seen === main[4] && stopped(p, /cannot be trusted.*SHALLOW/), got: `${saw(p)}; git's own merge-base ${short(seen)}` }
    },
    'base: no origin/main stops, though local main exists': () => {
      const c = person()
      git(c, 'update-ref', '-d', 'refs/remotes/origin/main')
      const p = plan(c)
      return { ok: stopped(p, /no commit origin\/main: run git fetch origin main/), got: saw(p) }
    },
    'base: a given commit that is not there stops': () => {
      const p = plan(person(), 'no-such-ref')
      return { ok: stopped(p, /no commit no-such-ref/), got: saw(p) }
    },
    'base: a given commit with no common ancestor stops': () => {
      const p = plan(person(), 'origin/unrelated')
      return { ok: stopped(p, /origin\/unrelated .* no common ancestor/), got: saw(p) }
    },
    'base: a given, present commit is used in a cut clone, which is named': () => {
      const p = plan(cut(), tip)
      return { ok: p.code === 0 && p.base === tip && p.shallowNote, got: `${saw(p)}, shallow note ${p.shallowNote} (want ${short(tip)})` }
    },
    'base: CI\'s HEAD^1 works in a two-commit checkout': () => {
      const p = plan(ci(), 'HEAD^1')
      return { ok: p.code === 0 && p.base === main[4] && p.files === 1, got: `${saw(p)} (want ${short(main[4])}, 1 file)` }
    },
    'base: --head plans from that commit\'s own merge-base, not HEAD\'s': () => {
      const c = person()
      const p = plan(c, '--head', main[2])
      return { ok: p.code === 0 && p.base === main[2] && p.files === 0, got: `${saw(p)} (want ${short(main[2])}, 0 files)` }
    },
  }
}

function sources(root) {
  const src = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, readFileSync(join(root, f), 'utf8')]))
  const step = loadCatalog(treeView(root)).steps.find((s) => /scripts\/test-gate-parity\.ts/.test(s.run ?? ''))
  if (!step) throw new Error('check-clones: no step runs test-gate-parity.ts')
  return { ...src, step: step.run }
}

export function cloneRows(root, dir, ok) {
  const rows = rowsOver(root, join(dir, 'rows'), sources(root))
  for (const [name, row] of Object.entries(rows)) { const r = row(); ok(r.ok, `${name}: ${r.got}`) }
}

/** Each brings one problem back; `row` is the row that must go red (and is green unmutated, above). */
const MUTANTS = [
  { name: 'the step fetches again', in: 'step', from: /^/, to: 'git fetch --no-tags --depth=1 origin main\n', row: 'local: the Gate parity step\'s own commands change nothing' },
  { name: 'the dash rig fetches again', in: 'dash', from: 'const why = shallowFetch(ROOT, [\'origin\', ...r.fetch])', to: 'const why = \'\'; git(\'fetch\', \'--depth=1\', \'origin\', ...r.fetch)', row: 'local: an old commit the dash rig lacks is not fetched, and is a failure' },
  { name: 'CI=1 counts as CI', in: 'fetch', from: 'env.GITHUB_ACTIONS !== \'true\' || !/^\\d+$/.test(env.GITHUB_RUN_ID ?? \'\')', to: '!env.CI', row: 'local: CI=1, GITHUB_WORKSPACE and RUNNER_TEMP do not make a shallow clone CI' },
  { name: 'a full clone may be fetched into', in: 'fetch', from: '!== \'true\') return \'the clone has', to: '=== \'x\') return \'the clone has', row: 'full clone: not even the runner\'s variables make it fetch' },
  { name: 'a shared clone may be fetched into', in: 'fetch', from: '.length !== 1)', to: '.length < 1)', row: 'shallow clone with a worktree: not even the runner\'s variables make it fetch' },
  { name: 'a missing origin/main becomes local main', in: 'fetch', from: '  } catch {\n    throw', to: '  } catch {\n    return call(root, [\'rev-parse\', \'main\'])\n    throw', row: 'no origin/main: an error, never local main' },
  { name: 'CI does not fetch either', in: 'fetch', from: 'if (!why) call(', to: 'if (false) call(', row: 'CI: a two-commit checkout gets main, and the commit the dash rig needs' },
  ...['base: no common ancestor stops, though local main has one', 'base: a clone cut by a depth-1 fetch stops, and says how to fix it'].map((row) => (
    { name: 'no common ancestor falls back to local main', in: 'plan', from: 'catch { /* none: below */ }', to: 'catch { common = git(root, [\'merge-base\', \'main\', head]).trim() }', row })),
  { name: 'a missing origin/main falls back to local main', in: 'plan', from: 'const tip = at(name)\n', to: 'const tip = at(name) ?? at(\'main\')\n', row: 'base: no origin/main stops, though local main exists' },
  { name: 'a given commit is never checked for a common ancestor', in: 'plan', from: '!(ref && shallow)', to: '!ref', row: 'base: a given commit with no common ancestor stops' },
  { name: 'a shallow clone alone refuses a given commit', in: 'plan', from: '!common && !(ref && shallow)', to: '!common', row: 'base: a given, present commit is used in a cut clone, which is named' },
  { name: 'the shallow clone is not named when it stops', in: 'plan', from: 'const fix = shallow ?', to: 'const fix = false ?', row: 'base: a clone cut by a depth-1 fetch stops, and says how to fix it' },
  { name: 'the repair command is missing', in: 'plan', from: "  '    git fetch --unshallow origin main',\n", to: '', row: 'base: a clone cut by a depth-1 fetch stops, and says how to fix it' },
  { name: 'the repair has no warning for other worktrees', in: 'plan', from: 'changes this clone for EVERY', to: 'changes it', row: 'base: a clone cut by a depth-1 fetch stops, and says how to fix it' },
  { name: 'a base computed in a shallow clone is used', in: 'plan', from: 'if (!ref && shallow) throw', to: 'if (false) throw', row: 'base: a shallow clone computes no base, though one is in sight' },
  { name: 'the changed files are not counted beside the base', in: 'check', from: ': ${plan.changed.length} changed file${', to: '${', row: 'base: the merge-base with origin/main, though local main is older' },
  { name: 'the shallow clone is not named when it runs', in: 'check', from: 'if (base?.shallow && !ON_CI)', to: 'if (false)', row: 'base: a given, present commit is used in a cut clone, which is named' },
  { name: 'the base is not printed', in: 'check', from: 'if (base) console.log(', to: 'if (false) console.log(', row: 'base: the merge-base with origin/main, though local main is older' },
  { name: 'the base is always HEAD\'s', in: 'check', from: 'opts.ref, opts.head || \'HEAD\')', to: 'opts.ref)', row: 'base: --head plans from that commit\'s own merge-base, not HEAD\'s' },
]

export function cloneMutants(root, dir, ok) {
  console.log('\nmutants: each brings a problem back, and its row goes red')
  const src = sources(root)
  MUTANTS.forEach((m, i) => {
    const text = src[m.in]
    const hits = typeof m.from === 'string' ? text.split(m.from).length - 1 : 1
    if (hits !== 1) return ok(false, `${m.name}: its line is in ${m.in} ${hits} times, not once`)
    const rows = rowsOver(root, join(dir, `mutant-${i}`), { ...src, [m.in]: text.replace(m.from, () => m.to) })
    const r = rows[m.row]()
    ok(!r.ok, `${m.name}: ${r.ok ? 'SURVIVED' : 'red'} on "${m.row}": ${r.got}`)
  })
}
