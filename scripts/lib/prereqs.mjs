// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What a release or full check's steps need from this machine, checked BEFORE
// anything runs: Playwright's browser engines and the toolchains a step calls.
// A step whose need is missing is listed NOT RUN up front, with what is
// missing, instead of failing hours into the run (2026-12-05: two WebKit rigs
// failed in 0.3 s each, 2 h 25 min in, and again on their rerun, because
// Playwright's WebKit was not installed). NOT RUN is never a pass: the release
// result stays red while anything is NOT RUN.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { importClosure } from './check-plan.mjs'

export const ENGINES = ['chromium', 'webkit', 'firefox']
// (not written as one literal: the planner would read it as this file naming every script)
const SCRIPTS = `${'scripts'}/`

/**
 * Toolchains a step calls, each with the command that proves it works here.
 * `cmds` are the programs: called from the step's run text as a command, or
 * from its script as the program of a child process (execFileSync('adb', ...)).
 * Prose naming one is not a call.
 */
export const TOOLCHAINS = [
  { cmds: ['xcodebuild', 'xcrun', 'swift'], name: 'Xcode', probe: ['xcodebuild', ['-version']] },
  { cmds: ['cargo'], name: 'Rust (cargo)', probe: ['cargo', ['--version']] },
  { cmds: ['./gradlew', 'gradle'], name: 'a JDK', probe: ['java', ['-version']] },
  { cmds: ['python3'], name: 'python3', probe: ['python3', ['--version']] },
  // (a rig that drives a device needs adb AND a device or emulator that answers it)
  { cmds: ['adb'], name: 'a connected Android device or emulator (adb)', probe: ['adb', ['devices']], ok: (out) => /\tdevice$/m.test(out) },
]
const esc = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
/** Does the step call `cmd`: a command in its run text, or a child process its scripts start? */
const calls = (cmd, run, code) => new RegExp(`(?:^|[\\s;&|(])${esc(cmd)}(?=\\s|$)`, 'm').test(run)
  || new RegExp(`\\b(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\\(\\s*['"\`]${esc(cmd)}['"\`]`).test(code)

/** Code without its comments: a comment naming ./gradlew is not a call to it. */
const uncommented = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1').replace(/^\s*#[^\n]*/gm, '')

/**
 * The browser engines a step drives: one its run text or env names
 * (BENTO_BROWSER=webkit, --webkit), and one its CI job installs that its own
 * code (its scripts and what they import inside scripts/) names. Chromium for
 * any browser step.
 */
export function enginesOf(step, catalog, graph) {
  if (!step.needs?.includes('browser')) return []
  const own = `${step.run}\n${Object.entries(step.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')}`
  const out = new Set(['chromium'])
  for (const e of ENGINES) if (new RegExp(`BENTO_BROWSER=${e}\\b|\\s--${e}\\b`).test(own)) out.add(e)
  const job = catalog.jobs.find((j) => j.id === step.job)
  const installs = new Set()
  for (const s of job?.steps ?? []) for (const m of s.run.matchAll(/playwright"?\s+install\b([^\n]*)/g)) for (const e of ENGINES) if (new RegExp(`\\b${e}\\b`).test(m[1])) installs.add(e)
  if (installs.size) {
    const text = [...importClosure(graph, step.scripts, SCRIPTS)].map((f) => graph.read(f) ?? '').join('\n')
    for (const e of installs) if (new RegExp(`\\b${e}\\b`).test(text)) out.add(e)
  }
  return [...out]
}

/** Which engines the pinned Playwright can launch here: Map<engine, path|null>; null when the module is absent. */
export async function enginesHere(playwrightModule) {
  if (!playwrightModule || !existsSync(playwrightModule)) return null
  const pw = await import(pathToFileURL(playwrightModule).href)
  const out = new Map()
  for (const e of ENGINES) {
    let path = null
    try { path = pw[e].executablePath() } catch { /* unknown to this version */ }
    out.set(e, path && existsSync(path) ? path : null)
  }
  return out
}

/**
 * The steps that cannot run here, and why: Map<step id, reason>. `engines` is
 * enginesHere()'s answer (null: not known yet, so not judged); `probe` runs a
 * toolchain's check command (spawnSync's shape).
 */
export function missingFor(steps, { catalog, graph, engines, version = '', probe = spawnSync }) {
  const tools = new Map()
  const toolOk = (t) => {
    if (!tools.has(t.name)) {
      const r = probe(t.probe[0], t.probe[1], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 })
      tools.set(t.name, r.status === 0 && (!t.ok || t.ok(String(r.stdout ?? ''))))
    }
    return tools.get(t.name)
  }
  const out = new Map()
  for (const s of steps) {
    const why = []
    if (engines) {
      const lack = enginesOf(s, catalog, graph).filter((e) => !engines.get(e))
      if (lack.length) why.push(`Playwright's ${lack.join(' and ')} is not installed here (npx playwright@${version} install ${lack.join(' ')})`)
    }
    const run = uncommented(s.run)
    const code = uncommented(s.scripts.map((f) => graph.read(f) ?? '').join('\n'))
    for (const t of TOOLCHAINS) if (t.cmds.some((c) => calls(c, run, code)) && !toolOk(t)) why.push(`${t.name} is missing here (${t.probe.flat().join(' ')} ${t.ok ? 'found none' : 'failed'})`)
    if (why.length) out.set(s.id, why.join('; '))
  }
  return out
}
