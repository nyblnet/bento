// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The only place a check may fetch: a rig that compares against older code
// (main's, a tag's) gets it through here.
//
// WHY. CI checks out two commits, so such a rig has to fetch what it compares
// with, at depth 1. scripts/check.mjs runs the same steps on people's machines,
// and there `git fetch --depth=1` marks the whole clone shallow, for every
// worktree that shares it: main's history is cut off, and everything that needs
// a merge-base is wrong from then on. So a fetch happens only in a checkout
// that CI made. Anywhere else the rig uses what the clone already has, and
// fails if that is not enough.
//
// WHAT COUNTS AS CI. Not CI=1 (people set it), and not GITHUB_WORKSPACE or
// RUNNER_TEMP (check.mjs sets both on any machine). The runner's own variables
// are needed AND a clone that a depth-1 fetch cannot hurt: one that is already
// shallow, with no other worktree sharing it.

import { execFileSync } from 'node:child_process'

const call = (root, args, git = process.env.GIT ?? 'git') =>
  execFileSync(git, ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Why `root` is not a checkout CI made, or '' when it is one. */
export function notCi(root, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true' || !/^\d+$/.test(env.GITHUB_RUN_ID ?? '')) return 'not a GitHub Actions run'
  if (call(root, ['rev-parse', '--is-shallow-repository']) !== 'true') return 'the clone has its full history, which a depth-1 fetch would cut'
  if (call(root, ['worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree ')).length !== 1) return 'other worktrees share this clone'
  return ''
}

/** `git fetch --depth=1 …` in a checkout CI made; anywhere else, nothing. Returns why it did not fetch, or ''. */
export function shallowFetch(root, args, env = process.env) {
  const why = notCi(root, env)
  if (!why) call(root, ['fetch', '--depth=1', ...args])
  return why
}

/** origin/main's commit (fetched first in CI). Throws when the clone does not have it: never a skip. */
export function mainCommit(root, env = process.env) {
  const why = shallowFetch(root, ['--no-tags', 'origin', 'main'], env)
  try {
    return call(root, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/main^{commit}'])
  } catch {
    throw new Error(`origin/main is not in this clone${why ? `, and it was not fetched (${why}). Run: git fetch origin main` : ' after fetching it'}`)
  }
}
