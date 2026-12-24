#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// DO THE TESTS NOTICE? Dash's sync engine with one rule at a time switched off, and the node rigs run on it.
//
//   node scripts/switch-dash-sync.mjs            (all, about 10 minutes)   …[words]  only those named so
//   node scripts/switch-dash-sync.mjs --list     does every switch still find its place in the source?
//
// Not a test of the app and in no workflow: it is for whoever changes dash/src/sync, and for a reviewer, who
// should add the rules that are missing here. Each run works on a copy in the system's temporary folder.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `find` is replaced by `put` everywhere; `start` is put at the beginning of a method */
export const SWITCHES = [
  { off: "values of an undelete ignored", find: "for (const [r, vals] of op.vals ?? []) for (const [k, v]", put: "for (const [r, vals] of [] as any[]) for (const [k, v]" },
  { off: "deleted sheets do not follow own shifts", find: "      if (!away.length) continue\n      const q", put: "      if (away.length || 1) continue\n      const q" },
  { off: "offer nothing", method: "offer", start: "if (1) return {};" },
  { off: "no recut when a sheet is back", find: "if (this.backIn) this.recut(doc)", put: "if (this.backIn && 0) this.recut(doc)" },
  { off: "pushedOff keeps nothing", method: "pushedOff", start: "if (1) return;" },
  { off: "asNow nothing", method: "asNow", start: "if (1) return;" },
  { off: "rename nothing", method: "rename", start: "if (1) return;" },
  { off: "renameStep nothing", method: "renameStep", start: "if (1) return patches;" },
  { off: "keep nothing (parked)", method: "keep", start: "if (1) return;" },
  { off: "unpark nothing", method: "unpark", start: "if (1) return;" },
  { off: "park nothing", method: "park", start: "if (1) return;" },
  { off: "noteCuts nothing", method: "noteCuts", start: "if (1) return;" },
  { off: "supersede nothing", method: "supersede", start: "if (1) return;" },
  { off: "since nothing", method: "since", start: "if (1) return [];" },
  { off: "stashMembers nothing", method: "stashMembers", start: "if (1) return;" },
  { off: "wait nothing", method: "wait", start: "if (1) return;" },
  { off: "versions carry nothing", find: "away: old.parked, cut } as Patch", put: "away: {}, cut: {} } as Patch" },
  { off: "exact undo off", find: "this.prior = m?.of === this && m.prior ? new Map(m.prior) : null", put: "this.prior = null" },
  { off: "healed off", find: "if (!same(d.cell, v)) this.healed.set", put: "if (0) this.healed.set" },
  { off: "thin off", find: "this.thin.add(src.id)", put: "void 0" },
  { off: "dropOld nothing", method: "dropOld", start: "if (1) return;" },
  { off: "readRefs drops all", find: "      if (!ok) delete keys[key]", put: "      delete keys[key]" },
  { off: "readRefs believes all", find: "&& h === this.beside(node, k, cx)", put: "&& (h === this.beside(node, k, cx) || 1 === 1)" },
  { off: "spare off", method: "spare", start: "if (1) return null;" },
  { off: "framed off", find: "{ this.framed = this.lost; return this.doc }", put: "return this.doc" },
  { off: "effect does not catch", find: "catch (err) { DashSync.onFailed(err, op) }", put: "catch (err) { throw err }" },
  { off: "mintParked nothing", method: "mintParked", start: "if (1) return;" },
  { off: "andGone nothing", method: "andGone", start: "if (1) return v;" },
  { off: "withGone nothing", method: "withGone", start: "if (1) return;" },
  { off: "mergeCells nothing", method: "mergeCells", start: "if (1) return;" },
  { off: "rehide nothing", method: "rehide", start: "if (1) return false;" },
  { off: "order after undo", find: "p.at = typeof p.at === 'number' && p.at >= 0 && p.at <= order.length ? p.at : by", put: "p.at = by" },
  { off: "untie nothing", method: "untie", start: "if (1) return [];" },
]
const RIGS = ['people', 'parked', 'sync-apart', 'lines', 'lines-exact', 'sheetsync', 'hostile', 'sync', 'canvassync', 'hide', 'sync-undo', 'sync-inbound']
const root = fileURLToPath(new URL('..', import.meta.url)), CRDT = 'dash/src/sync/crdt.ts', source = readFileSync(join(root, CRDT), 'utf8')
const off = (s) => {
  if (s.find !== undefined) return source.includes(s.find) ? source.split(s.find).join(s.put) : null
  const m = new RegExp(`\\n  (?:private )?${s.method}\\([^\\n]*\\{`).exec(source)
  return m && `${source.slice(0, m.index + m[0].length)} ${s.start} ${source.slice(m.index + m[0].length)}`
}
const words = process.argv.slice(2).filter((w) => w !== '--list'), list = SWITCHES.filter((s) => !words.length || words.some((w) => s.off.includes(w)))
let bad = 0
const dir = mkdtempSync(join(tmpdir(), 'dash-switch-'))
try {
  const run = (text) => { writeFileSync(join(dir, CRDT), text); return RIGS.find((r) => spawnSync(process.execPath, [`scripts/test-dash-${r}.ts`], { cwd: dir, stdio: 'ignore', timeout: 240_000, env: { ...process.env, ...(r === 'people' || r === 'hostile' ? { RUNS: '60' } : {}) } }).status !== 0) }
  if (!process.argv.includes('--list')) {
    for (const x of ['dash/src', 'kernel/src', 'scripts', 'server', 'docs', '.github', 'package.json', 'dash/package.json']) if (existsSync(join(root, x))) cpSync(join(root, x), join(dir, x), { recursive: true, filter: (f) => !f.includes('node_modules') })
    for (const x of ['node_modules', 'dash/node_modules']) if (existsSync(join(root, x))) symlinkSync(realpathSync(join(root, x)), join(dir, x))
    const r = run(source)
    if (r) throw new Error(`test-dash-${r}.ts fails with nothing switched off`)
  }
  for (const s of list) {
    const text = off(s)
    if (text === null) { bad++; console.log(`GONE         ${s.off}: its place in the source has changed`); continue }
    if (process.argv.includes('--list')) { console.log(`             ${s.off}`); continue }
    const r = run(text)
    if (!r) bad++
    console.log(r ? `noticed      ${s.off} (${r})` : `NOT NOTICED  ${s.off}`)
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
process.exit(bad ? 1 : 0)
