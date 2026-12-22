#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type → Word, in the app.  node scripts/test-type-docxout.ts
//
// type/src/docxexport.ts is the pure half of ⋯ → Export to Word (.docx)…. What
// this exists to prevent, in order of cost:
//
//   1. A SHARING KEY IN A WORD FILE. The .docx goes to people the sharing
//      settings never considered; a room key or the owner's private key in it
//      hands them the live document. Every part of the zip is searched.
//   2. THE APP AND THE CONVERTER DISAGREEING about what a document is. The app
//      repeats what convert/src/export-docx.ts composes (it cannot import it:
//      that file's reader pulls bento/slides' model and the update channel).
//      The two must produce the SAME BYTES, so a changed option on one side
//      is red here instead of a quiet difference between the app and the CLI.
//   3. A REDLINE THAT DOES NOT SURVIVE. Tracked insertions and deletions must
//      arrive as w:ins / w:del with their author — that is the whole reason a
//      contract is exchanged as a redlined .docx.
//   4. A SILENT LOSS. What the writer does not carry yet (comments, footnotes,
//      pictures) must be in the losses the dialog shows, never just missing.
//   5. A filename built from the title that a file system refuses or renames.

import { typeDocx, docxName, lossesOf, needsReport } from '../type/src/docxexport.ts';
import { typeToDocx } from '../convert/src/export-docx.ts';
import { readZip } from '../kernel/src/convert/zip.ts';
import { emptyDoc, uid, type Block, type TypeDoc } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const AT = '2026-12-01T10:00:00.000Z';
const ROOM_KEY = 'ROOMKEY_q9Xw2LmZ7vB3nT8yKc4R';
const OWNER_PRIV = 'OWNERPRIV_h7Gf3Ds9Ak2Lp5Qw8Er1';
const INVITE_PRIV = 'INVITEPRIV_z3Xc6Vb9Nm2Lk5Jh8Gf';

function sample(): TypeDoc {
  const d = emptyDoc();
  d.title = 'Master Services Agreement';
  const b = (kind: Block['kind'], text: string, extra: Partial<Block> = {}): Block => ({ id: uid(), kind, text, ...extra });
  const t1 = 'tbl1';
  const clause = b('para', 'Payment is due in 30 45 days of the invoice date.', {
    marks: [
      { t: 'del', from: 18, to: 21, by: 'Ada Counsel', at: AT },
      { t: 'ins', from: 21, to: 24, by: 'Ben Buyer', at: AT },
      { t: 'b', from: 0, to: 7 },
    ],
    notes: [{ id: 'n1', at: 49 }],
  });
  const linkPara = b('para', 'See the schedule at example.com for rates.', {
    marks: [{ t: 'link', from: 20, to: 31, href: 'https://example.com/rates' }],
  });
  d.body = [
    b('h1', 'Master Services Agreement'),
    clause,
    linkPara,
    b('ul', 'First obligation'),
    b('ul', 'Nested obligation', { level: 1 }),
    b('ol', 'Numbered step'),
    b('cell', 'Item', { cell: { table: t1, cols: 2, head: true } }),
    b('cell', 'Fee', { cell: { table: t1, cols: 2, head: true } }),
    b('cell', 'Support', { cell: { table: t1, cols: 2 } }),
    b('cell', '$1,000', { cell: { table: t1, cols: 2 } }),
  ];
  d.footnotes = { n1: 'Calendar days, not business days.' };
  d.comments = {
    c1: {
      id: 'c1', block: clause.id, from: 0, to: 7, quote: 'Payment',
      messages: [{ id: 'm1', author: 'Ada Counsel', at: AT, text: 'Can we live with 45?' }],
    },
  };
  d.track = true;
  d.collab = {
    room: 'wss://relay.example/r/abc', key: ROOM_KEY, owner: 'OWNERPUB', ownerPriv: OWNER_PRIV,
    invite: { pub: 'p', priv: INVITE_PRIV, role: 'writer', sig: 's' },
  };
  return d;
}

const dec = new TextDecoder();
const at = new Date(AT);

// ---- 1. no capability leaves in the .docx ------------------------------------
const doc = sample();
const r = await typeDocx(doc, at);
const parts = await readZip(r.bytes);
const all = [...parts.values()].map(p => dec.decode(p)).join('\n');
ok(parts.has('word/document.xml'), 'the package has word/document.xml');
for (const [name, secret] of [['room key', ROOM_KEY], ['owner private key', OWNER_PRIV], ['invite private key', INVITE_PRIV]] as const)
  ok(!all.includes(secret), `no ${name} anywhere in the zip`);
ok(!/ownerPriv|writerPriv|"collab"/.test(all), 'no capability field name anywhere in the zip');
ok(!!doc.collab?.ownerPriv, 'exporting does not strip the OPEN document (the strip is a copy)');

// ---- 2. the app and the converter write the same bytes -------------------------
const conv = await typeToDocx(JSON.stringify(doc), { at });
ok(conv.bytes.length === r.bytes.length && conv.bytes.every((v, i) => v === r.bytes[i]),
  'app export == convert/src/export-docx.ts typeToDocx, byte for byte');
ok(JSON.stringify(conv.report) === JSON.stringify(r.report), 'and the same fidelity report');
const again = await typeDocx(sample(), at);
ok(again.bytes.length === r.bytes.length, 'deterministic: a second export is the same size');

// ---- 3. the redline survives ------------------------------------------------------
const xml = dec.decode(parts.get('word/document.xml')!);
ok(/<w:del\b[^>]*w:author="Ada Counsel"/.test(xml), 'a tracked deletion is w:del with its author');
ok(/<w:ins\b[^>]*w:author="Ben Buyer"/.test(xml), 'a tracked insertion is w:ins with its author');
ok(/<w:delText[^>]*>30 <\/w:delText>/.test(xml), 'the deleted words are kept as w:delText, not removed');
ok(/<w:hyperlink\b/.test(xml) && /example\.com\/rates/.test(dec.decode(parts.get('word/_rels/document.xml.rels')!)),
  'the link is a w:hyperlink with its target in the rels');
ok(parts.has('word/numbering.xml'), 'lists carry numbering.xml');
ok(xml.includes('Nested obligation') && xml.includes('$1,000'), 'list items and table cells reach the text');
ok(r.stats.links === 1 && r.stats.lists >= 1, `stats count the link and lists (${JSON.stringify(r.stats)})`);

// ---- 4. no silent loss -----------------------------------------------------------
const codes = new Set(r.losses.map(l => l.code));
for (const c of ['comments-not-yet', 'footnote-not-yet', 'table-not-yet'])
  ok(codes.has(c), `the losses name ${c}`);
const note = r.losses.find(l => l.code === 'footnote-not-yet');
ok(!!note && note.paragraphs.join() === '2', `a loss says WHERE (footnote in paragraph ${note?.paragraphs.join()})`);
const tbl = r.losses.find(l => l.code === 'table-not-yet');
ok(!!tbl && tbl.paragraphs.join() === '7,8,9,10' && tbl.count === 4, 'the four cells fold to one row with four places');
ok(r.losses[0].verdict === 'dropped', 'dropped losses come first');
ok(!r.losses.some(l => (l as { verdict: string }).verdict === 'carried'), 'carried entries are not losses');

const plain = emptyDoc();
plain.title = 'Memo';
plain.body = [{ id: uid(), kind: 'para', text: 'Just words.' }];
const pr = await typeDocx(plain, at);
ok(!needsReport(pr.losses), 'a plain document needs no report (→ a toast, not a dialog)');
ok(needsReport(r.losses), 'a document with comments and footnotes does need one');
ok(lossesOf({ entries: [], counts: { carried: 0, approximated: 0, dropped: 0 }, provenance: {} }).length === 0, 'an empty report has no losses');

// ---- 5. filenames ----------------------------------------------------------------
const names: Array<[string | undefined, string]> = [
  ['Master Services Agreement', 'Master Services Agreement.docx'],
  ['a/b\\c:d*e?f"g<h>i|j', 'a-b-c-d-e-f-g-h-i-j.docx'],
  ['  ..hidden  ', 'hidden.docx'],
  ['trailing dots...', 'trailing dots.docx'],
  ['', 'Untitled.docx'],
  [undefined, 'Untitled.docx'],
  ['CON', '_CON.docx'],
  ['evil\u202Etxt.exe', 'eviltxt.exe.docx'],
  ['line\nbreak\ttab', 'linebreaktab.docx'],
  ['../../etc/passwd', 'etc-passwd.docx'],
];
for (const [inp, want] of names) ok(docxName(inp) === want, `docxName(${JSON.stringify(inp)}) → ${JSON.stringify(docxName(inp))}`);
const long = docxName('x'.repeat(500));
ok(long.length <= 125 && long.endsWith('.docx'), 'a very long title is capped');
ok(r.name === 'Master Services Agreement.docx', 'the export is named from the title');

for (const [what, extra] of [['a watermark', { watermark: { text: 'CONFIDENTIAL' } }], ['its own running head', { running: { head: { c: 'ACME' } } }], ['line numbers', { lineNumbers: {} }]] as const) {
  const d = Object.assign(emptyDoc(), extra);
  const x = await typeDocx(d);
  ok(x.losses[0]?.code === 'page-furniture' && needsReport(x.losses), `a document with ${what} says it is not in the Word file`);
}
ok(!(await typeDocx(emptyDoc())).losses.some(l => l.code === 'page-furniture'), 'and one with none of them says nothing about it');
{ // the writer turns a newer build's kind into a paragraph; the reader is told
  const d = emptyDoc();
  d.body = [{ id: 'a', kind: 'para', text: 'before' }, { id: 'c', kind: 'callout', text: 'newer words' }] as unknown as typeof d.body;
  const x = await typeDocx(d);
  const l = x.losses.find(y => y.code === 'newer-kind');
  ok(l?.count === 1 && l.paragraphs.join() === '2' && needsReport(x.losses), 'a newer build\'s block is reported, with its paragraph');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
