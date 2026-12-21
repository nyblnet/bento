// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Templates — the documents "Start from a template…" starts from.
//
// DOM-FREE, like bento/slides' starterdeck.ts: every template is a function
// that BUILDS a fresh TypeDoc, so it can be checked in node
// (scripts/test-type-templates.ts) exactly as the app will open it — parsed,
// with zero repairs, unique ids, and nothing that would phone home.
//
// THE CONTENT IS ENGLISH, ON PURPOSE. A template's text is DOCUMENT content,
// and language never enters the document format (PLATFORM §3): the gallery's
// own labels follow the viewer's locale through t(); the letter you start from
// is a document someone will rewrite, not chrome.
//
// Each build calls emptyDoc(), so each document has a FRESH docId and no
// `collab` at all — it is dormant until somebody saves or shares it, which is
// the rule that keeps a template someone is kicking the tyres on from ever
// connecting to a relay (PLATFORM §5).
//
// What a template is allowed to use is what the model already has: block
// kinds, marks, footnotes, fields (date/title/page), table cells with a
// caption, a contents block, citations against `doc.bibliography`, and both
// kinds of mathematics. Nothing here is a new format feature.
//
// Two rules from the format work in flight, held here and by the rig:
//   · no "\n" inside a block's text — whether a soft break may live in a block
//     is undecided, so a template never makes one;
//   · every cell of a table carries the same `cols`, and every row is full.

import { emptyDoc, uid, type Block, type BlockKind, type TypeDoc } from './model.ts';
import type { Mark } from './inline.ts';
import type { FieldRef } from './fields.ts';
import type { Bibliography } from './cite/types.ts';
import { t } from './i18n.ts';

export interface Template {
  id: string;
  /** gallery label — resolved at render time, never at import */
  name: () => string;
  /** one line under the name */
  blurb: () => string;
  build(): TypeDoc;
}

// ──────────────────────────────────────────────────────────────── builders

type Extra = Partial<Omit<Block, 'id' | 'kind' | 'text'>>;
const blk = (kind: BlockKind, text: string, extra: Extra = {}): Block => ({ id: uid(), kind, text, ...extra });
const p = (text: string, extra: Extra = {}) => blk('para', text, extra);
const h1 = (text: string, extra: Extra = {}) => blk('h1', text, extra);
const h2 = (text: string, extra: Extra = {}) => blk('h2', text, extra);
const h3 = (text: string, extra: Extra = {}) => blk('h3', text, extra);
const ul = (text: string, level = 0) => blk('ul', text, level ? { level } : {});
const ol = (text: string, level = 0) => blk('ol', text, level ? { level } : {});
const quote = (text: string) => blk('quote', text);

/** Marks over the first occurrence of each phrase. */
function marked(kind: BlockKind, text: string, spans: Array<[Mark['t'], string]>, extra: Extra = {}): Block {
  const marks: Mark[] = [];
  for (const [mt, phrase] of spans) {
    const from = text.indexOf(phrase);
    if (from < 0) throw new Error(`template: "${phrase}" is not in "${text}"`);
    marks.push({ t: mt, from, to: from + phrase.length });
  }
  marks.sort((a, b) => a.from - b.from);
  return blk(kind, text, { ...extra, marks });
}

/** A block that ends with a field atom — "Date: " + {{date}}. */
const withField = (kind: BlockKind, text: string, name: string, extra: Extra = {}): Block =>
  blk(kind, text, { ...extra, fields: [{ at: text.length, name } satisfies FieldRef] });

/**
 * A table: a run of cell blocks sharing one table id, every row padded to the
 * widest, the first row the header. Returns the cells and the table id, which
 * a caption's `of` points at.
 */
function table(rows: string[][], head = true): { cells: Block[]; id: string } {
  const id = uid('t');
  const cols = Math.max(...rows.map(r => r.length));
  const cells: Block[] = [];
  rows.forEach((row, r) => {
    for (let c = 0; c < cols; c++) {
      cells.push(blk('cell', row[c] ?? '', { cell: { table: id, cols, ...(head && r === 0 ? { head: true } : {}) } }));
    }
  });
  return { cells, id };
}

const caption = (kind: 'table' | 'figure', text: string, of?: string): Block =>
  blk('caption', text, { caption: { kind, ...(of ? { of } : {}) } });

/** Start a document: fresh identity, a title, the body. */
function doc(title: string, body: Block[], extra: Partial<TypeDoc> = {}): TypeDoc {
  const d = emptyDoc();
  d.title = title;
  d.body = body;
  Object.assign(d, extra);
  return d;
}

// ────────────────────────────────────────────────────────────── the gallery

function letter(): TypeDoc {
  return doc('Letter', [
    p('Alex Morgan', { align: 'right' }),
    p('14 Harbour Street, Bristol BS1 4QA', { align: 'right' }),
    withField('para', '', 'date', { align: 'right', sa: 24 }),
    p('Jordan Lee'),
    p('Head of Operations, Northwind Ltd'),
    p('2 Market Square, Leeds LS1 6DT', { sa: 24 }),
    p('Dear Jordan,'),
    p('Thank you for meeting with me last week. I am writing to confirm what we agreed and to set out the next steps, so that we both have the same record of them.'),
    p('As discussed, I will deliver the first draft of the report by the end of the month, and we will review it together in the week that follows. Any changes you would like before then are welcome — a short note is all it takes.'),
    p('I look forward to working with you.', { sa: 24 }),
    p('Yours sincerely,', { sa: 36 }),
    p('Alex Morgan'),
  ]);
}

function memo(): TypeDoc {
  return doc('Memo', [
    h1('Memorandum', { role: 'title' }),
    marked('para', 'To: All staff', [['b', 'To:']]),
    marked('para', 'From: Priya Shah, Office Manager', [['b', 'From:']]),
    withField('para', 'Date: ', 'date', { marks: [{ t: 'b', from: 0, to: 5 }] }),
    marked('para', 'Re: Office move on 3 March', [['b', 'Re:']], { sa: 20 }),
    p('The office moves to the fourth floor over the weekend of 1–2 March. Everything you need to know is below; please read it before Friday.'),
    h2('What to do'),
    ul('Pack your desk into the crates provided by Thursday evening.'),
    ul('Label each crate with your name and new desk number.'),
    ul('Take laptops and anything valuable home with you.'),
    h2('On Monday'),
    p('Your new desk number is on the floor plan by the lifts. IT will be on hand from 8 a.m. to help with screens and docks.'),
    p('Questions to me, in person or by email.'),
  ]);
}

function nda(): TypeDoc {
  return doc('Mutual Non-Disclosure Agreement', [
    h1('Mutual Non-Disclosure Agreement', { role: 'title' }),
    withField('para', 'This Agreement is made on ', 'date', { sa: 4 }),
    marked('para', 'between Acme Corporation ("Acme") and Northwind Ltd ("Northwind"), each a "Party".',
      [['b', 'Acme Corporation'], ['b', 'Northwind Ltd']]),
    h2('1. Purpose'),
    p('The Parties wish to discuss a possible business relationship (the "Purpose") and, in doing so, may disclose confidential information to each other.'),
    h2('2. Confidential Information'),
    p('"Confidential Information" means any information disclosed by one Party to the other, in any form, that is marked confidential or that a reasonable person would understand to be confidential.'),
    p('It does not include information that is or becomes public through no fault of the recipient, that the recipient already lawfully held, or that the recipient develops independently.'),
    h2('3. Obligations'),
    p('Each Party shall:'),
    ol('use the other Party\u2019s Confidential Information only for the Purpose;'),
    ol('not disclose it to anyone except its employees and advisers who need to know it and are bound by duties of confidence no less protective than these; and'),
    ol('protect it with at least the care it uses for its own confidential information, and never less than reasonable care.'),
    h2('4. Term'),
    p('This Agreement lasts two years from the date above. The obligations in clause 3 survive for three years after it ends.'),
    h2('5. Return of information'),
    p('On request, each Party shall return or destroy the other\u2019s Confidential Information, except copies it must keep by law.'),
    h2('6. Governing law'),
    p('This Agreement is governed by the laws of England and Wales, and the courts of England have exclusive jurisdiction.'),
    h2('Signed'),
    p('For Acme Corporation: ______________________'),
    p('For Northwind Ltd: ______________________'),
  ]);
}

function services(): TypeDoc {
  const pay = table([
    ['Milestone', 'Due', 'Amount'],
    ['Signature of this Agreement', 'On signing', '$12,000'],
    ['Delivery of the design', '30 days after signing', '$18,000'],
    ['Final acceptance', 'On acceptance', '$10,000'],
    ['Total', '', '$40,000'],
  ]);
  const d = doc('Services Agreement', [
    h1('Services Agreement', { role: 'title' }),
    withField('para', 'Dated ', 'date'),
    marked('para', 'between Acme Corporation (the "Client") and Studio Nine LLC (the "Provider").',
      [['b', 'Acme Corporation'], ['b', 'Studio Nine LLC']]),
    h2('1. Services'),
    p('The Provider shall perform the services described in Schedule A (the "Services") with reasonable skill and care, and in accordance with good industry practice.'),
    h2('2. Term'),
    p('This Agreement starts on the date above and continues until the Services are accepted, unless ended earlier under clause 7.'),
    h2('3. Fees and payment'),
    p('The Client shall pay the fees in the table below. Each invoice is payable within 30 days of receipt, without set-off.'),
    ...pay.cells,
    caption('table', 'Payment schedule', pay.id),
    h2('4. Intellectual property'),
    p('On full payment, all rights in the deliverables pass to the Client. The Provider keeps its pre-existing tools and know-how, and grants the Client a perpetual licence to use them as part of the deliverables.'),
    h2('5. Confidentiality'),
    p('Each party shall keep the other\u2019s confidential information secret and use it only to perform this Agreement.'),
    h2('6. Liability'),
    p('Neither party is liable for indirect or consequential loss. Each party\u2019s total liability is capped at the fees paid under this Agreement.'),
    h2('7. Termination'),
    p('Either party may end this Agreement on 30 days\u2019 written notice. The Client shall pay for Services performed up to the date of termination.'),
    h2('8. General'),
    p('This Agreement is the entire agreement between the parties. Any change must be in writing and signed by both. It is governed by the laws of the State of New York.'),
    h2('Schedule A — Services', { role: 'unnumbered' }),
    ul('Discovery workshop and written brief'),
    ul('Visual design for web and mobile'),
    ul('Two rounds of revisions'),
  ]);
  // a footnote on the payment clause, so the template shows how one reads
  const clause = d.body.find(b => b.text.startsWith('The Client shall pay the fees'))!;
  const nid = uid('n');
  d.footnotes[nid] = 'Time runs from receipt of a valid invoice at the Client\u2019s registered address.';
  clause.notes = [{ id: nid, at: clause.text.indexOf('within 30 days of receipt') + 'within 30 days of receipt'.length }];
  return d;
}

function resume(): TypeDoc {
  return doc('Résumé', [
    h1('Sam Rivera', { role: 'title', align: 'center' }),
    p('Product designer · sam.rivera@example.com · +1 555 0134 · Portland, OR', { align: 'center', sa: 18 }),
    h2('Profile'),
    p('Product designer with eight years of experience shaping tools people use every day. I like hard problems, plain language and shipping.'),
    h2('Experience'),
    marked('para', 'Senior Product Designer — Northwind, 2021–present', [['b', 'Senior Product Designer']]),
    ul('Led the redesign of the billing flow; support tickets fell by a third.'),
    ul('Built and ran the design system used by four product teams.'),
    marked('para', 'Product Designer — Fabrikam, 2017–2021', [['b', 'Product Designer']]),
    ul('Designed the mobile app from first sketch to 1 million downloads.'),
    ul('Ran weekly usability sessions and shared the findings company-wide.'),
    h2('Education'),
    marked('para', 'BA Interaction Design — Portland State University, 2017', [['b', 'BA Interaction Design']]),
    h2('Skills'),
    p('Interaction design · Prototyping · User research · Design systems · Accessibility · Facilitation'),
  ]);
}

function report(): TypeDoc {
  const t1 = table([
    ['Region', 'Q1', 'Q2', 'Change'],
    ['North', '1,240', '1,410', '+14%'],
    ['South', '980', '1,050', '+7%'],
    ['West', '1,560', '1,490', '−4%'],
  ]);
  return doc('Quarterly Report', [
    h1('Quarterly Report', { role: 'title' }),
    p('Second quarter · Prepared by the Operations team', { sa: 18 }),
    blk('toc', 'Contents'),
    h2('Summary', { breakBefore: true }),
    p('Sales rose in two of three regions this quarter. This report sets out the figures, what drove them, and what we recommend for the next quarter.'),
    h2('Results'),
    h3('By region'),
    p('The table below compares unit sales across the first two quarters.'),
    ...t1.cells,
    caption('table', 'Units sold by region', t1.id),
    h3('What drove the change'),
    ul('A new distributor in the North from April.'),
    ul('A price change in the South, held for the whole quarter.'),
    ul('Supply delays in the West through May.'),
    h2('Recommendations'),
    ol('Extend the North distributor agreement for a further year.'),
    ol('Review West supply contracts before the end of Q3.'),
    ol('Report again at the end of the next quarter.'),
    h2('Appendix', { role: 'unnumbered' }),
    p('Figures are unaudited and rounded to the nearest unit.'),
  ]);
}

const PAPER_BIB: Bibliography = {
  knuth1984: { type: 'book', author: 'Knuth, Donald E.', title: 'The TeXbook', year: '1984', publisher: 'Addison-Wesley' },
  lamport1994: { type: 'book', author: 'Lamport, Leslie', title: 'LaTeX: A Document Preparation System', edition: '2', year: '1994', publisher: 'Addison-Wesley' },
  bringhurst2004: { type: 'book', author: 'Bringhurst, Robert', title: 'The Elements of Typographic Style', year: '2004', publisher: 'Hartley & Marks' },
};

function paper(): TypeDoc {
  const intro1 = 'Good typesetting has long been described as a set of rules about measure, leading and rhythm.';
  const intro2 = 'This paper asks how much of that craft survives when a document is exchanged as a single file rather than as print.';
  const method = 'We model the cost of a line break with the familiar penalty form';
  const eq = '\\text{cost}(b) = \\sum_{i=1}^{n} \\left( \\frac{w_i - \\ell}{\\ell} \\right)^2 + \\lambda \\, p_b';
  const after = 'where w is the natural width of line i, \u2113 the target measure, and p a penalty for breaking at b. Smaller values read better.';
  const lam = '\\lambda = 0.4';
  const inline = `For the documents we measured, ${lam} gave the most even texture.`;
  const lambdaAt = inline.indexOf(lam);
  return doc('A Study of Typeset Documents', [
    h1('A Study of Typeset Documents', { role: 'title', align: 'center' }),
    p('A. Author · Department of Typography · University of Somewhere', { align: 'center', sa: 18 }),
    h2('Abstract', { role: 'unnumbered' }),
    quote('We describe how classical typesetting rules carry over to documents that are exchanged as self-contained files, and measure the effect of one line-breaking parameter on the evenness of a page.'),
    h2('Introduction'),
    p(intro1, { cites: [{ at: intro1.length - 1, keys: ['bringhurst2004'] }] }),
    p(intro2),
    h2('Method'),
    p(method, { cites: [{ at: method.length, keys: ['knuth1984'] }] }),
    blk('math', eq),
    p(after),
    h2('Results'),
    p(inline, { marks: [{ t: 'math', from: lambdaAt, to: lambdaAt + lam.length }] }),
    h2('Conclusion'),
    p('Much of the craft carries over, provided the file keeps its own page boxes rather than leaving them to every reader to recompute.',
      { cites: [{ at: 0, keys: ['lamport1994'] }] }),
  ], { bibliography: PAPER_BIB, citeStyle: 'numeric' });
}

function notes(): TypeDoc {
  return doc('Meeting Notes', [
    h1('Meeting notes', { role: 'title' }),
    withField('para', 'Date: ', 'date', { marks: [{ t: 'b', from: 0, to: 5 }] }),
    marked('para', 'Attendees: Priya, Jordan, Alex, Sam', [['b', 'Attendees:']]),
    marked('para', 'Purpose: agree the launch plan for the spring release', [['b', 'Purpose:']], { sa: 18 }),
    h2('Agenda'),
    ol('Status of the release'),
    ol('Launch plan'),
    ol('Any other business'),
    h2('Notes'),
    ul('The release is on track; two bugs remain open.'),
    ul('Marketing wants a week\u2019s notice before launch.'),
    ul('Support has asked for a short guide for the help desk.', 1),
    h2('Decisions'),
    ul('Launch on 14 April, if both bugs are closed by 7 April.'),
    h2('Action items'),
    ol('Jordan — close the two open bugs by 7 April.'),
    ol('Alex — draft the help-desk guide by 10 April.'),
    ol('Priya — confirm the launch date with Marketing.'),
  ]);
}

function invoice(): TypeDoc {
  const items = table([
    ['Description', 'Qty', 'Rate', 'Amount'],
    ['Design workshop', '1', '$1,200.00', '$1,200.00'],
    ['Interface design (days)', '6', '$800.00', '$4,800.00'],
    ['Revisions (hours)', '4', '$120.00', '$480.00'],
    ['', '', 'Subtotal', '$6,480.00'],
    ['', '', 'Tax (10%)', '$648.00'],
    ['', '', 'Total due', '$7,128.00'],
  ]);
  return doc('Invoice', [
    h1('Invoice', { role: 'title' }),
    marked('para', 'Studio Nine LLC · 120 Main Street, Springfield · billing@studionine.example', [['b', 'Studio Nine LLC']], { sa: 18 }),
    marked('para', 'Invoice number: 2026-014', [['b', 'Invoice number:']]),
    withField('para', 'Date: ', 'date', { marks: [{ t: 'b', from: 0, to: 5 }] }),
    marked('para', 'Due: within 30 days', [['b', 'Due:']], { sa: 18 }),
    marked('para', 'Bill to: Acme Corporation, 1 Infinite Loop, Cupertino', [['b', 'Bill to:']], { sa: 18 }),
    ...items.cells,
    p('', { sa: 12 }),
    h3('Payment'),
    p('Bank transfer to Studio Nine LLC · Account 0012 3456 · Routing 021 000 021'),
    p('Thank you for your business.'),
  ]);
}

/** The gallery, in the order it shows. */
export const TEMPLATES: readonly Template[] = [
  { id: 'blank', name: () => t('Blank document'), blurb: () => t('An empty page'), build: () => doc('Untitled', [p('')]) },
  { id: 'letter', name: () => t('Letter'), blurb: () => t('A formal letter, dated today'), build: letter },
  { id: 'memo', name: () => t('Memo'), blurb: () => t('To, from, date and a short brief'), build: memo },
  { id: 'nda', name: () => t('Mutual NDA'), blurb: () => t('A short two-way confidentiality agreement'), build: nda },
  { id: 'services', name: () => t('Services agreement'), blurb: () => t('Numbered clauses, a payment table and a schedule'), build: services },
  { id: 'resume', name: () => t('Résumé'), blurb: () => t('One page: profile, experience, skills'), build: resume },
  { id: 'report', name: () => t('Report'), blurb: () => t('Contents, sections and a captioned table'), build: report },
  { id: 'paper', name: () => t('Academic paper'), blurb: () => t('Abstract, citations and equations'), build: paper },
  { id: 'notes', name: () => t('Meeting notes'), blurb: () => t('Agenda, decisions and action items'), build: notes },
  { id: 'invoice', name: () => t('Invoice'), blurb: () => t('Line items with a total'), build: invoice },
];

export const templateById = (id: string): Template | undefined => TEMPLATES.find(x => x.id === id);
