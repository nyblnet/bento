// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Line numbering — the half that measures, draws and edits. The rules (what is
// numbered, how a setting is read, how lines become numbers) are in
// linenumcore.ts, which print.ts reads too.
//
// MEASURED ONCE PER PAGINATION PASS, in the paginated hook, from the same
// geometry the paginator just used (paper space: y = 0 is the first line's
// top, exactly as paginate.ts measures it). The result is filed under the
// pass's own metrics object, which is what print.ts is handed — so the printed
// numbers are the numbers on screen, and a pass from another document can
// never be read for this one.
//
// NOTHING HERE MOVES TEXT. The numbers live in #deco, outside the editable,
// absolutely positioned in the left margin: they cannot reflow a line, so
// turning them on cannot change a page break (asserted by the browser rig),
// and there is no second pass to converge.
//
// A HOOK MUST NOT THROW. A bad value from a peer, or a DOM in an odd state,
// would otherwise abort repaginate before the outline, the page list and the
// signatures are painted. Everything below runs inside a try.

import { registerMenuItem, registerPaginated, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import type { Metrics } from './paginate.ts';
import { readPage } from './model.ts';
import {
  GAP, mergeLines, numberLines, readLineNumbers, setPassLines,
  type Line, type LineNumbers,
} from './linenumcore.ts';
import './linenums.css';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  return n;
};

/** Text nodes that are not lines to number: inside a table, or inside an atom
 *  (a picture, a display formula, an embed). */
const SKIP = 'table, [data-atomic]';

/**
 * Every visual line of numbered text in the flow, in paper space. The same
 * walk paginate.ts takes (one Range per text node, one rect per line), minus
 * tables and atoms, with the rects of one line merged into one.
 *
 * A LEAF BLOCK THAT YIELDS NO TEXT LINE still has a line box: an empty
 * paragraph (pleading paper numbers blank lines, as Word does) or one holding
 * only an inline object with no text of its own. For those the block's own box
 * is the line — only for leaf blocks, never for one that contains other
 * blocks (a list item holding a nested list), whose box spans many lines.
 */
function measureLines(paper: HTMLElement, marginTop: number): Line[] {
  const top0 = paper.getBoundingClientRect().top + marginTop;
  const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT, {
    acceptNode: n => {
      if (!n.nodeValue?.trim().length) return NodeFilter.FILTER_REJECT;
      return n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  const r = document.createRange();
  const rects: Line[] = [];
  const lit = new Set<Element>();
  let n: Node | null;
  while ((n = walker.nextNode())) {
    r.selectNodeContents(n);
    let any = false;
    for (const rect of Array.from(r.getClientRects())) {
      if (rect.height) { rects.push({ top: rect.top - top0, bottom: rect.bottom - top0 }); any = true; }
    }
    if (any) { const b = n.parentElement?.closest('[data-id]'); if (b) lit.add(b); }
  }
  for (const b of Array.from(paper.querySelectorAll<HTMLElement>('[data-id]'))) {
    if (lit.has(b) || b.closest(SKIP) || b.querySelector('[data-id]')) continue;
    // the block's own line box: the rects of its contents (an empty
    // paragraph's <br>, an inline object), or failing that its content box
    r.selectNodeContents(b);
    const own = Array.from(r.getClientRects()).filter(x => x.height);
    if (own.length) {
      for (const x of own) rects.push({ top: x.top - top0, bottom: x.bottom - top0 });
      continue;
    }
    const cs = getComputedStyle(b);
    const box = b.getBoundingClientRect();
    const top = box.top + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
    const bottom = box.bottom - (parseFloat(cs.paddingBottom) || 0) - (parseFloat(cs.borderBottomWidth) || 0);
    if (bottom - top > 0) rects.push({ top: top - top0, bottom: bottom - top0 });
  }
  return mergeLines(rects);
}

function paint(ctx: FeatureContext, metrics: Metrics, paper: HTMLElement): void {
  const deco = document.getElementById('deco');
  if (!deco) return;
  deco.querySelector('.t-ln-layer')?.remove();
  const opts = readLineNumbers(ctx.store.doc.lineNumbers);
  deco.classList.toggle('t-ln-on', !!opts);
  if (!opts) { setPassLines(metrics, []); return; }

  const page = readPage(ctx.store.doc.page as never);
  const lines = numberLines(metrics.pages, measureLines(paper, page.marginTop), opts);
  setPassLines(metrics, lines);

  // Where the text column starts, measured rather than assumed: the paper's
  // own left padding is the page's left margin, whichever field set it.
  const decoBox = deco.getBoundingClientRect();
  const paperBox = paper.getBoundingClientRect();
  const padLeft = parseFloat(getComputedStyle(paper).paddingLeft) || page.marginX;
  const right = paperBox.left - decoBox.left + padLeft - GAP;
  const top = paperBox.top - decoBox.top + page.marginTop;
  const W = 48;

  const layer = el('div', 't-ln-layer');
  layer.setAttribute('aria-hidden', 'true');
  const frag = document.createDocumentFragment();
  for (const l of lines) {
    const d = el('div', 't-ln');
    d.style.top = `${top + l.top}px`;
    d.style.height = d.style.lineHeight = `${l.height}px`;
    d.style.left = `${right - W}px`;
    d.style.width = `${W}px`;
    d.dataset.page = String(l.page + 1);
    d.textContent = String(l.n);
    frag.append(d);
  }
  layer.append(frag);
  deco.append(layer);
}

registerPaginated(((ctx: FeatureContext, metrics: Metrics, paper: HTMLElement) => {
  try { paint(ctx, metrics, paper); }
  catch (e) { console.warn('[type] line numbers not drawn', e); }
}) as never);

// ─────────────────────────────────────────────────────────────── the dialog

let open = false;

export function openLineNumbers(ctx: FeatureContext): void {
  if (open) return;
  open = true;
  const caret = ctx.editor.caret();
  const returnTo = document.activeElement as HTMLElement | null;
  const cur = readLineNumbers(ctx.store.doc.lineNumbers);
  const locked = ctx.store.locked;

  const back = el('div', 't-overlay');
  back.setAttribute('data-bento-transient', '');
  const card = el('div', 't-dlg t-lndlg');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const title = el('h2', 't-dlg-h');
  title.id = 't-lndlg-title';
  title.textContent = t('Line numbers');
  card.setAttribute('aria-labelledby', title.id);
  card.append(title);

  const blurb = el('p', 't-note');
  blurb.textContent = t('Numbers every line of text in the left margin, so a reader can cite “page 7, line 14”. Tables, pictures and formulas are not numbered.');
  card.append(blurb);

  // Native radios and a native select: keyboard and screen readers get them
  // for free, which a hand-built segmented control would have to earn.
  const group = el('div', 't-ln-modes');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', t('Line numbers'));
  const modes: Array<[string, string]> = [
    ['off', t('Off')],
    ['page', t('Restart each page')],
    ['continuous', t('Continuous')],
  ];
  const radios: HTMLInputElement[] = [];
  for (const [value, label] of modes) {
    const lab = el('label', 't-ln-mode');
    const r = el('input');
    r.type = 'radio';
    r.name = 't-ln-mode';
    r.value = value;
    r.checked = value === (cur ? cur.restart : 'off');
    r.disabled = locked;
    const s = el('span');
    s.textContent = label;
    lab.append(r, s);
    group.append(lab);
    radios.push(r);
  }
  card.append(group);

  const row = el('label', 't-row');
  const cap = el('span');
  cap.textContent = t('Count every');
  const sel = el('select', 't-input t-select');
  for (const [v, label] of [[1, t('Every line')], [5, t('Every 5th line')], [10, t('Every 10th line')]] as const) {
    const o = el('option');
    o.value = String(v);
    o.textContent = label;
    sel.append(o);
  }
  sel.value = String(cur?.every ?? 1);
  if (!['1', '5', '10'].includes(sel.value)) {
    // a file may count by some other step; show it rather than silently
    // rewriting it to 1 on the next Apply
    const o = el('option');
    o.value = String(cur!.every);
    o.textContent = t('Every {n}th line', { n: cur!.every });
    sel.append(o);
    sel.value = o.value;
  }
  sel.disabled = locked;
  row.append(cap, sel);
  card.append(row);
  const syncSel = () => { sel.disabled = locked || radios[0].checked; };
  for (const r of radios) r.addEventListener('change', syncSel);
  syncSel();

  const foot = el('div', 't-dlg-foot');
  const cancel = el('button', 't-btn');
  cancel.type = 'button';
  cancel.textContent = t('Cancel');
  const apply = el('button', 't-btn t-primary');
  apply.type = 'button';
  apply.textContent = t('Apply');
  apply.disabled = locked;
  foot.append(cancel, apply);
  card.append(foot);

  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    open = false;
    if (caret) { ctx.editor.host.focus(); ctx.editor.setCaret(caret); }
    else returnTo?.focus?.();
  };
  apply.addEventListener('click', () => {
    if (ctx.store.locked) { close(); return; }
    const mode = radios.find(r => r.checked)?.value ?? 'off';
    const prior = ctx.store.doc.lineNumbers;
    let next: LineNumbers | undefined;
    if (mode !== 'off') {
      // unknown keys a newer build wrote are kept; ours are rewritten
      next = { ...(prior && typeof prior === 'object' && !Array.isArray(prior) ? prior : {}) };
      if (mode === 'continuous') next.restart = 'continuous'; else delete next.restart;
      const every = Number(sel.value);
      if (every > 1) next.every = every; else delete next.every;
    }
    const same = JSON.stringify(next ?? null) === JSON.stringify(prior ?? null);
    if (!same) {
      ctx.store.breakRun();
      ctx.store.commit(d => { if (next) d.lineNumbers = next; else delete d.lineNumbers; });
      ctx.store.breakRun();
      ctx.refresh();
    }
    close();
  });
  cancel.addEventListener('click', close);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
      e.preventDefault(); e.stopPropagation(); apply.click(); return;
    }
    if (e.key === 'Tab') {
      const f = Array.from(card.querySelectorAll<HTMLElement>('input:checked, select, button'))
        .filter(n => !(n as HTMLButtonElement).disabled);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  back.append(card);
  document.body.append(back);
  (radios.find(r => r.checked) ?? radios[0]).focus();
}

registerMenuItem({
  id: 'line-numbers',
  label: () => t('Line numbers…'),
  order: 47,
  run: openLineNumbers,
});
