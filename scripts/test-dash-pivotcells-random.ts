#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// PIVOTS FROM CELLS AGAINST A PLAIN CALCULATION. Small lists of everything that a cell can hold, and random pivots of them; after each
// step (typing, pasting, rows and columns put in and out, sorting, the list moved, made a table and back, undo and redo, saved and opened
// anew) every number of the pivot is worked out once more here, with nothing of the pivot's own code: which cells, which groups, which sums.
//
//   node scripts/test-dash-pivotcells-random.ts      RUNS=5000 SEED=1000 for more; ONLY=<seed> for one, step by step
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { cellSource, pivotCells, pivotsMoved } = await import('../dash/src/pivotcells.ts')
const { runPivot, readPivotSpec } = await import('../dash/src/pivot.ts')
const { calculated } = await import('../dash/src/calc.ts')
const { seenColumns: columnsSeen } = await import('../dash/src/seencolumns.ts')
const { canvasKey } = await import('../dash/src/canvascell.ts')
const { commitConvertToRange, commitFormatAsTable } = await import('../dash/src/tableizeui.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { Store, readCell } = await import('../dash/src/store.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const RUNS = Number(process.env.RUNS ?? 400), ONLY = process.env.ONLY ? Number(process.env.ONLY) : 0, SEED = ONLY || Number(process.env.SEED ?? 1), copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const rng = (seed: number) => { let a = seed >>> 0; return (n: number): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n } }

// --- the plain calculation ---------------------------------------------------
/** where the list is by our own count: its corner, its last row and column, and the column of each field */
interface Where { top: number; bottom: number; left: number; right: number; field: Record<string, number | null> }
const text = (v: Any): string => (v && typeof v === 'object' ? String(v.code ?? v) : String(v)), none = (v: Any): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
/** a number as a dataset reads it: also in a text, and yes and no as 1 and 0 */
const loose = (v: Any): number | null => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : typeof v === 'string' && /^\s*[+-]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?\s*$/.test(v) && /\d/.test(v) ? Number(v.replace(/,/g, '')) : null)
/** a time and a day are what SUM has for them in a cell: a part of a day, and the days since the end of 1899 */
const clock = (v: Any): number | null => { const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v), t = /^(\d\d):(\d\d)$/.exec(v); return d ? Date.UTC(+d[1], +d[2] - 1, +d[3]) / 864e5 + 25569 : t ? +t[1] / 24 + +t[2] / 1440 : null }
const amount = (v: Any, table: boolean): number | null => (table ? loose(v) : typeof v === 'number' ? v : clock(v))
const group = (v: Any, table: boolean): string => (none(v) ? 'nothing' : table && loose(v) !== null ? `#${loose(v)}` : typeof v === 'number' ? `#${Number(v.toPrecision(15))}` : typeof v === 'boolean' ? `!${v}` : `"${text(v).trim().toLowerCase()}`)
/** …in the list of a filter yes and no are neither 1 nor 0, in a dataset too */
const pick = (v: Any, table: boolean): string => (typeof v === 'boolean' ? `!${v}` : group(v, table))
function answer(l: Any[], fn: string, table: boolean): number | null {
  const there = l.filter((v) => !none(v)), n = there.map((v) => amount(v, table)).filter((v) => v !== null) as number[]
  if (fn === 'count') return there.length
  if (fn === 'countDistinct') return new Set(there.map((v) => group(v, table))).size
  if (!n.length) return null
  const s = [...n].sort((a, b) => a - b), sum = n.reduce((a, b) => a + b, 0)
  return fn === 'sum' ? sum : fn === 'avg' ? sum / n.length : fn === 'min' ? s[0] : fn === 'max' ? s[s.length - 1] : (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2
}
const through = (r: Any, spec: Any, table: boolean): boolean => (spec.filters ?? []).every((f: Any) => !f.pred || f.pred.values.some((v: Any) => pick(v, table) === pick(r[f.col], table)))
/** what is wrong with the pivot that is shown for these records, or null */
function wrong(shown: Any, records: Array<Record<string, Any>>, spec: Any, has: (id: string) => boolean, table: boolean): string | null {
  const rows = spec.rows.filter(has), cols = spec.cols.filter(has), values = spec.values.filter((v: Any) => has(v.col))
  const l = records.filter((r) => (spec.filters ?? []).every((f: Any) => !has(f.col) || !f.pred || f.pred.values.some((v: Any) => pick(v, table) === pick(r[f.col], table)))).filter((r) => spec.blanks !== false || [...rows, ...cols].every((c) => !none(r[c])))
  const path = (r: Any, by: string[]): string => by.map((c) => group(r[c], table)).join('|')
  const leaves = (by: string[], got: Any[]): string | null => { const want = new Set(l.map((r) => path(r, by))), have = got.filter((x) => x.kind === 'leaf').map((x) => x.path.map((v: Any) => group(v, table)).join('|')); return new Set(have).size === have.length && have.length === want.size && have.every((h) => want.has(h)) ? null : `groups ${[...want].join(' ')} and shown ${have.join(' ')}` }
  if (!values.length) return shown.values.length ? 'a value of nothing' : null
  const first = shown.columns.filter((c: Any) => c.vi === 0), bad = (rows.length && l.length ? leaves(rows, shown.rows) : null) ?? (cols.length && l.length ? leaves(cols, first) : null)
  if (bad) return bad
  if (shown.scanned !== l.length) return `${l.length} records and ${shown.scanned} counted`
  for (const r of shown.rows) for (const [i, c] of shown.columns.entries()) {
    const at = l.filter((x) => r.path.every((v: Any, k: number) => group(v, table) === group(x[rows[k]], table)) && c.path.every((v: Any, k: number) => group(v, table) === group(x[cols[k]], table)))
    const v = values[c.vi], want = at.length ? answer(at.map((x) => x[v.col]), v.fn, table) : null, got = r.cells[i].v
    if (r.cells[i].rows !== at.length || (want === null) !== (got === null) || (want !== null && Math.abs(want - got) > 1e-9 * Math.max(1, Math.abs(want)))) return `${v.fn} of ${v.col} at ${r.kind} ${r.path.map(text)} / ${c.path.map(text)}: ${got} of ${r.cells[i].rows}, and it is ${want} of ${at.length}`
  }
  return null
}

// --- the random lists ---------------------------------------------------------
const WORDS = ['North', 'south', ' NORTH ', 'x', '007', '7', '1.10', '1,000', 'tbd', '#N/A'], cellOf = (n: (k: number) => number, col: number, row: number): Any => {
  const k = n(20)
  if (k < 2) return null
  if (k < 3) return { v: '' }
  if (k < 4) return { f: n(2) ? '=1/0' : '=NA()' }
  if (k < 5) return { v: !n(2) }
  if (col < 3) return k < 13 ? { v: WORDS[n(WORDS.length)] } : k < 16 ? { v: [7, 1.1, 0.3, 0][n(4)] } : k < 17 ? { f: '=0.1+0.2' } : { v: `2026-0${1 + n(3)}-1${n(3)}` }
  return k < 7 ? { v: WORDS[n(WORDS.length)] } : k < 9 ? { f: `=${canvasKey(row, n(2) ? 3 : 4)}*2` } : k < 10 ? { v: '2026-03-04' } : k < 12 ? { v: ['07:30', '20:15'][n(2)], format: 'hh:mm' } : { v: n(4) ? n(50) - 10 : n(1000) / 8 }
}
const FNS = ['sum', 'count', 'avg', 'min', 'max', 'median', 'countDistinct']
let steps = 0, tables = 0
function room(seed: number): string | null {
  const n = rng(seed), W = 5, H = 3 + n(10), cells: Any = {}, top = n(3), left = n(3)
  for (let c = 0; c < W; c++) { cells[canvasKey(top, left + c)] = { v: `H${c}` }; for (let r = 1; r <= H; r++) { const x = cellOf(n, c, top + r); if (x) cells[canvasKey(top + r, left + c)] = x } }
  // (a column that is one formula all the way down)
  if (!n(4)) for (let r = 1; r <= H; r++) cells[canvasKey(top + r, left + 2)] = { f: `=${canvasKey(top + r, left + 3)}*0.1` }
  const pickF = (): string => `f${n(3)}`, rows = [pickF()], cols = n(2) ? [pickF()] : [], more = pickF(); if (!n(3) && !rows.includes(more)) rows.push(more)
  const spec: Any = { from: 's', rows, cols: cols.filter((c) => !rows.includes(c)), values: [{ col: `f${3 + n(2)}`, fn: FNS[n(7)] }, ...(n(2) ? [{ col: `f${n(5)}`, fn: FNS[n(7)] }] : [])], ...(n(4) ? {} : { blanks: false }), ...(n(4) ? {} : { subtotals: false }) }
  if (spec.values[1]?.col === spec.values[0].col && spec.values[1].fn === spec.values[0].fn) spec.values.pop()
  const letters = (c: number): string => canvasKey(0, c).replace(/\d+/, '')
  spec.cells = { ref: n(4) ? `${canvasKey(top, left)}:${canvasKey(top + H, left + W - 1)}` : top ? `${canvasKey(top, left)}:${canvasKey(top + H + 3, left + W - 1)}` : `${letters(left)}:${letters(left + W - 1)}`, cols: Object.fromEntries(Array.from({ length: W }, (_, i) => [`f${i}`, `${letters(left + i)}:${letters(left + i)}`])) }
  const whole = /^[A-Z]+:/.test(spec.cells.ref)
  let store = new Store({ format: 'bento/dash', version: 1, docId: 'd', title: 't', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z', names: {}, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }, { id: 'p', name: 'P', kind: 'pivot', pivot: spec }] } as Any) as Any
  let at: Where = { top, bottom: whole ? 1_048_575 : n(1) || spec.cells.ref.endsWith(canvasKey(top + H, left + W - 1)) ? top + H : top + H + 3, left, right: left + W - 1, field: Object.fromEntries(Array.from({ length: W }, (_, i) => [`f${i}`, left + i])) }
  const back: Where[] = [], forth: Where[] = [], sheet = (id = 's'): Any => store.doc.sheets.find((s: Any) => s.id === id), pivot = (): Any => readPivotSpec(sheet('p')), done: string[] = []
  const now = (id: string): Any => (calculated(copy({ ...store.doc, sheets: store.doc.sheets })).get(id) as Any)?.values
  const valueOf = (seen: Any, r: number, c: number): Any => { const x = sheet().cells[canvasKey(r, c)]; return x?.f !== undefined ? seen?.get(`${c},${r}`) ?? null : x?.v ?? null }
  const records = (): Array<Record<string, Any>> => {
    const seen = now('s'), last = Math.max(-1, ...Object.keys(sheet().cells).map((k) => Number(/\d+$/.exec(k)![0]) - 1)), out: Array<Record<string, Any>> = []
    for (let r = at.top + 1; r <= Math.min(at.bottom, last); r++) { const line: Any[] = []; for (let c = at.left; c <= at.right; c++) line.push(valueOf(seen, r, c)); if (line.some((v) => !none(v))) out.push(Object.fromEntries(Object.entries(at.field).flatMap(([id, c]) => (c === null ? [] : [[id, valueOf(seen, r, c)]])))) }
    return out
  }
  const gone = (): boolean => at.bottom < at.top || at.right < at.left
  const look = (): string | null => {
    steps++
    const p = pivot(), c = pivotCells(p)
    if (!c) return 'made from no cells'
    const src = cellSource(sheet(p.from), c, calculated(store.doc).get(p.from)?.values)
    if (gone() || !src) return gone() && !src ? null : `the range is ${c.ref}, and by our count ${JSON.stringify(at)}`
    return wrong(runPivot(src.sheet, p, { asCells: true }), records(), p, (id) => at.field[id] !== null, false)
  }
  const did = (what: string, next: Where = at): void => { done.push(what); back.push(at); forth.length = 0; at = next }
  /** lines put in or out, as Excel does it: a place, a range that keeps what is left of it */
  const moved = (axis: string, i: number, count: number): Where => {
    const end = axis === 'row' ? 1_048_575 : 16_383, all = axis === 'row' && at.top === 0 && at.bottom === end
    const one = (x: number): number | null => (count > 0 ? (x >= i ? x + count : x) : x >= i - count ? x + count : x >= i ? null : x)
    const run = (a: number, b: number): [number, number] => { if (all) return [a, b]; if (count > 0) return [a >= i ? a + count : a, Math.min(end, b >= i ? b + count : b)]; return [one(a) ?? i, one(b) ?? i - 1] }
    if (axis === 'row') { const [a, b] = run(at.top, at.bottom); return { ...at, top: a, bottom: b } }
    const [a, b] = run(at.left, at.right); return { ...at, left: a, right: b, field: Object.fromEntries(Object.entries(at.field).map(([k, c]) => [k, c === null ? null : one(c)])) }
  }
  let bad = look()
  for (let i = 0; i < 9 && !bad; i++) {
    const h = Math.min(at.bottom, at.top + H + 4), body = (): [number, number] => [at.top + 1 + n(Math.max(1, h - at.top)), at.left + n(Math.max(1, at.right - at.left + 1))]
    const acts: Array<() => void> = [
      () => { const [r, c] = body(); store.commit({ op: 'setCanvasCells', sheet: 's', cells: { [canvasKey(r, c)]: cellOf(n, n(5), r) ?? { v: 'new', bold: true } } }); did(`${canvasKey(r, c)}`) },
      () => { const [r, c] = body(), block: Any = {}; for (let y = 0; y < 3; y++) for (let x = 0; x < 2; x++) block[canvasKey(r + y, c + x)] = cellOf(n, n(5), r + y); block[canvasKey(r, c)] = { v: n(9) + 60 }; store.commit({ op: 'setCanvasCells', sheet: 's', cells: block }); did(`paste at ${canvasKey(r, c)}`) },
      () => { const axis = n(4) ? 'row' : 'col', a = n(axis === 'row' ? H + 3 : 9), k = n(2) ? 1 + n(2) : -1 - n(2), next = moved(axis, a, k); store.commit({ op: 'shiftCanvas', sheet: 's', axis, at: a, count: k }); did(`${axis} ${a} ${k}`, next) },
      () => { const l = Array.from({ length: Math.max(0, h - at.top) }, (_, k) => at.top + 1 + k); if (l.length < 2 || gone() || Object.keys(sheet().cells).some((k) => sheet().cells[k]?.f?.includes('*'))) return; const from = [...l]; for (let k = from.length - 1; k > 0; k--) { const j = n(k + 1); [from[k], from[j]] = [from[j], from[k]] } if (from.every((x, k) => x === l[k])) return; store.commit({ op: 'sortCells', sheet: 's', c0: at.left, c1: at.right, rows: l, from }); did(`sorted ${from}`) },
      () => { const p = pivot(), own = Object.keys(p.cells.cols), id = own[n(own.length)], all = records().map((r) => r[id]), keep = [...new Map(all.map((v) => [group(v, false), none(v) ? null : v && typeof v === 'object' ? text(v) : v])).values()].filter(() => n(3)); if (at.field[id] === null) return; store.commit({ op: 'setSheetProps', sheet: 'p', props: { pivot: { ...p, filters: n(4) ? [{ col: id, pred: { op: 'isOneOf', values: keep } }] : [] } } }); did(`filter ${id} ${JSON.stringify(keep)}`) },
      () => {
        if (gone() || at.bottom > 5000) return
        const dr = n(2) ? at.bottom - at.top + 2 + n(3) : 0, dc = dr ? n(3) : at.right - at.left + 1 + n(3), seen = now('s'), out: Any = {}; for (let r = at.top; r <= at.bottom; r++) for (let c = at.left; c <= at.right; c++) { const x = sheet().cells[canvasKey(r, c)]; if (x) { const v = valueOf(seen, r, c); out[canvasKey(r, c)] = null; out[canvasKey(r + dr, c + dc)] = v && typeof v === 'object' ? { f: text(v) === '#N/A' ? '=NA()' : '=1/0' } : { v } } }
        for (let r = at.top; r <= at.bottom; r++) for (let c = at.left; c <= at.right; c++) out[canvasKey(r + dr, c + dc)] ??= null
        store.commit([...pivotsMoved({ sheets: store.doc.sheets.map((s: Any) => (s.id === 's' ? { ...s, cells: {} } : s)) }, 's', { top: at.top, left: at.left, bottom: at.bottom, right: at.right }, { sheet: 's', row: at.top + dr, col: at.left + dc }), { op: 'setCanvasCells', sheet: 's', cells: out }])
        did(`moved ${dr} ${dc}`, { top: at.top + dr, bottom: at.bottom + dr, left: at.left + dc, right: at.right + dc, field: Object.fromEntries(Object.entries(at.field).map(([k, c]) => [k, c === null ? null : c + dc])) })
      },
      () => {
        if (gone() || at.bottom > 5000 || Object.values(at.field).includes(null)) return
        const r = commitFormatAsTable(store, 's', { top: at.top, left: at.left, bottom: at.bottom, right: at.right }, true, true) as Any
        if (!r.ok) return
        tables++; done.push('a table'); back.push(at); forth.length = 0
        const t = sheet(r.id), p = pivot()
        // (its first row is empty, so the table begins below it, and is another list)
        if (t.placed.r !== at.top && p.from === 's') return
        if (p.from !== r.id) { bad = `the pivot stays at ${JSON.stringify(p.cells)}`; return }
        const seen = columnsSeen(store.doc, t) as Map<string, Any[]>, k = t.rids.reduce((a: number, [, c]: Any) => a + c, 0), l = Array.from({ length: k }, (_, i) => Object.fromEntries(t.columns.map((c: Any) => [c.id, seen.has(c.id) ? seen.get(c.id)![i] ?? null : readCell(t.data[c.id], i)])))
        steps++; bad = wrong(runPivot(t, p, { computed: seen }), l, p, () => true, true)
        if (bad) return
        const c = commitConvertToRange(store, r.id) as Any
        if (!c.ok) { bad = c.message; return }
        const now = pivot(), m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(now.cells?.ref ?? ''), col = (s: string): number => [...s].reduce((a, x) => a * 26 + x.charCodeAt(0) - 64, 0) - 1
        if (!m) { bad = `cells again, and the pivot is at ${JSON.stringify(now.cells)}`; return }
        done.push('cells again'); back.push(at)
        // (its fields have the names of the table's columns now)
        const kept = l.filter((x) => Object.values(x).some((v) => !none(v)) && through(x, p, true)).length
        at = { top: Number(m[2]) - 1, bottom: Number(m[4]) - 1, left: col(m[1]), right: col(m[3]), field: Object.fromEntries(t.columns.map((c: Any, i: number) => [c.id, t.placed.c + i])) }
        // (0.1+0.2 is 0.3 in cells and not in a table: one more there is right)
        const near = (x: Any): Any => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'number' ? Number(v.toPrecision(15)) : v])), then = records().filter((x) => through(x, now, false)).length, wide = l.filter((x) => Object.values(x).some((v) => !none(v)) && through(near(x), { filters: p.filters?.map((f: Any) => ({ ...f, pred: { ...f.pred, values: f.pred.values.map((v: Any) => near({ v }).v) } })) }, true)).length; if (then !== kept && then !== wide) bad = `its filter let ${kept} records through as a table, and ${then} as cells`
      },
      () => { if (back.length) { forth.push(at); at = back.pop()!; store.undo(); done.push('undo') } }, () => { if (back.length) { forth.push(at); at = back.pop()!; store.undo(); done.push('undo') } }, () => { if (forth.length) { back.push(at); at = forth.pop()!; store.redo(); done.push('redo') } },
      () => { const r = parseDoc(JSON.stringify(store.doc)) as Any; if (!r.ok || r.repairs?.length) { bad = `opened anew: ${r.repairs ?? r.message}`; return } store = new Store(r.doc); back.length = forth.length = 0; done.push('saved and opened') },
    ]
    acts[n(acts.length)]()
    // (in the middle of a table and back, one step at a time is no list of ours)
    if (sheet('p').pivot.from !== 's') { if (forth.length || back.length) { while (sheet('p').pivot.from !== 's' && back.length) { at = back.pop()!; store.undo() } forth.length = 0 } continue }
    bad ??= look()
    if (ONLY) console.log(`  ${done[done.length - 1]}  ${JSON.stringify(sheet('p').pivot.cells)}  ${bad ?? 'right'}`)
  }
  return bad && `seed ${seed}, ${done.join('; ')}: ${bad}`
}

const bad: string[] = []
let ran = 0
for (let seed = SEED; seed < SEED + (ONLY ? 1 : RUNS) && bad.length < 5; seed++) { ran++; try { const b = room(seed); if (b) bad.push(b) } catch (e) { bad.push(`seed ${seed}: ${String((e as Error).stack).slice(0, 500)}`) } }
for (const b of bad) console.log(`  FAIL  ${b.slice(0, 900)}`)
console.log(`${bad.length ? '' : `  ok    ${ran} lists, ${steps} pivots looked at, ${tables} of them made a table and cells again: every number is what a plain calculation says\n`}\n${bad.length ? 0 : 1}/1 checks passed`)
process.exit(bad.length ? 1 : 0)
