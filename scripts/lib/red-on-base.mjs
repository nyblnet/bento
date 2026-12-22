// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Red on base: a change's new or changed rows must reach the change.
//
// For a change that edits SOURCE and also edits a RIG whose reads include that
// source, scripts/check.mjs runs the head's version of that rig against the
// base's source. It must go red there, on a row; the quick check already shows
// it green on the head. A row that held before the change still holds on base,
// so the rows that go red are exactly the ones the change made meaningful: no
// row names are parsed from the diff.
//
// This file holds the decisions, each held by scripts/test-red-on-base.mjs:
//   - testSide: which changed files are the rig's side (taken from the head)
//     and which are source (taken from the base);
//   - candidates: which planned steps must show red on base;
//   - verdict: what a base run's output means (red, green or inconclusive);
//   - waivers: the `Red-on-base: <rig> none — <reason>` trailer, for a rig
//     whose rows did not change behaviour (a refactor, a row for what already
//     held), read from every commit of the change (waiverMessages). One that
//     names no rig waives nothing (idleLines);
//   - materialize: the base tree, with the head's rig side laid on top.
// check.mjs runs the steps and reports; it never counts a waiver or a step it
// could not run as shown.

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

/** A push to main runs no red on base: the pull request it came from showed it, and its base is the merge's first parent. */
export const skipHere = (env) => env.GITHUB_EVENT_NAME === 'push' ? 'shown on the pull request, not on a push to main' : null

/** A file that is a rig's own (its rows, fixtures, the CI wiring and its scripts/ci helpers), never the source under test. */
const TEST_PATH = /^scripts\/(?:test-|qa-|ci\/)|(?:^|\/)fixtures\/|(?:^|\/)tests?\/|(?:^|\/)src\/test\/|^\.github\//
/** Neither side: prose, which no rig runs. */
const NEITHER = /\.md$/

/**
 * The changed files split into { test, source }. scripts/lib/* counts as test
 * when every file that imports it is itself on the test side (a rig helper);
 * a helper that product tooling imports is source.
 */
export function testSide(changed, graph) {
  const importers = new Map()
  for (const [f, outs] of graph.edges) for (const o of outs) {
    if (!importers.has(o)) importers.set(o, new Set())
    importers.get(o).add(f)
  }
  const memo = new Map()
  const isTest = (f, seen = new Set()) => {
    if (memo.has(f)) return memo.get(f)
    let r = TEST_PATH.test(f)
    if (!r && f.startsWith('scripts/lib/') && !seen.has(f)) {
      seen.add(f)
      const by = [...(importers.get(f) ?? [])]
      r = by.length > 0 && by.every((x) => isTest(x, seen))
    }
    memo.set(f, r)
    return r
  }
  const test = [], source = []
  for (const f of changed) {
    if (NEITHER.test(f)) continue
    ;(isTest(f) ? test : source).push(f)
  }
  return { test, source }
}

/**
 * The steps that must show red on base: each reached rig step whose OWN rows
 * changed, and which reads a changed source file. A rig's own rows are its
 * script, the test-side files that script imports directly (a rig helper of
 * its own), and fixtures it names directly. Not the CI wiring, not a helper
 * that many rigs share two imports down, not another rig it reads as text: a
 * change there is no new row of this rig's. One step per rig script (engine
 * variants run once: the one with the fewest settings, so Chromium).
 */
export function candidates(steps, { test, source }, graph = null) {
  const T = new Set(test), S = new Set(source)
  const by = new Map()
  for (const s of steps) {
    if (s.distance === Infinity) continue
    const rig = s.scripts.find((p) => /^scripts\/(?:test-|qa-)/.test(p))
    if (!rig) continue
    const own = new Set(s.scripts.filter((p) => T.has(p)))
    for (const p of s.scripts) for (const d of graph?.imports?.get(p) ?? []) if (T.has(d) && !/^scripts\/(?:test-|qa-)/.test(d)) own.add(d)
    for (const [f, d] of s.reads) if (d <= 1 && T.has(f) && /(?:^|\/)fixtures\//.test(f)) own.add(f)
    for (const f of own) if (f.startsWith('.github/')) own.delete(f)
    const src = [...s.reads.keys()].filter((f) => S.has(f))
    if (!own.size || !src.length) continue
    const prev = by.get(rig)
    const weight = (x) => Object.keys(x.env ?? {}).length + (/BENTO_BROWSER=|--chrome\b|--shard\b/.test(x.run) ? 10 : 0)
    if (!prev || weight(s) < weight(prev.step)) by.set(rig, { step: s, rig, rows: [...own], source: src })
  }
  return [...by.values()]
}

const FAIL_ROW = /^\s*(?:\[[^\]]*\]\s*)?(?:FAIL|✗|not ok)(?=[\s:]|$)[:\s]*(.*)$/
const OK_ROW = /^\s*(?:\[[^\]]*\]\s*)?(?:ok|✓|PASS)(?=[\s:]|$)[:\s]*(.*)$/

/** The `ok` and `FAIL` rows a run printed: { ok: [text], fail: [text] }. */
export function rowsIn(out) {
  const ok = [], fail = []
  for (const line of String(out).split('\n')) {
    const f = FAIL_ROW.exec(line)
    if (f) { fail.push(f[1].trim()); continue }
    const o = OK_ROW.exec(line)
    if (o) ok.push(o[1].trim())
  }
  return { ok, fail }
}

/**
 * What a run of the head's rig on the base's source means.
 *   red           exit ≠ 0 with at least one FAIL row: the change's rows reach it
 *   red (absent)  it could not load a file or an export the change ADDS: the
 *                 behaviour did not exist on base
 *   green         exit 0: the changed rows do not reach the change
 *   inconclusive  anything else (a crash, a timeout): proves nothing
 * `added`: repo paths the change adds; `source`: the changed source files;
 * `tree`: where the base ran (to read paths in error messages).
 */
export function verdict({ code, out, timedOut = false }, { added = [], source = [], tree = '' } = {}) {
  const rows = rowsIn(out)
  if (timedOut) return { kind: 'inconclusive', why: 'timed out on base', rows: rows.fail }
  if (code === 0) return { kind: 'green', why: `passed on base (${rows.ok.length} ok rows): the changed rows do not reach the change`, rows: [] }
  if (rows.fail.length) return { kind: 'red', why: `${rows.fail.length} row${rows.fail.length === 1 ? '' : 's'} red on base`, rows: rows.fail }
  const rel = (p) => (tree && p.startsWith(tree) ? relative(tree, p) : p).replace(/^file:\/\//, '').replace(/^\/+/, '')
  const text = String(out)
  const missing = [...text.matchAll(/Cannot find (?:module|package) '([^']+)'/g)].map((m) => rel(m[1].replace(/^file:\/\//, '')))
  const gone = added.find((a) => missing.some((m) => m === a || m.endsWith(`/${a}`)))
  if (gone) return { kind: 'red', why: `it needs ${gone}, which the change adds: the behaviour did not exist on base`, rows: [] }
  const exp = /The requested module '([^']+)' does not provide an export named '([^']+)'/.exec(text)
  if (exp && source.length) return { kind: 'red', why: `it needs the export ${exp[2]}, which the base's ${exp[1].split('/').pop()} lacks: the behaviour did not exist on base`, rows: [] }
  const first = text.split('\n').find((l) => /Error|error:/.test(l))?.trim().slice(0, 160) ?? `exit ${code}, no row printed`
  return { kind: 'inconclusive', why: `crashed on base without a red row: ${first}`, rows: [] }
}

/**
 * The waivers in commit messages: lines `Red-on-base: <rig> none — <reason>`. A
 * dash, en dash or em dash separates the reason, which must not be empty or left as
 * `<reason>`. A line that names no rig is listed with `rig: null`: it waives
 * nothing (waiverFor).
 */
export function waivers(messages) {
  const out = []
  for (const line of String(messages).split(/\r?\n/)) {
    const m = /^\s*Red-on-base:\s*(?:(\S+)\s+)?none\s*[—–-]+\s*(\S.*)$/i.exec(line)
    if (m && m[2].trim() !== '<reason>') out.push({ rig: m[1] && m[1].toLowerCase() !== 'none' ? m[1] : null, reason: m[2].trim() })
  }
  return out
}
/**
 * The waiver that covers `rig` (a repo path), if any: it names that rig's file or
 * full path exactly. One without a name used to cover every rig of the change, so
 * a reason given for one row switched the gate off for all the others.
 */
export const waiverFor = (list, rig) => list.find((w) => w.rig === rig || w.rig === rig.split('/').pop())
/**
 * What the check prints for each `Red-on-base: … none …` line that can waive nothing: one that
 * names no rig, several, or a file `known` does not know, or that the form does not
 * take. A line without "none" is a note on what was shown. The FAIL line of a rig that needs a waiver has the exact line for it.
 */
export function idleLines(messages, known = () => true) {
  const idle = String(messages).split(/\r?\n/).filter((l) => /^\s*(?:[-*]\s+)?Red-on-base\s*:.*\bnone\b/i.test(l) && !waivers(l).some((w) => w.rig && known(w.rig)))
  return [...new Set(idle.map((l) => l.trim().slice(0, 160)))].map((l) =>
    `NOT A WAIVER  "${l}" waives nothing: a waiver names one rig, as Red-on-base: <rig> none — <reason>. A rig that needs one is a FAIL line, with the line to add in a later commit`)
}

/**
 * The messages a waiver may come from: every commit of the change itself, from
 * `base` to the change's tip along first parents, merge commits left out. So a
 * waiver in an earlier commit still holds after a later commit, or after main is
 * merged in as a catch-up; and nothing main brings in (its commits, or the
 * merge's own message) can waive the change's rigs.
 *
 * The tip is `head`, except when `head` merges something into `base` (CI's
 * checkout of a pull request: GitHub's merge commit, first parent main's tip),
 * where it is that merge's second parent, the pull request's own tip.
 *
 * FAIL CLOSED. In a shallow clone (CI fetches depth 2) the walk can run past the
 * base side into main's OLD commits: they are ancestors of base, but the path to
 * them is cut. Main's history holds many waivers, and one read from it would
 * switch this gate off. So the messages are used only when the walk is PROVEN to
 * hold the change's own commits, all of them:
 *   - its last commit is not cut, so the walk ended at the base side and not at
 *     the end of the clone's history; and
 *   - every cut commit that base reaches is an ancestor of that last commit. A
 *     commit can be hidden from base only behind such a cut commit, and none can
 *     be behind its own ancestor (history has no cycles). So base does not reach
 *     the last commit, nor anything above it on the walk.
 * (That the last commit's parent is an ancestor of base proves nothing: a side
 * branch merged into main can reach that parent by a short path, while main's
 * own longer path, the one through the last commit, is still cut.)
 * Git lists the parent links and the walks are done here: `rev-list base..tip`
 * decides when to stop by commit dates, and a skewed clock makes it list commits
 * that base does reach, in a full clone too.
 * Until it is proven, the history of both sides is deepened, twice as far each
 * time; `fetch` is the deepening, injectable. Still unproven: no messages.
 *
 * `info` gets { commits, deepened, unproven }: how many commits' messages were
 * read, how many times the clone was deepened, and whether it gave up.
 */
export function waiverMessages(root, base, head = 'HEAD', { fetch = deepen, rounds = 6, info = {} } = {}) {
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }).trim()
  Object.assign(info, { commits: 0, deepened: 0, unproven: true })
  try {
    const sha = (r) => git('rev-parse', '--verify', '--quiet', `${r}^{commit}`)
    const baseSha = sha(base), headSha = sha(head)
    const [, first, second, more] = git('rev-list', '--parents', '-n', '1', headSha).split(' ')
    const tip = first === baseSha && second && !more ? second : headSha
    /** The change's own commits as this clone shows them, tip first, and whether that is proven. */
    const look = () => {
      const parents = new Map(git('rev-list', '--parents', baseSha, tip).split('\n').map((l) => { const [c, ...p] = l.split(' '); return [c, p] }))
      const cut = readShallow(git)
      const reach = (from) => { const seen = new Set([from]); for (const c of seen) for (const p of parents.get(c) ?? []) seen.add(p); return seen }
      const ofBase = reach(baseSha)
      const own = []
      for (let c = tip; c && !ofBase.has(c); c = parents.get(c)[0]) own.push(c)
      const last = own.at(-1), below = last ? reach(last) : null
      return { own: own.filter((c) => parents.get(c).length < 2), proven: !last || (!cut.has(last) && [...cut].every((c) => !ofBase.has(c) || below.has(c))) }
    }
    let { own, proven } = look()
    for (let i = 0; !proven; i++) {
      if (i >= rounds) return ''
      fetch(root, [tip, baseSha], 50 * 2 ** i)
      info.deepened++
      ;({ own, proven } = look())
    }
    const messages = own.length ? git('log', '--no-walk=unsorted', '--format=%B', ...own) : ''
    Object.assign(info, { commits: own.length, unproven: false })
    return messages
  } catch { return '' } // no such commit, or a history that could not be fetched
}
/** What the check prints about it. */
export const waiversLine = ({ commits, deepened, unproven }) => {
  const how = deepened ? ` (the shallow clone deepened ${deepened}×)` : ''
  return unproven
    ? `red on base: NO waivers read: this clone's history does not show which commits are the change's own${how}`
    : `red on base: waivers read from the change's ${commits} commit${commits === 1 ? '' : 's'}${how}`
}
/** The commits whose parents this clone lacks. Throws rather than guess. */
function readShallow(git) {
  const file = git('rev-parse', '--path-format=absolute', '--git-path', 'shallow')
  return new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [])
}
/** One deepening of a shallow clone, below every commit in `from`. No background gc: it would outlive the check. */
function deepen(root, from, by) {
  execFileSync('git', ['-C', root, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', `--deepen=${by}`, 'origin', ...from], { stdio: 'ignore', timeout: 30_000 })
}

/**
 * The base tree for a run: `base`'s files (git archive) in `dir`, the head's
 * test-side files laid on top, and the head's node_modules folders linked in.
 * Returns the files the change adds (absent at base).
 */
export function materialize(root, base, dir, { test = [], changed = [] } = {}) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const tar = execFileSync('git', ['-C', root, 'archive', '--format=tar', base], { maxBuffer: 1 << 30 })
  execFileSync('tar', ['-x', '-C', dir], { input: tar })
  for (const f of test) {
    const from = join(root, f)
    if (!existsSync(from)) { rmSync(join(dir, f), { force: true }); continue }
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    cpSync(from, join(dir, f))
  }
  const atBase = new Set(execFileSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', base], { encoding: 'utf8', maxBuffer: 1 << 30 }).split('\n'))
  for (const nm of ['node_modules', ...readdirNames(root).map((d) => `${d}/node_modules`), 'home/web/node_modules']) {
    const from = join(root, nm)
    if (existsSync(from) && !existsSync(join(dir, nm)) && existsSync(dirname(join(dir, nm)))) symlinkSync(from, join(dir, nm), 'dir')
  }
  // a git repository of its own: rigs that list the tree (git ls-files) see the base's files and the head's rigs
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 })
  g('init', '-q')
  g('add', '-A')
  // plumbing, so no hook or signing setting of this machine takes part
  const tree = g('write-tree').toString().trim()
  const who = { GIT_AUTHOR_NAME: 'red-on-base', GIT_AUTHOR_EMAIL: 'red-on-base@localhost', GIT_COMMITTER_NAME: 'red-on-base', GIT_COMMITTER_EMAIL: 'red-on-base@localhost' }
  const commit = execFileSync('git', ['-C', dir, 'commit-tree', tree, '-m', `base ${base} with the change's rigs`], { env: { ...process.env, ...who } }).toString().trim()
  g('update-ref', 'HEAD', commit)
  return changed.filter((f) => !atBase.has(f))
}
function readdirNames(root) {
  try { return execFileSync('git', ['-C', root, 'ls-tree', '--name-only', '-d', 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean) } catch { return [] }
}

/** The lines for a PR body: one per row, base and head. */
export function proofLines(rig, base, v, headOut) {
  const head = new Set(rowsIn(headOut ?? '').ok)
  if (!v.rows.length) return [`${rig}: base ${base.slice(0, 10)}: ${v.why}`]
  return v.rows.map((r) => `${rig}: base ${base.slice(0, 10)}: FAIL ${r}${head.has(r) ? ' / head: ok' : ''}`)
}
