#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A step of several edits is tried on a copy first (sync/crdt.ts `local`), and
// what the copy shares with the open workbook is changed there too early: all
// but the last measure and view were gone before the step read what an undo has
// to bring back. So: every edit the store knows, on every field at the top of a
// workbook, beside another one that makes the session try it. The trial leaves
// the open workbook as it is, and one undo brings everything back.
//
//   node scripts/test-dash-undo-lists.ts
import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { readFileSync } = await import('node:fs')
const { Store } = await import('../dash/src/store.ts')
const { starterDoc } = await import('../dash/src/starter.ts')
const { SyncSession } = await import('../dash/src/sync/session.ts')

let checks = 0, failures = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const permutations = <T>(l: T[]): T[][] => l.length < 2 ? [l] : l.flatMap((x, i) => permutations([...l.slice(0, i), ...l.slice(i + 1)]).map((p) => [x, ...p]))
for (const live of [false, true]) {
  const bad: string[] = []
  for (const order of permutations(['sheets', 'measures', 'props', 'views'])) {
    const doc = starterDoc() as Any
    const one = Object.values(doc.measures)[0] as Any, view = doc.views[0]
    for (const name of ['Second', 'Third']) doc.measures[name] = { ...one, name }
    doc.views.push({ ...view, id: 'view-2', name: 'Another' }, { ...view, id: 'view-3', name: 'A third' })
    const store = new Store(doc)
    if (live) new SyncSession(store)
    const lists = () => JSON.stringify([Object.entries(store.doc.measures ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)), (store.doc as Any).views, (store.doc as Any).story, store.doc.sheets.map((s) => s.id)])
    const before = lists(), [first, ...rest] = doc.sheets as Any[]
    const parts: Record<string, Any[]> = {
      sheets: [{ op: 'setSheet', id: first.id, sheet: { id: first.id, name: 'Sheet1', kind: 'canvas', cells: {} } }, ...rest.map((s) => ({ op: 'setSheet', id: s.id, sheet: undefined }))],
      measures: Object.keys(doc.measures).map((name) => ({ op: 'setMeasure', name, measure: undefined })),
      views: ['view-2', 'view-3'].map((id) => ({ op: 'setView', id, view: undefined })),
      props: [{ op: 'setDocProps', props: {}, drop: ['story'] }],
    }
    store.commit(order.flatMap((k) => parts[k]))
    if (Object.keys(store.doc.measures ?? {}).length || (store.doc as Any).views.length !== 1) bad.push(`${order}: not taken away`)
    store.undo()
    if (lists() !== before) bad.push(`${order.join(' ')}: ${Object.keys(store.doc.measures ?? {})}; ${(store.doc as Any).views?.map((v: Any) => v.id)}`)
  }
  ok(!bad.length, `${live ? 'with a live session' : 'by itself'}: every measure, view and sheet is back, whatever the order${bad.length ? ` (${bad.length} of 24: ${bad.slice(0, 2).join(' | ')})` : ''}`)
}

// ---- every edit there is, on every field there is ----------------------------
const cell = (v: unknown) => ({ v })
const thread = (id: string) => ({ id, anchor: { kind: 'sheet' }, author: 'Ann', at: '2026-01-01T00:00:00Z', text: id })
const sheet = (id: string) => ({ id, name: id, kind: 'canvas', cells: { A1: cell(1) } })
const full = (): Any => ({
  ...starterDoc(), docId: 'd', modified: '2026-01-01T00:00:00Z', rand: 1,
  meta: { author: 'Ann' }, chart: { sheet: 't', x: 'k', series: ['n'], kind: 'bar' },
  measures: { M1: { name: 'M1', expr: 'SUM(n)', grain: 't' }, M2: { name: 'M2', expr: 'MAX(n)', grain: 't' }, M3: { name: 'M3', expr: 'MIN(n)', grain: 't' } },
  names: { one: { name: 'one', sheet: 'c', ref: 'A1' }, two: { name: 'two', sheet: 'c', ref: 'A2' } },
  views: ['v1', 'v2', 'v3'].map((id) => ({ id, name: id, tiles: [] })),
  assets: { a1: 'data:,1', a2: 'data:,2' }, blobs: { b1: { key: 'k', mime: 'image/png', size: 1 } },
  later: { from: 'another version' },
  sheets: [
    { id: 't', name: 'T', kind: 'table', rids: [[1, 4]], nextRid: 9, steps: [],
      columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'n', name: 'N', type: 'number' }, { id: 'x', name: 'X', type: 'text' }],
      data: { k: { enc: 'dict', dict: ['a', 'b'], idx: [0, 1, 0, 1] }, n: { enc: 'raw', v: [1, 2, 3, 4] }, x: { enc: 'raw', v: ['p', 'q', 'r', 's'] } },
      cells: { 'n:2': { v: 20 }, 'k:3': { note: 'n' } }, comments: [thread('c1'), thread('c2'), thread('c3')],
      cf: [{ id: 'f1', col: 'n', kind: 'bar' }, { id: 'f2', col: 'n', kind: 'bar' }], frozen: { cols: 1 } },
    { id: 'c', name: 'C', kind: 'canvas', cells: { A1: cell(3), A2: cell(1), A3: cell(2), B1: { f: '=A1+A2' } }, cols: { A: 90, B: 80 }, rows: { 1: 30, 2: 40 },
      comments: [thread('d1'), thread('d2')], cf: [{ id: 'g1', range: 'A1:A3', kind: 'bar' }] },
    { id: 'p', name: 'P', kind: 'pivot', pivot: { from: 't', rows: ['k'], cols: [], values: [{ col: 'n', fn: 'sum' }] } },
    sheet('s1'), sheet('s2'),
  ],
})
/** every edit, two of each kind that takes something out of a list or puts something in */
const EDITS: Record<string, Any[]> = {
  setCells: [{ op: 'setCells', sheet: 't', col: 'k', rids: [1], v: ['new'] }, { op: 'setCells', sheet: 't', col: 'n', rids: [2], v: [9] }],
  setOverrides: [{ op: 'setOverrides', sheet: 't', keys: ['n:2'], v: [null] }, { op: 'setOverrides', sheet: 't', keys: ['k:3'], v: [null] }],
  insertRows: [{ op: 'insertRows', sheet: 't', rids: [20], at: [1] }, { op: 'insertRows', sheet: 't', rids: [21], at: [3] }],
  deleteRows: [{ op: 'deleteRows', sheet: 't', rids: [2] }, { op: 'deleteRows', sheet: 't', rids: [3] }],
  setColumn: [{ op: 'setColumn', sheet: 't', col: 'n', patch: { w: 200 } }, { op: 'setColumn', sheet: 't', col: 'n', patch: { type: 'text' } }],
  addColumn: [{ op: 'addColumn', sheet: 't', column: { id: 'y', name: 'Y', type: 'text' }, data: { enc: 'raw', v: [null, null, null, null] } }],
  removeColumn: [{ op: 'removeColumn', sheet: 't', col: 'x' }, { op: 'removeColumn', sheet: 't', col: 'n' }],
  reorderColumns: [{ op: 'reorderColumns', sheet: 't', order: ['x', 'k', 'n'] }],
  setMeasure: ['M1', 'M2', 'M3'].map((name) => ({ op: 'setMeasure', name })),
  setTitle: [{ op: 'setTitle', title: 'another' }],
  setSheetProps: [{ op: 'setSheetProps', sheet: 't', props: { cf: [] }, drop: ['frozen'] }, { op: 'setSheetProps', sheet: 'c', props: {}, drop: ['cf'] }],
  setDocProps: ['story', 'chart', 'names', 'views', 'meta', 'theme', 'rand', 'assets', 'blobs', 'later'].map((k) => ({ op: 'setDocProps', props: {}, drop: [k] })),
  setView: ['v1', 'v2'].map((id) => ({ op: 'setView', id })),
  setSheet: [{ op: 'setSheet', id: 's1' }, { op: 'setSheet', id: 's2' }, { op: 'setSheet', id: 'p' }],
  reorderSheets: [{ op: 'reorderSheets', order: ['s2', 'c', 't', 'p', 's1'] }],
  setComment: [{ op: 'setComment', sheet: 't', id: 'c1' }, { op: 'setComment', sheet: 't', id: 'c2' }, { op: 'setComment', sheet: 'c', id: 'd1' }],
  setCanvasCells: [{ op: 'setCanvasCells', sheet: 'c', cells: { A1: null } }, { op: 'setCanvasCells', sheet: 'c', cells: { A2: cell(5), C9: cell(6) } }],
  shiftCanvas: [{ op: 'shiftCanvas', sheet: 'c', axis: 'row', at: 0, count: -1 }, { op: 'shiftCanvas', sheet: 'c', axis: 'col', at: 1, count: 1 }],
  sortCells: [{ op: 'sortCells', sheet: 'c', c0: 0, c1: 0, rows: [0, 1, 2], from: [1, 2, 0] }],
  hideLines: [{ op: 'hideLines', sheet: 'c', axis: 'row', hide: [[1, 1]] }, { op: 'hideLines', sheet: 'c', axis: 'col', hide: [[3, 3]] }],
  setCanvasSizes: [{ op: 'setCanvasSizes', sheet: 'c', cols: { A: null } }, { op: 'setCanvasSizes', sheet: 'c', rows: { 1: null } }],
}
/** the store refuses these two altogether */
const REFUSED = ['applySteps', 'refreshBinding']
/** who the workbook is and how it is kept: no edit reaches these */
const NO_EDIT = ['format', 'version', 'policy', 'docId', 'modified', 'collab', 'readonly', 'template', 'refs', 'fits']
/** What an undo owes: all that is there to be read. Not a mark that only goes up (`nextRid`), the session's own record of
 *  the lines of a spreadsheet, or a word that no cell has any more (words.ts leaves it out of every file). */
const same = (d: Any) => {
  const sorted = (v: Any): Any => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter((k) => v[k] !== undefined && k !== 'nextRid').sort().map((k) => [k, sorted(v[k])])) : v
  const { modified, collab, ...rest } = JSON.parse(JSON.stringify(d))
  for (const s of rest.sheets) {
    delete s.lines
    for (const [c, x] of Object.entries((s.data ?? {}) as Record<string, Any>)) if (x.enc === 'dict') s.data[c] = x.idx.map((i: number | null) => i === null ? null : x.dict[i])
  }
  return JSON.stringify(sorted(rest))
}
const firstDiff = (a: string, b: string): string => { const x = JSON.parse(a), y = JSON.parse(b), out: string[] = []; const go = (p: Any, q: Any, at: string): void => { if (JSON.stringify(p) === JSON.stringify(q) || out.length > 1) return; if (!p || !q || typeof p !== 'object' || typeof q !== 'object') { out.push(`${at}: ${JSON.stringify(p)?.slice(0, 40)} → ${JSON.stringify(q)?.slice(0, 40)}`); return } for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) go(p[k], q[k], `${at}.${k}`) }; go(x, y, ''); return out.join(', ') }

/** the step, tried and made and taken back: what is wrong with it */
function wrong(step: Any[], live: boolean): string {
  const store = new Store(full())
  if (live) new SyncSession(store)
  const was = same(store.doc)
  let tried = ''
  store.beforePatch(() => { if (!tried) tried = same(store.doc) }) // (after the session's own: the trial is over, nothing is written)
  store.commit(step)
  if (tried !== was) return `the trial changed the open workbook (${firstDiff(was, tried)})`
  if (same(store.doc) === was) return 'the step did nothing'
  store.undo()
  const now = same(store.doc)
  return now === was ? '' : `not all is back (${firstDiff(was, now)})`
}
const src = readFileSync(new URL('../dash/src/store.ts', import.meta.url), 'utf8'), union = src.slice(src.indexOf('export type Patch ='), src.indexOf('const STRUCTURAL_DOC_KEYS'))
const known = [...new Set([...union.matchAll(/op: '(\w+)'/g)].map((m) => m[1]))]
ok(known.every((k) => k in EDITS || REFUSED.includes(k)) && Object.keys(EDITS).every((k) => known.includes(k) || ['shiftCanvas', 'hideLines'].includes(k)), `every edit the store knows is tried here (${known.filter((k) => !(k in EDITS) && !REFUSED.includes(k)).join(', ') || `${Object.keys(EDITS).length}`})`)
const model = readFileSync(new URL('../dash/src/model.ts', import.meta.url), 'utf8'), at = model.indexOf('export interface DashDoc {')
const fields = [...model.slice(at, model.indexOf('\n}', at)).matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1])
const reached = new Set(['sheets', 'measures', 'title', ...EDITS.setDocProps.map((p) => p.drop[0])])
ok(fields.length > 15 && fields.every((k) => reached.has(k) || NO_EDIT.includes(k)), `and every field at the top of a workbook is changed by one of them (${fields.filter((k) => !reached.has(k) && !NO_EDIT.includes(k)).join(', ') || `${fields.length} fields`})`)

const add = { op: 'setSheet', id: 'new', sheet: sheet('new') }
for (const [op, edits] of Object.entries(EDITS)) for (const live of [false, true]) {
  const bad: string[] = []
  const steps: Any[][] = [...edits.flatMap((e) => [[e], [e, add], ...(op === 'reorderSheets' ? [] : [[add, e]])]), ...(edits.length > 1 && op !== 'setColumn' && op !== 'shiftCanvas' ? [[...edits], [...edits, add], [add, ...edits]] : [])]
  steps.forEach((step) => { let w: string; try { w = wrong(structuredClone(step), live) } catch (e) { w = String(e).slice(0, 120) } if (w) bad.push(`${step.map((p) => `${p.op} ${p.drop ?? p.id ?? p.name ?? p.col ?? ''}`.trim()).join(' + ')}: ${w}`) })
  if (live || bad.length) ok(!bad.length, `${op}${live ? '' : ' (without a session)'}: ${steps.length} steps, tried without a trace and undone${bad.length ? ` — ${bad.length} not: ${bad.slice(0, 3).join(' | ')}` : ''}`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
