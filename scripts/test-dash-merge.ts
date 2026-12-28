#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash MERGED CELLS — the model half (dash/src/merge.ts).
//
//   node scripts/test-dash-merge.ts
//
// WHAT IS HELD HERE, each against Excel's own behaviour:
//
//   READING       `merges` is validated on every read and never repaired: bad
//                 entries are skipped, an overlap keeps the EARLIER entry (so
//                 every replica agrees), a one-cell merge is no merge.
//   MERGING       Merge & Centre / Across / Cells as patches: the upper-left
//                 value survives, the others are discarded (and COUNTED, so
//                 the caller asks first — Excel's warning), an empty anchor
//                 takes the first value in reading order, Merge & Centre
//                 centres, merging over merges re-merges, and entries this
//                 build cannot read are carried through a write verbatim.
//   UNDO          apply-then-undo leaves the document byte-identical, the
//                 `merges` key included (absent before → absent after).
//   FORMULAS      a reference to a covered, non-anchor cell reads EMPTY —
//                 whatever a peer or an import left stored there (Excel).
//   SPILL         an array result may not land on a merge (#SPILL!, Excel).
//   ⌘-CLICK       Unmerge over several ranges touches only what each range
//                 touches, never the box around them.
//   SHIFT         `shiftMerges` — rows/columns inserted or deleted move,
//                 grow, shrink or drop merges by Excel's rules.
//   XLSX          `<mergeCells>` written and read back (xlsx.ts codec).
//   ADDITIVITY    the file this build writes opens in the REAL previous build
//                 (git archive of the commit this feature branched from), is
//                 edited there, and saved back with `merges` intact — the
//                 format promise of docs/PLATFORM.md §3.
//
// Sync convergence of `merges` lives in scripts/test-dash-canvassync.ts, with
// the rest of the spreadsheet kind's convergence rows.

import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'
import { shallowFetch } from './lib/ci-fetch.mjs'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const {
  cutsMerge, expandBox, isHiddenByMerge, mergeAt, mergeRef, mergesOf, parseMergeRef,
  planMerge, planUnmerge, readMerge, shiftMerges,
} = await import('../dash/src/merge.ts')
const xlsx = await import('../dash/src/xlsx.ts')
const { mergeCellsXml, mergesFromXlsx } = xlsx
const { applyPatch } = await import('../dash/src/store.ts')
const { cellKey, recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts')
const { parseDoc } = await import('../dash/src/model.ts')
type CanvasSheet = import('../dash/src/model.ts').CanvasSheet
type DashDoc = import('../dash/src/model.ts').DashDoc
type Patch = import('../dash/src/store.ts').Patch

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const J = (v: unknown) => JSON.stringify(v)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const sheetOf = (cells: Record<string, unknown>, merges?: unknown[]): CanvasSheet =>
  ({ id: 's', name: 'S', kind: 'canvas', cells, ...(merges ? { merges } : {}) }) as unknown as CanvasSheet
const docOf = (...sheets: CanvasSheet[]): DashDoc =>
  ({ format: 'bento/dash', version: 1, docId: 'merge-rig', title: 'M', created: 'x', modified: 'x', sheets }) as unknown as DashDoc

/** Commit patches the way the store does, returning the inverse list to undo. */
function commit(doc: DashDoc, patches: Patch[]): Patch[] {
  const inv: Patch[] = []
  for (const p of patches) inv.unshift(applyPatch(doc, clone(p)).inverse)
  return inv
}

// ---------------------------------------------------------------- reading
console.log('reading')
ok(J(readMerge({ r0: 1, c0: 1, r1: 2, c1: 3 })) === J({ r0: 1, c0: 1, r1: 2, c1: 3 }), 'a well-formed entry reads')
ok(readMerge({ r0: 1, c0: 1, r1: 1, c1: 1 }) === null, 'a one-cell merge merges nothing')
ok(readMerge({ r0: 2, c0: 1, r1: 1, c1: 3 }) === null, 'an inverted range is not a merge')
ok(readMerge({ r0: -1, c0: 0, r1: 1, c1: 1 }) === null && readMerge({ r0: 0.5, c0: 0, r1: 1, c1: 1 }) === null,
  'negative and fractional indices are refused')
ok(readMerge({ r0: 0, c0: 0, r1: 1_048_576, c1: 1 }) === null && readMerge({ r0: 0, c0: 0, r1: 1, c1: 16_384 }) === null,
  'past Excel’s grid is refused')
ok(readMerge('A1:B2') === null && readMerge(null) === null && readMerge([0, 0, 1, 1]) === null, 'other shapes are not merges')
{
  const s = sheetOf({}, [
    { r0: 0, c0: 0, r1: 1, c1: 1 }, { r0: 1, c0: 1, r1: 3, c1: 3 }, 'junk', { r0: 5, c0: 0, r1: 5, c1: 4, future: 1 },
  ])
  const ms = mergesOf(s)
  ok(J(ms) === J([{ r0: 0, c0: 0, r1: 1, c1: 1 }, { r0: 5, c0: 0, r1: 5, c1: 4 }]),
    `an overlap keeps the EARLIER entry, junk is skipped (${J(ms)})`)
  ok(mergesOf(s) === ms, 'reads are cached by the array’s identity')
  ok(J(s.merges) === J([{ r0: 0, c0: 0, r1: 1, c1: 1 }, { r0: 1, c0: 1, r1: 3, c1: 3 }, 'junk', { r0: 5, c0: 0, r1: 5, c1: 4, future: 1 }]),
    'reading never repairs the document')
  ok(mergeAt(ms, 1, 1)?.r0 === 0 && mergeAt(ms, 2, 2) === null, 'mergeAt finds the cover, not the overlapped loser')
  ok(!isHiddenByMerge(ms, 0, 0) && isHiddenByMerge(ms, 0, 1) && isHiddenByMerge(ms, 5, 4) && !isHiddenByMerge(ms, 6, 0),
    'the anchor is not hidden; every other covered cell is')
  ok(mergesOf(sheetOf({})).length === 0 && mergesOf(null).length === 0 && mergesOf(sheetOf({}, 'x' as never)).length === 0,
    'no merges, or a non-array, reads as none')
}
{
  // C1:E2, then A2:B4 — which the box only reaches after taking in the first
  const ms = mergesOf(sheetOf({}, [{ r0: 0, c0: 2, r1: 1, c1: 4 }, { r0: 1, c0: 0, r1: 3, c1: 1 }]))
  ok(J(expandBox(ms, { top: 0, left: 0, bottom: 0, right: 2 })) === J({ top: 0, left: 0, bottom: 3, right: 4 }),
    'a box touching part of a merge takes all of it — and the merges THAT touches (Excel’s selection)')
  ok(cutsMerge(ms, { top: 0, left: 3, bottom: 0, right: 3 }) && !cutsMerge(ms, { top: 0, left: 2, bottom: 1, right: 4 }),
    'cutsMerge: a box splitting a merge, not one containing it')
  ok(mergeRef({ r0: 1, c0: 1, r1: 2, c1: 3 }) === 'B2:D3', 'mergeRef spells B2:D3')
  ok(J(parseMergeRef('$D$3:B2')) === J({ r0: 1, c0: 1, r1: 2, c1: 3 }) && parseMergeRef('B2') === null && parseMergeRef('B2:B2') === null,
    'parseMergeRef reads either corner order and $, and refuses a single cell')
}

// ---------------------------------------------------------------- merging
console.log('\nmerging')
{
  // B2 'Title' bold, C2 'x', B3 1, C3 =B3+1, D3 3 — merge & centre B2:D3
  const s = sheetOf({ B2: { v: 'Title', bold: true }, C2: { v: 'x', color: '#ff0000' }, B3: { v: 1 }, C3: { f: '=B3+1' }, D3: { v: 3 } })
  const plan = planMerge(s, { top: 1, left: 1, bottom: 2, right: 3 }, 'center')!
  ok(plan.discards === 4, `four values would be discarded (${plan.discards}) — the caller asks first`)
  const doc = docOf(clone(s))
  const before = J(doc)
  const inv = commit(doc, plan.patches)
  const after = doc.sheets[0] as CanvasSheet
  ok(J(after.merges) === J([{ r0: 1, c0: 1, r1: 2, c1: 3 }]), `the merge is recorded (${J(after.merges)})`)
  ok(J(after.cells.B2) === J({ v: 'Title', bold: true, align: 'center' }), `the upper-left value survives, centred (${J(after.cells.B2)})`)
  ok(J(after.cells.C2) === J({ color: '#ff0000' }) && !after.cells.B3 && !after.cells.C3 && !after.cells.D3,
    `the rest lose their values (formulas too) and keep their formatting (${J(after.cells.C2)})`)
  commit(doc, inv)
  ok(J(doc) === before, 'undo leaves the document byte-identical, `merges` key and all')
}
{
  // An EMPTY anchor takes the first value in reading order, with its format.
  const s = sheetOf({ C2: { v: 1200, format: '$#,##0' } })
  const plan = planMerge(s, { top: 1, left: 1, bottom: 1, right: 3 }, 'cells')!
  ok(plan.discards === 0, 'one value in the range: nothing is discarded, so nothing to ask')
  const doc = docOf(clone(s))
  commit(doc, plan.patches)
  const c = (doc.sheets[0] as CanvasSheet).cells
  ok(J(c.B2) === J({ v: 1200, format: '$#,##0' }) && !('v' in (c.C2 ?? {})), `the only value moves into the anchor, format with it (${J(c)})`)
  ok(c.B2?.align === undefined, 'Merge cells does not centre')
}
{
  // Merge Across: one merge per row; across one column it does nothing.
  const s = sheetOf({ A1: { v: 'a' }, B1: { v: 'b' }, A2: { v: 'c' } })
  const plan = planMerge(s, { top: 0, left: 0, bottom: 2, right: 2 }, 'across')!
  ok(J(plan.made) === J([{ r0: 0, c0: 0, r1: 0, c1: 2 }, { r0: 1, c0: 0, r1: 1, c1: 2 }, { r0: 2, c0: 0, r1: 2, c1: 2 }]),
    `Merge across makes one merge per row (${J(plan.made)})`)
  ok(plan.discards === 1, 'and discards per row: only B1 goes')
  ok(planMerge(s, { top: 0, left: 1, bottom: 4, right: 1 }, 'across') === null, 'across a single column it does nothing')
  ok(planMerge(s, { top: 3, left: 3, bottom: 3, right: 3 }, 'center') === null, 'a single cell does nothing')
}
{
  // Merging over existing merges re-merges; an unreadable entry rides through.
  const s = sheetOf({}, [{ r0: 0, c0: 0, r1: 0, c1: 1 }, { future: 'kept' }, { r0: 9, c0: 0, r1: 9, c1: 1, note: 'x' }])
  const plan = planMerge(s, { top: 0, left: 1, bottom: 2, right: 2 }, 'cells')!
  const p = plan.patches.find((x) => x.op === 'setSheetProps') as { props: { merges: unknown[] } }
  ok(J(p.props.merges) === J([{ future: 'kept' }, { r0: 9, c0: 0, r1: 9, c1: 1, note: 'x' }, { r0: 0, c0: 0, r1: 2, c1: 2 }]),
    `the touched merge is absorbed (box grew to A1:C3); other entries — unknown fields, unreadable ones — are kept verbatim (${J(p.props.merges)})`)
}
{
  const s = sheetOf({ B2: { v: 1 } }, [{ r0: 1, c0: 1, r1: 2, c1: 2 }, { r0: 5, c0: 5, r1: 5, c1: 6 }])
  const one = planUnmerge(s, { top: 2, left: 2, bottom: 2, right: 2 }) as { op: string; props: { merges: unknown[] } }
  ok(J(one.props.merges) === J([{ r0: 5, c0: 5, r1: 5, c1: 6 }]), 'Unmerge removes the merge the selection touches, only that one')
  ok(planUnmerge(s, { top: 0, left: 0, bottom: 0, right: 0 }) === null, 'Unmerge with no merge touched does nothing')
  const doc = docOf(clone(sheetOf({ B2: { v: 1 } }, [{ r0: 1, c0: 1, r1: 2, c1: 2 }])))
  const before = J(doc)
  const inv = commit(doc, [planUnmerge(doc.sheets[0] as CanvasSheet, { top: 1, left: 1, bottom: 2, right: 2 })!])
  ok(!('merges' in doc.sheets[0]), 'unmerging the last merge DROPS the key, rather than leaving `merges: []`')
  commit(doc, inv)
  ok(J(doc) === before, 'and undo puts it back byte-identical')
}

// ---------------------------------------------------------------- formulas
console.log('\nformulas')
{
  // B2:C3 merged; C3 still holds 99 (a peer's write, or an import). Excel reads
  // every covered cell other than the anchor as empty.
  const s = sheetOf({
    B2: { v: 10 }, C3: { v: 99 }, C2: { v: 5 },
    E1: { f: '=C3+1' }, E2: { f: '=ISBLANK(C3)' }, E3: { f: '=SUM(B2:C3)' }, E4: { f: '=COUNTA(B2:C3)' }, E5: { f: '=B2' },
  }, [{ r0: 1, c0: 1, r1: 2, c1: 2 }])
  const v = recalcWorkbook(workbookSources(docOf(s))).get('s')!.values
  const at = (a1: string) => { const m = /^([A-Z]+)(\d+)$/.exec(a1)!; return v.get(cellKey(Number(m[2]) - 1, m[1].charCodeAt(0) - 65)) }
  ok(at('E1') === 1, `=C3+1 reads covered C3 as empty → 1 (got ${J(at('E1'))})`)
  ok(at('E2') === true, `=ISBLANK(C3) is TRUE (got ${J(at('E2'))})`)
  ok(at('E3') === 10, `=SUM(B2:C3) sees the anchor only → 10 (got ${J(at('E3'))})`)
  ok(at('E4') === 1, `=COUNTA(B2:C3) counts the anchor only → 1 (got ${J(at('E4'))})`)
  ok(at('E5') === 10, `=B2 reads the anchor (got ${J(at('E5'))})`)
  const un = recalcWorkbook(workbookSources(docOf(sheetOf(s.cells)))).get('s')!.values
  ok(un.get(cellKey(0, 4)) === 100, 'without the merge the same cell reads 99 again — the rule is the merge, not the data')
}

{
  // SPILL INTO A MERGE. Excel: "Spill range has merged cell" — #SPILL!, never a
  // write through it. The probe that found it: =F1:F3 in A1 with A2:B3 merged
  // spilled 2 into the anchor and 3 into covered A3, which =A3 then read.
  const s = sheetOf({
    F1: { v: 1 }, F2: { v: 2 }, F3: { v: 3 }, A1: { f: '=F1:F3' }, D1: { f: '=A3' },
    H1: { f: '=F1:F2' }, H5: { v: 'x' }, K1: { f: '=SUM(F1:F3)' },
  }, [{ r0: 1, c0: 0, r1: 2, c1: 1 }, { r0: 0, c0: 7, r1: 0, c1: 8 }, { r0: 0, c0: 10, r1: 1, c1: 10 }])
  const v = recalcWorkbook(workbookSources(docOf(s))).get('s')!.values
  const err = (x: unknown) => (x as { code?: string } | null)?.code ?? (typeof x === 'string' ? x : J(x))
  ok(err(v.get(cellKey(0, 0))) === '#SPILL!', `=F1:F3 over the merge A2:B3 is #SPILL! (got ${J(v.get(cellKey(0, 0)))})`)
  ok(!v.has(cellKey(1, 0)) && !v.has(cellKey(2, 0)), 'and nothing is written into the merge — not the anchor A2, not covered A3')
  ok(v.get(cellKey(0, 3)) === null || v.get(cellKey(0, 3)) === undefined || v.get(cellKey(0, 3)) === 0,
    `=A3 still reads covered A3 as empty (got ${J(v.get(cellKey(0, 3)))})`)
  ok(err(v.get(cellKey(0, 7))) === '#SPILL!', `an array formula IN a merged anchor (H1 of H1:I1) cannot spill out of it (got ${J(v.get(cellKey(0, 7)))})`)
  ok(v.get(cellKey(0, 10)) === 6, `a one-cell result in a merged anchor (K1 of K1:K2) is fine (got ${J(v.get(cellKey(0, 10)))})`)
  const un = recalcWorkbook(workbookSources(docOf(sheetOf(s.cells)))).get('s')!.values
  ok(un.get(cellKey(1, 0)) === 2 && un.get(cellKey(2, 0)) === 3, 'without the merges the same formula spills, so the rule is the merge')
}

// ---------------------------------------------------------------- unmerge per range
console.log('\nunmerge, ⌘-click ranges')
{
  const s = sheetOf({}, [{ r0: 0, c0: 0, r1: 0, c1: 1 }, { r0: 2, c0: 2, r1: 3, c1: 3 }, { r0: 6, c0: 0, r1: 6, c1: 2 }])
  const p = planUnmerge(s, [{ top: 0, left: 0, bottom: 0, right: 0 }, { top: 6, left: 2, bottom: 6, right: 2 }])
  ok(p !== null && p.op === 'setSheetProps' && J((p as { props: { merges?: unknown } }).props.merges) === J([{ r0: 2, c0: 2, r1: 3, c1: 3 }]),
    `A1 and C7 ⌘-selected unmerge A1:B1 and A7:C7 only — C3:D4, between them, stays (${J(p)})`)
}

// ---------------------------------------------------------------- rows/cols shift
console.log('\nrows and columns inserted or deleted (shiftMerges)')
{
  const B2D3 = { r0: 1, c0: 1, r1: 2, c1: 3 }
  const sh = (axis: 'row' | 'col', at: number, n: number, list: unknown[] = [B2D3]) => J(shiftMerges(list, axis, at, n))
  ok(sh('row', 0, 1) === J([{ r0: 2, c0: 1, r1: 3, c1: 3 }]), 'a row inserted above B2:D3 moves it to B3:D4 — with its anchor’s value')
  ok(sh('row', 1, 1) === J([{ r0: 2, c0: 1, r1: 3, c1: 3 }]), 'a row inserted AT its first row shifts it whole')
  ok(sh('row', 2, 2) === J([{ r0: 1, c0: 1, r1: 4, c1: 3 }]), 'two rows inserted inside it grow it to B2:D5 (Excel)')
  ok(sh('row', 3, 1) === 'null', 'a row inserted below it changes nothing (null)')
  ok(sh('col', 0, 1) === J([{ r0: 1, c0: 2, r1: 2, c1: 4 }]), 'a column inserted at A moves it to C2:E3')
  ok(sh('col', 2, -1) === J([{ r0: 1, c0: 1, r1: 2, c1: 2 }]), 'deleting column C shrinks it to B2:C3')
  ok(sh('row', 0, -1) === J([{ r0: 0, c0: 1, r1: 1, c1: 3 }]), 'deleting row 1 moves it up to B1:D2')
  ok(sh('row', 1, -2) === J([]), 'deleting both its rows removes it')
  ok(sh('col', 1, -2, [B2D3, { r0: 5, c0: 1, r1: 5, c1: 2 }]) === J([{ r0: 1, c0: 1, r1: 2, c1: 1 }]),
    'deleting columns B:C leaves B2:B3 of the first and drops B6:C6 entirely')
  ok(sh('row', 2, -1, [{ r0: 1, c0: 0, r1: 2, c1: 0 }]) === J([]), 'shrunk to one cell, a merge is no merge — gone')
  ok(sh('row', 0, 1, [{ ...B2D3, future: 'kept' }, { r0: 'junk' }]) === J([{ r0: 2, c0: 1, r1: 3, c1: 3, future: 'kept' }, { r0: 'junk' }]),
    'unknown fields ride along and an unreadable entry is kept verbatim')
}

// ---------------------------------------------------------------- xlsx
console.log('\nxlsx <mergeCells> codec')
{
  const xml = mergeCellsXml(sheetOf({}, [{ r0: 0, c0: 0, r1: 0, c1: 2 }, { r0: 1, c0: 1, r1: 2, c1: 3 }, { r0: 0, c0: 1, r1: 0, c1: 1 }]))
  ok(xml === '<mergeCells count="2"><mergeCell ref="A1:C1"/><mergeCell ref="B2:D3"/></mergeCells>',
    `export writes each valid merge once, as Excel spells it (${xml})`)
  ok(mergeCellsXml(sheetOf({})) === '', 'no merges, no element — an empty <mergeCells> is one Excel repairs')
  const read = xlsx._internals.readSheetCells(`<worksheet><sheetData/>${xml}</worksheet>`, []).merges
  const back = mergesFromXlsx(read)
  ok(J(back) === J([{ r0: 0, c0: 0, r1: 0, c1: 2 }, { r0: 1, c0: 1, r1: 2, c1: 3 }]), `and import reads it back to the same merges (${J(back)})`)
  ok(J(mergesFromXlsx(['$B$2:$C$3', 'C3:D4', 'Z9', 'nonsense', 'E1:E2'])) === J([{ r0: 1, c0: 1, r1: 2, c1: 2 }, { r0: 0, c0: 4, r1: 1, c1: 4 }]),
    'import tolerates $, drops a one-cell ref, junk, and an overlap (the earlier entry wins)')
}

// ---------------------------------------------------------------- additivity
console.log('\nadditivity: this build')
const FILE = docOf(sheetOf(
  { B2: { v: 'Title', align: 'center' }, A5: { v: 1 } },
  [{ r0: 1, c0: 1, r1: 2, c1: 3 }, { r0: 7, c0: 0, r1: 7, c1: 5, future: { kept: true } }],
))
{
  const r = parseDoc(J(FILE))
  ok(r.ok === true, 'a file with merges parses')
  if (r.ok) ok(J((r.doc.sheets[0] as CanvasSheet).merges) === J((FILE.sheets[0] as CanvasSheet).merges), 'and keeps them exactly, unknown fields included')
}

// The REAL previous build: the commit this feature branched from, which has
// never heard of `merges`. Opened, edited (a cell, a rename) and saved there.
const ROOT = resolve(import.meta.dirname, '..')
const OLD = '2fffc69df1bbd25415813eef452e0ec7d082498f'
const git = (...a: string[]) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const has = (ref: string) => { try { git('cat-file', '-e', `${ref}^{commit}`); return true } catch { return false } }
console.log(`\nadditivity: the previous build (main@${OLD.slice(0, 8)})`)
if (!has(OLD)) {
  // (other rigs fetch at the same moment, and git lets one of them do it at a time: `shallow.lock`. Three tries, and then it is a failure
  // all the same)
  for (let n = 1; n <= 3 && !has(OLD); n++) {
    try {
      const why = shallowFetch(ROOT, ['origin', OLD])
      if (why) { console.log(`  (not in this clone and not fetched: ${why}. Run: git fetch origin ${OLD})`); break }
    } catch (e) {
      console.log(`  (fetch ${n} of 3 failed: ${String((e as Error).message).split('\n')[0]})`)
      if (n < 3) await new Promise((r) => setTimeout(r, n * 3000))
    }
  }
}
ok(has(OLD), `the old code is here to test against (${OLD.slice(0, 8)}) — a rig that cannot find it proves nothing, so this is a failure, not a skip`)
if (has(OLD)) {
  const dir = mkdtempSync(join(tmpdir(), 'dash-merge-old-'))
  execFileSync('sh', ['-c', `git -C "$1" archive "$2" dash/src kernel/src | tar -x -C "$3"`, 'sh', ROOT, OLD, dir])
  const M = await import(pathToFileURL(join(dir, 'dash/src/model.ts')).href)
  const S = await import(pathToFileURL(join(dir, 'dash/src/store.ts')).href)
  ok(!('mergesOf' in M) && !/merges/.test(String(M.parseDoc)), 'the old build really does not know the field')
  const r = M.parseDoc(J(FILE))
  ok(r.ok === true, 'the old build opens the file')
  if (r.ok) {
    const d = r.doc as DashDoc
    S.applyPatch(d, { op: 'setCanvasCells', sheet: 's', cells: { A6: { v: 'typed in the old build' } } })
    S.applyPatch(d, { op: 'setSheetProps', sheet: 's', props: { name: 'Renamed' } })
    const saved = M.parseDoc(J(d))
    ok(saved.ok === true, 'and saves it back')
    const back = saved.ok ? saved.doc.sheets[0] as CanvasSheet : undefined
    ok(back?.name === 'Renamed' && back?.cells.A6?.v === 'typed in the old build', 'with its own edits in it')
    ok(J(back?.merges) === J((FILE.sheets[0] as CanvasSheet).merges),
      `and every merge intact, unknown fields included (${J(back?.merges)})`)
    const now = parseDoc(J(saved.ok ? saved.doc : {}))
    ok(now.ok && mergesOf(now.doc.sheets[0]).length === 2, 'this build reads the merges back from the old build’s save')
  }
}

console.log('\nprinting')
{
  const { buildPrintable, DEFAULT_OPTIONS } = await import('../dash/src/print.ts')
  const sheet = { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'Title' }, B1: { v: 'COVERED' }, C1: { v: 'beside' } }, merges: [{ r0: 0, c0: 0, r1: 0, c1: 1 }] } as unknown as CanvasSheet
  const doc = { format: 'bento/dash', version: 1, docId: 'p', title: 'P', sheets: [sheet] } as unknown as DashDoc
  const html = buildPrintable(doc, [{ sheet }], DEFAULT_OPTIONS).html
  ok(mergesOf(sheet).length === 1 && html.includes('Title') && html.includes('beside') && !html.includes('COVERED'), 'a cell a merge covers prints nothing, as on screen')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
