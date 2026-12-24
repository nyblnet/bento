#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type print: running heads, a watermark and line numbers TOGETHER.
//   node scripts/test-type-print-together.ts
//
// buildPrintDocument has two returns: one for a document with its own running
// heads, one for every other. The three features were built apart, and git
// merged line numbers into only the second one without a conflict — so a
// document with custom heads would have printed with no line numbers (and no
// watermark), while each feature's own rig stayed green.

import { buildPrintDocument } from '../type/src/print.ts';
import { emptyDoc } from '../type/src/model.ts';
import { setPassLines } from '../type/src/linenumcore.ts';
import type { Metrics } from '../type/src/paginate.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const metrics: Metrics = { ms: 0, pages: [
  { n: 1, start: 0, end: 700, notes: [], reserved: 0 },
  { n: 2, start: 700, end: Infinity, notes: [], reserved: 0 },
] };
setPassLines(metrics, [0, 1].map(page => ({ page, top: page * 700 + 10, height: 24, n: 1 })) as Parameters<typeof setPassLines>[1]);

const pagesOf = (extra: Record<string, unknown>, opts = {}) => {
  const doc = emptyDoc();
  doc.body = [{ id: 'a', kind: 'para', text: 'The parties agree.' }];
  Object.assign(doc, extra);
  return buildPrintDocument(doc, metrics, { pageNumbers: true, ...opts }).split('<section class="t-page">').slice(1);
};
const both = { watermark: { text: 'DRAFT' }, lineNumbers: {} };
const heads = { running: { head: { c: 'ACME CONFIDENTIAL' }, foot: { r: 'Page {{page}} of {{pages}}' } } };
const marked = (p: string) => p.includes('class="t-wm"') && p.includes('DRAFT');
const numbered = (p: string) => p.includes('class="t-ln"');

for (const [name, pages] of [
  ['its own running heads', pagesOf({ ...both, ...heads })],
  ['the default heads', pagesOf(both)],
  ['its own heads and a bare first page', pagesOf({ ...both, ...heads }, { bareFirstPage: true })],
] as const) {
  ok(pages.length === 2 && pages.every(marked), `with ${name}, every page carries the watermark`);
  ok(pages.every(numbered), `with ${name}, every page carries its line numbers`);
}
ok(pagesOf({ ...both, ...heads }).every(p => p.includes('ACME CONFIDENTIAL')), 'and the running head is on every page beside them');
ok(pagesOf(heads).every(p => !marked(p) && !numbered(p)), 'a document that asks for neither gets neither');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
