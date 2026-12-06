// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Copies of the sources for a mutant suite, one per worker, reused for every mutant.
//
//   const t = mutantTrees(jobs, 'x-mut-', (d) => cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true }))
//   const src = t.pristine('kernel/src/x.ts')           // the unmutated text, read before any run
//   const r = await t.withFiles(new Map([['kernel/src/x.ts', mutated]]), (d) => runNode([rig], { env }))
//   t.cleanup()
//
// Copying the tree and starting a fresh copy for each mutant cost more than many
// rigs take to run. Here a suite makes `jobs` copies once. withFiles takes a free
// copy, writes the mutant's files into it, runs `fn`, and then writes back what
// those files held before, so the next mutant on that copy starts from the
// unmutated sources. Every run is still its own node process: no module is
// shared between mutants. leftovers() checks, after the runs, that every copy
// holds its unmutated text again: a put-back that failed would let one mutant
// kill for the next. Run the workers with lib/mutant-guard.mjs (pool, or
// guardedKills for a rig that waits on timers): never more at once than `jobs`.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { mutantJobs } from './mutant-guard.mjs'

/** How many copies (and runs at once): BENTO_MUTANT_JOBS, at most 4 (default 4). */
export const treeJobs = () => Math.min(4, mutantJobs(4))

export function mutantTrees(n, prefix, fill) {
  const trees = Array.from({ length: Math.max(1, n) }, () => {
    const d = mkdtempSync(join(tmpdir(), prefix))
    fill(d)
    return d
  })
  const free = [...trees]
  const seen = new Map()
  const original = new Map() // relative path -> the text a copy held before its first mutant
  let running = 0
  return {
    trees,
    /** A file's unmutated text in the copies; read only before the runs start. */
    pristine(rel) {
      if (!seen.has(rel)) {
        if (running) throw new Error(`mutant-trees: ${rel} read as pristine while a copy is mutated`)
        seen.set(rel, readFileSync(join(trees[0], rel), 'utf8'))
      }
      return seen.get(rel)
    },
    /** Write `files` (relative path -> text) into a free copy, run fn(copy), put the files back. */
    async withFiles(files, fn) {
      const d = free.pop()
      if (!d) throw new Error('mutant-trees: more runs at once than copies')
      running++
      const before = new Map()
      try {
        for (const [rel, text] of files) {
          const p = join(d, rel)
          if (!before.has(p)) before.set(p, readFileSync(p, 'utf8'))
          if (!original.has(rel)) original.set(rel, before.get(p))
          writeFileSync(p, text)
        }
        return await fn(d)
      } finally {
        for (const [p, text] of before) writeFileSync(p, text)
        running--
        free.push(d)
      }
    },
    /** The copies' files that do not hold their unmutated text now (a put-back that failed): [] when every one is back. */
    leftovers() {
      const bad = []
      for (const d of trees) for (const [rel, text] of original) if (readFileSync(join(d, rel), 'utf8') !== text) bad.push(join(d, rel))
      return bad
    },
    cleanup() { for (const d of trees) rmSync(d, { recursive: true, force: true }) },
  }
}

/** Run node on `args`, asynchronously; resolves { status, out, err } (status null: killed at the time limit). */
export function runNode(args, { env = process.env, timeout = 180_000 } = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env })
    let out = '', err = ''
    c.stdout.setEncoding('utf8').on('data', (b) => { out += b })
    c.stderr.setEncoding('utf8').on('data', (b) => { err += b })
    const timer = setTimeout(() => c.kill('SIGKILL'), timeout)
    c.on('close', (status) => { clearTimeout(timer); resolve({ status, out, err }) })
  })
}
