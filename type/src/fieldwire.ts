// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The two pieces of fields.ts's feature that need toc.ts or model.ts at RUN
// time, wired from here so fields.ts itself imports neither.
//
// fields.ts is imported BY model.ts, so whatever it imports joins model.ts's
// own import graph: importing toc.ts there closes model → fields → toc →
// render → model, and toc runs against a half-evaluated render.ts (see the
// note above fields.ts `measure`). This module is loaded from registry.ts,
// beside toc.ts, long after model.ts has finished evaluating, so it can import
// all three statically.
//
// These used to be dynamic `import()`s inside fields.ts. In a single-file build
// they compile to Vite's lazy-import helper, which carries `import.meta.url`,
// and a bundle containing that cannot run as a classic script.

import { t } from './i18n.ts';
import { registerMenuItem, registerPaginated, registerReady } from './features.ts';
import { bindTokens, measure } from './fields.ts';
import { spliceText } from './model.ts';
import { pageOfY } from './toc.ts';
import { measureRefPages, setRefPages } from './xref.ts';
import type { Metrics } from './paginate.ts';

// ── cross-references to a page ('page' / 'both') — the other measured atom.
//
// Measured IN the pass (not in the fields' microtask), so a print built straight
// after a pass reads that pass's pages, never the one before. Filling a
// reference can change its length ("Table 1" → "Table 1 (page 5)"), which
// reflows its paragraph after the pass measured it — so a pass that changed a
// reference asks for one more, until the text stops changing (a fixed point).
// Bounded: a reference oscillating across a page boundary gets EXTRA_PASSES
// more passes per edit, then stops rather than looping. The request goes
// through 't-relayout', main.ts's own "the flow changed height" signal, which
// repaginates without marking the document dirty.
const EXTRA_PASSES = 2;
let extra = 0;
let requested = false;   // the pass now running is one this module asked for
let changed = false;     // the last pass changed a reference's text

registerPaginated((ctx, metrics, paper) => {
  const m = metrics as Metrics;
  if (!m?.pages?.length) return;
  if (!requested) extra = 0;
  requested = false;
  changed = measureRefPages(paper, ctx.store.doc, m.pages, pageOfY as never);
  if (changed && extra < EXTRA_PASSES) {
    extra++;
    requested = true;
    paper.dispatchEvent(new CustomEvent('t-relayout', { bubbles: true }));
  }
  // a microtask, as when this waited on the lazy import: measuring runs after
  // the pagination pass's other hooks, not in the middle of them
  queueMicrotask(() => measure(ctx, m, paper, pageOfY));
});

registerReady(ctx => {
  // A DIFFERENT document (a load, a replace, an undo across one) must not be
  // laid out with the last one's pages: caption ids are only unique within a
  // document, and a colliding id would paint "page 7" from the old file until
  // the first pass. Edits mutate the document in place, so its identity
  // changing is exactly "another document".
  let doc = ctx.store.doc;
  ctx.store.on(d => { if (d !== doc) { doc = d; setRefPages(); } });

  // PRINT CONVERGES TOO. Every print path repaginates once and prints from that
  // pass, so if that pass changed a reference's text the print would be laid
  // out from geometry the text no longer has. Settle first — passes until no
  // reference changes — then let the print path take its own (now unchanging)
  // pass. Capture phase, so this runs before main.ts's handlers; it prevents
  // nothing. main.ts prints on ANY ⌘/Ctrl + P, so this matches that, not ⌘P.
  const b = (window as unknown as { bento?: Record<string, unknown> }).bento;
  const paginate = () => (b?.paginate as (() => unknown) | undefined)?.();
  const settle = () => { for (let i = 0; i <= EXTRA_PASSES; i++) { paginate(); if (!changed) break; } };
  addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') settle();
  }, true);
  document.addEventListener('click', e => {
    if ((e.target as Element | null)?.closest?.('#print')) settle();
  }, true);
  for (const k of ['print', 'printHtml'] as const) {
    const orig = b?.[k];
    if (typeof orig === 'function') b![k] = (...a: unknown[]) => { settle(); return (orig as (...x: unknown[]) => unknown)(...a); };
  }
});

registerMenuItem({
  id: 'fields-from-tokens',
  label: () => t('Turn {{…}} tokens into fields'),
  order: 61,
  run: ctx => {
    let n = 0;
    ctx.store.breakRun();
    ctx.store.commit(d => { n = bindTokens(d, spliceText); });
    ctx.editor.render();
    ctx.refresh();
    ctx.toast(n
      ? t('{n} field(s) created from tokens').replace('{n}', String(n))
      : t('No {{…}} tokens found in this document'));
  },
});
