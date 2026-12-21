// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Header & footer — the editing side of runhead.ts.
//
// Three things:
//   1. a dialog (⋯ → Header & footer…, or a double-click in the top or bottom
//      margin of the paper) with left / centre / right slots for the running
//      head and foot, field chips, "different first page" and a live preview;
//   2. the running head and foot drawn on screen, in the bands of the paper
//      that really are margin — page 1's top margin and the last page's foot —
//      because the editor is one continuous flow (paginate.ts's header) and an
//      interior page boundary has no band to draw into without covering text;
//   3. nothing else. Print (print.ts) draws them on every page.
//
// Everything a slot contains is document text, and so untrusted: it reaches the
// screen through textContent only.

import { registerMenuItem, registerPaginated, registerReady, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import { fieldContext } from './fields.ts';
import type { Metrics } from './paginate.ts';
import {
  SLOTS, SLOT_MAX, bandText, cleanSlot, liveRunning, runningOf, runsOn,
  type Running, type Slot, type Slots,
} from './runhead.ts';
import './running.css';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  return n;
};

// ───────────────────────────────────────────────────────────── on screen

let lastMetrics: Metrics | null = null;

/**
 * Draw the head in page 1's top margin and the foot in the last page's bottom
 * margin. Runs after every pagination pass (drawPages has just emptied #deco,
 * so there is nothing of ours left to remove).
 */
function drawBands(ctx: FeatureContext, metrics: Metrics, paper: HTMLElement): void {
  // NEVER throws: this runs inside main.ts's repaginate loop, and an exception
  // here would abort the outline, the page list, the status and the signature
  // paint for everyone in the room — over a header a peer sent.
  try { paintBands(ctx, metrics, paper); }
  catch (e) { console.warn('[type] running heads not drawn', e); }
}

function paintBands(ctx: FeatureContext, metrics: Metrics, paper: HTMLElement): void {
  lastMetrics = metrics;
  const deco = document.getElementById('deco');
  if (!deco) return;
  deco.querySelectorAll('.t-runband').forEach(n => n.remove());
  const doc = ctx.store.doc;
  const run = runningOf(doc);
  const total = Math.max(1, metrics.pages.length);
  const fctx = fieldContext(doc, { pages: total });
  const page = doc.page;
  const decoBox = deco.getBoundingClientRect();
  const paperBox = paper.getBoundingClientRect();
  const left = paperBox.left - decoBox.left;
  const top = paperBox.top - decoBox.top;

  const draw = (cls: 'head' | 'foot', slots: Slots | undefined, n: number) => {
    const txt = bandText(slots, fctx, n, total);
    if (!txt.l && !txt.c && !txt.r) return;
    const band = el('div', `t-runband ${cls}`);
    band.dataset.page = String(n);
    band.setAttribute('aria-hidden', 'true');
    band.style.left = `${left + page.marginX}px`;
    band.style.width = `${page.width - page.marginX * 2}px`;
    // the same offsets print.ts uses, so the screen previews the paper
    if (cls === 'head') band.style.top = `${top + Math.max(28, page.marginTop - 46)}px`;
    else band.style.top = `${top + paperBox.height - Math.max(28, page.marginBottom - 46) - 10}px`;
    for (const k of SLOTS) {
      const s = el('span');
      s.textContent = txt[k];
      band.append(s);
    }
    deco.append(band);
  };
  if (runsOn(run, 1)) draw('head', run.head, 1);
  if (runsOn(run, total)) draw('foot', run.foot, total);
}

// ───────────────────────────────────────────────────────────── the dialog

const TOKENS: Array<[string, () => string]> = [
  ['{{page}}', () => t('Page number')],
  ['{{pages}}', () => t('Page count')],
  ['{{title}}', () => t('Document title')],
  ['{{date}}', () => t("Today's date")],
];

let open: HTMLElement | null = null;

export function openRunning(ctx: FeatureContext): void {
  if (open) return;
  const caret = ctx.editor.caret();
  const returnTo = document.activeElement as HTMLElement | null;
  const cur = runningOf(ctx.store.doc);
  const draft: { head: Slots; foot: Slots; bare: boolean } = {
    head: { ...(cur.head ?? {}) }, foot: { ...(cur.foot ?? {}) }, bare: cur.first === 'bare',
  };

  const back = el('div', 't-overlay');
  const card = el('div', 't-dlg t-rundlg');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const title = el('h2', 't-dlg-h');
  title.id = 't-rundlg-title';
  title.textContent = t('Header & footer');
  card.setAttribute('aria-labelledby', title.id);
  card.append(title);

  let lastInput: HTMLInputElement | null = null;
  const inputs: HTMLInputElement[] = [];
  const band = (heading: string, slots: Slots) => {
    const h = el('div', 't-run-h');
    h.textContent = heading;
    const row = el('div', 't-run-row');
    const labels: Record<Slot, string> = { l: t('Left'), c: t('Centre'), r: t('Right') };
    for (const k of SLOTS) {
      const lab = el('label', 't-run-slot');
      const cap = el('span');
      cap.textContent = labels[k];
      const i = el('input', 't-input');
      i.type = 'text';
      i.maxLength = SLOT_MAX;
      i.spellcheck = true;
      i.value = slots[k] ?? '';
      i.dataset.slot = k;
      i.addEventListener('focus', () => { lastInput = i; });
      i.addEventListener('input', () => { slots[k] = i.value; paintPreview(); });
      inputs.push(i);
      lab.append(cap, i);
      row.append(lab);
    }
    card.append(h, row);
  };
  band(t('Header'), draft.head);
  band(t('Footer'), draft.foot);

  // field chips — insert a token at the caret of the box last focused
  const chips = el('div', 't-run-chips');
  const chipsLabel = el('span');
  chipsLabel.textContent = t('Add a field:');
  chips.append(chipsLabel);
  for (const [tok, label] of TOKENS) {
    const b = el('button', 't-run-chip');
    b.type = 'button';
    b.textContent = label();
    b.title = tok;
    // mousedown, so the box keeps its selection while the chip is pressed
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => {
      const i = lastInput ?? inputs[0];
      const s = i.selectionStart ?? i.value.length, e = i.selectionEnd ?? s;
      i.setRangeText(tok, s, e, 'end');
      i.dispatchEvent(new Event('input'));
      i.focus();
    });
    chips.append(b);
  }
  card.append(chips);

  const firstRow = el('label', 't-run-first');
  const firstBox = el('input');
  firstBox.type = 'checkbox';
  firstBox.checked = draft.bare;
  firstBox.addEventListener('change', () => { draft.bare = firstBox.checked; paintPreview(); });
  const firstText = el('span');
  firstText.textContent = t('Different first page — no header or footer on page 1');
  firstRow.append(firstBox, firstText);
  card.append(firstRow);

  // live preview: a miniature page 2 (page 1 may be bare), resolved for real
  const prev = el('div', 't-run-prev');
  prev.setAttribute('aria-hidden', 'true');
  const prevHead = el('div', 't-run-pband');
  const prevBody = el('div', 't-run-pbody');
  for (let i = 0; i < 5; i++) prevBody.append(el('i'));
  const prevFoot = el('div', 't-run-pband');
  prev.append(prevHead, prevBody, prevFoot);
  const prevCap = el('div', 't-run-pcap');
  card.append(prev, prevCap);
  const paintPreview = () => {
    const total = Math.max(2, lastMetrics?.pages.length ?? 2);
    const fctx = fieldContext(ctx.store.doc, { pages: total });
    const n = 2;
    prevCap.textContent = t('Preview — page {n}', { n });
    for (const [node, slots] of [[prevHead, draft.head], [prevFoot, draft.foot]] as const) {
      const txt = bandText(clean(slots), fctx, n, total);
      node.replaceChildren(...SLOTS.map(k => { const s = el('span'); s.textContent = txt[k]; return s; }));
    }
  };

  const foot = el('div', 't-dlg-foot');
  const reset = el('button', 't-btn t-run-reset');
  reset.type = 'button';
  reset.textContent = t('Restore default');
  const cancel = el('button', 't-btn');
  cancel.type = 'button';
  cancel.textContent = t('Cancel');
  const apply = el('button', 't-btn t-primary');
  apply.type = 'button';
  apply.textContent = t('Apply');
  foot.append(reset, cancel, apply);
  card.append(foot);

  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    open = null;
    if (caret) { ctx.editor.host.focus(); ctx.editor.setCaret(caret); }
    else returnTo?.focus?.();
  };
  const commit = (next: Running | undefined) => {
    ctx.store.breakRun();
    // ONE commit, so one ⌘Z puts the old head and foot back
    ctx.store.commit(d => {
      if (next) d.running = next; else delete d.running;
    });
    ctx.store.breakRun();
    ctx.refresh();
  };
  apply.addEventListener('click', () => {
    const prior = liveRunning(ctx.store.doc);
    const next: Running = { ...(prior ?? {}) };
    next.head = { ...(prior?.head ?? {}), ...clean(draft.head) };
    next.foot = { ...(prior?.foot ?? {}), ...clean(draft.foot) };
    for (const k of SLOTS) { if (!clean(draft.head)[k]) delete next.head[k]; if (!clean(draft.foot)[k]) delete next.foot[k]; }
    if (draft.bare) next.first = 'bare'; else delete next.first;
    commit(next);
    close();
  });
  reset.addEventListener('click', () => {
    commit(undefined);
    close();
  });
  cancel.addEventListener('click', close);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'text') {
      e.preventDefault(); apply.click(); return;
    }
    if (e.key === 'Tab') {
      // keep focus inside the dialog
      const f = Array.from(card.querySelectorAll<HTMLElement>('input, button')).filter(n => !(n as HTMLButtonElement).disabled);
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });

  back.append(card);
  back.setAttribute('data-bento-transient', '');
  document.body.append(back);
  open = back;
  paintPreview();
  inputs[0].focus();
}

/** The draft's slots, cleaned exactly as parseDoc would clean them. */
function clean(s: Slots): Slots {
  const out: Slots = {};
  for (const k of SLOTS) { const v = cleanSlot(s[k]); if (v !== undefined) out[k] = v; }
  return out;
}

// ───────────────────────────────────────────────────────────── wiring

registerMenuItem({
  id: 'running',
  label: () => t('Header & footer…'),
  order: 60,
  run: ctx => openRunning(ctx),
});

registerPaginated((ctx, metrics, paper) => drawBands(ctx, metrics as Metrics, paper));

registerReady(ctx => {
  // A double-click in the paper's top or bottom MARGIN opens the dialog — the
  // gesture Word and Docs use. Inside the text column it is a word selection
  // and is left alone.
  ctx.editor.host.addEventListener('dblclick', e => {
    if (ctx.store.locked) return;
    const box = ctx.editor.host.getBoundingClientRect();
    const p = ctx.store.doc.page;
    const y = e.clientY - box.top;
    if (y < p.marginTop || y > box.height - p.marginBottom) {
      e.preventDefault();
      openRunning(ctx);
    }
  });
});

