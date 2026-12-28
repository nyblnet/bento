#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type defined terms.  node scripts/test-type-terms.ts
//
// terms.ts is a pure function from a document body to a report, which is why
// this rig needs no browser. It holds the analysis to a contract-shaped corpus
// and to the four things that would make the panel worse than nothing:
//
//   1. A FALSE DEFINITION. Quoted dialogue, a quoted sentence, a citation of a
//      heading, "The" at a sentence start — none of these define anything, and a
//      panel that lists them teaches a lawyer to ignore it.
//   2. WRONG POSITIONS. Every span must address `block.text` exactly, tracked
//      deletions included, because the caret and the highlights go there. A
//      struck definition must not count.
//   3. A WRONG ISSUE. "Used before definition" on the definition's own sentence
//      ("This Agreement (the "Agreement")") is the classic false alarm.
//   4. TIME. A document is attacker-controlled; the scan must stay linear. The
//      timing rows judge GROWTH (4× the input should cost about 4× the time),
//      not a fixed bound, so a busy machine does not make them flaky.

import { analyzeTerms, termShape, pluralOf, type TermsReport } from '../type/src/terms.ts';
import { parseDoc, emptyDoc, type Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : `  (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`);

let n = 0;
const B = (text: string, kind: Block['kind'] = 'para', extra: Partial<Block> = {}): Block =>
  ({ id: `b${++n}`, kind, text, ...extra });
const term = (r: TermsReport, name: string) => r.terms.find(t => t.term === name);
const names = (r: TermsReport) => r.terms.map(t => t.term);

// ───────────────────────────────────────────────────── a mutual NDA
console.log('A mutual NDA');
{
  const body = [
    B('Mutual Non-Disclosure Agreement', 'h1'),
    B('This Mutual Non-Disclosure Agreement (the "Agreement") is entered into by Acme Inc. (the "Discloser") and Beta Ltd (the "Recipient") (each, a "Party" and together the "Parties").'),
    B('1. Definitions', 'h2'),
    B('“Confidential Information” means any information disclosed by a Party to the other Party, whether before or after the Effective Date.'),
    B('"Effective Date" means the date on which the last Party signs this Agreement.'),
    B('"Purpose" has the meaning given in Section 2.'),
    B('"Representatives" shall mean a Party\'s employees and advisers.'),
    B('2. Obligations', 'h2'),
    B('The Recipient shall hold the Confidential Information in confidence and use it only for the Purpose. The Parties agree that the Supplier is not a party to this Agreement.'),
    B('He wrote "Please call me" on the envelope, and the heading "Remedies" in Section 5 applies. The Supplier invoices monthly; the Supplier is paid in arrears.'),
  ];
  const r = analyzeTerms(body);
  eq(names(r), ['Agreement', 'Confidential Information', 'Discloser', 'Effective Date', 'Parties', 'Party', 'Purpose', 'Recipient', 'Representatives'],
    'every definition found, alphabetically: inline (the "X"), chained (each, a "X" and together the "Y"), means / shall mean / has the meaning, curly and straight quotes');
  ok(!names(r).includes('Please call me'), 'quoted dialogue is not a definition');
  ok(!names(r).includes('Remedies'), 'a quoted heading citation is not a definition');
  eq(term(r, 'Confidential Information')!.uses.length, 1, 'Confidential Information: one use outside its definition');
  eq(term(r, 'Party')!.uses.length, 4, 'Party: four uses ("a Party", "the other Party", "the last Party", "a Party\'s"), plural owned by the defined "Parties"');
  eq(term(r, 'Parties')!.uses.length, 1, 'Parties: its own use, not counted under Party');
  eq(term(r, 'Representatives')!.issues, ['unused'], 'Representatives is defined and never used');
  eq(term(r, 'Agreement')!.issues, [], 'Agreement in the title heading and in its own defining sentence is not "used before definition"');
  eq(term(r, 'Effective Date')!.issues, ['before'], 'Effective Date used in an earlier paragraph than its definition');
  eq(term(r, 'Discloser')!.issues, ['unused'], 'Discloser defined but unused');
  eq(r.undefined.map(u => [u.phrase, u.uses.length]), [['Supplier', 2]],
    'heuristic: "the Supplier" twice mid-sentence and never defined; sentence-initial "The Supplier" does not count');
  const ci = term(r, 'Confidential Information')!;
  const d = ci.defs[0];
  eq(body[3].text.slice(d.from, d.to), 'Confidential Information', 'definition span addresses block.text exactly');
  for (const t of r.terms) for (const u of t.uses) {
    const text = body[u.index].text.slice(u.from, u.to);
    if (text !== t.term && text !== pluralOf(t.term)) ok(false, `use of ${t.term} spans "${text}"`);
  }
  ok(true, 'every use span reads as its term (or its plural)');
}

// ──────────────────────────────────────────── the sample MSA from main.ts
console.log('The sample Master Services Agreement');
{
  const body = [
    B('Master Services Agreement', 'h1'),
    B('1. Scope of Work', 'h2'),
    B('The Supplier shall provide the services described in Schedule A, exercising the degree of skill and care reasonably expected of a professional supplier of comparable services. Where Schedule A conflicts with this agreement, this agreement governs.'),
    B('The Supplier may not subcontract any part of the services without the prior written consent of the Customer, such consent not to be unreasonably withheld or delayed.'),
    B('2. Fees and Payment', 'h2'),
    B('Payment is due within 30 days of invoice, without set-off.'),
  ];
  const r = analyzeTerms(body);
  eq(r.terms, [], 'the sample defines nothing');
  eq(r.undefined, [], 'one sighting of "the Customer" is below the heuristic\'s threshold; "Schedule" is never a term');
}

// ───────────────────────────────────────────── tracked changes and bold
console.log('Tracked deletions, bold definitions, multi-word terms');
{
  const t1 = '"Old Term" means something. "Fee" means the fee.';
  const del = { t: 'del' as const, from: 0, to: t1.indexOf('"Fee"'), by: 'x', at: '2026-01-01' };
  const body = [
    B(t1, 'para', { marks: [del] }),
    B('Services means the work. The Fee is payable for the Services and the Statement of Work.', 'para',
      { marks: [{ t: 'b', from: 0, to: 8 }] }),
    B('"Statement of Work" means an order. Each Statement of Work, and every Statements of Work, binds.'),
    B('"Terms of" means nothing.'),
  ];
  const r = analyzeTerms(body);
  ok(!names(r).includes('Old Term'), 'a tracked-deleted definition defines nothing');
  const fee = term(r, 'Fee')!;
  eq(body[0].text.slice(fee.defs[0].from, fee.defs[0].to), 'Fee', 'positions after a deletion still address block.text');
  ok(!!term(r, 'Services'), 'a bold run followed by "means" is a definition');
  eq(term(r, 'Services')!.uses.length, 1, 'Services used once after its bold definition');
  eq(term(r, 'Statement of Work')!.uses.length, 3, 'a multi-word term with a connector, and its plural, matched');
  ok(!names(r).includes('Terms of'), 'a term may not end with a connector');
}

// ──────────────────────────────────────────── shapes and duplicates
console.log('Term shapes, duplicates, word boundaries');
{
  ok(termShape('Confidential Information') && termShape('Statement of Work') && termShape('R&D Plan'), 'term shapes accepted');
  ok(!termShape('please call me') && !termShape('Hello, world') && !termShape('A B C D E F G H I'), 'sentences, punctuation, > 8 words refused');
  ok(!termShape(' Padded') && !termShape(''), 'padding and empty refused');
  eq([pluralOf('Party'), pluralOf('Service'), pluralOf('Business'), pluralOf('Day')], ['Parties', 'Services', 'Businesses', 'Days'], 'plurals');
  const body = [
    B('"Customer" means Acme. "Customer" means Beta.'),
    B('The Customers and the CustomerX and Customer-facing staff and customer.'),
  ];
  const r = analyzeTerms(body);
  eq(term(r, 'Customer')!.issues, ['duplicate'], 'a term defined twice is flagged');
  eq(term(r, 'Customer')!.uses.map(u => body[u.index].text.slice(u.from, u.to)), ['Customers', 'Customer'],
    'word boundaries: "Customers" and "Customer-facing" count, "CustomerX" and lower-case "customer" do not');
}

// ─────────────────────────────────────────── unicode and odd input
console.log('Unicode, hostile and degenerate input');
{
  const body = [
    B('« Données » means data. „Vertrag“ means contract. 「契約」 means a contract.'),
    B('Die Données und der Vertrag und Vertrags gelten.'),
    B('"'.repeat(5000)),
    B('(((((((((("A" means x.'),
    B(''),
    B('x', 'image'),
  ];
  let r: TermsReport | null = null;
  try { r = analyzeTerms(body); } catch (e) { ok(false, `threw: ${String(e)}`); }
  ok(!!r, 'never throws on quote floods, unbalanced parentheses, empty and non-prose blocks');
  ok(!!term(r!, 'Données') && !!term(r!, 'Vertrag'), 'guillemets and German quotes define terms');
  eq(term(r!, 'Données')!.uses.length, 1, 'a padded-guillemet term matches its use exactly');
  ok(!!term(r!, 'A'), 'a definition inside deeply nested parentheses is still found');
}

// ───────────────────────────────── names are not uses (review of #1271)
console.log('A thing\'s own name is not a use of the words in it');
{
  const body = [
    B('This Master Services Agreement (this "Agreement") is made by Acme Corp. (the "Customer").'),
    B('"Fees" means money.'),
    B('"Services" means the work. The Customer pays Fees for the Services.'),
  ];
  const r = analyzeTerms(body);
  eq(term(r, 'Services')!.issues, [], '"Services" inside "Master Services Agreement (this "Agreement")" is the agreement\'s name, not a use before definition');
  eq(term(r, 'Services')!.uses.length, 1, 'Services: only its real use counts');
  eq(term(r, 'Customer')!.uses.length, 1, 'Customer: the use after the definition, not the "Acme Corp." name');
  const q = analyzeTerms([B('"Services" means work.'), B('"Annual Services Fee" means the list.')]);
  eq(term(q, 'Services')!.issues, ['unused'], 'a term inside another definition\'s own quoted name is not a use of it');
  const nb = [B('"Confidential Information" means secrets.'), B('Keep the Confidential\u00A0Information safe.')];
  const ci = analyzeTerms(nb).terms[0];
  eq(ci.uses.map(u => nb[u.index].text.slice(u.from, u.to).replace(/\s+/gu, ' ')), ['Confidential Information'],
    'a use spelled with a no-break space is matched, and its span reads as the term once whitespace is normalised');
}

// ────────────────────────────────────────────────── format untouched
console.log('The document is not touched');
{
  const d = emptyDoc();
  d.body = [B('"Fee" means money.'), B('The Fee is due.')];
  const before = JSON.stringify(d);
  analyzeTerms(d.body);
  eq(JSON.stringify(d), before, 'analysis does not mutate the document');
  const p = parseDoc(before);
  ok(p.ok && (p.ok ? p.repaired.length === 0 : false), 'document parses with zero repairs');
}

// ────────────────────────────────────────────────────── linear time
console.log('Linear time (growth, not a fixed bound)');
{
  const shapes: Array<[string, (k: number) => Block[]]> = [
    ['many definitions and uses', k => {
      const out: Block[] = [];
      for (let i = 0; i < k; i++) out.push(B(`"Term ${i} Alpha" means item ${i}. The Term ${i} Alpha and each Term ${(i * 7) % k} Alpha apply to the Supplier.`));
      return out;
    }],
    ['one huge block of quotes', k => [B('"Aa" means x. '.repeat(k * 10))]],
    ['unclosed quotes', k => [B('"Aaaa bbbb '.repeat(k * 10))]],
    ['determiner flood', k => [B('the Alpha the Beta such Gamma '.repeat(k * 8))]],
    ['parenthesis flood', k => [B('(the "X" and '.repeat(k * 10))]],
    // review of #1271: an open "(" followed by many non-defining quotes sliced
    // an ever-longer lead per quote — 20 s at 200 KB before the cap
    ['open parenthesis, many quotes', k => [B('(x ' + '"Alpha Beta" '.repeat(k * 10))]],
  ];
  for (const [name, make] of shapes) {
    const time = (k: number) => {
      const body = make(k);
      const s = performance.now();
      analyzeTerms(body);
      return performance.now() - s;
    };
    // best of three, after a warm-up at the small size: the first runs measure
    // the JIT, not the scan
    const best = (k: number) => Math.min(time(k), time(k), time(k));
    time(400);
    const small = best(400), big = best(1600);
    const growth = big / Math.max(small, 1);
    ok(big < 3000 && big < small * 10 + 60, `${name}: 4× input → ${growth.toFixed(1)}× time (${small.toFixed(0)} → ${big.toFixed(0)} ms)`);
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
