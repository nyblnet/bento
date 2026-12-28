#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type footnotes as edits.  node scripts/test-type-footnote.ts
//
// The format always carried footnotes; nothing let a person make one. The
// edits that do (type/src/notes.ts) are pure functions, so their rules are
// held here without a browser:
//
//   1. ONE NOTE PER OFFSET — render.ts keys note atoms by offset, so a second
//      note at the same offset would render as one marker and the editor's
//      read-back would drop the other. The insert must refuse it.
//   2. A note body never carries a newline (an open format question), nor a
//      control character; it is capped by code point, never splitting a pair.
//   3. Notes go in text blocks only.
//   4. The result is a document parseDoc reads back with ZERO repairs: a body
//      for every anchor, valid ids, anchors in range.
//   5. Delete removes the anchor AND the body; an insert beside marks, notes,
//      citations and references at the same offset leaves them where they were.

import { canInsertNote, cleanNoteText, deleteNote, findNote, insertNote, noteList, setNoteText, MAX_NOTE_CHARS } from '../type/src/notes.ts';
import { emptyDoc, parseDoc, type Block, type TypeDoc } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

function doc(): TypeDoc {
  const d = emptyDoc();
  d.body = [
    { id: 'p1', kind: 'para', text: 'Payment is due in 30 days.', marks: [{ t: 'b', from: 18, to: 25 }] },
    { id: 'h1', kind: 'h1', text: 'Definitions' },
    { id: 'c1', kind: 'cell', text: 'Fee', cell: { table: 't1', cols: 2, head: true } },
    { id: 'c2', kind: 'cell', text: 'Amount', cell: { table: 't1', cols: 2, head: true } },
    { id: 'm1', kind: 'math', text: 'x^2' },
    { id: 'p2', kind: 'para', text: 'See the schedule.' },
  ] as Block[];
  return d;
}
const reparse = (d: TypeDoc) => {
  const r = parseDoc(JSON.stringify(d));
  return r.ok ? r : null;
};

console.log('insert');
{
  const d = doc();
  const id = insertNote(d, 'p1', 9, 'Time runs from receipt of the invoice.');
  ok(typeof id === 'string' && /^n-/.test(id!), 'returns a fresh n- id');
  ok(d.footnotes[id!] === 'Time runs from receipt of the invoice.', 'body stored under the id');
  ok(JSON.stringify(d.body[0].notes) === JSON.stringify([{ id, at: 9 }]), 'anchor at the offset');
  ok(JSON.stringify(d.body[0].marks) === JSON.stringify([{ t: 'b', from: 18, to: 25 }]), 'marks untouched');
  ok(d.body[0].text === 'Payment is due in 30 days.', 'text untouched — an anchor owns no characters');
  const r = reparse(d);
  ok(!!r && r.repaired.length === 0, 'parseDoc reads it back with zero repairs');
  ok(!!r && JSON.stringify(r.doc.body[0].notes) === JSON.stringify(d.body[0].notes), 'anchor survives the round trip');
}
{
  const d = doc();
  const a = insertNote(d, 'p1', 26, 'end');
  const b = insertNote(d, 'p1', 0, 'start');
  ok(!!a && !!b && a !== b, 'two notes, two ids');
  ok(d.body[0].notes!.map(n => n.at).join(',') === '0,26', 'anchors kept in offset order');
  ok(noteList(d).map(n => n.text).join('|') === 'start|end', 'numbered in reading order, not insertion order');
  ok(noteList(d).map(n => n.n).join(',') === '1,2', 'numbers 1, 2');
}
console.log('one note per offset');
{
  const d = doc();
  insertNote(d, 'p1', 5, 'first');
  ok(canInsertNote(d, 'p1', 5) === 'occupied', 'the same offset is occupied');
  ok(insertNote(d, 'p1', 5, 'second') === null, 'a second insert there is refused');
  ok(Object.keys(d.footnotes).length === 1, '…and leaves no body behind');
  ok(canInsertNote(d, 'p1', 6) === 'ok', 'the next offset is free');
}
{
  const d = doc();
  (d.body[0] as Block & { cites?: unknown[] }).cites = [{ at: 9, keys: ['knuth84'] }];
  d.body[0].refs = [{ to: 'x', at: 9 }];
  const id = insertNote(d, 'p1', 9, 'beside a citation');
  ok(!!id, 'a note may share an offset with a citation and a reference');
  ok(JSON.stringify((d.body[0] as Block & { cites?: unknown[] }).cites) === JSON.stringify([{ at: 9, keys: ['knuth84'] }]), 'the citation stays put');
  ok(d.body[0].refs![0].at === 9, 'the reference stays put');
}
console.log('where a note may go');
{
  const d = doc();
  ok(canInsertNote(d, 'm1', 1) === 'not-text', 'not in a formula');
  ok(canInsertNote(d, 'nope', 0) === 'no-block', 'not in a block that does not exist');
  ok(canInsertNote(d, 'h1', 3) === 'ok', 'in a heading');
  ok(canInsertNote(d, 'c2', 6) === 'ok', 'in a table cell');
  ok(insertNote(d, 'm1', 1, 'x') === null && !Object.keys(d.footnotes).length, 'a refused insert changes nothing');
  const id = insertNote(d, 'p2', 9999, 'clamped');
  ok(d.body.find(b => b.id === 'p2')!.notes![0].at === 'See the schedule.'.length, 'an offset past the end is clamped to it');
  ok(!!id && reparse(d)?.repaired.length === 0, 'clamped note round-trips clean');
  const neg = insertNote(d, 'h1', -4, 'neg');
  ok(!!neg && findNote(d, neg!)!.at === 0, 'a negative offset is clamped to 0');
  const nan = insertNote(d, 'c1', NaN, 'nan');
  ok(!!nan && findNote(d, nan!)!.at === 0, 'NaN is clamped to 0');
}
console.log('note text');
{
  ok(cleanNoteText('a\nb') === 'a b', 'newline becomes a space');
  ok(cleanNoteText('a\r\n\r\nb') === 'a b', 'CRLF runs become one space');
  ok(cleanNoteText('a\u2028b\u2029c\tz') === 'a b c z', 'line/paragraph separators and tabs become spaces');
  ok(cleanNoteText('  pad  ') === 'pad', 'trimmed');
  ok(cleanNoteText('x\u0000y\u0007z\u007f') === 'xyz', 'control characters removed');
  ok(cleanNoteText('<script>alert(1)</script>') === '<script>alert(1)</script>', 'markup is kept as TEXT (rendered with textContent / escaped)');
  const long = '😀'.repeat(MAX_NOTE_CHARS + 10);
  const cut = cleanNoteText(long);
  ok(Array.from(cut).length === MAX_NOTE_CHARS, 'capped by code point');
  ok(!/[\ud800-\udbff]$/.test(cut), 'the cap never splits a surrogate pair');
  const d = doc();
  const id = insertNote(d, 'p1', 3, 'line one\nline two')!;
  ok(!d.footnotes[id].includes('\n'), 'insert stores no newline');
  setNoteText(d, id, 'edited\n\nagain');
  ok(d.footnotes[id] === 'edited again', 'edit stores no newline');
  ok(!setNoteText(d, 'n-missing', 'x') && d.footnotes['n-missing'] === undefined, 'editing a missing note creates nothing');
  ok(reparse(d)?.repaired.length === 0, 'edited doc round-trips clean');
}
console.log('delete');
{
  const d = doc();
  const a = insertNote(d, 'p1', 3, 'a')!;
  const b = insertNote(d, 'c2', 2, 'b')!;
  const before = clone(d);
  ok(deleteNote(d, a), 'delete reports a hit');
  ok(d.footnotes[a] === undefined, 'body gone');
  ok(d.body[0].notes === undefined, 'anchor gone, and the empty list with it');
  ok(d.footnotes[b] === 'b' && findNote(d, b)?.block === 'c2', 'the other note is untouched');
  ok(JSON.stringify(d.body.filter(x => x.id !== 'p1')) === JSON.stringify(before.body.filter(x => x.id !== 'p1')), 'no other block changed');
  ok(!deleteNote(d, 'n-nothing'), 'deleting nothing reports a miss');
  ok(reparse(d)?.repaired.length === 0, 'round-trips clean after delete');
}
console.log('orphans');
{
  // Typing over a marker removes the anchor and keeps the body (so ⌘Z can bring
  // the marker back with its text). The list must not show it.
  const d = doc();
  const a = insertNote(d, 'p1', 3, 'orphan-to-be')!;
  delete d.body[0].notes;
  ok(d.footnotes[a] === 'orphan-to-be', 'precondition: body kept');
  ok(noteList(d).length === 0, 'an orphaned body is not listed');
  ok(canInsertNote(d, 'p1', 3) === 'ok', 'its old offset is free again');
  const b = insertNote(d, 'p1', 3, 'new');
  ok(!!b && b !== a, 'a new note never reuses the orphan\'s id');
}
console.log('ids');
{
  const d = doc();
  const ids = new Set<string>();
  for (let i = 0; i < 20; i++) ids.add(insertNote(d, 'p1', i, `n${i}`)!);
  ok(ids.size === 20 && !ids.has(null as unknown as string), '20 inserts, 20 distinct ids');
  ok(insertNote(d, 'p2', 1, 'x', [...ids][0]) === null, 'an id already in use is refused');
  ok(reparse(d)?.repaired.length === 0, 'a document with 20 notes round-trips clean');
  for (const b of d.body) ok(!b.text.includes('\n'), `no newline in block ${b.id}`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
