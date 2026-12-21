#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type table structure.  node scripts/test-type-tableops.ts
//
// Rows and columns are inserted and deleted by PURE functions over the body
// (type/src/tableops.ts); the right-click menu and the properties panel only
// call them. What this holds them to, in order of what it would cost:
//
//   1. A TABLE THAT DISAGREES WITH ITSELF. `cols` is repeated on every cell;
//      after any operation it must be the same everywhere and the run a whole
//      number of rows, or the renderer starts guessing (majority vote) and a
//      single cell can claim a width the run cannot fill.
//   2. RE-MINTED IDS. The redline aligns on block ids: an insert that renamed
//      the cells around it would report the whole table as rewritten.
//   3. A STRUCTURAL DELETE IN A TRACKED DOCUMENT, which would take text with
//      it and record nothing — refused, and the document left untouched.
//   4. Collateral damage: neighbouring paragraphs and an ADJACENT table with a
//      different id must be untouched; a deleted cell's comment is detached.
//   5. The output must load: parseDoc with zero repairs.

import { applyTableOp, tableAt, type TableOp } from '../type/src/tableops.ts';
import { emptyDoc, parseDoc, MAX_TABLE_COLS, type Block, type TypeDoc } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

let seq = 0;
const mint = () => `n-${++seq}`;

function table(id: string, rows: number, cols: number, head = false): Block[] {
  const out: Block[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
    out.push({ id: `${id}-${r}-${c}`, kind: 'cell', text: `${id}${r}${c}`,
               cell: { table: id, cols, ...(head && r === 0 ? { head: true } : {}) } });
  return out;
}
function doc(...blocks: Block[]): TypeDoc {
  const d = emptyDoc();
  d.body = blocks;
  return d;
}
const para = (id: string, text = id): Block => ({ id, kind: 'para', text });
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** rule 1 + rule 5, for every table in the document */
function consistent(d: TypeDoc, label: string) {
  const byTable = new Map<string, Block[]>();
  for (const b of d.body) if (b.kind === 'cell' && b.cell) {
    const l = byTable.get(b.cell.table) ?? [];
    l.push(b); byTable.set(b.cell.table, l);
  }
  for (const [id, cells] of byTable) {
    const cols = new Set(cells.map(c => c.cell!.cols));
    ok(cols.size === 1, `${label}: table ${id} has one column count (${[...cols]})`);
    const n = [...cols][0];
    ok(cells.length % n === 0, `${label}: table ${id} is a whole number of rows (${cells.length} cells / ${n})`);
    const first = cells.slice(0, n).map(c => !!c.cell!.head);
    const rest = cells.slice(n).some(c => c.cell!.head);
    ok(new Set(first).size === 1 && !rest, `${label}: table ${id} header is the first row only`);
    // contiguous
    const idx = cells.map(c => d.body.indexOf(c));
    ok(idx.every((v, k) => k === 0 || v === idx[k - 1] + 1), `${label}: table ${id} is one contiguous run`);
  }
  ok(d.body.every(b => !b.text.includes('\n')), `${label}: no block text holds a newline`);
  const p = parseDoc(JSON.stringify(d));
  ok(p.ok && p.repaired.length === 0, `${label}: parseDoc reads it with zero repairs${p.ok && p.repaired.length ? ` (${p.repaired.join('; ')})` : ''}`);
}
const grid = (d: TypeDoc, cellId: string) => tableAt(d.body, cellId)!;
const run = (d: TypeDoc, id: string, op: TableOp) => applyTableOp(d, id, op, mint);

console.log('\ntableAt reads the grid');
{
  const d = doc(para('p0'), ...table('T', 3, 4, true), para('p1'));
  const g = grid(d, 'T-1-2');
  ok(g.cols === 4 && g.rows.length === 3 && g.r === 1 && g.c === 2 && g.head, '3x4: row 1, col 2, header on');
  ok(tableAt(d.body, 'p0') === null, 'a paragraph is not in a table');
  ok(tableAt(d.body, 'nope') === null, 'an unknown id is not in a table');
}

for (const [rows, cols, head] of [[1, 1, false], [2, 2, true], [3, 4, true], [3, 4, false]] as Array<[number, number, boolean]>) {
  const name = `${rows}x${cols}${head ? ' head' : ''}`;
  const positions = [`T-0-0`, `T-${rows - 1}-${cols - 1}`, `T-${Math.floor(rows / 2)}-${Math.floor(cols / 2)}`];
  for (const at of [...new Set(positions)]) {
    console.log(`\n${name} at ${at}`);
    const base = doc(para('p0'), ...table('T', rows, cols, head), para('p1'), ...table('U', 2, 2));
    const baseIds = new Set(base.body.map(b => b.id));
    const neighbours = JSON.stringify([base.body[0], base.body[base.body.length - 5], ...base.body.slice(-4)]);
    const g0 = grid(base, at);

    for (const op of ['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'delRow', 'delCol', 'toggleHead', 'delTable'] as TableOp[]) {
      const d = clone(base);
      const r = run(d, at, op);
      const label = `${name} ${op} @${at}`;
      ok(typeof r === 'object', `${label}: applied`);
      if (typeof r !== 'object') continue;
      consistent(d, label);
      ok(JSON.stringify([d.body[0], d.body[d.body.length - 5], ...d.body.slice(-4)]) === neighbours,
         `${label}: paragraphs and the adjacent table are untouched`);
      const ids = d.body.map(b => b.id);
      // rule 2: every surviving original keeps its id; new ones are fresh
      const removed = [...baseIds].filter(id => !ids.includes(id));
      const added = ids.filter(id => !baseIds.has(id));
      const g = tableAt(d.body, r.caret?.id ?? '') ?? (d.body.some(b => b.cell?.table === 'T') ? grid(d, d.body.find(b => b.cell?.table === 'T')!.id) : null);
      ok(!!r.caret && ids.includes(r.caret.id), `${label}: caret lands on a block that exists`);
      switch (op) {
        case 'rowAbove': case 'rowBelow':
          ok(removed.length === 0 && added.length === cols, `${label}: adds ${cols} fresh cells, removes none`);
          ok(g!.rows.length === rows + 1 && g!.cols === cols, `${label}: ${rows + 1} rows`);
          ok(g!.r === (op === 'rowAbove' ? g0.r : g0.r + 1), `${label}: caret in the new row`);
          ok(!!g!.head === head, `${label}: header kept as it was`);
          break;
        case 'colLeft': case 'colRight':
          ok(removed.length === 0 && added.length === rows, `${label}: adds ${rows} fresh cells, removes none`);
          ok(g!.cols === cols + 1 && g!.c === (op === 'colLeft' ? g0.c : g0.c + 1), `${label}: ${cols + 1} columns, caret in the new one`);
          break;
        case 'delRow':
          if (rows === 1) ok(!d.body.some(b => b.cell?.table === 'T'), `${label}: deleting the only row deletes the table`);
          else {
            ok(removed.length === cols && added.length === 0, `${label}: removes exactly that row`);
            ok(removed.every(id => id.startsWith(`T-${g0.r}-`)), `${label}: the removed cells are row ${g0.r}`);
            // a deleted header row: the header stays a table property — the
            // new first row is the header
            ok(!!grid(d, ids.find(id => id.startsWith('T-'))!).head === head, `${label}: header kept as a table property`);
          }
          break;
        case 'delCol':
          if (cols === 1) ok(!d.body.some(b => b.cell?.table === 'T'), `${label}: deleting the only column deletes the table`);
          else {
            ok(removed.length === rows && removed.every(id => id.endsWith(`-${g0.c}`)), `${label}: removes exactly column ${g0.c}`);
            ok(grid(d, ids.find(id => id.startsWith('T-'))!).cols === cols - 1, `${label}: ${cols - 1} columns left`);
          }
          break;
        case 'toggleHead':
          ok(removed.length === 0 && added.length === 0, `${label}: no cell added or removed`);
          ok(grid(d, at).head === !head, `${label}: header flipped`);
          ok(d.body.filter(b => b.cell?.table === 'T').map(b => b.text).join() === base.body.filter(b => b.cell?.table === 'T').map(b => b.text).join(),
             `${label}: no text changed`);
          break;
        case 'delTable':
          ok(!d.body.some(b => b.cell?.table === 'T') && removed.length === rows * cols, `${label}: every cell of T gone`);
          ok(r.caret?.id === 'p1', `${label}: caret on what followed the table`);
          break;
      }
    }
  }
}

console.log('\nadjacent tables with different ids are not merged');
{
  const d = doc(...table('A', 2, 2), ...table('B', 2, 3));
  run(d, 'A-1-1', 'rowBelow');
  run(d, 'B-0-0', 'colLeft');
  consistent(d, 'A+B');
  ok(grid(d, 'A-0-0').rows.length === 3 && grid(d, 'A-0-0').cols === 2, 'A grew a row and kept 2 columns');
  ok(grid(d, 'B-0-0').rows.length === 2 && grid(d, 'B-0-0').cols === 4, 'B grew a column and kept 2 rows');
  run(d, 'A-0-0', 'delTable');
  ok(d.body.length === 8 && d.body.every(b => b.cell?.table === 'B'), 'deleting A leaves B whole');
}

console.log('\ndeleting the only thing in the document leaves a paragraph');
{
  const d = doc(...table('T', 2, 2));
  const r = run(d, 'T-0-0', 'delTable');
  ok(typeof r === 'object' && d.body.length === 1 && d.body[0].kind === 'para' && d.body[0].text === '', 'one empty paragraph');
  ok(typeof r === 'object' && r.caret?.id === d.body[0].id, 'and the caret is in it');
  consistent(d, 'emptied');
}
{
  const d = doc(para('p0', 'before'), ...table('T', 1, 2));
  const r = run(d, 'T-0-1', 'delCol');
  ok(typeof r === 'object' && grid(d, 'T-0-0').cols === 1, '1x2 delete column → 1x1');
  const r2 = run(d, 'T-0-0', 'delCol');
  ok(typeof r2 === 'object' && r2.caret?.id === 'p0' && r2.caret.at === 'before'.length, 'last column gone: caret at the end of what preceded it');
  ok(d.body.length === 1, 'the table is gone');
}

console.log('\na ragged run is padded, never left claiming columns it cannot fill');
{
  const cells = table('T', 2, 3).slice(0, 4);        // 3 + 1: a short last row
  const d = doc(...cells, para('p1'));
  const r = run(d, 'T-1-0', 'colRight');
  ok(typeof r === 'object', 'applied');
  consistent(d, 'ragged colRight');
  ok(grid(d, 'T-0-0').cols === 4 && d.body.filter(b => b.cell?.table === 'T').length === 8, '2 full rows of 4');
  const one = doc(...table('S', 1, 1).map(b => ({ ...b, cell: { ...b.cell!, cols: 5 } })));
  // a lone cell that CLAIMS 5 columns — what a bad paste or file can produce
  const r2 = run(one, 'S-0-0', 'rowBelow');
  ok(typeof r2 === 'object', 'a lone over-claiming cell: applied');
  consistent(one, 'lone cell');
}

console.log('\ntracked documents: every change of shape refused, the header toggle allowed');
{
  // an insert is refused too: an untracked empty row would survive Reject all
  const base = doc(para('p0'), ...table('T', 2, 2), para('p1'));
  base.track = true;
  for (const op of ['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'delRow', 'delCol', 'delTable'] as TableOp[]) {
    const d = clone(base);
    const r = run(d, 'T-0-0', op);
    ok(r === 'tracked' && JSON.stringify(d) === JSON.stringify(base), `${op}: refused, document untouched`);
  }
  const d = clone(base);
  ok(typeof run(d, 'T-0-0', 'toggleHead') === 'object', 'toggleHead: allowed (no text, no shape)');
}

console.log('\nlimits and refusals');
{
  const d = doc(...table('W', 1, MAX_TABLE_COLS));
  const before = JSON.stringify(d);
  ok(run(d, 'W-0-0', 'colRight') === 'too-wide' && JSON.stringify(d) === before, `${MAX_TABLE_COLS} columns: no more, untouched`);
  ok(run(d, 'W-0-0', 'rowBelow') !== 'too-wide', 'a row can still be added');
  ok(run(doc(para('p')), 'p', 'rowBelow') === 'no-table', 'not in a table: refused');
}

console.log('\na comment on a deleted cell is detached, not lost');
{
  const d = doc(para('p0'), ...table('T', 2, 2));
  d.comments = {
    c1: { id: 'c1', block: 'T-1-0', from: 0, to: 3, quote: 'T10',
          messages: [{ id: 'm1', author: 'A', at: '2026-01-01T00:00:00Z', text: 'check' }] },
    c2: { id: 'c2', block: 'T-0-0', from: 0, to: 3, quote: 'T00',
          messages: [{ id: 'm2', author: 'A', at: '2026-01-01T00:00:00Z', text: 'keep' }] },
  };
  run(d, 'T-1-1', 'delRow');
  const th = d.comments as Record<string, { orphan?: boolean }>;
  ok(!!th.c1 && th.c1.orphan === true, 'the thread on the deleted row is kept and marked orphan');
  ok(!!th.c2 && !th.c2.orphan, 'the thread on a surviving cell is untouched');
  consistent(d, 'commented');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
