#!/usr/bin/env node
// Table views — kanban, calendar, gallery — as projections of the same rows.
//
//   node scripts/test-dash-views.ts
//
// docs/dash-unified.md. Each view starts from the grid's own filtered, sorted
// order; moves are applied with the store's own `applyPatch` and read back,
// so "the card moved" is checked from storage.

import { applyPatch, readCell } from '../dash/src/store.ts'
import { calendarMonth, defaultBy, galleryCards, kanbanLanes, laneOptions, moveCard, moveToDay, readViews, ridAt, rowOfRid, viewOrder, viewState, writeViews } from '../dash/src/views.ts'
import { hiddenSet, applySheetProps } from '../dash/src/rowcol.ts'
import { activeViewId, seedActiveViews, setActiveView } from '../dash/src/activeview.ts'
import type { DashDoc, TableSheet, TableView } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const J = JSON.stringify

function tasks(): TableSheet {
  return {
    id: 'tasks', name: 'Tasks', kind: 'table', rids: [[1, 5]], nextRid: 6, steps: [],
    columns: [
      { id: 'title', name: 'Title', type: 'text' },
      { id: 'stage', name: 'Stage', type: 'enum', options: ['Todo', 'Doing', 'Done'] },
      { id: 'due', name: 'Due', type: 'date' },
      { id: 'pts', name: 'Points', type: 'number' },
      { id: 'pic', name: 'Picture', type: 'text', kind: 'attachment' },
    ],
    data: {
      title: { enc: 'raw', v: ['Write', 'Test', 'Ship', 'Plan', 'Rest'] },
      stage: { enc: 'raw', v: ['Doing', 'Todo', 'Doing', null, 'Blocked'] },
      due: { enc: 'raw', v: ['2026-10-05', '2026-10-31', '2026-11-02', '2026-10-05', null] },
      pts: { enc: 'raw', v: [3, 1, 5, 2, 8] },
      pic: { enc: 'raw', v: [['img-write'], null, ['img-ship', 'img-2'], null, null] },
    },
  } as unknown as TableSheet
}
const getOf = (t: TableSheet) => (c: string, r: number) => readCell(t.data[c], r)
const titles = (t: TableSheet, rows: number[]) => rows.map((r) => readCell(t.data.title, r))

console.log('\nevery view starts from the grid\'s own filtered, sorted order')
{
  const t = tasks()
  const v: TableView = { id: 'v', name: 'Big', kind: 'grid', filter: [{ col: 'pts', pred: { op: 'greater', v: 1 } }], sort: [{ col: 'pts', dir: 'desc' }] }
  ok(J(titles(t, viewOrder(t, v, getOf(t)))) === '["Rest","Ship","Write","Plan"]', 'filter pts > 1, sort by pts descending')
  const stale: TableView = { id: 's', name: 'S', kind: 'grid', filter: [{ col: 'gone', pred: { op: 'isBlank' } }] }
  ok(viewOrder(t, stale, getOf(t)).length === 5, 'a filter on a deleted column is dropped, not allowed to hide every row')
}

console.log('\nkanban lanes')
{
  const t = tasks()
  const v: TableView = { id: 'k', name: 'Board', kind: 'kanban', by: 'stage', sort: [{ col: 'pts', dir: 'desc' }] }
  const lanes = kanbanLanes(t, v, getOf(t))!
  ok(J(lanes.map((l) => l.label)) === '["Todo","Doing","Done","Blocked",""]',
    `declared options first (even an empty one), then other values, then the no-value lane last (got ${J(lanes.map((l) => l.label))})`)
  ok(J(lanes.map((l) => titles(t, l.rows))) === '[["Test"],["Ship","Write"],[],["Rest"],["Plan"]]', 'cards land in their lanes, keeping the view sort (points descending — Ship 5 before Write 3, the reverse of stored order)')
  ok(kanbanLanes(t, { ...v, by: 'nope' }, getOf(t)) === null, 'a board on a missing column is refused, not empty')
}

console.log('\nmoving a card writes its by-cell and nothing else')
{
  const d = { sheets: [tasks()] } as unknown as DashDoc
  const t = d.sheets[0] as TableSheet
  const before = J(t.data.title)
  const p = moveCard(t, { id: 'k', name: 'B', kind: 'kanban', by: 'stage' }, 1, 'Done')!
  applyPatch(d, p as never)
  ok(readCell(t.data.stage, 1) === 'Done', 'Test is now Done in storage')
  ok(J(t.data.title) === before && readCell(t.data.stage, 0) === 'Doing', 'no other cell changed')
  applyPatch(d, moveCard(t, { id: 'k', name: 'B', kind: 'kanban', by: 'stage' }, 1, null)! as never)
  ok(readCell(t.data.stage, 1) === null, 'dragging to the no-value lane clears it')
}

console.log('\ncalendar months')
{
  const t = tasks()
  const m = calendarMonth(t, { id: 'c', name: 'Cal', kind: 'calendar', by: 'due' }, getOf(t), 2026, 10)!
  ok(m.weeks[0][0] === null && m.weeks[0][3] === '2026-10-01', 'October 2026 starts on a Thursday, Monday-first')
  ok(m.weeks.every((w) => w.length === 7) && m.weeks.flat().filter(Boolean).length === 31, 'whole weeks, 31 days')
  ok(J(titles(t, m.byDay.get('2026-10-05') ?? [])) === '["Write","Plan"]', 'two records on the 5th')
  ok(!m.byDay.has('2026-11-02'), 'November\'s record is not in October')
  ok(J(titles(t, m.undated)) === '["Rest"]', 'the undated record is listed beside the month, never lost')
  const d = { sheets: [tasks()] } as unknown as DashDoc
  const tt = d.sheets[0] as TableSheet
  applyPatch(d, moveToDay(tt, { id: 'c', name: 'C', kind: 'calendar', by: 'due' }, 4, '2026-10-20')! as never)
  ok(readCell(tt.data.due, 4) === '2026-10-20', 'dropping a record on a day writes that date')
  ok(moveToDay(tt, { id: 'c', name: 'C', kind: 'calendar', by: 'due' }, 4, '20/10/2026') === null, 'a day that is not ISO is refused')
}

console.log('\ngallery cards')
{
  const t = tasks()
  const cards = galleryCards(t, { id: 'g', name: 'Gal', kind: 'gallery', cover: 'pic', hidden: ['due'] }, getOf(t))
  ok(cards[0].title === 'Write' && cards[0].cover === 'img-write', 'title from the first shown column, cover from the attachment')
  ok(cards[2].cover === 'img-ship', 'a multi-image attachment covers with its first')
  ok(J(cards[0].fields.map((f) => f.name)) === '["Stage","Points"]', 'hidden and cover columns are not repeated as fields')
  ok(!('cover' in cards[1]), 'no attachment, no cover')
}

console.log('\nthe UI layer: lanes from a list, defaults, the write, the active view')
{
  // the starter's Stage column: a TEXT column whose categories are a list validation
  const t = tasks()
  const stage = t.columns[1] as unknown as Record<string, unknown>
  delete stage.options
  stage.type = 'text'
  stage.validate = { kind: 'list', list: ['Todo', 'Doing', 'Done', { x: 1 }], on: 'warn' }
  ok(J(laneOptions(t.columns[1])) === '["Todo","Doing","Done"]', 'a list validation declares the lanes; a non-text entry is dropped')
  const lanes = kanbanLanes(t, { id: 'k', name: 'K', kind: 'kanban', by: 'stage' }, getOf(t))!
  ok(J(lanes.map((l) => l.label)) === '["Todo","Doing","Done","Blocked",""]', 'declared lanes first, in order, even when empty-able; others after; no-value last')
  ok(defaultBy(t, 'kanban') === 'stage', 'a new kanban stacks by the declared category column')
  ok(defaultBy(t, 'calendar') === 'due', 'a new calendar uses the first date column')
  stage.validate = undefined
  ok(defaultBy(t, 'kanban') === 'stage', 'with no list, the first text column after the title')
  const bare = { ...tasks(), columns: [{ id: 'n', name: 'N', type: 'number' }] } as unknown as TableSheet
  ok(defaultBy(bare, 'kanban') === null && defaultBy(bare, 'calendar') === null, 'nothing to stack or date by: null, never a guess')

  // the write: one setSheetProps, additive, and gone when empty
  const d = { sheets: [tasks()] } as unknown as DashDoc
  const tt = d.sheets[0] as TableSheet
  const v1 = { id: 'g1', name: 'Mine', kind: 'grid', filter: [{ col: 'pts', pred: { op: 'greater', v: 2 } }], future: { keep: true } } as unknown as TableView
  const p1 = writeViews(tt, [v1], { view: 'g1' })
  ok(p1.op === 'setSheetProps' && !p1.drop, 'creating a view is one setSheetProps')
  applySheetProps(tt, p1)
  ok(readViews(tt).length === 1 && tt.view === 'g1', 'the view and the default view are written')
  ok(J((readViews(tt)[0] as Record<string, unknown>).future) === '{"keep":true}', 'a field this build does not know rides along')
  const p2 = writeViews(tt, [])
  ok(J(p2.drop) === '["tableViews","view"]', 'deleting the last view DROPS both keys')
  const inv = applySheetProps(tt, p2).inverse
  ok(!('tableViews' in tt) && !('view' in tt), 'so the table saves as it did before views existed')
  applySheetProps(tt, inv)
  ok(readViews(tt).length === 1 && tt.view === 'g1', 'and the inverse puts both back (one undo step)')
  ;(tt as Record<string, unknown>).tableViews = [null, 7, { id: 'x' }, { id: 'ok', name: 'Ok', kind: 'mystery' }]
  ok(J(readViews(tt).map((v) => v.id)) === '["ok"]', 'readViews skips malformed entries from a hostile file')

  // the active view is the reader's; a saved grid view hides on top of the sheet
  // (each sheet gets its own id: the choice is seeded on the FIRST read of a sheet)
  const h0 = { ...tasks(), id: 'tasks-noview' }
  ;(h0.columns[2] as Record<string, unknown>).hidden = true
  h0.tableViews = [{ id: 'gv', name: 'G', kind: 'grid', hidden: ['pts'] }]
  ok(J([...hiddenSet(h0)]) === '["due"]', 'with no active view only the sheet\'s own hidden columns hide')
  const h = tasks()
  ;(h.columns[2] as Record<string, unknown>).hidden = true
  h.tableViews = [{ id: 'gv', name: 'G', kind: 'grid', hidden: ['pts'] }, { id: 'kv', name: 'K', kind: 'kanban', by: 'stage', hidden: ['title'] }]
  h.view = 'gv'
  ok(activeViewId(h) === 'gv' && J([...hiddenSet(h)].sort()) === '["due","pts"]', 'the file\'s default view seeds the active one, and its hidden fields hide')
  setActiveView(h.id, 'kv')
  ok(J([...hiddenSet(h)]) === '["due"]', 'a board\'s hidden fields are its cards\' business, not the grid\'s')
  // a collaborator's write moves what the FILE opens on, never this reader's screen
  setActiveView(h.id, 'gv')
  h.tableViews = [...h.tableViews, { id: 'vpeer', name: 'Peer', kind: 'kanban', by: 'stage' }]
  h.view = 'vpeer'
  ok(activeViewId(h) === 'gv', 'a peer creating a view and making it the file\'s default does not switch this reader')
  const fresh = { ...tasks(), id: 'tasks-peer', view: 'gv', tableViews: [{ id: 'gv', name: 'G', kind: 'grid' }] } as TableSheet
  seedActiveViews([fresh])
  fresh.tableViews = [...fresh.tableViews!, { id: 'vpeer', name: 'Peer', kind: 'kanban', by: 'stage' }]
  fresh.view = 'vpeer'
  ok(activeViewId(fresh) === 'gv', 'a sheet seeded at boot but not yet looked at still opens on the file\'s view, not a peer\'s later one')
  const untouched = { ...tasks(), id: 'tasks-none', tableViews: [{ id: 'gv', name: 'G', kind: 'grid' }] } as TableSheet
  seedActiveViews([untouched])
  untouched.view = 'gv'
  ok(activeViewId(untouched) === '', 'a file that opened on the plain grid stays there when a peer sets the default view')
  setActiveView(h.id, 'gone')
  ok(activeViewId(h) === '', 'a view that has been deleted falls back to the plain grid')
  setActiveView(h.id, '')

  // a hostile view: filter and sort that are not lists, or hold junk
  const bad = { id: 'b', name: 'B', kind: 'grid', filter: { col: 'pts' }, sort: 'pts' } as unknown as TableView
  ok(viewState(tasks(), bad).filters.length === 0 && viewState(tasks(), bad).sorts.length === 0, 'a filter or sort that is not a list is ignored, not thrown on')
  const junk = { id: 'j', name: 'J', kind: 'grid', filter: [null, { col: 'pts' }, { col: 'pts', pred: { op: 'greater', v: 2 } }], sort: [7, { col: 'pts', dir: 'sideways' }] } as unknown as TableView
  const js = viewState(tasks(), junk)
  ok(js.filters.length === 1 && J(js.sorts) === '[{"col":"pts","dir":"asc"}]', 'junk entries are skipped and a bad direction reads as ascending')

  // moving a timed record keeps its time
  const c = tasks()
  ;(c.data.due as { v: unknown[] }).v[0] = '2026-10-05T14:30'
  const mv = moveToDay(c, { id: 'c', name: 'C', kind: 'calendar', by: 'due' }, 0, '2026-10-09', '2026-10-05T14:30') as { v: unknown[] }
  ok(J(mv.v) === '["2026-10-09T14:30"]', 'a 14:30 record dropped on another day stays at 14:30')

  // a drag names its RECORD by rid, so rows moving under it do not retarget it
  const r = tasks()
  r.rids = [[9, 1], [1, 5]]
  ok(ridAt(r, 2) === 2 && rowOfRid(r, 2) === 2 && rowOfRid(r, 9) === 0, 'rid and row position round-trip across runs')
  ok(rowOfRid(r, 99) === -1 && ridAt(r, 6) === -1, 'a gone record and a row past the end both read as -1')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
