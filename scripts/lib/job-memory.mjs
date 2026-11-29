// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The job budget's second half: memory, by what each step was measured to use.
//
// Core slots (job-slots.mjs) alone let a release run start a browser per core.
// A browser step is not one core's worth of anything: Chromium and a page with
// a 1 MB shell are hundreds of megabytes, and eighteen at once on a machine
// already short of memory swap, and then every step slows (2026-11-28: swap
// 24.6 of 25.6 GB, the cold run's timings unusable). So a step also holds its
// measured resident size against a memory budget, and runs only when it fits.
//
// MEASURED, NOT GUESSED. check.mjs samples every running step's whole process
// tree (the step's shell, its node, the browsers Playwright starts: Playwright
// starts them in a process group of their own, so the tree, not the group) once
// a second, from one `ps` for all steps, and keeps each step's peak in the cache
// (memory.json, by step signature). A step's weight is the larger of its last
// two peaks, per run: a mutant suite reports how many runs it had going at
// once (BENTO_JOB_RUNS_FILE) and its peak is divided by that, and each extra
// mutant run it starts holds that per-run weight too (BENTO_JOB_RUN_MB). A step
// never measured holds an equal share, budget / slots: exactly the core-slot
// behaviour, until its first run measures it.
//
// RSS sums count a page shared by two processes twice, so the weights err high;
// on a machine compressing memory they read low, which is why the larger of the
// last two is kept. The budget is three quarters of the memory available when
// the run starts (macOS: free, inactive, speculative and purgeable pages; the
// rest of the machine's processes keep theirs), at most half the machine's,
// unless --memory (or BENTO_CHECK_MEMORY_MB) says otherwise. A step bigger than the whole
// budget runs alone. Waiters are served in order, so a large step is never
// starved by a stream of small ones.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { join } from 'node:path'

const MB = 2 ** 20
/** MB the machine could give a run now: macOS counts reclaimable pages that os.freemem() leaves out. */
export function availableMb(vmStat = null) {
  if (process.platform === 'darwin' || vmStat) {
    try {
      const t = vmStat ?? execFileSync('vm_stat', { encoding: 'utf8' })
      const page = Number(/page size of (\d+) bytes/.exec(t)?.[1]) || 4096
      const n = (k) => Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(t)?.[1]) || 0
      return Math.round((n('free') + n('inactive') + n('speculative') + n('purgeable')) * page / MB)
    } catch { /* fall through */ }
  }
  return Math.round(freemem() / MB)
}
/** The default budget: 3/4 of what is available, at most half the machine, at least 2 GB. */
export const defaultBudgetMb = (avail = availableMb(), total = totalmem() / MB) => Math.round(Math.max(2048, Math.min(total / 2, avail * 0.75)))

function alive(pid) { try { process.kill(pid, 0); return true } catch { return false } }

// ---------------------------------------------------------------- sampling

/** Resident MB of each root's process tree, from one `ps`. */
export function treeMb(roots, psText = null) {
  const text = psText ?? execFileSync('ps', ['-Ao', 'pid=,ppid=,rss='], { encoding: 'utf8' })
  const kids = new Map(), rss = new Map()
  for (const line of text.split('\n')) {
    const [pid, ppid, kb] = line.trim().split(/\s+/).map(Number)
    if (!pid) continue
    rss.set(pid, kb || 0)
    if (!kids.has(ppid)) kids.set(ppid, [])
    kids.get(ppid).push(pid)
  }
  const out = new Map()
  for (const root of roots) {
    let kb = 0
    const seen = new Set(), todo = [root]
    while (todo.length) {
      const p = todo.pop()
      if (seen.has(p)) continue
      seen.add(p)
      kb += rss.get(p) ?? 0
      for (const c of kids.get(p) ?? []) todo.push(c)
    }
    out.set(root, Math.round(kb / 1024))
  }
  return out
}

/** One sampler for every running step: watch(pid) → { peak() } in MB, stop() when the step ends. */
export function sampler(everyMs = 1000) {
  const watched = new Map()
  let timer = null
  const tick = () => {
    if (!watched.size) return
    let m
    try { m = treeMb([...watched.keys()]) } catch { return }
    for (const [pid, w] of watched) w.peak = Math.max(w.peak, m.get(pid) ?? 0)
  }
  return {
    watch(pid) {
      const w = { peak: 0 }
      watched.set(pid, w)
      if (!timer) { timer = setInterval(tick, everyMs); timer.unref() }
      setTimeout(tick, 200).unref()
      return { peak: () => w.peak, stop: () => { tick(); watched.delete(pid); if (!watched.size && timer) { clearInterval(timer); timer = null } return w.peak } }
    },
  }
}

// ---------------------------------------------------------------- weights

/** A step's per-run weight in MB from its record, or null when it was never measured. */
export function weightOf(rec) {
  if (!rec || !rec.peaks?.length) return null
  return Math.max(...rec.peaks.slice(-2).map((p) => p.mb / Math.max(1, p.runs || 1)))
}
/**
 * Whether a step's run may set its weight: only a run that exited 0. A run cut
 * short (a failure, a timeout, a suite that printed its anchors and stopped with
 * 64) read a low peak, and a weight under what the step really needs is the
 * overcommit the budget exists to prevent (security, #1011).
 */
export const recordsWeight = (code, peakMb) => code === 0 && peakMb > 0

/** The record after one more measurement (the last few kept). */
export function measured(rec, mb, runs = 1) {
  const peaks = [...(rec?.peaks ?? []), { mb, runs: Math.max(1, runs) }].slice(-4)
  return { peaks }
}

// ---------------------------------------------------------------- the ledger

export const memoryDir = () => process.env.BENTO_JOB_MEMORY || ''
export const memoryBudget = () => Number(process.env.BENTO_JOB_MEMORY_MB) || 0
export const runMb = () => Number(process.env.BENTO_JOB_RUN_MB) || 0

const lockDir = (dir) => join(dir, 'lock')
async function locked(dir, fn) {
  for (let i = 0; ; i++) {
    try { mkdirSync(lockDir(dir)); break } catch {
      // a lock left by a dead holder is taken back
      let pid = 0
      try { pid = Number(readFileSync(join(lockDir(dir), 'pid'), 'utf8')) } catch { /* being written */ }
      if (pid && !alive(pid)) rmSync(lockDir(dir), { recursive: true, force: true })
      await new Promise((r) => setTimeout(r, 5 + (i % 10)))
    }
  }
  try { writeFileSync(join(lockDir(dir), 'pid'), String(process.pid)); return fn() } finally { rmSync(lockDir(dir), { recursive: true, force: true }) }
}
const entries = (dir, kind) => readdirSync(dir).filter((f) => f.startsWith(`${kind}-`)).sort().map((f) => {
  const [, seq, pid, mb] = f.split('-')
  return { f, seq: Number(seq), pid: Number(pid), mb: Number(mb) }
})

/**
 * Hold `mb` of the budget (waiting, in order, while it does not fit),
 * resolving its release function. No ledger (a suite run by hand) holds nothing.
 * Resolves null, its place in the queue given up, once stillNeeded() is false:
 * a mutant pool's worker with nothing left to run must leave the queue, or a
 * step queued behind it waits on the suite, and the suite on that worker.
 */
export async function acquireMemory(mb, dir = memoryDir(), budget = memoryBudget(), stillNeeded = () => true) {
  if (!dir || !budget || !(mb > 0)) return stillNeeded() ? () => {} : null
  mb = Math.ceil(mb)
  let ticket = null
  for (;;) {
    const got = await locked(dir, () => {
      if (!stillNeeded()) { if (ticket) rmSync(join(dir, ticket), { force: true }); return 'gone' }
      // take back what dead holders and waiters left
      for (const e of [...entries(dir, 'hold'), ...entries(dir, 'wait')]) if (!alive(e.pid)) rmSync(join(dir, e.f), { force: true })
      if (!ticket) {
        const seq = Number(readFileSync(join(dir, 'seq'), 'utf8')) + 1
        writeFileSync(join(dir, 'seq'), String(seq))
        ticket = `wait-${String(seq).padStart(9, '0')}-${process.pid}-${mb}`
        writeFileSync(join(dir, ticket), '')
      }
      const first = entries(dir, 'wait')[0]
      if (first?.f !== ticket) return null
      const held = entries(dir, 'hold')
      const used = held.reduce((n, e) => n + e.mb, 0)
      if (held.length && used + mb > budget) return null
      const hold = ticket.replace(/^wait-/, 'hold-')
      rmSync(join(dir, ticket), { force: true })
      writeFileSync(join(dir, hold), '')
      return hold
    })
    if (got === 'gone') return null
    if (got) {
      let done = false
      return () => { if (!done) { done = true; rmSync(join(dir, got), { force: true }) } }
    }
    await new Promise((r) => setTimeout(r, 150))
  }
}

/** Make the ledger for a run with a budget of `mb`. */
export function makeMemory(dir, mb) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'seq'), '0')
  return { BENTO_JOB_MEMORY: dir, BENTO_JOB_MEMORY_MB: String(Math.round(mb)) }
}

/** A mutant pool's report of how many runs it had going at once (BENTO_JOB_RUNS_FILE), read by check.mjs. */
export function reportRuns(n) {
  const f = process.env.BENTO_JOB_RUNS_FILE
  if (!f) return
  let prev = 0
  try { prev = Number(readFileSync(f, 'utf8')) || 0 } catch { /* first */ }
  if (n > prev) try { writeFileSync(f, String(n)) } catch { /* best-effort */ }
}
