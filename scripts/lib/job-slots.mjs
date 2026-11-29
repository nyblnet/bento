// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// One machine-wide job budget, shared by processes: a folder of slots.
//
// scripts/check.mjs (a release or full run) makes the folder, sized to the
// cores, and hands it to every step it runs (BENTO_JOB_SLOTS, BENTO_JOB_SLOTS_N);
// each step holds one slot while it runs. A mutant suite inside a step runs its
// first mutant on that step's slot and draws a slot from the same folder for
// every further one it runs at once, waiting while none is free. So while the
// queue of steps is long the suites run one mutant at a time, and as it drains
// the long suites widen into the slots the finished steps gave back: never
// steps × mutants at once, which slowed every run (measured 2026-11-28).
//
// A slot is a directory `slot-<i>` made with mkdir (atomic), holding the owner's
// pid; a slot whose owner died is taken back. Without BENTO_JOB_SLOTS (a suite
// run by hand) there is no shared budget and the caller's own limit applies.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const slotsDir = () => process.env.BENTO_JOB_SLOTS || ''
export const slotsN = () => Math.max(1, Number(process.env.BENTO_JOB_SLOTS_N) || 1)

function alive(pid) { try { process.kill(pid, 0); return true } catch { return false } }

/**
 * Take a free slot (waiting while none is), resolving its release function, or
 * null once stillNeeded() says the caller no longer needs one (a mutant pool's
 * worker whose items another worker finished: it must not wait on forever).
 */
export async function acquireSlot(dir = slotsDir(), n = slotsN(), stillNeeded = () => true) {
  for (;;) {
    if (!stillNeeded()) return null
    for (let i = 0; i < n; i++) {
      const s = join(dir, `slot-${i}`)
      try {
        mkdirSync(s)
        writeFileSync(join(s, 'pid'), String(process.pid))
        let done = false
        return () => { if (!done) { done = true; rmSync(s, { recursive: true, force: true }) } }
      } catch {
        // taken: take it back only from an owner that died
        let pid = 0
        try { pid = Number(readFileSync(join(s, 'pid'), 'utf8')) } catch { /* being written */ }
        if (pid && !alive(pid)) rmSync(s, { recursive: true, force: true })
      }
    }
    await new Promise((r) => setTimeout(r, 150))
  }
}

/** Make the folder for a run of n slots. */
export function makeSlots(dir, n) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  return { BENTO_JOB_SLOTS: dir, BENTO_JOB_SLOTS_N: String(n) }
}
