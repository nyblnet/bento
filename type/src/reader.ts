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
// live flow, so a pass taken while the column is narrow computes narrow
// pages. That is harmless on screen (page furniture is hidden here) and fatal
// in print, where the breaks are a promise ("page 7, clause 4.2"). So every
// path that turns measured pages into output — the Print button, ⌘P and the
// scripting surface's print/printHtml/paginate/pages — runs with the page box
// restored, and Reading view is put back afterwards. Saving never paginates
// the live flow (preview.ts lays out its own detached page), so a save from
// Reading view writes exactly what a save from Page view writes.

import { registerKey, registerMenuItem, registerPaginated, registerReady, type FeatureContext } from './features.ts';
import { copyIsReceiveOnly } from './model.ts';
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
  pendingAnchor = anchor;
  if (on) relayout();
  else ctxRef?.refresh();
}

// ───────────────────────────────────────────── page geometry for output

/**
 * Run `fn` with the page box in place. The class comes off synchronously, so
 * the very next layout read (paginate's) sees real pages; it goes back on
 * afterwards, followed by a relayout so the screen catches up.
 */
export function withPageGeometry<T>(fn: () => T): T {
  if (!reading) return fn();
  const root = document.documentElement;
  root.classList.remove('t-reading');
  try { return fn(); }
  finally {
    root.classList.add('t-reading');
    relayout();
  }
}

/** Print from the bar or ⌘P: lift Reading view for the duration of the event
 *  (main.ts's own handler repaginates and prints in that same turn). */
function guardPrintEvents(): void {
  const lift = () => {
    if (!reading) return;
    document.documentElement.classList.remove('t-reading');
    setTimeout(() => { if (reading) { document.documentElement.classList.add('t-reading'); relayout(); } }, 0);
  };
  addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'p' && !e.shiftKey) lift();
  }, true);
  document.getElementById('print')?.addEventListener('click', lift, true);
}

type BentoApi = Record<string, unknown>;
function guardScriptingSurface(): void {
  const api = (window as unknown as { bento?: BentoApi }).bento;
  if (!api) return;
  for (const name of ['print', 'printHtml', 'paginate'] as const) {
    const f = api[name];
    if (typeof f === 'function') api[name] = (...a: unknown[]) => withPageGeometry(() => (f as (...x: unknown[]) => unknown)(...a));
  }
  const d = Object.getOwnPropertyDescriptor(api, 'pages');
  if (d?.get) {
    const get = d.get;
    const paginate = api.paginate as (() => unknown) | undefined;
    Object.defineProperty(api, 'pages', {
      configurable: true, enumerable: true,
      // in Reading view the last pass measured the column, so measure pages
      get: () => (reading && paginate ? (paginate(), get.call(api)) : get.call(api)),
    });
  }
}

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

registerPaginated(() => {
  if (!reading) return;
  paintNotes();
  if (pendingAnchor) { keepInView(pendingAnchor); pendingAnchor = null; }
});

registerReady(ctx => {
  ctxRef = ctx;
  guardPrintEvents();
  guardScriptingSurface();
  wireNotes();
  ctx.store.on(() => { if (reading) { paintNotes(); paintBannerText(); } });
  addEventListener('resize', () => paintBanner());
  // A view-only copy opened on a phone is someone READING a document they were
  // sent: give them the column. Their own explicit choice (the remembered
  // preference) wins otherwise.
  const receiveOnly = ctx.store.locked || copyIsReceiveOnly(ctx.store.doc.collab);
  if (readPref() || (receiveOnly && innerWidth < NARROW)) setReading(true, { remember: false });
});
