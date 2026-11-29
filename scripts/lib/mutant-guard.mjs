// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Browser mutants side by side, without false kills.
//
//   const verdicts = await guardedKills(mutants, (m) => runOnce(m), { jobs })
//   // runOnce resolves { killed, note }: killed only when the mutant was applied,
//   // the run failed, and the FAILING ROW IS THE MUTANT'S JUDGED ROW
//
// A browser rig run beside others is slower, and a timing row can go red from
// load alone. Red on the judged row is what a kill means, so load could fake a
// kill. Hence:
//   1. every mutant runs once, `jobs` at a time;
//   2. each one red there runs AGAIN, side by side: a kill counts only when two
//      independent runs both went red on its judged row;
//   3. every other one (green in the first run, or red only once) runs ALONE,
//      one at a time, and that run decides it. A survivor is never decided
//      under load.
// A run that does not count (one red of two) is reported, so a flaky judged row
// shows up instead of hiding.
//
// BENTO_MUTANT_JOBS sets `jobs` (1: one at a time, no guard needed, as before).
// Under check.mjs the runs beyond the first draw from its machine-wide slots.

import { acquireMemory, reportRuns, runMb } from './job-memory.mjs'
import { acquireSlot, slotsDir } from './job-slots.mjs'

// Under check.mjs's shared budget (scripts/lib/job-slots.mjs) up to 8 at once,
// each beyond the first only while it holds a slot; by hand, BENTO_MUTANT_JOBS or 4.
export const mutantJobs = (fallback = 4) => Math.max(1, Number(process.env.BENTO_MUTANT_JOBS) || (slotsDir() ? 8 : fallback))

/**
 * n workers over items; worker 0 runs on the step's own slot, every other one
 * takes a shared slot per run, and the per-run memory check.mjs measured for
 * the step (scripts/lib/job-memory.mjs). The most runs it had going at once is
 * reported, so the step's measured peak can be read per run.
 */
export async function pool(items, n, fn) {
  const out = new Array(items.length)
  let next = 0, active = 0, most = 0
  const shared = !!slotsDir()
  const one = async (i) => {
    active++; if (active > most) { most = active; reportRuns(most) }
    try { out[i] = await fn(items[i], i) } finally { active-- }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async (_, w) => {
    while (next < items.length) {
      if (shared && w > 0) {
        // a worker waiting while another runs the last item gives up its wait:
        // it would otherwise hold its queue place forever (and a step behind it)
        const left = () => next < items.length
        const release = await acquireSlot(undefined, undefined, left)
        if (!release) break
        const free = await acquireMemory(runMb(), undefined, undefined, left)
        if (!free) { release(); break }
        if (!left()) { free(); release(); break }
        const i = next++
        try { await one(i) } finally { free(); release() }
      } else { await one(next++) }
    }
  }))
  return out
}

/** Each mutant's verdict: { killed, how, runs: [{ killed, note, alone }] }, in the input order. */
export async function guardedKills(mutants, runOnce, { jobs = mutantJobs() } = {}) {
  if (jobs <= 1) {
    return pool(mutants, 1, async (m) => { const r = await runOnce(m); return { killed: r.killed, how: 'one at a time', runs: [{ ...r, alone: true }] } })
  }
  const first = await pool(mutants, jobs, (m) => runOnce(m))
  const redOnce = mutants.map((_, i) => i).filter((i) => first[i].killed)
  const second = await pool(redOnce, jobs, (i) => runOnce(mutants[i]))
  const verdicts = mutants.map((_, i) => ({ killed: false, how: '', runs: [{ ...first[i], alone: false }] }))
  redOnce.forEach((i, k) => {
    verdicts[i].runs.push({ ...second[k], alone: false })
    if (second[k].killed) { verdicts[i].killed = true; verdicts[i].how = 'red on its row in two runs side by side' }
  })
  // survivors, and kills seen only once, are decided alone
  for (let i = 0; i < mutants.length; i++) {
    if (verdicts[i].killed) continue
    const r = await runOnce(mutants[i])
    verdicts[i].runs.push({ ...r, alone: true })
    verdicts[i].killed = r.killed
    verdicts[i].how = r.killed
      ? (verdicts[i].runs.length === 3 ? 'red on its row alone (red only once of two side by side)' : 'red on its row alone')
      : 'not red on its row, run alone'
  }
  return verdicts
}
