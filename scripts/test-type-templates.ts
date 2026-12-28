#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type templates.  node scripts/test-type-templates.ts
//
// "Start from a template…" starts a NEW document, so every template has to be one
// this build would open without complaint and one that is genuinely new. What
// this exists to prevent:
//
//   1. A template the format check has to REPAIR on open — a dropped table
//      cell, a clamped list level, a dangling footnote. A gallery that opens
//      with "repaired: …" in the status line is a gallery nobody trusts.
//   2. A template that REUSES an identity: the same docId twice (two documents
//      sharing autosave, recovery and a sync channel) or block ids repeated.
//   3. A template that phones home: any `collab` at all means a fresh,
//      never-saved document could join a relay (PLATFORM §5).
//   4. The two shapes the format has not settled — a "\n" inside a block, and a
//      table whose rows disagree about their width.

import { TEMPLATES, templateById } from '../type/src/templates.ts';
import { parseDoc, wordCount, FORMAT, MAX_TABLE_COLS, type TypeDoc } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

ok(TEMPLATES.length >= 9, `the gallery has ${TEMPLATES.length} templates`);
ok(new Set(TEMPLATES.map(x => x.id)).size === TEMPLATES.length, 'template ids are unique');
for (const want of ['letter', 'memo', 'nda', 'services', 'resume', 'report', 'paper', 'notes', 'invoice'])
  ok(!!templateById(want), `there is a ${want} template`);

const allDocIds = new Set<string>();
for (const tpl of TEMPLATES) {
  console.log(`\n=== ${tpl.id} ===`);
  let d: TypeDoc;
  try { d = tpl.build(); } catch (e) { ok(false, `${tpl.id} builds (${(e as Error).message})`); continue; }
  ok(d.format === FORMAT, 'it is a bento/type document');
  ok(typeof tpl.name() === 'string' && tpl.name().length > 0 && tpl.blurb().length > 0, 'it has a name and a blurb');

  const parsed = parseDoc(JSON.stringify(d));
  ok(parsed.ok, 'it parses');
  if (!parsed.ok) continue;
  ok(parsed.repaired.length === 0, `it needs no repair${parsed.repaired.length ? ` — ${parsed.repaired.join('; ')}` : ''}`);
  ok(JSON.stringify(parsed.doc.body) === JSON.stringify(d.body), 'the body survives parse unchanged');
  ok(JSON.stringify(parsed.doc.footnotes) === JSON.stringify(d.footnotes), 'footnotes survive parse');

  const ids = d.body.map(b => b.id);
  ok(new Set(ids).size === ids.length, `${ids.length} block ids, all unique`);
  ok(d.body.every(b => !b.text.includes('\n') && !b.text.includes('\r')), 'no line break inside any block');
  ok(d.body.every(b => (b.marks ?? []).every(m => m.from >= 0 && m.to <= b.text.length && m.from < m.to)),
     'every mark is inside its block');
  ok(d.body.every(b => [...(b.notes ?? []), ...(b.fields ?? []), ...(b.cites ?? [])].every(a => a.at >= 0 && a.at <= b.text.length)),
     'every atom is inside its block');
  ok(d.body.every(b => (b.notes ?? []).every(n => d.footnotes[n.id] !== undefined)), 'every footnote reference has its note');

  // tables: same cols on every cell, whole rows only, never a lone cell
  const tables = new Map<string, number[]>();
  for (const b of d.body) if (b.kind === 'cell') {
    const list = tables.get(b.cell!.table) ?? []; list.push(b.cell!.cols); tables.set(b.cell!.table, list);
  }
  for (const [id, cols] of tables) {
    ok(new Set(cols).size === 1, `table ${id}: every cell says ${cols[0]} columns`);
    ok(cols.length % cols[0] === 0 && cols.length >= 2 * cols[0], `table ${id}: ${cols.length} cells are whole rows, at least two`);
    ok(cols[0] <= MAX_TABLE_COLS, `table ${id}: within the column limit`);
  }
  for (const b of d.body) if (b.kind === 'caption' && b.caption?.of)
    ok(tables.has(b.caption.of), `caption "${b.text}" points at a table in this document`);

  // links: none, or only the schemes paste allows
  const hrefs = d.body.flatMap(b => (b.marks ?? []).filter(m => m.t === 'link').map(m => m.href ?? ''));
  ok(hrefs.every(h => /^(https?:|mailto:)/i.test(h)), 'links are http, https or mailto only');

  // cites resolve against the document's own bibliography
  const bib = (d as { bibliography?: Record<string, unknown> }).bibliography ?? {};
  const keys = d.body.flatMap(b => (b.cites ?? []).flatMap(c => c.keys));
  ok(keys.every(k => k in bib), `every citation key is in the bibliography (${keys.length})`);

  ok(d.collab === undefined, 'no collab credentials — a fresh template stays dormant');
  ok(!d.signatures || Object.keys(d.signatures).length === 0, 'no signatures');
  ok(d.revisions.length === 0, 'no revisions');
  ok(!allDocIds.has(d.docId), 'a docId no other template used');
  allDocIds.add(d.docId);
  const again = tpl.build();
  ok(again.docId !== d.docId, 'building it twice gives two identities');
  ok(again.body[0].id !== d.body[0].id, 'and two sets of block ids');
  const words = wordCount(d);
  ok(tpl.id === 'blank' ? words === 0 : words >= 20 && words < 3000, `a sane length: ${words} words`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
