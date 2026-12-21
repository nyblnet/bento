#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: print carries the editor's formula rules, and a display equation
// prints typeset.  node scripts/test-type-print-geometry.ts
//
// type/src/mathcss.ts is a COPY of the "Mathematics" section of styles.css,
// because print.ts builds its document as a string (and also runs here, in node,
// where a stylesheet cannot be imported). A copy drifts the first time someone
// edits one side, and the symptom is the one print.ts exists to prevent: on
// paper a line holding a formula has a different height from the one the editor
// paginated, and every line after it prints somewhere else. So the two are
// compared rule for rule, comments and whitespace aside.
//
// The geometry itself — every line on paper where the editor measured it — is
// scripts/test-type-print-geometry-browser.mjs; this is the cheap half.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPrintDocument } from '../type/src/print.ts';
import { emptyDoc } from '../type/src/model.ts';
import type { Metrics } from '../type/src/paginate.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

// imported dynamically so a tree without the module FAILS a row instead of
// crashing the rig before it reports anything
let MATH_CSS = '', printMathCss = (): string => '';
try { ({ MATH_CSS, printMathCss } = await import('../type/src/mathcss.ts')); } catch { /* reported below */ }
ok(MATH_CSS.length > 0, 'type/src/mathcss.ts exists and exports the formula rules');

const norm = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
  .replace(/\s*([{};:,>])\s*/g, '$1').trim();
const rules = (css: string) => norm(css).split('}').map(r => r.trim()).filter(Boolean);

const styles = readFileSync(fileURLToPath(new URL('../type/src/styles.css', import.meta.url)), 'utf8');
const from = styles.indexOf('.t-math {');
const to = styles.indexOf('the Math panel');
ok(from > 0 && to > from, 'styles.css still has its Mathematics section, where this rig looks for it');
const section = styles.slice(from, styles.lastIndexOf('/*', to));
const a = rules(section), b = rules(MATH_CSS);
ok(a.length > 20, `the section holds the formula rules (${a.length})`);
const onlyA = a.filter(r => !b.includes(r)), onlyB = b.filter(r => !a.includes(r));
ok(onlyA.length === 0, `every formula rule in styles.css is in mathcss.ts${onlyA.length ? ` (missing: ${onlyA[0]}})` : ''}`);
ok(onlyB.length === 0, `mathcss.ts has no rule styles.css lacks${onlyB.length ? ` (extra: ${onlyB[0]}})` : ''}`);
ok(JSON.stringify(a) === JSON.stringify(b), 'and in the same order (the cascade depends on it)');
ok(!printMathCss().includes('.t-paper'), 'print drops the .t-paper scope (its body is the paper)');
ok(printMathCss().includes('[data-kind="math"]'), 'print keeps the display-equation rule');

const doc = emptyDoc();
doc.body = [
  { id: 'p1', kind: 'para', text: 'Here x^2 holds.', marks: [{ t: 'math', from: 5, to: 8 } as never] },
  { id: 'eq', kind: 'math', text: '\\frac{a}{b}' },
];
const metrics: Metrics = { ms: 0, pages: [{ n: 1, start: 0, end: Infinity, notes: [], reserved: 0 }] } as Metrics;
const html = buildPrintDocument(doc, metrics);
ok(html.includes('line-height:1') || html.includes('line-height: 1;'), 'the print stylesheet sets formulas at line-height 1, as the layout engine assumes');
ok(/<div class="t-mathblock" data-id="eq" data-kind="math">/.test(html), 'a display equation prints as the editor draws it (t-mathblock, data-kind="math")');
const eqText = (html.split('data-id="eq"')[1] ?? '').replace(/<[^>]*>/g, '');
ok(!eqText.includes('\\frac') && /\bt-mfrac\b/.test(html), 'and typeset, not as its TeX source (the source rides only in data-tex, as on screen)');
ok(/class="t-math\b/.test(html), 'an inline formula prints typeset');
ok(html.includes('figcaption {'), 'captions have their geometry on paper');

console.log(`\n${checks - failures}/${checks} passed`);
process.exit(failures ? 1 : 0);
