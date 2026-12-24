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

// The caption, cross-reference, contents and embed rules print.ts copies from
// styles.css: every declaration but `color` must equal its `.t-paper` twin, with
// the paper's tokens resolved to their (light, always-white page) values.
const decls = (css: string, sel: string): Map<string, string> | null => {
  const flat = norm(css);
  const i = flat.indexOf(sel + '{');
  if (i < 0 || (i > 0 && !/[}]/.test(flat[i - 1]))) return null;
  const body = flat.slice(i + sel.length + 1, flat.indexOf('}', i));
  return new Map(body.split(';').filter(Boolean).map(d => {
    const k = d.indexOf(':'); return [d.slice(0, k), d.slice(k + 1)] as [string, string];
  }));
};
const tokens = new Map<string, string>();
for (const m of styles.slice(0, styles.indexOf('}')).matchAll(/(--[\w-]+):\s*([^;]+);/g)) tokens.set(m[1], m[2].trim());
const resolve = (v: string) => v.replace(/var\((--paper-[\w-]+)\)/g, (_, k) => tokens.get(k) ?? _);
const printCssText = buildPrintDocument(emptyDoc(), { ms: 0, pages: [{ n: 1, start: 0, end: Infinity, notes: [], reserved: 0 }] } as Metrics)
  .match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
const COPIED: Array<[string, string]> = [
  ['figcaption', '.t-paper figcaption'],
  ['.t-cap-num', '.t-paper .t-cap-num'],
  ['.t-xref', '.t-paper .t-xref'],
  ['.t-toc', '.t-paper .t-toc'],
  ['.t-toc-e', '.t-paper .t-toc-e'],
  ['.t-embed', '.t-paper .t-embed'],
  ['.t-embed-view', '.t-paper .t-embed-view'],
  ['.t-embed-view svg', '.t-paper .t-embed-view svg'],
  ['.t-embed figcaption', '.t-paper .t-embed figcaption'],
  ['.t-embed-missing', '.t-paper .t-embed-missing'],
];
for (const [pSel, sSel] of COPIED) {
  const p = decls(printCssText, pSel), sc = decls(styles, sSel);
  if (!p || !sc) { ok(false, `${pSel} is in print and ${sSel} in styles.css`); continue; }
  const diff: string[] = [];
  for (const [k, v] of sc) if (k !== 'color' && k !== 'cursor' && resolve(v) !== p.get(k)) diff.push(`${k}: ${resolve(v)} vs ${p.get(k) ?? '(none)'}`);
  for (const k of p.keys()) if (k !== 'color' && !sc.has(k)) diff.push(`${k} only in print`);
  ok(diff.length === 0, `print's ${pSel} has the editor's geometry${diff.length ? ` (${diff.join('; ')})` : ''}`);
}
// the embed override must come AFTER the generic rule, as in styles.css, or the
// generic one wins and an embed's provenance line prints at caption size
const flatP = norm(printCssText), flatS = norm(styles);
ok(flatP.indexOf('.t-embed figcaption{') > flatP.indexOf('}figcaption{') && flatS.indexOf('.t-paper .t-embed figcaption{') > flatS.indexOf('.t-paper figcaption{'),
  'the embed caption override follows the generic caption rule, in print as in styles.css');
ok(/--bad:/.test(printCssText), 'the print document defines the --bad token the formula rules use');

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
