// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Table structure: insert and delete rows and columns, delete a table, toggle
// its header row. PURE over a document body (no DOM), so scripts/test-type-
// tableops.ts can hold every operation to the model's own rules.
//
// A TABLE IS A RUN OF CELL BLOCKS sharing `cell.table` (model.ts CellRef), with
// the column count repeated on every cell. So "insert a column" is not one
// edit to a table object — there is none — it is one new block per row plus a
// re-stamp of `cols` on every cell. Three rules follow from the redline and
// the format:
//
//  1. IDS OF UNTOUCHED CELLS NEVER CHANGE. The redline aligns on block ids; a
//     row insert that re-minted its neighbours would report the whole table
//     as rewritten.
//  2. `cols` IS THE SAME ON EVERY CELL after any operation, and the run is a
//     whole number of rows (a short last row is padded first — the renderer
//     already draws it padded, so this changes nothing anyone can see). A
//     single cell never claims more columns than the run can fill.
//  3. THE HEADER IS A TABLE PROPERTY. The renderer reads it off the first
//     cell and draws the first row as <th>; after any operation the first row,
//     and only the first row, carries `head` iff the table had one.
//
// Deleted cells go the way any deleted block goes (editor.ts's multi-block
// delete): a comment thread on one is detached through commentsOnEdit, and a
// footnote body stays in doc.footnotes, as it does when its paragraph is
// deleted.
//
// TRACKED DOCUMENTS. track.ts records text, not structure: there is no tracked
// "row deleted" or "column inserted". A row deleted while tracking is on would
// take its text with it and record nothing, and an inserted one would survive
// Reject all as an empty row nobody can see was added — either way the
// tracked document stops being a faithful record. So every change to a
// table's SHAPE is refused while tracking ('tracked'), inserts and deletes
// alike. The header toggle changes no text and no shape, and is allowed.

import { uid, MAX_TABLE_COLS, type Block, type TypeDoc } from './model.ts';
import { commentsOnEdit } from './comments.ts';
import { tracking } from './track.ts';

export type TableOp =
  | 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight'
  | 'delRow' | 'delCol' | 'delTable' | 'toggleHead';

/** The operations that change a table's shape — refused while tracking. */
export const SHAPE_OPS: ReadonlySet<TableOp> = new Set<TableOp>(['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'delRow', 'delCol', 'delTable']);

/** Where a cell sits in its table. */
export interface TableGrid {
  table: string;
  cols: number;
  /** index in body of the first cell, and one past the last */
  start: number;
  end: number;
  /** row-major cell ids; the last row may be short (see `rect`) */
  rows: string[][];
  head: boolean;
  /** the given cell's row and column */
  r: number;
  c: number;
}

/** The contiguous run of cells around `cellId`, read as a grid. */
export function tableAt(body: readonly Block[], cellId: string): TableGrid | null {
  const i = body.findIndex(b => b.id === cellId);
  const here = body[i];
  if (i < 0 || here.kind !== 'cell' || !here.cell) return null;
  const table = here.cell.table;
  const inTable = (b: Block | undefined) => b?.kind === 'cell' && b.cell?.table === table;
  let start = i, end = i + 1;
  while (start > 0 && inTable(body[start - 1])) start--;
  while (end < body.length && inTable(body[end])) end++;
  const run = body.slice(start, end);
  // MAJORITY, as render.ts decides it — one stray cell must not reshape a table
  const tally = new Map<number, number>();
  for (const b of run) tally.set(b.cell!.cols, (tally.get(b.cell!.cols) ?? 0) + 1);
  let cols = 1, best = -1;
  for (const [k, n] of tally) if (n > best || (n === best && k > cols)) { cols = k; best = n; }
  cols = Math.max(1, Math.min(MAX_TABLE_COLS, Math.floor(cols) || 1));
  const rows: string[][] = [];
  for (let k = 0; k < run.length; k += cols) rows.push(run.slice(k, k + cols).map(b => b.id));
  const at = i - start;
  return { table, cols, start, end, rows, head: !!run[0].cell!.head, r: Math.floor(at / cols), c: at % cols };
}

export interface OpResult {
  /** where the caret goes afterwards */
  caret: { id: string; at: number } | null;
}
export type OpRefusal = 'no-table' | 'tracked' | 'too-wide';

/**
 * Apply `op` to the table holding `cellId`, MUTATING `doc` (call it inside
 * store.commit, so it is one undo step). Returns the caret target, or why it
 * refused — in which case `doc` is untouched.
 */
export function applyTableOp(doc: TypeDoc, cellId: string, op: TableOp,
                             mint: () => string = () => uid()): OpResult | OpRefusal {
  const g = tableAt(doc.body, cellId);
  if (!g) return 'no-table';
  if (SHAPE_OPS.has(op) && tracking(doc)) return 'tracked';
  if ((op === 'colLeft' || op === 'colRight') && g.cols >= MAX_TABLE_COLS) return 'too-wide';

  const byId = new Map(doc.body.slice(g.start, g.end).map(b => [b.id, b]));
  const blank = (): Block => ({ id: mint(), kind: 'cell', text: '', cell: { table: g.table, cols: g.cols } });
  // the grid as blocks, the short last row padded (rule 2)
  const grid: Block[][] = g.rows.map(r => r.map(id => byId.get(id)!));
  const last = grid[grid.length - 1];
  while (last.length < g.cols) last.push(blank());

  const gone: Block[] = [];
  let cols = g.cols;
  let caret: OpResult['caret'] = null;

  switch (op) {
    case 'rowAbove':
    case 'rowBelow': {
      const row = Array.from({ length: cols }, blank);
      grid.splice(op === 'rowAbove' ? g.r : g.r + 1, 0, row);
      caret = { id: row[Math.min(g.c, cols - 1)].id, at: 0 };
      break;
    }
    case 'colLeft':
    case 'colRight': {
      const k = op === 'colLeft' ? g.c : g.c + 1;
      let target = '';
      grid.forEach((row, ri) => {
        const b = blank();
        row.splice(k, 0, b);
        if (ri === g.r) target = b.id;
      });
      cols += 1;
      caret = { id: target, at: 0 };
      break;
    }
    case 'delRow': {
      if (grid.length === 1) return applyTableOp(doc, cellId, 'delTable', mint);
      gone.push(...grid.splice(g.r, 1)[0]);
      const r = Math.min(g.r, grid.length - 1);
      caret = { id: grid[r][Math.min(g.c, cols - 1)].id, at: 0 };
      break;
    }
    case 'delCol': {
      if (cols === 1) return applyTableOp(doc, cellId, 'delTable', mint);
      for (const row of grid) gone.push(...row.splice(g.c, 1));
      cols -= 1;
      caret = { id: grid[g.r][Math.min(g.c, cols - 1)].id, at: 0 };
      break;
    }
    case 'delTable': {
      for (const row of grid) gone.push(...row);
      grid.length = 0;
      break;
    }
    case 'toggleHead':
      caret = { id: cellId, at: 0 };
      break;
  }

  const head = op === 'toggleHead' ? !g.head : g.head;
  const cells: Block[] = [];
  grid.forEach((row, ri) => {
    for (const b of row) {
      const cell = { ...b.cell!, table: g.table, cols };
      if (head && ri === 0) cell.head = true; else delete cell.head;
      // a fresh object only where something changed: an untouched cell keeps
      // its identity in memory as well as its id
      const same = b.cell!.cols === cell.cols && !!b.cell!.head === !!cell.head && b.cell!.table === cell.table;
      cells.push(same ? b : { ...b, cell });
    }
  });

  // a thread on a deleted cell is detached, as one on a deleted paragraph is
  for (const b of gone) commentsOnEdit(doc, b.id, b.text, '');

  if (op === 'delTable') {
    // the caret goes to what followed the table, else what preceded it, else a
    // fresh empty paragraph — a document is never left with no block at all
    const after = doc.body[g.end], before = doc.body[g.start - 1];
    let fill: Block[] = [];
    let to: Block | undefined = after ?? before;
    if (!to) { to = { id: mint(), kind: 'para', text: '' }; fill = [to]; }
    doc.body.splice(g.start, g.end - g.start, ...fill);
    caret = { id: to.id, at: to === before ? before.text.length : 0 };
    return { caret };
  }
  doc.body.splice(g.start, g.end - g.start, ...cells);
  return { caret };
}
