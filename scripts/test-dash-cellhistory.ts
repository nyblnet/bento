#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash cell history + Show changes — the decisions (dash/src/cellhistory.ts).
//
//   node scripts/test-dash-cellhistory.ts     (Node ≥ 23.6 strips types natively)
//
// WHAT THIS PROVES.
//
//   1. THE TIMELINE. A cell diffed across a synthetic autosave timeline gives
//      each DISTINCT value once, oldest first, stamped with the first snapshot
//      that recorded it; repeats collapse; a snapshot without the sheet says
//      nothing (it is not read as "empty"); an unreadable snapshot is skipped;
//      a formula whose cached result moved is NOT an edit.
//   2. PRIOR VALUES. The newest snapshot usually equals the cell now and is
//      the present, not the past; a leading empty state is kept.
//   3. WHO. The real CRDT engine (sync/crdt.ts) stamps the cell register with
//      the writer's actor; on a peer that received the op, the register maps
//      to that peer's PRESENCE name; on the writer it maps to "you"; with the
//      peer gone it maps to "someone not here" — never to a name nobody live
//      is announcing. Concurrent writes converge on ONE attributed writer on
//      both replicas, and it is the writer whose value both replicas show.
//   2b. AS ENTERED. Every value is shown the way the formula bar shows it —
//      50%, $300.50, a typed date — because the number format is part of
//      what was typed; and a retyped entry that changes only that (500% over
//      5) is a step, while a display-only format change (decimals) is not.
//   4. SHOW CHANGES. Value and formula edits, cleared cells and new sheets are
//      marked; presentation-only edits and recalculated formula results are not.
//
// Every assertion that something is FOUND has a control that something else
// is NOT, so a function returning everything cannot pass.

import { registerHooks } from 'node:module'
import type { VersionLike } from '../dash/src/cellhistory.ts'
import type { Patch } from '../dash/src/store.ts'
import type { DashDoc, CanvasCell } from '../dash/src/model.ts'

// cellhistory.ts shows values through cellprops.ts's `enteredForm`, and
// cellprops.ts imports its stylesheet — Vite's job, not Node's. The same stub
// test-dash-cellprops.ts uses.
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})
const {
  cellTimeline, priorValues, contentOf, sameContent, shownContent, cellRegister, writerOf, changedCells,
  countChanges, parseVersions,
} = await import('../dash/src/cellhistory.ts')
const { DashSync } = await import('../dash/src/sync/crdt.ts')
const { applyPatch } = await import('../dash/src/store.ts')
const { coerceInput, enteredForm } = await import('../dash/src/cellprops.ts')

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => {
  checks++
  if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`)
}

const doc = (cells: Record<string, CanvasCell>, extra: Record<string, unknown> = {}): DashDoc => ({
  format: 'bento/dash', version: 1, docId: 'doc-h', title: 'History rig',
  sheets: [
    { id: 's1', name: 'Data', kind: 'table', rids: [[1, 1]], columns: [{ id: 'a', name: 'A', type: 'text' }],
      data: { a: { enc: 'raw', v: ['x'] } }, steps: [] },
    { id: 'c1', name: 'Sheet1', kind: 'canvas', cells },
  ],
  ...extra,
} as unknown as DashDoc)

const snap = (at: number, d: unknown): VersionLike => ({ at, json: typeof d === 'string' ? d : JSON.stringify(d) })

// ---- 1. the timeline ----------------------------------------------------------
console.log('the timeline of one cell…')
{
  const versions: VersionLike[] = [
    // NEWEST FIRST, as listVersions returns them — the function must sort
    snap(700, doc({ B2: { v: 'four' } })),
    snap(600, doc({ B2: { v: 'four' }, C3: { v: 1 } })),
    snap(500, '{not json'),
    snap(400, doc({ B2: { v: 'three', bold: true } })),
    snap(300, { format: 'bento/dash', sheets: [] }),            // no such sheet then
    snap(250, doc({ B2: { v: 'two' } })),
    snap(200, doc({ B2: { v: 'one' } })),
    snap(150, doc({ B2: { v: 'one' } })),
    snap(100, doc({})),
  ]
  const tl = cellTimeline(versions, 'c1', 'B2')
  const vals = tl.map((e) => (e.cell ? e.cell.v : null))
  ok(JSON.stringify(vals) === JSON.stringify([null, 'one', 'two', 'three', 'four']),
    `distinct states oldest first, repeats collapsed: ${JSON.stringify(vals)}`)
  ok(JSON.stringify(tl.map((e) => e.at)) === JSON.stringify([100, 150, 250, 400, 600]),
    `each stamped with the FIRST snapshot that recorded it: ${JSON.stringify(tl.map((e) => e.at))}`)
  ok(!tl.some((e) => e.at === 300), 'a snapshot without the sheet is skipped, not read as an empty cell')
  ok(!tl.some((e) => e.at === 500), 'an unreadable snapshot is skipped, not guessed')

  const prior = priorValues(tl, contentOf({ v: 'four' }))
  ok(JSON.stringify(prior.map((e) => e.cell?.v ?? null)) === JSON.stringify(['three', 'two', 'one', null]),
    `prior values newest first, the present dropped, the empty start kept: ${JSON.stringify(prior.map((e) => e.cell?.v ?? null))}`)
  const priorIfAhead = priorValues(tl, contentOf({ v: 'five' }))
  ok(priorIfAhead[0]?.cell?.v === 'four' && priorIfAhead.length === 5,
    'CONTROL: when the cell has moved on since the last snapshot, that snapshot IS the past')

  ok(cellTimeline(versions, 'c1', 'Z9').length === 1 && cellTimeline(versions, 'c1', 'Z9')[0].cell === null,
    'CONTROL: a cell nobody touched has one state, empty')
  ok(cellTimeline(versions, 's1', 'B2').length === 0, 'a DATASET sheet id is not read as a spreadsheet')
  ok(cellTimeline(parseVersions(versions), 'c1', 'B2').length === 5, 'pre-parsed versions give the same timeline')

  // formula: cached result moves, formula unchanged → no step; formula changes → step
  const fv = [
    snap(1, doc({ A1: { f: '=B1*2', v: 2 } })),
    snap(2, doc({ A1: { f: '=B1*2', v: 4 } })),
    snap(3, doc({ A1: { f: '=B1*3', v: 6 } })),
  ]
  const ft = cellTimeline(fv, 'c1', 'A1')
  ok(ft.length === 2 && ft[0].cell?.f === '=B1*2' && ft[1].cell?.f === '=B1*3',
    `a recalculated result is not an edit; a new formula is (${ft.map((e) => e.cell?.f).join(' → ')})`)

  // prototype keys in an untrusted snapshot do not read as cells
  const proto = cellTimeline([snap(1, doc({}))], 'c1', '__proto__')
  ok(proto.length === 1 && proto[0].cell === null, 'an inherited key (__proto__) is never a cell')
}

// ---- 2. content equality -------------------------------------------------------
console.log('what counts as the same content…')
ok(sameContent(contentOf({ v: 1, bold: true }), contentOf({ v: 1, color: '#f00' })), 'presentation is not content')
ok(!sameContent(contentOf({ v: 1 }), contentOf({ v: '1' })), 'CONTROL: the number 1 and the text "1" differ')
ok(contentOf({ v: '' }) === null && contentOf({ bold: true }) === null, 'an empty or style-only cell has no content')

// ---- 2b. shown as ENTERED, format and all (review finding: `contentOf` dropped
// `format`, so 50% showed as 0.5 and a typed date as '2026-03-04) ---------------
console.log('values are shown the way the formula bar shows them…')
{
  const typed = (s: string): CanvasCell => coerceInput({}, s) as CanvasCell
  for (const s of ['50%', '$300.50', '2026-03-04', 'x', '12', "'12"]) {
    const cell = typed(s)
    const bar = enteredForm(cell)
    const hist = shownContent(contentOf(cell))
    ok(hist === bar, `typed ${JSON.stringify(s)}: history shows ${JSON.stringify(hist)}, the formula bar ${JSON.stringify(bar)}`)
  }
  ok(shownContent(contentOf(typed('50%'))) === '50%', 'CONTROL: 50% is shown as 50%, not 0.5')
  ok(!shownContent(contentOf(typed('2026-03-04'))).startsWith("'"), 'a typed date is not shown as forced text')
  ok(shownContent(contentOf({ v: '2026-03-04' })) === "'2026-03-04",
    'CONTROL: the same string WITHOUT the date format is text and keeps its apostrophe')
  // a retyped entry that only changes the format IS a change
  ok(!sameContent(contentOf(typed('50%')), contentOf(typed('0.5'))), '50% then 0.5 is a change (same stored 0.5)')
  ok(!sameContent(contentOf(typed('500%')), contentOf({ v: 5 })), '500% over a plain 5 is a change (same stored 5)')
  ok(sameContent(contentOf({ v: 0.5 }), contentOf({ v: 0.5, format: '0.00' })),
    'CONTROL: two decimals on 0.5 changes how it looks, not what was entered — not a change')
  ok(contentOf({ format: '0%' }) === null, 'a format alone, with no value, is still an empty cell')

  const tl = cellTimeline([
    snap(1, doc({ A1: typed('0.5') })),
    snap(2, doc({ A1: typed('50%') })),
    snap(3, doc({ A1: { ...typed('50%'), bold: true } })),
    snap(4, doc({ A1: typed('$300.50') })),
    snap(5, doc({ A1: typed('2026-03-04') })),
  ], 'c1', 'A1')
  const shown = priorValues(tl, contentOf(typed('x'))).map((e) => shownContent(e.cell))
  ok(JSON.stringify(shown) === JSON.stringify(['2026-03-04', '$300.50', '50%', '0.5']),
    `the timeline lists each entry as typed, newest first: ${JSON.stringify(shown)}`)
  const m = changedCells(doc({ A1: typed('5'), A2: typed('0.5') }), doc({ A1: typed('500%'), A2: { v: 0.5, format: '0.00' } }))
  ok(JSON.stringify([...(m.get('c1') ?? [])]) === JSON.stringify(['A1']),
    `Show changes marks 5 → 500% and not a decimals change: ${JSON.stringify([...(m.get('c1') ?? [])])}`)
}

// ---- 3. who: the real engine's registers ----------------------------------------
console.log('who last wrote it, from the CRDT register…')
{
  const A = { doc: doc({ B2: { v: 'base' } }), state: new DashSync('actorA') }
  const B = { doc: doc({ B2: { v: 'base' } }), state: new DashSync('actorB') }
  A.state.adopt(A.doc); B.state.adopt(B.doc)
  const write = (r: typeof A, v: string) => {
    const p = { op: 'setCanvasCells', sheet: 'c1', cells: { B2: { v } } } as unknown as Patch
    const ops = r.state.local(r.doc, [p])
    applyPatch(r.doc, p)
    r.state.settle(r.doc)
    return ops
  }
  ok(cellRegister(A.state.regs, 'c1', 'B2') === undefined,
    'a cell that came with the file has no register — nobody is named for it')
  const opsA = write(A, 'from A')
  B.state.apply(B.doc, opsA)
  const peersOnB = [{ actor: 'actorA', name: 'Ada', color: '#123456' }]
  const onB = writerOf(cellRegister(B.state.regs, 'c1', 'B2'), 'actorB', peersOnB)
  ok(onB?.kind === 'peer' && onB.name === 'Ada', `on the receiving peer the writer is the live peer's name (${JSON.stringify(onB)})`)
  const onA = writerOf(cellRegister(A.state.regs, 'c1', 'B2'), 'actorA', [{ actor: 'actorB', name: 'Bo', color: '' }])
  ok(onA?.kind === 'you', `on the writer's own tab it is "you" (${JSON.stringify(onA)})`)
  const gone = writerOf(cellRegister(B.state.regs, 'c1', 'B2'), 'actorB', [])
  ok(gone?.kind === 'gone', 'with the peer gone the writer is "someone not here", never a remembered name')
  ok(cellRegister(B.state.regs, 'c1', 'C3') === undefined, 'CONTROL: an untouched cell has no writer')

  // style-only write claims the presentation register, not the value one
  const before = cellRegister(B.state.regs, 'c1', 'B2')
  const sp = { op: 'setCanvasCells', sheet: 'c1', cells: { B2: { v: 'from A', bold: true } } } as unknown as Patch
  A.state.apply(A.doc, B.state.local(B.doc, [sp])); applyPatch(B.doc, sp); B.state.settle(B.doc)
  ok(JSON.stringify(cellRegister(B.state.regs, 'c1', 'B2')) === JSON.stringify(before),
    'bolding a cell does not make the bolder its last writer')

  // concurrent writes: both replicas converge on one value AND one attributed writer
  const oa = write(A, 'A wins?')
  const ob = write(B, 'B wins?')
  A.state.apply(A.doc, ob); B.state.apply(B.doc, oa)
  const cellA = (A.doc.sheets[1] as { cells: Record<string, CanvasCell> }).cells.B2?.v
  const cellB = (B.doc.sheets[1] as { cells: Record<string, CanvasCell> }).cells.B2?.v
  const rA = cellRegister(A.state.regs, 'c1', 'B2'), rB = cellRegister(B.state.regs, 'c1', 'B2')
  ok(cellA === cellB, `concurrent writes converge on one value (${cellA} / ${cellB})`)
  ok(JSON.stringify(rA) === JSON.stringify(rB), `…and on one register (${JSON.stringify(rA)} / ${JSON.stringify(rB)})`)
  ok((rA?.[1] === 'actorA' ? 'A wins?' : 'B wins?') === cellA, 'the attributed writer is the one whose value is shown')

  ok(cellRegister({ ['s\u001fc1']: { 'g\u001fB2': 'junk' as never } }, 'c1', 'B2') === undefined,
    'a malformed register (from a saved file) names nobody')
}

// ---- 4. show changes -------------------------------------------------------------
console.log('show changes against a kept version…')
{
  const then = JSON.parse(JSON.stringify(doc({
    A1: { v: 1 }, A2: { v: 'same' }, A3: { v: 2 }, A4: { f: '=A1*2', v: 2 }, A5: { v: 'gone' }, A6: { v: 5 },
  })))
  const now = doc({
    A1: { v: 9 }, A2: { v: 'same', bold: true }, A3: { v: 2 }, A4: { f: '=A1*2', v: 18 }, A6: { f: '=A1' , v: 9 }, B1: { v: 'new' },
  })
  ;(now.sheets as unknown[]).push({ id: 'c2', name: 'New', kind: 'canvas', cells: { A1: { v: 'x' } } })
  const m = changedCells(then, now)
  const c1 = [...(m.get('c1') ?? [])].sort()
  ok(JSON.stringify(c1) === JSON.stringify(['A1', 'A5', 'A6', 'B1']),
    `value edit, cleared cell, formula replacing a value and a new cell are marked: ${JSON.stringify(c1)}`)
  ok(!c1.includes('A2') && !c1.includes('A4') && !c1.includes('A3'),
    'CONTROL: a style-only edit, a recalculated formula and an untouched cell are not')
  ok(JSON.stringify([...(m.get('c2') ?? [])]) === JSON.stringify(['A1']), 'a sheet added since the version marks its cells')
  ok(!m.has('s1'), 'dataset sheets are not compared')
  ok(countChanges(m) === 5, `the count is across sheets (${countChanges(m)})`)
  ok(countChanges(changedCells(then, JSON.parse(JSON.stringify(then)))) === 0, 'CONTROL: the version against itself marks nothing')
  ok(countChanges(changedCells(null, now)) === 7, 'an unreadable version marks every non-empty cell rather than throwing')
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
