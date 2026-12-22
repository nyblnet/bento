// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Page watermarks — the editing half. wmark.ts is the data, print.ts draws it
// on paper; this file draws it on screen and edits it.
//
// ON SCREEN the editor is one continuous flow (paginate.ts's header), so a
// "page" is the stretch between two page rules. The mark is drawn once per
// page, centred in that stretch, in the #deco overlay — never inside the
// contentEditable host (editor.ts reconciles that DOM, and anything in it would
// be typeable and enter the undo stack). The overlay sits ABOVE the text and
// takes no pointer events; the mark is a faint, mostly transparent grey, so the
// text over it reads exactly as print renders it, where it really is beneath.
//
// PRESETS ARE WRITTEN IN THE AUTHOR'S LANGUAGE. "DRAFT" is document content the
// moment it is chosen — signed, synced, printed — so it is translated ONCE, at
// insertion, with the author's UI locale, and then never again: a German
// reader of an English author's draft sees "DRAFT", as on paper.
//
// Text from the document reaches the screen through textContent only.

import { registerMenuItem, registerPaginated, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import type { Metrics } from './paginate.ts';
import { WM_MAX, cleanWmText, liveWatermark, wmFontSize, wmRotate, type Watermark, type WmAngle } from './wmark.ts';
import './watermark.css';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  return n;
};

// ───────────────────────────────────────────────────────────── on screen

function drawMarks(ctx: FeatureContext, metrics: Metrics, paper: HTMLElement): void {
  // NEVER throws: this runs inside main.ts's repaginate loop, and an exception
  // here would abort the outline, the page list, the status and the signature
  // paint for everyone in the room — over a watermark a peer sent.
  try { paintMarks(ctx, metrics, paper); }
  catch (e) { console.warn('[type] watermark not drawn', e); }
}

function paintMarks(ctx: FeatureContext, metrics: Metrics, paper: HTMLElement): void {
  const deco = document.getElementById('deco');
  if (!deco) return;
  deco.querySelectorAll('.t-wmark').forEach(n => n.remove());
  const wm = liveWatermark(ctx.store.doc);
  if (!wm) return;
  const page = ctx.store.doc.page;
  const w = Number(page?.width) || 816, h = Number(page?.height) || 1056;
  const mt = Number(page?.marginTop) || 0;
  const decoBox = deco.getBoundingClientRect();
  const paperBox = paper.getBoundingClientRect();
  const left = paperBox.left - decoBox.left;
  const top = paperBox.top - decoBox.top;
  const pages = metrics.pages.length ? metrics.pages : [{ n: 1, start: 0, end: Infinity }];
  const size = wmFontSize(wm.text, wm.angle, w, h);
  const rotate = wmRotate(wm.angle, w, h);
  // where each page's rule is drawn (drawPages): page 1 starts at the paper's top
  const ruleY = (i: number) => (i === 0 ? 0 : pages[i].start + mt);
  const frag = document.createDocumentFragment();
  for (let i = 0; i < pages.length; i++) {
    const y0 = ruleY(i);
    const y1 = i + 1 < pages.length ? ruleY(i + 1) : Math.max(y0 + 1, paperBox.height);
    const box = el('div', 't-wmark');
    box.dataset.page = String(pages[i].n);
    box.setAttribute('aria-hidden', 'true');
    box.style.left = `${left}px`;
    box.style.width = `${paperBox.width}px`;
    box.style.top = `${top + y0}px`;
    box.style.height = `${y1 - y0}px`;
    const s = el('span');
    s.textContent = wm.text;
    s.style.fontSize = `${size}px`;
    s.style.transform = rotate;
    box.append(s);
    frag.append(box);
  }
  // first, so the page rules and sidenotes paint over it
  deco.prepend(frag);
}

// ───────────────────────────────────────────────────────────── the dialog

/** The presets, translated when CHOSEN (see the header). */
const PRESETS: Array<() => string> = [
  () => t('DRAFT'),
  () => t('CONFIDENTIAL'),
  () => t('DO NOT COPY'),
  () => t('SAMPLE'),
];

let open: HTMLElement | null = null;

export function openWatermark(ctx: FeatureContext): void {
  if (open) return;
  const caret = ctx.editor.caret();
  const returnTo = document.activeElement as HTMLElement | null;
  const cur = liveWatermark(ctx.store.doc);
  const draft: { text: string; angle: WmAngle } = { text: cur?.text ?? '', angle: cur?.angle ?? 'diagonal' };

  const back = el('div', 't-overlay');
  back.setAttribute('data-bento-transient', '');
  const card = el('div', 't-dlg t-wmdlg');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const title = el('h2', 't-dlg-h');
  title.id = 't-wmdlg-title';
  title.textContent = t('Watermark');
  card.setAttribute('aria-labelledby', title.id);
  card.append(title);

  const blurb = el('p', 't-note');
  blurb.textContent = t('Printed faintly behind the text of every page. It is part of the document: it is saved, shared and signed with it.');
  card.append(blurb);

  // presets — a radio group, so arrows move and Space/Enter choose
  const presets = el('div', 't-wm-presets');
  presets.setAttribute('role', 'radiogroup');
  presets.setAttribute('aria-label', t('Watermark'));
  const choices: Array<{ label: string; text: string }> = [
    { label: t('None'), text: '' },
    ...PRESETS.map(p => ({ label: p(), text: p() })),
  ];
  const chips: HTMLButtonElement[] = [];
  const syncChips = () => {
    for (const [i, c] of chips.entries()) {
      const on = choices[i].text === draft.text.trim();
      c.setAttribute('aria-checked', on ? 'true' : 'false');
      c.classList.toggle('on', on);
    }
    // roving tabindex: the checked chip (or the first) is the one Tab stop
    const sel = chips.findIndex(c => c.getAttribute('aria-checked') === 'true');
    chips.forEach((c, i) => { c.tabIndex = i === (sel < 0 ? 0 : sel) ? 0 : -1; });
  };
  for (const c of choices) {
    const b = el('button', 't-wm-chip');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.textContent = c.label;
    b.addEventListener('click', () => {
      draft.text = c.text;
      input.value = c.text;
      paint();
    });
    chips.push(b);
    presets.append(b);
  }
  presets.addEventListener('keydown', e => {
    const i = chips.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    let j = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % chips.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + chips.length) % chips.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = chips.length - 1;
    if (j < 0) return;
    e.preventDefault();
    chips[j].focus();
    chips[j].click();
  });
  card.append(presets);

  // custom text
  const row = el('label', 't-wm-row');
  const cap = el('span');
  cap.textContent = t('Text');
  const input = el('input', 't-input');
  input.type = 'text';
  input.maxLength = WM_MAX;
  input.spellcheck = true;
  input.value = draft.text;
  input.placeholder = t('Your own text');
  input.addEventListener('input', () => { draft.text = input.value; paint(); });
  row.append(cap, input);
  card.append(row);

  // angle — a second radio group
  const angles = el('div', 't-wm-angles');
  angles.setAttribute('role', 'radiogroup');
  angles.setAttribute('aria-label', t('Direction'));
  const angleBtns: Array<[WmAngle, HTMLButtonElement]> = [];
  for (const [a, label] of [['diagonal', t('Diagonal')], ['horizontal', t('Horizontal')]] as const) {
    const b = el('button', 't-wm-chip');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.textContent = label;
    b.addEventListener('click', () => { draft.angle = a; paint(); });
    angleBtns.push([a, b]);
    angles.append(b);
  }
  angles.addEventListener('keydown', e => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = draft.angle === 'diagonal' ? 1 : 0;
    angleBtns[next][1].focus();
    angleBtns[next][1].click();
  });
  card.append(angles);

  // live preview: a miniature page at the document's proportions
  const page = ctx.store.doc.page;
  const pw = Number(page?.width) || 816, ph = Number(page?.height) || 1056;
  const prev = el('div', 't-wm-prev');
  prev.setAttribute('aria-hidden', 'true');
  const scale = 150 / pw;
  prev.style.width = `${Math.round(pw * scale)}px`;
  prev.style.height = `${Math.round(ph * scale)}px`;
  const lines = el('div', 't-wm-lines');
  for (let i = 0; i < 9; i++) lines.append(el('i'));
  const mark = el('span', 't-wm-pmark');
  prev.append(lines, mark);
  card.append(prev);

  const paint = () => {
    const txt = cleanWmText(draft.text);
    mark.textContent = txt ?? '';
    if (txt) {
      mark.style.fontSize = `${Math.max(6, wmFontSize(txt, draft.angle, pw, ph) * scale)}px`;
      mark.style.transform = wmRotate(draft.angle, pw, ph);
    }
    syncChips();
    for (const [a, b] of angleBtns) {
      b.setAttribute('aria-checked', a === draft.angle ? 'true' : 'false');
      b.classList.toggle('on', a === draft.angle);
      b.tabIndex = a === draft.angle ? 0 : -1;
    }
  };

  const foot = el('div', 't-dlg-foot t-wm-foot');
  const cancel = el('button', 't-btn');
  cancel.type = 'button';
  cancel.textContent = t('Cancel');
  const apply = el('button', 't-btn t-primary');
  apply.type = 'button';
  apply.textContent = t('Apply');
  foot.append(cancel, apply);
  card.append(foot);

  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    open = null;
    if (caret) { ctx.editor.host.focus(); ctx.editor.setCaret(caret); }
    else returnTo?.focus?.();
  };
  apply.addEventListener('click', () => {
    const text = cleanWmText(draft.text);
    const prior = liveWatermark(ctx.store.doc);
    const next: Watermark | undefined = text ? { ...(prior ?? {}), text } : undefined;
    if (next) { if (draft.angle === 'horizontal') next.angle = 'horizontal'; else delete next.angle; }
    const same = JSON.stringify(next ?? null) === JSON.stringify(prior ?? null);
    if (!same) {
      ctx.store.breakRun();
      // ONE commit, so one ⌘Z puts the old mark back
      ctx.store.commit(d => { if (next) d.watermark = next; else delete d.watermark; });
      ctx.store.breakRun();
      ctx.refresh();
    }
    close();
  });
  cancel.addEventListener('click', close);

  const onKey = (e: KeyboardEvent) => {
    // An IME is composing: Enter confirms the conversion and Esc cancels it —
    // both belong to the input method, never to the dialog (keyCode 229 covers
    // the engines that report the composing Enter that way).
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Enter' && e.target === input) { e.preventDefault(); e.stopPropagation(); apply.click(); return; }
    if (e.key === 'Tab') {
      // keep focus inside the dialog
      const f = Array.from(card.querySelectorAll<HTMLElement>('input, button'))
        .filter(n => !(n as HTMLButtonElement).disabled && n.tabIndex >= 0);
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });

  back.append(card);
  document.body.append(back);
  open = back;
  paint();
  input.focus();
  input.select();
}

// ───────────────────────────────────────────────────────────── wiring

registerMenuItem({
  id: 'watermark',
  label: () => t('Watermark…'),
  order: 61,
  run: ctx => {
    if (ctx.store.locked) { ctx.toast(t('This is a view-only copy — it follows the live session but can’t change the document.')); return; }
    openWatermark(ctx);
  },
});

registerPaginated((ctx, metrics, paper) => drawMarks(ctx, metrics as Metrics, paper));
