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
  { off: "no recut when a sheet is back", find: "if (this.backIn.size) this.recut(", put: "if (this.backIn.size && 0) this.recut(" },
  { off: "pushedOff keeps nothing", method: "pushedOff", start: "if (1) return;" },
  { off: "asNow nothing", method: "nowOf", start: "if (1) return;" },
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
  { off: "versions carry nothing", find: "away: old.parked, mine: old.mine, cut } as Patch", put: "away: {}, cut: {} } as Patch" },
  { off: "exact undo off", find: "this.prior = m.of === this && m.prior ? new Map(m.prior) : null", put: "this.prior = null" },
  { off: "healed off", find: "if (!same(d.cell, v)) this.healed.set", put: "if (0) this.healed.set" },
  { off: "thin off", find: "this.thin.add(src.id)", put: "void 0" },
  { off: "dropOld nothing", method: "dropOld", start: "if (1) return;" },
  { off: "readRefs drops all", find: "if (all || (i && right(node, key, x))) take(node, key, x)", put: "void all" },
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
  // what a reviewer of 2026-12-24 switched off
  { off: "a name without a sheet is never tied by a later edit", find: "    if (!this.loose.size) return\n    // (not to a sheet", put: "    return\n    // (not to a sheet" },
  { off: "nor by naming the sheet", find: "    if (!this.loose.size || !new_.size) return", put: "    return" },
  { off: "one stamp, two values: the first heard wins", find: "rank(halfOf(key, v)) <= rank(halfOf(key, mine))", put: "true" },
  { off: "hidden lines of a deleted row are forgotten", find: "    if (going.length) this.hid = ", put: "    if (false) this.hid = " },
  { off: "a replaced version forgets what its formulas had lost", find: "lost: clone(this.lost[n] ?? {}) })", put: "lost: {} })" },
  { off: "and does not get it back", find: "if (cut) this.lost[n] = clone(cut)", put: "if (false) this.lost[n] = clone(cut)" },
  { off: "offer also when the state was cut", find: "if (this.births[n] || this.partial) return out", put: "if (this.births[n]) return out" },
  { off: "former names forgotten", find: "?? this.former.get(n.toLowerCase())", put: "" },
  { off: "what a step meant is not asked in meant", find: "return this.binds.has(at) || (", put: "return this.binds.has(at) || false && (" },
  { off: "the clock is not moved past the lines of a file", find: "this.lamport = heard(l.clock, this.lamport)", put: "void heard(l.clock)" },
  { off: "numbers are not given back when a commit fails", find: "      this.seq = seq\n      this.vv[this.actor] = seq\n", put: "" },
  { off: "a step keeps its own cuts", find: "if (back) delete p.cuts", put: "if (false) delete p.cuts" },
  { off: "backwards ranges", file: "codec", find: "return x.near(a) > x.near(b)", put: "return false" },
  { off: "keepBack nothing", method: "keepBack", start: "if (1) return;" },
  { off: "a snapshot that failed is not rolled back", file: "session", find: "        this.become({ doc: back.doc, state: old })\n", put: "" },
  { off: "lack is not answered", file: "session", find: "if (Array.isArray(f.lack) &&", put: "if (false && Array.isArray(f.lack) &&" },
  { off: "text on a sheet that is a dataset again is dropped", find: "if (src.kind !== 'canvas') this.wait(node, later)", put: "" },
  { off: "the names of sheets that a snapshot brings are not weighed", find: "for (const s of this.coming) by.set", put: "for (const s of [] as Coming[]) by.set" },
  { off: "undoing an insert takes lines that others have filled", find: "if (dead && full?.has(id)) { kept++; continue }", put: "" },
  { off: "who typed in a deleted sheet is not told", find: "if (!had.has(s.id)) this.takenSheet(s.id)", put: "" },
  { off: "refs of deleted tabs in every file", find: "n === DOC_NODE || deleted || !this.hidden(nodeSheet(n))", put: "true" },
  { off: "a file may name any number of cells", file: "pack", find: "let left = 1_000_000", put: "let left = Infinity" },
  // undo is whole or refused (dash-collab.md §6.4)
  { off: "undo writes over what others typed since", find: "if ((this.over.get(at) ?? -1) >= m.from) return 'clash'", put: "" },
  { off: "undo takes along what others wrote beside it", find: "return left === mask ? next :", put: "return 1 ? next :" },
  { off: "undo of a sheet that is another version now", find: "same = (id: string): boolean => this.root(id) === (m.roots[id] ?? '')", put: "same = (_id: string): boolean => true" },
  { off: "a version that is put back is a new one", find: "if (this.gives.has(p.id)) this.again.set(", put: "if (false) this.again.set(" },
  { off: "a step loses a cell and goes on", find: "if (to === null) this.halved = true;", put: "" },
  { off: "a step loses a patch and goes on", find: "out = can.length === out.length || patches.some(isName) ? can : null", put: "out = can" },
  { off: "a step about a deleted sheet goes on", find: "      return here.has(id) ? same(id) : patches.some(isName)", put: "      return here.has(id) ? same(id) : true" },
  { off: "a renamed tab writes over the formulas that name it", find: "if (again) { this.echo.set(at, r);", put: "if (false) { this.echo.set(at, r);" },
  { off: "a refusal is not said", find: "      this.onRefused?.()\n", put: "" },
  { off: "an undo that would put back a version after a reconnect", find: "(!p.sheet || m.of === this)", put: "true" },
  { off: "what is kept back does not go along to a new state", find: "    for (const [k, v] of was.own) {", put: "    for (const [k, v] of [] as Array<[string, unknown]>) {" },
  // the rest of that day
  { off: "a sheet that is shown again has no name in its step", find: "attic[p.id] ? [{ id: p.id, name: this.called(attic[p.id]), kind: attic[p.id].kind, put: true, back: true }] : []", put: "[]" },
  { off: "corrections of a dataset put in are not noted", find: "known.add(kind === 'cell' ? cvKey(k) : k); this.noteOf(id, kind, k, v) }", put: "known.add(kind === 'cell' ? cvKey(k) : k); if (kind !== 'over') this.noteOf(id, kind, k, v) }" },
  { off: "typed names mean sheets from before", find: "const back = this.undoing ? patches :", put: "const back = 1 ? patches :" },
  { off: "merges of the version before", find: "if (!isCvKey(k) && !(k in p.sheet!)) delete had[k]", put: "void k" },
  { off: "rules do not follow a renamed tab", find: "Array.isArray(rules) && rules.some(", put: "Array.isArray(rules) && 0 && rules.some(" },
  { off: "a rename writes over somebody's new rule", find: "=== rank(this.cx().encProp(p.sheet, k, v))) continue", put: "=== 'x') continue" },
  { off: "kept-back text goes out with a column", find: "if (this.own.get(`${n} ${key}`) === e && this.where(", put: "if (false && this.where(" },
  { off: "kept-back text goes out with an older version", find: "for (const k of mine ?? [])", put: "for (const k of [] as string[])" },
  { off: "clocks are followed without end", file: "limits", find: "(l as number) <= from + CLOCK_REACH ? l as number : from + CLOCK_STEP", put: "l as number" },
  { off: "lines past the end one by one", find: "Math.min(run.rest(lineId(g.src, k)), g.to - k + 1)", put: "1" },
  { off: "a million rows without a value", file: "check", find: "const EMPTY_ROWS = 50_000", put: "const EMPTY_ROWS = 1_048_576" },
  { off: "an edit that is none goes into the file", file: "session", find: "this.log.push(fine ? o :", put: "this.log.push(1 ? o :" },
  { off: "a new tab's name is news although a formula says it", find: "!old.all!.has(n) && !strays.has(n)", put: "!old.all!.has(n)" },
]
const RIGS = ['people', 'parked', 'sync-apart', 'lines', 'lines-exact', 'sheetsync', 'hostile', 'sync', 'canvassync', 'hide', 'sync-undo', 'sync-inbound']
const root = fileURLToPath(new URL('..', import.meta.url)), fileOf = (s) => `dash/src/sync/${s.file ?? 'crdt'}.ts`, sourceOf = (s) => readFileSync(join(root, fileOf(s)), 'utf8')
const off = (s) => {
  const source = sourceOf(s)
  if (s.find !== undefined) return source.includes(s.find) ? source.split(s.find).join(s.put) : null
  const m = new RegExp(`\\n  (?:private )?${s.method}\\([^\\n]*\\{`).exec(source)
  return m && `${source.slice(0, m.index + m[0].length)} ${s.start} ${source.slice(m.index + m[0].length)}`
}
const all = process.argv.includes('--all'), words = process.argv.slice(2).filter((w) => !w.startsWith('--')), list = SWITCHES.filter((s) => !words.length || words.some((w) => s.off.includes(w)))
let bad = 0
const dir = mkdtempSync(join(tmpdir(), 'dash-switch-'))
try {
  const run = (file, text, rigs = RIGS) => { const was = readFileSync(join(dir, file), 'utf8'); writeFileSync(join(dir, file), text); try { return rigs.find((r) => spawnSync(process.execPath, [`scripts/test-dash-${r}.ts`], { cwd: dir, stdio: 'ignore', timeout: 240_000, env: { ...process.env, ...(r === 'people' || r === 'hostile' ? { RUNS: '60' } : {}) } }).status !== 0) } finally { writeFileSync(join(dir, file), was) } }
  if (!process.argv.includes('--list')) {
    for (const x of ['dash/src', 'kernel/src', 'scripts', 'server', 'docs', '.github', 'package.json', 'dash/package.json']) if (existsSync(join(root, x))) cpSync(join(root, x), join(dir, x), { recursive: true, filter: (f) => !f.includes('node_modules') })
    for (const x of ['node_modules', 'dash/node_modules']) if (existsSync(join(root, x))) symlinkSync(realpathSync(join(root, x)), join(dir, x))
    const r = run(fileOf({}), sourceOf({}))
    if (r) throw new Error(`test-dash-${r}.ts fails with nothing switched off`)
  }
  for (const s of list) {
    const text = off(s)
    if (text === null) { bad++; console.log(`GONE         ${s.off}: its place in the source has changed`); continue }
    if (process.argv.includes('--list')) { console.log(`             ${s.off}`); continue }
    const r = run(fileOf(s), text, s.by && !all ? [s.by] : RIGS)
    if (!r) bad++
    console.log(r ? `noticed      ${s.off} (${r})` : `NOT NOTICED  ${s.off}${s.by ? ` (${s.by} should)` : ''}`)
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
process.exit(bad ? 1 : 0)
