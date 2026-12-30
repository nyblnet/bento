// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT WAS TYPED LAST STANDS.
//
// Copies that agree can all be wrong: a value typed in a new row, corrected, and heard in one go by somebody who had given the column another
// type was the first one again, for everybody. So a rig keeps by itself, outside dash's code, what each person wrote into a cell of a dataset,
// and when. In the end the newest of it is what the cell shows, read by the type of its column, or its writer was told that it is gone.
// What somebody took back does not count, and what was there before it does again.

import { SyncSession } from './dash-live-room.ts'
const { readBack = (v: unknown): unknown => v, optionsIn = (): string[] => [] } = await import('../../dash/src/import.ts') as any
const { rowLabel } = await import('../../dash/src/links.ts') as any

type Reg = [number, string]
/** kinds of a column that show what is elsewhere */
const KEEPS_NONE = ['lookup', 'rollup']
interface Said { /** it stood there when it all began, and nobody has written there since */ start?: true; /** a kind that keeps no values (a lookup, a rollup) took it away */ emptied?: true; /** (whose edit it was, where the stamp is that of what it was made of) */ a?: string; by: any; sheet: string; rid: number; col: string; v: unknown; r: Reg; s: number; gone?: boolean; away?: true; /** the versions put back that took it away (each may be undone, by itself: then by the last edit of that undo, and for whoever has heard it) */ put?: Map<object, any>; /** the number of the undo that took it back: who has not heard of that has it still */ goneAt?: number; told?: boolean; shut?: boolean }
const newer = (x: Reg, y: Reg): boolean => x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])
const READ = ['number', 'money', 'percent', 'bool', 'date', 'text']

/** Time goes by for everybody. (dash tells somebody that what they typed is gone only within two minutes of it: whoever was away for longer is told nothing.) */
const clock = Date.now.bind(Date); let ahead = 0; Date.now = () => clock() + ahead
export const later = (minutes: number): void => { ahead += minutes * 60_000 }

export class Typed {
  private said: Said[] = []
  private ops: any[] | null = null
  /** every edit that anybody made, to say what came over a value */
  private all = new Map<string, any>()
  private undoing = false
  constructor() {
    const me = this, was = (SyncSession as any).prototype.remember
    ;(SyncSession as any).prototype.remember = function (ops: any[], ...x: any[]) { for (const o of ops) if (!me.all.has(`${o.a}:${o.s}`)) me.all.set(`${o.a}:${o.s}`, { o, undo: me.undoing }); if (ops.some((o) => o.on || (o.op === 'set' && o.k === 'kind'))) me.look(this.store.doc); if (me.ops) me.ops.push(...ops.filter((o) => o.a === this.actor && !o.re)); return was.call(this, ops, ...x) }
  }
  /** what each record is called, as dash says it, at every moment where a column is made links or text of it: a link is read by these names and no others */
  private look(doc: any): void { for (const t of doc.sheets) if (t.kind === 'table') for (const [a, n] of t.rids) for (let rid = a; rid < a + Math.min(n, 50); rid++) { const x = rowLabel(t, rid), k = `${t.id} ${rid}`, l = this.names.get(k) ?? this.names.set(k, new Set()).get(k)!; l.add(x ? String(x) : '') } }
  /** what each record was called when a window opened or a kind was changed, by dataset and row (`''`: nothing) */
  private names = new Map<string, Set<string>>()
  /** cells of which a window has said that somebody else wrote there too, and that theirs stands (clash.ts) */
  private clashed = new Set<string>()
  /** each window, by who writes or has written in it, and the edits of a version put back that reached it as edits */
  private windows: Array<{ who: Set<string>; got: Set<string> }> = []
  /** WHAT NOBODY CHANGED STANDS: what each cell of the tables said before anybody did anything. In the end one that nobody typed in, cleared or deleted, or where all of that
   *  was taken back, says that still, or what the type and the kind of its column make of it. A whole column was empty once after two undos, and nobody had typed anything in it. */
  private began: Said[] = []
  begins(doc: any): void {
    this.began = doc.sheets.filter((t: any) => t.kind === 'table').flatMap((t: any) => { const rids = t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, j) => a + j))
      return t.columns.flatMap((c: any) => { const d = t.data?.[c.id]; return !d || c.formula || KEEPS_NONE.includes(c.kind) ? [] : rids.map((rid: number, i: number): Said => ({ start: true, by: null, sheet: t.id, rid, col: c.id, v: JSON.parse(JSON.stringify((d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null)), r: [0, ''], s: 0 })) }) })
  }
  /** those of them that this window has to show still */
  private untouched(last: ReadonlyMap<string, Said>): Said[] {
    if (!this.began.length) return []
    const dead = new Set<string>()
    for (const { o, undo } of this.all.values()) {
      // (what was deleted and is there again says what it said: only what is not there is not asked for, `lost`. A dataset that was put in anew, or a new column that got the id of one that was deleted, is another)
      // (a version that was put back says its own values, with the rows and columns that it brings too)
      if (o.op === 'ins' && ((!undo && !o.re) || o.a.startsWith('000'))) dead.add(o.n)
      else if (o.op === 'rins' && o.a.startsWith('000')) for (const r of o.rids) dead.add(`${o.sh} ${r}`)
      else if (o.op === 'cell' && o.a.startsWith('000')) for (const r of o.rids) dead.add(`${o.sh} ${o.col}:${r}`)
    }
    return this.began.filter((x) => !last.has(`${x.sheet} ${x.col}:${x.rid}`) && !dead.has(`${x.sheet} ${x.rid}`) && !dead.has(`${x.sheet} ${x.col}:${x.rid}`) && !dead.has(`s\u001f${x.sheet}`) && !dead.has(`c\u001f${x.sheet}\u001f${x.col}`))
  }
  forget(): void { this.began = []; this.windows = []; this.said = []; this.all.clear(); this.names.clear(); this.clashed.clear() }
  private here(w: any, x: Said): boolean {
    const t = w.doc.sheets.find((s: any) => s.id === x.sheet && s.kind === 'table')
    return !!t?.columns.some((c: any) => c.id === x.col) && t.rids.some(([a, n]: any) => x.rid >= a && x.rid < a + n)
  }
  /** this window closes: what its person typed, now or in an earlier window of the file, and that stands in something deleted at that moment, no file holds, and nobody looks after it from then on
   *  (docs/dash-release.md), unless a later window of theirs does again */
  closes(w: any): void {
    w.session.clashNow?.() // (two seconds go by for people)
    const st = w.session.state, own = new Set([w.session.actor, ...st.selves ?? [], ...w.was ?? []])
    for (const x of this.said) if (own.has(x.r[1])) { if (!this.here(w, x)) x.shut = true; else { const m = st.mine?.get(`r\u001f${x.sheet}\u001f${x.rid} v\u001f${x.col}`); if (m && m.x.r[0] === x.r[0] && m.x.r[1] === x.r[1]) x.shut = false } }
  }
  /** Is this person here again, with a file that they saved after their edit `s`? (Whoever opens an older file of theirs knows nothing of what they did later.) */
  returned?: (actor: string, s: number, x?: unknown) => boolean
  /** what this window's own person typed and that stands in something deleted now: the file it saves does not say that they typed it, and whoever opens that one looks after it no more than after what came later */
  deletedNow(w: any): Set<unknown> { return new Set(this.said.filter((x) => x.r[1] === w.session.actor && !this.here(w, x))) }
  /** the edits of versions put back that covered it */
  private versions(x: Said): any[] {
    const col = `c\u001f${x.sheet}\u001f${x.col}`
    return [...this.all.values()].flatMap(({ o }) => (o.a.startsWith('000') && newer([o.l, o.a], x.r) && ((o.op === 'cell' && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid)) || (o.op === 'ins' && o.n === col)) ? [o] : []))
  }
  /** what came over it */
  why(x: Said, is: unknown = undefined): string {
    if (x.start) return 'nobody has changed it'
    // (their last act on this cell: an undo may have brought back what they had typed before)
    const act = Math.max(x.s, ...[...this.all.values()].flatMap(({ o }) => (o.a === x.r[1] && !o.re && (o.op === 'cell' ? o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) : o.op === 'rins' && o.sh === x.sheet && o.rids.includes(x.rid)) ? [o.s] : [])))
    if (this.returned && !this.returned(x.r[1], act, x)) return 'who typed it has left for good'
    // (…with the value as it is read by now: `1,234` as 1234)
    const cell_ = `${x.sheet} ${x.col}:${x.rid} `, said_ = Array.isArray(x.v) ? x.v.join(', ') : String(x.v ?? '')
    if (this.clashed.has(`${cell_}${said_.slice(0, 80)}`) || [...this.clashed].some((c) => c.startsWith(cell_) && this.reads(said_, c.slice(cell_.length)))) return 'its writer was told that somebody else wrote there too'
    if (x.shut) return 'it stood in something deleted when its writer closed'
    // (a version that was put back covered it, and the writer heard of that by a state alone, which knows both values: docs/dash-collab.md §6.9g, 5)
    // (…and what it put there is what is shown: else something later took the value away)
    const text = (v: unknown): string => (Array.isArray(v) ? v.join(', ') : String(v ?? '')), over = this.versions(x).filter((o) => (o.op === 'ins' ? is === null : [text(o.v[o.rids.indexOf(x.rid)])].some((v) => v === text(is) || this.reads(v, text(is)))))
    if (over.length && !this.windows.some((q) => q.who.has(x.r[1]) && over.some((o) => q.got.has(`${o.a}:${o.s}`)))) return 'a version was put back, and its writer heard of that by a state alone'
    const c = `c\u001f${x.sheet}\u001f${x.col}`, by = [...this.all.values()].filter(({ o }) => newer([o.l, o.a], x.r) && (o.hv ? (o.hv[x.r[1]] ?? 0) < x.s : true)), other = (o: any): boolean => o.a !== x.r[1]
    const redone = by.some(({ o, undo }) => o.op === 'ins' && o.n === c && (undo || o.re))
    if (!redone && by.some(({ o }) => o.op === 'ins' && o.n === c)) return 'a type or a kind given meanwhile'
    if (by.some(({ o }) => o.op === 'cell' && o.hv && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid))) return 'a type or a kind given meanwhile' // (links and choices are written into the whole column)
    if (by.some(({ o }) => o.op === 'ins' && o.n === c)) return 'a type, or the column, given back meanwhile'
    if (by.some(({ o, undo }) => undo && other(o) && o.op === 'cell' && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid))) return 'somebody took back what they had typed there'
    if (by.some(({ o, undo }) => undo && o.op === 'cell' && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid))) return 'its writer took back something later there'
    if (by.some(({ o }) => o.op === 'rins' && o.sh === x.sheet && o.rids.includes(x.rid))) return 'the row deleted and brought back'
    if (by.some(({ o }) => (o.op === 'ins' || o.op === 'und') && o.n === `s\u001f${x.sheet}`)) return 'the dataset deleted and brought back'
    return 'something else'
  }
  /** from here on what this window's person does is known */
  watch(w: any): void {
    const s = w.store, steps: Said[][] = [], back: Said[][] = [], long = (): [number, number] => [s.undoStack?.length ?? 0, s.redoStack?.length ?? 0]
    w.toldOf = []
    const got = new Set<string>(), heard = w.session.applyRemote.bind(w.session); this.windows.push({ who: new Set([w.session.actor, ...w.was ?? []]), got })
    w.session.applyRemote = (ops: any[]): void => { for (const o of ops) if (String(o.a).startsWith('000')) got.add(`${o.a}:${o.s}`); heard(ops) }
    this.look(w.doc)
    const taken = w.session.onTaken; w.session.onTaken = (x: any): void => { w.toldOf.push(...x.said); taken?.(x) }
    const clash = w.session.onClash; w.session.onClash = (l: any[]): void => { for (const c of l) if (c.rid !== undefined) this.clashed.add(`${c.sheet} ${c.col}:${c.rid} ${c.yours}`); clash?.(l) }
    const during = (f: () => unknown): { ops: any[]; is: unknown } => { const had = this.ops; this.ops = []; try { const is = f(); return { ops: this.ops, is } } finally { this.ops = had } }
    const commit = s.commit.bind(s), undo = s.undo.bind(s), redo = s.redo.bind(s)
    s.commit = (p: any): void => {
      const none = (): Set<string> => new Set(w.doc.sheets.flatMap((t: any) => (t.columns ?? []).filter((c: any) => KEEPS_NONE.includes(c.kind)).map((c: any) => `${t.id} ${c.id}`))), were = none()
      const l = [p].flat(), n = long()[0], { ops } = during(() => commit(p)), mine: Said[] = []
      if (l.length && l.every((x: any) => x.op === 'setCells' || x.op === 'insertRows')) for (const o of ops) {
        if (o.op === 'cell') o.rids.forEach((rid: number, i: number) => mine.push({ by: w, sheet: o.sh, rid, col: o.col, v: o.v[i] ?? null, r: [o.l, o.a], s: o.s }))
        else if (o.op === 'rins') for (const [col, v] of Object.entries(o.vals ?? {}) as any) o.rids.forEach((rid: number, i: number) => mine.push({ by: w, sheet: o.sh, rid, col, v: v[i] ?? null, r: [o.l, o.a], s: o.s }))
      }
      // (a lookup or a rollup shows no values: whoever makes another kind of it, by choice, has an empty column before them, and it is that until they take it back)
      const are = none(), derived = (o: any): boolean => were.has(`${o.sh} ${o.col}`) && !are.has(`${o.sh} ${o.col}`)
      if (!mine.length) for (const o of ops) if (o.op === 'cell' && derived(o)) { const on = (o.on ?? []).flatMap(([n, a, b]: any) => Array.from({ length: n }, () => [Math.max(1, a), `${String(b).split('!')[0]}!${String(o.l).padStart(16, '0')}.${o.a}`])); o.rids.forEach((rid: number, i: number) => { if ((o.v[i] ?? null) === null) mine.push({ emptied: true, a: o.a, by: w, sheet: o.sh, rid, col: o.col, v: null, r: on[i] ?? [o.l, o.a], s: o.s }) }) }
      this.said.push(...mine)
      if (long()[0] !== n || ops.length) { steps.push(mine); back.length = 0 }
    }
    // (…and one that dash refuses, and says so, takes nothing back)
    s.undo = (): unknown => { const st = w.session.state, heard = st.onRefused; let refused = false; st.onRefused = (...x: any[]): void => { refused = true; heard?.(...x) }
      const n = long()[0], { ops, is } = during(() => this.taking(() => undo())); st.onRefused = heard
      if (refused && !ops.length) { if (long()[0] < n) steps.pop(); return is }
      if (long()[0] < n) { const l = steps.pop() ?? [], at = Math.max(0, ...ops.map((o) => o.s)); for (const x of l) { x.gone = true; x.goneAt = at } back.push(l) } return is }
    s.redo = (): unknown => {
      // (one that dash refuses, and says so, brings nothing back)
      const st = w.session.state, heard = st.onRefused; let refused = false; st.onRefused = (...x: any[]): void => { refused = true; heard?.(...x) }
      const n = long()[1], had = long()[0], { ops, is } = during(() => redo()); st.onRefused = heard
      // (…nor does one of which nothing is left to do: there is no step to take back then)
      if (!ops.length && long()[1] < n && long()[0] === had) { back.pop(); return is }
      if (refused && !ops.length) { if (long()[1] < n) steps.push(back.pop() ?? []); return is }
      if (long()[1] < n) { const l = back.pop() ?? [], r: Reg = [Math.max(0, ...ops.map((o) => o.l)), w.session.actor], again = ops.length ? l.map((x) => ({ ...x, r: ops.some((o) => o.op === 'rins' && o.sh === x.sheet && o.rids.includes(x.rid)) ? x.r : r /* (a row that is put in again brings what was in it, as old as it was) */, s: Math.max(...ops.map((o) => o.s)), gone: false })) : l; if (!ops.length) for (const x of l) x.gone = false; else this.said.push(...again); steps.push(again) }
      return is
    }
  }
  /** This window's person puts an earlier version back (`f`), and with it takes back all that they had heard of by then; `undone`: and that is taken back itself */
  putBack(w: any, f: () => unknown, undone = false): void {
    const vv = { ...w.session.state.vv }
    if (undone) { const had = this.all.size; f(); const by = [...this.all.values()].slice(had).map(({ o }) => o).filter((o) => o.a.startsWith('000')).pop(); for (const x of w.putAway ?? []) if (!x.away && by) x.put!.set(w.put, by); w.putAway = []; return }
    // (a cell that the version has just as it is keeps what was typed there)
    const at = (x: Said): string => { const t = w.doc.sheets.find((q: any) => q.id === x.sheet && q.kind === 'table'), d = t?.data?.[x.col], i = d ? t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, j) => a + j)).indexOf(x.rid) : -1; return i < 0 ? 'none' : JSON.stringify((d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null) }
    const heard = this.said.filter((x) => !x.gone && x.s <= (vv[x.r[1]] ?? 0)), was = heard.map(at); f()
    w.putAway = heard.filter((x, i) => was[i] === 'none' || at(x) !== was[i])
    // (a row or column that was deleted by then comes back, if ever, as it last stood: with what the version had there)
    heard.forEach((x, i) => { if (was[i] === 'none' && at(x) !== 'none') x.away = true })
    w.put = {}; for (const x of w.putAway) (x.put ??= new Map()).set(w.put, null)
  }
  private taking(f: () => unknown): unknown { this.undoing = true; try { return f() } finally { this.undoing = false } }
  private text(w: any, t: any, col: any, v: any): string {
    if (!Array.isArray(v)) return v === null || v === undefined ? '' : String(v)
    const to = w.doc.sheets.find((x: any) => x.id === col.to) ?? w.doc.sheets.find((x: any) => x.kind === 'table' && x.id !== t.id)
    return v.map((x) => (typeof x === 'number' && to ? rowLabel(to, x) ?? '' : String(x))).filter(Boolean).join(', ')
  }
  /** read by one type (or as choices) and then by another, as a column that had both would, or as a whole column is read, by which `1,234` is 1234 (or 1.234) and `1/2/2024` a day. Nothing else is a reading of it. */
  private reads(typed: string, shown: string): boolean {
    const by = (s: string): string[] => [...READ.map((q) => String(readBack(s, q))), s.split(',').map((x) => x.trim()).filter(Boolean).join(', ')]
    // (a point or a comma is a sign of thousands only before three digits)
    const nums = (s: string): number[] => { const y = s.replace(/\s/g, ''); return [/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(y) ? y.replace(/,/g, '') : '', /^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(y) ? y.replace(/\./g, '').replace(',', '.') : '', /^-?\d+(?:[.,]\d+)?$/.test(y) ? y.replace(',', '.') : ''].filter(Boolean).map(Number) }
    const day = (s: string): string => { const m = /^\s*(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})\b/.exec(s); return m ? [m[1], m[2], m[3]].map(Number).sort((a, b) => a - b).join() : '' }
    return shown !== '' && ((typed.trim() !== '' && Number(typed) === Number(shown) && Number.isFinite(Number(shown))) || by(typed).some((s) => by(s).includes(shown)) || nums(typed).some((x) => nums(shown).includes(x)) || (/^\d{4}-\d\d-\d\d/.test(shown) && day(typed) !== '' && day(typed) === day(shown)))
  }
  /** all that this record was ever called: now, in what was written in its row, and in the edits that say names */
  private called(w: any, from: string, rid: number, only = false): Set<string> {
    const out = new Set<string>()
    for (const t of w.doc.sheets) if (t.kind === 'table' && t.id !== from) { const n = rowLabel(t, rid); if (n) out.add(String(n)) }
    for (const [k, l] of this.names) if (k.endsWith(` ${rid}`) && !k.startsWith(`${from} `)) for (const x of l) out.add(x)
    for (const { o } of this.all.values()) {
      if (!only && o.op === 'cell' && o.sh !== from) { const i = o.rids.indexOf(rid); if (i >= 0) out.add(String(o.v[i])) }
      for (const x of Object.values(o.names ?? {}) as any[]) if (x?.of && Object.hasOwn(x.of, rid)) out.add(String(x.of[rid]))
    }
    return out
  }
  /** this record is in no other dataset any more, or was deleted after the link to it was made (its name went with it, also if it came back: docs/dash-release.md) */
  private dead(w: any, x: Said, q: number): boolean {
    return !w.doc.sheets.some((y: any) => y.kind === 'table' && y.id !== x.sheet && y.rids.some(([p, n]: any) => q >= p && q < p + n))
      || [...this.all.values()].some(({ o }) => newer([o.l, o.a], x.r) && ((o.op === 'rdel' && o.sh !== x.sheet && o.rids.includes(q)) || (o.op === 'del' && o.n[0] === 's' && o.n !== `s\u001f${x.sheet}`)))
  }
  private madeOf(w: any, x: Said, is: unknown, typed: string, shown: string): boolean {
    // (records and choices by what they are called: the same ones, each of them once. A record may have been called otherwise when the link was made)
    const parts = (y: string): string[] => [...new Set(y.split(',').map((z) => z.trim()).filter(Boolean))], recs = [x.v, is].find((l): l is number[] => Array.isArray(l) && l.some((y) => typeof y === 'number'))
    const names = (y: string): string => parts(y).sort().join(), other = recs && String(recs === x.v ? is : x.v)
    const alike = recs && !(Array.isArray(x.v) && Array.isArray(is)) ? ((l: string[]): boolean => l.length > 0 && l.every((y) => recs.some((q) => this.called(w, x.sheet, q).has(y))) && recs.every((q) => (Array.isArray(x.v) && this.dead(w, x, q)) || l.some((y) => this.called(w, x.sheet, q).has(y))))(parts(other!)) : names(typed) === names(shown)
    if (is === null) return false
    // (records that are called so in a column that is no link any more: nobody writes that, every copy reads it so)
    const oneOf = (l: unknown, y: string): boolean => Array.isArray(l) && l.length === 1 && [...this.called(w, x.sheet, l[0])].some((q) => q !== '' && (q.trim().toLowerCase() === y.trim().toLowerCase() || this.reads(q, y) || (typeof readBack(q, 'bool') === 'boolean' && readBack(q, 'bool') === readBack(y, 'bool'))))
    // (several names as dash joins them; a name may have commas in it)
    const joined = (l: number[]): string[] => l.reduce<string[]>((out, q) => out.flatMap((h) => [...this.called(w, x.sheet, q), ...(this.dead(w, x, q) ? [''] : [])].slice(0, 12).map((n) => (h && n ? `${h}, ${n}` : h || n))).slice(0, 4000), [''])
    if (recs && recs.length > 1 && other && joined(recs).includes(other)) return true
    // (…or other records that are called just the same in the edits that made them links: by the name alone nobody can tell them apart)
    if (Array.isArray(x.v) && Array.isArray(is) && [x.v, is].every((l) => l.length > 0 && l.every((q) => typeof q === 'number'))) { const said = (l: number[]): string[] => l.map((q) => [...new Set([...this.all.values()].flatMap(({ o }) => (o.op === 'cell' && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) ? [o.names?.[o.col]?.of?.[q]] : [])).filter(Boolean))].sort().join('|')).sort(); const a = said(x.v), b = said(is); if (a.every(Boolean) && a.join('\u001f') === b.join('\u001f') && [...this.all.values()].some(({ o }) => o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) && JSON.stringify(o.v[o.rids.indexOf(x.rid)]) === JSON.stringify(is))) return true }
    // (…or without those that nobody ever gave a name, once the column was none of links for a while: a text says names only)
    if (Array.isArray(x.v) && Array.isArray(is) && is.length > 0 && [x.v, is].every((l) => l.every((q) => typeof q === 'number')) && is.every((q) => (x.v as unknown[]).includes(q)) && x.v.every((q) => is.includes(q) || Object.values(this.all.get(`${x.r[1]}:${x.s}`)?.o.names ?? {}).some((y: any) => y?.of?.[q as number] === '')) && [...this.all.values()].some(({ o }) => o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) && typeof o.v[o.rids.indexOf(x.rid)] === 'string')) return true
    // (a text with a comma that an undo put back while the column was choices: it says those choices, and has a space after the comma since)
    if (typeof x.v === 'string' && is === optionsIn(x.v).join(', ') && [...this.all.values()].some(({ o, undo }) => undo && o.op === 'cell' && o.from && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) && JSON.stringify(o.v[o.rids.indexOf(x.rid)]) === JSON.stringify(optionsIn(x.v)))) return true
    // (…as choices, each name with its commas)
    if (Array.isArray(x.v) && Array.isArray(is) && x.v.length > 0 && x.v.every((q) => typeof q === 'number') && is.every((q) => typeof q === 'string') && joined(x.v as number[]).some((y) => parts(y).join() === is.join())) return true
    // (a text that was made links to the records it names, and a text again: what they are called by then, without those that were deleted)
    if (typeof x.v === 'string' && (typeof is === 'string' || (Array.isArray(is) && is.every((q) => typeof q === 'string')))) for (const { o } of this.all.values()) if (o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid)) {
      const l = o.v[o.rids.indexOf(x.rid)]
      if (Array.isArray(l) && l.length > 1 && l.every((q) => typeof q === 'number') && parts(typed).length > 0 && parts(typed).every((y) => l.some((q) => this.called(w, x.sheet, q).has(y))) && joined(l).some((y) => (Array.isArray(is) ? parts(y).join() === is.join() : y === shown))) return true
    }
    const list = recs && Array.isArray(recs === x.v ? is : x.v) ? (recs === x.v ? is : x.v) as unknown[] : null // (a name with commas in it is several choices)
    if (recs && (alike || oneOf(recs, other!) || (list && recs.length === 1 && [...this.called(w, x.sheet, recs[0])].some((q) => [...new Set(q.split(',').map((z) => z.trim()).filter(Boolean))].join() === list.join())))) return true
    if (typed !== '') for (const { o } of this.all.values()) if (o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid)) { const l = o.v[o.rids.indexOf(x.rid)]; if (oneOf(l, typed) && oneOf(l, shown)) return true }
    if (!(Array.isArray(x.v) || Array.isArray(is) ? alike || (names(typed) !== '' && this.reads(typed, shown)) : this.reads(typed, shown))) return false
    for (const { o } of this.all.values()) if (o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid)) {
// (of this very value: by its stamp, or by its age where an undo has put it back)
      const i = o.rids.indexOf(x.rid), each = (l?: any[]): any => (l ?? []).flatMap(([n, l_, a]: any) => Array.from({ length: n }, () => [l_, a]))[i], its = (r: any): boolean => !!r && r[0] === x.r[0] && r[1].split('!')[0] === x.r[1]
      if ((its(each(o.on)) || its(each(o.from))) && (JSON.stringify(o.v[i]) === JSON.stringify(is) || (!Array.isArray(o.v[i]) && this.reads(String(o.v[i]), shown)))) return true
    }
    return false
  }
  causes: string[] = []
  /** each cell of this window that does not show what was typed there last, though its writer was not told */
  lost(w: any): string[] {
    const told = new Map<any, string[]>() // (one notice is about one value)
    const last = new Map<string, Said>(), out: string[] = []; this.causes = []
    // (what never reached this window, as its writer closed before anybody heard of it, is not lost by anybody here)
    const heard = (a: string): number => w.session.state.vv[a] ?? 0
    for (const x of this.said) { if ([...x.put?.values() ?? []].some((by) => !by || heard(by.a) < by.s) || (x.gone && !(x.goneAt && heard(x.by.session.actor) < x.goneAt)) || heard(x.a ?? x.r[1]) < x.s) continue; const k = `${x.sheet} ${x.col}:${x.rid}`, y = last.get(k); if (!y || newer(x.r, y.r)) last.set(k, x) }
    // (nor of a cell where a version took away what somebody had typed, and stands: what it says there is the version's)
    const put = new Set(this.said.flatMap((x) => ([...x.put?.values() ?? []].some((by) => !by) ? [`${x.sheet} ${x.col}:${x.rid}`] : [])))
    for (const x of this.untouched(last)) if (!put.has(`${x.sheet} ${x.col}:${x.rid}`)) last.set(`${x.sheet} ${x.col}:${x.rid}`, x)
    for (const [k, x] of last) {
      const t = w.doc.sheets.find((s: any) => s.id === x.sheet && s.kind === 'table'), col = t?.columns.find((c: any) => c.id === x.col), d = t?.data?.[x.col]
      if (!t || !col || col.formula || KEEPS_NONE.includes(col.kind) || !d) continue
      // (two windows of this rig have put in a column under one id, by chance: it is another column)
      if ([...this.all.values()].some(({ o, undo }) => o.op === 'ins' && o.n === `c\u001f${x.sheet}\u001f${x.col}` && !undo && !o.re && !o.hv && newer([o.l, o.a], x.r))) continue
      // (…or whoever typed it took that column out themselves, and then somebody put in a new one that got the same id)
      const node = `c\u001f${x.sheet}\u001f${x.col}`, edits = [...this.all.values()], own = edits.find(({ o }) => o.op === 'del' && o.n === node && o.a === x.r[1] && newer([o.l, o.a], x.r))
      if (own && edits.some(({ o, undo }) => o.op === 'ins' && o.n === node && !undo && !o.re && !o.a.startsWith('000') && newer([o.l, o.a], [own.o.l, own.o.a]))) continue
      const i = t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, j) => a + j)).indexOf(x.rid); if (i < 0) continue
      const is = (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null, shown = this.text(w, t, col, is), typed = this.text(w, t, col, x.v)
      if (x.emptied && is !== null) continue // (it says more than whoever emptied it expects: nothing is lost)
      // (a text among choices is the choices that it says, each of them once)
      const each = (s: string): string => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))].join()
      // (records in a link that is empty now are lost, whatever they are called)
      // (a link to records without any name is blank for its writer too)
      if (typed === '' && Array.isArray(x.v) && x.v.length > 0 && x.v.every((q: any) => Object.values(this.all.get(`${x.r[1]}:${x.s}`)?.o.names ?? {}).some((y: any) => y?.of?.[q] === ''))) continue
      // (a version covered it, and its writer has seen what that put there, and typed over it: whatever they did then)
      if (this.versions(x).some((o) => [...this.all.values()].some(({ o: q }) => q.a === x.r[1] && q.op === 'cell' && q.sh === x.sheet && q.col === x.col && q.rids.includes(x.rid) && (q.saw ?? []).flatMap(([n, l, a]: any) => Array.from({ length: n }, () => `${l} ${a}`))[q.rids.indexOf(x.rid)] === `${o.l} ${o.a}`))) continue
      const bare = is === null && col.kind === 'link' && Array.isArray(x.v) && x.v.length > 0
      if (!bare && (shown === typed || (col.kind === 'multi' && Array.isArray(is) && shown.split(', ').join() === each(typed)) || READ.some((q) => String(readBack(typed, q)) === shown) || READ.some((q) => String(readBack(shown, q)) === typed))) continue
      // (what is shown is what somebody typed there later, over which a version was put for a while)
      if (this.said.some((y) => y.put?.size && !y.gone && y.sheet === x.sheet && y.col === x.col && y.rid === x.rid && newer(y.r, x.r) && this.text(w, t, col, y.v) === shown)) continue
      // (it was made choices and is text again: each choice is there once, docs/dash-release.md. Or records were made text and links again, and another record has the same name)
      const been = (kind: string | null): boolean => [...this.all.values()].some(({ o }) => o.op === 'set' && o.k === 'kind' && (o.v ?? null) === kind && o.n === `c\u001f${x.sheet}\u001f${x.col}` && newer([o.l, o.a], x.r)), names = (q: any): string[] => [...this.called(w, x.sheet, q)].filter(Boolean)
      if (typed !== '' && each(shown) === each(typed) && been('multi')) continue
      if (Array.isArray(x.v) && Array.isArray(is) && x.v.length === is.length && been('link') && x.v.every((q: any, i: number) => typeof q === 'number' && typeof is[i] === 'number' && names(q).some((y) => names(is[i]).includes(y)))) continue
      // (a link made text is what its records are called, without those that were deleted, and a type reads that: `y` is a yes)
      if (Array.isArray(x.v) && x.v.length > 0 && x.v.length < 6 && !Array.isArray(is) && is !== null && x.v.every((q: any) => typeof q === 'number')) {
        const said = x.v.map((q: any) => [...names(q).slice(0, 6), ...(this.dead(w, x, q) || this.called(w, x.sheet, q, true).has('') ? [''] : [])]).reduce((l: string[][], n: string[]) => l.flatMap((y) => n.map((z) => (z ? [...y, z] : y))), [[]] as string[][]).map((y: string[]) => y.join(', ')).filter(Boolean)
        if (said.some((y: string) => y === shown || (been('multi') && each(y) === each(shown)) || READ.some((q) => String(readBack(y, q)) === shown))) continue
      }
      // (…and links made of that text again may be to another record of the same name, which is called something else by now: docs/dash-release.md)
      if (x.start && Array.isArray(x.v) && x.v.length === 1 && typeof is === 'string' && [...this.all.values()].some(({ o }) => { const l = o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) ? o.v[o.rids.indexOf(x.rid)] : null; return Array.isArray(l) && l.length === 1 && typeof l[0] === 'number' && names(l[0]).includes(shown) && names(l[0]).some((y) => names(x.v[0]).includes(y)) })) continue
      // (…nor is a record in a link that was text for a while, if it was deleted or had no name then: docs/dash-release.md)
      if (x.start && Array.isArray(x.v) && (is === null || Array.isArray(is)) && x.v.length > 0 && been('link') && [...this.all.values()].some(({ o }) => o.op === 'set' && o.k === 'kind' && o.v !== 'link' && o.n === `c\u001f${x.sheet}\u001f${x.col}`)
        && x.v.every((q: any) => typeof q === 'number' && ((is as any[] | null)?.includes(q) || this.dead(w, x, q) || this.called(w, x.sheet, q, true).has('') || (is as any[] | null)?.some((y) => names(y).some((z) => names(q).includes(z)))))) continue
      // (…also where a version had been put over it and taken off, which gives the value another stamp: `1,234` made 1234 by whoever chose the type)
      if (typeof is === 'number' && /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) && Number(typed.replace(/,/g, '')) === is && [...this.all.values()].some(({ o }) => o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) && o.v[o.rids.indexOf(x.rid)] === is && newer([o.l, o.a], x.r))) continue
      // (a change of type or kind that somebody made of this very value: its edit says of which stamp each value was made (`on`), and that is what is shown)
      if (this.madeOf(w, x, is, typed, shown)) continue
      const plain = col.kind !== 'link' || [...this.all.values()].some(({ o }) => o.op === 'set' && o.k === 'kind' && o.v !== 'link' && o.n === `c\u001f${x.sheet}\u001f${x.col}` && newer([o.l, o.a], x.r)) // (or it was none in between)
      // (a link whose records are all deleted has no name to show in a column that is none of links any more)
      if (is === null && plain && Array.isArray(x.v) && x.v.length > 0 && x.v.every((q: any) => typeof q === 'number' && this.dead(w, x, q))) continue
      // (nor has one whose dataset has another column first by now, which gives the names and is empty there: docs/dash-release.md)
      if (is === null && col.kind !== 'link' && Array.isArray(x.v) && x.v.length > 0 && [...this.all.values()].some(({ o }) => o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) && o.v[o.rids.indexOf(x.rid)] === null) && [...this.all.values()].some(({ o }) => (o.op === 'ord' || o.op === 'ins' || o.op === 'del') && o.n[0] === 'c' && o.n.split('\u001f')[1] !== x.sheet)) continue
      // (and a text that became a link to a record of that name, which was deleted then)
      if (is === null && plain && typed !== '' && [...this.all.values()].some(({ o }) => { const l = o.op === 'cell' && o.on && o.sh === x.sheet && o.col === x.col && o.rids.includes(x.rid) ? o.v[o.rids.indexOf(x.rid)] : null; return Array.isArray(l) && l.length > 0 && l.every((q: any) => typeof q === 'number' && (this.dead(w, x, q) || this.called(w, x.sheet, q, true).has('')) && [typed, ...typed.split(',')].some((y) => [...this.called(w, x.sheet, q)].some((z) => z.trim().toLowerCase() === y.trim().toLowerCase()))) })) continue
      // (nor has a record that nobody ever gave a name)
      if (is === null && plain && Array.isArray(x.v) && x.v.length > 0 && x.v.every((q: any) => typeof q === 'number' && (this.called(w, x.sheet, q, true).has('') || ![...this.called(w, x.sheet, q, true)].some(Boolean) || Object.values(this.all.get(`${x.r[1]}:${x.s}`)?.o.names ?? {}).some((y: any) => y?.of?.[q] === '')))) continue
      if (x.by === null) { this.causes.push(this.why(x)); out.push(`[${this.why(x)}] ${k}: ${JSON.stringify(x.v)} was there from the start, and ${JSON.stringify(is)} is shown`); continue }
      const said = told.get(x.by) ?? told.set(x.by, [...x.by.toldOf ?? []]).get(x.by)!, at = said.findIndex((s: string) => s === typed.slice(0, 80) || READ.some((q) => String(readBack(s, q)) === typed || String(readBack(typed, q)) === s))
      if (at >= 0) { said.splice(at, 1); continue }
      const why = this.why(x, is); this.causes.push(why)
      out.push(`[${why}] ${k}: ${JSON.stringify(x.v)} ${x.start ? 'was there from the start' : `was typed last (${x.r.join('.')})`}, and ${JSON.stringify(is)} is shown; nobody was told`)
    }
    return out
  }
}
