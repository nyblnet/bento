// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The Defined terms section of the Review tab — the chrome over terms.ts.
//
// WHY THE REVIEW TAB. Checking a contract's defined terms is a review pass, the
// same activity as reading its comments and tracked changes, and it is where
// the add-ins lawyers buy for Word put it. A tab of its own would undo the
// three-tab sidebar main.ts settled on; a fifth segment in Navigate does not
// fit at the sidebar's width in German.
//
// VIEW-ONLY. Nothing here writes to the document: the report is recomputed
// from it, the highlights are CSS Custom Highlights over the rendered text,
// and the only side effect of a click is where the caret goes. So the saved
// file, the print and the preview cannot carry a trace of it.
//
// LAZY. The analysis runs only while the Review tab is showing, debounced
// after an edit, and terms.ts caches per block object — an edit re-scans the
// one block it replaced.
//
// Everything that reaches the DOM from the document (a term, a phrase) is set
// with textContent.

import './termspanel.css';
import { registerMenuItem, registerPaginated, registerReady, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import { analyzeTerms, issueCount, pluralsOf, type Span, type TermIssue, type TermsReport } from './terms.ts';
import { isNoteAtom } from './render.ts';

const HL_USE = 't-term-use';
const HL_DEF = 't-term-def';

let ctx: FeatureContext | null = null;
let host: HTMLElement | null = null;
let report: TermsReport = { terms: [], undefined: [] };
/** the selected entry: a defined term or an undefined phrase */
let sel: { kind: 'term' | 'und'; key: string; at: number } | null = null;
let timer: number | undefined;
let lastDoc: unknown = null;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const reviewPanel = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('.t-panel[data-panel="review"]');
const visible = (): boolean => !!host && !!reviewPanel()?.classList.contains('on');

// ───────────────────────────────────────────────────── text positions

/**
 * A DOM point for a model offset inside a block element. The same walk find.ts
 * and the editor use (footnote markers are atoms and are skipped); private in
 * both, so repeated here rather than exported from a file other PRs edit.
 */
function pointAt(root: HTMLElement, at: number): { node: Node; offset: number } | null {
  let count = 0;
  let last: { node: Node; offset: number } | null = null;
  const walk = (n: Node): { node: Node; offset: number } | null => {
    if (n.nodeType === 3) {
      const len = n.nodeValue!.length;
      if (count + len >= at) return { node: n, offset: at - count };
      count += len;
      last = { node: n, offset: len };
      return null;
    }
    if (n.nodeType === 1 && isNoteAtom(n as Element)) return null;
    for (const c of Array.from(n.childNodes)) { const r = walk(c); if (r) return r; }
    return null;
  };
  for (const c of Array.from(root.childNodes)) { const r = walk(c); if (r) return r; }
  return last;
}

function blockEl(id: string): HTMLElement | null {
  return ctx?.editor.host.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`) ?? null;
}

function rangeOf(s: Span): Range | null {
  const b = blockEl(s.block);
  if (!b) return null;
  const a = pointAt(b, s.from), z = pointAt(b, s.to);
  if (!a || !z) return null;
  const r = document.createRange();
  try { r.setStart(a.node, a.offset); r.setEnd(z.node, z.offset); } catch { return null; }
  return r;
}

/** Whitespace of any kind (a no-break space, a tab) as one space. */
const norm = (x: string): string => x.replace(/\s+/gu, ' ');

/**
 * Is the span still the words it was found as? An edit since the scan moves
 * them. Compared as a READER sees it — tracked deletions inside the span
 * skipped, whitespace normalised — because that is how terms.ts matched it:
 * "Confidential\u00A0Information" is a use of "Confidential Information".
 */
function fresh(s: Span, expect: string[]): boolean {
  const b = ctx?.store.doc.body.find(x => x.id === s.block);
  if (!b || s.to > b.text.length) return false;
  let text = '';
  const dels = (b.marks ?? []).filter(m => m.t === 'del' && m.to > s.from && m.from < s.to);
  for (let i = s.from; i < s.to; i++) if (!dels.some(d => i >= d.from && i < d.to)) text += b.text[i];
  return expect.map(norm).includes(norm(text));
}

// ───────────────────────────────────────────────────────── highlights

type HighlightsLike = { set(k: string, v: unknown): void; delete(k: string): void };
const highlights = (): HighlightsLike | null =>
  (globalThis as unknown as { CSS?: { highlights?: HighlightsLike } }).CSS?.highlights ?? null;
const HighlightCtor = (): (new (...r: Range[]) => unknown) | null =>
  (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight ?? null;

function clearHighlights(): void {
  const h = highlights();
  h?.delete(HL_USE);
  h?.delete(HL_DEF);
}

function paintHighlights(): void {
  const h = highlights(), H = HighlightCtor();
  if (!h || !H) return;
  clearHighlights();
  const entry = selected();
  if (!entry) return;
  // after a re-layout the report can be up to one debounce old: paint only
  // spans that still hold their words, and ask for a fresh report otherwise
  let stale = false;
  const live = (list: Span[]) => list.filter(sp => { const f = fresh(sp, entry.spellings); if (!f) stale = true; return f; });
  const uses = live(entry.uses).map(rangeOf).filter((r): r is Range => !!r);
  const defs = live(entry.defs).map(rangeOf).filter((r): r is Range => !!r);
  if (stale) schedule();
  if (uses.length) h.set(HL_USE, new H(...uses));
  if (defs.length) h.set(HL_DEF, new H(...defs));
}

// ─────────────────────────────────────────────────────────── analysis

function selected(): { uses: Span[]; defs: Span[]; spellings: string[] } | null {
  if (!sel) return null;
  if (sel.kind === 'term') {
    const info = report.terms.find(x => x.term === sel!.key);
    return info ? { uses: info.uses, defs: info.defs, spellings: [info.term, ...pluralsOf(info.term)] } : null;
  }
  const u = report.undefined.find(x => x.phrase === sel!.key);
  return u ? { uses: u.uses, defs: [], spellings: [u.phrase] } : null;
}

function recompute(): void {
  if (!ctx || !host) return;
  const doc = ctx.store.doc;
  // a different document (a load, a replace): what was selected belongs to it
  if (lastDoc !== null && (lastDoc as { docId?: string }).docId !== doc.docId) sel = null;
  lastDoc = doc;
  report = analyzeTerms(doc.body);
  if (sel && !selected()) sel = null;
  paint();
  paintHighlights();
}

function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => { if (visible()) recompute(); }, 350) as unknown as number;
}

// ─────────────────────────────────────────────────────────── jumping

function go(s: Span, spellings: string[]): void {
  if (!ctx) return;
  if (!fresh(s, spellings)) { recompute(); return; }
  const b = blockEl(s.block);
  if (!b) return;
  ctx.editor.host.focus({ preventScroll: true });
  ctx.editor.setCaret({ id: s.block, at: s.from, to: s.to });
  const r = rangeOf(s);
  const rect = r?.getBoundingClientRect();
  if (rect && rect.height) {
    // centre the words, not the whole (possibly page-long) paragraph
    const scroller = b.closest<HTMLElement>('.t-scroll');
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      scroller.scrollTop += rect.top - box.top - box.height / 2;
    } else b.scrollIntoView({ block: 'center' });
  } else b.scrollIntoView({ block: 'center' });
}

function step(dir: 1 | -1): void {
  const entry = selected();
  if (!entry || !sel) return;
  const list = entry.uses.length ? entry.uses : entry.defs;
  if (!list.length) return;
  sel.at = (sel.at + dir + list.length) % list.length;
  go(list[sel.at], entry.spellings);
  paint();
}

function choose(kind: 'term' | 'und', key: string): void {
  if (sel && sel.kind === kind && sel.key === key) { sel = null; clearHighlights(); paint(); return; }
  sel = { kind, key, at: -1 };
  const entry = selected();
  paintHighlights();
  if (entry) {
    if (entry.defs.length) go(entry.defs[0], entry.spellings);
    else if (entry.uses.length) { sel.at = 0; go(entry.uses[0], entry.spellings); }
  }
  paint();
  // keep keyboard focus in the list: the jump moved it to the paper
  host?.querySelector<HTMLElement>(`[data-key="${CSS.escape(kind + ':' + key)}"]`)?.focus({ preventScroll: true });
}

// ─────────────────────────────────────────────────────────── painting

const ISSUE_LABEL: Record<TermIssue, () => string> = {
  unused: () => t('Unused'),
  before: () => t('Used before definition'),
  duplicate: () => t('Defined twice'),
};

const usesText = (n: number) => (n === 1 ? t('1 use') : t('{n} uses', { n: String(n) }));

function row(kind: 'term' | 'und', key: string, count: number, issues: TermIssue[]): HTMLElement {
  const on = !!sel && sel.kind === kind && sel.key === key;
  const r = el('button', 't-term-row' + (on ? ' on' : ''));
  r.type = 'button';
  r.dataset.key = kind + ':' + key;
  r.setAttribute('aria-pressed', String(on));
  r.append(el('span', 't-term-name', key), el('span', 't-term-count', usesText(count)));
  if (issues.length) {
    const badges = el('span', 't-term-badges');
    for (const i of issues) badges.append(el('span', `t-term-badge t-term-${i}`, ISSUE_LABEL[i]()));
    r.append(badges);
  }
  r.addEventListener('click', () => choose(kind, key));
  return r;
}

function navFor(): HTMLElement | null {
  const entry = selected();
  if (!entry || !sel) return null;
  const list = entry.uses.length ? entry.uses : entry.defs;
  const nav = el('div', 't-term-nav');
  const prev = el('button', 't-term-step t-term-prev', '‹');
  prev.type = 'button';
  prev.setAttribute('aria-label', t('Previous use'));
  prev.title = t('Previous use');
  const next = el('button', 't-term-step t-term-next', '›');
  next.type = 'button';
  next.setAttribute('aria-label', t('Next use'));
  next.title = t('Next use');
  const where = el('span', 't-term-where',
    sel.at >= 0 && entry.uses.length ? t('Use {i} of {n}', { i: String(sel.at + 1), n: String(entry.uses.length) })
      : usesText(entry.uses.length));
  where.setAttribute('aria-live', 'polite');
  prev.disabled = next.disabled = !list.length;
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  nav.append(prev, where, next);
  if (entry.defs.length) {
    const d = el('button', 't-term-def-btn', t('Go to definition'));
    d.type = 'button';
    d.addEventListener('click', () => { if (sel) sel.at = -1; go(entry.defs[0], entry.spellings); paint(); });
    nav.append(d);
  }
  return nav;
}

function paint(): void {
  if (!host) return;
  const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.key;
  host.replaceChildren();
  if (!report.terms.length && !report.undefined.length) {
    host.append(el('p', 't-hint', t('No defined terms yet. A term is found where it is defined, like “Services” means … or (the “Agreement”).')));
    return;
  }
  host.append(el('p', 't-term-sum',
    t('Terms: {n} · To check: {m}', { n: String(report.terms.length), m: String(issueCount(report)) })));
  const list = el('div', 't-term-list');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', t('Defined terms'));
  for (const info of report.terms) {
    list.append(row('term', info.term, info.uses.length, info.issues));
    if (sel?.kind === 'term' && sel.key === info.term) { const n = navFor(); if (n) list.append(n); }
  }
  host.append(list);
  if (report.undefined.length) {
    host.append(el('div', 't-term-sub', t('Possibly undefined (heuristic)')));
    host.append(el('p', 't-hint', t('Capitalised after “the” or “such” but never defined. A guess, not a rule.')));
    const und = el('div', 't-term-list');
    und.setAttribute('role', 'group');
    und.setAttribute('aria-label', t('Possibly undefined (heuristic)'));
    for (const u of report.undefined) {
      und.append(row('und', u.phrase, u.uses.length, []));
      if (sel?.kind === 'und' && sel.key === u.phrase) { const n = navFor(); if (n) und.append(n); }
    }
    host.append(und);
  }
  if (focusKey) host.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

// ──────────────────────────────────────────────────────────── wiring

function mount(c: FeatureContext): void {
  ctx = c;
  const panel = reviewPanel();
  if (!panel) return;
  const head = el('div', 't-sub', t('Defined terms'));
  head.dataset.sub = 'terms';
  host = el('div', 't-terms');
  host.id = 'termsHost';
  host.addEventListener('keydown', e => {
    if (e.key === 'Escape' && sel) { sel = null; clearHighlights(); paint(); e.stopPropagation(); }
  });
  panel.append(head, host);
  c.store.on(schedule);
  // the tab becoming visible is when the analysis is first wanted
  const tab = document.querySelector<HTMLElement>('.t-tabs [data-tab="review"]');
  tab?.addEventListener('click', () => setTimeout(() => { if (visible()) recompute(); }, 0));
  if (visible()) recompute();
}

/** Show the section: the Review tab, scrolled to it, analysed now. */
function open(): void {
  document.querySelector<HTMLElement>('.t-tabs [data-tab="review"]')?.click();
  document.querySelector('.t-main')?.classList.remove('t-side-off');
  recompute();
  host?.previousElementSibling?.scrollIntoView({ block: 'start' });
  host?.querySelector<HTMLElement>('.t-term-row')?.focus({ preventScroll: true });
}

registerReady(mount);
// re-rendered blocks are new DOM, and a highlight's ranges die with the old one
registerPaginated(() => { if (sel) paintHighlights(); });

registerMenuItem({
  id: 'terms',
  label: () => t('Check defined terms'),
  order: 62,
  run: () => open(),
});

/** For rigs and scripting: the live report (read-only copy). */
(globalThis as unknown as { __bentoTerms?: unknown }).__bentoTerms = {
  report: () => JSON.parse(JSON.stringify(report)) as TermsReport,
  open,
};
