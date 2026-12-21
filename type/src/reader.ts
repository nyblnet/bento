// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Reading view — the document as one continuous column instead of pages.
//
// WHO IT IS FOR. The person a contract is emailed to, opening it on a phone:
// an 816px sheet with a 250px sidebar beside it is unreadable at 390px, and
// that person has no app to switch to. It is also the writer's draft view (iA
// Writer's), so editing keeps working: the editable flow is the same element,
// only its box changes.
//
// HOW. The flow is already continuous — pages are decorations drawn over it
// (paginate.ts, rule 3) — so this is a class on the root that drops the page
// box, the decorations and the gutter, and sets a reading measure. Nothing is
// rendered twice and nothing is stored: it is a VIEWER preference, like the
// theme, remembered in this browser only.
//
// THE ONE THING THAT MUST NOT LEAK: page geometry. Pagination measures the
// live flow, and the page boxes, field page numbers, contents, print and the
// preview a save writes all read that measurement. A pass over the narrow
// column would be a different pagination nobody downstream could tell from
// the real one. So the column is NEVER measured: each pass puts the page box
// back for itself (see "every pass measures PAGES" below), and the column
// returns before the next paint.

import { registerKey, registerMenuItem, registerReady, type FeatureContext } from './features.ts';
import { copyIsReceiveOnly } from './model.ts';
import { setBeforeMeasure } from './paginate.ts';
import { t } from './i18n.ts';
import './reader.css';

const PREF = 'bento-type-reading';
/** Below this the phone layout applies: panels shut, banner shown. */
export const NARROW = 700;

let reading = false;
let ctxRef: FeatureContext | null = null;

const readPref = (): boolean => {
  try { return localStorage.getItem(PREF) === '1'; } catch { return false; }
};
const writePref = (on: boolean): void => {
  try { on ? localStorage.setItem(PREF, '1') : localStorage.removeItem(PREF); }
  catch { /* storage blocked: the view still changes for this session */ }
};

export const isReading = (): boolean => reading;

const paperEl = (): HTMLElement | null => document.getElementById('paper');
const scroller = (): HTMLElement | null => document.querySelector<HTMLElement>('.t-scroll');

/** The first block whose top is at or below the top of the viewport — what the
 *  reader is looking at, kept in view across the switch. */
function anchorBlock(): HTMLElement | null {
  const sc = scroller(), paper = paperEl();
  if (!sc || !paper) return null;
  const top = sc.getBoundingClientRect().top;
  for (const el of Array.from(paper.querySelectorAll<HTMLElement>('[data-id]'))) {
    if (el.getBoundingClientRect().bottom > top + 4) return el;
  }
  return null;
}

function keepInView(el: HTMLElement | null): void {
  if (!el) return;
  const sc = scroller(), paper = paperEl();
  if (!sc || !paper) return;
  const id = el.dataset.id;
  const again = (id && paper.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)) || el;
  // the opening block means "the top": show the page's own top margin too
  if (again === paper.querySelector('[data-id]')) { sc.scrollTop = 0; return; }
  // the banner is sticky INSIDE the scroller, so it covers its top edge
  const cover = banner?.isConnected ? banner.getBoundingClientRect().height : 0;
  sc.scrollTop += again.getBoundingClientRect().top - sc.getBoundingClientRect().top - cover - 12;
}

/** Ask main.ts for a fresh pagination WITHOUT marking the document dirty —
 *  `t-relayout` is the event a decoded picture already sends for exactly this. */
const relayout = (): void => { paperEl()?.dispatchEvent(new Event('t-relayout')); };

let pendingAnchor: HTMLElement | null = null;

export function setReading(on: boolean, opts: { remember?: boolean } = {}): void {
  if (on === reading) return;
  const anchor = anchorBlock();
  reading = on;
  document.documentElement.classList.toggle('t-reading', on);
  if (on && innerWidth < NARROW) {
    // a phone: the page needs every pixel, and both panels are one tap away
    document.querySelector('.t-main')?.classList.add('t-side-off', 't-props-off');
  }
  if (opts.remember !== false) writePref(on);
  paintBanner();
  paintNotes();
  closeNote();
  keepInView(anchor);
  pendingAnchor = on ? anchor : null;
  if (on) relayout();
  else ctxRef?.refresh();
}

// ───────────────────────────────────────────── every pass measures PAGES

// A pagination pass measures the live flow, and a lot reads that measurement:
// the page boxes, the field page numbers ({{page}}, {{pages}}) fieldwire.ts
// measures a microtask after the pass, the contents' page numbers, print, and
// the preview every save writes. A pass over the narrow column would be a
// different pagination that none of them can tell from the real one — the
// saved file and the print would say "5 pages" for a 4-page document.
//
// So the column is never measured. As each pass begins (paginate.ts
// setBeforeMeasure) the page box goes back on, synchronously, and stays on
// through the pass, its hooks and their microtasks; the column returns in the
// next animation frame, which runs after all of them and before anything is
// painted. Nobody sees the page box, and nothing ever measures the column.
// Every print path (the Print button, whatever ⌘P combination main.ts treats
// as print), bento.printHtml/paginate/pages and save need no
// guard of their own: they all go through a pass, or read what the last one
// published.

let lifted = false;

function liftForPass(host: HTMLElement): void {
  if (!reading || lifted || host !== paperEl()) return;
  const sc = scroller();
  const anchor = anchorBlock();
  const offset = anchor && sc ? anchor.getBoundingClientRect().top - sc.getBoundingClientRect().top : 0;
  lifted = true;
  document.documentElement.classList.remove('t-reading');
  requestAnimationFrame(() => {
    lifted = false;
    if (!reading) return;
    document.documentElement.classList.add('t-reading');
    // the page box was in place for a moment: put the reader back exactly where
    // they were, whatever the browser's scroll anchoring did meanwhile
    if (anchor && sc && anchor.isConnected) {
      sc.scrollTop += anchor.getBoundingClientRect().top - sc.getBoundingClientRect().top - offset;
    }
    reapplyOptical();
    paintNotes();
    if (pendingAnchor) { keepInView(pendingAnchor); pendingAnchor = null; }
  });
}

/** Hanging punctuation (micro.ts) is placed per LINE, and the pass placed it on
 *  the page's lines. Place it again on the column's, through the handle
 *  micro.ts publishes, keeping the caret as micro.ts's own hook does. */
function reapplyOptical(): void {
  const micro = (globalThis as unknown as { bentoMicro?: { apply(h: HTMLElement, on?: boolean): unknown } }).bentoMicro;
  const paper = paperEl();
  if (!micro || !paper || !ctxRef) return;
  const focused = paper.contains(document.activeElement) || paper === document.activeElement;
  const caret = focused ? ctxRef.editor.caret() : null;
  micro.apply(paper, ctxRef.store.doc.optical !== false);
  if (caret) ctxRef.editor.setCaret(caret);
}

setBeforeMeasure(liftForPass);

// ───────────────────────────────────────────── the banner (phones)

let banner: HTMLElement | null = null;

function paintBanner(): void {
  const want = reading && innerWidth < NARROW;
  if (!want) { banner?.remove(); banner = null; return; }
  if (banner?.isConnected) { paintBannerText(); return; }
  const sc = scroller();
  if (!sc) return;
  banner = document.createElement('div');
  banner.className = 't-read-banner';
  banner.setAttribute('data-bento-transient', '');
  const label = document.createElement('span');
  label.className = 't-read-label';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 't-read-pageview';
  btn.addEventListener('click', () => setReading(false));
  banner.append(label, btn);
  sc.prepend(banner);
  paintBannerText();
}

function paintBannerText(): void {
  if (!banner || !ctxRef) return;
  const ro = ctxRef.store.locked || copyIsReceiveOnly(ctxRef.store.doc.collab);
  banner.querySelector('.t-read-label')!.textContent = ro ? t('View-only copy') : t('Reading view');
  banner.querySelector('.t-read-pageview')!.textContent = t('Page view');
}

// ───────────────────────────────────────────── footnotes

// Page view hangs notes in the margin (drawPages' sidenotes). A column has no
// margin, so here a tap on the marker opens the note beside it, and every note
// is listed after the text, each with a way back to where it was cited.

let notesBox: HTMLElement | null = null;
let pop: HTMLElement | null = null;

const noteMarkers = (): HTMLElement[] =>
  Array.from(paperEl()?.querySelectorAll<HTMLElement>('sup.t-note') ?? []);

function paintNotes(): void {
  const paper = paperEl();
  if (!reading || !ctxRef || !paper) { notesBox?.remove(); notesBox = null; return; }
  const notes = ctxRef.store.doc.footnotes;
  const markers = noteMarkers().filter(s => notes[s.dataset.note ?? '']);
  if (!markers.length) { notesBox?.remove(); notesBox = null; return; }
  if (!notesBox?.isConnected) {
    notesBox = document.createElement('aside');
    notesBox.className = 't-read-notes';
    notesBox.setAttribute('data-bento-transient', '');
    paper.after(notesBox);
  }
  const head = document.createElement('h2');
  head.textContent = t('Notes');
  const list = document.createElement('ol');
  markers.forEach((sup, i) => {
    const li = document.createElement('li');
    const body = document.createElement('span');
    body.textContent = notes[sup.dataset.note!];
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 't-read-back';
    back.textContent = '↩';
    back.title = t('Back to the text');
    back.setAttribute('aria-label', t('Back to note {n} in the text', { n: i + 1 }));
    back.addEventListener('click', () => sup.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }));
    li.append(body, back);
    list.append(li);
  });
  notesBox.replaceChildren(head, list);
}

const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

function closeNote(): void { pop?.remove(); pop = null; }

function openNote(sup: HTMLElement): void {
  closeNote();
  if (!ctxRef) return;
  const text = ctxRef.store.doc.footnotes[sup.dataset.note ?? ''];
  if (!text) return;
  const n = noteMarkers().filter(s => ctxRef!.store.doc.footnotes[s.dataset.note ?? '']).indexOf(sup) + 1;
  pop = document.createElement('div');
  pop.className = 't-read-pop';
  pop.setAttribute('role', 'note');
  pop.setAttribute('data-bento-transient', '');
  const num = document.createElement('b');
  num.textContent = String(n);
  const body = document.createElement('span');
  body.textContent = text;
  pop.append(num, body);
  document.body.append(pop);
  const r = sup.getBoundingClientRect();
  const w = Math.min(340, innerWidth - 24);
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2))}px`;
  const h = pop.getBoundingClientRect().height;
  const below = r.bottom + 8;
  pop.style.top = `${below + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : below}px`;
}

function wireNotes(): void {
  const paper = paperEl();
  if (!paper) return;
  paper.addEventListener('click', e => {
    if (!reading) return;
    const sup = (e.target as Element | null)?.closest?.('sup.t-note') as HTMLElement | null;
    if (sup) { e.preventDefault(); openNote(sup); }
    else closeNote();
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') closeNote(); });
  scroller()?.addEventListener('scroll', closeNote, { passive: true });
}

// ───────────────────────────────────────────── registration

registerMenuItem({
  id: 'reading-view',
  get label() { return reading ? t('Page view') : t('Reading view'); },
  order: 12,
  run: () => setReading(!reading),
});

// ⌘⇧F (Ctrl+Shift+F) — Google Docs' key for its own chrome-free view. Checked
// against type (⌘F find; ⌘⇧L/E/R/J alignment; ⌘⇧C cite; ⌘⇧M comment), #1148
// (⌘⇧7/8/X), writing mode's ⌘⇧D and the palette's ⇧⌘P. ⌘⌥ letters are
// avoided: on a Mac ⌥ changes e.key, and Ctrl+Alt is AltGr on Windows.
registerKey({ key: 'f', mod: true, shift: true, run: () => setReading(!reading) });

registerReady(ctx => {
  ctxRef = ctx;
  wireNotes();
  ctx.store.on(() => { if (reading) { paintNotes(); paintBannerText(); } });
  addEventListener('resize', () => paintBanner());
  // A view-only copy opened on a phone is someone READING a document they were
  // sent: give them the column. Their own explicit choice (the remembered
  // preference) wins otherwise.
  const receiveOnly = ctx.store.locked || copyIsReceiveOnly(ctx.store.doc.collab);
  if (readPref() || (receiveOnly && innerWidth < NARROW)) setReading(true, { remember: false });
});
