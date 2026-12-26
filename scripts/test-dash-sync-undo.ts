#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// UNDO AND TYPE CHANGES IN A LIVE WORKBOOK LEAVE EVERYBODY WITH THE SAME ONE.
//
//   node scripts/test-dash-sync-undo.ts
//
// The convergence rig filters an undo the way it thinks the app does; the app's
// store applied every patch of one, whether or not its target was still there.
// These go through the real Store and SyncSession, two windows of one computer.

import { Win, local, settle, sharedBook, until } from './lib/dash-live-room.ts'
local.tabs = true

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const T = 't'
async function pair(): Promise<[any, any]> {
  const b = await sharedBook(); b.collab.on = false
  const A = new Win(b), B = new Win(b); await settle(20)
  return [A, B]
}
const t = (w: any) => w.doc.sheets.find((s: any) => s.id === T)
const vals = (w: any, c: string) => { const d = t(w)?.data[c]; return d ? (d.enc === 'dict' ? d.idx.map((i: any) => (i == null ? null : d.dict[i])) : d.v) : undefined }
async function check(name: string, prep: (A: any, B: any) => void, then: (A: any, B: any) => void, also?: (A: any, B: any) => boolean) {
  const [A, B] = await pair()
  let threw = ''
  prep(A, B); await settle(20)
  try { then(A, B) } catch (e) { threw = String((e as Error).message) }
  await until(() => A.see() === B.see(), 400)
  const same = A.see() === B.see(), extra = also ? also(A, B) : true
  A.set('A1', 'and on'); await until(() => B.cell('A1') === 'and on', 400)
  ok(!threw && same && extra && B.cell('A1') === 'and on', `${name}${threw ? ` — it threw: ${threw}` : !same ? ' — the two differ' : !extra ? ' — not what was meant' : ''}`)
  for (const w of [A, B]) w.session.transports.forEach((x: any) => x.close())
}

console.log('undoing what somebody else has since deleted')
await check('a column rename, the column gone', (A) => A.commit({ op: 'setColumn', sheet: T, col: 'b', patch: { name: 'Renamed' } }),
  (A, B) => { B.commit({ op: 'removeColumn', sheet: T, col: 'b' }); void A }, () => true)
{
  const [A, B] = await pair()
  A.commit([{ op: 'setCells', sheet: T, col: 'c', rids: [1], v: ['mine'] }, { op: 'setColumn', sheet: T, col: 'b', patch: { name: 'Renamed' } }]); await settle(20)
  B.commit({ op: 'removeColumn', sheet: T, col: 'b' }); await settle(20)
  let threw = ''
  try { A.store.undo() } catch (e) { threw = String((e as Error).message) }
  await settle(30)
  // (dash-collab.md §6.4, 2026-12-24: never part of a step. Until then the other half was undone.)
  ok(!threw && A.see() === B.see() && vals(A, 'c')[0] === 'mine' && !A.store.canRedo, `half of an undo has nowhere to go: none of it is done, for both ${threw}`)
  try { A.store.redo() } catch (e) { threw = String((e as Error).message) }
  await settle(30)
  ok(!threw && A.see() === B.see() && vals(B, 'c')[0] === 'mine', `and there is nothing to redo ${threw}`)
}
{
  const [A, B] = await pair()
  A.commit({ op: 'setOverrides', sheet: T, keys: ['b:2'], v: [{ v: 99, why: 'corrected' }] }); await settle(20)
  B.commit({ op: 'deleteRows', sheet: T, rids: [2] }); await settle(20)
  A.store.undo(); await settle(30)
  ok(A.see() === B.see(), 'a correction on a row that is gone')
}
{
  const [A, B] = await pair()
  A.commit({ op: 'reorderSheets', order: ['t', 'g'] }); await settle(20)
  B.commit({ op: 'setSheet', id: 'n', sheet: { id: 'n', name: 'N', kind: 'canvas', cells: {} } }); await settle(20)
  let threw = ''
  try { A.store.undo() } catch (e) { threw = String((e as Error).message) }
  await settle(30)
  ok(!threw && A.see() === B.see(), `an order of tabs, with a tab added since ${threw}`)
}

console.log('\nwhat goes with a column, and comes back with it')
await check('deleting a column that holds a correction, and undoing it', (A) => A.commit({ op: 'setOverrides', sheet: T, keys: ['b:2'], v: [{ v: 99, why: 'corrected' }] }),
  (A) => { A.commit({ op: 'removeColumn', sheet: T, col: 'b' }); A.store.undo() }, (A, B) => t(B).cells?.['b:2']?.v === 99 && t(A).cells?.['b:2']?.v === 99)
await check('undoing an added column that was corrected since', (A) => A.commit({ op: 'addColumn', sheet: T, column: { id: 'z', name: 'Z', type: 'text' }, data: { enc: 'raw', v: ['1', '2', '3', '4'] } }),
  (A, B) => { B.commit({ op: 'setOverrides', sheet: T, keys: ['z:1'], v: [{ v: 'x', why: 'w' }] }); void A })
{
  const [A, B] = await pair()
  A.commit({ op: 'addColumn', sheet: T, column: { id: 'z', name: 'Z', type: 'text' }, data: { enc: 'raw', v: ['1', '2', '3', '4'] } }); await settle(20)
  B.commit({ op: 'setOverrides', sheet: T, keys: ['z:1'], v: [{ v: 'x', why: 'w' }] }); await settle(20)
  A.store.undo(); await settle(20)
  // (the same: what somebody else has written is not taken away)
  ok(A.see() === B.see() && t(A).cells?.['z:1']?.v === 'x' && vals(A, 'z')?.length === 4, 'the other’s correction stays, and so does the column, for both')
  A.store.redo(); await settle(20)
  ok(A.see() === B.see() && t(B).cells?.['z:1']?.v === 'x', 'and there is nothing to redo')
}
await check('undoing a deleted row that held a correction', (A) => A.commit({ op: 'setOverrides', sheet: T, keys: ['b:2'], v: [{ v: 99, bold: true }] }),
  (A) => { A.commit({ op: 'deleteRows', sheet: T, rids: [2] }); A.store.undo() }, (_A, B) => t(B).cells?.['b:2']?.bold === true)

console.log('\nchanging a column’s type converts its values for everybody')
await check('text to number', (A) => A.commit({ op: 'setCells', sheet: T, col: 'c', rids: [1, 2, 3, 4], v: ['10', '20', '', '4.5'] }),
  (A) => A.commit({ op: 'setColumn', sheet: T, col: 'c', patch: { type: 'number' } }), (A, B) => vals(B, 'c').join() === '10,20,,4.5' && typeof vals(B, 'c')[0] === 'number' && typeof vals(A, 'c')[0] === 'number')
await check('and undoing it', (A) => { A.commit({ op: 'setCells', sheet: T, col: 'c', rids: [1, 2, 3, 4], v: ['10', '20', '30', '4.5'] }); A.commit({ op: 'setColumn', sheet: T, col: 'c', patch: { type: 'number' } }) },
  (A) => A.store.undo(), (_A, B) => typeof vals(B, 'c')[0] === 'string')
{
  const [A, B] = await pair()
  A.commit({ op: 'setCells', sheet: T, col: 'c', rids: [1, 2, 3, 4], v: ['10', '20', '30', '4.5'] }); A.commit({ op: 'setColumn', sheet: T, col: 'c', patch: { type: 'number' } }); await settle(20)
  B.commit({ op: 'deleteRows', sheet: T, rids: [1] }); await settle(20)
  A.store.undo(); await settle(20)
  ok(A.see() === B.see() && vals(A, 'c').join() === '20,30,4.5', `undoing it after a row was deleted keeps every value beside its own row (${vals(A, 'c').join()})`)
}
{
  const [A, B] = await pair()
  let threw = ''
  try { A.commit({ op: 'setColumn', sheet: T, col: 'c', patch: { type: 'number' } }) } catch (e) { threw = String((e as Error).message) }
  await settle(20)
  ok(/cannot be read/.test(threw) && A.see() === B.see() && t(B).columns.find((c: any) => c.id === 'c').type === 'text', 'a type the values do not fit is refused, and nobody else is told of it')
  A.set('A1', 'next'); await settle(20)
  ok(B.cell('A1') === 'next', 'and the next edit still arrives')
}

console.log('\na column made wider by what was typed (store.ts `widening`)')
{
  const [A, B] = await pair(), asked: string[] = [], w = (x: any, c = 'C'): unknown => x.doc.sheets.find((q: any) => q.id === 'g').cols?.[c] ?? null
  const own = (n: string, x: any) => { x.store.widening = (l: any[]) => { asked.push(n); return l.some((q) => q.op === 'setCanvasCells' && q.cells.C1?.v) ? [{ op: 'setCanvasSizes', sheet: 'g', cols: { C: 140 }, fits: true }] : [] } }
  own('A', A); own('B', B)
  A.set('C1', 'day'); await settle(30); ok(w(A) === 140 && w(B) === 140 && asked.join() === 'A', `only the window that types is asked, and both have the width (${asked})`)
  A.store.undo(); await settle(30); ok(!A.cell('C1') && w(A) === null && !B.cell('C1') && w(B) === null && asked.join() === 'A', 'one undo takes back both, for both')
  A.store.redo(); await settle(30); ok(B.cell('C1') === 'day' && w(B) === 140 && asked.join() === 'A', 'and redo brings both')
  B.commit({ op: 'setCanvasSizes', sheet: 'g', cols: { C: 220 } }); await settle(30); A.store.undo(); await settle(30)
  ok(!A.cell('C1') && !B.cell('C1') && w(A) === 220 && w(B) === 220 && A.see() === B.see(), `somebody has set the width since: the text is taken back, their width stays (${A.cell('C1')}, ${w(A)}, ${w(B)})`)
  const cw = (x: any): unknown => t(x).columns.find((c: any) => c.id === 'b').w ?? null, first = vals(A, 'b')[0]
  A.store.widening = (l: any[]) => (l.some((q) => q.op === 'setCells') ? [{ op: 'setColumn', sheet: T, col: 'b', patch: { w: 160 }, fits: true }] : [])
  A.commit({ op: 'setCells', sheet: T, col: 'b', rids: [1], v: [77] }); await settle(30); A.store.undo(); await settle(30); ok(vals(B, 'b')[0] === first && cw(B) === null, 'the same in a dataset')
  A.store.redo(); await settle(30); ok(vals(B, 'b')[0] === 77 && cw(B) === 160, 'and redo'); B.commit({ op: 'setColumn', sheet: T, col: 'b', patch: { w: 300 } }); await settle(30); A.store.undo(); await settle(30)
  ok(vals(A, 'b')[0] === first && vals(B, 'b')[0] === first && cw(A) === 300 && A.see() === B.see(), `and somebody's own width stays there (${vals(A, 'b')[0]}, ${cw(A)})`)
  for (const x of [A, B]) x.session.transports.forEach((q: any) => q.close())
}

console.log('\none commit that writes a cell twice')
await check('a value and then back, in a spreadsheet', () => {}, (A) => A.commit([{ op: 'setCanvasCells', sheet: 'g', cells: { A1: { v: 'x' } } }, { op: 'setCanvasCells', sheet: 'g', cells: { A1: { v: 'base' } } }]), (_A, B) => B.cell('A1') === 'base')

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
