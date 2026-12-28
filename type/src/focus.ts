// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The writing mode: focus, typewriter scrolling, and a word goal.
//
// EVERYTHING HERE IS VIEW STATE. Nothing in this file writes to the document,
// and that is a rule, not an accident: whether one reader likes the current
// sentence lit and the rest dimmed says nothing about the contract they are
// reading, and a mode stored in the file would follow the file to its next
// reader — or worse, change the bytes a signature covers. The preference is
// remembered per browser (localStorage, best effort) and the word goal per
// document id, in the same place.
//
// HOW THE DIMMING STAYS OUT OF THE EDITOR'S WAY. editor.ts owns the paper's
// children and replaces block elements whenever it re-renders, so a class put
// on "the current paragraph" would be wiped by the next keystroke that
// restructures it. Instead:
//   - paragraph focus is ONE generated rule in a transient <style>, keyed by
//     the current block's id — `[data-id]:not([data-id="…"])` — which applies
//     to whatever element carries that id, however often it is rebuilt;
//   - sentence focus is a CSS Custom Highlight over the current block's text
//     around the current sentence: ranges, not elements, so no node is
//     inserted into the editable and nothing can enter the undo stack, the
//     model, the redline or a signature.
// Print and the saved preview build their own DOM from the model, and the
// paper class this hangs on exists only in the live editor.
//
// TYPEWRITER SCROLLING keeps the caret's line at the middle of the scroller,
// recentring after keyboard movement, typing, and every re-pagination (which
// can move text after the fact). A mouse click recentres smoothly; a scroll
// wheel is never fought — reading back through a draft is not writing.

import './focus.css';
import { registerMenuItem, registerKey, registerReady, registerPaginated, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import { wordCount } from './model.ts';
import { countWords, readingMinutes, sentenceAt, parseGoal } from './writing.ts';

type Unit = 'paragraph' | 'sentence';
interface Prefs { focus: boolean; unit: Unit; typewriter: boolean }

const PREFS_KEY = 'bento-type-writing';
const GOAL_KEY = 'bento-type-goal:';
const HIGHLIGHT = 't-focus-dim';

const readPrefs = (): Prefs => {
  const d: Prefs = { focus: false, unit: 'paragraph', typewriter: false };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<Prefs>;
    return { focus: raw.focus === true, unit: raw.unit === 'sentence' ? 'sentence' : 'paragraph', typewriter: raw.typewriter === true };
  } catch { return d; }
};
const prefs: Prefs = readPrefs();
const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode: the mode lasts the session */ } };

let ctx: FeatureContext | null = null;
let paper: HTMLElement | null = null;
let scroller: HTMLElement | null = null;
let rule: HTMLStyleElement | null = null;
let chip: HTMLButtonElement | null = null;
let pop: HTMLElement | null = null;
/** the block focus is on — kept when the selection leaves the paper (a menu) */
let current: string | null = null;

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const highlightsOk = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof (globalThis as { Highlight?: unknown }).Highlight === 'function';

// ───────────────────────────────────────────────────────────── word goal

const goalKey = () => GOAL_KEY + (ctx?.store.doc.docId ?? '');
function readGoal(): number | null {
  try { return parseGoal(localStorage.getItem(goalKey()) ?? ''); } catch { return null; }
}
function writeGoal(n: number | null) {
  try { n ? localStorage.setItem(goalKey(), String(n)) : localStorage.removeItem(goalKey()); } catch { /* ignore */ }
}

// ───────────────────────────────────────────────────────── the selection

const selIn = (): Selection | null => {
  const sel = getSelection();
  if (!sel || !sel.rangeCount || !paper) return null;
  return paper.contains(sel.anchorNode) ? sel : null;
};
const blockOf = (n: Node | null): HTMLElement | null => {
  const el = (n && (n.nodeType === 1 ? n as Element : n.parentElement))?.closest<HTMLElement>('[data-id]') ?? null;
  return el && paper?.contains(el) ? el : null;
};

/** Words in the selection, as a reader counts them: struck text and note markers out. */
function selectedWords(sel: Selection): number {
  if (sel.isCollapsed) return 0;
  const frag = sel.getRangeAt(0).cloneContents();
  const box = document.createElement('div');
  box.appendChild(frag);
  for (const el of Array.from(box.querySelectorAll('del, sup.t-note, [data-derived]'))) el.remove();
  // blocks are adjacent elements: without a gap "end.Start" would be one word
  for (const el of Array.from(box.querySelectorAll('[data-id], p, li, td, th, h1, h2, h3, blockquote'))) el.append(' ');
  return countWords(box.textContent ?? '');
}

// ────────────────────────────────────────────────────────────── focus

function paintFocus() {
  if (!paper || !rule) return;
  const sel = selIn();
  const b = sel ? blockOf(sel.anchorNode) : null;
  if (b) current = b.dataset.id ?? null;
  else if (current && !paper.querySelector(`[data-id="${CSS.escape(current)}"]`)) current = null;
  paper.classList.toggle('t-focusing', prefs.focus && !!current);
  // textContent, and the id through CSS.escape: a block id comes from the file
  rule.textContent = prefs.focus && current
    ? `.t-paper.t-focusing [data-id]:not([data-id="${CSS.escape(current)}"]){opacity:var(--t-focus-dim,.26)}`
    : '';
  paintSentence(prefs.focus && prefs.unit === 'sentence' ? b ?? null : null, sel);
}

/** [node, offset] for a character index into an element's text nodes. */
function locate(root: Element, idx: number): [Node, number] {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null, seen = 0, last: Node | null = null;
  while ((n = w.nextNode())) {
    const len = (n as Text).data.length;
    if (idx <= seen + len) return [n, idx - seen];
    seen += len; last = n;
  }
  return last ? [last, (last as Text).data.length] : [root, root.childNodes.length];
}

function paintSentence(block: HTMLElement | null, sel: Selection | null) {
  if (!highlightsOk()) return;
  const reg = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
  if (!block || !sel) {
    // the selection left the paper (a menu, the chip): keep what is lit
    if (!prefs.focus || prefs.unit !== 'sentence' || !current) reg.delete(HIGHLIGHT);
    return;
  }
  const text = block.textContent ?? '';
  const pre = document.createRange();
  pre.setStart(block, 0);
  try { pre.setEnd(sel.anchorNode!, sel.anchorOffset); } catch { reg.delete(HIGHLIGHT); return; }
  const [from, to] = sentenceAt(text, pre.toString().length);
  const ranges: Range[] = [];
  const span = (a: number, z: number) => {
    if (z <= a) return;
    const r = document.createRange();
    const [sn, so] = locate(block, a), [en, eo] = locate(block, z);
    r.setStart(sn, so); r.setEnd(en, eo);
    ranges.push(r);
  };
  span(0, from);
  span(to, text.length);
  const H = (globalThis as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
  reg.set(HIGHLIGHT, new H(...ranges));
}

function clearFocus() {
  paper?.classList.remove('t-focusing');
  if (rule) rule.textContent = '';
  if (highlightsOk()) (CSS as unknown as { highlights: Map<string, unknown> }).highlights.delete(HIGHLIGHT);
}

// ───────────────────────────────────────────────────────── typewriter

function caretRect(sel: Selection): DOMRect | null {
  const r = document.createRange();
  try { r.setStart(sel.focusNode!, sel.focusOffset); } catch { return null; }
  r.collapse(true);
  const rects = r.getClientRects();
  if (rects.length) return rects[rects.length - 1];
  // an empty paragraph has no line box for a collapsed range: use its block
  const b = blockOf(sel.focusNode);
  if (!b) return null;
  const br = b.getBoundingClientRect();
  const lh = parseFloat(getComputedStyle(b).lineHeight) || 24;
  return new DOMRect(br.left, br.top, 0, Math.min(lh, br.height || lh));
}

/** Put the caret's line at the scroller's middle. Returns how far it moved. */
function recentre(smooth = false): number {
  if (!prefs.typewriter || !scroller) return 0;
  const sel = selIn();
  if (!sel) return 0;
  const r = caretRect(sel);
  if (!r) return 0;
  const sc = scroller.getBoundingClientRect();
  const delta = (r.top + r.height / 2) - (sc.top + sc.height / 2);
  // a line or so of slack: re-scrolling for a pixel reads as the page twitching
  if (Math.abs(delta) < 12) return 0;
  scroller.scrollBy({ top: delta, behavior: smooth && !reduced() ? 'smooth' : 'auto' });
  return delta;
}

// ────────────────────────────────────────────────────────────── chip

function paintChip() {
  if (!chip || !ctx) return;
  const goal = readGoal();
  const show = prefs.focus || prefs.typewriter || goal !== null;
  chip.hidden = !show;
  if (!show) return;
  const total = wordCount(ctx.store.doc);
  const sel = selIn();
  const picked = sel ? selectedWords(sel) : 0;
  const fmt = (n: number) => n.toLocaleString();
  const count = chip.querySelector<HTMLElement>('.t-wchip-count')!;
  const read = chip.querySelector<HTMLElement>('.t-wchip-read')!;
  const bar = chip.querySelector<HTMLElement>('.t-wchip-bar > i')!;
  count.textContent = picked
    ? t('{n} of {total} words', { n: fmt(picked), total: fmt(total) })
    : goal
      ? t('{n} / {goal} words', { n: fmt(total), goal: fmt(goal) })
      : t('{n} words', { n: fmt(total) });
  const mins = readingMinutes(picked || total);
  read.textContent = mins ? t('≈ {n} min read', { n: mins }) : '';
  const done = !!goal && total >= goal;
  chip.classList.toggle('t-wchip-goal', !!goal);
  chip.classList.toggle('t-wchip-done', done);
  bar.style.width = goal ? `${Math.min(100, (total / goal) * 100).toFixed(1)}%` : '0';
  chip.setAttribute('aria-label', `${count.textContent}${read.textContent ? `, ${read.textContent}` : ''}${done ? `, ${t('Goal reached')}` : ''}`);
}

/** Pin the chip to the bottom-right corner of the writing area, wherever the panels are. */
function placeChip() {
  if (!chip || !scroller) return;
  const sc = scroller.getBoundingClientRect();
  chip.style.right = `${Math.max(8, innerWidth - sc.right + 22)}px`;
  chip.style.bottom = `${Math.max(8, innerHeight - sc.bottom + 16)}px`;
  if (pop && !pop.hidden) placePop();
}

function placePop() {
  if (!pop || !chip) return;
  const r = chip.getBoundingClientRect();
  pop.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  pop.style.bottom = `${Math.max(8, innerHeight - r.top + 8)}px`;
}

function closePop() { if (pop) pop.hidden = true; }

function openGoal() {
  if (!ctx) return;
  if (!pop) {
    pop = document.createElement('div');
    pop.className = 't-wpop';
    pop.setAttribute('data-bento-transient', '');
    pop.setAttribute('role', 'dialog');
    pop.hidden = true;
    const lbl = document.createElement('label');
    const cap = document.createElement('span');
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.spellcheck = false;
    lbl.append(cap, input);
    const row = document.createElement('div');
    row.className = 't-wpop-row';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 't-wpop-clear';
    const set = document.createElement('button');
    set.type = 'button';
    set.className = 't-wpop-set';
    row.append(clear, set);
    pop.append(lbl, row);
    document.body.appendChild(pop);
    const commit = () => {
      const n = parseGoal(input.value);
      if (n === null && input.value.trim()) { input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      writeGoal(n); closePop(); paintChip();
    };
    set.addEventListener('click', commit);
    clear.addEventListener('click', () => { writeGoal(null); closePop(); paintChip(); });
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { e.preventDefault(); closePop(); }
    });
    document.addEventListener('mousedown', e => {
      if (pop && !pop.hidden && !pop.contains(e.target as Node) && !chip?.contains(e.target as Node)) closePop();
    });
  }
  // labels re-read on every open: the locale may have changed since
  pop.querySelector('label > span')!.textContent = t('Word goal');
  pop.querySelector<HTMLButtonElement>('.t-wpop-set')!.textContent = t('Set');
  pop.querySelector<HTMLButtonElement>('.t-wpop-clear')!.textContent = t('Clear');
  const input = pop.querySelector('input')!;
  const g = readGoal();
  input.value = g ? String(g) : '';
  input.placeholder = '1000';
  if (chip) chip.hidden = false;
  pop.hidden = false;
  placeChip(); placePop();
  input.focus(); input.select();
}

// ─────────────────────────────────────────────────────────── switches

function apply() {
  scroller?.classList.toggle('t-typewriter', prefs.typewriter);
  if (prefs.focus) paintFocus(); else clearFocus();
  paintChip();
  placeChip();
  if (prefs.typewriter) recentre();
}

function toggleFocus(c: FeatureContext) {
  prefs.focus = !prefs.focus;
  savePrefs(); apply();
  c.toast(prefs.focus ? t('Focus mode on — ⌘⇧D to leave') : t('Focus mode off'));
}

registerMenuItem({
  id: 'focus-mode', order: 60,
  label: () => (prefs.focus ? t('Leave focus mode') : t('Focus on the current paragraph')),
  run: toggleFocus,
});
registerMenuItem({
  id: 'focus-unit', order: 61,
  label: () => (prefs.unit === 'sentence' ? t('Focus on the paragraph, not the sentence') : t('Focus on the sentence, not the paragraph')),
  run() {
    prefs.unit = prefs.unit === 'sentence' ? 'paragraph' : 'sentence';
    // choosing a granularity is asking for focus
    prefs.focus = true;
    savePrefs(); apply();
  },
});
registerMenuItem({
  id: 'typewriter', order: 62,
  label: () => (prefs.typewriter ? t('Stop typewriter scrolling') : t('Typewriter scrolling')),
  run() { prefs.typewriter = !prefs.typewriter; savePrefs(); apply(); },
});
registerMenuItem({ id: 'word-goal', order: 63, label: () => t('Set word goal…'), run: openGoal });

// ⌘⇧D: free in this app and in #1148's set; Word's Ctrl+Shift+D (double
// underline) is not a format bento/type has.
registerKey({ key: 'd', mod: true, shift: true, run: toggleFocus });

registerReady(c => {
  ctx = c;
  paper = c.editor.host;
  scroller = paper.closest<HTMLElement>('.t-scroll');

  rule = document.createElement('style');
  rule.setAttribute('data-bento-transient', '');
  rule.id = 't-focus-rule';
  document.head.appendChild(rule);

  chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 't-wchip';
  chip.setAttribute('data-bento-transient', '');
  chip.hidden = true;
  const count = document.createElement('span'); count.className = 't-wchip-count';
  const read = document.createElement('span'); read.className = 't-wchip-read';
  const bar = document.createElement('span'); bar.className = 't-wchip-bar';
  bar.appendChild(document.createElement('i'));
  chip.append(count, read, bar);
  chip.title = t('Words and reading time — click to set a goal');
  // mousedown would steal the caret before the click lands; keep it
  chip.addEventListener('mousedown', e => e.preventDefault());
  chip.addEventListener('click', () => (pop && !pop.hidden ? closePop() : openGoal()));
  document.body.appendChild(chip);

  // A sentence/paragraph follows the caret; typing re-renders blocks, which
  // invalidates highlight ranges, so the same pass runs after mutations too.
  let queued = false;
  const later = (fn: () => void) => { if (queued) return; queued = true; setTimeout(() => { queued = false; fn(); }, 0); };
  let lastKey = 0;
  let wordsDue = false;
  const onMove = () => later(() => {
    if (prefs.focus) paintFocus();
    if (prefs.typewriter && performance.now() - lastKey < 600) recentre();
    if (wordsDue || !chip!.hidden) { wordsDue = false; paintChip(); }
  });
  document.addEventListener('selectionchange', onMove);
  paper.addEventListener('keydown', () => { lastKey = performance.now(); }, true);
  paper.addEventListener('input', () => { lastKey = performance.now(); onMove(); });
  paper.addEventListener('mouseup', () => setTimeout(() => {
    const sel = selIn();
    if (prefs.typewriter && sel?.isCollapsed) recentre(true);
  }, 0));
  new MutationObserver(() => { wordsDue = true; onMove(); }).observe(paper, { childList: true, subtree: true, characterData: true });
  c.store.on(() => { wordsDue = true; onMove(); });

  if (scroller) new ResizeObserver(placeChip).observe(scroller);
  addEventListener('resize', placeChip);
  apply();
});

// pagination can move the caret's line after the keystroke that caused it
registerPaginated(() => {
  if (prefs.typewriter) recentre();
  if (prefs.focus) paintFocus();
});

