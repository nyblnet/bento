#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type forward compatibility.  node scripts/test-type-forward.ts
//
// "Parse keeps, render sanitizes" (type/src/forward.ts, docs/DECISIONS.md
// 2026-12-21). bento/type is unreleased: the day the first build ships, its
// parseDoc is frozen inside every file it saves, and an OLDER build must open a
// NEWER file without losing anything (PLATFORM §3). Because canon.ts signs the
// document's content, a reader that rewrites a value it does not understand
// also makes merely opening and saving a newer signed file break every
// signature on it.
//
// So this rig builds a "future file" — every place a later build could
// plausibly extend the format with a new key or a new value — and asserts:
//   1. parseDoc → JSON keeps each of those values byte for byte;
//   2. a signature made over the future file still verifies after open + save;
//   3. the renderers fall back safely (unknown xref style → label; an image
//      width this build does not understand → full width; print escapes);
//   4. editing a paragraph (render.ts readBlock) keeps a later build's keys on
//      its marks and anchors (forward.ts carryExtras);
//   5. the deliberate clamps that remain (DECISIONS.md) still clamp.

import { parseDoc, emptyDoc, plainText, wordCount, type TypeDoc, type Block } from '../type/src/model.ts';
import * as modelNs from '../type/src/model.ts';
import { redline } from '../type/src/redline.ts';
import { findMatches, replaceAll } from '../type/src/find.ts';
import { changes, resolveAll } from '../type/src/track.ts';
import { bindTokens } from '../type/src/fields.ts';
import { spliceText } from '../type/src/model.ts';
import { normalize, type Mark } from '../type/src/inline.ts';
import { newKey, newHistorySalt, sign, verify } from '../type/src/canon.ts';
import { refText } from '../type/src/xref.ts';
import { buildPrintDocument } from '../type/src/print.ts';
import type { Metrics } from '../type/src/paginate.ts';

let checks = 0, failures = 0;
// forward.ts is imported dynamically so that, on a build without it, this rig
// reports FAILING ROWS rather than crashing at load (the quick check's
// red-on-base rule needs a failure it can read)
type FW = typeof import('../type/src/forward.ts');
let fw: FW | null = null;
try { fw = await import('../type/src/forward.ts'); } catch { /* reported below */ }
const NONE: string[] = [];
const carryExtras: FW['carryExtras'] = (...a) => fw ? fw.carryExtras(...a) : a[1];
const extrasOf: FW['extrasOf'] = (...a) => fw ? fw.extrasOf(...a) : { missing: true };
const imageFraction: FW['imageFraction'] = (w) => fw ? fw.imageFraction(w) : (w as number);
const MARK_KEYS = (fw?.MARK_KEYS ?? NONE) as readonly string[];
const NOTE_KEYS = (fw?.NOTE_KEYS ?? NONE) as readonly string[];
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

/** A document as a LATER build might write it. */
function futureFile(): TypeDoc {
  const d = emptyDoc();
  d.docId = 'doc-forward-1';
  d.title = 'Future file';
  d.historySalt = 'AAAAAAAAAAAAAAAAAAAAAA';
  d.type = { family: 'Georgia, serif', size: 17, tracking: 0.02 } as TypeDoc['type'];
  d.styles = { h1: { id: 'h1', name: 'Heading 1', kind: 'h1', size: 28, smallCaps: true } as never };
  d.footnotes = { n1: 'A note.' };
  d.body = [
    { id: 'p1', kind: 'para', text: 'Payment is due within 30 days, see Table 1.',
      marks: [
        { t: 'b', from: 0, to: 7, weight: 650 } as Mark,
        { t: 'highlight' as Mark['t'], from: 8, to: 10, color: 'yellow' } as Mark,
      ],
      notes: [{ id: 'n1', at: 10, kind: 'endnote' } as never],
      refs: [{ to: 'cap1', at: 43, style: 'title', lang: 'de' } as never],
      cites: [{ at: 30, keys: ['knuth84'], prefix: 'see' } as never],
      fields: [{ at: 0, name: 'title', format: 'upper' } as never],
    },
    { id: 'c1', kind: 'cell', text: 'Fee', cell: { table: 't1', cols: 2, head: true, span: 2, width: 0.6 } as never },
    { id: 'c2', kind: 'cell', text: '', cell: { table: 't1', cols: 2, head: true, hidden: true } as never },
    { id: 'cap1', kind: 'caption', text: 'Fees', caption: { kind: 'equation' as never, of: 't1', numbering: 'roman' } as never },
    { id: 'im1', kind: 'image', text: '', image: { src: 'data:image/png;base64,iVBORw0KGgo=', alt: 'Logo', w: 320, align: 'wrap' as never, crop: [0, 0, 1, 1] } as never },
  ];
  return d;
}

const pick = (d: TypeDoc) => {
  const b = (id: string) => d.body.find(x => x.id === id)! as Block & Record<string, unknown>;
  return {
    marks: J(b('p1').marks), notes: J(b('p1').notes), refs: J(b('p1').refs), cites: J(b('p1').cites),
    fields: J(b('p1').fields), cell1: J(b('c1').cell), cell2: J(b('c2').cell), caption: J(b('cap1').caption),
    image: J(b('im1').image), type: J(d.type), styles: J(d.styles),
  };
};

ok(!!fw, 'type/src/forward.ts exists (parse keeps, render sanitizes)');

H('1. a later build\'s keys and values survive parse → save byte for byte');
{
  const src = futureFile();
  const want = pick(src);
  const p = parseDoc(J(src));
  ok(p.ok, 'the future file parses');
  if (p.ok) {
    const got = pick(p.doc);
    for (const k of Object.keys(want) as Array<keyof typeof want>) {
      ok(got[k] === want[k], `${k} kept verbatim${got[k] === want[k] ? '' : `\n          want ${want[k]}\n          got  ${got[k]}`}`);
    }
    const again = parseDoc(J(p.doc));
    ok(again.ok && J(again.doc) === J(p.doc), 'a second open + save is a fixed point');
  }
}

H('2. a signature over the future file verifies after open + save');
{
  const src = futureFile();
  const key = await newKey();
  src.historySalt = newHistorySalt();
  const s = await sign(src as never, key, { name: 'Newer build' });
  const before = await verify(src as never, s);
  ok(before.ok, 'the signature verifies on the file as written');
  const p = parseDoc(J(src));
  if (p.ok) {
    const after = await verify(p.doc as never, s);
    ok(after.ok, `it still verifies after an older build opened it (${after.why ?? 'ok'})`);
    const saved = parseDoc(J(p.doc));
    if (saved.ok) {
      const reopened = await verify(saved.doc as never, s);
      ok(reopened.ok, `and after it saved and reopened it (${reopened.why ?? 'ok'})`);
    }
  }
}

H('3. renderers fall back for what they do not understand');
{
  const index = new Map([['cap1', { id: 'cap1', label: 'Table 1', kind: 'table' as const, n: 1 }]]);
  const r = refText(index as never, { to: 'cap1', at: 0, style: 'title' as never }, { pageOf: () => 4 });
  ok(r.ok && r.text === 'Table 1', `an unknown reference style draws as the label (${J(r.text)})`);
  ok(imageFraction(320) === undefined && imageFraction(0.5) === 0.5 && imageFraction('1' as never) === undefined,
     'an image width outside (0, 1] draws full width; a fraction is used');

  const p = parseDoc(J(futureFile()));
  if (p.ok) {
    const metrics: Metrics = { ms: 0, pages: [{ n: 1, start: 0, end: Infinity, notes: ['n1'], reserved: 20 }] };
    let html = '';
    try { html = buildPrintDocument(p.doc, metrics); } catch (e) { ok(false, `print threw: ${(e as Error).message}`); }
    ok(!!html, 'the future file prints');
    ok(!/width:32000%/.test(html), 'print does not draw a 32000% wide picture');
    ok(html.includes('data-align="wrap"'), 'an unknown picture alignment reaches print only as an escaped data attribute');
  }
  // hostile values of the kept fields reach print escaped
  const evil = futureFile();
  (evil.body[4].image as Record<string, unknown>).align = '"><script>x</script>';
  const pe = parseDoc(J(evil));
  if (pe.ok) {
    const html = buildPrintDocument(pe.doc, { ms: 0, pages: [{ n: 1, start: 0, end: Infinity, notes: [], reserved: 0 }] });
    ok(!html.includes('<script>x'), 'a hostile picture alignment is escaped in print');
  }
}

H('4. editing a paragraph keeps a later build\'s keys on its marks and anchors');
{
  const prev: Mark[] = [{ t: 'b', from: 0, to: 7, weight: 650 } as Mark, { t: 'i', from: 8, to: 9 }];
  // what readBlock gets from the DOM after the author typed at the front
  const fromDom: Mark[] = [{ t: 'b', from: 2, to: 9 }, { t: 'i', from: 10, to: 11 }];
  const key = (m: Mark) => `${m.t}\u0000${m.href ?? ''}`;
  const out = carryExtras(prev, fromDom, MARK_KEYS, key);
  ok(J(out) === J([{ weight: 650, t: 'b', from: 2, to: 9 }, { t: 'i', from: 10, to: 11 }]),
     `the bold run keeps its weight, offsets come from the edit (${J(out)})`);
  const notes = carryExtras([{ id: 'n1', at: 3, kind: 'endnote' } as never], [{ id: 'n1', at: 5 }], NOTE_KEYS, (n: { id: string }) => n.id);
  ok(J(notes) === J([{ kind: 'endnote', id: 'n1', at: 5 }]), 'a note anchor keeps its extra key by note id');
  ok(J(carryExtras([], fromDom, MARK_KEYS, key)) === J(fromDom), 'nothing to carry, nothing changed');
  ok(extrasOf({ __proto__: { x: 1 }, t: 'b' } as never, MARK_KEYS) === undefined, '__proto__ is never carried');
}

H('4b. a mark of a type this build does not draw survives an edit to its paragraph');
{
  const { keepUnseenMarks } = await import('../type/src/inline.ts') as { keepUnseenMarks?: (p: Mark[] | undefined, a: string, b: string, n: Mark[]) => Mark[] };
  ok(typeof keepUnseenMarks === 'function', 'inline.ts keepUnseenMarks exists');
  if (keepUnseenMarks) {
    const prev: Mark[] = [{ t: 'b', from: 0, to: 7 }, { t: 'highlight' as Mark['t'], from: 8, to: 10, color: 'yellow' } as Mark];
    const out = keepUnseenMarks(prev, 'Payment is due', 'XPayment is due', [{ t: 'b', from: 1, to: 8 }]);
    ok(J(out) === J([{ t: 'b', from: 1, to: 8 }, { t: 'highlight', from: 9, to: 11, color: 'yellow' }]),
       `typing before it moves it; it is not dropped (${J(out)})`);
    const del = keepUnseenMarks(prev, 'Payment is due', 'Payment due', []);
    ok(del.length === 0, 'deleting every character it covered removes it, as for any mark');
    const none = [{ t: 'b' as const, from: 0, to: 3 }];
    ok(keepUnseenMarks([{ t: 'i', from: 0, to: 2 }], 'abc', 'abcd', none) === none, 'nothing unseen, nothing touched');
  }
}

H('5. marks: extra keys are part of a run\'s identity');
{
  const a = normalize([{ t: 'b', from: 0, to: 3, x: 1 } as Mark, { t: 'b', from: 3, to: 6, x: 1 } as Mark], 10);
  ok(a.length === 1 && J(a[0]) === J({ t: 'b', from: 0, to: 6, x: 1 }), 'two runs with the same extras merge, keeping them');
  const b = normalize([{ t: 'b', from: 0, to: 3, x: 1 } as Mark, { t: 'b', from: 3, to: 6, x: 2 } as Mark], 10);
  ok(b.length === 2, 'two runs that differ only in an extra key stay two');
  const c = normalize([{ t: 'b', from: 0, to: 6 }], 10);
  ok(J(c) === J([{ t: 'b', from: 0, to: 6 }]), 'a plain mark is unchanged');
}

H('6. the deliberate clamps still clamp (DECISIONS.md 2026-12-21)');
{
  const d = emptyDoc();
  d.body = [
    { id: 'l1', kind: 'ul', text: 'deep', level: 400 },
    { id: 'x1', kind: 'para', text: 'x', align: 'distribute' as never, sb: -5 },
    { id: 'i1', kind: 'image', text: '', image: { src: 'javascript:alert(1)' } },
    { id: 'c1', kind: 'cell', text: '', cell: { table: 't', cols: 500 } },
  ];
  const p = parseDoc(J(d));
  if (p.ok) {
    const b = (id: string) => p.doc.body.find(x => x.id === id)!;
    ok(b('l1').level === 5, 'a list level is still clamped (a billion nested lists once killed the process)');
    ok(b('x1').align === undefined && b('x1').sb === undefined, 'paragraph layout values outside the known set are still dropped (they reach CSS unescaped in layout.ts)');
    ok(b('i1').kind === 'para', 'an unsafe picture source is still refused');
    ok(b('c1').cell?.cols === 20, 'a table wider than MAX_TABLE_COLS is still clamped');
  }
}

H('7. a block of a KIND a later build wrote is kept, shown read-only, printed as its words');
{
  /** a file whose body holds two blocks of kinds this build has never heard of */
  const future = (): TypeDoc => {
    const d = emptyDoc();
    d.docId = 'doc-forward-kinds';
    d.historySalt = 'AAAAAAAAAAAAAAAAAAAAAA';
    d.footnotes = { n1: 'Before.', n2: 'Inside the callout.', n3: 'After.' };
    d.body = [
      { id: 'a', kind: 'para', text: 'Opening words.', notes: [{ id: 'n1', at: 14 }] },
      { id: 'k1', kind: 'callout' as never, text: 'Heads up: the fee changes in 2027.',
        marks: [{ t: 'b', from: 0, to: 8 }, { t: 'glow' as Mark['t'], from: 10, to: 13, hue: 30 } as Mark],
        notes: [{ id: 'n2', at: 34 }], tone: 'warning', icon: 'alert', level: 2,
        cell: { table: 'ghost', cols: 3 } } as never,
      { id: 'k2', kind: 'h4' as never, text: 'Sub-sub-heading', numbered: true } as never,
      { id: 'z', kind: 'para', text: 'Closing words.', notes: [{ id: 'n3', at: 14 }] },
    ];
    return d;
  };
  const isKnownKind = (modelNs as { isKnownKind?: (k: unknown) => boolean }).isKnownKind;
  ok(typeof isKnownKind === 'function', 'model.ts exports isKnownKind');
  if (isKnownKind) {
    ok(isKnownKind('para') && isKnownKind('embed') && !isKnownKind('callout') && !isKnownKind('constructor'),
       'isKnownKind answers for this build\'s kinds only');
  }
  const src = future();
  const p = parseDoc(J(src));
  ok(p.ok, 'the file parses');
  if (p.ok) {
    const b = (id: string) => J(p.doc.body.find(x => x.id === id));
    const s0 = (id: string) => J(src.body.find(x => x.id === id));
    ok(b('k1') === s0('k1'), `the 'callout' block is kept verbatim — kind, marks (incl. an unknown one), notes, its own keys${b('k1') === s0('k1') ? '' : `\n          want ${s0('k1')}\n          got  ${b('k1')}`}`);
    ok(b('k2') === s0('k2'), `the 'h4' block is kept verbatim${b('k2') === s0('k2') ? '' : `\n          got  ${b('k2')}`}`);
    ok(!p.repaired.some(r => /callout|h4/.test(r)), 'keeping them is not reported as a repair');
    const again = parseDoc(J(p.doc));
    ok(again.ok && J(again.doc.body) === J(p.doc.body), 'a second open + save is a fixed point');
    ok(plainText(p.doc).includes('Heads up: the fee changes in 2027.') && plainText(p.doc).includes('Sub-sub-heading'),
       'plainText includes their words');
    ok(wordCount(p.doc) === wordCount({ ...p.doc, body: p.doc.body.map(x => ({ ...x, kind: 'para' as const })) }),
       `wordCount counts them like paragraphs (${wordCount(p.doc)})`);
  }
  // malformed kinds are still repaired: not a string, empty, markup, a prototype name
  for (const bad of [42, '', '<p>', 'constructor', 'toString', '__proto__', 'x'.repeat(40)]) {
    const d = emptyDoc();
    d.body = [{ id: 'q', kind: bad as never, text: 'words' }];
    const r = parseDoc(J(d));
    ok(r.ok && r.doc.body[0].kind === 'para' && r.doc.body[0].text === 'words',
       `a malformed kind ${J(bad).slice(0, 24)} is still read as a paragraph, words kept`);
  }

  // signatures: a newer build signs, this one opens and saves
  const signed = future();
  const key = await newKey();
  signed.historySalt = newHistorySalt();
  const sig = await sign(signed as never, key, { name: 'Newer build' });
  const op = parseDoc(J(signed));
  if (op.ok) {
    const v1 = await verify(op.doc as never, sig);
    ok(v1.ok, `a signature over blocks of unknown kinds verifies after open (${v1.why ?? 'ok'})`);
    const sv = parseDoc(J(op.doc));
    if (sv.ok) {
      const v2 = await verify(sv.doc as never, sig);
      ok(v2.ok, `…and after save + reopen (${v2.why ?? 'ok'})`);
    }
    // and it still notices a real change inside one
    const tampered = JSON.parse(J(op.doc)) as TypeDoc;
    tampered.body[1].text = 'Heads up: the fee changes in 2029.';
    const v3 = await verify(tampered as never, sig);
    ok(!v3.ok, 'a changed word inside the unknown block breaks the signature, as it should');
  }


  // nothing that rewrites text may edit it: find & replace, review, {{tokens}}
  if (p.ok) {
    const d = JSON.parse(J(p.doc)) as TypeDoc;
    const k1 = J(d.body[1]);
    ok(!findMatches(d.body, 'fee').some(m => m.id === 'k1'), 'find does not match inside it (it is read-only)');
    const r = replaceAll(d.body, 'fee', 'FEE');
    ok(J(r.body[1]) === k1, 'Replace all leaves it untouched');
    const t = JSON.parse(J(p.doc)) as TypeDoc;
    t.track = true;
    t.body[1].marks = [...(t.body[1].marks ?? []), { t: 'ins', from: 0, to: 5, by: 'newer', at: '2026-01-01' }];
    t.body[1].text = t.body[1].text.replace('{{x}}', '');
    t.body[0].marks = [{ t: 'ins', from: 0, to: 7, by: 'me', at: '2026-01-01' }];
    const tk = J(t.body[1]);
    ok(changes(t).every(c => c.block !== 'k1') && changes(t).length === 1, 'review does not list its tracked changes');
    resolveAll(t, false);
    ok(J(t.body[1]) === tk && t.body[0].text === ' words.', 'reject all resolves the paragraph and leaves it untouched');
    const f = JSON.parse(J(p.doc)) as TypeDoc;
    f.body[1].text += ' {{title}}';
    f.body[0].text += ' {{title}}';
    const fk = J(f.body[1]);
    bindTokens(f, spliceText);
    ok(J(f.body[1]) === fk && !f.body[0].text.includes('{{title}}'), '"Turn {{…}} tokens into fields" converts the paragraph and leaves it untouched');
  }
  // the redline sees a change inside it
  if (p.ok) {
    const B = JSON.parse(J(p.doc)) as TypeDoc;
    B.body[1].text = 'Heads up: the fee changes in 2029.';
    const set = redline(p.doc as never, B as never, { author: 'counsel' });
    ok(set.changes.length > 0 && J(set.changes).includes('2029'), `the redline reports a change inside an unknown block (${set.changes.length} change(s))`);
  }

  // print and the preview: its words as a paragraph, never its kind as a tag
  if (p.ok) {
    const metrics: Metrics = { ms: 0, pages: [{ n: 1, start: 0, end: Infinity, notes: ['n1', 'n2', 'n3'], reserved: 30 }] };
    let html = '';
    try { html = buildPrintDocument(p.doc, metrics); } catch (e) { ok(false, `print threw: ${(e as Error).message}`); }
    ok(html.includes('Heads up') && html.includes('Sub-sub-heading'), 'print carries the words of both blocks');
    ok(!/<callout|<h4|<undefined/i.test(html), 'print never writes an unknown kind (or "undefined") as a tag');
    ok(/<p data-id="k1"[^>]*>/.test(html), 'the callout prints as a <p>');
    // the note inside the callout keeps its place in the numbering: its marker
    // is emitted in document order, between the notes before and after it
    const order = [...html.matchAll(/<sup class="t-note" data-note="(n\d)"/g)].map(m => m[1]).join(',');
    ok(order === 'n1,n2,n3', `footnote markers run through it in document order (${order})`);
    // a hostile kind name never reaches print
    const evil = future();
    (evil.body[1] as { text: string }).text = '</p><script>x</script>';
    const pe = parseDoc(J(evil));
    if (pe.ok) {
      const h2 = buildPrintDocument(pe.doc, metrics);
      ok(!h2.includes('<script>x'), 'its text is escaped in print');
    }
  }
}

// ── 8. no local edit changes a newer block, whichever command makes it ──────
{
  const { Store } = await import('../type/src/store.ts');
  const { emptyDoc: fresh } = await import('../type/src/model.ts');
  const cb = { id: 'c', kind: 'callout', text: 'the fee', tone: 'warn' };
  const d = fresh();
  d.body = [{ id: 'a', kind: 'para', text: 'A' }, { ...cb }, { id: 'b', kind: 'para', text: 'B' }] as typeof d.body;
  const s = new Store(d);
  const at = () => JSON.stringify(s.doc.body.find(b => b.id === 'c'));
  s.commit(x => { x.body[1].marks = [{ t: 'b', from: 0, to: 3 }]; }, { scope: { block: 'c' } });
  ok(at() === JSON.stringify(cb), 'a command scoped to a newer block changes nothing');
  s.undo();
  ok(s.doc.body[0].text === 'A' && at() === JSON.stringify(cb), 'and leaves no undo step');
  s.commit(x => { for (const b of x.body) { b.kind = 'h1'; b.align = 'center'; } });
  ok(at() === JSON.stringify(cb), 'a whole-document edit leaves the newer block as it was');
  ok(s.doc.body[0].kind === 'h1' && s.doc.body[2].align === 'center', 'and still edits the blocks around it');
  s.commit(x => { x.body.reverse(); x.body.shift(); });
  ok(s.doc.body[0].id === 'c' && at() === JSON.stringify(cb), 'it can still be moved');
  s.commit(x => { x.body = x.body.filter(b => b.id !== 'c'); });
  ok(at() === undefined, 'and deleted');
  s.undo();
  ok(at() === JSON.stringify(cb), 'and undo brings it back exactly');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
