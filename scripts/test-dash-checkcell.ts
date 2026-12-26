#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CHECKBOXES AND DROPDOWN CHIPS IN CELLS (dash/src/checkcell.ts) — the value
// semantics and the file, with the browser half in
// scripts/test-dash-checkcell-browser.mjs.
//
//   node scripts/test-dash-checkcell.ts     (Node ≥ 23.6 strips types natively)
//
// WHAT THIS PROVES, and why each is invisible without it:
//
//   1. A CHECKBOX IS A BOOLEAN. Formulas see TRUE/FALSE — `=COUNTIF(A1:A4,TRUE)`
//      counts the ticks — because the value IS the boolean and `check` is only
//      the face. A checkbox stored as its own value type would look identical
//      and count zero.
//   2. INSERT NEVER DESTROYS DATA. A blank becomes FALSE (Sheets), a boolean
//      keeps its value, text keeps its text; removing the checkbox keeps the
//      value. Formatting on the cell survives both ways.
//   3. TOGGLE IS ONE UNDO STEP and follows the mixed-selection rule: any
//      unticked → all ticked; all ticked → all unticked. Formula cells are
//      never overwritten by a toggle.
//   4. THE FORMAT IS ADDITIVE. `check` survives parseDoc, survives an older
//      build's cell writer (`coerceInput` spreads the rest of the cell), and
//      two replicas that race a toggle against a removal CONVERGE.
//   4b. DELETE UNTICKS. Clearing a checkbox writes FALSE (Google Sheets), so
//      a box drawn empty is a FALSE that `=COUNTIF(…,FALSE)` counts — a blank
//      under an empty box would draw one thing and count another.
//   4c. A DATASET TICK OWNED BY A PER-CELL FORMULA OR VALUE IS READ-ONLY. A
//      toggle there would rewrite the hidden data column under it and change
//      nothing on screen.
//   5. ON SCREEN: role="checkbox" + aria-checked on both kinds (a spreadsheet
//      checkbox, a dataset Yes/No column), and a list-validated value draws
//      as a chip whose colour index comes from the option's position — never
//      from the document.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) {
      return { format: 'module', source: 'export {}', shortCircuit: true }
    }
    return next(url, context)
  },
})

const { installDom } = await import('./lib/dash-dom.ts')
const dom = installDom()

const { checkboxCells, toggleCells, checkState, chipIndex, isCheckCell, settleCheck, CHECK_CAP } =
  await import('../dash/src/checkcell.ts')
const { Grid } = await import('../dash/src/grid.ts')
const { Store, readCell } = await import('../dash/src/store.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { coerceInput } = await import('../dash/src/cellprops.ts')
const { DashSync, committable } = await import('../dash/src/sync/crdt.ts')
const { applyPatch } = await import('../dash/src/store.ts')
const { ACTIONS, actionApplies } = await import('../dash/src/tabs.ts')

import type { CanvasSheet, DashDoc, TableSheet } from '../dash/src/model.ts'
import type { Patch } from '../dash/src/store.ts'

let failures = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

function canvasDoc(cells: Record<string, unknown>, extra: Record<string, unknown> = {}): DashDoc {
  const r = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'ck1', title: 'Tasks',
    sheets: [{ id: 'cv1', name: 'Tasks', kind: 'canvas', cells, ...extra }],
  }))
  if (!r.ok) throw new Error('fixture would not parse')
  return r.doc
}

function mount(doc: DashDoc, sheetId: string) {
  const host = dom.doc.createElement('div')
  dom.doc.body.appendChild(host)
  const store = new Store(doc)
  const grid = new Grid({ el: host as never, store, sheetId })
  const scroll = host.querySelector('.dg-scroll')!
  scroll.clientHeight = 600
  scroll.clientWidth = 900
  grid.paint()
  return { grid, store, host, html: () => { grid.paint(); return host.innerHTML as string } }
}

const shown = (host: { querySelector(s: string): { text?: string } | null }, a1: string): string =>
  (host.querySelector(`[data-key="${a1}"] .dg-v`) as { text?: string } | null)?.text ?? '(not painted)'

const sheetOf = (store: { doc: DashDoc }) => store.doc.sheets[0] as CanvasSheet

// ============================================================ INSERT
console.log('\nInsert ▸ Checkbox never destroys data')
{
  const s = { cells: { A1: { v: true }, A2: { v: 'note', bold: true }, A4: { v: false } } } as Pick<CanvasSheet, 'cells'>
  const on = checkboxCells(s, ['A1', 'A2', 'A3', 'A4'])
  ok(on.A3?.v === false && on.A3?.check === true, 'a blank cell becomes FALSE with a box (Sheets: COUNTIF(…,FALSE) counts it)')
  ok(on.A1?.v === true && on.A1?.check === true, 'a TRUE keeps its tick')
  ok(on.A2?.v === 'note' && on.A2?.bold === true && on.A2?.check === true,
    'text keeps its text and its formatting — the box never overwrites what somebody typed')
  const applied = { cells: { ...s.cells, ...on } } as Pick<CanvasSheet, 'cells'>
  const off = checkboxCells(applied, ['A1', 'A2', 'A3', 'A4'])
  ok(off.A1?.v === true && !('check' in (off.A1 ?? {})), 'pressed again, the box goes and TRUE stays a value')
  ok(off.A2?.v === 'note' && off.A2?.bold === true, 'and the text cell is back as it was')
  ok(checkboxCells(applied, ['A1'], true).A1 === undefined, 'asking for a box where there is one writes nothing')
  const f = checkboxCells({ cells: { B1: { f: '=1>0' } } }, ['B1'])
  ok(f.B1?.f === '=1>0' && f.B1?.v === undefined, 'a formula cell keeps its formula and gets no stored FALSE')
  const many = Array.from({ length: CHECK_CAP + 50 }, (_, i) => `C${i + 1}`)
  ok(Object.keys(checkboxCells({ cells: {} }, many)).length === CHECK_CAP, `one insert is capped at ${CHECK_CAP} cells`)
}

// ============================================================ TOGGLE
console.log('\ntoggling follows the mixed-selection rule')
{
  const s = { cells: {
    A1: { v: true, check: true }, A2: { v: false, check: true }, A3: { check: true },
    A4: { f: '=TRUE()', check: true }, A5: { v: 'x', check: true }, A6: { v: false },
  } } as Pick<CanvasSheet, 'cells'>
  const all = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']
  const t1 = toggleCells(s, all)
  ok(Object.keys(t1).sort().join() === 'A1,A2,A3', 'only stored checkboxes holding a boolean or blank toggle')
  ok(t1.A1?.v === true && t1.A2?.v === true && t1.A3?.v === true, 'any unticked in the selection → all ticked')
  const t2 = toggleCells({ cells: { ...s.cells, ...t1 } }, all)
  ok(t2.A1?.v === false && t2.A2?.v === false && t2.A3?.v === false, 'all ticked → all unticked')
  ok(Object.keys(toggleCells(s, ['A6'])).length === 0, 'a plain FALSE that is not a checkbox does not toggle')
  ok(checkState('x') === null && checkState(null) === false && checkState(true) === true,
    'a non-boolean draws as itself; blank draws unticked')
}

// ============================================================ FORMULAS SEE BOOLEANS
console.log('\nformulas see TRUE/FALSE (Excel/Sheets semantics)')
{
  const doc = canvasDoc({
    A1: { v: true, check: true }, A2: { v: false, check: true }, A3: { v: true, check: true }, A4: { v: false, check: true },
    B1: { f: '=COUNTIF(A1:A4,TRUE)' }, B2: { f: '=COUNTIF(A1:A4,FALSE)' }, B3: { f: '=AND(A1,A3)' },
    B4: { f: '=IF(A2,"done","todo")' },
  })
  const m = mount(doc, 'cv1')
  ok(shown(m.host, 'B1') === '2', `=COUNTIF(A1:A4,TRUE) counts the ticks: ${shown(m.host, 'B1')}`)
  ok(shown(m.host, 'B2') === '2', `=COUNTIF(A1:A4,FALSE) counts the empty boxes: ${shown(m.host, 'B2')}`)
  ok(/TRUE/i.test(shown(m.host, 'B3')) || shown(m.host, 'B3') === '✓', `=AND over two ticks is TRUE: ${shown(m.host, 'B3')}`)
  ok(shown(m.host, 'B4') === 'todo', `=IF reads an unticked box as FALSE: ${shown(m.host, 'B4')}`)

  // on screen
  const html = m.html()
  ok((html.match(/role="checkbox"/g) ?? []).length === 4, 'four checkboxes painted, role="checkbox"')
  ok((html.match(/aria-checked="true"/g) ?? []).length === 2, 'two of them aria-checked="true"')

  // Space on the cursor cell toggles it; one undo step each
  m.grid.sel.moveTo(1, 0) // A2
  ok(m.grid.typeInto(' ') === true, 'Space on a checkbox is claimed — it toggles rather than typing')
  ok(sheetOf(m.store).cells.A2?.v === true, 'A2 is now TRUE')
  m.grid.paint()
  ok(shown(m.host, 'B1') === '3', `and the COUNTIF over it updated: ${shown(m.host, 'B1')}`)
  m.store.undo()
  ok(sheetOf(m.store).cells.A2?.v === false && sheetOf(m.store).cells.A2?.check === true,
    'one ⌘Z undoes exactly one toggle, and the box stays')

  // a range with mixed state → all ticked
  m.grid.sel.moveTo(0, 0)
  m.grid.sel.extendTo(3, 0)
  m.grid.typeInto(' ')
  const c = sheetOf(m.store).cells
  ok([c.A1, c.A2, c.A3, c.A4].every((x) => x?.v === true), 'Space over a mixed range ticks them all')

  // Space on a non-checkbox cell still types
  m.grid.sel.moveTo(9, 3)
  ok(m.grid.typeInto(' ') === true && sheetOf(m.store).cells.D10 === undefined,
    'Space on a plain cell opens the editor as before, writing nothing yet')
}

// ============================================================ DELETE UNTICKS
console.log('\nDelete on a checkbox unticks it, and COUNTIF agrees with the boxes')
{
  ok(settleCheck({ check: true })?.v === false, 'a blank checkbox settles to FALSE')
  ok(settleCheck({ check: true, v: true })?.v === true, 'a ticked one is left alone')
  ok(settleCheck({ check: true, f: '=TRUE' })?.v === undefined, 'a formula checkbox gets no stored value')
  ok(settleCheck({ bold: true })?.v === undefined && settleCheck(null) === null, 'a plain cell and a delete are untouched')
  const doc = canvasDoc({
    A1: { v: true, check: true }, A2: { v: false, check: true }, A3: { v: true, check: true },
    C1: { f: '=COUNTIF(A1:A3,FALSE)' },
  })
  const m = mount(doc, 'cv1')
  ok(shown(m.host, 'C1') === '1', `before: one empty box counted: ${shown(m.host, 'C1')}`)
  m.grid.sel.moveTo(0, 0)
  m.grid.clearSelection()
  const a1 = sheetOf(m.store).cells.A1
  ok(a1?.check === true && a1?.v === false, `Delete leaves the box holding FALSE: ${JSON.stringify(a1)}`)
  m.grid.paint()
  ok(shown(m.host, 'C1') === '2', `and =COUNTIF(…,FALSE) counts both empty boxes: ${shown(m.host, 'C1')}`)
  m.store.undo()
  ok(sheetOf(m.store).cells.A1?.v === true, 'one ⌘Z ticks it again')
}

// ============================================================ INSERT THROUGH THE GRID
console.log('\nthe grid command, and undo')
{
  const doc = canvasDoc({ A1: { v: 'Task' }, B2: { v: true } })
  const m = mount(doc, 'cv1')
  m.grid.sel.moveTo(1, 1)
  m.grid.sel.extendTo(3, 1)  // B2:B4
  const before = JSON.stringify(sheetOf(m.store).cells)
  m.grid.setCheckboxes()
  const c = sheetOf(m.store).cells
  ok(c.B2?.check === true && c.B2?.v === true && c.B3?.v === false && c.B4?.v === false,
    'setCheckboxes turns B2:B4 into boxes: TRUE kept, blanks FALSE')
  ok(m.grid.cursorIsCheckbox(), 'and the panel switch reads the cursor as a checkbox')
  m.store.undo()
  ok(JSON.stringify(sheetOf(m.store).cells) === before, 'one ⌘Z takes the whole insert back, byte for byte')
}

// ============================================================ THE FILE
console.log('\nthe format is additive')
{
  const doc = canvasDoc({ A1: { v: true, check: true, bold: true, futureField: 7 } })
  const a1 = (doc.sheets[0] as CanvasSheet).cells.A1
  ok(isCheckCell(a1) && a1.futureField === 7, 'parseDoc keeps `check` and fields this build does not know')
  const again = parseDoc(JSON.stringify(doc))
  ok(again.ok && isCheckCell((again.doc.sheets[0] as CanvasSheet).cells.A1), 'and a save/re-open keeps it')
  // An OLDER build writes a cell through coerceInput, which spreads the rest.
  const typed = coerceInput(a1, 'false')
  ok(typed?.v === false && typed?.check === true, 'a cell rewritten by the shared writer (what an older build runs) keeps the box')
  ok(isCheckCell({ check: 'yes' } as never) === false, 'a `check` that is not exactly true is not a checkbox (untrusted file)')
}

// ============================================================ CONVERGENCE
console.log('\ntwo replicas race a toggle against a removal and converge')
{
  const base = (): DashDoc => canvasDoc({ A1: { v: false, check: true } })
  class R {
    doc = base()
    s: InstanceType<typeof DashSync>
    constructor(id: string) { this.s = new DashSync(id); this.s.adopt(this.doc) }
    commit(ps: Patch[]) {
      const list = ps.filter((p) => committable(this.doc, p))
      const ops = this.s.local(this.doc, list)
      for (const p of list) applyPatch(this.doc, p)
      this.s.settle(this.doc)
      return ops
    }
  }
  const A = new R('A')
  const B = new R('B')
  const oa = A.commit([{ op: 'setCanvasCells', sheet: 'cv1', cells: toggleCells(A.doc.sheets[0] as CanvasSheet, ['A1']) }])
  const ob = B.commit([{ op: 'setCanvasCells', sheet: 'cv1', cells: checkboxCells(B.doc.sheets[0] as CanvasSheet, ['A1'], false) }])
  A.s.apply(A.doc, ob)
  B.s.apply(B.doc, oa)
  const fa = JSON.stringify((A.doc.sheets[0] as CanvasSheet).cells)
  const fb = JSON.stringify((B.doc.sheets[0] as CanvasSheet).cells)
  ok(fa === fb, `toggle vs remove converged (one register, last writer wins): ${fa}`)
  const fmtA = new R('C')
  const fmtB = new R('D')
  const o1 = fmtA.commit([{ op: 'setCanvasCells', sheet: 'cv1', cells: toggleCells(fmtA.doc.sheets[0] as CanvasSheet, ['A1']) }])
  const o2 = fmtB.commit([{ op: 'setCanvasCells', sheet: 'cv1', cells: { A1: { v: false, check: true, bold: true } } }])
  fmtA.s.apply(fmtA.doc, o2)
  fmtB.s.apply(fmtB.doc, o1)
  const ca = (fmtA.doc.sheets[0] as CanvasSheet).cells.A1
  const cb = (fmtB.doc.sheets[0] as CanvasSheet).cells.A1
  const sorted = (x: unknown) => JSON.stringify(Object.entries(x ?? {}).sort())
  ok(sorted(ca) === sorted(cb) && ca?.v === true && ca?.check === true && ca?.bold === true,
    `a toggle and a bold on the same box both survive: ${JSON.stringify(ca)}`)
}

// ============================================================ DATASET YES/NO
console.log('\na dataset Yes/No column draws and toggles as checkboxes')
{
  const doc: DashDoc = JSON.parse(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd1', title: 'T',
    sheets: [{
      id: 'sh1', name: 'Todo', kind: 'table', rids: [[1, 3]],
      columns: [{ id: 'task', name: 'Task', type: 'text' }, { id: 'done', name: 'Done', type: 'bool' }],
      data: { task: { enc: 'raw', v: ['a', 'b', 'c'] }, done: { enc: 'raw', v: [true, false, null] } },
      steps: [],
    } as TableSheet],
  }))
  const m = mount(doc, 'sh1')
  const html = m.html()
  ok((html.match(/role="checkbox"/g) ?? []).length === 3, 'three rows, three checkboxes in the Done column')
  ok((html.match(/aria-checked="true"/g) ?? []).length === 1, 'one of them ticked')
  m.grid.sel.moveTo(1, 1)
  ok(m.grid.typeInto(' ') === true, 'Space on a Yes/No cell toggles')
  ok(readCell((m.store.doc.sheets[0] as TableSheet).data.done, 1) === true, 'row b is now done, as a boolean')
  m.grid.sel.moveTo(0, 0)
  ok(m.grid.typeInto(' ') === true && readCell((m.store.doc.sheets[0] as TableSheet).data.task, 0) === 'a',
    'Space on a text column still starts an entry')
}

// ============================================================ DATASET OVERRIDES
console.log('\na dataset tick owned by a per-cell formula or value is not toggled')
{
  const doc: DashDoc = JSON.parse(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd2', title: 'T',
    sheets: [{
      id: 'sh1', name: 'Todo', kind: 'table', rids: [[1, 3]],
      columns: [{ id: 'name', name: 'Name', type: 'text' }, { id: 'done', name: 'Done', type: 'bool' }],
      data: { name: { enc: 'raw', v: ['a', 'b', 'c'] }, done: { enc: 'raw', v: [true, false, false] } },
      cells: { 'done:1': { f: '=TRUE' }, 'done:2': { v: true } },
      steps: [],
    } as TableSheet],
  }))
  const m = mount(doc, 'sh1')
  const html = m.html()
  ok((html.match(/aria-readonly="true"/g) ?? []).length === 2, 'the formula tick and the stored-value tick draw read-only')
  const data = () => JSON.stringify((m.store.doc.sheets[0] as TableSheet).data.done)
  const before = data()
  m.grid.sel.moveTo(0, 1)
  ok(m.grid.typeInto(' ') === true, 'Space on the formula cell is claimed (it opens the editor, as on any formula cell)')
  ok(data() === before && !m.store.canUndo, `the data column under the formula is unchanged, no undo step: ${data()}`)
  ok(m.grid.toggleChecks([{ row: 1, col: 1 }]) === false && data() === before,
    'a click on the stored-value tick writes nothing either')
  ok(m.grid.toggleChecks([{ row: 2, col: 1 }]) === true && readCell((m.store.doc.sheets[0] as TableSheet).data.done, 2) === true,
    'a plain stored tick in the same column still toggles')
}

// ============================================================ CHIPS
console.log('\ndropdown chips')
{
  const rule = { kind: 'list' as const, list: ['Open', 'Won', 'Lost'], on: 'warn' as const }
  ok(chipIndex(rule, 'Won') === 1 && chipIndex(rule, ' lost ') === 2, 'the colour is the option index, matched as the rule matches')
  ok(chipIndex(rule, 'Pending') === null && chipIndex(rule, '') === null, 'no chip for a value outside the list, or a blank')
  const nine = { kind: 'list' as const, list: Array.from({ length: 10 }, (_, i) => `o${i}`) }
  ok(chipIndex(nine, 'o9') === 1, 'the palette is fixed and wraps — never a colour out of the document')
  const doc = canvasDoc({ B1: { v: 'Won' }, B2: { v: 'Nope' } }, { validations: [{ ref: 'B1:B3', rule }] })
  const m = mount(doc, 'cv1')
  const html = m.html()
  ok(/<span class="dv-chip" data-dv-c="1">Won<\/span>/.test(html), 'B1 paints a chip with colour 1')
  ok((html.match(/dv-chip/g) ?? []).length === 1, 'B2 (not in the list) and B3 (blank) paint no chip')
  ok(m.grid.openCursorDropdown() === false, 'Alt+↓ on a cell with no list does nothing (A1)')
}

// ============================================================ THE TOOLBAR GATE
console.log('\nInsert ▸ Checkbox is a spreadsheet action, with a reason on a dataset')
{
  ok(actionApplies('checkbox', 'canvas') && !actionApplies('checkbox', 'table'), 'enabled on a spreadsheet, disabled on a dataset')
  const rule = ACTIONS.checkbox
  ok(rule.on !== 'workbook' && /Yes\/No/.test(rule.why('table')), 'and the dataset tooltip says where its checkboxes are')
}

console.log(failures ? `\n${failures} FAILED` : '\ndash checkcell: all checks passed')
process.exit(failures ? 1 : 0)
