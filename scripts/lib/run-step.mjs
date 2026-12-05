// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Running one command for scripts/check.mjs: its output kept, its process group
// stopped after it, and its time limit HARD.
//
// A time limit sends SIGTERM to the step's group, then SIGKILL `killGrace`
// later; and once the command has exited, its pipes are closed `pipeGrace`
// later even if a process outside its group still holds them. Without the
// SIGKILL a rig that survives SIGTERM stalls the run for good: Playwright
// answers SIGTERM by closing its browsers and does NOT exit, so a rig whose own
// servers keep node alive sat at 0% CPU for three hours (2026-12-05, a release
// check rerunning a browser rig alone). scripts/test-check.mjs holds both.

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

/** The process groups of the commands running now (check.mjs stops them when it is stopped). */
export const running = new Set()

/** Run a command; resolves { code, ms, out, leftover, timedOut } with the output in `log`. */
export function run(cmd, args, { cwd, env = {}, log, timeout = 0, group = false, onSpawn = null, killGrace = 10_000, pipeGrace = 5_000 } = {}) {
  return new Promise((done) => {
    const t = Date.now()
    // a step runs in a process group of its own, so what it leaves running can be stopped after it
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: group })
    if (onSpawn && child.pid) onSpawn(child.pid)
    if (group && child.pid) running.add(child.pid)
    const chunks = []
    child.stdout.on('data', (d) => chunks.push(d))
    child.stderr.on('data', (d) => chunks.push(d))
    const signal = (sig) => { try { group ? process.kill(-child.pid, sig) : child.kill(sig) } catch { /* gone */ } }
    const timers = []
    let timedOut = false
    if (timeout) {
      timers.push(setTimeout(() => {
        timedOut = true
        chunks.push(Buffer.from(`\n[check] timed out after ${timeout / 1000} s; stopped (SIGTERM, then SIGKILL after ${killGrace / 1000} s)\n`))
        signal('SIGTERM')
        timers.push(setTimeout(() => signal('SIGKILL'), killGrace))
      }, timeout))
    }
    // exited, but a process outside its group holds its output open: stop waiting for it
    child.on('exit', () => timers.push(setTimeout(() => { child.stdout.destroy(); child.stderr.destroy() }, pipeGrace)))
    child.on('error', (e) => chunks.push(Buffer.from(`\n[check] ${e.message}\n`)))
    child.on('close', (code) => {
      for (const x of timers) clearTimeout(x)
      running.delete(child.pid)
      // Anything of the step's still running (a server, a browser it never
      // closed) is stopped: it would load the machine for every later step.
      // Only this step's own group, by its id: never a process by pattern.
      let leftover = false
      if (group) {
        try { process.kill(-child.pid, 0); leftover = true; process.kill(-child.pid, 'SIGKILL') } catch { /* nothing left */ }
      }
      const out = Buffer.concat(chunks).toString()
      if (log) writeFileSync(log, out)
      done({ code: timedOut ? 124 : code ?? 1, ms: Date.now() - t, out, leftover, timedOut })
    })
  })
}
