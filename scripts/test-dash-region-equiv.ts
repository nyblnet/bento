#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// `currentRegion` reads each cell about once, and answers exactly as before.
//
//   node scripts/test-dash-region-equiv.ts     (Node ≥ 23.6 strips types natively)
//   SEEDS=5000 node scripts/test-dash-region-equiv.ts
//
// The block a single click stands in (promote.ts `currentRegion`, behind the
// "Make A1:C40 a dataset" label, recomputed on every selection change) used to
// rescan each ring line in full on every step the box grew. 20k rows in A
// beside a formatted, valueless column B read B twenty thousand times over:
// about 30 s to open the sheet. The fix remembers the stretch of each ring line
// already proven blank. Two things are held here:
//
//   1. THE ANSWERS ARE THE OLD ANSWERS. `reference` below is the shipped scan,
//      verbatim. Seeded random sheets — dense, sparse, ragged, with blank
//      strings, formatted-only cells, formulas that show "" and formulas that
//      show numbers, clicks on blanks and at the edges — must give the same
//      box from every cell tried.
//   2. THE WORK IS LINEAR. Reads of the cell map are counted through a Proxy,
//      which is a measurement of the decision and not of a clock: the
//      reviewer's sheet must take a small multiple of its cell count, where
//      the old scan took the square of its height.
import { formatRef, parseRef } from '../dash/src/a1.ts'
import { cellKey } from '../dash/src/cellformula.ts'
import { computeCanvas, currentRegion, type CanvasView, type CellBox } from '../dash/src/promote.ts'
import type { CanvasCell } from '../dash/src/model.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => {
  checks++
  if (!c) { failures++; console.log(`  FAIL  ${m}`) }
}
const say = (c: boolean, m: string): void => { ok(c, m); if (c) console.log(`  ok    ${m}`) }

// ---- the shipped algorithm, verbatim but for the helpers it closed over
const blank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
const addr = (row: number, col: number): string => formatRef({ row, col, absRow: false, absCol: false })
function shownAt(v: CanvasView, row: number, col: number): unknown {
  const cell = v.cells[addr(row, col)]
  if (!cell) return null
  if (cell.f !== undefined) {
    const got = v.computed?.get(cellKey(row, col))
    return got === undefined ? null : got
  }
  return 'v' in cell ? cell.v : null
}
function reference(v: CanvasView, at: { row: number; col: number }): CellBox {
  let maxRow = 0
  let maxCol = 0
  for (const k in v.cells) {
    const p = parseRef(k)
    if (!p) continue
    if (p.row > maxRow) maxRow = p.row
    if (p.col > maxCol) maxCol = p.col
  }
  const box: CellBox = { top: at.row, left: at.col, bottom: at.row, right: at.col }
  if (blank(shownAt(v, at.row, at.col))) return box
  const rowHas = (r: number, from: number, to: number): boolean => {
    for (let c = from; c <= to; c++) if (!blank(shownAt(v, r, c))) return true
    return false
  }
  const colHas = (c: number, from: number, to: number): boolean => {
    for (let r = from; r <= to; r++) if (!blank(shownAt(v, r, c))) return true
    return false
  }
  for (let grew = true; grew;) {
    grew = false
    if (box.top > 0 && rowHas(box.top - 1, box.left, box.right)) { box.top--; grew = true }
    if (box.bottom < maxRow && rowHas(box.bottom + 1, box.left, box.right)) { box.bottom++; grew = true }
    if (box.left > 0 && colHas(box.left - 1, box.top, box.bottom)) { box.left--; grew = true }
    if (box.right < maxCol && colHas(box.right + 1, box.top, box.bottom)) { box.right++; grew = true }
  }
  return box
}

// ---- seeded sheets
const rng = (seed: number) => (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

function randomSheet(r: () => number): { cells: Record<string, CanvasCell>; rows: number; cols: number } {
  const rows = 1 + Math.floor(r() * 30)
  const cols = 1 + Math.floor(r() * 12)
  // density from almost empty to almost full, so blocks merge, split and touch
  const density = r()
  const cells: Record<string, CanvasCell> = {}
  // a few blocks, the shape currentRegion exists to find
  const blocks = Math.floor(r() * 4)
  for (let b = 0; b < blocks; b++) {
    const t = Math.floor(r() * rows), l = Math.floor(r() * cols)
    const h = 1 + Math.floor(r() * 10), w = 1 + Math.floor(r() * 5)
    for (let y = t; y < Math.min(rows, t + h); y++) {
      for (let x = l; x < Math.min(cols, l + w); x++) if (r() < 0.9) cells[addr(y, x)] = { v: Math.floor(r() * 100) }
    }
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (r() > density * 0.6) continue
      const k = addr(y, x)
      const pick = r()
      if (pick < 0.35) cells[k] = { v: Math.floor(r() * 100) }
      else if (pick < 0.45) cells[k] = { v: 'word' }
      else if (pick < 0.55) cells[k] = { v: r() < 0.5 ? '' : '   ' }
      else if (pick < 0.65) cells[k] = { bold: true }
      else if (pick < 0.7) cells[k] = { v: null }
      else if (pick < 0.8) cells[k] = { f: '=""' }
      else if (pick < 0.9) cells[k] = { f: `=${addr(Math.floor(r() * rows), Math.floor(r() * cols))}+1` }
      else cells[k] = { v: true }
    }
  }
  // keys a document may carry that no cell is read by: lowercase, absolute,
  // padded, and past the used range. They move the old bound, never a cell.
  if (r() < 0.3) cells[addr(Math.floor(r() * rows), Math.floor(r() * cols)).toLowerCase()] = { v: 1 }
  if (r() < 0.2) cells['$' + addr(Math.floor(r() * rows), Math.floor(r() * cols))] = { v: 1 }
  if (r() < 0.2) cells[' ' + addr(rows + Math.floor(r() * 5), cols + Math.floor(r() * 5)) + ' '] = { v: 1 }
  return { cells, rows, cols }
}

const same = (a: CellBox, b: CellBox): boolean =>
  a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right
const show = (b: CellBox): string => `${addr(b.top, b.left)}:${addr(b.bottom, b.right)}`

// ---- 1. the answers are the old answers
{
  const SEEDS = Number(process.env.SEEDS ?? 400)
  let tried = 0, nonTrivial = 0, firstBad = ''
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed)
    const { cells, rows, cols } = randomSheet(r)
    const v: CanvasView = { cells, computed: computeCanvas(cells, '2026-01-01T00:00:00Z') }
    // every cell, one past the used range, and a click far outside it
    const at: Array<{ row: number; col: number }> = [{ row: rows + 3, col: cols + 3 }]
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) at.push({ row: y, col: x })
    for (const p of at) {
      const want = reference(v, p)
      const got = currentRegion(v, p)
      tried++
      if (want.top !== want.bottom || want.left !== want.right) nonTrivial++
      if (!same(want, got) && !firstBad) firstBad = `seed ${seed} at ${addr(p.row, p.col)}: ${show(want)} vs ${show(got)}`
      ok(same(want, got), `seed ${seed} at ${addr(p.row, p.col)}: old ${show(want)}, new ${show(got)}`)
    }
  }
  say(!firstBad, `${tried} clicks on ${SEEDS} seeded sheets answer exactly as the old scan${firstBad ? ` (first: ${firstBad})` : ''}`)
  say(nonTrivial > tried / 10, `the sheets hold real blocks: ${nonTrivial} of ${tried} answers are wider than one cell`)
}

// ---- hand cases the random sheets may not reach
{
  const v = (cells: Record<string, CanvasCell>): CanvasView => ({ cells, computed: computeCanvas(cells) })
  // a header narrower than its body: growing down exposes new columns
  const widening = v({ B1: { v: 'h' }, B2: { v: 1 }, C2: { v: 2 }, C3: { v: 3 }, D3: { v: 4 }, A5: { v: 9 } })
  say(same(currentRegion(widening, { row: 0, col: 1 }), reference(widening, { row: 0, col: 1 })) &&
    show(currentRegion(widening, { row: 0, col: 1 })) === 'B1:D3', 'a block that widens as it goes down is one block (B1:D3)')
  // a gap row splits two blocks
  const two = v({ A1: { v: 1 }, A2: { v: 2 }, A4: { v: 4 }, A5: { v: 5 } })
  say(show(currentRegion(two, { row: 0, col: 0 })) === 'A1:A2' && show(currentRegion(two, { row: 4, col: 0 })) === 'A4:A5',
    'a blank row keeps two blocks two (A1:A2, A4:A5)')
  // diagonal touch joins: the ring includes the corners only once the box has grown
  const diag = v({ A1: { v: 1 }, B2: { v: 2 }, C3: { v: 3 } })
  say(same(currentRegion(diag, { row: 0, col: 0 }), reference(diag, { row: 0, col: 0 })),
    `a diagonal run answers as before (${show(currentRegion(diag, { row: 0, col: 0 }))})`)
  // THE EDGE OF THE ADDRESS SPACE. The old bound came from parsing every key,
  // so a key a1.ts cannot parse back (`AAAA1`, `A10000000`) was never grown
  // onto; the new bound is the last parseable address, and must agree.
  const edges: Array<[string, Record<string, CanvasCell>, { row: number; col: number }]> = [
    ['the last column, beside AAAA1', { ZZY1: { v: 1 }, ZZZ1: { v: 2 }, AAAA1: { v: 3 } }, { row: 0, col: 18277 }],
    ['the last row, above A10000000', { A9999998: { v: 1 }, A9999999: { v: 2 }, A10000000: { v: 3 }, B9999999: { v: 4 } }, { row: 9_999_998, col: 0 }],
    ['a click past the last row', { A1: { v: 1 }, A10000000: { v: 2 }, B10000000: { v: 3 } }, { row: 9_999_999, col: 0 }],
    ['a click past the last column', { A1: { v: 1 }, AAAA1: { v: 2 }, AAAA2: { v: 3 } }, { row: 0, col: 18278 }],
    ['lowercase and absolute keys beside A1', { A1: { v: 1 }, b1: { v: 2 }, $A$2: { v: 3 }, ' A3 ': { v: 4 } }, { row: 0, col: 0 }],
  ]
  for (const [name, cells, p] of edges) {
    const want = reference(v(cells), p)
    const got = currentRegion(v(cells), p)
    say(same(want, got), `${name}: old ${show(want)}, new ${show(got)}`)
  }
  // the click on a blank cell is that cell
  say(show(currentRegion(two, { row: 2, col: 0 })) === 'A3:A3', 'a click on a blank cell gets that cell back')
}

// ---- 2. the work is linear
{
  // A read budget, past which the proxy throws: a quadratic scan fails here
  // in a moment instead of running for minutes.
  const OVER = new Error('read budget exceeded')
  const counted = (cells: Record<string, CanvasCell>, budget = Infinity): { v: CanvasView; reads: () => number } => {
    let n = 0
    const proxy = new Proxy(cells, {
      get(t, k, rcv) {
        if (typeof k === 'string' && ++n > budget) throw OVER
        return Reflect.get(t, k, rcv)
      },
    })
    return { v: { cells: proxy, computed: new Map() }, reads: () => n }
  }
  const beside = (rows: number): Record<string, CanvasCell> => {
    const cells: Record<string, CanvasCell> = {}
    for (let r = 1; r <= rows; r++) { cells['A' + r] = { v: r }; cells['B' + r] = { bold: true } }
    return cells
  }
  // the old scan on a small copy of the reviewer's sheet, to show the shape
  const small = counted(beside(2000))
  const oldBox = reference(small.v, { row: 0, col: 0 })
  const oldReads = small.reads()
  const smallNew = counted(beside(2000))
  const newBox = currentRegion(smallNew.v, { row: 0, col: 0 })
  const newReads = smallNew.reads()
  say(same(oldBox, newBox) && show(newBox) === 'A1:A2000', `2000 rows beside a formatted blank column: both answer ${show(newBox)}`)
  console.log(`  info  cell-map reads at 2000 rows: old ${oldReads}, new ${newReads}`)
  say(oldReads > 1_000_000, `the old scan was quadratic there (${oldReads} reads for 4000 cells)`)

  // the reviewer's sheet itself
  const region = (v: CanvasView): CellBox | null => {
    try { return currentRegion(v, { row: 0, col: 0 }) } catch (e) { if (e === OVER) return null; throw e }
  }
  const big = counted(beside(20_000), 8 * 40_000)
  const t0 = performance.now()
  const box = region(big.v)
  const ms = performance.now() - t0
  say(!!box && show(box) === 'A1:A20000', `20k rows beside a formatted blank column: the region is ${box ? show(box) : 'not found within 8 reads per cell'}`)
  say(big.reads() <= 8 * 40_000, `…in ${big.reads()} reads of a 40k-cell map (at most 8 per cell; ${ms.toFixed(0)} ms)`)

  // a full 50k x 10 block with a blank column before a far cell: every ring is read about once
  const grid: Record<string, CanvasCell> = {}
  for (let r = 1; r <= 50_000; r++) for (const c of 'ABCDEFGHIJ') grid[c + r] = { v: r }
  grid.L1 = { v: 1 }
  const g = counted(grid, 8 * 500_001)
  const gb = region(g.v)
  say(!!gb && show(gb) === 'A1:J50000', `a 50k x 10 block beside a blank K: the region is ${gb ? show(gb) : 'not found within 8 reads per cell'}`)
  say(g.reads() <= 8 * 500_001, `…in ${g.reads()} reads of a 500k-cell map (at most 8 per cell)`)
}

console.log(`\n${checks - failures}/${checks} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
