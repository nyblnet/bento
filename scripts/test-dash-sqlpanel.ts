#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The SQL query panel's logic, without a browser:
//
//   node scripts/test-dash-sqlpanel.ts
//
//   1. COMPLETION (sqlassist.ts `completeAt`): sheets after FROM/JOIN, a
//      table's columns after `Table.`, the query's own tables' columns
//      elsewhere; nothing inside a 'string'; names quoted when they must be.
//   2. ERROR POSITION (`locate`): a compile error's 0-based `pos` becomes the
//      line and column a person counts, on one line and on several.
//   3. CREATE TABLE (derived.ts `createTablePatch`): ONE `setSheet` patch whose
//      sheet is DERIVED — `from`, the query's steps, the query text, and the
//      result as last known values — and one undo takes it away. Shapes a
//      sheet cannot hold faithfully (a CTE, duplicate or unsafe column names)
//      are refused, not flattened.
//   4. LIVE (`liveResult` / `liveSheet`): an edit to the SOURCE changes what the
//      derived sheet shows, and writes nothing into the document; a missing
//      source, a cycle or an op this build does not know shows last known
//      values instead of zeros or a hang.
//   5. READ-ONLY AS DATA (`refuseDerivedWrites`): a cell write into the result
//      is dropped at the store; a width or a rename is not; the source is not.
//   6. ADDITIVE: the derived sheet round-trips parseDoc with `from`, `steps`
//      and `sql` intact.
//   7. EVERY READER SEES IT LIVE (`liveDoc`): SQL over a query result — the
//      panel's preview, window.bento.sql, a result made FROM a result — reads
//      the recomputed rows, not the values stored at creation, so the grid and
//      an export of the same sheet cannot disagree.
//   8. UPDATE TABLE (`updateTablePatches`) is ops the collaboration engine
//      syncs — no whole-sheet `setSheet` — so two replicas CONVERGE on the new
//      query, steps, columns and rows, by ops and by snapshot merge, with a
//      concurrent source edit; one undo takes it back; it is not refused as a
//      hand edit; a query FROM itself is refused.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { completeAt, locate, quoteName, referencedTables } = await import('../dash/src/sqlassist.ts')
const { createTablePatch, liveResult, liveSheet, liveDoc, updateTablePatches, refuseDerivedWrites, isDerived, sqlOf } = await import('../dash/src/derived.ts')
const { compileSql, tablesOf, runSql, sqlRows } = await import('../dash/src/sql.ts')
const { DashSync, committable } = await import('../dash/src/sync/crdt.ts')
const { applyPatch } = await import('../dash/src/store.ts')
const { starterDoc } = await import('../dash/src/starter.ts')
const { Store, readCell } = await import('../dash/src/store.ts')
const { parseDoc } = await import('../dash/src/model.ts')

type TableSheet = import('../dash/src/model.ts').TableSheet
type SqlTable = import('../dash/src/sql.ts').SqlTable

let checks = 0
let failures = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

// --- 1. completion ---------------------------------------------------------------
const tables: SqlTable[] = [
  { id: 'sheet-pipeline', name: 'Pipeline', columns: [
    { id: 'region', name: 'Region' }, { id: 'value', name: 'Value' }, { id: 'order', name: 'Order' },
  ] },
  { id: 'sheet-owners', name: 'Owners', columns: [{ id: 'name', name: 'Name' }, { id: 'region2', name: 'Home region' }] },
  { id: 'sheet-q3', name: 'Q3 pipeline', columns: [{ id: 'amt', name: 'Amount' }] },
]
const at = (text: string, force = false) => completeAt(text, text.length, tables, { force })
const labels = (r: { items: Array<{ label: string }> }) => r.items.map((i) => i.label)

{
  const r = at('SELECT * FROM Pi')
  ok(eq(labels(r), ['Pipeline', 'Q3 pipeline']) && r.items[0].kind === 'table',
    `after FROM, "Pi" offers Pipeline first, then a sheet merely containing it (${JSON.stringify(labels(r))})`)
  ok(r.start === 14 && r.end === 16, 'the prefix is the range replaced')
  const all = at('SELECT * FROM ')
  ok(eq(labels(all), ['Pipeline', 'Owners', 'Q3 pipeline']), 'after FROM with nothing typed, every sheet — and ONLY sheets')
  ok(all.items[2].insert === '[Q3 pipeline]', 'a sheet name with a space is inserted quoted')
  const j = at('SELECT * FROM Pipeline JOIN Ow')
  ok(eq(labels(j), ['Owners']), 'after JOIN, sheets')
  const g = at('SELECT Region FROM Pipeline GROUP BY Reg')
  ok(labels(g)[0] === 'Region' && g.items[0].kind === 'column' && g.items[0].table === 'Pipeline',
    `elsewhere, the columns of the tables the query reads (${JSON.stringify(labels(g))})`)
  ok(!labels(g).includes('Home region'), 'and not the columns of a sheet the query does not read')
  const before = at('SELECT Na')
  ok(labels(before).includes('Name'), 'before any FROM, every sheet’s columns')
  const dot = at('SELECT Owners.')
  ok(eq(labels(dot), ['Name', 'Home region']), 'after "Owners." only that sheet’s columns')
  ok(dot.items[1].insert === '[Home region]', 'a column name with a space is inserted quoted')
  const kw = at('SELECT Ord')
  ok(kw.items[0]?.label === 'Order' && kw.items[0].insert === '[Order]', 'a column spelled like a keyword is inserted quoted')
  ok(at("SELECT * FROM Pipeline WHERE Region = 'No").items.length === 0, 'nothing is offered inside a text value')
  ok(at('SELECT ').items.length === 0, 'with nothing typed and no context, the list stays shut')
  ok(at('SELECT ', true).items.length > 0, '…unless the reader asks (Ctrl+Space)')
  const br = at('SELECT * FROM [Q3 p')
  ok(eq(labels(br), ['Q3 pipeline']) && br.start === 14 && br.items[0].insert === '[Q3 pipeline]',
    'inside an open [ the bracket is part of the replaced range')
  const within = at('SELECT * FROM Pipeline WHERE alu')
  ok(labels(within).includes('Value'), 'a name CONTAINING the prefix is offered after those starting with it')
  ok(at('SELECT Region').items.length === 0, 'a name typed in full is not offered back to itself')
  const mid = 'SELECT Reg FROM Pipeline'
  const m = completeAt(mid, 10, tables)
  ok(m.start === 7 && m.end === 10 && labels(m)[0] === 'Region', 'completion mid-text replaces only the word at the caret')
  ok(eq(referencedTables('select * from "Q3 pipeline" left join many owners on x = y', tables).map((x) => x.name), ['Q3 pipeline', 'Owners']),
    'FROM/JOIN names are found quoted, unquoted, any case, after MANY')
  ok(quoteName('a]b"c') === '`a]b"c`', 'a name holding ] and " is quoted with backticks')
  ok(quoteName('Région') === 'Région' && quoteName('売上') === '売上', 'a Unicode word needs no quotes')
}

// --- 2. error position -------------------------------------------------------------
{
  ok(eq(locate('SELECT Regon FROM x', 7), { line: 1, col: 8, text: 'SELECT Regon FROM x' }), 'one line: offset 7 is column 8')
  const multi = 'SELECT Region\nFROM Pipeline\nWHERE'
  ok(eq(locate(multi, multi.length), { line: 3, col: 6, text: 'WHERE' }), 'several lines: the end of the query is line 3, column 6')
  ok(eq(locate(multi, 14), { line: 2, col: 1, text: 'FROM Pipeline' }), 'the first character of a line is column 1')
  ok(locate('abc', 99).col === 4 && locate('abc', -5).col === 1 && locate('abc', NaN).col === 1, 'an offset outside the text is clamped')
  const doc = starterDoc()
  const bad = compileSql('SELECT Region\nFROM Pipeline\nWHERE Regon = 1', { doc })
  const where = locate(bad.sql, bad.issues[0]?.pos ?? -1)
  ok(!bad.ok && where.line === 3 && where.col === 7, `a compile error lands on the line and column of the bad name (${JSON.stringify(where)})`)
}

// --- 3. create table -------------------------------------------------------------------
const QUERY = 'SELECT Region, SUM(Value) AS Total FROM Pipeline GROUP BY Region'
// the starter's North deals, added by hand (scripts/test-dash-starter.ts holds the same)
const NORTH = 109450
const north = (s: TableSheet): unknown => {
  const n = s.rids.reduce((a, [, c]) => a + c, 0)
  for (let i = 0; i < n; i++) if (readCell(s.data.region, i) === 'North') return readCell(s.data.Total, i)
  return undefined
}
{
  const doc = starterDoc()
  const out = createTablePatch(doc, QUERY, { id: 'sql-1', name: 'Query result', at: 1 })
  ok(out.ok, 'the starter query makes a table')
  if (out.ok) {
    const p = out.patch as { op: string; id: string; at?: number; sheet: TableSheet }
    ok(p.op === 'setSheet' && p.id === 'sql-1' && p.at === 1, 'as ONE setSheet patch')
    ok(isDerived(p.sheet) && p.sheet.from === 'sheet-pipeline', 'the sheet is DERIVED from Pipeline')
    ok(eq(p.sheet.steps, [{ op: 'group', by: ['region'], agg: [{ fn: 'sum', of: 'value', as: 'Total' }] }]), 'its steps are the compiled query')
    ok(sqlOf(p.sheet) === QUERY, 'and it carries the query text')
    ok(eq(p.sheet.columns.map((c) => c.name), ['Region', 'Total']), 'its columns are the projection')
    ok(north(p.sheet) === NORTH, 'its stored data is the result now — last known values for any reader')
    const store = new Store(doc)
    const n0 = doc.sheets.length
    store.commit(out.patch)
    ok(doc.sheets.length === n0 + 1 && doc.sheets[1].id === 'sql-1', 'committed, it is the second sheet')
    store.undo()
    ok(doc.sheets.length === n0 && !doc.sheets.some((s) => s.id === 'sql-1'), 'ONE undo removes it')
  }
  const formula = createTablePatch(doc, 'SELECT Region, Weighted FROM Pipeline', { id: 'sql-2', name: 'w' })
  ok(formula.ok && formula.sheet.columns.every((c) => !('formula' in c)), 'a computed source column arrives as values, not as a formula over columns the result lacks')
  const cte = createTablePatch(doc, 'WITH a AS (SELECT * FROM Pipeline) SELECT Region FROM a', { id: 'x', name: 'x' })
  ok(!cte.ok && cte.reason === 'multi-frame', 'a CTE is refused (it previews; it has no single from + steps yet)')
  const dup = createTablePatch(doc, 'SELECT Region, Region FROM Pipeline', { id: 'x', name: 'x' })
  ok(!dup.ok && dup.reason === 'duplicate-columns', 'duplicate result columns are refused')
  const unsafe = createTablePatch(doc, `SELECT Region, SUM(Value) AS "a<b" FROM Pipeline GROUP BY Region`, { id: 'x', name: 'x' })
  ok(!unsafe.ok && unsafe.reason === 'unsafe-name', 'a result column parseDoc would re-mint is refused')
  const broken = createTablePatch(doc, 'SELECT Regon FROM Pipeline', { id: 'x', name: 'x' })
  ok(!broken.ok && broken.reason === 'compile' && broken.issues[0]?.pos === 7, 'a compile failure is refused with its issue and position')
}

// --- 4. live --------------------------------------------------------------------------------
{
  const doc = starterDoc()
  const store = new Store(doc)
  const out = createTablePatch(doc, QUERY, { id: 'sql-1', name: 'Query result', at: 1 })
  if (!out.ok) throw new Error('setup')
  store.commit(out.patch)
  const stored = doc.sheets[1] as TableSheet
  const src = doc.sheets[0] as TableSheet
  ok(north(liveSheet(store, stored)) === NORTH, 'live: before an edit, North is 109450')
  // row 0 of the starter is North
  ok(readCell(src.data.region, 0) === 'North', '(the starter’s first row is North)')
  const was = readCell(src.data.value, 0) as number
  store.commit({ op: 'setCells', sheet: src.id, col: 'value', rids: [1], v: [was + 1000] })
  ok(north(liveSheet(store, stored)) === NORTH + 1000, 'live: after a source edit, the derived sheet shows North + 1000')
  ok(north(doc.sheets[1] as TableSheet) === NORTH, 'and NOTHING was written into the document — the recompute is a view')
  ok(liveSheet(store, stored) === liveSheet(store, stored), 'memoised per revision: one run per edit, however often the grid asks')
  store.commit({ op: 'setCells', sheet: src.id, col: 'region', rids: [1], v: ['West'] })
  const regions = (() => { const s = liveSheet(store, stored); return Array.from({ length: s.rids[0][1] }, (_, i) => readCell(s.data.region, i)) })()
  ok(regions.includes('West') && regions.length === 4, `live: a NEW group appears as a new row (${JSON.stringify(regions)})`)
  // chained: a derived sheet over a derived sheet
  const chain = { ...stored, id: 'sql-chain', name: 'chain', from: 'sql-1', steps: [{ op: 'filter', where: '[Total] > 0' }], sql: '' } as TableSheet
  doc.sheets.push(chain)
  const c = liveResult(doc, chain, -1)
  ok(c.live && c.sheet.rids[0][1] === 4, 'a derived sheet over a derived sheet reads the LIVE rows')
  // missing source
  const orphan = { ...stored, id: 'sql-orphan', from: 'no-such-sheet' } as TableSheet
  const o = liveResult(doc, orphan, -1)
  ok(!o.live && o.sheet === orphan && o.issues[0]?.code === 'derived-missing-source', 'a missing source shows last known values, with a finding')
  // cycle
  const a = { ...stored, id: 'cyc-a', from: 'cyc-b', steps: [] } as TableSheet
  const b = { ...stored, id: 'cyc-b', from: 'cyc-a', steps: [] } as TableSheet
  doc.sheets.push(a, b)
  const cy = liveResult(doc, a, -1)
  ok(!cy.live && cy.sheet === a, 'a cycle (a ← b ← a) returns, showing last known values')
  // an op from a newer build
  const future = { ...stored, id: 'sql-future', steps: [{ op: 'window', over: 'x' }] } as unknown as TableSheet
  const f = liveResult(doc, future, -1)
  ok(!f.live && f.sheet === future && north(f.sheet) === NORTH, 'an op this build does not know shows last known values, never zeros')
}

// --- 5. read-only as data ------------------------------------------------------------------------
{
  const doc = starterDoc()
  const store = new Store(doc)
  let said = 0
  store.beforePatch(refuseDerivedWrites(store, () => { said++ }))
  const out = createTablePatch(doc, QUERY, { id: 'sql-1', name: 'Query result', at: 1 })
  if (!out.ok) throw new Error('setup')
  store.commit(out.patch)
  ok(said === 0, 'creating the derived sheet is not refused')
  const d = doc.sheets[1] as TableSheet
  store.commit({ op: 'setCells', sheet: 'sql-1', col: 'Total', rids: [1], v: [5] })
  ok(readCell(d.data.Total, 0) !== 5 && said === 1, 'a cell write into the result is dropped, and the reader is told')
  store.runEdit('sql-1:Total:1', { op: 'setCells', sheet: 'sql-1', col: 'Total', rids: [1], v: [6] })
  ok(readCell(d.data.Total, 0) !== 6 && said === 2, 'a typing run into the result is dropped too')
  store.commit({ op: 'deleteRows', sheet: 'sql-1', rids: [1] })
  ok(d.rids[0][1] === 3, 'deleting a result row is dropped')
  store.commit({ op: 'setColumn', sheet: 'sql-1', col: 'Total', patch: { type: 'text' } })
  ok(d.columns[1].type === 'number', 'retyping a result column (which converts its values) is dropped')
  store.commit({ op: 'setColumn', sheet: 'sql-1', col: 'Total', patch: { w: 200, name: 'Pipeline £' } })
  ok(d.columns[1].w === 200 && d.columns[1].name === 'Pipeline £', 'a width and a rename are kept — they describe the column')
  const was = readCell((doc.sheets[0] as TableSheet).data.value, 0) as number
  store.commit({ op: 'setCells', sheet: 'sheet-pipeline', col: 'value', rids: [1], v: [1] })
  ok(readCell((doc.sheets[0] as TableSheet).data.value, 0) === 1, 'the SOURCE stays editable')
  ok(north(liveSheet(store, d)) === NORTH - was + 1, 'and the result follows it')
}

// --- 6. additive -----------------------------------------------------------------------------------
{
  const doc = starterDoc()
  const out = createTablePatch(doc, QUERY, { id: 'sql-1', name: 'Query result', at: 1 })
  if (!out.ok) throw new Error('setup')
  doc.sheets.splice(1, 0, out.sheet)
  const back = parseDoc(JSON.stringify(doc))
  const s = back.ok ? back.doc.sheets.find((x) => x.id === 'sql-1') as TableSheet : undefined
  ok(s && s.from === 'sheet-pipeline' && sqlOf(s) === QUERY && eq(s.steps, out.sheet.steps), 'parseDoc keeps from, steps and sql')
  ok(s && north(s) === NORTH, 'and the last known values')
  ok(back.ok && tablesOf(back.doc).some((x) => x.name === 'Query result'), 'and the result is a table a later query can read FROM')
}

// --- 7. every reader sees it live ------------------------------------------------------------------
{
  const doc = starterDoc()
  const store = new Store(doc)
  const out = createTablePatch(doc, QUERY, { id: 'sql-1', name: 'Totals', at: 1 })
  if (!out.ok) throw new Error('setup')
  store.commit(out.patch)
  store.commit({ op: 'setCells', sheet: 'sheet-pipeline', col: 'value', rids: [1], v: [1_000_000] })
  const want = north(liveSheet(store, doc.sheets[1] as TableSheet)) as number
  ok(want > 1_000_000, `(the grid's view of North moved: ${want})`)
  const sqlNorth = (d: typeof doc): unknown => {
    const r = runSql("SELECT Total FROM Totals WHERE Region = 'North'", { doc: d })
    return r.frame ? (sqlRows(r.frame, 1)[0] as Record<string, unknown> | undefined)?.Total : undefined
  }
  ok(sqlNorth(doc) === NORTH, '(the stored document still holds the creation-time value — that is the bug liveDoc answers)')
  const live = liveDoc(doc, store.revision)
  ok(sqlNorth(live) === want, `SQL over the live workbook reads the recomputed value (${sqlNorth(live)} = ${want})`)
  ok(live.sheets[0] === doc.sheets[0] && live !== doc, 'liveDoc is a view: non-derived sheets are the same objects, the document is not touched')
  ok(north(doc.sheets[1] as TableSheet) === NORTH, 'and nothing is written back into the stored sheet')
  ok(liveDoc(doc, store.revision) === live, 'memoised per revision')
  const plain = starterDoc()
  ok(liveDoc(plain, 0) === plain, 'identity for a workbook with no query results')
  const chained = createTablePatch(doc, 'SELECT Region, Total FROM Totals', { id: 'sql-2', name: 'Again' })
  ok(chained.ok && north(chained.sheet) === want, 'a result made FROM a result stores the LIVE values as its last known ones')
}

// --- 8. update table ------------------------------------------------------------------------------------
const UPDATE = 'SELECT Region, COUNT(*) AS Deals FROM Pipeline GROUP BY Region'
const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
/** a document holding Pipeline and a derived Totals, as two replicas would both have adopted it */
const withTotals = () => {
  const doc = starterDoc()
  const out = createTablePatch(doc, QUERY, { id: 'sqd', name: 'Totals', at: 1 })
  if (!out.ok) throw new Error('setup')
  doc.sheets.splice(1, 0, out.sheet)
  return doc
}
const BASE = withTotals()
class Replica {
  // the SAME file on both sides — one docId, one starting state
  doc = clone(BASE)
  state: InstanceType<typeof DashSync>
  log: unknown[] = []
  constructor(actor: string) { this.state = new DashSync(actor); this.state.adopt(this.doc) }
  /** the editor's commit path, as scripts/test-dash-sync.ts drives it */
  commit(patches: import('../dash/src/store.ts').Patch[]) {
    const list = patches.filter((p) => committable(this.doc, p))
    const ops = this.state.local(this.doc, list)
    for (const p of list) applyPatch(this.doc, p)
    this.state.settle(this.doc)
    this.log.push(...ops)
    return { ops, kept: list.length, unsynced: this.state.unsynced }
  }
}
const deals = (s: TableSheet): unknown => {
  const n = s.rids.reduce((a, [, c]) => a + c, 0)
  for (let i = 0; i < n; i++) if (readCell(s.data.region, i) === 'North') return readCell(s.data.Deals, i)
  return undefined
}
{
  // the patch list, on its own
  const doc = withTotals()
  const up = updateTablePatches(doc, 'sqd', UPDATE)
  ok(up.ok, 'Update table compiles to patches')
  if (up.ok) {
    const ops = up.patches.map((p) => p.op)
    ok(!ops.includes('setSheet'), `no whole-sheet setSheet in an update (${ops.join(', ')})`)
    ok(ops[0] === 'setSheetProps', 'the pipeline is re-pointed through setSheetProps')
    const store = new Store(doc)
    let said = 0
    store.beforePatch(refuseDerivedWrites(store, () => { said++ }))
    const before = stable(doc.sheets)
    store.commit(up.patches)
    const s = doc.sheets[1] as TableSheet
    ok(said === 0, 'the update is not refused as a hand edit into the result')
    ok(sqlOf(s) === UPDATE && s.from === 'sheet-pipeline' && s.steps[0]?.op === 'group' && JSON.stringify(s.steps).includes('count'), 'the sheet carries the new query and steps')
    ok(eq(s.columns.map((c) => c.id), ['region', 'Deals']), `its columns are the new projection (${JSON.stringify(s.columns.map((c) => c.id))})`)
    const lv = liveResult(doc, s, -1)
    ok(lv.live && typeof deals(lv.sheet) === 'number', 'and it recomputes live under the new query')
    ok(eq(deals(s), deals(lv.sheet)), 'its stored last known values are the new result')
    ok(isDerived(s) && Object.keys(s.data).sort().join() === 'Deals,region', 'no stale column data left behind')
    store.undo()
    ok(stable(doc.sheets) === before && said === 0, 'ONE undo restores the old query, steps, columns and values — byte-identical, and is not refused')
    store.commit({ op: 'setCells', sheet: 'sqd', col: 'Total', rids: [1], v: [5] })
    ok(said === 1, 'a hand edit into the result is still refused afterwards')
  }
  const plainDoc = withTotals()
  let threw = false
  try { applyPatch(plainDoc, { op: 'setSheetProps', sheet: 'sheet-pipeline', props: { steps: [] } } as never) } catch { threw = true }
  ok(threw, 'setSheetProps still refuses `steps` on a sheet that is not a query result')
  threw = false
  try { applyPatch(plainDoc, { op: 'setSheetProps', sheet: 'sqd', props: { steps: [], from: '' } } as never) } catch { threw = true }
  ok(threw, '…and on one being un-derived in the same patch')
  const self = updateTablePatches(withTotals(), 'sqd', 'SELECT * FROM Totals')
  ok(!self.ok && self.reason === 'self-reference', 'a query result reading FROM itself is refused')
  const notDerived = updateTablePatches(withTotals(), 'sheet-pipeline', UPDATE)
  ok(!notDerived.ok && notDerived.reason === 'not-derived', 'a plain dataset cannot be updated as a query result')
  const grow = withTotals()
  const g = updateTablePatches(grow, 'sqd', 'SELECT Region, Value FROM Pipeline')
  if (g.ok) { const st = new Store(grow); st.commit(g.patches) }
  const gs = grow.sheets[1] as TableSheet
  ok(g.ok && gs.rids.reduce((a, [, c]) => a + c, 0) === (grow.sheets[0] as TableSheet).rids.reduce((a, [, c]) => a + c, 0) && liveResult(grow, gs, -1).live,
    'an update that GROWS the row count keeps the sheet well-formed and live')
}
{
  // two replicas, by ops
  const A = new Replica('A'), B = new Replica('B')
  const up = updateTablePatches(A.doc, 'sqd', UPDATE)
  if (!up.ok) throw new Error('setup')
  const r = A.commit(up.patches)
  ok(r.kept === up.patches.length && r.ops.length > 0 && !r.unsynced, `Update table is expressed as ops (${r.ops.length}), with no snapshot fallback`)
  B.state.apply(B.doc, r.ops as never)
  B.state.settle(B.doc)
  const sa = A.doc.sheets[1] as TableSheet, sb = B.doc.sheets[1] as TableSheet
  ok(sqlOf(sb) === UPDATE && stable(sb.steps) === stable(sa.steps), 'the peer has the new query and steps')
  ok(eq(sb.columns.map((c) => c.id), sa.columns.map((c) => c.id)), `the peer has the same columns (${JSON.stringify(sb.columns.map((c) => c.id))})`)
  ok(stable(A.doc) === stable(B.doc), 'the two workbooks are identical')
  const lb = liveResult(B.doc, sb, -1)
  ok(lb.live && eq(deals(lb.sheet), deals(liveResult(A.doc, sa, -1).sheet)), 'and the peer recomputes it live, with the same answer')
}
{
  // concurrently: A updates the query while B edits a source cell
  const A = new Replica('A'), B = new Replica('B')
  const up = updateTablePatches(A.doc, 'sqd', UPDATE)
  if (!up.ok) throw new Error('setup')
  const ra = A.commit(up.patches)
  const rb = B.commit([{ op: 'setCells', sheet: 'sheet-pipeline', col: 'region', rids: [1], v: ['West'] }])
  A.state.apply(A.doc, rb.ops as never); A.state.settle(A.doc)
  B.state.apply(B.doc, ra.ops as never); B.state.settle(B.doc)
  ok(stable(A.doc) === stable(B.doc), 'concurrent update + source edit: the replicas converge')
  const la = liveResult(A.doc, A.doc.sheets[1] as TableSheet, -1)
  const lbb = liveResult(B.doc, B.doc.sheets[1] as TableSheet, -1)
  ok(la.live && lbb.live && stable(la.sheet.data) === stable(lbb.sheet.data), 'and both show the same live result, West included')
}
{
  // Create table reaches a peer too: a NEW sheet ships as an op, and a snapshot
  // merge adds a sheet a peer lacks
  const A = new Replica('A'), B = new Replica('B')
  const mk = createTablePatch(A.doc, UPDATE, { id: 'sqn', name: 'Deals' })
  if (!mk.ok) throw new Error('setup')
  const r = A.commit([mk.patch])
  ok(!r.unsynced && r.ops.length > 0, 'a new sheet ships as ops, with nothing left for a snapshot')
  const D = new Replica('D')
  D.state.apply(D.doc, clone(r.ops) as never); D.state.settle(D.doc)
  const sd = D.doc.sheets.find((x) => x.id === 'sqn') as TableSheet | undefined
  ok(sd && sqlOf(sd) === UPDATE && liveResult(D.doc, sd, -1).live, 'Create table reaches a peer by its ops, live')
  B.state.mergeSnapshot(B.doc, clone(A.doc), clone(A.state.toJSON()))
  const sb = B.doc.sheets.find((x) => x.id === 'sqn') as TableSheet | undefined
  ok(sb && sqlOf(sb) === UPDATE && liveResult(B.doc, sb, -1).live, 'Create table reaches the peer, live')
}
{
  // by snapshot merge (an offline fork coming back), both directions
  const A = new Replica('A'), B = new Replica('B')
  const up = updateTablePatches(A.doc, 'sqd', UPDATE)
  if (!up.ok) throw new Error('setup')
  A.commit(up.patches)
  const aDoc = clone(A.doc), aState = clone(A.state.toJSON())
  const bDoc = clone(B.doc), bState = clone(B.state.toJSON())
  B.state.mergeSnapshot(B.doc, aDoc, aState)
  A.state.mergeSnapshot(A.doc, bDoc, bState)
  const sb = B.doc.sheets[1] as TableSheet
  ok(sqlOf(sb) === UPDATE && eq(sb.columns.map((c) => c.id), ['region', 'Deals']), `snapshot merge carries the update (${JSON.stringify(sb.columns.map((c) => c.id))})`)
  ok(stable(A.doc) === stable(B.doc), 'and the merged workbooks are identical')
  ok(liveResult(B.doc, sb, -1).live, 'and the peer’s copy recomputes live (no derived-lost-column)')
}

console.log(`\ndash sql panel: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
