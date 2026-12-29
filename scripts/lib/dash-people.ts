// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Several people around one workbook: a store and an engine each, joined as the session joins them;
// random edits of every kind, made the way the app makes them; and what takes a failing run apart.
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: any) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
export type Any = any
// every result worked out in part is held against all of it (dash/src/calc.ts)
Object.assign(globalThis, { bentoCalcCheck: true })
const { calculated } = await import('../../dash/src/calc.ts') as Any
export const { Store, applyPatch } = await import('../../dash/src/store.ts') as Any
const crdt = await import('../../dash/src/sync/crdt.ts') as Any
export const { DashSync, committableList } = crdt
/** edits that threw while they were made: none may, whatever is in them */
export const failed: string[] = []
DashSync.onFailed = (e: unknown, op: Any) => { failed.push(`${op.op}: ${String((e as Error)?.stack ?? e).split('\n').slice(0, 3).join(' ')}`) }
export const { readState } = await import('../../dash/src/sync/origin.ts') as Any
export const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T)
export const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
export const dice = (n: number) => { let s = (n * 2654435761 + 1013904223) >>> 0; const R = (): number => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }; return { R, I: (k: number) => Math.floor(R() * k) } }
export class Person {
  store: Any; sync: Any; out: Any[] = []; refusedN = 0; kept = 0; keptLog: Any[] = []; taken: Any[] = []; name: string
  constructor(name: string, doc: Any, state?: Any) {
    this.name = name
    this.sync = state ? DashSync.fromJSON(name, state) : new DashSync(name)
    this.sync.adopt(doc)
    const store = this.store = new Store(doc), sync = this.sync
    store.beforePatch((list: Any[]) => { const l = committableList(store.doc, list); this.refusedN += list.length - l.length; if (l.length) this.out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true })
    store.afterPatch(() => { this.out.push(...copy(sync.untie(store.doc))); sync.settle(store.doc) })
    store.lineKeeper = { mark: (run: unknown) => sync.lineMark(run), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
    store.on('doc', () => { calculated(store.doc) }) // (as the grid does)
    calculated(store.doc)
    sync.onRefused = () => this.refusedN++
    sync.onKept = (k: Any) => { this.kept++; this.keptLog.push(k) }
  }
  hear(ops: Any[]): void {
    const res = this.sync.apply(this.store.doc, copy(ops)), back = this.sync.returned(this.store.doc) // (as session.ts `applyRemote`)
    if (back.length || res.changed) this.store.changedRemotely(undefined, !back.length && !res.more && !res.structure)
    this.out.push(...copy(back))
  }
  merge(o: Person): void { this.told(this.sync.mergeSnapshot(this.store.doc, copy(o.store.doc), copy(o.sync.toJSON()))); this.back() }
  /** …and what they give back is said once more, as the session does after its `giveBack` */
  back(): void { const l = this.sync.returned(this.store.doc); if (l.length) this.store.changedRemotely(); this.out.push(...copy(l)) }
  /** as the session does, and only where something changed */
  told(res: Any): void { if (res?.changed) this.store.changedRemotely() }
  c(p: Any): void { kept(this.store, p) }
  sh(id = 's'): Any { return this.store.doc.sheets?.find?.((s: Any) => s?.id === id) }
  mail(): Any[] { return this.out.splice(0) }
  reopen(name: string): Person { return new Person(name, copy(this.store.doc), copy({ ...this.sync.toJSON(), ...this.sync.mineOut() })) }
}
/** Who shows a sheet again that they have not got, or not all of, asks, and everybody who has it sends it (session.ts `ask`). */
export const asked = (ps: Any[]): void => { for (let i = 0; i < 3; i++) for (const p of ps) { const l: string[] = p.sync.lacking; if (l.length) for (const q of ps) if (q !== p && q.store.doc.sheets.some((s: Any) => l.includes(s.id))) p.told(p.sync.mergeSnapshot(p.store.doc, copy(q.store.doc), copy(q.sync.toJSON()))) } ; wanted(ps) }
/** …and who has lines back in which something was written that they have not got asks for that (session.ts `want`). */
const wanted = (ps: Any[]): boolean => { let any = false; for (const p of ps) for (const q of ps) if (q !== p && p.sync.wants.length) { const all: Any[] = copy(p.sync.wants); for (let i = 0; i < all.length; i += 5000) { const l = q.sync.give(all.slice(i, i + 5000)); if (!l.length) continue; any = true; p.told(p.sync.receive(p.store.doc, copy(l))); p.back() } } // (in parts, as the session does)
  return any }
const { recalcWorkbook, workbookSources } = await import('../../dash/src/cellformula.ts') as Any
const { recalc } = await import('../../dash/src/formula.ts') as Any
const { columnInTable, tableWord } = await import('../../dash/src/colnames.ts') as Any
/** every number of a workbook, calculated from nothing */
export const numbers = (doc: Any): Map<string, string> => {
  const out = new Map<string, string>()
  for (const t of doc.sheets) if (t.kind === 'table') for (const [c, l] of recalc(t).values) l.forEach((v: Any, i: number) => out.set(`${t.id} ${c} ${i}`, v?.code ?? JSON.stringify(v) ?? ''))
  for (const [id, r] of recalcWorkbook(workbookSources(doc))) for (const [k, v] of r.values) out.set(`${id} ${k}`, v?.code ?? JSON.stringify(v) ?? '')
  return out
}
/** An edit; and when it is a new name for a tab, a dataset or a column, every number is afterwards what it was. (What
 *  was an error may have found what it names.) */
export const kept = (store: Any, p: Any): void => {
  const l = Array.isArray(p) ? p : [p], naming = l.some((x: Any) => (x.op === 'setSheetProps' && typeof x.props.name === 'string') || (x.op === 'setColumn' && Object.keys(x.patch).join() === 'name'))
  const was = naming ? numbers(store.doc) : null
  store.commit(p)
  if (!was) return
  const now = numbers(store.doc)
  for (const [k, v] of was) if (v[0] !== '#' && now.get(k) !== v) { failed.push(`a new name changed a number: ${k} was ${v}, is ${now.get(k)} (${JSON.stringify(l[0]).slice(0, 120)})`); return }
}
const vals = (d: Any): Any => d.enc === 'dict' ? d.idx.map((i: Any) => (i === null ? null : d.dict[i])) : d.v
export const show1 = (s: Any, lines = false): Any => { if (s.kind === 'table') { const { nextRid: _n, ...r } = s; return { ...r, data: Object.fromEntries(Object.entries(s.data).map(([k, d]: Any) => [k, vals(d)])) } } if (lines) return s; const { lines: _l, ...r } = s; return r }
export const shown = (p: Person, lines = false): string => { const { modified: _m, ...d } = p.store.doc; for (const k of ['names', 'measures']) if (d[k] && !Object.keys(d[k]).length) delete d[k]; return canon({ ...d, sheets: (process.env.NOORDER ? [...d.sheets].sort((x: Any, y: Any) => (x.id < y.id ? -1 : 1)) : d.sheets).map((s: Any) => show1(s, lines)) }) }
export const diff = (x: string, y: string): string => { let i = 0; while (x[i] === y[i] && i < x.length) i++; return `\n   ${x.slice(Math.max(0, i - 100), i + 160)}\n   ${y.slice(Math.max(0, i - 100), i + 160)}` }
export const run = (name: string, f: (seed: number) => string | null, runs: number, from = 1): void => {
  const bad: string[] = []; const firsts: string[] = []; const kinds = new Map<string, number>()
  for (let i = from; i < from + runs; i++) { let r: string | null; try { r = f(i) } catch (e) { r = 'THREW ' + String((e as Error).stack).slice(0, 500) } if (r) { bad.push(String(i)); const k = r.slice(0, 60); kinds.set(k, (kinds.get(k) ?? 0) + 1); if (firsts.length < Number(process.env.SHOW ?? 2)) firsts.push(`seed ${i}: ${r}`) } }
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${name}: ${runs - bad.length}/${runs}${bad.length ? `\n${firsts.join('\n')}\n seeds ${bad.slice(0, 25).join(' ')}\n ${[...kinds].slice(0, 8).map(([k, n]) => `${n}x ${k}`).join('\n ')}` : ''}`)
}

// --- random edits of every kind, as the app makes them
const { colToLetters } = await import('../../dash/src/a1.ts') as Any
const { convertToRange } = await import('../../dash/src/tableize.ts') as Any
const { insertRowsAt, deleteRowsAt, insertColumn, deleteColumn, moveColumn } = await import('../../dash/src/rowcol.ts') as Any
const { duplicateSheetPatches, renameSheetPatches, moveSheetPatches } = await import('../../dash/src/tabs.ts') as Any
const { planShift } = await import('../../dash/src/gridshift.ts') as Any
const { kindPatches } = await import('../../dash/src/kinds.ts') as Any
export const A = (r: number, c: number): string => `${colToLetters(c)}${r + 1}`
export const ROWS = 7, COLS = 5
export const book = (o: Any = {}): Any => {
  const cells: Any = {}
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if ((r + c) % 3) cells[A(r, c)] = { v: r * 10 + c, ...((r * c) % 4 === 1 ? { bold: true } : {}) }
  cells.G1 = { f: '=SUM(B2:B5)' }; cells.G2 = { f: '=O!A1+T!B2' }; cells.G3 = { f: '=SUM(O!A1:B4)' }
  return { format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z',
    ...(o.names ? { names: { tot: { ref: 'S!B2:B5' }, one: { ref: 'O!A1' } } } : {}),
    sheets: [
      { id: 's', name: 'S', kind: 'canvas', cells, rows: { 3: 33, 6: 66 }, cols: { B: 120 }, ...(o.props ? { merges: [{ r0: 1, c0: 1, r1: 2, c1: 2 }], frozen: { rows: 2, cols: 1 }, rowOutline: { hidden: [[4, 5]] } } : {}) },
      { id: 'o', name: 'O', kind: 'canvas', cells: { A1: { v: 'other' }, A2: { f: '=S!B3' }, B3: { f: '=SUM(S!A2:C4)' }, B4: { v: 4 } } },
      { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'number' }], rids: [[1, 5]], nextRid: 6, steps: [], data: { k: { enc: 'dict', dict: ['a', 'b', 'c'], idx: [0, 1, 2, null, 1] }, m: { enc: 'raw', v: [1, 2, null, 4, 5] } }, ...(o.over ? { cells: { 'k:2': { v: 'hand', was: 'b' }, 'm:4': { bold: true } } } : {}) },
    ] }
}
let uid = 0
/** each run by itself: a seed gives the same run wherever it begins */
export const afresh = (): void => { uid = 0 }
/** which: weights by name; returns a patch list (or null when it does not apply) */
export function anyStep(doc: Any, d: { R: () => number; I: (n: number) => number }, tag: string, kinds: string[], versions: Any[]): Any[] | null {
  if (!doc.sheets.length) return null
  const { R, I } = d, kind = kinds[I(kinds.length)], n = `${tag}${uid++}`
  const grids = doc.sheets.filter((s: Any) => s.kind === 'canvas'), g = grids[I(grids.length)], tables = doc.sheets.filter((s: Any) => s.kind === 'table'), t = tables[I(tables.length)]
  const cell = (): string => A(I(ROWS + 1), I(COLS + 1))
  // every way to write a reference: on this sheet or another, `$`, whole columns and rows, a tab named at both ends, a name, and several in one
  const D = (): string => (R() < 0.25 ? '$' : ''), at = (r: number, c: number): string => `${D()}${colToLetters(c)}${D()}${r + 1}`
  const one = (): string => {
    const s = doc.sheets[I(doc.sheets.length)], nm = R() < 0.05 ? `N_${I(9)}_` : R() < 0.1 ? s.name.toLowerCase() : s.name, q = /^\w+$/.test(nm) && R() < 0.95 ? nm : `'${nm}'`, on = R() < 0.4 ? '' : `${q}!`, x = R()
    if (x < 0.5) return `SUM(${on}${at(I(4), I(3))}:${on && R() < 0.15 ? on : ''}${at(4 + I(4), 2 + I(3))})`
    if (x < 0.58) return `SUM(${on}${colToLetters(I(3))}:${colToLetters(2 + I(3))})`
    if (x < 0.66) return `SUM(${on}${1 + I(4)}:${4 + I(4)})`
    if (x < 0.72) return ['tot', 'one', 'nu'][I(3)]
    if (x < 0.8 && t?.columns.length) { const c = t.columns[I(t.columns.length)], e = t.columns[I(t.columns.length)], word = (k: Any, where: string): string => columnInTable(k.id, { at: () => k.id, name: () => k.name }, where), w = tableWord(R() < 0.1 ? t.name.toLowerCase() : t.name); return R() < 0.7 ? `SUM(${w}[${word(c, '')}])` : `SUM(${w}[[${word(c, '[')}]:[${word(e, '[')}]])` }
    return `${on}${at(I(ROWS + 1), I(COLS + 1))}`
  }
  const f = (): string => `=${one()}${R() < 0.3 ? `+${one()}` : ''}${R() < 0.1 ? '&" O!A1"' : ''}`
  switch (kind) {
    case 'type': { if (!g) return null; const cells: Any = {}; for (let i = 0; i <= I(3); i++) { const k = cell(), had = g.cells[k]; const x = R(); cells[k] = x < 0.25 ? null : x < 0.45 ? { ...had, bold: true } : { ...had, v: n }; if (cells[k]?.f && cells[k].v === n) delete cells[k].f } return [{ op: 'setCanvasCells', sheet: g.id, cells }] }
    case 'formula': { if (!g) return null; return [{ op: 'setCanvasCells', sheet: g.id, cells: { [cell()]: { f: f() } } }] }
    case 'shift': case 'shifts': { if (!g) return null; const out: Any[] = [], m = kind === 'shift' ? 1 : 2 + I(3); for (let i = 0; i < m; i++) { out.push({ op: 'shiftCanvas', sheet: g.id, axis: R() < 0.6 ? 'row' : 'col', at: I(6), count: R() < 0.55 ? -(1 + I(2)) : 1 + I(2) }); if (kind === 'shifts' && R() < 0.4) out.push({ op: 'setCanvasCells', sheet: g.id, cells: { [cell()]: R() < 0.3 ? null : { v: n } } }) } return out }
    case 'plan': { if (!g) return null; const r = planShift(doc, g.id, R() < 0.6 ? 'row' : 'col', I(6), R() < 0.5 ? -(1 + I(2)) : 1 + I(2)); return r.ok ? r.patches : null }
    case 'size': { if (!g) return null; return [{ op: 'setCanvasSizes', sheet: g.id, ...(R() < 0.5 ? { rows: { [1 + I(8)]: R() < 0.3 ? null : 20 + I(50) } } : { cols: { [colToLetters(I(6))]: R() < 0.3 ? null : 50 + I(50) } }) }] }
    case 'hide': { if (!g) return null; const a = I(6), b = a + I(3); return [{ op: 'hideLines', sheet: g.id, axis: R() < 0.6 ? 'row' : 'col', ...(R() < 0.6 ? { hide: [[a, b]] } : { show: [[a, b]] }) }] }
    case 'props': { if (!g) return null; const x = R(), a = I(5), b = I(4); const [k, v]: [string, Any] = x < 0.4 ? ['merges', [{ r0: a, c0: b, r1: a + 1 + I(2), c1: b + 1 }]] : x < 0.6 ? ['frozen', { rows: 1 + a, cols: b }] : x < 0.8 ? ['protectedRanges', [{ id: 'x', ref: `${A(a, b)}:${A(a + 2, b + 1)}` }]] : ['rowOutline', { levels: [[a, a + 2, 1]] }]; return [R() < 0.25 && k in g ? { op: 'setSheetProps', sheet: g.id, props: {}, drop: [k] } : { op: 'setSheetProps', sheet: g.id, props: { [k]: v } }] }
    case 'names': { const names = copy(doc.names ?? {}); const k = ['tot', 'one', 'nu'][I(3)]; if (R() < 0.25 && k in names) delete names[k]; else names[k] = { ref: `${doc.sheets[I(doc.sheets.length)].name}!${A(I(4), I(3))}:${A(4 + I(3), 3)}` }; return [Object.keys(names).length ? { op: 'setDocProps', props: { names } } : { op: 'setDocProps', props: {}, drop: ['names'] }] }
    case 'rename': { const s = doc.sheets[I(doc.sheets.length)], nn = R() < 0.3 ? doc.sheets[I(doc.sheets.length)].name : `N_${I(9)}_`; const p = renameSheetPatches(doc, s, nn); return p.length ? p : null }
    case 'drop': { if (doc.sheets.length < 2) return null; return [{ op: 'setSheet', id: doc.sheets[I(doc.sheets.length)].id }] }
    case 'dup': { const s = doc.sheets[I(doc.sheets.length)]; if (doc.sheets.length > 6) return null; const id = `d${n}`, c = copy(s); return [{ op: 'setSheet', id, sheet: { ...c, id, name: `Dup_${uid}` }, at: I(doc.sheets.length + 1) }] }
    case 'move': { const o = doc.sheets.map((s: Any) => s.id), i = I(o.length), [x] = o.splice(i, 1); o.splice(I(o.length + 1), 0, x); return [{ op: 'reorderSheets', order: o }] }
    case 'old': { const v = versions.filter((x) => x.kind !== 'table'); if (!v.length) return null; const { lines: _l, ...s } = copy(v[I(v.length)]); const here = doc.sheets.find((x: Any) => x.id === s.id); return [{ op: 'setSheet', id: s.id, sheet: s, ...(here ? {} : { at: 0 }) }] }
    case 'convert': { if (!t) return null; const r = convertToRange(doc, t.id); return r.ok ? r.patches : null }
    case 'tcell': { if (!t || !t.columns.length) return null; const c = t.columns[I(t.columns.length)], rids = t.rids.flatMap(([a, k]: Any) => Array.from({ length: k }, (_, i) => a + i)); if (!rids.length || !t.data[c.id]) return null; const rs = [...new Set([rids[I(rids.length)], rids[I(rids.length)]])]; return [{ op: 'setCells', sheet: t.id, col: c.id, rids: rs, v: rs.map((_, i) => (R() < 0.2 ? null : c.type === 'number' ? uid * 10 + i : `${n}.${i}`)) }] }
    case 'trows': { if (!t) return null; const len = t.rids.reduce((a: number, [, k]: Any) => a + k, 0); return R() < 0.5 || !len ? insertRowsAt(t, I(len + 1), 1 + I(2)) : deleteRowsAt(t, I(len), 1 + I(2)) }
    case 'tcols': { if (!t) return null; if (R() < 0.45 || t.columns.length < 2) { const id = `c${n}`, len = t.rids.reduce((a: number, [, k]: Any) => a + k, 0); return [{ op: 'addColumn', sheet: t.id, column: { id, name: id, type: 'text' }, at: I(t.columns.length + 1), data: { enc: 'raw', v: Array.from({ length: len }, (_, i) => (R() < 0.5 ? null : `${n}:${i}`)) } }] } if (R() < 0.3) return moveColumn(t, t.columns[0].id, I(t.columns.length)); return deleteColumn(t, t.columns[I(t.columns.length)].id) }
    case 'tover': { if (!t || !t.columns.length) return null; const c = t.columns[I(t.columns.length)], rids = t.rids.flatMap(([a, k]: Any) => Array.from({ length: k }, (_, i) => a + i)); if (!rids.length) return null; const k = `${c.id}:${rids[I(rids.length)]}`; const had = t.cells?.[k]; return [{ op: 'setOverrides', sheet: t.id, keys: [k], v: [R() < 0.25 ? null : R() < 0.5 ? { ...had, bold: true } : { ...had, v: n }] }] }
    case 'ttype': { if (!t) return null; const c = t.columns[I(t.columns.length)]; if (!c) return null; return [{ op: 'setColumn', sheet: t.id, col: c.id, patch: R() < 0.5 ? { name: `N${uid}` } : { type: c.type === 'number' ? 'text' : 'number' } }] }
    case 'cname': { if (!t || !t.columns.length) return null; const c = t.columns[I(t.columns.length)]; return [{ op: 'setColumn', sheet: t.id, col: c.id, patch: { name: R() < 0.35 ? t.columns[I(t.columns.length)].name : ['Alpha', 'Beta', 'Unit price', "It's", 'Q3', 'a[b]', 'nu', 'k', 'M', 'value', 'TRUE', '#k'][I(12)] } }] }
    case 'trule': { if (!t || !t.columns.length) return null; const c = t.columns[I(t.columns.length)], w = (): string => { const x = t.columns[I(t.columns.length)]; return x.name.includes(']') ? `[${x.id}]` : `[${x.name}]` }; return [{ op: 'setSheetProps', sheet: t.id, props: { condfmt: { [c.id]: [{ kind: 'formula', expr: R() < 0.5 ? `value > ${w()}` : `LET(k,1,value > k+${w()})`, style: { bold: true } }] } } }] }
    case 'tform': { if (!t || !t.columns.length) return null; const w = (): string => { const c = t.columns[I(t.columns.length)]; return /^\w+$/.test(c.name) && R() < 0.7 ? c.name : c.name.includes(']') ? `[${c.id}]` : `[${c.name}]` }, c = t.columns[I(t.columns.length)], rids = t.rids.flatMap(([a, k]: Any) => Array.from({ length: k }, (_, i) => a + i))
      return R() < 0.5 && rids.length ? [{ op: 'setOverrides', sheet: t.id, keys: [`${c.id}:${rids[I(rids.length)]}`], v: [{ f: `=${R() < 0.5 ? one() : w()}+${w()}` }] }] : [{ op: 'setColumn', sheet: t.id, col: c.id, patch: { formula: R() < 0.2 ? undefined : `${w()}*2+${w()}` } }] }
    // what the column's own menu does: another kind, a formula put in or taken away, a total, a choice added
    case 'tkind': { const c = t?.columns[I(t.columns.length)]; if (!c) return null; try { return kindPatches(doc, t, c, [null, 'multi', 'rating', 'link', 'check', 'url'][I(6)], { to: tables.find((x: Any) => x.id !== t.id)?.id }) } catch { return null } }
    case 'tplain': { const c = t?.columns[I(t.columns.length)]; if (!c) return null; const o = t.columns[I(t.columns.length)]; return [{ op: 'setColumn', sheet: t.id, col: c.id, patch: { formula: c.formula !== undefined ? undefined : `[${o.name.includes(']') ? o.id : o.name}]+1` } }] }
    case 'ttotal': { const c = t?.columns[I(t.columns.length)]; return c ? [{ op: 'setSheetProps', sheet: t.id, props: { totals: { [c.id]: 'sum' } } }] : null }
    case 'tchoice': { const c = t?.columns.find((x: Any) => x.kind === 'multi'); return c ? [{ op: 'setColumn', sheet: t.id, col: c.id, patch: { options: [...(c.options ?? []), n] } }] : null }
    case 'comment': { const s = doc.sheets[I(doc.sheets.length)], l = s.comments ?? []; if (l.length && R() < 0.6) { const c = l[I(l.length)]; const x = R(); return [{ op: 'setComment', sheet: s.id, id: c.id, comment: x < 0.3 ? undefined : x < 0.6 ? { ...c, text: n } : { ...c, replies: [...(c.replies ?? []), { id: n, author: 'a', at: '2026-01-01T00:00:00Z', text: n }] } }] } return [{ op: 'setComment', sheet: s.id, id: n, comment: { id: n, author: 'a', at: '2026-01-01T00:00:00Z', text: n } }] }
  }
  return null
}

// --- a failing list of actions, made short: whole actions first, then patches, then cells
export function shrink(acts: Any[], fails: (a: Any[]) => boolean): Any[] {
  let cur = acts
  const tryIt = (n: Any[]): boolean => { let f = false; try { f = fails(JSON.parse(JSON.stringify(n))) } catch { f = false } if (f) cur = n; return f }
  for (let again = true; again;) {
    again = false
    for (let i = cur.length - 1; i >= 0; i--) if (tryIt(cur.filter((_, j) => j !== i))) again = true
    for (let i = 0; i < cur.length; i++) { const key = Array.isArray(cur[i]) ? null : cur[i]?.p ? 'p' : undefined; const l = key === null ? cur[i] : key ? cur[i].p : null; if (!Array.isArray(l) || l.some((q: Any) => q?.op === 'setSheetProps' && q.props?.name)) continue // (a rename is one thing)
      for (let k = l.length - 1; k >= 0; k--) { const now = key === null ? cur[i] : cur[i].p; if (now.length < 2 || k >= now.length) continue; const m = now.filter((_: Any, j: number) => j !== k); if (tryIt(cur.map((a, j) => (j === i ? (key === null ? m : { ...a, p: m }) : a)))) again = true }
      const l2 = key === null ? cur[i] : cur[i].p
      for (let k = 0; k < l2.length; k++) for (const f of ['cells']) { const o = (key === null ? cur[i] : cur[i].p)[k]?.[f]; if (!o || Array.isArray(o)) continue; for (const c of Object.keys(o)) { const now = (key === null ? cur[i] : cur[i].p); const oo = now[k][f]; if (Object.keys(oo).length < 2) break; const { [c]: _x, ...rest } = oo; const m = now.map((p: Any, j: number) => (j === k ? { ...p, [f]: rest } : p)); if (tryIt(cur.map((a, j) => (j === i ? (key === null ? m : { ...a, p: m }) : a)))) again = true } } }
  }
  return cur
}

const LOOK = new Set([...(await import('../../dash/src/model.ts') as Any).APPEARANCE_FIELDS, 'format', 'note'])
/** An undo or a redo by one person: what others wrote since that step is there after it, cell by cell and by identity, or the
 *  first one that is not. (`mark`: the step's, store.ts.) And a step that is refused changes nothing. */
export function undone(p: Person, mark: Any, go: () => void): string | null {
  const old = (r: Any): boolean => r[1] === p.name || !mark || r[0] < mark.l || (r[0] === mark.l && r[1] <= mark.actor)
  const theirs = (all = false): Map<string, string> => {
    const out = new Map<string, string>(), y = p.sync
    for (const s of p.store.doc.sheets) {
      const n = `s\u001f${s.id}`, b = y.births[n]
      if (s.kind === 'canvas') { const at = y.placing(p.store.doc, s.id); for (const [k, r] of Object.entries(y.regs[n] ?? {}) as Any) { if (!/^[gpwh]\u001f/.test(k) || (!all && old(r)) || (b && (b[0] > r[0] || (b[0] === r[0] && b[1] >= r[1])))) continue; const w = y.where(s.id, k); if (w === null || (!all && y.echo.get(`${n} ${k}`)?.[0] === r[0])) continue; const whole = y.shows(at, k, w), v = whole && typeof whole === 'object' ? Object.fromEntries(Object.entries(whole).filter(([x]) => LOOK.has(x) === (k[0] === 'p'))) as Any : whole; if (v === null || v === undefined) continue; out.set(`${s.id} ${k}`, canon(typeof v.f === 'string' ? { ...v, f: at.cx.allOf(s.cells[w], s.id, y.lost[n]?.[k]).f ?? s.cells[w].f } : v)) } } else if (s.kind === 'table') {
        const l = s.rids.flatMap(([a, c]: Any) => Array.from({ length: c }, (_, i) => a + i))
        l.forEach((rid: number, i: number) => { for (const [k, r] of Object.entries(y.regs[`r\u001f${s.id}\u001f${rid}`] ?? {}) as Any) { const c = k.slice(2), born = [b, y.births[`r\u001f${s.id}\u001f${rid}`], y.births[`c\u001f${s.id}\u001f${c}`]]; if (k[0] !== 'v' || (!all && old(r)) || !s.data[c] || born.some((x) => x && (x[0] > r[0] || (x[0] === r[0] && x[1] >= r[1])))) continue; out.set(`${s.id} ${rid} ${c}`, canon(vals(s.data[c])[i] ?? null)) } })
      }
    }
    return out
  }
  const was = theirs(), all = shown(p), said = p.refusedN
  go()
  if (p.refusedN > said && shown(p) !== all) return `a refused undo changed something${diff(shown(p), all)}`
  if (p.refusedN > said + 1) return 'a refused undo was said more than once'
  const now = theirs(true)
  for (const [k, v] of was) if (now.get(k) !== v) return `an undo changed what somebody else wrote: ${JSON.stringify(k)} was ${v}, is ${now.get(k)}`
  return null
}

/** two tabs of one name, or null */
export const twice = (doc: Any): string | null => { const l = doc.sheets.map((s: Any) => String(s.name).toLowerCase()), n = l.find((x: string, i: number) => l.indexOf(x) !== i); return n === undefined ? null : `two tabs are called ${n}` }
