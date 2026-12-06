// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A mutant suite's anchors, for scripts/test-mutant-anchors.mjs.
//
// Every text mutant names a `from` it replaces in a target file, and its suite
// refuses (NOT APPLIED) when that text is not there exactly once. But mutant
// suites are full tier: the quick check never runs them, so a change that
// rewrites a target's text breaks the anchor unseen until the release check.
// So each suite calls anchors() right after its MUTANTS are defined. Normally
// it does nothing. With BENTO_MUTANT_ANCHORS set it prints the suite's edits
// as one JSON line and exits with ANCHORS_EXIT (64), before any mutant runs.
// Never 0: the variable leaking into a real run (an export left in a shell)
// would otherwise pass every suite with no mutant run, and cache that pass.
// test-mutant-anchors.mjs, the only caller that expects 64,
// (fast tier) checks every `from` occurs exactly once in the working tree's file.
//
//   anchors('scripts/test-x-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: 'kernel/src/x.ts', from: m.from }] })))
//
// An edit with `elsewhere` (files) is one its suite places in another file when
// it is not in `file`: the anchor must then be in exactly one of those files.
//
// An edit marked `derived` anchors in a copy its rig rewrites before mutating, so
// it cannot be matched against the tree: the checker names it, never passes it.
//
// `edits` of one mutant are checked in order, each on the text the ones before
// it left (as a suite applies `and` edits). A suite that checks several edits
// against the original text passes them as separate entries.
import { writeSync } from 'node:fs'

export function anchors(suite, list) {
  if (!process.env.BENTO_MUTANT_ANCHORS) return
  const enc = (f) => (f instanceof RegExp ? { regex: f.source, flags: f.flags } : f)
  const out = list.map((m) => ({ name: m.name, edits: m.edits.map((e) => ({ file: e.file, from: enc(e.from), to: typeof e.to === 'string' ? e.to : '', ...(e.elsewhere ? { elsewhere: e.elsewhere } : {}), ...(e.derived ? { derived: true } : {}) })) }))
  // synchronous: process.exit would cut an asynchronous write to a pipe short
  writeSync(1, `BENTO_MUTANT_ANCHORS ${JSON.stringify({ suite, mutants: out })}\n`)
  process.exit(ANCHORS_EXIT)
}

/** The exit code of a suite that printed its anchors: not a pass, so a leaked BENTO_MUTANT_ANCHORS turns a run red. */
export const ANCHORS_EXIT = 64

/** A home/web source mutant (BENTO_HOME_WEB_MUTANT): one edit or a list, in home/web/src. */
export const homeWebSrc = (src) => [src ?? []].flat().map((e) => ({ file: `home/web/src/${e.file}`, from: e.from, to: e.to }))

/**
 * Where mutant targets live: a directory (ends in /) or a file. Most suites
 * build a target's path at run time (`kernel/src/${m.file}`), which the quick
 * check's import and literal graph cannot follow, so check-plan.mjs adds these
 * to test-mutant-anchors.mjs's reads (its ARTIFACTS entry): a change to any of
 * them plans the anchor check, and keys its cached result. The check fails an
 * edit whose file is not under one of them, so this list cannot go stale.
 */
export const TARGETS = [
  'kernel/src/', 'dash/src/sync/online.ts', 'server/directory/src/', 'server/signin/public/', 'home/web/src/', 'home/webext/', 'site-src/',
  'home/web/build.mjs', 'home/web/serve.mjs',
  'scripts/check-home-web-hosting.mjs', 'scripts/home-web-release.mjs', 'scripts/release.mjs',
  'scripts/sign-home-status.mjs', 'scripts/well-known.mjs',
  'slides/src/main.ts', 'slides/src/editor/editor.ts', 'slides/src/present.ts', 'slides/src/blueprint.ts',
  'slides/src/brand.ts', 'slides/src/editor/brand.ts', 'slides/src/styles.css',
]
