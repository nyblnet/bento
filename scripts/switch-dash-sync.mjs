#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// DO THE TESTS NOTICE? Dash's sync engine with one rule at a time switched off, and the node rigs run on it.
//
//   node scripts/switch-dash-sync.mjs            (all, each with its rig, about 15 minutes)   …[words]  only those named so
//   node scripts/switch-dash-sync.mjs --all      each with every rig until one notices
//   node scripts/switch-dash-sync.mjs --list     does every switch still find its place in the source?
//
// Not a test of the app and in no workflow: it is for whoever changes dash/src/sync, and for a reviewer, who
// should add the rules that are missing here. Each run works on a copy in the system's temporary folder.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `find` is replaced by `put` everywhere; `start` is put at the beginning of a method. `by`: the rig that must notice */
export const SWITCHES = [
  { off: "values of an undelete ignored", by: "people", find: "for (const [r, vals] of op.vals ?? []) for (const [k, v]", put: "for (const [r, vals] of [] as any[]) for (const [k, v]" },
  { off: "deleted sheets do not follow own shifts", by: "people", find: "      if (!away.length) continue\n      const q", put: "      if (away.length || 1) continue\n      const q" },
  { off: "offer nothing", by: "parked", method: "offer", start: "if (1) return {};" },
  { off: "no recut when a sheet is back", by: "people", find: "if (this.backIn.size) this.recut(", put: "if (this.backIn.size && 0) this.recut(" },
  { off: "pushedOff keeps nothing", by: "people", method: "pushedOff", start: "if (1) return;" },
  { off: "asNow nothing", by: "people", method: "nowOf", start: "if (1) return;" },
  { off: "rename nothing", by: "people", method: "rename", start: "if (1) return;" },
  { off: "renameStep nothing", by: "rename", method: "renameStep", start: "if (1) return patches;" },
  { off: "keep nothing (parked)", by: "people", method: "keep", start: "if (1) return;" },
  { off: "unpark nothing", by: "people", method: "unpark", start: "if (1) return;" },
  { off: "park nothing", by: "people", method: "park", start: "if (1) return;" },
  { off: "noteCuts nothing", by: "people", method: "noteCuts", start: "if (1) return;" },
  { off: "supersede nothing", by: "people", method: "supersede", start: "if (1) return;" },
  { off: "since nothing", by: "people", method: "since", start: "if (1) return [];" },
  { off: "stashMembers nothing", by: "people", method: "stashMembers", start: "if (1) return;" },
  { off: "wait nothing", by: "people", method: "wait", start: "if (1) return;" },
  { off: "versions carry nothing", by: "people", find: "away: old.parked, mine: old.mine, cut } as Patch", put: "away: {}, cut: {} } as Patch" },
  { off: "exact undo off", by: "people", find: "this.prior = m.of === this && m.prior ? new Map(m.prior) : null", put: "this.prior = null" },
  { off: "healed off", by: "people", find: "if (!same(d.cell, v)) this.healed.set", put: "if (0) this.healed.set" },
  { off: "thin off", by: "people", find: "this.thin.add(src.id)", put: "void 0" },
  { off: "dropOld nothing", by: "people", method: "dropOld", start: "if (1) return;" },
  { off: "readRefs drops all", by: "people", find: "if (all || (i && right(node, key, x))) take(node, key, x)", put: "void all" },
  { off: "readRefs believes all", by: "people", find: "&& h === this.beside(node, k, cx)", put: "&& (h === this.beside(node, k, cx) || 1 === 1)" },
  { off: "spare off", by: "parked", method: "spare", start: "if (1) return null;" },
  { off: "framed off", by: "people", find: "{ this.framed = this.lost; return this.doc }", put: "return this.doc" },
  { off: "effect does not catch", by: "people", find: "catch (err) { DashSync.onFailed(err, op) }", put: "catch (err) { throw err }" },
  { off: "mintParked nothing", by: "parked", method: "mintParked", start: "if (1) return;" },
  { off: "andGone nothing", by: "lines", method: "andGone", start: "if (1) return v;" },
  { off: "withGone nothing", by: "parked", method: "withGone", start: "if (1) return;" },
  { off: "mergeCells nothing", by: "people", method: "mergeCells", start: "if (1) return;" },
  { off: "rehide nothing", by: "people", method: "rehide", start: "if (1) return false;" },
  { off: "order after undo", by: "people", find: "p.at = typeof p.at === 'number' && p.at >= 0 && p.at <= order.length ? p.at : by", put: "p.at = by" },
  { off: "untie nothing", by: "people", method: "untie", start: "if (1) return [];" },
  { off: "a rename writes the formulas too", by: "rename", find: "    if (said.length < patches.length) patches.splice(0, patches.length, ...said)\n", put: "" },
  { off: "a taken name is only wanted", by: "rename", method: "free", start: "if (1) return;" },
  { off: "a colleague renames what is being typed", by: "rename", method: "types", start: "if (1) return;" },
  { off: "a taken name of a column is only wanted", by: "rename", method: "freeColumns", start: "if (1) return;" },
  { off: "an undo says datasets and columns as they were", by: "rename", method: "reworded", start: "if (1) return patches;" },
  { off: "a word typed before there is such a column", by: "rename", file: "codec", find: "has(w.toLowerCase()) ? ['', LOOSE + text] : null", put: "has(w.toLowerCase()) ? null : null" },
  { off: "columns in another order, two of one name", by: "rename", find: "    if (old) this.rename(doc, old)\n", put: "" },
  { off: "a column set while its dataset is a spreadsheet", by: "rename", find: "{ this.pend(node, op); return } // (it is a spreadsheet by now", put: "return // (it is a spreadsheet by now" },
  { off: "columns put in again with their sheet, by snapshot", by: "people", find: "if (rc && !(b && regNewer(b, this.births[id])))", put: "if (0 as any)" },
  { off: "columns of a deleted dataset are renamed too", by: "rename", find: "return { flats: [...cols.keys()], words,", put: "return { flats: [...at.keys()], words," },
  { off: "an undone row goes where its number says", by: "back", find: "          at[i] = n\n", put: "          at[i] = Math.min(q.at?.[i] ?? n, t.rows.length)\n" },
  { off: "…and gets a new place", by: "back", find: "?? (had > lo && (!hi || had < hi) ? had : ", put: "?? (" },
  { off: "an undone column has its values by number", by: "back", find: "{ data: alignColumnData(p.data, t.then, t.rows) }", put: "{ data: p.data }" },
  { off: "…and forgets those of deleted rows", by: "back", method: "mintAway", start: "if (1) return;" },
  { off: "…and goes where its number says", by: "back", find: "at = o === undefined ? Math.min(p.at ?? t.cols.length, t.cols.length)", put: "at = 1 ? Math.min(p.at ?? t.cols.length, t.cols.length)" },
  { off: "a tab moved twice goes back all the same", by: "back", find: "if (!went.length || went.some((x) => late(this.pos[node(x)]?.r))) return null", put: "if (!went.length) return null" },
  { off: "rows go from under a table", by: "back", find: "if ([...judgePlacements(doc).honoured", put: "if (0 && [...judgePlacements(doc).honoured" },
  // what a reviewer switched off with nobody noticing
  { off: "a tab's fields are anybody's to undo", by: "people", find: "case 'setSheetProps': for (const k of [...Object.keys(p.props), ...p.drop ?? []]) if (k !== 'comments' && ask(shNode(p.sheet), k)) clash = true;", put: "case 'setSheetProps':" },
  { off: "sizes are anybody's to undo", by: "people", find: "if (ask(shNode(p.sheet), cvZKey(w, cx.sizeKey(p.sheet, w + k).slice(1)))) clash = true", put: "void cx" },
  { off: "a workbook's fields are anybody's to undo", by: "people", find: "if (k !== 'names' && ask(DOC_NODE, k)) clash = true", put: "void k" },
  { off: "a column's settings are anybody's to undo", by: "people", find: "if (Object.keys(p.patch).some((k) => ask(colNode(p.sheet, p.col), k)) ||", put: "if (" },
  { off: "measures are anybody's to undo", by: "people", find: "case 'setMeasure': ask(DOC_NODE, `measures.${p.name}`);", put: "case 'setMeasure':" },
  { off: "dashboards are anybody's to undo", by: "people", find: "case 'setView': ask(DOC_NODE, 'views');", put: "case 'setView':" },
  { off: "what we wrote over somebody else's is ours to undo", by: "back", find: "(this.under.get(at) ?? -1) > m.l ? 'keep' : null", put: "null" },
  { off: "after a refusal the lines are taken as they were", by: "back", find: "      this.others = this.done.length\n      this.onRefused", put: "      this.onRefused" },
  { off: "a column's id may be set", by: "hostile", file: "check", find: "if (n[0] === 'c') return k !== 'id' && columnField(k, v)", put: "if (n[0] === 'c') return columnField(k, v)" },
  { off: "cells may be anything", by: "hostile", file: "check", find: "export const isCell = (c: unknown): boolean => obj(c) && (", put: "export const isCell = (c: unknown): boolean => !obj(c) || (" },
  { off: "a packed column is as long as it says", by: "hostile", file: "check", find: "Math.min(d.n as number, d.b64.length * 8)", put: "(d.n as number)" },
  { off: "a run with a mask of another length", by: "hostile", file: "pack", find: "    if (k !== mask.length) return\n", put: "" },
  { off: "a run past the end of the sheet", by: "hostile", file: "pack", find: "to = Math.min(Number(m[3]), MAX_LINES.row)", put: "to = Number(m[3])" },
  { off: "most of the grid is no typo", by: "canvasformula", file: "../cellformula", find: "const typo = at.rows > SHEET_ROWS / 2 && at.cols > SHEET_COLS / 2", put: "const typo = false" },
  { off: "a step's later patches say places as they are now", by: "people", find: "          cx = this.cx(W)\n", put: "" },
  // what a reviewer of 2026-12-24 switched off
  { off: "a name without a sheet is never tied by a later edit", by: "people", find: "    if (!this.loose.size) return\n    // (not to a sheet", put: "    return\n    // (not to a sheet" },
  { off: "nor by naming the sheet", by: "people", find: "    if (!this.loose.size || !new_.size) return", put: "    return" },
  { off: "one stamp, two values: the first heard wins", by: "parked", find: "rank(halfOf(key, v)) <= rank(halfOf(key, mine))", put: "true" },
  { off: "hidden lines of a deleted row are forgotten", by: "people", find: "    if (going.length) this.hid = ", put: "    if (false) this.hid = " },
  { off: "and does not get it back", by: "people", find: "if (cut) this.lost[n] = clone(cut)", put: "if (false) this.lost[n] = clone(cut)" },
  { off: "offer also when the state was cut", by: "parked", find: "if (this.births[n] || this.partial) return out", put: "if (this.births[n]) return out" },
  { off: "former names forgotten", by: "people", find: "?? this.former.get(n.toLowerCase())", put: "" },
  { off: "what a step meant is not asked in meant", by: "people", find: "return this.binds.has(at) || (", put: "return this.binds.has(at) || false && (" },
  { off: "the clock is not moved past the lines of a file", by: "lines", find: "this.lamport = heard(l.clock, this.lamport)", put: "void heard(l.clock)" },
  { off: "numbers are not given back when a commit fails", by: "people", find: "      this.seq = seq\n      this.vv[this.actor] = seq\n", put: "" },
  { off: "a step keeps its own cuts", by: "people", find: "if (back) delete p.cuts", put: "if (false) delete p.cuts" },
  { off: "backwards ranges", by: "people", file: "codec", find: "return x.near(a) > x.near(b)", put: "return false" },
  { off: "keepBack nothing", by: "people", method: "keepBack", start: "if (1) return;" },
  { off: "a snapshot that failed is not rolled back", by: "sync-apart", file: "session", find: "        this.become({ doc: back.doc, state: old })\n", put: "" },
  { off: "lack is not answered", by: "sync-apart", file: "session", find: "Array.isArray(f.lack) ? f.lack : []", put: "[]" },
  { off: "text on a sheet that is a dataset again is dropped", by: "people", find: "if (src.kind !== 'canvas') this.wait(node, later)", put: "" },
  { off: "the names of sheets that a snapshot brings are not weighed", by: "people", find: "for (const s of this.coming) by.set", put: "for (const s of [] as Coming[]) by.set" },
  { off: "undoing an insert takes lines that others have filled", by: "people", find: "if (dead && full?.has(id)) { kept++; continue }", put: "" },
  { off: "who typed in a deleted sheet is not told", by: "parked", find: "if (!had.has(s.id)) this.takenSheet(s.id)", put: "" },
  { off: "a file may name any number of cells", by: "hostile", file: "pack", find: "Math.min(all, Object.keys(s?.cells ?? {}).length + 100)", put: "all" },
  // undo is whole or refused (dash-collab.md §6.4)
  { off: "undo writes over what others typed since", by: "people", find: "if ((this.over.get(at) ?? -1) >= m.from) return 'clash'", put: "" },
  { off: "undo takes along what others wrote beside it", by: "people", find: "return left === mask ? next :", put: "return 1 ? next :" },
  { off: "undo of a sheet that is another version now", by: "people", find: "same = (id: string): boolean => this.root(id) === (m.roots[id] ?? '')", put: "same = (_id: string): boolean => true" },
  { off: "a version that is put back is a new one", by: "people", find: "if (this.gives.has(p.id)) this.again.set(", put: "if (false) this.again.set(" },
  { off: "a step loses a cell and goes on", by: "people", find: "if (to === null) this.halved++;", put: "" },
  { off: "a step loses a patch and goes on", by: "people", find: "out = can.length === out.length || patches.some(isName) ? can : null", put: "out = can" },
  { off: "a renamed tab writes over the formulas that name it", by: "people", find: "if (again) { this.echo.set(at, r);", put: "if (false) { this.echo.set(at, r);" },
  { off: "a refusal is not said", by: "people", find: "      this.onRefused?.()\n", put: "" },
  { off: "an undo that would put back a version after a reconnect", by: "people", find: "(!p.sheet || (m.of === this && ", put: "(!p.sheet || (1 && " },
  { off: "redo of a conversion leaves out what others put in the dataset", by: "back", find: "g !== undefined && g >= m.from - 1", put: "g !== undefined && g > g + m.from" },
  { off: "what a colleague did to a dataset that is gone is not put back", by: "back", find: "const late = [...this.pending[shNode(s.id)] ?? []", put: "const late = [...[] as Op[]" },
  { off: "…nor to a column that is gone", by: "back", find: "for (const [k, e] of Object.entries(this.stash[node] ?? {})) { const r = this.reg(node, k); if (r && r[1]", put: "for (const [k, e] of Object.entries(this.stash[node] ?? {})) { const r = this.reg(node, k); if (0 && r && r[1]" },
  { off: "nobody is told what a new type left out", by: "back", find: "if (op.hv && !op.re && !this.gave.has(node)) this.takenIn(", put: "if (0) this.takenIn(" },
  { off: "names change in the middle of a snapshot", by: "rename", find: "this.asOf = mid\n", put: "\n" },
  { off: "a dataset that comes in is read by its old column names", by: "rename", find: "this.nameColumns(t); this.pruneDead(doc, t)", put: "this.pruneDead(doc, t)" },
  { off: "a row that came with its dataset is moved by an older insert", by: "back", find: "if (superseded && sheet && rleHas(sheet.rids, rid) && rleHas(this.base", put: "if (0 && sheet && rleHas(sheet.rids, rid) && rleHas(this.base" },
  { off: "an edit heard after the undo is dropped", by: "back", method: "returned", start: "if (1) return [];" },
  { off: "rows put in meanwhile go by made-up places", by: "back", find: "this.keyed.set(sheet.id, {", put: "void ({" },
  { off: "values from before a dataset was put in again stay after a snapshot", by: "back", method: "fromBefore", start: "if (1) return;" },
  { off: "what was there already is read by the names of when typing began", by: "rename", find: "const stood = !older && this.typing ?", put: "const stood = !older && this.typing && 0 ?" },
  { off: "a row's number used before gives its place", by: "back", find: "((this.births[node] || this.tombs[node]) && rleHas(this.base[p.sheet] ?? [], rid))", put: "(this.births[node] || this.tombs[node])" },
  { off: "what is kept back does not go along to a new state", by: "people", find: "    for (const [k, v] of was.own) {", put: "    for (const [k, v] of [] as Array<[string, unknown]>) {" },
  // the rest of that day
  { off: "a sheet that is shown again has no name in its step", by: "people", find: "attic[p.id] ? [{ ...tableIn(attic[p.id]), id: p.id, name: this.called(attic[p.id]), kind: attic[p.id].kind, put: true, back: true }] : []", put: "[]" },
  { off: "corrections of a dataset put in are not noted", by: "people", find: "known.add(kind === 'cell' ? cvKey(k) : k); this.noteOf(id, kind, k, v) }", put: "known.add(kind === 'cell' ? cvKey(k) : k); if (kind !== 'over') this.noteOf(id, kind, k, v) }" },
  { off: "typed names mean sheets from before", by: "people", find: "const back = this.undoing ? patches :", put: "const back = 1 ? patches :" },
  { off: "merges of the version before", by: "people", find: "if (!isCvKey(k) && !(k in p.sheet!)) delete had[k]", put: "void k" },
  { off: "rules do not follow a renamed tab", by: "rename", find: "!(key === 'validations' && Array.isArray(v) && v.some(", put: "!(0 && Array.isArray(v) && v.some(" },
  { off: "kept-back text goes out with a column", by: "people", find: "if (this.own.get(`${n} ${key}`) === e && this.where(", put: "if (false && this.where(" },
  { off: "kept-back text goes out with an older version", by: "people", find: "for (const k of mine ?? [])", put: "for (const k of [] as string[])" },
  { off: "clocks are followed without end", by: "sync-apart", file: "limits", find: "(l as number) <= from + CLOCK_REACH ? l as number : from + CLOCK_STEP", put: "l as number" },
  { off: "lines past the end one by one", by: "hostile", find: "Math.min(run.rest(lineId(g.src, k)), g.to - k + 1)", put: "1" },
  { off: "a million rows without a value", by: "hostile", file: "check", find: "const EMPTY_ROWS = 50_000", put: "const EMPTY_ROWS = 1_048_576" },
  { off: "an edit that is none goes into the file", by: "hostile", file: "session", find: "this.log.push(fine ? o :", put: "this.log.push(1 ? o :" },
  { off: "a new tab's name is news although a formula says it", by: "people", find: "!old.all!.has(n) && !strays.has(n)", put: "!old.all!.has(n)" },
  // names, at the moment of an undo
  { off: "one cell that a colleague changed keeps a thousand", by: "people", find: "&& !p.whole)\n", put: "&& !p.whole && false)\n" },
  { off: "cells that belong together go one by one", by: "people", find: "|| p.op === 'setOverrides') && !p.whole)", put: "|| p.op === 'setOverrides'))" },
  { off: "cells kept are not said", by: "people", find: "if (kept && out.length) this.keptNow.push", put: "if (false) this.keptNow.push" },
  { off: "a step's names are read before it", by: "people", find: "    this.renamed = this.naming(patches, this.attic)\n    let V", put: "    let V" },
  { off: "a sheet put in is read by its old name", by: "people", find: "name: typeof called === 'string' ? called : raw.name", put: "name: raw.name" },
  { off: "a move forgets the names of no sheet", by: "people", find: " && !isLoose(lost)) continue", put: ") continue" },
  { off: "a step says (2) where there is one now", by: "people", find: "name: (id) => (goes.has(id) ? undefined : after.name(id))", put: "name: (id) => this.doc.sheets.find((s) => s.id === id)?.name" },
  { off: "redo of a delete takes what others wrote since", by: "people", find: "full = dead ? this.filled(", put: "full = p.undoes ? this.filled(" },
  { off: "redo of a delete is refused for what others wrote before", by: "people", find: "this.othersIn(p.id, m)", put: "this.othersIn(p.id)" },
  { off: "read in pieces, a file is read once more", by: "people", find: "this.unread = g; return } } })", put: "return } } })" },
  // what was on a deleted sheet leaves no window (§6.3)
  { off: "a state does not say what it left out", by: "people", find: "if (news) for (const l of [rstate.less, rstate.thin])", put: "if (news) for (const l of [] as unknown[])" },
  { off: "a poorer copy counts as all of a sheet", by: "people", find: "if (!behind && !poor.has(s.id)) this.thin.delete(s.id)", put: "if (1) this.thin.delete(s.id)" },
  { off: "this window loses deleted sheets with a snapshot", by: "sync-apart", find: "[...this.doc.sheets, ...Object.values(this.attic)].filter(", put: "[...this.doc.sheets].filter(" },
  { off: "…and those that it still had", by: "sync-apart", find: "[...this.doc.sheets, ...Object.values(this.attic)].filter(", put: "[...Object.values(this.attic)].filter(" },
  { off: "…in the places of now", by: "sync-apart", find: "there = from?.inFrameOf(this, this.names())", put: "there = kept?.doc" },
  { off: "the room's snapshot has not got a sheet that is shown again", by: "sync-apart", file: "session", find: "back ||= o.op === 'und'", put: "void back" },
  { off: "who has the same of a sheet sends it all the same", by: "sync-apart", file: "session", find: "|| has[id] !== mine[id]", put: "|| 1" },
  { off: "a sheet that never was is waited for", by: "sync-apart", find: "!!(this.pos[n] || this.tombs[n] || this.births[n]) && ", put: "" },
  { off: "a window waits for good and the room gets no snapshot", by: "sync-apart", file: "session", find: "this.state.missing.some((id) => !this.gaveUp.has(this.state.shownSince(id)))", put: "this.state.missing.length > 0" },
  { off: "edits left out of a file are not said to be", by: "people", find: "if (op.of !== undefined) this.suspect(op.of);", put: "" },
  { off: "unsent edits of a deleted sheet go into the file", by: "sync-apart", file: "session", find: "const log = gone.size ? unsent.map(said) : unsent", put: "const log = unsent" },
  { off: "the room keeps a deleted sheet", by: "sync-apart", file: "online", find: "    if (!when) return\n", put: "    if (when !== 'now') return\n" },
  { off: "one that lacks a sheet answers for it", by: "sync-apart", file: "session", find: "here.filter((id) => poor.includes(id))", put: "[] as string[]" },
  { off: "who opens a file does not ask for a sheet that is back", by: "sync-apart", file: "session", find: "    if (this.state.lacking.length) this.ask()\n    this.want(true)", put: "    this.want(true)" },
  { off: "a snapshot without all of a sheet takes the place of what is here", by: "sync-apart", file: "session", find: " && !this.state.holdsMore(rdoc, state)", put: "" },
  { off: "one who has not all of a sheet makes it whole for another", by: "sync-apart", find: "if (!behind && !poor.has(s.id))", put: "if (!behind)" },
  { off: "what waits is kept once more with every snapshot", by: "sync-apart", find: "    if (had.keys.has(k)) return\n", put: "" },
  { off: "who waits for a sheet makes its state the room's", by: "sync-apart", file: "online", find: "(session.waitsForSheet ? null : session.snapshot())", put: "session.snapshot()" },
  { off: "a state does not say which sheets it waits for", by: "sync-apart", find: "[...this.thin, ...this.missing]", put: "[...this.thin]" },
  { off: "corrections of a deleted column are drawn", by: "sync-apart", find: " || (this.dead(colNode(sh, col)) && !sheet.data[col])", put: "" },
  // deleted rows, columns and comments (§6.5)
  { off: "text of deleted rows goes out", by: "deleted-lines", method: "withoutText", start: "if (1) return j;" },
  { off: "a state does not say where something was", by: "deleted-lines", find: "...(Object.keys(gaps).length ? { gaps } : {})", put: "" },
  { off: "what an undo knows is written over what is only marked", by: "deleted-lines", find: "if (!this.gaps[n]?.[key] && ", put: "if (" },
  { off: "nobody keeps what a colleague's undo left out", by: "deleted-lines", method: "passes", start: "if (1) return;" },
  { off: "this window loses the text of deleted rows with a snapshot", by: "deleted-lines", find: "for (const [n, st] of Object.entries(was.stash)) for", put: "for (const [n, st] of Object.entries({} as typeof was.stash)) for" },
  { off: "what is missing in a row that is back is not said", by: "deleted-lines", file: "session", find: "for (const { sheet, cells } of this.state.unmet())", put: "for (const { sheet, cells } of [] as Array<{ sheet: string; cells: string[] }>)" },
  { off: "anything given is taken", by: "deleted-lines", find: "w = this.wanted.get(at)\n      if (!w || cmpReg(w.r, r) !== 0) continue", put: "w = { n, k, r, mine: false }" },
  { off: "what came with a row is not given back", by: "people", find: " && !(this.given && cmpReg([op.l, op.a], birth) === 0)", put: "" },
  { off: "a column that is back leaves out the rows put in meanwhile", by: "deleted-lines", find: "if (e && e.v !== undefined && e.v !== null && e.r[1] !== this.actor", put: "if (0 && e && e.v !== undefined && e.v !== null && e.r[1] !== this.actor" },
  { off: "what is deleted is given to who asks", by: "deleted-lines", find: "if (!this.isHere(sheet, n, k, cx)) {", put: "if (0) {" },
  { off: "comments from before sharing leave a mark", by: "deleted-lines", find: "if (k !== CM_GONE) this.own.set", put: "if (!isCmNode(n)) this.own.set" },
  { off: "refused edits wait a minute", by: "sync-apart", file: "online", find: "Math.min(OnlineTransport.REFUSED_MS * 2 ** this.refusals++, OnlineTransport.REFUSED_MAX_MS)", put: "60_000" },
  { off: "a room that refuses is asked as often as ever", by: "sync-apart", file: "online", find: "2 ** this.refusals++", put: "1" },
  // a dataset, by snapshot (§6.9e)
  { off: "what came back with rows is not taken from a snapshot", by: "people", find: "if (id[0] === 'r') { if (back.has(nodeSheet(id))) {", put: "if (id[0] === 'r') { if (0) {" },
  { off: "nor what came back with a dataset or a column", by: "people", find: "if (id[0] === 'c' || dst.kind === 'table') this.fromBefore(", put: "if (0) this.fromBefore(" },
  { off: "a formula is taken without what is known of it", by: "people", find: "if (id[0] === 'c' && !this.said(id, 'formula')) theirs.take(this, id, 'formula')", put: "" },
  { off: "rows are placed by those of the version before", by: "people", find: "if (born && !(theirBorn && cmpReg(born, theirBorn) === 0)) continue", put: "" },
  { off: "what was put in on a dataset that is a spreadsheet here is dropped", by: "people", method: "waitTable", start: "if (1) return;" },
  { off: "a value that came with its row has no age", by: "people", find: "if (mine && !(r && regNewer(r, mine))) r = mine", put: "" },
  { off: "a column that was computed has no place for a value", by: "people", file: "../store", find: "if (!col || col.formula) throw", put: "if (1) throw" },
  { off: "a column changed twice in a step is sent as it was before", by: "people", find: " || twice(patches))", put: ")" },
  { off: "what a step wrote after a new type is overwritten", by: "people", find: "&& !(said && regNewer(", put: "&& !(0 && regNewer(" },
  { off: "a step that is refused counts as written", by: "people", find: "for (const p of patches) applyPatch(trial, structuredClone(p))", put: "" },
  { off: "rules of a spreadsheet that comes in are not read", by: "people", file: "codec", find: "!Object.keys(s).some((k) => names(k, (s as unknown as Record<string, unknown>)[k]))", put: "!names('validations', s.validations)" },
  { off: "what was set on a column meanwhile is forgotten by a snapshot", by: "people", find: "if (now.kind === 'table') this.replayColumnStash(now)", put: "" },
  { off: "nor is it kept while it is a spreadsheet", by: "people", find: "|| (node[0] === 'c' && !localNode(doc, node))", put: "" },
  { off: "a column keeps the storage it had", by: "people", find: "if (!rows && (rd.enc === 'dict'", put: "if (0 && (rd.enc === 'dict'" },
  { off: "rows come in with what a newer column has not got", by: "people", method: "beforeColumn", start: "if (1) return false;" },
  { off: "rows whose keys are gone stand at the end", by: "people", find: "if (bare.some(Boolean)) {", put: "if (0) {" },
  { off: "that a cell was cleared is not in the file", by: "people", find: "if (at.length) return without(o, none)", put: "if (at.length) return []" },
  { off: "what waits for a column is in every file", by: "deleted-lines", find: "(this.dead(n) || this.doc.sheets.some((s) => s.kind === 'canvas' && s.id === nodeSheet(n)))", put: "this.dead(n)" },
  { off: "rows come in one by one", by: "people", method: "rowsAtOnce", start: "if (1) return null;" },
  { off: "each row's key is longer than the one before", by: "people", find: "if (run > 8) {", put: "if (0) {" },
  { off: "undone rows are empty in a column put in anew", by: "people", method: "handBack", start: "if (1) return;" },
  { off: "…also when the column's author hears of them", by: "people", method: "again_", start: "if (1) return;" },
  { off: "a dataset that is back speaks for rows it had not", by: "people", method: "withSheet", start: "if (1) return this.births[shNode(nodeSheet(node))];" },
  { off: "old places of rows come back with an old state", by: "people", find: "if (sb && !(theirs && cmpReg(sb, theirs) === 0) && !(own && regNewer(own, sb))) continue\n      if (!(id in", put: "if (!(id in" },
  { off: "an insert that is made again leaves the column empty", by: "people", find: "if (c && values) make(", put: "if (0) make(" },
  { off: "two people repeat each other's inserts without end", by: "people", find: "|| (op.re && (op.op === 'ins' ||", put: "|| (0 && op.re && (op.op === 'ins' ||" },
  { off: "a column that this person put back is deleted again for a colleague", by: "people", find: "(this.gave.get(op.n) === g || again(op.n) ||", put: "(again(op.n) ||" },
  { off: "a value put back is as new as its stamp", by: "people", find: "return op.l ? !regNewer(this.ageOf(n, k) ?? x,", put: "return op.l ? !regNewer(x," },
  { off: "a repeated delete forgets what it took away", by: "people", method: "keepAway", start: "if (1) return;" },
  { off: "corrections that go with a delete count as an edit of their own", by: "people", find: "if (sh === undefined || op.with ||", put: "if (sh === undefined ||" },
  { off: "a correction is answered for the half that it is not about", by: "people", find: "if (op.op === 'ovr' && !(op.m[i >> 1] & (i % 2 ? 2 : 1))) return false; ", put: "" },
  { off: "nobody is told what choices or a link left out", by: "people", find: "if (op.hv && !op.re && sheet && this.typed.size", put: "if (0 && op.hv && sheet && this.typed.size" },
  { off: "nonsense for ages is read to its end", by: "hostile", find: "if (++steps > most) return", put: "" },
  { off: "what comes in a copy is not made again", by: "people", method: "cameWith", start: "if (1) return;" },
  { off: "a copy does not say how old its values are", by: "people", method: "agesIn", start: "if (1) return;" },
  { off: "a repeated insert has the old name", by: "people", find: "if (c && regNewer(x, [op.l, op.a])) make(", put: "if (0) make(" },
  { off: "keys of many rows are cut short", by: "people", find: "=> spreadKey(i, n).padEnd(spreadWidth(n), '0')", put: "=> spreadKey(i, n)" },
  // the keys at the first share (keys.ts, session.ts, online.ts)
  { off: "the first share keeps the old keys", by: "first-share", file: "online", find: "if (first) session.takeKeys(next!)", put: "" },
  { off: "a window with the old keys does not follow", by: "first-share", file: "session", find: "if (c.room !== f.room) { void this.moveTo(f); return }", put: "if (c.room !== f.room) return" },
  { off: "two at the same moment stay apart", by: "first-share", file: "session", find: "if (this.tie(f, c) || ", put: "if (" },
  { off: "a window opened later is not told", by: "first-share", file: "session", find: "if (c?.room && c.on !== false && c.ownerPriv) this.toWindows(", put: "if (0) this.toWindows(" },
  { off: "a copy from before the first share brings its keys", by: "first-share", file: "session", find: "if (was && will && will.room !== was.room", put: "if (0 && will.room !== was.room" },
  { off: "the other windows are not told of a reset", by: "first-share", file: "online", find: "    session.announceReset(old.room)\n", put: "" },
  { off: "an older file does not stay off after a reset", by: "first-share", file: "keys", find: "=> !!c?.room && !neverSharedYet(c) && wasReset(c.room)", put: "=> false" },
  { off: "a window opened later is not told of a reset", by: "first-share", file: "session", find: "for (const room of this.resets) this.toWindows(", put: "for (const room of [] as string[]) this.toWindows(" },
  { off: "a stopped window's edits stay in this computer", by: "first-share", file: "session", find: "if (f?.t === 'ops' && f.alone &&", put: "if (0 && f?.t === 'ops' && f.alone &&" },
  { off: "where the room came from is forgotten", by: "first-share", file: "session", find: "?.room ?? cameFrom(was.room)) ===", put: "?.room) ===" },
  { off: "a reset is not noted", by: "first-share", file: "online", find: "    noteReset(old.room)\n", put: "" },
  { off: "a comment that is back is not asked for", by: "people", find: "if (op.op === 'set' && op.k === CM_GONE) this.gapsDue = true", put: "" },
  { off: "a column that waits is not in the file", by: "people", find: "return [{ ...o, node: { id, type, name: id } as Column }]", put: "return []" },
  { off: "asked for without end", by: "sync-apart", file: "session", find: "const ASKS = 2,", put: "const ASKS = 1e9," },
  { off: "nobody is told what a file left out", by: "sync-apart", file: "session", find: "if (s) this.emitNotice({ code: 'left-out'", put: "if (0) this.emitNotice({ code: 'left-out'" },
  { off: "columns of a deleted dataset stay in the state", by: "sync-apart", find: "pos: Object.fromEntries(Object.entries(s.pos).filter(([n]) => n[0] === 's' || !gone.has(nodeSheet(n)))),", put: "" },
  { off: "a late edit to a deleted sheet stays in the room", by: "sync-apart", file: "session", find: "old ||= this.state.hidden(id)", put: "old ||= o.op === 'del' && this.state.hidden(id)" },
  { off: "sheets that never were are asked for", by: "sync-apart", find: "if (this.pos[n] || this.tombs[n] || this.births[n]) this.thin.add(id)", put: "void n; this.thin.add(id)" },
  { off: "a snapshot for every deleted sheet", by: "sync-apart", file: "online", find: "const SNAP_GATHER_MS = 5000", put: "const SNAP_GATHER_MS = 0" },
  { off: "deleted sheets are in every file", by: "sync-apart", find: "return all ? j : withoutSheets(this.withoutText(j), own)", put: "return all ? j : this.withoutText(j)" },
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
